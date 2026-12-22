/**
 * The attachments fixture of #932 (RM-04): the version 3 repository of `kept-six.ts` with ten
 * `document` objects, one per attachment state, plus an entry nothing refers to, a name outside the
 * grammar and operating-system litter. All names and contents are invented (`docs/EXAMPLES_POLICY.md`).
 */
import { createHash } from 'node:crypto';

import { strToU8, zipSync } from 'fflate';

import { keptSixEntries } from './kept-six.js';

const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const PDF = strToU8('%PDF-1.4 qa synthetic\n');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpA9QAAAABJRU5ErkJggg==';
/** The contents, each an entry `attachments/<sha256>.<extension>`. */
const FILES = {
  pdf: [PDF, 'pdf'],
  txt: [strToU8('Check-out is at noon.\n'), 'txt'],
  png: [new Uint8Array(Buffer.from(PNG, 'base64')), 'png'],
  svg: [strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>\n'), 'svg'],
  exe: [strToU8('MZ synthetic\n'), 'exe'],
  short: [strToU8('%PDF-1.4 qa synthetic v2\n'), 'pdf'],
  orphan: [strToU8('orphan'), 'pdf'],
} as const;
type File = keyof typeof FILES;

/** The entry name of each content. */
export const ENTRY = Object.fromEntries(
  Object.entries(FILES).map(([key, [bytes, extension]]) => [key, `attachments/${sha256(bytes)}.${extension}`]),
) as Readonly<Record<File, string>>;
export const FOREIGN = 'attachments/notes.txt';

const field = (file: File, name: string, mediaType: string): Record<string, unknown> => {
  const [bytes] = FILES[file];
  return { file: ENTRY[file], name, mediaType, size: bytes.length, sha256: sha256(bytes) };
};
const ZEROS = '0'.repeat(64);

/** Document id → its `attachment` field. */
export const FIELDS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['document-x9d2k7m4q1wa', field('pdf', 'Check-in form.pdf', 'application/pdf')],
  ['constructor', field('pdf', 'Copy.pdf', 'application/pdf')],
  ['document-txt', field('txt', 'quiet-hours.txt', 'text/plain')],
  ['document-png', field('png', 'floor-plan.png', 'image/png')],
  ['document-svg', field('svg', 'logo.svg', 'image/svg+xml')],
  ['document-exe', field('exe', 'tool.exe', 'application/octet-stream')],
  ['document-short', { ...field('short', 'v2.pdf', 'application/pdf'), size: 26 }],
  ['document-miss', { file: `attachments/${ZEROS}.pdf`, name: 'x.pdf', mediaType: 'application/pdf', size: 1, sha256: ZEROS }],
  ['document-bad', 42],
  ['document-trav', { ...field('pdf', 'Check-in form.pdf', 'application/pdf'), file: '../../etc/passwd' }],
]);

/** The entries of the repository; `extra` adds or replaces some. */
export function attachmentsHotelEntries(extra: Readonly<Record<string, Uint8Array>> = {}): Record<string, Uint8Array> {
  const six = keptSixEntries();
  const entries: Record<string, Uint8Array> = {};
  for (const name of ['lila-project.json', 'processes/front-desk/model.bpmn']) entries[name] = six[name]!;
  for (const [id, attachment] of FIELDS) entries[`catalog/document/${id}.json`] = json({ type: 'document', id, name: id, revision: 1, attachment });
  for (const file of Object.keys(FILES) as File[]) entries[ENTRY[file]] = FILES[file][0];
  entries[FOREIGN] = strToU8('foreign');
  entries['attachments/.DS_Store'] = strToU8('litter');
  return { ...entries, ...extra };
}

/** The archive of `attachmentsHotelEntries(extra)`, the same bytes whenever it is built. */
export function attachmentsHotel(extra: Readonly<Record<string, Uint8Array>> = {}): Uint8Array {
  return zipSync(attachmentsHotelEntries(extra), { mtime: new Date(1980, 0, 2, 12) });
}
