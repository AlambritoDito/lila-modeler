/**
 * The cards of the saved versions of a process (RM-09, ADR-042, `docs/VERSIONS.md` § 2):
 * `records/process-version/<id>.json`, what a version is and its state. This module is the card half —
 * what a card may hold, how one is read, its canonical text and when the bytes it was read from are
 * written back — shared by the archive (`lila.ts`) and the folder (`projectIO.ts`). A card is loaded
 * whole or not at all (§ 2.4), and a loaded one keeps every field this build does not know. The frozen
 * files of a version, `records/process-version/<id>/`, stay beside the document; this module also
 * answers which of them a save writes and which leave with a deleted card (§§ 2.5, 3.3), whether
 * they are still what the card says (§ 2.3) and the refusals of § 9.
 */
import { decodeBpmnBytes } from '../bpmn/decode.js';
import { coded, messages, type Catalog, type Locale } from '../messages/index.js';
import { sha256Hex } from './attachments.js';
import { isCatalogId, newCatalogId } from './catalog.js';
import { isDate } from './catalog-values.js';
import { parseProjectEntry } from './json-bounds.js';
import { folderNameKey } from './lila.js';
import { instantOf } from './runs.js';
import type { ProjectDocument } from './types.js';

export type VersionState = 'draft' | 'in-review' | 'released' | 'archived';

/** One frozen file of a version (§ 2.2): its size and digest are those of the normalized text. */
export interface VersionFile {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly [field: string]: unknown;
}

/** The card of a version (§ 2.2). */
export interface VersionCard {
  readonly formatVersion: 1;
  readonly type: 'process-version';
  readonly id: string;
  /** The id of the process frozen; it may be gone. */
  readonly process: string;
  readonly processName: string;
  readonly name: string;
  readonly createdAt: string;
  readonly state: VersionState;
  readonly releasedOn?: string;
  readonly validUntil?: string;
  readonly note?: string;
  readonly files: readonly VersionFile[];
  readonly [field: string]: unknown;
}

/** The folder of the versions (§ 2.1). */
export const VERSIONS_DIR = 'records/process-version';

/** The entry of the card of version `id`. */
export function versionPath(id: string): string {
  return `${VERSIONS_DIR}/${id}.json`;
}

const CARD_PATH = /^records\/process-version\/([^/]+)\.json$/;

/** `true` for the entry of a card, loaded or not. */
export function isVersionCardPath(entry: string): boolean {
  return CARD_PATH.test(entry);
}

/** The entries of the cards `document` holds. */
export function versionCardPaths(document: ProjectDocument): Set<string> {
  return new Set((document.versions ?? []).map(({ id }) => versionPath(id)));
}

/** The texts of the frozen files of a version that no save has written yet (§ 2.5). */
export interface VersionContent {
  readonly model: string;
  readonly scenarios: Readonly<Record<string, string>>;
}

/** A new version id, `version-<12 of [0-9a-z]>`, that is not in `taken`: the ids of the cards, loaded or not, and of the folders of frozen files. */
export function newVersionId(taken: Iterable<string> = []): string {
  const used = new Set(taken);
  let id: string;
  do id = newCatalogId('version');
  while (used.has(id));
  return id;
}

type Fields = Readonly<Record<string, unknown>>;
type Rule = (value: unknown, card: Fields) => boolean;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const optional = (rule: Rule): Rule => (value, card) => value === undefined || rule(value, card);
const isText: Rule = (value) => typeof value === 'string';

/** A real instant as `toISOString()` writes it: the form of `savedAt`, without its 30 February or hour 24. */
function isCreationTime(value: unknown): boolean {
  const instant = instantOf(value);
  return instant !== undefined && new Date(instant).toISOString().startsWith((value as string).slice(0, 19));
}

/** `true` for text of at most `max` code points. */
function atMost(text: string, max: number): boolean {
  return text.length <= max || (text.length <= 2 * max && [...text].length <= max);
}

const STATES: ReadonlySet<unknown> = new Set<VersionState>(['draft', 'in-review', 'released', 'archived']);
const MODEL_FILE = 'model.bpmn';
const SCENARIO_SUFFIX = '.scenario.json';
const SHA256 = /^[0-9a-f]{64}$/;

/** `<name>.scenario.json`, one segment, a safe entry name (RM-01 § 1.4). */
function isScenarioName(name: string): boolean {
  return name.endsWith(SCENARIO_SUFFIX) && name.length > SCENARIO_SUFFIX.length && !/[/\\]|^[a-zA-Z]:/.test(name);
}

/** `model.bpmn` first and only there, then the scenarios by name (code units), no two the same file in a folder. */
function areFiles(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  const keys = new Set<string>();
  let previous = '';
  for (const [at, file] of (value as unknown[]).entries()) {
    if (!isPlainObject(file) || typeof file.name !== 'string') return false;
    const { name, size, sha256 } = file;
    if (at === 0 ? name !== MODEL_FILE : !isScenarioName(name) || !(previous < name)) return false;
    if (at > 0) previous = name;
    const key = folderNameKey(name);
    if (keys.has(key)) return false;
    keys.add(key);
    if (!Number.isSafeInteger(size) || (size as number) < 0 || typeof sha256 !== 'string' || !SHA256.test(sha256)) return false;
  }
  return true;
}

/** What each field after `formatVersion` may hold, in the order of the table of § 2.2, which a writer follows too. */
const CARD_FIELDS: readonly (readonly [string, Rule])[] = [
  ['type', (value) => value === 'process-version'],
  ['id', isCatalogId],
  ['process', isCatalogId],
  ['processName', isText],
  // Written trimmed: the length is that of the trimmed text. A control character is refused anywhere.
  ['name', (value) => typeof value === 'string' && value.trim() !== '' && atMost(value.trim(), 120) && !/\p{Cc}/u.test(value)],
  ['createdAt', isCreationTime],
  ['state', (value) => STATES.has(value)],
  ['releasedOn', optional(isDate)],
  ['validUntil', optional(isDate)],
  ['note', optional((value) => typeof value === 'string' && atMost(value, 2000))],
  ['files', areFiles],
];
const CARD_NAMES: readonly string[] = ['formatVersion', ...CARD_FIELDS.map(([field]) => field)];
const FILE_NAMES: readonly string[] = ['name', 'size', 'sha256'];

/** The `<detail>` of § 2.4 that excludes `value` as the card of the file `<id>.json` (any id when left out), or `null`. */
export function cardProblem(value: unknown, id?: string): string | null {
  if (!isPlainObject(value)) return 'the content is not a JSON object.';
  if (id !== undefined && !isCatalogId(id)) return 'the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).';
  if (value.formatVersion === undefined) return '"formatVersion" is not valid.';
  if (value.formatVersion !== 1) return `"formatVersion" ${JSON.stringify(value.formatVersion)} is not understood by this version.`;
  const bad = CARD_FIELDS.find(([field, holds]) => !holds(value[field], value) || (field === 'id' && id !== undefined && value.id !== id));
  return bad === undefined ? null : `"${bad[0]}" is not valid.`;
}

/** `true` for a card a document may hold. */
export function isVersionCard(value: unknown): value is VersionCard {
  return cardProblem(value) === null;
}

/**
 * Reads the bytes of `records/process-version/<name>.json`: the card, or the text that explains in
 * `problems` why it is excluded (§ 2.4). Bytes that are not UTF-8 exclude it too, as they do a
 * measurement file: a change of state would write the replacement characters over the texts.
 */
export function readVersionCardBytes(name: string, bytes: Uint8Array): { readonly card: VersionCard } | { readonly problem: string } {
  let problem: string | null;
  try {
    const parsed = parseProjectEntry(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    problem = cardProblem(parsed, name);
    if (problem === null) return { card: parsed as VersionCard };
  } catch (error) {
    problem = (error as Error).message;
  }
  return { problem: `${problem} Not loaded; kept as is.` };
}

/** A JSON object of `fields`, the `known` ones first in their order, indented by `pad` plus two spaces. */
function objectText(fields: Fields, known: readonly string[], pad: string, text: (name: string, pad: string) => string | undefined): string {
  const names = [...known.filter((name) => Object.hasOwn(fields, name)), ...Object.keys(fields).filter((name) => !known.includes(name))];
  const inner = `${pad}  `;
  const members = names.flatMap((name) => {
    const value = text(name, inner);
    return value === undefined ? [] : [`${inner}${JSON.stringify(name)}: ${value}`];
  });
  return `{\n${members.join(',\n')}\n${pad}}`;
}

/** `value` as indented JSON at `pad`, or `undefined` for what JSON leaves out. */
function valueText(value: unknown, pad: string): string | undefined {
  // A JSON text holds no line break inside a string: every one here is indentation.
  return (JSON.stringify(value, null, 2) as string | undefined)?.replaceAll('\n', `\n${pad}`);
}

/**
 * The canonical text of `card` (§ 2.2): the fields in the order of the table and then the unknown ones,
 * in the card and in each entry of `files`; two-space indentation, a final newline, `name` trimmed.
 * Built member by member: an object would put a field called `1` first.
 */
export function versionCardText(card: VersionCard): string {
  const text = objectText(card, CARD_NAMES, '', (name, pad) => {
    if (name === 'name') return valueText(card.name.trim(), pad);
    if (name !== 'files') return valueText(card[name], pad);
    const files = card.files.map((file) => `${pad}  ${objectText(file, FILE_NAMES, `${pad}  `, (field, at) => valueText(file[field], at))}`);
    return `[\n${files.join(',\n')}\n${pad}]`;
  });
  return `${text}\n`;
}

/** `true` when both hold the same JSON value, whatever the order of the keys. Iterative: a card may nest deeply. */
export function sameValue(a: unknown, b: unknown): boolean {
  const pairs: [unknown, unknown][] = [[a, b]];
  while (pairs.length > 0) {
    const [x, y] = pairs.pop()!;
    if (x === y) continue;
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null || Array.isArray(x) !== Array.isArray(y)) return false;
    const keys = Object.keys(x).filter((key) => (x as Fields)[key] !== undefined);
    if (keys.length !== Object.keys(y).filter((key) => (y as Fields)[key] !== undefined).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(y, key)) return false;
      pairs.push([(x as Fields)[key], (y as Fields)[key]]);
    }
  }
  return true;
}

/** `true` when `original` holds the card `card`, however it is formatted or ordered. */
export function sameVersionCardBytes(original: Uint8Array, card: VersionCard): boolean {
  const read = readVersionCardBytes(card.id, original);
  return 'card' in read && sameValue(read.card, card);
}

/** What to write for `card`: `original`, the bytes it was read from, when they hold it, else its canonical text. */
export function versionCardBytes(card: VersionCard, original?: Uint8Array): Uint8Array {
  if (original !== undefined && sameVersionCardBytes(original, card)) return original;
  return new TextEncoder().encode(versionCardText(card));
}

/** By id, by code unit. */
export function compareVersionCards(a: Pick<VersionCard, 'id'>, b: Pick<VersionCard, 'id'>): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * One problem per folder of frozen files whose card file does not exist (§ 2.4), by folder name.
 * `names` are the entries kept beside the document; `hasCard` answers for the file `<id>.json`,
 * loaded or not.
 */
export function orphanVersionFolders(names: Iterable<string>, hasCard: (id: string) => boolean): { file: string; message: string }[] {
  const folders = new Set<string>();
  for (const name of names) {
    if (!name.startsWith(`${VERSIONS_DIR}/`)) continue;
    const rest = name.slice(VERSIONS_DIR.length + 1);
    const slash = rest.indexOf('/');
    if (slash > 0) folders.add(rest.slice(0, slash));
  }
  return [...folders]
    .filter((id) => !hasCard(id))
    .sort()
    .map((id) => ({ file: `${VERSIONS_DIR}/${id}/`, message: `no version file ${id}.json; its files are kept as they are.` }));
}

/**
 * The files a save writes for `document.versionContents`, by entry name, or `null` when it holds
 * something else than texts for the files a card of the document names: nothing outside the folder of
 * a version is ever written because of it.
 */
export function versionContentFiles(document: ProjectDocument): Map<string, string> | null {
  const contents: unknown = document.versionContents;
  const files = new Map<string, string>();
  if (contents === undefined) return files;
  if (!isPlainObject(contents)) return null;
  const cards = new Map((document.versions ?? []).filter(isVersionCard).map((card) => [card.id, card]));
  for (const [id, content] of Object.entries(contents)) {
    const card = cards.get(id);
    if (card === undefined || !isPlainObject(content) || typeof content.model !== 'string' || !isPlainObject(content.scenarios)) return null;
    const listed = new Set(card.files.map((file) => file.name));
    files.set(`${VERSIONS_DIR}/${id}/${MODEL_FILE}`, content.model);
    for (const [name, text] of Object.entries(content.scenarios)) {
      if (name === MODEL_FILE || !listed.has(name) || typeof text !== 'string') return null;
      files.set(`${VERSIONS_DIR}/${id}/${name}`, text);
    }
  }
  return files;
}

/**
 * The frozen files that leave with a deleted version (§ 3.3): those named by each card of `cards`
 * (entry name and the bytes it was read from) that `document` no longer holds. Only for cards this
 * session read or wrote (`keepUnseenVersions`); one that does not read as a card names nothing.
 */
export function deletedVersionFiles(document: ProjectDocument, cards: Iterable<readonly [string, Uint8Array]>): Set<string> {
  const held = versionCardPaths(document);
  const deleted = new Set<string>();
  for (const [path, bytes] of cards) {
    const id = CARD_PATH.exec(path)?.[1];
    if (id === undefined || held.has(path)) continue;
    const read = readVersionCardBytes(id, bytes);
    if ('card' in read) for (const { name } of read.card.files) deleted.add(`${VERSIONS_DIR}/${id}/${name}`);
  }
  return deleted;
}

/**
 * What the caller keeps of `document` after `saved` was written: without the `versionContents` that
 * save wrote (§ 2.5). A version created while the save was running keeps its texts.
 */
export function withoutSavedVersionContents(document: ProjectDocument, saved: ProjectDocument): ProjectDocument {
  const { versionContents, ...rest } = document;
  const all = Object.entries(versionContents ?? {});
  const left = all.filter(([id]) => !Object.hasOwn(saved.versionContents ?? {}, id));
  if (left.length === all.length) return document;
  // `fromEntries` defines own properties: a version may be called `constructor`.
  return left.length === 0 ? rest : { ...rest, versionContents: Object.fromEntries(left) };
}

export type VersionErrorReason = keyof Catalog['versions']['errors'];

/** A refused operation on a version (§ 9): engine code `LILA-VERSION`, shown as `E-VERSION`. */
export class VersionError<R extends VersionErrorReason = VersionErrorReason> extends Error {
  readonly code = 'LILA-VERSION';
  /** What the text of `reason` names, in the order it takes it. */
  readonly params: Parameters<Catalog['versions']['errors'][R]>;
  constructor(
    readonly reason: R,
    ...params: Parameters<Catalog['versions']['errors'][R]>
  ) {
    super();
    this.name = 'VersionError';
    this.params = params;
    this.message = this.textIn('en');
  }

  /** The text of § 9 in `locale`, under its public code. */
  textIn(locale: Locale): string {
    const text = messages(locale).versions.errors[this.reason] as (...params: readonly unknown[]) => string;
    return coded('E-VERSION', text(...this.params));
  }
}

/**
 * The bytes of the frozen file `name` of version `version`, or `null` when it is not there: over an
 * archive's kept entries (`versionFileReader`) or a folder's (`folderVersionReader`).
 */
export type ReadVersionFile = (version: string, name: string) => Promise<Uint8Array | null>;

/** `ReadVersionFile` over what an archive kept beside its document (`decodeLilaArchive`). */
export function versionFileReader(preserved: { readonly entries: Readonly<Record<string, Uint8Array>> }): ReadVersionFile {
  return async (version, name) => {
    const entry = `${VERSIONS_DIR}/${version}/${name}`;
    return Object.hasOwn(preserved.entries, entry) ? preserved.entries[entry]! : null;
  };
}

/** The integrity of a version, or of one of its files (§ 2.3). */
export type VersionIntegrity = 'ok' | 'changed' | 'missing';

/** What `readVersion` found: `content` is left out when a file is missing. */
export interface VersionRead {
  readonly integrity: VersionIntegrity;
  /** In the order of the card's `files`. */
  readonly files: { readonly name: string; readonly integrity: VersionIntegrity }[];
  readonly content?: VersionContent;
}

/** The bytes with every CR LF replaced by LF: what `sha256` is of (§ 2.2). */
function normalized(bytes: Uint8Array): Uint8Array {
  if (!bytes.includes(13)) return bytes;
  const out = new Uint8Array(bytes.length);
  let length = 0;
  for (let at = 0; at < bytes.length; at++) if (bytes[at] !== 13 || bytes[at + 1] !== 10) out[length++] = bytes[at]!;
  return out.subarray(0, length);
}

/** The loaded card of version `id`; refuses with `unreadable-card` or `no-version`. */
export function versionCardOf(document: ProjectDocument, id: string): VersionCard {
  const card = document.versions?.find((held) => held.id === id);
  if (card !== undefined) return card;
  const file = versionPath(id);
  if (document.problems?.some((problem) => problem.file === file)) throw new VersionError('unreadable-card', file);
  throw new VersionError('no-version', id);
}

/**
 * Reads the frozen files of version `id` and checks each against the digest of its card. A file still
 * in `versionContents` counts as there (§ 2.5); a file the card does not name is not read.
 */
export async function readVersion(document: ProjectDocument, read: ReadVersionFile, id: string): Promise<VersionRead> {
  const card = versionCardOf(document, id);
  const contents = document.versionContents;
  const pending = contents !== undefined && Object.hasOwn(contents, id) ? contents[id] : undefined;
  const files: { name: string; integrity: VersionIntegrity }[] = [];
  const scenarios: [string, string][] = [];
  let model = '';
  for (const { name, sha256 } of card.files) {
    const held =
      pending === undefined ? undefined : name === MODEL_FILE ? pending.model : Object.hasOwn(pending.scenarios, name) ? pending.scenarios[name] : undefined;
    const bytes = held === undefined ? await read(id, name) : new TextEncoder().encode(held);
    if (bytes === null) {
      files.push({ name, integrity: 'missing' });
      continue;
    }
    files.push({ name, integrity: (await sha256Hex(normalized(bytes))) === sha256 ? 'ok' : 'changed' });
    // The model as every reader of a `.bpmn` decodes it, without the byte-order mark (#1070).
    if (name === MODEL_FILE) model = held ?? decodeBpmnBytes(bytes).xml.replace(/^\uFEFF/, '');
    else scenarios.push([name, held ?? new TextDecoder().decode(bytes)]);
  }
  const integrity = (['missing', 'changed'] as const).find((worst) => files.some((file) => file.integrity === worst)) ?? 'ok';
  // `fromEntries` defines own properties: a scenario may be called `__proto__.scenario.json`.
  return { integrity, files, ...(integrity === 'missing' ? {} : { content: { model, scenarios: Object.fromEntries(scenarios) } }) };
}

/** The cards of `process` (all of them when left out), newest first; at one instant, the larger id (§ 3.1). */
export function versionsOf(document: ProjectDocument, process?: string): VersionCard[] {
  return (document.versions ?? [])
    .filter((card) => process === undefined || card.process === process)
    .sort((a, b) => instantOf(b.createdAt)! - instantOf(a.createdAt)! || compareVersionCards(b, a));
}

/** `true` for a released version whose `validUntil` is before `today`, `YYYY-MM-DD` (§ 4.3). */
export function isExpired(card: VersionCard, today: string): boolean {
  return card.state === 'released' && card.validUntil !== undefined && today > card.validUntil;
}
