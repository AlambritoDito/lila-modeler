// @vitest-environment jsdom
/**
 * KPIs on the process card and beside each picked KPI in Properties (#972), over the KPI Hotel with
 * the measurements of #959 and the device date 2026-12-22. The canvas side (live reading, the detail
 * over the card) is `App.test.tsx`.
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import { annotateElement } from '@lila-modeler/engine/bpmn';
import {
  processCard, processCardWorkbook, processesOf, withProcesses,
  type KpiPlace, type MeasurementFile, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import {
  CHECK_IN_TIME, KPI_MISSING,
  kpiHotelRepository, kpiHotelSimulated,
} from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { CHECK_IN, TIME } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { setLocale } from './i18n';
import type { FuenteKpi } from './KpiList';
import type { Modelador } from './Modeler';
import { ProcessCard } from './ProcessCard';
import { PanelPropiedades, type ElementoLienzo, type ElementoModdle } from './PropertiesPanel';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = T.tableroKpi;
const desmontar: Array<() => void> = [];
const TIME_FILE = JSON.parse(TIME) as MeasurementFile;
const SLUG = 'check-in';
let medido: ProjectDocument;
beforeAll(async () => { medido = { ...(await kpiHotelRepository()), measurements: [TIME_FILE] }; });
beforeEach(() => {
  setLocale('en');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); vi.useRealTimers(); setLocale('en'); });

const esperar = async (cumple: () => void): Promise<void> => {
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); cumple(); }, { timeout: 5000 });
};
const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.ficha')!;
const seccion = (): HTMLElement => dialogo().querySelector<HTMLElement>('[data-seccion="kpis"]')!;
const filas = (): HTMLElement[] => [...seccion().querySelectorAll<HTMLElement>('.ficha-filas > li')];
/** The text of each row, block by block, so that neighbours do not run together. */
const dicho = (li: HTMLElement): string => {
  const nodos = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  const partes: string[] = [];
  while (nodos.nextNode() !== null) partes.push(nodos.currentNode.textContent!);
  return partes.join('|').replace(/\|+/g, '|');
};

async function montar(documento: ProjectDocument, slug = SLUG) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const onKpi = vi.fn<(kpi: string, lugar: KpiPlace | null) => void>();
  const exportar = vi.fn<(datos: Uint8Array, proceso: string) => void>();
  const ir = vi.fn();
  const estado = { documento, apertura: 1 };
  const dibujar = (revision: number): void => {
    raiz.render(<ProcessCard leer={async () => ({ documento: estado.documento, enLienzo: slug })} revision={revision} apertura={estado.apertura}
      mostrarIds={false} onExportar={exportar} onIr={ir} onFicha={vi.fn()} onKpi={onKpi} onCerrar={vi.fn()} />);
  };
  let revision = 0;
  await act(async () => { dibujar(revision); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await esperar(() => { expect(seccion()).not.toBeNull(); });
  return { onKpi, exportar, ir, cambiar: async (d: ProjectDocument) => { estado.documento = d; await act(async () => { dibujar(++revision); }); } };
}

const conXml = async (documento: ProjectDocument, cambio: (xml: string) => Promise<string> | string): Promise<ProjectDocument> => {
  const processes = processesOf(documento);
  const i = processes.findIndex((p) => p.slug === SLUG);
  const xml = await cambio(processes[i]!.model.xml);
  return withProcesses(documento, processes.map((p, j) => (j === i ? { ...p, model: { ...p.model, xml } } : p)), { repository: true });
};

describe('the KPIs of the process card (#972)', () => {
  it('has a row per linked place, with value, status, target, source, date, origin and «whole indicator»', async () => {
    await montar(medido);
    expect(filas().map(dicho)).toEqual([
      expect.stringMatching(/^Check-in time\|The process\|4\.6\| \|min\|Near\|Observed\| · \|2026-11-30\| · \|Front desk log\|Whole indicator\|Target\|: \|4\| \|min$/),
      expect.stringMatching(/^Check-in time\|Verify booking\|1\.5\| \|min\|Met\|Manual\| · \|2026-11-30\|Target/),
      expect.stringContaining('Check-in time, simulated|The process|No value|'),
      expect.stringContaining('Cost per check-in, simulated|The process|No value|'),
    ]);
    // Without scenarios: the two reasons of § 5.2, in words.
    expect(dicho(filas()[2]!)).toContain(K.motivos['no-scenario']);
    expect(dicho(filas()[3]!)).toContain(K.motivos['scenario-not-chosen']);
  });

  it('reads stored runs for simulated KPIs, and an undated one says so', async () => {
    const simulado = { ...(await kpiHotelSimulated()), measurements: [TIME_FILE] };
    await montar(simulado);
    expect(dicho(filas()[2]!)).toMatch(/\|5\| \|min\|Near\|Simulated\| · \|2026-12-01/);
    expect(dicho(filas()[3]!)).toMatch(/\|3\| \|MXN\|Met\|Simulated/);
    for (const d of desmontar.splice(0)) d();
    const sinFecha = withProcesses(simulado, processesOf(simulado).map((p) => ({ ...p, runs: p.runs.map(({ savedAt: _, ...r }) => r) })), { repository: true });
    await montar(sinFecha);
    expect(dicho(filas()[2]!)).toContain(`Simulated| · |${K.sinFecha}`);
  });

  it('after the Task_Verify series goes, Verify booking shows the whole indicator', async () => {
    await montar({ ...medido, measurements: [{ ...TIME_FILE, measurements: TIME_FILE.measurements.filter((m) => m.element === undefined) }] });
    expect(dicho(filas()[1]!)).toMatch(/Verify booking\|4\.6\| \|min\|Near\|.*\|Whole indicator\|/);
  });

  it('a row opens the KPI on the series it shows', async () => {
    const { onKpi } = await montar(medido);
    for (const li of filas().slice(0, 2)) await act(async () => { li.querySelector<HTMLButtonElement>('.kpi-fila-nombre > button')!.click(); });
    expect(onKpi.mock.calls).toEqual([[CHECK_IN_TIME, null], [CHECK_IN_TIME, { process: CHECK_IN, element: 'Task_Verify' }]]);
  });

  it('follows a change of the values', async () => {
    const { cambiar } = await montar(medido);
    await cambiar({ ...medido, measurements: [{ ...TIME_FILE, measurements: [...TIME_FILE.measurements, { date: '2026-12-20', value: 3.5, unit: 'min', source: 'manual' as const }] }] });
    await esperar(() => { expect(dicho(filas()[0]!)).toContain('|3.5| |min|Met|'); });
  });

  it('a process without KPI says «None», and the XLSX is the engine’s card, byte for byte', async () => {
    const otro = processesOf(medido).find((p) => p.slug !== SLUG)!;
    await montar(medido, otro.slug);
    expect(seccion().querySelector('p')!.textContent).toBe(T.fichaProceso.ninguno);
    expect(seccion().textContent).not.toMatch(/\d/);
    for (const d of desmontar.splice(0)) d();
    const { exportar } = await montar(medido);
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === T.fichaProceso.exportarXlsx)!.click(); });
    expect(Buffer.from(exportar.mock.calls[0]![0]).equals(Buffer.from(processCardWorkbook(await processCard(medido, CHECK_IN), 'en').bytes))).toBe(true);
  });

  it('a pick not filled in yet is not a KPI: the section still says «None»', async () => {
    const processes = processesOf(medido);
    const otro = processes.find((p) => p.slug !== SLUG)!;
    const xml = otro.model.xml.replace('<bpmn:extensionElements>', '$&<lila:kpiRef ref="" />');
    expect(xml).not.toBe(otro.model.xml);
    await montar(withProcesses(medido, processes.map((p) => (p === otro ? { ...p, model: { ...p.model, xml } } : p)), { repository: true }), otro.slug);
    await esperar(() => { expect(seccion().querySelector('p')?.textContent).toBe(T.fichaProceso.ninguno); });
    expect(filas()).toEqual([]);
  });

  it('a linked id without KPI object is «not in catalog», without status; hostile ids do not blank the card', async () => {
    const d = await conXml(medido, async (xml) => {
      const x = await annotateElement(xml, 'Task_Greet', { refs: { kpiRef: ['constructor', KPI_MISSING, '__proto__'] } });
      return x.replaceAll('Task_Verify', 'hasOwnProperty').replaceAll('Task_Greet', 'toString');
    });
    await montar({ ...d, measurements: [] });
    const faltantes = filas().filter((li) => li.textContent!.includes(T.fichaProceso.noEnCatalogo));
    expect(faltantes.map((li) => li.querySelector('.ficha-objeto > :first-child')!.textContent)).toEqual([KPI_MISSING, '__proto__']);
    for (const li of faltantes) expect(li.querySelector('.kpi-marca')).toBeNull();
    expect(seccion().textContent).toContain('Guest satisfaction');
    expect(seccion().textContent).toContain('Greet');
  });

  it('an element with the reserved id `__proto__` makes the process unreadable, not the card blank', async () => {
    await montar(await conXml(medido, (xml) => xml.replaceAll('Task_Verify', '__proto__')));
    expect(seccion().textContent).toContain(K.procesoSinLeer);
  });

  it('a process that cannot be read says so instead of an empty list', async () => {
    await montar(await conXml(medido, () => '<bpmn:definitions'));
    expect(seccion().textContent).toContain(K.procesoSinLeer);
    expect(seccion().textContent).not.toContain(T.fichaProceso.ninguno);
    // Its measured series are still known.
    expect(seccion().textContent).toContain('1.5');
  });

  it('a version 2 project shows its typed KPI ids without «not in catalog», as its other references (RM-01 § 3.4)', async () => {
    const { formatVersion: _, catalog: __, ...v2 } = medido;
    await montar({ ...v2, measurements: [] });
    expect(seccion().textContent).toContain(CHECK_IN_TIME);
    expect(seccion().textContent).not.toContain(T.fichaProceso.noEnCatalogo);
  });

  it('a deleted element with values says it is not in the diagram, without a link', async () => {
    await montar({ ...medido, measurements: [{ ...TIME_FILE, measurements: [{ process: CHECK_IN, element: 'Gone_1', date: '2026-12-01', value: 2, unit: 'min', source: 'manual' as const }] }] });
    const gone = filas().find((li) => li.textContent!.includes('Gone_1'))!;
    expect(gone.querySelector('.no-resuelto')!.textContent).toBe(K.elementoAusente('Gone_1'));
    expect(gone.querySelectorAll('button')).toHaveLength(1);
  });

  it('is worded in Spanish', async () => {
    setLocale('es');
    await montar(medido);
    expect(seccion().querySelector('h3')!.textContent).toContain(ES.fichaProceso.secciones.kpis);
    expect(dicho(filas()[0]!)).toContain(`Cerca|${ES.tableroKpi.fuentes.observed}`);
  });
});

/* ── Properties ── */

async function panel(documento: ProjectDocument) {
  const proceso = processesOf(documento).find((p) => p.slug === SLUG)!;
  const { rootElement } = await BpmnModdle({ lila }).fromXML(proceso.model.xml);
  const figuras = new Map<string, ElementoLienzo>();
  const anadir = (el: ModdleElement): void => {
    figuras.set(el.id as string, { id: el.id as string, type: el.$type, businessObject: el as unknown as ElementoModdle });
    for (const hijo of (el.flowElements ?? []) as ModdleElement[]) anadir(hijo);
  };
  for (const el of rootElement.rootElements ?? []) if (el.$type === 'bpmn:Process') anadir(el);
  let elegido = [...figuras.values()][0]!;
  const oyentes = new Set<() => void>();
  const modelador = {
    servicios: { selection: { get: () => [elegido] }, rootElement: () => [...figuras.values()][0], elementRegistry: { filter: () => [] } },
    suscribir: (_: string[], f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; },
  } as unknown as Modelador;
  const catalogo = { conCatalogo: true, objetos: documento.catalog ?? [] } as unknown as CatalogoPanel;
  const leer = vi.fn(async () => withProcesses(estado.documento, [processesOf(estado.documento).find((p) => p.slug === SLUG)!], { repository: true }));
  const onAbrir = vi.fn<FuenteKpi['onAbrir']>();
  const estado = { documento };
  let fijar!: (f: FuenteKpi) => void;
  function Arnes(): React.JSX.Element {
    const [fuente, setFuente] = useState<FuenteKpi>({ leer, onAbrir, revision: {}, clave: '1' });
    fijar = setFuente;
    return <PanelPropiedades modelador={modelador} pestana="documentacion" catalogo={catalogo} kpis={fuente} />;
  }
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return {
    contenedor, leer, onAbrir,
    lineas: () => [...contenedor.querySelectorAll<HTMLElement>('.kpi-de-fila')],
    async elegir(id: string) { elegido = figuras.get(id)!; await act(async () => { for (const f of oyentes) f(); }); },
    async cambiar(d: ProjectDocument, clave = '1') { estado.documento = d; await act(async () => { fijar({ leer, onAbrir, revision: {}, clave }); }); },
  };
}

describe('the KPIs of the Properties panel (#972)', () => {
  it('says beside each picked KPI what it is worth, reading once for every selection', async () => {
    const p = await panel(medido);
    await esperar(() => { expect(p.lineas()[0]!.textContent).toContain('4.6'); });
    expect(dicho(p.lineas()[0]!)).toBe(`4.6| |min|Near|Observed| · |2026-11-30| · |Front desk log|Whole indicator|${T.detalleKpi.abrir}`);
    await p.elegir('Task_Verify');
    expect(dicho(p.lineas()[0]!)).toBe(`1.5| |min|Met|Manual| · |2026-11-30|${T.detalleKpi.abrir}`);
    await p.elegir('Process_CheckIn');
    await p.elegir('Task_Verify');
    expect(p.leer).toHaveBeenCalledTimes(1);
    await act(async () => { p.lineas()[0]!.querySelector('button')!.click(); });
    expect(p.onAbrir).toHaveBeenCalledWith(CHECK_IN_TIME, { process: CHECK_IN, element: 'Task_Verify' });
  });

  it('keeps the line while reading again, and drops it when another document is opened', async () => {
    const p = await panel(medido);
    await p.elegir('Task_Verify');
    await esperar(() => { expect(p.lineas()[0]!.textContent).toContain('1.5'); });
    const boton = p.lineas()[0]!.querySelector('button')!;
    boton.focus();
    const otro = { ...medido, measurements: [{ ...TIME_FILE, measurements: [{ process: CHECK_IN, element: 'Task_Verify', date: '2026-12-20', value: 9, unit: 'min', source: 'manual' as const }] }] };
    await p.cambiar(otro);
    expect(p.lineas()[0]!.textContent).toContain('1.5');
    await esperar(() => { expect(p.lineas()[0]!.textContent).toContain('9'); });
    expect(p.lineas()[0]!.querySelector('button')).toBe(boton);
    expect(document.activeElement).toBe(boton);
    await p.cambiar(medido, '2');
    expect(p.lineas()[0]!.textContent).toBe(`${K.pendiente}${T.detalleKpi.abrir}`);
    await esperar(() => { expect(p.lineas()[0]!.textContent).toContain('1.5'); });
  });

  it('says that a process that cannot be read was not read, instead of reading for ever', async () => {
    const p = await panel(medido);
    await p.elegir('Task_Verify');
    await p.cambiar(await conXml({ ...medido, measurements: [] }, () => '<bpmn:definitions'));
    await esperar(() => { expect(p.lineas()[0]!.textContent).toContain(K.procesoSinLeer); });
  });

  it('a linked id without KPI object has no line; the KPI `constructor` has its own', async () => {
    const d = await conXml(medido, (xml) => annotateElement(xml, 'Task_Greet', { refs: { kpiRef: [KPI_MISSING, '__proto__', 'constructor'] } }));
    const p = await panel(d);
    await p.elegir('Task_Greet');
    expect(p.contenedor.querySelectorAll('.fila').length).toBeGreaterThanOrEqual(2);
    await esperar(() => { expect(p.lineas().map((l) => l.textContent!.includes(K.motivos['no-measurement']))).toEqual([true]); });
  });
});
