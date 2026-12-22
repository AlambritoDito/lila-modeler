// Layouts of Studio as data (#1100).
import { describe, expect, it } from 'vitest';
import type { BuiltIn, Layout, PanelId, Side, StoredLayouts } from '../contracts';
import {
  type Action, arrange, BUILT_IN, CENTRE, currentLayout, defaultLayout, defaults, LIMITS, limits,
  MAX_USER_LAYOUTS, PANELS, placeOf, reduce, sanitise, SIDES,
} from './modelo';

/** A state from the defaults by a list of actions, every one checked against the sanitiser. */
const after = (...actions: Action[]): StoredLayouts => actions.reduce((state, action) => {
  const next = reduce(state, action);
  expect(sanitise(next)).toStrictEqual(next);
  return next;
}, defaults());
const now = (...actions: Action[]): Layout => currentLayout(after(...actions));
const tabs = (l: Layout, side: Side) => l.docks[side].groups.map((g) => g.panels);

/** The stored defaults with one thing damaged. */
type Loose = { v: unknown; current: unknown; layouts: any[]; folded: unknown }; // eslint-disable-line @typescript-eslint/no-explicit-any
const damaged = (damage: (s: Loose) => void): StoredLayouts => {
  const s = JSON.parse(JSON.stringify(defaults())) as Loose;
  damage(s);
  return sanitise(JSON.stringify(s));
};

/** mulberry32: the seed of a failing run is in the message, and `SEED=n` repeats it. */
const SEED = Number(process.env.SEED ?? 1100);
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { next, below, pick: <T>(of: readonly T[]): T => of[below(of.length)]! };
}

describe('defaults', () => {
  it('are the six layouts of 4.2, sizes and docks', () => {
    const sizes = BUILT_IN.map((id) => {
      const d = defaultLayout(id).docks;
      return [id, ...SIDES.map((s) => `${d[s].size}${d[s].open ? '' : ' closed'}`)];
    });
    expect(sizes).toStrictEqual([
      ['model', '236', '300', '220 closed'],
      ['simulate', '260', '300', '200 closed'],
      ['results', '236 closed', '330', '230'],
      ['repository', '236', '300', '200'],
      ['risks', '236 closed', '300', '190'],
      ['read', '236', '300 closed', '200 closed'],
    ]);
    expect(tabs(defaultLayout('model'), 'left')).toStrictEqual([['navigator'], ['shapes']]);
    expect(tabs(defaultLayout('results'), 'right')).toStrictEqual([['summary'], ['inspector']]);
    expect(sanitise(defaults())).toStrictEqual(defaults());
  });
});

describe('sanitise', () => {
  it.each([
    ['text that is not JSON', '{nope'],
    ['null', null], ['the text null', 'null'], ['[]', '[]'], ['a string', '"layouts"'], ['a number', 7],
    ['{"model":{}}', '{"model":{}}'],
    ['another v', JSON.stringify({ ...reduce(defaults(), { type: 'use', layout: 'read' }), v: 2 })],
  ])('gives the defaults for %s', (_, value) => {
    expect(sanitise(value)).toStrictEqual(defaults());
  });

  it.each<[string, (s: Loose) => void]>([
    ['a layout that is not one', (s) => { s.layouts[0] = { id: 'model' }; }],
    ['a layout without any panel', (s) => { for (const x of SIDES) s.layouts[0].docks[x].groups = []; }],
    ['an unknown panel', (s) => { s.layouts[0].docks.right.groups[0].panels.push('constructor', 'terminal'); }],
    ['a panel twice', (s) => { s.layouts[0].docks.bottom.groups[0].panels.push('inspector'); }],
    ['three groups', (s) => { s.layouts[0].docks.left.groups.push({ panels: ['help'], active: 0, flex: 1 }); }],
    ['a negative size', (s) => { s.layouts[0].docks.left.size = -5; }],
    ['a huge size', (s) => { s.layouts[0].docks.left.size = 1e12; }],
    ['a size that is no number', (s) => { s.layouts[0].docks.left.size = '300'; }],
    ['an unknown layout', (s) => { s.layouts.push({ ...s.layouts[0], id: 'cooking' }); }],
    ['an unknown current layout', (s) => { s.current = 'constructor'; }],
    ['a dock that is not one', (s) => { s.layouts[0].docks.right = 3; }],
  ])('gives the default for %s', (_, damage) => {
    expect(damaged(damage)).toStrictEqual(defaults());
  });

  it('clamps a size that is only out of its limits', () => {
    const s = damaged((x) => { x.layouts[0].docks.left.size = 90; x.layouts[0].docks.right.size = 900; });
    expect([s.layouts[0]!.docks.left.size, s.layouts[0]!.docks.right.size]).toStrictEqual([200, 480]);
  });

  it('keeps the same tab in front when one before it is dropped', () => {
    const s = damaged((x) => { x.layouts[0].docks.bottom.groups[0] = { panels: ['gone', 'uses', 'problems'], active: 2, flex: 1 }; });
    expect(s.layouts[0]!.docks.bottom.groups[0]).toStrictEqual({ panels: ['uses', 'problems'], active: 1, flex: 1 });
  });

  it('does not let an unreadable dock take back a panel that was moved away from it', () => {
    const s = damaged((x) => { x.layouts[0].docks.right.groups[0].panels = ['navigator']; x.layouts[0].docks.left = null; });
    expect(tabs(s.layouts[0]!, 'right')).toStrictEqual([['navigator']]);
    expect(tabs(s.layouts[0]!, 'left')).toStrictEqual([['shapes']]);
  });

  it('keeps four layouts of the user at most, and only those with a name', () => {
    const s = damaged((x) => {
      const user = (id: string, name: unknown) => ({ ...x.layouts[0], id, name });
      x.layouts.push(user('user-a', ' '), user('user-b', 'B'), user('user-b', 'again'), user('user-', 'no id'),
        ...['c', 'd', 'e', 'f'].map((n) => user(`user-${n}`, n)));
    });
    expect(s.layouts.slice(BUILT_IN.length).map((l) => l.name)).toStrictEqual(['B', 'c', 'd', 'e']);
  });

  it.each(['constructor', '__proto__', 'toString'])('stores and reads a layout named %s as any other (#762)', (name) => {
    const saved = after({ type: 'save-as', name });
    expect(currentLayout(sanitise(JSON.stringify(saved))).name).toBe(name);
    // And as the id of one, which only a hand could have written.
    const s = damaged((x) => { x.layouts.push({ ...x.layouts[0], id: `user-${name}`, name }); x.current = `user-${name}`; });
    expect(currentLayout(s)).toStrictEqual({ ...defaultLayout('model'), id: `user-${name}`, name });
  });

  it(`never throws on random values, and what it gives it keeps (seed ${SEED})`, () => {
    const r = random(SEED);
    const words = ['v', 'current', 'layouts', 'folded', 'id', 'name', 'docks', 'left', 'right', 'bottom', 'size', 'open',
      'groups', 'panels', 'active', 'flex', 'detached', 'model', 'user-1', '__proto__', 'constructor', 'length', ...PANELS];
    const value = (depth: number): unknown => {
      switch (r.below(depth > 3 ? 6 : 9)) {
        case 0: return null;
        case 1: return r.next() < 0.5;
        case 2: return r.pick([0, 1, 2, -1, 250, 1e9, 0.5, Number.NaN, Infinity]);
        case 3: return r.pick(words);
        case 4: return undefined;
        case 5: return '{"v":1';
        case 6: return Array.from({ length: r.below(5) }, () => value(depth + 1));
        default: return Object.fromEntries(Array.from({ length: r.below(6) }, () => [r.pick(words), value(depth + 1)]));
      }
    };
    // A whole state with random parts in it goes much deeper than a random value alone.
    const spoil = (node: unknown, depth: number): unknown => {
      if (r.next() < 0.08) return value(depth);
      if (Array.isArray(node)) return [...node.map((n) => spoil(n, depth + 1)), ...(r.next() < 0.1 ? [value(3)] : [])];
      if (node && typeof node === 'object') {
        return Object.fromEntries(Object.entries(node).map(([k, n]) => [k, spoil(n, depth + 1)]));
      }
      return node;
    };
    const full = after({ type: 'save-as', name: 'Mine' });
    for (let i = 0; i < 1000; i += 1) {
      const input = i % 2 ? spoil(full, 0) : value(0);
      const out = sanitise(i % 4 === 1 ? JSON.stringify(input) : input);
      const at = `seed ${SEED}, value ${i}`;
      expect(sanitise(out), at).toStrictEqual(out);
      expect(out.layouts.slice(0, BUILT_IN.length).map((l) => l.id), at).toStrictEqual(BUILT_IN);
      for (const l of out.layouts) check(l, at);
    }
  }, 60_000);
});

/** Every panel once, docked or detached or closed; two groups at most; sizes within their limits. */
function check(l: Layout, at: string): void {
  const placed = [...SIDES.flatMap((s) => l.docks[s].groups.flatMap((g) => g.panels)), ...l.detached];
  expect(new Set(placed).size, at).toBe(placed.length);
  expect(placed.length, at).toBeGreaterThan(0);
  expect(placed.filter((p) => !PANELS.includes(p)), at).toStrictEqual([]);
  for (const side of SIDES) {
    const d = l.docks[side];
    expect(d.groups.length, at).toBeLessThanOrEqual(2);
    expect(d.size, at).toBeGreaterThanOrEqual(LIMITS[side].min);
    expect(d.size, at).toBeLessThanOrEqual(LIMITS[side].max);
    if (!d.groups.length) expect(d.open, at).toBe(false);
    for (const g of d.groups) {
      expect(g.panels.length, at).toBeGreaterThan(0);
      expect(g.panels[g.active], at).toBeDefined();
    }
  }
}

describe('reduce', () => {
  it('moves a panel to another dock and brings it to the front', () => {
    const l = now({ type: 'move', panel: 'shapes', side: 'right' });
    expect(tabs(l, 'left')).toStrictEqual([['navigator']]);
    expect(l.docks.right.groups[0]).toStrictEqual({ panels: ['inspector', 'shapes'], active: 1, flex: 1 });
  });

  it('stacks into a chosen group, also when the group before it empties', () => {
    const l = now({ type: 'use', layout: 'results' }, { type: 'stack', panel: 'summary', side: 'right', group: 1 });
    expect(tabs(l, 'right')).toStrictEqual([['inspector', 'summary']]);
    const state = defaults();
    expect(reduce(state, { type: 'stack', panel: 'help', side: 'left', group: 5 })).toBe(state);
  });

  it('splits a dock in two, never in three, and not a panel from itself', () => {
    const l = now({ type: 'split', panel: 'uses', side: 'right', at: 0 });
    expect(tabs(l, 'right')).toStrictEqual([['uses'], ['inspector']]);
    expect(tabs(l, 'bottom')).toStrictEqual([['elements', 'problems']]);
    // "Split from its group", in the same dock.
    expect(tabs(now({ type: 'split', panel: 'uses', side: 'bottom', at: 1 }), 'bottom'))
      .toStrictEqual([['elements', 'problems'], ['uses']]);
    const state = defaults();
    expect(reduce(state, { type: 'split', panel: 'uses', side: 'left', at: 1 })).toBe(state);
    expect(reduce(state, { type: 'split', panel: 'inspector', side: 'right', at: 1 })).toBe(state);
    // Alone in one of two groups it may change places with the other.
    expect(tabs(now({ type: 'split', panel: 'shapes', side: 'left', at: 0 }), 'left'))
      .toStrictEqual([['shapes'], ['navigator']]);
    expect(reduce(state, { type: 'split', panel: 'shapes', side: 'left', at: 1 })).toBe(state);
  });

  it('closes a panel, gives the front to its neighbour, and leaves the last of a dock in the rail', () => {
    const l = now({ type: 'show', panel: 'uses' }, { type: 'close', panel: 'uses' });
    expect(l.docks.bottom.groups[0]).toStrictEqual({ panels: ['elements', 'problems'], active: 1, flex: 1 });
    expect(placeOf(l, 'uses')).toBeNull();
    const last = now({ type: 'close', panel: 'inspector' });
    expect(tabs(last, 'right')).toStrictEqual([['inspector']]);
    expect(last.docks.right.open).toBe(false);
  });

  it('shows a panel where it is, or a closed one in its default dock', () => {
    expect(now({ type: 'show', panel: 'problems' }).docks.bottom).toMatchObject({ open: true, groups: [{ active: 2 }] });
    expect(tabs(now({ type: 'show', panel: 'help' }), 'bottom')).toStrictEqual([['elements', 'uses', 'problems', 'help']]);
  });

  it('folds a dock, and never opens an empty one', () => {
    expect(now({ type: 'fold', side: 'left', open: false }).docks.left.open).toBe(false);
    expect(now({ type: 'move', panel: 'inspector', side: 'left' }, { type: 'fold', side: 'right', open: true })
      .docks.right).toStrictEqual({ size: 300, open: false, groups: [] });
  });

  it('resizes within the limits, and closes under 60 % of the minimum', () => {
    const to = (size: number) => now({ type: 'resize', side: 'left', size }).docks.left;
    expect([to(250.4).size, to(120).size, to(9999).size, to(Infinity).size]).toStrictEqual([250, 200, 420, 420]);
    expect(to(119)).toMatchObject({ size: 236, open: false });
    expect(to(Number.NaN)).toMatchObject({ size: 236, open: true });
  });

  it('resets the current layout to exactly its default, and only that one', () => {
    for (const id of BUILT_IN) {
      const moved: Action[] = [{ type: 'use', layout: id }, { type: 'move', panel: 'inspector', side: 'bottom' },
        { type: 'resize', side: 'left', size: 400 }, { type: 'close', panel: 'problems' }];
      expect(now(...moved, { type: 'reset' })).toStrictEqual(defaultLayout(id));
    }
    const other = after({ type: 'resize', side: 'left', size: 400 }, { type: 'use', layout: 'read' }, { type: 'reset' });
    expect(other.layouts[0]!.docks.left.size).toBe(400);
  });

  it('saves up to four layouts, renames and deletes them, and never the six', () => {
    const four = Array.from({ length: MAX_USER_LAYOUTS }, (_, i): Action => ({ type: 'save-as', name: `L${i}` }));
    const state = after(...four);
    expect(state.current).toBe('user-4');
    for (const action of [
      { type: 'save-as', name: 'five' }, { type: 'delete', layout: 'model' }, { type: 'rename', layout: 'read', name: 'x' },
      { type: 'rename', layout: 'user-1', name: '  ' }, { type: 'delete', layout: 'user-9' }, { type: 'use', layout: 'user-9' },
      { type: 'reset' },
    ] as const) expect(reduce(state, action), action.type).toBe(state);
    const s = after(...four, { type: 'rename', layout: 'user-2', name: ` ${'n'.repeat(80)}` }, { type: 'delete', layout: 'user-4' });
    expect(s.current).toBe('model');
    expect(s.layouts.find((l) => l.id === 'user-2')!.name).toBe('n'.repeat(60));
    expect(after(...four, { type: 'delete', layout: 'user-2' }, { type: 'save-as', name: 'new' }).current).toBe('user-2');
  });

  it(`holds its rules over 5,000 random actions (seed ${SEED})`, () => {
    const r = random(SEED);
    const panel = () => r.pick<PanelId>(PANELS);
    const side = () => r.pick<Side>(SIDES);
    const layout = () => r.pick<Layout['id']>([...BUILT_IN, 'user-1', 'user-2', 'user-3', 'user-4']);
    const name = () => r.pick(['a', ' b ', '', '__proto__', 'x'.repeat(59) + ' y']);
    const action = (): Action => r.pick<() => Action>([
      () => ({ type: 'use', layout: layout() }),
      () => ({ type: 'show', panel: panel() }),
      () => ({ type: 'move', panel: panel(), side: side() }),
      () => ({ type: 'stack', panel: panel(), side: side(), group: r.below(3) }),
      () => ({ type: 'split', panel: panel(), side: side(), at: r.pick([0, 1]) }),
      () => ({ type: 'close', panel: panel() }),
      () => ({ type: 'close', panel: panel() }),
      () => ({ type: 'fold', side: side(), open: r.next() < 0.5 }),
      () => ({ type: 'resize', side: side(), size: r.below(1600) - 100 }),
      () => r.next() < 0.2 ? { type: 'reset' } : { type: 'show', panel: panel() },
      () => ({ type: 'save-as', name: name() }),
      () => ({ type: 'rename', layout: layout(), name: name() }),
      () => ({ type: 'delete', layout: layout() }),
    ])();
    let state = defaults();
    for (let i = 0; i < 5000; i += 1) {
      const a = action();
      const before = JSON.stringify(state);
      const next = reduce(state, a);
      const at = `seed ${SEED}, action ${i}: ${JSON.stringify(a)}`;
      expect(JSON.stringify(state), at).toBe(before); // the previous state is not touched
      expect(sanitise(next), at).toStrictEqual(next);
      expect(sanitise(JSON.stringify(next)), at).toStrictEqual(next);
      expect(next === state, at).toBe(JSON.stringify(next) === before);
      for (const l of next.layouts) if (!state.layouts.includes(l)) check(l, at);
      state = next;
    }
  }, 60_000);
});

describe('arrange', () => {
  /** Every dock open at its largest: the worst the centre can get. */
  const open = (id: BuiltIn): Layout => now({ type: 'use', layout: id }, ...SIDES.flatMap((s): Action[] => [
    { type: 'fold', side: s, open: true }, { type: 'resize', side: s, size: LIMITS[s].max }]));

  it.each([[640, 360], [720, 450], [820, 900], [1280, 720]])('keeps 400 px of centre at %i × %i', (width, height) => {
    for (const id of BUILT_IN) {
      for (const l of [open(id), defaultLayout(id)]) {
        const a = arrange(l, { width, height });
        expect(a.centre, id).toBeGreaterThanOrEqual(CENTRE);
        expect(a.centre, id).toBe(width - a.left.size - a.right.size);
      }
    }
  });

  it('gives way on the left first, then on the right, and brings it back in a wider window', () => {
    const l = defaultLayout('model');
    const at = (width: number) => { const a = arrange(l, { width, height: 900 }); return [a.left.state, a.right.state]; };
    expect(at(936)).toStrictEqual(['docked', 'docked']);
    expect(at(935)).toStrictEqual(['rail', 'docked']);
    expect(at(731)).toStrictEqual(['rail', 'docked']);
    expect(at(700)).toStrictEqual(['rail', 'rail']);
    expect(at(1440)).toStrictEqual(['docked', 'docked']);
    expect(l).toStrictEqual(defaultLayout('model'));
  });

  it('draws a panel asked for from a rail as a drawer while there is no room', () => {
    const l = now({ type: 'show', panel: 'navigator' });
    const a = arrange(l, { width: 640, height: 360 });
    expect(a.left).toStrictEqual({ state: 'rail', size: 31, drawer: 260 });
    expect(a.bottom.state).toBe('rail');
    expect(arrange(defaultLayout('repository'), { width: 640, height: 360 }).bottom)
      .toStrictEqual({ state: 'rail', size: 29, drawer: 200 });
  });

  it('turns the top bar into menus, and in a short window drops the status bar and the overview', () => {
    const l = defaultLayout('repository');
    const flags = (width: number, height: number) => {
      const a = arrange(l, { width, height });
      return [a.layoutsAsMenu, a.searchAsButton, a.statusBar, a.overview, a.bottom.state];
    };
    expect(flags(1100, 480)).toStrictEqual([false, false, true, true, 'docked']);
    expect(flags(1099, 479)).toStrictEqual([true, false, false, false, 'rail']);
    expect(flags(819, 900)).toStrictEqual([true, true, true, true, 'docked']);
  });

  it('keeps a side dock under 40 % of the window and the bottom one under 60 %', () => {
    expect(limits('left', { width: 800, height: 600 })).toStrictEqual({ min: 200, max: 320 });
    expect(limits('right', { width: 640, height: 600 })).toStrictEqual({ min: 256, max: 256 });
    expect(limits('bottom', { width: 800, height: 600 })).toStrictEqual({ min: 120, max: 360 });
    const a = arrange(open('repository'), { width: 1000, height: 700 });
    expect([a.right.size, a.bottom.size]).toStrictEqual([400, 420]);
  });

  it('takes no room for a dock without panels', () => {
    const l = now({ type: 'move', panel: 'inspector', side: 'left' });
    expect(arrange(l, { width: 1280, height: 720 }).right).toStrictEqual({ state: 'none', size: 0, drawer: 0 });
  });
});
