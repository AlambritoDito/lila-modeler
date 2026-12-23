/**
 * App-free exports for agents (#538): the diagram as SVG, the process document as Word or HTML and
 * the results of a stored run as `.xlsx` or CSV, from a `.lila` or a project folder (#745); the
 * diagram from a `.lila` or a `.bpmn`.
 * The CLI (`lila export`) and the MCP server (`export_diagram`, `export_document`,
 * `export_results`, and `export_manual`/`export_risk_report` for the reports of the whole
 * repository) are thin layers over these functions; the work itself is the engine's own
 * `renderSvg`, `buildProcessDocument`/`toDocx`/`toHtml`, `scenarioSheets` and the `*Csv`
 * functions, the same ones the app and `lila run` use.
 *
 * Runs. A `.lila` stores the runs the app saved, each with the model and scenario revisions it ran
 * on. A run is **current** when both revisions are still the project's (what the app shows).
 * `run: '<id>'` picks one by id; `'latest'` (the default) picks the current run, of `scenario` when
 * given; several scenarios with a current run need `scenario` or an id, as there is no order
 * between them (run ids are random). The document only takes a current run, as it mixes the
 * model of today with the results; the results of an older run are still exported from the model
 * that run saw.
 *
 * ponytail: no rasteriser (see `process-document.ts`), so the Word document carries no diagram and
 * no charts; the HTML carries both as SVG (`chartsSvg`, #636), except the cycle time histogram, as
 * a stored run keeps no per-case times. Every export says what it left out in its `notes`.
 */
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { BpmnModdle } from '../bpmn/moddle.js';

import { LILA_MODDLE } from '../bpmn/moddle-extensions.js';
import { parseBpmn, readAnnotations, readTextNotes, renderSvg, type SvgTint } from '../bpmn/index.js';
import { chartsSvg } from '../charts.js';
import { bottleneckCut, heatMap, WAIT_LEVEL_COLOURS, type WaitLevel } from '../bottleneck-levels.js';
import type { ProcessIR } from '../core/ir.js';
import { simulate } from '../core/run.js';
import type { RunResult } from '../core/result.js';
import { elementsCsv, flowsCsv, percentilesCsv, processCsv, resourcesCsv } from '../csv.js';
import { RESOURCE_WAIT, elementSampler } from '../element-percentiles.js';
import { formatDuration, SECONDS_PER_UNIT, type BaseTimeUnit } from '../format.js';
import { comparablePath } from '../cli-shared.js';
import { messages, type Locale } from '../messages/index.js';
import { buildProcessDocument, draftOriginLines, toDocx, toHtml, versionOriginLines } from '../process-document.js';
import { personScrubber } from '../project/insights-persons.js';
import { parseProjectJson } from '../project/json-bounds.js';
import { formatVersionOf, isCurrentRun, lastSavedRun, type StoredRun } from '../project/index.js';
import { parseScenario, resolveExtends, schemaIssueLines, type ResolvedScenario } from '../scenario.js';
import { buildRepositoryManual } from '../repository-manual.js';
import { buildRiskReport } from '../risk-report.js';
import { percentilesSheet, resourceNamesOf, scenarioSheets } from '../xlsx-report.js';
import { workbook } from '../xlsx.js';
import { lilaEncodingWarning, readBpmnFile } from './bpmn-file.js';
import { findLilaScenario, lilaScenarioPath, lilaScenarioReader, openExportSource, openLilaProject, openVersion, type LilaProcess, type LilaVersion } from './input.js';
import { isLilaPath } from './paths.js';
import { readFileSync } from './read-file.js';

export interface ExportSource {
  /** A `.lila`; a project folder or its `lila-project.json`, not for the diagram; or a `.bpmn`, only for it. */
  readonly file: string;
  /** Slug of the process; implicit when the project has one. */
  readonly process?: string | undefined;
  readonly locale?: Locale | undefined;
}

export interface RunSelection {
  /** A run id, or `'latest'` (the default): the current run, of `scenario` when given. */
  readonly run?: string | undefined;
  /** Narrows `'latest'` to one scenario: its entry name, that name without `.scenario.json`, or its `"name"`. */
  readonly scenario?: string | undefined;
}

/** The run an export used. */
export interface ExportedRun {
  readonly id: string;
  readonly scenario: string;
  /** `false`: the model or the scenario changed after this run. */
  readonly current: boolean;
}

function absolute(file: string): string {
  return resolve(file).replaceAll('\\', '/');
}

/** A stored run drawn over the diagram (#669), with the app's scale (`bottleneck-levels.ts`). */
export type DiagramOverlay = 'bottlenecks' | 'heatmap';

export const DIAGRAM_OVERLAYS: readonly DiagramOverlay[] = ['bottlenecks', 'heatmap'];

/**
 * `renderSvg`, with the reason in `locale` when the model has no diagram at all (#645): a model
 * bpmn-moddle cannot read whole was left undrawn on purpose, and its message says so.
 */
async function diagramSvg(xml: string, options: { readonly tint?: Record<string, SvgTint> }, locale: Locale): Promise<string> {
  try {
    return await renderSvg(xml, options);
  } catch (error) {
    let read: { rootElement: { diagrams?: unknown[] }; warnings: { message: string }[] };
    try {
      read = (await BpmnModdle(LILA_MODDLE).fromXML(xml)) as unknown as typeof read;
    } catch {
      throw error;
    }
    if ((read.rootElement.diagrams ?? []).length > 0) throw error;
    const C = messages(locale).cli;
    throw new Error(read.warnings.length > 0 ? C.exportDiagramUnreadable(read.warnings.map((w) => w.message).join('; ')) : C.exportDiagramNone());
  }
}

/**
 * The diagram of a `.bpmn`, or of one process of a `.lila` or project folder, as SVG (`renderSvg`). With `overlay`,
 * coloured with a stored run of the project (selected as for the document, see the header), as the
 * app colours it: `'bottlenecks'` tints the canvas's bottleneck cut, `'heatmap'` every measured task
 * as the Results heat map does, with the cut marked. The run is drawn on the model it ran on.
 */
export async function exportDiagram(
  source: ExportSource & RunSelection & { readonly overlay?: DiagramOverlay | undefined; readonly version?: string | undefined },
): Promise<{ svg: string; file: string; process?: string; run?: ExportedRun; encodingWarning?: string; notes?: string[] }> {
  const locale = source.locale ?? 'en';
  const C = messages(locale).cli;
  if (source.overlay !== undefined && !DIAGRAM_OVERLAYS.includes(source.overlay)) throw new Error(C.exportInvalidOverlay(String(source.overlay)));
  assertNoRunOfVersion(source, source.overlay, locale);
  if (source.overlay === undefined && (source.run !== undefined || source.scenario !== undefined)) throw new Error(C.exportRunNeedsOverlay());
  // #1070: a project folder, by itself or by its manifest, as the other exports take it.
  const folder = basename(source.file) === 'lila-project.json' || statSync(source.file, { throwIfNoEntry: false })?.isDirectory() === true;
  if (source.version !== undefined) {
    if (!folder && !isLilaPath(source.file)) throw new Error(C.exportVersionNeedsProject());
    const saved = await openVersion(source.file, { version: source.version, process: source.process, locale, folders: true });
    return {
      svg: await diagramSvg(saved.content.model, {}, locale),
      file: saved.file,
      ...(saved.process === undefined ? {} : { process: saved.process.slug }),
      ...(saved.integrity === 'ok' ? {} : { notes: [messages(locale).versions.changed()] }),
    };
  }
  if (folder || isLilaPath(source.file)) {
    const lila = await openExportSource(source.file, { process: source.process, locale });
    if (source.overlay === undefined) {
      return { svg: await diagramSvg(lila.process.model.xml, {}, locale), file: lila.file, process: lila.process.slug, ...lilaEncodingWarning(lila, locale) };
    }
    // No run at all says what the overlay needs; any other selection error speaks for itself.
    if (lila.process.runs.length === 0) {
      throw new Error(C.exportOverlayNoRun(source.overlay, C.exportNoRun(lila.file, lila.process.slug, '')));
    }
    const run = selectRun(lila, source, false, locale)!;
    const tint = await overlayTint(lila, run, source.overlay, locale);
    return {
      svg: await diagramSvg(run.inputs.xml, { tint }, locale),
      file: lila.file,
      process: lila.process.slug,
      run: { id: run.id, scenario: run.scenarioName, current: isCurrent(lila, run) },
    };
  }
  if (source.process !== undefined) throw new Error(C.exportProcessNeedsProject());
  const file = absolute(source.file);
  if (source.overlay !== undefined) throw new Error(C.exportOverlayNeedsLila(file));
  if (!existsSync(file)) throw new Error(messages(locale).mcp.fileMissing(file));
  const { xml, encodingWarning } = readBpmnFile(file, locale);
  return { svg: await diagramSvg(xml, {}, locale), file, ...(encodingWarning === undefined ? {} : { encodingWarning }) };
}

/** From the coarsest unit to the finest: the first one in which the wait is 1 or more wins. */
const SHORT_UNITS: readonly BaseTimeUnit[] = ['day', 'h', 'min', 's'];
const SHORT_UNIT_LABELS: Readonly<Record<BaseTimeUnit, string>> = { day: 'd', h: 'h', min: 'min', s: 's' };

/** A wait as the app's canvas label writes it: its coarsest unit, at most one decimal. */
function shortWait(seconds: number): string {
  const unit = SHORT_UNITS.find((u) => seconds >= SECONDS_PER_UNIT[u]) ?? 's';
  const step = SECONDS_PER_UNIT[unit] / 10;
  return `${formatDuration(Math.round(seconds / step) * step, unit)} ${SHORT_UNIT_LABELS[unit]}`;
}

/** `renderSvg`'s `tint` for `overlay` of `run`, keyed by the ids of the file the run saw. */
async function overlayTint(lila: LilaProcess, run: StoredRun, overlay: DiagramOverlay, locale: Locale): Promise<Record<string, SvgTint>> {
  const C = messages(locale).cli;
  // #546: the process that run simulated, chosen as the app chose it.
  const { ir } = await parseBpmn(run.inputs.xml, { scenarios: [run.inputs.scenario, ...Object.values(lila.process.scenarios)] });
  const result = run.result as RunResult;
  // Result keys are IR ids; the drawing is keyed by the ids written in the file.
  const fileId = (id: string): string => (Object.hasOwn(ir.source.originalIds, id) ? ir.source.originalIds[id]! : id);
  const colour = (level: WaitLevel): Pick<SvgTint, 'fill' | 'stroke'> => ({ fill: WAIT_LEVEL_COLOURS[level], stroke: WAIT_LEVEL_COLOURS[level] });
  // No prototype: a BPMN id may be `__proto__`.
  const tint: Record<string, SvgTint> = Object.create(null) as Record<string, SvgTint>;
  const cut = bottleneckCut(result);
  if (overlay === 'bottlenecks') {
    for (const entry of cut) {
      tint[fileId(entry.elementId)] = { ...colour(entry.level), badge: `${shortWait(entry.resourceWaitMean)} · ${Math.round(entry.utilization * 100)}%` };
    }
    return tint;
  }
  const tasks = Object.keys(ir.nodes).filter((id) => ir.nodes[id]!.type === 'task');
  for (const [id, entry] of Object.entries(heatMap(result, tasks))) {
    tint[fileId(id)] = { ...colour(entry.level), badge: C.exportOverlayWait(shortWait(entry.resourceWaitMean)) };
  }
  // The ranking's cut is painted over the map with its own level, its badge marked (as in Results).
  for (const entry of cut) {
    tint[fileId(entry.elementId)] = {
      ...colour(entry.level),
      badge: `${C.exportOverlayBottleneck()} ${C.exportOverlayWait(shortWait(entry.resourceWaitMean))}`,
    };
  }
  return tint;
}

function isCurrent(lila: LilaProcess, run: StoredRun): boolean {
  return isCurrentRun(run, lila.process.model.revision, lila.process.scenarioRevisions);
}

function runList(runs: readonly StoredRun[]): string {
  return runs.map((run) => `${run.id} (${run.scenarioName})`).join(', ');
}

/**
 * The run `selection` names (see the header), or `undefined` when `'latest'` was implied, there is
 * no current run and `optional` (the document goes without results then).
 */
function selectRun(lila: LilaProcess, selection: RunSelection, optional: boolean, locale: Locale): StoredRun | undefined {
  const C = messages(locale).cli;
  const runs = lila.process.runs;
  const where = { file: lila.file, slug: lila.process.slug };
  if (selection.run !== undefined && selection.run !== 'latest' && selection.scenario !== undefined) {
    throw new Error(C.exportRunAndScenario());
  }
  if (selection.run !== undefined && selection.run !== 'latest') {
    const found = runs.find((run) => run.id === selection.run);
    if (found === undefined) throw new Error(C.exportRunUnknown(selection.run, where.slug, where.file, runList(runs)));
    return found;
  }
  const entry = selection.scenario === undefined ? undefined : findLilaScenario(lila, selection.scenario, locale);
  const candidates = runs.filter((run) => isCurrent(lila, run) && (entry === undefined || run.scenarioName === entry));
  if (candidates.length === 0) {
    // Only an implied `latest` may come back empty: a run or a scenario asked for by name must exist.
    if (optional && selection.run === undefined && selection.scenario === undefined) return undefined;
    const ofScenario = entry === undefined ? runs : runs.filter((run) => run.scenarioName === entry);
    throw new Error(
      ofScenario.length === 0
        ? C.exportNoRun(where.file, where.slug, entry ?? '')
        : C.exportNoCurrentRun(where.file, where.slug, runList(ofScenario)),
    );
  }
  const scenarios = [...new Set(candidates.map((run) => run.scenarioName))].sort();
  if (scenarios.length > 1) throw new Error(C.exportRunAmbiguous(where.file, where.slug, scenarios.join(', ')));
  // Several current runs of one scenario: the last saved one, as the app shows (#924).
  return lastSavedRun({ ...lila.process, runs: candidates })!.run;
}

/**
 * The scenario `run` ran, resolved: its own stored copy, with any `extends` read from the project
 * (and, outside it, from disk).
 */
function scenarioOfRun(lila: LilaProcess, run: StoredRun, locale: Locale): ResolvedScenario {
  const C = messages(locale).cli;
  const path = lilaScenarioPath(lila, run.scenarioName);
  const project = lilaScenarioReader(lila, (file) => JSON.parse(readFileSync(file, 'utf8')) as unknown, locale);
  const raw = resolveExtends(path, (file) => (file === path ? run.inputs.scenario : project(file)), locale);
  const parsed = parseScenario(raw, { locale });
  if (!parsed.success) {
    throw new Error(`${run.id} (${run.scenarioName}): ${C.invalidScenarioLabel()}\n${schemaIssueLines(parsed.error.issues, { locale }).join('\n')}`);
  }
  return parsed.data as ResolvedScenario;
}

/** A version holds no run (RM-09 § 11): with one, `--run`, `--scenario` and `--overlay` are invalid use. */
function assertNoRunOfVersion(source: RunSelection & { readonly version?: string | undefined }, overlay: unknown, locale: Locale): void {
  if (source.version === undefined || (source.run === undefined && source.scenario === undefined && overlay === undefined)) return;
  throw new Error(messages(locale).cli.exportVersionWithRun());
}

/** The frozen scenarios of a version, which only say which pool of the model is documented (#546). */
function frozenScenarios(saved: LilaVersion): Record<string, unknown>[] {
  return Object.values(saved.content.scenarios).flatMap((text) => {
    try {
      const value = parseProjectJson(text) as unknown;
      return typeof value === 'object' && value !== null ? [value as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
}

export interface DocumentExport {
  readonly format: 'docx' | 'html';
  readonly data: Uint8Array | string;
  readonly file: string;
  /** Slug of the process; `null` for a version of a process the project no longer has. */
  readonly process: string | null;
  readonly run: ExportedRun | null;
  /** What the document leaves out, in `locale`. */
  readonly notes: readonly string[];
}

/** Today as `YYYY-MM-DD`, local time. */
export function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/**
 * The process document of one process of a `.lila` or a project folder, like the app's «Export document»: diagram,
 * descriptions, the scenario and the results of the current run when there is one. With `version`,
 * of a saved version: what it froze, with the catalog of today, and no results (RM-09 §§ 3.2, 8).
 */
export async function exportDocument(
  source: ExportSource &
    RunSelection & { readonly format: 'docx' | 'html'; readonly date?: string | undefined; readonly version?: string | undefined },
): Promise<DocumentExport> {
  const locale = source.locale ?? 'en';
  const C = messages(locale).cli;
  assertNoRunOfVersion(source, undefined, locale);
  const saved = source.version === undefined
    ? undefined
    : await openVersion(source.file, { version: source.version, process: source.process, locale, folders: true });
  const lila = saved === undefined ? await openExportSource(source.file, source) : undefined;
  const run = lila === undefined ? undefined : selectRun(lila, source, true, locale);
  if (run !== undefined && !isCurrent(lila!, run)) throw new Error(C.exportRunStale(run.id, lila!.process.slug, lila!.file));
  const { file, document, slugs } = (saved ?? lila)!;
  const process = saved === undefined ? lila!.process : saved.process;
  const xml = saved === undefined ? lila!.process.model.xml : saved.content.model;
  // #546: the process the run and the process's scenarios target, the one the app simulates.
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {
    scenarios: saved === undefined ? [run?.inputs.scenario, ...Object.values(lila!.process.scenarios)] : frozenScenarios(saved),
  });
  // A model bpmn-moddle cannot rewrite still gets its document, without the descriptions (as in the app).
  const annotations = await readAnnotations(xml).catch(() => ({}));
  const textNotes = await readTextNotes(xml).catch(() => ({}));
  const { encodingWarning } = lila === undefined ? {} : lilaEncodingWarning(lila, locale);
  const notes: string[] = encodingWarning === undefined ? [] : [encodingWarning];
  if (saved?.integrity === 'changed') notes.push(messages(locale).versions.changed());
  let svg: string | undefined;
  try {
    svg = await renderSvg(xml);
  } catch {
    notes.push(C.exportNoDiagram());
  }
  if (svg !== undefined && source.format === 'docx') notes.push(C.exportDocxNoDiagram());
  const results = run === undefined
    ? {}
    : { scenario: scenarioOfRun(lila!, run, locale), result: run.result as RunResult };
  if (run === undefined) notes.push(C.exportDocumentNoRun());
  else notes.push(source.format === 'docx' ? C.exportDocxNoCharts() : C.exportNoHistogram());
  // Word skips SVG-only charts, so only the HTML draws them.
  const charts = results.result === undefined || source.format === 'docx'
    ? []
    : chartsSvg({ ir, scenario: results.scenario, result: results.result, locale });
  // A process that is gone is called as the card remembers it.
  const title = process === undefined ? saved!.card.processName || document.name : slugs.length > 1 ? process.name : document.name;
  const date = source.date ?? today();
  const origin = saved === undefined
    ? draftOriginLines(document.versions, lila!.process.id, date, locale)
    : versionOriginLines(saved.card, saved.integrity, date, locale);
  const doc = buildProcessDocument({
    ir, annotations, textNotes, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
    title, date, origin, locale, ...(svg === undefined ? {} : { svg }), ...results,
    ...(charts.length === 0 ? {} : { charts }),
    // #733: catalog names, for a version 3 repository only (the ids of a v1/v2 project are not marked).
    ...(formatVersionOf(document) === 3 ? { catalog: document.catalog ?? [] } : {}),
  });
  return {
    format: source.format,
    data: source.format === 'docx' ? toDocx(doc) : toHtml(doc),
    file,
    process: process?.slug ?? null,
    run: run === undefined ? null : { id: run.id, scenario: run.scenarioName, current: true },
    notes,
  };
}

export interface ResultsExport {
  readonly format: 'xlsx' | 'csv';
  /**
   * `.xlsx` bytes, or the CSV files by name (`elements.csv`, `flows.csv`, `resources.csv`,
   * `process.csv`, and `percentiles.csv` when `percentiles.included`).
   */
  readonly data: Uint8Array | Readonly<Record<string, string>>;
  readonly file: string;
  readonly process: string;
  readonly run: ExportedRun;
  /** #666: whether the `Percentiles` sheet / `percentiles.csv` is there; `note`, in `locale`, says why not. */
  readonly percentiles: { readonly included: boolean; readonly note?: string };
}

/** JSON with the keys of every object sorted, so two results compare by value, not key order. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner);
}

/**
 * #666: the resource-wait sample per element of a stored run, which keeps no event log, from
 * simulating its own inputs again (same seed); the rows stream into the sampler and none is kept.
 * The sample counts only when the re-run gives the stored `process` and `elements` metrics back
 * exactly (compared as JSON, as they were stored); otherwise a note says why it is left out. A different engine version
 * or platform can change the last digit, so a mismatch is expected there, not an error.
 */
function rerunSamples(
  ir: ProcessIR,
  scenario: ResolvedScenario,
  stored: RunResult,
  locale: Locale,
): { samples: Map<string, number[]> } | { note: string } {
  const C = messages(locale).cli;
  // A cancelled run, or one with another number of replications, cannot come back: skip the cost.
  if (stored.cancelled === true || (stored.replications?.count ?? 1) !== (scenario.run.replications ?? 1)) {
    return { note: C.exportPercentilesNotReproduced() };
  }
  const sampler = elementSampler(scenario.run.warmup, RESOURCE_WAIT, { replicationsInOrder: true });
  let again: RunResult;
  try {
    again = simulate(ir, scenario, { locale, onEvent: (row) => sampler.add(row) });
  } catch (error) {
    return { note: C.exportPercentilesFailed(error instanceof Error ? error.message : String(error)) };
  }
  const same = (result: RunResult): string => canonicalJson({ process: result.process, elements: result.elements });
  if (same(again) !== same(stored)) return { note: C.exportPercentilesNotReproduced() };
  return { samples: sampler.samples() };
}

/**
 * The results of a stored run, like `lila run --xlsx`/`--csv` (no `log.csv`: a stored run keeps no
 * event log), plus the resource-wait percentiles per element when a re-run reproduces it
 * (`rerunSamples`, #666). Read against the model that run saw, so an older run exports too.
 */
export async function exportResults(
  source: ExportSource & RunSelection & { readonly format: 'xlsx' | 'csv' },
): Promise<ResultsExport> {
  const locale = source.locale ?? 'en';
  const lila = await openExportSource(source.file, source);
  const run = selectRun(lila, source, false, locale)!;
  // #546: the process that run simulated, chosen as the app chose it.
  const { ir } = await parseBpmn(run.inputs.xml, { scenarios: [run.inputs.scenario, ...Object.values(lila.process.scenarios)] });
  const scenario = scenarioOfRun(lila, run, locale);
  const result = run.result as RunResult;
  const names = resourceNamesOf(scenario);
  const rerun = rerunSamples(ir, scenario, result, locale);
  const samples = 'samples' in rerun ? rerun.samples : undefined;
  const data = source.format === 'xlsx'
    ? workbook([
        ...scenarioSheets(ir, scenario, result, names, locale),
        ...(samples === undefined ? [] : [percentilesSheet(ir, result, samples, locale)]),
      ])
    : {
        'elements.csv': elementsCsv(ir, result),
        'flows.csv': flowsCsv(ir, result),
        'resources.csv': resourcesCsv(result, names),
        'process.csv': processCsv(result),
        ...(samples === undefined ? {} : { 'percentiles.csv': percentilesCsv(ir, result, samples) }),
      };
  return {
    format: source.format,
    data,
    file: lila.file,
    process: lila.process.slug,
    run: { id: run.id, scenario: run.scenarioName, current: isCurrent(lila, run) },
    percentiles: 'samples' in rerun ? { included: true } : { included: false, note: rerun.note },
  };
}

/* ------------------------------------------------------------------ *
 * The reports of the whole repository (#988)
 * ------------------------------------------------------------------ */

export interface ReportRequest {
  /** A `.lila`. */
  readonly file: string;
  readonly kind: 'manual' | 'risk-report';
  readonly format: 'docx' | 'html';
  /** Manual only: slugs of the processes to include; all of them without it. */
  readonly processes?: readonly string[] | undefined;
  /** Print the names of persons kept in the catalog. Off by default. */
  readonly persons?: boolean | undefined;
  readonly date?: string | undefined;
  readonly locale?: Locale | undefined;
  /** Awaited between processes; if it rejects, so does the export (cancel). */
  readonly pause?: (() => void | Promise<void>) | undefined;
}

export interface ReportExport {
  readonly data: string | Uint8Array;
  readonly file: string;
  /** What the report leaves out or could not read; without `persons`, with no person in it. */
  readonly notes: readonly string[];
}

/**
 * The repository manual (`buildRepositoryManual`) or the risk report (`buildRiskReport`) of a
 * `.lila`, as `.docx` or HTML. No rasteriser: the Word manual has no diagrams, and says so.
 */
export async function exportReport(request: ReportRequest): Promise<ReportExport> {
  const { kind, format, persons, processes } = request;
  const locale = request.locale ?? 'en';
  if (!isLilaPath(request.file)) throw new Error(messages(locale).cli.reportNeedsLila(absolute(request.file)));
  const project = await openLilaProject(request.file, { locale });
  const options = { date: request.date ?? today(), locale, persons, pause: request.pause };
  const report = kind === 'manual'
    ? await buildRepositoryManual(project.document, { ...options, format, processes })
    : await buildRiskReport(project.document, options);
  const notes = [...(project.document.problems ?? []).map((p) => `${p.file}: ${p.message}`), ...report.notes];
  return {
    data: format === 'docx' ? toDocx(report.doc) : toHtml(report.doc),
    file: project.file,
    notes: persons === true ? notes : notes.map(personScrubber(project.document, locale)),
  };
}

/* ------------------------------------------------------------------ *
 * Writing: atomic, and never over an existing file unless asked
 * ------------------------------------------------------------------ */

let sequence = 0;

/** A temporary file next to `target`, created exclusively, holding `contents`. */
function stage(target: string, contents: string | Uint8Array): string {
  for (;;) {
    // A `.lila` is named as `writeLilaFile` names its own, so a lock takeover removes it (#1340).
    const temporary = `${target}.tmp-${isLilaPath(target) ? crypto.randomUUID() : `${process.pid}-${sequence++}`}`;
    let fd: number;
    try {
      fd = openSync(temporary, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      writeFileSync(fd, contents);
      closeSync(fd);
    } catch (error) {
      try {
        closeSync(fd);
      } catch {
        // closed already: the write succeeded and the close failed
      }
      unlinkSync(temporary);
      throw error;
    }
    return temporary;
  }
}

/**
 * Publishes `temporary` as `target`: a `rename` with `overwrite`, otherwise a hard link, which
 * fails if `target` appeared in the meantime (no check-then-write race). Where hard links are not
 * supported, an existence check and a `rename`.
 */
function publish(temporary: string, target: string, overwrite: boolean, locale: Locale): void {
  if (overwrite) {
    renameSync(temporary, target);
    return;
  }
  try {
    linkSync(temporary, target);
    unlinkSync(temporary);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Error(messages(locale).cli.exportTargetExists(target));
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS') throw error;
    if (existsSync(target)) throw new Error(messages(locale).cli.exportTargetExists(target));
    renameSync(temporary, target);
  }
}

/** The folders of a project folder's layout (RM-01 § 1). */
const PROJECT_FOLDERS = new Set(['analysis', 'attachments', 'catalog', 'dashboards', 'maps', 'processes', 'records', 'runs']);

/**
 * `true` when `target` exists and is a file of the project folder `folder`. The folders above it are
 * compared by device and inode, so no spelling of the path gets around it.
 */
function isProjectFile(target: string, folder: { readonly dev: number; readonly ino: number }): boolean {
  if (!existsSync(target)) return false;
  const parts = [basename(target).toLowerCase()];
  for (let path = realpathSync(dirname(target)); ; path = dirname(path)) {
    const info = statSync(path);
    if (info.dev === folder.dev && info.ino === folder.ino) break;
    if (dirname(path) === path) return false;
    parts.unshift(basename(path).toLowerCase());
  }
  const first = parts[0]!;
  if (parts.length > 1) return PROJECT_FOLDERS.has(first);
  return first === 'lila-project.json' || first === 'model.bpmn' || first.endsWith('.scenario.json');
}

/**
 * Refuses `target` when it is the file the export was read from (QA of #552): with `overwrite`,
 * an export to the project's own path would replace the `.lila` with an SVG or a document. An
 * existing target is compared by device and inode, which also catches another spelling on a
 * case-insensitive disk, a hard link and a symlink; a missing one by its real path.
 */
function assertNotSource(target: string, source: string | undefined, locale: Locale): void {
  if (source === undefined) return;
  let origin: Stats;
  try {
    origin = statSync(source);
  } catch {
    return;
  }
  // A project folder (#745): none of its files is a destination.
  if (origin.isDirectory() && isProjectFile(target, origin)) throw new Error(messages(locale).cli.exportTargetInProject(target));
  let same: boolean;
  try {
    const info = statSync(target);
    same = info.dev === origin.dev && info.ino === origin.ino;
  } catch {
    try {
      same = join(realpathSync(dirname(target)), basename(target)) === realpathSync(source);
    } catch {
      same = false;
    }
  }
  if (same) throw new Error(messages(locale).cli.exportTargetIsSource(target));
}

/** Options of `writeExportFile`/`writeExportDirectory`. */
export interface WriteExportOptions {
  /** Replace an existing file. */
  readonly overwrite?: boolean | undefined;
  /** The file the export was read from: never written over, `overwrite` or not. */
  readonly source?: string | undefined;
  readonly locale?: Locale | undefined;
}

/** The refusals of `writeExportFile` about what is at `target` now, writing nothing. */
export function assertExportTarget(target: string, options: WriteExportOptions): void {
  assertWritable(target, options, options.locale ?? 'en');
}

function assertWritable(target: string, options: WriteExportOptions, locale: Locale): void {
  assertNotSource(target, options.source, locale);
  if (!existsSync(target)) return;
  const overwrite = options.overwrite === true;
  if (lstatSync(target).isDirectory()) throw new Error(messages(locale).cli.cannotWrite(target));
  if (!overwrite) throw new Error(messages(locale).cli.exportTargetExists(target));
}

/** Writes one export file atomically; refused if it exists, unless `overwrite`. Returns its absolute path. */
export function writeExportFile(file: string, contents: string | Uint8Array, options: WriteExportOptions = {}): string {
  return stageExportFile(file, contents, options).publish();
}

/** `writeExportFile` in two steps, for a caller that must look at its lock between them (#1340). */
export function stageExportFile(
  file: string,
  contents: string | Uint8Array,
  options: WriteExportOptions = {},
): { readonly publish: () => string; readonly discard: () => void } {
  const locale = options.locale ?? 'en';
  const overwrite = options.overwrite === true;
  // `out/` names a directory; resolving it would silently drop the slash and write a file there.
  if (/[\\/]$/.test(file)) throw new Error(messages(locale).cli.exportFileNeeded(file));
  const target = absolute(file);
  assertWritable(target, options, locale);
  mkdirSync(dirname(target), { recursive: true });
  const temporary = stage(target, contents);
  const discard = (): void => {
    try {
      unlinkSync(temporary);
    } catch {
      // published, or already gone
    }
  };
  return {
    publish: () => {
      try {
        publish(temporary, target, overwrite, locale);
      } catch (error) {
        discard();
        throw error;
      }
      return target;
    },
    discard,
  };
}

/** Whether two paths name one file: the same real path, or the same device and inode (a hard link, a case variant). */
function sameTarget(a: string, b: string): boolean {
  if (comparablePath(a) === comparablePath(b)) return true;
  if (!existsSync(a) || !existsSync(b)) return false;
  const [one, other] = [statSync(a), statSync(b)];
  return one.dev === other.dev && one.ino === other.ino;
}

/**
 * Several files the caller names: every conflict is reported, and every file staged, before the
 * first one is published, so a path that cannot be written leaves no half result.
 */
export function writeExportFiles(files: readonly (readonly [string, string | Uint8Array])[], options: WriteExportOptions = {}): string[] {
  const locale = options.locale ?? 'en';
  const targets = files.map(([file]) => absolute(file));
  targets.forEach((target, at) => {
    const [file] = files[at]!;
    if (/[\\/]$/.test(file)) throw new Error(messages(locale).cli.exportFileNeeded(file));
    // With `overwrite` too: the later file would replace the earlier one.
    if (targets.slice(0, at).some((earlier) => sameTarget(earlier, target))) throw new Error(messages(locale).cli.exportSameTarget(target));
    assertWritable(target, options, locale);
  });
  const staged: string[] = [];
  const written: string[] = [];
  let target = '';
  try {
    for (const [at, [, contents]] of files.entries()) {
      target = targets[at]!;
      mkdirSync(dirname(target), { recursive: true });
      staged.push(stage(target, contents));
    }
    for (const [at, temporary] of staged.entries()) {
      target = targets[at]!;
      publish(temporary, target, options.overwrite === true, locale);
      written.push(target);
    }
  } catch (error) {
    for (const temporary of staged) {
      try {
        unlinkSync(temporary);
      } catch {
        // published, or already gone
      }
    }
    throw writeFailure(error, target, written, locale);
  }
  return written;
}

/** A failure of the system while writing `target`, in the caller's words, with what was written before it. */
function writeFailure(error: unknown, target: string, written: readonly string[], locale: Locale): unknown {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === undefined && written.length === 0) return error;
  const C = messages(locale).cli;
  let message = (error as Error).message;
  if (code === 'ENOTDIR' || code === 'EEXIST') {
    let parent = dirname(target);
    while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
    message = C.exportNotDirectory(parent);
  } else if (code !== undefined) {
    message = existsSync(target) && lstatSync(target).isDirectory() ? C.cannotWrite(target) : C.exportWriteFailed(target, code);
  }
  return new Error(written.length === 0 ? message : `${message} ${C.exportAlreadyWritten(written.join(', '))}`);
}

/**
 * Writes several files into `directory` (the CSV export): every conflict is reported before the
 * first file is written, then each file is published atomically. Returns their absolute paths.
 */
export function writeExportDirectory(
  directory: string,
  files: Readonly<Record<string, string | Uint8Array>>,
  options: WriteExportOptions = {},
): string[] {
  const locale = options.locale ?? 'en';
  const root = absolute(directory);
  if (existsSync(root) && !lstatSync(root).isDirectory()) throw new Error(messages(locale).cli.exportNotDirectory(root));
  const targets = Object.keys(files).map((name) => `${root}/${name}`);
  for (const target of targets) assertWritable(target, options, locale);
  return Object.entries(files).map(([name, contents]) => writeExportFile(`${root}/${name}`, contents, options));
}
