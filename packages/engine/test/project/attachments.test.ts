/** #932: the attachment model and its diagnostics (RM-04 § 2, § 4.3, § 14.2); #934: the operations. */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import {
  ATTACHMENT_TYPES,
  attachFile,
  AttachmentError,
  attachmentExtension,
  attachmentIndex,
  attachmentName,
  attachmentOf,
  attachmentPath,
  attachmentProblem,
  attachmentReferences,
  CatalogError,
  checkNewAttachment,
  decodeLila,
  decodeLilaArchive,
  detachFile,
  encodeLila,
  isAttachmentEntry,
  lilaEntryNames,
  limitsOf,
  PREVIEWABLE,
  pruneAttachments,
  safeExportName,
  settleAttachments,
  sha256Hex,
  verifyAttachment,
  withAttachments,
} from '../../src/project/index.js';
import type { AttachmentEntry, AttachmentIndex, CatalogObject, LilaPreserved, ProjectDocument, UnloadedCatalogFile } from '../../src/project/index.js';
import { keptFromPreserved, readProjectFolder, writeLilaFile } from '../../src/project-fs/index.js';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FIELDS, FOREIGN, sha256 } from './fixtures/attachments-hotel.js';
import { hotelDocument } from './fixtures/catalog-hotel.js';
import { hotelRepository } from './fixtures/hotel.js';

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-att-'));
  dirs.push(dir);
  return dir;
}
/** `entries` as a project folder. */
async function folder(entries: Record<string, Uint8Array>): Promise<string> {
  const dir = await temp();
  for (const [name, bytes] of Object.entries(entries)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), bytes);
  }
  return dir;
}

const HASH = ENTRY.pdf.slice(12, 76);
const sizesOf = (entries: Readonly<Record<string, Uint8Array>>): AttachmentEntry[] =>
  Object.keys(entries).map((file) => ({ file, size: entries[file]!.length }));
const states = (index: AttachmentIndex): Record<string, string> => Object.fromEntries([...index.documents].map(([id, { state }]) => [id, state]));
const reasonOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(AttachmentError);
    expect((error as AttachmentError).code).toBe('LILA-ATTACHMENT');
    return (error as AttachmentError).problem.reason;
  }
  return 'accepted';
};

const PROBLEMS = [
  {
    file: 'catalog/document/document-bad.json',
    message: '"attachment" is not valid: it is not an object. The document is loaded without a usable attachment; the field is kept as is.',
  },
  {
    file: 'catalog/document/document-trav.json',
    message: `"attachment" is not valid: "file" must be "${ENTRY.pdf}". The document is loaded without a usable attachment; the field is kept as is.`,
  },
  { file: ENTRY.short, message: 'holds 25 bytes, not the 26 that document document-short declares; kept as is, not opened.' },
  { file: ENTRY.orphan, message: 'no document refers to this attachment; kept as is.' },
  { file: FOREIGN, message: 'not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.' },
];

describe('the fixture', () => {
  const expectIndex = (index: AttachmentIndex): void => {
    expect(index.bytes).toBe(230);
    expect(index.unreferenced).toEqual([ENTRY.orphan]);
    expect(index.foreign).toEqual([FOREIGN]);
    expect(index.uses.get(ENTRY.pdf)).toEqual(['document/constructor', 'document/document-trav', 'document/document-x9d2k7m4q1wa']);
    expect(states(index)).toEqual({
      constructor: 'present',
      'document-x9d2k7m4q1wa': 'present',
      'document-txt': 'present',
      'document-png': 'present',
      'document-svg': 'present',
      'document-exe': 'present',
      'document-short': 'damaged',
      'document-miss': 'missing',
      'document-bad': 'invalid',
      'document-trav': 'invalid',
    });
    expect(index.documents.get('constructor')?.ref).toEqual(FIELDS.get('constructor'));
    expect(index.documents.get('toString')).toBeUndefined();
    expect(index.problems).toEqual(PROBLEMS);
  };

  test('hashes and lengths are those of the issue', () => {
    expect(ENTRY).toEqual({
      pdf: 'attachments/96bc6c1cc6e97d9f87ca5163a8cca50c465a4dace6aa6836ccb27a4f03a9af12.pdf',
      txt: 'attachments/bf79e8cfbc000f207d44a36cd787b6c18a15b420000f2a866878b9cd6629d643.txt',
      png: 'attachments/52e6161d59c429b118b92aa525653e39fbd244db26ebb0795b2bbeb2903b3689.png',
      svg: 'attachments/8d491313ee7d57578d910b6c688f8eefb138dcb4e3e105e7711dbca9d60846b4.svg',
      exe: 'attachments/c8020dd09d2be4bcd9cb0cbc863bf41cbda54898e2457a027ec232782cae8fcc.exe',
      short: 'attachments/06f240a7247c7798182e8189db097351a525f8d353ac5045f06c3bf2bd5828ab.pdf',
      orphan: 'attachments/88f6811ab5d8fc6d3177f9b7609ae0fcebfda187e5046b62d38bb539e88b74d7.pdf',
    });
  });

  test('an archive: its index, and the V1, V3, V5 and V6 lines on open', () => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel());
    expect(document.problems).toEqual(PROBLEMS);
    expectIndex(attachmentIndex(document, sizesOf(preserved.entries)));
  });

  test('a folder with the same content: the same index and lines', async () => {
    const { document, problems, kept } = await readProjectFolder(await folder(attachmentsHotelEntries()));
    expect(problems).toEqual(PROBLEMS);
    expectIndex(attachmentIndex(document, kept.entries));
  });

  test('litter given with the entries is not reported', () => {
    expectIndex(attachmentIndex(decodeLila(attachmentsHotel()), sizesOf(attachmentsHotelEntries())));
  });

  test('saved without changes, every entry comes back byte for byte, in canonical order', () => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel());
    const saved = encodeLila(document, preserved);
    const { 'attachments/.DS_Store': _, 'lila-project.json': __, ...source } = attachmentsHotelEntries();
    const { 'lila-project.json': ___, ...entries } = unzipSync(saved);
    expect(entries).toEqual(source);
    const names = Object.keys(source);
    expect(lilaEntryNames(saved)).toEqual([
      'lila-project.json',
      'processes/front-desk/model.bpmn',
      ...names.filter((name) => name.startsWith('catalog/')).sort(),
      ...names.filter((name) => name.startsWith('attachments/')).sort(),
    ]);
    expect(encodeLila(decodeLilaArchive(saved).document, decodeLilaArchive(saved).preserved)).toEqual(saved);
  });

  test('repositories without attachments report nothing new', () => {
    for (const document of [hotelRepository(), hotelDocument(2)]) {
      const index = attachmentIndex(document, []);
      expect([index.problems, index.documents.size, index.bytes]).toEqual([[], 0, 0]);
      expect(decodeLila(encodeLila(document)).problems).toBeUndefined();
    }
  });
});

describe('the field (V1) and the entry grammar', () => {
  const valid = FIELDS.get('document-x9d2k7m4q1wa') as Record<string, unknown>;
  const without = (member: string): Record<string, unknown> => Object.fromEntries(Object.entries(valid).filter(([key]) => key !== member));

  test.each([
    [null, 'it is not an object.'],
    [[], 'it is not an object.'],
    [{}, '"file" is missing.'],
    [{ ...without('name'), file: 1 }, '"name" is missing.'],
    [without('mediaType'), '"mediaType" is missing.'],
    [without('size'), '"size" is missing.'],
    [without('sha256'), '"sha256" is missing.'],
    [{ ...valid, file: null }, '"file" must be text.'],
    [{ ...valid, size: 0, name: 7 }, '"name" must be text.'],
    [{ ...valid, sha256: 1, size: 0 }, '"sha256" must be text.'],
    [{ ...valid, size: 0 }, '"size" must be an integer of at least 1.'],
    [{ ...valid, size: 1.5 }, '"size" must be an integer of at least 1.'],
    [{ ...valid, size: '22' }, '"size" must be an integer of at least 1.'],
    [{ ...valid, size: 4_294_967_296 }, '"size" must be an integer of at least 1.'],
    [{ ...valid, sha256: HASH.toUpperCase() }, '"sha256" must be 64 lowercase hexadecimal characters.'],
    [{ ...valid, file: `attachments/${HASH}.PDF` }, `"file" must be "${ENTRY.pdf}".`],
    [{ ...valid, sha256: '0'.repeat(64) }, `"file" must be "attachments/${'0'.repeat(64)}.pdf".`],
    [{ ...valid, file: 'x', name: 'notes' }, `"file" must be "attachments/${HASH}".`],
  ])('%j: %s', (value, why) => {
    expect(attachmentProblem(value)).toBe(why);
  });

  test('the extension of `name` is no part of it', () => {
    const field = { ...valid, name: 'report.pdf.exe', later: true };
    expect(attachmentProblem(field)).toBeNull();
    const object = { type: 'document', id: 'd', name: 'd', revision: 1, attachment: field } as CatalogObject;
    expect(attachmentOf(object)).toEqual({ ...valid, name: 'report.pdf.exe' });
    expect(states(attachmentIndex({ catalog: [object] }, [{ file: ENTRY.pdf, size: 22 }]))).toEqual({ d: 'present' });
    expect(attachmentOf({ ...object, type: 'role' })).toBeNull();
  });

  test('extensions, paths and entry names', () => {
    const cases: [string, string | null][] = [
      ['a.pdf', 'pdf'], ['a.PDF', 'pdf'], ['a.tar.gz', 'gz'], ['a.jpeg', 'jpeg'], ['a', null], ['.pdf', null], ['a.', null],
      ['a.p f', null], ['a.12345678901', null], ['a.1234567890', '1234567890'], ['notes.constructor', null], ['notes.__proto__', null], ['notes.toString', 'tostring'],
    ];
    for (const [name, extension] of cases) expect(attachmentExtension(name), name).toBe(extension);
    expect(attachmentPath(HASH, 'a.PDF')).toBe(ENTRY.pdf);
    expect(isAttachmentEntry(`attachments/${HASH}`)).toBe(true);
    for (const name of [`attachments/${HASH}.PDF`, `attachments/${HASH}.pdf\n`, `attachments/x/${HASH}.pdf`, `Attachments/${HASH}`, `attachments/${HASH}.`, FOREIGN]) {
      expect(isAttachmentEntry(name), name).toBe(false);
    }
    expect([...PREVIEWABLE].every((extension) => ATTACHMENT_TYPES.get(extension)?.startsWith('image/'))).toBe(true);
    expect(PREVIEWABLE.has('svg')).toBe(false);
  });
});

describe('what refers to an entry (§ 4.3)', () => {
  const other = `attachments/${HASH}.txt`;
  const third = `attachments/${'a'.repeat(64)}.pdf`;
  const entries = [ENTRY.pdf, other, third].map((file) => ({ file, size: 22 }));
  const named = (attachment: unknown): string => JSON.stringify({ attachment });

  test('attachmentReferences: the field when it is JSON, any hash when it is not', () => {
    const cases: [string, string[]][] = [
      [named({ sha256: HASH }), [ENTRY.pdf, other]],
      [named({ file: ENTRY.pdf }), [ENTRY.pdf]],
      [named({ file: third, sha256: HASH }), [ENTRY.pdf, other, third]],
      [named({ file: `x${third}` }), []],
      [named(42), []],
      [JSON.stringify({ description: HASH }), []],
      ['[]', []],
      ['null', []],
      [`${named({ sha256: HASH })},`, [ENTRY.pdf, other]],
      [`broken ${HASH} and ${'a'.repeat(200)}`, [ENTRY.pdf, other, third]],
      [`0f${HASH}0f`, [ENTRY.pdf, other]],
      [HASH.slice(1), []],
      [HASH.toUpperCase(), []],
      [`${HASH.slice(0, 40)}\n${HASH.slice(40)}`, []],
      ['', []],
    ];
    for (const [text, expected] of cases) expect(attachmentReferences(text, entries), text).toEqual([...expected].sort());
    expect(attachmentReferences(HASH, [])).toEqual([]);
  });

  test('objects of any type, whose field is valid or not, refer to an entry', () => {
    const object = (type: string, id: string, attachment: unknown): CatalogObject => ({ type, id, name: id, revision: 1, attachment });
    const catalog = [object('role', 'r', { sha256: HASH }), object('planet', 'p', { file: third }), object('document', 'd', { file: other })];
    const index = attachmentIndex({ catalog }, entries, [{ file: 'catalog/document/x.json', text: `{ ${HASH}` }]);
    expect([...index.uses]).toEqual([
      [ENTRY.pdf, ['catalog/document/x.json', 'role/r']],
      [other, ['catalog/document/x.json', 'role/r', 'document/d']],
      [third, ['planet/p']],
    ].sort());
    expect(index.unreferenced).toEqual([]);
    expect(states(index)).toEqual({ d: 'invalid' });
  });

  const UNLOADED: Record<string, string> = {
    'catalog/document/broken.json': `{ "attachment": { "sha256": "${'1'.repeat(64)}" `,
    'catalog/document/other-id.json': `{"type":"document","id":"x","name":"x","revision":1,"attachment":{"sha256":"${'2'.repeat(64)}"}}`,
    'catalog/Planet/x.json': `{"attachment":{"file":"attachments/${'3'.repeat(64)}.pdf"}}`,
    'catalog/a/deep/x.json': `{"attachment":{"sha256":"${'4'.repeat(64)}"}}`,
    'catalog/x.json': `{"attachment":{"sha256":"${'5'.repeat(64)}"}}`,
    'catalog/document/notes.txt': '6'.repeat(64),
    'maps/x.json': '7'.repeat(64),
  };

  test('V5 is not reported for an entry a catalog file that was not loaded names, in an archive or a folder', async () => {
    const extra: Record<string, Uint8Array> = {};
    for (const [name, text] of Object.entries(UNLOADED)) extra[name] = strToU8(text);
    for (let i = 1; i <= 7; i++) extra[`attachments/${String(i).repeat(64)}.pdf`] = strToU8('x');
    const unreferenced = [ENTRY.orphan, ...['6', '7'].map((digit) => `attachments/${digit.repeat(64)}.pdf`)].sort();
    const reported = (problems: readonly { file: string; message: string }[] | undefined): string[] =>
      (problems ?? []).filter((problem) => problem.message.startsWith('no document refers')).map((problem) => problem.file);
    expect(reported(decodeLila(attachmentsHotel(extra)).problems)).toEqual(unreferenced);
    expect(reported(decodeLilaArchive(attachmentsHotel(extra), { attachments: 'skip' }).document.problems)).toEqual(unreferenced);
    expect(reported((await readProjectFolder(await folder(attachmentsHotelEntries(extra)))).problems)).toEqual(unreferenced);
  });

  test.skipIf(process.platform === 'win32')('a folder entry that is a symlink is missing, and never followed', async () => {
    const dir = await folder(attachmentsHotelEntries());
    const outside = join(await temp(), 'outside.pdf');
    await writeFile(outside, 'x'.repeat(22));
    await rm(join(dir, ENTRY.pdf));
    await symlink(outside, join(dir, ENTRY.pdf));
    const { document, problems, kept } = await readProjectFolder(dir);
    expect(attachmentIndex(document, kept.entries).documents.get('constructor')?.state).toBe('missing');
    expect(problems).toContainEqual({ file: ENTRY.pdf, message: expect.stringContaining('symlink') });
    expect(problems.filter(({ file }) => file === ENTRY.pdf)).toHaveLength(1);
  });

  test('a name that differs only in case is another file (V2 and V6)', async () => {
    const { [ENTRY.txt]: bytes, ...entries } = attachmentsHotelEntries();
    const upper = ENTRY.txt.replace('.txt', '.TXT');
    const { document, problems, kept } = await readProjectFolder(await folder({ ...entries, [upper]: bytes! }));
    const index = attachmentIndex(document, kept.entries);
    expect(index.documents.get('document-txt')?.state).toBe('missing');
    expect(index.foreign).toEqual([upper, FOREIGN].sort());
    expect(problems).toContainEqual({ file: upper, message: 'not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.' });
  });
});

describe('at the size of the format', () => {
  const hash = (i: number): string => i.toString(16).padStart(64, '0');

  test('65,000 entries, one hash for half of them, and thousands of unloaded files: linear', () => {
    const shared = 'b'.repeat(64);
    const entries: AttachmentEntry[] = [];
    for (let i = 0; i < 32_500; i++) entries.push({ file: `attachments/${hash(i)}.pdf`, size: 1 }, { file: `attachments/${shared}.${i.toString(36)}`, size: 1 });
    const catalog: CatalogObject[] = [];
    for (let i = 0; i < 30_000; i++) catalog.push({ type: 'document', id: `d-${i}`, name: 'd', revision: 1, attachment: { sha256: shared, file: `attachments/${hash(i)}.pdf` } });
    const unloaded = Array.from({ length: 5_000 }, (_, i) => ({ file: `catalog/document/x${i}.json`, text: `{ ${hash(30_000 + (i % 2_000))}` }));
    const start = performance.now();
    const index = attachmentIndex({ catalog }, entries, unloaded);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(index.unreferenced).toHaveLength(500);
    expect(index.uses.get(`attachments/${shared}.0`)).toHaveLength(30_000);
    expect(index.uses.get(`attachments/${hash(31_999)}.pdf`)).toHaveLength(2);
  });

  test('`uses` holds each list once: entries that share a hash and are also named one by one', () => {
    const shared = 'b'.repeat(64);
    const build = (n: number): AttachmentIndex => {
      const entries: AttachmentEntry[] = [];
      const catalog: CatalogObject[] = [];
      for (let i = 0; i < n; i++) {
        entries.push({ file: `attachments/${shared}.x${i}`, size: 1 });
        catalog.push({ type: 'document', id: `h-${i}`, name: 'd', revision: 1, attachment: { sha256: shared } });
        catalog.push({ type: 'document', id: `f-${i}`, name: 'd', revision: 1, attachment: { sha256: 'c'.repeat(64), file: `attachments/${shared}.x${i}` } });
      }
      return attachmentIndex({ catalog }, entries);
    };
    const small = build(3);
    expect([...small.uses]).toEqual([0, 1, 2].map((i) => [`attachments/${shared}.x${i}`, ['document/h-0', 'document/h-1', 'document/h-2', `document/f-${i}`]]));
    expect([[...small.uses.keys()], [...small.uses.values()]]).toEqual([[...small.uses].map(([name]) => name), [...small.uses].map(([, uses]) => uses)]);
    const seen = new Map<string, readonly string[]>();
    small.uses.forEach((uses, name) => seen.set(name, uses));
    expect(seen).toEqual(new Map(small.uses));
    expect([small.uses.size, small.uses.has('x'), small.uses.get('x')]).toEqual([3, false, undefined]);
    // A list per entry would be 475 million references, about 4 GB.
    const start = performance.now();
    const { uses } = build(21_800);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(uses.get(`attachments/${shared}.x9`)).toHaveLength(21_801);
  });

  test('a hash written as JSON escapes, in a file too large to parse, and a large text of escapes', () => {
    const escaped = (text: string): string => Array.from(text, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    const file = (sha256: string): string => `{"attachment":{"sha256":"${sha256}"},"x":${'['.repeat(1_001)}${']'.repeat(1_001)}}`;
    const entries = [HASH, 'a'.repeat(64), `${'a'.repeat(63)}b`].map((name) => ({ file: `attachments/${name}`, size: 1 }));
    const found = [`attachments/${HASH}`];
    for (const sha256 of [escaped(HASH), escaped(HASH.slice(0, 1)) + HASH.slice(1), HASH.slice(0, 63) + escaped(HASH.slice(63)), HASH.slice(0, 20) + escaped(HASH.slice(20, 30)) + HASH.slice(30), `\\\\${HASH}`, `\\${HASH}`, `f0${escaped('f0'.repeat(50))}${HASH}`]) {
      expect(attachmentReferences(file(sha256), entries), sha256).toEqual(found);
    }
    for (const sha256 of [`${escaped('g')}${HASH.slice(1)}`, `\\${escaped('a'.repeat(64))}`, escaped(HASH).replaceAll('u00', 'u01'), HASH.slice(0, 63) + '\\u00']) {
      expect(attachmentReferences(file(sha256), entries), sha256).toEqual([]);
    }
    const large = `${'\\u0061'.repeat(8_000_000)}\\u0062`;
    const start = performance.now();
    expect(attachmentReferences(large, entries)).toEqual([`attachments/${'a'.repeat(64)}`, `attachments/${'a'.repeat(63)}b`]);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  test('a text of one hexadecimal run, or nested without end, is read in linear time', () => {
    const near = `b${'a'.repeat(63)}`;
    const entries = ['a'.repeat(64), near, `${'a'.repeat(63)}b`].map((name) => ({ file: `attachments/${name}`, size: 1 }));
    const start = performance.now();
    expect(attachmentReferences('a'.repeat(8_000_000), entries)).toEqual([`attachments/${'a'.repeat(64)}`]);
    expect(attachmentReferences(`{"attachment":${'['.repeat(1_000_000)}${']'.repeat(1_000_000)}}`, entries)).toEqual([]);
    // Too deep or too long to parse for what it says: read as text, so what it names is kept.
    const deep = (opened: number): string => `{"x":["]",${'['.repeat(opened)}${']'.repeat(opened)}],"description":"\\"${near}"}`;
    expect(attachmentReferences(deep(10), entries)).toEqual([]);
    expect(attachmentReferences(deep(1_000), entries)).toEqual([`attachments/${near}`]);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('safeExportName (§ 2.3)', () => {
  const entry = (extension: string | null): string => attachmentPath(HASH, extension === null ? 'x' : `x.${extension}`);

  test.each<[string, string | null, string]>([
    ['Check-in form.pdf', 'pdf', 'Check-in form.pdf'],
    ['Check-in form.PDF', 'pdf', 'Check-in form.pdf'],
    ['../../etc/passwd.txt', 'txt', '_.._etc_passwd.txt'],
    ['con.pdf', 'pdf', '_con.pdf'],
    ['invoice\u202efdp.exe', 'pdf', 'invoicefdp.exe.pdf'],
    ['\0', 'pdf', 'attachment.pdf'],
    ['', 'pdf', 'attachment.pdf'],
    ['notes', null, 'notes'],
    ['report.pdf.exe', 'pdf', 'report.pdf.exe.pdf'],
    ['invoice.pdf.exe', null, 'invoice_pdf_exe'],
    ['..\\..\\x.pdf', 'pdf', '_.._x.pdf'],
    ['a/b:c*?.pdf', 'pdf', 'a_b_c__.pdf'],
    ['com1.tar.pdf', 'pdf', '_com1.tar.pdf'],
    ['con .tar.pdf', 'pdf', '_con .tar.pdf'],
    ['com¹.pdf', 'pdf', '_com¹.pdf'],
    ['conin$', null, '_conin$'],
    ['...pdf', 'pdf', 'attachment.pdf'],
    ['', null, 'attachment'],
    [`${'a'.repeat(200)}.pdf`, 'pdf', `${'a'.repeat(150)}.pdf`],
    [`${'a'.repeat(149)}😀.pdf`, 'pdf', `${'a'.repeat(149)}.pdf`],
    [`${'€'.repeat(150)}.pdf`, 'pdf', `${'€'.repeat(65)}.pdf`],
    ['cafe\u0301.pdf', 'pdf', 'café.pdf'],
    // Only a device name is left once the rest is cut.
    [`con${' '.repeat(200)}x.pdf`, 'pdf', '_con.pdf'],
  ])('%j over .%s is %j', (name, extension, expected) => {
    expect(safeExportName(name, entry(extension))).toBe(expected);
  });

  test('for any text: not empty, nothing unsafe, the extension of the entry', () => {
    const pieces = ['a', '.', '..', '/', '\\', ':', '*', '?', '"', '<', '>', '|', ' ', 'pdf', '.pdf', 'con', 'NUL', 'lpt9', '\0', '\n', '\x7f', '\x85', '\u202e', '\u2066', '\u200f', '\u061c', 'é', 'e\u0301', '€', '😀', '\ud800', '\udc00', '\u037e', '__proto__', 'a'.repeat(90)];
    let seed = 42;
    const next = (n: number): number => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
    for (let i = 0; i < 20_000; i++) {
      const name = Array.from({ length: next(12) }, () => pieces[next(pieces.length)]).join('');
      for (const extension of ['pdf', null]) {
        const safe = safeExportName(name, entry(extension));
        const label = JSON.stringify([name, safe]);
        const stem = extension === null ? safe : safe.slice(0, -4);
        expect(stem === '' || /[/\\:<>"|?*\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(safe), label).toBe(false);
        expect(extension === null ? !safe.includes('.') : safe.endsWith('.pdf'), label).toBe(true);
        expect(/^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[1-9¹²³])$/i.test(safe.split('.')[0]!.trimEnd()), label).toBe(false);
        expect(Buffer.byteLength(safe) <= 200 && stem.length <= 150, label).toBe(true);
      }
    }
  });

  test('a hostile name of megabytes costs nothing much', () => {
    const start = performance.now();
    safeExportName(`${' '.repeat(4_000_000)}x${'. '.repeat(2_000_000)}y`, entry('pdf'));
    const marks = `a${'\u0301\u0316'.repeat(200_000)}.pdf`;
    const safe = safeExportName(marks, entry('pdf'));
    expect(safe).toBe(safeExportName(`a${'\u0301\u0316'.repeat(500)}.pdf`, entry('pdf')));
    expect(safe).toMatch(/^[^.]+\.pdf$/);
    expect(safeExportName(marks.replace('.pdf', '.exe'), entry('pdf'))).toBe(safe);
    expect(reasonOf(() => attachmentName(marks))).toBe('name');
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  test('a name longer than what is read keeps its start and the rule of its extension', () => {
    expect(safeExportName(`${'a. '.repeat(20_000)}.PDF`, entry('pdf'))).toBe(`${'a. '.repeat(50).slice(0, -2)}.pdf`);
    expect(safeExportName(`x${'\n'.repeat(5_000)}.pdf`, entry('pdf'))).toBe('x.pdf');
    expect(safeExportName(`${'😀'.repeat(5_000)}.pdf`, entry('pdf'))).toBe(`${'😀'.repeat(49)}.pdf`);
    // The longest a stored name of 255 bytes can be before NFC: four units each.
    const long = 'ᾂ'.repeat(85);
    expect(attachmentName(`${long.slice(4).normalize('NFD')}.pdf`)).toBe(`${long.slice(4)}.pdf`);
    expect([...long.normalize('NFD')]).toHaveLength(340);
  });
});

describe('a new attachment, the limits and the hash', () => {
  const document = hotelRepository();
  const check = (name: string, size: number): string => reasonOf(() => checkNewAttachment(document, [], { name, size }));

  test('name, extension, empty, too large: in that order', () => {
    expect(check('a.pdf', 20_971_520)).toBe('accepted');
    expect(check('a.pdf', 20_971_521)).toBe('too-large');
    expect(check('a.pdf', 0)).toBe('empty');
    expect(check('a.exe', 0)).toBe('type-not-allowed');
    expect(check('a', 0)).toBe('no-extension');
    for (const name of ['', 'a/b', 'a\\b.pdf', 'a\u202e.pdf', 'a\n.pdf', 'a\u0085.pdf', `${'€'.repeat(84)}.pdf`]) expect(check(name, 0), name).toBe('name');
    expect(check(`${'a'.repeat(251)}.pdf`, 1)).toBe('accepted');
    for (const name of ['CON.pdf', 'a:b.pdf']) expect(check(name, 1)).toBe('accepted');
    expect(['notes.constructor', 'notes.__proto__', 'notes.toString'].map((name) => check(name, 1))).toEqual(['no-extension', 'no-extension', 'type-not-allowed']);
    expect(attachmentName('cafe\u0301.pdf')).toBe('café.pdf');
  });

  test('limits: 1 GiB at most, and the default where a member is not valid', () => {
    const manifest = JSON.parse(Buffer.from(attachmentsHotelEntries()['lila-project.json']!).toString()) as Record<string, unknown>;
    const limits = { attachmentBytes: 1_073_741_825, repositoryBytes: 1_073_741_824 };
    const read = decodeLila(attachmentsHotel({ 'lila-project.json': strToU8(JSON.stringify({ ...manifest, limits })) }));
    expect(read.problems?.[0]).toEqual({
      file: 'lila-project.json',
      message: '"limits.attachmentBytes" must be a positive integer no larger than 1073741824; the default applies.',
    });
    expect(limitsOf(read)).toEqual({ attachmentBytes: 20_971_520, repositoryBytes: 1_073_741_824 });
    expect(decodeLila(encodeLila(read)).limits).toEqual(limits);
    expect(limitsOf({})).toEqual({ attachmentBytes: 20_971_520, repositoryBytes: 209_715_200 });
    expect(reasonOf(() => checkNewAttachment({ limits: { attachmentBytes: 5 } }, [], { name: 'a.pdf', size: 6 }))).toBe('too-large');
  });

  test('sha256Hex and verifyAttachment', async () => {
    const ref = attachmentOf({ type: 'document', id: 'd', name: 'd', revision: 1, attachment: FIELDS.get('constructor') })!;
    const bytes = attachmentsHotelEntries()[ENTRY.pdf]!;
    expect(await sha256Hex(bytes)).toBe(HASH);
    await expect(verifyAttachment(ref, bytes)).resolves.toBeUndefined();
    const flipped = Uint8Array.from(bytes, (byte, i) => (i === 3 ? byte ^ 1 : byte));
    for (const wrong of [flipped, bytes.slice(1)]) await expect(verifyAttachment(ref, wrong)).rejects.toMatchObject({ code: 'LILA-ATTACHMENT', problem: { reason: 'hash-mismatch' } });
  });
});

describe("decodeLilaArchive(…, { attachments: 'skip' }) (§ 5.1)", () => {
  const big = new Uint8Array(20_971_520);
  const BIG = `attachments/${sha256(big)}.pdf`;

  test.each([0, 6] as const)('lists the attachments and reads everything else, level %i', (level) => {
    const bytes = zipSync(attachmentsHotelEntries({ [BIG]: big, 'notes.md': strToU8('kept') }), { level });
    const full = decodeLilaArchive(bytes);
    const { document, preserved } = decodeLilaArchive(bytes, { attachments: 'skip' });
    expect(document).toEqual(full.document);
    expect(Object.keys(preserved.entries).sort()).toEqual([FOREIGN, 'notes.md']);
    expect(preserved.skipped).toEqual(sizesOf(full.preserved.entries).filter(({ file }) => isAttachmentEntry(file)).sort((a, b) => (a.file < b.file ? -1 : 1)));
    expect(preserved.skipped).toContainEqual({ file: BIG, size: 20_971_520 });
    expect(full.preserved).not.toHaveProperty('skipped');
  });

  test('what was read that way is never written', async () => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel(), { attachments: 'skip' });
    expect(() => encodeLila(document, preserved)).toThrow(TypeError);
    expect(() => keptFromPreserved(preserved)).toThrow(TypeError);
    const file = join(await temp(), 'p.lila');
    await writeFile(file, attachmentsHotel());
    await expect(writeLilaFile(file, document, { preserved, overwrite: true })).rejects.toThrow(TypeError);
    expect(new Uint8Array(await readFile(file))).toEqual(attachmentsHotel());
    // Nothing to skip is still a result that did not look.
    expect(decodeLilaArchive(encodeLila(hotelRepository()), { attachments: 'skip' }).preserved.skipped).toEqual([]);
  });

  test('an attachment alone still makes the document version 3', () => {
    const v1 = { version: 1, id: 'p', name: 'p', model: { id: 'm', name: 'model.bpmn', revision: 0 } };
    const bytes = zipSync({ 'lila-project.json': strToU8(JSON.stringify(v1)), 'model.bpmn': strToU8('<a/>'), [BIG]: strToU8('x') });
    for (const attachments of ['read', 'skip'] as const) expect(decodeLilaArchive(bytes, { attachments }).document.formatVersion).toBe(3);
  });

  test('the refusals of the headers are those of a full read', () => {
    const source = zipSync(attachmentsHotelEntries(), { level: 0 });
    const view = new DataView(source.buffer, source.byteOffset);
    let record = view.getUint32(source.length - 6, true);
    const nameAt = (at: number): string => Buffer.from(source.subarray(at + 46, at + 46 + view.getUint16(at + 28, true))).toString();
    while (nameAt(record) !== ENTRY.pdf) record += 46 + view.getUint16(record + 28, true);
    const refused = (offset: number, value: number): void => {
      const bytes = source.slice();
      new DataView(bytes.buffer).setUint32(offset, value, true);
      const code = (options?: { attachments: 'skip' }): unknown => {
        try {
          decodeLilaArchive(bytes, options);
        } catch (error) {
          return (error as { code: unknown }).code;
        }
        return undefined;
      };
      expect(code()).toMatch(/^LILA-(ARCHIVE-DAMAGED|ZIP)$/);
      expect(code({ attachments: 'skip' })).toBe(code());
    };
    refused(record + 24, 21); // the uncompressed size of a stored entry
    refused(record + 20, 0x00ffffff); // data that runs into the next entry
    refused(record + 42, 1); // no local header there
    refused(record + 8, 0x00630000); // an unknown compression method
    refused(source.length - 10, 7); // the size of the directory
  });
});

describe('attach and detach (#934, § 6)', () => {
  const read = (): { document: ProjectDocument; preserved: LilaPreserved; entries: AttachmentEntry[] } => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel());
    return { document, preserved, entries: sizesOf(preserved.entries) };
  };
  const HOUSE = { id: 'constructor', baseRevision: 1, name: 'House rules.txt' };
  const txt = { size: 22, sha256: ENTRY.txt.slice(12, 76) };
  const fresh = strToU8('No pets.\n');
  const refusal = (work: () => unknown): string => {
    try {
      work();
    } catch (error) {
      if (error instanceof CatalogError) return `${error.code}/${error.problem.reason}`;
      expect(error).toBeInstanceOf(AttachmentError);
      return (error as AttachmentError).problem.reason;
    }
    return 'accepted';
  };

  test('attachFile replaces the field, in the order of § 2.1, and says whether the name is new', () => {
    const { document, entries } = read();
    const before = JSON.stringify(document);
    const done = attachFile(document, entries, { ...HOUSE, ...txt });
    expect(done.entry).toEqual({ file: ENTRY.txt, isNew: false });
    expect(done.object.revision).toBe(2);
    expect(Object.keys(done.object['attachment'] as object)).toEqual(['file', 'name', 'mediaType', 'size', 'sha256']);
    expect(done.object['attachment']).toEqual({ file: ENTRY.txt, name: 'House rules.txt', mediaType: 'text/plain', ...txt });
    expect([done.changed, done.change.updated, done.change.created]).toEqual([true, ['document/constructor'], []]);
    expect(done.document.catalog).toContain(done.object);
    expect(JSON.stringify(document)).toBe(before);

    const sha = sha256(fresh);
    expect(attachFile(document, entries, { ...HOUSE, size: fresh.length, sha256: sha }).entry).toEqual({ file: `attachments/${sha}.txt`, isNew: true });
    // The name is stored in NFC.
    const composed = attachFile(document, entries, { ...HOUSE, ...txt, name: 'Re\u0301gles.TXT' });
    expect((composed.object['attachment'] as { name: string }).name).toBe('R\u00e9gles.TXT');
    // The same file again still counts as a change: the save that repairs a damaged entry is not skipped.
    expect(attachFile(done.document, entries, { ...HOUSE, ...txt, baseRevision: 2 }).object.revision).toBe(3);
  });

  test('unknown members of an old field are dropped on replace', () => {
    const { document, entries } = read();
    const catalog = document.catalog!.map((o) => (o.id === 'constructor' ? { ...o, attachment: { ...(o['attachment'] as object), later: 1 } } : o));
    const done = attachFile({ ...document, catalog }, entries, { ...HOUSE, ...txt });
    expect(done.object['attachment']).not.toHaveProperty('later');
  });

  test('a document without the field gets it after `url`', () => {
    const object: CatalogObject = { type: 'document', id: 'd', name: 'd', revision: 1, url: 'https://example.org/a', later: true };
    const done = attachFile({ ...read().document, catalog: [object] }, [], { ...HOUSE, ...txt, id: 'd' });
    expect(Object.keys(done.object)).toEqual(['type', 'id', 'name', 'revision', 'url', 'attachment', 'later']);
    expect(done.entry.isNew).toBe(true);
  });

  test('refusals, in the order of § 4.2 and § 6.1', () => {
    const { document, entries } = read();
    const extra: CatalogObject[] = [
      { type: 'planet', id: 'mars', name: 'Mars', revision: 1 },
      { type: 'role', id: 'porter', name: 'Porter', revision: 1 },
      { type: 'role', id: 'constructor', name: 'Porter too', revision: 1 },
    ];
    const all = { ...document, catalog: [...document.catalog!, ...extra] };
    // Everything wrong at once, so each line shows what is checked first.
    const wrong = { baseRevision: 9, name: '', size: 0, sha256: 'x' };
    const cases: [string, object, string][] = [
      ['nobody', wrong, 'LILA-NO-OBJECT/no-object'],
      ['mars', wrong, 'LILA-CATALOG/read-only'],
      ['porter', wrong, 'not-a-document'],
      ['constructor', wrong, 'LILA-REVISION/revision'],
      ['constructor', { ...wrong, baseRevision: 1 }, 'name'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a' }, 'no-extension'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a.exe' }, 'type-not-allowed'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a.txt' }, 'empty'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a.txt', size: 20_971_521 }, 'too-large'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a.txt', size: 1 }, 'LILA-CATALOG/invalid'],
      ['constructor', { ...wrong, baseRevision: 1, name: 'a.txt', size: 1.5, sha256: txt.sha256 }, 'LILA-CATALOG/invalid'],
    ];
    for (const [id, request, expected] of cases) {
      expect(refusal(() => attachFile(all, entries, { id, ...request } as Parameters<typeof attachFile>[2])), `${id} ${expected}`).toBe(expected);
    }
    expect(refusal(() => detachFile(all, { id: 'porter', baseRevision: 1 }))).toBe('not-a-document');
  });

  test('repository-full: only new bytes count against the limit', () => {
    const { document, entries } = read();
    const full = { ...document, limits: { repositoryBytes: 230 } };
    const one = strToU8('x');
    expect(refusal(() => attachFile(full, entries, { ...HOUSE, size: 1, sha256: sha256(one) }))).toBe('repository-full');
    expect(attachFile(full, entries, { ...HOUSE, ...txt }).entry.isNew).toBe(false);
    // An entry listed twice (kept and staged) counts once; a name outside the grammar not at all.
    const room = { ...document, limits: { repositoryBytes: 231 } };
    expect(attachFile(room, [...entries, ...entries], { ...HOUSE, size: 1, sha256: sha256(one) }).entry.isNew).toBe(true);
  });

  test('detachFile removes the field, valid or not; without one it is refused', () => {
    const { document } = read();
    for (const id of ['constructor', 'document-bad', 'document-trav']) {
      const done = detachFile(document, { id, baseRevision: 1 });
      expect([done.object.revision, Object.hasOwn(done.object, 'attachment'), done.change.updated]).toEqual([2, false, [`document/${id}`]]);
    }
    const bare = detachFile(document, { id: 'constructor', baseRevision: 1 }).document;
    expect(refusal(() => detachFile(bare, { id: 'constructor', baseRevision: 2 }))).toBe('no-attachment');
    expect(refusal(() => detachFile(bare, { id: 'constructor', baseRevision: 1 }))).toBe('LILA-REVISION/revision');
  });
});

describe('what a save removes (#934, § 4.3)', () => {
  const read = (): { fixture: ProjectDocument; preserved: LilaPreserved; entries: AttachmentEntry[] } => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel());
    return { fixture: document, preserved, entries: sizesOf(preserved.entries) };
  };
  const without = (document: ProjectDocument, ...ids: string[]): ProjectDocument => ({ ...document, catalog: document.catalog!.filter((o) => !ids.includes(o.id)) });
  const PDF_USERS = ['constructor', 'document-x9d2k7m4q1wa', 'document-trav'];
  const HELD = (): string[] => Object.values(ENTRY).concat(FOREIGN).sort();
  const MISSING = `attachments/${'0'.repeat(64)}.pdf`;

  test('only what a document of the baseline referred to and nothing refers to now', () => {
    const { fixture, entries } = read();
    expect(settleAttachments(fixture, fixture, entries, [])).toEqual({ keep: HELD(), remove: [], notIncluded: [MISSING] });
    expect(settleAttachments(fixture, without(fixture, 'constructor'), entries, []).remove).toEqual([]);
    const gone = settleAttachments(fixture, without(fixture, ...PDF_USERS), entries, []);
    expect(gone.remove).toEqual([ENTRY.pdf]);
    expect(gone.keep).toEqual(HELD().filter((name) => name !== ENTRY.pdf));
    expect(settleAttachments(fixture, without(fixture, 'document-short'), entries, []).remove).toEqual([ENTRY.short]);
    // The orphan and the name outside the grammar stay, whatever is deleted.
    const none = settleAttachments(fixture, { ...fixture, catalog: [] }, entries, []);
    expect(none.keep).toEqual([ENTRY.orphan, FOREIGN].sort());
    expect(none.notIncluded).toEqual([]);
    expect(settleAttachments(null, { ...fixture, catalog: [] }, entries, [])).toEqual({ keep: HELD(), remove: [], notIncluded: [] });
    // A baseline reference of another type (V7) is not a loaded document's: kept.
    const role: CatalogObject = { type: 'role', id: 'r', name: 'r', revision: 1, attachment: { file: ENTRY.orphan } };
    expect(settleAttachments({ ...fixture, catalog: [role] }, fixture, entries, []).remove).toEqual([]);
  });

  test('an unloaded file or an object of another type keeps the entry', () => {
    const { fixture, entries } = read();
    const document = without(fixture, ...PDF_USERS);
    const role: CatalogObject = { type: 'role', id: 'r', name: 'r', revision: 1, attachment: { sha256: ENTRY.pdf.slice(12, 76) } };
    expect(settleAttachments(fixture, { ...document, catalog: [...document.catalog!, role] }, entries, []).remove).toEqual([]);
    const raw = { file: 'catalog/role/x.json', text: `not JSON: ${ENTRY.pdf.slice(12, 76)}` };
    expect(settleAttachments(fixture, document, entries, [raw]).remove).toEqual([]);
    expect(pruneAttachments(document, entries, [raw]).remove).toEqual([ENTRY.orphan]);
  });

  test('in doubt nothing is removed: no text, or NUL characters between the digits', () => {
    const { fixture, entries } = read();
    const document = without(fixture, ...PDF_USERS);
    const utf16 = new TextDecoder().decode(Buffer.from(JSON.stringify({ attachment: { sha256: ENTRY.pdf.slice(12, 76) } }), 'utf16le'));
    for (const text of [null, utf16, undefined as unknown as string]) {
      const unloaded = function* (): Generator<UnloadedCatalogFile> {
        yield { file: 'catalog/document/a.json', text: '{}' };
        yield { file: 'catalog/document/b.json', text };
      };
      expect(settleAttachments(fixture, document, entries, unloaded())).toEqual({ keep: HELD(), remove: [], notIncluded: [MISSING] });
      expect(pruneAttachments(document, entries, unloaded())).toEqual({ remove: [] });
    }
    // An empty file is a text, and names nothing.
    expect(settleAttachments(fixture, document, entries, [{ file: 'catalog/x.json', text: '' }]).remove).toEqual([ENTRY.pdf]);
  });

  test('pruneAttachments names the V5 entries, and no other', () => {
    const { fixture, entries } = read();
    expect(pruneAttachments(fixture, entries, [])).toEqual({ remove: [ENTRY.orphan] });
  });

  test('withAttachments: removals, and staged entries the document refers to, compared with nothing', () => {
    const { fixture, preserved } = read();
    const right = preserved.entries[ENTRY.txt]!;
    const changed = Uint8Array.from(right, (byte, at) => (at === 0 ? byte ^ 1 : byte));
    const damaged = { ...preserved, entries: Object.assign(Object.create(null) as Record<string, Uint8Array>, preserved.entries, { [ENTRY.txt]: changed }) };
    const unused = `attachments/${'d'.repeat(64)}.txt`;
    const staged = new Map([[ENTRY.txt, right], [unused, right], [FOREIGN, right]]);
    const result = withAttachments(fixture, damaged, { staged, remove: [ENTRY.orphan, FOREIGN, 'lila-project.json'] });
    expect(result.entries[ENTRY.txt]).toBe(right);
    expect(result.entries[unused]).toBeUndefined();
    expect(result.entries[FOREIGN]).toBe(preserved.entries[FOREIGN]);
    expect(result.entries[ENTRY.orphan]).toBeUndefined();
    expect(damaged.entries[ENTRY.txt]).toBe(changed);
    expect(damaged.entries[ENTRY.orphan]).toBeDefined();
    expect([result.objects, result.slugs, result.models]).toEqual([damaged.objects, damaged.slugs, damaged.models]);
    expect(Object.getPrototypeOf(result.entries)).toBeNull();
    // Bytes that do not match the name go in all the same: the caller's to leave out.
    expect(withAttachments(fixture, preserved, { staged: new Map([[ENTRY.txt, changed]]) }).entries[ENTRY.txt]).toBe(changed);
    // A removed entry the document refers to again comes back (an undo after a save).
    const removed = withAttachments(fixture, preserved, { remove: [ENTRY.txt] });
    expect(removed.entries[ENTRY.txt]).toBeUndefined();
    expect(withAttachments(fixture, removed, { staged }).entries[ENTRY.txt]).toBe(right);
  });

  test('withAttachments refuses a read that skipped the attachments', () => {
    const { document, preserved } = decodeLilaArchive(attachmentsHotel(), { attachments: 'skip' });
    expect(() => withAttachments(document, preserved, {})).toThrow(TypeError);
  });

  test('without the field and without entries, every new function leaves the bytes as they are', () => {
    for (const source of [hotelRepository(), hotelDocument(2)]) {
      const saved = encodeLila(source);
      const { document, preserved } = decodeLilaArchive(saved);
      const entries = sizesOf(preserved.entries);
      expect(settleAttachments(document, document, entries, [])).toEqual({ keep: [], remove: [], notIncluded: [] });
      expect(pruneAttachments(document, entries, [])).toEqual({ remove: [] });
      const after = withAttachments(document, preserved, { staged: new Map([[ENTRY.txt, strToU8('x')]]), remove: [] });
      expect(sha256(encodeLila(document, after))).toBe(sha256(saved));
    }
  });

  test('65,000 entries of one hash, thousands of objects and unloaded files: attach, settle and prune are linear', () => {
    const shared = 'b'.repeat(64);
    const entries: AttachmentEntry[] = [];
    const catalog: CatalogObject[] = [];
    for (let i = 0; i < 65_000; i++) entries.push({ file: `attachments/${shared}.${i.toString(36)}`, size: 1 });
    for (let i = 0; i < 20_000; i++) catalog.push({ type: 'document', id: `d-${i}`, name: 'd', revision: 1, attachment: { sha256: shared, file: `attachments/${shared}.${i.toString(36)}` } });
    const unloaded = Array.from({ length: 5_000 }, (_, i) => ({ file: `catalog/document/x${i}.json`, text: `{ ${shared}` }));
    const baseline = { ...read().fixture, catalog };
    const start = performance.now();
    expect(settleAttachments(baseline, baseline, entries, unloaded).keep).toHaveLength(65_000);
    expect(settleAttachments(baseline, { ...baseline, catalog: [] }, entries, []).remove).toHaveLength(65_000);
    expect(pruneAttachments({ catalog: [] } as unknown as ProjectDocument, entries, []).remove).toHaveLength(65_000);
    attachFile({ ...baseline, limits: { repositoryBytes: 1_073_741_824 } }, entries, { id: 'd-0', baseRevision: 1, name: 'a.txt', size: 1, sha256: shared });
    expect(withAttachments(baseline, { entries: {}, objects: {}, slugs: [] }, { remove: entries.map((e) => e.file) }).entries).toEqual({});
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});
