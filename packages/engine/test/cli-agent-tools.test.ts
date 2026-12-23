/**
 * `lila process elements` (#823) through `main()`: the element table of #821 for one process or the
 * whole `.lila`, byte for byte `elementTableCsv`/`elementTableWorkbook`; a process the engine cannot
 * read (the ids variant, #762) is named on stderr with `raciView`'s message and the command exits 1,
 * the other processes' rows still on stdout.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { decodeLila, processesOf, elementTableCsv, elementTableWorkbook, encodeLila, raciView, repositoryElementTable, lintCatalog, withProcesses, type ProjectDocument } from '../src/project/index.js';
import { readCsv } from '../src/scenario-sheets.js';
import { insightsHotelLila } from './project/fixtures/insights-hotel.js';
import { GUEST, NIGHT_CLEANING, PERSON_SUPPLIER, sipocHotelLila } from './project/fixtures/sipoc-hotel.js';
import { BOOKING, productsHotelLila } from './project/fixtures/products-hotel.js';
import { hotelTables, hotelTablesIds } from './project/fixtures/hotel-tables.js';

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

let scratch: string;
let stdout: string;
let lines: string[];
let errors: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-elements-'));
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

async function lila(...argv: string[]): Promise<{ code: number; csv: string; out: string; err: string }> {
  stdout = '';
  lines = [];
  errors = [];
  const code = await main(argv);
  return { code, csv: stdout, out: lines.join('\n'), err: errors.join('\n') };
}

function write(name: string, document: ProjectDocument): { file: string; document: ProjectDocument } {
  const file = join(scratch, name);
  writeFileSync(file, encodeLila(document));
  return { file, document: decodeLila(new Uint8Array(readFileSync(file))) };
}

test('one process: the six rows of check-in, elementTableCsv byte for byte', async () => {
  const { file, document } = write('hotel-tables.lila', hotelTables());
  const result = await lila('process', 'elements', file, '--process', 'check-in');
  expect(result.code, result.err).toBe(0);
  expect(result.csv).toBe(elementTableCsv(await repositoryElementTable(document, { processes: ['check-in'] })).text);
  const [header, ...rows] = readCsv(result.csv, 'elements').rows as string[][];
  expect(rows.map((row) => row[1])).toEqual(['Start_1', 'Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill', 'End_1']);
  const payment = rows.find((row) => row[1] === 'Task_Payment')!;
  expect(payment[header!.indexOf('systemRef.name')]).toBe('Key card encoder; Property management system');
  expect(result.err).toBe('');
});

test('the whole repository, as CSV on stdout and to --out .csv/.xlsx', async () => {
  const { file, document } = write('hotel-tables.lila', hotelTables());
  const table = await repositoryElementTable(document);
  expect((await lila('process', 'elements', file)).csv).toBe(elementTableCsv(table).text);
  const csv = await lila('process', 'elements', '-p', file, '--out', join(scratch, 'el.csv'));
  expect(csv.out).toBe(`Elements: ${scratch}/el.csv`);
  expect(readFileSync(join(scratch, 'el.csv'), 'utf8')).toBe(elementTableCsv(table).text);
  const xlsx = await lila('process', 'elements', file, '--out', join(scratch, 'el.xlsx'));
  expect(xlsx.code).toBe(0);
  expect(sha(readFileSync(join(scratch, 'el.xlsx')))).toBe(sha(elementTableWorkbook({ ...table }).bytes));
  // An existing file is not replaced without --force; the project never.
  expect((await lila('process', 'elements', file, '--out', join(scratch, 'el.xlsx'))).err).toContain('already exists');
  expect((await lila('process', 'elements', file, '--out', file, '--force')).err).toContain('give an .xlsx or a .csv file.');
  const json = JSON.parse((await lila('process', 'elements', file, '--process', 'billing', '--json')).out) as { rows: { process: string }[]; unreadable: unknown[] };
  expect(new Set(json.rows.map((row) => row.process))).toEqual(new Set(['billing']));
  expect(json.unreadable).toEqual([]);
});

test('the ids variant: the other processes on stdout, Archive on stderr with raciView\'s message, exit 1', async () => {
  const { file, document } = write('hotel-tables-ids.lila', hotelTablesIds());
  const result = await lila('process', 'elements', file);
  expect(result.code).toBe(1);
  const processes = new Set((readCsv(result.csv, 'elements').rows as string[][]).slice(1).map((row) => row[0]));
  expect(processes).toEqual(new Set(['check-in', 'billing', 'check-out']));
  const view = await raciView(document);
  const archive = view.unreadable.find((p) => p.slug === 'archive')!;
  expect(result.err).toBe(`archive: not read: ${archive.message}`);
  expect(result.err).not.toMatch(/\n\s+at /);
  const es = await lila('process', 'elements', file, '--lang', 'es');
  const archiveEs = (await raciView(document, { locale: 'es' })).unreadable.find((p) => p.slug === 'archive')!;
  expect(es.err).toBe(`archive: no se leyó: ${archiveEs.message}`);
  expect(es.csv).toBe(result.csv);
});

test('refusals: an unknown process, a folder, no project', async () => {
  const { file } = write('hotel-tables.lila', hotelTables());
  const unknown = await lila('process', 'elements', file, '--process', 'nope');
  expect(unknown.code).toBe(1);
  expect(unknown.err).toContain('has no process "nope"; its processes are: check-in, billing, check-out, archive.');
  expect((await lila('process', 'elements', scratch)).err).toContain('is not a .lila file.');
  expect((await lila('process', 'elements')).err).toContain('expected <project.lila>.');
});

/* process annotate --supplier/--customer (#1011) */

const FINANCE_UNIT = 'unit-h4fn2c3e7a9z';

function writeBytes(name: string, bytes: Uint8Array): string {
  const file = join(scratch, name);
  writeFileSync(file, bytes);
  return file;
}
const modelOf = (file: string, slug: string): string => processesOf(decodeLila(new Uint8Array(readFileSync(file)))).find((p) => p.slug === slug)!.model.xml;
const hash = (file: string): string => sha(readFileSync(file));
const annotate = (file: string, element: string, slug: string, ...argv: string[]) =>
  lila('process', 'annotate', file, element, '--process', slug, ...argv);

test('customers are written once, a dry run writes nothing and --clear-customers gives the model back', async () => {
  const file = writeBytes('insights.lila', await insightsHotelLila());
  const [before, original] = [hash(file), modelOf(file, 'billing')];
  const customers = ['--customer', `unit=${FINANCE_UNIT}`, '--customer', `role=${GUEST}`];
  expect((await annotate(file, 'Process_Billing', 'billing', ...customers, '--dry-run')).code).toBe(0);
  expect(hash(file)).toBe(before);
  const first = await annotate(file, 'Process_Billing', 'billing', ...customers);
  expect(first.code, first.err).toBe(0);
  expect(first.out).toContain(`Customers: unit=${FINANCE_UNIT}, role=${GUEST}`);
  expect(modelOf(file, 'billing')).toContain(`<lilasipoc:customer type="unit" ref="${FINANCE_UNIT}" />`);
  expect(modelOf(file, 'billing')).toContain(`<lilasipoc:customer type="role" ref="${GUEST}" />`);
  const written = hash(file);
  expect((await annotate(file, 'Process_Billing', 'billing', ...customers)).code).toBe(0);
  expect(hash(file)).toBe(written);
  const cleared = await annotate(file, 'Process_Billing', 'billing', '--clear-customers');
  expect(cleared.code).toBe(0);
  expect(cleared.out).toContain('Customers: ·');
  expect(modelOf(file, 'billing')).toBe(original);
});

test('an unknown type is carried where it is and refused elsewhere; the file stays', async () => {
  const file = writeBytes('sipoc.lila', await sipocHotelLila());
  const kept = `<lilasipoc:supplier type="person" ref="${PERSON_SUPPLIER}" />`;
  expect(modelOf(file, 'check-in')).toContain(kept);
  const carried = await annotate(file, 'Process_CheckIn', 'check-in', '--supplier', `person=${PERSON_SUPPLIER}`, '--supplier', `unit=${NIGHT_CLEANING}`, '--supplier', 'unit=a=b', '--json');
  expect(carried.code, carried.err).toBe(0);
  expect(modelOf(file, 'check-in')).toContain(kept);
  expect(modelOf(file, 'check-in')).toContain('type="unit" ref="constructor"');
  expect(modelOf(file, 'check-in')).toContain('ref="a=b"');
  const before = hash(file);
  const refusals: [string, string[], RegExp][] = [
    ['Process_Billing', ['--supplier', `person=${PERSON_SUPPLIER}`], /a supplier or customer is a role or a unit, not "person"\./],
    ['Process_Billing', ['--supplier', `person=${PERSON_SUPPLIER}`, '--lang', 'es'], /un proveedor o cliente es un rol o una unidad, no "person"\./],
    ['Process_Billing', ['--supplier', 'unit='], /supplier/],
    ['Task_Invoice', ['--supplier', `unit=${FINANCE_UNIT}`], /suppliers and customers go on a process, or on a pool that has one\./],
    ['Process_Billing', ['--supplier', 'unit'], /--supplier/],
    ['Process_Billing', ['--supplier', `unit=${FINANCE_UNIT}`, '--clear-suppliers'], /--supplier and --clear-suppliers cannot be used together\./],
    ['Process_Billing', ['--customer', `unit=${FINANCE_UNIT}`, '--clear-customers'], /--customer and --clear-customers cannot be used together\./],
  ];
  for (const [element, argv, message] of refusals) {
    const result = await annotate(file, element, 'billing', ...argv);
    expect(result.code, argv.join(' ')).toBe(1);
    expect(result.err).toMatch(message);
    expect(hash(file)).toBe(before);
  }
});

test('entries written by hand on the pool are removed by a write of the process, and counted', async () => {
  const document = decodeLila(new Uint8Array(await sipocHotelLila()));
  const processes = processesOf(document).map((p) => p.slug !== 'billing' ? p : {
    ...p,
    model: {
      ...p.model,
      xml: p.model.xml.replace('<bpmn:process ', '<bpmn:collaboration id="Collab"><bpmn:participant id="Pool" processRef="Process_Billing"><bpmn:extensionElements><lilasipoc:supplier type="role" ref="role-hand" /></bpmn:extensionElements></bpmn:participant></bpmn:collaboration><bpmn:process '),
    },
  });
  const file = writeBytes('pool.lila', await encodeLila(withProcesses(document, processes, { repository: true })));
  const argv = ['--supplier', `unit=${FINANCE_UNIT}`, '--supplier', 'role=role-hand'];
  const dry = JSON.parse((await annotate(file, 'Process_Billing', 'billing', ...argv, '--dry-run', '--json')).out) as { removedFromPools: number; before: { suppliers: unknown[] } };
  expect(dry.removedFromPools).toBe(1);
  expect(dry.before.suppliers).toEqual([{ type: 'role', ref: 'role-hand' }]);
  expect((await annotate(file, 'Process_Billing', 'billing', ...argv, '--dry-run')).out).toContain('1 supplier or customer entry written on a pool of the process would be removed');
  // The pool as the element: the same list, on the process.
  const done = await annotate(file, 'Pool', 'billing', ...argv);
  expect(done.out).toContain('was removed from it');
  expect(done.out).toContain(`Suppliers: unit=${FINANCE_UNIT}, role=role-hand`);
  const again = JSON.parse((await annotate(file, 'Pool', 'billing', ...argv, '--json')).out) as { changed: boolean; removedFromPools: number };
  expect(again).toMatchObject({ changed: false, removedFromPools: 0 });
});

/* process annotate --uses/--makes (#1248) */

test('--uses and --makes write the XML of RM-08 § 5.1; a dry run writes nothing; each clear has its line', async () => {
  const file = writeBytes('products.lila', productsHotelLila());
  const [before, original] = [hash(file), modelOf(file, 'check-in')];
  const booking = `data-entity=${BOOKING}`;
  const argv = ['--uses', booking, '--makes', booking];
  const dry = await annotate(file, 'Task_Verify', 'check-in', ...argv, '--dry-run');
  expect(dry.code, dry.err).toBe(0);
  expect(dry.out).toContain(`Uses: ${booking}\n  Makes: ${booking}`);
  expect(hash(file)).toBe(before);

  const done = await annotate(file, 'Task_Verify', 'check-in', ...argv, '--lang', 'es');
  expect(done.out).toContain(`Usa: ${booking}\n  Produce: ${booking}`);
  expect(modelOf(file, 'check-in')).toMatch(new RegExp(`<lilaobjects:uses type="data-entity" ref="${BOOKING}" />\\s*<lilaobjects:makes type="data-entity" ref="${BOOKING}" />`));

  // Only the list written has its line; `--clear-makes` removes only `makes`.
  const cleared = await annotate(file, 'Task_Verify', 'check-in', '--clear-makes');
  expect(cleared.out).toContain('Makes: ·');
  expect(cleared.out).not.toContain('Uses');
  expect(modelOf(file, 'check-in')).toContain('<lilaobjects:uses ');
  expect(modelOf(file, 'check-in')).not.toContain('<lilaobjects:makes ');
  const last = JSON.parse((await annotate(file, 'Task_Verify', 'check-in', '--clear-uses', '--json')).out) as { before: object; after: object };
  expect(last.before).toMatchObject({ uses: [{ type: 'data-entity', ref: BOOKING }] });
  expect(last.after).not.toHaveProperty('uses');
  expect(modelOf(file, 'check-in')).not.toContain('<lilaobjects:');
  expect(original).not.toContain('<lilaobjects:');

  const written = hash(file);
  const refusals: [string[], RegExp][] = [
    [['--uses', 'document=x'], /an element makes or uses a product or a data-entity, not "document"\./],
    [['--uses', 'document=x', '--lang', 'es'], /un elemento produce o usa un product o una data-entity, no "document"\./],
    [['--uses', 'product='], /a uses reference cannot be empty\./],
    [['--makes', 'product'], /--makes/],
    [['--uses', booking, '--clear-uses'], /--uses and --clear-uses cannot be used together\./],
    [['--makes', booking, '--clear-makes'], /--makes and --clear-makes cannot be used together\./],
  ];
  for (const [bad, message] of refusals) {
    const result = await annotate(file, 'Task_Verify', 'check-in', ...bad);
    expect(result.code, bad.join(' ')).toBe(1);
    expect(result.err).toMatch(message);
    expect(hash(file)).toBe(written);
  }

  // An id of no object is written, and lint reports it, as for `--ref`.
  expect((await annotate(file, 'Task_Verify', 'check-in', '--uses', 'product=nope')).code).toBe(0);
  const unresolved = await lintCatalog(decodeLila(new Uint8Array(readFileSync(file))));
  expect(unresolved).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'nope', relation: 'uses:product' })]));
});
