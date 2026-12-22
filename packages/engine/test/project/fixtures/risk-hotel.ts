/**
 * The "Risk Hotel" of #770, the fixture of the risk and control issues (`docs/EXAMPLES_POLICY.md`:
 * invented names, no coursework): the Hotel of `hotel.ts` plus a document, a 5 × 5 risk scale, four
 * controls and six risks, and the `lila:riskRef`/`lila:controlRef` of its processes.
 *
 * Deliberately broken on purpose: a control whose evidence does not exist, a risk that lists one
 * control twice, a risk with a control and a scale that do not exist, one out of its scale, one
 * with half a residual pair, an unused control, a hand-typed `risk-legacy` with no object, and the
 * id `constructor` (RM-03 § 3).
 */
import { annotateElement, type Refs } from '../../../src/bpmn/index.js';
import { encodeLila, processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './hotel.js';

export const NIGHT_AUDIT = 'document-h6n1ght4ud1t';
export const SCALE_5X5 = 'risk-scale-h5sc4l35x5a1';
/** A scale id no object has. */
export const SCALE_MISSING = 'risk-scale-h0ld3x3x3sc0';
export const RECONCILIATION = 'control-h0d41lyr3c0n';
export const DEPOSIT_CHECK = 'control-h1d3p0s1tck0';
export const TOKENISATION = 'control-h2c4rdt0k3n0';
export const KEY_CARD_AUDIT = 'control-h3k3yc4rd4ud';
/** Ids no object has. */
export const CONTROL_MISSING = 'control-h9m1ss1ng0c0';
export const DOCUMENT_MISSING = 'document-h9m1ss1ng0d0';
export const OVERBOOKING = 'risk-h9ov3rb00k1n';
export const CARD_FRAUD = 'risk-h1c4rdfr4ud0';
export const NO_SHOW = 'risk-h2n0sh0wd3p0';
export const LOST_KEYS = 'risk-h3l0stk3yc4d';
export const DATA_LEAK = 'risk-h4gu3std4t4l';
export const ARCHIVE_LOST = 'constructor';
/** A hand-typed `riskRef` no object has. */
export const LEGACY_RISK = 'risk-legacy';

export const SCALE: CatalogObject = {
  type: 'risk-scale', id: SCALE_5X5, name: '5 × 5', revision: 1,
  likelihoodLevels: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  impactLevels: ['Insignificant', 'Minor', 'Moderate', 'Major', 'Severe'],
  bands: [{ name: 'Low', from: 1 }, { name: 'Medium', from: 5 }, { name: 'High', from: 12 }, { name: 'Critical', from: 20 }],
};

export const RISK_OBJECTS: readonly CatalogObject[] = [
  { type: 'document', id: NIGHT_AUDIT, name: 'Night audit report', revision: 1, ownerRef: AUDITOR },
  SCALE,
  { type: 'control', id: RECONCILIATION, name: 'Daily booking reconciliation', revision: 1, ownerRef: AUDITOR, kind: 'detective', method: 'manual', frequency: 'daily', key: true, evidenceRefs: [NIGHT_AUDIT] },
  { type: 'control', id: DEPOSIT_CHECK, name: 'Deposit check at booking', revision: 1, ownerRef: RECEPTIONIST, kind: 'preventive', method: 'semi-automated', frequency: 'per-event' },
  { type: 'control', id: TOKENISATION, name: 'Card tokenisation', revision: 1, ownerRef: BILLING_CLERK, kind: 'preventive', method: 'automated', frequency: 'continuous', key: true, evidenceRefs: [DOCUMENT_MISSING] },
  { type: 'control', id: KEY_CARD_AUDIT, name: 'Key card audit', revision: 1, kind: 'corrective', method: 'manual', frequency: 'weekly' },
  { type: 'risk', id: OVERBOOKING, name: 'Overbooking', revision: 1, ownerRef: SHIFT_SUPERVISOR, controlRefs: [RECONCILIATION], scaleRef: SCALE_5X5, inherentLikelihood: 4, inherentImpact: 3, residualLikelihood: 2, residualImpact: 3, assessedOn: '2026-11-30' },
  { type: 'risk', id: CARD_FRAUD, name: 'Card fraud at the desk', revision: 1, ownerRef: BILLING_CLERK, controlRefs: [TOKENISATION, TOKENISATION], scaleRef: SCALE_5X5, inherentLikelihood: 3, inherentImpact: 5 },
  { type: 'risk', id: NO_SHOW, name: 'No-show without deposit', revision: 1, ownerRef: RECEPTIONIST, controlRefs: [DEPOSIT_CHECK], scaleRef: SCALE_5X5 },
  { type: 'risk', id: LOST_KEYS, name: 'Lost key cards', revision: 1, scaleRef: SCALE_5X5, inherentLikelihood: 6, inherentImpact: 2, residualLikelihood: 2, residualImpact: 2, assessedOn: '2026-10-15' },
  { type: 'risk', id: DATA_LEAK, name: 'Guest data leak', revision: 1, ownerRef: AUDITOR, controlRefs: [TOKENISATION, CONTROL_MISSING], scaleRef: SCALE_MISSING, inherentLikelihood: 3, inherentImpact: 3 },
  { type: 'risk', id: ARCHIVE_LOST, name: 'Archived records lost', revision: 1, ownerRef: AUDITOR, scaleRef: SCALE_5X5, inherentLikelihood: 2, inherentImpact: 4, residualLikelihood: 2 },
];

export const RISK_CATALOG: readonly CatalogObject[] = [...HOTEL_CATALOG, ...RISK_OBJECTS];

/** The `lila:riskRef`/`controlRef` of each process: `[slug, element, refs]`. */
const REFERENCES: readonly (readonly [string, string, Refs])[] = [
  ['check-in', 'Process_CheckIn', { controlRef: [RECONCILIATION] }],
  ['check-in', 'Task_Verify', { riskRef: [OVERBOOKING], controlRef: [DEPOSIT_CHECK] }],
  ['check-in', 'Task_Payment', { riskRef: [CARD_FRAUD], controlRef: [TOKENISATION] }],
  ['billing', 'Process_Billing', { riskRef: [DATA_LEAK] }],
  ['billing', 'Task_Invoice', { riskRef: [LEGACY_RISK] }],
  ['check-out', 'Task_Close', { riskRef: [LOST_KEYS] }],
  ['archive', 'Task_File', { riskRef: [ARCHIVE_LOST] }],
];

/** `document` with `references` annotated into its processes; model revisions are untouched. */
export async function withReferences(
  document: ProjectDocument,
  references: readonly (readonly [string, string, Refs])[] = REFERENCES,
): Promise<ProjectDocument> {
  const processes = [...processesOf(document)];
  for (const [slug, element, refs] of references) {
    const at = processes.findIndex((p) => p.slug === slug);
    const process = processes[at]!;
    processes[at] = { ...process, model: { ...process.model, xml: await annotateElement(process.model.xml, element, { refs }) } };
  }
  return withProcesses(document, processes, { repository: true });
}

/** The Risk Hotel as a version 3 repository; `catalog` replaces `RISK_CATALOG`. */
export async function riskHotelRepository(catalog: readonly CatalogObject[] = RISK_CATALOG): Promise<ProjectDocument> {
  return withReferences(hotelRepository(catalog));
}

/** The Risk Hotel as `.lila` bytes. */
export async function riskHotelLila(catalog: readonly CatalogObject[] = RISK_CATALOG): Promise<Uint8Array<ArrayBuffer>> {
  return encodeLila(await riskHotelRepository(catalog));
}
