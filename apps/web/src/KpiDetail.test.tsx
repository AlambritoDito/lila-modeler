// @vitest-environment jsdom
/**
 * The KPI detail (#969) over the KPI Hotel. The line and the last value are checked against
 * `kpiSeries` and the rows of the fixture. Over the board and the catalog panel: `App.test.tsx`.
 */
import { readFileSync } from 'node:fs';
import { kpiSeries, processesOf, withProcesses, type Measurement, type MeasurementFile, type ProjectDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, KPI_CATALOG, kpiHotelRepository, kpiHotelSimulated } from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { CHECK_IN, TIME } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { setLocale } from './i18n';
import { KpiDetail, type KpiDetailProps } from './KpiDetail';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const D = T.detalleKpi;
const K = T.tableroKpi;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); vi.useRealTimers(); setLocale('en'); });

const TIME_FILE = JSON.parse(TIME) as MeasurementFile;
const con = (mas: readonly Measurement[], id = CHECK_IN_TIME): MeasurementFile =>
  ({ ...TIME_FILE, id, measurements: id === CHECK_IN_TIME ? [...TIME_FILE.measurements, ...mas] : mas });
const medido = async (files: readonly MeasurementFile[] = [TIME_FILE], catalog = KPI_CATALOG): Promise<ProjectDocument> =>
  ({ ...(await kpiHotelRepository(catalog)), measurements: files });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.detalle-kpi')!;
async function listo(vueltas = 200): Promise<void> {
  for (let i = 0; i < vueltas; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    if (![K.pendiente, ES.tableroKpi.pendiente].some((t) => document.body.textContent!.includes(t))) break;
  }
}

async function montar(documento: ProjectDocument, props: Partial<KpiDetailProps> = {}) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const estado = { documento, apertura: 1 };
  const cerrar = vi.fn();
  const dibujar = (revision: number): void => {
    raiz.render(<KpiDetail leer={async () => ({ documento: estado.documento })} revision={revision} apertura={estado.apertura} kpi={CHECK_IN_TIME}
      mostrarIds={false} onCerrar={cerrar} {...props} />);
  };
  let revision = 0;
  await act(async () => { dibujar(revision); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await listo();
  return { cerrar, abrirOtro: async (d: ProjectDocument) => { estado.apertura++; estado.documento = d; await act(async () => { dibujar(++revision); }); await listo(); }, cambiar: async (d: ProjectDocument, vueltas?: number) => { estado.documento = d; await act(async () => { dibujar(++revision); }); await listo(vueltas); } };
}

const celdas = (): string[][] => [...dialogo().querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent!));
const ultimo = (): string[] => [...dialogo().querySelectorAll('.kpi-ultimo dd')].map((c) => c.textContent!);
const linea = (): [string, number][] => [...dialogo().querySelectorAll<SVGCircleElement>('.kpi-punto')].map((c) => [c.dataset['fecha']!, Number(c.dataset['valor'])]);
const opciones = (): string[] => [...dialogo().querySelectorAll('option')].map((o) => o.textContent!);
async function elegir(texto: string): Promise<void> {
  const select = dialogo().querySelector('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, [...select.options].find((o) => o.textContent === texto)!.value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('a series', () => {
  it('shows its last value, the values newest first and the line of kpiSeries with the target', async () => {
    const doc = await medido();
    await montar(doc);
    expect(ultimo()).toEqual(['4.6 min', 'Near', '4 min', 'Observed', '2026-11-30', 'Front desk log']);
    expect(celdas()).toEqual([
      ['2026-11-30', '4.6 min', 'Observed', 'Front desk log', '—'],
      ['2026-10-31', '5.2 min', 'Observed', 'Front desk log', '—'],
    ]);
    const { points } = kpiSeries(doc, { kpi: CHECK_IN_TIME, today: '2026-12-22' });
    expect(linea()).toEqual(points.map((p) => [p.date, p.value]));
    expect(dialogo().querySelector('.kpi-meta')!.getAttribute('data-meta')).toBe('4');
    expect(dialogo().querySelector('desc')!.textContent).toContain('4.6 min, 2026-11-30');
    expect(dialogo().textContent).toContain(D.copias);
    // The keyboard scrolls the line and the table, which hold no control.
    expect(dialogo().querySelector<HTMLElement>('.registro-cuerpo')!.tabIndex).toBe(0);
  });

  it('of an element is one point and no line', async () => {
    await montar(await medido(), { lugar: { process: CHECK_IN, element: 'Task_Verify' } });
    expect(linea()).toEqual([['2026-11-30', 1.5]]);
    expect(dialogo().querySelector('polyline')).toBeNull();
    expect(ultimo().slice(0, 2)).toEqual(['1.5 min', 'Met']);
    await elegir(K.completo);
    expect(linea()).toHaveLength(2);
  });

  it('lists a conflict, another unit and a future date, marked, out of the line and counted', async () => {
    const hand = (date: string, value: number, unit = 'min'): Measurement => ({ date, value, unit, source: 'manual' });
    await montar(await medido([con([hand('2026-12-05', 3), hand('2026-12-05', 2), hand('2026-12-10', 7, 'mins'), hand('2027-01-15', 1)])]));
    expect(celdas().map((f) => [f[0], f[4]])).toEqual([
      ['2027-01-15', D.marcas.futuro], ['2026-12-10', D.marcas.otraUnidad], ['2026-12-05', D.marcas.conflicto], ['2026-12-05', D.marcas.conflicto],
      ['2026-11-30', '—'], ['2026-10-31', '—'],
    ]);
    expect(linea().map(([d]) => d)).toEqual(['2026-10-31', '2026-11-30']);
    expect([...dialogo().querySelectorAll('.kpi-fuera li')].map((li) => li.textContent)).toEqual([D.fueraConflictos(1), D.fueraUnidad(1), D.fueraFuturos(1)]);
  });

  it('marks as in another unit exactly what the engine leaves out, also with a blank unit on the KPI', async () => {
    for (const unit of ['', '   ']) {
      for (const d of desmontar.splice(0)) d();
      const catalog = KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, unit } : o));
      await montar(await medido([{ ...TIME_FILE, measurements: [
        { date: '2026-11-01', value: 1, source: 'manual' }, { date: '2026-11-02', value: 2, unit: 'min', source: 'manual' },
      ] }], catalog));
      expect(celdas().map((f) => [f[0], f[4]])).toEqual([['2026-11-02', D.marcas.otraUnidad], ['2026-11-01', '—']]);
      expect(linea()).toEqual([['2026-11-01', 1]]);
      expect([...dialogo().querySelectorAll('.kpi-fuera li')].map((li) => li.textContent)).toEqual([D.fueraUnidad(1)]);
      expect(dialogo().querySelector('.kpi-ultimo')!.textContent).toContain('4');
      expect(ultimo()[2]).toBe('4');
      expect(dialogo().querySelector('.kpi-meta text')!.textContent).toBe(D.meta('4'));
    }
  });

  it('lists identical entries of a date once, as they count once', async () => {
    await montar(await medido([con([TIME_FILE.measurements[0]!])]));
    expect(celdas().map((f) => f[0])).toEqual(['2026-11-30', '2026-10-31']);
    expect(linea()).toHaveLength(2);
  });

  it('gives no status when the newest date is a conflict', async () => {
    await montar(await medido([con([{ date: '2026-11-30', value: 9, unit: 'min', source: 'manual' }])]));
    expect(ultimo().slice(0, 2)).toEqual([K.motivos.conflict, 'No value']);
  });

  it('draws the newest 500 of 501, says one is older, and batches the table', async () => {
    const muchos = Array.from({ length: 501 }, (_, i): Measurement => ({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), value: i, unit: 'min', source: 'manual' }));
    await montar(await medido([{ ...TIME_FILE, measurements: muchos }]));
    expect(linea()).toHaveLength(500);
    expect(dialogo().textContent).toContain(D.anteriores(1));
    expect(celdas()).toHaveLength(200);
    expect(celdas()[0]![1]).toBe('500 min');
    await act(async () => { dialogo().querySelector<HTMLButtonElement>('.ficha-mas')!.click(); });
    expect(celdas()).toHaveLength(400);
  });

  it('keeps the values of a deleted element, shown by its id and marked', async () => {
    const doc = await medido();
    const sin = processesOf(doc).map((p) => (p.slug === 'check-in'
      ? { ...p, model: { ...p.model, xml: p.model.xml.replace(/<(bpmn:)?userTask id="Task_Verify"[\s\S]*?<\/(bpmn:)?userTask>|<(bpmn:)?task id="Task_Verify"[\s\S]*?<\/(bpmn:)?task>/, '') } }
      : p));
    expect(sin.find((p) => p.slug === 'check-in')!.model.xml).not.toContain('id="Task_Verify"');
    await montar(withProcesses(doc, sin, { repository: true }), { lugar: { process: CHECK_IN, element: 'Task_Verify' } });
    expect(opciones()).toContain(K.elementoAusente('Check-in › Task_Verify'));
    expect(dialogo().querySelector('.kpi-sin-resolver .no-resuelto')!.textContent).toBe(D.sinResolver);
    expect(celdas().map((f) => f[1])).toEqual(['1.5 min']);
  });

  it('opens the KPI `constructor` and a place `__proto__`', async () => {
    const at: Measurement = { process: CHECK_IN, element: '__proto__', date: '2026-11-30', value: 88, unit: '%', source: 'manual' };
    await montar(await medido([con([at], 'constructor')]), { kpi: 'constructor', lugar: { process: CHECK_IN, element: '__proto__' } });
    expect(dialogo().querySelector('h2')!.textContent).toBe('Guest satisfaction');
    expect(opciones()).toContain(K.elementoAusente('Check-in › __proto__'));
    expect(celdas()[0]![1]).toBe('88 %');
  });
});

describe('a simulated KPI', () => {
  it('lists earlier measurements as past values, with no line', async () => {
    const doc = await kpiHotelSimulated();
    await montar({ ...doc, measurements: [con([{ date: '2026-01-31', value: 9, unit: 'min', source: 'manual' }], CHECK_IN_TIME_SIMULATED)] },
      { kpi: CHECK_IN_TIME_SIMULATED });
    expect(dialogo().querySelector('svg.kpi-linea, .kpi-linea svg')).toBeNull();
    expect(dialogo().textContent).toContain(D.simuladoSinLinea);
    expect(ultimo()[3]).toBe('Simulated');
    await elegir(K.completo);
    expect(dialogo().querySelector('caption')!.textContent).toBe(D.pasados);
    expect(celdas()).toEqual([['2026-01-31', '9 min', 'Manual', '—', D.marcas.pasado]]);
    expect(dialogo().querySelector('.kpi-linea')).toBeNull();
  });
});

describe('while it is open', () => {
  it('reads again, and says when the KPI is gone or another project is open', async () => {
    const doc = await medido();
    const vista = await montar(doc);
    await vista.cambiar(await medido([con([{ date: '2026-12-15', value: 3.9, unit: 'min', source: 'manual' }])]));
    expect(ultimo().slice(0, 2)).toEqual(['3.9 min', 'Met']);
    await vista.cambiar({ ...doc, catalog: doc.catalog!.filter((o) => o.id !== CHECK_IN_TIME) });
    expect(dialogo().querySelector('.registro-cuerpo')!.textContent).toBe(D.yaNoEsta);
    await vista.abrirOtro(doc); // A copy: the same project id.
    expect(dialogo().querySelector('.registro-cuerpo')!.textContent).toBe(D.otroProyecto);
    expect(celdas()).toEqual([]);
  });

  it('shows nothing of the old revision until the new one is read', async () => {
    const doc = await medido();
    let pedido = 0;
    const leer = (): Promise<{ documento: ProjectDocument }> => (++pedido === 1 ? Promise.resolve({ documento: doc }) : new Promise(() => undefined));
    const vista = await montar(doc, { leer });
    expect(celdas()).toHaveLength(2);
    await vista.cambiar(doc, 3);
    expect(celdas()).toEqual([]);
    expect(dialogo().querySelector('.kpi-linea')).toBeNull();
    expect(dialogo().querySelector('.registro-cuerpo')!.textContent).toBe(K.pendiente);
  });

  it('closes the dialog it was opened over and shows it again on closing', async () => {
    const debajo = document.createElement('dialog');
    document.body.append(debajo);
    debajo.showModal();
    await montar(await medido());
    expect(debajo.open).toBe(false);
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === K.cerrar)!.click(); });
    expect(debajo.open).toBe(true);
  });

  it('says that the measurement file cannot be read, with no table or line', async () => {
    const doc = await medido([]);
    await montar({ ...doc, problems: [{ file: `records/kpi-observation/${CHECK_IN_TIME}.json`, message: 'cut' }] });
    expect(dialogo().querySelector('.catalogo-error')!.textContent).toBe(K.motivos.unreadable);
    expect(dialogo().querySelector('table, svg.kpi-linea, .kpi-linea')).toBeNull();
  });

  it('closes on Esc', async () => {
    const vista = await montar(await medido());
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(vista.cerrar).toHaveBeenCalledOnce();
  });

  it('keeps a value and its unit together, and the line reads in the theme ink', () => {
    const css = readFileSync(`${import.meta.dirname}/app.css`, 'utf8');
    expect(css).toContain('.kpi-junto { white-space: nowrap; }');
    expect(css).toContain('.kpi-linea .kpi-trazo { fill: none; stroke: var(--fg-primary);');
    expect(css).toMatch(/\.kpi-linea \.kpi-meta line \{[^}]*stroke-dasharray/);
  });
});
