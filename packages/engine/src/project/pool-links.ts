/**
 * The role ↔ scenario resource pool link (#96, RM-03 § 7): `role.poolLinks`, stored on the catalog
 * side so that no scenario, revision or run is touched by it. Reading, the derived views of RM-03
 * § 11 and the cleanup of a deleted process. Pure; nothing here creates or sizes a resource pool.
 */
import { resolveExtends, resolveScenarioPath, ResourceSchema } from '../scenario.js';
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
}

export interface ScenarioPools {
  readonly scenario: string;
  readonly pools: readonly { readonly pool: string; readonly name?: string }[];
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
 * The most record members all the resolved scenarios of one call may hold. A chain of thousands of
 * scenarios that each add a pool grows quadratically; past this, the rest count as not resolved.
 */
const RESOLVE_BUDGET = 500_000;

type Scenarios = readonly (readonly [string, ReadonlyMap<string, unknown>])[];

/**
 * A function that gives, for a process, each of its scenarios by file name with the raw `resources`
 * it has once `extends` is resolved; none for one that cannot be resolved. A parent is resolved
 * once and reused, so a chain costs one merge per scenario.
 */
function resolver(): (process: ProcessDocument) => Scenarios {
  let budget = RESOLVE_BUDGET;
  return ({ scenarios }) => {
    const done = new Map<string, Record<string, unknown> | null>();
    const own = (path: string): Record<string, unknown> => {
      if (!Object.hasOwn(scenarios, path)) throw new Error(path);
      return scenarios[path]!;
    };
    const parentOf = (path: string): string | null => {
      const parent = Object.hasOwn(scenarios, path) ? scenarios[path]!['extends'] : undefined;
      return typeof parent === 'string' ? resolveScenarioPath(path, parent) : null;
    };
    const resolve = (entry: string): void => {
      const chain: string[] = [];
      const seen = new Set<string>();
      let at: string | null = entry;
      while (at !== null && !done.has(at) && !seen.has(at)) {
        chain.push(at);
        seen.add(at);
        at = parentOf(at);
      }
      const cycle = at !== null && seen.has(at);
      for (const path of chain.reverse()) {
        const parent = parentOf(path);
        const base = parent === null ? undefined : done.get(parent);
        let resolved: Record<string, unknown> | null = null;
        if (!cycle && base !== null && budget > 0) {
          try {
            resolved = resolveExtends(path, (file) => (file === path ? own(file) : base!));
          } catch {
            // Missing file or not an object: it counts as not having any pool.
          }
        }
        if (resolved !== null) {
          for (const value of Object.values(resolved)) budget -= isObject(value) ? Object.keys(value).length : 1;
        }
        done.set(path, resolved);
      }
    };
    return Object.keys(scenarios)
      .sort()
      .map((name) => {
        if (!done.has(name)) resolve(name);
        const resources = done.get(name)?.['resources'];
        return [name, new Map(isObject(resources) ? Object.entries(resources) : [])] as const;
      });
  };
}

function resourceOf(raw: unknown): PoolResource | undefined {
  const parsed = ResourceSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const { name, type, capacity, costPerHour, fixedCost, calendar } = parsed.data;
  return {
    ...(name === undefined ? {} : { name }),
    type,
    capacity,
    costPerHour,
    fixedCost,
    ...(calendar === undefined ? {} : { calendar }),
  };
}

function processesById(document: ProjectDocument): Map<string, ProcessDocument> {
  return new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
}

/** Every link of every role, in catalog (array) order and then link order (RM-03 § 8.3). */
export function poolLinkUses(document: ProjectDocument): PoolLinkUse[] {
  const processes = processesById(document);
  const scenariosOf = resolver();
  /** Per process, asked for only when a link names it: the pools some scenario of it has. */
  const cache = new Map<string, ReadonlySet<string>>();
  const poolsOf = (process: ProcessDocument): Set<string> => {
    const found = new Set<string>();
    for (const [, pools] of scenariosOf(process)) {
      for (const [pool, raw] of pools) if (!found.has(pool) && resourceOf(raw) !== undefined) found.add(pool);
    }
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

/** For each link of the role, the pool as each scenario of its process resolves it (RM-03 § 11). Read-only. */
export function rolePools(document: ProjectDocument, roleId: string): RolePool[] {
  const role = (document.catalog ?? []).find((o) => o.type === 'role' && o.id === roleId);
  if (role === undefined) return [];
  const processes = processesById(document);
  const scenariosOf = resolver();
  const cache = new Map<string, Scenarios>();
  return poolLinksOf(role).map(({ process, pool }) => {
    const target = processes.get(process);
    let scenarios = cache.get(process);
    if (scenarios === undefined) cache.set(process, (scenarios = target === undefined ? [] : scenariosOf(target)));
    return {
      process,
      pool,
      scenarios: scenarios.map(([scenario, pools]) => {
        const resource = resourceOf(pools.get(pool));
        return { scenario, ...(resource === undefined ? {} : { resource }) };
      }),
    };
  });
}

/** The resource pools of each resolved scenario of a process, by file name: what a link can name. */
export function processResourcePools(document: ProjectDocument, processId: string): ScenarioPools[] {
  const target = processesById(document).get(processId);
  if (target === undefined) return [];
  return resolver()(target).map(([scenario, pools]) => ({
    scenario,
    pools: [...pools].flatMap(([pool, raw]) => {
      const resource = resourceOf(raw);
      if (resource === undefined) return [];
      return [{ pool, ...(resource.name === undefined ? {} : { name: resource.name }) }];
    }),
  }));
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
