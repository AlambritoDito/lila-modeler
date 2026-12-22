/**
 * The Hotel repository with map kinds (RM-07, #1154; `docs/EXAMPLES_POLICY.md`), shared by the
 * issues of epic #916. `hotelRepository()` plus:
 *
 * - systems `Property system` (which depends on the gateway) and `Payment gateway`, and the document
 *   `Registration card`;
 * - `Verify booking` (`Task_Verify`) of Check-in names the Property system and the card;
 * - the map `Applications`, exactly the example of § 8, and `Documents`, with one node for the card.
 */
import { compareCatalogObjects, encodeLila, readMap, withMaps, type CatalogObject, type MapDocument, type ProjectDocument } from '../../../src/project/index.js';
import { HOTEL_CATALOG, hotelRepository } from './hotel.js';

export const PROPERTY_SYSTEM = 'system-h0pms00000a1';
export const PAYMENT_GATEWAY = 'system-h0pay00000b2';
export const REGISTRATION_CARD = 'document-h0d0c00000c3';
export const APPLICATIONS_MAP_ID = 'map-app1icat10n1';
export const DOCUMENTS_MAP_ID = 'map-d0cs00000001';

/** The objects the Hotel gains. `dependsOnRefs` is a field of `system` from #1156 on, and a kept unknown one before. */
export const MAP_KINDS_CATALOG: readonly CatalogObject[] = [
  { type: 'document', id: REGISTRATION_CARD, name: 'Registration card', revision: 1 },
  { type: 'system', id: PAYMENT_GATEWAY, name: 'Payment gateway', revision: 1 },
  { type: 'system', id: PROPERTY_SYSTEM, name: 'Property system', revision: 1, url: 'https://example.com/pms', dependsOnRefs: [PAYMENT_GATEWAY] },
];

const canonical = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** `maps/map-app1icat10n1.json`: the example of § 8, as a writer lays it out. */
export const APPLICATIONS_MAP = canonical({
  formatVersion: 1,
  id: APPLICATIONS_MAP_ID,
  name: 'Applications',
  kind: 'applications',
  revision: 1,
  nodes: [
    { id: 'node-fr0nt0ff1c31', kind: 'group', name: 'Front office', x: 0, y: 0, width: 480, height: 160 },
    { id: 'node-ch3ck1n00001', kind: 'process', x: 20, y: 50, width: 160, height: 60, parent: 'node-fr0nt0ff1c31', target: { process: 'process-h1chk1n0a2b3' } },
    { id: 'node-pms000000001', kind: 'object', x: 270, y: 44, width: 180, height: 72, parent: 'node-fr0nt0ff1c31', color: 'blue', target: { type: 'system', object: PROPERTY_SYSTEM } },
    { id: 'node-pay000000001', kind: 'object', x: 560, y: 44, width: 180, height: 72, target: { type: 'system', object: PAYMENT_GATEWAY } },
    { id: 'node-l0yalty00001', kind: 'object', name: 'Loyalty app (not chosen yet)', x: 560, y: 160, width: 180, height: 72 },
  ],
  links: [],
});

/** `maps/map-d0cs00000001.json`: a document map with one node, for the registration card. */
export const DOCUMENTS_MAP = canonical({
  formatVersion: 1,
  id: DOCUMENTS_MAP_ID,
  name: 'Documents',
  kind: 'documents',
  revision: 1,
  nodes: [{ id: 'node-r3g000000001', kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type: 'document', object: REGISTRATION_CARD } }],
  links: [],
});

function mapOf(id: string, text: string): MapDocument {
  const read = readMap(id, text);
  if (!('map' in read)) throw new Error(read.problem);
  return read.map;
}

/** The repository with the two maps, or with `maps` instead of them. */
export function mapKindsHotel(maps?: readonly MapDocument[]): ProjectDocument {
  const hotel = hotelRepository([...MAP_KINDS_CATALOG, ...HOTEL_CATALOG].sort(compareCatalogObjects));
  // `Task_Verify` ends its `lila:` elements with the responsibility of the Shift supervisor.
  const xml = hotel.model.xml.replace(
    /(<bpmn:task id="Task_Verify".*\n.*?)(<\/bpmn:extensionElements>)/,
    `$1<lila:systemRef ref="${PROPERTY_SYSTEM}" /><lila:documentRef ref="${REGISTRATION_CARD}" />$2`,
  );
  if (xml === hotel.model.xml) throw new Error('Task_Verify not found');
  return withMaps({ ...hotel, model: { ...hotel.model, xml } }, maps ?? [mapOf(APPLICATIONS_MAP_ID, APPLICATIONS_MAP), mapOf(DOCUMENTS_MAP_ID, DOCUMENTS_MAP)]);
}

/** `mapKindsHotel()` as a `.lila`. */
export const mapKindsHotelArchive = (): Uint8Array => encodeLila(mapKindsHotel());
