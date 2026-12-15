/**
 * Pure helpers for safely merging crawler discovery into the persistent
 * relay snapshot. Kept separate so feed-loss behavior is covered by unit tests.
 */
export function collectSnapshotRelayUrls(
  previousUrls: Iterable<string>,
  observedUrls: Iterable<string>,
): Set<string> {
  return new Set([...previousUrls, ...observedUrls]);
}
