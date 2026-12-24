/**
 * `readFile` and `readFileSync` of `node:fs`, except that text is decoded as the entries of a `.lila`
 * are: a byte order mark at the start of the file (one, and only there) is not part of the text
 * (#1070). Bytes are as on disk. Node only.
 *
 * And except that only a regular file is read (#1504): a FIFO blocks until somebody writes to it and
 * a device may never end, so anything else is `NotRegularFileError` and is not opened. A symlink is
 * followed. In `lila`, `readFileSync` also reads the pipes its user names (`allowPipes`).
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

/** The paths `lila` was given on its command line, resolved; `null` outside `lila`. */
let named: ReadonlySet<string> | null = null;

/** The process's own streams: named on purpose wherever they are written, as in `"extends": "/dev/stdin"`. */
const STREAM = /^(\/dev\/(stdin|fd\/\d+)|\/proc\/self\/fd\/\d+)$/;

/**
 * From now on `readFileSync` reads a pipe that the command line `args` name, or a stream of the
 * process. Returns the function that stops it. A path is taken from every form an argument holds it
 * in, so that no option has to be listed: `path`, `--option=path`, `name=path`, `--option=name=path`.
 */
export function allowPipes(args: readonly string[]): () => void {
  named = new Set(
    args.flatMap((arg) => {
      const forms = [arg];
      // Two cuts are the most an option needs; a path may hold `=` itself, and a text thousands.
      for (let at = arg.indexOf('='); at >= 0 && forms.length < 3; at = arg.indexOf('=', at + 1)) forms.push(arg.slice(at + 1));
      return forms.map((path) => resolve(path));
    }),
  );
  return () => {
    named = null;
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
  const at = named === null ? '' : resolve(path);
  const bytes = named !== null && (named.has(at) || STREAM.test(at)) ? bytesSync(path) : regularBytes(path);
  return encoding === undefined ? bytes : textOf(bytes);
}
