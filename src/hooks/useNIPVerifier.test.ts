import { describe, expect, it } from 'vitest';
import { isNIP67HintArray, searchContentMatches, TESTABLE_NIPS } from './useNIPVerifier';

describe('relay NIP verifier inventory', () => {
  it('only advertises protocol behaviors with a discriminating automated probe', () => {
    expect([...TESTABLE_NIPS].sort((a, b) => a - b)).toEqual([1, 45, 50, 67, 77]);
  });

  it('does not classify generic EOSE, invalid writes, or passive AUTH as other NIP support', () => {
    for (const nip of [13, 15, 20, 42, 43, 86]) {
      expect(TESTABLE_NIPS).not.toContain(nip);
    }
  });
});


describe('NIP-50 and NIP-67 result validation', () => {
  it('requires returned content to actually match the search term', () => {
    expect(searchContentMatches('A Nostr relay', 'nostr')).toBe(true);
    expect(searchContentMatches('A relay directory', 'nostr')).toBe(false);
    expect(searchContentMatches(undefined, 'nostr')).toBe(false);
  });

  it('accepts an empty NIP-67 hint list but rejects malformed non-string entries', () => {
    expect(isNIP67HintArray([])).toBe(true);
    expect(isNIP67HintArray(['finish', 'more'])).toBe(true);
    expect(isNIP67HintArray(['finish', 42])).toBe(false);
    expect(isNIP67HintArray({ finish: true })).toBe(false);
  });
});
