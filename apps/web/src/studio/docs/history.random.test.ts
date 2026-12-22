// The history of #1103 against a model that knows only what the browser stack holds and what was on
// screen at each entry: random walks of opening, go(n), typed addresses, removals and reloads.
import { describe, expect, it } from 'vitest';
import type { Address, Selection } from '../contracts';
import { hashOf, HOME } from './address';
import { createDocs, type Docs } from './docs';
import { browser, fake, memory } from './fake.fixture';
import { shown } from './tabs';

const slugs = ['a', 'b', 'c', 'd'];
const documents: readonly Address[] = [HOME, { doc: 'view', view: 'raci' },
  ...slugs.flatMap((process): Address[] => [{ doc: 'process', process, facet: 'diagram' }, { doc: 'process', process, facet: 'card' }])];

interface Screen { readonly address: Address; readonly selection: Selection }

function walk(seed: number): void {
  let state = seed;
  const below = (n: number): number => (state = (state * 48271) % 2147483647) % n;
  const pick = <T>(list: readonly T[]): T => list[below(list.length)]!;

  let present: readonly string[] = slugs;
  const b = browser();
  const storage = memory();
  const start = (): Docs => createDocs({ project: fake(present), win: b.win, storage });
  let docs = start();
  let reloaded = false;
  const log: string[] = [];

  // The model: the screen of each entry; `null` is the entry of an address that names nothing.
  const has = (a: Address): boolean => !('process' in a) || present.includes(a.process);
  const seen = (s: Screen): string => `${hashOf(s.address)} ${s.selection.items
    .filter((r) => r.kind !== 'element' || present.includes(r.process)).map((r) => (r.kind === 'element' ? `${r.process}/${r.id}` : '')).join()}`;
  const screen = (): Screen => ({ address: shown(docs.get().tabs)!, selection: docs.get().selection });
  let stack: (Screen | null)[] = [screen()];
  let at = 0;

  /** Where the browser lands on `to`: what must be shown, and on which entry. */
  function land(to: number): { index: number; expected: string } {
    const now = seen(screen());
    const dir = to < at ? -1 : 1;
    const end = stack.at(-1) === null ? stack.length - 2 : stack.length - 1;
    let j = to;
    if (stack[j] === null) j--; // bounced: one back from the entry that names nothing
    if (j === at) return { index: at, expected: now };
    const lands = stack[j]!;
    if (has(lands.address) && (Math.abs(j - at) > 1 || seen(lands) !== now)) return { index: j, expected: seen(lands) };
    for (; j !== (dir < 0 ? 0 : end); j += dir) {
      const next = stack[j + dir]!;
      if (has(next.address) && seen(next) !== now) return { index: j + dir, expected: seen(next) };
    }
    return { index: j, expected: now };
  }

  const somewhere = (from: number, to: number): boolean => stack.slice(from, to).some((s) => s !== null && has(s.address) && seen(s) !== seen(screen()));

  for (let n = 0; n < 40; n++) {
    const action = pick(['open', 'open', 'open', 'select', 'close', 'go', 'go', 'go', 'back', 'forward', 'good', 'bad', 'remove', 'reload'] as const);
    const before = { at: b.at(), screen: seen(screen()) };
    let expected: string | undefined;
    let note = '';
    if (action === 'open') {
      const address = pick(documents.filter(has));
      note = hashOf(address);
      docs.open(address);
    } else if (action === 'select') {
      const { address } = screen();
      const ref = 'process' in address ? { kind: 'element' as const, process: address.process, id: pick(['x', 'y']) } : null;
      docs.select({ primary: ref, items: ref ? [ref] : [] });
    } else if (action === 'close') {
      docs.close(0, docs.get().tabs.halves[0].current);
    } else if (action === 'go' || action === 'back' || action === 'forward') {
      const by = action === 'back' ? -1 : action === 'forward' ? 1 : pick([-4, -3, -2, -1, 1, 2, 3]);
      note = String(by);
      const to = at + by;
      const can = action === 'go' || (by < 0 ? docs.get().canBack : docs.get().canForward);
      if (can && to >= 0 && to < stack.length) {
        const result = land(to);
        expected = result.expected;
        if (action === 'go') b.win.history.go(by); else docs[action]();
        expect(b.at(), `${seed}: ${log.join(' ')} ${action} ${note}`).toBe(result.index);
      }
    } else if (action === 'good') {
      const address = pick(documents.filter(has));
      note = hashOf(address);
      b.type(note);
      expect(hashOf(screen().address), `${seed}: ${log.join(' ')} typed ${note}`).toBe(note);
    } else if (action === 'bad') {
      expected = before.screen;
      b.type(pick(['#/planet/x', '#/process/constructor', '#/process/%E0%A4%A']));
      expect(docs.get().notice).not.toBeNull();
      stack.length = before.at + 1;
      stack.push(null);
    } else if (action === 'remove') {
      const slug = pick(slugs);
      const next = present.includes(slug) ? present.filter((s) => s !== slug) : [...present, slug];
      if (next.length > 0) docs.setProject(fake(present = next));
      note = slug;
    } else {
      docs.dispose();
      docs = start();
      reloaded = true;
      expected = before.screen;
    }
    log.push(`${action}${note && `(${note})`}`);
    const where = `seed ${seed}: ${log.join(' ')}`;

    // A push drops what was ahead; wherever the browser rests, its entry is what is on screen.
    at = b.at();
    if ((action === 'open' || action === 'close' || action === 'good') && at > before.at) stack.length = at + 1;
    stack[at] = screen();

    if (expected !== undefined) expect(seen(screen()), where).toBe(expected);
    expect(has(screen().address), where).toBe(true);
    expect(screen().selection.items.every((r) => r.kind !== 'element' || present.includes(r.process)), where).toBe(true);
    expect(b.win.location.hash, where).toBe(hashOf(screen().address, screen().selection));
    // A step that leads somewhere is offered; until a reload, one that is offered leads somewhere.
    const end = stack.at(-1) === null ? stack.length - 1 : stack.length;
    for (const [offered, real] of [[docs.get().canBack, somewhere(0, at)], [docs.get().canForward, somewhere(at + 1, end)]]) {
      if (!reloaded) expect(offered, where).toBe(real);
      else if (real) expect(offered, where).toBe(true);
    }
  }
}

describe('Back and Forward, at random (#1103)', () => {
  it('agrees with a model of the browser stack', () => {
    for (let seed = 1; seed <= 600; seed++) walk(seed);
  }, 60_000);
});
