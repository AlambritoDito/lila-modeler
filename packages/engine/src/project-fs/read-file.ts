/**
 * `readFile` and `readFileSync` of `node:fs`, except that text is decoded as the entries of a `.lila`
 * are: a byte order mark at the start of the file (one, and only there) is not part of the text
 * (#1070). Bytes are as on disk. Node only.
 */
import { readFileSync as bytesSync } from 'node:fs';
import { readFile as bytesAsync } from 'node:fs/promises';

/** `bytes` as text, without a leading byte order mark. */
export const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export function readFile(path: string): Promise<Buffer>;
export function readFile(path: string, encoding: 'utf8'): Promise<string>;
export async function readFile(path: string, encoding?: 'utf8'): Promise<Buffer | string> {
  const bytes = await bytesAsync(path);
  return encoding === undefined ? bytes : textOf(bytes);
}

export function readFileSync(path: string): Buffer;
export function readFileSync(path: string, encoding: 'utf8'): string;
export function readFileSync(path: string, encoding?: 'utf8'): Buffer | string {
  const bytes = bytesSync(path);
  return encoding === undefined ? bytes : textOf(bytes);
}
