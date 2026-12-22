/**
 * #1005 (RM-06 § 3.2): which units are outside the organization. A unit is external when it, or any
 * unit above it by `parentRef`, has `external: true`. Derived, never written. The one walk: no view
 * walks the unit tree for this on its own.
 */
import type { CatalogObject } from './catalog.js';

/**
 * Unit id → the id of the nearest marked unit, itself included; an internal unit has no entry. The
 * walk up stops at a missing parent and at a unit already visited, so a cycle ends, and every unit of
 * a cycle that holds a marked one is external. Linear in the number of units.
 */
export function externalUnits(catalog: readonly CatalogObject[]): ReadonlyMap<string, string> {
  const units = new Map(catalog.flatMap((o) => (o.type === 'unit' ? [[o.id, o] as const] : [])));
  /** Every unit already answered; `undefined` is internal. */
  const nearest = new Map<string, string | undefined>();
  const marked = (id: string): boolean => units.get(id)!['external'] === true;
  for (const start of units.keys()) {
    const path: string[] = [];
    const at = new Map<string, number>();
    let id: unknown = start;
    while (typeof id === 'string' && units.has(id) && !nearest.has(id) && !at.has(id)) {
      at.set(id, path.length);
      path.push(id);
      id = units.get(id)!['parentRef'];
    }
    // What the last unit of the path inherits: the answer above it, or the first mark round its cycle.
    const cycle = typeof id === 'string' ? at.get(id) : undefined;
    let above = cycle !== undefined ? path.slice(cycle).find(marked) : typeof id === 'string' ? nearest.get(id) : undefined;
    for (let i = path.length - 1; i >= 0; i--) {
      const unit = path[i]!;
      if (marked(unit)) above = unit;
      nearest.set(unit, above);
    }
  }
  return new Map([...nearest].flatMap(([unit, from]) => (from === undefined ? [] : [[unit, from] as const])));
}
