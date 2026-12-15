import { describe, expect, it } from 'vitest';
import { buildRelayCapabilityFeed, collectSnapshotRelayUrls } from './state';

describe('collectSnapshotRelayUrls', () => {
  it('preserves previously known relays when a partial monitor feed omits them', () => {
    const urls = collectSnapshotRelayUrls(
      ['wss://known-a.example', 'wss://known-b.example'],
      ['wss://new.example'],
    );

    expect([...urls].sort()).toEqual([
      'wss://known-a.example',
      'wss://known-b.example',
      'wss://new.example',
    ]);
  });

  it('deduplicates previously known and newly observed relay URLs', () => {
    const urls = collectSnapshotRelayUrls(
      ['wss://same.example', 'wss://old.example'],
      ['wss://same.example', 'wss://new.example'],
    );

    expect(urls.size).toBe(3);
  });

  it('returns an empty set only when both the previous state and feed are empty', () => {
    expect(collectSnapshotRelayUrls([], [])).toEqual(new Set());
  });
});


describe('buildRelayCapabilityFeed', () => {
  it('exports advertised capability with explicit provenance and no trust verdict', () => {
    const feed = buildRelayCapabilityFeed(1_800_000_000, [{
      url: 'wss://relay.example',
      nips: [50, 1, 50],
      nip11: { supported_nips: [1, 50], uncaged_index: { sip01: true } },
      software: 'example-relay',
      version: '1.2.3',
      network: 'clearnet',
      relayType: 'PublicOutbox',
      requirements: { auth: false, payment: false, pow: false, writes: true },
      monitorCount: 3,
      lastSeen: 1_799_999_900,
      lastChecked: 1_799_999_950,
      uptime30d: 0.875,
      medianRttMs: 42,
    } as never]);

    expect(feed.schemaVersion).toBe(1);
    expect(feed.relayCount).toBe(1);
    expect(feed.relays[0].advertisedNips).toEqual([1, 50]);
    expect(feed.relays[0].nip11AdvertisedNips).toEqual([1, 50]);
    expect(feed.relays[0].sip01Advertised).toBe(true);
    expect(feed.relays[0].evidence.nip66MonitorCount).toBe(3);
    expect(feed.relays[0].measurements.uptime30dSampleRatio).toBe(0.875);
    expect(feed.semantics.advertisedNips).toContain('not a functional conformance result');
    expect(feed.relays[0]).not.toHaveProperty('trustScore');
    expect(feed.relays[0]).not.toHaveProperty('verifiedNips');
  });

  it('clamps the sample ratio and sorts relays deterministically', () => {
    const base = {
      nips: [],
      requirements: { auth: false, payment: false, pow: false, writes: null },
      monitorCount: 0,
      lastSeen: 0,
      lastChecked: 0,
      uptime30d: 4,
      medianRttMs: null,
    };
    const feed = buildRelayCapabilityFeed(1_800_000_000, [
      { ...base, url: 'wss://z.example' },
      { ...base, url: 'wss://a.example', uptime30d: -1 },
    ] as never);

    expect(feed.relays.map((relay) => relay.url)).toEqual([
      'wss://a.example',
      'wss://z.example',
    ]);
    expect(feed.relays.map((relay) => relay.measurements.uptime30dSampleRatio)).toEqual([0, 1]);
  });
});
