/**
 * `mapOutline` (RM-02 § 11; #783): the map as a nested list in reading order, on the Hotel maps of
 * #775.
 */
import { describe, expect, it } from 'vitest';

import { decodeLilaArchive, mapOutline, mapRelations, MapError, usageIndex, withMaps, type MapDocument, type MapNode } from '../../src/project/index.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM, REGISTRATION_CARD } from './fixtures/map-kinds-hotel.js';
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

describe('object nodes (RM-07 § 13, #1154)', () => {
  it('are listed among the others: the target with its type, none for a placeholder', () => {
    const document = mapKindsHotel();
    expect(mapOutline(document, APPLICATIONS_MAP_ID)).toEqual([
      {
        kind: 'group',
        id: 'node-fr0nt0ff1c31',
        name: 'Front office',
        children: [
          { kind: 'object', id: 'node-pms000000001', name: 'Property system', target: { type: 'system', id: PROPERTY_SYSTEM, resolved: true } },
          { kind: 'process', id: 'node-ch3ck1n00001', name: 'Check-in', target: { kind: 'process', id: 'process-h1chk1n0a2b3', resolved: true } },
        ],
      },
      { kind: 'object', id: 'node-pay000000001', name: 'Payment gateway', target: { type: 'system', id: PAYMENT_GATEWAY, resolved: true } },
      { kind: 'object', id: 'node-l0yalty00001', name: 'Loyalty app (not chosen yet)' },
    ]);
    expect(mapOutline(document, DOCUMENTS_MAP_ID)).toEqual([
      { kind: 'object', id: 'node-r3g000000001', name: 'Registration card', target: { type: 'document', id: REGISTRATION_CARD, resolved: true } },
    ]);
  });

  it('a target that does not resolve says so', () => {
    const map: MapDocument = {
      formatVersion: 1, id: 'map-a', name: 'A', revision: 1, links: [],
      nodes: [{ id: 'node-a', kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object: 'system-h0gh0st0000x' } }],
    };
    expect(mapOutline(mapKindsHotel([map]), 'map-a')).toEqual([
      { kind: 'object', id: 'node-a', name: 'system-h0gh0st0000x', target: { type: 'system', id: 'system-h0gh0st0000x', resolved: false } },
    ]);
  });
});

describe('relations (RM-07 §§ 4.4, 13, #1160)', () => {
  it('follow the links, one item each, and an object says how many processes use it', async () => {
    const document = mapKindsHotel();
    const relations = mapRelations(document, APPLICATIONS_MAP_ID, await usageIndex(document));
    const outline = mapOutline(document, APPLICATIONS_MAP_ID, { relations });
    const system = { type: 'system', resolved: true };
    expect(outline.slice(1)).toEqual([
      { kind: 'object', id: 'node-pay000000001', name: 'Payment gateway', target: { ...system, id: PAYMENT_GATEWAY }, usedBy: 0 },
      { kind: 'object', id: 'node-l0yalty00001', name: 'Loyalty app (not chosen yet)' },
      { relation: 'depends-on', from: { id: 'node-pms000000001', name: 'Property system' }, to: { id: 'node-pay000000001', name: 'Payment gateway' }, drawn: true },
      { relation: 'uses', from: { id: 'node-ch3ck1n00001', name: 'Check-in' }, to: { id: 'node-pms000000001', name: 'Property system' }, drawn: true },
    ]);
    expect(outline[0]).toMatchObject({ children: [{ id: 'node-pms000000001', usedBy: 1 }, { id: 'node-ch3ck1n00001' }] });
    // Without the relations, as before.
    expect(JSON.stringify(mapOutline(document, APPLICATIONS_MAP_ID))).not.toMatch(/usedBy|"relation"/);
  });

  it('lists a relation that has no line, with its labels and the number of the others', () => {
    const nodes = [0, 1].map((i): MapNode => ({ id: `node-${i}`, kind: 'object', x: i, y: 0, width: 100, height: 60, target: { type: 'system', object: i === 0 ? PROPERTY_SYSTEM : PAYMENT_GATEWAY } }));
    const document = mapKindsHotel([{ formatVersion: 1, id: 'map-a', name: 'A', revision: 1, links: [], nodes }]);
    const relations = mapRelations(document, 'map-a', { uses: {} });
    const [first] = relations.relations;
    expect(mapOutline(document, 'map-a', { relations: { ...relations, relations: [{ ...first!, labels: ['x'], moreLabels: 2 }] } }).at(-1)).toEqual({
      relation: 'depends-on', from: { id: 'node-0', name: 'Property system' }, to: { id: 'node-1', name: 'Payment gateway' }, drawn: false, labels: ['x'], moreLabels: 2,
    });
  });
});
