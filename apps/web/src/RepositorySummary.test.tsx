// @vitest-environment jsdom
/**
 * The repository summary (#930): `RepositorySummary` over the synthetic Insights Hotel
 * (`packages/engine/test/project/fixtures/insights-hotel.ts`, `docs/EXAMPLES_POLICY.md`). What is
 * drawn is checked against the engine's `repositorySummary` computed here. The shell's side (File
 * menu, ⌘K, the live canvas, maps, the other dialogs) is `App.test.tsx`.
 */
import {
  processesOf, repositorySummary, repositorySummaryWorkbook, withMaps, withProcesses,
  type ProjectDocument, type RepositorySummary as Resumen,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSIGHTS_CATALOG, insightsHotelRepository } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { BACK_OFFICE_MAP, HOTEL_MAP } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { entity, productsHotel, RELATED_BOOKING, withMakesAndUses } from '../../../packages/engine/test/project/fixtures/products-hotel.js';
import { mapKindsHotel, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { setLocale } from './i18n';
import type { ObjetoFicha } from './ObjectCard';
import type { DestinoFicha } from './ProcessCard';
import { RepositorySummary, SECCIONES } from './RepositorySummary';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const F = T.resumenRepositorio;
const desmontar: Array<() => void> = [];
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await insightsHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.resumen-repositorio')!;
const texto = (e: Element | null): string => e?.textContent ?? '';
const boton = (rotulo: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === rotulo)!;
const seccion = (nombre: string): HTMLElement => dialogo().querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
const filas = (nombre: string): HTMLElement[] => [...seccion(nombre).querySelectorAll<HTMLElement>('.ficha-filas > li')];
const primeras = (nombre: string): string[] => filas(nombre).map((li) => texto(li.querySelector('.ficha-objeto')));
const leido = (): Promise<void> => vi.waitFor(() => {
  expect(dialogo().querySelector('.resumen-lista, [role="alert"]')).not.toBeNull();
});
async function abrir(nombre: string): Promise<void> {
  await act(async () => { seccion(nombre).querySelector('summary')!.click(); });
}

async function montar(documento: ProjectDocument) {
  const antes = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(antes, contenedor);
  antes.focus();
  const raiz = createRoot(contenedor);
  const llamadas = {
    exportar: vi.fn<(datos: Uint8Array) => Promise<string | null>>(async () => null),
    ir: vi.fn<(destino: DestinoFicha) => void>(),
    mapa: vi.fn<(mapa: string, nodo: string) => void>(),
    ficha: vi.fn<(objeto: ObjetoFicha) => void>(),
    proceso: vi.fn<(slug: string) => void>(),
    catalogo: vi.fn<(objeto: ObjetoFicha) => boolean>(() => false),
  };
  let reabrir!: () => void;
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    reabrir = () => setAbierto(true);
    if (!abierto) return null;
    return <RepositorySummary leer={async () => ({ documento })} mostrarIds={false} tapada={false} onExportar={llamadas.exportar}
      onIr={llamadas.ir} onMapa={llamadas.mapa} onFicha={llamadas.ficha} onProceso={llamadas.proceso} onCatalogo={llamadas.catalogo}
      onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await leido();
  return { antes, ...llamadas, reabrir: async () => { await act(async () => reabrir()); await leido(); } };
}

/** Every section as drawn against the engine's: its state, how many rows, and the partial mark. */
async function comparar(documento: ProjectDocument): Promise<Resumen> {
  const esperado = await repositorySummary(documento);
  for (const nombre of SECCIONES) {
    const s = esperado[nombre];
    const estado = texto(seccion(nombre).querySelector('.resumen-estado'));
    expect(seccion(nombre).querySelector('.resumen-titulo .ficha-marca') !== null, nombre).toBe(s.checked && s.partial === true);
    if (!s.checked) {
      expect(estado, nombre).toBe(F.sinRevisar[s.reason]);
      expect(texto(seccion(nombre).querySelector('.resumen-numero')), nombre).toBe('—');
      continue;
    }
    const T_ = F.secciones[nombre];
    expect(estado, nombre).toBe(s.rows.length > 0 ? T_.huecos(s.rows.length, s.examined) : T_.sinHuecos(s.examined));
    if (s.rows.length === 0) { expect(seccion(nombre).querySelector('details'), nombre).toBeNull(); continue; }
    await abrir(nombre);
    expect(filas(nombre), nombre).toHaveLength(s.rows.length);
  }
  return esperado;
}

const conProceso = (documento: ProjectDocument, slug: string, cambio: (xml: string) => string): ProjectDocument =>
  withProcesses(documento, processesOf(documento).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: cambio(p.model.xml) } } : p)), { repository: true });
const orden = (): string[] => [...dialogo().querySelectorAll<HTMLElement>('.resumen-seccion')].map((s) => s.dataset.seccion!);

describe('content', () => {
  it('the nine sections of repositorySummary, gaps first, collapsed', async () => {
    await montar(hotel);
    expect(dialogo().querySelectorAll('.ficha-filas')).toHaveLength(0);
    expect([...dialogo().querySelectorAll('.resumen-numero')].map(texto)).toEqual(['4', '7', '1', '3', '2', '4', '3', '0', '0']);
    expect(orden().slice(-2)).toEqual(['unresolvedPoolLinks', 'unresolvedMapTargets']);
    expect(texto(dialogo().querySelector('.resumen-total'))).toBe(F.total(7, 0, 9));
    const r = await comparar(hotel);
    expect(SECCIONES.map((n) => (r[n].checked ? r[n].rows.length : -1))).toEqual([4, 7, 1, 0, 0, 3, 2, 4, 3]);
    expect(primeras('unusedObjects')).toEqual(['Fax gateway', 'No-show without deposit', 'Key card audit']);
  });

  it('a project without a catalog: not checked, never zero', async () => {
    const { formatVersion: _v, catalog: _c, ...plano } = hotel;
    await montar(plano as ProjectDocument);
    await comparar(plano as ProjectDocument);
    expect(texto(seccion('unusedObjects').querySelector('.resumen-estado'))).toBe('Not checked: no catalog');
  });

  it('a repeated id: the process is listed, sections are partial, unused objects not checked', async () => {
    const roto = conProceso(hotel, 'archive', (xml) => xml.replace('id="End_1"', 'id="Start_1"'));
    const { proceso } = await montar(roto);
    await comparar(roto);
    expect(texto(seccion('unusedObjects').querySelector('.resumen-estado'))).toBe(F.sinRevisar['unreadable-process']);
    await act(async () => boton('Archive', seccion('unreadable')).click());
    expect(proceso).toHaveBeenCalledWith('archive');
  });

  it.each(['__proto__', 'toString', 'constructor'])('an element with the id %s never breaks the view', async (id) => {
    const raro = conProceso(hotel, 'check-out', (xml) => xml.replaceAll('Call_Partner', id));
    await montar(raro);
    await comparar(raro);
  });

  it('loops of units and of calls end', async () => {
    const [a, b] = hotel.catalog!.filter((o) => o.type === 'unit');
    const bucle = { ...hotel, catalog: hotel.catalog!.map((o) => (o === a ? { ...o, parentRef: b!.id } : o === b ? { ...o, parentRef: a!.id } : o)) };
    const llamadas = conProceso(bucle, 'archive', (xml) => xml.replace(/<bpmn:\w*[tT]ask id="Task_File"/, '<bpmn:callActivity id="Task_File" calledElement="Process_Billing"')
      .replace(/(<bpmn:callActivity id="Task_File"[\s\S]*?)<\/bpmn:\w*[tT]ask>/, '$1</bpmn:callActivity>'));
    await montar(llamadas);
    expect((await comparar(llamadas)).unreadable).toEqual([]);
    expect(texto(seccion('unresolvedCalls').querySelector('.resumen-estado'))).toBe(F.secciones.unresolvedCalls.huecos(1, 5));
  });

  it('draws 200 rows at a time', async () => {
    const sobran = Array.from({ length: 450 }, (_, i) => ({ type: 'system', id: `system-n${i}`, name: `Spare ${i}`, revision: 1 }));
    await montar({ ...hotel, catalog: [...INSIGHTS_CATALOG, ...sobran] });
    await abrir('unusedObjects');
    expect(filas('unusedObjects')).toHaveLength(200);
    await act(async () => boton(T.fichaProceso.mas(200, 453), seccion('unusedObjects')).click());
    expect(filas('unusedObjects')).toHaveLength(400);
  });

  it('KPIs read as a word, never as the raw type', async () => {
    const kpi = { type: 'kpi', id: 'kpi-h0000000000a', name: 'Check-in time', revision: 1, ownerRef: 'role-gh0st' };
    await montar({ ...hotel, catalog: [...INSIGHTS_CATALOG, kpi] });
    await abrir('unresolvedReferences');
    expect(texto(seccion('unresolvedReferences'))).toContain('KPI · Owner (role)');
    expect(texto(dialogo())).not.toMatch(/\bkpi\b/);
  });

  it('a missing KPI keeps its capitals in Spanish (QA of #1026)', () => {
    expect([ES.resumenRepositorio.falta('KPI', 'k'), ES.resumenRepositorio.falta('Rol', 'r')]).toEqual(['Falta KPI: k', 'Falta rol: r']);
  });
});

describe('rows, export and keyboard', () => {
  it('each kind of row opens its source', async () => {
    const mapa = HOTEL_MAP.replace('process-h4arch1v8f9g', 'process-zz9m1ss1ng00');
    const { ir, ficha, proceso, catalogo, mapa: alMapa } = await montar(withMaps(hotel, [JSON.parse(mapa), JSON.parse(BACK_OFFICE_MAP)]));
    expect(texto(seccion('unresolvedMapTargets').querySelector('.resumen-estado'))).toBe('1 of 6 map links');

    await abrir('risksWithoutControl');
    await act(async () => boton('Archived records lost', seccion('risksWithoutControl')).click());
    expect(ficha).toHaveBeenLastCalledWith({ type: 'risk', id: 'constructor' });

    await abrir('activitiesWithoutResponsible');
    await act(async () => boton('Check-in', filas('activitiesWithoutResponsible')[0]!).click());
    expect(proceso).toHaveBeenLastCalledWith('check-in');
    expect(dialogo().open).toBe(true);

    await abrir('unresolvedReferences');
    await act(async () => boton('Dana Kowal', seccion('unresolvedReferences')).click());
    expect(catalogo).toHaveBeenLastCalledWith({ type: 'person', id: INSIGHTS_CATALOG.find((o) => o.name === 'Dana Kowal')!.id });
    // The panel did not open: the summary stays.
    expect(dialogo().open).toBe(true);

    await act(async () => filas('activitiesWithoutResponsible')[0]!.querySelector<HTMLButtonElement>('.ficha-objeto button')!.click());
    expect(ir).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'elemento', slug: 'check-in', element: 'Call_Bill' }));
    await abrir('unresolvedMapTargets');
    await act(async () => filas('unresolvedMapTargets')[0]!.querySelector<HTMLButtonElement>('button')!.click());
    expect(alMapa).toHaveBeenCalledWith(expect.any(String), 'node-arch1v300001');
  });

  it('exports without persons until the box is ticked, off again each time it opens', async () => {
    const { exportar, reabrir } = await montar(hotel);
    const conDana = async (): Promise<boolean> => {
      await act(async () => boton(T.fichaProceso.exportarXlsx).click());
      return JSON.stringify(readWorkbook(exportar.mock.calls.at(-1)![0])).includes('Dana Kowal');
    };
    const casilla = (): HTMLInputElement => dialogo().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(await conDana()).toBe(false);
    expect(Buffer.from(exportar.mock.calls[0]![0]).equals(Buffer.from(repositorySummaryWorkbook(await repositorySummary(hotel, { locale: 'en' })).bytes))).toBe(true);
    await act(async () => casilla().click());
    expect(await conDana()).toBe(true);
    await act(async () => boton(T.fichaProceso.cerrar).click());
    await reabrir();
    expect(casilla().checked).toBe(false);
    expect(await conDana()).toBe(false);
  });

  it('a save that fails is said in the dialog; closing while it reads stops it', async () => {
    const { exportar } = await montar(hotel);
    exportar.mockResolvedValueOnce('disk full');
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    expect(texto(dialogo().querySelector('[role="alert"]'))).toBe(F.errorExportar('disk full'));
    await act(async () => boton(T.fichaProceso.cerrar).click());
    expect(dialogo()).toBeNull();
  });

  it('Esc closes and gives the focus back; it reads in Spanish', async () => {
    setLocale('es');
    const { antes } = await montar(hotel);
    expect(texto(dialogo().querySelector('h2'))).toBe(ES.resumenRepositorio.titulo);
    expect(texto(seccion('unusedObjects').querySelector('.resumen-estado'))).toBe(ES.resumenRepositorio.secciones.unusedObjects.huecos(3, 23));
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(antes);
  });
});

describe('a map box whose object is missing (#1158)', () => {
  it.each([['en', T, 'System'], ['es', ES, 'Sistema']] as const)('reads as its type and id (%s)', async (locale, S, tipo) => {
    setLocale(locale);
    const mapa: NonNullable<ProjectDocument['maps']>[number] = {
      formatVersion: 1, id: 'map-gh0st0000001', name: 'Ghosts', kind: 'applications', revision: 1, links: [],
      nodes: [{ id: 'node-000000000001', kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object: 'system-h0gh0st0000x' } }],
    };
    await montar(withMaps(hotel, [mapa]));
    await abrir('unresolvedMapTargets');
    expect(texto(filas('unresolvedMapTargets')[0]!.querySelector('.ficha-marca'))).toBe(S.resumenRepositorio.falta(tipo, 'system-h0gh0st0000x'));
    expect(texto(filas('unresolvedMapTargets')[0]!)).not.toContain(S.resumenRepositorio.falta(S.resumenRepositorio.mapa, ''));
  });
});

describe('products and data (#1256)', () => {
  const factura = entity('data-entity-h0inv01ce0c3', 'Invoice');
  const persona = { type: 'person', id: 'ben-carter', name: 'Ben Carter', revision: 1 };
  const documento = (): ProjectDocument =>
    withMakesAndUses(productsHotel(RELATED_BOOKING, factura, persona), '<lilaobjects:uses type="product" ref="ben-carter" />');

  it('counts the two types, lists an entity nobody names as unused and opens its card', async () => {
    const { ficha } = await montar(documento());
    const resumen = await repositorySummary(documento(), { locale: 'en' });
    const sinUso = resumen.unusedObjects;
    if (!sinUso.checked) throw new Error('not checked');
    expect(texto(seccion('unusedObjects').querySelector('.resumen-estado'))).toBe(F.secciones.unusedObjects.huecos(sinUso.rows.length, sinUso.examined));
    await abrir('unusedObjects');
    const fila = filas('unusedObjects').find((li) => texto(li.querySelector('.ficha-objeto')) === 'Invoice')!;
    expect(texto(fila.querySelector('.ficha-llamada'))).toBe('Data entity');
    for (const usado of ['Booking', 'Guest', 'Hotel stay', 'Room night', 'Breakfast']) expect(primeras('unusedObjects')).not.toContain(usado);
    await act(async () => fila.querySelector('button')!.click());
    expect(ficha).toHaveBeenCalledWith({ type: 'data-entity', id: factura.id });
  });

  it('exports the engine’s bytes, without persons by default', async () => {
    const { exportar } = await montar(documento());
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    const bytes = exportar.mock.calls[0]![0];
    expect(bytes).toEqual(repositorySummaryWorkbook(await repositorySummary(documento(), { locale: 'en' }), { locale: 'en' }).bytes);
    expect(JSON.stringify(readWorkbook(bytes))).not.toContain('ben-carter');
  });
});

it('#1164: an unused object that a map shows says on how many maps it is', async () => {
  const hotel = mapKindsHotel();
  // Without the dependency of the Property system, the gateway is only on a map.
  const documento = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, dependsOnRefs: [] } : o)) };
  for (const [idioma, textos] of [['en', T], ['es', ES]] as const) {
    setLocale(idioma);
    await montar(documento);
    await abrir('unusedObjects');
    const fila = filas('unusedObjects').find((li) => li.textContent!.includes('Payment gateway'))!;
    expect(fila.textContent).toContain(textos.resumenRepositorio.enMapas(1));
    expect(filas('unusedObjects').filter((li) => li.textContent!.includes(textos.resumenRepositorio.enMapas(1)))).toHaveLength(1);
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
  }
});
