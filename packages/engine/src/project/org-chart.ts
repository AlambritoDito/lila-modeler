/**
 * The derived organization views (#784, RM-03 § 5.3, § 11): the organization chart and who is behind
 * a role, over the one path person → position → unit and roles. A pure function of the catalog,
 * never stored.
 */
import type { CatalogObject } from './catalog.js';
import { unitTree, type UnitNode } from './raci-view.js';
import { referencesOf } from './usage.js';

export interface OrgPosition {
  readonly position: CatalogObject;
  readonly head: boolean;
  /** The roles its `roleRefs` name, distinct. */
  readonly roles: readonly CatalogObject[];
  /** The `roleRefs` that name no role, distinct, in list order. */
  readonly unresolvedRoles: readonly string[];
  /** The persons whose `positionRefs` list it. */
  readonly persons: readonly CatalogObject[];
  /** The ids of the head positions it reports to. */
  readonly reportsTo: readonly string[];
}

export interface OrgUnitNode {
  readonly unit: CatalogObject;
  readonly positions: readonly OrgPosition[];
  readonly children: readonly OrgUnitNode[];
  /** As in `UnitNode` of `unitTree`: the unit a `parentRef` cycle is shown broken at. */
  readonly cycle?: true;
}

const collator = new Intl.Collator('en', { sensitivity: 'base' });
const byName = (a: CatalogObject, b: CatalogObject): number => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The objects of `type` by id, in name then id order. A repeated id keeps the first object. */
function objectsOf(catalog: readonly CatalogObject[], type: string): Map<string, CatalogObject> {
  const first = new Map<string, CatalogObject>();
  for (const o of catalog) if (o.type === type && !first.has(o.id)) first.set(o.id, o);
  return new Map([...first.values()].sort(byName).map((o) => [o.id, o]));
}

/** The ids `object` holds in `field`; an unreadable value or entry counts for nothing (#781). */
const refs = (object: CatalogObject, field: string): string[] =>
  referencesOf(object).flatMap((r) => (r.field === field ? [r.id] : []));

/**
 * The units of `unitTree` with their positions (heads first), and what no unit or position takes:
 * positions whose `unitRef` names no unit, persons none of whose `positionRefs` names a position.
 */
export function orgChart(catalog: readonly CatalogObject[]): {
  units: OrgUnitNode[];
  unplacedPositions: OrgPosition[];
  unplacedPersons: CatalogObject[];
} {
  const units = objectsOf(catalog, 'unit');
  const roles = objectsOf(catalog, 'role');
  const positions = [...objectsOf(catalog, 'position').values()].sort((a, b) => Number(b.head === true) - Number(a.head === true));

  const persons = new Map<string, CatalogObject[]>(positions.map((p) => [p.id, []]));
  const unplacedPersons: CatalogObject[] = [];
  for (const person of objectsOf(catalog, 'person').values()) {
    const held = refs(person, 'positionRefs').filter((id) => persons.has(id));
    for (const id of held) persons.get(id)!.push(person);
    if (held.length === 0) unplacedPersons.push(person);
  }

  const unitOf = (position: CatalogObject): string | undefined => {
    const [id] = refs(position, 'unitRef');
    return id !== undefined && units.has(id) ? id : undefined;
  };
  const inUnit = new Map<string, CatalogObject[]>();
  const heads = new Map<string, string[]>();
  const put = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [value]);
    else list.push(value);
  };
  for (const position of positions) {
    const unit = unitOf(position);
    if (unit === undefined) continue;
    put(inUnit, unit, position);
    if (position.head === true) put(heads, unit, position.id);
  }

  const parentOf = (id: string): string | undefined => {
    const [parent] = refs(units.get(id)!, 'parentRef');
    return parent !== undefined && units.has(parent) ? parent : undefined;
  };
  // The first unit with a head on the walk up from a unit, itself included. Remembered for every unit
  // walked, so the whole chart is linear; the walk stops at a visited unit (RM-03 § 8.1).
  const headed = new Map<string, string | undefined>();
  const headedFrom = (start: string | undefined): string | undefined => {
    const walked = new Set<string>();
    let at = start;
    while (at !== undefined && !walked.has(at) && !headed.has(at) && !heads.has(at)) {
      walked.add(at);
      at = parentOf(at);
    }
    const found = at === undefined ? undefined : heads.has(at) ? at : headed.get(at);
    for (const id of walked) headed.set(id, found);
    return found;
  };

  const entry = (position: CatalogObject): OrgPosition => {
    const unit = unitOf(position);
    const head = position.head === true;
    // A head starts at the parent; coming back to its own unit ends the walk there.
    let above = unit === undefined ? undefined : headedFrom(head ? parentOf(unit) : unit);
    if (head && above === unit) above = undefined;
    const held: CatalogObject[] = [];
    const unresolvedRoles: string[] = [];
    for (const id of refs(position, 'roleRefs')) {
      const role = roles.get(id);
      if (role === undefined) unresolvedRoles.push(id);
      else held.push(role);
    }
    return {
      position,
      head,
      roles: held.sort(byName),
      unresolvedRoles,
      persons: persons.get(position.id)!,
      reportsTo: above === undefined ? [] : heads.get(above)!,
    };
  };

  // A stack, not recursion: see `unitTree`.
  const pending: { from: readonly UnitNode[]; into: OrgUnitNode[] }[] = [];
  const roots: OrgUnitNode[] = [];
  pending.push({ from: unitTree([...units.values()]), into: roots });
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    for (const { unit, children, cycle } of at.from) {
      const below: OrgUnitNode[] = [];
      at.into.push({ unit, positions: (inUnit.get(unit.id) ?? []).map(entry), children: below, ...(cycle ? { cycle } : {}) });
      pending.push({ from: children, into: below });
    }
  }
  return {
    units: roots,
    unplacedPositions: positions.filter((p) => unitOf(p) === undefined).map(entry),
    unplacedPersons,
  };
}

/** The positions whose `roleRefs` list the role `roleId`, and the persons who hold any of them. */
export function roleHolders(
  catalog: readonly CatalogObject[],
  roleId: string,
): { positions: CatalogObject[]; persons: CatalogObject[] } {
  if (!catalog.some((o) => o.type === 'role' && o.id === roleId)) return { positions: [], persons: [] };
  const positions = [...objectsOf(catalog, 'position').values()].filter((p) => refs(p, 'roleRefs').includes(roleId));
  const ids = new Set(positions.map((p) => p.id));
  const persons = [...objectsOf(catalog, 'person').values()].filter((p) => refs(p, 'positionRefs').some((id) => ids.has(id)));
  return { positions, persons };
}
