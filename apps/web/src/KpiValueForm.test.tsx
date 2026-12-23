// @vitest-environment jsdom
/**
 * Entering, correcting, deleting and relabelling KPI values (#970) in the KPI detail, over the KPI
 * Hotel, with the writes of `kpiWrite.ts` and the undo of `catalogUndo.ts`. Through the app, with
 * save, dirty and the exits that leave the dialog: `App.test.tsx`.
 */
import { measurementFileText, processesOf, recordMeasurements, withMeasurements, withProcesses, type Measurement, type MeasurementFile, type ProjectDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, GUEST_SATISFACTION, KPI_CATALOG, kpiHotelRepository } from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { CHECK_IN, TIME } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { measurementUndo, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { confirmarEdicionEnCurso, hayBorradorPendiente } from './edicionEnCurso';
import { setLocale } from './i18n';
import { KpiDetail, type KpiDetailProps } from './KpiDetail';
import { refusalText } from './KpiValueForm';
import { attemptDeleteValues, attemptRecord, attemptRelabel, type Busy } from './kpiWrite';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V = T.valoresKpi;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); vi.useRealTimers(); setLocale('en'); });

const FILE = JSON.parse(TIME) as MeasurementFile;
const hotel = async (files: readonly MeasurementFile[] = [FILE], catalog = KPI_CATALOG): Promise<ProjectDocument> => ({ ...(await kpiHotelRepository(catalog)), measurements: files });
const withMore = (...more: Measurement[]): MeasurementFile => ({ ...FILE, measurements: [...FILE.measurements, ...more] });
const hand = (value: number, date = '2026-11-30'): Measurement => ({ date, value, unit: 'min', source: 'manual' });

interface Bench {
  document: ProjectDocument;
  undo: CatalogUndoEntry | null;
  busy: boolean;
  closed: ReturnType<typeof vi.fn>;
  /** The project changes behind the dialog. */
  change: (document: ProjectDocument) => Promise<void>;
  undoLast: () => Promise<void>;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    if (![T, ES].some((t) => document.body.textContent!.includes(t.tableroKpi.pendiente))) return;
  }
}

async function mount(start: ProjectDocument, props: Partial<KpiDetailProps> = {}): Promise<Bench> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let revision = 0;
  const draw = (): void => root.render(<KpiDetail
    leer={async () => ({ documento: bench.document })} revision={revision} kpi={CHECK_IN_TIME} mostrarIds={false} onCerrar={bench.closed}
    onRecord={(seen) => write(seen.kpi, (doc) => attemptRecord(doc, seen))}
    onDelete={(seen) => write(seen.kpi, (doc) => attemptDeleteValues(doc, seen))}
    onRelabel={(seen) => write(seen.kpi, (doc) => attemptRelabel(doc, seen))}
    {...props} />);
  const put = (next: ProjectDocument): void => { bench.document = next; revision++; draw(); };
  const write = <R extends { readonly state: string }>(kpi: string, run: (doc: ProjectDocument) => R): R | Busy => {
    if (bench.busy) return { state: 'busy' };
    const before = bench.document;
    const done = run(before);
    if ('document' in done) { bench.undo = measurementUndo(before, kpi); put(done.document as ProjectDocument); }
    return done;
  };
  const bench: Bench = {
    document: start, undo: null, busy: false, closed: vi.fn(),
    change: async (next) => { await act(async () => put(next)); await settle(); },
    undoLast: async () => { const next = undoCatalogChange(bench.document, bench.undo!); bench.undo = null; await act(async () => put(next)); await settle(); },
  };
  await act(async () => draw());
  desmontar.push(() => { act(() => { root.unmount(); }); host.remove(); });
  await settle();
  return bench;
}

const dialog = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.detalle-kpi')!;
const button = (text: string): HTMLButtonElement => [...dialog().querySelectorAll('button')].find((b) => b.textContent === text || b.getAttribute('aria-label') === text)!;
async function press(text: string): Promise<void> { await act(async () => { button(text).click(); }); await settle(); }
const field = (label: string): HTMLInputElement => [...dialog().querySelectorAll('.kpi-formulario label')].find((l) => l.querySelector('span')!.textContent!.startsWith(label))!.querySelector<HTMLInputElement>('input, select')!;
async function type(label: string, value: string): Promise<void> {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}
async function choose(label: string, option: string): Promise<void> {
  await type(label, [...field(label).querySelectorAll('option')].find((o) => o.textContent === option)!.value);
}
const rows = (): string[] => [...dialog().querySelectorAll('tbody tr')].map((tr) => `${tr.children[0]!.textContent} ${tr.children[1]!.textContent}`);
const said = (): string => [...dialog().querySelectorAll('[role="alert"], .kpi-escritura [role="status"]')].map((e) => e.textContent).join(' | ');
const fileOf = (doc: ProjectDocument, kpi = CHECK_IN_TIME): MeasurementFile | undefined => doc.measurements?.find((f) => f.id === kpi);
const esc = async (): Promise<void> => { await act(async () => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })); }); };
const question = (): string => dialog().querySelector('.kpi-confirmar')?.textContent ?? '';

describe('recording', () => {
  it('adds 3.9 on 2026-12-15: the last value, Met, the line of recordMeasurements, and one undo removes it', async () => {
    const start = await hotel();
    const b = await mount(start);
    await press(V.agregar);
    expect(document.activeElement).toBe(field(V.valor));
    expect(field(V.fecha).value).toBe('2026-12-22');
    expect(dialog().textContent).toContain(V.origenNota);
    expect(dialog().textContent).toContain(T.detalleKpi.copias);
    await type(V.fecha, '2026-12-15');
    await type(V.valor, '3.9');
    await press(V.registrar);
    expect(rows()[0]).toBe('2026-12-15 3.9 min');
    expect(dialog().querySelector('.kpi-ultimo')!.textContent).toContain('Met');
    expect(said()).toBe(V.registrado('2026-12-15', '3.9 min'));
    expect(document.activeElement).toBe(button(V.agregar));
    const engine = recordMeasurements(start, CHECK_IN_TIME, [{ date: '2026-12-15', value: 3.9 }]).document;
    expect(measurementFileText(fileOf(b.document)!)).toBe(measurementFileText(fileOf(engine)!));
    await b.undoLast();
    expect(b.document.measurements).toEqual(start.measurements);
  });

  it('another value for a date shows old and new: cancel writes nothing, confirm replaces; the same again keeps the undo', async () => {
    const b = await mount(await hotel());
    await press(V.agregar);
    await type(V.fecha, '2026-11-30');
    await type(V.valor, '4.2');
    await press(V.registrar);
    expect(question()).toContain(V.reemplazar('2026-11-30', 1));
    expect(question()).toContain('4.6 min, Observed, Front desk log');
    expect(question()).toContain('4.2 min, Observed');
    expect(document.activeElement).toBe(button(V.conservar));
    await press(V.conservar);
    expect(b.undo).toBeNull();
    expect(field(V.valor).value).toBe('4.2');
    await press(V.registrar);
    await press(V.reemplazarSi);
    expect(rows()).toEqual(['2026-11-30 4.2 min', '2026-10-31 5.2 min']);
    const undo = b.undo;
    expect(undo).not.toBeNull();
    await press(V.agregar);
    await type(V.fecha, '2026-11-30');
    await type(V.valor, '4.2');
    await press(V.registrar);
    expect(said()).toBe(V.sinCambio);
    expect(b.undo).toBe(undo);
  });

  it('a conflict lists every value that goes; cancel keeps all, confirm leaves one, and one undo restores them', async () => {
    const start = await hotel([withMore(hand(4.8))]);
    const b = await mount(start);
    await press(V.agregar);
    await type(V.fecha, '2026-11-30');
    // Equal to one of the two: it still settles the conflict, so it still asks.
    await type(V.valor, '4.6');
    await press(V.registrar);
    expect(question()).toContain('4.8 min, Manual');
    await press(V.conservar);
    expect(b.document).toBe(start);
    await type(V.valor, '4.7');
    await press(V.registrar);
    expect(question()).toContain(V.reemplazar('2026-11-30', 2));
    expect(question()).toContain('4.6 min');
    expect(question()).toContain('4.8 min');
    await press(V.reemplazarSi);
    expect(rows()).toEqual(['2026-11-30 4.7 min', '2026-10-31 5.2 min']);
    await b.undoLast();
    expect(fileOf(b.document)).toEqual(fileOf(start));
  });

  it('to another process and element, chosen by hand, is recorded there and its series is shown', async () => {
    const doc = await hotel();
    const b = await mount(doc);
    await press(V.agregar);
    await type(V.valor, '7');
    await choose(V.lugar, V.otroLugar);
    await press(V.registrar);
    expect(said()).toContain(V.lugarSinElegir);
    const billing = processesOf(doc).find((p) => p.name === 'Billing')!;
    await type(V.proceso, billing.id!);
    await vi.waitFor(async () => { await settle(); expect(field(V.elemento).querySelectorAll('option').length).toBeGreaterThan(1); });
    const element = field(V.elemento).querySelectorAll('option')[1]!.value;
    await type(V.elemento, element);
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements.at(-1)).toEqual({ process: billing.id, element, date: '2026-12-22', value: 7, unit: 'min', source: 'observed' });
    expect(rows()).toEqual(['2026-12-22 7 min']);
  });

  it.each([['0', 0], ['-3.5', -3.5], ['1e21', 1e21], ['.5', 0.5]])('takes %s', async (text, value) => {
    const b = await mount(await hotel([]));
    await press(V.agregar);
    await type(V.valor, text);
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements).toEqual([{ date: '2026-12-22', value, unit: 'min', source: 'observed' }]);
  });

  it.each(['4,6', '', 'four', '1e400'])('refuses «%s» as a number, in the field, and keeps it', async (text) => {
    const b = await mount(await hotel());
    await press(V.agregar);
    await type(V.valor, text);
    await press(V.registrar);
    expect(said()).toContain(V.valorInvalido);
    expect(field(V.valor).value).toBe(text);
    expect(document.activeElement).toBe(field(V.valor));
    expect(b.undo).toBeNull();
  });

  it('points out a date after today and refuses a missing one', async () => {
    await mount(await hotel());
    await press(V.agregar);
    expect(dialog().textContent).not.toContain(V.futura);
    await type(V.fecha, '2026-12-23');
    expect(dialog().textContent).toContain(V.futura);
    await type(V.fecha, '');
    await type(V.valor, '1');
    await press(V.registrar);
    expect(said()).toContain(V.fechaInvalida);
    expect(field(V.valor).value).toBe('1');
  });

  it('works on a KPI, a process and elements named after object members (#762)', async () => {
    const doc = await hotel([]);
    const own = withProcesses(doc, processesOf(doc).map((p) => (p.id === CHECK_IN ? { ...p, id: 'constructor', model: { ...p.model, xml: p.model.xml.replaceAll('Task_Verify', '__proto__') } } : p)));
    const b = await mount(own, { kpi: GUEST_SATISFACTION, lugar: { process: 'constructor', element: '__proto__' } });
    for (const [date, value] of [['2026-12-01', '90'], ['2026-12-02', '91']] as const) {
      await press(V.agregar);
      await type(V.fecha, date);
      await type(V.valor, value);
      await press(V.registrar);
    }
    expect(fileOf(b.document, 'constructor')!.measurements).toEqual([1, 2].map((d) => ({ process: 'constructor', element: '__proto__', date: `2026-12-0${d}`, value: 89 + d, unit: '%', source: 'manual' })));
    await press(V.eliminarDe('2026-12-01, 90 %'));
    await press(V.eliminarSi(1));
    expect(rows()).toEqual(['2026-12-02 91 %']);
    const toString = { ...hand(3), process: 'constructor', element: 'toString' };
    await b.change(withMeasurements(own, [{ ...FILE, id: 'constructor', measurements: [toString] }]));
    expect(rows()).toEqual([]);
  });
});

describe('correcting', () => {
  it('starts from the stored value, keeps what is not touched and returns the focus to the row', async () => {
    const b = await mount(await hotel());
    await press(V.corregirDe('2026-10-31, 5.2 min'));
    expect(field(V.valor).value).toBe('5.2');
    expect(field(V.origen).value).toBe('Front desk log');
    await press(V.guardar);
    expect(said()).toBe(V.sinCambio);
    expect(b.undo).toBeNull();
    await press(V.corregirDe('2026-10-31, 5.2 min'));
    await type(V.valor, '5.4');
    await type(V.origen, '');
    await press(V.guardar);
    expect(fileOf(b.document)!.measurements[0]).toEqual({ date: '2026-10-31', value: 5.4, unit: 'min', source: 'observed' });
    expect(document.activeElement).toBe(button(V.corregirDe('2026-10-31, 5.4 min')));
  });

  it('writes only over the value it was opened on: changed or deleted behind it, it asks, with what was typed kept', async () => {
    const start = await hotel();
    const b = await mount(start);
    await press(V.corregirDe('2026-11-30, 4.6 min'));
    await type(V.valor, '4.1');
    const behind = recordMeasurements(start, CHECK_IN_TIME, [{ date: '2026-11-30', value: 9 }], { replace: true }).document;
    await b.change(behind);
    expect(field(V.valor).value).toBe('4.1');
    await press(V.guardar);
    expect(question()).toContain('9 min');
    expect(b.document).toBe(behind);
    // It changes once more under the question: the second answer asks again too.
    const again = withMeasurements(start, []);
    await b.change(again);
    await press(V.reemplazarSi);
    expect(question()).toContain(V.cambiado);
    expect(question()).toContain(V.yaNoEsta);
    expect(b.document).toBe(again);
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements.map((m) => m.value)).toEqual([4.1]);
  });
});

describe('refusals, in words, with what was typed kept', () => {
  const typeOne = async (): Promise<void> => { await press(V.agregar); await type(V.valor, '4.4'); await type(V.origen, 'Survey'); };
  const kept = (): void => { expect(field(V.valor).value).toBe('4.4'); expect(field(V.origen).value).toBe('Survey'); };
  const kpiWith = (fields: object) => KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, ...fields } : o));

  it('no-source', async () => {
    const b = await mount(await hotel([], KPI_CATALOG.map((o) => { const { source, ...rest } = o; return o.id === CHECK_IN_TIME ? rest : o; }) as typeof KPI_CATALOG));
    await typeOne();
    await press(V.registrar);
    expect(said()).toContain(V.rechazo['no-source']);
    kept();
    await type(V.fuente, 'manual');
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements).toEqual([{ date: '2026-12-22', value: 4.4, unit: 'min', source: 'manual', origin: 'Survey' }]);
  });

  it('unit-mismatch: the unit changed while typing; it is said, shown, and then can be recorded', async () => {
    const start = await hotel();
    const b = await mount(start);
    await typeOne();
    await b.change({ ...start, catalog: kpiWith({ unit: 'h' }) });
    expect(field(V.valor).closest('label')!.textContent).toContain('(min)');
    await press(V.registrar);
    expect(said()).toContain(V.rechazo['unit-mismatch']('min', 'h'));
    kept();
    expect(field(V.valor).closest('label')!.textContent).toContain('(h)');
    expect(b.undo).toBeNull();
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements.find((m) => m.value === 4.4)!.unit).toBe('h');
  });

  it('unit-mismatch also when the KPI gains its first unit while typing', async () => {
    const none = KPI_CATALOG.map((o) => { const { unit, ...rest } = o; return o.id === CHECK_IN_TIME ? rest : o; }) as typeof KPI_CATALOG;
    const start = await hotel([], none);
    const b = await mount(start);
    await typeOne();
    await b.change({ ...start, catalog: kpiWith({}) });
    await press(V.registrar);
    expect(said()).toContain(V.rechazo['unit-mismatch'](null, 'min'));
    kept();
  });

  it('limit', async () => {
    const day = (i: number): string => new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10);
    const b = await mount(await hotel([{ ...FILE, measurements: Array.from({ length: 5000 }, (_, i) => hand(i, day(i))) }]));
    await typeOne();
    await press(V.registrar);
    expect(said()).toContain(V.rechazo.limitKpi(5000));
    kept();
    expect(b.undo).toBeNull();
  });

  it('unreadable and simulated: no value can be added, with the reason; behind an open form it is refused', async () => {
    const path = `records/kpi-observation/${CHECK_IN_TIME}.json`;
    const start = await hotel([]);
    const broken = { ...start, problems: [{ file: path, message: 'x' }] };
    await mount(broken);
    expect(button(V.agregar)).toBeUndefined();
    expect(dialog().textContent).toContain(V.rechazo.unreadable(path));
    for (const d of desmontar.splice(0)) d();

    await mount(start, { kpi: CHECK_IN_TIME_SIMULATED });
    expect(button(V.agregar)).toBeUndefined();
    expect(dialog().textContent).toContain(V.rechazo.simulated);
    for (const d of desmontar.splice(0)) d();

    const b = await mount(start);
    await typeOne();
    await b.change(broken);
    await press(V.registrar);
    expect(said()).toContain(V.rechazo.unreadable(path));
    kept();
    await b.change({ ...start, catalog: kpiWith({ source: 'simulated' }) });
    await press(V.registrar);
    expect(said()).toContain(V.rechazo.simulated);
    kept();
    await b.change({ ...start, catalog: [] });
    await press(V.registrar);
    expect(said()).toContain(V.rechazo['no-kpi']);
    kept();
  });

  it('a file being read or saved, and a process deleted behind the form', async () => {
    const start = await hotel();
    const b = await mount(start, { lugar: { process: CHECK_IN, element: 'Task_Verify' } });
    await typeOne();
    b.busy = true;
    await press(V.registrar);
    expect(said()).toContain(V.ocupado);
    kept();
    b.busy = false;
    await b.change(withProcesses(start, processesOf(start).filter((p) => p.id !== CHECK_IN)));
    await press(V.registrar);
    expect(said()).toContain(V.rechazo['no-process'](CHECK_IN));
    kept();
  });

  it('are worded in both languages', () => {
    for (const S of [T, ES]) {
      const texts = [
        ...(['no-kpi', 'read-only', 'simulated', 'no-source'] as const).map((reason) => refusalText(S, { kpi: 'k', reason })),
        refusalText(S, { kpi: 'k', reason: 'limit', scope: 'repository', limit: 20000 }),
        refusalText(S, { kpi: 'k', reason: 'limit', scope: 'kpi', limit: 5000 }),
        refusalText(S, { kpi: 'k', reason: 'no-process', process: 'p-1' }),
        refusalText(S, { kpi: 'k', reason: 'invalid', field: 'origin' }),
      ];
      expect(new Set(texts).size).toBe(texts.length);
      for (const t of texts) expect(t).not.toMatch(/E-MEDICION|undefined/);
    }
  });
});

describe('deleting and relabelling', () => {
  it('deletes the last value of a series and undo restores it; delete all removes the file', async () => {
    const start = await hotel();
    const b = await mount(start, { lugar: { process: CHECK_IN, element: 'Task_Verify' } });
    const ask = V.eliminarDe('2026-11-30, 1.5 min');
    await press(ask);
    expect(question()).toContain('Verify booking');
    await press(T.app.cancelar);
    expect(document.activeElement).toBe(button(ask));
    await press(ask);
    await press(V.eliminarSi(1));
    expect(fileOf(b.document)!.measurements).toHaveLength(2);
    expect(document.activeElement).toBe(button(V.agregar));
    await b.undoLast();
    expect(fileOf(b.document)).toEqual(FILE);
    await press(V.eliminarTodos(3));
    expect(question()).toContain(V.confirmarTodos(3));
    await press(V.eliminarSi(3));
    expect(b.document.measurements).toBeUndefined();
    await b.undoLast();
    expect(fileOf(b.document)).toEqual(FILE);
  });

  it('a date in conflict says how many values it deletes, and one undo restores them all', async () => {
    const start = await hotel([withMore(hand(4.8))]);
    const b = await mount(start);
    await press(V.eliminarDe('2026-11-30, 4.8 min'));
    expect(question()).toContain(V.confirmarEliminar(2, '2026-11-30', T.tableroKpi.completo));
    await press(V.eliminarSi(2));
    expect(rows()).toEqual(['2026-10-31 5.2 min']);
    await b.undoLast();
    expect(fileOf(b.document)).toEqual(fileOf(start));
  });

  it('deletes only what it showed: changed behind the question, it asks again', async () => {
    const start = await hotel();
    const b = await mount(start);
    await press(V.eliminarDe('2026-11-30, 4.6 min'));
    const behind = await hotel([withMore(hand(9))]);
    await b.change(behind);
    await press(V.eliminarSi(1));
    expect(b.document).toBe(behind);
    expect(question()).toContain(V.cambiado);
    expect(question()).toContain('9 min');
    await b.change(withMeasurements(behind, []));
    await press(V.eliminarSi(2));
    expect(question()).toContain(V.nadaCambio);
  });

  it('a value of a place that is gone, of a simulated KPI too, can be deleted', async () => {
    const doc = await hotel([{ ...FILE, id: CHECK_IN_TIME_SIMULATED, measurements: [{ ...hand(2), process: 'process-g0ne', element: 'toString' }] }]);
    const b = await mount(doc, { kpi: CHECK_IN_TIME_SIMULATED, lugar: { process: 'process-g0ne', element: 'toString' } });
    expect(dialog().textContent).toContain(T.detalleKpi.sinResolver);
    expect(button(V.corregirDe('2026-11-30, 2 min'))).toBeUndefined();
    await press(V.eliminarDe('2026-11-30, 2 min'));
    await press(V.eliminarSi(1));
    expect(b.document.measurements).toBeUndefined();
  });

  it('relabels min to mins: says that numbers are not converted, changes three units and no number; one undo', async () => {
    const start = await hotel([FILE], KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, unit: 'mins' } : o)));
    const b = await mount(start);
    await press(V.reetiquetar(3, 'min', 'mins'));
    expect(question()).toContain('not converted');
    await press(V.reetiquetarSi);
    expect(fileOf(b.document)!.measurements).toEqual(FILE.measurements.map((m) => ({ ...m, unit: 'mins' })));
    await b.undoLast();
    expect(fileOf(b.document)).toEqual(FILE);
  });
});

describe('typed and not recorded', () => {
  it('is held on Close, Esc and «Open in the catalog», says so, and is dropped when asked again', async () => {
    const onCatalogo = vi.fn();
    const b = await mount(await hotel(), { onCatalogo });
    await press(V.agregar);
    await type(V.valor, '4.');
    expect(hayBorradorPendiente()).toBe(true);
    await esc();
    expect(b.closed).not.toHaveBeenCalled();
    expect(said()).toContain(V.sinRegistrarCerrar);
    // Another way out is not «again», and neither is one after typing more.
    await press(T.detalleKpi.enCatalogo);
    expect(onCatalogo).not.toHaveBeenCalled();
    await type(V.valor, '4.3');
    expect(said()).not.toContain(V.sinRegistrar);
    await press(T.detalleKpi.enCatalogo);
    expect(onCatalogo).not.toHaveBeenCalled();
    await press(T.tableroKpi.cerrar);
    expect(b.closed).not.toHaveBeenCalled();
    expect(field(V.valor).value).toBe('4.3');
    await press(T.tableroKpi.cerrar);
    expect(b.closed).toHaveBeenCalledTimes(1);
  });

  it('survives another series, a correction asked for and a re-read, and stays on its own place', async () => {
    const start = await hotel();
    const b = await mount(start);
    await press(V.agregar);
    await type(V.valor, '4.3');
    const series = dialog().querySelector<HTMLSelectElement>('.kpi-filtro select')!;
    await act(async () => { series.selectedIndex = 1; series.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rows()).toEqual(['2026-11-30 1.5 min']);
    expect(field(V.valor).value).toBe('4.3');
    await press(V.corregirDe('2026-11-30, 1.5 min'));
    expect(field(V.valor).value).toBe('4.3');
    await b.change({ ...start });
    expect(field(V.valor).value).toBe('4.3');
    await press(V.registrar);
    expect(fileOf(b.document)!.measurements.find((m) => m.value === 4.3)).toEqual({ date: '2026-12-22', value: 4.3, unit: 'min', source: 'observed' });
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('is recorded when the project is saved, unless it is incomplete or would replace something', async () => {
    const start = await hotel();
    const b = await mount(start);
    const save = async (): Promise<void> => { await act(async () => confirmarEdicionEnCurso()); await settle(); };
    await press(V.agregar);
    await save();
    expect(b.document).toBe(start);
    await type(V.valor, '4,3');
    await save();
    expect(b.document).toBe(start);
    expect(said()).toContain(V.valorInvalido);
    await type(V.valor, '4.3');
    await type(V.fecha, '2026-11-30');
    await save();
    await save();
    expect(b.document).toBe(start);
    expect(question()).toContain('4.6 min');
    await type(V.fecha, '2026-12-01');
    await save();
    expect(rows()[0]).toBe('2026-12-01 4.3 min');
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('has no draft once cancelled, or when it is back as it was', async () => {
    await mount(await hotel());
    await press(V.agregar);
    await type(V.valor, '1');
    await type(V.valor, '');
    expect(hayBorradorPendiente()).toBe(false);
    await type(V.valor, '1');
    await press(T.app.cancelar);
    expect(hayBorradorPendiente()).toBe(false);
    expect(document.activeElement).toBe(button(V.agregar));
  });
});
