// @vitest-environment jsdom
/**
 * #1168: the lists and the dependency editor of an object box, in the map node panel, with what the
 * shell gives it recorded. *Put on the map* on a real canvas is in `MapCanvas.modelling.test.tsx`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapRelations, usageIndex, withMaps, type MapDocument, type MapNode, type ProjectDocument } from '@lila-modeler/engine/project';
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
    const teclear = async (texto: string): Promise<HTMLInputElement> => {
      const campo = container.querySelector<HTMLInputElement>(`[aria-label="${DEPENDE} 1"]`)!;
      await act(async () => {
        campo.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, texto);
        campo.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return campo;
    };
    await pintar(PMS, a);
    let campo = await teclear('Book');
    await act(async () => campo.blur());
    expect(a.onDescartado.mock.calls).toEqual([[`${DEPENDE} 1`, 'Property system']]);
    // Another selection takes the field away with the focus in it.
    await teclear('Booki');
    await pintar('node-l0yalty00001', a);
    expect(a.onDescartado).toHaveBeenCalledTimes(2);
    // Esc takes it back: nothing is lost.
    await pintar(PMS, a);
    campo = await teclear('Bo');
    await act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await act(async () => campo.blur());
    expect(a.onDescartado).toHaveBeenCalledTimes(2);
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
  });
});
