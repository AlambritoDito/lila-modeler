/**
 * #1161: `list_maps`, `get_map` and `export_map` over stdio against the real `lila mcp` (needs
 * `dist/`), on the Hotel with map kinds, compared with what `lila` answers on the same file.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeLila, readMap, type MapDocument } from '@lila-modeler/engine/project';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, mapKindsHotelArchive, PROPERTY_SYSTEM } from '../../engine/test/project/fixtures/map-kinds-hotel.js';
import { DATA_MAP_ID, productMapsHotelArchive } from '../../engine/test/project/fixtures/product-maps-hotel.js';

const lilaBin = join(fileURLToPath(new URL('../../../', import.meta.url)), 'packages/engine/bin/lila.js');
const scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-maps-'));
const file = join(scratch, 'hotel.lila');
const big = join(scratch, 'big.lila');
const WIDE = 'map-w1de00000001';
let client: Client;

/** 2,000 boxes of one system, with names that are long once escaped: under 2 MiB, an SVG over 9 MB. */
function wideMap(): MapDocument {
  const nodes = Array.from({ length: 2000 }, (_, i) => ({
    id: `node-${i}`, kind: 'object', name: "'".repeat(850), x: 1000 * (i % 40), y: 100 * Math.floor(i / 40), width: 900, height: 72,
    target: { type: 'system', object: PROPERTY_SYSTEM },
  }));
  const read = readMap(WIDE, JSON.stringify({ formatVersion: 1, id: WIDE, name: 'Wide', revision: 1, nodes, links: [] }));
  if (!('map' in read)) throw new Error(read.problem);
  return read.map;
}

beforeAll(async () => {
  writeFileSync(file, mapKindsHotelArchive());
  writeFileSync(big, encodeLila(mapKindsHotel([wideMap()])));
  client = new Client({ name: 'lila-maps', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: scratch }));
}, 60_000);
afterAll(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: { project: file, ...args } });
  return { text: (result.content as { text: string }[])[0]!.text, isError: result.isError === true };
}
const json = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> => {
  const done = await call(name, args);
  expect(done.isError, done.text).toBe(false);
  return JSON.parse(done.text) as Record<string, any>;
};
const cli = (...argv: string[]): string => execFileSync(process.execPath, [lilaBin, ...argv], { cwd: scratch, encoding: 'utf8', maxBuffer: 1e8 });

test('the three tools give what the CLI gives and write nothing', async () => {
  const before = readFileSync(file);
  for (const locale of ['en', 'es']) {
    const list = await json('list_maps', { locale });
    const whole = JSON.parse(cli('map', 'list', file, '--json', '--locale', locale)) as Record<string, any>;
    expect(list).toEqual({ ...whole, maps: { total: 2, rows: whole['maps'] } });
    for (const map of [APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID]) {
      const show = await json('get_map', { map, locale });
      const all = JSON.parse(cli('map', 'show', file, map, '--json', '--locale', locale)) as Record<string, any>;
      const paged = Object.fromEntries(['nodes', 'links', 'relations', 'warnings'].map((key) => [key, { total: all[key].length, rows: all[key] }]));
      expect(show).toEqual({ ...all, ...paged });
      expect((await json('export_map', { map, locale }))['svg']).toBe(cli('export', 'map', file, map, '--locale', locale));
    }
  }
  expect((await json('list_maps', { offset: 1 }))['maps']).toMatchObject({ total: 2, rows: [{ id: DOCUMENTS_MAP_ID }] });
  const one = await json('get_map', { map: APPLICATIONS_MAP_ID, section: 'relations', offset: 1 });
  expect(Object.keys(one)).toEqual(['file', 'map', 'unreadable', 'notListed', 'relations']);
  expect(one['relations']).toMatchObject({ total: 2, rows: [{ relation: 'uses' }] });
  expect((await call('get_map', { map: APPLICATIONS_MAP_ID, offset: 1 })).isError).toBe(true);
  for (const name of ['get_map', 'export_map']) {
    const refused = await call(name, { map: 'Applications' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(new RegExp(`^${name}: LILA-NO-MAP: `));
  }

  const out = join(scratch, 'map.svg');
  expect(await json('export_map', { map: APPLICATIONS_MAP_ID, saveTo: out })).toEqual({ map: APPLICATIONS_MAP_ID, file: out });
  writeFileSync(out, 'mine');
  expect((await call('export_map', { map: APPLICATIONS_MAP_ID, saveTo: out })).isError).toBe(true);
  expect(readFileSync(out, 'utf8')).toBe('mine');
  expect((await call('export_map', { map: APPLICATIONS_MAP_ID, saveTo: out, overwrite: true })).isError).toBe(false);
  expect((await call('export_map', { map: APPLICATIONS_MAP_ID, saveTo: file, overwrite: true })).isError).toBe(true);
  expect(readFileSync(file).equals(before)).toBe(true);
}, 120_000);

test('get_map has `madeBy` and `usedBy` on products and data entities (#1251)', async () => {
  const products = join(scratch, 'products.lila');
  writeFileSync(products, productMapsHotelArchive());
  const show = await json('get_map', { project: products, map: DATA_MAP_ID });
  const all = JSON.parse(cli('map', 'show', products, DATA_MAP_ID, '--json')) as Record<string, any>;
  expect(show['nodes']).toEqual({ total: 3, rows: all['nodes'] });
  expect(show['nodes'].rows[1]).toMatchObject({ madeBy: 1, usedBy: 1 });
  expect(show['relations'].rows.map((r: { relation: string }) => r.relation)).toEqual(['uses', 'makes', 'relates-to']);
  expect((await json('export_map', { project: products, map: DATA_MAP_ID }))['svg']).toBe(cli('export', 'map', products, DATA_MAP_ID));
}, 60_000);

test('2,000 nodes come in pages of 500, and an SVG over the limit needs saveTo', async () => {
  const first = await json('get_map', { project: big, map: WIDE, section: 'nodes' });
  expect(first['nodes'].total).toBe(2000);
  expect(first['nodes'].rows.length).toBeLessThanOrEqual(500);
  const last = await json('get_map', { project: big, map: WIDE, section: 'nodes', offset: 1900 });
  expect(last['nodes'].rows).toHaveLength(100);
  const whole = await json('get_map', { project: big, map: WIDE });
  expect(whole['nodes'].total).toBe(2000);
  expect(whole['nodes'].rows.length).toBeGreaterThan(0);

  const svg = await call('export_map', { project: big, map: WIDE });
  expect(svg.isError).toBe(true);
  expect(svg.text).toContain('`saveTo`');
  expect(svg.text).toContain('Nothing was written');
  const out = join(scratch, 'wide.svg');
  expect((await call('export_map', { project: big, map: WIDE, saveTo: out })).isError).toBe(false);
  expect(existsSync(out)).toBe(true);
  expect(readFileSync(out).length).toBeGreaterThan(9_000_000);
}, 120_000);
