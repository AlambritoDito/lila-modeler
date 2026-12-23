/**
 * `lila insights process|object|summary` (#927), `sipoc` (#1011) and `impact` (#1012) through `main()`, on the Insights Hotel of #924
 * written to disk: `--json` is the engine's object without person names, `--xlsx` the engine's
 * workbook, and no command changes the archive.
 */
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  decodeLila,
  encodeLila,
  impactReport,
  impactReportCsv,
  impactReportWorkbook,
  objectCard,
  objectCardWorkbook,
  processCard,
  processCardWorkbook,
  processesOf,
  processSipoc,
  processSipocCsv,
  processSipocWithoutPersons,
  processSipocWorkbook,
  repositorySummary,
  repositorySummaryWorkbook,
  summaryWithoutPersons,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { BEN_CARTER, INSIGHTS_CATALOG, insightsHotelLila, PROPERTY_SYSTEM } from './project/fixtures/insights-hotel.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { GUEST, HOTEL_STAY, product, productsHotelLila, ROOM_NIGHT } from './project/fixtures/products-hotel.js';
import { mapKindsHotelArchive, PAYMENT_GATEWAY, PROPERTY_SYSTEM as PMS } from './project/fixtures/map-kinds-hotel.js';
import { leakyHotelRepository } from './project/fixtures/insights-leaky.js';
import { PERSON_SUPPLIER, sipocHotelLila, sipocHotelRepository, SIPOC_CATALOG } from './project/fixtures/sipoc-hotel.js';
import { BOOKING, GUEST, productsHotel, RELATED_BOOKING, withMakesAndUses } from './project/fixtures/products-hotel.js';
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

/* insights sipoc (#1011) */

const sipocHotel = async (): Promise<string> => write(await sipocHotelLila(), 'sipoc-hotel.lila');
const idOf = (document: ProjectDocument, slug: string): string => processesOf(document).find((p) => p.slug === slug)!.id!;
const sheets = (bytes: Uint8Array): string => Object.values(unzipSync(bytes)).map((entry) => strFromU8(entry)).join('\n');

test('sipoc: --json is the engine object without persons; --process takes an id too', async () => {
  const file = await sipocHotel();
  const before = sha(file);
  const document = read(file);
  const id = idOf(document, 'check-in');
  const engine = plain(processSipocWithoutPersons(await processSipoc(document, id)));
  expect(await jsonOf('sipoc', file, '--process', 'check-in')).toEqual(engine);
  expect(await jsonOf('sipoc', file, '--process', id)).toEqual(engine);
  expect(await jsonOf('sipoc', file, '--process', 'check-in', '--persons')).toEqual(plain(await processSipoc(document, id)));
  expect(sha(file)).toBe(before);
  const several = await insights('sipoc', file);
  expect(several).toMatchObject({ code: 1, out: '' });
  expect(several.err).toBe((await insights('process', file)).err.replace('insights process', 'insights sipoc'));
});

test('sipoc: the text is a block per table with the five columns, external in words, in EN and ES', async () => {
  const file = await sipocHotel();
  const en = (await insights('sipoc', file, '--process', 'check-in')).out;
  for (const heading of ['Table: ', 'Suppliers:', 'Inputs:', 'Process:', 'Outputs:', 'Customers:']) expect(en).toContain(heading);
  expect(en).toContain('external (from Travel agency)');
  expect(en).toContain('external (from Guests)');
  expect(en).toContain('  a person (name left out)');
  expect(en).not.toContain(PERSON_SUPPLIER);
  expect(en).toMatch(/calls Billing \(billing\)/);
  expect(en).toContain('References outside any process, not listed: ');
  const es = (await insights('sipoc', file, '--process', 'check-in', '--locale', 'es')).out;
  expect(es).toContain('Proveedores:');
  expect(es).toContain('externo (por Travel agency)');
  expect((await insights('sipoc', file, '--process', 'check-in', '--persons')).out).toContain(`person [${PERSON_SUPPLIER}] (not found)`);
});

test('sipoc: --xlsx and --csv are the engine exports, never over a file without --force', async () => {
  const file = await sipocHotel();
  const document = read(file);
  const sipoc = await processSipoc(document, idOf(document, 'check-in'));
  const [xlsx, csv] = [join(scratch, 's.xlsx'), join(scratch, 's.csv')];
  const both = await insights('sipoc', file, '--process', 'check-in', '--xlsx', xlsx, '--csv', csv);
  expect(both.code, both.err).toBe(0);
  expect(readFileSync(xlsx)).toEqual(Buffer.from(processSipocWorkbook(sipoc).bytes));
  expect(readFileSync(csv, 'utf8')).toBe(processSipocCsv(sipoc).text);
  expect(both.out).toContain('References outside any process, not listed: ');
  expect(both.out).toContain('Data objects and data stores not listed (');
  rmSync(xlsx);
  const refused = await insights('sipoc', file, '--process', 'check-in', '--xlsx', xlsx, '--csv', csv);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('already exists');
  expect(() => readFileSync(xlsx)).toThrow();
  expect((await insights('sipoc', file, '--process', 'check-in', '--csv', csv, '--force')).code).toBe(0);
});

test('sipoc: an unreadable process gives the reason, exit 0 like insights process; v2 says ids were not looked up', async () => {
  const broken = withXml(await sipocHotelRepository(), 'archive', () => '<not-bpmn');
  const file = write(await encodeLila(broken), 'broken.lila');
  const card = await insights('process', file, '--process', 'archive');
  const result = await insights('sipoc', file, '--process', 'archive', '--csv', join(scratch, 'u.csv'));
  expect(result.code).toBe(card.code);
  expect(result.out).toContain('Not checked: ');
  expect(readFileSync(join(scratch, 'u.csv'), 'utf8')).toContain('unreadable');
  const { catalog: _catalog, maps: _maps, formatVersion: _version, ...v2 } = await sipocHotelRepository();
  const old = write(await encodeLila(v2), 'v2.lila');
  expect((await insights('sipoc', old, '--process', 'check-in')).out).toContain('Ids were not looked up: the project has no catalog.');
});

test.each([BEN_CARTER, 'person-ben-carter'])('sipoc: no person name or id of %s unless --persons', async (person) => {
  const leaky = await leakyHotelRepository(person);
  for (const [name, document] of [['leaky.lila', leaky], ['sipoc.lila', await sipocHotelRepository()]] as const) {
    const file = write(await encodeLila(document), name);
    for (const { slug } of processesOf(read(file))) {
      for (const locale of ['en', 'es']) {
        const args = ['sipoc', file, '--process', slug, '--locale', locale, '--force'];
        const [xlsx, csv] = [join(scratch, 'p.xlsx'), join(scratch, 'p.csv')];
        const texts = [(await insights(...args)).out, (await insights(...args, '--json')).out];
        await insights(...args, '--xlsx', xlsx, '--csv', csv);
        texts.push(sheets(readFileSync(xlsx)), readFileSync(csv, 'utf8'));
        for (const text of texts) expect(text, `${name} ${slug}`).not.toMatch(new RegExp(`${person}|person-ben|person-h|Ben Carter|Dana Kowal`));
      }
    }
  }
  const file = write(await encodeLila(await sipocHotelRepository({ catalog: SIPOC_CATALOG })), 'on.lila');
  expect((await insights('sipoc', file, '--process', 'check-in', '--persons', '--json')).out).toContain(PERSON_SUPPLIER);
});

test('sipoc: one file for --xlsx and --csv, or the project as an output, writes nothing, --force too', async () => {
  const file = await sipocHotel();
  const before = sha(file);
  const run = (...argv: string[]) => insights('sipoc', file, '--process', 'check-in', ...argv);
  const out = join(scratch, 'one');
  for (const other of [out, `${scratch}/./one`, relative(process.cwd(), out)]) {
    for (const force of [[], ['--force']]) {
      const result = await run('--xlsx', out, '--csv', other, ...force);
      expect(result.code, other).toBe(1);
      expect(result.err).toContain('two of the outputs name the same file');
      expect(existsSync(out)).toBe(false);
    }
  }
  expect((await run('--xlsx', out, '--csv', out, '--locale', 'es')).err).toContain('dos de las salidas nombran el mismo archivo');

  writeFileSync(out, 'kept');
  const [soft, hard] = [join(scratch, 'soft'), join(scratch, 'hard')];
  symlinkSync(out, soft);
  linkSync(out, hard);
  for (const other of [soft, hard]) {
    const result = await run('--xlsx', out, '--csv', other, '--force');
    expect(result.err, other).toContain('two of the outputs name the same file');
    expect(readFileSync(out, 'utf8')).toBe('kept');
  }

  // The project is never an output, and the other file is not written first.
  const good = join(scratch, 'good.xlsx');
  const own = await run('--xlsx', good, '--csv', file, '--force');
  expect(own.code).toBe(1);
  expect(existsSync(good)).toBe(false);
  expect(sha(file)).toBe(before);
});

test('sipoc: a second file that cannot be written is said in our words, and no file is left', async () => {
  const file = await sipocHotel();
  writeFileSync(join(scratch, 'plain'), 'x');
  const xlsx = join(scratch, 'first.xlsx');
  for (const [csv, message] of [[join(scratch, 'plain', 'x.csv'), 'it is a file, not a directory'], [join(scratch, `${'a'.repeat(300)}.csv`), 'the name is too long']] as const) {
    const result = await insights('sipoc', file, '--process', 'check-in', '--xlsx', xlsx, '--csv', csv);
    expect(result).toMatchObject({ code: 1, out: '' });
    expect(result.err).toContain(message);
    expect(result.err).not.toMatch(/EEXIST|ENOTDIR|mkdir|\.tmp-/);
    expect(existsSync(xlsx)).toBe(false);
  }
  expect(readdirSync(scratch).filter((name) => name.includes('.tmp-'))).toEqual([]);
});

/* insights impact (#1012) */

const UNIT_FRONT = 'unit-h2fr0n7t9f3c';

test('impact: --json is the engine object; a process by slug or id; the text keeps direct and indirect apart', async () => {
  const file = await sipocHotel();
  const before = sha(file);
  const report = await impactReport(read(file), { type: 'unit', id: UNIT_FRONT });
  expect([report.objects.length, report.elements.length, report.processes.length, report.maps.length]).toEqual([8, 4, 2, 2]);
  expect(await jsonOf('impact', file, '--id', UNIT_FRONT)).toEqual(plain(report));
  const text = (await insights('impact', file, '--id', UNIT_FRONT)).out;
  expect(text).toContain('Objects (8):\n  Direct (2):');
  expect(text).toMatch(/Elements \(4\):\n {2}Indirect \(4\):/);
  expect(text).toContain('Calls that resolve to no process: 1. Ambiguous calls that could also resolve to a process of this report: 0.');
  const byId = await jsonOf('impact', file, '--id', 'process-h4arch1v8f9g');
  expect(await jsonOf('impact', file, '--type', 'process', '--id', 'archive')).toEqual(byId);
  expect(byId).toMatchObject({ subject: { type: 'process', id: 'process-h4arch1v8f9g' } });
  expect(sha(file)).toBe(before);
});

test('impact: a shared id, nothing found, person, position and unknown ids, --persons', async () => {
  const file = await sipocHotel();
  const shared = await insights('impact', file, '--id', 'constructor');
  expect(shared).toMatchObject({ code: 1, out: '' });
  expect(shared.err).toContain('(risk, unit)');
  const nothing = ['impact', file, '--id', 'constructor', '--type', 'unit'];
  expect((await insights(...nothing)).out).toContain('\nNothing found in 4 processes.\n');
  expect((await insights(...nothing, '--locale', 'es')).out).toContain('\nNo se encontró nada en 4 procesos.\n');
  expect((await insights('impact', file, '--id', 'position-h0rcpd4y5a2b')).err).toContain('matches no position object in the catalog.');
  expect((await insights('impact', file, '--id', 'role-none')).err).toContain('the id reference "role-none" matches no object in the catalog.');
  expect((await insights('impact', file, '--id', 'none', '--type', 'process')).err).toContain('matches no process of the repository.');
  expect((await insights('impact', file, '--id', UNIT_FRONT, '--persons')).code).toBe(1);
  expect((await insights('impact', file)).err).toContain('--id <id>');
});

test('impact: a system dependency; an object row says its object in the text and in --json (#1162)', async () => {
  const file = write(mapKindsHotelArchive(), 'map-kinds.lila');
  const before = sha(file);
  const report = await impactReport(read(file), { type: 'system', id: PAYMENT_GATEWAY });
  expect(report.maps.map((m) => m.node)).toEqual(['node-ch3ck1n00001', 'node-pms000000001', 'node-pay000000001']);
  expect(await jsonOf('impact', file, '--id', PAYMENT_GATEWAY)).toEqual(plain(report));
  const text = (await insights('impact', file, '--id', PAYMENT_GATEWAY)).out;
  expect(text).toContain(`Property system (${PMS}) ← system/${PAYMENT_GATEWAY} dependsOnRefs`);
  expect(text).toContain(`→ system/${PAYMENT_GATEWAY}\n`);
  expect(text).toContain('→ check-in');
  expect(sha(file)).toBe(before);
});

test('impact: a product and a data entity; a loop of components in both languages (#1252)', async () => {
  const file = join(scratch, 'products.lila');
  writeFileSync(file, productsHotelLila(product(ROOM_NIGHT, 'Room night', [HOTEL_STAY])));
  const report = await impactReport(read(file), { type: 'product', id: ROOM_NIGHT });
  expect(await jsonOf('impact', file, '--id', ROOM_NIGHT)).toEqual(plain(report));
  const text = (await insights('impact', file, '--id', ROOM_NIGHT)).out;
  expect(text).toContain(`product Hotel stay (${HOTEL_STAY}) ← product/${ROOM_NIGHT} componentRefs`);
  expect(text).toContain(`product: ${HOTEL_STAY} → ${ROOM_NIGHT}`);
  expect((await insights('impact', file, '--id', ROOM_NIGHT, '--locale', 'es')).out).toContain(`producto: ${HOTEL_STAY} → ${ROOM_NIGHT}`);
  expect((await insights('impact', file, '--id', GUEST)).code).toBe(0);
});

test('impact: an unreadable process makes it partial, said before the lists and named in the CSV', async () => {
  const file = write(await encodeLila(withXml(await sipocHotelRepository(), 'archive', () => '<not-bpmn')), 'partial.lila');
  const [xlsx, csv] = [join(scratch, 'i.xlsx'), join(scratch, 'i.csv')];
  const text = (await insights('impact', file, '--id', UNIT_FRONT)).out;
  expect(text.indexOf('Partial report: 1 process cannot be read')).toBeGreaterThan(0);
  expect(text.indexOf('Partial report')).toBeLessThan(text.indexOf('Objects ('));
  expect(text).toContain('Archive (archive)');
  const exported = await insights('impact', file, '--id', UNIT_FRONT, '--xlsx', xlsx, '--csv', csv);
  expect(exported.out).toContain('Partial report');
  const report = await impactReport(read(file), { type: 'unit', id: UNIT_FRONT });
  expect(readFileSync(csv, 'utf8')).toBe(impactReportCsv(report).text);
  expect(readFileSync(csv, 'utf8')).toContain('unreadable,,,process,');
  expect(readFileSync(xlsx)).toEqual(Buffer.from(impactReportWorkbook(report).bytes));
  const refused = await insights('impact', file, '--id', UNIT_FRONT, '--csv', csv);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('already exists');
  expect((await insights('impact', file, '--id', UNIT_FRONT, '--csv', csv, '--force')).code).toBe(0);
});

test.each([BEN_CARTER, 'person-ben-carter'])('impact: no person name or id of %s in any output', async (person) => {
  const leaky = await leakyHotelRepository(person);
  // A RACI letter is free text of the file: a person typed there must not come out either.
  const typed = withXml(await sipocHotelRepository(), 'check-in', (xml) => xml.replace('type="R"', `type="${person}"`));
  const forbidden = new RegExp(`${person}|person-ben|person-h|Ben Carter|Dana Kowal`);
  for (const [name, document] of [['leaky.lila', leaky], ['typed.lila', typed]] as const) {
    const file = write(await encodeLila(document), name);
    const subjects = [
      ...(document.catalog ?? []).map((o) => ['--type', o.type, '--id', o.id]),
      ...processesOf(read(file)).map((p) => ['--type', 'process', '--id', p.slug]),
    ];
    for (const subject of subjects) {
      for (const locale of ['en', 'es']) {
        const args = ['impact', file, ...subject, '--locale', locale, '--force'];
        const [xlsx, csv] = [join(scratch, 'p.xlsx'), join(scratch, 'p.csv')];
        const shown = await insights(...args);
        const texts = [shown.out, shown.err, (await insights(...args, '--json')).out];
        if (shown.code === 0) {
          await insights(...args, '--xlsx', xlsx, '--csv', csv);
          texts.push(sheets(readFileSync(xlsx)), readFileSync(csv, 'utf8'));
        }
        for (const text of texts) expect(text, `${name} ${subject.join(' ')}`).not.toMatch(forbidden);
      }
    }
  }
}, 120_000);

test('impact: a RACI type with a person glued into it is hidden whole, in every output', async () => {
  const id = 'person-h2b3nc4rt3r5';
  const types = [`R_${id}`, `R-${id}`, `R${id}`, `a-${id}`, `${id.toUpperCase()}_x`, 'x_person-ben-carter', 'R_Ben Carter', 'R-Ben Carter', 'r_ben carter', 'RBen Carter2'];
  const lines = types.map((type) => `<lila:responsibility type="${type}" roleRef="${RECEPTIONIST}" />`).join('');
  const repository = withXml(await sipocHotelRepository(), 'check-in', (xml) => xml.replace(/<lila:responsibility type="R"/, `${lines}$&`));
  const typed = withXml(repository, 'archive', (xml) => xml.replace('<bpmn:task id="', '<bpmn:task id="Ben Carter" x="'));
  expect(typed.catalog!.some((o) => o.type === 'person' && o.id === id)).toBe(true);
  const file = write(await encodeLila(typed), 'glued.lila');
  const [xlsx, csv] = [join(scratch, 'g.xlsx'), join(scratch, 'g.csv')];
  for (const locale of ['en', 'es']) {
    const args = ['impact', file, '--id', RECEPTIONIST, '--locale', locale];
    const texts = [(await insights(...args)).out, (await insights(...args, '--json')).out];
    await insights(...args, '--xlsx', xlsx, '--csv', csv, '--force');
    texts.push(sheets(readFileSync(xlsx)), readFileSync(csv, 'utf8'));
    for (const text of texts) {
      expect(text).toContain(`responsibility:${locale === 'en' ? 'a person (name left out)' : 'una persona (nombre omitido)'}`);
      expect(text).not.toMatch(/person-h|person-ben|ben carter/i);
    }
  }
});

test('products and data as text, in both languages (#1250, RM-08 § 10)', async () => {
  const file = write(await encodeLila(withMakesAndUses(productsHotel(RELATED_BOOKING))), 'products.lila');
  const process = (await insights('process', file, '--process', 'check-in')).out;
  expect(process).toMatch(new RegExp(`\nControls:\n(  .*\n)+Uses:\n  data-entity Booking \\(${BOOKING}\\): Verify booking \\(Task_Verify\\)\nMakes:\n  data-entity Booking .*\n  product Hotel stay .*: the process\nCalls:\n`));
  expect((await insights('process', file, '--process', 'check-in', '--locale', 'es')).out).toMatch(/\nUsa:\n {2}data-entity Booking [\s\S]*\nProduce:\n[\s\S]*el proceso\nLlamadas:/);
  expect((await insights('process', file, '--process', 'billing')).out).not.toMatch(/^(Uses|Makes):/m);
  expect((await insights('object', file, '--id', BOOKING)).out).toContain(`  relatesTo: data-entity Guest (${GUEST}) · made by\n`);
  expect((await insights('object', file, '--id', GUEST)).out).toContain(`  data-entity Booking (${BOOKING}): relatesTo · made by\n`);
});
