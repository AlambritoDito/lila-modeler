/**
 * The "Insights Hotel" of #924, the fixture of the Insights issues (`docs/EXAMPLES_POLICY.md`:
 * invented names): the Risk Hotel plus two systems, two documents, a position, two people and the
 * references that tie some tasks to them.
 *
 * Deliberately broken on purpose: a person in a position that does not exist and a `systemRef` to a
 * system no object has.
 */
import { annotateElement, type Refs } from '../../../src/bpmn/index.js';
import { encodeLila, processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { RECEPTION_DESK, RECEPTIONIST, SHIFT_SUPERVISOR } from './hotel.js';
import { RISK_CATALOG, riskHotelRepository } from './risk-hotel.js';

export const PROPERTY_SYSTEM = 'system-h9pms4b7k2xw';
export const FAX_GATEWAY = 'system-h0fax0000000';
/** A system id no object has. */
export const SYSTEM_MISSING = 'system-h0gh0st0000x';
export const REGISTRATION_CARD = 'document-h1rg5c4rd8mz';
export const INVOICE_TEMPLATE = 'document-h2nv0c3t1pqa';
export const RECEPTIONIST_DAY = 'position-h0rcpd4y5a2b';
/** A position id no object has. */
export const POSITION_MISSING = 'position-h0gh0st0000x';
export const BEN_CARTER = 'person-h2b3nc4rt3r5';
export const DANA_KOWAL = 'person-h4d4n4k0w4l7';

export const INSIGHTS_OBJECTS: readonly CatalogObject[] = [
  { type: 'system', id: PROPERTY_SYSTEM, name: 'Property system', revision: 1, ownerRef: SHIFT_SUPERVISOR },
  { type: 'system', id: FAX_GATEWAY, name: 'Fax gateway', revision: 1 },
  { type: 'document', id: REGISTRATION_CARD, name: 'Registration card', revision: 1 },
  { type: 'document', id: INVOICE_TEMPLATE, name: 'Invoice template', revision: 1 },
  { type: 'position', id: RECEPTIONIST_DAY, name: 'Receptionist (day)', revision: 1, unitRef: RECEPTION_DESK, roleRefs: [RECEPTIONIST] },
  { type: 'person', id: BEN_CARTER, name: 'Ben Carter', revision: 1, positionRefs: [RECEPTIONIST_DAY] },
  { type: 'person', id: DANA_KOWAL, name: 'Dana Kowal', revision: 1, positionRefs: [RECEPTIONIST_DAY, POSITION_MISSING] },
];

export const INSIGHTS_CATALOG: readonly CatalogObject[] = [...RISK_CATALOG, ...INSIGHTS_OBJECTS];

/** Added to what the Risk Hotel's processes reference: `[slug, element, refs]`. */
const REFERENCES: readonly (readonly [string, string, Refs])[] = [
  ['check-in', 'Task_Verify', { systemRef: [PROPERTY_SYSTEM], input: [REGISTRATION_CARD] }],
  ['check-in', 'Task_Payment', { systemRef: [PROPERTY_SYSTEM, SYSTEM_MISSING], output: [REGISTRATION_CARD] }],
  ['billing', 'Task_Invoice', { documentRef: [INVOICE_TEMPLATE] }],
];

/** The Insights Hotel as a version 3 repository. */
export async function insightsHotelRepository(catalog: readonly CatalogObject[] = INSIGHTS_CATALOG): Promise<ProjectDocument> {
  const document = await riskHotelRepository(catalog);
  const processes = [...processesOf(document)];
  for (const [slug, element, refs] of REFERENCES) {
    const at = processes.findIndex((p) => p.slug === slug);
    const process = processes[at]!;
    // `annotateElement` keeps the kinds it is not given: the risk and control references stay.
    processes[at] = { ...process, model: { ...process.model, xml: await annotateElement(process.model.xml, element, { refs }) } };
  }
  return withProcesses(document, processes, { repository: true });
}

/** The Insights Hotel as `.lila` bytes. */
export async function insightsHotelLila(catalog: readonly CatalogObject[] = INSIGHTS_CATALOG): Promise<Uint8Array<ArrayBuffer>> {
  return encodeLila(await insightsHotelRepository(catalog));
}
