// @vitest-environment jsdom
/**
 * Importing and exporting KPI values (#971) over the KPI Hotel, with the write of `kpiWrite.ts` and
 * the undo of `catalogUndo.ts`. Through the app, with save and the board: `App.test.tsx`.
 */
import {
  decodeLila, measurementTable, measurementTableCsv, measurementTableWorkbook, planMeasurementImport, readCatalogSheets, recordMeasurements, usageOfReadable, withMeasurements,
  type Measurement, type MeasurementFile, type MeasurementProblem, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_IN_TIME, GUEST_SATISFACTION, KPI_CATALOG, kpiHotelRepository } from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { measuredHotel, TIME } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { measurementUndo, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { setLocale } from './i18n';
import { importReason, KpiImport, type KpiImportProps } from './KpiImport';
import { kpiSheet } from './kpiSheets';
import { attemptImport, type Busy, type ImportAttempt, type ImportStatement } from './kpiWrite';
import { FILAS_POR_TANDA } from './RiskRegister';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = T.importarKpi;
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
/** #959's fixture with a second value for 2026-10-31: a conflict. */
const CONFLICT: MeasurementFile = { ...FILE, measurements: [...FILE.measurements, { ...FILE.measurements[0]!, value: 5.4 }] };
const hotel = async (files: readonly MeasurementFile[] = [CONFLICT]): Promise<ProjectDocument> => ({ ...(await kpiHotelRepository()), measurements: files });

const csv = (...rows: string[]): string => ['kpi,date,value', ...rows].join('\r\n') + '\r\n';
const AC = csv(
  `${CHECK_IN_TIME},2026-12-15,3.9`, `${CHECK_IN_TIME},2026-11-30,4.4`, `${CHECK_IN_TIME},2026-12-14,"4,6"`,
  `${CHECK_IN_TIME},2026-10-31,5.3`, `${CHECK_IN_TIME},2026-09-30,6`, `${CHECK_IN_TIME},2026-09-30,7`,
);

interface Bench {
  document: ProjectDocument;
  undo: CatalogUndoEntry | null;
  opened: number;
  busy: boolean;
  writes: number;
  closed: ReturnType<typeof vi.fn>;
  /** The project changes behind the dialog; with `silent`, before the dialog hears of it. */
  change: (document: ProjectDocument, silent?: boolean) => Promise<void>;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    if (![T, ES].some((t) => document.body.textContent!.includes(t.importarKpi.leyendo))) break;
  }
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

async function mount(start: ProjectDocument, props: Partial<KpiImportProps> = {}): Promise<Bench> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let revision = 0;
  const draw = (): void => root.render(<KpiImport
    documento={() => bench.document} leer={async () => ({ documento: bench.document })} revision={revision} apertura={bench.opened}
    mostrarIds={false} onAplicar={write} onCerrar={bench.closed} {...props} />);
  const write = (seen: ImportStatement): ImportAttempt | Busy => {
    if (bench.busy) return { state: 'busy' };
    const before = bench.document;
    const done = attemptImport(before, bench.opened, seen);
    if (done.state === 'done') { bench.writes++; bench.undo = measurementUndo(before, ...done.written); bench.document = done.document; revision++; draw(); }
    return done;
  };
  const bench: Bench = {
    document: start, undo: null, opened: 1, busy: false, writes: 0, closed: vi.fn(),
    change: async (next, silent = false) => { bench.document = next; if (!silent) { revision++; await act(async () => draw()); await settle(); } else await act(async () => draw()); },
  };
  await act(async () => draw());
  desmontar.push(() => { act(() => { root.unmount(); }); host.remove(); });
  return bench;
}

const dialog = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.importar-kpi')!;
const button = (text: string): HTMLButtonElement => [...dialog().querySelectorAll('button')].find((b) => b.textContent === text)!;
const box = (): HTMLInputElement => dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const lines = (section: string): string[] => [...dialog().querySelectorAll(`[data-seccion="${section}"] li`)].map((li) => [...li.children].map((c) => c.textContent).join(' | '));
async function press(text: string): Promise<void> { await act(async () => { button(text).click(); }); await settle(); }
async function tick(): Promise<void> { await act(async () => { box().click(); }); await settle(); }
function choose(content: string | Uint8Array | File, name = 'values.csv'): void {
  const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = content instanceof File ? content : new File([content as BlobPart], name);
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
async function pick(content: string | Uint8Array | File, name?: string): Promise<void> {
  await act(async () => { choose(content, name); });
  await settle();
}
const CHANGED = 'The project changed since this preview';
/** The notice with `words`: outside the scrolling list, and the focus is on it. */
function seen(words: string): HTMLElement {
  const notice = dialog().querySelector<HTMLElement>('.importar-kpi-avisos [role="alert"]')!;
  expect(notice.textContent).toContain(words);
  expect(notice.closest('.registro-cuerpo')).toBeNull();
  expect(document.activeElement).toBe(notice);
  return notice;
}
const fileOf = (doc: ProjectDocument, kpi = CHECK_IN_TIME): readonly Measurement[] => doc.measurements?.find((f) => f.id === kpi)?.measurements ?? [];
const text = (): string => dialog().textContent!;
const values = (doc: ProjectDocument, date: string): number[] => fileOf(doc).filter((m) => m.date === date && m.process === undefined).map((m) => m.value);

describe('the preview of #971', () => {
  it('lists what each row does, writes only the new one without replace, and one undo restores it', async () => {
    const start = await hotel();
    const b = await mount(start);
    await pick(AC);
    expect(text()).toContain(K.cuentas(1, 0, 0, 5));
    expect(text()).toContain(T.detalleKpi.copias);
    expect(text()).toContain(T.valoresKpi.origenNota);
    expect(text()).toContain(K.existentes(2));
    expect(lines('nuevas')).toEqual([expect.stringContaining('2026-12-15')]);
    expect(lines('sustituidas')).toEqual([]);
    const refused = lines('rechazadas');
    expect(refused).toHaveLength(5);
    expect(refused[0]).toContain('Row 3, column value · Check-in time');
    expect(refused[0]).toContain(K.motivos.exists);
    expect(refused[0]).toContain('Stored: 4.6 min');
    expect(refused[0]).toContain('In the file: 4.4 min');
    expect(refused[1]).toContain(K.motivos['cell-type'].number);
    expect(refused[3]).toContain(K.motivos['duplicate-row'](7));
    expect(b.document).toBe(start);

    await press(K.aplicar);
    expect(text()).toContain(K.hecho(1, 0, T.catalogo.deshacer));
    expect(values(b.document, '2026-12-15')).toEqual([3.9]);
    expect(values(b.document, '2026-11-30')).toEqual([4.6]);
    expect(values(b.document, '2026-10-31')).toEqual([5.2, 5.4]);
    expect(undoCatalogChange(b.document, b.undo!).measurements).toEqual(start.measurements);
  });

  it('with replace lists every discarded value, old → new, before Apply', async () => {
    const start = await hotel();
    const b = await mount(start);
    await pick(AC);
    await tick();
    expect(box().checked).toBe(true);
    expect(text()).toContain(K.seDescartan(3, 0));
    const gone = lines('sustituidas');
    expect(gone).toHaveLength(3);
    expect(gone[0]).toMatch(/2026-11-30 \| 4\.6 min.*→ 4\.4 min/);
    expect(gone[1]).toMatch(/2026-10-31 \| 5\.2 min.*→ 5\.3 min/);
    expect(gone[2]).toMatch(/2026-10-31 \| 5\.4 min.*→ 5\.3 min/);
    await press(K.aplicar);
    expect(values(b.document, '2026-11-30')).toEqual([4.4]);
    expect(values(b.document, '2026-10-31')).toEqual([5.3]);
    expect(undoCatalogChange(b.document, b.undo!).measurements).toEqual(start.measurements);
  });

  it('takes back its own export as all unchanged, in CSV and XLSX: Apply is disabled and nothing is written', async () => {
    const start = decodeLila(await measuredHotel());
    const { index } = await usageOfReadable(start);
    const table = await measurementTable(start, index);
    const sheets = { csv: await kpiSheet(start, 'csv', 'en'), xlsx: await kpiSheet(start, 'xlsx', 'en') };
    // The bytes are the engine's.
    expect(sheets.csv.data).toBe(measurementTableCsv(table).text);
    expect(sheets.xlsx.data).toEqual(measurementTableWorkbook(table).bytes);
    for (const [format, sheet] of Object.entries(sheets)) {
      const b = await mount(start);
      await pick(sheet.data, `values.${format}`);
      expect(text(), format).toContain(K.nada.iguales);
      expect(button(K.aplicar).disabled).toBe(true);
      await tick();
      expect(button(K.aplicar).disabled).toBe(true);
      expect(b.document).toBe(start);
      desmontar.pop()!();
    }
  });

  it.each([
    ['a value entered', (d: ProjectDocument) => recordMeasurements(d, CHECK_IN_TIME, [{ date: '2026-12-15', value: 2 }]).document],
    ['the KPI deleted', (d: ProjectDocument) => ({ ...d, catalog: KPI_CATALOG.filter((o) => o.id !== CHECK_IN_TIME) })],
    ['an undo', (d: ProjectDocument) => withMeasurements(d, [FILE])],
  ])('plans again and says so after %s, and writes nothing until applied again', async (_, change) => {
    for (const silent of [false, true]) {
      const b = await mount(await hotel());
      await pick(AC);
      await tick();
      const changed = change(b.document);
      await b.change(changed, silent);
      // `silent`: the dialog had not heard of the change; the write checks it.
      if (silent) {
        button(K.aplicar).focus();
        await press(K.aplicar);
      }
      seen(CHANGED);
      expect(b.document).toBe(changed);
      expect(b.writes).toBe(0);
      desmontar.pop()!();
    }
  });

  it('keeps the preview, with the names of now, after a change that writes nothing else', async () => {
    const b = await mount(await hotel());
    await pick(AC);
    await b.change({ ...b.document, catalog: KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, name: 'Renamed' } : o)) });
    expect(text()).not.toContain(CHANGED);
    expect(lines('nuevas')[0]).toContain('Renamed');
  });

  it('takes the focus off Apply with a notice over the list, whichever way the plan changed, and says where', async () => {
    for (const silent of [false, true]) {
      const b = await mount(await hotel());
      await pick(AC);
      await tick();
      // A change of what row 3 discards: the counts stay.
      const changed = withMeasurements(b.document, [{ ...CONFLICT, measurements: CONFLICT.measurements.map((m) => (m.value === 4.6 ? { ...m, value: 7777 } : m)) }]);
      button(K.aplicar).focus();
      await b.change(changed, silent);
      if (silent) await act(async () => { button(K.aplicar).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
      const notice = seen(CHANGED);
      const counts = K.cuentas(1, 2, 0, 3);
      expect(notice.textContent).toBe(K.cambiado(counts, counts, '3', 0));
      // The second click of a double click, and a key held down, write nothing.
      await act(async () => { button(K.aplicar).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); });
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      button(K.aplicar).dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      expect(b.writes).toBe(0);
      desmontar.pop()!();
    }
  });

  /** `CONFLICT` with other values for what row 3 (4.6) and row 5 (5.2) of the sheet discard. */
  const stored = (d: ProjectDocument, row3 = 4.6, row5 = 5.2): ProjectDocument =>
    withMeasurements(d, [{ ...CONFLICT, measurements: CONFLICT.measurements.map((m) => (m.value === 4.6 ? { ...m, value: row3 } : m.value === 5.2 ? { ...m, value: row5 } : m)) }]);
  const same = K.cuentas(1, 2, 0, 3);
  const click = async (b: HTMLElement, detail = 1): Promise<void> => { await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); }); };

  it('compares each new plan with the last one the person had, until they go on', async () => {
    const b = await mount(await hotel());
    await pick(AC);
    await tick();
    const start = b.document;
    await b.change(stored(start, 7777));
    expect(seen(CHANGED).textContent).toBe(K.cambiado(same, same, '3', 0));
    await b.change(stored(start, 7777, 8888));
    expect(seen(CHANGED).textContent).toBe(K.cambiado(same, same, '3, 5', 0));
    // Row 3 is back to what the person had read.
    await b.change(stored(start, 4.6, 8888));
    expect(seen(CHANGED).textContent).toBe(K.cambiado(same, same, '5', 0));
    expect(button(K.aplicar).disabled).toBe(true);
    // A new name only: the notice stays, and the button keeps the focus.
    button(K.seguir).focus();
    await b.change({ ...b.document, catalog: KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, name: 'Renamed' } : o)) });
    expect(document.activeElement).toBe(button(K.seguir));
    // All of it back: nothing to say, and Apply does what was read first.
    await b.change(stored(start));
    expect(text()).not.toContain(CHANGED);
    expect(button(K.seguir)).toBeUndefined();
    expect(button(K.aplicar).disabled).toBe(false);
    // Once accepted, that plan is the one to compare with.
    await b.change(stored(start, 7777));
    await press(K.seguir);
    await b.change(stored(start, 7777, 8888));
    expect(seen(CHANGED).textContent).toBe(K.cambiado(same, same, '5', 0));
    expect(b.writes).toBe(0);
  });

  it('writes a new plan only once it was accepted, whichever way the plan changed', async () => {
    for (const silent of [false, true]) {
      const b = await mount(await hotel());
      await pick(AC);
      await tick();
      const start = b.document;
      const apply = button(K.aplicar);
      apply.focus();
      // The press began before the new plan; its click comes after it.
      apply.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 1 }));
      await b.change(stored(start, 7777), silent);
      if (silent) await click(apply);
      seen(CHANGED);
      await click(apply);
      await click(apply);
      expect(b.writes).toBe(0);
      expect(apply.disabled).toBe(true);
      expect(document.getElementById(apply.getAttribute('aria-describedby')!)).toBe(button(K.seguir));
      // A press that began on the button of an earlier notice does not accept the next plan.
      const early = button(K.seguir);
      await b.change(stored(start, 7777, 8888));
      seen(CHANGED);
      expect(early.isConnected).toBe(false);
      await click(button(K.seguir), 2);
      expect(apply.disabled).toBe(true);
      await click(button(K.seguir));
      expect(document.activeElement).toBe(apply);
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      apply.dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      expect(b.writes).toBe(0);
      await click(apply);
      seen(K.hecho(1, 2, T.catalogo.deshacer));
      expect(values(b.document, '2026-11-30')).toEqual([4.4]);
      desmontar.pop()!();
    }
  });

  it('keeps the focus on the «Replace» box, and says every outcome over the list', async () => {
    const b = await mount(await hotel());
    await pick(AC);
    box().focus();
    await tick();
    expect(document.activeElement).toBe(box());
    expect(text()).toContain(K.seDescartan(3, 0));
    b.busy = true;
    await press(K.aplicar);
    seen(K.ocupado);
    b.busy = false;
    await press(K.aplicar);
    seen(K.hecho(1, 2, T.catalogo.deshacer));
    expect(text()).not.toContain(K.seDescartan(3, 0));
    await pick('not a workbook', 'a.xlsx');
    seen(T.escenario.importarIlegible);
  });

  it('writes once on a double Apply, and not while a file is being saved', async () => {
    const b = await mount(await hotel());
    await pick(AC);
    b.busy = true;
    await press(K.aplicar);
    expect(text()).toContain(K.ocupado);
    b.busy = false;
    await act(async () => { const apply = button(K.aplicar); apply.click(); apply.click(); });
    expect(b.writes).toBe(1);
    expect(text()).toContain(K.hecho(1, 0, T.catalogo.deshacer));
  });

  it('closes when another document is opened, and never writes into it', async () => {
    const start = await hotel();
    const b = await mount(start);
    await pick(AC);
    expect(attemptImport(start, 2, { opened: 1, plan: (await planOf(start)) })).toEqual({ state: 'gone', project: true });
    b.opened = 2;
    await b.change({ ...start }, true);
    expect(b.closed).toHaveBeenCalledTimes(1);
  });

  it('shows the file chosen last, and nothing of a file when closed while reading it', async () => {
    const b = await mount(await hotel());
    await act(async () => { choose(csv(`${CHECK_IN_TIME},2026-12-01,1`), 'first.csv'); choose(csv(`${CHECK_IN_TIME},2026-12-02,2`), 'second.csv'); });
    await settle();
    expect(text()).toContain('second.csv');
    expect(text()).not.toContain('first.csv');
    await act(async () => { choose(AC, 'third.csv'); button(K.cancelar).click(); });
    await settle();
    expect(b.closed).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain('third.csv —');
  });

  it('keeps the import open when the file picker is cancelled, and closes on Escape', async () => {
    const b = await mount(await hotel());
    await act(async () => { dialog().querySelector('input[type="file"]')!.dispatchEvent(new Event('cancel', { bubbles: true })); });
    expect(b.closed).not.toHaveBeenCalled();
    await act(async () => { dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(b.closed).toHaveBeenCalledTimes(1);
  });

  it('gives the reader’s messages, says what is wrong with a sheet and reads UTF-8 with a BOM and «;»', async () => {
    await mount(await hotel());
    await pick('not a workbook', 'a.xlsx');
    expect(text()).toContain(T.escenario.importarIlegible);
    const big = new File(['x'], 'big.csv');
    Object.defineProperty(big, 'size', { value: 60 * 1024 * 1024 });
    await pick(big);
    expect(text()).toContain(T.escenario.importarDemasiadoGrande);
    await pick('', 'empty.csv');
    expect(text()).toContain(K.motivos.missingColumn('kpi'));
    expect(text()).toContain(K.nada.hoja);
    await pick('kpi|date|value\nx|2026-01-01|1\n', 'pipes.csv');
    expect(text()).toContain(K.motivos.missingColumn('value'));
    await pick('kpi,date,value\n', 'blank.csv');
    expect(text()).toContain(K.nada.sinFilas);
    await pick(`﻿kpi;date;value;origin\n${CHECK_IN_TIME};2027-01-05;3.5;Encuesta de recepción\n`);
    expect(text()).toContain(K.cuentas(1, 0, 0, 0));
    expect(text()).toContain('Encuesta de recepción');
    expect(text()).toContain(K.futuras(1));
    expect(lines('nuevas')[0]).toContain(K.futura);
  });

  it('draws long lists in batches, and every discarded value can be reached', async () => {
    const days = Array.from({ length: FILAS_POR_TANDA + 20 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10));
    const stored: MeasurementFile = { ...FILE, measurements: days.map((date) => ({ date, value: 1, unit: 'min', source: 'observed' })) };
    await mount(await hotel([stored]));
    await pick(csv(...days.map((d) => `${CHECK_IN_TIME},${d},2`)));
    await tick();
    expect(text()).toContain(K.seDescartan(days.length, 20));
    expect(lines('sustituidas')).toHaveLength(FILAS_POR_TANDA);
    await press(T.tableroKpi.mas(FILAS_POR_TANDA, days.length));
    expect(lines('sustituidas')).toHaveLength(days.length);
  });

  it('imports the KPI `constructor` on the element `__proto__` (#762), and two KPIs as one undo step', async () => {
    const start = await hotel([FILE]);
    const b = await mount(start);
    await pick(`kpi,process,element,date,value\n${GUEST_SATISFACTION},process-h1chk1n0a2b3,__proto__,2026-12-01,90\n${CHECK_IN_TIME},,,2026-12-01,3\n`);
    expect(text()).toContain('__proto__');
    await press(K.aplicar);
    expect(fileOf(b.document, GUEST_SATISFACTION)).toEqual([expect.objectContaining({ element: '__proto__', value: 90 })]);
    expect(values(b.document, '2026-12-01')).toEqual([3]);
    expect(b.undo!.measured).toHaveLength(2);
    expect(undoCatalogChange(b.document, b.undo!).measurements).toEqual(start.measurements);
  });
});

async function planOf(document: ProjectDocument) {
  return planMeasurementImport(document, readCatalogSheets('a.csv', new TextEncoder().encode(AC)));
}

it('every reason of the engine has its own words in English and Spanish', () => {
  const base = { kpi: CHECK_IN_TIME, row: 2 };
  const all: Record<MeasurementProblem['reason'], MeasurementProblem[]> = {
    'no-kpi': [{ ...base, reason: 'no-kpi' }],
    'read-only': [{ ...base, reason: 'read-only' }],
    simulated: [{ ...base, reason: 'simulated' }],
    'no-source': [{ ...base, reason: 'no-source' }],
    unreadable: [{ ...base, reason: 'unreadable', file: 'records/x.json' }],
    invalid: [
      { ...base, reason: 'invalid' }, { ...base, reason: 'invalid', field: 'unit' }, { ...base, reason: 'invalid', sameAs: 3 },
      { ...base, reason: 'invalid', sheet: 'none' }, { ...base, reason: 'invalid', sheet: 'missing', field: 'date' },
      { ...base, reason: 'invalid', sheet: 'repeated', field: 'date' }, { ...base, reason: 'invalid', alike: true },
    ],
    'cell-type': (['formula', 'shown', 'number', 'date'] as const).map((cause) => ({ ...base, reason: 'cell-type', field: 'value', cause })),
    'duplicate-row': [{ ...base, reason: 'duplicate-row', sameAs: 3 }],
    'no-process': [{ ...base, reason: 'no-process', process: 'p' }],
    'unit-mismatch': [{ ...base, reason: 'unit-mismatch', unit: 'h', expected: 'min' }],
    exists: [{ ...base, reason: 'exists', stored: [], given: { date: '2026-01-01', value: 1 } }],
    'not-found': [{ ...base, reason: 'not-found', key: { date: '2026-01-01' } }],
    limit: [{ ...base, reason: 'limit', scope: 'kpi', limit: 9 }, { ...base, reason: 'limit', scope: 'repository', limit: 9 }],
  };
  const problems = Object.values(all).flat();
  const [en, es] = [T, ES].map((S) => problems.map((p) => importReason(S, p)));
  for (const [i, words] of en!.entries()) {
    expect(words, JSON.stringify(problems[i])).toBeTruthy();
    expect(es![i], JSON.stringify(problems[i])).toBeTruthy();
    expect(es![i]).not.toBe(words);
  }
  expect(new Set(en).size).toBe(problems.length);
});
