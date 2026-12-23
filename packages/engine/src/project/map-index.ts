/**
 * The map index (RM-02 § 7.1): for each process id and each map id, the nodes that target it; for
 * each catalog object of a type of `MAP_OBJECT_TYPES`, the nodes that show it (RM-07 § 10.1); the
 * targets that resolve to nothing (§ 8.2); the root maps and the first map (§ 1.1); and the nodes
 * whose sub-map target leads back to their own map (§ 8.3). Pure, derived and never persisted.
 * Separate from `usageIndex`: a node shows an object and does not refer to it, so nothing built on
 * that index changes (RM-07 § 10.1).
 *
 * The nodes that count are the drawn ones of `mapGeometry` and their targets resolve through
 * `resolveMapTarget` (#783), so the index, the lint and the renderer agree. Every lookup by an id
 * read from a file goes through a `Map` (#762); consumers read it with `.get(id) ?? []`.
 */
import { mapGeometry, resolveMapTarget } from './map-geometry.js';
import { MAP_OBJECT_TYPES } from './map-registry.js';
import { compareMaps, type MapDocument } from './maps.js';
import type { ProjectDocument } from './types.js';

/** A node of a map: the map id and the node id. */
export interface MapUse {
  readonly map: string;
  readonly node: string;
}

/** A target that resolves to nothing: `process`, `missingMap` or `object` is what it names (`map` is the map holding the node). */
export type MapUnresolved = MapUse &
  ({ readonly process: string } | { readonly missingMap: string } | { readonly object: { readonly type: string; readonly id: string } });

export interface MapIndex {
  /** Manifest process id → the nodes that target it; only ids with at least one use. */
  readonly processes: ReadonlyMap<string, readonly MapUse[]>;
  /** Loaded map id → the nodes that target it, self-targets included; only ids with a use. */
  readonly maps: ReadonlyMap<string, readonly MapUse[]>;
  /** `<type>/<id>` → the nodes that show the object; only registry types, only objects with a use. */
  readonly objects: ReadonlyMap<string, readonly MapUse[]>;
  readonly unresolved: readonly MapUnresolved[];
  /** The maps no node of another map targets, by `name` then `id` (code point order, § 1.1). */
  readonly roots: readonly string[];
  /** The first root, or with no root the first map in that order; `undefined` only with no maps. */
  readonly firstMap: string | undefined;
  /** The nodes whose `target.map` leads, through sub-map targets, back to their own map (§ 8.3). */
  readonly cycles: readonly MapUse[];
}

/** Code point order (§ 1.1), not UTF-16 code unit order. */
function compareCodePoints(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** @internal Maps by `name`, then `id` (§ 1.1). */
export function byNameThenId(a: MapDocument, b: MapDocument): number {
  return compareCodePoints(a.name, b.name) || compareCodePoints(a.id, b.id);
}

function push<K, V>(index: Map<K, V[]>, key: K, value: V): void {
  const list = index.get(key);
  if (list === undefined) index.set(key, [value]);
  else list.push(value);
}

/**
 * @internal The strongly connected components of a graph, the sub-map one here: for each id of
 * `ids` and each one `edges` reaches, the index of its component. Tarjan's algorithm without recursion; linear in maps plus edges.
 */
export function components(ids: readonly string[], edges: ReadonlyMap<string, readonly string[]>): Map<string, number> {
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const component = new Map<string, number>();
  const stack: string[] = [];
  let counter = 0;
  let next = 0;
  for (const start of ids) {
    if (order.has(start)) continue;
    const work: { id: string; edge: number }[] = [{ id: start, edge: 0 }];
    order.set(start, counter);
    low.set(start, counter++);
    stack.push(start);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const out = edges.get(frame.id) ?? [];
      if (frame.edge < out.length) {
        const to = out[frame.edge++]!;
        if (!order.has(to)) {
          order.set(to, counter);
          low.set(to, counter++);
          stack.push(to);
          work.push({ id: to, edge: 0 });
        } else if (!component.has(to)) low.set(frame.id, Math.min(low.get(frame.id)!, order.get(to)!));
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1]!.id;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.id)!));
      }
      if (low.get(frame.id) === order.get(frame.id)) {
        let id: string;
        do {
          id = stack.pop()!;
          component.set(id, next);
        } while (id !== frame.id);
        next++;
      }
    }
  }
  return component;
}

/** The map index of `document` (RM-02 § 7.1). Linear in maps, nodes and links. */
export function mapIndex(document: ProjectDocument): MapIndex {
  const maps = [...(document.maps ?? [])].sort(compareMaps);
  const processes = new Map<string, MapUse[]>();
  const targeted = new Map<string, MapUse[]>();
  const objects = new Map<string, MapUse[]>();
  const unresolved: MapUnresolved[] = [];
  const edges = new Map<string, string[]>();
  const subMapUses: { readonly use: MapUse; readonly to: string }[] = [];
  const targetedByOther = new Set<string>();

  for (const map of maps) {
    for (const node of mapGeometry(map).nodes.values()) {
      if ((node.kind !== 'process' && node.kind !== 'object') || node.target === undefined) continue;
      const use: MapUse = { map: map.id, node: node.id };
      const target = resolveMapTarget(document, node.target);
      const { id, resolved } = target;
      if (target.kind === 'object') {
        // A type without a row is a plain box (RM-07 § 3): neither a use nor a broken target.
        if (!Object.hasOwn(MAP_OBJECT_TYPES, target.type)) continue;
        if (resolved) push(objects, `${target.type}/${id}`, use);
        else unresolved.push({ ...use, object: { type: target.type, id } });
        continue;
      }
      const { kind } = target;
      if (!resolved) unresolved.push(kind === 'process' ? { ...use, process: id } : { ...use, missingMap: id });
      else if (kind === 'process') push(processes, id, use);
      else {
        push(targeted, id, use);
        push(edges, map.id, id);
        subMapUses.push({ use, to: id });
        if (id !== map.id) targetedByOther.add(id);
      }
    }
  }

  const component = components(maps.map((m) => m.id), edges);
  const cycles = subMapUses.filter(({ use, to }) => component.get(use.map) === component.get(to)).map(({ use }) => use);

  const ordered = [...maps].sort(byNameThenId);
  const roots = ordered.filter((m) => !targetedByOther.has(m.id)).map((m) => m.id);
  return { processes, maps: targeted, objects, unresolved, roots, firstMap: roots[0] ?? ordered[0]?.id, cycles };
}
