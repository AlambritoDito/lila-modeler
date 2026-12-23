/**
 * The Hotel repository with products (RM-08 § 2, #1244; `docs/EXAMPLES_POLICY.md`), shared by the
 * issues of epic #917: `hotelRepository()` plus the role Product manager and the products Hotel
 * stay, made of Room night and Breakfast, and the data entities Booking and Guest (#1245, § 3).
 * `docs/PRODUCTS_AND_DATA.md` §§ 2, 3 and 9 show them.
 */
import { compareCatalogObjects, encodeLila, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { HOTEL_CATALOG, hotelRepository } from './hotel.js';

export const PRODUCT_MANAGER = 'role-h0pm0000000x';
export const HOTEL_STAY = 'product-h0stay0000a1';
export const ROOM_NIGHT = 'product-h0r00m0000b2';
export const BREAKFAST = 'product-h0brkfst00c3';
export const BOOKING = 'data-entity-h0b00k1ng0a1';
export const GUEST = 'data-entity-h0gu3st000b2';
/** Not in the fixture: the product the cases of a deeper composition add. */
export const WEEKEND_PACKAGE = 'product-h0w33k0000d4';

export const product = (id: string, name: string, componentRefs?: unknown, more: Record<string, unknown> = {}): CatalogObject =>
  ({ type: 'product', id, name, revision: 1, ...more, ...(componentRefs === undefined ? {} : { componentRefs }) });

export const PRODUCT_OBJECTS: readonly CatalogObject[] = [
  { type: 'role', id: PRODUCT_MANAGER, name: 'Product manager', revision: 1 },
  product(HOTEL_STAY, 'Hotel stay', [ROOM_NIGHT, BREAKFAST], { ownerRef: PRODUCT_MANAGER }),
  product(ROOM_NIGHT, 'Room night'),
  product(BREAKFAST, 'Breakfast'),
];

export const entity = (id: string, name: string, dataFields?: unknown, more: Record<string, unknown> = {}): CatalogObject =>
  ({ type: 'data-entity', id, name, revision: 1, ...more, ...(dataFields === undefined ? {} : { dataFields }) });

export const DATA_OBJECTS: readonly CatalogObject[] = [
  entity(BOOKING, 'Booking', [{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }]),
  entity(GUEST, 'Guest', [{ name: 'Full name' }, { name: 'E-mail', description: 'Where the invoice goes' }]),
];

/** Booking as § 3.1 writes it, with its relation to Guest (#1246): pass it to `productsHotel`. */
export const RELATED_BOOKING: CatalogObject = { ...DATA_OBJECTS[0]!, relatesTo: [{ ref: GUEST, label: 'made by' }] };

/** The repository, with `more` objects added; one with the type and id of another takes its place. */
export function productsHotel(...more: readonly CatalogObject[]): ProjectDocument {
  const objects = new Map([...HOTEL_CATALOG, ...PRODUCT_OBJECTS, ...DATA_OBJECTS, ...more].map((o) => [`${o.type}/${o.id}`, o]));
  return hotelRepository([...objects.values()].sort(compareCatalogObjects));
}

/** `productsHotel()` as a `.lila`. */
export const productsHotelLila = (...more: readonly CatalogObject[]): Uint8Array => encodeLila(productsHotel(...more));
