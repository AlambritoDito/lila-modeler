import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, zipSync, type Zippable } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import { decodeLilaArchive, ProjectFormatError, readLilaPreserved } from '../../src/project/index.js';
import { readLilaFile, writeLilaFile } from '../../src/project-fs/index.js';

/** #845: an archive whose records lie is refused, never read truncated. */

const NOTES = 'x'.repeat(3_200);
const MODEL = `<?xml version="1.0"?>${'<a/>'.repeat(50)}`;
const manifest = JSON.stringify({ version: 1, id: 'p', name: 'p', model: { id: 'm', name: 'model.bpmn', revision: 0 } });

const archive = (level: 0 | 6, extra: Zippable = {}): Uint8Array =>
  zipSync({ 'lila-project.json': strToU8(manifest), 'model.bpmn': strToU8(MODEL), 'notes.md': strToU8(NOTES), ...extra }, { level });

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const endRecord = (bytes: Uint8Array): number => bytes.length - 22;

/** The offset of the central directory record of `name`. */
function central(bytes: Uint8Array, name: string): number {
  let at = view(bytes).getUint32(endRecord(bytes) + 16, true);
  while (Buffer.from(bytes.subarray(at + 46, at + 46 + view(bytes).getUint16(at + 28, true))).toString() !== name) {
    at += 46 + view(bytes).getUint16(at + 28, true) + view(bytes).getUint16(at + 30, true) + view(bytes).getUint16(at + 32, true);
  }
  return at;
}

/** A copy of `bytes` with 4-byte central directory fields of `name` changed: 20 compressed size, 24 uncompressed. */
function patched(bytes: Uint8Array, name: string, fields: Record<number, number>): Uint8Array {
  const copy = bytes.slice();
  const at = central(copy, name);
  for (const [field, value] of Object.entries(fields)) view(copy).setUint32(at + Number(field), value, true);
  return copy;
}

function refused(bytes: Uint8Array): void {
  for (const read of [decodeLilaArchive, readLilaPreserved]) {
    let refusal: ProjectFormatError | undefined;
    try {
      read(bytes);
    } catch (error) {
      refusal = error as ProjectFormatError;
    }
    expect(refusal?.code, read.name).toBe('LILA-ARCHIVE-DAMAGED');
    // The records are at fault, not the content: refused by the reader, not reported as a bad checksum.
    expect(refusal?.message, read.name).toMatch(/^the \.lila archive is damaged: /);
    expect(refusal?.message, read.name).not.toContain('checksum');
  }
}

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe('a .lila whose records lie (#845)', () => {
  test('the unpatched archives open', () => {
    for (const level of [0, 6] as const) {
      expect(Object.keys(decodeLilaArchive(archive(level)).preserved.entries)).toEqual(['notes.md']);
      expect(readLilaPreserved(archive(level)).id).toBe('p');
    }
  });

  test('a deflated entry declaring less, or more, than it holds', () => {
    for (const size of [10, 0, 3_199, 3_201, 100_000]) refused(patched(archive(6), 'notes.md', { 24: size }));
    // The model, which `readLilaPreserved` does not return.
    refused(patched(archive(6), 'model.bpmn', { 24: MODEL.length - 20 }));
  });

  test('a deflated entry declaring 0 / 0 is refused; a really empty one opens', () => {
    for (const name of ['notes.md', 'model.bpmn']) refused(patched(archive(6), name, { 20: 0, 24: 0 }));
    for (const level of [0, 6] as const) {
      const empty = decodeLilaArchive(archive(level, { 'empty.txt': new Uint8Array(0), 'dir/': new Uint8Array(0) }));
      expect(empty.preserved.entries['empty.txt']).toHaveLength(0);
    }
  });

  test('a stored entry whose sizes disagree, or that does not reach the next record', () => {
    refused(patched(archive(0), 'notes.md', { 20: 10 }));
    refused(patched(archive(0), 'notes.md', { 24: 10 }));
    refused(patched(archive(0), 'notes.md', { 24: 4_000 }));
    // Both sizes lie alike: only the gap before the next record, here the directory, tells.
    refused(patched(archive(0), 'notes.md', { 20: 10, 24: 10 }));
    refused(patched(archive(0), 'model.bpmn', { 20: 10, 24: 10 }));
    refused(patched(archive(0), 'model.bpmn', { 20: MODEL.length + 40, 24: MODEL.length + 40 }));
  });

  test('a count that is not the number of entries of the directory', () => {
    for (const count of [0, 2, 4]) {
      const bytes = archive(6).slice();
      view(bytes).setUint16(endRecord(bytes) + 8, count, true);
      refused(bytes);
    }
  });

  test('a wrapped count: 65,539 entries and no ZIP64 say 3', () => {
    const many: Zippable = {};
    for (let i = 0; i < 65_536; i++) many[`f/${i}`] = new Uint8Array(0);
    const bytes = archive(0, many);
    expect(view(bytes).getUint16(endRecord(bytes) + 8, true)).toBe(3);
    refused(bytes);
  }, 60_000);

  test('a data descriptor after a stored entry is read, and does not excuse a short size', () => {
    // `notes.md` is the last entry: put a signed 16-byte descriptor between it and the directory.
    const plain = archive(0);
    const directory = view(plain).getUint32(endRecord(plain) + 16, true);
    const bytes = new Uint8Array(plain.length + 16);
    bytes.set(plain.subarray(0, directory));
    bytes.set(plain.subarray(directory), directory + 16);
    view(bytes).setUint32(directory, 0x08074b50, true);
    view(bytes).setUint32(directory + 8, NOTES.length, true);
    view(bytes).setUint32(directory + 12, NOTES.length, true);
    view(bytes).setUint32(endRecord(bytes) + 16, directory + 16, true);
    view(bytes).setUint16(central(bytes, 'notes.md') + 8, 8, true);
    expect(decodeLilaArchive(bytes).preserved.entries['notes.md']).toEqual(strToU8(NOTES));
    refused(patched(bytes, 'notes.md', { 20: NOTES.length - 4, 24: NOTES.length - 4 }));
  });

  test('a file is refused on open and on an in-place save, and stays byte for byte', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-845-'));
    dirs.push(dir);
    const file = join(dir, 'p.lila');
    await writeFile(file, archive(6));
    const { document } = await readLilaFile(file);
    const damaged = patched(archive(6), 'notes.md', { 24: 10 });
    await writeFile(file, damaged);
    const refusal = { code: 'E-ARCHIVO-DANADO', message: expect.stringContaining('está dañado') };
    await expect(readLilaFile(file)).rejects.toMatchObject(refusal);
    await expect(writeLilaFile(file, document, { overwrite: true })).rejects.toMatchObject(refusal);
    expect(new Uint8Array(await readFile(file))).toEqual(damaged);
  });
});
