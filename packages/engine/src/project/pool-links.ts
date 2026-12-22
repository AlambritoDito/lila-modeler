/**
 * The role ↔ scenario resource pool link (#96, RM-03 § 7): `role.poolLinks`, stored on the catalog
 * side so that no scenario, revision or run is touched by it. Reading, the derived views of RM-03
 * § 11 and the cleanup of a deleted process. Pure; nothing here creates or sizes a resource pool.
 */
import { reservedScenarioKey, resolveScenarioPath, ResourceSchema } from '../scenario.js';
import { canonicalCatalogObject, type CatalogObject } from './catalog.js';
import { processesOf } from './repository.js';
import type { ProcessDocument, ProjectDocument } from './types.js';
import { withCatalog } from './upgrade.js';

/** A resource pool of the process `process` (its process id): a key of its scenarios' `resources`. */
export interface PoolLink {
  readonly process: string;
  readonly pool: string;
}

/** A link of a role, with whether its process and pool exist (`UsageIndex.poolLinks`, RM-03 § 8.3). */
export interface PoolLinkUse extends PoolLink {
  readonly role: string;
  readonly resolved: boolean;
}

/** A resource pool as a scenario resolves it. `type`, `costPerHour` and `fixedCost` carry their defaults. */
export interface PoolResource {
  readonly name?: string;
  readonly type: 'role' | 'equipment';
  readonly capacity: number | readonly { readonly calendar: string; readonly capacity: number }[];
  readonly costPerHour: number;
  readonly fixedCost: number;
  readonly calendar?: string;
}

export interface RolePool extends PoolLink {
  /** Every scenario of the process, by file name; no `resource` where it does not have the pool. */
  readonly scenarios: readonly { readonly scenario: string; readonly resource?: PoolResource }[];
  /** The scenarios of this link were not listed: the answer would be too large. */
  readonly truncated?: true;
}

export interface ScenarioPools {
  readonly scenario: string;
  readonly pools: readonly { readonly pool: string; readonly name?: string }[];
  /** The pools of this scenario were not listed: the answer would be too large. */
  readonly truncated?: true;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `true` for an entry of `poolLinks`: a text `process` and a non-empty text `pool`. */
export function isPoolLink(value: unknown): value is PoolLink {
  return isObject(value) && typeof value.process === 'string' && typeof value.pool === 'string' && value.pool !== '';
}

/** One key per `{ process, pool }` pair. */
export function poolLinkKey({ process, pool }: PoolLink): string {
  return JSON.stringify([process, pool]);
}

/** `true` when `value` is a list of pairs without repeats (RM-03 § 2.6). */
function isWellFormed(value: unknown): value is PoolLink[] {
  return Array.isArray(value) && value.every(isPoolLink) && new Set(value.map(poolLinkKey)).size === value.length;
}

/** The links of a role: `[]` for another type, and for a malformed value (kept as found, lint only). */
export function poolLinksOf(object: CatalogObject): readonly PoolLink[] {
  const value = object.type === 'role' && Object.hasOwn(object, 'poolLinks') ? object.poolLinks : undefined;
  return isWellFormed(value) ? value : [];
}

/** `true` for a role that holds a `poolLinks` value nothing can be read from. */
export function hasMalformedPoolLinks(object: CatalogObject): boolean {
  return object.type === 'role' && Object.hasOwn(object, 'poolLinks') && object.poolLinks !== undefined && !isWellFormed(object.poolLinks);
}

/**
 * The bounds of the two views, whose answers grow as a product (links × scenarios, scenarios ×
 * pools) of what a file holds. What does not fit is marked `truncated`, never reported as absent.
 */
const VIEW_ENTRIES = 100_000;
/** For `rolePools`, over all the processes of one call. */
const ROLE_ENTRIES = 1_000_000;

const FIELDS = ResourceSchema.shape;
const READ = ['name', 'type', 'capacity', 'costPerHour', 'fixedCost', 'calendar'] as const;

/** One pool entry as resolved so far: its fields, and how many of them the schema does not know. */
interface Entry {
  readonly fields: Map<string, unknown>;
  unknown: number;
}
/** By pool key: `null` for a value that is not an object, `undefined` for one removed by a child. */
type Pools = Map<string, Entry | null | undefined>;

/**
 * Calls `visit` once for every scenario of `scenarios` that resolves, with the `resources` it has
 * once `extends` is applied (`null` when it has none) and the keys its own file sets. It is what
 * `resolveExtends` gives for that member, without building or keeping resolved scenarios: the
 * `extends` forest is walked from its roots, each file is applied to one shared state and undone
 * on the way back, so the cost is the size of the files. A cycle, a missing parent and what hangs
 * from them are never reached. `pools` is only valid during the call.
 */
function walkResources(
  scenarios: ProcessDocument['scenarios'],
  visit: (path: string, pools: Pools | null, set: readonly string[]) => void,
): void {
  const roots: string[] = [];
  const children = new Map<string, string[]>();
  for (const [path, raw] of Object.entries(scenarios)) {
    // `resolveExtends` refuses a `__proto__` key (#802), so nothing under it resolves either.
    if (!isObject(raw) || reservedScenarioKey(raw) !== undefined) continue;
    const parent = raw['extends'];
    if (parent === undefined || parent === null) roots.push(path);
    else if (typeof parent === 'string') {
      const at = resolveScenarioPath(path, parent);
      const list = children.get(at);
      if (list === undefined) children.set(at, [path]);
      else list.push(path);
    }
  }

  let pools: Pools | null = null;
  const undo: (() => void)[] = [];
  const replacePools = (next: Pools | null): void => {
    const old = pools;
    undo.push(() => (pools = old));
    pools = next;
  };
  const setPool = (map: Pools, key: string, entry: Entry | null | undefined): void => {
    const had = map.has(key);
    const old = map.get(key);
    undo.push(() => (had ? map.set(key, old) : map.delete(key)));
    map.set(key, entry);
  };
  const write = (entry: Entry, field: string, present: boolean, value: unknown): void => {
    const change = Number(present) - Number(entry.fields.has(field));
    if (!Object.hasOwn(FIELDS, field)) entry.unknown += change;
    if (present) entry.fields.set(field, value);
    else entry.fields.delete(field);
  };
  const apply = (raw: Record<string, unknown>): string[] => {
    if (!Object.hasOwn(raw, 'resources')) return [];
    const layer = raw['resources'];
    if (!isObject(layer)) {
      replacePools(null);
      return [];
    }
    if (pools === null) replacePools(new Map());
    const map = pools!;
    const set: string[] = [];
    for (const [key, value] of Object.entries(layer)) {
      let entry = map.get(key);
      if (value === null) {
        if (entry !== undefined) setPool(map, key, undefined);
        continue;
      }
      set.push(key);
      if (!isObject(value)) {
        setPool(map, key, null);
        continue;
      }
      if (entry === null || entry === undefined) setPool(map, key, (entry = { fields: new Map(), unknown: 0 }));
      for (const [field, next] of Object.entries(value)) {
        if (field === '__proto__') continue; // dropped by `resolveExtends`
        const target: Entry = entry;
        const had = target.fields.has(field);
        const old = target.fields.get(field);
        undo.push(() => write(target, field, had, old));
        write(target, field, next !== null, next);
      }
    }
    return set;
  };

  // A number on the stack is how far to undo once the children above it are done.
  const stack: (string | number)[] = roots;
  while (stack.length > 0) {
    const item = stack.pop()!;
    if (typeof item === 'number') {
      while (undo.length > item) undo.pop()!();
      continue;
    }
    stack.push(undo.length);
    const set = apply(scenarios[item]!);
    visit(item, pools, set);
    for (const child of children.get(item) ?? []) stack.push(child);
  }
}

/**
 * A function that reads an entry as a resource (`ResourceSchema`, field by field: it has no rule
 * across fields), or `undefined` when it is not one. An object value is checked once however many
 * scenarios share it.
 */
function resourceReader(): (entry: Entry | null | undefined) => PoolResource | undefined {
  const checked = new WeakMap<object, Map<string, { success: boolean; data?: unknown }>>();
  const check = (field: (typeof READ)[number], value: unknown): { success: boolean; data?: unknown } => {
    if (typeof value !== 'object' || value === null) return FIELDS[field].safeParse(value);
    let byField = checked.get(value);
    if (byField === undefined) checked.set(value, (byField = new Map()));
    let result = byField.get(field);
    if (result === undefined) byField.set(field, (result = FIELDS[field].safeParse(value)));
    return result;
  };
  return (entry) => {
    if (entry === null || entry === undefined || entry.unknown > 0) return undefined;
    const out: Record<string, unknown> = {};
    for (const field of READ) {
      const result = check(field, entry.fields.get(field));
      if (!result.success) return undefined;
      if (result.data !== undefined) out[field] = result.data;
    }
    return out as unknown as PoolResource;
  };
}

function processesById(document: ProjectDocument): Map<string, ProcessDocument> {
  return new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
}

/** Every link of every role, in catalog (array) order and then link order (RM-03 § 8.3). */
export function poolLinkUses(document: ProjectDocument): PoolLinkUse[] {
  const processes = processesById(document);
  const read = resourceReader();
  /** Per process, asked for only when a link names it: the pools some scenario of it has. */
  const cache = new Map<string, ReadonlySet<string>>();
  const poolsOf = ({ scenarios }: ProcessDocument): Set<string> => {
    const found = new Set<string>();
    // A pool a file does not set is as it was in its parent, so only the keys set are looked at.
    walkResources(scenarios, (_path, pools, set) => {
      for (const pool of set) if (!found.has(pool) && read(pools!.get(pool)) !== undefined) found.add(pool);
    });
    return found;
  };
  const resolved = ({ process, pool }: PoolLink): boolean => {
    const target = processes.get(process);
    if (target === undefined) return false;
    let pools = cache.get(process);
    if (pools === undefined) cache.set(process, (pools = poolsOf(target)));
    return pools.has(pool);
  };
  return (document.catalog ?? []).flatMap((object) =>
    poolLinksOf(object).map((link) => ({ role: object.id, process: link.process, pool: link.pool, resolved: resolved(link) })),
  );
}

/**
 * For each link of the role, the pool as each scenario of its process resolves it (RM-03 § 11).
 * Read-only. A link whose scenarios would take the answer past its bound is `truncated`.
 */
export function rolePools(document: ProjectDocument, roleId: string): RolePool[] {
  const role = (document.catalog ?? []).find((o) => o.type === 'role' && o.id === roleId);
  if (role === undefined) return [];
  const processes = processesById(document);
  const read = resourceReader();
  let total = ROLE_ENTRIES;
  const plans = new Map<string, { names: string[]; left: number; wanted: Set<string>; found: Map<string, Map<string, PoolResource>> }>();
  const links = poolLinksOf(role).map(({ process, pool }) => {
    let plan = plans.get(process);
    if (plan === undefined) {
      const names = Object.keys(processes.get(process)?.scenarios ?? {}).sort();
      plans.set(process, (plan = { names, left: VIEW_ENTRIES, wanted: new Set(), found: new Map() }));
    }
    const fits = plan.names.length <= Math.min(plan.left, total);
    if (fits) {
      plan.left -= plan.names.length;
      total -= plan.names.length;
      plan.wanted.add(pool);
    }
    return { process, pool, plan, fits };
  });
  for (const [process, { wanted, found }] of plans) {
    if (wanted.size === 0) continue;
    walkResources(processes.get(process)?.scenarios ?? {}, (path, pools) => {
      for (const pool of wanted) {
        const resource = read(pools?.get(pool));
        if (resource === undefined) continue;
        let byPath = found.get(pool);
        if (byPath === undefined) found.set(pool, (byPath = new Map()));
        byPath.set(path, resource);
      }
    });
  }
  return links.map(({ process, pool, plan, fits }) => {
    if (!fits) return { process, pool, scenarios: [], truncated: true };
    const byPath = plan.found.get(pool);
    return {
      process,
      pool,
      scenarios: plan.names.map((scenario) => {
        const resource = byPath?.get(resolveScenarioPath('', scenario));
        return { scenario, ...(resource === undefined ? {} : { resource }) };
      }),
    };
  });
}

/**
 * The resource pools of each resolved scenario of a process, by file name: what a link can name.
 * A scenario whose pools would take the answer past its bound is `truncated`.
 */
export function processResourcePools(document: ProjectDocument, processId: string): ScenarioPools[] {
  const target = processesById(document).get(processId);
  if (target === undefined) return [];
  const names = Object.keys(target.scenarios).sort();
  const sizes = new Map<string, number>();
  walkResources(target.scenarios, (path, pools) => sizes.set(path, pools?.size ?? 0));
  let left = VIEW_ENTRIES;
  const cut = new Set<string>();
  const wanted = new Set<string>();
  for (const name of names) {
    const path = resolveScenarioPath('', name);
    const size = sizes.get(path) ?? 0;
    if (size > left) cut.add(name);
    else {
      left -= size;
      wanted.add(path);
    }
  }
  const read = resourceReader();
  const listed = new Map<string, ScenarioPools['pools']>();
  walkResources(target.scenarios, (path, pools) => {
    if (!wanted.has(path)) return;
    listed.set(
      path,
      [...(pools ?? [])].flatMap(([pool, entry]) => {
        const resource = read(entry);
        if (resource === undefined) return [];
        return [{ pool, ...(resource.name === undefined ? {} : { name: resource.name }) }];
      }),
    );
  });
  return names.map((scenario) =>
    cut.has(scenario) ? { scenario, pools: [], truncated: true } : { scenario, pools: listed.get(resolveScenarioPath('', scenario)) ?? [] },
  );
}

/**
 * The document without the links that name the process `processId` (RM-03 § 7), and the
 * `<type>/<id>` keys of the roles changed, each one revision up; a list left empty is removed.
 * Entries naming the process go even from a malformed list, so that none is left behind; a value
 * that is not a list is kept. The input itself when no role links it.
 */
export function withoutPoolLinksTo(document: ProjectDocument, processId: string): { readonly document: ProjectDocument; readonly updated: readonly string[] } {
  const updated: string[] = [];
  const catalog = (document.catalog ?? []).map((object) => {
    const value = object.type === 'role' && Object.hasOwn(object, 'poolLinks') ? object.poolLinks : undefined;
    if (!Array.isArray(value)) return object;
    const kept = value.filter((entry) => !(isObject(entry) && entry.process === processId));
    if (kept.length === value.length) return object;
    const next: Record<string, unknown> = { ...object, revision: object.revision + 1, poolLinks: kept };
    if (kept.length === 0) delete next.poolLinks;
    updated.push(`${object.type}/${object.id}`);
    return canonicalCatalogObject(next as CatalogObject);
  });
  return updated.length === 0 ? { document, updated } : { document: withCatalog(document, catalog), updated };
}
