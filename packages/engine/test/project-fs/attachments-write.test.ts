/** #935: both writers write staged attachments, remove settled ones and report (RM-04 § 4.3, § 9.1, § 14.2). */
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import { AttachmentError, decodeLilaArchive, encodeLila } from '../../src/project/index.js';
import type { CatalogObject, ProjectDocument } from '../../src/project/index.js';
import {
  isOwnSnapshot,
  keptFromFolder,
  keptFromPreserved,
  preservedFromFolder,
  ProjectIOError,
  readLilaFile,
  readProjectFolder,
  writeLilaFile,
  writeProjectFolder,
} from '../../src/project-fs/index.js';
import type { CheckedEntry, WriteProjectFsImpl, WriteProjectOptions, WriteReport } from '../../src/project-fs/index.js';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FOREIGN, sha256 } from '../project/fixtures/attachments-hotel.js';

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-write-'));
  dirs.push(dir);
  return dir;
}

const NONE: WriteReport = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [], attachmentsDamaged: [] };
const MISSING = `attachments/${'0'.repeat(64)}.pdf`;
const source = attachmentsHotelEntries();
const bytesOf = (entry: string): Uint8Array => source[entry]!;
const damaged = (entry: string): Uint8Array => Uint8Array.from(bytesOf(entry), (byte, i) => (i === 0 ? byte ^ 1 : byte));

/** Every file under `dir`, relative, with the sha256 of its content; a symlink as `link`. */
async function tree(dir: string, rel = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
    const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, await tree(dir, name));
    else found[name] = entry.isSymbolicLink() ? 'link' : sha256(await readFile(join(dir, name)));
  }
  return found;
}
/** The entries that are not documents (nor the manifest, which a writer composes), by sha256. */
const carriedOf = (entries: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(entries).filter(([name]) => name.startsWith('attachments/') && !name.endsWith('.DS_Store')).sort());
const archiveTree = async (file: string): Promise<Record<string, string>> =>
  Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await readFile(file)))).map(([name, bytes]) => [name, sha256(bytes)]));
const SOURCE = carriedOf(Object.fromEntries(Object.entries(source).map(([name, bytes]) => [name, sha256(bytes)])));

async function lilaOf(extra: Record<string, Uint8Array> = {}): Promise<string> {
  const file = join(await temp(), 'hotel.lila');
  await writeFile(file, attachmentsHotel(extra));
  return file;
}
async function folderOf(extra: Record<string, Uint8Array> = {}): Promise<string> {
  const dir = await temp();
  for (const [name, bytes] of Object.entries(attachmentsHotelEntries(extra))) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), bytes);
  }
  return dir;
}
const catalogOf = (document: ProjectDocument): CatalogObject[] => [...(document.catalog ?? [])];
const without = (document: ProjectDocument, ...ids: string[]): ProjectDocument => ({
  ...document,
  catalog: catalogOf(document).filter((object) => !ids.includes(object.id)),
});
/** A new document object attached to `bytes`. */
function attached(document: ProjectDocument, bytes: Uint8Array, id = 'document-new'): { document: ProjectDocument; entry: string } {
  const hash = sha256(bytes);
  const entry = `attachments/${hash}.pdf`;
  const object = {
    type: 'document',
    id,
    name: id,
    revision: 1,
    attachment: { file: entry, name: `${id}.pdf`, mediaType: 'application/pdf', size: bytes.length, sha256: hash },
  } as unknown as CatalogObject;
  return { document: { ...document, catalog: [...catalogOf(document), object] }, entry };
}
async function checked(bytes: Uint8Array): Promise<CheckedEntry> {
  const path = join(await temp(), 'staged');
  await writeFile(path, bytes);
  const { dev, ino } = await lstat(path, { bigint: true });
  return { name: 'staged', path, dev, ino };
}

/** One container holding the fixture, with how to read it, write it in place and copy it. */
interface Container {
  readonly path: string;
  readonly document: ProjectDocument;
  readonly save: (document: ProjectDocument, options?: WriteProjectOptions) => Promise<WriteReport>;
  /** A copy to a new container of the same kind, as `[report, its attachment entries]`. */
  readonly copy: (document: ProjectDocument, options?: WriteProjectOptions) => Promise<[WriteReport, Record<string, string>]>;
  readonly entries: () => Promise<Record<string, string>>;
}
const KINDS: Record<'.lila' | 'folder', (extra?: Record<string, Uint8Array>) => Promise<Container>> = {
  '.lila': async (extra) => {
    const path = await lilaOf(extra);
    const { document, preserved } = await readLilaFile(path);
    return {
      path,
      document,
      save: (next, options) => writeLilaFile(path, next, options),
      copy: async (next, options) => {
        const out = join(await temp(), 'copy.lila');
        const report = await writeLilaFile(out, next, { ...options, saveAs: true, preserved });
        return [report, carriedOf(await archiveTree(out))];
      },
      entries: () => archiveTree(path),
    };
  },
  folder: async (extra) => {
    const path = await folderOf(extra);
    const { document, kept } = await readProjectFolder(path);
    return {
      path,
      document,
      save: (next, options) => writeProjectFolder(path, next, options),
      copy: async (next, options) => {
        const out = await temp();
        const report = await writeProjectFolder(out, next, { ...options, saveAs: true, kept: keptFromFolder(path, kept) });
        return [report, carriedOf(await tree(out))];
      },
      entries: () => tree(path),
    };
  },
};

describe('round trips keep every attachment entry', () => {
  test('.lila in place and as, to a folder, folder to folder and back to .lila', async () => {
    const lila = await lilaOf();
    const { document, preserved } = await readLilaFile(lila);
    await writeLilaFile(lila, document);
    expect(carriedOf(await archiveTree(lila))).toEqual(SOURCE);
    const other = join(await temp(), 'other.lila');
    await writeLilaFile(other, document, { saveAs: true, preserved });
    expect(carriedOf(await archiveTree(other))).toEqual(SOURCE);
    const folder = await temp();
    await writeProjectFolder(folder, document, { saveAs: true, kept: keptFromPreserved(preserved) });
    expect(carriedOf(await tree(folder))).toEqual(SOURCE);
    const read = await readProjectFolder(folder);
    const next = await temp();
    await writeProjectFolder(next, read.document, { saveAs: true, kept: keptFromFolder(folder, read.kept) });
    expect(carriedOf(await tree(next))).toEqual(SOURCE);
    const back = join(await temp(), 'back.lila');
    await writeLilaFile(back, read.document, { saveAs: true, preserved: await preservedFromFolder(folder, read.kept, read.document) });
    expect(carriedOf(await archiveTree(back))).toEqual(SOURCE);
    const decoded = decodeLilaArchive(attachmentsHotel());
    expect(await readFile(back)).toEqual(Buffer.from(encodeLila(decoded.document, decoded.preserved)));
  });
});

describe.each(Object.keys(KINDS) as (keyof typeof KINDS)[])('%s', (kind) => {
  const open = KINDS[kind];

  test('writes a 20 MB staged file that a document refers to, and no other', async () => {
    const container = await open();
    const bytes = new Uint8Array(20_971_520).fill(7);
    const { document, entry } = attached(container.document, bytes);
    const other = strToU8('nobody refers to this');
    const report = await container.save(document, {
      staged: new Map<string, Uint8Array | CheckedEntry>([
        [entry, await checked(bytes)],
        [`attachments/${sha256(other)}.pdf`, other],
      ]),
    });
    expect(report.attachmentsWritten).toEqual([entry]);
    expect(report.attachmentsDamaged).not.toContain(entry);
    const entries = await container.entries();
    expect(entries[entry]).toBe(sha256(bytes));
    expect(entries[`attachments/${sha256(other)}.pdf`]).toBeUndefined();
  });

  test('a staged file replaces a damaged entry, in place and in a copy', async () => {
    const container = await open({ [ENTRY.txt]: damaged(ENTRY.txt) });
    const staged = new Map([[ENTRY.txt, await checked(bytesOf(ENTRY.txt))]]);
    const [copied, entries] = await container.copy(container.document, { staged });
    expect(entries[ENTRY.txt]).toBe(SOURCE[ENTRY.txt]);
    expect(copied.attachmentsWritten).toContain(ENTRY.txt);
    expect(copied.attachmentsDamaged).not.toContain(ENTRY.txt);
    const report = await container.save(container.document, { staged });
    expect(report.attachmentsWritten).toEqual([ENTRY.txt]);
    expect(report.attachmentsDamaged).toEqual([]);
    expect((await container.entries())[ENTRY.txt]).toBe(SOURCE[ENTRY.txt]);
  });

  test('a damaged staged copy replaces neither a damaged entry nor a right one', async () => {
    const worse = strToU8('not it either');
    const broken = await open({ [ENTRY.txt]: damaged(ENTRY.txt) });
    const kept = await broken.save(broken.document, { staged: new Map([[ENTRY.txt, worse]]) });
    expect(kept.attachmentsWritten).toEqual([]);
    expect(kept.attachmentsDamaged).toEqual([ENTRY.txt]);
    expect((await broken.entries())[ENTRY.txt]).toBe(sha256(damaged(ENTRY.txt)));

    const right = await open();
    const staged = new Map([[ENTRY.txt, damaged(ENTRY.txt)]]);
    const [, entries] = await right.copy(right.document, { staged });
    expect(entries[ENTRY.txt]).toBe(SOURCE[ENTRY.txt]);
    expect((await right.save(right.document, { staged })).attachmentsWritten).toEqual([]);
    expect((await right.entries())[ENTRY.txt]).toBe(SOURCE[ENTRY.txt]);
  });

  test('a save in place does not read a damaged entry that is not staged; a copy reports it', async () => {
    const container = await open({ [ENTRY.txt]: damaged(ENTRY.txt) });
    expect((await container.save(container.document)).attachmentsDamaged).toEqual([]);
    const [report, entries] = await container.copy(container.document);
    // The fixture's `document-short` declares a size its entry does not have (V3).
    expect(report.attachmentsDamaged).toEqual([ENTRY.txt, ENTRY.short].sort());
    expect(entries[ENTRY.txt]).toBe(sha256(damaged(ENTRY.txt)));
    expect(report.attachmentsNotIncluded).toEqual([MISSING]);
    expect(report.attachmentsRemoved).toEqual([]);
  });

  test('a staged file that is gone refuses the save when it is needed, and only then', async () => {
    const container = await open();
    const bytes = strToU8('new file');
    const { document, entry } = attached(container.document, bytes);
    const gone = await checked(bytes);
    await unlink(gone.path);
    const before = await container.entries();
    for (const write of [container.save, container.copy]) {
      const error: unknown = await write(document, { staged: new Map([[entry, gone]]) }).then(() => null, (e: unknown) => e);
      const problem = (error instanceof ProjectIOError ? (error.cause as AttachmentError) : (error as AttachmentError)).problem;
      expect(problem).toEqual({ reason: 'unreadable', entry, name: 'document-new.pdf', documents: ['document/document-new'] });
      expect((error as Error).message).toContain('document-new.pdf');
      expect((error as { code: string }).code).toBe(kind === '.lila' ? 'E-ADJUNTO' : 'LILA-ATTACHMENT');
    }
    expect(await container.entries()).toEqual(before);
    // The destination has the entry intact: the gone file is not needed.
    const report = await container.save(container.document, { staged: new Map([[ENTRY.txt, gone]]) });
    expect(report.attachmentsWritten).toEqual([]);
  });

  test('staged bytes that changed are written as found and reported', async () => {
    const container = await open();
    const { document, entry } = attached(container.document, strToU8('as picked'));
    const report = await container.save(document, { staged: new Map([[entry, await checked(strToU8('changed since'))]]) });
    expect(report.attachmentsWritten).toEqual([entry]);
    expect(report.attachmentsDamaged).toEqual([entry]);
    expect((await container.entries())[entry]).toBe(sha256(strToU8('changed since')));
  });

  test('an entry goes only when its last referrer does; V5 and V6 names stay', async () => {
    const container = await open();
    const baseline = container.document;
    const referrers = ['constructor', 'document-x9d2k7m4q1wa', 'document-trav'];
    const one = without(baseline, 'constructor');
    expect((await container.save(one, { baseline })).attachmentsRemoved).toEqual([]);
    expect((await container.entries())[ENTRY.pdf]).toBe(SOURCE[ENTRY.pdf]);
    const none = without(baseline, ...referrers);
    // No baseline, nothing removed.
    expect((await container.save(none)).attachmentsRemoved).toEqual([]);
    expect((await container.entries())[ENTRY.pdf]).toBe(SOURCE[ENTRY.pdf]);
    const report = await container.save(none, { baseline: one });
    expect(report.attachmentsRemoved).toEqual([ENTRY.pdf]);
    const { [ENTRY.pdf]: _gone, ...rest } = SOURCE;
    expect(carriedOf(await container.entries())).toEqual(rest);
    // An undo after the removal brings it back from what is staged.
    const undone = await container.save(baseline, { staged: new Map([[ENTRY.pdf, bytesOf(ENTRY.pdf)]]) });
    expect(undone.attachmentsWritten).toEqual([ENTRY.pdf]);
    expect((await container.entries())[ENTRY.pdf]).toBe(SOURCE[ENTRY.pdf]);
  });

  test('prune removes exactly the unreferenced entry in place, and nothing in a copy', async () => {
    const container = await open();
    const [copied, entries] = await container.copy(container.document, { prune: true, baseline: container.document });
    expect(copied.attachmentsRemoved).toEqual([]);
    expect(entries).toEqual(SOURCE);
    const report = await container.save(container.document, { prune: true });
    expect(report.attachmentsRemoved).toEqual([ENTRY.orphan]);
    const { [ENTRY.orphan]: _gone, ...rest } = SOURCE;
    expect(carriedOf(await container.entries())).toEqual(rest);
    expect((await container.entries())[FOREIGN]).toBe(SOURCE[FOREIGN]);
  });

  test.each([
    ['text that is not JSON', strToU8(`half a file ${ENTRY.orphan.slice(12, 76)}`)],
    ['a byte order mark', strToU8(`\ufeff{"attachment":{"sha256":"${ENTRY.orphan.slice(12, 76)}"}}`)],
    ['a macOS AppleDouble file', new Uint8Array([0, 5, 22, 7, 0, 2, ...strToU8(ENTRY.orphan.slice(12, 76))])],
    ['NUL characters', new Uint8Array([123, 0, 125, 0])],
  ])('a catalog file with %s that may name an entry keeps it', async (_, bytes) => {
    const container = await open({ 'catalog/elsewhere/deep/x.json': bytes });
    const report = await container.save(container.document, { prune: true });
    expect(report.attachmentsRemoved).toEqual([]);
    expect((await container.entries())[ENTRY.orphan]).toBe(SOURCE[ENTRY.orphan]);
  });

  test('an AppleDouble file that names nothing does not stop the clean-up', async () => {
    const container = await open({ 'catalog/document/._x.json': new Uint8Array([0, 5, 22, 7, 0, 2, 0, 0]) });
    expect((await container.save(container.document, { prune: true })).attachmentsRemoved).toEqual([ENTRY.orphan]);
  });
});

test('an archive catalog entry that fails its CRC stops every removal', async () => {
  const bytes = zipSync(attachmentsHotelEntries({ 'catalog/document/broken.json': strToU8('not json, padding') }), { level: 0 });
  const at = Buffer.from(bytes).indexOf('not json');
  bytes[at] = 'N'.charCodeAt(0);
  const file = join(await temp(), 'crc.lila');
  await writeFile(file, bytes);
  const { document } = await readLilaFile(file);
  expect((await writeLilaFile(file, document, { prune: true })).attachmentsRemoved).toEqual([]);
});

test('a repository without attachments reports nothing and saves the same bytes', async () => {
  const { 'attachments/.DS_Store': _, ...entries } = attachmentsHotelEntries();
  const plain = Object.fromEntries(Object.entries(entries).filter(([name]) => !name.startsWith('attachments/') && !name.startsWith('catalog/')));
  const file = join(await temp(), 'plain.lila');
  await writeFile(file, zipSync(plain));
  const { document, preserved } = await readLilaFile(file);
  expect(await writeLilaFile(file, document, { baseline: document, prune: true, staged: new Map() })).toEqual(NONE);
  expect(await readFile(file)).toEqual(Buffer.from(encodeLila(document, preserved)));
});

describe.each(Object.keys(KINDS) as (keyof typeof KINDS)[])('%s: what leaves is given out first (#948)', (kind) => {
  const read = async (bytes: Uint8Array | CheckedEntry): Promise<string> => sha256(bytes instanceof Uint8Array ? bytes : await readFile(bytes.path));

  test('beforeRemove gets each entry with its bytes while the container still holds all of them', async () => {
    const { document, save, entries } = await KINDS[kind]();
    const before = await entries();
    const seen: Record<string, string> = {};
    const report = await save(without(document, 'document-txt'), {
      baseline: document,
      prune: true,
      beforeRemove: async (leaving) => {
        for (const [name, bytes] of leaving) seen[name] = await read(bytes);
        expect(await entries()).toMatchObject(before);
      },
    });
    expect(Object.keys(seen).sort()).toEqual(report.attachmentsRemoved);
    expect(seen).toEqual({ [ENTRY.txt]: SOURCE[ENTRY.txt], [ENTRY.orphan]: SOURCE[ENTRY.orphan] });
  });

  test('a beforeRemove that throws refuses the save, and one with nothing to remove is not called', async () => {
    const { document, save, entries } = await KINDS[kind]();
    const before = await entries();
    const beforeRemove = async (): Promise<void> => {
      throw new Error('no room');
    };
    await expect(save(without(document, 'document-txt'), { baseline: document, beforeRemove })).rejects.toThrow('no room');
    expect(await entries()).toEqual(before);
    await save(document, { baseline: document, beforeRemove });
    await save(without(document, 'document-txt'), { beforeRemove });
  });
});

describe('the snapshots of the attachments of a folder (#948)', () => {
  test('a read records them: an entry changed or removed outside is not own, one with another mode is', async () => {
    const dir = await folderOf();
    await readProjectFolder(dir);
    const [kept, gone] = [join(dir, ENTRY.txt), join(dir, ENTRY.png)];
    await chmod(kept, 0o600);
    await rm(gone);
    expect(await isOwnSnapshot(kept)).toBe(true);
    expect(await isOwnSnapshot(gone)).toBe(false);
    await writeFile(kept, 'other');
    expect(await isOwnSnapshot(kept)).toBe(false);
    // Read again, what is there is what was last seen; the save asks nothing about it.
    const { document } = await readProjectFolder(dir);
    expect(await isOwnSnapshot(gone)).toBe(true);
    expect(await isOwnSnapshot(kept)).toBe(true);
    await rm(kept);
    await writeProjectFolder(dir, document);
  });

  test('a save records what it wrote and removed, not an entry that stayed', async () => {
    const dir = await folderOf();
    const { document } = await readProjectFolder(dir);
    const bytes = strToU8('new');
    const next = attached(without(document, 'document-txt', 'document-png'), bytes);
    const object = JSON.stringify(document.catalog!.find(({ id }) => id === 'document-png')!).replaceAll('document-png', 'pulled');
    await writeFile(join(dir, 'catalog/document/pulled.json'), object);
    await writeProjectFolder(dir, next.document, { baseline: document, staged: new Map([[next.entry, await checked(bytes)]]) });
    for (const name of [next.entry, ENTRY.txt, ENTRY.png]) expect(await isOwnSnapshot(join(dir, name)), name).toBe(true);
    expect(Object.keys(await tree(dir))).toContain(ENTRY.png);
    await rm(join(dir, ENTRY.png));
    expect(await isOwnSnapshot(join(dir, ENTRY.png))).toBe(false);
  });
});

describe('a folder, inside the commit', () => {
  const open = async (): Promise<{ dir: string; document: ProjectDocument }> => {
    const dir = await folderOf();
    return { dir, document: (await readProjectFolder(dir)).document };
  };
  const ALL = ['constructor', 'document-x9d2k7m4q1wa', 'document-trav'];
  /** A save that adds one entry, removes another and changes the manifest. */
  const change = async (): Promise<{ dir: string; document: ProjectDocument; next: ProjectDocument; entry: string; options: WriteProjectOptions }> => {
    const { dir, document } = await open();
    const bytes = strToU8('added');
    const added = attached({ ...without(document, ...ALL), name: 'Renamed' }, bytes);
    return { dir, document, next: added.document, entry: added.entry, options: { baseline: document, staged: new Map([[added.entry, bytes]]) } };
  };

  test.each([
    ['a catalog file another program added', 'catalog/document/broken.json'],
    ['a nested one of an unknown type', 'catalog/planet/a/b.json'],
  ])('%s after reading keeps the entry it names', async (_, name) => {
    const { dir, document } = await open();
    const report = await writeProjectFolder(dir, without(document, ...ALL), { baseline: document }, {
      preflighted: async () => {
        await mkdir(dirname(join(dir, name)), { recursive: true });
        await writeFile(join(dir, name), `broken ${ENTRY.pdf.slice(12, 76)}`);
      },
    });
    expect(report.attachmentsRemoved).toEqual([]);
    expect((await tree(dir))[ENTRY.pdf]).toBe(SOURCE[ENTRY.pdf]);
  });

  test('a catalog file added before the commit that names the unreferenced entry keeps it from prune', async () => {
    const { dir, document } = await open();
    const report = await writeProjectFolder(dir, document, { prune: true }, {
      preflighted: () => writeFile(join(dir, 'catalog/document/late.json'), `{"attachment":{"file":"${ENTRY.orphan}"}}`),
    });
    expect(report.attachmentsRemoved).toEqual([]);
    expect((await tree(dir))[ENTRY.orphan]).toBe(SOURCE[ENTRY.orphan]);
  });

  test('a symlinked catalog file is doubt', async () => {
    const { dir, document } = await open();
    await symlink(join(await temp(), 'nowhere.json'), join(dir, 'catalog/document/linked.json'));
    expect((await writeProjectFolder(dir, document, { prune: true })).attachmentsRemoved).toEqual([]);
  });

  test('new entries are renamed first and removals last, after the manifest', async () => {
    const { dir, next, entry, options } = await change();
    const order: string[] = [];
    await writeProjectFolder(dir, next, options, {
      rename: async (from, to) => {
        order.push((from.includes('.tmp-') ? to : from).slice(dir.length + 1).replace(/\.prev-.*$/, ''));
        await rename(from, to);
      },
    });
    expect(order[0]).toBe(entry);
    expect(order.at(-1)).toBe(ENTRY.pdf);
    expect(order.indexOf('lila-project.json')).toBeLessThan(order.length - 1);
  });

  test('a rename that fails at any step leaves the previous project, and no new entry', async () => {
    for (let failing = 0; ; failing++) {
      const { dir, next, options } = await change();
      const before = await tree(dir);
      let calls = 0;
      const fs: WriteProjectFsImpl = {
        rename: async (from, to) => {
          if (calls++ === failing) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          await rename(from, to);
        },
      };
      const failed = await writeProjectFolder(dir, next, options, fs).then(() => false, (error: Error) => error.message === 'disk full' || Promise.reject(error));
      if (!failed) {
        expect(failing).toBeGreaterThan(3);
        return;
      }
      expect(await tree(dir)).toEqual(before);
    }
  });

  test('a staged file that goes away while the save writes leaves nothing behind', async () => {
    const { dir, document } = await open();
    const bytes = strToU8('new file');
    const { document: next, entry } = attached(document, bytes);
    const staged = await checked(bytes);
    const before = await tree(dir);
    await expect(writeProjectFolder(dir, next, { staged: new Map([[entry, staged]]) }, { preflighted: () => unlink(staged.path) })).rejects.toBeInstanceOf(AttachmentError);
    expect(await tree(dir)).toEqual(before);
  });

  test('`attachments` as a symlink is refused and nothing is written behind it', async () => {
    const { dir, document } = await open();
    const outside = await temp();
    await rm(join(dir, 'attachments'), { recursive: true });
    await symlink(outside, join(dir, 'attachments'));
    const bytes = strToU8('new file');
    const added = attached(document, bytes);
    const staged = new Map([[added.entry, bytes]]);
    await expect(writeProjectFolder(dir, added.document, { staged })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    await expect(writeProjectFolder(dir, without(document, ...ALL), { baseline: document })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    await expect(writeProjectFolder(dir, document, { prune: true })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    const { kept } = await readProjectFolder(await folderOf());
    await expect(writeProjectFolder(dir, added.document, { saveAs: true, staged, kept: keptFromFolder(dir, kept) })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    expect(await readdir(outside)).toEqual([]);
    // With nothing to write or remove there, the save goes on and leaves the link alone.
    await writeProjectFolder(dir, document, { baseline: document });
    expect(await readdir(outside)).toEqual([]);
  });

  test('a symlinked folder inside `attachments/` of a copy destination is refused', async () => {
    const [dir, outside] = [await temp(), await temp()];
    await mkdir(join(dir, 'attachments/a'), { recursive: true });
    await symlink(outside, join(dir, 'attachments/a/b'));
    const { document, preserved } = await readLilaFile(await lilaOf({ 'attachments/a/b/c': new Uint8Array([1]) }));

    await expect(writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    expect(await readdir(outside)).toEqual([]);
  });

  // Each folder is asked once. Asked for every segment at every write, this takes well over the limit.
  test('a copy with deep names outside the entry grammar takes time in proportion to them', { timeout: 5_000 }, async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 200; i++) entries[`attachments/${'d/'.repeat(400)}f${i}`] = new Uint8Array([1]);
    const { document, preserved } = await readLilaFile(await lilaOf(entries));
    const dir = await temp();

    await writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) });

    expect(await readFile(join(dir, `attachments/${'d/'.repeat(400)}f199`))).toEqual(Buffer.from([1]));
  });

  test('a target entry that is a symlink is not followed', async () => {
    const { dir, document } = await open();
    const outside = join(await temp(), 'precious');
    await writeFile(outside, 'precious');
    await rm(join(dir, ENTRY.txt));
    await symlink(outside, join(dir, ENTRY.txt));
    const staged = new Map([[ENTRY.txt, bytesOf(ENTRY.txt)]]);
    await expect(writeProjectFolder(dir, document, { staged })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    await expect(writeProjectFolder(dir, without(document, 'document-txt'), { baseline: document })).rejects.toMatchObject({ code: 'E-SYMLINK' });
    expect(await readFile(outside, 'utf8')).toBe('precious');
    expect((await tree(dir))[ENTRY.txt]).toBe('link');
  });

  test.each(['preflighted', 'rename'] as const)('`attachments` swapped for a symlink at %s is refused, the previous project intact', async (hook) => {
    const { dir, next, options } = await change();
    const outside = await temp();
    const aside = join(await temp(), 'attachments');
    const before = await tree(dir);
    let swapped = false;
    const swap = async (): Promise<void> => {
      if (swapped) return;
      swapped = true;
      await rename(join(dir, 'attachments'), aside);
      await symlink(outside, join(dir, 'attachments'));
    };
    const fs: WriteProjectFsImpl =
      hook === 'preflighted'
        ? { preflighted: swap }
        : // Swapped during the commit, before the removal's turn: the first rename is of a process file.
          { rename: async (from, to) => (to.endsWith('model.bpmn') || to.endsWith('lila-project.json') ? (await rename(from, to), await swap()) : await rename(from, to)) };
    await expect(writeProjectFolder(dir, next, options, fs)).rejects.toMatchObject({ code: 'E-SYMLINK' });
    expect(await readdir(outside)).toEqual([]);
    await rm(join(dir, 'attachments'));
    await rename(aside, join(dir, 'attachments'));
    const after = await tree(dir);
    for (const [name, hash] of Object.entries(before)) expect(after[name], name).toBe(hash);
  });

  test('a field that names a path outside the project is never used as one', async () => {
    const parent = await temp();
    const dir = join(parent, 'project');
    await mkdir(dir);
    const fixture = await folderOf();
    const { document, kept } = await readProjectFolder(fixture);
    await writeProjectFolder(dir, document, { saveAs: true, kept: keptFromFolder(fixture, kept) });
    const staged = new Map([['../../etc/passwd', strToU8('no')]]);
    await writeProjectFolder(dir, without(document, 'document-trav'), { baseline: document, prune: true, staged });
    expect(await readdir(parent)).toEqual(['project']);
  });
});
