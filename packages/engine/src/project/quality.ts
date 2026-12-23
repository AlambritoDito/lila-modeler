/**
 * The quality records (RM-10, ADR-043, `docs/QUALITY_RECORDS.md` §§ 2, 3.1): audits, findings and
 * actions, one file each, and the switch `records/quality.json`. This module is the file half: what a
 * file may hold, how it is read, its canonical text and when the bytes it was read from are written
 * back, shared by the archive (`lila.ts`) and the folder (`projectIO.ts`). A file is loaded whole or
 * not at all (§ 2.4), and a loaded one keeps every field this build does not know.
 *
 * A file is always taken with its entry name, never told by its content: the switch may hold an
 * unknown field called `type`.
 */
import { isCatalogId, isCatalogType, newCatalogId } from './catalog.js';
import { isDate } from './catalog-values.js';
import type { ProjectDocument } from './types.js';
import { asVersion3 } from './upgrade.js';

export type RecordType = 'quality-audit' | 'quality-finding' | 'quality-action';

/** An entry of `about` (§ 5.1): a process, with or without a version and an element, or a catalog object. */
export type RecordTarget =
  | { readonly process: string; readonly version?: string; readonly element?: string; readonly [field: string]: unknown }
  | { readonly object: { readonly type: string; readonly id: string; readonly [field: string]: unknown }; readonly [field: string]: unknown };

/** One audit, finding or action (§ 2.2). A field its type does not have is an unknown field: kept, not checked. */
export interface QualityRecord {
  readonly formatVersion: 1;
  readonly type: RecordType;
  readonly id: string;
  readonly name: string;
  /** A token of `QUALITY_STATES` for the type. */
  readonly state: string;
  readonly description?: string;
  readonly about?: readonly RecordTarget[];
  /** A role id. */
  readonly ownerRef?: string;
  /** `document` ids. */
  readonly evidenceRefs?: readonly string[];
  readonly dueOn?: string;
  readonly [field: string]: unknown;
}

/** `records/quality.json` (§ 3.1). */
export interface QualitySettings {
  readonly formatVersion: 1;
  readonly enabled: boolean;
  readonly [field: string]: unknown;
}

/** The entry of the switch. */
export const QUALITY_SETTINGS_FILE = 'records/quality.json';

/** The folder of each type, sorted. */
export const QUALITY_DIRS: ReadonlyMap<RecordType, string> = new Map(
  (['quality-action', 'quality-audit', 'quality-finding'] as const).map((type) => [type, `records/${type}`]),
);

/** The entry of a record. */
export function qualityRecordPath({ type, id }: Pick<QualityRecord, 'type' | 'id'>): string {
  return `records/${type}/${id}.json`;
}

const RECORD_ENTRY = /^records\/(quality-audit|quality-finding|quality-action)\/([^/]*)\.json$/;

/** The type and the file name (without `.json`) of a record file (§ 2.4), loaded or not; `null` for any other entry, the switch included. */
export function qualityRecordEntry(entry: string): { readonly type: RecordType; readonly name: string } | null {
  const match = RECORD_ENTRY.exec(entry);
  return match === null ? null : { type: match[1] as RecordType, name: match[2]! };
}

/** `true` for the entry of a record file or of the switch. */
export function isQualityEntry(entry: string): boolean {
  return entry === QUALITY_SETTINGS_FILE || RECORD_ENTRY.test(entry);
}

/** The problems of a record folder that could not be read or followed, and so hides its files. */
const RECORD_FOLDER = /^records(\/quality-(audit|finding|action))?$/;

/**
 * The record files `document` excludes (§ 2.4), as `problems` names them, sorted: nothing in them can
 * be shown not to name an object (§ 5.3). A folder of records that could not be read counts as one.
 */
export function excludedRecordFiles(document: Pick<ProjectDocument, 'problems' | 'qualityRecords'>): string[] {
  const loaded = new Set((document.qualityRecords ?? []).map(qualityRecordPath));
  const files = (document.problems ?? []).flatMap(({ file }) =>
    file !== undefined && !loaded.has(file) && (qualityRecordEntry(file) !== null || RECORD_FOLDER.test(file)) ? [file] : [],
  );
  return [...new Set(files)].sort();
}

/** What a delete removes (§ 5.3): a process, saved versions (with their process too, one question), or a catalog object. */
export interface DeletedTargets {
  readonly process?: string | undefined;
  readonly versions?: readonly string[] | undefined;
  readonly object?: { readonly type: string; readonly id: string } | undefined;
}

/**
 * The numbers of a delete (§ 5.3), of `document` as it is before it. `qualityUses`: the loaded records
 * that hold a reference to what is deleted, each once. An entry of `about` with a version counts for that
 * version, when the card says it is of that process, and never for the process; a reference that resolved
 * to nothing before the delete does not count, an element that was missing apart. `unreadableRecords`: the record files that are excluded.
 */
export function qualityUses(
  document: Pick<ProjectDocument, 'problems' | 'qualityRecords' | 'versions'>,
  { process, versions, object }: DeletedTargets,
): { qualityUses: number; unreadableRecords: number } {
  const cards = new Map((document.versions ?? []).map((card) => [card.id, card.process]));
  const gone = new Set(versions);
  const targeted = (target: RecordTarget): boolean => {
    const { process: of, version, object: named } = target as { process?: string; version?: string; object?: { type: string; id: string } };
    // Only a risk or a control resolves as an object of `about` (§ 5.1).
    if (named !== undefined) return (named.type === 'risk' || named.type === 'control') && named.type === object?.type && named.id === object.id;
    return version === undefined ? of !== undefined && of === process : gone.has(version) && cards.get(version) === of;
  };
  const names = (record: QualityRecord): boolean =>
    record.about?.some(targeted) === true ||
    (object?.type === 'role' && record.ownerRef === object.id) ||
    (object?.type === 'document' && record.evidenceRefs?.includes(object.id) === true);
  return { qualityUses: (document.qualityRecords ?? []).filter(names).length, unreadableRecords: excludedRecordFiles(document).length };
}

/** A new id, `<type>-<12 of [0-9a-z]>`, not in `taken`: the names of the files of the three folders, loaded or not (§ 2.2). */
export function newQualityId(type: RecordType, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  let id: string;
  do id = newCatalogId(type);
  while (used.has(id));
  return id;
}

/** The states of each type (§ 4.1); the first is the pending one. */
export const QUALITY_STATES: Readonly<Record<RecordType, readonly string[]>> = {
  'quality-audit': ['planned', 'done', 'cancelled'],
  'quality-finding': ['open', 'closed', 'dismissed'],
  'quality-action': ['open', 'done', 'verified', 'cancelled'],
};

/** What `kind` may say; an audit has no `kind`. */
export const QUALITY_KINDS = {
  'quality-finding': ['nonconformity', 'observation'],
  'quality-action': ['corrective', 'preventive'],
} as const;

/** The most a file may hold (§ 2.4, rule 1). */
export const QUALITY_FILE_BYTES = 1_048_576;
/** Lists and objects inside one another; the record itself is level 1 (§ 2.4, rule 3). */
const MAX_DEPTH = 64;
/** Entries of `about`, `findingRefs` and `evidenceRefs`; repeats count once. */
const MAX_LIST = 50;

type Fields = Readonly<Record<string, unknown>>;
type Rule = (value: unknown) => boolean;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `true` for text of at most `max` code points. */
function atMost(text: string, max: number): boolean {
  return text.length <= max || (text.length <= 2 * max && [...text].length <= max);
}

const optional = (rule: Rule): Rule => (value) => value === undefined || rule(value);
const isName: Rule = (value) => typeof value === 'string' && value.trim() !== '' && atMost(value.trim(), 200) && !/\p{Cc}/u.test(value);
/** Tabs and line ends, and no other control character. */
const isFreeText: Rule = (value) => typeof value === 'string' && atMost(value, 4000) && !/[^\P{Cc}\t\n\r]/u.test(value);
const isIdList: Rule = (value) => Array.isArray(value) && value.every(isCatalogId) && new Set(value).size <= MAX_LIST;

const TARGET_NAMES = ['process', 'version', 'element', 'object'];
const OBJECT_NAMES = ['type', 'id'];

/** One of the shapes of § 5.1: `version` and `element` go with `process` only. */
function isTarget(value: unknown): value is RecordTarget {
  if (!isPlainObject(value)) return false;
  const { process, version, element, object } = value;
  if (object !== undefined) {
    return process === undefined && version === undefined && element === undefined && isPlainObject(object) && isCatalogType(object.type) && isCatalogId(object.id);
  }
  return isCatalogId(process) && optional(isCatalogId)(version) && optional((text) => typeof text === 'string' && text !== '' && atMost(text, 200))(element);
}

/** Equal for two entries that name the same target (§ 5.1). */
export function recordTargetKey(target: RecordTarget): string {
  const { process, version, element, object } = target as Fields;
  return JSON.stringify(isPlainObject(object) ? [object.type, object.id] : [process, version ?? null, element ?? null]);
}

const isAbout: Rule = (value) => Array.isArray(value) && value.every(isTarget) && new Set(value.map(recordTargetKey)).size <= MAX_LIST;

/** How a changed record writes a field (§ 2.2); `undefined` leaves it out. */
type Tidy = (value: never) => unknown;
const tidyFreeText = (value: string): string | undefined => (value.trim() === '' ? undefined : value.replace(/\r\n?/g, '\n'));
const tidyIds = (value: readonly string[]): readonly string[] | undefined => (value.length === 0 ? undefined : [...new Set(value)]);

/** Whether `target` has a member this build does not know, which a repeat keeps. */
function hasUnknownMembers(target: Fields): boolean {
  const unknown = (fields: Fields, names: readonly string[]): boolean => Object.keys(fields).some((name) => fields[name] !== undefined && !names.includes(name));
  return unknown(target, TARGET_NAMES) || (isPlainObject(target.object) && unknown(target.object, OBJECT_NAMES));
}

function tidyAbout(value: readonly RecordTarget[]): readonly RecordTarget[] | undefined {
  const seen = new Set<string>();
  const kept = value.filter((target) => {
    const key = recordTargetKey(target);
    const repeated = seen.has(key);
    seen.add(key);
    return !repeated || hasUnknownMembers(target);
  });
  return kept.length === 0 ? undefined : kept;
}

const ALL: readonly RecordType[] = ['quality-audit', 'quality-finding', 'quality-action'];

/** The table of § 2.2, in its order, which a writer follows: name, types that have it, what it may hold, how it is tidied. */
const RECORD_FIELDS: readonly (readonly [string, readonly RecordType[], (type: RecordType) => Rule, Tidy?])[] = [
  ['formatVersion', ALL, () => (value) => value === 1],
  ['type', ALL, (type) => (value) => value === type],
  ['id', ALL, () => isCatalogId],
  ['name', ALL, () => isName, (value: string) => value.trim()],
  ['state', ALL, (type) => (value) => (QUALITY_STATES[type] as readonly unknown[]).includes(value)],
  ['kind', ['quality-finding', 'quality-action'], (type) => (value) => type !== 'quality-audit' && (QUALITY_KINDS[type] as readonly unknown[]).includes(value)],
  ['description', ALL, () => optional(isFreeText), tidyFreeText],
  ['cause', ['quality-finding'], () => optional(isFreeText), tidyFreeText],
  ['about', ALL, () => optional(isAbout), tidyAbout],
  ['auditRef', ['quality-finding'], () => optional(isCatalogId)],
  ['findingRefs', ['quality-action'], () => optional(isIdList), tidyIds],
  ['ownerRef', ALL, () => optional(isCatalogId)],
  ['evidenceRefs', ALL, () => optional(isIdList), tidyIds],
  ['foundOn', ['quality-finding'], () => optional(isDate)],
  ['dueOn', ALL, () => optional(isDate)],
  ['doneOn', ['quality-audit', 'quality-action'], () => optional(isDate)],
  ['closedOn', ['quality-finding'], () => optional(isDate)],
  ['verifiedOn', ['quality-action'], () => optional(isDate)],
  ['effective', ['quality-action'], () => optional((value) => typeof value === 'boolean')],
];

interface RecordField {
  readonly name: string;
  readonly holds: Rule;
  readonly tidy?: Tidy | undefined;
}

const FIELDS_OF: ReadonlyMap<RecordType, readonly RecordField[]> = new Map(
  ALL.map((type) => [type, RECORD_FIELDS.filter(([, types]) => types.includes(type)).map(([name, , rule, tidy]) => ({ name, holds: rule(type), tidy }))]),
);

/** The names of the fields a record of `type` has, in the order they are written (§ 2.2). */
export function qualityFieldNames(type: RecordType): readonly string[] {
  return FIELDS_OF.get(type)!.map((field) => field.name);
}

/** The first field of `record`, taken as one of `type`, that breaks § 2.2 on its own, or `null`. */
export function badQualityField(record: Fields, type: RecordType): string | null {
  return FIELDS_OF.get(type)!.find(({ name, holds }) => !holds(record[name]))?.name ?? null;
}

/** `true` when `value` nests more than `MAX_DEPTH` lists and objects. Not recursive: it may nest thousands. */
function isTooDeep(value: unknown): boolean {
  const open: [unknown, number][] = [[value, 1]];
  while (open.length > 0) {
    const [item, level] = open.pop()!;
    if (typeof item !== 'object' || item === null) continue;
    if (level > MAX_DEPTH) return true;
    for (const child of Object.values(item)) if (typeof child === 'object') open.push([child, level + 1]);
  }
  return false;
}

/** Rules 5 and 6 of § 2.4; `bad` names the first field that is not valid. */
function fieldProblem(value: Fields, bad: () => string | null): string | null {
  if (value.formatVersion !== undefined && value.formatVersion !== 1) {
    return `"formatVersion" ${JSON.stringify(value.formatVersion)} is not understood by this version.`;
  }
  const field = bad();
  return field === null ? null : `"${field}" is not valid.`;
}

function badSettingsField(value: Fields): string | null {
  if (value.formatVersion === undefined) return 'formatVersion';
  return typeof value.enabled === 'boolean' ? null : 'enabled';
}

/** `true` for a record a document may hold. */
export function isQualityRecord(value: unknown): value is QualityRecord {
  if (!isPlainObject(value) || !FIELDS_OF.has(value.type as RecordType)) return false;
  return badQualityField(value, value.type as RecordType) === null && !isTooDeep(value);
}

/** `true` for a switch a document may hold. */
export function isQualitySettings(value: unknown): value is QualitySettings {
  return isPlainObject(value) && value.formatVersion === 1 && badSettingsField(value) === null && !isTooDeep(value);
}

/** What `problems` says of a file larger than `QUALITY_FILE_BYTES`. */
export const QUALITY_FILE_TOO_LARGE = 'the file is larger than 1 MiB. Not loaded; kept as is.';

export type QualityFileRead = { readonly record: QualityRecord } | { readonly settings: QualitySettings } | { readonly problem: string };

/**
 * Reads the bytes of `entry`, a record file or the switch (`isQualityEntry`): its content, or the text
 * that explains in `problems` why it is excluded, the first rule of § 2.4 that applies.
 */
export function readQualityFile(entry: string, bytes: Uint8Array): QualityFileRead {
  if (bytes.length > QUALITY_FILE_BYTES) return { problem: QUALITY_FILE_TOO_LARGE };
  const excluded = (detail: string): QualityFileRead => ({ problem: `${detail} Not loaded; kept as is.` });
  let value: unknown;
  try {
    // Not `parseProjectJson`: 1 MiB cannot cost much, and its depth is reported below in the words of § 2.4.
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    return excluded((error as Error).message);
  }
  if (!isPlainObject(value)) return excluded('the content is not a JSON object.');
  const content = value;
  if (isTooDeep(content)) return excluded(`the content is nested more than ${MAX_DEPTH} levels deep.`);
  const file = qualityRecordEntry(entry);
  if (file === null) {
    const problem = fieldProblem(content, () => badSettingsField(content));
    return problem === null ? { settings: content as QualitySettings } : excluded(problem);
  }
  if (!isCatalogId(file.name)) return excluded('the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).');
  const problem = fieldProblem(content, () => {
    const bad = badQualityField(content, file.type);
    // The id must also be the file name: the third field, so only a fault of the first two goes before.
    return content.id !== file.name && bad !== 'formatVersion' && bad !== 'type' ? 'id' : bad;
  });
  return problem === null ? { record: content as QualityRecord } : excluded(problem);
}

/** A JSON text at the indentation `pad`, or `undefined` for what JSON leaves out. */
type Text = (value: unknown, pad: string) => string | undefined;

/** A JSON text holds no line break inside a string: every one here is indentation. */
const plainText: Text = (value, pad) => (JSON.stringify(value, null, 2) as string | undefined)?.replaceAll('\n', `\n${pad}`);

/** An object with the `known` members first, in their order. Member by member: a built object would put one called `1` before them. */
const objectText = (known: readonly string[], members: ReadonlyMap<string, Text> = new Map()): Text => (value, pad) => {
  const fields = value as Fields;
  const names = [...known.filter((name) => Object.hasOwn(fields, name)), ...Object.keys(fields).filter((name) => !known.includes(name))];
  const lines = names.flatMap((name) => {
    const text = fields[name] === undefined ? undefined : (members.get(name) ?? plainText)(fields[name], `${pad}  `);
    return text === undefined ? [] : [`${pad}  ${JSON.stringify(name)}: ${text}`];
  });
  return `{\n${lines.join(',\n')}\n${pad}}`;
};

const targetText = objectText(TARGET_NAMES, new Map([['object', objectText(OBJECT_NAMES)]]));
const aboutText: Text = (value, pad) => {
  const list = value as readonly RecordTarget[];
  return list.length === 0 ? '[]' : `[\n${list.map((target) => `${pad}  ${targetText(target, `${pad}  `)}`).join(',\n')}\n${pad}]`;
};

const TEXT_OF: ReadonlyMap<RecordType, Text> = new Map(ALL.map((type) => [type, objectText(qualityFieldNames(type), new Map([['about', aboutText]]))]));
const settingsText = objectText(['formatVersion', 'enabled']);

/** The JSON of a file as it is held, only its known members put in order: equal for the same content, however it was formatted. */
function heldText(entry: string, value: QualityRecord | QualitySettings): string {
  return `${(entry === QUALITY_SETTINGS_FILE ? settingsText : TEXT_OF.get((value as QualityRecord).type)!)(value, '')}\n`;
}

/**
 * `record` as a write leaves it (§ 2.2): `name` trimmed, the line ends of the free texts as LF, a blank
 * text and an empty list left out, and of several equal ids or entries of `about` the first, plus
 * the repeats with unknown members.
 */
export function tidyQualityRecord(record: QualityRecord): QualityRecord {
  const out: Record<string, unknown> = { ...record };
  for (const { name, tidy } of FIELDS_OF.get(record.type)!) {
    if (tidy === undefined || out[name] === undefined) continue;
    const value = tidy(out[name] as never);
    if (value === undefined) delete out[name];
    else out[name] = value;
  }
  return out as QualityRecord;
}

/**
 * The canonical text of a file (§ 2.2): two-space indentation, a final newline, the members in the order
 * of the table and then the unknown ones, also inside an entry of `about`.
 */
export function qualityFileText(entry: string, value: QualityRecord | QualitySettings): string {
  return heldText(entry, entry === QUALITY_SETTINGS_FILE ? value : tidyQualityRecord(value as QualityRecord));
}

/** What to write for `value`: `original`, the bytes it was read from, when they hold it; else its canonical text. */
export function qualityFileBytes(entry: string, value: QualityRecord | QualitySettings, original?: Uint8Array): Uint8Array {
  if (original !== undefined) {
    const read = readQualityFile(entry, original);
    const held = 'record' in read ? read.record : 'settings' in read ? read.settings : null;
    if (held !== null && heldText(entry, held) === heldText(entry, value)) return original;
  }
  return new TextEncoder().encode(qualityFileText(entry, value));
}

/** Every file of the quality records of `document`, the switch first: entry name and content. */
export function qualityFiles(document: Pick<ProjectDocument, 'quality' | 'qualityRecords'>): [string, QualityRecord | QualitySettings][] {
  return [
    ...(document.quality === undefined ? [] : [[QUALITY_SETTINGS_FILE, document.quality] as [string, QualitySettings]]),
    ...(document.qualityRecords ?? []).map((record): [string, QualityRecord] => [qualityRecordPath(record), record]),
  ];
}

/** Why a file cannot be written: not valid or twice in the document; excluded where it would go; too large. */
export type QualityWriteRefusal = 'invalid' | 'unreadable' | 'too-large';

/**
 * The first file of `document` that no save writes (§ 2.4), or `null`: one that a reader would exclude,
 * or whose entry is excluded and kept (`isKept`). `original` gives the bytes an entry was read from.
 * Every writer asks before writing anything, and refuses naming it.
 */
export function refusedQualityFile(
  document: Pick<ProjectDocument, 'quality' | 'qualityRecords'>,
  isKept: (entry: string) => boolean,
  original: (entry: string) => Uint8Array | undefined,
): { readonly entry: string; readonly why: QualityWriteRefusal } | null {
  const seen = new Set<string>();
  for (const [entry, value] of qualityFiles(document)) {
    if (seen.has(entry) || !(entry === QUALITY_SETTINGS_FILE ? isQualitySettings(value) : isQualityRecord(value))) return { entry, why: 'invalid' };
    seen.add(entry);
    if (isKept(entry)) return { entry, why: 'unreadable' };
    if (qualityFileBytes(entry, value, original(entry)).length > QUALITY_FILE_BYTES) return { entry, why: 'too-large' };
  }
  return null;
}

/** By type, then id, by code unit. */
export function compareQualityRecords(a: Pick<QualityRecord, 'type' | 'id'>, b: Pick<QualityRecord, 'type' | 'id'>): number {
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * `document` with its records replaced by `records`, sorted. A non-empty list makes it version 3
 * (`asVersion3`); an empty one keeps the version it had.
 */
export function withQualityRecords(document: ProjectDocument, records: readonly QualityRecord[]): ProjectDocument {
  if (records.length > 0) return asVersion3({ ...document, qualityRecords: [...records].sort(compareQualityRecords) });
  const { qualityRecords: _records, ...rest } = document;
  return rest;
}

/** Whether the quality records are on (§ 3.1): the switch is loaded and says `true`. */
export function qualityEnabled(document: Pick<ProjectDocument, 'quality'>): boolean {
  return document.quality?.enabled === true;
}
