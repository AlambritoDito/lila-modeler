/**
 * Renaming and deleting the processes and scenarios of a `.lila` (#634): what `rename_process`,
 * `delete_process`, `rename_scenario` and `delete_scenario` (MCP) and `lila process rename|delete`
 * and `lila scenario rename|delete` (CLI) do. Both are thin layers over these four functions.
 *
 * The renames and the last-process rule follow the app (`App.tsx` `renombrarProceso`/`borrarProceso`,
 * `SelectorEscenario.tsx`); the app has no scenario delete, and the `calledElement` and `extends`
 * refusals are this module's own (#634), so a delete never leaves a dangling reference:
 *
 * - A process is renamed by its `name`; its slug never changes. A one-process project has no
 *   process name of its own (it is written as version 1, named after the project), so a rename is
 *   refused there.
 * - The last process cannot be deleted, and neither can one that a call activity of another process
 *   names in its `calledElement`. Its scenarios and runs go with it. One that map nodes target is
 *   refused with a code unless `removeReferences`, which turns those nodes into placeholders in
 *   the same write (RM-02 § 7.3, #778). The `role.poolLinks` that name it are removed in that
 *   write too (RM-03 § 7, #96). Deleting down to one process
 *   writes a version 1 archive (`withProcesses`).
 * - A scenario is renamed by its `"name"`; its entry stays. Its revision goes up, and so do those
 *   of the scenarios that extend it, as in the app (`nextScenarioRevisions`). A name another
 *   scenario of the process already answers to is refused: `findLilaScenario` would no longer find
 *   one scenario by it.
 * - The last scenario of a process cannot be deleted, and neither can one other scenarios extend.
 *   Its runs and its revision go with it.
 *
 * Every refusal throws before anything is written. Every write goes through `writeLilaProject`
 * (atomic, under the cross-process lock, refused when the file changed since it was read); every
 * other process is carried through unchanged, and nothing is written on a dry run.
 */
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { mapUseKeys, processMapUses } from '../project/map-ops.js';
import { callActivitiesOf, detachProcess, MapError, nextScenarioRevisions, processesOf, processIds, withoutPoolLinksTo, withProcesses, type ProcessDocument, type ProjectDocument } from '../project/index.js';
import { resolveScenarioPath } from '../scenario.js';
import { deleteProcessVersions } from '../project/version-ops.js';
import { hasVersions, unreadCards } from '../project/version-uses.js';
import { deleteQualityLines, deleteQualityNumbers } from './quality.js';
import { printableVersionText } from './versions.js';
import { assertModelBytesKept, findLilaScenario, lilaWritten, openLilaProcess, writeLilaProject, type LilaProcess } from './input.js';
import { MAP_CODES } from './lilaFile.js';
import { BASE_SCENARIO } from './outline.js';

interface ManageTarget {
  /** Path to the `.lila`; it must exist. */
  readonly file: string;
  readonly dryRun?: boolean | undefined;
  readonly locale?: Locale | undefined;
}

/** What every operation returns. */
interface ManageResult {
  /** Absolute path of the `.lila`, `/`-separated. */
  readonly file: string;
  readonly dryRun: boolean;
  /** `true` when the `.lila` was saved. */
  readonly written: boolean;
  /** One line for a person: what was (or would be) done. */
  readonly summary: string;
  readonly notes: readonly string[];
}

export interface RenameLilaProcessRequest extends ManageTarget {
  /** Slug of the process. */
  readonly process: string;
  readonly name: string;
}

export interface RenameLilaProcessResult extends ManageResult {
  /** Slug of the process; a rename never changes it. */
  readonly process: string;
  readonly before: string;
  readonly after: string;
}

export interface DeleteLilaProcessRequest extends ManageTarget {
  /** Slug of the process. */
  readonly process: string;
  /**
   * Delete it even when map nodes target it: they become placeholders in the same write (RM-02
   * § 7.3). Never overrides the refusal for call activities.
   */
  readonly removeReferences?: boolean | undefined;
  /** Delete its versions too, released ones included; without it they stay (RM-09 § 3.4). */
  readonly deleteVersions?: boolean | undefined;
}

export interface DeleteLilaProcessResult extends ManageResult {
  /** Slug of the deleted process. */
  readonly process: string;
  readonly name: string;
  /** The scenario entries that went with it. */
  readonly removedScenarios: readonly string[];
  /** The ids of the stored runs that went with it. */
  readonly removedRuns: readonly string[];
  /** Every slug of the project after the write (or, on a dry run, after it would be), in tab order. */
  readonly slugs: readonly string[];
  /** The map nodes that became (or, on a dry run, would become) placeholders, as `<map id>/<node id>`. */
  readonly detached: readonly string[];
  /** The roles that lost (or would lose) a resource pool link to it, as `role/<id>`; absent when none. */
  readonly updatedRoles?: readonly string[];
  /** The versions of the process, by id: kept, or with `deleteVersions` deleted. Only when the project has a version. */
  readonly keptVersions?: readonly string[];
  readonly deletedVersions?: readonly string[];
  /** Cards that could not be read, which stay: nothing says of which process they are. Only when there are some. */
  readonly unreadableVersions?: readonly string[];
  /** How many quality records name the process or, with `deleteVersions`, one of its versions (RM-10 § 5.3); absent when none. */
  readonly qualityUses?: number;
  /** The record files that could not be read, which are not in `qualityUses`; absent when none. */
  readonly unreadableRecords?: number;
}

export interface RenameLilaScenarioRequest extends ManageTarget {
  /** Slug of the process; implicit when the `.lila` holds one. */
  readonly process?: string | undefined;
  /** The scenario: its entry name (with or without `.scenario.json`) or its `"name"`. */
  readonly scenario: string;
  readonly name: string;
}

export interface RenameLilaScenarioResult extends ManageResult {
  /** Slug of the process, as it is in the file after the write (on a dry run, as it is now). */
  readonly process: string;
  /** The entry name; a rename never changes it. */
  readonly entry: string;
  /** Its `"name"` before, or `null` when it had none. */
  readonly before: string | null;
  readonly after: string;
  /** Its revision after the write. */
  readonly revision: number;
}

export interface DeleteLilaScenarioRequest extends ManageTarget {
  /** Slug of the process; implicit when the `.lila` holds one. */
  readonly process?: string | undefined;
  /** The scenario: its entry name (with or without `.scenario.json`) or its `"name"`. */
  readonly scenario: string;
}

export interface DeleteLilaScenarioResult extends ManageResult {
  /** Slug of the process, as it is in the file after the write (on a dry run, as it is now). */
  readonly process: string;
  readonly entry: string;
  /** The ids of the stored runs of the scenario, removed with it. */
  readonly removedRuns: readonly string[];
}

/** The name, trimmed; an empty one is refused. */
function newName(name: string, locale: Locale): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') throw new Error(agentToolMessages(locale).manageEmptyName());
  return trimmed;
}

/** `input`'s project with `process` replaced by `change(process)`; the other processes unchanged. */
function withProcess(input: LilaProcess, change: (process: ProcessDocument) => ProcessDocument): ProjectDocument {
  return withProcesses(
    input.document,
    processesOf(input.document).map((p) => (p.slug === input.process.slug ? change(p) : p)),
  );
}

/** Writes `next` unless `dryRun`; returns the slug of `input`'s process in the file after it. */
async function save(input: LilaProcess, next: ProjectDocument, dryRun: boolean, locale: Locale): Promise<string> {
  // #613: a one-process version 2 archive is written as version 1, and its slug follows its name.
  // A dry run reports the slug as it is now, as `edit_process` and `import_scenario_sheet` do.
  // #1311: it refuses what the write would refuse.
  if (dryRun) {
    assertModelBytesKept(input, next, locale);
    return input.process.slug;
  }
  return lilaWritten(input, await writeLilaProject(input, next, locale)).slug;
}

/** Renames a process of `file` (see the header). Throws, writing nothing, on a refusal. */
export async function renameLilaProcess(request: RenameLilaProcessRequest): Promise<RenameLilaProcessResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const dryRun = request.dryRun === true;
  const input = await openLilaProcess(request.file, { process: request.process, locale });
  if (input.slugs.length < 2) throw new Error(T.manageSingleProcess(input.file));
  const after = newName(request.name, locale);
  const before = input.process.name;
  const changed = after !== before;
  if (changed) await save(input, withProcess(input, (p) => ({ ...p, name: after })), dryRun, locale);
  return {
    file: input.file,
    dryRun,
    written: changed && !dryRun,
    process: input.process.slug,
    before,
    after,
    summary: changed ? T.processRenamed(dryRun, input.process.slug, before, after, input.file) : T.manageNoChange(),
    notes: [],
  };
}

/**
 * The call activities of `xml` whose `calledElement` is one of `ids`, as `id (name)`: a
 * `tns:Process_B` names `Process_B`, as on the app's double-click.
 */
function callersOf(xml: string, ids: readonly string[]): string[] {
  return callActivitiesOf(xml)
    .filter(({ calledElement: target }) => target !== '' && (ids.includes(target) || ids.includes(target.slice(target.lastIndexOf(':') + 1))))
    .map(({ element, name }) => (name === undefined ? element : `${element} (${name})`));
}

/** Deletes a process of `file` with its scenarios and runs (see the header). Throws, writing nothing, on a refusal. */
export async function deleteLilaProcess(request: DeleteLilaProcessRequest): Promise<DeleteLilaProcessResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const dryRun = request.dryRun === true;
  // #1042: a folder is named as such, not as the `EISDIR` of reading it.
  const path = resolve(request.file).replaceAll('\\', '/');
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() === true) throw new Error(messages(locale).cli.processNotLila(path));
  const input = await openLilaProcess(request.file, { process: request.process, locale });
  const deleted = input.process;
  if (input.slugs.length < 2) throw new Error(T.manageLastProcess(deleted.slug, input.file));
  const all = processesOf(input.document);
  const ids = processIds(deleted.model.xml);
  const callers = all
    .filter((p) => p.slug !== deleted.slug)
    .flatMap((p) => callersOf(p.model.xml, ids).map((caller) => `${p.slug}/${caller}`));
  if (callers.length > 0) throw new Error(T.manageProcessCalled(deleted.slug, callers.join(', ')));
  // #725: the scenarios and runs it could not read are kept as they are; deleting would lose them.
  const prefix = `processes/${deleted.slug}/`;
  const unreadable = (input.document.problems ?? [])
    .filter((p) => p.encoding === undefined) // #1361: that one was read
    .map((p) => p.file)
    .filter((file) => file.startsWith(prefix) && /^(?:[^/]+\.scenario\.json|runs\/[^/]+\.result\.json)$/.test(file.slice(prefix.length)));
  if (unreadable.length > 0) throw new Error(T.manageProcessHoldsUnreadable(deleted.slug, unreadable.join(', ')));
  // RM-02 § 7.3: the map nodes that target it are refused, or with `removeReferences` detached in the same write.
  // The refusal comes from the uses alone: a map that would pass 2 MiB once detached is still in use (#1047).
  if (deleted.id !== undefined && request.removeReferences !== true) {
    const keys = mapUseKeys(processMapUses(input.document, deleted.id));
    if (keys.length > 0) {
      const code = MAP_CODES['LILA-PROCESS-IN-USE']!;
      const uses = keys.length > 20 ? `${keys.slice(0, 20).join(', ')} (+${keys.length - 20})` : keys.join(', ');
      throw Object.assign(new Error(`${code}: ${T.manageProcessOnMaps(deleted.slug, keys.length, uses)}`), { code, uses: keys });
    }
  }
  let detachment: { document: ProjectDocument; detached: readonly string[] } = { document: input.document, detached: [] };
  try {
    if (deleted.id !== undefined) detachment = detachProcess(input.document, deleted.id);
  } catch (error) {
    // Placeholders only add a name, so the one way a detached map cannot be written is its size.
    if (!(error instanceof MapError) || error.code !== 'LILA-MAP-INVALID') throw error;
    throw new MapError(error.code, T.manageDetachedMapTooLarge(deleted.slug, error.details.map!), error.details);
  }
  const { document: detachedDocument, detached } = detachment;
  // RM-03 § 7: the role links that name it go in the same write, after every refusal above.
  const { document: cleaned, updated: updatedRoles } =
    deleted.id === undefined ? { document: detachedDocument, updated: [] } : withoutPoolLinksTo(detachedDocument, deleted.id);
  const rest = all.filter((p) => p.slug !== deleted.slug);
  // After every refusal: a refusal deletes no version.
  const versions = deleted.id === undefined || !hasVersions(input.document) ? undefined : deleteProcessVersions(cleaned, deleted.id);
  const without = request.deleteVersions === true && versions !== undefined ? versions.document : cleaned;
  const unread = versions === undefined ? [] : unreadCards(input.document);
  const next = withProcesses(without, rest);
  const quality = deleteQualityNumbers(input.document, {
    process: deleted.id,
    versions: request.deleteVersions === true ? versions?.deleted : undefined,
  });
  // Written with the survivor's slug (`repository`; the bytes are the same version 1 archive), so
  // the entries it kept as is move to the root with it (#725, `encodeLila`).
  if (dryRun) assertModelBytesKept(input, withProcesses(without, rest, { repository: true }), locale);
  else await writeLilaProject(input, withProcesses(without, rest, { repository: true }), locale);
  // Down to one process the project is version 1, whose process is named after the project.
  const slugs = processesOf(next).map((p) => p.slug);
  const removedScenarios = Object.keys(deleted.scenarios).sort();
  const removedRuns = deleted.runs.map((run) => run.id);
  return {
    file: input.file,
    dryRun,
    written: !dryRun,
    process: deleted.slug,
    name: deleted.name,
    removedScenarios,
    removedRuns,
    slugs,
    detached,
    ...(updatedRoles.length > 0 ? { updatedRoles } : {}),
    ...(versions === undefined ? {} : request.deleteVersions === true ? { deletedVersions: versions.deleted } : { keptVersions: versions.deleted }),
    ...(unread.length > 0 ? { unreadableVersions: unread } : {}),
    ...quality,
    summary: T.processDeleted(dryRun, deleted.slug, deleted.name, input.file, removedScenarios.length, removedRuns.length),
    notes: [
      ...(detached.length > 0 ? [T.manageDetachedNodes(dryRun, detached.length)] : []),
      ...(updatedRoles.length > 0 ? [T.manageUpdatedRoles(dryRun, updatedRoles.length)] : []),
      ...(versions === undefined || versions.deleted.length === 0
        ? []
        : [T.manageVersions(dryRun, versions.deleted.length, request.deleteVersions === true)]),
      // A file name may hold control characters.
      ...(unread.length > 0 ? [T.manageVersionsUnread(unread.length, printableVersionText(unread.join(', ')))] : []),
      ...deleteQualityLines(quality, locale),
      ...(rest.length === 1 ? [T.manageOneProcessLeft(rest[0]!.name, slugs[0]!)] : []),
    ],
  };
}

/** The scenarios of `scenarios` whose `extends` is `entry`. */
function childrenOf(scenarios: ProcessDocument['scenarios'], entry: string): string[] {
  return Object.keys(scenarios)
    .sort()
    .filter((name) => {
      const parent = scenarios[name]?.['extends'];
      return name !== entry && typeof parent === 'string' && resolveScenarioPath(name, parent) === entry;
    });
}

/** Renames a scenario of a process of `file` (see the header). Throws, writing nothing, on a refusal. */
export async function renameLilaScenario(request: RenameLilaScenarioRequest): Promise<RenameLilaScenarioResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const dryRun = request.dryRun === true;
  const input = await openLilaProcess(request.file, { process: request.process, locale });
  const entry = findLilaScenario(input, request.scenario, locale);
  const after = newName(request.name, locale);
  const { scenarios, scenarioRevisions } = input.process;
  const own = scenarios[entry]!['name'];
  const before = typeof own === 'string' ? own : null;
  const changed = after !== before;
  // Any other scenario `findLilaScenario` would find by this name: by its entry, or by its "name".
  const other = Object.keys(scenarios)
    .sort()
    .find((name) => name !== entry && (name === after || name === `${after}.scenario.json` || scenarios[name]?.['name'] === after));
  if (changed && other !== undefined) throw new Error(T.manageScenarioNameTaken(after, other));
  let slug = input.process.slug;
  let revision = scenarioRevisions[entry] ?? 0;
  if (changed) {
    const revisions = nextScenarioRevisions([entry], scenarios, scenarioRevisions);
    revision = revisions[entry]!;
    const next = withProcess(input, (p) => ({
      ...p,
      scenarios: { ...p.scenarios, [entry]: { ...p.scenarios[entry], name: after } },
      scenarioRevisions: revisions,
    }));
    slug = await save(input, next, dryRun, locale);
  }
  return {
    file: input.file,
    dryRun,
    written: changed && !dryRun,
    process: slug,
    entry,
    before,
    after,
    revision,
    summary: changed ? T.scenarioRenamed(dryRun, entry, slug, after, input.file) : T.manageNoChange(),
    notes: [],
  };
}

/** Deletes a scenario of a process of `file` with its runs (see the header). Throws, writing nothing, on a refusal. */
export async function deleteLilaScenario(request: DeleteLilaScenarioRequest): Promise<DeleteLilaScenarioResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const dryRun = request.dryRun === true;
  const input = await openLilaProcess(request.file, { process: request.process, locale });
  const entry = findLilaScenario(input, request.scenario, locale);
  const { scenarios } = input.process;
  if (Object.keys(scenarios).length < 2) throw new Error(T.manageLastScenario(entry, input.process.slug));
  const children = childrenOf(scenarios, entry);
  if (children.length > 0) throw new Error(T.manageScenarioExtended(entry, children.join(', ')));
  const removedRuns = input.process.runs.filter((run) => run.scenarioName === entry).map((run) => run.id);
  const next = withProcess(input, (p) => {
    const { [entry]: _scenario, ...kept } = p.scenarios;
    const { [entry]: _revision, ...revisions } = p.scenarioRevisions;
    return { ...p, scenarios: kept, scenarioRevisions: revisions, runs: p.runs.filter((run) => run.scenarioName !== entry) };
  });
  const slug = await save(input, next, dryRun, locale);
  return {
    file: input.file,
    dryRun,
    written: !dryRun,
    process: slug,
    entry,
    removedRuns,
    summary: T.scenarioDeleted(dryRun, entry, slug, input.file, removedRuns.length),
    notes: entry === BASE_SCENARIO ? [T.manageBaseScenarioNote(entry)] : [],
  };
}
