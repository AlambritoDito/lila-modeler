/**
 * Test-only: the synthetic "Hotel" repository of #731 (`packages/engine/test/project/fixtures/hotel.ts`,
 * `docs/EXAMPLES_POLICY.md`: invented names) as a project the web tests can open, reused by the
 * RACI view (#94), the unit filter (#736) and the role report (#737). The same data as the
 * engine's fixture, plus a diagram (BPMN DI) so that it also opens on a real canvas. A version 3
 * `ProjectDocument`:
 *
 * - Units: `Operations` → `Front office` → `Reception desk`; `Finance`, a second root.
 * - Roles: `Receptionist` (Reception desk), `Shift supervisor` (Front office), `Billing clerk`
 *   (Finance), `Auditor` (no unit).
 * - **Check-in**: `Greet guest` (R Receptionist), `Verify booking` (R Receptionist, A Shift
 *   supervisor), `Take payment` (R Billing clerk, I Auditor); call activity `Bill the stay` → Billing.
 * - **Billing**: `Issue invoice` (R Billing clerk, C `rol-legacy`, a hand-typed id that is not in
 *   the catalog); call activity `Archive papers` → Archive.
 * - **Check-out**: `Close the stay` (R Receptionist, C Shift supervisor); call activity `Bill the
 *   stay` → Billing; call activity `Notify partner` with `calledElement="Process_Missing"`.
 * - **Archive**: `File documents` (R Auditor).
 */
import type { CatalogObject, ProcessDocument, ProjectDocument } from '@lila-modeler/engine/project';

export const OPERATIONS = 'unit-h1op5r8t2n4s';
export const FRONT_OFFICE = 'unit-h2fr0n7t9f3c';
export const RECEPTION_DESK = 'unit-h3rc6p1d5k8e';
export const FINANCE = 'unit-h4fn2c3e7a9z';
export const RECEPTIONIST = 'role-h5rc9p4t1n6s';
export const SHIFT_SUPERVISOR = 'role-h6sh3f8t2s7v';
export const BILLING_CLERK = 'role-h7bl1l5g4c2k';
export const AUDITOR = 'role-h8ad7t0r3x5q';
/** A hand-typed role id from before the catalog: no object has it. */
export const LEGACY_ROLE = 'rol-legacy';

export const HOTEL_CATALOG: readonly CatalogObject[] = [
  { type: 'role', id: RECEPTIONIST, name: 'Receptionist', revision: 1, unitRef: RECEPTION_DESK },
  { type: 'role', id: SHIFT_SUPERVISOR, name: 'Shift supervisor', revision: 1, unitRef: FRONT_OFFICE },
  { type: 'role', id: BILLING_CLERK, name: 'Billing clerk', revision: 1, unitRef: FINANCE },
  { type: 'role', id: AUDITOR, name: 'Auditor', revision: 1 },
  { type: 'unit', id: OPERATIONS, name: 'Operations', revision: 1 },
  { type: 'unit', id: FRONT_OFFICE, name: 'Front office', revision: 1, parentRef: OPERATIONS },
  { type: 'unit', id: RECEPTION_DESK, name: 'Reception desk', revision: 1, parentRef: FRONT_OFFICE },
  { type: 'unit', id: FINANCE, name: 'Finance', revision: 1 },
];

/**
 * #736: the Hotel catalog with a `parentRef` cycle written by hand — `Operations`'s parent is
 * `Reception desk`, which is under it. The engine refuses this on write since #749; a file may still hold it.
 */
export const HOTEL_CYCLIC_CATALOG: readonly CatalogObject[] = HOTEL_CATALOG.map((o) => (o.id === OPERATIONS ? { ...o, parentRef: RECEPTION_DESK } : o));

/** One activity of a process, in flow order: a task with its `[type, roleRef]` pairs, or a call activity. */
type Step =
  | { readonly id: string; readonly name: string; readonly raci: readonly (readonly [string, string])[] }
  | { readonly id: string; readonly name: string; readonly calls: string };

interface Spec {
  readonly slug: string;
  readonly id: string;
  readonly name: string;
  readonly bpmnId: string;
  readonly steps: readonly Step[];
}

export const HOTEL_PROCESSES: readonly Spec[] = [
  {
    slug: 'check-in', id: 'process-h1chk1n0a2b3', name: 'Check-in', bpmnId: 'Process_CheckIn',
    steps: [
      { id: 'Task_Greet', name: 'Greet guest', raci: [['R', RECEPTIONIST]] },
      { id: 'Task_Verify', name: 'Verify booking', raci: [['R', RECEPTIONIST], ['A', SHIFT_SUPERVISOR]] },
      { id: 'Task_Payment', name: 'Take payment', raci: [['R', BILLING_CLERK], ['I', AUDITOR]] },
      { id: 'Call_Bill', name: 'Bill the stay', calls: 'Process_Billing' },
    ],
  },
  {
    slug: 'billing', id: 'process-h2b1ll1ng4c5', name: 'Billing', bpmnId: 'Process_Billing',
    steps: [
      { id: 'Task_Invoice', name: 'Issue invoice', raci: [['R', BILLING_CLERK], ['C', LEGACY_ROLE]] },
      { id: 'Call_Archive', name: 'Archive papers', calls: 'Process_Archive' },
    ],
  },
  {
    slug: 'check-out', id: 'process-h3chk0ut6d7e', name: 'Check-out', bpmnId: 'Process_CheckOut',
    steps: [
      { id: 'Task_Close', name: 'Close the stay', raci: [['R', RECEPTIONIST], ['C', SHIFT_SUPERVISOR]] },
      { id: 'Call_Bill', name: 'Bill the stay', calls: 'Process_Billing' },
      { id: 'Call_Partner', name: 'Notify partner', calls: 'Process_Missing' },
    ],
  },
  {
    slug: 'archive', id: 'process-h4arch1v8f9g', name: 'Archive', bpmnId: 'Process_Archive',
    steps: [{ id: 'Task_File', name: 'File documents', raci: [['R', AUDITOR]] }],
  },
];

/** The BPMN of one process: start, its steps in a line, end; laid out left to right. */
function model({ bpmnId, name, steps }: Spec): string {
  const ids = ['Start_1', ...steps.map((s) => s.id), 'End_1'];
  const flows = (index: number): string =>
    `${index > 0 ? `<bpmn:incoming>Flow_${index}</bpmn:incoming>` : ''}${index < ids.length - 1 ? `<bpmn:outgoing>Flow_${index + 1}</bpmn:outgoing>` : ''}`;
  const activities = steps.map((step, i) =>
    'calls' in step
      ? `    <bpmn:callActivity id="${step.id}" name="${step.name}" calledElement="${step.calls}">${flows(i + 1)}</bpmn:callActivity>`
      : `    <bpmn:task id="${step.id}" name="${step.name}">
      <bpmn:extensionElements>${step.raci.map(([type, role]) => `<lila:responsibility type="${type}" roleRef="${role}" />`).join('')}</bpmn:extensionElements>
      ${flows(i + 1)}
    </bpmn:task>`,
  );
  // Events are 36×36, activities 100×80, 150 apart on one line at y = 100.
  const x = (i: number): number => 100 + i * 150;
  const box = (i: number): { x: number; y: number; w: number; h: number } =>
    i === 0 || i === ids.length - 1 ? { x: x(i) + 32, y: 122, w: 36, h: 36 } : { x: x(i), y: 100, w: 100, h: 80 };
  const shapes = ids.map((id, i) => {
    const b = box(i);
    return `      <bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" /></bpmndi:BPMNShape>`;
  });
  const edges = ids.slice(1).map((_, i) => {
    const from = box(i);
    const to = box(i + 1);
    return `      <bpmndi:BPMNEdge id="Flow_${i + 1}_di" bpmnElement="Flow_${i + 1}"><di:waypoint x="${from.x + from.w}" y="140" /><di:waypoint x="${to.x}" y="140" /></bpmndi:BPMNEdge>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_${bpmnId}" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="${bpmnId}" name="${name}" isExecutable="false">
    <bpmn:startEvent id="Start_1">${flows(0)}</bpmn:startEvent>
${activities.join('\n')}
    <bpmn:endEvent id="End_1">${flows(ids.length - 1)}</bpmn:endEvent>
${ids.slice(1).map((id, i) => `    <bpmn:sequenceFlow id="Flow_${i + 1}" sourceRef="${ids[i]}" targetRef="${id}" />`).join('\n')}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_${bpmnId}">
    <bpmndi:BPMNPlane id="Plane_${bpmnId}" bpmnElement="${bpmnId}">
${shapes.join('\n')}
${edges.join('\n')}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

/** The Hotel as a version 3 repository; `catalog` replaces `HOTEL_CATALOG` (a rename, no catalog). */
export function hotelRepository(catalog: readonly CatalogObject[] = HOTEL_CATALOG): ProjectDocument {
  const [first, ...rest] = HOTEL_PROCESSES.map((spec): ProcessDocument => ({
    id: spec.id,
    slug: spec.slug,
    name: spec.name,
    model: { id: spec.bpmnId, name: 'model.bpmn', xml: model(spec), revision: 1 },
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
  }));
  return {
    version: 1,
    id: '7c2e9d41-5a3b-4f68-8e10-2b6d4c8a1f37',
    name: 'Hotel',
    model: first!.model,
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
    process: { id: first!.id!, slug: first!.slug, name: first!.name },
    processes: rest,
    formatVersion: 3,
    catalog,
  };
}
