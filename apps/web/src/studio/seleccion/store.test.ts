import { describe, expect, it, vi } from 'vitest';
import type { Address, Ref, Selection } from '../contracts';
import { keyOf } from '../refs';
import { createSelection, TRAIL, type SelectionStore, type Window } from './store';

const el = (id: string, process = 'archive'): Ref => ({ kind: 'element', process, id });
const role = (id: string): Ref => ({ kind: 'object', type: 'role', id });
const node = (id: string, map = 'main'): Ref => ({ kind: 'map-node', map, id });

function setup(more: Partial<Window> = {}) {
  const gone = new Set<string>();
  const opened: { address: Address; how: { beside?: boolean; selection?: Selection } }[] = [];
  let half: 0 | 1 = 0;
  const fronts = ['', ''];
  const store = createSelection({
    half: () => half,
    front: (h) => fronts[h]!,
    exists: (ref) => !gone.has(keyOf(ref)),
    ...more,
    open: (address, how = {}) => {
      fronts[half] = JSON.stringify(address);
      opened.push({ address, how });
      more.open?.(address, how);
    },
  });
  return { store, opened, gone, use: (h: 0 | 1) => { half = h; }, front: (h: 0 | 1, name: string) => { fronts[h] = name; } };
}
const primary = (s: SelectionStore): Ref | null => s.get().selection.primary;
const items = (s: SelectionStore): readonly Ref[] => s.get().selection.items;

describe('the selection', () => {
  it('a click selects and opens nothing', () => {
    const { store, opened } = setup();
    store.go(el('Task_a'));
    expect(store.get().selection).toEqual({ primary: el('Task_a'), items: [el('Task_a')] });
    expect(opened).toEqual([]);
  });

  it('has several elements only from one process or one map', () => {
    const { store } = setup();
    store.go(el('a'));
    store.go(el('b'), { add: true });
    expect(items(store)).toEqual([el('a'), el('b')]);
    expect(primary(store)).toEqual(el('b'));
    store.go(el('a', 'billing'), { add: true });
    expect(items(store)).toEqual([el('a', 'billing')]);
    store.go(node('n'));
    store.go(node('m'), { add: true });
    expect(items(store)).toEqual([node('n'), node('m')]);
    store.go(role('x'), { add: true });
    expect(items(store)).toEqual([role('x')]);
    store.go(role('y'), { add: true });
    expect(items(store)).toEqual([role('y')]);
    store.pick([el('a'), role('x'), el('b')]);
    expect(items(store)).toEqual([el('b')]);
  });

  it('adding what is selected takes it out', () => {
    const { store } = setup();
    store.pick([el('a'), el('b'), el('c')]);
    store.go(el('a'), { add: true });
    expect(store.get().selection).toEqual({ primary: el('c'), items: [el('b'), el('c')] });
    store.go(el('c'), { add: true });
    expect(primary(store)).toEqual(el('b'));
    store.go(el('b'), { add: true });
    expect(store.get().selection).toEqual({ primary: null, items: [] });
  });

  it('opens the document of each kind, with the selection for the place gone to', () => {
    const { store, opened } = setup();
    store.go(role('first'));
    const seen: (Ref | null)[] = [];
    const to: [Ref, Address][] = [
      [el('a'), { doc: 'process', process: 'archive', facet: 'diagram' }],
      [{ kind: 'process', process: 'billing' }, { doc: 'process', process: 'billing', facet: 'diagram' }],
      [node('n'), { doc: 'map', map: 'main', facet: 'canvas' }],
      [{ kind: 'map', map: 'main' }, { doc: 'map', map: 'main', facet: 'canvas' }],
      [role('x'), { doc: 'object', type: 'role', id: 'x' }],
    ];
    for (const [ref, address] of to) {
      store.go(ref, { open: true });
      expect(opened.at(-1)).toEqual({ address, how: { selection: { primary: ref, items: [ref] } } });
      seen.push(primary(store));
    }
    expect(seen).toEqual(to.map(([ref]) => ref));
    store.go(el('a'), { beside: true });
    expect(opened.at(-1)?.how.beside).toBe(true);
  });

  it('has not moved the selection when the documents are asked: the place left keeps it', () => {
    let at: Ref | null = null;
    const { store } = setup({ open: () => { at = primary(store); } });
    store.go(role('left'));
    store.go(el('a'), { open: true });
    expect(at).toEqual(role('left'));
    expect(primary(store)).toEqual(el('a'));
  });

  it('leaves what a jump was redirected to while it opened', () => {
    const { store } = setup({ open: () => { store.go(role('elsewhere')); } });
    store.go(el('a'), { open: true });
    expect(primary(store)).toEqual(role('elsewhere'));
  });

  it('keeps the trail of a followed link when the documents set the selection first', () => {
    const { store } = setup({ open: (_a, how) => { if (how?.selection) store.set(how.selection); } });
    store.go(role('a'));
    store.follow(role('b'), { open: true });
    expect(store.get().trail).toEqual([role('a')]);
  });

  it('an address only opens', () => {
    const { store, opened } = setup();
    store.go(role('x'));
    store.go({ doc: 'view', view: 'raci' }, { beside: true });
    expect(opened).toEqual([{ address: { doc: 'view', view: 'raci' }, how: { beside: true } }]);
    expect(primary(store)).toEqual(role('x'));
  });

  it('ignores what is not there and what is not a Ref, without turning it into text', () => {
    const { store, opened, gone } = setup();
    gone.add(keyOf(el('gone')));
    const poison = { toString() { throw new Error('coerced'); } };
    for (const bad of [el('gone'), null, 'role:x', 7, {}, { kind: 'role', id: 'x' }, { kind: 'element', process: 'p', id: poison },
      { kind: 'element', process: 'p', id: '' }, { kind: 'element', process: 'a/b', id: 'c' }, { kind: 'object', type: 'constructor', id: 'x' }]) {
      store.go(bad as Ref, { open: true });
      store.follow(bad as Ref);
      store.show(bad as Ref);
    }
    store.pick([poison as unknown as Ref, el('a')]);
    expect(items(store)).toEqual([el('a')]);
    expect(opened).toEqual([]);
  });

  it('selects, shows and leaves __proto__ and constructor like any other', () => {
    const { store } = setup();
    const shown: Ref[] = [];
    store.onReveal(0)((ref) => { shown.push(ref); return true; });
    store.go(el('__proto__', 'constructor'));
    store.follow({ kind: 'object', type: 'role', id: 'constructor' });
    store.follow(node('__proto__'));
    expect(store.get().trail).toEqual([el('__proto__', 'constructor'), role('constructor')]);
    store.back(role('constructor'));
    expect(primary(store)).toEqual(role('constructor'));
    store.show(el('__proto__', 'constructor'));
    expect(shown).toEqual([el('__proto__', 'constructor')]);
    store.go(el('constructor', 'constructor'), { add: true });
    expect(items(store)).toEqual([el('__proto__', 'constructor'), el('constructor', 'constructor')]);
    store.go(role('constructor'));
    expect(items(store)).toEqual([role('constructor')]);
  });

  it('loses what is removed, and so does the trail', () => {
    const { store, gone } = setup();
    store.go(role('a'));
    store.follow(role('b'));
    store.follow(el('x'));
    store.go(el('y'), { add: true });
    gone.add(keyOf(el('y')));
    gone.add(keyOf(role('a')));
    store.prune();
    expect(store.get().selection).toEqual({ primary: el('x'), items: [el('x')] });
    expect(store.get().trail).toEqual([]);
    gone.add(keyOf(el('x')));
    store.prune();
    expect(store.get().selection).toEqual({ primary: null, items: [] });
  });

  it('takes the selection of a place returned to, without what has gone since', () => {
    const { store, gone } = setup();
    gone.add(keyOf(el('b')));
    store.set({ primary: el('b'), items: [el('a'), el('b')] });
    expect(store.get().selection).toEqual({ primary: el('a'), items: [el('a')] });
    store.set({ primary: el('a'), items: [el('a'), el('c')] });
    expect(store.get().selection).toEqual({ primary: el('a'), items: [el('a'), el('c')] });
  });
});

describe('the trail', () => {
  it('is left by following links, and any other move clears it', () => {
    const { store } = setup();
    store.go(el('task'));
    store.follow(role('a'));
    store.follow(role('b'));
    expect(store.get().trail).toEqual([el('task'), role('a')]);
    store.follow(role('b'));
    expect(store.get().trail).toEqual([el('task'), role('a')]);
    store.follow(el('task'));
    expect(store.get().trail).toEqual([role('a'), role('b')]);
    store.go(el('other'));
    expect(store.get().trail).toEqual([]);
    store.follow(role('a'));
    store.pick([el('other')]);
    expect(store.get().trail).toEqual([]);
  });

  it(`keeps ${TRAIL}, and a step of it returns there`, () => {
    const { store } = setup();
    for (const id of ['a', 'b', 'c', 'd', 'e']) store.follow(role(id));
    expect(store.get().trail).toEqual([role('b'), role('c'), role('d')]);
    store.back(role('a'));
    expect(primary(store)).toEqual(role('e'));
    store.back(role('c'));
    expect(primary(store)).toEqual(role('c'));
    expect(store.get().trail).toEqual([role('b')]);
  });
});

describe('undo shows what changed where the person is', () => {
  const view = (log: string[], name: string, has: () => boolean) => () => { log.push(name); return has(); };

  it('asks the half in use, the other half, the panels, and only then opens', () => {
    const { store, opened, use } = setup();
    const log: string[] = [];
    const has = { panel: false, left: false, right: false };
    store.onReveal('panel')(view(log, 'panel', () => has.panel));
    store.onReveal(0)(view(log, 'left', () => has.left));
    store.onReveal(1)(view(log, 'right', () => has.right));
    use(1);
    store.show(el('a'));
    expect(log).toEqual(['right', 'left', 'panel', 'right']); // the last one: asked again for what was opened
    expect(opened).toHaveLength(1);
    log.length = 0;
    has.panel = true;
    store.show(el('b'));
    expect(log).toEqual(['right', 'left', 'panel']);
    expect(opened).toHaveLength(1);
    expect(primary(store)).toEqual(el('b'));
  });

  it('two views that contain it: the one of the half in use shows it, and the other is not moved', () => {
    const { store, opened } = setup();
    const log: string[] = [];
    store.onReveal(1)(view(log, 'right', () => true));
    store.onReveal(0)(view(log, 'left', () => true));
    store.show(role('x'));
    expect(log).toEqual(['left']);
    expect(opened).toEqual([]);
  });

  it('opens a document when no open view has it, and shows it there once the view is mounted and can', () => {
    const { store, opened } = setup();
    store.go(role('before'));
    store.show(el('a'));
    expect(opened).toEqual([{ address: { doc: 'process', process: 'archive', facet: 'diagram' }, how: { selection: { primary: el('a'), items: [el('a')] } } }]);
    let ready = false;
    const reveal = vi.fn(() => ready);
    const off = store.onReveal(0)(reveal);
    expect(reveal).toHaveBeenLastCalledWith(el('a'));
    ready = true;
    store.retry();
    store.retry();
    expect(reveal).toHaveBeenCalledTimes(2);
    off();
  });

  it('forgets what it wanted to show once the person selects something else', () => {
    const { store } = setup();
    store.show(el('a'));
    store.go(el('b'));
    store.go(el('a'));
    const reveal = vi.fn(() => true);
    store.onReveal(0)(reveal);
    expect(reveal).not.toHaveBeenCalled();
  });

  it('a removed object leaves the selection and opens nothing', () => {
    const { store, opened, gone } = setup();
    store.go(el('new'));
    gone.add(keyOf(el('new')));
    store.show(el('new'));
    expect(primary(store)).toBeNull();
    expect(opened).toEqual([]);
    store.show(null);
    expect(opened).toEqual([]);
  });

  it('skips a view that throws or leaves while asked, and stops if one moves the selection', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, opened } = setup();
    const later = vi.fn(() => true);
    let off = (): void => {};
    store.onReveal(0)(() => { off(); throw new Error('broken'); });
    off = store.onReveal(0)(later);
    store.show(el('a'));
    expect(later).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
    expect(error).toHaveBeenCalled();
    store.go(role('before'));
    const off2 = store.onReveal(0)(() => { store.go(role('mine')); return false; });
    store.show(el('b'));
    expect(primary(store)).toEqual(role('mine'));
    expect(opened).toHaveLength(1);
    off2();
    error.mockRestore();
  });
});

describe('a jump that opens', () => {
  const mounts: [string, (mount: () => void) => void | Promise<void>][] = [
    ['inside open', (mount) => mount()],
    ['in a microtask', async (mount) => { await null; mount(); }],
    ['in a later task', (mount) => new Promise((done) => setTimeout(() => { mount(); done(); }))],
  ];

  it.each(mounts)('asks the view of the document opened, mounted %s, though the view left had it', async (_name, later) => {
    let mounted: void | Promise<void> = undefined;
    const fresh = vi.fn(() => true);
    let off = (): void => {};
    const store: SelectionStore = setup({ open: () => { mounted = later(() => { off(); store.onReveal(0)(fresh); }); } }).store;
    const list = vi.fn(() => true);
    off = store.onReveal(0)(list);
    store.go(el('a'), { open: true });
    await mounted;
    expect(fresh.mock.calls).toEqual([[el('a')]]);
    // Shown once: nothing moves it again.
    store.retry();
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('asks a target that was already open at once', () => {
    const { store, use } = setup();
    const left = vi.fn(() => true);
    const right = vi.fn(() => true);
    store.onReveal(0)(left);
    store.onReveal(1)(right);
    store.go(el('a'), { open: true });
    expect(left.mock.calls).toEqual([[el('a')]]);
    expect(right).not.toHaveBeenCalled();
    use(1);
    store.go(el('b'), { beside: true });
    expect(right.mock.calls).toEqual([[el('b')]]);
  });

  it('the view left does not end the wait by registering again', () => {
    const { store } = setup();
    const list = vi.fn(() => true);
    const off = store.onReveal(0)(list);
    store.go(el('a'), { open: true });
    off();
    store.onReveal(0)(list)();
    const fresh = vi.fn(() => true);
    store.onReveal(0)(fresh);
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('a view left that has shown it is not asked again, and one that could not is', () => {
    const { store } = setup();
    let ready = false;
    const list = vi.fn(() => true);
    const kept = vi.fn(() => ready);
    store.onReveal(0)(list);
    store.onReveal(0)(kept);
    store.go(el('a'), { open: true });
    ready = true;
    store.retry();
    store.retry();
    expect(list).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledTimes(2);
  });

  it('a second jump before the UI redraws still waits for the document', () => {
    const { store } = setup();
    const off = store.onReveal(0)(() => true); // the list
    store.go(el('a'), { open: true });
    store.go(el('b'), { open: true });
    off();
    const fresh = vi.fn(() => true);
    store.onReveal(0)(fresh);
    expect(fresh.mock.calls).toEqual([[el('b')]]);
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ['in the other half', ({ store, use }) => { use(1); store.go(role('x'), { open: true }); use(0); }],
    ['for a document since replaced', ({ store, front }) => {
      store.go(role('x'), { open: true });
      front(0, JSON.stringify({ doc: 'process', process: 'archive', facet: 'diagram' }));
    }],
  ])('a wait %s does not count the views of a document in front as left', (_name, earlier) => {
    const s = setup();
    s.front(0, JSON.stringify({ doc: 'process', process: 'archive', facet: 'diagram' }));
    s.store.onReveal(0)((ref) => ref.kind === 'element');
    earlier(s);
    s.store.go(el('a'), { open: true });
    const fresh = vi.fn(() => true);
    s.store.onReveal(0)(fresh);
    expect(fresh).not.toHaveBeenCalled();
  });

  it('ends when a view of a document already in front shows it: no other is asked', () => {
    const { store, front } = setup();
    front(0, JSON.stringify({ doc: 'process', process: 'archive', facet: 'diagram' }));
    const canvas = vi.fn(() => true);
    store.onReveal(0)(canvas);
    store.go(el('a'), { open: true });
    store.retry();
    const fresh = vi.fn(() => true);
    store.onReveal(0)(fresh);
    expect(canvas).toHaveBeenCalledTimes(1);
    expect(fresh).not.toHaveBeenCalled();
  });

  it('is shown in the half it opened in, also when the person has gone to the other', () => {
    const { store, use } = setup();
    store.go(el('a'), { open: true });
    use(1);
    const other = vi.fn(() => true);
    const fresh = vi.fn(() => true);
    store.onReveal(1)(other);
    store.onReveal(0)(fresh);
    expect(other).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  type Setup = ReturnType<typeof setup>;
  const again = ({ store }: Setup): void => store.go(el('a'));
  it.each<[string, (s: Setup) => void]>([
    ['another object is selected', (s) => { s.store.go(role('x')); again(s); }],
    ['one more element is selected', ({ store }) => { store.go(el('b'), { add: true }); store.go(el('a')); }],
    ['the target is removed', (s) => {
      s.gone.add(keyOf(el('a')));
      s.store.prune();
      s.gone.clear();
      again(s);
    }],
    ['the person chooses the same thing', ({ store }) => { store.pick([el('a')]); }],
    ['the person opens an address', ({ store }) => { store.go({ doc: 'process', process: 'archive', facet: 'diagram' }); }],
    ['another document is in front when a view registers', ({ store, front }) => {
      front(0, 'raci');
      store.onReveal(0)(() => false);
      front(0, JSON.stringify({ doc: 'process', process: 'archive', facet: 'diagram' }));
    }],
    ['its document is closed, and the documents echo the selection', ({ store, front }) => {
      front(0, 'home');
      store.set(store.get().selection);
      front(0, JSON.stringify({ doc: 'process', process: 'archive', facet: 'diagram' }));
    }],
    ['undo finds it in another open view', ({ store }) => {
      const off = store.onReveal(1)(() => true);
      store.show(el('a'));
      off();
    }],
  ])('stops waiting when %s', (_name, end) => {
    const s = setup();
    s.store.go(el('a'), { open: true });
    end(s);
    expect(primary(s.store)).toEqual(el('a'));
    const fresh = vi.fn(() => true);
    s.store.onReveal(0)(fresh);
    s.store.retry();
    expect(fresh).not.toHaveBeenCalled();
  });

  it('stops waiting when a listener moves the selection as it is told', () => {
    const { store } = setup();
    const off = store.subscribe(() => { off(); store.go(el('b')); });
    store.go(el('a'), { open: true });
    expect(primary(store)).toEqual(el('b'));
    store.go(el('a'));
    const fresh = vi.fn(() => true);
    store.onReveal(0)(fresh);
    expect(fresh).not.toHaveBeenCalled();
  });

  it('asks no other view when one moves the selection while it is asked', () => {
    const { store } = setup();
    store.onReveal(0)(() => { if (keyOf(primary(store)!) === keyOf(el('a'))) store.go(el('b')); return false; });
    const next = vi.fn(() => true);
    store.onReveal(0)(next);
    store.go(el('a'), { open: true });
    expect(primary(store)).toEqual(el('b'));
    expect(next).not.toHaveBeenCalled();
  });

  it('waits for nothing when the documents fail to open', () => {
    const { store } = setup({ open: () => { throw new Error('broken'); } });
    expect(() => store.go(el('a'), { open: true })).toThrow('broken');
    store.go(el('a'));
    const fresh = vi.fn(() => true);
    store.onReveal(0)(fresh);
    expect(fresh).not.toHaveBeenCalled();
  });

  it('a view that registers is asked alone', () => {
    const { store } = setup();
    store.go(el('a'), { open: true });
    const drawing = vi.fn(() => false);
    store.onReveal(0)(drawing);
    store.onReveal(0)(() => false);
    expect(drawing).toHaveBeenCalledTimes(1);
  });
});

describe('what nothing else holds', () => {
  it('a step of the trail to what is gone does nothing, before the store is told of the change', () => {
    const { store, gone } = setup();
    store.go(role('a'));
    store.follow(role('b'));
    gone.add(keyOf(role('a')));
    store.back(role('a'));
    expect(primary(store)).toEqual(role('b'));
    expect(store.get().trail).toEqual([role('a')]);
  });

  it('being told back the selection it has changes nothing, whatever is known of it', () => {
    const { store, gone } = setup();
    store.go(role('a'));
    store.follow(el('new'));
    gone.add(keyOf(el('new')));
    store.set(store.get().selection);
    expect(primary(store)).toEqual(el('new'));
    expect(store.get().trail).toEqual([role('a')]);
  });

  it('a primary that is not among the items is kept alone', () => {
    const { store } = setup();
    store.set({ primary: el('c'), items: [el('a'), el('b')] });
    expect(store.get().selection).toEqual({ primary: el('c'), items: [el('c')] });
  });
});

describe('listeners', () => {
  it('none is called again while it runs', () => {
    const { store } = setup();
    let running = false;
    let entered = 0;
    store.subscribe(() => {
      if (running) entered += 1;
      running = true;
      if (keyOf(primary(store)!) === 'role:a') store.go(role('b'));
      running = false;
    });
    store.go(role('a'));
    expect(entered).toBe(0);
  });

  it('one that throws or leaves does not stop the others, and a change from inside is told in order', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store } = setup();
    const seen: (Ref | null)[] = [];
    const never = vi.fn();
    let off = (): void => {};
    store.subscribe(() => { off(); throw new Error('broken'); });
    off = store.subscribe(never);
    store.subscribe(() => { if (keyOf(primary(store)!) === 'role:a') store.go(role('b')); });
    store.subscribe(() => seen.push(primary(store)));
    store.go(role('a'));
    expect(never).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual(role('b'));
    expect(seen).toEqual([role('b'), role('b')]);
    error.mockRestore();
  });

  it('two that never agree do not hang the window', () => {
    const { store } = setup();
    store.subscribe(() => { store.go(keyOf(primary(store)!) === 'role:a' ? role('b') : role('a')); });
    store.go(role('a'));
    store.go(role('c'));
    expect(['role:a', 'role:b']).toContain(keyOf(primary(store)!));
  });
});
