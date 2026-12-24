/**
 * The staging folder of the desktop (RM-04 § 5.2, § 6.1; #938): an attachment added and not saved
 * yet is copied by the main process into `<root>/<sha256 of project id>/<entry name>`, recorded in
 * the `index.json` of that folder. The bytes never cross IPC and the renderer never names a path.
 *
 * Kept apart from `main.ts`, like `keptEntries.ts`, so that the handler's path can be tested with
 * real files and no Electron.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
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
  type AttachmentRef,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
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

const CHUNK = 1024 * 1024;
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

/** Temporary file and `rename`, so a crash leaves the previous file or none. */
async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmp, text, { flag: 'wx' });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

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
      if (typeof sha256 !== 'string' || sha256 !== entry.slice('attachments/'.length, 'attachments/'.length + 64)) continue;
      records.set(JSON.stringify([id, sha256]), { id, sha256, file: entry, name });
    }
  } catch {
    // Nothing to keep.
  }
  return records;
}

export function createStaging(root: string, options: StagingOptions) {
  /** `limits.attachmentBytes` of each container, as last read or written, by its path. */
  const limits = new Map<string, number>();
  let queue: Promise<unknown> = Promise.resolve();

  /** One at a time: two stages never lose an index record, and a sweep never meets a copy half done. */
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  /** Deletes every staging folder but the protected one and those in `keep`. Never throws. */
  async function remove(keep: ReadonlySet<string>): Promise<void> {
    try {
      // A linked root is left alone: nothing outside `root` is ever deleted.
      if (!(await lstat(root)).isDirectory()) return;
      const kept = [await options.protectedProject()].flat();
      for (const name of await readdir(root)) {
        if (!PROJECT_FOLDER.test(name) || kept.includes(name) || keep.has(name)) continue;
        // `rm` removes a link itself, at any depth, and does not follow it.
        await rm(path.join(root, name), { recursive: true, force: true }).catch(() => {});
      }
    } catch {
      // No staging folder, or it cannot be listed: the next launch tries again.
    }
  }

  /** `added`: there was no staged entry of that name. */
  async function copy(project: string, source: string, limit: number): Promise<{ record: Omit<StagingRecord, 'id'>; size: number; added: boolean }> {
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
        const hash = createHash('sha256');
        let size = 0;
        const out = await open(tmp, 'wx');
        try {
          const buffer = Buffer.alloc(CHUNK);
          for (;;) {
            const { bytesRead } = await handle.read(buffer, 0, CHUNK, null).catch(unreadable);
            if (bytesRead === 0) break;
            options.onRead?.(bytesRead);
            size += bytesRead;
            // The limit holds on the bytes really read, whatever `fstat` said.
            if (size > limit) throw new AttachmentError({ reason: 'too-large', limit });
            const chunk = buffer.subarray(0, bytesRead);
            hash.update(chunk);
            await out.writeFile(chunk);
          }
        } finally {
          await out.close();
        }
        checkNewAttachment(document, [], { name, size });
        const sha256 = hash.digest('hex');
        const file = attachmentPath(sha256, name);
        // Over a staged copy of that name too (§ 6.1 step 4); a link there is replaced, not followed.
        const added = (await lstat(path.join(folder, file)).catch(() => null)) === null;
        await rename(tmp, path.join(folder, file));
        return { record: { sha256, file, name }, size, added };
      } catch (error) {
        if (tmp !== null) await rm(tmp, { force: true });
        // Only the empty ones go.
        await rmdir(entries).catch(() => {});
        await rmdir(folder).catch(() => {});
        throw error;
      }
    } finally {
      await handle.close();
    }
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
        const { record, size, added } = await copy(project, source, limit);
        const { file, name, sha256 } = record;
        const folder = path.join(root, projectHash(project));
        try {
          const records = await readStagingIndex(folder);
          records.set(JSON.stringify([id, sha256]), { id, ...record });
          await writeAtomic(path.join(folder, 'index.json'), `${JSON.stringify([...records.values()])}\n`);
        } catch (error) {
          // No record, no entry; one that was already staged may be another record's and stays.
          if (added) {
            await rm(path.join(folder, file), { force: true });
            await rmdir(path.join(folder, 'attachments')).catch(() => {});
            await rmdir(folder).catch(() => {});
          }
          throw error;
        }
        return { file, name, mediaType: ATTACHMENT_TYPES.get(attachmentExtension(name)!)!, size, sha256 };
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
 * A refusal as the renderer gets it: `E-ADJUNTO (<reason>[ <limit>]): <text>`, which `DesktopStore`
 * turns back into an `AttachmentError`. A system failure keeps its code and loses its paths.
 */
function stagingError(error: unknown, strings: Strings): Error {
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
  return new Error(`E-ADJUNTO (${reason}${limit === undefined ? '' : ` ${limit}`}): ${text}`);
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
    throw stagingError(error, deps.strings());
  }
}
