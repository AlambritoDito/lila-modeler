/**
 * Stored runs (#538): the one definition of what a run saved in a project is and when it is
 * current, shared by the app (`apps/web/src/App.tsx`, which stores a run after each simulation)
 * and by agents (`lila run --save`, `run_simulation` with `saveRun`), so the two cannot drift.
 * Browser-safe: no `node:*`.
 *
 * There is no retention rule: the app keeps every run in the project (only the in-memory event
 * logs are capped, at ten), so these helpers append and never drop one.
 */
import type { RunResult } from '../core/result.js';
import { resolveScenarioPath } from '../scenario.js';
import { processesOf, withProcesses } from './repository.js';
import type { ProcessDocument, ProjectDocument, StoredRun } from './types.js';

export interface StoredRunInput {
  readonly id: string;
  /** The scenario's entry name in the process (`as-is.scenario.json`). */
  readonly scenarioName: string;
  readonly result: RunResult;
  /** The model XML that ran. */
  readonly xml: string;
  /** The resolved scenario that ran (with `model` and `run`), as plain JSON. */
  readonly scenario: Readonly<Record<string, unknown>>;
  /** The model and scenario revisions the run was taken on. */
  readonly modelRevision: number;
  readonly scenarioRevision: number;
  /** When the run is saved (`new Date().toISOString()`). The caller's clock: the engine has none. */
  readonly savedAt?: string | undefined;
}

/** A run as the project stores it. */
export function storedRun(input: StoredRunInput): StoredRun {
  return {
    id: input.id,
    scenarioName: input.scenarioName,
    ...(input.savedAt === undefined ? {} : { savedAt: input.savedAt }),
    result: input.result,
    inputs: {
      modelRevision: input.modelRevision,
      scenarioRevision: input.scenarioRevision,
      xml: input.xml,
      scenario: input.scenario as StoredRun['inputs']['scenario'],
    },
  };
}

/**
 * Whether `run` is of the model and scenario as they are now: the run the app shows for its
 * scenario. A run of an older revision of either is stale.
 */
export function isCurrentRun(
  run: StoredRun,
  modelRevision: number,
  scenarioRevisions: Readonly<Record<string, number>>,
): boolean {
  return run.inputs.modelRevision === modelRevision && run.inputs.scenarioRevision === revisionOf(scenarioRevisions, run.scenarioName);
}

/**
 * `revisions` after a write of the scenarios `written` (entry names): they and every scenario that
 * extends one of them, directly or not, go up by one each (#952), so the stored runs of the
 * inherited values stop being current. The one rule of the app and the engine writers. A cycle in
 * `extends` or a missing parent ends the walk; it is iterative and linear in `scenarios`.
 */
export function nextScenarioRevisions(
  written: Iterable<string>,
  scenarios: ProcessDocument['scenarios'],
  revisions: Readonly<Record<string, number>>,
): Record<string, number> {
  const children = new Map<string, string[]>();
  for (const [name, scenario] of Object.entries(scenarios)) {
    const parent: unknown = scenario['extends'];
    if (typeof parent !== 'string') continue;
    const path = resolveScenarioPath(name, parent);
    const siblings = children.get(path);
    if (siblings === undefined) children.set(path, [name]);
    else siblings.push(name);
  }
  // A `Set` visits what is added while it is walked, and nothing twice.
  const affected = new Set(written);
  for (const name of affected) for (const child of children.get(name) ?? []) affected.add(child);
  return { ...revisions, ...Object.fromEntries([...affected].map((name) => [name, revisionOf(revisions, name) + 1])) };
}

/** Own properties only: a scenario may be called `constructor` (#762). */
function revisionOf(revisions: Readonly<Record<string, number>>, name: string): number {
  return Object.hasOwn(revisions, name) ? revisions[name]! : 0;
}

/** The one form of `savedAt` that dates a run: UTC, ending in `Z`. */
const SAVED_AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** The instant `value` writes in that form, or `undefined` (also the form of a version's `createdAt`, VERSIONS § 2.2). */
export function instantOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !SAVED_AT.test(value)) return undefined;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : undefined;
}

/** The instant `run` was saved, or `undefined` for an undated run (the value may be anything). */
function savedInstant(run: StoredRun): number | undefined {
  return instantOf(run.savedAt);
}

/** Whether `a` comes after `b` in code point order. */
function after(a: string, b: string): boolean {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    if (x[i] !== y[i]) return x[i]!.codePointAt(0)! > y[i]!.codePointAt(0)!;
  }
  return x.length > y.length;
}

/** What `lastSavedRun` reads of a process. */
export type RunsOfProcess = Pick<ProcessDocument, 'runs' | 'scenarios' | 'scenarioRevisions'> & {
  readonly model: Pick<ProcessDocument['model'], 'revision'>;
};

export interface LastSavedRun {
  readonly run: StoredRun;
  /** The run's `savedAt`; absent when it is undated. */
  readonly savedAt?: string;
  /** The model has a newer (or other) revision than the one the run was taken on. */
  readonly modelChanged: boolean;
  /** Its scenario was edited or removed since. */
  readonly scenarioChanged: boolean;
  /** Runs of the process without a usable date. */
  readonly undated: number;
}

/**
 * The last saved run of a process (#924), or `null` with no runs. The order of `runs` does not
 * count (an archive stores them by id): the latest `savedAt` instant wins and a dated run beats
 * every undated one. With no dated run, a current run (`isCurrentRun`) beats a stale one. Every
 * remaining tie goes to the largest id in code point order, which is what a reopened archive
 * without dates has always shown.
 *
 * Known limits: a model edited and then undone is reported as changed (the revision only goes up),
 * and a `model.bpmn` edited by hand in a folder project without raising the revision is not
 * detected.
 */
export function lastSavedRun(process: RunsOfProcess): LastSavedRun | null {
  let best: StoredRun | undefined;
  // A dated run ranks by its instant; an undated one below them all, current before stale.
  let bestDated = false;
  let bestRank = 0;
  let undated = 0;
  for (const run of process.runs) {
    const instant = savedInstant(run);
    const dated = instant !== undefined;
    if (!dated) undated++;
    const rank = instant ?? Number(isCurrentRun(run, process.model.revision, process.scenarioRevisions));
    const wins =
      best === undefined ||
      (dated !== bestDated ? dated : rank !== bestRank ? rank > bestRank : after(run.id, best.id));
    if (wins) [best, bestDated, bestRank] = [run, dated, rank];
  }
  if (best === undefined) return null;
  const name = best.scenarioName;
  return {
    run: best,
    ...(bestDated ? { savedAt: best.savedAt! } : {}),
    modelChanged: best.inputs.modelRevision !== process.model.revision,
    scenarioChanged:
      !Object.hasOwn(process.scenarios, name) || best.inputs.scenarioRevision !== revisionOf(process.scenarioRevisions, name),
    undated,
  };
}

/** `document` with `run` appended to the runs of its process `slug`; every other part unchanged. */
export function withStoredRun(document: ProjectDocument, slug: string, run: StoredRun): ProjectDocument {
  const processes = processesOf(document);
  if (!processes.some((p) => p.slug === slug)) throw new RangeError(`no process "${slug}" in the project.`);
  return withProcesses(
    document,
    processes.map((p): ProcessDocument => (p.slug === slug ? { ...p, runs: [...p.runs, run] } : p)),
  );
}
