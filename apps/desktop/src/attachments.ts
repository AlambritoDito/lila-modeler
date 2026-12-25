/**
 * The staging folder of the desktop (RM-04 § 5.2, § 6.1; #938): an attachment added and not saved
 * yet is copied by the main process into `<root>/<sha256 of project id>/<entry name>`, recorded in
 * the `index.json` of that folder. The bytes never cross IPC and the renderer never names a path.
 * A save takes the staged files from there, and first copies there what it removes from the
 * repository, so that an undo can bring it back (§ 4.3; #948).
 *
 * Kept apart from `main.ts`, like `keptEntries.ts`, so that the handler's path can be tested with
 * real files and no Electron.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, readFile, rename, rm, rmdir, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import {
  ATTACHMENT_TYPES,
  AttachmentError,
  attachmentExtension,
  attachmentName,
  attachmentPath,
  checkNewAttachment,
  DEFAULT_LIMITS,
  isAttachmentEntry,
  isCatalogId,
  limitsOf,
  referredEntries,
  type AttachmentRef,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { ProjectIOError, type CheckedEntry } from '@lila-modeler/engine/project-fs';
import { projectHash } from './keptEntries.js';
import type { Strings } from './strings/index.js';

/** One record of `index.json`, keyed by (`id`, `sha256`). */
export interface StagingRecord {
  readonly id: string;
  readonly sha256: string;
  readonly file: string;
  readonly name: string;
}

export interface StagingOptions {
  /** The project hashes the recovery copies name (`recovery-source.json`, § 11; kept ones too), never deleted. */
  readonly protectedProject: () => Promise<string | null | readonly (string | null)[]>;
  /** Test seam: runs between the `fstat` of the source and the copy. */
  readonly afterStat?: () => Promise<void>;
  /** Test seam: the bytes of each read of the source. */
  readonly onRead?: (bytes: number) => void;
}

/** What a save may do with the staging folder of its project, while nothing else changes it. */
export interface StagingSession {
  /**
   * Every entry file there, recorded or not, and every recorded entry whose file is gone: that one
   * cannot be opened, so the writer refuses a save that needs it (§ 14.2).
   */
  readonly staged: ReadonlyMap<string, CheckedEntry>;
  /**
   * Copies `entries`, which the save is about to remove, and records each under the documents of
   * `baseline` that referred to it; on disk, not only in its cache, when it resolves. A copy that is
   * there already with the right bytes stays.
   */
  readonly keep: (entries: ReadonlyMap<string, Uint8Array | CheckedEntry>, baseline: ProjectDocument | null) => Promise<void>;
  /** The save removed nothing after all: what `keep` added goes. Never throws. */
  readonly undo: () => Promise<void>;
}

/** An entry a save would remove could not be copied to the staging folder first: the save is refused. */
export class NotKeptError extends Error {
  constructor(options: { cause: unknown }) {
    super('an attachment to be removed could not be kept for undo', options);
    this.name = 'NotKeptError';
  }
}

const CHUNK = 1024 * 1024;
/** Not through a link, and never blocking on a FIFO. */
const READ_OWN = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const PROJECT_FOLDER = /^[0-9a-f]{64}$/;

const unreadable = (): never => {
  throw new AttachmentError({ reason: 'unreadable' });
};

/** A real directory at `dir`: a link or a file in its place is removed, never followed. */
async function ownDirectory(dir: string): Promise<void> {
  const info = await lstat(dir).catch(() => null);
  if (info !== null && !info.isDirectory()) await rm(dir, { force: true });
  await mkdir(dir, { recursive: true });
}

/** `tmp` takes the place of `target`; also of a folder there, where Lila only puts files. */
async function replace(tmp: string, target: string): Promise<void> {
  await rename(tmp, target).catch(async (error: unknown) => {
    if (!(await isFolder(target))) throw error;
    await rm(target, { recursive: true });
    await rename(tmp, target);
  });
}

/** `task` over `items`, a few at a time. Rejects with the first error once none is running. */
async function inParallel<T>(items: Iterable<T>, task: (item: T) => Promise<void>): Promise<void> {
  const errors: unknown[] = [];
  const next = items[Symbol.iterator]();
  const worker = async (): Promise<void> => {
    for (let item = next.next(); !item.done && errors.length === 0; item = next.next()) {
      await task(item.value).catch((error: unknown) => void errors.push(error));
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  if (errors.length > 0) throw errors[0];
}

/** Temporary file, flushed, and `rename`, so a crash leaves the previous file or none. */
async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${randomUUID()}`;
  try {
    const out = await open(tmp, 'wx');
    try {
      await out.writeFile(text);
      await out.sync();
    } finally {
      await out.close();
    }
    await replace(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

/** Flushes the names in `dir`. Windows cannot open a folder: there the file system's journal does it. */
async function syncFolder(dir: string): Promise<void> {
  await open(dir, 'r').then((handle) => handle.sync().finally(() => handle.close())).catch(() => {});
}

/** Reads `from` to its end, a chunk at a time, into `to` when there is one. */
async function pump(
  from: FileHandle,
  to: FileHandle | null,
  limits: { readonly limit?: number; readonly onRead?: ((bytes: number) => void) | undefined } = {},
): Promise<{ sha256: string; size: number }> {
  const { limit = Infinity, onRead } = limits;
  const hash = createHash('sha256');
  // No larger than the file: a save may read tens of thousands of small ones.
  const buffer = Buffer.allocUnsafe(Math.min(CHUNK, Math.max((await from.stat()).size + 1, 65_536)));
  let size = 0;
  for (;;) {
    const { bytesRead } = await from.read(buffer, 0, buffer.length, null).catch(unreadable);
    if (bytesRead === 0) return { sha256: hash.digest('hex'), size };
    onRead?.(bytesRead);
    size += bytesRead;
    // The limit holds on the bytes really read, whatever `fstat` said.
    if (size > limit) throw new AttachmentError({ reason: 'too-large', limit });
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    await to?.writeFile(chunk);
  }
}

/** The very file `entry` was checked as, opened, or `unreadable`. */
async function openChecked(entry: CheckedEntry): Promise<FileHandle> {
  const handle = await open(entry.path, READ_OWN).catch(unreadable);
  const info = await handle.stat({ bigint: true });
  if (info.isFile() && info.dev === entry.dev && info.ino === entry.ino) return handle;
  await handle.close();
  return unreadable();
}

/** The regular file at `path` as an entry `name`, or `null`; a link is not one. */
async function checkOwn(name: string, path_: string): Promise<CheckedEntry | null> {
  const info = await lstat(path_, { bigint: true }).catch(() => null);
  return info?.isFile() === true ? { name, path: path_, dev: info.dev, ino: info.ino } : null;
}

/** The staged file `entry` when its bytes match its name. */
async function matches(entry: CheckedEntry | null): Promise<boolean> {
  if (entry === null) return false;
  const handle = await openChecked(entry).catch(() => null);
  if (handle === null) return false;
  try {
    return entry.name.startsWith(`attachments/${(await pump(handle, null)).sha256}`);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

/** Writes the bytes of `source` to a new file `target`; not flushed. */
async function write(source: Uint8Array | CheckedEntry, target: string): Promise<void> {
  const out = await open(target, 'wx');
  try {
    if (source instanceof Uint8Array) return await out.writeFile(source);
    const from = await openChecked(source);
    await pump(from, out).finally(() => from.close());
  } finally {
    await out.close();
  }
}

/**
 * Gives the very file `source` was checked as a second name, `target`: its own is about to go, so
 * nothing is copied. `false`, and no `target`, on another disk or one without hard links.
 */
async function linked(source: CheckedEntry, target: string): Promise<boolean> {
  if (!(await link(source.path, target).then(() => true, () => false))) return false;
  const now = await checkOwn(source.name, target);
  if (now !== null && now.dev === source.dev && now.ino === source.ino) return true;
  await rm(target, { force: true });
  return false;
}

const isFolder = (dir: string): Promise<boolean> => lstat(dir).then((info) => info.isDirectory(), () => false);
/** The hash in an entry name. */
const hashIn = (entry: string): string => entry.slice('attachments/'.length, 'attachments/'.length + 64);
const keyOf = (id: string, sha256: string): string => JSON.stringify([id, sha256]);

/**
 * The index of the staging folder `folder`; a missing or damaged one is empty. A record is kept only
 * if its id and entry name are in the grammar and the entry is that of its hash: whoever reads them
 * builds paths from them.
 */
export async function readStagingIndex(folder: string): Promise<Map<string, StagingRecord>> {
  const records = new Map<string, StagingRecord>();
  const file = path.join(folder, 'index.json');
  try {
    // Only a regular file is read: not through a link, and never blocking on a FIFO.
    if (!(await lstat(file)).isFile()) return records;
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    for (const record of Array.isArray(value) ? (value as unknown[]) : []) {
      const { id, sha256, file: entry, name } = (record ?? {}) as Record<string, unknown>;
      if (!isCatalogId(id) || typeof entry !== 'string' || !isAttachmentEntry(entry) || typeof name !== 'string') continue;
      // `isAttachmentEntry` puts 64 hexadecimal characters there, so this checks `sha256` too.
      if (typeof sha256 !== 'string' || sha256 !== hashIn(entry)) continue;
      records.set(keyOf(id, sha256), { id, sha256, file: entry, name });
    }
  } catch {
    // Nothing to keep.
  }
  return records;
}

export function createStaging(root: string, options: StagingOptions) {
  /** `limits.attachmentBytes` of each container, as last read or written, by its path. */
  const limits = new Map<string, number>();
  /**
   * The entries this session put in each staging folder: with its index gone too, a save must still
   * refuse, not leave the file out.
   */
  const session = new Map<string, Set<string>>();
  const remember = (folder: string, files: readonly string[]): void => {
    session.set(folder, new Set([...(session.get(folder) ?? []), ...files]));
  };
  const oneAtATime = () => {
    let queue: Promise<unknown> = Promise.resolve();
    return <T>(task: () => Promise<T>): Promise<T> => {
      const run = queue.then(task);
      queue = run.catch(() => {});
      return run;
    };
  };
  /** Stages and sweeps, one at a time: a sweep never meets a copy half done. */
  const serial = oneAtATime();
  /**
   * What changes the entries or an index, and each save: a save never waits for a file being copied
   * (its source may be a disk that stopped answering), only for that file to get its name and record.
   * Taken inside `serial`, never around it.
   */
  const exclusive = oneAtATime();

  /** Deletes every staging folder but the protected one and those in `keep`. Never throws. */
  const remove = (keep: ReadonlySet<string>): Promise<void> => exclusive(async () => {
    try {
      // Before anything is forgotten or deleted; if it throws, nothing is.
      const kept = [await options.protectedProject()].flat();
      for (const folder of [...session.keys()]) {
        const name = path.basename(folder);
        if (!kept.includes(name) && !keep.has(name)) session.delete(folder);
      }
      // A linked root is left alone: nothing outside `root` is ever deleted.
      if (!(await lstat(root)).isDirectory()) return;
      for (const name of await readdir(root)) {
        if (!PROJECT_FOLDER.test(name) || kept.includes(name) || keep.has(name)) continue;
        // `rm` removes a link itself, at any depth, and does not follow it.
        await rm(path.join(root, name), { recursive: true, force: true }).catch(() => {});
      }
    } catch {
      // No staging folder, or it cannot be listed: the next launch tries again.
    }
  });

  const writeIndex = async (folder: string, records: ReadonlyMap<string, StagingRecord>): Promise<void> => {
    await writeAtomic(path.join(folder, 'index.json'), `${JSON.stringify([...records.values()])}\n`);
    for (const dir of [path.join(folder, 'attachments'), folder, root, path.dirname(root)]) await syncFolder(dir);
  };

  /** Copies `source` for `project` and records it for the document `id`: the entry and its size. */
  async function copy(project: string, id: string, source: string, limit: number): Promise<{ record: StagingRecord; size: number }> {
    const name = attachmentName(path.basename(source));
    const document = { limits: { attachmentBytes: limit } };
    // Opened once, without blocking on a FIFO (not defined on Windows, which has none among its files).
    const handle = await open(source, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(unreadable);
    try {
      const info = await handle.stat().catch(unreadable);
      if (!info.isFile()) unreadable();
      checkNewAttachment(document, [], { name, size: info.size });
      await options.afterStat?.();
      const folder = path.join(root, projectHash(project));
      const entries = path.join(folder, 'attachments');
      let tmp: string | null = null;
      try {
        await ownDirectory(root);
        await ownDirectory(folder);
        await ownDirectory(entries);
        tmp = path.join(entries, `staging.tmp-${randomUUID()}`);
        const out = await open(tmp, 'wx');
        let found: { sha256: string; size: number };
        try {
          found = await pump(handle, out, { limit, onRead: options.onRead });
          await out.sync();
        } finally {
          await out.close();
        }
        const { sha256, size } = found;
        checkNewAttachment(document, [], { name, size });
        const file = attachmentPath(sha256, name);
        const record = { id, sha256, file, name };
        const staged = tmp;
        await exclusive(async () => {
          // Over a staged copy of that name too (§ 6.1 step 4); a link there is replaced, not followed.
          const added = (await lstat(path.join(folder, file)).catch(() => null)) === null;
          await replace(staged, path.join(folder, file));
          try {
            const records = await readStagingIndex(folder);
            await writeIndex(folder, records.set(keyOf(id, sha256), record));
            remember(folder, [file]);
          } catch (error) {
            // No record, no entry; one that was already staged may be another record's and stays.
            if (added) await rm(path.join(folder, file), { force: true });
            throw error;
          }
        });
        return { record, size };
      } catch (error) {
        await exclusive(async () => {
          if (tmp !== null) await rm(tmp, { force: true });
          // Only the empty ones go.
          await rmdir(entries).catch(() => {});
          await rmdir(folder).catch(() => {});
        });
        throw error;
      }
    } finally {
      await handle.close();
    }
  }

  /** `StagingSession.staged` of `folder`. No link is followed, on the way or at the end. */
  async function stagedIn(folder: string): Promise<Map<string, CheckedEntry>> {
    const staged = new Map<string, CheckedEntry>();
    const entries = path.join(folder, 'attachments');
    const own = (await isFolder(root)) && (await isFolder(folder));
    for (const name of own && (await isFolder(entries)) ? await readdir(entries).catch(() => []) : []) {
      const file = `attachments/${name}`;
      const entry = isAttachmentEntry(file) ? await checkOwn(file, path.join(entries, name)) : null;
      if (entry !== null) staged.set(file, entry);
    }
    const indexed = own ? [...(await readStagingIndex(folder)).values()].map(({ file }) => file) : [];
    for (const file of [...indexed, ...(session.get(folder) ?? [])]) {
      // No file has this identity, so the entry reads as gone even if something appears there.
      if (!staged.has(file)) staged.set(file, { name: file, path: path.join(folder, file), dev: -1n, ino: -1n });
    }
    return staged;
  }

  function keeper(folder: string): Pick<StagingSession, 'keep' | 'undo'> {
    const added: string[] = [];
    const recorded: string[] = [];
    let indexed = false;
    const keep = async (entries: ReadonlyMap<string, Uint8Array | CheckedEntry>, baseline: ProjectDocument | null): Promise<void> => {
      for (const dir of [root, folder, path.join(folder, 'attachments')]) await ownDirectory(dir);
      const listed = new Set(await readdir(path.join(folder, 'attachments')));
      const copied: string[] = [];
      await inParallel(entries, async ([file, source]) => {
        const target = path.join(folder, file);
        copied.push(target);
        if (!listed.has(path.basename(file))) {
          added.push(file);
          if (source instanceof Uint8Array || !(await linked(source, target))) await write(source, target);
          return;
        }
        const there = await checkOwn(file, target);
        if (await matches(there)) return;
        const tmp = path.join(folder, 'attachments', `staging.tmp-${randomUUID()}`);
        try {
          await write(source, tmp);
          await replace(tmp, target);
          if (there === null) added.push(file);
        } catch (error) {
          await rm(tmp, { force: true });
          throw error;
        }
      });
      // Flushed once all are written: the disk takes thousands together much faster than one by one.
      await inParallel(copied, async (target) => {
        // Windows flushes only a file open for writing; one linked from a repository may be read-only.
        const handle = await open(target, READ_OWN | constants.O_RDWR).catch(() => open(target, READ_OWN));
        await handle.sync().finally(() => handle.close());
      });
      const byHash = new Map([...entries.keys()].map((file) => [hashIn(file), file]));
      const records = await readStagingIndex(folder);
      for (const object of baseline?.catalog ?? []) {
        const field = object['attachment'] as Record<string, unknown> | null | undefined;
        if (object.type !== 'document' || typeof field !== 'object' || field === null) continue;
        const { sha256, file, name } = field;
        // By its own entry name, else by its hash: never one by one over every entry.
        for (const entry of [entries.has(String(file)) ? String(file) : undefined, byHash.get(String(sha256))]) {
          if (entry === undefined) continue;
          const key = keyOf(object.id, hashIn(entry));
          // One the session staged for this document stays, with the name it was given last.
          if (records.has(key) || !referredEntries([object])(entry)) continue;
          records.set(key, { id: object.id, sha256: hashIn(entry), file: entry, name: typeof name === 'string' ? name : path.basename(entry) });
          recorded.push(key);
        }
      }
      indexed = true;
      await writeIndex(folder, records);
      remember(folder, added);
    };
    const undo = async (): Promise<void> => {
      try {
        for (const file of added) await rm(path.join(folder, file), { force: true });
        for (const file of added) session.get(folder)?.delete(file);
        if (!indexed) return;
        const records = await readStagingIndex(folder);
        for (const key of recorded) records.delete(key);
        if (records.size > 0) await writeIndex(folder, records);
        else await rm(path.join(folder, 'index.json'), { force: true });
      } catch {
        // More than needed stays in the folder: harmless, and gone with it.
      }
    };
    return {
      keep: (entries, baseline) => keep(entries, baseline).catch((cause: unknown) => { throw new NotKeptError({ cause }); }),
      undo,
    };
  }

  return {
    /** `dir` was read or written holding `document`. */
    containerRead(dir: string, document: Pick<ProjectDocument, 'limits'>): void {
      limits.set(dir, limitsOf(document).attachmentBytes);
    },

    /**
     * Copies `source` into the staging folder of `project` and records it for the document `id`.
     * `dir`: the open container, or `null` for a repository never saved (the default limit).
     */
    stage(request: { project: string; dir: string | null; id: string; source: string }): Promise<AttachmentRef> {
      const { project, dir, id, source } = request;
      const limit = (dir === null ? undefined : limits.get(dir)) ?? DEFAULT_LIMITS.attachmentBytes;
      return serial(async () => {
        const { record: { file, name, sha256 }, size } = await copy(project, id, source, limit);
        return { file, name, mediaType: ATTACHMENT_TYPES.get(attachmentExtension(name)!)!, size, sha256 };
      });
    },

    /** Runs the save `task` of `project`, which alone uses its staging folder meanwhile. */
    saving<T>(project: string, task: (session: StagingSession) => Promise<T>): Promise<T> {
      const folder = path.join(root, projectHash(project));
      return exclusive(async () => task({ staged: await stagedIn(folder), ...keeper(folder) }));
    },

    /** The staged entries of the project whose `projectHash` is `hash`. */
    present(hash: string): Promise<{ readonly file: string; readonly size: number }[]> {
      return exclusive(async () => {
        const found = [];
        for (const { name, path: at } of (await stagedIn(path.join(root, hash))).values()) {
          const info = await lstat(at).catch(() => null);
          if (info?.isFile() === true) found.push({ file: name, size: info.size });
        }
        return found;
      });
    },

    /**
     * The renderer staged for `project` or saved it in place, so it is on that repository: the others
     * are closed, and their folders deleted. A read proves nothing (it may not open) and deletes nothing.
     */
    onScreen(project: string): Promise<void> {
      const keep = new Set([projectHash(project)]);
      return serial(() => remove(keep));
    },

    /** At launch and at quit: everything but what a recovery copy needs. */
    sweep(): Promise<void> {
      return serial(() => remove(new Set()));
    },
  };
}

export type Staging = ReturnType<typeof createStaging>;

/** What the renderer sends to `lila:stageAttachment`, checked by type and grammar before anything. */
function requireStageRequest(value: unknown): { project: string; dir: unknown; id: string } {
  const { project, dir, id } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  if (typeof project !== 'string') throw new Error('E-ARGUMENTO: "project" debe ser texto.');
  if (dir !== null && typeof dir !== 'string') throw new Error('E-ARGUMENTO: "dir" debe ser una ruta de texto o null.');
  if (!isCatalogId(id)) throw new Error('E-ARGUMENTO: "id" no es un id de documento válido.');
  return { project, dir, id };
}

/**
 * A refusal as the renderer gets it: `E-ADJUNTO (<reason>[ <limit>])[ [<file name>]]: <text>`, which
 * `DesktopStore` turns back into an `AttachmentError`. The name, never the path, is URL encoded. A system failure keeps its code and loses its paths.
 */
function stagingError(error: unknown, strings: Strings, file?: string): Error {
  const S = strings.adjunto;
  if (!(error instanceof AttachmentError)) {
    const code = (error as { code?: unknown }).code;
    return new Error(`${typeof code === 'string' ? code : 'E-ADJUNTO'}: ${S.noPreparado}`);
  }
  const { reason, limit } = error.problem;
  const text =
    reason === 'too-large' ? S.demasiadoGrande(limit!)
    : reason === 'type-not-allowed' ? S.tipoNoPermitido
    : reason === 'no-extension' ? S.sinExtension
    : reason === 'empty' ? S.vacio
    : reason === 'name' ? S.nombre
    : S.ilegible;
  const named = file === undefined ? '' : ` [${encodeURIComponent(file.replace(/\p{Cs}/gu, ''))}]`;
  return new Error(`E-ADJUNTO (${reason}${limit === undefined ? '' : ` ${limit}`})${named}: ${text}`);
}

const LISTED = 10;
// The characters of § 2.3 a name of a received repository may hold: never shown (§ 16).
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const shown = (name: string): string => JSON.stringify(name.replace(UNSAFE, ''));
/** Up to ten names, quoted, and how many more there are. */
export function listNames(names: readonly string[], strings: Strings): string {
  const more = names.length - LISTED;
  return `${names.slice(0, LISTED).map(shown).join(', ')}${more > 0 ? ` ${strings.adjunto.yMas(more)}` : ''}`;
}

/**
 * The refusal of a save of `document` over an attachment, as the renderer gets it, or `null` when
 * `error` is another one: a staged file that is gone (§ 14.2), said with its name and the names of the
 * documents that use it, or a removed one that could not be kept.
 */
export function saveRefusal(error: unknown, document: ProjectDocument, strings: Strings): Error | null {
  if (error instanceof NotKeptError) {
    const code = (error.cause as { code?: unknown }).code;
    return new Error(`E-ADJUNTO (${typeof code === 'string' ? code : 'unreadable'}): ${strings.adjunto.noConservado}`);
  }
  // The `.lila` writer wraps it; the folder writer does not.
  const cause = error instanceof ProjectIOError ? error.cause : error;
  if (!(cause instanceof AttachmentError) || cause.problem.documents === undefined) return null;
  const { name, documents } = cause.problem;
  const names = new Map((document.catalog ?? []).map((object) => [`${object.type}/${object.id}`, object.name]));
  const users = listNames(documents.map((key) => names.get(key) ?? key), strings);
  return new Error(`E-ADJUNTO (${cause.problem.reason}): ${strings.adjunto.perdido(shown(name ?? cause.problem.entry ?? ''), users)}`);
}

/**
 * `lila:stageAttachment`, after the sender guard: the request is checked, `dir` authorized (unless
 * `null`), then `choose` asks for the file. `null` is a cancelled dialog.
 */
export async function handleStage(
  value: unknown,
  deps: {
    readonly staging: Staging;
    readonly authorize: (dir: unknown) => Promise<string>;
    readonly choose: () => Promise<string | null>;
    readonly strings: () => Strings;
  },
): Promise<AttachmentRef | null> {
  const request = requireStageRequest(value);
  const dir = request.dir === null ? null : await deps.authorize(request.dir);
  void deps.staging.onScreen(request.project);
  const source = await deps.choose();
  if (source === null) return null;
  try {
    return await deps.staging.stage({ project: request.project, dir, id: request.id, source });
  } catch (error) {
    throw stagingError(error, deps.strings(), path.basename(source));
  }
}
