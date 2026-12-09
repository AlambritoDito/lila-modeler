/**
 * The seeded synthetic repository of RM-01 § 9.1 (#820): `synthetic-org-s` and `synthetic-org-l`
 * as a version 3 `ProjectDocument`. Only this generator is committed, never its output; every name
 * is synthetic ("Process 017", "Role 0412", `docs/EXAMPLES_POLICY.md`).
 *
 * Per process: 4 lanes, 2 scenarios and 70 flow nodes (50 tasks, 10 gateways, 10 events) in one
 * chain. Per task: 5 catalog references (2 RACI, 1 system, 1 input, 1 output); exactly one in every
 * 100 points at an object that does not exist (1 % unresolved). Catalog objects also reference each
 * other (`unitRef`, `parentRef`, `ownerRef`); those are not part of the § 9.1 count. Attachments are
 * metadata only (no bytes: #93 owns them).
 *
 * Deterministic from `seed` (a 32-bit LCG, no `Math.random`): the same seed, the same document.
 */
import type { CatalogObject, ProcessDocument, ProjectDocument, ScenarioDocument } from '../../src/project/index.js';
import { compareCatalogObjects, withProcesses } from '../../src/project/index.js';

export type SyntheticOrgSize = 's' | 'l';

/** The counts of the § 9.1 table. */
export const SYNTHETIC_ORG = {
  s: { processes: 10, objects: { role: 60, unit: 12, system: 28, document: 100 }, attachments: 10 },
  l: { processes: 200, objects: { role: 1500, unit: 300, system: 700, document: 2500 }, attachments: 300 },
} as const;

export const LANES = 4;
export const TASKS = 50;
export const GATEWAYS = 10;
export const EVENTS = 10;
export const REFERENCES_PER_TASK = 5;

const pad = (n: number, width: number): string => String(n).padStart(width, '0');
const capital = (type: string): string => `${type[0]!.toUpperCase()}${type.slice(1)}`;

/** The id of the `n`th object of `type`: `role-000000000412`. */
export const syntheticId = (type: string, n: number): string => `${type}-${pad(n, 12)}`;
/** An id of `type` that no object has. */
export const ghostId = (type: string, n: number): string => `${type}-ghost${pad(n, 7)}`;

function lcg(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const SCENARIO = (name: string, replications: number): ScenarioDocument => ({
  version: 1,
  name,
  model: 'model.bpmn',
  run: { start: '2026-09-07T08:00:00Z', duration: 3600, warmup: 0, replications, seed: 42, baseTimeUnit: 'min' },
  elements: {},
});

/**
 * `synthetic-org-s` or `synthetic-org-l` of RM-01 § 9.1, generated from `seed`.
 */
export function syntheticOrg(size: SyntheticOrgSize, seed = 1): ProjectDocument {
  const spec = SYNTHETIC_ORG[size];
  const random = lcg(seed);
  const count = spec.objects;

  const catalog: CatalogObject[] = [];
  const object = (type: string, n: number, fields: Record<string, unknown>): void => {
    catalog.push({ type, id: syntheticId(type, n), name: `${capital(type)} ${pad(n, 4)}`, revision: 1, ...fields });
  };
  for (let n = 0; n < count.unit; n++) {
    // The first tenth are roots; every other unit hangs from an earlier one, so there is no cycle.
    const roots = Math.max(1, Math.floor(count.unit / 10));
    object('unit', n, n < roots ? {} : { parentRef: syntheticId('unit', random(n)) });
  }
  for (let n = 0; n < count.role; n++) object('role', n, { unitRef: syntheticId('unit', random(count.unit)) });
  for (let n = 0; n < count.system; n++) {
    object('system', n, { ownerRef: syntheticId('role', random(count.role)), url: `https://system-${pad(n, 4)}.example.test/` });
  }
  const attachmentEvery = Math.floor(count.document / spec.attachments);
  for (let n = 0; n < count.document; n++) {
    const fields: Record<string, unknown> = { ownerRef: syntheticId('role', random(count.role)) };
    if (n % attachmentEvery === 0 && n / attachmentEvery < spec.attachments) {
      const sha256 = Array.from({ length: 64 }, () => '0123456789abcdef'[random(16)]).join('');
      const bytes = size === 's' ? 100 * 1024 : 50 * 1024 + random(2 * 1024 * 1024 - 50 * 1024 + 1);
      fields['attachment'] = { file: `attachments/${sha256}.pdf`, name: `Document ${pad(n, 4)}.pdf`, mediaType: 'application/pdf', size: bytes, sha256 };
    }
    object('document', n, fields);
  }

  // One reference in every 100 is unresolved, at a random place inside its hundred.
  let reference = 0;
  let unresolvedAt = random(100);
  let ghosts = 0;
  const ref = (type: string): string => {
    const at = reference++;
    if (at % 100 === 0 && at > 0) unresolvedAt = at + random(100);
    if (at === unresolvedAt) return ghostId(type, ghosts++);
    return syntheticId(type, random(count[type as keyof typeof count]));
  };

  const processes = Array.from({ length: spec.processes }, (_, p): ProcessDocument => {
    const nodes: { id: string; xml: (incoming: string, outgoing: string) => string; lane: number }[] = [];
    nodes.push({ id: 'Start_1', lane: 0, xml: (_in, out) => `<bpmn:startEvent id="Start_1" name="Start">${out}</bpmn:startEvent>` });
    let task = 0;
    for (let block = 0; block < GATEWAYS; block++) {
      const lane = block % LANES;
      for (let t = 0; t < TASKS / GATEWAYS; t++) {
        const id = `Task_${pad(++task, 2)}`;
        const refs =
          `<lila:responsibility type="R" roleRef="${ref('role')}" /><lila:responsibility type="A" roleRef="${ref('role')}" />` +
          `<lila:systemRef ref="${ref('system')}" /><lila:input ref="${ref('document')}" /><lila:output ref="${ref('document')}" />`;
        nodes.push({ id, lane, xml: (inc, out) => `<bpmn:task id="${id}" name="Task ${pad(task, 2)}"><bpmn:extensionElements>${refs}</bpmn:extensionElements>${inc}${out}</bpmn:task>` });
      }
      const gateway = `Gateway_${pad(block + 1, 2)}`;
      nodes.push({ id: gateway, lane, xml: (inc, out) => `<bpmn:exclusiveGateway id="${gateway}">${inc}${out}</bpmn:exclusiveGateway>` });
      if (block < EVENTS - 2) {
        const event = `Event_${pad(block + 1, 2)}`;
        nodes.push({ id: event, lane, xml: (inc, out) => `<bpmn:intermediateThrowEvent id="${event}" name="Milestone ${block + 1}">${inc}${out}</bpmn:intermediateThrowEvent>` });
      }
    }
    nodes.push({ id: 'End_1', lane: LANES - 1, xml: (inc) => `<bpmn:endEvent id="End_1" name="End">${inc}</bpmn:endEvent>` });

    const flow = (i: number): string => `Flow_${pad(i, 2)}`;
    const body = nodes.map((node, i) =>
      node.xml(i === 0 ? '' : `<bpmn:incoming>${flow(i)}</bpmn:incoming>`, i === nodes.length - 1 ? '' : `<bpmn:outgoing>${flow(i + 1)}</bpmn:outgoing>`),
    );
    const flows = nodes.slice(1).map((node, i) => `<bpmn:sequenceFlow id="${flow(i + 1)}" sourceRef="${nodes[i]!.id}" targetRef="${node.id}" />`);
    const lanes = Array.from({ length: LANES }, (_, l) =>
      `<bpmn:lane id="Lane_${l + 1}" name="Lane ${l + 1}">${nodes.filter((n) => n.lane === l).map((n) => `<bpmn:flowNodeRef>${n.id}</bpmn:flowNodeRef>`).join('')}</bpmn:lane>`,
    );
    const bpmnId = `Process_${pad(p, 3)}`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_${pad(p, 3)}" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" name="Process ${pad(p, 3)}" processRef="${bpmnId}" /></bpmn:collaboration>
  <bpmn:process id="${bpmnId}" name="Process ${pad(p, 3)}" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">${lanes.join('')}</bpmn:laneSet>
${[...body, ...flows].map((line) => `    ${line}`).join('\n')}
  </bpmn:process>
</bpmn:definitions>
`;
    return {
      id: syntheticId('process', p),
      slug: `process-${pad(p, 3)}`,
      name: `Process ${pad(p, 3)}`,
      model: { id: bpmnId, name: 'model.bpmn', xml, revision: 1 },
      scenarios: { 'as-is.scenario.json': SCENARIO('AS-IS', 3), 'to-be.scenario.json': SCENARIO('TO-BE', 5) },
      scenarioRevisions: { 'as-is.scenario.json': 1, 'to-be.scenario.json': 1 },
      runs: [],
    };
  });

  const base: ProjectDocument = {
    version: 1,
    id: `00000000-0000-4000-8000-${pad(seed >>> 0, 12)}`,
    name: `Synthetic org ${size}`,
    formatVersion: 3,
    catalog: catalog.sort(compareCatalogObjects),
    model: processes[0]!.model,
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
  };
  return withProcesses(base, processes);
}
