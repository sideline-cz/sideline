import { describe, expect, it } from 'vitest';
import { isValidSplit } from '~/api/finance.js';

const parts = (...amounts: number[]) => amounts.map((amountMinor) => ({ amountMinor }));

describe('isValidSplit', () => {
  it('accepts an empty list (removes the split)', () => {
    expect(isValidSplit([], 1000)).toBe(true);
  });

  it('accepts 2+ positive parts that sum to the amount', () => {
    expect(isValidSplit(parts(400, 600), 1000)).toBe(true);
    expect(isValidSplit(parts(300, 300, 400), 1000)).toBe(true);
  });

  it('rejects a single part, a zero part, or a wrong sum', () => {
    expect(isValidSplit(parts(1000), 1000)).toBe(false);
    expect(isValidSplit(parts(0, 1000), 1000)).toBe(false);
    expect(isValidSplit(parts(400, 500), 1000)).toBe(false);
  });
});
