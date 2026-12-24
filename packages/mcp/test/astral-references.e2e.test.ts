/** #1444 through the real `lila mcp`: references above U+FFFF are read and written as their characters. Requires `dist/`. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { model, references } from '../../engine/test/astral-references.fixture.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const outline = JSON.parse(readFileSync(join(repo, 'examples/outline/credit-application.json'), 'utf8')) as Record<string, unknown>;

let client: Client;
let cwd: string;

/** The tool's answer, failing the test with the tool's own message when it is an error. */
async function answer(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]?.text ?? '';
  expect(result.isError === true, `${name}: ${text}`).toBe(false);
  return text;
}

beforeAll(async () => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'lila-mcp-astral-')));
  client = new Client({ name: 'lila-astral', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(repo, 'packages/engine/bin/lila.js'), 'mcp'], cwd }));
}, 120_000);

afterAll(async () => {
  await client?.close();
  rmSync(cwd, { recursive: true, force: true });
});

test('a model with references is put, annotated, read and drawn with the characters', async () => {
  writeFileSync(join(cwd, 'spelled.bpmn'), model(references()));
  await answer('create_process', { outline, project: 'p.lila' });
  await answer('put_process_bpmn', { project: 'p.lila', mode: 'add', bpmn: 'spelled.bpmn', name: 'Orders', allowUnsimulatable: true });
  await answer('annotate_element', { project: 'p.lila', process: 'orders', elementId: 'G', documentation: 'Checked' });
  const stored = await answer('get_process_bpmn', { project: 'p.lila', process: 'orders' });
  expect(stored).toContain('Ship 😀🚀');
  expect(stored).not.toMatch(/name=\\?"[^"]*&#/);
  expect(await answer('get_process_outline', { project: 'p.lila', process: 'orders' })).toContain('Ship 😀🚀');
  await answer('export_diagram', { project: 'p.lila', process: 'orders', saveTo: 'p.svg' });
  expect(readFileSync(join(cwd, 'p.svg'), 'utf8')).toContain('Ship 😀🚀');
});
