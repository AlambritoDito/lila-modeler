/**
 * #951: every entry is checked against its CRC-32. A damaged entry is never read as good nor
 * dropped: it refuses the archive by name, except an attachment, which is kept and reported.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as nodeCrc32 } from 'node:zlib';

import { strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough, zipSync, type Zippable } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import { main } from '../../src/cli.js';
import { tableCrc32 } from '../../src/project/crc32.js';
import { decodeLilaArchive, encodeLila, ProjectFormatError, readLilaPreserved } from '../../src/project/index.js';
import { openLilaProcess, readLilaFile, writeLilaFile } from '../../src/project-fs/index.js';

const manifest = JSON.stringify({ version: 1, id: 'p', name: 'p', model: { id: 'm', name: 'model.bpmn', revision: 0 } });

/** Deflate stores bytes that do not compress as they are, so a flipped one still inflates. */
const noise = Uint8Array.from({ length: 4_000 }, (_, i) => createHash('sha256').update(String(i)).digest()[0]!);
const PDF = noise.slice(0, 500);
const ATTACHMENT = `attachments/${createHash('sha256').update(PDF).digest('hex')}.pdf`;

const archive = (level: 0 | 6, extra: Zippable = {}): Uint8Array =>
  zipSync({ 'lila-project.json': strToU8(manifest), 'model.bpmn': strToU8('<a/>'), 'notes.md': noise, [ATTACHMENT]: PDF, ...extra }, { level });

/** A copy of `bytes` with one byte of the content of `name` flipped. */
function flipped(bytes: Uint8Array, name: string): Uint8Array {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  let at = 0; // zipSync writes no descriptors: the local headers follow one another
  while (Buffer.from(copy.subarray(at + 30, at + 30 + view.getUint16(at + 26, true))).toString() !== name) {
    at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + view.getUint32(at + 18, true);
    expect(view.getUint32(at, true), `no entry ${name}`).toBe(0x04034b50);
  }
  const data = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  copy[data + 100 < copy.length ? data + 100 : data] ^= 1;
  return copy;
}

function refusal(read: () => unknown): ProjectFormatError {
  try {
    read();
  } catch (error) {
    return error as ProjectFormatError;
  }
  throw new Error('not refused');
}

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function onDisk(bytes: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-crc-'));
  dirs.push(dir);
  const file = join(dir, 'p.lila');
  await writeFile(file, bytes);
  return file;
}

describe('the CRC-32 of every entry (#951)', () => {
  test('the tables and Node agree', () => {
    for (const size of [0, 1, 7, 8, 9, 15, 16, 17, 1_000, 4_000]) {
      expect(tableCrc32(noise.subarray(3, 3 + size)), String(size)).toBe(nodeCrc32(noise.subarray(3, 3 + size)));
    }
  });

  test.each([0, 6] as const)('level %i: a flipped byte refuses the archive by name, in every reader', async (level) => {
    expect(JSON.stringify(decodeLilaArchive(archive(level)).document.problems)).not.toContain('checksum');
    for (const name of ['notes.md', 'lila-project.json', 'model.bpmn']) {
      const bytes = name === 'notes.md' ? flipped(archive(level), name) : flipped(archive(level, { [name]: noise }), name);
      for (const read of [decodeLilaArchive, readLilaPreserved]) {
        const error = refusal(() => read(bytes));
        expect([error.code, error.damagedEntry], `${read.name} ${name}`).toEqual(['LILA-ARCHIVE-DAMAGED', name]);
      }
    }
    const bytes = flipped(archive(level), 'notes.md');
    const file = await onDisk(bytes);
    await expect(readLilaFile(file)).rejects.toThrow(/"notes\.md" no coincide/);
    await expect(openLilaProcess(file)).rejects.toThrow('"notes.md" does not match its checksum');
    await expect(openLilaProcess(file, { locale: 'es' })).rejects.toThrow('"notes.md" no coincide con su suma');
    const said: string[] = [];
    const log = console.error;
    console.error = (line: string) => void said.push(line);
    try {
      expect(await main(['project', 'show', file])).not.toBe(0);
    } finally {
      console.error = log;
    }
    expect(said.join('\n')).toContain('"notes.md" does not match its checksum');
    // A save in place over it refuses: the damaged entry is never written back as good.
    const good = decodeLilaArchive(archive(level));
    await expect(writeLilaFile(file, good.document, { overwrite: true })).rejects.toMatchObject({ code: 'E-ARCHIVO-DANADO' });
    expect((await readFile(file)).equals(bytes)).toBe(true);
  });

  test.each([0, 6] as const)('level %i: a damaged attachment is reported and kept byte for byte', async (level) => {
    const source = level === 0 ? archive(0) : zipSync({ ...unzipSync(archive(0)), [ATTACHMENT]: [PDF, { level: 6 }] });
    const bytes = flipped(source, ATTACHMENT);
    const damaged = unzipSync(bytes)[ATTACHMENT]!;
    expect(damaged).not.toEqual(PDF);
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.problems?.[0]).toEqual({ file: ATTACHMENT, message: 'does not match its checksum: the attachment is damaged; kept as is.' });
    expect(preserved.entries[ATTACHMENT]).toEqual(damaged);
    expect(readLilaPreserved(bytes).preserved.entries[ATTACHMENT]).toEqual(damaged);
    expect(unzipSync(encodeLila(document, preserved))[ATTACHMENT]).toEqual(damaged);
    const file = await onDisk(bytes);
    const opened = await readLilaFile(file);
    await writeLilaFile(file, opened.document, { preserved: opened.preserved });
    expect(unzipSync(await readFile(file))[ATTACHMENT]).toEqual(damaged);
  });

  test('a name under attachments/ that is not content-addressed refuses like any other', () => {
    for (const name of ['attachments/notes.txt', `attachments/x/${'a'.repeat(64)}.pdf`]) {
      expect(refusal(() => decodeLilaArchive(flipped(archive(0, { [name]: noise }), name))).damagedEntry).toBe(name);
    }
  });

  test('litter is never read into the project, damaged or not', () => {
    for (const name of ['.DS_Store', '__MACOSX/x', 'Thumbs.db']) {
      expect(JSON.stringify(decodeLilaArchive(flipped(archive(0, { [name]: noise }), name)).document.problems)).not.toContain('checksum');
    }
  });

  test('a streamed archive (data descriptors, zeros in the local header) opens', () => {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((error, chunk) => {
      if (error !== null) throw error;
      chunks.push(chunk);
    });
    for (const [name, data, Entry] of [
      ['lila-project.json', strToU8(manifest), ZipDeflate],
      ['model.bpmn', strToU8('<a/>'), ZipPassThrough],
      ['notes.md', noise, ZipDeflate],
      ['empty.txt', new Uint8Array(0), ZipPassThrough],
    ] as const) {
      const entry = new Entry(name);
      zip.add(entry);
      entry.push(data, true);
    }
    zip.end();
    const bytes = new Uint8Array(Buffer.concat(chunks));
    expect(new DataView(bytes.buffer).getUint32(14, true)).toBe(0); // no CRC in the local header
    const { preserved, document } = decodeLilaArchive(bytes);
    expect(preserved.entries['notes.md']).toEqual(noise);
    expect(document.problems?.map((p) => p.file)).toEqual(['empty.txt', 'notes.md']); // not damaged, only unknown
    expect(document.problems?.some((p) => p.message.includes('checksum'))).toBe(false);
  });
});
