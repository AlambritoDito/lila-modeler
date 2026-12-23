/**
 * #1367 through the MCP server: the answer of a tool that writes names the damaged entries it
 * carried, in its JSON or, beside a `structuredContent`, in a block of its own.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { ATTACHMENT, damagedHotel, MAP } from '../../engine/test/project/fixtures/damaged-hotel.js';
import { createServer } from '../src/server.js';

let client: Client;
let scratch: string;
let file: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  // As a client does, so that a `structuredContent` is checked against the tool's `outputSchema`.
  await client.listTools();
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-damaged-'));
  file = join(scratch, 'pedido.lila');
  const base = unzipSync(new Uint8Array(readFileSync(new URL('../../../examples/pedido.lila', import.meta.url))));
  writeFileSync(file, damagedHotel({ base }));
});

afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  const result = await client.callTool({ name, arguments: args });
  const texts = (result.content as { text: string }[]).map((block) => block.text);
  expect(result.isError, texts.join('\n')).not.toBe(true);
  return texts.map((text) => JSON.parse(text) as Record<string, unknown>);
}

const define = (name: string, more: Record<string, unknown> = {}): Promise<Record<string, unknown>[]> =>
  call('define_attribute', { project: file, name, type: 'number', appliesTo: 'task', ...more });

describe('a tool that writes says which damaged entries it carried (#1367)', () => {
  test('in its answer, in the language of the call, once', async () => {
    const [dry] = await define('SLA', { dryRun: true });
    expect(dry).not.toHaveProperty('damagedCarried');
    const [first] = await define('SLA', { locale: 'es' });
    expect(first!['damagedCarried']).toEqual([ATTACHMENT, MAP]);
    expect(first!['damagedCarriedWarning']).toContain('conservó entradas dañadas');
    const [second] = await define('Cost centre');
    expect(second).not.toHaveProperty('damagedCarried');
  });

  test('run_simulation with saveRun says it beside its structured result', async () => {
    const answers = await call('run_simulation', { model: file, scenario: 'as-is', seed: 1, replications: 1, saveRun: true });
    const said = answers.filter((answer) => 'damagedCarried' in answer);
    expect(said).toEqual([{ damagedCarried: [ATTACHMENT, MAP], damagedCarriedWarning: expect.stringContaining('kept damaged entries') }]);
    expect(answers[0]).not.toHaveProperty('damagedCarried');
  });
});
