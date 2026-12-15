import { describe, expect, it } from 'vitest';
import { collectSnapshotRelayUrls } from './state';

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
