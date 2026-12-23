/**
 * #726: a `.lila` made by hand whose `model.bpmn` is not UTF-8 is read with replacement characters,
 * and every tool that reads a process from it says so; one that is UTF-8 says nothing.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createServer } from '../src/server.js';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const dir = mkdtempSync(join(tmpdir(), 'lila-726-'));
const plain = join(dir, 'plain.lila');
const hand = join(dir, 'hand.lila');
let client: Client;

beforeAll(async () => {
  const entries = unzipSync(new Uint8Array(readFileSync(EXAMPLE)));
  const model = new TextDecoder().decode(entries['model.bpmn']).replace(/(<bpmn:startEvent [^>]*name=")/, '$1Café ');
  expect(model).toContain('Café');
  writeFileSync(plain, zipSync({ ...entries, 'model.bpmn': new TextEncoder().encode(model) }));
  // One byte per character, as Windows-1252 has them.
  writeFileSync(hand, zipSync({ ...entries, 'model.bpmn': Uint8Array.from(Buffer.from(model, 'latin1')) }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1' });
  await createServer().connect(b);
  await client.connect(a);
});
afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe.each([
  ['validate_bpmn', (path: string) => ({ path })],
  ['describe_process', (path: string) => ({ path })],
  ['get_process_bpmn', (project: string) => ({ project })],
  ['run_simulation', (model: string) => ({ model, scenario: 'as-is', replications: 1 })],
  ['compare_scenarios', (model: string) => ({ model, scenarios: ['as-is', 'to-be-3-cajeros'], replications: 1 })],
  ['export_diagram', (path: string) => ({ path })],
  ['export_document', (project: string) => ({ project, format: 'html', saveTo: join(dir, 'doc.html') })],
] as const)('%s', (name, args) => {
  const call = async (file: string, locale: string): Promise<{ isError: boolean; text: string }> => {
    const result = (await client.callTool({ name, arguments: { ...args(file), locale, ...(name === 'export_document' ? { overwrite: true } : {}) } })) as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError === true, text: result.content.map((c) => c.text).join('\n') };
  };
  test('warns in both languages, and only then', async () => {
    const [en, es, none] = [await call(hand, 'en'), await call(hand, 'es'), await call(plain, 'en')];
    expect([en.isError, es.isError, none.isError], en.text.slice(0, 300)).toEqual([false, false, false]);
    expect(en.text).toContain('not valid UTF-8');
    expect(es.text).toContain('no son UTF-8 válido');
    expect(none.text).not.toContain('not valid UTF-8');
  }, 30_000);
});

// #1147: the tools that write keep the bytes of a model they do not edit, and refuse to edit it.
test('run_simulation with saveRun keeps the model’s bytes; edit_process writes nothing', async () => {
  const file = join(dir, 'write.lila');
  writeFileSync(file, readFileSync(hand));
  const bytes = () => Buffer.from(unzipSync(new Uint8Array(readFileSync(file)))['model.bpmn']!);
  const original = bytes();
  const saved = (await client.callTool({ name: 'run_simulation', arguments: { model: file, scenario: 'as-is', replications: 1, saveRun: true } })) as { isError?: boolean };
  expect(saved.isError).not.toBe(true);
  expect(bytes().equals(original)).toBe(true);
  const before = readFileSync(file);
  const edited = (await client.callTool({ name: 'edit_process', arguments: { project: file, operations: [{ op: 'rename', id: 'Task_Empacar', name: 'Box it' }] } })) as { isError?: boolean; content: { text: string }[] };
  expect(edited.isError).toBe(true);
  expect(edited.content[0]!.text).toContain('nothing was written');
  expect(readFileSync(file).equals(before)).toBe(true);
}, 30_000);
