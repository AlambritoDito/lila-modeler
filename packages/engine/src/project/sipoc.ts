/**
 * The SIPOC table of a process (#1006, RM-06 § 4) with its XLSX and CSV. Derived from the BPMN and
 * the catalog, never stored; pure: no `node:*`, no clock; same input, same bytes.
 */
import { processParties, walkAnnotatable } from '../bpmn/annotate.js';
import type { ModdleElement } from '../bpmn/moddle.js';
import { readLossless } from '../bpmn/preserve.js';
import { toCsv } from '../csv.js';
import { REFUSED_BY_XML } from '../format.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import { workbook, type CellValue } from '../xlsx.js';
import type { CatalogObject } from './catalog.js';
import { ACTIVITY_TYPES } from './catalog-lint.js';
import { MAX_CELL, type TableExportReport } from './catalog-table.js';
import { externalUnits } from './external-units.js';
import { byKey } from './insights-cards.js';
import { processSipocWithoutPersons, withPersonRule } from './insights-persons.js';
import { processTree, type ProcessCall } from './process-tree.js';
import { processesOf } from './repository.js';
import { checkSize } from './risk-exports.js';
import { byName } from './risk-views.js';
import type { ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';
import { catalogKey, expectedTypeOf, unreadableReason } from './usage.js';

/** A supplier or a customer. */
export interface SipocParty {
  /** `role`, `unit`, or the text found for an unknown type (`''` without one). */
  readonly type: string;
  readonly id: string;
  /** Absent when not `resolved`. */
  readonly name?: string;
  /** `false` also when nothing was looked up (`checked: false`). */
  readonly resolved: boolean;
  /** For an external role or unit, the id of the nearest unit marked `external` (RM-06 § 3.2). */
  readonly external?: string;
  /** `processSipocWithoutPersons` only: `id` is the text that stands for a person's id. */
  readonly person?: true;
}

/**
 * An input or an output, a document or a product or data entity (RM-08 § 5.4), with the elements that
 * name it: the process itself first, then in document order.
 */
export interface SipocDocument {
  /** Absent for a document; else `product`, `data-entity`, or the text found for an unknown type (`''` without one). */
  readonly type?: string;
  readonly id: string;
  readonly name?: string;
  readonly resolved: boolean;
  readonly uses: readonly { readonly element: string; readonly elementName: string; readonly processLevel: boolean }[];
  readonly person?: true;
}

export interface SipocTask {
  readonly element: string;
  readonly name: string;
  /** The BPMN type without its prefix (`UserTask`). */
  readonly type: string;
  /** The sub-process that holds it. */
  readonly parent?: string;
  /** Call activities with a target or a `calledElement`. */
  readonly calls?: { readonly slug: string; readonly name: string } | { readonly calledElement: string; readonly person?: true };
}

/** One `bpmn:process`. The columns are not related by row (RM-06 § 4.4). */
export interface SipocTable {
  readonly bpmnProcess: string;
  readonly name: string;
  readonly suppliers: readonly SipocParty[];
  readonly inputs: readonly SipocDocument[];
  readonly tasks: readonly SipocTask[];
  readonly outputs: readonly SipocDocument[];
  readonly customers: readonly SipocParty[];
  /** Data object and data store references, which are drawn and not listed. */
  readonly dataObjects: number;
}

export type ProcessSipoc = {
  /** The process id (RM-01 § 3.2); absent in a version 1 or 2 document. */
  readonly id?: string;
  readonly slug: string;
  readonly name: string;
  /** `false` without a catalog (version 1 or 2): ids were not looked up. */
  readonly checked: boolean;
} & (
  /** `outside`: the references of the file that belong to no process (RM-06 § 4.5). */
  | { readonly tables: readonly SipocTable[]; readonly outside: number }
  /** Why the model cannot be read. */
  | { readonly unreadable: string }
);

/**
 * The flow nodes of `process` in reading order (RM-06 § 4.3), each with the sub-process that holds
 * it. Sub-processes are walked with a stack of their own: they nest thousands of levels deep.
 */
function readingOrder(process: ModdleElement): { node: ModdleElement; parent?: ModdleElement }[] {
  const out: { node: ModdleElement; parent?: ModdleElement }[] = [];
  const containerOf = (container: ModdleElement, parent?: ModdleElement) => {
    const elements = container.flowElements ?? [];
    const nodes = new Set(elements.filter((el) => el.$type !== 'bpmn:SequenceFlow'));
    const boundaries = new Map<ModdleElement, ModdleElement[]>();
    const targets = new Map<ModdleElement, ModdleElement[]>();
    const entered = new Set<ModdleElement>();
    const push = (map: Map<ModdleElement, ModdleElement[]>, key: ModdleElement, value: ModdleElement): void => {
      const list = map.get(key);
      if (list === undefined) map.set(key, [value]);
      else list.push(value);
    };
    for (const el of elements) {
      if (el.$type === 'bpmn:BoundaryEvent' && el.attachedToRef !== undefined) push(boundaries, el.attachedToRef, el);
      const { sourceRef: from, targetRef: to } = el;
      if (el.$type !== 'bpmn:SequenceFlow' || from === undefined || to === undefined || !nodes.has(from) || !nodes.has(to)) continue;
      push(targets, from, to);
      entered.add(to);
    }
    const queue = [...nodes].filter((el) => !entered.has(el) && el.$type !== 'bpmn:BoundaryEvent' && el.triggeredByEvent !== true);
    return { parent, queue, rest: [...nodes], boundaries, targets, at: 0, left: 0 };
  };
  const visited = new Set<ModdleElement>();
  const stack = [containerOf(process)];
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const queued = top.at < top.queue.length;
    const node = queued ? top.queue[top.at++] : top.rest[top.left++];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    if (visited.has(node)) continue;
    visited.add(node);
    out.push({ node, ...(top.parent === undefined ? {} : { parent: top.parent }) });
    // What is left once the queue is empty queues nothing.
    if (queued) for (const next of [top.boundaries.get(node), top.targets.get(node)]) for (const el of next ?? []) top.queue.push(el);
    if (node.flowElements !== undefined) stack.push(containerOf(node, node));
  }
  return out;
}

const TYPE_ORDER = ['role', 'unit'];
const rank = (type: string): number => (TYPE_ORDER.includes(type) ? TYPE_ORDER.indexOf(type) : TYPE_ORDER.length);

/** The comparison of `processCard`: name, then id; an unresolved entry by its id among the names. */
const byEntry = (a: { id: string; name?: string }, b: { id: string; name?: string }): number =>
  byName({ type: '', revision: 0, id: a.id, name: a.name ?? a.id }, { type: '', revision: 0, id: b.id, name: b.name ?? b.id });

const byParty = (a: SipocParty, b: SipocParty): number =>
  byEntry(a, b) || rank(a.type) - rank(b.type) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0);

const PARTY_ELEMENTS: ReadonlySet<string> = new Set(['lilasipoc:Supplier', 'lilasipoc:Customer']);
/** What each element puts in Inputs or Outputs: documents, and what is used and made (RM-08 § 5.4). */
const COLUMN_OF: ReadonlyMap<string, 'inputs' | 'outputs'> = new Map([
  ['lila:Input', 'inputs'], ['lila:Output', 'outputs'], ['lilaobjects:Uses', 'inputs'], ['lilaobjects:Makes', 'outputs'],
]);
const isDocument = (value: ModdleElement): boolean => value.$type.startsWith('lila:');

/** A document (no `type`), a product, a data entity, then any other type by its text. */
const entryRank = ({ type }: SipocDocument): number => (type === undefined ? 0 : type === 'product' ? 1 : type === 'data-entity' ? 2 : 3);
const byDocument = (a: SipocDocument, b: SipocDocument): number =>
  byEntry(a, b) || entryRank(a) - entryRank(b) || ((a.type ?? '') < (b.type ?? '') ? -1 : (a.type ?? '') > (b.type ?? '') ? 1 : 0);

const valuesOf = (element: ModdleElement): readonly ModdleElement[] => element.extensionElements?.values ?? [];

/** How many references of the file are on an element that belongs to no process (RM-06 § 4.5). */
function outsideOf(root: ModdleElement, inside: ReadonlySet<ModdleElement>, holders: ReadonlySet<ModdleElement>): number {
  let count = 0;
  for (const element of walkAnnotatable(root)) {
    for (const value of valuesOf(element)) {
      const ref = value.ref ?? '';
      if (PARTY_ELEMENTS.has(value.$type)) {
        if (!holders.has(element) && ref.trim() !== '') count++;
      } else if (COLUMN_OF.has(value.$type)) {
        if (!inside.has(element) && ref !== '') count++;
      }
    }
  }
  return count;
}

/**
 * The SIPOC table of one process of the repository: one table per `bpmn:process` of its model, or
 * why the model cannot be read. `processId` as in `processCard`; a `RangeError` when no process has
 * it.
 */
export async function processSipoc(
  document: ProjectDocument,
  processId: string,
  options: { readonly locale?: Locale | undefined } = {},
): Promise<ProcessSipoc> {
  const processes = processesOf(document);
  const process = processes.find((p) => (p.id ?? p.slug) === processId);
  if (process === undefined) throw new RangeError(`no process has the id "${processId}".`);
  const checked = formatVersionOf(document) === 3;
  const head = { ...(process.id !== undefined ? { id: process.id } : {}), slug: process.slug, name: process.name, checked };
  let root: ModdleElement;
  try {
    ({ root } = await readLossless(process.model.xml));
  } catch (error) {
    return withPersonRule<ProcessSipoc>({ ...head, unreadable: unreadableReason(error, options.locale) }, document);
  }

  const catalog: readonly CatalogObject[] = checked ? (document.catalog ?? []) : [];
  const objects = byKey(catalog);
  const external = externalUnits(catalog);
  const names = new Map(processes.map((p) => [p.slug, p.name]));
  const calls = new Map<string, ProcessCall>();
  const tree = processTree(document);
  for (const call of Object.hasOwn(tree.calls, process.slug) ? tree.calls[process.slug]! : []) {
    if (!calls.has(call.element)) calls.set(call.element, call);
  }

  const party = ({ type = '', ref: id = '' }: ModdleElement): SipocParty => {
    const expected = expectedTypeOf({ kind: 'supplier', type });
    const found = expected === undefined ? undefined : objects.get(catalogKey({ type: expected, id }));
    if (found === undefined) return { type, id, resolved: false };
    const unit = found.type === 'unit' ? id : found['unitRef'];
    const from = typeof unit === 'string' ? external.get(unit) : undefined;
    return { type, id, name: found.name, resolved: true, ...(from === undefined ? {} : { external: from }) };
  };
  const taskOf = ({ node, parent }: { node: ModdleElement; parent?: ModdleElement }): SipocTask => {
    const call = node.$type === 'bpmn:CallActivity' ? calls.get(node.id) : undefined;
    return {
      element: node.id ?? '',
      name: node.name ?? '',
      type: node.$type.slice('bpmn:'.length),
      ...(parent === undefined ? {} : { parent: parent.id ?? '' }),
      ...(call === undefined ? {}
        : call.target !== undefined ? { calls: { slug: call.target, name: names.get(call.target) ?? call.target } }
          : call.calledElement === '' ? {}
            : { calls: { calledElement: call.calledElement } }),
    };
  };

  const parties = processParties(root);
  const inside = new Set<ModdleElement>();
  const holders = new Set<ModdleElement>();
  const tables = (root.rootElements ?? []).filter((el) => el.$type === 'bpmn:Process').map((el): SipocTable => {
    const { pools, suppliers, customers } = parties.get(el)!;
    const contents = [...walkAnnotatable(el)].filter((element) => element !== el);
    for (const holder of [el, ...pools]) holders.add(holder);
    /** Per column: entry (its type, `null` for a document, and id) → element id → its use. A pool counts as its process. */
    type Column = Map<string, { type: string | undefined; id: string; uses: Map<string, SipocDocument['uses'][number]> }>;
    const columns: Record<'inputs' | 'outputs', Column> = { inputs: new Map(), outputs: new Map() };
    let dataObjects = 0;
    for (const element of [el, ...pools, ...contents]) {
      inside.add(element);
      if (element.$type === 'bpmn:DataObjectReference' || element.$type === 'bpmn:DataStoreReference') dataObjects++;
      const processLevel = element === el || pools.includes(element);
      const place = processLevel ? el : element;
      for (const value of valuesOf(element)) {
        const name = COLUMN_OF.get(value.$type);
        const id = value.ref ?? '';
        if (name === undefined || id === '') continue;
        const type = isDocument(value) ? undefined : (value.type ?? '');
        const key = JSON.stringify([type, id]);
        let entry = columns[name].get(key);
        if (entry === undefined) columns[name].set(key, (entry = { type, id, uses: new Map() }));
        const at = place.id ?? '';
        if (!entry.uses.has(at)) entry.uses.set(at, { element: at, elementName: place.name ?? '', processLevel });
      }
    }
    const documents = (column: Column): SipocDocument[] =>
      [...column.values()]
        .map(({ type, id, uses }): SipocDocument => {
          const expected = type === undefined ? 'document' : expectedTypeOf({ kind: 'uses', type });
          const found = expected === undefined ? undefined : objects.get(catalogKey({ type: expected, id }));
          return { ...(type === undefined ? {} : { type }), id, ...(found === undefined ? {} : { name: found.name }), resolved: found !== undefined, uses: [...uses.values()] };
        })
        .sort(byDocument);
    return {
      bpmnProcess: el.id ?? '',
      name: el.name ?? '',
      suppliers: [...suppliers.values()].map(party).sort(byParty),
      inputs: documents(columns.inputs),
      tasks: readingOrder(el).filter(({ node }) => ACTIVITY_TYPES.has(node.$type)).map(taskOf),
      outputs: documents(columns.outputs),
      customers: [...customers.values()].map(party).sort(byParty),
      dataObjects,
    };
  });
  return withPersonRule<ProcessSipoc>({ ...head, tables, outside: outsideOf(root, inside, holders) }, document);
}

/* ------------------------------------------------------------------------------------------- */
/* Exports (RM-06 § 4.7)                                                                         */
/* ------------------------------------------------------------------------------------------- */

const ENTRY_COLUMNS = ['process', 'bpmnProcess', 'column', 'type', 'id', 'name', 'external', 'resolved', 'elements', 'parent', 'calls'];
const SIPOC_COLUMNS = ['process', 'supplier', 'input', 'task', 'output', 'customer'];

export interface SipocExportOptions {
  /** For the text that stands for a person's id. */
  readonly locale?: Locale | undefined;
  /** Without it, a person's id in the place of something else is not written (RM-06 § 8). */
  readonly includePersons?: boolean | undefined;
}

/** The reason of an unreadable process, cut to what a cell holds without splitting a surrogate pair. */
const cut = (text: string): string =>
  text.length <= MAX_CELL ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text[MAX_CELL - 1]!) ? MAX_CELL - 1 : MAX_CELL);

function entryRows(sipoc: ProcessSipoc): string[][] {
  if (!('tables' in sipoc)) return [[sipoc.slug, '', 'unreadable', '', '', cut(sipoc.unreadable), '', '', '', '', '']];
  const resolved = (value: boolean): string => (!sipoc.checked ? 'not checked' : value ? 'TRUE' : 'FALSE');
  const rows: string[][] = [];
  for (const table of sipoc.tables) {
    const row = (column: string, cells: readonly string[]): void => void rows.push([sipoc.slug, table.bpmnProcess, column, ...cells]);
    const parties = (column: string, list: readonly SipocParty[]): void => {
      for (const p of list) row(column, [p.type, p.id, p.name ?? '', p.external === undefined ? '' : 'TRUE', resolved(p.resolved), '', '', '']);
    };
    const documents = (column: string, list: readonly SipocDocument[]): void => {
      for (const d of list) row(column, [d.type ?? 'document', d.id, d.name ?? '', '', resolved(d.resolved), d.uses.map((u) => u.element).join('; '), '', '']);
    };
    parties('supplier', table.suppliers);
    documents('input', table.inputs);
    for (const t of table.tasks) {
      const calls = t.calls === undefined ? ''
        : 'slug' in t.calls ? t.calls.slug
          : t.calls.person === true ? t.calls.calledElement : `[${t.calls.calledElement}]`;
      row('task', [t.type, t.element, t.name, '', '', '', t.parent ?? '', calls]);
    }
    documents('output', table.outputs);
    parties('customer', table.customers);
  }
  return rows;
}

/** The rows of the `sipoc` sheet: as many per table as its longest column, at least one. */
function sipocRows(sipoc: ProcessSipoc): string[][] {
  if (!('tables' in sipoc)) return [];
  const entry = (e: SipocParty | SipocDocument): string =>
    // The text that stands for a person's id is not an id: no brackets.
    e.resolved ? e.name || e.id : e.person === true ? e.id : `[${e.id}]`;
  return sipoc.tables.flatMap((table) => {
    const columns = [
      table.suppliers.map(entry),
      table.inputs.map(entry),
      table.tasks.map((t) => t.name || t.element),
      table.outputs.map(entry),
      table.customers.map(entry),
    ];
    const height = columns.reduce((most, column) => Math.max(most, column.length), 1);
    return Array.from({ length: height }, (_, at) => [table.name || table.bpmnProcess, ...columns.map((column) => column[at] ?? '')]);
  });
}

/**
 * The rows that fit: one with a cell over 32,767 characters is left out and reported, as
 * `elementTableWorkbook` does. `xlsx` decides whether dropped characters are lossy.
 */
function fitting(
  slug: string,
  headers: readonly string[],
  rows: readonly CellValue[][],
  xlsx: boolean,
  report: { lossy: { id: string; column: string }[]; tooLong: { id: string; column: string; length: number }[] },
): CellValue[][] {
  const idAt = headers.indexOf('id');
  return rows.filter((cells, index) => {
    // `<process>/<id of the entry>`; a sheet without ids names the row.
    const id = `${slug}/${idAt < 0 ? index + 1 : String(cells[idAt]).slice(0, 200)}`;
    let fits = true;
    cells.forEach((cell, column) => {
      if (typeof cell !== 'string' || cell.length <= MAX_CELL) return;
      fits = false;
      report.tooLong.push({ id, column: headers[column]!, length: cell.length });
    });
    if (fits && xlsx) cells.forEach((cell, column) => {
      if (typeof cell === 'string' && REFUSED_BY_XML.test(cell)) report.lossy.push({ id, column: headers[column]! });
    });
    return fits;
  });
}

/**
 * Sheets `sipoc` (the five columns side by side; its rows are not relations: the first supplier
 * does not provide the first input), `entries` (one row per entry, the table of the CSV) and
 * `summary` (what the table says about itself). A `RangeError` past the size limit of an export.
 */
export function processSipocWorkbook(sipoc: ProcessSipoc, options: SipocExportOptions = {}): { bytes: Uint8Array; report: TableExportReport } {
  const shown = options.includePersons === true ? sipoc : processSipocWithoutPersons(sipoc, options.locale);
  const report = { lossy: [], tooLong: [] };
  const sheet = (name: string, headers: string[], rows: CellValue[][]) => ({ name, headers, rows: fitting(shown.slug, headers, rows, true, report) });
  const about: CellValue[][] = [['process', shown.slug], ['checked', shown.checked ? 'TRUE' : 'FALSE']];
  if ('tables' in shown) {
    about.push(['outside', shown.outside]);
    for (const table of shown.tables) about.push([`dataObjects ${table.bpmnProcess}`, table.dataObjects]);
  } else about.push(['unreadable', cut(shown.unreadable)]);
  const sheets = [
    sheet('sipoc', SIPOC_COLUMNS, sipocRows(shown)),
    sheet('entries', ENTRY_COLUMNS, entryRows(shown)),
    sheet('summary', ['key', 'value'], about),
  ];
  checkSize(sheets, agentToolMessages(options.locale ?? 'en'));
  return { bytes: workbook(sheets), report };
}

/** The `entries` table as CSV, through `toCsv`. `outside` and `dataObjects` are the caller's to say. */
export function processSipocCsv(sipoc: ProcessSipoc, options: SipocExportOptions = {}): { text: string; report: TableExportReport } {
  const shown = options.includePersons === true ? sipoc : processSipocWithoutPersons(sipoc, options.locale);
  const report = { lossy: [], tooLong: [] };
  const rows = fitting(shown.slug, ENTRY_COLUMNS, entryRows(shown), false, report);
  checkSize([{ name: 'entries', headers: ENTRY_COLUMNS, rows }], agentToolMessages(options.locale ?? 'en'));
  // Every cell of `entries` is text.
  return { text: toCsv(ENTRY_COLUMNS, rows as string[][]), report };
}
