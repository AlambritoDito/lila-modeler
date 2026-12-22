/**
 * #1005 (RM-06 § 3, § 7): `external` on units. A small stand-in for the "SIPOC Hotel" of #1003.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { readScenarioFile } from '../src/xlsx-read.js';
import {
  applyCatalogBatch,
  catalogCsv,
  catalogWorkbook,
  decodeLila,
  encodeLila,
  externalUnits,
  lintCatalog,
  planCatalogImport,
  updateCatalogObject,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { hotelDocument } from './project/fixtures/catalog-hotel.js';

const unit = (id: string, name: string, extra: Record<string, unknown> = {}): CatalogObject => ({ type: 'unit', id, name, revision: 1, ...extra });
const CATALOG = [
  unit('booking-desk', 'Booking desk', { parentRef: 'travel-agency' }),
  unit('constructor', 'Constructor', { external: 'yes' }),
  unit('finance', 'Finance'),
  unit('guests', 'Guests', { external: true }),
  unit('reception-desk', 'Reception desk', { parentRef: 'finance' }),
  unit('travel-agency', 'Travel agency', { external: true }),
];
const document: ProjectDocument = { ...hotelDocument(), formatVersion: 3, catalog: CATALOG };
const object = (d: ProjectDocument, id: string): CatalogObject => d.catalog!.find((o) => o.id === id)!;
const update = (d: ProjectDocument, id: string, fields: Record<string, unknown>) =>
  updateCatalogObject(d, { id, type: 'unit', baseRevision: object(d, id).revision, ...fields });

describe('externalUnits', () => {
  test('names the nearest marked unit, itself included', () => {
    expect([...externalUnits(CATALOG)]).toEqual(
      expect.arrayContaining([
        ['travel-agency', 'travel-agency'],
        ['booking-desk', 'travel-agency'],
        ['guests', 'guests'],
      ]),
    );
    expect(externalUnits(CATALOG).size).toBe(3);
    // `external: false` under an external unit does not take it back inside.
    const inside = CATALOG.map((o) => (o.id === 'booking-desk' ? { ...o, external: false } : o));
    expect(externalUnits(inside).get('booking-desk')).toBe('travel-agency');
  });

  test('ends on loops and missing parents (#761)', () => {
    const loop = [unit('a', 'A', { parentRef: 'b' }), unit('b', 'B', { parentRef: 'a', external: true }), unit('c', 'C', { parentRef: 'a' }), unit('d', 'D', { parentRef: 'gone' }), unit('e', 'E', { parentRef: 'e' })];
    expect([...externalUnits(loop)].sort()).toEqual([['a', 'b'], ['b', 'b'], ['c', 'b']]);
  });

  test('is linear on a long chain', () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => unit(`u-${i}`, `U${i}`, i === 19_999 ? { external: true } : { parentRef: `u-${i + 1}` }));
    expect(externalUnits(chain).size).toBe(20_000);
  });
});

describe('the field', () => {
  test('set then cleared gives back the file but for the revision; the value it has writes nothing', () => {
    const on = update(document, 'finance', { external: true });
    expect(object(on.document, 'finance')['external']).toBe(true);
    const off = update(on.document, 'finance', { external: false });
    expect(object(off.document, 'finance')).toEqual({ ...object(document, 'finance'), revision: 3 });
    expect(update(document, 'finance', { external: false }).changed).toBe(false);
    expect(update(document, 'finance', { external: null }).changed).toBe(false);
    expect(update(on.document, 'finance', { external: true }).changed).toBe(false);
    expect(() => update(document, 'finance', { external: 'yes' })).toThrow(/"external" must be true or false/);
    expect(() => update(document, 'constructor', { external: 'yes' })).toThrow(/"external" must be true or false/);
  });

  test('a value of another tool is editable, kept and warned about, until it is set', async () => {
    const renamed = update(document, 'constructor', { name: 'Builders' }).document;
    expect(object(decodeLila(encodeLila(renamed)), 'constructor')['external']).toBe('yes');
    const warned = async (d: ProjectDocument, locale: 'en' | 'es') =>
      (await lintCatalog(d, { locale })).filter((w) => w.code === 'W-UNIDAD-EXTERNA').map((w) => w.message);
    expect(await warned(renamed, 'en')).toEqual(['unit/constructor: "external" is not true or false; it counts as not marked and is kept as it is.']);
    expect(await warned(renamed, 'es')).toEqual(['unit/constructor: "external" no es true ni false; cuenta como no marcada y se conserva tal cual.']);
    expect(await warned(update(renamed, 'constructor', { external: true }).document, 'en')).toEqual([]);
  });
});

describe('the sheet', () => {
  const csv = catalogCsv(document, 'unit').text;
  const plan = (d: ProjectDocument, bytes: Uint8Array, name: 'u.csv' | 'u.xlsx') =>
    planCatalogImport(d, readScenarioFile(name, bytes), name === 'u.csv' ? { format: 'csv', type: 'unit' } : { format: 'xlsx' });
  const text = (value: string) => new TextEncoder().encode(value);

  test('has the column after parentRef.name, and imports back as nothing', () => {
    const lines = csv.trimEnd().split(/\r?\n/);
    expect(lines[0]).toBe('id,name,description,revision,parentRef,parentRef.name,external,attributes');
    expect(lines.find((l) => l.startsWith('guests,'))).toBe('guests,Guests,,1,,,TRUE,');
    expect(lines.find((l) => l.startsWith('constructor,'))).toBe('constructor,Constructor,,1,,,"""yes""",');
    expect(lines.find((l) => l.startsWith('booking-desk,'))).toBe('booking-desk,Booking desk,,1,travel-agency,Travel agency,,');
    for (const got of [plan(document, text(csv), 'u.csv'), plan(document, catalogWorkbook(document, ['unit']).bytes, 'u.xlsx')]) {
      expect(got.refused).toEqual([]);
      expect(got.rows.map((r) => r.action)).toEqual(CATALOG.map(() => 'nothing'));
    }
  });

  test('FALSE, empty and 0 clear it; maybe is refused; no column changes nothing', () => {
    for (const cell of ['FALSE', '', '0']) {
      const got = plan(document, text(`id,name,revision,external\nguests,Guests,1,${cell}\n`), 'u.csv');
      expect(got.refused).toEqual([]);
      expect(got.rows).toMatchObject([{ action: 'update' }]);
      expect(object(applyCatalogBatch(document, got.rows).document, 'guests')).not.toHaveProperty('external');
    }
    expect(plan(document, text('id,name,revision,external\nguests,Guests,1,maybe\n'), 'u.csv').refused).toMatchObject([{ reason: 'cell-type', column: 'external' }]);
    expect(plan(document, text('id,name,revision\nguests,Guests,1\n'), 'u.csv').rows).toMatchObject([{ action: 'nothing' }]);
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
    expect(await main(['catalog', 'update', file, 'finance', '--base-revision', '1', '--external'])).toBe(0);
    out.length = 0;
    expect(await main(['catalog', 'show', file, 'finance', '--json'])).toBe(0);
    expect(out.join('\n')).toContain('"external": true');
    expect(await main(['catalog', 'update', file, 'finance', '--base-revision', '2', '--no-external'])).toBe(0);
    expect(object(decodeLila(new Uint8Array(readFileSync(file))), 'finance')).not.toHaveProperty('external');
    vi.restoreAllMocks();
  });
});
