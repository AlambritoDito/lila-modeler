// The layouts of Studio as data (#1100, design 4.2): the six defaults, the reducer, the sanitiser of
// what was stored and what gives way in a small window. Pure; nothing here draws or stores.
//
// What a reducer result always holds, and the sanitiser therefore never changes: the six layouts first
// and in order, then four of the user at most; a panel once per layout, docked or detached, or closed
// (in neither); two groups at most per dock, none empty; a dock without groups is not open; every
// layout places at least one panel; sizes are whole and within `LIMITS`.
import type { BuiltIn, Dock, Layout, PanelId, Side, StoredLayouts } from '../contracts';

export const SIDES: readonly Side[] = ['left', 'right', 'bottom'];
/** Where a closed panel opens. Help has no default dock in the design; as the prototype, the bottom one. */
const HOME: Record<PanelId, Side> = {
  navigator: 'left', shapes: 'left', scenario: 'left', inspector: 'right', summary: 'right',
  results: 'bottom', elements: 'bottom', uses: 'bottom', problems: 'bottom', help: 'bottom',
};
export const PANELS = Object.keys(HOME) as readonly PanelId[];
export const BUILT_IN: readonly BuiltIn[] = ['model', 'simulate', 'results', 'repository', 'risks', 'read'];
export const MAX_USER_LAYOUTS = 4;
const NAME_LENGTH = 60;

/**
 * Stored sizes, in px. The window narrows them further (`limits`): 40 % of its width for the sides,
 * 60 % of its height for the bottom dock, whose own maximum here only keeps a stored number finite.
 */
export const LIMITS: Record<Side, { readonly min: number; readonly max: number }> = {
  left: { min: 200, max: 420 }, right: { min: 260, max: 480 }, bottom: { min: 120, max: 1200 },
};
/** A stored size under zero or over this is not a size someone chose: the default, not the nearest limit. */
const HUGE = 10_000;
export const RAIL = 31;          // a closed side dock
export const STRIP = 29;         // a closed bottom dock: its tabs
export const CENTRE = 400;       // what the diagram keeps of width

type Group = Dock['groups'][number];

const group = (panels: PanelId[], flex = 1): Group => ({ panels, active: 0, flex });
const dock = (size: number, open: boolean, ...groups: Group[]): Dock => ({ size, open, groups });
const layout = (id: BuiltIn, left: Dock, right: Dock, bottom: Dock): Layout =>
  ({ id, docks: { left, right, bottom }, detached: [] });

/** A fresh copy of the layout the product ships. */
export function defaultLayout(id: BuiltIn): Layout {
  switch (id) {
    case 'model': return layout(id,
      dock(236, true, group(['navigator'], 6), group(['shapes'], 4)),
      dock(300, true, group(['inspector'])),
      dock(220, false, group(['elements', 'uses', 'problems'])));
    case 'simulate': return layout(id,
      dock(260, true, group(['scenario', 'navigator'])),
      dock(300, true, group(['inspector'])),
      dock(200, false, group(['results', 'problems'])));
    case 'results': return layout(id,
      dock(236, false, group(['navigator', 'scenario'])),
      dock(330, true, group(['summary'], 4), group(['inspector'], 6)),
      dock(230, true, group(['results', 'problems'])));
    case 'repository': return layout(id,
      dock(236, true, group(['navigator'])),
      dock(300, true, group(['inspector'])),
      dock(200, true, group(['uses', 'problems'])));
    case 'risks': return layout(id,
      dock(236, false, group(['navigator'])),
      dock(300, true, group(['inspector'])),
      dock(190, true, group(['uses', 'problems'])));
    case 'read': return layout(id,
      dock(236, true, group(['navigator'])),
      dock(300, false, group(['inspector'])),
      dock(200, false, group(['problems'])));
  }
}

export const defaults = (): StoredLayouts =>
  ({ v: 1, current: 'model', layouts: BUILT_IN.map(defaultLayout), folded: [] });

export const isBuiltIn = (id: unknown): id is BuiltIn => (BUILT_IN as readonly unknown[]).includes(id);
const isUserId = (id: unknown): id is `user-${string}` => typeof id === 'string' && /^user-./.test(id);
export const currentLayout = (state: StoredLayouts): Layout =>
  state.layouts.find((l) => l.id === state.current) ?? state.layouts[0]!;

// ---------------------------------------------------------------- sanitiser

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const list = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];
/** A name as it is stored; null when nothing is left of it. */
const cleanName = (value: unknown): string | null =>
  typeof value === 'string' ? value.trim().slice(0, NAME_LENGTH).trim() || null : null;
const clampSize = (side: Side, size: number): number =>
  Math.round(Math.min(LIMITS[side].max, Math.max(LIMITS[side].min, size)));

/** The panels of `value` that are panels and not yet in `seen`, which takes them. */
function panelsOf(value: unknown, seen: Set<PanelId>): PanelId[] {
  return list(value).filter((p): p is PanelId => {
    if (!(PANELS as readonly unknown[]).includes(p) || seen.has(p as PanelId)) return false;
    seen.add(p as PanelId);
    return true;
  });
}

function saneDock(side: Side, value: Record<string, unknown>, base: Dock, seen: Set<PanelId>): Dock {
  const groups: Group[] = [];
  for (const raw of list(value.groups)) {
    if (groups.length === 2) break;
    const g = record(raw);
    const panels = panelsOf(g?.panels, seen);
    if (!g || !panels.length) continue;
    // The same panel stays in front, whatever was dropped before it.
    const front = typeof g.active === 'number' ? list(g.panels)[g.active] : undefined;
    const flex = typeof g.flex === 'number' && g.flex > 0 && g.flex <= 20 ? g.flex : 1;
    groups.push({ panels, active: Math.max(0, panels.indexOf(front as PanelId)), flex });
  }
  const size = typeof value.size === 'number' && value.size >= 0 && value.size <= HUGE
    ? clampSize(side, value.size) : base.size;
  const open = typeof value.open === 'boolean' ? value.open : base.open;
  return { size, open: open && groups.length > 0, groups };
}

/** Null when `value` is not a layout: no docks, or no panel anywhere in it. */
function saneLayout(id: Layout['id'], value: unknown, base: Layout): Layout | null {
  const docks = record(record(value)?.docks);
  if (!docks) return null;
  const seen = new Set<PanelId>();
  const out: Partial<Record<Side, Dock>> = {};
  for (const side of SIDES) {
    const d = record(docks[side]);
    if (d && Array.isArray(d.groups)) out[side] = saneDock(side, d, base.docks[side], seen);
  }
  const detached = panelsOf(record(value)!.detached, seen);
  if (!seen.size) return null;
  // A dock that cannot be read takes its default, after the readable ones have claimed their panels.
  for (const side of SIDES) out[side] ??= saneDock(side, { ...base.docks[side] }, base.docks[side], seen);
  return { id, docks: { left: out.left!, right: out.right!, bottom: out.bottom! }, detached };
}

/**
 * What was stored under `lila.espacio`, as text or already parsed. It never throws: what cannot be
 * read is the default, another version is all the defaults.
 */
export function sanitise(stored: unknown): StoredLayouts {
  let value = stored;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return defaults(); }
  }
  const raw = record(value);
  if (!raw || raw.v !== 1) return defaults();
  const entries = list(raw.layouts).map(record).filter((e) => e !== null);
  const layouts: Layout[] = BUILT_IN.map((id) => {
    const base = defaultLayout(id);
    return saneLayout(id, entries.find((e) => e.id === id), base) ?? base;
  });
  const users = new Set<string>();
  for (const entry of entries) {
    const { id } = entry;
    if (users.size === MAX_USER_LAYOUTS) break;
    if (!isUserId(id) || users.has(id)) continue;
    const name = cleanName(entry.name);
    const sane = name === null ? null : saneLayout(id, entry, defaultLayout('model'));
    if (!sane) continue;
    users.add(id);
    layouts.push({ ...sane, name: name! });
  }
  const folded = [...new Set(list(raw.folded).filter((f): f is string => typeof f === 'string'))];
  const current = layouts.find((l) => l.id === raw.current)?.id ?? 'model';
  return { v: 1, current, layouts, folded };
}

// ---------------------------------------------------------------- reducer

/** Every action but `use`, `rename` and `delete` is about the current layout. */
export type Action =
  | { readonly type: 'use'; readonly layout: Layout['id'] }
  /** Opens the dock and brings the panel to the front; a closed panel goes to its default dock. */
  | { readonly type: 'show'; readonly panel: PanelId }
  /** To another dock, as a tab of its first group. */
  | { readonly type: 'move'; readonly panel: PanelId; readonly side: Side }
  /** As a tab of one group of a dock. */
  | { readonly type: 'stack'; readonly panel: PanelId; readonly side: Side; readonly group: number }
  /** A group of its own, before (0) or after (1) the one the dock has. Nothing when it already has two. */
  | { readonly type: 'split'; readonly panel: PanelId; readonly side: Side; readonly at: 0 | 1 }
  /** The last panel of a dock stays in its rail and the dock closes. */
  | { readonly type: 'close'; readonly panel: PanelId }
  /** A dock to its rail (`open: false`) or back. */
  | { readonly type: 'fold'; readonly side: Side; readonly open: boolean }
  /** Under 60 % of the minimum the dock closes and keeps the size it had. */
  | { readonly type: 'resize'; readonly side: Side; readonly size: number }
  /** A built-in layout back to its default. A layout of the user has none: nothing. */
  | { readonly type: 'reset' }
  /** The current layout under a new name, which becomes the current one. */
  | { readonly type: 'save-as'; readonly name: string }
  | { readonly type: 'rename'; readonly layout: Layout['id']; readonly name: string }
  | { readonly type: 'delete'; readonly layout: Layout['id'] };

export interface Place { readonly side: Side; readonly group: number; readonly index: number }
/** Where a panel is docked; null when it is closed or detached. */
export function placeOf(l: Layout, panel: PanelId): Place | null {
  for (const side of SIDES) {
    for (const [g, { panels }] of l.docks[side].groups.entries()) {
      const index = panels.indexOf(panel);
      if (index >= 0) return { side, group: g, index };
    }
  }
  return null;
}

const withDock = (l: Layout, side: Side, d: Dock): Layout => ({ ...l, docks: { ...l.docks, [side]: d } });

/** The layout without the panel. The tab next to it comes to the front; an empty group or dock goes. */
function without(l: Layout, panel: PanelId): Layout {
  const at = placeOf(l, panel);
  if (!at) {
    return l.detached.includes(panel) ? { ...l, detached: l.detached.filter((p) => p !== panel) } : l;
  }
  const d = l.docks[at.side];
  const groups = d.groups.flatMap((g, i) => {
    if (i !== at.group) return [g];
    const panels = g.panels.filter((p) => p !== panel);
    const active = Math.min(g.active > at.index ? g.active - 1 : g.active, panels.length - 1);
    return panels.length ? [{ ...g, panels, active }] : [];
  });
  return withDock(l, at.side, { ...d, open: d.open && groups.length > 0, groups });
}

/** The panel as the front tab of group `index` of an open dock; a dock without groups gets one. */
function dockInto(l: Layout, panel: PanelId, side: Side, index: number): Layout {
  const d = l.docks[side];
  const groups = d.groups.length
    ? d.groups.map((g, i) => i === index
      ? { ...g, panels: [...g.panels, panel], active: g.panels.length } : g)
    : [group([panel])];
  return withDock(l, side, { ...d, open: true, groups });
}

function front(l: Layout, at: Place): Layout {
  const d = l.docks[at.side];
  if (d.open && d.groups[at.group]!.active === at.index) return l;
  return withDock(l, at.side, {
    ...d, open: true, groups: d.groups.map((g, i) => i === at.group ? { ...g, active: at.index } : g),
  });
}

/** The same object when the action changes nothing. */
function arrangePanels(l: Layout, action: Action): Layout {
  switch (action.type) {
    case 'show': {
      const at = placeOf(l, action.panel);
      if (at) return front(l, at);
      return l.detached.includes(action.panel) ? l : dockInto(l, action.panel, HOME[action.panel], 0);
    }
    case 'move': {
      const at = placeOf(l, action.panel);
      if (at?.side === action.side) return front(l, at);
      return dockInto(without(l, action.panel), action.panel, action.side, 0);
    }
    case 'stack': {
      const at = placeOf(l, action.panel);
      const target = l.docks[action.side].groups[action.group];
      if (at && at.side === action.side && at.group === action.group) return front(l, at);
      if (!target && (action.group !== 0 || l.docks[action.side].groups.length)) return l;
      const rest = without(l, action.panel);
      // Taking the panel out may have removed the group before the target one.
      const index = target ? rest.docks[action.side].groups.findIndex((g) => g.panels[0] === target.panels[0]) : 0;
      return dockInto(rest, action.panel, action.side, index);
    }
    case 'split': {
      const at = placeOf(l, action.panel);
      const from = at?.side === action.side ? l.docks[at.side].groups : null;
      // Already a group of its own there: it can only change places with the other one.
      if (from && from[at!.group]!.panels.length === 1) {
        if (from.length === 1 || at!.group === action.at) return l;
        return withDock(l, action.side, { ...l.docks[action.side], open: true, groups: [from[1]!, from[0]!] });
      }
      const rest = without(l, action.panel);
      const d = rest.docks[action.side];
      const [only, second] = d.groups;
      if (second) return l;
      const own = group([action.panel], only?.flex);
      const groups = !only ? [own] : action.at === 0 ? [own, only] : [only, own];
      return withDock(rest, action.side, { ...d, open: true, groups });
    }
    case 'close': {
      const at = placeOf(l, action.panel);
      const alone = at !== null && l.docks[at.side].groups.flatMap((g) => g.panels).length === 1;
      if (alone) {
        const d = l.docks[at.side];
        return d.open ? withDock(l, at.side, { ...d, open: false }) : l;
      }
      const rest = without(l, action.panel);
      if (SIDES.some((s) => rest.docks[s].groups.length) || rest.detached.length) return rest;
      // The only panel of a layout, in its own window: it goes to the rail rather than nowhere.
      const home = HOME[action.panel];
      const docked = dockInto(rest, action.panel, home, 0);
      return withDock(docked, home, { ...docked.docks[home], open: false });
    }
    case 'fold': {
      const d = l.docks[action.side];
      const open = action.open && d.groups.length > 0;
      return open === d.open ? l : withDock(l, action.side, { ...d, open });
    }
    case 'resize': {
      const d = l.docks[action.side];
      if (Number.isNaN(action.size)) return l;
      if (action.size < LIMITS[action.side].min * 0.6) {
        return d.open ? withDock(l, action.side, { ...d, open: false }) : l;
      }
      const size = clampSize(action.side, action.size);
      return size === d.size ? l : withDock(l, action.side, { ...d, size });
    }
    case 'reset': {
      if (!isBuiltIn(l.id)) return l;
      const shipped = defaultLayout(l.id);
      return JSON.stringify(shipped) === JSON.stringify(l) ? l : shipped;
    }
    default:
      return l;
  }
}

/** The state after one action; the same object when it changes nothing, so there is nothing to store. */
export function reduce(state: StoredLayouts, action: Action): StoredLayouts {
  switch (action.type) {
    case 'use':
      return action.layout === state.current || !state.layouts.some((l) => l.id === action.layout)
        ? state : { ...state, current: action.layout };
    case 'save-as': {
      const name = cleanName(action.name);
      const users = state.layouts.filter((l) => !isBuiltIn(l.id));
      if (name === null || users.length >= MAX_USER_LAYOUTS) return state;
      let n = 1;
      while (users.some((l) => l.id === `user-${n}`)) n += 1;
      const id = `user-${n}` as const;
      return { ...state, current: id, layouts: [...state.layouts, { ...currentLayout(state), id, name }] };
    }
    case 'rename': {
      const name = cleanName(action.name);
      const old = state.layouts.find((l) => l.id === action.layout);
      if (name === null || !old || isBuiltIn(old.id) || old.name === name) return state;
      return { ...state, layouts: state.layouts.map((l) => l === old ? { ...l, name } : l) };
    }
    case 'delete': {
      if (isBuiltIn(action.layout) || !state.layouts.some((l) => l.id === action.layout)) return state;
      return {
        ...state,
        current: state.current === action.layout ? 'model' : state.current,
        layouts: state.layouts.filter((l) => l.id !== action.layout),
      };
    }
    default: {
      const old = currentLayout(state);
      const next = arrangePanels(old, action);
      return next === old ? state : { ...state, layouts: state.layouts.map((l) => l === old ? next : l) };
    }
  }
}

// ---------------------------------------------------------------- what gives way

export interface WindowSize { readonly width: number; readonly height: number }

/** How far a separator goes in this window. */
export function limits(side: Side, window: WindowSize): { readonly min: number; readonly max: number } {
  const share = side === 'bottom' ? window.height * 0.6 : window.width * 0.4;
  const max = Math.min(LIMITS[side].max, Math.floor(share));
  return { min: Math.min(LIMITS[side].min, max), max };
}

/**
 * How far a separator goes in this layout: as `limits`, and for a side dock no further than leaves
 * the centre its width, so that resizing never makes a dock give way.
 */
export function room(l: Layout, side: Side, window: WindowSize): { readonly min: number; readonly max: number } {
  const { min, max } = limits(side, window);
  if (side === 'bottom') return { min, max };
  const taken = arrange(l, window)[side === 'left' ? 'right' : 'left'].size;
  const most = Math.min(max, window.width - taken - CENTRE);
  return { min: Math.min(min, most), max: most };
}

/** One dock as this window draws it. */
export interface Region {
  /** `rail`: its rail or, at the bottom, its tab strip. `none`: it has no panel. */
  readonly state: 'docked' | 'rail' | 'none';
  /** Width of a side dock, height of the bottom one, as drawn. */
  readonly size: number;
  /** The same when a panel of its rail is opened over the diagram. */
  readonly drawer: number;
}
export interface Arrangement {
  readonly left: Region; readonly right: Region; readonly bottom: Region;
  readonly centre: number;          // width
  readonly layoutsAsMenu: boolean; readonly searchAsButton: boolean;
  readonly statusBar: boolean; readonly overview: boolean;
}

/**
 * Steps 1 to 4 of 4.2, from the layout and the window alone, so that a larger window brings all of it
 * back. A dock that is open in the layout and a `rail` here gave way; a panel opened from any rail
 * (`show`) whose dock is still a `rail` here is drawn as a drawer, which only the screen remembers.
 */
export function arrange(l: Layout, window: WindowSize): Arrangement {
  const short = window.height < 480;
  const region = (side: Side): Region => {
    const d = l.docks[side];
    const closed = side === 'bottom' ? STRIP : RAIL;
    if (!d.groups.length) return { state: 'none', size: 0, drawer: 0 };
    const size = Math.min(d.size, limits(side, window).max);
    const drawer = side === 'bottom' ? size
      : Math.min(size < 240 ? 260 : size, window.width - RAIL * 2);
    return d.open && !(short && side === 'bottom')
      ? { state: 'docked', size, drawer } : { state: 'rail', size: closed, drawer };
  };
  const giveWay = (r: Region): Region => r.state === 'docked' ? { ...r, state: 'rail', size: RAIL } : r;
  let left = region('left');
  let right = region('right');
  if (window.width - left.size - right.size < CENTRE) left = giveWay(left);
  if (window.width - left.size - right.size < CENTRE) right = giveWay(right);
  return {
    left, right, bottom: region('bottom'),
    centre: window.width - left.size - right.size,
    layoutsAsMenu: window.width < 1100, searchAsButton: window.width < 820,
    statusBar: !short, overview: !short,
  };
}
