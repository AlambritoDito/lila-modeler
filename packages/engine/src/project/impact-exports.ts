/**
 * The impact report as CSV and as a workbook (RM-06 § 6.8, #1009). Sheet names, column keys and
 * tokens are not translated; `locale` changes messages only. No report row can name a person
 * (§ 8), so there is no option for them. Pure: no `node:*`, no clock; same input, same bytes.
 */
import { toCsv } from '../csv.js';
import { REFUSED_BY_XML } from '../format.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import { workbook, type CellValue, type SheetSpec } from '../xlsx.js';
import { MAX_CELL, type TableExportReport } from './catalog-table.js';
import type { ImpactReport } from './impact.js';
import { checkSize } from './risk-exports.js';

const COLUMNS = ['kind', 'reach', 'distance', 'type', 'id', 'name', 'process', 'node', 'through'];

/** A row and what `TableExportReport` calls it. */
interface Row {
  readonly about: string;
  readonly cells: readonly CellValue[];
}

interface Report {
  readonly lossy: { id: string; column: string }[];
  readonly tooLong: { id: string; column: string; length: number }[];
}

/** The reason of an unreadable process, cut to what a cell holds without splitting a surrogate pair. */
const cut = (text: string): string =>
  text.length <= MAX_CELL ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text[MAX_CELL - 1]!) ? MAX_CELL - 1 : MAX_CELL);

/** The rows of `impact`: objects, elements, processes, maps and the unreadable processes. */
function impactRows(report: ImpactReport): Row[] {
  const row = (about: string, kind: string, distance: number | null, ...rest: string[]): Row => ({
    about,
    cells: [kind, distance === null ? '' : distance === 1 ? 'direct' : 'indirect', distance, ...rest],
  });
  const objects = report.objects.map((o) =>
    row(o.id, 'object', o.distance, o.type, o.id, o.name, '', '',
      o.through.flatMap((from) => from.fields.map((field) => `${from.type}/${from.id} ${field}`)).join('; ')));
  const elements = report.elements.map((e) =>
    row(`${e.slug}/${e.element}`, 'element', e.distance, e.processLevel ? 'process' : 'element', e.element, e.elementName, e.slug, '',
      e.through.flatMap((from) => from.relations.map((relation) => `${from.type}/${from.id} ${relation}`)).join('; ')));
  const processes = report.processes.map((p) =>
    row(p.slug, 'process', p.distance, 'process', p.id ?? p.slug, p.name, p.slug, '',
      p.calls.map((call) => `${call.element} → ${call.target}`).join('; ')));
  const maps = report.maps.map((m) => row(`${m.map}/${m.node}`, 'map', m.distance, 'map', m.map, m.mapName, m.process ?? '', m.node,
    m.object === undefined ? '' : `${m.object.type}/${m.object.id}`));
  const unreadable = report.unreadable.map((p) =>
    row(p.slug, 'unreadable', null, 'process', p.id ?? p.slug, p.name, p.slug, '', cut(p.message)));
  return [...objects, ...elements, ...processes, ...maps, ...unreadable];
}

/**
 * The cells of the rows that fit: one with a cell over 32,767 characters is left out and reported,
 * as `elementTableWorkbook` does. `xlsx` decides whether dropped characters are lossy.
 */
function fitting(headers: readonly string[], rows: readonly Row[], xlsx: boolean, report: Report): (readonly CellValue[])[] {
  const out: (readonly CellValue[])[] = [];
  for (const { about, cells } of rows) {
    const id = about.slice(0, 200);
    let fits = true;
    cells.forEach((cell, column) => {
      if (typeof cell !== 'string' || cell.length <= MAX_CELL) return;
      fits = false;
      report.tooLong.push({ id, column: headers[column]!, length: cell.length });
    });
    if (!fits) continue;
    out.push(cells);
    if (xlsx) cells.forEach((cell, column) => {
      if (typeof cell === 'string' && REFUSED_BY_XML.test(cell)) report.lossy.push({ id, column: headers[column]! });
    });
  }
  return out;
}

/** The rows of `summary`. The totals count the rows of the report, so `maps` counts nodes. */
function summaryRows(report: ImpactReport): Row[] {
  const totals = (['objects', 'elements', 'processes', 'maps'] as const).flatMap((list): [string, number][] => {
    const direct = report[list].filter((item) => item.distance === 1).length;
    return [[`${list} direct`, direct], [`${list} indirect`, report[list].length - direct]];
  });
  const values: [string, string | number][] = [
    ['subjectType', report.subject.type],
    ['subjectId', report.subject.id],
    ['subjectName', report.subject.name],
    ...totals,
    ['processesRead', report.processesRead],
    ['partial', report.unreadable.length > 0 ? 'TRUE' : 'FALSE'],
    ['unreadable', report.unreadable.length],
    ['unresolvedCalls', report.unresolvedCalls],
    ['ambiguousCalls', report.ambiguousCalls],
  ];
  return values.map(([key, value]) => ({ about: key, cells: [key, value] }));
}

/**
 * Sheets `impact` and `summary`, then `cycles` and `unreadable` when they have rows. A `RangeError`
 * past the size limit of an export.
 */
export function impactReportWorkbook(report: ImpactReport, options: { readonly locale?: Locale | undefined } = {}): { bytes: Uint8Array; report: TableExportReport } {
  const out: Report = { lossy: [], tooLong: [] };
  const sheet = (name: string, headers: string[], rows: readonly Row[]): SheetSpec => ({ name, headers, rows: fitting(headers, rows, true, out) });
  const sheets = [sheet('impact', COLUMNS, impactRows(report)), sheet('summary', ['key', 'value'], summaryRows(report))];
  const cycles = sheet('cycles', ['kind', 'from', 'element', 'to'], report.cycles.map((c) => ({
    about: c.kind === 'call' ? `${c.from}/${c.element}` : c.from,
    cells: [c.kind, c.from, c.kind === 'call' ? c.element : '', c.to],
  })));
  const unreadable = sheet('unreadable', ['process', 'id', 'name', 'reason'], report.unreadable.map((p) => ({
    about: p.slug,
    cells: [p.slug, p.id ?? '', p.name, cut(p.message)],
  })));
  for (const extra of [cycles, unreadable]) if (extra.rows.length > 0) sheets.push(extra);
  checkSize(sheets, agentToolMessages(options.locale ?? 'en'));
  return { bytes: workbook(sheets), report: out };
}

/** The `impact` table as CSV, through `toCsv`. */
export function impactReportCsv(report: ImpactReport, options: { readonly locale?: Locale | undefined } = {}): { text: string; report: TableExportReport } {
  const out: Report = { lossy: [], tooLong: [] };
  const rows = fitting(COLUMNS, impactRows(report), false, out);
  checkSize([{ name: 'impact', headers: COLUMNS, rows }], agentToolMessages(options.locale ?? 'en'));
  // `impact` holds no boolean.
  return { text: toCsv(COLUMNS, rows as (string | number | null)[][]), report: out };
}
