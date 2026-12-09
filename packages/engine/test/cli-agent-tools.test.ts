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
import { decodeLila, elementTableCsv, elementTableWorkbook, encodeLila, raciView, repositoryElementTable, type ProjectDocument } from '../src/project/index.js';
import { readCsv } from '../src/scenario-sheets.js';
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
