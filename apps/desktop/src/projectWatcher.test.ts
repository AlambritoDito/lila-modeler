import { EventEmitter } from 'node:events';
import { mkdirSync, watch as realWatch, writeFileSync } from 'node:fs';
import type { watch as fsWatch } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readdir, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeLila, withCatalog } from '@lila-modeler/engine/project';
import type { ProjectDocument } from '@lila-modeler/engine/project';
import { isOwnSnapshot, readLilaFile, readProjectFolder, rememberSnapshot, writeLilaFile, writeProjectFolder } from '@lila-modeler/engine/project-fs';
import { qualityHotel } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { RELOAD_DEBOUNCE_MS, relevantProjectFile, watchProject } from './projectWatcher.js';

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';

function documento(name = 'pedido'): ProjectDocument {
  return {
    version: 1,
    id: 'p1',
    name,
    model: { id: 'Process_1', name: 'model.bpmn', xml: XML, revision: 1 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS' } },
    scenarioRevisions: {},
    runs: [],
  };
}

/**
 * `fs.watch` replaced by an emitter the test fires by hand: what is under test is the debounce and
 * the filter, with fake timers, not the operating system's notifications (one real-watch test
 * below covers that the wiring works). The disk is real (`mkdtemp`), so the own-write check is the
 * engine's `isOwnSnapshot` against files this process did or did not write.
 */
function fakeWatch(): { watch: typeof fsWatch; fire: (filename: string) => void; calls: unknown[][]; closed: () => boolean } {
  let listener: ((event: string, filename: string | null) => void) | null = null;
  let closed = false;
  const calls: unknown[][] = [];
  const watch = ((dir: string, options: unknown, cb: (event: string, filename: string | null) => void) => {
    calls.push([dir, options]);
    listener = cb;
    const watcher = Object.assign(new EventEmitter(), { close: () => { closed = true; } });
    return watcher;
  }) as unknown as typeof fsWatch;
  return { watch, fire: (filename) => listener?.('rename', filename), calls, closed: () => closed };
}

/**
 * Own-write checks started and finished. `isOwnSnapshot` does a real `stat` in libuv's thread pool,
 * which a loaded CI can delay past any fixed number of event-loop turns (QA round 2 of #551): the
 * tests wait for the checks themselves instead.
 */
let empezadas = 0;
let hechas = 0;
function contado(isOwn: (file: string) => Promise<boolean>): (file: string) => Promise<boolean> {
  return async (file) => {
    empezadas += 1;
    try {
      return await isOwn(file);
    } finally {
      hechas += 1;
    }
  };
}

/**
 * Fires the debounce and waits until every own-write check it started has finished, then one more
 * turn for `onChange`, which runs right after the check that found a foreign change.
 */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS);
  await vi.waitFor(() => expect(hechas).toBe(empezadas));
  await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  empezadas = 0;
  hechas = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watchProject on a .lila (#539)', () => {
  it('watches the containing folder, filters by name and debounces a burst into one change', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const file = join(dir, 'pedido.lila');
    await writeLilaFile(file, documento());
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const watcher = watchProject({ target: file, singleFile: true, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch });
    expect(fake.calls[0]).toEqual([dir, { recursive: false, persistent: false }]);

    // An agent rewrites it: temporary file, then the rename onto the name.
    await writeFile(file, encodeLila(documento('de un agente')));
    await utimes(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    fake.fire('pedido.lila.tmp-1');
    fake.fire('pedido.lila');
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS - 50);
    fake.fire('pedido.lila');
    fake.fire('otro.lila'); // Another file in the same folder is none of its business.
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS - 50);
    expect(onChange).not.toHaveBeenCalled(); // Still inside the debounce of the last event.
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);

    watcher.close();
    expect(fake.closed()).toBe(true);
  });

  it('ignores Lila\'s own saves: no reload loop after saving', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const file = join(dir, 'pedido.lila');
    await writeLilaFile(file, documento());
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({ target: file, singleFile: true, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch });

    for (const name of ['v2', 'v3', 'v4']) {
      await writeLilaFile(file, documento(name));
      fake.fire('pedido.lila');
      await settle();
    }
    // The reload itself reads the file: still own.
    await readLilaFile(file);
    fake.fire('pedido.lila');
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('waits for a save still in flight before deciding (the snapshot is recorded after the rename)', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const file = join(dir, 'pedido.lila');
    await writeLilaFile(file, documento());
    const fake = fakeWatch();
    const onChange = vi.fn();
    let release: () => void = () => {};
    const inFlight = new Promise<void>((resolve) => { release = resolve; });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({
      target: file,
      singleFile: true,
      isOwn: contado(async (path) => { await inFlight; return isOwnSnapshot(path); }),
      onChange,
      watch: fake.watch,
    });
    // The rename has landed but the save has not remembered the new snapshot yet.
    await writeFile(file, encodeLila(documento('v2')));
    await utimes(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    fake.fire('pedido.lila');
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS);
    expect([empezadas, hechas]).toEqual([1, 0]); // Checking, and held by the save in flight.
    await readLilaFile(file); // What `writeLilaFile` does last: remember the snapshot.
    release();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('close() cancels a pending check', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const file = join(dir, 'pedido.lila');
    await writeFile(file, encodeLila(documento()));
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const watcher = watchProject({ target: file, singleFile: true, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch });
    fake.fire('pedido.lila');
    watcher.close();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a folder that cannot be watched leaves the app working without a watcher', () => {
    const watch = (() => { throw new Error('ENOENT'); }) as unknown as typeof fsWatch;
    const watcher = watchProject({ target: '/no/such/pedido.lila', singleFile: true, isOwn: async () => true, onChange: () => {}, watch });
    expect(() => watcher.close()).not.toThrow();
  });
});

describe('watchProject on a project folder (#539)', () => {
  it('watches recursively and reloads for a scenario an agent wrote, not for Lila\'s own save', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    await writeProjectFolder(dir, documento());
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({ target: dir, singleFile: false, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch, platform: 'darwin' });
    expect(fake.calls[0]).toEqual([dir, { recursive: true, persistent: false }]);

    await writeProjectFolder(dir, documento('v2'));
    fake.fire('model.bpmn');
    fake.fire('lila-project.json');
    fake.fire('model.bpmn.tmp-abc');
    await settle();
    expect(onChange).not.toHaveBeenCalled();

    await writeFile(join(dir, 'to-be.scenario.json'), '{"version":1,"name":"TO-BE"}');
    fake.fire('to-be.scenario.json');
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('counts only the files a project is made of: the top level and processes/<slug>/', () => {
    expect(relevantProjectFile('model.bpmn')).toBe(true);
    expect(relevantProjectFile('lila-project.json')).toBe(true);
    expect(relevantProjectFile('as-is.scenario.json')).toBe(true);
    expect(relevantProjectFile(join('processes', 'alta', 'model.bpmn'))).toBe(true);
    expect(relevantProjectFile('processes\\alta\\to-be.scenario.json')).toBe(true); // Windows separators.
    expect(relevantProjectFile(join('processes', 'alta', 'runs', 'r1.result.json'))).toBe(false);
    expect(relevantProjectFile(join('processes', 'alta', 'copia', 'model.bpmn'))).toBe(false);
    expect(relevantProjectFile(join('processes', 'lila-project.json'))).toBe(false);
    expect(relevantProjectFile(join('copia-vieja', 'model.bpmn'))).toBe(false);
    expect(relevantProjectFile(join('otra', 'sub', 'as-is.scenario.json'))).toBe(false);
    expect(relevantProjectFile('borrador.bpmn')).toBe(false); // Not the project's model.
    expect(relevantProjectFile(join('runs', 'as-is.result.json'))).toBe(false);
    // #959: the KPI measurement files, and nothing else under records/.
    expect(relevantProjectFile(join('records', 'kpi-observation', 'constructor.json'))).toBe(true);
    expect(relevantProjectFile('records\\kpi-observation\\constructor.json')).toBe(true);
    expect(relevantProjectFile(join('records', 'kpi-observation', '.json'))).toBe(false);
    expect(relevantProjectFile(join('records', 'kpi-observation', 'constructor.json.tmp-1'))).toBe(false);
    expect(relevantProjectFile(join('records', 'kpi-observation', 'old', 'constructor.json'))).toBe(false);
    // #1234: the version cards; a frozen file under one is not a change of the project.
    expect(relevantProjectFile(join('records', 'process-version', 'constructor.json'))).toBe(true);
    expect(relevantProjectFile('records\\process-version\\constructor.json')).toBe(true);
    expect(relevantProjectFile(join('records', 'process-version', 'constructor', 'model.bpmn'))).toBe(false);
    expect(relevantProjectFile(join('records', 'process-version', 'constructor', 'as-is.scenario.json'))).toBe(false);
    expect(relevantProjectFile(join('records', 'review', 'constructor.json'))).toBe(false);
    expect(relevantProjectFile(join('records', 'constructor.json'))).toBe(false);
    expect(relevantProjectFile('model.bpmn.tmp-1234')).toBe(false);
    expect(relevantProjectFile('.DS_Store')).toBe(false);
    expect(relevantProjectFile('diagrama.png')).toBe(false);
  });

  it('counts attached files by the entry grammar only (RM-04 § 2.2, #938)', () => {
    const hash = 'a'.repeat(64);
    expect(relevantProjectFile(join('attachments', `${hash}.pdf`))).toBe(true);
    expect(relevantProjectFile(`attachments\\${hash}`)).toBe(true);
    for (const name of ['notes.txt', `${hash}.PDF`, `${hash}.pdf.tmp-1`, `.${hash}.pdf`, join('2026', `${hash}.pdf`)]) {
      expect(relevantProjectFile(join('attachments', name)), name).toBe(false);
    }
    expect(relevantProjectFile(`${hash}.pdf`)).toBe(false);
  });

  it('counts the maps of a repository, one level deep (RM-02 § 1.1, #775)', () => {
    expect(relevantProjectFile(join('maps', 'map-h0t3lm4pr00t.json'))).toBe(true);
    expect(relevantProjectFile('maps\\map-h0t3lm4pr00t.json')).toBe(true);
    expect(relevantProjectFile(join('maps', '.map-h0t3lm4pr00t.json.tmp'))).toBe(false);
    expect(relevantProjectFile(join('maps', 'notes.txt'))).toBe(false);
    expect(relevantProjectFile(join('maps', '.json'))).toBe(false);
    expect(relevantProjectFile(join('maps', 'sub', 'x.json'))).toBe(false);
    expect(relevantProjectFile(join('other', 'x.json'))).toBe(false);
  });

  it('counts the catalog objects of a version 3 repository, not the litter beside them (#671)', () => {
    expect(relevantProjectFile(join('catalog', 'role', 'role-7k2m9q4x1pzd.json'))).toBe(true);
    expect(relevantProjectFile('catalog\\unit\\unit-b3r8w1c6k0qe.json')).toBe(true); // Windows separators.
    expect(relevantProjectFile(join('catalog', 'role', '.DS_Store'))).toBe(false);
    expect(relevantProjectFile(join('catalog', '.DS_Store'))).toBe(false);
    expect(relevantProjectFile(join('catalog', 'role', 'role-7k2m9q4x1pzd.json.tmp-1234'))).toBe(false);
    expect(relevantProjectFile(join('catalog', 'role', 'old', 'role-1.json'))).toBe(false);
    expect(relevantProjectFile(join('catalog', '.hidden', 'role-1.json'))).toBe(false);
    expect(relevantProjectFile(join('catalog', 'role-1.json'))).toBe(false);
    expect(relevantProjectFile(join('catalog', 'Bad Type', 'x.json'))).toBe(false); // Not a type the reader reads.
  });

  it('reloads when someone else changes a catalog object, not for Lila\'s own save (#671)', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const role = { type: 'role', id: 'role-7k2m9q4x1pzd', name: 'Receptionist', revision: 1 };
    const v3 = withCatalog(documento(), [role]);
    await writeProjectFolder(dir, v3);
    const file = join('catalog', 'role', 'role-7k2m9q4x1pzd.json');
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({ target: dir, singleFile: false, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch, platform: 'darwin' });

    fake.fire(file);
    await settle();
    expect(onChange).not.toHaveBeenCalled();

    await writeFile(join(dir, file), `${JSON.stringify({ ...role, name: 'Front desk agent', revision: 2 }, null, 2)}\n`);
    fake.fire(file);
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);

    onChange.mockClear();
    await writeFile(join(dir, 'catalog', 'role', '.DS_Store'), 'litter');
    fake.fire(join('catalog', 'role', '.DS_Store'));
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('watchProject and the saved versions (#1234)', () => {
  it.each(['linux', 'darwin'] as const)('%s: a card added by another program reloads; a frozen file alone does not', async (platform) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    await writeProjectFolder(dir, documento());
    await mkdir(join(dir, 'records'));
    const onChange = vi.fn();
    const watcher = watchProject({ target: dir, singleFile: false, isOwn: isOwnSnapshot, onChange, platform, debounceMs: 20 });
    const wait = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 200); });
    try {
      await mkdir(join(dir, 'records', 'process-version', 'constructor'), { recursive: true });
      await wait();
      await writeFile(join(dir, 'records', 'process-version', 'constructor', 'model.bpmn'), XML);
      await wait();
      expect(onChange).not.toHaveBeenCalled();
      await writeFile(join(dir, 'records', 'process-version', 'constructor.json'), '{}');
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    } finally {
      watcher.close();
    }
  });
});

describe('watchProject with nested copies and loose diagrams (QA of #551)', () => {
  it('a copy of model.bpmn in a subfolder of the project is not the project', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    await writeProjectFolder(dir, documento());
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({ target: dir, singleFile: false, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch, platform: 'darwin' });
    await mkdir(join(dir, 'copia-vieja'));
    await writeFile(join(dir, 'copia-vieja', 'model.bpmn'), XML);
    fake.fire(join('copia-vieja', 'model.bpmn'));
    fake.fire('copia-vieja');
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a loose .bpmn is watched alone, without recursing into the folder it sits in', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-descargas-')));
    const file = join(dir, 'suelto.bpmn');
    await writeProjectFolder(dir, documento(), { modelFile: 'suelto.bpmn', diagramOnly: true });
    expect(await isOwnSnapshot(file)).toBe(true);
    const fake = fakeWatch();
    const onChange = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    watchProject({ target: file, singleFile: true, isOwn: contado(isOwnSnapshot), onChange, watch: fake.watch });
    expect(fake.calls[0]).toEqual([dir, { recursive: false, persistent: false }]);

    // Other programs writing diagrams next to it, or below it, are none of its business.
    await mkdir(join(dir, 'otra', 'sub'), { recursive: true });
    await writeFile(join(dir, 'otra', 'sub', 'ajeno.bpmn'), XML);
    await writeFile(join(dir, 'model.bpmn'), XML);
    fake.fire(join('otra', 'sub', 'ajeno.bpmn'));
    fake.fire('model.bpmn');
    fake.fire('lila-project.json');
    await settle();
    expect(onChange).not.toHaveBeenCalled();

    // The diagram itself, rewritten by somebody else, is.
    await writeFile(file, XML.replace('/>', '><!-- agente --></bpmn:definitions>'));
    fake.fire('suelto.bpmn');
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('watchProject with the real fs.watch', () => {
  // macOS's FSEvents starts listening asynchronously, so a single write right after `watch()` can
  // land before it is listening, more so under load: the agent rewrites until it is heard, a bounded
  // number of times (QA nit 1 of #551).
  it('reports an atomic rewrite of the .lila made by someone else', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const file = join(dir, 'pedido.lila');
    await writeLilaFile(file, documento());
    let oido = false;
    let watcher: { close(): void } = { close: () => {} };
    const changed = new Promise<void>((resolve) => {
      watcher = watchProject({
        target: file,
        singleFile: true,
        isOwn: isOwnSnapshot,
        debounceMs: 50,
        onChange: () => { oido = true; resolve(); },
      });
    });
    try {
      for (let intento = 0; intento < 40 && !oido; intento++) {
        // Like an agent through the CLI: temporary file, then rename over the open project.
        await writeFile(`${file}.tmp-agent`, encodeLila(documento(`de un agente, intento ${intento}`)));
        await rename(`${file}.tmp-agent`, file);
        await Promise.race([changed, new Promise((resolve) => setTimeout(resolve, 250))]);
      }
      expect(oido).toBe(true);
    } finally {
      watcher.close();
    }
  }, 20_000);
});

// #1064: Linux only, where the folder is watched one level at a time. No fake timers and no seam:
// what is under test is what inotify reports.
describe.runIf(process.platform === 'linux')('watchProject on a project folder on Linux (#1064, #1173)', () => {
  const DEBOUNCE = 50;
  const pausa = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const abiertos: { close(): void }[] = [];
  afterEach(() => {
    for (const watcher of abiertos.splice(0)) watcher.close();
  });

  async function proyecto(antesDeVigilar: (dir: string) => Promise<unknown> = async () => {}): Promise<{ dir: string; avisos: () => number; espera: (change: () => Promise<unknown>) => Promise<void>; calla: (change: () => Promise<unknown>) => Promise<void>; watched: Map<object, string> }> {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    await writeProjectFolder(dir, documento());
    await antesDeVigilar(dir);
    // The real `fs.watch`, keeping count of what is watched and not yet closed.
    const watched = new Map<object, string>();
    const watch = ((folder: string, options: object, listener: () => void) => {
      const watcher = realWatch(folder, options, listener);
      const close = watcher.close.bind(watcher);
      watcher.close = () => { watched.delete(watcher); close(); };
      watched.set(watcher, folder);
      return watcher;
    }) as unknown as typeof fsWatch;
    let n = 0;
    abiertos.push(watchProject({ target: dir, singleFile: false, isOwn: isOwnSnapshot, debounceMs: DEBOUNCE, watch, onChange: () => { n += 1; } }));
    const espera = async (change: () => Promise<unknown>): Promise<void> => {
      await pausa(DEBOUNCE * 3); // Whatever the previous step caused is over.
      const antes = n;
      await change();
      await vi.waitFor(() => expect(n).toBeGreaterThan(antes), { timeout: 5000 });
      await pausa(DEBOUNCE * 3);
      // The app reloads: what is on disk now is what it has read, so only a later change is news.
      for (const entry of await readdir(dir, { recursive: true })) {
        if (relevantProjectFile(entry)) await rememberSnapshot(join(dir, entry));
      }
    };
    const calla = async (change: () => Promise<unknown>): Promise<void> => {
      await pausa(DEBOUNCE * 3);
      const antes = n;
      await change();
      await pausa(DEBOUNCE * 6);
      expect(n).toBe(antes);
    };
    return { dir, avisos: () => n, espera, calla, watched };
  }

  const atomico = async (file: string, text: string): Promise<void> => {
    await writeFile(`${file}.tmp-agent`, text);
    await rename(`${file}.tmp-agent`, file);
  };

  it('notices every change from outside after an own save and after an atomic write', async () => {
    const { dir, espera, calla } = await proyecto();
    const model = join(dir, 'model.bpmn');
    await calla(() => writeProjectFolder(dir, documento('v2')));
    await espera(() => appendFile(model, '\n'));
    await espera(() => atomico(model, XML));
    await espera(() => appendFile(model, '\n'));
    await espera(() => appendFile(model, '\n'));
    // Own again after reading it, and its temporary, lock and previous files are no news.
    await readProjectFolder(dir);
    await calla(() => writeProjectFolder(dir, documento('v3')));
    await calla(async () => {
      for (const name of ['lila-project.json.lock', 'model.bpmn.tmp-1', 'model.bpmn.prev-1']) await writeFile(join(dir, name), 'x');
    });
  }, 30_000);

  it('notices new folders, files written before their watch existed, and folders replaced', async () => {
    const { dir, espera } = await proyecto();
    const alta = join(dir, 'processes', 'alta');
    const model = join(alta, 'model.bpmn');
    // Synchronous, so no event can run in between: the model is there before any watch of its folder.
    await espera(async () => { mkdirSync(alta, { recursive: true }); writeFileSync(model, XML); });
    await espera(() => appendFile(model, '\n'));
    await espera(() => rm(join(dir, 'processes'), { recursive: true }));
    await espera(async () => { await mkdir(alta, { recursive: true }); await writeFile(model, XML); });
    await espera(() => atomico(model, XML));
    await espera(() => appendFile(model, '\n'));
    await espera(() => rename(alta, join(dir, 'processes', 'baja')));
    await espera(() => appendFile(join(dir, 'processes', 'baja', 'model.bpmn'), '\n'));
    for (const [folder, name] of [['maps', 'm.json'], ['catalog/role', 'r.json'], ['records/kpi-observation', 'k.json']] as const) {
      await espera(async () => { await mkdir(join(dir, folder), { recursive: true }); await writeFile(join(dir, folder, name), '{}'); });
      await espera(() => appendFile(join(dir, folder, name), '\n'));
    }
  }, 30_000);

  it('a folder moved out of the project takes its files with it', async () => {
    const dir2 = await realpath(await mkdtemp(join(tmpdir(), 'lila-fuera-')));
    const { dir, espera, calla } = await proyecto();
    const alta = join(dir, 'processes', 'alta');
    await espera(async () => { await mkdir(alta, { recursive: true }); await writeFile(join(alta, 'model.bpmn'), XML); });
    await espera(() => rename(alta, join(dir2, 'alta')));
    await calla(() => appendFile(join(dir2, 'alta', 'model.bpmn'), '\n'));
  }, 30_000);

  it('a folder that was there when the watch started is missed when it goes, with the folders inside', async () => {
    const fuera = await realpath(await mkdtemp(join(tmpdir(), 'lila-fuera-')));
    const model = join('processes', 'alta', 'model.bpmn');
    const { dir, espera, watched } = await proyecto(async (root) => {
      await mkdir(join(root, 'processes', 'alta'), { recursive: true });
      await writeFile(join(root, model), XML);
      await rememberSnapshot(join(root, model)); // The app has read it.
    });
    await espera(() => rename(join(dir, 'processes'), join(fuera, 'processes')));
    expect([...watched.values()]).toEqual([dir]);
  }, 30_000);

  it('watches only the folders of a project, and close() leaves none', async () => {
    const fuera = await mkdtemp(join(tmpdir(), 'lila-fuera-'));
    const { dir, espera, calla, watched } = await proyecto();
    await calla(async () => {
      for (const folder of ['.git/refs', 'node_modules/x', 'copia-vieja', 'processes/alta/runs', 'processes/.oculta', 'records/review', 'catalog/Bad Type']) await mkdir(join(dir, folder), { recursive: true });
      await symlink(fuera, join(dir, 'maps'));
      await writeFile(join(fuera, 'ajeno.json'), '{}');
    });
    expect([...watched.values()].sort()).toEqual(['', 'catalog', 'processes', 'processes/alta', 'records'].map((folder) => join(dir, folder)).sort());
    await espera(() => appendFile(join(dir, 'model.bpmn'), '\n'));
    for (const watcher of abiertos.splice(0)) watcher.close();
    expect(watched.size).toBe(0);
  }, 30_000);

  it('offers the reload for a file added to attachments/ from outside (#938)', async () => {
    const { dir, espera, calla } = await proyecto();
    const entry = join(dir, 'attachments', `${'b'.repeat(64)}.pdf`);
    await espera(async () => { await mkdir(join(dir, 'attachments'), { recursive: true }); await writeFile(entry, 'x'); });
    await rememberSnapshot(entry);
    await calla(() => writeFile(join(dir, 'attachments', 'notes.txt'), 'x'));
    await espera(() => writeFile(join(dir, 'attachments', `${'c'.repeat(64)}.txt`), 'y'));
  }, 30_000);

  it('a folder over the inotify limit is left out, and the rest is still watched', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    await writeProjectFolder(dir, documento());
    await mkdir(join(dir, 'maps'));
    const watch = ((folder: string, options: object, listener: () => void) => {
      if (folder !== dir) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      return realWatch(folder, options, listener);
    }) as unknown as typeof fsWatch;
    const onChange = vi.fn();
    abiertos.push(watchProject({ target: dir, singleFile: false, isOwn: isOwnSnapshot, debounceMs: DEBOUNCE, watch, onChange }));
    await appendFile(join(dir, 'model.bpmn'), '\n');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 });
  });
});

describe('watchProject and the quality records (#1301)', () => {
  it('counts the switch and the files of the three record folders, one level deep', () => {
    expect(relevantProjectFile('records/quality.json')).toBe(true);
    expect(relevantProjectFile('records\\quality.json')).toBe(true);
    for (const folder of ['quality-action', 'quality-audit', 'quality-finding']) {
      expect(relevantProjectFile(join('records', folder, 'constructor.json')), folder).toBe(true);
    }
    for (const file of ['records/quality-finding/sub/x.json', 'records/quality-finding/.tmp.json', 'records/process-notes/x.json', 'records/quality-finding/constructor.json.tmp-1', 'records/quality.json.tmp-1']) {
      expect(relevantProjectFile(file), file).toBe(false);
    }
  });

  // One folder at a time, as on Linux; elsewhere the recursive watch asks the same `relevantProjectFile`.
  it('a record changed, added or deleted by another program reloads; an own save does not', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const document = qualityHotel();
    const { quality, qualityRecords } = document;
    await writeProjectFolder(dir, document);
    const onChange = vi.fn();
    const watcher = watchProject({ target: dir, singleFile: false, isOwn: isOwnSnapshot, onChange, platform: 'linux', debounceMs: 20 });
    const wait = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 200); });
    try {
      const [first, second] = qualityRecords!;
      await writeProjectFolder(dir, { ...document, quality: { ...quality!, enabled: false }, qualityRecords: [{ ...first!, name: 'Renamed' }, ...qualityRecords!.slice(2)] });
      await wait();
      expect(onChange).not.toHaveBeenCalled();
      const file = (record: { type: string; id: string }): string => join(dir, 'records', record.type, `${record.id}.json`);
      for (const change of [
        () => writeFile(file(first!), '{}'),
        () => writeFile(file(second!), '{}'),
        () => rm(file(first!)),
        () => writeFile(join(dir, 'records', 'quality.json'), '{}'),
      ]) {
        onChange.mockClear();
        await change();
        await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
        await wait();
      }
    } finally {
      watcher.close();
    }
  });

  it.each(['records/quality-finding/constructor.json', 'records/quality-finding', 'records'])('%s moved away, read, and put back as it was, is another program\u2019s', async (moved) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-watch-')));
    const project = join(dir, 'project');
    await mkdir(project);
    await writeProjectFolder(project, qualityHotel());
    await readProjectFolder(project);
    const onChange = vi.fn();
    const watcher = watchProject({ target: project, singleFile: false, isOwn: isOwnSnapshot, onChange, platform: 'linux', debounceMs: 20 });
    const wait = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 200); });
    try {
      await rename(join(project, moved), join(dir, 'trash'));
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
      await wait();
      await readProjectFolder(project); // the app reads it again
      onChange.mockClear();
      await rename(join(dir, 'trash'), join(project, moved));
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    } finally {
      watcher.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
