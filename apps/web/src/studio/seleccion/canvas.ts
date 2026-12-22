// A canvas and the one selection (#1104; design 4.8 "one value, one owner"). One direction per event:
// the canvas speaks only on a gesture of the person, and what is shown, drawn again or undone takes
// the selection. So a selection the canvas emits while it draws, or while it is being told, is not heard.
import type { Ref, Reveal } from '../contracts';
import type { SelectionStore } from './store';

/** The diagram of a process, or the canvas of a map. */
export type Drawing = { readonly kind: 'process'; readonly process: string } | { readonly kind: 'map'; readonly map: string };

export interface CanvasPort {
  /** Whether it draws this id. */
  has(id: string): boolean;
  /** Selects exactly these, all drawn. `scroll`: brings them into view, only if they are out of sight. */
  select(ids: readonly string[], scroll: boolean): void;
  /** Every change of its selection, the last chosen last; returns how to stop listening. */
  onSelect(listener: (ids: readonly string[]) => void): () => void;
}

export interface CanvasLink {
  /** Before an import, an undo or a redraw; the result when it has ended, failed or not. */
  drawing(): () => void;
  /** For `onReveal`, registered while mounted. */
  readonly reveal: Reveal;
  dispose(): void;
}

const written = (ids: readonly string[]): string => JSON.stringify([...ids].sort());

export function linkCanvas(store: SelectionStore, drawing: Drawing, port: CanvasPort): CanvasLink {
  let alive = true;
  let busy = 0;
  let telling = false;
  /** What the canvas has selected as far as is known; `null` after it was drawn. */
  let has: string | null = null;

  const refTo = (id: string): Ref => (drawing.kind === 'process'
    ? { kind: 'element', process: drawing.process, id } : { kind: 'map-node', map: drawing.map, id });
  /** The id of `ref` when it is of this drawing. */
  const idOf = (ref: Ref): string | null => {
    if (drawing.kind === 'process') return ref.kind === 'element' && ref.process === drawing.process ? ref.id : null;
    return ref.kind === 'map-node' && ref.map === drawing.map ? ref.id : null;
  };

  function put(ids: readonly string[], scroll: boolean): void {
    telling = true;
    try {
      port.select(ids, scroll);
      has = written(ids);
    } finally { telling = false; }
  }

  /** What is selected that is drawn here, the last chosen last. */
  const drawnSelection = (): string[] =>
    store.get().selection.items.map(idOf).filter((id): id is string => id !== null && port.has(id));

  function take(scroll: boolean): void {
    if (!alive || busy > 0) return;
    const ids = drawnSelection();
    if (written(ids) !== has) put(ids, scroll);
  }

  function picked(ids: readonly string[]): void {
    if (!alive || busy > 0 || telling) return;
    has = written(ids);
    store.pick(ids.map(refTo));
  }

  const unlisten = port.onSelect(picked);
  const unsubscribe = store.subscribe(() => take(true));
  take(false);

  return {
    drawing() {
      busy += 1;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        busy -= 1;
        if (busy > 0 || !alive) return;
        has = null;
        // Where it was scrolled to is the canvas's; only what was opened to be seen moves it.
        take(false);
        store.retry();
      };
    },
    reveal(ref) {
      if (!alive || busy > 0) return false;
      // The process or map drawn is here as a whole: nothing to select, and no other place to open it.
      if (ref.kind === drawing.kind && (ref.kind === 'process' ? ref.process : ref.kind === 'map' ? ref.map : null)
        === (drawing.kind === 'process' ? drawing.process : drawing.map)) { put([], false); return true; }
      const id = idOf(ref);
      if (id === null || !port.has(id)) return false;
      // One of several selected here is shown without deselecting the others.
      const all = drawnSelection();
      put(all.includes(id) ? all : [id], true);
      return true;
    },
    dispose() {
      alive = false;
      unsubscribe();
      unlisten();
    },
  };
}
