/**
 * `rename_process`, `delete_process`, `rename_scenario` and `delete_scenario` (#634) through the real
 * `lila mcp` over stdio, as an agent calls them: each operation, its dry run, its refusals in
 * English and Spanish with the file untouched, and what `get_project` sees afterwards. The deletes
 * are announced as destructive. Requires `dist/` (built before the tests).
 */
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { createHash } from 'node:crypto';

import { strToU8, unzipSync, zipSync } from 'fflate';

import { decodeLila, encodeLila, type ProcessDocument, type ProjectDocument } from '../../engine/src/project/index.js';
import { HOTEL_MAP_ENTRY, hotelWithMaps } from '../../engine/test/project/fixtures/maps-hotel.js';
import { PHOTO, qualityHotel, SAVED_VERSION } from '../../engine/test/project/fixtures/quality-hotel.js';
import { versionsQualityLila } from '../../engine/test/project/fixtures/quality-versions.js';
import { RECONCILIATION } from '../../engine/test/project/fixtures/risk-hotel.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const lilaBin = join(repo, 'packages/engine/bin/lila.js');
const exampleLila = join(repo, 'examples/pedido.lila');

/** A process whose call activity names pedido's `Process_Restaurante`. */
const CALLER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs_Llamador" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Llamador" isExecutable="false">
    <bpmn:startEvent id="Start_L" />
    <bpmn:callActivity id="Call_Pedido" name="Take order" calledElement="Process_Restaurante" />
    <bpmn:endEvent id="End_L" />
    <bpmn:sequenceFlow id="Flow_L1" sourceRef="Start_L" targetRef="Call_Pedido" />
    <bpmn:sequenceFlow id="Flow_L2" sourceRef="Call_Pedido" targetRef="End_L" />
  </bpmn:process>
</bpmn:definitions>
`;

let client: Client;
let temp: string;

async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
  return { isError: result.isError === true, text };
}

/** pedido as a repository with a second process, `llamador`, that calls it. */
function repository(name: string): string {
  const file = join(temp, name);
  const base = decodeLila(readFileSync(exampleLila));
  const llamador: ProcessDocument = {
    slug: 'llamador',
    name: 'Llamador',
    model: { id: 'Process_Llamador', name: 'model.bpmn', xml: CALLER_XML, revision: 1 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn' } },
    scenarioRevisions: { 'as-is.scenario.json': 1 },
    runs: [],
  };
  const document: ProjectDocument = { ...base, process: { slug: 'pedido', name: 'Pedido' }, processes: [llamador] };
  writeFileSync(file, encodeLila(document));
  return file;
}

beforeAll(async () => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'lila-mcp-manage-')));
  client = new Client({ name: 'lila-manage-e2e', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: temp }));
}, 120_000);

afterAll(async () => {
  await client.close();
  rmSync(temp, { recursive: true, force: true });
});

test('the deletes are destructive, the renames are not', async () => {
  const { tools } = await client.listTools();
  const hints = Object.fromEntries(
    tools.filter((t) => /^(rename|delete)_(process|scenario)$/.test(t.name)).map((t) => [t.name, t.annotations?.destructiveHint]),
  );
  expect(hints).toEqual({ rename_process: false, delete_process: true, rename_scenario: false, delete_scenario: true });
});

test('rename_process and delete_process; refusals and dry runs write nothing', async () => {
  const file = repository('processes.lila');
  const bytes = readFileSync(file);
  const dry = await call('rename_process', { project: 'processes.lila', process: 'llamador', name: 'Caller', dryRun: true });
  expect(dry.isError, dry.text).toBe(false);
  expect(JSON.parse(dry.text)).toMatchObject({ dryRun: true, written: false, process: 'llamador', before: 'Llamador', after: 'Caller' });
  const called = await call('delete_process', { project: 'processes.lila', process: 'pedido' });
  expect(called.isError).toBe(true);
  expect(called.text).toMatch(/^delete_process: process pedido is the target of call activities in other processes: llamador\/Call_Pedido \(Take order\)/);
  const calledEs = await call('delete_process', { project: 'processes.lila', process: 'pedido', locale: 'es' });
  expect(calledEs.text).toMatch(/^delete_process: el proceso pedido es el destino de actividades de llamada/);
  expect(readFileSync(file)).toEqual(bytes);

  const renamed = await call('rename_process', { project: 'processes.lila', process: 'llamador', name: 'Caller' });
  expect(JSON.parse(renamed.text)).toMatchObject({ written: true, after: 'Caller' });
  const listed = JSON.parse((await call('get_project', { project: 'processes.lila' })).text);
  expect(listed.processes.map((p: { slug: string; name: string }) => [p.slug, p.name])).toEqual([['pedido', 'Pedido'], ['llamador', 'Caller']]);

  const deleted = await call('delete_process', { project: 'processes.lila', process: 'llamador' });
  expect(deleted.isError, deleted.text).toBe(false);
  expect(JSON.parse(deleted.text)).toMatchObject({ written: true, removedScenarios: ['as-is.scenario.json'], removedRuns: [], slugs: ['pedido'] });
  const single = JSON.parse((await call('get_project', { project: 'processes.lila' })).text);
  // Its name is not the project's (`pedido`): it is kept (#1175).
  expect(single).toMatchObject({ formatVersion: 2, processes: [{ slug: 'pedido', name: 'Pedido', processId: 'Process_Restaurante' }] });
  const last = await call('delete_process', { project: 'processes.lila', process: 'pedido', locale: 'es' });
  expect(last.text).toMatch(/^delete_process: pedido es el único proceso/);
  const one = await call('rename_process', { project: 'processes.lila', process: 'pedido', name: 'X' });
  expect(one.text).toMatch(/^rename_process: .* has a single process/);
});

test('rename_scenario and delete_scenario; the runs of a deleted scenario are gone from get_project', async () => {
  copyFileSync(exampleLila, join(temp, 'scenarios.lila'));
  const saved = await call('run_simulation', { model: 'scenarios.lila', scenario: 'to-be-3-cajeros', replications: 1, saveRun: true });
  expect(saved.isError, saved.text).toBe(false);
  const runs = JSON.parse((await call('get_project', { project: 'scenarios.lila' })).text).processes[0].runs;
  expect(runs).toHaveLength(1);
  const bytes = readFileSync(join(temp, 'scenarios.lila'));

  const taken = await call('rename_scenario', { project: 'scenarios.lila', scenario: 'to-be-3-cajeros', name: 'AS-IS' });
  expect(taken.isError).toBe(true);
  expect(taken.text).toMatch(/already goes by "AS-IS"/);
  const extended = await call('delete_scenario', { project: 'scenarios.lila', scenario: 'as-is', locale: 'es' });
  expect(extended.text).toMatch(/^delete_scenario: otros escenarios heredan de as-is\.scenario\.json: to-be-3-cajeros\.scenario\.json/);
  const dry = await call('delete_scenario', { project: 'scenarios.lila', scenario: 'to-be-3-cajeros', dryRun: true });
  expect(JSON.parse(dry.text)).toMatchObject({ dryRun: true, written: false, removedRuns: [runs[0].id] });
  expect(readFileSync(join(temp, 'scenarios.lila'))).toEqual(bytes);

  const renamed = await call('rename_scenario', { project: 'scenarios.lila', scenario: 'to-be-3-cajeros', name: 'TO-BE' });
  expect(JSON.parse(renamed.text)).toMatchObject({ written: true, entry: 'to-be-3-cajeros.scenario.json', before: 'TO-BE 3 cashiers', after: 'TO-BE', revision: 2 });
  const deleted = await call('delete_scenario', { project: 'scenarios.lila', scenario: 'TO-BE' });
  expect(deleted.isError, deleted.text).toBe(false);
  expect(JSON.parse(deleted.text)).toMatchObject({ written: true, entry: 'to-be-3-cajeros.scenario.json', removedRuns: [runs[0].id] });
  const after = JSON.parse((await call('get_project', { project: 'scenarios.lila' })).text).processes[0];
  expect(after.runs).toEqual([]);
  expect(after.scenarios.map((s: { entry: string }) => s.entry)).toEqual(['as-is.scenario.json']);
  const lastOne = await call('delete_scenario', { project: 'scenarios.lila', scenario: 'as-is' });
  expect(lastOne.text).toMatch(/^delete_scenario: as-is\.scenario\.json is the only scenario of process/);
}, 120_000);

test('delete_process of a process map nodes target: E-PROCESO-EN-USO, then removeReferences (RM-02 § 7.3)', async () => {
  const file = join(temp, 'hotel-maps.lila');
  writeFileSync(file, hotelWithMaps());
  const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const before = sha(readFileSync(file));
  const refused = await call('delete_process', { project: 'hotel-maps.lila', process: 'check-out' });
  expect(refused.isError).toBe(true);
  expect(refused.text).toMatch(/^delete_process: E-PROCESO-EN-USO: process check-out is shown on maps by 1 node: map-h0t3lm4pr00t\/node-ch3ck0ut0001\./);
  const caller = await call('delete_process', { project: 'hotel-maps.lila', process: 'billing', removeReferences: true });
  expect(caller.text).toMatch(/^delete_process: process billing is the target of call activities/);
  const dry = await call('delete_process', { project: 'hotel-maps.lila', process: 'check-out', removeReferences: true, dryRun: true });
  expect(JSON.parse(dry.text)).toMatchObject({ written: false, detached: ['map-h0t3lm4pr00t/node-ch3ck0ut0001'] });
  expect(sha(readFileSync(file))).toBe(before);
  const deleted = await call('delete_process', { project: 'hotel-maps.lila', process: 'check-out', removeReferences: true });
  expect(deleted.isError, deleted.text).toBe(false);
  expect(JSON.parse(deleted.text)).toMatchObject({ written: true, detached: ['map-h0t3lm4pr00t/node-ch3ck0ut0001'], slugs: ['check-in', 'billing', 'archive'] });
  expect(sha(unzipSync(new Uint8Array(readFileSync(file)))[HOTEL_MAP_ENTRY]!)).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
}, 120_000);

test('delete_catalog_object keeps a document that is evidence of a quality record, unless dropEvidence (RM-10 § 5.3)', async () => {
  const file = join(temp, 'evidence.lila');
  writeFileSync(file, encodeLila(qualityHotel()));
  const before = readFileSync(file);
  const args = { project: 'evidence.lila', id: PHOTO };
  for (const extra of [{}, { dryRun: true }]) {
    const refused = await call('delete_catalog_object', { ...args, ...extra });
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(
      `delete_catalog_object: document/${PHOTO}: nothing was changed. It is evidence of 1 quality records. To go on, pass dropEvidence (CLI: --drop-evidence).`,
    );
  }
  expect(readFileSync(file)).toEqual(before);
  const done = await call('delete_catalog_object', { ...args, dropEvidence: true });
  expect(done.isError, done.text).toBe(false);
  expect(decodeLila(readFileSync(file)).qualityRecords).toEqual(qualityHotel().qualityRecords);
});

test('the deletes say how many quality records name the target; edit_process says nothing (RM-10 § 5.3)', async () => {
  const file = join(temp, 'numbers.lila');
  // No call activity names a process, so check-in can be deleted.
  const entries = unzipSync(await versionsQualityLila({ 'records/quality-action/bad.json': '{' }));
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith('processes/') && name.endsWith('.bpmn')) entries[name] = strToU8(new TextDecoder().decode(bytes).replace(/ calledElement="[^"]*"/g, ''));
  }
  writeFileSync(file, zipSync(entries));
  const project = 'numbers.lila';
  const archived = await call('update_process_version', { project, id: SAVED_VERSION, state: 'archived' });
  expect(archived.isError, archived.text).toBe(false);
  const bytes = readFileSync(file);
  for (const [name, args, uses] of [
    ['delete_catalog_object', { id: RECONCILIATION, removeReferences: true }, 2],
    ['delete_catalog_object', { id: PHOTO, dropEvidence: true }, 1],
    ['delete_process', { process: 'check-in' }, 1],
    ['delete_process', { process: 'check-in', deleteVersions: true }, 3],
    ['delete_process_version', { id: SAVED_VERSION }, 2],
  ] as const) {
    const answer = await call(name, { project, ...args, dryRun: true });
    expect(answer.isError, answer.text).toBe(false);
    expect(JSON.parse(answer.text)).toMatchObject({ qualityUses: uses, unreadableRecords: 1 });
  }
  expect(readFileSync(file)).toEqual(bytes);
  const edited = await call('edit_process', { project, process: 'check-in', operations: [{ op: 'remove', id: 'Task_Verify' }] });
  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).not.toMatch(/qualityUses|unreadableRecords/);
}, 120_000);
