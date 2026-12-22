/**
 * The write lock of a project (`.lila` or folder), shared by every writer. Node only.
 */
import { link, open, readFile, rename, stat, unlink, utimes } from 'node:fs/promises';
import { basename } from 'node:path';

import { ProjectIOError } from './projectIO.js';

/** Whether the caller of `withLilaLock` still holds its lock. */
export type LockHeld = () => Promise<boolean>;

/** How long to wait for another writer's lock, and when a lock is old enough to be a crash's. */
const LOCK_WAIT_MS = 3_000;
const LOCK_RETRY_MS = 20;
export const LOCK_STALE_MS = 10_000;

export function errorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

/** How often a holder touches its lock, so a long write never looks like a crash's leftover. */
const LOCK_REFRESH_MS = 2_000;

/** The token a lock file holds, or `null` when there is no lock to read. */
async function lockToken(lock: string): Promise<string | null> {
  try {
    return await readFile(lock, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Runs `work` holding `${file}.lock`, a sibling file created with `wx` (exclusive create) that
 * holds a random token, so two writers of the same `.lila` — the desktop, the CLI, two MCP
 * servers — never interleave their check-then-write, whatever process they run in.
 *
 * - Another writer's lock: wait up to `LOCK_WAIT_MS`, then refuse with `E-ARCHIVO-OCUPADO`
 *   (somebody else is saving the file right now; nothing was written).
 * - A lock untouched for `LOCK_STALE_MS` is a crash's leftover and is removed. The holder touches
 *   its lock every `LOCK_REFRESH_MS`, so a slow write is never mistaken for one.
 * - A writer only ever removes a lock whose token it has just read (its own, or the stale one it
 *   checked), never one somebody else took in between.
 * - `work` gets `held`: whether the lock is still its own. A process suspended for longer than
 *   `LOCK_STALE_MS` loses it, and must ask before touching anything else (#1031).
 * - Always released in a `finally`. It lives next to the archive, never inside it.
 */
export async function withLilaLock<T>(file: string, work: (held: LockHeld) => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const token = crypto.randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = await open(lock, 'wx');
      try {
        await handle.writeFile(token, 'utf8');
      } finally {
        await handle.close();
      }
      break;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
    }
    try {
      const seen = await lockToken(lock);
      if (seen !== null && Date.now() - (await stat(lock)).mtimeMs > LOCK_STALE_MS) {
        // Renamed away before deleting, and checked after: of two writers that both found it
        // stale only one wins the rename, and a lock somebody took in between is put back.
        const stale = `${lock}.stale-${token}`;
        await rename(lock, stale);
        if ((await lockToken(stale)) !== seen) await link(stale, lock).catch(() => {});
        await unlink(stale).catch(() => {});
        continue;
      }
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue; // released meanwhile: try again at once
      throw error;
    }
    if (Date.now() >= deadline) {
      throw new ProjectIOError(
        'E-ARCHIVO-OCUPADO',
        `Otro programa está guardando este archivo ahora mismo; no se guardó nada: ${basename(file)}.`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
  const refresh = setInterval(() => {
    const now = new Date();
    void utimes(lock, now, now).catch(() => {});
  }, LOCK_REFRESH_MS);
  refresh.unref();
  const held = async (): Promise<boolean> => {
    let seen = await lockToken(lock).catch(() => null);
    if (seen === null) {
      // Missing: gone, or for an instant in the hands of a writer that took it for a stale one and
      // is putting it back. Only a second look tells a lost lock from that.
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      seen = await lockToken(lock).catch(() => null);
    }
    return seen === token;
  };
  try {
    return await work(held);
  } finally {
    clearInterval(refresh);
    if ((await lockToken(lock).catch(() => null)) === token) await unlink(lock).catch(() => {});
  }
}
