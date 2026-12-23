/**
 * #725 through the MCP server: a `.lila` whose base scenario is unreadable and that holds a loose
 * `notes.md` keeps both, byte for byte, across a tool that writes the archive, and `get_project`
 * reports them. #936 (RM-04 § 13): a version 3 repository with attachments goes through every
 * writing tool and command, and every entry each does not touch is compared by sha256.
 * In-memory transport, like `server.test.ts`.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../../engine/src/cli.js';
import { attachmentsHotelEntries, ENTRY } from '../../engine/test/project/fixtures/attachments-hotel.js';
import { createServer } from '../src/server.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const exampleLila = `${repo}examples/pedido.lila`;
const BROKEN = '{ "version": 1, "name": "AS-IS", ';
const NOTES = '# Notes\n\nKept by every write.\n';

let client: Client;
let scratch: string;
let file: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-kept-'));
  file = join(scratch, 'pedido.lila');
  const entries = unzipSync(new Uint8Array(readFileSync(exampleLila)));
  entries['as-is.scenario.json'] = strToU8(BROKEN);
  entries['notes.md'] = strToU8(NOTES);
  writeFileSync(file, zipSync(entries));
});

afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
  return { isError: result.isError === true, text };
}

function entry(name: string): string | undefined {
  const bytes = unzipSync(new Uint8Array(readFileSync(file)))[name];
  return bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8');
}

describe('entries the reader could not use, over MCP (#725)', () => {
  test('get_project reports them', async () => {
    const result = await call('get_project', { project: file });
    expect(result.isError, result.text).toBe(false);
    const inventory = JSON.parse(result.text) as { problems: { file: string; message: string }[] };
    expect(inventory.problems.map((p) => p.file).sort()).toEqual(['as-is.scenario.json', 'notes.md']);
  });

  test('a write keeps them byte for byte', async () => {
    const toBe = entry('to-be-3-cajeros.scenario.json');
    const result = await call('define_attribute', { project: file, name: 'SLA (h)', type: 'number', appliesTo: 'task' });
    expect(result.isError, result.text).toBe(false);
    expect(entry('as-is.scenario.json')).toBe(BROKEN);
    expect(entry('notes.md')).toBe(NOTES);
    expect(entry('to-be-3-cajeros.scenario.json')).toBe(toBe);
  });
});

describe('a repository with attachments, through every writing command and tool (#936, RM-04 § 13)', () => {
  const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const TXT = 'document-txt';
  const dir = mkdtempSync(join(tmpdir(), 'lila-attach-kept-'));
  const in_ = (name: string): string => join(dir, name);
  const FORM = '%PDF-1.4 another\n';
  const NEW = `attachments/${sha(strToU8(FORM))}.pdf`;
  let base: string;
  let target: string;
  let slugs: string[];
  let ids: { role: string; risk: string; kpi: string };

  const entriesOf = (path: string): Map<string, string> =>
    new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(path)))).map(([name, bytes]) => [name, sha(bytes)]));

  async function tool(name: string, args: Record<string, unknown>): Promise<string> {
    const result = await call(name, args);
    expect(result.isError, `${name}: ${result.text}`).toBe(false);
    return result.text;
  }

  async function cli(...argv: string[]): Promise<void> {
    const out: string[] = [];
    const spies = (['log', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void out.push(a.join(' '))));
    try {
      expect(await main(argv), `${argv.join(' ')}: ${out.join('\n')}`).toBe(0);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  /** The repository: two processes, a role, a risk, a KPI with a measurement, and the fixture's files. */
  beforeAll(async () => {
    base = in_('base.lila');
    copyFileSync(exampleLila, base);
    const server = createServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    const made = async (type: string, name: string, more: Record<string, unknown> = {}): Promise<string> =>
      (JSON.parse(await tool('create_catalog_object', { project: base, type, name, ...more })) as { object: { id: string } }).object.id;
    const role = await made('role', 'Clerk');
    const risk = await made('risk', 'Lost order');
    const kpi = await made('kpi', 'Wait', { source: 'manual', unit: 'min' });
    ids = { role, risk, kpi };
    await tool('record_kpi_measurements', { project: base, kpi, measurements: [{ date: '2026-01-01', value: 3 }] });
    const bpmn = (JSON.parse(await tool('get_process_bpmn', { project: base })) as { xml: string }).xml;
    await tool('put_process_bpmn', { project: base, mode: 'add', name: 'Second', bpmn });
    slugs = (JSON.parse(await tool('get_project', { project: base })) as { processes: { slug: string }[] }).processes.map((p) => p.slug);
    await client.close();

    const entries = unzipSync(new Uint8Array(readFileSync(base)));
    for (const [name, bytes] of Object.entries(attachmentsHotelEntries())) {
      if (name.startsWith('catalog/') || (name.startsWith('attachments/') && !name.endsWith('.DS_Store'))) entries[name] = bytes;
    }
    entries['maps/readme.txt'] = strToU8('a map folder note\n');
    entries['vendor/unknown.bin'] = new Uint8Array([0, 1, 2, 3]);
    writeFileSync(base, zipSync(entries));

    writeFileSync(in_('form.pdf'), FORM);
    copyFileSync(`${repo}examples/outline/credit-application.json`, in_('outline.json'));
    writeFileSync(in_('ops.json'), JSON.stringify([{ op: 'rename', id: 'Task_TomarPedido', name: 'Take the order' }]));
    writeFileSync(in_('patch.json'), JSON.stringify([{ op: 'replace', path: '/name', value: 'Patched' }]));
    writeFileSync(in_('roles.csv'), 'id,revision,name\n,,Auditor\n');
    writeFileSync(in_('kpi.csv'), `kpi,date,value\n${kpi},2026-01-02,4\n`);
  }, 120_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  beforeEach(() => {
    target = in_('work.lila');
    copyFileSync(base, target);
  });

  type Row = readonly [name: string, run: () => Promise<unknown>, touched: RegExp];
  const first = (): string => slugs[0]!;
  const second = (): string => slugs[1]!;
  /** `lila-project.json` and the files of the first process. */
  const PROCESS = /^(lila-project\.json|processes\/pedido[^/]*\/.*)$/;
  const SECOND = /^(lila-project\.json|processes\/second\/.*)$/;
  const MANIFEST_AND = (path: string): RegExp => new RegExp(`^(lila-project\\.json|${path})$`);
  const CATALOG = /^(lila-project\.json|catalog\/(role|risk|risk-scale|kpi)\/.*)$/;
  const KPI = /^(lila-project\.json|records\/.*)$/;
  const element = 'Task_TomarPedido';
  const scenario = 'as-is';
  const run = (name: string, args: () => Record<string, unknown>) => () => tool(name, { project: target, ...args() });

  const DOC = (id: string, ...entries: string[]): RegExp =>
    MANIFEST_AND([`catalog/document/${id}\\.json`, ...entries.map((e) => e.replace('.', '\\.'))].join('|'));

  const rows: readonly Row[] = [
    // The MCP tools.
    ['create_catalog_object', run('create_catalog_object', () => ({ type: 'role', name: 'Cook' })), CATALOG],
    ['update_catalog_object', run('update_catalog_object', () => ({ id: 'constructor', baseRevision: 1, name: 'Renamed' })), DOC('constructor')],
    ['assess_risk', run('assess_risk', () => ({ id: ids.risk, baseRevision: 1, inherent: { likelihood: 2, impact: 3 } })), CATALOG],
    // Its entry is shared with another document: nothing under `attachments/` goes.
    ['delete_catalog_object, shared entry', run('delete_catalog_object', () => ({ id: 'constructor' })), DOC('constructor')],
    ['delete_catalog_object, its own entry', run('delete_catalog_object', () => ({ id: TXT })), DOC(TXT, ENTRY.txt)],
    ['adopt_reference', run('adopt_reference', () => ({ type: 'role', ref: 'cashier' })), CATALOG],
    ['import_catalog_sheet', run('import_catalog_sheet', () => ({ sheet: in_('roles.csv'), type: 'role' })), CATALOG],
    ['record_kpi_measurements', run('record_kpi_measurements', () => ({ kpi: ids.kpi, measurements: [{ date: '2026-01-02', value: 4 }] })), KPI],
    ['delete_kpi_measurements', run('delete_kpi_measurements', () => ({ kpi: ids.kpi, measurements: [{ date: '2026-01-01' }] })), KPI],
    ['import_kpi_sheet', run('import_kpi_sheet', () => ({ sheet: in_('kpi.csv') })), KPI],
    ['annotate_element', run('annotate_element', () => ({ process: first(), elementId: element, documentation: 'Ask.' })), PROCESS],
    ['define_attribute', run('define_attribute', () => ({ name: 'SLA', type: 'number', appliesTo: 'task', process: first() })), PROCESS],
    ['put_process_bpmn', async () => {
      const bpmn = (JSON.parse(await tool('get_process_bpmn', { project: target, process: first() })) as { xml: string }).xml;
      await tool('put_process_bpmn', { project: target, process: second(), mode: 'replace', bpmn: bpmn.replace('Restaurante', 'Kitchen') });
    }, SECOND],
    ['rename_process', run('rename_process', () => ({ process: second(), name: 'Third' })), SECOND],
    ['delete_process', run('delete_process', () => ({ process: second() })), SECOND],
    ['rename_scenario', run('rename_scenario', () => ({ process: first(), scenario, name: 'Now' })), PROCESS],
    ['delete_scenario', run('delete_scenario', () => ({ process: first(), scenario: 'to-be-3-cajeros' })), PROCESS],
    ['patch_scenario', run('patch_scenario', () => ({ process: first(), scenario, patch: [{ op: 'replace', path: '/name', value: 'P' }] })), PROCESS],
    ['run_simulation saveRun', async () => tool('run_simulation', { model: target, process: first(), scenario, saveRun: true, replications: 1 }), PROCESS],
    ['import_scenario_sheet', async () => {
      await tool('export_scenario_template', { project: target, process: first(), scenario, saveTo: in_('sheet.xlsx'), overwrite: true });
      await tool('patch_scenario', { project: target, process: first(), scenario, patch: [{ op: 'replace', path: '/name', value: 'P' }] });
      await tool('import_scenario_sheet', { project: target, process: first(), scenario, sheet: in_('sheet.xlsx') });
    }, PROCESS],
    ['create_process', run('create_process', () => ({ outline: JSON.parse(readFileSync(in_('outline.json'), 'utf8')) })), /^(lila-project\.json|processes\/credit-application\/.*)$/],
    ['edit_process', run('edit_process', () => ({ process: first(), operations: JSON.parse(readFileSync(in_('ops.json'), 'utf8')) })), PROCESS],
    // The CLI commands.
    ['catalog create', () => cli('catalog', 'create', target, '--type', 'role', '--name', 'Cook'), CATALOG],
    ['catalog update', () => cli('catalog', 'update', target, TXT, '--base-revision', '1', '--name', 'Hours'), DOC(TXT)],
    ['catalog assess', () => cli('catalog', 'assess', target, ids.risk, '--base-revision', '1', '--inherent', '2,3'), CATALOG],
    ['catalog delete', () => cli('catalog', 'delete', target, 'document-png'), DOC('document-png', ENTRY.png)],
    ['catalog adopt', () => cli('catalog', 'adopt', target, 'cashier', '--type', 'role'), CATALOG],
    ['catalog import', () => cli('catalog', 'import', target, in_('roles.csv'), '--type', 'role'), CATALOG],
    ['catalog attach, over a file', () => cli('catalog', 'attach', target, 'document-png', '--file', in_('form.pdf'), '--base-revision', '1'), DOC('document-png', ENTRY.png, NEW)],
    ['catalog attach, to constructor', () => cli('catalog', 'attach', target, 'constructor', '--file', in_('form.pdf'), '--base-revision', '1'), DOC('constructor', NEW)],
    ['catalog detach', () => cli('catalog', 'detach', target, TXT, '--base-revision', '1'), DOC(TXT, ENTRY.txt)],
    ['catalog attachments --prune', () => cli('catalog', 'attachments', target, '--prune'), MANIFEST_AND(ENTRY.orphan.replace('.', '\\.'))],
    ['process annotate', () => cli('process', 'annotate', target, element, '--process', first(), '--documentation', 'Ask.'), PROCESS],
    ['process attribute define', () => cli('process', 'attribute', 'define', target, '--name', 'SLA', '--type', 'number', '--applies-to', 'task', '--process', first()), PROCESS],
    ['process edit', () => cli('process', 'edit', '-p', target, '--process', first(), '--ops', in_('ops.json')), PROCESS],
    ['process create', () => cli('process', 'create', '-p', target, '--outline', in_('outline.json')), /^(lila-project\.json|processes\/credit-application\/.*)$/],
    ['process import', async () => {
      await cli('process', 'export-bpmn', '-p', target, '--process', first(), '--out', in_('model.bpmn'), '--force');
      await cli('process', 'import', '-p', target, '--process', second(), '--replace', '--bpmn', in_('model.bpmn'));
    }, SECOND],
    ['process rename', () => cli('process', 'rename', target, second(), '--name', 'Third'), SECOND],
    ['process delete', () => cli('process', 'delete', target, second()), SECOND],
    ['scenario patch', () => cli('scenario', 'patch', target, scenario, '--process', first(), '--patch', in_('patch.json')), PROCESS],
    ['scenario rename', () => cli('scenario', 'rename', target, scenario, '--process', first(), '--name', 'Now'), PROCESS],
    ['scenario delete', () => cli('scenario', 'delete', target, 'to-be-3-cajeros', '--process', first()), PROCESS],
    ['scenario import', async () => {
      await cli('scenario', 'template', target, scenario, '--process', first(), '--out', in_('sheet.xlsx'), '--force');
      await cli('scenario', 'patch', target, scenario, '--process', first(), '--patch', in_('patch.json'));
      await cli('scenario', 'import', target, scenario, in_('sheet.xlsx'), '--process', first());
    }, PROCESS],
    ['run --save', () => cli('run', target, scenario, '--process', first(), '--save', '--replications', '1'), PROCESS],
    ['kpi measure', () => cli('kpi', 'measure', target, ids.kpi, '--date', '2026-01-02', '--value', '4'), KPI],
    ['kpi unmeasure', () => cli('kpi', 'unmeasure', target, ids.kpi, '--date', '2026-01-01'), KPI],
    ['kpi import', () => cli('kpi', 'import', target, in_('kpi.csv')), KPI],
  ];

  test.each(rows)('%s leaves every entry it does not touch', async (_name, write, touched) => {
    const before = entriesOf(target);
    await write();
    const after = entriesOf(target);
    expect(after).not.toEqual(before);
    const untouched = (entries: Map<string, string>): [string, string][] => [...entries].filter(([name]) => !touched.test(name)).sort();
    expect(untouched(after)).toEqual(untouched(before));
    // Whatever a row may touch, these two documents' shared entry and the foreign names stay.
    for (const name of [ENTRY.pdf, 'attachments/notes.txt', 'maps/readme.txt', 'vendor/unknown.bin']) expect(after.get(name), name).toBe(before.get(name));
  }, 60_000);

  test('the tools refuse `attachment`, null too; no tool takes a path to attach or returns bytes', async () => {
    const before = entriesOf(target);
    for (const attachment of [null, {}, 'x']) {
      for (const [name, args] of [
        ['update_catalog_object', { id: TXT, baseRevision: 1, attachment }],
        ['create_catalog_object', { type: 'document', name: 'N', attachment }],
      ] as const) {
        const refused = await call(name, { project: target, ...args });
        expect(refused.isError).toBe(true);
        expect(refused.text).toContain('"attachment" is set with attach and removed with detach; leave it out.');
      }
    }
    expect(entriesOf(target)).toEqual(before);
    expect((await client.listTools()).tools.map((t) => t.name).filter((n) => /attach|extract|bytes/.test(n))).toEqual([]);
  });

  test('get_project, get_catalog_object and the delete report', async () => {
    const summary = (JSON.parse(await tool('get_project', { project: target })) as { attachments: unknown }).attachments;
    expect(summary).toEqual({ count: 7, bytes: expect.any(Number), missing: 1, unreferenced: 1 });
    expect(JSON.parse(await tool('get_catalog_object', { project: target, id: 'constructor' }))).toMatchObject({ attachmentState: 'present' });
    expect(JSON.parse(await tool('get_catalog_object', { project: target, id: ids.role }))).not.toHaveProperty('attachmentState');
    const before = entriesOf(target);
    const dry = JSON.parse(await tool('delete_catalog_object', { project: target, id: TXT, dryRun: true })) as { attachmentsRemoved: string[] };
    expect(dry.attachmentsRemoved).toEqual([ENTRY.txt]);
    expect(entriesOf(target)).toEqual(before);
    expect(JSON.parse(await tool('delete_catalog_object', { project: target, id: TXT }))).toMatchObject({ attachmentsRemoved: [ENTRY.txt] });
    expect(entriesOf(target).has(ENTRY.txt)).toBe(false);
    // Nothing about attachments for an object without a file.
    expect(JSON.parse(await tool('delete_catalog_object', { project: target, id: ids.role }))).not.toHaveProperty('attachmentsRemoved');
  });
});
