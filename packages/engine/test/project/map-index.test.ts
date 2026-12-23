/**
 * The map index (RM-02 §§ 1.1, 7.1, 8.3; #776) on the four variants of the maps fixture of #775,
 * a three-map ring, the bounds, and the outputs that must not change (§ 10).
 */
import { describe, expect, it } from 'vitest';

import { parseBpmn, readAnnotations } from '../../src/bpmn/index.js';
import { raciMatrix } from '../../src/process-document.js';
import {
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  lintCatalog,
  lintMaps,
  MAP_NODES,
  mapIndex,
  processesOf,
  processTree,
  readMap,
  usageIndex,
  withMaps,
  type MapDocument,
  type MapIndex,
  type MapNode,
  type ProjectDocument,
} from '../../src/project/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from './fixtures/map-kinds-hotel.js';
import { hotelWithMaps, type HotelMapsVariant } from './fixtures/maps-hotel.js';

const documentOf = (variant?: HotelMapsVariant): ProjectDocument => decodeLilaArchive(hotelWithMaps(variant)).document;

/** The index as plain JSON, for `toEqual`. */
const plain = (index: MapIndex) => ({
  processes: [...index.processes],
  maps: [...index.maps],
  unresolved: index.unresolved,
  roots: index.roots,
  firstMap: index.firstMap,
  cycles: index.cycles,
});

const HOTEL = 'map-h0t3lm4pr00t';
const BACK_OFFICE = 'map-b4ck0ff1c3x9';

describe('mapIndex on the fixture of #775', () => {
  it('base: processes and maps by id, one root, nothing unresolved, no cycle, no placeholder', () => {
    const index = mapIndex(documentOf());
    expect(plain(index)).toEqual({
      processes: [
        ['process-h2b1ll1ng4c5', [{ map: BACK_OFFICE, node: 'node-b1ll1ng00002' }, { map: HOTEL, node: 'node-b1ll1ng00001' }]],
        ['process-h1chk1n0a2b3', [{ map: HOTEL, node: 'node-ch3ck1n00001' }]],
        ['process-h3chk0ut6d7e', [{ map: HOTEL, node: 'node-ch3ck0ut0001' }]],
        ['process-h4arch1v8f9g', [{ map: HOTEL, node: 'node-arch1v300001' }]],
      ],
      maps: [[BACK_OFFICE, [{ map: HOTEL, node: 'node-b4ck0ff1c301' }]]],
      unresolved: [],
      roots: [HOTEL],
      firstMap: HOTEL,
      cycles: [],
    });
    expect(JSON.stringify(plain(index))).not.toContain('node-pl4nn1ng0001');
  });

  it('broken: unresolved targets, the self-target is a cycle and still a root', () => {
    const index = mapIndex(documentOf('broken'));
    expect(index.unresolved).toEqual([
      { map: 'map-br0k3nr3fs01', node: 'node-m1ss1ngpr0c1', process: 'process-zz9m1ss1ng00' },
      { map: 'map-br0k3nr3fs01', node: 'node-m1ss1ngm4p01', missingMap: 'map-n3w3rf0rm4t1' },
    ]);
    expect(index.cycles).toEqual([{ map: 'map-br0k3nr3fs01', node: 'node-s3lfc1rcl001' }]);
    expect(index.maps.get('map-br0k3nr3fs01')).toEqual([{ map: 'map-br0k3nr3fs01', node: 'node-s3lfc1rcl001' }]);
    expect(index.maps.get('map-n3w3rf0rm4t1')).toBeUndefined();
    expect(index.processes.get('process-zz9m1ss1ng00')).toBeUndefined();
    expect(index.roots).toEqual(['map-br0k3nr3fs01', HOTEL]);
    expect(index.firstMap).toBe('map-br0k3nr3fs01');
  });

  it('cycle: both sub-map nodes close the cycle, no root, the first map by name', () => {
    const index = mapIndex(documentOf('cycle'));
    expect(index.cycles).toEqual([
      { map: BACK_OFFICE, node: 'node-b4ckh0m30001' },
      { map: HOTEL, node: 'node-b4ck0ff1c301' },
    ]);
    expect(index.roots).toEqual([]);
    expect(index.firstMap).toBe(BACK_OFFICE);
  });

  it('ids (#762): prototype names are plain keys of `Map`s, never members', () => {
    const index = mapIndex(documentOf('ids'));
    expect(index.processes).toBeInstanceOf(Map);
    expect(index.maps).toBeInstanceOf(Map);
    expect(index.processes.get('constructor')).toBeUndefined();
    expect(index.maps.get('constructor')).toBeUndefined();
    expect(index.processes.get('toString')).toBeUndefined();
    expect(index.maps.get('__proto__')).toBeUndefined();
    expect(index.unresolved).toEqual([{ map: 'constructor', node: 'constructor', process: 'constructor' }]);
    expect(index.roots).toEqual(['constructor', HOTEL]);
    expect(index.firstMap).toBe('constructor');
  });

  it('no maps: empty index, no first map', () => {
    expect(plain(mapIndex(hotelRepository()))).toEqual({ processes: [], maps: [], unresolved: [], roots: [], firstMap: undefined, cycles: [] });
  });
});

const mapOf = (id: string, name: string, nodes: MapDocument['nodes']): MapDocument => ({ formatVersion: 1, id, name, revision: 1, nodes, links: [] });
const toMap = (id: string, target: string): MapNode => ({ id, kind: 'process', x: 0, y: 0, width: 10, height: 10, target: { map: target } });

describe('cycles and roots', () => {
  it('a ring A → B → C → A: three cycle nodes and three W-MAPA-CICLO, and it terminates', () => {
    const document = withMaps(hotelRepository(), [
      mapOf('map-a', 'A', [toMap('node-ab', 'map-b')]),
      mapOf('map-b', 'B', [toMap('node-bc', 'map-c')]),
      mapOf('map-c', 'C', [toMap('node-ca', 'map-a')]),
    ]);
    const index = mapIndex(document);
    expect(index.cycles).toEqual([
      { map: 'map-a', node: 'node-ab' },
      { map: 'map-b', node: 'node-bc' },
      { map: 'map-c', node: 'node-ca' },
    ]);
    expect(index.roots).toEqual([]);
    expect(index.firstMap).toBe('map-a');
    expect(lintMaps(document).map((w) => [w.code, w.map, w.node, w.target])).toEqual([
      ['W-MAPA-CICLO', 'map-a', 'node-ab', 'map-b'],
      ['W-MAPA-CICLO', 'map-b', 'node-bc', 'map-c'],
      ['W-MAPA-CICLO', 'map-c', 'node-ca', 'map-a'],
    ]);
  });

  it('a node that leads into a cycle without coming back is not on it', () => {
    const document = withMaps(hotelRepository(), [
      mapOf('map-a', 'A', [toMap('node-ab', 'map-b')]),
      mapOf('map-b', 'B', [toMap('node-bc', 'map-c')]),
      mapOf('map-c', 'C', [toMap('node-cb', 'map-b')]),
    ]);
    const index = mapIndex(document);
    expect(index.cycles).toEqual([
      { map: 'map-b', node: 'node-bc' },
      { map: 'map-c', node: 'node-cb' },
    ]);
    expect(index.roots).toEqual(['map-a']);
  });

  it('roots and the first map are ordered by name, then id, by code point', () => {
    const document = withMaps(hotelRepository(), [
      mapOf('map-1', '\u{1F600}', []), // an astral character: after U+FFFD by code point, before it by UTF-16 unit
      mapOf('map-2', '�', []),
      mapOf('map-4', 'b', []),
      mapOf('map-3', 'b', []),
      mapOf('map-5', 'B', []),
    ]);
    expect(mapIndex(document).roots).toEqual(['map-5', 'map-3', 'map-4', 'map-2', 'map-1']);
  });
});

describe('bounds (RM-02 § 2.1)', () => {
  it('100 maps × 2,000 nodes in one sub-map ring, with parent chains: well under 5 s', () => {
    const maps: MapDocument[] = [];
    for (let m = 0; m < 100; m++) {
      const id = `map-${String(m).padStart(3, '0')}`;
      const nodes: MapNode[] = [];
      for (let n = 0; n < MAP_NODES; n++) {
        // Half groups chained by `parent`, closing a long parent cycle; half sub-map targets of the next map.
        if (n % 2 === 0) nodes.push({ id: `node-${n}`, kind: 'group', x: 0, y: 0, width: 10, height: 10, parent: `node-${(n + 2) % MAP_NODES}` });
        else nodes.push(toMap(`node-${n}`, `map-${String((m + 1) % 100).padStart(3, '0')}`));
      }
      maps.push({ ...mapOf(id, `Map ${m}`, nodes) });
    }
    const document = withMaps(hotelRepository(), maps);
    const start = performance.now();
    const index = mapIndex(document);
    const warnings = lintMaps(document);
    const elapsed = performance.now() - start;
    expect(index.cycles).toHaveLength(100 * (MAP_NODES / 2));
    expect(warnings).toHaveLength(100 * MAP_NODES);
    expect(elapsed).toBeLessThan(5000);
  });
});

async function raciOf(xml: string) {
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {});
  return raciMatrix({ ir, annotations: await readAnnotations(xml), subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: 'T', date: '2026-12-08' });
}

describe('outputs that must not change (§ 10)', () => {
  it('usageIndex, lintCatalog, processTree and raciMatrix of hotelWithMaps() equal those of hotelRepository()', async () => {
    const withMapsDocument = documentOf();
    const without = decodeLila(encodeLila(hotelRepository()));
    expect(withMapsDocument.maps).toHaveLength(2);
    expect(await usageIndex(withMapsDocument)).toEqual(await usageIndex(without));
    expect(await lintCatalog(withMapsDocument)).toEqual(await lintCatalog(without));
    expect(processTree(withMapsDocument)).toEqual(processTree(without));
    const a = processesOf(withMapsDocument);
    const b = processesOf(without);
    expect(a.map((p) => p.slug)).toEqual(b.map((p) => p.slug));
    for (let i = 0; i < a.length; i++) expect(await raciOf(a[i]!.model.xml)).toEqual(await raciOf(b[i]!.model.xml));
  });
});

describe('mapIndex and the objects that maps show (RM-07 § 10.1, #1157)', () => {
  const node = (id: string, type: string, object: string) => ({ id, kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type, object } });

  it('lists shown objects by <type>/<id> and the broken object targets; a type without a row is neither', () => {
    expect(mapIndex(mapKindsHotel()).objects.get(`system/${PROPERTY_SYSTEM}`)).toEqual([{ map: APPLICATIONS_MAP_ID, node: 'node-pms000000001' }]);
    const nodes = [
      node('node-a', 'system', PAYMENT_GATEWAY),
      node('node-b', 'person', 'person-ana'),
      node('node-c', 'role', 'role-4k9w2m7q1z8c'),
      node('node-d', 'system', 'system-h0gh0st0000x'),
      node('node-e', 'constructor', PAYMENT_GATEWAY),
      node('node-f', 'document', '__proto__'),
    ];
    const read = readMap('map-0bj3cts00001', JSON.stringify({ formatVersion: 1, id: 'map-0bj3cts00001', name: 'Objects', revision: 1, nodes, links: [] }));
    if (!('map' in read)) throw new Error(read.problem);
    const index = mapIndex(mapKindsHotel([read.map]));
    expect([...index.objects]).toEqual([[`system/${PAYMENT_GATEWAY}`, [{ map: 'map-0bj3cts00001', node: 'node-a' }]]]);
    expect(index.unresolved).toEqual([
      { map: 'map-0bj3cts00001', node: 'node-d', object: { type: 'system', id: 'system-h0gh0st0000x' } },
      { map: 'map-0bj3cts00001', node: 'node-f', object: { type: 'document', id: '__proto__' } },
    ]);
  });
});
