/**
 * The geometry of one map (RM-02): what is drawn, each node's effective parent (§ 8.2
 * the parent warning), the paint order (§ 2.2) and the path of each link (§ 2.4), plus what a
 * node's target resolves to (§ 2.3). Pure. `renderMapSvg`, `mapOutline`, the lint (#776), the
 * operations (#778) and the editor share it, so what is not drawn and what is reported agree.
 *
 * Every lookup by an id read from a file goes through a `Map`: `constructor` and `__proto__` are
 * valid ids (#762). Every walk is linear in nodes and links.
 */
import { isCatalogId } from './catalog.js';
import { MapError } from './map-error.js';
import { isFaultyMapItem, type MapDocument, type MapLink, type MapNode, type MapTarget } from './maps.js';
import { MAP_OBJECT_TYPES } from './map-registry.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';

export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The path of a link (§ 2.4): the polyline S, W₁…Wₖ, E, or why it is not drawn — `end` (`from` or
 * `to` names no drawn node, names a label or an object node (RM-07 § 4.2), or both name the same node), `contains` (rule 1),
 * `no-direction` (rule 2), `overlap` (rule 4).
 */
export type MapLinkPath = { readonly points: readonly MapPoint[] } | { readonly notDrawn: 'contains' | 'no-direction' | 'overlap' | 'end' };

export interface MapGeometry {
  /** The drawn nodes by id: every node that is not faulty (the first one of an id, should two share it). */
  readonly nodes: ReadonlyMap<string, MapNode>;
  /** The effective parent of each node that has one; a node not in it is a root. */
  readonly parents: ReadonlyMap<string, string>;
  /** The drawn nodes in paint order, back to front (§ 2.2). */
  readonly paintOrder: readonly MapNode[];
  /** Every link that is not faulty, in array order, with its path; the drawn ones have `points`. */
  readonly links: readonly { readonly link: MapLink; readonly path: MapLinkPath }[];
}

/** The map `mapId` of `document`; throws `MapError` `LILA-NO-MAP` when no loaded map has that id. */
export function mapOf(document: ProjectDocument, mapId: string): MapDocument {
  const map = (document.maps ?? []).find((m) => m.id === mapId);
  if (map === undefined) throw new MapError('LILA-NO-MAP', `No map with id "${mapId}".`, { map: mapId });
  return map;
}

/** The kinds a link may join (§ 2.4): a line that touches an object is a fact of the repository, never drawn by hand (RM-07 § 4.2). */
const isLinkEnd = (node: MapNode): boolean => node.kind === 'process' || node.kind === 'group';

/** The geometry of `map`. Linear in nodes, links and waypoints (plus the sort-free walks below). */
export function mapGeometry(map: MapDocument): MapGeometry {
  const nodes = new Map<string, MapNode>();
  for (const item of map.nodes) if (!isFaultyMapItem(item) && !nodes.has(item.id)) nodes.set(item.id, item);
  const drawn = [...nodes.values()];

  // A parent counts when it is another drawn group; then a parent cycle drops the parent of every
  // node on it (§ 8.2). The candidate parents form a functional graph: one walk per node, each node
  // visited once, finds every cycle.
  const candidate = new Map<string, string>();
  for (const node of drawn) {
    if (node.parent === undefined || node.parent === node.id) continue;
    if (nodes.get(node.parent)?.kind === 'group') candidate.set(node.id, node.parent);
  }
  const state = new Map<string, 'walking' | 'done'>();
  const onCycle = new Set<string>();
  for (const node of drawn) {
    const path: string[] = [];
    let at: string | undefined = node.id;
    while (at !== undefined && !state.has(at)) {
      state.set(at, 'walking');
      path.push(at);
      at = candidate.get(at);
    }
    if (at !== undefined && state.get(at) === 'walking') {
      // `at` is on the current walk: the cycle is the path from `at` on.
      for (let i = path.indexOf(at); i < path.length; i++) onCycle.add(path[i]!);
    }
    for (const id of path) state.set(id, 'done');
  }
  const parents = new Map<string, string>();
  for (const [id, parent] of candidate) if (!onCycle.has(id)) parents.set(id, parent);

  // Depth-first: each root in array order, each followed by its children in array order.
  const children = new Map<string, MapNode[]>();
  const roots: MapNode[] = [];
  for (const node of drawn) {
    const parent = parents.get(node.id);
    if (parent === undefined) roots.push(node);
    else {
      const list = children.get(parent);
      if (list === undefined) children.set(parent, [node]);
      else list.push(node);
    }
  }
  const paintOrder: MapNode[] = [];
  const stack: MapNode[] = [...roots].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    paintOrder.push(node);
    const list = children.get(node.id);
    if (list !== undefined) for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]!);
  }

  const seen = new Set<string>();
  const links: { link: MapLink; path: MapLinkPath }[] = [];
  for (const item of map.links) {
    if (isFaultyMapItem(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    const from = nodes.get(item.from);
    const to = nodes.get(item.to);
    const end = from === undefined || to === undefined || from === to || !isLinkEnd(from) || !isLinkEnd(to);
    links.push({ link: item, path: end ? { notDrawn: 'end' } : linkPath(from, to, item.waypoints ?? []) });
  }
  return { nodes, parents, paintOrder, links };
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const centre = (r: Rect): MapPoint => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const contains = (r: Rect, p: MapPoint): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/** Where the half-line from the centre of `r` through `toward` leaves `r`; `undefined` when `toward` is the centre. */
function exit(r: Rect, toward: MapPoint): MapPoint | undefined {
  const c = centre(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return undefined;
  const hw = r.width / 2;
  const hh = r.height / 2;
  // Through a vertical side when the slope is no steeper than the rectangle's diagonal.
  if (Math.abs(dx) * hh >= Math.abs(dy) * hw) return { x: c.x + Math.sign(dx) * hw, y: c.y + (dy * hw) / Math.abs(dx) };
  return { x: c.x + (dx * hh) / Math.abs(dy), y: c.y + Math.sign(dy) * hh };
}

const distance2 = (a: MapPoint, b: MapPoint): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** The path of a link from the rectangle `from` to the rectangle `to` through `waypoints` as stored (§ 2.4 rules 1–4). */
export function linkPath(from: Rect, to: Rect, waypoints: readonly MapPoint[]): MapLinkPath {
  const a = centre(from);
  const b = centre(to);
  if (contains(from, b) || contains(to, a)) return { notDrawn: 'contains' };
  const s = exit(from, waypoints[0] ?? b);
  const e = exit(to, waypoints[waypoints.length - 1] ?? a);
  if (s === undefined || e === undefined) return { notDrawn: 'no-direction' };
  if (waypoints.length === 0 && !(distance2(s, a) < distance2(e, a))) return { notDrawn: 'overlap' };
  return { points: [s, ...waypoints.map((w) => ({ x: w.x, y: w.y })), e] };
}

/** What a target resolves to (§ 2.3): its kind and id (and an object's `type`), whether it resolves, and then its current name. */
export type ResolvedMapTarget = ({ readonly kind: 'process' | 'map' } | { readonly kind: 'object'; readonly type: string }) & {
  readonly id: string;
  readonly resolved: boolean;
  readonly name?: string;
};

/** The names of the processes and maps of a document by id, and of its objects by `<type>/<id>`; built once per document. */
const namesOf = new WeakMap<ProjectDocument, Readonly<Record<'process' | 'map' | 'object', Map<string, string>>>>();

/**
 * `target.process` resolves when it names a process id of the manifest, `target.map` when it names
 * a map this build loaded; a string outside the id grammar never resolves (§ 2.3). `target.type` and
 * `target.object` resolve when a loaded object of that type has the id, for the types of
 * `MAP_OBJECT_TYPES` only: the name of any other object (a person's) is never read (RM-07 § 3).
 */
export function resolveMapTarget(document: ProjectDocument, target: MapTarget): ResolvedMapTarget {
  let names = namesOf.get(document);
  if (names === undefined) {
    const processes = new Map<string, string>();
    for (const p of processesOf(document)) if (p.id !== undefined && !processes.has(p.id)) processes.set(p.id, p.name);
    const maps = new Map<string, string>();
    for (const m of document.maps ?? []) if (!maps.has(m.id)) maps.set(m.id, m.name);
    const objects = new Map<string, string>();
    for (const o of document.catalog ?? []) {
      if (Object.hasOwn(MAP_OBJECT_TYPES, o.type) && !objects.has(`${o.type}/${o.id}`)) objects.set(`${o.type}/${o.id}`, o.name);
    }
    names = { process: processes, map: maps, object: objects };
    namesOf.set(document, names);
  }
  const to = 'process' in target ? { kind: 'process' as const, id: target.process }
    : 'map' in target ? { kind: 'map' as const, id: target.map }
      : { kind: 'object' as const, type: target.type, id: target.object };
  const name = isCatalogId(to.id) ? names[to.kind].get(to.kind === 'object' ? `${to.type}/${to.id}` : to.id) : undefined;
  return name === undefined ? { ...to, resolved: false } : { ...to, resolved: true, name };
}

/**
 * The name a node shows (§ 2.2, § 8.2): its own `name` when it has one, else for a targeted node
 * the current name of its target, or the target's id when it does not resolve. `broken` when the
 * target does not resolve; never for an object of a type without a row, a plain box (RM-07 § 3).
 */
export function shownName(document: ProjectDocument, node: MapNode): { readonly name: string; readonly broken: boolean; readonly target?: ResolvedMapTarget } {
  const own = node.name !== undefined && node.name.trim() !== '' ? node.name : undefined;
  if ((node.kind !== 'process' && node.kind !== 'object') || node.target === undefined) return { name: node.name ?? '', broken: false };
  const target = resolveMapTarget(document, node.target);
  const plain = target.kind === 'object' && !Object.hasOwn(MAP_OBJECT_TYPES, target.type);
  return { name: own ?? (target.resolved ? target.name! : target.id), broken: !target.resolved && !plain, target };
}
