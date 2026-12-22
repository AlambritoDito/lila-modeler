/**
 * KPI measurements to and from Excel and CSV (#964, RM-05 § 8), on the KPI Hotel of #959. Every sheet
 * goes through the real writers and readers unless a test says otherwise; the date and percentage
 * cells are put into a workbook of our own writer by editing its parts, for no Excel is at hand.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  applyMeasurementImport,
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  measurementProblemText,
  measurementTable,
  measurementTableCsv,
  measurementTableWorkbook,
  planMeasurementImport,
  processesOf,
  readCatalogSheets,
  usageIndex,
  usageOfReadable,
  withMeasurements,
  withProcesses,
  type CatalogObject,
  type Measurement,
  type MeasurementFile,
  type MeasurementPlan,
  type ProjectDocument,
} from '../../src/project/index.js';
import { recordMeasurements } from '../../src/project/measurements.js';
import { workbook, type CellValue } from '../../src/xlsx.js';
import type { ReadSheet } from '../../src/xlsx-read.js';
import { CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, GUEST_SATISFACTION, KPI_CATALOG, KPI_MISSING, kpiHotelRepository } from './fixtures/kpi-hotel.js';
import { CHECK_IN, hotelWith, measuredHotel, textOf, TIME, TIME_ENTRY } from './fixtures/measurements-hotel.js';

const HEADER = ['kpi', 'kpi.name', 'process', 'process.name', 'element', 'element.name', 'date', 'value', 'unit', 'source', 'origin'];
const FORMATS = ['xlsx', 'csv'] as const;
type Format = (typeof FORMATS)[number];

const fileOf = (id: string, measurements: readonly Measurement[]): MeasurementFile => ({ formatVersion: 1, type: 'kpi-observation', id, measurements });
const at = (date: string, value: number, more: Partial<Measurement> = {}): Measurement => ({ date, value, source: 'manual', ...more });
const hotel = async (): Promise<ProjectDocument> => decodeLila(await hotelWith({ [TIME_ENTRY]: TIME }));
/** `document` with these measurement lists, and the KPIs changed by `kpis`. */
const holding = (document: ProjectDocument, lists: Readonly<Record<string, readonly Measurement[]>>, kpis: Readonly<Record<string, object>> = {}): ProjectDocument => ({
  ...withMeasurements(document, Object.entries(lists).map(([id, list]) => fileOf(id, list))),
  catalog: document.catalog!.map((o) => (o.type === 'kpi' && Object.hasOwn(kpis, o.id) ? { ...o, ...kpis[o.id] } : o)),
});

/** What a person's file with these rows reads as; the first row is the header. */
const sheetOf = (format: Format, rows: readonly (readonly CellValue[])[], name = 'kpi-observation'): ReadSheet[] => {
  const [headers, ...rest] = rows;
  return format === 'xlsx'
    ? readCatalogSheets('m.xlsx', workbook([{ name, headers: headers as string[], rows: rest }]))
    : readCatalogSheets('m.csv', strToU8(rows.map((row) => row.map((c) => (/[",\n]/.test(String(c ?? '')) ? `"${String(c).replaceAll('"', '""')}"` : String(c ?? ''))).join(',')).join('\r\n')));
};
/** The export of `document` as the import reads it. */
const exported = async (document: ProjectDocument, format: Format): Promise<ReadSheet[]> => {
  const table = await measurementTable(document, (await usageOfReadable(document)).index);
  return format === 'xlsx' ? readCatalogSheets('m.xlsx', measurementTableWorkbook(table).bytes) : readCatalogSheets('m.csv', strToU8(measurementTableCsv(table).text));
};
/** The same sheets with some cells of `kpi-observation` changed: `[row, column, value]`, row 1 the header; `null` drops the row's cells. */
const changed = (sheets: ReadSheet[], edits: readonly (readonly [number, string, string | number | null])[]): ReadSheet[] =>
  sheets.map((sheet) => {
    const rows = sheet.rows.map((row) => [...row]);
    for (const [row, column, value] of edits) rows[row - 1]![HEADER.indexOf(column)] = value;
    return { ...sheet, rows };
  });
const actions = (plan: MeasurementPlan): string[] => plan.rows.map((r) => `${r.row} ${r.action}`);
const refusals = (plan: MeasurementPlan): string[] => plan.refused.map((r) => `${r.row} ${r.column ?? '-'} ${r.reason}`);
const expectNoOp = async (document: ProjectDocument, measurements: number): Promise<void> => {
  for (const format of FORMATS) {
    const sheets = await exported(document, format);
    for (const replace of [false, true]) {
      const plan = planMeasurementImport(document, sheets, { replace });
      expect(refusals(plan)).toEqual([]);
      expect(plan.rows.map((r) => r.action)).toEqual(new Array(measurements).fill('unchanged'));
      const result = applyMeasurementImport(document, plan);
      expect(result.changed).toBe(false);
      expect(result.document).toBe(document);
    }
  }
};

describe('the export (RM-05 § 8.1)', () => {
  it('golden: the header, the three measurements and exactly the two blank rows', async () => {
    const document = await hotel();
    const table = await measurementTable(document, await usageIndex(document));
    expect(table.columns).toEqual(HEADER);
    const { text, report } = measurementTableCsv(table);
    expect(report).toEqual({ lossy: [], tooLong: [] });
    // A snapshot is compared without its CRs.
    expect(text.match(/\r\n/g)).toHaveLength(text.split('\n').length - 1);
    await expect(text).toMatchFileSnapshot('golden/kpi-observation.csv');
    const blank = table.rows.filter((row) => row[6] === undefined && row[7] === undefined);
    expect(blank.map((row) => [row[0], row[2] ?? null, row[4] ?? null])).toEqual([[CHECK_IN_TIME, CHECK_IN, null], [GUEST_SATISFACTION, null, null]]);
    expect(table.rows).toHaveLength(5);
    // The workbook is the same table, its dates texts and its values numbers.
    const [sheet, ...others] = readCatalogSheets('m.xlsx', measurementTableWorkbook(table).bytes);
    expect(others).toEqual([]);
    expect(sheet!.name).toBe('kpi-observation');
    expect(sheet!.rows[0]).toEqual(HEADER);
    expect(sheet!.rows[1]!.slice(6)).toEqual(['2026-10-31', 5.2, 'min', 'observed', 'Front desk log']);
    expect(sheet!.dates).toBeUndefined();
  });

  it('past values of a simulated KPI and those of a missing one are rows; a file that cannot be read has none', async () => {
    const document = holding(await hotel(), { [CHECK_IN_TIME_SIMULATED]: [at('2026-01-31', 1)], [KPI_MISSING]: [at('2026-01-31', 2, { process: 'process-gone', element: 'Task_Gone' })] });
    const table = await measurementTable(document, await usageIndex(document));
    expect(table.rows.filter((r) => r[7] !== undefined).map((r) => [r[0], r[1], r[3], r[5], r[7]])).toEqual([
      [CHECK_IN_TIME_SIMULATED, 'Check-in time, simulated', null, null, 1],
      [KPI_MISSING, `[${KPI_MISSING}]`, '[process-gone]', '[Task_Gone]', 2],
    ]);
    const broken = decodeLila(await hotelWith({ [TIME_ENTRY]: '{not json' }));
    expect((await measurementTable(broken, await usageIndex(broken))).rows.map((r) => r[0])).toEqual([GUEST_SATISFACTION]);
  });

  it('a filled in template row imports; no column is about a person', async () => {
    const document = await hotel();
    for (const format of FORMATS) {
      const sheets = await exported(document, format);
      const row = sheets[0]!.rows.findIndex((r) => r[0] === GUEST_SATISFACTION) + 1;
      const plan = planMeasurementImport(document, changed(sheets, [[row, 'date', '2026-12-31'], [row, 'value', format === 'csv' ? '91' : 91]]));
      expect(plan.rows.find((r) => r.row === row)).toEqual({ row, action: 'add', kpi: GUEST_SATISFACTION, entry: { date: '2026-12-31', value: 91, unit: '%', source: 'manual' }, discarded: [] });
    }
    expect(HEADER.filter((c) => /person|owner|author|by/i.test(c))).toEqual([]);
  });
});

describe('an unmodified export changes nothing', () => {
  it('the hotel, and its archive keeps its bytes', async () => {
    const { document, preserved } = decodeLilaArchive(await measuredHotel());
    await expectNoOp(document, 5);
    const result = applyMeasurementImport(document, planMeasurementImport(document, await exported(document, 'xlsx')));
    expect(encodeLila(result.document, preserved)).toEqual(encodeLila(document, preserved));
  });

  it('a conflict, duplicates, other units, simulated, read-only and missing KPIs, a process that is gone', async () => {
    const same = at('2026-01-31', 3, { unit: 'min' });
    const document = holding(
      await hotel(),
      {
        [CHECK_IN_TIME]: [
          same, { ...same },
          at('2026-02-28', 1, { unit: 'min' }), at('2026-02-28', 2, { unit: 'min' }), at('2026-02-28', 1), at('2026-02-28', 1, { unit: 'min', note: 'x' }),
          at('2026-03-31', 4, { unit: 'mins' }), at('2026-04-30', 5),
          at('2026-05-31', 5, { process: 'process-gone' }), at('2026-05-31', 5, { process: CHECK_IN, element: 'Process_CheckIn' }),
        ],
        [CHECK_IN_TIME_SIMULATED]: [at('2026-01-31', 7, { unit: 'min' })],
        [GUEST_SATISFACTION]: [at('2026-01-31', 90, { unit: '%' })],
        [KPI_MISSING]: [at('2026-01-31', 7, { unit: 'x' })],
      },
      { [GUEST_SATISFACTION]: { tolerance: -1 } },
    );
    await expectNoOp(document, 12);
  });

  it('texts and numbers a sheet changes on the way', async () => {
    const origins = ['=1+1', "'=1+1", '-5', '@home', ' padded ', '007', '1e3', '2026-01-01', 'TRUE', 'a\u0001b', '\u0001', 'x_x0041_y', '_x000A_', '\ud800x', 'tab\there', 'a,"b";c', '95%', 'año'];
    const numbers = [1e21, 1e-7, -0, 0.1 + 0.2, -3.5, Number.MAX_VALUE, 5e-324, 123456789012345680];
    const elements = ['constructor', '__proto__', 'toString', "'=x", '=x', 'a\u0001', 'a', ' a ', 'T_x0041_', '\ud800'];
    const list = [
      ...origins.map((origin, i) => at(`2020-01-${String(i + 1).padStart(2, '0')}`, i, { origin, unit: 'min' })),
      ...numbers.map((value, i) => at(`2021-01-${String(i + 1).padStart(2, '0')}`, value, { unit: 'min' })),
      ...elements.map((element, i) => at('2022-01-01', i, { process: CHECK_IN, element, unit: 'min' })),
      // An element a workbook cannot write at all is there an empty cell, as the process itself.
      at('2022-01-01', 98, { process: CHECK_IN, element: '\u0001', unit: 'min' }), at('2022-01-01', 99, { process: CHECK_IN, unit: 'min' }),
      at('2023-01-01', 1, { unit: '=m' }), at('2023-01-02', 1, { unit: ' min ' }), at('2023-01-03', 1, { unit: 'm\r\nn' }), at('2023-01-04', 1, { unit: '\u0001' }), at('2023-01-05', 1, { unit: "\ufeff'-" }),
    ];
    await expectNoOp(holding(await hotel(), { [CHECK_IN_TIME]: list }), list.length);
  });

  it('a changed value keeps the text the sheet could not carry; an element spelled like another is not guessed, nor one read as an escape', async () => {
    const document = holding(await hotel(), {
      [CHECK_IN_TIME]: [at('2020-01-01', 1, { origin: "'=x", unit: 'min' }), ...[' =x ', '=x'].map((element, i) => at('2022-01-01', i, { process: CHECK_IN, element, unit: 'min' }))],
    });
    const sheets = await exported(document, 'csv');
    const plan = planMeasurementImport(document, changed(sheets, [[2, 'value', '9'], [4, 'value', '9']]), { replace: true });
    expect(plan.rows[0]).toMatchObject({ row: 2, action: 'replace', entry: { value: 9, origin: "'=x" } });
    expect(refusals(plan)).toEqual(['4 element invalid']);
    expect(measurementProblemText(plan.refused[0]!.problem)).toContain('writes two stored elements the same way');
    expect(measurementProblemText(plan.refused[0]!.problem, 'es')).toContain('escribe igual dos elementos guardados');
    // `'=x` and `=x` are two cells of a CSV (#1048): neither is taken for the other.
    const apart = holding(await hotel(), { [CHECK_IN_TIME]: ["'=x", '=x'].map((element, i) => at('2022-01-01', i, { process: CHECK_IN, element, unit: 'min' })) });
    const told = planMeasurementImport(apart, changed(await exported(apart, 'csv'), [[3, 'value', '9'], [4, 'value', '8']]), { replace: true });
    expect(refusals(told)).toEqual([]);
    expect(told.rows.map((r) => [r.entry.element, r.entry.value])).toEqual([["'=x", 9], ['=x', 8]]);
    // A template row of an element whose id reads as an escape keeps it.
    const processes = [...processesOf(await hotel())].map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replaceAll('Task_Verify', 'Task_x0041_1') } }));
    const renamed = withMeasurements(withProcesses(await hotel(), processes, { repository: true }), []);
    const template = await exported(renamed, 'xlsx');
    const row = template[0]!.rows.findIndex((r) => r[4] === 'Task_x0041_1') + 1;
    expect(row).toBeGreaterThan(1);
  });
});

describe('the import (RM-05 § 8.2)', () => {
  it('another value is refused without replace, old next to new, and the rest is written', async () => {
    const document = await hotel();
    for (const format of FORMATS) {
      const sheets = changed(await exported(document, format), [[3, 'value', format === 'csv' ? '4.4' : 4.4], [4, 'date', '2026-12-31'], [4, 'value', 3]]);
      const plan = planMeasurementImport(document, sheets);
      expect(actions(plan)).toEqual(['2 unchanged', '4 add', '5 unchanged']);
      expect(refusals(plan)).toEqual(['3 value exists']);
      const stored = { date: '2026-11-30', value: 4.6, unit: 'min', source: 'observed', origin: 'Front desk log' };
      expect(plan.refused[0]!.problem).toMatchObject({ stored: [stored], given: { value: 4.4 } });
      expect(measurementProblemText(plan.refused[0]!.problem)).toMatch(/^E-MEDICION: row 3: .*stored .*4\.6.* given .*4\.4/);
      const result = applyMeasurementImport(document, plan);
      expect(result).toMatchObject({ changed: true, discarded: [], replaced: [] });
      expect(result.added).toEqual([{ process: CHECK_IN, date: '2026-12-31', value: 3, unit: 'min', source: 'observed' }]);
      expect(result.document.measurements![0]!.measurements).toHaveLength(4);

      const settled = planMeasurementImport(document, sheets, { replace: true });
      expect(actions(settled)).toEqual(['2 unchanged', '3 replace', '4 add', '5 unchanged']);
      expect(settled.rows[1]).toEqual({ row: 3, action: 'replace', kpi: CHECK_IN_TIME, entry: { ...stored, value: 4.4 }, discarded: [stored] });
      expect(applyMeasurementImport(document, settled).discarded).toEqual([stored]);
      // The same sheet again changes nothing.
      const after = applyMeasurementImport(document, settled).document;
      expect(applyMeasurementImport(after, planMeasurementImport(after, sheets, { replace: true })).document).toBe(after);
    }
  });

  it('an empty origin cell removes the origin; without the column, or with an empty source, nothing is compared', async () => {
    const document = await hotel();
    const sheets = changed(await exported(document, 'xlsx'), [[2, 'origin', null]]);
    expect(refusals(planMeasurementImport(document, sheets))).toEqual(['2 origin exists']);
    const plan = planMeasurementImport(document, sheets, { replace: true });
    expect(plan.rows[0]).toMatchObject({ action: 'replace', entry: { value: 5.2 } });
    expect(plan.rows[0]!.entry).not.toHaveProperty('origin');
    const short = [['kpi', 'date', 'value'], [CHECK_IN_TIME, '2026-10-31', 5.2], [CHECK_IN_TIME, '2026-11-30', 4.4]];
    const given = planMeasurementImport(document, sheetOf('xlsx', short), { replace: true });
    expect(actions(given)).toEqual(['2 unchanged', '3 replace']);
    expect(given.rows[1]!.entry).toEqual({ date: '2026-11-30', value: 4.4, unit: 'min', source: 'observed', origin: 'Front desk log' });
    expect(actions(planMeasurementImport(document, changed(sheets, [[2, 'origin', 'Front desk log'], [2, 'source', ' ']])))).toEqual(['2 unchanged', '3 unchanged', '5 unchanged']);
  });

  it('a unit that is not given is the KPI\'s: absent, it does not equal a value without one; an empty cell does', async () => {
    const document = holding(await hotel(), { [CHECK_IN_TIME]: [at('2026-10-31', 5), at('2026-11-30', 6, { unit: 'mins' })] });
    const rows = [[CHECK_IN_TIME, '2026-10-31', 5], [CHECK_IN_TIME, '2026-11-30', 6]];
    expect(refusals(planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value'], ...rows])))).toEqual(['2 unit exists', '3 unit exists']);
    const empty = planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value', 'unit'], ...rows.map((r) => [...r, ''])]), { replace: true });
    expect(actions(empty)).toEqual(['2 unchanged', '3 replace']);
    expect(empty.rows[1]!.entry).toEqual({ date: '2026-11-30', value: 6, unit: 'min', source: 'manual' });
  });

  it('only kpi, date and value import; the unknown columns are said, the names never read', async () => {
    const document = await hotel();
    for (const format of FORMATS) {
      const plan = planMeasurementImport(document, sheetOf(format, [['Notes', 'value', 'constructor', 'date', 'kpi', 'Notes', '__proto__', 'kpi.name'], ['n', 91, 'c', '2026-12-31', GUEST_SATISFACTION, 'm', 'p', 'Another name']], 'Hoja1'));
      expect(plan.ignoredColumns).toEqual(['Notes', 'constructor', '__proto__']);
      expect(plan.rows).toEqual([{ row: 2, action: 'add', kpi: GUEST_SATISFACTION, entry: { date: '2026-12-31', value: 91, unit: '%', source: 'manual' }, discarded: [] }]);
    }
  });

  it('a bpmn:process in element is the process itself, and the same measurement as an empty one', async () => {
    const document = await hotel();
    const rows = [['kpi', 'process', 'element', 'date', 'value'], [CHECK_IN_TIME, CHECK_IN, 'Process_CheckIn', '2026-12-31', 3], [CHECK_IN_TIME, CHECK_IN, 'Task_Verify', '2026-12-31', 3], [CHECK_IN_TIME, CHECK_IN, 'Task_Verify', '2027-01-31', 3]];
    const plan = planMeasurementImport(document, sheetOf('xlsx', rows));
    expect(plan.rows[0]!.entry).toEqual({ process: CHECK_IN, date: '2026-12-31', value: 3, unit: 'min', source: 'observed' });
    expect(plan.warnings).toEqual([{ code: 'element-not-checked', row: 3, process: CHECK_IN, element: 'Task_Verify' }]);
    expect(refusals(planMeasurementImport(document, sheetOf('xlsx', [...rows, [CHECK_IN_TIME, CHECK_IN, null, '2026-12-31', 3]])))).toEqual(['2 date duplicate-row', '5 date duplicate-row']);
  });

  it('ids named like object members are only ids', async () => {
    const document = await hotel();
    for (const format of FORMATS) {
      const rows = [['kpi', 'process', 'element', 'date', 'value', 'constructor'], ...['__proto__', 'toString', 'constructor'].map((element, i) => [GUEST_SATISFACTION, CHECK_IN, element, '2026-12-31', i, 'x'])];
      const result = applyMeasurementImport(document, planMeasurementImport(document, sheetOf(format, rows)));
      expect(result.added.map((m) => [m.element, m.value])).toEqual([['__proto__', 0], ['toString', 1], ['constructor', 2]]);
      await expectNoOp(result.document, 6);
    }
    expect(refusals(planMeasurementImport(document, sheetOf('csv', [['kpi', 'process', 'date', 'value'], ['constructor', 'constructor', '2026-12-31', 1], ['valueof', '', '2026-12-31', 1]])))).toEqual(['2 process no-process', '3 kpi no-kpi']);
  });

  it('applied to a document that changed, it is planned again', async () => {
    const document = await hotel();
    const plan = planMeasurementImport(document, changed(await exported(document, 'csv'), [[3, 'value', '4.4']]), { replace: true });
    const other = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-11-30', value: 4 }], { replace: true }).document;
    const result = applyMeasurementImport(other, plan);
    expect(result.plan).not.toBe(plan);
    expect(result.discarded.map((m) => m.value)).toEqual([4]);
    expect(result.document.measurements![0]!.measurements.map((m) => m.value)).toEqual([5.2, 4.4, 1.5]);
    expect(applyMeasurementImport(document, plan).plan).toBe(plan);
    // Without the KPI nothing is written.
    const without = { ...withMeasurements(document, []), catalog: document.catalog!.filter((o) => o.type !== 'kpi') };
    expect(applyMeasurementImport(without, plan)).toMatchObject({ changed: false, document: without });
  });

  it('a field this build does not know stays on a replace', async () => {
    const document = decodeLila(await measuredHotel());
    const plan = planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value', 'unit'], [GUEST_SATISFACTION, '2026-12-31', 92, '%']]), { replace: true });
    expect(plan.rows[0]!.entry).toEqual({ date: '2026-12-31', value: 92, unit: '%', source: 'manual', note: 'card' });
    expect(applyMeasurementImport(document, plan).document.measurements!.find((f) => f.id === GUEST_SATISFACTION)).toHaveProperty('survey');
  });
});

describe('conflicts and duplicates (RM-05 § 8.2)', () => {
  const D = '2026-11-30';
  const A = at(D, 1, { unit: 'min', origin: 'a' });
  const B = at(D, 2, { unit: 'min', source: 'observed', note: 'kept' });
  const C = at(D, 1, { unit: 'min', origin: 'c' });
  const HEAD = ['kpi', 'date', 'value', 'unit', 'source', 'origin'];
  const rowOf = (m: Measurement): CellValue[] => [CHECK_IN_TIME, m.date, m.value, m.unit, m.source, m.origin];
  const conflicted = async (list: readonly Measurement[] = [A, B, C]): Promise<ProjectDocument> => holding(await hotel(), { [CHECK_IN_TIME]: list });

  it('one row with replace leaves one entry, also an equal one, and lists every discarded one', async () => {
    const document = await conflicted();
    const equal = planMeasurementImport(document, sheetOf('xlsx', [HEAD, rowOf(B)]), { replace: true });
    expect(equal.rows).toEqual([{ row: 2, action: 'replace', kpi: CHECK_IN_TIME, entry: B, discarded: [A, C] }]);
    expect(applyMeasurementImport(document, equal).document.measurements![0]!.measurements).toEqual([B]);
    const other = planMeasurementImport(document, sheetOf('xlsx', [HEAD, rowOf(at(D, 9))]), { replace: true });
    expect(applyMeasurementImport(document, other).discarded).toEqual([A, B, C]);
    // What is not given comes from the one it equals; from the KPI when there is more than one.
    const short = (value: number) => planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value'], [CHECK_IN_TIME, D, value]]), { replace: true }).rows[0]!.entry;
    expect(short(2)).toEqual(B);
    expect(short(1)).toEqual({ date: D, value: 1, unit: 'min', source: 'observed' });
  });

  it('several rows with replace are all refused, equal or not, unless they bring each entry exactly once', async () => {
    const document = await conflicted();
    const plan = (rows: readonly CellValue[][], replace = true): MeasurementPlan => planMeasurementImport(document, sheetOf('xlsx', [HEAD, ...rows]), { replace });
    const [a, b, c] = [A, B, C].map(rowOf) as [CellValue[], CellValue[], CellValue[]];
    expect(refusals(plan([a, b]))).toEqual(['2 date duplicate-row', '3 date duplicate-row']);
    expect(refusals(plan([a, a]))).toHaveLength(2);
    expect(refusals(plan([a, b, c, c]))).toHaveLength(4);
    expect(refusals(plan([a, b, b]))).toHaveLength(3);
    expect(refusals(plan([a, b, c, rowOf(at(D, 9))]))).toHaveLength(4);
    expect(actions(plan([c, a, b]))).toEqual(['2 unchanged', '3 unchanged', '4 unchanged']);
    expect(plan([a, b]).refused[0]!.problem).toMatchObject({ sameAs: 3 });
    // Without replace nothing is discarded.
    expect(actions(plan([a, b, b], false))).toEqual(['2 unchanged', '3 unchanged', '4 unchanged']);
    expect(refusals(plan([a, rowOf(at(D, 9))], false))).toEqual(['3 value exists']);
    expect(refusals(plan([a, rowOf(at(D, 9)), rowOf(at(D, 8))], false))).toEqual(['3 date duplicate-row', '4 date duplicate-row']);
  });

  it('cells not given still pair rows and entries, whatever their order', async () => {
    const list = [at(D, 1, { unit: 'min' }), at(D, 1, { unit: 'min', source: 'observed' })];
    const document = await conflicted(list);
    const plan = (rows: readonly CellValue[][]): MeasurementPlan => planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value', 'unit', 'source'], ...rows.map((r) => [CHECK_IN_TIME, D, 1, ...r])]), { replace: true });
    for (const rows of [[['min', ''], ['', 'manual']], [['', 'manual'], ['min', '']], [['', ''], ['', '']]]) expect(actions(plan(rows))).toEqual(['2 unchanged', '3 unchanged']);
    expect(refusals(plan([['', 'manual'], ['min', 'manual']]))).toHaveLength(2);
  });

  it('with replace, two different rows for one day write nothing, however often; an equal pair stays unchanged (#1085)', async () => {
    const stored = at(D, 4.6, { unit: 'min', source: 'observed', origin: 'log' });
    const document = await conflicted([stored]);
    for (const format of FORMATS) {
      const sheets = sheetOf(format, [HEAD, rowOf(stored), rowOf({ ...stored, value: 4.4 })]);
      let current = document;
      for (let time = 0; time < 3; time++) {
        const plan = planMeasurementImport(current, sheets, { replace: true });
        expect([actions(plan), refusals(plan)]).toEqual([[], ['2 date duplicate-row', '3 date duplicate-row']]);
        current = applyMeasurementImport(current, plan).document;
      }
      expect(current).toBe(document);
      // Both equal the stored value: that one leaves out what the other gives does not make them differ.
      const equal = planMeasurementImport(document, sheetOf(format, [HEAD, rowOf(stored), [CHECK_IN_TIME, D, 4.6, '', '', 'log']]), { replace: true });
      expect([actions(equal), refusals(equal)]).toEqual([['2 unchanged', '3 unchanged'], []]);
      // A row that cannot be read differs too.
      const broken = planMeasurementImport(document, sheetOf(format, [HEAD, rowOf(stored), [CHECK_IN_TIME, D, '4,6']]), { replace: true });
      expect(refusals(broken)).toEqual(['2 date duplicate-row', '3 value cell-type']);
    }
  });

  it('elements a sheet spells alike, one with a conflict: the unmodified export is a no-op either way (#1085)', async () => {
    const on = (element: string, value: number): Measurement => at(D, value, { process: CHECK_IN, element, unit: 'min' });
    for (const [alone, twice] of [[' A', 'A'], ['A', ' A']] as const) {
      await expectNoOp(await conflicted([on(alone, 1), on(twice, 1), on(twice, 2)]), 3);
    }
  });

  it('outside a conflict: the row that equals is unchanged, one other row is judged alone, two are both refused', async () => {
    const document = await conflicted([A]);
    const plan = (rows: readonly Measurement[], replace = false): MeasurementPlan => planMeasurementImport(document, sheetOf('csv', [HEAD, ...rows.map(rowOf)]), { replace });
    expect([actions(plan([A, A])), refusals(plan([A, A]))]).toEqual([['2 unchanged', '3 unchanged'], []]);
    expect([actions(plan([A, B])), refusals(plan([A, B]))]).toEqual([['2 unchanged'], ['3 value exists']]);
    expect([actions(plan([A, B], true)), refusals(plan([A, B], true))]).toEqual([[], ['2 date duplicate-row', '3 date duplicate-row']]);
    expect(actions(plan([A, A], true))).toEqual(['2 unchanged', '3 unchanged']);
    expect(actions(plan([B], true))).toEqual(['2 replace']);
    expect(refusals(plan([at('2027-01-31', 1), at('2027-01-31', 1)]))).toEqual(['2 date duplicate-row', '3 date duplicate-row']);
    // A row that cannot be read still says there are two for the measurement.
    const broken = planMeasurementImport(document, sheetOf('csv', [HEAD, [CHECK_IN_TIME, D, '4,6'], rowOf(B)]), { replace: true });
    expect(refusals(broken)).toEqual(['2 value cell-type', '3 date duplicate-row']);
  });
});

/** A real workbook whose `date` and `value` cells take a number format: `[date serial, its format, value, its format]`. */
function styled(rows: readonly (readonly [number | string, string | null, number | string, string | null])[], date1904 = false): ReadSheet[] {
  const formats = [...new Set(rows.flatMap((r) => [r[1], r[3]]).filter((f): f is string => f !== null))];
  const parts = unzipSync(workbook([{ name: 'kpi-observation', headers: ['kpi', 'date', 'value'], rows: rows.map((r) => [CHECK_IN_TIME, r[0], r[2]]) }]));
  const edit = (name: string, change: (xml: string) => string): void => {
    parts[name] = strToU8(change(strFromU8(parts[name]!)));
  };
  edit('xl/styles.xml', (xml) =>
    xml
      .replace(/<numFmts[\s\S]*?<\/numFmts>/, `<numFmts>${formats.map((f, i) => `<numFmt numFmtId="${200 + i}" formatCode="${f}"/>`).join('')}</numFmts>`)
      .replace(/<cellXfs[\s\S]*?<\/cellXfs>/, `<cellXfs><xf numFmtId="0"/>${formats.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join('')}</cellXfs>`));
  edit('xl/worksheets/sheet1.xml', (xml) =>
    rows.reduce((text, r, i) => ([['B', r[1]], ['C', r[3]]] as const).reduce((t, [column, format]) => (format === null ? t : t.replace(`r="${column}${i + 2}"`, `r="${column}${i + 2}" s="${formats.indexOf(format) + 1}"`)), text), xml));
  if (date1904) edit('xl/workbook.xml', (xml) => xml.replace('<sheets>', '<workbookPr date1904="1"/><sheets>'));
  return readCatalogSheets('m.xlsx', zipSync(parts));
}

describe('cells (RM-05 § 8.1)', () => {
  it('a date cell is the same day in a workbook of 1900 and in one of 1904, its time dropped', async () => {
    const document = await hotel();
    const serial = (Date.UTC(2026, 11, 31) - Date.UTC(1899, 11, 30)) / 86_400_000;
    for (const [sheets, plus] of [[styled([[serial, 'yyyy-mm-dd', 1, null], [serial + 1.75, 'dd/mm/yyyy h:mm', 2, null]]), 0], [styled([[serial - 1462, 'yyyy-mm-dd', 1, null], [serial - 1462 + 1.75, 'dd/mm/yyyy h:mm', 2, null]], true), 1462]] as const) {
      expect(sheets[0]!.date1904 ?? false).toBe(plus > 0);
      expect(planMeasurementImport(document, sheets).rows.map((r) => [r.entry.date, r.entry.value])).toEqual([['2026-12-31', 1], ['2027-01-01', 2]]);
    }
    // A real date cell of a stored day is that day.
    const stored = (Date.UTC(2026, 10, 30) - Date.UTC(1899, 11, 30)) / 86_400_000;
    expect(actions(planMeasurementImport(document, styled([[stored, 'yyyy-mm-dd', 4.6, null]])))).toEqual(['2 unchanged']);
  });

  it('what a cell shows is what it must hold: percentages, dates, times, early serials and plain numbers are refused', async () => {
    const document = await hotel();
    const day = '2027-01-31';
    const plan = planMeasurementImport(document, styled([
      [day, null, 0.95, '0%'], [day, null, 0.5, 'h:mm'], [day, null, 46000, 'yyyy-mm-dd'], [day, null, '4,6', null],
      [46000, null, 1, null], [60, 'yyyy-mm-dd', 1, null], [0.5, 'h:mm', 1, null], ['31/01/2027', null, 1, null], [3e9, 'yyyy-mm-dd', 1, null],
      ['2026-02-30', null, 1, null], [61, 'yyyy-mm-dd', 1, null], ['', null, 1, null],
    ]));
    expect(refusals(plan)).toEqual([
      ...[2, 3, 4, 5].map((row) => `${row} value cell-type`), ...[6, 7, 8, 9, 10].map((row) => `${row} date cell-type`), '11 date invalid', '13 date invalid',
    ]);
    expect(plan.rows.map((r) => r.entry.date)).toEqual(['1900-03-01']);
    expect(refusals(planMeasurementImport(document, styled([[0.5, 'h:mm', 1, null], [-1, 'yyyy-mm-dd', 1, null]], true)))).toEqual(['2 date cell-type', '3 date cell-type']);
    const csv = planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value'], ...['4,6', '95%', '1e999', 'TRUE', '#N/A'].map((value, i) => [CHECK_IN_TIME, `2027-01-0${i + 1}`, value]), [CHECK_IN_TIME, '2027-01-09', ''], [CHECK_IN_TIME, '2027-01-10', ' 1.50 ']]));
    expect(refusals(csv)).toEqual([...[2, 3, 4, 5, 6].map((row) => `${row} value cell-type`), '7 value invalid']);
    expect(csv.rows[0]!.entry.value).toBe(1.5);
  });

  it('a date where a text goes, and a formula without a value, are refused and never read as empty', async () => {
    const document = await hotel();
    const [sheet] = sheetOf('xlsx', [['kpi', 'date', 'value', 'origin'], [CHECK_IN_TIME, '2026-10-31', 5.2, 46000], [CHECK_IN_TIME, '2026-11-30', 4.6, null], [CHECK_IN_TIME, null, null, null]]);
    const plan = planMeasurementImport(document, [{ ...sheet!, dates: [{ row: 2, column: 3 }], uncached: [{ row: 3, column: 3 }, { row: 4, column: 2 }] }], { replace: true });
    expect(plan.rows).toEqual([]);
    expect(refusals(plan)).toEqual(['2 origin cell-type', '3 origin cell-type', '4 date invalid']);
  });
});

describe('refusals', () => {
  it('each reason, with its row and column, in both languages', async () => {
    const base = await hotel();
    const document: ProjectDocument = {
      ...withMeasurements(base, [...base.measurements!, fileOf(KPI_MISSING, [at('2026-01-31', 1)])]),
      catalog: [...base.catalog!, ...[{ id: 'kpi-readonly', target: '4' }, { id: 'kpi-broken' }, { id: 'kpi-nosource' }].map((o) => ({ type: 'kpi', name: o.id, revision: 1, ...o }) as CatalogObject)],
      problems: [{ file: 'records/kpi-observation/kpi-broken.json', message: 'x' }],
    };
    const D = '2027-01-31';
    const rows: (readonly [readonly CellValue[], string])[] = [
      [[CHECK_IN_TIME, '', '', D, '4,6'], 'value cell-type'],
      [['Check-in time', '', '', D, 1], 'kpi invalid'],
      [['', '', '', D, 1], 'kpi invalid'],
      [[CHECK_IN_TIME, 'Check-in!', '', D, 1], 'process invalid'],
      [[CHECK_IN_TIME, '', 'Task_Verify', D, 1], 'element invalid'],
      [[CHECK_IN_TIME, CHECK_IN, 'e1', D, 1, 'x'.repeat(33)], 'unit invalid'],
      [[CHECK_IN_TIME, CHECK_IN, 'e2', D, 1, '', 'simulated'], 'source invalid'],
      [[CHECK_IN_TIME, CHECK_IN, 'e3', D, 1, '', '', 'secret'.repeat(40)], 'origin invalid'],
      [['kpi-h9gh0st0001x', '', '', D, 1], 'kpi no-kpi'],
      [[KPI_MISSING, '', '', '2026-01-31', 2], 'kpi no-kpi'],
      [[CHECK_IN_TIME_SIMULATED, '', '', D, 1], 'kpi simulated'],
      [['kpi-readonly', '', '', D, 1], 'kpi read-only'],
      [['kpi-broken', '', '', D, 1], 'kpi unreadable'],
      [[CHECK_IN_TIME, 'process-gone', '', D, 1], 'process no-process'],
      [['kpi-nosource', '', '', D, 1], 'source no-source'],
      [[CHECK_IN_TIME, '', '', D, 1, 'mins'], 'unit unit-mismatch'],
      [[GUEST_SATISFACTION, '', '', D, 1], 'date duplicate-row'],
      [[GUEST_SATISFACTION, '', '', D, 1], 'date duplicate-row'],
      [[CHECK_IN_TIME, '', '', '2026-11-30', 1], 'value exists'],
    ];
    const plan = planMeasurementImport(document, sheetOf('xlsx', [['kpi', 'process', 'element', 'date', 'value', 'unit', 'source', 'origin'], ...rows.map(([row]) => row)]));
    expect(plan.rows).toEqual([]);
    // The first row shares its measurement with the one of another unit, which is why both are refused.
    expect(refusals(plan)).toEqual(rows.map(([, text], i) => `${i + 2} ${i === 15 ? 'date duplicate-row' : text}`));
    for (const { problem, row } of plan.refused) {
      const [en, es] = [measurementProblemText(problem), measurementProblemText(problem, 'es')];
      expect(en).toMatch(new RegExp(`^E-MEDICION: row ${row}: .`));
      expect(es).toMatch(new RegExp(`^E-MEDICION: fila ${row}: .`));
      // Nothing of a cell that is not valid is quoted.
      expect(`${en}${es}`).not.toMatch(/secret|Check-in|xxx|undefined/);
      expect(en.length).toBeLessThan(400);
    }
    const alone = planMeasurementImport(document, sheetOf('csv', [['kpi', 'date', 'value', 'unit'], [CHECK_IN_TIME, D, 1, 'mins']]));
    expect(refusals(alone)).toEqual(['2 unit unit-mismatch']);
  });

  it('the sheet: by its name, or the only visible one; its required columns, none twice', async () => {
    const document = await hotel();
    const rows = [['kpi', 'date', 'value'], [CHECK_IN_TIME, '2026-10-31', 5.2]];
    const named = (name: string, more: Partial<ReadSheet> = {}): ReadSheet => ({ ...sheetOf('xlsx', rows)[0]!, name, ...more });
    const read = (...sheets: ReadSheet[]): MeasurementPlan => planMeasurementImport(document, sheets);
    expect(actions(read(named('Other', { rows: [] }), named('kpi-observation')))).toEqual(['2 unchanged']);
    expect(actions(read(named('Lists', { hidden: true, rows: [] }), named('Datos')))).toEqual(['2 unchanged']);
    for (const sheets of [[named('A'), named('B')], [named('kpi-observation', { hidden: true, rows: [] }), named('B')], [named('kpi-observation'), named('kpi-observation')], []]) {
      const plan = read(...sheets);
      expect(refusals(plan)).toEqual(['1 - invalid']);
      // A hidden sheet of that name stops the reading even beside a single visible one: the text says why (#1085).
      expect(measurementProblemText(plan.refused[0]!.problem)).toContain('must be visible');
      expect(measurementProblemText(plan.refused[0]!.problem, 'es')).toContain('debe estar visible');
      expect(measurementProblemText(plan.refused[0]!.problem)).toContain('kpi-observation');
      expect(applyMeasurementImport(document, plan).document).toBe(document);
    }
    const missing = planMeasurementImport(document, sheetOf('csv', [['KPI', 'date'], [CHECK_IN_TIME, '2026-10-31']]));
    expect(refusals(missing)).toEqual(['1 kpi invalid', '1 value invalid']);
    expect(missing.ignoredColumns).toEqual(['KPI']);
    const twice = planMeasurementImport(document, sheetOf('xlsx', [['kpi', 'date', 'value', 'value', 'constructor'], [CHECK_IN_TIME, '2026-10-31', 1, 2]]));
    expect(refusals(twice)).toEqual(['1 value invalid']);
    expect(measurementProblemText(twice.refused[0]!.problem, 'es')).toBe('E-MEDICION: fila 1: la hoja tiene más de una columna "value".');
  });

  it('the limits only refuse adding, across the whole import, in row order', async () => {
    const base = await hotel();
    const days = (n: number, from = 0): string[] => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2000, 0, 1 + from + i)).toISOString().slice(0, 10));
    const list = (n: number): Measurement[] => days(n).map((date) => at(date, 1, { unit: 'min' }));
    const more = days(3, 5000).map((date) => [CHECK_IN_TIME, date, 1]);
    const full = holding(base, { [CHECK_IN_TIME]: list(4998) });
    const plan = planMeasurementImport(full, sheetOf('csv', [['kpi', 'date', 'value'], [CHECK_IN_TIME, '2000-01-01', 2], ...more]), { replace: true });
    expect([actions(plan), refusals(plan)]).toEqual([['2 replace', '3 add', '4 add'], ['5 - limit']]);
    expect(plan.refused[0]!.problem).toMatchObject({ scope: 'kpi', limit: 5000 });
    expect(applyMeasurementImport(full, plan).document.measurements![0]!.measurements).toHaveLength(5000);
    // Settling a conflict makes room, and so does an identical entry that is written once.
    const tight = holding(base, { [CHECK_IN_TIME]: [...list(4998), at('2000-01-01', 9, { unit: 'min' }), at('2000-01-02', 1, { unit: 'min' })] });
    expect(refusals(planMeasurementImport(tight, sheetOf('csv', [['kpi', 'date', 'value'], ...more])))).toEqual(['3 - limit', '4 - limit']);
    expect(refusals(planMeasurementImport(tight, sheetOf('csv', [['kpi', 'date', 'value'], ...more, [CHECK_IN_TIME, '2000-01-01', 1]]), { replace: true }))).toEqual(['4 - limit']);
    // The repository: 20,000 in all, over two KPIs of the import.
    const crowded = holding(base, { 'kpi-a': list(5000), 'kpi-b': list(5000), 'kpi-c': list(5000), 'kpi-d': list(4998), [CHECK_IN_TIME]: [], [GUEST_SATISFACTION]: list(1) });
    const spread = planMeasurementImport(crowded, sheetOf('csv', [['kpi', 'date', 'value'], [CHECK_IN_TIME, '2000-01-01', 1], [GUEST_SATISFACTION, '2020-01-01', 1], [GUEST_SATISFACTION, '2000-01-01', 1]]), { replace: true });
    expect([actions(spread), refusals(spread)]).toEqual([['2 add', '4 replace'], ['3 - limit']]);
    expect(spread.refused[0]!.problem).toMatchObject({ scope: 'repository', limit: 20000 });
  });
});

describe('time (RM-05 § 13)', () => {
  it('a 5,000-row preview over 20,000 measurements: new, equal, other, duplicate and refused rows', async () => {
    const base = await kpiHotelRepository();
    const day = (i: number): string => new Date(Date.UTC(1990, 0, 1 + i)).toISOString().slice(0, 10);
    const kpis = Array.from({ length: 100 }, (_, k): CatalogObject => ({ type: 'kpi', id: `kpi-${k}`, name: `K ${k}`, revision: 1, unit: 'min', source: 'manual' }));
    const document = withMeasurements({ ...base, catalog: [...KPI_CATALOG, ...kpis] }, kpis.map((o) => fileOf(o.id, Array.from({ length: 200 }, (_, i) => at(day(i), i, { unit: 'min', origin: `o${i}` })))));
    const head = ['kpi', 'date', 'value', 'unit', 'source', 'origin'];
    const conflict = withMeasurements(document, [fileOf('kpi-0', Array.from({ length: 5000 }, (_, i) => at('2026-01-31', 1, { unit: 'min', origin: `o${i}` })))]);
    const sheets: [ProjectDocument, (i: number) => CellValue[]][] = [
      [document, (i) => [`kpi-${i % 100}`, day(300 + i), i, 'min', 'manual', 'x']],
      [document, (i) => [`kpi-${i % 100}`, day(Math.floor(i / 100)), Math.floor(i / 100), 'min', 'manual', `o${Math.floor(i / 100)}`]],
      [document, (i) => [`kpi-${i % 100}`, day(Math.floor(i / 100)), -1, 'min', 'manual', 'x']],
      [document, () => ['kpi-0', day(9), -1, 'min', 'manual', 'x']],
      [document, (i) => [`gone-${i}`, day(1), '4,6', '', '', '']],
      [conflict, (i) => ['kpi-0', '2026-01-31', 1, 'min', 'manual', `o${i}`]],
      [conflict, () => ['kpi-0', '2026-01-31', 1, '', '', 'o1']],
    ];
    for (const [on, row] of sheets) {
      const read = sheetOf('xlsx', [head, ...Array.from({ length: 5000 }, (_, i) => row(i))]);
      const start = performance.now();
      const plan = planMeasurementImport(on, read, { replace: true });
      const took = performance.now() - start;
      expect(plan.rows.length + plan.refused.length).toBe(5000);
      // The budget is 1 s on the reference hardware; this only catches work that is not linear.
      expect(took).toBeLessThan(5000);
    }
  });
});
