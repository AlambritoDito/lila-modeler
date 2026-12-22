/**
 * The RACI view of a repository (#731, RM-01 § 4): every process's matrix, the roles with their
 * catalog names and units, an optional filter by unit, the units tree, and the CSV/XLSX exports.
 *
 * Derived, never stored: each matrix is `raciMatrix` over `lila:responsibility` as the models carry
 * it, built from the inputs `lilaRaciMatrix` (`project-fs/agent-tools.ts`) uses, so the two cannot
 * disagree on one process. Pure: no `node:*`, no clock.
 */
import { AnnotationContentLossError, describeContentLoss, readAnnotations } from '../bpmn/annotate.js';
import { parseBpmn } from '../bpmn/parse.js';
import { toCsv } from '../csv.js';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { raciMatrix, type RaciMatrix, type RaciRow } from '../process-document.js';
import { workbook, type CellValue } from '../xlsx.js';
import type { CatalogObject } from './catalog.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';

/** One unit of `unitTree` with the units whose `parentRef` is its id. */
export interface UnitNode {
  readonly unit: CatalogObject;
  readonly children: readonly UnitNode[];
  /** `true` on the unit a `parentRef` cycle is shown broken at: it is listed as a root. */
  readonly cycle?: true;
}

const unitsOf = (catalog: readonly CatalogObject[]): CatalogObject[] =>
  catalog
    .filter((o) => o.type === 'unit')
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * The units of `catalog` as a tree, roots and children by name and then id. A unit whose
 * `parentRef` is missing or names no unit is a root. A `parentRef` cycle (RM-01 § 2.2; refused on
 * write since #746, but an older file may hold one) is shown broken at the unit the walk up comes back to: that unit is a root
 * flagged `cycle: true`. Every unit appears exactly once.
 */
export function unitTree(catalog: readonly CatalogObject[]): UnitNode[] {
  const units = unitsOf(catalog);
  const byId = new Map(units.map((u) => [u.id, u]));
  const parentOf = (unit: CatalogObject): CatalogObject | undefined =>
    typeof unit.parentRef === 'string' ? byId.get(unit.parentRef) : undefined;
  // By `parentRef` once, and a stack instead of recursion: a catalog may hold as many units as an
  // archive has entries, all siblings or one chain.
  const childrenOf = new Map<unknown, CatalogObject[]>();
  for (const unit of units) {
    const siblings = childrenOf.get(unit.parentRef);
    if (siblings === undefined) childrenOf.set(unit.parentRef, [unit]);
    else siblings.push(unit);
  }
  const placed = new Set<string>();
  const node = (root: CatalogObject, cycle: boolean): UnitNode => {
    const stack: { pending: readonly CatalogObject[]; next: number; into: UnitNode[] }[] = [];
    const enter = (unit: CatalogObject, flag: boolean): UnitNode => {
      placed.add(unit.id);
      // Which children it takes is settled on entry, before any of them is walked.
      const pending = (childrenOf.get(unit.id) ?? []).filter((u) => !placed.has(u.id));
      const children: UnitNode[] = [];
      stack.push({ pending, next: 0, into: children });
      return { unit, children, ...(flag ? { cycle: true as const } : {}) };
    };
    const tree = enter(root, cycle);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const child = frame.pending[frame.next++];
      if (child === undefined) stack.pop();
      else frame.into.push(enter(child, false));
    }
    return tree;
  };
  const roots = units.filter((u) => parentOf(u) === undefined).map((u) => node(u, false));
  // What is left hangs from a cycle: walk up from it until a unit repeats, and break there.
  for (const unit of units) {
    if (placed.has(unit.id)) continue;
    const walked = new Set<string>();
    let at = unit;
    while (!walked.has(at.id)) {
      walked.add(at.id);
      at = parentOf(at)!;
    }
    roots.push(node(at, true));
  }
  return roots;
}

/** The id `unitId` and the ids of every unit under it, nearest first. Terminates on a cycle. */
export function unitsUnder(catalog: readonly CatalogObject[], unitId: string): string[] {
  const under = [unitId];
  for (const id of under) {
    for (const o of catalog) {
      if (o.type === 'unit' && o.parentRef === id && !under.includes(o.id)) under.push(o.id);
    }
  }
  return under;
}

/** A role of the view. `name` absent: the id is not a role of the catalog. */
export interface RaciViewRole {
  readonly id: string;
  readonly name?: string;
  /** The role's `unitRef`; `name` absent when it names no unit of the catalog. */
  readonly unit?: { readonly id: string; readonly name?: string };
}

export interface RaciViewProcess {
  readonly slug: string;
  readonly id?: string;
  readonly name: string;
  readonly matrix: RaciMatrix;
}

export interface RaciView {
  /** The processes whose model could be read, in repository order. */
  readonly processes: readonly RaciViewProcess[];
  /** The union of the matrices' roles, in order of first appearance across `processes`. */
  readonly roles: readonly RaciViewRole[];
  /** The processes whose model could not be read, with why. */
  readonly unreadable: readonly { readonly slug: string; readonly id?: string; readonly name: string; readonly message: string }[];
}

export interface RaciViewOptions {
  /** Slugs of the processes to include; all of them by default. */
  readonly processes?: readonly string[] | undefined;
  /** A unit id: keeps the roles of that unit and of the units under it, and the rows they still fill. */
  readonly unit?: string | undefined;
  /** Language of the matrices' fallback texts and of the `unreadable` messages. */
  readonly locale?: Locale | undefined;
}

/** `matrix` with only the roles `keep` accepts; a row left without a cell is dropped. */
function filterMatrix(matrix: RaciMatrix, keep: (role: string) => boolean): RaciMatrix {
  const rows = matrix.rows.flatMap((row): RaciRow[] => {
    const responsibilities = row.responsibilities.filter((r) => keep(r.roleRef));
    if (responsibilities.length === 0) return [];
    return [{ ...row, responsibilities, cells: Object.fromEntries(Object.entries(row.cells).filter(([role]) => keep(role))) }];
  });
  return { roles: matrix.roles.filter(keep), rows };
}

/** The RACI view of `document`: see `RaciView` and `RaciViewOptions`. Never throws for one bad model. */
export async function raciView(document: ProjectDocument, options: RaciViewOptions = {}): Promise<RaciView> {
  const locale = options.locale ?? 'en';
  const catalog = document.catalog ?? [];
  const find = (type: string, id: unknown): CatalogObject | undefined => catalog.find((o) => o.type === type && o.id === id);
  const units = options.unit === undefined ? undefined : unitsUnder(catalog, options.unit);
  const keep = (role: string): boolean => {
    const unit = find('role', role)?.unitRef;
    return units === undefined || (typeof unit === 'string' && units.includes(unit));
  };

  const processes: RaciViewProcess[] = [];
  const unreadable: RaciView['unreadable'][number][] = [];
  const roleIds: string[] = [];
  for (const process of processesOf(document)) {
    if (options.processes !== undefined && !options.processes.includes(process.slug)) continue;
    const head = { slug: process.slug, ...(process.id !== undefined ? { id: process.id } : {}), name: process.name };
    try {
      const xml = process.model.xml;
      const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {
        scenarios: Object.values(process.scenarios),
      });
      const annotations = await readAnnotations(xml);
      const matrix = filterMatrix(
        raciMatrix({ ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: '', date: '', locale }),
        keep,
      );
      processes.push({ ...head, matrix });
      for (const role of matrix.roles) if (!roleIds.includes(role)) roleIds.push(role);
    } catch (error) {
      const message =
        error instanceof AnnotationContentLossError
          ? agentToolMessages(locale).contentLoss(describeContentLoss(error.issues, messages(locale).cli))
          : error instanceof Error ? error.message : String(error);
      unreadable.push({ ...head, message });
    }
  }

  const roles = roleIds.map((id): RaciViewRole => {
    const role = find('role', id);
    if (role === undefined) return { id };
    if (typeof role.unitRef !== 'string') return { id, name: role.name };
    const unit = find('unit', role.unitRef);
    return { id, name: role.name, unit: { id: role.unitRef, ...(unit !== undefined ? { name: unit.name } : {}) } };
  });
  return { processes, roles, unreadable };
}

/** The rows of one process where a role has a cell. */
export interface RoleAssignments {
  readonly slug: string;
  readonly id?: string;
  readonly name: string;
  /** `letters` is the role's cell on that row: `R`, or `A, C`. */
  readonly rows: readonly { readonly id: string; readonly name: string; readonly lane?: string; readonly letters: string }[];
}

/** The column of `roleId` in `view`: per process, the rows where it has a cell. Processes without one are left out. */
export function roleAssignments(view: RaciView, roleId: string): RoleAssignments[] {
  return view.processes.flatMap((process): RoleAssignments[] => {
    const rows = process.matrix.rows
      .filter((row) => Object.hasOwn(row.cells, roleId))
      .map((row) => ({ id: row.id, name: row.name, ...(row.lane !== undefined ? { lane: row.lane } : {}), letters: row.cells[roleId]! }));
    if (rows.length === 0) return [];
    const { matrix: _matrix, ...head } = process;
    return [{ ...head, rows }];
  });
}

/** Header and rows of the matrix sheet: process, id, name, lane, then one column per role, `Name (id)`. */
function table(view: RaciView, locale: Locale): { headers: string[]; rows: string[][] } {
  const T = agentToolMessages(locale);
  return {
    headers: [
      T.raciViewProcess(), T.raciViewId(), T.raciViewName(), T.raciLane(),
      ...view.roles.map((role) => (role.name === undefined ? role.id : `${role.name} (${role.id})`)),
    ],
    rows: view.processes.flatMap((process) =>
      process.matrix.rows.map((row) => [
        `${process.name} (${process.slug})`, row.id, row.name, row.lane ?? '',
        ...view.roles.map((role) => (Object.hasOwn(row.cells, role.id) ? row.cells[role.id]! : '')),
      ]),
    ),
  };
}

/** The view as RFC 4180 CSV: one row per element of every process. */
export function raciViewCsv(view: RaciView, locale: Locale = 'en'): string {
  const { headers, rows } = table(view, locale);
  return toCsv(headers, rows);
}

/** The view as a workbook: the sheet of `raciViewCsv`, then `Roles` (id, name, unit, unit id, in catalog). */
export function raciViewWorkbook(view: RaciView, locale: Locale = 'en'): Uint8Array {
  const T = agentToolMessages(locale);
  return workbook([
    { name: 'RACI', ...table(view, locale) },
    {
      name: T.raciViewRoles(),
      headers: [T.raciViewId(), T.raciViewName(), T.raciViewUnit(), T.raciViewUnitId(), T.raciViewInCatalog()],
      rows: view.roles.map((role): CellValue[] => [
        role.id, role.name ?? '', role.unit?.name ?? '', role.unit?.id ?? '', role.name === undefined ? T.raciViewNo() : T.raciViewYes(),
      ]),
    },
  ]);
}
