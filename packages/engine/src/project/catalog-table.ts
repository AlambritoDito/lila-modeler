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
import { toCsv } from '../csv.js';
import { workbook, type CellValue } from '../xlsx.js';
import { catalogObjectPath, isCatalogId, type CatalogObject } from './catalog.js';
import { CatalogError, listCatalog } from './catalog-ops.js';
import type { ProjectDocument } from './types.js';
import { REFERENCE_FIELDS } from './usage.js';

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
  | 'enum';

/** One column: its key in row 1, the stored field it reads, and how the cell is written. */
export interface TableColumn {
  readonly key: string;
  readonly field: string;
  readonly kind: TableColumnKind;
}

/** The types that have a table: a tab, a sheet, an export and an import. Positions and persons have none yet. */
export const CATALOG_TABLE_TYPES = ['role', 'unit', 'system', 'document'] as const;
export type TableCatalogType = (typeof CATALOG_TABLE_TYPES)[number];

export function isTableCatalogType(value: unknown): value is TableCatalogType {
  return typeof value === 'string' && (CATALOG_TABLE_TYPES as readonly string[]).includes(value);
}

/** The type columns of each table type (RM-03 § 10), between `revision` and `attributes`. */
export const CATALOG_TABLE_COLUMNS: Readonly<Record<TableCatalogType, readonly TableColumn[]>> = {
  role: [
    { key: 'unitRef', field: 'unitRef', kind: 'reference' },
    { key: 'unitRef.name', field: 'unitRef', kind: 'companion' },
  ],
  unit: [
    { key: 'parentRef', field: 'parentRef', kind: 'reference' },
    { key: 'parentRef.name', field: 'parentRef', kind: 'companion' },
  ],
  system: [
    { key: 'ownerRef', field: 'ownerRef', kind: 'reference' },
    { key: 'ownerRef.name', field: 'ownerRef', kind: 'companion' },
    { key: 'url', field: 'url', kind: 'text' },
  ],
  document: [
    { key: 'ownerRef', field: 'ownerRef', kind: 'reference' },
    { key: 'ownerRef.name', field: 'ownerRef', kind: 'companion' },
    { key: 'url', field: 'url', kind: 'text' },
    { key: 'attachment.name', field: 'attachment', kind: 'attachmentName' },
    { key: 'attachment.size', field: 'attachment', kind: 'attachmentSize' },
  ],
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
  /** Cells over 32,767 characters; their row is not exported (never truncated). */
  readonly tooLong: readonly { readonly id: string; readonly column: string; readonly length: number }[];
}

/** `TableExportReport` plus the objects a catalog export leaves out (RM-03 § 10). */
export interface CatalogTableReport extends TableExportReport {
  /** Objects of types without a table (`CATALOG_TABLE_TYPES`): not exported. */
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

/** The characters `escapeXml` (`xlsx.ts`, #744) drops: keep the two in step. */
export const DROPPED_BY_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿\p{Cs}]/u;

/** A stored value as a cell: text and numbers as they are, anything else as compact JSON. */
function plainCell(value: unknown): CellValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return JSON.stringify(value);
}

function fieldOf(object: CatalogObject, field: string): unknown {
  return Object.hasOwn(object, field) ? object[field] : undefined;
}

/** The lossy and too-long cells of `rows`, and the rows to write: those without a too-long cell. */
export function inspect(input: CatalogTableInput, xlsx: boolean): { rows: (readonly CellValue[])[]; report: TableExportReport } {
  const idAt = input.columns.indexOf('id');
  const rows: (readonly CellValue[])[] = [];
  const lossy: { id: string; column: string }[] = [];
  const tooLong: { id: string; column: string; length: number }[] = [];
  for (const row of input.rows) {
    const id = idAt < 0 || row[idAt] === null || row[idAt] === undefined ? '' : String(row[idAt]);
    const long = row.flatMap((cell, at) =>
      typeof cell === 'string' && cell.length > MAX_CELL ? [{ id, column: input.columns[at] ?? '', length: cell.length }] : [],
    );
    if (long.length > 0) {
      tooLong.push(...long);
      continue;
    }
    rows.push(row);
    if (!xlsx) continue;
    row.forEach((cell, at) => {
      if (typeof cell === 'string' && DROPPED_BY_XML.test(cell)) lossy.push({ id, column: input.columns[at] ?? '' });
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
 * The keys and rows of the objects of `type`, in catalog order, for the given type columns
 * (RM-03 § 10 cells). `catalogTable` and the risk register workbook (#800) share it.
 */
export function tableOf(document: ProjectDocument, type: string, typeColumns: readonly TableColumn[]): { columns: string[]; rows: CellValue[][] } {
  const columns = columnsOf(typeColumns);
  // By `<type>/<id>` in a Map: an id such as `constructor` is an id like any other (#762).
  const names = new Map((document.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o.name]));
  const rows = listCatalog(document, { type }).map((object) =>
    columns.map((column): CellValue => {
      const value = fieldOf(object, column.field);
      switch (column.kind) {
        case 'companion': {
          const reference = REFERENCE_FIELDS[type]?.[column.field];
          const name = (id: unknown): string => names.get(`${reference?.type}/${String(id)}`) ?? `[${String(id)}]`;
          if (reference?.many === true) return Array.isArray(value) && value.length > 0 ? namesOf(value, name) : null;
          return typeof value === 'string' ? name(value) : null;
        }
        case 'idList':
          if (!Array.isArray(value)) return plainCell(value);
          if (value.length === 0) return null;
          return value.every(isCatalogId) ? value.join('; ') : JSON.stringify(value);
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
    }),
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
  // No catalog column holds a boolean yet; when one does (§ 10: `TRUE`), the CSV spells it as Excel does.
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
