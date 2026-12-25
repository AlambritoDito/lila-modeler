/**
 * Desktop autosave (#459): a copy of the open project, written to `userData/recovery.lila` a few
 * seconds after each change and offered back on the next launch.
 *
 * One file and no flag anywhere else: the copy EXISTING is the signal that the last session did
 * not end cleanly. `main.ts` deletes it whenever the document stops being dirty (a save, a
 * discard in the close dialog, «Discard» in the offer), so after a clean exit there is nothing to
 * offer. Its name lives inside the `.lila` itself and its date is the file's `mtime`.
 *
 * The disk half and the dialog options live here, pure like `closeGuard.ts`, so they can be
 * tested without Electron; the IPC, the queue and the launch-time protection live in `main.ts`.
 */
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MessageBoxOptions } from 'electron';
import { attachmentOf, decodeLila, decodeLilaArchive, unsupportedLilaVersion, type AttachmentEntry } from '@lila-modeler/engine/project';
import type { DiskState } from '@lila-modeler/engine/project-fs';
import type { Strings } from './strings/index.js';

/** What the user answered to the launch offer. */
export type RecoveryChoice = 'restore' | 'discard';

/**
 * Writes `bytes` to `file` atomically: a temporary file in the same folder, then `rename`, so a
 * crash mid-write leaves the previous copy (or none), never half a zip. The temporary file is
 * removed if anything fails.
 */
export async function writeRecoveryFile(file: string, bytes: Uint8Array): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * `recovery-source.json` (RM-04 § 11): where the project in `recovery.lila` came from, so a restore
 * finds its kept entries again. `project` is the sha256 of the project id, never the id; `source`
 * the absolute path of the `.lila` or folder it was last read from or written to, or `null` for a
 * repository never saved.
 */
export interface RecoverySource {
  readonly version: 1;
  readonly project: string;
  readonly source: string | null;
  /** What the session knew about the files of `source` when the copy was taken (`diskState`, #1002). */
  readonly files?: DiskState;
  /** The measurement files of `source` that the session could not read, so the copy lacks them (#1191). */
  readonly unreadable?: readonly string[];
}

/** `recovery-source.json`, beside the copy `file`. */
export function recoverySourcePath(file: string): string {
  return path.join(path.dirname(file), 'recovery-source.json');
}

/**
 * Writes the copy and its `recovery-source.json` in one step, each atomically: the record first,
 * then the copy. `record` `null` (the copy's project could not be read) removes a record left by an
 * earlier copy, so it never describes another one.
 */
export async function writeRecoveryCopy(file: string, bytes: Uint8Array, record: RecoverySource | null): Promise<void> {
  if (record === null) await rm(recoverySourcePath(file), { force: true });
  else await writeRecoveryFile(recoverySourcePath(file), new TextEncoder().encode(`${JSON.stringify(record)}\n`));
  await writeRecoveryFile(file, bytes);
}

function isDiskState(value: unknown): value is DiskState {
  return Array.isArray(value) && value.every((entry) => Array.isArray(entry)
    && typeof entry[0] === 'string' && typeof entry[1] === 'number' && typeof entry[2] === 'number' && typeof entry[3] === 'boolean');
}

/**
 * The `recovery-source.json` beside the copy `file`, or `null` when there is none (a copy written
 * by an older build restores as before) or it is not a record of this shape.
 */
export async function readRecoverySource(file: string): Promise<RecoverySource | null> {
  try {
    const value: unknown = JSON.parse(await readFile(recoverySourcePath(file), 'utf8'));
    if (typeof value !== 'object' || value === null) return null;
    const { version, project, source } = value as Record<string, unknown>;
    if (version !== 1 || typeof project !== 'string' || !/^[0-9a-f]{64}$/.test(project)) return null;
    if (source !== null && (typeof source !== 'string' || !path.isAbsolute(source))) return null;
    const { files, unreadable } = value as Record<string, unknown>;
    const names = Array.isArray(unreadable) && unreadable.every((name) => typeof name === 'string') ? (unreadable as string[]) : [];
    return { version, project, source, ...(isDiskState(files) ? { files } : {}), ...(names.length > 0 ? { unreadable: names } : {}) };
  } catch {
    return null;
  }
}

/**
 * The copy and when it was written, or `null` if there is none. Called once, at launch, when no
 * write can be in flight: it also removes the temporary files a crash between `writeFile` and
 * `rename` left behind.
 */
export async function readRecoveryFile(file: string): Promise<{ bytes: Uint8Array; savedAt: Date } | null> {
  const dir = path.dirname(file);
  const huerfanos = (await readdir(dir).catch(() => [])).filter(
    (n) => n.startsWith(`${path.basename(file)}.tmp-`) || n.startsWith(`${path.basename(recoverySourcePath(file))}.tmp-`),
  );
  // One that cannot be removed does not stop the copy from being read.
  await Promise.all(huerfanos.map((n) => rm(path.join(dir, n), { force: true }).catch(() => {})));
  try {
    const [bytes, info] = await Promise.all([readFile(file), stat(file)]);
    return { bytes: new Uint8Array(bytes), savedAt: info.mtime };
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null;
    throw error;
  }
}

/** `null` when the copy opens; else the format version it declares that this build cannot read, or `'damaged'`. */
export function unreadableCopy(bytes: Uint8Array): number | 'damaged' | null {
  try {
    decodeLilaArchive(bytes);
    return null;
  } catch {
    return unsupportedLilaVersion(bytes) ?? 'damaged';
  }
}

/** A kept copy has a folder of its own, beside `recovery.lila`. */
const KEPT_PREFIX = 'recovery-kept-';

/**
 * Keeps a copy that could not be opened (#1271): moves it, with its record, into a new folder
 * beside it, and answers where it is now. Nothing here ever removes a kept copy. The folder is new,
 * so nothing is replaced; the copy moves with one `rename`, after its record is there, so a crash
 * leaves it whole under one name or the other. Throws with the copy left where it was.
 */
export async function keepRecoveryFile(file: string): Promise<string> {
  const dir = await mkdtemp(path.join(path.dirname(file), KEPT_PREFIX));
  const kept = path.join(dir, path.basename(file));
  try {
    await copyFile(recoverySourcePath(file), recoverySourcePath(kept)).catch((error: unknown) => {
      if ((error as { code?: unknown }).code !== 'ENOENT') throw error;
    });
    await rename(file, kept);
  } catch (error) {
    // Only what was made here: never the copy, should a `rename` that worked report an error.
    await rm(recoverySourcePath(kept), { force: true }).catch(() => {});
    await rmdir(dir).catch(() => {});
    throw error;
  }
  await rm(recoverySourcePath(file), { force: true }).catch(() => {});
  return kept;
}

/**
 * The projects the copy and the kept ones name, whose staged attachments are not swept. Only the
 * hash of a record is read, so one written by a newer version counts too. Throws when a record is
 * there and names none that can be read: with that doubt the sweep deletes nothing.
 */
export async function recoveryProjects(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  const copies = (await readdir(dir)).filter((n) => n.startsWith(KEPT_PREFIX)).map((n) => path.join(dir, n, path.basename(file)));
  const projects = await Promise.all([file, ...copies].map(async (copy) => {
    let text: string;
    try {
      text = await readFile(recoverySourcePath(copy), 'utf8');
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') return [];
      throw error;
    }
    const { project } = JSON.parse(text) as { project?: unknown };
    if (typeof project !== 'string' || !/^[0-9a-f]{64}$/.test(project)) throw new Error(`no project in the record of ${copy}`);
    return [project];
  }));
  return projects.flat();
}

/**
 * The names of the attached files the document of the copy `bytes` refers to and `present` does not
 * hold (RM-04 § 11): neither the source nor the staging folder has them. Never throws.
 */
export function missingAttachments(bytes: Uint8Array, present: Iterable<AttachmentEntry>): string[] {
  try {
    const held = new Set([...present].map(({ file }) => file));
    const refs = (decodeLila(bytes).catalog ?? []).flatMap((object) => attachmentOf(object) ?? []);
    return [...new Set(refs.filter(({ file }) => !held.has(file)).map(({ name }) => name))];
  } catch {
    return [];
  }
}

/** Deletes the copy and its `recovery-source.json`; a missing one is fine. */
export async function clearRecoveryFile(file: string): Promise<void> {
  await rm(file, { force: true });
  await rm(recoverySourcePath(file), { force: true });
}

/**
 * Options of the launch offer. `buttons[0]` is Restore and `buttons[1]` Discard in every
 * language: `recoveryChoice` reads the index, so reordering them would change the user's answer.
 * Esc answers Restore (`cancelId` 0): Discard deletes the work, so it takes an explicit click. A
 * restored project opens dirty and can still be discarded afterwards.
 */
export function recoveryDialogOptions(strings: Strings, when: string): MessageBoxOptions {
  const S = strings.recuperacion;
  return {
    type: 'question',
    buttons: [S.restaurar, S.descartar],
    defaultId: 0,
    cancelId: 0,
    message: S.mensaje,
    detail: S.detalle(when),
  };
}

/** Maps the index `dialog.showMessageBox` resolves to onto the answer. */
export function recoveryChoice(response: number): RecoveryChoice {
  return response === 0 ? 'restore' : 'discard';
}
