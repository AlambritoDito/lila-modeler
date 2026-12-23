/** #1331: a folder or file of a project folder replaced by a symlink during a save is not followed. */
import { lstatSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { unzipSync } from 'fflate';
import { afterAll, describe, expect, test, vi } from 'vitest';

import type { CatalogObject, ProjectDocument } from '../../src/project/index.js';
import { keptFromPreserved, readLilaFile, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';
import type { WriteProjectFsImpl } from '../../src/project-fs/index.js';
import { attachmentsHotel, sha256 } from '../project/fixtures/attachments-hotel.js';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../project/fixtures/maps-hotel.js';
import { TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { versionsQualityLila } from '../project/fixtures/quality-versions.js';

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
      const [outside, aside] = [join(await temp(), 'decoy'), join(await temp(), 'aside')];
      await cp(path, outside, { recursive: true });
      await rename(path, aside);
      await symlink(outside, path);
      done = { outside, aside, before: await tree(outside) };
    },
    check: async (): Promise<void> => {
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
  const outcome = await save(fs).then(
    () => 'saved',
    (error: { code?: string }) => error.code ?? 'error',
  );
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
