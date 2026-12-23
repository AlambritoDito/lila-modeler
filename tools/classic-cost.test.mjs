import { describe, expect, it } from 'vitest';

import { verdict } from './classic-cost.mjs';

const side = (changes = {}) => ({
  changeMs: [1000, 1010], heapBytes: [5e7], loadFiles: [2], loadBytes: [2e6], loadCommits: [7], loadRenders: [490],
  changeCommits: [50], changeRenders: [4325], buildFiles: [4], buildBytes: [2e6], ...changes,
});

describe('the verdict of the cost', () => {
  it('is 0 for the same figures and within 5 %', () => {
    expect(verdict(side(), side(), side({ changeMs: [1040] })).code).toBe(0);
  });

  it('is 1 for a slower head, a heavier one, one more render or one more file', () => {
    for (const worse of [{ changeMs: [1100] }, { heapBytes: [5.4e7] }, { changeRenders: [4326] }, { changeCommits: [51] }, { loadFiles: [3] }, { loadBytes: [2.1e6] }]) {
      expect(verdict(side(), side(), side(worse)).code, JSON.stringify(worse)).toBe(1);
    }
  });

  it('gives no verdict when the two bases are 5 % apart', () => {
    const found = verdict(side(), side({ changeMs: [1100] }), side({ changeMs: [2000] }));
    expect(found.code).toBe(3);
    expect(found.lines[0]).toContain('no verdict');
  });

  it('still says that a count is worse on a noisy machine', () => {
    expect(verdict(side(), side({ changeMs: [1100] }), side({ changeRenders: [5000] })).code).toBe(1);
  });
});
