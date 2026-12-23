/**
 * #1224: `validate_bpmn` gives the warnings of saved versions as `lila validate` does, and
 * `patch_scenario` does not write in a saved version; over stdio against the real `lila mcp` (needs `dist/`).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { versionsQualityLila } from '../../engine/test/project/fixtures/quality-versions.js';
import { BILLING_2026, cardEntry, frozenEntry, GONE, RELEASED, versionsHotel, versionsHotelLila } from '../../engine/test/project/fixtures/versions-hotel.js';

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

// #1231: the six version tools answer what `lila process version … --json` prints.
const cli = (...args: string[]): { status: number; stdout: string; stderr: string } => {
  const ran = spawnSync(process.execPath, [lilaBin, 'process', 'version', ...args], { cwd: scratch, encoding: 'utf8' });
  return { status: ran.status!, stdout: ran.stdout, stderr: ran.stderr };
};
/** A dry run or a read through both front ends: the same JSON. */
async function same(tool: string, args: Record<string, unknown>, argv: string[]): Promise<Record<string, unknown>> {
  const mcp = await call(tool, args);
  expect(mcp.isError, mcp.text).toBe(false);
  const ran = cli(...argv, '--json');
  expect(ran.status, ran.stderr).toBe(0);
  const [ours, theirs] = [JSON.parse(mcp.text), JSON.parse(ran.stdout)] as [Record<string, unknown>, Record<string, unknown>];
  // The compressed size depends on the new id and the time of each run: a few bytes apart.
  if (typeof theirs['packed'] === 'number') {
    expect(Math.abs((ours['packed'] as number) - theirs['packed'])).toBeLessThanOrEqual(16);
    theirs['packed'] = ours['packed'];
  }
  expect(ours).toEqual(theirs);
  return ours;
}

test('#1231: each case gives the same JSON as the CLI, and writes nothing on a dry run or a refusal', async () => {
  const own = join(scratch, 'six.lila');
  writeFileSync(own, await versionsHotelLila());
  const before = readFileSync(own);
  const project = own;
  const today = '2027-01-01';
  const list = await same('list_process_versions', { project, today }, ['list', own, '--today', today]);
  expect(list['total']).toBe(4);
  await same('list_process_versions', { project, today, check: true, process: 'check-in' }, ['list', own, '--today', today, '--check', '--process', 'check-in']);
  await same('get_process_version', { project, today, id: 'constructor' }, ['show', own, 'constructor', '--today', today]);
  const size = await same('create_process_version', { project, name: '1.1', process: 'check-in', dryRun: true }, ['create', own, '--name', '1.1', '--process', 'check-in', '--dry-run']);
  expect(size['bytes']).toBe(6498);
  expect(Math.abs((size['packed'] as number) - 2634)).toBeLessThanOrEqual(16);
  await same('update_process_version', { project, id: BILLING_2026, state: 'archived', today, dryRun: true }, ['set', own, BILLING_2026, '--state', 'archived', '--today', today, '--dry-run']);
  await same('delete_process_version', { project, id: 'constructor', dryRun: true }, ['delete', own, 'constructor', '--dry-run']);
  const recovered = await same('recover_process_version', { project, id: GONE, as: 'process', dryRun: true }, ['recover', own, GONE, '--as', 'process', '--dry-run']);
  expect(recovered['process']).toBe('night-audit-2025');

  for (const [tool, args, argv, text] of [
    ['get_process_version', { id: 'draft' }, ['show', own, 'draft'], 'E-VERSION: there is no version draft.'],
    ['delete_process_version', { id: RELEASED }, ['delete', own, RELEASED], 'E-VERSION: a released version cannot be deleted; archive it first.'],
    ['recover_process_version', { id: RELEASED, as: 'draft' }, ['recover', own, RELEASED, '--as', 'draft'], 'the current draft is not saved in any version'],
    ['update_process_version', { id: RELEASED, state: 'draft' }, ['set', own, RELEASED, '--state', 'draft'], 'a version cannot go from Released to Draft.'],
    ['update_process_version', { id: 'x', validUntil: '2030-01-01', clearValidUntil: true }, ['set', own, 'x', '--valid-until', '2030-01-01', '--clear-valid-until'], 'not both'],
    ['recover_process_version', { id: RELEASED, as: 'draft', saveDraftAs: 'a', discardDraft: true }, ['recover', own, RELEASED, '--as', 'draft', '--save-draft-as', 'a', '--discard-draft'], 'not both'],
    ['get_process_version', { id: 'x', locale: 'es' }, ['show', own, 'x', '--lang', 'es'], 'E-VERSION: no hay ninguna versión x.'],
  ] as const) {
    for (const dry of tool.startsWith('get_') ? [false] : [false, true]) {
      const mcp = await call(tool, { project, ...args, ...(dry ? { dryRun: true } : {}) });
      expect(mcp.isError).toBe(true);
      expect(mcp.text).toContain(text);
      const ran = cli(...argv, ...(dry ? ['--dry-run'] : []));
      expect(ran.status).toBe(1);
      expect(ran.stderr).toContain(text);
    }
  }
  expect(readFileSync(own).equals(before)).toBe(true);
}, 120_000);

test('#1231: create, release, recover and delete write through MCP', async () => {
  const project = join(scratch, 'written.lila');
  writeFileSync(project, await versionsHotelLila());
  const json = async (tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const answer = await call(tool, { project, ...args });
    expect(answer.isError, answer.text).toBe(false);
    return JSON.parse(answer.text) as Record<string, unknown>;
  };
  const size = readFileSync(project).length;
  const made = await json('create_process_version', { name: '1.1', process: 'check-in' });
  expect(readFileSync(project).length - size).toBe(made['packed']);
  expect((await call('create_process_version', { project, name: '1.2', process: 'check-in' })).text).toContain('nothing changed since the version "1.1"');

  const id = made['id'] as string;
  expect((await call('update_process_version', { project, id, state: 'released' })).text).toContain('archive it in the same step or first');
  expect(await json('update_process_version', { id, state: 'released', archivePrevious: true })).toMatchObject({ archived: [RELEASED] });
  expect(await json('recover_process_version', { id: GONE, as: 'process' })).toMatchObject({ process: 'night-audit-2025', written: true });
  expect(await json('delete_process_version', { id: 'constructor' })).toMatchObject({ written: true });
  expect(Object.keys(unzipSync(readFileSync(project))).filter((name) => name.includes('/constructor'))).toEqual([]);
  expect((await json('list_process_versions', {}))['total']).toBe(4);
}, 120_000);

// #1232: the one tool more, and what MCP alone cuts.
test('compare_process_versions answers the CLI JSON, 200 items and 2,000 characters of a value', async () => {
  const args = { project: file, before: RELEASED, after: 'draft', results: true };
  expect(await same('compare_process_versions', args, ['compare', file, RELEASED, 'draft', '--results'])).toHaveProperty('results');

  const big = join(scratch, 'big.lila');
  const model = (name: string, note: string): string =>
    '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t">' +
    `<bpmn:process id="P">${Array.from({ length: 450 }, (_, i) => `<bpmn:task id="T${i}" name="${name} ${i}">${i === 0 && note !== '' ? `<bpmn:documentation>${note}</bpmn:documentation>` : ''}</bpmn:task>`).join('')}</bpmn:process></bpmn:definitions>\n`;
  const put = (bytes: Uint8Array, xml: string): void => {
    const entries = unzipSync(bytes);
    const draft = Object.keys(entries).find((entry) => entry.startsWith('processes/billing/') && entry.endsWith('.bpmn'))!;
    writeFileSync(big, zipSync({ ...entries, [draft]: strToU8(xml) }));
  };
  put(await versionsHotelLila(), model('Old', 'x'.repeat(4996)));
  const created = JSON.parse(cli('create', big, '--process', 'billing', '--name', 'big', '--json').stdout) as { id: string };
  put(readFileSync(big), model('New', ''));

  const compare = async (extra: Record<string, unknown>): Promise<any> =>
    JSON.parse((await call('compare_process_versions', { project: big, before: created.id, after: 'draft', ...extra })).text);
  const all = await compare({});
  expect([all.items.length, all.totals.changed]).toEqual([200, 450]);
  expect((await compare({ limit: 450 })).items).toHaveLength(450);
  const fields = all.items.flatMap((item: any) => item.fields);
  const truncated = fields.filter((d: any) => d.truncated === true);
  expect(truncated).toHaveLength(1);
  expect(truncated[0].before).toBe(JSON.stringify(['x'.repeat(4996)]).slice(0, 2000));
  const whole = JSON.parse(cli('compare', big, created.id, 'draft', '--json').stdout) as any;
  expect(whole.items).toHaveLength(450);
  expect(JSON.stringify(whole)).toContain('x'.repeat(4996));
}, 60_000);

test('compare_process_versions leaves out the id of a person unless `persons`', async () => {
  const hotel = await versionsHotel();
  const model = hotel.files[frozenEntry(RELEASED, 'model.bpmn')]!.replaceAll('role-h5rc9p4t1n6s', 'person-nobody');
  const named = join(scratch, 'persons.lila');
  writeFileSync(named, await versionsHotelLila({ [frozenEntry(RELEASED, 'model.bpmn')]: model }));
  const args = { project: named, before: RELEASED, after: 'draft' };
  const hidden = await call('compare_process_versions', args);
  expect(hidden.text).toContain('responsibility:R a person (name left out)');
  expect(hidden.text).not.toContain('person-nobody');
  expect((await call('compare_process_versions', { ...args, persons: true })).text).toContain('person-nobody');
}, 60_000);

test('the members of the other tools: versions per process, kept versions, the count of a delete', async () => {
  const value = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const answer = await call(name, args);
    expect(answer.isError, answer.text).toBe(false);
    return JSON.parse(answer.text);
  };
  const project = join(scratch, 'others.lila');
  const entries = unzipSync(await versionsHotelLila());
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith('processes/') && name.endsWith('.bpmn')) entries[name] = strToU8(new TextDecoder().decode(bytes).replace(/ calledElement="[^"]*"/g, ''));
  }
  writeFileSync(project, zipSync(entries));
  expect((await value('get_project', { project })).processes.map((p: any) => p.versions)).toEqual([2, 1, 0, 0]);
  expect((await value('delete_process', { project, process: 'billing', dryRun: true })).keptVersions).toEqual([BILLING_2026]);
  expect((await value('delete_process', { project, process: 'billing', deleteVersions: true, dryRun: true })).deletedVersions).toEqual([BILLING_2026]);
  const usages = await value('find_usages', { project, id: 'role-h8ad7t0r3x5q', versions: true });
  expect(usages.versions.uses).toHaveLength(2);
  expect((await value('delete_catalog_object', { project, id: 'system-h0pms00000a1', dryRun: true })).versionUses).toBe(1);
}, 60_000);
