/**
 * A `.lila` as the input of the CLI and the MCP server (#466): open one process of the archive,
 * find its scenarios by name, and write one scenario back. Everything goes through the engine's
 * own codec (`decodeLila`/`encodeLila` via `lilaFile.ts`); there is no second ZIP reader here.
 *
 * Paths. The CLI and MCP resolve a scenario's `model` and `extends` as paths relative to the
 * scenario file (`resolveExtends`). A process inside a `.lila` is given a **virtual folder** under
 * the archive's own path, mirroring the archive layout:
 *
 *   version 1:  /abs/pedido.lila/model.bpmn, /abs/pedido.lila/as-is.scenario.json
 *   version 2/3: /abs/repo.lila/processes/<slug>/model.bpmn, …/<name>.scenario.json
 *
 * so `"model": "model.bpmn"` and `"extends": "as-is.scenario.json"` resolve exactly as they do in
 * the project folder and in the web app, and the CLI's model-mismatch check needs no special case.
 * Those paths never exist on disk; `lilaScenarioReader` serves them from memory.
 */
import { lstat, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import {
  decodeLilaArchive,
  formatVersionOf,
  nextScenarioRevisions,
  processesOf,
  processSlug,
  ProjectFormatError,
  runProblem,
  catalogObjectPath,
  lilaRecordPaths,
  manifestValue,
  scenarioOriginal,
  writtenManifest,
  compareVersionCards,
  readVersion,
  VersionError,
  type VersionCard,
  type VersionContent,
  type VersionRead,
  withProcesses,
  type ProcessDocument,
  type ProjectDocument,
  type ProjectProblem,
  type ScenarioDocument,
  versionFileReader,
  type ReadVersionFile,
} from '../project/index.js';
import type { LilaPreserved } from '../project/index.js';
import { localizedReason, parseProjectJson } from '../project/json-bounds.js';
import { sameValue } from '../project/versions.js';
import { readLilaBytes, writeLilaFile, type WriteLilaOptions } from './lilaFile.js';
import { isLilaPath } from './paths.js';
import { LeftoverError, NotRegularFileError, assertNotFrozen, assertNotSpecialTarget, folderVersionReader, ProjectIOError, readProjectFolder, rememberLilaCards, type WriteReport } from './projectIO.js';
import { readFile, saidIn } from './read-file.js';

const SCENARIO_SUFFIX = '.scenario.json';
const MODEL_FILE = 'model.bpmn';
const MANIFEST_FILE = 'lila-project.json';

/** One process of a `.lila`, opened for reading (and, through `writeLilaScenario`, writing). */
export interface LilaProcess {
  /** Absolute path of the `.lila`, with `/` separators. */
  readonly file: string;
  /** The whole decoded project: every process, so a write can carry the others unchanged. */
  readonly document: ProjectDocument;
  /** The selected process. */
  readonly process: ProcessDocument;
  /** Every slug of the project, in tab order. */
  readonly slugs: readonly string[];
  /** Virtual folder of the process, ending in `/` (see the header). */
  readonly root: string;
  /** Virtual path of the process's `model.bpmn`: `${root}model.bpmn`. */
  readonly modelPath: string;
  /**
   * The file as it was on disk when it was opened, taken **before** reading it: a write is refused
   * unless the file is still exactly this (`writeLilaProject`). Its own copy, not the shared map
   * of `projectIO.ts`, so two writers in one process cannot vouch for each other.
   */
  readonly snapshot: LilaSnapshot;
  /** The frozen files of the saved versions, which stay beside the document (RM-09 § 2.5). */
  readonly readVersionFile: ReadVersionFile;
  /** #1421: the bytes of a `lila-project.json` that is not UTF-8. */
  readonly manifest?: Uint8Array | undefined;
}

/** Identity of a file on disk for the "did it change?" check. */
export interface LilaSnapshot {
  readonly mtimeMs: number;
  readonly size: number;
  /** Changes with every `rename` over the file, which is how every `.lila` write lands. */
  readonly ino: number;
}

async function snapshotOf(path: string): Promise<LilaSnapshot | null> {
  try {
    const info = await stat(path);
    return { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino };
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null;
    throw error;
  }
}

function sameSnapshot(a: LilaSnapshot | null, b: LilaSnapshot): boolean {
  return a !== null && a.mtimeMs === b.mtimeMs && a.size === b.size && a.ino === b.ino;
}

/** `/`-separated absolute path, the same rule as `absolutePath` in `cli-shared.ts`. */
function absolute(file: string): string {
  return resolve(file).replaceAll('\\', '/');
}

/**
 * `true` when the archive has the version 2 or 3 layout (`processes/<slug>/`). A version 2 manifest
 * that lists a single process decodes with `process` and no `processes` (#517), and so does a
 * version 3 one; a version 1 archive never has `process`.
 */
function isVersion2(document: ProjectDocument): boolean {
  return document.process !== undefined || (document.processes !== undefined && document.processes.length > 0);
}

/**
 * Where `input`'s process is once `written` is on disk (#613): its slug and its virtual folder. A
 * project with a single process is written as version 1 (`encodeLila`, #517), whose process is
 * named after the project and lives at the archive's root, so a version 2 archive with a single
 * process gets a new slug on its first write; what a write reports has to name the process as it is
 * now. With several processes nothing moves, and nothing moves in a version 3 archive either: it
 * never goes back to version 1 (RM-01 § 1.3).
 */
export function lilaWritten(input: LilaProcess, written: ProjectDocument): { readonly slug: string; readonly root: string } {
  if ((written.processes?.length ?? 0) > 0 || formatVersionOf(written) === 3) return { slug: input.process.slug, root: `${input.file}/processes/${input.process.slug}/` };
  return { slug: processSlug(written.name), root: `${input.file}/` };
}

/** A whole project as read, before one of its processes is selected. */
type ReadProject = Pick<LilaProcess, 'document' | 'snapshot' | 'readVersionFile' | 'manifest'> & { readonly path: string };

/** `file` read and decoded, with the snapshot taken before the bytes (see `openLilaProcess`). */
async function readLila(
  file: string,
  locale: Locale,
): Promise<ReadProject & { readonly preserved: LilaPreserved; readonly bytes: Uint8Array }> {
  const path = absolute(file);
  // Snapshot first, bytes second: if the file changes in between, the snapshot is the older one
  // and the write is refused, rather than the newer snapshot vouching for older bytes.
  const snapshot = await snapshotOf(path);
  if (snapshot === null) throw new Error(messages(locale).mcp.fileMissing(path));
  let bytes: Uint8Array;
  try {
    bytes = await readLilaBytes(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') throw new Error(messages(locale).mcp.fileMissing(path));
    throw saidIn(error, locale);
  }
  try {
    const { document, preserved } = decodeLilaArchive(bytes);
    // Its records are those this session read: only their absence is a deletion (#1338, RM-09 § 3.3).
    rememberLilaCards(path, lilaRecordPaths(document));
    return { path, document, preserved, bytes, snapshot, readVersionFile: versionFileReader(preserved), manifest: preserved.objects[MANIFEST_FILE] };
  } catch (error) {
    throw unreadableLila(error, path, locale);
  }
}

/** A `ProjectFormatError` of the archive at `path` as the CLI and the MCP server say it; anything else as it is. */
export function unreadableLila(error: unknown, path: string, locale: Locale): unknown {
  if (!(error instanceof ProjectFormatError)) return error;
  const C = messages(locale).cli;
  const [code, why] =
    error.reason === 'inflated'
      ? ['E-LIMITE-ARCHIVO', C.lilaInflated()]
      : [error.code, error.damagedEntry === undefined ? localizedReason(error.message, locale) : C.lilaChecksum(JSON.stringify(error.damagedEntry))];
  return new Error(C.lilaUnreadable(path, `${code}: ${why}`));
}

function lilaProcessOf(
  read: ReadProject,
  process: ProcessDocument,
  slugs: readonly string[],
  locale: Locale | undefined,
): LilaProcess {
  const { path, document, snapshot, readVersionFile, manifest } = read;
  const root = isVersion2(document) ? `${path}/processes/${process.slug}/` : `${path}/`;
  const lila = { file: path, document, process, slugs, root, modelPath: `${root}${MODEL_FILE}`, snapshot, readVersionFile, manifest };
  opened?.(lila, locale);
  return lila;
}

type Opened = (lila: LilaProcess, locale: Locale | undefined) => void;

let opened: Opened | undefined;

/**
 * #1147: calls `listener` with every process opened from now on, so `lila` warns about its model in
 * one place, whatever the command. Returns the function that stops it.
 */
export function onLilaProcessOpened(listener: Opened): () => void {
  opened = listener;
  return () => {
    opened = undefined;
  };
}

/**
 * Opens `file` and selects one process: `process` (a slug) when given, the only one when there is
 * one, and an error listing the slugs when there are several and none was named. Records the
 * file's mtime/size snapshot, so a later `writeLilaScenario` refuses to overwrite a file somebody
 * else changed in between (`E-CAMBIO-EXTERNO`, same bookkeeping as the desktop).
 */
export async function openLilaProcess(
  file: string,
  options: { process?: string | undefined; locale?: Locale | undefined } = {},
): Promise<LilaProcess> {
  return selectProcess(await readLila(file, options.locale ?? 'en'), options);
}

/** The process of `read` that `options.process` names, or its only one (see `openLilaProcess`). */
function selectProcess(
  read: ReadProject,
  options: { process?: string | undefined; locale?: Locale | undefined },
  all: readonly ProcessDocument[] = processesOf(read.document),
): LilaProcess {
  const C = messages(options.locale ?? 'en').cli;
  const slugs = all.map((p) => p.slug);
  let selected: ProcessDocument | undefined;
  if (options.process !== undefined) {
    selected = all.find((p) => p.slug === options.process);
    if (selected === undefined) throw new Error(C.lilaUnknownProcess(read.path, options.process, slugs.join(', ')));
  } else if (all.length === 1) {
    selected = all[0];
  } else {
    throw new Error(C.lilaProcessRequired(read.path, slugs.join(', ')));
  }
  return lilaProcessOf(read, selected as ProcessDocument, slugs, options.locale);
}

/** `process` as an archive holds it: scenarios by name, only the runs it would load, by id. */
function asArchived(process: ProcessDocument): ProcessDocument {
  return {
    ...process,
    scenarios: Object.fromEntries(Object.keys(process.scenarios).sort().map((name) => [name, process.scenarios[name]!])),
    runs: process.runs.filter((run) => runProblem(run) === null).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}

/** The absolute path of the project folder `file` names, itself or its `lila-project.json`; `undefined` when it names no folder. */
async function folderOf(file: string): Promise<string | undefined> {
  const given = absolute(file);
  const path = basename(given) === MANIFEST_FILE ? absolute(dirname(given)) : given;
  return (await stat(path).catch(() => null))?.isDirectory() === true ? path : undefined;
}

/**
 * The project folder at `path`, read by `readProjectFolder`, so it gives what its `.lila` would, with
 * everything the reader reported. A folder without a manifest, or with a broken one, is refused
 * rather than named after itself.
 */
async function readFolder(
  path: string,
  locale: Locale,
): Promise<{ document: ProjectDocument; problems: readonly ProjectProblem[]; readVersionFile: ReadVersionFile }> {
  const C = messages(locale).cli;
  // First: a saved version has no manifest of its own, and that is not what is wrong with it.
  await assertNotFrozen(path, locale);
  const info = await lstat(join(path, MANIFEST_FILE)).catch(() => null);
  if (info === null) throw new Error(C.exportNeedsLila(path));
  let manifest: { id?: unknown } | null = null;
  await assertNotSpecialTarget(join(path, MANIFEST_FILE)).catch((error: unknown) => {
    throw saidIn(error, locale);
  });
  try {
    if (info.isFile()) manifest = parseProjectJson(await readFile(join(path, MANIFEST_FILE), 'utf8')) as { id?: unknown } | null;
  } catch {
    // not JSON
  }
  try {
    if (typeof manifest?.id !== 'string') throw new ProjectIOError('E-MANIFEST', MANIFEST_FILE);
    const read = await readProjectFolder(path);
    // #726: how a model was decoded, for `lilaEncodingWarning`; an archive carries it the same way.
    // With them, the excluded version cards the read put there (RM-09 § 2.4).
    const kept = [...(read.document.problems ?? []), ...read.problems.filter((p) => p.encoding !== undefined)];
    const document = kept.length === 0 ? read.document : { ...read.document, problems: kept };
    // `readProjectFolder` rebuilds a manifest it cannot use, with an id of its own.
    if (document.id !== manifest.id) throw new ProjectIOError('E-MANIFEST', MANIFEST_FILE);
    return { document, problems: read.problems, readVersionFile: folderVersionReader(path, read.kept) };
  } catch (error) {
    if (!(error instanceof ProjectIOError) || error instanceof NotRegularFileError) throw saidIn(error, locale);
    const reason = error.code === 'E-SIN-MODELO' ? 'model' : error.code === 'E-SYMLINK' ? 'link' : 'manifest';
    throw new Error(C.exportFolderUnreadable(path, error.code, reason));
  }
}

/**
 * The input of the document and results exports (#745): `openLilaProcess`, or the same over a
 * project folder, given by itself or by its `lila-project.json` (`readFolder`). For reading only:
 * `file` is the folder and `snapshot` is empty.
 */
export async function openExportSource(
  file: string,
  options: { process?: string | undefined; locale?: Locale | undefined } = {},
): Promise<LilaProcess> {
  const path = await folderOf(file);
  if (path === undefined) {
    if (isLilaPath(file)) return openLilaProcess(file, options);
    throw new Error(messages(options.locale ?? 'en').cli.exportNeedsLila(absolute(file)));
  }
  const { document, readVersionFile } = await readFolder(path, options.locale ?? 'en');
  return selectProcess({ path, document, readVersionFile, snapshot: { mtimeMs: 0, size: 0, ino: 0 } }, options, processesOf(document).map(asArchived));
}

/** A saved version opened to be exported (RM-09 §§ 3.2, 8). */
export interface LilaVersion extends Pick<LilaProcess, 'file' | 'document' | 'slugs'> {
  readonly card: VersionCard;
  /** The working process it was made from, when the project still has it. */
  readonly process?: ProcessDocument | undefined;
  readonly content: VersionContent;
  readonly integrity: Exclude<VersionRead['integrity'], 'missing'>;
}

/**
 * The version `options.version` of a `.lila` or, with `folders`, of a project folder, for reading.
 * `options.process`, a slug, is not needed: when given it must be the version's own. Opening tells
 * `onLilaProcessOpened` nothing, as no working model is exported.
 */
export async function openVersion(
  file: string,
  options: { version: string; process?: string | undefined; locale?: Locale | undefined; folders?: boolean },
): Promise<LilaVersion> {
  const locale = options.locale ?? 'en';
  const C = messages(locale).cli;
  if (options.version === '') throw new Error(C.processMissingOption('--version <id>'));
  const folder = options.folders === true ? await folderOf(file) : undefined;
  if (folder === undefined && options.folders === true && !isLilaPath(file)) throw new Error(C.exportNeedsLila(absolute(file)));
  const { path, document, readVersionFile }: Pick<ReadProject, 'path' | 'document' | 'readVersionFile'> =
    folder === undefined ? await readLila(file, locale) : { path: folder, ...(await readFolder(folder, locale)) };
  const all = processesOf(document);
  const slugs = all.map((p) => p.slug);
  const named = all.find((p) => p.slug === options.process);
  if (options.process !== undefined && named === undefined) throw new Error(C.lilaUnknownProcess(path, options.process, slugs.join(', ')));
  let read: VersionRead;
  try {
    read = await readVersion(document, readVersionFile, options.version);
    const card = document.versions!.find((held) => held.id === options.version)!;
    if (named !== undefined && card.process !== named.id) {
      const own = (document.versions ?? []).filter((held) => held.process === named.id).sort(compareVersionCards);
      throw new Error(C.exportVersionUnknown(card.id, named.slug, path, own.map((held) => held.id).join(', ')));
    }
    const { integrity, content } = read;
    if (integrity === 'missing' || content === undefined) throw new VersionError('content-missing');
    return { file: path, document, slugs, card, process: all.find((p) => p.id === card.process), content, integrity };
  } catch (error) {
    if (error instanceof VersionError) error.message = error.textIn(locale);
    throw error;
  }
}

/**
 * A whole `.lila` or project folder, for a view that only reads it (the map commands, #1161):
 * the document and everything its reader reported.
 */
export async function openReadableProject(
  file: string,
  options: { locale?: Locale | undefined } = {},
): Promise<{ readonly file: string; readonly document: ProjectDocument; readonly problems: readonly ProjectProblem[] }> {
  const locale = options.locale ?? 'en';
  const path = await folderOf(file);
  if (path === undefined) {
    if (!isLilaPath(file)) throw new Error(messages(locale).cli.exportNeedsLila(absolute(file)));
    const { file: path_, document } = await openLilaProject(file, options);
    return { file: path_, document, problems: document.problems ?? [] };
  }
  const { document, problems, readVersionFile } = await readFolder(path, locale);
  const read = { path, document, readVersionFile, snapshot: { mtimeMs: 0, size: 0, ino: 0 } };
  const all = processesOf(document).map(asArchived);
  // As for a `.lila`: each process opened is told to the listener, which warns about its model.
  for (const process of all) lilaProcessOf(read, process, all.map((p) => p.slug), options.locale);
  return { file: path, document, problems };
}

/**
 * Every process of `file`, opened as `openLilaProcess` opens one, from a single read (#628): the
 * inventory of a project. `formatVersion` is the layout the next write gives the file — the one on
 * disk, except for a version 1 or 2 archive holding catalog files added by hand, which reports 3
 * (RM-01 § 1.3): 3 for a repository with a catalog, 2 for a repository (`processes/<slug>/`), 1
 * otherwise.
 */
export async function openLilaProject(
  file: string,
  options: { locale?: Locale | undefined } = {},
): Promise<{
  readonly file: string;
  readonly document: ProjectDocument;
  readonly preserved: LilaPreserved;
  /** The archive as read, for a copy of it. */
  readonly bytes: Uint8Array;
  readonly formatVersion: 1 | 2 | 3;
  readonly processes: readonly LilaProcess[];
}> {
  const read = await readLila(file, options.locale ?? 'en');
  const all = processesOf(read.document);
  const slugs = all.map((p) => p.slug);
  return {
    file: read.path,
    document: read.document,
    preserved: read.preserved,
    bytes: read.bytes,
    formatVersion: formatVersionOf(read.document) === 3 ? 3 : isVersion2(read.document) ? 2 : 1,
    processes: all.map((p) => lilaProcessOf(read, p, slugs, options.locale)),
  };
}

/**
 * The entry name (`<name>.scenario.json`) of the scenario `name` in `input`'s process. Accepted,
 * in this order: the entry name itself, the entry name without `.scenario.json`, and the
 * scenario's own `"name"` field (which must then be unique in the process).
 */
export function findLilaScenario(
  input: LilaProcess,
  name: string,
  locale: Locale = 'en',
  options: { fileTried?: boolean } = {},
): string {
  const C = messages(locale).cli;
  const scenarios = input.process.scenarios;
  if (Object.hasOwn(scenarios, name)) return name;
  if (Object.hasOwn(scenarios, `${name}${SCENARIO_SUFFIX}`)) return `${name}${SCENARIO_SUFFIX}`;
  const byName = Object.keys(scenarios)
    .sort()
    .filter((entry) => scenarios[entry]?.['name'] === name);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new Error(C.lilaScenarioAmbiguous(name, byName.join(', ')));
  const available = Object.keys(scenarios).sort().join(', ');
  // `fileTried`: the caller (a CLI argument) looked for a file of that name first, so say so.
  throw new Error(
    options.fileTried === true
      ? C.lilaScenarioNotFound(name, input.process.slug, input.file, available)
      : C.lilaScenarioUnknown(name, input.process.slug, input.file, available),
  );
}

/** Virtual path of the scenario `entry` of `input` (see the header). */
export function lilaScenarioPath(input: LilaProcess, entry: string): string {
  return `${input.root}${entry}`;
}

/**
 * A `ScenarioReader` for `resolveExtends`/`loadResolvedScenario`: a path inside the `.lila`
 * (anything under `<file>/`) is served from the process's scenarios in memory, and an unknown one
 * is an error — never a read of a disk path that happens to look like it. Any other path goes to
 * `fallback` (the disk reader), so an inline scenario may still `extends` a real file.
 */
export function lilaScenarioReader(
  input: LilaProcess,
  fallback: (path: string) => unknown,
  locale: Locale = 'en',
): (path: string) => unknown {
  return (path) => {
    if (!path.startsWith(`${input.file}/`)) return fallback(path);
    const entry = path.startsWith(input.root) ? path.slice(input.root.length) : '';
    const scenario = entry === '' || entry.includes('/') ? undefined : input.process.scenarios[entry];
    if (scenario === undefined || !Object.hasOwn(input.process.scenarios, entry)) {
      throw new Error(
        messages(locale).cli.lilaScenarioUnknown(
          path.slice(input.file.length + 1),
          input.process.slug,
          input.file,
          Object.keys(input.process.scenarios).sort().join(', '),
        ),
      );
    }
    return scenario;
  };
}

/** `name` as a flat scenario entry name: `.scenario.json` appended when missing, no folders. */
export function lilaScenarioEntryName(name: string, locale: Locale = 'en'): string {
  const entry = name.endsWith(SCENARIO_SUFFIX) ? name : `${name}${SCENARIO_SUFFIX}`;
  if (
    entry.length <= SCENARIO_SUFFIX.length ||
    entry.includes('/') ||
    entry.includes('\\') ||
    entry.startsWith('.')
  ) {
    throw new Error(messages(locale).cli.lilaScenarioEntryName(name));
  }
  return entry;
}

/** One write at a time per file in this process: check-then-write must not interleave. */
const writing = new Map<string, Promise<unknown>>();

async function exclusive<T>(file: string, work: () => Promise<T>): Promise<T> {
  const run = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(work);
  const tail = run.catch(() => {});
  writing.set(file, tail);
  try {
    return await run;
  } finally {
    if (writing.get(file) === tail) writing.delete(file);
  }
}

/**
 * Saves `document` over `input.file`: the shared write of every tool that edits an opened `.lila`
 * (`patch_scenario`, and the process tools built on it). Atomic (`writeLilaFile`: a temporary file
 * and a `rename`, so an error never leaves a partial archive), and refused, writing nothing, unless
 * the file on disk is still the one `openLilaProcess` read (`input.snapshot`). The comparison runs
 * inside `writeLilaFile`'s cross-process lock (`${file}.lock`), so a writer in another process (a
 * second MCP server, the CLI, the desktop) cannot pass the same check before either renames. Writes to the same
 * file are serialized within the process, so of two concurrent callers that opened the same
 * version, the second one is refused (`lilaChangedOnDisk`) instead of silently overwriting the
 * first. Returns `document`.
 */
/**
 * An `Error` with the message in the caller's language and a stable `code` (#538), so a caller can
 * tell «changed on disk» (`E-CAMBIO-EXTERNO`) and «busy» (`E-ARCHIVO-OCUPADO`) apart without
 * reading the text.
 */
function codedError(message: string, code: 'E-CAMBIO-EXTERNO' | 'E-ARCHIVO-OCUPADO' | 'E-MODELO-NO-UTF8' | 'E-ESCENARIO-NO-UTF8' | 'E-ARCHIVO-NO-UTF8' | 'E-SOLO-LECTURA' | 'E-ENLACE-ROTO' | 'E-DESTINO-INVALIDO' | 'E-MANIFEST-LIMITE'): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/**
 * #1147: the entry of a model that was not UTF-8 and that `after` changes while replacement
 * characters are still in it, so its original bytes would be lost for them. A replacement that has
 * none (a model converted and imported again) and a deleted process are not.
 */
function editedUnreadableModel(before: ProjectDocument, after: ProjectDocument): string | undefined {
  const old = processesOf(before);
  const next = processesOf(after);
  return before.problems?.find(({ file, encoding }) => {
    if (encoding === undefined) return false;
    const was = file === MODEL_FILE ? old[0] : old.find((p) => file === `processes/${p.slug}/${MODEL_FILE}`);
    // The only process of a project stays itself even when its slug follows its name.
    const is = old.length === 1 && next.length === 1 ? next[0] : next.find((p) => p.slug === was?.slug);
    return was !== undefined && is !== undefined && is.model.xml !== was.model.xml && is.model.xml.includes('\uFFFD');
  })?.file;
}

/** A `writeLilaFile` refusal as the CLI and the MCP server say it. */
export function lilaWriteError(error: ProjectIOError, file: string, locale: Locale): Error {
  const C = messages(locale).cli;
  if (error.code === 'E-SOLO-LECTURA') return codedError(C.lilaReadOnly(file), error.code);
  if (error.code === 'E-ENLACE-ROTO') return codedError(C.lilaBrokenLink(file), error.code);
  if (error.code === 'E-MANIFEST-LIMITE') return codedError(`${file}: ${agentToolMessages(locale).manifestNotWritable()}`, error.code);
  // #1440: the CLI and the MCP server say why in their own language, not in the desktop's.
  if (error.cause instanceof ProjectFormatError && error.cause.reason === 'unreadable') {
    return new Error(`${file}: ${error.code}: ${localizedReason(error.cause.message, locale)}`);
  }
  if (error instanceof LeftoverError) return codedError(C.lilaLeftover(file, error.path, error.kind, error.reason), 'E-DESTINO-INVALIDO');
  return new Error(`${file}: ${error.code}: ${error.message}`);
}

/**
 * #1361: as `editedUnreadableModel`, for a scenario: the entry that was not UTF-8 and that `after`
 * changes while replacement characters are still in it. A deleted one is not.
 */
function editedUnreadableScenario(before: ProjectDocument, after: ProjectDocument): string | undefined {
  const old = processesOf(before);
  const next = processesOf(after);
  return before.problems?.find(({ file, encoding }) => {
    if (encoding === undefined || !file.endsWith(SCENARIO_SUFFIX)) return false;
    const name = file.slice(file.lastIndexOf('/') + 1);
    const was = file === name ? old[0] : old.find((p) => file === `processes/${p.slug}/${name}`);
    const is = old.length === 1 && next.length === 1 ? next[0] : next.find((p) => p.slug === was?.slug);
    if (was === undefined || is === undefined || !Object.hasOwn(is.scenarios, name)) return false;
    return !sameValue(is.scenarios[name], was.scenarios[name]) && JSON.stringify(is.scenarios[name]).includes('\uFFFD');
  })?.file;
}

/**
 * #1421: as `editedUnreadableScenario`, for the manifest (what a `.lila` of `after` would hold), a
 * catalog object and a map.
 */
function editedUnreadableFile(input: LilaProcess, after: ProjectDocument): string | undefined {
  if (input.manifest !== undefined) {
    const manifest = writtenManifest(after);
    if (JSON.stringify(manifest).includes('\uFFFD') && scenarioOriginal(input.manifest, manifest, manifestValue) === undefined) return MANIFEST_FILE;
  }
  const records = (document: ProjectDocument): Map<string, unknown> =>
    new Map<string, unknown>([
      ...(document.catalog ?? []).map((o) => [catalogObjectPath(o), o] as const),
      ...(document.maps ?? []).map((m) => [`maps/${m.id}.json`, m] as const),
    ]);
  const unreadable = input.document.problems?.filter((p) => p.encoding !== undefined && /^(catalog|maps)\//.test(p.file)) ?? [];
  if (unreadable.length === 0) return undefined;
  const before = records(input.document);
  const next = records(after);
  return unreadable.find(({ file }) => {
    const is = next.get(file);
    return is !== undefined && !sameValue(is, before.get(file)) && JSON.stringify(is).includes('\uFFFD');
  })?.file;
}

/** The refusal of `writeLilaProject` over `editedUnreadableModel`, `…Scenario` or `…File`, so a dry run can say it too. */
export function assertModelBytesKept(input: LilaProcess, after: ProjectDocument, locale: Locale = 'en'): void {
  const entry = editedUnreadableModel(input.document, after);
  if (entry !== undefined) throw codedError(messages(locale).cli.lilaModelNotUtf8(input.file, entry), 'E-MODELO-NO-UTF8');
  const scenario = editedUnreadableScenario(input.document, after);
  if (scenario !== undefined) throw codedError(messages(locale).cli.lilaScenarioNotUtf8(input.file, scenario), 'E-ESCENARIO-NO-UTF8');
  const file = editedUnreadableFile(input, after);
  if (file !== undefined) {
    const { cli } = messages(locale);
    // Nothing renames a project from the CLI or MCP: a damaged manifest is only converted.
    throw codedError(file === MANIFEST_FILE ? cli.lilaManifestNotUtf8(input.file) : cli.lilaScenarioNotUtf8(input.file, file), 'E-ARCHIVO-NO-UTF8');
  }
}

export async function writeLilaProject(
  input: LilaProcess,
  document: ProjectDocument,
  locale: Locale = 'en',
  attachments: Pick<WriteLilaOptions, 'staged' | 'baseline' | 'prune'> & { readonly onReport?: (report: WriteReport) => void } = {},
): Promise<ProjectDocument> {
  const { problems: _problems, loose: _loose, ...clean } = document;
  const { onReport, ...options } = attachments;
  assertModelBytesKept(input, clean, locale);
  return exclusive(input.file, async () => {
    try {
      // `overwrite`: the check in `beforeWrite`, against this caller's own snapshot and inside the
      // cross-process lock, replaces the shared map of `projectIO.ts`.
      const report = await writeLilaFile(input.file, clean, {
        ...options,
        locale,
        overwrite: true,
        asRead: true,
        beforeWrite: async () => {
          if (!sameSnapshot(await snapshotOf(input.file), input.snapshot)) {
            throw codedError(messages(locale).cli.lilaChangedOnDisk(input.file), 'E-CAMBIO-EXTERNO');
          }
        },
      });
      onReport?.(report);
    } catch (error) {
      if (error instanceof ProjectIOError && error.code === 'E-ARCHIVO-OCUPADO') {
        throw codedError(messages(locale).cli.lilaBusy(input.file), 'E-ARCHIVO-OCUPADO');
      }
      if (error instanceof ProjectIOError && error.code === 'E-CAMBIO-EXTERNO') {
        throw codedError(messages(locale).cli.lilaChangedOnDisk(input.file), 'E-CAMBIO-EXTERNO');
      }
      if (error instanceof ProjectIOError) throw lilaWriteError(error, input.file, locale);
      throw error;
    }
    return clean;
  });
}

/**
 * Writes `scenario` as the entry `entry` of `input`'s process and saves the `.lila` through
 * `writeLilaProject` (atomic, refused if the file changed since it was opened).
 * The revision of the scenario and of every scenario that extends it goes up by one
 * (`nextScenarioRevisions`), so their runs of the old values are stale.
 * Every other process, scenario and run is carried through unchanged; the archive is re-encoded
 * canonically (`encodeLila`), so an archive the app or the engine wrote keeps every other entry
 * byte for byte. Catalog objects and the entries it could not read are written back as they are in
 * the file (`writeLilaFile`, RM-01 § 8, #725).
 * Returns the project as written.
 */
export async function writeLilaScenario(
  input: LilaProcess,
  entry: string,
  scenario: ScenarioDocument,
  locale: Locale = 'en',
): Promise<ProjectDocument> {
  return writeLilaProject(input, withLilaScenario(input, entry, scenario, locale), locale);
}

/** The project `writeLilaScenario` saves, so that a dry run can check it. */
export function withLilaScenario(input: LilaProcess, entry: string, scenario: ScenarioDocument, locale: Locale = 'en'): ProjectDocument {
  const name = lilaScenarioEntryName(entry, locale);
  const processes = processesOf(input.document).map((p): ProcessDocument => {
    if (p.slug !== input.process.slug) return p;
    const scenarios = { ...p.scenarios, [name]: scenario };
    return { ...p, scenarios, scenarioRevisions: nextScenarioRevisions([name], scenarios, p.scenarioRevisions) };
  });
  return withProcesses(input.document, processes);
}
