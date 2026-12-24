/**
 * Tests of `attachmentFiles.ts` with real files, without Electron: the path `lila:openAttachment`,
 * `lila:exportAttachment` and `lila:readAttachment` take (#939, RM-04 § 5.2, § 6.3, § 9.3, § 16).
 * `openPath`, the save dialog and the mark are stand-ins.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, chmod, link, lstat, mkdir, mkdtemp, open as openFile, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkKeptEntry } from '@lila-modeler/engine/project-fs';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FIELDS } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { createAttachmentFiles, createOpenedFolders, downloadMark, OPEN_ANSWER_MS, STOP_MS, type AttachmentFilesDeps, type Mark } from './attachmentFiles.js';
import { createStaging } from './attachments.js';
import { requireAuthorizedPath } from './authorizedPaths.js';
import { projectHash, readProjectKeeping, restoreSource, writeProjectKeeping, type SourceRegistry } from './keptEntries.js';
import { desktopStrings } from './strings/index.js';

const sha = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const hashOf = (entry: string): string => entry.slice(12, 76);
const FORM = 'document-x9d2k7m4q1wa';
const posix = process.platform !== 'win32';

let tmp: string;
let temp: string;
let root: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-files-')));
  temp = join(tmp, 'temp');
  root = join(tmp, 'userData', 'attachments');
  await mkdir(temp);
  await mkdir(join(tmp, 'userData'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function tree(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) found.push(...(await tree(join(dir, entry.name))));
    else found.push(join(dir, entry.name));
  }
  return found.sort();
}
/** Path → hash of every file under `dir`. */
const snapshot = async (dir: string): Promise<string[]> =>
  Promise.all((await tree(dir)).map(async (file) => {
    const info = await lstat(file);
    return `${file} ${info.isSymbolicLink() ? await readlink(file) : info.isFile() ? sha(await readFile(file)) : 'other'}`;
  }));

type Form = '.lila' | 'folder';
const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const documentFile = (id: string, attachment: unknown): Record<string, Uint8Array> => ({
  [`catalog/document/${id}.json`]: json({ type: 'document', id, name: id, revision: 1, attachment }),
});

/** The #932 fixture, with `extra`, read as the app reads it, and the three operations on it. */
async function open(form: Form, extra: Record<string, Uint8Array> = {}, given: Partial<AttachmentFilesDeps> & { readonly chosen?: string | null } = {}) {
  const dir = join(tmp, form === 'folder' ? 'hotel' : 'hotel.lila');
  if (form === 'folder') {
    for (const [name, bytes] of Object.entries(attachmentsHotelEntries(extra))) {
      await mkdir(join(dir, path.dirname(name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
  } else await writeFile(dir, attachmentsHotel(extra));
  const sources: SourceRegistry = new Map();
  const { document } = await readProjectKeeping(sources, dir);
  const staging = createStaging(root, { protectedProject: async () => null });
  const authorized = new Set([dir]);
  const folders = createOpenedFolders(join(tmp, 'userData', 'opened.txt'), temp);
  const handed: string[] = [];
  const proposed: string[] = [];
  const touched: string[] = [];
  const { chosen = join(tmp, 'copy.bin'), ...deps } = given;
  const files = createAttachmentFiles({
    sources,
    staging,
    stagingRoot: root,
    authorize: (value) => {
      touched.push(String(value));
      return requireAuthorizedPath(authorized, value);
    },
    opened: folders,
    openPath: async (file) => { handed.push(file); return ''; },
    late: () => {},
    choose: async (name) => { proposed.push(name); return chosen; },
    mark: async () => {},
    strings: () => desktopStrings('en'),
    ...deps,
  });
  const ask = (id: string, sha256: string) => ({ project: document.id, dir, id, sha256 });
  const stage = async (id: string, name: string, bytes: string | Uint8Array) => {
    const source = join(tmp, 'picked');
    await mkdir(source, { recursive: true });
    await writeFile(join(source, name), bytes);
    return staging.stage({ project: document.id, dir, id, source: join(source, name) });
  };
  return { dir, document, sources, staging, authorized, folders, handed, proposed, touched, files, ask, stage, stagedAt: (entry: string) => join(root, projectHash(document.id), entry) };
}
/** Flips the last byte. */
const flipped = (bytes: Uint8Array): Uint8Array => bytes.map((byte, at) => (at === bytes.length - 1 ? byte ^ 1 : byte));
const content = (entry: string): Uint8Array => attachmentsHotelEntries()[entry]!;
const refusal = (reason: string): RegExp => new RegExp(`^E-ADJUNTO \\(${reason}( \\d+)?\\): `);
const messageOf = (run: Promise<unknown>): Promise<string> => run.then(() => 'resolved', (error: Error) => error.message);

describe('the request of the three channels (#939)', () => {
  it('is refused before any file access when a field is not in its grammar, and more fields are ignored', async () => {
    const h = await open('folder');
    const good = h.ask(FORM, hashOf(ENTRY.pdf));
    const bad: unknown[] = [
      undefined, null, 'x', {}, { ...good, project: 1 }, { ...good, dir: undefined }, { ...good, dir: 7 },
      { ...good, id: '../../etc/passwd' }, { ...good, id: 'Document' }, { ...good, id: '__proto__' }, { ...good, id: ['constructor'] },
      { ...good, sha256: good.sha256.toUpperCase() }, { ...good, sha256: good.sha256.slice(1) }, { ...good, sha256: `../${good.sha256.slice(3)}` },
      { ...good, sha256: `${good.sha256}\n` }, { ...good, sha256: [good.sha256] },
    ];
    for (const channel of [h.files.open, h.files.export, h.files.read]) {
      for (const request of bad) await expect(channel(request), JSON.stringify(request)).rejects.toThrow('E-ARGUMENTO');
    }
    expect(h.touched).toEqual([]);
    expect(h.proposed).toEqual([]);
    await h.files.open({ ...good, name: 'evil.exe', path: '/etc/passwd', file: '../../etc/passwd' });
    expect(path.basename(h.handed[0]!)).toBe('Check-in form.pdf');
  });

  it('needs `dir` authorized, and takes the container of that project only', async () => {
    const h = await open('folder');
    const other = join(tmp, 'other');
    await mkdir(other);
    const good = h.ask(FORM, hashOf(ENTRY.pdf));
    await expect(h.files.open({ ...good, dir: other })).rejects.toThrow('E-NO-AUTORIZADO');
    h.authorized.add(other);
    await expect(h.files.open({ ...good, dir: other })).rejects.toThrow(refusal('missing'));
    await expect(h.files.open({ ...good, project: 'another' })).rejects.toThrow(refusal('missing'));
    // `null`: the staging index alone, although the container is known.
    await expect(h.files.open({ ...good, dir: null })).rejects.toThrow(refusal('missing'));
    expect(h.handed).toEqual([]);
  });
});

describe.each<Form>(['.lila', 'folder'])('%s: the states of § 6.3 (#939)', (form) => {
  it('opens a read-only copy with no execute bit, under the safe name, in a folder of its own', async () => {
    const modes: number[] = [];
    const h = await open(form, {}, { mark: async (file) => { modes.push((await stat(file)).mode & 0o777); } });
    await h.files.open(h.ask(FORM, hashOf(ENTRY.pdf)));
    await h.files.open(h.ask('constructor', hashOf(ENTRY.pdf)));
    expect(h.handed.map((file) => path.basename(file))).toEqual(['Check-in form.pdf', 'Copy.pdf']);
    expect(path.dirname(h.handed[0]!)).not.toBe(path.dirname(h.handed[1]!));
    for (const file of h.handed) {
      expect(file.startsWith(temp)).toBe(true);
      expect(sha(await readFile(file))).toBe(hashOf(ENTRY.pdf));
      if (posix) {
        expect((await stat(file)).mode & 0o777).toBe(0o400);
        expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
      }
    }
    // Marked while it could still be written: a read-only file does not take the mark.
    if (posix) expect(modes).toEqual([0o600, 0o600]);
  });

  it('gives a raster image as bytes of its own, and nothing else', async () => {
    const h = await open(form);
    const bytes = await h.files.read(h.ask('document-png', hashOf(ENTRY.png)));
    expect(sha(bytes)).toBe(hashOf(ENTRY.png));
    expect(bytes.constructor).toBe(Uint8Array);
    expect(bytes.buffer.byteLength).toBe(bytes.length);
    bytes.fill(0);
    expect(sha(await h.files.read(h.ask('document-png', hashOf(ENTRY.png))))).toBe(hashOf(ENTRY.png));
    for (const [id, entry] of [['document-svg', ENTRY.svg], ['document-txt', ENTRY.txt], ['document-exe', ENTRY.exe], [FORM, ENTRY.pdf]] as const) {
      await expect(h.files.read(h.ask(id, hashOf(entry))), id).rejects.toThrow(refusal('not-openable'));
    }
  });

  it('never opens a type outside the allowlist, writing nothing, and exports it', async () => {
    const h = await open(form);
    await expect(h.files.open(h.ask('document-exe', hashOf(ENTRY.exe)))).rejects.toThrow(refusal('not-openable'));
    expect(await tree(temp)).toEqual([]);
    expect(h.handed).toEqual([]);
    expect(await h.files.export(h.ask('document-exe', hashOf(ENTRY.exe)))).toEqual({ path: join(tmp, 'copy.bin'), marked: true });
    expect(h.proposed).toEqual(['tool.exe']);
    expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(ENTRY.exe));
    await h.files.open(h.ask('document-svg', hashOf(ENTRY.svg)));
    expect(path.basename(h.handed[0]!)).toBe('logo.svg');
    await h.files.export(h.ask('document-svg', hashOf(ENTRY.svg)));
    expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(ENTRY.svg));
  });

  it('takes the extension from the entry, whatever `name` says', async () => {
    const field = FIELDS.get(FORM) as object;
    const bare = `attachments/${hashOf(ENTRY.exe)}`;
    const h = await open(form, {
      ...documentFile('two', { ...field, name: 'report.pdf.exe' }),
      ...documentFile('rtl', { ...field, name: 'invoice\u202efdp.exe' }),
      ...documentFile('away', { ...field, name: '../../../x.pdf' }),
      ...documentFile('bare', { ...(FIELDS.get('document-exe') as object), file: bare, name: 'invoice.pdf.exe' }),
      [bare]: content(ENTRY.exe),
    });
    for (const id of ['two', 'rtl', 'away']) await h.files.open(h.ask(id, hashOf(ENTRY.pdf)));
    expect(h.handed.map((file) => path.basename(file))).toEqual(['report.pdf.exe.pdf', 'invoicefdp.exe.pdf', '_.._.._x.pdf']);
    await expect(h.files.open(h.ask('bare', hashOf(ENTRY.exe)))).rejects.toThrow(refusal('not-openable'));
    await h.files.export(h.ask('bare', hashOf(ENTRY.exe)));
    expect(h.proposed).toEqual(['invoice_pdf_exe']);
  });

  it('refuses all three over a damaged, a missing and an invalid attachment, and leaves nothing', async () => {
    const h = await open(form, { [ENTRY.png]: flipped(content(ENTRY.png)), [ENTRY.txt]: flipped(content(ENTRY.txt)) });
    const pdf = hashOf(ENTRY.pdf);
    const before = await snapshot(tmp);
    for (const [id, sha256, reason] of [
      ['document-short', hashOf(ENTRY.short), 'hash-mismatch'],
      ['document-png', hashOf(ENTRY.png), 'hash-mismatch'],
      ['document-txt', hashOf(ENTRY.txt), 'hash-mismatch'],
      ['document-miss', '0'.repeat(64), 'missing'],
      ['document-bad', pdf, 'missing'],
      ['document-trav', pdf, 'missing'],
      [FORM, hashOf(ENTRY.txt), 'missing'],
      ['nobody', pdf, 'missing'],
    ] as const) {
      for (const channel of ['open', 'export', 'read'] as const) {
        await expect(h.files[channel](h.ask(id, sha256)), `${channel} ${id}`).rejects.toThrow(refusal(reason));
      }
    }
    expect(h.proposed).toEqual([]);
    expect(h.handed).toEqual([]);
    expect(await snapshot(tmp)).toEqual(before);
  });

  it('uses the staged bytes only when they are right, and never the staged name of a saved file', async () => {
    const h = await open(form, { [ENTRY.txt]: flipped(content(ENTRY.txt)) });
    const txt = h.ask('document-txt', hashOf(ENTRY.txt));
    // The container's are damaged and the right ones staged, for the same file attached again.
    await h.stage('document-txt', 'renamed.txt', content(ENTRY.txt));
    await h.files.open(txt);
    expect(path.basename(h.handed[0]!)).toBe('quiet-hours.txt');
    expect(sha(await readFile(h.handed[0]!))).toBe(hashOf(ENTRY.txt));
    expect(await h.files.export(txt)).toMatchObject({ marked: true });
    expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(ENTRY.txt));
    // The staged ones are damaged and the container's right.
    for (const [id, name, entry] of [['document-png', 'p.png', ENTRY.png], ['document-svg', 's.svg', ENTRY.svg]] as const) {
      await h.stage(id, name, content(entry));
      await writeFile(h.stagedAt(entry), flipped(content(entry)));
      await h.files.open(h.ask(id, hashOf(entry)));
      expect(sha(await readFile(h.handed.at(-1)!))).toBe(hashOf(entry));
      await h.files.export(h.ask(id, hashOf(entry)));
      expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(entry));
    }
    expect(sha(await h.files.read(h.ask('document-png', hashOf(ENTRY.png))))).toBe(hashOf(ENTRY.png));
  });

  it('finds a file that is only staged under the name staged for that document', async () => {
    const h = await open(form);
    const first = await h.stage('nobody', 'First.pdf', '%PDF now');
    await h.stage('constructor', 'Second.pdf', '%PDF now');
    for (const id of ['nobody', 'constructor']) await h.files.open(h.ask(id, first.sha256));
    // Never saved: no container.
    await h.files.open({ ...h.ask('nobody', first.sha256), dir: null });
    expect(h.handed.map((file) => path.basename(file))).toEqual(['First.pdf', 'Second.pdf', 'First.pdf']);
    // Used as they are when nothing else has them, and refused.
    await writeFile(h.stagedAt(first.file), '%PDF not');
    await expect(h.files.open(h.ask('nobody', first.sha256))).rejects.toThrow(refusal('hash-mismatch'));
    await rm(h.stagedAt(first.file));
    await expect(h.files.open(h.ask('nobody', first.sha256))).rejects.toThrow(refusal('missing'));
  });

  it('follows a save: the new name, and a removed file still found for the undo', async () => {
    const h = await open(form);
    const ref = await h.stage(FORM, 'New.pdf', '%PDF new');
    const document = { ...h.document, catalog: h.document.catalog!.map((o) => (o.id === FORM ? { ...o, attachment: ref } : o.id === 'document-txt' ? { ...o, attachment: undefined } : o)) };
    document.catalog = document.catalog.map((o) => { const { attachment, ...rest } = o; return attachment === undefined ? rest : o; }) as never;
    await writeProjectKeeping(h.sources, h.dir, document as never, {}, h.staging);
    await h.files.open(h.ask(FORM, ref.sha256));
    await h.files.open(h.ask('document-txt', hashOf(ENTRY.txt)));
    expect(h.handed.map((file) => path.basename(file))).toEqual(['New.pdf', 'quiet-hours.txt']);
    await expect(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(refusal('missing'));
  });

  it('finds an attachment that only a later read brought, which `baseline` leaves out (#948)', async () => {
    const h = await open(form);
    const entries = attachmentsHotelEntries({
      ...documentFile('later', { ...(FIELDS.get('document-txt') as object), name: 'Later.txt' }),
      ...documentFile('document-svg', { ...(FIELDS.get('document-svg') as object), name: 'Renamed.svg' }),
      ...documentFile(FORM, FIELDS.get('document-png')),
    });
    if (form === 'folder') for (const [name, bytes] of Object.entries(entries)) await writeFile(join(h.dir, name), bytes);
    else await writeFile(h.dir, zipSync(entries));
    await readProjectKeeping(h.sources, h.dir);
    expect(h.sources.get(h.document.id)!.baseline.catalog!.some((o) => o.id === FORM)).toBe(false);
    await h.files.open(h.ask('later', hashOf(ENTRY.txt)));
    await h.files.open(h.ask('document-svg', hashOf(ENTRY.svg)));
    await h.files.open(h.ask(FORM, hashOf(ENTRY.png)));
    expect(h.handed.map((file) => path.basename(file).replace(/\.png$/, ''))).toEqual(['Later.txt', 'Renamed.svg', (FIELDS.get('document-png') as { name: string }).name.replace(/\.png$/, '')]);
    await expect(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(refusal('missing'));
  });

  it('gives a removed file for the undo as a file of its own: neither the staged one nor the project changes', async () => {
    const h = await open(form);
    const name = ENTRY.pdf;
    if (form === 'folder') await chmod(join(h.dir, name), 0o664);
    const own = form === 'folder' ? await stat(join(h.dir, name)) : null;
    const without = { ...h.document, catalog: h.document.catalog!.map((o) => { const { attachment, ...rest } = o as Record<string, any>; return attachment?.sha256 === hashOf(name) || attachment?.file === name ? rest : o; }) };
    await writeProjectKeeping(h.sources, h.dir, without as never, {}, h.staging);
    if (form === 'folder') await expect(stat(join(h.dir, name))).rejects.toThrow('ENOENT');
    const staged = await stat(h.stagedAt(name));
    // The staged one is the very file that was in the folder.
    if (own !== null && posix) expect([staged.ino, staged.mode]).toEqual([own.ino, own.mode]);
    for (const saved of [false, true]) {
      if (saved) await writeProjectKeeping(h.sources, h.dir, h.document, {}, h.staging);
      const files = async () => Promise.all([h.stagedAt(name), form === 'folder' ? (saved ? join(h.dir, name) : h.stagedAt(name)) : h.dir].map(async (file) => {
        const { ino, mode, size } = await stat(file);
        return [ino, mode, size, sha(await readFile(file))];
      }));
      const before = await files();
      await h.files.open(h.ask(FORM, hashOf(name)));
      await h.files.export(h.ask(FORM, hashOf(name)));
      for (const copy of [h.handed.at(-1)!, join(tmp, 'copy.bin')]) {
        const info = await stat(copy);
        expect(before.map(([ino]) => ino)).not.toContain(info.ino);
        expect(info.nlink).toBe(1);
        expect(sha(await readFile(copy))).toBe(hashOf(name));
      }
      expect(await files()).toEqual(before);
    }
  });

  it('refuses an image above the preview bound before reading it, and still opens it', async () => {
    const big = new Uint8Array(20_971_521).fill(7);
    const edge = new Uint8Array(20_971_520).fill(7);
    const image = (bytes: Uint8Array, name: string) => ({ file: `attachments/${sha(bytes)}.png`, name, mediaType: 'image/png', size: bytes.length, sha256: sha(bytes) });
    const h = await open(form, {
      ...documentFile('big', image(big, 'big.png')), [image(big, '').file]: big,
      ...documentFile('edge', image(edge, 'edge.png')), [image(edge, '').file]: edge,
    });
    await expect(h.files.read(h.ask('big', sha(big)))).rejects.toThrow('E-ADJUNTO (too-large 20971520): ');
    expect((await h.files.read(h.ask('edge', sha(edge)))).length).toBe(20_971_520);
    await h.files.open(h.ask('big', sha(big)));
    expect(h.handed).toHaveLength(1);
    // Nor is the staged copy read when the container has the image too.
    await h.stage('nobody', 'x.txt', 'x');
    await writeFile(h.stagedAt(image(big, '').file), big);
    const probe = await openFile(join(tmp, 'probe'), 'w');
    const read = vi.spyOn(Object.getPrototypeOf(probe) as typeof probe, 'read');
    await probe.close();
    try {
      await expect(h.files.read(h.ask('big', sha(big)))).rejects.toThrow('E-ADJUNTO (too-large 20971520): ');
      expect(read).not.toHaveBeenCalled();
      await h.files.open(h.ask('big', sha(big)));
      expect(read).toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });
});

describe.each<Form>(['.lila', 'folder'])('%s: a project restored and not saved yet, `dir: null` (#939, § 11)', (form) => {
  const restore = async (h: Awaited<ReturnType<typeof open>>) => {
    h.sources.clear();
    h.authorized.clear();
    const found = await restoreSource(h.sources, attachmentsHotel(), { project: projectHash(h.document.id), source: h.dir });
    if (found.kind === 'registered') h.authorized.add(found.path);
    return found.kind;
  };

  it('finds the files of its source and the staged ones, and still protects the source', async () => {
    const h = await open(form);
    expect(await restore(h)).toBe('registered');
    const asked = { ...h.ask(FORM, hashOf(ENTRY.pdf)), dir: null };
    await h.files.open(asked);
    expect(sha(await h.files.read({ ...h.ask('document-png', hashOf(ENTRY.png)), dir: null }))).toBe(hashOf(ENTRY.png));
    const ref = await h.stage('document-new', 'New.txt', 'new');
    await h.files.open({ ...h.ask('document-new', ref.sha256), dir: null });
    expect(h.handed.map((file) => path.basename(file))).toEqual(['Check-in form.pdf', 'New.txt']);
    const over = createAttachmentFiles({
      sources: h.sources, staging: h.staging, stagingRoot: root, authorize: (dir) => requireAuthorizedPath(h.authorized, dir), opened: h.folders,
      openPath: async () => '', late: () => {}, mark: async () => {}, strings: () => desktopStrings('en'),
      choose: async () => (form === 'folder' ? join(h.dir, 'copy.pdf') : h.dir),
    });
    await expect(over.export(asked)).rejects.toThrow('E-DESTINO-INVALIDO');
    // Not authorized: not read, and what is staged is still found.
    h.authorized.clear();
    await expect(h.files.open(asked)).rejects.toThrow(refusal('missing'));
    await h.files.open({ ...h.ask('document-new', ref.sha256), dir: null });
  });

  it('is `missing` when the source was moved away, and once a save gave it a container', async () => {
    const h = await open(form);
    const asked = { ...h.ask(FORM, hashOf(ENTRY.pdf)), dir: null };
    await rename(h.dir, `${h.dir}-away`);
    expect(await restore(h)).toBe('gone');
    await expect(h.files.open(asked)).rejects.toThrow(refusal('missing'));
    await rename(`${h.dir}-away`, h.dir);
    expect(await restore(h)).toBe('registered');
    if (form === 'folder') {
      await rename(h.dir, `${h.dir}-away`);
      await expect(h.files.open(asked)).rejects.toThrow(refusal('missing'));
      await rename(`${h.dir}-away`, h.dir);
    }
    await h.files.open(asked);
    await writeProjectKeeping(h.sources, h.dir, h.document, {}, h.staging);
    await expect(h.files.open(asked)).rejects.toThrow(refusal('missing'));
    await h.files.open({ ...asked, dir: h.dir });
  });
});

describe('a folder is read as it is now, never through a link (#939)', () => {
  it('sees a field changed on disk since it was opened', async () => {
    const h = await open('folder');
    await writeFile(join(h.dir, 'catalog/document/constructor.json'), documentFile('constructor', { ...(FIELDS.get(FORM) as object), name: 'Now.pdf' })['catalog/document/constructor.json']!);
    await h.files.open(h.ask('constructor', hashOf(ENTRY.pdf)));
    expect(path.basename(h.handed[0]!)).toBe('Now.pdf');
    await writeFile(join(h.dir, 'catalog/document/constructor.json'), '{');
    await expect(h.files.open(h.ask('constructor', hashOf(ENTRY.pdf)))).rejects.toThrow(refusal('missing'));
  });

  it('answers `missing` when the project folder is gone, and still finds what is staged', async () => {
    const h = await open('folder');
    const ref = await h.stage('document-new', 'New.txt', 'new');
    await rename(h.dir, `${h.dir}-away`);
    for (const channel of ['open', 'export', 'read'] as const) {
      await expect(h.files[channel](h.ask(FORM, hashOf(ENTRY.pdf))), channel).rejects.toThrow(refusal('missing'));
    }
    await h.files.open(h.ask('document-new', ref.sha256));
    expect(h.handed.map((file) => path.basename(file))).toEqual(['New.txt']);
  });

  it.skipIf(!posix)('takes a file only by the exact name the folder lists', async () => {
    // A disk that ignores the letter case: `check` finds the file that the folder lists in capitals.
    const upper = (name: string): string => join(path.dirname(name), path.basename(name).toUpperCase());
    for (const name of [ENTRY.pdf, 'catalog/document/constructor.json']) {
      let found = 0;
      const h = await open('folder', {}, {
        check: async (dir, asked) => {
          const entry = await checkKeptEntry(dir, asked === name ? upper(name) : asked);
          if (asked === name && entry !== null) found += 1;
          return entry;
        },
      });
      await rename(join(h.dir, name), join(h.dir, upper(name)));
      await expect(h.files.open(h.ask('constructor', hashOf(ENTRY.pdf))), name).rejects.toThrow(refusal('missing'));
      expect(found, name).toBe(2);
      expect(h.handed).toEqual([]);
      await rm(h.dir, { recursive: true });
    }
  });

  it.skipIf(!posix)('answers `missing` for a linked entry, `attachments/` or document file, right as the bytes outside may be', async () => {
    const pdf = hashOf(ENTRY.pdf);
    const cases: ((dir: string) => Promise<void>)[] = [
      async (dir) => {
        await writeFile(join(tmp, 'outside.pdf'), content(ENTRY.pdf));
        await rm(join(dir, ENTRY.pdf));
        await symlink(join(tmp, 'outside.pdf'), join(dir, ENTRY.pdf));
      },
      async (dir) => {
        await rename(join(dir, 'attachments'), join(tmp, 'outside'));
        await symlink(join(tmp, 'outside'), join(dir, 'attachments'));
      },
      async (dir) => {
        await rename(join(dir, 'catalog/document/constructor.json'), join(tmp, 'outside.json'));
        await symlink(join(tmp, 'outside.json'), join(dir, 'catalog/document/constructor.json'));
      },
      async (dir) => {
        execFileSync('rm', [join(dir, ENTRY.pdf)]);
        execFileSync('mkfifo', [join(dir, ENTRY.pdf)]);
      },
    ];
    for (const change of cases) {
      const h = await open('folder');
      await change(h.dir);
      for (const channel of ['open', 'export', 'read'] as const) {
        await expect(h.files[channel](h.ask('constructor', pdf)), `${channel} ${cases.indexOf(change)}`).rejects.toThrow(refusal('missing'));
      }
      expect(h.handed).toEqual([]);
      await rm(h.dir, { recursive: true });
      await rm(join(tmp, 'outside'), { recursive: true, force: true });
    }
  });

  it.skipIf(!posix)('answers `missing` when the entry, or a folder on the way, is swapped for a link around the check', async () => {
    const outside = join(tmp, 'outside');
    const swapEntry = async (dir: string) => {
      await rm(join(dir, ENTRY.pdf));
      await symlink(join(outside, ENTRY.pdf), join(dir, ENTRY.pdf));
    };
    const swapFolder = async (dir: string) => {
      await rename(join(dir, 'attachments'), join(tmp, 'away'));
      await symlink(join(outside, 'attachments'), join(dir, 'attachments'));
    };
    const swapProject = async (dir: string) => {
      await rename(dir, join(tmp, 'away'));
      await symlink(outside, dir);
    };
    const swapFolderBack = async (dir: string) => {
      await rm(join(dir, 'attachments'));
      await rename(join(tmp, 'away'), join(dir, 'attachments'));
    };
    for (const [label, swap, during, back] of [
      ['entry', swapEntry, false], ['folder', swapFolder, false], ['folder, during', swapFolder, true],
      ['folder, during, and back', swapFolder, true, swapFolderBack], ['project, during', swapProject, true],
    ] as const) {
      let looks = 0;
      const h = await open('folder', {}, {
        check: async (dir, name) => {
          if (name !== ENTRY.pdf) return checkKeptEntry(dir, name);
          looks += 1;
          if (looks > 1) {
            await back?.(dir);
            return checkKeptEntry(dir, name);
          }
          const entry = await checkKeptEntry(dir, name);
          await swap(dir);
          if (!during) return entry;
          // As if the swap had come between the `lstat` of the folder and that of the file.
          const info = await lstat(join(dir, name), { bigint: true });
          return { ...entry!, dev: info.dev, ino: info.ino };
        },
      });
      await mkdir(join(outside, 'attachments'), { recursive: true });
      await writeFile(join(outside, ENTRY.pdf), content(ENTRY.pdf));
      await expect(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf))), label).rejects.toThrow(refusal('missing'));
      expect(looks, label).toBe(during ? 2 : 1);
      expect(h.handed).toEqual([]);
      for (const name of ['hotel', 'outside', 'away']) await rm(join(tmp, name), { recursive: true, force: true });
    }
  });

  it('refuses a file that changes between its check and its copy, leaving nothing', async () => {
    let change = async () => {};
    const h = await open('folder', {}, { opened: { fresh: async () => { await change(); return mkdtemp(join(temp, 'x-')); } } });
    change = () => appendFile(join(h.dir, ENTRY.pdf), 'more');
    await expect(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(refusal('hash-mismatch'));
    expect(await readdir(temp)).toEqual([]);
    expect(h.handed).toEqual([]);
  });

  it('verifies and copies a large entry without holding it', async () => {
    const h = await open('folder');
    const big = `attachments/${'0'.repeat(64)}.pdf`;
    await writeFile(join(h.dir, big), '');
    const block = Buffer.alloc(16 * 1024 * 1024, 3);
    const hash = createHash('sha256');
    for (let i = 0; i < 12; i++) { await appendFile(join(h.dir, big), block); hash.update(block); }
    const sha256 = hash.digest('hex');
    const file = `attachments/${sha256}.pdf`;
    await rename(join(h.dir, big), join(h.dir, file));
    await writeFile(join(h.dir, 'catalog/document/big.json'), documentFile('big', { file, name: 'Big.pdf', mediaType: 'application/pdf', size: 12 * block.length, sha256 })['catalog/document/big.json']!);
    const before = process.memoryUsage().arrayBuffers;
    let peak = 0;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers - before); }, 5);
    await h.files.open(h.ask('big', sha256));
    await h.files.export(h.ask('big', sha256));
    clearInterval(timer);
    expect((await stat(h.handed[0]!)).size).toBe(12 * block.length);
    expect(peak).toBeLessThan(64 * 1024 * 1024);
  });
});

describe('the hand-over and the mark (#939, § 16)', () => {
  it('tells what the system answered, without a path, and leaves nothing', async () => {
    const h = await open('folder', {}, { openPath: async (file) => `No application for ${file}` });
    const message = await messageOf(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf))));
    expect(message).toBe('E-APERTURA: The system could not open the file: No application for Check-in form.pdf');
    expect(await tree(temp)).toEqual([]);
  });

  it('counts as opened when the system does not answer in time, and only logs what it says later', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (const [say, logged] of [
        [(answer: PromiseWithResolvers<string>) => answer.resolve('No application for '), [/^No application for Check-in form\.pdf$/]],
        [(answer: PromiseWithResolvers<string>) => answer.reject(new Error('gone')), [/gone/]],
        [(answer: PromiseWithResolvers<string>) => answer.resolve(''), []],
      ] as const) {
        const answer = Promise.withResolvers<string>();
        const started = Promise.withResolvers<string>();
        const late: string[] = [];
        const h = await open('folder', {}, {
          openPath: (file) => { started.resolve(file); return answer.promise.then((said) => (said === '' ? '' : said + file)); },
          late: (problem) => late.push(problem),
        });
        let settled = false;
        const opening = h.files.open(h.ask(FORM, hashOf(ENTRY.pdf))).finally(() => { settled = true; });
        const copy = await started.promise;
        await vi.advanceTimersByTimeAsync(OPEN_ANSWER_MS - 1);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await expect(opening).resolves.toBeUndefined();
        say(answer);
        await new Promise((resolve) => setImmediate(resolve));
        expect(late).toHaveLength(logged.length);
        logged.forEach((text, at) => expect(late[at]).toMatch(text));
        // The program may be reading it: it goes at quit.
        expect(sha(await readFile(copy))).toBe(hashOf(ENTRY.pdf));
        await rm(h.dir, { recursive: true });
      }
      // An answer in time leaves no timer, whatever it is.
      for (const openPath of [async () => '', async () => 'no', async () => { throw new Error('no'); }]) {
        const h = await open('folder', {}, { openPath, late: unhandled });
        await messageOf(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf))));
        expect(vi.getTimerCount()).toBe(0);
        await rm(h.dir, { recursive: true });
      }
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      process.off('unhandledRejection', unhandled);
    }
  });

  it('does not open what could not be marked, says to save a copy, and leaves nothing; an export stays and says so', async () => {
    const mark: Mark = async () => { throw new Error('no attributes here'); };
    for (const [locale, text] of [['en', /"Save a copy"/], ['es', /«Guardar una copia»/]] as const) {
      const h = await open('folder', {}, { mark, strings: () => desktopStrings(locale) });
      const message = await messageOf(h.files.open(h.ask(FORM, hashOf(ENTRY.pdf))));
      expect(message).toMatch(refusal('not-marked'));
      expect(message).toMatch(text);
      expect(h.handed).toEqual([]);
      expect(await tree(temp)).toEqual([]);
      expect(await h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))).toEqual({ path: join(tmp, 'copy.bin'), marked: false });
      expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(ENTRY.pdf));
    }
  });

  it('macOS: runs /usr/bin/xattr with the path as one argument, and no shell', async () => {
    const calls: unknown[][] = [];
    const mark = downloadMark('darwin', async (...call) => { calls.push(call); });
    vi.useFakeTimers({ now: 0x6a000000 * 1000 + 999, toFake: ['Date'] });
    try {
      await mark('/tmp/-w $(touch x); "a".pdf');
    } finally {
      vi.useRealTimers();
    }
    expect(calls).toEqual([
      ['/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0081;6a000000;Lila Modeler;', '/tmp/-w $(touch x); "a".pdf'], { timeout: 10_000 }],
    ]);
    await expect(downloadMark('darwin', async () => { throw new Error('exit 1'); })('/a')).rejects.toThrow();
  });

  it('marks by an absolute path, so a name that starts with a dash is no option', async () => {
    const marked: string[] = [];
    const h = await open('folder', documentFile('dash', { ...(FIELDS.get(FORM) as object), name: '-rf.pdf' }), { mark: async (file) => { marked.push(file); } });
    await h.files.open(h.ask('dash', hashOf(ENTRY.pdf)));
    await h.files.export(h.ask('dash', hashOf(ENTRY.pdf)));
    expect(path.basename(marked[0]!)).toBe('-rf.pdf');
    expect(marked.map((file) => path.isAbsolute(file))).toEqual([true, true]);
  });

  it('Windows: writes the Zone.Identifier stream; Linux: nothing, and nothing fails', async () => {
    const written: unknown[][] = [];
    const never = async () => { throw new Error('not here'); };
    await downloadMark('win32', never, async (...call) => { written.push(call); })('C:\\t\\a.pdf');
    expect(written).toEqual([['C:\\t\\a.pdf:Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n']]);
    await expect(downloadMark('win32', never, never)('C:\\t\\a.pdf')).rejects.toThrow();
    await downloadMark('linux', never, never)('/t/a.pdf');
  });
});

describe.each<Form>(['.lila', 'folder'])('%s: a quit during an operation (#939)', (form) => {
  const big = new Uint8Array(48 * 1024 * 1024).fill(5);
  const entry = `attachments/${sha(big)}.pdf`;
  const extra = { ...documentFile('big', { file: entry, name: 'Big.pdf', mediaType: 'application/pdf', size: big.length, sha256: sha(big) }), [entry]: big };
  const exporting = async (): Promise<string[]> => (await readdir(tmp)).filter((name) => name.startsWith('.lila-export'));
  const until = async (done: () => Promise<boolean>): Promise<void> => {
    while (!(await done())) await new Promise((resolve) => setImmediate(resolve));
  };

  it('aborts an open, hashing or writing, and leaves no copy; nothing starts afterwards', async () => {
    for (const writing of [false, true]) {
      const h = await open(form, extra);
      await h.files.open(h.ask(FORM, hashOf(ENTRY.pdf)));
      const opening = messageOf(h.files.open(h.ask('big', sha(big))));
      if (writing) await until(async () => (await tree(temp)).length === 2);
      await h.files.stop();
      expect(await opening).toBe('E-ADJUNTO: The copy of the file could not be written (ABORT_ERR).');
      expect(await tree(temp)).toHaveLength(1);
      await h.folders.close();
      expect(await readdir(temp)).toEqual([]);
      expect(h.handed).toHaveLength(1);
      const files = await snapshot(tmp);
      for (const channel of ['open', 'export', 'read'] as const) {
        await expect(h.files[channel](h.ask(FORM, hashOf(ENTRY.pdf))), channel).rejects.toThrow('(ABORT_ERR)');
      }
      expect(await snapshot(tmp)).toEqual(files);
    }
  });

  it('aborts an export and removes its temporary file: what was there stays', async () => {
    const h = await open(form, extra);
    await writeFile(join(tmp, 'copy.bin'), 'old');
    const running = messageOf(h.files.export(h.ask('big', sha(big))));
    await until(async () => (await exporting()).length === 1);
    await h.files.stop();
    expect(await exporting()).toEqual([]);
    expect(await running).toContain('(ABORT_ERR)');
    expect(await readFile(join(tmp, 'copy.bin'), 'utf8')).toBe('old');
  });

  it('does not wait for the copy: not for a write, nor for a flush that never ends', async () => {
    const probe = await openFile(join(tmp, 'probe'), 'w');
    const handle = Object.getPrototypeOf(probe) as typeof probe;
    await probe.close();
    for (const step of ['writeFile', 'sync'] as const) {
      const h = await open(form, extra);
      let hung = false;
      const spy = vi.spyOn(handle, step).mockImplementation(() => { hung = true; return new Promise(() => {}); });
      try {
        const running = messageOf(h.files.export(h.ask('big', sha(big))));
        await until(async () => hung);
        const from = Date.now();
        await h.files.stop();
        expect(Date.now() - from, step).toBeLessThan(STOP_MS / 2);
        expect(await exporting()).toEqual([]);
        expect(await running).toContain('(ABORT_ERR)');
      } finally {
        spy.mockRestore();
      }
    }
  });

  it('aborted after the bytes, does not replace the file; once replaced, the export stays', async () => {
    let stop: Promise<void> | undefined;
    const h = await open(form, {}, { mark: async () => { stop = h.files.stop(); } });
    await writeFile(join(tmp, 'copy.bin'), 'old');
    await expect(h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow('(ABORT_ERR)');
    await stop;
    expect(await exporting()).toEqual([]);
    expect(await readFile(join(tmp, 'copy.bin'), 'utf8')).toBe('old');

    const done = await open(form);
    await done.files.export(done.ask(FORM, hashOf(ENTRY.pdf)));
    await done.files.stop();
    expect(sha(await readFile(join(tmp, 'copy.bin')))).toBe(hashOf(ENTRY.pdf));
    // Not handed to a program either.
    const opening = await open(form, {}, { mark: async () => { void opening.files.stop(); } });
    await expect(opening.files.open(opening.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow('(ABORT_ERR)');
    expect(opening.handed).toEqual([]);
    expect(await tree(temp)).toEqual([]);
  });

  it('does not wait for a dialog or a program, and only so long for a disk', async () => {
    const never = () => new Promise<never>(() => {});
    for (const [channel, given, slow] of [['export', { choose: never }, false], ['open', { openPath: never }, false], ['export', { mark: never }, true]] as const) {
      const reached = Promise.withResolvers<void>();
      const h = await open(form, {}, Object.fromEntries(Object.entries(given).map(([name, run]) => [name, () => { reached.resolve(); return run(); }])));
      void h.files[channel](h.ask(FORM, hashOf(ENTRY.pdf))).catch(() => {});
      await reached.promise;
      const from = Date.now();
      await h.files.stop();
      const took = Date.now() - from;
      if (slow) expect(took).toBeGreaterThanOrEqual(STOP_MS - 5);
      expect(took).toBeLessThan(slow ? STOP_MS + 900 : STOP_MS / 2);
      await rm(h.dir, { recursive: true });
    }
  });
});

describe('where an export can go (#939, § 9.3)', () => {
  const invalid = /^E-DESTINO-INVALIDO: /;
  const exportTo = async (form: Form, prepare: (dir: string) => Promise<string>, before?: (h: Awaited<ReturnType<typeof open>>) => Promise<void>) => {
    let chosen = '';
    const h = await open(form, {}, { choose: async () => chosen });
    chosen = await prepare(h.dir);
    await before?.(h);
    const files = await snapshot(tmp);
    return { h, files, message: await messageOf(h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))) };
  };

  it('is never the open `.lila`: its path, a hard link or a symlink to it', async () => {
    for (const prepare of [
      async (dir: string) => dir,
      async (dir: string) => path.join(path.dirname(dir), 'temp', '..', path.basename(dir)),
      async (dir: string) => { await link(dir, join(tmp, 'hard.pdf')); return join(tmp, 'hard.pdf'); },
      ...(posix ? [async (dir: string) => { await symlink(dir, join(tmp, 'soft.pdf')); return join(tmp, 'soft.pdf'); }] : []),
    ]) {
      const { files, message } = await exportTo('.lila', prepare);
      expect(message, String(prepare)).toMatch(invalid);
      expect(message).not.toContain(tmp);
      expect(await snapshot(tmp)).toEqual(files);
    }
  });

  it('another letter case is the same file where the disk says so, or where the open one is gone', async () => {
    const upper = async (dir: string) => join(path.dirname(dir), 'HOTEL.LILA');
    // Stands for a disk that ignores the letter case: both spellings are one file.
    const { files, message } = await exportTo('.lila', async (dir) => {
      const other = await upper(dir);
      await stat(other).catch(() => link(dir, other));
      return other;
    });
    expect(message).toMatch(invalid);
    expect(await snapshot(tmp)).toEqual(files);
    await rm(await upper(join(tmp, 'hotel.lila')), { force: true });
    expect((await exportTo('.lila', upper, (h) => {
      h.authorized.add(h.dir);
      return rm(h.dir);
    })).message).toMatch(invalid);
  });

  it('is never inside the open folder project, by any way in', async () => {
    for (const prepare of [
      async (dir: string) => join(dir, 'copy.pdf'),
      async (dir: string) => join(dir, ENTRY.pdf),
      async (dir: string) => join(dir, 'processes', 'front-desk', 'x.pdf'),
      ...(posix ? [
        async (dir: string) => { await symlink(join(dir, 'attachments'), join(tmp, 'way')); return join(tmp, 'way', 'x.pdf'); },
        async (dir: string) => { await symlink(join(dir, 'lila-project.json'), join(tmp, 'soft.pdf')); return join(tmp, 'soft.pdf'); },
      ] : []),
    ]) {
      const { files, message } = await exportTo('folder', prepare);
      expect(message, String(prepare)).toMatch(invalid);
      expect(await snapshot(tmp)).toEqual(files);
    }
  });

  it('protects the container of the project when `dir` is null, and nothing when there is none', async () => {
    let chosen = '';
    const h = await open('.lila', {}, { choose: async () => chosen });
    const ref = await h.stage('nobody', 'a.pdf', '%PDF now');
    chosen = h.dir;
    const target = { ...h.ask('nobody', ref.sha256), dir: null };
    const before = sha(await readFile(h.dir));
    await expect(h.files.export(target)).rejects.toThrow(invalid);
    expect(sha(await readFile(h.dir))).toBe(before);
    h.sources.clear();
    expect(await h.files.export(target)).toEqual({ path: h.dir, marked: true });
  });

  it('is a file or a new one: not a folder nor a pipe', async () => {
    const { message } = await exportTo('folder', async () => temp);
    expect(message).toMatch(invalid);
    if (posix) {
      expect((await exportTo('folder', async () => { execFileSync('mkfifo', [join(tmp, 'pipe')]); return join(tmp, 'pipe'); })).message).toMatch(invalid);
    }
  });

  it.skipIf(!posix)('replaces a link to another file without writing through it', async () => {
    const { h, message } = await exportTo('folder', async () => {
      await writeFile(join(tmp, 'mine.txt'), 'mine');
      await symlink(join(tmp, 'mine.txt'), join(tmp, 'soft.pdf'));
      return join(tmp, 'soft.pdf');
    });
    expect(message).toBe('resolved');
    expect(await readFile(join(tmp, 'mine.txt'), 'utf8')).toBe('mine');
    expect((await lstat(join(tmp, 'soft.pdf'))).isFile()).toBe(true);
    expect(h.handed).toEqual([]);
  });

  it('writes beside an existing file and renames: a failure half-way leaves it as it was, and no temporary', async () => {
    const old = join(tmp, 'copy.bin');
    let half: string[] = [];
    let fail = true;
    const h = await open('folder', {}, {
      mark: async (file) => {
        half = [path.dirname(file), await readFile(old, 'utf8')];
        // The bytes are written and the place taken away: the `rename` cannot be done.
        if (fail) { await rm(old); await mkdir(join(old, 'x'), { recursive: true }); }
      },
    });
    await writeFile(old, 'old');
    await expect(h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(/^E-/);
    expect(half).toEqual([tmp, 'old']);
    expect((await readdir(tmp)).filter((name) => name.startsWith('.lila-export'))).toEqual([]);
    await rm(old, { recursive: true });
    fail = false;

    await writeFile(old, 'old');
    // The copy is gone when it should take its place.
    const gone = await open('.lila', {}, { mark: async (file) => { await rm(file); } });
    await expect(gone.files.export(gone.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(/^E-ADJUNTO: The copy of the file could not be written \(ENOENT\)\.$/);
    expect(await readFile(old, 'utf8')).toBe('old');
    await h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)));
    expect(sha(await readFile(old))).toBe(hashOf(ENTRY.pdf));
    if (posix) expect((await stat(old)).mode & 0o111).toBe(0);
  });

  it('looks again before the rename: the open file put there meanwhile is not replaced', async () => {
    const h = await open('.lila', {}, { mark: async () => { await link(join(tmp, 'hotel.lila'), join(tmp, 'copy.bin')); } });
    await expect(h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))).rejects.toThrow(invalid);
    expect((await readdir(tmp)).filter((name) => name.startsWith('.lila-export'))).toEqual([]);
  });

  it('is null when the dialog is cancelled, with nothing written', async () => {
    const h = await open('folder', {}, { chosen: null });
    const before = await snapshot(tmp);
    expect(await h.files.export(h.ask(FORM, hashOf(ENTRY.pdf)))).toBeNull();
    expect(await snapshot(tmp)).toEqual(before);
  });
});

describe('the temporary folders (#939)', () => {
  it('go at quit, and those of a crashed session at the next launch', async () => {
    const record = join(tmp, 'userData', 'opened.txt');
    const crashed = createOpenedFolders(record, temp);
    const copy = join(await crashed.fresh(), 'a.pdf');
    await writeFile(copy, 'a');
    await chmod(copy, 0o400);
    const next = createOpenedFolders(record, temp);
    await next.clean();
    expect(await readdir(temp)).toEqual([]);
    expect(await readdir(join(tmp, 'userData'))).toEqual([]);
    await next.fresh();
    expect(await readdir(temp)).toHaveLength(1);
    await next.clean();
    expect(await readdir(temp)).toEqual([]);
    // Nothing opened, no record: nothing to do.
    await next.clean();
    // The system cleaned its temporary folder during the session.
    await next.fresh();
    await rm(temp, { recursive: true });
    await mkdir(temp);
    expect((await stat(await next.fresh())).isDirectory()).toBe(true);
  });

  it('one asked for while they are deleted is deleted too, or not made', async () => {
    const record = join(tmp, 'userData', 'opened.txt');
    for (let turn = 0; turn < 60; turn++) {
      const folders = createOpenedFolders(record, temp);
      await writeFile(join(await folders.fresh(), 'a'), 'a');
      const before = turn % 3 === 0 ? folders.fresh().catch(() => null) : undefined;
      const cleaning = turn % 2 === 0 ? folders.close() : folders.clean();
      for (let wait = 0; wait < turn % 10; wait++) await new Promise((resolve) => setImmediate(resolve));
      const late = await folders.fresh().catch(() => null);
      await Promise.all([before, cleaning]);
      const there = await readdir(temp);
      expect(there, String(turn)).toHaveLength(late === null ? 0 : 1);
      if (turn % 2 === 0) expect(late).toBeNull();
      // Whatever is there is recorded: the next launch deletes it.
      for (const name of there) expect(await readFile(record, 'utf8')).toContain(name);
      await createOpenedFolders(record, temp).clean();
      expect(await readdir(temp)).toEqual([]);
    }
  });

  it.skipIf(!posix)('are found again under a path with a line break, and after a line cut by a crash', async () => {
    const record = join(tmp, 'userData', 'opened.txt');
    const odd = join(temp, 'a\n"b');
    await mkdir(odd);
    await writeFile(record, '"/cut');
    await createOpenedFolders(record, odd).fresh();
    expect(await readdir(odd)).toHaveLength(1);
    await createOpenedFolders(record, temp).clean();
    expect(await readdir(odd)).toEqual([]);
    expect(await readdir(join(tmp, 'userData'))).toEqual([]);
  });

  it.skipIf(!posix)('nothing that is not in the record, or is a link, is touched', async () => {
    const record = join(tmp, 'userData', 'opened.txt');
    const uuid = '00000000-0000-4000-8000-00000000000';
    const mine = join(tmp, 'mine');
    await mkdir(mine);
    await writeFile(join(mine, 'keep'), 'keep');
    // Named as ours, not recorded; recorded, but a link; inside a linked folder; and not our name.
    await mkdir(join(temp, `lila-open-${uuid}1`));
    await symlink(mine, join(temp, `lila-open-${uuid}2`));
    await mkdir(join(mine, `lila-open-${uuid}3`));
    await symlink(mine, join(temp, 'way'));
    await writeFile(record, [join(temp, `lila-open-${uuid}2`), join(temp, 'way', `lila-open-${uuid}3`), mine, `lila-open-${uuid}1`, '..', '', 7, null].map((line) => JSON.stringify(line)).concat('{', join(temp, `lila-open-${uuid}1`)).join('\n'));
    const before = await readdir(temp);
    await createOpenedFolders(record, temp).clean();
    expect(await readdir(temp)).toEqual(before);
    expect((await readdir(mine)).sort()).toEqual(['keep', `lila-open-${uuid}3`]);
    // A link inside one of ours goes; what it leads to stays.
    const folders = createOpenedFolders(record, temp);
    await symlink(mine, join(await folders.fresh(), 'link'));
    await folders.clean();
    expect(await readFile(join(mine, 'keep'), 'utf8')).toBe('keep');
    expect(await readdir(temp)).toEqual(before);
  });
});

