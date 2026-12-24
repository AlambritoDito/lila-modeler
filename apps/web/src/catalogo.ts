/**
 * The catalog panel's logic (#674, RM-01 § 2.3, § 2.4, § 3.4, § 4): how the objects are grouped and
 * searched, when a new name repeats one, and the usage index the panel counts and lists from. Pure:
 * no React, no bpmn-js, so `catalogo.test.ts` covers it without a canvas.
 *
 * The index is the engine's (#672): every process is read by `usageIndex`, one at a time, so a
 * process whose BPMN did not change is not read again (§ 4: «editing a process re-scans that process
 * only»), and resolving the references against the catalog is a synchronous step, so an edited
 * object needs no scan at all. `catalogo.test.ts` holds the result equal to `usageIndex` of the
 * whole document.
 */
import {
  catalogKey,
  objectUses,
  unitTree,
  isUnknownTyped,
  usageIndex,
  type CatalogObject,
  type CatalogUse,
  type ProcessUse,
  type UnitNode,
  type UnresolvedReference,
  orgChart,
  poolLinksOf,
  type OrgPosition,
  type OrgUnitNode,
  processIds,
  externalUnits,
} from '@lila-modeler/engine/project';

/** Accents and case ignored, as the pickers and ⌘K search. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/** The types the panel creates and edits, in the order it lists them. */
export const PANEL_TYPES = ['role', 'unit', 'system', 'document', 'position', 'person', 'control', 'risk-scale', 'risk', 'kpi', 'product', 'data-entity'] as const;
export type PanelType = (typeof PANEL_TYPES)[number];

export function isPanelType(type: string): type is PanelType {
  return (PANEL_TYPES as readonly string[]).includes(type);
}

/** `strings().externas`, as far as the mark needs it. */
interface MarkWords {
  readonly unidad: string;
  readonly unidadPor: (unidad: string) => string;
  readonly rolPor: (unidad: string) => string;
}

/** Per catalog array, which is replaced and never changed in place: the marks are asked row by row. */
const MARKS = new WeakMap<readonly CatalogObject[], {
  readonly from: ReadonlyMap<string, string>;
  readonly names: ReadonlyMap<string, string>;
  readonly roles: ReadonlyMap<string, unknown>;
}>();

/**
 * #1014 (RM-06 § 3.3): the words that mark the unit or the role `type`/`id` as outside the
 * organization; `undefined` for an internal one and for every other type (§ 3.2: a role is external
 * when its unit is). `catalog` is the whole one: `externalUnits` walks it once per array.
 */
export function externalText(T: MarkWords, catalog: readonly CatalogObject[], type: string, id: string): string | undefined {
  if (type !== 'unit' && type !== 'role') return undefined;
  let marks = MARKS.get(catalog);
  if (marks === undefined) {
    MARKS.set(catalog, (marks = {
      from: externalUnits(catalog),
      names: new Map(catalog.flatMap((o) => (o.type === 'unit' ? [[o.id, o.name] as const] : []))),
      roles: new Map(catalog.flatMap((o) => (o.type === 'role' ? [[o.id, o.unitRef] as const] : []))),
    }));
  }
  const unit = type === 'unit' ? id : marks.roles.get(id);
  const from = typeof unit === 'string' ? marks.from.get(unit) : undefined;
  if (from === undefined) return undefined;
  const name = marks.names.get(from)!;
  if (type === 'role') return T.rolPor(name);
  return from === id ? T.unidad : T.unidadPor(name);
}

/** The objects of one type, as the panel lists them. */
export interface CatalogGroup {
  readonly type: string;
  /** A type the panel does not edit (`PANEL_TYPES`): listed, never edited (RM-01 § 2.4). */
  readonly readOnly: boolean;
  /** By name and then id. */
  readonly objects: readonly CatalogObject[];
}

/**
 * `catalog` by type: `PANEL_TYPES` first, in their order, then the others by token.
 * `query` keeps the objects whose name or id contains it (accents and case ignored). Without a
 * query a known type with no objects is still listed, empty; with one, only the groups that match.
 */
export function groupCatalog(catalog: readonly CatalogObject[], query = ''): CatalogGroup[] {
  const needle = fold(query);
  const unknown = [...new Set(catalog.map((o) => o.type).filter((t) => !isPanelType(t)))].sort();
  return [...PANEL_TYPES, ...unknown]
    .map((type): CatalogGroup => ({
      type,
      readOnly: !isPanelType(type),
      objects: catalog
        .filter((o) => o.type === type && (needle === '' || fold(o.name).includes(needle) || o.id.includes(needle)))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    }))
    .filter((group) => needle === '' ? !group.readOnly || group.objects.length > 0 : group.objects.length > 0);
}

/**
 * Whether `name` repeats the name of another object of `type` (RM-01 § 2.3: names are not unique;
 * the UI warns, nothing more). `exceptId` is the object being renamed.
 */
export function repeatsName(catalog: readonly CatalogObject[], type: string, name: string, exceptId?: string): boolean {
  const folded = fold(name);
  return folded !== '' && catalog.some((o) => o.type === type && o.id !== exceptId && fold(o.name) === folded);
}

/** #1050: `repeatsName` for many names at once: the same folding, one pass over the catalog. */
export function nameTaken(catalog: readonly CatalogObject[]): (type: string, name: string) => string | undefined {
  const taken = new Set(catalog.map((o) => `${o.type}/${fold(o.name)}`));
  // The key, so that a caller can say each name once.
  return (type, name) => {
    const key = `${type}/${fold(name)}`;
    return fold(name) !== '' && taken.has(key) ? key : undefined;
  };
}

/**
 * The ids of the units under `id`: every unit whose `parentRef` chain reaches it. None of them may
 * become its parent, or the hierarchy would close into a cycle (RM-01 § 2.2).
 */
export function unitDescendants(catalog: readonly CatalogObject[], id: string): Set<string> {
  const under = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const o of catalog) {
      if (o.type !== 'unit' || o.id === id || under.has(o.id)) continue;
      if (o.parentRef === id || (typeof o.parentRef === 'string' && under.has(o.parentRef))) { under.add(o.id); grew = true; }
    }
  }
  return under;
}

/** One unit as the units tree lists it (#736): depth first, each child under its parent. */
export interface UnitRow {
  readonly unit: CatalogObject;
  /** 1 for a root. */
  readonly level: number;
  /** The roles whose `unitRef` is this unit (its own, not its descendants'). */
  readonly roles: number;
  /**
   * Set on the unit a `parentRef` cycle from a hand-edited file is shown broken at (RM-01 § 2.2):
   * the unit its own `parentRef` names, listed under it. Nothing is rewritten.
   */
  readonly cycleWith?: CatalogObject;
}

/** The units of `catalog` as rows of the engine's `unitTree`: every unit once, a cycle broken. */
export function unitRows(catalog: readonly CatalogObject[]): UnitRow[] {
  const units = new Map(catalog.filter((o) => o.type === 'unit').map((u) => [u.id, u]));
  const roles = new Map<string, number>();
  for (const o of catalog) {
    if (o.type === 'role' && typeof o.unitRef === 'string') roles.set(o.unitRef, (roles.get(o.unitRef) ?? 0) + 1);
  }
  const rows: UnitRow[] = [];
  const walk = (node: UnitNode, level: number): void => {
    const cycleWith = node.cycle === true && typeof node.unit.parentRef === 'string' ? units.get(node.unit.parentRef) : undefined;
    rows.push({ unit: node.unit, level, roles: roles.get(node.unit.id) ?? 0, ...(cycleWith !== undefined ? { cycleWith } : {}) });
    for (const child of node.children) walk(child, level + 1);
  };
  for (const root of unitTree(catalog)) walk(root, 1);
  return rows;
}

/** One row of the organization chart (#790). `level` is its `aria-level`, 1 for a root. */
export type OrgRow =
  | { readonly kind: 'unit'; readonly object: CatalogObject; readonly level: number; readonly cycle: boolean; readonly cycleWith?: CatalogObject }
  | {
    readonly kind: 'position'; readonly object: CatalogObject; readonly level: number; readonly head: boolean;
    readonly roles: readonly CatalogObject[]; readonly unresolvedRoles: readonly string[];
    /** The names of the first positions it reports to, joined (`''` for none), and how many are left out. */
    readonly reportsTo: string;
    readonly moreReportsTo: number;
  }
  | { readonly kind: 'person'; readonly object: CatalogObject; readonly level: number };

/**
 * Head positions named in one «Reports to»: every position under a unit lists all its heads, so
 * without a bound H heads and P positions would draw H × P names.
 */
export const REPORTS_TO_SHOWN = 20;

/**
 * The engine's `orgChart` flattened (#790): each unit, then its positions one level deeper, each
 * followed by its persons one level deeper, then its child units. No recursion: a `parentRef` chain
 * may be thousands of units deep.
 */
export function orgRows(chart: ReturnType<typeof orgChart>): { tree: OrgRow[]; unplacedPositions: OrgRow[]; unplacedPersons: OrgRow[] } {
  const units = new Map<string, CatalogObject>();
  const names = new Map<string, string>();
  const nodes: { node: OrgUnitNode; level: number }[] = [];
  const pending = chart.units.map((node) => ({ node, level: 1 })).reverse();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    nodes.push(next);
    units.set(next.node.unit.id, next.node.unit);
    for (const p of next.node.positions) names.set(p.position.id, p.position.name);
    for (let i = next.node.children.length - 1; i >= 0; i -= 1) pending.push({ node: next.node.children[i]!, level: next.level + 1 });
  }

  // Positions of one unit share their `reportsTo` array (read-only): each is named once.
  const joined = new Map<readonly string[], string>();
  const reportsTo = (ids: readonly string[]): string => {
    let text = joined.get(ids);
    if (text === undefined) joined.set(ids, text = ids.slice(0, REPORTS_TO_SHOWN).map((id) => names.get(id) ?? id).join(', '));
    return text;
  };
  const place = (rows: OrgRow[], p: OrgPosition, level: number): void => {
    rows.push({
      kind: 'position', object: p.position, level, head: p.head,
      roles: p.roles, unresolvedRoles: p.unresolvedRoles,
      reportsTo: reportsTo(p.reportsTo), moreReportsTo: Math.max(0, p.reportsTo.length - REPORTS_TO_SHOWN),
    });
    for (const person of p.persons) rows.push({ kind: 'person', object: person, level: level + 1 });
  };

  const tree: OrgRow[] = [];
  for (const { node, level } of nodes) {
    const cycle = node.cycle === true;
    const cycleWith = cycle && typeof node.unit.parentRef === 'string' ? units.get(node.unit.parentRef) : undefined;
    tree.push({ kind: 'unit', object: node.unit, level, cycle, ...(cycleWith !== undefined ? { cycleWith } : {}) });
    for (const p of node.positions) place(tree, p, level + 1);
  }
  const unplacedPositions: OrgRow[] = [];
  for (const p of chart.unplacedPositions) place(unplacedPositions, p, 1);
  return { tree, unplacedPositions, unplacedPersons: chart.unplacedPersons.map((object) => ({ kind: 'person', object, level: 1 })) };
}

/**
 * #792: by pool key, the names of the roles linked to that resource pool of the process
 * `processId`, in catalog order. One pass over the catalog: for the Resources step and Results.
 */
export function rolesByPool(catalog: readonly CatalogObject[], processId: string | undefined): Map<string, string[]> {
  const byPool = new Map<string, string[]>();
  for (const object of catalog) {
    for (const { process, pool } of poolLinksOf(object)) {
      if (process !== processId) continue;
      const names = byPool.get(pool);
      if (names === undefined) byPool.set(pool, [object.name]);
      else names.push(object.name);
    }
  }
  return byPool;
}

/** A process as the index reads it: its slug, its process id when it has one, and its BPMN. */
export interface ProcessSource {
  readonly slug: string;
  readonly id?: string | undefined;
  readonly xml: string;
}

/** Every catalog reference of one process, in document order, each with the type and id it points at. */
export interface ProcessScan {
  readonly slug: string;
  /** The ids of the `bpmn:process` elements of the model. */
  readonly processes: readonly string[];
  readonly references: readonly (ProcessUse & { readonly type: string; readonly id: string })[];
}

/** What `scanProcesses` remembers between calls: the BPMN each slug was last read from, and what it held or why it could not be read. */
export type ScanCache = Map<string, { readonly source: ProcessSource; readonly scan?: ProcessScan; readonly error?: unknown }>;

/**
 * The references of each of `processes`, in their order. A process whose BPMN (and ids) are the
 * ones `cache` last saw is not read again; the others are, through the engine's `usageIndex` with
 * an empty catalog, which lists every reference as it is written. Slugs no longer listed are
 * forgotten. Throws what `usageIndex` throws when a model cannot be read without losing content;
 * with `unreadable` (#1167, RM-07 § 4.4: maps), such a process is listed there and the rest are read.
 * `pause` is awaited after a process that was read, for a caller with a page to keep drawing.
 */
export async function scanProcesses(processes: readonly ProcessSource[], cache: ScanCache, unreadable?: ProcessSource[], pause?: () => void | Promise<void>): Promise<ProcessScan[]> {
  const scans: ProcessScan[] = [];
  for (const source of processes) {
    const known = cache.get(source.slug);
    let read = known !== undefined && known.source.xml === source.xml && known.source.id === source.id ? known : undefined;
    if (read === undefined) {
      try {
        const index = await usageIndex({
          version: 1, id: 'scan', name: source.slug,
          model: { id: source.slug, name: 'model.bpmn', xml: source.xml, revision: 0 },
          scenarios: {}, scenarioRevisions: {}, runs: [],
          process: { slug: source.slug, name: source.slug, ...(source.id !== undefined ? { id: source.id } : {}) },
        });
        read = { source, scan: { slug: source.slug, processes: processIds(source.xml), references: index.unresolved.filter((r): r is ProcessUse & { type: string; id: string } => 'element' in r) } };
      } catch (error) {
        read = { source, error };
      }
      cache.set(source.slug, read);
      await pause?.();
    }
    if (read.scan !== undefined) scans.push(read.scan);
    else if (unreadable === undefined) throw read.error;
    else unreadable.push(source);
  }
  const listed = new Set(processes.map((p) => p.slug));
  for (const slug of [...cache.keys()]) if (!listed.has(slug)) cache.delete(slug);
  return scans;
}

/** The uses and the unresolved references of a repository: `UsageIndex` without the duplicate process ids. */
export interface CatalogIndex {
  /** By `<type>/<id>`, one key per object: process uses in process and document order, then uses in other objects. */
  readonly uses: Readonly<Record<string, readonly CatalogUse[]>>;
  readonly unresolved: readonly UnresolvedReference[];
  /** By slug, the BPMN process ids of that model: a use of one is a use by the process (RM-03 § 5.2). */
  readonly procesos: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * The index of `catalog` over `scans`, as the engine's `usageIndex` builds it (RM-01 § 4): a
 * reference counts for the object of the type it expects with that id, and is unresolved otherwise;
 * then the engine's `objectUses`: the reference fields of the objects, in catalog order.
 */
export function buildIndex(catalog: readonly CatalogObject[], scans: readonly ProcessScan[]): CatalogIndex {
  const uses: Record<string, CatalogUse[]> = Object.create(null) as Record<string, CatalogUse[]>;
  for (const object of catalog) uses[catalogKey(object)] = [];
  const unresolved: UnresolvedReference[] = [];
  const add = (type: string, id: string, use: CatalogUse): void => {
    const key = catalogKey({ type, id });
    if (Object.hasOwn(uses, key)) uses[key]!.push(use);
    else unresolved.push({ ...use, type, id });
  };
  for (const scan of scans) {
    for (const { type, id, ...use } of scan.references) {
      if (isUnknownTyped(use.relation)) unresolved.push({ ...use, type, id });
      else add(type, id, use);
    }
  }
  const objects = objectUses(catalog);
  for (const [key, list] of Object.entries(objects.uses)) for (const use of list) uses[key]!.push(use);
  for (const reference of objects.unresolved) unresolved.push(reference);
  return { uses, unresolved, procesos: new Map(scans.map((scan) => [scan.slug, new Set(scan.processes)])) };
}

/**
 * The index as the panel holds it: `'pending'` until the first build finishes (RM-01 § 4: counts
 * show as pending, never as zero), `'unavailable'` when a model could not be read.
 */
export type CatalogIndexState = CatalogIndex | 'pending' | 'unavailable';

/** The uses of `object`, or the reason there is no answer yet. Never `[]` for an index that is not built. */
export function usesOf(index: CatalogIndexState, object: Pick<CatalogObject, 'type' | 'id'>): readonly CatalogUse[] | 'pending' | 'unavailable' {
  if (typeof index === 'string') return index;
  return index.uses[catalogKey(object)] ?? 'pending';
}

/** Whether `use` is in a process (it can be opened on the canvas) rather than in another object. */
export function isProcessUse(use: CatalogUse): use is ProcessUse {
  return 'element' in use;
}
