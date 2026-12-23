/**
 * Names Windows cannot hold (#977, RM-04 § 9.1): a write to a folder on Windows is refused before
 * anything is written. The platform is injected, so every system runs these; the last block writes
 * real folders and runs on Windows only (`.github/workflows/desktop.yml`).
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  keptFromPreserved,
  readLilaFile,
  readProjectFolder,
  WindowsNamesError,
  writeLilaFile,
  writeProjectFolder,
  writeProjectFolderScenario,
  type WriteProjectFsImpl,
} from '../../src/project-fs/index.js';
import { windowsUnholdable } from '../../src/project-fs/projectIO.js';
import { processesOf, withProcesses, type ProjectDocument } from '../../src/project/index.js';
import { BPMN, keptSixEntries } from '../project/fixtures/kept-six.js';

const WINDOWS: WriteProjectFsImpl = { platform: 'win32' };
const SCENARIO = { version: 1, name: 'x', model: 'model.bpmn' };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-windows-names-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Every file (with its sha256) and every folder under `root`. */
async function tree(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) out.push(`${entry.name}/`, ...(await tree(path)).map((line) => `${entry.name}/${line}`));
    else out.push(`${entry.name} ${createHash('sha256').update(await readFile(path)).digest('hex')}`);
  }
  return out.sort();
}

function project(changes: Partial<ProjectDocument> = {}): ProjectDocument {
  return {
    version: 1,
    id: 'names-project',
    name: 'Front desk',
    model: { id: 'm', name: 'model.bpmn', xml: BPMN, revision: 1 },
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
    ...changes,
  };
}

/** `project()` with a second process whose slug is `slug`. */
function withSlug(slug: string): ProjectDocument {
  const base = project();
  return withProcesses(base, [...processesOf(base), { ...processesOf(base)[0]!, slug, name: slug }]);
}

async function archive(extra: Readonly<Record<string, string>>): Promise<Awaited<ReturnType<typeof readLilaFile>>> {
  const file = join(dir, 'src.lila');
  await writeFile(file, zipSync({ ...keptSixEntries({ extra }) } as Zippable));
  return readLilaFile(file);
}

/** The refusal of `write`, with `to` left exactly as it was. */
async function refused(to: string, write: () => Promise<unknown>): Promise<string> {
  const before = await tree(to);
  const error = await write().then(
    () => new Error('written'),
    (raw: unknown) => raw,
  );
  expect(error).toBeInstanceOf(WindowsNamesError);
  expect((error as WindowsNamesError).code).toBe('LILA-ENTRY-PATH');
  expect(await tree(to)).toEqual(before);
  return (error as Error).message;
}

async function folder(name: string): Promise<string> {
  const to = join(dir, name);
  await mkdir(to);
  return to;
}

describe('windowsUnholdable', () => {
  it.each([
    'CON', 'prn', 'Aux', 'NUL', 'COM0', 'com9', 'LPT0', 'lpt9', 'com¹', 'LPT²', 'com³', 'CONIN$', 'conout$',
    'nul.txt', 'con.scenario.json', 'aux .txt', 'CON ', 'a.', 'a ', '...', 'a<b', 'a>b', 'a:b', 'a"b', 'a|b', 'a?b', 'a*b', 'a\u0001b', 'a\u001fb',
  ])('refuses %j on Windows, at any depth', (segment) => {
    expect(windowsUnholdable(`x/${segment}/y`, 'win32')).toEqual([`x/${segment}`]);
    expect(windowsUnholdable(segment, 'linux')).toEqual([]);
    expect(windowsUnholdable(segment, 'darwin')).toEqual([]);
  });

  it.each(['console', 'nul-1', 'com10', 'com', 'lpt', 'auxiliary.json', 'a.con', 'conin', '.gitignore', ' a', 'a b', 'a.b', 'ñandú', 'a\u007fb', "it's (1) [2] #3 & 4%"])(
    'holds %j',
    (segment) => expect(windowsUnholdable(`x/${segment}`, 'win32')).toEqual([]),
  );

  it('names every bad segment, after the path collapses', () => {
    expect(windowsUnholdable('a.//./nul/b', 'win32')).toEqual(['a.', 'a./nul']);
  });
});

describe('a write to a folder for Windows', () => {
  it.each([
    ['a kept entry', 'notes/aux.txt'],
    ['a kept entry ending in a dot', 'notes./a.md'],
    ['a kept entry with a colon', 'notes/a:b'],
  ])('refuses %s in a copy, before anything is written', async (_what, name) => {
    const read = await archive({ [name]: 'kept' });
    for (const to of [await folder('empty'), join(dir, 'missing', 'full')]) {
      if (to.endsWith('full')) {
        await mkdir(to, { recursive: true });
        const clean = await archive({});
        await writeProjectFolder(to, clean.document, { saveAs: true, kept: keptFromPreserved(clean.preserved) }, WINDOWS);
        await writeFile(join(dir, 'src.lila'), zipSync({ ...keptSixEntries({ extra: { [name]: 'kept' } }) } as Zippable));
      }
      const message = await refused(to, () => writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) }, WINDOWS));
      expect(message).toContain(JSON.stringify(name));
      expect(message).toContain('.lila');
    }
  });

  it.each([
    ['a scenario', project({ scenarios: { 'con.scenario.json': SCENARIO } }), 'con.scenario.json'],
    ['a new process', withSlug('aux'), 'processes/aux/model.bpmn'],
    ['a catalog object', project({ formatVersion: 3, catalog: [{ type: 'role', id: 'nul', name: 'N', revision: 1 }] }), 'catalog/role/nul.json'],
    ['a run', project({ runs: [{ id: '12:00', scenarioName: 's', inputs: {} } as never] }), 'runs/12:00.result.json'],
  ])('refuses %s, on a save in place and on a first one', async (_what, document, name) => {
    const to = await folder('project');
    await refused(to, () => writeProjectFolder(to, document, { saveAs: true }, WINDOWS));
    await writeProjectFolder(to, project(), {}, WINDOWS);
    expect(await refused(to, () => writeProjectFolder(to, document, {}, WINDOWS))).toContain(JSON.stringify(name));
  });

  it('lists the first ten names and counts the rest', async () => {
    const scenarios = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a${i + 10}?.scenario.json`, SCENARIO]));
    const to = await folder('project');
    const message = await refused(to, () => writeProjectFolder(to, project({ scenarios }), {}, WINDOWS));
    expect(message).toContain('"a19?.scenario.json" and 2 more');
    expect(message).not.toContain('a20');
  });

  it('refuses a new scenario file of `patch_scenario` (`writeProjectFolderScenario`)', async () => {
    for (const [name, document] of [['one', project()], ['repository', withSlug('billing')]] as const) {
      const to = await folder(name);
      await writeProjectFolder(to, document);
      const at = name === 'one' ? to : join(to, 'processes', 'billing');
      await refused(to, () => writeProjectFolderScenario(join(at, 'nul.scenario.json'), SCENARIO, 'en', WINDOWS));
      await expect(writeProjectFolderScenario(join(at, 'ok.scenario.json'), SCENARIO, 'en', WINDOWS)).resolves.toMatchObject({ written: true });
    }
  });

  // POSIX holds these, so it stands for a folder that already lists such a name.
  it.skipIf(process.platform === 'win32')('still saves in place a folder that already holds the name, in any letter case', async () => {
    const document = project({ scenarios: { 'con.scenario.json': SCENARIO } });
    await writeProjectFolder(dir, document, {}, { platform: 'linux' });
    await writeProjectFolder(dir, document, {}, WINDOWS);
    await writeFile(join(dir, 'AUX.scenario.json'), '{}');
    await writeProjectFolder(dir, project({ scenarios: { ...document.scenarios, 'aux.scenario.json': SCENARIO } }), { overwrite: true }, WINDOWS);
  });

  it.skipIf(process.platform === 'win32')('writes the same project on macOS and Linux', async () => {
    const read = await archive({ 'notes/aux.txt': 'kept' });
    for (const platform of ['linux', 'darwin'] as const) {
      const to = await folder(platform);
      await writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) }, { platform });
      expect(await readFile(join(to, 'notes', 'aux.txt'), 'utf8')).toBe('kept');
    }
  });
});

describe.runIf(process.platform === 'win32')('on a real Windows folder', () => {
  it('refuses the copy and leaves the folder unchanged, and `.lila` keeps the entry byte for byte', async () => {
    const read = await archive({ 'notes/aux.txt': 'kept', 'notes./a.md': 'dot' });
    const to = await folder('project');
    await writeFile(join(to, 'foreign.txt'), 'mine');
    const message = await refused(to, () => writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) }));
    for (const name of ['notes/aux.txt', 'notes./a.md']) expect(message).toContain(JSON.stringify(name));

    const copy = join(dir, 'copy.lila');
    await writeLilaFile(copy, read.document, { saveAs: true, preserved: read.preserved });
    const again = (await readLilaFile(copy)).preserved.entries;
    for (const name of ['notes/aux.txt', 'notes./a.md']) expect(again[name]).toEqual(read.preserved.entries[name]);
  });

  it('writes and reopens an ordinary project, and refuses a new process that is a device name', async () => {
    const read = await archive({ 'notes/plain.txt': 'kept' });
    const to = await folder('project');
    await writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) });
    const opened = await readProjectFolder(to);
    expect(opened.document.id).toBe(read.document.id);
    expect(await readFile(join(to, 'notes', 'plain.txt'), 'utf8')).toBe('kept');
    await writeProjectFolder(to, opened.document);
    const next = withProcesses(opened.document, [...processesOf(opened.document), { ...processesOf(opened.document)[0]!, id: 'process-aux000000000', slug: 'aux', name: 'Aux' }]);
    expect(await refused(to, () => writeProjectFolder(to, next))).toContain('processes/aux/model.bpmn');
  });

  it('still saves in place a folder that already holds such a name', async () => {
    const to = await folder('project');
    await writeProjectFolder(to, project());
    await writeFile(join(to, 'con.scenario.json'), JSON.stringify(SCENARIO));
    const opened = await readProjectFolder(to);
    expect(Object.keys(opened.document.scenarios)).toEqual(['con.scenario.json']);
    await writeProjectFolder(to, opened.document);
    expect(await readdir(to)).toContain('con.scenario.json');
  });
});
