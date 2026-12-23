/**
 * The element table of a process (#821, ADONIS "tabular editor" / "textual view"): one row per
 * element the process document has a section for, in the document's own order and built by the
 * same walk (`build`), so the table and the document cannot disagree. Lists stay arrays in the
 * rows; they are joined only by `elementTableCells`, for the CSV and XLSX writers.
 *
 * Cell conventions of RM-03 § 10 (`docs/CATALOG_TYPES.md`): a reference column holds the ids
 * joined by `; `, its companion `<column>.name` the names, an unresolved id as `[id]`.
 *
 * Pure: no `node:*`, no clock.
 */
import { REFUSED_BY_XML } from './format.js';
import { OBJECT_LISTS, REF_KINDS, type ObjectReference, type RefKind } from './bpmn/annotate.js';
import { toCsv } from './csv.js';
import { build, type ProcessDocumentInput } from './process-document.js';
import { isSilentWhenAbsent } from './project/catalog.js';
import type { TableExportReport } from './project/catalog-table.js';
import { collapseSpace } from './bpmn/ids.js';
import { attributesOf, markupOf } from './project/process-tree.js';
import { expectedTypeOf } from './project/usage.js';
import { workbook, type SheetSpec } from './xlsx.js';

/** The ids of one reference column of a row and their names, in file order. */
export interface ElementRefs {
  readonly ids: readonly string[];
  /** One per id: the catalog name, `[id]` when it resolves to nothing, the id itself without a catalog. */
  readonly names: readonly string[];
}

/** An outgoing `bpmn:sequenceFlow` of a row's element, as the model has it (not the simulation's flattened graph). */
export interface ElementNext {
  /** The flow's name; `null` when it has none. */
  readonly flow: string | null;
  /** The target's BPMN id (`targetRef`). */
  readonly target: string;
  /** The target's name, its id when it has none, `[id]` when no element of the model has that id. */
  readonly targetName: string;
  /** The flow is the `default` of its source (gateway or activity). */
  readonly isDefault: boolean;
}

/**
 * The sequence flows of `xml` by `sourceRef`, each source's in document order (#821). A pattern over
 * the XML, as `callActivitiesOf`, so it is synchronous and blind to how the parser flattens
 * sub-processes: a flow into a sub-process targets the sub-process, one out of it starts there.
 * Message flows are not sequence flows and are not listed.
 */
export function sequenceFlowsOf(xml: string): ReadonlyMap<string, readonly ElementNext[]> {
  // Processing instructions hold no elements. Below, a tag attempt stops at the next `<`, also inside
  // a quoted value, so the scan is linear on any text (a failed attempt never runs to the end).
  // ponytail: an attribute with a literal `<` (not well-formed XML) hides its tag; parse the model if that matters.
  const markup = markupOf(xml).replace(/<\?[\s\S]*?\?>/g, '');
  // Every element with an id, the first one when an id repeats: names and `default` flows.
  const elements = new Map<string, Map<string, string>>();
  for (const [tag] of markup.matchAll(/<(?![/?!])(?:[\w.-]+:)?[\w.-]+(?:[^<>"']|"[^"<]*"|'[^'<]*')*>/g)) {
    const attributes = attributesOf(tag);
    const id = attributes.get('id');
    if (id !== undefined && !elements.has(id)) elements.set(id, attributes);
  }
  const bySource = new Map<string, ElementNext[]>();
  for (const [tag] of markup.matchAll(/<(?:[\w.-]+:)?sequenceFlow\b(?:[^<>"']|"[^"<]*"|'[^'<]*')*>/g)) {
    const attributes = attributesOf(tag);
    // A reference may have white space around the id, which the reader collapses too (#1316).
    const from = attributes.get('sourceRef');
    if (from === undefined) continue;
    const source = collapseSpace(from);
    const target = collapseSpace(attributes.get('targetRef') ?? '');
    const name = attributes.get('name') ?? '';
    const targetName = elements.get(target)?.get('name') ?? '';
    const id = attributes.get('id');
    const list = bySource.get(source) ?? [];
    list.push({
      flow: name === '' ? null : name,
      target,
      targetName: !elements.has(target) ? `[${target}]` : targetName === '' ? target : targetName,
      isDefault: id !== undefined && collapseSpace(elements.get(source)?.get('default') ?? '') === id,
    });
    bySource.set(source, list);
  }
  return bySource;
}

/** What a call activity calls: the process it resolves to, or its `calledElement` text (`''` when absent) when none. */
export type ElementCall = { readonly slug: string; readonly name: string } | { readonly calledElement: string };

export const RACI_KEYS = ['R', 'A', 'C', 'I'] as const;

/** One element of a process. */
export interface ElementRow {
  /** The process's slug. */
  readonly process: string;
  readonly id: string;
  /** The element's heading in the document: its name, or its id when it has none. */
  readonly name: string;
  /** The BPMN local name (`task`, `callActivity`, `exclusiveGateway`), or the IR category without types. */
  readonly type: string;
  readonly lane?: string;
  readonly subprocess?: string;
  /** For a boundary event, the name of the element it is attached to. */
  readonly attachedTo?: string;
  readonly documentation?: string;
  readonly R: ElementRefs;
  readonly A: ElementRefs;
  readonly C: ElementRefs;
  readonly I: ElementRefs;
  readonly systemRef: ElementRefs;
  readonly documentRef: ElementRefs;
  readonly riskRef: ElementRefs;
  readonly controlRef: ElementRefs;
  readonly kpiRef: ElementRefs;
  readonly input: ElementRefs;
  readonly output: ElementRefs;
  /** What the element uses and makes (RM-08 § 11): ids are `<type>/<id>`. Only on a row that has any. */
  readonly uses?: ElementRefs;
  readonly makes?: ElementRefs;
  /** `null` for an element that is not a call activity. */
  readonly calls: ElementCall | null;
  readonly next: readonly ElementNext[];
  readonly attributes: readonly { readonly name: string; readonly value: string }[];
}

export interface ElementTable {
  /** The keys of the flattened cells (`elementTableCells`), in order. */
  readonly columns: readonly string[];
  readonly rows: readonly ElementRow[];
}

export interface ElementTableContext {
  readonly process: { readonly id?: string | undefined; readonly slug: string; readonly name: string };
  /**
   * The catalog of a version 3 repository; absent for a version 1 or 2 project, whose references
   * then read as their ids, unmarked (as in the process document).
   */
  readonly catalog?: readonly { readonly type: string; readonly id: string; readonly name: string }[] | undefined;
  /** What the call activity `elementId` calls; `null` for any other element. */
  readonly calls?: ((elementId: string) => ElementCall | null) | undefined;
  /** The model's XML (the one `input` was parsed from): `next` reads its sequence flows (`sequenceFlowsOf`). */
  readonly xml: string;
}

/** The flattened columns, in order (RM-03 § 10 companions after each reference column). */
export const ELEMENT_TABLE_COLUMNS: readonly string[] = [
  'process', 'id', 'name', 'type', 'lane', 'subprocess', 'documentation',
  ...RACI_KEYS.flatMap((key) => [key, `${key}.name`]),
  ...REF_KINDS.flatMap((kind) => [kind, `${kind}.name`]),
  'calls', 'next', 'attributes',
];

/** `uses`, `uses.name`, `makes`, `makes.name`: the four together, only in a table where some row has one. */
const OBJECT_COLUMNS = OBJECT_LISTS.flatMap((list) => [list, `${list}.name`]);

/** The columns of a table with `rows`: `ELEMENT_TABLE_COLUMNS`, with `OBJECT_COLUMNS` after `output.name`. */
export function elementTableColumns(rows: readonly ElementRow[]): readonly string[] {
  if (!rows.some((row) => row.uses !== undefined || row.makes !== undefined)) return ELEMENT_TABLE_COLUMNS;
  const at = ELEMENT_TABLE_COLUMNS.indexOf('output.name') + 1;
  return [...ELEMENT_TABLE_COLUMNS.slice(0, at), ...OBJECT_COLUMNS, ...ELEMENT_TABLE_COLUMNS.slice(at)];
}

/**
 * The element table of one process: one row per section of its process document, in that order.
 * `input` is the process document's input; only its model, annotations and lanes matter here.
 */
export function elementTable(input: ProcessDocumentInput, context: ElementTableContext): ElementTable {
  // Names by type, then id: one Map per call, never a lookup on a plain object (#762).
  const byType = new Map<string, Map<string, string>>();
  for (const object of context.catalog ?? []) {
    let ofType = byType.get(object.type);
    if (ofType === undefined) byType.set(object.type, (ofType = new Map()));
    if (!ofType.has(object.id)) ofType.set(object.id, object.name);
  }
  const refs = (kind: RefKind | 'responsibility', ids: readonly string[]): ElementRefs => {
    if (context.catalog === undefined) return { ids, names: ids };
    const type = expectedTypeOf({ kind })!;
    const ofType = byType.get(type);
    // As the document's `catalogName`: the absence of a whole type may say nothing (`isSilentWhenAbsent`).
    if (ofType === undefined && isSilentWhenAbsent(type)) return { ids, names: ids };
    return { ids, names: ids.map((id) => ofType?.get(id) ?? `[${id}]`) };
  };
  /** Each `type` and `ref` once, in file order, without an empty `ref`; `undefined` when none is left. */
  const objects = (list: readonly ObjectReference[] = []): ElementRefs | undefined => {
    const once = new Map(list.filter(({ ref }) => ref !== '').map((o) => [JSON.stringify([o.type, o.ref]), o]));
    if (once.size === 0) return undefined;
    const ids = [...once.values()].map(({ type, ref }) => `${type}/${ref}`);
    // No id of an unknown type is in the catalog under `<type>/<ref>`: only products and data entities resolve.
    const names = context.catalog === undefined ? ids : [...once.values()].map(({ type, ref }, i) =>
      (expectedTypeOf({ kind: 'uses', type }) === undefined ? undefined : byType.get(type)?.get(ref)) ?? `[${ids[i]!}]`);
    return { ids, names };
  };
  const flows = sequenceFlowsOf(context.xml);

  const rows: ElementRow[] = [];
  build(input, (row, details) => {
    const raci = (key: string): ElementRefs =>
      refs('responsibility', row.responsibilities.filter((r) => r.type === key).map((r) => r.roleRef));
    const own = (kind: RefKind): ElementRefs => refs(kind, Object.hasOwn(details.refs, kind) ? details.refs[kind]! : []);
    const uses = objects(details.uses);
    const makes = objects(details.makes);
    rows.push({
      process: context.process.slug,
      id: row.id,
      name: row.name,
      type: details.type,
      ...(row.lane === undefined ? {} : { lane: row.lane }),
      ...(details.subprocess === undefined ? {} : { subprocess: details.subprocess }),
      ...(details.attachedTo === undefined ? {} : { attachedTo: details.attachedTo }),
      ...(details.documentation === undefined ? {} : { documentation: details.documentation }),
      R: raci('R'), A: raci('A'), C: raci('C'), I: raci('I'),
      systemRef: own('systemRef'), documentRef: own('documentRef'), riskRef: own('riskRef'), controlRef: own('controlRef'),
      kpiRef: own('kpiRef'), input: own('input'), output: own('output'),
      ...(uses === undefined ? {} : { uses }), ...(makes === undefined ? {} : { makes }),
      calls: context.calls?.(row.id) ?? null,
      next: flows.get(row.id) ?? [],
      attributes: details.attributes,
    });
  });
  return { columns: elementTableColumns(rows), rows };
}

const joined = (values: readonly string[]): string | null => (values.length === 0 ? null : values.join('; '));

/** The rows as the cells of `columns` (all text, so `CellValue`s): lists joined by `; `, `null` for what is absent or empty. */
export function elementTableCells(table: ElementTable): (string | null)[][] {
  const lists = table.columns.includes('uses') ? OBJECT_LISTS : [];
  return table.rows.map((row) => [
    row.process, row.id, row.name, row.type, row.lane ?? null, row.subprocess ?? null, row.documentation ?? null,
    ...[...RACI_KEYS, ...REF_KINDS].flatMap((key) => [joined(row[key].ids), joined(row[key].names)]),
    ...lists.flatMap((list) => [joined(row[list]?.ids ?? []), joined(row[list]?.names ?? [])]),
    row.calls === null ? null : 'slug' in row.calls ? row.calls.slug : row.calls.calledElement === '' ? null : `[${row.calls.calledElement}]`,
    joined(row.next.map((n) => `${n.flow === null ? '' : `${n.flow} → `}${n.targetName}${n.isDefault ? ' (default)' : ''}`)),
    row.attributes.length === 0 ? null : JSON.stringify(row.attributes.map(({ name, value }) => ({ name, value }))),
  ]);
}

/** The processes a repository table could not read (`repositoryElementTable`). */
export interface UnreadableProcess {
  readonly slug: string;
  readonly id?: string;
  readonly name: string;
  readonly message: string;
}

const CELL_LIMIT = 32_767;

/** The cells to export and the report; `xlsx` decides whether dropped characters are lossy. */
function exported(table: ElementTable, xlsx: boolean): { rows: (string | null)[][]; report: TableExportReport } {
  const lossy: { id: string; column: string }[] = [];
  const tooLong: { id: string; column: string; length: number }[] = [];
  const rows = elementTableCells(table).filter((cells, index) => {
    // `<process>/<id>`: element ids repeat across the processes of a repository.
    const id = `${table.rows[index]!.process}/${table.rows[index]!.id}`;
    const long = cells.flatMap((cell, column) =>
      typeof cell === 'string' && cell.length > CELL_LIMIT ? [{ id, column: table.columns[column]!, length: cell.length }] : []);
    if (long.length > 0) {
      tooLong.push(...long);
      return false;
    }
    if (xlsx) cells.forEach((cell, column) => {
      if (typeof cell === 'string' && REFUSED_BY_XML.test(cell)) lossy.push({ id, column: table.columns[column]! });
    });
    return true;
  });
  return { rows, report: { lossy, tooLong } };
}

/** The table as RFC 4180 CSV, through `toCsv` (formula-looking text gets a leading `'`, #743). */
export function elementTableCsv(table: ElementTable): { text: string; report: TableExportReport } {
  const { rows, report } = exported(table, false);
  return { text: toCsv(table.columns, rows), report };
}

/** The table as a workbook: sheet `elements`, then `unreadable` (slug, id, name, message) when some process was. */
export function elementTableWorkbook(
  table: ElementTable & { readonly unreadable?: readonly UnreadableProcess[] },
): { bytes: Uint8Array; report: TableExportReport } {
  const { rows, report } = exported(table, true);
  const sheets: SheetSpec[] = [{ name: 'elements', headers: table.columns, rows }];
  if (table.unreadable !== undefined && table.unreadable.length > 0) {
    sheets.push({
      name: 'unreadable',
      headers: ['slug', 'id', 'name', 'message'],
      rows: table.unreadable.map((p) => [p.slug, p.id ?? null, p.name, p.message]),
    });
  }
  return { bytes: workbook(sheets), report };
}
