/** Files as evidence (#1306): the documents they become, and how a store stages their bytes. */
import { attachmentOf, AttachmentError, sha256Hex, type ProjectDocument } from '@lila-modeler/engine/project';
import { describe, expect, it } from 'vitest';
import { qualityHotel } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { DesktopStore } from '../store/DesktopStore';
import { addDocuments, shownName, storeFiles } from './adjuntos';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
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

describe('storeFiles', () => {
  it('holds what was kept until the project is opened again, the same one too (RM-04 § 5)', async () => {
    const one = await attachment('a.png', 'aa');
    const store = { stage: async () => one, presentEntries: () => [] };
    const picked = await storeFiles(store, () => 'p', 1)!.pick(() => 'document-a');
    (picked as { keep: () => void }).keep();
    expect(storeFiles(store, () => 'p', 1)!.entries()).toHaveLength(1);
    expect(storeFiles(store, () => 'p', 2)!.entries()).toHaveLength(0);
  });

  it('is left out for a store that cannot stage, and given for one that can', () => {
    expect(storeFiles({}, () => 'p')).toBeUndefined();
    const desktop = new DesktopStore({ stageAttachment: async () => null } as unknown as ConstructorParameters<typeof DesktopStore>[0]);
    expect(storeFiles(desktop, () => 'p')).toBeDefined();
  });

  it('stages one file for a fresh id, passes a refusal and a cancel on, and counts what was kept', async () => {
    const [one, two] = [await attachment('a.png', 'aa'), await attachment('b.png', 'bbb')];
    const asked: string[][] = [];
    const answers = [async () => two, async () => null, async () => { throw new AttachmentError({ reason: 'empty' }); }, async () => { throw new Error('ENOSPC'); }];
    let read = [{ file: one.file, size: 2 }];
    let project = 'p';
    const store = { stage: (of: string, id: string) => { asked.push([of, id]); return answers.shift()!(); }, presentEntries: () => [...read] };
    const made = storeFiles(store, () => project)!;
    const order: string[] = [];
    await storeFiles({ stage: async () => { order.push('dialog'); return null; } }, () => 'p')!.pick(() => 'document-z', () => order.push('reading'));
    expect(order).toEqual(['reading', 'dialog']);
    const picked = await made.pick(() => 'document-a');
    expect(picked).toMatchObject({ id: 'document-a', attachment: two });
    expect(made.entries()).toHaveLength(1);
    (picked as { keep: () => void }).keep();
    const both = [{ file: one.file, size: 2 }, { file: two.file, size: 3 }];
    // Another screen over the same store counts it too, and so after a save read the container again.
    expect(storeFiles(store, () => project)!.entries()).toEqual(both);
    read = [];
    expect(made.entries()).toEqual([both[1]]);
    expect(await made.pick(() => 'document-b')).toBeNull();
    expect(await made.pick(() => 'document-c')).toEqual({ refused: { reason: 'empty' } });
    await expect(made.pick(() => 'document-d')).rejects.toThrow('ENOSPC');
    expect(asked[0]).toEqual(['p', 'document-a']);
    // Another project holds none of it.
    project = 'q';
    expect(made.entries()).toEqual([]);
  });
});

describe('shownName', () => {
  it('drops control and bidirectional characters, and nothing else', () => {
    expect(shownName('a\u202egnp.exe\u0007 <b>')).toBe('agnp.exe <b>');
  });
});
