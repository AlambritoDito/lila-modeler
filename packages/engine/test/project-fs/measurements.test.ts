/**
 * KPI measurement files on disk (#959, RM-05 §§ 2, 9.1, 10): every save path of RM-04 § 9.1 with
 * loaded, excluded and foreign files under `records/`; the folder writer's own rules; and the `lila`
 * commands. The archive half: `project/measurements.test.ts`. The MCP tools and the desktop have
 * theirs in `packages/mcp/test/measurements-round-trip.test.ts` and `apps/desktop/src/keptEntries.test.ts`.
 */
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBpmn } from '../../src/bpmn/index.js';
import { main } from '../../src/cli.js';
import { defaultScenario, decodeLilaArchive, encodeLila, lintCatalog, processesOf, withMeasurements, withProcesses } from '../../src/project/index.js';
import type { Measurement, ProjectDocument } from '../../src/project/index.js';
import { keptFromFolder, keptFromPreserved, preservedFromFolder, readLilaFile, readProjectFolder, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { CHECK_IN_TIME, GUEST_SATISFACTION } from '../project/fixtures/kpi-hotel.js';
import { CHECK_IN, EXCLUDED, hotelWith, measuredHotel, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-measurements-')); });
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
  await writeFile(join(dir, name), archive);
  return join(dir, name);
}
const records = (files: Files): Files => Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('records/')));
const isFolder = (path: string): boolean => !path.endsWith('.lila');
const filesOf = async (path: string): Promise<Files> => (isFolder(path) ? filesUnder(path) : unzipSync(new Uint8Array(await readFile(path))));

const measurement = (date: string, value: number, more: Partial<Measurement> = {}): Measurement => ({ date, value, source: 'manual', ...more });
/** `document` with `measurements` as the list of the KPI `id`. */
function withList(document: ProjectDocument, id: string, measurements: readonly Measurement[]): ProjectDocument {
  const old = document.measurements?.find((f) => f.id === id);
  return withMeasurements(document, [
    ...(document.measurements ?? []).filter((f) => f.id !== id),
    { formatVersion: 1, type: 'kpi-observation', ...old, id, measurements },
  ]);
}
const renamed = (document: ProjectDocument): ProjectDocument =>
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

describe.each(PATHS)('%s', (_path, from, to) => {
  const source = async (archive: Uint8Array): Promise<string> => (isFolder(from) ? folderOf(archive, from) : lilaOf(archive, from));

  it('a change elsewhere leaves every file under records/ byte for byte', async () => {
    const extra = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{', 'records/review/r.json': '{}', 'records/kpi-observation/old/x.json': TIME };
    const src = await source(await hotelWith(extra));
    await save(src, join(dir, to), renamed);
    const files = await filesOf(join(dir, to));
    expect(records(files)).toEqual(Object.fromEntries(Object.entries(extra).map(([name, text]) => [name, strToU8(text)])));
    expect(Object.values(files).some((bytes) => strFromU8(bytes).includes('<!-- edited -->'))).toBe(true);
    const { document } = isFolder(to) ? await readProjectFolder(join(dir, to)) : await readLilaFile(join(dir, to));
    expect(document.measurements!.map((f) => [f.id, f.measurements.length])).toEqual([[GUEST_SATISFACTION, 2], [CHECK_IN_TIME, 3]]);
  });

  it('a new measurement adds its line and touches no other file', async () => {
    const src = await source(await measuredHotel());
    await save(src, join(dir, to), (d) => withList(d, CHECK_IN_TIME, [...d.measurements!.find((f) => f.id === CHECK_IN_TIME)!.measurements, measurement('2026-12-31', 4.1)]));
    const files = await filesOf(join(dir, to));
    const lines = strFromU8(files[TIME_ENTRY]!).split('\n');
    expect(lines.filter((line) => !TIME.split('\n').includes(line))).toEqual(['    {"date":"2026-12-31","value":4.1,"source":"manual"},']);
    expect(strFromU8(files[SATISFACTION_ENTRY]!)).toBe(SATISFACTION);
  });

  it('an emptied list leaves no file', async () => {
    const src = await source(await measuredHotel());
    await save(src, join(dir, to), (d) => withList(d, CHECK_IN_TIME, []));
    expect(Object.keys(records(await filesOf(join(dir, to))))).toEqual([SATISFACTION_ENTRY]);
  });

  it.each(EXCLUDED)('%s: explained and kept', async (_what, entry, content, text) => {
    const bytes = typeof content === 'string' ? strToU8(content) : content;
    const src = await source(await hotelWith({ [entry]: content }));
    await save(src, join(dir, to), renamed);
    expect(records(await filesOf(join(dir, to)))).toEqual({ [entry]: bytes });
    const { document, problems } = isFolder(to) ? await readProjectFolder(join(dir, to)) : await readLilaFile(join(dir, to));
    expect(document.measurements).toBeUndefined();
    const message = problems.find((p) => p.file === entry)!.message;
    if (text === '…') expect(message).toMatch(/. Not loaded; kept as is\.$/);
    else expect(message).toBe(text);
  });

  it('measurements of a KPI whose file was excluded are refused, naming it; nothing is written', async () => {
    const src = await source(await hotelWith({ [TIME_ENTRY]: '{not json' }));
    const before = await filesOf(src);
    for (const list of [[measurement('2026-12-31', 4)], []]) {
      await expect(save(src, join(dir, to), (d) => withList(d, CHECK_IN_TIME, list))).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining(TIME_ENTRY) as string });
      expect(await filesOf(src)).toEqual(before);
      if (to !== from) {
        expect(isFolder(to) ? await readdir(join(dir, to)) : await stat(join(dir, to)).catch(() => null)).toEqual(isFolder(to) ? [] : null);
        await rm(join(dir, to), { recursive: true, force: true });
      }
    }
  });
});

describe('the folder', () => {
  it('reads what the archive reads', async () => {
    const archive = await measuredHotel();
    const { document, problems } = await readProjectFolder(await folderOf(archive));
    const decoded = decodeLilaArchive(archive).document;
    expect(document.measurements).toEqual(decoded.measurements);
    expect(problems.map((p) => p.file).sort()).toEqual((decoded.problems ?? []).map((p) => p.file).sort());
  });

  it('never replaces a file it did not read: excluded even with overwrite; one that appeared, only with it', async () => {
    const root = await folderOf(await hotelWith({}));
    const { document } = await readProjectFolder(root);
    const next = withList(document, CHECK_IN_TIME, [measurement('2026-12-31', 4)]);
    const file = join(root, TIME_ENTRY);
    await mkdir(dirname(file), { recursive: true });

    await writeFile(file, '<<<<<<< HEAD\n');
    await expect(writeProjectFolder(root, next, { overwrite: true })).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining(TIME_ENTRY) as string });
    expect(await readFile(file, 'utf8')).toBe('<<<<<<< HEAD\n');

    await writeFile(file, TIME);
    await expect(writeProjectFolder(root, next, {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await readFile(file, 'utf8')).toBe(TIME);
    // Without a list for that KPI the file is someone else's, and stays.
    await writeProjectFolder(root, renamed(document), { overwrite: true });
    expect(await readFile(file, 'utf8')).toBe(TIME);
    await writeProjectFolder(root, next, { overwrite: true });
    expect((await readProjectFolder(root)).document.measurements![0]!.measurements).toEqual([measurement('2026-12-31', 4)]);
  });

  it('a file changed outside since it was read is E-CAMBIO-EXTERNO; one nobody edited here is not written', async () => {
    const root = await folderOf(await measuredHotel());
    const { document } = await readProjectFolder(root);
    const file = join(root, TIME_ENTRY);
    const outside = TIME.replace('4.6', '4.7');
    await writeFile(file, outside);
    await expect(writeProjectFolder(root, withList(document, CHECK_IN_TIME, [measurement('2026-12-31', 4)]), {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await expect(writeProjectFolder(root, withList(document, CHECK_IN_TIME, []), {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await expect(writeProjectFolder(root, renamed(document), {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await readFile(file, 'utf8')).toBe(outside);
  });

  it('a file that became unreadable is not replaced without the notice', async () => {
    const root = await folderOf(await measuredHotel());
    const { document } = await readProjectFolder(root);
    await writeFile(join(root, TIME_ENTRY), '{half');
    await expect(writeProjectFolder(root, withList(document, CHECK_IN_TIME, [measurement('2026-12-31', 4)]), {})).rejects.toThrow();
    expect(await readFile(join(root, TIME_ENTRY), 'utf8')).toBe('{half');
  });

  it('deletes only the file of a list the document no longer has', async () => {
    const root = await folderOf(await measuredHotel());
    const { document } = await readProjectFolder(root);
    await writeFile(join(root, 'records/kpi-observation/late.json'), '{}');
    await writeProjectFolder(root, withMeasurements(document, document.measurements!.filter((f) => f.id !== CHECK_IN_TIME)), {});
    expect(Object.keys(records(await filesUnder(root))).sort()).toEqual([SATISFACTION_ENTRY, 'records/kpi-observation/late.json']);
  });

  it('a name that only differs in letter case is excluded and never written over', async () => {
    const root = await folderOf(await hotelWith({}));
    await mkdir(join(root, 'records/kpi-observation'), { recursive: true });
    await writeFile(join(root, 'records/kpi-observation/CONSTRUCTOR.json'), SATISFACTION);
    const { document, problems } = await readProjectFolder(root);
    expect(problems.some((p) => p.file === 'records/kpi-observation/CONSTRUCTOR.json')).toBe(true);
    const next = withList(document, GUEST_SATISFACTION, [measurement('2026-12-31', 90)]);
    // On a case-sensitive disk the two are different files and both stay.
    const caseless = await stat(join(root, SATISFACTION_ENTRY)).then(() => true, () => false);
    if (caseless) await expect(writeProjectFolder(root, next, { overwrite: true })).rejects.toMatchObject({ code: 'E-DOCUMENTO' });
    else await writeProjectFolder(root, next, {});
    expect(await readFile(join(root, 'records/kpi-observation/CONSTRUCTOR.json'), 'utf8')).toBe(SATISFACTION);
  });

  it('a symlinked records/ is reported, never followed nor written through', async () => {
    const root = await folderOf(await measuredHotel());
    await rename(join(root, 'records'), join(dir, 'elsewhere'));
    await symlink(join(dir, 'elsewhere'), join(root, 'records'));
    const { document, problems } = await readProjectFolder(root);
    expect(document.measurements).toBeUndefined();
    expect(problems.some((p) => p.file.startsWith('records'))).toBe(true);
    await writeProjectFolder(root, renamed(document), {});
    await expect(writeProjectFolder(root, withList(document, CHECK_IN_TIME, [measurement('2026-12-31', 4)]), {})).rejects.toThrow();
    expect(await readFile(join(dir, 'elsewhere/kpi-observation', `${CHECK_IN_TIME}.json`), 'utf8')).toBe(TIME);
  });

  it.skipIf(process.getuid?.() === 0)('a file that cannot be opened is explained and never written over', async () => {
    const root = await folderOf(await measuredHotel());
    const file = join(root, TIME_ENTRY);
    await chmod(file, 0o000);
    const { document, problems } = await readProjectFolder(root);
    expect(problems.find((p) => p.file === TIME_ENTRY)?.message).toMatch(/Not loaded; kept as is\.$/);
    await expect(writeProjectFolder(root, withList(document, CHECK_IN_TIME, [measurement('2026-12-31', 4)]), { overwrite: true })).rejects.toMatchObject({ code: 'E-DOCUMENTO' });
    await chmod(file, 0o644);
    expect(await readFile(file, 'utf8')).toBe(TIME);
  });

  it('measurements found in a version 1 folder make it version 3, kept by the save that moves its files', async () => {
    const root = join(dir, 'v1');
    await mkdir(root);
    const v1: ProjectDocument = {
      version: 1, id: 'p', name: 'P', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [],
    };
    await writeProjectFolder(root, v1, {});
    await mkdir(join(root, 'records/kpi-observation'), { recursive: true });
    await writeFile(join(root, SATISFACTION_ENTRY), SATISFACTION);
    const { document } = await readProjectFolder(root);
    expect(document).toMatchObject({ formatVersion: 3, measurements: [{ id: GUEST_SATISFACTION }] });
    await writeProjectFolder(root, document, {});
    expect(await readFile(join(root, SATISFACTION_ENTRY), 'utf8')).toBe(SATISFACTION);
    expect((await readProjectFolder(root)).document.measurements).toEqual(document.measurements);
  });

  it('a loaded file is part of the document, not a kept entry', async () => {
    const root = await folderOf(await hotelWith({ [TIME_ENTRY]: TIME, 'records/review/r.json': '{}' }));
    const { kept } = await readProjectFolder(root);
    expect(kept.entries.map((e) => e.file).filter((n) => n.startsWith('records/'))).toEqual(['records/review/r.json']);
    expect(kept.objects.has(TIME_ENTRY)).toBe(true);
  });
});

describe('the lila commands', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  });
  const run = async (...args: string[]): Promise<number> => { out = []; return main(args); };

  it('every writing command keeps every file under records/, deleting the measured process included', async () => {
    const extra = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{' };
    const { document, preserved } = decodeLilaArchive(await hotelWith(extra));
    const processes = await Promise.all(processesOf(document).map(async (p) => {
      if (p.slug !== 'check-in') return p;
      const { ir } = await parseBpmn(p.model.xml);
      return { ...p, scenarios: { 'as-is.scenario.json': { ...defaultScenario(ir), name: 'AS-IS' }, 'to-be.scenario.json': { ...defaultScenario(ir), name: 'TO-BE' } } };
    }));
    const file = await lilaOf(encodeLila(withProcesses(document, processes), preserved));
    const expected = Object.fromEntries(Object.entries(extra).map(([name, text]) => [name, strToU8(text)]));
    const put = async (name: string, text: string): Promise<string> => { await writeFile(join(dir, name), text); return join(dir, name); };
    const patch = await put('patch.json', JSON.stringify([{ op: 'replace', path: '/run/replications', value: 2 }]));
    const ops = await put('ops.json', JSON.stringify([{ op: 'rename', id: 'Task_Verify', name: 'Verify' }]));
    const outline = fileURLToPath(new URL('../../../../examples/outline/credit-application.json', import.meta.url));
    let last = strFromU8(new Uint8Array(await readFile(file)), true);
    for (const args of [
      ['process', 'annotate', file, 'Task_Verify', '--process', 'check-in', '--documentation', 'Checks the booking.'],
      ['process', 'edit', '-p', file, '--ops', ops, '--process', 'check-in'],
      ['process', 'create', '--outline', outline, '-p', file],
      ['scenario', 'patch', file, 'as-is', '--process', 'check-in', '--patch', patch],
      ['scenario', 'rename', file, 'to-be', '--name', 'Today', '--process', 'check-in'],
      ['run', file, 'as-is', '--process', 'check-in', '--replications', '1', '--save'],
      ['catalog', 'create', file, '--type', 'unit', '--name', 'Spa'],
      ['catalog', 'update', file, CHECK_IN_TIME, '--base-revision', '1', '--name', 'Minutes to check in'],
      ['process', 'rename', file, 'check-in', '--name', 'Arrival'],
      ['process', 'delete', file, 'check-in'],
    ]) {
      const code = await run(...args);
      expect(code, `${args.slice(0, 2).join(' ')}: ${out.join('\n')}`).toBe(0);
      const now = strFromU8(new Uint8Array(await readFile(file)), true);
      expect(now, args.join(' ')).not.toBe(last);
      last = now;
      expect(records(await filesOf(file)), args.join(' ')).toEqual(expected);
    }
    const after = (await readLilaFile(file)).document;
    expect(processesOf(after).some((p) => p.id === CHECK_IN)).toBe(false);
    expect((await lintCatalog(after)).filter((w) => w.code === 'W-MEDICION-AMBITO')).toHaveLength(1);
  }, 120_000);

  it('catalog delete refuses a KPI with measurements, in the reader\'s language, and writes nothing', async () => {
    const file = await lilaOf(await measuredHotel());
    const before = await readFile(file);
    expect(await run('--lang', 'es', 'catalog', 'delete', file, GUEST_SATISFACTION, '--type', 'kpi')).toBe(1);
    expect(out.join('\n')).toContain('kpi/constructor tiene mediciones (2)');
    expect(await readFile(file)).toEqual(before);
    const broken = await lilaOf(await hotelWith({ [SATISFACTION_ENTRY]: '{' }), 'broken.lila');
    expect(await run('catalog', 'delete', broken, GUEST_SATISFACTION, '--type', 'kpi')).toBe(1);
    expect(out.join('\n')).toContain(SATISFACTION_ENTRY);
  });

  it('validate lists for each process what the whole repository\'s lint says of its measurements, a broken model elsewhere or not', async () => {
    const twice = TIME.replace('\n  ]', `,\n    {"process":"${CHECK_IN}","element":"Task_Gone","date":"2026-11-30","value":1,"source":"manual"},\n    {"process":"process-gone","date":"2026-11-30","value":1,"source":"manual"}\n  ]`);
    const archive = await hotelWith({ [TIME_ENTRY]: twice, [SATISFACTION_ENTRY]: SATISFACTION });
    const { document } = decodeLilaArchive(archive);
    const whole = (await lintCatalog(document)).filter((w) => w.code.startsWith('W-MEDICION'));
    expect(whole.map((w) => w.code)).toEqual(['W-MEDICION-AMBITO', 'W-MEDICION-AMBITO']);
    const file = await lilaOf(archive);
    const listed = async (path: string, slug: string): Promise<unknown[]> => {
      await run('validate', path, '--process', slug, '--json');
      return (JSON.parse(out.join('\n')) as { catalogWarnings: { code: string }[] }).catalogWarnings.filter((w) => w.code.startsWith('W-MEDICION'));
    };
    const slugs = processesOf(document).map((p) => p.slug);
    expect(slugs.length).toBeGreaterThan(1);
    for (const slug of slugs) expect(await listed(file, slug), slug).toEqual(whole);

    const entries = unzipSync(archive);
    entries['processes/check-in/model.bpmn'] = strToU8('<not');
    const broken = await lilaOf(zipSync(entries), 'broken.lila');
    // The element cannot be looked for any more; the process that does not exist still is.
    for (const slug of slugs.filter((s) => s !== 'check-in')) expect(await listed(broken, slug), slug).toEqual(whole.filter((w) => 'process' in w && w.process === 'process-gone'));
  }, 60_000);
});
