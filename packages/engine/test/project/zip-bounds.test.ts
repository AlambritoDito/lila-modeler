/**
 * #933 (RM-04 § 10.1): an archive that takes 2 GiB or more once unpacked, whose records overlap or
 * whose names repeat or disagree is refused before anything is inflated or copied, and its file is
 * never touched. The large sizes are only declared, in patched headers: nothing large is allocated.
 */
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { strToU8, zipSync, type Zippable } from 'fflate';
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';

import { main } from '../../src/cli.js';
import { ARCHIVE_BYTES, decodeLila, decodeLilaArchive, encodeLila, lilaEntryNames, ProjectFormatError, readLilaPreserved, type LilaPreserved } from '../../src/project/index.js';
import { openLilaProcess, readLilaFile, readProjectFolder, writeLilaFile } from '../../src/project-fs/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { NAME_TWICE, REAL_WRITERS } from './fixtures/real-writers.js';

const MANIFEST = JSON.stringify({ version: 1, id: 'p', name: 'p', model: { id: 'm', name: 'model.bpmn', revision: 0 } });
const archive = (extra: Zippable = {}, level: 0 | 6 = 6): Uint8Array =>
  zipSync({ 'lila-project.json': strToU8(MANIFEST), 'model.bpmn': strToU8('<a/>'), ...extra }, { level });
/** What the manifest and the model of `archive` count for: the larger of their two sizes. */
const OWN = MANIFEST.length + 6; // deflated, the 4 bytes of the model take 6
const PDF = `attachments/${'a'.repeat(64)}.pdf`;

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const directory = (bytes: Uint8Array): number => view(bytes).getUint32(bytes.length - 6, true);

/** The offset of the central directory record of `name`. */
function central(bytes: Uint8Array, name: string): number {
  let at = directory(bytes);
  while (Buffer.from(bytes.subarray(at + 46, at + 46 + view(bytes).getUint16(at + 28, true))).toString() !== name) {
    at += 46 + view(bytes).getUint16(at + 28, true) + view(bytes).getUint16(at + 30, true);
  }
  return at;
}

/** A copy of `bytes` whose record of `name` declares `size` uncompressed bytes. */
function declaring(bytes: Uint8Array, name: string, size: number): Uint8Array {
  const copy = bytes.slice();
  view(copy).setUint32(central(copy, name) + 24, size, true);
  return copy;
}

/** `bytes` with its directory replaced by `records` and its end record brought up to date. */
function withDirectory(bytes: Uint8Array, records: readonly Uint8Array[]): Uint8Array {
  const start = directory(bytes);
  const tail = Buffer.concat(records);
  const out = new Uint8Array(Buffer.concat([bytes.subarray(0, start), tail, bytes.subarray(bytes.length - 22)]));
  view(out).setUint16(out.length - 14, records.length, true);
  view(out).setUint16(out.length - 12, records.length, true);
  view(out).setUint32(out.length - 10, tail.length, true);
  return out;
}

/** The central directory record of `name`, with the ZIP64 `extra` appended. */
function record(bytes: Uint8Array, name: string, extra: Uint8Array = new Uint8Array(0)): Uint8Array {
  const at = central(bytes, name);
  const copy = new Uint8Array(Buffer.concat([bytes.subarray(at, at + 46 + name.length), extra]));
  view(copy).setUint16(30, extra.length, true);
  return copy;
}

/** An archive whose directory has `count` records, all pointing at one stored entry of 1 MiB. */
function storedBomb(count: number): Uint8Array {
  const name = 'bomb/0000.bin';
  const base = archive({ [name]: new Uint8Array(1_048_576) }, 0);
  const one = record(base, name);
  const records = Array.from({ length: count }, (_, i) => {
    const copy = one.slice();
    copy.set(strToU8(`bomb/${String(i).padStart(4, '0')}.bin`), 46);
    return copy;
  });
  return withDirectory(base, [record(base, 'lila-project.json'), record(base, 'model.bpmn'), ...records]);
}

const READERS = [
  ['decodeLila', decodeLila],
  ['decodeLilaArchive', decodeLilaArchive],
  ["decodeLilaArchive, 'skip'", (bytes: Uint8Array) => decodeLilaArchive(bytes, { attachments: 'skip' })],
  ['readLilaPreserved', readLilaPreserved],
  ['lilaEntryNames', lilaEntryNames],
] as const;

function refusal(read: () => unknown): ProjectFormatError {
  try {
    read();
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectFormatError);
    return error as ProjectFormatError;
  }
  throw new Error('not refused');
}

/** The refusal of `bytes`, the same in every reader. */
function refused(bytes: Uint8Array): ProjectFormatError {
  const errors = READERS.map(([, read]) => refusal(() => read(bytes)));
  for (const [i, error] of errors.entries()) {
    expect([error.code, error.reason, error.message], READERS[i]![0]).toEqual([errors[0]!.code, errors[0]!.reason, errors[0]!.message]);
  }
  return errors[0]!;
}
const damaged = (bytes: Uint8Array, why: RegExp): void => {
  const { code, reason, message } = refused(bytes);
  expect([code, reason]).toEqual(['LILA-ARCHIVE-DAMAGED', undefined]);
  expect(message).toMatch(why);
};
const inflated = (bytes: Uint8Array): void => {
  const { code, reason, message } = refused(bytes);
  expect([code, reason]).toEqual(['LILA-ARCHIVE-LIMIT', 'inflated']);
  expect(message).toMatch(/says it would take.*not changed.*unzipped.*folder opened/);
  expect(message).not.toMatch(/nothing was written/i);
};

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const dirs: string[] = [];
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function onDisk(bytes: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-933-'));
  dirs.push(dir);
  const file = join(dir, 'p.lila');
  await writeFile(file, bytes);
  return file;
}
/** What the CLI prints, on both channels. */
async function cli(...args: string[]): Promise<{ code: number; text: string }> {
  const said: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void said.push(line));
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  return { code: await main(args), text: said.join('\n') };
}

describe('what an archive takes once unpacked', () => {
  test('one entry, two entries and an attachment that reach 2 GiB; one byte less is not refused by this rule', () => {
    const one = archive({ 'notes.md': strToU8('x'.repeat(99)) });
    inflated(declaring(one, 'notes.md', ARCHIVE_BYTES));
    inflated(declaring(one, 'notes.md', ARCHIVE_BYTES - OWN));
    const two = archive({ 'a.bin': strToU8('a'), 'b.bin': strToU8('b') });
    inflated(declaring(declaring(two, 'a.bin', 1_073_741_824), 'b.bin', 1_073_741_824));
    // The attachments that `'skip'` never reads count too.
    inflated(declaring(archive({ [PDF]: strToU8('%PDF') }), PDF, ARCHIVE_BYTES - OWN));

    // 2,147,483,647 in all: the next rule speaks. Its record names the same local entry as another.
    const under = declaring(one, 'notes.md', ARCHIVE_BYTES - OWN - 1);
    view(under).setUint32(central(under, 'notes.md') + 42, 0, true);
    damaged(under, /overlap/);
  });

  test('the compressed size counts when it is the larger one', () => {
    const bytes = archive({ 'notes.md': strToU8('x') });
    view(bytes).setUint32(central(bytes, 'notes.md') + 20, ARCHIVE_BYTES, true);
    inflated(bytes);
  });

  test('3,000 records on one stored entry of 1 MiB reach the total first; 501 overlap', () => {
    inflated(storedBomb(3_000));
    const bytes = storedBomb(501);
    expect(bytes.length).toBeLessThan(1_200_000);
    const slice = vi.spyOn(Uint8Array.prototype, 'slice');
    damaged(bytes, /"bomb\/0000\.bin" and "bomb\/0001\.bin" overlap/);
    expect(slice).not.toHaveBeenCalled(); // refused before anything is copied
  });

  test('ZIP64 sizes are resolved before counting, whatever the end record is; a placeholder is never a size', () => {
    const base = archive({ 'notes.md': strToU8('hi') });
    const extra = (...values: number[]): Uint8Array => {
      const field = new Uint8Array(4 + 8 * values.length);
      view(field).setUint16(0, 1, true);
      view(field).setUint16(2, 8 * values.length, true);
      values.forEach((value, i) => view(field).setBigUint64(4 + 8 * i, BigInt(value), true));
      return field;
    };
    const zip64 = (field: Uint8Array, placeholders: readonly number[] = [24]): Uint8Array => {
      const last = record(base, 'notes.md', field);
      for (const at of placeholders) view(last).setUint32(at, 0xffffffff, true);
      return withDirectory(base, [record(base, 'lila-project.json'), record(base, 'model.bpmn'), last]);
    };
    expect(readLilaPreserved(zip64(extra(2))).preserved.entries['notes.md']).toEqual(strToU8('hi'));
    expect(readLilaPreserved(zip64(extra(2, 4), [20, 24])).preserved.entries['notes.md']).toEqual(strToU8('hi'));
    inflated(zip64(extra(5_000_000_000)));
    inflated(zip64(extra(2 ** 63)));
    damaged(zip64(new Uint8Array(0)), /lacks its ZIP64 sizes/);
    damaged(zip64(extra(2), [20, 24]), /lacks its ZIP64 sizes/); // one value for two placeholders
    const cut = extra(2);
    view(cut).setUint16(2, 0xffff, true); // a field that says it is longer than the record
    damaged(zip64(cut.slice(0, 8)), /lacks its ZIP64 sizes/);
  });

  test('65,534 records are walked in linear time', () => {
    const many: Zippable = {};
    for (let i = 0; i < 65_532; i++) many[`f/${i}`] = new Uint8Array(1);
    const bytes = archive(many, 0);
    // The last one named like the first: every rule has gone over every record.
    bytes.set(strToU8('f/11111'), central(bytes, 'f/65531') + 46);
    const start = performance.now();
    damaged(bytes, /two entries named "f\/11111"/);
    expect(performance.now() - start).toBeLessThan(5_000);
  }, 60_000);

  test('encodeLila never writes what it would refuse to read, with the text of a save', () => {
    const { document, preserved } = decodeLilaArchive(archive());
    /** An entry that says its length without holding it: the total is refused before it is read. */
    const declared = (length: number): Uint8Array => ({ length }) as Uint8Array;
    const kept = (entries: Record<string, Uint8Array>): LilaPreserved => ({ ...preserved, entries });
    for (const entries of [{ 'big.bin': declared(ARCHIVE_BYTES) }, { 'a.bin': declared(1_073_741_824), 'b.bin': declared(1_073_741_824) }]) {
      const error = refusal(() => encodeLila(document, kept(entries as unknown as Record<string, Uint8Array>)));
      expect([error.code, error.reason]).toEqual(['LILA-ARCHIVE-LIMIT', undefined]);
      expect(error.message).toContain('Nothing was written');
    }
  });
});

describe('records that overlap, or share a name', () => {
  test('two records overlap: the same local header, or data that runs into the next entry', () => {
    const bytes = archive({ 'a.txt': strToU8('aaaa'), 'b.txt': strToU8('bbbb') }, 0);
    const same = bytes.slice();
    view(same).setUint32(central(same, 'b.txt') + 42, view(same).getUint32(central(same, 'a.txt') + 42, true), true);
    damaged(same, /"a\.txt" and "b\.txt" overlap/);
    const longer = bytes.slice();
    for (const field of [20, 24]) view(longer).setUint32(central(longer, 'a.txt') + field, 5, true);
    damaged(longer, /"a\.txt" and "b\.txt" overlap/);
  });

  test('offsets outside the file are refused, never read', () => {
    for (const offset of [0xfffffffe, 0x7fffffff, 1]) {
      const bytes = archive({ 'notes.md': strToU8('x') });
      view(bytes).setUint32(central(bytes, 'notes.md') + 42, offset, true);
      damaged(bytes, /overlap|local header|central directory/);
    }
  });

  test('two entries of one name are refused by every reader; names that differ in case are two', async () => {
    damaged(NAME_TWICE, /it holds two entries named "notes\.md"/);
    const file = await onDisk(NAME_TWICE);
    await expect(readLilaFile(file)).rejects.toMatchObject({ code: 'E-ARCHIVO-DANADO' });
    await expect(openLilaProcess(file)).rejects.toThrow('two entries named "notes.md"');
    await expect(writeLilaFile(file, decodeLila(archive()), { overwrite: true })).rejects.toMatchObject({ code: 'E-ARCHIVO-DANADO' });
    expect(sha256(await readFile(file))).toBe(sha256(NAME_TWICE));
    expect(Object.keys(decodeLilaArchive(archive({ 'a.txt': strToU8('1'), 'A.txt': strToU8('2') })).preserved.entries)).toEqual(['A.txt', 'a.txt']);
  });
});

describe('the writer refuses names that no reader would take', () => {
  const EXAMPLES = fileURLToPath(new URL('../../../../examples/', import.meta.url));
  const TWIN = '\ufeffto-be-3-cajeros';

  test('encodeLila: two names that read back as one, whoever holds them', () => {
    const { document, preserved } = decodeLilaArchive(archive());
    const scenarios = (...names: string[]) => ({ ...document, scenarios: Object.fromEntries(names.map((name) => [`${name}.scenario.json`, {}])) });
    const kept = (...names: string[]): LilaPreserved => ({ ...preserved, entries: Object.fromEntries(names.map((name) => [name, strToU8(name)])) });
    const cases: [() => unknown, string][] = [
      [() => encodeLila(scenarios('a', '\ufeffa')), String.raw`"a.scenario.json" and "\ufeffa.scenario.json"`],
      [() => encodeLila(scenarios('a\ud800', 'a\ud801')), String.raw`"a\ud800.scenario.json" and "a\ud801.scenario.json"`],
      [() => encodeLila(scenarios('a\ud800', 'a\ufffd')), 'would have the same name'],
      [() => encodeLila(document, kept('notes.md', '\ufeffnotes.md')), 'would have the same name'],
      [() => encodeLila(document, kept('\ufefflila-project.json')), 'would have the same name'],
      [() => encodeLila(scenarios('a'), kept('\ufeffa.scenario.json')), 'would have the same name'],
      // Safe as given, not as read.
      [() => encodeLila(scenarios('\ufeffC:x')), 'unsafe entry name'],
      [() => encodeLila(document, kept('\ufeff../x')), 'unsafe entry name'],
      [() => encodeLila(document, kept('\ufeff')), 'unsafe entry name'],
      [() => encodeLila(document, kept('x'.repeat(65_536))), 'longer than 65,535 bytes'],
    ];
    for (const [write, message] of cases) {
      const error = refusal(write);
      expect(error.code, message).toBe('LILA-ENTRY-PATH');
      expect(error.message).toContain(message);
    }
    // Names that stay apart are written as before, the longest one included.
    for (const names of [['\ufeffa', 'b'], ['a', 'A', '\ufffd', 'ñ', 'n\u0303'], ['x'.repeat(65_535)]]) {
      const read = decodeLilaArchive(encodeLila(document, kept(...names)));
      expect(Object.keys(read.preserved.entries)).toHaveLength(names.length);
    }
  });

  test('a last name that ends like a ZIP64 locator still opens', () => {
    const { document, preserved } = decodeLilaArchive(archive());
    const stored = new Uint8Array(400);
    stored.set(strToU8('PK\x06\x06'), 50);
    const write = (name: string): Uint8Array => encodeLila(document, { ...preserved, entries: { 'attachments/x': stored, [name]: strToU8('z') } });
    const at = Buffer.from(write('zz')).indexOf('PK\x06\x06');
    expect(at & 0x80).toBe(0); // the offset is written as two ASCII characters
    const name = `zz${'PK\x06\x07'}${'\0'.repeat(4)}${String.fromCharCode(at & 0xff, at >> 8)}${'\0'.repeat(10)}`;
    expect(decodeLilaArchive(write(name)).preserved.entries[name]).toEqual(strToU8('z'));
  });

  test('a save that would do it is refused, and the file is not touched', async () => {
    const source = await readFile(join(EXAMPLES, 'pedido.lila'));
    const file = await onDisk(source);
    const ops = `${file}.json`;
    await writeFile(ops, JSON.stringify([{ op: 'add', path: '/description', value: 'x' }]));
    const { code, text } = await cli('scenario', 'patch', file, 'as-is', '--patch', ops, '--save-to', TWIN);
    expect(code, text).not.toBe(0);
    expect(text).toContain(String.raw`"\ufeffto-be-3-cajeros.scenario.json"`);
    expect(sha256(await readFile(file))).toBe(sha256(source));

    // A folder that holds both names, saved as a .lila over it.
    const folder = `${file}-folder`;
    await cp(join(EXAMPLES, 'pedido'), folder, { recursive: true });
    await copyFile(join(folder, 'to-be-3-cajeros.scenario.json'), join(folder, `${TWIN}.scenario.json`));
    const { document } = await readProjectFolder(folder);
    await expect(writeLilaFile(file, document, { overwrite: true })).rejects.toMatchObject({ code: 'E-ENTRY-PATH', message: expect.stringContaining('would have the same name') });
    expect(sha256(await readFile(file))).toBe(sha256(source));
  });
});

describe('names', () => {
  test('a local header with another name is refused, whichever of the two was changed', () => {
    const name = 'as-is.scenario.json';
    const bytes = archive({ [name]: strToU8('{"version":1,"name":"x"}'), [PDF]: strToU8('%PDF') });
    const inDirectory = bytes.slice();
    inDirectory[central(bytes, name) + 46]! ^= 1; // `as-is` → `` `s-is ``: a silent rename before
    damaged(inDirectory, /"`s-is\.scenario\.json" has another name, "as-is\.scenario\.json", in its local header/);
    const local = view(bytes).getUint32(central(bytes, name) + 42, true);
    const inLocal = bytes.slice();
    inLocal[local + 30]! ^= 1;
    damaged(inLocal, /"as-is\.scenario\.json" has another name/);
    // A shorter name moves bytes to the extra field, so the data starts where it did.
    const shorter = bytes.slice();
    view(shorter).setUint16(local + 26, name.length - 5, true);
    view(shorter).setUint16(local + 28, 5, true);
    damaged(shorter, /has another name, "as-is\.scenario", in/);
    // Of an attachment too, with `'skip'` as without.
    const attachment = bytes.slice();
    attachment[central(bytes, PDF) + 46 + 20]! ^= 3;
    damaged(attachment, /in its local header/);
  });

  test.each([...REAL_WRITERS])('%s opens', (writer, bytes) => {
    const unmarked = writer.startsWith('Info-ZIP');
    const name = unmarked ? 'sub/Ã±.md' : 'sub/ñ.md';
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(document.model.xml).toBe('<a/>');
    expect(document.problems).toEqual([{ file: name, message: 'not understood by this version; kept as is.' }]);
    expect(Object.entries(preserved.entries)).toEqual([[name, strToU8('hi\n')]]);
    expect(readLilaPreserved(bytes).preserved.entries).toEqual(preserved.entries);
  });

  test('a name only one header marks as UTF-8 opens, and is reported', () => {
    const file = 'ventas-añuales.scenario.json';
    const bytes = archive({ [file]: strToU8('{"version":1,"name":"x"}'), '.DS_Store': strToU8('x') });
    const at = central(bytes, file);
    const message = expect.stringContaining('marks its name as UTF-8');
    const local = bytes.slice();
    view(local).setUint16(view(bytes).getUint32(at + 42, true) + 6, 0, true);
    expect(decodeLila(local).problems).toEqual([{ file, message }]);
    // One bit of the directory renames the scenario: read as it says, and never in silence.
    const renamed = bytes.slice();
    view(renamed).setUint16(at + 8, 0, true);
    const { scenarios, problems } = decodeLila(renamed);
    expect(Object.keys(scenarios)).toEqual(['ventas-aÃ±uales.scenario.json']);
    expect(problems).toEqual([{ file: 'ventas-aÃ±uales.scenario.json', message }]);
    // An ASCII name reads the same either way.
    const ascii = archive();
    view(ascii).setUint16(central(ascii, 'model.bpmn') + 8, 2048, true);
    expect(decodeLila(ascii)).toEqual(decodeLila(archive()));
  });

  test('an entry named __proto__ survives open and save', async () => {
    const content = strToU8('polluted?');
    const base = archive({ XXproto__: content });
    // fflate's `zipSync` takes a plain object: the name is patched into both headers.
    const bytes = base.slice();
    bytes.set(strToU8('__'), central(base, 'XXproto__') + 46);
    bytes.set(strToU8('__'), view(base).getUint32(central(base, 'XXproto__') + 42, true) + 30);
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(Object.keys(preserved.entries)).toEqual(['__proto__']);
    const saved = encodeLila(document, preserved);
    expect(lilaEntryNames(saved)).toContain('__proto__');
    const file = await onDisk(bytes);
    await writeLilaFile(file, document, { overwrite: true });
    for (const written of [saved, await readFile(file)]) {
      expect(sha256(readLilaPreserved(new Uint8Array(written)).preserved.entries['__proto__']!)).toBe(sha256(content));
    }
  });

  test('a folder name that holds bytes is reported and not written; an empty one says nothing', () => {
    const files = { 'notes/': strToU8('12345'), 'empty/': new Uint8Array(0), '__MACOSX/': strToU8('x') };
    const problem = { file: 'notes/', message: 'is a folder name that holds 5 bytes; ignored and not written.' };
    const { document, preserved } = decodeLilaArchive(archive(files));
    expect(document.problems).toEqual([problem]);
    expect(lilaEntryNames(encodeLila(document, preserved))).toEqual(['lila-project.json', 'model.bpmn']);
    // The reader of versions 2 and 3 too.
    const repository = { version: 3, id: 'p', name: 'p', processes: [{ id: 'uno', slug: 'uno', name: 'Uno', model: { id: 'm', name: 'model.bpmn', revision: 0 } }] };
    const v3 = zipSync({ 'lila-project.json': strToU8(JSON.stringify(repository)), 'processes/uno/model.bpmn': strToU8('<a/>'), ...files });
    expect(decodeLila(v3).problems).toEqual([problem]);
  });
});

test('text longer than a string can be is a refusal that names the entry, not a raw error', () => {
  const role = 'catalog/role/role-1.json';
  const long = 12_345;
  const decode = TextDecoder.prototype.decode;
  // The failure of 600 MiB, for an entry of a length no other one has.
  vi.spyOn(TextDecoder.prototype, 'decode').mockImplementation(function (this: TextDecoder, ...args) {
    if ((args[0] as Uint8Array | undefined)?.byteLength === long) {
      throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), { code: 'ERR_STRING_TOO_LONG' });
    }
    return decode.apply(this, args);
  });
  const text = (value: string): Uint8Array => strToU8(value.padEnd(long));
  const cases: [string, Uint8Array][] = [[role, archive({ [role]: text('{}') })], ['model.bpmn', archive({ 'model.bpmn': text('<a/>') })]];
  for (const [name, bytes] of cases) {
    const error = refusal(() => decodeLila(bytes));
    expect(error.code).toBe('LILA-DOCUMENT');
    expect(error.message).toContain(`"${name}" holds ${long} bytes of text`);
  }
  expect(refusal(() => readLilaPreserved(cases[0]![1])).code).toBe('LILA-DOCUMENT');
  // A scenario is excluded and kept, as before.
  expect(decodeLila(archive({ 'a.scenario.json': text('{}') })).problems).toHaveLength(1);
});

test('truncated archives and unsafe names are refused as before', () => {
  const bytes = archive({ 'notes.md': strToU8('x'.repeat(500)) });
  for (const length of [0, 10, Math.floor(bytes.length / 2), bytes.length - 22, bytes.length - 1]) {
    expect(refused(bytes.slice(0, length)).code, String(length)).toBe('LILA-ZIP');
  }
  for (const name of ['../x', '/abs', 'a\\b', 'C:x']) {
    const unsafe = archive({ [name]: strToU8('x') });
    for (const read of [decodeLila, readLilaPreserved]) expect(refusal(() => read(unsafe)).code, name).toBe('LILA-ENTRY-PATH');
  }
});

test('the refusal of the total, in the CLI and on disk: said in both languages, the file untouched', async () => {
  const bytes = declaring(encodeLila(hotelRepository()), 'lila-project.json', ARCHIVE_BYTES);
  const file = await onDisk(bytes);
  for (const args of [['project', 'show', file], ['catalog', 'create', file, '--type', 'role', '--name', 'Receptionist']]) {
    const en = await cli(...args);
    expect(en.code, en.text).not.toBe(0);
    expect(en.text).toMatch(/E-LIMITE-ARCHIVO: the file says it would take.*not changed.*unzipped.*folder opened as a project/);
    expect(en.text).not.toMatch(/nothing was written/i);
    const es = await cli(...args, '--lang', 'es');
    expect(es.text).toMatch(/E-LIMITE-ARCHIVO: el archivo dice que.*No se modificó.*descomprimir.*abrir la carpeta/);
  }
  const disk = { code: 'E-LIMITE-ARCHIVO', message: expect.stringMatching(/dice que.*No se modificó.*descomprimir.*abrir la carpeta/) };
  await expect(readLilaFile(file)).rejects.toMatchObject(disk);
  await expect(readLilaFile(file)).rejects.not.toThrow(/no se escribió nada/);
  await expect(writeLilaFile(file, hotelRepository(), { overwrite: true })).rejects.toMatchObject(disk);
  expect(sha256(await readFile(file))).toBe(sha256(bytes));
});
