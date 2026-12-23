// The one selection of the window (#1104; design 2.3, 4.8): the store, `go`, the trail of the
// inspector, the views that can show something and the order in which undo asks them. No React.
// Listeners read `get()`; nothing is handed to them, so none ever works from a stale value.
import { CATALOG_TYPES } from '@lila-modeler/engine/project';
import type { Address, Go, PanelProps, Ref, Reveal, Selection } from '../contracts';
import { keyOf } from '../refs';
import { restoreFocus } from './focus';

/** Objects left behind that the inspector offers to go back to. */
export const TRAIL = 3;

export interface Snapshot {
  readonly selection: Selection;
  /** Oldest first; only what was left by following a link in the inspector. */
  readonly trail: readonly Ref[];
}

export interface Window {
  /** The `open` of the documents (#1103). `selection` belongs to the place gone to, not to the one left. */
  readonly open: (address: Address, how?: { readonly beside?: boolean; readonly selection?: Selection }) => void;
  /** The half in use. */
  readonly half: () => 0 | 1;
  /** A text that names the document in front in `half`: another one for another document or facet. */
  readonly front: (half: 0 | 1) => string;
  /** False only for what is known not to be there: an element of a diagram nobody has read is there. */
  readonly exists: (ref: Ref) => boolean;
}

/** Where a view that can show things is. */
export type Place = 0 | 1 | 'panel';

export interface SelectionStore {
  get(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** For every panel and view. */
  readonly go: Go;
  /** `go` for the links of the inspector: the same, and it leaves the trail. */
  readonly follow: Go;
  /** A step of the trail. */
  back(ref: Ref): void;
  /** A gesture of the person on a canvas or a table: what it now has selected, the last chosen last. */
  pick(items: readonly Ref[]): void;
  /** The selection of a place returned to (Back, Forward). */
  set(selection: Selection): void;
  /** After every change of the project: the selection and the trail lose what is gone. */
  prune(): void;
  /** After undo or redo, with the `at` of the entry: shows it where it can be seen, else opens its document. */
  show(at: Ref | null): void;
  /** The `onReveal` of the panels and views at `place`; `region` is where the focus may go there. */
  onReveal(place: Place, region?: () => HTMLElement | null): PanelProps['onReveal'];
  /** A view can show things now that it could not: what was opened to be shown is asked for again. */
  retry(): void;
  /** Called before a change that may remove the focused control; the result, once it is painted. */
  hold(fallback?: () => HTMLElement | null): () => void;
}

const EMPTY: Selection = { primary: null, items: [] };
const name = (v: unknown): boolean => typeof v === 'string' && v !== '' && !v.includes('/');

/** `keyOf` writes anything as text; what is not really a `Ref` must not become one. */
function isRef(value: unknown): value is Ref {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  switch (r['kind']) {
    case 'process': return name(r['process']);
    case 'element': return name(r['process']) && name(r['id']);
    case 'map': return name(r['map']);
    case 'map-node': return name(r['map']) && name(r['id']);
    case 'object': return CATALOG_TYPES.some((t) => t === r['type']) && name(r['id']);
    default: return false;
  }
}

/** What may be selected together: elements of one process, nodes of one map. */
const groupOf = (ref: Ref): string | null =>
  ref.kind === 'element' ? `process/${ref.process}` : ref.kind === 'map-node' ? `map/${ref.map}` : null;

function selectionOf(items: readonly unknown[], primary?: unknown): Selection {
  const byKey = new Map<string, Ref>();
  for (const ref of items) if (isRef(ref)) byKey.set(keyOf(ref), ref);
  const all = [...byKey.values()];
  const main = isRef(primary) ? byKey.get(keyOf(primary)) ?? primary : all.at(-1);
  if (main === undefined) return EMPTY;
  const group = groupOf(main);
  const together = group !== null && byKey.has(keyOf(main)) && all.every((r) => groupOf(r) === group);
  return { primary: main, items: together ? all : [main] };
}

const keys = (refs: readonly Ref[]): string => JSON.stringify(refs.map(keyOf));
/** The same things, in whatever order. */
const sameItems = (a: Selection, b: Selection): boolean =>
  JSON.stringify(a.items.map(keyOf).sort()) === JSON.stringify(b.items.map(keyOf).sort());
const primaryKey = (s: Selection): string | null => (s.primary === null ? null : keyOf(s.primary));
const same = (a: Selection, b: Selection): boolean => primaryKey(a) === primaryKey(b) && sameItems(a, b);

/** The document of a `Ref`: the diagram of a process, the canvas of a map, the page of an object. */
function addressOf(ref: Ref): Address {
  switch (ref.kind) {
    case 'process':
    case 'element': return { doc: 'process', process: ref.process, facet: 'diagram' };
    case 'map':
    case 'map-node': return { doc: 'map', map: ref.map, facet: 'canvas' };
    case 'object': return { doc: 'object', type: ref.type, id: ref.id };
  }
}

interface View { readonly place: Place; readonly reveal: Reveal; readonly region: (() => HTMLElement | null) | undefined }

export function createSelection(window: Window): SelectionStore {
  let snapshot: Snapshot = { selection: EMPTY, trail: [] };
  /** Grows with every change: what was asked before it is checked against it after a call out. */
  let version = 0;
  /**
   * What was opened to be shown, until it is. Only `jump` starts it, for the views of `half`, once
   * the documents have opened; each is asked on registering, and all of them then and on `retry`.
   * It ends for good when
   * - a view of the document shows it (`retry`), or undo finds it in any open view (`show`);
   * - the selection is no longer the one opened, its target removed included (`commit`);
   * - the person chooses on a canvas or a table, even the same thing (`pick`), or opens an address;
   * - its document is no longer in front: closed, or another one shown (`leave`).
   * A UI redraws when it pleases, so the views of the place left (`left`) may still be here when the
   * documents return. They are asked too, once each, but do not end it. Nothing is left when the
   * document was already in front, unless the wait before it was for that same document.
   */
  let pending: {
    readonly selection: Selection; readonly half: 0 | 1; readonly front: string;
    readonly left: WeakSet<Reveal>; readonly shown: WeakSet<Reveal>;
  } | null = null;
  const listeners = new Set<() => void>();
  const views = new Set<View>();
  let telling = false;
  let again = false;

  function tell(): void {
    if (telling) { again = true; return; }
    telling = true;
    // A listener that changes the selection gets everyone told again, after this round and not
    // inside it. The bound ends two listeners that never agree.
    let rounds = 0;
    do {
      again = false;
      for (const listener of [...listeners]) {
        if (!listeners.has(listener)) continue;
        try { listener(); } catch (error) { console.error(error); }
      }
    } while (again && ++rounds < 20);
    telling = false;
  }

  function commit(selection: Selection, trail: readonly Ref[]): void {
    if (same(selection, snapshot.selection) && keys(trail) === keys(snapshot.trail)) return;
    version += 1;
    if (pending !== null && !same(selection, pending.selection)) pending = null;
    snapshot = { selection, trail };
    tell();
  }

  /** The views in the order undo asks them: the half in use, the other one, the panels. */
  function inOrder(): View[] {
    const half = window.half();
    const rank = (v: View): number => (v.place === 'panel' ? 2 : v.place === half ? 0 : 1);
    return [...views].sort((a, b) => rank(a) - rank(b));
  }

  function ask(view: View, ref: Ref): boolean {
    if (!views.has(view)) return false;
    try { return view.reveal(ref) === true; } catch (error) { console.error(error); return false; }
  }

  /** Ends the wait when the document opened is no longer in front. */
  function leave(): void {
    if (pending !== null && window.front(pending.half) !== pending.front) pending = null;
  }

  /** Asks `asked`, those of them in the half opened, for what was opened to be shown. */
  function retry(asked: readonly View[] = [...views]): void {
    leave();
    const waiting = pending;
    const ref = snapshot.selection.primary;
    if (waiting === null || ref === null) return;
    for (const view of asked) {
      if (view.place !== waiting.half || waiting.shown.has(view.reveal)) continue;
      const shown = ask(view, ref);
      if (pending !== waiting) return;
      if (!shown) continue;
      if (!waiting.left.has(view.reveal)) { pending = null; return; }
      waiting.shown.add(view.reveal);
    }
  }

  /** Goes to the document at `address` with `next` selected there. */
  function jump(address: Address, next: Selection, trail: readonly Ref[], beside: boolean): void {
    const before = version;
    const earlier = pending;
    const fronts = [window.front(0), window.front(1)] as const;
    const registered = [...views].map((v) => v.reveal);
    // The documents first: the selection of the place left stays with it.
    window.open(address, { selection: next, ...(beside ? { beside } : {}) });
    // Unless the selection was moved elsewhere meanwhile; the documents themselves may have set it.
    if (version === before || same(next, snapshot.selection)) {
      const half = window.half();
      const front = window.front(half);
      const left = front !== fronts[half] ? new WeakSet(registered)
        : earlier?.half === half && earlier.front === front ? earlier.left : new WeakSet<Reveal>();
      pending = { selection: next, half, front, left, shown: new WeakSet() };
      commit(next, trail);
      retry();
    }
  }

  function move(following: boolean): Go {
    return (target, how = {}) => {
      if (typeof target !== 'object' || target === null) return;
      const beside = how.beside === true;
      if ('doc' in target) {
        pending = null;
        window.open(target, beside ? { beside } : {});
        return;
      }
      if (!isRef(target) || !window.exists(target)) return;
      const { selection, trail } = snapshot;
      const key = keyOf(target);
      let next = selectionOf([target]);
      if (how.add === true) {
        // Adding what is already there takes it out, as a second Shift-click does.
        const rest = selection.items.filter((r) => keyOf(r) !== key);
        next = rest.length < selection.items.length
          ? selectionOf(rest, primaryKey(selection) === key ? undefined : selection.primary)
          : selectionOf([...selection.items, target]);
      }
      let left: readonly Ref[] = [];
      if (following) {
        const from = selection.primary;
        const moved = from !== null && keyOf(from) !== key;
        left = moved ? [...trail.filter((r) => keyOf(r) !== key && keyOf(r) !== keyOf(from)), from].slice(-TRAIL) : trail;
      }
      if (how.open === true || beside) jump(addressOf(target), next, left, beside);
      else commit(next, left);
    };
  }

  function prune(): void {
    const { selection, trail } = snapshot;
    const items = selection.items.filter((r) => window.exists(r));
    const primary = selection.primary !== null && window.exists(selection.primary) ? selection.primary : undefined;
    commit(selectionOf(items, primary), trail.filter((r) => window.exists(r)));
  }

  return {
    get: () => snapshot,
    subscribe(listener) {
      // Its own function each time, so that registering twice and leaving once leaves one.
      const own = (): void => listener();
      listeners.add(own);
      return () => { listeners.delete(own); };
    },
    go: move(false),
    follow: move(true),
    back(ref) {
      if (!isRef(ref)) return;
      const at = snapshot.trail.findIndex((r) => keyOf(r) === keyOf(ref));
      if (at >= 0 && window.exists(ref)) commit(selectionOf([ref]), snapshot.trail.slice(0, at));
    },
    pick(items) {
      pending = null;
      // Not asked whether they exist: what a canvas has just created is not known anywhere else yet.
      const next = selectionOf(items);
      if (!sameItems(next, snapshot.selection)) commit(next, []);
    },
    set(selection) {
      leave();
      // Told back what it already has (the documents echo each change): nothing to ask.
      if (same(selection, snapshot.selection)) return;
      const { items, primary } = selection;
      const there = (r: Ref): boolean => isRef(r) && window.exists(r);
      const next = selectionOf(items.filter(there), primary !== null && there(primary) ? primary : undefined);
      if (!same(next, snapshot.selection)) commit(next, []);
    },
    prune,
    show(at) {
      prune();
      if (!isRef(at) || !window.exists(at)) return;
      const next = selectionOf([at]);
      const trail = primaryKey(snapshot.selection) === keyOf(at) ? snapshot.trail : [];
      const before = version;
      for (const view of inOrder()) {
        const shown = ask(view, at);
        if (version !== before) return; // the person, or a view, went somewhere else
        if (shown) { pending = null; commit(next, trail); return; }
      }
      jump(addressOf(at), next, trail, false);
    },
    onReveal(place, region) {
      return (reveal) => {
        const view: View = { place, reveal, region };
        views.add(view);
        retry([view]);
        return () => { views.delete(view); };
      };
    },
    retry: () => retry(),
    hold(fallback) {
      return restoreFocus(() => {
        const key = primaryKey(snapshot.selection);
        // A view that cannot say where it is must not leave the focus on the body.
        const found = (region: (() => HTMLElement | null) | undefined): HTMLElement[] => {
          try { return [region?.() ?? []].flat(); } catch (error) { console.error(error); return []; }
        };
        const regions = inOrder().flatMap((v) => found(v.region));
        // The row, cell or field of what is selected (`data-ref`), else the view that has it, else any.
        const selected = key === null ? [] : regions.flatMap((region) =>
          [...region.querySelectorAll<HTMLElement>('[data-ref]')].filter((el) => el.getAttribute('data-ref') === key));
        return [...selected, ...regions, ...found(fallback)];
      });
    },
  };
}
