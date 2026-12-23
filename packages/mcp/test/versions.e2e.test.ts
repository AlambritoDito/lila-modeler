/**
 * #1224: `validate_bpmn` gives the warnings of saved versions as `lila validate` does, and
 * `patch_scenario` does not write in a saved version; over stdio against the real `lila mcp` (needs `dist/`).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { versionsQualityLila } from '../../engine/test/project/fixtures/quality-versions.js';
import { cardEntry, frozenEntry, RELEASED, versionsHotel, versionsHotelLila } from '../../engine/test/project/fixtures/versions-hotel.js';

const lilaBin = join(fileURLToPath(new URL('../../../', import.meta.url)), 'packages/engine/bin/lila.js');
const scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-versions-'));
const file = join(scratch, 'hotel.lila');
const repository = join(scratch, 'repository');
let client: Client;

beforeAll(async () => {
  const hotel = await versionsHotel();
  const model = frozenEntry(RELEASED, 'model.bpmn');
  writeFileSync(file, await versionsHotelLila({ [model]: hotel.files[model]!.replace('Verify booking', 'Verify bookinG') }));
  for (const [name, bytes] of Object.entries(unzipSync(await versionsHotelLila()))) {
    mkdirSync(dirname(join(repository, name)), { recursive: true });
    writeFileSync(join(repository, name), bytes);
  }
  client = new Client({ name: 'lila-versions', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: scratch }));
}, 60_000);
afterAll(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  return { text: (result.content as { text: string }[])[0]!.text, isError: result.isError === true };
}

test('validate_bpmn warns about the changed content of a version', async () => {
  const answer = await call('validate_bpmn', { path: file, process: 'check-in', locale: 'es' });
  const { catalogWarnings } = JSON.parse(answer.text) as { catalogWarnings: { code: string; message: string }[] };
  expect(catalogWarnings.filter((w) => w.code.startsWith('W-VERSION'))).toEqual([
    { code: 'W-VERSION-CAMBIADA', file: cardEntry(RELEASED), version: RELEASED, message: `${cardEntry(RELEASED)}: model.bpmn cambió después de crear la versión.` },
  ]);
}, 60_000);

test('validate_bpmn gives the two absent elements of the quality records over saved versions (#1293)', async () => {
  const path = join(scratch, 'quality.lila');
  writeFileSync(path, await versionsQualityLila());
  const answer = await call('validate_bpmn', { path, process: 'check-in' });
  const { catalogWarnings } = JSON.parse(answer.text) as { catalogWarnings: { code: string; message: string }[] };
  expect(catalogWarnings.filter((w) => w.code.startsWith('W-REGISTRO')).map((w) => w.message.replace(/^.*?: about names |, which .*$/g, ''))).toEqual(
    ['__proto__', 'toString'].map((element) => `${element} (process process-h1chk1n0a2b3)`),
  );
}, 60_000);

test('patch_scenario writes nothing in the folder of a saved version', async () => {
  const scenario = join(repository, frozenEntry(RELEASED, 'as-is.scenario.json'));
  const before = readFileSync(scenario, 'utf8');
  const patch = [{ op: 'replace', path: '/name', value: 'Changed' }];
  for (const extra of [{}, { saveTo: join(dirname(scenario), 'new.scenario.json') }]) {
    const answer = await call('patch_scenario', { scenario, patch, ...extra });
    expect(answer).toMatchObject({ isError: true });
    expect(answer.text).toContain(`E-VERSION: this file belongs to a saved version of ${repository}; open the repository instead.`);
  }
  expect(readFileSync(scenario, 'utf8')).toBe(before);
}, 60_000);
