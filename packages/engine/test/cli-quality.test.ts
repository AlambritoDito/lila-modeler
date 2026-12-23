/**
 * `lila quality list|show|export` (#1297, #1298, `docs/QUALITY_RECORDS.md` §§ 7.4, 7.5, 9.2, 11) through `main()`,
 * on the Hotel of `quality-hotel.ts` written to disk. What the list and the record hold is tested in
 * `project/quality-list.test.ts`; here, what the command adds.
 */
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { unzipSync } from 'fflate';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { readLossless } from '../src/bpmn/preserve.js';
import { agentToolMessages } from '../src/messages/index.js';
import { lilaQualityExport, lilaQualityList, lilaQualityShow } from '../src/project-fs/index.js';
import { openLilaProject } from '../src/project-fs/input.js';
import { qualityList, qualityShow, recordModels, versionModelReader } from '../src/project/index.js';
import { readVersion } from '../src/project/versions.js';
import { readWorkbook } from '../src/xlsx-read.js';
import {
  ACTION_DONE, ACTION_OVERDUE, ACTION_VERIFIED, AUDIT_DONE, AUDIT_PLANNED, BILLING, CHECK_IN, entryOf, fileText, FINDING, FINDING_KEYS,
  PHOTO, QUALITY_FILES, QUALITY_RECORDS, SAVED_VERSION, SWITCH_ENTRY,
} from './project/fixtures/quality-hotel.js';
import { qualityHotelLila } from './project/fixtures/quality-hotel-lila.js';
import { RECONCILIATION } from './project/fixtures/risk-hotel.js';
import { SHIFT_SUPERVISOR } from './project/fixtures/hotel.js';
import { versionsQualityLila } from './project/fixtures/quality-versions.js';
import { BILLING_2026, frozenEntry, RELEASED, versionsHotel } from './project/fixtures/versions-hotel.js';

// The model reader as it is, counted.
vi.mock('../src/bpmn/preserve.js', async (original) => {
  const real = await original<typeof import('../src/bpmn/preserve.js')>();
  return { ...real, readLossless: vi.fn(real.readLossless) };
});

// Reading a saved version as it is, counted.
vi.mock('../src/project/versions.js', async (original) => {
  const real = await original<typeof import('../src/project/versions.js')>();
  return { ...real, readVersion: vi.fn(real.readVersion) };
});

const TODAY = '2027-01-05';
const [F, A, P2W8, DONE, OVERDUE] = [FINDING, AUDIT_DONE, ACTION_VERIFIED, ACTION_DONE, ACTION_OVERDUE];
const ORDER = [FINDING_KEYS, OVERDUE, F, AUDIT_PLANNED, P2W8, DONE, A];
const NAMES = QUALITY_RECORDS.flatMap((r) => [r.name, r.description, r.cause].filter((text): text is string => typeof text === 'string'));

let scratch: string;
let file: string;
let stdout: string[];
let stderr: string[];

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-quality-'));
  file = join(scratch, 'hotel.lila');
  writeFileSync(file, await qualityHotelLila());
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void stderr.push(args.join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

async function lila(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(args);
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}
async function json(...args: string[]): Promise<any> {
  const run = await lila('quality', ...args, '--json');
  expect(run.code, run.err).toBe(0);
  return JSON.parse(run.out);
}
const list = (...args: string[]) => json('list', file, '--today', TODAY, ...args);
const ids = (answer: { records: { id: string }[] }): string[] => answer.records.map((r) => r.id);
const write = async (files: Readonly<Record<string, string>>): Promise<void> => writeFileSync(file, await qualityHotelLila(files));
const record = (id: string) => QUALITY_RECORDS.find((r) => r.id === id)!;
const entry = (value: Record<string, unknown>): [string, string] => [entryOf(value['type'] as string, value['id'] as string), fileText(value)];

test('list: the members of § 7.4 in their order, the counts and the rows; the .lila is not written', async () => {
  const bytes = readFileSync(file);
  const answer = await list();
  expect(Object.keys(answer)).toEqual(['file', 'enabled', 'today', 'counts', 'total', 'records', 'unreadable']);
  expect(answer).toMatchObject({ file: file.replaceAll('\\', '/'), enabled: true, today: TODAY, total: 7, unreadable: [] });
  expect(Object.entries(answer.counts)).toEqual([['audits', 2], ['findings', 2], ['actions', 3], ['overdue', 2], ['unreadable', 0]]);
  expect(ids(answer)).toEqual(ORDER);
  // The version's name comes from its card.
  expect(answer.records.find((r: { id: string }) => r.id === A).about[0].version).toEqual({ id: SAVED_VERSION, name: expect.any(String), resolved: true });
  expect(SAVED_VERSION).toBe(RELEASED);
  expect(readFileSync(file).equals(bytes)).toBe(true);
});

test('without --today the answer carries the local date', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2027, 0, 5, 23, 30));
    expect((await json('list', file)).today).toBe(TODAY);
  } finally {
    vi.useRealTimers();
  }
  const bad = await lila('quality', 'list', file, '--today', 'tomorrow');
  expect([bad.code, bad.err]).toEqual([1, 'lila quality: "tomorrow" is not a date (YYYY-MM-DD).']);
});

test('each filter of § 7.4', async () => {
  const cases: [string[], string[]][] = [
    [['--type', 'quality-action', '--state', 'done'], [DONE]],
    [['--kind', 'observation', '--overdue'], [FINDING_KEYS]],
    [['--state', 'pending'], ORDER.slice(0, 4)],
    [['--process', 'check-in'], [FINDING_KEYS, F, P2W8, DONE, A]],
    [['--process', CHECK_IN], [FINDING_KEYS, F, P2W8, DONE, A]],
    [['--process', 'check-in', '--element', 'Task_Verify'], [F, P2W8, DONE]],
    [['--process', 'check-in', '--version', SAVED_VERSION], [F, P2W8, DONE, A]],
    [['--object', `control/${RECONCILIATION}`], [OVERDUE, F, P2W8, DONE]],
    [['--object', `role/${SHIFT_SUPERVISOR}`], [FINDING_KEYS, OVERDUE, F, P2W8]],
    [['--object', `document/${PHOTO}`], [DONE]],
    [['--audit', A], [F, P2W8, DONE, A]],
    [['--finding', F], [F, P2W8, DONE]],
  ];
  for (const [filters, rows] of cases) expect(ids(await list(...filters)), filters.join(' ')).toEqual(rows);
  expect(record(AUDIT_PLANNED).about).toEqual([{ process: BILLING }]);
  expect(ids(await list('--process', 'billing'))).toEqual([AUDIT_PLANNED]);
});

test('--process takes the id of a process that is gone; --finding and --audit with an unknown id are refused', async () => {
  await write({ ...QUALITY_FILES, ...Object.fromEntries([entry({ ...record(AUDIT_PLANNED), about: [{ process: 'process-gone' }] })]) });
  expect(ids(await list('--process', 'process-gone'))).toEqual([AUDIT_PLANNED]);
  for (const filter of ['--finding', '--audit']) {
    const run = await lila('quality', 'list', file, filter, 'x');
    expect([run.code, run.out, run.err]).toEqual([1, '', 'lila quality: E-REGISTRO: there is no quality record x.']);
  }
});

test('show: the row plus description and cause, and linked; refusals of § 9.2', async () => {
  const answer = await json('show', file, FINDING, '--today', TODAY);
  expect(Object.keys(answer)).toEqual(['file', 'today', 'record', 'linked']);
  expect(answer.record).toMatchObject({ id: F, description: record(FINDING).description, cause: record(FINDING).cause });
  expect(ids({ records: answer.linked })).toEqual([P2W8, DONE]);

  const x = (id: string): [string, string] => entry({ ...record(id), id: 'x' });
  await write({ ...QUALITY_FILES, ...Object.fromEntries([x(AUDIT_PLANNED), x(FINDING_KEYS)]) });
  const both = await lila('quality', 'show', file, 'x');
  expect([both.code, both.err]).toEqual([1, 'lila quality: E-REGISTRO: x is the id of records of several types (quality-audit, quality-finding); give <type>/<id>.']);
  expect((await json('show', file, 'quality-finding/x')).record.type).toBe('quality-finding');
  const unknown = await lila('quality', 'show', file, 'y', '--locale', 'es');
  expect([unknown.code, unknown.err]).toEqual([1, 'lila quality: E-REGISTRO: no hay ningún registro de calidad y.']);
});

test.each([
  ['off', { ...QUALITY_FILES, [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }) }],
  ['absent', Object.fromEntries(Object.entries(QUALITY_FILES).filter(([name]) => name !== SWITCH_ENTRY))],
])('the switch %s: numbers and no content', async (_what, files) => {
  await write(files);
  const run = await lila('quality', 'list', file, '--json', '--today', TODAY, '--type', 'quality-finding');
  expect(run.code).toBe(0);
  const answer = JSON.parse(run.out);
  expect(answer).toEqual({
    file: answer.file, enabled: false, today: TODAY, counts: { audits: 2, findings: 2, actions: 3, overdue: null, unreadable: 0 }, total: 0, records: [], unreadable: [],
  });
  for (const text of NAMES) expect(run.out).not.toContain(text);
  const plain = await lila('quality', 'list', file);
  expect([plain.code, plain.out]).toEqual([0, 'This project holds 7 quality records that are hidden. They travel with every copy.']);
  const shown = await lila('quality', 'show', file, FINDING);
  expect([shown.code, shown.out, shown.err]).toEqual([1, '', 'lila quality: E-REGISTRO: quality records are turned off for this repository.']);
});

test('show with a records/quality.json that cannot be read is settings-unreadable, not off', async () => {
  await write({ ...QUALITY_FILES, [SWITCH_ENTRY]: '{' });
  const run = await lila('quality', 'show', file, FINDING);
  expect([run.code, run.err]).toEqual([1, 'lila quality: E-REGISTRO: records/quality.json could not be read; fix or remove it by hand first.']);
  expect(await list()).toMatchObject({ enabled: false, counts: { overdue: null } });
});

test('persons (§ 11): a person id where something else is expected is left out unless --persons', async () => {
  const PERSON = 'person-ana';
  const LABEL = 'a person (name left out)';
  const about = [{ process: 'person-x' }, { object: { type: 'risk', id: 'person-x' } }];
  const written = `Seen by ${PERSON}.`;
  await write({
    ...QUALITY_FILES,
    [`catalog/person/${PERSON}.json`]: fileText({ type: 'person', id: PERSON, name: 'Ana Example', revision: 1 }),
    ...Object.fromEntries([entry({ ...record(FINDING), name: written, description: written, cause: written, ownerRef: PERSON, about })]),
    [entryOf('quality-audit', 'bad')]: `{"ownerRef": ${PERSON}}`,
  });
  const answer = await list();
  const row = answer.records.find((r: { id: string }) => r.id === F);
  expect(row.owner).toEqual({ id: LABEL, name: null, resolved: false });
  expect(row.about.map((t: { process?: { id: string }; object?: { id: string } }) => (t.process ?? t.object)!.id)).toEqual([LABEL, LABEL]);
  expect(row.name).toBe(written);
  expect(answer.unreadable).toEqual([{ file: entryOf('quality-audit', 'bad'), message: expect.stringContaining('…') }]);
  expect(answer.unreadable[0].message).not.toContain(PERSON);
  expect((await json('show', file, F)).record).toMatchObject({ name: written, description: written, cause: written });
  const text = (await lila('quality', 'show', file, F)).out;
  expect(text).toContain(`owner: ${LABEL}`);
  // `problems`, which `lila project show` gives, follows the same rule.
  const project = await lila('project', 'show', file, '--json');
  expect(project.out).toContain(entryOf('quality-audit', 'bad'));
  expect(project.out).not.toContain(`: ${PERSON}`);

  const all = await list('--persons');
  expect(all.records.find((r: { id: string }) => r.id === F).owner.id).toBe(PERSON);
  expect(all.unreadable[0].message).toContain('person');
});

test('without --json: a line per record, and the record with its texts, in the language asked', async () => {
  const run = await lila('quality', 'list', file, '--today', TODAY);
  const lines = run.out.split('\n');
  expect(lines.slice(1, 3)).toEqual(['audits: 2 · findings: 2 · actions: 3 · overdue: 2 · unreadable files: 0', 'records listed: 7']);
  expect(lines).toHaveLength(10);
  expect(lines[3]).toBe(
    `  quality-finding/constructor  Keys handed over before payment · Open · observation · about: Check-in / __proto__ (not found); Check-in / toString (not found) · owner: Shift supervisor · due 2026-12-15 · overdue`,
  );
  const shown = await lila('quality', 'show', file, FINDING, '--today', TODAY, '--locale', 'es');
  expect(shown.out).toContain(`  descripción:\n    ${record(FINDING).description as string}`);
  expect(shown.out).toContain('acciones:\n  quality-action/');
});

test('a control character of a file does not reach the terminal', async () => {
  await write({ ...QUALITY_FILES, ...Object.fromEntries([entry({ ...record(FINDING_KEYS), about: [{ process: CHECK_IN, element: 'a\u001b[2J' }] })]) });
  const run = await lila('quality', 'list', file);
  expect(run.out).not.toContain('\u001b');
  expect(run.out).toContain('a\\u{1b}[2J');
});

test('§ 7.5: the references of one answer are 50,000 at most, the rest counted', async () => {
  const about = Array.from({ length: 50 }, (_, i) => ({ process: CHECK_IN, element: `Task_${i}` }));
  const many = Array.from({ length: 1001 }, (_, i) => entry({ ...record(OVERDUE), id: `a-${String(i).padStart(4, '0')}`, about }));
  await write({ [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]!, ...Object.fromEntries(many) });
  const answer = await list();
  expect(answer.records).toHaveLength(1001);
  expect(answer.records.reduce((n: number, r: { about?: unknown[] }) => n + (r.about?.length ?? 0), 0)).toBe(50_000);
  expect(answer.records[1000].aboutNotListed).toBe(50);
  expect((await lila('quality', 'list', file)).out).toContain(' · about: (+50) · ');
});

test('a project folder and its lila-project.json are refused (§ 7.4)', async () => {
  const folder = join(scratch, 'folder');
  for (const [name, bytes] of Object.entries(unzipSync(await qualityHotelLila()))) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), bytes);
  }
  mkdirSync(join(scratch, 'folder.lila'));
  for (const given of [folder, join(folder, 'lila-project.json'), join(scratch, 'folder.lila')]) {
    for (const args of [['list', given], ['show', given, FINDING], ['export', given, '--out', join(scratch, 'no.xlsx')]]) {
      const run = await lila('quality', ...args);
      expect([run.code, run.out, run.err]).toEqual([1, '', `lila quality: ${given.replaceAll('\\', '/')} is not a .lila file.`]);
    }
  }
});

test('the help and the labels are these texts, in both languages', async () => {
  const help = async (lang: string): Promise<string[]> => {
    const lines = (await lila('quality', '--help', '--lang', lang)).out.split('\n');
    const from = lines.findIndex((line) => line.includes('lila quality list'));
    const about = lines.findIndex((line) => line.startsWith('  quality '));
    return [...lines.slice(from, from + 7), ...lines.slice(about, lines.findIndex((line) => line.startsWith('  mcp ')))];
  };
  expect(await help('en')).toEqual([
    '       lila quality list <project.lila> [--type t] [--kind k] [--state s] [--overdue]',
    '                          [--process slug [--element id] [--version id]] [--object type/id]',
    '                          [--audit id] [--finding id]',
    '       lila quality show <project.lila> <record id | type/id>',
    '       lila quality export <project.lila> --out file.xlsx [--force]',
    '                          (every lila quality subcommand also takes [--today YYYY-MM-DD]',
    '                          [--json] [--persons] [--locale en|es])',
    '  quality    The project is only read: list the quality records of a .lila (audits, findings and',
    '             actions), show one, or export them all as a workbook. They are notes of your own work.',
    '             They do not show that a standard is met. See docs/CLI.md.',
  ]);
  expect(await help('es')).toEqual([
    '     lila quality list <proyecto.lila> [--type t] [--kind k] [--state s] [--overdue]',
    '                        [--process slug [--element id] [--version id]] [--object tipo/id]',
    '                        [--audit id] [--finding id]',
    '     lila quality show <proyecto.lila> <id de registro | tipo/id>',
    '     lila quality export <proyecto.lila> --out archivo.xlsx [--force]',
    '                        (todos los subcomandos de lila quality aceptan también [--today YYYY-MM-DD]',
    '                        [--json] [--persons] [--locale en|es])',
    '  quality    El proyecto solo se lee: list muestra los registros de calidad de un .lila',
    '             (auditorías, hallazgos y acciones), show uno y export los escribe todos en un libro. Son',
    '             notas de tu propio trabajo. No demuestran que se cumpla ninguna norma. Ver docs/es/CLI.md.',
  ]);
  expect(agentToolMessages('en').qualityLabels()).toEqual({
    about: 'about', through: 'through its findings', via: 'via', audit: 'audit', findings: 'findings', actions: 'actions',
    owner: 'owner', evidence: 'evidence', description: 'description', cause: 'cause', foundOn: 'found', dueOn: 'due',
    overdue: 'overdue', doneOn: 'done', closedOn: 'closed', verifiedOn: 'verified', effective: 'effective',
    notEffective: 'not effective', notRead: 'model not read',
  });
  expect(agentToolMessages('es').qualityLabels()).toEqual({
    about: 'sobre', through: 'por sus hallazgos', via: 'por', audit: 'auditoría', findings: 'hallazgos', actions: 'acciones',
    owner: 'responsable', evidence: 'evidencia', description: 'descripción', cause: 'causa', foundOn: 'hallado', dueOn: 'vence',
    overdue: 'vencido', doneOn: 'hecho', closedOn: 'cerrado', verifiedOn: 'verificado', effective: 'eficaz',
    notEffective: 'no eficaz', notRead: 'modelo sin leer',
  });
});

test('text: an element not read, one without a name and a hidden person each read as what they are', async () => {
  const about = [
    { process: CHECK_IN, version: SAVED_VERSION, element: 'Task_Verify' },
    { process: CHECK_IN, element: 'Flow_1' },
    { process: CHECK_IN, element: 'person-x' },
  ];
  writeFileSync(file, await versionsQualityLila({ [frozenEntry(RELEASED, 'model.bpmn')]: null }, QUALITY_RECORDS.map((r) => (r.id === FINDING ? { ...r, about } : r))));
  const out = (await lila('quality', 'show', file, FINDING)).out;
  const version = (await json('show', file, FINDING)).record.about[0].version.name as string;
  expect(out).toContain(`about: Check-in (${version}) / Task_Verify (model not read); Check-in / Flow_1; Check-in / a person (name left out)\n`);
});

test('the models of the records an answer prints, and no other: the same answer as with every model', async () => {
  const at = (id: string, process: string) => entry({ ...record(id), about: [{ process, element: 'Task_Verify' }] });
  // Check-in: the finding, which two actions name. Billing: the audit of the spring, which nothing links.
  await write({ ...QUALITY_FILES, ...Object.fromEntries([at(FINDING, CHECK_IN), at(AUDIT_PLANNED, BILLING)]) });
  const { document, processes } = await openLilaProject(file);
  const all = await recordModels(document, versionModelReader(document, processes[0]!.readVersionFile));
  expect(all.drafts.size).toBe(2);
  const parsed = async <T>(answer: () => Promise<T>): Promise<[T, number]> => {
    vi.mocked(readLossless).mockClear();
    return [await answer(), vi.mocked(readLossless).mock.calls.length];
  };
  const shows: [string, number][] = [
    [FINDING, 1], [ACTION_DONE, 1], [ACTION_VERIFIED, 1], [AUDIT_DONE, 1], [ACTION_OVERDUE, 0], [AUDIT_PLANNED, 1],
  ];
  for (const [id, models] of shows) {
    const [answer, count] = await parsed(() => lilaQualityShow({ file, record: id, today: TODAY }));
    expect({ ...answer, file: undefined }, id).toEqual({ ...qualityShow(document, all, id, { today: TODAY }), file: undefined });
    expect(count, id).toBe(models);
  }
  const lists: [Partial<Parameters<typeof lilaQualityList>[0]>, number][] = [
    [{}, 2], [{ type: 'quality-action' }, 0], [{ finding: FINDING }, 1], [{ offset: 3, limit: 1 }, 1], [{ limit: 0 }, 0],
  ];
  for (const [options, models] of lists) {
    const [answer, count] = await parsed(() => lilaQualityList({ ...options, file, today: TODAY }));
    expect({ ...answer, file: undefined }).toEqual({ ...qualityList(document, all, { ...options, today: TODAY }), file: undefined });
    expect(count, JSON.stringify(options)).toBe(models);
  }
  // The workbook prints every record: every draft they name.
  expect((await parsed(() => lilaQualityExport({ file, today: TODAY })))[1]).toBe(all.drafts.size);
});

test('the elements of saved versions are named from their frozen models, a changed one included (#1224)', async () => {
  const model = frozenEntry(RELEASED, 'model.bpmn');
  const text = (await versionsHotel()).files[model]!;
  const found = async (extra: Record<string, string | null>) => {
    writeFileSync(file, await versionsQualityLila(extra));
    const shown = (await json('show', file, FINDING, '--today', TODAY)).record.about[0];
    expect((await list()).records.find((r: { id: string }) => r.id === FINDING).about[0]).toEqual(shown);
    return [shown.version.name, shown.element.name, shown.element.resolved];
  };
  expect(await found({})).toEqual(['1.0', 'Verify booking', true]);
  expect((await lila('quality', 'show', file, FINDING)).out).toContain('Check-in (1.0) / Verify booking');
  expect(await found({ [model]: text.replace('name="Verify booking"', 'name="Verify twice"') })).toEqual(['1.0', 'Verify twice', true]);
  expect(await found({ [model]: text.replaceAll('Task_Verify', 'Task_Verifi') })).toEqual(['1.0', null, false]);
  expect(await found({ [model]: null })).toEqual(['1.0', null, null]);
  expect(await found({ [frozenEntry(RELEASED, 'to-be.scenario.json')]: null })).toEqual(['1.0', null, null]);
});

test('export: an element of a saved version is named in the workbook; a missing file is not a missing element', async () => {
  const model = frozenEntry(RELEASED, 'model.bpmn');
  const text = (await versionsHotel()).files[model]!;
  const out = join(scratch, 'quality.xlsx');
  const said = async (extra: Record<string, string | null>): Promise<unknown> => {
    writeFileSync(file, await versionsQualityLila(extra));
    const bytes = readFileSync(file);
    expect((await json('export', file, '--out', out, '--force', '--today', TODAY)).rows).toBe(7);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    const ids = cellsOf(out, 'quality-finding', 'id');
    return cellsOf(out, 'quality-finding', 'about.name')[ids.indexOf(FINDING)];
  };
  const with_ = (element: string): string => `Check-in (1.0) / ${element}; Daily booking reconciliation`;
  expect(await said({})).toBe(with_('Verify booking'));
  // Changed: read as it is now.
  expect(await said({ [model]: text.replace('name="Verify booking"', 'name="Verify twice"') })).toBe(with_('Verify twice'));
  expect(await said({ [model]: text.replaceAll('Task_Verify', 'Task_Verifi') })).toBe(with_('[Task_Verify]'));
  // Not read: the id without brackets, whichever file of the version is gone.
  expect(await said({ [model]: null })).toBe(with_('Task_Verify'));
  expect(await said({ [frozenEntry(RELEASED, 'to-be.scenario.json')]: null })).toBe(with_('Task_Verify'));
});

test('only the versions that printed records name are read', async () => {
  const spring = { ...record(AUDIT_PLANNED), about: [{ process: BILLING, version: BILLING_2026, element: 'Task_Invoice' }] };
  writeFileSync(file, await versionsQualityLila({}, QUALITY_RECORDS.map((r) => (r.id === AUDIT_PLANNED ? spring : r))));
  const read = async (answer: () => Promise<unknown>): Promise<string[]> => {
    vi.mocked(readVersion).mockClear();
    await answer();
    return vi.mocked(readVersion).mock.calls.map((call) => call[2]).sort();
  };
  expect(await read(() => lilaQualityShow({ file, record: FINDING }))).toEqual([RELEASED]);
  expect(await read(() => lilaQualityShow({ file, record: AUDIT_PLANNED }))).toEqual([BILLING_2026]);
  expect(await read(() => lilaQualityShow({ file, record: ACTION_OVERDUE }))).toEqual([]);
  expect(await read(() => lilaQualityList({ file, type: 'quality-action' }))).toEqual([]);
  expect(await read(() => lilaQualityList({ file }))).toEqual([RELEASED, BILLING_2026].sort());
});

test('usage: an unknown subcommand, a missing file and no paging flags', async () => {
  expect((await lila('quality', 'remove', file)).err).toContain('quality remove');
  expect((await lila('quality', 'show', file)).err).toContain('<project.lila> <record id>');
  // Paging is the MCP tool's (§ 7.4): the CLI gives every row.
  for (const flag of ['--offset=1', '--limit=1']) {
    const run = await lila('quality', 'list', file, flag);
    expect([run.code, run.out], flag).toEqual([1, '']);
  }
});

const sheetsOf = (path: string) => readWorkbook(readFileSync(path));
const cellsOf = (path: string, sheet: string, column: string): unknown[] => {
  const [head = [], ...rows] = sheetsOf(path).find((s) => s.name === sheet)!.rows;
  return rows.map((cells) => cells[head.indexOf(column)] ?? null);
};

test('export: the workbook and the answer of § 7.4; the .lila is not written', async () => {
  const bytes = readFileSync(file);
  const out = join(scratch, 'quality.xlsx');
  const answer = await json('export', file, '--out', out, '--today', TODAY);
  expect(Object.entries(answer)).toEqual([
    ['file', out.replaceAll('\\', '/')], ['project', file.replaceAll('\\', '/')], ['today', TODAY], ['rows', 7], ['leftOut', []], ['unreadable', 0],
  ]);
  expect(sheetsOf(out).map((s) => s.name)).toEqual(['summary', 'quality-audit', 'quality-finding', 'quality-action']);
  expect(cellsOf(out, 'quality-finding', 'about.name')).toContain('Check-in (1.0) / Verify booking; Daily booking reconciliation');
  expect(readFileSync(file).equals(bytes)).toBe(true);

  const again = await lila('quality', 'export', file, '--out', out);
  expect([again.code, again.out]).toEqual([1, '']);
  expect(again.err).toContain(out.replaceAll('\\', '/'));
  const forced = await lila('quality', 'export', file, '--out', out, '--force', '--locale', 'es');
  expect([forced.code, forced.out]).toEqual([0, `Registros de calidad: ${out.replaceAll('\\', '/')} (7 filas)`]);
});

test('export never writes over the .lila: same path, hard link, symlink', async () => {
  const bytes = readFileSync(file);
  const hard = join(scratch, 'hard.xlsx');
  const soft = join(scratch, 'soft.xlsx');
  linkSync(file, hard);
  symlinkSync(file, soft);
  for (const out of [file, hard, soft]) {
    const run = await lila('quality', 'export', file, '--out', out, '--force');
    expect([run.code, run.out], out).toEqual([1, '']);
    expect(readFileSync(file).equals(bytes), out).toBe(true);
  }
});

test('export: refused while off, with a broken switch and without --out; nothing is written', async () => {
  const out = join(scratch, 'quality.xlsx');
  for (const [text, message] of [
    [fileText({ formatVersion: 1, enabled: false }), 'quality records are turned off for this repository.'],
    ['{', 'records/quality.json could not be read; fix or remove it by hand first.'],
  ] as const) {
    await write({ ...QUALITY_FILES, [SWITCH_ENTRY]: text });
    const bytes = readFileSync(file);
    const run = await lila('quality', 'export', file, '--out', out);
    expect([run.code, run.out, run.err]).toEqual([1, '', `lila quality: E-REGISTRO: ${message}`]);
    expect(existsSync(out)).toBe(false);
    expect(readFileSync(file).equals(bytes)).toBe(true);
  }
  const bare = await lila('quality', 'export', file);
  expect([bare.code, bare.err]).toEqual([1, expect.stringContaining('--out <file.xlsx>')]);
});

test('export: 101 rows too long give 100 in leftOut; excluded files are counted and listed', async () => {
  const PERSON = 'person-ana';
  const bad = entryOf('quality-audit', 'bad');
  const role = `catalog/role/${SHIFT_SUPERVISOR}.json`;
  const many = Array.from({ length: 101 }, (_, i) => entry({ ...record(ACTION_OVERDUE), id: `a-${String(i).padStart(4, '0')}` }));
  await write({
    [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]!,
    [role]: fileText({ type: 'role', id: SHIFT_SUPERVISOR, name: 'n'.repeat(32_768), revision: 1 }),
    [bad]: `{"ownerRef": ${PERSON}}`,
    ...Object.fromEntries(many),
  });
  const out = join(scratch, 'quality.xlsx');
  const answer = await json('export', file, '--out', out);
  expect([answer.rows, answer.leftOut.length, answer.leftOutNotListed, answer.unreadable]).toEqual([0, 100, 1, 1]);
  expect(answer.leftOut[0]).toEqual({ type: 'quality-action', id: 'a-0000', field: 'ownerRef.name' });
  expect(cellsOf(out, 'unreadable', 'file')).toEqual([bad]);
  expect(String(cellsOf(out, 'unreadable', 'message'))).not.toContain(PERSON);
  const text = await lila('quality', 'export', file, '--out', out, '--force');
  expect(text.out.split('\n')).toHaveLength(103);
});

test('export: a lossy cell is named, the first 100 in the answer; no member without one', async () => {
  const out = join(scratch, 'quality.xlsx');
  expect(await json('export', file, '--out', out)).not.toHaveProperty('lossy');
  const many = Array.from({ length: 101 }, (_, i) => entry({ ...record(ACTION_OVERDUE), id: `a-${String(i).padStart(4, '0')}`, name: 'x\uFFFF' }));
  await write({ [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]!, ...Object.fromEntries(many) });
  const answer = await json('export', file, '--out', out, '--force');
  expect([answer.rows, answer.lossy.length, answer.lossyNotListed]).toEqual([101, 100, 1]);
  expect(answer.lossy[0]).toEqual({ type: 'quality-action', id: 'a-0000', column: 'name' });
  const text = (await lila('quality', 'export', file, '--out', out, '--force')).out.split('\n');
  expect(text).toHaveLength(102);
  expect(text[1]).toBe('warning lossy cell: quality-action/a-0000 name (characters a workbook cannot hold were dropped)');
  expect(text.at(-1)).toBe('  (+1)');
});
