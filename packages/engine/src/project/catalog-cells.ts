/**
 * The cell parser of the catalog sheets (#822, RM-03 § 10 "Import"), shared by the import and the
 * table editors of #805 and #811. Its own module, light on imports, because the package entry
 * (`@lila-modeler/engine`, the simulation worker's import) exports it.
 */
import { csvUnprefix } from '../csv.js';
import type { ReadCell } from '../xlsx-read.js';
import type { CatalogAttribute } from './catalog.js';

/**
 * `TableColumnKind` of `catalog-table.ts`, repeated here (the same union, so the two are one type to
 * TypeScript): importing that module would pull the catalog operations into the package entry.
 */
type TableColumnKind =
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

/** A cell parsed for its column: the value (`undefined` = absent), or why the cell is refused. */
export type ParsedCatalogCell =
  | { readonly value: unknown }
  | { readonly reason: 'cell-type' | 'invalid'; readonly message: string };

export interface ParseCatalogCellOptions {
  readonly format: 'xlsx' | 'csv';
  /** The cell is date-typed in the workbook (`ReadSheet.dates`). */
  readonly date?: boolean | undefined;
  /** The column key, for messages; `attributes` also gets its shape checked. */
  readonly key?: string | undefined;
}

const ATTRIBUTES_SHAPE = '"attributes" must be a list of { "name", "value" } text pairs.';

/** The text of a cell: a CSV's `'` prefix undone (`csvUnprefix`), numbers and booleans as their canonical text. */
function textOf(cell: ReadCell | undefined, format: 'xlsx' | 'csv'): string | undefined {
  if (cell === null || cell === undefined) return undefined;
  if (typeof cell === 'number') return String(cell);
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  const text = format === 'csv' ? csvUnprefix(cell) : cell;
  return text === '' ? undefined : text;
}

function attributesOf(value: unknown): readonly CatalogAttribute[] | null {
  if (!Array.isArray(value)) return null;
  const out: CatalogAttribute[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
    const name: unknown = Object.hasOwn(entry, 'name') ? (entry as { name: unknown }).name : undefined;
    const text: unknown = Object.hasOwn(entry, 'value') ? (entry as { value: unknown }).value : undefined;
    if (typeof name !== 'string' || typeof text !== 'string') return null;
    out.push({ name, value: text });
  }
  return out;
}

/**
 * One cell parsed as a column of `kind` takes it (RM-03 § 10, "Import"). Empty is absent for every
 * kind (an empty list too, RM-03 § 2.6); a date-typed cell is refused (`cell-type`) wherever text or
 * an id is expected; a numeric or boolean cell in a text column is its canonical text (`7`, `0.5`,
 * `TRUE`). Companion and attachment cells are read as text, never as a value to write. A CSV cell
 * first loses the `'` its export added (`csvUnprefix`).
 */
export function parseCatalogCell(kind: TableColumnKind, cell: ReadCell | undefined, options: ParseCatalogCellOptions): ParsedCatalogCell {
  const key = options.key ?? kind;
  const dateRefused = { reason: 'cell-type', message: `"${key}" holds a spreadsheet date; write it as text.` } as const;
  const text = textOf(cell, options.format);
  switch (kind) {
    case 'text':
    case 'companion':
    case 'attachmentName':
      if (options.date === true && kind === 'text') return dateRefused;
      return { value: text };
    case 'reference': {
      if (options.date === true) return dateRefused;
      const id = text?.trim();
      return { value: id === '' ? undefined : id };
    }
    case 'json': {
      if (typeof cell === 'number' || typeof cell === 'boolean' || options.date === true) {
        return { reason: 'cell-type', message: `"${key}" must be JSON text, not a number or a date.` };
      }
      if (text === undefined) return { value: undefined };
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return { reason: 'invalid', message: key === 'attributes' ? ATTRIBUTES_SHAPE : `"${key}" must be JSON text.` };
      }
      if (key === 'attributes') {
        const attributes = attributesOf(value);
        if (attributes === null) return { reason: 'invalid', message: ATTRIBUTES_SHAPE };
        value = attributes;
      }
      return { value: Array.isArray(value) && value.length === 0 ? undefined : value };
    }
    case 'revision':
    case 'attachmentSize': {
      if (options.date === true) return dateRefused;
      if (text === undefined) return { value: undefined };
      const number = typeof cell === 'number' ? cell : /^\s*[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?\s*$/i.test(text) ? Number(text) : Number.NaN;
      if (!Number.isFinite(number)) return { reason: 'cell-type', message: `"${key}" must be a number.` };
      if (kind === 'revision' && !Number.isSafeInteger(number)) return { reason: 'cell-type', message: `"${key}" must be a whole number.` };
      return { value: number };
    }
    case 'idList':
    case 'boolean':
    case 'number':
    case 'date':
    case 'enum':
      // No type of this build has such a column, and the table does not write them per RM-03 § 10 yet:
      // refused rather than decoded in a way the export may not match (#822 follow-up).
      return { reason: 'invalid', message: `"${key}" is a ${kind} column, which this build cannot import yet.` };
  }
}
