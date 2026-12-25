import { describe, expect, it } from 'vitest';
import { count } from './count.mjs';

describe('the counting rule of 6.1 (#1090)', () => {
  const on = (surface, covered = false) => ({ surface, covered });

  it('counts nothing for no action', () => {
    expect(count('canvas', [])).toEqual({ actions: 0, crossings: 0, covers: 0 });
  });

  it('counts a change of surface when the region is not the one of the previous action', () => {
    expect(count('canvas', [on('canvas'), on('right panel'), on('right panel'), on('canvas')]))
      .toEqual({ actions: 4, crossings: 2, covers: 0 });
    expect(count('page', [on('canvas')]).crossings).toBe(1);
  });

  it('counts each time a modal covers the diagram, not each action under it', () => {
    expect(count('canvas', [on('menu'), on('dialog', true), on('dialog', true), on('dialog'), on('dialog', true)]))
      .toEqual({ actions: 5, crossings: 2, covers: 2 });
  });
});
