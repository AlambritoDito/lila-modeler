/**
 * The attachment model (RM-04, `docs/ATTACHMENTS.md` § 14.2, ADR-036): the entry grammar, what is
 * wrong with a `document`'s `attachment` field, the index of a container's `attachments/` entries,
 * the limits, the safe name of an exported copy and the operations: attach, detach, settle, prune.
 * Browser-safe and pure: names and sizes in, no bytes, except `sha256Hex`, `verifyAttachment` and
 * what `withAttachments` is handed.
 *
 * Everything here is somebody else's data: ids, names and extensions are only ever keys of a `Map`
 * (§ 3, #762), and nothing costs more than the size of the container (65,534 entries, 2 GiB).
 */
import { canonicalCatalogObject, catalogObjectPath, compareCatalogObjects, isEditableCatalogObject, isKnownCatalogType, type CatalogObject } from './catalog.js';
import { assertNotEvidence, CatalogError, changeOf, getCatalogObject, type CatalogOperationResult } from './catalog-ops.js';
import { isPlainObject } from './document.js';
import type { LilaPreserved } from './lila.js';
import type { ProjectDocument, ProjectProblem } from './types.js';
import { withCatalog } from './upgrade.js';
import { catalogKey } from './usage.js';

/** The allowlist (§ 2.4): extension → mediaType. A `Map`: `notes.constructor` must find nothing. */
export const ATTACHMENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['pdf', 'application/pdf'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['odt', 'application/vnd.oasis.opendocument.text'],
  ['ods', 'application/vnd.oasis.opendocument.spreadsheet'],
  ['odp', 'application/vnd.oasis.opendocument.presentation'],
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['csv', 'text/csv'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
]);

/** The extensions the app draws itself (§ 16): raster images only, never an SVG. */
export const PREVIEWABLE: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
/** The largest entry that is previewed (§ 5.2). */
export const PREVIEW_BYTES = 20_971_520;
export const DEFAULT_LIMITS = { attachmentBytes: 20_971_520, repositoryBytes: 209_715_200 } as const;
/** The ceiling of each `limits` member (§ 2.5): 1 GiB. */
export const MAX_LIMIT = 1_073_741_824;

/** A valid `attachment` field (§ 2.1). */
export interface AttachmentRef {
  readonly file: string;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly sha256: string;
}
export type AttachmentState = 'present' | 'missing' | 'damaged' | 'invalid';
export type AttachmentRefusal =
  | 'too-large'
  | 'repository-full'
  | 'type-not-allowed'
  | 'no-extension'
  | 'empty'
  | 'name'
  | 'not-a-document'
  | 'unreadable'
  | 'no-attachment'
  | 'invalid'
  | 'missing'
  | 'hash-mismatch'
  | 'not-openable'
  | 'not-marked';

/** Why an attachment operation was refused. `limit`: the bytes allowed, with the two size reasons. */
export interface AttachmentProblem {
  readonly reason: AttachmentRefusal;
  readonly limit?: number;
  /** A writer's `unreadable`: the entry, the file name the field gives it and what uses it (`<type>/<id>`). */
  readonly entry?: string;
  readonly name?: string;
  readonly documents?: readonly string[];
}

const ENGLISH: Readonly<Record<AttachmentRefusal, string>> = {
  'too-large': 'the file is too large',
  'repository-full': 'the attachments of the repository would be too large together',
  'type-not-allowed': 'files with this extension cannot be attached',
  'no-extension': 'the file name has no extension',
  empty: 'the file is empty',
  name: 'the file name is empty, too long, or holds characters it cannot have',
  'not-a-document': 'only a document can have an attached file',
  unreadable: 'the file could not be read',
  'no-attachment': 'the document has no attached file',
  invalid: 'the attachment of the document is not valid',
  missing: 'the attached file is not included in this copy',
  'hash-mismatch': 'the attached file is not the one the document describes',
  'not-openable': 'files with this extension are not opened from here',
  'not-marked': 'the file could not be marked as downloaded; save a copy instead',
};

/** A refused attachment operation (§ 2.6, code `LILA-ATTACHMENT`): front ends word `problem.reason`. */
export class AttachmentError extends Error {
  readonly code = 'LILA-ATTACHMENT';
  constructor(readonly problem: AttachmentProblem) {
    const { reason, limit, name, documents } = problem;
    const which = name === undefined ? '' : `: ${JSON.stringify(name)}`;
    const users = documents === undefined ? '' : ` (used by ${documents.join(', ')}); nothing was written. Add the file again or remove the attachment`;
    super(`${ENGLISH[reason]}${limit === undefined ? '' : ` (at most ${limit} bytes)`}${which}${users}.`);
    this.name = 'AttachmentError';
  }
}

const ATTACHMENT_ENTRY = /^attachments\/[0-9a-f]{64}(\.[a-z0-9]{1,10})?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const HASH_AT = 'attachments/'.length;
const hashOf = (entry: string): string => entry.slice(HASH_AT, HASH_AT + 64);

/** `true` for an entry name of § 2.2. */
export function isAttachmentEntry(entryName: string): boolean {
  return ATTACHMENT_ENTRY.test(entryName);
}

/** Operating-system litter and the writers' own leftovers: dropped without a report (RM-01 § 1.4). */
export function isLitter(name: string): boolean {
  const segments = name.split('/');
  const base = segments[segments.length - 1] ?? '';
  return (
    segments[0] === '__MACOSX' ||
    segments.includes('.DS_Store') ||
    base === 'Thumbs.db' ||
    base.includes('.tmp-') ||
    base.includes('.prev-') ||
    base.endsWith('.lock') ||
    base.includes('.lock.stale-')
  );
}

/** The extension of a file name (§ 2.2), lowercase, or `null` when it has none an entry can carry. */
export function attachmentExtension(name: string): string | null {
  const dot = name.lastIndexOf('.');
  // Sliced to 11: enough to see it is too long, whatever the length of the name.
  const extension = dot > 0 ? name.slice(dot + 1, dot + 12).toLowerCase() : '';
  return /^[a-z0-9]{1,10}$/.test(extension) ? extension : null;
}

/** The entry a file called `name` with that hash is stored as (§ 2.2). */
export function attachmentPath(sha256: string, name: string): string {
  const extension = attachmentExtension(name);
  return `attachments/${sha256}${extension === null ? '' : `.${extension}`}`;
}

const MEMBERS = ['file', 'name', 'mediaType', 'size', 'sha256'] as const;

/** Why `value` is not a valid `attachment` field (§ 2.6, V1), or `null` when it is one. */
export function attachmentProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'it is not an object.';
  for (const member of MEMBERS) if (!Object.hasOwn(value, member) || value[member] === undefined) return `"${member}" is missing.`;
  for (const member of MEMBERS) if (member !== 'size' && typeof value[member] !== 'string') return `"${member}" must be text.`;
  const { file, name, size, sha256 } = value as unknown as AttachmentRef;
  if (!Number.isSafeInteger(size) || size < 1 || size > 4_294_967_295) return '"size" must be an integer of at least 1.';
  if (!SHA256.test(sha256)) return '"sha256" must be 64 lowercase hexadecimal characters.';
  if (!isAttachmentEntry(file) || hashOf(file) !== sha256) return `"file" must be "${attachmentPath(sha256, name)}".`;
  return null;
}

/** The attachment of `object`; `null` when it has none, it is not valid, or it is not a document (V7). */
export function attachmentOf(object: CatalogObject): AttachmentRef | null {
  if (object.type !== 'document' || attachmentProblem(object['attachment']) !== null) return null;
  const { file, name, mediaType, size, sha256 } = object['attachment'] as AttachmentRef;
  return { file, name, mediaType, size, sha256 };
}

/** Below U+0020, U+007F–U+009F and the bidirectional controls (§ 2.3). */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const UNSAFE_ALL = new RegExp(UNSAFE.source, 'g');
/** A name Windows gives to a device, whatever follows its first dot (§ 2.3, step 5). */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

/** `text` without leading or trailing spaces and dots. A loop: `/[ .]+$/` is quadratic on a hostile name. */
function trimmed(text: string): string {
  const drop = (at: number): boolean => text[at] === ' ' || text[at] === '.';
  let from = 0;
  let to = text.length;
  while (from < to && drop(from)) from++;
  while (to > from && drop(to - 1)) to--;
  return text.slice(from, to);
}

/** The longest start of `text` with at most `units` UTF-16 units and `bytes` UTF-8 bytes, no pair split. */
function cut(text: string, units: number, bytes: number): string {
  let end = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    bytes -= code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (end + character.length > units || bytes < 0) break;
    end += character.length;
  }
  return text.slice(0, end);
}

/**
 * The most of a stored name `safeExportName` looks at, in UTF-16 units: far past what a result can
 * hold. A received name has no limit, and NFC takes minutes on a long run of combining marks.
 */
const NAME_UNITS = 4_096;

/** `name`, or the start of a longer one with its extension, which is at the end. */
function boundedName(name: string): string {
  if (name.length <= NAME_UNITS) return name;
  const end = name.slice(-64);
  const dot = end.lastIndexOf('.');
  return `${cut(name, NAME_UNITS, Infinity)}${dot < 0 ? '' : end.slice(dot)}`;
}

/**
 * The file name of an exported or opened copy of `entryName`, from the stored `name` (§ 2.3). Total:
 * never throws, never returns an empty or unsafe name, and the extension is always the entry's.
 */
export function safeExportName(name: string, entryName: string): string {
  const extension = attachmentExtension(entryName);
  const suffix = extension === null ? '' : `.${extension}`;
  const clean = boundedName(name).normalize('NFC').replace(UNSAFE_ALL, '').replace(/[<>:"/\\|?*]/g, '_');
  const dot = clean.lastIndexOf('.');
  let stem = trimmed(extension !== null && dot >= 0 && clean.slice(dot + 1).toLowerCase() === extension ? clean.slice(0, dot) : clean);
  if (extension === null) stem = stem.replaceAll('.', '_');
  const device = (text: string): string => (DEVICE.test(text) ? `_${text}` : text);
  // Checked again after the cut, which may leave a device name alone (`con`, 200 spaces, `x`).
  stem = device(trimmed(cut(device(stem), 150, 200 - suffix.length)));
  return `${stem === '' ? 'attachment' : stem}${suffix}`;
}

/** `true` for a valid member of the manifest's `limits` (§ 2.5). */
export function isLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_LIMIT;
}

/** The limits of `document`: its own where they are valid, the defaults otherwise (§ 2.5). */
export function limitsOf(document: Pick<ProjectDocument, 'limits'>): { attachmentBytes: number; repositoryBytes: number } {
  const { attachmentBytes, repositoryBytes } = isPlainObject(document.limits) ? document.limits : {};
  return {
    attachmentBytes: isLimit(attachmentBytes) ? attachmentBytes : DEFAULT_LIMITS.attachmentBytes,
    repositoryBytes: isLimit(repositoryBytes) ? repositoryBytes : DEFAULT_LIMITS.repositoryBytes,
  };
}

/** The SHA-256 of `bytes`, 64 lowercase hexadecimal characters. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Bytes checked against `ref` (V3, V4): `hash-mismatch` unless they are the ones it names. */
export async function verifyAttachment(ref: AttachmentRef, bytes: Uint8Array): Promise<void> {
  if (bytes.length !== ref.size || (await sha256Hex(bytes)) !== ref.sha256) throw new AttachmentError({ reason: 'hash-mismatch' });
}

/** What is there: names and sizes only, from the ZIP directory or a folder listing. The shape of `KeptEntry`. */
export interface AttachmentEntry {
  readonly file: string;
  readonly size: number;
}

/**
 * A `catalog/**\/*.json` file, of any type folder, that was not loaded, as text (§ 4.3). `null`: its
 * text is not available or not to be trusted (it could not be read, it is a symlink, it is too long
 * to be a string, its bytes are damaged); then `settleAttachments` and `pruneAttachments` remove nothing.
 */
export interface UnloadedCatalogFile {
  readonly file: string;
  readonly text: string | null;
}

const isHex = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 97 && code <= 102);

/** The character of a hash the escape `\u00XX` at `at` stands for, or 0 when it is not one. */
function escapedHex(text: string, at: number): number {
  if (!text.startsWith('u00', at + 1)) return 0;
  const high = text.charCodeAt(at + 4);
  const low = text.charCodeAt(at + 5) - 48;
  if (high === 51 && low >= 0 && low <= 9) return 48 + low;
  return high === 54 && low >= 1 && low <= 6 ? 96 + low : 0;
}

/**
 * A search for any of `hashes` in a text, in time linear in the text whatever it holds and however
 * many hashes there are: a file somebody else wrote may be megabytes of one hexadecimal run. A
 * rolling hash of the last 64 characters, in a random base so that collisions cannot be aimed at a
 * known one, looked up in an open-addressing table. A collision only costs a comparison.
 * With `escapes`, JSON escapes are read as the characters they stand for. The text may be hundreds
 * of megabytes: nothing is kept of it but those 64 characters.
 */
function hashSearch(hashes: readonly string[]): (text: string, escapes?: boolean) => string[] {
  const base = (crypto.getRandomValues(new Uint32Array(1))[0]! | 1) >>> 0;
  let leaving = 1;
  for (let i = 0; i < 64; i++) leaving = Math.imul(leaving, base);
  const bits = Math.ceil(Math.log2(hashes.length + 1)) + 2;
  const mask = 2 ** bits - 1;
  const table = new Int32Array(2 ** bits); // position in `hashes` + 1; 0: free
  const keys = hashes.map((hash) => {
    let key = 0;
    for (let i = 0; i < 64; i++) key = (Math.imul(key, base) + hash.charCodeAt(i)) | 0;
    return key;
  });
  keys.forEach((key, position) => {
    let slot = key >>> (32 - bits);
    while (table[slot] !== 0) slot = (slot + 1) & mask;
    table[slot] = position + 1;
  });
  const seen = new Int32Array(hashes.length); // the last text each hash was found in
  const last = new Uint8Array(64); // character `n` of the run being read is at `n % 64`
  const isLast = (hash: string, run: number): boolean => {
    for (let i = 0; i < 64; i++) if (hash.charCodeAt(i) !== last[(run + i) & 63]) return false;
    return true;
  };
  let search = 0;
  return (text, escapes = false) => {
    search++;
    const found: string[] = [];
    let run = 0; // the length of the hexadecimal run being read
    let key = 0;
    for (let at = 0; at < text.length; at++) {
      let code = text.charCodeAt(at);
      if (escapes && code === 92) {
        code = escapedHex(text, at);
        if (code !== 0) at += 5;
        else if (text.charCodeAt(at + 1) === 92) at++; // an escaped backslash starts no escape
      }
      if (!isHex(code)) {
        run = 0;
        key = 0;
        continue;
      }
      key = (Math.imul(key, base) + code) | 0;
      if (run >= 64) key = (key - Math.imul(leaving, last[run & 63]!)) | 0;
      last[run++ & 63] = code;
      if (run < 64) continue;
      for (let slot = key >>> (32 - bits); table[slot] !== 0; slot = (slot + 1) & mask) {
        const position = table[slot]! - 1;
        if (keys[position] !== key || seen[position] === search || !isLast(hashes[position]!, run)) continue;
        seen[position] = search;
        found.push(hashes[position]!);
      }
    }
    return found;
  };
}

/** What an `attachment` field, valid or not, names (§ 4.3): a hash, an entry name, both or none. */
function namedBy(attachment: unknown): { readonly sha256?: string; readonly file?: string } {
  if (!isPlainObject(attachment)) return {};
  const { sha256, file } = attachment;
  return { ...(typeof sha256 === 'string' ? { sha256 } : {}), ...(typeof file === 'string' ? { file } : {}) };
}

/**
 * `true` when parsing `text` as JSON costs no more than its length suggests. `JSON.parse` takes about
 * 55 bytes per open bracket, so an archive of 100 KB that inflates to nothing but `[` would cost
 * gigabytes. No catalog object is this long or this deep.
 */
function isCheapJson(text: string): boolean {
  if (text.length > 4_194_304) return false;
  let depth = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text[at];
    if (code === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === '\\') at++;
    } else if (code === '[' || code === '{') {
      if (++depth > 1_000) return false;
    } else if (code === ']' || code === '}') depth--;
  }
  return true;
}

/**
 * The hashes and the entry name an unloaded catalog file refers to (§ 4.3), read by `search` when it
 * is not JSON, or not `isCheapJson`: that finds at least as much, and in doubt an entry is kept.
 */
function namedByText(text: string, search: ReturnType<typeof hashSearch>): { readonly hashes: readonly string[]; readonly file?: string } {
  if (!isCheapJson(text)) return { hashes: search(text, true) };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { hashes: search(text) };
  }
  const { sha256, file } = namedBy(isPlainObject(parsed) ? parsed['attachment'] : undefined);
  return { hashes: sha256 === undefined ? [] : [sha256], ...(file === undefined ? {} : { file }) };
}

/** The entry names `text` refers to (§ 4.3): by its `attachment` field if it is JSON, by any hash in it if not. */
export function attachmentReferences(text: string, entries: Iterable<AttachmentEntry>): readonly string[] {
  const names = [...new Set(Array.from(entries, (entry) => entry.file).filter(isAttachmentEntry))].sort();
  const { hashes, file } = namedByText(text, hashSearch([...new Set(names.map(hashOf))]));
  const wanted = new Set(hashes);
  return names.filter((name) => name === file || wanted.has(hashOf(name)));
}

/**
 * The uses of each entry, a read-only `Map` in all but its class. Many entries may share a hash that
 * many documents name, and some also have uses of their own: a stored list per entry would be
 * quadratic, so the two are joined when an entry is asked for.
 */
class EntryUses implements ReadonlyMap<string, readonly string[]> {
  constructor(
    private readonly names: ReadonlySet<string>,
    private readonly byHash: ReadonlyMap<string, readonly string[]>,
    private readonly byFile: ReadonlyMap<string, readonly string[]>,
  ) {}
  get size(): number {
    return this.names.size;
  }
  has(name: string): boolean {
    return this.names.has(name);
  }
  get(name: string): readonly string[] | undefined {
    if (!this.names.has(name)) return undefined;
    const shared = this.byHash.get(hashOf(name)) ?? [];
    const own = this.byFile.get(name);
    return own === undefined ? shared : shared.concat(own);
  }
  keys(): MapIterator<string> {
    return this.names.values();
  }
  *values(): MapIterator<readonly string[]> {
    for (const name of this.names) yield this.get(name)!;
  }
  *entries(): MapIterator<[string, readonly string[]]> {
    for (const name of this.names) yield [name, this.get(name)!];
  }
  [Symbol.iterator](): MapIterator<[string, readonly string[]]> {
    return this.entries();
  }
  forEach(call: (uses: readonly string[], name: string, map: ReadonlyMap<string, readonly string[]>) => void, self?: unknown): void {
    for (const [name, uses] of this) call.call(self, uses, name, this);
  }
}

export interface AttachmentIndex {
  /** The documents that have an `attachment` field, by id (a `Map`: `constructor` is a valid id). */
  readonly documents: ReadonlyMap<string, { readonly ref: AttachmentRef | null; readonly state: AttachmentState }>;
  /**
   * Every entry of § 2.2 → what refers to it, object keys (`<type>/<id>`) and unloaded file names:
   * first by its hash, then by its name alone, each sorted. Not a `Map` instance: to clone it, copy it into one.
   */
  readonly uses: ReadonlyMap<string, readonly string[]>;
  /** V5: the entries nothing refers to, sorted. */
  readonly unreferenced: readonly string[];
  /** V6: the names under `attachments/` outside the grammar, sorted. */
  readonly foreign: readonly string[];
  /** What counts against `repositoryBytes` (§ 2.5). */
  readonly bytes: number;
  /** V1 by document, then V3, V5 and V6 by entry. */
  readonly problems: readonly ProjectProblem[];
}

/**
 * What `document` and its container say about attachments (§ 2.6, § 4.3), from names and sizes
 * alone: `entries` are the container's (those outside `attachments/` and litter are ignored),
 * `unloaded` the catalog files it could not load. Linear in all of them.
 */
export function attachmentIndex(
  document: Pick<ProjectDocument, 'catalog'>,
  entries: Iterable<AttachmentEntry>,
  unloaded: Iterable<UnloadedCatalogFile> = [],
): AttachmentIndex {
  const sizes = new Map<string, number>();
  const foreign: string[] = [];
  for (const { file, size } of entries) {
    if (isAttachmentEntry(file)) sizes.set(file, size);
    else if (file.startsWith('attachments/') && !isLitter(file)) foreign.push(file);
  }
  const names = [...sizes.keys()].sort();

  // Uses are kept by hash and by entry name apart: many entries may share a hash and many documents
  // name it, and a list per pair would be quadratic.
  const byHash = new Map<string, string[]>();
  const byFile = new Map<string, string[]>();
  const add = (uses: Map<string, string[]>, key: string, user: string): void => {
    const list = uses.get(key);
    if (list === undefined) uses.set(key, [user]);
    else list.push(user);
  };
  const refer = (user: string, hashes: readonly string[], file: string | undefined): void => {
    for (const hash of hashes) add(byHash, hash, user);
    if (file !== undefined && sizes.has(file) && !hashes.includes(hashOf(file))) add(byFile, file, user);
  };

  const documents = new Map<string, { ref: AttachmentRef | null; state: AttachmentState }>();
  const problems: ProjectProblem[] = [];
  const mismatched = new Map<string, ProjectProblem[]>();
  for (const object of [...(document.catalog ?? [])].sort(compareCatalogObjects)) {
    if (!Object.hasOwn(object, 'attachment') || object['attachment'] === undefined) continue;
    const { sha256, file } = namedBy(object['attachment']);
    refer(`${object.type}/${object.id}`, sha256 === undefined ? [] : [sha256], file);
    if (object.type !== 'document') continue; // V7
    const ref = attachmentOf(object);
    if (ref === null) {
      documents.set(object.id, { ref, state: 'invalid' });
      problems.push({
        file: catalogObjectPath(object),
        message: `"attachment" is not valid: ${attachmentProblem(object['attachment'])} The document is loaded without a usable attachment; the field is kept as is.`,
      });
      continue;
    }
    const size = sizes.get(ref.file);
    documents.set(object.id, { ref, state: size === undefined ? 'missing' : size === ref.size ? 'present' : 'damaged' });
    if (size !== undefined && size !== ref.size) {
      const line = { file: ref.file, message: `holds ${size} bytes, not the ${ref.size} that document ${object.id} declares; kept as is, not opened.` };
      const lines = mismatched.get(ref.file);
      if (lines === undefined) mismatched.set(ref.file, [line]);
      else lines.push(line);
    }
  }
  if (names.length > 0) {
    const search = hashSearch([...new Set(names.map(hashOf))]);
    for (const { file: user, text } of unloaded) {
      const { hashes, file } = namedByText(text ?? '', search);
      refer(user, hashes, file);
    }
  }

  const unreferenced = names.filter((name) => !byHash.has(hashOf(name)) && !byFile.has(name));
  const unused = new Set(unreferenced);
  const outside = new Set(foreign);
  for (const name of [...names, ...outside].sort()) {
    for (const line of mismatched.get(name) ?? []) problems.push(line);
    if (unused.has(name)) problems.push({ file: name, message: 'no document refers to this attachment; kept as is.' });
    if (outside.has(name)) problems.push({ file: name, message: 'not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.' });
  }

  let bytes = 0;
  for (const size of sizes.values()) bytes += size;
  for (const uses of [byHash, byFile]) for (const list of uses.values()) list.sort();
  return {
    documents,
    uses: new EntryUses(new Set(names), byHash, byFile),
    unreferenced,
    foreign: [...outside].sort(),
    bytes,
    problems,
  };
}

const utf8 = new TextEncoder();

/** The base name of a file being added as it is stored, in NFC (§ 2.3); refused (`name`) when it breaks the rule. */
export function attachmentName(name: string): string {
  // NFC makes four units one at most, so a longer name is over 255 bytes in any form; and it takes
  // minutes on a long run of combining marks.
  const stored = name.length > 1_024 ? '' : name.normalize('NFC');
  if (stored === '' || utf8.encode(stored).length > 255 || /[/\\]/.test(stored) || UNSAFE.test(stored)) {
    throw new AttachmentError({ reason: 'name' });
  }
  return stored;
}

/**
 * Refuses a file that cannot be added, in the order of § 6.1, step 2: name, extension, empty, too
 * large. `repository-full` needs the hash (a file already there adds nothing), so `attachFile`
 * decides it; `_entries` is in the signature of § 14.2 and not needed by these four checks.
 */
export function checkNewAttachment(
  document: Pick<ProjectDocument, 'limits'>,
  _entries: Iterable<AttachmentEntry>,
  file: { readonly name: string; readonly size: number },
): void {
  const extension = attachmentExtension(attachmentName(file.name));
  if (extension === null) throw new AttachmentError({ reason: 'no-extension' });
  if (!ATTACHMENT_TYPES.has(extension)) throw new AttachmentError({ reason: 'type-not-allowed' });
  if (!(file.size >= 1)) throw new AttachmentError({ reason: 'empty' });
  const { attachmentBytes } = limitsOf(document);
  if (file.size > attachmentBytes) throw new AttachmentError({ reason: 'too-large', limit: attachmentBytes });
}

/**
 * The document `id` an operation changes, read at `baseRevision`; refused in the order of § 4.2: no
 * object, a type this build does not know, not a document, read-only, stale revision.
 */
function targetDocument(document: ProjectDocument, id: string, baseRevision: number): CatalogObject {
  // The document, should an object of another type share its id (RM-01 § 2.3).
  const current = document.catalog?.find((o) => o.type === 'document' && o.id === id) ?? getCatalogObject(document, { id });
  const { type, revision } = current;
  if (isKnownCatalogType(type) && type !== 'document') throw new AttachmentError({ reason: 'not-a-document' });
  if (!isEditableCatalogObject(current)) throw new CatalogError({ reason: 'read-only', type, id });
  if (revision !== baseRevision) throw new CatalogError({ reason: 'revision', id, expected: baseRevision, actual: revision });
  return current;
}

/** `current` with the field replaced by `attachment` (removed without one), one revision up. */
function withField(document: ProjectDocument, current: CatalogObject, attachment?: AttachmentRef): CatalogOperationResult {
  const next: Record<string, unknown> = { ...current, revision: current.revision + 1 };
  if (attachment === undefined) delete next['attachment'];
  else next['attachment'] = attachment;
  const object = canonicalCatalogObject(next as CatalogObject);
  const after = withCatalog(document, (document.catalog ?? []).map((o) => (o === current ? object : o)));
  return { document: after, object, changed: true, change: changeOf(document, after, { updated: [catalogKey(object)] }) };
}

/**
 * Attaches the file `name` of `size` bytes and hash `sha256` to the document `id` (§ 6.1), replacing
 * the whole field of one that has a file. Pure: the caller stages the bytes it read, and `entries`
 * are those in the container or staged. `entry.isNew` says that none has that name; when `false`
 * there may still be something to write, over a damaged entry (§ 6.1, step 4). The revision goes up
 * even when the same file is attached again, so that the save which repairs it is not skipped.
 * Other bytes over the file of a document that is evidence need `dropEvidence` (`assertNotEvidence`).
 */
export function attachFile(
  document: ProjectDocument,
  entries: Iterable<AttachmentEntry>,
  request: {
    readonly id: string;
    readonly baseRevision: number;
    readonly name: string;
    readonly size: number;
    readonly sha256: string;
    readonly dropEvidence?: boolean | undefined;
  },
): CatalogOperationResult & { readonly entry: { readonly file: string; readonly isNew: boolean } } {
  const current = targetDocument(document, request.id, request.baseRevision);
  const name = attachmentName(request.name);
  const { size, sha256 } = request;
  checkNewAttachment(document, entries, { name, size });
  const file = attachmentPath(sha256, name);
  const ref: AttachmentRef = { file, name, mediaType: ATTACHMENT_TYPES.get(attachmentExtension(name)!)!, size, sha256 };
  const invalid = attachmentProblem(ref);
  if (invalid !== null) throw new CatalogError({ reason: 'invalid', detail: `"attachment" is not valid: ${invalid}` });

  const sizes = new Map<string, number>();
  for (const entry of entries) if (isAttachmentEntry(entry.file)) sizes.set(entry.file, entry.size);
  const isNew = !sizes.has(file);
  if (isNew) {
    let total = size;
    for (const each of sizes.values()) total += each;
    const { repositoryBytes } = limitsOf(document);
    if (total > repositoryBytes) throw new AttachmentError({ reason: 'repository-full', limit: repositoryBytes });
  }
  // The same bytes again replace nothing (RM-10 § 5.3).
  const had = current['attachment'];
  if (had !== undefined && namedBy(had).sha256 !== sha256) assertNotEvidence(document, current, request.dropEvidence);
  return { ...withField(document, current, ref), entry: { file, isNew } };
}

/** Removes the field of the document `id`, whatever it holds (§ 6.2). The entry stays until a save. Evidence needs `dropEvidence`. */
export function detachFile(
  document: ProjectDocument,
  request: { readonly id: string; readonly baseRevision: number; readonly dropEvidence?: boolean | undefined },
): CatalogOperationResult {
  const current = targetDocument(document, request.id, request.baseRevision);
  if (!Object.hasOwn(current, 'attachment') || current['attachment'] === undefined) throw new AttachmentError({ reason: 'no-attachment' });
  assertNotEvidence(document, current, request.dropEvidence);
  return withField(document, current);
}

/** Whether an `attachment` field of one of `objects`, valid or not, names an entry (§ 4.3). */
function namedIn(objects: Iterable<CatalogObject>): (entry: string) => boolean {
  const hashes = new Set<string>();
  const files = new Set<string>();
  for (const object of objects) {
    if (!Object.hasOwn(object, 'attachment')) continue;
    const { sha256, file } = namedBy(object['attachment']);
    if (sha256 !== undefined) hashes.add(sha256);
    if (file !== undefined) files.add(file);
  }
  return (entry) => files.has(entry) || hashes.has(hashOf(entry));
}

/** `true` for an entry that an `attachment` field of one of `objects`, valid or not, names (§ 4.3). */
export function referredEntries(objects: Iterable<CatalogObject>): (entry: string) => boolean {
  return namedIn(objects);
}

/**
 * The bytes of an unloaded `catalog/**\/*.json` as `settleAttachments` and `pruneAttachments` take
 * them: without a byte order mark, `null` when they are too long to be a string. A macOS AppleDouble
 * file (`._x.json`, on a disk without extended attributes) is binary: its NULs would stop every
 * removal for ever, so they are taken out, and a hash written in it still counts.
 */
export function catalogTextOf(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder().decode(bytes);
    const appleDouble = bytes[0] === 0 && bytes[1] === 5 && bytes[2] === 22 && bytes[3] === 7;
    return appleDouble ? text.replaceAll('\0', '') : text;
  } catch {
    return null;
  }
}

/**
 * The V5 entries, or none when one unloaded file leaves a doubt (§ 4.3): no text, or text with NUL
 * characters, as UTF-16 read as UTF-8 has between the digits of a hash, where no search finds it.
 */
function removable(document: ProjectDocument, entries: Iterable<AttachmentEntry>, unloaded: Iterable<UnloadedCatalogFile>): readonly string[] {
  let doubt = false;
  function* watched(): Generator<UnloadedCatalogFile> {
    for (const source of unloaded) {
      const { file, text } = source; // read once: a caller may load it on demand
      if (typeof text !== 'string' || text.includes('\0')) doubt = true;
      yield { file, text };
    }
  }
  const { unreferenced } = attachmentIndex(document, entries, watched());
  return doubt ? [] : unreferenced;
}

/**
 * What a save in place does with the entries (§ 4.3, conditions 1 and 2). `remove`: those a document
 * object of `baseline` referred to and nothing refers to in `document` or `unloaded`; none without a
 * baseline. `keep`: every other name under `attachments/` of `entries`. `notIncluded`: the entries a
 * valid field names that `entries` does not hold. Each sorted.
 *
 * `unloaded` is every `catalog/**\/*.json` that was not loaded; for a folder, as listed inside the
 * commit (condition 3, the caller's), with `text: null` for one whose text it cannot vouch for.
 * Leaving a file out of the list says that it refers to nothing.
 */
export function settleAttachments(
  baseline: ProjectDocument | null,
  document: ProjectDocument,
  entries: Iterable<AttachmentEntry>,
  unloaded: Iterable<UnloadedCatalogFile>,
): { readonly keep: readonly string[]; readonly remove: readonly string[]; readonly notIncluded: readonly string[] } {
  const listed = Array.from(entries);
  const before = namedIn((baseline?.catalog ?? []).filter((o) => o.type === 'document'));
  const remove = baseline === null ? [] : removable(document, listed, unloaded).filter(before);

  const removed = new Set(remove);
  const present = new Set<string>();
  const keep = new Set<string>();
  for (const { file } of listed) {
    present.add(file);
    if (file.startsWith('attachments/') && (isAttachmentEntry(file) || !isLitter(file)) && !removed.has(file)) keep.add(file);
  }
  const notIncluded = new Set<string>();
  for (const object of document.catalog ?? []) {
    const ref = attachmentOf(object);
    if (ref !== null && !present.has(ref.file)) notIncluded.add(ref.file);
  }
  return { keep: Array.from(keep).sort(), remove, notIncluded: Array.from(notIncluded).sort() };
}

/** The explicit clean-up of § 4.3: the V5 entries, none in doubt (`settleAttachments` on `unloaded`). */
export function pruneAttachments(
  document: ProjectDocument,
  entries: Iterable<AttachmentEntry>,
  unloaded: Iterable<UnloadedCatalogFile>,
): { readonly remove: readonly string[] } {
  return { remove: removable(document, entries, unloaded) };
}

/** Throws when `preserved` was read without its attachments: writing it would lose them (RM-04 § 5.1). */
export function assertNotSkipped(preserved: LilaPreserved | null): void {
  if (preserved?.skipped !== undefined) {
    throw new TypeError("this repository was read without its attachments (attachments: 'skip'), so it cannot be written.");
  }
}

/**
 * For a caller that holds a `LilaPreserved`: `preserved` with the entries of `remove` taken out and
 * those of `staged` that `document` refers to put in, over an entry of the same name. Names outside
 * the grammar are ignored in both. It compares nothing: the caller leaves out of `staged` an entry
 * whose bytes do not match its name when `preserved` has that name (§ 14.2).
 */
export function withAttachments(
  document: ProjectDocument,
  preserved: LilaPreserved,
  change: { readonly staged?: ReadonlyMap<string, Uint8Array>; readonly remove?: readonly string[] },
): LilaPreserved {
  assertNotSkipped(preserved);
  // Without a prototype, as the decoder's: a kept entry may be called `__proto__`.
  const entries = Object.assign(Object.create(null), preserved.entries) as Record<string, Uint8Array>;
  for (const name of change.remove ?? []) if (isAttachmentEntry(name)) delete entries[name];
  const referred = namedIn(document.catalog ?? []);
  for (const [name, bytes] of change.staged ?? []) if (isAttachmentEntry(name) && referred(name)) entries[name] = bytes;
  return { ...preserved, entries };
}

/** The kept `catalog/**\/*.json` of an archive, as `attachmentIndex` and `settleAttachments` take them (§ 4.3). @internal */
export function unloadedCatalogOf({ entries }: LilaPreserved, damaged: readonly string[]): UnloadedCatalogFile[] {
  const untrusted = new Set(damaged);
  return Object.keys(entries)
    .filter((name) => name.startsWith('catalog/') && name.toLowerCase().endsWith('.json'))
    .map((name) => ({ file: name, text: untrusted.has(name) ? null : catalogTextOf(entries[name]!) }));
}

/** `attachmentIndex` of a decoded archive: the sizes and unloaded catalog files of what it keeps. */
export function attachmentIndexOf(document: ProjectDocument, preserved: LilaPreserved): AttachmentIndex {
  const { entries } = preserved;
  const listed = Object.keys(entries).map((file) => ({ file, size: entries[file]!.length }));
  return attachmentIndex(document, listed, unloadedCatalogOf(preserved, []));
}

/** The attachment entries `after` no longer refers to and `before` did (RM-04 § 4.3). */
export function filesOnlyOf(before: ProjectDocument, after: ProjectDocument, preserved: LilaPreserved): string[] {
  const unused = new Set(attachmentIndexOf(before, preserved).unreferenced);
  return attachmentIndexOf(after, preserved).unreferenced.filter((name) => !unused.has(name));
}
