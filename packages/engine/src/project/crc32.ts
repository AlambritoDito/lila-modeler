/**
 * The CRC-32 of the ZIP format (polynomial 0xEDB88320), what every `.lila` entry is checked against
 * on read (#951) and written with. Node's own when the runtime has it (22.2 and later), asked for at
 * run time so the browser bundle needs no `node:*`; the tables below everywhere else.
 */
type Crc32 = (bytes: Uint8Array) => number;

const host = globalThis as { process?: { getBuiltinModule?: (id: string) => { crc32?: Crc32 } | undefined } };

/** Eight tables: eight bytes a step ("slicing-by-8"), several times a byte at a time. */
let tables: Int32Array[] | undefined;

function makeTables(): Int32Array[] {
  const made = Array.from({ length: 8 }, () => new Int32Array(256));
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1 ? -306674912 : 0) ^ (c >>> 1);
    made[0]![i] = c;
  }
  // The further tables read any entry of the first one, so it has to be whole before them.
  for (let k = 1; k < 8; k++) {
    for (let i = 0; i < 256; i++) made[k]![i] = made[0]![made[k - 1]![i]! & 255]! ^ (made[k - 1]![i]! >>> 8);
  }
  return made;
}

/** `crc32` without Node. Exported for the tests. */
export function tableCrc32(bytes: Uint8Array): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = (tables ??= makeTables()) as [Int32Array, Int32Array, Int32Array, Int32Array, Int32Array, Int32Array, Int32Array, Int32Array];
  let c = -1;
  let i = 0;
  for (const whole = bytes.length - 7; i < whole; i += 8) {
    c ^= bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24);
    c =
      t7[c & 255]! ^ t6[(c >>> 8) & 255]! ^ t5[(c >>> 16) & 255]! ^ t4[c >>> 24]! ^
      t3[bytes[i + 4]!]! ^ t2[bytes[i + 5]!]! ^ t1[bytes[i + 6]!]! ^ t0[bytes[i + 7]!]!;
  }
  for (; i < bytes.length; i++) c = t0[(c & 255) ^ bytes[i]!]! ^ (c >>> 8);
  return ~c >>> 0;
}

export const crc32: Crc32 = host.process?.getBuiltinModule?.('zlib')?.crc32 ?? tableCrc32;
