/**
 * The wiring of attachments in `main.ts` (#938), loaded with a stand-in for `electron`: the real IPC
 * handlers, launch and quit, over real files. What the stand-in cannot show (the native dialog, a
 * real window closing) is left to the run of the built app.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { processesOf } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsHotel, attachmentsHotelEntries } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { projectHash } from './keptEntries.js';
import { writeRecoveryCopy } from './recovery.js';

const electron = vi.hoisted(() => {
  const state = {
    userData: '',
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
    events: new Map<string, (event: unknown) => void>(),
    frame: { url: 'lila://app/index.html' },
    loaded: false,
    quits: 0,
  };
  const nothing = () => {};
  class BrowserWindow {
    webContents = {
      mainFrame: state.frame, on: nothing, send: nothing, setWindowOpenHandler: nothing,
    };
    on = nothing;
    isDestroyed = () => false;
    loadURL = async () => { state.loaded = true; };
  }
  const module = {
    app: {
      getAppPath: () => state.userData, getPath: () => state.userData, getLocale: () => 'en', getVersion: () => '0',
      isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {},
      on: (name: string, listener: (event: unknown) => void) => { state.events.set(name, listener); },
      quit: () => { state.quits += 1; },
    },
    BrowserWindow,
    dialog: {},
    ipcMain: {
      handle: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
      on: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
    },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: nothing },
    nativeTheme: { shouldUseDarkColors: false },
    protocol: { registerSchemesAsPrivileged: nothing, handle: nothing },
    screen: { getAllDisplays: () => [] },
    shell: {},
  };
  return { state, module };
});
vi.mock('electron', () => electron.module);

const { state } = electron;
const ID = 'document-x9d2k7m4q1wa';
let tmp: string;
let root: string;

const invoke = (channel: string, ...args: unknown[]): Promise<any> =>
  Promise.resolve().then(() => state.handlers.get(channel)!({ senderFrame: state.frame }, ...args));
const folders = async (): Promise<string[]> => (await readdir(root).catch(() => [])).sort();
const hashes = (...projects: string[]): string[] => projects.map(projectHash).sort();
/** `main.ts` from the start, as on a launch: ready once the window has its page. */
async function launch(): Promise<void> {
  vi.resetModules();
  state.handlers.clear();
  state.loaded = false;
  await import('./main.js');
  await vi.waitFor(() => expect(state.loaded).toBe(true));
}
/** A repository of the #932 fixture with the project id and limits of the test. */
async function repository(name: string, id: string, limits?: object): Promise<string> {
  const entries = attachmentsHotelEntries();
  const manifest = { ...JSON.parse(new TextDecoder().decode(entries['lila-project.json'])), id, ...(limits ? { limits } : {}) };
  const folder = join(tmp, name);
  for (const [file, bytes] of Object.entries({ ...entries, 'lila-project.json': new TextEncoder().encode(JSON.stringify(manifest)) })) {
    await mkdir(join(folder, file, '..'), { recursive: true });
    await writeFile(join(folder, file), bytes);
  }
  return folder;
}
const stage = (project: string, dir: string | null) => invoke('lila:stageAttachment', { project, dir, id: ID });
/** A save of what `openRecent` answered, as `DesktopStore` sends it. */
const save = (dir: string, reply: Record<string, unknown>, change: object = {}, options?: object) => {
  const { problems: _p, loose: _l, attachments: _a, occupiedSlugs: _o, ...document } = reply;
  return invoke('lila:writeProject', dir, { ...document, ...change }, options);
};
const idle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-main-')));
  state.userData = join(tmp, 'userData');
  root = join(state.userData, 'attachments');
  await mkdir(state.userData);
  await writeFile(join(tmp, 'a.pdf'), '%PDF-1.4 qa synthetic\n'); // 22 bytes
  vi.stubEnv('LILA_E2E_ATTACH_FILE', join(tmp, 'a.pdf'));
  vi.stubEnv('LILA_E2E_LOG', '');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(tmp, { recursive: true, force: true });
});

describe('attachments in main.ts (#938)', () => {
  it('openRecent and readProject answer `attachments`, and the channel has the sender guard', async () => {
    await launch();
    const dir = await repository('a', 'a');
    for (const channel of ['lila:openRecent', 'lila:readProject']) {
      expect((await invoke(channel, dir)).attachments, channel).toHaveLength(8);
    }
    const foreign = () => state.handlers.get('lila:stageAttachment')!({ senderFrame: { url: state.frame.url } }, { project: 'a', dir: null, id: ID });
    expect(foreign).toThrow('E-ORIGEN');
    expect(await folders()).toEqual([]);
  });

  it('applies attachmentBytes of the container as read, and as saved', async () => {
    await launch();
    const dir = await repository('a', 'a', { attachmentBytes: 10 });
    const reply = await invoke('lila:openRecent', dir);
    await expect(stage('a', dir)).rejects.toThrow('(too-large 10)');
    await save(dir, reply, { limits: { attachmentBytes: 22 } });
    expect(await stage('a', dir)).toMatchObject({ size: 22 });
    const b = await repository('b', 'b', { attachmentBytes: 11 });
    await invoke('lila:openRecent', b);
    await writeFile(join(b, 'lila-project.json'), (await readFile(join(b, 'lila-project.json'), 'utf8')).replace('11', '12'));
    await invoke('lila:readProject', b);
    await expect(stage('b', join(tmp, 'b'))).rejects.toThrow('(too-large 12)');
    const lila = join(tmp, 'c.lila');
    await writeFile(lila, attachmentsHotel({
      'lila-project.json': new TextEncoder().encode(JSON.stringify({
        ...JSON.parse(new TextDecoder().decode(attachmentsHotelEntries()['lila-project.json'])), id: 'c', limits: { attachmentBytes: 13 },
      })),
    }));
    await invoke('lila:openRecent', lila);
    await expect(stage('c', lila)).rejects.toThrow('(too-large 13)');
  });

  it('never deletes on a read, failed or not, only on a stage or a save in place of another repository', async () => {
    await launch();
    const [a, b, c] = [await repository('a', 'a'), await repository('b', 'b'), await repository('c', 'c')];
    await invoke('lila:openRecent', a);
    await stage('a', a);
    // A read that rejects after the repository was read: `estado.json` cannot be replaced.
    await rm(join(state.userData, 'estado.json'), { force: true });
    await mkdir(join(state.userData, 'estado.json'));
    for (const dir of [b, c]) await expect(invoke('lila:openRecent', dir)).rejects.toThrow();
    for (const dir of [b, c]) await expect(invoke('lila:readProject', dir)).rejects.toThrow();
    await rm(join(state.userData, 'estado.json'), { recursive: true });
    // Reads that succeed and may still not open on the canvas.
    for (const dir of [b, c, b]) await invoke('lila:openRecent', dir);
    for (const dir of [c, b]) await invoke('lila:readProject', dir);
    await idle();
    expect(await folders()).toEqual(hashes('a'));
    const lila = join(tmp, 'd.lila');
    await writeFile(lila, attachmentsHotel());
    for (let i = 0; i < 2; i += 1) await invoke('lila:openRecent', lila);
    await idle();
    expect(await folders()).toEqual(hashes('a'));
    // A save to a new destination is not proof: `createProject` writes before anything is drawn.
    await save(b, await invoke('lila:openRecent', b), {}, { saveAs: true });
    await idle();
    expect(await folders()).toEqual(hashes('a'));
    // A normal save of B: the renderer is on it.
    await save(b, await invoke('lila:openRecent', b));
    await vi.waitFor(async () => expect(await folders()).toEqual([]));
    await stage('b', b);
    await stage('c', c);
    expect(await folders()).toEqual(hashes('c'));
  });

  it('sweeps at launch and at quit, but for the project of the recovery copy', async () => {
    for (const project of ['a', 'b']) await mkdir(join(root, projectHash(project)), { recursive: true });
    const recovery = join(state.userData, 'recovery.lila');
    await writeRecoveryCopy(recovery, attachmentsHotel(), { version: 1, project: projectHash('a'), source: null });
    await launch();
    expect(await folders()).toEqual(hashes('a'));
    await rm(join(state.userData, 'recovery-source.json'));
    const quits = state.quits;
    let held = false;
    state.events.get('will-quit')!({ preventDefault: () => { held = true; } });
    await vi.waitFor(() => expect(state.quits).toBe(quits + 1));
    expect(held).toBe(true);
    expect(await folders()).toEqual([]);
  });
});

describe('an Open that did not open (#1398)', () => {
  /** A folder, or the same project as a `.lila`. */
  const container = async (kind: string): Promise<string> => {
    const folder = await repository('a', 'project-a');
    if (kind === 'folder') return folder;
    const file = join(tmp, 'a.lila');
    await writeFile(file, zipSync(attachmentsHotelEntries()));
    return file;
  };
  const rename = async (at: string): Promise<Uint8Array> => {
    if (at.endsWith('.lila')) {
      const entries = unzipSync(new Uint8Array(await readFile(at)));
      const manifest = `${new TextDecoder().decode(entries['lila-project.json'])}\n`;
      await writeFile(at, zipSync({ ...entries, 'lila-project.json': new TextEncoder().encode(manifest) }));
      return readFile(at);
    }
    const manifest = join(at, 'lila-project.json');
    await writeFile(manifest, `${await readFile(manifest, 'utf8')}\n`);
    return readFile(manifest);
  };

  it.each([
    ['lila:openRecent', 'folder'],
    ['lila:openRecent', '.lila'],
    ['lila:readProject', 'folder'],
  ])('%s of a %s: a step that fails after the read takes it back', async (channel, kind) => {
    await launch();
    const at = await container(kind);
    const reply = await invoke('lila:openRecent', at);
    const theirs = await rename(at);
    // The recents can no longer be persisted.
    await rm(join(state.userData, 'estado.json'), { force: true });
    await mkdir(join(state.userData, 'estado.json', 'x'), { recursive: true });
    await expect(invoke(channel, at)).rejects.toThrow();
    await expect(save(at, reply)).rejects.toThrow('E-CAMBIO-EXTERNO');
    expect(await readFile(at.endsWith('.lila') ? at : join(at, 'lila-project.json'))).toEqual(theirs);
  });

  it('a refused read leaves the earlier Open as it was: a deletion there still sticks', async () => {
    await launch();
    const dir = await repository('a', 'project-a');
    const { processes: [process] } = JSON.parse(await readFile(join(dir, 'lila-project.json'), 'utf8'));
    const scenario = join(dir, 'processes', process.slug, 'a.scenario.json');
    await writeFile(scenario, '{"version":1,"name":"A"}');
    const reply = await invoke('lila:openRecent', dir);
    const { problems: _p, loose: _l, attachments: _a, occupiedSlugs: _o, ...document } = reply;
    expect(processesOf(document as never).flatMap((p) => Object.keys(p.scenarios))).toEqual(['a.scenario.json']);
    await mkdir(join(tmp, 'empty'));
    await expect(invoke('lila:openRecent', join(tmp, 'empty'))).rejects.toThrow('E-SIN-MODELO');
    await save(dir, reply, { scenarios: {}, ...(reply.processes ? { processes: reply.processes.map((p: object) => ({ ...p, scenarios: {} })) } : {}) });
    await expect(readFile(scenario)).rejects.toThrow('ENOENT');
  });

  it('is taken back even when the project on screen can no longer be watched', async () => {
    await launch();
    const dir = await repository('a', 'project-a');
    const reply = await invoke('lila:openRecent', dir);
    const manifest = join(dir, 'lila-project.json');
    await writeFile(manifest, `${await readFile(manifest, 'utf8')}\n`);
    await invoke('lila:openRecent', dir);
    await invoke('lila:watchProject', join(tmp, 'gone'));
    await expect(save(dir, reply)).rejects.toThrow('E-CAMBIO-EXTERNO');
  });

  it.each(['lila:watchProject', 'lila:forgetProject'])('%s takes the read back before the save that follows', async (channel) => {
    await launch();
    const dir = await repository('a', 'project-a');
    const reply = await invoke('lila:openRecent', dir);
    if (channel === 'lila:forgetProject') {
      // No project before: a first read of another one, whose save must ask.
      await invoke(channel);
    } else {
      const manifest = join(dir, 'lila-project.json');
      await writeFile(manifest, `${await readFile(manifest, 'utf8')}\n`);
      await invoke('lila:openRecent', dir);
    }
    if (channel === 'lila:watchProject') void invoke(channel, dir); // not awaited: it is one-way
    await expect(save(dir, reply)).rejects.toThrow('E-CAMBIO-EXTERNO');
  });
});
