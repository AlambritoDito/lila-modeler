// Random gestures on the store and a fake canvas, against an oracle of a few lines that shares no
// code with them. Seeded: a failure names the seed and the step.
import { expect, it } from 'vitest';
import type { Ref } from '../contracts';
import { linkCanvas } from './canvas';
import { createSelection } from './store';

function random(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296 * n) | 0;
  };
}

// The oracle's things are strings `group.name`; only `e1` and `e2` (two processes) group.
const IDS = ['a', '__proto__', 'constructor', 'b'];
const ALL = ['e1', 'e2', 'r'].flatMap((g) => IDS.map((id) => `${g}.${id}`));
const toRef = (s: string): Ref => {
  const [g, id] = s.split('.') as [string, string];
  return g === 'r' ? { kind: 'object', type: 'role', id } : { kind: 'element', process: g, id };
};
const text = (r: Ref): string => (r.kind === 'element' ? `${r.process}.${r.id}` : r.kind === 'object' ? `r.${r.id}` : '?');
const together = (all: string[]): string[] => {
  const main = all.at(-1);
  if (main === undefined) return [];
  return main[0] === 'e' && all.every((s) => s.slice(0, 2) === main.slice(0, 2)) ? all : [main];
};

it('the selection, the trail and the canvas agree with the oracle', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const next = random(seed);
    const gone = new Set<string>();
    let items: string[] = [], primary: string | null = null, trail: string[] = [];
    const store = createSelection({ open: () => {}, half: () => 0, front: () => '', exists: (r) => !gone.has(text(r)) });
    let drawn: readonly string[] = [];
    let emit: (ids: readonly string[]) => void = () => {};
    const link = linkCanvas(store, { kind: 'process', process: 'e1' }, {
      has: (id) => !gone.has(`e1.${id}`),
      select: (ids) => { drawn = ids; emit(ids); },
      onSelect: (listener) => { emit = listener; return () => {}; },
    });
    const sorted = (a: string[]): string => [...a].sort().join();
    const set = (all: string[], main: string | null): void => { items = all; primary = main; };
    for (let step = 0; step < 60; step += 1) {
      const x = ALL[next(ALL.length)]!;
      const op = next(9);
      if (op === 0 || op === 1) { // go, follow
        (op === 0 ? store.go : store.follow)(toRef(x));
        if (!gone.has(x)) {
          const from = primary;
          const after = op === 0 ? [] : from === null || from === x ? trail : [...trail.filter((t) => t !== x && t !== from), from].slice(-3);
          if (primary !== x || items.length !== 1 || after.join() !== trail.join()) { set([x], x); trail = after; }
        }
      } else if (op === 2) { // add
        store.go(toRef(x), { add: true });
        if (!gone.has(x)) {
          if (items.includes(x)) {
            const rest = items.filter((i) => i !== x);
            set(rest, primary === x ? rest.at(-1) ?? null : primary);
          } else set(together([...items, x]), x);
          trail = [];
        }
      } else if (op === 3) { // a gesture on the canvas
        const picks = IDS.filter((id) => !gone.has(`e1.${id}`) && next(3) === 0);
        drawn = picks;
        emit(picks);
        const all = picks.map((id) => `e1.${id}`);
        if (sorted(all) !== sorted(items)) { set(all, all.at(-1) ?? null); trail = []; }
      } else if (op === 4) { // a step of the trail
        store.back(toRef(x));
        const at = trail.indexOf(x);
        if (at >= 0 && !gone.has(x)) { set([x], x); trail = trail.slice(0, at); }
      } else if (op === 5 || op === 6) { // removed or returned, then the project changed
        if (op === 5) gone.add(x); else gone.delete(x);
        store.prune();
        items = items.filter((i) => !gone.has(i));
        if (primary !== null && gone.has(primary)) primary = items.at(-1) ?? null;
        trail = trail.filter((i) => !gone.has(i));
        const done = link.drawing();
        drawn = [];
        emit([]);
        done();
      } else if (op === 7) { // Back of the window
        const all = [x, ALL[next(ALL.length)]!];
        store.set({ primary: toRef(x), items: all.map(toRef) });
        const there = [...new Set(all)].filter((i) => !gone.has(i));
        const main = gone.has(x) ? there.at(-1) ?? null : x;
        const grouped = main !== null && main[0] === 'e' && there.every((i) => i.slice(0, 2) === main.slice(0, 2));
        const want = main === null ? [] : grouped ? there : [main];
        if (main !== primary || sorted(want) !== sorted(items)) { set(want, main); trail = []; }
      } else { // undo shows it
        store.show(toRef(x));
        if (!gone.has(x)) {
          if (primary !== x) trail = [];
          set([x], x);
        }
      }
      const at = `seed ${seed} step ${step} op ${op}`;
      const { selection } = store.get();
      expect(sorted(selection.items.map(text)), at).toBe(sorted(items));
      expect(selection.primary && text(selection.primary), at).toBe(primary);
      expect(store.get().trail.map(text), at).toEqual(trail);
      expect(sorted([...drawn]), at).toBe(sorted(items.filter((i) => i.startsWith('e1.')).map((i) => i.slice(3))));
    }
  }
});
