/**
 * Exports that stay openable and keep the text (#1048): sheet names after what XML refuses is
 * removed, one XML-safe escape for SVG and HTML, and the text of a catalog cell through XLSX and CSV.
 */
import { strFromU8, unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';

import { barChartSvg } from '../src/charts.js';
import { csvText, csvUnprefix } from '../src/csv.js';
import { toHtml, type ProcessDocument } from '../src/process-document.js';
import {
  applyCatalogBatch,
  catalogCsv,
  catalogWorkbook,
  measurementTable,
  measurementTableCsv,
  measurementTableWorkbook,
  planCatalogImport,
  planMeasurementImport,
  readCatalogSheets,
  usageIndex,
  withMeasurements,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { escapeXml, uniqueSheetNames, workbook } from '../src/xlsx.js';
import { decodeXml, readWorkbook } from '../src/xlsx-read.js';
import { hotelTables } from './project/fixtures/hotel-tables.js';
import { CHECK_IN_TIME, kpiHotelRepository } from './project/fixtures/kpi-hotel.js';

const written = (names: string[]): string[] =>
  readWorkbook(workbook(names.map((name) => ({ name, headers: ['a'], rows: [] })))).map((sheet) => sheet.name);

describe('sheet names', () => {
  test.each([
    [['A', 'A\uFFFE'], ['A', 'A (2)']],
    [['\uFFFE'], ['Sheet']],
    [['A', 'A\u0001', '\uD800'], ['A', 'A (2)', 'Sheet']],
    // Excel ignores case in tab names.
    [['As-is', 'as-IS'], ['As-is', 'as-IS (2)']],
    // Tabs and line ends become a space in an XML attribute.
    [['a b', 'a\nb'], ['a b', 'a b (2)']],
    // The cut at 31 characters, and at 31 less the suffix, never leaves half of a surrogate pair.
    [[`${'x'.repeat(30)}😀`, 'x'.repeat(30)], ['x'.repeat(30), `${'x'.repeat(27)} (2)`]],
    [[`${'y'.repeat(26)}😀yyy`, `${'y'.repeat(26)}😀yyy`], [`${'y'.repeat(26)}😀yyy`, `${'y'.repeat(26)} (2)`]],
    // No apostrophe at either end, also after the cut.
    [[" 'quoted' ", `${'z'.repeat(30)}'s`], ['quoted', 'z'.repeat(30)]],
    [['_x0041_', 'A'], ['_x0041_', 'A']],
  ])('%j is written and read back as %j', (names, expected) => {
    expect(uniqueSheetNames(names)).toEqual(expected);
    expect(written(names)).toEqual(expected);
  });
});

/** Strict XML parse: throws on a character XML refuses. */
const xml = (text: string): Document => {
  const parsed = new new JSDOM('').window.DOMParser().parseFromString(text, 'image/svg+xml');
  expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
  return parsed;
};

test('toHtml and the chart SVG of a title with what XML refuses parse and hold none of it', () => {
  const title = 'a\u0001b\uFFFE\uD800 & "c" \'d\'';
  const clean = 'ab & "c" \'d\'';
  const chart = barChartSvg({ title, series: [title], groups: [{ label: title, values: [1], texts: [title] }] }, (label, text) => `${label} ${text}`);
  expect(xml(chart.svg).querySelector('title')!.textContent).toBe(clean);

  const doc: ProcessDocument = {
    locale: 'en',
    title,
    // A diagram SVG from another writer (the browser's `saveSVG`) is cleaned too.
    svg: `<svg xmlns="http://www.w3.org/2000/svg"><title>${'a\u0001b'}</title></svg>`,
    blocks: [
      { kind: 'title', text: title },
      { kind: 'image', alt: title },
      { kind: 'image', alt: title, chart: 0 },
      { kind: 'table', headers: [title], rows: [[title]] },
    ],
    charts: [{ svg: chart.svg }],
  } as ProcessDocument;
  const html = toHtml(doc);
  expect(html).not.toMatch(/[\u0001\uFFFE\p{Cs}]/u);
  const page = new JSDOM(html).window.document;
  expect(page.title).toBe(clean);
  expect(page.querySelector('td')!.textContent).toBe(clean);
  const images = [...page.querySelectorAll('img')].map((img) => Buffer.from(img.src.split(',')[1]!, 'base64').toString('utf8'));
  expect(images).toHaveLength(2);
  for (const image of images) expect(xml(image).querySelector('title')!.textContent!.startsWith('ab')).toBe(true);
});

/** Stored texts that a CSV or an XLSX export used to change on the way to another repository. */
const TEXTS = [
  '_x0041_',
  '_x000D_',
  '_x005F_',
  '_x0041_x0042_',
  '_x00e9_ and _X0041_',
  '_x0026_lt; &lt; &amp;',
  "'=1",
  "''=1",
  "'+1",
  "'-1",
  "'@a",
  '=1',
  "'quoted",
  'a\r\nb',
  'file_x0041_name.txt',
];

const AUDIT_ID = 'role-h0t3xt000000';

function withRole(description: string | undefined): ProjectDocument {
  const base = hotelTables();
  const role: CatalogObject = { type: 'role', id: AUDIT_ID, name: 'Night auditor', revision: 1, ...(description === undefined ? {} : { description }) };
  return { ...base, catalog: [...(base.catalog ?? []), ...(description === undefined ? [] : [role])] };
}

const sheetsOf = (document: ProjectDocument, format: 'xlsx' | 'csv') =>
  format === 'xlsx'
    ? readCatalogSheets('c.xlsx', catalogWorkbook(document, ['role']).bytes)
    : readCatalogSheets('role.csv', new TextEncoder().encode(catalogCsv(document, 'role').text));

describe.each(['xlsx', 'csv'] as const)('a catalog text through %s', (format) => {
  const options = format === 'xlsx' ? { format } : { format, type: 'role' };

  test.each(TEXTS)('%j is created unchanged in a repository without the role, and then changes nothing', (text) => {
    const target = withRole(undefined);
    const plan = planCatalogImport(target, sheetsOf(withRole(text), format), { ...options, createWithIds: true });
    expect(plan.refused).toEqual([]);
    const { document } = applyCatalogBatch(target, plan.rows);
    const role = (document.catalog ?? []).find((o) => o.id === AUDIT_ID)!;
    expect(role['description']).toBe(text);
    const again = planCatalogImport(document, sheetsOf(document, format), options);
    expect(again.rows.find((r) => r.id === AUDIT_ID)).toMatchObject({ action: 'nothing', fields: [] });
  });

  test.each(TEXTS)('an unmodified export of an earlier version still changes nothing: %j', (text) => {
    const document = withRole(text);
    const sheets = sheetsOf(document, format);
    const header = sheets[0]!.rows[0]!;
    const row = sheets[0]!.rows.find((r) => r[0] === AUDIT_ID)!;
    // The cell as the earlier writers left it for the reader.
    row[header.indexOf('description')] =
      format === 'xlsx' ? decodeXml(escapeXml(text).replaceAll('\r', '&#13;')) : text.startsWith("'") ? text : csvText(text);
    const plan = planCatalogImport(document, sheets, options);
    expect(plan.refused).toEqual([]);
    expect(plan.rows.find((r) => r.id === AUDIT_ID)).toMatchObject({ action: 'nothing' });
  });
});

test('the XLSX cells hold _x005F_ as Excel writes it, in headers too', () => {
  const bytes = workbook([{ name: 'S', headers: ['_x0041_'], rows: [['_x000D_x0041_'], ['_x00\u000141_']] }]);
  const sheet = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
  expect(sheet).toContain('>_x005F_x0041_<');
  expect(sheet).toContain('>_x005F_x000D_x005F_x0041_<');
  expect(readWorkbook(bytes)[0]!.rows).toEqual([['_x0041_'], ['_x000D_x0041_'], ['_x0041_']]);
});

test('the CSV rule is a round trip and still prefixes every formula sign', () => {
  for (const sign of ['=', '+', '-', '@', '\t', '\r']) {
    for (const apostrophes of ['', "'", "'''"]) {
      const text = `${apostrophes}${sign}x`;
      expect(csvText(text), JSON.stringify(text)).toBe(`'${text}`);
      expect(csvUnprefix(csvText(text))).toBe(text);
    }
  }
  for (const text of ['', "'", "''x", 'a=1', '+000001-01-01T00:00:00.000Z']) expect(csvUnprefix(csvText(text))).toBe(text);
});

test('a long run of apostrophes and of spaces is read in linear time', () => {
  const start = performance.now();
  csvUnprefix(csvText(`${"'".repeat(1_000_000)}x`));
  uniqueSheetNames([`a${' '.repeat(1_000_000)}b`, `${"'".repeat(1_000_000)}c`]);
  expect(performance.now() - start).toBeLessThan(5_000);
});

test.each(['xlsx', 'csv'] as const)('a measurement text goes through %s to a repository without it unchanged (#964)', async (format) => {
  const origins = ['_x0041_', '_x000D_', "'=1", "''=1", '=1'];
  const source = await kpiHotelRepository();
  const measured = (document: ProjectDocument, list: NonNullable<ProjectDocument["measurements"]>) => withMeasurements(document, list);
  const measurements = origins.map((origin, i) => ({ date: `2026-01-0${i + 1}`, value: i, unit: 'min', source: 'observed' as const, origin }));
  const full = measured(source, [{ type: 'kpi-observation', id: CHECK_IN_TIME, measurements }]);
  const table = await measurementTable(full, await usageIndex(full));
  const bytes = format === 'csv' ? new TextEncoder().encode(measurementTableCsv(table).text) : measurementTableWorkbook(table).bytes;
  const plan = planMeasurementImport(measured(source, []), readCatalogSheets(`m.${format}`, bytes));
  expect(plan.refused).toEqual([]);
  expect(plan.rows.filter((r) => r.kpi === CHECK_IN_TIME).map((r) => r.entry.origin)).toEqual(origins);
});
