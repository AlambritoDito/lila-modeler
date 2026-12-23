/**
 * #1291 (`docs/QUALITY_RECORDS.md` §§ 2, 10): every MCP tool that writes leaves the quality records and
 * their switch byte for byte, and every one that reads answers the same as without them.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { RECEPTIONIST } from '../../engine/test/project/fixtures/hotel.js';
import { fileText, hotelArchive, PHOTO, QUALITY_FILES, SWITCH_ENTRY } from '../../engine/test/project/fixtures/quality-hotel.js';
import { KEY_CARD_AUDIT, OVERBOOKING } from '../../engine/test/project/fixtures/risk-hotel.js';

const EXAMPLES = fileURLToPath(new URL('../../../examples', import.meta.url));

let client: Client;
let scratch: string;
let file: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-quality-'));
  file = join(scratch, 'hotel.lila');
});
afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  return { text: (result.content as { type: string; text: string }[]).map((c) => c.text).join('\n'), isError: result.isError === true };
}

/** The hotel with `records`, a KPI, and a role nobody uses. */
function hotel(records: Readonly<Record<string, string>>): Uint8Array {
  const entries = unzipSync(hotelArchive(records));
  entries['catalog/kpi/kpi-a.json'] = strToU8(fileText({ type: 'kpi', id: 'kpi-a', name: 'Late arrivals', revision: 1, unit: '%' }));
  entries['catalog/role/role-spare.json'] = strToU8(fileText({ type: 'role', id: 'role-spare', name: 'Spare', revision: 1 }));
  return zipSync(entries);
}

type Call = [string, Record<string, unknown>];

test('every tool that writes keeps the switch, the three folders and an excluded file byte for byte', async () => {
  const records: Record<string, string> = {
    ...QUALITY_FILES,
    'records/quality-audit/bad.json': '{',
    'records/quality-action/hand.json': '{"id":"hand","type":"quality-action","kind":"corrective","state":"open","name":"By hand","formatVersion":1,"x":[ ]}',
  };
  writeFileSync(file, hotel(records));
  const process = 'check-in';
  const measurement = { date: '2026-11-30' };
  const at = (name: string): string => join(scratch, name);
  writeFileSync(at('catalog.csv'), 'id,name\n,Pool bar\n');
  const outline = JSON.parse(readFileSync(join(EXAMPLES, 'outline/credit-application.json'), 'utf8')) as unknown;
  const written = new Set<string>();
  for (const [name, args] of [
    ['annotate_element', { process, elementId: 'Task_Verify', documentation: 'Checks the booking.' }],
    ['edit_process', { process, operations: [{ op: 'rename', id: 'Task_Verify', name: 'Verify' }] }],
    ['create_process', { outline }],
    ['put_process_bpmn', { bpmn: readFileSync(join(EXAMPLES, 'pedido/model.bpmn'), 'utf8'), mode: 'add', name: 'Added' }],
    ['define_attribute', { process, name: 'SLA', type: 'number', appliesTo: 'task' }],
    ['export_scenario_template', { process, scenario: 'as-is', saveTo: at('scenario.xlsx') }],
    ['patch_scenario', { process, scenario: 'as-is', patch: [{ op: 'replace', path: '/resources/receptionist/capacity', value: 3 }] }],
    ['import_scenario_sheet', { process, scenario: 'as-is', sheet: at('scenario.xlsx') }],
    ['rename_scenario', { process, scenario: 'to-be', name: 'Later' }],
    ['run_simulation', { model: file, process, scenario: 'as-is', replications: 1, saveRun: true }],
    ['delete_scenario', { process, scenario: 'to-be' }],
    ['create_catalog_object', { type: 'unit', name: 'Spa' }],
    ['update_catalog_object', { id: RECEPTIONIST, baseRevision: 1, name: 'Front desk clerk' }],
    ['adopt_reference', { type: 'role', ref: 'rol-legacy' }],
    ['assess_risk', { id: OVERBOOKING, baseRevision: 1, inherent: { likelihood: 3, impact: 3 } }],
    ['import_catalog_sheet', { sheet: at('catalog.csv'), type: 'unit' }],
    ['delete_catalog_object', { id: KEY_CARD_AUDIT }],
    // PHOTO is evidence, and `bad.json` could name anything (RM-10 § 5.3).
    ['delete_catalog_object', { id: PHOTO, dropEvidence: true }],
    ['delete_catalog_object', { id: 'role-spare' }],
    ['record_kpi_measurements', { kpi: 'kpi-a', measurements: [{ ...measurement, value: 4, source: 'manual' }] }],
    ['export_kpi_sheet', { format: 'csv', saveTo: at('kpi.csv') }],
    ['delete_kpi_measurements', { kpi: 'kpi-a', measurements: [measurement] }],
    ['import_kpi_sheet', { sheet: at('kpi.csv') }],
    ['rename_process', { process, name: 'Arrival' }],
    ['delete_process', { process }],
  ] as Call[]) {
    const before = readFileSync(file);
    const { text, isError } = await call(name, name === 'run_simulation' ? args : { project: file, ...args });
    expect(isError, `${name}: ${text}`).toBe(false);
    if (!readFileSync(file).equals(before)) written.add(name);
    const now = Object.entries(unzipSync(new Uint8Array(readFileSync(file)))).filter(([n]) => n.startsWith('records/quality'));
    expect(Object.fromEntries(now.map(([n, bytes]) => [n, strFromU8(bytes)])), name).toEqual(records);
  }
  expect(written.size, [...written].join(' ')).toBe(21);
}, 120_000);

test('every tool that reads or exports answers the same with the records, the switch on or off, as without them', async () => {
  const off = { ...QUALITY_FILES, [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }) };
  const process = 'check-in';
  const answers: Record<string, string[]> = {};
  for (const [kind, records] of [['none', {}], ['on', QUALITY_FILES], ['off', off]] as const) {
    const dir = join(scratch, kind);
    mkdirSync(dir);
    writeFileSync(file, hotel(records));
    const project = join(dir, 'hotel.lila');
    copyFileSync(file, project);
    const seen: string[] = [];
    for (const [name, args] of [
      ['validate_bpmn', { path: project, process }],
      ['describe_process', { path: project, process }],
      ['get_project', { project }],
      ['get_process_outline', { project, process }],
      ['get_process_bpmn', { project, process }],
      ['get_scenario', { project, process, scenario: 'as-is' }],
      ['get_raci_matrix', { project, process }],
      ['get_risk_heatmap', { project }],
      ['get_risk_control_matrix', { project }],
      ['get_process_risks', { project, process }],
      ['get_kpi_status', { project, today: '2026-12-31' }],
      ['list_kpi_measurements', { project, kpi: 'kpi-a' }],
      ['get_process_card', { project, process }],
      ['get_object_card', { project, id: RECEPTIONIST }],
      ['get_repository_summary', { project }],
      ['get_process_sipoc', { project, process }],
      ['get_impact_report', { project, id: RECEPTIONIST }],
      ['list_catalog', { project }],
      ['get_catalog_object', { project, id: RECEPTIONIST }],
      ['find_usages', { project }],
      ['delete_process', { project, process, dryRun: true }],
      // With the records, PHOTO is evidence and is refused without `dropEvidence` (RM-10 § 5.3).
      ['delete_catalog_object', { project, id: PHOTO, dropEvidence: true, dryRun: true }],
      ['export_document', { project, process, format: 'html', saveTo: join(dir, 'doc.html') }],
      ['export_manual', { project, format: 'html', saveTo: join(dir, 'manual.html') }],
      ['export_risk_report', { project, format: 'docx', saveTo: join(dir, 'risks.docx') }],
      ['export_catalog_sheet', { project, format: 'xlsx', saveTo: join(dir, 'catalog.xlsx') }],
      ['export_kpi_sheet', { project, format: 'xlsx', saveTo: join(dir, 'kpi.xlsx') }],
    ] as Call[]) {
      const { text, isError } = await call(name, args);
      expect(isError, `${name}: ${text}`).toBe(false);
      seen.push(`${name}: ${text.replaceAll(dir, '.')}`);
    }
    const outputs = readdirSync(dir).filter((name) => name !== 'hotel.lila').sort();
    expect(outputs).toHaveLength(5);
    seen.push(...outputs.map((name) => `${name}: ${readFileSync(join(dir, name)).toString('base64')}`));
    answers[kind] = seen;
  }
  // § 10: `catalogWarnings` may differ, by the warnings of § 9.1 and nothing else.
  const prefix = 'validate_bpmn: ';
  const report = JSON.parse(answers.on![0]!.slice(prefix.length)) as { catalogWarnings: { code: string }[] };
  const others = report.catalogWarnings.filter((w) => !w.code.startsWith('W-REGISTRO-'));
  expect(report.catalogWarnings).toHaveLength(others.length + 4);
  // The text as the server writes it, so the rest compares raw.
  answers.on![0] = `${prefix}${JSON.stringify({ ...report, catalogWarnings: others }, null, 2)}`;
  // § 10: so may the answers of a delete, by their numbers and their line (§ 5.3), with the switch off too.
  // Every kind is written again with `notes` last, so the rest compares as it is.
  for (const [kind, seen] of Object.entries(answers)) {
    for (const tool of ['delete_process: ', 'delete_catalog_object: ']) {
      const at = seen.findIndex((text) => text.startsWith(tool));
      const { qualityUses, notes, ...rest } = JSON.parse(seen[at]!.slice(tool.length)) as { qualityUses?: number; notes?: string[] };
      expect(qualityUses, `${kind}, ${tool}`).toBe(kind === 'none' ? undefined : 1);
      const lines = notes?.filter((note) => note !== 'Named by 1 quality record.');
      expect((notes?.length ?? 0) - (lines?.length ?? 0), `${kind}, ${tool}`).toBe(kind !== 'none' && notes !== undefined ? 1 : 0);
      seen[at] = `${tool}${JSON.stringify({ ...rest, notes: lines }, null, 2)}`;
    }
  }
  expect(answers.on).toEqual(answers.none);
  expect(answers.off).toEqual(answers.none);
}, 120_000);
