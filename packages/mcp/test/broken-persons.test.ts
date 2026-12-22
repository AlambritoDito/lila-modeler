/** #1061: no tool prints a person id in the reason of a broken file without `persons`. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { brokenHotel, CUT, LEAK, SHORT } from '../../engine/test/project/fixtures/broken-persons.js';
import { RECEPTIONIST } from '../../engine/test/project/fixtures/hotel.js';
import { CHECK_IN_TIME } from '../../engine/test/project/fixtures/kpi-hotel.js';

let client: Client;
let scratch: string;
let project: string;

beforeAll(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-broken-'));
  project = join(scratch, 'hotel.lila');
  writeFileSync(project, await brokenHotel());
});
afterAll(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** Every block of the answer, the path of a broken person's file aside. */
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name, arguments: { project, ...args } });
  const blocks = result.content as { text?: string }[];
  return blocks.map((b) => b.text ?? '').join('\n').replace(/catalog\/person\/[a-z0-9-]+\.json/g, 'catalog/person/(file)');
}

const WITH_PERSONS: [string, Record<string, unknown>][] = [
  ['get_repository_summary', {}],
  ['get_process_card', { process: 'check-in' }],
  ['get_process_card', { process: 'billing' }],
  ['get_object_card', { id: RECEPTIONIST }],
];

test.each<[string, Record<string, unknown>]>([
  ['get_project', {}],
  ...WITH_PERSONS,
  ['get_kpi_status', {}],
  ['list_kpi_measurements', { kpi: CHECK_IN_TIME }],
])('%s %j prints no person id', async (name, args) => {
  for (const locale of ['en', 'es']) {
    const text = await call(name, { ...args, locale });
    expect(text).not.toMatch(LEAK);
    expect(text).toContain('records/kpi-observation/');
    expect(text).toContain('is not valid JSON');
  }
});

test.each(WITH_PERSONS)('%s %j keeps the quote with persons', async (name, args) => {
  const text = await call(name, { ...args, persons: true });
  expect(text).toContain(SHORT);
  expect(text).toContain(CUT.replace('"', '\\"'));
});
