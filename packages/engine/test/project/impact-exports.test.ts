/** The impact report as CSV and workbook (RM-06 § 6.8, #1009), on the "SIPOC Hotel". */
import { describe, expect, test, vi } from 'vitest';
import {
  impactReport,
  impactReportCsv,
  impactReportWorkbook,
  processesOf,
  withProcesses,
  type ImpactReport,
  type ProjectDocument,
} from '../../src/project/index.js';
import { readCsv, readWorkbook } from '../../src/xlsx-read.js';
import { AUDITOR, FRONT_OFFICE, RECEPTION_DESK, RECEPTIONIST, SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import { BEN_CARTER, DANA_KOWAL, PROPERTY_SYSTEM as INSIGHTS_SYSTEM } from './fixtures/insights-hotel.js';
import { leakyHotelRepository } from './fixtures/insights-leaky.js';
import { mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM as PMS } from './fixtures/map-kinds-hotel.js';
import { BREAKFAST, product, productsHotel } from './fixtures/products-hotel.js';
import { PERSON_SUPPLIER, SIPOC_CATALOG, sipocHotelRepository } from './fixtures/sipoc-hotel.js';

const ARCHIVE = 'process-h4arch1v8f9g';
const COLUMNS = ['kind', 'reach', 'distance', 'type', 'id', 'name', 'process', 'node', 'through'];
const KEYS = [
  'subjectType', 'subjectId', 'subjectName', 'objects direct', 'objects indirect', 'elements direct', 'elements indirect',
  'processes direct', 'processes indirect', 'maps direct', 'maps indirect', 'processesRead', 'partial', 'unreadable', 'unresolvedCalls', 'ambiguousCalls',
];

const reportOf = async (type: string, id: string, document?: ProjectDocument): Promise<ImpactReport> =>
  impactReport(document ?? (await sipocHotelRepository()), { type, id });
const sheetsOf = (report: ImpactReport) => new Map(readWorkbook(impactReportWorkbook(report).bytes).map((s) => [s.name, s.rows]));
/** A row as `column → cell`. */
const records = (rows: readonly (readonly unknown[])[]) => rows.slice(1).map((row) => Object.fromEntries(rows[0]!.map((key, at) => [String(key), row[at] ?? ''])));
const summaryOf = (report: ImpactReport) => Object.fromEntries(sheetsOf(report).get('summary')!.slice(1).map((row) => [String(row[0]), row[1]]));

async function withXml(slug: string, change: (xml: string) => string): Promise<ProjectDocument> {
  const document = await sipocHotelRepository();
  return withProcesses(document, processesOf(document).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: change(p.model.xml) } } : p)), { repository: true });
}
/** The SIPOC Hotel with an Archive that cannot be read. */
const broken = (): Promise<ProjectDocument> => withXml('archive', (xml) => xml.replace('<bpmn:endEvent id="End_1">', '<bpmn:endEvent id="Start_1">'));

const EMPTY: ImpactReport = {
  subject: { type: 'unit', id: 'u', name: 'U' }, objects: [], elements: [], processes: [], maps: [], cycles: [],
  processesRead: 0, unreadable: [], unresolvedCalls: 0, ambiguousCalls: 0,
};

/** The leaky Insights Hotel with a dependency on a person, and object nodes of a system and of a person. */
async function leakyWithMaps(): Promise<ProjectDocument> {
  const document = await leakyHotelRepository();
  const catalog = [
    ...document.catalog!.map((o) => (o.id === INSIGHTS_SYSTEM ? { ...o, dependsOnRefs: ['system-gateway', BEN_CARTER] } : o)),
    { type: 'system', id: 'system-gateway', name: 'Gateway', revision: 1 },
  ];
  const nodes = [INSIGHTS_SYSTEM, 'system-gateway', BEN_CARTER].map((object, at) => ({
    id: `node-${at}`, kind: 'object' as const, x: 0, y: 0, width: 160, height: 60, target: { type: 'system', object },
  }));
  return { ...document, catalog, maps: [{ formatVersion: 1, id: 'map-1', name: 'Map', kind: 'applications', revision: 1, nodes, links: [] }] };
}

describe('impact report exports', () => {
  test('a loop of products fills the sheet cycles; no new column (#1252)', async () => {
    const report = await reportOf('product', BREAKFAST, productsHotel(product(BREAKFAST, 'Breakfast', [BREAKFAST])));
    const sheets = sheetsOf(report);
    expect(sheets.get('impact')![0]).toEqual(COLUMNS);
    expect(sheets.get('cycles')!.slice(1)).toEqual([['product', BREAKFAST, expect.toBeOneOf(['', null, undefined]), BREAKFAST]]);
  });

  test('Front office: the table, in the sheet and in the CSV, and the 16 keys of summary', async () => {
    const report = await reportOf('unit', FRONT_OFFICE);
    const sheets = sheetsOf(report);
    expect([...sheets.keys()]).toEqual(['impact', 'summary']);
    const impact = sheets.get('impact')!;
    expect(impact[0]).toEqual(COLUMNS);
    expect(impact.slice(1).map((row) => row[0])).toEqual([...Array<string>(8).fill('object'), ...Array<string>(4).fill('element'), 'process', 'process', 'map', 'map']);
    const rows = records(impact);
    expect(rows[0]).toEqual({ kind: 'object', reach: 'direct', distance: 1, type: 'unit', id: RECEPTION_DESK, name: 'Reception desk', process: '', node: '', through: `unit/${FRONT_OFFICE} parentRef` });
    expect(rows.find((r) => r['id'] === 'Task_Verify')).toEqual({
      kind: 'element', reach: 'indirect', distance: 2, type: 'element', id: 'Task_Verify', name: 'Verify booking', process: 'check-in', node: '',
      through: `role/${SHIFT_SUPERVISOR} responsibility:A; role/${RECEPTIONIST} responsibility:R`,
    });
    expect(rows.find((r) => r['id'] === 'Process_CheckIn')).toMatchObject({ kind: 'element', type: 'process', process: 'check-in' });
    expect(rows[12]).toMatchObject({ kind: 'process', type: 'process', id: 'process-h1chk1n0a2b3', process: 'check-in', node: '', reach: 'indirect' });
    expect(rows[14]).toMatchObject({ kind: 'map', type: 'map', id: 'map-h0t3lm4pr00t', name: 'Hotel', process: 'check-in', node: 'node-ch3ck1n00001', through: '', distance: 3 });
    const csv = readCsv(impactReportCsv(report).text).rows;
    expect(csv.map((row) => row.map((cell) => String(cell ?? '')))).toEqual(impact.map((row) => COLUMNS.map((_, at) => String(row[at] ?? ''))));
    const summary = sheets.get('summary')!;
    expect(summary[0]).toEqual(['key', 'value']);
    expect(summary.slice(1).map((row) => row[0])).toEqual(KEYS);
    expect(summaryOf(report)).toEqual({
      subjectType: 'unit', subjectId: FRONT_OFFICE, subjectName: 'Front office', 'objects direct': 2, 'objects indirect': 6,
      'elements direct': 0, 'elements indirect': 4, 'processes direct': 0, 'processes indirect': 2, 'maps direct': 0, 'maps indirect': 2,
      processesRead: 4, partial: 'FALSE', unreadable: 0, unresolvedCalls: 1, ambiguousCalls: 0,
    });
  });

  test('an object row has its object in through and no process; a system cycle has no element', async () => {
    const report = await impactReport(mapKindsHotel(), { type: 'system', id: PAYMENT_GATEWAY });
    const rows = records(sheetsOf(report).get('impact')!).filter((r) => r['kind'] === 'map');
    expect(rows.map((r) => [r['node'], r['process'], r['through'], r['distance']])).toEqual([
      ['node-ch3ck1n00001', 'check-in', '', 3],
      ['node-pms000000001', '', `system/${PMS}`, 2],
      ['node-pay000000001', '', `system/${PAYMENT_GATEWAY}`, 1],
    ]);
    expect(impactReportCsv(report).text).toContain(`,,node-pms000000001,system/${PMS}\r\n`);
    const loop: ImpactReport = { ...EMPTY, cycles: [{ kind: 'system', from: 'a', to: 'b' }] };
    expect(records(sheetsOf(loop).get('cycles')!)).toEqual([{ kind: 'system', from: 'a', element: '', to: 'b' }]);
  });

  test('the calls of a process; Archive has 8 rows; a unit nothing reaches has the header only', async () => {
    const archive = records(sheetsOf(await reportOf('process', ARCHIVE)).get('impact')!);
    expect(archive.map((r) => r['kind'])).toEqual(['process', 'process', 'process', 'map', 'map', 'map', 'map', 'map']);
    expect(archive[0]).toMatchObject({ id: 'process-h2b1ll1ng4c5', reach: 'direct', through: 'Call_Archive → archive' });
    const nothing = await reportOf('unit', 'constructor');
    expect(sheetsOf(nothing).get('impact')).toEqual([COLUMNS]);
    expect(impactReportCsv(nothing).text).toBe(`${COLUMNS.join(',')}\r\n`);
    expect(summaryOf(nothing)).toMatchObject({ subjectId: 'constructor', processesRead: 4, partial: 'FALSE' });
    expect(Object.keys(summaryOf(nothing))).toEqual(KEYS);
  });

  test('cycles and unreadable processes: their sheets, the last row of impact and of the CSV', async () => {
    const document = await withXml('archive', (xml) => xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" calledElement="Process_Billing" /></bpmn:process>'));
    const loop = sheetsOf(await reportOf('process', ARCHIVE, document));
    expect([...loop.keys()]).toEqual(['impact', 'summary', 'cycles']);
    expect(loop.get('cycles')).toEqual([['kind', 'from', 'element', 'to'], ['call', 'billing', 'Call_Archive', 'archive'], ['call', 'archive', 'Call_Back', 'billing']]);

    const report = await reportOf('role', AUDITOR, await broken());
    const sheets = sheetsOf(report);
    expect([...sheets.keys()]).toEqual(['impact', 'summary', 'unreadable']);
    const reason = report.unreadable[0]!.message;
    expect(records(sheets.get('impact')!).at(-1)).toEqual({
      kind: 'unreadable', reach: '', distance: '', type: 'process', id: ARCHIVE, name: 'Archive', process: 'archive', node: '', through: reason,
    });
    expect(sheets.get('unreadable')).toEqual([['process', 'id', 'name', 'reason'], ['archive', ARCHIVE, 'Archive', reason]]);
    expect(summaryOf(report)).toMatchObject({ partial: 'TRUE', unreadable: 1, processesRead: 3 });
    expect(records(readCsv(impactReportCsv(report).text).rows).at(-1)).toMatchObject({ kind: 'unreadable', id: ARCHIVE, through: reason });
  });

  test('a unit cycle has no element; a process without an id is its slug', () => {
    const report: ImpactReport = {
      ...EMPTY,
      processes: [{ slug: 'hotel', name: 'Hotel', distance: 1, calls: [{ element: 'a', elementName: '', target: 'x', ambiguous: true }, { element: 'b', elementName: '', target: 'y' }] }],
      cycles: [{ kind: 'unit', from: 'a', to: 'b' }],
      unreadable: [{ slug: 'old', name: 'Old', message: 'no' }],
    };
    const sheets = sheetsOf(report);
    expect(records(sheets.get('cycles')!)).toEqual([{ kind: 'unit', from: 'a', element: '', to: 'b' }]);
    expect(records(sheets.get('impact')!)).toMatchObject([{ id: 'hotel', process: 'hotel', through: 'a → x; b → y' }, { kind: 'unreadable', id: 'old' }]);
    expect(records(sheets.get('unreadable')!)).toEqual([{ process: 'old', id: '', name: 'Old', reason: 'no' }]);
  });

  test('a formula-looking name is text: guarded in the CSV, as it is in the workbook', () => {
    for (const name of ['=1+1', '+1', '-1', '@x']) {
      const report: ImpactReport = { ...EMPTY, subject: { type: 'unit', id: 'u', name }, objects: [{ type: 'role', id: 'r', name, distance: 1, through: [] }] };
      expect(records(sheetsOf(report).get('impact')!)[0]!['name']).toBe(name);
      expect(impactReportCsv(report).text).toContain(`,r,'${name},`);
    }
  });

  test('a cell over 32,767 characters leaves its row out and says so; the reason is cut instead', () => {
    const fields = Array.from({ length: 4000 }, () => 'ownerRef');
    const long: ImpactReport = {
      ...EMPTY,
      objects: [
        { type: 'role', id: 'big', name: 'Big', distance: 1, through: [{ type: 'unit', id: 'u', fields }] },
        { type: 'role', id: 'small', name: 'Small\u0001', distance: 2, through: [] },
      ],
      // The character at the limit is the first half of a surrogate pair.
      unreadable: [{ slug: 'p', name: 'P', message: `${'x'.repeat(32_766)}😀tail` }],
    };
    for (const { report, bytes, text } of [{ ...impactReportWorkbook(long), text: undefined }, { ...impactReportCsv(long), bytes: undefined }]) {
      expect(report.tooLong).toEqual([{ id: 'big', column: 'through', length: fields.map((f) => `unit/u ${f}`).join('; ').length }]);
      const rows = records(bytes === undefined ? readCsv(text!).rows : readWorkbook(bytes)[0]!.rows);
      expect(rows.map((r) => r['id'])).toEqual(['small', 'p']);
      expect(rows[1]!['through']).toBe('x'.repeat(32_766));
      expect(report.lossy).toEqual(bytes === undefined ? [] : [{ id: 'small', column: 'name' }]);
    }
    // The totals count the rows of the report, the one left out included.
    expect(summaryOf(long)).toMatchObject({ 'objects direct': 1, 'objects indirect': 1 });
    expect(records(sheetsOf(long).get('unreadable')!)[0]!['reason']).toBe('x'.repeat(32_766));

    const name = 'n'.repeat(32_768);
    const everywhere: ImpactReport = { ...EMPTY, subject: { type: 'unit', id: 'u', name }, unreadable: [{ slug: 'p', name, message: 'no' }] };
    const { bytes, report } = impactReportWorkbook(everywhere);
    expect(report.tooLong.map((cell) => [cell.id, cell.column])).toEqual([['p', 'name'], ['subjectName', 'value'], ['p', 'name']]);
    const sheets = readWorkbook(bytes);
    // A sheet with no row that fits is not there.
    expect(sheets.map((s) => s.name)).toEqual(['impact', 'summary']);
    expect(sheets[0]!.rows).toEqual([COLUMNS]);
  });

  test('a report of 100,000 rows', () => {
    const objects = Array.from({ length: 100_000 }, (_, at) => ({ type: 'role', id: `r${at}`, name: 'R', distance: 1, through: [] }));
    expect(impactReportCsv({ ...EMPTY, objects }).text.split('\r\n')).toHaveLength(100_002);
  });

  test('no cell holds a person', async () => {
    const documents = [await sipocHotelRepository(), await leakyHotelRepository(), await leakyHotelRepository(PERSON_SUPPLIER), await broken()];
    documents.push(await leakyWithMaps());
    const persons = new RegExp(`Ben Carter|Dana Kowal|${BEN_CARTER}|${DANA_KOWAL}|${PERSON_SUPPLIER}`);
    for (const document of documents) {
      const subjects = [
        ...(document.catalog ?? []).filter((o) => o.type !== 'person' && o.type !== 'position'),
        ...processesOf(document).map((p) => ({ type: 'process', id: p.id! })),
      ];
      expect(subjects.length).toBeGreaterThan(SIPOC_CATALOG.length / 2);
      for (const { type, id } of subjects) {
        const report = await impactReport(document, { type, id });
        expect(JSON.stringify(readWorkbook(impactReportWorkbook(report).bytes))).not.toMatch(persons);
        expect(impactReportCsv(report).text).not.toMatch(persons);
      }
    }
  });

  test('the same bytes twice and in any time zone; the locale changes no key and no token', async () => {
    const report = await reportOf('role', AUDITOR, await broken());
    expect(impactReportWorkbook(report, { locale: 'es' })).toEqual(impactReportWorkbook(report, { locale: 'en' }));
    expect(impactReportCsv(report, { locale: 'es' })).toEqual(impactReportCsv(report, { locale: 'en' }));
    const original = process.env.TZ;
    // Written here, before TZ changes: the module at the top pinned its date in this computer's zone.
    const here = impactReportWorkbook(report).bytes;
    try {
      const written = [];
      for (const zone of ['Asia/Kolkata', 'UTC']) {
        process.env.TZ = zone;
        // The writer pins its date when its module is loaded: load it again in this zone.
        vi.resetModules();
        const fresh = await import('../../src/project/impact-exports.js');
        written.push([fresh.impactReportWorkbook(report).bytes, fresh.impactReportCsv(report).text]);
      }
      expect(written[0]).toEqual(written[1]);
      expect(written[0]![0]).toEqual(here);
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
