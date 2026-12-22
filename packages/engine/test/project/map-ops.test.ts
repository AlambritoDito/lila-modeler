/**
 * Map operations (RM-02 § 7.2–7.4, § 12; #778): `createMap`, `updateMap`, `deleteMap` and
 * `detachProcess` on the fixture of #775. Changed maps are new objects at `revision + 1`; every
 * other map is the same object, so its bytes are kept.
 */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  createMap,
  decodeLilaArchive,
  deleteMap,
  detachProcess,
  formatVersionOf,
  lintMaps,
  MapError,
  mapOf,
  MAP_LINKS,
  MAP_NODES,
  processesOf,
  readMap,
  serializeMap,
  updateMap,
  withMaps,
  withProcesses,
  type MapDocument,
  type MapNode,
  type ProjectDocument,
} from '../../src/project/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { APPLICATIONS_MAP, APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel } from './fixtures/map-kinds-hotel.js';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP_ID, hotelWithMaps, type HotelMapsVariant } from './fixtures/maps-hotel.js';

const documentOf = (variant?: HotelMapsVariant): ProjectDocument => decodeLilaArchive(hotelWithMaps(variant)).document;
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const CHECK_OUT = 'process-h3chk0ut6d7e';

/** The `MapError` `run` throws. */
function refusal(run: () => unknown): MapError {
  try {
    run();
  } catch (error) {
    if (error instanceof MapError) return error;
    throw error;
  }
  throw new Error('not refused');
}

describe('detachProcess (RM-02 § 7.3)', () => {
  it('turns the Check-out node into a placeholder named Check-out; Back office is the same object', () => {
    const document = documentOf();
    const { document: after, detached, change } = detachProcess(document, CHECK_OUT);
    expect(detached).toEqual(['map-h0t3lm4pr00t/node-ch3ck0ut0001']);
    expect(change.wouldUpgrade).toBe(false);
    const hotel = mapOf(after, HOTEL_MAP_ID);
    expect(sha(serializeMap(hotel))).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
    expect(hotel.revision).toBe(2);
    expect(hotel.nodes.find((n) => n.id === 'node-ch3ck0ut0001')).toEqual({
      id: 'node-ch3ck0ut0001',
      kind: 'process',
      name: 'Check-out',
      x: 320,
      y: 240,
      width: 160,
      height: 60,
      parent: 'node-c0r3gr0up001',
    });
    expect(mapOf(after, BACK_OFFICE_MAP_ID)).toBe(mapOf(document, BACK_OFFICE_MAP_ID));
    expect(mapOf(document, HOTEL_MAP_ID).revision).toBe(1);
  });

  it('a process no node targets: the same document', () => {
    const document = documentOf();
    const result = detachProcess(document, 'process-zz9n0th1ng000');
    expect(result.document).toBe(document);
    expect(result.detached).toEqual([]);
  });

  it('a node with a name keeps it', () => {
    const read = readMap('map-t3st00000001', JSON.stringify({
      formatVersion: 1,
      id: 'map-t3st00000001',
      name: 'Test',
      revision: 4,
      nodes: [{ id: 'node-a', kind: 'process', name: 'Mine', x: 0, y: 0, width: 10, height: 10, color: 'red', target: { process: CHECK_OUT, 'x-k': 1 } }],
      links: [],
    }));
    if (!('map' in read)) throw new Error(read.problem);
    const { document } = detachProcess(withMaps(hotelRepository(), [read.map]), CHECK_OUT);
    const map = mapOf(document, 'map-t3st00000001');
    expect(map.revision).toBe(5);
    expect(map.nodes[0]).toEqual({ id: 'node-a', kind: 'process', name: 'Mine', x: 0, y: 0, width: 10, height: 10, color: 'red' });
  });

  it('ids variant: node constructor becomes a placeholder without a name; nothing else changes', () => {
    const document = documentOf('ids');
    const { document: after, detached } = detachProcess(document, 'constructor');
    expect(detached).toEqual(['constructor/constructor']);
    const before = mapOf(document, 'constructor');
    const map = mapOf(after, 'constructor');
    const node = map.nodes[0] as MapNode;
    expect(node.target).toBeUndefined();
    expect(Object.hasOwn(node, 'name')).toBe(false);
    expect({ ...map, nodes: [], revision: 0 }).toEqual({ ...before, nodes: [], revision: 0 });
    expect(map.revision).toBe(before.revision + 1);
    for (const other of after.maps ?? []) if (other.id !== 'constructor') expect(other).toBe(mapOf(document, other.id));
    expect(after.catalog).toBe(document.catalog);
  });
});

describe('deleteMap (RM-02 § 7.4)', () => {
  it('Back office is in use by the Hotel node; with removeReferences the node keeps its name', () => {
    const document = documentOf();
    const error = refusal(() => deleteMap(document, BACK_OFFICE_MAP_ID));
    expect(error.code).toBe('LILA-MAP-IN-USE');
    expect(error.details.uses).toEqual(['map-h0t3lm4pr00t/node-b4ck0ff1c301']);
    const { document: after, detached } = deleteMap(document, BACK_OFFICE_MAP_ID, { removeReferences: true });
    expect(detached).toEqual(['map-h0t3lm4pr00t/node-b4ck0ff1c301']);
    expect((after.maps ?? []).map((m) => m.id)).toEqual([HOTEL_MAP_ID]);
    expect(sha(serializeMap(mapOf(after, HOTEL_MAP_ID)))).toBe('bd3952694e37289db69ccb4d9f0c93f3416a16cef723ae76f4f54dfd1c3f4857');
    expect(processesOf(after)).toEqual(processesOf(document));
    expect(lintMaps(after)).toEqual([]);
  });

  it('a root is deleted with no refusal; the cycle variant refuses; a self-targeted map is deleted', () => {
    const base = documentOf();
    const { document: after } = deleteMap(base, HOTEL_MAP_ID);
    expect((after.maps ?? []).map((m) => m.id)).toEqual([BACK_OFFICE_MAP_ID]);
    expect(mapOf(after, BACK_OFFICE_MAP_ID)).toBe(mapOf(base, BACK_OFFICE_MAP_ID));
    expect(refusal(() => deleteMap(documentOf('cycle'), HOTEL_MAP_ID)).details.uses).toEqual(['map-b4ck0ff1c3x9/node-b4ckh0m30001']);
    const broken = documentOf('broken');
    const { document: withoutBroken, detached } = deleteMap(broken, 'map-br0k3nr3fs01');
    expect(detached).toEqual([]);
    expect((withoutBroken.maps ?? []).map((m) => m.id)).not.toContain('map-br0k3nr3fs01');
  });

  it('ids variant (#762): constructor deleted; toString and __proto__ are no map, the document unchanged', () => {
    const document = documentOf('ids');
    const snapshot = JSON.stringify(document);
    expect((deleteMap(document, 'constructor').document.maps ?? []).map((m) => m.id)).not.toContain('constructor');
    for (const id of ['toString', '__proto__']) expect(refusal(() => deleteMap(document, id)).code).toBe('LILA-NO-MAP');
    expect(JSON.stringify(document)).toBe(snapshot);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });
});

describe('createMap and updateMap (RM-02 § 12)', () => {
  it('createMap upgrades a version 2 document; on a version 3 one it does not', () => {
    const { formatVersion: _v, catalog: _c, ...rest } = hotelRepository();
    const v2 = withProcesses(rest, processesOf(rest).map(({ id: _id, ...p }) => p));
    expect(formatVersionOf(v2)).toBe(2);
    const created = createMap(v2, { name: 'Overview' });
    expect(created.change.wouldUpgrade).toBe(true);
    expect(formatVersionOf(created.document)).toBe(3);
    for (const p of processesOf(created.document)) expect(p.id).toMatch(/^process-[0-9a-z]{12}$/);
    const onV3 = createMap(hotelRepository(), { name: ' Overview ', description: 'All of it.' });
    expect(onV3.change.wouldUpgrade).toBe(false);
    expect(onV3.map).toEqual({ formatVersion: 1, id: onV3.map.id, name: 'Overview', description: 'All of it.', revision: 1, nodes: [], links: [] });
    expect(onV3.map.id).toMatch(/^map-[0-9a-z]{12}$/);
    expect(refusal(() => createMap(hotelRepository(), { name: '  ' })).code).toBe('LILA-MAP-INVALID');
  });

  it('updateMap: a stale revision is refused, the right one stores revision + 1, the same object changes nothing', () => {
    const document = documentOf();
    const hotel = mapOf(document, HOTEL_MAP_ID);
    const renamed: MapDocument = { ...hotel, name: 'Hotel 2027' };
    const stale = refusal(() => updateMap(document, renamed, 7));
    expect(stale.code).toBe('LILA-REVISION');
    expect(stale.details).toMatchObject({ expected: 7, actual: 1 });
    const { document: after, map } = updateMap(document, renamed, 1);
    expect(map.revision).toBe(2);
    expect(mapOf(after, HOTEL_MAP_ID)).toBe(map);
    expect(mapOf(after, BACK_OFFICE_MAP_ID)).toBe(mapOf(document, BACK_OFFICE_MAP_ID));
    expect(updateMap(document, hotel, 1).document).toBe(document);
  });

  it('updateMap refuses a map beyond RM-02 § 2.1 and an id that is not a loaded map; the document unchanged', () => {
    const document = documentOf('ids');
    const snapshot = JSON.stringify(document);
    const hotel = mapOf(document, HOTEL_MAP_ID);
    const far = { id: 'node-f4r000000001', kind: 'label' as const, name: 'Far', x: 1000001, y: 0, width: 10, height: 10 };
    expect(refusal(() => updateMap(document, { ...hotel, nodes: [...hotel.nodes, far] }, 1)).code).toBe('LILA-MAP-INVALID');
    const box = (i: number): MapNode => ({ id: `node-${i}`, kind: 'label', name: 'x', x: 0, y: 0, width: 1, height: 1 });
    expect(refusal(() => updateMap(document, { ...hotel, nodes: Array.from({ length: MAP_NODES + 1 }, (_, i) => box(i)) }, 1)).message).toMatch(/more than 2000 nodes/);
    const link = (i: number) => ({ id: `link-${i}`, kind: 'flow' as const, from: 'a', to: 'b' });
    expect(refusal(() => updateMap(document, { ...hotel, links: Array.from({ length: MAP_LINKS + 1 }, (_, i) => link(i)) }, 1)).message).toMatch(/more than 4000 links/);
    // 2,000 nodes with long names: within the counts, but over 2 MiB once written.
    const long = 'n'.repeat(1100);
    const big = Array.from({ length: MAP_NODES }, (_, i): MapNode => ({ ...box(i), name: long }));
    expect(refusal(() => updateMap(document, { ...hotel, nodes: big }, 1)).message).toMatch(/larger than 2097152 bytes/);
    for (const id of ['map-0utofb0unds1', 'Hotel', '__proto__']) {
      expect(refusal(() => updateMap(document, { ...hotel, id }, 1)).code).toBe('LILA-NO-MAP');
    }
    expect(JSON.stringify(document)).toBe(snapshot);
  });
});

describe('bounds and time (RM-02 § 2.1)', () => {
  it('detaching 2,000 nodes of a full map, and deleting a map 2,000 nodes target, each well under 5 s', () => {
    const target = (i: number) => ({ id: `node-${i}`, kind: 'process', x: i, y: 0, width: 10, height: 10, target: { process: CHECK_OUT } });
    const text = JSON.stringify({
      formatVersion: 1,
      id: 'map-full00000001',
      name: 'Full',
      revision: 1,
      nodes: Array.from({ length: MAP_NODES }, (_, i) => target(i)),
      links: Array.from({ length: MAP_LINKS }, (_, i) => ({ id: `link-${i}`, kind: 'flow', from: `node-${i % MAP_NODES}`, to: `node-${(i + 1) % MAP_NODES}` })),
    });
    const read = readMap('map-full00000001', text);
    if (!('map' in read)) throw new Error(read.problem);
    const subText = JSON.stringify({ formatVersion: 1, id: 'map-sub000000001', name: 'Sub', revision: 1, nodes: [], links: [] });
    const sub = readMap('map-sub000000001', subText);
    if (!('map' in sub)) throw new Error(sub.problem);
    const document = withMaps(hotelRepository(), [read.map, sub.map]);
    let start = performance.now();
    const { detached } = detachProcess(document, CHECK_OUT);
    expect(detached).toHaveLength(MAP_NODES);
    expect(performance.now() - start).toBeLessThan(5000);

    const toSub = readMap('map-full00000001', text.replaceAll(`{"process":"${CHECK_OUT}"}`, '{"map":"map-sub000000001"}'));
    if (!('map' in toSub)) throw new Error(toSub.problem);
    start = performance.now();
    const deleted = deleteMap(withMaps(hotelRepository(), [toSub.map, sub.map]), 'map-sub000000001', { removeReferences: true });
    expect(deleted.detached).toHaveLength(MAP_NODES);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('the kind of a map (RM-07 § 2, #1154)', () => {
  it('createMap writes it after the description; without one, the bytes are those of a process map', () => {
    const { map, document } = createMap(hotelRepository(), { name: 'Docs', description: 'All of them.', kind: 'documents' });
    expect(serializeMap(map)).toBe(`${JSON.stringify({ formatVersion: 1, id: map.id, name: 'Docs', description: 'All of them.', kind: 'documents', revision: 1, nodes: [], links: [] }, null, 2)}\n`);
    expect(lintMaps(document)).toEqual([]);
    for (const request of [{ name: 'Docs' }, { name: 'Docs', kind: undefined }]) {
      const plain = createMap(hotelRepository(), request).map;
      expect(serializeMap(plain)).toBe(`${JSON.stringify({ formatVersion: 1, id: plain.id, name: 'Docs', revision: 1, nodes: [], links: [] }, null, 2)}\n`);
    }
  });

  it('createMap refuses a token that is not in the registry, and creates nothing', () => {
    for (const kind of ['planets', 'constructor', '__proto__', '']) expect(refusal(() => createMap(hotelRepository(), { name: 'Docs', kind })).code).toBe('LILA-MAP-INVALID');
  });

  it('renaming the example of § 8: revision 2, `kind` in its place, every node as it was; the other map untouched', () => {
    const document = mapKindsHotel();
    const map = mapOf(document, APPLICATIONS_MAP_ID);
    const { map: renamed, document: after } = updateMap(document, { ...map, name: 'Systems' }, 1);
    expect(serializeMap(renamed)).toBe(APPLICATIONS_MAP.replace('"name": "Applications"', '"name": "Systems"').replace('"revision": 1', '"revision": 2'));
    expect(mapOf(after, DOCUMENTS_MAP_ID)).toBe(mapOf(document, DOCUMENTS_MAP_ID));
  });

  it('an edit keeps an unknown kind; choosing one replaces it, `undefined` removes it, text or not', () => {
    for (const json of ['"planets"', '5']) {
      const read = readMap('map-a', `{"formatVersion":1,"id":"map-a","name":"A","revision":1,"nodes":[],"links":[],"kind":${json}}`);
      if (!('map' in read)) throw new Error(read.problem);
      const document = withMaps(hotelRepository(), [read.map]);
      const write = (change: Partial<MapDocument>): string => serializeMap(updateMap(document, { ...read.map, ...change }, 1).map);
      expect(write({ name: 'B' })).toContain(`"kind": ${json}`);
      expect(write({ kind: 'documents' }).match(/"kind".*/g)).toEqual(['"kind": "documents",']);
      expect(write({ kind: undefined } as unknown as Partial<MapDocument>)).not.toContain('kind');
      expect(lintMaps(updateMap(document, { ...read.map, kind: undefined } as unknown as MapDocument, 1).document)).toEqual([]);
    }
  });
});
