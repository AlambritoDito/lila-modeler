/**
 * Catalog import from Excel or CSV (#822, RM-03 § 10–§ 12): the inverse of the catalog table of
 * `catalog-table.ts`. A planner reads sheets of that layout and says, without changing anything,
 * what each row would do and which rows it refuses; `applyCatalogBatch` performs the accepted rows
 * as one operation (one undoable change).
 *
 * - **Never matched by name.** A row is its `id`: empty creates an object with a generated id; an
 *   id the repository does not have is refused (`unknown-id`) unless the caller asks to create with
 *   given ids (RM-03 § 10).
 * - **An unmodified export is a no-op.** Each cell is parsed and compared with the parse of the cell
 *   the same format writes for the stored value; equal leaves the field untouched, and a row with
 *   no touched field writes nothing (bytes and revision kept, its `revision` cell not even checked).
 * - **References are checked at the end** of the batch, against the catalog it produces, so a row may
 *   reference an object another row creates (RM-03 § 8.2, § 11).
 *
 * Pure, no `node:*`. The plan is a plain value (it crosses to the app's preview, #825). A sheet is
 * untrusted input: ids, keys and names are looked up in `Map`s only, never on plain objects.
 */
import { csvText } from '../csv.js';
import { xmlSafe } from '../format.js';
import { readScenarioFile } from '../scenario-sheets.js';
import { type CellValue } from '../xlsx.js';
import { type ReadCell, type ReadSheet } from '../xlsx-read.js';
import { parseCatalogCell, type ParsedCatalogCell } from './catalog-cells.js';
import { hasMalformedDependsOn, hasMalformedExternal, isAdoptableId, type CatalogObject, type KnownCatalogType } from './catalog.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import {
  addedReferences,
  assessmentProblem,
  assertPoolLinkProcesses,
  CatalogError,
  changeOf,
  componentGraph,
  componentsOf,
  editedCatalogObject,
  freshIdAmong,
  newCatalogObject,
  referenceProblem,
  scaleInUseProblem,
  type CatalogChange,
  type CatalogFields,
  type CatalogProblem,
} from './catalog-ops.js';
import { CATALOG_TABLE_COLUMNS, CATALOG_TABLE_TYPES, isTableCatalogType, MAX_CELL, tableCell, tableOf, type TableColumn, type TableCatalogType } from './catalog-table.js';
import type { ProjectDocument } from './types.js';
import { withCatalog } from './upgrade.js';
import { components } from './map-index.js';
import { catalogKey } from './usage.js';

/** Why a row is refused (RM-03 § 10, § 12): all of them `LILA-CATALOG`, except `revision` (`LILA-REVISION`). */
export type CatalogImportReason = 'cell-type' | 'unknown-id' | 'no-reference' | 'duplicate-reference' | 'invalid' | 'read-only' | 'revision' | 'parent-cycle' | 'self-reference' | 'component-cycle';

/** A refused row: nothing of it is applied. `row` is the spreadsheet row (the header is row 1). */
export interface RefusedRow {
  readonly sheet: string;
  readonly row: number;
  /** The column key the refusal is about, when it is about one. */
  readonly column?: string;
  readonly reason: CatalogImportReason;
  /** In English (`component-cycle`: in the caller's language), the text of `CatalogError` where there is one; front ends may word `reason` themselves. */
  readonly message: string;
}

/**
 * What one row does. `changes` holds only the fields it touches (`null` removes one), in the shape
 * of `CatalogFields`; `fields` lists their names. A row that is `nothing` has neither.
 * `applyCatalogBatch` takes these rows (from a plan or built by a caller, such as a table paste).
 */
export interface PlannedRow {
  readonly sheet: string;
  readonly row: number;
  readonly type: KnownCatalogType;
  readonly action: 'create' | 'update' | 'nothing';
  /** The object's id; absent on a create whose id is generated when it is applied. */
  readonly id?: string;
  /** The revision the row was read at (RM-01 § 5.4): set on an `update`. */
  readonly baseRevision?: number;
  readonly fields: readonly string[];
  readonly changes: CatalogFields;
}

/** The rows `applyCatalogBatch` takes (RM-03 § 11). */
export type CatalogBatchRow = PlannedRow;

export interface CatalogImportPlan {
  /** Every row read, refused ones aside, in file order: `create`, `update` or `nothing`. */
  readonly rows: readonly PlannedRow[];
  readonly refused: readonly RefusedRow[];
  /** Columns whose key is not one of the sheet's type (or repeated): ignored. */
  readonly ignoredColumns: readonly { readonly sheet: string; readonly column: string }[];
  /** Sheets that are not a known type (`Notes`, `Summary`, `risk`), and hidden sheets: not read. */
  readonly ignoredSheets: readonly string[];
  /** Companion (`<field>.name`) and attachment cells that differ from what an export would write: ignored. */
  readonly companionEdits: readonly { readonly sheet: string; readonly row: number; readonly column: string }[];
  /** `true` when applying the plan takes a version 1 or 2 document to version 3 (RM-01 § 1.3). */
  readonly wouldUpgrade: boolean;
}

export interface CatalogImportOptions {
  /** RM-03 § 10 "create with given ids": a row whose adoptable id no object has creates it with that id. */
  readonly createWithIds?: boolean | undefined;
  /** The catalog type of a CSV (one table, no sheet name): required for `format: 'csv'`. */
  readonly type?: string | undefined;
  readonly format: 'xlsx' | 'csv';
  /** The language of a `component-cycle` message, whose two texts RM-08 § 7 fixes; the others are in English. */
  readonly locale?: Locale | undefined;
}

export interface CatalogBatchResult {
  /** The document after the batch; the input itself when nothing applied. */
  readonly document: ProjectDocument;
  /** One change for the whole batch: one undoable command. */
  readonly change: CatalogChange;
  /** How many rows changed an object. */
  readonly applied: number;
  readonly refused: readonly RefusedRow[];
}

export { parseCatalogCell, type ParseCatalogCellOptions, type ParsedCatalogCell } from './catalog-cells.js';

/* ------------------------------------------------------------------ *
 * Reading and cells
 * ------------------------------------------------------------------ */

/** The sheets of a catalog file: every tab of an `.xlsx`, or the one table of a `.csv` (`readScenarioFile`). */
export function readCatalogSheets(fileName: string, bytes: Uint8Array): ReadSheet[] {
  return readScenarioFile(fileName, bytes);
}

/** @internal The cell a reader gets back from `value` as `format` writes it: XLSX after `xmlSafe`, CSV after the `'` prefix. */
export function exportedCell(format: 'xlsx' | 'csv', value: CellValue): ReadCell {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return format === 'xlsx' ? value : value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return format === 'xlsx' && Number.isFinite(value) ? value : String(value);
  return format === 'xlsx' ? xmlSafe(value) : csvText(value);
}

/**
 * Equal parsed values, line ends aside: a spreadsheet program (and any XML parser) may turn `\r\n`
 * and `\r` into `\n`, so a text that differs from the stored one only there is unchanged.
 */
function same(a: unknown, b: unknown): boolean {
  // Lists of different lengths are told apart without a look at their entries (a hostile cell may hold millions).
  if (Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== (b as unknown[]).length)) return false;
  const lines = (value: unknown): unknown =>
    typeof value === 'string'
      ? value.replace(/\r\n?/g, '\n')
      : Array.isArray(value)
        ? value.map(lines)
        : typeof value === 'object' && value !== null
          ? Object.entries(value).map(([key, item]) => [key, lines(item)])
          : value;
  return JSON.stringify(lines(a)) === JSON.stringify(lines(b));
}

/** Every column of `type`'s sheet, in order (`catalog-table.ts`): the envelope, the type columns, `attributes`. */
function columnsOf(type: TableCatalogType): readonly TableColumn[] {
  return [
    { key: 'id', field: 'id', kind: 'text' },
    { key: 'name', field: 'name', kind: 'text' },
    { key: 'description', field: 'description', kind: 'text' },
    { key: 'revision', field: 'revision', kind: 'revision' },
    ...CATALOG_TABLE_COLUMNS[type],
    { key: 'attributes', field: 'attributes', kind: 'json' },
  ];
}

/** The ids of catalog files excluded at read (`document.problems`), which no new object may take. */
function excludedIds(document: ProjectDocument): Map<string, string> {
  const loaded = new Set((document.catalog ?? []).map((o) => `catalog/${o.type}/${o.id}.json`));
  const ids = new Map<string, string>();
  for (const problem of document.problems ?? []) {
    const match = /^catalog\/[^/]+\/([^/]+)\.json$/.exec(problem.file);
    if (match !== null && !loaded.has(problem.file) && !ids.has(match[1]!)) ids.set(match[1]!, problem.file);
  }
  return ids;
}

/* ------------------------------------------------------------------ *
 * The batch
 * ------------------------------------------------------------------ */

type Outcome = 'applied' | 'unchanged' | RefusedRow;

function refusalOf(row: PlannedRow, problem: CatalogProblem, message: string): RefusedRow {
  const at = (column: string | undefined): { column?: string } => (column === undefined ? {} : { column });
  switch (problem.reason) {
    case 'revision':
      return { sheet: row.sheet, row: row.row, column: 'revision', reason: 'revision', message };
    case 'read-only':
    case 'parent-cycle':
      return { sheet: row.sheet, row: row.row, ...at(problem.reason === 'parent-cycle' ? 'parentRef' : undefined), reason: problem.reason, message };
    case 'component-cycle':
      return { sheet: row.sheet, row: row.row, column: 'componentRefs', reason: 'component-cycle', message };
    case 'no-reference':
      return { sheet: row.sheet, row: row.row, column: problem.field, reason: 'no-reference', message };
    case 'duplicate-reference':
      return { sheet: row.sheet, row: row.row, column: problem.field, reason: 'duplicate-reference', message };
    case 'self-reference':
      return { sheet: row.sheet, row: row.row, column: 'dependsOnRefs', reason: 'self-reference', message };
    case 'scale-in-use': {
      const column = row.fields.find((f) => f === 'likelihoodLevels' || f === 'impactLevels');
      return { sheet: row.sheet, row: row.row, ...at(column), reason: 'invalid', message };
    }
    case 'no-object':
      return { sheet: row.sheet, row: row.row, column: 'id', reason: 'unknown-id', message };
    case 'unknown-field':
    case 'scale-range':
      return { sheet: row.sheet, row: row.row, column: problem.field, reason: 'invalid', message };
    case 'invalid': {
      // `catalogObjectProblem` names the field first: `"url" must be an http or https URL.`
      const field = /^"([A-Za-z]+)"/.exec(problem.detail)?.[1];
      // An incomplete assessment names the cell that is missing, which the row may not change.
      const named = field !== undefined && (row.fields.includes(field) || field === 'name' || (row.type === 'risk' && /^(scaleRef|(inherent|residual)(Likelihood|Impact))$/.test(field)));
      return { sheet: row.sheet, row: row.row, ...at(named ? field : undefined), reason: 'invalid', message };
    }
    default:
      return { sheet: row.sheet, row: row.row, reason: 'invalid', message };
  }
}

const LEVEL_FIELDS = ['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'] as const;

/** The steps `runBatch` may climb looking for new cycles after its first look (see `climb`). */
const CYCLE_CLIMB_BUDGET = 3_000_000;

/** The products and list entries `runBatch` may visit looking for new loops of components after its first look (see `closingLoops`). */
const LOOP_VISIT_BUDGET = 3_000_000;

/** The ids of the units that are on a `parentRef` cycle. Each unit is walked once. */
function unitsOnCycles(catalog: Iterable<CatalogObject>): Set<string> {
  const parents = new Map<string, string | undefined>();
  for (const o of catalog) if (o.type === 'unit') parents.set(o.id, typeof o['parentRef'] === 'string' ? o['parentRef'] : undefined);
  const looping = new Set<string>();
  const done = new Set<string>();
  for (const start of parents.keys()) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | undefined = start;
    while (at !== undefined && parents.has(at) && !done.has(at) && !onPath.has(at)) {
      path.push(at);
      onPath.add(at);
      at = parents.get(at);
    }
    if (at !== undefined && onPath.has(at)) for (const id of path.slice(path.indexOf(at))) looping.add(id);
    for (const id of path) done.add(id);
  }
  return looping;
}

/** The batch, with what happened to each row (`outcomes[i]` for `rows[i]`). */
function runBatch(document: ProjectDocument, rows: readonly PlannedRow[], locale: Locale = 'en'): { document: ProjectDocument; change: CatalogChange; outcomes: Outcome[] } {
  const catalog = document.catalog ?? [];
  const byKey = new Map(catalog.map((o) => [catalogKey(o), o]));
  const excluded = excludedIds(document);
  const taken = new Set([...catalog.map((o) => o.id), ...excluded.keys()]);
  const outcomes: Outcome[] = rows.map(() => 'unchanged');
  interface Staged {
    readonly index: number;
    readonly before?: CatalogObject;
    readonly after: CatalogObject;
    readonly added: readonly { readonly field: string; readonly type: string; readonly id: string }[];
  }
  let staged: Staged[] = [];
  const refuse = (index: number, reason: CatalogImportReason, message: string, column?: string): void => {
    const row = rows[index]!;
    outcomes[index] = { sheet: row.sheet, row: row.row, ...(column === undefined ? {} : { column }), reason, message };
  };

  // Creates first, then updates, each in row order.
  const order = [...rows.keys()].filter((i) => rows[i]!.action === 'create').concat([...rows.keys()].filter((i) => rows[i]!.action === 'update'));
  const updated = new Set<string>();
  for (const index of order) {
    const row = rows[index]!;
    try {
      if (row.action === 'create') {
        if (row.id !== undefined && (!isAdoptableId(row.id) || taken.has(row.id))) {
          const file = excluded.get(row.id);
          const why = !isAdoptableId(row.id) ? 'it is not a valid object id' : file !== undefined ? `${file} has it (not loaded: see the project's problems)` : 'another object has it';
          refuse(index, 'unknown-id', `no catalog object of type ${row.type} has the id "${row.id}", and it cannot be created with it: ${why}.`, 'id');
          continue;
        }
        const after = newCatalogObject(row.type, row.id ?? freshIdAmong(taken, row.type), row.changes);
        assertPoolLinkProcesses(document, after);
        taken.add(after.id);
        staged.push({ index, after, added: addedReferences(after) });
        continue;
      }
      const key = `${row.type}/${row.id ?? ''}`;
      const current = row.id === undefined ? undefined : byKey.get(key);
      if (current === undefined) {
        refuse(index, 'unknown-id', new CatalogError({ reason: 'no-object', id: row.id ?? '', type: row.type }).message, 'id');
        continue;
      }
      if (updated.has(key)) {
        refuse(index, 'invalid', `${key} is updated by another row of this import.`, 'id');
        continue;
      }
      if (row.baseRevision === undefined) {
        refuse(index, 'invalid', `the row changes ${key} but gives no revision.`, 'revision');
        continue;
      }
      const after = editedCatalogObject(current, row.baseRevision, row.changes);
      if (after === null) continue;
      assertPoolLinkProcesses(document, after, current);
      updated.add(key);
      staged.push({ index, before: current, after, added: addedReferences(after, current) });
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      outcomes[index] = refusalOf(row, error.problem, error.message);
    }
  }

  // References at the end, against the catalog the batch produces; refusing a row re-checks the
  // rows that point at it, round by round. `result` is kept up to date, never rebuilt: a chain of
  // rows that fall one after another costs one step each, not one pass over everything (#822).
  const result = new Map(byKey);
  for (const s of staged) result.set(catalogKey(s.after), s.after);
  /** The types holding each id, in catalog order: what `referenceProblem` reads for `found`. */
  const typesOf = new Map<string, string[]>();
  const listed = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [value]);
    else list.push(value);
  };
  for (const o of result.values()) listed(typesOf, o.id, o.type);
  /**
   * The checks of an assessment (RM-03 § 6.3) and of a scale that changes its number of levels
   * (§ 6.2), against the catalog the batch leaves. The rule, in order:
   *
   * 1. What is wrong whatever the scale is (half a pair, values without `scaleRef`) is refused.
   * 2. A scale keeps its levels only for a value **already stored** above the new number that no
   *    row of the batch can bring within it or move away. A new value above the new number is its
   *    own row's fault and never holds the scale.
   * 3. Every row is then judged against the scales as they end up.
   *
   * A scale is decided after the scales its holders move to; a refused one is never taken back, so
   * only scales of one batch that pass risks among themselves in a circle can be refused where
   * another order would not.
   * Each risk, row and scale is looked at a bounded number of times.
   */
  function checkAssessments(): void {
    const refuseRow = (s: Staged, problem: CatalogProblem): void => {
      outcomes[s.index] = refusalOf(rows[s.index]!, problem, new CatalogError(problem).message);
      drop([s]);
    };
    const rowOfRisk = new Map<string, Staged>();
    const rowsOnto = new Map<unknown, Staged[]>();
    for (const s of [...live]) {
      if (s.after.type !== 'risk') continue;
      const problem = assessmentProblem([], s.before, s.after);
      if (problem !== null) refuseRow(s, problem);
      else {
        rowOfRisk.set(s.after.id, s);
        listed(rowsOnto, s.after['scaleRef'], s);
      }
    }
    const grids = new Map<CatalogObject, readonly [number, number] | null>();
    /** Why the row cannot be written with the scales as they are now; `null` when it can. */
    const rowProblem = (s: Staged): CatalogProblem | null => {
      const scale = result.get(`risk-scale/${String(s.after['scaleRef'])}`);
      const problem = assessmentProblem(scale === undefined ? [] : [scale], s.before, s.after, grids);
      if (problem !== null || scale !== undefined) return problem;
      // As `assessRisk`: no level is given on a scale the repository does not have.
      const level = LEVEL_FIELDS.some((field) => s.after[field] !== undefined && s.after[field] !== s.before?.[field]);
      return level ? { reason: 'no-reference', field: 'scaleRef', type: 'risk-scale', id: String(s.after['scaleRef']) } : null;
    };

    const resized = new Map<unknown, Staged>();
    for (const s of live) if (s.before !== undefined && s.after.type === 'risk-scale') resized.set(s.after.id, s);
    /** By resized scale: its stored risks above a new number of levels, which may hold it. */
    const above = new Map<unknown, CatalogObject[]>();
    for (const o of catalog) {
      const scale = o.type === 'risk' ? resized.get(o['scaleRef']) : undefined;
      if (scale !== undefined && scaleInUseProblem([o], scale.before!, scale.after) !== null) listed(above, scale.after.id, o);
    }
    /** `true` when the stored risk `o` still has a value above `scale`'s new number of levels after the batch. */
    const holds = (scale: Staged, o: CatalogObject): boolean => {
      const row = rowOfRisk.get(o.id);
      return scaleInUseProblem([row === undefined || rowProblem(row) !== null ? o : row.after], scale.before!, scale.after) !== null;
    };

    // A scale comes after those its holders move to (a walk of its own, not recursion).
    const order: Staged[] = [];
    const seen = new Set<Staged>();
    const next = (scale: Staged): Staged[] =>
      (above.get(scale.after.id) ?? []).flatMap((o) => resized.get(rowOfRisk.get(o.id)?.after['scaleRef']) ?? []);
    for (const root of resized.values()) {
      if (seen.has(root)) continue;
      seen.add(root);
      const stack = [{ scale: root, to: next(root), at: 0 }];
      while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        const child = top.to[top.at++];
        if (child === undefined) order.push(stack.pop()!.scale);
        else if (!seen.has(child)) {
          seen.add(child);
          stack.push({ scale: child, to: next(child), at: 0 });
        }
      }
    }

    const refused: Staged[] = [];
    const refuseScale = (scale: Staged, holders: readonly CatalogObject[]): void => {
      refuseRow(scale, scaleInUseProblem(holders, scale.before!, scale.after)!);
      refused.push(scale);
    };
    for (const scale of order) {
      if (!live.has(scale)) continue;
      const holders = (above.get(scale.after.id) ?? []).filter((o) => holds(scale, o));
      if (holders.length > 0) refuseScale(scale, holders);
      // A scale that stays as it was may not take a row that used its new levels; the risk of that
      // row stays where it is stored, and may hold that scale in turn.
      for (let back = refused.pop(); back !== undefined; back = refused.pop()) {
        for (const row of rowsOnto.get(back.after.id) ?? []) {
          const from = row.before === undefined ? undefined : resized.get(row.before['scaleRef']);
          if (from === undefined || !live.has(from) || rowProblem(row) === null) continue;
          if (scaleInUseProblem([row.before!], from.before!, from.after) !== null) refuseScale(from, [row.before!]);
        }
      }
    }
    for (const s of rowOfRisk.values()) {
      const problem = rowProblem(s);
      if (problem !== null) refuseRow(s, problem);
    }
  }

  /** By `<type>/<id>`: the rows that add a reference to it, with that reference. */
  const dependents = new Map<string, [Staged, Staged['added'][number]][]>();
  for (const s of staged) for (const a of s.added) listed(dependents, catalogKey(a), [s, a]);
  const live = new Set(staged);
  /**
   * Takes the refused rows out of `result`; returns the rows that pointed at a create that left,
   * each with the reference it now lacks (never searched again: a long list is read once).
   */
  const drop = (refused: Iterable<Staged>): Map<Staged, Staged['added'][number]> => {
    const again = new Map<Staged, Staged['added'][number]>();
    for (const s of refused) {
      live.delete(s);
      if (s.before !== undefined) {
        moving.delete(s.before.id);
        result.set(catalogKey(s.after), s.before);
        if (s.before.type === 'unit') reverted.push(s.before.id);
        if (s.before.type === 'product') {
          const list = componentsOf(s.before);
          graph.set(s.before.id, list);
          // Only a component that comes back can close a loop.
          const kept = new Set(componentsOf(s.after));
          if (list.some((id) => !kept.has(id))) restored.push(s.before.id);
        }
      } else {
        result.delete(catalogKey(s.after));
        // What a row that leaves would have contained closes no loop for the rows that stay.
        if (s.after.type === 'product') graph.delete(s.after.id);
        for (const [d, a] of dependents.get(catalogKey(s.after)) ?? []) again.set(d, a);
      }
    }
    return again;
  };
  /** Units put back as they were since the last look for cycles: a cycle that is new since then passes through one. */
  let reverted: string[] = [];
  let walked = false;
  const parentOf = (id: string): string | undefined => {
    const parent = result.get(`unit/${id}`)?.['parentRef'];
    return typeof parent === 'string' ? parent : undefined;
  };
  /**
   * The units on a cycle a walk up from one of `ids` enters; no unit is walked twice in one look.
   * A cycle that was there at the last look holds no row left to refuse, so naming it is harmless.
   */
  /** Units a live update row still holds: only they can be put back under another parent later. */
  const moving = new Set(staged.flatMap((s) => (s.before?.type === 'unit' ? [s.before.id] : [])));
  /**
   * Units whose way up ends without a cycle and passes no unit of `moving`: nothing can change that
   * way any more, so no later look walks it again (a file cannot make every look climb one long chain).
   */
  const settled = new Set<string>();
  /**
   * Steps the later looks may still climb. A sheet can be built so that thousands of looks each
   * climb one long chain; past this the rows left are refused, so the batch always ends in bounded
   * time. An import a person writes takes a handful of looks and never comes near it.
   */
  let climb = CYCLE_CLIMB_BUDGET;
  const cyclesThrough = (ids: readonly string[]): Set<string> => {
    const looping = new Set<string>();
    const done = new Set<string>();
    for (const id of ids) {
      const path: string[] = [];
      const onPath = new Set<string>();
      let at: string | undefined = id;
      while (at !== undefined && result.has(`unit/${at}`) && !settled.has(at) && !done.has(at) && !onPath.has(at)) {
        path.push(at);
        onPath.add(at);
        at = parentOf(at);
        climb -= 1;
      }
      if (at !== undefined && onPath.has(at)) for (const unit of path.slice(path.indexOf(at))) looping.add(unit);
      else if (at === undefined || !done.has(at)) {
        // The walk ran out or met a settled unit: from the top down, settle until a unit that may still move.
        for (let i = path.length - 1; i >= 0 && !moving.has(path[i]!); i--) settled.add(path[i]!);
      }
      for (const unit of path) done.add(unit);
    }
    return looping;
  };
  /** The rows that give a unit a new parent, by the unit's id. */
  const reparented = new Map(staged.flatMap((s) => {
    const parent = s.after.type === 'unit' ? s.after['parentRef'] : undefined;
    return typeof parent === 'string' && parent !== s.before?.['parentRef'] ? [[s.after.id, s] as const] : [];
  }));
  /** By product id, the rows that add components to it, with the ids added. */
  const composed = new Map(staged.flatMap((s) => {
    const ids = s.added.flatMap((a) => (s.after.type === 'product' && a.field === 'componentRefs' ? [a.id] : []));
    return ids.length === 0 ? [] : [[s.after.id, { row: s, ids }] as const];
  }));
  /** The components of every product as the batch leaves them: kept up to date by `drop`, never rebuilt. */
  const graph = componentGraph(composed.size === 0 ? [] : result.values());
  /** Products whose stored list was put back since the last look for loops: a loop that is new since then passes through one. */
  let restored: string[] = [...composed.keys()];
  /** What the later looks may still visit, as `climb` for the units. */
  let visits = LOOP_VISIT_BUDGET;
  /**
   * The live rows that add a component which is, or contains, the product of the row (RM-08 § 2): the
   * two are then in one strongly connected component. The first look starts at every row that adds
   * one, the later ones at `restored`; each visits a product and a list entry once.
   */
  const closingLoops = (): { readonly row: Staged; readonly component: string }[] => {
    if (composed.size === 0 || restored.length === 0) return [];
    const loop = components(restored, graph);
    if (walked) for (const id of loop.keys()) visits -= 1 + (graph.get(id)?.length ?? 0);
    restored = [];
    return [...loop].flatMap(([id, at]) => {
      const adds = composed.get(id);
      const component = adds !== undefined && live.has(adds.row) ? adds.ids.find((c) => loop.get(c) === at) : undefined;
      return component === undefined ? [] : [{ row: adds!.row, component }];
    });
  };
  let candidates = new Map<Staged, Staged['added'][number]>();
  for (const s of staged) {
    const lacking = s.added.find((a) => !result.has(catalogKey(a)));
    if (lacking !== undefined) candidates.set(s, lacking);
  }
  for (;;) {
    const missing = [...candidates].filter(([s]) => live.has(s));
    for (const [s, a] of missing) {
      const holders = (typesOf.get(a.id) ?? []).flatMap((type) => result.get(`${type}/${a.id}`) ?? []);
      const problem = referenceProblem(holders, a.type, a.field, a.id)!;
      outcomes[s.index] = refusalOf(rows[s.index]!, problem, new CatalogError(problem).message);
    }
    if (missing.length > 0) {
      candidates = drop(missing.map(([row]) => row));
      continue;
    }
    // A new parent may not be the unit itself or one under it (#746), in the catalog as it would
    // be: with its new parent, such a unit is on a cycle.
    // The first look walks every unit; after it, only what a refusal put back can close a new cycle.
    const loops = closingLoops();
    const looping = walked ? cyclesThrough(reverted) : unitsOnCycles(result.values());
    walked = true;
    reverted = [];
    if (climb < 0) {
      for (const s of live) refuse(s.index, 'invalid', 'too many rows of this import undo the parent of one another to check them all: import the units in smaller sheets.', reparented.has(s.after.id) ? 'parentRef' : undefined);
      live.clear();
      break;
    }
    if (visits < 0) {
      for (const s of live) refuse(s.index, 'invalid', 'too many rows of this import undo the components of one another to check them all: import the products in smaller sheets.', composed.has(s.after.id) && s.after.type === 'product' ? 'componentRefs' : undefined);
      live.clear();
      break;
    }
    // Only the units on a cycle are looked up: a look never passes over every row (#822).
    const cycles = [...looping].flatMap((id) => {
      const s = reparented.get(id);
      return s !== undefined && live.has(s) ? [s] : [];
    });
    for (const s of cycles) {
      const problem: CatalogProblem = { reason: 'parent-cycle', id: s.after.id, parentRef: s.after['parentRef'] as string };
      outcomes[s.index] = refusalOf(rows[s.index]!, problem, new CatalogError(problem).message);
    }
    for (const { row: s, component } of loops) {
      const text = agentToolMessages(locale).catalogComponentCycle(`product/${component}`, `product/${s.after.id}`);
      outcomes[s.index] = refusalOf(rows[s.index]!, { reason: 'component-cycle', id: s.after.id, component }, text);
      cycles.push(s);
    }
    if (cycles.length > 0) {
      candidates = drop(cycles);
      continue;
    }
    break;
  }
  // Last, when nothing else is left to refuse: the assessments and the scales, against the batch as
  // it ends up. No row points at a risk, and only updates of a scale fall here, so no reference or
  // cycle check has to run again.
  checkAssessments();
  staged = staged.filter((s) => live.has(s));

  if (staged.length === 0) return { document, change: changeOf(document, document, {}), outcomes };
  for (const s of staged) outcomes[s.index] = 'applied';
  const replaced = new Map(staged.flatMap((s) => (s.before === undefined ? [] : [[s.before, s.after] as const])));
  const created = staged.filter((s) => s.before === undefined);
  const after = withCatalog(document, [...catalog.map((o) => replaced.get(o) ?? o), ...created.map((s) => s.after)]);
  const byRow = (a: Staged, b: Staged): number => a.index - b.index;
  return {
    document: after,
    change: changeOf(document, after, {
      created: created.sort(byRow).map((s) => catalogKey(s.after)),
      updated: staged.filter((s) => s.before !== undefined).sort(byRow).map((s) => catalogKey(s.after)),
    }),
    outcomes,
  };
}

/**
 * Applies `rows` as one operation (RM-03 § 11): creates first, then updates, each through the same
 * field checks as `createCatalogObject` / `updateCatalogObject`; then the references each row
 * **adds** are checked against the resulting catalog (RM-03 § 8.2), so a row may reference an object
 * another row creates. A reference to nothing, or to another type, refuses its row (`no-reference`),
 * and refusing it re-checks the rows that referenced it, to a fixed point; a new `parentRef` that
 * would close a cycle refuses its row (`parent-cycle`), and so does an added component that would
 * close a loop (`component-cycle`, RM-08 § 2). Assessments and scales that change their
 * number of levels are checked last, against the catalog as the batch leaves it (RM-03 § 6). The
 * other rows still apply (#822 default).
 * `nothing` rows are skipped. Returns the input document and an empty change when nothing applies.
 */
export function applyCatalogBatch(document: ProjectDocument, rows: readonly CatalogBatchRow[], options: { readonly locale?: Locale | undefined } = {}): CatalogBatchResult {
  const { document: after, change, outcomes } = runBatch(document, rows, options.locale);
  return {
    document: after,
    change,
    applied: outcomes.filter((o) => o === 'applied').length,
    refused: outcomes.filter((o): o is RefusedRow => typeof o === 'object'),
  };
}

/* ------------------------------------------------------------------ *
 * The plan
 * ------------------------------------------------------------------ */

interface Candidate extends PlannedRow {
  /** Companion and attachment cells of the row, for the second pass. */
  readonly extra: readonly { readonly column: TableColumn; readonly cell: ReadCell }[];
}

/**
 * What importing `sheets` (`readCatalogSheets`) into `document` would do, row by row, without
 * changing anything (RM-03 § 10). A workbook's sheets are matched by their exact type token; a CSV
 * is one table whose type is `options.type`. Rows the batch would refuse are in `refused`, so the
 * plan applied with `applyCatalogBatch(document, plan.rows)` applies every row it lists.
 */
export function planCatalogImport(document: ProjectDocument, sheets: readonly ReadSheet[], options: CatalogImportOptions): CatalogImportPlan {
  const { format } = options;
  const catalog = document.catalog ?? [];
  const byKey = new Map(catalog.map((o) => [catalogKey(o), o]));
  const typesOf = new Map<string, string[]>();
  for (const o of catalog) typesOf.set(o.id, [...(typesOf.get(o.id) ?? []), o.type]);
  const excluded = excludedIds(document);
  const refused: RefusedRow[] = [];
  const ignoredColumns: { sheet: string; column: string }[] = [];
  const ignoredSheets: string[] = [];
  const candidates: Candidate[] = [];
  const firstRow = new Map<string, { sheet: string; row: number }>();

  const tables: { sheet: ReadSheet; type: TableCatalogType }[] = [];
  if (format === 'csv') {
    for (const sheet of sheets) {
      if (isTableCatalogType(options.type)) tables.push({ sheet, type: options.type });
      else refused.push({ sheet: sheet.name, row: 1, reason: 'invalid', message: `a CSV file is one table: give its catalog type (${CATALOG_TABLE_TYPES.join(', ')}).` });
    }
  } else {
    const read = new Set<string>();
    for (const sheet of sheets) {
      // A type name the writer had to change (`role (2)`), or a second sheet of one type: refused, never guessed.
      const renamed = /^(.*?) \(\d+\)$/.exec(sheet.name)?.[1];
      if (sheet.hidden !== true && isTableCatalogType(sheet.name) && !read.has(sheet.name)) {
        read.add(sheet.name);
        tables.push({ sheet, type: sheet.name });
      } else if (sheet.hidden !== true && (read.has(sheet.name) || isTableCatalogType(renamed))) {
        refused.push({ sheet: sheet.name, row: 1, reason: 'invalid', message: `the sheet "${sheet.name}" is not read: only one sheet per type, named exactly by its type, is imported.` });
      } else ignoredSheets.push(sheet.name);
    }
  }

  for (const { sheet, type } of tables) {
    const columns = columnsOf(type);
    const byColumnKey = new Map(columns.map((c) => [c.key, c]));
    const at = new Map<string, number>();
    (sheet.rows[0] ?? []).forEach((cell, index) => {
      const key = cell === null ? '' : String(cell).trim();
      if (key === '') return;
      if (!byColumnKey.has(key) || at.has(key)) ignoredColumns.push({ sheet: sheet.name, column: key });
      else at.set(key, index);
    });
    const missing = ['id', 'name'].find((key) => !at.has(key));
    if (missing !== undefined) {
      refused.push({ sheet: sheet.name, row: 1, column: missing, reason: 'invalid', message: `the sheet has no "${missing}" column.` });
      continue;
    }
    // `tableOf`, not `catalogTable`: the report on what an export would lose is not wanted here.
    const table = tableOf(document, type, CATALOG_TABLE_COLUMNS[type]);
    const exported = new Map(table.rows.map((cells) => [String(cells[0]), cells]));
    const exportedAt = new Map(table.columns.map((key, index) => [key, index]));
    const marked = (list: readonly { row: number; column: number }[] | undefined): Set<string> => new Set((list ?? []).map((c) => `${c.row}:${c.column}`));
    const dates = marked(sheet.dates);
    const uncached = marked(sheet.uncached);

    for (let index = 1; index < sheet.rows.length; index++) {
      const cells = sheet.rows[index] ?? [];
      const row = index + 1;
      const present = columns.filter((c) => at.has(c.key));
      const cellOf = (c: TableColumn): ReadCell => cells[at.get(c.key)!] ?? null;
      if (present.every((c) => { const cell = cellOf(c); return cell === null || cell === ''; }) && !present.some((c) => uncached.has(`${row}:${at.get(c.key)}`))) continue;
      const refuse = (reason: CatalogImportReason, message: string, column?: string): void => {
        refused.push({ sheet: sheet.name, row, ...(column === undefined ? {} : { column }), reason, message });
      };
      const parse = (c: TableColumn, cell: ReadCell): ParsedCatalogCell =>
        parseCatalogCell(c.kind, cell, { format, key: c.key, date: dates.has(`${row}:${at.get(c.key)}`) });

      const formula = present.find((c) => uncached.has(`${row}:${at.get(c.key)}`));
      if (formula !== undefined) {
        refuse('cell-type', `"${formula.key}" holds a formula without a saved value: open the file in a spreadsheet program and save it again.`, formula.key);
        continue;
      }
      const idCell = parse({ key: 'id', field: 'id', kind: 'reference' }, cellOf(byColumnKey.get('id')!));
      if ('reason' in idCell) {
        refuse(idCell.reason, idCell.message, 'id');
        continue;
      }
      const id = idCell.value as string | undefined;
      let current: CatalogObject | undefined;
      let action: 'create' | 'update' = 'create';
      if (id !== undefined) {
        const key = `${type}/${id}`;
        const first = firstRow.get(key);
        if (first !== undefined) {
          refuse('invalid', `"${id}" is also in row ${first.row} of sheet ${first.sheet}; only that row is read.`, 'id');
          continue;
        }
        firstRow.set(key, { sheet: sheet.name, row });
        current = byKey.get(key);
        const other = (typesOf.get(id) ?? []).find((t) => t !== type);
        if (current !== undefined) action = 'update';
        else if (other !== undefined) {
          refuse('invalid', `"${id}" is a ${other}, not a ${type}.`, 'id');
          continue;
        } else if (excluded.has(id) || options.createWithIds !== true || !isAdoptableId(id)) {
          const why = excluded.has(id)
            ? ` ${excluded.get(id)!} has it but is not loaded (see the project's problems).`
            : options.createWithIds === true
              ? ' It cannot be created with it: it is not a valid object id.'
              : '';
          refuse('unknown-id', `${new CatalogError({ reason: 'no-object', id, type }).message}${why}`, 'id');
          continue;
        }
      }

      const stored = current === undefined ? undefined : exported.get(current.id);
      const changes = new Map<string, unknown>();
      const extra: { column: TableColumn; cell: ReadCell }[] = [];
      let refusedHere = false;
      for (const c of present) {
        if (c.key === 'id' || c.key === 'revision') continue;
        const cell = cellOf(c);
        if (c.kind === 'companion' || c.kind === 'attachmentName' || c.kind === 'attachmentSize') {
          extra.push({ column: c, cell });
          continue;
        }
        const written = current === undefined ? null : exportedCell(format, stored?.[exportedAt.get(c.key)!] ?? null);
        // The very cell the export writes changes nothing, even one the parser would refuse (a
        // repeated id, a value of a read-only object).
        if (current !== undefined && !dates.has(`${row}:${at.get(c.key)}`) && same(written, cell === '' ? null : cell)) continue;
        const parsed = parse(c, cell);
        if ('reason' in parsed) {
          refuse(parsed.reason, parsed.message, c.key);
          refusedHere = true;
          break;
        }
        if (c.key === 'name' && parsed.value === undefined) {
          refuse('invalid', new CatalogError({ reason: 'invalid', detail: '"name" must be text that is not empty.' }).message, 'name');
          refusedHere = true;
          break;
        }
        if (current === undefined) {
          if (parsed.value !== undefined) changes.set(c.field, parsed.value);
          continue;
        }
        // #1005: the JSON of a malformed `external` may itself read as a boolean (`1`, `0`), so only that
        // text is "no change": any other boolean cell sets or clears the field.
        if (c.field === 'external' && hasMalformedExternal(current)) {
          if (typeof cell === 'number' && String(cell) === written) continue;
        } else if (!(c.field === 'dependsOnRefs' && hasMalformedDependsOn(current))) {
          // Of a malformed list only its own cell, left out above, is "no change" (RM-07 § 12).
          const before = parseCatalogCell(c.kind, written, { format, key: c.key });
          if ('value' in before && same(before.value, parsed.value)) continue;
        }
        changes.set(c.field, parsed.value === undefined ? null : parsed.value);
      }
      if (refusedHere) continue;

      const fields = [...changes.keys()];
      let baseRevision: number | undefined;
      if (current !== undefined && fields.length > 0) {
        const c = byColumnKey.get('revision')!;
        const parsed = at.has('revision') ? parse(c, cellOf(c)) : { value: undefined };
        if ('reason' in parsed) {
          refuse(parsed.reason, parsed.message, 'revision');
          continue;
        }
        if (parsed.value === undefined) {
          refuse('invalid', `the row changes ${type}/${current.id} but its "revision" cell is empty.`, 'revision');
          continue;
        }
        baseRevision = parsed.value as number;
      }
      candidates.push({
        sheet: sheet.name,
        row,
        type,
        action: current !== undefined && fields.length === 0 ? 'nothing' : action,
        ...(id === undefined ? {} : { id }),
        ...(baseRevision === undefined ? {} : { baseRevision }),
        fields,
        changes: Object.fromEntries(changes) as CatalogFields,
        extra,
      });
    }
  }

  // Companions and attachments: reported when they differ from what an export of the result would write.
  const names = new Map(catalog.map((o) => [catalogKey(o), o.name]));
  for (const c of candidates) {
    if (c.id !== undefined && typeof c.changes.name === 'string') names.set(`${c.type}/${c.id}`, c.changes.name.trim());
  }
  const companionEdits: { sheet: string; row: number; column: string }[] = [];
  for (const c of candidates) {
    const current = c.id === undefined ? undefined : byKey.get(`${c.type}/${c.id}`);
    for (const { column, cell } of c.extra) {
      const changed = column.kind === 'companion' && c.fields.includes(column.field);
      const value = changed
        ? (c.changes as Record<string, unknown>)[column.field]
        : current !== undefined && Object.hasOwn(current, column.field) ? current[column.field] : undefined;
      const expected = tableCell(c.type, column, value, (type, id) => names.get(`${type}/${id}`) ?? `[${id}]`);
      // A name cell no spreadsheet holds: told apart by its length, never built whole to compare.
      if (typeof expected === 'string' && expected.length > MAX_CELL && !(typeof cell === 'string' && cell.length >= expected.length)) {
        companionEdits.push({ sheet: c.sheet, row: c.row, column: column.key });
        continue;
      }
      // The very cell the export writes: nothing to parse.
      if (typeof expected === 'string' && cell === expected) continue;
      const kind = column.kind === 'attachmentSize' ? 'attachmentSize' : 'text';
      const got = parseCatalogCell(kind, cell, { format });
      const want = parseCatalogCell(kind, exportedCell(format, expected), { format });
      if (!('value' in got) || !('value' in want) || !same(got.value, want.value)) companionEdits.push({ sheet: c.sheet, row: c.row, column: column.key });
    }
  }

  // The batch, dry: what it would refuse is refused here; what it would leave as it is, is `nothing`.
  const planned: PlannedRow[] = candidates.map(({ extra: _extra, ...row }) => row);
  const { change, outcomes } = runBatch(document, planned, options.locale);
  const rows: PlannedRow[] = [];
  planned.forEach((row, index) => {
    const outcome = outcomes[index]!;
    if (typeof outcome === 'object') refused.push(outcome);
    else if (outcome === 'unchanged' && row.action !== 'nothing') {
      const { baseRevision: _revision, ...rest } = row;
      rows.push({ ...rest, action: 'nothing', fields: [], changes: {} });
    } else rows.push(row);
  });
  const sheetOrder = new Map(sheets.map((s, index) => [s.name, index]));
  refused.sort((a, b) => (sheetOrder.get(a.sheet) ?? 0) - (sheetOrder.get(b.sheet) ?? 0) || a.row - b.row);
  return { rows, refused, ignoredColumns, ignoredSheets, companionEdits, wouldUpgrade: change.wouldUpgrade };
}
