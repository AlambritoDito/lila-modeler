/**
 * The two maps of RM-08 on the Hotel with products (#1251, `docs/PRODUCTS_AND_DATA.md` § 9), over
 * `productsHotel(RELATED_BOOKING)` with the BPMN of § 9 in Check-in:
 *
 * - `maps/map-data0000001a.json`, exactly the data map of § 9;
 * - `maps/map-pr0duct0000a.json`, a product map with Check-in, Hotel stay, Room night and Breakfast.
 */
import { encodeLila, readMap, withMaps, type CatalogObject, type MapDocument, type ProjectDocument } from '../../../src/project/index.js';
import { BOOKING, BREAKFAST, GUEST, HOTEL_STAY, productsHotel, RELATED_BOOKING, ROOM_NIGHT, withMakesAndUses } from './products-hotel.js';

export const DATA_MAP_ID = 'map-data0000001a';
export const PRODUCT_MAP_ID = 'map-pr0duct0000a';
const CHECK_IN_NODE = { id: 'node-ch3ck1n00001', kind: 'process', x: 0, y: 6, width: 160, height: 60, target: { process: 'process-h1chk1n0a2b3' } };

const box = (id: string, x: number, y: number, type: string, object: string): Record<string, unknown> =>
  ({ id, kind: 'object', x, y, width: 180, height: 72, target: { type, object } });

const canonical = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export const DATA_MAP = canonical({
  formatVersion: 1,
  id: DATA_MAP_ID,
  name: 'Front office data',
  kind: 'data',
  revision: 1,
  nodes: [CHECK_IN_NODE, box('node-b00k1ng00001', 260, 0, 'data-entity', BOOKING), box('node-gu3st0000001', 560, 0, 'data-entity', GUEST)],
  links: [],
});

export const PRODUCT_MAP = canonical({
  formatVersion: 1,
  id: PRODUCT_MAP_ID,
  name: 'Front office products',
  kind: 'products',
  revision: 1,
  nodes: [
    CHECK_IN_NODE,
    box('node-st4y00000001', 260, 0, 'product', HOTEL_STAY),
    box('node-r00m00000001', 560, -60, 'product', ROOM_NIGHT),
    box('node-brkf00000001', 560, 60, 'product', BREAKFAST),
  ],
  links: [],
});

export function mapOfText(text: string): MapDocument {
  const read = readMap((JSON.parse(text) as { id: string }).id, text);
  if (!('map' in read)) throw new Error(read.problem);
  return read.map;
}

/** The repository of § 9 with the two maps, or with `maps`; `more` are catalog objects, as in `productsHotel`. */
export function productMapsHotel(maps?: readonly MapDocument[], ...more: readonly CatalogObject[]): ProjectDocument {
  return withMaps(withMakesAndUses(productsHotel(RELATED_BOOKING, ...more)), maps ?? [mapOfText(DATA_MAP), mapOfText(PRODUCT_MAP)]);
}

export const productMapsHotelArchive = (): Uint8Array => encodeLila(productMapsHotel());
