/**
 * The cards of saved versions on disk (#1222, RM-09 §§ 2.1, 2.4; RM-04 § 9.1): the folder reader and
 * writer and every copy between a folder and a `.lila`. The archive half: `project/versions.test.ts`.
 */
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeLila, localizedReason, processesOf, readVersion, withProcesses, type ProjectDocument } from '../../src/project/index.js';
import { folderVersionReader, writeProjectFolderScenario, keptFromFolder, keptFromPreserved, openLilaProcess, writeLilaProject, preservedFromFolder, readLilaFile, readProjectFolder, readQuietly, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { openExportSource, openReadableProject } from '../../src/project-fs/input.js';
import { ARCHIVED, cardEntry, contentOf, filesWithout, ODD, ODD_FILES, withOddVersion, frozenEntry, GONE, IDS, overBoundsCards, RELEASED, versionsHotel, versionsHotelLila, type VersionsHotel } from '../project/fixtures/versions-hotel.js';

const hotel: VersionsHotel = await versionsHotel();
const archive = await versionsHotelLila();

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-versions-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Files = Record<string, string>;
async function filesUnder(root: string, prefix = ''): Promise<Files> {
  const out: Files = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(out, await filesUnder(root, `${prefix}${entry.name}/`));
    else if (entry.isFile()) out[`${prefix}${entry.name}`] = await readFile(join(root, prefix, entry.name), 'utf8');
  }
  return out;
}
async function put(root: string, name: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(join(root, name)), { recursive: true });
  await writeFile(join(root, name), content);
}
/** `bytes` unzipped into the new folder `name`. */
async function folderOf(bytes: Uint8Array = archive, name = 'hotel'): Promise<string> {
  const root = join(dir, name);
  for (const [entry, content] of Object.entries(unzipSync(bytes))) await put(root, entry, content);
  return root;
}
async function lilaOf(bytes: Uint8Array = archive): Promise<string> {
  const file = join(dir, 'hotel.lila');
  await writeFile(file, bytes);
  return file;
}
const filesOf = async (path: string): Promise<Files> => {
  if (!path.endsWith('.lila')) return filesUnder(path);
  return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await readFile(path)))).map(([n, b]) => [n, Buffer.from(b).toString('utf8')]));
};
const records = (files: Files): Files => Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('records/')));
const renamed = (document: ProjectDocument, name: string): ProjectDocument =>
  ({ ...document, versions: document.versions!.map((v) => (v.id === RELEASED ? { ...v, name } : v)) });
const without = (document: ProjectDocument, id: string): ProjectDocument => ({ ...document, versions: document.versions!.filter((v) => v.id !== id) });
const pending = (document: ProjectDocument, id: string): ProjectDocument => ({ ...document, versionContents: { [id]: contentOf(hotel, id) } });
/** The fixture without the frozen files of the released version. */
const lacking = (): Promise<Uint8Array<ArrayBuffer>> =>
  versionsHotelLila(Object.fromEntries(Object.keys(hotel.files).filter((n) => n.startsWith(frozenEntry(RELEASED, ''))).map((n) => [n, null])));

it('reads the four cards from the folder, and a save in place changes no file', async () => {
  const root = await folderOf();
  const read = await readProjectFolder(root);
  expect(read.document.versions!.map((v) => v.id)).toEqual(IDS);
  expect(read.document.versions).toEqual((await readLilaFile(await lilaOf())).document.versions);
  expect(read.problems).toEqual([]);
  expect(read.kept.entries.map((e) => e.file)).toEqual(Object.keys(hotel.files).filter((n) => !IDS.some((id) => n === cardEntry(id))).sort());
  const stamps = async (): Promise<string[]> =>
    Promise.all(Object.keys(await filesUnder(root)).filter((n) => n.startsWith('records/')).sort().map(async (n) => `${n} ${(await stat(join(root, n), { bigint: true })).mtimeNs}`));
  const [files, before] = [await filesUnder(root), await stamps()];
  await writeProjectFolder(root, read.document);
  expect(records(await filesUnder(root))).toEqual(hotel.files);
  expect(Object.keys(await filesUnder(root)).sort()).toEqual(Object.keys(files).sort());
  expect(await stamps()).toEqual(before);
});

/** Opens `from` and writes `change` of its document to `to`, as the engine's callers do. */
async function save(from: string, to: string, change: (document: ProjectDocument) => ProjectDocument = (d) => d): Promise<void> {
  if (from.endsWith('.lila')) {
    const read = await readLilaFile(from);
    const document = change(read.document);
    if (to === from) await writeLilaFile(to, document);
    else if (to.endsWith('.lila')) await writeLilaFile(to, document, { saveAs: true, preserved: read.preserved });
    else await mkdir(to).then(() => writeProjectFolder(to, document, { saveAs: true, kept: keptFromPreserved(read.preserved) }));
    return;
  }
  const read = await readProjectFolder(from);
  const document = change(read.document);
  if (to === from) await writeProjectFolder(to, document);
  else if (to.endsWith('.lila')) await writeLilaFile(to, document, { saveAs: true, preserved: await preservedFromFolder(from, read.kept, document) });
  else await mkdir(to).then(async () => writeProjectFolder(to, document, { saveAs: true, kept: keptFromFolder(from, read.kept) }));
}

const PATHS = [
  ['.lila', '.lila'], ['.lila', 'folder'], ['folder', 'folder'], ['folder', '.lila'],
] as const;

describe.each(PATHS)('%s → %s', (from, into) => {
  const source = (): Promise<string> => (from === '.lila' ? lilaOf() : folderOf());
  const target = (): string => join(dir, into === '.lila' ? 'copy.lila' : 'copy');

  it('keeps the bytes of the cards and the frozen files', async () => {
    const src = await source();
    await save(src, target());
    expect(records(await filesOf(target()))).toEqual(hotel.files);
  });

  it('writes a changed card and nothing else differently', async () => {
    const src = await source();
    await save(src, target(), (document) => renamed(document, 'Version one'));
    expect(records(await filesOf(target()))).toEqual({
      ...hotel.files,
      [cardEntry(RELEASED)]: hotel.files[cardEntry(RELEASED)]!.replace('"name": "1.0"', '"name": "Version one"'),
    });
  });
});

it.each(['hotel.lila', 'hotel'])('%s: a changed card saved in place', async (name) => {
  const path = name.endsWith('.lila') ? await lilaOf() : await folderOf();
  const before = await filesOf(path);
  await save(path, path, (document) => renamed(document, 'Version one'));
  const after = await filesOf(path);
  expect(after[cardEntry(RELEASED)]).toContain('"name": "Version one"');
  const rest = (files: Files): Files => Object.fromEntries(Object.entries(files).filter(([n]) => n !== cardEntry(RELEASED) && n !== 'lila-project.json'));
  expect(rest(after)).toEqual(rest(before));
});

describe.each(overBoundsCards(hotel))('a card over the bounds of #1080: %s', (_what, content, reason) => {
  it.each(PATHS)('%s → %s leaves it out, explains it and keeps its bytes', async (from, into) => {
    const bytes = await versionsHotelLila({ [cardEntry(RELEASED)]: content });
    const src = from === '.lila' ? await lilaOf(bytes) : await folderOf(bytes);
    const read = from === '.lila' ? await readLilaFile(src) : await readProjectFolder(src);
    expect(read.document.versions!.map((v) => v.id)).toEqual(IDS.filter((id) => id !== RELEASED));
    const problems = 'problems' in read ? read.problems : read.document.problems!;
    expect(problems).toEqual([{ file: cardEntry(RELEASED), message: `${reason} Not loaded; kept as is.` }]);
    expect(localizedReason(problems[0]!.message, 'es')).toMatch(/no se analizó\. No se cargó; se conserva tal cual\.$/);
    const to = join(dir, into === '.lila' ? 'copy.lila' : 'copy');
    const rename = (document: ProjectDocument): ProjectDocument =>
      ({ ...document, versions: document.versions!.map((v) => (v.id === ARCHIVED ? { ...v, name: 'x' } : v)) });
    await save(src, to, rename); // conversion or copy
    if (from === into) await save(src, src, rename); // and in place
    // Compared as a boolean: a diff of megabytes says nothing.
    for (const path of [src, to]) expect((await filesOf(path))[cardEntry(RELEASED)] === content, path).toBe(true);
  });
});

it('a card formatted by hand keeps its bytes on disk until it changes', async () => {
  const root = await folderOf();
  const hand = JSON.stringify({ x: 1, ...(JSON.parse(hotel.files[cardEntry(RELEASED)]!) as object) });
  await put(root, cardEntry(RELEASED), hand);
  await save(root, root);
  expect((await filesUnder(root))[cardEntry(RELEASED)]).toBe(hand);
  await save(root, join(dir, 'copy'));
  expect((await filesUnder(join(dir, 'copy')))[cardEntry(RELEASED)]).toBe(hand);
  await save(root, root, (document) => renamed(document, 'Two'));
  expect((await filesUnder(root))[cardEntry(RELEASED)]).toMatch(/^\{\n {2}"formatVersion": 1,[\s\S]*"x": 1\n\}\n$/);
});

it.each([1, 2])('a version %i folder with the files added by hand is read with them and written as version 3', async (version) => {
  const [first, second] = processesOf(hotel.document);
  const { formatVersion: _v, catalog: _c, processes: _p, process: _q, ...one } = hotel.document;
  const two = withProcesses(one, [first!, second!].map(({ id: _id, ...p }) => p));
  const root = await folderOf(encodeLila(version === 1 ? one : two));
  for (const [name, text] of Object.entries(hotel.files)) await put(root, name, text);
  const read = await readProjectFolder(root);
  expect(read.document.formatVersion).toBe(3);
  expect(read.document.versions!.map((v) => v.id)).toEqual(IDS);
  await writeProjectFolder(root, read.document);
  const after = await filesUnder(root);
  expect((JSON.parse(after['lila-project.json']!) as { version: number }).version).toBe(3);
  expect(records(after)).toEqual(hotel.files);
});

it('explains a folder of frozen files without a card, and leaves it as it is', async () => {
  const root = await folderOf(await versionsHotelLila({ [cardEntry(GONE)]: null }));
  const read = await readProjectFolder(root);
  expect(read.problems).toEqual([{ file: `records/process-version/${GONE}/`, message: `no version file ${GONE}.json; its files are kept as they are.` }]);
  await save(root, join(dir, 'copy.lila'));
  expect((await filesOf(join(dir, 'copy.lila')))[frozenEntry(GONE, 'model.bpmn')]).toBe(hotel.files[frozenEntry(GONE, 'model.bpmn')]);
});

it('a card file __proto__.json is excluded and kept through every copy', async () => {
  const entry = 'records/process-version/__proto__.json';
  const src = await folderOf(await versionsHotelLila({ [entry]: hotel.files[cardEntry(ARCHIVED)]! }));
  const read = await readProjectFolder(src);
  expect(read.problems.map((p) => p.file)).toEqual([entry]);
  expect(read.document.versions!.map((v) => v.id)).toEqual(IDS);
  for (const to of ['copy', 'copy.lila']) {
    await save(src, join(dir, to));
    expect((await filesOf(join(dir, to)))[entry], to).toBe(hotel.files[cardEntry(ARCHIVED)]);
  }
});

describe('the folder writer', () => {
  it('removes the card that left the document and its files, and no other file of its folder', async () => {
    const root = await folderOf();
    await put(root, frozenEntry(ARCHIVED, 'notes.txt'), 'mine');
    // A disk that ignores case (macOS, Windows) has one file for both spellings, the frozen one, so
    // only a disk that tells them apart can hold a second file. Asked of the disk, not of the platform.
    const spelled = frozenEntry(ARCHIVED, 'As-is.scenario.json');
    const apart = await stat(join(root, spelled)).then(() => false, () => true);
    if (apart) await put(root, spelled, 'another spelling');
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, without(document, ARCHIVED));
    expect(records(await filesUnder(root))).toEqual({
      ...filesWithout(hotel, ARCHIVED),
      [frozenEntry(ARCHIVED, 'notes.txt')]: 'mine',
      ...(apart && { [spelled]: 'another spelling' }),
    });
  });

  it('leaves a card it never read, one added since included', async () => {
    const root = await folderOf(await versionsHotelLila({ [cardEntry(ARCHIVED)]: null }));
    const { document } = await readProjectFolder(root);
    await put(root, cardEntry(ARCHIVED), hotel.files[cardEntry(ARCHIVED)]!);
    await writeProjectFolder(root, renamed(document, 'Two'), { overwrite: true });
    expect((await filesUnder(root))[cardEntry(ARCHIVED)]).toBe(hotel.files[cardEntry(ARCHIVED)]);
  });

  it('does not write over a card changed by another program', async () => {
    const root = await folderOf();
    const { document } = await readProjectFolder(root);
    const other = hotel.files[cardEntry(RELEASED)]!.replace('"released"', '"archived"');
    await put(root, cardEntry(RELEASED), other);
    await expect(writeProjectFolder(root, document)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect((await filesUnder(root))[cardEntry(RELEASED)]).toBe(other);
    await writeProjectFolder(root, document, { overwrite: true });
    expect((await filesUnder(root))[cardEntry(RELEASED)]).toBe(hotel.files[cardEntry(RELEASED)]);
  });

  it.each(['hotel', 'hotel.lila'])('%s: refuses a card over a file that was excluded', async (name) => {
    const bytes = await versionsHotelLila({ [cardEntry(RELEASED)]: '{broken' });
    const path = name.endsWith('.lila') ? await lilaOf(bytes) : await folderOf(bytes);
    const card = hotel.cards.find((c) => c.id === RELEASED)!;
    const add = (document: ProjectDocument): ProjectDocument => ({ ...document, versions: [...document.versions!, card] });
    for (const to of [path, join(dir, 'copy'), join(dir, 'other.lila')]) {
      await expect(save(path, to, add), to).rejects.toMatchObject({
        code: 'E-DOCUMENTO',
        message: `El archivo de versión "${cardEntry(RELEASED)}" no se pudo leer; corrígelo antes a mano. No se escribió nada.`,
      });
    }
    expect((await filesOf(path))[cardEntry(RELEASED)]).toBe('{broken');
  });

  it('refuses a card that is not one', async () => {
    const root = await folderOf();
    const { document } = await readProjectFolder(root);
    await expect(writeProjectFolder(root, renamed(document, ''))).rejects.toMatchObject({ code: 'E-DOCUMENTO' });
    expect(records(await filesUnder(root))).toEqual(hotel.files);
  });

  it('a card that is a symlink is reported, not followed, and is not a missing card', async () => {
    const root = await folderOf();
    await unlink(join(root, cardEntry(GONE)));
    await writeFile(join(dir, 'outside.json'), hotel.files[cardEntry(GONE)]!);
    await symlink(join(dir, 'outside.json'), join(root, cardEntry(GONE)));
    const read = await readProjectFolder(root);
    expect(read.document.versions!.map((v) => v.id)).toEqual(IDS.filter((id) => id !== GONE));
    expect(read.problems.map((p) => p.file)).toEqual([cardEntry(GONE)]);
  });
});

it('a copy replaces the cards of its destination', async () => {
  const src = await lilaOf();
  const stale = 'records/process-version/version-000000000000.json';
  const root = await folderOf(zipSync({ ...unzipSync(archive), [stale]: strToU8('{}') }) as Uint8Array<ArrayBuffer>, 'copy');
  const read = await readLilaFile(src);
  await writeProjectFolder(root, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) });
  expect(records(await filesUnder(root))).toEqual(hotel.files);
});

describe('the frozen files on disk (#1223, §§ 2.5, 3.3, 3.5)', () => {
  const container = async (kind: string, bytes: Uint8Array = archive): Promise<string> => (kind === '.lila' ? lilaOf(bytes) : folderOf(bytes));

  it.each(['.lila', 'folder'])('%s: writes the files of a new version, and drops them again in the same session', async (kind) => {
    const path = await container(kind);
    const read = async () => (path.endsWith('.lila') ? readLilaFile(path) : readProjectFolder(path));
    const before = records(await filesOf(path));
    const { document } = await read();
    const created = withOddVersion(document, hotel);
    const write = (d: ProjectDocument) => (path.endsWith('.lila') ? writeLilaFile(path, d) : writeProjectFolder(path, d));
    await write(created);
    expect(records(await filesOf(path))).toMatchObject(ODD_FILES);
    await write(created); // still in the document: nothing changes
    expect(records(await filesOf(path))).toMatchObject(ODD_FILES);
    await write(without(document, ODD));
    expect(records(await filesOf(path))).toEqual(before);
  });

  it.each(PATHS)('%s → %s does not carry a version deleted in the session, and writes a new one', async (from, into) => {
    const src = await container(from, await lacking());
    const to = join(dir, into === '.lila' ? 'copy.lila' : 'copy');
    await save(src, to, (document) => pending(without(document, ARCHIVED), RELEASED));
    expect(records(await filesOf(to))).toEqual(filesWithout(hotel, ARCHIVED));
  });

  it.each(PATHS)('%s → %s carries a file changed by hand as found', async (from, into) => {
    const changed = frozenEntry(RELEASED, 'model.bpmn');
    const src = await container(from, await versionsHotelLila({ [changed]: 'edited by hand' }));
    const to = join(dir, into === '.lila' ? 'copy.lila' : 'copy');
    await save(src, to);
    expect(records(await filesOf(to))).toEqual({ ...hotel.files, [changed]: 'edited by hand' });
  });

  it.each(['.lila', 'folder'])('%s: a version another program added stays, saved over with overwrite', async (kind) => {
    const path = await container(kind, await versionsHotelLila(Object.fromEntries(Object.keys(hotel.files).filter((n) => n.includes(ARCHIVED)).map((n) => [n, null]))));
    const { document } = await (kind === '.lila' ? readLilaFile(path) : readProjectFolder(path));
    if (kind === '.lila') await writeFile(path, archive);
    else for (const [name, text] of Object.entries(hotel.files)) if (name.includes(ARCHIVED)) await put(path, name, text);
    if (kind === '.lila') await expect(writeLilaFile(path, document)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    for (let save = 0; save < 2; save++) {
      await (kind === '.lila' ? writeLilaFile(path, document, { overwrite: true }) : writeProjectFolder(path, document, { overwrite: true }));
      expect(records(await filesOf(path))).toEqual(hotel.files);
    }
  });

  it('a copy of a folder carries a card this session never read, with its files', async () => {
    const src = await folderOf();
    const fresh = await readQuietly(() => readProjectFolder(src));
    const document = without(fresh.document, ARCHIVED);
    const lila = join(dir, 'copy.lila');
    await writeLilaFile(lila, document, { saveAs: true, preserved: await preservedFromFolder(src, fresh.kept, document) });
    await mkdir(join(dir, 'copy'));
    await writeProjectFolder(join(dir, 'copy'), document, { saveAs: true, kept: keptFromFolder(src, fresh.kept) });
    for (const to of [lila, join(dir, 'copy')]) expect(records(await filesOf(to)), to).toEqual(hotel.files);
  });

  it.each(['.lila', 'folder'])('%s: a save that fails leaves the container as it was', async (kind) => {
    const path = await container(kind, await lacking());
    const { document } = await (kind === '.lila' ? readLilaFile(path) : readProjectFolder(path));
    const next = pending(without(document, ARCHIVED), RELEASED);
    const before = await filesOf(path);
    if (kind === 'folder') {
      let renames = 0;
      const full = async (from: string, to: string): Promise<void> => {
        if (++renames === 3) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        await rename(from, to);
      };
      await expect(writeProjectFolder(path, next, {}, { rename: full })).rejects.toThrow('ENOSPC');
      expect(await filesOf(path)).toEqual(before);
    }
    // Another program saved meanwhile.
    const other = kind === '.lila' ? path : join(path, cardEntry(ARCHIVED));
    await writeFile(other, Buffer.concat([await readFile(other), Buffer.from(' ')]));
    const changed = await readFile(other);
    await expect(kind === '.lila' ? writeLilaFile(path, next) : writeProjectFolder(path, next)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await readFile(other)).toEqual(changed);
    if (kind === 'folder') expect(Object.keys(await filesOf(path)).sort()).toEqual(Object.keys(before).sort());
    expect(next.versionContents).toEqual({ [RELEASED]: contentOf(hotel, RELEASED) });
  });

  it.each(['.lila', 'folder'])('%s: a deletion over a card another program changed is refused, files included', async (kind) => {
    const path = await container(kind);
    const { document } = await (kind === '.lila' ? readLilaFile(path) : readProjectFolder(path));
    const card = hotel.files[cardEntry(ARCHIVED)]!.replace('"Before the audit"', '"Changed by another program"');
    if (kind === '.lila') await writeFile(path, await versionsHotelLila({ [cardEntry(ARCHIVED)]: card }));
    else await put(path, cardEntry(ARCHIVED), card);
    const next = without(document, ARCHIVED);
    await expect(kind === '.lila' ? writeLilaFile(path, next) : writeProjectFolder(path, next)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(records(await filesOf(path))).toEqual({ ...hotel.files, [cardEntry(ARCHIVED)]: card });
    await (kind === '.lila' ? writeLilaFile(path, next, { overwrite: true }) : writeProjectFolder(path, next, { overwrite: true }));
    expect(records(await filesOf(path))).toEqual(filesWithout(hotel, ARCHIVED));
  });

  it('a card file that went away and came back after a reload is not taken for a deleted one', async () => {
    const root = await folderOf();
    await readProjectFolder(root);
    const card = join(root, cardEntry(ARCHIVED));
    await rename(card, join(dir, 'away.json'));
    const { document } = await readProjectFolder(root);
    await rename(join(dir, 'away.json'), card);
    await writeProjectFolder(root, document, { overwrite: true });
    expect(records(await filesUnder(root))).toEqual(hotel.files);
  });

  it('the write of the CLI and the MCP server takes a deleted version out of the .lila', async () => {
    const file = await lilaOf();
    const input = await openLilaProcess(file, { process: 'check-in' });
    await writeLilaProject(input, without(input.document, ARCHIVED));
    expect(records(await filesOf(file))).toEqual(filesWithout(hotel, ARCHIVED));
  });

  it('a different file where a new one goes is not written over unless asked', async () => {
    const changed = frozenEntry(RELEASED, 'model.bpmn');
    const root = await folderOf(await versionsHotelLila({ [changed]: 'another' }));
    const { document } = await readProjectFolder(root);
    await expect(writeProjectFolder(root, pending(document, RELEASED))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect((await filesUnder(root))[changed]).toBe('another');
    await writeProjectFolder(root, pending(document, RELEASED), { overwrite: true });
    expect(records(await filesUnder(root))).toEqual(hotel.files);
  });

  it.each([
    ['records', 'records'],
    ['the folder of the versions', 'records/process-version'],
    ['the folder of the version', `records/process-version/${ARCHIVED}`],
    ['a frozen file', frozenEntry(ARCHIVED, 'model.bpmn')],
  ])('nothing is removed or written through a symlink: %s', async (_what, link) => {
    for (const change of [(d: ProjectDocument) => without(d, ARCHIVED), (d: ProjectDocument) => pending(d, ARCHIVED)]) {
      await rm(join(dir, 'hotel'), { recursive: true, force: true });
      await rm(join(dir, 'outside'), { recursive: true, force: true });
      const root = await folderOf();
      const { document } = await readProjectFolder(root);
      const outside = join(dir, 'outside');
      await rename(join(root, link), outside);
      // Other contents than the version's, so that a write through the link would show.
      if ((await stat(outside)).isFile()) await writeFile(outside, 'outside');
      else for (const name of Object.keys(await filesUnder(outside))) if (name.endsWith('model.bpmn')) await writeFile(join(outside, name), 'outside');
      await symlink(outside, join(root, link));
      const held = async () => ((await stat(outside)).isDirectory() ? filesUnder(outside) : readFile(outside, 'utf8'));
      const before = await held();
      // Refused, or done without going through the link.
      await writeProjectFolder(root, change(document), { overwrite: true }).catch((error: unknown) => {
        expect(error).toMatchObject({ code: 'E-SYMLINK' });
      });
      // The card file of a symlinked parent is the reader's and the card writer's business (#1222).
      if (link.endsWith(ARCHIVED) || link.endsWith('.bpmn')) expect(await held()).toEqual(before);
      else expect(Object.entries(await held() as Files).filter(([n]) => n.includes('/'))).toEqual(Object.entries(before as Files).filter(([n]) => n.includes('/')));
      expect((await lstat(join(root, link))).isSymbolicLink()).toBe(true);
    }
  });

  it('a card that names a file outside its folder is excluded, and nothing of it is removed', async () => {
    const card = hotel.files[cardEntry(ARCHIVED)]!.replace('"as-is.scenario.json"', `"../${RELEASED}/as-is.scenario.json"`);
    const root = await folderOf(await versionsHotelLila({ [cardEntry(ARCHIVED)]: card }));
    const { document } = await readProjectFolder(root);
    expect(document.versions!.map((v) => v.id)).not.toContain(ARCHIVED);
    await writeProjectFolder(root, document);
    expect(records(await filesUnder(root))).toEqual({ ...hotel.files, [cardEntry(ARCHIVED)]: card });
  });

  it('with a model that is not UTF-8, a linked .lila keeps both, and a read-only one is not written', async () => {
    const [model] = Object.keys(unzipSync(archive)).filter((n) => n.startsWith('processes/') && n.endsWith('/model.bpmn'));
    const latin1 = Uint8Array.from(Buffer.from('<?xml version="1.0"?><!-- caf\xe9 --><a/>', 'latin1'));
    const bytes = await versionsHotelLila({ [model!]: latin1 });
    const real = await lilaOf(bytes);
    const link = join(dir, 'link.lila');
    await symlink(real, link);
    const { document } = await readLilaFile(link);
    await writeLilaFile(link, without(document, ARCHIVED));
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    const after = unzipSync(new Uint8Array(await readFile(real)));
    expect(records(await filesOf(real))).toEqual(filesWithout(hotel, ARCHIVED));
    expect(after[model!]).toEqual(latin1);
    await chmod(real, 0o444);
    const before = await readFile(real);
    await expect(writeLilaFile(link, without(document, RELEASED), { overwrite: true })).rejects.toMatchObject({ code: 'E-SOLO-LECTURA' });
    expect(await readFile(real)).toEqual(before);
  });
});

/** #1224: a saved version's folder is not a project (§ 2.3), and its content is read without links. */
describe('a frozen folder', () => {
  const FROZEN = `records/process-version/${RELEASED}`;
  const everything = async (root: string): Promise<Files> => filesUnder(root);
  const frozenError = (repository: string) => ({
    code: 'LILA-VERSION',
    reason: 'frozen',
    params: [repository],
    message: `E-VERSION: this file belongs to a saved version of ${repository}; open the repository instead.`,
  });

  it('is refused by every reader and writer, however its path is spelled, and nothing is written', async () => {
    const root = await folderOf();
    const folder = join(root, FROZEN);
    const link = join(dir, 'link');
    await symlink(folder, link);
    const { document } = await readProjectFolder(root);
    const before = await everything(root);
    // The repository is named as the path was given. Only the link does not show it, so there it is
    // where the link leads, which also resolves a temporary folder behind a link (macOS `/var`).
    const behind = await realpath(root);
    for (const path of [folder, `${folder}/`, link]) {
      const repository = path === link ? behind : root;
      await expect(readProjectFolder(path), path).rejects.toMatchObject(frozenError(repository));
      for (const model of ['model.bpmn', 'Model.bpmn']) await expect(readProjectFolder(path, model)).rejects.toMatchObject({ reason: 'frozen' });
      await expect(writeProjectFolder(path, document)).rejects.toMatchObject({ reason: 'frozen' });
      await expect(writeProjectFolder(path, document, { diagramOnly: true })).rejects.toMatchObject({ reason: 'frozen' });
      await expect(openExportSource(path), path).rejects.toMatchObject({ reason: 'frozen' });
      await expect(openReadableProject(join(path, 'lila-project.json'), { locale: 'es' })).rejects.toThrow(`E-VERSION: este archivo es de una versión guardada de ${repository}; abre el repositorio.`);
      for (const file of ['as-is.scenario.json', 'new.scenario.json']) {
        await expect(writeProjectFolderScenario(join(path, file), {})).rejects.toMatchObject({ reason: 'frozen' });
      }
    }
    expect(await everything(root)).toEqual(before);
  });

  it('is told by the path too when records/ is a link', async () => {
    const root = await folderOf();
    await rename(join(root, 'records'), join(dir, 'elsewhere'));
    await symlink(join(dir, 'elsewhere'), join(root, 'records'));
    await expect(readProjectFolder(join(root, FROZEN))).rejects.toMatchObject(frozenError(root));
  });

  it('is an ordinary folder once copied elsewhere, and so is any other file of it', async () => {
    const root = await folderOf();
    const copy = join(dir, 'copy', RELEASED);
    await cp(join(root, FROZEN), copy, { recursive: true });
    expect((await readProjectFolder(copy)).loose).toBe(false);
    // Without the manifest three levels above, the same path is any other folder.
    const lone = join(dir, 'lone', FROZEN);
    await cp(join(root, FROZEN), lone, { recursive: true });
    expect((await readProjectFolder(lone)).loose).toBe(false);
    await put(join(root, FROZEN), 'other.bpmn', hotel.files[frozenEntry(RELEASED, 'model.bpmn')]!);
    expect((await readProjectFolder(join(root, FROZEN), 'other.bpmn')).loose).toBe(true);
  });

  it('reads the frozen files of a folder, and never through a link', async () => {
    const root = await folderOf();
    const read = async () => {
      const { document, kept } = await readProjectFolder(root);
      return readVersion(document, folderVersionReader(root, kept), RELEASED);
    };
    expect((await read()).integrity).toBe('ok');
    const { document, kept } = await readProjectFolder(root);
    const model = join(root, FROZEN, 'model.bpmn');
    const target = join(dir, 'target.bpmn');
    await rename(model, target);
    await symlink(target, model);
    // Linked after the folder was read, and before.
    expect((await readVersion(document, folderVersionReader(root, kept), RELEASED)).files[0]!.integrity).toBe('missing');
    expect((await read()).files[0]!.integrity).toBe('missing');
    await rename(join(root, FROZEN), join(dir, 'version'));
    await symlink(join(dir, 'version'), join(root, FROZEN));
    expect((await read()).files.map((f) => f.integrity)).toEqual(['missing', 'missing', 'missing']);
  });
});

/** #1224, QA: an excluded card is `unreadable-card` in a folder as in an archive (§ 2.4). */
describe('a card that cannot be read', () => {
  const card = hotel.files[cardEntry(RELEASED)]!;
  const cases: [string, string][] = [
    ['broken JSON', '{'],
    ['over the bounds', overBoundsCards(hotel)[0]![1]],
    ['another id than its file', card.replace(`"id": "${RELEASED}"`, '"id": "version-other"')],
    ['a newer formatVersion', card.replace('"formatVersion": 1', '"formatVersion": 2')],
  ];

  it.each(cases)('%s: unreadable-card from every opener, listed once, and a save keeps its bytes', async (_what, text) => {
    const bytes = await versionsHotelLila({ [cardEntry(RELEASED)]: text });
    const [root, file] = [await folderOf(bytes), await lilaOf(bytes)];
    const refusal = { reason: 'unreadable-card', params: [cardEntry(RELEASED)] };
    const listed = (problems: readonly { file: string }[] = []) => problems.filter((p) => p.file === cardEntry(RELEASED)).length;
    const folder = await readProjectFolder(root);
    expect([listed(folder.problems), listed(folder.document.problems)]).toEqual([1, 1]);
    await expect(readVersion(folder.document, folderVersionReader(root, folder.kept), RELEASED)).rejects.toMatchObject(refusal);
    for (const path of [root, file]) {
      const opened = await openExportSource(path, { process: 'check-in' });
      const readable = await openReadableProject(path);
      expect([listed(opened.document.problems), listed(readable.problems)]).toEqual([1, 1]);
      for (const document of [opened.document, readable.document]) {
        await expect(readVersion(document, opened.readVersionFile, RELEASED)).rejects.toMatchObject(refusal);
      }
      await expect(readVersion(opened.document, opened.readVersionFile, RELEASED)).rejects.toMatchObject(refusal);
    }
    // Saved with the problems in the document, in place and as a copy: the card stays as it was.
    await writeProjectFolder(root, folder.document);
    expect(records(await filesUnder(root))).toEqual({ ...hotel.files, [cardEntry(RELEASED)]: text });
    const copy = join(dir, 'copy.lila');
    await writeLilaFile(copy, folder.document, { saveAs: true, preserved: await preservedFromFolder(root, folder.kept, folder.document) });
    expect(records(await filesOf(copy))).toEqual({ ...hotel.files, [cardEntry(RELEASED)]: text });
  });
});
