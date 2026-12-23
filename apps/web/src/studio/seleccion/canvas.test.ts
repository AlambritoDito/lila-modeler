import { describe, expect, it, vi } from 'vitest';
import type { Ref } from '../contracts';
import { linkCanvas, type CanvasPort, type Drawing } from './canvas';
import { createSelection, type SelectionStore } from './store';

const el = (id: string, process = 'archive'): Ref => ({ kind: 'element', process, id });
const role: Ref = { kind: 'object', type: 'role', id: 'auditor' };
const store = (): SelectionStore => createSelection({ open: () => {}, half: () => 0, front: () => '', exists: () => true });

/** A canvas that emits on every change of its selection, as diagram-js does, import included. */
function fake(store: SelectionStore, drawn: string[], drawing: Drawing = { kind: 'process', process: 'archive' }) {
  let ids: readonly string[] = [];
  const calls: { ids: readonly string[]; scroll: boolean }[] = [];
  let listener: ((ids: readonly string[]) => void) | undefined;
  const emit = (next: readonly string[]): void => { ids = next; listener?.(next); };
  const port: CanvasPort = {
    has: (id) => drawn.includes(id),
    select(next, scroll) { calls.push({ ids: next, scroll }); emit(next); },
    onSelect(l) { listener = l; return () => { listener = undefined; }; },
  };
  const link = linkCanvas(store, drawing, port);
  return { link, calls, emit, selected: () => ids };
}
const primary = (s: SelectionStore): Ref | null => s.get().selection.primary;

describe('a canvas and the selection', () => {
  it('takes the selection when it is drawn again and does not change it', () => {
    const s = store();
    s.go(el('Task_b'));
    const c = fake(s, ['Task_a', 'Task_b']);
    expect(c.selected()).toEqual(['Task_b']);
    const done = c.link.drawing();
    c.emit([]); // importing empties the selection
    c.emit(['Task_a']); // and this one selects something of its own
    expect(primary(s)).toEqual(el('Task_b'));
    done();
    done();
    expect(c.selected()).toEqual(['Task_b']);
    expect(c.calls.at(-1)).toEqual({ ids: ['Task_b'], scroll: false });
    expect(primary(s)).toEqual(el('Task_b'));
  });

  it('is told nothing while it draws, and only when the last of two draws has ended', () => {
    const s = store();
    const c = fake(s, ['Task_a']);
    const one = c.link.drawing();
    const two = c.link.drawing();
    const before = c.calls.length;
    s.go(el('Task_a'));
    one();
    expect(c.calls.length).toBe(before);
    two();
    expect(c.selected()).toEqual(['Task_a']);
  });

  it('changes the selection on a gesture, and is not told it back', () => {
    const s = store();
    const c = fake(s, ['Task_a', 'Task_b']);
    const before = c.calls.length;
    c.emit(['Task_b', 'Task_a']);
    expect(s.get().selection).toEqual({ primary: el('Task_a'), items: [el('Task_b'), el('Task_a')] });
    expect(c.calls.length).toBe(before);
    c.emit([]);
    expect(primary(s)).toBeNull();
  });

  it('empties when the selection is elsewhere, and leaves it there', () => {
    const s = store();
    const c = fake(s, ['Task_a']);
    c.emit(['Task_a']);
    s.go(role);
    expect(c.selected()).toEqual([]);
    expect(primary(s)).toEqual(role);
  });

  it('two canvases do not loop, and a selection redirected from a listener wins', () => {
    const s = store();
    const a = fake(s, ['Task_a', 'Task_b']);
    const other = fake(s, ['Task_a'], { kind: 'process', process: 'billing' });
    s.subscribe(() => { if (primary(s)?.kind === 'element' && JSON.stringify(primary(s)) === JSON.stringify(el('Task_a'))) s.go(el('Task_b')); });
    a.emit(['Task_a']);
    expect(primary(s)).toEqual(el('Task_b'));
    expect(a.selected()).toEqual(['Task_b']);
    expect(other.selected()).toEqual([]);
  });

  it('reveals only what it draws, its own process or map included, and nothing once disposed', () => {
    const s = store();
    const c = fake(s, ['Task_a']);
    expect(c.link.reveal(el('Task_a'))).toBe(true);
    expect(c.calls.at(-1)).toEqual({ ids: ['Task_a'], scroll: true });
    expect(c.link.reveal({ kind: 'process', process: 'archive' })).toBe(true);
    expect(c.link.reveal(el('gone'))).toBe(false);
    expect(c.link.reveal(el('Task_a', 'billing'))).toBe(false);
    expect(c.link.reveal(role)).toBe(false);
    expect(primary(s)).toBeNull(); // showing is not selecting: the store does that
    c.link.dispose();
    const before = c.calls.length;
    s.go(el('Task_a'));
    c.emit(['Task_a']);
    expect(c.link.reveal(el('Task_a'))).toBe(false);
    expect(c.calls.length).toBe(before);
  });

  it.each([
    ['mounted and drawn when the documents return', 0],
    ['still drawing then', 1],
  ])('the diagram a jump opens brings the element into view: %s', (_name, late) => {
    let done = (): void => {};
    let c: ReturnType<typeof fake> | undefined;
    let off = (): void => {};
    let front = 'raci';
    const s: SelectionStore = createSelection({
      half: () => 0,
      front: () => front,
      exists: () => true,
      open: () => {
        front = 'archive';
        queueMicrotask(() => {
          off();
          c = fake(s, ['Task_a']);
          if (late === 1) done = c.link.drawing();
          s.onReveal(0)(c.link.reveal);
        });
      },
    });
    off = s.onReveal(0)(() => true); // the list the jump is made from
    s.go(el('Task_a'), { open: true });
    return Promise.resolve().then(() => {
      done();
      expect(c?.calls.at(-1)).toEqual({ ids: ['Task_a'], scroll: true });
    });
  });

  it.each([
    ['drawn when it is jumped to', false],
    ['still drawing then', true],
  ])('a canvas already open shows the element once, and no later redraw or registration moves it: %s', (_name, late) => {
    const s = store();
    const c = fake(s, ['Task_a']);
    const off = s.onReveal(0)(c.link.reveal);
    const scrolls = (): number => c.calls.filter((call) => call.scroll).length;
    const done = late ? c.link.drawing() : () => {};
    s.go(el('Task_a'), { open: true });
    done();
    expect(c.calls.at(-1)).toEqual({ ids: ['Task_a'], scroll: true });
    const shown = scrolls();
    c.link.drawing()();
    off();
    s.onReveal(0)(c.link.reveal);
    expect(scrolls()).toBe(shown);
    expect(c.selected()).toEqual(['Task_a']);
  });

  it('showing one of several selected keeps the others, also for a jump still waiting', () => {
    const s = store();
    s.show(el('Task_a'));
    s.pick([el('Task_b'), el('Task_a')]);
    const c = fake(s, ['Task_a', 'Task_b']);
    s.onReveal(0)(c.link.reveal);
    expect(c.selected()).toEqual(['Task_b', 'Task_a']);
    expect(c.link.reveal(el('Task_b'))).toBe(true);
    expect(c.selected()).toEqual(['Task_b', 'Task_a']);
  });

  it('a draw that ends twice does not end another, and nothing is shown while one runs', () => {
    const s = store();
    const c = fake(s, ['Task_a']);
    const one = c.link.drawing();
    const two = c.link.drawing();
    one();
    one();
    expect(c.link.reveal(el('Task_a'))).toBe(false);
    two();
    expect(c.link.reveal(el('Task_a'))).toBe(true);
  });

  it('stops listening to the store and to the canvas when disposed', () => {
    const s = store();
    const offStore = vi.fn();
    const offCanvas = vi.fn();
    linkCanvas({ ...s, subscribe: () => offStore }, { kind: 'process', process: 'archive' },
      { has: () => true, select: () => {}, onSelect: () => offCanvas }).dispose();
    expect(offStore).toHaveBeenCalledOnce();
    expect(offCanvas).toHaveBeenCalledOnce();
  });

  it('a map takes and gives its nodes', () => {
    const s = store();
    const c = fake(s, ['constructor', '__proto__'], { kind: 'map', map: 'main' });
    c.emit(['__proto__']);
    expect(primary(s)).toEqual({ kind: 'map-node', map: 'main', id: '__proto__' });
    s.go({ kind: 'map-node', map: 'main', id: 'constructor' });
    expect(c.selected()).toEqual(['constructor']);
  });
});
