// The documents of Studio (#1103): tabs, their addresses, and Back and Forward on the History API.
// One history entry per place (a half and its document); what is selected or faceted in it replaces
// the entry, so Back returns it as it was left. The entries are the browser's own: nothing here
// keeps a second list, and the page's path and `?editor` are never touched.
import type { ProjectDocument } from '@lila-modeler/engine/project';
import type { Address, Ref, Selection, Visit } from '../contracts';
import { addressOf, EMPTY, exists, hashOf, nameOf, selectionOf } from './address';
import { decodeSelection, encodeSelection, encodeState, load, save, type KeyValue, type Remembered } from './stored';
import { docKey, reduce, shown, type HalfIndex, type Tabs, type TabsAction } from './tabs';

/** Visits Back can walk, the one shown included (`trail.ts` keeps as many steps for maps). */
export const VISITS = 50;
const TOP = 'lila.espacio.docs.top';

/** What is used of `window`; a test gives a fake. */
export interface DocsWindow {
  readonly history: Pick<History, 'state' | 'pushState' | 'replaceState' | 'back' | 'forward' | 'go'>;
  readonly location: { readonly hash: string };
  readonly sessionStorage?: KeyValue;
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
}

/** `gone`: the address was right, the thing is not there. `unknown`: it names nothing. */
export type Notice = { readonly why: 'gone'; readonly name: string } | { readonly why: 'unknown' };

export interface DocsSnapshot {
  readonly tabs: Tabs; readonly selection: Selection; readonly notice: Notice | null;
  readonly canBack: boolean; readonly canForward: boolean;
}

/** What `history.state.lila` holds: a `Visit` as text, and which entry of which run it is. */
interface Entry { readonly run: string; readonly project: string; readonly i: number; readonly hash: string; readonly half: HalfIndex; readonly selection: string[] }

export interface Docs {
  get(): DocsSnapshot;
  subscribe(listener: () => void): () => void;
  /** Opens or shows `address`. A selection that comes with it belongs to the place gone to, not to the one left. */
  open(address: Address, how?: { readonly beside?: boolean; readonly selection?: Selection }): void;
  show(half: HalfIndex, index: number): void;
  close(half: HalfIndex, index: number): void;
  focus(half: HalfIndex): void;
  /** The window's one selection changed: kept with the place shown. */
  select(selection: Selection): void;
  viewState(address: Address): unknown;
  /** JSON of 4 KB at most; anything else forgets the state of that view. */
  setViewState(address: Address, state: unknown): void;
  /** After every change of the project: tabs of what is gone leave, with a notice. */
  setProject(project: ProjectDocument): void;
  back(): void;
  forward(): void;
  dispose(): void;
}

function readEntry(state: unknown): Entry | null {
  const e = (state as { lila?: Partial<Record<keyof Entry, unknown>> } | null)?.lila;
  if (!e || typeof e.run !== 'string' || typeof e.project !== 'string' || !Number.isSafeInteger(e.i) || (e.i as number) < 0 ||
    typeof e.hash !== 'string' || (e.half !== 0 && e.half !== 1)) return null;
  return { run: e.run, project: e.project, i: e.i as number, hash: e.hash, half: e.half, selection: e.selection as string[] };
}

export function createDocs({ project: first, win, storage }: {
  readonly project: ProjectDocument; readonly win: DocsWindow; readonly storage?: KeyValue | undefined;
}): Docs {
  let project = first;
  let tabs!: Tabs, selection!: Selection, views!: Remembered['views'];
  let run = '', i = 0, top = 0;
  /** Half and document of the entry the browser is on: another one is another place. */
  let place = '';
  let written = '';
  /** The entries of this run seen so far, to offer only a step that leads somewhere. */
  const known = new Map<number, Entry>();
  let notice: Notice | null = null;
  /** The next `popstate` is one asked for here to get past a bad entry: the notice stays. */
  let skipping = false;
  let snapshot!: DocsSnapshot;
  const listeners = new Set<() => void>();

  const floor = (): number => Math.max(0, top - VISITS + 1);
  const here = (): Address => shown(tabs)!;
  const placeOf = (): string => `${tabs.active} ${docKey(here())}`;
  const screen = (half: HalfIndex, hash: string, then: Selection): string => `${half} ${hash} ${encodeSelection(then).join(' ')}`;
  const onScreen = (): string => screen(tabs.active, hashOf(here()), selection);

  const alive = (ref: Ref): boolean => exists(ref.kind === 'object' ? { doc: 'object', type: ref.type, id: ref.id }
    : ref.kind === 'map' || ref.kind === 'map-node' ? { doc: 'map', map: ref.map, facet: 'canvas' }
      : { doc: 'results', process: ref.process }, project);

  /** `then` without what the project no longer has (an element is its diagram's to check). */
  function kept(then: Selection): Selection {
    if (then.items.every(alive)) return then;
    const items = then.items.filter(alive);
    const primary = then.primary && alive(then.primary) ? then.primary : items.at(-1);
    return primary ? { primary, items } : EMPTY;
  }

  /** True when an entry between `from` and `to` shows something else than the screen, or is not known. */
  function leads(from: number, to: number): boolean {
    for (let j = from; j <= to; j++) {
      const e = known.get(j);
      if (!e || (addressOf(e.hash, project) !== null &&
        screen(tabs.halves[1].tabs.length > 0 ? e.half : 0, e.hash, kept(decodeSelection(e.selection))) !== onScreen())) return true;
    }
    return false;
  }

  /** Writes the place shown to the history and to storage, and tells who listens. */
  function commit(how: 'push' | 'replace'): void {
    const push = how === 'push' && placeOf() !== place;
    if (push) top = ++i;
    // A new entry drops the ones that were ahead.
    if (push) for (const j of known.keys()) if (j > i) known.delete(j);
    place = placeOf();
    const hash = hashOf(here(), selection);
    const entry: Entry = { run, project: project.id, i, hash: hashOf(here()), half: tabs.active, selection: encodeSelection(selection) };
    known.set(i, entry);
    try {
      // A URL of only a hash keeps the path and the search.
      win.history[push ? 'pushState' : 'replaceState']({ lila: entry }, '', hash);
      written = hash;
    } catch { /* a browser that limits how often: the address lags, the tabs do not */ }
    try { win.sessionStorage?.setItem(TOP, JSON.stringify({ run, project: project.id, top })); } catch { /* blocked */ }
    save(storage, project.id, { tabs, selection, views });
    publish();
  }

  function publish(): void {
    snapshot = { tabs, selection, notice, canBack: leads(floor(), i - 1), canForward: leads(i + 1, top) };
    for (const listener of listeners) listener();
  }

  /** Drops the tabs and the selection of what `project` does not have; `before` still knows the names. */
  function prune(before: ProjectDocument): boolean {
    const then = selection;
    selection = kept(selection);
    const gone = [...tabs.halves[0].tabs, ...tabs.halves[1].tabs].filter((a) => !exists(a, project));
    if (gone.length === 0) return selection !== then;
    notice = { why: 'gone', name: nameOf(gone.find((a) => a === here()) ?? gone[0]!, before) };
    tabs = reduce(tabs, { type: 'drop', gone: (a) => !exists(a, project) });
    return true;
  }

  function apply(action: TabsAction): void {
    tabs = reduce(tabs, action);
  }

  /** A place from the history or a hash, where it was if that half is still there. */
  function visit({ address, half, selection: then }: Visit): void {
    apply({ type: 'open', address, half: tabs.halves[1].tabs.length > 0 ? half : 0 });
    selection = kept(then);
  }

  const bad = (hash: string): Notice => {
    const address = addressOf(hash);
    return address === null ? { why: 'unknown' } : { why: 'gone', name: nameOf(address) };
  };

  /** Reads what is remembered and the address of the page: a new project, or the first one. */
  function start(): void {
    ({ tabs, selection, views } = load(storage, project.id));
    notice = null;
    known.clear();
    prune(project);
    const entry = readEntry(win.history.state);
    let session: { run?: unknown; project?: unknown; top?: unknown } = {};
    try { session = JSON.parse(win.sessionStorage?.getItem(TOP) ?? 'null') ?? {}; } catch { /* damaged */ }
    // A reload in the middle of the history: the same run goes on.
    const reloaded = entry !== null && entry.project === project.id && (session.run === undefined || session.run === entry.run);
    run = reloaded ? entry.run : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    i = reloaded ? entry.i : 0;
    top = reloaded && Number.isSafeInteger(session.top) ? Math.max(i, session.top as number) : i;
    const { hash } = win.location;
    const address = reloaded ? addressOf(entry.hash, project) : addressOf(hash, project);
    if (address !== null) {
      visit({
        address,
        half: reloaded ? entry.half : tabs.active,
        selection: reloaded ? decodeSelection(entry.selection) : selectionOf(hash, address),
      });
    } else if (hash !== '' && hash !== '#') notice = bad(reloaded ? entry.hash : hash);
    commit('replace');
  }

  function popped(): void {
    if (!skipping) notice = null;
    skipping = false;
    const entry = readEntry(win.history.state);
    const { hash } = win.location;
    if (entry !== null && entry.run === run && entry.project === project.id) {
      const from = i;
      const before = onScreen();
      i = entry.i;
      top = Math.max(top, i);
      const address = addressOf(entry.hash, project);
      if (address !== null) visit({ address, half: entry.half, selection: decodeSelection(entry.selection) });
      else notice = bad(entry.hash);
      // An entry of something gone, or one step onto what was already shown (a tab that left
      // replaced its entry), is passed over while there is somewhere to go the same way. A longer
      // jump lands where it was asked to, also when that looks like the place left.
      if ((address === null || Math.abs(i - from) === 1) && onScreen() === before && (i < from ? i > floor() : i > from && i < top)) {
        skipping = true;
        win.history.go(i < from ? -1 : 1);
        return publish();
      }
      place = placeOf();
      return commit('replace');
    }
    if (entry !== null || win.history.state !== null) {
      // An entry of another project or of an earlier run: it shows what is on screen, as the first place.
      i = 0;
      return commit('replace');
    }
    // A hash typed by hand, or a link: the browser has already made the entry.
    const address = addressOf(hash, project);
    if (address === null) {
      notice = bad(hash);
      // The browser dropped what was ahead when it made this entry.
      top = i;
      skipping = true;
      win.history.back();
      return publish();
    }
    // The very address already shown replaces the entry instead of adding one.
    if (hash !== written) top = ++i;
    visit({ address, half: tabs.active, selection: selectionOf(hash, address) });
    place = placeOf();
    commit('replace');
  }

  function act(action: TabsAction, then?: Selection): void {
    notice = null;
    apply(action);
    if (then !== undefined) selection = then;
    commit('push');
  }

  start();
  win.addEventListener('popstate', popped);

  return {
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open(address, how = {}) {
      if (!exists(address, project)) {
        notice = { why: 'gone', name: nameOf(address, project) };
        return publish();
      }
      act({ type: 'open', address, beside: how.beside ?? false }, how.selection);
    },
    show: (half, index) => act({ type: 'show', half, index }),
    close: (half, index) => act({ type: 'close', half, index }),
    focus(half) { if (half !== tabs.active) act({ type: 'focus', half }); },
    select(next) {
      selection = next;
      commit('replace');
    },
    viewState(address) {
      const json = views.get(hashOf(address));
      return json === undefined ? null : JSON.parse(json) as unknown;
    },
    setViewState(address, state) {
      const key = hashOf(address);
      const json = encodeState(state);
      views.delete(key); // re-inserted last: the oldest are the ones forgotten
      if (json !== null) views.set(key, json);
      save(storage, project.id, { tabs, selection, views });
    },
    setProject(next) {
      const before = project;
      project = next;
      if (next.id !== before.id) {
        // Another file: its own tabs and a new run; the old address is not read into it.
        win.history.replaceState(null, '', '#');
        start();
      } else if (prune(before)) commit('replace');
      else publish(); // what Back and Forward lead to may have changed
    },
    back() { if (snapshot.canBack) win.history.back(); },
    forward() { if (snapshot.canForward) win.history.forward(); },
    dispose() {
      win.removeEventListener('popstate', popped);
      listeners.clear();
    },
  };
}

/**
 * Back and Forward by key, for where the browser has none of its own (the desktop app): ⌘[ ⌘] on a
 * Mac, Alt+← Alt+→ elsewhere. On the first place nothing happens. Returns true when the key was one.
 */
export function historyKey(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'preventDefault'>,
  docs: Pick<Docs, 'back' | 'forward'>, mac: boolean,
): boolean {
  const held = mac ? event.metaKey && !event.altKey : event.altKey && !event.metaKey;
  if (!held || event.ctrlKey || event.shiftKey) return false;
  const [back, forward] = mac ? ['[', ']'] : ['ArrowLeft', 'ArrowRight'];
  if (event.key !== back && event.key !== forward) return false;
  event.preventDefault();
  if (event.key === back) docs.back(); else docs.forward();
  return true;
}
