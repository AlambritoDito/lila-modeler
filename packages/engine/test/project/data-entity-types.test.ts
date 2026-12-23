/**
 * The `data-entity` type (#1245, RM-08 § 3, § 4, § 6, § 7, § 11): field rules, read-only, writes and
 * the entry rules of § 3.4, usage, the sheet, its import and the table cells, on the products Hotel.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  applyCatalogEdits,
  CATALOG_TYPES,
  CatalogError,
  catalogCsv,
  catalogTable,
  catalogWorkbook,
  createCatalogObject,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  planCatalogImport,
  readCatalogSheets,
  updateCatalogObject,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { BOOKING, DATA_OBJECTS, entity, GUEST, PRODUCT_MANAGER, productsHotel, productsHotelLila } from './fixtures/products-hotel.js';

const find = (document: ProjectDocument, id: string): CatalogObject => document.catalog!.find((o) => o.type === 'data-entity' && o.id === id)!;
const fieldsOf = (document: ProjectDocument, id: string): unknown => find(document, id)['dataFields'];
const update = (document: ProjectDocument, dataFields: unknown) =>
  updateCatalogObject(document, { id: BOOKING, type: 'data-entity', baseRevision: find(document, BOOKING).revision, dataFields });
const DETAIL = '"dataFields" must be a list of 1 to 100 { "name", "description" } entries: one line of text each, at most 80 and 240 characters.';
const BRACKET = '"dataFields" starts with "[", so it is read as JSON, and it is not valid JSON: write the list as JSON, or put another entry first.';
const largest = Array.from({ length: 100 }, () => ({ name: 'n'.repeat(80), description: 'd'.repeat(240) }));
const BAD: [string, unknown][] = [
  ['not a list', 'x'],
  ['null', null],
  ['101 entries', Array.from({ length: 101 }, () => ({ name: 'a' }))],
  ['a name of 81 units', [{ name: 'n'.repeat(81) }]],
  ['a description of 241', [{ name: 'a', description: 'd'.repeat(241) }]],
  ['an empty name', [{ name: '' }]],
  ['a blank name', [{ name: ' \t' }]],
  ['no name', [{ description: 'x' }]],
  ['a name that is not text', [{ name: 1 }]],
  ['an empty description', [{ name: 'a', description: '' }]],
  ['a description that is not text', [{ name: 'a', description: null }]],
  ['two lines', [{ name: 'a\nb' }]],
  ['a line separator', [{ name: 'a', description: 'b\u2028c' }]],
  ['a C1 control', [{ name: 'a\u0085' }]],
  ['an entry that is text', ['a']],
  ['an entry that is a list', [['a']]],
];

describe('the data entities of the products Hotel', () => {
  test('load editable and save the same bytes; `data-entity` comes after `product`', () => {
    const { document } = decodeLilaArchive(productsHotelLila());
    expect(document.problems ?? []).toEqual([]);
    expect(encodeLila(document)).toEqual(productsHotelLila());
    expect(CATALOG_TYPES.slice(CATALOG_TYPES.indexOf('product'))).toEqual(['product', 'data-entity']);
  });

  test.each(BAD)('%s: refused on write; in a file, read-only and kept', (_, dataFields) => {
    const before = productsHotel();
    if (dataFields !== null) {
      expect(() => update(before, dataFields)).toThrow(expect.objectContaining({ problem: { reason: 'invalid', detail: DETAIL } }));
      expect(() => createCatalogObject(before, { type: 'data-entity', name: 'X', dataFields })).toThrow(CatalogError);
    }
    const text = `${JSON.stringify(entity(BOOKING, 'Booking', dataFields), null, 2)}\n`;
    const path = `catalog/data-entity/${BOOKING}.json`;
    const { document, preserved } = decodeLilaArchive(zipSync({ ...unzipSync(productsHotelLila()), [path]: strToU8(text) }));
    expect(document.problems).toEqual([expect.objectContaining({ file: path, message: `${DETAIL} Loaded read-only; kept as is.` })]);
    expect(() => update(document, [{ name: 'a' }])).toThrow(expect.objectContaining({ problem: expect.objectContaining({ reason: 'read-only' }) }));
    expect(new TextDecoder().decode(unzipSync(encodeLila(document, preserved))[path])).toBe(text);
  });

  test('the bounds themselves are valid; a tab is one line; `[]` removes the field', () => {
    const at = update(productsHotel(), largest);
    expect(fieldsOf(at.document, BOOKING)).toEqual(largest);
    expect(decodeLilaArchive(encodeLila(at.document)).document.problems ?? []).toEqual([]);
    expect(update(productsHotel(), [{ name: 'a\tb' }]).changed).toBe(true);
    expect(find(update(productsHotel(), []).document, BOOKING)).not.toHaveProperty('dataFields');
    expect(find(createCatalogObject(productsHotel(), { type: 'data-entity', name: 'X', dataFields: [] }).document, find(productsHotel(), GUEST).id)).toBeDefined();
  });

  test('`dataFields` and `attributes` are two things', () => {
    const made = createCatalogObject(productsHotel(), { type: 'data-entity', name: 'X', dataFields: [{ name: 'Retention' }] }).object;
    expect(made).not.toHaveProperty('attributes');
    const other = createCatalogObject(productsHotel(), { type: 'data-entity', name: 'Y', attributes: [{ name: 'Retention', value: '5 years' }] }).object;
    expect(other).not.toHaveProperty('dataFields');
    expect(() => createCatalogObject(productsHotel(), { type: 'role', name: 'R', dataFields: [{ name: 'a' }] })).toThrow(/no field "dataFields"/);
  });

  test('the owner is a use of the role, checked on write and freed by a safe delete', async () => {
    const owned = updateCatalogObject(productsHotel(), { id: GUEST, baseRevision: 1, ownerRef: PRODUCT_MANAGER }).document;
    const uses = (await usageIndex(owned)).uses[`role/${PRODUCT_MANAGER}`];
    expect(uses).toContainEqual({ object: `data-entity/${GUEST}`, field: 'ownerRef' });
    expect(() => updateCatalogObject(owned, { id: BOOKING, baseRevision: 1, ownerRef: GUEST })).toThrow(/matches no role/);
    await expect(deleteCatalogObject(owned, { id: PRODUCT_MANAGER, type: 'role' })).rejects.toThrow(CatalogError);
    const freed = await deleteCatalogObject(owned, { id: PRODUCT_MANAGER, type: 'role', removeReferences: true });
    expect(find(freed.document, GUEST)).not.toHaveProperty('ownerRef');
  });
});

describe('the members this build does not know (§ 3.4)', () => {
  const kept = [{ name: 'Arrival', description: 'The first night', unit: 'day' }, { name: 'Nights' }, { name: 'Nights', unit: 'n' }];
  const start = () => productsHotel(entity(BOOKING, 'Booking', kept));

  test('an entry given with the same two members is written as the stored one, in any position', () => {
    const next = update(start(), [{ name: 'Nights' }, { name: 'Arrival', description: 'The first night' }, { name: 'Nights' }, { name: 'Nights' }]).document;
    expect(fieldsOf(next, BOOKING)).toEqual([kept[1], kept[0], kept[2], { name: 'Nights' }]);
    expect(update(start(), [kept[0], { name: 'Nights' }, { name: 'Nights' }]).changed).toBe(false);
  });

  test('an entry given with members of its own is written as given, and takes no one else’s', () => {
    const next = update(start(), [{ name: 'Arrival', description: 'The first night', unit: 'h' }, { name: 'Nights', unit: 'n' }, { name: 'Nights' }]).document;
    expect(fieldsOf(next, BOOKING)).toEqual([{ name: 'Arrival', description: 'The first night', unit: 'h' }, kept[2], kept[1]]);
  });

  test('another name or description is a new entry', () => {
    expect(fieldsOf(update(start(), [{ name: 'Arrival' }]).document, BOOKING)).toEqual([{ name: 'Arrival' }]);
  });

  test('`__proto__` and `constructor` members stay own members; a deep one is refused', () => {
    const odd = JSON.parse('[{"__proto__":{"x":1},"constructor":"c","name":"__proto__"}]') as unknown;
    const written = fieldsOf(update(start(), odd).document, BOOKING);
    expect(JSON.stringify(written)).toBe('[{"name":"__proto__","__proto__":{"x":1},"constructor":"c"}]');
    let deep: unknown = 1;
    for (let at = 0; at < 100_000; at++) deep = [deep];
    expect(() => update(start(), [{ name: 'a', deep }])).toThrow(/nested too deeply/);
  });

  test('the deepest member a write takes comes back from a sheet as nothing to do', () => {
    const nest = (levels: number): unknown => (levels === 0 ? 1 : [nest(levels - 1)]);
    expect(() => update(start(), [{ name: 'a', deep: nest(63) }])).toThrow(/nested too deeply/);
    const document = update(start(), [{ name: 'a', deep: nest(62) }]).document;
    const plan = planCatalogImport(document, readCatalogSheets('c.xlsx', catalogWorkbook(document, ['data-entity']).bytes), { format: 'xlsx' });
    expect([plan.refused, plan.rows.filter((r) => r.action !== 'nothing')]).toEqual([[], []]);
  });
});

describe('ids and names `constructor` and `__proto__` (#762)', () => {
  test('load, list, export and import as nothing to do', () => {
    const document = productsHotel(entity('constructor', '__proto__', [{ name: 'constructor' }]));
    expect(decodeLilaArchive(encodeLila(document)).document.problems ?? []).toEqual([]);
    const plan = planCatalogImport(document, readCatalogSheets('c.xlsx', catalogWorkbook(document, ['data-entity']).bytes), { format: 'xlsx' });
    expect([plan.refused, plan.rows.map((r) => r.action)]).toEqual([[], ['nothing', 'nothing', 'nothing']]);
    expect(update(document, [{ name: '__proto__', description: 'constructor' }]).changed).toBe(true);
  });
});

describe('the sheet (§ 11)', () => {
  const ODD = [
    [{ name: 'Address: street' }],
    [{ name: ' leading' }, { name: 'b', description: 'c ' }],
    [{ name: '=1+1' }],
    [{ name: 'a\tb' }],
    [{ name: 'x', unit: 'n' }],
    [{ name: '[x]' }],
    largest,
  ];
  const many = () => productsHotel(...ODD.map((fields, at) => entity(`data-entity-h0odd${at}`, `Odd ${at}`, fields)));
  const csv = 'data-entity';
  const sheetOf = (cell: string, id = BOOKING): Uint8Array => strToU8(`id,name,revision,dataFields\n${id},Booking,1,"${cell.replaceAll('"', '""')}"\n`);
  const plan = (cell: string, locale: 'en' | 'es' = 'en') =>
    planCatalogImport(productsHotel(), readCatalogSheets('data-entity.csv', sheetOf(cell)), { format: 'csv', type: csv, locale });

  test('the columns, and one cell per list', () => {
    const table = catalogTable(productsHotel(), 'data-entity');
    expect(table.columns).toEqual(['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'dataFields', 'relatesTo', 'relatesTo.name', 'attributes']);
    expect(table.rows.map((row) => row[6])).toEqual(['Arrival: The first night\nNights', 'Full name\nE-mail: Where the invoice goes']);
  });

  test.each(['xlsx', 'csv'] as const)('an untouched %s export imports as 0 rows to write', (format) => {
    const document = many();
    const bytes = format === 'xlsx' ? catalogWorkbook(document, [csv]).bytes : strToU8(catalogCsv(document, csv).text);
    const planned = planCatalogImport(document, readCatalogSheets(`c.${format}`, bytes), { format, type: csv });
    expect(planned.refused).toEqual([]);
    expect(planned.rows.filter((r) => r.action !== 'nothing')).toEqual([]);
    expect(planned.rows).toHaveLength(ODD.length + DATA_OBJECTS.length);
  });

  test('a JSON form over 32,767 characters leaves its row out, reported', () => {
    const long = largest.map((f) => ({ ...f, unit: 'n' }));
    const { report } = catalogWorkbook(productsHotel(entity('data-entity-long', 'Long', long)), [csv]);
    expect(report.tooLong).toEqual([{ id: 'data-entity-long', column: 'dataFields', length: JSON.stringify(long).length }]);
  });

  test.each(['en', 'es'] as const)('`[VIP] flag` refuses the row with the detail of § 7, in English (%s)', (locale) => {
    expect(plan('[VIP] flag', locale).refused).toEqual([{ sheet: csv, row: 2, column: 'dataFields', reason: 'invalid', message: BRACKET }]);
  });

  test('deep JSON, a wrong entry and too many lines refuse the row, never crash', () => {
    expect(plan('['.repeat(20_000)).refused).toEqual([expect.objectContaining({ reason: 'invalid', message: '"dataFields" is nested too deeply.' })]);
    for (const cell of ['[1]', ': x', 'a: ' + 'd'.repeat(241), 'a\n'.repeat(101)]) {
      expect(plan(cell).refused).toEqual([expect.objectContaining({ column: 'dataFields', reason: 'invalid', message: DETAIL })]);
    }
  });

  test('lines are written in order, stored members kept; a number is its text; empty removes', () => {
    expect(plan('Nights\r\nArrival: The first night').rows[0]!.changes).toEqual({ dataFields: [{ name: 'Nights' }, { name: 'Arrival', description: 'The first night' }] });
    expect(plan('').rows[0]!.changes).toEqual({ dataFields: null });
    expect(plan('7').rows[0]!.changes).toEqual({ dataFields: [{ name: '7' }] });
  });

  test('a date-typed cell is `cell-type`', () => {
    const [sheet] = readCatalogSheets('c.xlsx', catalogWorkbook(productsHotel(), [csv]).bytes);
    const dated = { ...sheet!, dates: [{ row: 2, column: 6 }] };
    const planned = planCatalogImport(productsHotel(), [dated], { format: 'xlsx' });
    expect(planned.refused).toEqual([expect.objectContaining({ column: 'dataFields', reason: 'cell-type' })]);
  });

  test('a table cell is read the same way, and keeps stored members', () => {
    const document = productsHotel(entity(BOOKING, 'Booking', [{ name: 'Nights', unit: 'n' }]));
    const edit = (text: string) => applyCatalogEdits(document, [{ type: csv, id: BOOKING, baseRevision: 1, key: 'dataFields', text }]);
    expect(edit('[VIP] flag').refusals).toEqual([expect.objectContaining({ reason: 'invalid', message: BRACKET })]);
    expect(edit('Arrival\nNights').document.catalog!.find((o) => o.id === BOOKING)!['dataFields']).toEqual([{ name: 'Arrival' }, { name: 'Nights', unit: 'n' }]);
    expect(edit('[{"name":"Nights","unit":"n"}]').changed).toBe(false);
  });
});
