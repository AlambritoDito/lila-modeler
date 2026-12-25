/**
 * KPI measurement files in the document (#959, RM-05 §§ 2, 9, 10.4): the archive half, the
 * diagnostics and the safe delete. The folder and the save paths: `project-fs/measurements.test.ts`.
 */
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  updateCatalogObject,
  measurementsInOtherUnit,
  type CatalogError,
  decodeLila,
  decodeLilaArchive,
  deleteCatalogObject,
  deleteMeasurements,
  encodeLila,
  formatVersionOf,
  lilaEntryNames,
  lintCatalog,
  measurementFileText,
  MeasurementError,
  measurementProblemText,
  measurementWarnings,
  measurementWarningText,
  recordMeasurements,
  relabelMeasurements,
  processesOf,
  withMeasurements,
  withProcesses,
  type CatalogObject,
  type Measurement,
  type MeasurementFile,
  type MeasurementInput,
  type MeasurementProblem,
  type ProjectDocument,
} from '../../src/project/index.js';
import { CHECK_IN_COST_SIMULATED, CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, GUEST_SATISFACTION, KPI_CATALOG, KPI_MISSING, kpiHotelLila, kpiHotelRepository } from './fixtures/kpi-hotel.js';
import { CHECK_IN, EXCLUDED, hotelWith, measuredHotel, SATISFACTION, SATISFACTION_ENTRY, textOf, TIME, TIME_ENTRY } from './fixtures/measurements-hotel.js';

const fileOf = (id: string, measurements: readonly Measurement[]): MeasurementFile => ({ formatVersion: 1, type: 'kpi-observation', id, measurements });
const at = (date: string, value: number, more: Partial<Measurement> = {}): Measurement => ({ date, value, source: 'manual', ...more });
/** `document` with the list of `id` replaced. */
const edited = (document: ProjectDocument, id: string, measurements: readonly Measurement[]): ProjectDocument =>
  withMeasurements(document, document.measurements!.map((f) => (f.id === id ? { ...f, measurements } : f)));

describe('the archive', () => {
  it('opens the three measurements in order, with no problem, and writes the same archive', async () => {
    const plain = decodeLila(await kpiHotelLila());
    const { document, preserved } = decodeLilaArchive(await hotelWith({ [TIME_ENTRY]: TIME }));
    expect(document.measurements).toHaveLength(1);
    expect(document.measurements![0]!.measurements.map((m) => [m.process, m.element, m.date, m.value])).toEqual([
      [undefined, undefined, '2026-10-31', 5.2],
      [undefined, undefined, '2026-11-30', 4.6],
      [CHECK_IN, 'Task_Verify', '2026-11-30', 1.5],
    ]);
    expect(document.problems).toEqual(plain.problems);
    expect(measurementFileText(document.measurements![0]!)).toBe(TIME);
    const once = encodeLila(document, preserved);
    expect(textOf(once, TIME_ENTRY)).toBe(TIME);
    const again = decodeLilaArchive(once);
    expect(encodeLila(again.document, again.preserved)).toEqual(once);
    // Without the original bytes (a new document) the canonical text is the same one.
    expect(textOf(encodeLila(document), TIME_ENTRY)).toBe(TIME);
  });

  it('a file edited by hand keeps its bytes until a measurement changes; then it is canonical, its unknown fields last', async () => {
    const { document, preserved } = decodeLilaArchive(await measuredHotel());
    expect(textOf(encodeLila(document, preserved), SATISFACTION_ENTRY)).toBe(SATISFACTION);
    const list = document.measurements!.find((f) => f.id === GUEST_SATISFACTION)!.measurements;
    // Another order is no change.
    expect(textOf(encodeLila(edited(document, GUEST_SATISFACTION, [...list].reverse()), preserved), SATISFACTION_ENTRY)).toBe(SATISFACTION);
    const next = encodeLila(edited(document, GUEST_SATISFACTION, list.map((m) => (m.value === 88 ? { ...m, value: 89 } : m))), preserved);
    expect(textOf(next, SATISFACTION_ENTRY)).toBe(`{
  "formatVersion": 1,
  "type": "kpi-observation",
  "id": "constructor",
  "measurements": [
    {"date":"2025-12-31","value":89,"source":"manual"},
    {"date":"2026-12-31","value":91,"source":"manual","note":"card"}
  ],
  "survey": {
    "by": "Front desk",
    "n": [
      1,
      2
    ]
  }
}
`);
    expect(textOf(next, TIME_ENTRY)).toBe(TIME);
  });

  it('an edit changes only its lines', async () => {
    const { document, preserved } = decodeLilaArchive(await measuredHotel());
    const list = document.measurements!.find((f) => f.id === CHECK_IN_TIME)!.measurements;
    const next = textOf(encodeLila(edited(document, CHECK_IN_TIME, [...list, at('2026-12-31', 4.1)]), preserved), TIME_ENTRY)!;
    expect(next.split('\n').filter((line) => !TIME.split('\n').includes(line))).toEqual(['    {"date":"2026-12-31","value":4.1,"source":"manual"},']);
  });

  it.each(EXCLUDED)('%s: explained, not loaded, and saved byte for byte', async (_what, entry, content, text) => {
    const { document, preserved } = decodeLilaArchive(await hotelWith({ [entry]: content }));
    expect(document.measurements).toBeUndefined();
    const problem = document.problems!.find((p) => p.file === entry)!;
    if (text === '…') expect(problem.message).toMatch(/. Not loaded; kept as is\.$/);
    else expect(problem.message).toBe(text);
    const bytes = typeof content === 'string' ? strToU8(content) : content;
    expect(preserved.entries[entry]).toEqual(bytes);
    const saved = decodeLilaArchive(encodeLila(document, preserved));
    expect(saved.preserved.entries[entry]).toEqual(bytes);
  });

  it('other names under records/ are kept and never read', async () => {
    const others = { 'records/kpi-observation/old/a.json': TIME, 'records/review/x.json': '{}', 'records/kpi-observation/notes.txt': 'n' };
    const { document, preserved } = decodeLilaArchive(await hotelWith(others));
    expect(document.measurements).toBeUndefined();
    const saved = encodeLila(document, preserved);
    for (const [name, text] of Object.entries(others)) expect(textOf(saved, name)).toBe(text);
  });

  it('refuses a list for the KPI whose file was excluded, naming it', async () => {
    const { document, preserved } = decodeLilaArchive(await hotelWith({ [TIME_ENTRY]: '{not json' }));
    for (const measurements of [[at('2026-12-31', 4)], []]) {
      const next = { ...document, measurements: [fileOf(CHECK_IN_TIME, measurements)] };
      let error: unknown;
      try { encodeLila(next, preserved); } catch (e) { error = e; }
      expect(error).toMatchObject({ code: 'LILA-DOCUMENT', file: TIME_ENTRY });
      expect((error as Error).message).toContain(TIME_ENTRY);
    }
    // Another KPI's list is written beside it.
    const other = encodeLila(withMeasurements(document, [fileOf(GUEST_SATISFACTION, [at('2026-12-31', 90)])]), preserved);
    expect(textOf(other, TIME_ENTRY)).toBe('{not json');
    expect(decodeLila(other).measurements!.map((f) => f.id)).toEqual([GUEST_SATISFACTION]);
  });

  it('refuses a document whose measurements are not valid', async () => {
    const document = await kpiHotelRepository();
    for (const measurements of [
      [fileOf(CHECK_IN_TIME, [at('2026-02-30', 1)])],
      [fileOf('../x', [at('2026-02-28', 1)])],
      [fileOf(CHECK_IN_TIME, []), fileOf(CHECK_IN_TIME, [])],
    ]) expect(() => encodeLila({ ...document, measurements })).toThrow(expect.objectContaining({ code: 'LILA-DOCUMENT' }));
  });

  it('ids named like object members are only ids: loaded, sorted by code unit, and written back', async () => {
    const list = ['toString', '__proto__', 'constructor'].map((element) => at('2026-10-31', 1, { process: 'constructor', element }));
    const document = withMeasurements(await kpiHotelRepository(), [fileOf(GUEST_SATISFACTION, list)]);
    const bytes = encodeLila(document);
    const text = textOf(bytes, SATISFACTION_ENTRY)!;
    expect([...text.matchAll(/"element":"(\w+)"/g)].map((m) => m[1])).toEqual(['__proto__', 'constructor', 'toString']);
    const read = decodeLilaArchive(bytes);
    expect(read.document.measurements!.map((f) => f.id)).toEqual(['constructor']);
    expect(encodeLila(read.document, read.preserved)).toEqual(bytes);
    // An unknown field `__proto__` of a measurement stays one.
    const odd = `{"formatVersion":1,"type":"kpi-observation","id":"constructor","measurements":[{"date":"2026-10-31","value":1,"source":"manual","__proto__":{"a":1}}]}`;
    const file = decodeLila(await hotelWith({ [SATISFACTION_ENTRY]: odd })).measurements![0]!;
    expect(measurementFileText(file)).toContain('"source":"manual","__proto__":{"a":1}}');
  });

  it('one measurement makes a version 1 document version 3; an empty list writes no file', () => {
    const v1: ProjectDocument = {
      version: 1, id: 'p', name: 'P', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [],
    };
    expect(formatVersionOf(v1)).toBe(1);
    const document = withMeasurements(v1, [fileOf(CHECK_IN_TIME, [at('2026-10-31', 1)])]);
    expect(formatVersionOf(document)).toBe(3);
    expect(formatVersionOf({ ...v1, measurements: document.measurements! })).toBe(3);
    expect(lilaEntryNames(encodeLila({ ...v1, measurements: document.measurements! }))).toContain(TIME_ENTRY);
    expect(lilaEntryNames(encodeLila({ ...document, measurements: [fileOf(CHECK_IN_TIME, [])] }))).not.toContain(TIME_ENTRY);
  });
});

describe('diagnostics (RM-05 § 9.2)', () => {
  it('each code, with its exact text, in both languages', async () => {
    const document = withMeasurements(await kpiHotelRepository(), [
      fileOf(KPI_MISSING, [at('2026-10-31', 1), at('2026-11-30', 2)]),
      fileOf(CHECK_IN_TIME, [
        at('2026-10-31', 1), at('2026-10-31', 1), at('2026-10-31', 1),
        at('2026-11-30', 1), at('2026-11-30', 2),
        at('2026-10-31', 1, { process: 'constructor' }), at('2026-11-30', 1, { process: 'constructor' }),
        at('2026-10-31', 1, { process: CHECK_IN, element: 'toString' }),
        at('2026-10-31', 1, { process: CHECK_IN, element: 'Task_Verify' }),
        at('2026-10-31', 1, { process: CHECK_IN }),
      ]),
    ]);
    const missing = `records/kpi-observation/${KPI_MISSING}.json`;
    const en = await measurementWarnings(document);
    expect(en.map((w) => w.message)).toEqual([
      `${TIME_ENTRY}: 3 equal entries for 2026-10-31; they count once.`,
      `${TIME_ENTRY}: 2 different values for 2026-11-30; none is used until one is chosen.`,
      `${TIME_ENTRY}: 2 measurements are of constructor, which is not in the repository; they are kept as they are.`,
      `${TIME_ENTRY}: 1 measurements are of toString (process ${CHECK_IN}), which is not in the repository; they are kept as they are.`,
      `${missing}: no KPI ${KPI_MISSING} in the catalog; its 2 measurements are kept as they are.`,
    ]);
    expect(en.map((w) => w.code)).toEqual(['W-MEDICION-DUPLICADA', 'W-MEDICION-CONFLICTO', 'W-MEDICION-AMBITO', 'W-MEDICION-AMBITO', 'W-MEDICION-SIN-KPI']);
    expect((await measurementWarnings(document, { locale: 'es' })).map((w) => w.message)).toEqual([
      `${TIME_ENTRY}: 3 entradas iguales para 2026-10-31; cuentan una vez.`,
      `${TIME_ENTRY}: 2 valores distintos para 2026-11-30; no se usa ninguno hasta que se elija uno.`,
      `${TIME_ENTRY}: 2 mediciones son de constructor, que no está en el repositorio; se conservan tal cual.`,
      `${TIME_ENTRY}: 1 mediciones son de toString (proceso ${CHECK_IN}), que no está en el repositorio; se conservan tal cual.`,
      `${missing}: no hay ningún KPI ${KPI_MISSING} en el catálogo; sus 2 mediciones se conservan tal cual.`,
    ]);
    // `lintCatalog` ends with them, and says nothing new about a repository without any.
    expect((await lintCatalog(document)).slice(-5)).toEqual(en);
    const clean = decodeLila(await measuredHotel());
    expect(await measurementWarnings(clean)).toEqual([]);
    expect(await lintCatalog(clean)).toEqual(await lintCatalog(decodeLila(await kpiHotelLila())));
  });

  it('a model that cannot be read says nothing about its elements', async () => {
    const document = decodeLila(await measuredHotel());
    const broken = withProcesses(document, processesOf(document).map((p) => (p.id === CHECK_IN ? { ...p, model: { ...p.model, xml: '<not' } } : p)));
    expect(await measurementWarnings(broken)).toEqual([]);
  });
});

describe('deleting a KPI (RM-05 § 10.4)', () => {
  const problemOf = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => null, (e: unknown) => (e as CatalogError).problem);

  it('is refused with its number of measurements unless they go too; the use comes first', async () => {
    const document = decodeLila(await measuredHotel());
    const id = CHECK_IN_TIME;
    expect(await problemOf(deleteCatalogObject(document, { id, type: 'kpi' }))).toMatchObject({ reason: 'in-use' });
    expect(await problemOf(deleteCatalogObject(document, { id, type: 'kpi', removeReferences: true }))).toEqual({ reason: 'has-measurements', id, count: 3 });
    expect(await problemOf(deleteCatalogObject(document, { id, type: 'kpi', replaceWith: GUEST_SATISFACTION }))).toEqual({ reason: 'has-measurements', id, count: 3 });
    const { document: after } = await deleteCatalogObject(document, { id, type: 'kpi', removeReferences: true, deleteMeasurements: true });
    expect(after.catalog!.some((o) => o.type === 'kpi' && o.id === id)).toBe(false);
    expect(after.measurements).toEqual(document.measurements!.filter((f) => f.id !== id));
    // `replaceWith` moves no measurement.
    const replaced = await deleteCatalogObject(document, { id, type: 'kpi', replaceWith: GUEST_SATISFACTION, deleteMeasurements: true });
    expect(replaced.document.measurements).toEqual(after.measurements);
  });

  it('the risk of the same id is another object: its delete never touches the measurements', async () => {
    const document = decodeLila(await measuredHotel());
    const { document: after } = await deleteCatalogObject(document, { id: 'constructor', type: 'risk', removeReferences: true });
    expect(after.measurements).toEqual(document.measurements);
  });

  it('a file without measurements goes with its KPI; an excluded one stops it', async () => {
    const id = GUEST_SATISFACTION;
    const empty = decodeLila(await hotelWith({ [SATISFACTION_ENTRY]: SATISFACTION.replace(/\[ .*\n.* \]/, '[]') }));
    expect(empty.measurements).toMatchObject([{ id, measurements: [] }]);
    expect((await deleteCatalogObject(empty, { id, type: 'kpi' })).document.measurements).toBeUndefined();
    const excluded = decodeLila(await hotelWith({ [SATISFACTION_ENTRY]: '{not json' }));
    expect(await problemOf(deleteCatalogObject(excluded, { id, type: 'kpi', deleteMeasurements: true }))).toEqual({ reason: 'unreadable', id, file: SATISFACTION_ENTRY });
    // #1191: also when the document holds its measurements, as a recovery copy may.
    const held = { ...decodeLila(await measuredHotel()), problems: [{ file: SATISFACTION_ENTRY, message: 'x' }] };
    expect(await problemOf(deleteCatalogObject(held, { id, type: 'kpi', deleteMeasurements: true }))).toEqual({ reason: 'unreadable', id, file: SATISFACTION_ENTRY });
  });
});


/* ------------------------------------------------------------------ *
 * The writes (#960, RM-05 § 4, § 9.3, § 13)
 * ------------------------------------------------------------------ */

const opened = async (): Promise<ReturnType<typeof decodeLilaArchive>> => decodeLilaArchive(await measuredHotel());
const refusal = (work: () => unknown): MeasurementProblem => {
  try {
    work();
  } catch (error) {
    expect((error as MeasurementError).code).toBe('LILA-MEASUREMENT');
    return (error as MeasurementError).problem;
  }
  throw new Error('not refused');
};
const listOf = (document: ProjectDocument, id: string): readonly Measurement[] => document.measurements?.find((f) => f.id === id)?.measurements ?? [];
const withKpi = (document: ProjectDocument, id: string, fields: Readonly<Record<string, unknown>>): ProjectDocument => ({
  ...document,
  catalog: document.catalog!.map((o): CatalogObject => (o.type === 'kpi' && o.id === id ? JSON.parse(JSON.stringify({ ...o, ...fields })) as CatalogObject : o)),
});

describe('recordMeasurements', () => {
  it('writes nothing for what is stored, refuses another value and replaces it keeping source and origin', async () => {
    const { document, preserved } = await opened();
    const same = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-11-30', value: 4.6 }]);
    expect(same.document).toBe(document);
    expect(same).toMatchObject({ changed: false, added: [], unchanged: [{ date: '2026-11-30', value: 4.6 }] });

    const problem = refusal(() => recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-11-30', value: 4.4 }]));
    expect(problem).toMatchObject({ reason: 'exists', row: 1 });
    for (const locale of ['en', 'es'] as const) {
      const text = measurementProblemText(problem, locale);
      expect(text).toMatch(/^E-MEDICION: (row|fila) 1: /);
      expect(text).toContain('"value":4.6');
      expect(text).toContain('"value":4.4');
    }

    const next = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-11-30', value: 4.4 }], { replace: true });
    expect(next.replaced).toEqual([{ date: '2026-11-30', value: 4.4, unit: 'min', source: 'observed', origin: 'Front desk log' }]);
    expect(next.discarded.map((m) => m.value)).toEqual([4.6]);
    const bytes = encodeLila(next.document, preserved);
    expect(textOf(bytes, TIME_ENTRY)).toBe(TIME.replace('"value":4.6', '"value":4.4'));
    expect(textOf(bytes, SATISFACTION_ENTRY)).toBe(SATISFACTION);
  });

  it('an origin is kept unless given, and null removes it; an unknown field stays', async () => {
    const { document } = await opened();
    const removed = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-11-30', value: 4.6, origin: null }], { replace: true });
    expect(removed.replaced[0]).not.toHaveProperty('origin');
    const card = recordMeasurements(document, GUEST_SATISFACTION, [{ date: '2026-12-31', value: 92 }], { replace: true });
    expect(card.replaced[0]).toMatchObject({ value: 92, note: 'card', unit: '%' });
  });

  it('adds a value on its line', async () => {
    const { document, preserved } = await opened();
    const next = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-12-15', value: 3.9 }]);
    const lines = TIME.split('\n');
    lines.splice(7, 0, '    {"date":"2026-12-15","value":3.9,"unit":"min","source":"observed"},');
    expect(textOf(encodeLila(next.document, preserved), TIME_ENTRY)).toBe(lines.join('\n'));
    expect(next.warnings).toEqual([]);
  });

  it('stores no bpmn:process as element, warns about another one and refuses an unknown process', async () => {
    const { document } = await opened();
    const whole = recordMeasurements(document, CHECK_IN_TIME, [{ process: CHECK_IN, element: 'Process_CheckIn', date: '2026-12-15', value: 2 }]);
    expect(whole.added).toEqual([{ process: CHECK_IN, date: '2026-12-15', value: 2, unit: 'min', source: 'observed' }]);
    expect(whole.warnings).toEqual([]);
    const task = recordMeasurements(document, CHECK_IN_TIME, [{ process: CHECK_IN, element: 'Task_Nope', date: '2026-12-15', value: 2 }]);
    expect(task.warnings).toEqual([{ code: 'element-not-checked', row: 1, process: CHECK_IN, element: 'Task_Nope' }]);
    expect(measurementWarningText(task.warnings[0]!, 'es')).toContain('Task_Nope');
    expect(refusal(() => recordMeasurements(document, CHECK_IN_TIME, [{ process: 'process-nope', date: '2026-12-15', value: 2 }]))).toMatchObject({ reason: 'no-process', row: 1 });
    // A stored value of a process that is gone can still be brought again and corrected.
    const gone = edited(document, CHECK_IN_TIME, [at('2026-10-31', 1, { process: 'process-gone', unit: 'min' })]);
    expect(recordMeasurements(gone, CHECK_IN_TIME, [{ process: 'process-gone', date: '2026-10-31', value: 1 }]).changed).toBe(false);
    expect(recordMeasurements(gone, CHECK_IN_TIME, [{ process: 'process-gone', date: '2026-10-31', value: 2 }], { replace: true }).changed).toBe(true);
    // An element the file already names keeps its identity, bpmn:process or not.
    const odd = edited(document, CHECK_IN_TIME, [at('2026-10-31', 1, { process: CHECK_IN, element: 'Process_CheckIn', unit: 'min' })]);
    expect(recordMeasurements(odd, CHECK_IN_TIME, [{ process: CHECK_IN, element: 'Process_CheckIn', date: '2026-10-31', value: 1 }]).changed).toBe(false);
  });

  it('is all or nothing and says which row', async () => {
    const { document } = await opened();
    const before = JSON.stringify(document);
    const rows: MeasurementInput[] = [{ date: '2026-12-01', value: 1 }, { date: '2026-12-02', value: Number.NaN }, { date: '2026-12-03', value: 3 }];
    expect(refusal(() => recordMeasurements(document, CHECK_IN_TIME, rows))).toEqual({ reason: 'invalid', kpi: CHECK_IN_TIME, row: 2, field: 'value' });
    expect(JSON.stringify(document)).toBe(before);
  });

  it('each reason', async () => {
    const { document } = await opened();
    const one: MeasurementInput = { date: '2026-12-01', value: 1 };
    const why = (doc: ProjectDocument, kpi: string, row: unknown): string => refusal(() => recordMeasurements(doc, kpi, [row as MeasurementInput])).reason;
    expect(why(document, KPI_MISSING, one)).toBe('no-kpi');
    expect(why(withKpi(document, CHECK_IN_TIME, { direction: 'sideways' }), CHECK_IN_TIME, one)).toBe('read-only');
    expect(why(document, CHECK_IN_TIME_SIMULATED, one)).toBe('simulated');
    expect(why(document, CHECK_IN_COST_SIMULATED, one)).toBe('simulated');
    for (const bad of [{ value: Infinity }, { date: '2026-02-30' }, { element: 'Task_Verify' }, { source: 'simulated' }, { origin: '' }, { unit: ' ' }, { process: '' }]) {
      expect(why(document, CHECK_IN_TIME, { ...one, ...bad })).toBe('invalid');
    }
    expect(why(document, CHECK_IN_TIME, null)).toBe('invalid');
    expect(why(withKpi(document, CHECK_IN_TIME, { source: undefined }), CHECK_IN_TIME, one)).toBe('no-source');
    expect(why(document, CHECK_IN_TIME, { ...one, unit: 'mins' })).toBe('unit-mismatch');
    expect(recordMeasurements(document, CHECK_IN_TIME, [{ ...one, unit: ' min ' }]).added[0]!.unit).toBe('min');
    const excluded = decodeLila(await hotelWith({ [TIME_ENTRY]: '{not json' }));
    expect(why(excluded, CHECK_IN_TIME, one)).toBe('unreadable');
    expect(refusal(() => deleteMeasurements(excluded, CHECK_IN_TIME, 'all')).reason).toBe('unreadable');
    expect(refusal(() => relabelMeasurements(excluded, CHECK_IN_TIME, 'min', 'mins')).reason).toBe('unreadable');
    // Two contents for one identity in one write.
    expect(refusal(() => recordMeasurements(document, CHECK_IN_TIME, [one, { ...one, value: 2 }]))).toMatchObject({ reason: 'invalid', row: 2, sameAs: 1 });
    expect(recordMeasurements(document, CHECK_IN_TIME, [one, one]).added).toHaveLength(1);
  });

  it('the limits only refuse adding', async () => {
    const day = (n: number): string => new Date(Date.UTC(2000, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
    const many = (count: number): Measurement[] => Array.from({ length: count }, (_, n) => at(day(n), 1, { unit: 'min' }));
    const base = await kpiHotelRepository();
    const full = withMeasurements(base, [fileOf(CHECK_IN_TIME, many(4999))]);
    const two = [day(6000), day(6001)].map((date) => ({ date, value: 1 }));
    expect(refusal(() => recordMeasurements(full, CHECK_IN_TIME, two))).toMatchObject({ reason: 'limit', row: 2, scope: 'kpi', limit: 5000 });
    expect(recordMeasurements(full, CHECK_IN_TIME, two.slice(1)).added).toHaveLength(1);

    const others = ['a', 'b', 'c'].map((id) => fileOf(id, many(5000)));
    const repository = withMeasurements(base, [...others, fileOf('d', many(4999))]);
    expect(recordMeasurements(repository, CHECK_IN_TIME, two.slice(1)).changed).toBe(true);
    expect(refusal(() => recordMeasurements(repository, CHECK_IN_TIME, two))).toMatchObject({ reason: 'limit', row: 2, scope: 'repository', limit: 20000 });

    const over = withMeasurements(base, [fileOf(CHECK_IN_TIME, many(5001))]);
    expect(refusal(() => recordMeasurements(over, CHECK_IN_TIME, two)).reason).toBe('limit');
    expect(recordMeasurements(over, CHECK_IN_TIME, [{ date: day(0), value: 2 }], { replace: true }).changed).toBe(true);
    expect(deleteMeasurements(over, CHECK_IN_TIME, [{ date: day(0) }]).changed).toBe(true);
    expect(relabelMeasurements(over, CHECK_IN_TIME, 'min', 'mins').replaced).toHaveLength(5001);
  });

  it('-0 is written 0 and a future date is accepted', async () => {
    const { document, preserved } = await opened();
    const next = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2999-01-01', value: -0 }]);
    expect(Object.is(next.added[0]!.value, 0)).toBe(true);
    expect(textOf(encodeLila(next.document, preserved), TIME_ENTRY)).toContain('{"date":"2999-01-01","value":0,');
  });

  it('a first value makes the file; ids named like object members are only ids', async () => {
    const document = await kpiHotelRepository(KPI_CATALOG);
    const rows = ['__proto__', 'toString', 'constructor'].map((element) => ({ process: CHECK_IN, element, date: '2026-10-31', value: 1 }));
    const next = recordMeasurements(document, GUEST_SATISFACTION, rows);
    expect(next.added).toHaveLength(3);
    expect(decodeLila(encodeLila(next.document)).measurements).toEqual(next.document.measurements);
    const fewer = deleteMeasurements(next.document, GUEST_SATISFACTION, [rows[0]!]);
    expect(listOf(fewer.document, GUEST_SATISFACTION).map((m) => m.element)).toEqual(['constructor', 'toString']);
    expect(refusal(() => deleteMeasurements(fewer.document, GUEST_SATISFACTION, [rows[0]!]))).toMatchObject({ reason: 'not-found', row: 1 });
    expect(refusal(() => recordMeasurements(document, 'toString', rows)).reason).toBe('no-kpi');
  });
});

describe('duplicates and conflicts', () => {
  const day = '2026-10-31';
  const twice = async (): Promise<ProjectDocument> => {
    const line = `    {"date":"${day}","value":5.2,"unit":"min","source":"observed","origin":"Front desk log"},\n`;
    return decodeLila(await hotelWith({ [TIME_ENTRY]: TIME.replace(line, line + line) }));
  };
  const conflict = async (): Promise<ProjectDocument> => {
    const { document } = await opened();
    return edited(document, CHECK_IN_TIME, [...listOf(document, CHECK_IN_TIME), at(day, 7, { unit: 'min' })]);
  };

  it('identical entries count once: the same value is unchanged, another write leaves one', async () => {
    const document = await twice();
    expect(recordMeasurements(document, CHECK_IN_TIME, [{ date: day, value: 5.2 }]).document).toBe(document);
    const next = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-12-15', value: 3 }]);
    expect(listOf(next.document, CHECK_IN_TIME).filter((m) => m.date === day)).toHaveLength(1);
    expect(deleteMeasurements(document, CHECK_IN_TIME, [{ date: day }]).discarded).toHaveLength(2);
  });

  it('another date keeps both; replace leaves one and lists the rest; delete removes all', async () => {
    const document = await conflict();
    const other = recordMeasurements(document, CHECK_IN_TIME, [{ date: '2026-12-15', value: 3 }]);
    expect(listOf(other.document, CHECK_IN_TIME).filter((m) => m.date === day).map((m) => m.value)).toEqual([5.2, 7]);

    expect(recordMeasurements(document, CHECK_IN_TIME, [{ date: day, value: 7 }]).changed).toBe(false);
    expect(refusal(() => recordMeasurements(document, CHECK_IN_TIME, [{ date: day, value: 8 }])).reason).toBe('exists');

    const kept = recordMeasurements(document, CHECK_IN_TIME, [{ date: day, value: 5.2 }], { replace: true });
    expect(kept.replaced).toMatchObject([{ value: 5.2, source: 'observed', origin: 'Front desk log' }]);
    expect(kept.discarded.map((m) => m.value)).toEqual([7]);
    expect(listOf(kept.document, CHECK_IN_TIME).filter((m) => m.date === day)).toHaveLength(1);

    const newValue = recordMeasurements(document, CHECK_IN_TIME, [{ date: day, value: 8 }], { replace: true });
    expect(newValue.discarded.map((m) => m.value)).toEqual([5.2, 7]);
    expect(newValue.replaced[0]).not.toHaveProperty('origin');

    const both = [{ date: day, value: 7 }, { date: day, value: 5.2 }];
    expect(recordMeasurements(document, CHECK_IN_TIME, both, { replace: true }).changed).toBe(false);
    expect(refusal(() => recordMeasurements(document, CHECK_IN_TIME, [both[0]!, both[0]!], { replace: true })).reason).toBe('invalid');

    const gone = deleteMeasurements(document, CHECK_IN_TIME, [{ date: day }]);
    expect(gone.discarded.map((m) => m.value)).toEqual([5.2, 7]);
    expect(listOf(gone.document, CHECK_IN_TIME)).toHaveLength(2);
  });
});

describe('deleteMeasurements and relabelMeasurements', () => {
  it('removing the last one removes the file, one by one or all', async () => {
    const { document, preserved } = await opened();
    const keys = listOf(document, CHECK_IN_TIME).map(({ process, element, date }) => ({ process, element, date }));
    for (const which of [keys, 'all'] as const) {
      const { document: after, discarded } = deleteMeasurements(document, CHECK_IN_TIME, which);
      expect(discarded).toHaveLength(3);
      expect(lilaEntryNames(encodeLila(after, preserved))).not.toContain(TIME_ENTRY);
      expect(textOf(encodeLila(after, preserved), SATISFACTION_ENTRY)).toBe(SATISFACTION);
    }
    expect(deleteMeasurements(document, KPI_MISSING, 'all').document).toBe(document);
  });

  it('works on a missing, simulated or read-only KPI', async () => {
    const { document } = await opened();
    for (const doc of [{ ...document, catalog: [] }, withKpi(document, CHECK_IN_TIME, { source: 'simulated' }), withKpi(document, CHECK_IN_TIME, { direction: 'x' })]) {
      expect(deleteMeasurements(doc, CHECK_IN_TIME, [{ date: '2026-10-31' }]).changed).toBe(true);
      expect(relabelMeasurements(doc, CHECK_IN_TIME, 'min', 'mins').changed).toBe(true);
    }
  });

  it('relabel changes unit texts and no value; null gives a unit or takes it', async () => {
    const { document, preserved } = await opened();
    const next = relabelMeasurements(document, CHECK_IN_TIME, 'min', 'mins');
    expect(next.replaced).toHaveLength(3);
    expect(textOf(encodeLila(next.document, preserved), TIME_ENTRY)).toBe(TIME.replaceAll('"unit":"min"', '"unit":"mins"'));
    const bare = relabelMeasurements(next.document, CHECK_IN_TIME, 'mins', null);
    expect(listOf(bare.document, CHECK_IN_TIME).every((m) => !Object.hasOwn(m, 'unit'))).toBe(true);
    const back = relabelMeasurements(bare.document, CHECK_IN_TIME, null, 'min');
    expect(textOf(encodeLila(back.document, preserved), TIME_ENTRY)).toBe(TIME);
    expect(relabelMeasurements(document, CHECK_IN_TIME, 'h', 'min').document).toBe(document);
    expect(relabelMeasurements(document, CHECK_IN_TIME, 'min', 'min').document).toBe(document);
    expect(refusal(() => relabelMeasurements(document, CHECK_IN_TIME, 'min', ' ')).reason).toBe('invalid');
  });
});

describe('measurementsInOtherUnit (#967)', () => {
  it('counts the measurements whose unit is not the KPI’s of today, by trimmed text', async () => {
    const document = decodeLila(await measuredHotel());
    expect(measurementsInOtherUnit(document, CHECK_IN_TIME)).toBe(0);
    const en = (unit: string | null) => measurementsInOtherUnit(updateCatalogObject(document, { id: CHECK_IN_TIME, type: 'kpi', baseRevision: 1, unit }).document, CHECK_IN_TIME);
    expect([en('s'), en(' min '), en(null)]).toEqual([3, 0, 3]);
    expect(measurementsInOtherUnit(document, 'kpi-none')).toBe(0);
  });
});
