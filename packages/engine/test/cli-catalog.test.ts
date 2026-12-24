/**
 * `lila catalog export|import` (#823) through `main()`, on the Hotel tables fixture of #820 written
 * to disk: the export is the engine's `catalogWorkbook`/`catalogCsv` byte for byte and never touches
 * the `.lila`; the import plans once, prints every row, refusal and ignored cell, applies once and
 * saves once (nothing when no row applies, nothing on a dry run), exits `1` on any refused row, keeps
 * the archive's kept entries, waits on the lock like every other write, and treats the sheet as
 * untrusted input.
 */
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, ftruncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  catalogCsv,
  catalogTable,
  catalogTableCsv,
  catalogTableWorkbook,
  catalogWorkbook,
  decodeLila,
  encodeLila,
  formatVersionOf,
  type CatalogTable,
} from '../src/project/index.js';
import { readWorkbook } from '../src/xlsx-read.js';
import { hotelDocument } from './project/fixtures/catalog-hotel.js';
import { hotelTables, KEY_ENCODER } from './project/fixtures/hotel-tables.js';
import { KEPT, keptSix } from './project/fixtures/kept-six.js';
import { APPLICATIONS_MAP_ID, mapKindsHotelArchive, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from './project/fixtures/map-kinds-hotel.js';
import { GUEST_SATISFACTION, KPI_MISSING, kpiHotelLila } from './project/fixtures/kpi-hotel.js';
import { BOOKING, BREAKFAST, GUEST, HOTEL_STAY, product, PRODUCT_MANAGER, productsHotelLila, RELATED_BOOKING, ROOM_NIGHT, WEEKEND_PACKAGE } from './project/fixtures/products-hotel.js';
import { encodeLila as encodeLilaV1 } from './project/fixtures/lila-v1.js';
import { hotelArchive, QUALITY_FILES, SWITCH_ENTRY } from './project/fixtures/quality-hotel.js';
import { versionsQualityLila } from './project/fixtures/quality-versions.js';
import { frozenEntry, RELEASED, versionsHotel } from './project/fixtures/versions-hotel.js';

const HOTEL_SHA = 'efe6bb40ad2c7749544445c3b6e4c054f2d22c54132ed753328072cf62cf4e67';
const AUDITOR = 'role-h8ad7t0r3x5q';
const FINANCE = 'unit-h4fn2c3e7a9z';

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

let scratch: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-catalog-'));
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

/** `lila …` through `main()`: its exit code and what it printed on stdout and stderr. */
async function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(argv);
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}

/** The Hotel tables `.lila` (#820) on disk. */
function hotel(name = 'hotel-tables.lila'): string {
  const file = join(scratch, name);
  writeFileSync(file, encodeLila(hotelTables()));
  expect(sha(readFileSync(file))).toBe(HOTEL_SHA);
  return file;
}

/** What says a file was not written at all: its bytes, mtime and inode. */
function identity(file: string): { sha: string; mtimeMs: number; ino: number } {
  const info = statSync(file);
  return { sha: sha(readFileSync(file)), mtimeMs: info.mtimeMs, ino: info.ino };
}

/** `table` with the cell of `column` in the row whose id is `id` set to `value`. */
function edited(table: CatalogTable, id: string, column: string, value: string): CatalogTable {
  const at = table.columns.indexOf(column);
  return { ...table, rows: table.rows.map((row) => (row[0] === id ? row.map((cell, index) => (index === at ? value : cell)) : row)) };
}

/** The workbook of every type of `file`, with `edit` applied to one table. */
function workbook(file: string, edit: (table: CatalogTable) => CatalogTable = (t) => t): string {
  const document = decodeLila(new Uint8Array(readFileSync(file)));
  const out = join(scratch, `sheet-${Math.random().toString(36).slice(2)}.xlsx`);
  writeFileSync(out, catalogTableWorkbook(['role', 'unit', 'system', 'document'].map((type) => edit(catalogTable(document, type)))).bytes);
  return out;
}

describe('lila catalog export', () => {
  test('XLSX of every type is catalogWorkbook, each CSV is catalogCsv; the .lila is untouched', async () => {
    const file = hotel();
    const before = identity(file);
    const document = decodeLila(new Uint8Array(readFileSync(file)));
    const xlsx = await lila('catalog', 'export', file, '--out', join(scratch, 'cat.xlsx'));
    expect(xlsx.code, xlsx.err).toBe(0);
    expect(xlsx.out).toBe(`Catalog: ${scratch}/cat.xlsx\nunknown types: 0; excluded files: 0`);
    const bytes = new Uint8Array(readFileSync(join(scratch, 'cat.xlsx')));
    expect(sha(bytes)).toBe(sha(catalogWorkbook(document).bytes));
    expect(readWorkbook(bytes)).toEqual(readWorkbook(catalogWorkbook(document).bytes));
    for (const type of ['role', 'unit', 'system', 'document']) {
      const csv = await lila('catalog', 'export', file, '--out', join(scratch, `${type}.csv`), '--type', type);
      expect(csv.code, csv.err).toBe(0);
      expect(readFileSync(join(scratch, `${type}.csv`), 'utf8')).toBe(catalogCsv(document, type).text);
    }
    const one = await lila('catalog', 'export', file, '--out', join(scratch, 'system.xlsx'), '--type', 'system');
    expect(one.code).toBe(0);
    expect(readWorkbook(new Uint8Array(readFileSync(join(scratch, 'system.xlsx')))).map((s) => s.name)).toEqual(['system']);
    expect(identity(file)).toEqual(before);
  });

  test('a list entry with no text form stops neither export, and the sheets import back unchanged (#1274)', async () => {
    const file = join(scratch, 'bad.lila');
    const base = hotelTables();
    const bad = { type: 'position', id: 'position-bad', name: 'Bad', revision: 1, roleRefs: [{ toString: 1 }] };
    writeFileSync(file, encodeLila({ ...base, catalog: [...(base.catalog ?? []), bad] }));
    const before = identity(file);
    for (const [out, ...type] of [['cat.xlsx'], ['position.csv', '--type', 'position']] as const) {
      const exported = await lila('catalog', 'export', file, '--out', join(scratch, out), ...type);
      expect(exported.code, exported.err).toBe(0);
      const imported = await lila('catalog', 'import', file, join(scratch, out), ...type, '--dry-run');
      expect(imported.code, imported.err).toBe(0);
      expect(imported.out).toContain('0 to create, 0 to update');
      expect(imported.out).toContain('0 refused');
    }
    expect(readFileSync(join(scratch, 'position.csv'), 'utf8')).toContain('"[{""toString"":1}]"');
    expect(identity(file)).toEqual(before);
  });

  test('show prints a band whose `from` has no text form as the sheets word such a value (#1416)', async () => {
    const file = join(scratch, 'band.lila');
    const base = hotelTables();
    const levels = ['low', 'high'];
    const bad = { type: 'risk-scale', id: 's1', name: 'Scale', revision: 1, likelihoodLevels: levels, impactLevels: levels, bands: [{ from: { toString: 1 }, name: 'Low' }] };
    writeFileSync(file, encodeLila({ ...base, catalog: [...(base.catalog ?? []), bad] }));
    const shown = await lila('catalog', 'show', file, 's1', '--type', 'risk-scale');
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain('\n    Low ≥ [{"toString":1}]');
  });

  test('refusals: CSV without --type, an unknown type, an existing file, the project itself, a folder project', async () => {
    const file = hotel();
    const before = identity(file);
    writeFileSync(join(scratch, 'taken.xlsx'), 'mine');
    symlinkSync(file, join(scratch, 'link.xlsx'));
    const cases: [string[], string][] = [
      [['--out', join(scratch, 'role.csv')], 'lila catalog export: a CSV catalog sheet is one table: give its type. missing --type role|unit|system|document|position|person|risk-scale|risk|control|kpi|product|data-entity.'],
      [['--out', join(scratch, 'x.xlsx'), '--type', 'goal'], '"goal" is not a catalog type'],
      [['--out', join(scratch, 'x.xlsx'), '--type', 'constructor'], '"constructor" is not a catalog type'],
      [['--out', join(scratch, 'x.xlsx'), '--type', '__proto__'], '"__proto__" is not a catalog type'],
      [['--out', join(scratch, 'taken.xlsx')], 'already exists; nothing was written'],
      [['--out', join(scratch, 'link.xlsx'), '--force'], 'is the file being exported'],
      [['--out', file, '--force'], `${file}: give an .xlsx or a .csv file.`],
      [['--out', join(scratch, 'cat.ods')], 'give an .xlsx or a .csv file.'],
    ];
    for (const [options, message] of cases) {
      const { code, err } = await lila('catalog', 'export', file, ...options);
      expect(code, options.join(' ')).toBe(1);
      expect(err).toContain(message);
    }
    const es = await lila('catalog', 'export', file, '--out', join(scratch, 'role.csv'), '--locale', 'es');
    expect(es.err).toBe('lila catalog export: una hoja de catálogo CSV es una sola tabla: indica su tipo. falta --type role|unit|system|document|position|person|risk-scale|risk|control|kpi|product|data-entity.');
    expect(readFileSync(join(scratch, 'taken.xlsx'), 'utf8')).toBe('mine');
    expect(identity(file)).toEqual(before);
    mkdirSync(join(scratch, 'folder'));
    expect((await lila('catalog', 'export', join(scratch, 'folder'), '--out', join(scratch, 'f.xlsx'))).err).toContain('is not a .lila file.');
    expect(readdirSync(join(scratch, 'folder'))).toEqual([]);
  });
});

describe('lila catalog import', () => {
  test('the unchanged export: nothing for all 12 rows, exit 0, no write at all', async () => {
    const file = hotel();
    await lila('catalog', 'export', file, '--out', join(scratch, 'cat.xlsx'));
    const before = identity(file);
    const result = await lila('catalog', 'import', file, join(scratch, 'cat.xlsx'));
    expect(result.code, result.err).toBe(0);
    expect(result.out.split('\n')).toEqual([
      'nothing role/role-h5rc9p4t1n6s',
      'nothing role/role-h6sh3f8t2s7v',
      'nothing role/role-h7bl1l5g4c2k',
      `nothing role/${AUDITOR}`,
      'nothing unit/unit-h1op5r8t2n4s',
      'nothing unit/unit-h2fr0n7t9f3c',
      'nothing unit/unit-h3rc6p1d5k8e',
      `nothing unit/${FINANCE}`,
      'nothing system/constructor',
      'nothing system/system-h9pms4b7k2xw',
      'nothing document/document-h1rg5c4rd8mz',
      'nothing document/document-h2nv0c3t1pqa',
      'Nothing changes. Nothing was written.',
    ]);
    expect(result.err).toBe('');
    expect(identity(file)).toEqual(before);
    expect(before.sha).toBe(HOTEL_SHA);
  });

  test("Auditor's unitRef: --dry-run prints the update and writes nothing; the import writes once, revision 2", async () => {
    const file = hotel();
    const sheet = workbook(file, (t) => (t.type === 'role' ? edited(t, AUDITOR, 'unitRef', FINANCE) : t));
    const before = identity(file);
    const dry = await lila('catalog', 'import', file, sheet, '--dry-run');
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out).toContain(`update role/${AUDITOR} unitRef`);
    expect(dry.out).toContain(`ignored edit: role row 5 column unitRef.name (name and attachment cells are not imported)`);
    expect(dry.out).toContain('Dry run: 0 to create, 1 to update, 11 unchanged, 0 refused. Nothing was written.');
    expect(identity(file)).toEqual(before);
    const applied = await lila('catalog', 'import', file, sheet);
    expect(applied.code, applied.err).toBe(0);
    expect(applied.out).toContain(`Applied 1 row to ${file}, 0 refused.`);
    const after = identity(file);
    expect(after.sha).not.toBe(before.sha);
    // Only the Auditor's file changed in the archive.
    const changed = Object.entries(unzipSync(new Uint8Array(readFileSync(file))))
      .filter(([name, data]) => sha(data) !== sha(unzipSync(encodeLila(hotelTables()))[name] ?? new Uint8Array()))
      .map(([name]) => name);
    expect(changed).toEqual([`catalog/role/${AUDITOR}.json`]);
    const shown = await lila('catalog', 'show', file, AUDITOR);
    expect(shown.out.split('\n')).toEqual([`role/${AUDITOR}  "Auditor"  revision 2`, `  unitRef: ${FINANCE}`]);
    // The same sheet again: nothing left to do, no write.
    expect((await lila('catalog', 'import', file, sheet)).out).toContain('Nothing changes. Nothing was written.');
    expect(identity(file)).toEqual(after);
  });

  test('an unknown id is refused (exit 1, nothing written); --create-with-ids creates it', async () => {
    const file = hotel();
    await lila('catalog', 'export', file, '--out', join(scratch, 'role.csv'), '--type', 'role');
    const csv = readFileSync(join(scratch, 'role.csv'), 'utf8');
    writeFileSync(join(scratch, 'role.csv'), `${csv}role-h0n3w0000001,Night porter,,,,,\r\n`);
    const before = identity(file);
    const refused = await lila('catalog', 'import', file, join(scratch, 'role.csv'), '--type', 'role');
    expect(refused.code).toBe(1);
    expect(refused.err).toBe('role row 6 column id: unknown-id: no catalog object of type role has the id "role-h0n3w0000001".');
    expect(refused.out).toContain('Nothing applied, 1 refused. Nothing was written.');
    expect(identity(file)).toEqual(before);
    const created = await lila('catalog', 'import', file, join(scratch, 'role.csv'), '--type', 'role', '--create-with-ids');
    expect(created.code, created.err).toBe(0);
    expect(created.out).toContain('create role/role-h0n3w0000001 name');
    expect(created.out).toContain(`Applied 1 row to ${file}, 0 refused.`);
    expect((await lila('catalog', 'show', file, 'role-h0n3w0000001')).out).toBe('role/role-h0n3w0000001  "Night porter"  revision 1');
  });

  test('one change and one refused row: the change is written, exit 1, the summary counts both', async () => {
    const file = hotel();
    const sheet = join(scratch, 'role.csv');
    writeFileSync(sheet, `id,name,revision,unitRef\r\n${AUDITOR},Auditor,1,${FINANCE}\r\nrole-h7bl1l5g4c2k,Billing clerk,1,unit-h0n0n3x1st00\r\n`);
    const result = await lila('catalog', 'import', file, sheet, '--type', 'role');
    expect(result.code).toBe(1);
    expect(result.out.split('\n')).toEqual([`update role/${AUDITOR} unitRef`, `Applied 1 row to ${file}, 1 refused.`]);
    expect(result.err).toBe('role row 3 column unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.');
    const es = await lila('catalog', 'import', file, sheet, '--type', 'role', '--locale', 'es', '--dry-run');
    expect(es.err).toBe('role fila 3 columna unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.');
    expect(es.out).toContain('Simulacro: 0 por crear, 0 por actualizar, 1 sin cambios, 1 rechazada. No se escribió nada.');
  });

  test('`constructor` (#762) is an id like any other: nothing, then an update of its url', async () => {
    const file = hotel();
    await lila('catalog', 'export', file, '--out', join(scratch, 'cat.xlsx'));
    expect((await lila('catalog', 'import', file, join(scratch, 'cat.xlsx'))).out).toContain('nothing system/constructor');
    const sheet = workbook(file, (t) => (t.type === 'system' ? edited(t, KEY_ENCODER, 'url', 'https://keys.example.test/') : t));
    const result = await lila('catalog', 'import', file, sheet);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('update system/constructor url');
    expect((await lila('catalog', 'show', file, 'constructor')).out).toContain('"Key card encoder"  revision 2');
    // Hostile sheet names are ignored sheets, never types.
    const hostile = join(scratch, 'hostile.xlsx');
    writeFileSync(hostile, catalogTableWorkbook([{ ...catalogTable(hotelTables(), 'role'), type: '__proto__' }, { ...catalogTable(hotelTables(), 'role'), type: 'constructor' }]).bytes);
    const ignored = await lila('catalog', 'import', file, hostile, '--json');
    expect(JSON.parse(ignored.out)).toMatchObject({ rows: [], refused: [], ignoredSheets: ['__proto__', 'constructor'], written: false });
  });

  test('--json has the plan and the outcome', async () => {
    const file = hotel();
    const sheet = workbook(file, (t) => (t.type === 'role' ? edited(t, AUDITOR, 'unitRef', FINANCE) : t));
    const result = await lila('catalog', 'import', file, sheet, '--type', 'role', '--dry-run', '--json');
    expect(result.code).toBe(0);
    const json = JSON.parse(result.out) as Record<string, unknown>;
    for (const key of ['rows', 'refused', 'ignoredColumns', 'ignoredSheets', 'companionEdits', 'wouldUpgrade', 'written', 'applied']) expect(json).toHaveProperty(key);
    expect(json).toMatchObject({ format: 'xlsx', dryRun: true, written: false, ignoredSheets: ['unit', 'system', 'document'], wouldUpgrade: false });
    expect((json.rows as { action: string }[]).map((r) => r.action)).toEqual(['nothing', 'nothing', 'nothing', 'update']);
  });

  test('a version 1 file: the version 3 warning on --dry-run (nothing written) and on the import (version 3 written)', async () => {
    const file = join(scratch, 'v1.lila');
    writeFileSync(file, encodeLilaV1(hotelDocument(1)));
    const sheet = join(scratch, 'roles.csv');
    writeFileSync(sheet, 'id,name\r\n,Night auditor\r\n');
    const before = identity(file);
    const dry = await lila('catalog', 'import', file, sheet, '--type', 'role', '--dry-run');
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out).toContain('create role (roles row 2) name');
    expect(dry.out).toContain('warning This change saves the file as repository version 3 (it adds a catalog).');
    expect(identity(file)).toEqual(before);
    const json = JSON.parse((await lila('catalog', 'import', file, sheet, '--type', 'role', '--dry-run', '--json')).out) as Record<string, unknown>;
    expect(json).toMatchObject({ wouldUpgrade: true, written: false });
    const applied = await lila('catalog', 'import', file, sheet, '--type', 'role');
    expect(applied.code, applied.err).toBe(0);
    expect(applied.out).toContain('warning This change saves the file as repository version 3');
    expect(formatVersionOf(decodeLila(new Uint8Array(readFileSync(file))))).toBe(3);
    expect((await lila('catalog', 'list', file, '--type', 'role')).out).toMatch(/"Night auditor"  revision 1/);
  });

  test('a .lila with kept entries keeps them byte for byte; a folder project is refused and left alone', async () => {
    const file = join(scratch, 'kept.lila');
    writeFileSync(file, keptSix());
    const kept = (): Record<string, string> => {
      const entries = unzipSync(new Uint8Array(readFileSync(file)));
      return Object.fromEntries(KEPT.map((name) => [name, sha(entries[name]!)]));
    };
    const before = kept();
    expect(Object.values(before).every((value) => value !== sha(new Uint8Array()))).toBe(true);
    const sheet = join(scratch, 'role.csv');
    writeFileSync(sheet, 'id,name\r\n,Concierge\r\n');
    const result = await lila('catalog', 'import', file, sheet, '--type', 'role');
    expect(result.code, result.err).toBe(0);
    expect(result.out).toMatch(/Applied 1 row to /);
    expect(kept()).toEqual(before);
    expect(Object.keys(unzipSync(new Uint8Array(readFileSync(file))))).toEqual(expect.arrayContaining([...KEPT, 'catalog/document/document-x9d2k7m4q1wa.json']));
    expect(strFromU8(unzipSync(new Uint8Array(readFileSync(file)))['notes.md']!)).toBe('kept note');

    // A folder project: refused before anything is read or written.
    const folder = join(scratch, 'project');
    mkdirSync(folder);
    writeFileSync(join(folder, 'notes.md'), 'mine');
    const refused = await lila('catalog', 'import', folder, sheet, '--type', 'role');
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${folder} is not a .lila file.`);
    expect(readdirSync(folder)).toEqual(['notes.md']);
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('mine');
  });

  test('while another writer holds the lock, the import waits and fails exactly as `catalog update` does', async () => {
    const file = hotel();
    const sheet = workbook(file, (t) => (t.type === 'role' ? edited(t, AUDITOR, 'unitRef', FINANCE) : t));
    writeFileSync(`${file}.lock`, '');
    const before = identity(file);
    const update = await lila('catalog', 'update', file, AUDITOR, '--base-revision', '1', '--unit-ref', FINANCE);
    const imported = await lila('catalog', 'import', file, sheet);
    expect(update.code).toBe(1);
    expect(imported.code).toBe(1);
    expect(update.err).toContain('another program is saving');
    expect(imported.err).toBe(update.err);
    expect(identity(file)).toEqual(before);
  }, 30_000);

  test('the sheet is untrusted: missing, a folder (or a link to one), the wrong extension, too large, not a workbook; odd file names', async () => {
    const file = hotel();
    const before = identity(file);
    mkdirSync(join(scratch, 'dir.xlsx'));
    symlinkSync(join(scratch, 'dir.xlsx'), join(scratch, 'link.xlsx'));
    writeFileSync(join(scratch, 'notes.txt'), 'id,name\r\n');
    writeFileSync(join(scratch, 'bad.xlsx'), 'not a zip');
    const big = join(scratch, 'big.csv');
    // Sparse: the size is checked before anything is read.
    const fd = openSync(big, 'w');
    ftruncateSync(fd, 50 * 1024 * 1024 + 1);
    closeSync(fd);
    const cases: [string[], string][] = [
      [[join(scratch, 'none.xlsx')], `the file ${scratch}/none.xlsx does not exist.`],
      [[join(scratch, 'dir.xlsx')], `the file ${scratch}/dir.xlsx does not exist.`],
      [[join(scratch, 'link.xlsx')], `the file ${scratch}/link.xlsx does not exist.`],
      [[join(scratch, 'notes.txt')], 'give an .xlsx or a .csv file.'],
      [[big, '--type', 'role'], `${big} is too large to import.`],
      [[join(scratch, 'bad.xlsx')], 'cannot be read as a spreadsheet'],
      [[join(scratch, 'role.csv')], 'lila catalog import: a CSV catalog sheet is one table: give its type. missing --type role|unit|system|document|position|person|risk-scale|risk|control|kpi|product|data-entity.'],
      [[join(scratch, 'role.csv'), '--type', 'constructor'], '"constructor" is not a catalog type'],
      [[join(scratch, 'role.csv'), '--type', '__proto__'], '"__proto__" is not a catalog type'],
      [[], 'expected <project.lila> <sheet.xlsx|sheet.csv>.'],
    ];
    for (const [args, message] of cases) {
      const { code, err } = await lila('catalog', 'import', file, ...args);
      expect(code, args.join(' ')).toBe(1);
      expect(err).toContain(message);
    }
    expect((await lila('catalog', 'import', file, join(scratch, 'role.csv'), '--lang', 'es')).err).toContain('falta --type');
    // A path with shell metacharacters is a path: passed as an argument, never through a shell.
    const odd = join(scratch, `a;$(touch pwned) 'b".csv`);
    writeFileSync(odd, `id,name,revision,unitRef\r\n${AUDITOR},Auditor,1,\r\n`);
    const result = await lila('catalog', 'import', file, odd, '--type', 'role', '--dry-run');
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(`nothing role/${AUDITOR}`);
    expect(readdirSync(scratch)).not.toContain('pwned');
    expect(identity(file)).toEqual(before);
  });

  test('--help lists export and import after the other subcommands, in both languages', async () => {
    const en = await lila('catalog', '--help');
    const lines = en.out.split('\n').filter((line) => /^\s+lila catalog \w+/.test(line)).map((line) => line.trim().split(' ')[2]);
    expect(lines).toEqual(['list', 'show', 'create', 'update', 'delete', 'usages', 'adopt', 'assess', 'export', 'import', 'attach', 'detach', 'extract', 'attachments']);
    expect(en.out).toContain('lila catalog import <project.lila> <sheet.xlsx|sheet.csv> [--type type] [--create-with-ids]');
    expect((await lila('catalog', '--help', '--locale', 'es')).out).toContain('lila catalog export <proyecto.lila> --out archivo.xlsx|archivo.csv');
    expect((await lila('catalog', 'nope')).err).toContain('use list, show, create, update, delete, usages, adopt, assess, export, import, attach, detach, extract, attachments.');
  });
});

test('every report entry names its type: a lossy cell and a too-long row', async () => {
  const document = hotelTables();
  const catalog = (document.catalog ?? []).map((o) =>
    o.id === AUDITOR ? { ...o, name: 'Audi\u0007tor' } : o.id === FINANCE ? { ...o, description: 'x'.repeat(32_768) } : o);
  const file = join(scratch, 'odd.lila');
  writeFileSync(file, encodeLila({ ...document, catalog }));
  const result = await lila('catalog', 'export', file, '--out', join(scratch, 'odd.xlsx'));
  expect(result.code).toBe(0);
  expect(result.out.split('\n').slice(2)).toEqual([
    `warning lossy cell: role/${AUDITOR} name (characters a workbook cannot hold were dropped)`,
    `warning row left out: unit/${FINANCE} description has 32768 characters, over 32,767`,
  ]);
  const csv = await lila('catalog', 'export', file, '--out', join(scratch, 'unit.csv'), '--type', 'unit');
  expect(csv.out.split('\n').slice(2)).toEqual([`warning row left out: unit/${FINANCE} description has 32768 characters, over 32,767`]);
  expect(readFileSync(join(scratch, 'unit.csv'), 'utf8')).toBe(catalogTableCsv(catalogTable(decodeLila(new Uint8Array(readFileSync(file))), 'unit')).text);
});

test('lila catalog on a KPI (#958): create, set and clear every field, adopt, delete; the risk of the same id stays', async () => {
  const file = join(scratch, 'kpi.lila');
  writeFileSync(file, await kpiHotelLila());
  const entry = (path: string): string => strFromU8(unzipSync(readFileSync(file))[path]!);
  const risk = entry('catalog/risk/constructor.json');
  const stored = (): Record<string, unknown> => JSON.parse(entry('catalog/kpi/constructor.json')) as Record<string, unknown>;
  const set = ['--unit', 'h', '--target=-1.5', '--tolerance', '0', '--direction', 'target', '--frequency', 'daily',
    '--source', 'simulated', '--metric', 'process.completed', '--scenario', 'as-is.scenario.json'];
  const owner = (JSON.parse(entry('catalog/kpi/kpi-h1ch3ck1nm1n.json')) as { ownerRef: string }).ownerRef;
  const update = (revision: number, ...args: string[]) =>
    lila('catalog', 'update', file, GUEST_SATISFACTION, '--type', 'kpi', '--base-revision', String(revision), ...args);

  expect((await update(1, '--owner-ref', owner, ...set)).code).toBe(0);
  expect(stored()).toMatchObject({ ownerRef: owner, unit: 'h', target: -1.5, tolerance: 0, direction: 'target', frequency: 'daily', source: 'simulated', metric: 'process.completed', scenario: 'as-is.scenario.json', revision: 2 });
  const settled = identity(file);
  expect((await update(2, '--owner-ref', owner, ...set)).code).toBe(0);
  expect(identity(file)).toEqual(settled);

  for (const bad of [['--tolerance=-1'], ['--target', 'four'], ['--metric', 'process.sigma'], ['--scenario', 'a/b.scenario.json'], ['--owner-ref', KPI_MISSING]]) {
    expect((await update(2, ...bad)).code, bad.join(' ')).toBe(1);
  }
  expect(identity(file)).toEqual(settled);

  const clear = ['owner-ref', 'unit', 'target', 'tolerance', 'direction', 'frequency', 'source', 'metric', 'scenario'].flatMap((o) => [`--${o}`, '']);
  expect((await update(2, ...clear)).code).toBe(0);
  expect(Object.keys(stored())).toEqual(['type', 'id', 'name', 'revision']);

  expect((await lila('catalog', 'delete', file, GUEST_SATISFACTION, '--type', 'kpi')).code).toBe(0);
  expect(unzipSync(readFileSync(file))['catalog/kpi/constructor.json']).toBeUndefined();
  expect((await lila('catalog', 'adopt', file, KPI_MISSING, '--type', 'kpi', '--name', 'Adopted')).code).toBe(0);
  expect(JSON.parse(entry(`catalog/kpi/${KPI_MISSING}.json`))).toEqual({ type: 'kpi', id: KPI_MISSING, name: 'Adopted', revision: 1 });
  expect((await lila('catalog', 'create', file, '--type', 'kpi', '--name', 'New', '--target', '95', '--unit', '%')).code).toBe(0);
  expect(entry('catalog/risk/constructor.json')).toBe(risk);
});

test('lila catalog --depends-on-ref (#1156): repeatable, replaces, clears, never itself; lila validate says why a list is odd', async () => {
  const [pms, pay] = ['system-h0pms00000a1', 'system-h0pay00000b2'];
  const tables = hotelTables();
  const system = (id: string, name: string) => ({ type: 'system', id, name, revision: 1 });
  const file = join(scratch, 'depends.lila');
  writeFileSync(file, encodeLila({ ...tables, catalog: [...tables.catalog!, system(pms, 'Property system'), system(pay, 'Payment gateway')] }));
  const stored = (): string => strFromU8(unzipSync(readFileSync(file))[`catalog/system/${pms}.json`]!);
  const update = (revision: number, ...args: string[]) => lila('catalog', 'update', file, pms, '--base-revision', String(revision), ...args);

  expect((await update(1, '--depends-on-ref', pay)).code).toBe(0);
  expect(stored()).toContain(`"dependsOnRefs": [\n    "${pay}"\n  ]`);
  const before = identity(file);
  const self = await update(2, '--depends-on-ref', pms);
  expect(self.code).toBe(1);
  expect(self.err).toContain(`system/${pms} cannot depend on itself.`);
  expect((await update(2, '--depends-on-ref', pms, '--locale', 'es')).err).toContain(`system/${pms} no puede depender de sí mismo.`);
  expect(identity(file)).toEqual(before);
  expect((await lila('catalog', 'usages', file, pay, '--json')).out).toContain('"field": "dependsOnRefs"');
  expect((await lila('catalog', 'delete', file, pay)).err).toContain(`system/${pms} dependsOnRefs`);
  expect((await update(2, '--clear-depends-on-refs')).code).toBe(0);
  expect(stored()).not.toContain('dependsOnRefs');

  const folder = join(scratch, 'depends-validate.lila');
  writeFileSync(folder, encodeLila({ ...tables, catalog: [...tables.catalog!, { ...system(pms, 'Property system'), dependsOnRefs: 'x' }] }));
  expect((await lila('validate', folder, '--process', 'check-in')).out).toContain(`W-SISTEMA-DEPENDENCIA  system/${pms}: dependsOnRefs is not a list of system ids`);
});

test('lila catalog on a product (#1244): create, components and their loops, safe delete, the sheet', async () => {
  const file = join(scratch, 'products.lila');
  writeFileSync(file, productsHotelLila(product(WEEKEND_PACKAGE, 'Weekend package', [HOTEL_STAY])));
  const entry = (id: string): string => strFromU8(unzipSync(readFileSync(file))[`catalog/product/${id}.json`]!);
  const loop = {
    en: `product/${HOTEL_STAY} is product/${ROOM_NIGHT} or contains it: as its component it would close a loop of components.`,
    es: `product/${HOTEL_STAY} es product/${ROOM_NIGHT} o lo contiene: como componente suyo cerraría un ciclo de componentes.`,
  };
  const before = identity(file);

  const sheet = join(scratch, 'products.csv');
  writeFileSync(sheet, `id,name,revision,componentRefs\n${ROOM_NIGHT},Room night,1,${HOTEL_STAY}\n`);
  for (const locale of ['en', 'es'] as const) {
    const refused = await lila('catalog', 'update', file, ROOM_NIGHT, '--type', 'product', '--base-revision', '1', '--component-ref', HOTEL_STAY, '--locale', locale);
    expect([refused.code, refused.err]).toEqual([1, expect.stringContaining(loop[locale])]);
    const imported = await lila('catalog', 'import', file, sheet, '--type', 'product', '--locale', locale);
    expect([imported.code, imported.out + imported.err]).toEqual([1, expect.stringContaining(loop[locale])]);
  }
  const used = await lila('catalog', 'delete', file, ROOM_NIGHT, '--type', 'product');
  expect([used.code, used.err]).toEqual([1, expect.stringMatching(new RegExp(`E-OBJETO-EN-USO[^]*${HOTEL_STAY}[^]*componentRefs`))]);
  const owner = await lila('catalog', 'delete', file, PRODUCT_MANAGER, '--type', 'role');
  expect([owner.code, owner.err]).toEqual([1, expect.stringMatching(new RegExp(`E-OBJETO-EN-USO[^]*${HOTEL_STAY}[^]*ownerRef`))]);
  const looping = await lila('catalog', 'delete', file, BREAKFAST, '--type', 'product', '--replace-with', WEEKEND_PACKAGE);
  expect([looping.code, looping.err]).toEqual([1, expect.stringContaining(`product/${WEEKEND_PACKAGE} is product/${HOTEL_STAY} or contains it`)]);
  const missing = await lila('catalog', 'update', file, ROOM_NIGHT, '--type', 'product', '--base-revision', '1', '--component-ref', PRODUCT_MANAGER);
  expect([missing.code, missing.err]).toEqual([1, expect.stringContaining(PRODUCT_MANAGER)]);
  expect(identity(file)).toEqual(before);

  const created = await lila('catalog', 'create', file, '--type', 'product', '--name', 'Late check-out', '--component-ref', ROOM_NIGHT, '--json');
  expect(created.code, created.err).toBe(0);
  const { object } = JSON.parse(created.out) as { object: { id: string } };
  expect(entry(object.id)).toBe(`${JSON.stringify({ type: 'product', id: object.id, name: 'Late check-out', revision: 1, componentRefs: [ROOM_NIGHT] }, null, 2)}\n`);
  expect(formatVersionOf(decodeLila(new Uint8Array(readFileSync(file))))).toBe(3);
  expect((await lila('catalog', 'update', file, object.id, '--base-revision', '1', '--clear-component-refs')).code).toBe(0);
  expect(JSON.parse(entry(object.id))).toEqual({ type: 'product', id: object.id, name: 'Late check-out', revision: 2 });
  expect((await lila('catalog', 'delete', file, ROOM_NIGHT, '--replace-with', BREAKFAST)).code).toBe(0);
  expect(JSON.parse(entry(HOTEL_STAY))).toMatchObject({ componentRefs: [BREAKFAST], revision: 2 });
});

test('lila validate (#1293): the warnings of quality records last, whatever --process says, and none while off', async () => {
  const file = join(scratch, 'quality.lila');
  const warnings = async (...args: string[]): Promise<{ code: string; file?: string; message: string }[]> =>
    (JSON.parse((await lila('validate', file, '--json', ...args)).out) as { catalogWarnings: { code: string; file?: string; message: string }[] }).catalogWarnings;
  writeFileSync(file, hotelArchive({}));
  const plain = await lila('validate', file, '--process', 'check-in', '--json');
  const without = await warnings('--process', 'check-in');

  writeFileSync(file, hotelArchive(QUALITY_FILES));
  const on = await warnings('--process', 'check-in');
  expect(on.slice(0, without.length)).toEqual(without);
  const added = on.slice(without.length);
  expect(added.map((w) => [w.code, w.file])).toEqual([
    ['W-REGISTRO-AUSENTE', 'records/quality-audit/quality-audit-4k9w2m7q1z8c.json'],
    ['W-REGISTRO-AUSENTE', 'records/quality-finding/constructor.json'],
    ['W-REGISTRO-AUSENTE', 'records/quality-finding/constructor.json'],
    ['W-REGISTRO-AUSENTE', 'records/quality-finding/quality-finding-b7x1n5t9c3ld.json'],
  ]);
  expect((await warnings('--process', 'billing')).filter((w) => w.code.startsWith('W-REGISTRO'))).toEqual(added);
  expect((await lila('validate', file, '--process', 'check-in', '--lang', 'es')).out).toContain('W-REGISTRO-AUSENTE  records/quality-finding/constructor.json: about nombra __proto__');

  writeFileSync(file, hotelArchive({ ...QUALITY_FILES, [SWITCH_ENTRY]: '{"formatVersion": 1, "enabled": false}' }));
  expect((await lila('validate', file, '--process', 'check-in', '--json')).out).toBe(plain.out);
});

test('lila validate (#1293) on a repository with versions: exactly the two absent elements of the draft', async () => {
  const path = join(scratch, 'versions-quality.lila');
  writeFileSync(path, await versionsQualityLila());
  const run = await lila('validate', path, '--process', 'check-in', '--json');
  expect(run.err).toBe('');
  const { catalogWarnings } = JSON.parse(run.out) as { catalogWarnings: { code: string; file?: string; field?: string; message: string }[] };
  const file = 'records/quality-finding/constructor.json';
  expect(catalogWarnings.filter((w) => w.code.startsWith('W-REGISTRO'))).toEqual(
    ['__proto__', 'toString'].map((element) => ({
      code: 'W-REGISTRO-AUSENTE', file, field: 'about',
      message: `${file}: about names ${element} (process process-h1chk1n0a2b3), which is not in the repository; it is kept as it is.`,
    })),
  );

  // The released version without the element its record names: said while its content can be read.
  const hotel = await versionsHotel();
  const model = frozenEntry(RELEASED, 'model.bpmn');
  const changed = { [model]: hotel.files[model]!.replaceAll('Task_Verify', 'Task_Verifi') };
  const absent = async (extra: Record<string, string | null>): Promise<number> => {
    writeFileSync(path, await versionsQualityLila(extra));
    const again = await lila('validate', path, '--process', 'check-in', '--json');
    expect(again.code).toBe(run.code);
    return (JSON.parse(again.out) as { catalogWarnings: { code: string }[] }).catalogWarnings.filter((w) => w.code === 'W-REGISTRO-AUSENTE').length;
  };
  expect(await absent(changed)).toBe(3);
  expect(await absent({ ...changed, [frozenEntry(RELEASED, 'as-is.scenario.json')]: null })).toBe(2);
  expect(await absent({ [model]: 'not a model' })).toBe(2);
});

test('lila catalog on a data entity (#1245): data fields as options, never JSON, and the refusals', async () => {
  const file = join(scratch, 'entities.lila');
  writeFileSync(file, productsHotelLila());
  const entry = (id: string): string => strFromU8(unzipSync(readFileSync(file))[`catalog/data-entity/${id}.json`]!);
  const created = await lila('catalog', 'create', file, '--type', 'data-entity', '--name', 'Booking', '--data-field', 'Arrival: The first night', '--data-field', 'Nights', '--json');
  expect(created.code, created.err).toBe(0);
  const { object } = JSON.parse(created.out) as { object: { id: string } };
  expect(entry(object.id)).toBe(`${JSON.stringify({ type: 'data-entity', id: object.id, name: 'Booking', revision: 1, dataFields: [{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }] }, null, 2)}\n`);

  const before = identity(file);
  const update = (...argv: string[]) => lila('catalog', 'update', file, BOOKING, '--base-revision', '1', ...argv);
  for (const [locale, text] of [['en', '--data-field is one entry: it cannot hold a line break'], ['es', '--data-field es una sola entrada: no puede tener un salto de línea']] as const) {
    const broken = await update('--data-field', 'a\nb', '--locale', locale);
    expect([broken.code, broken.err]).toEqual([1, expect.stringContaining(text)]);
  }
  for (const value of ['', 'n'.repeat(81), `a: ${'d'.repeat(241)}`]) {
    const refused = await update('--data-field', value);
    expect([refused.code, refused.err]).toEqual([1, expect.stringContaining('"dataFields" must be a list of 1 to 100')]);
  }
  expect((await update(...Array.from({ length: 101 }, () => '--data-field=a'))).code).toBe(1);
  expect((await update('--data-field', 'a', '--clear-data-fields')).code).toBe(1);
  expect(identity(file)).toEqual(before);

  expect((await update('--data-field', '[VIP] flag')).code).toBe(0);
  expect(JSON.parse(entry(BOOKING))).toMatchObject({ dataFields: [{ name: '[VIP] flag' }] });
  expect((await lila('catalog', 'update', file, BOOKING, '--base-revision', '2', '--clear-data-fields')).code).toBe(0);
  expect(JSON.parse(entry(BOOKING))).not.toHaveProperty('dataFields');
});

test('relations between data entities (#1246): written as § 3.1, checked, listed, freed by a delete, and `validate` tells their labels apart', async () => {
  const file = join(scratch, 'relations.lila');
  writeFileSync(file, productsHotelLila());
  const stored = (): unknown => (JSON.parse(strFromU8(unzipSync(readFileSync(file))[`catalog/data-entity/${BOOKING}.json`]!)) as Record<string, unknown>)['relatesTo'];
  const update = (revision: number, ...argv: string[]) => lila('catalog', 'update', file, BOOKING, '--base-revision', String(revision), ...argv);
  expect((await update(1, '--relation', `${GUEST}: made by`)).code).toBe(0);
  expect(stored()).toEqual([{ ref: GUEST, label: 'made by' }]);
  expect((await lila('catalog', 'usages', file, GUEST)).out).toContain(`data-entity/${BOOKING} relatesTo`);

  const before = identity(file);
  for (const [text, ...values] of [
    ['relatesTo lists', GUEST, GUEST],
    ['matches no data-entity', 'nobody'],
    ['(a product has that id)', HOTEL_STAY],
    ['"relatesTo" must be a list of 1 to 100', `${GUEST}: ${'l'.repeat(81)}`],
    ['--relation is one entry', `${GUEST}: a\nb`],
  ] as const) {
    const refused = await update(2, ...values.flatMap((value) => ['--relation', value]));
    expect([refused.code, refused.err]).toEqual([1, expect.stringContaining(text)]);
  }
  expect((await update(2, '--relation', GUEST, '--clear-relations')).code).toBe(1);
  expect(identity(file)).toEqual(before);

  expect((await update(2, '--relation', `${GUEST}: billing`, '--relation', `${GUEST}: delivery`, '--relation', BOOKING)).code).toBe(0);
  const warned = async (path: string): Promise<string[]> => {
    const { out, err } = await lila('validate', path, '--process', 'check-in');
    expect(err).toBe('');
    return out.split('\n').filter((line) => line.includes('W-REF-DUPLICADA'));
  };
  expect(await warned(file)).toEqual([]);
  const repeated = join(scratch, 'repeated.lila');
  writeFileSync(repeated, productsHotelLila({ ...RELATED_BOOKING, relatesTo: [{ ref: GUEST, label: 'a' }, { ref: GUEST, label: 'a' }] }));
  expect(await warned(repeated)).toEqual([expect.stringContaining(`data-entity/${BOOKING}: relatesTo lists "${GUEST}" more than once`)]);
  const inUse = await lila('catalog', 'delete', file, GUEST);
  expect([inUse.code, inUse.err]).toEqual([1, expect.stringContaining(`data-entity/${BOOKING} relatesTo`)]);
  expect((await lila('catalog', 'delete', file, GUEST, '--remove-references')).code).toBe(0);
  expect(stored()).toEqual([{ ref: BOOKING }]);
  expect((await update(4, '--clear-relations')).code).toBe(0);
  expect(stored()).toBeUndefined();
});

test('a text such as _x0041_ goes through catalog export and import unchanged (#1071)', async () => {
  const [id, name, description] = ['role-h0x0041', 'Clerk _x0041_', '_x005F_ _x0041_x0042_ _x00e9_'];
  const source = join(scratch, 'source.lila');
  const base = hotelTables();
  writeFileSync(source, encodeLila({ ...base, catalog: [...(base.catalog ?? []), { type: 'role', id, name, description, revision: 1 }] }));
  const sheet = join(scratch, 'cat.xlsx');
  expect((await lila('catalog', 'export', source, '--out', sheet)).code).toBe(0);
  const target = hotel();
  expect((await lila('catalog', 'import', target, sheet, '--create-with-ids')).code).toBe(0);
  expect(decodeLila(new Uint8Array(readFileSync(target))).catalog).toContainEqual({ type: 'role', id, name, description, revision: 1 });
  const before = identity(target);
  expect((await lila('catalog', 'import', target, sheet)).out).toContain('Nothing changes. Nothing was written.');
  expect(identity(target)).toEqual(before);
});

describe('lila catalog with the objects that maps show (#1157)', () => {
  const entries = (file: string): Record<string, string> => Object.fromEntries(Object.entries(unzipSync(readFileSync(file))).map(([name, bytes]) => [name, sha(bytes)]));
  const changed = (a: Record<string, string>, b: Record<string, string>): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => a[n] !== b[n]).sort();
  const kinds = (): string => {
    const file = join(scratch, 'kinds.lila');
    writeFileSync(file, mapKindsHotelArchive());
    return file;
  };

  test('delete: refused with both uses; --dry-run and the delete say what each map got', async () => {
    const file = kinds();
    const settled = identity(file);
    const refused = await lila('catalog', 'delete', file, PAYMENT_GATEWAY);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`E-OBJETO-EN-USO: system/${PAYMENT_GATEWAY} is in use (2 uses: system/${PROPERTY_SYSTEM} dependsOnRefs; map ${APPLICATIONS_MAP_ID}/node-pay000000001)`);
    expect(identity(file)).toEqual(settled);

    const dry = await lila('catalog', 'delete', file, PAYMENT_GATEWAY, '--remove-references', '--dry-run', '--locale', 'es');
    expect(dry.out).toContain(`mapa ${APPLICATIONS_MAP_ID}: 1 nodos pasaron a ser marcadores`);
    expect(identity(file)).toEqual(settled);
    expect(JSON.parse((await lila('catalog', 'delete', file, PAYMENT_GATEWAY, '--remove-references', '--dry-run', '--json')).out).maps).toEqual([APPLICATIONS_MAP_ID]);

    const before = entries(file);
    const done = await lila('catalog', 'delete', file, PAYMENT_GATEWAY, '--remove-references');
    expect(done.out).toContain(`map ${APPLICATIONS_MAP_ID}: 1 nodes became placeholders`);
    expect(changed(before, entries(file))).toEqual([`catalog/system/${PAYMENT_GATEWAY}.json`, `catalog/system/${PROPERTY_SYSTEM}.json`, `maps/${APPLICATIONS_MAP_ID}.json`]);
  });

  test('--replace-with says what the nodes show now; usages lists the nodes apart, only when there are any', async () => {
    const file = kinds();
    const listed = await lila('catalog', 'usages', file, PAYMENT_GATEWAY);
    expect(listed.out.split('\n')).toEqual([
      `system/${PAYMENT_GATEWAY}: 1 use:`,
      `  system/${PROPERTY_SYSTEM} dependsOnRefs`,
      'shown on maps (1):',
      `  map ${APPLICATIONS_MAP_ID}/node-pay000000001`,
    ]);
    const all = JSON.parse((await lila('catalog', 'usages', file, '--json')).out);
    expect(Object.keys(all.mapUses).sort()).toEqual(['document/document-h0d0c00000c3', `system/${PAYMENT_GATEWAY}`, `system/${PROPERTY_SYSTEM}`]);
    expect((await lila('catalog', 'usages', file)).out).toContain(`system/${PROPERTY_SYSTEM}: shown on maps (1):`);

    const done = await lila('catalog', 'delete', file, PAYMENT_GATEWAY, '--replace-with', PROPERTY_SYSTEM);
    expect(done.out).toContain(`map ${APPLICATIONS_MAP_ID}: 1 nodes now show system/${PROPERTY_SYSTEM}`);
    const gone = JSON.parse((await lila('catalog', 'usages', file, PAYMENT_GATEWAY, '--json')).out);
    expect(gone).not.toHaveProperty('mapUses');
  });

  test('a map this build excluded keeps nothing in use and keeps its bytes', async () => {
    const newer = 'maps/map-n3w3rf0rm4t1.json';
    const text = JSON.stringify({ formatVersion: 2, id: 'map-n3w3rf0rm4t1', name: 'Newer', revision: 1, nodes: [{ id: 'node-n', kind: 'object', target: { type: 'document', object: 'document-h0d0c00000c3' } }], links: [] });
    const file = join(scratch, 'newer.lila');
    writeFileSync(file, zipSync({ ...unzipSync(mapKindsHotelArchive()), [newer]: strToU8(text) }));
    const done = await lila('catalog', 'delete', file, 'document-h0d0c00000c3', '--remove-references', '--json');
    expect(done.code).toBe(0);
    expect(JSON.parse(done.out).maps).toEqual(['map-d0cs00000001']);
    expect(strFromU8(unzipSync(readFileSync(file))[newer]!)).toBe(text);
  });
});

describe('lila catalog list and show with catalog files that were not loaded (#1437)', () => {
  /** The Hotel tables with a broken file, one of the wrong shape, a person's and a broken scenario. */
  function withBrokenFiles(): string {
    const file = hotel();
    const entries = unzipSync(readFileSync(file));
    entries['catalog/role/role-broken.json'] = strToU8('{"type":"role", ');
    entries['catalog/system/system-shape.json'] = strToU8('{"type":"system","id":"system-shape","revision":1}');
    entries['catalog/person/person-hidden1.json'] = strToU8('{"name": Ana Secret}');
    entries['processes/x/scenarios/bad.scenario.json'] = strToU8('{');
    writeFileSync(file, zipSync(entries));
    return file;
  }

  test('list says how many, of the type asked for, and names none', async () => {
    const all = await lila('catalog', 'list', withBrokenFiles(), '--json');
    expect(all.code).toBe(0);
    expect(JSON.parse(all.out)).toHaveProperty('filesNotLoaded', 3);
    expect(all.err).toContain('3 catalog files were not loaded');
    expect(all.err + all.out).not.toMatch(/hidden1|Ana Secret/);

    const roles = await lila('catalog', 'list', withBrokenFiles(), '--type', 'role', '--locale', 'es');
    expect(roles.err).toContain('No se cargó 1 archivo de catálogo');

    const units = await lila('catalog', 'list', withBrokenFiles(), '--type', 'unit', '--json');
    expect(units.err).toBe('');
    expect(JSON.parse(units.out)).not.toHaveProperty('filesNotLoaded');

    const whole = await lila('catalog', 'list', hotel('whole.lila'), '--json');
    expect(whole.err).toBe('');
    expect(Object.keys(JSON.parse(whole.out))).toEqual(['file', 'formatVersion', 'objects']);
  });

  test('show names the file, in English and Spanish; an unknown id keeps its message', async () => {
    const file = withBrokenFiles();
    const role = await lila('catalog', 'show', file, 'role-broken');
    expect(role.code).toBe(1);
    expect(role.err).toContain('the file of "role-broken" was not loaded: catalog/role/role-broken.json: ');
    const shape = await lila('catalog', 'show', file, 'system-shape', '--locale', 'es');
    expect(shape.err).toContain('no se cargó el archivo de "system-shape": catalog/system/system-shape.json: ');
    const person = await lila('catalog', 'show', file, 'person-hidden1');
    expect(person.err).toContain('catalog/person/person-hidden1.json');
    expect(person.err).not.toContain('Ana Secret');
    for (const argv of [['nothing-x'], ['role-broken', '--type', 'unit']]) {
      const unknown = await lila('catalog', 'show', file, ...argv);
      expect(unknown.err).toContain('has no catalog object');
      expect(unknown.err).not.toContain('catalog/');
    }
  });

  test('an id broken under many types names at most 20 files', async () => {
    const file = hotel();
    const entries = unzipSync(readFileSync(file));
    for (let i = 0; i < 25; i++) entries[`catalog/t${i}/same.json`] = strToU8('{');
    writeFileSync(file, zipSync(entries));
    const shown = await lila('catalog', 'show', file, 'same');
    expect(shown.err.match(/catalog\/t\d+\/same\.json/g)).toHaveLength(20);
    expect(shown.err).toContain('(+5)');
  });
});
