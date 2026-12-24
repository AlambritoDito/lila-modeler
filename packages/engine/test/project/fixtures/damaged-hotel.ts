/**
 * #1367: the hotel of `attachments-hotel.ts` with an attachment nothing refers to and a map that
 * does not read, one bit of each flipped, so neither matches its CRC-32. Stored, so the flip is the
 * only change.
 */
import { createHash } from 'node:crypto';

import { strToU8, zipSync } from 'fflate';

import { attachmentsHotelEntries } from './attachments-hotel.js';

const attached = 'a scan that nothing refers to';
export const ATTACHMENT = `attachments/${createHash('sha256').update(attached).digest('hex')}.txt`;
export const MAP = 'maps/broken.json';
const map = 'not json: a map cut short';

export function damagedHotel({ damaged = true, base = attachmentsHotelEntries() as Record<string, Uint8Array> } = {}): Uint8Array {
  const entries = { ...base, [ATTACHMENT]: strToU8(attached), [MAP]: strToU8(map) };
  const bytes = Buffer.from(zipSync(entries, { level: 0 }));
  if (damaged) for (const text of [attached, map]) bytes[bytes.indexOf(text)]! ^= 1;
  return bytes;
}
