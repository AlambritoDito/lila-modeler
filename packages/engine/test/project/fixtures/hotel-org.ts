/**
 * The synthetic "Hotel org" repository of #781, reused by #784, #96 and #789
 * (`docs/EXAMPLES_POLICY.md`: invented names, no coursework): the "Hotel" of `hotel.ts` plus
 * positions and persons. Deliberately in it: a repeated role id (Receptionist (night)), a position
 * with the id `constructor` (Cashier), a position with no unit (Concierge), a dangling position
 * reference (Dana Kowal) and a person with no position (Emil Lopez).
 */
import { compareCatalogObjects } from '../../../src/project/catalog.js';
import type { CatalogObject, ProjectDocument } from '../../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, FINANCE, FRONT_OFFICE, HOTEL_CATALOG, RECEPTION_DESK, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './hotel.js';

export const FRONT_OFFICE_MANAGER = 'position-h9fom4n4g3r1';
export const DAY_RECEPTIONIST = 'position-h0rcpd4y5a2b';
export const NIGHT_RECEPTIONIST = 'position-h0rcpn1g7b3c';
export const CASHIER = 'constructor';
export const CONCIERGE = 'position-h6c0nc13rg3x';
export const ANA = 'person-h1an4r1v3r4s';
export const BEN = 'person-h2b3nc4rt3r5';
export const CHEN = 'person-h3ch3nw31x6y';
export const DANA = 'person-h4d4n4k0w4l7';
export const EMIL = 'person-h5em1l0p3z8a';
/** A position id no object has. */
export const GHOST_POSITION = 'position-h0gh0st0000x';

const position = (id: string, name: string, fields: Record<string, unknown> = {}): CatalogObject => ({ type: 'position', id, name, revision: 1, ...fields });
const person = (id: string, name: string, positionRefs?: readonly string[]): CatalogObject => ({ type: 'person', id, name, revision: 1, ...(positionRefs === undefined ? {} : { positionRefs }) });

/** In catalog order (by type, then id), so the in-memory and the decoded document iterate alike. */
export const HOTEL_ORG_CATALOG: readonly CatalogObject[] = [
  ...HOTEL_CATALOG,
  position(FRONT_OFFICE_MANAGER, 'Front office manager', { unitRef: FRONT_OFFICE, roleRefs: [SHIFT_SUPERVISOR], head: true }),
  position(DAY_RECEPTIONIST, 'Receptionist (day)', { unitRef: RECEPTION_DESK, roleRefs: [RECEPTIONIST] }),
  position(NIGHT_RECEPTIONIST, 'Receptionist (night)', { unitRef: RECEPTION_DESK, roleRefs: [RECEPTIONIST, AUDITOR, RECEPTIONIST] }),
  position(CASHIER, 'Cashier', { unitRef: FINANCE, roleRefs: [BILLING_CLERK] }),
  position(CONCIERGE, 'Concierge'),
  person(ANA, 'Ana Rivera', [FRONT_OFFICE_MANAGER]),
  person(BEN, 'Ben Carter', [DAY_RECEPTIONIST]),
  person(CHEN, 'Chen Wei', [NIGHT_RECEPTIONIST, CASHIER]),
  person(DANA, 'Dana Kowal', [DAY_RECEPTIONIST, GHOST_POSITION]),
  person(EMIL, 'Emil Lopez'),
].sort(compareCatalogObjects);

export function hotelOrgRepository(catalog: readonly CatalogObject[] = HOTEL_ORG_CATALOG): ProjectDocument {
  return hotelRepository(catalog);
}
