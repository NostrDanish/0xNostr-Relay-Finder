import type { SnapshotRelay } from '../../src/lib/snapshot/types';

/**
 * Public relay-intelligence feed. Every capability in this feed is an
 * advertisement or a measurement with provenance; no NIP is called
 * functionally verified merely because NIP-11/NIP-66 claims it.
 */
export interface PublicRelayCapability {
  url: string;
  advertisedNips: number[];
  nip11AdvertisedNips: number[];
  sip01Advertised: boolean;
  software?: string;
  version?: string;
  network?: string;
  relayType?: string;
  requirements: {
    auth: boolean;
    payment: boolean;
    pow: boolean;
    writes: boolean | null;
  };
  evidence: {
    nip11DocumentAvailable: boolean;
    nip66MonitorCount: number;
    lastSeenAt: number;
    lastCheckedAt: number;
  };
  measurements: {
    uptime30dSampleRatio: number;
    medianOpenRttMs: number | null;
  };
}

export interface RelayCapabilityFeed {
  schemaVersion: 1;
  generatedAt: number;
  source: '0xNostr-Relay-Finder';
  semantics: {
    advertisedNips: string;
    uptime30dSampleRatio: string;
    liveness: string;
  };
  relayCount: number;
  relays: PublicRelayCapability[];
}

export function collectSnapshotRelayUrls(
  previousUrls: Iterable<string>,
  observedUrls: Iterable<string>,
): Set<string> {
  return new Set([...previousUrls, ...observedUrls]);
}

/** Build the compact cross-project feed from the exact bundled snapshot. */
export function buildRelayCapabilityFeed(
  generatedAt: number,
  relays: SnapshotRelay[],
): RelayCapabilityFeed {
  const cleanNips = (values: unknown): number[] =>
    Array.isArray(values)
      ? [...new Set(values.filter((value): value is number =>
          typeof value === 'number' && Number.isInteger(value) && value >= 0,
        ))].sort((a, b) => a - b)
      : [];

  const entries = relays.map((relay): PublicRelayCapability => ({
    url: relay.url,
    advertisedNips: cleanNips(relay.nips),
    nip11AdvertisedNips: cleanNips(relay.nip11?.supported_nips),
    sip01Advertised: relay.nip11?.uncaged_index?.sip01 === true,
    software: relay.software,
    version: relay.version,
    network: relay.network,
    relayType: relay.relayType,
    requirements: {
      auth: relay.requirements.auth,
      payment: relay.requirements.payment,
      pow: relay.requirements.pow,
      writes: relay.requirements.writes,
    },
    evidence: {
      nip11DocumentAvailable: Boolean(relay.nip11),
      nip66MonitorCount: relay.monitorCount,
      lastSeenAt: relay.lastSeen,
      lastCheckedAt: relay.lastChecked,
    },
    measurements: {
      uptime30dSampleRatio: Math.min(1, Math.max(0, relay.uptime30d)),
      medianOpenRttMs: relay.medianRttMs,
    },
  })).sort((a, b) => a.url.localeCompare(b.url));

  return {
    schemaVersion: 1,
    generatedAt,
    source: '0xNostr-Relay-Finder',
    semantics: {
      advertisedNips: 'NIP-66 and NIP-11 advertisements only; not a functional conformance result.',
      uptime30dSampleRatio: 'Fraction of recorded online/offline observations in the trailing 30-day window; not a time-weighted SLA.',
      liveness: 'lastSeenAt and monitor count are observational evidence; consuming clients should perform their own live probes.',
    },
    relayCount: entries.length,
    relays: entries,
  };
}
