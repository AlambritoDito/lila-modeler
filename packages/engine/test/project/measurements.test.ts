/**
 * KPI measurement files in the document (#959, RM-05 §§ 2, 9, 10.4): the archive half, the
 * diagnostics and the safe delete. The folder and the save paths: `project-fs/measurements.test.ts`.
 */
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  type CatalogError,
  decodeLila,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  formatVersionOf,
  lilaEntryNames,
  lintCatalog,
  measurementFileText,
  measurementWarnings,
  processesOf,
  withMeasurements,
  withProcesses,
  type Measurement,
  type MeasurementFile,
  type ProjectDocument,
} from '../../src/project/index.js';
import { CHECK_IN_TIME, GUEST_SATISFACTION, KPI_MISSING, kpiHotelLila, kpiHotelRepository } from './fixtures/kpi-hotel.js';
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
  });
});

