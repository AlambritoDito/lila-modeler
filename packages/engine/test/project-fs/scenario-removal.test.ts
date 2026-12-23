/**
 * #1359: a save in place deletes the scenario files the project no longer has, when this session
 * read or wrote them. A doubt keeps the file.
 */
import { link, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processesOf, withProcesses, type ProcessDocument, type ProjectDocument } from '../../src/project/index.js';
import {
  adoptDiskState,
  diskState,
  readLilaFile,
  readProjectFolder,
  readQuietly,
  writeLilaFile,
  writeProjectFolder,
} from '../../src/project-fs/index.js';

const A = 'as-is.scenario.json';
const B = 'to-be.scenario.json';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-scenarios-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const xml = (id: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d_${id}" targetNamespace="x"><bpmn:process id="${id}"/></bpmn:definitions>\n`;
const scenarios = (): ProjectDocument['scenarios'] => ({ [A]: { name: 'AS-IS' }, [B]: { name: 'TO-BE' } });
const processDocument = (slug: string): ProcessDocument => ({
  slug, name: slug, model: { id: `m-${slug}`, name: 'model.bpmn', xml: xml(`P_${slug}`), revision: 1 },
  scenarios: scenarios(), scenarioRevisions: {}, runs: [],
});
const single = (): ProjectDocument => {
  const { slug: _slug, name, ...process } = processDocument('one');
  return { version: 1, id: 'project-1', name, ...process };
};
const repository = (version3: boolean): ProjectDocument => {
  const processes = [processDocument('one'), processDocument('two')].map((p, i) => (version3 ? { ...p, id: `process-00000000000${i}` } : p));
  return withProcesses(version3 ? { ...single(), formatVersion: 3, catalog: [] } : single(), processes, { repository: true });
};

/** `document` with `change` applied to the scenarios of the process `slug` (of a one-process project, its own). */
function edit(document: ProjectDocument, change: (s: ProjectDocument['scenarios']) => ProjectDocument['scenarios'], slug = 'one'): ProjectDocument {
  if (document.process === undefined) return { ...document, scenarios: change(document.scenarios) };
  const processes = processesOf(document).map((p) => (p.slug === slug ? { ...p, scenarios: change(p.scenarios) } : p));
  return withProcesses(document, processes, { repository: true });
}
const without = (name: string) => ({ [name]: _gone, ...rest }: ProjectDocument['scenarios']): ProjectDocument['scenarios'] => rest;
const namesOf = (document: ProjectDocument, slug = 'one'): string[] =>
  Object.keys((document.process === undefined ? document : processesOf(document).find((p) => p.slug === slug)!).scenarios).sort();

const read = async (path: string): Promise<ProjectDocument> => (await readProjectFolder(path)).document;
const files = async (path: string): Promise<string[]> => (await readdir(path)).filter((f) => f.includes('.scenario.json')).sort();

/** A folder written by another program: this process has seen nothing of it until it reads it. */
async function theirs(document: ProjectDocument): Promise<{ path: string; scenarios: string }> {
  const made = join(dir, 'made');
  await writeProjectFolder(made, document).catch(async () => {
    await mkdir(made);
    await writeProjectFolder(made, document);
  });
  const path = join(dir, 'theirs');
  await rename(made, path);
  return { path, scenarios: document.process === undefined ? path : join(path, 'processes', 'one') };
}

const LAYOUTS: readonly (readonly [string, () => ProjectDocument])[] = [
  ['version 1', single],
  ['version 2', () => repository(false)],
  ['version 3', () => repository(true)],
];

interface Container {
  read(): Promise<ProjectDocument>;
  save(document: ProjectDocument): Promise<unknown>;
}
const CONTAINERS: readonly (readonly [string, (document: ProjectDocument) => Promise<Container>])[] = [
  ['.lila', async (document) => {
    const path = join(dir, 'p.lila');
    await writeLilaFile(path, document);
    return { read: async () => (await readLilaFile(path)).document, save: (d) => writeLilaFile(path, d) };
  }],
  ['folder', async (document) => {
    const { path } = await theirs(document);
    return { read: () => read(path), save: (d) => writeProjectFolder(path, d) };
  }],
];

it.each(LAYOUTS)('%s: a .lila and a folder end with the same scenarios', async (_layout, document) => {
  for (const [kind, make] of CONTAINERS) {
    const project = await make(document());
    const opened = await project.read();
    const names = async (slug?: string): Promise<string[]> => namesOf(await project.read(), slug);
    await project.save(edit(opened, without(B)));
    expect(await names(), `${kind}: removed`).toEqual([A]);
    if (opened.process !== undefined) expect(await names('two'), `${kind}: the other process`).toEqual([A, B]);

    await project.save(edit(edit(opened, without(B)), ({ [A]: a }) => ({ 'renamed.scenario.json': a! })));
    expect(await names(), `${kind}: renamed`).toEqual(['renamed.scenario.json']);

    await project.save(opened);
    expect(await names(), `${kind}: added again`).toEqual([A, B]);
    // Two saves in a row, then the name added again.
    await project.save(edit(opened, without(B)));
    await project.save(edit(opened, without(B)));
    await project.save(opened);
    expect(await names(), `${kind}: added again after two saves`).toEqual([A, B]);
    await project.save(edit(opened, () => ({})));
    expect(await names(), `${kind}: none left`).toEqual([]);
  }
});

describe('a scenario file a save in place keeps', () => {
  it.each(LAYOUTS)('%s: one this process never read', async (_layout, document) => {
    const { path, scenarios: folder } = await theirs(document());
    adoptDiskState(path, []); // a new process
    await writeProjectFolder(path, edit(document(), without(B)), { overwrite: true });
    expect(await files(folder)).toEqual([A, B]);
    // Read now, it is this process's to delete.
    await writeProjectFolder(path, edit(await read(path), without(B)), { overwrite: true });
    expect(await files(folder)).toEqual([A]);
  });

  it.each(LAYOUTS)('%s: one that does not read, one added after the read, a symbolic link and another spelling', async (_layout, document) => {
    const { path, scenarios: folder } = await theirs(document());
    await writeFile(join(folder, 'broken.scenario.json'), '{');
    await writeFile(join(folder, 'other.scenario.json'), '{}');
    await symlink(join(folder, A), join(folder, 'link.scenario.json'));
    const opened = await read(path);
    await writeFile(join(folder, 'added.scenario.json'), '{}');
    await rename(join(folder, 'other.scenario.json'), join(folder, 'Other.scenario.json'));
    const rest = edit(edit(opened, without(B)), without('other.scenario.json'));
    await writeProjectFolder(path, rest, { overwrite: true });
    expect(await files(folder)).toEqual(['Other.scenario.json', 'added.scenario.json', A, 'broken.scenario.json', 'link.scenario.json']);
  });

  it('one that was a scenario and no longer reads when read again', async () => {
    const { path } = await theirs(single());
    await read(path);
    await writeFile(join(path, B), '{ half');
    const again = await read(path);
    await writeProjectFolder(path, edit(again, without(A)));
    expect(await files(path)).toEqual([B]);
  });

  it('one deleted outside and made again by another program after a save', async () => {
    const { path } = await theirs(single());
    const opened = await read(path);
    await rm(join(path, B));
    await writeProjectFolder(path, edit(opened, without(B)));
    await writeFile(join(path, B), '{}');
    await writeProjectFolder(path, edit(opened, without(B)));
    await writeProjectFolder(path, edit(opened, () => ({})), { overwrite: true });
    expect(await files(path)).toEqual([B]);
  });

  it('the one the disk takes for a scenario the save writes', async () => {
    const { path } = await theirs(single());
    const opened = edit(await read(path), without(B));
    await writeProjectFolder(path, opened);
    // A hard link stands for a disk that takes both names for one file.
    await link(join(path, A), join(path, 'As-is.scenario.json'));
    await writeProjectFolder(path, edit(opened, ({ [A]: a }) => ({ 'As-is.scenario.json': a! })));
    expect(await files(path)).toEqual(['As-is.scenario.json', A]);
  });

  it('those of a process the save deletes, in a repository and at the root', async () => {
    const two = repository(false);
    const { path } = await theirs(two);
    const opened = await read(path);
    const rest = withProcesses(opened, [{ ...processesOf(opened)[0]!, scenarios: {} }, processDocument('three')], { repository: true });
    await writeProjectFolder(path, rest);
    expect(await files(join(path, 'processes', 'one'))).toEqual([]);
    expect(await files(join(path, 'processes', 'two'))).toEqual([A, B]);

    // A version 1 folder whose only process is replaced by another one before the next save.
    const root = join(dir, 'root');
    await mkdir(root);
    await writeProjectFolder(root, single());
    await writeProjectFolder(root, { ...single(), model: { ...single().model, id: 'm-other' }, scenarios: {} });
    expect(await files(root)).toEqual([A, B]);
  });

  it('every one, on a loose diagram or a copy to another folder', async () => {
    const { path } = await theirs(single());
    const opened = await read(path);
    await writeProjectFolder(path, edit(opened, () => ({})), { diagramOnly: true });
    await writeProjectFolder(join(dir, 'copy'), edit(opened, without(B)), { saveAs: true }).catch(async () => {
      await mkdir(join(dir, 'copy'));
      await writeProjectFolder(join(dir, 'copy'), edit(opened, without(B)), { saveAs: true });
    });
    expect(await files(path)).toEqual([A, B]);
    await writeProjectFolder(path, edit(opened, without(B)));
    expect(await files(path)).toEqual([A]);
  });
});

it('a process folder opened alone deletes on a whole save, and leaves the repository', async () => {
  const { path } = await theirs(repository(false));
  const process = join(path, 'processes', 'one');
  const opened = await read(process);
  await writeProjectFolder(process, edit(opened, without(B)));
  expect(await files(process)).toEqual([A]);
  expect(await files(join(path, 'processes', 'two'))).toEqual([A, B]);
});

it('the move from version 1 to a repository takes the removed scenario from the root', async () => {
  const { path } = await theirs(single());
  const opened = await read(path);
  const first = { ...processDocument('one'), name: opened.name, model: opened.model, scenarios: without(B)(opened.scenarios) };
  await writeProjectFolder(path, withProcesses(opened, [first, processDocument('two')], { repository: true }));
  expect(await files(path)).toEqual([]);
  expect(await files(join(path, 'processes', 'one'))).toEqual([A]);
});

it.each(LAYOUTS)('%s: one changed outside refuses the save, and goes only with overwrite', async (_layout, document) => {
  const { path, scenarios: folder } = await theirs(document());
  const opened = await read(path);
  await writeFile(join(folder, B), '{"name":"changed outside"}');
  const removed = edit({ ...opened, name: 'Renamed here' }, without(B));
  const manifest = await readFile(join(path, 'lila-project.json'), 'utf8');
  await expect(writeProjectFolder(path, removed)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
  expect(await readFile(join(folder, B), 'utf8')).toBe('{"name":"changed outside"}');
  expect(await readFile(join(path, 'lila-project.json'), 'utf8')).toBe(manifest);
  await writeProjectFolder(path, removed, { overwrite: true });
  expect(await files(folder)).toEqual([A]);
});

it.each(LAYOUTS)('%s: a failure after the removal puts the scenario back', async (_layout, document) => {
  const { path, scenarios: folder } = await theirs(document());
  const opened = await read(path);
  const before = await readFile(join(folder, B), 'utf8');
  let moved = false;
  const failing = async (from: string, to: string): Promise<void> => {
    await rename(from, to);
    if (from === join(folder, B)) {
      moved = true;
      // The removal is the last step: fail right after it has moved the file aside.
      throw new Error('disk gone');
    }
  };
  await expect(writeProjectFolder(path, edit(opened, without(B)), {}, { rename: failing })).rejects.toThrow('disk gone');
  expect(moved).toBe(true);
  // The step that threw is in the journal without having been marked done: its copy stays beside it.
  const left = await files(folder);
  const kept = left.includes(B) ? B : left.find((f) => f.startsWith(`${B}.prev-`))!;
  expect(await readFile(join(folder, kept), 'utf8')).toBe(before);
});

it.each(LAYOUTS)('%s: removed before a crash, it goes at the first save of the restored project', async (_layout, document) => {
  const { path, scenarios: folder } = await theirs(document());
  const opened = await read(path);
  const state = diskState(path);
  adoptDiskState(path, []); // the new process
  await writeFile(join(folder, 'added.scenario.json'), '{}');
  await readQuietly(() => readProjectFolder(path));
  adoptDiskState(path, state);
  await writeProjectFolder(path, edit(opened, without(B)));
  expect(await files(folder)).toEqual(['added.scenario.json', A]);
});
