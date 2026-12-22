/**
 * The map format and codec (RM-02 §§ 1–4, 8.1, 2.5, 2.6; #775): `readMap`, `serializeMap`, the
 * § 8.1 table with its exact texts, the member order of unknown fields, ids named like
 * `Object.prototype` members (#762), and the archive half of the codec (`decodeLilaArchive` /
 * `encodeLila`) on the Hotel fixture and its variants.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  decodeLilaArchive,
  encodeLila,
  formatVersionOf,
  isFaultyMapItem,
  MAP_FILE_BYTES,
  MAP_LINKS,
  MAP_NODES,
  lilaEntryNames,
  MAP_PALETTE,
  newMapId,
  newMapItemId,
  mapFileBytes,
  readMap,
  readMapBytes,
  serializeMap,
  withMapKind,
  withMaps,
  type MapDocument,
  type MapNode,
} from '../../src/project/index.js';
import {
  BACK_OFFICE_CANONICAL,
  BACK_OFFICE_MAP,
  BACK_OFFICE_MAP_ENTRY,
  CONSTRUCTOR_MAP,
  HOTEL_MAP,
  HOTEL_MAP_ENTRY,
  hotelMapEntries,
  hotelWithMaps,
} from './fixtures/maps-hotel.js';
import { hotelRepository } from './fixtures/hotel.js';
import { APPLICATIONS_MAP, APPLICATIONS_MAP_ID, mapKindsHotel, mapKindsHotelArchive } from './fixtures/map-kinds-hotel.js';

const sha = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const HOTEL_SHA = '633aef20dd81972ea47bb79af32e39ae05caa8e8148b3f2d685d4f5ee1f9bcd5';
const BACK_OFFICE_SHA = 'c1e7b107cd8fc0f061f51353c6d7e63a95d47d839ae0530e0bc6a29dd1ecbe73';
const BACK_OFFICE_CANONICAL_SHA = 'ccbd3e0623a363317b4a6f571cf490b2f5905f0b71bec3190c314d2e7eee9bbf';
const CONSTRUCTOR_SHA = 'd7569e67be74e7cbd1ec604c9d5ab09ffa0b1515014c7f3bdfa24eca1d4932d1';

function mapOf(id: string, text: string): MapDocument {
  const read = readMap(id, text);
  if (!('map' in read)) throw new Error(read.problem);
  return read.map;
}

/** The sha256 of each entry of an archive. */
function hashes(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, b]) => [name, sha(b)]));
}

/** A map file's text: the minimal valid map with `fields` over it. */
function file(fields: Record<string, unknown> = {}, id = 'map-a'): string {
  return JSON.stringify({ formatVersion: 1, id, name: 'A', revision: 1, nodes: [], links: [], ...fields });
}

const problemOf = (text: string, id = 'map-a'): string | undefined => {
  const read = readMap(id, text);
  return 'problem' in read ? read.problem : undefined;
};

describe('the fixture texts (#775)', () => {
  it('are the bytes of the issue', () => {
    expect(sha(HOTEL_MAP)).toBe(HOTEL_SHA);
    expect(sha(BACK_OFFICE_MAP)).toBe(BACK_OFFICE_SHA);
    expect(sha(BACK_OFFICE_CANONICAL)).toBe(BACK_OFFICE_CANONICAL_SHA);
    expect(sha(CONSTRUCTOR_MAP)).toBe(CONSTRUCTOR_SHA);
  });

  it('every variant archive is deterministic', () => {
    // The archive hashes quoted in the issue were taken on fae43214; this base writes
    // `encodeLila(hotelRepository())` differently, so only the per-entry hashes carry over.
    for (const variant of [undefined, 'broken', 'cycle', 'ids', 'values', 'nocatalog'] as const) {
      expect(sha(hotelWithMaps(variant)), String(variant)).toBe(sha(hotelWithMaps(variant)));
    }
  });
});

describe('readMap and serializeMap (RM-02 §§ 2.5, 4)', () => {
  it('the canonical Hotel file is a fixed point', () => {
    expect(serializeMap(mapOf('map-h0t3lm4pr00t', HOTEL_MAP))).toBe(HOTEL_MAP);
  });

  it('Back office is written canonically: x rounded, "x-owner" after links, zeta, "10", "2" in file order', () => {
    const written = serializeMap(mapOf('map-b4ck0ff1c3x9', BACK_OFFICE_MAP));
    expect(written).toBe(BACK_OFFICE_CANONICAL);
    expect(sha(written)).toBe(BACK_OFFICE_CANONICAL_SHA);
  });

  it('holds unknown members as an ordered list, never as object keys', () => {
    const map = mapOf('map-b4ck0ff1c3x9', BACK_OFFICE_MAP);
    expect(map.unknownFields).toEqual([['x-owner', '"kept"']]);
    expect((map.nodes[1] as MapNode).unknownFields).toEqual([['zeta', '1'], ['10', '"ten"'], ['2', '"two"']]);
    expect(Object.keys(map)).not.toContain('x-owner');
  });

  it('the Hotel map: 10 nodes, 1 link; Check-in targets its process and has no name', () => {
    const map = mapOf('map-h0t3lm4pr00t', HOTEL_MAP);
    expect(map.nodes).toHaveLength(10);
    expect(map.links).toHaveLength(1);
    const checkIn = map.nodes.find((n) => n.id === 'node-ch3ck1n00001') as MapNode;
    expect(checkIn.target).toEqual({ process: 'process-h1chk1n0a2b3' });
    expect(Object.hasOwn(checkIn, 'name')).toBe(false);
    expect(map.nodes.some(isFaultyMapItem)).toBe(false);
  });

  it('a size that rounds to 0 is written 1; -0.5 is written 0, never -0', () => {
    const map = mapOf('map-a', file({ nodes: [{ id: 'node-a', kind: 'group', x: -0.5, y: 0.4, width: 0.4, height: 0.5 }] }));
    const written = serializeMap(map);
    expect(written).toContain('"width": 1,');
    expect(written).toContain('"x": 0,');
    expect(written).not.toContain('-0');
    expect(written).toContain('"height": 1\n');
  });

  it('rounds waypoints and keeps the members of a target and a waypoint in order', () => {
    const text = file({
      nodes: [
        { id: 'node-a', kind: 'process', x: 0, y: 0, width: 10, height: 10, target: { version: 2, map: 'map-b', element: 'E' } },
        { id: 'node-b', kind: 'process', x: 50, y: 0, width: 10, height: 10 },
      ],
      links: [{ id: 'link-a', kind: 'flow', from: 'node-a', to: 'node-b', waypoints: [{ y: 1.5, q: 1, x: 2.5 }] }],
    });
    const map = mapOf('map-a', text);
    expect((map.nodes[0] as MapNode).target).toEqual({ map: 'map-b', unknownFields: [['version', '2'], ['element', '"E"']] });
    const written = JSON.parse(serializeMap(map)) as { nodes: { target: object }[]; links: { waypoints: object[] }[] };
    expect(Object.keys(written.nodes[0]!.target)).toEqual(['map', 'version', 'element']);
    expect(written.links[0]!.waypoints[0]).toEqual({ x: 3, y: 2, q: 1 });
    expect(Object.keys(written.links[0]!.waypoints[0]!)).toEqual(['x', 'y', 'q']);
  });

  it('a field of another kind is kept, ignored and written in its table position', () => {
    const text = file({ nodes: [{ id: 'node-a', z: 1, kind: 'label', category: 'core', name: 'L', x: 0, y: 0, width: 10, height: 10, target: 'x', color: 5 }] });
    const map = mapOf('map-a', text);
    const node = map.nodes[0] as MapNode;
    expect(isFaultyMapItem(node)).toBe(false);
    expect(node.category).toBeUndefined();
    expect(node.color).toBeUndefined();
    expect(node.unknownFields).toEqual([['z', '1'], ['category', '"core"'], ['target', '"x"'], ['color', '5']]);
    const written = JSON.parse(serializeMap(map)) as { nodes: object[] };
    expect(Object.keys(written.nodes[0]!)).toEqual(['id', 'kind', 'name', 'x', 'y', 'width', 'height', 'color', 'category', 'target', 'z']);
  });

  it('newMapId and newMapItemId follow the grammar of § 3', () => {
    expect(newMapId()).toMatch(/^map-[0-9a-z]{12}$/);
    expect(newMapItemId('node')).toMatch(/^node-[0-9a-z]{12}$/);
    expect(newMapItemId('link')).toMatch(/^link-[0-9a-z]{12}$/);
  });
});

describe('items with faults are kept in place (RM-02 § 4)', () => {
  it('marks each fault and writes the item back as read, members in their order', () => {
    const bad = [
      { id: 'node-1', kind: 'shape', x: 0, y: 0, width: 1, height: 1 },
      { id: 'node-2', kind: 'process', x: '0', y: 0, width: 1, height: 1 },
      { id: 'node-3', kind: 'process', x: 0, y: 0, width: 0, height: 1 },
      { id: 'node-4', kind: 'process', x: 0, y: 0, width: 1, height: 1, target: {} },
      { id: 'node-5', kind: 'process', x: 0, y: 0, width: 1, height: 1, target: { process: 'p', map: 'm' } },
      { id: 'node-6', kind: 'process', x: 0, y: 0, width: 1, height: 1, target: { process: 3 } },
      { id: 'node-7', kind: 'label', x: 0, y: 0, width: 1, height: 1 },
      { kind: 'group', x: 0, y: 0, width: 1, height: 1 },
      { id: 'Node_9', kind: 'group', x: 0, y: 0, width: 1, height: 1 },
      7,
      { id: 'node-10', kind: 'group', x: 0, y: 0, width: 1, height: 1, color: 4 },
    ];
    const text = file({
      nodes: bad,
      links: [
        { id: 'link-1', kind: 'flow', from: 'a', to: 'b', waypoints: [{ x: 'a', y: 1 }] },
        { id: 'link-2', kind: 'association', from: 'a', to: 'b' },
        { id: 'link-3', kind: 'flow', from: 'a' },
      ],
    });
    const map = mapOf('map-a', text);
    expect(map.nodes.every(isFaultyMapItem)).toBe(true);
    expect(map.links.every(isFaultyMapItem)).toBe(true);
    expect(map.nodes[0]).toEqual({ faulty: true, id: 'node-1', source: JSON.stringify(bad[0]) });
    expect(map.nodes[9]).toEqual({ faulty: true, source: '7' });
    expect(JSON.parse(serializeMap(map))).toEqual(JSON.parse(text));
  });

  it('a repeated id: the first wins, the later copy is faulty; nodes and links share the namespace', () => {
    const text = file({
      nodes: [
        { id: 'node-a', kind: 'group', x: 0, y: 0, width: 1, height: 1 },
        { id: 'node-a', kind: 'group', name: 'again', x: 0, y: 0, width: 1, height: 1 },
        { id: 'node-b', kind: 'group', x: 0, y: 0, width: 1, height: 1 },
      ],
      links: [{ id: 'node-b', kind: 'flow', from: 'node-a', to: 'node-b' }],
    });
    const map = mapOf('map-a', text);
    expect(map.nodes.map(isFaultyMapItem)).toEqual([false, true, false]);
    expect(map.links.map(isFaultyMapItem)).toEqual([true]);
  });

  it('a faulty item keeps integer-like keys and __proto__ in their order when written', () => {
    const text = '{"formatVersion":1,"id":"map-a","name":"A","revision":1,"nodes":[{"id":"node-a","kind":"nope","zeta":{"10":1,"2":2},"__proto__":[1,{}],"10":1.50}],"links":[]}';
    const written = serializeMap(mapOf('map-a', text));
    expect(written).toBe(
      '{\n  "formatVersion": 1,\n  "id": "map-a",\n  "name": "A",\n  "revision": 1,\n  "nodes": [\n    {\n      "id": "node-a",\n      "kind": "nope",\n      "zeta": {\n        "10": 1,\n        "2": 2\n      },\n      "__proto__": [\n        1,\n        {}\n      ],\n      "10": 1.50\n    }\n  ],\n  "links": []\n}\n',
    );
  });

  it('the broken variant: all 8 node items and the link are kept; the second node-m1ss1ngpr0c1 is faulty', () => {
    const { document } = decodeLilaArchive(hotelWithMaps('broken'));
    const broken = document.maps!.find((m) => m.id === 'map-br0k3nr3fs01')!;
    expect(broken.nodes).toHaveLength(8);
    expect(broken.links).toHaveLength(1);
    expect(broken.nodes.map(isFaultyMapItem)).toEqual([false, false, false, false, false, false, false, true]);
    expect(broken.nodes[7]).toMatchObject({ faulty: true, id: 'node-m1ss1ngpr0c1' });
  });
});

describe('the § 8.1 table, in its order and with its texts', () => {
  const tail = ' Not loaded; kept as is.';
  it('one test per row', () => {
    expect(problemOf(file({ id: 'Map' }, 'Map'), 'Map')).toBe(`the file name is not a map id (a-z, 0-9, -).${tail}`);
    expect(problemOf(`${file()}${' '.repeat(2_097_152)}`)).toBe(`larger than 2097152 bytes.${tail}`);
    expect(problemOf('{"formatVersion": 1,')).toBe(`the content is not a JSON object.${tail}`);
    expect(problemOf('[1]')).toBe(`the content is not a JSON object.${tail}`);
    expect(problemOf(file({ formatVersion: '1' }))).toBe(`"formatVersion" must be a positive integer.${tail}`);
    expect(problemOf(file({ formatVersion: 2 }))).toBe(`map format version 2; this version understands 1.${tail}`);
    expect(problemOf(file({ id: 'Map' }))).toBe(`"id" must match ^[a-z0-9][a-z0-9-]{0,63}$.${tail}`);
    expect(problemOf(file({ name: '  ' }))).toBe(`"name" must be a non-empty string.${tail}`);
    expect(problemOf(file({ description: 3 }))).toBe(`"description" must be a string.${tail}`);
    expect(problemOf(file({ revision: 0 }))).toBe(`"revision" must be a positive integer.${tail}`);
    expect(problemOf(file({ nodes: {} }))).toBe(`"nodes" must be an array.${tail}`);
    expect(problemOf(file({ links: undefined }))).toBe(`"links" must be an array.${tail}`);
    const node = (i: number): object => ({ id: `node-${i}`, kind: 'group', x: 0, y: 0, width: 1, height: 1 });
    expect(problemOf(file({ nodes: Array.from({ length: 2001 }, (_, i) => node(i)) }))).toBe(`more than 2000 nodes.${tail}`);
    expect(problemOf(file({ links: Array.from({ length: 4001 }, () => 0) }))).toBe(`more than 4000 links.${tail}`);
    expect(problemOf(file({ nodes: [{ ...node(1), width: 1_000_001 }] }))).toBe(`a coordinate or size is outside the limits (1000000).${tail}`);
    expect(problemOf(file({ links: [{ id: 'link-a', waypoints: [{ x: 0, y: -1_000_001 }] }] }))).toBe(`a coordinate or size is outside the limits (1000000).${tail}`);
    expect(problemOf(file({ id: 'map-b' }))).toBe(`"id" must equal the file name.${tail}`);
  });

  it('the bounds themselves are inside', () => {
    expect(problemOf(file({ nodes: [{ id: 'node-a', kind: 'group', x: -1_000_000, y: 1_000_000, width: 1_000_000, height: 1 }] }))).toBeUndefined();
    const node = (i: number): object => ({ id: `node-${i}`, kind: 'group', x: 0, y: 0, width: 1, height: 1 });
    expect(problemOf(file({ nodes: Array.from({ length: 2000 }, (_, i) => node(i)) }))).toBeUndefined();
  });

  it('a file breaking two rules reports the first row', () => {
    expect(problemOf(file({ formatVersion: 2, id: 'Map' }), 'Bad')).toMatch(/^the file name is not a map id/);
    expect(problemOf(file({ formatVersion: 2, id: 'Map' }))).toMatch(/^map format version 2/);
    expect(problemOf(file({ revision: 0, nodes: {} }))).toMatch(/^"revision"/);
    expect(problemOf(file({ id: 'map-b', nodes: [{ x: 2_000_000 }] }))).toMatch(/^a coordinate or size/);
  });

  it('a file of 2 MiB bound: the size counts UTF-8 bytes, not characters', () => {
    const base = file({ description: '' });
    const fill = 2_097_152 - strToU8(base).length;
    expect(problemOf(file({ description: 'a'.repeat(fill) }))).toBeUndefined();
    expect(problemOf(file({ description: 'é'.repeat(Math.ceil(fill / 2) + 1) }))).toMatch(/^larger than/);
  });
});

describe('ids named like Object.prototype members (#762)', () => {
  it('maps/constructor.json loads and is written back as the file, nothing polluted', () => {
    const map = mapOf('constructor', CONSTRUCTOR_MAP);
    expect(map.id).toBe('constructor');
    expect(map.nodes[0]).toMatchObject({ id: 'constructor', target: { process: 'constructor' } });
    expect(map.unknownFields?.map(([name]) => name)).toEqual(['__proto__', '10']);
    expect(serializeMap(map)).toBe(CONSTRUCTOR_MAP);
    expect(sha(serializeMap(map))).toBe(CONSTRUCTOR_SHA);
    const seen = new Set<unknown>();
    const walk = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      expect([Object.prototype, Array.prototype]).toContain(Object.getPrototypeOf(value));
      for (const child of Object.values(value)) walk(child);
    };
    walk(map);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('the ids variant: the problems, and every entry written back byte for byte', () => {
    const bytes = hotelWithMaps('ids');
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.maps!.map((m) => m.id)).toEqual(['constructor', 'map-b4ck0ff1c3x9', 'map-h0t3lm4pr00t']);
    const name = 'the file name is not a map id (a-z, 0-9, -). Not loaded; kept as is.';
    expect(new Set((document.problems ?? []).map((p) => JSON.stringify(p)))).toEqual(
      new Set([
        { file: 'maps/Hotel.json', message: name },
        { file: 'maps/__proto__.json', message: name },
        { file: 'maps/map-0utofb0unds1.json', message: 'a coordinate or size is outside the limits (1000000). Not loaded; kept as is.' },
      ].map((p) => JSON.stringify(p))),
    );
    const before = hashes(bytes);
    const after = hashes(encodeLila(document, preserved));
    for (const entry of Object.keys(hotelMapEntries('ids'))) expect(after[entry], entry).toBe(before[entry]);
  });
});

describe('the archive (RM-02 §§ 2.5, 9, 10)', () => {
  const ALPHA2_ORDER = [
    'lila-project.json',
    'processes/check-in/model.bpmn',
    'processes/billing/model.bpmn',
    'processes/check-out/model.bpmn',
    'processes/archive/model.bpmn',
  ];

  it('the base fixture: no problems, two maps by id, version 3', () => {
    const { document, preserved } = decodeLilaArchive(hotelWithMaps());
    expect(document.problems).toBeUndefined();
    expect(document.maps!.map((m) => m.id)).toEqual(['map-b4ck0ff1c3x9', 'map-h0t3lm4pr00t']);
    expect(formatVersionOf(document)).toBe(3);
    expect(Object.keys(preserved.entries)).toEqual([]);
    expect(Object.keys(preserved.objects).filter((n) => n.startsWith('maps/'))).toEqual([BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY]);
  });

  it('open and save without changes: the same map bytes, the alpha.2 entry order, two saves identical', () => {
    const bytes = hotelWithMaps();
    const { document, preserved } = decodeLilaArchive(bytes);
    const saved = encodeLila(document, preserved);
    const after = hashes(saved);
    expect(after[BACK_OFFICE_MAP_ENTRY]).toBe(BACK_OFFICE_SHA);
    expect(after[HOTEL_MAP_ENTRY]).toBe(HOTEL_SHA);
    const names = lilaEntryNames(saved);
    expect(names.slice(0, 5)).toEqual(ALPHA2_ORDER);
    expect(names.slice(5, 13).every((n) => n.startsWith('catalog/'))).toBe(true);
    expect(names.slice(13)).toEqual([BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY]);
    const again = decodeLilaArchive(saved);
    expect(sha(encodeLila(again.document, again.preserved))).toBe(sha(saved));
  });

  it('withMaps replacing Hotel by itself renamed: only Hotel changes, written by serializeMap', () => {
    const { document, preserved } = decodeLilaArchive(hotelWithMaps());
    const hotel = document.maps!.find((m) => m.id === 'map-h0t3lm4pr00t')!;
    const renamed = { ...hotel, name: 'Hotel 2' };
    const edited = withMaps(document, [...document.maps!.filter((m) => m !== hotel), renamed]);
    expect(edited.maps!.map((m) => m.id)).toEqual(['map-b4ck0ff1c3x9', 'map-h0t3lm4pr00t']);
    const entries = unzipSync(encodeLila(edited, preserved));
    expect(sha(entries[BACK_OFFICE_MAP_ENTRY]!)).toBe(BACK_OFFICE_SHA);
    expect(Buffer.from(entries[HOTEL_MAP_ENTRY]!).toString('utf8')).toBe(serializeMap(renamed));
    const before = hashes(hotelWithMaps());
    const after = hashes(encodeLila(edited, preserved));
    expect(Object.keys(after).filter((n) => after[n] !== before[n])).toEqual([HOTEL_MAP_ENTRY]);
  });

  it('without the bytes it was read from, a copy of an unchanged map is written canonically; the object read keeps them', () => {
    const { document } = decodeLilaArchive(hotelWithMaps('nocatalog'));
    // A copy (IPC, storage) has lost them: the nocatalog case of the web app needs `preserved`.
    const copied = hashes(encodeLila(structuredClone(document), null));
    expect(copied[BACK_OFFICE_MAP_ENTRY]).toBe(BACK_OFFICE_CANONICAL_SHA);
    expect(copied[HOTEL_MAP_ENTRY]).toBe(HOTEL_SHA);
    // The very map objects read are remembered with their bytes.
    expect(hashes(encodeLila(document, null))[BACK_OFFICE_MAP_ENTRY]).toBe(BACK_OFFICE_SHA);
  });

  it('the broken variant: one problem, three maps, the newer map kept byte for byte', () => {
    const bytes = hotelWithMaps('broken');
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.problems).toEqual([
      { file: 'maps/map-n3w3rf0rm4t1.json', message: 'map format version 2; this version understands 1. Not loaded; kept as is.' },
    ]);
    expect(document.maps!.map((m) => m.id)).toEqual(['map-b4ck0ff1c3x9', 'map-br0k3nr3fs01', 'map-h0t3lm4pr00t']);
    const before = hashes(bytes);
    const after = hashes(encodeLila(document, preserved));
    for (const entry of Object.keys(hotelMapEntries('broken'))) expect(after[entry], entry).toBe(before[entry]);
  });

  it('the cycle and values variants load and round-trip', () => {
    for (const variant of ['cycle', 'values'] as const) {
      const bytes = hotelWithMaps(variant);
      const { document, preserved } = decodeLilaArchive(bytes);
      expect(document.problems, variant).toBeUndefined();
      const before = hashes(bytes);
      const after = hashes(encodeLila(document, preserved));
      for (const entry of Object.keys(hotelMapEntries(variant))) expect(after[entry], `${variant} ${entry}`).toBe(before[entry]);
    }
  });

  it('a version 2 archive whose only map is excluded is version 3 (§ 1.2, "readable or not")', () => {
    const two = { ...hotelRepository() };
    delete (two as { formatVersion?: 3 }).formatVersion;
    delete (two as { catalog?: unknown }).catalog;
    const files = unzipSync(encodeLila(two));
    expect(JSON.parse(Buffer.from(files['lila-project.json']!).toString('utf8')).version).toBe(2);
    files['maps/map-n3w3rf0rm4t1.json'] = strToU8(JSON.stringify({ formatVersion: 2, id: 'map-n3w3rf0rm4t1', name: 'Newer', revision: 1, nodes: [], links: [] }));
    const { document } = decodeLilaArchive(zipSync(files));
    expect(document.maps).toBeUndefined();
    expect(formatVersionOf(document)).toBe(3);
  });

  it('withMaps: a version 2 document with a map is version 3; no maps keeps the version', () => {
    const two = { ...hotelRepository() };
    delete (two as { formatVersion?: 3 }).formatVersion;
    delete (two as { catalog?: unknown }).catalog;
    expect(formatVersionOf(two)).toBe(2);
    const withOne = withMaps(two, [mapOf('map-h0t3lm4pr00t', HOTEL_MAP)]);
    expect(formatVersionOf(withOne)).toBe(3);
    expect(withOne.maps).toHaveLength(1);
    expect(formatVersionOf(withMaps(two, []))).toBe(2);
    expect(withMaps(withOne, []).maps).toBeUndefined();
    expect(formatVersionOf(withMaps(withOne, []))).toBe(3);
  });

  it('a version 3 document without maps encodes as before and gains no maps/', () => {
    const bytes = encodeLila(hotelRepository());
    expect(lilaEntryNames(bytes).some((n) => n.startsWith('maps/'))).toBe(false);
    // The sha of `encodeLila(hotelRepository())` on origin/lote/a1-v2 at aea91629 (engine 2.0.0-alpha.8).
    expect(sha(bytes)).toBe(BASE_ARCHIVE_SHA);
  });

  it('readProjectDocument refuses an invalid map and a map id twice', () => {
    const hotel = mapOf('map-h0t3lm4pr00t', HOTEL_MAP);
    expect(() => encodeLila({ ...hotelRepository(), maps: [{ ...hotel, name: '' }] })).toThrow(/not a Lila project document/);
    expect(() => encodeLila({ ...hotelRepository(), maps: [hotel, hotel] })).toThrow(/not a Lila project document/);
    expect(() => encodeLila({ ...hotelRepository(), maps: [{ ...hotel, nodes: [{ faulty: true, source: '{' }] }] })).toThrow(/not a Lila project document/);
  });

  it('a hand-made maps/ entry that is not one level deep, or not .json, is kept silently', () => {
    const files = unzipSync(hotelWithMaps());
    files['maps/notes.txt'] = strToU8('notes');
    files['maps/sub/x.json'] = strToU8('{}');
    const { document, preserved } = decodeLilaArchive(zipSync(files));
    expect(document.problems).toBeUndefined();
    expect(Object.keys(preserved.entries).sort()).toEqual(['maps/notes.txt', 'maps/sub/x.json']);
    const after = unzipSync(encodeLila(document, preserved));
    expect(Buffer.from(after['maps/notes.txt']!).toString('utf8')).toBe('notes');
    expect(lilaEntryNames(encodeLila(document, preserved)).slice(-4)).toEqual([BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY, 'maps/notes.txt', 'maps/sub/x.json']);
  });
});

describe('the palette (RM-02 § 2.6)', () => {
  it('holds the table, in its order, without a prototype', () => {
    expect(MAP_PALETTE.blue).toEqual({ fill: '#BBDEFB', stroke: '#0D4372', strokeDark: '#64B5F6', text: '#0D4372' });
    expect(Object.keys(MAP_PALETTE)).toEqual(['blue', 'green', 'yellow', 'orange', 'red', 'purple', 'teal', 'grey']);
    expect((MAP_PALETTE as Record<string, unknown>)['constructor']).toBeUndefined();
  });

  it('equals COLORES of the web app (azul … gris), row by row', () => {
    const source = readFileSync(fileURLToPath(new URL('../../../../apps/web/src/colores.ts', import.meta.url)), 'utf8');
    const ids = ['azul', 'verde', 'amarillo', 'naranja', 'rojo', 'morado', 'turquesa', 'gris'];
    Object.values(MAP_PALETTE).forEach((entry, i) => {
      const row = new RegExp(`id: '${ids[i]}'[^}]*`).exec(source)?.[0] ?? '';
      const field = (name: string): string | undefined => new RegExp(`${name}: '(#[0-9A-Fa-f]{6})'`).exec(row)?.[1];
      expect({ fill: field('fill'), stroke: field('stroke'), strokeDark: field('strokeOscuro'), text: field('stroke') }, ids[i]).toEqual(entry);
    });
  });
});

const BASE_ARCHIVE_SHA = '1efe11486e5bc107dfd0d78d14d15cdbdb69bddc1aa18a39278883f126eb8bf3';

describe('bounds (RM-02 § 3): every call finishes well within 5 s, without recursion', () => {
  const head = '{"formatVersion":1,"id":"map-a","name":"A","revision":1,';
  it('a map at the item limits reads, writes and reads back', () => {
    // Sized so its canonical form still fits in 2 MiB: keeping a map within the bounds is the
    // editor's job (RM-02 § 2.1), not the codec's.
    const nodes = Array.from({ length: MAP_NODES }, (_, i) => ({ id: `node-${i}`, kind: 'process', name: 'x'.repeat(20), x: i + 0.5, y: i, width: 160, height: 60, target: { process: 'process-a' } }));
    const links = Array.from({ length: MAP_LINKS }, (_, i) => ({ id: `link-${i}`, kind: 'flow', from: 'node-1', to: 'node-2' }));
    const text = JSON.stringify({ formatVersion: 1, id: 'map-a', name: 'A', revision: 1, nodes, links });
    const start = performance.now();
    const read = readMap('map-a', text);
    if (!('map' in read)) throw new Error(read.problem);
    const written = serializeMap(read.map);
    const again = readMap('map-a', written);
    expect('map' in again && serializeMap(again.map)).toBe(written);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('an unknown field nested a million deep is kept and written (compactly: the layout would pass the bound), as a fixed point', () => {
    const deep = `${head}"nodes":[],"links":[],"x":${'['.repeat(1_000_000)}${']'.repeat(1_000_000)}}`;
    const start = performance.now();
    const read = readMap('map-a', deep);
    if (!('map' in read)) throw new Error(read.problem);
    const written = serializeMap(read.map);
    expect(written.length).toBeLessThan(2 * deep.length);
    const again = readMap('map-a', written);
    expect('map' in again && serializeMap(again.map)).toBe(written);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('a faulty item nested a million deep is kept and written', () => {
    const deep = `${head}"nodes":[{"id":"node-a","kind":"x","d":${'['.repeat(1_000_000)}${']'.repeat(1_000_000)}}],"links":[]}`;
    const start = performance.now();
    const read = readMap('map-a', deep);
    if (!('map' in read)) throw new Error(read.problem);
    expect(isFaultyMapItem(read.map.nodes[0])).toBe(true);
    expect(serializeMap(read.map).length).toBeLessThan(2 * deep.length);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('no writer emits a map its reader refuses (RM-02 § 2.1, QA of #847)', () => {
  const LIMIT = MAP_FILE_BYTES;
  const archiveWith = (entries: Record<string, string>): Uint8Array => {
    const files = { ...unzipSync(encodeLila(hotelRepository())) };
    for (const [name, text] of Object.entries(entries)) files[name] = strToU8(text);
    return zipSync(files);
  };
  /** A compact map of 2,000 nodes and 4,000 links, padded with a description to `bytes`. */
  function compactMap(id: string, bytes: number): string {
    const nodes = Array.from({ length: MAP_NODES }, (_, i) => ({ id: `node-${String(i).padStart(12, '0')}`, kind: 'process', name: 'n', x: (i % 50) * 200, y: Math.floor(i / 50) * 100, width: 160, height: 60 }));
    const links = Array.from({ length: MAP_LINKS }, (_, i) => ({ id: `link-${String(i).padStart(12, '0')}`, kind: 'flow', from: nodes[i % MAP_NODES]!.id, to: nodes[(i + 1) % MAP_NODES]!.id }));
    const base = JSON.stringify({ formatVersion: 1, id, name: 'Big', description: '', revision: 1, nodes, links });
    return base.replace('"description":""', `"description":"${'d'.repeat(bytes - base.length)}"`);
  }
  /** A map whose unknown field nests 30 deep around short items, `bytes` long. */
  function nestedMap(id: string, bytes: number): string {
    const head = `{"formatVersion":1,"id":"${id}","name":"M","revision":1,"nodes":[],"links":[],"x-big":`;
    const items = Math.floor((bytes - head.length - 61) / 2);
    return `${head}${'['.repeat(30)}${Array(items).fill('1').join(',')}${']'.repeat(30)}}`;
  }

  it('a compact 2,000,000-byte map, renamed and saved, is written within the bound and loads again', () => {
    const text = compactMap('map-b1gc0mp4ct001', 2_000_000);
    expect(text.length).toBe(2_000_000);
    const read = decodeLilaArchive(archiveWith({ 'maps/map-b1gc0mp4ct001.json': text }));
    const map = read.document.maps![0]!;
    const saved = encodeLila(withMaps(read.document, [{ ...map, name: 'Big renamed', revision: 2 }]), read.preserved);
    const written = unzipSync(saved)['maps/map-b1gc0mp4ct001.json']!;
    expect(written.length).toBeLessThanOrEqual(LIMIT);
    const again = decodeLilaArchive(saved);
    expect(again.document.problems).toBeUndefined();
    expect(again.document.maps?.[0]?.name).toBe('Big renamed');
  });

  it('a 2 MiB map nesting short items 30 deep: edited and saved, it is written compactly and loads again, fast', () => {
    const text = nestedMap('map-n3st3d000001', LIMIT - 100);
    const read = decodeLilaArchive(archiveWith({ 'maps/map-n3st3d000001.json': text }));
    const map = read.document.maps![0]!;
    const start = performance.now();
    const saved = encodeLila(withMaps(read.document, [{ ...map, name: 'Nested' }]), read.preserved);
    expect(performance.now() - start).toBeLessThan(2000);
    const written = strFromU8(unzipSync(saved)['maps/map-n3st3d000001.json']!);
    expect(written.length).toBeLessThanOrEqual(LIMIT);
    expect(written.includes('\n')).toBe(false); // Compact: the two-space layout would be ~30 times larger.
    expect(decodeLilaArchive(saved).document.maps?.[0]?.name).toBe('Nested');
  });

  it('an unchanged map whose bytes were lost (a copy, no preserved) survives a save and a reopen', () => {
    const text = compactMap('map-b1gc0mp4ct001', LIMIT);
    const read = decodeLilaArchive(archiveWith({ 'maps/map-b1gc0mp4ct001.json': text }));
    const saved = encodeLila(structuredClone(read.document), null);
    expect(unzipSync(saved)['maps/map-b1gc0mp4ct001.json']!.length).toBeLessThanOrEqual(LIMIT);
    const again = decodeLilaArchive(saved);
    expect(again.document.problems).toBeUndefined();
    expect(again.document.maps).toHaveLength(1);
  });

  it('a map too large even compact is refused with LILA-MAP-LIMIT naming it, and nothing is written', () => {
    const { document } = decodeLilaArchive(hotelWithMaps());
    const hotel = document.maps!.find((m) => m.id === 'map-h0t3lm4pr00t')!;
    const huge = withMaps(document, [{ ...hotel, description: 'd'.repeat(LIMIT) }]);
    expect(() => serializeMap(huge.maps![0]!)).toThrow(/^maps\/map-h0t3lm4pr00t\.json would be larger than 2097152 bytes/);
    try {
      encodeLila(huge);
      expect.unreachable();
    } catch (error) {
      expect((error as { code?: string }).code).toBe('LILA-MAP-LIMIT');
    }
  });

  it('the size of § 8.1 is the size of the file in bytes: a 2 MiB file with invalid UTF-8 is not "larger than"', () => {
    const text = compactMap('map-b1gc0mp4ct001', LIMIT - 10);
    const bytes = strToU8(text);
    // Invalid UTF-8 bytes inside the description: decoded, each becomes U+FFFD (3 bytes).
    const at = text.indexOf('ddd');
    bytes.set([0xff, 0xff, 0xff, 0xff], at);
    const read = readMapBytes('map-b1gc0mp4ct001', bytes);
    expect('map' in read).toBe(true);
    expect(readMapBytes('map-b1gc0mp4ct001', new Uint8Array(LIMIT + 1))).toEqual({ problem: 'larger than 2097152 bytes. Not loaded; kept as is.' });
  });

  it('an unchanged save is cheap: the maps read are written with their bytes without parsing or printing', () => {
    const entries: Record<string, string> = {};
    for (let i = 0; i < 20; i++) entries[`maps/map-n3st3d${String(i).padStart(6, '0')}.json`] = nestedMap(`map-n3st3d${String(i).padStart(6, '0')}`, LIMIT);
    const read = decodeLilaArchive(archiveWith(entries));
    expect(read.document.maps).toHaveLength(20);
    const start = performance.now();
    for (const map of read.document.maps!) expect(mapFileBytes(map, read.preserved.objects[`maps/${map.id}.json`])).toBe(read.preserved.objects[`maps/${map.id}.json`]);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe('the kind of a map (RM-07 § 2, #1154)', () => {
  const head = '{"formatVersion":1,"id":"map-a","name":"A",';
  const tail = '"revision":1,"nodes":[],"links":[]';
  const keys = (text: string): string[] => Object.keys(JSON.parse(text) as object);

  it('a text is written after description and before revision, wherever it was, known or not', () => {
    for (const kind of ['documents', 'planets', 'constructor', '__proto__', '']) {
      const map = mapOf('map-a', `${head}${tail},"x":1,"kind":${JSON.stringify(kind)},"description":"D"}`);
      expect(map.kind).toBe(kind);
      expect(keys(serializeMap(map))).toEqual(['formatVersion', 'id', 'name', 'description', 'kind', 'revision', 'nodes', 'links', 'x']);
      expect(JSON.parse(serializeMap(map))).toMatchObject({ kind });
    }
  });

  it('one that is not text is an unknown field: kept after the known ones, and choosing a kind replaces it', () => {
    for (const json of ['5', 'null', '{"10":1,"2":2}', '["documents"]']) {
      const map = mapOf('map-a', `${head}"kind":${json},${tail},"x":1}`);
      expect(map.kind).toBeUndefined();
      expect(map.unknownFields).toEqual([['kind', json], ['x', '1']]);
      const written = serializeMap(map);
      expect(keys(written)).toEqual(['formatVersion', 'id', 'name', 'revision', 'nodes', 'links', 'kind', 'x']);
      expect(serializeMap(mapOf('map-a', written))).toBe(written);
      for (const chosen of [withMapKind(map, 'documents'), { ...map, kind: 'documents' }]) {
        expect(serializeMap(chosen).match(/"kind"/g)).toHaveLength(1);
        expect(JSON.parse(serializeMap(chosen))).toMatchObject({ kind: 'documents', x: 1 });
      }
      expect(keys(serializeMap(withMapKind(map, undefined)))).not.toContain('kind');
    }
  });

  it('a map without one has the bytes of the base when a process map is chosen', () => {
    expect(serializeMap(withMapKind(mapOf('map-h0t3lm4pr00t', HOTEL_MAP), undefined))).toBe(HOTEL_MAP);
  });
});

describe('object nodes (RM-07 § 3, #1154)', () => {
  const node = (fields: Record<string, unknown>) => ({ id: 'node-a', kind: 'object', x: 0, y: 0, width: 180, height: 72, ...fields });
  const read = (fields: Record<string, unknown>) => mapOf('map-a', file({ nodes: [node(fields)] })).nodes[0]!;

  it('the example of § 8 loads with 5 nodes and no faulty item, as a fixed point', () => {
    const map = mapOf(APPLICATIONS_MAP_ID, APPLICATIONS_MAP);
    expect(map.kind).toBe('applications');
    expect(map.nodes).toHaveLength(5);
    expect(map.nodes.some(isFaultyMapItem)).toBe(false);
    expect(serializeMap(map)).toBe(APPLICATIONS_MAP);
  });

  it('target is absent, or type and object as text, in this order; the other members follow in theirs', () => {
    expect(isFaultyMapItem(read({}))).toBe(false);
    expect(read({ target: { zeta: 1, object: 'system-a', process: 'p', type: 'system', alpha: 2 } })).toMatchObject({
      target: { type: 'system', object: 'system-a', unknownFields: [['zeta', '1'], ['process', '"p"'], ['alpha', '2']] },
    });
    const written = JSON.parse(serializeMap(mapOf('map-a', file({ nodes: [node({ target: { zeta: 1, object: 'o', type: 't' } })] })))) as { nodes: { target: object }[] };
    expect(Object.keys(written.nodes[0]!.target)).toEqual(['type', 'object', 'zeta']);
  });

  it('a target without both, or not text, is a faulty item; so is a process node with target.object', () => {
    for (const target of [{}, { type: 'system' }, { object: 'x' }, { type: 'system', object: 3 }, { process: 'process-a' }, 'x', null]) {
      expect(isFaultyMapItem(read({ target })), JSON.stringify(target)).toBe(true);
    }
    expect(isFaultyMapItem(read({ kind: 'process', target: { object: 'system-a' } }))).toBe(true);
    expect(isFaultyMapItem(read({ kind: 'process', target: { type: 'system', object: 'system-a' } }))).toBe(true);
  });

  it('color is its own; category is kept, ignored', () => {
    expect(read({ color: 'blue', category: 'core' })).toEqual({ ...node({ color: 'blue' }), unknownFields: [['category', '"core"']] });
    expect(isFaultyMapItem(read({ color: 4 }))).toBe(true);
  });

  it('2,000 nodes, half of them objects, load; one more refuses the whole map', () => {
    const nodes = Array.from({ length: MAP_NODES }, (_, i) => (i % 2 === 0
      ? { id: `node-${i}`, kind: 'object', x: i, y: 0, width: 180, height: 72, target: { type: 'system', object: 'system-h0pms00000a1' } }
      : { id: `node-${i}`, kind: 'process', x: i, y: 0, width: 160, height: 60 }));
    const map = mapOf('map-a', file({ nodes }));
    expect(map.nodes.filter(isFaultyMapItem)).toEqual([]);
    expect(serializeMap(map).length).toBeLessThan(MAP_FILE_BYTES / 4);
    expect(problemOf(file({ nodes: [...nodes, { ...nodes[0], id: 'node-x' }] }))).toBe('more than 2000 nodes. Not loaded; kept as is.');
  });

  it('an archive nobody edited keeps the maps and every other entry byte for byte', () => {
    const bytes = mapKindsHotelArchive();
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.problems).toBeUndefined();
    expect(document.maps).toEqual(mapKindsHotel().maps);
    expect(hashes(encodeLila(document, preserved))).toEqual(hashes(bytes));
  });
});
