/**
 * `lila project copy --without-records [--without-evidence]` (#1299, `docs/QUALITY_RECORDS.md` § 8.2),
 * through `main()` on the Hotel of `quality-hotel.ts` over the saved versions of `versions-hotel.ts`,
 * written to disk. Synthetic.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../../src/cli.js';
import { decodeLilaArchive, evidenceOf, qualityEnabled } from '../../src/project/index.js';
import { readZip } from '../../src/project/zip.js';
import { copyLilaProject, keptFromPreserved, writeProjectFolder } from '../../src/project-fs/index.js';
import { TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { CHECK_IN, entryOf, FINDING, PHOTO, QUALITY_FILES, QUALITY_RECORDS, SWITCH_ENTRY } from '../project/fixtures/quality-hotel.js';
import { qualityHotelLila } from '../project/fixtures/quality-hotel-lila.js';
import { NIGHT_AUDIT, RECONCILIATION } from '../project/fixtures/risk-hotel.js';
import { BILLING_2026, frozenEntry, GONE, RELEASED } from '../project/fixtures/versions-hotel.js';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const PDF = strToU8('%PDF-1.4 qa synthetic\n');
const PDF_ENTRY = `attachments/${sha(PDF)}.pdf`;
const ORPHAN = strToU8('orphan');
const ORPHAN_ENTRY = `attachments/${sha(ORPHAN)}.pdf`;
const PHOTO_ENTRY = `catalog/document/${PHOTO}.json`;
const BAD = 'records/quality-action/bad.json';
const MAP_ID = 'map-h0t3lm4pr00t';

const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
const attachment = { file: PDF_ENTRY, name: 'Form.pdf', mediaType: 'application/pdf', size: PDF.length, sha256: sha(PDF) };
const map = (target?: unknown): Uint8Array =>
  json({
    formatVersion: 1, id: MAP_ID, name: 'Hotel', revision: 1,
    nodes: [{ id: 'node-1', kind: 'object', name: 'Box', x: 0, y: 0, width: 120, height: 60, ...(target === undefined ? {} : { target }) }],
    links: [],
  });

type Changes = Readonly<Record<string, Uint8Array | null>>;

/** The fixture of the issue; `changes` adds, replaces or (`null`) removes entries. */
async function fixture(changes: Changes = {}, files: Readonly<Record<string, string>> = QUALITY_FILES): Promise<Uint8Array> {
  const entries = unzipSync(await qualityHotelLila(files));
  const photo = JSON.parse(strFromU8(entries[PHOTO_ENTRY]!)) as Record<string, unknown>;
  const added: Changes = {
    [PHOTO_ENTRY]: json({ ...photo, attachment }),
    [PDF_ENTRY]: PDF,
    'records/quality-audit/sub/x.txt': strToU8('nested'),
    'records/Quality-Audit/x.json': strToU8('{"name":"Other case"}'),
    [BAD]: strToU8('{not json'),
    [TIME_ENTRY]: strToU8(TIME),
    'records/other.txt': strToU8('other'),
    [`maps/${MAP_ID}.json`]: map(),
    ...changes,
  };
  for (const [name, bytes] of Object.entries(added)) {
    if (bytes === null) delete entries[name];
    else entries[name] = bytes;
  }
  return zipSync(entries, { mtime: new Date(1980, 0, 2, 12) });
}

/** The 11 entries of the quality records of the fixture. */
const RECORD_ENTRIES = [...Object.keys(QUALITY_FILES), 'records/quality-audit/sub/x.txt', 'records/Quality-Audit/x.json', BAD].sort();
/** What no answer may say: the names, ids and texts of the records, but the ids in file names. */
const SECRETS = QUALITY_RECORDS.flatMap((r) => [r.id, r.name, r['description'], r['cause']]).filter(
  (text): text is string => typeof text === 'string' && text !== 'constructor',
);

let scratch: string;
let file: string;
let stdout: string[];
let stderr: string[];

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-quality-copy-'));
  file = at('hotel.lila');
  writeFileSync(file, await fixture());
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const at = (name: string): string => join(scratch, name);
const hashes = (path: string): Map<string, string> =>
  new Map(Object.entries(readZip(new Uint8Array(readFileSync(path)))).map(([name, bytes]) => [name, sha(bytes)]));
/** The hashes of the input without `names`. */
const without = (...names: string[]): Map<string, string> => new Map([...hashes(file)].filter(([name]) => !names.includes(name)));
const opened = (path: string) => decodeLilaArchive(new Uint8Array(readFileSync(path)));

async function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(argv);
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}

/** `project copy --json` into `out`. */
async function copy(out: string, ...argv: string[]): Promise<Record<string, unknown>> {
  const result = await lila('project', 'copy', file, '--out', at(out), ...argv, '--json');
  expect(result.code, result.err).toBe(0);
  for (const secret of SECRETS) expect(result.out.replaceAll(BAD, ''), secret).not.toContain(secret);
  const { file: _file, ...answer } = JSON.parse(result.out) as Record<string, unknown>;
  return answer;
}

const ANSWER = {
  attachmentsNotIncluded: [],
  attachmentsDamaged: [],
  recordsLeftOut: 11,
  evidenceOnly: [PHOTO],
  evidenceKept: [{ id: NIGHT_AUDIT, reason: 'used' }],
  recordsUnreadable: [BAD],
};
const BOTH = ['--without-records', '--without-evidence'];
const UNKNOWN = [
  { id: PHOTO, reason: 'unknown' },
  { id: NIGHT_AUDIT, reason: 'unknown' },
];

describe('project copy --without-records', () => {
  test('leaves out the records and the switch in every spelling, and nothing else', async () => {
    const before = readFileSync(file);
    expect(await copy('copy.lila', '--without-records')).toStrictEqual(ANSWER);
    expect(RECORD_ENTRIES).toHaveLength(11);
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES));
    const { document } = opened(at('copy.lila'));
    expect(document.qualityRecords).toBeUndefined();
    expect(document.quality).toBeUndefined();
    expect(qualityEnabled(document)).toBe(false);
    expect((document.problems ?? []).filter((p) => /quality/i.test(`${p.file} ${p.message}`))).toEqual([]);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  test('other spellings a folder takes for the same place are left out too', async () => {
    const extra = ['./records/quality-action/y.txt', 'Records//QUALITY-FINDING/y.txt', 'records/./Quality.json', 'records/Quality-Action/.'];
    writeFileSync(file, await fixture(Object.fromEntries(extra.map((name) => [name, strToU8('x')]))));
    expect((await copy('copy.lila', '--without-records'))['recordsLeftOut']).toBe(11 + extra.length);
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES, ...extra));
  });

  test('with the switch off the answer is the same', async () => {
    writeFileSync(file, await fixture({ [SWITCH_ENTRY]: json({ formatVersion: 1, enabled: false }) }));
    expect(await copy('copy.lila', '--without-records')).toStrictEqual(ANSWER);
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES));
  });

  test('--without-evidence leaves out what is only evidence, with its file', async () => {
    expect(await copy('copy.lila', ...BOTH)).toStrictEqual({ ...ANSWER, evidenceLeftOut: 1 });
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES, PHOTO_ENTRY, PDF_ENTRY));
    const ids = opened(at('copy.lila')).document.catalog!.map((o) => o.id);
    expect(ids).toContain(NIGHT_AUDIT);
    expect(ids).not.toContain(PHOTO);
  });

  test('a file another document also has stays', async () => {
    const other = json({ type: 'document', id: 'document-other', name: 'Other', revision: 1, attachment });
    writeFileSync(file, await fixture({ 'catalog/document/document-other.json': other }));
    expect((await copy('copy.lila', ...BOTH))['evidenceLeftOut']).toBe(1);
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES, PHOTO_ENTRY));
  });

  test('with --without-attachments both apply', async () => {
    const answer = await copy('copy.lila', ...BOTH, '--without-attachments');
    expect(answer).toStrictEqual({ ...ANSWER, evidenceLeftOut: 1 });
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES, PHOTO_ENTRY, PDF_ENTRY));
  });

  test('a file no document refers to is carried and counted', async () => {
    writeFileSync(file, await fixture({ [ORPHAN_ENTRY]: ORPHAN }));
    expect((await copy('copy.lila', ...BOTH))['unreferencedAttachments']).toBe(1);
    expect(hashes(at('copy.lila')).get(ORPHAN_ENTRY)).toBe(sha(ORPHAN));
  });

  const unreadable: readonly (readonly [string, Changes])[] = [
    ['a broken map', { [`maps/${MAP_ID}.json`]: strToU8('not json') }],
    ['a map spelled in another case', { 'Maps/other.json': map() }],
    ['a model', { 'processes/check-in/model.bpmn': strToU8('not xml') }],
    ['a version with a file that is gone', { [frozenEntry(GONE, 'model.bpmn')]: null }],
    ['a version whose model is not XML', { [frozenEntry(RELEASED, 'model.bpmn')]: strToU8('not xml') }],
    ['a version card', { [`records/process-version/${BILLING_2026}.json`]: strToU8('{') }],
    ['frozen files without a card', { 'records/process-version/version-lost/model.bpmn': strToU8('<x/>') }],
    ['a catalog file', { 'catalog/role/role-broken.json': strToU8('{') }],
    // Files no problem line speaks of, and whose content nothing searches.
    ...[
      'maps/other.JSON',
      'maps/sub/other.json',
      'maps//other.json',
      'records/Process-Version/other.json',
      'records/process-version/other.JSON',
      `records/process-version/${RELEASED}/unlisted.bpmn`,
      'processes/not-listed/model.bpmn',
      'Processes/check-in/model.bpmn',
    ].map((name) => [`the file ${name}`, { [name]: strToU8('x') }] as const),
  ];

  test.each(unreadable)('with %s that cannot be read, no document is left out', async (_what, changes) => {
    writeFileSync(file, await fixture(changes));
    const answer = await copy('copy.lila', ...BOTH);
    expect(answer['evidenceKept']).toStrictEqual(UNKNOWN);
    expect(answer['evidenceOnly']).toBeUndefined();
    expect(answer['evidenceLeftOut']).toBeUndefined();
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES));
  });

  test('an empty file and what a system leaves behind raise no doubt', async () => {
    const left = { 'maps/sub/': strToU8(''), 'maps/sub/empty.json': strToU8(''), 'maps/sub/._x.json': strToU8('x'), 'maps/sub/.DS_Store': strToU8('x') };
    writeFileSync(file, await fixture(left));
    expect((await copy('copy.lila', ...BOTH))['evidenceOnly']).toStrictEqual([PHOTO]);
  });

  test('a loaded object with a field fault, and a document that names itself, raise no use and no doubt', async () => {
    const photo = json({ type: 'document', id: PHOTO, name: PHOTO, revision: 1, attachment });
    const control = json({ type: 'control', id: 'control-other', name: 'Other', revision: 1, frequency: 7 });
    writeFileSync(file, await fixture({ [PHOTO_ENTRY]: photo, 'catalog/control/control-other.json': control }));
    expect(opened(file).document.problems?.map((p) => p.file)).toContain('catalog/control/control-other.json');
    expect((await copy('copy.lila', ...BOTH))['evidenceOnly']).toStrictEqual([PHOTO]);
  });

  test('an evidence document whose own file is broken is listed as unknown', async () => {
    writeFileSync(file, await fixture({ [PHOTO_ENTRY]: strToU8('{') }));
    expect((await copy('copy.lila', ...BOTH))['evidenceKept']).toStrictEqual(UNKNOWN);
  });

  test('a folder of records that could not be read leaves every document in doubt', async () => {
    const { document, preserved } = opened(file);
    const read = async (): Promise<null> => null;
    const found = await evidenceOf({ ...document, versions: [], problems: [{ file: 'records', message: 'not read' }] }, read, preserved.entries);
    expect(found.kept).toStrictEqual(UNKNOWN);
  });

  test('a missing file of a document left out is not reported as not included', async () => {
    writeFileSync(file, await fixture({ [PDF_ENTRY]: null }));
    expect((await copy('copy.lila', '--without-records'))['attachmentsNotIncluded']).toStrictEqual([PDF_ENTRY]);
    expect((await copy('bare.lila', ...BOTH))['attachmentsNotIncluded']).toStrictEqual([]);
  });

  // A version saved while the model could not be read, its digest right, and the draft repaired since.
  test.each([
    ['is not XML', (): string => 'not xml'],
    ['is cut in half', (xml: string): string => xml.slice(0, xml.length / 2)],
  ])('a version frozen from a model that %s leaves every document in doubt', async (_what, broken) => {
    const entry = 'processes/check-in/model.bpmn';
    const xml = strFromU8(unzipSync(await fixture())[entry]!);
    writeFileSync(file, await fixture({ [entry]: strToU8(broken(xml)) }));
    const made = await lila('process', 'version', 'create', file, '--process', 'check-in', '--name', 'Broken');
    expect(made.code, made.err).toBe(0);
    const entries = unzipSync(readFileSync(file));
    entries[entry] = strToU8(xml);
    writeFileSync(file, zipSync(entries));
    const answer = await copy('copy.lila', ...BOTH);
    expect(answer['evidenceKept']).toStrictEqual(UNKNOWN);
    expect(answer['evidenceLeftOut']).toBeUndefined();
  });

  /** A model of the fixture whose `Task_Verify` also names the photo. */
  const naming = async (entry: string): Promise<Changes> => {
    const xml = strFromU8(unzipSync(await fixture())[entry]!);
    const changed = xml.replace(/(<bpmn:(?:userTask|task) id="Task_Verify"[\s\S]*?)(<\/bpmn:extensionElements>)/, `$1<lila:documentRef ref="${PHOTO}" />$2`);
    expect(changed).not.toBe(xml);
    return { [entry]: strToU8(changed) };
  };

  /** The check-in model with `text` added before the end of its first process. */
  const holding = async (entry: string, text: string): Promise<Changes> => {
    const xml = strFromU8(unzipSync(await fixture())[entry]!);
    const changed = xml.replace('</bpmn:process>', `${text}</bpmn:process>`);
    expect(changed).not.toBe(xml);
    return { [entry]: strToU8(changed) };
  };
  const DRAFT = 'processes/check-in/model.bpmn';
  const spelled = PHOTO.replace('-', '&#x2d;').replace('h', '&#104;');
  /** A map of the fixture with `more` in it. */
  const mapWith = (more: Record<string, unknown>, node: Record<string, unknown> = {}): Changes => ({
    [`maps/${MAP_ID}.json`]: json({
      formatVersion: 1, id: MAP_ID, name: 'Hotel', revision: 1, links: [],
      nodes: [{ id: 'node-1', kind: 'object', name: 'Box', x: 0, y: 0, width: 120, height: 60, ...node }],
      ...more,
    }),
  });
  const named = { type: 'document', id: PHOTO };

  const users: readonly (readonly [string, () => Promise<Changes> | Changes])[] = [
    ['a box of a map', () => ({ [`maps/${MAP_ID}.json`]: map({ type: 'document', object: PHOTO }) })],
    ['a box with a fault', () => ({
      [`maps/${MAP_ID}.json`]: json({ formatVersion: 1, id: MAP_ID, name: 'Hotel', revision: 1, links: [], nodes: [{ kind: 'object', target: { type: 'document', object: PHOTO } }] }),
    })],
    ['a model', () => naming('processes/check-in/model.bpmn')],
    ['a saved version', () => naming(frozenEntry(RELEASED, 'model.bpmn'))],
    ['a catalog object', () => ({
      'catalog/control/control-other.json': json({ type: 'control', id: 'control-other', name: 'Other', revision: 1, evidenceRefs: [PHOTO] }),
    })],
    ['a box whose target has the id as "id"', () => mapWith({}, { target: named })],
    ['a member of a box of a newer build', () => mapWith({}, { later: named })],
    ['a member of a map of a newer build', () => mapWith({ documents: [named] })],
    ['a member of a map called "from"', () => mapWith({ from: PHOTO })],
    ['a member name of a map', () => mapWith({ later: { [PHOTO]: true } })],
    ['a member name of a catalog object', () => ({
      'catalog/role/role-other.json': json({ type: 'role', id: 'role-other', name: 'Other', revision: 1, later: { [PHOTO]: true } }),
    })],
    ['an element without an id of a model', () => holding(DRAFT, `<lila:later><lila:documentRef ref="${PHOTO}" /></lila:later>`)],
    ['a model in character references', () => holding(DRAFT, `<bpmn:textAnnotation><bpmn:text>${spelled}</bpmn:text></bpmn:textAnnotation>`)],
    ['an unknown attribute in a frozen model', () => holding(frozenEntry(RELEASED, 'model.bpmn'), `<lila:later sheet="${spelled}" />`)],
    ['a field of a version card', async () => {
      const entry = `records/process-version/${RELEASED}.json`;
      const card = JSON.parse(strFromU8(unzipSync(await fixture())[entry]!)) as Record<string, unknown>;
      return { [entry]: json({ ...card, later: { sheet: PHOTO } }) };
    }],
    ['a member this build does not read', () => ({
      'catalog/role/role-other.json': json({ type: 'role', id: 'role-other', name: 'Other', revision: 1, later: { sheet: PHOTO } }),
    })],
  ];

  test.each(users)('a document that %s names stays', async (_what, changes) => {
    writeFileSync(file, await fixture(await changes()));
    const answer = await copy('copy.lila', ...BOTH);
    expect(answer['evidenceKept']).toStrictEqual([
      { id: PHOTO, reason: 'used' },
      { id: NIGHT_AUDIT, reason: 'used' },
    ]);
    expect(answer['evidenceOnly']).toBeUndefined();
    expect(hashes(at('copy.lila'))).toEqual(without(...RECORD_ENTRIES));
  });

  test('--without-evidence alone is invalid use, and writes nothing', async () => {
    const result = await lila('project', 'copy', file, '--out', at('copy.lila'), '--without-evidence');
    expect(result.code).toBe(1);
    expect(result.err).toContain('--without-evidence needs --without-records.');
    await expect(copyLilaProject({ file, out: at('copy.lila'), withoutEvidence: true })).rejects.toThrow('--without-records');
    expect(readdirSync(scratch)).toEqual(['hotel.lila']);
  });

  test('the input is never the destination', async () => {
    const before = readFileSync(file);
    expect((await lila('project', 'copy', file, '--out', file, '--force', ...BOTH)).code).toBe(1);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  test('a project folder written from the copy holds none of them', async () => {
    await copy('copy.lila', ...BOTH);
    const { document, preserved } = opened(at('copy.lila'));
    const folder = at('folder');
    await mkdir(folder);
    await writeProjectFolder(folder, document, { saveAs: true, kept: keptFromPreserved(preserved) });
    const written = readdirSync(folder, { recursive: true }).map((name) => String(name).replaceAll('\\', '/'));
    expect(written.filter((name) => /^records\/quality/i.test(name))).toEqual([]);
    expect(written).toEqual(expect.arrayContaining([TIME_ENTRY, 'records/other.txt', `maps/${MAP_ID}.json`]));
    expect(written).not.toContain(PHOTO_ENTRY);
    expect(written).not.toContain(PDF_ENTRY);
  });

  test.each([
    ['en', ['Entries of quality records left out: 11.', `Only evidence: ${PHOTO}.`, `evidence that stays: ${NIGHT_AUDIT} (something else uses it)`, `not listed: ${BAD}.`, 'that no document refers to: 1.']],
    ['es', ['se dejaron fuera: 11.', `Solo evidencia: ${PHOTO}.`, `evidencia que se queda: ${NIGHT_AUDIT} (la usa algo más)`, `no aparece en la lista: ${BAD}.`, 'ningún documento se refiere: 1.']],
  ] as const)('the text in %s', async (locale, lines) => {
    writeFileSync(file, await fixture({ [ORPHAN_ENTRY]: ORPHAN }));
    const { code, out } = await lila('--lang', locale, 'project', 'copy', file, '--out', at('copy.lila'), ...BOTH);
    expect(code).toBe(0);
    for (const line of lines) expect(out).toContain(line);
    for (const secret of [FINDING, CHECK_IN, RECONCILIATION, ...SECRETS]) expect(out.replaceAll(BAD, '')).not.toContain(secret);
  });

  test('a record file name is printed with its control characters escaped', async () => {
    writeFileSync(file, await fixture({ [entryOf('quality-audit', 'a\u001bb')]: strToU8('{') }));
    const { out } = await lila('project', 'copy', file, '--out', at('copy.lila'), '--without-records');
    expect(out).toContain('records/quality-audit/a\\u{1b}b.json');
  });
});
