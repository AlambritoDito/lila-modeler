/**
 * A scenario file written where it lies (#997): `patch_scenario` without `project`. Inside a project
 * folder, the revision of the scenario and of every scenario that extends it has to go up in
 * `lila-project.json` with the write, or the saved runs of the old values would still count as
 * current. Node only.
 */
import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import { agentToolMessages } from '../messages/agent-tools.js';
import { messages } from '../messages/index.js';
import type { Locale } from '../messages/types.js';
import { localizedReason, parseProjectJson } from '../project/json-bounds.js';
import { ProjectFormatError } from '../project/document.js';
import { isUtf8, nextScenarioRevisions, readRepositoryManifest, type ScenarioDocument } from '../project/index.js';
import { assertReadBack, composeEntry, manifestText } from '../project/lila.js';
import { sameValue } from '../project/versions.js';
import { withLilaLock } from './lock.js';
import { assertNotFrozen, commitProjectFiles, isGone, ProjectIOError, rememberSnapshot, type WriteProjectFsImpl } from './projectIO.js';
import { readFile, textOf } from './read-file.js';

const MANIFEST_FILE = 'lila-project.json';
const PROCESSES_DIR = 'processes';
const SCENARIO_SUFFIX = '.scenario.json';

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `path` with `/` separators, so `extends` resolves over it (`resolveScenarioPath`). */
const slashed = (path: string): string => path.replaceAll('\\', '/');

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** The JSON object of a plain file, or `undefined` (missing, a link, or not one). */
async function readObject(path: string): Promise<Json | undefined> {
  try {
    if (!(await lstat(path)).isFile()) return undefined;
    const value = parseProjectJson(await readFile(path, 'utf8'));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** `file` as the disk spells it (its case, its folder through links). A file that is a link stays. */
async function onDisk(file: string): Promise<string | undefined> {
  try {
    const info = await lstat(file).catch(() => null);
    return info !== null && !info.isSymbolicLink() ? await realpath(file) : join(await realpath(dirname(file)), basename(file));
  } catch {
    return undefined; // no such folder: no project either
  }
}

/**
 * `true` when `dir` is a project folder, or may be one that a save has open: it holds the manifest,
 * or, without it, its lock or the temporary or previous copy a save leaves while it moves it.
 */
async function mayBeProject(dir: string): Promise<boolean> {
  if (await exists(join(dir, MANIFEST_FILE))) return true;
  if ((await interrupted(dir)) !== undefined) return true;
  // Again: a save may have finished between the two looks.
  return (await exists(join(dir, `${MANIFEST_FILE}.lock`))) || exists(join(dir, MANIFEST_FILE));
}

/** `prev` when a previous copy of the manifest is in `dir`, `tmp` when only a temporary one is. */
async function interrupted(dir: string): Promise<'prev' | 'tmp' | undefined> {
  const names = await readdir(dir).catch(() => []);
  if (names.some((name) => name.startsWith(`${MANIFEST_FILE}.prev-`))) return 'prev';
  return names.some((name) => name.startsWith(`${MANIFEST_FILE}.tmp-`)) ? 'tmp' : undefined;
}

/**
 * The folder whose lock the write of `file` has to hold: a repository's two levels up when it lists
 * the process of `file` (or cannot be read just now), otherwise its own.
 */
async function projectFolderOf(file: string): Promise<string | undefined> {
  const dir = dirname(file);
  if (basename(dirname(dir)) === PROCESSES_DIR) {
    const root = dirname(dirname(dir));
    if (await mayBeProject(root)) {
      const manifest = await readObject(join(root, MANIFEST_FILE));
      // Unreadable: it may list this process, so the folder counts and is decided under its lock.
      if (manifest === undefined) return root;
      const list = manifest['processes'];
      if (Array.isArray(list) && list.some((p) => isObject(p) && p['slug'] === basename(dir))) return root;
    }
  }
  // A folder with a `model.bpmn` opens as a project even without a manifest, and the app saves it
  // holding its lock: the scenario is written under the same one (#1031).
  return (await mayBeProject(dir)) || (await exists(join(dir, 'model.bpmn'))) ? dir : undefined;
}

/**
 * What the caller has to be told about a scenario written alone while a project may depend on it: it
 * lies in a subfolder of a project folder, or a scenario of a project folder right below its own
 * extends it. No revision is raised in either case.
 */
async function looseNote(target: string, locale: Locale): Promise<string | undefined> {
  const M = agentToolMessages(locale);
  for (let dir = dirname(target), up = dirname(dir); up !== dir; dir = up, up = dirname(up)) {
    if (await exists(join(up, MANIFEST_FILE))) return M.patchNotRaised(up);
  }
  for (const entry of await readdir(dirname(target), { withFileTypes: true }).catch(() => [])) {
    const project = join(dirname(target), entry.name);
    if (!entry.isDirectory() || !(await exists(join(project, MANIFEST_FILE)))) continue;
    for (const name of await readdir(project).catch(() => [])) {
      if (!name.endsWith(SCENARIO_SUFFIX)) continue;
      const parent = (await readObject(join(project, name)))?.['extends'];
      if (typeof parent === 'string' && resolve(project, parent) === target) return M.patchNotRaised(project);
    }
  }
  return undefined;
}

/** Where the manifest keeps the revisions of each folder of scenarios, or `undefined` if unreadable. */
function revisionHolders(dir: string, manifest: Json): { folder: string; holder: Json }[] | undefined {
  const version = manifest['version'] ?? 1;
  if (version === 2 || version === 3) {
    try {
      const slugs = readRepositoryManifest(manifest).map((m) => m.slug);
      const bySlug = new Map((manifest['processes'] as Json[]).map((p) => [p['slug'], p]));
      return slugs.map((slug) => ({ folder: join(dir, PROCESSES_DIR, slug), holder: bySlug.get(slug)! }));
    } catch {
      return undefined;
    }
  }
  return version === 1 && typeof manifest['id'] === 'string' && typeof manifest['name'] === 'string' && isObject(manifest['model'])
    ? [{ folder: dir, holder: manifest }]
    : undefined;
}

/**
 * Puts the revisions of `next` (by path) that differ from `before` into the `scenarioRevisions` of
 * the holder of their folder, copying each holder's object once however many go up. Returns whether
 * any did. Exported for the tests.
 */
export function raiseRevisions(
  holders: readonly { readonly folder: string; readonly holder: Json }[],
  next: Readonly<Record<string, number>>,
  before: ReadonlyMap<string, number>,
  documents: ReadonlyMap<string, unknown>,
): boolean {
  const byFolder = new Map(holders.map((h) => [slashed(h.folder), h.holder]));
  const raised = new Map<Json, Json>();
  for (const [path, value] of Object.entries(next)) {
    const slash = path.lastIndexOf('/');
    const holder = byFolder.get(path.slice(0, slash));
    const name = path.slice(slash + 1);
    if (holder === undefined || !name.endsWith(SCENARIO_SUFFIX) || value === before.get(path) || !documents.has(path)) continue;
    let revisions = raised.get(holder);
    if (revisions === undefined) {
      revisions = { ...(isObject(holder['scenarioRevisions']) ? holder['scenarioRevisions'] : {}) };
      raised.set(holder, revisions);
    }
    revisions[name] = value; // a name ending in `.scenario.json` is never `__proto__`
  }
  for (const [holder, revisions] of raised) holder['scenarioRevisions'] = revisions;
  return raised.size > 0;
}

/**
 * The JSON files a scenario was worked out from, by absolute path, each as `JSON.stringify` gives it
 * (`undefined`: there was none to read). Checked again under the lock of the folder (#1031).
 */
export type ScenarioSources = ReadonlyMap<string, string | undefined>;

/** Whether every file of `sources` still holds what was read from it. */
async function sameSources(sources: ScenarioSources): Promise<boolean> {
  for (const [path, before] of sources) {
    let now: string | undefined;
    try {
      now = JSON.stringify(parseProjectJson(await readFile(path, 'utf8')));
    } catch {
      now = undefined;
    }
    if (now !== before) return false;
  }
  return true;
}

/**
 * #1361: refuses to write `scenario` over a `file` that is not UTF-8 when that changes what it says
 * and replacement characters are still in it: its original bytes would be lost for them. A dry run
 * asks it too (#1311).
 */
export async function assertScenarioBytesKept(file: string, scenario: unknown, locale: Locale): Promise<void> {
  const bytes = await readFile(file).catch(() => null);
  let before: unknown;
  try {
    if (bytes !== null) before = parseProjectJson(textOf(bytes));
  } catch {
    // not a scenario: it is written over, as before
  }
  if (before !== undefined && sameValue(before, scenario)) return;
  if (before !== undefined && !isUtf8(bytes!) && JSON.stringify(scenario).includes('\uFFFD')) {
    throw new Error(messages(locale).cli.scenarioNotUtf8(file));
  }
  await assertManifestBytesKept(resolve(file), locale);
}

/**
 * #1421: a write of a scenario of a project folder raises its revision in `lila-project.json`: refused
 * when that file is not UTF-8 and would be written with replacement characters.
 */
async function assertManifestBytesKept(file: string, locale: Locale): Promise<void> {
  if (!file.endsWith('.scenario.json')) return;
  const target = (await onDisk(file)) ?? file;
  const dir = await projectFolderOf(target);
  if (dir === undefined) return;
  const manifest = join(dir, MANIFEST_FILE);
  const bytes = await readFile(manifest).catch(() => null);
  if (bytes === null || isUtf8(bytes)) return;
  let written: string;
  try {
    written = JSON.stringify(parseProjectJson(textOf(bytes)));
  } catch {
    return; // not a manifest: the write refuses it in its own words
  }
  if (written.includes('\uFFFD')) throw new Error(messages(locale).cli.manifestNotUtf8(manifest));
}

/** What `writeProjectFolderScenario` did: `written` is false when the file belongs to no project. */
export interface FolderScenarioWrite {
  readonly written: boolean;
  /** Something the caller has to be told, in `locale`. */
  readonly note?: string | undefined;
}

/** The text of the scenario file `name`, refused when the next open would leave it out (#1440). */
function scenarioText(name: string, scenario: unknown, locale: Locale): string {
  try {
    return assertReadBack(name, composeEntry(name, scenario, () => `${JSON.stringify(scenario, null, 2)}\n`));
  } catch (error) {
    throw error instanceof ProjectFormatError ? new Error(localizedReason(error.message, locale)) : error;
  }
}

/**
 * Writes `scenario` over `file` when `file` belongs to a project folder, raising in the same commit
 * (`commitProjectFiles`) its revision and those of the scenarios that extend it, in any process of
 * the folder. When it belongs to none nothing is written: the caller writes it as any other JSON
 * file. Everything is decided holding the lock of the folder. Throws, writing nothing, when the
 * manifest cannot be read, is missing while a save has the folder open (or was cut short), a file
 * changed meanwhile or another writer of this folder holds it.
 *
 * `sources` are the files the caller built `scenario` from, read before the lock was taken: when one
 * holds something else by now, another writer saved in between and its change would be lost, so the
 * write is refused as a file that changed on disk.
 */
export async function writeProjectFolderScenario(
  file: string,
  scenario: unknown,
  locale: Locale = 'en',
  fsImpl: WriteProjectFsImpl = {},
  sources: ScenarioSources = new Map(),
): Promise<FolderScenarioWrite> {
  // A scenario of a saved version is frozen (RM-09 § 2.3): neither written over nor added to.
  await assertNotFrozen(dirname(resolve(file)), locale);
  await assertScenarioBytesKept(resolve(file), scenario, locale);
  const target = await onDisk(resolve(file));
  if (target === undefined) return { written: false };
  const loose = async (): Promise<FolderScenarioWrite> => ({ written: false, note: await looseNote(target, locale) });
  const dir = await projectFolderOf(target);
  if (dir === undefined) return loose();
  const manifestPath = join(dir, MANIFEST_FILE);
  const C = messages(locale).cli;
  const M = agentToolMessages(locale);
  const text = scenarioText(relative(dir, target).split(sep).join('/'), scenario, locale);

  try {
    const written = await withLilaLock(manifestPath, async (held): Promise<boolean | 'alone'> => {
      if (!(await sameSources(sources))) throw new Error(C.lilaChangedOnDisk(dir));
      const info = await lstat(manifestPath).catch(() => null);
      if (info === null) {
        const cut = await interrupted(dir);
        if (cut !== undefined) throw new Error((cut === 'prev' ? M.patchManifestMissing : M.patchManifestNeverWritten)(manifestPath));
        if (!(await exists(join(dir, 'model.bpmn')))) return false; // only a lock that is gone by now was there
        // No manifest, so no revision to raise: the file alone, under the folder's lock.
        await rememberSnapshot(target);
        await commitProjectFiles(dir, [{ dest: target, content: text }], fsImpl, held);
        return 'alone';
      }
      if (info.isSymbolicLink() || target === manifestPath) throw new Error(M.patchManifestUnreadable(manifestPath));
      await rememberSnapshot(manifestPath);
      const manifest = await readObject(manifestPath);
      const holders = manifest === undefined ? undefined : revisionHolders(dir, manifest);
      if (holders === undefined) {
        throw new Error((await exists(manifestPath)) ? M.patchManifestUnreadable(manifestPath) : M.patchManifestMissing(manifestPath));
      }
      // A repository that stopped listing the process before the lock was taken.
      if (dir !== dirname(target) && !holders.some((h) => h.folder === dirname(target))) return false;

      // Every JSON of the folders that hold scenarios: a chain of `extends` may pass through any.
      const documents = new Map<string, ScenarioDocument>();
      for (const folder of new Set([dir, ...holders.map((h) => h.folder)])) {
        for (const name of await readdir(folder).catch(() => [])) {
          if (!name.endsWith('.json') || (folder === dir && name === MANIFEST_FILE)) continue;
          const document = await readObject(join(folder, name));
          if (document !== undefined) documents.set(slashed(join(folder, name)), document);
        }
      }
      const path = slashed(target);
      documents.set(path, scenario as ScenarioDocument);

      const revisions = new Map<string, number>();
      for (const { folder, holder } of holders) {
        for (const [name, value] of Object.entries(isObject(holder['scenarioRevisions']) ? holder['scenarioRevisions'] : {})) {
          if (typeof value === 'number') revisions.set(slashed(join(folder, name)), value);
        }
      }
      const next = nextScenarioRevisions([path], Object.fromEntries(documents), Object.fromEntries(revisions));
      const raised = raiseRevisions(holders, next, revisions, documents);

      await rememberSnapshot(target);
      // The manifest first: a crash between the two leaves runs stale, never stale values current.
      await commitProjectFiles(
        dir,
        [
          ...(raised ? [{ dest: manifestPath, content: manifestText(manifest, locale) }] : []),
          { dest: target, content: text },
        ],
        fsImpl,
        held,
      );
      return true;
    });
    if (written === 'alone') return { written: true, note: await looseNote(target, locale) };
    return written ? { written } : loose();
  } catch (error) {
    // The whole folder, not one file of it (#1172): nobody took the write over.
    if (await isGone(dir)) throw new Error(M.patchFolderGone(dir));
    // A file taken away under this call, by a program that does not take the lock.
    if ((error as { code?: unknown }).code === 'ENOENT') throw new Error(C.lilaChangedOnDisk(dir));
    if (!(error instanceof ProjectIOError)) throw error;
    if (error.code === 'E-GUARDADO-CORTADO') throw new Error(M.patchSaveCut(dir));
    if (error.code === 'E-ARCHIVO-OCUPADO') throw new Error(M.patchProjectBusy(`${manifestPath}.lock`));
    if (error.code === 'E-CAMBIO-EXTERNO') throw new Error(C.lilaChangedOnDisk(dir));
    throw new Error(`${error.code}: ${error.message}`);
  }
}
