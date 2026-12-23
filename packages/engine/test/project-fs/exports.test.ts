/**
 * `lila export diagram|doc|results` (#538) over a `.lila` with stored runs: the engine's own
 * renderer, process document and result writers, no overwrite without --force, and clear errors
 * when there is no run to export.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { parseBpmn, renderSvg } from '../../src/bpmn/index.js';
import { autoLayout } from '../../src/bpmn/layout.js';
import { main } from '../../src/cli.js';
import { elementsCsv, flowsCsv, processCsv, resourcesCsv } from '../../src/csv.js';
import { RESOURCE_WAIT, elementPercentiles, elementSamples, type EventLogRow } from '../../src/index.js';
import { decodeLila, encodeLila, processesOf, withProcesses } from '../../src/project/index.js';
import { bottleneckCut, heatMap, WAIT_LEVEL_COLOURS } from '../../src/bottleneck-levels.js';
import type { RunResult } from '../../src/core/result.js';
import { exportDiagram, exportDocument, exportResults } from '../../src/project-fs/index.js';
import { chartsSvg } from '../../src/charts.js';
import { parseScenario, type ResolvedScenario } from '../../src/scenario.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { resourceNamesOf, scenarioWorkbook } from '../../src/xlsx-report.js';
import { EXAMPLE_LILA, asFolder, pedidoWithRuns } from './export-fixture.js';
import { ARCHIVED, BILLING_2026, GONE, RELEASED, cardEntry, frozenEntry, versionsHotel, versionsHotelLila } from '../project/fixtures/versions-hotel.js';
import { BILLING_CLERK, LEGACY_ROLE, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from '../project/fixtures/hotel.js';

let dir: string;
let out: string[];
let err: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lila-export-'));
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void err.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const XML = decodeLila(readFileSync(EXAMPLE_LILA)).model.xml;

describe('lila export diagram', () => {
  test('prints the SVG of the .lila on stdout, or writes it with --out, never over an existing file', async () => {
    const svg = await renderSvg(XML);
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    expect(await main(['export', 'diagram', EXAMPLE_LILA])).toBe(0);
    expect(write.mock.calls.map((c) => String(c[0])).join('')).toBe(`${svg}\n`);
    write.mockRestore();

    const target = join(dir, 'd.svg');
    expect(await main(['export', 'diagram', EXAMPLE_LILA, '--out', target])).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe(svg);
    writeFileSync(target, 'mine');
    expect(await main(['export', 'diagram', EXAMPLE_LILA, '--out', target])).toBe(1);
    expect(err.join('\n')).toMatch(/already exists; nothing was written. Pass --force/);
    expect(readFileSync(target, 'utf8')).toBe('mine');
    expect(await main(['export', 'diagram', EXAMPLE_LILA, '--out', target, '--force'])).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe(svg);
    // No temporary file is left next to it.
    expect(existsSync(`${target}.tmp-${process.pid}-0`)).toBe(false);
  });

  test('a .bpmn works too; --process only with a .lila', async () => {
    const bpmn = join(dir, 'm.bpmn');
    writeFileSync(bpmn, XML);
    expect(await main(['export', 'diagram', bpmn, '--out', join(dir, 'm.svg')])).toBe(0);
    expect(readFileSync(join(dir, 'm.svg'), 'utf8')).toBe(await renderSvg(XML));
    expect(await main(['export', 'diagram', bpmn, '--process', 'x'])).toBe(1);
  });
});

/** `id → fill` of every element the overlay tinted (its first child takes a level colour). */
function tinted(svg: string): Record<string, string> {
  const colours = new Set(Object.values(WAIT_LEVEL_COLOURS));
  const out: Record<string, string> = {};
  for (const m of svg.matchAll(/<g data-element-id="([^"]*)"[^>]*><[a-z]+ [^>]*?fill="([^"]*)" stroke="([^"]*)"/g)) {
    if (colours.has(m[2]!)) {
      expect(m[3]).toBe(m[2]);
      out[m[1]!] = m[2]!;
    }
  }
  return out;
}

describe('lila export diagram --overlay (#669)', () => {
  test('bottlenecks tints exactly the cut, heatmap every measured task, with the token colours; same bytes', async () => {
    const file = join(dir, 'p.lila');
    const [run] = await pedidoWithRuns(file, ['as-is.scenario.json']);
    const result = run!.result as RunResult;
    const { ir } = await parseBpmn(XML);
    const cut = bottleneckCut(result);
    expect(cut.length).toBeGreaterThan(0);

    const bottlenecks = await exportDiagram({ file, overlay: 'bottlenecks' });
    expect(bottlenecks.run).toEqual({ id: 'run-1', scenario: 'as-is.scenario.json', current: true });
    const fileId = (id: string): string => ir.source.originalIds[id] ?? id;
    expect(tinted(bottlenecks.svg)).toEqual(Object.fromEntries(cut.map((e) => [fileId(e.elementId), WAIT_LEVEL_COLOURS[e.level]])));
    // One badge per tinted task: its mean wait and its resource's utilization.
    expect(bottlenecks.svg.match(/<tspan x="4" /g)!.length).toBe(cut.length);
    expect(bottlenecks.svg).toContain(`· ${Math.round(cut[0]!.utilization * 100)}%</tspan>`);

    const heat = await exportDiagram({ file, overlay: 'heatmap' });
    const tasks = Object.keys(ir.nodes).filter((id) => ir.nodes[id]!.type === 'task');
    const map = heatMap(result, tasks);
    const expected = Object.fromEntries(Object.entries(map).map(([id, e]) => [fileId(id), WAIT_LEVEL_COLOURS[e.level]]));
    for (const e of cut) expected[fileId(e.elementId)] = WAIT_LEVEL_COLOURS[e.level];
    expect(tinted(heat.svg)).toEqual(expected);
    expect(Object.keys(expected).length).toBeGreaterThan(cut.length);
    expect(heat.svg).toContain('>BOTTLENECK Wait ');
    expect((await exportDiagram({ file, overlay: 'heatmap', locale: 'es' })).svg).toContain('>CUELLO Espera ');

    // Same input, same bytes; without an overlay, the plain drawing.
    expect((await exportDiagram({ file, overlay: 'bottlenecks' })).svg).toBe(bottlenecks.svg);
    expect((await exportDiagram({ file, overlay: 'heatmap' })).svg).toBe(heat.svg);
    expect((await exportDiagram({ file })).svg).toBe(await renderSvg(XML));

    // The CLI writes the same SVG.
    const target = join(dir, 'b.svg');
    expect(await main(['export', 'diagram', file, '--overlay', 'bottlenecks', '--out', target])).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe(bottlenecks.svg);
  });

  test('an overlay without a run fails clearly (en/es); a run without an overlay, or another overlay, too', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, []);
    await expect(exportDiagram({ file, overlay: 'bottlenecks' })).rejects.toThrow(/^overlay "bottlenecks" needs a stored run: process "pedido" of .* has no stored run/);
    await expect(exportDiagram({ file, overlay: 'heatmap', locale: 'es' })).rejects.toThrow(/^la capa "heatmap" necesita una corrida guardada: .*no tiene corridas guardadas/);
    expect(await main(['export', 'diagram', file, '--overlay', 'heatmap'])).toBe(1);
    expect(err.join('\n')).toMatch(/overlay "heatmap" needs a stored run/);

    const bpmn = join(dir, 'm.bpmn');
    writeFileSync(bpmn, XML);
    await expect(exportDiagram({ file: bpmn, overlay: 'heatmap' })).rejects.toThrow(/m\.bpmn is not a \.lila project or a project folder: an overlay colours the diagram with a stored run, and is drawn only from one of them/);
    await expect(exportDiagram({ file: bpmn, overlay: 'heatmap', locale: 'es' })).rejects.toThrow(/no es un proyecto \.lila ni una carpeta de proyecto: una capa colorea/);

    await pedidoWithRuns(file, ['as-is.scenario.json']);
    await expect(exportDiagram({ file, run: 'run-1' })).rejects.toThrow(/only applies to the diagram with an overlay/);
    await expect(exportDiagram({ file, scenario: 'as-is' })).rejects.toThrow(/only applies to the diagram with an overlay/);
    expect(await main(['export', 'diagram', file, '--overlay', 'utilization'])).toBe(1);
    expect(err.join('\n')).toMatch(/--overlay only accepts: bottlenecks, heatmap; got "utilization"/);
  });

  test('runs are selected as for the document; an older run by id is drawn, marked not current', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json', 'to-be-3-cajeros.scenario.json']);
    await expect(exportDiagram({ file, overlay: 'heatmap' })).rejects.toThrow(/^process "pedido" of .* has current runs of several scenarios/);
    // A selection error is the selection's own message, not "needs a stored run".
    await expect(exportDiagram({ file, overlay: 'heatmap', run: 'run-1', scenario: 'as-is' })).rejects.toThrow(/^a run id already says which scenario/);
    expect((await exportDiagram({ file, overlay: 'heatmap', scenario: 'to-be-3-cajeros' })).run?.id).toBe('run-2');
    expect((await exportDiagram({ file, overlay: 'heatmap', run: 'run-1' })).run?.id).toBe('run-1');
    await expect(exportDiagram({ file, overlay: 'heatmap', run: 'nope' })).rejects.toThrow(/has no run "nope"/);

    await pedidoWithRuns(file, ['as-is.scenario.json'], { stale: true });
    await expect(exportDiagram({ file, overlay: 'bottlenecks' })).rejects.toThrow(/older runs: run-1/);
    const old = await exportDiagram({ file, overlay: 'bottlenecks', run: 'run-1' });
    expect(old.run).toEqual({ id: 'run-1', scenario: 'as-is.scenario.json', current: false });
  });
});

describe('lila export doc', () => {
  test('HTML with the SVG diagram and the results of the current run', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json']);
    const target = join(dir, 'p.html');
    expect(await main(['export', 'doc', file, '--out', target])).toBe(0);
    expect(out).toEqual([`HTML: ${target}`]);
    const html = readFileSync(target, 'utf8');
    const svg = await renderSvg(XML);
    expect(html).toContain(`<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"`);
    expect(html).toContain('<h2>Results</h2>');
    expect(err).toEqual(['The cycle time histogram is left out: a stored run keeps no per-case times.']);
  });

  test('HTML with the charts of the run as SVG, the same as chartsSvg, same bytes twice (#636)', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json']);
    const doc = await exportDocument({ file, format: 'html', date: '2026-10-19' });
    const html = doc.data as string;
    expect(doc.notes).toEqual(['The cycle time histogram is left out: a stored run keeps no per-case times.']);
    // The charts of the stored run, drawn by the engine from the run's own scenario and model.
    const lila = decodeLila(readFileSync(file));
    const run = lila.runs[0]!;
    const { ir } = await parseBpmn(lila.model.xml, { scenarios: [run.inputs.scenario] });
    const scenario = parseScenario(run.inputs.scenario).data as ResolvedScenario;
    const charts = chartsSvg({ ir, scenario, result: run.result as RunResult });
    expect(charts.map((c) => c.alt.split('. ')[0])).toEqual([
      'Utilization by resource (%)',
      'Cycle and wait time percentiles (min)',
      'Instances started by task',
    ]);
    // One SVG image per chart after the diagram, each with its alt text, in that order.
    const images = [...html.matchAll(/<img src="data:image\/svg\+xml;base64,([^"]+)" alt="([^"]*)">/g)];
    expect(images).toHaveLength(1 + charts.length);
    images.slice(1).forEach((image, i) => {
      expect(Buffer.from(image[1]!, 'base64').toString('utf8')).toBe(charts[i]!.svg);
      expect(image[2]).toBe(charts[i]!.alt.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
    });
    // The charts sit at the top of the results.
    expect(html.indexOf('<h2>Results</h2>')).toBeLessThan(html.indexOf(images[1]![0]));
    // Same input, same bytes.
    expect((await exportDocument({ file, format: 'html', date: '2026-10-19' })).data).toBe(html);
    // Spanish titles from the engine catalog.
    const es = (await exportDocument({ file, format: 'html', date: '2026-10-19', locale: 'es' })).data as string;
    expect(es).toContain('alt="Utilización por recurso (%).');
    expect(es).toContain('alt="Instancias iniciadas por tarea.');
  });

  test('Word: a .docx that unzips, with the results and without the diagram, in Spanish', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['to-be-3-cajeros.scenario.json']);
    const target = join(dir, 'p.docx');
    expect(await main(['--lang', 'es', 'export', 'doc', file, '--out', target])).toBe(0);
    const parts = unzipSync(readFileSync(target));
    expect(Object.keys(parts)).not.toContain('word/media/diagram.png');
    const body = strFromU8(parts['word/document.xml']!);
    expect(body).toContain('Resultados');
    expect(body).not.toContain('<w:drawing>');
    expect(err).toEqual([
      'El documento Word va sin diagrama: Word necesita un PNG y el motor no rasteriza. El documento HTML sí lo lleva.',
      'El documento Word va sin gráficas: Word necesita un PNG y el motor no rasteriza. El documento HTML sí las lleva.',
    ]);
    // The SVG-only charts are skipped: no chart parts, no drawings.
    expect(Object.keys(parts).filter((name) => name.startsWith('word/media/'))).toEqual([]);
  });

  test('latest is the last saved run of the scenario; without dates, the last by id (#924)', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json', 'as-is.scenario.json']);
    const latest = async (): Promise<string> => (await exportDiagram({ file, overlay: 'heatmap' })).run!.id;
    expect(await latest()).toBe('run-2');
    const document = decodeLila(readFileSync(file));
    const dates: Record<string, string> = { 'run-1': '2026-12-02T09:30:00.000Z', 'run-2': '2026-12-01T10:00:00.000Z' };
    writeFileSync(file, encodeLila({ ...document, runs: document.runs.map((run) => ({ ...run, savedAt: dates[run.id]! })) }));
    expect(await latest()).toBe('run-1');
  });

  test('without a current run the document goes without results; an older run by id is refused', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json'], { stale: true });
    const doc = await exportDocument({ file, format: 'html', date: '2026-09-30' });
    expect(doc.run).toBeNull();
    expect(doc.notes).toContain('No current run: the document has the model and no results.');
    expect(doc.data).not.toContain('<h2>Results</h2>');
    await expect(exportDocument({ file, format: 'html', run: 'run-1' })).rejects.toThrow(/older model or scenario/);
    // "latest" said explicitly is a request for a run.
    await expect(exportDocument({ file, format: 'html', run: 'latest' })).rejects.toThrow(/no run of its current model and scenario; older runs: run-1 \(as-is.scenario.json\)/);
  });

  test('the format comes from --out or --format; a .bpmn is refused', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, []);
    expect(await main(['export', 'doc', file, '--out', join(dir, 'p.pdf')])).toBe(1);
    expect(err.at(-1)).toMatch(/choose a format with --format: docx, html/);
    expect(await main(['export', 'doc', file, '--out', join(dir, 'p'), '--format', 'html'])).toBe(0);
    expect(await main(['export', 'doc', file])).toBe(1);
    expect(err.at(-1)).toMatch(/needs --out/);
    const bpmn = join(dir, 'm.bpmn');
    writeFileSync(bpmn, XML);
    expect(await main(['export', 'doc', bpmn, '--out', join(dir, 'x.html')])).toBe(1);
    expect(err.at(-1)).toMatch(/is not a .lila project/);
  });
});

describe('lila export doc with a catalog (#733)', () => {
  test('a version 3 repository reads catalog names, in HTML and in Word; a version 2 project keeps its ids', async () => {
    const file = join(dir, 'hotel.lila');
    writeFileSync(file, encodeLila(hotelRepository()));
    const html = join(dir, 'check-in.html');
    expect(await main(['export', 'doc', file, '--process', 'check-in', '--out', html])).toBe(0);
    const page = readFileSync(html, 'utf8');
    expect(page).toContain('<p><strong>Responsibilities (RACI):</strong> R: Receptionist, A: Shift supervisor</p>');
    expect(page).not.toContain(RECEPTIONIST);
    const docx = join(dir, 'billing.docx');
    expect(await main(['--lang', 'es', 'export', 'doc', file, '--process', 'billing', '--out', docx])).toBe(0);
    const body = strFromU8(unzipSync(readFileSync(docx))['word/document.xml']!);
    expect(body).toContain(`>R: Billing clerk, C: ${LEGACY_ROLE} (no está en el catálogo)</w:t>`);
    expect(body).not.toContain(BILLING_CLERK);

    // The same processes as a version 2 project: no catalog, so the ids as written and no mark.
    const { formatVersion: _version, catalog: _catalog, ...rest } = hotelRepository();
    const v2 = join(dir, 'hotel-v2.lila');
    writeFileSync(v2, encodeLila(withProcesses(rest, processesOf(rest).map(({ id: _id, ...process }) => process))));
    const ids = (await exportDocument({ file: v2, process: 'check-in', format: 'html', date: '2026-12-07' })).data as string;
    expect(ids).toContain(`<p><strong>Responsibilities (RACI):</strong> R: ${RECEPTIONIST}, A: ${SHIFT_SUPERVISOR}</p>`);
    const legacy = (await exportDocument({ file: v2, process: 'billing', format: 'html', date: '2026-12-07' })).data as string;
    expect(legacy).toContain(`<p><strong>Responsibilities (RACI):</strong> R: ${BILLING_CLERK}, C: ${LEGACY_ROLE}</p>`);
    expect(legacy).not.toContain('not in catalog');
  });
});

describe('lila export results', () => {
  test('xlsx: the workbook of the run, readable', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json']);
    const target = join(dir, 'r.xlsx');
    expect(await main(['export', 'results', file, '--out', target])).toBe(0);
    const sheets = readWorkbook(readFileSync(target));
    expect(sheets.map((s) => s.name)).toEqual(['Summary', 'Elements', 'Flows', 'Resources', 'Parameters']);
  });

  test('csv: four files in the directory, the same as lila run --csv writes', async () => {
    const file = join(dir, 'p.lila');
    const [run] = await pedidoWithRuns(file, ['as-is.scenario.json']);
    const target = join(dir, 'csv');
    expect(await main(['export', 'results', file, '--out', target, '--format', 'csv'])).toBe(0);
    expect(out.map((line) => line.replace(`${target}/`, ''))).toEqual([
      'CSV: elements.csv', 'CSV: flows.csv', 'CSV: resources.csv', 'CSV: process.csv',
    ]);
    const { ir } = await parseBpmn(XML);
    expect(readFileSync(join(target, 'elements.csv'), 'utf8')).toBe(elementsCsv(ir, run!.result));
    // A second export refuses before writing any file.
    writeFileSync(join(target, 'process.csv'), 'mine');
    expect(await main(['export', 'results', file, '--out', target, '--format', 'csv'])).toBe(1);
    expect(readFileSync(join(target, 'process.csv'), 'utf8')).toBe('mine');
  });

  test('clear errors: no run, several scenarios, unknown id; an older run exports by id', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, []);
    await expect(exportResults({ file, format: 'xlsx' })).rejects.toThrow(/has no stored run. Simulate it with `lila run <file> <scenario> --save`/);
    await expect(exportResults({ file, format: 'xlsx', locale: 'es' })).rejects.toThrow(/no tiene corridas guardadas/);

    await pedidoWithRuns(file, ['as-is.scenario.json', 'to-be-3-cajeros.scenario.json']);
    await expect(exportResults({ file, format: 'xlsx' })).rejects.toThrow(/current runs of several scenarios \(as-is.scenario.json, to-be-3-cajeros.scenario.json\)/);
    expect((await exportResults({ file, format: 'xlsx', scenario: 'to-be-3-cajeros' })).run).toEqual({ id: 'run-2', scenario: 'to-be-3-cajeros.scenario.json', current: true });
    await expect(exportResults({ file, format: 'xlsx', run: 'nope' })).rejects.toThrow(/has no run "nope"; its runs are: run-1 \(as-is.scenario.json\), run-2/);

    await pedidoWithRuns(file, ['as-is.scenario.json'], { stale: true });
    await expect(exportResults({ file, format: 'xlsx' })).rejects.toThrow(/older runs: run-1/);
    expect((await exportResults({ file, format: 'csv', run: 'run-1' })).run.current).toBe(false);
  });
});

describe('the source file is never a destination (QA of #552)', () => {
  test('--out the project itself, with --force, by another spelling or through a symlink, is refused', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json']);
    const before = readFileSync(file);
    const attempts: string[][] = [
      ['export', 'doc', file, '--out', file, '--format', 'html', '--force'],
      ['export', 'diagram', file, '--out', file, '--force'],
      ['export', 'results', file, '--out', file, '--format', 'xlsx', '--force'],
    ];
    const upper = join(dir, 'P.LILA');
    // A case-insensitive disk (macOS, Windows) reaches the same file by another spelling.
    if (existsSync(upper)) attempts.push(['export', 'diagram', file, '--out', upper, '--force']);
    symlinkSync(file, join(dir, 'link.lila'));
    attempts.push(['export', 'doc', file, '--out', join(dir, 'link.lila'), '--format', 'html', '--force']);
    for (const argv of attempts) {
      expect(await main(argv), argv.join(' ')).toBe(1);
      expect(err.at(-1)).toMatch(/is the file being exported; nothing was written. Choose another destination./);
    }
    expect(readFileSync(file).equals(before)).toBe(true);
    // Without --force the message is the same: it never suggests overwriting the project.
    expect(await main(['export', 'doc', file, '--out', file, '--format', 'html'])).toBe(1);
    expect(err.at(-1)).not.toMatch(/--force/);
    // A .bpmn source too.
    const bpmn = join(dir, 'm.bpmn');
    writeFileSync(bpmn, XML);
    expect(await main(['export', 'diagram', bpmn, '--out', bpmn, '--force'])).toBe(1);
    expect(readFileSync(bpmn, 'utf8')).toBe(XML);
  });

  test('an --out ending in a slash names no file', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, []);
    expect(await main(['export', 'doc', file, '--out', `${dir}/docs/`, '--format', 'html'])).toBe(1);
    expect(err.at(-1)).toMatch(/ends with a slash; name the file to write/);
  });
});

describe('run selection', () => {
  test('--run with --scenario is an error; --scenario with only older runs is too, for the document', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json'], { stale: true });
    await expect(exportDocument({ file, format: 'html', run: 'run-1', scenario: 'as-is' })).rejects.toThrow(/pass --run <id> or --scenario/);
    await expect(exportDocument({ file, format: 'html', scenario: 'as-is' })).rejects.toThrow(/no run of its current model and scenario; older runs: run-1/);
    // Nothing named: the document goes without results.
    expect((await exportDocument({ file, format: 'html' })).run).toBeNull();
  });
});

test('lila export with a wrong kind or arity says what it expects', async () => {
  expect(await main(['export', 'pdf', EXAMPLE_LILA])).toBe(1);
  expect(err.at(-1)).toBe('lila export: unknown export "pdf": expected diagram, doc, results, map, manual or risk-report.');
  expect(await main(['export'])).toBe(1);
  expect(err.at(-1)).toMatch(/expected diagram\|doc\|results\|map\|manual\|risk-report and a <model.bpmn\|project.lila>/);
});

/** The rows of a `log.csv` (`lila run --csv`), back as `EventLogRow`s; pedido's ids need no quoting. */
function readLogCsv(text: string): EventLogRow[] {
  const [header, ...lines] = text.trimEnd().split('\r\n');
  const columns = header!.split(',');
  const numeric = (value: string): number | null => (value === '' ? null : Number(value));
  return lines.map((line) => {
    const cells = Object.fromEntries(line.split(',').map((value, index) => [columns[index]!, value]));
    return {
      replication: Number(cells.replication), caseId: cells.caseId!, activityInstanceId: cells.activityInstanceId!,
      elementId: cells.elementId!, resourceId: cells.resourceId || null, allocationIndex: numeric(cells.allocationIndex!),
      resourceQuantity: numeric(cells.resourceQuantity!), status: cells.status as EventLogRow['status'],
      enabledAt: Number(cells.enabledAt), startedAt: numeric(cells.startedAt!), endedAt: numeric(cells.endedAt!),
      observedUntil: Number(cells.observedUntil), resourceWait: Number(cells.resourceWait),
      offHoursWait: Number(cells.offHoursWait), elementCost: Number(cells.elementCost),
      resourceCost: Number(cells.resourceCost), cost: Number(cells.cost),
    };
  });
}

/** `percentiles.csv` as `id → [n, p50, p90, p95]`. */
function readPercentilesCsv(text: string): Map<string, number[]> {
  const [header, ...lines] = text.trimEnd().split('\r\n');
  expect(header).toBe('Id,Name,n,p50,p90,p95');
  return new Map(lines.map((line) => {
    const cells = line.split(',');
    return [cells[0]!, cells.slice(2).map(Number)];
  }));
}

describe('per-element wait percentiles (#666)', () => {
  test('a run saved by lila run --save: p50/p90/p95 equal elementPercentiles over the --csv log of the same inputs', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, []);
    const args = ['run', file, 'as-is', '--seed', '42', '--replications', '2'];
    expect(await main([...args, '--save'])).toBe(0);
    expect(await main([...args, '--csv', join(dir, 'log')])).toBe(0);
    const rows = readLogCsv(readFileSync(join(dir, 'log', 'log.csv'), 'utf8'));
    expect(new Set(rows.map((row) => row.replication))).toEqual(new Set([0, 1]));
    const warmup = decodeLila(readFileSync(file)).runs[0]!.inputs.scenario.run as { warmup: number };
    expect(warmup.warmup).toBeGreaterThan(0);
    const expected = elementPercentiles(rows, [0.5, 0.9, 0.95], { warmup: warmup.warmup, measure: RESOURCE_WAIT });
    const sizes = elementSamples(rows, warmup.warmup, RESOURCE_WAIT);

    const csv = await exportResults({ file, format: 'csv' });
    expect(csv.percentiles).toEqual({ included: true });
    const files = csv.data as Record<string, string>;
    expect(Object.keys(files)).toEqual(['elements.csv', 'flows.csv', 'resources.csv', 'process.csv', 'percentiles.csv']);
    const exported = readPercentilesCsv(files['percentiles.csv']!);
    expect([...exported.keys()].sort()).toEqual([...expected.keys()].sort());
    for (const [id, [n, ...ps]] of exported) {
      expect(ps, id).toEqual(expected.get(id));
      expect(n, id).toBe(sizes.get(id)!.length);
    }
    // n is the instances measured, over both replications.
    const { ir } = await parseBpmn(XML);
    const tasks = Object.keys(ir.nodes).filter((id) => ir.nodes[id]!.type === 'task');
    expect(tasks.length).toBeGreaterThan(0);
    for (const task of tasks) expect(exported.get(task)?.[0], task).toBeGreaterThan(0);

    const xlsx = await exportResults({ file, format: 'xlsx' });
    expect(xlsx.percentiles).toEqual({ included: true });
    const sheets = readWorkbook(xlsx.data as Uint8Array);
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Summary', 'Elements', 'Flows', 'Resources', 'Parameters', 'Percentiles']);
    const sheet = sheets.at(-1)!;
    expect(sheet.rows[0]).toEqual(['Id', 'Name', 'n', 'p50', 'p90', 'p95']);
    for (const [id, , n, ...ps] of sheet.rows.slice(1)) {
      expect([n, ...ps], String(id)).toEqual(exported.get(String(id)));
    }
    // The Spanish workbook names the sheet from the catalog; the columns stay the same.
    const es = readWorkbook((await exportResults({ file, format: 'xlsx', locale: 'es' })).data as Uint8Array);
    expect(es.at(-1)!.name).toBe('Percentiles');
    expect(es.at(-1)!.rows[0]).toEqual(['Id', 'Name', 'n', 'p50', 'p90', 'p95']);

    // The CLI writes the fifth file and prints no note.
    const target = join(dir, 'csv');
    err.length = 0;
    expect(await main(['export', 'results', file, '--out', target, '--format', 'csv'])).toBe(0);
    expect(readFileSync(join(target, 'percentiles.csv'), 'utf8')).toBe(files['percentiles.csv']);
    expect(err).toEqual([]);
  }, 60_000);

  test('the existing sheets and CSV files are byte-identical to the export without percentiles', async () => {
    const file = join(dir, 'p.lila');
    const [run] = await pedidoWithRuns(file, ['as-is.scenario.json'], { reproducible: true });
    const { ir } = await parseBpmn(XML);
    const scenario = run!.inputs.scenario as never;
    const csv = await exportResults({ file, format: 'csv' });
    expect(csv.percentiles.included).toBe(true);
    const files = csv.data as Record<string, string>;
    // What `exportResults` wrote before #666: the four files of `lila run --csv`.
    const stored = decodeLila(readFileSync(file)).runs[0]!.result;
    expect(files['elements.csv']).toBe(elementsCsv(ir, stored));
    expect(files['flows.csv']).toBe(flowsCsv(ir, stored));
    expect(files['resources.csv']).toBe(resourcesCsv(stored, resourceNamesOf(scenario)));
    expect(files['process.csv']).toBe(processCsv(stored));

    const before = unzipSync(scenarioWorkbook(ir, scenario, stored, resourceNamesOf(scenario)));
    const after = unzipSync((await exportResults({ file, format: 'xlsx' })).data as Uint8Array);
    const worksheets = Object.keys(before).filter((name) => name.startsWith('xl/worksheets/'));
    expect(worksheets).toHaveLength(5);
    for (const name of worksheets) expect(strFromU8(after[name]!), name).toBe(strFromU8(before[name]!));
    expect(Object.keys(after).filter((name) => name.startsWith('xl/worksheets/'))).toEqual([...worksheets, 'xl/worksheets/sheet6.xml']);
  });

  test('a run whose re-simulation does not reproduce it is exported without percentiles, and the note says why', async () => {
    const file = join(dir, 'p.lila');
    await pedidoWithRuns(file, ['as-is.scenario.json'], { reproducible: true });
    // As if it were saved on another platform: the last digit of one stored KPI differs.
    const project = decodeLila(readFileSync(file));
    const stored = project.runs[0]!;
    const mean = stored.result.process.cycleTime.mean;
    const tampered = { ...stored, result: { ...stored.result, process: { ...stored.result.process, cycleTime: { ...stored.result.process.cycleTime, mean: mean * (1 + Number.EPSILON) } } } };
    expect(tampered.result.process.cycleTime.mean).not.toBe(mean);
    writeFileSync(file, encodeLila({ ...project, runs: [tampered] }));

    const note = /^The per-element wait percentiles are left out: the run's stored inputs do not reproduce its stored results/;
    const csv = await exportResults({ file, format: 'csv' });
    expect(csv.percentiles.included).toBe(false);
    expect(csv.percentiles.note).toMatch(note);
    expect(Object.keys(csv.data)).toEqual(['elements.csv', 'flows.csv', 'resources.csv', 'process.csv']);
    const xlsx = await exportResults({ file, format: 'xlsx' });
    expect(readWorkbook(xlsx.data as Uint8Array).map((sheet) => sheet.name)).toEqual(['Summary', 'Elements', 'Flows', 'Resources', 'Parameters']);
    expect((await exportResults({ file, format: 'xlsx', locale: 'es' })).percentiles.note).toMatch(/^Los percentiles de espera por elemento quedan fuera: las entradas guardadas de la corrida no reproducen/);

    // The CLI still writes the export, and prints the note on stderr.
    expect(await main(['export', 'results', file, '--out', join(dir, 'r.xlsx')])).toBe(0);
    expect(err.at(-1)).toMatch(note);

    // The process KPIs alone can match while an element's wait drifts: the elements are compared too.
    const wait = stored.result.elements;
    const [task] = Object.keys(wait).filter((id) => wait[id]!.resourceWait.mean > 0);
    expect(task).toBeDefined();
    const elements = { ...wait, [task!]: { ...wait[task!]!, resourceWait: { ...wait[task!]!.resourceWait, mean: wait[task!]!.resourceWait.mean * (1 + Number.EPSILON) } } };
    writeFileSync(file, encodeLila({ ...project, runs: [{ ...stored, result: { ...stored.result, elements } }] }));
    expect((await exportResults({ file, format: 'csv' })).percentiles.note).toMatch(note);
    // And the untouched run reproduces.
    writeFileSync(file, encodeLila({ ...project, runs: [stored] }));
    expect((await exportResults({ file, format: 'csv' })).percentiles).toEqual({ included: true });
  });

  test('a stored scenario with other replications than the result, or a cancelled run, is not re-simulated', async () => {
    const file = join(dir, 'p.lila');
    // Stored as the entry is written (30 replications) though one ran.
    await pedidoWithRuns(file, ['as-is.scenario.json']);
    expect((await exportResults({ file, format: 'csv' })).percentiles).toEqual({
      included: false,
      note: expect.stringMatching(/do not reproduce its stored results/) as unknown as string,
    });
    await pedidoWithRuns(file, ['as-is.scenario.json'], { reproducible: true });
    const project = decodeLila(readFileSync(file));
    const stored = project.runs[0]!;
    writeFileSync(file, encodeLila({ ...project, runs: [{ ...stored, result: { ...stored.result, cancelled: true, completedReplications: 0 } }] }));
    expect((await exportResults({ file, format: 'csv' })).percentiles.included).toBe(false);
  });
});

describe('a project folder (#745)', () => {
  const date = '2026-01-15';

  async function sameDocuments(lila: string, folder: string, process?: string): Promise<void> {
    for (const format of ['docx', 'html'] as const) {
      const from = await exportDocument({ file: lila, process, format, date });
      for (const given of [folder, `${folder}/`, join(folder, 'lila-project.json')]) {
        const doc = await exportDocument({ file: given, process, format, date });
        expect(Buffer.from(doc.data).equals(Buffer.from(from.data)), `${format} of ${given}`).toBe(true);
        expect({ ...doc, data: null, file: null }).toEqual({ ...from, data: null, file: null });
      }
    }
  }

  test('a version 1, 2 or 3 folder exports the document of its .lila', async () => {
    const v1 = join(dir, 'v1.lila');
    await pedidoWithRuns(v1, ['as-is.scenario.json']);
    await sameDocuments(v1, asFolder(v1, join(dir, 'v1')));

    const { formatVersion: _version, catalog: _catalog, ...rest } = hotelRepository();
    const v2 = join(dir, 'v2.lila');
    writeFileSync(v2, encodeLila(withProcesses(rest, processesOf(rest).map(({ id: _id, ...process }) => process))));
    await sameDocuments(v2, asFolder(v2, join(dir, 'v2')), 'check-in');

    const v3 = join(dir, 'v3.lila');
    writeFileSync(v3, encodeLila(hotelRepository()));
    // A folder named like an archive is still a folder.
    await sameDocuments(v3, asFolder(v3, join(dir, 'folder.lila')), 'billing');
    const html = await exportDocument({ file: join(dir, 'folder.lila'), process: 'billing', format: 'html' });
    expect(html.data).toContain('Billing clerk');
  });

  test('--run, --scenario and an extends outside the project select and read as in the .lila', async () => {
    const lila = join(dir, 'p.lila');
    await pedidoWithRuns(lila, ['as-is.scenario.json', 'to-be-3-cajeros.scenario.json']);
    const decoded = decodeLila(readFileSync(lila));
    const runs = decoded.runs.map((run) => ({
      ...run,
      inputs: { ...run.inputs, scenario: { ...run.inputs.scenario, extends: '../outside.scenario.json' } },
    }));
    writeFileSync(lila, encodeLila({ ...decoded, runs }));
    const outside = join(dir, 'outside.scenario.json');
    writeFileSync(outside, '{}');
    const folder = asFolder(lila, join(dir, 'p'));
    const html = async (file: string, selection: { run?: string; scenario?: string }) =>
      (await exportDocument({ file, ...selection, format: 'html', date })).data;
    for (const selection of [{ run: 'run-2' }, { scenario: 'as-is' }]) {
      expect(await html(folder, selection)).toBe(await html(lila, selection));
    }
    for (const file of [lila, folder]) {
      await expect(html(file, {})).rejects.toThrow(/several scenarios|as-is\.scenario\.json, to-be/);
      await expect(html(file, { run: 'run-9' })).rejects.toThrow(/has no run "run-9"/);
    }
    rmSync(outside);
    for (const file of [lila, folder]) await expect(html(file, { run: 'run-1' })).rejects.toThrow(/outside\.scenario\.json/);
  });

  test('the CLI: the same results, and no file of the folder is a destination', async () => {
    const lila = join(dir, 'p.lila');
    await pedidoWithRuns(lila, ['as-is.scenario.json']);
    const folder = asFolder(lila, join(dir, 'p'));
    writeFileSync(join(folder, 'runs', 'broken.result.json'), '{');
    expect(await main(['export', 'results', folder, '--format', 'csv', '--out', join(dir, 'csv')])).toBe(0);
    expect(await main(['export', 'results', lila, '--format', 'csv', '--out', join(dir, 'csv2')])).toBe(0);
    expect(readFileSync(join(dir, 'csv', 'elements.csv'), 'utf8')).toBe(readFileSync(join(dir, 'csv2', 'elements.csv'), 'utf8'));

    for (const name of ['lila-project.json', 'model.bpmn', 'as-is.scenario.json', 'runs/run-1.result.json']) {
      const before = readFileSync(join(folder, name), 'utf8');
      expect(await main(['export', 'doc', folder, '--format', 'html', '--out', join(folder, name), '--force']), name).toBe(1);
      expect(err.at(-1)).toMatch(/is a file of the project being exported/);
      expect(readFileSync(join(folder, name), 'utf8')).toBe(before);
    }
    // A new file in the folder is written, and replaced with --force.
    expect(await main(['export', 'doc', folder, '--out', join(folder, 'doc.html')])).toBe(0);
    expect(await main(['export', 'doc', folder, '--out', join(folder, 'doc.html'), '--force'])).toBe(0);
  });

  test('a folder that is not a project, or that cannot be read, is refused', async () => {
    const lila = join(dir, 'p.lila');
    writeFileSync(lila, readFileSync(EXAMPLE_LILA));
    const folder = asFolder(lila, join(dir, 'p'));
    const out_ = join(dir, 'd.html');
    const refused = async (file: string, message: RegExp): Promise<void> => {
      expect(await main(['export', 'doc', file, '--out', out_])).toBe(1);
      expect(err.at(-1)).toMatch(message);
      expect(existsSync(out_)).toBe(false);
    };
    await refused(dir, /not a \.lila project or a project folder/);
    await refused(join(folder, 'model.bpmn'), /not a \.lila project or a project folder/);
    const manifest = readFileSync(join(folder, 'lila-project.json'), 'utf8');
    for (const broken of ['{', 'null', '{"id":"x","name":"y"}', '{"version":9,"id":"x"}', '{"version":2,"id":"x"}']) {
      writeFileSync(join(folder, 'lila-project.json'), broken);
      await refused(folder, /cannot be read as a project folder \(E-MANIFEST\): lila-project\.json/);
    }
    writeFileSync(join(folder, 'lila-project.json'), manifest);
    rmSync(join(folder, 'model.bpmn'));
    await refused(folder, /\(E-SIN-MODELO\): a model\.bpmn is missing/);
  });
});

describe('--version and the origin lines (#1230, RM-09 §§ 8, 11)', () => {
  let lila: string;
  beforeEach(async () => {
    lila = join(dir, 'hotel.lila');
    writeFileSync(lila, await versionsHotelLila());
  });

  /** The paragraphs of the HTML document between «Generated by …» and what follows them. */
  async function originLines(request: Partial<Parameters<typeof exportDocument>[0]>): Promise<string[]> {
    const { data } = await exportDocument({ file: lila, format: 'html', date: '2026-12-22', ...request });
    const after = (data as string).split(/<p>(?:Generated by|Generado por) Lila Modeler [^<]*<\/p>/)[1]!;
    const lines = /^(?:\s*<p style="overflow-wrap:anywhere">[^<]*<\/p>)*/.exec(after)![0];
    return [...lines.matchAll(/>([^<]+)<\/p>/g)].map((m) => m[1]!.replaceAll('&quot;', '"').replaceAll('&#39;', "'"));
  }

  const names = "The names of roles, systems and documents are today's.";
  const note = 'The state is a label that anyone with this file can change. It does not prove an approval.';

  test('the lines of each version and of the working draft, in both languages', async () => {
    expect(await originLines({ version: RELEASED })).toEqual([
      'Saved version "1.0". State: Released. Created on 2026-12-02 (UTC).',
      'Released on 2026-12-04.', 'Valid until 2027-12-31.', names, note,
    ]);
    expect(await originLines({ version: RELEASED, locale: 'es' })).toEqual([
      'Versión guardada «1.0». Estado: Liberada. Creada el 2026-12-02 (UTC).',
      'Liberada el 2026-12-04.', 'Válida hasta el 2027-12-31.',
      'Los nombres de roles, sistemas y documentos son los de hoy.',
      'El estado es una etiqueta que cualquiera que tenga este archivo puede cambiar. No prueba una aprobación.',
    ]);
    expect((await originLines({ version: BILLING_2026, date: '2026-12-31' }))[2]).toBe('Valid until 2026-12-31.');
    expect((await originLines({ version: BILLING_2026, date: '2027-01-01' }))[2]).toBe('Expired: it was valid until 2026-12-31.');
    expect(await originLines({ version: ARCHIVED })).toEqual([
      'Saved version "Before the audit". State: Archived. Created on 2026-11-02 (UTC).', 'Released on 2026-11-03.', names, note,
    ]);
    expect(await originLines({ version: GONE })).toEqual(['Saved version "2025". State: Draft. Created on 2026-10-01 (UTC).', names, note]);
    expect(await originLines({ process: 'check-in' })).toEqual(['Working draft, not a saved version.', 'Released version: "1.0".', 'Valid until 2027-12-31.']);
    expect(await originLines({ process: 'check-out' })).toEqual([]);
  });

  test('a version holds what it froze, with the catalog of today and no results', async () => {
    const done = await exportDocument({ file: lila, version: RELEASED, format: 'html' });
    expect(done).toMatchObject({ process: 'check-in', run: null });
    expect(done.notes).toContain('No current run: the document has the model and no results.');
    expect(done.data).toContain('Bill the stay');
    expect(done.data).not.toContain('Hand over the key');
    expect(done.data).toContain('Receptionist');
    const { document, files } = await versionsHotel();
    const renamed = join(dir, 'renamed.lila');
    const catalog = document.catalog!.map((o) => (o.name === 'Receptionist' ? { ...o, name: 'Front desk' } : o));
    const parts = unzipSync(await versionsHotelLila());
    for (const object of catalog) {
      const entry = Object.keys(parts).find((name) => name.endsWith(`/${object.id}.json`));
      if (object.name === 'Front desk') parts[entry!] = strToU8(JSON.stringify(object));
    }
    writeFileSync(renamed, zipSync(parts));
    expect((await exportDocument({ file: renamed, version: RELEASED, format: 'html' })).data).toContain('Front desk');
    // The process of «2025» is gone: its document and diagram are still there.
    const gone = await exportDocument({ file: lila, version: GONE, format: 'html' });
    expect(gone.process).toBeNull();
    expect(gone.data).toContain('<h1>Night audit</h1>');
    // The fixture's «Night audit» has no diagram: the command refuses it as it does the file on its own.
    const alone = join(dir, 'night.bpmn');
    writeFileSync(alone, files[frozenEntry(GONE, 'model.bpmn')]!);
    const refusal = await exportDiagram({ file: alone }).catch((error: Error) => error.message);
    await expect(exportDiagram({ file: lila, version: GONE })).rejects.toThrow(refusal as string);
    writeFileSync(lila, await versionsHotelLila({ [frozenEntry(GONE, 'model.bpmn')]: await autoLayout(files[frozenEntry(GONE, 'model.bpmn')]!) }));
    const diagram = await exportDiagram({ file: lila, version: GONE });
    expect(diagram.svg).toContain('Close the day');
    expect(diagram.process).toBeUndefined();
    // The diagram of a version is the one of its frozen model, not of the working draft.
    expect((await exportDiagram({ file: lila, version: RELEASED })).svg).toBe(await renderSvg(files[frozenEntry(RELEASED, 'model.bpmn')]!));
  });

  test('a changed content is said, a missing one refused and nothing is written', async () => {
    const { files } = await versionsHotel();
    const model = frozenEntry(RELEASED, 'model.bpmn');
    writeFileSync(lila, await versionsHotelLila({ [model]: files[model]!.replace('Verify booking', 'Verify the booking') }));
    expect((await originLines({ version: RELEASED }))[3]).toBe('The content changed after the version was created.');
    expect((await exportDiagram({ file: lila, version: RELEASED })).notes).toEqual(['The content changed after the version was created.']);

    writeFileSync(lila, await versionsHotelLila({ [frozenEntry(RELEASED, 'to-be.scenario.json')]: null }));
    const target = join(dir, 'd.docx');
    for (const argv of [['doc', '--out', target], ['diagram', '--out', join(dir, 'd.svg')]]) {
      err = [];
      expect(await main(['export', argv[0]!, lila, '--version', RELEASED, ...argv.slice(1)])).toBe(1);
      expect(err.join('\n')).toContain('E-VERSION: the content of this version is not in this copy.');
      expect(existsSync(argv[2]!)).toBe(false);
    }
  });

  test('the refusals, each with its text, exit code 1 and no file', async () => {
    const target = join(dir, 'd.html');
    const refused = async (argv: string[], text: string): Promise<void> => {
      err = [];
      expect(await main(['export', 'doc', lila, '--out', target, ...argv]), argv.join(' ')).toBe(1);
      expect(err.join('\n')).toContain(text);
      expect(existsSync(target)).toBe(false);
    };
    const file = lila.replaceAll('\\', '/');
    await refused(['--version', BILLING_2026, '--process', 'check-in'],
      `process "check-in" of ${file} has no version "${BILLING_2026}"; its versions are: ${ARCHIVED}, ${RELEASED}.`);
    await refused(['--version', BILLING_2026, '--process', 'check-in', '--lang', 'es'],
      `el proceso "check-in" de ${file} no tiene la versión "${BILLING_2026}"; sus versiones son: ${ARCHIVED}, ${RELEASED}.`);
    await refused(['--version', BILLING_2026, '--process', 'archive'], `has no version "${BILLING_2026}"; it has no versions.`);
    await refused(['--version', BILLING_2026, '--process', 'archive', '--lang', 'es'], 'no tiene versiones.');
    await refused(['--version', 'nope', '--process', 'nope'], `${file} has no process "nope"; its processes are: `);
    await refused(['--version', '__proto__'], 'E-VERSION: there is no version __proto__.');
    await refused(['--version', RELEASED, '--run', 'latest'], 'a saved version holds no run');
    await refused(['--version', RELEASED, '--scenario', 'as-is'], 'a saved version holds no run');
    err = [];
    expect(await main(['export', 'diagram', lila, '--version', RELEASED, '--overlay', 'heatmap'])).toBe(1);
    expect(err.join('\n')).toContain('a saved version holds no run');
    err = [];
    expect(await main(['export', 'results', lila, '--version', RELEASED, '--out', join(dir, 'r.xlsx')])).toBe(1);
    expect(err.join('\n')).toContain('--version only applies to export diagram and export doc.');
    err = [];
    expect(await main(['export', 'diagram', join(dir, 'm.bpmn'), '--version', RELEASED])).toBe(1);
    expect(err.join('\n')).toContain('a version only applies to a .lila project or a project folder.');
    // A process of its own changes nothing.
    expect((await exportDocument({ file: lila, version: RELEASED, process: 'check-in', format: 'html' })).data)
      .toBe((await exportDocument({ file: lila, version: RELEASED, format: 'html' })).data);
  });

  // Every option of the three commands beside --version: what it says when refused, or `null` when it is taken.
  const RUN = 'a saved version holds no run';
  const unknown = (option: string): string => `Unknown option '--${option}'`;
  const beside: [command: string, option: string[], refusal: string | null][] = [
    ['doc', ['--process', 'check-in'], null],
    ['doc', ['--process', 'billing'], 'has no version'],
    ['doc', ['--format', 'html'], null],
    ['doc', ['--force'], null],
    ['doc', ['--lang', 'es'], null],
    ['doc', ['--run', 'latest'], RUN],
    ['doc', ['--run', ''], RUN],
    ['doc', ['--scenario', 'as-is'], RUN],
    ['doc', ['--overlay', 'heatmap'], RUN],
    ['doc', ['--overlay', 'zzz'], RUN],
    ['diagram', ['--process', 'check-in'], null],
    ['diagram', ['--process', 'billing'], 'has no version'],
    // `export diagram` has always ignored --format.
    ['diagram', ['--format', 'html'], null],
    ['diagram', ['--force'], null],
    ['diagram', ['--lang', 'es'], null],
    ['diagram', ['--run', 'latest'], RUN],
    ['diagram', ['--scenario', 'as-is'], RUN],
    ['diagram', ['--overlay', 'heatmap'], RUN],
    ['diagram', ['--overlay', 'zzz'], '--overlay only accepts'],
    ['export-bpmn', ['--process', 'check-in'], null],
    ['export-bpmn', ['--process', 'billing'], 'has no version'],
    ['export-bpmn', ['--force'], null],
    ['export-bpmn', ['--lang', 'es'], null],
    ['export-bpmn', ['--format', 'html'], unknown('format')],
    ['export-bpmn', ['--run', 'latest'], unknown('run')],
    ['export-bpmn', ['--scenario', 'as-is'], unknown('scenario')],
    ['export-bpmn', ['--overlay', 'heatmap'], unknown('overlay')],
  ];

  test.each(beside)('export %s --version beside %j', async (command, option, refusal) => {
    const target = join(dir, 'o.html');
    writeFileSync(target, 'mine');
    const head = command === 'export-bpmn' ? ['process', command, '-p', lila] : ['export', command, lila];
    const code = await main([...head, '--version', RELEASED, '--out', target, '--force', ...option]);
    expect(code, err.join('\n')).toBe(refusal === null ? 0 : 1);
    if (refusal === null) expect(readFileSync(target, 'utf8')).not.toBe('mine');
    else {
      expect(err.join('\n')).toContain(refusal);
      expect(readFileSync(target, 'utf8')).toBe('mine');
    }
  });

  test('without --version the document still ignores --overlay; an empty --version is a missing one', async () => {
    const target = join(dir, 'd.html');
    expect(await main(['export', 'doc', lila, '--process', 'check-in', '--overlay', 'zzz', '--out', target])).toBe(0);
    for (const argv of [['export', 'doc', lila, '--out'], ['export', 'diagram', lila, '--out'], ['process', 'export-bpmn', '-p', lila, '--out']]) {
      err = [];
      expect(await main([...argv, join(dir, 'e.html'), '--version', ''])).toBe(1);
      expect(err.join('\n')).toContain('missing --version <id>.');
      expect(existsSync(join(dir, 'e.html'))).toBe(false);
    }
  });

  test('a project folder gives the same version as its .lila', async () => {
    const folder = asFolder(lila, join(dir, 'folder'));
    for (const version of [RELEASED, ARCHIVED]) {
      const request = { version, format: 'html', date: '2026-12-22' } as const;
      expect((await exportDocument({ file: folder, ...request })).data).toBe((await exportDocument({ file: lila, ...request })).data);
      expect((await exportDiagram({ file: folder, version })).svg).toBe((await exportDiagram({ file: lila, version })).svg);
    }
  });

  test('a name with markup stays text, in HTML and in Word', async () => {
    const { files } = await versionsHotel();
    for (const name of ['<b>"&', '=1+1']) {
      const card = JSON.parse(files[cardEntry(RELEASED)]!) as object;
      writeFileSync(lila, await versionsHotelLila({ [cardEntry(RELEASED)]: JSON.stringify({ ...card, name }) }));
      const { data } = await exportDocument({ file: lila, version: RELEASED, format: 'docx' });
      const xml = strFromU8(unzipSync(data as Uint8Array)['word/document.xml']!);
      expect(xml).not.toContain('<b>');
      expect(xml).toContain(name === '=1+1' ? 'Saved version &quot;=1+1&quot;.' : '&lt;b&gt;&quot;&amp;');
    }
  });
});
