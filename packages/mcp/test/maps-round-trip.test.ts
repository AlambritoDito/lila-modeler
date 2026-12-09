/**
 * RM-02 § 10 (#775): every writing MCP tool, on the Hotel repository with its two maps, leaves both
 * `maps/` entries byte for byte (one of them hand-formatted). `delete_process` is left out: #778
 * changes it on purpose. In-memory transport, like `kept-entries.test.ts`.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { decodeLilaArchive, defaultScenario, encodeLila, processesOf, withProcesses } from '@lila-modeler/engine/project';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY, hotelWithMaps } from '../../engine/test/project/fixtures/maps-hotel.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const SPA =
  '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test"><bpmn:process id="Process_Spa" name="Spa" isExecutable="false"><bpmn:startEvent id="S"/><bpmn:task id="T"/><bpmn:endEvent id="E"/><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T"/><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E"/></bpmn:process></bpmn:definitions>';
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

let client: Client;
let scratch: string;
let file: string;

/** The base fixture with `as-is` and `to-be` scenarios in `check-in`, so the scenario tools have one. */
async function fixture(): Promise<Uint8Array> {
  const { document, preserved } = decodeLilaArchive(hotelWithMaps());
  const processes = await Promise.all(
    processesOf(document).map(async (p) => {
      if (p.slug !== 'check-in') return p;
      const { ir } = await parseBpmn(p.model.xml);
      return { ...p, scenarios: { 'as-is.scenario.json': { ...defaultScenario(ir), name: 'AS-IS' }, 'to-be.scenario.json': { ...defaultScenario(ir), name: 'TO-BE' } } };
    }),
  );
  return encodeLila(withProcesses(document, processes), preserved);
}

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-maps-'));
  file = join(scratch, 'hotel.lila');
  writeFileSync(file, await fixture());
});

afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
  expect(result.isError === true, `${name}: ${text}`).toBe(false);
  return text;
}

let last = '';
/** The hashes of both map entries, once the archive changed since the last call (the tool did write). */
function maps(label = 'fixture'): Record<string, string> {
  const bytes = new Uint8Array(readFileSync(file));
  expect(sha(bytes), `${label} wrote nothing`).not.toBe(last);
  last = sha(bytes);
  const entries = unzipSync(bytes);
  return { [HOTEL_MAP_ENTRY]: sha(entries[HOTEL_MAP_ENTRY]!), [BACK_OFFICE_MAP_ENTRY]: sha(entries[BACK_OFFICE_MAP_ENTRY]!) };
}

test('every writing MCP tool keeps both maps/ entries byte for byte (RM-02 § 10)', async () => {
  const expected = maps();
  const hotel = unzipSync(hotelWithMaps());
  expect(expected).toEqual({ [HOTEL_MAP_ENTRY]: sha(hotel[HOTEL_MAP_ENTRY]!), [BACK_OFFICE_MAP_ENTRY]: sha(hotel[BACK_OFFICE_MAP_ENTRY]!) });
  const ARRIVALS = join(scratch, 'Arrivals.csv');
  writeFileSync(ARRIVALS, 'id,triggerCount\nStart_1,30\n');
  const credit = JSON.parse(readFileSync(join(repo, 'examples/outline/credit-application.json'), 'utf8')) as unknown;
  const steps: [string, Record<string, unknown>][] = [
    ['annotate_element', { project: file, process: 'check-in', elementId: 'Task_Greet', documentation: 'Greets the guest.', responsibilities: [{ type: 'R', roleRef: 'cajero' }] }],
    ['adopt_reference', { project: file, type: 'role', ref: 'cajero' }],
    ['patch_scenario', { project: file, process: 'check-in', scenario: 'as-is', patch: [{ op: 'replace', path: '/run/replications', value: 2 }] }],
    ['run_simulation', { model: file, process: 'check-in', scenario: 'as-is', replications: 1, saveRun: true }],
    ['create_process', { project: file, outline: credit }],
    ['edit_process', { project: file, process: 'check-in', operations: [{ op: 'rename', id: 'Task_Greet', name: 'Welcome' }] }],
    ['export_scenario_template', { project: file, process: 'check-in', scenario: 'as-is', saveTo: join(scratch, 'as-is.xlsx') }],
    ['import_scenario_sheet', { project: file, process: 'check-in', scenario: 'as-is', sheet: ARRIVALS }],
    ['rename_process', { project: file, process: 'billing', name: 'Invoicing' }],
    ['rename_scenario', { project: file, process: 'check-in', scenario: 'to-be', name: 'Today' }],
    ['delete_scenario', { project: file, process: 'check-in', scenario: 'Today' }],
    ['create_catalog_object', { project: file, type: 'role', name: 'Night auditor' }],
    ['define_attribute', { project: file, process: 'check-in', name: 'SLA (h)', type: 'number', appliesTo: 'task' }],
    ['put_process_bpmn', { project: file, mode: 'add', bpmn: SPA }],
  ];
  for (const [name, args] of steps) {
    if (name === 'export_scenario_template') {
      await call(name, args); // Writes the sheet, not the archive.
      continue;
    }
    await call(name, args);
    expect(maps(name), name).toEqual(expected);
  }
  const created = JSON.parse(await call('create_catalog_object', { project: file, type: 'unit', name: 'Spa' })) as { object: { id: string } };
  expect(maps('create_catalog_object'), 'create_catalog_object').toEqual(expected);
  await call('update_catalog_object', { project: file, id: created.object.id, baseRevision: 1, name: 'Wellness' });
  expect(maps('update_catalog_object'), 'update_catalog_object').toEqual(expected);
  await call('delete_catalog_object', { project: file, id: created.object.id });
  expect(maps('delete_catalog_object'), 'delete_catalog_object').toEqual(expected);
}, 120_000);
