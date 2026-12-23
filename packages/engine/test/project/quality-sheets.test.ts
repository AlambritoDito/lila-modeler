/**
 * The workbook of the quality records (RM-10, `docs/QUALITY_RECORDS.md` §§ 7.3, 11; #1298) on the
 * Hotel of `quality-hotel.ts` over the versions of `versions-hotel.ts`, read back from the bytes of
 * the `.xlsx`.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  qualityWorkbook,
  recordModels,
  RecordError,
  type CatalogObject,
  type ProjectDocument,
  type QualityRecord,
  type QualityWorkbookOptions,
} from '../../src/project/index.js';
import { workbook } from '../../src/xlsx.js';
import { readWorkbook, type ReadCell } from '../../src/xlsx-read.js';
import { SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import {
  ACTION_DONE, ACTION_OVERDUE, ACTION_VERIFIED, CHECK_IN, FINDING, FINDING_KEYS, QUALITY_RECORDS, withQuality,
} from './fixtures/quality-hotel.js';
import { frozenEntry, versionsHotel } from './fixtures/versions-hotel.js';

const TODAY = '2027-01-05';
const hotel = await versionsHotel();
const HOTEL: ProjectDocument = { ...withQuality(hotel.document), versions: hotel.cards };
/** The frozen models, as `versionModelReader` gives them from an archive. */
const frozenModel = async (id: string): Promise<string | null> => hotel.files[frozenEntry(id, 'model.bpmn')] ?? null;

type Row = Record<string, ReadCell>;

async function book(document: ProjectDocument = HOTEL, options: Partial<QualityWorkbookOptions> = {}, versions = true) {
  const models = await recordModels(document, versions ? frozenModel : undefined);
  const { sheets, leftOut, lossy } = qualityWorkbook(document, models, { today: TODAY, ...options });
  const bytes = workbook(sheets);
  const read = readWorkbook(bytes);
  const headers = new Map(read.map((s) => [s.name, (s.rows[0] ?? []).map(String)]));
  const rows = (name: string): Row[] => {
    const [head = [], ...body] = read.find((s) => s.name === name)!.rows;
    return body.map((cells) => Object.fromEntries(head.map((key, at) => [String(key), cells[at] ?? null])));
  };
  return { names: read.map((s) => s.name), headers, rows, leftOut, lossy, bytes };
}
const row = (rows: readonly Row[], id: string): Row => rows.find((r) => r['id'] === id)!;
const recordOf = (id: string): QualityRecord => QUALITY_RECORDS.find((r) => r.id === id)!;
const withRecords = (...changed: readonly QualityRecord[]): ProjectDocument => {
  const by = new Map(QUALITY_RECORDS.map((r) => [`${r.type}/${r.id}`, r]));
  for (const record of changed) by.set(`${record.type}/${record.id}`, record);
  return { ...HOTEL, qualityRecords: [...by.values()] };
};

describe('the sheets (§ 7.3)', () => {
  test('summary, one sheet per type, columns in order and rows in id order', async () => {
    // The records do not arrive in id order.
    const { names, headers, rows } = await book({ ...HOTEL, qualityRecords: [...QUALITY_RECORDS].sort((a, b) => (a.id < b.id ? 1 : -1)) });
    expect(names).toEqual(['summary', 'quality-audit', 'quality-finding', 'quality-action']);
    expect(rows('summary')).toEqual([
      { key: 'today', value: TODAY },
      { key: 'audits', value: 2 },
      { key: 'findings', value: 2 },
      { key: 'actions', value: 3 },
      { key: 'overdue', value: 2 },
      { key: 'unreadable', value: 0 },
      { key: 'note', value: 'They are notes of your own work. They do not show that a standard is met.' },
    ]);
    const es = await book(HOTEL, { locale: 'es' });
    expect(es.names).toEqual(names);
    expect(es.rows('summary').at(-1)).toEqual({ key: 'note', value: 'Son notas de tu propio trabajo. No demuestran que se cumpla ninguna norma.' });
    expect(es.rows('quality-action')).toEqual(rows('quality-action'));

    const common = 'id, name, state';
    const columns: Record<string, string> = {
      'quality-audit': `${common}, description, about, about.name, ownerRef, ownerRef.name, evidenceRefs, evidenceRefs.name, dueOn, overdue, doneOn`,
      'quality-finding': `${common}, kind, description, cause, about, about.name, auditRef, auditRef.name, ownerRef, ownerRef.name, evidenceRefs, evidenceRefs.name, foundOn, dueOn, overdue, closedOn`,
      'quality-action': `${common}, kind, description, about, about.name, findingRefs, findingRefs.name, ownerRef, ownerRef.name, evidenceRefs, evidenceRefs.name, dueOn, overdue, doneOn, verifiedOn, effective`,
    };
    for (const [name, list] of Object.entries(columns)) {
      expect(headers.get(name)!.join(', '), name).toBe(list);
      const ids = rows(name).map((r) => r['id'] as string);
      expect(ids, name).toEqual([...ids].sort());
    }
    expect(rows('quality-action').map((r) => r['id'])).toEqual([ACTION_OVERDUE, ACTION_DONE, ACTION_VERIFIED].sort());
  });

  test('about is compact JSON, about.name says names; TRUE, FALSE or empty', async () => {
    const { rows } = await book();
    const findings = rows('quality-finding');
    expect(row(findings, FINDING)['about.name']).toBe('Check-in (1.0) / Verify booking; Daily booking reconciliation');
    expect(row(findings, FINDING_KEYS)['about.name']).toBe('Check-in / [__proto__]; Check-in / [toString]');
    expect(row(findings, FINDING)['about']).toBe(JSON.stringify(recordOf(FINDING).about));
    expect([row(findings, FINDING_KEYS)['overdue'], row(findings, FINDING)['overdue']]).toEqual(['TRUE', null]);
    const actions = rows('quality-action');
    expect(row(actions, ACTION_VERIFIED)['effective']).toBe('TRUE');
    expect(row(actions, ACTION_VERIFIED)['findingRefs']).toBe(FINDING);
    expect(row(actions, ACTION_VERIFIED)['findingRefs.name']).toBe(recordOf(FINDING).name);
    expect(row(actions, ACTION_OVERDUE)['effective']).toBe(null);
    expect(row(actions, ACTION_OVERDUE)['ownerRef.name']).toBe('Shift supervisor');
    const no = await book(withRecords({ ...recordOf(ACTION_VERIFIED), effective: false }));
    expect(row(no.rows('quality-action'), ACTION_VERIFIED)['effective']).toBe('FALSE');
  });

  test('a version that was not read is not written as missing; one without a card is (derived)', async () => {
    // The card is there and the content is not read.
    const unread = await book(HOTEL, {}, false);
    expect(row(unread.rows('quality-finding'), FINDING)['about.name']).toBe('Check-in (1.0) / Task_Verify; Daily booking reconciliation');
    const gone = await book({ ...HOTEL, versions: [] });
    expect(row(gone.rows('quality-finding'), FINDING)['about.name']).toBe('Check-in ([version-4k9w2m7q1z8c]) / [Task_Verify]; Daily booking reconciliation');
  });

  test('parts that do not resolve, and a process with a blank name', async () => {
    const about = [{ process: 'process-gone', element: 'Task_Verify' }, { object: { type: 'control', id: 'control-gone' } }, { process: CHECK_IN, element: 'Task_Gone' }];
    const { rows } = await book(withRecords({ ...recordOf(FINDING), about, auditRef: 'audit-gone', ownerRef: 'role-gone' }));
    const cells = row(rows('quality-finding'), FINDING);
    expect(cells['about.name']).toBe('[process-gone] / [Task_Verify]; [control-gone]; Check-in / [Task_Gone]');
    expect([cells['auditRef.name'], cells['ownerRef.name']]).toEqual(['[audit-gone]', '[role-gone]']);
    const blank = { ...HOTEL, processes: HOTEL.processes!.map((p) => ({ ...p, name: '  ' })), process: { ...HOTEL.process!, name: '  ' } };
    expect(row((await book(blank)).rows('quality-finding'), FINDING_KEYS)['about.name']).toMatch(/^check-in \/ /);
  });

  test('every cell is text or a number: a name that starts with "=" is not a formula', async () => {
    const { rows, bytes } = await book(withRecords({ ...recordOf(FINDING), name: '=1+1' }));
    expect(row(rows('quality-finding'), FINDING)['name']).toBe('=1+1');
    for (const [name, part] of Object.entries(unzipSync(bytes))) {
      if (!name.startsWith('xl/worksheets/')) continue;
      const xml = strFromU8(part);
      expect(xml, name).not.toContain('<f>');
      expect([...xml.matchAll(/ t="([^"]+)"/g)].every((m) => m[1] === 'inlineStr'), name).toBe(true);
    }
  });

  test('names are whole, a repeated id counts once, and every record is a row past the bounds of a list', async () => {
    const long = 'n'.repeat(300);
    const document: ProjectDocument = {
      ...HOTEL,
      catalog: HOTEL.catalog!.map((o) => (o.id === SHIFT_SUPERVISOR ? { ...o, name: long } : o)),
    };
    const many = Array.from({ length: 1_200 }, (_, i): QualityRecord => ({
      ...recordOf(ACTION_OVERDUE), id: `a-${String(i).padStart(4, '0')}`, findingRefs: [FINDING, FINDING],
      about: Array.from({ length: 50 }, (_, e) => ({ process: CHECK_IN, element: `Task_${e}` })),
    }));
    const { rows } = await book({ ...document, qualityRecords: many });
    const actions = rows('quality-action');
    expect(actions).toHaveLength(1_200);
    expect(actions.at(-1)!['findingRefs']).toBe(FINDING);
    expect(actions.at(-1)!['ownerRef.name']).toBe(long);
    expect(JSON.parse(actions.at(-1)!['about'] as string)).toHaveLength(50);
  });

  test('a cell over 32,767 characters leaves its row out and says which', async () => {
    const named = (length: number): ProjectDocument => ({
      ...HOTEL,
      catalog: HOTEL.catalog!.map((o): CatalogObject => (o.id === SHIFT_SUPERVISOR ? { ...o, name: 'n'.repeat(length) } : o)),
      qualityRecords: [recordOf(ACTION_OVERDUE)],
    });
    expect((await book(named(32_767))).leftOut).toEqual([]);
    const over = await book(named(32_768));
    expect(over.rows('quality-action')).toEqual([]);
    expect(over.leftOut).toEqual([{ type: 'quality-action', id: ACTION_OVERDUE, field: 'ownerRef.name' }]);
  });

  test('characters XML cannot hold are reported by record and column, on every sheet (RM-03 § 10)', async () => {
    expect((await book()).lossy).toEqual([]);
    const BAD = '\uFFFF';
    const document: ProjectDocument = {
      ...withRecords({
        ...recordOf(FINDING), name: BAD, description: 'ok\uD800', ownerRef: SHIFT_SUPERVISOR,
        about: [{ process: CHECK_IN, element: `Task_Verify${BAD}` }],
      }),
      catalog: [
        ...HOTEL.catalog!.map((o): CatalogObject => (o.id === SHIFT_SUPERVISOR ? { ...o, name: 'Shift\u0001' } : o)),
        { type: 'person', id: 'person-ana', name: 'Ana Example', revision: 1 } as CatalogObject,
      ],
      problems: [
        { file: `records/quality-audit/person-ana${BAD}.json`, message: `bad\u0007` },
        { file: 'records/quality-finding/Ana Example\u009b\u0001.json', message: 'bad' },
      ],
    };
    const { lossy, rows } = await book(document);
    const of = (id: string): string[] => lossy.filter((l) => l.id === id).map((l) => `${l.type} ${l.column}`);
    expect(of(FINDING)).toEqual(['name', 'description', 'about', 'about.name', 'ownerRef.name'].map((c) => `quality-finding ${c}`));
    // The other records that the role owns.
    expect(lossy.filter((l) => l.column === 'ownerRef.name').length).toBeGreaterThan(1);
    // The dropped character makes the id of another element: the report says which cell.
    expect(row(rows('quality-finding'), FINDING)['about']).toContain('"element":"Task_Verify"');
    const LABEL = 'a person (name left out)';
    expect(lossy.filter((l) => l.column === 'file' || l.column === 'message')).toEqual([
      { type: 'quality-audit', id: LABEL, column: 'file' },
      { type: 'quality-audit', id: LABEL, column: 'message' },
      { type: 'quality-finding', id: LABEL, column: 'file' },
    ]);
    expect(JSON.stringify(lossy)).not.toMatch(/person-ana|Ana Example|[\u007f-\u009f]/);
    expect((await book(document, { persons: true })).lossy.map((l) => l.id)).toContain('person-ana');
  });

  test('a record keeps its own id in the report; the name of an unreadable file is bounded', async () => {
    const id = 'person-rec';
    const long = `${'a'.repeat(300)}`;
    const { lossy, rows } = await book({
      ...HOTEL,
      qualityRecords: [{ ...recordOf(FINDING), id, name: 'x\uFFFF' }],
      problems: [{ file: `records/quality-audit/${long}.json`, message: 'bad\u0007' }],
    });
    expect(row(rows('quality-finding'), id)['name']).toBe('x');
    expect(lossy).toEqual([
      { type: 'quality-finding', id, column: 'name' },
      { type: 'quality-audit', id: `${'a'.repeat(199)}…`, column: 'message' },
    ]);
  });

  test('past the characters an export may hold, the whole of it is refused', async () => {
    await expect(book(HOTEL, { maxChars: 1_000 })).rejects.toThrow('The export is too large to write. Nothing was exported.');
    await expect(book(HOTEL, { maxChars: 1_000, locale: 'es' })).rejects.toThrow('La exportación es demasiado grande');
    await expect(book(HOTEL, { maxChars: 100_000 })).resolves.toBeDefined();
  });

  test('persons (§ 11): every reference and the ids inside about', async () => {
    const PERSON = 'person-ana';
    const LABEL = 'a person (name left out)';
    const about = [{ process: PERSON, version: PERSON, element: PERSON }, { object: { type: 'risk', id: 'person-x' } }, { object: { type: 'person', id: 'ana' } }];
    const document: ProjectDocument = {
      ...withRecords(
        { ...recordOf(FINDING), about, auditRef: PERSON, ownerRef: PERSON, evidenceRefs: [PERSON] },
        { ...recordOf(ACTION_DONE), findingRefs: ['person-y'], about: [{ process: CHECK_IN, element: 'person-x' }] },
      ),
      catalog: [...HOTEL.catalog!, { type: 'person', id: PERSON, name: 'Ana Example', revision: 1 } as CatalogObject],
      problems: [{ file: 'records/quality-audit/bad.json', message: `Unexpected token in ${PERSON}` }],
    };
    const hidden = await book(document);
    const finding = row(hidden.rows('quality-finding'), FINDING);
    expect(JSON.parse(finding['about'] as string)).toEqual([
      { process: LABEL, version: LABEL, element: LABEL },
      { object: { type: 'risk', id: LABEL } },
      { object: { type: 'person', id: LABEL } },
    ]);
    expect(finding['about.name']).toBe(`[${LABEL}] ([${LABEL}]) / [${LABEL}]; [${LABEL}]; [${LABEL}]`);
    for (const field of ['auditRef', 'ownerRef', 'evidenceRefs']) expect([finding[field], finding[`${field}.name`]], field).toEqual([LABEL, `[${LABEL}]`]);
    expect(row(hidden.rows('quality-action'), ACTION_DONE)['findingRefs']).toBe(LABEL);
    expect(hidden.rows('unreadable')[0]!['message']).toBe(`Unexpected token in ${LABEL}`);
    for (const part of Object.values(unzipSync(hidden.bytes))) expect(strFromU8(part)).not.toMatch(/person-[axy]|Ana Example/);

    const asked = await book(document, { persons: true });
    expect(row(asked.rows('quality-finding'), FINDING)['ownerRef']).toBe(PERSON);
    expect(asked.rows('unreadable')[0]!['message']).toContain(PERSON);
  });

  test('the unreadable sheet is there only with an excluded file, and lists them all', async () => {
    const problems = Array.from({ length: 120 }, (_, i) => ({ file: `records/quality-audit/b${String(i).padStart(3, '0')}.json`, message: 'broken' }));
    const { names, rows } = await book({ ...HOTEL, problems });
    expect(names.at(-1)).toBe('unreadable');
    expect(rows('unreadable')).toEqual(problems);
    expect(rows('summary').find((r) => r['key'] === 'unreadable')!['value']).toBe(120);
  });

  test('refused while off, and with a switch that cannot be read', async () => {
    const reason = (document: ProjectDocument): Promise<string> =>
      book(document).then(() => 'answered', (error: unknown) => (error instanceof RecordError ? error.problem.reason : String(error)));
    expect(await reason({ ...HOTEL, quality: { formatVersion: 1, enabled: false } })).toBe('off');
    expect(await reason({ ...HOTEL, quality: undefined, problems: [{ file: 'records/quality.json', message: 'x' }] })).toBe('settings-unreadable');
  });
});
