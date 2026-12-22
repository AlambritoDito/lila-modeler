/**
 * #1049: an answer over the client's 10 MB read buffer is a refusal with a message, and the
 * connection lives on. Over stdio against the real `lila mcp` (needs `dist/`).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeLila, encodeLila, type CatalogObject } from '@lila-modeler/engine/project';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { riskHotelRepository } from '../../engine/test/project/fixtures/risk-hotel.js';

const lilaBin = join(fileURLToPath(new URL('../../../', import.meta.url)), 'packages/engine/bin/lila.js');
const scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-answer-size-'));
const file = join(scratch, 'big.lila');
let client: Client;

beforeAll(async () => {
  const repository = await riskHotelRepository();
  const roles = Array.from({ length: 40_000 }, (_, i): CatalogObject => ({ type: 'role', id: `role-${String(i).padStart(12, '0')}`, name: 'r'.repeat(200), revision: 1 }));
  writeFileSync(file, await encodeLila({ ...repository, catalog: [...repository.catalog!, ...roles] }));
  client = new Client({ name: 'lila-answer-size', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: scratch }));
}, 120_000);
afterAll(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: { project: file, ...args } });
  return { text: (result.content as { text: string }[])[0]!.text, isError: result.isError === true };
}

test('a list too large is refused, says how to ask for less, and the next call answers', async () => {
  const big = await call('list_catalog', { type: 'role' });
  expect(big.isError).toBe(true);
  expect(big.text).toContain('list_catalog: the answer is too large');
  expect(big.text).not.toContain('`type`');
  expect(big.text).toContain('Use the lila CLI');
  expect((await call('list_catalog', {})).text).toContain('Ask for less with `type`');
  expect(big.text).not.toContain('written');
  const small = await call('list_catalog', { type: 'risk' });
  expect(small.isError).toBe(false);
  expect((await call('list_catalog', { type: 'role', locale: 'es' })).text).toContain('demasiado grande');
}, 120_000);

test('a write whose answer is too large says that it happened; a refusal that wrote nothing says so', async () => {
  const before = readFileSync(file);
  // A name that does not fit the answer: the object is created all the same.
  const name = 'n'.repeat(9_100_000);
  const dry = await call('create_catalog_object', { type: 'unit', name, dryRun: true });
  expect(dry.text).toContain('Nothing was written');
  expect(readFileSync(file).equals(before)).toBe(true);
  const written = await call('create_catalog_object', { type: 'unit', name });
  expect(written.text).toContain('The write HAPPENED');
  expect(decodeLila(readFileSync(file)).catalog!.some((o) => o.name === name)).toBe(true);
}, 120_000);

test('get_process_risks over 65,000 risks does the same', async () => {
  const repository = await riskHotelRepository();
  const risks = Array.from({ length: 65_000 }, (_, i): CatalogObject => ({ type: 'risk', id: `risk-${String(i).padStart(12, '0')}`, name: 'k'.repeat(200), revision: 1 }));
  writeFileSync(file, await encodeLila({ ...repository, catalog: [...repository.catalog!, ...risks] }));
  const big = await call('get_process_risks', {});
  expect(big.isError).toBe(true);
  expect(big.text).toContain('`process`');
  expect((await call('list_catalog', { type: 'unit' })).isError).toBe(false);
}, 120_000);

test('run_simulation names the summary only to a caller that asked for the full result', async () => {
  const scenario = join(scratch, 'big.scenario.json');
  const model = fileURLToPath(new URL('../../../examples/pedido/model.bpmn', import.meta.url));
  const base = JSON.parse(readFileSync(model.replace('model.bpmn', 'as-is.scenario.json'), 'utf8')) as { run: object; resources: object };
  const resources = Object.fromEntries(Array.from({ length: 40_000 }, (_, i) => [`idle-${i}-${'r'.repeat(200)}`, { capacity: 1 }]));
  writeFileSync(scenario, JSON.stringify({ ...base, model, run: { ...base.run, replications: 1 }, resources: { ...base.resources, ...resources } }));
  const run = async (detail: string): Promise<string> =>
    ((await client.callTool({ name: 'run_simulation', arguments: { model, scenario, detail } })).content as { text: string }[])[0]!.text;
  expect(await run('full')).toContain('Ask for less with `detail: "summary"`, or use');
  const summary = await run('summary');
  expect(summary).toContain('too large');
  expect(summary).not.toContain('Ask for less');
}, 120_000);
