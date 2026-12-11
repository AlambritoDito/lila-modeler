/**
 * #794: the canvas's geometry written over the read map (`exportMap.ts`): round trips of every
 * fixture map, array order, rounding on edit (§ 2.2), unknown fields and faulty items in place
 * (§ 2.5, § 8.2), waypoints.
 */
import { describe, expect, it } from 'vitest';
import { serializeMap, type MapDocument, type MapLink, type MapNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP, HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { BACK_OFFICE_CANONICAL, BROKEN_MAP, CONSTRUCTOR_MAP } from '../../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { exportMap, type GeometriaDelLienzo } from './exportMap';
import { elementosDelMapa, idDelMapa } from './importMap';

const mapaDe = (doc: ProjectDocument, id: string): MapDocument => doc.maps!.find((m) => m.id === id)!;
/** The geometry the canvas holds right after importing `mapa`. */
function geometria(mapa: MapDocument): { rectangulos: Map<string, { x: number; y: number; width: number; height: number }>; interiores: Map<string, { x: number; y: number }[]> } {
  const { figuras, conexiones } = elementosDelMapa(mapa);
  return {
    rectangulos: new Map(figuras.map((f) => [idDelMapa(f.id), { x: f.x, y: f.y, width: f.width, height: f.height }])),
    interiores: new Map(conexiones.map((c) => [idDelMapa(c.id), c.waypoints.slice(1, -1)])),
  };
}

describe('exportMap', () => {
  for (const [variante, id, texto] of [[undefined, HOTEL_MAP_ID, HOTEL_MAP], ['broken', 'map-br0k3nr3fs01', BROKEN_MAP], ['ids', 'constructor', CONSTRUCTOR_MAP]] as const) {
    it(`${id}: the untouched canvas writes the read text back, every item the same object`, () => {
      const mapa = mapaDe(hotelWithMapsDocument(variante), id);
      const salida = exportMap(mapa, geometria(mapa));
      expect(salida).not.toBe(mapa);
      salida.nodes.forEach((n, i) => expect(n).toBe(mapa.nodes[i]));
      salida.links.forEach((l, i) => expect(l).toBe(mapa.links[i]));
      expect(serializeMap(salida)).toBe(texto);
    });
  }

  it('Back office: every coordinate rounded, unknown members in their order', () => {
    const mapa = mapaDe(hotelWithMapsDocument(), BACK_OFFICE_MAP_ID);
    const salida = exportMap(mapa, geometria(mapa));
    expect((salida.nodes[0] as MapNode).x).toBe(81);
    expect(salida.nodes[1]).toBe(mapa.nodes[1]);
    expect(salida.unknownFields).toBe(mapa.unknownFields);
    expect(serializeMap(salida)).toBe(BACK_OFFICE_CANONICAL);
  });

  it('a moved node, sizes that round to 0, the read revision; faulty items stay where they were', () => {
    const mapa = mapaDe(hotelWithMapsDocument('broken'), 'map-br0k3nr3fs01');
    const g = geometria(mapa);
    g.rectangulos.set('node-ch1ld0000001', { x: 20.4, y: 140.6, width: 0.3, height: 59.5 });
    const salida = exportMap(mapa, g);
    expect(salida.revision).toBe(mapa.revision);
    expect(salida.nodes[4]).toEqual({ ...(mapa.nodes[4] as MapNode), x: 20, y: 141, width: 1, height: 60 });
    expect(salida.nodes[7]).toBe(mapa.nodes[7]);
    expect(salida.nodes.map((n) => ('id' in n ? n.id : null))).toEqual(mapa.nodes.map((n) => ('id' in n ? n.id : null)));
  });

  it('waypoints: rounded, unknown fields of the waypoint at the same index kept, absent stays absent', () => {
    const enlace = (waypoints?: MapLink['waypoints']): MapLink => ({ id: 'link-w4yp01nt0001', kind: 'flow', from: 'node-a', to: 'node-b', ...(waypoints ? { waypoints } : {}) });
    const nodo = (id: string, x: number): MapNode => ({ id, kind: 'process', x, y: 0, width: 10, height: 10 });
    const base = (l: MapLink): MapDocument => ({ formatVersion: 1, id: 'map-w', name: 'W', revision: 4, nodes: [nodo('node-a', 0), nodo('node-b', 100)], links: [l] });
    const sin = base(enlace());
    const vacia: GeometriaDelLienzo = { rectangulos: new Map(), interiores: new Map([['link-w4yp01nt0001', []]]) };
    expect(exportMap(sin, vacia).links[0]).toBe(sin.links[0]);
    const con = base(enlace([{ x: 50, y: 5, unknownFields: [['tag', '"t"']] }]));
    const movida: GeometriaDelLienzo = { rectangulos: new Map(), interiores: new Map([['link-w4yp01nt0001', [{ x: 50.6, y: 5.2 }]]]) };
    expect((exportMap(con, movida).links[0] as MapLink).waypoints).toEqual([{ x: 51, y: 5, unknownFields: [['tag', '"t"']] }]);
  });
});
