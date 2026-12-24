/**
 * #1399: the only process of a version 1 folder is replaced and saved in place. What the root held of
 * the old one moves to `processes/<slug>/`, so the new one does not read it as its own.
 */
import { link, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processesOf, withProcesses, type ProcessDocument, type ProjectDocument, type StoredRun } from '../../src/project/index.js';
import { adoptDiskState, diskState, preservedFromFolder, keptFromFolder, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';

const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be.scenario.json';
const OLD = 'processes/pedido';

let dir: string;
let folders = 0;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-replaced-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const xml = (process: string, ...tasks: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="x"><bpmn:process id="${process}">${tasks.map((t) => `<bpmn:task id="${t}"/>`).join('')}</bpmn:process></bpmn:definitions>\n`;
const run = (id: string): StoredRun => ({ id, scenarioName: AS_IS, inputs: {} }) as unknown as StoredRun;

/** A version 1 document as the app makes it: the process id is the model id, the scenario names are the same. */
const version1 = (process: string, tasks: string[], runs: StoredRun[] = []): ProjectDocument => ({
  version: 1, id: 'project-1', name: 'Pedido',
  model: { id: process, name: 'model.bpmn', xml: xml(process, ...tasks), revision: 1 },
  scenarios: { [AS_IS]: { name: `AS-IS ${process}` }, [TO_BE]: { name: `TO-BE ${process}` } },
  scenarioRevisions: { [AS_IS]: 1 }, runs,
});
const A = (): ProjectDocument => version1('Process_A', ['Task_A'], [run('run-a')]);
const B = (): ProjectDocument => version1('Process_B', ['Task_B']);
const processOf = (slug: string, document: ProjectDocument): ProcessDocument => ({
  slug, name: slug, model: document.model, scenarios: document.scenarios, scenarioRevisions: document.scenarioRevisions, runs: document.runs,
});

/** Every file and link under `root`, by relative path: its bytes, or where it points. */
async function tree(root: string, under = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(join(root, under), { withFileTypes: true })) {
    const rel = under === '' ? entry.name : `${under}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, await tree(root, rel));
    else found[rel] = entry.isSymbolicLink() ? `-> ${await readlink(join(root, rel))}` : (await readFile(join(root, rel))).toString('base64');
  }
  return found;
}
const oldFiles = ['model.bpmn', AS_IS, TO_BE, 'runs/run-a.result.json'];
const text = (s: string): string => Buffer.from(s).toString('base64');

/** A folder of another program's, not read by this process yet. */
async function theirs(document: ProjectDocument = A()): Promise<string> {
  const made = join(dir, `made-${++folders}`);
  await mkdir(made);
  await writeProjectFolder(made, document);
  const path = join(dir, `project-${folders}`);
  await rename(made, path);
  return path;
}
async function opened(document: ProjectDocument = A()): Promise<string> {
  const path = await theirs(document);
  await readProjectFolder(path);
  return path;
}
const read = async (path: string): Promise<ProjectDocument> => (await readProjectFolder(path)).document;

/** Nothing moved: the save is the one of before. */
async function expectNotMoved(path: string): Promise<void> {
  expect(Object.keys(await tree(path)).filter((name) => name.startsWith('processes/'))).toEqual([]);
}

describe('a version 1 folder whose only process is replaced', () => {
  it('moves every file of the old one, byte for byte, and reopens with the new one alone', async () => {
    const path = await theirs();
    // Bytes the writer would not compose, a scenario and a run that do not read, and another diagram.
    await writeFile(join(path, TO_BE), '﻿{ "name": "TO-BE of A" }\r\n');
    await writeFile(join(path, 'broken.scenario.json'), '{');
    await writeFile(join(path, 'runs', 'broken.result.json'), Buffer.from([0xff, 0x00]));
    await writeFile(join(path, 'ventas.bpmn'), xml('Ventas'));
    await readProjectFolder(path);
    // Added after the read: another program's, and the manifest still says the root is A's.
    await writeFile(join(path, 'theirs.scenario.json'), '{"name":"theirs"}');
    const before = await tree(path);

    await writeProjectFolder(path, B());

    const after = await tree(path);
    const moved = [...oldFiles, 'broken.scenario.json', 'runs/broken.result.json', 'theirs.scenario.json'];
    for (const name of moved) expect(after[`${OLD}/${name}`], name).toBe(before[name]);
    expect(Object.keys(after).sort()).toEqual(
      [...moved.map((name) => `${OLD}/${name}`), 'lila-project.json', 'model.bpmn', AS_IS, TO_BE, 'ventas.bpmn'].sort(),
    );
    const { document, problems } = await readProjectFolder(path);
    expect(problems).toEqual([]);
    expect(document.model.id).toBe('Process_B');
    expect(document.scenarios).toEqual(B().scenarios);
    expect(document.runs).toEqual([]);
  });

  it('a second save changes nothing of it, and deleting a scenario of the new process still sticks', async () => {
    const path = await opened();
    await writeProjectFolder(path, B());
    const saved = await tree(path);
    await writeProjectFolder(path, B());
    expect(await tree(path)).toEqual(saved);

    const { [TO_BE]: _gone, ...scenarios } = B().scenarios;
    await writeProjectFolder(path, { ...B(), scenarios });
    const after = await tree(path);
    expect(after[TO_BE]).toBeUndefined();
    expect(after[`${OLD}/${TO_BE}`]).toBe(saved[`${OLD}/${TO_BE}`]);
  });

  it.each([['replaced'], ['grown into a repository']])('%s: forgets the moved files, so one put back as it was is not removed', async (how) => {
    const only = 'only-a.scenario.json';
    const path = await opened({ ...A(), scenarios: { ...A().scenarios, [only]: { name: 'only A' } } });
    const kept = join(dir, 'kept');
    await link(join(path, only), kept); // the same file, with its times
    const bytes = await readFile(kept);
    const other = version1('Process_C', ['Task_C']);
    await writeProjectFolder(path, how === 'replaced' ? B() : withProcesses(B(), [processOf('cobro', B()), processOf('envio', other)], { repository: true }));
    expect(diskState(path).some(([name]) => name === only)).toBe(false);
    await rename(kept, join(path, only)); // put back by hand
    await readProjectFolder(path); // a later read owns nothing new
    await writeProjectFolder(path, B(), { overwrite: true });
    expect((await tree(path))[only]).toBe(bytes.toString('base64'));
  });

  it('keeps no revision for a scenario that moved', async () => {
    const path = await opened({ ...A(), scenarios: { 'only-a.scenario.json': { name: 'only A' } }, scenarioRevisions: { 'only-a.scenario.json': 7 } });
    await writeProjectFolder(path, B());
    expect(JSON.parse(await readFile(join(path, 'lila-project.json'), 'utf8')).scenarioRevisions).toEqual(B().scenarioRevisions);
  });

  it('takes a free slug and writes over nothing', async () => {
    const path = await opened();
    await mkdir(join(path, 'processes', 'Pedido'), { recursive: true });
    await writeFile(join(path, 'processes', 'Pedido', 'model.bpmn'), 'kept');
    await writeFile(join(path, 'processes', 'pedido-2'), 'a file');
    await writeProjectFolder(path, B());
    const after = await tree(path);
    expect(after['processes/Pedido/model.bpmn']).toBe(text('kept'));
    expect(after['processes/pedido-2']).toBe(text('a file'));
    expect(after['processes/pedido-3/model.bpmn']).toBe(text(A().model.xml));
  });

  it('rolls back to the exact original tree when a rename fails, at every one', async () => {
    const path = await opened();
    const before = await tree(path);
    let failed = 0;
    for (let at = 1; ; at++) {
      let calls = 0;
      const attempt = writeProjectFolder(path, B(), {}, {
        rename: async (from, to) => {
          if (++calls === at) throw new Error('injected');
          await rename(from, to);
        },
      });
      if (await attempt.then(() => true, () => false)) break;
      failed++;
      expect(await tree(path), `rename ${at}`).toEqual(before);
      await expect(lstat(join(path, 'processes')), `rename ${at}`).rejects.toThrow();
    }
    expect(failed).toBeGreaterThan(6);
  });

  it('a moved file that changed since the read is E-CAMBIO-EXTERNO; overwriting moves what it holds now', async () => {
    const path = await opened({ ...A(), scenarios: { 'only-a.scenario.json': { name: 'only A' } } });
    await writeFile(join(path, 'only-a.scenario.json'), '{"name":"changed elsewhere"}');
    const before = await tree(path);
    await expect(writeProjectFolder(path, B())).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await tree(path)).toEqual(before);
    await writeProjectFolder(path, B(), { overwrite: true });
    expect((await tree(path))[`${OLD}/only-a.scenario.json`]).toBe(before['only-a.scenario.json']);
  });

  it('a file added elsewhere under a name the new process writes is still E-CAMBIO-EXTERNO', async () => {
    const path = await opened({ ...A(), scenarios: {} });
    await writeFile(join(path, AS_IS), '{"name":"theirs"}');
    const before = await tree(path);
    await expect(writeProjectFolder(path, B())).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await tree(path)).toEqual(before);
  });

  it('refuses an unreadable file it cannot copy', async () => {
    if (process.getuid?.() === 0) return; // root reads everything
    const path = await opened();
    await writeFile(join(path, 'locked.scenario.json'), '{}', { mode: 0 });
    await expect(writeProjectFolder(path, B())).rejects.toMatchObject({ code: 'E-DOCUMENTO' });
  });

  it('moves it too after a recovery, and for a session that did not read the folder', async () => {
    const path = await opened();
    const state = diskState(path);
    adoptDiskState(path, state);
    await writeProjectFolder(path, B());
    expect((await tree(path))[`${OLD}/${AS_IS}`]).toBeDefined();

    const unread = await theirs();
    await writeProjectFolder(unread, B());
    expect((await tree(unread))[`${OLD}/${AS_IS}`]).toBeDefined();
  });

  it('leaves a link where it is, and a linked runs/ too', async () => {
    const path = await theirs({ ...A(), runs: [] });
    await mkdir(join(dir, 'elsewhere'));
    await writeFile(join(dir, 'elsewhere', 'x.result.json'), '{}');
    await symlink(join(dir, 'elsewhere', 'x.result.json'), join(path, 'linked.scenario.json'));
    await symlink(join(dir, 'elsewhere'), join(path, 'runs'));
    await readProjectFolder(path);
    await writeProjectFolder(path, B());
    const after = await tree(path);
    expect(after['linked.scenario.json']).toMatch(/^-> /);
    expect(after['runs']).toMatch(/^-> /);
    expect(Object.keys(after).filter((n) => n.startsWith(OLD)).sort()).toEqual([AS_IS, TO_BE, 'model.bpmn'].map((n) => `${OLD}/${n}`).sort());
  });
});

describe('the same process, or a doubt, is saved as before', () => {
  const rootScenario = 'mine.scenario.json';
  const before = (): ProjectDocument => ({ ...A(), scenarios: { ...A().scenarios, [rootScenario]: { name: 'mine' } } });

  it.each([
    ['the process id edited, its elements kept', version1('Process_renamed', ['Task_A', 'Task_new'])],
    ['the same model id and every element replaced', version1('Process_A', ['Task_B'])],
    ['a stored run of the root, whatever the ids say', version1('Process_B', ['Task_B'], [run('run-a')])],
    ['a new model that cannot be read', { ...B(), model: { ...B().model, xml: 'not xml' } }],
    ['another project', { ...B(), id: 'project-2' }],
    ['the model id the manifest names', { ...B(), model: { ...B().model, id: 'Process_A' } }],
  ])('%s', async (_name, next) => {
    const path = await opened(before());
    await writeProjectFolder(path, next, { overwrite: true });
    await expectNotMoved(path);
  });

  it.each([
    ['no manifest', async (path: string) => unlink(join(path, 'lila-project.json'))],
    ['a manifest without its model', async (path: string) => writeFile(join(path, 'lila-project.json'), '{"version":1,"id":"project-1","name":"Pedido"}')],
    ['a manifest that does not read', async (path: string) => writeFile(join(path, 'lila-project.json'), '{')],
    ['a model at the root that cannot be read', async (path: string) => writeFile(join(path, 'model.bpmn'), 'not xml')],
    ['no model at the root', async (path: string) => unlink(join(path, 'model.bpmn'))],
    ['a manifest without the name', async (path: string) => writeFile(join(path, 'lila-project.json'), '{"version":1,"id":"project-1","model":{"id":"Process_A"}}')],
  ])('%s', async (_name, damage) => {
    const path = await theirs(before());
    await damage(path);
    await readProjectFolder(path).catch(() => undefined);
    await writeProjectFolder(path, B(), { overwrite: true });
    await expectNotMoved(path);
  });

  it.each([['model.bpmn'], ['lila-project.json']])('a linked %s is refused as before, and nothing moves', async (file) => {
    const path = await opened();
    await rename(join(path, file), join(dir, 'outside'));
    await symlink(join(dir, 'outside'), join(path, file));
    await expect(writeProjectFolder(path, B(), { overwrite: true })).rejects.toThrow();
    await expectNotMoved(path);
  });

  it('a diagram only, «Save as», and a copy', async () => {
    const path = await opened(before());
    await writeProjectFolder(path, B(), { diagramOnly: true });
    await expectNotMoved(path);
    await writeFile(join(path, 'model.bpmn'), A().model.xml);
    await writeProjectFolder(path, B(), { saveAs: true, overwrite: true });
    await expectNotMoved(path);
    await writeFile(join(path, 'model.bpmn'), A().model.xml);
    await writeFile(join(path, 'lila-project.json'), JSON.stringify({ version: 1, id: 'project-1', name: 'Pedido', model: { id: 'Process_A' } }));
    const { kept } = await readProjectFolder(path);
    await preservedFromFolder(path, kept, B());
    await writeProjectFolder(path, B(), { kept: keptFromFolder(path, kept), overwrite: true });
    await expect(lstat(join(path, 'processes'))).rejects.toThrow();
  });

  it.each([['«Save as»'], ['a copy']])('%s of a repository does not move the root to a folder of its own', async (how) => {
    const path = await opened(before());
    const next = withProcesses(B(), [processOf('cobro', B()), processOf('envio', version1('Process_C', ['Task_C']))], { repository: true });
    const options = how === 'a copy' ? { kept: keptFromFolder(path, (await readProjectFolder(path)).kept) } : { saveAs: true };
    await writeProjectFolder(path, next, { ...options, overwrite: true });
    await expect(lstat(join(path, OLD))).rejects.toThrow();
  });
});

describe('a version 1 folder that becomes a repository without its process', () => {
  const two = (formatVersion3: boolean): ProjectDocument => {
    const processes = [processOf('cobro', B()), processOf('envio', version1('Process_C', ['Task_C']))].map((p, i) =>
      (formatVersion3 ? { ...p, id: `process-00000000000${i}` } : p));
    return withProcesses(formatVersion3 ? { ...B(), formatVersion: 3, catalog: [] } : B(), processes, { repository: true });
  };

  it.each([['version 2', false], ['version 3', true]])('%s: the root moves to its own folder, none to the first new process', async (_name, v3) => {
    const path = await theirs();
    await mkdir(join(path, 'attachments'));
    await writeFile(join(path, 'attachments', 'manual.pdf'), 'bytes');
    await writeFile(join(path, 'broken.scenario.json'), '{');
    await readProjectFolder(path);
    const before = await tree(path);

    await writeProjectFolder(path, two(v3));

    const after = await tree(path);
    for (const name of [...oldFiles, 'broken.scenario.json']) {
      expect(after[`${OLD}/${name}`], name).toBe(before[name]);
      expect(after[name], name).toBeUndefined();
    }
    expect(after['attachments/manual.pdf']).toBe(before['attachments/manual.pdf']);
    expect(Object.keys(after).filter((n) => n.startsWith('processes/cobro/')).sort()).toEqual(
      [AS_IS, TO_BE, 'model.bpmn'].map((n) => `processes/cobro/${n}`).sort(),
    );
    const document = await read(path);
    expect(processesOf(document).map((p) => [p.slug, p.scenarios[AS_IS], p.runs.length])).toEqual([
      ['cobro', B().scenarios[AS_IS], 0],
      ['envio', { name: 'AS-IS Process_C' }, 0],
    ]);
  });

  it('moves a file added elsewhere under a name a new process has, since nothing writes over it', async () => {
    const path = await opened({ ...A(), scenarios: {} });
    await writeFile(join(path, AS_IS), '{"name":"theirs"}');
    await writeProjectFolder(path, two(false));
    expect((await tree(path))[`${OLD}/${AS_IS}`]).toBe(text('{"name":"theirs"}'));
  });

  it('rolls back to the exact original tree when a rename fails, at every one', async () => {
    const path = await opened();
    const before = await tree(path);
    for (let at = 1; ; at++) {
      let calls = 0;
      const attempt = writeProjectFolder(path, two(false), {}, {
        rename: async (from, to) => {
          if (++calls === at) throw new Error('injected');
          await rename(from, to);
        },
      });
      if (await attempt.then(() => true, () => false)) break;
      expect(await tree(path), `rename ${at}`).toEqual(before);
    }
  });

  it('takes a slug that no process of the save has', async () => {
    const path = await opened();
    const processes = [processOf('pedido', B()), processOf('envio', version1('Process_C', ['Task_C']))];
    await writeProjectFolder(path, withProcesses(B(), processes, { repository: true }));
    expect((await tree(path))['processes/pedido-2/model.bpmn']).toBe(text(A().model.xml));
  });

  it('a link at the root, which would stop being reported, refuses the save', async () => {
    for (const link of ['linked.scenario.json', 'runs']) {
      const path = await theirs({ ...A(), runs: [] });
      await symlink(dir, join(path, link));
      await readProjectFolder(path);
      const before = await tree(path);
      await expect(writeProjectFolder(path, two(false)), link).rejects.toMatchObject({ code: 'E-SYMLINK' });
      expect(await tree(path)).toEqual(before);
      await rm(path, { recursive: true });
    }
  });

  it('with its process still there, only the first process\'s files leave the root', async () => {
    const path = await opened({ ...A(), scenarios: { ...A().scenarios, 'extra.scenario.json': { name: 'extra' } } });
    await writeFile(join(path, 'theirs.scenario.json'), '{}');
    await writeProjectFolder(path, withProcesses(A(), [processOf('pedido', A()), processOf('cobro', B())], { repository: true }));
    const after = await tree(path);
    expect(after['theirs.scenario.json']).toBeDefined();
    expect(after[`processes/pedido/theirs.scenario.json`]).toBeUndefined();
  });
});
