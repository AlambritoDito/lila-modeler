/**
 * #1271: an autosave copy that cannot be read is never deleted by Restore. The handlers of `main.ts`
 * on real files, over a stand-in for `electron`; the renderer is played by the calls it makes.
 */
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decodeLila, encodeLila } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsHotel } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { hotelWith, TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { cardEntry, RELEASED, versionsHotelLila } from '../../../packages/engine/test/project/fixtures/versions-hotel.js';
import { createStaging } from './attachments.js';
import { projectHash } from './keptEntries.js';
import { writeRecoveryCopy } from './recovery.js';
import { desktopStrings } from './strings/index.js';

const fails = vi.hoisted(() => ({ keep: false, record: false, after: false, lacks: false }));
/** The source of the copy is slow: `realpath` of a `slow.lila` waits for `answer`. */
const slow = vi.hoisted(() => ({ asked: false, answer: () => {} }));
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
  const realpath = (async (at: string) => {
    if (String(at).endsWith('slow.lila')) await new Promise<void>((resolve) => { slow.asked = true; slow.answer = resolve; });
    return real.realpath(at);
  }) as typeof real.realpath;
  return { ...real, default: { ...real, rename, rm, realpath }, rename, rm, realpath };
});
vi.mock('./recovery.js', async (original) => {
  const real = await original<typeof import('./recovery.js')>();
  const missingAttachments: typeof real.missingAttachments = (...args) => {
    if (fails.lacks) throw new Error('unexpected');
    return real.missingAttachments(...args);
  };
  return { ...real, missingAttachments };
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
    destroyed: false,
    /** While pending, the message about a copy that may have opened is still on screen. */
    reading: undefined as Promise<void> | undefined,
    /** The «close» listeners of the window. */
    closing: [] as ((event: { preventDefault(): void }) => void)[],
    log: [] as string[],
    answers: [] as number[],
    /** Every native message box, in order. */
    boxes: [] as { message: string; detail?: string }[],
  };
  const nothing = () => {};
  class BrowserWindow {
    gone = nothing as () => void;
    webContents = {
      mainFrame: state.frame, on: nothing, send: (channel: string) => { state.log.push(channel); }, setWindowOpenHandler: nothing,
      executeJavaScript: () => (state.hung ? new Promise(nothing) : Promise.resolve(0)),
      once: (_event: string, listener: () => void) => { this.gone = listener; },
      forcefullyCrashRenderer: () => { state.log.push('crash'); setImmediate(() => this.gone()); },
      reload: () => { state.log.push('reload'); },
    };
    on = (name: string, listener: (event: { preventDefault(): void }) => void) => { if (name === 'close') state.closing.push(listener); };
    close = () => { state.log.push('close'); };
    getBounds = () => ({ x: 0, y: 0, width: 1, height: 1 });
    isDestroyed = () => state.destroyed;
    isMinimized = () => false;
    focus = nothing;
    loadURL = async () => { state.loaded = true; };
  }
  const module = {
    app: {
      getAppPath: () => state.userData, getPath: () => state.userData, getLocale: () => state.locale, getVersion: () => '0',
      isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {},
      on: (name: string, listener: (...args: unknown[]) => void) => { state.app.set(name, listener); },
      quit: () => { state.log.push('quit'); },
    },
    BrowserWindow,
    dialog: {
      showMessageBox: async (_win: unknown, options: { message: string; detail?: string }) => {
        state.boxes.push(options);
        if (options.message.startsWith('Lila Modeler cannot tell')) await state.reading;
        return { response: state.answers.shift() ?? 2 };
      },
    },
    ipcMain: {
      handle: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
      on: (channel: string, handler: never) => { state.handlers.set(channel, handler); },
      removeListener: (channel: string) => { state.handlers.delete(channel); },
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
  state.closing = [];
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
  state.destroyed = false;
  state.reading = undefined;
  slow.asked = false;
  state.log = [];
  state.answers = [];
  fails.keep = false;
  fails.record = false;
  fails.after = false;
  fails.lacks = false;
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
    expect(state.boxes[1]!.message).toBe(desktopStrings('en').copiaGuardada.sinConfirmar);
    expect((await kept()).map((c) => c.bytes)).toEqual([[...lacking]]);
  });

  it('a copy that is gone when it is to be moved is not said to stay, and autosave goes on', async () => {
    await leave(newer);
    await launch();
    await rm(file); // Deleted by hand while the offer was open.
    expect(await restoreAndFail()).toBeNull();
    const S = desktopStrings('en').copiaGuardada;
    expect(state.boxes.slice(1)).toEqual([expect.objectContaining({ message: S.masNueva(4), detail: S.yaNoEsta(file) })]);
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

  it('the window closes with the offer open: the copy is where it was, for the next launch', async () => {
    await leave(newer);
    await launch();
    state.answers = [0]; // What a dialog closed with its window answers (`cancelId`).
    state.destroyed = true;
    expect(await invoke('lila:takeRecovery')).toBeNull();
    expect(await readFile(file)).toEqual(Buffer.from(newer));
    expect(await kept()).toEqual([]);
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

/**
 * Restore waits for a slow source and the user edits the sample diagram meanwhile, so the document is
 * unsaved before the copy arrives. `line`: with the change proposed for the web, which reports the
 * outcome of opening the copy (`setDirty(true)`, or `setDirty(false)` and what is on screen).
 */
describe.each([['the web of today', false], ['the web that reports whether the copy opened', true]])('edited while Restore waits, with %s (#1271)', (_web, line) => {
  const sample = ((): Uint8Array => {
    const entries = unzipSync(hotel);
    const manifest = JSON.parse(strFromU8(entries['lila-project.json']!)) as object;
    return zipSync({ ...entries, 'lila-project.json': strToU8(JSON.stringify({ ...manifest, id: 'sample' })) });
  })();
  const doc = (bytes: Uint8Array): object => { const { catalog: _c, ...document } = decodeLila(bytes); return document; };
  const S = desktopStrings('en').copiaGuardada;
  const own = { version: 1, project: projectHash(decodeLila(hotel).id) } as const;
  let dir: string;

  /** Restore is answered, its source is being read and the sample is edited; `while waiting` runs before the answer. */
  async function restore(whileWaiting: () => Promise<unknown> = async () => {}): Promise<any> {
    dir = join(state.userData, 'repo');
    vi.stubEnv('LILA_E2E_FOLDER', dir);
    await writeFile(join(state.userData, 'estado.json'), JSON.stringify({ version: 1, window: null, recents: [], ajustes: { interfaz: 'estudio' } }));
    await writeRecoveryCopy(file, hotel, { ...own, source: join(state.userData, 'slow.lila') });
    await launch();
    await invoke('lila:chooseFolder');
    await invoke('lila:setDirty', false); // The page's first document.
    state.answers = [0];
    const taking = invoke('lila:takeRecovery');
    await vi.waitFor(() => expect(slow.asked).toBe(true));
    await invoke('lila:setDirty', true);
    await whileWaiting();
    expect(await where(hotel)).toHaveLength(1); // Whatever happened, the copy is somewhere, once.
    slow.answer();
    return taking;
  }
  /** Where `bytes` is a recovery copy: `file`, or a kept one. */
  async function where(bytes: Uint8Array): Promise<string[]> {
    const all = [file, ...(await kept()).map((c) => join(c.dir, 'recovery.lila'))];
    const held = await Promise.all(all.map((at) => readFile(at).then((b) => b.equals(Buffer.from(bytes)), () => false)));
    return all.filter((_, i) => held[i]);
  }
  const save = (bytes: Uint8Array, options = {}): Promise<unknown> => invoke('lila:writeProject', dir, doc(bytes), options);
  /** What the web reports once it has drawn the copy. */
  const opens = async (): Promise<void> => { if (line) await invoke('lila:setDirty', true); };
  /** What it reports when it could not: today, nothing if the canvas refused without an error. */
  const refuses = async (silently = false): Promise<void> => {
    if (line || !silently) await invoke('lila:setDirty', false);
    if (line) await invoke('lila:setDirty', true); // The sample is still unsaved.
  };
  const messages = (): string[] => state.boxes.filter((b) => Object.values(S).includes(b.message as never)).map((b) => b.message);
  const lost = (): number => state.boxes.filter((b) => b.message.includes('slow.lila')).length;
  /** Quit (or close) and answer `answer`; ends when the app goes on quitting. */
  async function leave(how: 'quit' | 'close', answer: number): Promise<void> {
    state.answers = [answer];
    const event = { preventDefault: vi.fn() };
    if (how === 'quit') state.app.get('before-quit')!(event); else for (const listener of state.closing) listener(event);
    expect(event.preventDefault).toHaveBeenCalled();
  }

  it.each(['autosave', 'save', 'save as', 'cancelled save, then autosave'])('the copy opens; first, %s', async (first) => {
    await restore();
    await opens();
    if (first === 'save' || first === 'save as') {
      await save(hotel, first === 'save as' ? { saveAs: true } : {});
      await invoke('lila:setDirty', false);
      await vi.waitFor(async () => expect(await exists(file)).toBe(false));
      await invoke('lila:setDirty', true);
    }
    await invoke('lila:writeRecovery', hotel);
    expect(await exists(file)).toBe(true); // Autosave is on.
    expect([lost(), messages(), await kept()]).toEqual([1, [], []]);
  });

  it('the copy opens; first, quit and Save', async () => {
    await restore();
    await opens();
    await leave('quit', 0);
    await vi.waitFor(() => expect(state.log).toContain('lila:close-requested'));
    await save(hotel);
    await invoke('lila:setDirty', false);
    await invoke('lila:close-response', { saved: 'saved' });
    await vi.waitFor(() => expect(state.log).toContain('quit'));
    expect([lost(), messages(), await kept(), await exists(file)]).toEqual([1, [], [], false]);
  });

  it.each(['quit', 'close', 'new'] as const)('the copy opens; first, %s and Discard: kept, and only what is known is said', async (how) => {
    await restore();
    await opens();
    if (how === 'new') await invoke('lila:setDirty', false); // «New», and Discard in the page's own question.
    else {
      let read = (): void => {};
      state.reading = new Promise((resolve) => { read = resolve; });
      await leave(how, 1);
      await vi.waitFor(async () => expect(await exists(file)).toBe(false));
      await new Promise((r) => setTimeout(r, 50));
      expect(state.log.includes(how)).toBe(line); // The window waits until the message is read.
      read();
      await vi.waitFor(() => expect(state.log).toContain(how));
    }
    await vi.waitFor(async () => expect(await exists(file)).toBe(false));
    // Told that it opened, the desktop deletes what the user discards, as it always did.
    expect(messages()).toEqual(line ? [] : [S.sinConfirmar]);
    expect((await kept()).map((c) => c.bytes)).toEqual(line ? [] : [[...hotel]]);
  });

  it('the app is killed after the copy opens: it is offered again', async () => {
    await restore();
    await opens();
    await launch();
    state.answers = [0];
    const again = invoke('lila:takeRecovery');
    await vi.waitFor(() => { slow.answer(); expect(state.boxes.length).toBeGreaterThan(0); });
    slow.answer();
    expect([...(await again).bytes]).toEqual([...hotel]);
  });

  it.each([
    ['with an error', false, 'autosaved'],
    ['with an error', false, 'saved'],
    ['without one', true, 'autosaved'],
    ['without one', true, 'saved'],
  ] as const)('the window refuses the copy %s (%s); the sample is then %s', async (_how, silently, next) => {
    await restore();
    await refuses(silently);
    if (next === 'autosaved') {
      await vi.waitFor(async () => {
        await invoke('lila:writeRecovery', sample);
        // Today a refusal with an error leaves the edited sample reported as clean, and so not copied.
        expect(await exists(file)).toBe(line || silently);
      });
    } else {
      await save(sample);
      await invoke('lila:setDirty', false);
    }
    await vi.waitFor(async () => expect((await kept()).map((c) => c.bytes)).toEqual([[...hotel]]));
    expect(messages()).toEqual([S.sinConfirmar]);
    expect(lost()).toBe(0);
  });

  it.each(['autosaved', 'saved'])('the sample is %s while Restore waits, and the window refuses the copy', async (what) => {
    await restore(async () => {
      await invoke('lila:writeRecovery', sample);
      if (what === 'autosaved') return;
      await save(sample);
      await invoke('lila:setDirty', false);
    });
    await refuses();
    await vi.waitFor(async () => expect(await kept()).toHaveLength(1));
    const [one] = await kept();
    // The copy itself, not the sample that was on screen.
    expect(one!.bytes).toEqual([...hotel]);
    expect(messages()).toEqual([S.enEspera]); // Said while it waited, and not again.
    await invoke('lila:setDirty', true);
    await invoke('lila:writeRecovery', sample);
    expect([...await readFile(file)]).toEqual([...sample]); // Autosave is on again.
  });

  it.each(['quit', 'close'] as const)('%s and Discard while Restore waits: the copy is offered at the next launch', async (how) => {
    await restore(async () => {
      await leave(how, 1);
      await vi.waitFor(() => expect(state.log).toContain(how));
      state.destroyed = true;
    });
    state.destroyed = false;
    await launch();
    state.answers = [1];
    await invoke('lila:takeRecovery');
    expect(state.boxes).toHaveLength(1);
    expect(await kept()).toEqual([]);
  });

  it('a second request while Restore waits gets nothing and changes nothing', async () => {
    const reply = await restore(async () => { expect(await invoke('lila:takeRecovery')).toBeNull(); });
    expect([...reply.bytes]).toEqual([...hotel]);
    expect(state.boxes).toHaveLength(1);
  });

  it('an unexpected failure while the source is read keeps the copy, and autosave goes on', async () => {
    fails.lacks = true;
    expect(await restore()).toBeNull();
    expect((await kept()).map((c) => c.bytes)).toEqual([[...hotel]]);
    expect(messages()).toEqual([S.noAbierta]);
    await invoke('lila:writeRecovery', sample);
    expect([...await readFile(file)]).toEqual([...sample]);
  });

  it.each([false, true])('opened again in Classic while Restore waits (hung: %s): the new page is offered the copy, not the old one', async (hung) => {
    const reply = await restore(async () => {
      state.hung = hung;
      state.answers = [1]; // The edited sample is in no copy, so it is asked about: Discard.
      if (hung) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
      await vi.waitFor(async () => { if (hung) await vi.advanceTimersByTimeAsync(1000); expect(state.log).toContain('reload'); }, 10_000);
      vi.useRealTimers();
      expect(state.boxes).toHaveLength(2); // The offer and that question.
    });
    expect(reply).toBeNull();
    await invoke('lila:setDirty', false); // The new page's first document.
    state.answers = [0];
    slow.asked = false;
    const again = invoke('lila:takeRecovery');
    await vi.waitFor(() => expect(slow.asked).toBe(true));
    slow.answer();
    expect([...(await again).bytes]).toEqual([...hotel]);
    expect(await kept()).toEqual([]);
  });

  describe('another project is autosaved while Restore waits', () => {
    /** Autosaved twice: the first moves the copy aside and says it, the second only writes. */
    const twice = async (): Promise<void> => {
      await invoke('lila:writeRecovery', newerSample);
      await invoke('lila:writeRecovery', sample);
    };
    const newerSample = zipSync({ ...unzipSync(sample), 'extra.txt': strToU8('an earlier autosave') });
    const said = async (): Promise<void> => {
      const [one, ...more] = await kept();
      expect(more).toEqual([]);
      expect(one).toMatchObject({ bytes: [...hotel], record: { ...own, source: join(state.userData, 'slow.lila') } });
      expect(state.boxes.filter((b) => b.message === S.enEspera)).toEqual([expect.objectContaining({ detail: S.guardada(join(one!.dir, 'recovery.lila')) })]);
      expect(messages()).toHaveLength(1);
    };
    const offered = async (): Promise<number[] | null> => {
      await launch();
      state.answers = [0];
      const reply = await invoke('lila:takeRecovery');
      return reply === null ? null : [...reply.bytes];
    };

    it.each(['autosave', 'discard', 'new', 'kill'])('and the copy opens; first, %s', async (first) => {
      const reply = await restore(async () => {
        await twice();
        expect([...await readFile(file)]).toEqual([...sample]);
        await said();
      });
      expect([...reply.bytes]).toEqual([...hotel]);
      await opens();
      if (first === 'autosave') {
        await invoke('lila:writeRecovery', hotel);
        expect([...await readFile(file)]).toEqual([...hotel]);
      } else if (first === 'discard') {
        await leave('quit', 1);
        await vi.waitFor(() => expect(state.log).toContain('quit'));
        expect(await exists(file)).toBe(false);
      } else if (first === 'new') {
        await invoke('lila:setDirty', false); // «New», and Discard in the page's own question.
        await new Promise((r) => setTimeout(r, 50));
        // Not told that the copy opened, the desktop takes it for a refusal and leaves the autosave.
        expect(await exists(file)).toBe(!line);
      }
      expect(lost()).toBe(line || first === 'autosave' ? 1 : 0);
      await said();
      if (first === 'kill') expect(await offered()).toEqual([...sample]);
      expect(await where(hotel)).toHaveLength(first === 'autosave' ? 2 : 1);
    });

    it.each([['with an error', false], ['without one', true]] as const)('and the window refuses the copy %s', async (_how, silently) => {
      await restore(twice);
      await refuses(silently);
      await new Promise((r) => setTimeout(r, 50));
      expect([...await readFile(file)]).toEqual([...sample]); // Still on screen and unsaved.
      if (!line && !silently) await invoke('lila:setDirty', true); // Edited again, after it was reported as clean.
      await invoke('lila:writeRecovery', newerSample);
      expect([...await readFile(file)]).toEqual([...newerSample]);
      await save(sample);
      await invoke('lila:setDirty', false); // The page says it twice after a save.
      await invoke('lila:setDirty', false);
      await vi.waitFor(async () => expect(await exists(file)).toBe(false));
      await said();
      expect(lost()).toBe(0);
    });

    it.each(['kill', 'quit'])('%s before Restore answers: the autosave is offered next, or nothing after Discard', async (how) => {
      await restore(async () => {
        await twice();
        if (how === 'quit') {
          await leave('quit', 1);
          await vi.waitFor(() => expect(state.log).toContain('quit'));
        }
        state.destroyed = true;
      });
      state.destroyed = false;
      await said();
      expect(await offered()).toEqual(how === 'kill' ? [...sample] : null);
      expect(await where(hotel)).toHaveLength(1);
    });

    it('and the copy cannot be moved: it stays, and autosave is said to be off, once', async () => {
      fails.keep = true;
      const reply = await restore(async () => {
        await twice();
        expect(await where(hotel)).toEqual([file]);
      });
      expect([...reply.bytes]).toEqual([...hotel]);
      await opens();
      await invoke('lila:writeRecovery', hotel);
      expect(state.boxes.filter((b) => b.message === S.enEspera)).toEqual([expect.objectContaining({ detail: S.enSuSitio(file) })]);
      expect([messages(), lost()]).toEqual([[S.enEspera], 1]);
      await save(hotel);
      await invoke('lila:setDirty', false);
      await settled();
      expect(await where(hotel)).toEqual([file]);
    });

    it('and the copy was deleted by hand: the autosave is written all the same', async () => {
      await restore(async () => {
        await rm(file);
        await twice();
        expect([...await readFile(file)]).toEqual([...sample]);
        expect(state.boxes.at(-1)).toMatchObject({ message: S.enEspera, detail: S.yaNoEsta(file) });
        await writeFile(file, hotel); // For the check of `restore`.
      });
    });

    it('and the reading of the source fails: the autosave is not taken for the copy', async () => {
      fails.lacks = true;
      expect(await restore(twice)).toBeNull();
      expect([...await readFile(file)]).toEqual([...sample]);
      await said();
    });

    it('and the window is opened again in Classic: it is offered the autosave', async () => {
      const reply = await restore(async () => {
        await twice();
        state.hung = true;
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        state.app.get('second-instance')!({}, ['lila', '--interfaz=clasica']);
        await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); expect(state.log).toContain('reload'); }, 10_000);
        vi.useRealTimers();
      });
      expect(reply).toBeNull();
      await invoke('lila:setDirty', false);
      state.answers = [0];
      expect([...(await invoke('lila:takeRecovery')).bytes]).toEqual([...sample]);
      await said();
    });

    it('the staged attachments of both projects outlive the sweeps', async () => {
      const staged = ['a-third', 'sample'].map((id) => join(state.userData, 'attachments', projectHash(id)));
      staged.push(join(state.userData, 'attachments', own.project));
      const there = (): Promise<boolean[]> => Promise.all(staged.map(exists));
      await restore(async () => {
        await twice();
        for (const at of staged) await mkdir(at, { recursive: true });
        // The save of a third project closes the folders of the others, but for those of a copy.
        await invoke('lila:writeProject', dir, { ...doc(hotel), id: 'a-fourth' }, {});
        await vi.waitFor(async () => expect(await there()).toEqual([false, true, true]));
      });
      await launch();
      expect(await there()).toEqual([false, true, true]);
    });
  });
});

it('an autosave before the offer is answered does not touch the copy (#1271)', async () => {
  await leave(hotel);
  await launch();
  await invoke('lila:setDirty', true);
  await invoke('lila:writeRecovery', newer);
  expect(await readFile(file)).toEqual(Buffer.from(hotel));
  expect(await kept()).toEqual([]);
});

it('Restore answers the versions of the source that the copy lacks (#1234)', async () => {
  const source = join(state.userData, 'source.lila');
  await writeFile(source, await versionsHotelLila());
  const document = decodeLila(await versionsHotelLila());
  const bytes = encodeLila({ ...document, versions: document.versions!.filter((card) => card.id !== RELEASED) });
  expect(Object.keys(unzipSync(bytes))).not.toContain(cardEntry(RELEASED));
  await writeRecoveryCopy(file, bytes, { version: 1, project: projectHash(document.id), source });
  await launch();
  state.answers = [0];
  const reply = await invoke('lila:takeRecovery');
  expect(reply.versions.map((card: { id: string }) => card.id)).toEqual([RELEASED]);
  expect([...reply.bytes]).toEqual([...bytes]);
});

it('Restore answers the measurements of a file repaired since the crash (#1191)', async () => {
  const source = join(state.userData, 'source.lila');
  await writeFile(source, await hotelWith({ [TIME_ENTRY]: TIME }));
  const document = decodeLila(await hotelWith({}));
  await writeRecoveryCopy(file, encodeLila(document), { version: 1, project: projectHash(document.id), source, unreadable: [TIME_ENTRY] });
  await launch();
  state.answers = [0];
  const reply = await invoke('lila:takeRecovery');
  expect(reply.measurements.map((one: { id: string }) => `${one.id}.json`)).toEqual([TIME_ENTRY.split('/').at(-1)]);
});
