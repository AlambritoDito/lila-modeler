/**
 * The quality records and their switch on disk (#1291, `docs/QUALITY_RECORDS.md` §§ 2, 3.1, 8.1, 10): the
 * folder, every save path, the `lila` commands that write, and the outputs that do not change. The file
 * rules and the archive: `project/quality.test.ts`; the MCP tools: `packages/mcp/test/quality-round-trip.test.ts`.
 */
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli.js';
import { decodeLila, encodeLila, isQualityEntry, processesOf, qualityRecordPath, usageIndex, withProcesses, withQualityRecords, type ProjectDocument, type QualityRecord } from '../../src/project/index.js';
import { keptFromFolder, keptFromPreserved, preservedFromFolder, readLilaFile, readProjectFolder, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { KEY_CARD_AUDIT, OVERBOOKING } from '../project/fixtures/risk-hotel.js';
import {
  AUDIT_DONE,
  entryOf,
  EXCLUDED_QUALITY,
  fileText,
  hotelArchive,
  nested,
  PHOTO,
  PHOTO_OBJECT,
  QUALITY_FILES,
  QUALITY_RECORDS,
  SWITCH_ENTRY,
  withField,
} from '../project/fixtures/quality-hotel.js';
import { RECEPTIONIST } from '../project/fixtures/hotel.js';
import { sha256 } from '../project/fixtures/attachments-hotel.js';
import { cardEntry, IDS, RELEASED, versionsHotel, versionsHotelLila } from '../project/fixtures/versions-hotel.js';

const AUDIT = QUALITY_RECORDS.find((r) => r.id === AUDIT_DONE)!;
const AUDIT_ENTRY = entryOf(AUDIT.type, AUDIT.id);

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-quality-')); });
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

type Files = Record<string, Uint8Array>;
async function filesUnder(root: string, prefix = ''): Promise<Files> {
  const out: Files = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(out, await filesUnder(root, `${prefix}${entry.name}/`));
    else if (entry.isFile()) out[`${prefix}${entry.name}`] = new Uint8Array(await readFile(join(root, prefix, entry.name)));
  }
  return out;
}
/** `archive` unzipped into the new folder `name`. */
async function folderOf(archive: Uint8Array, name = 'hotel'): Promise<string> {
  const root = join(dir, name);
  for (const [entry, bytes] of Object.entries(unzipSync(archive))) {
    await mkdir(dirname(join(root, entry)), { recursive: true });
    await writeFile(join(root, entry), bytes);
  }
  return root;
}
async function lilaOf(archive: Uint8Array, name = 'hotel.lila'): Promise<string> {
  await mkdir(dirname(join(dir, name)), { recursive: true });
  await writeFile(join(dir, name), archive);
  return join(dir, name);
}
const isFolder = (path: string): boolean => !path.endsWith('.lila');
const filesOf = async (path: string): Promise<Files> => (isFolder(path) ? filesUnder(path) : unzipSync(new Uint8Array(await readFile(path))));
const recordsIn = (files: Files): Record<string, string> =>
  Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('records/')).map(([name, bytes]) => [name, strFromU8(bytes, true)]));
const recordsOf = async (path: string): Promise<Record<string, string>> => recordsIn(await filesOf(path));
const latin = (files: Readonly<Record<string, string | Uint8Array>>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strFromU8(typeof content === 'string' ? strToU8(content) : content, true)]));

const put = (document: ProjectDocument, record: QualityRecord): ProjectDocument =>
  withQualityRecords(document, [...(document.qualityRecords ?? []).filter((r) => qualityRecordPath(r) !== qualityRecordPath(record)), record]);
const without = (document: ProjectDocument, id: string): ProjectDocument => withQualityRecords(document, (document.qualityRecords ?? []).filter((r) => r.id !== id));
const edited = (document: ProjectDocument): ProjectDocument =>
  withProcesses(document, processesOf(document).map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replace('</bpmn:definitions>', '<!-- edited --></bpmn:definitions>') } })));

/** Opens `from` and writes `change` of its document to `to`, as the engine's callers do. */
async function save(from: string, to: string, change: (document: ProjectDocument) => ProjectDocument): Promise<void> {
  if (isFolder(from)) {
    const read = await readProjectFolder(from);
    const document = change(read.document);
    if (to === from) await writeProjectFolder(to, document, {});
    else if (isFolder(to)) await mkdir(to).then(async () => writeProjectFolder(to, document, { saveAs: true, kept: keptFromFolder(from, read.kept) }));
    else await writeLilaFile(to, document, { saveAs: true, preserved: await preservedFromFolder(from, read.kept, document) });
    return;
  }
  const read = await readLilaFile(from);
  const document = change(read.document);
  if (to === from) await writeLilaFile(to, document, {});
  else if (isFolder(to)) await mkdir(to).then(async () => writeProjectFolder(to, document, { saveAs: true, kept: keptFromPreserved(read.preserved) }));
  else await writeLilaFile(to, document, { saveAs: true, preserved: read.preserved });
}

const PATHS = [
  ['.lila in place', 'hotel.lila', 'hotel.lila'],
  ['.lila → .lila', 'hotel.lila', 'copy.lila'],
  ['.lila → folder', 'hotel.lila', 'copy'],
  ['folder in place', 'hotel', 'hotel'],
  ['folder → folder', 'hotel', 'copy'],
  ['folder → .lila', 'hotel', 'copy.lila'],
] as const;

/** Beside the eight files: measurements, a hand-formatted record, an excluded one and foreign names. */
const OTHERS: Readonly<Record<string, string>> = {
  'records/kpi-observation/Bad.json': '{',
  'records/kpi-observation/k.json': '{"formatVersion":1,"type":"kpi-observation","id":"k","measurements":[{"date":"2026-10-31","value":1,"source":"manual"}]}',
  'records/quality-audit/notes.txt': 'n',
  'records/quality-audit/old/x.json': '{}',
  'records/quality-audit/bad.json': '{',
  'records/quality-action/hand.json': '{"id":"hand","type":"quality-action","kind":"corrective","state":"open","name":" By hand ","formatVersion":1,"x":[ ]}',
};

describe.each(PATHS)('%s', (_path, from, to) => {
  const source = async (archive: Uint8Array): Promise<string> => (isFolder(from) ? folderOf(archive, from) : lilaOf(archive, from));
  const open = async (): Promise<ProjectDocument> => (isFolder(to) ? (await readProjectFolder(join(dir, to))).document : (await readLilaFile(join(dir, to))).document);

  it('a change elsewhere leaves every file under records/ byte for byte', async () => {
    const all = { ...QUALITY_FILES, ...OTHERS };
    await save(await source(hotelArchive(all)), join(dir, to), edited);
    const files = await filesOf(join(dir, to));
    expect(recordsIn(files)).toEqual(latin(all));
    expect(Object.values(files).some((bytes) => strFromU8(bytes).includes('<!-- edited -->'))).toBe(true);
    const document = await open();
    expect(document.qualityRecords).toHaveLength(8);
    expect(document.quality).toEqual({ formatVersion: 1, enabled: true });
  });

  it('a record taken out is gone, one changed and one added are written, the switch is turned off; nothing else changes', async () => {
    const all = { ...QUALITY_FILES, ...OTHERS };
    const src = await source(hotelArchive(all));
    const before = await filesOf(src);
    const planned = QUALITY_RECORDS.find((r) => r.state === 'planned')!;
    const added = { ...AUDIT, id: 'new' };
    await save(src, join(dir, to), (d) => ({ ...put(put(without(d, AUDIT_DONE), { ...planned, state: 'cancelled' }), added), quality: { ...d.quality!, enabled: false } }));
    const expected: Record<string, string> = {
      ...all,
      [qualityRecordPath(planned)]: fileText({ ...planned, state: 'cancelled' }),
      [entryOf('quality-audit', 'new')]: fileText(added),
      [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }),
    };
    delete expected[AUDIT_ENTRY];
    const after = await filesOf(join(dir, to));
    expect(recordsIn(after)).toEqual(latin(expected));
    for (const name of Object.keys(before).filter((n) => n.startsWith('catalog/') || n.startsWith('processes/'))) expect(after[name], name).toEqual(before[name]);
  });

  it('quality records, versions with their frozen files and attachments together: every entry byte for byte, and taking out one kind leaves the others (#935, #1222, #1223)', async () => {
    const { files: versions } = await versionsHotel();
    const photo = strToU8('synthetic photo\n');
    const field = { file: `attachments/${sha256(photo)}.png`, name: 'form.png', mediaType: 'image/png', size: photo.length, sha256: sha256(photo) };
    const extra = {
      ...QUALITY_FILES,
      ...OTHERS,
      // The document that is evidence of a record.
      [`catalog/document/${PHOTO}.json`]: JSON.stringify({ ...PHOTO_OBJECT, attachment: field }),
      [field.file]: photo,
      'attachments/notes.txt': 'foreign',
    };
    const src = await source(await versionsHotelLila(extra));
    const tracked = async (path: string): Promise<Record<string, string>> =>
      Object.fromEntries(Object.entries(await filesOf(path)).filter(([name]) => /^(records|attachments|catalog)\//.test(name)).map(([name, bytes]) => [name, strFromU8(bytes, true)]));
    let held = await tracked(src);
    expect(held).toMatchObject(latin({ ...versions, ...extra }));

    const copy = join(dir, to);
    await save(src, copy, edited);
    expect(await tracked(copy)).toEqual(held);
    const document = await open();
    expect(document).toMatchObject({ formatVersion: 3, quality: { enabled: true } });
    expect(document.versions?.map((card) => card.id)).toEqual(IDS);
    expect(document.qualityRecords).toHaveLength(8);

    // In place from here, with the baseline a front end gives: `gone` disappear, and nothing else changes.
    const change = async (next: (d: ProjectDocument) => ProjectDocument, gone: readonly string[], changed: readonly string[] = []): Promise<void> => {
      const baseline = await open();
      await (isFolder(copy) ? writeProjectFolder : writeLilaFile)(copy, next(baseline), { baseline });
      const now = await tracked(copy);
      expect(Object.keys(held).filter((name) => !Object.hasOwn(now, name)).sort()).toEqual([...gone].sort());
      expect(Object.keys(now).filter((name) => now[name] !== held[name]).sort()).toEqual([...changed].sort());
      held = now;
    };
    const cards = (d: ProjectDocument, keep: (id: string) => boolean): ProjectDocument => ({ ...d, versions: d.versions!.filter((card) => keep(card.id)) });
    await change((d) => without(d, AUDIT_DONE), [AUDIT_ENTRY]);
    await change((d) => ({ ...d, versions: d.versions!.map((card) => (card.id === RELEASED ? { ...card, name: 'Renamed' } : card)) }), [], [cardEntry(RELEASED)]);
    await change((d) => cards(d, (id) => id !== RELEASED), Object.keys(versions).filter((name) => name.startsWith(`records/process-version/${RELEASED}`)));
    // The attachment of the evidence: the record that names the document keeps its bytes.
    const detached = (d: ProjectDocument): ProjectDocument => ({ ...d, catalog: d.catalog!.map((object) => (object.id === PHOTO ? PHOTO_OBJECT : object)) });
    await change(detached, [field.file], [`catalog/document/${PHOTO}.json`]);
    await change(({ quality: _off, ...d }) => cards(withQualityRecords(d, []), () => false), [
      ...Object.keys(QUALITY_FILES).filter((name) => name !== AUDIT_ENTRY),
      'records/quality-action/hand.json',
      ...Object.keys(versions).filter((name) => !name.startsWith(`records/process-version/${RELEASED}`)),
    ]);
    expect(Object.keys(held)).toEqual(expect.arrayContaining(['attachments/notes.txt', 'records/quality-audit/bad.json', 'records/quality-audit/notes.txt']));
  });

  it('without the four names no file for them appears', async () => {
    await save(await source(hotelArchive({})), join(dir, to), edited);
    expect(await recordsOf(join(dir, to))).toEqual({});
  });

  it('a record over an excluded file, or one no reader would load, is refused naming it; nothing is written', async () => {
    const src = await source(hotelArchive({ [AUDIT_ENTRY]: '{not json' }));
    const before = await filesOf(src);
    const large = { ...AUDIT, id: 'large', later: 'x'.repeat(1_048_576) };
    for (const [change, entry] of [
      [(d: ProjectDocument) => put(d, AUDIT), AUDIT_ENTRY],
      [(d: ProjectDocument) => put(d, large), entryOf('quality-audit', 'large')],
      [(d: ProjectDocument) => put(d, { ...AUDIT, id: 'bad', name: '' }), ''],
    ] as const) {
      await expect(save(src, join(dir, to), change)).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining(entry) as string });
      expect(await filesOf(src)).toEqual(before);
      if (to !== from) {
        expect(isFolder(to) ? await readdir(join(dir, to)) : await stat(join(dir, to)).catch(() => null)).toEqual(isFolder(to) ? [] : null);
        await rm(join(dir, to), { recursive: true, force: true });
      }
    }
  });
});

describe('the folder', () => {
  it('reads what the archive reads, and a save in place changes no file', async () => {
    const root = await folderOf(hotelArchive(QUALITY_FILES));
    const { document, problems, kept } = await readProjectFolder(root);
    expect(document.qualityRecords).toEqual(QUALITY_RECORDS);
    expect(document.quality).toEqual({ formatVersion: 1, enabled: true });
    expect(problems).toEqual([]);
    expect(kept.entries.filter(({ file }) => isQualityEntry(file))).toEqual([]);
    const before = await filesOf(root);
    const times = async () => Promise.all(Object.keys(QUALITY_FILES).map(async (name) => (await stat(join(root, name))).mtimeMs));
    const read = await times();
    await writeProjectFolder(root, document, {});
    const after = await filesOf(root);
    // The archive's manifest has the engine stamp, which a folder's does not.
    for (const files of [before, after]) delete files['lila-project.json'];
    expect(after).toEqual(before);
    expect(await times()).toEqual(read);
  });

  it.each(EXCLUDED_QUALITY)('%s: the text of the archive, and the file untouched by a save', async (_what, entry, content, detail) => {
    const archive = hotelArchive({ [entry]: content });
    const root = await folderOf(archive);
    const { document, problems } = await readProjectFolder(root);
    expect(document.qualityRecords).toBeUndefined();
    expect(problems).toEqual(decodeLila(archive).problems);
    if (detail !== null) expect(problems).toEqual([{ file: entry, message: `${detail} Not loaded; kept as is.` }]);
    await writeProjectFolder(root, edited(document), {});
    expect(await recordsOf(root)).toEqual(latin({ [entry]: content }));
  });

  it('a file of gigabytes is excluded without being read', async () => {
    const root = await folderOf(hotelArchive({ [AUDIT_ENTRY]: '{' }));
    await truncate(join(root, AUDIT_ENTRY), 3 * 1024 ** 3);
    expect((await readProjectFolder(root)).problems).toEqual([{ file: AUDIT_ENTRY, message: 'the file is larger than 1 MiB. Not loaded; kept as is.' }]);
  });

  it('a file changed outside since it was read is E-CAMBIO-EXTERNO, unless overwriting', async () => {
    const root = await folderOf(hotelArchive(QUALITY_FILES));
    const { document } = await readProjectFolder(root);
    const outside = fileText({ ...AUDIT, name: 'Somebody else' });
    await writeFile(join(root, AUDIT_ENTRY), outside);
    for (const next of [edited(document), without(document, AUDIT_DONE), put(document, { ...AUDIT, state: 'planned' })]) {
      await expect(writeProjectFolder(root, next, {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
      expect(await readFile(join(root, AUDIT_ENTRY), 'utf8')).toBe(outside);
    }
    await writeProjectFolder(root, document, { overwrite: true });
    expect(await recordsOf(root)).toEqual(latin(QUALITY_FILES));
  });

  it('a file added outside is never removed nor replaced without the notice, and an excluded one never replaced', async () => {
    const root = await folderOf(hotelArchive({ [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]! }));
    const { document } = await readProjectFolder(root);
    const late = join(root, AUDIT_ENTRY);
    await mkdir(dirname(late), { recursive: true });
    await writeFile(late, QUALITY_FILES[AUDIT_ENTRY]!);
    await writeProjectFolder(root, edited(document), {});
    await writeProjectFolder(root, document, { overwrite: true });
    expect(await readFile(late, 'utf8')).toBe(QUALITY_FILES[AUDIT_ENTRY]);
    const other = put(document, { ...AUDIT, state: 'planned' });
    await expect(writeProjectFolder(root, other, {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await writeFile(late, '<<<<<<< HEAD\n');
    await expect(writeProjectFolder(root, other, { overwrite: true })).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining(AUDIT_ENTRY) as string });
    expect(await readFile(late, 'utf8')).toBe('<<<<<<< HEAD\n');
  });

  it('a record saved in this session and then taken out is removed', async () => {
    const root = await folderOf(hotelArchive({}));
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, { ...put(document, AUDIT), quality: { formatVersion: 1, enabled: true } }, {});
    expect(await recordsOf(root)).toEqual(latin({ [AUDIT_ENTRY]: fileText(AUDIT), [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]! }));
    await writeProjectFolder(root, document, {});
    expect(await recordsOf(root)).toEqual({});
  });

  it('a large file that fits only as it was written stays, and is refused once changed', async () => {
    const content = withField(AUDIT, `[${'1,'.repeat(400_000)}1]`);
    const root = await folderOf(hotelArchive({ [AUDIT_ENTRY]: content }));
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, edited(document), {});
    await expect(writeProjectFolder(root, put(document, { ...document.qualityRecords![0]!, state: 'planned' }), {})).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining('1 MiB') as string });
    expect(await readFile(join(root, AUDIT_ENTRY), 'utf8')).toBe(content);
  });

  it('a symlink is reported and never followed, inside a record folder, as one, as the switch and as records/', async () => {
    const elsewhere = join(dir, 'elsewhere.json');
    await writeFile(elsewhere, QUALITY_FILES[AUDIT_ENTRY]!);
    const inside = await folderOf(hotelArchive({ 'records/quality-audit/notes.txt': 'n' }), 'inside');
    await symlink(elsewhere, join(inside, AUDIT_ENTRY));
    await symlink(elsewhere, join(inside, SWITCH_ENTRY));
    const whole = await folderOf(hotelArchive({ 'records/x': 'x' }), 'whole');
    await symlink(join(await folderOf(hotelArchive(QUALITY_FILES), 'other'), 'records/quality-audit'), join(whole, 'records/quality-audit'));
    const top = await folderOf(hotelArchive({}), 'top');
    await symlink(join(dir, 'other/records'), join(top, 'records'));
    for (const [root, reported] of [[inside, [AUDIT_ENTRY, SWITCH_ENTRY]], [whole, ['records/quality-audit']], [top, ['records']]] as const) {
      const { document, problems } = await readProjectFolder(root);
      expect(document.qualityRecords).toBeUndefined();
      expect(document.quality).toBeUndefined();
      expect(problems.map((p) => p.file)).toEqual(reported);
      await writeProjectFolder(root, edited(document), {});
      await expect(writeProjectFolder(root, put(document, { ...AUDIT, state: 'planned' }), { overwrite: true })).rejects.toThrow();
    }
    expect(await readFile(elsewhere, 'utf8')).toBe(QUALITY_FILES[AUDIT_ENTRY]);
    expect(await recordsOf(join(dir, 'other'))).toEqual(latin(QUALITY_FILES));
  });

  it('a folder where the switch or a record would be is not a file of them', async () => {
    const root = await folderOf(hotelArchive({ 'records/quality.json/x.txt': 'x', [`${AUDIT_ENTRY}/x.txt`]: 'x' }));
    const { document, problems } = await readProjectFolder(root);
    expect([document.quality, document.qualityRecords, problems]).toEqual([undefined, undefined, []]);
    await expect(writeProjectFolder(root, put(document, AUDIT), {})).rejects.toMatchObject({ code: 'E-DESTINO-INVALIDO' });
  });

  it.skipIf(process.getuid?.() === 0)('a file or a folder that cannot be opened is explained, and never stops the opening', async () => {
    const root = await folderOf(hotelArchive(QUALITY_FILES));
    await chmod(join(root, AUDIT_ENTRY), 0o000);
    await chmod(join(root, 'records/quality-action'), 0o000);
    const { document, problems } = await readProjectFolder(root);
    await chmod(join(root, 'records/quality-action'), 0o755);
    await chmod(join(root, AUDIT_ENTRY), 0o644);
    expect(problems.map((p) => p.file).sort()).toEqual(['records/quality-action', AUDIT_ENTRY]);
    expect(document.qualityRecords).toHaveLength(3);
  });

  it('files added by hand to a version 1 folder make it version 3, kept by the save that moves its files', async () => {
    const root = join(dir, 'v1');
    await mkdir(root);
    await writeProjectFolder(root, { version: 1, id: 'p', name: 'P', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] }, {});
    for (const [name, text] of Object.entries(QUALITY_FILES)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), text);
    }
    const { document } = await readProjectFolder(root);
    expect(document).toMatchObject({ formatVersion: 3, quality: { enabled: true } });
    await writeProjectFolder(root, document, {});
    expect(await recordsOf(root)).toEqual(latin(QUALITY_FILES));
    expect(JSON.parse(await readFile(join(root, 'lila-project.json'), 'utf8'))).toMatchObject({ version: 3 });
    expect((await readProjectFolder(root)).document.qualityRecords).toEqual(QUALITY_RECORDS);
  });

  it('a copy to a folder of a record and a kept entry whose names differ only in letter case is refused', async () => {
    const src = await lilaOf(hotelArchive({ ...QUALITY_FILES, [AUDIT_ENTRY.replace('quality-audit/', 'Quality-Audit/')]: '{}' }));
    await expect(save(src, join(dir, 'copy'), (d) => d)).rejects.toMatchObject({ code: 'LILA-NAME-CLASH' });
  });

  it.skipIf(process.platform !== 'linux')('records/Quality-Audit/ is not a record folder', async () => {
    const root = await folderOf(hotelArchive(QUALITY_FILES));
    await rename(join(root, 'records/quality-audit'), join(root, 'records/Quality-Audit'));
    const { document, problems } = await readProjectFolder(root);
    expect(problems).toEqual([]);
    expect(document.qualityRecords!.map((r) => r.type)).not.toContain('quality-audit');
  });
});

describe('the lila commands', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => { out.push(String(text)); return true; });
  });
  const run = async (...args: string[]): Promise<number> => { out = []; return main(args); };
  /** The hotel with `records`, a KPI and a removable role. */
  const hotel = (records: Readonly<Record<string, string>>): Uint8Array => {
    const entries = unzipSync(hotelArchive(records));
    entries['catalog/kpi/kpi-a.json'] = strToU8(fileText({ type: 'kpi', id: 'kpi-a', name: 'Late arrivals', revision: 1, unit: '%' }));
    entries['catalog/role/role-spare.json'] = strToU8(fileText({ type: 'role', id: 'role-spare', name: 'Spare', revision: 1 }));
    return zipSync(entries);
  };

  it('every one that writes keeps the four names byte for byte', async () => {
    const all: Record<string, string> = { ...QUALITY_FILES, 'records/quality-audit/bad.json': '{', 'records/quality-action/hand.json': OTHERS['records/quality-action/hand.json']! };
    const file = await lilaOf(hotel(all));
    const at = (name: string): string => join(dir, name);
    const make = async (name: string, value: unknown): Promise<string> => { await writeFile(at(name), JSON.stringify(value)); return at(name); };
    const patch = await make('patch.json', [{ op: 'replace', path: '/resources/receptionist/capacity', value: 3 }]);
    const ops = await make('ops.json', [{ op: 'rename', id: 'Task_Verify', name: 'Verify' }]);
    const outline = fileURLToPath(new URL('../../../../examples/outline/credit-application.json', import.meta.url));
    const bpmn = fileURLToPath(new URL('../../../../examples/pedido/model.bpmn', import.meta.url));
    expect(await run('scenario', 'template', file, 'as-is', '--process', 'check-in', '--out', at('scenario.xlsx'))).toBe(0);
    await writeFile(at('catalog.csv'), 'id,name\n,Pool bar\n');
    let last = await readFile(file);
    for (const args of [
      ['process', 'annotate', file, 'Task_Verify', '--process', 'check-in', '--documentation', 'Checks the booking.'],
      ['process', 'edit', '-p', file, '--ops', ops, '--process', 'check-in'],
      ['process', 'create', '--outline', outline, '-p', file],
      ['process', 'import', '-p', file, '--bpmn', bpmn, '--name', 'Imported'],
      ['process', 'attribute', 'define', file, '--name', 'SLA', '--type', 'number', '--applies-to', 'task', '--process', 'check-in'],
      ['catalog', 'import', file, at('catalog.csv'), '--type', 'unit'],
      ['scenario', 'patch', file, 'as-is', '--process', 'check-in', '--patch', patch],
      ['scenario', 'import', file, 'as-is', at('scenario.xlsx'), '--process', 'check-in'],
      ['scenario', 'rename', file, 'to-be', '--name', 'Later', '--process', 'check-in'],
      ['run', file, 'as-is', '--process', 'check-in', '--replications', '1', '--save'],
      ['scenario', 'delete', file, 'to-be', '--process', 'check-in'],
      ['catalog', 'create', file, '--type', 'unit', '--name', 'Spa'],
      ['catalog', 'update', file, RECEPTIONIST, '--base-revision', '1', '--name', 'Front desk clerk'],
      ['catalog', 'adopt', file, 'rol-legacy', '--type', 'role'],
      ['catalog', 'assess', file, OVERBOOKING, '--base-revision', '1', '--inherent', '3,3'],
      ['catalog', 'delete', file, KEY_CARD_AUDIT],
      // PHOTO is evidence, and `bad.json` could name anything (RM-10 § 5.3).
      ['catalog', 'delete', file, PHOTO, '--drop-evidence'],
      ['catalog', 'delete', file, 'role-spare'],
      ['kpi', 'measure', file, 'kpi-a', '--date', '2026-11-30', '--value', '4', '--source', 'manual'],
      ['kpi', 'export', file, '--out', at('kpi.csv')],
      ['kpi', 'unmeasure', file, 'kpi-a', '--date', '2026-11-30'],
      ['kpi', 'import', file, at('kpi.csv')],
      ['process', 'rename', file, 'check-in', '--name', 'Arrival'],
      ['process', 'delete', file, 'check-in'],
    ]) {
      const code = await run(...args);
      expect(code, `${args.join(' ')}: ${out.join('\n')}`).toBe(0);
      const now = await readFile(file);
      expect(now.equals(last), `${args.join(' ')} wrote nothing`).toBe(args[1] === 'export');
      last = now;
      const written = Object.fromEntries(Object.entries(await recordsOf(file)).filter(([name]) => name.startsWith('records/quality')));
      expect(written, args.join(' ')).toEqual(latin(all));
    }
    expect((await readLilaFile(file)).document.qualityRecords).toHaveLength(8);
  }, 120_000);

  it('every one that reads says the same with the records, on or off, as without them', async () => {
    const off = { ...QUALITY_FILES, [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }) };
    const seen: Record<string, Record<string, string>> = {};
    for (const [kind, records] of [['none', {}], ['on', QUALITY_FILES], ['off', off]] as const) {
      const file = await lilaOf(hotel(records), `${kind}/hotel.lila`);
      const to = (name: string): string => join(dir, kind, name);
      const answers: Record<string, string> = {};
      for (const [args, written] of [
        [['validate', file, '--process', 'check-in', '--json']],
        [['project', 'show', file, '--json']],
        [['export', 'doc', file, '--process', 'check-in', '--out', to('p.html')], 'p.html'],
        [['export', 'doc', file, '--process', 'check-in', '--out', to('p.docx')], 'p.docx'],
        [['export', 'manual', file, '--out', to('m.html')], 'm.html'],
        [['export', 'manual', file, '--out', to('m.docx')], 'm.docx'],
        [['export', 'risk-report', file, '--out', to('r.html')], 'r.html'],
        [['export', 'risk-report', file, '--out', to('r.docx')], 'r.docx'],
        [['process', 'raci', file, '--process', 'check-in', '--csv']],
        [['process', 'elements', file, '--json']],
        [['catalog', 'list', file, '--json']],
        [['catalog', 'usages', file, '--json']],
        [['catalog', 'export', file, '--out', to('c.xlsx')], 'c.xlsx'],
        [['risk', 'heatmap', file, '--json']],
        [['risk', 'matrix', file, '--csv']],
        [['risk', 'register', file, '--xlsx', to('risk.xlsx')], 'risk.xlsx'],
        [['insights', 'process', file, '--process', 'check-in', '--json']],
        [['insights', 'object', file, '--id', 'control-h0d41lyr3c0n', '--json']],
        [['insights', 'object', file, '--id', RECEPTIONIST, '--json']],
        [['insights', 'summary', file, '--json', '--xlsx', to('s.xlsx')], 's.xlsx'],
        [['insights', 'sipoc', file, '--process', 'check-in', '--json']],
        [['insights', 'impact', file, '--id', RECEPTIONIST, '--json']],
        [['kpi', 'status', file, '--today', '2026-12-31', '--json']],
        [['kpi', 'export', file, '--out', to('k.xlsx')], 'k.xlsx'],
        [['process', 'delete', file, 'check-in', '--dry-run', '--json']],
      ] as [string[], string?][]) {
        const code = await run(...args);
        const what = args.filter((arg) => !arg.startsWith(dir)).join(' ') + (written ?? '');
        answers[what] = `${code}\n${out.join('\n').replaceAll(join(dir, kind), '.')}`;
        if (written !== undefined) answers[`${what} file`] = Buffer.from(await readFile(to(written))).toString('base64');
      }
      const { document } = await readLilaFile(file);
      answers.usageIndex = JSON.stringify(usageIndex(document));
      seen[kind] = answers;
    }
    // § 10: `catalogWarnings` may differ, by the warnings of § 9.1 and nothing else.
    const validate = 'validate --process check-in --json';
    const report = JSON.parse(seen.on![validate]!.slice(2)) as { catalogWarnings: { code: string }[] };
    const others = report.catalogWarnings.filter((w) => !w.code.startsWith('W-REGISTRO-'));
    expect(report.catalogWarnings).toHaveLength(others.length + 4);
    seen.on![validate] = `0\n${JSON.stringify({ ...report, catalogWarnings: others }, null, 2)}`;
    // § 10: so may the answer of a delete, by its numbers and their line (§ 5.3), with the switch off too.
    const deletion = 'process delete check-in --dry-run --json';
    for (const [kind, answers] of Object.entries(seen)) {
      // Every kind is written again with `notes` last, so the rest compares as it is.
      const { qualityUses, notes, ...rest } = JSON.parse(answers[deletion]!.slice(2)) as { qualityUses?: number; notes: string[] };
      const lines = notes.filter((note) => note !== 'Named by 1 quality record.');
      expect([qualityUses, notes.length - lines.length], kind).toEqual(kind === 'none' ? [undefined, 0] : [1, 1]);
      answers[deletion] = `0\n${JSON.stringify({ ...rest, notes: lines }, null, 2)}`;
    }
    for (const [what, answer] of Object.entries(seen.none!)) {
      expect(seen.on![what] === answer, `${what}, on`).toBe(true);
      expect(seen.off![what] === answer, `${what}, off`).toBe(true);
      if (what !== 'usageIndex' && !what.endsWith(' file')) expect(answer.slice(0, 2), `${what}: ${answer.slice(0, 300)}`).toBe('0\n');
    }
  }, 120_000);
});

it('an archive without the four names is written as it was, a deep file elsewhere included', () => {
  const archive = encodeLila(decodeLila(hotelArchive({})));
  expect(Object.keys(unzipSync(archive)).some((name) => name.startsWith('records/'))).toBe(false);
  expect(encodeLila(decodeLila(archive))).toEqual(archive);
  expect(decodeLila(hotelArchive({ 'records/other/deep.json': nested(5000) })).problems).toBeUndefined();
});
