/**
 * #1399: the only process of a version 1 folder is replaced and saved in place. The scenarios and runs
 * this session knew at the root, that the new process does not hold, move to `processes/<slug>-old/`.
 */
import { link, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processesOf, withProcesses, type ProcessDocument, type ProjectDocument, type StoredRun } from '../../src/project/index.js';
import {
  adoptDiskState, createLilaProcess, diskState, keptFromFolder, readLilaFile, readProjectFolder, rememberState, writeProjectFolder,
} from '../../src/project-fs/index.js';
import { CREDIT, ORDER } from '../fixtures/outlines.js';
import type { Outline } from '../../src/bpmn/outline.js';

const OLD = 'processes/pedido-old';
const ONLY_A = 'peak.scenario.json';
const RUN_A = 'runs/run-a.result.json';

let dir: string;
let folders = 0;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-replaced-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const xml = (process: string, ...tasks: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="x"><bpmn:process id="${process}">${tasks.map((t) => `<bpmn:task id="${t}"/>`).join('')}</bpmn:process></bpmn:definitions>\n`;
const run = (id: string): StoredRun => ({ id, scenarioName: ONLY_A, inputs: {} }) as unknown as StoredRun;
const version1 = (process: string, scenarios: ProjectDocument['scenarios'], runs: StoredRun[] = []): ProjectDocument => ({
  version: 1, id: 'project-1', name: 'Pedido',
  model: { id: process, name: 'model.bpmn', xml: xml(process, `Task_${process}`), revision: 1 },
  scenarios, scenarioRevisions: {}, runs,
});
const A = (): ProjectDocument => ({ ...version1('A', { [ONLY_A]: { name: 'peak of A' } }, [run('run-a')]), scenarioRevisions: { [ONLY_A]: 7 } });
const B = (): ProjectDocument => version1('B', { 'as-is.scenario.json': { name: 'AS-IS of B' } });
const C = (): ProjectDocument => version1('C', { 'c.scenario.json': { name: 'c' } });
/** `document` with its diagram redrawn: a new process id and new elements, everything else kept. */
const redrawn = (document: ProjectDocument, process = 'Redrawn', ...tasks: string[]): ProjectDocument =>
  ({ ...document, model: { ...document.model, id: process, xml: xml(process, ...tasks) } });
const processOf = (slug: string, document: ProjectDocument): ProcessDocument => ({
  slug, name: slug, model: document.model, scenarios: document.scenarios, scenarioRevisions: document.scenarioRevisions, runs: document.runs,
});
const repository = (...processes: [string, ProjectDocument][]): ProjectDocument =>
  withProcesses(processes[0]![1], processes.map(([slug, document]) => processOf(slug, document)), { repository: true });

/** Every file, link and folder under `root`, by relative path. */
async function tree(root: string, under = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(join(root, under), { withFileTypes: true })) {
    const rel = under === '' ? entry.name : `${under}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, { [`${rel}/`]: '' }, await tree(root, rel));
    else found[rel] = entry.isSymbolicLink() ? `-> ${await readlink(join(root, rel))}` : (await readFile(join(root, rel))).toString('base64');
  }
  return found;
}
const text = (s: string): string => Buffer.from(s).toString('base64');
/** What is under `processes/`: nothing, unless something was retired or the folder is a repository. */
const aside = async (path: string): Promise<string[]> => Object.keys(await tree(path)).filter((name) => name.startsWith('processes/')).sort();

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

describe('a version 1 folder whose only process is replaced', () => {
  it('moves the scenarios and runs of the old one, byte for byte, and reopens with the new one alone', async () => {
    const path = await theirs();
    // Bytes the writer would not compose.
    await writeFile(join(path, ONLY_A), '\uFEFF{ "name": "peak of A" }\r\n');
    await readProjectFolder(path);
    const before = await tree(path);

    await writeProjectFolder(path, B());

    const after = await tree(path);
    expect(after[`${OLD}/${ONLY_A}`]).toBe(before[ONLY_A]);
    expect(after[`${OLD}/${RUN_A}`]).toBe(before[RUN_A]);
    expect(Object.keys(after).sort()).toEqual(
      ['as-is.scenario.json', 'lila-project.json', 'model.bpmn', 'processes/', `${OLD}/`, `${OLD}/${ONLY_A}`, `${OLD}/runs/`, `${OLD}/${RUN_A}`, 'runs/'].sort(),
    );
    expect(JSON.parse(await readFile(join(path, 'lila-project.json'), 'utf8')).scenarioRevisions).toEqual({});
    const { document, problems } = await readProjectFolder(path);
    expect(problems).toEqual([]);
    expect(document.scenarios).toEqual(B().scenarios);
    expect(document.runs).toEqual([]);
    expect(diskState(path).some(([name]) => name === ONLY_A || name === RUN_A)).toBe(false);
  });

  it('a name the new process writes too is written over, as before', async () => {
    const path = await opened(version1('A', { 'as-is.scenario.json': { name: 'AS-IS of A' } }));
    await writeProjectFolder(path, B());
    expect(await aside(path)).toEqual([]);
    expect((await read(path)).scenarios).toEqual(B().scenarios);
  });

  it('a second save changes nothing, and «+» after it saves a repository', async () => {
    const path = await opened();
    await writeProjectFolder(path, B());
    const saved = await tree(path);
    await writeProjectFolder(path, B());
    expect(await tree(path)).toEqual(saved);
    await writeProjectFolder(path, repository(['pedido', B()], ['cobro', C()]));
    expect((await tree(path))[`${OLD}/${ONLY_A}`]).toBe(saved[`${OLD}/${ONLY_A}`]);
  });

  it('a second replacement in the same session takes the next folder', async () => {
    const path = await opened();
    await writeProjectFolder(path, B());
    await writeProjectFolder(path, { ...C(), runs: [run('run-c')] });
    await writeProjectFolder(path, B());
    expect((await aside(path)).filter((name) => !name.endsWith('/'))).toEqual([
      `processes/pedido-old-2/as-is.scenario.json`,
      `processes/pedido-old-3/c.scenario.json`,
      `processes/pedido-old-3/runs/run-c.result.json`,
      `${OLD}/${ONLY_A}`,
      `${OLD}/${RUN_A}`,
    ]);
  });

  it.each([
    ['Pedido', 'pedido-old'],
    ['x'.repeat(60), `${'x'.repeat(44)}-old`],
    ['Con', 'con-process-old'],
  ])('names the folder of «%s» %s', async (name, slug) => {
    const path = await opened({ ...A(), name });
    await writeProjectFolder(path, { ...B(), name });
    expect(await aside(path)).toContain(`processes/${slug}/${ONLY_A}`);
  });

  it('writes over nothing under processes/, whatever its letter case', async () => {
    const path = await opened();
    await mkdir(join(path, 'processes', 'Pedido-Old'), { recursive: true });
    await writeFile(join(path, 'processes', 'pedido-old-2'), 'a file');
    await writeProjectFolder(path, B());
    const after = await tree(path);
    expect(after['processes/pedido-old-2']).toBe(text('a file'));
    expect(after[`processes/pedido-old-3/${ONLY_A}`]).toBeDefined();
  });

  it('leaves what the session never knew, what does not read and links', async () => {
    const path = await theirs({ ...A(), runs: [] });
    await mkdir(join(path, 'runs'), { recursive: true });
    await writeFile(join(path, 'broken.scenario.json'), '{');
    await writeFile(join(path, 'runs', 'broken.result.json'), '{');
    await symlink(join(path, ONLY_A), join(path, 'linked.scenario.json'));
    await readProjectFolder(path);
    await writeFile(join(path, 'agent.scenario.json'), '{}');
    await writeFile(join(path, 'runs', 'cli.result.json'), JSON.stringify(run('cli')));
    const before = await tree(path);
    await writeProjectFolder(path, B());
    const after = await tree(path);
    for (const name of ['broken.scenario.json', 'runs/broken.result.json', 'linked.scenario.json', 'agent.scenario.json', 'runs/cli.result.json']) {
      expect(after[name], name).toBe(before[name]);
    }
    expect(await aside(path)).toEqual(['processes/', `${OLD}/`, `${OLD}/${ONLY_A}`].map((name) => name).sort());
  });

  it('leaves a known file that was damaged, or turned into another run, since it was read', async () => {
    for (const [name, content] of [[ONLY_A, '{'], [ONLY_A, '[]'], [RUN_A, '{"id":"other"}']] as const) {
      const path = await opened();
      await writeFile(join(path, name), content);
      await writeProjectFolder(path, B(), { overwrite: true });
      expect((await tree(path))[name], content).toBe(text(content));
    }
  });

  it('leaves a known file that a later read found changed, and a known run turned into a link', async () => {
    const path = await opened();
    await writeFile(join(path, ONLY_A), '{"name":"theirs now"}');
    await readProjectFolder(path); // the app reloads; a later read owns nothing new
    await rename(join(path, RUN_A), join(dir, 'outside.json'));
    await symlink(join(dir, 'outside.json'), join(path, RUN_A));
    const before = await tree(path);
    await writeProjectFolder(path, B(), { overwrite: true });
    const after = await tree(path);
    expect(after[ONLY_A]).toBe(before[ONLY_A]);
    expect(after[RUN_A]).toBe(before[RUN_A]);
    expect(await aside(path)).toEqual([]);
  });

  it('takes a name the new process writes in another letter case for the same one', async () => {
    const path = await opened();
    await writeProjectFolder(path, { ...B(), scenarios: { 'Peak.scenario.json': { name: 'of B' } } });
    expect(await aside(path)).not.toContain(`${OLD}/${ONLY_A}`);
  });

  it('leaves runs behind a linked runs/, and takes no scenario it no longer finds', async () => {
    const path = await opened();
    await rename(join(path, 'runs'), join(dir, 'elsewhere'));
    await symlink(join(dir, 'elsewhere'), join(path, 'runs'));
    await unlink(join(path, ONLY_A));
    await writeProjectFolder(path, B());
    expect(await aside(path)).toEqual([]);
    expect(await readdir(join(dir, 'elsewhere'))).toEqual(['run-a.result.json']);
  });

  it('moves a hard link to a file the save writes, which keeps the old bytes', async () => {
    const path = await theirs();
    await link(join(path, ONLY_A), join(path, 'as-is.scenario.json'));
    await readProjectFolder(path);
    const bytes = (await tree(path))[ONLY_A];
    await writeProjectFolder(path, B());
    const after = await tree(path);
    expect(after[ONLY_A]).toBeUndefined();
    expect(after[`${OLD}/${ONLY_A}`]).toBe(bytes);
    expect((await read(path)).scenarios).toEqual(B().scenarios);
  });

  it('keeps at the root a name too long for the writer', async () => {
    const fits = `${'f'.repeat(205 - '.scenario.json'.length)}.scenario.json`;
    const long = `${'l'.repeat(249 - '.scenario.json'.length)}.scenario.json`;
    const path = await theirs();
    await writeFile(join(path, fits), '{}');
    await writeFile(join(path, long), '{}');
    await readProjectFolder(path);
    await writeProjectFolder(path, B());
    const after = await tree(path);
    expect(after[long]).toBe(text('{}'));
    expect(after[`${OLD}/${fits}`]).toBe(text('{}'));
  });

  it('a moved scenario that changed since the read is E-CAMBIO-EXTERNO; overwriting moves what it holds', async () => {
    const path = await opened();
    await writeFile(join(path, ONLY_A), '{"name":"changed elsewhere"}');
    const before = await tree(path);
    await expect(writeProjectFolder(path, B())).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await tree(path)).toEqual(before);
    await writeProjectFolder(path, B(), { overwrite: true });
    expect((await tree(path))[`${OLD}/${ONLY_A}`]).toBe(before[ONLY_A]);
  });

  it('rolls back to the exact original tree when a rename fails, at every one', async () => {
    for (const next of [B(), repository(['cobro', B()], ['envio', C()])]) {
      const path = await opened();
      const before = await tree(path);
      let failed = 0;
      for (let at = 1; ; at++) {
        let calls = 0;
        const attempt = writeProjectFolder(path, next, {}, {
          rename: async (from, to) => {
            if (++calls === at) throw new Error('injected');
            await rename(from, to);
          },
        });
        if (await attempt.then(() => true, () => false)) break;
        failed++;
        expect(await tree(path), `rename ${at}`).toEqual(before);
      }
      expect(failed).toBeGreaterThan(5);
    }
  });
});

describe('what the session knows, after a recovery or an undone read', () => {
  /** The folder of a session that read A, seen by a process that knows nothing of its path. */
  async function recovered(adopt: (state: ReturnType<typeof diskState>) => ReturnType<typeof diskState>): Promise<string> {
    const first = await opened();
    const state = diskState(first);
    const path = `${first}-again`;
    await rename(first, path);
    adoptDiskState(path, adopt(state));
    return path;
  }

  it('moves what the record says the session knew', async () => {
    const path = await recovered((state) => state);
    await writeProjectFolder(path, B());
    expect(await aside(path)).toEqual(expect.arrayContaining([`${OLD}/${ONLY_A}`, `${OLD}/${RUN_A}`]));
  });

  it('a record that says nothing of runs leaves them', async () => {
    const path = await recovered((state) => state.filter(([name]) => !name.includes('/runs/')));
    await writeProjectFolder(path, B());
    expect(await aside(path)).toEqual(['processes/', `${OLD}/`, `${OLD}/${ONLY_A}`].sort());
  });

  it('a session that knows nothing moves nothing', async () => {
    const path = await theirs();
    await writeProjectFolder(path, B());
    expect(await aside(path)).toEqual([]);
  });

  it.each([[false], [true]])('what an undone read found is not known (doubt: %s)', async (doubt) => {
    const path = await theirs();
    const undo = rememberState(path);
    await readProjectFolder(path);
    undo(doubt);
    await writeProjectFolder(path, B(), { overwrite: true });
    expect(await aside(path)).toEqual([]);
  });
});

describe('a later read of the folder', () => {
  const files = async (path: string): Promise<string[]> => (await aside(path)).filter((name) => !name.endsWith('/'));
  const RUN_X = 'runs/run-x.result.json';
  const add = (path: string): Promise<void> => writeFile(join(path, RUN_X), `${JSON.stringify(run('run-x'), null, 2)}\n`);

  it('does not make known a run the document being saved may not hold', async () => {
    const path = await opened();
    const document = await read(path);
    await add(path);
    await read(path); // a reload that never became the open project
    await writeProjectFolder(path, redrawn(document));
    expect(await aside(path)).toEqual([]);
    expect((await read(path)).runs.map((r) => r.id).sort()).toEqual(['run-a', 'run-x']);
  });

  it('goes on knowing those it found again, and knows one the session writes', async () => {
    const path = await opened();
    await add(path);
    const reloaded = await read(path);
    await writeProjectFolder(path, reloaded); // it holds run-x: written, so known
    await read(path);
    await writeProjectFolder(path, B());
    expect(await files(path)).toEqual([ONLY_A, RUN_A, RUN_X].map((name) => `${OLD}/${name}`).sort());
  });

  it('forgets a run it no longer finds', async () => {
    const path = await opened();
    const bytes = await readFile(join(path, RUN_A));
    await rm(join(path, RUN_A));
    await read(path);
    await writeFile(join(path, RUN_A), bytes); // another program's now
    await read(path);
    await writeProjectFolder(path, B());
    expect(await files(path)).toEqual([`${OLD}/${ONLY_A}`]);
  });
});

describe('what is noted of a folder', () => {
  const rows = (path: string): string[] => diskState(path).flatMap(([name]) => (name.startsWith('\0@') && name.includes('/') ? [name.slice(2, -1)] : []));

  it('the runs of a version 1 one, and neither scenarios nor the runs of a repository', async () => {
    expect(rows(await opened())).toEqual(['/runs/run-a']);
    const path = await opened();
    await writeProjectFolder(path, repository(['pedido', A()], ['cobro', C()]));
    expect(rows(path)).toEqual([]);
  });
});

describe('a redrawn process keeps what it holds', () => {
  it('redrawn, with a file that does not read and one another program added', async () => {
    const path = await theirs();
    await writeFile(join(path, 'broken.scenario.json'), '{');
    const document = await read(path);
    await writeFile(join(path, 'agent.scenario.json'), '{}');
    await writeProjectFolder(path, redrawn(document, 'Redrawn', 'new'));
    expect(await aside(path)).toEqual([]);
    const reopened = await readProjectFolder(path);
    expect(Object.keys(reopened.document.scenarios).sort()).toEqual(['agent.scenario.json', ONLY_A]);
    expect(reopened.problems.map((p) => p.file)).toEqual(['broken.scenario.json']);
  });

  it('an empty diagram before and after', async () => {
    const path = await opened(redrawn(A(), 'Empty'));
    await writeProjectFolder(path, redrawn(A(), 'Order'));
    await writeProjectFolder(path, redrawn(A(), 'Again', 't'));
    expect(await aside(path)).toEqual([]);
  });

  it('save, undo, save, redo, save', async () => {
    const path = await opened();
    for (const document of [redrawn(A()), A(), redrawn(A()), A()]) await writeProjectFolder(path, document);
    expect(await aside(path)).toEqual([]);
  });

  it('a redraw that becomes a repository moves nothing either', async () => {
    const path = await opened();
    await writeProjectFolder(path, repository(['pedido', redrawn(A())], ['cobro', C()]));
    expect(await aside(path)).not.toContain(`${OLD}/`);
  });
});

describe('saved as before', () => {
  it.each([
    ['another project', { ...B(), id: 'project-2' }],
    ['the model id the manifest names', { ...B(), model: { ...B().model, id: 'A' } }],
  ])('%s', async (_name, next) => {
    const path = await opened();
    await writeProjectFolder(path, next, { overwrite: true });
    expect(await aside(path)).toEqual([]);
  });

  it.each([
    ['no manifest', async (path: string) => unlink(join(path, 'lila-project.json'))],
    ['a manifest without its model', async (path: string) => writeFile(join(path, 'lila-project.json'), '{"version":1,"id":"project-1","name":"Pedido"}')],
    ['a manifest without the name', async (path: string) => writeFile(join(path, 'lila-project.json'), '{"version":1,"id":"project-1","model":{"id":"A"}}')],
    ['a manifest that does not read', async (path: string) => writeFile(join(path, 'lila-project.json'), '{')],
  ])('%s', async (_name, damage) => {
    const path = await opened();
    await damage(path);
    await writeProjectFolder(path, B(), { overwrite: true });
    expect(await aside(path)).toEqual([]);
  });

  it('a diagram only, «Save as», and a copy', async () => {
    for (const options of ['diagram', 'saveAs', 'copy'] as const) {
      for (const next of options === 'diagram' ? [B()] : [B(), repository(['cobro', B()], ['envio', C()])]) {
        const path = await opened();
        const { kept } = await readProjectFolder(path);
        const how = { diagram: { diagramOnly: true }, saveAs: { saveAs: true }, copy: { kept: keptFromFolder(path, kept) } }[options];
        await writeProjectFolder(path, next, { ...how, overwrite: true });
        expect(Object.keys(await tree(path)), options).not.toContain(`${OLD}/`);
      }
    }
  });
});

describe('a version 1 folder that becomes a repository without its process', () => {
  const two = (formatVersion3: boolean): ProjectDocument => {
    const processes = [processOf('cobro', B()), processOf('envio', C())].map((p, i) => (formatVersion3 ? { ...p, id: `process-00000000000${i}` } : p));
    return withProcesses(formatVersion3 ? { ...B(), formatVersion: 3, catalog: [] } : B(), processes, { repository: true });
  };

  it.each([['version 2', false], ['version 3', true]])('%s: what the old one held goes to its own folder, not to the first new process', async (_name, v3) => {
    const path = await theirs();
    await writeFile(join(path, 'broken.scenario.json'), '{');
    await readProjectFolder(path);
    const before = await tree(path);
    await writeProjectFolder(path, two(v3));
    const after = await tree(path);
    expect(after[`${OLD}/${ONLY_A}`]).toBe(before[ONLY_A]);
    expect(after[`${OLD}/${RUN_A}`]).toBe(before[RUN_A]);
    expect(after[ONLY_A]).toBeUndefined();
    // As before: the unreadable one goes with the first process.
    expect(after['processes/cobro/broken.scenario.json']).toBe(before['broken.scenario.json']);
    expect(processesOf(await read(path)).map((p) => [p.slug, Object.keys(p.scenarios), p.runs.length])).toEqual([
      ['cobro', ['as-is.scenario.json'], 0],
      ['envio', ['c.scenario.json'], 0],
    ]);
  });

  it('a name any of the new processes holds stays, and a new process keeps the folder it asks for', async () => {
    const path = await opened({ ...A(), scenarios: { ...A().scenarios, 'c.scenario.json': { name: 'c of A' } } });
    await writeProjectFolder(path, repository(['pedido-old', B()], ['envio', C()]));
    const after = await tree(path);
    expect(after['c.scenario.json']).toBeDefined();
    expect(after[`processes/pedido-old-2/${ONLY_A}`]).toBeDefined();
    expect(after[`processes/pedido-old/${ONLY_A}`]).toBeUndefined();
  });

  it('two processes made by the outline tools, with lanes', async () => {
    const made = async (outline: Outline, scenario: string): Promise<ProjectDocument> => {
      const file = join(dir, `${scenario}.lila`);
      await createLilaProcess(file, outline);
      const { model } = (await readLilaFile(file)).document;
      return { ...version1('x', { [scenario]: {} }), model };
    };
    const [first, second] = [await made(CREDIT, 'first.scenario.json'), await made(ORDER, 'second.scenario.json')];
    // They share element ids, such as the lane set's.
    expect(second.model.xml).toContain('id="LaneSet_1"');
    expect(first.model.xml).toContain('id="LaneSet_1"');
    const path = await opened(first);
    await writeProjectFolder(path, second);
    expect(await aside(path)).toContain(`${OLD}/first.scenario.json`);
    expect(Object.keys((await read(path)).scenarios)).toEqual(['second.scenario.json']);
  });
});
