/**
 * The Hotel of `quality-hotel.ts` as a `.lila` over the versions of `versions-hotel.ts`, so that its
 * records resolve version names (#1297). `files` replaces or adds entries as they are.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';
import { encodeLila } from '../../../src/project/index.js';
import { QUALITY_FILES, withoutQuality } from './quality-hotel.js';
import { versionsHotel } from './versions-hotel.js';

export async function qualityHotelLila(files: Readonly<Record<string, string>> = QUALITY_FILES): Promise<Uint8Array> {
  const hotel = await versionsHotel();
  const entries = unzipSync(encodeLila(withoutQuality(hotel.document)));
  for (const [name, text] of Object.entries({ ...hotel.files, ...files })) entries[name] = strToU8(text);
  return zipSync(entries);
}
