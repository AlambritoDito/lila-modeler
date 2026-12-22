/**
 * #959 (RM-05 §§ 2, 9.2): the writing MCP tools leave every file under `records/` byte for byte,
 * deleting the measured process included, `delete_catalog_object` refuses a KPI with measurements,
 * and `validate_bpmn` lists what the lint of the whole repository says of them.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { decodeLila, lintCatalog, processesOf } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { CHECK_IN_TIME, GUEST_SATISFACTION } from '../../engine/test/project/fixtures/kpi-hotel.js';
import { hotelWith, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../../engine/test/project/fixtures/measurements-hotel.js';

let client: Client;
let scratch: string;
let file: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-measurements-'));
  file = join(scratch, 'hotel.lila');
});
afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  return { text: (result.content as { type: string; text: string }[])[0]?.text ?? '', isError: result.isError === true };
}

test('every write keeps records/; a KPI with measurements is not deleted', async () => {
  const records: Record<string, string> = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{' };
  writeFileSync(file, await hotelWith(records));
  for (const [name, args] of [
    ['annotate_element', { process: 'check-in', elementId: 'Task_Verify', documentation: 'Checks the booking.' }],
    ['edit_process', { process: 'check-in', operations: [{ op: 'rename', id: 'Task_Verify', name: 'Verify' }] }],
    ['create_catalog_object', { type: 'unit', name: 'Spa' }],
    ['update_catalog_object', { id: CHECK_IN_TIME, baseRevision: 1, name: 'Minutes to check in' }],
    ['rename_process', { process: 'check-in', name: 'Arrival' }],
    ['delete_process', { process: 'check-in' }],
  ] as [string, Record<string, unknown>][]) {
    const before = readFileSync(file);
    const { text, isError } = await call(name, { project: file, ...args });
    expect(isError, `${name}: ${text}`).toBe(false);
    expect(readFileSync(file).equals(before), `${name} wrote nothing`).toBe(false);
    const written = Object.entries(unzipSync(new Uint8Array(readFileSync(file)))).filter(([n]) => n.startsWith('records/'));
    expect(Object.fromEntries(written.map(([n, bytes]) => [n, strFromU8(bytes)])), name).toEqual(records);
  }
  const before = readFileSync(file);
  const refused = await call('delete_catalog_object', { project: file, id: GUEST_SATISFACTION, type: 'kpi' });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('kpi/constructor has measurements (2)');
  expect(readFileSync(file).equals(before)).toBe(true);
});

test('validate_bpmn lists the same measurement warnings as the lint of the whole repository, for every process', async () => {
  const bytes = await hotelWith({ [TIME_ENTRY]: TIME.replace('Task_Verify', 'Task_Gone') });
  writeFileSync(file, bytes);
  const document = decodeLila(bytes);
  const whole = (await lintCatalog(document)).filter((w) => w.code.startsWith('W-MEDICION'));
  expect(whole.map((w) => w.code)).toEqual(['W-MEDICION-AMBITO']);
  for (const { slug } of processesOf(document)) {
    const { text } = await call('validate_bpmn', { path: file, process: slug });
    const listed = (JSON.parse(text) as { catalogWarnings: { code: string }[] }).catalogWarnings;
    expect(listed.filter((w) => w.code.startsWith('W-MEDICION')), slug).toEqual(whole);
  }
});
