/**
 * #1156 (RM-07 § 5, § 9, § 10.3, § 12): `dependsOnRefs` on a system, on the Hotel of #731.
 */
import { describe, expect, test } from 'vitest';

import {
  applyCatalogBatch,
  applyCatalogEdits,
  catalogCsv,
  catalogTable,
  catalogWorkbook,
  createCatalogObject,
  decodeLila,
  deleteCatalogObject,
  encodeLila,
  lintCatalog,
  objectCard,
  objectCardWorkbook,
  objectCardWithoutPersons,
  planCatalogImport,
  readCatalogSheets,
  updateCatalogObject,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { HOTEL_CATALOG, hotelRepository } from './project/fixtures/hotel.js';

const PMS = 'system-h0pms00000a1';
const PAY = 'system-h0pay00000b2';
const system = (id: string, name: string, extra: Record<string, unknown> = {}): CatalogObject => ({ type: 'system', id, name, revision: 1, ...extra });
const repository = (...systems: CatalogObject[]): ProjectDocument => hotelRepository([...HOTEL_CATALOG, ...systems]);
const document = repository(system(PMS, 'Property system', { url: 'https://pms.example.test/' }), system(PAY, 'Payment gateway'));
/** The repository with `dependsOnRefs` of the property system stored as `value`. */
const stored = (value: unknown): ProjectDocument => repository(system(PMS, 'Property system', { dependsOnRefs: value }), system(PAY, 'Payment gateway'));
const object = (d: ProjectDocument, id: string): CatalogObject => d.catalog!.find((o) => o.type === 'system' && o.id === id)!;
const update = (d: ProjectDocument, id: string, fields: Record<string, unknown>) =>
  updateCatalogObject(d, { id, type: 'system', baseRevision: object(d, id).revision, ...fields });
const text = (value: string) => new TextEncoder().encode(value);
const plans = (d: ProjectDocument, target: ProjectDocument = d) => [
  planCatalogImport(target, readCatalogSheets('s.csv', text(catalogCsv(d, 'system').text)), { format: 'csv', type: 'system' }),
  planCatalogImport(target, readCatalogSheets('s.xlsx', catalogWorkbook(d, ['system']).bytes), { format: 'xlsx' }),
];
const csv = (d: ProjectDocument, line: string) => planCatalogImport(d, readCatalogSheets('s.csv', text(line)), { format: 'csv', type: 'system' });
const warnings = async (d: ProjectDocument, locale: 'en' | 'es' = 'en') =>
  (await lintCatalog(d, undefined, { locale })).filter((w) => 'object' in w && w.object.startsWith('system/')).map((w) => `${w.code}: ${w.message}`);

describe('the field', () => {
  test('is written after url, one revision up; an empty list removes it', () => {
    const on = update(document, PMS, { dependsOnRefs: [PAY] });
    expect(Object.keys(object(on.document, PMS))).toEqual(['type', 'id', 'name', 'revision', 'url', 'dependsOnRefs']);
    expect(object(on.document, PMS)).toMatchObject({ revision: 2, dependsOnRefs: [PAY] });
    const off = update(on.document, PMS, { dependsOnRefs: [] });
    expect(object(off.document, PMS)).toEqual({ ...object(document, PMS), revision: 3 });
  });

  test('is used by the usage index and both cards', async () => {
    const d = update(document, PMS, { dependsOnRefs: [PAY] }).document;
    expect((await usageIndex(d)).uses[`system/${PAY}`]).toEqual([{ object: `system/${PMS}`, field: 'dependsOnRefs' }]);
    expect((await objectCard(d, 'system', PAY)).objectUses).toEqual([{ type: 'system', id: PMS, name: 'Property system', field: 'dependsOnRefs' }]);
    expect((await objectCard(d, 'system', PMS)).references).toEqual([{ field: 'dependsOnRefs', type: 'system', id: PAY, name: 'Payment gateway', resolved: true }]);
  });

  test('refuses on write its own id, an id of no system, a repeat and an entry that is not text', () => {
    const problem = (fields: Record<string, unknown>, d = document) => {
      try {
        update(d, PMS, fields);
      } catch (error) {
        return (error as { code: string; problem: { reason: string }; message: string });
      }
      throw new Error('not refused');
    };
    expect(problem({ dependsOnRefs: [PAY, PMS] })).toMatchObject({ code: 'LILA-CATALOG', problem: { reason: 'self-reference' }, message: `system/${PMS} cannot depend on itself.` });
    expect(problem({ dependsOnRefs: ['system-gone'] }).problem.reason).toBe('no-reference');
    expect(problem({ dependsOnRefs: [HOTEL_CATALOG[0]!.id] }).problem.reason).toBe('no-reference');
    expect(problem({ dependsOnRefs: [PAY, PAY] }).problem.reason).toBe('duplicate-reference');
    for (const value of ['x', [3], [PAY, 3]]) expect(problem({ dependsOnRefs: value }).problem.reason).toBe('invalid');
    // A stored entry that is not text is not written back either: an edit replaces the list whole.
    expect(problem({ dependsOnRefs: ['a', 3, PAY] }, stored(['a', 3])).problem.reason).toBe('invalid');
    expect(() => createCatalogObject(document, { type: 'system', name: 'New', dependsOnRefs: ['system-gone'] })).toThrow(/matches no system object/);
    // The id of the property system was already there: it is not checked again.
    expect(object(update(stored([PMS]), PMS, { dependsOnRefs: [PMS, PAY] }).document, PMS)['dependsOnRefs']).toEqual([PMS, PAY]);
  });

  test('refuses its own id from the batch, the sheet and the table', () => {
    const row = { sheet: 's', row: 2, type: 'system', action: 'update', id: PMS, baseRevision: 1, fields: ['dependsOnRefs'], changes: { dependsOnRefs: [PMS] } } as const;
    const refusal = { column: 'dependsOnRefs', reason: 'self-reference', message: `system/${PMS} cannot depend on itself.` };
    const batch = applyCatalogBatch(document, [row]);
    expect(batch.document).toBe(document);
    expect(batch.refused).toEqual([{ sheet: 's', row: 2, ...refusal }]);
    expect(csv(document, `id,name,revision,dependsOnRefs\n${PMS},Property system,1,${PMS}\n`).refused).toEqual([{ sheet: 's', row: 2, ...refusal }]);
    const edit = applyCatalogEdits(document, [{ type: 'system', id: PMS, baseRevision: 1, key: 'dependsOnRefs', text: PMS }]);
    expect(edit.document).toBe(document);
    expect(edit.refusals).toMatchObject([{ reason: 'self-reference' }]);
  });
});

const MALFORMED = 'W-SISTEMA-DEPENDENCIA: system/system-h0pms00000a1: dependsOnRefs is not a list of system ids; it is kept as it is.';
const SELF = 'W-SISTEMA-DEPENDENCIA: system/system-h0pms00000a1: dependsOnRefs lists the system itself; it is kept as it is and not shown.';
const UNKNOWN = 'W-REF-SIN-CATALOGO: system/system-h0pms00000a1: the dependsOnRefs reference "system-gone" matches no system object in the catalog; it is kept as it is.';
const TWICE = `W-REF-DUPLICADA: system/system-h0pms00000a1: dependsOnRefs lists "${PAY}" more than once; it counts once.`;

describe('what a file holds', () => {
  const values: [unknown, string[], string | null][] = [
    ['x', [MALFORMED], '"""x"""'],
    [['a', 3], [UNKNOWN.replace('system-gone', 'a'), MALFORMED], '"[""a"",3]"'],
    [[PMS], [SELF], PMS],
    [[PAY, PAY], [TWICE], `${PAY}; ${PAY}`],
    [['system-gone'], [UNKNOWN], 'system-gone'],
    [[PMS, 3, 'system-gone'], [UNKNOWN, MALFORMED, SELF], null],
    [null, [MALFORMED], 'null'],
    [7, [MALFORMED], '7'],
    ['', [MALFORMED], '""""""'],
    ['=1+1', [MALFORMED], '"""=1+1"""'],
    [{ a: [1] }, [MALFORMED], '"{""a"":[1]}"'],
    [[{ toString: 1 }], [MALFORMED], null],
    [[''], [UNKNOWN.replace('system-gone', '')], null],
    [[], [], ''],
  ];

  test.each(values)('%j is warned about, editable, kept and round trips', async (value, expected, cell) => {
    const d = stored(value);
    expect(await warnings(d)).toEqual(expected);
    const renamed = update(d, PMS, { name: 'PMS' }).document;
    expect(JSON.stringify(object(decodeLila(encodeLila(renamed)), PMS)['dependsOnRefs'])).toBe(JSON.stringify(value));
    if (cell !== null) {
      const line = catalogCsv(d, 'system').text.split(/\r?\n/).find((l) => l.startsWith(PMS))!;
      expect(line.startsWith(`${PMS},Property system,,1,,,,${cell},`)).toBe(true);
    }
    for (const plan of plans(d)) {
      expect(plan.refused).toEqual([]);
      expect(plan.companionEdits).toEqual([]);
      expect(plan.rows.map((r) => r.action)).toEqual(['nothing', 'nothing']);
    }
  });

  test('both locales', async () => {
    expect(await warnings(stored([PMS, 3]), 'es')).toEqual([
      `W-SISTEMA-DEPENDENCIA: system/${PMS}: dependsOnRefs no es una lista de ids de sistemas; se conserva tal cual.`,
      `W-SISTEMA-DEPENDENCIA: system/${PMS}: dependsOnRefs lista el propio sistema; se conserva tal cual y no se muestra.`,
    ]);
  });

  test('text entries count as references, once each', async () => {
    for (const value of [[PAY, 3, PAY], [PAY, PAY]]) {
      expect((await usageIndex(stored(value))).uses[`system/${PAY}`]).toEqual([{ object: `system/${PMS}`, field: 'dependsOnRefs' }]);
    }
    expect((await usageIndex(stored(PAY))).uses[`system/${PAY}`]).toEqual([]);
  });

  test('a sheet without the column leaves the field alone, and other text is read as a list', () => {
    const d = stored('x');
    const renamed = applyCatalogBatch(d, csv(d, `id,name,revision\n${PMS},PMS,1\n`).rows);
    expect(object(renamed.document, PMS)['dependsOnRefs']).toBe('x');
    for (const [cell, expected] of [['', undefined], [PAY, [PAY]]] as const) {
      const got = csv(d, `id,name,revision,dependsOnRefs\n${PMS},Property system,1,${cell}\n`);
      expect(object(applyCatalogBatch(d, got.rows).document, PMS)['dependsOnRefs']).toEqual(expected);
      const edited = applyCatalogEdits(d, [{ type: 'system', id: PMS, baseRevision: 1, key: 'dependsOnRefs', text: cell }]);
      expect(object(edited.document, PMS)['dependsOnRefs']).toEqual(expected);
    }
    expect(applyCatalogEdits(d, [{ type: 'system', id: PMS, baseRevision: 1, key: 'dependsOnRefs', text: '"x"' }]).changed).toBe(false);
  });

  test('the columns come after url', () => {
    expect(catalogTable(document, 'system').columns).toEqual(['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'url', 'dependsOnRefs', 'dependsOnRefs.name', 'attributes']);
    expect(catalogTable(stored([PAY, 3]), 'system').rows.find((r) => r[0] === PMS)![8]).toBe('Payment gateway');
  });
});

describe('delete', () => {
  const d = stored([PAY]);
  const remove = (from: ProjectDocument, id: string, options: Record<string, unknown> = {}) => deleteCatalogObject(from, { id, type: 'system', ...options });

  test('is refused, or removes the id, or replaces it without a self-reference', async () => {
    await expect(remove(d, PAY)).rejects.toMatchObject({ code: 'LILA-OBJECT-IN-USE', problem: { uses: [{ object: `system/${PMS}`, field: 'dependsOnRefs' }] } });
    expect(object((await remove(d, PAY, { removeReferences: true })).document, PMS)).not.toHaveProperty('dependsOnRefs');
    const replaced = (await remove(d, PAY, { replaceWith: PMS })).document;
    expect(object(replaced, PMS)).toMatchObject({ revision: 2 });
    expect(object(replaced, PMS)).not.toHaveProperty('dependsOnRefs');
  });

  test('its own id does not stop it', async () => {
    expect((await remove(stored([PMS]), PMS)).document.catalog!.map((o) => o.id)).not.toContain(PMS);
  });
});

test('a card prints no person id of the list, whatever holds it (RM-07 § 19)', async () => {
  const person = 'person-ben-carter';
  const withPerson = (value: unknown): ProjectDocument => ({ ...stored(value), catalog: [...stored(value).catalog!, { type: 'person', id: person, name: 'Ben Carter', revision: 1 }] });
  for (const value of [person, [person], [{ id: person }], [[person]], { id: person }, { [person]: true }, [PAY, { deep: [{ id: person }] }]]) {
    const card = await objectCard(withPerson(value), 'system', PMS);
    expect(JSON.stringify(objectCardWithoutPersons(card))).not.toContain(person);
    expect(Buffer.from(objectCardWorkbook(card).bytes).toString('latin1')).not.toContain(person);
    expect(JSON.stringify(card)).toContain(person);
  }
});

test('a chain of 700 systems, a cycle, and ids such as constructor (#762)', async () => {
  const id = (i: number): string => (i === 0 ? 'constructor' : i === 1 ? '__proto__' : `s-${i}`);
  const chain = Array.from({ length: 700 }, (_, i) => system(id(i), id(i), i === 699 ? {} : { dependsOnRefs: [id(i + 1)] }));
  const cycle = [system('a', 'A', { dependsOnRefs: ['b'] }), system('b', 'B', { dependsOnRefs: ['a'] })];
  const d = repository(...chain, ...cycle);
  expect((await usageIndex(d)).uses['system/__proto__']).toEqual([{ object: 'system/constructor', field: 'dependsOnRefs' }]);
  expect(await warnings(d)).toEqual([]);
  for (const plan of plans(d)) expect(plan.rows.filter((r) => r.action !== 'nothing')).toEqual([]);
});
