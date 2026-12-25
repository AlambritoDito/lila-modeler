// @vitest-environment jsdom
/**
 * The object card (#929): `ObjectCard` over the synthetic Insights Hotel
 * (`packages/engine/test/project/fixtures/insights-hotel.ts`, `docs/EXAMPLES_POLICY.md`). What is
 * drawn is checked against the engine's `objectCard` computed here. The shell's side (catalog
 * panel, process card, ⌘K, navigation) is `App.test.tsx`.
 */
import {
  OBJECT_CARD_TYPES, objectCard, objectCardWorkbook, processesOf, withProcesses,
  type CatalogObject, type ObjectCard as Ficha, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSIGHTS_CATALOG, insightsHotelRepository } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { BOOKING, entity, GUEST, HOTEL_STAY, productsHotel, RELATED_BOOKING, withMakesAndUses } from '../../../packages/engine/test/project/fixtures/products-hotel.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { PHOTO, qualityHotel, withoutQuality } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { RECONCILIATION } from '../../../packages/engine/test/project/fixtures/risk-hotel.js';
import { hotelPoolsRepository } from '../../../packages/engine/test/project/fixtures/hotel-pools.js';
import { memoryQualityHost } from './calidad/fixture';
import { setLocale } from './i18n';
import { ObjectCard, type ObjetoFicha } from './ObjectCard';
import type { DestinoFicha } from './ProcessCard';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const F = T.fichaObjeto;
const P = T.catalogo.panel;
const desmontar: Array<() => void> = [];
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await insightsHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  // jsdom has no `CSS`; the ids of the fixture need no escaping.
  (globalThis as unknown as { CSS?: unknown }).CSS ??= { escape: (s: string) => s };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.ficha-de-objeto')!;
const texto = (e: Element | null): string => e?.textContent ?? '';
const boton = (rotulo: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === rotulo)!;
const seccion = (nombre: string): HTMLElement => dialogo().querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
const pares = (nombre: string): [string, string][] => [...(seccion(nombre)?.querySelectorAll('.ficha-filas > li') ?? [])]
  .map((li) => [texto(li.querySelector('.ficha-objeto')), texto(li.querySelector('.ficha-llamada'))]);
const leido = (nombre: string): Promise<void> => vi.waitFor(() => { expect(texto(dialogo().querySelector('.ficha-identidad h3'))).toBe(nombre); });
const de = (nombre: string): CatalogObject => INSIGHTS_CATALOG.find((o) => o.name === nombre)!;

async function montar(documento: ProjectDocument, nombre: string, catalogo: 'esperar' | 'cerrar' | 'no' = 'esperar') {
  const antes = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(antes, contenedor);
  antes.focus();
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(datos: Uint8Array, nombre: string) => Promise<string | null>>(async () => null);
  const ir = vi.fn<(destino: DestinoFicha) => void>();
  const alCatalogo = vi.fn<(objeto: ObjetoFicha) => 'esperar' | 'cerrar' | 'no'>(() => catalogo);
  const mapa = vi.fn<(mapa: string, nodo: string) => void>();
  const objeto = documento.catalog!.find((o) => o.name === nombre)!;
  const pedido = { type: objeto.type, id: objeto.id };
  let reabrir!: () => void;
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    reabrir = () => setAbierto(true);
    if (!abierto) return null;
    return <ObjectCard leer={async () => ({ documento })} pedido={pedido} mostrarIds={false} tapada={false}
      onExportar={exportar} onIr={ir} onMapa={mapa} onCatalogo={alCatalogo} onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await leido(nombre);
  return { antes, exportar, ir, mapa, alCatalogo, reabrir: async () => { await act(async () => reabrir()); await leido(nombre); } };
}

function comparar(card: Ficha): void {
  const nombre = (t: string): string => P.tipo[t as keyof typeof P.tipo] ?? t;
  const campo = (c: string): string => P.campos[c as keyof typeof P.campos];
  expect(pares('references')).toEqual(card.references.map((r) => [campo(r.field), r.resolved ? r.name! : `${r.id}${T.fichaProceso.noEnCatalogo}`]));
  expect([...(seccion('processUses')?.querySelectorAll('h4') ?? [])].map(texto)).toEqual(card.processUses.map((p) => p.name));
  expect(pares('processUses')).toEqual(card.processUses.flatMap((p) => p.uses.map((u) => [
    u.processLevel ? T.registroRiesgos.elProceso : u.elementName || u.element, P.relaciones[u.relation as keyof typeof P.relaciones],
  ])));
  expect(pares('objectUses')).toEqual(card.objectUses.map((u) => [u.name, `${nombre(u.type)} · ${campo(u.field)}`]));
  expect(pares('holders')).toEqual([...(card.holders?.positions ?? []), ...(card.holders?.persons ?? [])].map((o) => [o.name, nombre(o.type)]));
  expect(pares('unreadable').map(([n]) => n)).toEqual(card.unreadable.map((p) => p.name));
}

describe('content', () => {
  it('every object of the six types draws what objectCard computes', async () => {
    const objetos = INSIGHTS_CATALOG.filter((o) => OBJECT_CARD_TYPES.has(o.type));
    expect(new Set(objetos.map((o) => o.type)).size).toBe(6);
    for (const objeto of objetos) {
      await montar(hotel, objeto.name);
      comparar(await objectCard(hotel, objeto.type, objeto.id));
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });

  it('the Receptionist: three process uses, three object uses, its holders by name', async () => {
    await montar(hotel, 'Receptionist');
    expect([pares('processUses').length, pares('objectUses').length]).toEqual([3, 3]);
    expect(pares('holders').map(([n]) => n)).toEqual(['Receptionist (day)', 'Ben Carter', 'Dana Kowal']);
    expect(document.activeElement).toBe(dialogo().querySelector('.ficha-identidad h3'));
  });

  it('an unused object says so; a risk shows its assessment, also when not placed', async () => {
    await montar(hotel, 'Fax gateway');
    expect(texto(dialogo().querySelector('.ficha-sin-uso'))).toBe(F.sinUso);
    expect(texto(seccion('references').querySelector('p'))).toBe(T.fichaProceso.ninguno);
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
    await montar(hotel, 'Archived records lost');
    const celdas = [...seccion('assessment').querySelectorAll('tbody tr')].map((tr) => [...tr.children].map(texto));
    expect(celdas[0]).toEqual([F.estado, F.ubicado, T.registroRiesgos.incompleta]);
    expect(celdas.at(-1)).toEqual([F.puntaje, '8 Medium', '—']);
  });

  it('an unresolved reference is marked and is not a button', async () => {
    const roto = { ...hotel, catalog: hotel.catalog!.map((o) => (o.name === 'Property system' ? { ...o, ownerRef: 'role-gh0st' } : o)) };
    await montar(roto, 'Property system');
    expect(pares('references')).toEqual([[P.campos.ownerRef, `role-gh0st${T.fichaProceso.noEnCatalogo}`]]);
    expect(seccion('references').querySelector('button')).toBeNull();
  });

  it('a parentRef loop: open one, the other, and back to the row left', async () => {
    const unidades = hotel.catalog!.filter((o) => o.type === 'unit').slice(0, 2);
    const [a, b] = unidades as [CatalogObject, CatalogObject];
    const bucle = { ...hotel, catalog: hotel.catalog!.map((o) => (o === a ? { ...o, parentRef: b.id } : o === b ? { ...o, parentRef: a.id } : o)) };
    await montar(bucle, a.name);
    expect(boton(F.volver)).toBeUndefined();
    await act(async () => boton(b.name, seccion('references')).click());
    await leido(b.name);
    await act(async () => boton(F.volver).click());
    await leido(a.name);
    expect(boton(F.volver)).toBeUndefined();
    expect(document.activeElement).toBe(boton(b.name, seccion('references')));
  });

  it.each(['__proto__', 'toString', 'constructor'])('an element with the id %s: its use is shown, or the process is listed as unreadable', async (id) => {
    const rara = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === 'archive' ? { ...p, model: { ...p.model, xml: p.model.xml.replaceAll('Task_File', id) } } : p)), { repository: true });
    await montar(rara, 'Archived records lost');
    const card = await objectCard(rara, 'risk', 'constructor');
    comparar(card);
    expect(card.processUses.some((p) => p.slug === 'archive') || card.unreadable.some((p) => p.slug === 'archive')).toBe(true);
  });

  it('a repeated id: the process is listed as one where it may be used', async () => {
    const roto = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === 'archive' ? { ...p, model: { ...p.model, xml: p.model.xml.replace('id="End_1"', 'id="Start_1"') } } : p)), { repository: true });
    await montar(roto, 'Fax gateway');
    expect(pares('unreadable')).toHaveLength(1);
    expect(texto(dialogo().querySelector('.ficha-sin-uso'))).toBe(F.sinUsoLegible);
  });

  it('draws 200 rows at a time', async () => {
    const posiciones = Array.from({ length: 450 }, (_, i): CatalogObject => ({ type: 'position', id: `position-n${i}`, name: `Post ${i}`, revision: 1, roleRefs: [de('Receptionist').id] }));
    await montar({ ...hotel, catalog: [...hotel.catalog!, ...posiciones] }, 'Receptionist');
    expect(pares('objectUses')).toHaveLength(200);
    await act(async () => boton(T.fichaProceso.mas(200, 453), seccion('objectUses')).click());
    expect(pares('objectUses')).toHaveLength(400);
    expect(document.activeElement).toBe(seccion('objectUses').querySelectorAll('li button')[200]);
  });
  it('«Show more» on uses grouped by process keeps the focus on the rows, to the last batch (QA of #1010)', async () => {
    const role = de('Receptionist').id;
    const tareas = Array.from({ length: 450 }, (_, i) => `<bpmn:task id="Task_n${i}" name="Step ${i}"><bpmn:extensionElements><lila:responsibility type="R" roleRef="${role}" /></bpmn:extensionElements></bpmn:task>`).join('');
    const muchos = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === 'archive'
      ? { ...p, model: { ...p.model, xml: p.model.xml.replace('</bpmn:process>', `${tareas}</bpmn:process>`) } } : p)), { repository: true });
    await montar(muchos, 'Receptionist');
    const botones = (): HTMLButtonElement[] => [...seccion('processUses').querySelectorAll<HTMLButtonElement>('.ficha-filas > li button')];
    expect(botones()).toHaveLength(200);
    for (const antes of [200, 400]) {
      await act(async () => seccion('processUses').querySelector<HTMLButtonElement>('.ficha-mas')!.click());
      expect(document.activeElement).toBe(botones()[antes]);
    }
    expect(seccion('processUses').querySelector('.ficha-mas')).toBeNull();
  });
});

describe('rows, export and keyboard', () => {
  it('a use leads to the element; a type without card and «Edit in catalog» to the panel', async () => {
    const { ir, alCatalogo } = await montar(hotel, 'Receptionist', 'no');
    await act(async () => boton('Ben Carter', seccion('holders')).click());
    expect(alCatalogo).toHaveBeenLastCalledWith({ type: 'person', id: de('Ben Carter').id });
    await act(async () => boton(F.editar).click());
    expect(alCatalogo).toHaveBeenLastCalledWith({ type: 'role', id: de('Receptionist').id });
    // The panel did not open: the card stays.
    expect(dialogo().open).toBe(true);
    await act(async () => seccion('processUses').querySelector<HTMLButtonElement>('button')!.click());
    expect(ir).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'elemento' }));
  });

  it('exports without persons until the box is ticked, off again each time it opens', async () => {
    const { exportar, reabrir } = await montar(hotel, 'Receptionist');
    const nombres = async (): Promise<boolean[]> => {
      await act(async () => boton(T.fichaProceso.exportarXlsx).click());
      const hojas = JSON.stringify(readWorkbook(exportar.mock.calls.at(-1)![0]));
      return ['Ben Carter', 'Dana Kowal'].map((n) => hojas.includes(n));
    };
    const casilla = (): HTMLInputElement => dialogo().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(casilla().checked).toBe(false);
    expect(await nombres()).toEqual([false, false]);
    expect(Buffer.from(exportar.mock.calls[0]![0]).equals(Buffer.from(objectCardWorkbook(await objectCard(hotel, 'role', de('Receptionist').id)).bytes))).toBe(true);
    await act(async () => casilla().click());
    expect(await nombres()).toEqual([true, true]);
    await act(async () => boton(T.fichaProceso.cerrar).click());
    await reabrir();
    expect(casilla().checked).toBe(false);
    expect(await nombres()).toEqual([false, false]);
  });

  it('an owner who is a person keeps a hand-written id off the file until the box is ticked (#993)', async () => {
    const documento: ProjectDocument = { ...hotel, catalog: [
      ...hotel.catalog!.map((o) => (o.name === 'Property system' ? { ...o, ownerRef: 'ben-carter' } : o)),
      { type: 'person', id: 'ben-carter', name: 'Benjamin Hand', revision: 1 },
    ] };
    const { exportar } = await montar(documento, 'Property system');
    // On screen it stays as the file holds it.
    expect(pares('references')).toEqual([[P.campos.ownerRef, `ben-carter${T.fichaProceso.noEnCatalogo}`]]);
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    const [datos] = exportar.mock.calls.at(-1)!;
    expect(JSON.stringify(readWorkbook(datos))).not.toContain('ben-carter');
  });

  it('the same from a role card, with the box off and on (#993)', async () => {
    const documento: ProjectDocument = { ...hotel, catalog: [
      ...hotel.catalog!.map((o) => (o.name === 'Receptionist' ? { ...o, unitRef: 'ben-carter' } : o)),
      { type: 'person', id: 'ben-carter', name: 'Benjamin Hand', revision: 1 },
    ] };
    const { exportar } = await montar(documento, 'Receptionist');
    const exportado = async (): Promise<string> => {
      await act(async () => boton(T.fichaProceso.exportarXlsx).click());
      return JSON.stringify(readWorkbook(exportar.mock.calls.at(-1)![0]));
    };
    expect(await exportado()).not.toContain('ben-carter');
    await act(async () => dialogo().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(await exportado()).toContain('ben-carter');
  });

  it('only a role has the box; a save that fails is said in the dialog', async () => {
    const { exportar } = await montar(hotel, 'Fax gateway');
    expect(dialogo().querySelector('input[type="checkbox"]')).toBeNull();
    exportar.mockResolvedValueOnce('disk full');
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    expect(texto(dialogo().querySelector('[role="alert"]'))).toBe(F.errorExportar('disk full'));
  });

  it('Esc closes and gives the focus back; it reads in Spanish', async () => {
    setLocale('es');
    const { antes } = await montar(hotel, 'Receptionist');
    expect(texto(dialogo().querySelector('h2'))).toBe(ES.fichaObjeto.titulo);
    expect(texto(seccion('holders').querySelector('h3'))).toContain(ES.fichaObjeto.secciones.holders);
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(antes);
  });
});

describe('products and data (#1256)', () => {
  const conProductos = (...mas: CatalogObject[]): ProjectDocument => withMakesAndUses(productsHotel(RELATED_BOOKING, ...mas));
  const lineas = (): string[] => [...(seccion('dataFields')?.querySelectorAll('.ficha-dato') ?? [])].map(texto);
  const exportado = async (documento: ProjectDocument, type: string, id: string): Promise<Uint8Array> =>
    objectCardWorkbook(await objectCard(documento, type, id, { locale: 'en' }), { locale: 'en', includePersons: false }).bytes;

  it('Booking: its data fields in order, the relation to Guest with its words, who makes and uses it', async () => {
    const documento = conProductos();
    const { exportar, alCatalogo } = await montar(documento, 'Booking');
    expect(texto(seccion('dataFields').querySelector('h3'))).toBe('Data fields2');
    expect(lineas()).toEqual(['Arrival: The first night', 'Nights']);
    expect(pares('references')).toEqual([['Relations', 'Guestmade by']]);
    expect(pares('processUses')).toEqual([['Verify booking', 'Uses'], ['Verify booking', 'Makes']]);
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    expect(exportar.mock.calls[0]![0]).toEqual(await exportado(documento, 'data-entity', BOOKING));
    await act(async () => boton('Guest', seccion('references')).click());
    await leido('Guest');
    expect(pares('objectUses')).toEqual([['Booking', 'Data entity · Relations · made by']]);
    expect(lineas()).toEqual(['Full name', 'E-mail: Where the invoice goes']);
    expect(alCatalogo).not.toHaveBeenCalled();
  });

  it('a product: its components and what contains it, no data fields', async () => {
    const documento = conProductos();
    const { exportar } = await montar(documento, 'Hotel stay');
    expect(seccion('dataFields')).toBeNull();
    expect(pares('references')).toEqual([['Owner (role)', 'Product manager'], ['Components', 'Room night'], ['Components', 'Breakfast']]);
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    expect(exportar.mock.calls[0]![0]).toEqual(await exportado(documento, 'product', HOTEL_STAY));
    await act(async () => boton('Room night', seccion('references')).click());
    await leido('Room night');
    expect(pares('objectUses')).toEqual([['Hotel stay', 'Product · Components']]);
  });

  it('several words to one entity, and ids like constructor', async () => {
    const raro = entity('constructor', 'Odd', [{ name: '__proto__', description: 'constructor' }],
      { relatesTo: [{ ref: GUEST, label: 'billed to' }, { ref: GUEST, label: 'sent to' }, { ref: '__proto__' }] });
    await montar(productsHotel(raro), 'Odd');
    expect(lineas()).toEqual(['__proto__: constructor']);
    expect(pares('references')).toEqual([['Relations', 'Guestbilled to; sent to'], ['Relations', `__proto__${T.fichaProceso.noEnCatalogo}`]]);
  });

  it.each<[string, unknown]>([
    ['not a list', 'Arrival'],
    ['over 100 entries', Array.from({ length: 101 }, (_, i) => ({ name: `Field ${i}` }))],
    ['an entry without a name', [{ name: 'Arrival' }, { description: 'no name' }]],
    ['a blank name', [{ name: 'Arrival' }, { name: ' ' }]],
    ['a name that is not text', [{ name: 'Arrival' }, { name: 7 }]],
    ['a description that is not text', [{ name: 'Arrival', description: 7 }]],
  ])('data fields the engine cannot read (%s): the card says it is read-only, and shows no line', async (_caso, dataFields) => {
    const odd = entity('data-entity-h0odd00000e5', 'Odd', dataFields);
    for (const [idioma, textos, titulo] of [['en', T, 'Data fields'], ['es', ES, 'Campos de datos']] as const) {
      setLocale(idioma);
      await montar(productsHotel(odd), 'Odd');
      expect(texto(seccion('dataFields').querySelector('h3'))).toBe(titulo);
      expect(texto(seccion('dataFields').querySelector('.ficha-aviso'))).toBe(textos.catalogo.panel.soloLecturaCampo('data-entity', odd.id));
      expect(lineas()).toEqual([]);
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });

  it('reads in Spanish', async () => {
    setLocale('es');
    await montar(conProductos(), 'Booking');
    expect(texto(seccion('dataFields').querySelector('h3'))).toBe('Campos de datos2');
    expect(pares('references')).toEqual([['Relaciones', 'Guestmade by']]);
  });
});

describe('#1164: «On maps»', () => {
  it('the card of a document lists its node; the row closes the card and opens the map there', async () => {
    const m = await montar(mapKindsHotel(), 'Registration card');
    expect(pares('mapUses')).toEqual([['Documents › Registration card', '']]);
    await act(async () => { boton('Documents › Registration card', seccion('mapUses')).click(); });
    expect(m.mapa).toHaveBeenCalledWith(DOCUMENTS_MAP_ID, 'node-r3g000000001');
    expect(dialogo().open).toBe(false);
  });

  it('the card of the Property system says the group of its node', async () => {
    const m = await montar(mapKindsHotel(), 'Property system');
    expect(pares('mapUses')).toEqual([['Applications › Property system', 'Group: Front office']]);
    await act(async () => { boton('Applications › Property system', seccion('mapUses')).click(); });
    expect(m.mapa).toHaveBeenCalledWith(APPLICATIONS_MAP_ID, 'node-pms000000001');
  });

  it('an object on no map has no section', async () => {
    await montar(mapKindsHotel(), 'Receptionist');
    expect(seccion('mapUses')).toBeNull();
    expect(dialogo().textContent).not.toContain(F.secciones.mapUses);
  });
});

describe('quality records beside the card (#1307)', () => {
  const nada = (): void => {};
  async function ficha(documento: ProjectDocument, type: string, id: string, on = true) {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const exportar = vi.fn<(datos: Uint8Array) => Promise<string | null>>(async () => null);
    const host = memoryQualityHost(documento, async () => null);
    await act(async () => { raiz.render(<ObjectCard leer={async () => ({ documento })} pedido={{ type, id }} mostrarIds={false} tapada={false}
      quality={{ on, host, onShowAll: nada, onOpen: nada }} onExportar={exportar} onIr={nada} onCatalogo={() => 'no'} onMapa={nada} onCerrar={nada} />); });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    await leido(documento.catalog!.find((o) => o.id === id)!.name);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => boton(T.fichaProceso.exportarXlsx).click());
    return { filas: dialogo().querySelectorAll('[data-seccion="quality"] li').length, bytes: exportar.mock.calls[0]![0] };
  }

  it.each([
    ['control', RECONCILIATION, 4],
    ['role', 'role-h6sh3f8t2s7v', 4],
    ['document', PHOTO, 1],
  ])('the card of a %s lists its records, and its XLSX is the same bytes with and without them', async (type, id, filas) => {
    const con = await ficha(qualityHotel(), type, id);
    expect(con.filas).toBe(filas);
    for (const d of desmontar.splice(0)) d();
    const sin = await ficha(withoutQuality(hotelPoolsRepository()), type, id);
    expect(dialogo().querySelector('[data-seccion="quality"]')).toBeNull();
    expect(sin.bytes).toEqual(con.bytes);
  });

  it.each([true, false])('a document only a record names is not called unused above that record (switch %s)', async (on) => {
    const documento = qualityHotel();
    await ficha(on ? documento : { ...documento, quality: { ...documento.quality!, enabled: false } }, 'document', PHOTO, on);
    expect(dialogo().textContent!.includes(T.fichaObjeto.sinUso)).toBe(!on);
  });
});
