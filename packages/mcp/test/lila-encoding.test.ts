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

import { MAX_ANSWER_BYTES } from '../src/answer-size.js';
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

// #1311: every tool passes through one place, which names what it opened.
describe('a model and a scenario that are not UTF-8', () => {
  const both = join(dir, 'both.lila');
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError === true, texts: result.content.map((c) => c.text) };
  };
  const MODEL = 'has bytes that are not valid UTF-8';
  const count = (texts: string[], part: string): number => texts.join('\n').split(part).length - 1;
  beforeAll(() => {
    const entries = unzipSync(new Uint8Array(readFileSync(hand)));
    const scenario = new TextDecoder().decode(entries['as-is.scenario.json']).replace(/"description": *"/, '"description": "Café ');
    writeFileSync(both, zipSync({ ...entries, 'as-is.scenario.json': Uint8Array.from(Buffer.from(scenario, 'latin1')) }));
  });

  test.each([
    ['get_process_outline', {}],
    ['get_scenario', { scenario: 'to-be-3-cajeros' }],
    ['get_project', {}],
    ['list_catalog', {}],
    ['get_raci_matrix', {}],
    ['find_usages', { id: 'role-x' }],
    ['rename_scenario', { scenario: 'to-be-3-cajeros', name: 'Later', dryRun: true }],
  ])('%s names both once, in the call’s language, every time', async (name, args) => {
    for (const locale of ['en', 'en', 'es']) {
      const { texts } = await call(name, { project: both, locale, ...args });
      expect(count(texts, locale === 'en' ? MODEL : 'no son UTF-8 válido'), texts.join('\n').slice(0, 500)).toBe(2);
    }
    expect(count((await call(name, { project: plain, ...args })).texts, MODEL)).toBe(0);
  });

  test('the JSON answer still parses, with the warnings in `encodingWarning`', async () => {
    const { texts } = await call('get_process_bpmn', { project: both });
    expect(texts).toHaveLength(1);
    expect((JSON.parse(texts[0]!) as { encodingWarning: string }).encodingWarning.split('\n')).toHaveLength(2);
  });

  test('structured content is left as it was: the warnings go in text blocks', async () => {
    const result = (await client.callTool({ name: 'run_simulation', arguments: { model: both, scenario: 'to-be-3-cajeros', replications: 1 } })) as {
      structuredContent: object;
      content: { text: string }[];
    };
    expect(result.structuredContent).not.toHaveProperty('encodingWarning');
    expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
    expect(count(result.content.map((c) => c.text), MODEL)).toBe(2);
  });

  test('calls that run at the same time keep their own warnings and language', async () => {
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, i) => call('get_process_outline', { project: i % 3 === 2 ? plain : both, locale: i % 2 === 0 ? 'en' : 'es' })),
    );
    answers.forEach(({ texts }, i) => {
      expect([count(texts, MODEL), count(texts, 'no son UTF-8 válido')]).toEqual(i % 3 === 2 ? [0, 0] : i % 2 === 0 ? [2, 0] : [0, 2]);
    });
  });

  test.each([
    ['edit_process', { operations: [{ op: 'rename', id: 'Task_Empacar', name: 'Box it' }] }],
    ['annotate_element', { elementId: 'Task_Empacar', documentation: 'x' }],
    ['define_attribute', { name: 'SLA', type: 'text', appliesTo: 'task' }],
    ['rename_scenario', { scenario: 'as-is', name: 'Now' }],
    ['patch_scenario', { scenario: 'as-is', patch: [{ op: 'replace', path: '/run/seed', value: 99 }] }],
  ])('%s with dryRun refuses what the real call refuses', async (name, args) => {
    const before = readFileSync(both);
    const [dry, real] = [await call(name, { project: both, ...args, dryRun: true }), await call(name, { project: both, ...args })];
    expect(dry.isError, dry.texts.join('\n')).toBe(true);
    expect(dry).toEqual(real);
    expect(readFileSync(both).equals(before)).toBe(true);
  });

  test('patch_scenario on a .json that is not UTF-8: dryRun refuses what the real call refuses', async () => {
    const entries = unzipSync(new Uint8Array(readFileSync(both)));
    const file = join(dir, 'loose.json');
    writeFileSync(join(dir, 'model.bpmn'), entries['model.bpmn']!);
    writeFileSync(file, entries['as-is.scenario.json']!);
    const args = { scenario: file, patch: [{ op: 'replace', path: '/run/seed', value: 99 }] };
    const [dry, real] = [await call('patch_scenario', { ...args, dryRun: true }), await call('patch_scenario', args)];
    expect(dry.isError, dry.texts.join('\n')).toBe(true);
    expect(dry).toEqual(real);
    expect(readFileSync(file).equals(entries['as-is.scenario.json']!)).toBe(true);
  });

  test('a warning does not push an answer over the size limit', async () => {
    const big = join(dir, 'big.lila');
    const entries = unzipSync(new Uint8Array(readFileSync(both)));
    const padded = (length: number) =>
      writeFileSync(big, zipSync({ ...entries, 'model.bpmn': Buffer.concat([entries['model.bpmn']!, Buffer.from(`<!--${'a'.repeat(length)}-->`)]) }));
    const ask = async () => (await client.callTool({ name: 'get_process_bpmn', arguments: { project: big } })) as { isError?: boolean; content: { text: string }[] };
    padded(0);
    const small = Buffer.byteLength(JSON.stringify(await ask()));
    // With the model's warning alone it would fit; the scenario's does not.
    padded(MAX_ANSWER_BYTES - small + 50);
    const answer = await ask();
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(MAX_ANSWER_BYTES);
    expect(answer.isError).toBe(true);
    expect(count(answer.content.map((c) => c.text), MODEL)).toBe(2);
  }, 30_000);
});
