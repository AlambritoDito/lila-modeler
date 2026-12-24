/**
 * #997: `patch_scenario` without `project` on a scenario of a project folder raises, in
 * `lila-project.json`, its revision and that of the scenarios that extend it.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { decodeLila, isCurrentRun, processesOf, type ProjectDocument } from '../../engine/src/project/index.js';
import { raiseRevisions, writeProjectFolderScenario } from '../../engine/src/project-fs/folder-scenario.js';
import { readProjectFolder, writeProjectFolder } from '../../engine/src/project-fs/index.js';
import { createServer } from '../src/server.js';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be-3-cajeros.scenario.json';
const SLOWER = [{ op: 'replace', path: '/resources/cocinero/capacity', value: 9 }];

let dir: string;
let client: Client;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lila-997-'));
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1' });
  await createServer().connect(b);
  await client.connect(a);
});

afterEach(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function patch(args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = (await client.callTool({ name: 'patch_scenario', arguments: { patch: SLOWER, ...args } })) as {
    isError?: boolean;
    content: { text: string }[];
  };
  return { isError: result.isError === true, text: result.content[0]!.text };
}

/** A run of `scenario` as the project stores one, on the revisions of `document`. */
const run = (scenarioName: string, document: { model: { revision: number; xml: string }; scenarioRevisions: Readonly<Record<string, number>> }) => ({
  id: `run-${scenarioName}`,
  scenarioName,
  result: {} as never,
  inputs: {
    modelRevision: document.model.revision,
    scenarioRevision: document.scenarioRevisions[scenarioName] ?? 0,
    xml: document.model.xml,
    scenario: {},
  },
});

/** The example as a version 1 folder with a child of the AS-IS, an unrelated scenario and runs. */
async function folder(): Promise<void> {
  const base = decodeLila(readFileSync(EXAMPLE));
  const scenarios = {
    ...base.scenarios,
    'child.scenario.json': { version: 1, extends: AS_IS, name: 'child' },
    'other.scenario.json': { ...base.scenarios[AS_IS], name: 'other' },
  };
  const scenarioRevisions = { ...base.scenarioRevisions, 'child.scenario.json': 1, 'other.scenario.json': 1 };
  const document: ProjectDocument = { ...base, scenarios, scenarioRevisions, runs: [] };
  await writeProjectFolder(dir, { ...document, runs: [AS_IS, TO_BE, 'child.scenario.json', 'other.scenario.json'].map((n) => run(n, document)) });
}

/** Which runs are current, by scenario. */
async function currency(): Promise<Record<string, boolean>> {
  const { document } = await readProjectFolder(dir);
  return Object.fromEntries(
    processesOf(document).flatMap((p) => p.runs.map((r) => [`${p.slug}/${r.scenarioName}`, isCurrentRun(r, p.model.revision, p.scenarioRevisions)])),
  );
}

/** Every file of the folder with its bytes. */
const snapshot = (): Record<string, string> =>
  Object.fromEntries(
    (readdirSync(dir, { recursive: true }) as string[]).sort().flatMap((name) => {
      try {
        return [[name, readFileSync(join(dir, name), 'utf8')]];
      } catch {
        return [];
      }
    }),
  );

const changed = (before: Record<string, string>): string[] => {
  const after = snapshot();
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => before[n] !== after[n]).sort();
};

describe('patch_scenario on a file of a project folder (#997)', () => {
  test('in place: the scenario and its descendants go up; only the scenario and the manifest change', async () => {
    await folder();
    const before = snapshot();
    expect((await patch({ scenario: join(dir, AS_IS) })).isError).toBe(false);
    expect(changed(before)).toEqual([AS_IS, 'lila-project.json']);
    expect(Object.values(await currency())).toEqual(expect.arrayContaining([false]));
    expect(Object.entries(await currency()).filter(([, current]) => current).map(([name]) => name)).toEqual([expect.stringContaining('other.scenario.json')]);
  });

  test('saveTo: the new file and whoever already extended that name go up; its parent does not', async () => {
    await folder();
    writeFileSync(join(dir, 'waiting.scenario.json'), JSON.stringify({ version: 1, extends: 'late.scenario.json' }));
    const before = JSON.parse(readFileSync(join(dir, 'lila-project.json'), 'utf8')).scenarioRevisions as Record<string, number>;
    expect((await patch({ scenario: join(dir, AS_IS), saveTo: join(dir, 'late.scenario.json') })).isError).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'lila-project.json'), 'utf8')).scenarioRevisions).toEqual({
      ...before,
      'late.scenario.json': 1,
      'waiting.scenario.json': 1,
    });
  });

  test('a repository: the revisions of the process go up, across processes too', async () => {
    const base = decodeLila(readFileSync(EXAMPLE));
    const scenarios = { [AS_IS]: base.scenarios[AS_IS]! };
    const borrowed = { [AS_IS]: { version: 1, extends: `../one/${AS_IS}`, name: 'borrowed' } };
    const process = (slug: string, own: typeof scenarios) => {
      const p = { slug, name: slug, model: base.model, scenarios: own, scenarioRevisions: { [AS_IS]: 1 }, runs: [] };
      return { ...p, runs: [run(AS_IS, p)] };
    };
    const processes = [process('one', scenarios), process('two', borrowed as never)];
    await writeProjectFolder(dir, { ...base, ...processes[0]!, version: 1, id: base.id, name: 'Repo', process: { slug: 'one', name: 'one' }, processes: processes.slice(1) } as ProjectDocument);
    const file = join(dir, 'processes/one', AS_IS);
    expect(existsSync(file)).toBe(true);
    const before = snapshot();
    expect((await patch({ scenario: file })).isError).toBe(false);
    expect(changed(before)).toEqual(['lila-project.json', `processes/one/${AS_IS}`]);
    expect(await currency()).toEqual({ [`one/${AS_IS}`]: false, [`two/${AS_IS}`]: false });
  });

  test('dry run and a patch that changes nothing raise nothing', async () => {
    await folder();
    const before = snapshot();
    expect((await patch({ scenario: join(dir, AS_IS), dryRun: true })).isError).toBe(false);
    expect((await patch({ scenario: join(dir, AS_IS), patch: [{ op: 'test', path: '/version', value: 1 }] })).isError).toBe(false);
    expect(changed(before)).toEqual([]);
  });

  test.each([
    ['not JSON', '{'],
    ['no id', '{"version":1}'],
    ['a newer version', '{"version":9,"id":"a","name":"b","model":{}}'],
  ])('a manifest with %s refuses, in English or Spanish, and nothing changes', async (_name, manifest) => {
    await folder();
    writeFileSync(join(dir, 'lila-project.json'), manifest);
    const before = snapshot();
    for (const [locale, words] of [['en', 'cannot be read'], ['es', 'no se puede leer']] as const) {
      const result = await patch({ scenario: join(dir, AS_IS), locale });
      expect(result.isError).toBe(true);
      expect(result.text).toContain(words);
    }
    expect((await patch({ scenario: join(dir, AS_IS), saveTo: join(dir, 'new.scenario.json') })).isError).toBe(true);
    expect(changed(before)).toEqual([]);
  });

  test('a write that fails leaves both files as they were', async () => {
    await folder();
    mkdirSync(join(dir, 'blocked.scenario.json'));
    const before = snapshot();
    expect((await patch({ scenario: join(dir, AS_IS), saveTo: join(dir, 'blocked.scenario.json') })).isError).toBe(true);
    expect(changed(before)).toEqual([]);
  });

  test('outside a project folder the file is written alone, as before', async () => {
    copyFileSync(join(dirname(EXAMPLE), 'pedido/as-is.scenario.json'), join(dir, AS_IS));
    copyFileSync(join(dirname(EXAMPLE), 'pedido/model.bpmn'), join(dir, 'model.bpmn'));
    const result = await patch({ scenario: join(dir, AS_IS) });
    expect(result.isError).toBe(false);
    expect(readdirSync(dir).sort()).toEqual([AS_IS, 'model.bpmn']);
  });
});

/** A `rename` that stops after its first call until `release`, and says when it got there. */
function gate(): { reached: Promise<void>; release: () => void; hold: () => Promise<void>; rename: (a: string, b: string) => Promise<void> } {
  let release!: () => void;
  let paused!: () => void;
  const open = new Promise<void>((r) => (release = r));
  const reached = new Promise<void>((r) => (paused = r));
  let calls = 0;
  return {
    reached,
    release,
    /** Stops here until `release`. */
    hold: async () => {
      paused();
      await open;
    },
    rename: async (a, b) => {
      await rename(a, b);
      if (++calls === 1) {
        paused();
        await open;
      }
    },
  };
}

const manifestOf = (): { scenarioRevisions: Record<string, number> } => JSON.parse(readFileSync(join(dir, 'lila-project.json'), 'utf8'));

describe('patch_scenario with another writer in the folder (#997)', () => {
  test('stopped in the middle of its commit, the manifest is there and a second patch waits for it', async () => {
    await folder();
    const g = gate();
    const scenario = JSON.parse(readFileSync(join(dir, AS_IS), 'utf8')) as unknown;
    const first = writeProjectFolderScenario(join(dir, AS_IS), scenario, 'en', { rename: g.rename });
    await g.reached;
    expect(manifestOf().scenarioRevisions[AS_IS]).toBe(2);
    let answered = false;
    const second = patch({ scenario: join(dir, AS_IS) }).then((r) => ((answered = true), r));
    await new Promise((r) => setTimeout(r, 200));
    expect(answered).toBe(false);
    g.release();
    await first;
    expect((await second).isError).toBe(false);
    expect(manifestOf().scenarioRevisions[AS_IS]).toBe(3);
    expect(readdirSync(dir).filter((n) => /\.(lock|prev-|tmp-)/.test(n))).toEqual([]);
  });

  test('two concurrent patches both count', async () => {
    await folder();
    const results = await Promise.all([patch({ scenario: join(dir, AS_IS) }), patch({ scenario: join(dir, 'other.scenario.json') })]);
    expect(results.map((r) => r.isError)).toEqual([false, false]);
    expect(manifestOf().scenarioRevisions).toMatchObject({ [AS_IS]: 2, 'other.scenario.json': 2, 'child.scenario.json': 2 });
  });

  test('the app saves first: the manifest is never absent, the patch waits and both changes are kept (#1031)', async () => {
    await folder();
    const { document } = await readProjectFolder(dir);
    const g = gate();
    const save = writeProjectFolder(dir, { ...document, name: 'renamed' }, {}, { rename: g.rename });
    await g.reached;
    expect(existsSync(join(dir, 'lila-project.json'))).toBe(true);
    let answered = false;
    const second = patch({ scenario: join(dir, AS_IS) }).then((r) => ((answered = true), r));
    await new Promise((r) => setTimeout(r, 200));
    expect(answered).toBe(false);
    g.release();
    await save;
    expect((await second).isError).toBe(false);
    expect(manifestOf()).toMatchObject({ name: 'renamed', scenarioRevisions: { [AS_IS]: 2 } });
  });

  test('the patch goes first: the app save waits, then is refused and the revision stays (#1031)', async () => {
    await folder();
    const { document } = await readProjectFolder(dir);
    const g = gate();
    const scenario = { ...(JSON.parse(readFileSync(join(dir, AS_IS), 'utf8')) as object), description: 'patched' };
    const first = writeProjectFolderScenario(join(dir, AS_IS), scenario, 'en', { rename: g.rename });
    await g.reached;
    let refused: unknown;
    const save = writeProjectFolder(dir, { ...document, name: 'renamed' }).catch((error: unknown) => (refused = error));
    await new Promise((r) => setTimeout(r, 200));
    expect(refused).toBeUndefined();
    g.release();
    await first;
    await save;
    expect(refused).toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(manifestOf().scenarioRevisions[AS_IS]).toBe(2);
  });

  test.each([
    ['the same scenario', AS_IS, undefined],
    ['the parent its result is worked out from', TO_BE, undefined],
    ['the new file', AS_IS, 'late.scenario.json'],
  ])('the app saves %s while the patch waits: the patch is refused and the change of the app stays (#1031)', async (_name, scenario, saveTo) => {
    await folder();
    const { document } = await readProjectFolder(dir);
    const edited = saveTo ?? AS_IS;
    const g = gate();
    const next = { ...document, scenarios: { ...document.scenarios, [edited]: { ...document.scenarios[AS_IS], description: 'from the app' } } };
    // Held before its first file: the patch reads what the app is about to replace.
    const save = writeProjectFolder(dir, next, {}, { rename: async (a, b) => { await g.hold(); await rename(a, b); } });
    await g.reached;
    const second = patch({ scenario: join(dir, scenario), ...(saveTo === undefined ? {} : { saveTo: join(dir, saveTo) }) });
    await new Promise((r) => setTimeout(r, 200));
    g.release();
    await save;
    const result = await second;
    expect([result.isError, result.text.includes('changed on disk')]).toEqual([true, true]);
    expect(JSON.parse(readFileSync(join(dir, edited), 'utf8'))).toMatchObject({ description: 'from the app' });
  });

  test('a version 1 folder without a manifest: the patch takes the same lock as the app (#1031)', async () => {
    copyFileSync(join(dirname(EXAMPLE), 'pedido/as-is.scenario.json'), join(dir, AS_IS));
    copyFileSync(join(dirname(EXAMPLE), 'pedido/model.bpmn'), join(dir, 'model.bpmn'));
    writeFileSync(join(dir, 'lila-project.json.lock'), 'the app');
    let answered = false;
    const waiting = patch({ scenario: join(dir, AS_IS) }).then((r) => ((answered = true), r));
    await new Promise((r) => setTimeout(r, 200));
    expect(answered).toBe(false);
    rmSync(join(dir, 'lila-project.json.lock'));
    expect((await waiting).isError).toBe(false);
    expect(readdirSync(dir).sort()).toEqual([AS_IS, 'model.bpmn']);
  });

  test('only a temporary copy of the manifest is left: the message says to delete it, not to rename it (#1031)', async () => {
    await folder();
    const manifest = join(dir, 'lila-project.json');
    renameSync(manifest, `${manifest}.tmp-1-abc`);
    for (const [locale, words] of [['en', 'delete the "lila-project.json.tmp-*"'], ['es', 'borra los restos "lila-project.json.tmp-*"']] as const) {
      const refused = await patch({ scenario: join(dir, AS_IS), locale });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain(words);
      expect(refused.text).not.toContain('.prev-');
    }
  });

  test('left by a crash: a manifest only as .prev-* says what to do; an old lock does not block', async () => {
    await folder();
    const manifest = join(dir, 'lila-project.json');
    writeFileSync(`${manifest}.lock`, 'gone');
    utimesSync(`${manifest}.lock`, new Date(0), new Date(0));
    renameSync(manifest, `${manifest}.prev-abc`);
    const refused = await patch({ scenario: join(dir, AS_IS) });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('rename the newest "lila-project.json.prev-*"');
    renameSync(`${manifest}.prev-abc`, manifest);
    writeFileSync(`${manifest}.lock`, 'gone');
    utimesSync(`${manifest}.lock`, new Date(0), new Date(0));
    expect((await patch({ scenario: join(dir, AS_IS) })).isError).toBe(false);
    expect(manifestOf().scenarioRevisions[AS_IS]).toBe(2);
  });

  test('a rename that fails in the middle puts both files back', async () => {
    await folder();
    const before = snapshot();
    let calls = 0;
    const failing = async (a: string, b: string): Promise<void> => {
      if (++calls === 2) throw new Error('disk full');
      await rename(a, b);
    };
    await expect(writeProjectFolderScenario(join(dir, AS_IS), { version: 1 }, 'en', { rename: failing })).rejects.toThrow('disk full');
    expect(changed(before)).toEqual([]);
  });
});

describe('a parent that raises nothing is said (#997)', () => {
  test.each([
    ['en', 'No revision was raised'],
    ['es', 'No se subió ninguna revisión'],
  ])('in a subfolder or outside the project, in %s', async (locale, words) => {
    await folder();
    const base = readFileSync(join(dir, AS_IS), 'utf8').replace('model.bpmn', '../model.bpmn');
    mkdirSync(join(dir, 'shared'));
    writeFileSync(join(dir, 'shared', AS_IS), base);
    const inside = await patch({ scenario: join(dir, 'shared', AS_IS), locale });
    expect([inside.isError, inside.text.includes(words)]).toEqual([false, true]);

    // Outside: the project is a folder below the parent's.
    const project = join(dir, 'shared', 'project');
    mkdirSync(project);
    writeFileSync(join(project, 'lila-project.json'), '{}');
    writeFileSync(join(project, 'child.scenario.json'), JSON.stringify({ version: 1, extends: `../${AS_IS}` }));
    rmSync(join(dir, 'lila-project.json'));
    const outside = await patch({ scenario: join(dir, 'shared', AS_IS), patch: [{ op: 'replace', path: '/resources/cocinero/capacity', value: 8 }], locale });
    expect([outside.isError, outside.text.includes(words)]).toEqual([false, true]);
  });
});

test('10,000 scenarios going up copy the revisions of their folder once (#997)', () => {
  let copies = 0;
  const names = Array.from({ length: 10_000 }, (_, i) => `s${i}.scenario.json`);
  const holder = {
    scenarioRevisions: new Proxy(Object.fromEntries(names.map((n) => [n, 1])), {
      ownKeys: (target) => (copies++, Reflect.ownKeys(target)),
    }) as Record<string, number>,
  };
  const paths = names.map((n) => `/p/${n}`);
  const raised = raiseRevisions([{ folder: '/p', holder }], Object.fromEntries(paths.map((p) => [p, 2])), new Map(), new Map(paths.map((p) => [p, {}])));
  expect(raised).toBe(true);
  expect(copies).toBe(1);
  expect(Object.values(holder.scenarioRevisions).every((v) => v === 2)).toBe(true);
});

test('#1441: saveTo does not replace a file that cannot be read', async () => {
  await folder();
  for (const [name, text] of [
    ['mine.scenario.json', '{ "version": 1, }'],
    ['list.scenario.json', '[]'],
    ['loose.json', '<<<<<<< HEAD'],
  ] as const) {
    writeFileSync(join(dir, name), text);
    for (const dryRun of [true, false]) {
      const answer = await patch({ scenario: join(dir, AS_IS), saveTo: join(dir, name), dryRun });
      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('could not be read');
    }
    expect(readFileSync(join(dir, name), 'utf8')).toBe(text);
  }
});
