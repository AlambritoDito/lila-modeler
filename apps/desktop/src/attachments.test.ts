/**
 * Tests of `attachments.ts` with real files, without Electron: the path `lila:stageAttachment` takes
 * (#938, RM-04 § 5.2, § 6.1), its clean-up and the `attachments` of the read replies.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsHotel, attachmentsHotelEntries } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { createStaging, handleStage, readStagingIndex, type StagingOptions } from './attachments.js';
import { requireAuthorizedPath } from './authorizedPaths.js';
import { projectHash, readProjectKeeping, writeProjectKeeping, type SourceRegistry } from './keptEntries.js';
import { desktopStrings } from './strings/index.js';

/** While set, no `index.json` can be written: a full disk. */
const disk = vi.hoisted(() => ({ full: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const rename: typeof fs.rename = async (from, to) => {
    if (disk.full && String(to).endsWith('index.json')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    await fs.rename(from, to);
  };
  return { ...fs, rename };
});

const sha = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const PDF = '%PDF-1.4 qa synthetic\n'; // 22 bytes
const ID = 'document-x9d2k7m4q1wa';

let tmp: string;
let root: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-staging-')));
  root = join(tmp, 'userData', 'attachments');
});
afterEach(async () => {
  disk.full = false;
  await rm(tmp, { recursive: true, force: true });
});

const source = async (name: string, content: string | Uint8Array = PDF): Promise<string> => {
  await writeFile(join(tmp, name), content);
  return join(tmp, name);
};
const staging = (options: Partial<StagingOptions> = {}) => createStaging(root, { protectedProject: async () => null, ...options });
/** Every path under `dir`, links not followed. */
async function tree(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    found.push(entry.name);
    if (entry.isDirectory()) found.push(...(await tree(join(dir, entry.name))).map((inside) => `${entry.name}/${inside}`));
  }
  return found.sort();
}
const folderOf = (project: string): string => join(root, projectHash(project));

/** The handler's path with the guard of `main.ts`; `asked` counts the dialogs. */
function handler(chosen: string | null, s = staging(), authorized: ReadonlySet<string> = new Set()) {
  const asked = { dialogs: 0 };
  const call = (value: unknown) =>
    handleStage(value, {
      staging: s,
      authorize: (dir) => requireAuthorizedPath(authorized, dir),
      choose: async () => {
        asked.dialogs += 1;
        return chosen;
      },
      strings: () => desktopStrings('en'),
    });
  return { call, asked };
}

describe('lila:stageAttachment (#938)', () => {
  it('stages the bytes, returns the metadata only and records them under the document id', async () => {
    const { call } = handler(await source('Check-in form.pdf'));
    const ref = await call({ project: 'p1', dir: null, id: ID });
    expect(ref).toEqual({
      file: `attachments/${sha(PDF)}.pdf`, name: 'Check-in form.pdf', mediaType: 'application/pdf', size: 22, sha256: sha(PDF),
    });
    expect(sha(await readFile(join(folderOf('p1'), ref!.file)))).toBe(ref!.sha256);
    expect(JSON.parse(await readFile(join(folderOf('p1'), 'index.json'), 'utf8'))).toEqual([
      { id: ID, sha256: ref!.sha256, file: ref!.file, name: 'Check-in form.pdf' },
    ]);
    expect(await tree(folderOf('p1'))).toEqual(['attachments', ref!.file, 'index.json']);
  });

  it('answers under 1 KB for a 20 MB file', async () => {
    const { call } = handler(await source('big.pdf', new Uint8Array(20_971_520).fill(7)));
    const reply = JSON.stringify(await call({ project: 'p1', dir: null, id: ID }));
    expect(reply.length).toBeLessThan(1024);
    expect(reply).not.toContain(tmp);
  });

  it('is null when the dialog is cancelled, and nothing is created', async () => {
    const { call } = handler(null);
    expect(await call({ project: 'p1', dir: null, id: ID })).toBeNull();
    expect(await tree(root)).toEqual([]);
  });

  it('refuses each bad file by its reason, leaving the staging folder as it was', async () => {
    const s = staging();
    await handler(await source('ok.pdf'), s).call({ project: 'p1', dir: null, id: ID });
    const before = await tree(root);
    await mkdir(join(tmp, 'folder.pdf'));
    const cases: readonly (readonly [string, string])[] = [
      [await source('tool.exe'), 'type-not-allowed'],
      [await source('notes.tostring'), 'type-not-allowed'],
      [await source('README'), 'no-extension'],
      [await source('none.pdf', ''), 'empty'],
      [await source('a‮b.pdf'), 'name'],
      [await source('big.pdf', new Uint8Array(20_971_521)), 'too-large'],
      [join(tmp, 'gone.pdf'), 'unreadable'],
      [join(tmp, 'folder.pdf'), 'unreadable'],
    ];
    for (const [file, reason] of cases) {
      const error = await handler(file, s).call({ project: 'p1', dir: null, id: ID }).then(() => null, (e: Error) => e);
      expect(error?.message, file).toMatch(new RegExp(`^E-ADJUNTO \\(${reason}( \\d+)?\\) \\[${encodeURIComponent(basename(file)).replace(/\./g, '\\.')}\\]: `));
      expect(error?.message).not.toContain(tmp);
      expect(await tree(root)).toEqual(before);
    }
  });

  it.skipIf(process.platform === 'win32')('a FIFO is unreadable without hanging', async () => {
    execFileSync('mkfifo', [join(tmp, 'pipe.pdf')]);
    await expect(handler(join(tmp, 'pipe.pdf')).call({ project: 'p1', dir: null, id: ID })).rejects.toThrow('(unreadable)');
    expect(await tree(root)).toEqual([]);
  });

  it('enforces the limit on the bytes copied when the source grows after the fstat', async () => {
    const file = await source('grows.pdf');
    const s = staging({ afterStat: () => appendFile(file, new Uint8Array(20_971_520)) });
    await expect(handler(file, s).call({ project: 'p1', dir: null, id: ID })).rejects.toThrow('(too-large 20971520)');
    expect(await tree(root)).toEqual([]);
  });

  it('checks the size again on what was read: a source emptied after the fstat is refused', async () => {
    const file = await source('shrinks.pdf');
    const s = staging({ afterStat: () => writeFile(file, '') });
    await expect(handler(file, s).call({ project: 'p1', dir: null, id: ID })).rejects.toThrow('(empty)');
    expect(await tree(root)).toEqual([]);
  });

  it('copies what was checked when the source is removed after the fstat', async () => {
    const file = await source('goes.pdf');
    // The handle is open: the bytes are still those of the file that was checked.
    const s = staging({ afterStat: () => rm(file) });
    expect((await handler(file, s).call({ project: 'p1', dir: null, id: ID }))?.sha256).toBe(sha(PDF));
  });

  it.skipIf(process.platform === 'win32')('follows a chosen link and copies a regular file under the link name', async () => {
    await source('target.pdf');
    await symlink(join(tmp, 'target.pdf'), join(tmp, 'link.pdf'));
    const ref = await handler(join(tmp, 'link.pdf')).call({ project: 'p1', dir: null, id: ID });
    expect(ref?.name).toBe('link.pdf');
    expect((await lstat(join(folderOf('p1'), ref!.file))).isFile()).toBe(true);
  });

  it('names the folder by a hash whatever the project id, and indexes a document called constructor', async () => {
    const file = await source('a.pdf');
    for (const project of ['../../x', 'constructor', '__proto__', '']) {
      // `stage` and not the handler, which would delete the folders of the earlier ones.
      await staging().stage({ project, dir: null, id: 'constructor', source: file });
      expect((await readStagingIndex(folderOf(project))).get(JSON.stringify(['constructor', sha(PDF)]))?.id).toBe('constructor');
    }
    const names = await readdir(root);
    expect(names).toHaveLength(4);
    for (const name of names) expect(name).toMatch(/^[0-9a-f]{64}$/);
    expect((await readdir(join(tmp, 'userData'))).sort()).toEqual(['attachments']);
  });

  it('checks the request before the dialog', async () => {
    const { call, asked } = handler(await source('a.pdf'));
    for (const value of [
      null, 'x', {}, { project: 1, dir: null, id: ID }, { project: 'p1', id: ID }, { project: 'p1', dir: 3, id: ID },
      { project: 'p1', dir: null, id: '../x' }, { project: 'p1', dir: null, id: '__proto__' }, { project: 'p1', dir: null, id: 'A' },
      { project: 'p1', dir: null, id: ['a'] },
    ]) await expect(call(value)).rejects.toThrow('E-ARGUMENTO');
    await expect(call({ project: 'p1', dir: tmp, id: ID })).rejects.toThrow('E-NO-AUTORIZADO');
    await expect(call({ project: 'p1', dir: '', id: ID })).rejects.toThrow('E-ARGUMENTO');
    expect(asked.dialogs).toBe(0);
    expect(await tree(root)).toEqual([]);
  });

  it('takes attachmentBytes from the container as last read or written, per container', async () => {
    const file = await source('a.pdf');
    const [small, other] = [join(tmp, 'small.lila'), join(tmp, 'other.lila')];
    const s = staging();
    const registry: SourceRegistry = new Map();
    await writeFile(small, attachmentsHotel());
    const { document } = await readProjectKeeping(registry, small);
    s.containerRead(small, { ...document, limits: { attachmentBytes: 10 } });
    s.containerRead(other, document);
    const authorized = new Set([small, other]);
    await writeFile(other, attachmentsHotel());
    await expect(handler(file, s, authorized).call({ project: document.id, dir: small, id: ID })).rejects.toThrow('(too-large 10)');
    expect(await handler(file, s, authorized).call({ project: document.id, dir: other, id: ID })).not.toBeNull();
    expect(await handler(file, s).call({ project: document.id, dir: null, id: ID })).not.toBeNull();
    // A save that changes it: written, read back and applied.
    const raised = { ...document, limits: { attachmentBytes: 22 } };
    await writeProjectKeeping(registry, small, raised, {});
    expect((await readProjectKeeping(registry, small)).document.limits).toEqual({ attachmentBytes: 22 });
    s.containerRead(small, raised);
    expect(await handler(file, s, authorized).call({ project: document.id, dir: small, id: ID })).not.toBeNull();
  });

  it('writes the bytes just read over a staged copy of the same name', async () => {
    const file = await source('a.pdf');
    const s = staging();
    const ref = await handler(file, s).call({ project: 'p1', dir: null, id: ID });
    const staged = join(folderOf('p1'), ref!.file);
    await writeFile(staged, PDF.replace('qa', 'QA'));
    await handler(file, s).call({ project: 'p1', dir: null, id: ID });
    expect(await readFile(staged, 'utf8')).toBe(PDF);
    expect((await readStagingIndex(folderOf('p1'))).size).toBe(1);
  });

  it.skipIf(process.platform === 'win32')('never writes through a link in the staging folder', async () => {
    const outside = join(tmp, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'mine'), 'mine');
    const file = await source('a.pdf');
    const s = staging();
    // The project folder is a link, then the entry, then the index.
    await mkdir(root, { recursive: true });
    await symlink(outside, folderOf('p1'));
    await handler(file, s).call({ project: 'p1', dir: null, id: ID });
    expect(await tree(outside)).toEqual(['mine']);
    const entry = join(folderOf('p1'), `attachments/${sha(PDF)}.pdf`);
    for (const link of [entry, join(folderOf('p1'), 'index.json')]) {
      await rm(link);
      await symlink(join(outside, 'mine'), link);
    }
    await handler(file, s).call({ project: 'p1', dir: null, id: ID });
    expect(await readFile(join(outside, 'mine'), 'utf8')).toBe('mine');
    expect((await lstat(entry)).isFile()).toBe(true);
    expect((await lstat(join(folderOf('p1'), 'index.json'))).isFile()).toBe(true);
  });

  it('stops reading at the limit, not at the end of a source that grew', async () => {
    const file = await source('grows.pdf');
    let read = 0;
    const s = staging({
      afterStat: () => appendFile(file, new Uint8Array(5 * 1_048_576)),
      onRead: (bytes) => { read += bytes; },
    });
    s.containerRead('/r.lila', { limits: { attachmentBytes: 22 } });
    await expect(s.stage({ project: 'p1', dir: '/r.lila', id: ID, source: file })).rejects.toThrow('too large');
    expect(read).toBeLessThanOrEqual(1_048_576); // one chunk, of the 5 MiB there are
  });

  it('drops index records outside the grammar, or whose entry is not that of the hash', async () => {
    const hash = 'a'.repeat(64);
    const good = { id: ID, sha256: hash, file: `attachments/${hash}.pdf`, name: '../x' };
    await mkdir(folderOf('p1'), { recursive: true });
    await writeFile(join(folderOf('p1'), 'index.json'), JSON.stringify([
      good,
      { ...good, id: '../x' }, { ...good, id: '__proto__' },
      { ...good, sha256: 'b'.repeat(64) }, { ...good, sha256: 'A'.repeat(64) },
      { ...good, file: '../../etc/passwd' }, { ...good, file: `attachments/${hash}.pdf/..` }, { ...good, name: 1 }, null, 'x',
    ]));
    expect([...(await readStagingIndex(folderOf('p1'))).values()]).toEqual([good]);
  });

  it('leaves no entry without a record when index.json cannot be written, and removes no staged one', async () => {
    const s = staging();
    disk.full = true;
    const stage = async (name: string, content: string) =>
      s.stage({ project: 'p1', dir: null, id: ID, source: await source(name, content) });
    await expect(stage('a.pdf', PDF)).rejects.toThrow();
    expect(await tree(folderOf('p1'))).toEqual([]);
    disk.full = false;
    const { file } = await stage('a.pdf', PDF);
    disk.full = true;
    await expect(stage('a.pdf', PDF)).rejects.toThrow();
    expect(await tree(folderOf('p1'))).toEqual(['attachments', file, 'index.json']);
  });

  it('keeps every record when two stages run at once, and stages over a damaged index', async () => {
    const s = staging();
    const files = await Promise.all(['a', 'b', 'c'].map((n) => source(`${n}.txt`, n)));
    await mkdir(folderOf('p1'), { recursive: true });
    await writeFile(join(folderOf('p1'), 'index.json'), '{ half');
    await Promise.all(files.map((file, i) => handler(file, s).call({ project: 'p1', dir: null, id: `d${i}` })));
    expect((await readStagingIndex(folderOf('p1'))).size).toBe(3);
  });
});

describe('the staging folder is deleted (#938, RM-04 § 5.2)', () => {
  const stage = async (s: ReturnType<typeof staging>, project: string): Promise<void> => {
    await s.stage({ project, dir: null, id: ID, source: await source('a.pdf') });
  };
  const left = async (): Promise<string[]> => (await readdir(root).catch(() => [])).sort();
  const hashes = (...projects: string[]): string[] => projects.map(projectHash).sort();

  it('at launch and at quit, but for the project recovery-source.json names', async () => {
    const s = staging({ protectedProject: async () => projectHash('b') });
    await stage(s, 'a');
    await stage(s, 'b');
    await s.sweep();
    expect(await left()).toEqual(hashes('b'));
  });

  it('when the renderer is on another repository, but for the protected one', async () => {
    const s = staging({ protectedProject: async () => projectHash('p') });
    for (const project of ['a', 'b', 'p']) await stage(s, project);
    await s.onScreen('a');
    expect(await left()).toEqual(hashes('a', 'p'));
    expect((await readStagingIndex(folderOf('a'))).size).toBe(1);
    await s.onScreen('b');
    expect(await left()).toEqual(hashes('p'));
  });

  it.skipIf(process.platform === 'win32')('never through a link, and only folders named by a hash', async () => {
    const outside = join(tmp, 'outside');
    await mkdir(join(outside, 'f'.repeat(64)), { recursive: true });
    await writeFile(join(outside, 'mine'), 'mine');
    const before = await tree(outside);
    await mkdir(join(root, 'e'.repeat(64)), { recursive: true });
    await symlink(outside, join(root, 'e'.repeat(64), 'attachments'));
    await symlink(outside, join(root, 'd'.repeat(64)));
    await mkdir(join(root, 'not-a-project'));
    await staging().sweep();
    expect(await left()).toEqual(['not-a-project']);
    expect(await tree(outside)).toEqual(before);
    await rm(root, { recursive: true });
    await symlink(outside, root);
    await staging().sweep();
    expect(await tree(outside)).toEqual(before);
  });
});

it('a staging folder that was swept leaves nothing for a save to ask for (#948)', async () => {
  const s = staging();
  await s.stage({ project: 'p1', dir: null, id: ID, source: await source('a.pdf') });
  const staged = () => s.saving('p1', async (session) => session.staged.size);
  expect(await staged()).toBe(1);
  await rm(folderOf('p1'), { recursive: true });
  expect(await staged()).toBe(1);
  await s.onScreen('p2');
  expect(await staged()).toBe(0);
});

describe('`attachments` of the read replies (#938)', () => {
  it('lists the entries of the #932 fixture and their sizes, `.lila` and folder', async () => {
    const entries = attachmentsHotelEntries();
    const expected = Object.entries(entries)
      .filter(([name]) => name.startsWith('attachments/') && !name.endsWith('.DS_Store'))
      .map(([file, bytes]) => ({ file, size: bytes.length }))
      .sort((a, b) => a.file.localeCompare(b.file));
    const lila = join(tmp, 'hotel.lila');
    await writeFile(lila, attachmentsHotel());
    const folder = join(tmp, 'hotel');
    for (const [name, bytes] of Object.entries(entries)) {
      await mkdir(join(folder, name, '..'), { recursive: true });
      await writeFile(join(folder, name), bytes);
    }
    for (const dir of [lila, folder]) {
      const { attachments, document } = await readProjectKeeping(new Map(), dir);
      expect([...attachments].sort((a, b) => a.file.localeCompare(b.file)), dir).toEqual(expected);
      expect(document).not.toHaveProperty('attachments');
    }
  });
});
