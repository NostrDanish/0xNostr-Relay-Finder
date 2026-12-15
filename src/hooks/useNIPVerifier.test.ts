import { describe, expect, it } from 'vitest';
import { TESTABLE_NIPS } from './useNIPVerifier';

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
