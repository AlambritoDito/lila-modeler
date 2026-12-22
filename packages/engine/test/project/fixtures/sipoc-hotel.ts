/**
 * The "SIPOC Hotel" of #1003 (RM-06 § 4.6; `docs/EXAMPLES_POLICY.md`: invented names), the fixture
 * of the SIPOC and impact issues: the Insights Hotel with the two maps of `hotelWithMaps()`, five
 * more objects, and suppliers and customers on two processes.
 *
 * Deliberately broken on purpose: a supplier no unit has, a supplier typed `person` by hand, a
 * customer listed twice, and a unit whose `external` is not a boolean. It goes by the id
 * `constructor`, which is a valid one (#762).
 */
import type { Party } from '../../../src/bpmn/index.js';
import { decodeLilaArchive, encodeLila, processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { FINANCE, RECEPTION_DESK } from './hotel.js';
import { INSIGHTS_CATALOG, insightsHotelRepository } from './insights-hotel.js';
import { hotelWithMaps } from './maps-hotel.js';

export const TRAVEL_AGENCY = 'unit-h5tr4v3lag3n';
export const BOOKING_DESK = 'unit-h6b00k1ngd3k';
export const GUESTS = 'unit-h7gu3sts0000';
export const NIGHT_CLEANING = 'constructor';
export const GUEST = 'role-h9gu3st0000a';
/** A unit id no object has. */
export const UNIT_MISSING = 'unit-h0gh0st0000x';
/** The id of the hand-typed `type="person"` supplier: no object has it. */
export const PERSON_SUPPLIER = 'person-ben-carter';

export const SIPOC_OBJECTS: readonly CatalogObject[] = [
  { type: 'unit', id: TRAVEL_AGENCY, name: 'Travel agency', revision: 1, external: true },
  { type: 'unit', id: BOOKING_DESK, name: 'Booking desk', revision: 1, parentRef: TRAVEL_AGENCY },
  { type: 'unit', id: GUESTS, name: 'Guests', revision: 1, external: true },
  { type: 'unit', id: NIGHT_CLEANING, name: 'Night cleaning', revision: 1, external: 'yes' },
  { type: 'role', id: GUEST, name: 'Guest', revision: 1, unitRef: GUESTS },
];

export const SIPOC_CATALOG: readonly CatalogObject[] = [...INSIGHTS_CATALOG, ...SIPOC_OBJECTS];

/** By slug, the parties of each process in file order. */
export const SIPOC_PARTIES: Readonly<Record<'check-in' | 'billing', { readonly suppliers: readonly Party[]; readonly customers: readonly Party[] }>> = {
  'check-in': {
    suppliers: [
      { type: 'unit', ref: BOOKING_DESK },
      { type: 'role', ref: GUEST },
      { type: 'unit', ref: UNIT_MISSING },
      { type: 'person', ref: PERSON_SUPPLIER },
    ],
    customers: [{ type: 'role', ref: GUEST }, { type: 'unit', ref: RECEPTION_DESK }],
  },
  billing: {
    suppliers: [],
    customers: [{ type: 'unit', ref: FINANCE }, { type: 'role', ref: GUEST }, { type: 'role', ref: GUEST }],
  },
};

/** `xml` with the elements after those its process has, typed as a person or another tool would: a write refuses some of these. */
function withParties(xml: string, { suppliers, customers }: (typeof SIPOC_PARTIES)['check-in']): string {
  const lines = [...suppliers.map((p) => ['supplier', p] as const), ...customers.map((p) => ['customer', p] as const)].map(
    ([tag, { type, ref }]) => `      <lilasipoc:${tag} type="${type}" ref="${ref}" />\n`,
  );
  return xml
    .replace(' xmlns:lila=', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila=')
    .replace(/(<bpmn:process [^>]*>\n)(    <bpmn:extensionElements>\n[\s\S]*?(?=    <\/bpmn:extensionElements>))/, (_whole, open: string, own: string) => `${open}${own}${lines.join('')}`);
}

/** The SIPOC Hotel as a version 3 repository; `parties: false` leaves the suppliers and customers out. */
export async function sipocHotelRepository(options: { readonly parties?: boolean; readonly catalog?: readonly CatalogObject[] } = {}): Promise<ProjectDocument> {
  const document: ProjectDocument = {
    ...(await insightsHotelRepository(options.catalog ?? SIPOC_CATALOG)),
    maps: decodeLilaArchive(hotelWithMaps()).document.maps!,
  };
  if (options.parties === false) return document;
  return withProcesses(document, processesOf(document).map((process) =>
    process.slug === 'check-in' || process.slug === 'billing'
      ? { ...process, model: { ...process.model, xml: withParties(process.model.xml, SIPOC_PARTIES[process.slug]) } }
      : process), { repository: true });
}

/** The SIPOC Hotel as `.lila` bytes. */
export async function sipocHotelLila(options: Parameters<typeof sipocHotelRepository>[0] = {}): Promise<Uint8Array<ArrayBuffer>> {
  return encodeLila(await sipocHotelRepository(options));
}
