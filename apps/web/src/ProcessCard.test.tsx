// @vitest-environment jsdom
/**
 * The process card (#928): `ProcessCard` over the synthetic Insights Hotel
 * (`packages/engine/test/project/fixtures/insights-hotel.ts`, `docs/EXAMPLES_POLICY.md`). What is
 * drawn is checked against the engine's `processCard` computed here. The shell's side (File menu,
 * ⌘K, the live canvas, navigation) is `App.test.tsx`.
 */
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { simulate } from '@lila-modeler/engine';
import {
  defaultScenario, processCard, processCardWorkbook, processesOf, storedRun, withProcesses,
  type ProcessCard as Ficha, type ProcessDocument, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { parseScenario, type ResolvedScenario } from '@lila-modeler/engine/schema';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { insightsHotelRepository, SYSTEM_MISSING } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { qualityHotel, withoutQuality } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { hotelPoolsRepository } from '../../../packages/engine/test/project/fixtures/hotel-pools.js';
import { memoryQualityHost } from './calidad/fixture';
import { formatDisplay, formatDisplayDurationWithUnit } from './formatDisplay';
import { BOOKING, HOTEL_STAY, productsHotel, RELATED_BOOKING, withMakesAndUses } from '../../../packages/engine/test/project/fixtures/products-hotel.js';
import { readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { setLocale } from './i18n';
import { ProcessCard, type DestinoFicha } from './ProcessCard';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const F = T.fichaProceso;
const desmontar: Array<() => void> = [];
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await insightsHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.ficha')!;
const leido = (): Promise<void> => vi.waitFor(() => {
  expect(dialogo().querySelector('.ficha-cuerpo [data-seccion="lastRun"], .ficha-cuerpo [role="alert"]')).not.toBeNull();
});

async function montar(documento: ProjectDocument, enLienzo = 'check-in') {
  const boton = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(boton, contenedor);
  boton.focus();
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(datos: Uint8Array, proceso: string) => void>();
  const ir = vi.fn<(destino: DestinoFicha) => void>();
  const ficha = vi.fn<(objeto: { type: string; id: string }) => void>();
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <ProcessCard leer={async () => ({ documento, enLienzo })} mostrarIds={false} onExportar={exportar} onIr={ir} onFicha={ficha} onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await leido();
  return { boton, exportar, ir, ficha };
}

async function elegir(slug: string): Promise<void> {
  const select = dialogo().querySelector('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, slug);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await leido();
}
const seccion = (nombre: string): HTMLElement => dialogo().querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
const filas = (nombre: string): HTMLElement[] => [...seccion(nombre).querySelectorAll<HTMLElement>('.ficha-filas > li')];
const texto = (e: Element | null): string => e?.textContent ?? '';
const boton = (rotulo: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === rotulo)!;
const fichaDe = (documento: ProjectDocument, slug: string): Promise<Ficha> =>
  processCard(documento, processesOf(documento).find((p) => p.slug === slug)!.id ?? slug);
const conProceso = (documento: ProjectDocument, slug: string, sobre: (p: ProcessDocument) => Partial<ProcessDocument>): ProjectDocument =>
  withProcesses(documento, processesOf(documento).map((p) => (p.slug === slug ? { ...p, ...sobre(p) } : p)), { repository: true });
const conXml = (documento: ProjectDocument, slug: string, cambio: (xml: string) => string): ProjectDocument =>
  conProceso(documento, slug, (p) => ({ model: { ...p.model, xml: cambio(p.model.xml) } }));

const LISTAS = ['roles', 'systems', 'documents', 'inputs', 'outputs', 'risks', 'controls'] as const;

/** What the dialog shows against what the engine says. */
function comparar(card: Ficha): void {
  for (const lista of LISTAS) {
    const esperadas = card[lista]!;
    if (esperadas.length === 0) expect(texto(seccion(lista).querySelector('p')), lista).toBe(F.ninguno);
    expect(filas(lista).map((li) => ({
      objeto: texto(li.querySelector('.ficha-objeto > button, .ficha-objeto > span:not(.ficha-marca)')),
      marcado: li.querySelector('.ficha-marca') !== null,
      usos: [...li.querySelectorAll('.ficha-usos li')].map((u) => [texto(u.querySelector('button')), texto(u.querySelector('.ficha-raci'))]),
    })), lista).toEqual(esperadas.map((e) => ({
      objeto: e.name ?? e.id,
      marcado: card.checked && !e.resolved,
      usos: e.uses.map((u) => [u.processLevel ? T.registroRiesgos.elProceso : u.elementName || u.element, u.raci?.join(', ') ?? '']),
    })));
  }
  expect(filas('calls').map((li) => [texto(li.querySelector('.ficha-objeto')), texto(li.querySelector('.ficha-llamada button'))]))
    .toEqual(card.calls.map((c) => [c.elementName, c.target?.name ?? c.calledElement]));
  expect(filas('calledBy').map((li) => [texto(li.querySelector('.ficha-objeto')), texto(li.querySelector('button'))]))
    .toEqual(card.calledBy.map((c) => [c.processName, c.elementName]));
}

describe('content', () => {
  it('shows the canvas process first, and every process as processCard computes it', async () => {
    await montar(hotel);
    expect(dialogo().querySelector('select')!.value).toBe('check-in');
    expect(document.activeElement).toBe(dialogo().querySelector('select'));
    for (const slug of ['check-in', 'billing', 'check-out', 'archive']) {
      await elegir(slug);
      comparar(await fichaDe(hotel, slug));
      expect(texto(seccion('lastRun').querySelector('p'))).toBe(F.sinSimular);
      expect(seccion('lastRun').querySelector('dl')).toBeNull();
    }
    await elegir('check-in');
    expect(filas('roles').map((li) => texto(li.querySelector('.ficha-objeto')))).toEqual(['Auditor', 'Billing clerk', 'Receptionist', 'Shift supervisor']);
    expect(texto(seccion('documents').querySelector('p'))).toBe(F.ninguno);
  });

  it('a project without a catalog shows the typed ids unmarked, and they lead to their use', async () => {
    const { formatVersion: _v, catalog: _c, ...sinCatalogo } = hotel;
    const { ir } = await montar(sinCatalogo as ProjectDocument);
    expect(dialogo().querySelectorAll('.ficha-marca')).toHaveLength(0);
    await act(async () => boton(SYSTEM_MISSING, seccion('systems')).click());
    expect(ir).toHaveBeenCalledWith({ tipo: 'elemento', slug: 'check-in', element: 'Task_Payment', nombre: 'Take payment', delProceso: false });
  });

  it('a repeated id: the message, not a blank dialog, and the calls still listed', async () => {
    const roto = conXml(hotel, 'archive', (xml) => xml.replace('id="End_1"', 'id="Start_1"'));
    await montar(roto, 'archive');
    const card = await fichaDe(roto, 'archive');
    expect(card.unreadable).toBeDefined();
    expect(texto(dialogo().querySelector('.ficha-cuerpo > [role="status"]'))).toContain(F.ilegible(''));
    expect(seccion('roles')).toBeNull();
    expect(filas('calledBy')).toHaveLength(card.calledBy.length);
  });

  it.each(['__proto__', 'toString', 'constructor'])('an element with the id %s gives rows or the unreadable message, never a missing row', async (id) => {
    const raro = conXml(hotel, 'archive', (xml) => xml.replaceAll('Task_File', id));
    await montar(raro, 'archive');
    const card = await fichaDe(raro, 'archive');
    if (card.unreadable === undefined) {
      comparar(card);
      expect(filas('roles')).toHaveLength(1);
      expect(filas('risks')).toHaveLength(1);
    } else {
      expect(texto(dialogo().querySelector('.ficha-cuerpo > [role="status"]'))).toContain(F.ilegible(''));
    }
  });

  it('two processes calling each other are listed both ways', async () => {
    const bucle = conXml(hotel, 'archive', (xml) => xml.replace('<bpmn:endEvent', '<bpmn:callActivity id="Call_Back" name="Back" calledElement="Process_Billing"/><bpmn:endEvent'));
    await montar(bucle, 'billing');
    comparar(await fichaDe(bucle, 'billing'));
    await elegir('archive');
    comparar(await fichaDe(bucle, 'archive'));
  });

  it('draws 200 rows at a time', async () => {
    const tareas = Array.from({ length: 401 }, (_, i) => `<bpmn:task id="T${i}"><bpmn:extensionElements><lila:riskRef ref="risk-${i}"/></bpmn:extensionElements></bpmn:task>`).join('');
    const xml = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="x">'
      + `<bpmn:process id="Process_Archive">${tareas}</bpmn:process></bpmn:definitions>`;
    const grande = conXml(hotel, 'archive', () => xml);
    await montar(grande, 'archive');
    expect((await fichaDe(grande, 'archive')).risks).toHaveLength(401);
    expect(filas('risks')).toHaveLength(200);
    await act(async () => boton(F.mas(200, 401)).click());
    expect(filas('risks')).toHaveLength(400);
    expect(filas('risks')[200]!.querySelector('button')).toBe(document.activeElement);
  });
});

describe('every row has a target', () => {
  it('a resolved object asks for its card and this one stays', async () => {
    const { ir, ficha } = await montar(hotel, 'archive');
    await act(async () => boton('Archived records lost', seccion('risks')).click());
    expect(ficha).toHaveBeenCalledExactlyOnceWith({ type: 'risk', id: 'constructor' });
    expect(ir).not.toHaveBeenCalled();
    expect(dialogo().open).toBe(true);
  });

  it('an unresolved object, calls, callers', async () => {
    const casos: Array<[string, string, () => HTMLButtonElement, DestinoFicha]> = [
      ['check-in', 'use', () => boton('Take payment', seccion('roles')), { tipo: 'elemento', slug: 'check-in', element: 'Task_Payment', nombre: 'Take payment', delProceso: false }],
      ['check-in', 'process-level use', () => boton(T.registroRiesgos.elProceso, seccion('controls')), { tipo: 'elemento', slug: 'check-in', element: 'Process_CheckIn', nombre: T.registroRiesgos.elProceso, delProceso: true }],
      ['check-in', 'unresolved system', () => boton(SYSTEM_MISSING, seccion('systems')), { tipo: 'elemento', slug: 'check-in', element: 'Task_Payment', nombre: 'Take payment', delProceso: false }],
      ['check-in', 'call', () => boton('Billing', seccion('calls')), { tipo: 'proceso', slug: 'billing' }],
      ['billing', 'unresolved role', () => boton('rol-legacy', seccion('roles')), { tipo: 'elemento', slug: 'billing', element: 'Task_Invoice', nombre: 'Issue invoice', delProceso: false }],
      ['billing', 'unresolved risk', () => boton('risk-legacy', seccion('risks')), { tipo: 'elemento', slug: 'billing', element: 'Task_Invoice', nombre: 'Issue invoice', delProceso: false }],
      ['billing', 'caller', () => boton('Bill the stay', filas('calledBy')[1]!), { tipo: 'elemento', slug: 'check-out', element: 'Call_Bill', nombre: 'Bill the stay', delProceso: false }],
      ['check-out', 'unresolved call', () => boton('Process_Missing', seccion('calls')), { tipo: 'elemento', slug: 'check-out', element: 'Call_Partner', nombre: 'Notify partner', delProceso: false }],
    ];
    for (const [slug, nombre, buscar, esperado] of casos) {
      const { ir } = await montar(hotel, slug);
      await act(async () => buscar().click());
      expect(ir, nombre).toHaveBeenCalledExactlyOnceWith(esperado);
      expect(dialogo(), nombre).toBeNull();
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });
});

describe('last run, export and keyboard', () => {
  async function conCorrida(savedAt: string | undefined, revision = 0): Promise<ProjectDocument> {
    const p = processesOf(hotel).find((x) => x.slug === 'check-in')!;
    const { ir } = await parseBpmn(p.model.xml);
    const scenario = defaultScenario(ir);
    const result = simulate(ir, parseScenario(scenario).data as ResolvedScenario, { log: false });
    return conProceso(hotel, 'check-in', (x) => ({
      scenarios: { 'as-is.scenario.json': scenario },
      runs: [storedRun({ id: 'r', scenarioName: 'as-is.scenario.json', result, xml: x.model.xml, scenario, modelRevision: x.model.revision + revision, scenarioRevision: 0, savedAt })],
    }));
  }

  it('figures as in Results, local date, no notice; the scenario row says the run is current', async () => {
    const doc = await conCorrida('2026-12-02T09:30:00.000Z');
    const { ir } = await montar(doc);
    const card = await fichaDe(doc, 'check-in');
    const run = seccion('lastRun');
    const n = card.lastRun!.figures;
    expect(texto(run.querySelector('h3'))).toBe(`${F.ultimaCorrida}${F.simulado}`);
    expect(texto(run.querySelector('.ficha-fecha'))).toBe(new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2026-12-02T09:30:00.000Z')));
    expect(run.querySelectorAll('.ficha-aviso')).toHaveLength(0);
    const cifras = [...run.querySelectorAll('dd')].map(texto);
    const tiempo = (s: number): string => formatDisplayDurationWithUnit(s, 'min');
    expect(cifras).toEqual([
      formatDisplay(n.started), formatDisplay(n.completed), formatDisplay(n.inFlight), formatDisplay(n.replications),
      tiempo(n.cycleTime!.mean), tiempo(n.cycleTime!.p50), tiempo(n.cycleTime!.p90), tiempo(n.waitTime!.mean),
      formatDisplay(n.throughputPerHour), formatDisplay(n.costPerCase!), formatDisplay(n.totalCost),
    ]);
    await act(async () => run.querySelector<HTMLButtonElement>('button')!.click());
    expect(ir).toHaveBeenCalledWith({ tipo: 'escenario', slug: 'check-in', escenario: 'as-is.scenario.json', vigente: true });
  });

  it('a stale, undated run says so', async () => {
    const { ir } = await montar(await conCorrida(undefined, 1));
    expect(texto(seccion('lastRun').querySelector('.ficha-fecha'))).toBe(F.fechaDesconocida);
    expect([...seccion('lastRun').querySelectorAll('.ficha-aviso')].map(texto)).toEqual([F.modeloCambio]);
    await act(async () => seccion('lastRun').querySelector<HTMLButtonElement>('button')!.click());
    expect(ir).toHaveBeenCalledWith(expect.objectContaining({ vigente: false }));
  });

  it('exports the engine’s bytes for the card shown', async () => {
    const { exportar } = await montar(hotel);
    for (const slug of ['check-in', 'billing']) {
      await elegir(slug);
      await act(async () => boton(F.exportarXlsx).click());
      const [datos, proceso] = exportar.mock.calls.at(-1)!;
      const card = await fichaDe(hotel, slug);
      expect(proceso).toBe(card.name);
      expect(Buffer.from(datos).equals(Buffer.from(processCardWorkbook(card, 'en').bytes))).toBe(true);
    }
  });

  it('Esc closes and gives the focus back; it reads in Spanish', async () => {
    setLocale('es');
    const { boton: antes } = await montar(hotel);
    expect(texto(dialogo().querySelector('h2'))).toBe(ES.fichaProceso.titulo);
    expect(texto(seccion('documents').querySelector('p'))).toBe(ES.fichaProceso.ninguno);
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(antes);
  });
});

describe('products and data (#1256)', () => {
  const filasDe = (lista: string): [string, string][] => filas(lista).map((li) => [texto(li.querySelector('.ficha-objeto')), texto(li.querySelector('.ficha-usos'))]);
  const conProductos = (mas = ''): ProjectDocument => withMakesAndUses(productsHotel(RELATED_BOOKING), mas);

  it('Check-in uses Booking, makes Booking and Hotel stay, each with its type, and each opens its card', async () => {
    const { ficha } = await montar(conProductos());
    expect(texto(seccion('uses').querySelector('h3'))).toBe('Uses1');
    expect(texto(seccion('makes').querySelector('h3'))).toBe('Makes2');
    expect(filasDe('uses')).toEqual([['BookingData entity', 'Verify booking']]);
    expect(filasDe('makes')).toEqual([['BookingData entity', 'Verify booking'], ['Hotel stayProduct', T.registroRiesgos.elProceso]]);
    // After the controls and before the calls, as in the workbook.
    const orden = [...dialogo().querySelectorAll('[data-seccion]')].map((s) => s.getAttribute('data-seccion'));
    expect(orden.slice(orden.indexOf('controls'), orden.indexOf('calls') + 1)).toEqual(['controls', 'uses', 'makes', 'calls']);
    await act(async () => boton('Booking', seccion('uses')).click());
    await act(async () => boton('Hotel stay', seccion('makes')).click());
    expect(ficha.mock.calls).toEqual([[{ type: 'data-entity', id: BOOKING }], [{ type: 'product', id: HOTEL_STAY }]]);
  });

  it('a process that uses and makes nothing has neither section', async () => {
    await montar(productsHotel());
    expect([seccion('uses'), seccion('makes')]).toEqual([null, null]);
  });

  it('one id under two types is two rows; an unknown type shows the text found; constructor is an id', async () => {
    const { ficha } = await montar(conProductos(
      `<lilaobjects:uses type="product" ref="${BOOKING}" /><lilaobjects:uses type="constructor" ref="constructor" /><lilaobjects:uses type="product" ref="__proto__" />`));
    expect(filas('uses').map((li) => texto(li.querySelector('.ficha-objeto'))).sort()).toEqual([
      '__proto__Product' + F.noEnCatalogo, 'BookingData entity', 'constructorconstructor' + F.noEnCatalogo, `${BOOKING}Product${F.noEnCatalogo}`,
    ].sort());
    await act(async () => boton('Booking', seccion('uses')).click());
    expect(ficha).toHaveBeenCalledWith({ type: 'data-entity', id: BOOKING });
  });

  it('exports the engine’s bytes, without the id of a person named by hand', async () => {
    const persona = { type: 'person', id: 'ben-carter', name: 'Ben Carter', revision: 1 };
    const documento = withMakesAndUses(productsHotel(persona), '<lilaobjects:uses type="product" ref="ben-carter" />');
    const { exportar } = await montar(documento);
    await act(async () => boton(F.exportarXlsx).click());
    const bytes = exportar.mock.calls[0]![0];
    expect(bytes).toEqual(processCardWorkbook(await fichaDe(documento, 'check-in'), 'en').bytes);
    expect(JSON.stringify(readWorkbook(bytes))).not.toContain('ben-carter');
  });

  it('reads in Spanish', async () => {
    setLocale('es');
    await montar(conProductos());
    expect(texto(seccion('uses').querySelector('h3'))).toBe('Usa1');
    expect(texto(seccion('makes').querySelector('h3'))).toBe('Produce2');
    expect(texto(filas('makes')[0]!.querySelector('.ficha-campo'))).toBe('Entidad de datos');
  });
});

describe('quality records beside the card (#1307)', () => {
  const nada = (): void => {};
  async function ficha(documento: ProjectDocument, con: boolean) {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const exportar = vi.fn<(datos: Uint8Array) => void>();
    const host = memoryQualityHost(documento, async () => null);
    await act(async () => { raiz.render(<ProcessCard leer={async () => ({ documento, enLienzo: 'check-in' })} mostrarIds={false}
      {...(con ? { quality: { on: true, host, onShowAll: nada, onGoTo: nada } } : {})} onExportar={exportar} onIr={nada} onFicha={nada} onCerrar={nada} />); });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    await leido();
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => boton(F.exportarXlsx).click());
    return { filas: [...dialogo().querySelectorAll('[data-seccion="quality"] li button')].map((b) => b.textContent), bytes: exportar.mock.calls[0]![0] };
  }

  it('lists what concerns the process, and the XLSX is the same bytes with and without records', async () => {
    const con = await ficha(qualityHotel(), true);
    expect(con.filas).toHaveLength(5);
    for (const d of desmontar.splice(0)) d();
    const sinRegistros = await ficha(withoutQuality(hotelPoolsRepository()), true);
    expect(dialogo().querySelector('[data-seccion="quality"]')).toBeNull();
    expect(sinRegistros.bytes).toEqual(con.bytes);
  });

  it('without the prop, or with the switch off, there is no section', async () => {
    expect((await ficha(qualityHotel(), false)).filas).toEqual([]);
    expect(dialogo().querySelector('[data-seccion="quality"]')).toBeNull();
    for (const d of desmontar.splice(0)) d();
    await ficha({ ...qualityHotel(), quality: { formatVersion: 1, enabled: false } }, true);
    expect(dialogo().querySelector('[data-seccion="quality"]')).toBeNull();
  });
});
