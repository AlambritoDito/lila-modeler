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
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  decodeLilaArchive,
  isCatalogId,
  isVersionCardPath,
  keepUnseenVersions,
  ProjectFormatError,
  readLilaPreserved,
  readVersionCardBytes,
  versionCardPaths,
  versionFileReader,
  versionPath,
  VERSIONS_DIR,
  type AttachmentEntry,
  type LilaPreserved,
  type ProjectDocument,
  type VersionCard,
} from '@lila-modeler/engine/project';
import {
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
} from '@lila-modeler/engine/project-fs';
import type { Strings } from './strings/index.js';

/** The container a project was last read from or written to, and what it keeps beside the document. */
export type Source =
  | { readonly kind: 'lila'; readonly path: string; readonly preserved: LilaPreserved }
  | { readonly kind: 'folder'; readonly path: string; readonly kept: FolderKept };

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
    registry.set(document.id, { kind: 'lila', path: dir, preserved });
    setOnScreen(registry, document.id);
    const attachments = Object.keys(preserved.entries)
      .filter(underAttachments)
      .map((file) => ({ file, size: preserved.entries[file]!.length }));
    return { document, problems, loose, attachments };
  }
  const { kept, document, problems, loose } = await readProjectFolder(dir, modelFile);
  keepUndo(registry, document.id, restore);
  if (loose) registry.delete(document.id);
  else registry.set(document.id, { kind: 'folder', path: dir, kept });
  setOnScreen(registry, loose ? undefined : document.id);
  return { document, problems, loose, attachments: loose ? [] : kept.entries.filter(({ file }) => underAttachments(file)) };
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

/** What `attachments` of a read reply lists (RM-04 § 5.2): names outside the entry grammar too. */
const underAttachments = (file: string): boolean => file.startsWith('attachments/');

/**
 * What the folder `source` keeps now: the listing is re-done at write time (#816), so an entry
 * added or removed since the folder was read is carried as it is now. If the folder cannot be read
 * any more, what was listed when it was read is used, and the engine refuses the copy with
 * `E-CAMBIO-EXTERNO` if one of those entries is gone.
 */
async function freshKept(source: Extract<Source, { kind: 'folder' }>): Promise<FolderKept> {
  try {
    return (await readQuietly(() => readProjectFolder(source.path))).kept;
  } catch {
    return source.kept;
  }
}

/**
 * Writes `document` to `dir` (a `.lila` or a folder). In place when `dir` is the registered source
 * of `document.id`, or when nothing is registered for it (a repository never saved, a loose
 * diagram): the engine handles the container's own kept entries, as before. Otherwise a copy that
 * carries the source's kept entries. Afterwards `dir` is the source, with its kept entries read
 * back from what was written, so a later copy does not bring back the files of a process deleted
 * since the project was opened. A loose diagram's save (`diagramOnly`) writes only its `.bpmn` and
 * registers nothing.
 */
export async function writeProjectKeeping(
  registry: SourceRegistry,
  dir: string,
  document: ProjectDocument,
  options: WriteLilaOptions,
): Promise<void> {
  const source = registry.get(document.id);
  const copy = source !== undefined && source.path !== dir && options.diagramOnly !== true ? source : undefined;
  const folderKept = copy?.kind === 'folder' ? await freshKept(copy) : undefined;
  try {
    if (isLilaPath(dir)) {
      const preserved =
        copy === undefined ? undefined : copy.kind === 'lila' ? copy.preserved : await preservedFromFolder(copy.path, folderKept ?? copy.kept, document);
      await writeLilaFile(dir, document, preserved === undefined ? options : { ...options, preserved });
    } else {
      const kept =
        copy === undefined ? undefined : copy.kind === 'lila' ? keptFromPreserved(copy.preserved) : keptFromFolder(copy.path, folderKept ?? copy.kept);
      await writeProjectFolder(dir, document, kept === undefined ? options : { ...options, kept });
    }
  } catch (error) {
    // `keptFromFolder` throws and `preservedFromFolder` rejects before anything is written.
    throw copy?.kind === 'folder' ? asCopySourceError(error, copy.path, folderKept ?? copy.kept) : error;
  }
  lastRead.delete(registry); // What was written is what is known now.
  if (options.diagramOnly !== true) setOnScreen(registry, document.id);
  if (isLilaPath(dir)) {
    let written: ReturnType<typeof readLilaPreserved> | null = null;
    try {
      written = readLilaPreserved(new Uint8Array(await readFile(dir)));
    } catch {
      // Unreadable right after the write: forget, and a later copy carries nothing (as before #690).
    }
    // A card the file holds and the document does not is another program's: a later copy carries it.
    if (written?.id === document.id) {
      registry.set(document.id, { kind: 'lila', path: dir, preserved: keepUnseenVersions(written.preserved, versionCardPaths(document)) });
    } else registry.delete(document.id);
    return;
  }
  if (options.diagramOnly === true) return;
  let written: Awaited<ReturnType<typeof readProjectFolder>> | null = null;
  try {
    // Quiet: what the writer wrote is already recorded, and a file added outside must not become ours (#1002).
    written = await readQuietly(() => readProjectFolder(dir));
  } catch {
    // As for a `.lila` above.
  }
  if (written?.document.id === document.id) registry.set(document.id, { kind: 'folder', path: dir, kept: written.kept });
  else registry.delete(document.id);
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
   */
  | {
      readonly kind: 'registered';
      readonly path: string;
      readonly container: Source['kind'];
      readonly problems: ProjectProblems;
      readonly versions?: readonly VersionCard[];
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
 * what changed since as an external change. A record without `files` owns nothing.
 */
export async function restoreSource(
  registry: SourceRegistry,
  recoveryBytes: Uint8Array,
  record: { readonly project: string; readonly source: string | null; readonly files?: DiskState } | null,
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
  try {
    path = await realpath(record.source);
    if (isLilaPath(path)) {
      const { document, preserved, problems } = await readQuietly(() => readLilaFile(path));
      if (document.id !== id) return { kind: 'gone', path: record.source };
      const versions = lacked(document);
      const seen = new Set([...held, ...versions.map((card) => versionPath(card.id))]);
      adoptDiskState(path, files ?? []);
      rememberLilaCards(path, new Set([...seenLilaCards(path), ...seen]));
      registry.set(id, { kind: 'lila', path, preserved: keepUnseenVersions(preserved, seen) });
      setOnScreen(registry, id);
      return { kind: 'registered', path, container: 'lila', problems: ofRecords(problems), ...(versions.length > 0 ? { versions } : {}) };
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
    adoptDiskState(path, adopted);
    registry.set(id, { kind: 'folder', path, kept });
    setOnScreen(registry, id);
    return { kind: 'registered', path, container: 'folder', problems: ofRecords(problems), ...(versions.length > 0 ? { versions } : {}) };
  } catch {
    return unread();
  }
}
