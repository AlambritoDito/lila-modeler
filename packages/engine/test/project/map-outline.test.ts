/**
 * `mapOutline` (RM-02 § 11; #783): the map as a nested list in reading order, on the Hotel maps of
 * #775.
 */
import { describe, expect, it } from 'vitest';

import { decodeLilaArchive, mapOutline, MapError, withMaps, type MapDocument } from '../../src/project/index.js';
import { HOTEL_MAP_ID, hotelWithMaps } from './fixtures/maps-hotel.js';

const documentOf = (variant?: Parameters<typeof hotelWithMaps>[0]) => decodeLilaArchive(hotelWithMaps(variant)).document;

describe('mapOutline', () => {
  it('lists the Hotel map: groups with their category and children, the label, then the link', () => {
    expect(mapOutline(documentOf(), HOTEL_MAP_ID)).toEqual([
      {
        kind: 'group',
        id: 'node-m4n4g3m3nt01',
        name: 'Management',
        category: 'management',
        children: [{ kind: 'process', id: 'node-pl4nn1ng0001', name: 'Plan the season' }],
      },
      {
        kind: 'group',
        id: 'node-c0r3gr0up001',
        name: 'Guest stay',
        category: 'core',
        children: [
          { kind: 'process', id: 'node-ch3ck1n00001', name: 'Check-in', target: { kind: 'process', id: 'process-h1chk1n0a2b3', resolved: true } },
          { kind: 'process', id: 'node-ch3ck0ut0001', name: 'Check-out', target: { kind: 'process', id: 'process-h3chk0ut6d7e', resolved: true } },
        ],
      },
      {
        kind: 'group',
        id: 'node-supp0rt00001',
        name: 'Support',
        category: 'support',
        children: [
          { kind: 'process', id: 'node-b1ll1ng00001', name: 'Billing', target: { kind: 'process', id: 'process-h2b1ll1ng4c5', resolved: true } },
          { kind: 'process', id: 'node-arch1v300001', name: 'Archive', target: { kind: 'process', id: 'process-h4arch1v8f9g', resolved: true } },
          { kind: 'process', id: 'node-b4ck0ff1c301', name: 'Back office', target: { kind: 'map', id: 'map-b4ck0ff1c3x9', resolved: true } },
        ],
      },
      { kind: 'label', id: 'node-n0t3l4b3l001', text: 'Draft for the 2027 season' },
      { id: 'link-1n2out000001', from: { id: 'node-ch3ck1n00001', name: 'Check-in' }, to: { id: 'node-ch3ck0ut0001', name: 'Check-out' }, name: 'guest stays' },
    ]);
  });

  it('an unknown category is absent', () => {
    const support = mapOutline(documentOf('values'), HOTEL_MAP_ID)[2]!;
    expect(support).toMatchObject({ kind: 'group', name: 'Support' });
    expect('category' in support).toBe(false);
  });

  it('reads top to bottom, then left to right, ties by array order', () => {
    const map: MapDocument = {
      formatVersion: 1,
      id: 'map-r34d1ng00001',
      name: 'Reading',
      revision: 1,
      nodes: [
        { id: 'node-c', kind: 'process', name: 'C', x: 300, y: 100, width: 10, height: 10 },
        { id: 'node-b', kind: 'process', name: 'B', x: 0, y: 100, width: 10, height: 10 },
        { id: 'node-a', kind: 'process', name: 'A', x: 500, y: 0, width: 10, height: 10 },
        { id: 'node-d1', kind: 'label', name: 'D1', x: 300, y: 100, width: 10, height: 10 },
      ],
      links: [{ id: 'link-1', kind: 'flow', from: 'node-a', to: 'node-a' }],
    };
    const outline = mapOutline(withMaps(documentOf(), [map]), map.id);
    expect(outline.map((item) => item.id)).toEqual(['node-a', 'node-b', 'node-c', 'node-d1']);
  });

  it('shows broken targets by their id and skips links that cannot be drawn between their ends', () => {
    const outline = mapOutline(documentOf('broken'), 'map-br0k3nr3fs01');
    expect(outline[0]).toEqual({ kind: 'process', id: 'node-m1ss1ngpr0c1', name: 'process-zz9m1ss1ng00', target: { kind: 'process', id: 'process-zz9m1ss1ng00', resolved: false } });
    expect(outline.some((item) => 'from' in item)).toBe(false);
    // A and B are on a parent cycle: both top level; Child keeps A.
    const groups = outline.filter((item) => 'kind' in item && item.kind === 'group');
    expect(groups.map((g) => [g.id, 'children' in g ? g.children.map((c) => c.id) : []])).toEqual([
      ['node-gr0upa000001', ['node-ch1ld0000001']],
      ['node-gr0upb000001', []],
    ]);
  });

  it('throws LILA-NO-MAP for an unknown or excluded map', () => {
    const document = documentOf('ids');
    for (const id of ['toString', '__proto__', 'map-n0thing00001']) expect(() => mapOutline(document, id)).toThrow(MapError);
    expect(mapOutline(document, 'constructor')).toEqual([{ kind: 'process', id: 'constructor', name: 'constructor', target: { kind: 'process', id: 'constructor', resolved: false } }]);
  });
});
