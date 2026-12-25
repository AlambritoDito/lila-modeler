/**
 * #1359: a save in place deletes the scenario files the project no longer has, when this session
 * read or wrote them. A doubt keeps the file.
 */
import { cp, link, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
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
let folders = 0;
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
  const made = join(dir, `made-${++folders}`);
  await writeProjectFolder(made, document).catch(async () => {
    await mkdir(made);
    await writeProjectFolder(made, document);
  });
  const path = join(dir, `theirs-${folders}`);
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
    await writeProjectFolder(path, edit(document(), without(B)), { overwrite: true });
    expect(await files(folder)).toEqual([A, B]);
    // What it wrote is its own to delete; reading now does not make the rest so.
    await writeProjectFolder(path, edit(await read(path), () => ({})), { overwrite: true });
    expect(await files(folder)).toEqual([B]);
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
    // #1399: none is deleted, and none is left for the new process to read.
    expect(await files(root)).toEqual([]);
    expect(await files(join(root, 'processes', 'one-old'))).toEqual([A, B]);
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

describe('another program turns the open version 1 folder into a repository (#1506)', () => {
  const C = 'added.scenario.json';

  /** Another program saves over `path`, as a second process of this machine would: this one sees none of it. */
  async function another(path: string, change: (document: ProjectDocument) => ProjectDocument | Promise<ProjectDocument>): Promise<void> {
    const other = join(dir, `other-${++folders}`);
    await cp(path, other, { recursive: true });
    await writeProjectFolder(other, await change(await read(other)), { overwrite: true });
    await rm(path, { recursive: true });
    await cp(other, path, { recursive: true });
  }
  const adding = (...slugs: string[]) => (document: ProjectDocument): ProjectDocument =>
    withProcesses(document, [...processesOf(document), ...slugs.map(processDocument)], { repository: true });
  /** A version 1 folder this session has read. */
  async function opened(): Promise<{ path: string; document: ProjectDocument }> {
    const { path } = await theirs(single());
    return { path, document: await read(path) };
  }
  const at = (path: string, slug = 'one'): Promise<string[]> => files(join(path, 'processes', slug));
  const overwrite = { overwrite: true };

  it('a deleted scenario stays deleted, only in its own process', async () => {
    const { path, document } = await opened();
    await another(path, adding('two', 'three'));
    await expect(writeProjectFolder(path, edit(document, without(B)))).rejects.toThrow(new RegExp(`E-CAMBIO-EXTERNO|${B}`));
    expect(await at(path)).toEqual([A, B]);
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A]);
    expect(await at(path, 'two')).toEqual([A, B]);
    expect(await at(path, 'three')).toEqual([A, B]);
    expect(namesOf(await read(path))).toEqual([A]);
  });

  it('also where the other program made it a version 3 project', async () => {
    const { path, document } = await opened();
    await another(path, (theirs_) => ({ ...adding('two')(theirs_), formatVersion: 3, catalog: [] }));
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A]);
    expect(await at(path, 'two')).toEqual([A, B]);
  });

  it('the refusal of a save that does not overwrite names it', async () => {
    const { path, document } = await opened();
    await another(path, adding('two'));
    await expect(writeProjectFolder(path, edit(document, without(B)))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO', message: expect.stringContaining(B) });
  });

  it('a renamed scenario leaves its old name, and no revision stays behind', async () => {
    const { path } = await theirs({ ...single(), scenarioRevisions: { [A]: 3, [B]: 4 } });
    const document = await read(path);
    await another(path, adding('two'));
    const renamed = { ...edit(document, ({ [A]: a, [B]: b }) => ({ [A]: a!, 'renamed.scenario.json': b! })), scenarioRevisions: { [A]: 3, 'renamed.scenario.json': 4 } };
    await writeProjectFolder(path, renamed, overwrite);
    expect(await at(path)).toEqual([A, 'renamed.scenario.json']);
    const manifest = JSON.parse(await readFile(join(path, 'lila-project.json'), 'utf8')) as { processes: { slug: string; scenarioRevisions: object }[] };
    expect(manifest.processes.find((p) => p.slug === 'one')!.scenarioRevisions).toEqual({ [A]: 3, 'renamed.scenario.json': 4 });
  });

  it('changed by the other program meanwhile, it goes only with overwrite, as when the layout stays', async () => {
    const { path, document } = await opened();
    await another(path, (theirs_) => adding('two')(edit(theirs_, (s) => ({ ...s, [B]: { name: 'changed' } }))));
    await expect(writeProjectFolder(path, edit(document, without(B)))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await at(path)).toEqual([A, B]);
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A]);
  });

  it('where the other program gave the process another folder', async () => {
    const { path, document } = await opened();
    await another(path, (theirs_) => adding('two')(withProcesses(theirs_, processesOf(theirs_).map((p) => ({ ...p, slug: 'zeta', name: 'Zeta' })), { repository: true })));
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path, 'zeta')).toEqual([A]);
    expect(await at(path, 'two')).toEqual([A, B]);
  });

  it('when this session added a process of its own too', async () => {
    const { path, document } = await opened();
    await another(path, adding('two'));
    await writeProjectFolder(path, adding('mine')(edit(document, without(B))), overwrite);
    expect(await at(path)).toEqual([A]);
    expect(await at(path, 'two')).toEqual([A, B]);
    expect(await at(path, 'mine')).toEqual([A, B]);
  });

  it('after a restore from a recovery record', async () => {
    const { path, document } = await opened();
    const state = diskState(path);
    await another(path, adding('two'));
    await readQuietly(() => read(path));
    adoptDiskState(path, state);
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A]);
  });

  it('a scenario this session never read stays, and one deleted by both is no error', async () => {
    const { path, document } = await opened();
    await another(path, (theirs_) => adding('two')(edit(theirs_, ({ [B]: _gone, ...s }) => ({ ...s, [C]: { name: 'added' } }))));
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([C, A]);
  });

  it('a later read of the repository gives up what was read at the root', async () => {
    const { path, document } = await opened();
    await another(path, (theirs_) => adding('two')(edit(theirs_, without(B))));
    await read(path);
    await writeFile(join(path, 'processes', 'one', B), '{"name":"made again"}\n');
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A, B]);
  });

  it('the files of another diagram at that folder stay', async () => {
    const { path, document } = await opened();
    await another(path, adding('two'));
    const manifest = join(path, 'lila-project.json');
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('"m-one"', '"m-other"'));
    await writeProjectFolder(path, edit(document, without(B)), overwrite).catch(() => {});
    expect(await at(path)).toEqual([A, B]);
  });

  it('made again after that save, it is another program\u2019s and stays', async () => {
    const { path, document } = await opened();
    await another(path, adding('two'));
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    await writeFile(join(path, 'processes', 'one', B), '{"name":"made again"}\n');
    await writeProjectFolder(path, edit(document, without(B)), overwrite);
    expect(await at(path)).toEqual([A, B]);
  });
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

it.each(LAYOUTS)('%s: a failure after a removal puts the scenario back', async (_layout, document) => {
  const { path, scenarios: folder } = await theirs(document());
  const opened = await read(path);
  const contents = (): Promise<string[]> => Promise.all([A, B].map((name) => readFile(join(folder, name), 'utf8')));
  const before = await contents();
  let removals = 0;
  const failing = async (from: string, to: string): Promise<void> => {
    // A removal moves the file aside: the first one goes through and the second fails.
    if (to.includes('.scenario.json.prev-') && ++removals === 2) throw new Error('disk gone');
    await rename(from, to);
  };
  await expect(writeProjectFolder(path, edit(opened, () => ({})), {}, { rename: failing })).rejects.toThrow('disk gone');
  expect(removals).toBe(2);
  expect(await contents()).toEqual(before);
  expect((await readdir(folder)).filter((name) => name.includes('.prev-'))).toEqual([]);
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

it.each(LAYOUTS)('%s: one deleted outside and made again by another program after a save', async (_layout, document) => {
  const { path, scenarios: folder } = await theirs(document());
  const opened = await read(path);
  await rm(join(folder, B));
  await writeProjectFolder(path, edit(opened, without(B)));
  await writeFile(join(folder, B), '{}');
  await writeProjectFolder(path, edit(opened, () => ({})), { overwrite: true });
  expect(await files(folder)).toEqual([B]);
});

it('one a later read did not find, made again since', async () => {
  const { path } = await theirs(single());
  const opened = await read(path);
  await rm(join(path, B));
  await read(path);
  await writeFile(join(path, B), '{}');
  await writeProjectFolder(path, edit(opened, without(B)), { overwrite: true });
  expect(await files(path)).toEqual([A, B]);
});

it('one that became a symbolic link since the read', async () => {
  const { path } = await theirs(single());
  const opened = await read(path);
  await rm(join(path, B));
  await symlink(join(path, A), join(path, B));
  await writeProjectFolder(path, edit(opened, without(B)), { overwrite: true });
  expect(await files(path)).toEqual([A, B]);
});

// A read does not say that the document being saved holds what it saw: it may never be activated.
describe('a scenario a later read saw for the first time stays', () => {
  const added = 'added.scenario.json';
  const add = (folder: string): Promise<void> => writeFile(join(folder, added), '{}');

  it.each(LAYOUTS)('%s: a read that did not become the open project', async (_layout, document) => {
    const { path, scenarios: folder } = await theirs(document());
    const opened = await read(path);
    await add(folder);
    await read(path); // the canvas refuses it: `opened` stays on screen
    await writeProjectFolder(path, edit(opened, without(B)));
    expect(await files(folder)).toEqual([added, A]);
  });

  it('a rejected read', async () => {
    const { path, scenarios: folder } = await theirs(repository(false));
    const opened = await read(path);
    await add(folder);
    const manifest = JSON.parse(await readFile(join(path, 'lila-project.json'), 'utf8')) as { processes: { slug: string }[] };
    manifest.processes.push({ ...manifest.processes[0]!, slug: 'three' });
    await writeFile(join(path, 'lila-project.json'), JSON.stringify(manifest));
    await expect(read(path)).rejects.toMatchObject({ code: 'E-SIN-MODELO' });
    // #1398: the rejected read recorded nothing, so the save says that the manifest changed.
    await expect(writeProjectFolder(path, opened)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await writeProjectFolder(path, opened, { overwrite: true });
    expect(await files(folder)).toEqual([added, A, B]);
  });

  it('another diagram of the folder, or one process of the repository, opened and refused', async () => {
    const { path } = await theirs(single());
    await writeFile(join(path, 'ventas.bpmn'), xml('ventas'));
    const opened = await read(path);
    await add(path);
    await readProjectFolder(path, 'ventas.bpmn');
    await writeProjectFolder(path, opened);
    expect(await files(path)).toEqual([added, A, B]);

    const { path: repo, scenarios: folder } = await theirs(repository(false));
    const whole = await read(repo);
    await add(folder);
    await read(folder);
    await writeProjectFolder(repo, whole);
    expect(await files(folder)).toEqual([added, A, B]);
  });

  it('even once reloaded, until a save holds it', async () => {
    const { path } = await theirs(single());
    await read(path);
    await add(path);
    const reloaded = await read(path); // activated this time: the engine cannot tell
    await writeProjectFolder(path, edit(reloaded, without(added)));
    expect(await files(path)).toEqual([added, A, B]);
    await writeProjectFolder(path, reloaded);
    await writeProjectFolder(path, edit(reloaded, without(added)));
    expect(await files(path)).toEqual([A, B]);
  });

  it('one changed since it was owned, read again by a read that may not be the open one', async () => {
    const { path } = await theirs(single());
    const opened = await read(path);
    await writeFile(join(path, B), '{"name":"changed outside"}');
    await read(path);
    await writeProjectFolder(path, edit(opened, without(B)));
    expect(await files(path)).toEqual([A, B]);
  });

  it('in a process folder that appears after the first read', async () => {
    const { path } = await theirs(repository(false));
    await read(path);
    const three = join(path, 'processes', 'three');
    await mkdir(three);
    await writeFile(join(three, 'model.bpmn'), xml('P_three'));
    await writeFile(join(three, added), '{}');
    const manifest = JSON.parse(await readFile(join(path, 'lila-project.json'), 'utf8')) as { processes: Record<string, unknown>[] };
    manifest.processes.push({ ...manifest.processes[1]!, slug: 'three' });
    await writeFile(join(path, 'lila-project.json'), JSON.stringify(manifest));
    const reloaded = await read(path);
    await writeProjectFolder(path, edit(reloaded, () => ({}), 'three'));
    expect(await files(three)).toEqual([added]);
  });

  it('in a process folder read alone before the repository', async () => {
    const { path, scenarios: folder } = await theirs(repository(false));
    await read(folder);
    await add(folder);
    const opened = await read(path);
    await writeProjectFolder(path, edit(opened, without(added)));
    expect(await files(folder)).toEqual([added, A, B]);
  });

  it('after a listing only', async () => {
    const { path } = await theirs(single());
    await readQuietly(() => readProjectFolder(path));
    await writeProjectFolder(path, edit(single(), without(B)), { overwrite: true });
    expect(await files(path)).toEqual([A, B]);

    // Nor does a listing take the first read's place.
    const listed = await theirs(single());
    await readQuietly(() => readProjectFolder(listed.path));
    await writeProjectFolder(listed.path, edit(await read(listed.path), without(B)));
    expect(await files(listed.path)).toEqual([A]);
  });

  it('after a recovery record that owns nothing', async () => {
    for (const readBefore of [false, true]) {
      const { path, scenarios: folder } = await theirs(repository(false));
      if (readBefore) await read(path);
      adoptDiskState(path, []);
      const opened = await read(path);
      await writeProjectFolder(path, edit(opened, without(B)), { overwrite: true });
      expect(await files(folder), `read before: ${readBefore}`).toEqual([A, B]);
    }
  });

  it('after a restore, in a process folder read alone', async () => {
    const { path, scenarios: folder } = await theirs(repository(false));
    const opened = await read(path);
    const state = diskState(path);
    const restored = join(dir, 'restored');
    await rename(path, restored);
    const process = join(restored, 'processes', 'one');
    adoptDiskState(restored, state.map(([name, mtime, size]) => [name, mtime, size, false] as const));
    await read(process);
    await writeProjectFolder(restored, edit(opened, without(B)), { overwrite: true });
    expect(await files(process), folder).toEqual([A, B]);
  });

  it('also in the recovery record', async () => {
    const { path } = await theirs(single());
    const opened = await read(path);
    await add(path);
    await read(path);
    const state = diskState(path);
    adoptDiskState(path, state);
    await writeProjectFolder(path, edit(opened, without(B)));
    expect(await files(path)).toEqual([added, A]);
  });
});

describe('«Save as» and «New» into a folder this session read', () => {
  const mine = 'mine.scenario.json';
  const fresh = (document: ProjectDocument): ProjectDocument => edit(document, () => ({ [mine]: {} }));

  it.each(LAYOUTS)('%s: no manifest, a loose diagram read before', async (_layout, document) => {
    const path = join(dir, 'loose');
    await mkdir(path);
    await writeFile(join(path, 'ventas.bpmn'), xml('ventas'));
    await writeFile(join(path, A), '{}');
    await writeFile(join(path, B), '{}');
    await readProjectFolder(path, 'ventas.bpmn');
    const created = fresh(document());
    await writeProjectFolder(path, created, { saveAs: true });
    expect(await files(path)).toEqual(expect.arrayContaining([A, B]));
    // What is owned there now is what was saved.
    await writeProjectFolder(path, edit(created, () => ({})));
    expect(await files(path)).toEqual([A, B]);
    if (created.process !== undefined) expect(await files(join(path, 'processes', 'one'))).toEqual([]);
  });

  it.each(LAYOUTS)('%s: over its own folder', async (_layout, document) => {
    const { path, scenarios: folder } = await theirs(document());
    const opened = await read(path);
    await writeProjectFolder(path, edit(opened, without(B)), { saveAs: true });
    expect(await files(folder)).toEqual([A, B]);
    await writeProjectFolder(path, edit(opened, () => ({})));
    expect(await files(folder)).toEqual([B]);
  });
});

it.each(LAYOUTS)('%s: one this session only wrote is deleted too', async (_layout, document) => {
  const path = join(dir, 'written');
  await mkdir(path);
  await writeProjectFolder(path, document());
  await writeProjectFolder(path, edit(document(), without(B)));
  expect(await files(document().process === undefined ? path : join(path, 'processes', 'one'))).toEqual([A]);
});

it('a loose diagram save does not make its document\u2019s scenarios owned', async () => {
  const { path } = await theirs(single());
  await read(path);
  await writeFile(join(path, 'added.scenario.json'), '{}');
  const again = await read(path);
  await writeProjectFolder(path, again, { diagramOnly: true });
  await writeProjectFolder(path, edit(again, without('added.scenario.json')));
  expect(await files(path)).toEqual(['added.scenario.json', A, B]);
});

it('a slug, or the root on the move, that now holds another process keeps its files', async () => {
  const other = (slug: string): ProcessDocument => ({ ...processDocument(slug), model: { ...processDocument(slug).model, id: 'm-other' }, scenarios: {} });
  const { path } = await theirs(repository(false));
  const opened = await read(path);
  await writeProjectFolder(path, withProcesses(opened, [other('one'), processDocument('two')], { repository: true }));
  expect(await files(join(path, 'processes', 'one'))).toEqual([A, B]);

  const { path: folder } = await theirs(single());
  const root = await read(folder);
  await writeProjectFolder(folder, withProcesses(root, [other('one'), processDocument('two')], { repository: true }));
  expect(await files(folder)).toEqual([A, B]);
});
