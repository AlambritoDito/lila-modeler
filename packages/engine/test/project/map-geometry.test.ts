/**
 * The geometry of a map (RM-02 §§ 2.2, 2.3, 2.4, 8.2; #783): effective parents, paint order, the
 * link path rules one by one, and `resolveMapTarget`. Shared by the renderer, the outline and the
 * lint (#776).
 */
import { describe, expect, it } from 'vitest';

import {
  decodeLilaArchive,
  linkPath,
  MAP_LINKS,
  MAP_NODES,
  mapGeometry,
  mapOf,
  MapError,
  processesOf,
  resolveMapTarget,
  type MapDocument,
  type MapLink,
  type MapNode,
} from '../../src/project/index.js';
import { HOTEL_MAP_ID, hotelWithMaps } from './fixtures/maps-hotel.js';

const box = (x: number, y: number, width: number, height: number): MapNode => ({ id: `node-${x}-${y}`, kind: 'process', x, y, width, height });

function mapWith(nodes: MapDocument['nodes'], links: MapDocument['links'] = []): MapDocument {
  return { formatVersion: 1, id: 'map-t3st00000001', name: 'Test', revision: 1, nodes, links };
}

const group = (id: string, parent?: string): MapNode => ({ id, kind: 'group', x: 0, y: 0, width: 100, height: 100, ...(parent !== undefined ? { parent } : {}) });

describe('linkPath (§ 2.4)', () => {
  const a = { x: 0, y: 0, width: 100, height: 60 }; // centre (50,30)
  const b = { x: 300, y: 0, width: 100, height: 60 }; // centre (350,30)

  it('meets the borders on the line between the centres', () => {
    expect(linkPath(a, b, [])).toEqual({ points: [{ x: 100, y: 30 }, { x: 300, y: 30 }] });
  });

  it('rule 1: a group and a node inside it are not joined', () => {
    const outer = { x: 0, y: 0, width: 400, height: 200 };
    const inner = { x: 40, y: 40, width: 100, height: 60 };
    expect(linkPath(outer, inner, [])).toEqual({ notDrawn: 'contains' });
    expect(linkPath(inner, outer, [])).toEqual({ notDrawn: 'contains' });
  });

  it('rule 2: a waypoint on the centre of `from` (or of `to`) leaves no direction', () => {
    expect(linkPath(a, b, [{ x: 50, y: 30 }])).toEqual({ notDrawn: 'no-direction' });
    expect(linkPath(a, b, [{ x: 200, y: 200 }, { x: 350, y: 30 }])).toEqual({ notDrawn: 'no-direction' });
  });

  it('rule 3: a waypoint inside the `to` box is kept as stored', () => {
    // S leaves `a` towards (320,10); E leaves `b` from its centre away from (320,10), on the far side.
    const path = linkPath(a, b, [{ x: 320, y: 10 }]);
    expect(path).toEqual({ points: [{ x: 100, y: 30 - (20 * 50) / 270 }, { x: 320, y: 10 }, { x: 350 + (-30 * 30) / 20, y: 0 }] });
  });

  it('rule 4: overlapping boxes with no waypoint leave nothing to draw', () => {
    const left = { x: 0, y: 0, width: 100, height: 60 };
    const right = { x: 60, y: 0, width: 100, height: 60 }; // centres (50,30) and (110,30)
    expect(linkPath(left, right, [])).toEqual({ notDrawn: 'overlap' });
  });

  it('goes through a corner when the line is the diagonal', () => {
    expect(linkPath(a, { x: 200, y: 120, width: 100, height: 60 }, [])).toEqual({ points: [{ x: 100, y: 60 }, { x: 200, y: 120 }] });
  });
});

describe('effective parents and paint order (§§ 2.2, 8.2)', () => {
  it('ignores a missing, faulty, non-group, link, self or cyclic parent; a node below a cycle keeps its own', () => {
    const map = mapWith(
      [
        group('node-g1'),
        { ...box(1, 1, 10, 10), id: 'node-missing', parent: 'node-nothing' },
        { ...box(2, 2, 10, 10), id: 'node-onfaulty', parent: 'node-faulty' },
        { faulty: true, id: 'node-faulty', source: '{"id":"node-faulty"}' },
        { ...box(3, 3, 10, 10), id: 'node-onprocess', parent: 'node-missing' },
        { ...box(4, 4, 10, 10), id: 'node-onlink', parent: 'link-l1' },
        { ...box(5, 5, 10, 10), id: 'node-self', parent: 'node-self' },
        group('node-c1', 'node-c3'),
        group('node-c2', 'node-c1'),
        group('node-c3', 'node-c2'),
        group('node-below', 'node-c1'),
        { ...box(6, 6, 10, 10), id: 'node-kept', parent: 'node-g1' },
      ],
      [{ id: 'link-l1', kind: 'flow', from: 'node-g1', to: 'node-kept' }],
    );
    const geometry = mapGeometry(map);
    expect([...geometry.parents]).toEqual([
      ['node-below', 'node-c1'],
      ['node-kept', 'node-g1'],
    ]);
    expect(geometry.paintOrder.map((n) => n.id)).toEqual([
      'node-g1', 'node-kept', 'node-missing', 'node-onfaulty', 'node-onprocess', 'node-onlink', 'node-self', 'node-c1', 'node-below', 'node-c2', 'node-c3',
    ]);
  });

  it('paints a child that precedes its parent above the parent', () => {
    const map = mapWith([{ ...box(0, 0, 10, 10), id: 'node-child', parent: 'node-g' }, group('node-other'), group('node-g')]);
    expect(mapGeometry(map).paintOrder.map((n) => n.id)).toEqual(['node-other', 'node-g', 'node-child']);
  });

  it('the Hotel map: depth-first, roots in array order', async () => {
    const { document } = decodeLilaArchive(hotelWithMaps());
    const geometry = mapGeometry(mapOf(document, HOTEL_MAP_ID));
    expect(geometry.paintOrder.map((n) => n.id)).toEqual([
      'node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001',
    ]);
    expect(geometry.links.map(({ link, path }) => [link.id, path])).toEqual([['link-1n2out000001', { points: [{ x: 240, y: 270 }, { x: 320, y: 270 }] }]]);
  });

  it('a link to a label, to itself or to a missing node is not drawn (`end`)', () => {
    const label: MapNode = { id: 'node-l', kind: 'label', name: 'Note', x: 500, y: 0, width: 50, height: 20 };
    const links: MapLink[] = [
      { id: 'link-a', kind: 'flow', from: 'node-p', to: 'node-l' },
      { id: 'link-b', kind: 'flow', from: 'node-p', to: 'node-p' },
      { id: 'link-c', kind: 'flow', from: 'node-p', to: 'node-gone' },
    ];
    const geometry = mapGeometry(mapWith([{ ...box(0, 0, 10, 10), id: 'node-p' }, label], links));
    expect(geometry.links.map((l) => l.path)).toEqual([{ notDrawn: 'end' }, { notDrawn: 'end' }, { notDrawn: 'end' }]);
  });

  it('is linear: a 2,000-deep parent chain, one 2,000-node parent cycle and 4,000 links at the bounds', () => {
    const chain: MapNode[] = Array.from({ length: MAP_NODES / 2 }, (_, i) => group(`node-a${i}`, i === 0 ? undefined : `node-a${i - 1}`));
    const cycle: MapNode[] = Array.from({ length: MAP_NODES / 2 }, (_, i) => group(`node-b${i}`, `node-b${(i + 1) % (MAP_NODES / 2)}`));
    const links: MapLink[] = Array.from({ length: MAP_LINKS }, (_, i) => ({
      id: `link-${i}`,
      kind: 'flow',
      from: `node-a${i % 1000}`,
      to: `node-b${(i * 7) % 1000}`,
      waypoints: [{ x: 5000, y: i }],
    }));
    const started = performance.now();
    const geometry = mapGeometry(mapWith([...chain, ...cycle], links));
    expect(performance.now() - started).toBeLessThan(5000);
    expect(geometry.parents.size).toBe(MAP_NODES / 2 - 1);
    expect(geometry.paintOrder).toHaveLength(MAP_NODES);
    expect(geometry.paintOrder.slice(0, 3).map((n) => n.id)).toEqual(['node-a0', 'node-a1', 'node-a2']);
  });
});

describe('resolveMapTarget (§ 2.3)', () => {
  const { document } = decodeLilaArchive(hotelWithMaps('broken'));

  it('resolves a manifest process id and a loaded map, with their current names', () => {
    const checkIn = processesOf(document).find((p) => p.id === 'process-h1chk1n0a2b3')!;
    expect(resolveMapTarget(document, { process: 'process-h1chk1n0a2b3' })).toEqual({ kind: 'process', id: 'process-h1chk1n0a2b3', resolved: true, name: checkIn.name });
    expect(resolveMapTarget(document, { map: 'map-b4ck0ff1c3x9' })).toEqual({ kind: 'map', id: 'map-b4ck0ff1c3x9', resolved: true, name: 'Back office' });
  });

  it('a missing id, an excluded map and a string outside the grammar do not resolve', () => {
    expect(resolveMapTarget(document, { process: 'process-zz9m1ss1ng00' })).toEqual({ kind: 'process', id: 'process-zz9m1ss1ng00', resolved: false });
    expect(resolveMapTarget(document, { map: 'map-n3w3rf0rm4t1' })).toEqual({ kind: 'map', id: 'map-n3w3rf0rm4t1', resolved: false });
    expect(resolveMapTarget(document, { process: 'Process_1' })).toEqual({ kind: 'process', id: 'Process_1', resolved: false });
    for (const id of ['constructor', 'toString', '__proto__']) {
      expect(resolveMapTarget(document, { process: id }).resolved).toBe(false);
      expect(resolveMapTarget(document, { map: id }).resolved).toBe(false);
    }
  });

  it('mapOf throws LILA-NO-MAP for an unknown or excluded map', () => {
    for (const id of ['map-n3w3rf0rm4t1', 'map-nothing', 'toString', '__proto__']) {
      let error: unknown;
      try {
        mapOf(document, id);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(MapError);
      expect((error as MapError).code).toBe('LILA-NO-MAP');
      expect((error as MapError).details).toEqual({ map: id });
    }
  });
});
