import { describe, expect, it } from 'vitest';
import type { Address } from '../contracts';
import { HOME } from './address';
import { reduce, shown, START, type Tabs, type TabsAction } from './tabs';

const diagram = (process: string): Address => ({ doc: 'process', process, facet: 'diagram' });
const card = (process: string): Address => ({ doc: 'process', process, facet: 'card' });
const run = (...actions: TabsAction[]): Tabs => actions.reduce(reduce, START);
const open = (address: Address, beside = false): TabsAction => ({ type: 'open', address, beside });
const drop = (...gone: Address[]): TabsAction => ({ type: 'drop', gone: (a) => gone.some((g) => JSON.stringify(g) === JSON.stringify(a)) });

describe('tabs in two halves (#1103)', () => {
  it('keeps one tab per document: a facet changes it', () => {
    const t = run(open(diagram('a')), open(diagram('b')), open(card('a')));
    expect(t.halves[0].tabs).toEqual([HOME, card('a'), diagram('b')]);
    expect(shown(t)).toEqual(card('a'));
  });

  it('opening in one half does not change the other', () => {
    const split = run(open(diagram('a')), open(diagram('b'), true));
    const next = reduce(split, open(diagram('c')));
    expect(next.halves[0]).toBe(split.halves[0]);
    expect(shown(next)).toEqual(diagram('c'));
  });

  it('never has a diagram in both halves: beside moves it, a plain open goes to it', () => {
    let t = run(open(diagram('a')), open(diagram('b')), open(diagram('b'), true));
    expect(t.halves.map((h) => h.tabs)).toEqual([[HOME, diagram('a')], [diagram('b')]]);
    expect(t.active).toBe(1);
    t = reduce(t, open(diagram('a')));
    expect(t.halves.map((h) => h.tabs)).toEqual([[HOME, diagram('a')], [diagram('b')]]);
    expect(t.active).toBe(0);
    // A card stands beside its diagram; asking it for the diagram goes there.
    t = reduce(t, open(card('b')));
    expect(shown(t, 0)).toEqual(card('b'));
    expect(shown(t, 1)).toEqual(diagram('b'));
    t = reduce(t, open(diagram('b')));
    expect(t.active).toBe(1);
    expect(t.halves[0].tabs).toContainEqual(card('b'));
  });

  it('beside what is alone stays in one half', () => {
    const t = reduce(run(open(diagram('a')), { type: 'close', half: 0, index: 0 }), open(diagram('a'), true));
    expect(t.halves.map((h) => h.tabs)).toEqual([[diagram('a')], []]);
    expect(t.active).toBe(0);
  });

  it('closing shows the neighbour, joins the halves, and ends on Home', () => {
    let t = run(open(diagram('a')), open(diagram('b'), true), { type: 'focus', half: 0 });
    t = reduce(t, { type: 'close', half: 0, index: 1 });
    expect(shown(t)).toEqual(HOME);
    t = reduce(t, { type: 'close', half: 0, index: 0 });
    expect(t).toEqual({ halves: [{ tabs: [diagram('b')], current: 0 }, { tabs: [], current: 0 }], active: 0 });
    expect(reduce(t, drop(diagram('b'))).halves[0].tabs).toEqual([HOME]);
  });

  it('dropping what is gone keeps the tab shown', () => {
    const t = run(open(diagram('a')), open(diagram('b')), open(diagram('c')));
    expect(shown(reduce(t, drop(diagram('a'))))).toEqual(diagram('c'));
  });
});
