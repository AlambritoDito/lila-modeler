/**
 * #1222 (RM-09 §§ 2.5, 3.5): the writing MCP tools keep the cards and the frozen files of every
 * version byte for byte, deleting a process that has versions included.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { decodeLila } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { IDS, versionsHotel, versionsHotelLila } from '../../engine/test/project/fixtures/versions-hotel.js';

let client: Client;
let scratch: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-versions-'));
});
afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('every write keeps the cards and the frozen files', async () => {
  const file = join(scratch, 'hotel.lila');
  writeFileSync(file, await versionsHotelLila());
  const { files } = await versionsHotel();
  for (const [name, args] of [
    ['annotate_element', { process: 'check-in', elementId: 'Task_Verify', documentation: 'Checks the booking.' }],
    ['edit_process', { process: 'check-in', operations: [{ op: 'rename', id: 'Task_Verify', name: 'Verify' }] }],
    ['create_catalog_object', { type: 'unit', name: 'Spa' }],
    ['rename_process', { process: 'check-in', name: 'Arrival' }],
    ['delete_process', { process: 'check-in' }],
  ] as [string, Record<string, unknown>][]) {
    const before = readFileSync(file);
    const result = await client.callTool({ name, arguments: { project: file, ...args } });
    expect(result.isError === true, `${name}: ${JSON.stringify(result.content)}`).toBe(false);
    expect(readFileSync(file).equals(before), `${name} wrote nothing`).toBe(false);
    const bytes = new Uint8Array(readFileSync(file));
    const written = Object.entries(unzipSync(bytes)).filter(([n]) => n.startsWith('records/'));
    expect(Object.fromEntries(written.map(([n, content]) => [n, strFromU8(content)])), name).toEqual(files);
    expect(decodeLila(bytes).versions!.map((v) => v.id), name).toEqual(IDS);
  }
});
