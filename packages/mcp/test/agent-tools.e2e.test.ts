/**
 * The tools of #99, #403, #514, #672 and #823 through the real `lila mcp` over stdio, as an agent calls
 * them: create a project, annotate it, read its RACI matrix, hand out the scenario sheet and import
 * it back, and manage its catalog. Refusals come back as `isError` in English and Spanish with the file untouched, and a
 * repository's other process stays byte-identical. Requires `dist/` (built before the tests).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { catalogCsv, catalogWorkbook, decodeLila, encodeLila, formatVersionOf, lintCatalog, processesOf, withMaps, type ProjectDocument } from '../../engine/src/project/index.js';
import { HOTEL_PROCESSES, hotelDocument, hotelLila } from '../../engine/test/project/fixtures/catalog-hotel.js';
import { AUDITOR, FRONT_OFFICE, RECEPTIONIST } from '../../engine/test/project/fixtures/hotel.js';
import { DANA, DAY_RECEPTIONIST, hotelOrgRepository, NIGHT_RECEPTIONIST } from '../../engine/test/project/fixtures/hotel-org.js';
import { hotelPoolsRepository } from '../../engine/test/project/fixtures/hotel-pools.js';
import { hotelTables } from '../../engine/test/project/fixtures/hotel-tables.js';
import { DATA_LEAK, NO_SHOW, RECONCILIATION, riskHotelLila, SCALE_5X5, TOKENISATION } from '../../engine/test/project/fixtures/risk-hotel.js';
import { INSIGHTS_CATALOG, insightsHotelLila } from '../../engine/test/project/fixtures/insights-hotel.js';
import { kpiHotelLila } from '../../engine/test/project/fixtures/kpi-hotel.js';
import { BOOKING, GUEST, HOTEL_STAY, productsHotel, productsHotelLila, RELATED_BOOKING, ROOM_NIGHT, withMakesAndUses } from '../../engine/test/project/fixtures/products-hotel.js';
import { APPLICATIONS_MAP_ID, mapKindsHotel, mapKindsHotelArchive, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../engine/test/project/fixtures/map-kinds-hotel.js';
import { leakyHotelLila } from '../../engine/test/project/fixtures/insights-leaky.js';
import { encodeLila as encodeLilaV1 } from '../../engine/test/project/fixtures/lila-v1.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const lilaBin = join(repo, 'packages/engine/bin/lila.js');
const exampleLila = join(repo, 'examples/pedido.lila');
const modelXml = readFileSync(join(repo, 'examples/pedido/model.bpmn'), 'utf8');
const asIs = JSON.parse(readFileSync(join(repo, 'examples/pedido/as-is.scenario.json'), 'utf8')) as Record<string, unknown>;

let client: Client;
let temp: string;

async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
  return { isError: result.isError === true, text };
}

beforeAll(async () => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'lila-mcp-agent-')));
  client = new Client({ name: 'lila-agent-tools-e2e', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: temp }));
}, 120_000);

afterAll(async () => {
  await client.close();
  rmSync(temp, { recursive: true, force: true });
});

test('create_project writes a .lila that decodeLila reads back; refusals write nothing', async () => {
  const created = await call('create_project', {
    path: 'agent/pedido.lila',
    name: 'Pedido',
    bpmn: modelXml,
    scenarios: [{ name: 'as-is', scenario: asIs }, { name: 'draft', scenario: { version: 1, name: 'Draft' } }],
  });
  expect(created.isError, created.text).toBe(false);
  const answer = JSON.parse(created.text);
  expect(answer).toMatchObject({ file: `${temp}/agent/pedido.lila`, name: 'Pedido', processId: 'Process_Restaurante' });
  expect(answer.scenarios.map((s: { entry: string; runnable: boolean }) => [s.entry, s.runnable])).toEqual([
    ['as-is.scenario.json', true],
    ['draft.scenario.json', false],
  ]);
  const document = decodeLila(readFileSync(join(temp, 'agent/pedido.lila')));
  expect(document.model.xml).toBe(modelXml);
  expect(document.scenarios['as-is.scenario.json']).toEqual(asIs);

  // It simulates like any .lila.
  const run = await call('run_simulation', { model: 'agent/pedido.lila', scenario: 'as-is', replications: 1 });
  expect(run.isError, run.text).toBe(false);

  const before = readFileSync(join(temp, 'agent/pedido.lila'));
  const again = await call('create_project', { path: 'agent/pedido.lila', name: 'Otro', bpmn: modelXml, locale: 'es' });
  expect(again).toEqual({ isError: true, text: `create_project: ${temp}/agent/pedido.lila ya existe; no se escribió nada. Pasa \`overwrite\` para reemplazarlo.` });
  const invalid = await call('create_project', { path: 'agent/bad.lila', name: 'Bad', bpmn: '<definitions/>' });
  expect(invalid.isError).toBe(true);
  expect(invalid.text).toMatch(/^create_project: the (BPMN cannot be read|model has \d+ validation errors?); nothing was written/);
  const notObject = await call('create_project', { path: 'agent/bad.lila', name: 'Bad', bpmn: modelXml, scenarios: [{ name: 'x', scenario: 'nope' }] });
  expect(notObject.text).toBe('create_project: scenario "x" must be a JSON object.');
  expect(readFileSync(join(temp, 'agent/pedido.lila'))).toEqual(before);
  expect(readdirSync(join(temp, 'agent'))).toEqual(['pedido.lila']);
}, 120_000);

test('annotate_element and get_raci_matrix on a repository; the other process stays byte-identical', async () => {
  const base = decodeLila(readFileSync(exampleLila));
  const repository: ProjectDocument = {
    ...base,
    process: { slug: 'pedido', name: 'Pedido' },
    processes: [{ slug: 'copia', name: 'Copia', model: base.model, scenarios: base.scenarios, scenarioRevisions: base.scenarioRevisions, runs: [] }],
  };
  writeFileSync(join(temp, 'repo.lila'), encodeLila(repository));
  const copia = (): Record<string, Uint8Array> =>
    Object.fromEntries(Object.entries(unzipSync(readFileSync(join(temp, 'repo.lila')))).filter(([name]) => name.startsWith('processes/copia/')));
  const untouched = copia();

  const dry = await call('annotate_element', {
    project: 'repo.lila', process: 'pedido', elementId: 'Task_TomarPedido', responsibilities: [{ type: 'R', roleRef: 'cajero' }], dryRun: true,
  });
  expect(JSON.parse(dry.text)).toMatchObject({ dryRun: true, changed: true, written: false });
  expect(JSON.parse((await call('get_raci_matrix', { project: 'repo.lila', process: 'pedido' })).text).rows).toEqual([]);

  const done = await call('annotate_element', {
    project: 'repo.lila',
    process: 'pedido',
    elementId: 'Task_TomarPedido',
    documentation: 'Takes the order.',
    responsibilities: [{ type: 'R', roleRef: 'cajero' }, { type: 'A', roleRef: 'gerente' }],
    refs: { systemRef: ['POS'] },
  });
  expect(done.isError, done.text).toBe(false);
  expect(JSON.parse(done.text).after).toEqual({
    documentation: 'Takes the order.',
    responsibilities: [{ type: 'R', roleRef: 'cajero' }, { type: 'A', roleRef: 'gerente' }],
    refs: { systemRef: ['POS'] },
  });
  const matrix = JSON.parse((await call('get_raci_matrix', { project: 'repo.lila', process: 'pedido' })).text);
  expect(matrix).toMatchObject({ process: 'pedido', roles: ['cajero', 'gerente'] });
  expect(matrix.rows).toEqual([
    {
      id: 'Task_TomarPedido',
      name: 'Take order',
      responsibilities: [{ type: 'R', roleRef: 'cajero' }, { type: 'A', roleRef: 'gerente' }],
      cells: { cajero: 'R', gerente: 'A' },
    },
  ]);
  expect(copia()).toEqual(untouched);

  const bytes = readFileSync(join(temp, 'repo.lila'));
  const unknown = await call('annotate_element', { project: 'repo.lila', process: 'pedido', elementId: 'Nope', documentation: 'x', locale: 'es' });
  expect(unknown.isError).toBe(true);
  expect(unknown.text).toBe(`annotate_element: ningún elemento del proceso pedido de ${temp}/repo.lila tiene el id "Nope"; no se escribió nada.`);
  const raci = await call('annotate_element', { project: 'repo.lila', process: 'pedido', elementId: 'Task_Revisar', responsibilities: [{ type: 'Z', roleRef: 'x' }] });
  expect(raci.text).toBe('annotate_element: "Z" is not a RACI type; use R, A, C or I.');
  const noProcess = await call('get_raci_matrix', { project: 'repo.lila' });
  expect(noProcess.isError).toBe(true);
  expect(readFileSync(join(temp, 'repo.lila'))).toEqual(bytes);
}, 120_000);

test('annotate_element with uses and makes writes the bytes of the CLI (#1248); dryRun and refusals write nothing', async () => {
  writeFileSync(join(temp, 'mcp-uses.lila'), productsHotelLila());
  writeFileSync(join(temp, 'cli-uses.lila'), productsHotelLila());
  const booking = [{ type: 'data-entity', ref: BOOKING }];
  const request = { project: 'mcp-uses.lila', process: 'check-in', elementId: 'Task_Verify' };
  const bytes = (file: string): Buffer => readFileSync(join(temp, file));
  const model = (file: string): string => processesOf(decodeLila(bytes(file))).find((p) => p.slug === 'check-in')!.model.xml;
  const original = bytes('mcp-uses.lila');

  const dry = JSON.parse((await call('annotate_element', { ...request, uses: booking, makes: booking, dryRun: true })).text);
  expect(dry).toMatchObject({ dryRun: true, changed: true, written: false, after: { uses: booking, makes: booking } });
  expect(dry.before).not.toHaveProperty('uses');
  const bad = await call('annotate_element', { ...request, uses: [{ type: 'document', ref: 'x' }], locale: 'es' });
  expect(bad).toEqual({ isError: true, text: 'annotate_element: un elemento produce o usa un product o una data-entity, no "document".' });
  const empty = await call('annotate_element', { ...request, makes: [{ type: 'product', ref: '' }] });
  expect(empty).toEqual({ isError: true, text: 'annotate_element: a makes reference cannot be empty.' });
  expect(bytes('mcp-uses.lila')).toEqual(original);

  expect((await call('annotate_element', { ...request, uses: booking, makes: booking })).isError).toBe(false);
  const cli = spawnSync(process.execPath, [lilaBin, 'process', 'annotate', 'cli-uses.lila', 'Task_Verify', '--process', 'check-in', '--uses', `data-entity=${BOOKING}`, '--makes', `data-entity=${BOOKING}`], { cwd: temp, encoding: 'utf8' });
  expect(cli.status, cli.stderr).toBe(0);
  expect(model('mcp-uses.lila')).toBe(model('cli-uses.lila'));
  expect(model('mcp-uses.lila')).toContain(`<lilaobjects:uses type="data-entity" ref="${BOOKING}" />`);

  const cleared = JSON.parse((await call('annotate_element', { ...request, makes: [] })).text);
  expect(cleared.after).not.toHaveProperty('makes');
  expect(cleared.after.uses).toEqual(booking);
}, 120_000);

test('export_scenario_template, then import_scenario_sheet: dry run, write, and a refused plan', async () => {
  writeFileSync(join(temp, 'sheets.lila'), readFileSync(exampleLila));
  const template = await call('export_scenario_template', { project: 'sheets.lila', scenario: 'as-is', saveTo: 'as-is.xlsx' });
  expect(JSON.parse(template.text)).toMatchObject({ file: `${temp}/as-is.xlsx`, scenario: 'as-is.scenario.json', process: 'pedido' });
  expect((await call('export_scenario_template', { project: 'sheets.lila', scenario: 'as-is', saveTo: 'as-is.xlsx' })).isError).toBe(true);
  const roundTrip = JSON.parse((await call('import_scenario_sheet', { project: 'sheets.lila', scenario: 'as-is', sheet: 'as-is.xlsx' })).text);
  expect(roundTrip).toMatchObject({ changes: [], written: false });

  writeFileSync(join(temp, 'Resources.csv'), 'id,capacity\ncajero,4\n');
  const original = readFileSync(join(temp, 'sheets.lila'));
  const dry = JSON.parse((await call('import_scenario_sheet', { project: 'sheets.lila', scenario: 'to-be-3-cajeros', sheet: 'Resources.csv', dryRun: true, locale: 'es' })).text);
  expect(dry).toMatchObject({ dryRun: true, written: false, scenario: 'to-be-3-cajeros.scenario.json' });
  expect(dry.changes.map((change: { text: string }) => change.text)).toEqual(['Cashier (cajero) · capacity: 3 → 4']);
  expect(readFileSync(join(temp, 'sheets.lila'))).toEqual(original);

  const applied = await call('import_scenario_sheet', { project: 'sheets.lila', scenario: 'to-be-3-cajeros', sheet: 'Resources.csv' });
  expect(JSON.parse(applied.text).written).toBe(true);
  const saved = decodeLila(readFileSync(join(temp, 'sheets.lila')));
  expect(saved.scenarios['to-be-3-cajeros.scenario.json']).toEqual({
    version: 1, name: 'TO-BE 3 cashiers', extends: 'as-is.scenario.json', resources: { cajero: { capacity: 4 } },
  });
  expect(saved.scenarios['as-is.scenario.json']).toEqual(decodeLila(original).scenarios['as-is.scenario.json']);

  writeFileSync(join(temp, 'Elements.csv'), 'id,probability\nTask_TomarPedido,0.5\n');
  const before = readFileSync(join(temp, 'sheets.lila'));
  const lint = await call('import_scenario_sheet', { project: 'sheets.lila', scenario: 'as-is', sheet: 'Elements.csv', locale: 'es' });
  expect(lint.isError).toBe(true);
  expect(lint.text).toMatch(/^import_scenario_sheet: la importación dejaría el escenario con \d+ errore?s?; no se escribió nada: /);
  const missing = await call('import_scenario_sheet', { project: 'sheets.lila', scenario: 'as-is', sheet: 'none.csv' });
  expect(missing.text).toBe(`import_scenario_sheet: the file ${temp}/none.csv does not exist.`);
  expect(readFileSync(join(temp, 'sheets.lila'))).toEqual(before);
}, 120_000);

/** The archive's entries as base64, by name. */
function entriesOf(file: string): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(readFileSync(file))).map(([name, data]) => [name, Buffer.from(data).toString('base64')]));
}

function changedEntries(before: Record<string, string>, after: Record<string, string>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]).sort();
}

test('the catalog tools (#672): the Receptionist scenario on a version 2 file', async () => {
  const file = join(temp, 'hotel.lila');
  writeFileSync(file, hotelLila(2));
  const slugs = HOTEL_PROCESSES.map((p) => p.slug);
  const original = readFileSync(file);
  const ok = async (name: string, args: Record<string, unknown>): Promise<Record<string, any>> => {
    const result = await call(name, { project: 'hotel.lila', ...args });
    expect(result.isError, `${name}: ${result.text}`).toBe(false);
    return JSON.parse(result.text) as Record<string, any>;
  };

  const dry = await ok('create_catalog_object', { type: 'role', name: 'Receptionist', dryRun: true });
  expect(dry).toMatchObject({ dryRun: true, written: false, wouldUpgrade: true });
  expect(dry.note).toContain('1.0.0-beta.28');
  expect(readFileSync(file)).toEqual(original);

  const created = await ok('create_catalog_object', { type: 'role', name: 'Receptionist' });
  const id = created.object.id as string;
  expect(id).toMatch(/^role-[0-9a-z]{12}$/);
  expect((await ok('get_project', {})).formatVersion).toBe(3);
  expect((await ok('create_catalog_object', { type: 'role', name: 'Guest relations' })).wouldUpgrade).toBe(false);

  for (const process of slugs) await ok('annotate_element', { process, elementId: 'Task_1', responsibilities: [{ type: 'R', roleRef: id }] });
  const usages = await ok('find_usages', { id });
  expect(usages.uses.map((u: { slug: string; relation: string }) => [u.slug, u.relation])).toEqual(slugs.map((slug) => [slug, 'responsibility:R']));
  expect(new Set(usages.uses.map((u: { process: string }) => u.process)).size).toBe(3);

  const beforeRename = entriesOf(file);
  const renamed = await ok('update_catalog_object', { id, baseRevision: 1, name: 'Front desk agent' });
  expect(renamed.object).toMatchObject({ name: 'Front desk agent', revision: 2 });
  expect(changedEntries(beforeRename, entriesOf(file))).toEqual([`catalog/role/${id}.json`]);
  for (const process of slugs) expect((await ok('get_raci_matrix', { process })).roleNames).toEqual({ [id]: 'Front desk agent' });
  expect((await ok('get_catalog_object', { id })).object).toMatchObject({ id, revision: 2 });

  const settled = readFileSync(file);
  const stale = await call('update_catalog_object', { project: 'hotel.lila', id, baseRevision: 1, name: 'Night auditor' });
  expect(stale.isError).toBe(true);
  expect(stale.text).toMatch(/^update_catalog_object: E-REVISION: /);
  const inUse = await call('delete_catalog_object', { project: 'hotel.lila', id, locale: 'es' });
  expect(inUse.isError).toBe(true);
  expect(inUse.text).toMatch(/^delete_catalog_object: E-OBJETO-EN-USO: .* está en uso \(3 usos: /);
  expect(readFileSync(file)).toEqual(settled);

  const other = (await ok('list_catalog', { type: 'role' })).objects.find((o: { id: string }) => o.id !== id).id as string;
  const replaced = await ok('delete_catalog_object', { id, replaceWith: other });
  expect(replaced.processes.map((p: { slug: string }) => p.slug)).toEqual(slugs);
  expect((await ok('find_usages', { id: other })).uses).toHaveLength(3);
  const removed = await ok('delete_catalog_object', { id: other, removeReferences: true });
  expect(removed.deleted).toEqual([`role/${other}`]);
  expect((await ok('find_usages', {})).unresolved).toEqual([]);

  const hand = join(temp, 'hand.lila');
  writeFileSync(hand, hotelLila(1, { handTyped: true }));
  const adopted = await ok('adopt_reference', { project: 'hand.lila', type: 'role', ref: 'cajero' });
  expect(adopted).toMatchObject({ object: { id: 'cajero' }, processes: [], wouldUpgrade: true });
  const pos = await ok('adopt_reference', { project: 'hand.lila', type: 'system', ref: 'POS' });
  expect(pos.processes).toEqual([{ slug: 'check-in', process: expect.stringMatching(/^process-/), references: 1 }]);
  expect(decodeLila(readFileSync(hand)).model.xml).toContain(`<lila:systemRef ref="${pos.object.id}" />`);

  const unknown = await call('get_catalog_object', { project: 'hotel.lila', id: 'role-nothere00000' });
  expect(unknown).toEqual({ isError: true, text: expect.stringContaining('has no catalog object with the id "role-nothere00000"') });
}, 120_000);

test('the catalog sheet tools (#823): export, a dry run that writes nothing, one import, a refused row, the upgrade', async () => {
  const file = join(temp, 'hotel-tables.lila');
  writeFileSync(file, encodeLila(hotelTables()));
  const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
  const identity = (): string => `${sha(readFileSync(file))} ${statSync(file).mtimeMs} ${statSync(file).ino}`;
  const document = decodeLila(readFileSync(file));

  const exported = await call('export_catalog_sheet', { project: 'hotel-tables.lila', format: 'xlsx', saveTo: 'cat.xlsx' });
  expect(exported.isError, exported.text).toBe(false);
  expect(JSON.parse(exported.text)).toEqual({
    file: join(temp, 'cat.xlsx'), project: file, format: 'xlsx', types: ['role', 'unit', 'system', 'document', 'position', 'person', 'risk-scale', 'risk', 'control', 'kpi', 'product', 'data-entity'],
    report: { unknownTypes: 0, excluded: 0, lossy: [], tooLong: [] },
  });
  expect(sha(readFileSync(join(temp, 'cat.xlsx')))).toBe(sha(catalogWorkbook(document).bytes));
  await call('export_catalog_sheet', { project: 'hotel-tables.lila', format: 'csv', type: 'role', saveTo: 'role.csv' });
  expect(readFileSync(join(temp, 'role.csv'), 'utf8')).toBe(catalogCsv(document, 'role').text);
  // The rules of writeExportFile, with the same texts as export_scenario_template.
  const taken = await call('export_catalog_sheet', { project: 'hotel-tables.lila', format: 'xlsx', saveTo: 'cat.xlsx' });
  expect(taken).toEqual({ isError: true, text: `export_catalog_sheet: ${join(temp, 'cat.xlsx')} already exists; nothing was written. Pass --force (\`overwrite\` in MCP) to replace it.` });
  const self = await call('export_catalog_sheet', { project: 'hotel-tables.lila', format: 'csv', type: 'role', saveTo: 'hotel-tables.lila', overwrite: true });
  writeFileSync(join(temp, 'tpl.lila'), hotelLila(2));
  const selfTemplate = await call('export_scenario_template', { project: 'tpl.lila', process: 'check-in', scenario: 'as-is', saveTo: 'tpl.lila', overwrite: true });
  expect(self.isError).toBe(true);
  expect(selfTemplate.isError).toBe(true);
  expect(self.text.replace('export_catalog_sheet: ', '').replace(file, '<project>'))
    .toBe(selfTemplate.text.replace('export_scenario_template: ', '').replace(join(temp, 'tpl.lila'), '<project>'));
  expect((await call('export_catalog_sheet', { project: 'hotel-tables.lila', format: 'csv', saveTo: 'x.csv' })).text)
    .toBe('export_catalog_sheet: a CSV catalog sheet is one table: give its type.');

  const before = identity();
  const plain = await client.callTool({ name: 'import_catalog_sheet', arguments: { project: 'hotel-tables.lila', sheet: 'cat.xlsx' } });
  expect(plain.structuredContent).toMatchObject({ written: false, applied: 0, refused: [] });
  expect(identity()).toBe(before);

  writeFileSync(join(temp, 'edit.csv'), 'id,name,revision,unitRef\r\nrole-h8ad7t0r3x5q,Auditor,1,unit-h4fn2c3e7a9z\r\nrole-h7bl1l5g4c2k,Billing clerk,1,unit-h0n0n3x1st00\r\n');
  const args = { project: 'hotel-tables.lila', sheet: 'edit.csv', type: 'role' };
  const dry = await client.callTool({ name: 'import_catalog_sheet', arguments: { ...args, dryRun: true } });
  const plan = dry.structuredContent as Record<string, any>;
  expect(plan).toMatchObject({ dryRun: true, written: false, wouldUpgrade: false, ignoredColumns: [], ignoredSheets: [], companionEdits: [] });
  expect(plan.rows.map((r: { action: string; id: string; fields: string[] }) => [r.action, r.id, r.fields])).toEqual([['update', 'role-h8ad7t0r3x5q', ['unitRef']]]);
  const refusal = { sheet: 'edit', row: 3, column: 'unitRef', reason: 'no-reference', message: 'the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.' };
  expect(plan.refused).toEqual([refusal]);
  expect(JSON.parse((dry.content as { text: string }[])[0]!.text).refused).toEqual([refusal]);
  expect(identity()).toBe(before);

  const applied = await client.callTool({ name: 'import_catalog_sheet', arguments: args });
  expect(applied.isError ?? false).toBe(false);
  expect(applied.structuredContent).toMatchObject({ written: true, applied: 1, updated: ['role/role-h8ad7t0r3x5q'], created: [], refused: [refusal] });
  const afterOne = identity();
  expect(afterOne).not.toBe(before);
  expect(JSON.parse((await call('get_catalog_object', { project: 'hotel-tables.lila', id: 'role-h8ad7t0r3x5q' })).text).object).toMatchObject({ revision: 2, unitRef: 'unit-h4fn2c3e7a9z' });
  // The same call again: the plan is made from the file as it is now, so nothing is applied twice.
  const again = await client.callTool({ name: 'import_catalog_sheet', arguments: args });
  expect(again.structuredContent).toMatchObject({ written: false, applied: 0 });
  expect(identity()).toBe(afterOne);

  const v1 = join(temp, 'v1.lila');
  writeFileSync(v1, encodeLilaV1(hotelDocument(1)));
  writeFileSync(join(temp, 'roles.csv'), 'id,name\r\n,Night auditor\r\n');
  const upgradeDry = await client.callTool({ name: 'import_catalog_sheet', arguments: { project: 'v1.lila', sheet: 'roles.csv', type: 'role', dryRun: true } });
  expect(upgradeDry.structuredContent).toMatchObject({ wouldUpgrade: true, written: false, note: expect.stringContaining('repository version 3') });
  const upgraded = await client.callTool({ name: 'import_catalog_sheet', arguments: { project: 'v1.lila', sheet: 'roles.csv', type: 'role' } });
  expect(upgraded.structuredContent).toMatchObject({ wouldUpgrade: true, written: true, applied: 1 });
  expect(formatVersionOf(decodeLila(readFileSync(v1)))).toBe(3);

  const missing = await call('import_catalog_sheet', { project: 'hotel-tables.lila', sheet: 'none.xlsx', locale: 'es' });
  expect(missing).toEqual({ isError: true, text: `import_catalog_sheet: no existe el archivo ${temp}/none.xlsx.` });
}, 120_000);

test('#1048: a role description _x0041_, _x000D_ or \'=1 goes to a repository without that role unchanged, as XLSX and as CSV', async () => {
  const texts = ['_x0041_', '_x000D_', "'=1"];
  writeFileSync(join(temp, 'source.lila'), hotelLila(2));
  for (const [i, description] of texts.entries()) {
    const created = await call('create_catalog_object', { project: 'source.lila', type: 'role', name: `Auditor ${i}`, description });
    expect(created.isError, created.text).toBe(false);
  }
  for (const format of ['xlsx', 'csv'] as const) {
    const target = `target-${format}.lila`;
    writeFileSync(join(temp, target), hotelLila(2));
    const type = format === 'csv' ? { type: 'role' } : {};
    const exported = await call('export_catalog_sheet', { project: 'source.lila', format, saveTo: `1048.${format}`, ...type });
    expect(exported.isError, exported.text).toBe(false);
    const imported = await call('import_catalog_sheet', { project: target, sheet: `1048.${format}`, createWithIds: true, ...type });
    expect(imported.isError, imported.text).toBe(false);
    const stored = decodeLila(readFileSync(join(temp, target))).catalog ?? [];
    expect(texts.map((_, i) => stored.find((o) => o.name === `Auditor ${i}`)?.['description'])).toEqual(texts);
  }
}, 120_000);

test('#780: validate_bpmn lists an object reference to nothing with the object shape', async () => {
  writeFileSync(join(temp, 'refs.lila'), hotelLila(2));
  const created = await call('create_catalog_object', { project: 'refs.lila', type: 'role', name: 'Receptionist' });
  expect(created.isError, created.text).toBe(false);
  const file = join(temp, 'refs.lila');
  const { object } = JSON.parse(created.text) as { object: { id: string } };
  const entries = unzipSync(readFileSync(file));
  entries[`catalog/role/${object.id}.json`] = strToU8(JSON.stringify({ ...object, unitRef: 'unit-h0n0n3x1st00' }));
  writeFileSync(file, zipSync(entries));

  const report = JSON.parse((await call('validate_bpmn', { path: 'refs.lila', process: 'check-in' })).text) as { catalogWarnings: unknown[] };
  expect(report.catalogWarnings.at(-1)).toEqual({
    code: 'W-REF-SIN-CATALOGO', object: `role/${object.id}`, field: 'unitRef', type: 'unit', ref: 'unit-h0n0n3x1st00',
    message: `role/${object.id}: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog; it is kept as it is.`,
  });
}, 120_000);

test('delete_process removes the role pool links that name the process (#96)', async () => {
  const file = join(temp, 'pools.lila');
  writeFileSync(file, encodeLila(hotelPoolsRepository()));
  const before = readFileSync(file);
  const dry = await call('delete_process', { project: 'pools.lila', process: 'check-in', dryRun: true });
  expect(dry.isError, dry.text).toBe(false);
  expect(JSON.parse(dry.text).updatedRoles).toHaveLength(3);
  expect(readFileSync(file).equals(before)).toBe(true);

  const deleted = await call('delete_process', { project: 'pools.lila', process: 'check-in' });
  expect(JSON.parse(deleted.text).updatedRoles).toHaveLength(3);
  const links = (decodeLila(readFileSync(file)).catalog ?? []).flatMap((o) => (Array.isArray(o.poolLinks) ? o.poolLinks : []));
  expect(links).toEqual([{ process: 'process-h9n0n3x1st00', pool: 'auditor' }]);
});

test('#786: positions, persons and pool links are written like the CLI, and no member is dropped', async () => {
  const bytes = encodeLila(hotelOrgRepository());
  writeFileSync(join(temp, 'org-mcp.lila'), bytes);
  writeFileSync(join(temp, 'org-cli.lila'), bytes);
  const cli = (...argv: string[]): unknown => {
    const run = spawnSync(process.execPath, [lilaBin, 'catalog', ...argv, '--json'], { cwd: temp, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return (JSON.parse(run.stdout) as { object: unknown }).object;
  };
  const mcp = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const result = await call(name, { project: 'org-mcp.lila', ...args });
    expect(result.isError, result.text).toBe(false);
    return (JSON.parse(result.text) as { object: Record<string, unknown> }).object;
  };
  const update = (id: string, revision: number, ...options: string[]): unknown => cli('update', 'org-cli.lila', id, '--base-revision', String(revision), ...options);

  expect(await mcp('update_catalog_object', { id: NIGHT_RECEPTIONIST, baseRevision: 1, roleRefs: [AUDITOR], head: true }))
    .toEqual(update(NIGHT_RECEPTIONIST, 1, '--role-ref', AUDITOR, '--head'));
  const headless = await mcp('update_catalog_object', { id: NIGHT_RECEPTIONIST, baseRevision: 2, head: null });
  expect(headless).toEqual(update(NIGHT_RECEPTIONIST, 2, '--no-head'));
  expect(headless).not.toHaveProperty('head');
  expect(await mcp('update_catalog_object', { id: DANA, baseRevision: 1, positionRefs: [DAY_RECEPTIONIST] }))
    .toEqual(update(DANA, 1, '--position-ref', DAY_RECEPTIONIST));
  const link = { process: 'process-h1chk1n0a2b3', pool: 'receptionist' };
  expect(await mcp('update_catalog_object', { id: RECEPTIONIST, baseRevision: 1, poolLinks: [link] }))
    .toEqual(update(RECEPTIONIST, 1, '--pool-link', 'process-h1chk1n0a2b3=receptionist'));

  const person = await mcp('create_catalog_object', { type: 'person', name: 'Fay Ortiz', positionRefs: [DAY_RECEPTIONIST] });
  expect({ ...person, id: '' }).toEqual({ ...(cli('create', 'org-cli.lila', '--type', 'person', '--name', 'Fay Ortiz', '--position-ref', DAY_RECEPTIONIST) as object), id: '' });
  const position = await mcp('create_catalog_object', { type: 'position', name: 'Night auditor', unitRef: FRONT_OFFICE, roleRefs: [AUDITOR], head: true });
  expect(position).toMatchObject({ unitRef: FRONT_OFFICE, roleRefs: [AUDITOR], head: true });

  const settled = readFileSync(join(temp, 'org-mcp.lila'));
  const refused = async (name: string, args: Record<string, unknown>, text: string): Promise<void> => {
    const result = await call(name, { project: 'org-mcp.lila', ...args });
    expect(result.isError, result.text).toBe(true);
    expect(result.text).toContain(text);
  };
  const target = { id: NIGHT_RECEPTIONIST, baseRevision: 3 };
  await refused('update_catalog_object', { ...target, rolesRefs: [AUDITOR] }, 'rolesRefs');
  await refused('create_catalog_object', { type: 'person', name: 'X', positionRef: [] }, 'positionRef');
  await refused('update_catalog_object', { ...target, attributes: [{ name: 'a', value: 'b', unit: 'c' }] }, 'unit');
  await refused('update_catalog_object', { id: RECEPTIONIST, baseRevision: 2, poolLinks: [{ ...link, name: 'x' }] }, 'name');
  await refused('update_catalog_object', { id: RECEPTIONIST, baseRevision: 2, positionRefs: [DAY_RECEPTIONIST] }, 'a role has no field "positionRefs"; its fields: unitRef, poolLinks.');
  for (const name of ['list_catalog', 'get_catalog_object', 'delete_catalog_object', 'find_usages', 'adopt_reference', 'export_catalog_sheet', 'import_catalog_sheet']) {
    await refused(name, { id: DANA, type: 'person', ref: 'x', format: 'csv', saveTo: 'x.csv', sheet: 'x.csv', bogusMember: 1 }, 'bogusMember');
  }
  expect(readFileSync(join(temp, 'org-mcp.lila'))).toEqual(settled);

  const { tools } = await client.listTools();
  for (const name of ['list_catalog', 'get_catalog_object']) {
    expect(tools.find((t) => t.name === name)!.description).toContain('`person` objects are personal data that travels with every copy of the file.');
  }
}, 120_000);

test('#772: risks, controls, scales and assess_risk answer like the CLI', async () => {
  const bytes = await riskHotelLila();
  writeFileSync(join(temp, 'risk-mcp.lila'), bytes);
  writeFileSync(join(temp, 'risk-cli.lila'), bytes);
  const cli = (...argv: string[]): { object: Record<string, unknown> } => {
    const run = spawnSync(process.execPath, [lilaBin, 'catalog', ...argv, '--json'], { cwd: temp, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout) as { object: Record<string, unknown> };
  };
  const mcp = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const result = await call(name, { project: 'risk-mcp.lila', ...args });
    expect(result.isError, result.text).toBe(false);
    return (JSON.parse(result.text) as { object: Record<string, unknown> }).object;
  };

  const fields = { type: 'control', name: 'Night key count', kind: 'detective', method: 'manual', frequency: 'daily', key: true, evidenceRefs: ['document-h6n1ght4ud1t'] };
  const made = await mcp('create_catalog_object', fields);
  const cliMade = cli('create', 'risk-cli.lila', '--type', 'control', '--name', 'Night key count', '--kind', 'detective', '--method', 'manual',
    '--frequency', 'daily', '--key', '--evidence-ref', 'document-h6n1ght4ud1t').object;
  expect({ ...made, id: '' }).toEqual({ ...cliMade, id: '' });
  expect(await mcp('update_catalog_object', { id: RECONCILIATION, baseRevision: 1, evidenceRefs: null, key: false }))
    .toEqual(cli('update', 'risk-cli.lila', RECONCILIATION, '--base-revision', '1', '--clear-evidence-refs', '--no-key').object);
  expect(await mcp('update_catalog_object', { id: DATA_LEAK, baseRevision: 1, controlRefs: ['control-h9m1ss1ng0c0', TOKENISATION] }))
    .toEqual(cli('update', 'risk-cli.lila', DATA_LEAK, '--base-revision', '1', '--control-ref', 'control-h9m1ss1ng0c0', '--control-ref', TOKENISATION).object);
  expect(await mcp('assess_risk', { id: NO_SHOW, baseRevision: 1, inherent: { likelihood: 2, impact: 3 }, assessedOn: '2026-12-01' }))
    .toEqual(cli('assess', 'risk-cli.lila', NO_SHOW, '--base-revision', '1', '--inherent', '2,3', '--assessed-on', '2026-12-01').object);
  expect(await mcp('assess_risk', { id: 'constructor', baseRevision: 1, residual: { likelihood: 1, impact: 1 } })).toMatchObject({ id: 'constructor', residualImpact: 1 });
  expect(await mcp('get_catalog_object', { id: 'constructor', type: 'risk' })).toMatchObject({ id: 'constructor', type: 'risk' });

  const settled = readFileSync(join(temp, 'risk-mcp.lila'));
  const refused = async (name: string, args: Record<string, unknown>, text: string): Promise<void> => {
    const result = await call(name, { project: 'risk-mcp.lila', ...args });
    expect(result.isError, result.text).toBe(true);
    expect(result.text).toContain(text);
  };
  await refused('assess_risk', { id: NO_SHOW, baseRevision: 2, inherent: { likelihood: 6, impact: 1 } }, 'above the 5 levels');
  await refused('assess_risk', { id: NO_SHOW, baseRevision: 2, inherent: { likelihood: 1, impact: 1, note: 'x' } }, 'note');
  await refused('create_catalog_object', { type: 'risk', name: 'x', controlRefs: ['role-h5rc9p4t1n6s'] }, '(a role has that id)');
  await refused('update_catalog_object', { id: NO_SHOW, baseRevision: 2, scaleRef: SCALE_5X5 }, 'scaleRef');
  await refused('update_catalog_object', { id: SCALE_5X5, baseRevision: 1, likelihoodLevels: ['a', 'b', 'c'], bands: [{ from: 1, name: 'Low' }] }, 'risk/risk-h9ov3rb00k1n');
  await refused('delete_catalog_object', { id: 'document-h6n1ght4ud1t' }, 'control/control-');
  expect(readFileSync(join(temp, 'risk-mcp.lila'))).toEqual(settled);
}, 120_000);

test('#777: the three risk views answer like `lila risk … --json`, in both languages, writing nothing', async () => {
  writeFileSync(join(temp, 'risk-views.lila'), await riskHotelLila());
  const before = readFileSync(join(temp, 'risk-views.lila'));
  const mtime = statSync(join(temp, 'risk-views.lila')).mtimeMs;
  const cli = (...argv: string[]): unknown => {
    const run = spawnSync(process.execPath, [lilaBin, 'risk', ...argv, '--json'], { cwd: temp, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout);
  };
  const mcp = async (name: string, args: Record<string, unknown> = {}): Promise<{ names: Record<string, string> }> => {
    const result = await call(name, { project: 'risk-views.lila', ...args });
    expect(result.isError, result.text).toBe(false);
    return JSON.parse(result.text) as { names: Record<string, string> };
  };

  const heatmap = await mcp('get_risk_heatmap');
  expect(heatmap).toEqual(cli('heatmap', 'risk-views.lila'));
  expect(heatmap.names['constructor']).toBe('Archived records lost');
  expect(await mcp('get_risk_heatmap', { scale: SCALE_5X5, basis: 'residual' })).toEqual(cli('heatmap', 'risk-views.lila', '--scale', SCALE_5X5, '--basis', 'residual'));
  const matrix = await mcp('get_risk_control_matrix');
  expect(matrix).toEqual(cli('matrix', 'risk-views.lila'));
  expect(matrix.names['constructor']).toBe('Archived records lost');
  expect(await mcp('get_process_risks', { process: 'check-in' })).toEqual(cli('register', 'risk-views.lila', '--process', 'check-in'));
  const all = await mcp('get_process_risks', { locale: 'es' });
  expect(all).toEqual(cli('register', 'risk-views.lila', '--locale', 'es'));
  expect(all.names['constructor']).toBe('Archived records lost');

  const refused = await call('get_risk_heatmap', { project: 'risk-views.lila', scale: 'nope', locale: 'es' });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(`disponibles: ${SCALE_5X5} (5 × 5).`);
  expect((await call('get_process_risks', { project: 'risk-views.lila', process: 'nope' })).text).toContain('check-in, billing, check-out, archive');
  expect(readFileSync(join(temp, 'risk-views.lila'))).toEqual(before);
  expect(statSync(join(temp, 'risk-views.lila')).mtimeMs).toBe(mtime);
}, 120_000);

test('insights (#927): the MCP answers are the CLI ones, persons only when asked, nothing written', async () => {
  const file = join(temp, 'insights.lila');
  writeFileSync(file, await insightsHotelLila());
  const before = createHash('sha256').update(readFileSync(file)).digest('hex');
  const cli = (...args: string[]): Record<string, unknown> => {
    const run = spawnSync(process.execPath, [lilaBin, 'insights', ...args, '--json'], { cwd: temp, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout) as Record<string, unknown>;
  };
  const mcp = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const answer = await call(name, { project: 'insights.lila', ...args });
    expect(answer.isError, answer.text).toBe(false);
    return JSON.parse(answer.text) as Record<string, unknown>;
  };

  expect(await mcp('get_process_card', { process: 'check-in' })).toEqual(cli('process', 'insights.lila', '--process', 'check-in'));
  for (const persons of [false, true]) {
    const flag = persons ? ['--persons'] : [];
    const role = await mcp('get_object_card', { id: RECEPTIONIST, persons });
    expect(role).toEqual(cli('object', 'insights.lila', '--id', RECEPTIONIST, ...flag));
    expect(/Ben Carter.*Dana Kowal/.test(JSON.stringify(role))).toBe(persons);

    const { unreadable, ...sections } = await mcp('get_repository_summary', { persons });
    expect(JSON.stringify(sections).includes('Dana Kowal')).toBe(persons);
    const totals: number[] = [];
    const bare = Object.fromEntries(
      Object.entries(sections as Record<string, { total: number; rows: unknown[] }>).map(([name, { total, ...section }]) => {
        expect(total).toBe(section.rows.length);
        totals.push(total);
        return [name, section];
      }),
    );
    expect(totals).toEqual([4, 7, 1, 0, 0, 3, 2, 4, 3]);
    expect({ unreadable, ...bare }).toEqual(cli('summary', 'insights.lila', ...flag));
  }

  expect(await call('get_object_card', { project: 'insights.lila', id: '__proto__' })).toMatchObject({ isError: true });
  const offset = await call('get_repository_summary', { project: 'insights.lila', offset: 1, locale: 'es' });
  expect(offset).toMatchObject({ isError: true });
  expect(offset.text).toContain('pasa también `section`');
  expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(before);
});

test('insights (#927): a section over 500 rows pages to the CLI rows; a huge answer stays under 10 MB', async () => {
  const unused = (count: number, name: string) =>
    Array.from({ length: count }, (_, at) => ({ type: 'system', id: `system-bulk${String(at).padStart(5, '0')}`, name: `${name} ${at}`, revision: 1 }));
  writeFileSync(join(temp, 'many.lila'), await insightsHotelLila([...INSIGHTS_CATALOG, ...unused(1200, 'Bulk')]));
  const section = async (project: string, offset: number) => {
    const answer = await call('get_repository_summary', { project, section: 'unusedObjects', offset });
    expect(answer.isError, answer.text).toBe(false);
    expect(Buffer.byteLength(answer.text)).toBeLessThan(10_000_000);
    return (JSON.parse(answer.text) as { unusedObjects: { total: number; examined: number; rows: unknown[] } }).unusedObjects;
  };
  const run = spawnSync(process.execPath, [lilaBin, 'insights', 'summary', 'many.lila', '--json'], { cwd: temp, encoding: 'utf8' });
  const all = (JSON.parse(run.stdout) as { unusedObjects: { rows: unknown[] } }).unusedObjects.rows;
  const rows: unknown[] = [];
  for (const offset of [0, 500, 1000]) {
    const page = await section('many.lila', offset);
    expect(page.total).toBe(1203);
    expect(page.rows.length).toBe(Math.min(500, 1203 - offset));
    rows.push(...page.rows);
  }
  expect(rows).toEqual(all);

  // 600 names of 40,000 characters: a page of 500 would be 20 MB, so fewer rows come.
  writeFileSync(join(temp, 'long.lila'), await insightsHotelLila([...INSIGHTS_CATALOG, ...unused(600, 'x'.repeat(40_000))]));
  const page = await section('long.lila', 0);
  expect(page.total).toBe(603);
  expect(page.rows.length).toBeGreaterThan(0);
  expect(page.rows.length).toBeLessThan(500);
});

test('a KPI through the catalog tools (#958): every field set and cleared on `constructor`, the risk untouched', async () => {
  const project = 'kpi.lila';
  const file = join(temp, project);
  writeFileSync(file, await kpiHotelLila());
  const object = async (tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const result = await call(tool, { project, ...args });
    expect(result.isError, result.text).toBe(false);
    return (JSON.parse(result.text) as { object: Record<string, unknown> }).object;
  };
  const risk = await object('get_catalog_object', { id: 'constructor', type: 'risk' });
  const fields = {
    ownerRef: RECEPTIONIST, unit: 'h', target: -1.5, tolerance: 0, direction: 'target', frequency: 'daily', source: 'simulated',
    metric: 'process.completed', scenario: 'as-is.scenario.json',
  };
  const at = { id: 'constructor', type: 'kpi' };
  expect(await object('update_catalog_object', { ...at, baseRevision: 1, ...fields })).toMatchObject({ ...fields, revision: 2 });
  const settled = readFileSync(file);
  await object('update_catalog_object', { ...at, baseRevision: 2, ...fields });
  expect(readFileSync(file)).toEqual(settled);
  for (const bad of [{ tolerance: -1 }, { tolerance: '1' }, { metric: 'process.sigma' }, { scenario: '' }, { unit: '   ' }]) {
    expect((await call('update_catalog_object', { project, ...at, baseRevision: 2, ...bad })).isError, JSON.stringify(bad)).toBe(true);
  }
  expect(readFileSync(file)).toEqual(settled);
  const cleared = await object('update_catalog_object', { ...at, baseRevision: 2, ...Object.fromEntries(Object.keys(fields).map((f) => [f, null])) });
  expect(Object.keys(cleared)).toEqual(['type', 'id', 'name', 'revision']);
  expect((await call('delete_catalog_object', { project, ...at })).isError).toBe(false);
  expect(await object('create_catalog_object', { type: 'kpi', name: 'New', target: 95, unit: '%' })).toMatchObject({ type: 'kpi', target: 95, revision: 1 });
  expect(await object('get_catalog_object', { id: 'constructor', type: 'risk' })).toEqual(risk);
}, 120_000);

test('products (#1244): a create writes the bytes of the CLI; a loop of components is refused in both languages', async () => {
  const [mine, cli] = [join(temp, 'products.lila'), join(temp, 'products-cli.lila')];
  for (const file of [mine, cli]) writeFileSync(file, productsHotelLila());
  const before = readFileSync(mine);
  for (const [locale, text] of [
    ['en', `product/${HOTEL_STAY} is product/${ROOM_NIGHT} or contains it: as its component it would close a loop of components.`],
    ['es', `product/${HOTEL_STAY} es product/${ROOM_NIGHT} o lo contiene: como componente suyo cerraría un ciclo de componentes.`],
  ] as const) {
    const refused = await call('update_catalog_object', { project: 'products.lila', id: ROOM_NIGHT, type: 'product', baseRevision: 1, componentRefs: [HOTEL_STAY], locale });
    expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining(text)]);
  }
  expect(readFileSync(mine)).toEqual(before);

  const made = await call('create_catalog_object', { project: 'products.lila', type: 'product', name: 'Late check-out', componentRefs: [ROOM_NIGHT] });
  expect(made.isError, made.text).toBe(false);
  const spawned = spawnSync(process.execPath, [lilaBin, 'catalog', 'create', cli, '--type', 'product', '--name', 'Late check-out', '--component-ref', ROOM_NIGHT, '--json'], { encoding: 'utf8' });
  const text = (file: string, answer: string): string => {
    const { id } = (JSON.parse(answer) as { object: { id: string } }).object;
    return Buffer.from(unzipSync(readFileSync(file))[`catalog/product/${id}.json`]!).toString('utf8').replace(id, 'ID');
  };
  expect(text(mine, made.text)).toBe(text(cli, spawned.stdout));
  const cleared = await call('update_catalog_object', { project: 'products.lila', id: HOTEL_STAY, baseRevision: 1, componentRefs: null });
  expect((JSON.parse(cleared.text) as { object: object }).object).not.toHaveProperty('componentRefs');
  const impact = await call('get_impact_report', { project: 'products.lila', id: ROOM_NIGHT });
  expect(JSON.parse(impact.text)).toMatchObject({ subject: { type: 'product', id: ROOM_NIGHT }, partial: false });
}, 120_000);

test('data entities (#1245): a create writes the bytes of the CLI; other members of an entry are kept', async () => {
  const [mine, cli] = [join(temp, 'entities.lila'), join(temp, 'entities-cli.lila')];
  for (const file of [mine, cli]) writeFileSync(file, productsHotelLila());
  const dataFields = [{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }];
  const made = await call('create_catalog_object', { project: 'entities.lila', type: 'data-entity', name: 'Booking', dataFields });
  expect(made.isError, made.text).toBe(false);
  const spawned = spawnSync(process.execPath, [lilaBin, 'catalog', 'create', cli, '--type', 'data-entity', '--name', 'Booking', '--data-field', 'Arrival: The first night', '--data-field', 'Nights', '--json'], { encoding: 'utf8' });
  const text = (file: string, answer: string): string => {
    const { id } = (JSON.parse(answer) as { object: { id: string } }).object;
    return Buffer.from(unzipSync(readFileSync(file))[`catalog/data-entity/${id}.json`]!).toString('utf8').replace(id, 'ID');
  };
  expect(text(mine, made.text)).toBe(text(cli, spawned.stdout));

  const object = async (args: object) => {
    const answer = await call('update_catalog_object', { project: 'entities.lila', id: BOOKING, ...args });
    expect(answer.isError, answer.text).toBe(false);
    return (JSON.parse(answer.text) as { object: Record<string, unknown> }).object;
  };
  const own = [{ name: 'Address: street', constructor: 'c', unit: { x: 1 } }];
  expect(JSON.stringify((await object({ baseRevision: 1, dataFields: own }))['dataFields'])).toBe(JSON.stringify(own));
  const again = await object({ baseRevision: 2, dataFields: [{ name: 'Nights' }, { name: 'Address: street' }] });
  expect(JSON.stringify(again['dataFields'])).toBe(JSON.stringify([{ name: 'Nights' }, ...own]));
  const refused = await call('update_catalog_object', { project: 'entities.lila', id: BOOKING, baseRevision: 3, dataFields: [{ name: 'a\nb' }] });
  expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('"dataFields" must be a list of 1 to 100')]);
  expect(await object({ baseRevision: 3, dataFields: [] })).not.toHaveProperty('dataFields');
  const impact = await call('get_impact_report', { project: 'entities.lila', id: BOOKING });
  expect(JSON.parse(impact.text)).toMatchObject({ subject: { type: 'data-entity', id: BOOKING }, partial: false });
}, 120_000);

test('relations between data entities (#1246): the bytes of the CLI, listed by find_usages; a repeat is refused', async () => {
  const [mine, cli] = [join(temp, 'relations.lila'), join(temp, 'relations-cli.lila')];
  for (const file of [mine, cli]) writeFileSync(file, productsHotelLila());
  const change = (baseRevision: number, relatesTo: unknown) => call('update_catalog_object', { project: 'relations.lila', id: BOOKING, baseRevision, relatesTo });
  expect((await change(1, [{ ref: GUEST, label: 'made by' }])).isError).toBe(false);
  spawnSync(process.execPath, [lilaBin, 'catalog', 'update', cli, BOOKING, '--base-revision', '1', '--relation', `${GUEST}: made by`], { encoding: 'utf8' });
  const entry = (file: string): string => Buffer.from(unzipSync(readFileSync(file))[`catalog/data-entity/${BOOKING}.json`]!).toString('utf8');
  expect(entry(mine)).toBe(entry(cli));
  expect(JSON.parse(entry(mine))).toMatchObject({ revision: 2, relatesTo: [{ ref: GUEST, label: 'made by' }] });
  const usages = await call('find_usages', { project: 'relations.lila', id: GUEST });
  expect((JSON.parse(usages.text) as { uses: unknown }).uses).toEqual([{ object: `data-entity/${BOOKING}`, field: 'relatesTo' }]);
  const refused = await change(2, [{ ref: GUEST, label: 'a' }, { ref: GUEST, label: 'a' }]);
  expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('relatesTo lists')]);
  expect((JSON.parse((await change(2, null)).text) as { object: object }).object).not.toHaveProperty('relatesTo');
}, 120_000);

test('insights (#993): no tool answers with a person id written where something else is expected', async () => {
  const person = 'person-ben-carter';
  writeFileSync(join(temp, 'leaky.lila'), await leakyHotelLila(person));
  const catalog = decodeLila(readFileSync(join(temp, 'leaky.lila'))).catalog!;
  const calls: [string, Record<string, unknown>][] = [
    ['get_repository_summary', {}],
    ...['check-in', 'billing', 'check-out', 'archive'].map((process): [string, Record<string, unknown>] => ['get_process_card', { process }]),
    ...catalog
      .filter((o) => ['role', 'unit', 'system', 'document', 'risk', 'control'].includes(o.type))
      .map((o): [string, Record<string, unknown>] => ['get_object_card', { id: o.id }]),
  ];
  let withPersons = '';
  for (const [name, args] of calls) {
    for (const locale of ['en', 'es']) {
      const result = await client.callTool({ name, arguments: { project: 'leaky.lila', locale, ...args } });
      expect(result.isError ?? false, name).toBe(false);
      expect(JSON.stringify(result), `${name} ${JSON.stringify(args)}`).not.toMatch(/person-ben-carter|person-h|Ben Carter|Dana Kowal/);
    }
    withPersons += (await call(name, { project: 'leaky.lila', persons: true, ...args })).text;
  }
  expect(withPersons).toContain(person);
}, 120_000);

test('validate_bpmn (#1001): a link to another process\'s pool is not reported, a missing process is, once', async () => {
  const document = hotelPoolsRepository();
  const file = join(temp, 'pool-warnings.lila');
  writeFileSync(file, await encodeLila(document));
  const whole = (await lintCatalog(document)).filter((w) => w.code === 'W-ENLACE-POOL');
  expect(whole.length).toBeGreaterThan(0);
  for (const { slug } of processesOf(document)) {
    const { text } = await call('validate_bpmn', { path: file, process: slug });
    const listed = (JSON.parse(text) as { catalogWarnings: { code: string }[] }).catalogWarnings;
    expect(listed.filter((w) => w.code === 'W-ENLACE-POOL'), slug).toEqual(whole);
  }
});

test('MCP sets and clears `external` on a unit (#1005)', async () => {
  writeFileSync(join(temp, 'external.lila'), hotelLila());
  const project = 'external.lila';
  const made = await call('create_catalog_object', { project, type: 'unit', name: 'Guests', external: true });
  expect(made.isError, made.text).toBe(false);
  const { object } = JSON.parse(made.text);
  expect(object.external).toBe(true);
  const cleared = await call('update_catalog_object', { project, id: object.id, baseRevision: 1, external: false });
  expect(cleared.isError, cleared.text).toBe(false);
  expect(JSON.parse(cleared.text).object).not.toHaveProperty('external');
}, 120_000);

test('#1156: dependsOnRefs is written with the bytes of `lila catalog update --depends-on-ref`, and find_usages lists it', async () => {
  const [pms, pay] = ['system-h0pms00000a1', 'system-h0pay00000b2'];
  const tables = hotelTables();
  const system = (id: string, name: string) => ({ type: 'system', id, name, revision: 1 });
  const bytes = encodeLila({ ...tables, catalog: [...tables.catalog!, system(pms, 'Property system'), system(pay, 'Payment gateway')] });
  writeFileSync(join(temp, 'dep-mcp.lila'), bytes);
  writeFileSync(join(temp, 'dep-cli.lila'), bytes);
  const run = spawnSync(process.execPath, [lilaBin, 'catalog', 'update', 'dep-cli.lila', pms, '--base-revision', '1', '--depends-on-ref', pay], { cwd: temp, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  const written = await call('update_catalog_object', { project: 'dep-mcp.lila', id: pms, baseRevision: 1, dependsOnRefs: [pay] });
  expect(written.isError, written.text).toBe(false);
  const entry = (file: string): string => strFromU8(unzipSync(readFileSync(join(temp, file)))[`catalog/system/${pms}.json`]!);
  expect(entry('dep-mcp.lila')).toBe(entry('dep-cli.lila'));
  expect((await call('find_usages', { project: 'dep-mcp.lila', id: pay })).text).toContain('"field": "dependsOnRefs"');
  expect((await call('update_catalog_object', { project: 'dep-mcp.lila', id: pms, baseRevision: 2, dependsOnRefs: [pms] })).text).toContain('cannot depend on itself');
}, 120_000);

test('the catalog tools and the objects that maps show (#1157)', async () => {
  const file = join(temp, 'kinds.lila');
  writeFileSync(file, mapKindsHotelArchive());
  const settled = readFileSync(file);
  const json = async (name: string, args: Record<string, unknown>): Promise<Record<string, any>> => {
    const result = await call(name, { project: 'kinds.lila', ...args });
    expect(result.isError, `${name}: ${result.text}`).toBe(false);
    return JSON.parse(result.text) as Record<string, any>;
  };
  expect((await json('find_usages', { id: PROPERTY_SYSTEM })).mapUses).toEqual([{ map: APPLICATIONS_MAP_ID, node: 'node-pms000000001' }]);
  expect((await json('find_usages', {})).mapUses[`system/${PAYMENT_GATEWAY}`]).toEqual([{ map: APPLICATIONS_MAP_ID, node: 'node-pay000000001' }]);
  const refused = await call('delete_catalog_object', { project: 'kinds.lila', id: PAYMENT_GATEWAY });
  expect(refused.text).toContain(`map ${APPLICATIONS_MAP_ID}/node-pay000000001`);
  expect((await json('delete_catalog_object', { id: PAYMENT_GATEWAY, removeReferences: true, dryRun: true })).maps).toEqual([APPLICATIONS_MAP_ID]);
  expect(readFileSync(file)).toEqual(settled);
  expect((await json('delete_catalog_object', { id: PAYMENT_GATEWAY, removeReferences: true })).maps).toEqual([APPLICATIONS_MAP_ID]);
}, 120_000);

test('the object card and the summary include maps (#1158)', async () => {
  const hotel = mapKindsHotel();
  const node = (id: string, x: number, target: Record<string, string>): Record<string, unknown> =>
    ({ id, kind: 'process' in target ? 'process' : 'object', x, y: 0, width: 180, height: 72, target });
  const ghosts = {
    formatVersion: 1, id: 'map-gh0st0000001', name: 'Ghosts', kind: 'applications', revision: 1, links: [],
    nodes: [node('node-000000000001', 0, { type: 'system', object: 'person-ana' }), node('node-000000000002', 200, { process: 'person-ana' })],
  } as unknown as NonNullable<ProjectDocument['maps']>[number];
  writeFileSync(join(temp, 'ghosts.lila'), encodeLila(withMaps(hotel, [...hotel.maps!, ghosts])));
  const json = async (name: string, args: Record<string, unknown>): Promise<Record<string, any>> => {
    const result = await call(name, { project: 'ghosts.lila', ...args });
    expect(result.isError, `${name}: ${result.text}`).toBe(false);
    return JSON.parse(result.text) as Record<string, any>;
  };
  expect((await json('get_object_card', { id: PROPERTY_SYSTEM })).mapUses).toEqual([
    { map: APPLICATIONS_MAP_ID, mapName: 'Applications', node: 'node-pms000000001', nodeName: 'Property system', group: 'Front office' },
  ]);
  const hidden = 'una persona (nombre omitido)';
  const without = await json('get_repository_summary', { section: 'unresolvedMapTargets', locale: 'es' });
  expect(JSON.stringify(without)).not.toContain('person-ana');
  expect(without.unresolvedMapTargets.rows).toMatchObject([
    { nodeName: hidden, missingObject: { type: 'system', id: hidden } },
    { nodeName: hidden, process: hidden },
  ]);
  const kept = await json('get_repository_summary', { section: 'unresolvedMapTargets', persons: true });
  expect(kept.unresolvedMapTargets.rows).toMatchObject([
    { nodeName: 'person-ana', missingObject: { type: 'system', id: 'person-ana' } },
    { nodeName: 'person-ana', process: 'person-ana' },
  ]);
}, 120_000);

test('the cards and the summary include products and data (#1250)', async () => {
  writeFileSync(join(temp, 'made.lila'), encodeLila(withMakesAndUses(productsHotel(RELATED_BOOKING), '<lilaobjects:uses type="product" ref="old-person-zz" />')));
  const json = async (name: string, args: Record<string, unknown>): Promise<Record<string, any>> => {
    const result = await call(name, { project: 'made.lila', ...args });
    expect(result.isError, `${name}: ${result.text}`).toBe(false);
    return JSON.parse(result.text) as Record<string, any>;
  };
  const card = await json('get_process_card', { process: 'check-in' });
  expect(card.uses.map((e: any) => [e.type, e.id])).toEqual([['data-entity', BOOKING], ['product', 'a person (name left out)']]);
  expect(card.makes.map((e: any) => [e.type, e.name])).toEqual([['data-entity', 'Booking'], ['product', 'Hotel stay']]);
  expect((await json('get_process_card', { process: 'check-in', persons: true })).uses[1].id).toBe('old-person-zz');
  expect((await json('get_object_card', { id: GUEST })).objectUses).toEqual([{ type: 'data-entity', id: BOOKING, name: 'Booking', field: 'relatesTo', labels: ['made by'] }]);
  expect((await json('get_object_card', { id: HOTEL_STAY })).references).toHaveLength(3);
  const summary = await json('get_repository_summary', { section: 'unresolvedReferences' });
  expect(JSON.stringify(summary)).not.toContain('old-person-zz');
  expect(summary.unresolvedReferences.rows).toContainEqual(expect.objectContaining({ type: 'product', relation: 'uses:product' }));
}, 120_000);

test('a value nested too deeply to be written stops neither list_catalog nor the other objects (#1416)', async () => {
  const entries = unzipSync(encodeLila(hotelTables()));
  const deep = `${'['.repeat(200_000)}${']'.repeat(200_000)}`;
  entries['catalog/position/position-deep.json'] = strToU8(`{"type":"position","id":"position-deep","name":"Deep","revision":1,"roleRefs":${deep}}`);
  writeFileSync(join(temp, 'deep.lila'), zipSync(entries));

  const listed = await call('list_catalog', { project: 'deep.lila' });
  expect(listed.isError, listed.text.slice(0, 500)).toBe(false);
  const ids = (JSON.parse(listed.text) as { objects: { id: string }[] }).objects.map((object) => object.id);
  expect(ids).toHaveLength(hotelTables().catalog!.length);
  expect(ids).not.toContain('position-deep');
  // Refused by name, never a stack overflow.
  const one = await call('get_catalog_object', { project: 'deep.lila', id: 'position-deep' });
  expect(one.isError).toBe(true);
  expect(one.text).toContain('position-deep');
  expect(one.text).not.toContain('call stack');
});
