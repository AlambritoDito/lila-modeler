/**
 * The quality records of the Hotel (#1291, `docs/QUALITY_RECORDS.md` § 2.3): the switch on, two
 * audits, two findings (one with the id `constructor`, about the elements `__proto__` and `toString`)
 * and three actions, the catalog objects they name, and one file per rule of § 2.4. Synthetic
 * (`docs/EXAMPLES_POLICY.md`): invented names, no coursework.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';
import { compareCatalogObjects, encodeLila, type CatalogObject, type ProjectDocument, type QualityRecord, type QualitySettings } from '../../../src/project/index.js';
import { AUDITOR, RECEPTIONIST, SHIFT_SUPERVISOR } from './hotel.js';
import { hotelPoolsRepository } from './hotel-pools.js';
import { NIGHT_AUDIT, RECONCILIATION, RISK_OBJECTS } from './risk-hotel.js';

export const CHECK_IN = 'process-h1chk1n0a2b3';
export const BILLING = 'process-h2b1ll1ng4c5';
export const SAVED_VERSION = 'version-4k9w2m7q1z8c';
export const PHOTO = 'document-h0ph0t000001';
export const AUDIT_DONE = 'quality-audit-4k9w2m7q1z8c';
export const AUDIT_PLANNED = 'quality-audit-0p1an0000001';
export const FINDING = 'quality-finding-b7x1n5t9c3ld';
/** A finding whose id is a member of `Object.prototype`. */
export const FINDING_KEYS = 'constructor';
export const ACTION_VERIFIED = 'quality-action-p2w8k4r6y0mj';
export const ACTION_OVERDUE = 'quality-action-0verdue00001';
export const ACTION_DONE = 'quality-action-d0ne00000001';
export const SWITCH_ENTRY = 'records/quality.json';

export const PHOTO_OBJECT: CatalogObject = { type: 'document', id: PHOTO, name: 'Photo of the check-in form', revision: 1 };

/** Sorted by type, then id. The fields are in the order of § 2.2. */
export const QUALITY_RECORDS: readonly QualityRecord[] = [
  {
    formatVersion: 1, type: 'quality-action', id: ACTION_OVERDUE, name: 'Add a second reader of the night log', state: 'open', kind: 'preventive',
    about: [{ object: { type: 'control', id: RECONCILIATION } }], ownerRef: SHIFT_SUPERVISOR, dueOn: '2026-12-31',
  },
  {
    formatVersion: 1, type: 'quality-action', id: ACTION_DONE, name: 'Photograph the printed form', state: 'done', kind: 'corrective',
    findingRefs: [FINDING], ownerRef: RECEPTIONIST, evidenceRefs: [PHOTO], dueOn: '2026-12-12', doneOn: '2026-12-15',
  },
  {
    formatVersion: 1, type: 'quality-action', id: ACTION_VERIFIED, name: 'Print the form when the booking is made', state: 'verified', kind: 'corrective',
    findingRefs: [FINDING], ownerRef: SHIFT_SUPERVISOR, dueOn: '2026-12-10', doneOn: '2026-12-08', verifiedOn: '2026-12-20', effective: true,
  },
  {
    formatVersion: 1, type: 'quality-audit', id: AUDIT_PLANNED, name: 'Billing, spring round', state: 'planned',
    about: [{ process: BILLING }], ownerRef: AUDITOR, dueOn: '2027-03-01',
  },
  {
    formatVersion: 1, type: 'quality-audit', id: AUDIT_DONE, name: 'Front desk, autumn round', state: 'done',
    about: [{ process: CHECK_IN, version: SAVED_VERSION }], ownerRef: AUDITOR, dueOn: '2026-11-20', doneOn: '2026-11-24',
  },
  {
    formatVersion: 1, type: 'quality-finding', id: FINDING_KEYS, name: 'Keys handed over before payment', state: 'open', kind: 'observation',
    about: [{ process: CHECK_IN, element: '__proto__' }, { process: CHECK_IN, element: 'toString' }], ownerRef: SHIFT_SUPERVISOR, dueOn: '2026-12-15',
  },
  {
    formatVersion: 1, type: 'quality-finding', id: FINDING, name: 'Identity not checked for late arrivals', state: 'open', kind: 'nonconformity',
    description: 'In 3 of 20 late arrivals the check-in form has no document number.',
    cause: 'The night shift checks guests in before the form is printed.',
    about: [{ process: CHECK_IN, version: SAVED_VERSION, element: 'Task_Verify' }, { object: { type: 'control', id: RECONCILIATION } }],
    auditRef: AUDIT_DONE, ownerRef: SHIFT_SUPERVISOR, evidenceRefs: [NIGHT_AUDIT], foundOn: '2026-11-24', dueOn: '2027-01-31',
  },
];

export const SWITCH_ON: QualitySettings = { formatVersion: 1, enabled: true };

export const entryOf = (type: string, id: string): string => `records/${type}/${id}.json`;
/** A file as § 2.2 writes it. Not the writer under test: the values above are already in its order. */
export const fileText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** The eight files: entry name and text, by name. */
export const QUALITY_FILES: Readonly<Record<string, string>> = Object.fromEntries([
  ...QUALITY_RECORDS.map((record) => [entryOf(record.type, record.id), fileText(record)]),
  [SWITCH_ENTRY, fileText(SWITCH_ON)],
]) as Record<string, string>;

/** `document` with what the records name, and with them; the switch is on. */
export function withQuality(document: ProjectDocument): ProjectDocument {
  return { ...withoutQuality(document), quality: SWITCH_ON, qualityRecords: QUALITY_RECORDS };
}

/** The document of `withQuality` without the switch and the records: the same catalog. */
export function withoutQuality(document: ProjectDocument): ProjectDocument {
  return { ...document, catalog: [...(document.catalog ?? []), ...RISK_OBJECTS, PHOTO_OBJECT].sort(compareCatalogObjects) };
}

export function qualityHotel(): ProjectDocument {
  return withQuality(hotelPoolsRepository());
}

/** The archive of the hotel without records, with `files` added as they are, not through the writer. */
export function hotelArchive(files: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  const entries = new Map<string, Uint8Array>(Object.entries(unzipSync(encodeLila(withoutQuality(hotelPoolsRepository())))));
  for (const [name, content] of Object.entries(files)) entries.set(name, typeof content === 'string' ? strToU8(content) : content);
  return zipSync(Object.fromEntries(entries));
}

const record = (id: string): QualityRecord => QUALITY_RECORDS.find((r) => r.id === id)!;
const AUDIT = record(AUDIT_DONE);
const FOUND = record(FINDING);
const ACTION = record(ACTION_VERIFIED);
const AUDIT_ENTRY = entryOf(AUDIT.type, AUDIT.id);
const NAME_RULE = 'the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).';
/** `count` lists inside one another. */
export const nested = (count: number): string => `${'['.repeat(count)}${']'.repeat(count)}`;
/** The text of `base` with an unknown field that holds `json`. */
export const withField = (base: QualityRecord, json: string): string => `${JSON.stringify(base).slice(0, -1)},"later":${json}}`;
/** `[what, entry, content, detail]` for `base` with `change`, whose field `field` is not valid. */
const fault = (what: string, base: QualityRecord, change: Record<string, unknown>, field: string): readonly [string, string, string, string] =>
  [what, entryOf(base.type, base.id), fileText({ ...base, ...change }), `"${field}" is not valid.`];
const targets = (count: number): unknown[] => Array.from({ length: count }, (_, i) => ({ process: CHECK_IN, element: `Task_${i}` }));
const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => `document-${i}`);

/**
 * `[what, entry, content, detail]`: every rule of § 2.4 in its order, then one fault per field of § 2.2.
 * A detail of `null` is the parser's own message.
 */
export const EXCLUDED_QUALITY: readonly (readonly [string, string, string | Uint8Array, string | null])[] = [
  ['1,048,577 bytes', AUDIT_ENTRY, `${JSON.stringify(AUDIT)}${' '.repeat(1_048_577 - JSON.stringify(AUDIT).length)}`, 'the file is larger than 1 MiB.'],
  ['1,048,577 bytes that are not JSON', AUDIT_ENTRY, '{'.repeat(1_048_577), 'the file is larger than 1 MiB.'],
  ['not UTF-8', AUDIT_ENTRY, Uint8Array.of(...strToU8('{"a":"'), 0xff, ...strToU8('"}')), null],
  ['not JSON', AUDIT_ENTRY, '{not json', null],
  ['conflict marks', AUDIT_ENTRY, `<<<<<<< HEAD\n${fileText(AUDIT)}`, null],
  ['a list', AUDIT_ENTRY, '[]', 'the content is not a JSON object.'],
  ['null', AUDIT_ENTRY, 'null', 'the content is not a JSON object.'],
  ['an unknown field nested 5,000 deep', AUDIT_ENTRY, withField(AUDIT, nested(5000)), 'the content is nested more than 64 levels deep.'],
  ['one of more than a million characters, nested past the bounds of any other file', AUDIT_ENTRY, `${withField(AUDIT, nested(5000))}${' '.repeat(1_010_000)}`, 'the content is nested more than 64 levels deep.'],
  ['an unknown field nested 64 deep', AUDIT_ENTRY, withField(AUDIT, nested(64)), 'the content is nested more than 64 levels deep.'],
  ['the file name __proto__', entryOf('quality-audit', '__proto__'), fileText(AUDIT), NAME_RULE],
  ['a file name with a capital', entryOf('quality-audit', 'Quality-1'), fileText({ ...AUDIT, formatVersion: 2 }), NAME_RULE],
  ['no file name', entryOf('quality-audit', ''), fileText(AUDIT), NAME_RULE],
  ['formatVersion 2', AUDIT_ENTRY, fileText({ ...AUDIT, formatVersion: 2, name: 7 }), '"formatVersion" 2 is not understood by this version.'],
  ['formatVersion as text', AUDIT_ENTRY, fileText({ ...AUDIT, formatVersion: '1' }), '"formatVersion" "1" is not understood by this version.'],
  fault('no formatVersion', AUDIT, { formatVersion: undefined }, 'formatVersion'),
  fault('the type of another folder', AUDIT, { type: 'quality-finding' }, 'type'),
  fault('the id of another file', AUDIT, { id: AUDIT_PLANNED, name: '' }, 'id'),
  fault('an id with a capital', AUDIT, { id: 'Quality-1' }, 'id'),
  fault('no name', AUDIT, { name: undefined }, 'name'),
  fault('a name of 201 code points', AUDIT, { name: '𝒳'.repeat(201) }, 'name'),
  fault('a name of spaces', AUDIT, { name: '   ' }, 'name'),
  fault('a name of two lines', AUDIT, { name: 'a\nb' }, 'name'),
  fault('no state', AUDIT, { state: undefined }, 'state'),
  fault('the state of another type', AUDIT, { state: 'verified' }, 'state'),
  fault('no kind', FOUND, { kind: undefined }, 'kind'),
  fault('the kind of an action on a finding', FOUND, { kind: 'corrective' }, 'kind'),
  fault('the kind of a finding on an action', ACTION, { kind: 'observation' }, 'kind'),
  fault('a description of 4,001 characters', AUDIT, { description: 'x'.repeat(4001) }, 'description'),
  fault('a description with a control character', AUDIT, { description: 'a\u0007b' }, 'description'),
  fault('a cause that is null', FOUND, { cause: null }, 'cause'),
  fault('about is not a list', AUDIT, { about: {} }, 'about'),
  fault('about of 51 entries', AUDIT, { about: targets(51) }, 'about'),
  fault('about with process and object', AUDIT, { about: [{ process: CHECK_IN, object: { type: 'risk', id: 'constructor' } }] }, 'about'),
  fault('about with neither', AUDIT, { about: [{ element: 'Task_Verify' }] }, 'about'),
  fault('about an element of 201 code points', AUDIT, { about: [{ process: CHECK_IN, element: '𝒳'.repeat(201) }] }, 'about'),
  fault('about an empty element', AUDIT, { about: [{ process: CHECK_IN, element: '' }] }, 'about'),
  fault('about an element of an object', AUDIT, { about: [{ object: { type: 'risk', id: 'constructor' }, element: 'Task_Verify' }] }, 'about'),
  fault('about a version that is not an id', AUDIT, { about: [{ process: CHECK_IN, version: '1.0' }] }, 'about'),
  fault('about an object without id', AUDIT, { about: [{ object: { type: 'risk' } }] }, 'about'),
  fault('about an object with a bad type', AUDIT, { about: [{ object: { type: 'Risk', id: 'constructor' } }] }, 'about'),
  fault('an auditRef that is not an id', FOUND, { auditRef: '../x' }, 'auditRef'),
  fault('findingRefs of 51 ids', ACTION, { findingRefs: ids(51) }, 'findingRefs'),
  fault('findingRefs with a number', ACTION, { findingRefs: [1] }, 'findingRefs'),
  fault('an ownerRef that is not an id', AUDIT, { ownerRef: 'Night shift' }, 'ownerRef'),
  fault('evidenceRefs as text', AUDIT, { evidenceRefs: NIGHT_AUDIT }, 'evidenceRefs'),
  fault('evidenceRefs of 51 ids', AUDIT, { evidenceRefs: ids(51) }, 'evidenceRefs'),
  fault('foundOn a day that does not exist', FOUND, { foundOn: '2026-02-30' }, 'foundOn'),
  fault('dueOn with a time', AUDIT, { dueOn: '2026-11-20T00:00:00Z' }, 'dueOn'),
  fault('doneOn that is empty', AUDIT, { doneOn: '' }, 'doneOn'),
  fault('closedOn that is a number', FOUND, { closedOn: 20261124 }, 'closedOn'),
  fault('verifiedOn that is null', ACTION, { verifiedOn: null }, 'verifiedOn'),
  fault('effective as text', ACTION, { effective: 'yes' }, 'effective'),
  fault('two faults: the first in the order of the table', AUDIT, { doneOn: 'later', state: 'open' }, 'state'),
];
