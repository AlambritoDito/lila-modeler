/**
 * KPI measurements to and from Excel and CSV (#964, RM-05 § 8): one sheet, `kpi-observation`, for
 * export and import alike. `measurementTable` is the export, blank template rows included; the
 * planner says what each row of a sheet would do without changing anything, and
 * `applyMeasurementImport` writes the accepted rows as one operation.
 *
 * - **Equal comes first.** A row is compared with the cells the same format writes for each stored
 *   entry, before any other check, so an unmodified export is a no-op whatever became of its KPI,
 *   its process or its unit, and whatever a sheet does to a text on the way (§ 8.2).
 * - The rules of a write (§ 4.1, § 4.4, § 9.3) are those of `recordMeasurements`, never a second copy.
 *
 * Pure, no `node:*`. A sheet is untrusted input: ids are looked up in `Map`s only, and a refusal
 * quotes no text of a cell that did not pass the validation of its field.
 */
import { csvUnprefix } from '../csv.js';
import type { CellValue } from '../xlsx.js';
import type { ReadCell, ReadSheet } from '../xlsx-read.js';
import { annotatableElements } from '../bpmn/annotate.js';
import { parseCatalogCell } from './catalog-cells.js';
import { exportedCell } from './catalog-import.js';
import { isCatalogId, readableField, type CatalogObject } from './catalog.js';
import { catalogTableCsv, catalogTableWorkbook, MAX_CELL, type CatalogTableInput, type TableExportReport } from './catalog-table.js';
import { isDate } from './catalog-values.js';
import { compareKpis, linkedPlaces, placeKey, processRoots, type KpiPlace } from './kpi-readings.js';
import {
  badField,
  compareMeasurements,
  groupsOf,
  identity,
  MAX_PER_KPI,
  MAX_PER_REPOSITORY,
  measurementLine,
  measurementPath,
  newEntry,
  placer,
  writeFiles,
  writeProblem,
  type Measurement,
  type MeasurementInput,
  type MeasurementProblem,
  type MeasurementResult,
  type MeasurementWriteWarning,
} from './measurements.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import type { UsageIndex } from './usage.js';

const SHEET = 'kpi-observation';
/** The columns an import reads, in the order of § 8.1. */
const READ_COLUMNS = ['kpi', 'process', 'element', 'date', 'value', 'unit', 'source', 'origin'] as const;
type ReadColumn = (typeof READ_COLUMNS)[number];
const COLUMNS = ['kpi', 'kpi.name', 'process', 'process.name', 'element', 'element.name', 'date', 'value', 'unit', 'source', 'origin'];

/* ------------------------------------------------------------------ *
 * Export
 * ------------------------------------------------------------------ */

export interface MeasurementTable extends CatalogTableInput {
  readonly type: typeof SHEET;
  readonly columns: string[];
  readonly rows: CellValue[][];
}

/**
 * Every measurement of `document` (RM-05 § 8.1), identical ones once, by KPI name, then place and
 * date; then those of KPIs the catalog does not have. A KPI that is not simulated also gets a blank
 * row per place it is linked from without a measurement, or one without a place when it has neither.
 * A KPI whose file could not be read has no row: what it holds is unknown. `index` is
 * `usageIndex(document)` or the one of `usageOfReadable`. A name nobody gave is the id; one of
 * something that is not there is `[id]`, and of an element of a model that cannot be read, empty.
 */
export async function measurementTable(document: ProjectDocument, index: UsageIndex): Promise<MeasurementTable> {
  const files = new Map((document.measurements ?? []).map((file) => [file.id, file]));
  const unloaded = new Set(document.problems?.map((problem) => problem.file));
  const processes = new Map(processesOf(document).map((p) => [p.id, p]));
  const roots = processRoots(document);
  /** The elements of each model a row names, read once; `null` when it cannot be. */
  const elements = new Map<string, Awaited<ReturnType<typeof annotatableElements>> | null>();
  // Names are never read back: one no cell can hold is cut rather than costing its row.
  const shown = (name: string | undefined, id: string): string => (name === undefined ? `[${id}]` : name === '' ? id : name).slice(0, MAX_CELL);
  const elementName = async ({ process, element }: KpiPlace): Promise<string | null> => {
    const xml = processes.get(process)?.model.xml;
    if (element === undefined || xml === undefined) return element === undefined ? null : shown(undefined, element);
    let found = elements.get(process);
    if (found === undefined) elements.set(process, (found = await annotatableElements(xml).catch(() => null)));
    return found === null ? null : shown(Object.hasOwn(found, element) ? found[element]!.name : undefined, element);
  };

  const rows: CellValue[][] = [];
  const add = async (id: string, kpi: CatalogObject | undefined): Promise<void> => {
    const list: Partial<Measurement>[] = [...new Map((files.get(id)?.measurements ?? []).map((m) => [measurementLine(m), m])).values()];
    if (kpi !== undefined && readableField(kpi, 'source') !== 'simulated' && !unloaded.has(measurementPath(id))) {
      const measured = new Set(list.map((m) => placeKey(m.process, m.element)));
      const linked = linkedPlaces(kpi, index, roots);
      for (const [key, place] of linked) if (!measured.has(key)) list.push({ ...place });
      if (list.length === 0) list.push({});
    }
    for (const m of list.sort((a, b) => compareMeasurements(a as Measurement, b as Measurement))) {
      const process = m.process;
      rows.push([
        id, shown(kpi?.name, id),
        process, process === undefined ? null : shown(processes.get(process)?.name, process),
        m.element, process === undefined ? null : await elementName(m as KpiPlace),
        m.date, m.value, m.unit, m.source, m.origin,
      ]);
    }
  };
  for (const kpi of (document.catalog ?? []).filter((o) => o.type === 'kpi').sort(compareKpis)) {
    await add(kpi.id, kpi);
    files.delete(kpi.id);
  }
  for (const id of [...files.keys()].sort()) await add(id, undefined);
  return { type: SHEET, columns: [...COLUMNS], rows };
}

/** The table as CSV, with the formula rule of #743. */
export function measurementTableCsv(table: MeasurementTable): { text: string; report: TableExportReport } {
  return catalogTableCsv(table);
}

/** `_x0041_` is how a workbook spells `A`: a text that holds it is written with its `_` spelled out. */
const spelled = (text: string): string => text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_');

/** The table as a workbook of one sheet, `kpi-observation`. */
export function measurementTableWorkbook(table: MeasurementTable): { bytes: Uint8Array; report: TableExportReport } {
  return catalogTableWorkbook([{ ...table, rows: table.rows.map((row) => row.map((cell) => (typeof cell === 'string' ? spelled(cell) : cell))) }]);
}

/* ------------------------------------------------------------------ *
 * The plan
 * ------------------------------------------------------------------ */

/** What an accepted row does. */
export interface PlannedMeasurement {
  /** The row of the sheet (the header is row 1). */
  readonly row: number;
  readonly action: 'add' | 'replace' | 'unchanged';
  readonly kpi: string;
  /** The measurement as it is after the import; for `unchanged`, the stored one it equals. */
  readonly entry: Measurement;
  /** `replace`: every stored value that is gone, the old one or all but one of a conflict. */
  readonly discarded: readonly Measurement[];
}

/** A row that is not written, or (row 1) a sheet that is not read. */
export interface RefusedMeasurement {
  readonly row: number;
  /** The column the refusal is about; absent for a `limit` and for a workbook without a sheet to read. */
  readonly column?: string;
  readonly reason: MeasurementProblem['reason'];
  /** Its text is `measurementProblemText(problem, locale)`; `exists` holds the stored values and the one given. */
  readonly problem: MeasurementProblem;
}

export interface MeasurementPlan {
  /** Every accepted row, in sheet order. Rows without `date` and `value` are in neither list. */
  readonly rows: readonly PlannedMeasurement[];
  readonly refused: readonly RefusedMeasurement[];
  /** The headers that are not a column of § 8.1, each once. */
  readonly ignoredColumns: readonly string[];
  /** The places written that no one checked against their diagram, each at the first row that names it. */
  readonly warnings: readonly MeasurementWriteWarning[];
  readonly replace: boolean;
  /** What was planned, to plan it again on a document that changed. */
  readonly document: ProjectDocument;
  readonly sheets: readonly ReadSheet[];
}

export interface MeasurementImportResult extends MeasurementResult {
  /** The plan that was written: the one given, or the new one when the document had changed. */
  readonly plan: MeasurementPlan;
}

/** One row as read. A text that is not given is `null`. */
interface SheetRow {
  readonly row: number;
  readonly kpi: string;
  readonly process: string | null;
  readonly element: string | null;
  readonly date: string;
  readonly value: number;
  readonly unit: string | null;
  readonly source: string | null;
  readonly origin: string | null;
  /** The first cell that cannot be read: such a row equals nothing. */
  readonly problem?: MeasurementProblem;
  /** `false` when it does not say which measurement it is. */
  readonly identified: boolean;
}

/** The sheet named `kpi-observation`, or the only visible one (§ 8.1); a hidden one is never read. */
function sheetToRead(sheets: readonly ReadSheet[]): ReadSheet | undefined {
  const named = sheets.filter((s) => s.name === SHEET);
  const candidates = named.length > 0 ? named : sheets.filter((s) => s.hidden !== true);
  return candidates.length === 1 && candidates[0]!.hidden !== true ? candidates[0] : undefined;
}

const DAY = 86_400_000;

/** The calendar day of a date serial, its time dropped, or `null` for one that is no day (§ 8.1). */
function serialDay(serial: number, date1904: boolean): string | null {
  // 1900: Excel's day 60 never existed. 1904: day 0 is a day, but a fraction of it is a time alone.
  if (date1904 ? serial < 0 || (serial > 0 && serial < 1) : serial < 61) return null;
  const time = Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.floor(serial) * DAY;
  return time < Date.UTC(10_000, 0, 1) ? new Date(time).toISOString().slice(0, 10) : null;
}

/** How texts are compared: line ends as one, as spreadsheet programs write them, and no half characters, which UTF-8 cannot hold. */
const comparable = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\p{Cs}/gu, '\uFFFD');

function reader(sheet: ReadSheet, at: ReadonlyMap<string, number>) {
  const format = sheet.delimiter === undefined ? 'xlsx' : 'csv';
  const cells = (list: readonly { row: number; column: number }[] = []): ReadonlySet<string> => new Set(list.map((c) => `${c.row}:${c.column}`));
  const [dates, percents, uncached] = [cells(sheet.dates), cells(sheet.percents), cells(sheet.uncached)];
  const has = (column: ReadColumn): boolean => at.has(column);

  /** The text a reader of this format gets for a stored one. */
  const written = (text: string | undefined): string | null => {
    if (text === undefined) return null;
    const cell = exportedCell(format, format === 'xlsx' ? spelled(text) : text);
    return cell === null || cell === '' ? null : comparable(format === 'csv' ? csvUnprefix(String(cell)) : String(cell));
  };
  /** An id or a unit: the spaces around it say nothing. */
  const writtenId = (text: unknown): string | null => written(typeof text === 'string' ? text : undefined)?.trim() || null;

  /** Row `index` of the sheet, or `null` when it is blank: no `date` and no `value`. */
  const read = (index: number): SheetRow | null => {
    const row = index + 1;
    const cellOf = (column: ReadColumn): ReadCell => (has(column) ? (sheet.rows[index]![at.get(column)!] ?? null) : null);
    const marked = (list: ReadonlySet<string>, column: ReadColumn): boolean => has(column) && list.has(`${row}:${at.get(column)}`);
    const blank = (column: ReadColumn): boolean => {
      const cell = cellOf(column);
      return (cell === null || (typeof cell === 'string' && cell.trim() === '')) && !marked(uncached, column);
    };
    if (blank('date') && blank('value')) return null;

    let kpi = '';
    let problem: MeasurementProblem | undefined;
    let identified = true;
    const refuse = (field: ReadColumn, why: { reason: 'invalid' } | { reason: 'cell-type'; cause: 'formula' | 'shown' | 'number' | 'date' }): void => {
      problem ??= { ...why, field, kpi, row };
      if (field === 'kpi' || field === 'process' || field === 'element' || field === 'date') identified = false;
    };
    const text = (column: ReadColumn): string | null => {
      if (marked(uncached, column)) refuse(column, { reason: 'cell-type', cause: 'formula' });
      else if (marked(dates, column) || marked(percents, column)) refuse(column, { reason: 'cell-type', cause: 'shown' });
      const parsed = parseCatalogCell('text', cellOf(column), { format });
      return 'value' in parsed && typeof parsed.value === 'string' ? comparable(parsed.value) : null;
    };
    const trimmed = (column: ReadColumn): string | null => text(column)?.trim() || null;
    const day = (): string => {
      const cell = cellOf('date');
      if (marked(uncached, 'date')) refuse('date', { reason: 'cell-type', cause: 'formula' });
      else if (typeof cell === 'string' || cell === null) {
        const given = (cell ?? '').trim();
        // A date cell may also be spelled as a text, `2026-11-30T00:00:00`.
        const date = marked(dates, 'date') ? given.replace(/T.*$/s, '') : given;
        if (isDate(date)) return date;
        refuse('date', given === '' || /^\d{4}-\d{2}-\d{2}$/.test(date) ? { reason: 'invalid' } : { reason: 'cell-type', cause: 'date' });
      } else {
        const date = typeof cell === 'number' && marked(dates, 'date') ? serialDay(cell, sheet.date1904 === true) : null;
        if (date !== null) return date;
        refuse('date', { reason: 'cell-type', cause: 'date' });
      }
      return '';
    };
    const number = (): number => {
      if (marked(uncached, 'value')) refuse('value', { reason: 'cell-type', cause: 'formula' });
      else if (marked(dates, 'value') || marked(percents, 'value')) refuse('value', { reason: 'cell-type', cause: 'shown' });
      else {
        const parsed = parseCatalogCell('number', cellOf('value'), { format });
        if ('value' in parsed && parsed.value !== undefined) return parsed.value as number;
        refuse('value', 'value' in parsed ? { reason: 'invalid' } : { reason: 'cell-type', cause: 'number' });
      }
      return 0;
    };

    // In the order of § 8.1: the first problem is the one told.
    const id = trimmed('kpi');
    if (isCatalogId(id)) kpi = id as string;
    else refuse('kpi', { reason: 'invalid' });
    const process = trimmed('process');
    if (process !== null && !isCatalogId(process)) refuse('process', { reason: 'invalid' });
    const element = trimmed('element');
    if (element !== null && process === null) refuse('element', { reason: 'invalid' });
    const read = { row, kpi, process, element, date: day(), value: number(), unit: trimmed('unit'), source: trimmed('source'), origin: text('origin') };
    return { ...read, identified, ...(problem === undefined ? {} : { problem }) };
  };
  return { read, has, written, writtenId };
}

/** The stored measurements of one KPI the sheet names. */
interface Stored {
  readonly kpi: string;
  readonly object: CatalogObject | undefined;
  readonly unreadable: boolean;
  readonly groups: ReadonlyMap<string, ReadonlyMap<string, Measurement>>;
  /** The stored elements by `placeKey(process, cell)`: usually the text itself, or `undefined` for none. */
  readonly elements: ReadonlyMap<string, ReadonlySet<string | undefined>>;
  /** The entries of each day of two stored places a sheet spells alike, by their cells. */
  readonly alike: Map<string, ReadonlyMap<string, readonly Measurement[]>>;
  /** The unit of the KPI, as a cell. */
  readonly unit: string | null;
}

/**
 * What importing `sheets` (`readCatalogSheets`) into `document` would do, row by row, without changing
 * anything (RM-05 § 8.2). `replace` is the choice made once for the import; without it a row with
 * another value than the stored one is refused (`exists`).
 */
export function planMeasurementImport(
  document: ProjectDocument,
  sheets: readonly ReadSheet[],
  options: { readonly replace?: boolean | undefined } = {},
): MeasurementPlan {
  const replace = options.replace === true;
  const rows: PlannedMeasurement[] = [];
  const refused: RefusedMeasurement[] = [];
  const ignored = new Set<string>();
  const warnings: MeasurementWriteWarning[] = [];
  const plan: MeasurementPlan = { rows, refused, ignoredColumns: [], warnings, replace, document, sheets };
  const refuse = (row: number, problem: MeasurementProblem, column?: string): void => {
    refused.push({ row, ...(column === undefined ? {} : { column }), reason: problem.reason, problem });
  };

  const sheet = sheetToRead(sheets);
  if (sheet === undefined) {
    refuse(1, { reason: 'invalid', kpi: '', row: 1, sheet: 'none' });
    return plan;
  }
  const at = new Map<string, number>();
  const repeated = new Set<string>();
  (sheet.rows[0] ?? []).forEach((cell, index) => {
    const key = cell === null ? '' : String(cell).trim();
    if (key === '') return;
    if (!COLUMNS.includes(key)) ignored.add(key);
    else if (at.has(key)) repeated.add(key);
    else at.set(key, index);
  });
  const head = { ...plan, ignoredColumns: [...ignored] };
  for (const field of READ_COLUMNS) {
    const missing = !at.has(field) && (field === 'kpi' || field === 'date' || field === 'value');
    // Which of two columns is meant is not guessed.
    if (missing || repeated.has(field)) refuse(1, { reason: 'invalid', kpi: '', row: 1, field, sheet: missing ? 'missing' : 'repeated' }, field);
  }
  if (refused.length > 0) return head;

  const { read, has, written, writtenId } = reader(sheet, at);
  const objects = new Map((document.catalog ?? []).filter((o) => o.type === 'kpi').map((o) => [o.id, o]));
  const files = new Map((document.measurements ?? []).map((f) => [f.id, f]));
  const unloaded = new Set(document.problems?.map((p) => p.file));
  const places = placer(document);

  const opened = new Map<string, Stored>();
  const open = (kpi: string): Stored => {
    let stored = opened.get(kpi);
    if (stored === undefined) {
      const object = objects.get(kpi);
      const unreadable = unloaded.has(measurementPath(kpi));
      const groups = groupsOf(unreadable ? undefined : files.get(kpi));
      const elements = new Map<string, Set<string | undefined>>();
      const cellOf = (element: string | undefined): string | undefined => writtenId(element) ?? undefined;
      const entries = [...groups.values()].flatMap((group) => [...group.values()]);
      for (const { process, element } of entries) {
        const cell = cellOf(element);
        const key = placeKey(process, cell);
        const list = elements.get(key);
        // An empty cell is always the process itself too.
        if (list === undefined) elements.set(key, new Set(cell === undefined ? [undefined, element] : [element]));
        else list.add(element);
      }
      const days = new Map<string, Measurement[]>();
      for (const entry of entries) {
        const cell = cellOf(entry.element);
        if (elements.get(placeKey(entry.process, cell))!.size < 2) continue;
        const key = identity({ process: entry.process, element: cell, date: entry.date });
        const list = days.get(key);
        if (list === undefined) days.set(key, [entry]);
        else list.push(entry);
      }
      const alike = new Map([...days].map(([key, list]) => [key, cellsOf(list)]));
      stored = { kpi, object, unreadable, groups, elements, alike, unit: writtenId(object?.unit) };
      opened.set(kpi, stored);
    }
    return stored;
  };

  // The rows of each measurement, whatever else is wrong with them.
  const wanted = new Map<string, { readonly stored: Stored; readonly key: string; readonly place: KpiPlace | null; readonly rows: SheetRow[] }>();
  for (let index = 1; index < sheet.rows.length; index++) {
    const row = read(index);
    if (row === null) continue;
    if (!row.identified) {
      refuse(row.row, row.problem!, (row.problem as { field: string }).field);
      continue;
    }
    const stored = open(row.kpi);
    const process = row.process ?? undefined;
    let element = row.element ?? undefined;
    const names = stored.elements.get(placeKey(process, element));
    if (names !== undefined) {
      if (names.size > 1) {
        // Two stored places a sheet spells alike: which one a row is about is not guessed. An equal row
        // is `unchanged` and settles nothing; any other one is refused.
        const alike = stored.alike.get(identity({ process, element, date: row.date }));
        const equal = row.problem === undefined && alike !== undefined ? matches(row, alike, stored).first : undefined;
        if (equal !== undefined) rows.push({ row: row.row, action: 'unchanged', kpi: row.kpi, entry: equal, discarded: [] });
        else {
          const why = row.problem ?? { reason: 'invalid' as const, kpi: row.kpi, row: row.row, field: 'element', alike: true };
          refuse(row.row, why, columnOf(why));
        }
        continue;
      }
      element = [...names][0];
    }
    const place = places.place({ process, element, date: row.date }, stored.groups);
    const key = identity(place);
    const all = JSON.stringify([row.kpi, key]);
    const group = wanted.get(all);
    if (group === undefined) wanted.set(all, { stored, key, place: place.process === undefined ? null : { process: place.process, ...(place.element === undefined ? {} : { element: place.element }) }, rows: [row] });
    else group.rows.push(row);
  }

  /** The cells of an entry a row is compared with; a column the sheet does not have is not compared. */
  function cellKey(value: number, unit: string | null, source: string, origin: string | null): string {
    return JSON.stringify([value, unit, source, has('origin') ? origin : null]);
  }
  /** `entries` by those cells. */
  function cellsOf(entries: readonly Measurement[]): Map<string, Measurement[]> {
    const byCells = new Map<string, Measurement[]>();
    for (const entry of entries) {
      const key = cellKey(entry.value, writtenId(entry.unit), entry.source, written(entry.origin));
      const list = byCells.get(key);
      if (list === undefined) byCells.set(key, [entry]);
      else list.push(entry);
    }
    return byCells;
  }
  /**
   * The units and sources a row stands for. An empty `unit` cell is what the export writes for an entry
   * without one, and is also read as the KPI's unit of today; without the column only the second holds.
   */
  function meant(row: SheetRow, unit: string | null): { units: (string | null)[]; sources: string[] } {
    return {
      units: row.unit !== null ? [row.unit] : has('unit') && unit !== null ? [null, unit] : [unit],
      sources: row.source === null ? ['manual', 'observed'] : [row.source],
    };
  }
  /** How many entries a row equals, and the first of them. */
  function matches(row: SheetRow, byCells: ReadonlyMap<string, readonly Measurement[]>, { unit }: Stored): { count: number; first?: Measurement } {
    const { units, sources } = meant(row, unit);
    const found = units.flatMap((u) => sources.map((source) => byCells.get(cellKey(row.value, u, source, row.origin)) ?? [])).filter((list) => list.length > 0);
    return { count: found.reduce((sum, list) => sum + list.length, 0), ...(found.length === 0 ? {} : { first: found[0]![0]! }) };
  }

  /** Added rows wait for the limits, which are of the whole import. */
  const added: PlannedMeasurement[] = [];
  for (const { stored, key, place, rows: group } of wanted.values()) {
    const { kpi, object } = stored;
    const entries = [...(stored.groups.get(key)?.values() ?? [])];
    const byCells = cellsOf(entries);
    const found = group.map((row) => (row.problem === undefined ? matches(row, byCells, stored) : { count: 0 }));
    const unchanged = (index: number): void => {
      rows.push({ row: group[index]!.row, action: 'unchanged', kpi, entry: found[index]!.first!, discarded: [] });
    };
    // Settling a conflict takes one row for it, or every entry once, which leaves it as it is.
    const settles = replace && entries.length > 1;
    if (settles && group.length === entries.length && found.every((f) => f.count > 0) && bringsEach(group, entries, stored)) {
      group.forEach((_, index) => unchanged(index));
      continue;
    }
    // With replace, one row that differs from what is stored makes the equal ones ambiguous too:
    // writing it would turn each of them into the changed row of the next import.
    const mixed = replace && found.some((f) => f.count === 0);
    const rest = [...group.keys()].filter((index) => {
      if (settles || mixed || found[index]!.count === 0) return true;
      unchanged(index);
      return false;
    });
    if (rest.length > 1) {
      for (const index of rest) {
        const { row, problem } = group[index]!;
        const sameAs = group[index === rest[0] ? rest[1]! : rest[0]!]!.row;
        if (problem === undefined) refuse(row, { reason: 'duplicate-row', kpi, row, sameAs }, 'date');
        else refuse(row, problem, columnOf(problem));
      }
      continue;
    }
    if (rest.length === 0) continue;

    const given = group[rest[0]!]!;
    const { row } = given;
    const { count, first } = found[rest[0]!]!;
    // What is not given comes from the only entry, or from the one of a conflict that the row equals.
    const base = entries.length === 1 ? entries[0] : count === 1 ? first : undefined;
    const input: MeasurementInput = {
      ...(place ?? {}),
      date: given.date,
      value: given.value,
      unit: given.unit === stored.unit ? undefined : (given.unit ?? undefined),
      source: (given.source ?? undefined) as MeasurementInput['source'],
      // The cell the export writes for the stored text keeps that text, whatever the sheet did to it.
      origin: !has('origin') || (base !== undefined && written(base.origin) === given.origin) ? undefined : given.origin,
    };
    const where = { kpi, row };
    const invalid = given.problem === undefined ? badField(input) : null;
    const problem: MeasurementProblem | null =
      given.problem ??
      (stored.unreadable ? { ...where, reason: 'unreadable', file: measurementPath(kpi) } : null) ??
      (invalid !== null ? { ...where, reason: 'invalid', field: invalid } : null) ??
      writeProblem(where, object, input, entries.length === 0, places.has) ??
      (entries.length > 0 && !replace ? { ...where, reason: 'exists', stored: entries, given: input, unit: object!.unit as string | undefined } : null);
    const entry = problem === null ? newEntry(object!, input, base) : null;
    if (entry === null) {
      const why = problem ?? { ...where, reason: 'no-source' as const };
      refuse(row, why, columnOf(why, () => changedColumn(given, entries)));
      continue;
    }
    const line = measurementLine(entry);
    const planned = { row, kpi, entry, discarded: entries.filter((m) => measurementLine(m) !== line) };
    if (entries.length === 0) added.push({ ...planned, action: 'add' });
    else rows.push({ ...planned, action: 'replace' });
  }

  /** The first column in which a row differs from the stored value, or `value` for a conflict. */
  function changedColumn(row: SheetRow, entries: readonly Measurement[]): string {
    const [entry, ...others] = entries;
    if (others.length > 0 || entry!.value !== row.value) return 'value';
    if ((row.source ?? entry!.source) !== entry!.source) return 'source';
    return has('origin') && written(entry!.origin) !== row.origin ? 'origin' : 'unit';
  }

  /** `true` when `group` brings each of the `entries` of a conflict exactly once. */
  function bringsEach(group: readonly SheetRow[], entries: readonly Measurement[], { unit }: Stored): boolean {
    // What is not given lets a row stand for up to four kinds of entry: no unit or the KPI's, by
    // source. Within one value, origin and other unit, a pairing exists when no set of kinds is
    // asked for by more rows than it has entries (Hall), the totals being equal.
    const kinds = new Map<string, { entries: number[]; rows: number[] }>();
    const kindsOf = (value: number, of: string | null, origin: string | null) => {
      const key = JSON.stringify([value, of === null || of === unit ? 0 : of, has('origin') ? origin : null]);
      let found = kinds.get(key);
      if (found === undefined) kinds.set(key, (found = { entries: new Array<number>(16).fill(0), rows: new Array<number>(16).fill(0) }));
      return found;
    };
    const bit = (of: string | null, source: string): number => 1 << ((of !== null && of === unit ? 2 : 0) + (source === 'observed' ? 1 : 0));
    for (const m of entries) {
      const of = writtenId(m.unit);
      kindsOf(m.value, of, written(m.origin)).entries[bit(of, m.source)]! += 1;
    }
    for (const row of group) {
      const { units, sources } = meant(row, unit);
      const mask = units.reduce((all, of) => sources.reduce((some, source) => some | bit(of, source), all), 0);
      kindsOf(row.value, units[0]!, row.origin).rows[mask]! += 1;
    }
    const within = (counts: readonly number[], set: number): number => counts.reduce((sum, count, mask) => ((mask & ~set) === 0 ? sum + count : sum), 0);
    return [...kinds.values()].every((kind) => kind.rows.every((_, set) => within(kind.rows, set) <= within(kind.entries, set)));
  }

  // The limits only refuse adding (§ 13). A file that is written keeps identical entries once.
  const sizes = new Map([...files].map(([kpi, file]) => [kpi, file.measurements.length]));
  let total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const distinct = new Map([...opened].map(([kpi, { groups }]) => [kpi, [...groups.values()].reduce((sum, group) => sum + group.size, 0)]));
  const resize = (kpi: string, size: number): void => {
    total += size - (sizes.get(kpi) ?? 0);
    sizes.set(kpi, size);
    distinct.set(kpi, size);
  };
  for (const { kpi, entry, action } of rows) {
    if (action === 'replace') resize(kpi, distinct.get(kpi)! + 1 - open(kpi).groups.get(identity(entry))!.size);
  }
  for (const planned of added.sort((a, b) => a.row - b.row)) {
    const { kpi, row } = planned;
    const size = distinct.get(kpi)! + 1;
    if (size > MAX_PER_KPI) refuse(row, { reason: 'limit', kpi, row, scope: 'kpi', limit: MAX_PER_KPI });
    else if (total + size - (sizes.get(kpi) ?? 0) > MAX_PER_REPOSITORY) refuse(row, { reason: 'limit', kpi, row, scope: 'repository', limit: MAX_PER_REPOSITORY });
    else {
      resize(kpi, size);
      rows.push(planned);
    }
  }

  rows.sort((a, b) => a.row - b.row);
  refused.sort((a, b) => a.row - b.row);
  const warned = new Set<string>();
  for (const { row, action, entry } of rows) {
    if (action === 'unchanged' || entry.element === undefined || warned.has(placeKey(entry.process, entry.element))) continue;
    warned.add(placeKey(entry.process, entry.element));
    warnings.push({ code: 'element-not-checked', row, process: entry.process!, element: entry.element });
  }
  return head;
}

/** The column a refusal is about. */
function columnOf(problem: MeasurementProblem, changed?: () => string): string | undefined {
  switch (problem.reason) {
    case 'invalid':
    case 'cell-type':
      return problem.field;
    case 'no-process':
      return 'process';
    case 'unit-mismatch':
      return 'unit';
    case 'no-source':
      return 'source';
    case 'exists':
      return changed?.();
    default:
      return 'kpi';
  }
}

/* ------------------------------------------------------------------ *
 * The write
 * ------------------------------------------------------------------ */

/**
 * Writes the accepted rows of `plan` as one operation (RM-05 § 8.2): one undoable change, and the input
 * document itself when nothing changes. On another document than the one it was made for, the sheet is
 * planned again first.
 */
export function applyMeasurementImport(document: ProjectDocument, plan: MeasurementPlan): MeasurementImportResult {
  const current = plan.document === document ? plan : planMeasurementImport(document, plan.sheets, { replace: plan.replace });
  const of = (action: PlannedMeasurement['action']): PlannedMeasurement[] => current.rows.filter((row) => row.action === action);
  const [added, replaced, unchanged] = [of('add'), of('replace'), of('unchanged')];
  const files = new Map((document.measurements ?? []).map((f) => [f.id, f]));
  const groups = new Map<string, ReturnType<typeof groupsOf>>();
  for (const { kpi, entry } of [...added, ...replaced]) {
    let stored = groups.get(kpi);
    if (stored === undefined) groups.set(kpi, (stored = groupsOf(files.get(kpi))));
    stored.set(identity(entry), new Map([[measurementLine(entry), entry]]));
  }
  const lists = new Map([...groups].map(([kpi, stored]) => [kpi, [...stored.values()].flatMap((group) => [...group.values()])]));
  return {
    document: lists.size === 0 ? document : writeFiles(document, lists),
    changed: lists.size > 0,
    added: added.map((row) => row.entry),
    replaced: replaced.map((row) => row.entry),
    unchanged: unchanged.map((row) => row.entry),
    discarded: replaced.flatMap((row) => row.discarded),
    warnings: current.warnings,
    plan: current,
  };
}
