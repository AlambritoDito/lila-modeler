// @vitest-environment jsdom
/**
 * #791: the read-only map view — the SVG of `renderMapSvg` in the theme's look, repainted on a
 * theme change, with zoom — and the order the app lists maps in (RM-02 § 1.1).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MapDocument, ProjectDocument } from '@lila-modeler/engine/project';
import { mapasEnOrden, MapView } from './MapView';
import { strFromU8, unzipSync } from 'fflate';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP_ID, hotelWithMaps, hotelWithMapsDocument, hotelWithMapsDrawn } from './maps.fixture';
import { en as T } from './strings.en';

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
  for (const v of ['--diagram-fill', '--diagram-stroke', '--diagram-label']) document.documentElement.style.removeProperty(v);
});

const mapaDe = (doc: ProjectDocument, id: string): MapDocument => doc.maps!.find((m) => m.id === id)!;
const tokens = (fill: string, stroke: string, label: string): void => {
  document.documentElement.style.setProperty('--diagram-fill', fill);
  document.documentElement.style.setProperty('--diagram-stroke', stroke);
  document.documentElement.style.setProperty('--diagram-label', label);
};
async function mostrar(doc: ProjectDocument, id: string, canvas: 'light' | 'dark' = 'light', tema: unknown = 1): Promise<void> {
  await act(async () => root.render(<MapView documento={doc} mapa={mapaDe(doc, id)} canvas={canvas} tema={tema} />));
}
const nodo = (id: string): Element => container.querySelector(`[data-map-node="${id}"]`)!;

describe('MapView', () => {
  it('draws the map read-only: the engine nodes in paint order, names from their targets, square corners', async () => {
    await mostrar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    expect(container.querySelector('h2')!.textContent).toBe('Hotel');
    expect([...container.querySelectorAll('[data-map-node]')].map((g) => g.getAttribute('data-map-node'))).toEqual([
      'node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001',
    ]);
    expect(['node-ch3ck1n00001', 'node-ch3ck0ut0001', 'node-b1ll1ng00001', 'node-arch1v300001'].map((id) => nodo(id).textContent))
      .toEqual(['Check-in', 'Check-out', 'Billing', 'Archive']);
    expect(container.querySelectorAll('rect').length).toBeGreaterThan(0);
    expect(container.querySelector('rect[rx]')).toBeNull();
    // The drawing is one image with a name, and nothing in it is editable.
    expect(container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe(T.mapas.dibujo('Hotel'));
    expect(container.querySelector('input, [contenteditable]')).toBeNull();
  });

  it('draws in the theme: the palette stroke of the canvas scheme, the resolved diagram tokens; a theme change repaints', async () => {
    tokens('#1E1B2B', '#E6E1F5', '#F2EEFF');
    const doc = hotelWithMapsDocument();
    await mostrar(doc, HOTEL_MAP_ID, 'dark', 'oscuro');
    // `Guest stay` is blue: the palette's dark stroke (RM-02 § 2.6); Check-in has no colour: the theme's fill.
    expect(nodo('node-c0r3gr0up001').querySelector('rect')!.getAttribute('stroke')).toBe('#64B5F6');
    expect(nodo('node-ch3ck1n00001').querySelector('rect')!.getAttribute('fill')).toBe('#1E1B2B');
    expect(nodo('node-ch3ck1n00001').querySelector('rect')!.getAttribute('stroke')).toBe('#E6E1F5');
    // The theme look draws no paper behind the map: the canvas colour shows through.
    expect(container.querySelector('svg > rect[fill="#FFFFFF"]')).toBeNull();

    tokens('#FFFFFF', '#2B2540', '#2B2540');
    await mostrar(doc, HOTEL_MAP_ID, 'light', 'claro');
    expect(nodo('node-ch3ck1n00001').querySelector('rect')!.getAttribute('fill')).toBe('#FFFFFF');
    expect(nodo('node-c0r3gr0up001').querySelector('rect')!.getAttribute('stroke')).not.toBe('#64B5F6');
  });

  it('zooms with + and −, as a transform of the drawing, and fit goes back to 100 % without a size', async () => {
    await mostrar(hotelWithMapsDocument(), BACK_OFFICE_MAP_ID);
    const dibujo = (): HTMLElement => container.querySelector<HTMLElement>('.mapa-dibujo')!;
    expect(dibujo().style.transform).toBe('scale(1)');
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.acercar}"]`)!.click());
    expect(dibujo().style.transform).toBe('scale(1.2)');
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.alejar}"]`)!.click());
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.alejar}"]`)!.click());
    expect(Number(/scale\(([^)]+)\)/.exec(dibujo().style.transform)![1])).toBeCloseTo(1 / 1.2);
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.ajustarPantalla}"]`)!.click());
    expect(dibujo().style.transform).toBe('scale(1)');
  });

  it('broken references are drawn broken, with the missing ids', async () => {
    await mostrar(hotelWithMapsDocument('broken'), 'map-br0k3nr3fs01');
    expect(nodo('node-m1ss1ngpr0c1').textContent).toContain('process-zz9m1ss1ng00');
    expect(nodo('node-m1ss1ngm4p01').textContent).toContain('map-n3w3rf0rm4t1');
    expect(nodo('node-m1ss1ngpr0c1').querySelector('rect')!.getAttribute('stroke-dasharray')).toBe('6 4');
  });

  it('a map the document does not hold says so instead of throwing', async () => {
    const doc = hotelWithMapsDocument();
    await act(async () => root.render(<MapView documento={doc} mapa={{ ...mapaDe(doc, HOTEL_MAP_ID), id: 'map-g0n3000000001' }} canvas="light" tema={1} />));
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(T.mapas.error('').trim());
  });
});

describe('mapasEnOrden (RM-02 § 1.1)', () => {
  it('lists by name, then id; excluded maps are not in the document', () => {
    expect(mapasEnOrden(hotelWithMapsDocument().maps).map((m) => m.name)).toEqual(['Back office', 'Hotel']);
    expect(mapasEnOrden(hotelWithMapsDocument('ids').maps).map((m) => m.name)).toEqual(['Back office', 'Constructor', 'Hotel']);
    expect(mapasEnOrden(hotelWithMapsDocument('broken').maps).map((m) => m.name)).toEqual(['Back office', 'Broken references', 'Hotel']);
    expect(mapasEnOrden(undefined)).toEqual([]);
  });

  it('compares code points, not UTF-16 units, and breaks a tie by id', () => {
    const m = (id: string, name: string): MapDocument => ({ formatVersion: 1, id, name, revision: 1, nodes: [], links: [] } as unknown as MapDocument);
    // U+FF5E sorts before U+1F600 by code point; as UTF-16 units (0xFF5E against 0xD83D) it would not.
    expect(mapasEnOrden([m('b', '\u{1F600}'), m('a', '～'), m('d', 'Same'), m('c', 'Same')]).map((x) => x.id)).toEqual(['c', 'd', 'a', 'b']);
  });
});

describe('maps.fixture', () => {
  it('hotelWithMapsDrawn lays out every process model and leaves every other entry as hotelWithMaps wrote it', async () => {
    const crudo = unzipSync(hotelWithMaps('ids'));
    const dibujado = unzipSync(await hotelWithMapsDrawn('ids'));
    expect(Object.keys(dibujado)).toEqual(Object.keys(crudo));
    for (const [nombre, bytes] of Object.entries(dibujado)) {
      if (nombre.endsWith('/model.bpmn')) {
        expect(strFromU8(crudo[nombre]!), nombre).not.toContain('BPMNShape');
        expect(strFromU8(bytes), nombre).toContain('BPMNShape');
      } else expect(bytes, nombre).toEqual(crudo[nombre]);
    }
  });
});
