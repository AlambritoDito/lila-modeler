/**
 * Open, export and read the file of a document (RM-04 § 5.2, § 6.3, § 9.3, § 16; #939). The renderer
 * sends a document id and a hash, never a name or a path. Here the entry and its name are looked up,
 * its bytes checked, and the path of every file written is built from `safeExportName`, whose
 * extension is always the entry's: a stored `name` never decides what opens a file.
 *
 * Kept apart from `main.ts`, like `attachments.ts`, so that the handlers' path can be tested with
 * real files and no Electron: `openPath`, the save dialog and the mark are passed in.
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { appendFile, chmod, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ATTACHMENT_TYPES,
  AttachmentError,
  attachmentExtension,
  attachmentOf,
  catalogObjectPath,
  catalogTextOf,
  isCatalogId,
  PREVIEWABLE,
  PREVIEW_BYTES,
  readCatalogObject,
  safeExportName,
  sha256Hex,
  type AttachmentRef,
  type AttachmentRefusal,
} from '@lila-modeler/engine/project';
import { checkKeptEntry, openChecked } from '@lila-modeler/engine/project-fs';
import { readStagingIndex, type Staging } from './attachments.js';
import { projectHash, type Source, type SourceRegistry } from './keptEntries.js';
import type { Strings } from './strings/index.js';

const refuse = (reason: AttachmentRefusal, limit?: number): never => {
  throw new AttachmentError({ reason, ...(limit === undefined ? {} : { limit }) });
};

/** The export was pointed at the open repository, or at something that is not a file (§ 9.3). */
class DestinationError extends Error {}
/** What the operating system answered instead of opening the file. */
class NotOpenedError extends Error {}

// -- Quitting --------------------------------------------------------------------------------------

/**
 * How long a quit waits for the operations it aborted to remove their files, before it goes on without
 * them. It does not end a call the disk is holding: the process stays until that one is answered.
 */
export const STOP_MS = 2_000;

/** `task`, or the reason of `signal` as soon as it is aborted, without waiting for `task`. */
function unlessAborted<T>(signal: AbortSignal, task: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = (): void => reject(signal.reason as Error);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

// -- The downloaded-file mark (§ 16) ---------------------------------------------------------------

/** Marks the file at the absolute path `file` as downloaded; rejects when it could not. */
export type Mark = (file: string) => Promise<void>;

/**
 * The mark of `platform`. The path is an argument of its own and starts at the root, so no name is
 * read as an option or by a shell. Linux has no such mark: nothing is set and nothing fails.
 */
export function downloadMark(
  platform: NodeJS.Platform,
  run: (file: string, args: readonly string[], options: { readonly timeout: number }) => Promise<unknown> = promisify(execFile),
  write: (file: string, text: string) => Promise<void> = writeFile,
): Mark {
  if (platform === 'darwin') {
    return async (file) => {
      const now = Math.floor(Date.now() / 1000).toString(16);
      await run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${now};Lila Modeler;`, file], { timeout: 10_000 });
    };
  }
  if (platform === 'win32') return (file) => write(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');
  return async () => {};
}

// -- The temporary copies that were opened ---------------------------------------------------------

const OPENED = /^lila-open-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * The temporary folders of the copies handed to the operating system: one per session under `temp`,
 * with one inside per copy. `record` holds its path, a JSON text per line and session (a path may hold
 * a line break), written before the folder is made: a session that crashed is cleaned up by the next
 * one, and nothing that is not in `record` is ever deleted, whatever its name.
 */
export function createOpenedFolders(record: string, temp: string) {
  let session: string | null = null;
  let closed = false;
  // One at a time: a folder made while `record` is being rewritten would be lost from it.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
  const start = async (): Promise<string> => {
    const dir = path.join(await realpath(temp), `lila-open-${randomUUID()}`);
    // From a line of its own: a crash may have cut the last one.
    await appendFile(record, `\n${JSON.stringify(dir)}\n`);
    await mkdir(dir, { mode: 0o700 });
    return dir;
  };
  /** A real directory, there and not through a link, of this user. */
  const isOwn = async (dir: string): Promise<boolean> => {
    try {
      const info = await lstat(dir);
      return info.isDirectory() && (await realpath(dir)) === dir && (process.getuid === undefined || info.uid === process.getuid());
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return false;
      throw error;
    }
  };
  const recorded = (line: string): string | null => {
    try {
      const dir: unknown = JSON.parse(line);
      return typeof dir === 'string' && path.isAbsolute(dir) && OPENED.test(path.basename(dir)) ? dir : null;
    } catch {
      return null;
    }
  };
  const clean = async (): Promise<void> => {
    session = null;
    try {
      const left: string[] = [];
      for (const line of new Set((await readFile(record, 'utf8')).split('\n'))) {
        const dir = recorded(line);
        if (dir === null) continue;
        try {
          // `rm` removes a link inside, and does not follow it.
          if (await isOwn(dir)) await rm(dir, { recursive: true, force: true });
        } catch {
          left.push(line);
        }
      }
      if (left.length === 0) return await rm(record, { force: true });
      await writeFile(`${record}.tmp`, `${left.join('\n')}\n`);
      await rename(`${record}.tmp`, record);
    } catch {
      // No record: nothing was opened.
    }
  };
  return {
    /** A new empty folder that only this user can enter; none once closed. */
    fresh: (): Promise<string> => serial(async () => {
      if (closed) throw new Error('closed');
      // The system may have cleaned its temporary folder during a long session.
      if (session === null || !(await isOwn(session))) session = await start();
      return mkdtemp(path.join(session, 'file-'));
    }),

    /** At launch: deletes every recorded folder. One that could not be deleted stays recorded. Never throws. */
    clean: (): Promise<void> => serial(clean),

    /** At quit: the same, and no folder is made afterwards. */
    close(): Promise<void> {
      closed = true;
      return serial(clean);
    },
  };
}

// -- The hand-over -----------------------------------------------------------------------------------

/** How long `openPath` has to say that it failed. On Linux it may start the program and never answer. */
export const OPEN_ANSWER_MS = 5_000;

/** Opens the copy `file`: past the limit it counts as opened, and what comes later goes to `late`. */
async function handOver({ openPath, late }: Pick<AttachmentFilesDeps, 'openPath' | 'late'>, file: string, signal: AbortSignal): Promise<void> {
  const plain = (problem: string): string => problem.replaceAll(file, path.basename(file)).replaceAll(path.dirname(file), '');
  signal.throwIfAborted();
  const answer = openPath(file);
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), OPEN_ANSWER_MS); });
  try {
    const problem = await Promise.race([unlessAborted(signal, answer), limit]);
    if (problem === null) {
      void answer.catch((error: unknown) => String(error)).then((said) => { if (said !== '') late(plain(said)); });
    } else if (problem !== '') throw new NotOpenedError(plain(problem));
  } finally {
    clearTimeout(timer);
  }
}

// -- The bytes ---------------------------------------------------------------------------------------

type Bytes = Uint8Array | FileHandle;
type Measured = { readonly sha256: string; readonly size: number };

const CHUNK = 1024 * 1024;

/** Reads `from` whole, handing it to `sink` a chunk at a time. */
async function pump(from: Bytes, sink?: (chunk: Uint8Array) => Promise<void> | void): Promise<Measured> {
  if (from instanceof Uint8Array) {
    if (sink !== undefined) for (let at = 0; at < from.length; at += CHUNK) await sink(from.subarray(at, at + CHUNK));
    return { sha256: await sha256Hex(from), size: from.length };
  }
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(CHUNK);
  let size = 0;
  for (;;) {
    // At its own position: the same handle is read again.
    const { bytesRead } = await from.read(buffer, 0, CHUNK, size).catch(() => refuse('unreadable'));
    if (bytesRead === 0) return { sha256: hash.digest('hex'), size };
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    await sink?.(chunk);
    size += bytesRead;
  }
}

/**
 * `from` into the new file `file`, which must not exist, checked again as it is written. Aborted, it
 * rejects at once, not waiting for the disk: `file` is made by then or never, so the caller can remove it.
 */
async function writeNew(file: string, mode: number, from: Bytes, sha256: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const out = await open(file, 'wx', mode);
  const copy = async (): Promise<void> => {
    try {
      const written = await pump(from, (chunk) => {
        signal.throwIfAborted();
        return out.writeFile(chunk);
      });
      if (written.sha256 !== sha256) refuse('hash-mismatch');
      await out.sync();
    } finally {
      await out.close();
    }
  };
  await unlessAborted(signal, copy());
}

// -- The lookup (§ 5.2) ------------------------------------------------------------------------------

interface Target {
  readonly project: string;
  readonly dir: string | null;
  readonly id: string;
  readonly sha256: string;
}

export interface AttachmentFilesDeps {
  readonly sources: SourceRegistry;
  readonly staging: Staging;
  /** The folder `staging` was created on. */
  readonly stagingRoot: string;
  readonly authorize: (dir: unknown) => Promise<string>;
  readonly opened: Pick<ReturnType<typeof createOpenedFolders>, 'fresh'>;
  /** `shell.openPath`: resolves to why the file was not opened, or `''`. */
  readonly openPath: (file: string) => Promise<string>;
  /** Told what `openPath` answered after `OPEN_ANSWER_MS`, when it was not opened; no path in it. */
  readonly late: (problem: string) => void;
  /** The save dialog, given the proposed name; `null` when it is cancelled. */
  readonly choose: (name: string) => Promise<string | null>;
  readonly mark: Mark;
  readonly strings: () => Strings;
  /** Test seam: the check of a path before it is opened. */
  readonly check?: typeof checkKeptEntry;
}

/** The request of the three channels, checked by type and grammar before any file access; more fields are ignored. */
function requireTarget(value: unknown): Omit<Target, 'dir'> & { readonly dir: unknown } {
  const { project, dir, id, sha256 } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  if (typeof project !== 'string') throw new Error('E-ARGUMENTO: "project" debe ser texto.');
  if (dir !== null && typeof dir !== 'string') throw new Error('E-ARGUMENTO: "dir" debe ser una ruta de texto o null.');
  if (!isCatalogId(id)) throw new Error('E-ARGUMENTO: "id" no es un id de documento válido.');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('E-ARGUMENTO: "sha256" debe tener 64 caracteres hexadecimales en minúscula.');
  }
  return { project, dir, id, sha256 };
}

/** The refusal of a channel as the renderer gets it (`stagingError` in `attachments.ts`): no path in it. */
function fileError(error: unknown, strings: Strings): Error {
  const S = strings.adjunto;
  if (error instanceof DestinationError) return new Error(`E-DESTINO-INVALIDO: ${S.destino}`);
  if (error instanceof NotOpenedError) return new Error(`E-APERTURA: ${S.noAbierto(error.message)}`);
  if (!(error instanceof AttachmentError)) {
    const { code } = error as { code?: unknown };
    return new Error(`E-ADJUNTO: ${S.noEscrito(typeof code === 'string' ? code : '?')}`);
  }
  const { reason, limit } = error.problem;
  const text =
    reason === 'missing' ? S.falta
    : reason === 'hash-mismatch' ? S.distinto
    : reason === 'not-openable' ? S.noAbrible
    : reason === 'not-marked' ? S.noMarcado
    : reason === 'too-large' ? S.demasiadoGrande(limit!)
    : S.ilegible;
  return new Error(`E-ADJUNTO (${reason}${limit === undefined ? '' : ` ${limit}`}): ${text}`);
}

/**
 * Where an export to `chosen` is written (§ 9.3): refused when it is one of `repositories`, by
 * identity and not by spelling, is inside one that is a folder, or is there and is not a file. Any
 * other link there is replaced by the `rename`, never written through.
 */
async function destination(chosen: string, repositories: readonly string[]): Promise<string> {
  const same = (a: BigIntStats, b: BigIntStats): boolean => a.dev === b.dev && a.ino === b.ino;
  const inside = async (from: string, folder: BigIntStats): Promise<boolean> => {
    for (let at = from; ; at = path.dirname(at)) {
      if (same(await stat(at, { bigint: true }), folder)) return true;
      if (path.dirname(at) === at) return false;
    }
  };
  const spelled = (file: string): string => file.normalize('NFC').toLowerCase();

  const to = path.join(await realpath(path.dirname(chosen)), path.basename(chosen));
  const there = await stat(to, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    // Nothing there, or a link that leads nowhere.
    if (error.code === 'ENOENT' || error.code === 'ELOOP') return null;
    throw error;
  });
  if (there !== null && !there.isFile()) throw new DestinationError();
  for (const repository of repositories) {
    const info = await stat(repository, { bigint: true }).catch(() => null);
    const hit =
      // Deleted outside: only its path is left to compare, and the disk may ignore the letter case.
      info === null ? spelled(to) === spelled(repository)
      : info.isDirectory() ? (await inside(path.dirname(to), info)) || (there !== null && (await inside(path.dirname(await realpath(to)), info)))
      : there !== null && same(there, info);
    if (hit) throw new DestinationError();
  }
  return to;
}

/** `lila:openAttachment`, `lila:exportAttachment` and `lila:readAttachment`, after the sender guard. */
export function createAttachmentFiles(deps: AttachmentFilesDeps) {
  const { sources, staging, stagingRoot, opened, mark, check = checkKeptEntry } = deps;
  const quitting = new AbortController();
  const { signal } = quitting;
  const running = new Set<Promise<unknown>>();

  /**
   * The file `name` of the folder `dir`, opened without following a link at any step, or `null`. It is
   * checked again once open: a folder swapped for a link while the path was being checked gives the
   * identity of a file outside, which the second look does not find.
   */
  async function openInside(dir: string, name: string): Promise<FileHandle | null> {
    let handle: FileHandle | null = null;
    try {
      const entry = await check(dir, name);
      if (entry === null) return null;
      ({ handle } = await openChecked(entry));
      const again = await check(dir, name);
      // By the name the folder lists: a disk that ignores the letter case finds others too (§ 2.2).
      const listed = await readdir(path.dirname(entry.path));
      if (again?.dev === entry.dev && again.ino === entry.ino && (await realpath(dir)) === dir && listed.includes(path.basename(name))) return handle;
    } catch {
      // A link, or a file that changed or cannot be opened: not there (§ 5.2).
    }
    await handle?.close();
    return null;
  }

  /** The source a restored project came from: until its first save the renderer has no `dir` for it (§ 5.2, § 11). */
  const isRestored = async (source: Source): Promise<boolean> =>
    source.restored === true && deps.authorize(source.path).then(() => true, () => false);

  /**
   * The valid `attachment` of the document `id` in the open container; a folder is read again now. Not
   * from `baseline`, which leaves out what only a later read brought (`knownBaseline`).
   */
  async function savedRef(source: Source, id: string): Promise<AttachmentRef | null> {
    const name = catalogObjectPath({ type: 'document', id });
    let bytes: Uint8Array | null;
    if (source.kind === 'lila') bytes = Object.hasOwn(source.preserved.objects, name) ? source.preserved.objects[name]! : null;
    else {
      const handle = await openInside(source.path, name);
      bytes = handle === null ? null : await handle.readFile().catch(() => null).finally(() => handle.close());
    }
    const text = bytes === null ? null : catalogTextOf(bytes);
    const read = text === null ? null : readCatalogObject('document', id, text);
    return read !== null && 'object' in read ? attachmentOf(read.object) : null;
  }

  /**
   * Finds the entry of `target`, in the order of § 5.2, and gives `task` its bytes, checked. `limit`:
   * the most an entry of that name may hold, refused before its bytes are read.
   */
  async function using<T>(
    target: Target,
    task: (found: { readonly file: string; readonly name: string; readonly bytes: Bytes; readonly size: number }) => Promise<T>,
    limit: (extension: string) => number = () => Infinity,
  ): Promise<T> {
    const { project, dir, id, sha256 } = target;
    const handles: FileHandle[] = [];
    const held = (handle: FileHandle | null): FileHandle | null => {
      if (handle !== null) handles.push(handle);
      return handle;
    };
    try {
      // While no save changes the container or the staging folder. What is found is open afterwards.
      const { ref, staged, saved } = await staging.saving(project, async (session) => {
        const source = sources.get(project);
        const container = source !== undefined && (dir === null ? await isRestored(source) : source.path === dir) ? source : undefined;
        const field = container === undefined ? null : await savedRef(container, id);
        let ref: Pick<AttachmentRef, 'file' | 'name'> & { readonly size?: number } | undefined = field?.sha256 === sha256 ? field : undefined;
        if (ref === undefined) {
          const records = await readStagingIndex(path.join(stagingRoot, projectHash(project)));
          ref = [...records.values()].find((r) => r.id === id && r.sha256 === sha256);
        }
        if (ref === undefined) return refuse('missing');
        const { file } = ref;
        const entry = session.staged.get(file);
        return {
          ref,
          staged: entry === undefined ? null : held(await openChecked(entry).then(({ handle }) => handle, () => null)),
          saved:
            container === undefined ? null
            : container.kind === 'folder' ? held(await openInside(container.path, file))
            : Object.hasOwn(container.preserved.entries, file) ? container.preserved.entries[file]! : null,
        };
      });

      const most = limit(attachmentExtension(ref.file) ?? '');
      const fits = async (from: Bytes): Promise<boolean> => (from instanceof Uint8Array ? from.length : (await from.stat()).size) <= most;
      let bytes: Bytes | null = staged ?? saved;
      let found: Measured | null = null;
      if (staged !== null && saved !== null) {
        // The staged copy only when its bytes are right; the container's otherwise.
        if (await fits(staged)) found = await unlessAborted(signal, pump(staged)).catch(() => null);
        signal.throwIfAborted();
        if (found?.sha256 !== sha256) [bytes, found] = [saved, null];
      }
      if (bytes === null) return refuse('missing');
      if (!(await fits(bytes))) refuse('too-large', most);
      found ??= await unlessAborted(signal, pump(bytes));
      if (found.sha256 !== sha256 || (ref.size !== undefined && ref.size !== found.size)) refuse('hash-mismatch');
      return await task({ file: ref.file, name: ref.name, bytes, size: found.size });
    } finally {
      for (const handle of handles) await handle.close();
    }
  }

  /**
   * `dir` authorized, or `null`. Also `null` when it is the container of `project` and is no longer
   * where it was: then only what is staged can be found (§ 5.2).
   */
  const authorized = async (project: string, dir: unknown): Promise<string | null> => {
    if (dir === null) return null;
    try {
      return await deps.authorize(dir);
    } catch (error) {
      if (sources.get(project)?.path === dir) return null;
      throw error;
    }
  };

  /** A channel: the request is checked, `dir` authorized, and a refusal worded. */
  const channel = <T>(run: (target: Target) => Promise<T>) => async (value: unknown): Promise<T> => {
    const request = requireTarget(value);
    const target = { ...request, dir: await authorized(request.project, request.dir) };
    const task = run(target);
    running.add(task);
    try {
      return await task;
    } catch (error) {
      throw fileError(error, deps.strings());
    } finally {
      running.delete(task);
    }
  };

  return {
    /**
     * At quit: no operation starts any more, and those in progress are aborted and remove what they
     * wrote. An export whose `rename` was done is complete, and stays.
     */
    async stop(): Promise<void> {
      quitting.abort(Object.assign(new Error('quitting'), { code: 'ABORT_ERR' }));
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, STOP_MS); });
      await Promise.race([Promise.allSettled(running), limit]);
      clearTimeout(timer);
    },

    open: channel(async (target): Promise<void> => {
      let folder: string | null = null;
      try {
        const copy = await using(target, async ({ file, name, bytes }) => {
          if (!ATTACHMENT_TYPES.has(attachmentExtension(file) ?? '')) refuse('not-openable');
          folder = await opened.fresh();
          const at = path.join(folder, safeExportName(name, file));
          await writeNew(at, 0o600, bytes, target.sha256, signal);
          await mark(at).catch(() => refuse('not-marked'));
          // After the mark, which a read-only file does not take.
          await chmod(at, 0o400);
          return at;
        });
        // With the project's files closed: the system may take its time to answer.
        await handOver(deps, copy, signal);
      } catch (error) {
        if (folder !== null) await rm(folder, { recursive: true, force: true });
        throw error;
      }
    }),

    /** `null` when the dialog was cancelled. */
    export: channel(async (target): Promise<{ readonly path: string; readonly marked: boolean } | null> => {
      // Checked before asking where, and looked up again after: a save may have come between.
      const chosen = await unlessAborted(signal, deps.choose(await using(target, async ({ file, name }) => safeExportName(name, file))));
      if (chosen === null) return null;
      const repositories = [target.dir, sources.get(target.project)?.path].filter((dir) => typeof dir === 'string');
      return using(target, async ({ bytes }) => {
        const to = await destination(chosen, repositories);
        const tmp = path.join(path.dirname(to), `.lila-export-${randomUUID()}.tmp`);
        try {
          await writeNew(tmp, 0o666, bytes, target.sha256, signal);
          const marked = await mark(tmp).then(() => true, () => false);
          // Again: what is there may have changed while the copy was written.
          if ((await destination(chosen, repositories)) !== to) throw new DestinationError();
          signal.throwIfAborted();
          await rename(tmp, to);
          return { path: to, marked };
        } catch (error) {
          await rm(tmp, { force: true });
          throw error;
        }
      });
    }),

    /** The bytes of a raster image, in memory of their own. */
    read: channel((target) => using(target, async ({ file, bytes, size }) => {
      if (!PREVIEWABLE.has(attachmentExtension(file) ?? '')) refuse('not-openable');
      const copy = new Uint8Array(size);
      let at = 0;
      const { sha256 } = await pump(bytes, (chunk) => {
        if (at + chunk.length > size) refuse('hash-mismatch');
        copy.set(chunk, at);
        at += chunk.length;
      });
      if (sha256 !== target.sha256) refuse('hash-mismatch');
      return copy;
    }, (extension) => (PREVIEWABLE.has(extension) ? PREVIEW_BYTES : Infinity))),
  };
}
