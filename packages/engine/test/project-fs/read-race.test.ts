/**
 * #1339: what a read records is the state the file had before it was read, so a save another program
 * makes while it is being opened is `E-CAMBIO-EXTERNO` on the next save, never written over.
 */
import { mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeLila, type ProjectDocument } from '../../src/project/index.js';
import { isOwnSnapshot, readLilaFile, readProjectFolder, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';

/** Puts `from` at `path` between the first `stat` of `path` and its answer. */
const arrives = vi.hoisted(() => ({ path: '', from: '' }));
/** Runs once, between the read of `path` and the moment its reader gets the bytes. */
const race = vi.hoisted(() => ({ path: '', then: async (): Promise<void> => {} }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    stat: (async (path: string, options: never) => {
      const info = fs.stat(path, options);
      if (path !== arrives.path) return info;
      arrives.path = '';
      return info.finally(() => fs.rename(arrives.from, path));
    }) as typeof fs.stat,
    readFile: (async (path: string, options: never) => {
      const bytes = await fs.readFile(path, options);
      if (path === race.path) {
        race.path = '';
        await race.then();
      }
      return bytes;
    }) as typeof fs.readFile,
  };
});

/** Another program saves `content` over `path`, as an atomic writer does, during the next read of `path`. */
function duringReadOf(path: string, content: string | Uint8Array): void {
  race.path = path;
  race.then = async () => {
    await writeFile(`${path}.theirs`, content);
    await rename(`${path}.theirs`, path);
  };
}

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';
const THEIRS = `${XML}\n<!-- theirs -->`;
const project = (xml: string): ProjectDocument => ({
  version: 1,
  id: 'p1',
  name: 'p',
  model: { id: 'P', name: 'model.bpmn', xml, revision: 1 },
  scenarios: {},
  scenarioRevisions: {},
  runs: [],
});
const MANIFEST = JSON.stringify({ version: 1, id: 'p1', name: 'p', model: { id: 'P', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} });
const REFUSED = { code: 'E-CAMBIO-EXTERNO' };
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-read-race-'));
});
afterEach(async () => {
  race.path = '';
  await rm(dir, { recursive: true, force: true });
});

describe('a .lila saved by another program while it is opened (#1339)', () => {
  it('refuses the next save and keeps their bytes', async () => {
    const file = join(dir, 'p.lila');
    await writeFile(file, encodeLila(project(XML)));
    const theirs = encodeLila(project(THEIRS));
    duringReadOf(file, theirs);
    const { document } = await readLilaFile(file);
    expect(document.model.xml).toBe(XML);
    await expect(writeLilaFile(file, document)).rejects.toMatchObject(REFUSED);
    expect(new Uint8Array(await readFile(file))).toEqual(theirs);
  });

  // `file` is the link: the read, and so the replacement, is by that name.
  it.each(['link', 'target'])('through a symbolic link, saving by the %s', async (by) => {
    const target = join(dir, 'real.lila');
    const link = join(dir, 'link.lila');
    await writeFile(target, encodeLila(project(XML)));
    await symlink(target, link);
    const theirs = encodeLila(project(THEIRS));
    race.path = link;
    race.then = async () => {
      await writeFile(`${target}.theirs`, theirs);
      await rename(`${target}.theirs`, target);
    };
    const { document } = await readLilaFile(link);
    await expect(writeLilaFile(by === 'link' ? link : target, document)).rejects.toMatchObject(REFUSED);
    expect(new Uint8Array(await readFile(target))).toEqual(theirs);
  });

  it('a file that appears after the read began is recorded as changed', async () => {
    const file = join(dir, 'p.lila');
    const away = join(dir, 'away');
    await writeFile(away, encodeLila(project(XML)));
    // Not there for the state, there for the bytes: a sync tool's delete and create.
    arrives.path = file;
    arrives.from = away;
    const { document } = await readLilaFile(file);
    await expect(writeLilaFile(file, document)).rejects.toMatchObject(REFUSED);
  });

  it.each(['file', 'link'])('nothing changed outside: opens and saves, twice (%s)', async (by) => {
    const target = join(dir, 'real.lila');
    const file = by === 'link' ? join(dir, 'link.lila') : target;
    await writeFile(target, encodeLila(project(XML)));
    // A file system with coarse times.
    await utimes(target, 1_700_000_000, 1_700_000_000);
    if (by === 'link') await symlink(target, file);
    const { document } = await readLilaFile(file);
    // What the watcher asks, by the name that was opened.
    expect(await isOwnSnapshot(file)).toBe(true);
    // An antivirus or a sync tool that only touches the access time.
    await utimes(target, 1_800_000_000, 1_700_000_000);
    await writeLilaFile(file, document);
    await writeLilaFile(file, document);
    await writeLilaFile(file, (await readLilaFile(file)).document);
  });
});

describe('a folder file saved by another program while the folder is opened (#1339)', () => {
  const put = async (name: string, content: string): Promise<string> => {
    const path = join(dir, ...name.split('/'));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    return path;
  };

  it.each([
    'model.bpmn',
    'a.scenario.json',
    'catalog/role/role-1pzd7k2m9q4x.json',
    'maps/a.json',
    'records/kpi-observation/a.json',
    'records/quality.json',
    'records/process-version/a.json',
  ])('%s is not taken for seen', async (name) => {
    await put('model.bpmn', XML);
    await put('lila-project.json', MANIFEST);
    const path = await put(name, name === 'model.bpmn' ? XML : '{}');
    await readProjectFolder(dir);
    expect(await isOwnSnapshot(path)).toBe(true);
    duringReadOf(path, THEIRS);
    await readProjectFolder(dir);
    expect(await isOwnSnapshot(path)).toBe(false);
  });

  it('the manifest, when another `.bpmn` of the folder is opened', async () => {
    await put('other.bpmn', XML);
    const path = await put('lila-project.json', MANIFEST);
    await readProjectFolder(dir, 'other.bpmn');
    expect(await isOwnSnapshot(path)).toBe(true);
    duringReadOf(path, `${MANIFEST} `);
    await readProjectFolder(dir, 'other.bpmn');
    expect(await isOwnSnapshot(path)).toBe(false);
  });

  it.each(['model.bpmn', 'other.bpmn'])('%s: the next save is refused and their bytes stay', async (name) => {
    await put('lila-project.json', MANIFEST);
    const path = await put(name, XML);
    duringReadOf(path, THEIRS);
    const { document } = await readProjectFolder(dir, name);
    await expect(writeProjectFolder(dir, document, { modelFile: name, diagramOnly: name !== 'model.bpmn' })).rejects.toMatchObject(REFUSED);
    expect(await readFile(path, 'utf8')).toBe(THEIRS);
  });

  it('a model of a repository', async () => {
    const listed = (slug: string, id: string) => ({ slug, name: slug, model: { id, name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} });
    await put('lila-project.json', JSON.stringify({ version: 2, id: 'r', name: 'r', processes: [listed('a', 'P'), listed('b', 'Q')] }));
    await put('processes/b/model.bpmn', XML);
    const path = await put('processes/a/model.bpmn', XML);
    duringReadOf(path, THEIRS);
    const { document } = await readProjectFolder(dir);
    await expect(writeProjectFolder(dir, document)).rejects.toMatchObject(REFUSED);
    expect(await readFile(path, 'utf8')).toBe(THEIRS);
  });
});
