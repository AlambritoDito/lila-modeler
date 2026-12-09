/**
 * Maps of the synthetic Hotel repository (RM-02, #775; `docs/EXAMPLES_POLICY.md`): the exact texts
 * of `maps/map-h0t3lm4pr00t.json` (canonical) and `maps/map-b4ck0ff1c3x9.json` (hand-formatted),
 * and `hotelWithMaps(variant)`, the `.lila` of `hotelRepository()` with them added. Every entry is
 * zipped with the fixed timestamp `encodeLila` uses, so each archive is deterministic. Reused by
 * every issue of session 5. The same files are in the issue's evidence (`base-*.json`, …).
 */
import { strToU8, unzipSync, zipSync } from 'fflate';

import { encodeLila } from '../../../src/project/index.js';
import { hotelRepository } from './hotel.js';

const canonical = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const CHECK_IN = 'process-h1chk1n0a2b3';
const BILLING = 'process-h2b1ll1ng4c5';
const CHECK_OUT = 'process-h3chk0ut6d7e';
const ARCHIVE = 'process-h4arch1v8f9g';

export const HOTEL_MAP_ID = 'map-h0t3lm4pr00t';
export const BACK_OFFICE_MAP_ID = 'map-b4ck0ff1c3x9';
export const HOTEL_MAP_ENTRY = `maps/${HOTEL_MAP_ID}.json`;
export const BACK_OFFICE_MAP_ENTRY = `maps/${BACK_OFFICE_MAP_ID}.json`;

/** `maps/map-h0t3lm4pr00t.json`, canonical (sha256 `633aef20…`). */
export const HOTEL_MAP = canonical({
  formatVersion: 1,
  id: HOTEL_MAP_ID,
  name: 'Hotel',
  description: 'Macroprocesses of the hotel.',
  revision: 1,
  nodes: [
    { id: 'node-m4n4g3m3nt01', kind: 'group', name: 'Management', x: 40, y: 40, width: 760, height: 120, category: 'management' },
    { id: 'node-pl4nn1ng0001', kind: 'process', name: 'Plan the season', x: 80, y: 70, width: 160, height: 60, parent: 'node-m4n4g3m3nt01' },
    { id: 'node-c0r3gr0up001', kind: 'group', name: 'Guest stay', x: 40, y: 200, width: 760, height: 140, color: 'blue', category: 'core' },
    { id: 'node-ch3ck1n00001', kind: 'process', x: 80, y: 240, width: 160, height: 60, parent: 'node-c0r3gr0up001', target: { process: CHECK_IN } },
    { id: 'node-ch3ck0ut0001', kind: 'process', x: 320, y: 240, width: 160, height: 60, parent: 'node-c0r3gr0up001', target: { process: CHECK_OUT } },
    { id: 'node-supp0rt00001', kind: 'group', name: 'Support', x: 40, y: 380, width: 760, height: 140, color: 'grey', category: 'support' },
    { id: 'node-b1ll1ng00001', kind: 'process', x: 80, y: 420, width: 160, height: 60, parent: 'node-supp0rt00001', target: { process: BILLING } },
    { id: 'node-arch1v300001', kind: 'process', x: 320, y: 420, width: 160, height: 60, parent: 'node-supp0rt00001', color: 'green', target: { process: ARCHIVE } },
    { id: 'node-b4ck0ff1c301', kind: 'process', name: 'Back office', x: 560, y: 420, width: 160, height: 60, parent: 'node-supp0rt00001', target: { map: BACK_OFFICE_MAP_ID } },
    { id: 'node-n0t3l4b3l001', kind: 'label', name: 'Draft for the 2027 season', x: 40, y: 540, width: 240, height: 24 },
  ],
  links: [{ id: 'link-1n2out000001', kind: 'flow', from: 'node-ch3ck1n00001', to: 'node-ch3ck0ut0001', name: 'guest stays' }],
});

/** `maps/map-b4ck0ff1c3x9.json`: one line, no final newline, a fraction, unknown fields out of place (sha256 `c1e7b107…`). */
export const BACK_OFFICE_MAP =
  '{"formatVersion":1,"id":"map-b4ck0ff1c3x9","name":"Back office","x-owner":"kept","revision":2,"nodes":[{"id":"node-b1ll1ng00002","kind":"process","x":80.5,"y":40,"width":160,"height":60,"target":{"process":"process-h2b1ll1ng4c5"}},{"id":"node-n0t3b4ck0001","kind":"label","name":"Invoices and filing","x":80,"y":120,"width":200,"height":24,"zeta":1,"10":"ten","2":"two"}],"links":[]}';

/** `BACK_OFFICE_MAP` as `serializeMap` writes it (sha256 `ccbd3e06…`). */
export const BACK_OFFICE_CANONICAL = `{
  "formatVersion": 1,
  "id": "map-b4ck0ff1c3x9",
  "name": "Back office",
  "revision": 2,
  "nodes": [
    {
      "id": "node-b1ll1ng00002",
      "kind": "process",
      "x": 81,
      "y": 40,
      "width": 160,
      "height": 60,
      "target": {
        "process": "process-h2b1ll1ng4c5"
      }
    },
    {
      "id": "node-n0t3b4ck0001",
      "kind": "label",
      "name": "Invoices and filing",
      "x": 80,
      "y": 120,
      "width": 200,
      "height": 24,
      "zeta": 1,
      "10": "ten",
      "2": "two"
    }
  ],
  "links": [],
  "x-owner": "kept"
}
`;

/** `maps/map-br0k3nr3fs01.json` of the variant `broken`. */
export const BROKEN_MAP = canonical({
  formatVersion: 1,
  id: 'map-br0k3nr3fs01',
  name: 'Broken references',
  revision: 1,
  nodes: [
    { id: 'node-m1ss1ngpr0c1', kind: 'process', x: 0, y: 0, width: 160, height: 60, target: { process: 'process-zz9m1ss1ng00' } },
    { id: 'node-m1ss1ngm4p01', kind: 'process', x: 200, y: 0, width: 160, height: 60, target: { map: 'map-n3w3rf0rm4t1' } },
    { id: 'node-gr0upa000001', kind: 'group', name: 'A', x: 0, y: 100, width: 400, height: 200, parent: 'node-gr0upb000001' },
    { id: 'node-gr0upb000001', kind: 'group', name: 'B', x: 0, y: 100, width: 400, height: 200, parent: 'node-gr0upa000001' },
    { id: 'node-ch1ld0000001', kind: 'process', name: 'Child', x: 20, y: 140, width: 160, height: 60, parent: 'node-gr0upa000001' },
    { id: 'node-l4b3l0000001', kind: 'label', name: 'A note', x: 220, y: 140, width: 120, height: 24 },
    { id: 'node-s3lfc1rcl001', kind: 'process', name: 'Itself', x: 400, y: 0, width: 160, height: 60, target: { map: 'map-br0k3nr3fs01' } },
    { id: 'node-m1ss1ngpr0c1', kind: 'process', name: 'Repeated id', x: 600, y: 0, width: 160, height: 60 },
  ],
  links: [{ id: 'link-t0l4b3l00001', kind: 'flow', from: 'node-ch1ld0000001', to: 'node-l4b3l0000001' }],
});

/** `maps/map-n3w3rf0rm4t1.json` of the variant `broken`: a newer map format. */
export const NEWER_MAP = canonical({ formatVersion: 2, id: 'map-n3w3rf0rm4t1', name: 'Newer', revision: 1, nodes: [], links: [] });

/** `maps/constructor.json` of the variant `ids` (sha256 `d7569e67…`). */
export const CONSTRUCTOR_MAP =
  '{\n  "formatVersion": 1,\n  "id": "constructor",\n  "name": "Constructor",\n  "revision": 1,\n  "nodes": [\n    {\n      "id": "constructor",\n      "kind": "process",\n      "x": 0,\n      "y": 0,\n      "width": 160,\n      "height": 60,\n      "target": {\n        "process": "constructor"\n      }\n    }\n  ],\n  "links": [],\n  "__proto__": {\n    "polluted": true\n  },\n  "10": "ten"\n}\n';

const BASE: Readonly<Record<string, string>> = { [HOTEL_MAP_ENTRY]: HOTEL_MAP, [BACK_OFFICE_MAP_ENTRY]: BACK_OFFICE_MAP };

const VARIANTS: Readonly<Record<'broken' | 'cycle' | 'ids' | 'values', Readonly<Record<string, string>>>> = {
  broken: { 'maps/map-br0k3nr3fs01.json': BROKEN_MAP, 'maps/map-n3w3rf0rm4t1.json': NEWER_MAP },
  cycle: {
    [BACK_OFFICE_MAP_ENTRY]: BACK_OFFICE_MAP.replace(
      '}},{"id":"node-n0t3b4ck0001"',
      '}},{"id":"node-b4ckh0m30001","kind":"process","name":"Up to Hotel","x":300,"y":40,"width":160,"height":60,"target":{"map":"map-h0t3lm4pr00t"}},{"id":"node-n0t3b4ck0001"',
    ),
  },
  ids: {
    'maps/constructor.json': CONSTRUCTOR_MAP,
    'maps/__proto__.json': canonical({ formatVersion: 1, id: '__proto__', name: 'Proto', revision: 1, nodes: [], links: [] }),
    'maps/Hotel.json': canonical({ formatVersion: 1, id: 'Hotel', name: 'Hotel', revision: 1, nodes: [], links: [] }),
    'maps/map-0utofb0unds1.json': canonical({
      formatVersion: 1,
      id: 'map-0utofb0unds1',
      name: 'Too far',
      revision: 1,
      nodes: [{ id: 'node-f4r000000001', kind: 'label', name: 'Far', x: 1000001, y: 0, width: 10, height: 10 }],
      links: [],
    }),
  },
  values: { [HOTEL_MAP_ENTRY]: HOTEL_MAP.replace('"color": "green"', '"color": "pink"').replace('"category": "support"', '"category": "strategy"') },
};

export type HotelMapsVariant = 'broken' | 'cycle' | 'ids' | 'values' | 'nocatalog';

/** The `maps/` entries `hotelWithMaps(variant)` adds, by entry name, in the order they are added. */
export function hotelMapEntries(variant?: HotelMapsVariant): Record<string, string> {
  return { ...BASE, ...(variant === undefined || variant === 'nocatalog' ? {} : VARIANTS[variant]) };
}

/** The fixed timestamp `encodeLila` gives every entry. */
const FIXED_MTIME = new Date(1980, 0, 2, 12, 0, 0, 0);

/**
 * `encodeLila(hotelRepository())` (for `nocatalog`, with no catalog objects) with the `maps/` entries
 * of `variant` added, every entry zipped with the fixed timestamp: a deterministic `.lila`.
 */
export function hotelWithMaps(variant?: HotelMapsVariant): Uint8Array {
  const files: Record<string, Uint8Array> = unzipSync(encodeLila(variant === 'nocatalog' ? { ...hotelRepository(), catalog: [] } : hotelRepository()));
  for (const [name, text] of Object.entries(hotelMapEntries(variant))) files[name] = strToU8(text);
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, [bytes, { mtime: FIXED_MTIME, level: 6 }]])));
}
