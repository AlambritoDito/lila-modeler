/**
 * #1099: the ways back to Classic that live in the main process (the launch argument, Help, and a
 * second launch), over a stand-in for `electron`. The hung window, the real menu and the real
 * reload are left to the run of the built app.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachmentsHotel } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';

const electron = vi.hoisted(() => {
  const state = {
    userData: '',
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
    app: new Map<string, (...args: unknown[]) => void>(),
    frame: { url: 'lila://app/index.html' },
    loaded: false,
    menu: [] as unknown[],
    /** The page answers, or it is in a loop. */
    hung: false,
    /** What happened to the window, in order. */
    log: [] as string[],
    /** The button of each native question, in the order they come. */
    answers: [] as number[],
  };
  const nothing = () => {};
  class BrowserWindow {
    gone = nothing as () => void;
    going = false;
    webContents = {
      mainFrame: state.frame, on: nothing, send: nothing, setWindowOpenHandler: nothing,
      executeJavaScript: () => (state.hung ? new Promise(nothing) : Promise.resolve(0)),
      // As Electron does it: the process goes a moment later, and a reload asked before that is lost.
      once: (_event: string, listener: () => void) => { this.gone = listener; },
      forcefullyCrashRenderer: () => { state.log.push('crash'); this.going = true; setImmediate(() => { this.going = false; this.gone(); }); },
      reload: () => { state.log.push(this.going ? 'lost reload' : 'reload'); },
    };
    on = nothing;
    isDestroyed = () => false;
    isMinimized = () => false;
    focus = nothing;
    loadURL = async () => { state.loaded = true; };
  }
  const module = {
    app: {
      getAppPath: () => state.userData, getPath: () => state.userData, getLocale: () => 'en', getVersion: () => '0',
      isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {},
      on: (name: string, listener: (...args: unknown[]) => void) => { state.app.set(name, listener); },
      quit: nothing,
    },
    BrowserWindow,
    dialog: { showMessageBox: async () => { state.log.push('question'); return { response: state.answers.shift() ?? 2 }; } },
    ipcMain: {
      handle: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
      on: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
    },
    Menu: { buildFromTemplate: (t: unknown[]) => { state.menu = t; return {}; }, setApplicationMenu: nothing },
    nativeTheme: { shouldUseDarkColors: false },
    protocol: { registerSchemesAsPrivileged: nothing, handle: nothing },
    screen: { getAllDisplays: () => [] },
    shell: {},
  };
  return { state, module };
});
vi.mock('electron', () => electron.module);

const { state } = electron;
/** A copy that opens: Restore hands over no other (#1271). */
const copy = attachmentsHotel();
const argv = process.argv;
const invoke = (channel: string, ...args: unknown[]): Promise<any> =>
  Promise.resolve().then(() => state.handlers.get(channel)!({ senderFrame: state.frame }, ...args));
const ajustes = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(join(state.userData, 'estado.json'), 'utf8')).ajustes;
const help = (): string[] => (state.menu as MenuItemConstructorOptions[])
  .flatMap((m) => (m.role === 'help' ? (m.submenu as MenuItemConstructorOptions[]).map((i) => i.label!) : []));
const openInClassic = (): void => {
  const item = (state.menu as MenuItemConstructorOptions[])
    .flatMap((m) => (m.role === 'help' ? m.submenu as MenuItemConstructorOptions[] : []))
    .find((i) => i.label === 'Open in the classic interface')!;
  (item.click as () => void)();
};
const stored = (interfaz: string) => writeFile(join(state.userData, 'estado.json'),
  JSON.stringify({ version: 1, window: null, recents: [], ajustes: { interfaz, estudioArrancando: true } }));
async function launch(...args: string[]): Promise<void> {
  vi.resetModules();
  state.handlers.clear();
  state.loaded = false;
  process.argv = [argv[0]!, '.', ...args];
  await import('./main.js');
  await vi.waitFor(() => expect(state.loaded).toBe(true));
}

beforeEach(async () => {
  state.userData = await mkdtemp(join(tmpdir(), 'lila-clasica-'));
  await mkdir(state.userData, { recursive: true });
  state.hung = false;
  state.log = [];
  state.answers = [];
});
afterEach(async () => {
  process.argv = argv;
  vi.useRealTimers();
  await rm(state.userData, { recursive: true, force: true });
});

it('the argument stores Classic before the window is made; without it `estudio` stays', async () => {
  await stored('estudio');
  await launch();
  expect((await ajustes()).interfaz).toBe('estudio');
  expect(help()).toContain('Open in the classic interface');
  await launch('--interfaz=clasica');
  expect(await ajustes()).toEqual({ interfaz: 'clasica', estudioArrancando: false });
  expect(help()).toEqual(['Documentation', 'Report a problem…']);
});

it('the Help entry is there only while `estudio` is stored', async () => {
  await launch();
  expect(help()).toEqual(['Documentation', 'Report a problem…']);
  await invoke('lila:writeSettings', { interfaz: 'estudio' });
  expect(help()).toContain('Open in the classic interface');
  await invoke('lila:writeSettings', { interfaz: 'clasica' });
  expect(help()).toEqual(['Documentation', 'Report a problem…']);
});

it('the Help entry stores Classic and opens the window again', async () => {
  await stored('estudio');
  await launch();
  openInClassic();
  await vi.waitFor(() => expect(state.log).toEqual(['reload']));
  expect(await ajustes()).toEqual({ interfaz: 'clasica', estudioArrancando: false });
});

it('with unsaved changes it asks as closing does: Cancel keeps the window, Discard opens it again', async () => {
  await stored('estudio');
  await launch();
  await invoke('lila:setDirty', true);
  openInClassic();
  await vi.waitFor(() => expect(state.log).toEqual(['question']));
  await new Promise((r) => setTimeout(r, 50));
  expect(state.log).toEqual(['question']);
  // «Cancel» left everything as it was: the way out is still there, should this window hang later.
  expect((await ajustes())['interfaz']).toBe('estudio');
  expect(help()).toContain('Open in the classic interface');
  state.answers = [1];
  openInClassic();
  await vi.waitFor(() => expect(state.log).toEqual(['question', 'question', 'reload']));
});

it('a second launch with the argument reaches a hung window: after 5 s the recovery copy is offered to a new page', async () => {
  await stored('estudio');
  await launch();
  await invoke('lila:setDirty', true);
  await invoke('lila:writeRecovery', copy);
  state.hung = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
  await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); expect(state.log).toEqual(['crash', 'reload']); });
  vi.useRealTimers();
  // The new page is told the document is clean, which must not delete what it is about to be offered.
  await invoke('lila:setDirty', false);
  state.answers = [0];
  expect([...(await invoke('lila:takeRecovery')).bytes]).toEqual([...copy]);
});

it('a copy the window took and could not restore (no canvas) is offered again to the new page, not deleted', async () => {
  await stored('estudio');
  await writeFile(join(state.userData, 'recovery.lila'), copy);
  await launch();
  state.answers = [0]; // Restore: the copy is in the page's memory, and stays on disk.
  expect([...(await invoke('lila:takeRecovery')).bytes]).toEqual([...copy]);
  openInClassic();
  await vi.waitFor(() => expect(state.log).toContain('reload'));
  await invoke('lila:setDirty', false); // The new page's first, clean document.
  state.answers = [0];
  expect([...(await invoke('lila:takeRecovery')).bytes]).toEqual([...copy]);
});

it('a hung window with unsaved changes and no copy is asked about, and Cancel leaves it', async () => {
  await stored('estudio');
  await launch();
  await invoke('lila:setDirty', true);
  state.hung = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  openInClassic();
  await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); expect(state.log).toEqual(['question']); });
  vi.useRealTimers();
  await new Promise((r) => setTimeout(r, 50));
  expect((await ajustes())['interfaz']).toBe('estudio');
});
