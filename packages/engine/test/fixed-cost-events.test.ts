/**
 * #709 — `fixedCost` on a node with no log row (event, gateway, boundary event) is charged once per
 * token that passes (`docs/SEMANTICS.md` § 13, R-COST-1, R-COST-4).
 */
import { describe, expect, test } from 'vitest';

import { parseBpmn } from '../src/bpmn/parse.js';
import { validate } from '../src/bpmn/validate.js';
import type { ProcessIR } from '../src/core/ir.js';
import type { RunResult } from '../src/core/result.js';
import type { SimScenario } from '../src/core/sim.js';
import { simulate } from '../src/index.js';
import { ScenarioSchema, scenarioErrors, validateScenario } from '../src/scenario.js';

const flow = (from: string, to: string): string =>
  `<bpmn:sequenceFlow id="F_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`;

/**
 * Start → AND(Split: Work with a non-interrupting timer to End_Late, Skip) → Join → XOR → End.
 * Work is the only node with log rows.
 */
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:lila:test">
  <bpmn:process id="P" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:parallelGateway id="Split" />
    <bpmn:task id="Work" />
    <bpmn:intermediateThrowEvent id="Skip" />
    <bpmn:parallelGateway id="Join" />
    <bpmn:exclusiveGateway id="Choose" />
    <bpmn:endEvent id="End" />
    <bpmn:boundaryEvent id="Late" attachedToRef="Work" cancelActivity="false">
      <bpmn:timerEventDefinition id="Def_Late" />
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="End_Late" />
    ${[['Start', 'Split'], ['Split', 'Work'], ['Split', 'Skip'], ['Work', 'Join'], ['Skip', 'Join'],
      ['Join', 'Choose'], ['Choose', 'End'], ['Late', 'End_Late']].map(([a, b]) => flow(a!, b!)).join('\n    ')}
  </bpmn:process>
</bpmn:definitions>`;

const FEES = { Start: 1, Split: 2, Skip: 3, Join: 4, Choose: 5, End: 6, Late: 7, End_Late: 8 };

const scenario = (fees: Record<string, number>, warmup = 0) => ({
  version: 1,
  name: 'Fees',
  model: 'model.bpmn',
  run: { start: '2026-09-07T08:00:00-06:00', seed: 3, ...(warmup === 0 ? {} : { warmup }) },
  elements: {
    Start: { interTriggerTimer: { type: 'constant', value: 100 }, triggerCount: 4, fixedCost: fees.Start },
    Work: { processingTime: { type: 'constant', value: 30 }, fixedCost: 10 },
    Late: { processingTime: { type: 'constant', value: 5 }, fixedCost: fees.Late },
    ...Object.fromEntries(
      ['Split', 'Skip', 'Join', 'Choose', 'End', 'End_Late'].map((id) => [id, { fixedCost: fees[id] }]),
    ),
  },
});

async function irOf(): Promise<ProcessIR> {
  const { ir, unsupported } = await parseBpmn(XML);
  expect(validate(ir, { unsupported }).errors).toEqual([]);
  return ir;
}

function run(ir: ProcessIR, raw: unknown): RunResult {
  const parsed = ScenarioSchema.parse(raw);
  expect(scenarioErrors(validateScenario(parsed, ir))).toEqual([]);
  return simulate(ir, parsed as unknown as SimScenario);
}

const PER_CASE = 10 + Object.values(FEES).reduce((a, b) => a + b, 0);

describe('R-COST-1 — fixedCost on events and gateways', () => {
  test('every node charges its fee once per pass, and element, case and total agree', async () => {
    const result = run(await irOf(), scenario(FEES));
    for (const [id, fee] of Object.entries(FEES)) {
      // The AND join fires once per case, not once per arriving token.
      expect(result.elements[id]!.completed, id).toBe(4);
      expect(result.elements[id]!.fixedCostTotal, id).toBe(4 * fee);
    }
    expect(result.elements.Work!.fixedCostTotal).toBe(40);
    expect(result.process.costPerCase).toBe(PER_CASE);
    expect(result.process.totalCost).toBe(4 * PER_CASE);
    // The log keeps activity rows only.
    expect(result.log!.map((row) => row.elementId)).toEqual(['Work', 'Work', 'Work', 'Work']);
  });

  test('cases born in the warm-up charge nothing', async () => {
    const result = run(await irOf(), scenario(FEES, 150));
    expect(result.process.completed).toBe(2);
    expect(result.process.totalCost).toBe(2 * PER_CASE);
    expect(result.elements.Skip!.fixedCostTotal).toBe(6);
  });

  test('a zero fee gives the same bytes as no fee', async () => {
    const ir = await irOf();
    const zero = Object.fromEntries(Object.keys(FEES).map((id) => [id, 0]));
    const none = scenario(zero);
    for (const element of Object.values(none.elements)) if (element.fixedCost === 0) delete element.fixedCost;
    expect(JSON.stringify(run(ir, scenario(zero)))).toBe(JSON.stringify(run(ir, none)));
  });
});
