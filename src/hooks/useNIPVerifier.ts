/**
 * NIP Verification Engine
 *
 * Tests whether a relay's claimed NIP support actually works.
 * Opens a WebSocket, sends targeted test messages, and records
 * whether the relay responds correctly.
 *
 * Tested protocol behaviors:
 * - NIP-01: basic REQ and EOSE/event response
 * - NIP-45: COUNT response with a required numeric count
 * - NIP-50: search REQ returning a result whose content matches the query
 * - NIP-67: EOSE third-element completeness-hint array
 * - NIP-77: NEG-OPEN response
 *
 * Other advertised NIPs remain untested until a safe, discriminating test exists.
 * Auth, PoW, marketplace, NIP-86 management and membership behavior must not
 * be inferred from a generic AUTH/OK/EOSE response.
 */

import { useState, useCallback } from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

export type NIPVerifyStatus = 'pending' | 'testing' | 'verified' | 'failed' | 'unsupported';

export interface NIPTestResult {
  nip: number;
  name: string;
  status: NIPVerifyStatus;
  /** How the test was performed */
  method: string;
  /** Latency for the test (ms) */
  latencyMs?: number;
  /** Error or failure detail */
  detail?: string;
}

export interface VerificationReport {
  relayUrl: string;
  startedAt: number;
  completedAt?: number;
  results: NIPTestResult[];
  /** Number of protocol behavior checks that passed their discriminating test */
  verified: number;
  /** Number of tested protocol behavior checks that failed */
  failed: number;
  /** Number of advertised NIPs without a safe automated test */
  untested: number;
  /** Automated protocol-probe pass ratio (untested NIPs excluded), not an overall relay health score */
  verifyScore: number;
  /** Whether the connection itself succeeded */
  connectionOk: boolean;
  connectionLatencyMs?: number;
}

/** NIP-50 requires more than a successful EOSE: test returned content. */
export function searchContentMatches(content: unknown, query: string): boolean {
  return typeof content === 'string' && content.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

/** NIP-67's third EOSE element is an array of hint strings (possibly empty). */
export function isNIP67HintArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((hint) => typeof hint === 'string');
}

// ─── NIP Test Definitions ─────────────────────────────────────────────────────

interface NIPTest {
  nip: number;
  name: string;
  method: string;
  /** Execute the test on an open WebSocket. Returns pass/fail with detail. */
  test: (ws: WebSocket) => Promise<{ passed: boolean; detail: string; latencyMs: number }>;
}

/** Generate a random hex string (for subscription IDs) */
function randomHex(len: number): string {
  const chars = '0123456789abcdef';
  let result = '';
  for (let i = 0; i < len; i++) {
    result += chars[Math.floor(Math.random() * 16)];
  }
  return result;
}

/** Wait for a specific message type from WS with timeout */
function waitForMessage(
  ws: WebSocket,
  matchFn: (data: unknown[]) => boolean,
  timeoutMs = 5000,
): Promise<{ matched: boolean; data?: unknown[]; latencyMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const timeout = setTimeout(() => {
      ws.removeEventListener('message', handler);
      resolve({ matched: false, latencyMs: Date.now() - start });
    }, timeoutMs);

    function handler(ev: MessageEvent) {
      try {
        const parsed = JSON.parse(ev.data as string);
        if (Array.isArray(parsed) && matchFn(parsed)) {
          clearTimeout(timeout);
          ws.removeEventListener('message', handler);
          resolve({ matched: true, data: parsed, latencyMs: Date.now() - start });
        }
      } catch {
        // not JSON, ignore
      }
    }

    ws.addEventListener('message', handler);
  });
}

const NIP_TESTS: NIPTest[] = [
  {
    nip: 1,
    name: 'Basic Protocol',
    method: 'Send REQ, expect events or EOSE',
    test: async (ws) => {
      const subId = `verify_${randomHex(8)}`;
      ws.send(JSON.stringify(['REQ', subId, { kinds: [1], limit: 1 }]));
      const result = await waitForMessage(ws, (d) =>
        (d[0] === 'EOSE' && d[1] === subId) ||
        (d[0] === 'EVENT' && d[1] === subId),
      3000);
      // Close sub
      ws.send(JSON.stringify(['CLOSE', subId]));
      return {
        passed: result.matched,
        detail: result.matched ? 'Relay responds to REQ with events or EOSE' : 'No response to basic REQ',
        latencyMs: result.latencyMs,
      };
    },
  },
  {
    nip: 45,
    name: 'Event Counting',
    method: 'Send COUNT request, expect count response',
    test: async (ws) => {
      const subId = `count_${randomHex(8)}`;
      ws.send(JSON.stringify(['COUNT', subId, { kinds: [1], limit: 1 }]));
      const result = await waitForMessage(ws, (d) =>
        d[0] === 'COUNT' && d[1] === subId,
      3000);
      ws.send(JSON.stringify(['CLOSE', subId]));
      if (result.matched && result.data) {
        const countObj = result.data[2] as Record<string, unknown>;
        const count = typeof countObj?.count === 'number' &&
          Number.isSafeInteger(countObj.count) && countObj.count >= 0
          ? countObj.count
          : undefined;
        if (count === undefined) {
          return {
            passed: false,
            detail: 'COUNT frame was malformed: required non-negative integer count is missing',
            latencyMs: result.latencyMs,
          };
        }
        if (countObj.approximate !== undefined && typeof countObj.approximate !== 'boolean') {
          return {
            passed: false,
            detail: 'COUNT frame was malformed: approximate must be boolean when present',
            latencyMs: result.latencyMs,
          };
        }
        return {
          passed: true,
          detail: `COUNT returned ${count}${countObj.approximate === true ? ' (approximate)' : ''}`,
          latencyMs: result.latencyMs,
        };
      }
      return {
        passed: false,
        detail: 'No COUNT response — relay may not support NIP-45',
        latencyMs: result.latencyMs,
      };
    },
  },
  {
    nip: 50,
    name: 'Full-Text Search',
    method: 'Send REQ with search filter and require a matching result',
    test: async (ws) => {
      const subId = `search_${randomHex(8)}`;
      ws.send(JSON.stringify(['REQ', subId, { kinds: [1], search: 'nostr', limit: 1 }]));
      // A response terminator alone does not prove that the relay applied
      // the search filter. Require an actual result whose content matches.
      const result = await waitForMessage(ws, (d) =>
        (d[0] === 'EVENT' && d[1] === subId) ||
        (d[0] === 'EOSE' && d[1] === subId) ||
        (d[0] === 'NOTICE') ||
        (d[0] === 'CLOSED' && d[1] === subId),
      4000);
      ws.send(JSON.stringify(['CLOSE', subId]));

      if (!result.matched || !result.data) {
        return { passed: false, detail: 'No response to search query', latencyMs: result.latencyMs };
      }

      const type = result.data[0];
      if (type === 'NOTICE' || type === 'CLOSED') {
        const msg = String(result.data[type === 'CLOSED' ? 2 : 1] ?? '');
        return {
          passed: false,
          detail: `Search request rejected: ${msg.slice(0, 80) || 'relay returned NOTICE/CLOSED'}`,
          latencyMs: result.latencyMs,
        };
      }
      if (type === 'EOSE') {
        return {
          passed: false,
          detail: 'EOSE received without a matching result; search support is not proven',
          latencyMs: result.latencyMs,
        };
      }

      const event = result.data[2] as { content?: unknown } | undefined;
      const content = typeof event?.content === 'string' ? event.content : '';
      const matched = searchContentMatches(content, 'nostr');
      return {
        passed: matched,
        detail: matched
          ? 'Search returned an event whose content matches the query'
          : 'Search returned an event that does not match the query',
        latencyMs: result.latencyMs,
      };
    },
  },
  {
    nip: 67,
    name: 'EOSE Completeness Hints',
    method: 'Check if EOSE includes finish/more hints',
    test: async (ws) => {
      const subId = `eose67_${randomHex(8)}`;
      ws.send(JSON.stringify(['REQ', subId, { kinds: [1], limit: 1 }]));
      const result = await waitForMessage(ws, (d) =>
        d[0] === 'EOSE' && d[1] === subId,
      3000);
      ws.send(JSON.stringify(['CLOSE', subId]));

      if (!result.matched || !result.data) {
        return {
          passed: false,
          detail: 'No EOSE received',
          latencyMs: result.latencyMs,
        };
      }

      // Check for NIP-67 hints (third element in EOSE array)
      const eoseData = result.data;
      if (eoseData.length >= 3 && isNIP67HintArray(eoseData[2])) {
        const hints = eoseData[2];
        return {
          passed: true,
          detail: `EOSE hints: ${hints.join(', ') || 'present'}`,
          latencyMs: result.latencyMs,
        };
      }

      return {
        passed: false,
        detail: 'No EOSE hints (legacy NIP-01 EOSE)',
        latencyMs: result.latencyMs,
      };
    },
  },
  {
    nip: 77,
    name: 'Negentropy Syncing',
    method: 'Check if relay supports NEG-OPEN',
    test: async (ws) => {
      const subId = `neg_${randomHex(8)}`;
      // NIP-77 uses hex-encoded negentropy messages
      // We send a minimal NEG-OPEN to see if the relay understands it
      const dummyMessage = '61' + '00'.repeat(16); // version 1, empty range
      ws.send(JSON.stringify(['NEG-OPEN', subId, { kinds: [1], limit: 1 }, dummyMessage]));

      const result = await waitForMessage(ws, (d) =>
        (d[0] === 'NEG-MSG' && d[1] === subId) ||
        (d[0] === 'NEG-ERR' && d[1] === subId) ||
        (d[0] === 'NOTICE') ||
        (d[0] === 'CLOSED' && d[1] === subId),
      3000);

      if (!result.matched) {
        return {
          passed: false,
          detail: 'No response to NEG-OPEN (relay may not support NIP-77)',
          latencyMs: result.latencyMs,
        };
      }

      const type = result.data?.[0];
      if (type === 'NEG-MSG') {
        return {
          passed: true,
          detail: 'Relay supports negentropy sync (NEG-MSG received)',
          latencyMs: result.latencyMs,
        };
      }
      if (type === 'NEG-ERR') {
        const err = String(result.data?.[2] ?? '');
        return {
          passed: false,
          detail: `Negentropy error: ${err.slice(0, 80)}`,
          latencyMs: result.latencyMs,
        };
      }
      if (type === 'CLOSED') {
        const msg = String(result.data?.[2] ?? '');
        return {
          passed: false,
          detail: `Negentropy not supported: ${msg.slice(0, 80)}`,
          latencyMs: result.latencyMs,
        };
      }

      return {
        passed: false,
        detail: 'Unknown response to NEG-OPEN',
        latencyMs: result.latencyMs,
      };
    },
  },
];

// Map of NIP number → NIP test
const NIP_TEST_MAP = new Map(NIP_TESTS.map((t) => [t.nip, t]));

// NIPs that we know how to test
export const TESTABLE_NIPS = NIP_TESTS.map((t) => t.nip);

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useNIPVerifier() {
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [running, setRunning] = useState(false);

  const verify = useCallback(async (relayUrl: string, claimedNips: number[]) => {
    setRunning(true);
    const startTime = Date.now();

    const reportData: VerificationReport = {
      relayUrl,
      startedAt: startTime,
      results: [],
      verified: 0,
      failed: 0,
      untested: 0,
      verifyScore: 0,
      connectionOk: false,
    };

    setReport({ ...reportData });

    // Determine which NIPs to test (intersection of claimed + testable)
    const toTest = claimedNips.filter((n) => NIP_TEST_MAP.has(n));
    const untestable = claimedNips.filter((n) => !NIP_TEST_MAP.has(n));

    // Initialize results for untestable NIPs
    for (const nip of untestable) {
      reportData.results.push({
        nip,
        name: `NIP-${String(nip).padStart(2, '0')}`,
        status: 'unsupported',
        method: 'No automated test available',
        detail: 'Cannot be verified automatically',
      });
    }
    reportData.untested = untestable.length;

    // Try to connect
    try {
      const ws = await new Promise<WebSocket>((resolve, reject) => {
        const connStart = Date.now();
        const socket = new WebSocket(relayUrl);
        const timeout = setTimeout(() => {
          socket.close();
          reject(new Error('Connection timeout (10s)'));
        }, 10000);

        socket.onopen = () => {
          clearTimeout(timeout);
          reportData.connectionOk = true;
          reportData.connectionLatencyMs = Date.now() - connStart;
          resolve(socket);
        };

        socket.onerror = () => {
          clearTimeout(timeout);
          reject(new Error('WebSocket connection failed'));
        };
      });

      // Run each NIP test sequentially
      for (const nip of toTest) {
        const testDef = NIP_TEST_MAP.get(nip)!;
        const result: NIPTestResult = {
          nip: testDef.nip,
          name: testDef.name,
          status: 'testing',
          method: testDef.method,
        };

        // Update report to show testing state
        const existingIdx = reportData.results.findIndex((r) => r.nip === nip);
        if (existingIdx >= 0) {
          reportData.results[existingIdx] = result;
        } else {
          reportData.results.push(result);
        }
        setReport({ ...reportData });

        try {
          const testResult = await testDef.test(ws);
          result.status = testResult.passed ? 'verified' : 'failed';
          result.detail = testResult.detail;
          result.latencyMs = testResult.latencyMs;

          if (testResult.passed) reportData.verified++;
          else reportData.failed++;
        } catch (err) {
          result.status = 'failed';
          result.detail = `Test error: ${String(err)}`;
          reportData.failed++;
        }

        // Update report
        const idx = reportData.results.findIndex((r) => r.nip === nip);
        if (idx >= 0) reportData.results[idx] = result;
        setReport({ ...reportData });
      }

      ws.close();
    } catch (err) {
      // Connection failed — all tests fail
      for (const nip of toTest) {
        const testDef = NIP_TEST_MAP.get(nip)!;
        reportData.results.push({
          nip: testDef.nip,
          name: testDef.name,
          status: 'failed',
          method: testDef.method,
          detail: `Connection failed: ${String(err)}`,
        });
        reportData.failed++;
      }
    }

    // Calculate verify score
    const testable = reportData.verified + reportData.failed;
    reportData.verifyScore = testable > 0
      ? Math.round((reportData.verified / testable) * 100)
      : 0;

    reportData.completedAt = Date.now();

    // Sort results: verified first, then failed, then unsupported
    reportData.results.sort((a, b) => {
      const order = { verified: 0, testing: 1, failed: 2, pending: 3, unsupported: 4 };
      return (order[a.status] ?? 5) - (order[b.status] ?? 5);
    });

    setReport({ ...reportData });
    setRunning(false);

    return reportData;
  }, []);

  const reset = useCallback(() => {
    setReport(null);
    setRunning(false);
  }, []);

  return { report, running, verify, reset };
}
