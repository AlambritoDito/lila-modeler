/**
 * #1392: a save that overwrites keeps what another program added — scenarios, runs and whole
 * processes — in a `.lila` as in a folder, and deletes only what this session held.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseBpmn } from '../../src/bpmn/index.js';
import { simulate } from '../../src/index.js';
import { ScenarioSchema } from '../../src/scenario.js';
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
import { openLilaProcess, openLilaProject, writeLilaProject } from '../../src/project-fs/input.js';
import { planLilaWrite } from '../../src/project-fs/lilaFile.js';

const xml = (id: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d_${id}" targetNamespace="x"><bpmn:process id="${id}"/></bpmn:definitions>\n`;
const A = 'as-is.scenario.json';
const processDocument = (slug: string): ProcessDocument => ({
  slug, name: slug, model: { id: `P_${slug}`, name: 'model.bpmn', xml: xml(`P_${slug}`), revision: 1 },
  scenarios: { [A]: { name: 'AS-IS' } }, scenarioRevisions: {}, runs: [],
});
const single = (): ProjectDocument => {
  const { slug: _slug, name: _name, ...process } = processDocument('one');
  return { version: 1, id: 'project-1', name: 'One', ...process };
};
const repository = (version3: boolean): ProjectDocument => {
  const processes = [processDocument('one'), processDocument('two')].map((p, i) => (version3 ? { ...p, id: `process-00000000000${i}` } : p));
  return withProcesses(version3 ? { ...single(), formatVersion: 3, catalog: [] } : single(), processes, { repository: true });
};
const LAYOUTS = [
  ['version 1', single],
  ['version 2', () => repository(false)],
  ['version 3', () => repository(true)],
] as const;

let dir: string;
let made = 0;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-unseen-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Files = Record<string, string>;

/** A project on disk: what this session and another program do to it. */
interface Container {
  readonly path: string;
  read(): Promise<ProjectDocument>;
  save(document: ProjectDocument, overwrite?: boolean): Promise<unknown>;
  /** Every file, by entry name. */
  files(): Promise<Files>;
  /** Another program writes these files, and removes `gone`. */
  put(files: Files, gone?: readonly string[]): Promise<void>;
}

async function lila(start: ProjectDocument): Promise<Container> {
  const path = join(dir, `p-${++made}.lila`);
  await writeLilaFile(path, start);
  // Under another path, so that this session has seen nothing of it.
  const theirs = join(dir, `theirs-${made}.lila`);
  await rename(path, theirs);
  const files = async (): Promise<Files> => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await readFile(theirs)))).map(([n, b]) => [n, Buffer.from(b).toString('utf8')]));
  return {
    path: theirs,
    read: async () => (await readLilaFile(theirs)).document,
    save: (document, overwrite = false) => writeLilaFile(theirs, document, { overwrite }),
    files,
    put: async (more, gone = []) => {
      const all = Object.entries({ ...(await files()), ...more }).filter(([n]) => !gone.includes(n));
      await writeFile(theirs, zipSync(Object.fromEntries(all.map(([n, t]) => [n, strToU8(t)]))));
    },
  };
}

async function folder(start: ProjectDocument): Promise<Container> {
  const first = join(dir, `made-${++made}`);
  await mkdir(first);
  await writeProjectFolder(first, start);
  const path = join(dir, `theirs-${made}`);
  await rename(first, path);
  return {
    path,
    read: async () => (await readProjectFolder(path)).document,
    save: (document, overwrite = false) => writeProjectFolder(path, document, { overwrite }),
    files: async () => {
      const { readdir } = await import('node:fs/promises');
      const out: Files = {};
      for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = join(entry.parentPath, entry.name);
        out[file.slice(path.length + 1).replaceAll('\\', '/')] = await readFile(file, 'utf8');
      }
      return out;
    },
    put: async (more, gone = []) => {
      for (const name of gone) await rm(join(path, name));
      for (const [name, content] of Object.entries(more)) {
        await mkdir(dirname(join(path, name)), { recursive: true });
        await writeFile(join(path, name), content);
      }
    },
  };
}

const SCENARIO = '{ "name": "THEIRS" }\n';
/** A real stored run: the readers of a `.lila` check its whole shape. */
let RUN = '';
beforeAll(async () => {
  const example = join(import.meta.dirname, '../../../../examples/pedido');
  const model = await readFile(join(example, 'model.bpmn'), 'utf8');
  const asIs = JSON.parse(await readFile(join(example, A), 'utf8')) as { run: object };
  const scenario = ScenarioSchema.parse({ ...asIs, run: { ...asIs.run, replications: 1 } });
  const { ir } = await parseBpmn(model);
  const result = simulate(ir, { ...scenario, model: scenario.model!, run: scenario.run! }, { log: false });
  const inputs = { modelRevision: 1, scenarioRevision: 0, xml: model, scenario };
  RUN = `${JSON.stringify({ id: 'run-theirs', scenarioName: A, result, inputs }, null, 2)}\n`;
}, 120_000);

/** What another program does to add the process `slug`, as a repository of its own would list it. */
async function addProcess(project: Container, slug: string, name = slug): Promise<Files> {
  const manifest = JSON.parse((await project.files())['lila-project.json']!);
  const files: Files = {
    [`processes/${slug}/model.bpmn`]: `﻿${xml(`P_${slug}`)}`,
    [`processes/${slug}/to-be.scenario.json`]: SCENARIO,
    [`processes/${slug}/runs/run-theirs.result.json`]: RUN,
  };
  const entry = (s: string, n: string) => ({ slug: s, name: n, model: { id: `P_${s}`, name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} });
  const moved: string[] = [];
  const id = manifest.version === 3 ? { id: 'process-theirs000001' } : {};
  if (manifest.version === 1) {
    // Version 1 to a repository: the first process moves to its folder.
    const all = await project.files();
    for (const [file, text] of Object.entries(all)) {
      if (file !== 'model.bpmn' && !file.endsWith('.scenario.json')) continue;
      files[`processes/one/${file}`] = text;
      moved.push(file);
    }
    manifest.version = 2;
    manifest.processes = [{ ...entry('one', 'One'), model: { ...manifest.model } }];
    delete manifest.model;
  }
  manifest.processes.push({ ...id, ...entry(slug, name) });
  files['lila-project.json'] = JSON.stringify(manifest);
  await project.put(files, moved);
  return files;
}

const slugsOf = (d: ProjectDocument): string[] => processesOf(d).map((p) => p.slug);
const manifestSlugs = async (project: Container): Promise<string[]> =>
  ((JSON.parse((await project.files())['lila-project.json']!).processes ?? []) as { slug: string }[]).map((p) => p.slug);

const rename1 = (d: ProjectDocument, name: string): ProjectDocument => ({ ...d, name });
/** `document` without the process `two`. */
const withoutTwo = (d: ProjectDocument): ProjectDocument => withProcesses(d, processesOf(d).filter((p) => p.slug !== 'two'), { repository: true });
const edit = (d: ProjectDocument, scenarios: ProjectDocument['scenarios']): ProjectDocument => ({ ...d, scenarios });

describe.each([['.lila', lila], ['folder', folder]] as const)('%s', (kind, make) => {
  describe.each(LAYOUTS)('%s', (_layout, start) => {
    it('a process another program added stays, byte for byte, through three saves and a reopening', async () => {
      const project = await make(start());
      const document = await project.read();
      const theirs = await addProcess(project, 'theirs');
      if (kind === '.lila' || theirs['lila-project.json'] !== undefined) {
        await expect(project.save(rename1(document, 'Mine'))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
      }
      await project.save(rename1(document, 'Mine'), true);
      await project.save(rename1(document, 'Mine 2'));
      // Then the person deletes something of their own.
      const fewer = document.processes === undefined ? edit(document, {}) : withoutTwo(document);
      await project.save(fewer);
      const files = await project.files();
      for (const [file, text] of Object.entries(theirs)) {
        if (file.startsWith('processes/theirs/')) expect(files[file], file).toBe(text);
      }
      expect(await manifestSlugs(project)).toContain('theirs');
      const again = await project.read();
      expect(slugsOf(again)).toContain('theirs');
      expect(slugsOf(again)).toHaveLength(2);
      expect(slugsOf(again)).not.toContain('two');
      expect(processesOf(again).at(-1)!.scenarios['to-be.scenario.json']).toEqual({ name: 'THEIRS' });
      expect(processesOf(again).at(-1)!.runs.map((r) => r.id)).toEqual(['run-theirs']);
      if (document.processes === undefined) expect(again.scenarios).toEqual({});
      // Reopened and renamed here, one save makes it this session's: then it can be deleted.
      await project.save(withProcesses(again, processesOf(again).map((p) => (p.slug === 'theirs' ? { ...p, name: 'Mine now' } : p)), { repository: true }));
      // A folder that was version 1 reports the root files the other program moved, once.
      await project.save(withProcesses(again, [processesOf(again)[0]!], { repository: true }), true);
      expect((await project.read()).processes ?? []).toEqual([]);
    });

    it('a scenario and a run another program added to a process stay, and go once this session holds them', async () => {
      const project = await make(start());
      const document = await project.read();
      const at = document.processes === undefined ? '' : 'processes/one/';
      await project.put({ [`${at}theirs.scenario.json`]: SCENARIO, [`${at}runs/run-theirs.result.json`]: RUN });
      for (const name of ['Mine', 'Mine 2', 'Mine 3']) await project.save(rename1(document, name), name === 'Mine');
      expect((await project.files())[`${at}theirs.scenario.json`]).toBe(SCENARIO);
      expect((await project.files())[`${at}runs/run-theirs.result.json`]).toBe(RUN);
      // Read again, saved (so held) and then removed: gone.
      const again = await project.read();
      await project.save(again);
      await project.save(edit(again, document.scenarios));
      expect(Object.keys((await project.read()).scenarios)).toEqual([A]);
    });

    it('a scenario that a later read found missing is no longer one to delete', async () => {
      const project = await make(start());
      const document = await project.read();
      const at = document.processes === undefined ? '' : 'processes/one/';
      const text = (await project.files())[`${at}${A}`]!;
      await project.put({}, [`${at}${A}`]);
      await project.read();
      await project.put({ [`${at}${A}`]: text });
      await project.save(edit(document, {}), true);
      expect((await project.files())[`${at}${A}`]).toBe(text);
    });

    it('a scenario of the same name added on both sides is written once, as the document has it', async () => {
      const project = await make(start());
      const document = await project.read();
      const at = document.processes === undefined ? '' : 'processes/one/';
      await project.put({ [`${at}new.scenario.json`]: SCENARIO });
      const mine = edit(document, { ...document.scenarios, 'new.scenario.json': { name: 'MINE' } });
      await expect(project.save(mine)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
      await project.save(mine, true);
      expect((await project.read()).scenarios['new.scenario.json']).toEqual({ name: 'MINE' });
    });

    it('a process in the folder of one this document adds refuses, and writes nothing', async () => {
      const project = await make(start());
      const document = await project.read();
      await addProcess(project, 'theirs');
      const before = await project.files();
      const id = document.formatVersion === 3 ? { id: 'process-mine00000001' } : {};
      const mine = withProcesses(document, [...processesOf(document), { ...processDocument('theirs'), ...id, name: 'Mine' }], { repository: true });
      await expect(project.save(mine, true)).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
      expect(await project.files()).toEqual(before);
    });

    if (start().processes !== undefined) {
      it('a process deleted here stays deleted, changed by another program or not', async () => {
        const project = await make(start());
        const document = await project.read();
        await project.put({ 'processes/two/model.bpmn': xml('P_changed') });
        await project.save(withoutTwo(document), true);
        await project.save(withoutTwo(document));
        expect(await manifestSlugs(project)).not.toContain('two');
      });
    }

    it('a later read adds nothing to what may be deleted', async () => {
      const project = await make(start());
      const document = await project.read();
      await addProcess(project, 'theirs');
      await project.read(); // a reload that never became the open project
      await project.save(rename1(document, 'Mine'), true);
      expect(await manifestSlugs(project)).toContain('theirs');
    });

    it.each([['with', true], ['without', false]] as const)('after a restore %s the new rows', async (_what, rows) => {
      const project = await make(start());
      const document = await project.read();
      const state = diskState(project.path).filter(([name]) => rows || !name.startsWith('\0@'));
      await addProcess(project, 'theirs');
      await readQuietly(() => project.read());
      adoptDiskState(project.path, state);
      const fewer = document.processes === undefined ? document : withoutTwo(document);
      await project.save(fewer, true);
      expect(await manifestSlugs(project)).toContain('theirs');
      // With them the deletion still applies; without them the doubt keeps the process.
      if (document.processes !== undefined) expect((await manifestSlugs(project)).includes('two')).toBe(!rows);
    });
  });
});

it.each([['.lila', lila], ['folder', folder]] as const)('%s: a process with the model id of the one of a version 1 project stays, after a rename too', async (_kind, make) => {
  const project = await make(single());
  const document = await project.read();
  const theirs = await addProcess(project, 'theirs');
  await project.put({ 'processes/theirs/model.bpmn': theirs['processes/theirs/model.bpmn']!.replaceAll('P_theirs', 'P_one') });
  const manifest = JSON.parse((await project.files())['lila-project.json']!);
  manifest.processes[1].model.id = 'P_one';
  await project.put({ 'lila-project.json': JSON.stringify(manifest) });
  await project.save(rename1(document, 'Mine'), true);
  await project.save(rename1(document, 'Mine 2'));
  expect(await manifestSlugs(project)).toEqual(['one', 'theirs']);
});

it('what another program added before a command read the file is deleted by it (the CLI and the MCP server)', async () => {
  const project = await lila(repository(true));
  await project.read(); // a long-running server has read the file before
  await addProcess(project, 'theirs');
  await project.put({ 'processes/one/theirs.scenario.json': SCENARIO });
  const opened = await openLilaProject(project.path);
  await writeLilaProject(await openLilaProcess(project.path, { process: 'one' }), withProcesses(opened.document, [{ ...processesOf(opened.document)[0]!, scenarios: {} }, processesOf(opened.document)[1]!], { repository: true }));
  const after = await project.read();
  expect(slugsOf(after)).toEqual(['one', 'two']);
  expect(after.scenarios).toEqual({});
});

it('planLilaWrite applies the rule of the write to the records another program added', async () => {
  const start = repository(true);
  const project = await lila(start);
  const document = await project.read();
  const sha256 = createHash('sha256').update('a').digest('hex');
  const file = `attachments/${sha256}.txt`;
  const object = { type: 'document', id: 'document-theirs000001', name: 'D', revision: 1, attachment: { file, name: 'a.txt', mediaType: 'text/plain', size: 1, sha256 } };
  await project.put({ 'catalog/document/document-theirs000001.json': JSON.stringify(object), [file]: 'a' });
  const options = { overwrite: true, prune: true };
  const plan = await planLilaWrite(project.path, document, options);
  expect(plan.attachmentsRemoved).toEqual([]);
  expect((await writeLilaFile(project.path, document, options)).attachmentsRemoved).toEqual([]);
});
