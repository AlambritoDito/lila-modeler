/**
 * #1398: a read that does not become the open project is taken back, so that the next save compares
 * with, and deletes only, what the document on screen was read from. Real files, no Electron.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeLila, processesOf, readLilaPreserved, type ProjectDocument } from '@lila-modeler/engine/project';
import { isOwnSnapshot } from '@lila-modeler/engine/project-fs';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { readAndOpen, readProjectKeeping, restoreSource, undoLastRead, writeProjectKeeping, type SourceRegistry } from './keptEntries.js';
import { watchProject } from './projectWatcher.js';

const xml = (id: string, task = 'T'): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test">
  <bpmn:process id="${id}" isExecutable="false"><bpmn:startEvent id="S"/><bpmn:task id="${task}"/></bpmn:process>
</bpmn:definitions>`;
const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
const process = (slug: string, id: string) => ({
  id: `process-${slug === 'front' ? '4k9w2m7q1z8c' : '7m2q9x4k1wzd'}`, slug, name: slug,
  model: { id, name: 'model.bpmn', revision: 1 }, scenarioRevisions: {},
});
const manifest = (name: string, processes: unknown[]): Uint8Array => json({ version: 3, id: 'qa-project', name, processes });
const SCENARIO = 'processes/front/a.scenario.json';
const MODEL = 'processes/front/model.bpmn';
const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
const role = (id: string): Uint8Array => json({ type: 'role', id, name: id, revision: 1 });

function files(): Record<string, Uint8Array> {
  return {
    'lila-project.json': manifest('Hotel', [process('front', 'Process_Front')]),
    [MODEL]: strToU8(xml('Process_Front')),
    [SCENARIO]: json({ version: 1, name: 'A' }),
    [ROLE]: role('role-7k2m9q4x1pzd'),
    'notes.md': strToU8('kept note'),
  };
}

/** What another program adds: seen first by the read that is taken back. */
function added(): Record<string, Uint8Array> {
  return {
    'lila-project.json': manifest('Hotel', [process('front', 'Process_Front'), process('back', 'Process_Back')]),
    'processes/back/model.bpmn': strToU8(xml('Process_Back')),
    'processes/front/theirs.scenario.json': json({ version: 1, name: 'Theirs' }),
    'catalog/role/role-9x4k1wzd7m2q.json': role('role-9x4k1wzd7m2q'),
    [HOTEL_MAP_ENTRY]: json(HOTEL_MAP),
  };
}

let tmp: string;
let sources: SourceRegistry;

beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-unopened-')));
  sources = new Map();
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Writes by hand, as another program would: nothing of it is recorded. */
async function put(dir: string, entries: Record<string, Uint8Array>): Promise<string> {
  for (const [name, bytes] of Object.entries(entries)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), bytes);
  }
  return dir;
}

/** The project as a folder or a `.lila`, and how another program changes it and what it holds. */
const CONTAINERS = [
  {
    kind: 'folder',
    create: (name: string) => put(join(tmp, name), files()),
    change: async (at: string, entries: Record<string, Uint8Array>): Promise<void> => void (await put(at, entries)),
    bytes: async (at: string, name: string): Promise<string | undefined> => readFile(join(at, name), 'utf8').catch(() => undefined),
  },
  {
    kind: '.lila',
    create: async (name: string) => {
      const file = join(tmp, `${name}.lila`);
      await writeFile(file, zipSync(files()));
      return file;
    },
    change: async (at: string, entries: Record<string, Uint8Array>): Promise<void> => {
      await writeFile(at, zipSync({ ...unzipSync(new Uint8Array(await readFile(at))), ...entries }));
    },
    bytes: async (at: string, name: string): Promise<string | undefined> => {
      const found = unzipSync(new Uint8Array(await readFile(at)))[name];
      return found === undefined ? undefined : strFromU8(found);
    },
  },
] as const;

const open = async (at: string): Promise<ProjectDocument> => (await readProjectKeeping(sources, at)).document;
const save = (at: string, document: ProjectDocument, overwrite = false): Promise<void> => writeProjectKeeping(sources, at, document, { overwrite });
const withoutScenario = (document: ProjectDocument): ProjectDocument => ({
  ...document,
  processes: document.processes?.map((p) => ({ ...p, scenarios: {} })),
  ...(document.process === undefined ? {} : { scenarios: {} }),
});
const scenariosOf = (document: ProjectDocument): string[] => processesOf(document).flatMap((p) => Object.keys(p.scenarios));

describe.each(CONTAINERS)('a read that does not open, $kind (#1398)', ({ create, change, bytes }) => {
  const theirs = { 'lila-project.json': manifest('Renamed outside', [process('front', 'Process_Front')]), [MODEL]: strToU8(xml('Process_Front', 'TheirTask')) };
  const unchanged = async (at: string): Promise<void> => {
    for (const [name, content] of Object.entries(theirs)) expect(await bytes(at, name)).toBe(strFromU8(content));
  };

  it('leaves the save of the document on screen meeting E-CAMBIO-EXTERNO', async () => {
    const at = await create('p');
    const document = await open(at);
    await change(at, theirs);
    await open(at);
    undoLastRead(sources);
    await expect(save(at, document)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await unchanged(at);
  });

  it('a reload that does open saves as before', async () => {
    const at = await create('p');
    await open(at);
    await change(at, theirs);
    const reloaded = await open(at);
    await save(at, { ...reloaded, name: 'Mine' });
    expect(await bytes(at, MODEL)).toBe(xml('Process_Front', 'TheirTask'));
    expect((await open(at)).name).toBe('Mine');
  });

  it('keeps what it saw first through a save that overwrites', async () => {
    const at = await create('p');
    const document = await open(at);
    await change(at, added());
    await open(at);
    undoLastRead(sources);
    await save(at, document, true);
    for (const [name, content] of Object.entries(added())) {
      if (name !== 'lila-project.json') expect(await bytes(at, name), name).toBe(strFromU8(content));
    }
    expect(await bytes(at, 'lila-project.json')).toContain('"back"');
  });

  it.each([false, true])('taken back on a first read (doubt: %s), a later Open still lets a deleted scenario stick (#1395)', async (doubt) => {
    const at = await create('p');
    await open(at);
    undoLastRead(sources, doubt);
    const document = await open(at);
    expect(scenariosOf(document)).toEqual(['a.scenario.json']);
    await save(at, withoutScenario(document));
    expect(scenariosOf(await open(at))).toEqual([]);
  });

  it('a first read taken back in doubt asks before a save over what it saw', async () => {
    const at = await create('p');
    const document = await open(at);
    undoLastRead(sources, true);
    await expect(save(at, document)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
  });

  it('is taken back once, and not after a write', async () => {
    const at = await create('p');
    const document = await open(at);
    await change(at, theirs);
    await open(at);
    const reloaded = await open(at); // only the last read can be taken back
    undoLastRead(sources);
    await change(at, { ...theirs, 'lila-project.json': manifest('Renamed once more', [process('front', 'Process_Front')]) });
    await readProjectKeeping(new Map(), at); // recorded elsewhere: a second undo must not touch it
    undoLastRead(sources);
    await save(at, reloaded);
    const b = await create('b');
    await open(b);
    const c = join(tmp, 'c.lila');
    await writeProjectKeeping(sources, c, document, { saveAs: true });
    undoLastRead(sources);
    expect(sources.get('qa-project')?.path).toBe(c);
    await save(c, document);
  });
});

describe('the source registry and other projects (#1398)', () => {
  const [folder, lila] = CONTAINERS;

  it('a folder read refused halfway changes nothing of what is known', async () => {
    const at = await folder.create('p');
    const document = await open(at);
    const theirs = strToU8(xml('Process_Front', 'TheirTask'));
    // The second process has no model: the read is refused after the first one was recorded.
    await folder.change(at, { 'lila-project.json': manifest('Hotel', [process('front', 'Process_Front'), process('back', 'Process_Back')]), [MODEL]: theirs });
    await expect(open(at)).rejects.toMatchObject({ code: 'E-SIN-MODELO' });
    await expect(save(at, document)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await folder.bytes(at, MODEL)).toBe(strFromU8(theirs));
  });

  it('a folder and a .lila at different paths do not affect each other', async () => {
    const a = await folder.create('a');
    const b = await lila.create('b');
    const fromFolder = await open(a);
    const fromLila = await open(b);
    await lila.change(b, { 'notes.md': strToU8('theirs') });
    await open(b);
    undoLastRead(sources);
    await expect(save(b, fromLila)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await save(a, withoutScenario(fromFolder));
    expect(await folder.bytes(a, SCENARIO)).toBeUndefined();
  });

  it('a copy after it carries the entries of the source on screen', async () => {
    const a = await lila.create('a');
    const b = await lila.create('b');
    await lila.change(b, { 'notes.md': strToU8('of another copy') });
    const document = await open(a);
    await open(b); // the same project id
    undoLastRead(sources);
    const copy = join(tmp, 'copy.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    const { entries } = readLilaPreserved(new Uint8Array(await readFile(copy))).preserved;
    expect(strFromU8(entries['notes.md']!)).toBe('kept note');
  });

  it('a project first read and taken back is not a source', async () => {
    await open(await lila.create('a'));
    undoLastRead(sources);
    expect(sources.size).toBe(0);
  });

  it('a restore is not taken back with the read before it', async () => {
    const a = await lila.create('a');
    const b = await lila.create('b');
    const document = await open(a);
    const recovery = encodeLila(document);
    const project = createHash('sha256').update(document.id, 'utf8').digest('hex');
    await restoreSource(sources, recovery, { project, source: b });
    undoLastRead(sources);
    expect(sources.get(document.id)?.path).toBe(b);
  });

  it('the watcher does not report the change again once the read is taken back', async () => {
    const a = await folder.create('a');
    await open(a);
    const onChange = vi.fn();
    const watcher = watchProject({ target: a, singleFile: false, isOwn: isOwnSnapshot, onChange, debounceMs: 30 });
    try {
      const later = () => new Promise((resolve) => setTimeout(resolve, 300));
      await folder.change(a, { [MODEL]: strToU8(xml('Process_Front', 'TheirTask')) });
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      await open(a); // the reload, which does not open
      undoLastRead(sources);
      await later();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(await isOwnSnapshot(join(a, ...MODEL.split('/')))).toBe(false);
    } finally {
      watcher.close();
    }
  });
});

/** The ways an Open of `clone` can be refused, each through what `main.ts` calls. */
const REFUSALS = [
  ['a step of the main process fails after the read', (clone: string) =>
    expect(readAndOpen(sources, clone, undefined, () => Promise.reject(new Error('recents')))).rejects.toThrow('recents')],
  ['the renderer does not draw it (lila:watchProject)', async (clone: string) => {
    await open(clone);
    undoLastRead(sources);
  }],
  ['the renderer does not draw it, with nothing open before (lila:forgetProject)', async (clone: string) => {
    await open(clone);
    undoLastRead(sources, true);
  }],
] as const;

describe.each(CONTAINERS)('the steps of #1401, the open project a $kind', ({ kind, create, change, bytes }) => {
  describe.each(CONTAINERS)('a clone that is a $kind', (other) => {
    it.each(REFUSALS)('%s: the save replaces nothing', async (_how, refuse) => {
      const at = await create('a');
      const clone = await other.create('b');
      await other.change(clone, { 'notes.md': strToU8('of the clone') });
      const document = await open(at);
      await refuse(clone);
      if (kind === 'folder') await change(at, { 'processes/front/theirs.scenario.json': added()['processes/front/theirs.scenario.json']! });
      await save(at, document);
      expect(await bytes(at, 'notes.md')).toBe('kept note');
      if (kind !== 'folder') return;
      expect(await bytes(at, 'processes/front/theirs.scenario.json')).toBe(strFromU8(added()['processes/front/theirs.scenario.json']!));
    });
  });
});

/** #1401, second defect: a folder this session read, and then saved to as a copy from the clone. */
describe('a copy over a folder this session read (#1401)', () => {
  const [folder] = CONTAINERS;

  it.each(CONTAINERS)('from a clone that opened, a $kind: what another program added stays, and is said', async (other) => {
    const at = await folder.create('a');
    await open(at);
    const document = await open(await other.create('b'));
    await folder.change(at, { 'processes/front/theirs.scenario.json': json({ version: 1, name: 'Theirs' }) });
    for (const saveAs of [true, false]) {
      await expect(writeProjectKeeping(sources, at, document, { saveAs })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    }
    expect(await folder.bytes(at, 'processes/front/theirs.scenario.json')).toContain('Theirs');
  });
});
