/**
 * A scenario file written where it lies (#997): `patch_scenario` without `project`. Inside a project
 * folder, the revision of the scenario and of every scenario that extends it has to go up in
 * `lila-project.json` with the write, or the saved runs of the old values would still count as
 * current. Node only.
 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { agentToolMessages } from '../messages/agent-tools.js';
import { messages } from '../messages/index.js';
import type { Locale } from '../messages/types.js';
import { nextScenarioRevisions, readRepositoryManifest, type ScenarioDocument } from '../project/index.js';
import { withLilaLock } from './lilaFile.js';
import { commitProjectFiles, ProjectIOError, rememberSnapshot } from './projectIO.js';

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
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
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

/** The project folder `file` belongs to: its own folder, or a repository's two levels up. */
async function projectFolderOf(file: string): Promise<string | undefined> {
  const dir = dirname(file);
  if (basename(dirname(dir)) === PROCESSES_DIR) {
    const root = dirname(dirname(dir));
    if (await exists(join(root, MANIFEST_FILE))) {
      const manifest = await readObject(join(root, MANIFEST_FILE));
      // Unreadable: it may list this process, so the folder counts and the write is refused.
      if (manifest === undefined) return root;
      const list = manifest['processes'];
      if (Array.isArray(list) && list.some((p) => isObject(p) && p['slug'] === basename(dir))) return root;
    }
  }
  return (await exists(join(dir, MANIFEST_FILE))) ? dir : undefined;
}

/** Where the manifest keeps the revisions of each folder of scenarios, or `undefined` if unreadable. */
function revisionHolders(dir: string, manifest: Json): { folder: string; holder: Json }[] | undefined {
  const version = manifest['version'] ?? 1;
  if (version === 2 || version === 3) {
    try {
      const slugs = readRepositoryManifest(manifest).map((m) => m.slug);
      const list = manifest['processes'] as Json[];
      return slugs.map((slug) => ({ folder: join(dir, PROCESSES_DIR, slug), holder: list.find((p) => p['slug'] === slug)! }));
    } catch {
      return undefined;
    }
  }
  return version === 1 && typeof manifest['id'] === 'string' && typeof manifest['name'] === 'string' && isObject(manifest['model'])
    ? [{ folder: dir, holder: manifest }]
    : undefined;
}

/**
 * Writes `scenario` over `file` when `file` belongs to a project folder, raising in the same commit
 * (`commitProjectFiles`) its revision and those of the scenarios that extend it, in any process of
 * the folder. Returns `false`, writing nothing, when it belongs to none: the caller writes it as any
 * other JSON file. Throws, writing nothing, when the manifest cannot be read, a file changed
 * meanwhile or another writer of this folder holds it.
 */
export async function writeProjectFolderScenario(file: string, scenario: unknown, locale: Locale = 'en'): Promise<boolean> {
  const target = await onDisk(resolve(file));
  if (target === undefined) return false;
  const dir = await projectFolderOf(target);
  if (dir === undefined) return false;
  const manifestPath = join(dir, MANIFEST_FILE);
  const refuse = (): Error => new Error(agentToolMessages(locale).patchManifestUnreadable(manifestPath));
  if (target === manifestPath || (await lstat(manifestPath)).isSymbolicLink()) throw refuse();
  const C = messages(locale).cli;

  try {
    await withLilaLock(manifestPath, async () => {
      await rememberSnapshot(manifestPath);
      const manifest = await readObject(manifestPath);
      const holders = manifest === undefined ? undefined : revisionHolders(dir, manifest);
      if (holders === undefined) throw refuse();

      // Every JSON of the folders that hold scenarios: a chain of `extends` may pass through any.
      const documents = new Map<string, ScenarioDocument>();
      for (const folder of new Set([dir, ...holders.map((h) => h.folder)])) {
        for (const name of await readdir(folder).catch(() => [])) {
          if (!name.endsWith('.json') || (folder === dir && name === MANIFEST_FILE)) continue;
          const document = await readObject(join(folder, name));
          if (document !== undefined) documents.set(slashed(join(folder, name)), document);
        }
      }
      const written = slashed(target);
      documents.set(written, scenario as ScenarioDocument);

      const revisions = new Map<string, number>();
      for (const { folder, holder } of holders) {
        for (const [name, value] of Object.entries(isObject(holder['scenarioRevisions']) ? holder['scenarioRevisions'] : {})) {
          if (typeof value === 'number') revisions.set(slashed(join(folder, name)), value);
        }
      }
      const next = nextScenarioRevisions([written], Object.fromEntries(documents), Object.fromEntries(revisions));
      let raised = false;
      for (const { folder, holder } of holders) {
        const prefix = `${slashed(folder)}/`;
        for (const [path, value] of Object.entries(next)) {
          const name = path.slice(prefix.length);
          if (!path.startsWith(prefix) || name.includes('/') || !name.endsWith(SCENARIO_SUFFIX)) continue;
          if (value === revisions.get(path) || !documents.has(path)) continue;
          holder['scenarioRevisions'] = { ...(isObject(holder['scenarioRevisions']) ? holder['scenarioRevisions'] : {}), [name]: value };
          raised = true;
        }
      }

      await rememberSnapshot(target);
      // The manifest first: a crash between the two leaves runs stale, never stale values current.
      await commitProjectFiles(dir, [
        ...(raised ? [{ dest: manifestPath, content: `${JSON.stringify(manifest, null, 2)}\n` }] : []),
        { dest: target, content: `${JSON.stringify(scenario, null, 2)}\n` },
      ]);
    });
  } catch (error) {
    if (!(error instanceof ProjectIOError)) throw error;
    if (error.code === 'E-ARCHIVO-OCUPADO') throw new Error(C.lilaBusy(manifestPath));
    if (error.code === 'E-CAMBIO-EXTERNO') throw new Error(C.lilaChangedOnDisk(dir));
    throw new Error(`${error.code}: ${error.message}`);
  }
  return true;
}
