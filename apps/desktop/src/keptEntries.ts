/**
 * The source registry of the desktop (RM-04 § 5.2, § 9.1, § 11; #690, #817): for each open project
 * id, the container — a `.lila` or a folder — it was last read from or written to, with what that
 * container keeps beside the document (entries this build does not understand, attachments, maps,
 * unreadable scenarios and runs, and the bytes each catalog object was read from).
 *
 * A write to the registered source is **in place**: the engine reads the container's own kept
 * entries (`writeLilaFile` inside its lock, #814; a folder save never touches them). Any other
 * destination is a **copy**: the registered source's kept entries are passed, in every direction.
 * Whether the command was called «Save as» does not matter (RM-04 § 9.1).
 *
 * The bytes stay in the main process (RM-04 § 5.2): the read functions here return the document,
 * its problems and `loose`, never `kept` (`ProjectFolderReply`).
 *
 * Kept apart from `main.ts`, like `authorizedPaths.ts`, so that the handlers' path can be tested
 * with real files and no Electron.
 */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import {
  compareMeasurementFiles,
  decodeLilaArchive,
  isCatalogId,
  isVersionCardPath,
  keepUnseenVersions,
  measurementPath,
  MEASUREMENTS_DIR,
  measurementFileBytes,
  readMeasurementBytes,
  sameMeasurementBytes,
  ProjectFormatError,
  readLilaPreserved,
  readVersionCardBytes,
  versionCardPaths,
  versionFileReader,
  versionPath,
  VERSIONS_DIR,
  type AttachmentEntry,
  type CatalogObject,
  type LilaPreserved,
  type MeasurementFile,
  type ProjectDocument,
  type VersionCard,
} from '@lila-modeler/engine/project';
import {
  ExcludedMeasurementsError,
  folderVersionReader,
  isLilaPath,
  keptFromFolder,
  keptFromPreserved,
  preservedFromFolder,
  FolderGoneError,
  NewerLilaError,
  NotRegularFileError,
  ProjectIOError,
  readLilaFile,
  adoptDiskState,
  readProjectFolder,
  readQuietly,
  rememberLilaCards,
  rememberState,
  seenLilaCards,
  writeLilaFile,
  writeProjectFolder,
  type FolderKept,
  type ProjectFolderReply,
  type WriteLilaOptions,
  type DiskState,
  type WriteReport,
} from '@lila-modeler/engine/project-fs';
import type { Staging } from './attachments.js';
import type { Strings } from './strings/index.js';

/**
 * The container a project was last read from or written to, and what it keeps beside the document.
 * `baseline`: the document last read from it, or last written to it (RM-04 § 4.3): what a save there
 * may remove an attachment by. Never the document of a recovery copy. See `knownBaseline`.
 */
export type Source = {
  readonly path: string;
  readonly baseline: ProjectDocument;
  /** Set by `restoreSource`: until a save, the project on screen has no container of its own (RM-04 § 5.2). */
  readonly restored?: true;
} & (
  | { readonly kind: 'lila'; readonly preserved: LilaPreserved }
  | { readonly kind: 'folder'; readonly kept: FolderKept }
);

/** The registered source of each open project, by project id. */
export type SourceRegistry = Map<string, Source>;

/** The id of the project on screen, when it has a source: the only one whose versions are read (#1234). */
const onScreen = new WeakMap<SourceRegistry, string>();

function setOnScreen(registry: SourceRegistry, id: string | undefined): void {
  if (id === undefined) onScreen.delete(registry);
  else onScreen.set(registry, id);
}

/** The window shows a project with no file behind it: the last read is taken back and nothing is open. */
export function forgetProject(registry: SourceRegistry): void {
  undoLastRead(registry, true);
  onScreen.delete(registry);
}

/**
 * The frozen files of version `version` of the open project, by name, from its source (RM-09 § 2.5):
 * only the names its card lists, and those not there are left out. `null` when `project` is not the
 * open one or its source has no card with that id that can be read.
 */
export async function readVersionFiles(registry: SourceRegistry, project: unknown, version: unknown): Promise<[string, Uint8Array][] | null> {
  const source = typeof project === 'string' && onScreen.get(registry) === project ? registry.get(project) : undefined;
  if (source === undefined || !isCatalogId(version)) return null;
  const entry = versionPath(version);
  const bytes =
    source.kind === 'folder' ? source.kept.objects.get(entry) : Object.hasOwn(source.preserved.objects, entry) ? source.preserved.objects[entry] : undefined;
  if (bytes === undefined) return null;
  const read = readVersionCardBytes(version, bytes);
  if (!('card' in read)) return null;
  const names = read.card.files.map((file) => file.name);
  // A folder is read now, not from its listing: only what the card names, never through a link.
  const reader =
    source.kind === 'lila'
      ? versionFileReader(source.preserved)
      : folderVersionReader(source.path, { entries: names.map((name) => ({ file: `${VERSIONS_DIR}/${version}/${name}`, size: 0 })) });
  const files: [string, Uint8Array][] = [];
  for (const name of names) {
    const held = await reader(version, name);
    if (held !== null) files.push([name, held]);
  }
  return files;
}

/** How to take back the last read, while it may still turn out not to have opened (#1398). */
const lastRead = new WeakMap<SourceRegistry, (doubt: boolean) => void>();

/**
 * The last `readProjectKeeping` did not become the open project: what a save compares with and may
 * delete, and the source registered for that id, go back to what they were before it. Once, and only
 * while nothing was written since. `doubt`: as for `rememberState`, for a caller that cannot tell
 * whether it opened.
 */
export function undoLastRead(registry: SourceRegistry, doubt = false): void {
  const undo = lastRead.get(registry);
  lastRead.delete(registry);
  undo?.(doubt);
}

function keepUndo(registry: SourceRegistry, id: string, restore: (doubt: boolean) => void): void {
  const before = registry.get(id);
  const shown = onScreen.get(registry);
  lastRead.set(registry, (doubt) => {
    restore(doubt);
    setOnScreen(registry, shown);
    if (before === undefined) registry.delete(id);
    else registry.set(id, before);
  });
}

/**
 * Reads the project at `dir` (a `.lila` or a folder; `modelFile` as `readProjectFolder`) and
 * registers `dir` as its source. A loose diagram has no container: whatever was registered for its
 * id is forgotten. The reply never holds `kept`.
 */
export async function readProjectKeeping(
  registry: SourceRegistry,
  dir: string,
  modelFile?: string,
): Promise<ProjectFolderReply & { readonly attachments: readonly AttachmentEntry[] }> {
  const restore = rememberState(dir);
  if (isLilaPath(dir)) {
    const { preserved, document, problems, loose } = await readLilaFile(dir);
    keepUndo(registry, document.id, restore);
    const source: Source = { kind: 'lila', path: dir, preserved, baseline: knownBaseline(document, registry.get(document.id)?.baseline) };
    registry.set(document.id, source);
    setOnScreen(registry, document.id);
    return { document, problems, loose, attachments: attachmentsOf(source) };
  }
  const { kept, document, problems, loose } = await readProjectFolder(dir, modelFile);
  keepUndo(registry, document.id, restore);
  const source: Source = { kind: 'folder', path: dir, kept, baseline: knownBaseline(document, registry.get(document.id)?.baseline) };
  if (loose) registry.delete(document.id);
  else registry.set(document.id, source);
  setOnScreen(registry, loose ? undefined : document.id);
  return { document, problems, loose, attachments: loose ? [] : attachmentsOf(source) };
}

/**
 * `readProjectKeeping`, then `open` with what it read. If `open` fails, nothing opens: the read is
 * taken back (#1398). Not when the read itself is refused: what could be taken back then belongs to an
 * earlier Open, which may be on screen. `open` moves the watcher last, so a failure leaves it put.
 */
export async function readAndOpen<T>(
  registry: SourceRegistry,
  dir: string,
  modelFile: string | undefined,
  open: (read: Awaited<ReturnType<typeof readProjectKeeping>>) => Promise<T>,
): Promise<T> {
  const read = await readProjectKeeping(registry, dir, modelFile);
  try {
    return await open(read);
  } catch (error) {
    undoLastRead(registry);
    throw error;
  }
}

/** The hashes the `attachment` of `object` names, valid or not. */
function hashesNamed(object: CatalogObject): string[] {
  const { sha256, file } = (object['attachment'] ?? {}) as { sha256?: unknown; file?: unknown };
  return [sha256, typeof file === 'string' ? file.slice('attachments/'.length, 'attachments/'.length + 64) : undefined].filter((hash) => typeof hash === 'string');
}

/**
 * `document`, just read, as a baseline. Reading does not mean showing: a reload whose diagram does not
 * open leaves the earlier document on screen, and its save must not remove what only the new one
 * refers to (RM-04 § 4.3: in doubt, it stays). So, while `before` is a baseline of the same project,
 * an attachment that some document has and did not have there cannot be removed until a save writes it.
 */
function knownBaseline(document: ProjectDocument, before: ProjectDocument | undefined): ProjectDocument {
  if (before === undefined) return document;
  const keys = (object: CatalogObject): string[] => hashesNamed(object).map((hash) => JSON.stringify([object.type, object.id, hash]));
  const known = new Set((before.catalog ?? []).flatMap(keys));
  const doubtful = new Set((document.catalog ?? []).filter((object) => keys(object).some((key) => !known.has(key))).flatMap(hashesNamed));
  if (doubtful.size === 0) return document;
  return { ...document, catalog: document.catalog!.filter((object) => !hashesNamed(object).some((hash) => doubtful.has(hash))) };
}

/** What `attachments` of a reply lists (RM-04 § 5.2): names outside the entry grammar too. */
function attachmentsOf(source: Source): readonly AttachmentEntry[] {
  const underAttachments = (file: string): boolean => file.startsWith('attachments/');
  if (source.kind === 'folder') return source.kept.entries.filter(({ file }) => underAttachments(file));
  const { entries } = source.preserved;
  return Object.keys(entries).filter(underAttachments).map((file) => ({ file, size: entries[file]!.length }));
}

/** A source as it is on disk now; `null` when it cannot be read any more. */
type SourceNow = { readonly document: ProjectDocument } & ({ readonly kept: FolderKept } | { readonly preserved: LilaPreserved });

/**
 * The listing is re-done at write time (#816), so an entry added to or removed from the source since
 * it was read is carried as it is now. If a folder cannot be read any more, what was listed when it
 * was read is used, and the engine refuses the copy with `E-CAMBIO-EXTERNO` if one of those entries is gone.
 * A folder that cannot be listed, or a permission refused under a folder of the source (#1505), may hide
 * what that listing lacks: the copy is refused naming it.
 */
async function sourceNow(source: Source): Promise<SourceNow | null> {
  try {
    return await readQuietly<SourceNow>(() => (source.kind === 'lila' ? readLilaFile(source.path) : readProjectFolder(source.path)));
  } catch (error) {
    if (source.kind === 'lila') return null;
    const { code, syscall, path = source.path } = error as NodeJS.ErrnoException;
    const inSource = (to: string): string => relative(source.path, to).split(sep).join('/');
    // Not a file of the root itself: a root with no access leaves the document to be saved elsewhere.
    const denied = (code === 'EACCES' || code === 'EPERM') && inSource(path).includes('/');
    if (syscall !== 'scandir' && !denied) return null;
    // `lstat` is refused by the folder that holds what was asked for.
    const entry = inSource(syscall === 'lstat' ? dirname(path) : path);
    throw new CopySourceError('uncarried', entry || basename(source.path), source.path, { cause: error });
  }
}

/**
 * What the `.lila` `source` keeps, with its measurement files that could not be read as they are `now`
 * (#1191): one that is repaired or gone does not go to the copy as the damaged bytes it was.
 */
function freshPreserved(source: Extract<Source, { kind: 'lila' }>, now: SourceNow | null): LilaPreserved {
  const files = excludedMeasurements(source);
  if (files.length === 0 || now === null || !('preserved' in now) || now.document.id !== source.baseline.id) return source.preserved;
  // Without a prototype: an entry may be called `__proto__` (#762).
  const entries: Record<string, Uint8Array> = Object.assign(Object.create(null), source.preserved.entries);
  for (const file of files) {
    const bytes = now.preserved.entries[file];
    if (bytes === undefined) delete entries[file];
    else entries[file] = bytes;
  }
  return { ...source.preserved, entries };
}

/**
 * #1191: the measurement files a copy of `document` would leave behind without a word: `now` holds
 * something else than when `source` was last read or written (one repaired since, or changed by another
 * program) and `document` does not have it. The three sides are compared here and nowhere else, so
 * nothing has to be remembered from one save to the next. Not one whose KPI the person deleted.
 */
function missedMeasurements(source: Source, now: SourceNow | null, document: ProjectDocument): string[] {
  if (now === null || now.document.id !== document.id) return [];
  const same = (a: MeasurementFile, side: ProjectDocument): boolean => {
    const b = side.measurements?.find(({ id }) => id === a.id);
    const bytes = measurementFileBytes(a); // `null` without measurements, which is as no file.
    return bytes === null ? (b?.measurements.length ?? 0) === 0 : b !== undefined && sameMeasurementBytes(bytes, b);
  };
  const hasKpi = (side: ProjectDocument, id: string): boolean => side.catalog?.some((object) => object.type === 'kpi' && object.id === id) === true;
  return (now.document.measurements ?? [])
    .filter((file) => !same(file, source.baseline) && !same(file, document) && (hasKpi(document, file.id) || !hasKpi(source.baseline, file.id)))
    .map(({ id }) => measurementPath(id));
}

/** The measurement files of `source` that could not be read when it was. */
export function excludedMeasurements(source: Source): string[] {
  const names = source.kind === 'folder' ? source.kept.entries.map(({ file }) => file) : Object.keys(source.preserved.entries);
  return names.filter((file) => file.startsWith(`${MEASUREMENTS_DIR}/`));
}

const holdsMeasurements = (document: ProjectDocument, file: string): boolean => document.measurements?.some(({ id }) => measurementPath(id) === file) === true;

/**
 * #1191: the measurement file of `kpi` in the container of the open project `project`, as it is now:
 * what decides whether that KPI may be deleted. `null` when it cannot be known: nothing is registered
 * for the project (never saved, its source gone) or its container cannot be read as a whole.
 */
export async function measurementFileState(registry: SourceRegistry, project: unknown, kpi: unknown): Promise<'absent' | 'readable' | 'unreadable' | null> {
  const source = typeof project === 'string' ? registry.get(project) : undefined;
  if (source === undefined || !isCatalogId(kpi)) return null;
  const file = measurementPath(kpi);
  const quick = source.kind === 'lila' ? null : await folderMeasurementState(source.path, project as string, kpi);
  if (quick !== null) return quick;
  const now = await lookAt(source.path);
  if (now === null) return null;
  if ('damaged' in now) return now.damaged === file ? 'unreadable' : null;
  if (now.document.id !== project) return null;
  return isUnreadable(now, file) ? 'unreadable' : holdsMeasurements(now.document, file) ? 'readable' : 'absent';
}

/**
 * The same for a folder without reading all of it, which takes seconds in a large one. `null` when
 * anything is out of the ordinary (another project, a link, a folder that cannot be listed): the
 * whole read decides.
 */
async function folderMeasurementState(dir: string, project: string, kpi: string): Promise<'absent' | 'readable' | 'unreadable' | null> {
  try {
    if ((JSON.parse(await readFile(join(dir, 'lila-project.json'), 'utf8')) as { id?: unknown } | null)?.id !== project) return null;
    let at = dir;
    for (const name of measurementPath(kpi).split('/')) {
      // By the listed name: a file system may ignore letter case.
      const entry = (await readdir(at, { withFileTypes: true })).find((one) => one.name === name);
      if (entry === undefined) return 'absent';
      at = join(at, name);
      if (entry.isFile()) return 'file' in readMeasurementBytes(kpi, await readFile(at)) ? 'readable' : 'unreadable';
      if (!entry.isDirectory()) return null;
    }
    return null;
  } catch {
    return null;
  }
}

type Look = Pick<ProjectFolderReply, 'document' | 'problems'>;

/** The project at `path` as it is now, recording nothing; the entry that keeps a `.lila` from being read, or `null`. */
async function lookAt(path: string): Promise<Look | { readonly damaged: string } | null> {
  try {
    return await readQuietly<Look>(() => (isLilaPath(path) ? readLilaFile(path) : readProjectFolder(path)));
  } catch (error) {
    return error instanceof ProjectIOError && error.damagedEntry !== undefined ? { damaged: error.damagedEntry } : null;
  }
}

/** Whether `file`, or a folder above it such as a link, which is not followed, could not be read. */
const isUnreadable = ({ problems }: Look, file: string): boolean =>
  problems.some((problem) => problem.file === file || file.startsWith(`${problem.file}/`));

/**
 * Writes `document` to `dir` (a `.lila` or a folder). In place when `dir` is the registered source
 * of `document.id`, or when nothing is registered for it (a repository never saved, a loose
 * diagram): the engine handles the container's own kept entries, as before. Otherwise a copy that
 * carries the source's kept entries. Afterwards `dir` is the source, with its kept entries read
 * back from what was written, so a later copy does not bring back the files of a process deleted
 * since the project was opened. A loose diagram's save (`diagramOnly`) writes only its `.bpmn` and
 * registers nothing.
 *
 * With `staging` (#948) the save also writes the attachments staged for the project that `document`
 * refers to and, in place, removes those `document` no longer refers to, copied to the staging folder
 * first: an undo needs them. Without it nothing is removed. A save that is refused or fails leaves the
 * container, the staging index and the baseline as they were. The reply is the engine's report, with
 * the entries under `attachments/` as they are now, when `dir` could be read back.
 */
export function writeProjectKeeping(
  registry: SourceRegistry,
  dir: string,
  document: ProjectDocument,
  options: KeepingOptions,
  staging?: Staging,
): Promise<SaveReply> {
  // A loose diagram's save has no attachments.
  if (staging === undefined || options.diagramOnly === true) return writeKeeping(registry, dir, document, options);
  return staging.saving(document.id, async ({ staged, keep, undo }) => {
    const source = registry.get(document.id);
    const baseline = source?.path === dir ? source.baseline : null;
    let names: string[] = [];
    /** What tells whether the container still holds `names`: a folder's files, or the archive not replaced. */
    const holds = async (): Promise<string> => {
      const paths = isLilaPath(dir) ? [dir] : names.map((name) => join(dir, ...name.split('/')));
      const seen = [];
      for (const path of paths) seen.push(await lstat(path, { bigint: true }).then((i) => `${i.ino} ${i.size} ${i.mtimeNs}`, () => ''));
      return seen.join('|');
    };
    let before: string | undefined;
    try {
      return await writeKeeping(registry, dir, document, {
        ...options,
        staged,
        baseline,
        beforeRemove: async (entries) => {
          names = [...entries.keys()];
          before = await holds();
          await keep(entries, baseline);
        },
      });
    } catch (error) {
      // Not when the save was cut half-way (`E-GUARDADO-CORTADO`): the copy may be the only one left.
      if (before !== undefined && before === (await holds())) await undo();
      throw error;
    }
  });
}

/** `withoutMeasurements` (#1191): the files of a `MissedMeasurementsError` the person agreed to leave behind. */
export type KeepingOptions = WriteLilaOptions & { readonly withoutMeasurements?: readonly string[] };

/** `writeProjectKeeping`'s answer. */
export type SaveReply = WriteReport & { readonly attachments?: readonly AttachmentEntry[] };

async function writeKeeping(
  registry: SourceRegistry,
  dir: string,
  document: ProjectDocument,
  { withoutMeasurements = [], ...options }: KeepingOptions,
): Promise<SaveReply> {
  const source = registry.get(document.id);
  const copy = source !== undefined && source.path !== dir && options.diagramOnly !== true ? source : undefined;
  const now = copy === undefined ? null : await sourceNow(copy);
  const missed = copy === undefined ? [] : missedMeasurements(copy, now, document).filter((file) => !withoutMeasurements.includes(file));
  if (missed.length > 0) throw new MissedMeasurementsError(missed, copy!.path);
  const folderKept = copy?.kind === 'folder' && now !== null && 'kept' in now ? now.kept : undefined;
  const lilaKept = copy?.kind === 'lila' ? freshPreserved(copy, now) : undefined;
  let report: WriteReport;
  try {
    if (isLilaPath(dir)) {
      const preserved =
        copy === undefined ? undefined : copy.kind === 'lila' ? lilaKept : await preservedFromFolder(copy.path, folderKept ?? copy.kept, document);
      report = await writeLilaFile(dir, document, preserved === undefined ? options : { ...options, preserved });
    } else {
      const kept =
        copy === undefined ? undefined : copy.kind === 'lila' ? keptFromPreserved(lilaKept ?? copy.preserved) : keptFromFolder(copy.path, folderKept ?? copy.kept);
      report = await writeProjectFolder(dir, document, kept === undefined ? options : { ...options, kept });
    }
  } catch (error) {
    // The change that a save in place is refused for: a damaged measurement file is named, not only its archive.
    if (copy === undefined && error instanceof ProjectIOError && error.code === 'E-CAMBIO-EXTERNO' && (document.measurements ?? []).length > 0) {
      const now = await lookAt(dir);
      const entry = now === null || 'damaged' in now ? undefined : document.measurements!.map(({ id }) => measurementPath(id)).find((file) => isUnreadable(now, file));
      if (entry !== undefined) throw new UnreadableMeasurementsError(entry, dir, { cause: error });
    }
    if (error instanceof ExcludedMeasurementsError) throw new UnreadableMeasurementsError(error.entry, copy?.path ?? dir, { cause: error });
    // `keptFromFolder` throws and `preservedFromFolder` rejects before anything is written.
    throw copy?.kind === 'folder' ? asCopySourceError(error, copy.path, folderKept ?? copy.kept) : error;
  }
  lastRead.delete(registry); // What was written is what is known now.
  if (options.diagramOnly !== true) setOnScreen(registry, document.id);
  const register = (source: Source): SaveReply => {
    registry.set(document.id, source);
    return { ...report, attachments: attachmentsOf(source) };
  };
  if (isLilaPath(dir)) {
    let written: ReturnType<typeof readLilaPreserved> | null = null;
    try {
      written = readLilaPreserved(new Uint8Array(await readFile(dir)));
    } catch {
      // Unreadable right after the write: forget, and a later copy carries nothing (as before #690).
    }
    // A card the file holds and the document does not is another program's: a later copy carries it.
    if (written?.id === document.id) {
      return register({ kind: 'lila', path: dir, preserved: keepUnseenVersions(written.preserved, versionCardPaths(document)), baseline: document });
    }
    registry.delete(document.id);
    return report;
  }
  if (options.diagramOnly === true) return report;
  let written: Awaited<ReturnType<typeof readProjectFolder>> | null = null;
  try {
    // Quiet: what the writer wrote is already recorded, and a file added outside must not become ours (#1002).
    written = await readQuietly(() => readProjectFolder(dir));
  } catch {
    // As for a `.lila` above.
  }
  if (written?.document.id === document.id) return register({ kind: 'folder', path: dir, kept: written.kept, baseline: document });
  registry.delete(document.id);
  return report;
}

/**
 * A copy from a source folder refused because of the source, not the destination (#816's refusals,
 * RM-04 § 9.1): an entry the folder holds that no copy can carry (`uncarried`, an unreadable file or
 * folder, a name with `\`), an entry that changed or vanished since it was checked, or one that is
 * a symlink. Nothing was written. `code` is what reaches the renderer before the localized text
 * (`copySourceMessage`).
 */
export class CopySourceError extends Error {
  constructor(
    readonly reason: 'uncarried' | 'changed' | 'symlink',
    readonly entry: string,
    readonly source: string,
    options?: { cause: unknown },
  ) {
    super(`${reason}: "${entry}" in ${source}`, options);
    this.name = 'CopySourceError';
  }

  /**
   * `E-ENTRY-PATH` and `E-SYMLINK` as the engine names them. A changed source is `E-CAMBIO-ORIGEN`,
   * not the engine's `E-CAMBIO-EXTERNO`: the renderer reads that code as "the destination changed"
   * and offers to overwrite it, which cannot help when the source is what changed.
   */
  get code(): string {
    return this.reason === 'uncarried' ? 'E-ENTRY-PATH' : this.reason === 'symlink' ? 'E-SYMLINK' : 'E-CAMBIO-ORIGEN';
  }
}

/**
 * #1191: a save refused because the measurement file `entry` of `container` cannot be read, and the
 * document has measurements for that KPI. Nothing was written.
 */
export class UnreadableMeasurementsError extends Error {
  constructor(
    readonly entry: string,
    readonly container: string,
    options?: { cause: unknown },
  ) {
    super(`unreadable measurements: "${entry}" in ${container}`, options);
    this.name = 'UnreadableMeasurementsError';
  }
}

/**
 * #1191: a copy not made yet, because `container` holds measurements in `entries` that the document
 * does not have: the person is asked first. Nothing was written.
 */
export class MissedMeasurementsError extends Error {
  constructor(
    readonly entries: readonly string[],
    readonly container: string,
  ) {
    super(`measurements not in the project on screen: ${entries.map((entry) => `"${entry}"`).join(', ')} in ${container}`);
    this.name = 'MissedMeasurementsError';
  }
}

/**
 * `error` as a `CopySourceError` when it is one of the engine's refusals about the source folder
 * `source` read as `kept`; anything else as it is. The engine quotes the entry first in each of
 * those messages, and only names it lists as kept (or as not carriable) are taken as the source's.
 */
function asCopySourceError(error: unknown, source: string, kept: FolderKept): unknown {
  const first = kept.uncarried[0];
  if (error instanceof ProjectFormatError && error.code === 'LILA-ENTRY-PATH' && first !== undefined && error.message.includes(`"${first}"`)) {
    return new CopySourceError('uncarried', first, source, { cause: error });
  }
  if (error instanceof ProjectIOError && (error.code === 'E-CAMBIO-EXTERNO' || error.code === 'E-SYMLINK')) {
    const name = /^"([^"]*)"/.exec(error.message)?.[1];
    if (name !== undefined && kept.entries.some((entry) => entry.file === name)) {
      return new CopySourceError(error.code === 'E-SYMLINK' ? 'symlink' : 'changed', name, source, { cause: error });
    }
  }
  return error;
}

/** The text the user sees for `error`, in the language of `strings`. */
export function copySourceMessage(strings: Strings, error: CopySourceError): string {
  const S = strings.copiaOrigen;
  const text = error.reason === 'uncarried' ? S.noCopiable : error.reason === 'symlink' ? S.symlink : S.cambiado;
  return text(error.entry, error.source);
}

/**
 * The text the user sees for a disk refusal, after its code: a damaged archive (#951), a newer one
 * (#1056) and a folder gone during the save (#1172) in the language of `strings`, anything else as
 * the engine says it.
 */
export function diskErrorMessage(strings: Strings, error: ProjectIOError): string {
  if (error instanceof NotRegularFileError) return strings.noEsArchivo(error.path);
  if (error instanceof FolderGoneError) return strings.carpetaDesaparecida(error.folder, error.wrote);
  if (error instanceof NewerLilaError) return strings.archivoMasNuevo(error.file, error.version);
  return error.damagedEntry === undefined ? error.message : strings.archivoDanado(JSON.stringify(error.damagedEntry));
}

/** The `project` of `recovery-source.json`: the sha256 of the project id, never the id (RM-04 § 11, § 16). */
export function projectHash(id: string): string {
  return createHash('sha256').update(id, 'utf8').digest('hex');
}

type ProjectProblems = Awaited<ReturnType<typeof readProjectFolder>>['problems'];

/**
 * A KPI whose file was excluded is not deleted (RM-05 § 10.4), and a record file that was may name a
 * document as evidence (RM-10 § 5.3): the restored project must know. Nor is the id of a version card
 * that was excluded taken again (RM-09 § 2.2).
 */
const ofRecords = (problems: ProjectProblems): ProjectProblems => problems.filter((p) => /^records($|\/kpi-observation\/|\/quality|\/process-version($|\/))/.test(p.file));

/** What the restore found at the source `recovery-source.json` names. */
export type RestoredSource =
  /** No source to look for: an older build's copy, an unsaved repository (`source: null`), or a record of another copy. */
  | { readonly kind: 'none' }
  /**
   * Found and registered for the restored project: a save to `path` is in place. `problems`: the
   * measurement (#967), quality record and version card files of the source that cannot be read, which
   * the recovery copy does not say. `versions`: the source's cards the copy lacks, loaded again (RM-09 § 2.5).
   * `attachments`: the entries it holds. `measurements`: the files the crashed session could not read
   * and now can be (#1191), for the restored document to hold.
   */
  | {
      readonly kind: 'registered';
      readonly path: string;
      readonly container: Source['kind'];
      readonly problems: ProjectProblems;
      readonly attachments: readonly AttachmentEntry[];
      readonly versions?: readonly VersionCard[];
      readonly measurements?: readonly MeasurementFile[];
    }
  /** `path` is gone, unreadable, or holds another project: the restored copy has the document only. */
  | { readonly kind: 'gone'; readonly path: string };

/**
 * On «Restore» (RM-04 § 11): finds the source `record` names for the project in `recoveryBytes`
 * and registers it, so that the first save of the restored project to that path is in place and a
 * save elsewhere is a copy from it. Never throws: a kept entry never makes the restore fail.
 *
 * The source is read without recording it, and `record.files` (`diskState`, taken with the copy)
 * is adopted instead (#1002): the first save removes only what the crashed session owned, and sees
 * what changed since as an external change. A record without `files` owns nothing. A measurement file
 * that `record.unreadable` names and can be read now is loaded, and owned as read (#1191).
 */
export async function restoreSource(
  registry: SourceRegistry,
  recoveryBytes: Uint8Array,
  record: { readonly project: string; readonly source: string | null; readonly files?: DiskState; readonly unreadable?: readonly string[] } | null,
): Promise<RestoredSource> {
  if (record === null || record.source === null) return { kind: 'none' };
  lastRead.delete(registry); // What is adopted below is not to be taken back.
  let recovery: ReturnType<typeof readLilaPreserved>;
  try {
    recovery = readLilaPreserved(recoveryBytes);
  } catch {
    return { kind: 'none' };
  }
  const { id } = recovery;
  // A record written beside another copy does not describe this one.
  if (projectHash(id) !== record.project) return { kind: 'none' };
  let path = record.source;
  // A version card the copy lacks is never taken for a deleted one (RM-09 § 2.5): the source's stays,
  // unless the window gets it back (`versions`, only into a version 3 copy, which can hold it).
  const held = new Set(Object.keys(recovery.preserved.objects));
  const version3 = decodeLilaArchive(recoveryBytes).document.formatVersion === 3;
  const lacked = (document: ProjectDocument): VersionCard[] =>
    version3 ? (document.versions ?? []).filter((card) => !held.has(versionPath(card.id))) : [];
  const known = (name: string, back: ReadonlySet<string> = new Set()): boolean => {
    const entry = name.split(sep).join('/');
    return !isVersionCardPath(entry) || held.has(entry) || back.has(entry);
  };
  const files = record.files?.filter(([name]) => known(name));
  // A source that cannot be reached or read: what the crashed session saw of it is still adopted, so
  // a later save onto it does not write over what changed or appeared since (#1028).
  const unread = (): RestoredSource => {
    if (files !== undefined) adoptDiskState(path, files);
    return { kind: 'gone', path: record.source! };
  };
  /** What of `document`, the source as it is now, the crashed session could not read and the copy lacks. */
  const repaired = (document: ProjectDocument): MeasurementFile[] =>
    (version3 ? document.measurements ?? [] : [])
      .filter(({ id }) => record.unreadable?.includes(measurementPath(id)) === true && !held.has(measurementPath(id)))
      .sort(compareMeasurementFiles);
  try {
    path = await realpath(record.source);
    if (isLilaPath(path)) {
      const { document, preserved, problems } = await readQuietly(() => readLilaFile(path));
      if (document.id !== id) return { kind: 'gone', path: record.source };
      const versions = lacked(document);
      const seen = new Set([...held, ...versions.map((card) => versionPath(card.id))]);
      const measurements = repaired(document);
      adoptDiskState(path, files ?? []);
      rememberLilaCards(path, new Set([...seenLilaCards(path), ...seen]));
      const source: Source = { kind: 'lila', path, preserved: keepUnseenVersions(preserved, seen), baseline: document, restored: true };
      registry.set(id, source);
      setOnScreen(registry, id);
      return { kind: 'registered', path, container: 'lila', problems: ofRecords(problems), attachments: attachmentsOf(source), ...(versions.length > 0 ? { versions } : {}), ...(measurements.length > 0 ? { measurements } : {}) };
    }
    // Before the read: a file that changes after it is then an external change, never written over.
    const before = new Map<string, DiskState[number]>();
    for (const file of record.unreadable ?? []) {
      const name = file.split('/').join(sep);
      const info = await stat(join(path, name)).catch(() => null);
      if (info !== null) before.set(file, [name, info.mtimeMs, info.size, true]);
    }
    const { document, kept, loose, problems } = await readQuietly(() => readProjectFolder(path));
    if (loose) return unread();
    if (document.id !== id) return { kind: 'gone', path: record.source };
    // The cards the window gets back are its own, so that deleting one of them deletes its file.
    const versions = lacked(document);
    const back = new Set(versions.map((card) => versionPath(card.id)));
    const adopted = record.files?.filter(([name]) => known(name, back)) ?? [];
    for (const entry of back) {
      const name = entry.split('/').join(sep);
      if (record.files === undefined || adopted.some(([file]) => file === name)) continue;
      const info = await stat(join(path, name));
      adopted.push([name, info.mtimeMs, info.size, true]);
    }
    const measurements = repaired(document);
    adopted.push(...measurements.map((file) => before.get(measurementPath(file.id))).filter((row) => row !== undefined));
    adoptDiskState(path, adopted);
    const source: Source = { kind: 'folder', path, kept, baseline: document, restored: true };
    registry.set(id, source);
    setOnScreen(registry, id);
    return { kind: 'registered', path, container: 'folder', problems: ofRecords(problems), attachments: attachmentsOf(source), ...(versions.length > 0 ? { versions } : {}), ...(measurements.length > 0 ? { measurements } : {}) };
  } catch {
    return unread();
  }
}
