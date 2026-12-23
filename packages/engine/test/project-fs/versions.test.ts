/**
 * The cards of saved versions on disk (#1222, RM-09 §§ 2.1, 2.4; RM-04 § 9.1): the folder reader and
 * writer and every copy between a folder and a `.lila`. The archive half: `project/versions.test.ts`.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeLila, localizedReason, processesOf, withProcesses, type ProjectDocument } from '../../src/project/index.js';
import { keptFromFolder, keptFromPreserved, preservedFromFolder, readLilaFile, readProjectFolder, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { ARCHIVED, cardEntry, frozenEntry, GONE, IDS, overBoundsCards, RELEASED, versionsHotel, versionsHotelLila, type VersionsHotel } from '../project/fixtures/versions-hotel.js';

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
  it('removes the card that left the document, and leaves its frozen files (#1223)', async () => {
    const root = await folderOf();
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, without(document, ARCHIVED));
    const { [cardEntry(ARCHIVED)]: _gone, ...rest } = hotel.files;
    expect(records(await filesUnder(root))).toEqual(rest);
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
