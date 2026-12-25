// @vitest-environment jsdom
/**
 * #940 (RM-04 § 4.3, § 5.3, § 6, § 9.1, § 16): the browser keeps, writes, drops and hands over
 * attached files. The File System Access handles are doubles that hold what was written to them; a
 * reload is new modules over the same `localStorage` and byte store. The real page is checked apart.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVE_BYTES, ARCHIVE_ENTRIES, attachFile, attachmentOf, decodeLila, detachFile, encodeLila, referredEntries, type AttachmentRef } from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FOREIGN } from '../../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { ATTACHMENT as BIT_FLIPPED, damagedHotel, MAP } from '../../../../packages/engine/test/project/fixtures/damaged-hotel.js';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { settleSave } from './attachments';
import type { BrowserStore as Store } from './BrowserStore';
import { MemoryKeptStore } from './keptStore';
import type { ProjectDocument } from './ProjectStore';

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const HOTEL = attachmentsHotel();
const FILES = attachmentsHotelEntries();
const PDF = FILES[ENTRY.pdf]!;
const TXT = FILES[ENTRY.txt]!;
const HOTEL_ID = decodeLila(HOTEL).id;
const PDF_ENTRY = 'attachments/96bc6c1cc6e97d9f87ca5163a8cca50c465a4dace6aa6836ccb27a4f03a9af12.pdf';
const BLANK: ProjectDocument = { version: 1, id: 'nuevo', name: 'Nuevo', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
/** A project of its own with one document, `id`. */
const withDocument = (id = 'form', project = 'nuevo'): ProjectDocument => ({ ...BLANK, id: project, formatVersion: 3, catalog: [{ type: 'document', id, name: 'Form', revision: 1 }] });

type Report = WriteReport;
type Entries = Record<string, Uint8Array>;

/** A `FileSystemFileHandle` whose file is what was last written to it. */
function handle(name: string, content: Uint8Array = new Uint8Array(0)) {
  const h = {
    name, content, mtime: 1_000, writes: 0, permission: 'granted' as PermissionState, fails: false,
    getFile: async () => new File([h.content as BlobPart], name, { lastModified: h.mtime }),
    queryPermission: async () => h.permission,
    requestPermission: async () => h.permission,
    createWritable: async () => {
      let next: Uint8Array | null = null;
      return {
        write: async (data: BlobPart) => { if (h.fails) throw new Error('disk full'); next = data as Uint8Array; },
        close: async () => { h.content = next!; h.mtime += 1_000; h.writes++; },
        abort: async () => undefined,
      };
    },
    entries: (): Entries => unzipSync(h.content),
  };
  return h;
}

let downloads: { blob: Blob; name: string }[];
let revoked: ReturnType<typeof vi.fn>;
let blobs: Blob[];
let BrowserStore: typeof Store;
let setLocale: (locale: 'en' | 'es') => void;

/** A new page: what the modules hold in memory is gone. */
async function newPage(): Promise<void> {
  vi.resetModules();
  ({ BrowserStore } = await import('./BrowserStore'));
  ({ setLocale } = await import('../i18n'));
}

beforeEach(async () => {
  localStorage.clear();
  await newPage();
  downloads = [];
  blobs = [];
  revoked = vi.fn();
  vi.stubGlobal('URL', { ...URL, createObjectURL: (blob: Blob) => { blobs.push(blob); return `blob:mock/${blobs.length}`; }, revokeObjectURL: revoked });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect([this.href, this.target]).toEqual([`blob:mock/${blobs.length}`, '']);
    downloads.push({ blob: blobs.at(-1)!, name: this.download });
  });
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Answers the page's file input with `file`. */
function pick(file: File | null): void {
  const input = document.body.querySelector<HTMLInputElement>('input[type="file"]')!;
  if (file === null) { input.dispatchEvent(new Event('cancel')); return; }
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}
const file = (bytes: Uint8Array | string, name: string): File => new File([bytes as BlobPart], name);

/** What the form of #941 does: stage, then set the field. */
async function attach(store: Store, doc: ProjectDocument, id: string, picked: File): Promise<ProjectDocument> {
  const staging = store.stage(doc.id, id);
  pick(picked);
  const ref = (await staging)!;
  const { revision } = doc.catalog!.find((o) => o.id === id && o.type === 'document')!;
  const next = attachFile(doc, store.presentEntries(), { id, baseRevision: revision, name: ref.name, size: ref.size, sha256: ref.sha256 });
  expect(attachmentOf(next.object)).toEqual(ref);
  return next.document;
}
const detach = (doc: ProjectDocument, ...ids: string[]): ProjectDocument =>
  ids.reduce((d, id) => detachFile(d, { id, baseRevision: d.catalog!.find((o) => o.id === id && o.type === 'document')!.revision }).document, doc);
/** Every referrer of the PDF of the hotel, the document with a broken field that names its hash included. */
const PDF_USERS = ['document-x9d2k7m4q1wa', 'constructor', 'document-trav'] as const;

async function save(store: Store, doc: ProjectDocument, options: { saveAs?: boolean } = {}): Promise<Report> {
  const onReport = vi.fn<(report: Report) => void>();
  expect(await store.saveProject(doc, { ...options, onReport })).not.toBeNull();
  expect(onReport).toHaveBeenCalledTimes(1);
  return onReport.mock.calls[0]![0];
}
const downloaded = async (): Promise<Entries> => unzipSync(new Uint8Array(await downloads.at(-1)!.blob.arrayBuffer()));
async function reloaded(kept: MemoryKeptStore): Promise<Store> {
  await newPage();
  return new BrowserStore(undefined, kept);
}
/** Every entry of the hotel but those of `except`, the same bytes in `written`. Catalog objects changed by a test are its `except`. */
function expectOthers(written: Entries, except: readonly string[] = [], source: Entries = unzipSync(HOTEL)): void {
  for (const [name, bytes] of Object.entries(source)) {
    if (except.includes(name) || name === 'lila-project.json' || name.endsWith('.DS_Store')) continue;
    expect(written[name] === undefined ? 'missing' : sha(written[name]), name).toBe(sha(bytes));
  }
}
const objects = (...ids: string[]): string[] => ids.map((id) => `catalog/document/${id}.json`);

describe('staging a picked file (§ 6.1)', () => {
  it('answers with the field to set, for the file input of the page; a cancel is null', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const cancelled = store.stage('nuevo', 'form');
    expect(document.body.querySelector<HTMLInputElement>('input[type="file"]')!.accept.split(',')).toEqual(expect.arrayContaining(['.pdf', '.png', '.docx']));
    pick(null);
    expect(await cancelled).toBeNull();
    const staging = store.stage('nuevo', 'form');
    pick(file(PDF, 'Cafe\u0301.PDF'));
    expect(await staging).toEqual<AttachmentRef>({ file: PDF_ENTRY, name: 'Caf\u00e9.PDF', mediaType: 'application/pdf', size: 22, sha256: sha(PDF) });
  });

  it('refuses name, type, empty and size before reading a byte, and a file that cannot be read', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const arrayBuffer = vi.fn(async (): Promise<ArrayBuffer> => { throw new DOMException('gone', 'NotReadableError'); });
    const refuse = async (name: string, size: number): Promise<unknown> => {
      const staging = store.stage('nuevo', 'form');
      pick({ name, size, arrayBuffer } as unknown as File);
      return staging.then(() => 'staged', (error: { problem: unknown }) => error.problem);
    };
    expect(await refuse('a\u202e.pdf', 1)).toEqual({ reason: 'name', name: 'a\u202e.pdf' });
    expect(await refuse('README', 1)).toEqual({ reason: 'no-extension', name: 'README' });
    expect(await refuse('run.exe', 1)).toEqual({ reason: 'type-not-allowed', name: 'run.exe' });
    expect(await refuse('a.pdf', 0)).toEqual({ reason: 'empty', name: 'a.pdf' });
    expect(await refuse('a.pdf', 20_971_521)).toEqual({ reason: 'too-large', limit: 20_971_520, name: 'a.pdf' });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(await refuse('a.pdf', 20_971_520)).toEqual({ reason: 'unreadable', name: 'a.pdf' });
    // The limit is that of the open repository, as last read or saved.
    const doc = { ...withDocument(), limits: { attachmentBytes: 21 } };
    await store.openHandle(handle('N.lila', encodeLila(doc)));
    expect(await refuse('a.pdf', 22)).toEqual({ reason: 'too-large', limit: 21, name: 'a.pdf' });
    await save(store, { ...doc, limits: { attachmentBytes: 22 } });
    expect(await refuse('a.pdf', 23)).toEqual({ reason: 'too-large', limit: 22, name: 'a.pdf' });
  });
});

describe('what a copy keeps (#1309)', () => {
  it('the files attached since the last save, not those no document names; nothing is written or changed', async () => {
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = await attach(store, withDocument(), 'form', file(PDF, 'a.pdf'));
    const staging = store.stage(doc.id, 'other');
    pick(file(TXT, 'b.txt'));
    await staging;
    expect(Object.keys((await store.keptForCopy(doc))!.entries)).toEqual([PDF_ENTRY]);
    expect(await store.keptForCopy(withDocument())).toBeNull();
    expect([store.presentEntries(), downloads, kept.keys()]).toEqual([[], [], []]);
  });

  it('over a file saved in place it leaves out what that save would remove', async () => {
    const h = handle('H.lila', HOTEL);
    vi.stubGlobal('showSaveFilePicker', vi.fn());
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const doc = (await store.openHandle(h))!;
    const without = detach(doc, ...PDF_USERS.filter((id) => id !== 'document-trav'));
    const trimmed = { ...without, catalog: without.catalog!.filter((o) => o.id !== 'document-trav') };
    const entries = Object.keys((await store.keptForCopy(trimmed))!.entries);
    expect(entries).not.toContain(ENTRY.pdf);
    expect(entries).toContain(ENTRY.txt);
    expect([h.writes, store.presentEntries().some((e) => e.file === ENTRY.pdf)]).toEqual([0, true]);
  });
});

describe('a reload (§ 5.3)', () => {
  it('(a) stage, Save, reload, Save: the file holds the entry', async () => {
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = await attach(store, withDocument(), 'form', file(PDF, 'Check-in form.pdf'));
    expect((await save(store, doc)).attachmentsWritten).toEqual([PDF_ENTRY]);
    expect(await store.recoveryNotice('nuevo')).toBeNull();
    const again = await reloaded(kept);
    expect(await again.missingKeptEntries('nuevo')).toEqual({ entries: [], objects: 0 });
    expect(again.presentEntries()).toEqual([{ file: PDF_ENTRY, size: 22 }]);
    await save(again, again.restoreSession()!);
    expect(downloads).toHaveLength(2);
    expect(sha((await downloaded())[PDF_ENTRY]!)).toBe(sha(PDF));
  });

  it('(b) stage and reload without saving: the last saved document, and the next Save writes no new entry', async () => {
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = withDocument();
    await store.saveProject(doc);
    await attach(store, doc, 'form', file(PDF, 'a.pdf'));
    expect(kept.keys()).toEqual([]);
    const again = await reloaded(kept);
    expect(again.restoreSession()).toEqual(doc);
    await save(again, again.restoreSession()!);
    expect(Object.keys(await downloaded()).filter((n) => n.startsWith('attachments/'))).toEqual([]);
  });

  it('a file staged but not referred to is not written either', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    await attach(store, withDocument(), 'form', file(PDF, 'a.pdf'));
    expect((await save(store, withDocument())).attachmentsWritten).toEqual([]);
    expect(Object.keys(await downloaded()).filter((n) => n.startsWith('attachments/'))).toEqual([]);
  });

  it.each([['blocked', false], ['out of quota', true]] as const)('IndexedDB %s: the save stands and warns once; after the reload, what is missing is named before the next Save', async (_case, available) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = (): MemoryKeptStore => {
      const kept = new MemoryKeptStore(available);
      kept.save = async () => 'failed';
      return kept;
    };
    for (const [locale, S] of [['es', es], ['en', en]] as const) {
      setLocale(locale);
      localStorage.clear();
      const store = new BrowserStore(undefined, broken());
      const doc = await attach(store, withDocument(), 'form', file(PDF, 'a.pdf'));
      await save(store, doc);
      expect(await store.recoveryNotice('nuevo')).toBe(S.app.avisoEntradasSinRecuperacion('"a.pdf" ("Form")'));
      await save(store, doc);
      expect(await store.recoveryNotice('nuevo')).toBeNull();
    }
    const again = await reloaded(broken());
    expect(await again.missingKeptEntries('nuevo')).toEqual({ entries: [PDF_ENTRY], objects: 0 });
    expect((await save(again, again.restoreSession()!)).attachmentsNotIncluded).toEqual([PDF_ENTRY]);
    // What the app already said when it opened a file, its save does not repeat.
    const opening = new BrowserStore(undefined, broken());
    const doc = await opening.openHandle(handle('Hotel.lila', HOTEL));
    await save(opening, doc);
    // A database that opens and then refuses the write: the open could not know.
    expect(await opening.recoveryNotice(doc.id)).toEqual(available ? expect.stringMatching(/these files: "[^/]*$/) : null);
  });

  it('the recovery warning names only what is new, and no attachment that no document names', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let store = new BrowserStore(undefined, new MemoryKeptStore(false));
    const first = await attach(store, withDocument(), 'form', file(PDF, 'a.pdf'));
    const second = await attach(store, first, 'form', file(TXT, 'b.txt'));
    const says = async (doc: ProjectDocument): Promise<string | null> => { await save(store, doc); return store.recoveryNotice('nuevo'); };
    expect(await says(second)).toBe(en.app.avisoEntradasSinRecuperacion('"b.txt" ("Form")'));
    expect(await says(first)).toBe(en.app.avisoEntradasSinRecuperacion('"a.pdf" ("Form")'));
    // Both are in the file still, a download being a copy: one is nobody's, and neither is news.
    expect(await says(second)).toBeNull();
    // Read from a file and removed: not said while no document names it, and news once an undo does.
    const refused = new MemoryKeptStore();
    refused.save = async () => 'failed';
    store = new BrowserStore(undefined, refused);
    const doc = await store.openHandle(handle('N.lila', new Uint8Array(await downloads[1]!.blob.arrayBuffer())));
    expect(await says(detach(doc, 'form'))).toBeNull();
    expect(await says(doc)).toBe(en.app.avisoEntradasSinRecuperacion('"a.pdf" ("Form")'));
  });
});

describe('what a save writes and removes (§ 4.3, § 9.1)', () => {
  async function opened() {
    const original = handle('Hotel.lila', HOTEL);
    const other = handle('Copy.lila');
    const picker = vi.fn(async () => other);
    vi.stubGlobal('showSaveFilePicker', picker);
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = await store.openHandle(original);
    return { original, other, picker, kept, store, doc };
  }

  it('in place: the entry goes with its last referrer and comes back with an undo, even after a save', async () => {
    const { original, picker, store, doc } = await opened();
    // One of its three referrers less: it stays.
    expect((await save(store, detach(doc, 'constructor'))).attachmentsRemoved).toEqual([]);
    expect(await save(store, detach(doc, ...PDF_USERS))).toEqual({ attachmentsWritten: [], attachmentsRemoved: [ENTRY.pdf], attachmentsNotIncluded: [`attachments/${'0'.repeat(64)}.pdf`], attachmentsDamaged: [] });
    expect(original.entries()[ENTRY.pdf]).toBeUndefined();
    expectOthers(original.entries(), [ENTRY.pdf, ...objects(...PDF_USERS)]);
    // Gone from the file, not from the session: the restored document can still hand it over.
    expect(store.presentEntries().map(({ file: name }) => name)).not.toContain(ENTRY.pdf);
    await store.export('constructor', sha(PDF), HOTEL_ID);
    expect(downloads.at(-1)!.name).toBe('Copy.pdf');
    expect((await save(store, doc)).attachmentsWritten).toEqual([ENTRY.pdf]);
    expect(sha(original.entries()[ENTRY.pdf]!)).toBe(sha(PDF));
    expectOthers(original.entries());
    expect(picker).not.toHaveBeenCalled();
  });

  it.each(['download', 'new file', 'Save As'] as const)('a copy by %s removes nothing', async (way) => {
    const { original, other, store, doc } = await opened();
    if (way === 'download') vi.stubGlobal('showSaveFilePicker', undefined);
    if (way === 'new file') original.permission = 'denied';
    const report = await save(store, detach(doc, ...PDF_USERS), { saveAs: way === 'Save As' });
    const written = way === 'download' ? await downloaded() : other.entries();
    expect(report.attachmentsRemoved).toEqual([]);
    expect(report.attachmentsWritten).toEqual(Object.values(ENTRY).sort());
    expectOthers(written, objects(...PDF_USERS));
    expect(original.writes).toBe(0);
    if (way === 'download') return;
    // The new file is the open one now, and nothing refers to the entry in it: it is not removed later either.
    expect((await save(store, detach(doc, ...PDF_USERS))).attachmentsRemoved).toEqual([]);
    expect(other.writes).toBe(2);
    expect(other.entries()[ENTRY.pdf]).toBeDefined();
  });

  it('write access lost while the file was prepared: the bytes of a save in place are not the ones the copy gets', async () => {
    const { original, other, store, doc } = await opened();
    const createWritable = original.createWritable;
    original.createWritable = async () => { throw new DOMException('no', 'NotAllowedError'); };
    const report = await save(store, detach(doc, ...PDF_USERS));
    expect(report.attachmentsRemoved).toEqual([]);
    expect(other.entries()[ENTRY.pdf]).toBeDefined();
    original.createWritable = createWritable;
  });

  it('a file changed by another program while the save was prepared is not written over', async () => {
    const { original, store, doc } = await opened();
    // The first look finds it as it was read; the second, just before the write, does not.
    const { getFile } = original;
    let looks = 0;
    original.getFile = async () => { if (++looks === 2) original.mtime += 1; return getFile(); };
    await expect(store.saveProject(doc)).rejects.toThrow('Hotel.lila');
    expect([looks, original.writes]).toEqual([2, 0]);
  });

  it('a broken catalog file whose text holds the hash keeps the entry; so does one that is damaged', async () => {
    const referrers = objects(...PDF_USERS);
    const broken = 'catalog/document/broken.json';
    for (const [text, flip] of [[`{ "sha256": "${sha(PDF)}"`, false], ['{ cut short, says nothing', true]] as const) {
      const bytes = zipSync({ ...FILES, [broken]: strToU8(text) }, { level: 0 });
      if (flip) bytes[Buffer.from(bytes).indexOf(text)]! ^= 1;
      const original = handle('Hotel.lila', bytes);
      vi.stubGlobal('showSaveFilePicker', vi.fn());
      const store = new BrowserStore(undefined, new MemoryKeptStore());
      const report = await save(store, detach(await store.openHandle(original), ...PDF_USERS));
      expect(report.attachmentsRemoved, text).toEqual([]);
      expect(report.damagedCarried, text).toEqual(flip ? [broken] : undefined);
      expectOthers(original.entries(), referrers);
    }
  });

  it.each(['in place', 'download'] as const)('the right file again replaces a damaged one, %s, also after a removal', async (way) => {
    const changed = TXT.slice();
    changed[0]! ^= 1;
    const original = handle('Hotel.lila', attachmentsHotel({ [ENTRY.txt]: changed }));
    vi.stubGlobal('showSaveFilePicker', way === 'in place' ? vi.fn() : undefined);
    const written = async (): Promise<Entries> => (way === 'in place' ? original.entries() : downloaded());
    const open = async (): Promise<[Store, ProjectDocument]> => {
      const store = new BrowserStore(undefined, new MemoryKeptStore());
      return [store, await store.openHandle(original)];
    };
    let [store, doc] = await open();
    await expect(store.export('document-txt', sha(TXT), HOTEL_ID)).rejects.toMatchObject({ problem: { reason: 'hash-mismatch' } });
    // As found it is copied and reported, never dropped.
    const copied = await save(store, doc, { saveAs: false });
    if (way === 'download') expect(copied.attachmentsDamaged).toEqual([ENTRY.short, ENTRY.txt]);
    expect(sha((await written())[ENTRY.txt]!)).toBe(sha(changed));
    let report = await save(store, await attach(store, doc, 'document-txt', file(TXT, 'quiet-hours.txt')));
    expect([report.attachmentsWritten.includes(ENTRY.txt), report.attachmentsDamaged.includes(ENTRY.txt)]).toEqual([true, false]);
    expect(sha((await written())[ENTRY.txt]!)).toBe(sha(TXT));
    expectOthers(await written(), [ENTRY.txt, ...objects('document-txt')]);

    original.content = attachmentsHotel({ [ENTRY.txt]: changed });
    [store, doc] = await open();
    const removed = detach(doc, 'document-txt');
    report = await save(store, removed);
    expect(report.attachmentsRemoved).toEqual(way === 'in place' ? [ENTRY.txt] : []);
    report = await save(store, await attach(store, removed, 'document-txt', file(TXT, 'quiet-hours.txt')));
    expect([report.attachmentsWritten.includes(ENTRY.txt), report.attachmentsDamaged.includes(ENTRY.txt)]).toEqual([true, false]);
    expect(sha((await written())[ENTRY.txt]!)).toBe(sha(TXT));
  });

  it('held bytes replace those of the file only when they are right and the file\'s are not', async () => {
    const doc = decodeLila(HOTEL);
    const refs = doc.catalog!.flatMap((object) => attachmentOf(object) ?? []);
    const [right, wrong, other] = [TXT, strToU8('wrong'), strToU8('other')];
    for (const [carried, held, written, damaged] of [
      [right, wrong, right, false], [right, TXT.slice(), right, false], [wrong, other, wrong, true], [wrong, right, right, false], [undefined, wrong, wrong, true],
    ] as const) {
      const kept = { entries: carried === undefined ? {} : { [ENTRY.txt]: carried }, objects: {}, slugs: [] };
      for (const baseline of [referredEntries(doc.catalog!), null]) {
        const { preserved, report } = await settleSave(doc, refs, kept, { held: new Map([[ENTRY.txt, held]]), baseline, damaged: new Map() });
        expect(preserved!.entries[ENTRY.txt]).toBe(written);
        expect(report.attachmentsDamaged).toEqual(damaged ? [ENTRY.txt] : []);
        // In place, only what the save changed; in a copy, all it wrote.
        expect(report.attachmentsWritten).toEqual(baseline === null || written !== carried ? [ENTRY.txt] : []);
      }
    }
  });

  it('a save that fails or is cancelled changes neither the held bytes, the baseline nor the mirrors', async () => {
    const { original, kept, picker, store, doc } = await opened();
    await save(store, doc);
    await vi.waitFor(() => expect(kept.keys().length).toBeGreaterThan(0));
    const mirrors = (): unknown => [localStorage.getItem('lila.project.v1'), localStorage.getItem('lila.kept.v1'), JSON.stringify(kept.keys()), store.presentEntries()];
    const before = mirrors();
    const next = await attach(store, detach(doc, 'document-txt'), 'document-miss', file('new', 'n.txt'));
    const onReport = vi.fn();
    original.fails = true;
    await expect(store.saveProject(next, { onReport })).rejects.toThrow('disk full');
    picker.mockRejectedValueOnce(new DOMException('closed', 'AbortError'));
    expect(await store.saveProject(next, { saveAs: true, onReport })).toBeNull();
    expect(onReport).not.toHaveBeenCalled();
    expect(mirrors()).toEqual(before);
    // The baseline is still what the file holds: the same save removes and adds the same.
    original.fails = false;
    const added = `attachments/${sha(strToU8('new'))}.txt`;
    expect(await save(store, next)).toMatchObject({ attachmentsWritten: [added], attachmentsRemoved: [ENTRY.txt] });
    expect(sha(original.entries()[added]!)).toBe(sha(strToU8('new')));
  });

  it('a save refused for the size of the archive never opens the picker', async () => {
    const picker = vi.fn();
    vi.stubGlobal('showSaveFilePicker', picker);
    const scenarios = Object.fromEntries(Array.from({ length: ARCHIVE_ENTRIES }, (_, i) => [`s${i}.scenario.json`, { version: 1 }]));
    await expect(new BrowserStore(undefined, new MemoryKeptStore()).saveProject({ ...BLANK, scenarios } as ProjectDocument)).rejects.toThrow(/65[ \u00a0,]535/);
    expect(picker).not.toHaveBeenCalled();
  }, 60_000);

  it('entries that do not match their checksum are named by the save that writes them as found', async () => {
    const original = handle('Hotel.lila', damagedHotel());
    vi.stubGlobal('showSaveFilePicker', vi.fn());
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    expect((await save(store, await store.openHandle(original))).damagedCarried).toEqual([BIT_FLIPPED, MAP].sort());
  });

  it('a new version and a new attachment are saved together, and both stay with the next saves (#1233)', async () => {
    const [fixture] = Object.values(import.meta.glob<{ versionsHotelLila: () => Promise<Uint8Array<ArrayBuffer>> }>('../../../../packages/engine/test/project/fixtures/versions-hotel.ts'));
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const h = handle('V.lila', await (await fixture!()).versionsHotelLila());
    vi.stubGlobal('showSaveFilePicker', async () => h);
    const read = await store.openHandle(h);
    const id = 'version-new000000000', frozen = `records/process-version/${id}/model.bpmn`, model = 'new model';
    const card = { ...read.versions!.find((v) => v.id === 'constructor')!, id, files: [{ name: 'model.bpmn', size: model.length, sha256: sha(strToU8(model)) }] };
    const withForm = { ...read, catalog: [...(read.catalog ?? []), ...withDocument().catalog!], versions: [...read.versions!, card], versionContents: { [id]: { model, scenarios: {} } } };
    const doc = await attach(store, withForm, 'form', file(PDF, 'a.pdf'));
    const saved = (await store.saveProject(doc))!;
    expect(saved.versionContents).toBeUndefined();
    for (const next of [saved, detach(saved, 'form'), saved]) {
      await store.saveProject(next);
      const entries = h.entries();
      expect(new TextDecoder().decode(entries[frozen])).toBe(model);
      expect(entries[PDF_ENTRY] && sha(entries[PDF_ENTRY])).toBe(next === saved ? sha(PDF) : undefined);
    }
  });
});

describe('which project the bytes belong to', () => {
  const other = encodeLila({ ...withDocument('form', 'other'), name: 'Other' });

  it('opening another project empties the store; one that does not open, unread or undone, does not', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const doc = await attach(store, await store.openHandle(handle('Hotel.lila', HOTEL)), 'document-miss', file('new', 'n.txt'));
    const added = `attachments/${sha(strToU8('new'))}.txt`;
    await expect(store.openHandle(handle('Broken.lila', strToU8('no zip')))).rejects.toThrow();
    await store.openHandle(handle('Other.lila', other));
    // Read, not on screen yet: the files are still those of the project that is, and of no other.
    await store.export('document-txt', sha(TXT), HOTEL_ID);
    await expect(store.export('document-txt', sha(TXT), 'other')).rejects.toMatchObject({ problem: { reason: 'missing' } });
    store.undoOpen();
    // The same repository read again, from a file without one of its entries, and undone.
    const { [ENTRY.txt]: _gone, ...less } = FILES;
    await store.openHandle(handle('Older.lila', zipSync(less)));
    expect(store.presentEntries().map(({ file: name }) => name)).not.toContain(ENTRY.txt);
    store.undoOpen();
    await save(store, doc);
    expect(sha((await downloaded())[added]!)).toBe(sha(strToU8('new')));
    expectOthers(await downloaded(), objects('document-miss'));

    await store.openHandle(handle('Other.lila', other));
    await save(store, decodeLila(other));
    await expect(store.export('document-miss', sha(strToU8('new')), HOTEL_ID)).rejects.toMatchObject({ problem: { reason: 'missing' } });
    expect((await save(store, doc)).attachmentsNotIncluded).toContain(added);
  });

  it('a gallery example opened again is a new project: nothing attached to the one before it', async () => {
    const kept = new MemoryKeptStore();
    let store = new BrowserStore(undefined, kept);
    // What the app does with an example, whose id is fixed: show it, then `forget`.
    const example = withDocument('form', 'example');
    store.forget();
    const doc = await attach(store, example, 'form', file(PDF, 'a.pdf'));
    await save(store, doc);
    const fresh = async (): Promise<void> => {
      store.forget();
      expect(store.presentEntries()).toEqual([]);
      await expect(store.export('form', sha(PDF), 'example')).rejects.toMatchObject({ problem: { reason: 'missing' } });
      await save(store, example);
      expect(Object.keys(await downloaded()).filter((name) => name.startsWith('attachments/'))).toEqual([]);
    };
    await fresh();
    await save(store, await attach(store, example, 'form', file(PDF, 'a.pdf')));
    await store.recoveryNotice('example');
    store = await reloaded(kept);
    await fresh();
  });

  /** The hotel as it was before its PDF, which the newer copy has: the same project id. */
  function older(): Entries {
    const { [ENTRY.pdf]: _pdf, ...entries } = FILES;
    for (const id of PDF_USERS) entries[`catalog/document/${id}.json`] = strToU8(JSON.stringify({ type: 'document', id, name: 'D', revision: 1 }));
    return entries;
  }

  it('a newer copy of the same project opened over it: a file only it had, detached, leaves it with the save', async () => {
    vi.stubGlobal('showSaveFilePicker', vi.fn());
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    await store.openHandle(handle('Before.lila', zipSync(older())));
    const newer = handle('Newer.lila', HOTEL);
    const doc = await store.openHandle(newer);
    expect((await save(store, detach(doc, ...PDF_USERS))).attachmentsRemoved).toEqual([ENTRY.pdf]);
    expect(newer.entries()[ENTRY.pdf]).toBeUndefined();
    expectOthers(newer.entries(), [ENTRY.pdf, ...objects(...PDF_USERS)]);
  });

  it('a copy of the same project that did not open, taken back: the save goes to the file on screen and loses nothing', async () => {
    vi.stubGlobal('showSaveFilePicker', vi.fn());
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const before = handle('Before.lila', HOTEL);
    const failed = handle('Failed.lila', zipSync(older()));
    const doc = await store.openHandle(before);
    await store.openHandle(failed);
    store.undoOpen();
    const report = await save(store, detach(doc, 'document-txt'));
    expect([report.attachmentsRemoved, failed.writes, before.writes]).toEqual([[ENTRY.txt], 0, 1]);
    expect(sha(before.entries()[ENTRY.pdf]!)).toBe(sha(PDF));
    expectOthers(before.entries(), [ENTRY.txt, ...objects('document-txt')]);
  });

  it('a project read over itself waits for what a reload is still bringing back', async () => {
    const kept = new MemoryKeptStore();
    let store = new BrowserStore(undefined, kept);
    await save(store, await attach(store, withDocument(), 'form', file(PDF, 'a.pdf')));
    await store.recoveryNotice('nuevo');
    store = await reloaded(kept);
    const load = kept.load.bind(kept);
    let answer = (): void => {};
    const asked = new Promise<void>((resolve) => { kept.load = async (id, token) => { resolve(); await new Promise<void>((r) => { answer = r; }); return load(id, token); }; });
    const missing = store.missingKeptEntries('nuevo');
    await asked;
    const opening = store.openHandle(handle('N.lila', encodeLila(withDocument())));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    answer();
    await Promise.all([missing, opening]);
    store.undoOpen();
    expect(store.presentEntries()).toEqual([{ file: PDF_ENTRY, size: 22 }]);
  });

  it('a New that was cancelled leaves the bytes of the project on screen', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const doc = await attach(store, withDocument(), 'form', file(PDF, 'a.pdf'));
    vi.stubGlobal('showSaveFilePicker', vi.fn(async () => { throw new DOMException('closed', 'AbortError'); }));
    expect(await store.createProject({ ...BLANK, id: 'otro' })).toBeNull();
    vi.stubGlobal('showSaveFilePicker', undefined);
    await save(store, doc);
    expect((await downloaded())[PDF_ENTRY]).toBeDefined();
  });

  it('two tabs: the last to save has the mirror, and a reload takes nothing of the other (§ 5.3)', async () => {
    const kept = new MemoryKeptStore();
    const one = new BrowserStore(undefined, kept);
    const two = await reloaded(kept);
    await save(one, await attach(one, withDocument(), 'form', file(PDF, 'a.pdf')));
    const mine = await attach(two, withDocument(), 'form', file(TXT, 'b.txt'));
    await save(two, mine);
    await two.recoveryNotice('nuevo');
    const again = await reloaded(kept);
    expect(again.restoreSession()).toEqual(mine);
    expect(await again.missingKeptEntries('nuevo')).toEqual({ entries: [], objects: 0 });
    expect(again.presentEntries()).toEqual([{ file: ENTRY.txt, size: TXT.length }]);
    // Each tab still has its own bytes.
    await save(one, one.restoreSession()!);
    expect(Object.keys(await downloaded())).toContain(PDF_ENTRY);
  });

  it('a document called `constructor` and a project called `__proto__` lose nothing', async () => {
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = await attach(store, withDocument('constructor', '__proto__'), 'constructor', file(PDF, 'a.pdf'));
    await save(store, doc);
    await store.recoveryNotice('__proto__');
    expect(new Set(kept.keys().map(([project]) => project))).toEqual(new Set([sha(strToU8('__proto__'))]));
    const again = await reloaded(kept);
    await again.export('constructor', sha(PDF), '__proto__');
    expect(downloads.at(-1)!.name).toBe('a.pdf');
    await save(again, again.restoreSession()!);
    expect(sha((await downloaded())[PDF_ENTRY]!)).toBe(sha(PDF));
  });
});

describe('handing a file over (§ 6.3, § 16)', () => {
  /** The hotel with the names `names` gives its documents. */
  async function hotel(names: Record<string, string> = {}): Promise<Store> {
    const entries = { ...FILES };
    for (const [id, name] of Object.entries(names)) {
      const path = `catalog/document/${id}.json`;
      const object = JSON.parse(new TextDecoder().decode(entries[path])) as { attachment: object };
      entries[path] = strToU8(JSON.stringify({ ...object, attachment: { ...object.attachment, name } }));
    }
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    await store.openHandle(handle('Hotel.lila', zipSync(entries)));
    return store;
  }

  it('is a download of plain bytes with a safe name, whose URL is revoked and never opened', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const store = await hotel({ 'document-txt': '../../etc/passwd.txt', 'document-svg': 'x.svg.exe' });
    const here = location.href;
    for (const [id, entry, name] of [['document-txt', ENTRY.txt, '_.._etc_passwd.txt'], ['document-svg', ENTRY.svg, 'x.svg.exe.svg'], ['document-exe', ENTRY.exe, 'tool.exe']] as const) {
      expect(await store.export(id, sha(FILES[entry]!), HOTEL_ID)).toEqual({ marked: true });
      const { blob, name: given } = downloads.at(-1)!;
      expect([given, blob.type, sha(new Uint8Array(await blob.arrayBuffer()))]).toEqual([name, 'application/octet-stream', sha(FILES[entry]!)]);
      expect(revoked).toHaveBeenLastCalledWith(`blob:mock/${blobs.length}`);
    }
    expect(open).not.toHaveBeenCalled();
    expect(location.href).toBe(here);
    // Nor by any other code of the stores.
    const dir = import.meta.dirname;
    for (const source of readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.includes('.test.'))) {
      expect(readFileSync(join(dir, source), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), source).not.toMatch(/window\.open|\blocation\b|\.target\b|_blank/);
    }
  });

  it('refuses by state: missing, damaged, broken field; nothing is downloaded', async () => {
    const store = await hotel();
    const reason = async (id: string, hash: string): Promise<unknown> => store.export(id, hash, HOTEL_ID).then(() => 'handed over', (e: { problem: { reason: string } }) => e.problem.reason);
    expect(await reason('document-miss', '0'.repeat(64))).toBe('missing');
    expect(await reason('document-short', ENTRY.short.slice(12, 76))).toBe('hash-mismatch');
    expect(await reason('document-bad', sha(PDF))).toBe('missing');
    expect(await reason('nobody', sha(PDF))).toBe('missing');
    expect(downloads).toEqual([]);
    await expect(new BrowserStore(undefined, new MemoryKeptStore()).export('document-txt', sha(TXT), HOTEL_ID)).rejects.toMatchObject({ problem: { reason: 'missing' } });
  });

  it('previews raster images only, up to 20,971,520 bytes, as a copy', async () => {
    const store = await hotel();
    const png = FILES[ENTRY.png]!;
    const bytes = await store.read('document-png', sha(png), HOTEL_ID);
    expect(sha(bytes)).toBe(sha(png));
    bytes.fill(0);
    expect(sha(await store.read('document-png', sha(png), HOTEL_ID))).toBe(sha(png));
    for (const [id, entry] of [['document-svg', ENTRY.svg], ['document-exe', ENTRY.exe], ['document-txt', ENTRY.txt], ['constructor', ENTRY.pdf]] as const) {
      await expect(store.read(id, sha(FILES[entry]!), HOTEL_ID), id).rejects.toMatchObject({ problem: { reason: 'not-openable' } });
    }
    const big = new BrowserStore(undefined, new MemoryKeptStore());
    await big.openHandle(handle('N.lila', encodeLila({ ...withDocument(), limits: { attachmentBytes: 30_000_000 } })));
    const staging = big.stage('nuevo', 'form');
    pick(file(new Uint8Array(20_971_521), 'plan.png'));
    const ref = (await staging)!;
    const digest = vi.spyOn(crypto.subtle, 'digest');
    // Not `rejects`: without the limit it would print the 20 MiB.
    expect(await big.read('form', ref.sha256, 'nuevo').then(() => 'read', (error: { problem: unknown }) => error.problem)).toEqual({ reason: 'too-large', limit: 20_971_520 });
    expect(digest).not.toHaveBeenCalled();
    await big.export('form', ref.sha256, 'nuevo');
    expect(downloads.at(-1)!.blob.size).toBe(20_971_521);
  });

  it('refuses a preview in the order of the desktop: missing, too large by its real length, not those bytes, not an image', async () => {
    const png = 'document-png';
    const read = async (entries: Entries, id: string, hash: string): Promise<unknown> => {
      const store = new BrowserStore(undefined, new MemoryKeptStore());
      await store.openHandle(handle('Hotel.lila', zipSync(entries, { level: 0 })));
      return store.read(id, hash, HOTEL_ID).then(() => 'read', (error: { problem: { reason: string } }) => error.problem.reason);
    };
    const { [ENTRY.svg]: _svg, ...less } = FILES;
    expect(await read(less, 'document-svg', sha(FILES[ENTRY.svg]!))).toBe('missing');
    // The document says a few bytes; the entry has more than a preview may.
    expect(await read({ ...FILES, [ENTRY.png]: new Uint8Array(20_971_521) }, png, sha(FILES[ENTRY.png]!))).toBe('too-large');
    expect(await read({ ...FILES, [ENTRY.svg]: strToU8('other') }, 'document-svg', sha(FILES[ENTRY.svg]!))).toBe('hash-mismatch');
    expect(await read({ ...FILES, [ENTRY.txt]: new Uint8Array(20_971_521) }, 'document-txt', sha(TXT))).toBe('hash-mismatch');
    expect(await read(FILES, 'document-svg', sha(FILES[ENTRY.svg]!))).toBe('not-openable');
  });

  it('presentEntries lists what is under attachments/, names outside the grammar too', async () => {
    const present = (await hotel()).presentEntries();
    expect(present.map(({ file: name }) => name).sort()).toEqual([...Object.values(ENTRY), FOREIGN].sort());
    expect(present).toContainEqual({ file: ENTRY.pdf, size: 22 });
  });
});

describe('a file too large once unpacked (§ 10.1, #933)', () => {
  it('says that it is intact, in both languages, and the project on screen stays; a damaged one says so', async () => {
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const doc = await store.openHandle(handle('Hotel.lila', HOTEL));
    // The directory declares 2 GiB for one entry; nothing that size exists.
    const bomb = HOTEL.slice();
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    view.setUint32(view.getUint32(bomb.length - 6, true) + 24, ARCHIVE_BYTES, true);
    // Two records over one local entry.
    const overlap = zipSync({ ...FILES, 'a.bin': strToU8('x'), 'b.bin': strToU8('x') });
    const at = (name: string): number => Buffer.from(overlap).lastIndexOf(name) - 46;
    const records = new DataView(overlap.buffer, overlap.byteOffset, overlap.byteLength);
    records.setUint32(at('b.bin') + 42, records.getUint32(at('a.bin') + 42, true), true);
    for (const [locale, S] of [['en', en], ['es', es]] as const) {
      setLocale(locale);
      await expect(store.openHandle(handle('Bomb.lila', bomb))).rejects.toThrow(S.proyecto.errorLimiteDescomprimido);
      await expect(store.openHandle(handle('Overlap.lila', overlap))).rejects.toThrow(S.proyecto.errorArchivoDanado);
    }
    expect(en.proyecto.errorLimiteDescomprimido).toMatch(/not changed.*unzip.*desktop app/);
    expect(en.proyecto.errorLimiteDescomprimido).not.toMatch(/written/);
    await save(store, doc);
    expectOthers(await downloaded());
  });
});

describe('without attachments', () => {
  it('a save writes the bytes `encodeLila` writes, and an empty report', async () => {
    const doc = { ...BLANK, id: 'plain' };
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    expect(await save(store, doc)).toEqual({ attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [], attachmentsDamaged: [] });
    expect(new Uint8Array(await downloads.at(-1)!.blob.arrayBuffer())).toEqual(encodeLila(doc));
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();
  });
});
