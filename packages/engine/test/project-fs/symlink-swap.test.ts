/** #1331: a folder or file of a project folder replaced by a symlink during a save is not followed. */
import { lstatSync, realpathSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { unzipSync } from 'fflate';
import { afterAll, describe, expect, test, vi } from 'vitest';

import type { CatalogObject, ProjectDocument } from '../../src/project/index.js';
import { keptFromPreserved, readLilaFile, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';
import { commitProjectFiles } from '../../src/project-fs/projectIO.js';
import type { WriteProjectFsImpl } from '../../src/project-fs/index.js';
import { attachmentsHotel, sha256 } from '../project/fixtures/attachments-hotel.js';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../project/fixtures/maps-hotel.js';
import { TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { versionsQualityLila } from '../project/fixtures/quality-versions.js';

/** Called after every file operation of the kinds below, with its path: the moment another program acts. */
const after = vi.hoisted(() => ({ hook: undefined as ((op: string, path: string) => Promise<void>) | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const wrapped = Object.fromEntries(
    (['writeFile', 'mkdir', 'readdir', 'link', 'unlink'] as const).map((op) => [
      op,
      async (...args: unknown[]) => {
        const result = await (fs[op] as (...a: unknown[]) => Promise<unknown>)(...args);
        await after.hook?.(op, String(args[op === 'link' ? 1 : 0]));
        return result;
      },
    ]),
  );
  return { ...fs, ...wrapped };
});

// Only the save's own checks call `lstatSync`: counted, not timed.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, lstatSync: vi.fn(fs.lstatSync) };
});

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-swap-'));
  dirs.push(dir);
  return dir;
}

/** What is at `path`, relative, with the sha256 of each file. */
async function tree(path: string, rel = ''): Promise<Record<string, string>> {
  const at = join(path, rel);
  if (!(await readdir(at).then(() => true, () => false))) return { [rel]: sha256(await readFile(at)) };
  const found: Record<string, string> = {};
  for (const entry of await readdir(at, { withFileTypes: true })) {
    const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, { [`${name}/`]: '' }, await tree(path, name));
    else found[name] = entry.isSymbolicLink() ? 'link' : sha256(await readFile(join(path, name)));
  }
  return found;
}

/**
 * Another program: moves `path` aside and puts a symlink to a copy of it in its place, so whatever
 * follows the link finds the names it expects. `check` compares the copy, then puts `path` back.
 */
function intruder(path: string) {
  let done: { outside: string; aside: string; before: Record<string, string> } | undefined;
  return {
    swap: async (): Promise<void> => {
      if (done !== undefined) return;
      const hook = after.hook;
      after.hook = undefined; // this program's own reads
      const [outside, aside] = [join(await temp(), 'decoy'), join(await temp(), 'aside')];
      await cp(path, outside, { recursive: true });
      await rename(path, aside);
      await symlink(outside, path);
      done = { outside, aside, before: await tree(outside) };
      after.hook = hook;
    },
    check: async (): Promise<void> => {
      after.hook = undefined;
      expect(done, 'swapped').toBeDefined();
      expect(await tree(done!.outside), 'behind the link').toEqual(done!.before);
      await rm(path);
      await rename(done!.aside, path);
    },
  };
}

/** A project folder reached through a linked parent and being itself a link: both are legitimate. */
async function projectFolder(lila: Uint8Array): Promise<{ dir: string; document: ProjectDocument }> {
  const [base, file] = [await temp(), join(await temp(), 'source.lila')];
  await mkdir(join(base, 'real/actual'), { recursive: true });
  await symlink(join(base, 'real'), join(base, 'via'));
  await symlink(join(base, 'real/actual'), join(base, 'real/project'));
  const dir = join(base, 'via/project');
  await writeFile(file, lila);
  const { document, preserved } = await readLilaFile(file);
  await writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) });
  return { dir, document: (await readProjectFolder(dir)).document };
}

/** Every file of `before` is at its name, or in the `.prev-*` copy beside it. */
function expectKept(before: Record<string, string>, after: Record<string, string>): void {
  for (const [name, hash] of Object.entries(before)) {
    const held = Object.entries(after).filter(([other]) => other === name || other.startsWith(`${name}.prev-`));
    expect(held.map(([, found]) => found), name).toContain(hash);
  }
}

type Point = 'temporaries' | 'renames' | 'rollback' | 'cleanup';

/** Saves `next` over `dir`, the intruder acting at `point`, and checks both sides of the link. */
async function swapped(open: () => Promise<{ dir: string; save: (fs: WriteProjectFsImpl) => Promise<unknown> }>, path: string, point: Point): Promise<void> {
  // The number of renames of this save, from a run nobody disturbs.
  let renames = 0;
  if (point === 'cleanup') {
    const quiet = await open();
    await quiet.save({ rename: async (from, to) => (renames++, await rename(from, to)) });
  }
  const { dir, save } = await open();
  const before = await tree(dir);
  const other = intruder(join(dir, path));
  let calls = 0;
  const fs: WriteProjectFsImpl =
    point === 'temporaries'
      ? { preflighted: other.swap }
      : {
          rename: async (from, to) => {
            // The manifest is renamed after every write under the project's folders.
            if (point === 'rollback' && to.endsWith('lila-project.json')) {
              await other.swap();
              throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
            }
            await rename(from, to);
            // A process model is renamed before every write under `catalog/`, `maps/` and `records/`.
            const first = point === 'renames' && (to.endsWith('model.bpmn') || (to.includes('/attachments/') && !to.includes('/a/b/')));
            if (first || (point === 'cleanup' && ++calls === renames)) await other.swap();
          },
        };
  vi.mocked(lstatSync).mockClear();
  const outcome = await save(fs).then(
    () => 'saved',
    (error: { code?: string }) => error.code ?? 'error',
  );
  // The project folder and what is above it may be links: nothing there is any business of the checks.
  for (const [asked] of vi.mocked(lstatSync).mock.calls) expect(String(asked).startsWith(join(dir, '/')), String(asked)).toBe(true);
  await other.check();
  const after = await tree(dir);
  if (point === 'cleanup') return void expect(outcome).toBe('saved');
  if (point === 'rollback') {
    expect(['ENOSPC', 'E-RECUPERACION-PENDIENTE']).toContain(outcome);
    return expectKept(before, after);
  }
  // The process model was renamed inside the folder that is now behind the link: it is not undone through it.
  if (point === 'renames' && path.startsWith('processes')) {
    expect(outcome).toBe('E-RECUPERACION-PENDIENTE');
    return expectKept(before, after);
  }
  expect(outcome).toBe('E-SYMLINK');
  for (const [name, hash] of Object.entries(before)) expect(after[name], name).toBe(hash);
}

const fixture = await versionsQualityLila({ [HOTEL_MAP_ENTRY]: HOTEL_MAP, [TIME_ENTRY]: TIME });
const TYPE = Object.keys(unzipSync(fixture))
  .filter((name) => /^catalog\/[^/]+\/[^/]+\.json$/.test(name))
  .sort()[0]!;
const PROCESS = Object.keys(unzipSync(fixture))
  .find((name) => /^processes\/[^/]+\/model\.bpmn$/.test(name))!
  .split('/')[1]!;

/** A save that writes under `catalog/`, `maps/` and `processes/`, and removes under `catalog/` and `records/`. */
function changed(document: ProjectDocument): ProjectDocument {
  const [gone, ...objects] = [...(document.catalog ?? [])].sort((a, b) => (`${a.type}/${a.id}` < `${b.type}/${b.id}` ? 1 : -1));
  expect(gone).toBeDefined();
  return {
    ...document,
    catalog: objects.map((object) => ({ ...object, name: `${object.name} (renamed)` }) as CatalogObject),
    maps: (document.maps ?? []).map((map) => ({ ...map, name: `${map.name} (renamed)` })),
    measurements: [],
  };
}

describe('a folder swapped for a symlink during a save in place (#1331)', () => {
  const open = async () => {
    const { dir, document } = await projectFolder(fixture);
    return { dir, save: (fs: WriteProjectFsImpl) => writeProjectFolder(dir, changed(document), { baseline: document }, fs) };
  };
  const folders = [
    'catalog',
    dirname(TYPE),
    TYPE,
    'maps',
    'records',
    'records/kpi-observation',
    'processes',
    `processes/${PROCESS}`,
  ];
  // Left out, as nothing is done there through the link: the clean-up beside a swapped file, and the
  // rollback under `records/`, whose removals come after the manifest.
  const cases = folders
    .flatMap((path) => (['temporaries', 'renames', 'rollback', 'cleanup'] as const).map((point) => [path, point] as const))
    .filter(([path, point]) => !(path === TYPE && point === 'cleanup') && !(path.startsWith('records') && point === 'rollback'));
  test.each(cases)(
    '%s, at %s: nothing behind the link is touched',
    async (path, point) => swapped(open, path, point),
  );
});

describe('a copy over a folder with a deep foreign name (#1331)', () => {
  const FOLDERS = 'attachments/a/b/c/d/e/f';
  const lila = (byte: number): Uint8Array => attachmentsHotel({ [`${FOLDERS}/file`]: new Uint8Array([byte]) });
  const open = async () => {
    const { dir } = await projectFolder(lila(1));
    const source = join(await temp(), 'next.lila');
    await writeFile(source, lila(2));
    const { document, preserved } = await readLilaFile(source);
    return { dir, save: (fs: WriteProjectFsImpl) => writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) }, fs) };
  };
  test.each(
    ['attachments/a/b', 'attachments/a/b/c/d', FOLDERS].flatMap((path) =>
      (['temporaries', 'renames', 'rollback', 'cleanup'] as const).map((point) => [path, point] as const),
    ),
  )('%s, at %s: nothing behind the link is touched', async (path, point) => swapped(open, path, point));
});

describe('the checks of a save are linear (#1331)', () => {
  const asked = async (entries: Record<string, Uint8Array>): Promise<number> => {
    const source = join(await temp(), 'source.lila');
    await writeFile(source, attachmentsHotel(entries));
    const { document, preserved } = await readLilaFile(source);
    const dir = await temp();
    await writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) });
    vi.mocked(lstatSync).mockClear();
    await writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) });
    return vi.mocked(lstatSync).mock.calls.length;
  };

  test('each file and each folder of a deep name costs a fixed number of lstat calls', { timeout: 30_000 }, async () => {
    const names = (files: number, depth: number): Record<string, Uint8Array> =>
      Object.fromEntries(Array.from({ length: files }, (_, i) => [`attachments/${'d/'.repeat(depth)}f${i}`, new Uint8Array([1])]));
    const none = await asked({});
    const [shallow, deep, deeper] = [await asked(names(50, 3)), await asked(names(50, 200)), await asked(names(100, 200))];
    // Asked at all: before the temporary, before each rename and before the clean-up.
    expect(shallow - none).toBeGreaterThan(50 * 8);
    // 197 more folders: a handful of calls each, not one per file.
    expect(deep - shallow).toBeLessThan(197 * 8 + 50 * 12);
    // 50 more files in the same folders: nothing per folder of their depth.
    expect(deeper - deep).toBeLessThan(50 * 40);
  });
});

/** A save and the folder another program swaps during it, as `arm` says when. */
interface Case {
  readonly name: string;
  readonly swap: string;
  readonly open: () => Promise<{ dir: string; save: (fs: WriteProjectFsImpl) => Promise<unknown> }>;
  readonly arm: (swap: () => Promise<void>, dir: string) => WriteProjectFsImpl | Promise<WriteProjectFsImpl>;
  readonly outcome: string;
}

/** A copy of an archive holding `next` over a folder saved from one holding `first`. */
const copyOver = (first: Record<string, number>, next: Record<string, number>) => async () => {
  const lila = (names: Record<string, number>): Uint8Array =>
    attachmentsHotel(Object.fromEntries(Object.entries(names).map(([name, byte]) => [`attachments/${name}`, new Uint8Array([byte])])));
  const { dir } = await projectFolder(lila(first));
  const source = join(await temp(), 'next.lila');
  await writeFile(source, lila(next));
  const { document, preserved } = await readLilaFile(source);
  return { dir, save: (fs: WriteProjectFsImpl) => writeProjectFolder(dir, document, { saveAs: true, kept: keptFromPreserved(preserved) }, fs) };
};
const inPlace = async () => {
  const { dir, document } = await projectFolder(fixture);
  return { dir, save: (fs: WriteProjectFsImpl) => writeProjectFolder(dir, changed(document), { baseline: document }, fs) };
};
/** `commitProjectFiles` over two files of one folder, as `patch_scenario` on a folder writes. */
const commit = async () => {
  const { dir } = await projectFolder(fixture);
  const writes = ['a.json', 'b.json'].map((name) => ({ dest: join(dir, 'processes', PROCESS, name), content: '{}\n' }));
  return { dir, save: (fs: WriteProjectFsImpl) => commitProjectFiles(dir, writes, fs) };
};

const at = (op: string, part: string, swap: () => Promise<void>): WriteProjectFsImpl => {
  after.hook = async (done, path) => {
    if (done === op && path.includes(part)) await swap();
  };
  return {};
};
const renamed = (part: string, swap: () => Promise<void>): WriteProjectFsImpl => ({
  rename: async (from, to) => {
    await rename(from, to);
    if (to.includes(part)) await swap();
  },
});

const DEEP = 'a/b/c/d/e/f';
const written = (byte: number): Record<string, number> => ({ [`${DEEP}/one`]: byte, [`${DEEP}/three`]: byte, [`${DEEP}/two`]: byte });
const removed = { 'a/b/old/x/y/1': 1, 'a/b/old/x/y/2': 1, 'a/b/old/x/y/3': 1 };
/** `c` moved aside with a link to it in its place, and its deepest folder replaced by a copy. */
const linkToItself = async (dir: string): Promise<void> => {
  const [c, aside] = [join(dir, 'attachments/a/b/c'), join(await temp(), 'aside')];
  await rename(c, aside);
  await symlink(aside, c);
  await rename(join(aside, 'd/e/f'), join(aside, 'd/e/old'));
  await cp(join(aside, 'd/e/old'), join(aside, 'd/e/f'), { recursive: true });
};
const siblings = (byte: number): Record<string, number> => ({ 'a/b/c/d/e/f/one': byte, 'a/b/c/d/g/two': byte });

const CASES: Case[] = [
  {
    name: 'a deep folder in the middle of the renames into it',
    swap: 'attachments/a/b/c',
    open: copyOver(written(1), written(2)),
    arm: (swap) => renamed('/e/f/', swap),
    outcome: 'E-RECUPERACION-PENDIENTE',
  },
  {
    name: 'a deep folder in the middle of the removals from it',
    swap: 'attachments/a/b/old',
    open: copyOver(removed, { 'a/b/new': 2 }),
    arm: (swap) => ({
      rename: async (from, to) => {
        await rename(from, to);
        if (from.includes('/old/')) await swap();
      },
    }),
    outcome: 'E-RECUPERACION-PENDIENTE',
  },
  {
    name: 'a deep folder between a write into it and one into a sibling',
    swap: 'attachments/a/b/c',
    open: copyOver(siblings(1), siblings(2)),
    arm: (swap) => renamed('/e/f/one', swap),
    outcome: 'E-RECUPERACION-PENDIENTE',
  },
  { name: 'a deep file after the temporaries', swap: `attachments/${DEEP}/one`, open: copyOver(written(1), written(2)), arm: (swap) => ({ preflighted: swap }), outcome: 'E-SYMLINK' },
  { name: 'between two temporaries', swap: 'catalog', open: inPlace, arm: (swap) => at('writeFile', '/catalog/', swap), outcome: 'E-SYMLINK' },
  {
    name: 'between the previous copy and the final rename',
    swap: 'processes',
    open: inPlace,
    arm: (swap) => at('link', 'model.bpmn', swap),
    // The previous copy is already there, and is not removed through the link.
    outcome: 'E-RECUPERACION-PENDIENTE',
  },
  {
    name: 'before the copy that stands in for a hard link',
    swap: 'processes',
    open: inPlace,
    arm: (swap) => ({
      link: async () => {
        await swap();
        throw Object.assign(new Error('no hard links'), { code: 'EPERM' });
      },
    }),
    outcome: 'E-SYMLINK',
  },
  {
    name: 'between two new folders',
    swap: 'attachments',
    open: copyOver({ a: 1 }, { 'g/h/i/file': 2 }),
    arm: (swap) => at('mkdir', 'attachments/g', swap),
    outcome: 'E-SYMLINK',
  },
  {
    name: 'while the temporaries another writer left are listed',
    swap: 'processes',
    open: async () => {
      const opened = await inPlace();
      await writeFile(join(opened.dir, `processes/${PROCESS}/model.bpmn.tmp-1-00000000-0000-0000-0000-000000000000`), 'left');
      return opened;
    },
    arm: (swap) => ({ preflighted: async () => void at('readdir', `processes/${PROCESS}`, swap) }),
    outcome: 'E-SYMLINK',
  },
  {
    name: 'as the lock is lost',
    swap: 'processes',
    open: inPlace,
    arm: (swap, dir) =>
      at('link', 'model.bpmn', async () => {
        await writeFile(join(dir, 'lila-project.json.lock'), 'another writer');
        await swap();
      }),
    outcome: 'E-ARCHIVO-OCUPADO',
  },
  { name: 'between two temporaries of commitProjectFiles', swap: 'processes', open: commit, arm: (swap) => at('writeFile', '.tmp-', swap), outcome: 'E-SYMLINK' },
];

describe('a folder swapped right next to an operation (#1331)', () => {
  test.each(CASES)('$name: nothing behind the link is touched', async ({ swap, open, arm, outcome }) => {
    const { dir, save } = await open();
    const other = intruder(join(dir, swap));
    const fs = await arm(other.swap, dir);
    const found = await save(fs).then(
      () => 'saved',
      (error: { code?: string }) => error.code ?? 'error',
    );
    await other.check();
    expect(found).toBe(outcome);
  });

  test('in the middle of the final clean-up: the copies not removed yet are left', async () => {
    const files = (byte: number): Record<string, number> => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${DEEP}/${i}`, byte]));
    const { dir, save } = await copyOver(files(1), files(2))();
    const other = intruder(join(dir, 'attachments/a/b/c'));
    let once: Promise<void> | undefined;
    // The removals under way end first, and wait for the swap.
    after.hook = async (op, path) => {
      if (op === 'unlink' && path.includes('/e/f/')) await (once ??= new Promise((done) => setTimeout(done, 100)).then(other.swap));
    };
    await save({});
    await other.check();
    // Four at a time: had all been asked about before the first removal, none would be left.
    expect(Object.keys(await tree(dir)).filter((name) => name.includes('/e/f/') && name.includes('.prev-'))).toHaveLength(8);
  });

  test('another folder at a known name has every folder above it asked again', async () => {
    const { dir, save } = await copyOver(written(1), written(2))();
    let once: Promise<void> | undefined;
    // `d` and `e` are still the folders seen before: only `f` tells that something happened.
    const found = await save(renamed('/e/f/', () => (once ??= linkToItself(dir)))).then(() => 'saved', (error: { code?: string }) => error.code);
    expect(found).toBe('E-RECUPERACION-PENDIENTE');
  });
});

describe('a deep folder swapped in the middle of a rollback (#1331)', () => {
  // Attachments are written by name and undone from the last one: `d/e/f` before `d/a`, after `d/z`.
  test.each([
    ['d/a', 'd/e/f'],
    ['d/z', 'd/z'],
  ])('with the sibling %s, while %s is undone: every file not restored is listed', async (sibling, undone) => {
    const files = (byte: number): Record<string, number> => ({ ...written(byte), [`a/b/c/${sibling}/one`]: byte, [`a/b/c/${sibling}/two`]: byte });
    const { dir, save } = await copyOver(files(1), files(2))();
    const before = await tree(dir);
    const other = intruder(join(dir, 'attachments/a/b/c'));
    const restored: string[] = [];
    const error = await save({
      rename: async (from, to) => {
        if (to.endsWith('lila-project.json')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        await rename(from, to);
        if (!from.includes('.prev-') || !to.includes('/c/d/')) return;
        restored.push(relative(dir, to));
        await other.swap();
      },
    }).then(() => undefined, (e: { code?: string }) => e);
    await other.check();
    expect(error?.code).toBe('E-RECUPERACION-PENDIENTE');
    expect(restored).toHaveLength(1);
    expect(dirname(restored[0]!)).toBe(join('attachments/a/b/c', undone));
    const now = await tree(dir);
    const { pending } = JSON.parse(await readFile(join(dir, 'lila-recovery.json'), 'utf8')) as { pending: string[] };
    const listed = pending.map((path) => relative(dir, path));
    const left = Object.keys(before).filter((name) => now[name] !== before[name]);
    expect(left).toHaveLength(4);
    expect(listed.map((name) => name.replace(/\.prev-.*$/, '')).sort()).toEqual(left.sort());
    for (const name of listed) expect(now[name], name).toBe(before[name.replace(/\.prev-.*$/, '')]);
  });
});

describe('identities a file system does not keep (#1331)', () => {
  /** `lstatSync` answering `ino` for every inode, as some Windows and network file systems do; `dev` likewise. */
  async function faking<T>(ino: (path: string) => bigint, work: () => Promise<T>, dev?: (path: string) => bigint): Promise<T> {
    const real = (await vi.importActual<typeof import('node:fs')>('node:fs')).lstatSync;
    const fake = vi.mocked(lstatSync);
    fake.mockImplementation(((path: string, options: { bigint: true }) => {
      const info = real(path, options);
      // Without `bigint` the answer is a rounded number, as the real one.
      const as = (id: bigint): bigint => (typeof info.ino === 'bigint' ? id : (Number(id) as unknown as bigint));
      info.ino = as(ino(path));
      if (dev !== undefined) info.dev = as(dev(path));
      return info;
    }) as typeof lstatSync);
    try {
      return await work();
    } finally {
      fake.mockImplementation(real);
    }
  }
  let next = 0n;
  test.each([
    ['0', () => 0n],
    ['a new one at each call', () => ++next],
    ['larger than a safe integer', () => 2n ** 64n - 1n],
  ])('%s: a good save is not refused', async (_, ino) => {
    const { dir, save } = await copyOver({ ...written(1), ...removed }, written(2))();
    await faking(ino, () => save({}));
    expect(await readFile(join(dir, `attachments/${DEEP}/two`))).toEqual(Buffer.from([2]));
  });

  // The folder behind the link is told apart by one of the two numbers alone.
  const outside = (path: string): bigint => (realpathSync(path).includes('decoy') ? 1n : 0n);
  test.each([
    ['the same inode numbers on another disk', () => 7n, outside],
    ['inode numbers a double cannot tell apart', (path: string) => 2n ** 63n + outside(path), undefined],
  ])('%s: a deep folder swapped between two renames is noticed', async (_, ino, dev) => {
    const { dir, save } = await copyOver(written(1), written(2))();
    const other = intruder(join(dir, 'attachments/a/b/c'));
    const found = await faking(ino, () => save(renamed('/e/f/', other.swap)).then(() => 'saved', (error: { code?: string }) => error.code), dev);
    await other.check();
    expect(found).toBe('E-RECUPERACION-PENDIENTE');
  });

  test('0: the top folders are still asked before every operation', async () => {
    const { dir, save } = await copyOver(written(1), written(2))();
    const other = intruder(join(dir, 'attachments/a/b'));
    const found = await faking(
      () => 0n,
      () => save(renamed('/e/f/', other.swap)).then(() => 'saved', (error: { code?: string }) => error.code),
    );
    await other.check();
    expect(found).toBe('E-RECUPERACION-PENDIENTE');
  });
});
