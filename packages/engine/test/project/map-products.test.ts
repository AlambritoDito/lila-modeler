/**
 * #1251 (RM-08 § 8, `docs/PRODUCTS_AND_DATA.md`): product maps and data maps, their object types,
 * the three relations they add and the two numbers of a product and a data entity.
 */
import { readFileSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  createMap,
  deleteCatalogObject,
  lintMaps,
  mapOutline,
  mapRelations,
  processesOf,
  renderMapSvg,
  usageOfReadable,
  withProcesses,
  type MapDocument,
  type MapOutlineItem,
  type MapRelations,
  type ProjectDocument,
  type RenderMapSvgOptions,
} from '../../src/project/index.js';
import { DATA_MAP, DATA_MAP_ID, mapOfText, PRODUCT_MAP, PRODUCT_MAP_ID, productMapsHotel } from './fixtures/product-maps-hotel.js';
import { BOOKING, BREAKFAST, entity, GUEST, HOTEL_STAY, product, ROOM_NIGHT } from './fixtures/products-hotel.js';

const GOLDEN = new URL('./golden/map-data.svg', import.meta.url);
const [BOOKING_NODE, GUEST_NODE, CHECK_IN] = ['node-b00k1ng00001', 'node-gu3st0000001', 'node-ch3ck1n00001'];

const relationsOf = async (document: ProjectDocument, mapId: string): Promise<MapRelations> =>
  mapRelations(document, mapId, (await usageOfReadable(document)).index);
const svgOf = async (document: ProjectDocument, mapId: string, options: RenderMapSvgOptions = {}): Promise<string> =>
  renderMapSvg(document, mapId, { relations: await relationsOf(document, mapId), ...options });
/** The text lines of one box. */
const boxLines = (svg: string, node: string): string[] =>
  [...svg.split(`<g data-map-node="${node}">`)[1]!.split('</g>')[0]!.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]!);
const triples = (relations: MapRelations): unknown[] => relations.relations.map((r) => [r.relation, r.from, r.to, ...(r.labels ?? [])]);
const objectItems = (items: readonly MapOutlineItem[]): Record<string, unknown>[] =>
  items.filter((i) => 'kind' in i && i.kind === 'object') as unknown as Record<string, unknown>[];
const mapWith = (nodes: readonly object[], kind = 'data'): MapDocument =>
  mapOfText(JSON.stringify({ formatVersion: 1, id: 'map-t3st00000001', name: 'T', kind, revision: 1, nodes, links: [] }));
const box = (i: number, type: string, object: string): object =>
  ({ id: `node-${i}`, kind: 'object', x: 300 * i, y: 0, width: 180, height: 72, target: { type, object } });

describe('the data map of § 9', () => {
  const document = productMapsHotel();

  it('loads with 3 drawn nodes, and lint says nothing of either map', () => {
    expect(mapOutline(document, DATA_MAP_ID)).toHaveLength(3);
    expect(lintMaps(document)).toEqual([]);
  });

  it('Check-in uses Booking, makes it, and Booking relates to Guest, with their numbers', async () => {
    const relations = await relationsOf(document, DATA_MAP_ID);
    expect(triples(relations)).toEqual([
      ['uses', CHECK_IN, BOOKING_NODE], ['makes', CHECK_IN, BOOKING_NODE], ['relates-to', BOOKING_NODE, GUEST_NODE, 'made by'],
    ]);
    const items = objectItems(mapOutline(document, DATA_MAP_ID, { relations }));
    expect(items.map((i) => [i['id'], i['madeBy'], i['usedBy']])).toEqual([[BOOKING_NODE, 1, 1], [GUEST_NODE, 0, 0]]);
    expect(Object.keys(items[0]!)).toEqual(['kind', 'id', 'name', 'target', 'madeBy', 'usedBy']);
  });

  it('matches the golden SVG (LILA_UPDATE_GOLDEN=1 rewrites it), with the words of § 8 in both languages', async () => {
    const svg = await svgOf(document, DATA_MAP_ID);
    if (process.env.LILA_UPDATE_GOLDEN === '1') writeFileSync(GOLDEN, svg);
    expect(svg).toBe(readFileSync(GOLDEN, 'utf8'));
    expect(boxLines(svg, BOOKING_NODE)).toEqual(['Data entity', 'Booking', 'Made by: 1 · Used by: 1']);
    expect(boxLines(svg, GUEST_NODE)).toEqual(['Data entity', 'Guest', 'Made by: 0 · Used by: 0']);
    const spanish = await svgOf(document, DATA_MAP_ID, { locale: 'es' });
    expect(boxLines(spanish, BOOKING_NODE)).toEqual(['Entidad de datos', 'Booking', 'Producido por: 1 · Usado por: 1']);
  });
});

describe('the product map', () => {
  it('two has-component lines and one makes, in the order of § 8; a process that only makes does not use', async () => {
    const document = productMapsHotel();
    const relations = await relationsOf(document, PRODUCT_MAP_ID);
    expect(triples(relations)).toEqual([
      ['has-component', 'node-st4y00000001', 'node-r00m00000001'],
      ['has-component', 'node-st4y00000001', 'node-brkf00000001'],
      ['makes', CHECK_IN, 'node-st4y00000001'],
    ]);
    const svg = await svgOf(document, PRODUCT_MAP_ID, { locale: 'es' });
    expect(boxLines(svg, 'node-st4y00000001')).toEqual(['Producto', 'Hotel stay', 'Producido por: 1 · Usado por: 0']);
  });

  it('a component of itself draws no line, and a loop of components gives its lines', async () => {
    const own = productMapsHotel([mapWith([box(0, 'product', ROOM_NIGHT)], 'products')], product(ROOM_NIGHT, 'Room night', [ROOM_NIGHT]));
    expect((await relationsOf(own, 'map-t3st00000001')).relations).toEqual([]);
    const looped = productMapsHotel(
      [mapWith([box(0, 'product', ROOM_NIGHT), box(1, 'product', BREAKFAST)], 'products')],
      product(ROOM_NIGHT, 'Room night', [BREAKFAST]), product(BREAKFAST, 'Breakfast', [ROOM_NIGHT, HOTEL_STAY]),
    );
    expect(triples(await relationsOf(looped, 'map-t3st00000001'))).toEqual([['has-component', 'node-0', 'node-1'], ['has-component', 'node-1', 'node-0']]);
    expect((await svgOf(looped, 'map-t3st00000001')).match(/data-map-relation="has-component"[^>]*data-both="true"/g)).toHaveLength(1);
  });
});

describe('relates-to (§ 3.3)', () => {
  it('an entity related to itself is a loop with its label; two labels on one pair share a line', async () => {
    const booking = entity(BOOKING, 'Booking', undefined, {
      relatesTo: [{ ref: BOOKING, label: 'replaces' }, { ref: GUEST, label: 'made by' }, { ref: GUEST, label: 'billed to' }, { ref: GUEST, label: 'made by' }],
    });
    const document = productMapsHotel([mapOfText(DATA_MAP)], booking);
    const relations = await relationsOf(document, DATA_MAP_ID);
    expect(triples(relations).slice(2)).toEqual([
      ['relates-to', BOOKING_NODE, BOOKING_NODE, 'replaces'], ['relates-to', BOOKING_NODE, GUEST_NODE, 'made by', 'billed to'],
    ]);
    const svg = await svgOf(document, DATA_MAP_ID);
    expect(svg).toContain('>replaces</tspan>');
    expect(svg).toContain('>made by, billed to</tspan>');
    expect(svg.match(/data-map-relation="relates-to"/g)).toHaveLength(2);
  });

  it('entries that are not relations say nothing; an id `constructor` is an id like any other (#762)', async () => {
    const odd = entity('constructor', 'Constructor', undefined, {
      relatesTo: [null, 'x', [GUEST], {}, { ref: 7 }, { ref: 'constructor-b', label: 7 }, { ref: '__proto__' }],
    });
    const document = productMapsHotel([mapWith([box(0, 'data-entity', 'constructor'), box(1, 'data-entity', 'constructor-b')])], odd, entity('constructor-b', 'Other'));
    const relations = await relationsOf(document, 'map-t3st00000001');
    expect(relations.relations).toEqual([{ relation: 'relates-to', from: 'node-0', to: 'node-1', drawn: true }]);
    expect(await svgOf(document, 'map-t3st00000001')).toContain('>Constructor</tspan>');
  });
});

describe('the boxes (RM-07 § 3)', () => {
  it('createMap writes the two kinds as any other', () => {
    for (const kind of ['products', 'data']) {
      const { map, document } = createMap(productMapsHotel(), { name: 'New', kind });
      expect(map).toMatchObject({ kind, revision: 1, nodes: [], links: [] });
      expect(lintMaps(document)).toEqual([]);
    }
  });

  it('a product on a data map is drawn with its type and numbers, without a warning', async () => {
    const document = productMapsHotel([mapWith([box(0, 'product', ROOM_NIGHT)])]);
    expect(lintMaps(document)).toEqual([]);
    expect(boxLines(await svgOf(document, 'map-t3st00000001'), 'node-0')).toEqual(['Product', 'Room night', 'Made by: 0 · Used by: 0']);
  });

  it('deleting Booking lists its uses and its node; removing the references leaves a placeholder of its name', async () => {
    const document = productMapsHotel();
    const request = { type: 'data-entity', id: BOOKING };
    await expect(deleteCatalogObject(document, request)).rejects.toMatchObject({
      problem: { reason: 'in-use', uses: expect.arrayContaining([expect.objectContaining({ relation: 'makes:data-entity' }), { map: DATA_MAP_ID, node: BOOKING_NODE }]) },
    });
    const done = await deleteCatalogObject(document, { ...request, removeReferences: true });
    const node = done.document.maps!.find((m) => m.id === DATA_MAP_ID)!.nodes[1]!;
    expect(node).toMatchObject({ id: BOOKING_NODE, kind: 'object', name: 'Booking' });
    expect(node).not.toHaveProperty('target');
    expect(done.document.maps!.find((m) => m.id === PRODUCT_MAP_ID)).toEqual(mapOfText(PRODUCT_MAP));
  });

  it('a person id in a product target that resolves to nothing is never printed (§ 17)', async () => {
    const document = productMapsHotel([mapWith([box(0, 'product', 'person-ana'), box(1, 'data-entity', 'person-ana')])]);
    for (const [locale, hidden] of [['en', 'a person (name left out)'], ['es', 'una persona (nombre omitido)']] as const) {
      const svg = await svgOf(document, 'map-t3st00000001', { locale });
      const outline = JSON.stringify(mapOutline(document, 'map-t3st00000001', { locale }));
      for (const out of [svg, outline]) expect(out).not.toContain('person-ana');
      expect(outline).toContain(hidden);
    }
  });
});

describe('the two numbers', () => {
  it('with a process that cannot be read, each is a minimum: `+` on the box', async () => {
    const whole = productMapsHotel();
    const document = withProcesses(whole, processesOf(whole).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<bpmn' } } : p)), { repository: true });
    expect(boxLines(await svgOf(document, DATA_MAP_ID), BOOKING_NODE).join(' ')).toContain('Made by: 1+ · Used by: 1+');
    expect(objectItems(mapOutline(document, DATA_MAP_ID, { relations: await relationsOf(document, DATA_MAP_ID) }))[0]).toMatchObject({ madeBy: 1, usedBy: 1 });
  });

  it('1,000 boxes of Booking and 1,000 of Check-in: 4,000 relations, the rest counted', async () => {
    const nodes = Array.from({ length: 2000 }, (_, i) => ({
      id: `node-${i}`, x: 200 * (i % 40), y: 100 * Math.floor(i / 40), width: 180, height: 72,
      ...(i < 1000 ? { kind: 'process', target: { process: 'process-h1chk1n0a2b3' } } : { kind: 'object', target: { type: 'data-entity', object: BOOKING } }),
    }));
    const document = productMapsHotel([mapWith(nodes)]);
    const { index } = await usageOfReadable(document);
    const start = performance.now();
    const relations = mapRelations(document, 'map-t3st00000001', index);
    renderMapSvg(document, 'map-t3st00000001', { relations });
    expect(performance.now() - start).toBeLessThan(5000);
    expect(relations.relations).toHaveLength(4000);
    expect(relations.notListed).toBe(1_996_000);
  });
});
