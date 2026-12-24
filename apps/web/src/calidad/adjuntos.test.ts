// @vitest-environment jsdom
/** Files as evidence (#1306): the documents they become, and the two ways of staging their bytes. */
import { attachmentOf, AttachmentError, sha256Hex, type ProjectDocument } from '@lila-modeler/engine/project';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qualityHotel } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { DesktopStore } from '../store/DesktopStore';
import { addDocuments, browserFiles, shownName, storeFiles } from './adjuntos';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
/** What the picker hands over: a `File` as much of it as is used. */
const fake = (name: string, content: string, over: Partial<{ size: number; fails: boolean }> = {}): File => ({
  name, size: over.size ?? bytes(content).length,
  arrayBuffer: async () => {
    if (over.fails === true) throw new DOMException('gone', 'NotFoundError');
    return bytes(content).buffer;
  },
}) as unknown as File;

/** The next file dialog answers `files`; `null`: cancelled. */
function dialog(files: readonly File[] | null): void {
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    if (files !== null) Object.defineProperty(this, 'files', { value: files });
    this.dispatchEvent(new Event(files === null ? 'cancel' : 'change'));
  });
}
afterEach(() => { vi.restoreAllMocks(); });

const staged = new Map<string, Uint8Array>();
const files = (document: ProjectDocument = qualityHotel()) =>
  browserFiles({ savesStaged: true, limits: () => document, open: () => (entry, data) => { staged.set(entry, data); }, entries: () => [] });
let n = 0;
const nextId = (): string => `document-${String((n += 1)).padStart(12, '0')}`;

const attachment = async (name: string, content: string) => {
  const sha256 = await sha256Hex(bytes(content));
  return { file: `attachments/${sha256}.png`, name, mediaType: 'image/png', size: bytes(content).length, sha256 };
};

describe('addDocuments', () => {
  it('makes one document per file, named without the extension, with the id its bytes were staged for', async () => {
    const before = qualityHotel();
    const after = addDocuments(before, [
      { id: 'document-000000000001', attachment: await attachment('front desk.v2.png', 'a') },
      { id: 'constructor-x', attachment: await attachment('__proto__.png', 'a') },
      { id: 'document-000000000003', attachment: await attachment(`${'x'.repeat(200)}.png`, 'c') },
    ], []);
    const made = after.catalog!.filter((o) => !before.catalog!.some((b) => b.id === o.id));
    expect(made.map((o) => [o.id, o.name])).toEqual(expect.arrayContaining([
      ['document-000000000001', 'front desk.v2'], ['constructor-x', '__proto__'], ['document-000000000003', 'x'.repeat(200)],
    ]));
    expect(made).toHaveLength(3);
    expect(made.map((o) => attachmentOf(o)?.name)).toContain('__proto__.png');
  });

  it('does not count an attachment whose file is not there', async () => {
    const without = addDocuments(qualityHotel(), [{ id: 'document-000000000001', attachment: await attachment('a.png', 'abcdef') }], []);
    const full = { ...without, limits: { repositoryBytes: 6 } };
    expect(() => addDocuments(full, [{ id: 'document-000000000002', attachment: { ...attachmentOf(without.catalog!.find((o) => o.id === 'document-000000000001')!)!, sha256: 'b'.repeat(64), file: `attachments/${'b'.repeat(64)}.png` } }], [])).not.toThrow();
  });

  it('counts for repository-full what is there and what is being added, each entry once', async () => {
    const before = { ...qualityHotel(), limits: { repositoryBytes: 6 } };
    const three = await attachment('a.png', 'abc');
    const present = [{ file: three.file, size: 3 }];
    // The same bytes add nothing; three more fit; a seventh byte does not.
    const two = [{ id: 'document-000000000001', attachment: three }, { id: 'document-000000000002', attachment: await attachment('b.png', 'def') }];
    expect(() => addDocuments(before, two, present)).not.toThrow();
    const seventh = { id: 'document-000000000003', attachment: await attachment('c.png', 'g') };
    expect(() => addDocuments(before, [...two, seventh], present)).toThrow(AttachmentError);
  });
});

describe('browserFiles', () => {
  it('stages each file that passes and answers the others with their reason, in order', async () => {
    staged.clear();
    dialog([fake('a.png', 'aa'), fake('virus.exe', 'x'), fake('empty.png', ''), fake('big.pdf', 'x', { size: 20_971_521 }), fake('gone.png', 'x', { fails: true }), fake('no-extension', 'x'), fake('../up.png', 'x'), fake('b.PNG', 'bb')]);
    const picked = await files().pick(nextId);
    expect(picked.map((p) => ('refused' in p ? p.refused.reason : p.attachment.name))).toEqual(
      ['a.png', 'type-not-allowed', 'empty', 'too-large', 'unreadable', 'no-extension', 'name', 'b.PNG']);
    // Nothing is staged for good until the screen keeps it: a refused file is let go.
    expect(staged.size).toBe(0);
    for (const p of picked) if ('keep' in p) p.keep();
    expect([...staged.keys()]).toEqual(picked.flatMap((p) => ('attachment' in p ? [p.attachment.file] : [])));
  });

  it('says that bytes are being read only once the dialog has given files', async () => {
    const reading = vi.fn();
    dialog(null);
    await files().pick(nextId, reading);
    expect(reading).not.toHaveBeenCalled();
    dialog([fake('a.png', 'aa')]);
    await files().pick(nextId, reading);
    expect(reading).toHaveBeenCalledOnce();
  });

  it('refuses a file that grew over the limit between the picking and the reading', async () => {
    dialog([fake('a.png', 'abc', { size: 1 })]);
    const picked = await files({ ...qualityHotel(), limits: { attachmentBytes: 2 } }).pick(nextId);
    expect(picked).toEqual([{ name: 'a.png', refused: { reason: 'too-large', limit: 2 } }]);
  });

  it('answers nothing when the dialog is cancelled', async () => {
    dialog(null);
    expect(await files().pick(nextId)).toEqual([]);
  });

  it('stages into the repository that was open when the dialog was asked for', async () => {
    dialog([fake('a.png', 'aa')]);
    let open = 'first';
    const into: string[] = [];
    const picking = browserFiles({ savesStaged: true, limits: qualityHotel, open: () => { const project = open; return () => { into.push(project); }; }, entries: () => [] }).pick(nextId);
    open = 'second';
    for (const p of await picking) if ('keep' in p) p.keep();
    expect(into).toEqual(['first']);
  });
});

describe('storeFiles', () => {
  it('is left out where the store cannot stage', () => {
    expect(storeFiles({ savesStaged: true }, () => 'p')).toBeUndefined();
  });

  it('is left out for a store that does not say its save writes what it staged: the desktop of today', () => {
    const desktop = new DesktopStore({ stageAttachment: async () => null } as unknown as ConstructorParameters<typeof DesktopStore>[0]);
    expect(desktop.stage).toBeDefined();
    expect(storeFiles(desktop, () => 'p')).toBeUndefined();
  });

  it('is not given by the browser either without saying so', () => {
    // @ts-expect-error `savesStaged` is required.
    browserFiles({ limits: qualityHotel, open: () => () => {}, entries: () => [] });
  });

  it('stages one file for a fresh id, passes a refusal and a cancel on, and counts what was kept', async () => {
    const [one, two] = [await attachment('a.png', 'aa'), await attachment('b.png', 'bbb')];
    const asked: string[][] = [];
    const answers = [async () => two, async () => null, async () => { throw new AttachmentError({ reason: 'empty' }); }, async () => { throw new Error('ENOSPC'); }];
    let read = [{ file: one.file, size: 2 }];
    const store = { savesStaged: true as const, stage: (project: string, id: string) => { asked.push([project, id]); return answers.shift()!(); }, presentEntries: () => read };
    const made = storeFiles(store, () => 'p')!;
    const order: string[] = [];
    await storeFiles({ ...store, stage: async () => { order.push('dialog'); return null; } }, () => 'p')!.pick(() => 'document-z', () => order.push('reading'));
    expect(order).toEqual(['reading', 'dialog']);
    const [picked] = await made.pick(() => 'document-a');
    expect(picked).toMatchObject({ id: 'document-a', attachment: two });
    expect(made.entries()).toHaveLength(1);
    (picked as { keep: () => void }).keep();
    // Another screen over the same store counts it too, until the container is read again.
    expect(storeFiles(store, () => 'p')!.entries()).toEqual([{ file: one.file, size: 2 }, { file: two.file, size: 3 }]);
    read = [...read];
    expect(made.entries()).toHaveLength(1);
    expect(await made.pick(() => 'document-b')).toEqual([]);
    expect(await made.pick(() => 'document-c')).toEqual([{ refused: { reason: 'empty' } }]);
    await expect(made.pick(() => 'document-d')).rejects.toThrow('ENOSPC');
    expect(asked[0]).toEqual(['p', 'document-a']);
  });
});

describe('shownName', () => {
  it('drops control and bidirectional characters, and nothing else', () => {
    expect(shownName('a\u202egnp.exe\u0007 <b>')).toBe('agnp.exe <b>');
  });
});
