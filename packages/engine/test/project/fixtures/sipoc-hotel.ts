/**
 * The "SIPOC Hotel" of #1003 (`docs/EXAMPLES_POLICY.md`: invented names), catalog part only: the
 * Insights Hotel with the two maps of the Maps Hotel, two external units, one unit under one of
 * them, a unit with a malformed `external` and a role of the guests. The suppliers and customers on
 * the processes come with #1003.
 */
import { decodeLila, encodeLila, withCatalog, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { insightsHotelRepository } from './insights-hotel.js';
import { hotelWithMaps } from './maps-hotel.js';

export const TRAVEL_AGENCY = 'unit-h5tr4v3lag3n';
export const BOOKING_DESK = 'unit-h6b00k1ngd3k';
export const GUESTS = 'unit-h7gu3sts0000';
export const NIGHT_CLEANING = 'constructor';
export const GUEST = 'role-h9gu3st0000a';

export const SIPOC_OBJECTS: readonly CatalogObject[] = [
  { type: 'unit', id: TRAVEL_AGENCY, name: 'Travel agency', revision: 1, external: true },
  { type: 'unit', id: BOOKING_DESK, name: 'Booking desk', revision: 1, parentRef: TRAVEL_AGENCY },
  { type: 'unit', id: GUESTS, name: 'Guests', revision: 1, external: true },
  { type: 'unit', id: NIGHT_CLEANING, name: 'Night cleaning', revision: 1, external: 'yes' },
  { type: 'role', id: GUEST, name: 'Guest', revision: 1, unitRef: GUESTS },
];

/** The SIPOC Hotel as a version 3 repository. */
export async function sipocHotelRepository(): Promise<ProjectDocument> {
  const document = await insightsHotelRepository();
  const { maps } = decodeLila(hotelWithMaps());
  return withCatalog({ ...document, ...(maps === undefined ? {} : { maps }) }, [...document.catalog!, ...SIPOC_OBJECTS]);
}
