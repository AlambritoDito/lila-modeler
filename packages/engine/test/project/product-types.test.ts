/**
 * The `product` type (#1244, RM-08 § 2, § 6, § 7, § 11, § 18): field rules, read-only, loops of
 * components, writes, usage and safe delete, lint, the sheet and its import, on the products Hotel.
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { keptFromFolder, keptFromPreserved, preservedFromFolder, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';
import {
  adoptReference,
  applyCatalogBatch,
  applyCatalogEdits,
  CATALOG_TYPES,
  CatalogError,
  catalogCsv,
  catalogTable,
  catalogWorkbook,
  componentCycles,
  createCatalogObject,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  formatVersionOf,
  impactReport,
  lintCatalog,
  lintMaps,
  mapIndex,
  mapOutline,
  mapRelations,
  planCatalogImport,
  readCatalogSheets,
  readMap,
  renderMapSvg,
  updateCatalogObject,
  usageIndex,
  type CatalogBatchRow,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { RECEPTIONIST } from './fixtures/hotel.js';
import {
  BREAKFAST,
  HOTEL_STAY,
  product,
  PRODUCT_MANAGER,
  PRODUCT_OBJECTS,
  productsHotel,
  productsHotelLila,
  ROOM_NIGHT,
  WEEKEND_PACKAGE,
} from './fixtures/products-hotel.js';

const WEEKEND = product(WEEKEND_PACKAGE, 'Weekend package', [HOTEL_STAY]);
/** Hotel stay and Room night contain one another, as a merge may leave them. */
const LOOP = product(ROOM_NIGHT, 'Room night', [HOTEL_STAY]);

const entry = (type: string, id: string): string => `catalog/${type}/${id}.json`;
const find = (document: ProjectDocument, id: string): CatalogObject => document.catalog!.find((o) => o.type === 'product' && o.id === id)!;
const listOf = (document: ProjectDocument, id: string): unknown => find(document, id)['componentRefs'];
const problemOf = async (work: () => unknown): Promise<CatalogError['problem']> => {
  try {
    await work();
  } catch (error) {
    if (error instanceof CatalogError) return error.problem;
    throw error;
  }
  throw new Error('expected a CatalogError');
};
const update = (document: ProjectDocument, id: string, componentRefs: readonly string[] | null) =>
  updateCatalogObject(document, { id, type: 'product', baseRevision: find(document, id).revision, componentRefs });
/** The archive with `text` as the file of a product. */
const written = (id: string, text: string) => decodeLilaArchive(zipSync({ ...unzipSync(productsHotelLila()), [entry('product', id)]: strToU8(text) }));

describe('the products Hotel', () => {
  test('loads editable and saves the same bytes; `product` is the last known type', () => {
    const { document } = decodeLilaArchive(productsHotelLila());
    expect(document.problems ?? []).toEqual([]);
    expect(document.catalog!.filter((o) => PRODUCT_OBJECTS.some((p) => p.id === o.id))).toHaveLength(4);
    expect(encodeLila(document)).toEqual(productsHotelLila());
    expect(CATALOG_TYPES.slice(CATALOG_TYPES.indexOf('kpi'), -1)).toEqual(['kpi', 'product']);
  });

  test('a create writes the fields in the order of § 2 and stays at version 3', () => {
    const { document, object } = createCatalogObject(productsHotel(), {
      type: 'product', name: 'Late check-out', componentRefs: [ROOM_NIGHT], ownerRef: PRODUCT_MANAGER,
    });
    expect(Object.keys(object)).toEqual(['type', 'id', 'name', 'revision', 'ownerRef', 'componentRefs']);
    expect(formatVersionOf(document)).toBe(3);
  });

  test('archive to folder, folder to archive and save as keep every object file byte for byte', async () => {
    const odd = `{"componentRefs":["${ROOM_NIGHT}","${ROOM_NIGHT}"],"type":"product","id":"${BREAKFAST}",\n"name":"Breakfast","revision":3}`;
    const { document, preserved } = written(BREAKFAST, odd);
    const before = unzipSync(encodeLila(document, preserved));
    const objects = (files: Record<string, Uint8Array>) => Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('catalog/')));
    expect(new TextDecoder().decode(before[entry('product', BREAKFAST)])).toBe(odd);
    const root = await mkdtemp(join(tmpdir(), 'lila-products-'));
    try {
      const [one, two] = [join(root, 'one'), join(root, 'two')];
      await mkdir(one);
      await mkdir(two);
      await writeProjectFolder(one, document, { saveAs: true, kept: keptFromPreserved(preserved) });
      const first = await readProjectFolder(one);
      await writeProjectFolder(two, first.document, { saveAs: true, kept: keptFromFolder(one, first.kept) });
      for (const dir of [one, two]) {
        const read = await readProjectFolder(dir);
        expect(await readFile(join(dir, 'catalog', 'product', `${BREAKFAST}.json`), 'utf8')).toBe(odd);
        expect(objects(unzipSync(encodeLila(read.document, await preservedFromFolder(dir, read.kept, read.document))))).toEqual(objects(before));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('component-cycle (§ 2)', () => {
  test('a component that contains the product, or is it, is refused; nothing changes', async () => {
    const document = productsHotel();
    for (const [id, component] of [[ROOM_NIGHT, HOTEL_STAY], [ROOM_NIGHT, ROOM_NIGHT], [HOTEL_STAY, HOTEL_STAY]] as const) {
      expect(await problemOf(() => update(document, id, [component]))).toEqual({ reason: 'component-cycle', id, component });
    }
    const error = new CatalogError({ reason: 'component-cycle', id: ROOM_NIGHT, component: HOTEL_STAY });
    expect([error.code, error.message]).toEqual([
      'LILA-CATALOG',
      `product/${HOTEL_STAY} is product/${ROOM_NIGHT} or contains it: as its component it would close a loop of components.`,
    ]);
    expect(document).toEqual(productsHotel());
  });

  test('a graph is not a loop: a component shared by a product and by one of its components', () => {
    const document = update(productsHotel(WEEKEND), WEEKEND_PACKAGE, [HOTEL_STAY, BREAKFAST]).document;
    expect(listOf(document, WEEKEND_PACKAGE)).toEqual([HOTEL_STAY, BREAKFAST]);
    expect(componentCycles(document.catalog!)).toEqual(new Set());
  });

  test('the order of the checks (§ 7): invalid, duplicate-reference, no-reference, component-cycle', async () => {
    const reason = async (list: unknown) => (await problemOf(() => update(productsHotel(), ROOM_NIGHT, list as string[]))).reason;
    expect(await reason([HOTEL_STAY, HOTEL_STAY, 'product-none', 3])).toBe('invalid');
    expect(await reason([HOTEL_STAY, 'product-none', 'product-none'])).toBe('duplicate-reference');
    expect(await reason([HOTEL_STAY, 'product-none'])).toBe('no-reference');
    expect(await reason([BREAKFAST, HOTEL_STAY])).toBe('component-cycle');
  });

  test('a loop in the file: renaming keeps the list, an id can be removed, one that closes another loop cannot be added', async () => {
    const { document } = decodeLilaArchive(productsHotelLila(LOOP));
    expect(document.problems ?? []).toEqual([]);
    expect(componentCycles(document.catalog!)).toEqual(new Set([HOTEL_STAY, ROOM_NIGHT]));
    const renamed = updateCatalogObject(document, { id: ROOM_NIGHT, type: 'product', baseRevision: 1, name: 'Night' });
    expect(renamed.object).toEqual({ ...LOOP, name: 'Night', revision: 2 });
    const more = update(document, HOTEL_STAY, [BREAKFAST, ROOM_NIGHT]);
    expect(more.object['componentRefs']).toEqual([BREAKFAST, ROOM_NIGHT]);
    expect(await problemOf(() => update(document, BREAKFAST, [ROOM_NIGHT]))).toMatchObject({ reason: 'component-cycle', component: ROOM_NIGHT });
    const freed = update(document, ROOM_NIGHT, null).document;
    expect(find(freed, ROOM_NIGHT)).toEqual({ type: 'product', id: ROOM_NIGHT, name: 'Room night', revision: 2 });
    expect(componentCycles(freed.catalog!)).toEqual(new Set());
  });

  test('adopting an id that a product already lists starts empty, so it closes nothing', async () => {
    const document = productsHotel(product(ROOM_NIGHT, 'Room night', ['product-adopted']));
    expect((await adoptReference(document, { type: 'product', ref: 'product-adopted', name: 'Adopted' })).document.catalog).toContainEqual(product('product-adopted', 'Adopted'));
  });

  test('ids `constructor` and `__proto__` (#762)', async () => {
    const document = productsHotel(product('constructor', 'A', ['valueof', '__proto__']), product('valueof', 'B'));
    expect(await problemOf(() => update(document, 'valueof', ['constructor']))).toEqual({ reason: 'component-cycle', id: 'valueof', component: 'constructor' });
    expect(componentCycles([product('constructor', 'A', ['__proto__']), product('__proto__', 'B', ['constructor'])])).toEqual(new Set(['constructor', '__proto__']));
    expect((await lintCatalog(document)).filter((w) => 'object' in w && w.object === 'product/constructor')).toEqual([expect.objectContaining({ code: 'W-REF-SIN-CATALOGO', ref: '__proto__' })]);
    const { document: replaced } = await deleteCatalogObject(document, { id: 'valueof', type: 'product', baseRevision: 1, replaceWith: BREAKFAST });
    expect(listOf(replaced, 'constructor')).toEqual([BREAKFAST, '__proto__']);
    expect(update(document, 'constructor', null).object).toEqual({ type: 'product', id: 'constructor', name: 'A', revision: 2 });
  });

  test('a chain of 20,000 products is checked, linted and imported without recursion', async () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => product(`p${i}`, `P${i}`, i < 19_999 ? [`p${i + 1}`] : undefined));
    const document: ProjectDocument = { ...productsHotel(), catalog: chain };
    expect(await problemOf(() => update(document, 'p19999', ['p0']))).toEqual({ reason: 'component-cycle', id: 'p19999', component: 'p0' });
    expect(componentCycles(chain).size).toBe(0);
    expect(componentCycles([...chain.slice(0, -1), product('p19999', 'P19999', ['p0'])]).size).toBe(20_000);
    const { refused } = applyCatalogBatch(document, [{ sheet: 'product', row: 2, type: 'product', action: 'update', id: 'p19999', baseRevision: 1, fields: ['componentRefs'], changes: { componentRefs: ['p0'] } }]);
    expect(refused).toEqual([expect.objectContaining({ reason: 'component-cycle' })]);
  }, 30_000);
});

describe('what a file may hold (§ 7)', () => {
  test('a loop gives one warning per product that contains itself, after its reference warnings', async () => {
    const document = productsHotel(product(ROOM_NIGHT, 'Room night', [HOTEL_STAY, 'product-none', BREAKFAST, BREAKFAST]), product(BREAKFAST, 'Breakfast', [BREAKFAST]), WEEKEND);
    const warnings = async (locale: 'en' | 'es') =>
      (await lintCatalog(document, undefined, { locale })).filter((w) => 'object' in w && w.object.startsWith('product/'));
    const en = await warnings('en');
    expect(en.map((w) => [w.code, 'object' in w && w.object])).toEqual([
      ['W-PRODUCTO-CICLO', `product/${BREAKFAST}`],
      ['W-REF-SIN-CATALOGO', `product/${ROOM_NIGHT}`],
      ['W-REF-DUPLICADA', `product/${ROOM_NIGHT}`],
      ['W-PRODUCTO-CICLO', `product/${ROOM_NIGHT}`],
      ['W-PRODUCTO-CICLO', `product/${HOTEL_STAY}`],
    ]);
    expect(en[0]).toEqual({
      code: 'W-PRODUCTO-CICLO', object: `product/${BREAKFAST}`, field: 'componentRefs',
      message: `product/${BREAKFAST}: it contains itself, directly or through its components; componentRefs is kept as it is.`,
    });
    expect((await warnings('es'))[0]!.message).toBe(`product/${BREAKFAST}: se contiene a sí mismo, directamente o a través de sus componentes; componentRefs se conserva tal cual.`);
  });

  test('a repeated id counts once', async () => {
    const document = productsHotel(product(WEEKEND_PACKAGE, 'Weekend package', [HOTEL_STAY, HOTEL_STAY]));
    expect((await usageIndex(document)).uses[`product/${HOTEL_STAY}`]).toEqual([{ object: `product/${WEEKEND_PACKAGE}`, field: 'componentRefs' }]);
  });

  test.each(['"x"', '["a",3]'])('componentRefs %s loads read-only and keeps its bytes', async (value) => {
    const text = `{"type":"product","id":"${ROOM_NIGHT}","name":"Room night","revision":1,"componentRefs":${value}}`;
    const { document, preserved } = written(ROOM_NIGHT, text);
    expect(document.problems).toHaveLength(1);
    expect(document.problems![0]!.message).toContain('"componentRefs" must be a list of object ids. Loaded read-only; kept as is.');
    expect(await problemOf(() => update(document, ROOM_NIGHT, null))).toMatchObject({ reason: 'read-only' });
    const other = update(document, BREAKFAST, [WEEKEND_PACKAGE].slice(1)).document;
    expect(new TextDecoder().decode(unzipSync(encodeLila(other, preserved))[entry('product', ROOM_NIGHT)])).toBe(text);
  });
});

test('a read-only product exports whatever its list holds, and the sheet imports back as a no-op', () => {
  for (const [value, cells] of [
    ['x', ['x', null]],
    [['a', 3], ['["a",3]', '[a]']],
    [[{ toString: 1 }], ['[{"toString":1}]', null]],
  ] as const) {
    const document = productsHotel(product(ROOM_NIGHT, 'Room night', value));
    const row = catalogTable(document, 'product').rows.find((r) => r[0] === ROOM_NIGHT)!;
    expect(row.slice(6, 8)).toEqual(cells);
    const plan = planCatalogImport(document, readCatalogSheets('c.xlsx', catalogWorkbook(document).bytes), { format: 'xlsx' });
    expect([plan.refused, plan.companionEdits, plan.rows.filter((r) => r.action !== 'nothing')]).toEqual([[], [], []]);
  }
});

describe('safe delete (§ 6)', () => {
  const remove = (document: ProjectDocument, id: string, options: object = {}, type = 'product') =>
    deleteCatalogObject(document, { id, type, baseRevision: 1, ...options });

  test('Room night in use, removed and replaced', async () => {
    const problem = await problemOf(() => remove(productsHotel(), ROOM_NIGHT));
    expect(problem).toMatchObject({ reason: 'in-use', uses: [{ object: `product/${HOTEL_STAY}`, field: 'componentRefs' }] });
    expect(new CatalogError(problem).code).toBe('LILA-OBJECT-IN-USE');
    const once = (await remove(productsHotel(), ROOM_NIGHT, { removeReferences: true })).document;
    expect(listOf(once, HOTEL_STAY)).toEqual([BREAKFAST]);
    const twice = (await remove(once, BREAKFAST, { removeReferences: true })).document;
    expect(Object.keys(find(twice, HOTEL_STAY))).toEqual(['type', 'id', 'name', 'revision', 'ownerRef']);
    expect(listOf((await remove(productsHotel(), ROOM_NIGHT, { replaceWith: BREAKFAST })).document, HOTEL_STAY)).toEqual([BREAKFAST]);
  });

  test('a replacement that contains a holder is refused whole; one the holder already lists adds nothing', async () => {
    expect(await problemOf(() => remove(productsHotel(WEEKEND), BREAKFAST, { replaceWith: WEEKEND_PACKAGE })))
      .toEqual({ reason: 'component-cycle', id: HOTEL_STAY, component: WEEKEND_PACKAGE });
    // The replacement held the deleted product: its own list drops it, as it would be its own component.
    expect((await remove(productsHotel(), ROOM_NIGHT, { replaceWith: HOTEL_STAY })).document.catalog!.find((o) => o.id === HOTEL_STAY)!['componentRefs']).toEqual([BREAKFAST]);
    // A loop already in the file, Hotel stay ↔ Weekend package, is not one this delete would close.
    const looped = productsHotel(WEEKEND, product(HOTEL_STAY, 'Hotel stay', [ROOM_NIGHT, WEEKEND_PACKAGE]));
    expect(listOf((await remove(looped, ROOM_NIGHT, { replaceWith: WEEKEND_PACKAGE })).document, HOTEL_STAY)).toEqual([WEEKEND_PACKAGE]);
  });

  test('a map node that shows a product is a plain box until #1251: every mode works, and lint says so before and after', async () => {
    const id = 'map-pr0ducts0001';
    const boxes = [ROOM_NIGHT, WEEKEND_PACKAGE].map((object, i) => ({ id: `node-${i}`, kind: 'object', x: 200 * i, y: 0, width: 180, height: 72, target: { type: 'product', object } }));
    const read = readMap(id, JSON.stringify({ formatVersion: 1, id, name: 'Products', revision: 1, nodes: boxes, links: [] }));
    if (!('map' in read)) throw new Error(read.problem);
    const document: ProjectDocument = { ...productsHotel(WEEKEND), maps: [read.map] };
    const boxed = async (d: ProjectDocument) => {
      expect(lintMaps(d).map((w) => [w.code, 'node' in w && w.node])).toEqual([['W-MAPA-OBJETO-TIPO', 'node-0'], ['W-MAPA-OBJETO-TIPO', 'node-1']]);
      expect(mapIndex(d)).toMatchObject({ objects: new Map(), unresolved: [] });
      const relations = mapRelations(d, id, await usageIndex(d));
      expect(relations.relations).toEqual([]);
      expect(renderMapSvg(d, id, { relations })).toContain(ROOM_NIGHT);
      expect(mapOutline(d, id, { relations })).toHaveLength(2);
    };
    await boxed(document);

    expect(await problemOf(() => remove(document, ROOM_NIGHT))).toMatchObject({ reason: 'in-use', uses: [{ object: `product/${HOTEL_STAY}`, field: 'componentRefs' }] });
    expect(await problemOf(() => remove(document, ROOM_NIGHT, { replaceWith: WEEKEND_PACKAGE }))).toEqual({ reason: 'component-cycle', id: HOTEL_STAY, component: WEEKEND_PACKAGE });
    for (const options of [{ removeReferences: true }, { replaceWith: BREAKFAST }]) {
      const done = await remove(document, ROOM_NIGHT, options);
      expect(done.document.maps).toEqual(document.maps);
      expect(done.change).not.toHaveProperty('maps');
      await boxed(done.document);
    }
  });

  test('the role that owns a product is in use', async () => {
    expect(await problemOf(() => remove(productsHotel(), PRODUCT_MANAGER, {}, 'role')))
      .toMatchObject({ reason: 'in-use', uses: [{ object: `product/${HOTEL_STAY}`, field: 'ownerRef' }] });
  });
});

describe('the sheet (§ 11) and the batch (§ 18)', () => {
  const document = productsHotel(WEEKEND);
  const row = (at: number, id: string, componentRefs: string[] | null, more: Partial<CatalogBatchRow> = {}): CatalogBatchRow =>
    ({ sheet: 'product', row: at, type: 'product', action: 'update', id, baseRevision: 1, changes: { componentRefs }, fields: ['componentRefs'], ...more });
  /** By row, in order: why it was refused, or `applied`. */
  const reasons = (rows: readonly CatalogBatchRow[], on = document) => {
    const { refused, applied } = applyCatalogBatch(on, rows);
    expect(applied + refused.length).toBe(rows.length);
    return rows.map((r) => refused.find((o) => o.row === r.row)?.reason ?? 'applied');
  };

  test('after `kpi`, with its columns; an untouched export applies no row', () => {
    const book = catalogWorkbook(document).bytes;
    const sheets = readCatalogSheets('c.xlsx', book);
    expect(sheets.map((s) => s.name).slice(-3, -1)).toEqual(['kpi', 'product']);
    const table = catalogTable(document, 'product');
    expect(table.columns).toEqual(['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'componentRefs', 'componentRefs.name', 'attributes']);
    expect(table.rows.find((r) => r[0] === HOTEL_STAY)!.slice(4, 8)).toEqual([PRODUCT_MANAGER, 'Product manager', `${ROOM_NIGHT}; ${BREAKFAST}`, 'Room night; Breakfast']);
    for (const [read, options] of [
      [sheets, { format: 'xlsx' }],
      [readCatalogSheets('p.csv', strToU8(catalogCsv(document, 'product').text)), { format: 'csv', type: 'product' }],
    ] as const) {
      const plan = planCatalogImport(document, read, options);
      expect([plan.refused, plan.rows.filter((r) => r.action !== 'nothing')]).toEqual([[], []]);
    }
  });

  test('a sheet that closes a loop is refused in the caller\'s language, from the plan and from the batch', () => {
    const sheets = readCatalogSheets('p.csv', strToU8(`id,name,revision,componentRefs\n${ROOM_NIGHT},Room night,1,${HOTEL_STAY}\n`));
    const text = {
      en: `product/${HOTEL_STAY} is product/${ROOM_NIGHT} or contains it: as its component it would close a loop of components.`,
      es: `product/${HOTEL_STAY} es product/${ROOM_NIGHT} o lo contiene: como componente suyo cerraría un ciclo de componentes.`,
    };
    for (const locale of ['en', 'es'] as const) {
      const refusal = { sheet: 'product', row: 2, column: 'componentRefs', reason: 'component-cycle', message: text[locale] };
      const plan = planCatalogImport(document, sheets, { format: 'csv', type: 'product', locale });
      expect(plan.refused.map((r) => ({ ...r, sheet: 'product' }))).toEqual([refusal]);
      expect(applyCatalogBatch(document, [row(2, ROOM_NIGHT, [HOTEL_STAY])], { locale }).refused).toEqual([refusal]);
    }
  });

  test('two rows that contain one another: both refused, the others apply', () => {
    const rows = [row(2, ROOM_NIGHT, [BREAKFAST]), row(3, BREAKFAST, [ROOM_NIGHT]), row(4, WEEKEND_PACKAGE, [HOTEL_STAY, ROOM_NIGHT])];
    expect(reasons(rows)).toEqual(['component-cycle', 'component-cycle', 'applied']);
  });

  test('a list put back that closes a loop with another row refuses that one too', () => {
    // Hotel stay would let go of Room night, but its own row names nothing: Room night may not hold it.
    expect(reasons([row(2, HOTEL_STAY, ['product-none']), row(3, ROOM_NIGHT, [HOTEL_STAY]), row(4, WEEKEND_PACKAGE, null)]))
      .toEqual(['no-reference', 'component-cycle', 'applied']);
    expect(reasons([row(2, HOTEL_STAY, null), row(3, ROOM_NIGHT, [HOTEL_STAY])])).toEqual(['applied', 'applied']);
  });

  test('a new product that is refused closes no loop for the rows that stay', () => {
    const created = 'product-new';
    const on = productsHotel(product(ROOM_NIGHT, 'Room night', [created]));
    const create = { sheet: 'product', row: 2, type: 'product', action: 'create', id: created, fields: ['name', 'componentRefs'], changes: { name: 'New', componentRefs: [BREAKFAST, 'product-none'] } } satisfies CatalogBatchRow;
    expect(reasons([create, row(3, BREAKFAST, [ROOM_NIGHT])], on)).toEqual(['no-reference', 'applied']);
    const whole = { ...create, changes: { name: 'New', componentRefs: [ROOM_NIGHT] } } satisfies CatalogBatchRow;
    expect(reasons([whole], on)).toEqual(['component-cycle']);
  });

  test('against its own reading: random batches leave no loop and refuse only rows that would close one', async () => {
    let state = 7;
    const next = (below: number): number => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * below); };
    const ids = ['a', 'b', 'c', 'd', 'constructor', 'valueof'];
    const some = (): string[] => ids.filter(() => next(4) === 0);
    for (let round = 0; round < 400; round++) {
      let on: ProjectDocument = { ...productsHotel(), catalog: ids.map((id) => product(id, id)) };
      // A repository with no loop, by the engine's own single writes.
      for (const id of ids) try { on = update(on, id, some()).document; } catch { /* refused: it stays empty */ }
      const rows = ids.filter(() => next(2) === 0).map((id, at) => row(at + 2, id, some(), { baseRevision: find(on, id).revision }));
      const { document: after, refused } = applyCatalogBatch(on, rows);
      expect(componentCycles(after.catalog!), `round ${round}`).toEqual(new Set());
      const wanted = (o: CatalogObject): CatalogObject => {
        const list = rows.find((r) => r.id === o.id)?.changes.componentRefs;
        return list === undefined ? o : product(o.id, o.id, list);
      };
      // Everything asked for or stored: a refusal needs a loop in it.
      const union = on.catalog!.map((o) => product(o.id, o.id, [...new Set([o, wanted(o)].flatMap((v) => (v['componentRefs'] ?? []) as string[]))]));
      const loops = componentCycles(union);
      for (const { reason, row: at } of refused) expect([reason, loops.has(rows[at - 2]!.id!)], `round ${round}`).toEqual(['component-cycle', true]);
      if (componentCycles(on.catalog!.map(wanted)).size === 0) expect(refused, `round ${round}`).toEqual([]);
      else expect(refused.length, `round ${round}`).toBeGreaterThan(0);
    }
  });

  test('an edit of a cell of the table is refused on its own column', () => {
    const { refusals, changed } = applyCatalogEdits(document, [{ type: 'product', id: ROOM_NIGHT, key: 'componentRefs', text: HOTEL_STAY, baseRevision: 1 }]);
    expect(changed).toBe(false);
    expect(refusals).toEqual([expect.objectContaining({ id: ROOM_NIGHT, key: 'componentRefs', reason: 'component-cycle' })]);
  });
});

test('the impact report (#1012) has no walk for a product yet, and does not list one a role owns (RM-08 § 10)', async () => {
  expect(await problemOf(() => impactReport(productsHotel(), { type: 'product', id: ROOM_NIGHT }))).toMatchObject({ reason: 'no-reference' });
  expect((await impactReport(productsHotel(), { type: 'role', id: PRODUCT_MANAGER })).objects).toEqual([]);
  const without: ProjectDocument = { ...productsHotel(), catalog: productsHotel().catalog!.filter((o) => o.type !== 'product') };
  expect(await impactReport(productsHotel(), { type: 'role', id: RECEPTIONIST })).toEqual(await impactReport(without, { type: 'role', id: RECEPTIONIST }));
});
