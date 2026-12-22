/**
 * The `kpi` type (#958, RM-03 § 4.7, RM-05 § 3): field rules, read-only, writes, usage and safe
 * delete, the sheet and its import, on the KPI Hotel.
 */
import { strFromU8, unzipSync, zipSync, strToU8 } from 'fflate';
import { describe, expect, test } from 'vitest';

import { parseBpmn } from '../../src/bpmn/index.js';
import { simulate } from '../../src/index.js';
import { ScenarioSchema } from '../../src/scenario.js';
import {
  applyCatalogBatch,
  CatalogError,
  catalogColumns,
  catalogCsv,
  catalogTable,
  catalogWorkbook,
  createCatalogObject,
  decodeLilaArchive,
  defaultScenario,
  deleteCatalogObject,
  encodeLila,
  isSilentWhenAbsent,
  KPI_METRICS,
  lintCatalog,
  planCatalogImport,
  processesOf,
  readCatalogSheets,
  updateCatalogObject,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import {
  CHECK_IN_COST_SIMULATED,
  CHECK_IN_TIME,
  CHECK_IN_TIME_SIMULATED,
  GUEST_SATISFACTION,
  KPI_CATALOG,
  KPI_MISSING,
  KPI_OBJECTS,
  kpiHotelLila,
} from './fixtures/kpi-hotel.js';
import { INSIGHTS_CATALOG, insightsHotelLila } from './fixtures/insights-hotel.js';

const open = async (catalog?: readonly CatalogObject[]) => decodeLilaArchive(await kpiHotelLila(catalog));
const find = (document: ProjectDocument, type: string, id: string): CatalogObject => document.catalog!.find((o) => o.type === type && o.id === id)!;
const problemOf = async (work: () => unknown): Promise<CatalogError['problem']> => {
  try {
    await work();
  } catch (error) {
    if (error instanceof CatalogError) return error.problem;
    throw error;
  }
  throw new Error('expected a CatalogError');
};
const entry = (type: string, id: string): string => `catalog/${type}/${id}.json`;

const VALUES: Readonly<Record<string, unknown>> = {
  ownerRef: SHIFT_SUPERVISOR, unit: 'h', target: -1.5, tolerance: 0, direction: 'target', frequency: 'daily', source: 'simulated',
  metric: 'element.queueLength.max', scenario: 'to-be.scenario.json',
};

describe('the KPI Hotel', () => {
  test('loads, is used where it says and keeps the repeated id apart from the risk', async () => {
    const { document } = await open();
    const index = await usageIndex(document);
    const uses = (id: string) => index.uses[`kpi/${id}`]!.map((u) => ('object' in u ? u.object : `${u.element} ${u.relation}`));
    expect(uses(CHECK_IN_TIME)).toEqual(['Process_CheckIn kpiRef', 'Task_Verify kpiRef']);
    expect(uses(CHECK_IN_TIME_SIMULATED)).toEqual(['Process_CheckIn kpiRef']);
    expect(uses(CHECK_IN_COST_SIMULATED)).toEqual(['Process_CheckIn kpiRef']);
    expect(uses(GUEST_SATISFACTION)).toEqual([]);
    expect(document.problems).toEqual([{
      file: 'catalog/risk/constructor.json',
      message: 'the id "constructor" is also used by catalog/kpi/constructor.json; references resolve by the type they expect.',
    }]);
    expect(KPI_OBJECTS.every((o) => catalogColumns(find(document, 'kpi', o.id)).some((c) => c.editable))).toBe(true);
    expect(isSilentWhenAbsent('kpi')).toBe(true);
    expect(Object.keys(KPI_METRICS)).toHaveLength(25);
  });

  test('every field is set and cleared, also on `constructor`; the same write again changes nothing', async () => {
    const { document } = await open();
    const risk = find(document, 'risk', 'constructor');
    for (const id of [CHECK_IN_TIME, GUEST_SATISFACTION]) {
      const set = updateCatalogObject(document, { type: 'kpi', id, baseRevision: 1, ...VALUES });
      expect(set.object).toMatchObject({ ...VALUES, revision: 2 });
      expect(updateCatalogObject(set.document, { type: 'kpi', id, baseRevision: 2, ...VALUES }).changed).toBe(false);
      const cleared = updateCatalogObject(set.document, { type: 'kpi', id, baseRevision: 2, ...Object.fromEntries(Object.keys(VALUES).map((f) => [f, null])) });
      expect(Object.keys(cleared.object)).toEqual(['type', 'id', 'name', 'revision']);
      const gone = await deleteCatalogObject(cleared.document, { type: 'kpi', id, removeReferences: true });
      expect(gone.document.catalog!.some((o) => o.type === 'kpi' && o.id === id)).toBe(false);
      expect(find(gone.document, 'risk', 'constructor')).toBe(risk);
    }
    const made = createCatalogObject(document, { type: 'kpi', name: 'K', ...VALUES });
    expect(made.object.id).toMatch(/^kpi-[0-9a-z]{12}$/);
    expect(Object.keys(made.object)).toEqual(['type', 'id', 'name', 'revision', ...Object.keys(VALUES)]);
  });

  test.each([
    ['tolerance', -1], ['tolerance', '1'], ['metric', 'process.sigma'], ['metric', 'constructor'], ['scenario', 'a/b.scenario.json'],
    ['scenario', ''], ['direction', 'up'], ['unit', '   '], ['unit', 'x'.repeat(33)], ['target', '4'],
  ])('%s = %j makes the object read-only, keeps its bytes and is refused on write', async (field, value) => {
    const broken = KPI_CATALOG.map((o) => (o.type === 'kpi' && o.id === CHECK_IN_TIME ? ({ ...o, [field]: value } as CatalogObject) : o));
    const bytes = await kpiHotelLila(broken);
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.problems!.some((p) => p.file === entry('kpi', CHECK_IN_TIME) && p.message.includes(`"${field}"`))).toBe(true);
    expect((await problemOf(() => updateCatalogObject(document, { id: CHECK_IN_TIME, baseRevision: 1, name: 'X' }))).reason).toBe('read-only');
    expect(Buffer.from(encodeLila(document, preserved)).equals(Buffer.from(bytes))).toBe(true);
    // The export of a read-only object imports back as nothing.
    const plan = planCatalogImport(document, readCatalogSheets('c.xlsx', catalogWorkbook(document).bytes), { format: 'xlsx' });
    expect([plan.refused, plan.rows.filter((r) => r.action !== 'nothing')]).toEqual([[], []]);
    const { document: sound } = await open();
    const refused = await problemOf(() => updateCatalogObject(sound, { type: 'kpi', id: CHECK_IN_TIME, baseRevision: 1, [field]: value }));
    expect(refused).toMatchObject({ reason: 'invalid', detail: expect.stringContaining(`"${field}"`) });
  });

  test('the owner role is used by the KPIs: delete is refused, removed or rewritten', async () => {
    const { document } = await open();
    const refused = await problemOf(() => deleteCatalogObject(document, { id: SHIFT_SUPERVISOR }));
    expect(refused.reason).toBe('in-use');
    const owned = [CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, CHECK_IN_COST_SIMULATED];
    const uses = refused.reason === 'in-use' ? refused.uses : [];
    expect(uses.flatMap((u) => ('object' in u && u.object.startsWith('kpi/') ? [`${u.object} ${u.field}`] : []))).toEqual(owned.map((id) => `kpi/${id} ownerRef`));
    const removed = await deleteCatalogObject(document, { id: SHIFT_SUPERVISOR, removeReferences: true });
    expect(owned.map((id) => find(removed.document, 'kpi', id).ownerRef)).toEqual([undefined, undefined, undefined]);
    const other = document.catalog!.find((o) => o.type === 'role' && o.id !== SHIFT_SUPERVISOR)!.id;
    const replaced = await deleteCatalogObject(document, { id: SHIFT_SUPERVISOR, replaceWith: other });
    expect(owned.map((id) => find(replaced.document, 'kpi', id).ownerRef)).toEqual([other, other, other]);
  });

  test('an owner must be a role: a missing one is kept and warned on read, refused on write', async () => {
    const { document } = await open();
    for (const ownerRef of [KPI_MISSING, 'role-h0gh0st0000x', CHECK_IN_TIME]) {
      expect((await problemOf(() => updateCatalogObject(document, { type: 'kpi', id: CHECK_IN_TIME, baseRevision: 1, ownerRef }))).reason).toBe('no-reference');
    }
    const stored = KPI_CATALOG.map((o) => (o.type === 'kpi' && o.id === CHECK_IN_TIME ? ({ ...o, ownerRef: 'role-h0gh0st0000x' } as CatalogObject) : o));
    const read = await open(stored);
    expect(find(read.document, 'kpi', CHECK_IN_TIME).ownerRef).toBe('role-h0gh0st0000x');
    expect((await lintCatalog(read.document)).some((w) => w.message.includes('role-h0gh0st0000x'))).toBe(true);
    expect(updateCatalogObject(read.document, { type: 'kpi', id: CHECK_IN_TIME, baseRevision: 1, name: 'X' }).changed).toBe(true);
  });

  test('the sheet: its columns, the other sheets untouched, export and import a no-op', async () => {
    const { document } = await open();
    expect(catalogTable(document, 'kpi').columns.slice(4, -1).join(' ')).toBe(
      'ownerRef ownerRef.name unit target tolerance direction frequency source metric scenario',
    );
    const { bytes, report } = catalogWorkbook(document);
    expect(report).toMatchObject({ unknownTypes: 0, excluded: 0 });
    const without = catalogWorkbook(decodeLilaArchive(await insightsHotelLila(INSIGHTS_CATALOG)).document).bytes;
    // The sheets before `kpi` (the tenth) keep their XML.
    const [now, before] = [unzipSync(bytes), unzipSync(without)];
    for (let sheet = 1; sheet <= 9; sheet++) {
      const path = `xl/worksheets/sheet${sheet}.xml`;
      expect(strFromU8(now[path]!), path).toBe(strFromU8(before[path]!));
    }
    const sheets = readCatalogSheets('c.xlsx', bytes);
    const csv = readCatalogSheets('kpi.csv', new TextEncoder().encode(catalogCsv(document, 'kpi').text));
    for (const [read, options] of [[sheets, { format: 'xlsx' }], [csv, { format: 'csv', type: 'kpi' }]] as const) {
      const plan = planCatalogImport(document, read, options);
      expect([plan.refused, plan.rows.filter((r) => r.action !== 'nothing'), plan.companionEdits]).toEqual([[], [], []]);
      expect(applyCatalogBatch(document, plan.rows).document).toBe(document);
    }
  });

  test('a CSV creates and changes KPIs; a bad token refuses its row', async () => {
    const { document } = await open();
    const rows = 'id,name,revision,target,tolerance,direction,source,metric\n,New,,4,0,lower,simulated,process.completed\n,Bad,,,,up,,\n';
    const plan = planCatalogImport(document, readCatalogSheets('kpi.csv', new TextEncoder().encode(rows)), { format: 'csv', type: 'kpi' });
    expect(plan.refused.map((r) => [r.row, r.column, r.reason])).toEqual([[3, 'direction', 'invalid']]);
    expect(plan.rows[0]!.changes).toEqual({ name: 'New', target: 4, tolerance: 0, direction: 'lower', source: 'simulated', metric: 'process.completed' });
    expect(applyCatalogBatch(document, plan.rows).applied).toBe(1);
  });

  test('KPI objects do not reach a simulation', async () => {
    const run = async (catalog?: readonly CatalogObject[]) => {
      const { document } = await open(catalog);
      const process = processesOf(document).find((p) => p.slug === 'check-in')!;
      const { ir } = await parseBpmn(process.model.xml);
      const raw = defaultScenario(ir) as unknown as { run: object };
      const scenario = ScenarioSchema.parse({ ...raw, run: { ...raw.run, replications: 1 } });
      return JSON.stringify(simulate(ir, { ...scenario, model: scenario.model as string, run: scenario.run! }, { log: false }));
    };
    expect(await run()).toBe(await run(INSIGHTS_CATALOG));
  });
});
