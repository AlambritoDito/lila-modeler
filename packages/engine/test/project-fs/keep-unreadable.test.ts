/**
 * #1441: no save deletes or overwrites a scenario, run, catalog object or map that could not be read,
 * in a folder or a `.lila`, and it is still reported afterwards.
 */
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { asVersion3, decodeLilaArchive, encodeLila } from '../../src/project/index.js';
import type { MapDocument, ProjectDocument } from '../../src/project/index.js';
import { keptFromFolder, readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';
import { HOTEL_MAP } from '../project/fixtures/maps-hotel.js';

const BROKEN = '{ "version": 1, }';
const BROKEN_2 = '<<<<<<< HEAD';
const NOT_A_RUN = '{"id":"r1"}';
const AS_IS = 'as-is.scenario.json';
const ASIDE = 'as-is.unreadable.scenario.json';

let base: string;
let dir: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'lila-1441-'));
  dir = join(base, 'project');
  await mkdir(dir);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const document = (scenario = 'AS-IS'): ProjectDocument => ({
  version: 1,
  id: 'project-1',
  name: 'Order',
  model: { id: 'Process_1', name: 'model.bpmn', xml: '<definitions/>', revision: 1 },
  scenarios: { [AS_IS]: { version: 1, name: scenario } },
  scenarioRevisions: { [AS_IS]: 1 },
  runs: [],
});

/** Version 3 asked for by an empty catalog object list, as a first catalog object does. */
const upgraded = (from: ProjectDocument): ProjectDocument => asVersion3({ ...from, catalog: [{ type: 'role', id: 'role-1', name: 'Cook', revision: 1 }] });

const put = async (file: string, text: string): Promise<void> => {
  await mkdir(join(dir, file, '..'), { recursive: true });
  await writeFile(join(dir, file), text);
};

/** Every file of the project with its text. */
const files = async (): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[path.slice(dir.length + 1)] = await readFile(path, 'utf8');
  }
  return out;
};

const reported = async (): Promise<string[]> => (await readProjectFolder(dir)).problems.map((p) => p.file).sort();

/** A version 1 folder whose manifest is written and whose `extra` files do not read. */
async function broken(extra: Record<string, string>): Promise<ProjectDocument> {
  await writeProjectFolder(dir, { ...document(), scenarios: {}, scenarioRevisions: {} });
  for (const [file, text] of Object.entries(extra)) await put(file, text);
  return (await readProjectFolder(dir)).document;
}

describe('a folder', () => {
  it('keeps an unreadable scenario whose name the save takes, once, and reports it', async () => {
    await broken({ [AS_IS]: BROKEN });
    await writeProjectFolder(dir, document());
    await writeProjectFolder(dir, document('again'));
    const now = await files();
    expect(now[ASIDE]).toBe(BROKEN);
    expect(JSON.parse(now[AS_IS]!).name).toBe('again');
    expect(Object.keys(now).filter((name) => name.includes('unreadable'))).toEqual([ASIDE]);
    expect(await reported()).toEqual([ASIDE]);
  });

  it('also with overwrite, through a link to the folder, and takes the next free name', async () => {
    await broken({ [AS_IS]: BROKEN, [ASIDE]: BROKEN_2 });
    const link = join(base, 'link');
    await symlink(dir, link);
    await writeProjectFolder(link, document(), { overwrite: true });
    const now = await files();
    expect([now[ASIDE], now['as-is.unreadable-2.scenario.json']]).toEqual([BROKEN_2, BROKEN]);
  });

  it('keeps one copy of the same bytes over ten saves and a cut one, and marks a copy once', async () => {
    await broken({ [AS_IS]: BROKEN, [ASIDE]: BROKEN }); // what a cut save leaves
    for (let i = 0; i < 10; i++) {
      await put(AS_IS, BROKEN);
      const { document: read } = await readProjectFolder(dir);
      await writeProjectFolder(dir, { ...read, scenarios: document().scenarios }, { overwrite: true });
    }
    expect(Object.keys(await files()).filter((name) => name.includes('unreadable'))).toEqual([ASIDE]);
    await put(AS_IS, BROKEN_2);
    await writeProjectFolder(dir, document(), { overwrite: true });
    expect((await files())['as-is.unreadable-2.scenario.json']).toBe(BROKEN_2);
    // The upgrade keeps the older copies under their names.
    await put(AS_IS, BROKEN);
    await writeProjectFolder(dir, upgraded(document()), { overwrite: true });
    const kept = Object.keys(await files()).filter((name) => name.includes('unreadable'));
    expect(kept.map((name) => name.split('/').at(-1)).sort()).toEqual(['as-is.unreadable-2.scenario.json', ASIDE]);
  });

  it('leaves the files of a folder that is not a project alone on «Save as»', async () => {
    await put('tool.scenario.json', BROKEN);
    await put('runs/test.result.json', NOT_A_RUN);
    await writeProjectFolder(dir, upgraded(document()), { saveAs: true });
    const now = await files();
    expect([now['tool.scenario.json'], now['runs/test.result.json']]).toEqual([BROKEN, NOT_A_RUN]);
  });

  it.each(['night.scenario.json', 'runs'])('refuses an upgrade that would stop reporting a link (%s)', async (name) => {
    await broken({});
    await mkdir(join(base, 'elsewhere'));
    await symlink(join(base, 'elsewhere'), join(dir, name));
    const before = await files();
    await expect(writeProjectFolder(dir, upgraded(document()))).rejects.toMatchObject({ code: 'E-SYMLINK', message: expect.stringContaining(name) });
    expect(await files()).toEqual(before);
    expect(await reported()).toEqual([name]);
  });

  it('moves what does not read to the first process on the upgrade, and reports all of it', async () => {
    await broken({ [AS_IS]: BROKEN, 'old.scenario.json': BROKEN_2, 'runs/r1.result.json': NOT_A_RUN });
    const next = upgraded(document());
    await writeProjectFolder(dir, next);
    const slug = (await readProjectFolder(dir)).kept.slugs[0]!;
    const now = await files();
    expect(now[`processes/${slug}/${ASIDE}`]).toBe(BROKEN);
    expect(now[`processes/${slug}/old.scenario.json`]).toBe(BROKEN_2);
    expect(now[`processes/${slug}/runs/r1.result.json`]).toBe(NOT_A_RUN);
    expect(Object.keys(now).filter((name) => !name.includes('/'))).toEqual(['lila-project.json']);
    expect(await reported()).toEqual([`processes/${slug}/${ASIDE}`, `processes/${slug}/old.scenario.json`, `processes/${slug}/runs/r1.result.json`]);
  });

  it('keeps both when the names differ in letter case only', async () => {
    await broken({ 'As-Is.scenario.json': BROKEN });
    await writeProjectFolder(dir, upgraded(document()));
    const now = Object.values(await files());
    expect(now).toContain(BROKEN);
    expect((await reported()).length).toBe(1);
    expect((await reported())[0]).toMatch(/As-Is\.unreadable\.scenario\.json$/);
  });

  it('never leaves the bytes nowhere, and a failed or cut upgrade can be tried again', async () => {
    await broken({ [AS_IS]: BROKEN, 'old.scenario.json': BROKEN_2 });
    const next = upgraded(document());
    let calls = 0;
    const watched = async (from: string, to: string): Promise<void> => {
      const now = Object.values(await files());
      expect(now).toContain(BROKEN);
      expect(now).toContain(BROKEN_2);
      calls++;
      await rename(from, to);
    };
    await writeProjectFolder(dir, next, {}, { rename: watched });
    const done = await files();
    expect(calls).toBeGreaterThan(0);
    expect(Object.values(done)).toContain(BROKEN);
    expect(Object.values(done)).toContain(BROKEN_2);
    // What a cut save leaves: the new process files and copies, and the manifest still of version 1.
    dir = join(base, 'again');
    await mkdir(dir);
    await broken({ [AS_IS]: BROKEN, 'old.scenario.json': BROKEN_2 });
    for (const name of Object.keys(done).filter((file) => file.startsWith('processes/'))) await put(name, done[name]!);
    await writeProjectFolder(dir, next);
    expect(await files()).toEqual(done);
  });

  it('does the same in a process folder of a repository', async () => {
    await writeProjectFolder(dir, upgraded(document()));
    const slug = (await readProjectFolder(dir)).kept.slugs[0]!;
    await put(`processes/${slug}/${AS_IS}`, BROKEN);
    const { document: read } = await readProjectFolder(dir);
    await writeProjectFolder(dir, { ...read, scenarios: document('new').scenarios });
    expect((await files())[`processes/${slug}/${ASIDE}`]).toBe(BROKEN);
    expect(await reported()).toEqual([`processes/${slug}/${ASIDE}`]);
  });

  it('keeps them on an upgrade that carries what the folder keeps', async () => {
    await broken({ [AS_IS]: BROKEN });
    const { kept } = await readProjectFolder(dir);
    await writeProjectFolder(dir, upgraded(document()), { kept: keptFromFolder(dir, kept) });
    expect(Object.values(await files())).toContain(BROKEN);
    expect((await reported())[0]).toMatch(/processes\/.*\/as-is\.unreadable\.scenario\.json$/);
  });

  it('refuses a catalog object or a map over a file that does not read, naming it', async () => {
    await writeProjectFolder(dir, upgraded(document()));
    await put('catalog/role/role-2.json', BROKEN);
    await put('maps/m1.json', BROKEN);
    const { document: read } = await readProjectFolder(dir);
    const adopted = { ...read, catalog: [...read.catalog!, { type: 'role' as const, id: 'role-2', name: 'Waiter', revision: 1 }] };
    await expect(writeProjectFolder(dir, adopted)).rejects.toThrow(/catalog\/role\/role-2\.json/);
    await expect(writeProjectFolder(dir, adopted, { overwrite: true })).rejects.toThrow(/catalog\/role\/role-2\.json/);
    const mapped = { ...read, maps: [{ ...(JSON.parse(HOTEL_MAP) as MapDocument), id: 'm1' }] };
    await expect(writeProjectFolder(dir, mapped)).rejects.toThrow(/"maps\/m1\.json"/);
    expect([(await files())['catalog/role/role-2.json'], (await files())['maps/m1.json']]).toEqual([BROKEN, BROKEN]);
  });
});

describe('a .lila', () => {
  const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);
  /** A version 1 or repository archive whose `entry` does not read. */
  const archive = async (from: ProjectDocument, entry: string): Promise<ReturnType<typeof decodeLilaArchive>> => {
    const read = decodeLilaArchive(encodeLila(from));
    return decodeLilaArchive(encodeLila({ ...read.document, scenarios: {}, scenarioRevisions: {} }, { ...read.preserved, entries: { [entry]: new TextEncoder().encode(BROKEN) } }));
  };

  it('keeps an unreadable entry whose name the save takes, on every save, and on the upgrade', async () => {
    const { preserved } = await archive(document(), AS_IS);
    for (const [next, at] of [
      [document(), ''],
      [upgraded(document()), 'processes/'],
    ] as const) {
      const out = decodeLilaArchive(encodeLila(next, preserved));
      const [name] = Object.keys(out.preserved.entries);
      expect(name!.startsWith(at) && name!.endsWith(ASIDE)).toBe(true);
      expect(text(out.preserved.entries[name!])).toBe(BROKEN);
      expect(out.document.problems?.map((p) => p.file) ?? out.problems.map((p) => p.file)).toContain(name);
      const again = decodeLilaArchive(encodeLila(out.document, out.preserved));
      expect(Object.keys(again.preserved.entries)).toEqual([name]);
    }
  });

  it('keeps it in a process folder, and cuts a long name to what a folder holds', async () => {
    const long = `${'ñ'.repeat(96)}.scenario.json`;
    const from = upgraded({ ...document(), scenarios: { [long]: { version: 1, name: 'x' } }, scenarioRevisions: {} });
    const first = decodeLilaArchive(encodeLila(from));
    const entry = Object.keys(decodeLilaArchive(encodeLila(from)).document.scenarios)[0]!;
    const slug = first.preserved.slugs[0]!;
    const preserved = { ...first.preserved, entries: { [`processes/${slug}/${entry}`]: new TextEncoder().encode(BROKEN) } };
    const [name] = Object.keys(decodeLilaArchive(encodeLila(first.document, preserved)).preserved.entries);
    expect(name).toMatch(/^processes\/.*ñ\.unreadable\.scenario\.json$/);
    expect(new TextEncoder().encode(name!.split('/').at(-1)!).length).toBeLessThanOrEqual(205);
  });
});
