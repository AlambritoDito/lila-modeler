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
import { hotelRepository } from './fixtures/hotel.js';
import { measuredHotel } from './fixtures/measurements-hotel.js';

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
    await expect(readLilaFile(file)).rejects.toThrow(/"notes\.md" no coincide.*descomprime una copia.*"processes"/);
    await expect(openLilaProcess(file)).rejects.toThrow(/"notes\.md" does not match its checksum.*unzip a copy.*"processes"/);
    await expect(openLilaProcess(file, { locale: 'es' })).rejects.toThrow(/"notes\.md" no coincide con su suma.*descomprime una copia.*"processes"/);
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
    const { document, preserved, damaged: names } = decodeLilaArchive(bytes);
    expect([names, decodeLilaArchive(source).damaged]).toEqual([[ATTACHMENT], undefined]);
    expect(document.problems?.[0]).toEqual({ file: ATTACHMENT, message: 'does not match its checksum: the attachment is damaged; kept as is.' });
    expect(preserved.entries[ATTACHMENT]).toEqual(damaged);
    expect(readLilaPreserved(bytes).preserved.entries[ATTACHMENT]).toEqual(damaged);
    expect(unzipSync(encodeLila(document, preserved))[ATTACHMENT]).toEqual(damaged);
    const file = await onDisk(bytes);
    const opened = await readLilaFile(file);
    await writeLilaFile(file, opened.document, { preserved: opened.preserved });
    expect(unzipSync(await readFile(file))[ATTACHMENT]).toEqual(damaged);
  });

  test('a compressed entry that no longer inflates is refused by its name too', () => {
    // 0xFF as the first byte of a deflate stream: a block type that does not exist.
    const bytes = archive(6);
    const at = Buffer.from(bytes).indexOf('notes.md') + 'notes.md'.length;
    bytes[at] = 0xff;
    for (const read of [decodeLilaArchive, readLilaPreserved]) {
      const error = refusal(() => read(bytes));
      expect([error.code, error.damagedEntry, error.message]).toEqual(['LILA-ARCHIVE-DAMAGED', 'notes.md', expect.stringContaining('"notes.md" does not inflate')]);
    }
  });

  // The sizes are in two places. Only damaged content names an entry, and so the advice to remove it.
  const writers = {
    'sizes in the local header': (level: 0 | 6): Uint8Array => archive(level, { 'notes.md': noise }),
    'sizes in a data descriptor': (level: 0 | 6): Uint8Array => {
      const chunks: Uint8Array[] = [];
      const zip = new Zip((_error, chunk) => void chunks.push(chunk));
      for (const [name, data] of [['lila-project.json', strToU8(manifest)], ['model.bpmn', strToU8('<a/>')], ['notes.md', noise]] as const) {
        const entry = level === 0 ? new ZipPassThrough(name) : new ZipDeflate(name);
        zip.add(entry);
        entry.push(data, true);
      }
      zip.end();
      return new Uint8Array(Buffer.concat(chunks));
    },
    'sizes in a ZIP64 extra field': (level: 0 | 6): Uint8Array => {
      // The first record of `zipSync`, rewritten as a ZIP64 writer declares it locally.
      const source = archive(level, { 'notes.md': noise });
      const view = new DataView(source.buffer, source.byteOffset);
      const [packed, size, nameLength] = [view.getUint32(18, true), view.getUint32(22, true), view.getUint16(26, true)];
      const extra = new DataView(new ArrayBuffer(20));
      extra.setUint16(0, 1, true);
      extra.setUint16(2, 16, true);
      extra.setUint32(4, size, true);
      extra.setUint32(12, packed, true);
      const head = 30 + nameLength;
      const bytes = new Uint8Array(Buffer.concat([source.subarray(0, head), new Uint8Array(extra.buffer), source.subarray(head)]));
      const out = new DataView(bytes.buffer);
      out.setUint32(18, 0xffffffff, true);
      out.setUint32(22, 0xffffffff, true);
      out.setUint16(28, 20, true);
      const end = bytes.length - 22;
      out.setUint32(end + 16, out.getUint32(end + 16, true) + 20, true);
      let record = out.getUint32(end + 16, true);
      for (let i = 0; i < out.getUint16(end + 10, true); i++) {
        if (out.getUint32(record + 42, true) > 0) out.setUint32(record + 42, out.getUint32(record + 42, true) + 20, true);
        record += 46 + out.getUint16(record + 28, true) + out.getUint16(record + 30, true) + out.getUint16(record + 32, true);
      }
      return bytes;
    },
  };

  describe.each(Object.entries(writers))('%s', (_writer, write) => {
    test.each([0, 6] as const)('level %i: an entry is named only when its own content is damaged', (level) => {
      // The first entry of each archive is the manifest.
      const good = write(level);
      expect(decodeLilaArchive(good).document.problems?.some((p) => p.message.includes('checksum')) ?? false).toBe(false);
      const view = new DataView(good.buffer, good.byteOffset);
      const central = view.getUint32(good.length - 6, true);
      const data = 30 + view.getUint16(26, true) + view.getUint16(28, true);
      const flip = (at: number, mask: number): Uint8Array => {
        const copy = good.slice();
        copy[at]! ^= mask;
        return copy;
      };
      for (const [field, at] of [['compressed', central + 20], ['uncompressed', central + 24]] as const) {
        for (const mask of [0x01, 0x04, 0xff]) {
          const error = refusal(() => decodeLilaArchive(flip(at, mask)));
          expect([error.code, error.damagedEntry], `central ${field} ^ ${mask}`).toEqual(['LILA-ARCHIVE-DAMAGED', undefined]);
        }
      }
      // The local sizes are not what is read: the content is, and it is intact.
      for (const at of [18, 22]) expect(() => decodeLilaArchive(flip(at, 0x04))).not.toThrow();
      expect(refusal(() => decodeLilaArchive(flip(data, 0xff))).damagedEntry).toBe('lila-project.json');
    });
  });

  test('a stream shorter than what both sides declare names the entry', () => {
    const bytes = archive(6, { 'notes.md': noise });
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    // Both sides declare one byte more than the stream of the first entry holds.
    const central = view.getUint32(bytes.length - 6, true);
    for (const at of [22, central + 24]) view.setUint32(at, view.getUint32(at, true) + 1, true);
    expect(refusal(() => decodeLilaArchive(bytes)).damagedEntry).toBe('lila-project.json');
  });

  test.each([0, 6] as const)('level %i: every byte of a small archive flipped in turn: the same content, a refusal, or a report', (level) => {
    const bytes = zipSync(
      {
        'lila-project.json': strToU8(manifest),
        'model.bpmn': strToU8('<a/>'),
        'as-is.scenario.json': strToU8('{"version":1,"name":"x"}'),
        'runs/r1.result.json': strToU8(JSON.stringify(run)),
        'notes-ñ.md': strToU8('notes notes notes'),
        [ATTACHMENT]: PDF.slice(0, 40),
      },
      { level },
    );
    const read = (from: Uint8Array): { content: string; problems: string } => {
      const { document, preserved } = decodeLilaArchive(from);
      const bytesAsText = (_key: string, value: unknown): unknown => (value instanceof Uint8Array ? Buffer.from(value).toString('base64') : value);
      // A version 1 archive with attachments reads as version 3, whose process id is new on every read.
      const content = JSON.stringify([{ ...document, problems: undefined }, preserved], bytesAsText).replace(/process-[a-z0-9]{12}/g, 'process');
      return { content, problems: JSON.stringify(document.problems ?? []) };
    };
    const good = read(bytes);
    const silent: number[] = [];
    for (let i = 0; i < bytes.length; i++) {
      const copy = bytes.slice();
      copy[i]! ^= 0xff;
      try {
        const got = read(copy);
        // Changed content is fine only if a problem that was not there says so.
        if (got.content !== good.content && got.problems === good.problems) silent.push(i);
      } catch (error) {
        expect((error as ProjectFormatError).code, `byte ${i}`).toMatch(/^LILA-/);
      }
    }
    expect(silent).toEqual([]);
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

/** A file of each kind the reader excludes when it cannot read it, as entry name and content. */
const id = 'constructor';
const run = {
  id: 'r1',
  scenarioName: 'as-is.scenario.json',
  result: { replications: [] },
  inputs: { modelRevision: 0, scenarioRevision: 0, xml: '<a/>', scenario: {} },
};
const repository = JSON.stringify({
  version: 3,
  id: 'p',
  name: 'p',
  processes: [{ id: 'uno', slug: 'uno', name: 'Uno', model: { id: 'm', name: 'model.bpmn', revision: 0 }, scenarioRevisions: {} }],
});
const hotel = unzipSync(encodeLila(hotelRepository()));
const measurements = unzipSync(await measuredHotel());
const entryOf = (entries: Record<string, Uint8Array>, prefix: RegExp): [string, Uint8Array] => Object.entries(entries).find(([name]) => prefix.test(name))!;

describe('a damaged file the decoder excludes anyway does not lock the repository (#951)', () => {
  const kinds: readonly (readonly [string, Record<string, Uint8Array>, string])[] = [
    ['run', { 'lila-project.json': strToU8(manifest), 'model.bpmn': strToU8('<a/>'), 'runs/r1.result.json': strToU8(JSON.stringify(run)) }, 'runs/r1.result.json'],
    ['scenario', { 'lila-project.json': strToU8(manifest), 'model.bpmn': strToU8('<a/>'), 'as-is.scenario.json': strToU8('{"version":1,"name":"x"}') }, 'as-is.scenario.json'],
    ['run of a repository', { 'lila-project.json': strToU8(repository), 'processes/uno/model.bpmn': strToU8('<a/>'), 'processes/uno/runs/r1.result.json': strToU8(JSON.stringify(run)) }, 'processes/uno/runs/r1.result.json'],
    ['catalog object', hotel, entryOf(hotel, /^catalog\//)[0]],
    ['measurement file', measurements, entryOf(measurements, /^records\/kpi-observation\//)[0]],
  ];

  test.each(kinds)('%s: every flipped bit opens without it, or refuses, never takes it', (_kind, entries, name) => {
    const bytes = zipSync(entries, { level: 6 });
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    let at = 0;
    while (Buffer.from(bytes.subarray(at + 30, at + 30 + view.getUint16(at + 26, true))).toString() !== name) {
      at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + view.getUint32(at + 18, true);
    }
    const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    const to = from + view.getUint32(at + 18, true);
    let excluded = 0;
    for (let bit = from * 8; bit < to * 8; bit++) {
      const copy = bytes.slice();
      copy[bit >> 3]! ^= 1 << (bit & 7);
      let read: ReturnType<typeof decodeLilaArchive>;
      try {
        read = decodeLilaArchive(copy);
      } catch (error) {
        expect((error as ProjectFormatError).code).toMatch(/^LILA-/);
        continue;
      }
      const damaged = read.document.problems?.filter((p) => p.message.includes('checksum')) ?? [];
      if (damaged.length === 0) {
        expect(Buffer.from(unzipSync(copy)[name]!).equals(entries[name]!)).toBe(true); // a padding bit
        continue;
      }
      excluded++;
      expect(damaged.map((p) => p.file)).toEqual([name]);
      const kept = read.preserved.entries[name]!;
      expect(readLilaPreserved(copy).preserved.entries[name]).toEqual(kept);
      if (excluded % 25 !== 1) continue;
      // Saved, it has a valid checksum and still does not read: excluded and kept, never back as good.
      const saved = encodeLila(read.document, read.preserved);
      const again = decodeLilaArchive(saved);
      expect(again.preserved.entries[name]).toEqual(kept);
      expect(again.document.problems?.map((p) => p.file)).toContain(name);
    }
    expect(excluded).toBeGreaterThan(0);
  }, 30_000);

  test('the manifest and a model are never excluded; content that still reads is refused', () => {
    for (const name of ['lila-project.json', 'model.bpmn']) {
      expect(refusal(() => decodeLilaArchive(flipped(archive(0, { [name]: noise }), name))).damagedEntry).toBe(name);
    }
    const still = zipSync({ 'lila-project.json': strToU8(manifest), 'model.bpmn': strToU8('<a/>'), 'as-is.scenario.json': strToU8('{"name":"abc"}') }, { level: 0 });
    const text = Buffer.from(still);
    still[text.indexOf('abc')]! ^= 2; // `abc` → `cbc`: still JSON
    expect(refusal(() => decodeLilaArchive(still)).damagedEntry).toBe('as-is.scenario.json');
  });
});
