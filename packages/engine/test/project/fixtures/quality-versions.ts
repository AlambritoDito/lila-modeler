/**
 * The saved versions of `versions-hotel.ts` with the records of `quality-hotel.ts` over them (#1293),
 * as one archive. Apart from `quality-hotel.ts`, which the web app's tests also import.
 */
import { unzipSync, zipSync } from 'fflate';

import { encodeLila, type QualityRecord } from '../../../src/project/index.js';
import { QUALITY_RECORDS, withQuality } from './quality-hotel.js';
import { versionsHotel, versionsHotelLila } from './versions-hotel.js';

/** The four versions and their frozen files, `extra` as `versionsHotelLila` takes it, and `records`. */
export async function versionsQualityLila(
  extra: Readonly<Record<string, string | Uint8Array | null>> = {},
  records: readonly QualityRecord[] = QUALITY_RECORDS,
): Promise<Uint8Array> {
  const { document } = await versionsHotel();
  return zipSync({
    ...unzipSync(await versionsHotelLila(extra)),
    ...unzipSync(encodeLila({ ...withQuality(document), qualityRecords: records })),
  });
}
