/**
 * `lila insights process|object|summary` (#927) through `main()`, on the Insights Hotel of #924
 * written to disk: `--json` is the engine's object without person names, `--xlsx` the engine's
 * workbook, and no command changes the archive.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  decodeLila,
  encodeLila,
  objectCard,
  objectCardWorkbook,
  processCard,
  processCardWorkbook,
  processesOf,
  repositorySummary,
  repositorySummaryWorkbook,
  summaryWithoutPersons,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { INSIGHTS_CATALOG, insightsHotelLila, PROPERTY_SYSTEM } from './project/fixtures/insights-hotel.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { ARCHIVE_LOST } from './project/fixtures/risk-hotel.js';

let scratch: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-insights-'));
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(`${args.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(`${args.join(' ')}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

async function insights(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(['insights', ...argv]);
  return { code, out: stdout.join(''), err: stderr.join('') };
}

function write(bytes: Uint8Array, name = 'insights-hotel.lila'): string {
  const file = join(scratch, name);
  writeFileSync(file, bytes);
  return file;
}

const hotel = async (catalog: readonly CatalogObject[] = INSIGHTS_CATALOG): Promise<string> => write(await insightsHotelLila(catalog));
const read = (file: string): ProjectDocument => decodeLila(readFileSync(file));
/** As `--json` writes it: members that are `undefined` are gone. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const jsonOf = async (...argv: string[]): Promise<unknown> => JSON.parse((await insights(...argv, '--json')).out);

/** `document` with the model of `slug` replaced. */
function withXml(document: ProjectDocument, slug: string, change: (xml: string) => string): ProjectDocument {
  const processes = processesOf(document).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: change(p.model.xml) } } : p));
  return withProcesses(document, processes, { repository: true });
}

test('--json is the engine object without person names; the archive is not written', async () => {
  const file = await hotel();
  const before = sha(file);
  const document = read(file);
  const id = processesOf(document).find((p) => p.slug === 'check-in')!.id!;
  expect(await jsonOf('process', file, '--process', 'check-in')).toEqual(plain(await processCard(document, id)));

  const card = await objectCard(document, 'role', RECEPTIONIST);
  const { positions, persons } = card.holders!;
  expect(persons.map((p) => p.name).sort()).toEqual(['Ben Carter', 'Dana Kowal']);
  expect(await jsonOf('object', file, '--id', RECEPTIONIST)).toEqual(plain({ ...card, holders: { positions, personCount: 2 } }));
  expect(await jsonOf('object', file, '--id', RECEPTIONIST, '--persons')).toEqual(plain(card));

  const summary = await repositorySummary(document);
  expect(await jsonOf('summary', file)).toEqual(plain(summaryWithoutPersons(summary)));
  expect(await jsonOf('summary', file, '--persons')).toEqual(plain(summary));
  expect(sha(file)).toBe(before);
});

test('text: person names only with --persons, in both languages', async () => {
  const file = await hotel();
  for (const locale of ['en', 'es']) {
    const role = await insights('object', file, '--id', RECEPTIONIST, '--locale', locale);
    expect(role.code).toBe(0);
    expect(role.out).toContain('Receptionist (day)');
    expect(role.out).not.toMatch(/Ben Carter|Dana Kowal|person-h/);
    expect((await insights('object', file, '--id', RECEPTIONIST, '--persons', '--locale', locale)).out).toMatch(/Ben Carter[\s\S]*Dana Kowal/);
    const summary = await insights('summary', file, '--locale', locale);
    expect(summary.out).not.toMatch(/Dana Kowal|person-h/);
    expect((await insights('summary', file, '--persons', '--locale', locale)).out).toContain('Dana Kowal');
  }
  expect((await insights('summary', file)).out).toMatch(/^[^\n]*responsible[^\n]*: 4 \(Examined: \d+\):/im);
  const card = (await insights('process', file, '--process', 'check-in')).out;
  expect(card).toContain('[system-h0gh0st0000x] (not found)');
  expect(card).toContain('Last run: Not simulated');
  expect(card).not.toMatch(/: 0$/m);
});

test('--xlsx is the engine workbook; no overwrite without --force, never over the input', async () => {
  const file = await hotel();
  const before = sha(file);
  const document = read(file);
  const id = processesOf(document).find((p) => p.slug === 'check-in')!.id!;
  const books = [
    [['process', file, '--process', 'check-in'], processCardWorkbook(await processCard(document, id))],
    [['object', file, '--id', RECEPTIONIST], objectCardWorkbook(await objectCard(document, 'role', RECEPTIONIST))],
    [['object', file, '--id', RECEPTIONIST, '--persons', '--locale', 'es'], objectCardWorkbook(await objectCard(document, 'role', RECEPTIONIST), { locale: 'es', includePersons: true })],
    [['summary', file], repositorySummaryWorkbook(await repositorySummary(document))],
  ] as const;
  for (const [at, [argv, book]] of books.entries()) {
    const out = join(scratch, `book-${at}.xlsx`);
    expect((await insights(...argv, '--xlsx', out)).code).toBe(0);
    expect(Buffer.from(book.bytes).equals(readFileSync(out))).toBe(true);
  }
  const out = join(scratch, 'book-0.xlsx');
  const again = await insights('summary', file, '--xlsx', out);
  expect(again.code).toBe(1);
  expect(again.err).toContain('already exists');
  expect((await insights('summary', file, '--xlsx', out, '--force')).code).toBe(0);
  expect((await insights('summary', file, '--xlsx', file, '--force')).code).toBe(1);
  expect((await insights('summary', file, '--xlsx', scratch, '--force')).code).toBe(1);
  // With --json, stdout is the JSON and the workbook is written too.
  const both = join(scratch, 'both.xlsx');
  expect(await jsonOf('summary', file, '--xlsx', both)).toEqual(plain(summaryWithoutPersons(await repositorySummary(document))));
  expect(readFileSync(both).length).toBeGreaterThan(0);
  expect(sha(file)).toBe(before);
});

test('ids that do not exist, object keys as ids, a shared id, a type without card, a folder', async () => {
  const file = await hotel([...INSIGHTS_CATALOG, { type: 'system', id: RECEPTIONIST, name: 'Twin', revision: 1 }]);
  const risk = await insights('object', file, '--id', ARCHIVE_LOST);
  expect(risk.out).toContain('Archived records lost');
  for (const id of ['__proto__', 'toString', 'role-none']) {
    const refused = await insights('object', file, '--id', id);
    expect(refused).toMatchObject({ code: 1, out: '' });
    expect(refused.err).toContain(`"${id}"`);
    expect(refused.err).not.toMatch(/\bat .*:\d+:\d+/);
  }
  const process = await insights('process', file, '--process', 'constructor');
  expect(process.code).toBe(1);
  expect(process.err).toContain('has no process "constructor"');
  expect((await insights('process', file)).code).toBe(1);

  const shared = await insights('object', file, '--id', RECEPTIONIST);
  expect(shared.code).toBe(1);
  expect(shared.err).toMatch(/role.*system|system.*role/);
  expect((await insights('object', file, '--id', RECEPTIONIST, '--type', 'role')).code).toBe(0);
  expect((await insights('object', file, '--id', PROPERTY_SYSTEM)).code).toBe(0);
  expect((await insights('object', file, '--id', 'person-h4d4n4k0w4l7', '--locale', 'es')).err).toContain('no tiene ficha de objeto');
  expect((await insights('summary', scratch)).err).toContain('is not a .lila file');
  expect((await insights('nothing', file)).code).toBe(1);
});

test('a call cycle ends; an unreadable process is shown, never an empty card', async () => {
  const cycle = withXml(read(await hotel()), 'billing', (xml) => xml.replace(/calledElement="[^"]*"/, 'calledElement="Process_CheckIn"'));
  const looped = write(await encodeLila(cycle), 'cycle.lila');
  const card = await insights('process', looped, '--process', 'billing');
  expect(card.code).toBe(0);
  expect(card.out).toContain('Check-in (check-in)');

  const broken = write(await encodeLila(withXml(read(looped), 'billing', () => '<nope')), 'broken.lila');
  const unread = await insights('process', broken, '--process', 'billing');
  expect(unread.code).toBe(0);
  expect(unread.out).toContain('Roles: Not checked: ');
  expect(unread.out).toContain('Calls: Not checked: ');
  const summary = await insights('summary', broken);
  expect(summary.out).toMatch(/Unresolved calls: \d+ \(Examined: \d+; Partial\)/);
  expect(summary.out).toContain('Unused objects: Not checked: a process cannot be read');
  expect(summary.out).toContain('Unreadable processes:\n  Billing (billing): ');
  const role = await insights('object', broken, '--id', RECEPTIONIST);
  expect(role.out).toContain('Unreadable processes:');
});
