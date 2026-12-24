// @vitest-environment jsdom
/**
 * #1168: the lists and the dependency editor of an object box, in the map node panel, with what the
 * shell gives it recorded. *Put on the map* on a real canvas is in `MapCanvas.modelling.test.tsx`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapRelations, processesOf, usageIndex, withMaps, type MapDocument, type MapNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { en } from '../strings.en';
import { MapNodePanel, type MapNodePanelProps } from './MapNodePanel';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const P = en.panelObjeto;
const DEPENDE = en.catalogo.panel.campos.dependsOnRefs;
const PMS = 'node-pms000000001';
const doc = mapKindsHotel();
const aplicaciones = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;

const listas = async (documento: ProjectDocument, mapa: MapDocument): Promise<RelacionesDelMapa> =>
  ({ estado: 'listas', relaciones: mapRelations(documento, mapa.id, await usageIndex(documento)), ilegibles: [] });

function acciones() {
  return {
    catalogo: { objetos: doc.catalog!, conCatalogo: true, crear: vi.fn(async () => null), adoptar: vi.fn(async () => null) },
    actualizar: vi.fn(async () => null), onPonerEnMapa: vi.fn((): string | null => null), onAbrir: vi.fn(), onDescartado: vi.fn(),
  };
}

async function pintar(seleccion: string, extra: Partial<MapNodePanelProps> = {}, documento = doc, mapa = aplicaciones): Promise<void> {
  const relaciones = 'relaciones' in extra ? extra.relaciones : await listas(documento, mapa);
  await act(async () => root.render(
    <MapNodePanel documento={documento} mapa={mapa} seleccion={[seleccion]} onNodo={() => false} onSeleccionar={() => false} onMapa={() => {}} {...extra} relaciones={relaciones} />));
}

const lista = (titulo: string): string[] | undefined => {
  const seccion = [...container.querySelectorAll('.panel-mapa-lista')].find((s) => s.querySelector('h3')!.textContent === titulo);
  return seccion && [...seccion.querySelectorAll('li')].map((li) => li.textContent!);
};
const boton = (nombre: string): HTMLButtonElement | null => container.querySelector(`button[aria-label="${nombre}"]`);
const pulsar = (nombre: string): Promise<void> => act(async () => boton(nombre)!.click());
const sinNodo = (id: string): MapDocument => ({ ...aplicaciones, nodes: aplicaciones.nodes.filter((n) => (n as MapNode).id !== id) });
/** The hotel with another system, so that there is one left to choose. */
const RESERVAS = { ...doc.catalog!.find((o) => o.id === PAYMENT_GATEWAY)!, id: 'booking-engine', name: 'Booking engine' };
const conReservas: ProjectDocument = { ...doc, catalog: [...doc.catalog!, RESERVAS] };
/** `conReservas` with the property system depending on `ids`. */
const depende = (...ids: string[]): ProjectDocument => ({
  ...conReservas, catalog: conReservas.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, dependsOnRefs: ids } : o)),
});
/** `acciones()` with the pickers reading `conReservas`. */
const conPicker = () => { const a = acciones(); return { ...a, catalogo: { ...a.catalogo, objetos: conReservas.catalog! } }; };
const campo = (n: number): HTMLInputElement | null => container.querySelector(`[aria-label="${DEPENDE} ${n}"]`);
async function teclear(texto: string, n = 1): Promise<HTMLInputElement> {
  const entrada = campo(n)!;
  await act(async () => {
    entrada.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(entrada, texto);
    entrada.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return entrada;
}
const anadirFila = (): Promise<void> => pulsar(en.catalogo.panel.listaAnadirA(DEPENDE));
const tecla = (entrada: HTMLInputElement, key: string): Promise<void> =>
  act(async () => { entrada.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });

describe('what relates to an object box (#1168)', () => {
  it('lists the processes with their relations and the objects of both sides, those on the map marked', async () => {
    const a = acciones();
    await pintar(PMS, a);
    expect(lista(P.procesos)).toEqual([`Check-inSystem${P.enElMapa}`]);
    expect(lista(P.relacionados)).toEqual([`Payment gatewaydepends on${P.enElMapa}`]);
    await pulsar(P.abrir('Check-in'));
    await pulsar(P.abrir('Payment gateway'));
    expect(a.onAbrir.mock.calls).toEqual([[{ process: 'process-h1chk1n0a2b3' }], [{ type: 'system', object: PAYMENT_GATEWAY }]]);
    await pintar('node-pay000000001', a);
    expect(lista(P.procesos)).toBeUndefined();
    expect(lista(P.relacionados)).toEqual([`Property systemneeded by${P.enElMapa}`]);
  });

  it('puts a listed process or object on the map, and says why when it cannot', async () => {
    const a = acciones();
    await pintar(PMS, a, doc, sinNodo('node-ch3ck1n00001'));
    await pulsar(P.ponerEnMapaDe('Check-in'));
    expect(a.onPonerEnMapa).toHaveBeenLastCalledWith({ process: 'process-h1chk1n0a2b3' });
    a.onPonerEnMapa.mockReturnValue('No room.');
    await pintar(PMS, a, doc, sinNodo('node-pay000000001'));
    await pulsar(P.ponerEnMapaDe('Payment gateway'));
    expect(a.onPonerEnMapa).toHaveBeenLastCalledWith({ type: 'system', object: PAYMENT_GATEWAY });
    expect(container.querySelector('.panel-mapa-aviso')!.textContent).toBe('No room.');
    // The button keeps the focus, though the canvas took the command.
    expect(document.activeElement).toBe(boton(P.ponerEnMapaDe('Payment gateway')));
    // An undo that takes a node away makes room: the refusal is stale.
    const menos = sinNodo('node-pay000000001');
    await pintar(PMS, a, doc, { ...menos, nodes: menos.nodes.filter((n) => (n as MapNode).id !== 'node-ch3ck1n00001') });
    expect(container.querySelector('.panel-mapa-aviso')).toBeNull();
  });

  it('puts nothing that is on the map already, and counts only a box of the same kind as its target', async () => {
    const a = acciones();
    await pintar(PMS, a);
    await pulsar(P.estaEnElMapa('Check-in'));
    expect(a.onPonerEnMapa).not.toHaveBeenCalled();
    // A process box that names the gateway does not stand for it.
    const raro = { ...aplicaciones, nodes: aplicaciones.nodes.map((n) => ((n as MapNode).id === 'node-pay000000001' ? { ...(n as MapNode), kind: 'process' as const } : n)) };
    await pintar(PMS, a, doc, raro);
    expect(boton(P.ponerEnMapaDe('Payment gateway'))).not.toBeNull();
  });

  it('says a relation once when two tokens have the same word', async () => {
    const r = await listas(doc, aplicaciones);
    if (r.estado !== 'listas') return;
    const slug = processesOf(doc).find((p) => p.name === 'Check-in')!.slug;
    await pintar(PMS, { ...acciones(), relaciones: { ...r, relaciones: { ...r.relaciones, processes: new Map([[`system/${PROPERTY_SYSTEM}`, [{ slug, relations: ['uses:product', 'uses:data-entity'] }]]]) } } });
    expect(lista(P.procesos)).toEqual([`Check-inUses${P.enElMapa}`]);
  });

  it('offers no object the kind of the map does not hold', async () => {
    const { kind: _k, ...deProcesos } = sinNodo('node-pay000000001');
    await pintar(PMS, acciones(), doc, deProcesos);
    expect(lista(P.relacionados)).toEqual(['Payment gatewaydepends on']);
    expect(lista(P.procesos)).toEqual([`Check-inSystem${P.enElMapa}`]);
  });

  it('has no list while the processes are read, and no button for a process without an id', async () => {
    await pintar(PMS, { ...acciones(), relaciones: { estado: 'leyendo' } });
    expect(lista(P.procesos)).toBeUndefined();
    expect(container.textContent).toContain(en.mapas.relaciones.leyendo);
    const sinId: ProjectDocument = { ...doc, processes: doc.processes!.map(({ id: _id, ...p }, i) => (i === 0 ? p : { ...p, id: _id! })) };
    const relaciones = await listas(doc, aplicaciones);
    if (relaciones.estado !== 'listas') return;
    const slug = doc.processes![0]!.slug;
    await pintar(PMS, {
      ...acciones(),
      relaciones: { ...relaciones, relaciones: { ...relaciones.relaciones, processes: new Map([[`system/${PROPERTY_SYSTEM}`, [{ slug, relations: ['systemRef'] }]]]) } },
    }, sinId);
    expect(lista(P.procesos)).toEqual([`${doc.processes![0]!.name}System`]);
  });

  it('says nothing of this for a process box, a placeholder, a group or a missing object, and nothing without the wiring', async () => {
    const roto = { ...doc, catalog: doc.catalog!.filter((o) => o.id !== PROPERTY_SYSTEM) };
    for (const [id, documento] of [['node-ch3ck1n00001', doc], ['node-l0yalty00001', doc], ['node-fr0nt0ff1c31', doc], [PMS, roto]] as const) {
      await pintar(id, acciones(), documento);
      expect(container.querySelector('.panel-mapa-lista, .panel-mapa-editor, .panel-mapa-numeros')).toBeNull();
    }
    await pintar(PMS);
    expect(container.querySelector('.panel-mapa-lista, .panel-mapa-editor')).toBeNull();
  });

  it('edits the dependencies with the editor of the form, saying that it changes the catalog', async () => {
    const a = acciones();
    await pintar(PMS, a);
    expect(container.textContent).toContain(P.cambiaCatalogo);
    await pulsar(en.catalogo.panel.listaQuitar(DEPENDE, 1));
    expect(a.actualizar).toHaveBeenCalledWith(doc.catalog!.find((o) => o.id === PROPERTY_SYSTEM), { dependsOnRefs: null });
    // A document has no such field.
    await pintar('node-r3g000000001', a, doc, doc.maps!.find((m) => m.name === 'Documents')!);
    expect(container.querySelector('.panel-mapa-editor')).toBeNull();
    expect(lista(P.procesos)).toEqual([`Check-inDocument${P.ponerEnMapa}`]);
  });

  it('says what was typed in the editor and neither chosen nor written, however it is left', async () => {
    const a = acciones();
    await pintar(PMS, a);
    let campo = await teclear('Book');
    await act(async () => campo.blur());
    expect(a.onDescartado.mock.calls).toEqual([[`${DEPENDE} 1`, 'Property system', expect.any(Function)]]);
    // Another selection takes the field away with the focus in it.
    await teclear('Booki');
    await pintar('node-l0yalty00001', a);
    expect(a.onDescartado).toHaveBeenCalledTimes(2);
    // Esc takes it back: nothing is lost.
    await pintar(PMS, a);
    campo = await teclear('Bo');
    await tecla(campo, 'Escape');
    await act(async () => campo.blur());
    expect(a.onDescartado).toHaveBeenCalledTimes(2);
    // Typed back to what it showed: nothing is lost either.
    await teclear('Pay');
    await teclear('Payment gateway');
    await act(async () => campo.blur());
    expect(a.onDescartado).toHaveBeenCalledTimes(2);
  });

  it('says it when the row goes with the panel still there (an undo, another list stored), then and once', async () => {
    const a = conPicker();
    const conUno = depende(PAYMENT_GATEWAY);
    await pintar(PMS, a, conUno);
    await anadirFila();
    await teclear('Zzz', 2);
    // The undo stores another list: the new row goes, and no blur says so.
    await pintar(PMS, a, depende());
    expect(campo(2)).toBeNull();
    expect(a.onDescartado.mock.calls).toEqual([[`${DEPENDE} 2`, 'Property system', expect.any(Function)]]);
    // Another one typed and chosen afterwards says nothing more.
    await anadirFila();
    await tecla(await teclear('Booking engine'), 'Enter');
    await pintar(PMS, a, depende('booking-engine'));
    await act(async () => campo(1)!.blur());
    expect(a.onDescartado).toHaveBeenCalledTimes(1);
    // Typed over a row that goes.
    await pintar(PMS, a, depende(PAYMENT_GATEWAY, 'booking-engine'));
    await teclear('Zz', 2);
    await pintar(PMS, a, conUno);
    expect(a.onDescartado.mock.calls[1]).toEqual([`${DEPENDE} 2`, 'Property system', expect.any(Function)]);
    // The «×» of the empty row rewrites nothing and starts the rows afresh.
    await anadirFila();
    await teclear('Zzz', 1);
    await pulsar(en.catalogo.panel.listaQuitar(DEPENDE, 2));
    expect(a.onDescartado).toHaveBeenCalledTimes(3);
  });

  it('does not count as lost a text that was chosen with Enter or a click', async () => {
    for (const elegir of [
      (entrada: HTMLInputElement) => tecla(entrada, 'Enter'),
      () => act(async () => container.querySelector<HTMLElement>('[role="option"]')!.click()),
    ]) {
      const a = conPicker();
      await pintar(PMS, a, depende(PAYMENT_GATEWAY));
      await anadirFila();
      const entrada = await teclear('Booking engine', 2);
      await elegir(entrada);
      expect(a.actualizar).toHaveBeenCalledWith(expect.anything(), { dependsOnRefs: [PAYMENT_GATEWAY, 'booking-engine'] });
      await pintar(PMS, a, depende(PAYMENT_GATEWAY, 'booking-engine'));
      await act(async () => entrada.blur());
      expect(a.onDescartado).not.toHaveBeenCalled();
      await pintar('node-l0yalty00001', a);
    }
  });

  it('gives back what an undo restores where a new one is being typed, and says the text is gone', async () => {
    const a = conPicker();
    await pintar(PMS, a, depende(PAYMENT_GATEWAY));
    await anadirFila();
    await teclear('Zzz', 2);
    await pintar(PMS, a, depende(PAYMENT_GATEWAY, 'booking-engine'));
    expect(campo(2)!.value).toBe('Booking engine');
    await tecla(campo(2)!, 'Enter');
    expect(a.actualizar).not.toHaveBeenCalled();
    expect(a.onDescartado).toHaveBeenCalledTimes(1);
  });

  it('does not count as lost the name just chosen, typed again in the same field', async () => {
    const a = conPicker();
    await pintar(PMS, a, depende());
    await anadirFila();
    const entrada = await teclear('Booking');
    await tecla(entrada, 'Enter');
    const conReserva = depende('booking-engine');
    await pintar(PMS, { ...a, catalogo: { ...a.catalogo, objetos: conReserva.catalog! } }, conReserva);
    await teclear('Booking enginex');
    await teclear('Booking engine');
    await act(async () => entrada.blur());
    expect(a.onDescartado).not.toHaveBeenCalled();
  });

  it('counts as lost the name of something the object refers to in another field', async () => {
    const a = acciones();
    const cajera = { type: 'role', id: 'role-cashier', name: 'Cashier', revision: 1 };
    const conDuena: ProjectDocument = { ...doc, catalog: [...doc.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, ownerRef: cajera.id } : o)), cajera] };
    await pintar(PMS, { ...a, catalogo: { ...a.catalogo, objetos: conDuena.catalog! } }, conDuena);
    await act(async () => (await teclear('Cashier')).blur());
    expect(a.onDescartado).toHaveBeenCalledTimes(1);
    expect(a.onDescartado.mock.calls[0]![2](conDuena.catalog)).toBe(false);
  });

  it('tells whether what was lost is listed after all', async () => {
    const a = conPicker();
    await pintar(PMS, a, depende());
    await anadirFila();
    await act(async () => (await teclear('booking engine')).blur());
    const [, , seAnadio] = a.onDescartado.mock.calls[0]!;
    expect(seAnadio(depende(PAYMENT_GATEWAY).catalog)).toBe(false);
    expect(seAnadio(depende('booking-engine').catalog)).toBe(true);
  });

  it('keeps typed text to its object', async () => {
    const a = acciones();
    await pintar(PMS, a, depende(PAYMENT_GATEWAY));
    await teclear('Zzz');
    // The same box, now standing for another system.
    const otro = { ...aplicaciones, nodes: aplicaciones.nodes.map((n) => ((n as MapNode).id === PMS ? { ...(n as MapNode), target: { type: 'system', object: RESERVAS.id } } : n)) };
    await pintar(PMS, a, depende(PAYMENT_GATEWAY), otro);
    expect(a.onDescartado.mock.calls).toEqual([[`${DEPENDE} 1`, 'Property system', expect.any(Function)]]);
    expect(container.querySelector<HTMLInputElement>('[role="combobox"]')?.value).not.toBe('Zzz');
  });

  it('shows 100 processes, then the next 100, with the total', async () => {
    const procesos = Array.from({ length: 249 }, (_, i) => ({ ...doc.processes![0]!, slug: `p-${i}`, id: `p-${i}`, name: `Process ${i}` }));
    const grande = withMaps({ ...doc, processes: [...doc.processes!, ...procesos] }, doc.maps!);
    const r = await listas(doc, aplicaciones);
    if (r.estado !== 'listas') return;
    const filas = [doc.process?.slug ?? 'hotel', ...procesos.map((p) => p.slug)].map((slug) => ({ slug, relations: ['systemRef'] }));
    await pintar(PMS, { ...acciones(), relaciones: { ...r, relaciones: { ...r.relaciones, processes: new Map([[`system/${PROPERTY_SYSTEM}`, filas]]) } } }, grande);
    expect(lista(P.procesos)).toHaveLength(100);
    expect(container.textContent).toContain(P.mostradas(100, filas.length));
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === P.mas(100))!.click());
    expect(lista(P.procesos)).toHaveLength(200);
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === P.mas(filas.length - 200))!.click());
    // The button went: the focus is on the first of the rows it added.
    expect(document.activeElement!.closest('li')).toBe(container.querySelectorAll('.panel-mapa-lista li')[200 + 1]);
  });
});
