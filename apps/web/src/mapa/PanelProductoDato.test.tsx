// @vitest-environment jsdom
/**
 * #1258: the panel of a product or data entity box, mounted on its own over the Hotel with products
 * and its two maps (#1251), with the app's usage index and the engine's operations. What needs the
 * map panel and `App.tsx` (the canvas command, «Undo last catalog change») is not here.
 */
import {
  mapGeometry, mapMadeBy, mapOf, mapRelations, mapUsedBy, processesOf, updateCatalogObject, usageIndex,
  type CatalogObject, type MapNode, type MapTarget, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOKING, BREAKFAST, entity, GUEST, HOTEL_STAY, product, ROOM_NIGHT } from '../../../../packages/engine/test/project/fixtures/products-hotel.js';
import { DATA_MAP_ID, PRODUCT_MAP_ID, productMapsHotel } from '../../../../packages/engine/test/project/fixtures/product-maps-hotel.js';
import { buildIndex, scanProcesses, type CatalogIndex } from '../catalogo';
import { hayBorradorPendiente } from '../edicionEnCurso';
import { setLocale } from '../i18n';
import type { CatalogoPanel } from '../SelectorCatalogo';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { ListaDelMapa } from './ListaDelMapa';
import { PanelProductoDato, type PanelProductoDatoProps } from './PanelProductoDato';
import { objetosRelacionados, procesosDelObjeto, type ProcesoDelRepositorio } from './relacionesObjeto';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK_IN = 'process-h1chk1n0a2b3';
let raiz: Root | null = null;
beforeEach(() => { setLocale('en'); });
afterEach(() => { if (raiz !== null) act(() => raiz!.unmount()); raiz = null; document.body.replaceChildren(); });

const procesosDe = (doc: ProjectDocument): ProcesoDelRepositorio[] => processesOf(doc).map(({ slug, id, name }) => ({ slug, id, name }));
async function indiceDe(doc: ProjectDocument): Promise<CatalogIndex> {
  return buildIndex(doc.catalog ?? [], await scanProcesses(processesOf(doc).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map()));
}
const nodosDe = (doc: ProjectDocument, mapa: string): MapNode[] => [...mapGeometry(mapOf(doc, mapa)).nodes.values()];
const nombrar = (doc: ProjectDocument, id: string): CatalogObject => doc.catalog!.find((o) => o.id === id)!;

interface Montaje {
  host: HTMLElement;
  props: PanelProductoDatoProps;
  pintar(cambios?: Partial<PanelProductoDatoProps>): void;
}

async function montar(id: string, cambios: Partial<PanelProductoDatoProps> = {}, doc = productMapsHotel()): Promise<Montaje> {
  const catalogo: CatalogoPanel = { objetos: doc.catalog!, conCatalogo: true, crear: vi.fn(async () => null), adoptar: vi.fn(async () => null) };
  const host = document.body.appendChild(document.createElement('div'));
  const m: Montaje = {
    host,
    props: {
      objeto: nombrar(doc, id), catalogo, indice: await indiceDe(doc), procesos: procesosDe(doc),
      nodos: nodosDe(doc, id.startsWith('product') ? PRODUCT_MAP_ID : DATA_MAP_ID),
      actualizar: vi.fn(async () => null), onPonerEnMapa: vi.fn(), onAbrir: vi.fn(), onDescartado: vi.fn(), ...cambios,
    },
    pintar(otros = {}) { Object.assign(m.props, otros); act(() => raiz!.render(<PanelProductoDato {...m.props} />)); },
  };
  raiz = createRoot(host);
  m.pintar();
  return m;
}

const lista = (host: HTMLElement, titulo: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('.panel-mapa-lista')]
  .find((s) => s.querySelector('h3')!.textContent === titulo)!;
const filas = (host: HTMLElement, titulo: string): string[] => (lista(host, titulo) === undefined ? [] : [...lista(host, titulo).querySelectorAll('li')]
  .map((li) => [...li.children].map((c) => c.textContent).join(' | ')));
const cuentas = (host: HTMLElement): string[] => [...host.querySelectorAll('.panel-producto-dato-cuentas > span')].map((s) => s.textContent!);
const boton = (host: HTMLElement, nombre: string): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`button[aria-label="${nombre}"]`)!;
const caja = (host: HTMLElement, nombre: string): HTMLInputElement => host.querySelector<HTMLInputElement>(`input[aria-label="${nombre}"]`)!;
const pulsar = (elemento: HTMLElement): void => { act(() => { elemento.focus(); elemento.click(); }); };
function teclear(elemento: HTMLInputElement, texto: string): void {
  act(() => {
    elemento.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(elemento, texto);
    elemento.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the panel of a product or data entity box (#1258)', () => {
  it.each([
    ['en', en, 'Made by 1 process', 'Used by 1 process', 'relates to'],
    ['es', es, 'Lo produce 1 proceso', 'Lo usa 1 proceso', 'se relaciona con'],
  ] as const)('Booking says the sentences of § 8, Check-in with both relations, its fields and Guest (%s)', async (locale, S, hace, usa, haciaGuest) => {
    setLocale(locale);
    const { host } = await montar(BOOKING);
    expect(cuentas(host)).toEqual([hace, usa]);
    const [fila] = filas(host, S.panelObjeto.procesos);
    expect(fila).toContain('Check-in');
    expect(fila).toContain(locale === 'en' ? 'uses, makes' : 'usa, produce');
    const campos = S.catalogo.panel.entidad;
    expect(caja(host, campos.campoNombre(1)).value).toBe('Arrival');
    expect(caja(host, campos.campoNombre(2)).value).toBe('Nights');
    expect(filas(host, S.panelObjeto.relacionados)).toEqual([`Guest | ${haciaGuest} | ${S.panelObjeto.enElMapa}`]);
    expect(host.textContent).toContain(S.panelObjeto.cambiaCatalogo);
  });

  it('Guest lists the relation that reaches it', async () => {
    const { host } = await montar(GUEST);
    expect(filas(host, en.panelObjeto.relacionados)).toEqual(['Booking | related from | On the map']);
  });

  it('Room night is a component of Hotel stay and no process makes it', async () => {
    const { host, props } = await montar(ROOM_NIGHT);
    expect(cuentas(host)).toEqual(['Made by no process', 'Used by no process']);
    expect(filas(host, en.panelObjeto.relacionados)).toEqual(['Hotel stay | component of | On the map']);
    expect(filas(host, en.panelObjeto.procesos)).toEqual([]);
    pulsar(boton(host, 'Open Hotel stay'));
    expect(props.onAbrir).toHaveBeenCalledWith({ type: 'product', object: HOTEL_STAY });
  });

  it('Hotel stay lists and edits its components with the catalog panel’s list', async () => {
    const { host, props } = await montar(HOTEL_STAY);
    expect(filas(host, en.panelObjeto.relacionados)).toEqual(['Room night | has component | On the map', 'Breakfast | has component | On the map']);
    pulsar(boton(host, en.catalogo.panel.listaQuitar(en.catalogo.panel.campos.componentRefs, 2)));
    expect(props.actualizar).toHaveBeenCalledWith(props.objeto, { componentRefs: [ROOM_NIGHT] });
  });

  it('puts what is not on the map there, one call, the focus staying on the button', async () => {
    const todos = nodosDe(productMapsHotel(), DATA_MAP_ID);
    const sinGuest = todos.filter((n) => !(n.kind === 'object' && n.target !== undefined && 'object' in n.target && n.target.object === GUEST));
    const m = await montar(BOOKING, { nodos: sinGuest });
    const poner = boton(m.host, 'Put on the map: Guest');
    pulsar(poner);
    expect(m.props.onPonerEnMapa).toHaveBeenCalledExactlyOnceWith({ type: 'data-entity', object: GUEST } satisfies MapTarget);
    expect(document.activeElement).toBe(poner);
    m.pintar({ nodos: todos });
    expect(document.activeElement).toBe(poner);
    expect(poner.getAttribute('aria-disabled')).toBe('true');
    expect(poner.getAttribute('aria-label')).toBe('On the map: Guest');
    pulsar(poner);
    expect(m.props.onPonerEnMapa).toHaveBeenCalledTimes(1);
  });

  it('puts a listed process on the map; one without an id has no button', async () => {
    const doc = productMapsHotel();
    const m = await montar(BOOKING, { nodos: [] }, doc);
    pulsar(boton(m.host, 'Put on the map: Check-in'));
    expect(m.props.onPonerEnMapa).toHaveBeenCalledWith({ process: CHECK_IN });
    m.pintar({ procesos: m.props.procesos.map(({ slug, name }) => ({ slug, name })) });
    expect(filas(m.host, en.panelObjeto.procesos)).toEqual(['Check-in | uses, makes']);
  });

  it('writes a data field added here, one revision up', async () => {
    let doc = productMapsHotel();
    const actualizar = vi.fn(async (objeto: CatalogObject, campos: object) => {
      doc = updateCatalogObject(doc, { ...campos, id: objeto.id, type: objeto.type, baseRevision: objeto.revision }).document;
      return null;
    });
    const { host, props } = await montar(BOOKING, { actualizar }, doc);
    const E = en.catalogo.panel.entidad;
    teclear(caja(host, E.campoNombre(null)), 'Rate');
    await act(async () => { boton(host, en.catalogo.panel.listaAnadirA(en.catalogo.panel.campos.dataFields)).click(); });
    expect(actualizar).toHaveBeenCalledOnce();
    expect(nombrar(doc, BOOKING).revision).toBe(props.objeto.revision + 1);
    expect((nombrar(doc, BOOKING)['dataFields'] as { name: string }[]).map((f) => f.name)).toEqual(['Arrival', 'Nights', 'Rate']);
  });

  it.each([
    ['en', 'Made by at least 1 process', 'Used by at least 1 process', 'Made by at least 0 processes'],
    ['es', 'Lo produce al menos 1 proceso', 'Lo usa al menos 1 proceso', 'Lo producen al menos 0 procesos'],
  ] as const)('says «at least» when some process cannot be read (%s)', async (locale, hace, usa, cero) => {
    setLocale(locale);
    const m = await montar(BOOKING, { ilegibles: 1 });
    expect(cuentas(m.host)).toEqual([hace, usa]);
    m.pintar({ indice: buildIndex(m.props.catalogo.objetos, []) });
    expect(cuentas(m.host)[0]).toBe(cero);
  });

  it.each([
    ['en', ['Made by no process', 'Used by no process'], ['Made by 2 processes', 'Used by 2 processes']],
    ['es', ['No lo produce ningún proceso', 'No lo usa ningún proceso'], ['Lo producen 2 procesos', 'Lo usan 2 procesos']],
  ] as const)('says none and the plural (%s)', async (locale, ninguno, dos) => {
    setLocale(locale);
    const procesos = [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }];
    const indice: CatalogIndex = {
      uses: { [`data-entity/${BOOKING}`]: procesos.flatMap(({ slug }) => (['uses:data-entity', 'makes:data-entity'] as const).map((relation) => ({ slug, element: 'Task', relation }))) },
      unresolved: [], procesos: new Map(),
    };
    const m = await montar(BOOKING, { procesos, indice });
    expect(cuentas(m.host)).toEqual(dos);
    m.pintar({ procesos: [] });
    expect(cuentas(m.host)).toEqual(ninguno);
  });

  it('says no number while the index is not ready', async () => {
    const m = await montar(BOOKING, { indice: 'pending' });
    expect(cuentas(m.host)).toEqual([]);
    expect(m.host.textContent).toContain('Reading the processes…');
    expect(m.host.textContent).not.toMatch(/Made by|Used by/);
    m.pintar({ indice: 'unavailable' });
    expect(m.host.textContent).toContain(en.catalogo.panel.noDisponible);
    expect(m.host.textContent).not.toMatch(/Made by|Used by/);
  });

  it('shows 100 processes at a time with the total', async () => {
    const doc = productMapsHotel();
    const procesos = Array.from({ length: 250 }, (_, i) => ({ slug: `p${i}`, id: `process-${i}`, name: `Process ${i}` }));
    const uso = (slug: string) => ({ slug, element: 'Task', relation: 'uses:data-entity' as const });
    const indice: CatalogIndex = { uses: { [`data-entity/${BOOKING}`]: procesos.map((p) => uso(p.slug)) }, unresolved: [], procesos: new Map() };
    const { host } = await montar(BOOKING, { procesos, indice }, doc);
    const L = en.panelObjeto;
    const cuantas = (): number => lista(host, L.procesos).querySelectorAll('li').length;
    const mas = (): HTMLButtonElement => [...lista(host, L.procesos).querySelectorAll('button')].find((b) => b.textContent!.startsWith('Show '))!;
    expect(cuentas(host)).toEqual(['Made by no process', 'Used by 250 processes']);
    expect(cuantas()).toBe(100);
    expect(host.textContent).toContain('100 of 250 shown');
    pulsar(mas());
    expect(cuantas()).toBe(200);
    expect(document.activeElement).toBe(mas());
    expect(mas().textContent).toBe('Show 50 more');
    pulsar(mas());
    expect(cuantas()).toBe(250);
    expect(mas()).toBeUndefined();
    expect(document.activeElement).toBe(boton(host, 'Open Process 200'));
  });

  it.each([
    ['the next one', 102, 'Open Process 101'],
    ['the row itself', 101, null],
  ])('after the last «more», a row without a button leaves the focus on %s', async (_, cuantos, abrir) => {
    const procesos = Array.from({ length: cuantos }, (_x, i) => ({ slug: `p${i}`, ...(i === 100 ? {} : { id: `process-${i}` }), name: `Process ${i}` }));
    const indice: CatalogIndex = { uses: { [`data-entity/${BOOKING}`]: procesos.map((p) => ({ slug: p.slug, element: 'Task', relation: 'uses:data-entity' as const })) }, unresolved: [], procesos: new Map() };
    const { host } = await montar(BOOKING, { procesos, indice });
    pulsar([...host.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Show '))!);
    const filaSuelta = lista(host, en.panelObjeto.procesos).querySelectorAll('li')[100]!;
    expect(document.activeElement).toBe(abrir === null ? filaSuelta : boton(host, abrir));
  });

  it('starts again at the first rows for another box', () => {
    const filas = Array.from({ length: 150 }, (_, i) => ({ clave: `${i}`, nombre: `Row ${i}`, relaciones: 'uses', enElMapa: false }));
    const host = document.body.appendChild(document.createElement('div'));
    raiz = createRoot(host);
    const pintar = (de: string): void => act(() => raiz!.render(<ListaDelMapa de={de} titulo="Rows" filas={filas} onPonerEnMapa={vi.fn()} onAbrir={vi.fn()} />));
    pintar('system/a');
    pulsar([...host.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Show '))!);
    expect(host.querySelectorAll('li')).toHaveLength(150);
    pintar('system/b');
    expect(host.querySelectorAll('li')).toHaveLength(100);
  });

  it('writes a box that is left, and says what it could not write when it goes', async () => {
    const borrador: { current: (() => string | null) | null } = { current: null };
    const onDescartado = vi.fn();
    const m = await montar(BOOKING, { borrador, onDescartado });
    const E = en.catalogo.panel.entidad;
    teclear(caja(m.host, E.campoNombre(1)), 'Arrival date');
    expect(hayBorradorPendiente()).toBe(true);
    act(() => { caja(m.host, E.campoNombre(1)).blur(); });
    expect(m.props.actualizar).toHaveBeenCalledOnce();
    expect(vi.mocked(m.props.actualizar).mock.calls[0]![1]).toMatchObject({ dataFields: [{ name: 'Arrival date' }, { name: 'Nights' }] });
    teclear(caja(m.host, E.campoNombre(null)), 'Rate');
    expect(borrador.current!()).toBe(E.campoNombre(null));
    act(() => raiz!.unmount());
    raiz = null;
    expect(onDescartado).toHaveBeenCalledExactlyOnceWith(E.campoNombre(null), 'Booking');
    expect(borrador.current).toBeNull();
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('keeps no typed text for another object', async () => {
    const m = await montar(BOOKING);
    teclear(caja(m.host, en.catalogo.panel.entidad.campoNombre(null)), 'Rate');
    m.pintar({ objeto: m.props.catalogo.objetos.find((o) => o.id === GUEST)! });
    expect(caja(m.host, en.catalogo.panel.entidad.campoNombre(null)).value).toBe('');
  });

  it('shows an object with a field it cannot read as it is, with no editor', async () => {
    const doc = productMapsHotel(undefined, product(BREAKFAST, 'Breakfast', 'not a list'));
    const { host } = await montar(BREAKFAST, {}, doc);
    expect(host.querySelector('input')).toBeNull();
    expect(host.textContent).toContain('"not a list"');
    expect(host.textContent).not.toContain(en.panelObjeto.cambiaCatalogo);
  });
});

describe('what the panel computes (#1258)', () => {
  /** Booking and Guest used and made by hand several times, by ids such as `constructor`. */
  const doc = (): ProjectDocument => productMapsHotel(
    undefined,
    entity('constructor', 'Constructor', undefined, { relatesTo: [{ ref: '__proto__' }, { ref: 'constructor' }, { ref: 'nobody' }] }),
    entity('__proto__', 'Proto'),
  );

  it('counts as the engine does for a map (`mapMadeBy`, `mapUsedBy`), from the same index', async () => {
    const d = productMapsHotel();
    const indice = await indiceDe(d);
    const usage = await usageIndex(d);
    let comparados = 0;
    for (const mapa of [DATA_MAP_ID, PRODUCT_MAP_ID]) {
      const relaciones = mapRelations(d, mapa, usage);
      for (const { target } of nodosDe(d, mapa)) {
        if (target === undefined || !('object' in target)) continue;
        const propios = procesosDelObjeto(indice, procesosDe(d), { type: target.type, id: target.object });
        expect(propios.filter((p) => p.filas.includes('makes')).length).toBe(mapMadeBy(relaciones, target.type, target.object));
        expect(propios.filter((p) => p.filas.includes('uses')).length).toBe(mapUsedBy(relaciones, target.type, target.object));
        const delMotor = relaciones.processes.get(`${target.type}/${target.object}`)!;
        expect(propios.map((p) => [p.slug, p.relaciones])).toEqual(delMotor.map((p) => [p.slug, p.relations]));
        comparados += 1;
      }
    }
    expect(comparados).toBe(5);
  });

  it('counts a process once however often it uses, and not one of which there is no document', () => {
    const uso = (slug: string, element: string, relation: 'uses:data-entity' | 'makes:data-entity' | 'uses:product') => ({ slug, element, relation });
    const indice: CatalogIndex = {
      uses: { 'data-entity/constructor': [uso('a', 'T1', 'uses:data-entity'), uso('a', 'T2', 'uses:data-entity'), uso('gone', 'T', 'makes:data-entity'), uso('b', 'T', 'uses:product'), { object: 'role/r', field: 'ownerRef' } as never] },
      unresolved: [], procesos: new Map(),
    };
    const procesos = [{ slug: 'b', name: 'B' }, { slug: 'a', name: 'A' }];
    expect(procesosDelObjeto(indice, procesos, { type: 'data-entity', id: 'constructor' })).toEqual([{ slug: 'a', name: 'A', filas: ['uses'], relaciones: ['uses:data-entity'] }]);
    expect(procesosDelObjeto(indice, procesos, { type: 'data-entity', id: '__proto__' })).toEqual([]);
  });

  it('gives the relations behind the rows of a document and a system (#1168)', () => {
    const de = (relation: 'documentRef' | 'input' | 'systemRef') => ({ slug: 'a', element: 'T', relation });
    const indice: CatalogIndex = { uses: { 'document/d': [de('input'), de('documentRef'), de('input')], 'system/s': [de('systemRef')] }, unresolved: [], procesos: new Map() };
    const procesos = [{ slug: 'a', name: 'A' }];
    expect(procesosDelObjeto(indice, procesos, { type: 'document', id: 'd' })[0]).toMatchObject({ filas: ['uses'], relaciones: ['documentRef', 'input'] });
    expect(procesosDelObjeto(indice, procesos, { type: 'system', id: 's' })[0]).toMatchObject({ filas: ['uses'], relaciones: ['systemRef'] });
  });

  it('names both sides of the relations between objects, ids such as `__proto__` included', () => {
    const d = doc();
    const de = (id: string) => objetosRelacionados(d.catalog!, nombrar(d, id)).map((r) => [r.objeto.id, r.relaciones.map((x) => x.sentido)]);
    expect(de('constructor')).toEqual([['__proto__', ['forward']], ['constructor', ['forward', 'backward']]]);
    expect(de('__proto__')).toEqual([['constructor', ['backward']]]);
    expect(de(GUEST)).toEqual([[BOOKING, ['backward']]]);
  });
});
