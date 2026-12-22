// What is remembered per project, in `lila.espacio.docs` (#1103, design 4.2): the open documents,
// the state of each view and the selection. Never in the `.lila`. Everything read is sanitised: a
// damaged value gives the default, never an error.
import type { Ref, Selection } from '../contracts';
import { keyOf, refOf } from '../refs';
import { addressOf, EMPTY, hashOf } from './address';
import { reduce, START, type Tabs } from './tabs';

export const KEY = 'lila.espacio.docs';
/** Bytes of one view's state, as JSON. */
export const STATE_LIMIT = 4096;
const PROJECTS = 10;
const VIEWS = 100;
const TABS = 50;
/** Characters of the whole value: `localStorage` is shared with the preferences of the app. */
export const STORE_LIMIT = 1_000_000;

export type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;
/** `views`: JSON text of the state of each view, by its address. */
export interface Remembered { readonly tabs: Tabs; readonly selection: Selection; readonly views: Map<string, string> }

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null ? v as Json : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function encodeSelection({ primary, items }: Selection): string[] {
  if (primary === null) return [];
  const first = keyOf(primary);
  return [first, ...items.map(keyOf).filter((k) => k !== first)];
}

/** The primary first; the rest only when they are of the same diagram or map (`Selection`). */
export function decodeSelection(value: unknown): Selection {
  const refs = list(value).map((k) => (typeof k === 'string' ? refOf(k) : null));
  const primary = refs[0];
  if (!primary) return EMPTY;
  const container = (r: Ref): string | null =>
    (r.kind === 'element' ? `e/${r.process}` : r.kind === 'map-node' ? `n/${r.map}` : null);
  const mine = container(primary);
  const rest = refs.slice(1).filter((r): r is Ref => r !== null && mine !== null && container(r) === mine);
  return { primary, items: [primary, ...rest] };
}

/** State as the JSON to keep; `null` when it is not JSON or passes the limit. */
export function encodeState(state: unknown): string | null {
  try {
    const json = JSON.stringify(state);
    return json !== undefined && new TextEncoder().encode(json).length <= STATE_LIMIT ? json : null;
  } catch { return null; }
}

function projects(storage: KeyValue): Json[] {
  try {
    const value = object(JSON.parse(storage.getItem(KEY) ?? 'null'));
    return value['v'] === 1 ? list(value['projects']).map(object) : [];
  } catch { return []; }
}

export function load(storage: KeyValue | undefined, project: string): Remembered {
  const found = storage === undefined ? {} : projects(storage).find((p) => p['id'] === project) ?? {};
  let tabs = START;
  const [first, second] = [0, 1].map((h) => {
    const half = object(list(found['halves'])[h]);
    const addresses = list(half['tabs']).slice(0, TABS).map((t) => (typeof t === 'string' ? addressOf(t) : null));
    // No coercion of what was read: an object can carry a `toString` that is not a function.
    const at = half['current'];
    return { addresses, current: typeof at === 'number' ? addresses[at] ?? null : null };
  });
  // Rebuilt through the reducer, so what it forbids cannot be read back.
  if (first!.addresses.some((a) => a !== null)) tabs = { halves: [{ tabs: [], current: 0 }, tabs.halves[1]], active: 0 };
  for (const [half, { addresses }] of [first!, second!].entries()) {
    for (const address of addresses) {
      if (address !== null) tabs = reduce(tabs, { type: 'open', address, half: half as 0 | 1 });
    }
  }
  const active = found['active'] === 1 ? 1 : 0;
  for (const half of [active === 1 ? 0 : 1, active] as const) {
    const { current } = [first!, second!][half]!;
    const index = current === null ? -1 : tabs.halves[half].tabs.findIndex((t) => hashOf(t) === hashOf(current));
    tabs = index >= 0 ? reduce(tabs, { type: 'show', half, index }) : reduce(tabs, { type: 'focus', half });
  }
  const views = new Map<string, string>();
  for (const entry of list(found['views']).slice(-VIEWS)) {
    const [key, json] = list(entry);
    if (typeof key !== 'string' || typeof json !== 'string' || json.length > STATE_LIMIT) continue;
    try {
      if (encodeState(JSON.parse(json)) !== null) views.set(key, json);
    } catch { /* not JSON: forgotten */ }
  }
  return { tabs, selection: decodeSelection(found['selection']), views };
}

/** The last project written comes first; with two windows, the last one that wrote stays. */
export function save(storage: KeyValue | undefined, project: string, { tabs, selection, views }: Remembered): void {
  if (storage === undefined) return;
  const entry = {
    id: project,
    active: tabs.active,
    halves: tabs.halves.map((h) => ({ tabs: h.tabs.map((a) => hashOf(a)), current: h.current })),
    selection: encodeSelection(selection),
    views: [...views].slice(-VIEWS),
  };
  try {
    const others = projects(storage).filter((p) => p['id'] !== project).slice(0, PROJECTS - 1);
    const kept: unknown[] = [entry, ...others];
    let json: string;
    // Past the limit the oldest projects go, then the oldest views of this one.
    while ((json = JSON.stringify({ v: 1, projects: kept })).length > STORE_LIMIT && (kept.length > 1 || entry.views.length > 0)) {
      if (kept.length > 1) kept.pop();
      else entry.views = entry.views.slice(Math.ceil(entry.views.length / 2));
    }
    storage.setItem(KEY, json);
  } catch { /* full or blocked: what was saved before stays */ }
}
