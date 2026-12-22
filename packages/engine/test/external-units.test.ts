/**
 * #1005 (RM-06 § 3, § 7): `external` on units, on the "SIPOC Hotel" of #1003.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  applyCatalogBatch,
  applyCatalogEdits,
  catalogCsv,
  catalogWorkbook,
  decodeLila,
  encodeLila,
  externalUnits,
  lintCatalog,
  planCatalogImport,
  readCatalogSheets,
  updateCatalogObject,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { BOOKING_DESK, GUESTS, NIGHT_CLEANING, sipocHotelRepository, TRAVEL_AGENCY } from './project/fixtures/sipoc-hotel.js';

const FINANCE = 'unit-h4fn2c3e7a9z';
const RECEPTION_DESK = 'unit-h3rc6p1d5k8e';
const unit = (id: string, extra: Record<string, unknown> = {}): CatalogObject => ({ type: 'unit', id, name: id, revision: 1, ...extra });
const document = await sipocHotelRepository();
const CATALOG = document.catalog!;
const object = (d: ProjectDocument, id: string): CatalogObject => d.catalog!.find((o) => o.type === 'unit' && o.id === id)!;
const update = (d: ProjectDocument, id: string, fields: Record<string, unknown>) =>
  updateCatalogObject(d, { id, type: 'unit', baseRevision: object(d, id).revision, ...fields });
/** The repository with `external` of the unit `id` stored as `value`. */
const stored = (id: string, value: unknown): ProjectDocument => ({ ...document, catalog: CATALOG.map((o) => (o.id === id ? { ...o, external: value } : o)) });

describe('externalUnits', () => {
  test('names the nearest marked unit, itself included', () => {
    const expected = [[TRAVEL_AGENCY, TRAVEL_AGENCY], [BOOKING_DESK, TRAVEL_AGENCY], [GUESTS, GUESTS]];
    expect([...externalUnits(CATALOG)].sort()).toEqual([...expected].sort());
    // `external: false` under an external unit does not take it back inside.
    expect([...externalUnits(stored(BOOKING_DESK, false).catalog!)].sort()).toEqual([...expected].sort());
  });

  test('ends on loops, missing and malformed parents (#761)', () => {
    const loop = [
      unit('a', { parentRef: 'b' }), unit('b', { parentRef: 'a', external: true }), unit('c', { parentRef: 'a' }),
      unit('d', { parentRef: 'gone' }), unit('e', { parentRef: 'e' }), unit('constructor', { parentRef: 7 }),
      unit('f', { parentRef: 'g', external: false }), unit('g', { parentRef: 'f' }), unit('h', { parentRef: 'b', external: true }),
    ];
    expect([...externalUnits(loop)].sort()).toEqual([['a', 'b'], ['b', 'b'], ['c', 'b'], ['h', 'h']]);
  });

  test('is linear on a long chain', () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => unit(`u-${i}`, i === 19_999 ? { external: true } : { parentRef: `u-${i + 1}` }));
    expect(externalUnits(chain).size).toBe(20_000);
  });
});

describe('the field', () => {
  test('set then cleared gives back the file but for the revision; the value it has writes nothing', () => {
    const on = update(document, FINANCE, { external: true });
    expect(object(on.document, FINANCE)['external']).toBe(true);
    const off = update(on.document, FINANCE, { external: false });
    expect(object(off.document, FINANCE)).toEqual({ ...object(document, FINANCE), revision: 3 });
    expect(update(document, FINANCE, { external: false }).changed).toBe(false);
    expect(update(document, FINANCE, { external: null }).changed).toBe(false);
    expect(update(on.document, FINANCE, { external: true }).changed).toBe(false);
    expect(() => update(document, FINANCE, { external: 'yes' })).toThrow(/"external" must be true or false/);
    expect(() => update(document, NIGHT_CLEANING, { external: 'yes' })).toThrow(/"external" must be true or false/);
  });

  test('a value of another tool is editable, kept and warned about, until it is set', async () => {
    const renamed = update(document, NIGHT_CLEANING, { name: 'Builders' }).document;
    expect(object(decodeLila(encodeLila(renamed)), NIGHT_CLEANING)['external']).toBe('yes');
    const warned = async (d: ProjectDocument, locale: 'en' | 'es') =>
      (await lintCatalog(d, undefined, { locale })).filter((w) => w.code === 'W-UNIDAD-EXTERNA').map((w) => w.message);
    expect(await warned(renamed, 'en')).toEqual(['unit/constructor: "external" is not true or false; it counts as not marked and is kept as it is.']);
    expect(await warned(renamed, 'es')).toEqual(['unit/constructor: "external" no es true ni false; cuenta como no marcada y se conserva tal cual.']);
    expect(await warned(update(renamed, NIGHT_CLEANING, { external: true }).document, 'en')).toEqual([]);
  });
});

describe('the sheet', () => {
  const csv = catalogCsv(document, 'unit').text;
  const plan = (d: ProjectDocument, bytes: Uint8Array, name: 'u.csv' | 'u.xlsx') =>
    planCatalogImport(d, readCatalogSheets(name, bytes), name === 'u.csv' ? { format: 'csv', type: 'unit' } : { format: 'xlsx' });
  const text = (value: string) => new TextEncoder().encode(value);

  test('has the column after parentRef.name, and imports back as nothing', () => {
    const lines = csv.trimEnd().split(/\r?\n/);
    expect(lines[0]).toBe('id,name,description,revision,parentRef,parentRef.name,external,attributes');
    expect(lines.find((l) => l.startsWith(`${TRAVEL_AGENCY},`))).toBe(`${TRAVEL_AGENCY},Travel agency,,1,,,TRUE,`);
    expect(lines.find((l) => l.startsWith(`${GUESTS},`))).toBe(`${GUESTS},Guests,,1,,,TRUE,`);
    expect(lines.find((l) => l.startsWith('constructor,'))).toBe('constructor,Night cleaning,,1,,,"""yes""",');
    expect(lines.find((l) => l.startsWith(`${BOOKING_DESK},`))).toBe(`${BOOKING_DESK},Booking desk,,1,${TRAVEL_AGENCY},Travel agency,,`);
    for (const got of [plan(document, text(csv), 'u.csv'), plan(document, catalogWorkbook(document, ['unit']).bytes, 'u.xlsx')]) {
      expect(got.refused).toEqual([]);
      expect(got.rows.map((r) => r.action)).toEqual(CATALOG.filter((o) => o.type === 'unit').map(() => 'nothing'));
    }
  });

  test('FALSE, empty and 0 clear it; maybe is refused; no column changes nothing', () => {
    for (const cell of ['FALSE', '', '0']) {
      const got = plan(document, text(`id,name,revision,external\n${GUESTS},Guests,1,${cell}\n`), 'u.csv');
      expect(got.refused).toEqual([]);
      expect(got.rows).toMatchObject([{ action: 'update' }]);
      expect(object(applyCatalogBatch(document, got.rows).document, GUESTS)).not.toHaveProperty('external');
    }
    expect(plan(document, text(`id,name,revision,external\n${GUESTS},Guests,1,maybe\n`), 'u.csv').refused).toMatchObject([{ reason: 'cell-type', column: 'external' }]);
    expect(plan(document, text(`id,name,revision\n${GUESTS},Guests,1\n`), 'u.csv').rows).toMatchObject([{ action: 'nothing' }]);
  });
});

describe('a stored value that is not a boolean', () => {
  const text = (value: string) => new TextEncoder().encode(value);
  const roundTrip = (d: ProjectDocument) => [
    planCatalogImport(d, readCatalogSheets('u.csv', text(catalogCsv(d, 'unit').text)), { format: 'csv', type: 'unit' }),
    planCatalogImport(d, readCatalogSheets('u.xlsx', catalogWorkbook(d, ['unit']).bytes), { format: 'xlsx' }),
  ];

  test.each([null, 1, 0, -1, 'TRUE', 'true', '', '=1+1', { a: [1] }, [], 'x'.repeat(30_000)])('%j is warned about, kept and round trips', async (value) => {
    const d = stored(GUESTS, value);
    expect((await lintCatalog(d)).filter((w) => w.code === 'W-UNIDAD-EXTERNA' && w.object === `unit/${GUESTS}`)).toHaveLength(1);
    expect(externalUnits(d.catalog!).has(GUESTS)).toBe(false);
    expect(object(update(d, GUESTS, { name: 'Visitors' }).document, GUESTS)['external']).toEqual(value);
    for (const got of roundTrip(d)) {
      expect(got.refused).toEqual([]);
      expect(got.rows.filter((r) => r.action !== 'nothing')).toEqual([]);
    }
  });

  test.each([null, 0, 1, 'yes'])('%j is replaced by TRUE, FALSE or an empty cell, in a sheet and in the table', (value) => {
    const d = stored(GUESTS, value);
    for (const [cell, expected] of [['TRUE', true], ['FALSE', undefined], ['', undefined]] as const) {
      const got = planCatalogImport(d, readCatalogSheets('u.csv', text(`id,name,revision,external\n${GUESTS},Guests,1,${cell}\n`)), { format: 'csv', type: 'unit' });
      expect(object(applyCatalogBatch(d, got.rows).document, GUESTS)['external']).toBe(expected);
      const edited = applyCatalogEdits(d, [{ type: 'unit', id: GUESTS, key: 'external', text: cell, baseRevision: 1 }]);
      expect(object(edited.document, GUESTS)['external']).toBe(expected);
    }
  });

  test('a value nested too deeply to write leaves only its row out, and says so', () => {
    let value: unknown = [];
    for (let i = 0; i < 100_000; i++) value = [value];
    const { text, report } = catalogCsv(stored(GUESTS, value), 'unit');
    expect(report.tooLong).toMatchObject([{ id: GUESTS, column: 'external' }]);
    expect(text).toContain(TRAVEL_AGENCY);
  });

  test('false or null removes it, and a stored false is not rewritten by false', () => {
    for (const value of [false, null]) {
      expect(object(update(stored(GUESTS, 'yes'), GUESTS, { external: value }).document, GUESTS)).not.toHaveProperty('external');
      expect(object(update(stored(GUESTS, null), GUESTS, { external: value }).document, GUESTS)).not.toHaveProperty('external');
    }
    expect(update(stored(GUESTS, false), GUESTS, { external: false }).changed).toBe(false);
  });
});

describe('the CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lila-external-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('sets, shows and clears it', async () => {
    const file = join(dir, 'p.lila');
    writeFileSync(file, encodeLila(document));
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    expect(await main(['catalog', 'update', file, FINANCE, '--base-revision', '1', '--external'])).toBe(0);
    out.length = 0;
    expect(await main(['catalog', 'show', file, FINANCE, '--json'])).toBe(0);
    expect(out.join('\n')).toContain('"external": true');
    expect(await main(['catalog', 'update', file, FINANCE, '--base-revision', '2', '--no-external'])).toBe(0);
    expect(object(decodeLila(new Uint8Array(readFileSync(file))), FINANCE)).not.toHaveProperty('external');
    vi.restoreAllMocks();
  });
});
