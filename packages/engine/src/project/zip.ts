/**
 * The reader of the `.lila` container (#845). fflate's `unzipSync` believes the central directory:
 * it stops after the 16-bit entry count (which wraps past 65,535), inflates into a buffer of the
 * declared size and takes a stored entry by its declared size, so an archive whose records lie is
 * read truncated without an error, and the next save writes that over the file. This reads the same
 * records the same way (ZIP64 included; fflate still does the inflating) and refuses with
 * `LILA-ARCHIVE-DAMAGED` when they disagree with each other or with the content, the CRC-32 of the
 * central directory included (#951; a local header may hold zeros, with the value in a descriptor).
 */
import { inflateSync, strFromU8 } from 'fflate';
import { crc32 } from './crc32.js';
import { ProjectFormatError } from './document.js';

const u16 = (d: Uint8Array, at: number): number => d[at]! | (d[at + 1]! << 8);
const u32 = (d: Uint8Array, at: number): number => (u16(d, at) | (u16(d, at + 2) << 16)) >>> 0;
const u64 = (d: Uint8Array, at: number): number => u32(d, at) + u32(d, at + 4) * 4_294_967_296;

function damaged(why: string): never {
  throw new ProjectFormatError('LILA-ARCHIVE-DAMAGED', `the .lila archive is damaged: ${why}. Nothing was changed.`);
}

interface CentralRecord {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly packed: number;
  readonly size: number;
  readonly local: number;
}

/** The records of the central directory, which must be exactly the bytes the end record says. */
function centralDirectory(d: Uint8Array): { readonly records: CentralRecord[]; readonly start: number } {
  let end = d.length - 22;
  while (end >= 0 && d.length - end <= 65_558 && u32(d, end) !== 0x06054b50) end--;
  if (end < 0 || d.length - end > 65_558) throw new Error('invalid zip data');
  let count = u16(d, end + 8);
  let size = u32(d, end + 12);
  let start = u32(d, end + 16);
  const z64 = u32(d, end - 20) === 0x07064b50 ? u32(d, end - 12) : -1;
  const zip64 = z64 >= 0 && u32(d, z64) === 0x06064b50;
  if (zip64) {
    count = u32(d, z64 + 32);
    size = u64(d, z64 + 40);
    start = u32(d, z64 + 48);
    end = z64;
  }
  if (start + size !== end) damaged('the central directory is not where the end record says');

  const records: CentralRecord[] = [];
  let at = start;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(d, at) !== 0x02014b50) damaged('the central directory holds fewer entries than the end record says');
    const flags = u16(d, at + 8);
    const nameEnd = at + 46 + u16(d, at + 28);
    const extraEnd = nameEnd + u16(d, at + 30);
    const next = extraEnd + u16(d, at + 32);
    if (next > end) damaged('a central directory record runs past the end of the directory');
    const name = strFromU8(d.subarray(at + 46, nameEnd), !(flags & 2048));
    let packed = u32(d, at + 20);
    let full = u32(d, at + 24);
    let local = u32(d, at + 42);
    const max = 0xffffffff;
    if (zip64 && (packed === max || full === max || local === max)) {
      let x = nameEnd;
      while (x + 4 < extraEnd && u16(d, x) !== 1) x += 4 + u16(d, x + 2);
      if (x + 4 >= extraEnd) damaged(`${JSON.stringify(name)} lacks its ZIP64 sizes`);
      // In the extra field, only the values that overflowed, in this order.
      let v = x + 4;
      const read = (): number => u64(d, (v += 8) - 8);
      if (full === max) full = read();
      if (packed === max) packed = read();
      if (local === max) local = read();
    }
    records.push({ name, flags, method: u16(d, at + 10), crc: u32(d, at + 16), packed, size: full, local });
    at = next;
  }
  if (at !== end) damaged('the central directory holds more entries than the end record says');
  return { records, start };
}

/**
 * Whether the `gap` bytes at `at`, between the data of a stored entry and the next record, are its
 * data descriptor: CRC and both sizes, 32 or 64 bits, with or without signature.
 */
function descriptor(d: Uint8Array, at: number, gap: number, packed: number): boolean {
  if (gap !== 12 && gap !== 16 && gap !== 20 && gap !== 24) return false;
  const signed = gap === 16 || gap === 24;
  if (signed && u32(d, at) !== 0x08074b50) return false;
  const sizes = at + (signed ? 8 : 4);
  return (gap > 16 ? u64(d, sizes) : u32(d, sizes)) === packed;
}

/**
 * Every entry of the archive by name (the last of a repeated name wins), as fflate's `unzipSync`.
 * `onDamaged` is told of each entry whose content does not match its CRC-32 (#951): the content is
 * returned as it is, and the caller decides whether to refuse or report it. An entry `skip` answers
 * `true` for (told its declared size) is left out without copying or inflating it, once everything
 * the headers alone can refuse has been checked, as for any other.
 */
export function readZip(
  d: Uint8Array,
  onDamaged: (name: string) => void = () => {},
  skip: (name: string, size: number) => boolean = () => false,
): Record<string, Uint8Array> {
  const { records, start } = centralDirectory(d);
  // Where the record after each local header starts: the next local header, or the directory.
  const offsets = [...records.map((r) => r.local), start].sort((a, b) => a - b);
  const following = new Map<number, number>();
  for (let i = 0; i + 1 < offsets.length; i++) if (offsets[i] !== offsets[i + 1]) following.set(offsets[i]!, offsets[i + 1]!);

  const files: Record<string, Uint8Array> = {};
  for (const { name, flags, method, crc, packed, size, local } of records) {
    const entry = JSON.stringify(name);
    if (u32(d, local) !== 0x04034b50) damaged(`${entry} has no local header where the directory says`);
    const from = local + 30 + u16(d, local + 26) + u16(d, local + 28);
    const to = from + packed;
    if (to > start) damaged(`${entry} runs into the central directory`);
    if (method === 0) {
      const gap = (following.get(local) ?? to) - to;
      if (packed !== size || (gap !== 0 && !(flags & 8 && descriptor(d, to, gap, packed)))) {
        damaged(`${entry} is stored with a size that does not match its content`);
      }
    } else if (method !== 8) {
      throw new Error(`unknown compression type ${method}`);
    }
    if (skip(name, size)) continue;
    let content: Uint8Array;
    if (method === 0) {
      content = d.slice(from, to);
    } else {
      // One byte more than declared: a longer content fills it instead of being cut to fit.
      // Never skipped, not even for 0 / 0: an empty deflate stream is 2 bytes, so 0 is a lie too.
      content = inflateSync(d.subarray(from, to), { out: new Uint8Array(size + 1) });
      if (content.length !== size) damaged(`${entry} does not inflate to its declared size`);
    }
    if (crc32(content) !== crc) onDamaged(name);
    files[name] = content;
  }
  return files;
}
