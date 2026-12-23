/**
 * The reader of the `.lila` container (#845). fflate's `unzipSync` believes the central directory:
 * it stops after the 16-bit entry count (which wraps past 65,535), inflates into a buffer of the
 * declared size and takes a stored entry by its declared size, so an archive whose records lie is
 * read truncated without an error, and the next save writes that over the file. This reads the same
 * records the same way (ZIP64 included; fflate still does the inflating) and refuses with
 * `LILA-ARCHIVE-DAMAGED` when they disagree with each other or with the content, the CRC-32 of the
 * central directory included (#951; a local header may hold zeros, with the value in a descriptor).
 * What the archive takes once unpacked, records that share bytes and records that share a name are
 * refused from the directory, before anything is copied or inflated (#933, RM-04 § 10.1).
 */
import { inflateSync, strFromU8 } from 'fflate';
import { crc32 } from './crc32.js';
import { ProjectFormatError } from './document.js';

/**
 * An archive must be smaller than this, and take less than this once unpacked (RM-04 § 10.1): Node's
 * `readFile`, which every reader of a `.lila` on disk uses, refuses a file of 2 GiB or more.
 */
export const ARCHIVE_BYTES = 2_147_483_648;

const u16 = (d: Uint8Array, at: number): number => d[at]! | (d[at + 1]! << 8);
const u32 = (d: Uint8Array, at: number): number => (u16(d, at) | (u16(d, at + 2) << 16)) >>> 0;
const u64 = (d: Uint8Array, at: number): number => u32(d, at) + u32(d, at + 4) * 4_294_967_296;

/** `entry` names the entry whose content is the damaged part, so that a front end can say which (#951). */
function damaged(why: string, entry?: string): never {
  throw new ProjectFormatError('LILA-ARCHIVE-DAMAGED', `the .lila archive is damaged: ${why}. Nothing was changed.`, undefined, entry);
}

/** The flag of a header whose name is UTF-8. */
const UTF8 = 2048;

interface CentralRecord {
  readonly name: string;
  /** The bytes of the name, as the directory holds them. */
  readonly nameBytes: Uint8Array;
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
  // A ZIP64 record sits between the directory and the end record. When the directory reaches the end
  // record there is none: what looks like its locator is the end of the last name.
  const z64 = start + size !== end && u32(d, end - 20) === 0x07064b50 ? u32(d, end - 12) : -1;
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
    const nameBytes = d.subarray(at + 46, nameEnd);
    const name = strFromU8(nameBytes, !(flags & UTF8));
    let packed = u32(d, at + 20);
    let full = u32(d, at + 24);
    let local = u32(d, at + 42);
    const max = 0xffffffff;
    // Read whatever the end record is: a writer adds a ZIP64 one only when the directory needs it.
    if (packed === max || full === max || local === max) {
      let x = nameEnd;
      while (x + 4 < extraEnd && u16(d, x) !== 1) x += 4 + u16(d, x + 2);
      // In the extra field, only the values that overflowed, in this order.
      let v = x + 4;
      const fieldEnd = Math.min(extraEnd, v + u16(d, x + 2));
      const read = (): number => {
        if (v + 8 > fieldEnd) damaged(`${JSON.stringify(name)} lacks its ZIP64 sizes`);
        return u64(d, (v += 8) - 8);
      };
      if (full === max) full = read();
      if (packed === max) packed = read();
      if (local === max) local = read();
    }
    records.push({ name, nameBytes, flags, method: u16(d, at + 10), crc: u32(d, at + 16), packed, size: full, local });
    at = next;
  }
  if (at !== end) damaged('the central directory holds more entries than the end record says');
  return { records, start };
}

/** Where the data of a record starts, after its local header. */
const dataStart = (d: Uint8Array, local: number): number => local + 30 + u16(d, local + 26) + u16(d, local + 28);

/**
 * Refuses, from the headers alone, what reading every record would allocate or lose (RM-04 § 10.1):
 * a total of `ARCHIVE_BYTES` or more once unpacked, then two records whose local entries overlap,
 * then two with the same name. Returns where the record after each local header starts: the next
 * local header, or the directory at `start`.
 */
function checkRecords(d: Uint8Array, records: readonly CentralRecord[], start: number): Map<number, number> {
  // A stored entry is copied by its compressed size, a deflated one is inflated to the other.
  const total = records.reduce((sum, { packed, size }) => sum + Math.max(packed, size), 0);
  if (total >= ARCHIVE_BYTES) {
    throw new ProjectFormatError(
      'LILA-ARCHIVE-LIMIT',
      `the archive says it would take ${total} bytes once unpacked; a .lila must take fewer than ${ARCHIVE_BYTES}. The file was not changed: it can be unzipped, and the folder opened as a project, which has no such limit.`,
      undefined,
      undefined,
      'inflated',
    );
  }
  const following = new Map<number, number>();
  // Sorted by position, entries that overlap include two that are next to each other.
  const byPosition = [...records].sort((a, b) => a.local - b.local);
  byPosition.forEach(({ name, local, packed }, i) => {
    const next = byPosition[i + 1];
    if (next !== undefined && dataStart(d, local) + packed > next.local) {
      damaged(`${JSON.stringify(name)} and ${JSON.stringify(next.name)} overlap`);
    }
    following.set(local, next?.local ?? start);
  });
  const names = new Set<string>();
  for (const { name } of records) {
    if (names.has(name)) damaged(`it holds two entries named ${JSON.stringify(name)}`);
    names.add(name);
  }
  return following;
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
 * The content of each entry called `name`, reading nothing else of the archive, so that whatever
 * `readZip` would refuse in another entry does not hide it (#1056). An entry that cannot be read,
 * or does not match its CRC-32, is left out; so is everything when the directory cannot be read.
 */
export function readZipEntry(d: Uint8Array, name: string): Uint8Array[] {
  let records: readonly CentralRecord[];
  try {
    ({ records } = centralDirectory(d));
  } catch {
    return [];
  }
  return records.flatMap((record) => {
    const { method, crc, packed, size, local } = record;
    if (record.name !== name || size >= ARCHIVE_BYTES || (method !== 0 && method !== 8)) return [];
    try {
      if (u32(d, local) !== 0x04034b50) return [];
      const from = dataStart(d, local);
      const data = d.subarray(from, from + packed);
      // Deflate grows 1032 times at most: a larger declared size is a lie, not worth allocating.
      if (method === 8 && size > data.length * 1032) return [];
      const content = method === 0 ? data : inflateSync(data, { out: new Uint8Array(size + 1) });
      return content.length === size && crc32(content) === crc ? [content] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Whether the local side of a record (its header, ZIP64 extra field included, or its data
 * descriptor, which ends at `next`) declares the two sizes the directory does. When it does not, a
 * size that does not fit may be the directory's and the content intact, so no entry is to blame.
 */
function sizesAgree(d: Uint8Array, local: number, to: number, next: number, packed: number, size: number): boolean {
  let localPacked = u32(d, local + 18);
  let localSize = u32(d, local + 22);
  if (localPacked === 0xffffffff || localSize === 0xffffffff) {
    let x = local + 30 + u16(d, local + 26);
    while (x + 4 < dataStart(d, local) && u16(d, x) !== 1) x += 4 + u16(d, x + 2);
    // Both sizes, uncompressed first.
    localSize = u64(d, x + 4);
    localPacked = u64(d, x + 12);
  }
  if (localPacked === packed && localSize === size) return true;
  const gap = next - to;
  // The uncompressed size closes a descriptor: 4 bytes of it, or 8 in a ZIP64 one.
  return Boolean(u16(d, local + 6) & 8) && descriptor(d, to, gap, packed) && (gap > 16 ? u64(d, next - 8) : u32(d, next - 4)) === size;
}

/**
 * Every entry of the archive by name, as fflate's `unzipSync`, in an object without a prototype: an
 * entry may be called `__proto__`.
 * `onDamaged` is told of each entry whose content does not match its CRC-32 (#951): the content is
 * returned as it is, and the caller decides whether to refuse or report it. An entry `skip` answers
 * `true` for (told its declared size) is left out without copying or inflating it, once everything
 * the headers alone can refuse has been checked, as for any other. `onUnclearName` is told of each
 * entry whose name only one of its two headers marks as UTF-8: it is read as the directory says.
 */
export function readZip(
  d: Uint8Array,
  onDamaged: (name: string) => void = () => {},
  skip: (name: string, size: number) => boolean = () => false,
  onUnclearName: (name: string) => void = () => {},
): Record<string, Uint8Array> {
  const { records, start } = centralDirectory(d);
  const following = checkRecords(d, records, start);

  const files = Object.create(null) as Record<string, Uint8Array>;
  for (const { name, nameBytes, flags, method, crc, packed, size, local } of records) {
    const entry = JSON.stringify(name);
    if (u32(d, local) !== 0x04034b50) damaged(`${entry} has no local header where the directory says`);
    const from = dataStart(d, local);
    const to = from + packed;
    if (to > start) damaged(`${entry} runs into the central directory`);
    // The checksum does not cover the name: one that was changed would move or hide the entry.
    const localName = d.subarray(local + 30, local + 30 + u16(d, local + 26));
    if (localName.length !== nameBytes.length || localName.some((byte, i) => byte !== nameBytes[i])) {
      damaged(`${entry} has another name, ${JSON.stringify(strFromU8(localName, !(u16(d, local + 6) & UTF8)))}, in its local header`);
    }
    if ((u16(d, local + 6) ^ flags) & UTF8 && nameBytes.some((byte) => byte > 127)) onUnclearName(name);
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
      // A changed byte often leaves a stream that does not inflate at all: that names the entry too,
      // unless the sizes of its two sides disagree (then the records are damaged, not the content).
      const blamed = (): string | undefined => (sizesAgree(d, local, to, following.get(local)!, packed, size) ? name : undefined);
      try {
        content = inflateSync(d.subarray(from, to), { out: new Uint8Array(size + 1) });
      } catch {
        damaged(`${entry} does not inflate`, blamed());
      }
      if (content.length !== size) damaged(`${entry} does not inflate to its declared size`, blamed());
    }
    if (crc32(content) !== crc) onDamaged(name);
    files[name] = content;
  }
  return files;
}
