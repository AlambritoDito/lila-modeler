/**
 * #1011: `get_process_sipoc` and `annotate_element` with `suppliers` and `customers`, over stdio
 * against the real `lila mcp` (needs `dist/`).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeLila, encodeLila, processesOf, processSipoc, processSipocWithoutPersons } from '@lila-modeler/engine/project';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { BOOKING, HOTEL_STAY, productsHotel, withMakesAndUses } from '../../engine/test/project/fixtures/products-hotel.js';
import { NIGHT_CLEANING, PERSON_SUPPLIER, sipocHotelRepository } from '../../engine/test/project/fixtures/sipoc-hotel.js';

const lilaBin = join(fileURLToPath(new URL('../../../', import.meta.url)), 'packages/engine/bin/lila.js');
const scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-sipoc-'));
const file = join(scratch, 'sipoc.lila');
let client: Client;

beforeAll(async () => {
  writeFileSync(file, await encodeLila(await sipocHotelRepository()));
  client = new Client({ name: 'lila-sipoc', version: '0' });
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
const json = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => JSON.parse((await call(name, args)).text) as Record<string, unknown>;
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test('the answer is the engine object, without persons unless asked', async () => {
  const document = decodeLila(readFileSync(file));
  const id = processesOf(document).find((p) => p.slug === 'check-in')!.id!;
  const sipoc = await processSipoc(document, id);
  expect(await json('get_process_sipoc', { process: 'check-in' })).toEqual(plain(processSipocWithoutPersons(sipoc)));
  expect((await call('get_process_sipoc', { process: id })).text).not.toContain(PERSON_SUPPLIER);
  expect(await json('get_process_sipoc', { process: 'check-in', persons: true })).toEqual(plain(sipoc));
  expect((await call('get_process_sipoc', {})).isError).toBe(true);
  const { tools } = await client.listTools();
  expect(tools.find((tool) => tool.name === 'get_process_sipoc')!.annotations?.readOnlyHint).toBe(true);
  expect(tools.find((tool) => tool.name === 'annotate_element')!.annotations?.readOnlyHint).not.toBe(true);
}, 60_000);

test('annotate_element writes and clears suppliers, a unit called constructor included', async () => {
  const at = { process: 'billing', elementId: 'Process_Billing' };
  const written = await json('annotate_element', { ...at, suppliers: [{ type: 'unit', ref: NIGHT_CLEANING }] });
  expect(written).toMatchObject({ changed: true, removedFromPools: 0, after: { suppliers: [{ type: 'unit', ref: NIGHT_CLEANING }] } });
  expect((await call('get_process_sipoc', { process: 'billing' })).text).toContain('"name": "Night cleaning"');
  expect(await json('annotate_element', { ...at, suppliers: [] })).toMatchObject({ changed: true, written: true });
  expect((await json('annotate_element', { ...at, suppliers: [] })).changed).toBe(false);
  const refused = await call('annotate_element', { ...at, suppliers: [{ type: 'person', ref: PERSON_SUPPLIER }], locale: 'es' });
  expect(refused).toEqual({ isError: true, text: 'annotate_element: un proveedor o cliente es un rol o una unidad, no "person".' });
}, 60_000);

test('an answer over the size limit is refused and the connection lives on', async () => {
  const document = decodeLila(readFileSync(file));
  const catalog = document.catalog!.map((o) => (o.id === NIGHT_CLEANING ? { ...o, name: 'n'.repeat(9_100_000) } : o));
  writeFileSync(file, await encodeLila({ ...document, catalog }));
  expect((await call('annotate_element', { process: 'billing', elementId: 'Process_Billing', suppliers: [{ type: 'unit', ref: NIGHT_CLEANING }] })).isError).toBe(false);
  const big = await call('get_process_sipoc', { process: 'billing' });
  expect(big.isError).toBe(true);
  expect(big.text).toContain('get_process_sipoc: the answer is too large');
  expect((await call('get_process_sipoc', { process: 'check-in' })).isError).toBe(false);
}, 60_000);

test('products and data are listed with their type, in the tool and in the text of the CLI (#1249)', async () => {
  const products = join(scratch, 'products.lila');
  writeFileSync(products, await encodeLila(withMakesAndUses(productsHotel(), '<lilaobjects:uses type="product" ref="person-x" />')));
  const answer = await json('get_process_sipoc', { project: products, process: 'check-in' }) as { tables: { inputs: unknown[]; outputs: unknown[] }[] };
  expect(answer.tables[0]!.inputs).toMatchObject([{ type: 'data-entity', id: BOOKING, name: 'Booking' }, { type: 'product', id: 'a person (name left out)' }]);
  expect(answer.tables[0]!.outputs).toMatchObject([{ type: 'data-entity', id: BOOKING }, { type: 'product', id: HOTEL_STAY, name: 'Hotel stay' }]);
  const text = execFileSync(process.execPath, [lilaBin, 'insights', 'sipoc', products, '--process', 'check-in'], { encoding: 'utf8' });
  expect(text).toContain(`data-entity Booking (${BOOKING}): `);
  expect(text).toContain(`product Hotel stay (${HOTEL_STAY}): `);
  expect(text).toContain('product a person (name left out): ');
  expect(text).not.toContain('person-x');
}, 60_000);
