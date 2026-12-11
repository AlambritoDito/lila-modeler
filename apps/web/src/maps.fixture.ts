/**
 * Test-only: the Hotel repository with maps of #775 (`packages/engine/test/project/fixtures/maps-hotel.ts`,
 * `docs/EXAMPLES_POLICY.md`) as the web tests open it — #791, reused by #793 … #797. Maps `Hotel`
 * (`map-h0t3lm4pr00t`) and `Back office` (`map-b4ck0ff1c3x9`), and the variants `broken`, `cycle`,
 * `ids`, `values` and `nocatalog` of `hotelWithMaps`.
 *
 * `hotelWithMaps()` alone builds its processes with `encodeLila(hotelRepository())`, whose models
 * have **no BPMN diagram (DI)**: the jsdom suites, where the canvas is a mock, open it as it is, but
 * the real app refuses it ("no diagram to display"). For anything the real app must open (the local
 * app check in Chrome or Electron) use `hotelWithMapsDrawn`, which lays every process model out with
 * the engine (`layoutMissingDiagram`) and leaves every other entry, the map files included, byte
 * for byte as `hotelWithMaps` wrote it.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { layoutMissingDiagram } from '@lila-modeler/engine/edit';
import { readLila } from './project';
import { hotelWithMaps, type HotelMapsVariant } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import type { ProjectDocument } from './store/ProjectStore';

export {
  BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, BACK_OFFICE_MAP_ID, HOTEL_MAP, HOTEL_MAP_ENTRY, HOTEL_MAP_ID, hotelWithMaps, type HotelMapsVariant,
} from '../../../packages/engine/test/project/fixtures/maps-hotel.js';

/** The process ids the Hotel maps target (`maps-hotel.ts`). */
export const CHECK_IN = 'process-h1chk1n0a2b3';

/** The `.lila` of `hotelWithMaps(variant)` read as the app reads an opened archive (no canvas: jsdom only). */
export function hotelWithMapsDocument(variant?: HotelMapsVariant): ProjectDocument {
  return readLila(hotelWithMaps(variant));
}

/** The same fixed timestamp `encodeLila` and `hotelWithMaps` give every entry. */
const FIXED_MTIME = new Date(1980, 0, 2, 12, 0, 0, 0);

/** `hotelWithMaps(variant)` with every `processes/<slug>/model.bpmn` laid out, so the real app opens it. */
export async function hotelWithMapsDrawn(variant?: HotelMapsVariant): Promise<Uint8Array> {
  const files = unzipSync(hotelWithMaps(variant));
  for (const name of Object.keys(files)) {
    if (!/^processes\/[^/]+\/model\.bpmn$/.test(name)) continue;
    const drawn = await layoutMissingDiagram(strFromU8(files[name]!));
    if (drawn !== undefined) files[name] = strToU8(drawn);
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, [bytes, { mtime: FIXED_MTIME, level: 6 }]])));
}
