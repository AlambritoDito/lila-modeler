/**
 * #1562: «Save as» into a folder that holds no project, but holds files with names of the layout,
 * removes none of them, and keeps one it writes over and that does not read. Real files.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { asVersion3 } from '../../src/project/index.js';
import type { ProjectDocument, StoredRun } from '../../src/project/index.js';
import { keptFromFolder, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';

const AS_IS = 'as-is.scenario.json';
const ASIDE = 'as-is.unreadable.scenario.json';
const RUN = 'runs/r1.result.json';
const BROKEN = '<<<<<<< HEAD';
const STRAY = '{"mine":true}';

let base: string;
let dir: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'lila-1562-'));
  dir = join(base, 'to');
  await mkdir(dir);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const model = (id: string): ProjectDocument['model'] => ({ id, name: 'model.bpmn', xml: `<definitions id="${id}"/>`, revision: 1 });
const v1 = (): ProjectDocument => ({
  version: 1,
  id: 'project-1',
  name: 'Order',
  model: model('P1'),
  scenarios: { [AS_IS]: { version: 1, name: 'AS-IS' } },
  scenarioRevisions: { [AS_IS]: 1 },
  runs: [{ id: 'r1', scenarioName: AS_IS, inputs: {} } as unknown as StoredRun],
});
const v2 = (): ProjectDocument => ({
  ...v1(),
  processes: [
    { slug: 'order', name: 'Order', model: model('P1'), scenarios: v1().scenarios, scenarioRevisions: { [AS_IS]: 1 }, runs: v1().runs },
    { slug: 'second', name: 'Second', model: model('P2'), scenarios: {}, scenarioRevisions: {}, runs: [] },
  ],
});
const v3 = (): ProjectDocument => asVersion3({ ...v1(), catalog: [{ type: 'role', id: 'role-1', name: 'Cook', revision: 1 }] });

async function put(at: string, files: Record<string, string>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(at, file)), { recursive: true });
    await writeFile(join(at, file), text);
  }
}
async function files(at = dir): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(at, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) out[join(entry.parentPath, entry.name).slice(at.length + 1)] = await readFile(join(entry.parentPath, entry.name), 'utf8');
  }
  return out;
}

/** Without a source (a project never saved), and as a copy of the folder it is open from. */
const ROUTES = {
  'a first save': async (document: ProjectDocument, overwrite = false) => writeProjectFolder(dir, document, { saveAs: true, overwrite }),
  'a copy': async (document: ProjectDocument, overwrite = false) => {
    const from = join(base, 'from');
    await mkdir(from, { recursive: true });
    await writeProjectFolder(from, document, { saveAs: true });
    const read = await readProjectFolder(from);
    return writeProjectFolder(dir, read.document, { saveAs: true, overwrite, kept: keptFromFolder(from, read.kept) });
  },
};

describe.each(Object.entries(ROUTES))('%s into a folder that is not a project (#1562)', (_name, save) => {
  const others = {
    'old.scenario.json': STRAY,
    'broken.scenario.json': BROKEN,
    'runs/other.result.json': BROKEN,
    'attachments/photo.png': 'photo',
    'records/2025/january.csv': 'a;b',
    'catalog/role/spring.json': BROKEN,
    'processes/order/process.json': STRAY,
    'notes.md': 'notes',
  };

  it.each([['version 1', v1], ['version 2', v2], ['version 3', v3]] as const)('%s removes nothing', async (_version, document) => {
    await put(dir, others);
    await save(document());
    expect(await files()).toMatchObject(others);
    expect((await readProjectFolder(dir)).document.scenarios).toHaveProperty([AS_IS]);
  });

  it.each([['version 2', v2], ['version 3', v3]] as const)('%s leaves a scenario and a run of the names it uses, also with overwrite', async (_version, document) => {
    const stray = { [AS_IS]: STRAY, [RUN]: STRAY };
    await put(dir, stray);
    await save(document());
    expect(await files()).toMatchObject(stray);
    await rm(dir, { recursive: true });
    await put(dir, { ...stray, 'lila-project.json': '{}' });
    await save(document(), true);
    expect(await files()).toMatchObject(stray);
  });

  it('version 1 keeps the scenario that does not read and that it writes over', async () => {
    await put(dir, { [AS_IS]: BROKEN });
    await save(v1());
    const now = await files();
    expect(now[ASIDE]).toBe(BROKEN);
    expect(JSON.parse(now[AS_IS]!)).toMatchObject({ name: 'AS-IS' });
  });
});

it('a copy that carries a kept scenario of that name keeps both', async () => {
  const from = join(base, 'from');
  await mkdir(from);
  await writeProjectFolder(from, v1(), { saveAs: true });
  await put(from, { [ASIDE]: 'theirs, carried' });
  const read = await readProjectFolder(from);
  await put(dir, { [AS_IS]: BROKEN });
  await writeProjectFolder(dir, read.document, { saveAs: true, kept: keptFromFolder(from, read.kept) });
  expect(await files()).toMatchObject({ [ASIDE]: 'theirs, carried', 'as-is.unreadable-2.scenario.json': BROKEN });
});

describe('a folder that is a project (#1562)', () => {
  it.each([{}, { saveAs: true }])('of version 1 still moves its model, scenarios and runs whole (%o)', async (options) => {
    await writeProjectFolder(dir, v1(), { saveAs: true });
    await readProjectFolder(dir);
    await writeProjectFolder(dir, v2(), options);
    expect(Object.keys(await files()).filter((name) => !name.startsWith('processes/'))).toEqual(['lila-project.json']);
  });

  it('is still refused when a scenario it would move changed outside', async () => {
    await writeProjectFolder(dir, v1(), { saveAs: true });
    await readProjectFolder(dir);
    await put(dir, { [AS_IS]: '{"changed":"outside"}' });
    await expect(writeProjectFolder(dir, v2())).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect((await files())[AS_IS]).toBe('{"changed":"outside"}');
  });

  it('is still replaced whole by a copy of the same project', async () => {
    await writeProjectFolder(dir, { ...v1(), scenarios: { ...v1().scenarios, 'old.scenario.json': { version: 1, name: 'old' } } }, { saveAs: true });
    await ROUTES['a copy'](v1());
    expect(Object.keys(await files())).not.toContain('old.scenario.json');
  });
});
