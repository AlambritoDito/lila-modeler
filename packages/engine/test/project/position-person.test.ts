/**
 * The `position` and `person` types (#781, RM-03 § 2.6, § 4, § 8) on the synthetic "Hotel org" of
 * `fixtures/hotel-org.ts`.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  adoptReference,
  applyCatalogBatch,
  applyCatalogEdits,
  CatalogError,
  catalogColumns,
  catalogCsv,
  catalogFieldProblems,
  catalogWorkbook,
  createCatalogObject,
  decodeLila,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  isEditableCatalogObject,
  isKnownCatalogType,
  lintCatalog,
  listCatalog,
  planCatalogImport,
  readCatalogSheets,
  updateCatalogObject,
  usageIndex,
  type CatalogObject,
  type CatalogProblem,
  type ProjectDocument,
} from '../../src/project/index.js';
import { catalogObjectText } from '../../src/project/catalog.js';
import { AUDITOR, FRONT_OFFICE, HOTEL_CATALOG, RECEPTION_DESK, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './fixtures/hotel.js';
import {
  ANA, BEN, CASHIER, CHEN, CONCIERGE, DANA, DAY_RECEPTIONIST, EMIL, FRONT_OFFICE_MANAGER, GHOST_POSITION, NIGHT_RECEPTIONIST,
  HOTEL_ORG_CATALOG, hotelOrgRepository,
} from './fixtures/hotel-org.js';

async function refusal(work: () => unknown): Promise<CatalogProblem> {
  try {
    await work();
  } catch (error) {
    expect(error).toBeInstanceOf(CatalogError);
    return (error as CatalogError).problem;
  }
  throw new Error('not refused');
}

const byId = (document: ProjectDocument, id: string): CatalogObject | undefined => document.catalog?.find((o) => o.id === id);
const decoded = (): ProjectDocument => decodeLila(encodeLila(hotelOrgRepository()));

describe.each([['in memory', hotelOrgRepository], ['decoded', decoded]] as const)('the Hotel org, %s', (_name, open) => {
  test('opens without problems, both types known, positions in catalog order', () => {
    const document = open();
    expect(document.problems ?? []).toEqual([]);
    expect([isKnownCatalogType('position'), isKnownCatalogType('person')]).toEqual([true, true]);
    expect(listCatalog(document, { type: 'position' }).map((o) => o.name)).toEqual(['Cashier', 'Receptionist (day)', 'Receptionist (night)', 'Concierge', 'Front office manager']);
  });

  test('the usage index reads unitRef, roleRefs and positionRefs', async () => {
    const { uses, unresolved } = await usageIndex(open());
    expect(uses[`unit/${RECEPTION_DESK}`]).toEqual([
      { object: `position/${DAY_RECEPTIONIST}`, field: 'unitRef' },
      { object: `position/${NIGHT_RECEPTIONIST}`, field: 'unitRef' },
      { object: `role/${RECEPTIONIST}`, field: 'unitRef' },
    ]);
    expect(uses[`role/${RECEPTIONIST}`]!.slice(3)).toEqual([
      { object: `position/${DAY_RECEPTIONIST}`, field: 'roleRefs' },
      { object: `position/${NIGHT_RECEPTIONIST}`, field: 'roleRefs' },
    ]);
    expect(uses[`position/${CASHIER}`]).toEqual([{ object: `person/${CHEN}`, field: 'positionRefs' }]);
    expect(uses[`position/${DAY_RECEPTIONIST}`]).toEqual([{ object: `person/${BEN}`, field: 'positionRefs' }, { object: `person/${DANA}`, field: 'positionRefs' }]);
    expect(unresolved).toContainEqual({ object: `person/${DANA}`, field: 'positionRefs', type: 'position', id: GHOST_POSITION });
  });

  test('the lint ends with the dangling position and then the repeated role', async () => {
    expect((await lintCatalog(open())).slice(5).map((w) => [w.code, w.message])).toEqual([
      ['W-REF-SIN-CATALOGO', `person/${DANA}: the positionRefs reference "${GHOST_POSITION}" matches no position object in the catalog; it is kept as it is.`],
      ['W-REF-DUPLICADA', `position/${NIGHT_RECEPTIONIST}: roleRefs lists "${RECEPTIONIST}" more than once; it counts once.`],
    ]);
  });
});

describe('writes', () => {
  const document = hotelOrgRepository();

  test('create leaves head: false out and writes the fields in order', () => {
    const { object } = createCatalogObject(document, { type: 'position', name: 'Night auditor', head: false, roleRefs: [AUDITOR], unitRef: FRONT_OFFICE });
    expect(object.id).toMatch(/^position-[0-9a-z]{12}$/);
    expect(Object.keys(JSON.parse(catalogObjectText(object)) as object)).toEqual(['type', 'id', 'name', 'revision', 'unitRef', 'roleRefs']);
    expect(createCatalogObject(document, { type: 'person', name: 'Fay', positionRefs: [] }).object).not.toHaveProperty('positionRefs');
  });

  test.each([
    [{ roleRefs: [RECEPTIONIST, RECEPTIONIST] }, { reason: 'duplicate-reference', field: 'roleRefs' }],
    [{ roleRefs: ['role-h0gh0st0000r'] }, { reason: 'no-reference' }],
    [{ roleRefs: [FRONT_OFFICE] }, { reason: 'no-reference', found: 'unit' }],
    [{ head: 'yes' }, { reason: 'invalid', detail: '"head" must be true or false.' }],
    [{ roleRefs: AUDITOR }, { reason: 'invalid' }],
    [{ unitRef: 'Front office' }, { reason: 'invalid' }],
  ])('refuses %j', async (fields, expected) => {
    expect(await refusal(() => createCatalogObject(document, { type: 'position', name: 'X', ...fields }))).toMatchObject(expected);
  });

  test('a list entry outside the grammar is invalid, and person has no unitRef', async () => {
    const update = { id: ANA, baseRevision: 1 };
    expect(await refusal(() => updateCatalogObject(document, { ...update, positionRefs: ['Front office manager'] })))
      .toEqual({ reason: 'invalid', detail: '"positionRefs" must be a list of object ids (^[a-z0-9][a-z0-9-]{0,63}$).' });
    expect(await refusal(() => updateCatalogObject(document, { ...update, unitRef: FRONT_OFFICE }))).toEqual({ reason: 'unknown-field', type: 'person', field: 'unitRef' });
  });

  test('a stored dangling id does not stop a rename or an added position', () => {
    expect(updateCatalogObject(document, { id: DANA, baseRevision: 1, name: 'Dana K.' }).object.revision).toBe(2);
    const positionRefs = [DAY_RECEPTIONIST, GHOST_POSITION, CASHIER];
    expect(updateCatalogObject(document, { id: DANA, baseRevision: 1, positionRefs }).object).toMatchObject({ positionRefs, revision: 2 });
  });

  test('in a batch, a repeated id is duplicate-reference and an empty list is not written', () => {
    const row = (sheetRow: number, id: string, changes: Record<string, unknown>) =>
      ({ sheet: 'position', row: sheetRow, type: 'position' as const, action: 'update' as const, id, baseRevision: 1, fields: Object.keys(changes), changes });
    const result = applyCatalogBatch(document, [row(2, DAY_RECEPTIONIST, { roleRefs: [AUDITOR, AUDITOR] }), row(3, FRONT_OFFICE_MANAGER, { roleRefs: [] })]);
    expect(result.refused.map((r) => [r.row, r.column, r.reason])).toEqual([[2, 'roleRefs', 'duplicate-reference']]);
    expect(byId(result.document, FRONT_OFFICE_MANAGER)).not.toHaveProperty('roleRefs');
  });

  test('head: false and an empty list remove the field', () => {
    const { object } = updateCatalogObject(document, { id: FRONT_OFFICE_MANAGER, baseRevision: 1, head: false, roleRefs: [] });
    expect(object).not.toHaveProperty('head');
    expect(object).not.toHaveProperty('roleRefs');
  });
});

describe('safe delete', () => {
  const document = hotelOrgRepository();

  test('a role in use by positions is refused, replaced or removed', async () => {
    const inUse = await refusal(() => deleteCatalogObject(document, { id: RECEPTIONIST }));
    expect(inUse.reason === 'in-use' && inUse.uses).toHaveLength(5);
    const replaced = await deleteCatalogObject(document, { id: RECEPTIONIST, replaceWith: SHIFT_SUPERVISOR });
    expect(replaced.change.updated).toEqual([`position/${DAY_RECEPTIONIST}`, `position/${NIGHT_RECEPTIONIST}`]);
    expect(byId(replaced.document, DAY_RECEPTIONIST)).toMatchObject({ roleRefs: [SHIFT_SUPERVISOR], revision: 2 });
    expect(byId(replaced.document, NIGHT_RECEPTIONIST)).toMatchObject({ roleRefs: [SHIFT_SUPERVISOR, AUDITOR], revision: 2 });
    const removed = await deleteCatalogObject(document, { id: RECEPTIONIST, removeReferences: true });
    expect(byId(removed.document, DAY_RECEPTIONIST)).not.toHaveProperty('roleRefs');
    expect(byId(removed.document, NIGHT_RECEPTIONIST)).toMatchObject({ roleRefs: [AUDITOR] });
  });

  test('a unit, a position and a person', async () => {
    const unit = await deleteCatalogObject(document, { id: RECEPTION_DESK, replaceWith: FRONT_OFFICE });
    expect(unit.change.updated).toEqual([`position/${DAY_RECEPTIONIST}`, `position/${NIGHT_RECEPTIONIST}`, `role/${RECEPTIONIST}`]);
    for (const id of [DAY_RECEPTIONIST, NIGHT_RECEPTIONIST, RECEPTIONIST]) expect(byId(unit.document, id)).toMatchObject({ unitRef: FRONT_OFFICE });
    const position = await deleteCatalogObject(document, { id: CASHIER, removeReferences: true });
    expect(byId(position.document, CHEN)).toMatchObject({ positionRefs: [NIGHT_RECEPTIONIST], revision: 2 });
    expect((await deleteCatalogObject(document, { id: EMIL })).change.deleted).toEqual([`person/${EMIL}`]);
  });

  test('constructor is a person id like any other (#762)', () => {
    const without = hotelOrgRepository([...HOTEL_ORG_CATALOG.filter((o) => o.id !== CASHIER), { type: 'person', id: 'constructor', name: 'Gus', revision: 1 }]);
    const opened = decodeLila(encodeLila(without));
    expect(updateCatalogObject(opened, { id: 'constructor', baseRevision: 1, positionRefs: [CONCIERGE] }).object.revision).toBe(2);
  });
});

describe('an unreadable field (RM-03 § 2.6)', () => {
  const file = 'catalog/position/position-h7b4dh34d000.json';
  // Hand-formatted: `id` before `type`, four spaces.
  const text = `${JSON.stringify({ id: 'position-h7b4dh34d000', type: 'position', name: 'Bad head', revision: 1, roleRefs: [AUDITOR], head: 'yes' }, null, 4)}\n`;
  const archive = (): Uint8Array => zipSync({ ...unzipSync(encodeLila(hotelOrgRepository())), [file]: strToU8(text) });

  test('loads read-only, is reported once, keeps its bytes and counts as a use', async () => {
    const { document, preserved } = decodeLilaArchive(archive());
    expect(document.problems).toEqual([{ file, message: '"head" must be true or false. Loaded read-only; kept as is.' }]);
    const object = byId(document, 'position-h7b4dh34d000')!;
    expect(listCatalog(document, { type: 'position' })).toContain(object);
    expect(isEditableCatalogObject(object)).toBe(false);
    expect(catalogColumns(object).every((c) => !c.editable)).toBe(true);
    expect((await usageIndex(document)).uses[`role/${AUDITOR}`]).toContainEqual({ object: `position/${object.id}`, field: 'roleRefs' });
    expect(strFromU8(unzipSync(encodeLila(document, preserved))[file]!)).toBe(text);
    const locked = { reason: 'read-only', type: 'position', id: object.id };
    expect(await refusal(() => updateCatalogObject(document, { id: object.id, baseRevision: 1, name: 'x' }))).toEqual(locked);
    expect(await refusal(() => deleteCatalogObject(document, { id: object.id }))).toEqual(locked);
    expect(await refusal(() => deleteCatalogObject(document, { id: AUDITOR, removeReferences: true }))).toEqual(locked);
    expect(await refusal(() => deleteCatalogObject(document, { id: AUDITOR, replaceWith: SHIFT_SUPERVISOR }))).toEqual(locked);
    expect(() => updateCatalogObject(document, { id: object.id, baseRevision: 1, name: 'x' })).toThrow(/has a field this build cannot read/);
  });

  test('a reference that is not in the catalog cannot be adopted through it', async () => {
    const bad: CatalogObject = { type: 'position', id: 'position-bad', name: 'Bad', revision: 1, unitRef: 'Spa', head: 'yes' };
    const document = hotelOrgRepository([...HOTEL_ORG_CATALOG, bad]);
    expect(await refusal(() => adoptReference(document, { type: 'unit', ref: 'Spa' }))).toMatchObject({ reason: 'read-only', id: 'position-bad' });
  });

  test('the first invalid field in type order is named', () => {
    expect(catalogFieldProblems({ type: 'position', id: 'p', name: 'p', revision: 1, head: 1, roleRefs: [1], unitRef: 2 })).toEqual([
      '"unitRef" must be text: the id of an object.',
      '"roleRefs" must be a list of object ids.',
      '"head" must be true or false.',
    ]);
    expect(catalogFieldProblems({ type: 'person', id: 'p', name: 'p', revision: 1, positionRefs: null })).toEqual(['"positionRefs" must be a list of object ids.']);
  });
});

describe('positions and persons have their tables (#880)', () => {
  test('one sheet each, the four A1 sheets unchanged in what they hold', () => {
    const org = hotelOrgRepository();
    const workbook = catalogWorkbook(org);
    expect(workbook.report.unknownTypes).toBe(0);
    const sheets = readCatalogSheets('x.xlsx', workbook.bytes);
    const before = readCatalogSheets('x.xlsx', catalogWorkbook(hotelRepository(HOTEL_CATALOG)).bytes);
    expect(sheets.filter((s) => s.name !== 'position' && s.name !== 'person')).toEqual(before.filter((s) => s.name !== 'position' && s.name !== 'person'));
    expect(catalogCsv(org, 'position').text.split('\r\n')[0]).toBe('id,name,description,revision,unitRef,unitRef.name,roleRefs,roleRefs.name,head,attributes');
    const plan = planCatalogImport(org, sheets, { format: 'xlsx' });
    expect([plan.refused, plan.rows.filter((r) => r.action !== 'nothing'), plan.companionEdits]).toEqual([[], [], []]);
    const edited = applyCatalogEdits(org, [{ type: 'position', id: CONCIERGE, baseRevision: 1, key: 'name', text: 'Porter' }]);
    expect([edited.refusals, edited.changed]).toEqual([[], true]);
  });
});
