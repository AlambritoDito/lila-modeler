/**
 * Writing quality records (RM-10, `docs/QUALITY_RECORDS.md` §§ 3.2, 4, 5.1, 9.2; #1292): the switch,
 * and create, update and delete. Each operation is pure: it takes a document and returns a new one,
 * `today` is an argument, and a refusal is a `RecordError` (`LILA-RECORD`, shown as `E-REGISTRO`) that
 * leaves the input as it was.
 */
import { agentToolMessages, type Locale } from '../messages/index.js';
import { isDate } from './catalog-values.js';
import {
  badQualityField,
  isQualityRecord,
  isQualitySettings,
  newQualityId,
  QUALITY_DIRS,
  QUALITY_FILE_BYTES,
  QUALITY_SETTINGS_FILE,
  QUALITY_STATES,
  qualityEnabled,
  qualityFieldNames,
  qualityFileText,
  qualityRecordEntry,
  qualityRecordPath,
  recordTargetKey,
  tidyQualityRecord,
  withQualityRecords,
  type QualityRecord,
  type QualitySettings,
  type RecordTarget,
  type RecordType,
} from './quality.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { asVersion3 } from './upgrade.js';

/** The fields a write may give (§ 2.2); which of them a record has depends on its type. */
export interface QualityFields {
  readonly name?: string | undefined;
  readonly state?: string | undefined;
  readonly kind?: string | undefined;
  readonly description?: string | null | undefined;
  readonly cause?: string | null | undefined;
  readonly about?: readonly RecordTarget[] | null | undefined;
  readonly auditRef?: string | null | undefined;
  readonly findingRefs?: readonly string[] | null | undefined;
  readonly ownerRef?: string | null | undefined;
  readonly evidenceRefs?: readonly string[] | null | undefined;
  readonly foundOn?: string | null | undefined;
  readonly dueOn?: string | null | undefined;
  readonly doneOn?: string | null | undefined;
  readonly closedOn?: string | null | undefined;
  readonly verifiedOn?: string | null | undefined;
  readonly effective?: boolean | null | undefined;
}

export interface RecordKey {
  readonly type: RecordType;
  readonly id: string;
}

/** What exactly was refused: the reasons of § 9.2, in the order they are checked. */
export type RecordProblem =
  | { readonly reason: 'settings-unreadable' }
  | { readonly reason: 'off' }
  | { readonly reason: 'unreadable'; readonly file: string }
  | { readonly reason: 'no-record'; readonly id: string }
  /** For a caller that is given an id alone: the operations here take the type with it. */
  | { readonly reason: 'ambiguous-id'; readonly id: string; readonly types: readonly RecordType[] }
  | { readonly reason: 'invalid'; readonly field: string }
  | { readonly reason: 'transition'; readonly type: RecordType; readonly from: string; readonly to: string }
  | { readonly reason: 'no-reference'; readonly field: string; readonly target: string }
  /** `id` and `state`: the finding; `actions`: the ids of the open ones. */
  | { readonly reason: 'open-actions'; readonly id: string; readonly state: string; readonly actions: readonly string[] }
  /** `uses`: the ids of the records that name `id`. */
  | { readonly reason: 'in-use'; readonly id: string; readonly uses: readonly string[] }
  | { readonly reason: 'limit'; readonly limit: number };

/** The text of a refusal, led by `E-REGISTRO`. */
export function recordProblemText(problem: RecordProblem, locale: Locale = 'en'): string {
  const T = agentToolMessages(locale);
  const text = ((): string => {
    switch (problem.reason) {
      case 'settings-unreadable':
        return T.qualitySettingsUnreadable();
      case 'off':
        return T.qualityOff();
      case 'unreadable':
        return T.qualityUnreadable(problem.file);
      case 'no-record':
        return T.qualityNoRecord(problem.id);
      case 'ambiguous-id':
        return T.qualityAmbiguousId(problem.id, problem.types);
      case 'invalid':
        return T.qualityInvalid(problem.field);
      case 'transition':
        return T.qualityTransition(problem.type, problem.from, problem.to);
      case 'no-reference':
        return T.qualityNoReference(problem.field, problem.target);
      case 'open-actions':
        return T.qualityOpenActions(problem.id, problem.state, problem.actions);
      case 'in-use':
        return T.qualityInUse(problem.id, problem.uses);
      case 'limit':
        return T.qualityLimit(problem.limit);
    }
  })();
  return T.qualityRefused(text);
}

/** A refused write. Nothing was changed. */
export class RecordError extends Error {
  readonly code = 'LILA-RECORD';
  constructor(readonly problem: RecordProblem) {
    super(recordProblemText(problem));
    this.name = 'RecordError';
  }
}

function refuse(problem: RecordProblem): never {
  throw new RecordError(problem);
}

/** An element was accepted in `about`, which no write checks against the diagram (§ 4.4). */
export interface RecordWriteWarning {
  readonly code: 'element-not-checked';
  readonly process: string;
  readonly element: string;
}

/** The text of a warning of a write. */
export function recordWarningText(warning: RecordWriteWarning, locale: Locale = 'en'): string {
  return agentToolMessages(locale).measurementElementUnchecked(warning.element, warning.process);
}

export interface RecordResult {
  /** The document after the write; the input itself when nothing changed. */
  readonly document: ProjectDocument;
  /** The records written or deleted, as `<type>/<id>`. */
  readonly changed: readonly string[];
  readonly warnings: readonly RecordWriteWarning[];
}

/** Write limit (§ 11): it only refuses creating. */
const MAX_RECORDS = 5000;

/** The states each state may go to (§ 4.1). */
const NEXT: Readonly<Record<RecordType, Readonly<Record<string, readonly string[]>>>> = {
  'quality-audit': { planned: ['done', 'cancelled'], done: ['planned'], cancelled: ['planned'] },
  'quality-finding': { open: ['closed', 'dismissed'], closed: ['open'], dismissed: ['open'] },
  'quality-action': { open: ['done', 'cancelled'], done: ['verified', 'open'], verified: ['open'], cancelled: ['open'] },
};

/** @internal The fields a state requires (§ 4.2). A state accepts no other one of `STATE_FIELDS`. */
export const REQUIRED: Readonly<Record<RecordType, Readonly<Record<string, readonly string[]>>>> = {
  'quality-audit': { done: ['doneOn'] },
  'quality-finding': { closed: ['closedOn'], dismissed: ['closedOn'] },
  'quality-action': { done: ['doneOn'], verified: ['doneOn', 'verifiedOn', 'effective'] },
};
/** @internal In the order of § 2.2. */
export const STATE_FIELDS = ['doneOn', 'closedOn', 'verifiedOn', 'effective'];
/** A given one is not after today. In the order of § 2.2. */
const PAST_DATES = ['foundOn', 'doneOn', 'closedOn', 'verifiedOn'];
/** @internal The first date of each pair is not after the second. */
export const DATE_PAIRS = [
  ['foundOn', 'closedOn'],
  ['doneOn', 'verifiedOn'],
] as const;

type Fields = Record<string, unknown>;

/**
 * Sets on `next` the state fields of a write (§ 4.2) and refuses the dates it may not give. `old` is
 * the stored record, none for a new one; `given` holds what the caller gave, `null` to remove.
 */
function applyDates(type: RecordType, old: Fields | undefined, given: Fields, next: Fields, today: string): void {
  const names = new Set(qualityFieldNames(type));
  const moves = old === undefined || Object.hasOwn(given, 'state');
  const required = (record: Fields): readonly string[] => REQUIRED[type][record.state as string] ?? [];
  /** Whether the state after the write keeps the stored `name`: `foundOn` and `dueOn` are kept in every one. */
  const keeps = (name: string): boolean => !moves || !STATE_FIELDS.includes(name) || (required(old!).includes(name) && required(next).includes(name));
  /** Whether the write changes `name`: a stored value given again, and kept, is not checked. */
  const changes = (name: string): boolean =>
    Object.hasOwn(given, name) && !(old !== undefined && given[name] === (old[name] ?? null) && keeps(name));

  for (const name of STATE_FIELDS.filter((field) => names.has(field))) {
    if (required(next).includes(name)) {
      if (changes(name) && given[name] === null) refuse({ reason: 'invalid', field: name });
      // A transition keeps a stored value only when the state it leaves accepts it.
      if (moves && !changes(name) && (old === undefined || !required(old).includes(name))) delete next[name];
    } else {
      if (changes(name) && given[name] !== null) refuse({ reason: 'invalid', field: name });
      if (moves) delete next[name];
    }
  }
  if (moves) {
    for (const name of required(next)) {
      if (next[name] !== undefined) continue;
      // Only `effective` has no default.
      if (name === 'effective') refuse({ reason: 'invalid', field: name });
      // Today, or the other date of the pair where today would break their order.
      let date = today;
      for (const [first, second] of DATE_PAIRS) {
        const low = next[first] as string | undefined;
        const high = names.has(second) ? (next[second] as string | undefined) : undefined;
        if (name === second && low !== undefined && date < low) date = low;
        if (name === first && high !== undefined && date > high) date = high;
      }
      next[name] = date;
    }
  }

  const dated = (name: string): boolean => names.has(name) && changes(name) && given[name] !== null;
  const late = PAST_DATES.find((name) => dated(name) && (next[name] as string) > today);
  if (late !== undefined) refuse({ reason: 'invalid', field: late });
  for (const [first, second] of DATE_PAIRS) {
    if (!names.has(first) || !names.has(second) || !(dated(first) || dated(second))) continue;
    const low = next[first] as string | undefined;
    const high = next[second] as string | undefined;
    // With both given, the second one, also when it is the stored value again (§ 4.2).
    if (low !== undefined && high !== undefined && low > high) refuse({ reason: 'invalid', field: (given[second] ?? null) !== null ? second : first });
  }
}

/** Whether a loaded card is the version `version` of `process` (RM-09 § 12); the process itself may be gone. */
function versionResolves(document: ProjectDocument, process: string, version: string): boolean {
  return document.versions?.some((card) => card.id === version && card.process === process) === true;
}

const hasObject = (document: ProjectDocument, type: string, id: string): boolean =>
  document.catalog?.some((o) => o.type === type && o.id === id) === true;

/** The part of an added entry of `about` that does not resolve (§§ 5.1, 9.1), or `null`. */
function missingTarget(document: ProjectDocument, target: RecordTarget): string | null {
  const { process, version, object } = target as { process?: string; version?: string; object?: { type: string; id: string } };
  if (object !== undefined) {
    const found = (object.type === 'risk' || object.type === 'control') && hasObject(document, object.type, object.id);
    return found ? null : `${object.type}/${object.id}`;
  }
  if (version !== undefined && versionResolves(document, process!, version)) return null;
  // The first part that does not resolve.
  if (!processesOf(document).some((p) => p.id === process)) return `process ${process}`;
  return version === undefined ? null : `version ${version}`;
}

/** Refuses a reference that the write adds and that does not resolve (§ 4.4); stored ones are not looked at. */
function checkAdded(document: ProjectDocument, old: QualityRecord | undefined, next: QualityRecord): RecordWriteWarning[] {
  const warnings: RecordWriteWarning[] = [];
  const names = new Set(qualityFieldNames(next.type));
  const check = (field: string, type: string, has: (id: string) => boolean): void => {
    if (!names.has(field)) return;
    const ids = (value: unknown): string[] => (value === undefined ? [] : ([value].flat() as string[]));
    const before = new Set(ids(old?.[field]));
    const missing = ids(next[field]).find((id) => !before.has(id) && !has(id));
    if (missing !== undefined) refuse({ reason: 'no-reference', field, target: `${type}/${missing}` });
  };
  const object = (type: string) => (id: string): boolean => hasObject(document, type, id);
  const record = (type: RecordType) => (id: string): boolean => document.qualityRecords?.some((r) => r.type === type && r.id === id) === true;

  const before = new Set((old?.about ?? []).map(recordTargetKey));
  for (const target of next.about ?? []) {
    if (before.has(recordTargetKey(target))) continue;
    const missing = missingTarget(document, target);
    if (missing !== null) refuse({ reason: 'no-reference', field: 'about', target: missing });
    const { process, element } = target as { process?: string; element?: string };
    if (element !== undefined) warnings.push({ code: 'element-not-checked', process: process!, element });
  }
  check('auditRef', 'quality-audit', record('quality-audit'));
  check('findingRefs', 'quality-finding', record('quality-finding'));
  check('ownerRef', 'role', object('role'));
  check('evidenceRefs', 'document', object('document'));
  return warnings;
}

const findingsOf = (action: QualityRecord): readonly string[] => (action.findingRefs as readonly string[] | undefined) ?? [];

/** Refuses a write that creates a pair of an open action and a finding that is not open (§ 4.1). */
function checkPairs(document: ProjectDocument, old: QualityRecord | undefined, next: QualityRecord): void {
  const records = document.qualityRecords ?? [];
  if (next.type === 'quality-finding') {
    if (old?.state !== 'open' || next.state === 'open') return;
    const actions = records.filter((r) => r.type === 'quality-action' && r.state === 'open' && findingsOf(r).includes(next.id)).map((r) => r.id);
    if (actions.length > 0) refuse({ reason: 'open-actions', id: next.id, state: next.state, actions });
  } else if (next.type === 'quality-action' && next.state === 'open') {
    // The pairs the file already has.
    const paired = new Set(old?.state === 'open' ? findingsOf(old) : []);
    for (const id of findingsOf(next)) {
      const finding = paired.has(id) ? undefined : records.find((r) => r.type === 'quality-finding' && r.id === id);
      if (finding !== undefined && finding.state !== 'open') refuse({ reason: 'open-actions', id, state: finding.state, actions: [next.id] });
    }
  }
}

/**
 * Refuses, naming `field`, a file that this write leaves and no save would accept (§ 2.4): nested too
 * deep, or larger than a reader loads. Only unknown members can make it so.
 */
function checkHeld(entry: string, value: QualityRecord | QualitySettings, field: string): void {
  const held = entry === QUALITY_SETTINGS_FILE ? isQualitySettings(value) : isQualityRecord(value);
  if (!held || new TextEncoder().encode(qualityFileText(entry, value)).length > QUALITY_FILE_BYTES) refuse({ reason: 'invalid', field });
}

/** A copy of an object or list the caller gives, as a file would hold it: the result shares nothing with it. */
function copied(field: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  try {
    return JSON.parse(JSON.stringify(value)) as unknown;
  } catch {
    return refuse({ reason: 'invalid', field });
  }
}

/** What a write gives, over `old` or over the start of a new record: checked and tidied. */
function written(document: ProjectDocument, type: RecordType, id: string, old: QualityRecord | undefined, fields: QualityFields, today: string) {
  const settable = new Set(qualityFieldNames(type).filter((name) => !['formatVersion', 'type', 'id'].includes(name)));
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) refuse({ reason: 'invalid', field: 'fields' });
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
  const given = Object.fromEntries(entries.map(([name, value]) => [name, copied(name, value)])) as Fields;
  const other = Object.keys(given).find((name) => !settable.has(name));
  if (other !== undefined) refuse({ reason: 'invalid', field: other });

  const merged: Fields = { ...(old ?? { formatVersion: 1, type, id, state: QUALITY_STATES[type][0] }) };
  for (const [name, value] of Object.entries(given)) {
    if (value === null) delete merged[name];
    else merged[name] = value;
  }
  const bad = badQualityField(merged, type);
  if (bad !== null) refuse({ reason: 'invalid', field: bad });
  // Every `invalid` goes before `transition` (§ 9.2), those of the dates included.
  applyDates(type, old, given, merged, today);
  if (old !== undefined && Object.hasOwn(given, 'state') && !NEXT[type][old.state]!.includes(merged.state as string)) {
    refuse({ reason: 'transition', type, from: old.state, to: merged.state as string });
  }

  const next = tidyQualityRecord(merged as unknown as QualityRecord);
  checkHeld(qualityRecordPath(next), next, Object.keys(given)[0] ?? 'about');
  const warnings = checkAdded(document, old, next);
  checkPairs(document, old, next);
  return { next, warnings };
}

/** The switch must be readable (§ 3.2). */
function checkSettings(document: ProjectDocument): void {
  if (document.problems?.some((p) => p.file === QUALITY_SETTINGS_FILE) === true) refuse({ reason: 'settings-unreadable' });
}

/** The first two checks of every write of a record (§ 9.2). */
function checkWritable(document: ProjectDocument): void {
  checkSettings(document);
  if (!qualityEnabled(document)) refuse({ reason: 'off' });
}

function checkToday(today: string): void {
  if (!isDate(today)) throw new RangeError(`"today" must be a date (YYYY-MM-DD), not ${JSON.stringify(today)}.`);
}

/** The stored record of `key`, which must be loaded. */
function stored(document: ProjectDocument, { type, id }: RecordKey): QualityRecord {
  if (QUALITY_DIRS.has(type)) {
    const file = qualityRecordPath({ type, id });
    if (document.problems?.some((p) => p.file === file) === true) refuse({ reason: 'unreadable', file });
  }
  return document.qualityRecords?.find((r) => r.type === type && r.id === id) ?? refuse({ reason: 'no-record', id });
}

const keyOf = ({ type, id }: RecordKey): string => `${type}/${id}`;

/**
 * Turns the quality records of the repository on or off (§ 3.2). On makes it version 3. Off deletes
 * nothing, and off a repository that is off already, with a switch or without one, changes nothing.
 */
export function setQualityEnabled(document: ProjectDocument, enabled: boolean): ProjectDocument {
  checkSettings(document);
  if (typeof enabled !== 'boolean') refuse({ reason: 'invalid', field: 'enabled' });
  if (qualityEnabled(document) === enabled) return document;
  const quality: QualitySettings = { ...document.quality, formatVersion: 1, enabled };
  checkHeld(QUALITY_SETTINGS_FILE, quality, 'enabled');
  return asVersion3({ ...document, quality });
}

/** Creates a record, in its pending state unless another is given, with the dates that state needs (§ 4). */
export function createQualityRecord(
  document: ProjectDocument,
  type: RecordType,
  fields: QualityFields,
  options: { readonly today: string },
): RecordResult & { readonly id: string } {
  checkToday(options.today);
  checkWritable(document);
  if (!QUALITY_DIRS.has(type)) refuse({ reason: 'invalid', field: 'type' });
  // The record files by entry, with their names: the loaded ones, and the excluded ones, which `problems` names.
  const files = new Map<string, string>((document.qualityRecords ?? []).map((r) => [qualityRecordPath(r), r.id]));
  for (const { file } of document.problems ?? []) {
    const entry = file === undefined ? null : qualityRecordEntry(file);
    if (entry !== null) files.set(file!, entry.name);
  }
  const id = newQualityId(type, files.values());
  const { next, warnings } = written(document, type, id, undefined, fields, options.today);
  if (files.size >= MAX_RECORDS) refuse({ reason: 'limit', limit: MAX_RECORDS });
  return { document: withQualityRecords(document, [...(document.qualityRecords ?? []), next]), id, changed: [keyOf(next)], warnings };
}

/** Changes a record: a field left out stays, `null` removes an optional one, and `state` is a transition (§ 4.1). */
export function updateQualityRecord(
  document: ProjectDocument,
  key: RecordKey,
  change: QualityFields,
  options: { readonly today: string },
): RecordResult {
  checkToday(options.today);
  checkWritable(document);
  const old = stored(document, key);
  const { next, warnings } = written(document, old.type, old.id, old, change, options.today);
  const path = qualityRecordPath(old);
  if (qualityFileText(path, next) === qualityFileText(path, old)) return { document, changed: [], warnings };
  const records = document.qualityRecords!.map((r) => (r === old ? next : r));
  return { document: withQualityRecords(document, records), changed: [keyOf(next)], warnings };
}

/**
 * Deletes a record. One that others name is refused (`in-use`) unless `removeReferences`: then they
 * lose that reference and stay (§ 4.4).
 */
export function deleteQualityRecord(document: ProjectDocument, key: RecordKey, options: { readonly removeReferences?: boolean } = {}): RecordResult {
  checkWritable(document);
  const gone = stored(document, key);
  const others = document.qualityRecords!.filter((r) => r !== gone);
  /** `record` without its reference to the deleted one, or `record` itself when it has none. */
  const without = (record: QualityRecord): QualityRecord => {
    if (gone.type === 'quality-audit' && record.type === 'quality-finding' && record.auditRef === gone.id) {
      const { auditRef: _auditRef, ...rest } = record;
      return tidyQualityRecord(rest as QualityRecord);
    }
    if (gone.type === 'quality-finding' && record.type === 'quality-action' && findingsOf(record).includes(gone.id)) {
      return tidyQualityRecord({ ...record, findingRefs: findingsOf(record).filter((id) => id !== gone.id) });
    }
    return record;
  };
  const records = others.map(without);
  const users = records.filter((record, i) => record !== others[i]);
  if (users.length > 0 && options.removeReferences !== true) refuse({ reason: 'in-use', id: gone.id, uses: users.map((r) => r.id) });
  for (const user of users) checkHeld(qualityRecordPath(user), user, gone.type === 'quality-audit' ? 'auditRef' : 'findingRefs');
  return { document: withQualityRecords(document, records), changed: [gone, ...users].map(keyOf), warnings: [] };
}
