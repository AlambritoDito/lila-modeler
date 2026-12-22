/**
 * Minimal XLSX and CSV readers (issue #449): the reading side of `xlsx.ts`.
 *
 * Same trade-off as the writer: `fflate` unzips the package and a few regular expressions read
 * the SpreadsheetML subset every spreadsheet program writes — `xl/workbook.xml` for the tab names,
 * its relationships for the part of each tab, `xl/sharedStrings.xml` and the `<c>` cells of each
 * worksheet. No `DOMParser`: the engine runs in Node as well, and the cells of a worksheet are
 * flat enough that a real XML parser would buy nothing but a dependency.
 *
 * What is **not** read, on purpose: styles beyond telling a date or a percentage from a number (the
 * cell is still its `<v>` number here, listed in `dates` or `percents`; the caller that expects a
 * clock time converts the day fraction, by the workbook's `date1904`), formulas (the cached `<v>` is the value, which is what the person saw), merged
 * cells and hidden sheets.
 */

import { strFromU8, unzipSync } from 'fflate';

/** A cell as read: text, number, boolean, or `null` for an empty or missing cell. */
export type ReadCell = string | number | boolean | null;

/** One table: a tab of a workbook or a whole CSV file, row 1 first. */
export interface ReadSheet {
  name: string;
  /** Dense rows: `rows[i][j]` is row `i + 1`, column `j` (A = 0) of the sheet. */
  rows: ReadCell[][];
  /** A tab marked `hidden` or `veryHidden`: its rows are not read, and the importer skips it. */
  hidden?: boolean;
  /** Cells with a formula but no saved value (`row` 1-based, `column` 0-based): read as empty. */
  uncached?: { row: number; column: number }[];
  /**
   * Numeric cells whose number format is a date or a time (`row` 1-based, `column` 0-based), and
   * `t="d"` cells: read as their value, listed here so a caller can refuse a date where it expects
   * text (#822). Absent when there is none, and always for a CSV.
   */
  dates?: { row: number; column: number }[];
  /**
   * Numeric cells whose number format shows a percentage (`row` 1-based, `column` 0-based): the
   * value is the stored fraction, `0.95` for what the sheet shows as `95%` (#963). Absent when there
   * is none, and always for a CSV.
   */
  percents?: { row: number; column: number }[];
  /**
   * `true` on every tab of a workbook whose date serials count from 1904
   * (`<workbookPr date1904="1"/>`) instead of 1900 (#963). Absent otherwise.
   */
  date1904?: boolean;
  /** Set for a CSV: its delimiter, which also says how its numbers are written. */
  delimiter?: CsvDelimiter;
}

/** Excel's own limits: a reference beyond them is a hostile or broken file, not a spreadsheet. */
export const MAX_ROWS = 1_048_576;
export const MAX_COLUMNS = 16_384;
/** Uncompressed bytes the reader accepts for the parts it reads. */
export const MAX_UNCOMPRESSED = 50 * 1024 * 1024;
/**
 * Cells the reader will lay out in the whole workbook, counting the empty ones a row needs up to its
 * last value and the empty rows a sheet needs up to its last row. Rows are
 * dense arrays, so one value at XFD costs 16 384 slots: forty thousand such rows in a 200 KB file
 * would take gigabytes. A million slots is far beyond any scenario sheet.
 */
export const MAX_CELLS = 1_000_000;

/* ------------------------------------------------------------------ *
 * XML helpers
 * ------------------------------------------------------------------ */

/** The five XML entities, numeric references and OOXML's `_xHHHH_` escape for control chars. */
export function decodeXml(text: string): string {
  return text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&(#x[0-9A-Fa-f]+|#\d+|lt|gt|amp|quot|apos);/g, (_, entity: string) => {
      switch (entity) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return String.fromCodePoint(
            entity.startsWith('#x') ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)),
          );
      }
    });
}

/** `name="x" r:id="rId1"` → `{ name: 'x', 'r:id': 'rId1' }`, values decoded. */
function attributes(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  // The lookbehind starts a name only at its first character: a long name with no `=` is one attempt, not one per character.
  for (const match of text.matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    result[match[1]!] = decodeXml(match[2] ?? match[3] ?? '');
  }
  return result;
}

/**
 * The elements `<name …/>` and `<name …>…</name>` of `xml`, in order: what
 * `<name\b([^>]*?)(?:\/>|>([\s\S]*?)<\/name>)` matches, in one pass. That expression scans to the
 * end of the part once per unclosed tag, so a 3 KB file took a minute (#1051).
 */
function* elements(xml: string, name: string, selfClosing = true): Generator<{ attrs: string; inner: string }> {
  const open = new RegExp(`<${name}\\b`, 'g');
  const close = `</${name}>`;
  let end = -1;
  let closable = true; // `false` once no closing tag is left: only `<name/>` can match after that
  while (open.exec(xml) !== null) {
    const from = open.lastIndex;
    // Many unclosed names can share one `>`: it is looked for once, not once per name.
    if (end < from) end = xml.indexOf('>', from);
    if (end < 0) return;
    if (selfClosing && xml[end - 1] === '/') {
      open.lastIndex = end + 1;
      yield { attrs: xml.slice(from, end - 1), inner: '' };
    } else if (closable) {
      const stop = xml.indexOf(close, end + 1);
      if (stop < 0) closable = false;
      else {
        open.lastIndex = stop + close.length;
        yield { attrs: xml.slice(from, end), inner: xml.slice(end + 1, stop) };
      }
    }
  }
}

/** The attribute text of each `<name …>` opening tag, without the `/` of a self-closing one. */
function* openTags(xml: string, name: string): Generator<string> {
  const open = new RegExp(`<${name}\\b`, 'g');
  while (open.exec(xml) !== null) {
    const from = open.lastIndex;
    const end = xml.indexOf('>', from);
    if (end < 0) return;
    open.lastIndex = end + 1;
    yield xml.slice(from, xml[end - 1] === '/' ? end - 1 : end);
  }
}

/** The first `<name …>…</name>`, or `undefined`. */
function content(xml: string, name: string): string | undefined {
  return elements(xml, name, false).next().value?.inner;
}

/** `xml` without its `<rPh …</rPh>` runs. */
function dropPhonetics(xml: string): string {
  const open = /<rPh\b/g;
  let kept = '';
  let last = 0;
  for (let match = open.exec(xml); match !== null; match = open.exec(xml)) {
    const stop = xml.indexOf('</rPh>', open.lastIndex);
    if (stop < 0) break;
    kept += xml.slice(last, match.index);
    last = open.lastIndex = stop + '</rPh>'.length;
  }
  return kept + xml.slice(last);
}

/**
 * `xml` without its DOCTYPE, internal subset included: `<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>` in one
 * pass, for the same reason as `elements`.
 */
function dropDoctype(xml: string): string {
  const open = /<!DOCTYPE/g;
  const bracket = /[[>]/g;
  const subsetEnd = /\]\s*>/g;
  let kept = '';
  let last = 0;
  let subsetClosable = true;
  for (let match = open.exec(xml); match !== null; match = open.exec(xml)) {
    if (bracket.lastIndex <= open.lastIndex) {
      bracket.lastIndex = open.lastIndex;
      if (bracket.exec(xml) === null) break;
    }
    const at = bracket.lastIndex - 1;
    let stop = bracket.lastIndex;
    if (xml[at] === '[') {
      if (!subsetClosable) continue;
      subsetEnd.lastIndex = stop;
      if (subsetEnd.exec(xml) === null) {
        subsetClosable = false;
        continue;
      }
      stop = subsetEnd.lastIndex;
    }
    kept += xml.slice(last, match.index);
    last = open.lastIndex = stop;
  }
  return kept + xml.slice(last);
}

/**
 * The text of a string item (`<si>` or `<is>`): every `<t>` run joined, without the phonetic
 * guides (`<rPh>`) that Japanese workbooks carry next to the text.
 */
function itemText(xml: string): string {
  let text = '';
  for (const { inner } of elements(dropPhonetics(xml), 't')) text += decodeXml(inner);
  return text;
}

/** `B7` → `1`; the letters of an A1 reference to a 0-based column. */
function columnIndex(reference: string): number {
  let index = 0;
  // The lookbehind tries a run of digits only at its start, not once per digit.
  for (const char of reference.replace(/(?<!\d)\d+$/, '').toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

/* ------------------------------------------------------------------ *
 * XLSX
 * ------------------------------------------------------------------ */

function sharedStrings(xml: string | undefined): string[] {
  if (xml === undefined) return [];
  return Array.from(elements(xml, 'si'), ({ inner }) => itemText(inner));
}

function cellValue(attrs: Record<string, string>, inner: string, shared: readonly string[]): ReadCell {
  const type = attrs['t'];
  if (type === 'inlineStr') {
    const is = content(inner, 'is');
    return is === undefined ? null : itemText(is);
  }
  const v = content(inner, 'v');
  if (v === undefined) return null;
  const raw = decodeXml(v);
  switch (type) {
    case 's':
      return shared[Number(raw)] ?? null;
    case 'b':
      return raw === '1' || raw === 'true';
    case 'str':
    case 'e':
    case 'd':
      return raw;
    default: {
      const number = Number(raw);
      return raw.trim() !== '' && Number.isFinite(number) ? number : raw;
    }
  }
}

/** Built-in number formats that are dates or times (ECMA-376 § 18.8.30): 14–22 and 45–47. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/**
 * `true` for a custom number format code that shows a date or a time: a `y`, `d`, `h`, `m` or `s`
 * outside quoted text, `[…]` sections (colours, locales, elapsed time aside) and `\`-escaped
 * characters. `0.###`, `#,##0` and `0.00E+00` are not; `dd/mm/yyyy` and `h:mm` are.
 */
function isDateFormatCode(code: string): boolean {
  // Excel caps a format code at 255 characters; a longer one is hostile, and the cap (with a `[…]`
  // attempt that stops at the next `[`) keeps these scans linear.
  const bare = code.slice(0, 255).replace(/"[^"]*"/g, '').replace(/\[[^\][]*\]/g, '').replace(/\\./g, '');
  return /[ydhms]/i.test(bare.replace(/General/gi, ''));
}

/** Built-in percentage formats: 9 (`0%`) and 10 (`0.00%`). */
const PERCENT_FORMAT_IDS = new Set([9, 10]);

/**
 * `true` for a custom number format code with a `%` that is a percentage sign: not inside quoted
 * text or a `[…]` section, and not the argument of `\`, `_` (padding) or `*` (fill).
 */
function isPercentFormatCode(code: string): boolean {
  // One pass, left to right, so `\"` does not open a quoted text. Same cap as `isDateFormatCode`.
  return code.slice(0, 255).replace(/"[^"]*"?|\[[^\][]*\]|[\\_*]./g, '').includes('%');
}

/**
 * The indexes of the cell formats (`cellXfs`) of `xl/styles.xml` that show a date or a time, and of
 * those that show a percentage: the `s` attribute of a cell is an index into that list. Empty
 * without a styles part.
 */
function numberStyles(xml: string | undefined): { dates: Set<number>; percents: Set<number> } {
  const dates = new Set<number>();
  const percents = new Set<number>();
  if (xml === undefined) return { dates, percents };
  const custom = new Map<number, string>();
  // Untrusted text: every tag attempt stops at the next `<` or `>`, and the list is cut with
  // `indexOf`, so an unclosed tag never makes a scan run to the end once per attempt.
  for (const match of xml.matchAll(/<numFmt\b([^<>]*?)\/?>/g)) {
    const attrs = attributes(match[1]!);
    if (attrs['numFmtId'] !== undefined) custom.set(Number(attrs['numFmtId']), attrs['formatCode'] ?? '');
  }
  const open = /<cellXfs\b[^<>]*>/.exec(xml);
  const close = open === null || open[0].endsWith('/>') ? -1 : xml.indexOf('</cellXfs>', open.index);
  const cellXfs = open === null || close < 0 ? '' : xml.slice(open.index + open[0].length, close);
  // Each format id is classified once: a file can hold millions of `xf` over one long code.
  const kinds = new Map<number, { date: boolean; percent: boolean }>();
  // An `xf` holds no `xf`, so its opening tags are the list.
  for (const [index, match] of [...cellXfs.matchAll(/<xf\b([^<>]*?)\/?>/g)].entries()) {
    const id = Number(attributes(match[1]!)['numFmtId'] ?? 0);
    let kind = kinds.get(id);
    if (kind === undefined) {
      const code = custom.get(id);
      kind =
        code !== undefined
          ? { date: isDateFormatCode(code), percent: isPercentFormatCode(code) }
          : { date: DATE_FORMAT_IDS.has(id), percent: PERCENT_FORMAT_IDS.has(id) };
      kinds.set(id, kind);
    }
    if (kind.date) dates.add(index);
    if (kind.percent) percents.add(index);
  }
  return { dates, percents };
}

/** The `dates` of `numberStyles`. */
export function dateStyles(xml: string | undefined): Set<number> {
  return numberStyles(xml).dates;
}

/** The cells of one kind a worksheet read collects: those of a format in `styles`. */
interface StyledCells {
  readonly styles: ReadonlySet<number>;
  readonly cells: { row: number; column: number }[];
}

/**
 * The cells of one worksheet part, dense, with missing cells as `null`. A row or column reference
 * beyond Excel's limits throws `WorkbookReadError` **before** anything is allocated for it: a 1 KB
 * file with `<row r="50000000">` would otherwise reserve fifty million rows.
 */
export function worksheetRows(
  xml: string,
  shared: readonly string[] = [],
  uncached: { row: number; column: number }[] = [],
  budget: { cells: number } = { cells: 0 },
  dates?: StyledCells,
  percents?: StyledCells,
): ReadCell[][] {
  const rows: ReadCell[][] = [];
  let nextRow = 0;
  for (const row of elements(xml, 'row')) {
    const rowAttrs = attributes(row.attrs);
    const rowIndex = rowAttrs['r'] !== undefined ? Number(rowAttrs['r']) - 1 : nextRow;
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= MAX_ROWS) {
      throw new WorkbookReadError('out-of-bounds', `row ${rowAttrs['r'] ?? rowIndex + 1}`);
    }
    nextRow = rowIndex + 1;
    const cells: ReadCell[] = [];
    let nextColumn = 0;
    for (const cell of elements(row.inner, 'c')) {
      const cellAttrs = attributes(cell.attrs);
      const column = cellAttrs['r'] !== undefined ? columnIndex(cellAttrs['r']) : nextColumn;
      if (column < 0 || column >= MAX_COLUMNS) throw new WorkbookReadError('out-of-bounds', `cell ${cellAttrs['r'] ?? column}`);
      nextColumn = column + 1;
      const inner = cell.inner;
      const value = cellValue(cellAttrs, inner, shared);
      if (value === null) {
        // An empty cell (only a style, say) takes no room: nothing reads it.
        if (/<f\b/.test(inner)) uncached.push({ row: rowIndex + 1, column });
        continue;
      }
      if (dates !== undefined && (cellAttrs['t'] === 'd' || (typeof value === 'number' && dates.styles.has(Number(cellAttrs['s'] ?? 0))))) {
        dates.cells.push({ row: rowIndex + 1, column });
      }
      if (percents !== undefined && typeof value === 'number' && percents.styles.has(Number(cellAttrs['s'] ?? 0))) {
        percents.cells.push({ row: rowIndex + 1, column });
      }
      budget.cells += Math.max(0, column + 1 - cells.length);
      if (budget.cells > MAX_CELLS) throw new WorkbookReadError('too-large', `more than ${MAX_CELLS} cells`);
      while (cells.length < column) cells.push(null);
      cells[column] = value;
    }
    // The empty rows laid out to reach this one cost a slot each, checked before allocating them:
    // one value at row 1 048 576 would otherwise take a million arrays per sheet.
    budget.cells += Math.max(0, rowIndex - rows.length);
    if (budget.cells > MAX_CELLS) throw new WorkbookReadError('too-large', `more than ${MAX_CELLS} cells`);
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = cells;
  }
  return rows;
}

/**
 * Why a workbook could not be read. The caller translates `reason`; `message` is a detail in
 * English for logs.
 * - `not-a-workbook`: not a zip, or a zip without `xl/workbook.xml` (an old `.xls`, a renamed CSV);
 * - `too-large`: the parts to read expand beyond `MAX_UNCOMPRESSED`;
 * - `out-of-bounds`: a row or column reference beyond Excel's limits.
 */
export type WorkbookReadReason = 'not-a-workbook' | 'too-large' | 'out-of-bounds';

export class WorkbookReadError extends Error {
  override name = 'WorkbookReadError';
  constructor(
    readonly reason: WorkbookReadReason,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
  }
}

/** The only parts the reader opens; images, drawings and the rest are never decompressed. */
function isReadPart(name: string): boolean {
  return (
    name === 'xl/workbook.xml' ||
    name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml' ||
    name === 'xl/styles.xml' ||
    /^xl\/worksheets\/[^/]+\.xml$/.test(name)
  );
}

/** `worksheets/sheet1.xml` or `/xl/worksheets/sheet1.xml` → `xl/worksheets/sheet1.xml`. */
function partPath(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts: string[] = ['xl'];
  for (const segment of target.split('/')) {
    if (segment === '..') parts.pop();
    else if (segment !== '.' && segment !== '') parts.push(segment);
  }
  return parts.join('/');
}

/**
 * Every tab of an `.xlsx`, in tab order. Works on what Excel, LibreOffice, Numbers, Google Sheets
 * and `xlsx.ts` write. Throws `WorkbookReadError` when the bytes are not a zip or carry no
 * workbook part (an `.xls` of the old binary format, a renamed CSV).
 */
export function readWorkbook(bytes: Uint8Array): ReadSheet[] {
  let files: Record<string, Uint8Array>;
  let total = 0;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        if (!isReadPart(file.name)) return false;
        total += file.originalSize;
        if (total > MAX_UNCOMPRESSED) throw new WorkbookReadError('too-large', `${total} bytes`);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof WorkbookReadError) throw error;
    throw new WorkbookReadError('not-a-workbook', error instanceof Error ? error.message : String(error));
  }
  // The size a zip header declares can lie; what came out is what counts.
  if (Object.values(files).reduce((sum, part) => sum + part.length, 0) > MAX_UNCOMPRESSED) {
    throw new WorkbookReadError('too-large', 'uncompressed parts');
  }
  // Tag prefixes dropped (`<x:row>` → `<row>`): the OpenXML SDK and some exporters qualify every
  // element with a namespace prefix, which the patterns below do not expect. Attributes such as
  // `r:id` keep theirs.
  const text = (path: string): string | undefined => {
    const content = files[path];
    // A DOCTYPE is dropped too: nothing is expanded, but an ENTITY holding `<si>` would otherwise be
    // read as one more shared string and shift every index after it.
    return content === undefined
      ? undefined
      : dropDoctype(strFromU8(content))
          .replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
  };
  const book = text('xl/workbook.xml');
  if (book === undefined) throw new WorkbookReadError('not-a-workbook', 'xl/workbook.xml');

  const targets = new Map<string, string>();
  for (const tag of openTags(text('xl/_rels/workbook.xml.rels') ?? '', 'Relationship')) {
    const attrs = attributes(tag);
    if (attrs['Id'] !== undefined && attrs['Target'] !== undefined) targets.set(attrs['Id'], partPath(attrs['Target']));
  }

  const shared = sharedStrings(text('xl/sharedStrings.xml'));
  const styles = numberStyles(text('xl/styles.xml'));
  // `[^<>]`: a tag attempt stops at the next tag, as in `numberStyles`.
  // Only that attribute is looked at: decoding the others would throw on a broken reference in one
  // of them, in a file that reads otherwise.
  const properties = /<workbookPr\b([^<>]*)>/.exec(book)?.[1] ?? '';
  const date1904 = /(?<![\w:.-])date1904\s*=\s*(["'])(?:1|true)\1/.test(properties) ? { date1904: true } : {};
  const sheets: ReadSheet[] = [];
  /** One budget for the whole workbook, not per sheet. */
  const budget = { cells: 0 };
  for (const [index, tag] of [...openTags(book, 'sheet')].entries()) {
    const attrs = attributes(tag);
    const relation = Object.entries(attrs).find(([key]) => key === 'id' || key.endsWith(':id'))?.[1];
    const path = (relation !== undefined ? targets.get(relation) : undefined) ?? `xl/worksheets/sheet${index + 1}.xml`;
    const name = attrs['name'] ?? `Sheet${index + 1}`;
    if (attrs['state'] === 'hidden' || attrs['state'] === 'veryHidden') {
      sheets.push({ name, rows: [], hidden: true, ...date1904 });
      continue;
    }
    const xml = text(path);
    const uncached: { row: number; column: number }[] = [];
    const dates: { row: number; column: number }[] = [];
    const percents: { row: number; column: number }[] = [];
    const rows =
      xml === undefined
        ? []
        : worksheetRows(xml, shared, uncached, budget, { styles: styles.dates, cells: dates }, { styles: styles.percents, cells: percents });
    sheets.push({
      name,
      rows,
      ...(uncached.length > 0 ? { uncached } : {}),
      ...(dates.length > 0 ? { dates } : {}),
      ...(percents.length > 0 ? { percents } : {}),
      ...date1904,
    });
  }
  return sheets;
}

/* ------------------------------------------------------------------ *
 * CSV
 * ------------------------------------------------------------------ */

export type CsvDelimiter = ',' | ';' | '\t';

/** Delimiters counted on the first line, outside quotes. */
function countOutsideQuotes(line: string, char: string): number {
  let count = 0;
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === char) count++;
  }
  return count;
}

/**
 * The delimiter of a CSV: Excel's `sep=;` first line when there is one, otherwise whichever of
 * `;`, `,` and tab appears most on the header line. `;` wins a tie with `,` because a Spanish
 * Excel writes `;` and uses the comma for decimals, so a header line with the same number of
 * both is far more likely to be a `;` file with a decimal in it.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const directive = /^sep=(.)$/i.exec(firstLine.trim());
  if (directive !== null && (directive[1] === ',' || directive[1] === ';' || directive[1] === '\t')) {
    return directive[1];
  }
  const counts: [CsvDelimiter, number][] = [
    [';', countOutsideQuotes(firstLine, ';')],
    [',', countOutsideQuotes(firstLine, ',')],
    ['\t', countOutsideQuotes(firstLine, '\t')],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] === 0 ? ',' : counts[0]![0];
}

/**
 * One CSV file as a table (RFC 4180: quoted fields, `""` inside quotes, CR LF or LF). The BOM
 * Excel prepends and its `sep=` directive line are dropped; trailing empty lines too. Every
 * cell is text (numbers are the caller's to parse, because the decimal separator depends on
 * the file, not on the reader).
 */
export function readCsv(text: string, name = 'CSV'): ReadSheet & { delimiter: CsvDelimiter } {
  let body = text.startsWith('﻿') ? text.slice(1) : text;
  const delimiter = detectDelimiter(body);
  if (/^sep=.\r?\n/i.test(body)) body = body.replace(/^sep=.\r?\n/i, '');

  const rows: ReadCell[][] = [];
  let row: ReadCell[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const endField = (): void => {
    row.push(field === '' && !wasQuoted ? null : field);
    field = '';
    wasQuoted = false;
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') {
      quoted = true;
      wasQuoted = true;
    } else if (c === delimiter) endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++;
      endField();
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || wasQuoted || row.length > 0) {
    endField();
    rows.push(row);
  }
  while (rows.length > 0 && rows[rows.length - 1]!.every((cell) => cell === null)) rows.pop();
  return { delimiter, name, rows };
}

/**
 * A CSV's bytes as text: UTF-8 when they are valid UTF-8 (with or without BOM), Windows-1252
 * otherwise, which is what «CSV (delimited)» from a Spanish or English Windows Excel writes. Read
 * as UTF-8, its `ó` would be a replacement character and every accented name would stop matching.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  // Excel's «Unicode Text» is UTF-16 with a BOM.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
