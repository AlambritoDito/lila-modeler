/**
 * Test-only: the synthetic «Housekeeping» project of #734 (`docs/EXAMPLES_POLICY.md`: invented
 * names), for the lane → role tests and the local app check. A version 3 `ProjectDocument` with one
 * process and a diagram (BPMN DI), so it also opens on a real canvas:
 *
 * - A horizontal pool with two lanes. `Housekeeping`: `Strip the room`, `Clean the room`
 *   (A Auditor), `Restock minibar`, `Inspect the room` (R Shift supervisor). `Receptionist`:
 *   `Hand over the keys`.
 * - Catalog roles `Housekeeper`, `Shift supervisor`, `Auditor`, `Receptionist`.
 * - One scenario, `Base`, with a resource pool `cleaners` assigned to `Clean the room`.
 *
 * `housekeepingLila()` is the same project as `.lila` bytes, e.g. for `apps/web/public/`:
 * `npx tsx -e "import('./apps/web/src/carrilRol.fixture.ts').then((m) => require('node:fs').writeFileSync('housekeeping.lila', m.housekeepingLila()))"`.
 */
import { encodeLila, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';

export const HOUSEKEEPER = 'role-k1hs7kp3r9a2';
export const SHIFT_SUPERVISOR = 'role-k2sh1f7s4p8v';
export const AUDITOR = 'role-k3ad5t0r2x6q';
export const RECEPTIONIST = 'role-k4rc8p2t6n1s';

export const HOUSEKEEPING_CATALOG: readonly CatalogObject[] = [
  { type: 'role', id: HOUSEKEEPER, name: 'Housekeeper', revision: 1 },
  { type: 'role', id: SHIFT_SUPERVISOR, name: 'Shift supervisor', revision: 1 },
  { type: 'role', id: AUDITOR, name: 'Auditor', revision: 1 },
  { type: 'role', id: RECEPTIONIST, name: 'Receptionist', revision: 1 },
];

/** The flow, left to right: the events and the five tasks, with their lane and RACI pairs. */
const PASOS: readonly { id: string; name?: string; lane: 'Lane_Housekeeping' | 'Lane_Receptionist'; raci?: readonly (readonly [string, string])[] }[] = [
  { id: 'Start_1', lane: 'Lane_Housekeeping' },
  { id: 'Task_Strip', name: 'Strip the room', lane: 'Lane_Housekeeping' },
  { id: 'Task_Clean', name: 'Clean the room', lane: 'Lane_Housekeeping', raci: [['A', AUDITOR]] },
  { id: 'Task_Restock', name: 'Restock minibar', lane: 'Lane_Housekeeping' },
  { id: 'Task_Inspect', name: 'Inspect the room', lane: 'Lane_Housekeeping', raci: [['R', SHIFT_SUPERVISOR]] },
  { id: 'Task_Keys', name: 'Hand over the keys', lane: 'Lane_Receptionist' },
  { id: 'End_1', lane: 'Lane_Receptionist' },
];

const esEvento = (i: number): boolean => i === 0 || i === PASOS.length - 1;
/** Events 36×36 and tasks 100×80, 140 apart; the Housekeeping lane is y 80–280, Receptionist 280–480. */
function caja(i: number): { x: number; y: number; w: number; h: number } {
  const x = 200 + i * 140;
  const y = PASOS[i]!.lane === 'Lane_Housekeeping' ? 140 : 340;
  return esEvento(i) ? { x: x + 32, y: y + 22, w: 36, h: 36 } : { x, y, w: 100, h: 80 };
}

export const HOUSEKEEPING_XML = (() => {
  const flujos = (i: number): string =>
    `${i > 0 ? `<bpmn:incoming>Flow_${i}</bpmn:incoming>` : ''}${i < PASOS.length - 1 ? `<bpmn:outgoing>Flow_${i + 1}</bpmn:outgoing>` : ''}`;
  const nodos = PASOS.map((p, i) => {
    if (i === 0) return `    <bpmn:startEvent id="${p.id}">${flujos(i)}</bpmn:startEvent>`;
    if (esEvento(i)) return `    <bpmn:endEvent id="${p.id}">${flujos(i)}</bpmn:endEvent>`;
    const ext = p.raci === undefined ? '' : `<bpmn:extensionElements>${p.raci.map(([t, r]) => `<lila:responsibility type="${t}" roleRef="${r}" />`).join('')}</bpmn:extensionElements>`;
    return `    <bpmn:task id="${p.id}" name="${p.name}">${ext}${flujos(i)}</bpmn:task>`;
  });
  const carril = (id: string, nombre: string): string =>
    `      <bpmn:lane id="${id}" name="${nombre}">${PASOS.filter((p) => p.lane === id).map((p) => `<bpmn:flowNodeRef>${p.id}</bpmn:flowNodeRef>`).join('')}</bpmn:lane>`;
  const formas = PASOS.map((p, i) => {
    const b = caja(i);
    return `      <bpmndi:BPMNShape id="${p.id}_di" bpmnElement="${p.id}"><dc:Bounds x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" /></bpmndi:BPMNShape>`;
  });
  const aristas = PASOS.slice(1).map((_, i) => {
    const [a, b] = [caja(i), caja(i + 1)];
    const ya = a.y + a.h / 2, yb = b.y + b.h / 2;
    const puntos = ya === yb
      ? `<di:waypoint x="${a.x + a.w}" y="${ya}" /><di:waypoint x="${b.x}" y="${yb}" />`
      : `<di:waypoint x="${a.x + a.w / 2}" y="${a.y + a.h}" /><di:waypoint x="${a.x + a.w / 2}" y="${yb}" /><di:waypoint x="${b.x}" y="${yb}" />`;
    return `      <bpmndi:BPMNEdge id="Flow_${i + 1}_di" bpmnElement="Flow_${i + 1}">${puntos}</bpmndi:BPMNEdge>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_Housekeeping" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Pool_Hotel" name="Hotel" processRef="Process_Housekeeping" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Housekeeping" name="Housekeeping" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">
${carril('Lane_Housekeeping', 'Housekeeping')}
${carril('Lane_Receptionist', 'Receptionist')}
    </bpmn:laneSet>
${nodos.join('\n')}
${PASOS.slice(1).map((p, i) => `    <bpmn:sequenceFlow id="Flow_${i + 1}" sourceRef="${PASOS[i]!.id}" targetRef="${p.id}" />`).join('\n')}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1">
    <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Collaboration_1">
      <bpmndi:BPMNShape id="Pool_Hotel_di" bpmnElement="Pool_Hotel" isHorizontal="true"><dc:Bounds x="120" y="80" width="1060" height="400" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Lane_Housekeeping_di" bpmnElement="Lane_Housekeeping" isHorizontal="true"><dc:Bounds x="150" y="80" width="1030" height="200" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Lane_Receptionist_di" bpmnElement="Lane_Receptionist" isHorizontal="true"><dc:Bounds x="150" y="280" width="1030" height="200" /></bpmndi:BPMNShape>
${formas.join('\n')}
${aristas.join('\n')}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
})();

/** The scenario: a pool of two cleaners on `Clean the room`, everything else with a plain time. */
export const HOUSEKEEPING_SCENARIO: Record<string, unknown> = {
  version: 1,
  name: 'Base',
  model: 'model.bpmn',
  run: { start: '2026-12-07T08:00:00-06:00', duration: 28800, warmup: 0, replications: 1, seed: 7, baseTimeUnit: 'min' },
  resources: { cleaners: { name: 'Cleaners', type: 'role', capacity: 2, costPerHour: 50 } },
  elements: {
    Start_1: { interTriggerTimer: { type: 'exponential', mean: 600 } },
    Task_Strip: { processingTime: { type: 'constant', value: 300 } },
    Task_Clean: { processingTime: { type: 'constant', value: 900 }, resources: [{ ref: 'cleaners', quantity: 1 }] },
    Task_Restock: { processingTime: { type: 'constant', value: 180 } },
    Task_Inspect: { processingTime: { type: 'constant', value: 240 } },
    Task_Keys: { processingTime: { type: 'constant', value: 60 } },
  },
};

/** The project, version 3, one process. */
export function housekeepingProject(): ProjectDocument {
  return {
    version: 1,
    id: '3f6a1c2e-8b4d-4e7a-9c15-6d2b8e0f4a71',
    name: 'Housekeeping',
    model: { id: 'Process_Housekeeping', name: 'model.bpmn', xml: HOUSEKEEPING_XML, revision: 1 },
    scenarios: { 'base.scenario.json': HOUSEKEEPING_SCENARIO },
    scenarioRevisions: { 'base.scenario.json': 1 },
    runs: [],
    process: { id: 'process-k5hk3p1n9g0r', slug: 'housekeeping', name: 'Housekeeping' },
    formatVersion: 3,
    catalog: HOUSEKEEPING_CATALOG,
  };
}

/** The project as `.lila` bytes. */
export function housekeepingLila(): Uint8Array {
  return encodeLila(housekeepingProject());
}
