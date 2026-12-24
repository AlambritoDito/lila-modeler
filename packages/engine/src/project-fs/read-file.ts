/**
 * `readFile` and `readFileSync` of `node:fs`, except that text is decoded as the entries of a `.lila`
 * are: a byte order mark at the start of the file (one, and only there) is not part of the text
 * (#1070). Bytes are as on disk. Node only.
 *
 * And except that only a regular file is read (#1504): a FIFO blocks until somebody writes to it and
 * a device may never end, so anything else is `NotRegularFileError` and is not opened. A symlink is
 * followed. `readFileSync` also reads the pipes named to `allowPipes`.
 */
import { closeSync, constants, fstatSync, openSync, readFileSync as bytesSync, statSync, type Stats } from 'node:fs';
import { readFile as bytesAsync } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { Locale } from '../messages/types.js';
import { localizedReason } from '../project/json-bounds.js';
import { NotRegularFileError } from './projectIO.js';

/** For a pipe put there since the `stat`: the open does not wait. Windows has neither. */
const READ = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/** `bytes` as text, without a leading byte order mark. */
export const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** The `stat` of `path`, or `null` when it fails: the open then says why. */
function statOf(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

/** `error`, its words in `locale` if it is a `NotRegularFileError`. */
export function saidIn(error: unknown, locale: Locale): unknown {
  if (error instanceof NotRegularFileError) error.message = localizedReason(error.message, locale);
  return error;
}

function assertRegular(info: Stats | null, path: string): void {
  if (info !== null && !info.isFile()) throw new NotRegularFileError(path);
}

export function readFile(path: string): Promise<Buffer>;
export function readFile(path: string, encoding: 'utf8'): Promise<string>;
export async function readFile(path: string, encoding?: 'utf8'): Promise<Buffer | string> {
  // Asked synchronously: a round trip to the thread pool per file shows in a large repository.
  assertRegular(statOf(path), path);
  // A pipe put there since reads as empty, or fails; it is not waited for.
  const bytes = await bytesAsync(path, { flag: READ });
  return encoding === undefined ? bytes : textOf(bytes);
}

/** The paths the user of this process named, resolved: `lila run <(…)` reads a pipe on purpose. */
let named: ReadonlySet<string> = new Set();

/** From now on `readFileSync` reads these paths whatever they are. Returns the function that stops it. */
export function allowPipes(paths: readonly string[]): () => void {
  named = new Set(paths.map((path) => resolve(path)));
  return () => {
    named = new Set();
  };
}

function regularBytes(path: string): Buffer {
  assertRegular(statOf(path), path);
  const file = openSync(path, READ);
  try {
    assertRegular(fstatSync(file), path);
    return bytesSync(file);
  } finally {
    closeSync(file);
  }
}

export function readFileSync(path: string): Buffer;
export function readFileSync(path: string, encoding: 'utf8'): string;
export function readFileSync(path: string, encoding?: 'utf8'): Buffer | string {
  const bytes = named.has(resolve(path)) ? bytesSync(path) : regularBytes(path);
  return encoding === undefined ? bytes : textOf(bytes);
}
