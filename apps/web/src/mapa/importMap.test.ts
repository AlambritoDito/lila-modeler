/**
 * #794: what the map canvas holds for a map (`importMap.ts`): nodes in paint order under their
 * effective parents, faulty items left out, links along the § 2.4 path, canvas ids that cannot
 * collide with `Object.prototype`.
 */
import { describe, expect, it } from 'vitest';
import { mapGeometry, type MapDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { elementosDelMapa, idDelMapa, trazado } from './importMap';

const mapaDe = (doc: ProjectDocument, id: string): MapDocument => doc.maps!.find((m) => m.id === id)!;

describe('elementosDelMapa', () => {
  it('Hotel: shapes in paint order, each under its group; the link along the § 2.4 path', () => {
    const { figuras, conexiones } = elementosDelMapa(mapaDe(hotelWithMapsDocument(), HOTEL_MAP_ID));
    expect(figuras.map((f) => [idDelMapa(f.id), f.padre === undefined ? null : idDelMapa(f.padre)])).toEqual([
      ['node-m4n4g3m3nt01', null], ['node-pl4nn1ng0001', 'node-m4n4g3m3nt01'], ['node-c0r3gr0up001', null],
      ['node-ch3ck1n00001', 'node-c0r3gr0up001'], ['node-ch3ck0ut0001', 'node-c0r3gr0up001'], ['node-supp0rt00001', null],
      ['node-b1ll1ng00001', 'node-supp0rt00001'], ['node-arch1v300001', 'node-supp0rt00001'], ['node-b4ck0ff1c301', 'node-supp0rt00001'],
      ['node-n0t3l4b3l001', null],
    ]);
    expect(conexiones.map((c) => [c.id, c.origen, c.destino, c.waypoints])).toEqual([
      ['l:link-1n2out000001', 'n:node-ch3ck1n00001', 'n:node-ch3ck0ut0001', [{ x: 240, y: 270 }, { x: 320, y: 270 }]],
    ]);
  });

  it('Back office: the fraction as read, nothing rounded', () => {
    const { figuras } = elementosDelMapa(mapaDe(hotelWithMapsDocument(), BACK_OFFICE_MAP_ID));
    expect(figuras.map((f) => [f.x, f.y])).toEqual([[80.5, 40], [80, 120]]);
  });

  it('Broken references: the parent cycle as roots, the repeated id and the link to a label left out', () => {
    const mapa = mapaDe(hotelWithMapsDocument('broken'), 'map-br0k3nr3fs01');
    const { figuras, conexiones } = elementosDelMapa(mapa);
    expect(figuras.map((f) => idDelMapa(f.id))).toEqual(mapGeometry(mapa).paintOrder.map((n) => n.id));
    expect(figuras.filter((f) => f.id === 'n:node-m1ss1ngpr0c1')).toHaveLength(1);
    expect(figuras.find((f) => f.id === 'n:node-gr0upa000001')!.padre).toBeUndefined();
    expect(figuras.find((f) => f.id === 'n:node-gr0upb000001')!.padre).toBeUndefined();
    expect(figuras.find((f) => f.id === 'n:node-ch1ld0000001')!.padre).toBe('n:node-gr0upa000001');
    expect(conexiones).toEqual([]);
  });

  it('ids: `constructor` becomes `n:constructor` on the canvas', () => {
    const { figuras } = elementosDelMapa(mapaDe(hotelWithMapsDocument('ids'), 'constructor'));
    expect(figuras.map((f) => f.id)).toEqual(['n:constructor']);
    expect(idDelMapa(figuras[0]!.id)).toBe('constructor');
  });
});

describe('trazado', () => {
  it('the § 2.4 path when drawn; through the centres, waypoints kept, when not', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 };
    expect(trazado(a, { x: 200, y: 0, width: 100, height: 100 }, [])).toEqual({ puntos: [{ x: 100, y: 50 }, { x: 200, y: 50 }], dibujado: true });
    expect(trazado(a, { x: 10, y: 10, width: 20, height: 20 }, [{ x: 7, y: 8 }])).toEqual({ puntos: [{ x: 50, y: 50 }, { x: 7, y: 8 }, { x: 20, y: 20 }], dibujado: false });
  });
});
