/**
 * The wiring of attachments in `main.ts` (#938), loaded with a stand-in for `electron`: the real IPC
 * handlers, launch and quit, over real files. What the stand-in cannot show (the native dialog, a
 * real window closing) is left to the run of the built app.
 */
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { encodeLila, processesOf } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsHotel, attachmentsHotelEntries } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { hotelWith, TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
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
    sent: [] as unknown[][],
    opened: [] as string[],
    /** The texts of each native question, and the button of the next ones. */
    asked: [] as string[],
    answers: [] as number[],
  };
  const nothing = () => {};
  class BrowserWindow {
    webContents = {
      mainFrame: state.frame, on: nothing, send: (...message: unknown[]) => { state.sent.push(message); }, setWindowOpenHandler: nothing,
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
    dialog: {
      showMessageBox: async (_win: unknown, { message, detail }: { message: string; detail?: string }) => {
        state.asked.push(`${message} ${detail ?? ''}`);
        return { response: state.answers.shift() ?? 1 };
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
    shell: { openPath: async (file: string) => { state.opened.push(file); return ''; } },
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

describe('saves with attachments in main.ts (#948)', () => {
  const FILE = `attachments/${createHash('sha256').update('%PDF-1.4 now\n').digest('hex')}.pdf`;
  const container = async (form: string): Promise<string> => {
    const folder = await repository('a', 'a');
    if (form === 'folder') return folder;
    const lila = join(tmp, 'a.lila');
    await writeFile(lila, zipSync({ ...attachmentsHotelEntries(), 'lila-project.json': new Uint8Array(await readFile(join(folder, 'lila-project.json'))) }));
    return lila;
  };
  /** The catalog of `reply` with `attachment` in the document `id`, or without one. */
  const catalog = (reply: { catalog: Record<string, unknown>[] }, id: string, attachment?: object) => ({
    catalog: reply.catalog.map(({ attachment: old, ...object }) =>
      (object['id'] !== id ? { ...object, ...(old === undefined ? {} : { attachment: old }) } : { ...object, ...(attachment ? { attachment } : {}) })),
  });
  // Of this test's project: the watcher of an earlier one still sees its folder deleted.
  const reloads = () => state.sent.filter(([channel, dir]) => channel === 'lila:reload' && String(dir).startsWith(tmp)).length;
  // Longer than the watcher waits (`RELOAD_DEBOUNCE_MS`).
  const settled = () => new Promise((resolve) => setTimeout(resolve, 600));
  beforeEach(async () => {
    state.sent = [];
    await writeFile(join(tmp, 'a.pdf'), '%PDF-1.4 now\n');
  });

  it.each(['.lila', 'folder'])('%s: answers the report and the entries after the save, and never offers its own reload', async (form) => {
    await launch();
    const dir = await container(form);
    const reply = await invoke('lila:openRecent', dir);
    const ref = await stage('a', dir);
    const attached = catalog(reply, ID, ref);
    const written = await save(dir, reply, attached);
    expect(written.attachmentsWritten).toEqual([FILE]);
    expect(written.attachments).toContainEqual({ file: FILE, size: 13 });
    const removed = await save(dir, reply, catalog(reply, ID));
    expect(removed.attachmentsRemoved).toEqual([FILE]);
    expect(removed.attachments).not.toContainEqual({ file: FILE, size: 13 });
    // The staging folder of the repository being saved stays.
    expect(await readFile(join(root, projectHash('a'), FILE), 'utf8')).toBe('%PDF-1.4 now\n');
    await save(dir, reply, attached);
    await settled();
    expect(reloads()).toBe(0);
    if (form === 'folder') {
      await rm(join(dir, FILE));
      await vi.waitFor(() => expect(reloads()).toBe(1), 3000);
    } else {
      await writeFile(dir, attachmentsHotel());
      await vi.waitFor(() => expect(reloads()).toBe(1), 3000);
    }
  });

  it('a folder only opened: an entry removed outside offers the reload, a chmod does not', async () => {
    await launch();
    const dir = await container('folder');
    await invoke('lila:openRecent', dir);
    const [entry] = (await readdir(join(dir, 'attachments'))).filter((name) => name.endsWith('.txt') && name.length > 64);
    await chmod(join(dir, 'attachments', entry!), 0o600);
    await settled();
    expect(reloads()).toBe(0);
    await rm(join(dir, 'attachments', entry!));
    await vi.waitFor(() => expect(reloads()).toBe(1), 3000);
  });

  it('refuses over a staged file that is gone, in the language of the app, and accepts only a boolean `prune`', async () => {
    await launch();
    const dir = await container('folder');
    const reply = await invoke('lila:openRecent', dir);
    const ref = await stage('a', dir);
    await rm(join(root, projectHash('a'), FILE));
    await expect(save(dir, reply, catalog(reply, ID, ref))).rejects.toThrow(/^E-ADJUNTO \(unreadable\): The attached file "a\.pdf" .*"document-x9d2k7m4q1wa"/);
    await expect(save(dir, reply, {}, { prune: 'yes' })).rejects.toThrow('E-ARGUMENTO');
    expect((await save(dir, reply, {}, { prune: true })).attachmentsRemoved).toHaveLength(1);
  });

  it('a restored copy answers the entries of its source and of the staging folder, and names what is missing', async () => {
    const log = join(tmp, 'log.jsonl');
    vi.stubEnv('LILA_E2E_LOG', log);
    vi.stubEnv('LILA_E2E_RECOVERY', 'restore');
    const dir = await container('folder');
    await mkdir(join(root, projectHash('a'), 'attachments'), { recursive: true });
    await writeFile(join(root, projectHash('a'), FILE), '%PDF-1.4 now\n');
    const recovery = join(state.userData, 'recovery.lila');
    const bytes = zipSync({ ...attachmentsHotelEntries(), 'lila-project.json': new Uint8Array(await readFile(join(dir, 'lila-project.json'))) });
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash('a'), source: dir });
    await launch();
    const taken = await invoke('lila:takeRecovery');
    expect(taken.attachments).toHaveLength(9);
    expect(taken.attachments).toContainEqual({ file: FILE, size: 13 });
    const [entry] = (await readFile(log, 'utf8')).split('\n').filter((line) => line.includes('recoverySource'));
    expect(entry).toContain('These attached files are not included: \\"x.pdf\\".');
  });

  it('a discarded recovery leaves its staging folder to the next launch, which removes it', async () => {
    const recovery = join(state.userData, 'recovery.lila');
    await mkdir(join(root, projectHash('a')), { recursive: true });
    await writeRecoveryCopy(recovery, attachmentsHotel(), { version: 1, project: projectHash('a'), source: null });
    vi.stubEnv('LILA_E2E_RECOVERY', 'discard');
    await launch();
    expect(await folders()).toEqual(hashes('a'));
    expect(await invoke('lila:takeRecovery')).toBeNull();
    await launch();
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

describe('open, export and read an attachment in main.ts (#939)', () => {
  const PDF = createHash('sha256').update('%PDF-1.4 qa synthetic\n').digest('hex');
  const log = async (event: string) => (await readFile(join(tmp, 'log.jsonl'), 'utf8')).trim().split('\n')
    .map((line) => JSON.parse(line) as Record<string, any>).filter((line) => line['event'] === event);
  const quit = async () => {
    const quits = state.quits;
    state.events.get('will-quit')!({ preventDefault: () => {} });
    await vi.waitFor(() => expect(state.quits).toBe(quits + 1));
  };
  const temporary = async () => (await readdir(state.userData)).filter((name) => name.startsWith('lila-open'));
  beforeEach(() => {
    state.opened = [];
    vi.stubEnv('LILA_E2E_LOG', join(tmp, 'log.jsonl'));
  });

  it('opens with the system, or only logs the path with the seam; the copies go at quit or at the next launch', async () => {
    await launch();
    const dir = await repository('a', 'a');
    await invoke('lila:openRecent', dir);
    const target = { project: 'a', dir, id: ID, sha256: PDF };
    await invoke('lila:openAttachment', target);
    expect(state.opened).toEqual([(await log('openAttachment'))[0]!['path']]);
    expect((await lstat(state.opened[0]!)).isFile()).toBe(true);
    await quit();
    expect(await temporary()).toEqual([]);

    vi.stubEnv('LILA_E2E_OPEN_ATTACHMENT', 'log');
    await launch();
    await invoke('lila:openRecent', dir);
    // Nothing the renderer sends turns the seam on or off, or reaches the path.
    await invoke('lila:openAttachment', { ...target, openAttachment: 'open', path: '/etc/passwd' });
    expect(state.opened).toHaveLength(1);
    expect((await log('openAttachment'))[1]!['path']).toMatch(/Check-in form\.pdf$/);
    expect(await temporary()).toHaveLength(1);
    // A crash: no quit.
    await launch();
    expect(await temporary()).toEqual([]);
  });

  it('a quit that is cancelled changes nothing; one during an open or an export leaves nothing', async () => {
    const chosen = join(tmp, 'out.pdf');
    vi.stubEnv('LILA_E2E_EXPORT_FILE', chosen);
    vi.stubEnv('LILA_E2E_CLOSE', 'cancel');
    const dir = await repository('a', 'a');
    const big = new Uint8Array(48 * 1024 * 1024).fill(5);
    const sha256 = createHash('sha256').update(big).digest('hex');
    const file = `attachments/${sha256}.pdf`;
    await writeFile(join(dir, file), big);
    await writeFile(join(dir, 'catalog/document/big.json'), JSON.stringify({
      type: 'document', id: 'big', name: 'Big', revision: 1, attachment: { file, name: 'Big.pdf', mediaType: 'application/pdf', size: big.length, sha256 },
    }));
    const target = { project: 'a', dir, id: ID, sha256: PDF };
    for (const [channel, started] of [
      ['lila:openAttachment', async () => (await temporary()).length > 0],
      ['lila:exportAttachment', async () => (await readdir(tmp)).some((name) => name.startsWith('.lila-export'))],
    ] as const) {
      await launch();
      await invoke('lila:openRecent', dir);
      await invoke('lila:setDirty', true);
      const prevented = vi.fn();
      state.events.get('before-quit')!({ preventDefault: prevented });
      expect(prevented).toHaveBeenCalled();
      await vi.waitFor(async () => expect((await log('closeRequested')).at(-1)).toMatchObject({ decision: 'stay' }));
      await invoke('lila:openAttachment', target);
      expect(await invoke('lila:exportAttachment', target)).toEqual({ path: chosen, marked: true });
      expect(createHash('sha256').update(await readFile(state.opened.at(-1)!)).digest('hex')).toBe(PDF);
      await rm(join(state.opened.at(-1)!, '../..'), { recursive: true });
      const handed = state.opened.length;

      const running = invoke(channel, { ...target, id: 'big', sha256 }).then(() => 'done', (error: Error) => error.message);
      while (!(await started())) await new Promise((resolve) => setImmediate(resolve));
      await quit();
      expect(await running, channel).toContain('(ABORT_ERR)');
      expect(await temporary()).toEqual([]);
      expect((await readdir(tmp)).filter((name) => name.startsWith('.lila-export'))).toEqual([]);
      expect(createHash('sha256').update(await readFile(chosen)).digest('hex')).toBe(PDF);
      expect(state.opened).toHaveLength(handed);
    }
  });

  it('exports where the seam says, reads bytes, and the three channels have the sender guard', async () => {
    const chosen = join(tmp, 'out.pdf');
    vi.stubEnv('LILA_E2E_EXPORT_FILE', chosen);
    await launch();
    const dir = await repository('a', 'a');
    await invoke('lila:openRecent', dir);
    const target = { project: 'a', dir, id: ID, sha256: PDF };
    expect(await invoke('lila:exportAttachment', target)).toEqual({ path: chosen, marked: true });
    expect(createHash('sha256').update(await readFile(chosen)).digest('hex')).toBe(PDF);
    expect((await log('exportAttachment'))[0]).toMatchObject({ proposed: 'Check-in form.pdf' });
    await expect(invoke('lila:readAttachment', target)).rejects.toThrow('E-ADJUNTO (not-openable)');
    for (const channel of ['lila:openAttachment', 'lila:exportAttachment', 'lila:readAttachment']) {
      expect(() => state.handlers.get(channel)!({ senderFrame: { url: state.frame.url } }, target), channel).toThrow('E-ORIGEN');
      await expect(invoke(channel, { ...target, dir: tmp }), channel).rejects.toThrow('E-NO-AUTORIZADO');
    }
  });

  it('with the mark made to fail, opens nothing and exports with `marked: false`', async () => {
    vi.stubEnv('LILA_E2E_MARK', 'fail');
    vi.stubEnv('LILA_E2E_EXPORT_FILE', join(tmp, 'out.pdf'));
    await launch();
    const dir = await repository('a', 'a');
    await invoke('lila:openRecent', dir);
    const target = { project: 'a', dir, id: ID, sha256: PDF };
    await expect(invoke('lila:openAttachment', target)).rejects.toThrow('E-ADJUNTO (not-marked)');
    expect(state.opened).toEqual([]);
    expect(await invoke('lila:exportAttachment', target)).toMatchObject({ marked: false });
  });
});

describe('a damaged measurement file in main.ts (#1191)', () => {
  const KPI = TIME_ENTRY.split('/').at(-1)!.replace('.json', '');
  let dir: string;
  const setTime = (text: string) => writeFile(join(dir, TIME_ENTRY), text);
  const timeIn = async (lila: string) => Buffer.from(unzipSync(new Uint8Array(await readFile(lila)))[TIME_ENTRY] ?? []).toString();
  const documentOf = ({ problems: _p, loose: _l, attachments: _a, occupiedSlugs: _o, ...document }: Record<string, any>) => document;
  /** Opens the folder with `text` in the file, and leaves the recovery copy a crash leaves. */
  async function crashWith(text: string): Promise<void> {
    dir = join(tmp, 'hotel');
    for (const [file, bytes] of Object.entries(unzipSync(await hotelWith({ [TIME_ENTRY]: text })))) {
      await mkdir(join(dir, file, '..'), { recursive: true });
      await writeFile(join(dir, file), bytes);
    }
    await launch();
    const document = documentOf(await invoke('lila:openRecent', dir));
    await invoke('lila:setDirty', true);
    await invoke('lila:writeRecovery', encodeLila(document as never));
  }
  /** The next launch, with «Restore»: what the window gets, and its document. */
  async function restore() {
    vi.stubEnv('LILA_E2E_RECOVERY', 'restore');
    await launch();
    const reply = await invoke('lila:takeRecovery');
    const file = join(tmp, 'read.lila');
    await writeFile(file, reply.bytes);
    const { readLilaFile } = await import('@lila-modeler/engine/project-fs');
    return { reply, document: (await readLilaFile(file)).document as unknown as Record<string, any> };
  }
  beforeEach(() => {
    state.asked = [];
    state.answers = [];
  });

  it('repaired between the crash and «Restore»: the window gets the measurements', async () => {
    await crashWith('{ not json');
    await setTime(TIME);
    const { reply } = await restore();
    expect(reply.measurements).toMatchObject([{ id: KPI }]);
    expect(await invoke('lila:measurementFile', 'document-x', KPI)).toBeNull();
  });

  it('damaged between the crash and «Restore»: the save is refused in words, and the state of the file is answered', async () => {
    await crashWith(TIME);
    await setTime('{ not json');
    const { document } = await restore();
    expect(await invoke('lila:measurementFile', document['id'], KPI)).toBe('unreadable');
    await invoke('lila:writeProject', dir, document, { saveAs: true }).then(() => expect.unreachable(), (error: Error) => {
      expect(error.message).toMatch(/^E-DOCUMENTO \(measurements\): Nothing was saved: the measurement file /);
      expect(error.message).toContain(TIME_ENTRY);
    });
  });

  it('repaired after «Restore»: a copy asks first; Cancel writes nothing and says so, and «Save without them» writes it', async () => {
    const out = join(tmp, 'new.lila');
    vi.stubEnv('LILA_E2E_SAVE_FILE', out);
    await crashWith('{ not json');
    const { document } = await restore();
    await setTime(TIME);
    await invoke('lila:chooseSaveFile');
    state.answers = [1, 0];
    await expect(invoke('lila:writeProject', out, document, { saveAs: true })).rejects.toThrow(/^E-DOCUMENTO \(measurements\): Nothing was saved: the project on screen does not have/);
    await expect(lstat(out)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(state.asked).toHaveLength(1);
    expect(state.asked[0]).toContain(TIME_ENTRY);
    await invoke('lila:writeProject', out, document, { saveAs: true });
    expect(state.asked).toHaveLength(2);
    expect(await timeIn(out)).toBe('');
    await invoke('lila:writeProject', out, document, {});
    expect(state.asked).toHaveLength(2);
  });
});
