/**
 * The writes of the quality records (#1292, `docs/QUALITY_RECORDS.md` §§ 3.2, 4, 5.1, 9.2): the switch,
 * create, update and delete. The files they end up in: `quality.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createQualityRecord,
  decodeLilaArchive,
  deleteQualityRecord,
  encodeLila,
  formatVersionOf,
  newCatalogId,
  QUALITY_STATES,
  RecordError,
  recordProblemText,
  recordWarningText,
  setQualityEnabled,
  updateQualityRecord,
  upgradesToVersion3,
  type ProjectDocument,
  type QualityFields,
  type QualityRecord,
  type RecordProblem,
  type RecordType,
  type VersionCard,
} from '../../src/project/index.js';
import { RECEPTIONIST } from './fixtures/hotel.js';
import {
  ACTION_DONE,
  ACTION_OVERDUE,
  ACTION_VERIFIED,
  BILLING,
  AUDIT_DONE,
  AUDIT_PLANNED,
  CHECK_IN,
  entryOf,
  FINDING,
  FINDING_KEYS,
  hotelArchive,
  PHOTO,
  QUALITY_FILES,
  QUALITY_RECORDS,
  qualityHotel,
  SAVED_VERSION,
  SWITCH_ENTRY,
  withoutQuality,
} from './fixtures/quality-hotel.js';
import { hotelPoolsRepository } from './fixtures/hotel-pools.js';

const TODAY = '2027-01-05';
const AT = { today: TODAY };
const MISSING = 'thing-000000000000';

afterEach(() => vi.restoreAllMocks());

/** The fixture with a system and a person in its catalog. */
function hotel(): ProjectDocument {
  const document = qualityHotel();
  return {
    ...document,
    catalog: [...document.catalog!, { type: 'system', id: 'system-000000000001', name: 'Booking system', revision: 1 }, { type: 'person', id: 'person-000000000001', name: 'Sample person', revision: 1 }],
  };
}

const idOf = (record: { type: string; id: string }): string => `${record.type}/${record.id}`;
const find = (document: ProjectDocument, id: string): QualityRecord => document.qualityRecords!.find((r) => r.id === id)!;
const typeOf = (id: string): RecordType => QUALITY_RECORDS.find((r) => r.id === id)!.type;
const update = (document: ProjectDocument, id: string, change: QualityFields, today = TODAY) =>
  updateQualityRecord(document, { type: find(document, id)?.type ?? typeOf(id), id }, change, { today });
const remove = (document: ProjectDocument, id: string, removeReferences?: boolean) =>
  deleteQualityRecord(document, { type: find(document, id)?.type ?? typeOf(id), id }, removeReferences === undefined ? {} : { removeReferences });
/** A finding or action of the fields a type cannot do without. */
const create = (document: ProjectDocument, type: RecordType, fields: QualityFields = {}) =>
  createQualityRecord(document, type, { name: 'New', ...(type === 'quality-finding' ? { kind: 'observation' } : type === 'quality-action' ? { kind: 'corrective' } : {}), ...fields }, AT);
/** `document` with `record` as a file holds it, whether a write would accept it or not. */
const put = (document: ProjectDocument, id: string, fields: Record<string, unknown>): ProjectDocument => ({
  ...document,
  qualityRecords: document.qualityRecords!.map((r) => (r.id === id ? ({ ...r, ...fields } as QualityRecord) : r)),
});

/** The problem of a refused write, which left `document` as it was. */
function refusal(document: ProjectDocument, write: (document: ProjectDocument) => unknown): RecordProblem {
  const before = structuredClone(document);
  try {
    write(document);
  } catch (error) {
    expect(error).toBeInstanceOf(RecordError);
    expect((error as RecordError).code).toBe('LILA-RECORD');
    expect(document).toEqual(before);
    return (error as RecordError).problem;
  }
  throw new Error('not refused');
}
const text = (document: ProjectDocument, write: (document: ProjectDocument) => unknown): string => recordProblemText(refusal(document, write));
const invalid = (field: string): string => `E-REGISTRO: "${field}" is not valid.`;

describe('transitions (§ 4.1)', () => {
  const ALLOWED: readonly string[] = [
    'quality-audit planned done', 'quality-audit planned cancelled', 'quality-audit done planned', 'quality-audit cancelled planned',
    'quality-finding open closed', 'quality-finding open dismissed', 'quality-finding closed open', 'quality-finding dismissed open',
    'quality-action open done', 'quality-action open cancelled', 'quality-action done verified', 'quality-action done open',
    'quality-action verified open', 'quality-action cancelled open',
  ];
  const pairs = (Object.keys(QUALITY_STATES) as RecordType[]).flatMap((type) =>
    QUALITY_STATES[type]!.flatMap((from) => QUALITY_STATES[type]!.map((to) => [type, from, to] as const)),
  );
  const effective = (state: string): QualityFields => (state === 'verified' ? { effective: true } : {});

  it('has 14 accepted and 20 refused ordered pairs', () => {
    expect([ALLOWED.length, pairs.length]).toEqual([14, 34]);
  });

  it.each(pairs)('%s: %s to %s', (type, from, to) => {
    const made = create(hotel(), type, { state: from, ...effective(from) });
    const change = (document: ProjectDocument) => update(document, made.id, { state: to, ...effective(to) });
    if (ALLOWED.includes(`${type} ${from} ${to}`)) expect(find(change(made.document).document, made.id).state).toBe(to);
    else expect(text(made.document, change)).toBe(`E-REGISTRO: ${type} cannot go from ${from} to ${to}.`);
  });

  it('reopening removes the dates of the state and `effective`', () => {
    const next = update(hotel(), ACTION_VERIFIED, { state: 'open' }).document;
    const { doneOn: _done, verifiedOn: _verified, effective: _effective, ...rest } = QUALITY_RECORDS.find((r) => r.id === ACTION_VERIFIED)!;
    expect(find(next, ACTION_VERIFIED)).toEqual({ ...rest, state: 'open' });
  });
});

describe('create', () => {
  it('starts pending, gives an id of its type, and keeps the records sorted', () => {
    const result = create(hotel(), 'quality-finding', { name: '  Late keys  ', description: 'a\r\nb', cause: '  ', evidenceRefs: [PHOTO, PHOTO] });
    expect(result.id).toMatch(/^quality-finding-[0-9a-z]{12}$/);
    expect(result.changed).toEqual([`quality-finding/${result.id}`]);
    expect(result.warnings).toEqual([]);
    expect(find(result.document, result.id)).toEqual({ formatVersion: 1, type: 'quality-finding', id: result.id, name: 'Late keys', state: 'open', kind: 'observation', description: 'a\nb', evidenceRefs: [PHOTO] });
    const ids = result.document.qualityRecords!.map((r) => idOf(r));
    expect(ids).toEqual([...ids].sort());
  });

  it('does not take the name of an excluded file of another folder', () => {
    let next = 0;
    // Zeros for the first id drawn, ones for the second.
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((bytes: Uint8Array) => bytes.fill(next)) as never);
    const taken = newCatalogId('quality-finding');
    const document = { ...hotel(), problems: [{ file: entryOf('quality-audit', taken), message: 'x' }] };
    vi.mocked(globalThis.crypto.getRandomValues).mockImplementation(((bytes: Uint8Array) => bytes.fill(next++)) as never);
    const { id } = create(document, 'quality-finding');
    expect(id).not.toBe(taken);
    expect(id).toMatch(/^quality-finding-[0-9a-z]{12}$/);
  });

  it('takes the dates its state needs', () => {
    const made = create(hotel(), 'quality-action', { state: 'verified', effective: false });
    expect(find(made.document, made.id)).toMatchObject({ doneOn: TODAY, verifiedOn: TODAY, effective: false });
    const past = create(hotel(), 'quality-action', { state: 'verified', effective: true, verifiedOn: '2027-01-02' });
    expect(find(past.document, past.id)).toMatchObject({ doneOn: '2027-01-02', verifiedOn: '2027-01-02' });
  });

  it('refuses a field that is not one of the type, or not valid', () => {
    for (const [type, fields, field] of [
      ['quality-audit', { cause: 'x' }, 'cause'],
      ['quality-audit', { id: 'mine' } as QualityFields, 'id'],
      ['quality-audit', { name: ' ' }, 'name'],
      ['quality-finding', { kind: 'corrective' }, 'kind'],
      ['quality-action', { state: 'closed' }, 'state'],
      ['quality-action', { dueOn: '2027-02-30' }, 'dueOn'],
      ['quality-audit', { closedOn: TODAY }, 'closedOn'],
      ['quality-audit', { doneOn: TODAY }, 'doneOn'],
    ] as const) {
      expect(text(hotel(), (d) => create(d, type, fields))).toBe(invalid(field));
    }
    expect(text(hotel(), (d) => createQualityRecord(d, 'quality-thing' as RecordType, { name: 'x' }, AT))).toBe(invalid('type'));
    expect(() => createQualityRecord(hotel(), 'quality-audit', { name: 'x' }, { today: 'soon' })).toThrow(RangeError);
  });
});

describe('dates (§ 4.2)', () => {
  it('`verified` needs `effective`', () => {
    expect(text(hotel(), (d) => update(d, ACTION_DONE, { state: 'verified' }))).toBe(invalid('effective'));
  });

  it('`done` takes today, `verified` keeps `doneOn`', () => {
    const done = update(hotel(), ACTION_OVERDUE, { state: 'done' }).document;
    expect(find(done, ACTION_OVERDUE).doneOn).toBe(TODAY);
    const verified = update(done, ACTION_OVERDUE, { state: 'verified', effective: true }, '2027-01-09').document;
    expect(find(verified, ACTION_OVERDUE)).toMatchObject({ doneOn: TODAY, verifiedOn: '2027-01-09' });
  });

  it('refuses a given date after today, or out of order, and accepts a past `dueOn`', () => {
    expect(text(hotel(), (d) => update(d, ACTION_OVERDUE, { state: 'done', doneOn: '2027-01-06' }))).toBe(invalid('doneOn'));
    expect(text(hotel(), (d) => update(d, ACTION_OVERDUE, { foundOn: TODAY }))).toBe(invalid('foundOn'));
    expect(text(hotel(), (d) => update(d, FINDING, { foundOn: '2027-01-06' }))).toBe(invalid('foundOn'));
    expect(text(hotel(), (d) => create(d, 'quality-action', { state: 'verified', effective: true, doneOn: TODAY, verifiedOn: '2027-01-04' }))).toBe(invalid('verifiedOn'));
    expect(text(hotel(), (d) => update(d, ACTION_VERIFIED, { doneOn: '2026-12-21' }))).toBe(invalid('doneOn'));
    expect(text(hotel(), (d) => update(d, ACTION_VERIFIED, { verifiedOn: '2026-12-01' }))).toBe(invalid('verifiedOn'));
    expect(find(update(hotel(), ACTION_OVERDUE, { dueOn: '2020-01-01' }).document, ACTION_OVERDUE).dueOn).toBe('2020-01-01');
  });

  it('a stored `foundOn` given again is not checked by a transition, for every state keeps it', () => {
    const document = put(hotel(), FINDING, { foundOn: '2027-01-06' });
    const next = update(document, FINDING, { state: 'closed', foundOn: '2027-01-06' }).document;
    expect(find(next, FINDING)).toMatchObject({ foundOn: '2027-01-06', closedOn: '2027-01-06' });
  });

  it('reopening refuses the stored values it removes when they are given', () => {
    expect(text(hotel(), (d) => update(d, ACTION_DONE, { state: 'open', doneOn: '2026-12-15' }))).toBe(invalid('doneOn'));
    expect(text(hotel(), (d) => update(d, ACTION_VERIFIED, { state: 'open', effective: true }))).toBe(invalid('effective'));
  });

  it('names the second date of a pair when both are given', () => {
    expect(text(hotel(), (d) => update(d, ACTION_VERIFIED, { doneOn: '2026-12-25', verifiedOn: '2026-12-20' }))).toBe(invalid('verifiedOn'));
  });

  it('a default is the other date of the pair when a later one is stored', () => {
    const action = update(put(hotel(), ACTION_DONE, { doneOn: '2027-01-06' }), ACTION_DONE, { state: 'verified', effective: true }).document;
    expect(find(action, ACTION_DONE).verifiedOn).toBe('2027-01-06');
    // Given again as stored, it is not a change.
    expect(update(put(hotel(), ACTION_DONE, { doneOn: '2027-01-06' }), ACTION_DONE, { state: 'verified', effective: true, doneOn: '2027-01-06' }).document).toEqual(action);
    const finding = put(hotel(), FINDING, { foundOn: '2027-01-06' });
    expect(find(update(finding, FINDING, { state: 'closed' }).document, FINDING).closedOn).toBe('2027-01-06');
  });

  it('without a transition, a required value is not removed and one not accepted is not given', () => {
    expect(text(hotel(), (d) => update(d, ACTION_DONE, { doneOn: null }))).toBe(invalid('doneOn'));
    expect(text(hotel(), (d) => update(d, ACTION_OVERDUE, { doneOn: TODAY }))).toBe(invalid('doneOn'));
    expect(find(update(hotel(), ACTION_DONE, { doneOn: '2026-12-01' }).document, ACTION_DONE).doneOn).toBe('2026-12-01');
    const odd = put(hotel(), ACTION_OVERDUE, { doneOn: '2026-12-01' });
    expect(find(update(odd, ACTION_OVERDUE, { doneOn: null }).document, ACTION_OVERDUE)).not.toHaveProperty('doneOn');
    // A form that gives back what it read changes nothing.
    expect(update(odd, ACTION_OVERDUE, { doneOn: '2026-12-01' })).toMatchObject({ changed: [] });
  });

  it('a file that breaks the order or holds a date of another state is renamed, and corrected a field at a time', () => {
    let document = put(hotel(), ACTION_VERIFIED, { verifiedOn: '2026-12-01' });
    document = put(document, ACTION_OVERDUE, { verifiedOn: '2026-12-01' });
    for (const id of [ACTION_VERIFIED, ACTION_OVERDUE]) expect(find(update(document, id, { name: 'Renamed' }).document, id).name).toBe('Renamed');
    expect(find(update(document, ACTION_VERIFIED, { verifiedOn: '2026-12-09' }).document, ACTION_VERIFIED).verifiedOn).toBe('2026-12-09');
    expect(find(update(document, ACTION_OVERDUE, { verifiedOn: null }).document, ACTION_OVERDUE)).not.toHaveProperty('verifiedOn');
  });

  it('a change that changes nothing returns the input', () => {
    const document = hotel();
    const result = update(document, ACTION_DONE, { name: ' Photograph the printed form ', findingRefs: [FINDING, FINDING] });
    expect(result).toEqual({ document, changed: [], warnings: [] });
    expect(result.document).toBe(document);
  });
});

describe('a finding and its open actions (§ 4.1)', () => {
  const sentence = (finding: string, state: string, actions: string) => `E-REGISTRO: the finding ${finding} cannot be ${state} while these actions are open: ${actions}.`;
  const closed = () => update(hotel(), FINDING, { state: 'closed' }).document;

  it('closes with a done action that is not verified, and no write adds a pair then', () => {
    expect(text(closed(), (d) => update(d, ACTION_DONE, { state: 'open' }))).toBe(sentence(FINDING, 'closed', ACTION_DONE));
    expect(text(closed(), (d) => update(d, ACTION_OVERDUE, { findingRefs: [FINDING] }))).toBe(sentence(FINDING, 'closed', ACTION_OVERDUE));
    const problem = refusal(closed(), (d) => create(d, 'quality-action', { findingRefs: [FINDING] }));
    expect(problem).toMatchObject({ reason: 'open-actions', id: FINDING, state: 'closed', actions: [expect.stringMatching(/^quality-action-/)] });
  });

  it('is not dismissed while an action is open', () => {
    const made = create(hotel(), 'quality-action', { findingRefs: [FINDING_KEYS] });
    expect(text(made.document, (d) => update(d, FINDING_KEYS, { state: 'dismissed' }))).toBe(sentence(FINDING_KEYS, 'dismissed', made.id));
  });

  it('a pair the file already has refuses no write of it', () => {
    const paired = put(closed(), ACTION_DONE, { state: 'open', doneOn: undefined });
    expect(update(paired, FINDING, { name: 'Renamed' }).changed).toEqual([`quality-finding/${FINDING}`]);
    expect(update(paired, ACTION_DONE, { name: 'Renamed' }).changed).toEqual([`quality-action/${ACTION_DONE}`]);
    expect(update(paired, ACTION_DONE, { state: 'done' }).changed).toHaveLength(1);
    expect(update(paired, ACTION_DONE, { findingRefs: null }).changed).toHaveLength(1);
  });

  it('names the first 20 actions, then how many more', () => {
    let document = hotel();
    for (let i = 0; i < 25; i++) document = create(document, 'quality-action', { findingRefs: [FINDING_KEYS] }).document;
    expect(text(document, (d) => update(d, FINDING_KEYS, { state: 'closed' }))).toMatch(/: (quality-action-\w{12}, ){20}and 5 more\.$/);
  });
});

describe('added references (§§ 4.4, 5.1)', () => {
  it.each([
    [{ ownerRef: 'person-000000000001' }, 'ownerRef', 'role/person-000000000001'],
    [{ ownerRef: MISSING }, 'ownerRef', `role/${MISSING}`],
    [{ auditRef: MISSING }, 'auditRef', `quality-audit/${MISSING}`],
    [{ auditRef: FINDING }, 'auditRef', `quality-audit/${FINDING}`],
    [{ evidenceRefs: [PHOTO, 'system-000000000001'] }, 'evidenceRefs', 'document/system-000000000001'],
    [{ about: [{ process: 'process-000000000000' }] }, 'about', 'process process-000000000000'],
    [{ about: [{ object: { type: 'system', id: 'system-000000000001' } }] }, 'about', 'system/system-000000000001'],
    [{ about: [{ object: { type: 'risk', id: MISSING } }] }, 'about', `risk/${MISSING}`],
  ] as const)('%j is refused', (change, field, target) => {
    expect(text(hotel(), (d) => update(d, FINDING, change))).toBe(`E-REGISTRO: "${field}" names ${target}, which is not in the repository.`);
  });

  it('a finding that is not there is refused in `findingRefs`', () => {
    expect(refusal(hotel(), (d) => update(d, ACTION_DONE, { findingRefs: [FINDING, AUDIT_DONE] }))).toEqual({
      reason: 'no-reference',
      field: 'findingRefs',
      target: `quality-finding/${AUDIT_DONE}`,
    });
  });

  it('a stored one that does not resolve does not block a write', () => {
    const document = put(hotel(), FINDING_KEYS, { ownerRef: MISSING, auditRef: MISSING });
    expect(find(update(document, FINDING_KEYS, { name: 'Renamed' }).document, FINDING_KEYS)).toMatchObject({ name: 'Renamed', ownerRef: MISSING });
  });

  it('an element is accepted with a warning', () => {
    const about = [...find(hotel(), FINDING_KEYS).about!, { process: CHECK_IN, element: 'Task_Gone' }, { object: { type: 'control', id: 'control-h0d41lyr3c0n' } }];
    const result = update(hotel(), FINDING_KEYS, { about, ownerRef: RECEPTIONIST, auditRef: AUDIT_PLANNED });
    expect(result.warnings).toEqual([{ code: 'element-not-checked', process: CHECK_IN, element: 'Task_Gone' }]);
    expect(recordWarningText(result.warnings[0]!)).toBe(`the element Task_Gone of process ${CHECK_IN} was not checked against its diagram.`);
    expect(find(result.document, FINDING_KEYS).about).toEqual(about);
  });
});

describe('an added version (RM-09 § 12)', () => {
  const card = (id: string, process: string): VersionCard => ({
    formatVersion: 1, type: 'process-version', id, process, processName: 'Sample', name: '1.0', createdAt: '2026-11-01T00:00:00.000Z', state: 'draft', files: [],
  });
  const OF_BILLING = 'version-000000000001';
  const OF_GONE = 'version-000000000002';
  const GONE = 'process-000000000000';
  const versioned = (): ProjectDocument => ({ ...hotel(), versions: [card(OF_BILLING, BILLING), card(OF_GONE, GONE), card(SAVED_VERSION, CHECK_IN)] });
  const add = (document: ProjectDocument, target: { process: string; version: string; element?: string }) => update(document, FINDING_KEYS, { about: [target] });

  it('is accepted with a loaded card of that process, also of one that is gone', () => {
    expect(add(versioned(), { process: CHECK_IN, version: SAVED_VERSION }).warnings).toEqual([]);
    expect(add(versioned(), { process: CHECK_IN, version: SAVED_VERSION, element: 'Task_Gone' }).warnings).toEqual([{ code: 'element-not-checked', process: CHECK_IN, element: 'Task_Gone' }]);
    expect(add(versioned(), { process: GONE, version: OF_GONE }).changed).toHaveLength(1);
  });

  it.each([
    ['of another process', { process: CHECK_IN, version: OF_BILLING }, `version ${OF_BILLING}`],
    ['that is not there', { process: CHECK_IN, version: MISSING }, `version ${MISSING}`],
    ['of a process that is not there', { process: GONE, version: MISSING }, `process ${GONE}`],
  ])('%s is refused', (_what, target, missing) => {
    expect(text(versioned(), (d) => add(d, target))).toBe(`E-REGISTRO: "about" names ${missing}, which is not in the repository.`);
  });

  it('a stored one without its card does not block another write', () => {
    expect(update(hotel(), FINDING, { name: 'Renamed' }).changed).toHaveLength(1);
  });
});

describe('delete (§ 4.4)', () => {
  it('a finding that actions name needs `removeReferences`; they lose the id and stay', () => {
    const problem = refusal(hotel(), (d) => remove(d, FINDING));
    expect(problem).toEqual({ reason: 'in-use', id: FINDING, uses: [ACTION_DONE, ACTION_VERIFIED] });
    expect(recordProblemText(problem)).toBe(`E-REGISTRO: ${FINDING} is named by 2 records: ${ACTION_DONE}, ${ACTION_VERIFIED}. Say that the reference may be removed.`);
    const result = remove(hotel(), FINDING, true);
    expect(result.changed).toEqual([`quality-finding/${FINDING}`, `quality-action/${ACTION_DONE}`, `quality-action/${ACTION_VERIFIED}`]);
    expect(find(result.document, FINDING)).toBeUndefined();
    for (const id of [ACTION_DONE, ACTION_VERIFIED]) expect(find(result.document, id)).not.toHaveProperty('findingRefs');
  });

  it('names the first 20 records, then how many more', () => {
    let document = hotel();
    for (let i = 0; i < 25; i++) document = create(document, 'quality-action', { findingRefs: [FINDING_KEYS] }).document;
    expect(text(document, (d) => remove(d, FINDING_KEYS))).toMatch(/is named by 25 records: (quality-action-\w{12}, ){20}and 5 more\. /);
  });

  it('an audit that a finding names leaves it without `auditRef`; the evidence stays in the catalog', () => {
    expect(refusal(hotel(), (d) => remove(d, AUDIT_DONE))).toMatchObject({ reason: 'in-use', uses: [FINDING] });
    const { document } = remove(hotel(), AUDIT_DONE, true);
    expect(find(document, FINDING)).not.toHaveProperty('auditRef');
    expect(document.catalog).toEqual(hotel().catalog);
  });

  it('a record nobody names is deleted, and leaves the archive it was read from', () => {
    const { document, preserved } = decodeLilaArchive(hotelArchive(QUALITY_FILES));
    const saved = decodeLilaArchive(encodeLila(remove(document, ACTION_OVERDUE).document, preserved));
    expect(saved.document.qualityRecords).toEqual(QUALITY_RECORDS.filter((r) => r.id !== ACTION_OVERDUE));
  });
});

describe('the switch (§ 3.2)', () => {
  it('on makes a version 1 project version 3; off keeps the records', () => {
    const { formatVersion: _formatVersion, catalog: _catalog, processes: _processes, process: _process, ...plain } = hotelPoolsRepository();
    const first: ProjectDocument = plain;
    expect(formatVersionOf(first)).toBe(1);
    const on = setQualityEnabled(first, true);
    expect([on.quality, on.formatVersion, upgradesToVersion3(first, on)]).toEqual([{ formatVersion: 1, enabled: true }, 3, true]);
    expect(setQualityEnabled(on, true)).toBe(on);
    const off = setQualityEnabled(hotel(), false);
    expect(off.quality).toEqual({ formatVersion: 1, enabled: false });
    expect(off.qualityRecords).toHaveLength(7);
  });

  it('off a repository that is off, with or without the file, changes nothing', () => {
    for (const document of [withoutQuality(hotelPoolsRepository()), setQualityEnabled(hotel(), false)]) expect(setQualityEnabled(document, false)).toBe(document);
  });

  it('neither with a switch that could not be read', () => {
    const { document } = decodeLilaArchive(hotelArchive({ [SWITCH_ENTRY]: '{' }));
    for (const enabled of [true, false]) expect(refusal(document, (d) => setQualityEnabled(d, enabled))).toEqual({ reason: 'settings-unreadable' });
  });

  it('off, every write of a record is refused', () => {
    const off = setQualityEnabled(hotel(), false);
    for (const write of [(d: ProjectDocument) => create(d, 'quality-audit'), (d: ProjectDocument) => update(d, FINDING, { name: 'x' }), (d: ProjectDocument) => remove(d, FINDING, true)]) {
      expect(text(off, write)).toBe('E-REGISTRO: quality records are turned off for this repository.');
    }
  });
});

describe('the order of the checks (§ 9.2)', () => {
  const excluded = entryOf('quality-audit', AUDIT_PLANNED);
  const problem = { file: excluded, message: 'x' };

  it('an excluded switch goes before an invalid field', () => {
    const document = { ...hotel(), quality: undefined, problems: [{ file: SWITCH_ENTRY, message: 'x' }] } as ProjectDocument;
    expect(refusal(document, (d) => create(d, 'quality-audit', { name: '' }))).toEqual({ reason: 'settings-unreadable' });
  });

  it('a write of an excluded record is `unreadable`, of an unknown id `no-record`', () => {
    const base = hotel();
    const document = { ...base, qualityRecords: base.qualityRecords!.filter((r) => r.id !== AUDIT_PLANNED), problems: [problem] };
    for (const write of [(d: ProjectDocument) => update(d, AUDIT_PLANNED, { name: '' }), (d: ProjectDocument) => remove(d, AUDIT_PLANNED)]) {
      expect(text(document, write)).toBe(`E-REGISTRO: ${excluded} could not be read; fix it by hand first.`);
    }
    expect(text(document, (d) => updateQualityRecord(d, { type: 'quality-audit', id: FINDING }, { name: '' }, AT))).toBe(`E-REGISTRO: there is no quality record ${FINDING}.`);
  });

  it('a field, then the transition, then the references', () => {
    expect(refusal(hotel(), (d) => update(d, FINDING, { state: 'open', name: '', ownerRef: MISSING }))).toMatchObject({ reason: 'invalid' });
    expect(refusal(hotel(), (d) => update(d, FINDING, { state: 'open', ownerRef: MISSING }))).toMatchObject({ reason: 'transition' });
    const cancelled = update(hotel(), AUDIT_PLANNED, { state: 'cancelled' }).document;
    expect(refusal(cancelled, (d) => update(d, AUDIT_PLANNED, { state: 'done', doneOn: '2027-01-06' }))).toEqual({ reason: 'invalid', field: 'doneOn' });
  });
});

describe('what no save would accept, or a caller should not give', () => {
  /** A loaded file of less than 1 MiB as written, and more once the writer indents it. */
  const compact = (value: object): string => `${JSON.stringify(value).slice(0, -1)},"later":[${Array<number>(300_000).fill(0).join()}]}`;
  const loaded = (entry: string, content: string) => decodeLilaArchive(hotelArchive({ ...QUALITY_FILES, [entry]: content }));

  it.each([
    [ACTION_DONE, FINDING, 'findingRefs'],
    [FINDING, AUDIT_DONE, 'auditRef'],
  ])('a delete that would rewrite %s past 1 MiB is refused', (user, gone, field) => {
    const record = QUALITY_RECORDS.find((r) => r.id === user)!;
    const { document, preserved } = loaded(entryOf(record.type, record.id), compact(record));
    expect(() => encodeLila(document, preserved)).not.toThrow();
    expect(refusal(document, (d) => remove(d, gone, true))).toEqual({ reason: 'invalid', field });
  });

  it('a switch that would be rewritten past 1 MiB is refused', () => {
    const { document } = loaded(SWITCH_ENTRY, compact({ formatVersion: 1, enabled: true }));
    expect(refusal(document, (d) => setQualityEnabled(d, false))).toEqual({ reason: 'invalid', field: 'enabled' });
  });

  it.each([
    ['more than 1 MiB', 'x'.repeat(1_100_000)],
    ['nested too deep', JSON.parse(`${'['.repeat(70)}${']'.repeat(70)}`) as unknown],
    ['a BigInt', 1n],
  ])('a write of %s in an unknown member of `about` is refused', (_what, later) => {
    expect(refusal(hotel(), (d) => update(d, FINDING, { about: [{ process: CHECK_IN, later }] }))).toEqual({ reason: 'invalid', field: 'about' });
  });

  it('refuses `fields` that is not an object, and a switch that is not a boolean', () => {
    for (const fields of [null, 'name', []]) {
      expect(refusal(hotel(), (d) => createQualityRecord(d, 'quality-audit', fields as QualityFields, AT))).toEqual({ reason: 'invalid', field: 'fields' });
      expect(refusal(hotel(), (d) => update(d, FINDING, fields as QualityFields))).toEqual({ reason: 'invalid', field: 'fields' });
    }
    expect(refusal(hotel(), (d) => setQualityEnabled(d, 'yes' as unknown as boolean))).toEqual({ reason: 'invalid', field: 'enabled' });
  });

  it('shares nothing with the arguments', () => {
    const about = [{ process: CHECK_IN, later: { list: [1] } }];
    const evidenceRefs = [PHOTO];
    const { document } = update(hotel(), FINDING_KEYS, { about, evidenceRefs });
    about[0]!.later.list.push(2);
    evidenceRefs.push('x');
    expect(find(document, FINDING_KEYS)).toMatchObject({ about: [{ process: CHECK_IN, later: { list: [1] } }], evidenceRefs: [PHOTO] });
  });

  it('tidies the finding that loses its `auditRef`, as it is read back', () => {
    const untidy = { ...QUALITY_RECORDS.find((r) => r.id === FINDING)!, name: '  Padded  ', description: ' ' };
    const { document, preserved } = loaded(entryOf('quality-finding', FINDING), JSON.stringify(untidy));
    const next = remove(document, AUDIT_DONE, true).document;
    expect(find(next, FINDING)).toEqual(find(decodeLilaArchive(encodeLila(next, preserved)).document, FINDING));
  });

  it('switching keeps the unknown members of the switch', () => {
    const { document } = loaded(SWITCH_ENTRY, '{"formatVersion":1,"enabled":true,"later":{"a":1}}');
    const off = setQualityEnabled(document, false);
    expect(off.quality).toEqual({ formatVersion: 1, enabled: false, later: { a: 1 } });
    expect(setQualityEnabled(off, true).quality).toEqual({ formatVersion: 1, enabled: true, later: { a: 1 } });
  });
});

describe('the limit (§ 11)', () => {
  const audit = QUALITY_RECORDS.find((r) => r.id === AUDIT_PLANNED)!;
  const many = (count: number): ProjectDocument => ({
    ...hotel(),
    qualityRecords: Array.from({ length: count }, (_, i) => ({ ...audit, id: `quality-audit-${String(i).padStart(12, '0')}` })),
  });

  it('refuses creating with 5,000 record files, excluded ones counted', () => {
    const excluded = { ...many(4999), problems: [{ file: entryOf('quality-finding', 'constructor'), message: 'x' }] };
    for (const document of [many(5000), excluded]) {
      expect(() => create(document, 'quality-audit')).toThrow('E-REGISTRO: 5000 quality records at most in a repository.');
    }
    expect(create(many(4999), 'quality-audit').document.qualityRecords).toHaveLength(5000);
  });

  it('a repository with more opens, saves and accepts update and delete', () => {
    const { document } = decodeLilaArchive(encodeLila(many(5001)));
    expect(document.qualityRecords).toHaveLength(5001);
    const id = 'quality-audit-000000000000';
    expect(update(document, id, { name: 'Renamed' }).changed).toHaveLength(1);
    expect(remove(document, id).document.qualityRecords).toHaveLength(5000);
  });
});
