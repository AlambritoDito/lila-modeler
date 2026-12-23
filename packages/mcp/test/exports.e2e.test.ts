/**
 * The export tools (#538) through the real `lila mcp` over stdio, as an agent would call them:
 * the diagram, the document (Word and HTML) and the results (xlsx and csv) of a `.lila` with a
 * stored run, written with no app running. Requires `dist/` (built before the tests).
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { asFolder, pedidoWithRuns } from '../../engine/test/project-fs/export-fixture.js';
import { leakyHotelRepository as cardsHotel } from '../../engine/test/project/fixtures/insights-leaky.js';
import { leakyHotelRepository as manualHotel } from '../../engine/test/project/fixtures/manual-hotel.js';
import { annotateElement } from '../../engine/src/bpmn/index.js';
import { BEN_CARTER, REGISTRATION_CARD } from '../../engine/test/project/fixtures/insights-hotel.js';
import { RECEPTIONIST } from '../../engine/test/project/fixtures/hotel.js';
import { OVERBOOKING } from '../../engine/test/project/fixtures/risk-hotel.js';
import { encodeLila, processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../engine/src/project/index.js';
import { readWorkbook } from '../../engine/src/xlsx-read.js';
import { ARCHIVED, BILLING_2026, RELEASED, versionsHotelLila } from '../../engine/test/project/fixtures/versions-hotel.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const lilaBin = join(repo, 'packages/engine/bin/lila.js');

let client: Client;
let temp: string;
let project: string;

async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
  return { isError: result.isError === true, text };
}

beforeAll(async () => {
  // The real path: the server resolves `saveTo` against its cwd, which the OS reports resolved.
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'lila-mcp-export-')));
  project = join(temp, 'pedido.lila');
  await pedidoWithRuns(project, ['as-is.scenario.json']);
  client = new Client({ name: 'lila-export-e2e', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: temp }));
}, 120_000);

afterAll(async () => {
  await client.close();
  rmSync(temp, { recursive: true, force: true });
});

test('export_diagram returns the SVG, or writes it, and never overwrites without `overwrite`', async () => {
  const inline = await call('export_diagram', { project: 'pedido.lila' });
  expect(inline.isError).toBe(false);
  const { svg, process } = JSON.parse(inline.text) as { svg: string; process: string };
  expect(process).toBe('pedido');
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);

  const saved = await call('export_diagram', { project: 'pedido.lila', saveTo: 'out/d.svg' });
  expect(JSON.parse(saved.text).file).toBe(`${temp}/out/d.svg`.replaceAll('\\', '/'));
  expect(readFileSync(join(temp, 'out/d.svg'), 'utf8')).toBe(svg);

  const again = await call('export_diagram', { project: 'pedido.lila', saveTo: 'out/d.svg' });
  expect(again.isError).toBe(true);
  expect(again.text).toMatch(/^export_diagram: .*already exists; nothing was written/);
  expect((await call('export_diagram', { project: 'pedido.lila', saveTo: 'out/d.svg', overwrite: true })).isError).toBe(false);

  expect((await call('export_diagram', {})).text).toBe('export_diagram: pass `project` or `path`.');
}, 120_000);

test('export_diagram with an overlay (#669): the run it used, the token colours; clear errors', async () => {
  const plain = JSON.parse((await call('export_diagram', { project: 'pedido.lila' })).text) as { run?: unknown; svg: string };
  expect(plain.run).toBeUndefined();
  for (const overlay of ['bottlenecks', 'heatmap'] as const) {
    const answer = await call('export_diagram', { project: 'pedido.lila', overlay });
    expect(answer.isError, overlay).toBe(false);
    const { run, svg } = JSON.parse(answer.text) as { run: unknown; svg: string };
    expect(run).toEqual({ id: 'run-1', scenario: 'as-is.scenario.json', current: true });
    expect(svg).not.toBe(plain.svg);
    expect(svg).toMatch(/fill="#(E8B84B|E07A22|C42152)" stroke="#\1"/);
    expect(JSON.parse((await call('export_diagram', { project: 'pedido.lila', overlay })).text).svg).toBe(svg);
  }
  const saved = await call('export_diagram', { project: 'pedido.lila', overlay: 'heatmap', run: 'run-1', saveTo: 'heat.svg' });
  expect(JSON.parse(saved.text)).toEqual({ process: 'pedido', run: { id: 'run-1', scenario: 'as-is.scenario.json', current: true }, file: `${temp}/heat.svg`.replaceAll('\\', '/') });
  expect(readFileSync(join(temp, 'heat.svg'), 'utf8')).toContain('>BOTTLENECK Wait ');

  writeFileSync(join(temp, 'm.bpmn'), 'x');
  const bpmn = await call('export_diagram', { path: 'm.bpmn', overlay: 'heatmap', locale: 'es' });
  expect(bpmn.isError).toBe(true);
  expect(bpmn.text).toMatch(/^export_diagram: .*m\.bpmn no es un proyecto \.lila ni una carpeta de proyecto: una capa colorea/);
  const runOnly = await call('export_diagram', { project: 'pedido.lila', run: 'run-1' });
  expect(runOnly.text).toMatch(/^export_diagram: a run .* only applies to the diagram with an overlay/);
  expect((await call('export_diagram', { project: 'pedido.lila', overlay: 'utilization' })).isError).toBe(true);
}, 120_000);

test('export_document: HTML with the SVG and the run; Word that unzips, with notes', async () => {
  const html = await call('export_document', { project: 'pedido.lila', format: 'html', saveTo: 'doc.html' });
  expect(html.isError).toBe(false);
  const answer = JSON.parse(html.text);
  expect(answer.run).toEqual({ id: 'run-1', scenario: 'as-is.scenario.json', current: true });
  expect(answer.notes).toEqual(['The cycle time histogram is left out: a stored run keeps no per-case times.']);
  const page = readFileSync(join(temp, 'doc.html'), 'utf8');
  expect(page).toContain('<img src="data:image/svg+xml;base64,');
  // #636: the diagram and the run's three charts (no histogram), each with its alt text.
  const alts = [...page.matchAll(/<img src="data:image\/svg\+xml;base64,[^"]+" alt="([^".]*)/g)].map((m) => m[1]);
  expect(alts).toEqual(['Process diagram', 'Utilization by resource (%)', 'Cycle and wait time percentiles (min)', 'Instances started by task']);
  expect(page).toContain('<h2>Results</h2>');

  const docx = await call('export_document', { project: 'pedido.lila', format: 'docx', saveTo: 'doc.docx', locale: 'es' });
  expect(docx.isError).toBe(false);
  expect(JSON.parse(docx.text).notes[0]).toMatch(/^El documento Word va sin diagrama/);
  expect(JSON.parse(docx.text).notes[1]).toMatch(/^El documento Word va sin gráficas/);
  const parts = unzipSync(readFileSync(join(temp, 'doc.docx')));
  expect(strFromU8(parts['word/document.xml']!)).toContain('Resultados');
}, 120_000);

test('export_results: an xlsx readWorkbook opens, CSV files, and a clear error without a run', async () => {
  const xlsx = await call('export_results', { project: 'pedido.lila', format: 'xlsx', saveTo: 'r.xlsx' });
  expect(xlsx.isError).toBe(false);
  expect(readWorkbook(readFileSync(join(temp, 'r.xlsx'))).map((s) => s.name)).toContain('Elements');

  const csv = await call('export_results', { project: 'pedido.lila', format: 'csv', saveTo: 'csv' });
  expect(JSON.parse(csv.text).files).toHaveLength(4);
  expect(readdirSync(join(temp, 'csv')).sort()).toEqual(['elements.csv', 'flows.csv', 'process.csv', 'resources.csv']);
  // #666: the fixture stores the scenario as written (30 replications) though one ran, so the run
  // cannot be reproduced: no percentiles, and the answer says why.
  expect(JSON.parse(csv.text).percentiles).toEqual({
    included: false,
    note: expect.stringMatching(/^The per-element wait percentiles are left out: the run's stored inputs do not reproduce its stored results/) as unknown as string,
  });

  const empty = join(temp, 'empty.lila');
  await pedidoWithRuns(empty, []);
  const none = await call('export_results', { project: 'empty.lila', format: 'xlsx', saveTo: 'none.xlsx' });
  expect(none.isError).toBe(true);
  expect(none.text).toMatch(/^export_results: process "pedido" of .*empty.lila has no stored run/);
  writeFileSync(join(temp, 'm.bpmn'), '<x/>');
  expect((await call('export_document', { project: 'm.bpmn', format: 'html', saveTo: 'x.html' })).text).toMatch(/is not a .lila project/);
}, 120_000);

test('run_simulation with saveRun stores the run; export_document then has the results', async () => {
  const fresh = join(temp, 'fresh.lila');
  await pedidoWithRuns(fresh, []);
  const noRun = await call('export_document', { project: 'fresh.lila', format: 'html', saveTo: 'before.html' });
  expect(JSON.parse(noRun.text).run).toBeNull();

  const result = await client.callTool({
    name: 'run_simulation',
    arguments: { model: 'fresh.lila', scenario: 'as-is', seed: 42, replications: 1, saveRun: true },
  });
  expect(result.isError ?? false).toBe(false);
  const blocks = result.content as { type: string; text: string }[];
  const { savedRun } = JSON.parse(blocks[1]!.text) as { savedRun: { id: string; process: string; scenario: string } };
  expect(savedRun).toMatchObject({ process: 'pedido', scenario: 'as-is.scenario.json' });

  // #665: with `logTo`, the second block says where the log and the run went.
  await pedidoWithRuns(join(temp, 'logged.lila'), []);
  const logged = await client.callTool({
    name: 'run_simulation',
    arguments: { model: 'logged.lila', scenario: 'as-is', seed: 42, replications: 1, saveRun: true, logTo: 'logged.csv' },
  });
  expect(logged.isError ?? false).toBe(false);
  const written = JSON.parse((logged.content as { text: string }[])[1]!.text) as { log: string; savedRun: { process: string } };
  expect(Object.keys(written)).toEqual(['log', 'savedRun']);
  expect(written.log).toBe(join(temp, 'logged.csv').replaceAll('\\', '/'));
  expect(written.savedRun).toMatchObject({ process: 'pedido', scenario: 'as-is.scenario.json' });
  expect(readFileSync(join(temp, 'logged.csv'), 'utf8').length).toBeGreaterThan(100);

  const after = await call('export_document', { project: 'fresh.lila', format: 'html', saveTo: 'after.html' });
  expect(JSON.parse(after.text).run).toEqual({ id: savedRun.id, scenario: 'as-is.scenario.json', current: true });
  expect(readFileSync(join(temp, 'after.html'), 'utf8')).toContain('<h2>Results</h2>');

  // #666: a run saved by `run_simulation` reproduces, so its results carry the wait percentiles.
  const xlsx = await call('export_results', { project: 'fresh.lila', format: 'xlsx', saveTo: 'fresh.xlsx' });
  expect(JSON.parse(xlsx.text).percentiles).toEqual({ included: true });
  const percentiles = readWorkbook(readFileSync(join(temp, 'fresh.xlsx'))).at(-1)!;
  expect(percentiles.name).toBe('Percentiles');
  expect(percentiles.rows[0]).toEqual(['Id', 'Name', 'n', 'p50', 'p90', 'p95']);
  expect(percentiles.rows.length).toBeGreaterThan(1);
  const csv = await call('export_results', { project: 'fresh.lila', format: 'csv', saveTo: 'fresh-csv' });
  expect(JSON.parse(csv.text).percentiles).toEqual({ included: true });
  expect(readdirSync(join(temp, 'fresh-csv')).sort()).toEqual(['elements.csv', 'flows.csv', 'percentiles.csv', 'process.csv', 'resources.csv']);

  // Without a .lila, or with an inline scenario, there is nowhere to store it.
  const bpmn = await call('run_simulation', { model: join(repo, 'examples/pedido/model.bpmn'), scenario: join(repo, 'examples/pedido/as-is.scenario.json'), saveRun: true });
  expect(bpmn.text).toMatch(/^run_simulation: saving the run .* needs a .lila model/);
}, 120_000);

test('an export never writes over the project, even with overwrite', async () => {
  const before = readFileSync(project);
  for (const [name, args] of [
    ['export_document', { project: 'pedido.lila', format: 'html', saveTo: 'pedido.lila', overwrite: true }],
    ['export_diagram', { project: 'pedido.lila', saveTo: 'pedido.lila', overwrite: true }],
    ['export_results', { project: 'pedido.lila', format: 'xlsx', saveTo: 'pedido.lila', overwrite: true }],
    ['export_document', { project: 'pedido.lila', format: 'html', saveTo: 'pedido.lila' }],
  ] as const) {
    const answer = await call(name, args);
    expect(answer.isError, name).toBe(true);
    expect(answer.text).toMatch(new RegExp(`^${name}: .*pedido.lila is the file being exported; nothing was written`));
  }
  expect(readFileSync(project).equals(before)).toBe(true);
  expect((await call('export_diagram', { project: 'pedido.lila' })).isError).toBe(false);
}, 120_000);

test('export_document and export_results take a project folder (#745)', async () => {
  asFolder(project, join(temp, 'folder'));
  const html = async (from: string, saveTo: string): Promise<string> => {
    const answer = await call('export_document', { project: from, format: 'html', saveTo });
    expect(answer.isError, answer.text).toBe(false);
    return readFileSync(join(temp, saveTo), 'utf8');
  };
  expect(await html('folder', 'out/folder.html')).toBe(await html('pedido.lila', 'out/lila.html'));
  const results = await call('export_results', { project: 'folder/lila-project.json', format: 'xlsx', saveTo: 'out/folder.xlsx' });
  expect(results.isError, results.text).toBe(false);
  const over = await call('export_document', { project: 'folder', format: 'html', saveTo: 'folder/model.bpmn', overwrite: true });
  expect(over.text).toMatch(/^export_document: .*is a file of the project being exported/);
}, 120_000);

/** Every byte a person could be read in: the parts of a zip, and the drawings inside an HTML. */
function readable(path: string): string {
  const bytes = readFileSync(join(temp, path));
  if (!path.endsWith('.html')) return Object.values(unzipSync(bytes)).map((entry) => strFromU8(entry)).join('\n');
  const page = bytes.toString('utf8');
  const drawings = [...page.matchAll(/data:image\/svg\+xml;base64,([^"]+)/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'));
  return [page, ...drawings].join('\n');
}

test('export_manual and export_risk_report (#988): Word says it has no diagrams; never over the .lila', async () => {
  writeFileSync(join(temp, 'hotel.lila'), await encodeLila(await manualHotel()));
  const source = readFileSync(join(temp, 'hotel.lila'));
  const word = await call('export_manual', { project: 'hotel.lila', format: 'docx', saveTo: 'm.docx', processes: ['billing', 'check-in'] });
  expect(word.isError, word.text).toBe(false);
  expect(JSON.parse(word.text).notes[0]).toBe('This Word manual has no diagrams. The HTML manual and the app include them.');
  const risk = await call('export_risk_report', { project: 'hotel.lila', format: 'html', saveTo: 'r.html', persons: true });
  expect(JSON.parse(risk.text)).toEqual({ file: `${temp}/r.html`.replaceAll('\\', '/'), format: 'html', project: `${temp}/hotel.lila`.replaceAll('\\', '/'), notes: [] });
  expect(readable('r.html')).toContain('Ben Carter');
  expect((await call('export_manual', { project: 'hotel.lila', format: 'html', saveTo: 'p.html', persons: true })).isError).toBe(false);
  expect(readable('p.html')).toContain('Dana Kowal');

  expect((await call('export_manual', { project: 'hotel.lila', format: 'docx', saveTo: 'm.docx' })).text).toMatch(/^export_manual: .*already exists/);
  expect((await call('export_manual', { project: 'hotel.lila', format: 'html', saveTo: 'n.html', processes: ['nope'] })).text).toContain('"nope"');
  for (const tool of ['export_manual', 'export_risk_report']) {
    const over = await call(tool, { project: 'hotel.lila', format: 'html', saveTo: 'hotel.lila', overwrite: true });
    expect(over.text).toContain('is the file being exported');
  }
  expect(readFileSync(join(temp, 'hotel.lila')).equals(source)).toBe(true);
}, 120_000);

/** A person's id as the whole value of every field a report prints as stored. */
async function typedFields(): Promise<ProjectDocument> {
  const person = 'person-ben-carter';
  const base = await manualHotel();
  const catalog = base.catalog!.map((o): CatalogObject => {
    if (o.id === BEN_CARTER) return { ...o, id: person };
    if (o.type === 'control') return { ...o, kind: person, method: person, frequency: person };
    if (o.id === REGISTRATION_CARD) return { ...o, attachment: { ...(o['attachment'] as object), mediaType: person } };
    if (o.type === 'risk') return { ...o, assessedOn: person };
    if (o.type === 'risk-scale') {
      const levels = (value: unknown): string[] => (value as string[]).map(() => person);
      return { ...o, likelihoodLevels: levels(o['likelihoodLevels']), impactLevels: levels(o['impactLevels']), bands: (o['bands'] as object[]).map((b) => ({ ...b, name: person })) };
    }
    return o;
  });
  catalog.push({ type: 'kpi', id: 'kpi-sweep', name: 'Waiting', revision: 1, unit: person });
  const processes = await Promise.all(processesOf(base).map(async (p) => (p.slug !== 'check-in' ? p : {
    ...p,
    model: { ...p.model, xml: await annotateElement(p.model.xml, 'Task_Verify', {
      refs: { kpiRef: ['kpi-sweep'], riskRef: [OVERBOOKING] },
      attributeDefinitions: [{ id: 'attr-contact', name: 'Contact', type: 'text', appliesTo: 'task' }],
      attributes: [{ ref: 'attr-contact', value: person }],
    }) },
  })));
  return withProcesses({ ...base, catalog }, processes, { repository: true });
}

test('a cancelled export_manual writes nothing (#988)', async () => {
  writeFileSync(join(temp, 'cancel.lila'), await encodeLila(await manualHotel()));
  const controller = new AbortController();
  const done = client.callTool({ name: 'export_manual', arguments: { project: 'cancel.lila', format: 'html', saveTo: 'cancelled.html' } }, { signal: controller.signal });
  controller.abort();
  await expect(done).rejects.toThrow();
  // A later export has finished, so the cancelled one has had its time.
  expect((await call('export_manual', { project: 'cancel.lila', format: 'html', saveTo: 'after-cancel.html' })).isError).toBe(false);
  expect(existsSync(join(temp, 'cancelled.html'))).toBe(false);
}, 120_000);

test('the person sweep (#914 scope 3): reports and cards, CLI and MCP, name no person', async () => {
  const run = promisify(execFile);
  const lila = async (...argv: string[]): Promise<string> => {
    const done = await run(process.execPath, [lilaBin, ...argv], { cwd: temp, maxBuffer: 1 << 26 });
    return done.stdout + done.stderr;
  };
  const answer = async (tool: string, args: Record<string, unknown>): Promise<string> => {
    const done = await call(tool, args);
    expect(done.isError, done.text).toBe(false);
    return done.text;
  };
  // Ben Carter under his own id and under a readable one, and the hotel whose models have diagrams.
  const fixtures = [await cardsHotel(), await cardsHotel('person-ben-carter'), await manualHotel(), await typedFields()];
  const leak = /person-h|person-ben-carter|Ben Carter|Dana Kowal|ana-rivera/;

  for (const [at, document] of fixtures.entries()) {
    const file = `sweep-${at}.lila`;
    writeFileSync(join(temp, file), await encodeLila(document));
    for (const [kind, tool] of [['manual', 'export_manual'], ['risk-report', 'export_risk_report']] as const) {
      for (const format of ['docx', 'html']) {
        const byCli = `cli-${at}-${kind}.${format}`;
        const byMcp = `mcp-${at}-${kind}.${format}`;
        expect(await lila('export', kind, file, '--out', byCli), byCli).not.toMatch(leak);
        expect(await answer(tool, { project: file, format, saveTo: byMcp }), byMcp).not.toMatch(leak);
        for (const path of [byCli, byMcp]) expect(readable(path), path).not.toMatch(leak);
      }
    }
    // The cards of the last one still print some of these values (#1082); only the reports are swept.
    if (at === 3) continue;
    const cards = [
      ['process', 'get_process_card', processesOf(document).map((p) => ({ process: p.slug }))],
      ['object', 'get_object_card', [{ id: OVERBOOKING }, { id: RECEPTIONIST }]],
      ['summary', 'get_repository_summary', [{}]],
    ] as const;
    for (const [sub, tool, requests] of cards) {
      for (const request of requests) {
        const flags = Object.entries(request).flatMap(([name, value]) => [`--${name}`, value]);
        const book = `card-${at}.xlsx`;
        const command = ['insights', sub, file, ...flags];
        expect(await lila(...command), command.join(' ')).not.toMatch(leak);
        expect(await lila(...command, '--json'), command.join(' ')).not.toMatch(leak);
        expect(await lila(...command, '--xlsx', book, '--force'), command.join(' ')).not.toMatch(leak);
        expect(readable(book), command.join(' ')).not.toMatch(leak);
        expect(await answer(tool, { project: file, ...request }), tool).not.toMatch(leak);
      }
    }
  }
}, 300_000);

test('export_document and export_diagram of a saved version (#1230); the refusals', async () => {
  writeFileSync(join(temp, 'versions.lila'), await versionsHotelLila());
  const of = { project: 'versions.lila', version: RELEASED };
  const done = await call('export_document', { ...of, format: 'html', saveTo: 'v.html' });
  expect(JSON.parse(done.text)).toMatchObject({ process: 'check-in', run: null });
  expect(readFileSync(join(temp, 'v.html'), 'utf8')).toContain('Saved version &quot;1.0&quot;. State: Released.');
  expect(JSON.parse((await call('export_diagram', of)).text)).toMatchObject({ process: 'check-in', svg: expect.stringContaining('Bill the stay') });

  const other = await call('export_document', { ...of, version: BILLING_2026, process: 'check-in', format: 'html', saveTo: 'no.html' });
  expect(other).toEqual({
    isError: true,
    text: `export_document: process "check-in" of ${temp.replaceAll('\\', '/')}/versions.lila has no version "${BILLING_2026}"; its versions are: ${ARCHIVED}, ${RELEASED}.`,
  });
  const { tools } = await client.listTools();
  // Every argument of the three tools beside `version`: its value, and what it says when refused.
  const run = 'a saved version holds no run';
  const taken = null;
  const tables: Record<string, Record<string, [value: unknown, refusal: string | null]>> = {
    export_document: {
      project: ['versions.lila', taken], version: [RELEASED, taken], process: ['check-in', taken], format: ['html', taken],
      saveTo: ['t.html', taken], overwrite: [true, taken], locale: ['es', taken], run: ['latest', run], scenario: ['as-is', run],
    },
    export_diagram: {
      project: ['versions.lila', taken], path: ['versions.lila', 'not both'], version: [RELEASED, taken], process: ['check-in', taken],
      saveTo: ['t.svg', taken], overwrite: [true, taken], locale: ['es', taken], run: ['latest', run], scenario: ['as-is', run],
      overlay: ['heatmap', run],
    },
    get_process_bpmn: { project: ['versions.lila', taken], version: [RELEASED, taken], process: ['check-in', taken], locale: ['es', taken] },
  };
  for (const [name, table] of Object.entries(tables)) {
    const { properties } = tools.find((t) => t.name === name)!.inputSchema;
    // A new argument has to say here what it does beside `version`.
    expect(Object.keys(properties!).sort()).toEqual(Object.keys(table).sort());
    expect(properties).toHaveProperty('version.description');
    const base = name === 'export_document' ? { ...of, format: 'html', saveTo: 'base.html', overwrite: true } : of;
    for (const [argument, [value, refusal]] of Object.entries(table)) {
      const answer = await call(name, { ...base, [argument]: value });
      expect(answer.isError, `${name} ${argument}: ${answer.text}`).toBe(refusal !== null);
      if (refusal !== null) expect(answer.text).toContain(refusal);
    }
    expect((await call(name, { ...base, version: '' })).text).toBe(`${name}: missing --version <id>.`);
  }
  expect(existsSync(join(temp, 'no.html'))).toBe(false);
}, 120_000);
