// @vitest-environment jsdom
/**
 * #1167: the app's one usage index: when the processes are read, what the catalog panel and the
 * map's views are told, and the wait of an export.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processesOf, withMaps, type ProjectDocument } from '@lila-modeler/engine/project';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { en as T } from '../strings.en';
import { useIndiceDeUsos, usaElIndice } from './useIndiceDeUsos';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

type Entrada = Parameters<typeof useIndiceDeUsos>[0];
const DOC = mapKindsHotel();
const APPS = DOC.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;

function entrada(doc: ProjectDocument = DOC, cambios: Partial<Entrada> = {}) {
  const exportar = vi.fn(async () => doc.model.xml);
  const e: Entrada = {
    catalogoAbierto: false, documento: doc, mapa: doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID), catalogo: doc.catalog,
    modelador: { exportar }, procesos: processesOf(doc), activo: 0, revision: 0, projectName: doc.name, proyecto: 1, ...cambios,
  };
  return { e, exportar };
}

let ultimo: ReturnType<typeof useIndiceDeUsos>;
function Sonda(props: { e: Entrada }): null {
  ultimo = useIndiceDeUsos(props.e);
  return null;
}
const pintar = (e: Entrada): Promise<void> => act(async () => root.render(<Sonda e={e} />));
const asentar = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const listas = () => {
  const r = ultimo.relaciones;
  if (r?.estado !== 'listas') throw new Error(`not ready: ${r?.estado}`);
  return r;
};

/** Billing with a model that cannot be read. */
function conIlegible(): ProjectDocument {
  return { ...DOC, processes: processesOf(DOC).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: `${p.model.xml}\0` } } : p)) } as ProjectDocument;
}

describe('when the processes are read', () => {
  it('not for a map without object boxes nor with the panel closed', async () => {
    const doc = hotelWithMapsDocument();
    const mapa = doc.maps!.find((m) => m.id === HOTEL_MAP_ID)!;
    expect(usaElIndice(mapa)).toBe(false);
    const { e, exportar } = entrada(doc, { mapa });
    await pintar(e);
    await asentar();
    expect(ultimo.relaciones).toBeUndefined();
    await expect(ultimo.paraExportar(doc, mapa)).resolves.toBeUndefined();
    expect(exportar).not.toHaveBeenCalled();
  });

  it('for a map with object boxes: the lines; a moved node reads nothing and changes nothing', async () => {
    const { e, exportar } = entrada();
    await pintar(e);
    await asentar();
    const antes = listas();
    expect(antes.relaciones.relations.map((r) => r.relation)).toEqual(['depends-on', 'uses']);
    expect(ultimo.indiceCatalogo).toBe('pending');
    const movido = { ...APPS, nodes: APPS.nodes.map((n) => ('faulty' in n ? n : { ...n, y: n.y + 1 })) };
    await pintar({ ...e, mapa: movido, documento: withMaps(DOC, [movido]) });
    await asentar();
    expect(listas()).toBe(antes);
    expect(exportar).toHaveBeenCalledTimes(1);
  });

  it('a catalog edit updates the lines without reading; a process edit reads again', async () => {
    const { e, exportar } = entrada();
    await pintar(e);
    await asentar();
    const catalogo = DOC.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, dependsOnRefs: [] } : o));
    await pintar({ ...e, catalogo, documento: { ...DOC, catalog: catalogo } });
    expect(listas().relaciones.relations.map((r) => r.relation)).toEqual(['uses']);
    expect(exportar).toHaveBeenCalledTimes(1);
    exportar.mockResolvedValue(DOC.model.xml.replace(`<lila:systemRef ref="${PROPERTY_SYSTEM}" />`, `<lila:systemRef ref="${PAYMENT_GATEWAY}" />`));
    await pintar({ ...e, revision: 1 });
    await asentar();
    expect(listas().relaciones.relations.map((r) => r.relation)).toEqual(['depends-on', 'uses']);
    expect(listas().relaciones.processes.get(`system/${PROPERTY_SYSTEM}`)).toEqual([]);
    expect(listas().relaciones.processes.get(`system/${PAYMENT_GATEWAY}`)).toHaveLength(1);
  });

  it('while the processes are read again the map says reading, never the old numbers with the new catalog', async () => {
    const { e, exportar } = entrada();
    await pintar(e);
    await asentar();
    let soltar!: (xml: string) => void;
    exportar.mockImplementation(() => new Promise<string>((ok) => { soltar = ok; }));
    const catalogo = DOC.catalog!.filter((o) => o.id !== PAYMENT_GATEWAY);
    await pintar({ ...e, revision: 1, catalogo, documento: { ...DOC, catalog: catalogo } });
    expect(ultimo.relaciones).toEqual({ estado: 'leyendo' });
    await act(async () => { soltar(DOC.model.xml); });
    await asentar();
    expect(listas().relaciones.relations.map((r) => r.relation)).toEqual(['uses']);
  });

  it('a new project name reads nothing when the project lists its processes', async () => {
    const { e, exportar } = entrada();
    await pintar(e);
    await asentar();
    const antes = listas();
    await pintar({ ...e, projectName: 'Another name' });
    expect(listas()).toBe(antes);
    expect(exportar).toHaveBeenCalledTimes(1);
  });

  it('an unreadable process: the map keeps the rest and names it; the catalog panel gets no answer', async () => {
    const doc = conIlegible();
    await pintar(entrada(doc, { catalogoAbierto: true }).e);
    await asentar();
    expect(listas().ilegibles).toEqual(['Billing']);
    expect(listas().relaciones.partial).toBe(true);
    expect(listas().relaciones.relations).toHaveLength(2);
    expect(ultimo.indiceCatalogo).toBe('unavailable');
  });

  it('the panel and the map share one read', async () => {
    const { e, exportar } = entrada(DOC, { catalogoAbierto: true });
    await pintar(e);
    await asentar();
    expect(typeof ultimo.indiceCatalogo).not.toBe('string');
    expect(listas().relaciones.relations).toHaveLength(2);
    expect(exportar).toHaveBeenCalledTimes(1);
  });
});

describe('an export before the index is ready', () => {
  async function pendiente() {
    let soltar!: (xml: string) => void;
    let fallar!: (e: Error) => void;
    const { e, exportar } = entrada();
    exportar.mockImplementation(() => new Promise<string>((ok, no) => { soltar = ok; fallar = no; }));
    await pintar(e);
    let resultado: unknown;
    const espera = ultimo.paraExportar(DOC, APPS).then((r) => (resultado = r), (error: Error) => (resultado = error));
    return { e, exportar, espera, soltar: () => soltar(DOC.model.xml), fallar: () => fallar(new Error('boom')), resultado: () => resultado };
  }

  it('waits for it, on the same read, and has the lines', async () => {
    const p = await pendiente();
    await asentar();
    expect(p.resultado()).toBeUndefined();
    p.soltar();
    await act(async () => { await p.espera; });
    expect((p.resultado() as { relations: unknown[] }).relations).toHaveLength(2);
    expect(p.exportar).toHaveBeenCalledTimes(1);
  });

  it('says so when the processes cannot be read', async () => {
    const p = await pendiente();
    p.fallar();
    await act(async () => { await p.espera; });
    expect((p.resultado() as Error).message).toBe(T.mapas.relaciones.noExportado('boom'));
    expect(ultimo.relaciones).toEqual({ estado: 'fallo' });
  });

  it('says so when the project was closed meanwhile', async () => {
    const p = await pendiente();
    const lento = p.soltar;
    await pintar({ ...p.e, proyecto: 2, mapa: undefined, documento: undefined });
    lento();
    await act(async () => { await p.espera; });
    expect((p.resultado() as Error).message).toBe(T.mapas.relaciones.noExportado(T.mapas.relaciones.proyectoCambiado));
  });
});
