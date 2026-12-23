/**
 * The catalog table of one type and its Excel and CSV exports (#820, RM-03 § 10): row 1 holds the
 * column keys, one row per object in catalog order, the cells exactly as § 10 says, so that an
 * unmodified export imports back as a no-op (#822).
 *
 * One column list per type (`CATALOG_TABLE_COLUMNS`) drives everything: a later type adds its
 * entry there, never a new code path. The table-level writers take exactly the columns and rows
 * they are given (a projection), so the app can export what it shows (#824); the document-level
 * writers wrap them. Pure: no `node:*`, no clock; same input, same bytes.
 */
import { REFUSED_BY_XML } from '../format.js';
import { toCsv } from '../csv.js';
import { workbook, type CellValue } from '../xlsx.js';
import { formatIdListCell } from '../bpmn/annotate-batch.js';
import { ENTRY_KEYS } from './catalog-cells.js';
import { formatEntryLines } from './entry-lines.js';
import { CATALOG_TYPES, catalogObjectPath, type CatalogObject, type KnownCatalogType } from './catalog.js';
import { CatalogError, listCatalog } from './catalog-ops.js';
import type { ProjectDocument } from './types.js';
import { REFERENCE_FIELDS, refOfEntry } from './usage.js';

/** The cell kinds of RM-03 § 10. The four types of today use `text` … `attachmentSize`. */
export type TableColumnKind =
  | 'text'
  | 'revision'
  | 'reference'
  | 'idList'
  | 'companion'
  | 'json'
  | 'attachmentName'
  | 'attachmentSize'
  | 'boolean'
  | 'number'
  | 'date'
  | 'enum'
  | 'entries';

/** One column: its key in row 1, the stored field it reads, and how the cell is written. */
export interface TableColumn {
  readonly key: string;
  readonly field: string;
  readonly kind: TableColumnKind;
}

/** The types that have a table (a tab, a sheet, an export and an import): every known type, in `CATALOG_TYPES` order. */
export const CATALOG_TABLE_TYPES = CATALOG_TYPES;
export type TableCatalogType = KnownCatalogType;

export function isTableCatalogType(value: unknown): value is TableCatalogType {
  return typeof value === 'string' && (CATALOG_TABLE_TYPES as readonly string[]).includes(value);
}

const column = (key: string, kind: TableColumnKind, field = key): TableColumn => ({ key, field, kind });
/** A reference, id-list or relations column and its companion `<field>.name`. */
const reference = (field: string, kind: 'reference' | 'idList' | 'entries' = 'reference'): TableColumn[] => [
  column(field, kind),
  column(`${field}.name`, 'companion', field),
];

/** The type columns of each table type (RM-03 § 10), between `revision` and `attributes`. */
export const CATALOG_TABLE_COLUMNS: Readonly<Record<TableCatalogType, readonly TableColumn[]>> = {
  role: [...reference('unitRef'), column('poolLinks', 'json')],
  unit: [...reference('parentRef'), column('external', 'boolean')],
  system: [...reference('ownerRef'), column('url', 'text'), ...reference('dependsOnRefs', 'idList')],
  document: [
    ...reference('ownerRef'),
    column('url', 'text'),
    column('attachment.name', 'attachmentName', 'attachment'),
    column('attachment.size', 'attachmentSize', 'attachment'),
  ],
  position: [...reference('unitRef'), ...reference('roleRefs', 'idList'), column('head', 'boolean')],
  person: reference('positionRefs', 'idList'),
  'risk-scale': ['likelihoodLevels', 'impactLevels', 'bands'].map((key) => column(key, 'json')),
  risk: [
    ...reference('ownerRef'), ...reference('controlRefs', 'idList'), ...reference('scaleRef'),
    ...['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'].map((key) => column(key, 'number')),
    column('assessedOn', 'date'),
  ],
  control: [
    ...reference('ownerRef'),
    ...['kind', 'method', 'frequency'].map((key) => column(key, 'enum')),
    column('key', 'boolean'),
    ...reference('evidenceRefs', 'idList'),
  ],
  kpi: [
    ...reference('ownerRef'),
    column('unit', 'text'),
    ...['target', 'tolerance'].map((key) => column(key, 'number')),
    ...['direction', 'frequency', 'source', 'metric'].map((key) => column(key, 'enum')),
    column('scenario', 'text'),
  ],
  product: [...reference('ownerRef'), ...reference('componentRefs', 'idList')],
  'data-entity': [...reference('ownerRef'), column('dataFields', 'entries'), ...reference('relatesTo', 'entries')],
};

/** A full column list: the envelope, the type columns, then `attributes`. */
function columnsOf(typeColumns: readonly TableColumn[]): readonly TableColumn[] {
  return [
    { key: 'id', field: 'id', kind: 'text' },
    { key: 'name', field: 'name', kind: 'text' },
    { key: 'description', field: 'description', kind: 'text' },
    { key: 'revision', field: 'revision', kind: 'revision' },
    ...typeColumns,
    { key: 'attributes', field: 'attributes', kind: 'json' },
  ];
}

/** What an export could not carry: cells the XLSX writer drops characters from, rows it leaves out. */
export interface TableExportReport {
  /** Cells with characters `escapeXml` drops (XLSX only); the row is still exported. */
  readonly lossy: readonly { readonly id: string; readonly column: string }[];
  /** Cells over 32,767 characters, or nested too deeply to be written (no `length`); their row is not exported (never truncated). */
  readonly tooLong: readonly { readonly id: string; readonly column: string; readonly length?: number }[];
}

/** `TableExportReport` plus the objects a catalog export leaves out (RM-03 § 10). */
export interface CatalogTableReport extends TableExportReport {
  /** Objects of types without a table (those this build does not know): not exported. */
  readonly unknownTypes: number;
  /** Files under `catalog/` excluded at read (`document.problems`): not exported. */
  readonly excluded: number;
}

/** One type's table, or a projection of it: some columns, some rows, in the given order. */
export interface CatalogTableInput {
  readonly type: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
}

export interface CatalogTable extends CatalogTableInput {
  readonly type: TableCatalogType;
  readonly columns: string[];
  readonly rows: CellValue[][];
  readonly report: CatalogTableReport;
}

/** The limit of a spreadsheet cell. */
export const MAX_CELL = 32_767;

/**
 * The cell of a value nested too deeply to be written: longer than any cell, so its row is reported,
 * and marked (a noncharacter first), so that the report gives it no length (#1416).
 * @internal
 */
export const TOO_DEEP = `\uFFFF${'…'.repeat(MAX_CELL)}`;

/** `value` as compact JSON, `TOO_DEEP` when it cannot be written. */
function jsonCell(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return TOO_DEEP;
  }
}

/**
 * `value` as text, handed to `word`. One with no text form (an object with its own `toString`, a list
 * nested past the stack) is `[its JSON]` (#1274): only `String` throws, `word` does not.
 * @internal
 */
export function textForm(value: unknown, word: (text: string) => string = (text) => text): string {
  try {
    return word(String(value));
  } catch {
    return `[${jsonCell(value)}]`;
  }
}

/** The `length` of a too-long cell; none for one holding a value that was never written. @internal */
export const tooLongLength = (cell: string): { length?: number } => (cell.includes(TOO_DEEP) ? {} : { length: cell.length });

/** A stored value as a cell: text and numbers as they are, anything else as compact JSON. */
function plainCell(value: unknown): CellValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return jsonCell(value);
}

function fieldOf(object: CatalogObject, field: string): unknown {
  return Object.hasOwn(object, field) ? object[field] : undefined;
}

/** The lossy and too-long cells of `rows`, and the rows to write: those without a too-long cell. */
export function inspect(input: CatalogTableInput, xlsx: boolean): { rows: (readonly CellValue[])[]; report: TableExportReport } {
  // The sheet of KPI measurements (#964) has no `id` column: a row is told by its `kpi`.
  const idAt = input.columns.indexOf(input.type === 'kpi-observation' ? 'kpi' : 'id');
  const rows: (readonly CellValue[])[] = [];
  const lossy: { id: string; column: string }[] = [];
  const tooLong: { id: string; column: string; length?: number }[] = [];
  for (const row of input.rows) {
    const id = idAt < 0 || row[idAt] === null || row[idAt] === undefined ? '' : String(row[idAt]);
    const long = row.flatMap((cell, at) =>
      typeof cell === 'string' && cell.length > MAX_CELL ? [{ id, column: input.columns[at] ?? '', ...tooLongLength(cell) }] : [],
    );
    if (long.length > 0) {
      tooLong.push(...long);
      continue;
    }
    rows.push(row);
    if (!xlsx) continue;
    row.forEach((cell, at) => {
      if (typeof cell === 'string' && REFUSED_BY_XML.test(cell)) lossy.push({ id, column: input.columns[at] ?? '' });
    });
  }
  return { rows, report: { lossy, tooLong } };
}

/** The objects a catalog export of `document` leaves out: types without a table and files excluded at read. */
export function leftOut(document: ProjectDocument): { unknownTypes: number; excluded: number } {
  const catalog = document.catalog ?? [];
  // A repeated id (RM-01 § 2.3) is reported under its own path but stays loaded: not excluded.
  const loaded = new Set(catalog.map(catalogObjectPath));
  return {
    unknownTypes: catalog.filter((o) => !isTableCatalogType(o.type)).length,
    excluded: (document.problems ?? []).filter((p) => p.file.startsWith('catalog/') && !loaded.has(p.file)).length,
  };
}

/** A `; `-joined list of the names of `ids`, `[id]` for one that names nothing. */
function namesOf(ids: readonly unknown[], name: (id: unknown) => string): string {
  let text = '';
  for (let at = 0; at < ids.length; at++) {
    // `+=`, not `join`: a list of long names stays a rope, never a copy per row. Past 2^24
    // characters the cell is over any limit already, so the rest is not appended.
    if (text.length > 2 ** 24) break;
    text += `${at === 0 ? '' : '; '}${name(ids[at])}`;
  }
  return text;
}

/**
 * The cell of `value` (the stored field) under `column` of a `type` table, as RM-03 § 10 writes it.
 * `name` words one referenced object for a companion, and is given the expected type and the id.
 */
export function tableCell(type: string, column: TableColumn, value: unknown, name: (target: string, id: string) => string): CellValue {
  // #1005 (RM-06 § 3.4): `TRUE` or empty; a value that is neither is its JSON, so it imports back unchanged.
  if (column.field === 'external') return value === true ? true : value === undefined || value === false ? null : jsonCell(value);
  // RM-07 § 12: a `dependsOnRefs` that is not a list of text is its JSON, so it imports back unchanged.
  const dependencies = type === 'system' && column.field === 'dependsOnRefs';
  if (dependencies && column.kind === 'idList' && value !== undefined && !Array.isArray(value)) return jsonCell(value);
  switch (column.kind) {
    case 'companion': {
      const reference = REFERENCE_FIELDS[type]?.[column.field];
      // An entry with no text form names nothing.
      const one = (id: unknown): string => textForm(id, (text) => name(reference?.type ?? '', text));
      if (reference?.many === 'entries') {
        const refs = Array.isArray(value) ? value.map(refOfEntry).filter((id) => typeof id === 'string') : [];
        return refs.length > 0 ? namesOf(refs, one) : null;
      }
      if (reference?.many === true) {
        // RM-07 § 5: only the text entries of a malformed list are references (the other fields word every entry).
        const ids = !Array.isArray(value) ? [] : dependencies || column.field === 'componentRefs' ? value.filter((id) => typeof id === 'string') : value;
        return ids.length > 0 ? namesOf(ids, one) : null;
      }
      return typeof value === 'string' ? one(value) : null;
    }
    case 'idList':
      if (!Array.isArray(value)) return plainCell(value);
      // A list holding something that is not text (a read-only object) is its JSON.
      if (!value.every((id) => typeof id === 'string')) return jsonCell(value);
      return value.length === 0 ? null : formatIdListCell(value as string[]);
    case 'entries': {
      if (value === undefined) return null;
      const [head, rest] = ENTRY_KEYS[column.key]!;
      try {
        return formatEntryLines(value, head, rest) || null;
      } catch {
        return jsonCell(value);
      }
    }
    case 'boolean':
      return value === false ? null : plainCell(value);
    case 'attachmentName':
    case 'attachmentSize': {
      if (typeof value !== 'object' || value === null) return null;
      return plainCell(fieldOf(value as CatalogObject, column.kind === 'attachmentName' ? 'name' : 'size'));
    }
    default:
      return plainCell(value);
  }
}

/**
 * The keys and rows of the objects of `type`, in catalog order, for the given type columns
 * (RM-03 § 10 cells). `catalogTable` and the risk register workbook (#800) share it.
 */
export function tableOf(document: ProjectDocument, type: string, typeColumns: readonly TableColumn[]): { columns: string[]; rows: CellValue[][] } {
  const columns = columnsOf(typeColumns);
  // By `<type>/<id>` in a Map: an id such as `constructor` is an id like any other (#762).
  const names = new Map((document.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o.name]));
  const name = (target: string, id: string): string => names.get(`${target}/${id}`) ?? `[${id}]`;
  const rows = listCatalog(document, { type }).map((object) =>
    columns.map((column) => tableCell(type, column, fieldOf(object, column.field), name)),
  );
  return { columns: columns.map((column) => column.key), rows };
}

/**
 * The table of `type` (RM-03 § 10): the column keys and one row per object, in catalog order.
 * Every object is a row, a too-long one included (`report` says what an export would leave out).
 * Throws `CatalogError` `unknown-type` for a type without a table.
 */
export function catalogTable(document: ProjectDocument, type: string): CatalogTable {
  if (!isTableCatalogType(type)) throw new CatalogError({ reason: 'unknown-type', type });
  const { columns: keys, rows } = tableOf(document, type, CATALOG_TABLE_COLUMNS[type]);
  return { type, columns: keys, rows, report: { ...leftOut(document), ...inspect({ type, columns: keys, rows }, true).report } };
}

/** The table, or a projection of it, as RFC 4180 CSV (`toCsv`, the #743 formula rule unchanged). */
export function catalogTableCsv(table: CatalogTableInput): { text: string; report: TableExportReport } {
  const { rows, report } = inspect(table, false);
  // A boolean (§ 10: `TRUE`) is spelled in the CSV as Excel spells it.
  const text = toCsv(table.columns, rows.map((row) => row.map((cell) => (typeof cell === 'boolean' ? (cell ? 'TRUE' : 'FALSE') : cell))));
  return { text, report };
}

/** The tables, or projections of them, as a workbook: one sheet per entry, named by its type, row 1 its keys. */
export function catalogTableWorkbook(tables: readonly CatalogTableInput[]): { bytes: Uint8Array; report: TableExportReport } {
  const lossy: TableExportReport['lossy'][number][] = [];
  const tooLong: TableExportReport['tooLong'][number][] = [];
  const sheets = tables.map((table) => {
    const { rows, report } = inspect(table, true);
    // Loops, not `push(...list)`: a list of this size overflows the call stack.
    for (const entry of report.lossy) lossy.push(entry);
    for (const entry of report.tooLong) tooLong.push(entry);
    return { name: table.type, headers: table.columns, rows };
  });
  return { bytes: workbook(sheets), report: { lossy, tooLong } };
}

/** The catalog of `document` as a workbook: one sheet per type of `types` (all table types by default). */
export function catalogWorkbook(
  document: ProjectDocument,
  types: readonly string[] = CATALOG_TABLE_TYPES,
): { bytes: Uint8Array; report: CatalogTableReport } {
  const { bytes, report } = catalogTableWorkbook(types.map((type) => catalogTable(document, type)));
  return { bytes, report: { ...leftOut(document), ...report } };
}

/** The table of `type` as CSV: `catalogTableCsv(catalogTable(document, type))`, with what was left out. */
export function catalogCsv(document: ProjectDocument, type: string): { text: string; report: CatalogTableReport } {
  const { text, report } = catalogTableCsv(catalogTable(document, type));
  return { text, report: { ...leftOut(document), ...report } };
}
