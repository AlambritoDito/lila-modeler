/**
 * The workbook of the quality records (RM-10, `docs/QUALITY_RECORDS.md` § 7.3; #1298), export only:
 * `summary`, one sheet per type and, with an excluded file, `unreadable`. Every record is a row and
 * nothing is paged or capped; what a reference is called and whether an id is printed (§ 11) is what
 * the list says, with the names whole. Every cell is text or a number. Pure: no `node:*`, no clock.
 */
import { REFUSED_BY_XML, xmlSafe } from '../format.js';
import { agentToolMessages } from '../messages/index.js';
import type { CellValue, SheetSpec } from '../xlsx.js';
import { MAX_CELL } from './catalog-table.js';
import { personScrubber } from './insights-persons.js';
import {
  answer,
  checkToday,
  cut,
  qualityList,
  refuseHidden,
  unreadableFiles,
  unreadablePrinter,
  type QualityAnswerOptions,
  type QualityReference,
  type QualityRow,
  type QualityTarget,
  type RecordModels,
} from './quality-list.js';
import { qualityFieldNames, qualityRecordEntry, type QualityRecord, type RecordType } from './quality.js';
import { checkSize, list } from './risk-exports.js';
import type { ProjectDocument } from './types.js';

export type QualityWorkbookOptions = Pick<QualityAnswerOptions, 'today' | 'persons' | 'locale'> & {
  /** The most characters the workbook may hold, for a test; 50,000,000 unless given. */
  readonly maxChars?: number | undefined;
};

/** A record whose row is not there: `field` is the first column whose cell is over the limit. */
export interface QualityLeftOut {
  readonly type: RecordType;
  readonly id: string;
  readonly field: string;
}

/**
 * A cell whose text the workbook cannot hold whole (RM-03 § 10): those characters are dropped. On
 * the `unreadable` sheet `id` is the name of the file, at most 200 characters.
 */
export interface QualityLossy {
  readonly type: RecordType;
  readonly id: string;
  readonly column: string;
}

export interface QualityWorkbook {
  readonly sheets: readonly SheetSpec[];
  /** Every row left out, in the order of the sheets. */
  readonly leftOut: readonly QualityLeftOut[];
  /** Every lossy cell, in the order of the sheets. */
  readonly lossy: readonly QualityLossy[];
}

const TYPES: readonly RecordType[] = ['quality-audit', 'quality-finding', 'quality-action'];
/** The fields followed by `<field>.name`. */
const NAMED = new Set(['about', 'auditRef', 'findingRefs', 'ownerRef', 'evidenceRefs']);

/** The columns of a type (§ 7.3): its fields of § 2.2, `overdue` after `dueOn`. */
const columnsOf = (type: RecordType): string[] =>
  qualityFieldNames(type)
    .filter((field) => field !== 'formatVersion' && field !== 'type')
    .flatMap((field) => (NAMED.has(field) ? [field, `${field}.name`] : field === 'dueOn' ? [field, 'overdue'] : [field]));

/** An entry of `about` as § 5.1 writes it, with the ids the list prints. */
function entryOf(target: QualityTarget): unknown {
  if ('object' in target) return { object: { type: target.object.type, id: target.object.id } };
  const { process, version, element } = target;
  return { process: process.id, ...(version === undefined ? {} : { version: version.id }), ...(element === undefined ? {} : { element: element.id }) };
}

/** An element without a name, or whose model was not read, is its id; only what does not resolve is in brackets. */
function called({ id, name, resolved }: QualityReference, blank: string = id): string {
  if (resolved === false) return `[${id}]`;
  return name === null || name.trim() === '' ? blank : name;
}

function targetName(target: QualityTarget): string {
  if ('object' in target) return called(target.object);
  const { process, version, element } = target;
  return `${called(process, process.slug)}${version === undefined ? '' : ` (${called(version)})`}${element === undefined ? '' : ` / ${called(element)}`}`;
}

/** The cells of one record, by column. A column it has no value for is absent. */
function cellsOf(record: QualityRecord, row: QualityRow): Map<string, CellValue> {
  const cells = new Map<string, CellValue>(
    (['id', 'name', 'state', 'kind', 'foundOn', 'dueOn', 'doneOn', 'closedOn', 'verifiedOn'] as const).map((field) => [field, row[field]]),
  );
  cells.set('description', record.description);
  cells.set('cause', record.cause as string | undefined);
  cells.set('overdue', row.overdue ? 'TRUE' : undefined);
  cells.set('effective', row.effective === undefined ? undefined : row.effective ? 'TRUE' : 'FALSE');
  const references = (field: string, all: readonly QualityReference[]): void => {
    cells.set(field, list(all.map((r) => r.id)));
    cells.set(`${field}.name`, list(all.map((r) => called(r))));
  };
  if (row.about !== undefined) {
    cells.set('about', JSON.stringify(row.about.map(entryOf)));
    cells.set('about.name', list(row.about.map(targetName)));
  }
  if (row.audit !== undefined) references('auditRef', [row.audit]);
  if (row.findings !== undefined) references('findingRefs', row.findings);
  if (row.owner !== undefined) references('ownerRef', [row.owner]);
  if (row.evidence !== undefined) references('evidenceRefs', row.evidence);
  return cells;
}

/**
 * The sheets of § 7.3, for `workbook`. Refused while off (§ 9.2). `models` comes from `recordModels`.
 * A record with a cell over 32,767 characters has no row and is in `leftOut`; past the characters an
 * export may hold, the whole of it is refused (`RangeError`).
 */
export function qualityWorkbook(document: ProjectDocument, models: RecordModels, options: QualityWorkbookOptions): QualityWorkbook {
  const { today, persons, locale = 'en' } = options;
  checkToday(today);
  refuseHidden(document);
  const T = agentToolMessages(locale);
  const { row } = answer(document, models, { today, persons, locale, references: Infinity, wholeNames: true });
  const leftOut: QualityLeftOut[] = [];
  const lossy: QualityLossy[] = [];
  // The file of the `unreadable` sheet may be named anything; a record's id is the one its row prints.
  const scrub = persons === true ? (text: string): string => text : personScrubber(document, locale);
  const report = (type: RecordType, id: string, headers: readonly string[], values: readonly CellValue[]): void => {
    values.forEach((cell, at) => {
      if (typeof cell !== 'string' || !REFUSED_BY_XML.test(cell)) return;
      lossy.push({ type, id, column: headers[at]! });
    });
  };
  const records = [...(document.qualityRecords ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const typeSheets = TYPES.map((type): SheetSpec => {
    const headers = columnsOf(type);
    const rows: CellValue[][] = [];
    for (const record of records) {
      if (record.type !== type) continue;
      const cells = cellsOf(record, row(record));
      const values = headers.map((column) => cells.get(column));
      const long = values.findIndex((cell) => typeof cell === 'string' && cell.length > MAX_CELL);
      if (long >= 0) {
        leftOut.push({ type, id: record.id, field: headers[long]! });
        continue;
      }
      rows.push(values);
      report(type, record.id, headers, values);
    }
    return { name: type, headers, rows };
  });

  // No model is needed to count.
  const { counts } = qualityList(document, models, { today, limit: 0 });
  const summary: SheetSpec = {
    name: 'summary',
    headers: ['key', 'value'],
    rows: [['today', today], ...Object.entries(counts), ['note', T.qualityOwnNotes()]],
  };
  const excluded = unreadableFiles(document).map(unreadablePrinter(document, options));
  const sheets = [summary, ...typeSheets];
  if (excluded.length > 0) {
    // An entry name is the only text here that a hostile archive can make longer than a cell.
    const headers = ['file', 'message'];
    const rows = excluded.map(({ file, message }) => {
      const values = [file.length > MAX_CELL ? `${file.slice(0, MAX_CELL - 1)}…` : file, message];
      const { type, name } = qualityRecordEntry(file)!;
      // No control character and, unless asked, no person; bounded as a name is.
      report(type, cut(scrub(xmlSafe(name).replace(/\p{Cc}/gu, ''))), headers, values);
      return values;
    });
    sheets.push({ name: 'unreadable', headers, rows });
  }
  checkSize(sheets, T, [], options.maxChars);
  return { sheets, leftOut, lossy };
}
