/**
 * `lila catalog attach|detach|extract|attachments` and what `show`, `delete` and `project show` say
 * of attached files (#936, RM-04 § 6, § 15), through `main()` on the fixture of #932 written to disk.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { decodeLila, encodeLila } from '../src/project/index.js';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FOREIGN } from './project/fixtures/attachments-hotel.js';

const PDF = '%PDF-1.4 qa synthetic\n';
const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

let scratch: string;
let file: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-attach-'));
  file = at('hotel.lila');
  writeFileSync(file, attachmentsHotel());
  writeFileSync(at('form.pdf'), PDF);
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const at = (name: string): string => join(scratch, name);
const hashOf = (path: string): string => sha(readFileSync(path));
const entries = (): Record<string, Uint8Array> => unzipSync(new Uint8Array(readFileSync(file)));

async function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(argv);
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}

/** `lila catalog <sub> <file> …--json`, which must succeed. */
async function json(sub: string, ...argv: string[]): Promise<Record<string, unknown>> {
  const { code, out, err } = await lila('catalog', sub, file, ...argv, '--json');
  expect(code, err).toBe(0);
  return JSON.parse(out) as Record<string, unknown>;
}

describe('attach, show and extract', () => {
  test('a new document gets the file, stored, and it comes back with the same hash', async () => {
    const { object } = (await json('create', '--type', 'document', '--name', 'Form')) as { object: { id: string } };
    await json('attach', object.id, '--file', at('form.pdf'), '--base-revision', '1');
    const shown = await lila('catalog', 'show', file, object.id);
    expect(shown.out).toContain('attachmentState: present');
    expect(await json('show', object.id)).toMatchObject({ attachmentState: 'present' });
    expect(Object.keys(entries())).toContain(`attachments/${sha(PDF)}.pdf`);
    // Level 0: the bytes are in the archive as they are.
    expect(readFileSync(file).includes(PDF)).toBe(true);
    mkdirSync(at('out'));
    expect((await lila('catalog', 'extract', file, object.id, '--out', at('out'))).code).toBe(0);
    expect(hashOf(at('out/form.pdf'))).toBe(sha(PDF));
  });

  test('attaching the right file over a damaged entry writes it again', async () => {
    const txt = attachmentsHotelEntries()[ENTRY.txt]!;
    const broken = Uint8Array.from(txt, (byte, i) => (i === 0 ? byte ^ 1 : byte));
    writeFileSync(file, attachmentsHotel({ [ENTRY.txt]: broken }));
    expect(await json('attachments', '--verify')).toMatchObject({ damaged: ['document-short', 'document-txt'] });
    expect((await lila('catalog', 'extract', file, 'document-txt', '--out', at('no.txt'))).err).toContain('E-ADJUNTO: hash-mismatch');
    expect(existsSync(at('no.txt'))).toBe(false);
    writeFileSync(at('quiet-hours.txt'), txt);
    const done = await json('attach', 'document-txt', '--file', at('quiet-hours.txt'), '--base-revision', '1');
    expect(done).toMatchObject({ attachmentsWritten: [ENTRY.txt], attachmentsRemoved: [] });
    expect(await json('attachments', '--verify')).toMatchObject({ damaged: ['document-short'] });
    await json('extract', 'document-txt', '--out', at('yes.txt'));
    expect(hashOf(at('yes.txt'))).toBe(sha(txt));
  });

  test('a symlink as --file is followed and keeps its own name', async () => {
    writeFileSync(at('target.bin'), 'linked\n');
    symlinkSync(at('target.bin'), at('Linked.txt'));
    const done = await json('attach', 'document-txt', '--file', at('Linked.txt'), '--base-revision', '1');
    expect(done).toMatchObject({ object: { attachment: { name: 'Linked.txt', size: 7 } }, attachmentsRemoved: [ENTRY.txt] });
  });

  test('--dry-run of the first file of a repository says what would be written', async () => {
    writeFileSync(file, encodeLila({ ...decodeLila(attachmentsHotel()), catalog: [{ type: 'document', id: 'document-a', name: 'A', revision: 1 }] }));
    const before = hashOf(file);
    const dry = await json('attach', 'document-a', '--file', at('form.pdf'), '--base-revision', '1', '--dry-run');
    expect(dry).toMatchObject({ written: false, attachmentsWritten: [`attachments/${sha(PDF)}.pdf`] });
    expect(hashOf(file)).toBe(before);
  });

  test('--dry-run reports the change and writes nothing', async () => {
    const before = hashOf(file);
    writeFileSync(at('new.txt'), 'new\n');
    const entry = `attachments/${sha('new\n')}.txt`;
    expect(await json('attach', 'document-txt', '--file', at('new.txt'), '--base-revision', '1', '--dry-run')).toMatchObject({
      written: false,
      attachmentsWritten: [entry],
      attachmentsRemoved: [ENTRY.txt],
    });
    expect(await json('detach', 'document-txt', '--base-revision', '1', '--dry-run')).toMatchObject({ attachmentsRemoved: [ENTRY.txt] });
    expect(await json('delete', 'document-txt', '--dry-run')).toMatchObject({ attachmentsRemoved: [ENTRY.txt] });
    expect(hashOf(file)).toBe(before);
  });
});

describe('refusals leave the file as it was', () => {
  test.each<[string, string, () => void]>([
    ['tool.exe', 'type-not-allowed', () => writeFileSync(at('tool.exe'), 'MZ')],
    ['notes', 'no-extension', () => writeFileSync(at('notes'), 'x')],
    ['notes.tostring', 'type-not-allowed', () => writeFileSync(at('notes.tostring'), 'x')],
    ['empty.pdf', 'empty', () => writeFileSync(at('empty.pdf'), '')],
    [
      'big.pdf',
      'too-large',
      () => {
        writeFileSync(at('big.pdf'), '');
        truncateSync(at('big.pdf'), 20_971_521);
      },
    ],
    ['folder.pdf', 'unreadable', () => mkdirSync(at('folder.pdf'))],
    ['gone.pdf', 'unreadable', () => {}],
    // Would block for ever if it were opened as a file is.
    ...(process.platform === 'win32' ? [] : [['pipe.pdf', 'unreadable', () => void execFileSync('mkfifo', [at('pipe.pdf')])] as [string, string, () => void]]),
  ])('--file %s: %s', async (name, reason, make) => {
    make();
    const before = hashOf(file);
    const { code, err } = await lila('catalog', 'attach', file, 'document-txt', '--file', at(name), '--base-revision', '1');
    expect(code).toBe(1);
    expect(err).toContain(`E-ADJUNTO: ${reason}: `);
    expect(hashOf(file)).toBe(before);
  });

  test('a role is not a document; the reason is in Spanish too', async () => {
    const { object } = (await json('create', '--type', 'role', '--name', 'Clerk')) as { object: { id: string } };
    const before = hashOf(file);
    const refused = await lila('catalog', 'attach', file, object.id, '--file', at('form.pdf'), '--base-revision', '1');
    expect(refused).toMatchObject({ code: 1, err: expect.stringContaining('E-ADJUNTO: not-a-document: only a document') });
    const spanish = await lila('catalog', 'detach', file, 'document-exe', '--base-revision', '9', '--locale', 'es');
    expect(spanish.err).toContain('E-REVISION');
    const none = await lila('catalog', 'extract', file, object.id, '--out', at('x'), '--locale', 'es');
    expect(none.err).toContain('E-ADJUNTO: not-a-document: solo un documento');
    expect(hashOf(file)).toBe(before);
  });

  test.each([
    ['document-miss', 'missing'],
    ['document-bad', 'invalid'],
    ['document-trav', 'invalid'],
    ['document-short', 'hash-mismatch'],
  ])('extract %s: %s, and no output file', async (id, reason) => {
    const { code, err } = await lila('catalog', 'extract', file, id, '--out', at('new/out.pdf'));
    expect(code).toBe(1);
    expect(err).toContain(`E-ADJUNTO: ${reason}: `);
    expect(existsSync(at('new'))).toBe(false);
  });
});

describe('extract destinations', () => {
  const extract = (out: string, ...more: string[]) => lila('catalog', 'extract', file, 'constructor', '--out', out, ...more);

  test('an existing file needs --force; the project is refused even with it', async () => {
    writeFileSync(at('kept.pdf'), 'mine');
    expect((await extract(at('kept.pdf'))).code).toBe(1);
    expect(readFileSync(at('kept.pdf'), 'utf8')).toBe('mine');
    expect((await extract(at('kept.pdf'), '--force')).code).toBe(0);
    const before = hashOf(file);
    linkSync(file, at('hard.lila'));
    symlinkSync(file, at('soft.lila'));
    mkdirSync(at('sub'));
    for (const out of [file, `${scratch}/sub/../hotel.lila`, at('hard.lila'), at('soft.lila')]) {
      for (const force of [[], ['--force']]) expect((await extract(out, ...force)).code).toBe(1);
    }
    expect(hashOf(file)).toBe(before);
  });

  test('a symlink at the destination is never written through', async () => {
    writeFileSync(at('victim'), 'keep');
    symlinkSync(at('victim'), at('link'));
    symlinkSync(at('nowhere'), at('dangling'));
    expect((await extract(at('link'))).code).toBe(1);
    expect((await extract(at('dangling'))).code).toBe(1);
    expect((await extract(at('link'), '--force')).code).toBe(0);
    expect(readFileSync(at('victim'), 'utf8')).toBe('keep');
    expect(lstatSync(at('link')).isSymbolicLink()).toBe(false);
    expect(existsSync(at('nowhere'))).toBe(false);
  });

  test('into a folder, under the safe name; an executable extension may be exported', async () => {
    const all = attachmentsHotelEntries();
    const name = 'catalog/document/document-txt.json';
    const object = JSON.parse(Buffer.from(all[name]!).toString('utf8')) as { attachment: { name: string } };
    object.attachment.name = '../../etc/passwd.txt';
    writeFileSync(file, attachmentsHotel({ [name]: strToU8(JSON.stringify(object)) }));
    mkdirSync(at('a/b'), { recursive: true });
    await json('extract', 'document-txt', '--out', at('a/b'));
    expect(readdirSync(at('a/b'))).toEqual(['_.._etc_passwd.txt']);
    expect(readdirSync(at('a'))).toEqual(['b']);
    await json('extract', 'document-exe', '--out', at('a/b'));
    expect(readdirSync(at('a/b'))).toContain('tool.exe');
  });
});

describe('attachments, delete and project show', () => {
  test('--verify lists missing, damaged and unreferenced; --prune removes only the last', async () => {
    const listed = await json('attachments', '--verify');
    expect(listed).toMatchObject({
      missing: ['document-miss'],
      damaged: ['document-short'],
      unreferenced: [ENTRY.orphan],
      foreign: [FOREIGN],
    });
    const before = Object.keys(entries()).sort();
    expect(await json('attachments', '--prune')).toMatchObject({ removed: [ENTRY.orphan], unreferenced: [] });
    expect(Object.keys(entries()).sort()).toEqual(before.filter((name) => name !== ENTRY.orphan && !name.endsWith('.DS_Store')));
    // Nothing left to remove: the file is not rewritten.
    const after = hashOf(file);
    expect(await json('attachments', '--prune')).toMatchObject({ removed: [] });
    expect(hashOf(file)).toBe(after);
  });

  test('constructor: show, detach, attach, delete', async () => {
    expect(await json('show', 'constructor')).toMatchObject({ attachmentState: 'present' });
    // Its entry is another document's too: it stays.
    expect(await json('detach', 'constructor', '--base-revision', '1')).toMatchObject({ attachmentsRemoved: [] });
    expect(await json('show', 'constructor')).not.toHaveProperty('attachmentState');
    expect((await lila('catalog', 'detach', file, 'constructor', '--base-revision', '2')).err).toContain('E-ADJUNTO: no-attachment');
    await json('attach', 'constructor', '--file', at('form.pdf'), '--base-revision', '2');
    expect(await json('delete', 'constructor')).toMatchObject({ attachmentsRemoved: [] });
    expect(Object.keys(entries())).toContain(ENTRY.pdf);
  });

  test('project show counts the attachments, and says nothing without them', async () => {
    const summary = { count: 7, missing: 1, unreferenced: 1 };
    const shown = await lila('project', 'show', file, '--json');
    expect((JSON.parse(shown.out) as { attachments: unknown }).attachments).toMatchObject(summary);
    expect((await lila('project', 'show', file)).out).toContain('Attachments: 7 entries, ');
    const example = new URL('../../../examples/pedido.lila', import.meta.url).pathname;
    expect((await lila('project', 'show', example, '--json')).out).not.toContain('"attachments"');
    expect((await lila('project', 'show', example)).out).not.toContain('Attachments');
  });

  test('attach over a file removes the old entry and keeps the others', async () => {
    const extra = { 'vendor/x.bin': new Uint8Array([1, 2]) };
    writeFileSync(file, zipSync({ ...attachmentsHotelEntries(), ...extra }));
    await json('attach', 'document-png', '--file', at('form.pdf'), '--base-revision', '1');
    expect(entries()['vendor/x.bin']).toEqual(extra['vendor/x.bin']);
    expect(Object.keys(entries())).not.toContain(ENTRY.png);
  });
});
