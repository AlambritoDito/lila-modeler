/**
 * Two versions of a process, or a version and its working draft (RM-09, `docs/VERSIONS.md` §§ 6.1,
 * 6.5, 6.6): the diagrams by `compareModels`, the scenarios as stored, by JSON pointer, and, apart,
 * the saved results of each side (§ 7). A stored run is of a version by what is simulated and by the
 * resolved scenario, never by revision; a doubt is not a match. Pure: no clock, the document is not
 * changed. Browser-safe: no `node:*`.
 */
import { compareModels, type ModelComparison, type Side } from '../bpmn/compare-models.js';
import { modelItems } from '../bpmn/model-items.js';
import { parseBpmn } from '../bpmn/parse.js';
import { compare, type CompareResult } from '../core/compare.js';
import { parseScenario, resolveExtends } from '../scenario.js';
import { runProblem } from './document.js';
import { parseProjectJson } from './json-bounds.js';
import { processesOf } from './repository.js';
import { isCurrentRun, lastSavedRun } from './runs.js';
import type { ProcessDocument, ProjectDocument, ScenarioDocument, StoredRun } from './types.js';
import { readVersion, sameValue, VersionError, type ReadVersionFile, type VersionIntegrity, type VersionState } from './versions.js';

export type ComparedSide =
  | { version: string; name: string; state: VersionState; integrity: VersionIntegrity }
  | { draft: true };

export interface ScenarioChange {
  name: string;
  change: 'added' | 'removed' | 'changed' | 'unreadable';
  /** With `changed`: the JSON pointers that differ, by code unit. */
  paths?: string[];
  /** With `unreadable`: the sides where the scenario could not be read. */
  sides?: Side[];
}

/** The saved run of each side for one scenario, and what `compare()` says of the two. */
export interface ScenarioResults {
  scenario: string;
  before: string | null;
  after: string | null;
  comparison?: CompareResult;
}

type Sides = { process: string; before: ComparedSide; after: ComparedSide };
type Unreadable = Extract<ModelComparison, { unreadable: unknown }>;
type Readable = Extract<ModelComparison, { items: unknown }>;

/** The JSON of § 6.6. */
export type VersionComparison = Sides & (Unreadable | (Readable & { scenarios: ScenarioChange[]; results?: ScenarioResults[] }));

interface SideRead {
  readonly info: ComparedSide;
  /** Absent: the content of the version is missing. */
  readonly model?: string;
  /** By entry name; `null` for a scenario that is there and could not be read. */
  readonly scenarios: ReadonlyMap<string, ScenarioDocument | null>;
}

const SCENARIO_SUFFIX = '.scenario.json';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A frozen scenario as the project reader takes a working one, or `null`. */
function scenarioOf(text: string): ScenarioDocument | null {
  try {
    const parsed = parseProjectJson(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function versionSide(document: ProjectDocument, read: ReadVersionFile, id: string): Promise<SideRead & { readonly process: string }> {
  // First: it refuses an unknown or unreadable card.
  const { integrity, content } = await readVersion(document, read, id);
  const card = document.versions!.find((held) => held.id === id)!;
  const info = { version: id, name: card.name, state: card.state, integrity };
  if (content === undefined) {
    return { process: card.process, info, scenarios: new Map(card.files.slice(1).map(({ name }) => [name, null])) };
  }
  const scenarios = new Map(Object.entries(content.scenarios).map(([name, text]) => [name, scenarioOf(text)]));
  return { process: card.process, info, model: content.model, scenarios };
}

/**
 * The working scenarios of `process` that opening the project left out: those `problems` names, in
 * its folder or, for the first process, at the root (a one-process layout, also after the document
 * became a repository), and the document does not hold.
 */
function leftOutScenarios(document: ProjectDocument, process: ProcessDocument): string[] {
  const first = processesOf(document)[0]!.slug === process.slug;
  const folder = `processes/${process.slug}/`;
  return (document.problems ?? []).flatMap(({ file, message }) => {
    // A repository keeps a stray file at its root as something it does not understand.
    const atRoot = first && !file.includes('/') && message !== 'not understood by this version; kept as is.';
    const name = file.startsWith(folder) ? file.slice(folder.length) : atRoot ? file : '';
    const scenario = !name.includes('/') && name.length > SCENARIO_SUFFIX.length && name.endsWith(SCENARIO_SUFFIX);
    return scenario && !Object.hasOwn(process.scenarios, name) ? [name] : [];
  });
}

function draftSide(document: ProjectDocument, process: ProcessDocument): SideRead {
  const scenarios = new Map<string, ScenarioDocument | null>(Object.entries(process.scenarios));
  for (const name of leftOutScenarios(document, process)) scenarios.set(name, null);
  return { info: { draft: true }, model: process.model.xml, scenarios };
}

/** What the pointers of one scenario may always take, and what each character of its keys adds. */
const POINTER_CHARS = 1_000_000;
const POINTER_CHARS_PER_KEY_CHAR = 8;

/** A place where two scenarios differ: its key, the place above it and the differences under it. */
interface Branch {
  readonly key: string;
  readonly up: Branch | null;
  readonly below: Branch[];
}

/** The length of `key` as a token of a JSON pointer, its `/` included. */
function tokenLength(key: string): number {
  return 1 + key.length + (key.match(/[~/]/g)?.length ?? 0);
}

function pointerOf(branch: Branch): string {
  const tokens: string[] = [];
  for (let at = branch; at.up !== null; at = at.up) tokens.push(at.key.replaceAll('~', '~0').replaceAll('/', '~1'));
  return `/${tokens.reverse().join('/')}`;
}

/**
 * The JSON pointers that differ between two scenarios (§ 6.5): a key on one side only gives its own,
 * a list is one value, and the order of keys does not count. Iterative.
 *
 * Each pointer repeats every key above it, so their total is bounded, in proportion to the keys:
 * from the top, level by level and by key, an object gives way to what differs under it while the
 * total stays within the bound, and otherwise its own pointer stands for all of it. No real
 * scenario comes near. The lengths are added up before any pointer is written.
 */
function pointers(before: ScenarioDocument, after: ScenarioDocument): string[] {
  const root: Branch = { key: '', up: null, below: [] };
  const pending: [Branch, Record<string, unknown>, Record<string, unknown>][] = [[root, before, after]];
  let keys = 0;
  while (pending.length > 0) {
    const [up, a, b] = pending.pop()!;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      keys += key.length + 1;
      const x = Object.hasOwn(a, key) ? a[key] : undefined;
      const y = Object.hasOwn(b, key) ? b[key] : undefined;
      if (isPlainObject(x) && isPlainObject(y)) pending.push([{ key, up, below: [] }, x, y]);
      else if (!sameValue(x, y)) {
        // Hang the difference, and every place above it that is not hanging yet.
        let at: Branch = { key, up, below: [] };
        while (at.up !== null && at.up.below.push(at) === 1) at = at.up;
      }
    }
  }

  let left = POINTER_CHARS + POINTER_CHARS_PER_KEY_CHAR * keys;
  const found: string[] = [];
  // Breadth first: the array grows while it is walked. The keys at the top are always listed.
  const listed: [Branch, number][] = [[root, 0]];
  for (const [branch, length] of listed) {
    const below = branch.below
      .sort((a, b) => (a.key < b.key ? -1 : 1))
      .map((child): [Branch, number] => [child, length + tokenLength(child.key)]);
    const cost = below.reduce((sum, [, childLength]) => sum + childLength, -length);
    if (below.length > 0 && (branch === root || cost <= left)) {
      if (branch !== root) left -= cost;
      for (const child of below) listed.push(child);
    } else if (branch !== root) found.push(pointerOf(branch));
  }
  return found.sort();
}

function scenarioChanges(before: SideRead, after: SideRead): ScenarioChange[] {
  const names = [...new Set([...before.scenarios.keys(), ...after.scenarios.keys()])].sort();
  return names.flatMap((name): ScenarioChange[] => {
    const was = before.scenarios.get(name);
    const is = after.scenarios.get(name);
    if (was === null || is === null) {
      const sides: Side[] = [...(was === null ? ['before' as const] : []), ...(is === null ? ['after' as const] : [])];
      return [{ name, change: 'unreadable', sides }];
    }
    if (was === undefined) return [{ name, change: 'added' }];
    if (is === undefined) return [{ name, change: 'removed' }];
    const paths = pointers(was, is);
    return paths.length > 0 ? [{ name, change: 'changed', paths }] : [];
  });
}

/** A scenario without `model`, as the text two of them are compared by (§ 7). */
function scenarioText(scenario: Readonly<Record<string, unknown>>): string {
  const { model: _model, ...rest } = scenario;
  return JSON.stringify(rest);
}

/** Of `runs`, the one `lastSavedRun` picks. */
function pick(process: ProcessDocument, runs: readonly StoredRun[]): StoredRun | null {
  return lastSavedRun({ ...process, runs })?.run ?? null;
}

/** The current run of the working scenario `name`, as Results takes it. */
function currentRun(process: ProcessDocument, name: string): StoredRun | null {
  return pick(
    process,
    process.runs.filter(
      (run) => run.scenarioName === name && runProblem(run) === null && isCurrentRun(run, process.model.revision, process.scenarioRevisions),
    ),
  );
}

/** What the engine simulates from a model, as text, and the ids of its nodes; `null` when it cannot be read. */
type Simulated = Promise<{ ir: string; nodes: string[] } | null>;

/** `parseBpmn` by the element ids its scenarios name, which is all it takes from them, then by text. */
type ParseCache = Map<string, Map<string, Simulated>>;

/**
 * The run of each scenario of the version `side` (§ 7): the engine simulates the same thing from the
 * run's model and from the version's, its elements are those, and it ran the version's scenario.
 */
async function runsOfVersion(
  process: ProcessDocument | undefined,
  side: SideRead,
  cache: ParseCache = new Map(),
): Promise<Map<string, StoredRun | null>> {
  const found = new Map<string, StoredRun | null>([...side.scenarios.keys()].map((name) => [name, null]));
  const scenarios = [...side.scenarios.values()];
  // With one scenario unread, which process the version simulates is in doubt.
  if (process === undefined || side.model === undefined || scenarios.includes(null)) return found;

  const named = scenarios.flatMap((scenario) => {
    const elements = scenario?.['elements'];
    return typeof elements === 'object' && elements !== null ? Object.keys(elements) : [];
  });
  const targets = JSON.stringify([...new Set(named)].sort());
  const parsed = cache.get(targets) ?? new Map<string, Simulated>();
  cache.set(targets, parsed);
  const simulated = (xml: string): Simulated => {
    let result = parsed.get(xml);
    if (result === undefined) {
      result = parseBpmn(xml, { scenarios }).then(
        ({ ir: { source: _source, ...ir } }) => ({ ir: JSON.stringify(ir), nodes: Object.keys(ir.nodes) }),
        () => null,
      );
      parsed.set(xml, result);
    }
    return result;
  };

  for (const name of found.keys()) {
    const runs = process.runs.filter((run) => run.scenarioName === name && runProblem(run) === null);
    if (runs.length === 0) continue;
    let expected: string;
    try {
      const resolved = parseScenario(resolveExtends(name, (path) => side.scenarios.get(path)));
      if (!resolved.success) continue;
      expected = scenarioText(resolved.data);
    } catch {
      continue;
    }
    const version = await simulated(side.model);
    if (version === null) break;
    const matching: StoredRun[] = [];
    for (const run of runs) {
      let ran: string;
      try {
        ran = scenarioText(run.inputs.scenario);
      } catch {
        continue;
      }
      if (ran !== expected) continue;
      const elements = run.result.elements;
      const same =
        (await simulated(run.inputs.xml))?.ir === version.ir &&
        Object.keys(elements).length === version.nodes.length &&
        version.nodes.every((id) => Object.hasOwn(elements, id));
      if (same) matching.push(run);
    }
    found.set(name, pick(process, matching));
  }
  return found;
}

/**
 * The stored run of version `id` for each of its scenarios, by entry name, or `null` (§ 7). The runs
 * of a deleted process went with it.
 */
export async function versionRuns(document: ProjectDocument, read: ReadVersionFile, id: string): Promise<Record<string, StoredRun | null>> {
  const side = await versionSide(document, read, id);
  const runs = await runsOfVersion(processesOf(document).find((p) => p.id === side.process), side);
  const result = Object.create(null) as Record<string, StoredRun | null>;
  for (const [name, run] of runs) result[name] = run;
  return result;
}

/** One entry per scenario on both sides, by name. */
async function scenarioResults(process: ProcessDocument | undefined, before: SideRead, after: SideRead): Promise<ScenarioResults[]> {
  const cache: ParseCache = new Map();
  const runsOf = async (side: SideRead): Promise<(name: string) => StoredRun | null> => {
    if ('draft' in side.info) return (name) => (side.scenarios.get(name) === null ? null : currentRun(process!, name));
    const runs = await runsOfVersion(process, side, cache);
    return (name) => runs.get(name) ?? null;
  };
  const [was, is] = [await runsOf(before), await runsOf(after)];
  const names = [...before.scenarios.keys()].filter((name) => after.scenarios.has(name)).sort();
  return names.map((scenario) => {
    const [a, b] = [was(scenario), is(scenario)];
    return {
      scenario,
      before: a?.id ?? null,
      after: b?.id ?? null,
      ...(a === null || b === null ? {} : { comparison: compare([a.result, b.result]) }),
    };
  });
}

/**
 * What changed from `before` to `after`, the ids of two versions of one process; `null` is its
 * working draft. The sides are taken in the order given. `document.problems` must hold what opening
 * the project reported (`readProjectFolder` returns it apart): a scenario left out is known by it.
 */
export async function compareVersions(
  document: ProjectDocument,
  read: ReadVersionFile,
  before: string | null,
  after: string | null,
  options: { results?: boolean } = {},
): Promise<VersionComparison> {
  const was = before === null ? null : await versionSide(document, read, before);
  const is = after === null ? null : await versionSide(document, read, after);
  const id = (was ?? is)?.process;
  if (id === undefined) throw new RangeError('compareVersions takes at least one version.');
  const process = processesOf(document).find((p) => p.id === id);
  if ((was === null || is === null) && process === undefined) throw new VersionError('no-process', id);
  if (was !== null && is !== null && was.process !== is.process) throw new VersionError('other-process');

  const left = was ?? draftSide(document, process!);
  const right = is ?? draftSide(document, process!);
  const sides: Sides = { process: id, before: left.info, after: right.info };

  if (left.model === undefined || right.model === undefined) {
    const unreadable: Unreadable['unreadable'] = [];
    for (const [side, { model }] of [['before', left], ['after', right]] as const) {
      if (model === undefined) unreadable.push({ side, reason: 'content-missing' });
      else {
        const found = await modelItems(model);
        if ('reason' in found) unreadable.push({ side, reason: found.reason });
      }
    }
    return { ...sides, unreadable };
  }

  const models = await compareModels(left.model, right.model);
  if ('unreadable' in models) return { ...sides, ...models };
  return {
    ...sides,
    ...models,
    scenarios: scenarioChanges(left, right),
    ...(options.results === true ? { results: await scenarioResults(process, left, right) } : {}),
  };
}
