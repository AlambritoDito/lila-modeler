// @vitest-environment jsdom
/**
 * The KPI board (#968) over the KPI Hotel. Rows and counts are checked against `kpiReadings`
 * computed here on its own. The shell's side (File menu, undo, autosave) is `App.test.tsx`.
 */
import { readFileSync } from 'node:fs';
import {
  kpiReadings, processesOf, usageOfReadable, withProcesses, type Measurement, type MeasurementFile, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_IN_COST_SIMULATED, CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, KPI_CATALOG, KPI_MISSING, kpiHotelRepository, kpiHotelSimulated, SAVED_AT,
} from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { CHECK_IN, TIME } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { attemptDeleteOrphan, type OrphanStatement } from './catalogDelete';
import { setLocale } from './i18n';
import { fechaLocal, KpiBoard, type KpiBoardProps } from './KpiBoard';
import { KpiStatusMark } from './KpiStatusMark';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
const GHOST: MeasurementFile = { formatVersion: 1, type: 'kpi-observation', id: KPI_MISSING, measurements: [
  { date: '2026-11-30', value: 1, source: 'manual' }, { date: '2026-12-01', value: 2, source: 'manual' },
] };
const measured = async (files: readonly MeasurementFile[] = [TIME_FILE], catalog = KPI_CATALOG): Promise<ProjectDocument> =>
  ({ ...(await kpiHotelRepository(catalog)), measurements: files });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.tablero-kpi')!;

async function montar(documento: ProjectDocument, props: Partial<KpiBoardProps> = {}) {
  const boton = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(boton, contenedor);
  boton.focus();
  const raiz = createRoot(contenedor);
  const estado = { documento, apertura: 1 };
  const ir = vi.fn<KpiBoardProps['onIr']>();
  const abrir = vi.fn<KpiBoardProps['onAbrirKpi']>();
  const borrar = vi.fn((visto: OrphanStatement) => attemptDeleteOrphan(estado.documento, estado.apertura, visto));
  let cambiar = (_documento: ProjectDocument): void => undefined;
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    const [revision, setRevision] = useState(0);
    cambiar = (nuevo) => { estado.documento = nuevo; setRevision((r) => r + 1); };
    if (!abierto) return null;
    return <KpiBoard leer={async () => ({ documento: estado.documento })} revision={revision} apertura={estado.apertura} mostrarIds={false}
      onIr={ir} onAbrirKpi={abrir} onBorrar={borrar} onCerrar={() => setAbierto(false)} {...props} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await listo();
  return { boton, ir, abrir, borrar, abrirOtro: async (d: ProjectDocument) => { estado.apertura++; await act(async () => { cambiar(d); }); await listo(); }, cambiar: async (d: ProjectDocument) => { await act(async () => { cambiar(d); }); await listo(); } };
}
/** Rows and warnings read: both are computed after the first paint. */
async function listo(): Promise<void> {
  // Each pass flushes what React held back: the reading is several effects in a row.
  for (let i = 0; i < 200; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    if (![K.pendiente, ES.tableroKpi.pendiente].some((t) => document.body.textContent!.includes(t))) break;
  }
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
}

const celdas = (tr: Element): string[] => [...tr.children].map((c) => c.textContent!);
const filas = (): string[][] => [...dialogo().querySelectorAll('tbody tr')].map(celdas);
const fila = (kpi: string, lugar?: string): string[] => filas().find((f) => f[0] === kpi && (lugar === undefined || f[1] === lugar))!;
const cuenta = (clave: string): string => dialogo().querySelector(`[data-cuenta="${clave}"]`)!.textContent!;
const boton = (texto: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto || b.getAttribute('aria-label') === texto)!;
async function pulsar(elemento: HTMLElement): Promise<void> { await act(async () => { elemento.click(); }); await listo(); }

describe('the rows', () => {
  it('are those of kpiReadings: value, target, status, source, origin, date and owner', async () => {
    const doc = await measured();
    await montar(doc);
    const { index } = await usageOfReadable(doc);
    const readings = await kpiReadings(doc, index, { today: '2026-12-22' });
    expect(filas()).toHaveLength(readings.length);
    expect(fila('Check-in time', K.completo)).toEqual(['Check-in time', K.completo, '4.6 min', '4 min', 'Near', 'ObservedFront desk log', '2026-11-30', 'Shift supervisor']);
    expect(filas().find((f) => f[1]!.includes('›'))!.slice(2, 5)).toEqual(['1.5 min', '4 min', 'Met']);
    expect(fila('Guest satisfaction').slice(1)).toEqual([K.completo, 'No measurement', '95 %', 'No value', '—', '—', '—']);
    expect(fila('Check-in time, simulated')[2]).toBe(K.motivos[readings.find((r) => r.kpi === CHECK_IN_TIME_SIMULATED)!.reason as keyof typeof K.motivos]);
    expect([cuenta('met'), cuenta('near'), cuenta('missed'), cuenta('old'), cuenta('none')])
      .toEqual(['Met: 1', 'Near: 1', 'Missed: 0', 'Old: 0', `No status: ${readings.length - 2}`]);
  });

  it('counts an old value as old only, with its date', async () => {
    vi.setSystemTime(new Date(2027, 1, 1, 12));
    await montar(await measured());
    expect(fila('Check-in time', K.completo)[4]).toBe('Near, old (2026-11-30)');
    expect([cuenta('met'), cuenta('near'), cuenta('old')]).toEqual(['Met: 0', 'Near: 0', 'Old: 2']);
  });

  it('marks simulated values, dates them here and marks them old when the model changed', async () => {
    const doc = await kpiHotelSimulated();
    const vista = await montar(doc);
    expect(fila('Check-in time, simulated').slice(2, 7)).toEqual(['5 min', '4 min', 'Near', 'Simulated', fechaLocal(SAVED_AT)]);
    expect(fila('Cost per check-in, simulated').slice(2, 5)).toEqual(['3 MXN', '50 MXN', 'Met']);
    const movido = processesOf(doc).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, revision: 2 } } : p));
    await vista.cambiar(withProcesses(doc, movido, { repository: true }));
    expect(fila('Check-in time, simulated')[4]).toBe('Near, old: the model changed since the run');
    expect(cuenta('old')).toBe('Old: 2');
    const sinFecha = processesOf(doc).map((p) => ({ ...p, runs: p.runs.map(({ savedAt: _s, ...run }) => run) }));
    await vista.cambiar(withProcesses(doc, sinFecha, { repository: true }));
    expect(fila('Check-in time, simulated')[6]).toBe('date not recorded');
  });

  it('says next to a simulated value that a saved run of its process could not be read', async () => {
    const doc = await kpiHotelSimulated();
    await montar({ ...doc, problems: [{ file: 'processes/check-in/runs/run-z.result.json', message: 'cut' }] });
    expect(fila('Check-in time, simulated')[2]).toBe(`5 min${K.corridaSinLeer}`);
    expect(fila('Guest satisfaction')[2]).toBe('No measurement');
  });

  it('names the processes that cannot be read, next to the readings', async () => {
    const doc = await measured();
    const roto = processesOf(doc).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<broken' } } : p));
    await montar(withProcesses(doc, roto, { repository: true }));
    expect(dialogo().textContent).toContain('1 process could not be read: Billing');
    expect(filas().length).toBeGreaterThan(0);
  });

  it('keeps hostile ids as rows, and says an element or process that is gone', async () => {
    const at = (element: string) => ({ process: CHECK_IN, element, date: '2026-11-30', value: 1, unit: 'min', source: 'manual' as const });
    await montar(await measured([{ ...TIME_FILE, measurements: [...TIME_FILE.measurements, at('__proto__'), at('toString'), { ...at('x'), process: 'process-goneaaaaaaa' }] }]));
    const lugares = filas().filter((f) => f[0] === 'Check-in time').map((f) => f[1]);
    expect(lugares).toContain(K.elementoAusente('Check-in › __proto__'));
    expect(lugares).toContain(K.elementoAusente('Check-in › toString'));
    expect(lugares).toContain(K.procesoAusente('process-goneaaaaaaa'));
    // `constructor` is the id of a KPI.
    expect(fila('Guest satisfaction')[2]).toBe('No measurement');
  });

  it('opens the element of a row after closing, and the KPI over the board (#969)', async () => {
    const vista = await montar(await measured());
    const tr = [...dialogo().querySelectorAll('tbody tr')].find((r) => r.children[1]!.textContent!.includes('›'))!;
    await act(async () => { tr.children[1]!.querySelector('button')!.click(); });
    expect(vista.ir).toHaveBeenCalledWith(expect.objectContaining({ slug: 'check-in', element: 'Task_Verify' }), false);
    expect(document.querySelector('dialog.tablero-kpi')).toBeNull();
    const otra = await montar(await measured());
    await act(async () => { boton('Guest satisfaction').click(); });
    expect(otra.abrir).toHaveBeenCalledWith('constructor', null);
    expect(dialogo().open).toBe(true);
    await act(async () => { [...dialogo().querySelectorAll('tbody tr')].find((r) => r.children[1]!.textContent!.includes('›'))!.querySelector<HTMLButtonElement>('th button')!.click(); });
    expect(otra.abrir).toHaveBeenLastCalledWith(CHECK_IN_TIME, { process: CHECK_IN, element: 'Task_Verify' });
  });

  it('opens a KPI on the series its row shows, also when the row of a process has no value (#969)', async () => {
    const hand = (date: string, value: number, element?: string) => ({ ...(element === undefined ? {} : { process: CHECK_IN, element }), date, value, unit: 'min', source: 'manual' as const });
    const verify = { process: CHECK_IN, element: 'Task_Verify' };
    const elegirProceso = async (): Promise<void> => {
      const select = dialogo().querySelector<HTMLSelectElement>('select')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, CHECK_IN);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await listo();
    };
    /** By row of Check-in time: what its Place says, and the series its name opens. */
    const abiertas = async (measurements: readonly Measurement[]) => {
      for (const d of desmontar.splice(0)) d();
      const vista = await montar(await measured([{ ...TIME_FILE, measurements }]));
      await elegirProceso();
      const salida: unknown[] = [];
      for (const tr of dialogo().querySelectorAll('tbody tr')) {
        const nombre = tr.querySelector<HTMLButtonElement>('th button')!;
        if (nombre.textContent !== 'Check-in time') continue;
        await act(async () => { nombre.click(); });
        salida.push([tr.children[2]!.textContent, vista.abrir.mock.lastCall![1]]);
      }
      return salida;
    };
    const proceso = { process: CHECK_IN };
    // The process falls back to the whole indicator, in conflict, valued or with no measurement at all.
    expect(await abiertas([hand('2026-12-05', 1), hand('2026-12-05', 2), hand('2026-11-30', 1.5, 'Task_Verify')]))
      .toEqual([[K.motivos.conflict, null], ['1.5 min', verify]]);
    expect(await abiertas([hand('2026-12-05', 1)])).toEqual([['1 min', null], ['1 min', null]]);
    // Its own series, in conflict; and one with only later values, which says nothing yet.
    expect(await abiertas([hand('2026-12-05', 1, 'Task_Verify'), hand('2026-12-05', 2, 'Task_Verify'), hand('2027-01-01', 3)]))
      .toEqual([[K.motivos['no-measurement'], proceso], [K.motivos.conflict, verify]]);
    // An element that is gone keeps its own series.
    expect(await abiertas([hand('2026-12-05', 1, 'Task_Gone'), hand('2026-12-05', 2, 'Task_Gone')]))
      .toContainEqual([K.motivos.conflict, { process: CHECK_IN, element: 'Task_Gone' }]);
  });

  it('filters by process with the readings of that process', async () => {
    const doc = await measured();
    await montar(doc);
    const select = dialogo().querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, CHECK_IN);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await listo();
    const { index } = await usageOfReadable(doc);
    expect(filas()).toHaveLength((await kpiReadings(doc, index, { today: '2026-12-22', process: CHECK_IN })).length);
    expect(fila('Guest satisfaction')).toBeUndefined();
  });

  it('closes on Esc and gives the focus back', async () => {
    const vista = await montar(await measured());
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.querySelector('dialog.tablero-kpi')).toBeNull();
    expect(document.activeElement).toBe(vista.boton);
  });
});

describe('measurements without a KPI', () => {
  const grupo = (): Element | null => dialogo().querySelector(`li[data-kpi="${KPI_MISSING}"]`);

  it('are listed with id and count, with their warning, and deleted after a confirmation', async () => {
    const vista = await montar(await measured([TIME_FILE, GHOST]));
    expect(grupo()!.textContent).toContain(`${KPI_MISSING} — 2 measurements`);
    expect(dialogo().textContent).toContain(`no KPI ${KPI_MISSING} in the catalog`);
    await pulsar(boton(K.borrarDe(KPI_MISSING)));
    expect(vista.borrar).not.toHaveBeenCalled();
    await pulsar(boton(K.borrarSi));
    expect(vista.borrar.mock.results[0]!.value).toMatchObject({ state: 'deleted', result: { change: { deleted: [`kpi/${KPI_MISSING}`] } } });
  });

  it('asks again when they changed behind the confirmation, and another project is not touched', async () => {
    const doc = await measured([TIME_FILE, GHOST]);
    const vista = await montar(doc);
    await pulsar(boton(K.borrarDe(KPI_MISSING)));
    await vista.cambiar({ ...doc, measurements: [TIME_FILE, { ...GHOST, measurements: GHOST.measurements.slice(1) }] });
    await pulsar(boton(K.borrarSi));
    expect(vista.borrar.mock.results[0]!.value).toMatchObject({ state: 'asked' });
    expect(dialogo().textContent).toContain(K.cambiado);
    expect(dialogo().textContent).toContain(K.confirmar(1, KPI_MISSING, T.catalogo.deshacer));
    // A copy: the same project id, the same measurements.
    await vista.abrirOtro({ ...doc, measurements: [TIME_FILE, { ...GHOST, measurements: GHOST.measurements.slice(1) }] });
    expect(boton(K.borrarSi)).toBeUndefined();
    expect(dialogo().textContent).toContain(K.yaNoEsta);
    expect(vista.borrar).toHaveBeenCalledOnce();
    // The guard of the write itself, whatever the board shows.
    expect(attemptDeleteOrphan(doc, 2, { opened: 1, kpi: KPI_MISSING, measurements: GHOST.measurements })).toEqual({ state: 'gone' });
  });

  it('says so when their KPI comes back behind the confirmation', async () => {
    const doc = await measured([TIME_FILE, GHOST]);
    const vista = await montar(doc);
    await pulsar(boton(K.borrarDe(KPI_MISSING)));
    await vista.cambiar({ ...doc, catalog: [...doc.catalog!, { type: 'kpi', id: KPI_MISSING, name: 'Back', revision: 1 }] });
    expect(dialogo().textContent).toContain(K.yaNoEsta);
    expect(fila('Back')).toBeDefined();
    expect(vista.borrar).not.toHaveBeenCalled();
  });
});

it('quotes the undo entry as the menus name it, in both languages', async () => {
  for (const [locale, catalog] of [['en', T], ['es', ES]] as const) {
    setLocale(locale);
    await montar(await measured([GHOST]));
    await pulsar(boton(catalog.tableroKpi.borrarDe(KPI_MISSING)));
    expect(dialogo().querySelector('.kpi-confirmar p:not([role])')!.textContent).toContain(`«${catalog.catalogo.deshacer}»`);
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
  }
});

it('does not say that no KPI applies to a process that could not be read', async () => {
  const doc = await measured();
  const billing = processesOf(doc).find((p) => p.slug === 'billing')!;
  await montar(withProcesses(doc, processesOf(doc).map((p) => (p === billing ? { ...p, model: { ...p.model, xml: '<broken' } } : p)), { repository: true }));
  const select = dialogo().querySelector<HTMLSelectElement>('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, billing.id);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await listo();
  expect(dialogo().textContent).toContain(K.procesoSinLeer);
  expect(dialogo().textContent).not.toContain(K.vacioProceso);
});

it('returns the focus to «Delete…» on Cancel, and drops the «nothing was deleted» notice on a later change', async () => {
  const doc = await measured([TIME_FILE, GHOST]);
  const vista = await montar(doc);
  await pulsar(boton(K.borrarDe(KPI_MISSING)));
  await pulsar(boton(T.app.cancelar));
  expect(document.activeElement).toBe(boton(K.borrarDe(KPI_MISSING)));
  await pulsar(boton(K.borrarDe(KPI_MISSING)));
  await vista.cambiar({ ...doc, measurements: [TIME_FILE] });
  expect(dialogo().textContent).toContain(K.yaNoEsta);
  await vista.cambiar(doc);
  expect(dialogo().textContent).not.toContain(K.yaNoEsta);
});

it('offers nothing to delete for an empty measurement file', async () => {
  await montar(await measured([TIME_FILE, { ...GHOST, measurements: [] }]));
  expect(dialogo().textContent).not.toContain(K.sinKpi);
});

// jsdom lays nothing out: what keeps words and dates whole is checked here, and was looked at in Chromium.
it('lets only an unbroken run longer than any word be cut, and keeps a date in one piece', async () => {
  vi.setSystemTime(new Date(2027, 1, 1, 12));
  const run = 'x'.repeat(31);
  const doc = await measured();
  await montar({ ...doc, catalog: doc.catalog!.map((o) => (o.id === CHECK_IN_TIME_SIMULATED ? { ...o, name: `Internacionalización de ${run}` }
    : o.id === CHECK_IN_TIME ? { ...o, name: 'Índice de electroencefalografistas' } : o)) });
  expect([...dialogo().querySelectorAll('.kpi-corrido')].map((s) => s.textContent)).toEqual([run]);
  expect(dialogo().querySelector('.kpi-corrido')!.closest('button')!.textContent).toBe(`Internacionalización de ${run}`);
  expect(dialogo().querySelector('.kpi-marca .kpi-fecha')!.textContent).toBe('2026-11-30');
  const css = readFileSync('apps/web/src/app.css', 'utf8');
  // `break-word`, unlike the register's `anywhere`, leaves each word its width as the column's minimum.
  expect(css).toContain('.registro-tabla.kpi-tabla th, .registro-tabla.kpi-tabla td, .kpi-tabla .catalogo-uso { overflow-wrap: break-word; }');
  // The run stays plain inline: the underline of a link does not reach into an inline-block.
  expect(css.match(/^.*\.kpi-corrido\b.*$/gm)).toEqual([
    '.kpi-tabla .kpi-corrido { overflow-wrap: anywhere; }',
    '.kpi-tabla td:has(.kpi-corrido) { min-width: 6rem; }',
  ]);
});

it('lists the warnings of measurements and metrics in the UI language', async () => {
  setLocale('es');
  const catalog = KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME_SIMULATED ? { ...o, unit: 'MXN' } : o));
  await montar(await measured([GHOST], catalog));
  expect(dialogo().textContent).toContain(`no hay ningún KPI ${KPI_MISSING} en el catálogo`);
  expect(dialogo().textContent).toContain(`kpi/${CHECK_IN_TIME_SIMULATED}: la unidad "MXN" no corresponde`);
  expect(dialogo().textContent).not.toContain(`kpi/${CHECK_IN_COST_SIMULATED}:`);
});

it('words every reason of RM-05 § 6.4 in English and Spanish', () => {
  const doc = readFileSync('docs/KPI_MEASUREMENTS.md', 'utf8');
  const tabla = doc.split('### 6.4')[1]!.split('## 7.')[0]!;
  const codes = [...tabla.matchAll(/^\| (`[^|]+) \|/gm)].flatMap((m) => [...m[1]!.matchAll(/`([\w-]+)`/g)].map((c) => c[1]!));
  expect(codes).toContain('no-tolerance');
  for (const catalog of [K, ES.tableroKpi]) expect(Object.keys(catalog.motivos).sort()).toEqual([...codes].sort());
});

it('gives each status a shape of its own and a word', async () => {
  const contenedor = document.createElement('div');
  const raiz = createRoot(contenedor);
  await act(async () => { raiz.render(<>{(['met', 'near', 'missed', null] as const).map((s) => <KpiStatusMark key={String(s)} status={s} />)}</>); });
  const marcas = [...contenedor.querySelectorAll('.kpi-marca')];
  expect(marcas.map((m) => m.textContent)).toEqual(['Met', 'Near', 'Missed', 'No status']);
  expect(new Set(marcas.map((m) => m.querySelector('svg')!.innerHTML)).size).toBe(4);
  act(() => { raiz.unmount(); });
});
