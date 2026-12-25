/**
 * One lock for every writer of a project folder (#1031), with real temporary folders: no file is
 * ever absent, a writer that lost its lock stops without undoing anything, and a folder left half
 * written says so when it is opened.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeLilaArchive } from '../../src/project/index.js';
import type { ProcessDocument, ProjectDocument } from '../../src/project/index.js';
import {
  diskState,
  keptFromFolder,
  preservedFromFolder,
  readProjectFolder,
  withLilaLock,
  writeLilaFile,
  writeProjectFolder,
  writeProjectFolderScenario,
  type WriteProjectFsImpl,
} from '../../src/project-fs/index.js';

/** Called before each file the engine looks at. */
let onStat: (path: string) => Promise<void> = async () => {};
/** Called before each file or folder the engine makes. */
let onMake: (path: string) => Promise<void> = async () => {};
/** Called before each file the engine reads. */
let onRead: (path: string) => Promise<void> = async () => {};
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const read = fs.readFile as (...args: unknown[]) => Promise<unknown>;
  const look = fs.stat as (...args: unknown[]) => Promise<unknown>;
  const hooked =
    (make: unknown) =>
    async (...args: unknown[]): Promise<unknown> => {
      await onMake(String(args[0]));
      return (make as (...all: unknown[]) => Promise<unknown>)(...args);
    };
  return {
    ...fs,
    mkdir: hooked(fs.mkdir),
    writeFile: hooked(fs.writeFile),
    readFile: async (...args: unknown[]) => { await onRead(String(args[0])); return read(...args); },
    stat: async (...args: unknown[]) => { await onStat(String(args[0])); return look(...args); },
  };
});

let base: string;
let dir: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'lila-1031-'));
  dir = await mkdtemp(join(base, 'project-'));
});
afterEach(async () => { onRead = onStat = onMake = async () => {}; await rm(base, { recursive: true, force: true }); });

const MANIFEST = 'lila-project.json';
const AS_IS = 'as-is.scenario.json';
const lockOf = (root: string): string => join(root, `${MANIFEST}.lock`);
const XML = (id: string): string => `<?xml version="1.0"?><definitions xmlns="http://example.org"><process id="${id}"/></definitions>`;

const v1 = (text: string): ProjectDocument => ({
  version: 1,
  id: 'project-1',
  name: text,
  model: { id: 'Process_1', name: 'model.bpmn', xml: XML(`P_${text}`), revision: 1 },
  scenarios: { [AS_IS]: { version: 1, name: text, model: 'model.bpmn' }, 'to-be.scenario.json': { version: 1, name: `${text} to be`, extends: AS_IS } },
  scenarioRevisions: { [AS_IS]: 1, 'to-be.scenario.json': 1 },
  runs: [],
});

const repository = (text: string): ProjectDocument => {
  const other: ProcessDocument = {
    slug: 'billing',
    name: 'Billing',
    model: { id: 'Process_2', name: 'model.bpmn', xml: XML(`B_${text}`), revision: 1 },
    scenarios: { [AS_IS]: { version: 1, name: `billing ${text}`, model: 'model.bpmn' } },
    scenarioRevisions: { [AS_IS]: 1 },
    runs: [],
  };
  return { ...v1(text), process: { slug: 'order', name: 'Order' }, processes: [other] };
};

async function files(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[relative(root, path)] = await readFile(path, 'utf8');
  }
  return out;
}

const leftovers = async (kind: string): Promise<string[]> => Object.keys(await files(dir)).filter((name) => name.includes(kind));

/** `rename` with something done around its `n`-th call (counted from 1). */
function around(n: number, what: { before?: () => Promise<void>; after?: () => Promise<void> }): WriteProjectFsImpl & { calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    rename: async (from, to) => {
      const mine = ++calls === n;
      if (mine) await what.before?.();
      await rename(from, to);
      if (mine) await what.after?.();
    },
  };
}

/** Another writer takes the lock over, as it does with one that looks like a crash's. */
const steal = async (): Promise<void> => writeFile(lockOf(dir), 'somebody else');

const CASES = [
  ['a version 1 project', v1('old'), v1('new')],
  ['a repository', repository('old'), repository('new')],
  ['a version 1 project that becomes a repository', v1('old'), repository('new')],
] as const;

describe.each(CASES)('%s', (_name, before, after) => {
  /** Saves `after` over `before` in a fresh folder, with `fsImpl`; returns what the save threw. */
  async function save(fsImpl: WriteProjectFsImpl): Promise<unknown> {
    await writeProjectFolder(dir, before);
    await readProjectFolder(dir);
    return writeProjectFolder(dir, after, {}, fsImpl).then(() => null, (error: unknown) => error);
  }

  it('has a manifest and every file it names at each step, and a crash there opens with a warning', async () => {
    const read = async (root: string): Promise<{ document: string; problems: string[] }> => {
      const { document, problems } = await readProjectFolder(root);
      return { document: JSON.stringify(document), problems: problems.map((p) => p.message) };
    };
    await writeProjectFolder(dir, before);
    const old = await files(dir);
    const start = (await read(dir)).document;
    const states: string[] = [];
    const step = async (): Promise<void> => {
      const state = join(base, `state-${states.length}`);
      await cp(dir, state, { recursive: true });
      states.push(state);
    };
    await writeProjectFolder(dir, after, {}, {
      rename: async (from, to) => {
        await step();
        await rename(from, to);
        await step();
      },
    });
    const done = await files(dir);
    expect(Object.keys(done).filter((name) => /\.(tmp-|prev-|lock)/.test(name))).toEqual([]);
    let mixed = 0;
    const last = (await read(dir)).document;
    for (const state of states) {
      const now = await files(state);
      const manifest = now[MANIFEST];
      expect([old[MANIFEST], done[MANIFEST]]).toContain(manifest);
      // Every file the manifest in place needs is there, with its old or its new content.
      for (const [name, content] of Object.entries(manifest === old[MANIFEST] ? old : done)) {
        expect([old[name], done[name]]).toContain(now[name]);
        expect(content).toBeDefined();
      }
      await rm(lockOf(state)); // the crash was a while ago
      const opened = await read(state);
      const cut = opened.problems.filter((message) => message.includes('cut short'));
      if (opened.document !== start && opened.document !== last) {
        mixed += 1;
        expect(cut).toHaveLength(1);
        expect(cut[0]).toMatch(/\.prev-\d+-/);
      }
    }
    // The move to a repository keeps the old files until its manifest is in place: never a mix.
    expect(mixed > 0).toBe(old['model.bpmn'] === undefined || done['model.bpmn'] !== undefined);
    expect((await read(dir)).problems).toEqual([]);
  });

  it('loses its lock before any rename: it stops there, undoes nothing and leaves no temporary file', async () => {
    const counter = around(0, {});
    expect(await save(counter)).toBeNull();
    const total = counter.calls();
    expect(total).toBeGreaterThan(3);
    for (let n = 1; n <= total; n++) {
      await rm(dir, { recursive: true });
      dir = await mkdtemp(join(base, 'project-'));
      const stolen = around(n, { after: steal });
      const error = await save(stolen);
      expect(error).toMatchObject({ code: 'E-GUARDADO-CORTADO' });
      expect(stolen.calls()).toBe(n);
      expect(await leftovers('.tmp-')).toEqual([]);
      expect(await readFile(lockOf(dir), 'utf8')).toBe('somebody else'); // not its own any more
      await rm(lockOf(dir));
      if ((await leftovers('.prev-')).length > 0) {
        expect((await readProjectFolder(dir)).problems.map((p) => p.message).join()).toContain('cut short');
      }
    }
  });

  it('suspended between the check and the rename while another writer saves: that save stays whole', async () => {
    const other = { ...after, name: 'the other writer' };
    for (const n of [1, 2, 3]) {
      await rm(dir, { recursive: true });
      dir = await mkdtemp(join(base, 'project-'));
      let theirs: Record<string, string> = {};
      const error = await save(around(n, {
        before: async () => {
          await unlink(lockOf(dir)); // taken as a crash's, long ago
          await writeProjectFolder(dir, other, { overwrite: true });
          theirs = Object.fromEntries(Object.entries(await files(dir)).filter(([name]) => !/\.(tmp-|prev-)/.test(name)));
        },
      }));
      expect(error).toMatchObject({ code: n === 1 ? 'E-ARCHIVO-OCUPADO' : 'E-GUARDADO-CORTADO' });
      expect(await files(dir)).toMatchObject(theirs);
      expect(await leftovers('.tmp-')).toEqual([]);
    }
  });
});

describe('a writer that lost its lock', () => {
  it('before replacing anything: nothing was saved, and no copy is left', async () => {
    await writeProjectFolder(dir, v1('old'));
    const old = await files(dir);
    // The hard link is made before the first rename: stolen there, the rename fails for want of its temporary file.
    const error = await writeProjectFolder(dir, v1('new'), {}, {
      rename: async () => {
        await steal();
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      },
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
    await rm(lockOf(dir));
    expect(await files(dir)).toEqual(old);
  });

  it('while it undoes a failed save: it stops undoing', async () => {
    await writeProjectFolder(dir, v1('old'));
    let calls = 0;
    const error = await writeProjectFolder(dir, v1('new'), {}, {
      rename: async (from, to) => {
        calls += 1;
        if (calls === 3) throw new Error('disk full');
        await rename(from, to);
        if (calls === 4) await steal(); // the first step of the rollback
      },
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'E-GUARDADO-CORTADO' });
    expect(calls).toBe(4);
    expect(await leftovers('.tmp-')).toEqual([]);
  });

  it('does not take the files it finds afterwards for its own: its next save is refused', async () => {
    await writeProjectFolder(dir, v1('old'));
    const total = 4;
    await expect(writeProjectFolder(dir, v1('new'), {}, around(total, { after: steal }))).rejects.toMatchObject({ code: 'E-GUARDADO-CORTADO' });
    await rm(lockOf(dir));
    await expect(writeProjectFolder(dir, v1('newer'))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
  });

  it.each([
    ['a version 1 project', (): Promise<void> => writeProjectFolder(dir, v1('new')), (): Promise<void> => writeProjectFolder(dir, v1('newer')), 'model.bpmn'],
    ['a .lila', (): Promise<void> => writeLilaFile(join(dir, 'p.lila'), v1('new')), (): Promise<void> => writeLilaFile(join(dir, 'p.lila'), v1('newer')), 'p.lila'],
  ])('loses it while it records what it wrote: the next save is refused: %s', async (_name, save, again, first) => {
    await save();
    // What the other writer leaves: the same project, saved by it (a .lila has to stay readable).
    const theirs = join(base, 'theirs');
    await writeLilaFile(theirs, v1('another writer'));
    let writing = false;
    let looks = 0;
    const unfinished = async (): Promise<boolean> => (await readdir(dir)).some((name) => name.includes('.tmp-') || name.includes('.prev-'));
    // Another writer replaces the file between the commit and the moment it is recorded: the commit
    // is over once the temporaries and copies it made (seen when the lock is read again) are gone.
    onRead = async (path) => {
      if (path.endsWith('.lock')) writing ||= await unfinished();
    };
    onStat = async (path) => {
      if (!writing || looks > 0 || path !== join(dir, first) || (await unfinished())) return;
      looks++;
      await cp(theirs, path);
      await writeFile(first === 'p.lila' ? `${path}.lock` : lockOf(dir), 'somebody else');
    };
    await again();
    expect(looks).toBe(1);
    onRead = onStat = async () => {};
    await rm(first === 'p.lila' ? join(dir, 'p.lila.lock') : lockOf(dir));
    await expect(again()).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
  });

  it('loses it while it records a run it wrote: the record of the folder does not vouch for it (#1401)', async () => {
    const run = { id: 'r1', scenarioName: AS_IS, inputs: {} } as unknown as ProjectDocument['runs'][number];
    const file = join(dir, 'runs', 'r1.result.json');
    // The commit is over once the run is there and no temporary file is left.
    onStat = async (path) => {
      if (path === file && !(await readdir(join(dir, 'runs'))).some((name) => name.includes('.tmp-'))) await writeFile(lockOf(dir), 'somebody else');
    };
    await writeProjectFolder(dir, { ...v1('new'), runs: [run] }, { saveAs: true });
    onStat = async () => {};
    expect(diskState(dir).find(([name]) => name.endsWith('r1.result.json'))).toEqual([`\0#${join('runs', 'r1.result.json')}`, -1, -1, false]);
  });

  it('because the folder was deleted: it says that, and not that another program took over', async () => {
    for (const [before, after] of [[v1('old'), v1('new')], [v1('old'), repository('new')]] as const) {
      for (let n = 1; n <= 2; n++) {
        dir = await mkdtemp(join(base, 'project-'));
        await writeProjectFolder(dir, before);
        const error = await writeProjectFolder(dir, after, {}, around(n, { after: () => rm(dir, { recursive: true }) })).catch((e: unknown) => e);
        expect(error).toMatchObject({ code: 'E-DESTINO-INVALIDO', message: expect.stringMatching(/se movió o se borró/) });
        expect((error as Error).message).not.toMatch(/Otro programa|prev-/);
      }
    }
  });

  it.each([
    ['before the first temporary file', v1('old'), v1('new'), /\.tmp-/],
    ['halfway through the temporary files', repository('old'), repository('new'), /billing.*\.tmp-/],
    ['while the process folders are made', v1('old'), repository('new'), /processes$/],
    ['while a new process folder is made', v1('old'), repository('new'), /billing$/],
  ])('the folder moved or deleted %s: it says that, and the old path stays gone', async (_when, before, after, at) => {
    for (const away of [(): Promise<void> => rm(dir, { recursive: true }), (): Promise<void> => rename(dir, `${dir}-moved`)]) {
      dir = await mkdtemp(join(base, 'project-'));
      await writeProjectFolder(dir, before);
      let taken = false;
      onMake = async (path) => {
        if (taken || !at.test(path)) return;
        taken = true;
        await away();
      };
      const error = await writeProjectFolder(dir, after).catch((e: unknown) => e);
      onMake = async () => {};
      expect(taken).toBe(true);
      expect(error).toMatchObject({ code: 'E-DESTINO-INVALIDO', message: expect.stringMatching(/se movió o se borró.*No se guardó nada/) });
      await expect(stat(dir)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('patch_scenario says the same in the language of the call', async () => {
    await writeProjectFolder(dir, v1('old'));
    const file = join(dir, AS_IS);
    const patched = writeProjectFolderScenario(file, { version: 1, name: 'patched', model: 'model.bpmn' }, 'en', around(1, { after: () => rm(dir, { recursive: true }) }));
    await expect(patched).rejects.toThrow(/was moved or deleted while this write was running/);
  });

  it('a file or a folder inside it that goes missing is not the project folder gone', async () => {
    await writeProjectFolder(dir, repository('old'));
    onMake = async (path) => {
      if (path.includes('.tmp-') && path.includes('billing')) await rm(join(dir, 'processes', 'billing'), { recursive: true, force: true });
    };
    await expect(writeProjectFolder(dir, repository('new'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not replace a .lila either', async () => {
    const file = join(base, 'project.lila');
    await writeLilaFile(file, v1('old'));
    const old = await readFile(file);
    await expect(
      writeLilaFile(file, v1('new'), { beforeWrite: async () => writeFile(`${file}.lock`, 'somebody else') }),
    ).rejects.toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
    expect((await readFile(file)).equals(old)).toBe(true);
    expect((await readdir(base)).filter((name) => name.includes('.tmp-'))).toEqual([]);
  });
});

describe('a version 1 folder that was being made a repository', () => {
  /** Converts, and loses the lock after the `n`-th rename; `true` if the manifest was still the old one. */
  async function cut(n: number): Promise<boolean> {
    dir = await mkdtemp(join(base, 'project-'));
    await writeProjectFolder(dir, v1('old'));
    const manifest = await readFile(join(dir, MANIFEST), 'utf8');
    await expect(writeProjectFolder(dir, repository('new'), {}, around(n, { after: steal }))).rejects.toMatchObject({ code: 'E-GUARDADO-CORTADO' });
    await rm(lockOf(dir));
    return (await readFile(join(dir, MANIFEST), 'utf8')) === manifest;
  }

  it('cut before the manifest, it converts again over what the cut save left', async () => {
    let cuts = 0;
    for (let n = 1; await cut(n); n++, cuts++) {
      await writeProjectFolder(dir, repository('new'));
      const { document, problems } = await readProjectFolder(dir);
      expect(problems).toEqual([]);
      expect(document.processes).toHaveLength(1);
      expect(await leftovers('.tmp-')).toEqual([]);
    }
    expect(cuts).toBeGreaterThan(3);
  });

  it.each([
    ['other content', 'processes/order/model.bpmn'],
    ['a file the save does not write', 'processes/billing/mine.scenario.json'],
  ])('a process folder with %s is still refused, and not touched', async (_name, file) => {
    await cut(4);
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), 'somebody else\'s');
    const before = await files(dir);
    await expect(writeProjectFolder(dir, repository('new'))).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
    expect(await files(dir)).toEqual(before);
  });
});

describe('a process folder of a repository opened alone', () => {
  const alone = (): string => join(dir, 'processes', 'order');

  it('waits for a save of the repository, wherever it had got to, and returns that save', async () => {
    let steps = 0;
    for (let n = 1; ; n++) {
      dir = await mkdtemp(join(base, 'project-'));
      await writeProjectFolder(dir, repository('old'));
      let resume!: () => void;
      const goOn = new Promise<void>((resolve) => (resume = resolve));
      let save!: Promise<unknown>;
      const stopped = await new Promise<boolean>((resolve) => {
        save = writeProjectFolder(dir, repository('new'), {}, around(n, { before: async () => { resolve(true); await goOn; } })).then(() => resolve(false));
      });
      if (!stopped) break;
      steps = n;
      const opened = readProjectFolder(alone());
      const first = await Promise.race([opened.then(() => 'opened'), new Promise((resolve) => { setTimeout(resolve, 120, 'waiting'); })]);
      resume();
      await save;
      expect(first, `step ${n}`).toBe('waiting');
      const { document, problems } = await opened;
      expect([document.model.xml, document.scenarios[AS_IS], problems], `step ${n}`).toEqual([XML('P_new'), v1('new').scenarios[AS_IS], []]);
    }
    expect(steps).toBeGreaterThan(3);
  }, 20_000);

  it('reads again when a save of the repository ran whole meanwhile', async () => {
    await writeProjectFolder(dir, repository('old'));
    let saves = 0;
    onRead = async (path) => {
      if (saves > 0 || !path.endsWith(AS_IS)) return;
      saves++;
      await writeProjectFolder(dir, repository('new'));
    };
    const { document } = await readProjectFolder(alone());
    expect([document.model.xml, document.scenarios[AS_IS]]).toEqual([XML('P_new'), v1('new').scenarios[AS_IS]]);
    expect(saves).toBe(1);
  });

  it('reports a save of the repository that was cut short', async () => {
    await writeProjectFolder(dir, repository('old'));
    await expect(writeProjectFolder(dir, repository('new'), {}, around(1, { after: steal }))).rejects.toMatchObject({ code: 'E-GUARDADO-CORTADO' });
    await rm(lockOf(dir));
    const { problems } = await readProjectFolder(alone());
    expect(problems.map((p) => p.message)).toEqual([expect.stringMatching(/cut short.*processes\/order\/model\.bpmn\.prev-/)]);
  });
});

describe('the lock of a folder', () => {
  it('is held from the checks to the end, with or without a manifest, and by a process folder of a repository', async () => {
    const seen = async (target: string, root: string, document: ProjectDocument, options = {}): Promise<boolean[]> => {
      const locked: boolean[] = [];
      await writeProjectFolder(target, document, options, {
        rename: async (from, to) => {
          locked.push(await stat(lockOf(root)).then(() => true, () => false));
          await rename(from, to);
        },
      });
      return locked;
    };
    await writeFile(join(dir, 'model.bpmn'), XML('loose')); // no manifest yet
    expect(await seen(dir, dir, v1('first'))).toEqual([true, true, true, true]);
    expect(new Set(await seen(dir, dir, repository('two')))).toEqual(new Set([true]));
    expect(await seen(join(dir, 'processes', 'billing'), dir, v1('three'), { diagramOnly: true })).toEqual([true]);
    expect(await leftovers('.lock')).toEqual([]);
  });

  it('two saves at once take turns; the second is refused if the first changed what it had read', async () => {
    await writeProjectFolder(dir, v1('old'));
    const results = await Promise.allSettled([writeProjectFolder(dir, v1('one')), writeProjectFolder(dir, v1('two'))]);
    const { document, problems } = await readProjectFolder(dir);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
    expect([v1('one'), v1('two')]).toContainEqual(document); // never a mix
  });

  it('a crash a few seconds ago: opening waits until its lock counts as old, then reports it', async () => {
    await writeProjectFolder(dir, v1('old'));
    await writeFile(join(dir, `model.bpmn.prev-1-${crypto.randomUUID()}`), 'before');
    await writeFile(lockOf(dir), 'crashed');
    const recent = new Date(Date.now() - 9_500);
    await utimes(lockOf(dir), recent, recent);
    const { problems } = await readProjectFolder(dir);
    expect(Date.now() - recent.getTime()).toBeGreaterThan(10_000);
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining('cut short')]);
  });

  it.each(CASES)('opening while another writer saves returns that save, wherever it had got to: %s', async (_name, before, after) => {
    let steps = 0;
    for (let n = 1; ; n++) {
      dir = await mkdtemp(join(base, 'project-'));
      await writeProjectFolder(dir, before);
      let resume!: () => void;
      const goOn = new Promise<void>((resolve) => (resume = resolve));
      let save!: Promise<unknown>;
      const stopped = await new Promise<boolean>((resolve) => {
        save = writeProjectFolder(dir, after, {}, around(n, { before: async () => { resolve(true); await goOn; } })).then(() => resolve(false));
      });
      if (!stopped) break;
      steps = n;
      const opened = readProjectFolder(dir);
      const first = await Promise.race([opened.then(() => 'opened'), new Promise((resolve) => { setTimeout(resolve, 120, 'waiting'); })]);
      resume();
      await save;
      expect(first, `step ${n}`).toBe('waiting');
      expect(await opened, `step ${n}`).toMatchObject({ document: after, problems: [] });
    }
    expect(steps).toBeGreaterThan(3);
  });

  it.each(CASES)('a save that runs whole while the folder is read: it is read again: %s', async (_name, before, after) => {
    await writeProjectFolder(dir, before);
    let saves = 0;
    onRead = async (path) => {
      if (saves > 0 || !path.endsWith(AS_IS)) return; // the model has been read by now, the scenarios not yet
      saves++;
      await writeProjectFolder(dir, after);
    };
    expect(await readProjectFolder(dir)).toMatchObject({ document: after, problems: [] });
    expect(saves).toBe(1);
  });

  it('a save that outlasts the wait: the folder opens and says so', async () => {
    await writeProjectFolder(dir, v1('old'));
    const ahead = new Date(Date.now() + 60_000); // touched all the time, as a writer at work does
    await writeFile(lockOf(dir), 'at work');
    await utimes(lockOf(dir), ahead, ahead);
    const { document, problems } = await readProjectFolder(dir);
    expect(document).toEqual(v1('old'));
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining('still saving')]);
  }, 20_000);

  it('left by a crash it is taken over; one touched a moment ago is waited for', async () => {
    await writeProjectFolder(dir, v1('old'));
    await writeFile(lockOf(dir), 'crashed');
    const old = new Date(Date.now() - 60_000);
    await utimes(lockOf(dir), old, old);
    await writeProjectFolder(dir, v1('new'));
    const before = await files(dir);
    await withLilaLock(join(dir, MANIFEST), async () => {
      await expect(writeProjectFolder(dir, v1('newer'))).rejects.toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
    });
    expect(await files(dir)).toEqual(before);
  });

  it('left by a crash, taken over by several writers at once: none of them loses it', async () => {
    const file = join(dir, MANIFEST);
    for (let round = 0; round < 150; round++) {
      await writeFile(lockOf(dir), `crashed ${round}`);
      await utimes(lockOf(dir), new Date(0), new Date(0));
      let inside = 0;
      await Promise.all(
        Array.from({ length: 4 }, () =>
          withLilaLock(file, async (held) => {
            inside++;
            for (let i = 0; i < 3; i++) {
              expect([inside, await held()], `round ${round}`).toEqual([1, true]);
              await new Promise((resolve) => setImmediate(resolve));
            }
            inside--;
          }),
        ),
      );
    }
    expect(await readdir(dir)).toEqual([]);
  }, 30_000);

  it('is taken over even if a crash also left the claim on it', async () => {
    await writeFile(lockOf(dir), 'crashed');
    const claim = `${lockOf(dir)}.stale-${createHash('sha1').update('crashed').digest('hex').slice(0, 16)}-0`;
    await writeFile(claim, '');
    for (const path of [lockOf(dir), claim]) await utimes(path, new Date(0), new Date(0));
    await withLilaLock(join(dir, MANIFEST), async (held) => expect(await held()).toBe(true));
    expect(await readdir(dir)).toEqual([]);
  });

  it('is neither reported nor copied into an archive, nor what a writer leaves behind', async () => {
    await writeProjectFolder(dir, repository('old'));
    const uuid = crypto.randomUUID();
    for (const name of [`${MANIFEST}.lock`, `${MANIFEST}.lock.stale-${uuid}`, `model.bpmn.tmp-1-${uuid}`]) await writeFile(join(dir, name), 'x');
    await utimes(lockOf(dir), new Date(0), new Date(0)); // a crash's
    const { document, problems, kept } = await readProjectFolder(dir);
    expect([problems, kept.entries]).toEqual([[], []]);
    const file = join(base, 'copy.lila');
    await writeLilaFile(file, document, { preserved: await preservedFromFolder(dir, kept, document) });
    expect(decodeLilaArchive(await readFile(file)).preserved.entries).toEqual({});
    const copy = await mkdtemp(join(base, 'copy-'));
    await writeProjectFolder(copy, document, { saveAs: true, kept: keptFromFolder(dir, kept) });
    expect((await readdir(copy)).filter((name) => /lock|tmp/.test(name))).toEqual([]);
  });
});

it('writes the same bytes on a disk without hard links, and never half a copy', async () => {
  const noLinks = async (): Promise<void> => { throw Object.assign(new Error('not supported'), { code: 'ENOTSUP' }); };
  await writeProjectFolder(dir, v1('old'));
  await writeProjectFolder(dir, v1('new'), {}, { link: noLinks });
  const linked = await mkdtemp(join(base, 'linked-'));
  await writeProjectFolder(linked, v1('new'));
  expect(await files(dir)).toEqual(await files(linked));
});

it('leaves alone the temporary file of another program', async () => {
  await writeProjectFolder(dir, v1('old'));
  await writeFile(join(dir, 'model.bpmn.tmp-agent'), 'being written');
  await writeProjectFolder(dir, v1('new'));
  expect(await readFile(join(dir, 'model.bpmn.tmp-agent'), 'utf8')).toBe('being written');
});
