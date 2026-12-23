/**
 * Reading quality records (RM-10, `docs/QUALITY_RECORDS.md` §§ 4.3, 5, 7.1, 7.4, 7.5; #1293) on the
 * Hotel of `quality-hotel.ts` over the versions of `versions-hotel.ts`. Version contents are the
 * fixture's frozen files, given as they are; the last block reads them from a `.lila` and a folder.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { unzipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import {
  decodeLila,
  isOverdue,
  processesOf,
  qualityList,
  qualityShow,
  qualityWarnings,
  recordModels,
  RecordError,
  versionModelReader,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
  type QualityFilters,
  type QualityListOptions,
  type QualityRecord,
  type QualityRow,
  type QualityShowOptions,
} from '../../src/project/index.js';
import { openExportSource } from '../../src/project-fs/input.js';
import { AUDITOR, SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import { NIGHT_AUDIT, RECONCILIATION } from './fixtures/risk-hotel.js';
import {
  ACTION_DONE, ACTION_OVERDUE, ACTION_VERIFIED, AUDIT_DONE, AUDIT_PLANNED, BILLING, CHECK_IN, entryOf, FINDING, FINDING_KEYS,
  hotelArchive, PHOTO, QUALITY_FILES, QUALITY_RECORDS, SAVED_VERSION, SWITCH_ENTRY, withQuality,
} from './fixtures/quality-hotel.js';
import { versionsQualityLila } from './fixtures/quality-versions.js';
import { frozenEntry, RELEASED, versionsHotel } from './fixtures/versions-hotel.js';

const TODAY = '2027-01-05';
const hotel = await versionsHotel();
const HOTEL: ProjectDocument = { ...withQuality(hotel.document), versions: hotel.cards };
/** The frozen models of the fixture, without a repository to read them from. */
const frozenModel = async (id: string): Promise<string | null> => hotel.files[frozenEntry(id, 'model.bpmn')] ?? null;

const list = async (options: Partial<QualityListOptions> = {}, document = HOTEL) =>
  qualityList(document, await recordModels(document, frozenModel), { today: TODAY, ...options });
const show = async (ref: string, options: Partial<QualityShowOptions> = {}, document = HOTEL) =>
  qualityShow(document, await recordModels(document, frozenModel), ref, { today: TODAY, ...options });
const ids = (rows: readonly QualityRow[]): string[] => rows.map((r) => r.id);
const reasonOf = async (answer: Promise<unknown>): Promise<string> =>
  answer.then(() => 'answered', (error: unknown) => (error instanceof RecordError ? error.problem.reason : String(error)));

const [F, A, P2W8, DONE, OVERDUE] = [FINDING, AUDIT_DONE, ACTION_VERIFIED, ACTION_DONE, ACTION_OVERDUE];
const ORDER = [FINDING_KEYS, OVERDUE, F, AUDIT_PLANNED, P2W8, DONE, A];

const withRecords = (...changed: readonly QualityRecord[]): ProjectDocument => {
  const by = new Map(QUALITY_RECORDS.map((r) => [`${r.type}/${r.id}`, r]));
  for (const record of changed) by.set(`${record.type}/${record.id}`, record);
  return { ...HOTEL, qualityRecords: [...by.values()] };
};
const recordOf = (id: string): QualityRecord => QUALITY_RECORDS.find((r) => r.id === id)!;

describe('the list (§§ 7.1, 7.4)', () => {
  test('counts and the overdue records on a given day', async () => {
    const answer = await list();
    expect(answer).toMatchObject({ enabled: true, today: TODAY, total: 7, unreadable: [] });
    expect(answer.counts).toEqual({ audits: 2, findings: 2, actions: 3, overdue: 2, unreadable: 0 });
    expect(ids(answer.records.filter((r) => r.overdue))).toEqual([FINDING_KEYS, OVERDUE]);
    const before = await list({ today: '2026-12-15' });
    expect(before.records.find((r) => r.id === FINDING_KEYS)!.overdue).toBe(false);
    expect(isOverdue(recordOf(FINDING_KEYS), '2026-12-15')).toBe(false);
    expect(isOverdue(recordOf(FINDING_KEYS), '2026-12-16')).toBe(true);
    await expect(list({ today: 'today' })).rejects.toThrow(RangeError);
  });

  test('without filters: pending by due date, then the others by the newest date', async () => {
    expect(ids((await list()).records)).toEqual(ORDER);
    // Without a date last; ties: audit, finding, action; then the id.
    const tie = (type: QualityRecord['type'], id: string): QualityRecord => ({ ...recordOf(type === 'quality-audit' ? AUDIT_PLANNED : type === 'quality-finding' ? FINDING_KEYS : OVERDUE), id, dueOn: undefined });
    const document = { ...HOTEL, qualityRecords: [tie('quality-action', 'a'), tie('quality-finding', 'z'), tie('quality-audit', 'm'), recordOf(FINDING), tie('quality-finding', 'b')] };
    expect(ids((await list({}, document)).records)).toEqual([F, 'm', 'b', 'z', 'a']);
  });

  test.each<[string, QualityFilters, string[]]>([
    ['process', { process: CHECK_IN }, [FINDING_KEYS, F, P2W8, DONE, A]],
    ['process and element', { process: CHECK_IN, element: 'Task_Verify' }, [F, P2W8, DONE]],
    ['process and version', { process: CHECK_IN, version: SAVED_VERSION }, [F, P2W8, DONE, A]],
    ['a control', { object: `control/${RECONCILIATION}` }, [OVERDUE, F, P2W8, DONE]],
    ['a role', { object: `role/${SHIFT_SUPERVISOR}` }, [FINDING_KEYS, OVERDUE, F, P2W8]],
    ['a document', { object: `document/${PHOTO}` }, [DONE]],
    ['another type of object', { object: `system/${PHOTO}` }, []],
    ['an audit', { audit: A }, [F, P2W8, DONE, A]],
    ['a finding', { finding: F }, [F, P2W8, DONE]],
    ['pending', { state: 'pending' }, ORDER.slice(0, 4)],
    ['overdue observations', { overdue: true, kind: 'observation' }, [FINDING_KEYS]],
    ['a type and a state', { type: 'quality-action', state: 'done' }, [DONE]],
  ])('filter: %s', async (_what, filters, expected) => {
    const answer = await list(filters);
    expect(ids(answer.records)).toEqual(expected);
    expect(answer.total).toBe(expected.length);
  });

  test('via marks what passed a filter only by a finding', async () => {
    for (const filters of [{ process: CHECK_IN }, { process: CHECK_IN, element: 'Task_Verify' }, { process: CHECK_IN, version: SAVED_VERSION }, { object: `control/${RECONCILIATION}` }]) {
      const { records } = await list(filters);
      expect(records.filter((r) => r.via !== undefined).map((r) => [r.id, r.via])).toEqual([[P2W8, F], [DONE, F]]);
    }
    for (const filters of [{}, { finding: F }, { object: `role/${SHIFT_SUPERVISOR}` }]) {
      expect((await list(filters)).records.some((r) => 'via' in r || 'through' in r)).toBe(false);
    }
  });

  test('with two filters that pass through different findings, via is the first in findingRefs', async () => {
    const finding = (id: string, about: QualityRecord['about']): QualityRecord => ({ ...recordOf(FINDING), id, about });
    const byProcess = finding('by-process', [{ process: BILLING }]);
    const byControl = finding('by-control', [{ object: { type: 'control', id: RECONCILIATION } }]);
    for (const refs of [['by-process', 'by-control'], ['by-control', 'by-process']]) {
      const document = withRecords(byProcess, byControl, { ...recordOf(ACTION_DONE), findingRefs: refs });
      const { records } = await list({ process: BILLING, object: `control/${RECONCILIATION}` }, document);
      expect(records.find((r) => r.id === DONE)!.via).toBe(refs[0]);
    }
  });

  test('offset, limit and linked are whole numbers, zero or more', async () => {
    expect(ids((await list({ offset: 5, limit: 1 })).records)).toEqual([DONE]);
    expect((await list({ limit: 0 })).records).toEqual([]);
    for (const value of [-1, 1.5, Number.NaN, Infinity]) {
      expect(await reasonOf(list({ offset: value }))).toBe('invalid');
      expect(await reasonOf(list({ limit: value }))).toBe('invalid');
      expect(await reasonOf(show(F, { linked: value }))).toBe('invalid');
    }
  });

  test('the members of a row, in order', async () => {
    const { records } = await list({ finding: F });
    expect(JSON.stringify(records[0])).toBe(JSON.stringify({
      type: 'quality-finding', id: F, name: 'Identity not checked for late arrivals', state: 'open', kind: 'nonconformity',
      about: [
        {
          process: { id: CHECK_IN, name: 'Check-in', resolved: true, slug: 'check-in' },
          version: { id: SAVED_VERSION, name: '1.0', resolved: true },
          element: { id: 'Task_Verify', name: 'Verify booking', resolved: true },
        },
        { object: { id: RECONCILIATION, name: 'Daily booking reconciliation', resolved: true, type: 'control' } },
      ],
      audit: { id: A, name: 'Front desk, autumn round', resolved: true },
      owner: { id: SHIFT_SUPERVISOR, name: 'Shift supervisor', resolved: true },
      evidence: [{ id: NIGHT_AUDIT, name: 'Night audit report', resolved: true }],
      foundOn: '2026-11-24', dueOn: '2027-01-31', overdue: false,
    }));
    expect(Object.keys(records[1]!)).toEqual(['type', 'id', 'name', 'state', 'kind', 'findings', 'owner', 'dueOn', 'overdue', 'doneOn', 'verifiedOn', 'effective']);
  });

  test('refusals', async () => {
    expect(await reasonOf(list({ audit: 'quality-audit-missing' }))).toBe('no-record');
    // `no-record` before any `invalid` (§ 9.2).
    for (const filters of [{ element: 'x' }, { version: 'x' }, { object: 'x' }, { type: 'nope' as never }, { offset: -1 }]) {
      expect(await reasonOf(list({ audit: 'zz', ...filters }))).toBe('no-record');
      expect(await reasonOf(list({ finding: 'zz', ...filters }))).toBe('no-record');
    }
    expect(await reasonOf(list({ finding: A }))).toBe('no-record');
    expect(await reasonOf(list({ element: 'Task_Verify' }))).toBe('invalid');
    expect(await reasonOf(list({ version: SAVED_VERSION }))).toBe('invalid');
    expect(await reasonOf(list({ object: PHOTO }))).toBe('invalid');
  });
});

describe('one record (§§ 5.2, 7.4)', () => {
  test('the actions of a finding have through, and a finding and an audit have linked', async () => {
    for (const id of [P2W8, DONE]) {
      const { record, linked } = await show(id);
      expect(record.through!.map((t) => t.finding)).toEqual([F, F]);
      expect(record.through![1]).toEqual({ object: { id: RECONCILIATION, name: 'Daily booking reconciliation', resolved: true, type: 'control' }, finding: F });
      expect(linked).toEqual([]);
    }
    const finding = await show(`quality-finding/${F}`);
    expect(finding.record).toMatchObject({ description: recordOf(F).description, cause: recordOf(F).cause });
    expect(ids(finding.linked)).toEqual([P2W8, DONE]);
    expect(ids((await show(A)).linked)).toEqual([F]);
  });

  test('equal entries through two findings appear once, with the first finding', async () => {
    const second: QualityRecord = { ...recordOf(FINDING), id: 'quality-finding-000000000002' };
    const action = { ...recordOf(ACTION_VERIFIED), findingRefs: [second.id, F, second.id] };
    const { record } = await show(P2W8, {}, withRecords(second, action));
    expect(record.through!.map((t) => t.finding)).toEqual([second.id, second.id]);
    expect(record.findings!.map((f) => f.id)).toEqual([second.id, F]);
  });

  test('refusals, in the order of § 9.2', async () => {
    const off = { ...HOTEL, quality: { formatVersion: 1 as const, enabled: false } };
    expect(await reasonOf(show(F, {}, off))).toBe('off');
    const unreadable = { ...HOTEL, quality: undefined, problems: [{ file: SWITCH_ENTRY, message: 'x' }] };
    expect(await reasonOf(show(F, {}, unreadable))).toBe('settings-unreadable');
    expect(await reasonOf(show('nothing'))).toBe('no-record');
    expect(await reasonOf(show(`quality-audit/${F}`))).toBe('no-record');
    const broken = { ...HOTEL, problems: [{ file: entryOf('quality-audit', 'broken'), message: 'x' }] };
    expect(await reasonOf(show('broken', {}, broken))).toBe('unreadable');
    const twice = withRecords({ ...recordOf(AUDIT_PLANNED), id: F });
    expect(await reasonOf(show(F, {}, twice))).toBe('ambiguous-id');
    expect((await show(`quality-audit/${F}`, {}, twice)).record.type).toBe('quality-audit');
  });
});

describe('what a reference resolves to (§§ 5.1, 5.3)', () => {
  const about = async (targets: QualityRecord['about'], document = HOTEL) => {
    const changed = { ...recordOf(AUDIT_DONE), about: targets };
    const records = document.qualityRecords!.map((r) => (r.id === AUDIT_DONE ? changed : r));
    return (await show(A, {}, { ...document, qualityRecords: records })).record.about! as unknown as Record<string, { name: string | null; resolved: boolean | null }>[];
  };

  test('a version by its card, and an element in its frozen model', async () => {
    expect((await show(A)).record.about).toEqual([{
      process: { id: CHECK_IN, name: 'Check-in', resolved: true, slug: 'check-in' },
      version: { id: SAVED_VERSION, name: '1.0', resolved: true },
    }]);
    const keys = await show(FINDING_KEYS);
    expect(keys.record.about!.map((t) => 'element' in t && t.element!.resolved)).toEqual([false, false]);
  });

  test('an element of a version whose content is missing is null', async () => {
    const answer = qualityShow(HOTEL, await recordModels(HOTEL), F, { today: TODAY });
    expect(answer.record.about![0]).toMatchObject({ version: { resolved: true }, element: { id: 'Task_Verify', name: null, resolved: null } });
    const none = qualityShow(HOTEL, await recordModels(HOTEL, async () => null), F, { today: TODAY });
    expect(none.record.about![0]).toMatchObject({ element: { resolved: null } });
  });

  test('a version of another process is unresolved, and never the draft', async () => {
    const [entry] = await about([{ process: BILLING, version: SAVED_VERSION, element: 'Task_Invoice' }]);
    expect(entry!.version).toEqual({ id: SAVED_VERSION, name: null, resolved: false });
    expect(entry!.element).toEqual({ id: 'Task_Invoice', name: null, resolved: false });
  });

  test('a kept version still resolves after its process is deleted', async () => {
    const without = withProcesses(HOTEL, processesOf(HOTEL).filter((p) => p.id !== CHECK_IN));
    const [kept, draft] = await about([{ process: CHECK_IN, version: SAVED_VERSION, element: 'Task_Verify' }, { process: CHECK_IN }], without);
    expect(kept).toMatchObject({ process: { resolved: false, name: null }, version: { resolved: true, name: '1.0' }, element: { resolved: true } });
    expect(draft!.process).toEqual({ id: CHECK_IN, name: null, resolved: false });
  });

  test('an object of another type, written by hand, loads, is kept and is unresolved', async () => {
    const system = { object: { type: 'system', id: 'system-h0pms00000a1' } };
    const file = `${JSON.stringify({ ...recordOf(AUDIT_PLANNED), about: [system] }, null, 2)}\n`;
    const document = decodeLila(hotelArchive({ ...QUALITY_FILES, [entryOf('quality-audit', AUDIT_PLANNED)]: file }));
    expect(document.qualityRecords!.find((r) => r.id === AUDIT_PLANNED)!.about).toEqual([system]);
    const { record } = await show(AUDIT_PLANNED, {}, document);
    expect(record.about).toEqual([{ object: { id: system.object.id, name: null, resolved: false, type: 'system' } }]);
  });

  test('every element of the model is found, and one without a name has none', async () => {
    const extra =
      '<bpmn:ioSpecification id="Io_1"><bpmn:dataInput id="DataInput_1" name="Booking" /><bpmn:inputSet id="InputSet_1" /><bpmn:outputSet id="OutputSet_1" /></bpmn:ioSpecification>' +
      '<bpmn:startEvent id="Start_Timer"><bpmn:timerEventDefinition id="Timer_1" /></bpmn:startEvent>';
    const processes = processesOf(HOTEL).map((p) =>
      p.id === CHECK_IN ? { ...p, model: { ...p.model, xml: p.model.xml.replace(/(<bpmn:process\b[^>]*>)/, `$1${extra}`) } } : p,
    );
    const elements = ['DataInput_1', 'Timer_1', 'InputSet_1'].map((element) => ({ process: CHECK_IN, element }));
    const found = await about(elements, withProcesses(HOTEL, processes));
    expect(found.map((t) => [t.element!.resolved, t.element!.name])).toEqual([[true, 'Booking'], [true, null], [true, null]]);
  });

  test('an id inside extensionElements is not an element, nor does it give one its name', async () => {
    const extensions =
      '<bpmn:extensionElements><lila:attributeDefinition id="Attr_1" name="SLA" type="number" appliesTo="task" />' +
      '<lila:attributeDefinition id="Task_Verify" name="Not the task" type="number" appliesTo="task" /></bpmn:extensionElements>';
    const processes = processesOf(HOTEL).map((p) =>
      p.id === CHECK_IN ? { ...p, model: { ...p.model, xml: p.model.xml.replace(/(<bpmn:process\b[^>]*>)/, `$1${extensions}`) } } : p,
    );
    const document = withProcesses(HOTEL, processes);
    expect(processesOf(document).find((p) => p.id === CHECK_IN)!.model.xml).toContain('Not the task');
    const [definition, task] = await about([{ process: CHECK_IN, element: 'Attr_1' }, { process: CHECK_IN, element: 'Task_Verify' }], document);
    expect(definition!.element).toEqual({ id: 'Attr_1', name: null, resolved: false });
    expect(task!.element).toEqual({ id: 'Task_Verify', name: 'Verify booking', resolved: true });
  });

  test('a long name is cut to 200 characters', async () => {
    const catalog = HOTEL.catalog!.map((o): CatalogObject => (o.id === SHIFT_SUPERVISOR ? { ...o, name: '𝒳'.repeat(201) } : o));
    const { record } = await show(F, {}, { ...HOTEL, catalog });
    expect(record.owner!.name).toBe(`${'𝒳'.repeat(199)}…`);
    const whole = HOTEL.catalog!.map((o): CatalogObject => (o.id === SHIFT_SUPERVISOR ? { ...o, name: '𝒳'.repeat(200) } : o));
    expect((await show(F, {}, { ...HOTEL, catalog: whole })).record.owner!.name).toBe('𝒳'.repeat(200));
  });

  test('a person id that does not resolve is left out unless persons are asked for', async () => {
    const person: CatalogObject = { type: 'person', id: 'quinn', name: 'Quinn', revision: 1 };
    const document = { ...withRecords({ ...recordOf(AUDIT_DONE), ownerRef: 'quinn', evidenceRefs: ['person-gone'] }), catalog: [...HOTEL.catalog!, person] };
    const { record } = await show(A, {}, document);
    expect(record.owner).toEqual({ id: 'a person (name left out)', name: null, resolved: false });
    expect(record.evidence![0]!.id).toBe('a person (name left out)');
    expect((await show(A, { persons: true }, document)).record.owner!.id).toBe('quinn');
    expect((await show(A, { locale: 'es' }, document)).record.owner!.id).not.toBe('quinn');
    expect((await show(A)).record.owner!.id).toBe(AUDITOR);
  });

  test("a person's id is left out of an object that never resolves and of an element that is not found or not read", async () => {
    const LEFT_OUT = 'a person (name left out)';
    const persons: CatalogObject[] = ['quinn', SHIFT_SUPERVISOR].map((id) => ({ type: 'person', id, name: 'Quinn', revision: 1 }));
    const entries: QualityRecord['about'] = [
      { object: { type: 'person', id: 'quinn' } },
      { object: { type: 'person', id: 'nobody' } },
      { object: { type: 'role', id: SHIFT_SUPERVISOR } },
      { object: { type: 'system', id: 'person-gone' } },
      { process: CHECK_IN, element: 'quinn' },
      { process: CHECK_IN, version: 'version-gone', element: 'person-gone' },
    ];
    const finding: QualityRecord = { ...recordOf(FINDING), about: [...entries, { process: CHECK_IN, version: SAVED_VERSION, element: 'quinn' }] };
    const document = { ...withRecords(finding), catalog: [...HOTEL.catalog!, ...persons] };
    for (const models of [await recordModels(document, frozenModel), await recordModels(document)]) {
      const { record } = qualityShow(document, models, F, { today: TODAY });
      const { through } = qualityShow(document, models, P2W8, { today: TODAY }).record;
      for (const listed of [record.about!, through!]) {
        expect(JSON.stringify(listed)).not.toMatch(/quinn|nobody|person-gone/);
        expect(listed.map((t) => ('object' in t ? t.object.id : t.element!.id))).toEqual(Array(7).fill(LEFT_OUT));
      }
      expect(JSON.stringify(qualityShow(document, models, F, { today: TODAY, persons: true }).record.about)).toContain('quinn');
    }
  });
});

describe('off, unreadable files and bounds (§ 7.5)', () => {
  test('off gives the numbers and no content', async () => {
    const document: ProjectDocument = {
      ...HOTEL,
      quality: { formatVersion: 1, enabled: false },
      problems: [{ file: entryOf('quality-audit', 'broken'), message: 'x' }, { file: 'records/kpi-observation/broken.json', message: 'x' }],
    };
    expect(await list({ audit: 'nothing' }, document)).toEqual({
      enabled: false, today: TODAY, counts: { audits: 2, findings: 2, actions: 3, overdue: null, unreadable: 1 },
      total: 0, records: [], unreadable: [], unreadableNotListed: 1,
    });
  });

  test('101 excluded record files: 100 listed', async () => {
    const problems = Array.from({ length: 101 }, (_, i) => ({ file: entryOf('quality-audit', `broken-${String(i).padStart(3, '0')}`), message: 'x' }));
    const answer = await list({}, { ...HOTEL, problems });
    expect(answer.counts.unreadable).toBe(101);
    expect(answer.unreadable).toHaveLength(100);
    expect(answer.unreadableNotListed).toBe(1);
  });

  test('what the parser quotes of a broken file is cut without persons, and the file stays', async () => {
    const file = entryOf('quality-audit', 'broken');
    const document = decodeLila(hotelArchive({ ...QUALITY_FILES, [file]: '{"by": person-quinn}' }));
    expect((await list({ persons: true }, document)).unreadable[0]!.message).toContain('person');
    const [entry] = (await list({}, document)).unreadable;
    expect(entry!.file).toBe(file);
    expect(entry!.message).toContain('…');
    expect(entry!.message).not.toMatch(/person|quinn/);
  });

  test('a message has no quoted formatVersion without persons, and is at most 200 characters', async () => {
    const of = (value: unknown): string => `${JSON.stringify({ ...recordOf(AUDIT_PLANNED), formatVersion: value })}\n`;
    const read = (value: unknown) => decodeLila(hotelArchive({ ...QUALITY_FILES, [entryOf('quality-audit', AUDIT_PLANNED)]: of(value) }));
    const message = async (value: unknown, persons = false) => (await list({ persons }, read(value))).unreadable[0]!.message;
    expect(await message('Quinn Perez')).toBe('"formatVersion" … is not understood by this version. Not loaded; kept as is.');
    expect(await message({ by: 'Quinn Perez' })).not.toContain('Quinn');
    expect(await message(2)).toContain('"formatVersion" 2 ');
    expect(await message('Quinn Perez', true)).toContain('Quinn Perez');
    const long = await message('x'.repeat(1_000_000), true);
    expect([long.length, long.endsWith('…')]).toEqual([200, true]);
  });

  const number = (i: number): string => String(i).padStart(4, '0');
  const findings = Array.from({ length: 50 }, (_, f): QualityRecord => ({
    formatVersion: 1, type: 'quality-finding', id: `f-${number(f)}`, name: 'F', state: 'open', kind: 'observation',
    about: Array.from({ length: 50 }, (_, i) => ({ process: CHECK_IN, element: `Task_${f}_${i}` })),
  }));
  const actions = Array.from({ length: 4950 }, (_, a): QualityRecord => ({
    formatVersion: 1, type: 'quality-action', id: `a-${number(a)}`, name: 'A', state: 'open', kind: 'corrective',
    findingRefs: findings.map((f) => f.id),
  }));
  const BIG: ProjectDocument = { ...HOTEL, qualityRecords: [...actions, ...findings] };

  test('50,000 references: the findings and the first 950 actions are whole', async () => {
    const { records, total } = await list({}, BIG);
    expect(total).toBe(5000);
    expect(records.slice(0, 1000).every((r) => r.aboutNotListed === undefined && r.findingsNotListed === undefined)).toBe(true);
    expect(records.slice(1000).map((r) => r.findingsNotListed)).toEqual(Array(4000).fill(50));
    // Every action concerns the element of a finding through it.
    const found = await list({ process: CHECK_IN, element: 'Task_49_49' }, BIG);
    expect(found.total).toBe(4951);
    expect(found.records[1]!.via).toBe('f-0049');
  });

  test('1,000 references, as the MCP server asks', async () => {
    const { records } = await list({ references: 1000 }, BIG);
    expect(records.slice(0, 20).every((r) => r.about!.length === 50)).toBe(true);
    expect(records.slice(20, 50).map((r) => r.aboutNotListed)).toEqual(Array(30).fill(50));
    // A page has its own references.
    const page = await list({ references: 1000, offset: 20, limit: 100 }, BIG);
    expect([page.total, page.records.length, page.records[0]!.about!.length]).toEqual([5000, 100, 50]);

    const action = await show('a-0000', { references: 1000 }, BIG);
    expect(action.record.findings).toHaveLength(50);
    expect(action.record.through).toHaveLength(950);
    expect(action.record.throughNotListed).toBe(1550);
    const finding = await show('f-0000', { references: 1000, linked: 100 }, BIG);
    expect(finding.linked).toHaveLength(100);
    expect(finding.linkedNotListed).toBe(4850);
    expect(finding.linked[99]!.findingsNotListed).toBe(50);
  });
});

describe.each(['.lila', 'folder'])('the versions read from a %s (RM-09 §§ 2.3, 12)', (kind) => {
  const scratch = mkdtempSync(join(tmpdir(), 'lila-quality-versions-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  let copies = 0;
  const model = frozenEntry(RELEASED, 'model.bpmn');

  /** The repository with `extra`, read from disk; `asked` collects the versions whose content was read. */
  async function open(extra: Readonly<Record<string, string | null>> = {}, records = QUALITY_RECORDS) {
    const bytes = await versionsQualityLila(extra, records);
    const path = join(scratch, `${(copies += 1)}${kind === '.lila' ? '.lila' : ''}`);
    if (kind === '.lila') writeFileSync(path, bytes);
    else {
      for (const [name, content] of Object.entries(unzipSync(bytes))) {
        mkdirSync(dirname(join(path, name)), { recursive: true });
        writeFileSync(join(path, name), content);
      }
    }
    const lila = await openExportSource(path, { process: 'check-in' });
    const asked = new Set<string>();
    const reader = versionModelReader(lila.document, (version, name) => {
      asked.add(version);
      return lila.readVersionFile(version, name);
    });
    return { document: lila.document, asked, models: await recordModels(lila.document, reader) };
  }
  const audit = (document: ProjectDocument, models: Awaited<ReturnType<typeof recordModels>>) =>
    qualityShow(document, models, AUDIT_DONE, { today: TODAY }).record.about![0];
  const found = (document: ProjectDocument, models: Awaited<ReturnType<typeof recordModels>>) =>
    qualityShow(document, models, FINDING, { today: TODAY }).record.about![0];
  const absent = async (document: ProjectDocument, models: Awaited<ReturnType<typeof recordModels>>) =>
    (await qualityWarnings(document, { models })).flatMap((w) => ('message' in w && w.code === 'W-REGISTRO-AUSENTE' ? [w.message.replace(/^.*?: about names |, which .*$/g, '')] : []));
  const PROTO = [`__proto__ (process ${CHECK_IN})`, `toString (process ${CHECK_IN})`];

  test('names the version and its element, and reads only the version named with an element', async () => {
    const { document, models, asked } = await open();
    expect([...asked]).toEqual([RELEASED]);
    expect(audit(document, models)).toMatchObject({ process: { name: 'Check-in' }, version: { id: SAVED_VERSION, name: '1.0', resolved: true } });
    expect(found(document, models)).toMatchObject({ element: { id: 'Task_Verify', name: 'Verify booking', resolved: true } });
    expect(await absent(document, models)).toEqual(PROTO);
  });

  test('a version named without an element is not read', async () => {
    const { asked } = await open({}, QUALITY_RECORDS.filter((r) => r.id !== FINDING && r.type !== 'quality-action'));
    expect([...asked]).toEqual([]);
  });

  test('a changed version is looked in as it is', async () => {
    const text = hotel.files[model]!;
    const { document, models } = await open({ [model]: text.replaceAll('Task_Verify', 'Task_Verifi') });
    expect(found(document, models)).toMatchObject({ version: { resolved: true }, element: { resolved: false } });
    expect(await absent(document, models)).toEqual([...PROTO, `Task_Verify (process ${CHECK_IN})`].sort((a, b) => Number(a.startsWith('Task')) - Number(b.startsWith('Task'))));
  });

  test.each([
    ['the model is missing', { [model]: null }],
    ['another file is missing', { [frozenEntry(RELEASED, 'to-be.scenario.json')]: null }],
    ['the model cannot be parsed', { [model]: 'not a model' }],
  ])('%s: the element is null and says nothing', async (_what, extra) => {
    const { document, models } = await open(extra);
    expect(found(document, models)).toMatchObject({ version: { resolved: true }, element: { id: 'Task_Verify', name: null, resolved: null } });
    expect(await absent(document, models)).toEqual(PROTO);
  });
});
