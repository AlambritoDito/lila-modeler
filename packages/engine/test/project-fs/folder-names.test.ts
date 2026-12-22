/**
 * Names a folder cannot hold (#981, RM-04 § 9.1, § 14.2): a copy of a `.lila` into a folder refuses
 * them with `LILA-ENTRY-PATH` before anything is written, and gives the system's "path too long" the
 * same code, with the destination left exactly as it was. The hostile archives are built here.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asProjectIOError, keptFromFolder, keptFromPreserved, readLilaFile, readProjectFolder, writeProjectFolder, type WriteProjectFsImpl } from '../../src/project-fs/index.js';
import { MAX_SEGMENT_BYTES, TEMP_SUFFIX_BYTES } from '../../src/project-fs/projectIO.js';
import { encodeLila, ProjectFormatError, type ProjectDocument } from '../../src/project/index.js';
import { hotelLila } from '../project/fixtures/catalog-hotel.js';
import { hotelRepository } from '../project/fixtures/hotel.js';
import { keptSixEntries } from '../project/fixtures/kept-six.js';
import { hotelWithMaps } from '../project/fixtures/maps-hotel.js';

// Injected failures: what `fail` says for a path is thrown instead of creating it.
let fail: (path: string) => Error | null = () => null;
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const guarded = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    const error = fail(String(args[0]));
    if (error !== null) throw error;
    return call(...args);
  };
  return { ...fs, mkdir: guarded(fs.mkdir as (...args: unknown[]) => Promise<unknown>), writeFile: guarded(fs.writeFile as (...args: unknown[]) => Promise<unknown>) };
});

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const tooLong = (path?: string): Error => Object.assign(new Error('ENAMETOOLONG: name too long'), { code: 'ENAMETOOLONG', ...(path === undefined ? {} : { path }) });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-folder-names-'));
});
afterEach(async () => {
  fail = () => null;
  await rm(dir, { recursive: true, force: true });
});

/** Every file (with its sha256) and every folder under `root`. */
async function tree(root: string): Promise<string[]> {
  const out: string[] = [];
  const pending = [''];
  for (let prefix = pending.pop(); prefix !== undefined; prefix = pending.pop()) {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) pending.push(`${name}/`);
      out.push(entry.isDirectory() ? `${name}/` : `${name} ${sha(await readFile(join(root, name)))}`);
    }
  }
  return out.sort();
}

type Read = Awaited<ReturnType<typeof readLilaFile>>;

async function archive(entries: Zippable | Uint8Array): Promise<Read> {
  const file = join(dir, 'src.lila');
  await writeFile(file, entries instanceof Uint8Array ? entries : zipSync(entries));
  return readLilaFile(file);
}

function six(extra: Zippable = {}): Zippable {
  return Object.assign(keptSixEntries() as Zippable, extra);
}

async function copy(to: string, read: Read, document: ProjectDocument = read.document, fsImpl: WriteProjectFsImpl = {}): Promise<void> {
  await writeProjectFolder(to, document, { saveAs: true, kept: keptFromPreserved(read.preserved) }, fsImpl);
}

/** The refusal of a copy to an empty folder and to one that holds the project, both left as they were. */
async function refused(read: Read, document: ProjectDocument = read.document): Promise<string> {
  const source = sha(await readFile(join(dir, 'src.lila')));
  const messages: string[] = [];
  for (const [name, full] of [['empty', false], ['full', true]] as const) {
    const to = join(dir, name);
    await mkdir(to);
    if (full) {
      const plain = join(dir, 'plain.lila');
      await writeFile(plain, zipSync(six({ 'notes.md': strToU8('old note') })));
      await copy(to, await readLilaFile(plain));
    }
    const before = await tree(to);
    const error = await copy(to, read, document).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectFormatError);
    expect((error as ProjectFormatError).code).toBe('LILA-ENTRY-PATH');
    expect(await tree(to)).toEqual(before);
    messages.push((error as Error).message);
  }
  expect(sha(await readFile(join(dir, 'src.lila')))).toBe(source);
  expect(messages[0]).toBe(messages[1]);
  return messages[0]!;
}

describe('a name with thousands of folders (#1079)', () => {
  it.each([8_000, 30_000])('%i folders: refused in little time, nothing written', async (folders) => {
    const read = await archive(six({ [`extra/${'a/'.repeat(folders)}x`]: strToU8('x') }));
    const start = performance.now();
    const message = await refused(read);
    expect(message).toContain('the path "extra/a/a/');
    // Well under a second when linear; building every folder of the name takes gigabytes.
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('writes a deep name the system can hold, and the folders beside it', async () => {
    const deep = `extra/${'a/'.repeat(100)}`;
    const read = await archive(six({ [`${deep}x`]: strToU8('x'), [`${deep}b/y`]: strToU8('y'), 'extra/c/z': strToU8('z') }));
    const to = join(dir, 'deep');
    await mkdir(to);
    await copy(to, read);
    expect([await readFile(join(to, `${deep}x`), 'utf8'), await readFile(join(to, `${deep}b/y`), 'utf8'), await readFile(join(to, 'extra/c/z'), 'utf8')]).toEqual(['x', 'y', 'z']);
  });
});

describe('names no folder can hold (#981)', () => {
  it('the limits are those of the contract', () => {
    expect([TEMP_SUFFIX_BYTES, MAX_SEGMENT_BYTES]).toEqual([50, 205]);
    expect(Buffer.byteLength(`.prev-9999999-${crypto.randomUUID()}`)).toBe(TEMP_SUFFIX_BYTES);
  });

  it.each([
    ['a NUL', 'attachments/a\0b.pdf', 'holds a NUL character (U+0000)'],
    ['a NUL in a folder', 'extra\0/b.txt', 'holds a NUL character (U+0000)'],
    ['a last segment of 206 bytes', `extra/${'n'.repeat(206)}`, 'has a file name longer than 205 bytes'],
    ['206 bytes in 103 characters', `extra/${'é'.repeat(103)}`, 'has a file name longer than 205 bytes'],
    ['a last segment of 206 bytes before collapsed ones', `extra/${'n'.repeat(206)}/.`, 'has a file name longer than 205 bytes'],
    ['a folder of 256 bytes', `extra/${'d'.repeat(256)}/x/b.txt`, 'has a part longer than 255 bytes'],
  ])('refuses %s, nothing written', async (_, name, why) => {
    const message = await refused(await archive(six({ [name]: strToU8('x') })));
    expect(message).toBe(`the copy to a folder was not written: the entry ${JSON.stringify(name)} ${why}, so no folder can hold it. Rename or remove it in the source, then save again.`);
    expect(message).not.toContain('\0');
  });

  it('refuses a name of the document itself', async () => {
    const read = await archive(hotelLila(1));
    const long = `${'s'.repeat(206 - '.scenario.json'.length)}.scenario.json`;
    const [scenario] = Object.values(read.document.scenarios);
    await mkdir(join(dir, 'to'));
    await expect(copy(join(dir, 'to'), read, { ...read.document, scenarios: { [long]: scenario! } })).rejects.toMatchObject({ code: 'LILA-ENTRY-PATH' });
    expect(await tree(join(dir, 'to'))).toEqual([]);
  });

  it('writes a last segment of 205 bytes and a folder of 255, also over existing files with a 7-digit pid', async () => {
    const names = [`extra/${'n'.repeat(205)}`, `extra/${'é'.repeat(102)}n`, `${'d'.repeat(255)}/b.txt`];
    const of = (text: string): Zippable => six(Object.fromEntries(names.map((name) => [name, strToU8(text)])));
    const to = join(dir, 'to');
    await mkdir(to);
    const pid = Object.getOwnPropertyDescriptor(process, 'pid')!;
    Object.defineProperty(process, 'pid', { ...pid, value: 9_999_999 });
    try {
      for (const text of ['first', 'second']) {
        const suffixes = new Set<number>();
        await copy(to, await archive(of(text)), undefined, {
          rename: async (from, target) => {
            // The previous file is kept beside the destination (a hard link, #1031) before it is replaced.
            for (const name of await readdir(dirname(target))) {
              if (name.startsWith(`${basename(target)}.prev-`)) suffixes.add(Buffer.byteLength(name) - Buffer.byteLength(basename(target)));
            }
            await rename(from, target);
          },
        });
        expect([...suffixes]).toEqual(text === 'first' ? [] : [TEMP_SUFFIX_BYTES]);
        for (const name of names) expect(await readFile(join(to, name), 'utf8')).toBe(text);
      }
    } finally {
      Object.defineProperty(process, 'pid', pid);
    }
    expect((await tree(to)).filter((name) => /\.(tmp|prev)-/.test(name))).toEqual([]);
  });

  it('refuses from a source folder too (one written by another program)', async () => {
    const src = join(dir, 'src');
    await mkdir(src);
    await copy(src, await archive(six()));
    const name = `attachments/${'n'.repeat(206)}`;
    await writeFile(join(src, name), 'x');
    const read = await readProjectFolder(src);
    await mkdir(join(dir, 'to'));
    await expect(writeProjectFolder(join(dir, 'to'), read.document, { saveAs: true, kept: keptFromFolder(src, read.kept) })).rejects.toMatchObject({
      code: 'LILA-ENTRY-PATH',
      message: expect.stringContaining(JSON.stringify(name)) as string,
    });
    expect(await tree(join(dir, 'to'))).toEqual([]);
  });
});

describe('a path too long for the destination (#981)', () => {
  it('25 folders of 200 bytes: every name fits and the system refuses the path', async () => {
    const name = `extra/${`${'d'.repeat(200)}/`.repeat(25)}x`;
    expect(await refused(await archive(six({ [name]: strToU8('x') })))).toMatch(/^the copy to a folder was not written: the path "extra\/d+.*" is too long for the destination\./);
  });

  it('a path that fits without the suffix of the writer: the folders already created are removed', async () => {
    // On Linux (4,095 bytes) everything but the temporary file fits; where the limit is lower it fails earlier.
    const room = 4_095 - Buffer.byteLength(join(dir, 'empty', 'extra')) - 1 - 20;
    const name = `extra/${`${'d'.repeat(99)}/`.repeat(Math.floor(room / 100) - 1)}${'n'.repeat(100 + (room % 100))}`;
    expect(await refused(await archive(six({ [name]: strToU8('x') })))).not.toMatch(/\.(tmp|prev)-/);
  });

  // A version 1 document and a repository have a writer each.
  it.each([['version 1', () => ({ ...unzipSync(hotelLila(1)) })], ['repository', () => six()]])('%s: injected in mkdir, writeFile and rename', async (_, entries) => {
    const read = await archive({ ...entries(), 'extra/deep/a.txt': strToU8('x') });
    for (const step of ['mkdir', 'writeFile', 'rename', 'no path']) {
      const to = join(dir, step);
      await mkdir(to);
      let fired = 0;
      const last = join(to, 'extra', 'deep');
      const throwing = (path: string | undefined): Error => ((fired += 1), tooLong(path));
      if (step === 'mkdir') fail = (path) => (path === last ? throwing(path) : null);
      if (step === 'writeFile') fail = (path) => (path.startsWith(join(to, 'lila-project.json.tmp-')) ? throwing(path) : null);
      const fsImpl: WriteProjectFsImpl = {
        rename: async (from, target) => {
          if ((step === 'rename' || step === 'no path') && target === join(to, 'lila-project.json')) throw throwing(step === 'rename' ? from : undefined);
          await rename(from, target);
        },
      };
      const error = await copy(to, read, undefined, fsImpl).then(() => null, (e: unknown) => e);
      fail = () => null;
      expect(fired, step).toBe(1);
      const named = step === 'mkdir' ? 'the path "extra/deep"' : step === 'no path' ? 'a path' : 'the path "lila-project.json"';
      expect(error).toMatchObject({
        code: 'LILA-ENTRY-PATH',
        message: `the copy to a folder was not written: ${named} is too long for the destination. Choose a folder with a shorter path, or a shorter name, then save again.`,
      });
      expect(await tree(to), step).toEqual([]);
      expect(() => asProjectIOError(error)).toThrow(expect.objectContaining({ code: 'E-ENTRY-PATH' }));
    }
  });

  it('any other failure, and a save in place, keep their own error', async () => {
    const read = await archive(six());
    const to = join(dir, 'to');
    await mkdir(to);
    const full = Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    await expect(copy(to, read, undefined, { rename: () => Promise.reject(full) })).rejects.toBe(full);
    const long = tooLong(to);
    await expect(writeProjectFolder(to, read.document, {}, { rename: () => Promise.reject(long) })).rejects.toBe(long);
  });
});

describe('what a copy to a folder already did right (#981)', () => {
  it('an entry flagged as a symbolic link is written as a regular file with its text', async () => {
    const read = await archive(six({ 'attachments/link': [strToU8('/etc/passwd'), { os: 3, attrs: 0o120777 << 16 }] }));
    const to = join(dir, 'to');
    await mkdir(to);
    await copy(to, read);
    const info = await lstat(join(to, 'attachments/link'));
    expect([info.isFile(), info.isSymbolicLink()]).toEqual([true, false]);
    expect(await readFile(join(to, 'attachments/link'), 'utf8')).toBe('/etc/passwd');
  });

  // sha256 of the sorted `<name> <sha256>` lines of the folder, taken on the base before #981.
  const released = (name: string) => async (): Promise<Uint8Array> => new Uint8Array(await readFile(new URL(`../fixtures/released-lila/${name}.lila`, import.meta.url)));
  it.each<[string, () => Uint8Array | Promise<Uint8Array>, string]>([
    ['released v1', released('v1'), '7e1d14ffebb765167bb408e1c40f4bba7777fd4e208790ae2d01152ae08072e0'],
    ['released loose model', released('legacy-loose-model-v1'), 'a48fc28d096568a6d0d7668bca06e5c308f4fef6fe64ef65963001922db644d9'],
    ['released v2', released('v2-two-processes'), '36fd1349fc92d52d43142469766523a61589a63187d2392a373b93760caff5d1'],
    ['Hotel v1', () => hotelLila(1), '910d0e102c690f94740f09ab817421d69244305631a58ae57ea26385ea6a46ef'],
    ['Hotel v2', () => hotelLila(2), '0839eb203bce6ebc37928f128d9e9aec3f3f07bb02daff2c3ef34d2524959daa'],
    ['Hotel catalog', () => encodeLila(hotelRepository()), '1d57f9e238d79a8c31fc06fd66c978bb0a357564d229a87543470d5dc67ba60d'],
    ['Hotel maps', () => hotelWithMaps(), '55fc1ad8fc00dfa8dfa536726bc0fb7a716e41f0ad6173b453f98ba3c2aee324'],
  ])('%s: the same files as before', async (_, bytes, golden) => {
    const read = await archive(await bytes());
    const to = join(dir, 'to');
    await mkdir(to);
    await copy(to, read);
    expect(sha(strToU8((await tree(to)).join('\n')))).toBe(golden);
  });
});
