/**
 * The write lock of a project (`.lila` or folder), shared by every writer. Node only.
 */
import { createHash } from 'node:crypto';
import { open, readdir, stat, unlink, utimes } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { LeftoverError, ProjectIOError } from './projectIO.js';
import { readFile } from './read-file.js';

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

/** `true` when `path` has not been touched for longer than a holder that is alive leaves it. */
async function isStale(path: string): Promise<boolean> {
  return Date.now() - (await stat(path)).mtimeMs > LOCK_STALE_MS;
}

/** What follows `.tmp-` in the temporary file of a `.lila` (`writeLilaFile`, `writeExportFile`). */
const TEMP_SUFFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The claim file of one removal of `lock` while it holds `token`, without its number (`removeLock`). */
function claimOf(lock: string, token: string): string {
  return `${lock}.stale-${createHash('sha1').update(token).digest('hex').slice(0, 16)}`;
}

/** A rejection of `dropTemporaries` as a `LeftoverError`; `ENOENT` (the folder is gone) stays as it is. */
function leftover(path: string, kind: 'folder' | 'file'): (error: unknown) => never {
  return (error) => {
    if (errorCode(error) === 'ENOENT') throw error;
    throw new LeftoverError(path, kind, String(errorCode(error)));
  };
}

/**
 * Removes the temporaries that holders of `lock`, a stale one that holds `stale`, left for its file
 * (#1340): a writer suspended between its last look at the lock and its `rename` then fails instead
 * of replacing what is saved next. Done before the lock is removed, so no writer can take it in
 * between; a failure leaves the lock to go stale and be taken over again. Also removes the claim
 * files that a takeover which crashed left for good. `false` when the lock changed meanwhile: the
 * caller then removes nothing.
 */
async function dropTemporaries(lock: string, stale: string): Promise<boolean> {
  // From here the old holder no longer finds its token, so it starts nothing new. Written through a
  // handle opened before the look: once another writer has taken over, a late write reaches only the
  // removed file, never that writer's lock. A lock of another user may refuse it, and keeps `stale`.
  let mine = stale;
  const handle = await open(lock, 'r+').catch(() => null);
  if (handle !== null) {
    try {
      if ((await lockToken(lock)) !== stale) return false;
      const next = crypto.randomUUID();
      await handle.writeFile(next);
      await handle.truncate(next.length);
      mine = next;
    } finally {
      await handle.close();
    }
  }
  const folder = dirname(lock);
  const entries = await readdir(folder, { withFileTypes: true }).catch(leftover(folder, 'folder'));
  // Listed while the lock was still this one's, everything here is of a holder before this one, so it
  // can be removed however long this takes. Listed any later, it could be a newer holder's.
  if ((await lockToken(lock)) !== mine) return false;
  const named = (prefix: string, rest: RegExp): string[] =>
    entries
      .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && rest.test(entry.name.slice(prefix.length)))
      .map((entry) => join(folder, entry.name));
  for (const path of named(`${basename(lock, '.lock')}.tmp-`, TEMP_SUFFIX)) {
    await unlink(path).catch((error: unknown) => {
      if (errorCode(error) !== 'ENOENT') leftover(path, 'file')(error);
    });
  }
  // Claims of tokens the lock no longer holds guard nothing: a crash left them.
  for (const path of named(`${basename(lock)}.stale-`, /^[0-9a-f]{16}-\d+$/)) {
    if (!path.includes(basename(claimOf(lock, mine)))) await unlink(path).catch(() => {});
  }
  return (await lockToken(lock)) === mine;
}

/**
 * Removes `lock` if it still holds `token` (and, to take it over, is still stale). Every removal of
 * a lock, by its owner or by a writer that takes it over, is made holding the claim file of that
 * token (exclusive create), so nothing can take the lock away between the look and the `unlink`, and
 * a writer that saw a crash's lock a moment ago never touches the one created since (#1172). A claim
 * left by a crash is not deleted before the lock is gone: the next writer takes the next number.
 * `false` while another writer holds the claim.
 */
async function removeLock(lock: string, token: string, onlyStale: boolean): Promise<boolean> {
  const claim = claimOf(lock, token);
  let n = 0;
  for (;;) {
    try {
      await (await open(`${claim}-${n}`, 'wx')).close();
      break;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
    }
    try {
      if (!(await isStale(`${claim}-${n}`))) return false;
      n += 1;
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error; // released meanwhile: try the same number again
    }
  }
  try {
    // A folder's lock (`lila-project.json.lock`) has its own way with temporaries (`dropLeftoverTemps`).
    const lila = basename(lock) !== 'lila-project.json.lock';
    if ((await lockToken(lock)) === token && (!onlyStale || ((await isStale(lock)) && (!lila || (await dropTemporaries(lock, token)))))) await unlink(lock);
  } finally {
    for (; n >= 0; n--) await unlink(`${claim}-${n}`).catch(() => {});
  }
  return true;
}

/**
 * Runs `work` holding `${file}.lock`, a sibling file created with `wx` (exclusive create) that
 * holds a random token, so two writers of the same `.lila` — the desktop, the CLI, two MCP
 * servers — never interleave their check-then-write, whatever process they run in.
 *
 * - Another writer's lock: wait up to `LOCK_WAIT_MS`, then refuse with `E-ARCHIVO-OCUPADO`
 *   (somebody else is saving the file right now; nothing was written).
 * - A lock untouched for `LOCK_STALE_MS` is a crash's leftover and is removed, after the temporary
 *   files of its file (`dropTemporaries`). The holder touches its lock every `LOCK_REFRESH_MS`, so a
 *   slow write is never mistaken for one.
 * - A writer only ever removes a lock whose token it has just read (its own, or the stale one it
 *   checked), never one somebody else took in between (`removeLock`).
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
      if (seen !== null && (await isStale(lock)) && (await removeLock(lock, seen, true))) continue;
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
    return (await lockToken(lock).catch(() => null)) === token;
  };
  try {
    return await work(held);
  } finally {
    clearInterval(refresh);
    // A writer that holds the claim of this token is about to decide whether the lock is stale.
    const giveUp = Date.now() + LOCK_WAIT_MS;
    while ((await lockToken(lock).catch(() => null)) === token && Date.now() < giveUp) {
      // No claim file can be made (a full disk, say): the owner removes its own lock all the same.
      if (await removeLock(lock, token, false).catch(() => unlink(lock).then(() => true, () => true))) break;
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
}
