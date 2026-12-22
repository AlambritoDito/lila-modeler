/**
 * Positions, persons, risk scales, risks and controls in the catalog tables (#880, RM-03 § 10):
 * the sheets, the round trips, every new cell kind, the assessments and scales of an import, and
 * the time bounds.
 */
import { describe, expect, test } from 'vitest';

import {
  applyCatalogBatch,
  applyCatalogEdits,
  CATALOG_TYPES,
  catalogCsv,
  catalogTable,
  catalogTableWorkbook,
  catalogWorkbook,
  decodeLilaArchive,
  encodeLila,
  planCatalogImport,
  readCatalogSheets,
  riskRegisterWorkbook,
  type CatalogImportPlan,
  type CatalogObject,
  type PlannedRow,
  type ProjectDocument,
} from '../../src/project/index.js';
import type { ReadSheet } from '../../src/xlsx-read.js';
import { strToU8 } from 'fflate';
import { syntheticOrg } from '../fixtures/synthetic-org.js';
import { hotelRepository, HOTEL_CATALOG } from './fixtures/hotel.js';
import { riskHotelLila } from './fixtures/risk-hotel.js';

const XLSX = { format: 'xlsx' } as const;

const role = HOTEL_CATALOG.find((o) => o.type === 'role')!.id;
const unit = HOTEL_CATALOG.find((o) => o.type === 'unit')!.id;

const SCALE: CatalogObject = {
  type: 'risk-scale', id: 'scale-a', name: 'Five', revision: 1,
  likelihoodLevels: ['a', 'b', 'c', 'd', 'e'], impactLevels: ['v', 'w', 'x', 'y', 'z'],
  bands: [{ name: 'Low', from: 1, color: 'kept' }, { name: 'High', from: 10 }],
};
const risk = (id: string, fields: Record<string, unknown> = {}): CatalogObject => ({ type: 'risk', id, name: id, revision: 1, ...fields });
const assessed = (likelihood: number, impact = 1) => ({ scaleRef: 'scale-a', inherentLikelihood: likelihood, inherentImpact: impact });

/** A clean catalog: one object and more of every new type, every reference resolved. */
const ORG: CatalogObject[] = [
  ...HOTEL_CATALOG,
  { type: 'document', id: 'evidence-1', name: 'Evidence', revision: 1 },
  { type: 'position', id: 'position-a', name: 'Front desk lead', revision: 1, unitRef: unit, roleRefs: [role], head: true },
  { type: 'position', id: 'constructor', name: 'Porter', revision: 1 },
  { type: 'person', id: 'person-a', name: 'Ana Rivera', revision: 1, positionRefs: ['position-a', 'constructor'] },
  SCALE,
  { type: 'control', id: 'control-a', name: '=Daily check', revision: 1, ownerRef: role, kind: 'detective', method: 'manual', frequency: 'daily', key: true, evidenceRefs: ['evidence-1'] },
  risk('risk-a', { ownerRef: role, controlRefs: ['control-a'], ...assessed(4, 3), residualLikelihood: 2, residualImpact: 3, assessedOn: '2026-11-30' }),
];

/** Every odd stored form a reader accepts (RM-03 § 2.6), and read-only objects. */
const ODD: CatalogObject[] = [
  ...ORG,
  { type: 'position', id: 'position-false', name: 'False head', revision: 1, head: false, roleRefs: [] },
  { type: 'position', id: 'position-repeat', name: 'Repeated', revision: 1, roleRefs: [role, role] },
  { type: 'position', id: 'position-dangling', name: 'Dangling', revision: 1, unitRef: 'Night manager', roleRefs: ['role-ghost', 'Night auditor; a'] },
  { type: 'position', id: 'position-ro', name: 'Read only', revision: 1, head: 'yes', roleRefs: [1, 2] },
  { type: 'person', id: 'person-ro', name: 'Read only', revision: 1, positionRefs: 'none' },
  { type: 'risk-scale', id: 'scale-ro', name: 'Broken', revision: 1, likelihoodLevels: ['one'], impactLevels: 7, bands: 'x' },
  risk('risk-ro', { inherentLikelihood: 'high', inherentImpact: 2.5, assessedOn: '2026-13-01', ownerRef: 5, controlRefs: [''] }),
  risk('risk-half', { scaleRef: 'scale-a', inherentLikelihood: 9, controlRefs: ['control-a', 'control-a'] }),
  risk('risk-noscale', { scaleRef: 'scale-gone', inherentLikelihood: 3, inherentImpact: 3 }),
  { type: 'control', id: 'control-ro', name: 'Unknown token', revision: 1, kind: 'sometimes', key: 1, frequency: '=often' },
  { type: 'role', id: 'role-links', name: 'Bad links', revision: 1, poolLinks: 'oops' },
  { type: 'role', id: 'role-links-2', name: 'Extra members', revision: 1, poolLinks: [{ process: 'gone', pool: 'p;q', note: 'kept' }] },
];

const open = (catalog: readonly CatalogObject[]): ProjectDocument => decodeLilaArchive(encodeLila(hotelRepository(catalog))).document;
const find = (document: ProjectDocument, id: string): CatalogObject => document.catalog!.find((o) => o.id === id)!;
const workbookSheets = (document: ProjectDocument): ReadSheet[] => readCatalogSheets('c.xlsx', catalogWorkbook(document).bytes);
const csvSheets = (document: ProjectDocument, type: string): ReadSheet[] => readCatalogSheets(`${type}.csv`, strToU8(catalogCsv(document, type).text));
const writes = (plan: CatalogImportPlan) => plan.rows.filter((r) => r.action !== 'nothing');

/** The plan of one sheet given as `[keys, ...rows]`. */
const plan = (document: ProjectDocument, type: string, rows: unknown[][], options: { createWithIds?: boolean } = { createWithIds: true }) =>
  planCatalogImport(document, [{ name: type, rows: rows as ReadSheet['rows'] }], { ...XLSX, ...options });
const refusals = (p: CatalogImportPlan) => p.refused.map((r) => [r.row, r.column, r.reason]);

describe('the sheets', () => {
  test('one per type, in CATALOG_TYPES order, with the columns of § 10', () => {
    const sheets = workbookSheets(open(ORG));
    expect(sheets.map((s) => s.name)).toEqual([...CATALOG_TYPES]);
    const own = Object.fromEntries(sheets.map((s) => [s.name, s.rows[0]!.slice(4, -1).join(' ')]));
    expect(own).toEqual({
      role: 'unitRef unitRef.name poolLinks',
      unit: 'parentRef parentRef.name',
      system: 'ownerRef ownerRef.name url',
      document: 'ownerRef ownerRef.name url attachment.name attachment.size',
      position: 'unitRef unitRef.name roleRefs roleRefs.name head',
      person: 'positionRefs positionRefs.name',
      'risk-scale': 'likelihoodLevels impactLevels bands',
      risk: 'ownerRef ownerRef.name controlRefs controlRefs.name scaleRef scaleRef.name inherentLikelihood inherentImpact residualLikelihood residualImpact assessedOn',
      control: 'ownerRef ownerRef.name kind method frequency key evidenceRefs evidenceRefs.name',
    });
    for (const sheet of sheets) {
      expect(sheet.rows[0]!.slice(0, 4)).toEqual(['id', 'name', 'description', 'revision']);
      expect(sheet.rows[0]!.at(-1)).toBe('attributes');
    }
    const table = catalogTable(open(ORG), 'person');
    expect(table.rows[0]!.slice(4, 6)).toEqual(['position-a; constructor', 'Front desk lead; Porter']);
  });
});

describe('an unmodified export is a no-op', () => {
  const unchanged = (document: ProjectDocument, sheets: ReadSheet[], options: Parameters<typeof planCatalogImport>[2]): void => {
    const p = planCatalogImport(document, sheets, options);
    expect([p.refused, writes(p), p.companionEdits, p.wouldUpgrade]).toEqual([[], [], [], false]);
    expect(applyCatalogBatch(document, p.rows).document).toBe(document);
  };

  test('XLSX, every type, odd stored forms and read-only objects', () => {
    const document = open(ODD);
    expect(document.problems?.filter((p) => !p.message.includes('read-only')) ?? []).toEqual([]);
    const sheets = workbookSheets(document);
    expect(sheets.reduce((n, s) => n + s.rows.length - 1, 0)).toBe(document.catalog!.length);
    unchanged(document, sheets, XLSX);
  });

  test('CSV, every type', () => {
    const document = open(ODD);
    for (const type of CATALOG_TYPES) unchanged(document, csvSheets(document, type), { format: 'csv', type });
  });

  test.each(['en', 'es'] as const)('the risk register workbook (%s): the three sheets no-op, the summary is ignored', async (locale) => {
    const document = decodeLilaArchive(await riskHotelLila()).document;
    const sheets = readCatalogSheets('r.xlsx', (await riskRegisterWorkbook(document, locale)).bytes);
    const p = planCatalogImport(document, sheets, XLSX);
    expect([p.refused, writes(p), p.companionEdits]).toEqual([[], [], []]);
    expect(p.rows.length).toBe(document.catalog!.filter((o) => ['risk', 'control', 'risk-scale'].includes(o.type)).length);
    expect(p.ignoredSheets).toEqual(sheets.slice(3).map((s) => s.name));
    expect(p.ignoredSheets).toHaveLength(1);
  });

  test('a workbook of 2.0.0-alpha.5 (four sheets, no poolLinks column)', () => {
    const document = open(ODD);
    const old = ['role', 'unit', 'system', 'document'].map((type) => {
      const table = catalogTable(document, type);
      const columns = table.columns.filter((c) => c !== 'poolLinks');
      return { type, columns, rows: table.rows.map((row) => row.filter((_, at) => table.columns[at] !== 'poolLinks')) };
    });
    unchanged(document, readCatalogSheets('old.xlsx', catalogTableWorkbook(old).bytes), XLSX);
  });

  test('export, then import into an empty repository with given ids: every field arrives', () => {
    // A new band is written as `{ name, from }` (#771): a member this build does not know stays behind.
    const source = open(ORG.map((o) => (o === SCALE ? { ...SCALE, bands: [{ name: 'Low', from: 1 }, { name: 'High', from: 10 }] } : o)));
    const empty = open([]);
    const p = planCatalogImport(empty, workbookSheets(source), { ...XLSX, createWithIds: true });
    expect(p.refused).toEqual([]);
    const result = applyCatalogBatch(empty, p.rows);
    expect(result.refused).toEqual([]);
    const sorted = (d: ProjectDocument) => Object.fromEntries(d.catalog!.map((o) => [`${o.type}/${o.id}`, o]));
    expect(sorted(result.document)).toEqual(sorted(source));
  });
});

describe('cell kinds', () => {
  const document = open(ORG);
  const one = (type: string, key: string, cell: unknown, id = `${type}-new`) => plan(document, type, [['id', 'name', key], [id, 'N', cell]]);
  const changes = (type: string, key: string, cell: unknown) => {
    const p = one(type, key, cell);
    expect(p.refused).toEqual([]);
    return (p.rows[0]!.changes as Record<string, unknown>)[key];
  };
  const refusal = (type: string, key: string, cell: unknown) => {
    const p = one(type, key, cell);
    expect(p.rows).toEqual([]);
    expect(p.refused[0]).toMatchObject({ sheet: type, row: 2, column: key });
    return p.refused[0]!.reason;
  };

  test('enum', () => {
    expect(changes('control', 'kind', 'preventive')).toBe('preventive');
    expect(changes('control', 'kind', '')).toBeUndefined();
    expect(refusal('control', 'kind', 'Preventive control')).toBe('invalid');
    expect(refusal('control', 'method', 'constructor')).toBe('invalid');
  });

  test('boolean', () => {
    for (const cell of [true, 'TRUE', 'true', '1', 1]) expect(changes('control', 'key', cell)).toBe(true);
    for (const cell of [false, 'FALSE', 'false', '0', 0, '']) expect(changes('position', 'head', cell)).toBeUndefined();
    expect(refusal('position', 'head', 'yes')).toBe('cell-type');
    expect(refusal('position', 'head', 2)).toBe('cell-type');
  });

  test('integer, date and reference', () => {
    const sheet = (likelihood: unknown, day: unknown) => plan(document, 'risk', [['id', 'name', 'scaleRef', 'inherentLikelihood', 'inherentImpact', 'assessedOn'], ['risk-new', 'N', 'scale-a', likelihood, 1, day]]);
    expect(sheet('3', '2026-02-28').rows[0]!.changes).toMatchObject({ inherentLikelihood: 3, assessedOn: '2026-02-28' });
    expect(refusals(sheet('high', ''))).toEqual([[2, 'inherentLikelihood', 'cell-type']]);
    expect(refusals(sheet(true, ''))).toEqual([[2, 'inherentLikelihood', 'cell-type']]);
    expect(refusals(sheet(2.5, ''))).toEqual([[2, 'inherentLikelihood', 'invalid']]);
    for (const day of ['2026-02-30', '30/11/2026', 46000]) expect(refusals(sheet(1, day))).toEqual([[2, 'assessedOn', 'cell-type']]);
    const typed: ReadSheet = { name: 'risk', rows: [['id', 'name', 'assessedOn'], ['risk-new', 'N', 46000]], dates: [{ row: 2, column: 2 }] };
    expect(refusals(planCatalogImport(document, [typed], { ...XLSX, createWithIds: true }))).toEqual([[2, 'assessedOn', 'cell-type']]);
    expect(refusal('risk', 'scaleRef', 'Five')).toBe('invalid');
    expect(refusal('control', 'ownerRef', 'nobody')).toBe('no-reference');
  });

  test('id lists', () => {
    expect(changes('position', 'roleRefs', ` ${role} ;; `)).toEqual([role]);
    expect(changes('position', 'roleRefs', JSON.stringify([role]))).toEqual([role]);
    expect(changes('position', 'roleRefs', '')).toBeUndefined();
    expect(refusal('position', 'roleRefs', `${role}; ${role}`)).toBe('duplicate-reference');
    expect(refusal('position', 'roleRefs', '["a"')).toBe('invalid');
    expect(refusal('position', 'roleRefs', 'Night auditor')).toBe('invalid');
    expect(refusal('position', 'roleRefs', 'role-ghost')).toBe('no-reference');
  });

  test('JSON lists', () => {
    const levels = ['a', 'b'];
    const scale = (likelihood: unknown, bands: unknown) => plan(document, 'risk-scale', [['id', 'name', 'likelihoodLevels', 'impactLevels', 'bands'], ['s-new', 'S', likelihood, JSON.stringify(levels), bands]]);
    expect(scale(JSON.stringify(levels), '').rows[0]!.changes).toEqual({ name: 'S', likelihoodLevels: levels, impactLevels: levels });
    for (const bad of ['{not', '"a"', '{"a":1}', 'null', '["a"]', `${'['.repeat(20000)}${']'.repeat(20000)}`, '']) {
      expect(refusals(scale(bad, ''))).toEqual([[2, bad === '' ? undefined : 'likelihoodLevels', 'invalid']]);
    }
    expect(refusals(scale(JSON.stringify(levels), '[{"name":"x","from":2}]'))).toEqual([[2, 'bands', 'invalid']]);
    expect(refusals(scale(7, ''))).toEqual([[2, 'likelihoodLevels', 'cell-type']]);
    expect(refusal('role', 'poolLinks', `[{"process":"p","pool":"x","deep":${'['.repeat(30000)}${']'.repeat(30000)}}]`)).toBe('invalid');
    expect(refusal('role', 'poolLinks', '[{"process":"gone","pool":"x"}]')).toBe('no-reference');
  });

  test('unknown members of stored objects stay through an edit of the same cell', () => {
    const edited = applyCatalogEdits(document, [
      { type: 'risk-scale', id: 'scale-a', baseRevision: 1, key: 'bands', text: '[{"name":"Low","from":1,"color":"kept"},{"name":"Top","from":10}]' },
    ]);
    expect(find(edited.document, 'scale-a').bands).toEqual([{ name: 'Low', from: 1, color: 'kept' }, { name: 'Top', from: 10 }]);
  });

  test('an imported bands cell without them keeps the unknown members of the stored bands', () => {
    const p = plan(document, 'risk-scale', [['id', 'name', 'revision', 'bands'], ['scale-a', 'Five', 1, '[{"name":"Low","from":1},{"name":"Top","from":12}]']]);
    expect(p.refused).toEqual([]);
    expect(find(applyCatalogBatch(document, p.rows).document, 'scale-a').bands).toEqual([{ name: 'Low', from: 1, color: 'kept' }, { name: 'Top', from: 12 }]);
  });

  test('a missing column is untouched, an empty cell removes the field', () => {
    const p = plan(document, 'position', [['id', 'name', 'revision', 'head'], ['position-a', 'Front desk lead', 1, '']]);
    expect(p.rows[0]!.changes).toEqual({ head: null });
    expect(find(applyCatalogBatch(document, p.rows).document, 'position-a')).toMatchObject({ roleRefs: [role], unitRef: unit });
  });

  test('read-only rows: unchanged is a no-op, changed is refused', () => {
    const odd = open(ODD);
    for (const [type, key, cell] of [['control', 'kind', 'preventive'], ['control', 'kind', ''], ['position', 'head', 'TRUE'], ['person', 'positionRefs', ''], ['risk-scale', 'bands', ''], ['risk', 'inherentLikelihood', 2]] as const) {
      const id = type === 'risk-scale' ? 'scale-ro' : `${type}-ro`;
      const p = plan(odd, type, [['id', 'name', 'revision', key], [id, find(odd, id).name, 1, cell]]);
      expect([p.rows, p.refused.map((r) => r.reason)], `${id} ${key}=${cell}`).toEqual([[], ['read-only']]);
    }
  });
});

describe('assessments and scales against the state after the whole import', () => {
  const catalog = [SCALE, risk('r1', assessed(5)), risk('r2', assessed(2)), risk('r3'), risk('r4', assessed(2))];
  const document = open(catalog);
  const row = (at: number, type: PlannedRow['type'], id: string, changes: Record<string, unknown>): PlannedRow => ({
    sheet: type, row: at, type, action: 'update', id, baseRevision: 1, fields: Object.keys(changes), changes,
  });
  const three = { likelihoodLevels: ['a', 'b', 'c'], bands: null };
  const summary = (rows: PlannedRow[]) => {
    const result = applyCatalogBatch(document, rows);
    return [result.applied, result.refused.map((r) => [r.row, r.column, r.reason])];
  };

  test('incomplete, out of scale and without a scale are refused; the other rows apply', () => {
    expect(summary([
      row(2, 'risk', 'r3', { scaleRef: 'scale-a', inherentLikelihood: 1 }),
      row(3, 'risk', 'r2', { inherentLikelihood: 9 }),
      row(4, 'risk', 'r4', { scaleRef: null }),
      row(5, 'risk', 'r1', { residualLikelihood: 1, residualImpact: 1 }),
    ])).toEqual([1, [[2, 'inherentImpact', 'invalid'], [3, 'inherentLikelihood', 'invalid'], [4, 'scaleRef', 'invalid']]]);
  });

  test('values on a stored scale that no object is are refused, as assessRisk does', () => {
    const odd = open([risk('r1', { ...assessed(1), scaleRef: 'gone' })]);
    expect(applyCatalogBatch(odd, [row(2, 'risk', 'r1', { inherentLikelihood: 3 })]).refused.map((r) => r.reason)).toEqual(['no-reference']);
    expect(applyCatalogBatch(odd, [row(2, 'risk', 'r1', { inherentLikelihood: null, inherentImpact: null })]).applied).toBe(1);
  });

  test('a scale shrinks when the same import lowers the values above it', () => {
    expect(summary([row(2, 'risk-scale', 'scale-a', three), row(3, 'risk', 'r1', { inherentLikelihood: 3 })])).toEqual([2, []]);
  });

  test('a scale does not shrink under a value, stored or written', () => {
    expect(summary([row(2, 'risk-scale', 'scale-a', three)])).toEqual([0, [[2, 'likelihoodLevels', 'invalid']]]);
    expect(summary([row(2, 'risk-scale', 'scale-a', three), row(3, 'risk', 'r1', { inherentLikelihood: 1 }), row(4, 'risk', 'r2', { inherentLikelihood: 5 })]))
      .toEqual([2, [[2, 'likelihoodLevels', 'invalid']]]);
  });

  test('a refused row that puts a high value back refuses the shrink, and the rows are checked again', () => {
    const grown = { likelihoodLevels: ['a', 'b', 'c'], impactLevels: ['a', 'b', 'c', 'd', 'e', 'f'], bands: null };
    // r1 stays at 5 (its row is half a pair), so the scale stays; r2 then has no impact level 6.
    expect(summary([
      row(2, 'risk-scale', 'scale-a', grown),
      row(3, 'risk', 'r1', { inherentLikelihood: 1, inherentImpact: null }),
      row(4, 'risk', 'r2', { inherentImpact: 6 }),
      row(5, 'risk', 'r4', { inherentLikelihood: 4 }),
    ])).toEqual([1, [[2, 'likelihoodLevels', 'invalid'], [3, 'inherentImpact', 'invalid'], [4, 'inherentImpact', 'invalid']]]);
  });

  test('an import creates no scale of its own', () => {
    const none = open([risk('r1')]);
    const p = plan(none, 'risk', [['id', 'name', 'revision', 'inherentLikelihood', 'inherentImpact'], ['r1', 'r1', 1, 2, 2]]);
    expect([p.rows, refusals(p)]).toEqual([[], [[2, 'scaleRef', 'invalid']]]);
  });

  test('random batches: whatever applies is valid against the final catalog', () => {
    let seed = 880;
    const random = <T>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length]!;
    const scales: CatalogObject[] = ['s1', 's2'].map((id) => ({ ...SCALE, id, bands: [] }));
    const base = open([...scales, ...Array.from({ length: 6 }, (_, i) => risk(`r${i}`, { scaleRef: i % 2 ? 's1' : 's2', inherentLikelihood: 1 + (i % 5), inherentImpact: 1 }))]);
    const sizes = [2, 3, 5, 7];
    let applied = 0;
    for (let round = 0; round < 1500; round++) {
      const rows: PlannedRow[] = [];
      for (const id of ['s1', 's2']) {
        if (random([true, false])) rows.push(row(rows.length + 2, 'risk-scale', id, { [random(['likelihoodLevels', 'impactLevels'])]: Array(random(sizes)).fill('l'), bands: null }));
      }
      for (let i = 0; i < 6; i++) {
        if (random([true, false])) continue;
        const changes: Record<string, unknown> = {};
        for (const field of ['inherentLikelihood', 'inherentImpact']) if (random([true, false])) changes[field] = random([null, 1, 3, 5, 7]);
        if (random([true, false, false])) changes.scaleRef = random(['s1', 's2', 'gone', null]);
        rows.push(row(rows.length + 2, 'risk', `r${i}`, changes));
      }
      const result = applyCatalogBatch(base, rows);
      applied += result.applied;
      for (const o of result.document.catalog!.filter((x) => x.type === 'risk')) {
        const before = find(base, o.id);
        const [l, i] = [o.inherentLikelihood, o.inherentImpact] as (number | undefined)[];
        expect((l === undefined) === (i === undefined), `${round} ${o.id} pair`).toBe(true);
        if (l === undefined) continue;
        const scale = result.document.catalog!.find((x) => x.type === 'risk-scale' && x.id === o.scaleRef);
        expect(scale, `${round} ${o.id} scale`).toBeDefined();
        const [nl, ni] = [(scale!.likelihoodLevels as string[]).length, (scale!.impactLevels as string[]).length];
        expect(l! <= nl && i! <= ni, `${round} ${o.id} ${l}×${i} on ${nl}×${ni}, was ${JSON.stringify(before)}`).toBe(true);
      }
    }
    expect(applied).toBeGreaterThan(1000);
  });
});

describe('table edits of the new kinds', () => {
  const document = open(ORG);
  const edit = (type: string, id: string, key: string, text: string) => ({ type, id, baseRevision: 1, key, text });

  test('apply together, and one refused cell writes nothing', () => {
    const good = [
      edit('position', 'position-a', 'head', ''),
      edit('person', 'person-a', 'positionRefs', 'constructor'),
      edit('control', 'control-a', 'kind', 'corrective'),
      edit('risk', 'risk-a', 'inherentLikelihood', '5'),
      edit('risk', 'risk-a', 'assessedOn', '2026-12-01'),
      edit('role', role, 'poolLinks', ''),
    ];
    const done = applyCatalogEdits(document, good);
    expect([done.refusals, done.changed]).toEqual([[], true]);
    expect(find(done.document, 'risk-a')).toMatchObject({ revision: 2, inherentLikelihood: 5, assessedOn: '2026-12-01' });
    expect(find(done.document, 'position-a').head).toBeUndefined();
    for (const bad of [edit('control', 'control-a', 'method', 'by hand'), edit('risk', 'risk-a', 'inherentImpact', '9'), edit('person', 'person-a', 'positionRefs.name', 'Porter')]) {
      const refused = applyCatalogEdits(document, [...good.filter((e) => e.id !== bad.id), bad]);
      expect([refused.changed, refused.document === document, refused.refusals.map((r) => r.key)], bad.key).toEqual([false, true, [bad.key]]);
    }
  });

  test('the text a cell shows changes nothing; clearing an odd value is a change', () => {
    const odd = open(ODD);
    const shown = applyCatalogEdits(odd, [edit('position', 'position-repeat', 'roleRefs', `${role}; ${role}`), edit('position', 'position-false', 'head', 'FALSE')]);
    expect([shown.refusals, shown.changed]).toEqual([[], false]);
    const cleared = applyCatalogEdits(odd, [edit('position', 'position-repeat', 'roleRefs', '')]);
    expect(find(cleared.document, 'position-repeat').roleRefs).toBeUndefined();
  });
});

describe('time bounds', () => {
  const within = <T>(work: () => T): T => {
    const started = performance.now();
    const result = work();
    expect(performance.now() - started).toBeLessThan(5000);
    return result;
  };

  test('synthetic-org-l: plan and apply', () => {
    const document = syntheticOrg('l');
    const sheets = workbookSheets(document);
    const p = within(() => planCatalogImport(document, sheets, XLSX));
    expect([p.refused.length, writes(p).length]).toEqual([0, 0]);
  });

  test('a chain of 15,000 scales and risks, each refusal causing the next', () => {
    const many = 15_000;
    const scales: CatalogObject[] = Array.from({ length: many }, (_, i) => ({ ...SCALE, id: `s${i}`, bands: [] }));
    // `z` keeps the first scale at five impact levels; risk `r<k>` is stored above three on the next one.
    const risks = [risk('z', { scaleRef: 's0', inherentLikelihood: 1, inherentImpact: 4 }),
      ...Array.from({ length: many - 1 }, (_, i) => risk(`r${i}`, { scaleRef: `s${i + 1}`, inherentLikelihood: 1, inherentImpact: 4 }))];
    const update = (at: number, type: PlannedRow['type'], id: string, changes: Record<string, unknown>): PlannedRow => ({
      sheet: type, row: at, type, action: 'update', id, baseRevision: 1, fields: Object.keys(changes), changes,
    });
    // Each scale gains likelihood levels and loses impact levels; each risk moves down one scale, using the new ones.
    const rows = [
      ...scales.map((s, i) => update(i + 2, 'risk-scale', s.id, { likelihoodLevels: Array(7).fill('l'), impactLevels: ['a', 'b', 'c'], bands: null })),
      ...risks.slice(1).map((r, i) => update(i + 2, 'risk', r.id, { scaleRef: `s${i}`, inherentLikelihood: 6, inherentImpact: 1 })),
    ];
    const document: ProjectDocument = { ...syntheticOrg('s'), catalog: [...scales, ...risks] };
    const result = within(() => applyCatalogBatch(document, rows));
    expect([result.applied, result.refused.length]).toEqual([0, many * 2 - 1]);
  }, 20_000);

  test('65,535 persons, planned and applied', () => {
    const rows = [['id', 'name', 'positionRefs'], ...Array.from({ length: 65_535 }, (_, i) => [`person-${i}`, `N ${i}`, ''])];
    const empty = { ...syntheticOrg('s'), catalog: [] };
    const p = within(() => plan(empty, 'person', rows));
    expect(writes(p)).toHaveLength(65_535);
    expect(within(() => applyCatalogBatch(empty, p.rows)).applied).toBe(65_535);
  }, 30_000);

  test('a long list whose targets fall one round after another', () => {
    const many = 15_000;
    const create = (at: number, type: PlannedRow['type'], id: string, changes: Record<string, unknown>): PlannedRow => ({
      sheet: type, row: at, type, action: 'create', id, fields: Object.keys(changes), changes: { name: id, ...changes },
    });
    const rows = [
      ...Array.from({ length: many }, (_, i) => create(i + 2, 'unit', `u${i}`, { parentRef: i === many - 1 ? 'gone' : `u${i + 1}` })),
      ...Array.from({ length: many }, (_, i) => create(i + 2, 'position', `p${i}`, { unitRef: `u${i}` })),
      create(2, 'person', 'everyone', { positionRefs: Array.from({ length: many }, (_, i) => `p${i}`) }),
    ];
    const result = within(() => applyCatalogBatch({ ...syntheticOrg('s'), catalog: [] }, rows));
    expect([result.applied, result.refused.length]).toEqual([0, many * 2 + 1]);
  }, 20_000);
});
