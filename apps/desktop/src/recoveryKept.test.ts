/**
 * #1271: an autosave copy that cannot be read is never deleted by Restore. The handlers of `main.ts`
 * on real files, over a stand-in for `electron`; the renderer is played by the calls it makes.
 */
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decodeLila } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsHotel } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { createStaging } from './attachments.js';
import { projectHash } from './keptEntries.js';
import { writeRecoveryCopy } from './recovery.js';
import { desktopStrings } from './strings/index.js';

const fails = vi.hoisted(() => ({ keep: false, record: false, after: false }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const rename: typeof real.rename = async (from, to) => {
    if (fails.keep && String(to).includes('recovery-kept-')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    await real.rename(from, to);
    // A network file system that moves the file and reports an error.
    if (fails.after && String(to).includes('recovery-kept-')) throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };
  const rm: typeof real.rm = async (at, options) => {
    if (fails.record && String(at).endsWith('recovery-source.json')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return real.rm(at, options);
  };
  return { ...real, default: { ...real, rename, rm }, rename, rm };
});

const electron = vi.hoisted(() => {
  const state = {
    userData: '',
    locale: 'en',
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
    app: new Map<string, (...args: unknown[]) => void>(),
    frame: { url: 'lila://app/index.html' },
    loaded: false,
    hung: false,
    log: [] as string[],
    answers: [] as number[],
    /** Every native message box, in order. */
    boxes: [] as { message: string; detail?: string }[],
  };
  const nothing = () => {};
  class BrowserWindow {
    gone = nothing as () => void;
    webContents = {
      mainFrame: state.frame, on: nothing, send: nothing, setWindowOpenHandler: nothing,
      executeJavaScript: () => (state.hung ? new Promise(nothing) : Promise.resolve(0)),
      once: (_event: string, listener: () => void) => { this.gone = listener; },
      forcefullyCrashRenderer: () => { state.log.push('crash'); setImmediate(() => this.gone()); },
      reload: () => { state.log.push('reload'); },
    };
    on = nothing;
    isDestroyed = () => false;
    isMinimized = () => false;
    focus = nothing;
    loadURL = async () => { state.loaded = true; };
  }
  const module = {
    app: {
      getAppPath: () => state.userData, getPath: () => state.userData, getLocale: () => state.locale, getVersion: () => '0',
      isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {},
      on: (name: string, listener: (...args: unknown[]) => void) => { state.app.set(name, listener); },
      quit: nothing,
    },
    BrowserWindow,
    dialog: {
      showMessageBox: async (_win: unknown, options: { message: string; detail?: string }) => {
        state.boxes.push(options);
        return { response: state.answers.shift() ?? 2 };
      },
    },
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
const argv = process.argv;
const invoke = (channel: string, ...args: unknown[]): Promise<any> =>
  Promise.resolve().then(() => state.handlers.get(channel)!({ senderFrame: state.frame }, ...args));

async function launch(): Promise<void> {
  vi.resetModules();
  state.handlers.clear();
  state.loaded = false;
  state.boxes = [];
  process.argv = [argv[0]!, '.'];
  await import('./main.js');
  await vi.waitFor(() => expect(state.loaded).toBe(true));
}

/** The fixture refers to files nothing here holds; without its documents, a copy lacks nothing. */
const lacking = attachmentsHotel();
const hotel = zipSync(Object.fromEntries(Object.entries(unzipSync(lacking)).filter(([name]) => !name.startsWith('catalog/document/'))));
/** Made once: a ZIP holds the time it was written. */
const newer = ((): Uint8Array => {
  const entries = unzipSync(hotel);
  const manifest = JSON.parse(strFromU8(entries['lila-project.json']!)) as object;
  return zipSync({ ...entries, 'lila-project.json': strToU8(JSON.stringify({ ...manifest, version: 4 })) });
})();
const unreadable: [string, Uint8Array][] = [
  ['of a newer version', newer],
  ['truncated', hotel.slice(0, hotel.length >> 1)],
  ['empty', new Uint8Array()],
];
const record = { version: 1, project: projectHash('the-project'), source: null } as const;

let file: string;
const leave = (bytes: Uint8Array): Promise<void> => writeRecoveryCopy(file, bytes, record);
const exists = (at: string): Promise<boolean> => lstat(at).then(() => true, () => false);
/** The folders of kept copies, each with what it holds. */
async function kept(): Promise<{ dir: string; bytes: number[]; record: unknown }[]> {
  const names = (await readdir(state.userData)).filter((n) => n.startsWith('recovery-kept-'));
  return Promise.all(names.map(async (name) => {
    const dir = join(state.userData, name);
    return {
      dir,
      bytes: [...await readFile(join(dir, 'recovery.lila'))],
      record: await readFile(join(dir, 'recovery-source.json'), 'utf8').then(JSON.parse, () => null),
    };
  }));
}
/** «Restore», as the web answers when its read fails: the document is clean. */
async function restoreAndFail(): Promise<unknown> {
  state.answers = [0];
  const reply = await invoke('lila:takeRecovery');
  await invoke('lila:setDirty', false);
  await settled();
  return reply;
}
/** The queue of the copy has drained: a write is behind whatever was queued, and is refused while clean. */
const settled = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 50)); // While the copy is held a write does not join the queue.
  await invoke('lila:setDirty', true);
  await invoke('lila:writeRecovery', hotel);
};

beforeEach(async () => {
  state.userData = await mkdtemp(join(tmpdir(), 'lila-kept-'));
  state.locale = 'en';
  state.hung = false;
  state.log = [];
  state.answers = [];
  fails.keep = false;
  fails.record = false;
  fails.after = false;
  file = join(state.userData, 'recovery.lila');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  process.argv = argv;
  vi.useRealTimers();
  await rm(state.userData, { recursive: true, force: true });
});

describe('Restore of a copy that cannot be read (#1271)', () => {
  it.each(unreadable)('a copy %s is kept, with its record, and the next autosave leaves it', async (why, bytes) => {
    await leave(bytes);
    await launch();
    expect(await restoreAndFail()).toBeNull();
    // The autosave of `settled` has written a new copy over the old name.
    expect(await readFile(file)).toEqual(Buffer.from(hotel));
    const [one, ...more] = await kept();
    expect(more).toEqual([]);
    expect(one!.bytes).toEqual([...bytes]);
    expect(one!.record).toEqual(record);
    const S = desktopStrings('en').copiaGuardada;
    expect(state.boxes.at(-1)).toMatchObject({
      message: why === 'of a newer version' ? S.masNueva(4) : S.danada,
      detail: S.guardada(join(one!.dir, 'recovery.lila')),
    });
    expect(state.boxes).toHaveLength(2); // The offer and this.
    await invoke('lila:setDirty', false);
    await settled();
    expect(await kept()).toHaveLength(1);
  });

  it('a later kept copy does not replace an earlier one', async () => {
    await leave(new Uint8Array([1]));
    await launch();
    await restoreAndFail();
    await leave(new Uint8Array([2]));
    await launch();
    await restoreAndFail();
    expect((await kept()).map((c) => c.bytes).sort()).toEqual([[1], [2]]);
  });

  it('a copy with no record is kept too, and says it in Spanish', async () => {
    state.locale = 'es';
    await writeFile(file, newer);
    await launch();
    await restoreAndFail();
    const [one] = await kept();
    expect(one!.record).toBeNull();
    const S = desktopStrings('es').copiaGuardada;
    expect(state.boxes.at(-1)).toMatchObject({ message: S.masNueva(4), detail: S.guardada(join(one!.dir, 'recovery.lila')) });
  });

  it('the staged attachments of a kept copy are not swept', async () => {
    const staged = join(state.userData, 'attachments', record.project);
    await mkdir(staged, { recursive: true });
    await leave(newer);
    await launch();
    await restoreAndFail();
    await rm(file); // The autosave of `settled`: only the kept copy names the project now.
    await rm(join(state.userData, 'recovery-source.json'), { force: true });
    await launch();
    expect(await exists(staged)).toBe(true);
  });

  /** A staged attachment of the project of `record`, and another of one no copy names. */
  async function stagedFolders(): Promise<{ mine: string; other: string }> {
    const mine = join(state.userData, 'attachments', record.project, 'attachments', 'staged.pdf');
    const other = join(state.userData, 'attachments', projectHash('another'));
    for (const dir of [join(mine, '..'), other]) await mkdir(dir, { recursive: true });
    await writeFile(mine, 'staged');
    return { mine, other };
  }

  it('the staged attachments of a kept copy survive a save of another project, a quit and two launches', async () => {
    const { mine, other } = await stagedFolders();
    await leave(newer);
    const dir = join(state.userData, 'repo');
    vi.stubEnv('LILA_E2E_FOLDER', dir);
    await launch();
    await restoreAndFail();
    await invoke('lila:chooseFolder');
    const { catalog: _c, ...document } = decodeLila(hotel);
    // The project of the kept copy is saved, then another one: each save closes the other folders.
    await invoke('lila:writeProject', dir, { ...document, id: 'the-project' }, {});
    await vi.waitFor(async () => expect(await exists(other)).toBe(false));
    await mkdir(other, { recursive: true });
    await invoke('lila:writeProject', dir, { ...document, id: 'a-third' }, {});
    await vi.waitFor(async () => expect(await exists(other)).toBe(false));
    let held = false;
    state.app.get('will-quit')!({ preventDefault: () => { held = true; } });
    expect(held).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    await launch();
    await launch();
    expect(await readFile(mine, 'utf8')).toBe('staged');
  });

  it.each([
    ['of a newer record version', JSON.stringify({ version: 2, project: record.project, files: 'another shape' }), false],
    ['with no project in it', JSON.stringify({ version: 2 }), true],
    ['that is not JSON', '{', true],
  ])('a record %s does not lose the staged attachments at the next launch', async (_what, text, keepsAll) => {
    const { mine, other } = await stagedFolders();
    await writeFile(file, newer);
    await writeFile(join(state.userData, 'recovery-source.json'), text);
    await launch();
    expect(await readFile(mine, 'utf8')).toBe('staged');
    expect(await exists(other)).toBe(keepsAll);
    await restoreAndFail();
    await launch();
    expect(await readFile(mine, 'utf8')).toBe('staged');
  });

  it('a sweep that cannot know what to keep forgets nothing and deletes nothing', async () => {
    const root = join(state.userData, 'attachments');
    await mkdir(join(root, record.project), { recursive: true });
    await createStaging(root, { protectedProject: async () => { throw new Error('unreadable'); } }).sweep();
    expect(await exists(join(root, record.project))).toBe(true);
  });

  it('a record that cannot be read from disk keeps every staging folder', async () => {
    const { other } = await stagedFolders();
    await symlink('recovery-source.json', join(state.userData, 'recovery-source.json'));
    await launch();
    expect(await exists(other)).toBe(true);
  });

  it('a sweep does not forget what was staged for any project it keeps', async () => {
    const source = join(state.userData, 'a.pdf');
    await writeFile(source, '%PDF-1.4 synthetic\n');
    const root = join(state.userData, 'attachments');
    const staging = createStaging(root, { protectedProject: async () => [projectHash('another'), projectHash('p')] });
    await staging.stage({ project: 'p', dir: null, id: 'document-x9d2k7m4q1wa', source });
    await staging.onScreen('q');
    for (const name of ['attachments', 'index.json']) await rm(join(root, projectHash('p'), name), { recursive: true });
    // Still known: a save that needs the file refuses rather than leaving it out.
    expect(await staging.saving('p', async ({ staged }) => staged.size)).toBe(1);
  });

  /** A copy whose document refers to attachments that neither a source nor the staging folder holds. */
  async function restoreLacking(): Promise<string> {
    await writeRecoveryCopy(file, lacking, { version: 1, project: projectHash(decodeLila(lacking).id), source: join(state.userData, 'gone.lila') });
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    return desktopStrings('en').recuperacionOrigen.perdido(join(state.userData, 'gone.lila'));
  }

  it('what a restored copy lacks is said once it shows it opened', async () => {
    const lost = await restoreLacking();
    expect(state.boxes).toHaveLength(1);
    await invoke('lila:setDirty', true);
    await invoke('lila:setDirty', true);
    expect(state.boxes).toHaveLength(2);
    expect(state.boxes[1]!.message).toContain(lost);
    expect(state.boxes[1]!.message).toContain('x.pdf');
  });

  it('a copy the window cannot open is not said to lack files', async () => {
    await restoreLacking();
    await invoke('lila:setDirty', false);
    await vi.waitFor(() => expect(state.boxes).toHaveLength(2));
    await invoke('lila:setDirty', true);
    expect(state.boxes.map((b) => b.message)).toEqual([expect.any(String), desktopStrings('en').copiaGuardada.noAbierta]);
  });

  it('a copy that cannot be read is not said to lack files either', async () => {
    await writeRecoveryCopy(file, newer, { version: 1, project: projectHash('the-project'), source: join(state.userData, 'gone.lila') });
    await launch();
    await restoreAndFail();
    expect(state.boxes).toHaveLength(2);
  });

  /**
   * The source was slow to answer and the user edited what was on screen meanwhile: the document is
   * unsaved before `takeRecovery` answers, and the window has no change to report after it.
   */
  async function editedWhileRestoring(dir: string): Promise<Record<string, unknown>> {
    await writeRecoveryCopy(file, lacking, { version: 1, project: projectHash(decodeLila(lacking).id), source: join(state.userData, 'gone.lila') });
    vi.stubEnv('LILA_E2E_FOLDER', dir);
    await launch();
    await invoke('lila:chooseFolder');
    state.answers = [0];
    const taking = invoke('lila:takeRecovery');
    await invoke('lila:setDirty', true);
    await taking;
    expect(state.boxes).toHaveLength(1);
    const { catalog: _c, ...document } = decodeLila(lacking);
    return document;
  }

  it.each(['autosave', 'save'])('edited while Restore waits: the first %s of the restored project says it opened', async (first) => {
    const dir = join(state.userData, 'repo');
    const document = await editedWhileRestoring(dir);
    if (first === 'autosave') await invoke('lila:writeRecovery', lacking);
    else await invoke('lila:writeProject', dir, document, {});
    expect(state.boxes).toHaveLength(2);
    expect(state.boxes[1]!.message).toContain('x.pdf');
    // Settled: a later copy of another project is written as usual.
    await invoke('lila:writeRecovery', newer);
    expect(await kept()).toEqual([]);
    await invoke('lila:setDirty', false); // Saved.
    await settled();
    expect(await kept()).toEqual([]);
    expect(state.boxes).toHaveLength(2);
  });

  it('edited while Restore waits: a save of another project says nothing, and the copy is kept', async () => {
    const dir = join(state.userData, 'repo');
    const document = await editedWhileRestoring(dir);
    await invoke('lila:writeProject', dir, { ...document, id: 'another' }, {});
    await invoke('lila:setDirty', false);
    await vi.waitFor(() => expect(state.boxes).toHaveLength(2));
    expect(state.boxes[1]!.message).toBe(desktopStrings('en').copiaGuardada.noAbierta);
    expect((await kept()).map((c) => c.bytes)).toEqual([[...lacking]]);
  });

  it('a copy that is gone when it is to be moved is not said to stay, and autosave goes on', async () => {
    await leave(newer);
    await launch();
    await rm(file); // Deleted by hand while the offer was open.
    expect(await restoreAndFail()).toBeNull();
    expect(state.boxes).toHaveLength(1);
    expect(await readFile(file)).toEqual(Buffer.from(hotel)); // The autosave of `settled`.
  });

  it('a move that worked and reports an error does not delete the copy', async () => {
    await leave(newer);
    await launch();
    fails.after = true;
    await restoreAndFail();
    expect((await readdir(state.userData)).filter((n) => n.startsWith('recovery-kept-'))).toHaveLength(1);
    const [name] = (await readdir(state.userData)).filter((n) => n.startsWith('recovery-kept-'));
    expect(await readFile(join(state.userData, name!, 'recovery.lila'))).toEqual(Buffer.from(newer));
  });

  it('Discard still deletes it', async () => {
    await leave(newer);
    await launch();
    state.answers = [1];
    expect(await invoke('lila:takeRecovery')).toBeNull();
    expect(await readdir(state.userData)).not.toContain('recovery.lila');
    expect(await kept()).toEqual([]);
    expect(state.boxes).toHaveLength(1);
  });

  it('a readable copy the window cannot open (no diagram it can draw) is kept too', async () => {
    await leave(hotel);
    await launch();
    expect([...(await (async () => { state.answers = [0]; return invoke('lila:takeRecovery'); })()).bytes]).toEqual([...hotel]);
    await invoke('lila:setDirty', false); // What the web does when `activate` throws.
    await vi.waitFor(() => expect(state.boxes).toHaveLength(2));
    await invoke('lila:setDirty', false); // Already moved: nothing more to keep or to say.
    expect(await exists(join(state.userData, 'recovery-source.json'))).toBe(false);
    await settled();
    expect(state.boxes).toHaveLength(2);
    const [one] = await kept();
    expect(one!.bytes).toEqual([...hotel]);
    expect(one!.record).toEqual(record);
    const S = desktopStrings('en').copiaGuardada;
    expect(state.boxes.at(-1)).toMatchObject({ message: S.noAbierta, detail: S.guardada(join(one!.dir, 'recovery.lila')) });
  });

  it.each([
    ['another project', 'other', 1],
    ['the restored one', null, 0],
  ] as const)('the first autosave after Restore is of %s', async (_what, id, copies) => {
    const entries = unzipSync(hotel);
    const manifest = JSON.parse(strFromU8(entries['lila-project.json']!)) as object;
    const next = id === null ? hotel : zipSync({ ...entries, 'lila-project.json': strToU8(JSON.stringify({ ...manifest, id })) });
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    // The canvas refused the copy and said nothing; the user then edits what was on screen.
    await invoke('lila:setDirty', true);
    await invoke('lila:writeRecovery', next);
    expect(await readFile(file)).toEqual(Buffer.from(next));
    // Decided once: a later copy of yet another project is written as usual.
    if (id === null) await invoke('lila:writeRecovery', newer);
    expect((await kept()).map((c) => c.bytes)).toEqual(Array(copies).fill([...hotel]));
    expect(state.boxes).toHaveLength(1 + copies);
    await invoke('lila:setDirty', false); // Saved: nothing more is kept.
    await settled();
    expect(await kept()).toHaveLength(copies);
  });

  it('a save before the first autosave settles it: another project is then copied as usual', async () => {
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    await invoke('lila:setDirty', true);
    await invoke('lila:setDirty', false);
    await invoke('lila:setDirty', true);
    await invoke('lila:writeRecovery', newer);
    expect(await readFile(file)).toEqual(Buffer.from(newer));
    expect(state.boxes).toHaveLength(1);
  });

  it('a second clean document while the move fails does not delete the copy', async () => {
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    fails.keep = true;
    await invoke('lila:setDirty', false);
    await invoke('lila:setDirty', false);
    await settled();
    expect(await readFile(file)).toEqual(Buffer.from(hotel));
  });

  it('a record that cannot be copied keeps the copy where it is', async () => {
    await writeFile(file, newer);
    await symlink('recovery-source.json', join(state.userData, 'recovery-source.json'));
    await launch();
    await restoreAndFail();
    expect(await readFile(file)).toEqual(Buffer.from(newer));
    expect(await kept()).toEqual([]);
  });

  it('a record left behind after the move does not make the copy count as unmoved', async () => {
    await leave(newer);
    await launch();
    fails.record = true;
    await restoreAndFail();
    const [one] = await kept();
    expect(state.boxes.at(-1)).toMatchObject({ detail: desktopStrings('en').copiaGuardada.guardada(join(one!.dir, 'recovery.lila')) });
  });

  it('a window opened again reads the copy anew: what was held can then be discarded', async () => {
    await writeFile(join(state.userData, 'estado.json'), JSON.stringify({ version: 1, window: null, recents: [], ajustes: { interfaz: 'estudio' } }));
    await leave(newer);
    await launch();
    fails.keep = true;
    await restoreAndFail();
    await invoke('lila:setDirty', false);
    state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
    await vi.waitFor(() => expect(state.log).toContain('reload'));
    state.answers = [1];
    await invoke('lila:takeRecovery');
    expect(await exists(file)).toBe(false);
  });

  it('the first autosave does not write over a copy that was not opened and cannot be moved', async () => {
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    fails.keep = true;
    await invoke('lila:setDirty', true);
    await invoke('lila:writeRecovery', newer);
    expect(await readFile(file)).toEqual(Buffer.from(hotel));
  });

  it('a readable copy that opens is deleted by the save, as before', async () => {
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    await invoke('lila:setDirty', true); // Restored: it opens unsaved.
    await invoke('lila:setDirty', false); // Saved.
    await settled();
    expect(await kept()).toEqual([]);
    expect(state.boxes).toHaveLength(1);
  });

  it('a readable copy taken by a window that is reloaded is not taken for one that failed', async () => {
    await writeFile(join(state.userData, 'estado.json'), JSON.stringify({ version: 1, window: null, recents: [], ajustes: { interfaz: 'estudio' } }));
    await leave(hotel);
    await launch();
    state.answers = [0];
    await invoke('lila:takeRecovery');
    state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
    await vi.waitFor(() => expect(state.log).toContain('reload'));
    await invoke('lila:setDirty', false); // The new page's first, clean document.
    state.answers = [0];
    expect([...(await invoke('lila:takeRecovery')).bytes]).toEqual([...hotel]);
    expect(await kept()).toEqual([]);
  });

  it('when it cannot be moved it stays where it is: nothing writes over it or deletes it', async () => {
    const bytes = newer;
    await leave(bytes);
    await launch();
    fails.keep = true;
    expect(await restoreAndFail()).toBeNull();
    await invoke('lila:setDirty', false);
    await settled();
    expect(await readFile(file)).toEqual(Buffer.from(bytes));
    expect(await readFile(join(state.userData, 'recovery-source.json'), 'utf8')).toBe(`${JSON.stringify(record)}\n`);
    expect((await readdir(state.userData)).filter((n) => n.startsWith('recovery-kept-'))).toEqual([]);
    const S = desktopStrings('en').copiaGuardada;
    expect(state.boxes.at(-1)).toMatchObject({ message: S.masNueva(4), detail: S.enSuSitio(file) });
    // The next launch offers it again, and Discard still deletes it.
    await launch();
    state.answers = [1];
    await invoke('lila:takeRecovery');
    expect(await exists(file)).toBe(false);
  });

  it('a hung window whose copy stayed in place is asked about its changes: that copy is not them', async () => {
    await writeFile(join(state.userData, 'estado.json'), JSON.stringify({ version: 1, window: null, recents: [], ajustes: { interfaz: 'estudio' } }));
    await leave(newer);
    await launch();
    fails.keep = true;
    await restoreAndFail();
    state.hung = true;
    state.boxes = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
    await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); expect(state.boxes).toHaveLength(1); });
    expect(state.log).toEqual([]);
  });

  it('a copy that cannot be read from disk is not taken for damaged: it is left alone', async () => {
    await symlink('recovery.lila', file); // ELOOP on read; `rm` would take the link away.
    await launch();
    await invoke('lila:setDirty', false); // The page's first document.
    expect(await invoke('lila:takeRecovery')).toBeNull();
    await settled();
    await invoke('lila:setDirty', false);
    await settled();
    expect((await lstat(file)).isSymbolicLink()).toBe(true);
    const S = desktopStrings('en').copiaGuardada;
    expect(state.boxes).toEqual([expect.objectContaining({ message: S.sinLeer, detail: S.enSuSitio(file) })]);
    expect(await invoke('lila:takeRecovery')).toBeNull();
    expect(state.boxes).toHaveLength(1);
  });

  it('a leftover temporary file that cannot be removed does not make the copy unreadable', async () => {
    await mkdir(join(state.userData, 'recovery.lila.tmp-1'));
    await launch();
    expect(await invoke('lila:takeRecovery')).toBeNull();
    expect(state.boxes).toEqual([]);
  });
});
