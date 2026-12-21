/** A test-only type with a list reference field (#780): no type of the build has one yet. */
import { REFERENCE_FIELDS, type CatalogObject, type ReferenceTable } from '../../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, RECEPTIONIST } from './hotel.js';

export const KIT_TABLE: ReferenceTable = { ...REFERENCE_FIELDS, kit: { roleRefs: { type: 'role', many: true } } };
export const FRONT_KIT: CatalogObject = { type: 'kit', id: 'kit-h1fr0ntk1t00', name: 'Front kit', revision: 1, roleRefs: [RECEPTIONIST, AUDITOR, RECEPTIONIST] };
export const CTOR_KIT: CatalogObject = { type: 'kit', id: 'constructor', name: 'Ctor kit', revision: 1, roleRefs: [BILLING_CLERK, 'role-h0gh0st0000r'] };
