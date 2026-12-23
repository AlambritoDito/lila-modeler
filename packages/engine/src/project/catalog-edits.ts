/**
 * Cell edits of the catalog table (#805, RM-03 § 10): which cells of an object may be typed into,
 * how a typed cell becomes a field, and how several typed cells become one atomic catalog operation
 * (ROADMAP § 3: a multi-cell edit applies whole or not at all, every refused cell named).
 *
 * A thin layer over #820 and #822: the columns are `CATALOG_TABLE_COLUMNS`, a cell is parsed by
 * `parseCatalogCell`, compared with the stored value by #822's no-op rule, and the changed objects
 * go to `applyCatalogBatch` as one batch (revisions, field rules, cycles, added references). Pure;
 * ids are looked up in `Map`s only (#762).
 */
import { parseCatalogCell } from './catalog-cells.js';
import { applyCatalogBatch, type CatalogBatchRow, type CatalogImportReason } from './catalog-import.js';
import { compareCatalogObjects, hasMalformedDependsOn, hasMalformedExternal, isEditableCatalogObject, type CatalogObject, type KnownCatalogType } from './catalog.js';
import { CatalogError, type CatalogChange, type CatalogFields } from './catalog-ops.js';
import { CATALOG_TABLE_COLUMNS, isTableCatalogType, tableCell, type TableColumn } from './catalog-table.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, REFERENCE_FIELDS } from './usage.js';

/** Why a column cannot be typed into. */
export type CatalogColumnToken = 'identity' | 'companion' | 'attachment' | 'edit-in-panel' | 'read-only';

/** One column of an object's row: whether it can be typed into, and why not. */
export interface CatalogColumn {
  readonly key: string;
  readonly editable: boolean;
  /** For the companion (`<field>.name`) of a single reference: that field, edited through a picker (#809). */
  readonly field?: string;
  /**
   * For the companion of a list of ids: the list's field. A one-object picker must not write it. The
   * companion of a list of entries (`relatesTo.name`) has neither: the list is edited as text in its own cell.
   */
  readonly listField?: string;
  readonly reason?: CatalogColumnToken;
}

/** One typed cell: the object, the revision it was read at, the column key and its text. */
export interface CatalogEdit {
  readonly type: string;
  readonly id: string;
  readonly baseRevision: number;
  readonly key: string;
  readonly text: string;
}

/** A parsed cell: the field value (`null` = absent), or why the cell is refused. */
export type ParsedCatalogEdit =
  | { readonly value: unknown }
  | { readonly reason: 'cell-type' | 'invalid' | 'duplicate-reference'; readonly message: string }
  | { readonly reason: 'read-only-column'; readonly token: CatalogColumnToken; readonly message: string };

/** A refused cell (`index` into the edits). `token` is set for `read-only-column`. */
export interface CatalogEditRefusal {
  readonly index: number;
  readonly type: string;
  readonly id: string;
  readonly key: string;
  readonly reason: CatalogImportReason | 'read-only-column';
  readonly token?: CatalogColumnToken;
  readonly message: string;
}

export interface CatalogEditsResult {
  /** The document after the edit; the input itself when nothing changed or anything was refused. */
  readonly document: ProjectDocument;
  readonly changed: boolean;
  /** One change for the whole edit: one undo entry (`recordCatalogChange`). */
  readonly change: CatalogChange;
  /** Every refused cell, in edit order; empty when the edit applied. */
  readonly refusals: readonly CatalogEditRefusal[];
}

/** Every column of `type`, in #820's order: the envelope, `CATALOG_TABLE_COLUMNS[type]`, `attributes`. */
function tableColumns(type: string): readonly TableColumn[] {
  return [
    { key: 'id', field: 'id', kind: 'text' },
    { key: 'name', field: 'name', kind: 'text' },
    { key: 'description', field: 'description', kind: 'text' },
    { key: 'revision', field: 'revision', kind: 'revision' },
    ...(isTableCatalogType(type) ? CATALOG_TABLE_COLUMNS[type] : []),
    { key: 'attributes', field: 'attributes', kind: 'json' },
  ];
}

function columnOf(type: string, column: TableColumn, readOnly: boolean): CatalogColumn {
  if (readOnly) return { key: column.key, editable: false, reason: 'read-only' };
  if (column.key === 'id' || column.kind === 'revision') return { key: column.key, editable: false, reason: 'identity' };
  if (column.kind === 'companion') {
    const many = REFERENCE_FIELDS[type]?.[column.field]?.many;
    return { key: column.key, editable: false, ...(many === 'entries' ? {} : many === true ? { listField: column.field } : { field: column.field }), reason: 'companion' };
  }
  if (column.kind === 'attachmentName' || column.kind === 'attachmentSize') return { key: column.key, editable: false, reason: 'attachment' };
  if (column.key === 'attributes') return { key: column.key, editable: false, reason: 'edit-in-panel' };
  return { key: column.key, editable: true };
}

/**
 * The columns of `object`'s row (RM-03 § 10), in #820's order, with whether each can be typed into.
 * `id` and `revision` are `identity`; companions are edited through their reference (`companion`);
 * `attachment.*` is `attachment` (RM-04); `attributes` is `edit-in-panel`. An object this build
 * cannot change (`isEditableCatalogObject`) is read-only: every column `read-only`.
 */
export function catalogColumns(object: CatalogObject): CatalogColumn[] {
  const readOnly = !isEditableCatalogObject(object);
  return tableColumns(object.type).map((column) => columnOf(object.type, column, readOnly));
}

function fieldOf(object: object, field: string): unknown {
  return Object.hasOwn(object, field) ? (object as Record<string, unknown>)[field] : undefined;
}

/**
 * The cell of `object` under `key` as text, as #820's table writes it: absent is `''`, a number its
 * decimal text, `true` is `TRUE`, a list of ids joined by `; `, JSON compact. No formula prefix
 * (that is CSV's and the clipboard's). A companion needs the catalog to name its targets, so here
 * each is `[<id>]`, as the table writes an unresolved one; take the table's cell to show it. `''`
 * for a key the type does not have.
 */
export function formatCatalogCell(object: CatalogObject, key: string): string {
  const column = tableColumns(object.type).find((c) => c.key === key);
  if (column === undefined) return '';
  const cell = tableCell(object.type, column, fieldOf(object, column.field), (_type, id) => `[${id}]`);
  return cell === null ? '' : typeof cell === 'boolean' ? (cell ? 'TRUE' : 'FALSE') : String(cell);
}

const NAME_EMPTY = new CatalogError({ reason: 'invalid', detail: '"name" must be text that is not empty.' }).message;

/**
 * One typed cell of `object` parsed (RM-03 § 10): `read-only-column` with its token for a column
 * that is not typed into; an empty cell in `description`, `url` or a reference is `null` (the field
 * becomes absent, as in every other column) and in `name` is refused `invalid`; otherwise #822's `parseCatalogCell`. Never
 * coerces: a name in a reference cell is refused by the id grammar when written, never resolved.
 */
export function parseCatalogEdit(object: CatalogObject, key: string, text: string): ParsedCatalogEdit {
  const column = tableColumns(object.type).find((c) => c.key === key);
  if (column === undefined) return { reason: 'invalid', message: `a ${object.type} has no column "${key}".` };
  const shape = columnOf(object.type, column, !isEditableCatalogObject(object));
  if (!shape.editable) {
    return { reason: 'read-only-column', token: shape.reason!, message: `"${key}" of ${object.type}/${object.id} cannot be typed into (${shape.reason!}).` };
  }
  const parsed = parseCatalogCell(column.kind, text, { format: 'xlsx', key });
  if ('reason' in parsed) return parsed;
  if (parsed.value === undefined) return key === 'name' ? { reason: 'invalid', message: NAME_EMPTY } : { value: null };
  return parsed;
}

/** #822's no-op rule: the cell's parse equals the parse of the cell written for the stored value. */
function unchanged(object: CatalogObject, key: string, value: unknown): boolean {
  // #1005: a malformed `external` shown as `1` is not the boolean: only its own text changes nothing.
  if (key === 'external' && hasMalformedExternal(object)) return false;
  if (key === 'dependsOnRefs' && hasMalformedDependsOn(object)) return false;
  const stored = parseCatalogEdit(object, key, formatCatalogCell(object, key));
  // A stored form the parser refuses (a repeated id) equals only its own text, taken care of before.
  return 'value' in stored && JSON.stringify(stored.value) === JSON.stringify(value);
}

/**
 * Applies typed cells as one catalog operation (RM-03 § 10, ROADMAP § 3). Cells of one object merge
 * into one row (one revision step, RM-01 § 5.4); a cell equal to what is stored is left out (#822's
 * no-op rule), and an edit of only such cells returns the input document. The rows go to
 * `applyCatalogBatch` as one batch. Atomic: with any refused cell, nothing applies and every refused
 * cell is listed, in edit order; a batch refusal about one column maps to that cell, one about the
 * whole object to each of its cells.
 */
export function applyCatalogEdits(document: ProjectDocument, edits: readonly CatalogEdit[]): CatalogEditsResult {
  const objects = new Map((document.catalog ?? []).map((o) => [catalogKey(o), o]));
  const refusals: CatalogEditRefusal[] = [];
  const refuse = (index: number, reason: CatalogEditRefusal['reason'], message: string, token?: CatalogColumnToken): void => {
    const { type, id, key } = edits[index]!;
    refusals.push({ index, type, id, key, reason, ...(token === undefined ? {} : { token }), message });
  };
  interface Row {
    readonly object: CatalogObject;
    readonly baseRevision: number;
    /** Edit indexes of the cells sent to the batch, and the field values they set. */
    readonly cells: { readonly index: number; readonly key: string }[];
    readonly changes: Map<string, unknown>;
  }
  const rows = new Map<string, Row>();
  const columnFields = new Map<string, string>();

  edits.forEach((edit, index) => {
    const key = `${edit.type}/${edit.id}`;
    const object = objects.get(key);
    if (object === undefined) return refuse(index, 'unknown-id', new CatalogError({ reason: 'no-object', id: edit.id, type: edit.type }).message);
    if (!isEditableCatalogObject(object)) return refuse(index, 'read-only', new CatalogError({ reason: 'read-only', type: object.type, id: object.id }).message);
    // The text the cell already shows changes nothing, whatever the stored form is (RM-03 § 10).
    const shown = edit.text === formatCatalogCell(object, edit.key) && catalogColumns(object).some((c) => c.key === edit.key && c.editable);
    const parsed = shown ? { value: undefined } : parseCatalogEdit(object, edit.key, edit.text);
    if ('reason' in parsed) return refuse(index, parsed.reason, parsed.message, 'token' in parsed ? parsed.token : undefined);
    let row = rows.get(key);
    if (row === undefined) {
      row = { object, baseRevision: edit.baseRevision, cells: [], changes: new Map() };
      rows.set(key, row);
    } else if (row.baseRevision !== edit.baseRevision) {
      return refuse(index, 'revision', `the edits of ${key} were read at different revisions (${row.baseRevision} and ${edit.baseRevision}).`);
    }
    const field = tableColumns(object.type).find((c) => c.key === edit.key)!.field;
    columnFields.set(edit.key, field);
    row.cells.push({ index, key: edit.key });
    if (shown || unchanged(object, edit.key, parsed.value)) row.changes.delete(field);
    else row.changes.set(field, parsed.value);
  });

  // Catalog order, so the batch lists `updated` in catalog order (type, then id).
  const sent = [...rows.values()].filter((r) => r.changes.size > 0).sort((a, b) => compareCatalogObjects(a.object, b.object));
  const batchRows: CatalogBatchRow[] = sent.map((r, at) => ({
    sheet: 'table',
    row: at,
    type: r.object.type as KnownCatalogType,
    action: 'update',
    id: r.object.id,
    baseRevision: r.baseRevision,
    fields: [...r.changes.keys()],
    changes: Object.fromEntries(r.changes) as CatalogFields,
  }));
  const result = applyCatalogBatch(document, batchRows);
  for (const refused of result.refused) {
    const row = sent[refused.row]!;
    const own = row.cells.filter((c) => refused.column !== undefined && (c.key === refused.column || columnFields.get(c.key) === refused.column));
    for (const cell of own.length > 0 ? own : row.cells) refuse(cell.index, refused.reason, refused.message);
  }

  if (refusals.length > 0) {
    refusals.sort((a, b) => a.index - b.index);
    const empty: CatalogChange = { created: [], updated: [], deleted: [], processes: [], wouldUpgrade: false };
    return { document, changed: false, change: empty, refusals };
  }
  return { document: result.document, changed: result.document !== document, change: result.change, refusals };
}
