/**
 * The relations between data entities (#1246, RM-08 § 3.3, § 3.4, § 6, § 7, § 11): `relatesTo`, the
 * reference field whose entries are objects, in the index, the writes, the safe delete, the lint, the
 * sheet, the table cells and the reports without persons.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  adoptReference,
  applyCatalogEdits,
  catalogColumns,
  catalogCsv,
  catalogTable,
  catalogWorkbook,
  createCatalogObject,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  objectCardWithoutPersons,
  objectWarnings,
  planCatalogImport,
  readCatalogSheets,
  referencesOf,
  repositorySummary,
  summaryWithoutPersons,
  updateCatalogObject,
  usageIndex,
  type CatalogObject,
  type ObjectCard,
  type ProjectDocument,
} from '../../src/project/index.js';
import { withPersonRule } from '../../src/project/insights-persons.js';
import { BOOKING, entity, GUEST, HOTEL_STAY, productsHotel, productsHotelLila, RELATED_BOOKING } from './fixtures/products-hotel.js';

const TYPE = 'data-entity';
const DETAIL = '"relatesTo" must be a list of 1 to 100 { "ref", "label" } entries: an id, and one line of text of at most 80 characters.';
const STAFF = 'data-entity-h0staff00c3';
const booking = (relatesTo: unknown, more: Record<string, unknown> = {}): CatalogObject => entity(BOOKING, 'Booking', undefined, { ...more, relatesTo });
const staff = entity(STAFF, 'Staff');
const find = (document: ProjectDocument, id = BOOKING): CatalogObject => document.catalog!.find((o) => o.type === TYPE && o.id === id)!;
const relations = (document: ProjectDocument, id = BOOKING): unknown => find(document, id)['relatesTo'];
const update = (document: ProjectDocument, relatesTo: unknown) =>
  updateCatalogObject(document, { id: BOOKING, type: TYPE, baseRevision: find(document).revision, relatesTo });
const problem = (reason: string, more: object = {}) => expect.objectContaining({ problem: expect.objectContaining({ reason, ...more }) });
const codes = (document: ProjectDocument) => objectWarnings(document.catalog!).filter((w) => w.object.startsWith(TYPE)).map((w) => [w.code, 'ref' in w ? w.ref : undefined]);
/** The repository with `text` as the file of Booking, as a person would leave it. */
const handWritten = (relatesTo: unknown) => {
  const path = `catalog/${TYPE}/${BOOKING}.json`;
  const text = `${JSON.stringify(booking(relatesTo), null, 2)}\n`;
  return { path, text, ...decodeLilaArchive(zipSync({ ...unzipSync(productsHotelLila()), [path]: strToU8(text) })) };
};

describe('writing `relatesTo`', () => {
  test('writes the value of § 3.1, checked; a no-op write changes nothing; `[]` and `null` remove it', () => {
    const { document } = update(productsHotel(), [{ label: 'made by', ref: GUEST }]);
    expect(JSON.stringify(relations(document))).toBe(JSON.stringify([{ ref: GUEST, label: 'made by' }]));
    expect(update(document, [{ ref: GUEST, label: 'made by' }]).changed).toBe(false);
    for (const none of [[], null]) expect(find(update(document, none).document)).not.toHaveProperty('relatesTo');
  });

  test('several relations to one entity with other labels, and one to itself, are accepted and give no warning', () => {
    const list = [{ ref: GUEST, label: 'billing' }, { ref: GUEST, label: 'delivery' }, { ref: GUEST }, { ref: BOOKING, label: '1..n' }];
    const { document } = update(productsHotel(), list);
    expect(relations(document)).toEqual(list);
    expect(codes(document)).toEqual([]);
    expect(referencesOf(find(document)).map((r) => r.id)).toEqual([GUEST, BOOKING]);
  });

  test('the same `ref` and `label` twice is `duplicate-reference`, whatever else an entry holds', () => {
    for (const list of [[{ ref: GUEST, label: 'a' }, { ref: GUEST, label: 'a' }], [{ ref: GUEST }, { ref: GUEST }], [{ ref: GUEST, x: 1 }, { ref: GUEST, x: 2 }]]) {
      expect(() => update(productsHotel(), list)).toThrow(problem('duplicate-reference', { field: 'relatesTo', id: GUEST }));
      expect(() => createCatalogObject(productsHotel(), { type: TYPE, name: 'X', relatesTo: list })).toThrow(problem('duplicate-reference'));
    }
  });

  test.each([
    ['not a list', GUEST],
    ['a list of ids', [GUEST]],
    ['101 entries', Array.from({ length: 101 }, (_, at) => ({ ref: GUEST, label: String(at) }))],
    ['a label of 81 units', [{ ref: GUEST, label: 'l'.repeat(81) }]],
    ['a label of two lines', [{ ref: GUEST, label: 'a\nb' }]],
    ['an empty label', [{ ref: GUEST, label: '' }]],
    ['a label that is not text', [{ ref: GUEST, label: 1 }]],
    ['no ref', [{ label: 'a' }]],
    ['a ref that is not text', [{ ref: { ref: GUEST } }]],
    ['an entry that is null', [null]],
  ])('%s: `invalid` on write, before a repeat; read-only and kept in a file', async (_, relatesTo) => {
    expect(() => update(productsHotel(), relatesTo)).toThrow(problem('invalid', { detail: DETAIL }));
    if (Array.isArray(relatesTo) && relatesTo.length < 100) {
      expect(() => update(productsHotel(), [{ ref: GUEST }, { ref: GUEST }, ...relatesTo])).toThrow(problem('invalid', { detail: DETAIL }));
    }
    const { path, text, document, preserved } = handWritten(relatesTo);
    expect(document.problems).toEqual([expect.objectContaining({ file: path, message: `${DETAIL} Loaded read-only; kept as is.` })]);
    expect(() => update(document, [])).toThrow(problem('read-only'));
    expect(new TextDecoder().decode(unzipSync(encodeLila(document, preserved))[path])).toBe(text);
    await usageIndex(document);
    expect(() => [objectWarnings(document.catalog!), catalogTable(document, TYPE)]).not.toThrow();
  });

  test('100 entries with a label of 80 units are valid', () => {
    const list = Array.from({ length: 100 }, (_, at) => ({ ref: GUEST, label: String(at).padStart(80, 'x') }));
    expect(relations(update(productsHotel(), list).document)).toEqual(list);
  });

  test('an added id of no entity is `no-reference`; one outside the grammar is `invalid`', () => {
    expect(() => update(productsHotel(), [{ ref: GUEST }, { ref: 'nobody' }])).toThrow(problem('no-reference', { field: 'relatesTo', type: TYPE, id: 'nobody' }));
    expect(() => update(productsHotel(), [{ ref: HOTEL_STAY }])).toThrow(problem('no-reference', { found: 'product' }));
    expect(() => update(productsHotel(), [{ ref: 'The guest' }])).toThrow(problem('invalid'));
  });

  test('a stored id is never re-checked: a hand-written `ref` loads unresolved and stays editable', async () => {
    const { document } = handWritten([{ ref: 'The guest', label: 'made by' }, { ref: 'nobody' }]);
    expect(document.problems ?? []).toEqual([]);
    expect(codes(document)).toEqual([['W-REF-SIN-CATALOGO', 'The guest'], ['W-REF-SIN-CATALOGO', 'nobody']]);
    expect((await usageIndex(document)).unresolved.filter((u) => 'object' in u && u.object === `${TYPE}/${BOOKING}`)).toEqual([
      { object: `${TYPE}/${BOOKING}`, field: 'relatesTo', type: TYPE, id: 'The guest' },
      { object: `${TYPE}/${BOOKING}`, field: 'relatesTo', type: TYPE, id: 'nobody' },
    ]);
    expect(relations(update(document, [{ ref: 'The guest', label: 'for' }, { ref: GUEST }]).document)).toEqual([{ ref: 'The guest', label: 'for' }, { ref: GUEST }]);
  });

  test('a repeated pair in a file warns once, counts once and does not stop other edits', async () => {
    const { document } = handWritten([{ ref: GUEST, label: 'a' }, { ref: GUEST, label: 'a' }, { ref: GUEST, label: 'a' }]);
    expect(codes(document)).toEqual([['W-REF-DUPLICADA', GUEST]]);
    expect((await usageIndex(document)).uses[`${TYPE}/${GUEST}`]).toEqual([{ object: `${TYPE}/${BOOKING}`, field: 'relatesTo' }]);
    expect(updateCatalogObject(document, { id: BOOKING, baseRevision: 1, name: 'Reservation' }).changed).toBe(true);
  });

  test('the members this build does not know are kept (§ 3.4)', () => {
    const start = productsHotel(staff, booking([{ ref: GUEST, label: 'a', color: 'red' }]));
    expect(relations(update(start, [{ ref: STAFF }, { ref: GUEST, label: 'a' }]).document)).toEqual([{ ref: STAFF }, { ref: GUEST, label: 'a', color: 'red' }]);
    let deep: unknown = 1;
    for (let at = 0; at < 100_000; at++) deep = [deep];
    expect(() => update(start, [{ ref: GUEST, deep }])).toThrow(/"relatesTo" is nested too deeply/);
  });
});

describe('delete and adopt (§ 6)', () => {
  const start = () => productsHotel(staff, booking([
    { ref: GUEST, label: 'a', color: 'red' }, { ref: STAFF, label: 'b' }, { ref: GUEST, label: 'b' }, { ref: GUEST }, { ref: BOOKING },
  ]));
  const drop = (document: ProjectDocument, more: object = {}, id = GUEST) => deleteCatalogObject(document, { id, type: TYPE, ...more });

  test('refused naming the holder', async () => {
    await expect(drop(start())).rejects.toThrow(problem('in-use', { uses: [{ object: `${TYPE}/${BOOKING}`, field: 'relatesTo' }] }));
  });

  test('`removeReferences` takes every entry with that ref, and the list when it is left empty', async () => {
    expect(relations((await drop(start(), { removeReferences: true })).document)).toEqual([{ ref: STAFF, label: 'b' }, { ref: BOOKING }]);
    const { document, change } = await drop(productsHotel(RELATED_BOOKING), { removeReferences: true });
    expect(find(document)).toEqual({ ...entity(BOOKING, 'Booking', RELATED_BOOKING['dataFields']), revision: 2 });
    expect(change.updated).toEqual([`${TYPE}/${BOOKING}`]);
  });

  test('`replaceWith` changes `ref` in place, keeps the label, and drops what would repeat or name the holder', async () => {
    const { document } = await drop(start(), { replaceWith: STAFF });
    expect(relations(document)).toEqual([{ ref: STAFF, label: 'a', color: 'red' }, { ref: STAFF, label: 'b' }, { ref: STAFF }, { ref: BOOKING }]);
    expect(codes(document)).toEqual([]);
    expect(relations((await drop(start(), { replaceWith: BOOKING })).document)).toEqual([{ ref: STAFF, label: 'b' }, { ref: BOOKING }]);
  });

  test('an entity that names only itself is deleted without a refusal', async () => {
    const { document } = await drop(productsHotel(booking([{ ref: BOOKING, label: 'follows' }])), {}, BOOKING);
    expect(find(document)).toBeUndefined();
  });

  test('a read-only holder refuses the whole delete', async () => {
    const { document } = handWritten([{ ref: GUEST }, { ref: GUEST, label: '' }]);
    for (const mode of [{ removeReferences: true }, { replaceWith: STAFF }]) {
      const withStaff = { ...document, catalog: [...document.catalog!, staff] };
      await expect(drop(withStaff, mode)).rejects.toThrow(problem('read-only', { id: BOOKING }));
    }
  });

  test('a reference outside the grammar is adopted: every entry with it is rewritten', async () => {
    const { document } = handWritten([{ ref: 'The guest', label: 'a' }, { ref: 'The guest', label: 'b' }]);
    const adopted = await adoptReference(document, { type: TYPE, ref: 'The guest' });
    const { id } = adopted.object;
    expect(relations(adopted.document)).toEqual([{ ref: id, label: 'a' }, { ref: id, label: 'b' }]);
  });
});

test('ids `constructor` and `__proto__` (#762)', async () => {
  const document = productsHotel(entity('constructor', '__proto__'), booking([{ ref: 'constructor', label: '__proto__' }, { ref: '__proto__' }]));
  expect(codes(document)).toEqual([['W-REF-SIN-CATALOGO', '__proto__']]);
  expect((await usageIndex(document)).uses[`${TYPE}/constructor`]).toHaveLength(1);
  const gone = await deleteCatalogObject(document, { id: 'constructor', type: TYPE, replaceWith: GUEST });
  expect(relations(gone.document)).toEqual([{ ref: GUEST, label: '__proto__' }, { ref: '__proto__' }]);
  const odd = JSON.parse(`[{"__proto__":{"ref":"x"},"constructor":"c","ref":"${GUEST}"}]`) as unknown;
  const written = update(document, odd).document;
  expect(JSON.stringify(relations(written))).toBe(`[{"ref":"${GUEST}","__proto__":{"ref":"x"},"constructor":"c"}]`);
  const moved = await deleteCatalogObject({ ...written, catalog: [...written.catalog!, staff] }, { id: GUEST, type: TYPE, replaceWith: STAFF });
  expect(JSON.stringify(relations(moved.document))).toBe(`[{"ref":"${STAFF}","__proto__":{"ref":"x"},"constructor":"c"}]`);
  // An entry whose prototype-named member holds a `ref` has none of its own.
  expect(referencesOf(booking(JSON.parse('[{"__proto__":{"ref":"x"}}]')))).toEqual([]);
});

describe('the sheet and the table (§ 11)', () => {
  const plan = (document: ProjectDocument, cell: string) =>
    planCatalogImport(document, readCatalogSheets('c.csv', strToU8(`id,name,revision,relatesTo\n${BOOKING},Booking,1,"${cell.replaceAll('"', '""')}"\n`)), { format: 'csv', type: TYPE });

  test('the two columns: one line and one name per entry', () => {
    const table = catalogTable(productsHotel(booking([{ ref: GUEST, label: 'at: desk' }, { ref: GUEST }, { ref: 'nobody' }])), TYPE);
    expect(table.columns).toEqual(['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'dataFields', 'relatesTo', 'relatesTo.name', 'attributes']);
    expect(table.rows[0]!.slice(7, 9)).toEqual([`${GUEST}: at: desk\n${GUEST}\nnobody`, 'Guest; Guest; [nobody]']);
    expect(catalogTable(productsHotel(RELATED_BOOKING), TYPE).rows[0]!.slice(7, 9)).toEqual([`${GUEST}: made by`, 'Guest']);
  });

  test.each(['xlsx', 'csv'] as const)('an untouched %s export imports as 0 rows', (format) => {
    const lists: unknown[] = [
      [{ ref: GUEST, label: 'at: desk' }], [{ ref: GUEST, label: 'x', color: 'red' }], [{ ref: GUEST }, { ref: GUEST }], [{ ref: 'The: guest' }], [{ ref: '' }],
      [{ ref: '[x]' }], [{ ref: GUEST, label: ' a ' }], [{ ref: GUEST, label: '=1+1' }], [], 'text', [1, { ref: GUEST }],
    ];
    const document = productsHotel(...lists.map((list, at) => entity(`data-entity-h0odd${at}`, `Odd ${at}`, undefined, { relatesTo: list })));
    const bytes = format === 'xlsx' ? catalogWorkbook(document, [TYPE]).bytes : strToU8(catalogCsv(document, TYPE).text);
    const planned = planCatalogImport(document, readCatalogSheets(`c.${format}`, bytes), { format, type: TYPE });
    expect([planned.refused, planned.rows.filter((r) => r.action !== 'nothing')]).toEqual([[], []]);
    expect(planned.rows).toHaveLength(lists.length + 2);
  });

  test('a cell is a list of relations: refused with the reasons of a write, the companion never read', () => {
    const document = productsHotel();
    expect(plan(document, `${GUEST}: made by\r\n${BOOKING}`).rows[0]!.changes).toEqual({ relatesTo: [{ ref: GUEST, label: 'made by' }, { ref: BOOKING }] });
    for (const [cell, reason] of [[`${GUEST}\n${GUEST}`, 'duplicate-reference'], ['nobody', 'no-reference'], [`${GUEST}: ${'l'.repeat(81)}`, 'invalid'], ['Guest', 'invalid']] as const) {
      expect(plan(document, cell).refused).toEqual([expect.objectContaining({ column: 'relatesTo', reason })]);
    }
    const [sheet] = readCatalogSheets('c.xlsx', catalogWorkbook(productsHotel(RELATED_BOOKING), [TYPE]).bytes);
    const renamed = { ...sheet!, rows: sheet!.rows.map((row, at) => (at === 1 ? row.map((cell, i) => (i === 8 ? 'Staff' : cell)) : row)) };
    const planned = planCatalogImport(productsHotel(RELATED_BOOKING), [renamed], { format: 'xlsx' });
    expect(planned.rows.filter((r) => r.action !== 'nothing')).toEqual([]);
  });

  test('a relation to an entity the same sheet creates', () => {
    const csv = `id,name,revision,relatesTo\n${STAFF},Staff,,\n${BOOKING},Booking,1,${STAFF}: taken by\n`;
    const planned = planCatalogImport(productsHotel(), readCatalogSheets('c.csv', strToU8(csv)), { format: 'csv', type: TYPE, createWithIds: true });
    expect([planned.refused, planned.rows.map((r) => r.action)]).toEqual([[], ['create', 'update']]);
  });

  test('the cell is edited as text; its companion offers no field for a picker', () => {
    const start = productsHotel(booking([{ ref: GUEST, label: 'made by', color: 'red' }]));
    const edit = (text: string) => applyCatalogEdits(start, [{ type: TYPE, id: BOOKING, baseRevision: 1, key: 'relatesTo', text }]);
    expect(relations(edit(`${GUEST}: made by\n${BOOKING}: 1..n`).document)).toEqual([{ ref: GUEST, label: 'made by', color: 'red' }, { ref: BOOKING, label: '1..n' }]);
    expect(find(edit('').document)).not.toHaveProperty('relatesTo');
    expect(catalogColumns(find(start)).filter((c) => c.key.startsWith('relatesTo'))).toEqual([
      { key: 'relatesTo', editable: true },
      { key: 'relatesTo.name', editable: false, reason: 'companion' },
    ]);
  });
});

describe('persons (§ 17)', () => {
  const PERSON = 'person-ben-carter';
  const document = productsHotel(
    { type: 'person', id: 'ref', name: 'Ref', revision: 1 },
    { type: 'person', id: 'boss', name: 'Boss', revision: 1 },
    booking([{ ref: PERSON, label: 'made by', [PERSON]: { a: [PERSON] } }, { ref: 'boss', label: 'person-to-person' }, { ref: GUEST, label: 'boss' }]),
  );

  test('a `ref` that reads as a person id is in no card or summary; the label and the member names stay', async () => {
    // The card of a data entity is of #1250: this is the part of it the rule reads.
    const references = referencesOf(find(document)).map((r) => ({ ...r, resolved: r.id === GUEST }));
    const card = objectCardWithoutPersons(withPersonRule({ object: find(document), references } as unknown as ObjectCard, document));
    const hidden = (card.object['relatesTo'] as { ref: string }[])[0]!.ref;
    expect(hidden).not.toContain('person-ben');
    expect(card.object['relatesTo']).toEqual([
      { ref: hidden, label: 'made by', [hidden]: { a: [hidden] } }, { ref: hidden, label: 'person-to-person' }, { ref: GUEST, label: hidden },
    ]);
    expect(card.references.map((r) => r.id)).toEqual([hidden, hidden, GUEST]);
    const summary = JSON.stringify(summaryWithoutPersons(await repositorySummary(document)));
    expect([summary.includes(PERSON), summary.includes('"boss"')]).toEqual([false, false]);
  });
});
