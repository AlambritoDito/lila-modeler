/** #762: ids named like `Object.prototype` members, from the reader to the results. */

import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { parseBpmn } from '../../src/bpmn/parse.js';
import { autoLayout } from '../../src/bpmn/layout.js';
import { editBpmn } from '../../src/bpmn/edit.js';
import { validateBpmnXml } from '../../src/bpmn/validate-report.js';
import { simulate } from '../../src/index.js';
import { readAnnotations, readTextNotes } from '../../src/bpmn/annotate.js';
import { buildProcessDocument, raciMatrix } from '../../src/process-document.js';
import { parseScenario, validateScenario } from '../../src/scenario.js';
import { messages } from '../../src/messages/index.js';

const example = new URL('../../../../examples/pedido/', import.meta.url);
const XML = readFileSync(new URL('model.bpmn', example), 'utf8');
const SCENARIO = readFileSync(new URL('as-is.scenario.json', example), 'utf8');
const NAMES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty'];
const TARGETS = ['Process_Restaurante', 'StartEvent_Pedido', 'Task_TomarPedido', 'Flow_Start_TomarPedido', 'Gateway_ANDFork', 'Gateway_Aprobacion', 'Flow_Rechazado', 'EndEvent_Entregado', 'Participant_Restaurante'];
const rename = (text: string, from: string, to: string): string => text.replace(new RegExp(`(?<=[">])${from}(?=["<])`, 'g'), to);

async function run(xml: string, scenarioText: string) {
  const { ir } = await parseBpmn(xml);
  const scenario = JSON.parse(scenarioText) as { run: { duration: number; replications: number } };
  scenario.run = { ...scenario.run, duration: 40_000, replications: 1 };
  const result = simulate(ir, scenario as never);
  // Draws come from a stream per element id (R-DET-2), so a renamed model is compared by shape.
  return { ir, keys: [result.elements, result.flows, result.resources].flatMap((record) => Object.keys(record)), completed: result.process.completed };
}

describe('ids named like Object.prototype members (#762)', () => {
  test.each(TARGETS)('%s renamed to each of them reads, simulates and lays out as before', async (target) => {
    const base = await run(XML, SCENARIO);
    for (const name of NAMES) {
      const xml = rename(XML, target, name);
      expect((await validateBpmnXml(xml)).errors, name).toEqual([]);
      const renamed = await run(xml, SCENARIO.replaceAll(`"${target}":`, `"${name}":`));
      expect(renamed.ir.source.warnings, name).toEqual([]);
      expect(renamed.keys.map((key) => (key === name ? target : key)), name).toEqual(base.keys);
      expect(renamed.completed, name).toBeGreaterThan(0);
      const laidOut = await autoLayout(xml);
      expect(laidOut.replaceAll(name, target), name).toBe(await autoLayout(XML));
      await editBpmn(xml, [{ op: 'rename', id: target === 'Task_TomarPedido' ? name : 'Task_TomarPedido', name: 'Z' }]);
    }
    expect(({} as Record<string, unknown>)['name']).toBeUndefined();
  });

  test('__proto__ is refused by name, in the caller’s language', async () => {
    const xml = rename(XML, 'Task_TomarPedido', '__proto__');
    for (const locale of ['en', 'es'] as const) {
      const { errors } = await validateBpmnXml(xml, { locale });
      expect(errors.map((e) => e.message).join('\n')).toContain('reserved ID <__proto__>');
      await expect(editBpmn(xml, [{ op: 'rename', id: 'Task_Revisar', name: 'Z' }], { locale })).rejects.toThrow(
        messages(locale).cli.lossReservedId('__proto__', 'bpmn:task', 27),
      );
    }
  });
});

/** Every kind of element a model keys by id, with notes, RACI, nested lanes and a sub-process. */
const FULL = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila.example/bpmn/1.0" id="Defs" targetNamespace="x">
  <bpmn:collaboration id="Collab"><bpmn:participant id="Pool" name="Desk" processRef="Proc" /></bpmn:collaboration>
  <bpmn:process id="Proc">
    <bpmn:laneSet id="LS"><bpmn:lane id="Lane_Top" name="Front"><bpmn:childLaneSet id="LS2"><bpmn:lane id="Lane_Sub" name="Night">
      <bpmn:flowNodeRef>Start</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_A</bpmn:flowNodeRef><bpmn:flowNodeRef>Sub</bpmn:flowNodeRef><bpmn:flowNodeRef>End</bpmn:flowNodeRef>
    </bpmn:lane></bpmn:childLaneSet></bpmn:lane></bpmn:laneSet>
    <bpmn:startEvent id="Start"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Task_A" name="Check"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
    <bpmn:subProcess id="Sub" name="Pack"><bpmn:incoming>F2</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing>
      <bpmn:startEvent id="In_Start"><bpmn:outgoing>G1</bpmn:outgoing></bpmn:startEvent>
      <bpmn:task id="In_Task" name="Wrap"><bpmn:incoming>G1</bpmn:incoming><bpmn:outgoing>G2</bpmn:outgoing></bpmn:task>
      <bpmn:endEvent id="In_End"><bpmn:incoming>G2</bpmn:incoming></bpmn:endEvent>
      <bpmn:sequenceFlow id="G1" sourceRef="In_Start" targetRef="In_Task" /><bpmn:sequenceFlow id="G2" sourceRef="In_Task" targetRef="In_End" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="Edge" attachedToRef="Sub"><bpmn:outgoing>F4</bpmn:outgoing><bpmn:timerEventDefinition id="TD" /></bpmn:boundaryEvent>
    <bpmn:endEvent id="End"><bpmn:incoming>F3</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="Late"><bpmn:incoming>F4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_A" /><bpmn:sequenceFlow id="F2" sourceRef="Task_A" targetRef="Sub" />
    <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="End" /><bpmn:sequenceFlow id="F4" sourceRef="Edge" targetRef="Late" />
    <bpmn:textAnnotation id="Note"><bpmn:text>Mind the queue</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="Assoc" sourceRef="Task_A" targetRef="Note" />
  </bpmn:process>
</bpmn:definitions>`;
const ELEMENTS = ['Proc', 'Pool', 'Collab', 'Lane_Top', 'Lane_Sub', 'Start', 'Task_A', 'Sub', 'In_Task', 'Edge', 'End', 'F1', 'F4', 'G1', 'Note'];
const DEFAULTS = { version: 1, name: 's', model: 'm.bpmn', run: { start: '2026-01-05T00:00:00Z', duration: 3600, replications: 1, baseTimeUnit: 's', seed: 1 } };
const WITH = { Start: { interTriggerTimer: { type: 'constant', value: 60 } }, Task_A: { processingTime: { type: 'constant', value: 5 } }, In_Task: { processingTime: { type: 'constant', value: 5 } }, Edge: { processingTime: { type: 'constant', value: 600 } } };

/** Everything derived from the model, as text; `configured: false` leaves `target` without parameters. */
async function surfaces(xml: string, scenarioElements: Record<string, unknown>) {
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml);
  const input = { ir, annotations: await readAnnotations(xml), textNotes: await readTextNotes(xml), subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: 't', date: '2026-01-01' };
  const parsed = parseScenario({ ...DEFAULTS, elements: scenarioElements });
  if (!parsed.success) throw new Error(parsed.error.message);
  const result = simulate(ir, parsed.data as never);
  return JSON.stringify({
    matrix: raciMatrix(input),
    document: buildProcessDocument({ ...input, scenario: parsed.data as never, result }).blocks,
    problems: validateScenario(parsed.data, ir).map((p) => p.code).sort(),
    // Draws follow the element id (R-DET-2), so of the run only the shape is compared.
    result: [result.elements, result.flows],
  }, (_key, value: unknown) => (typeof value === 'number' ? 0 : typeof value === 'function' ? 'INHERITED' : value));
}
const sorted = (text: string): unknown => JSON.parse(text);

describe('every surface derived from a model (#762)', () => {
  test.each(ELEMENTS)('%s named like an Object.prototype member gives what it gave', async (target) => {
    const annotated = FULL.replace('<bpmn:task id="Task_A" name="Check">', '<bpmn:task id="Task_A" name="Check"><bpmn:documentation>Look</bpmn:documentation>');
    for (const elements of [WITH, Object.fromEntries(Object.entries(WITH).filter(([id]) => id !== target))]) {
      const base = sorted(await surfaces(annotated, elements));
      for (const name of NAMES) {
        const entries = Object.fromEntries(Object.entries(elements).map(([id, value]) => [id === target ? name : id, value]));
        const got = await surfaces(rename(annotated, target, name), entries);
        expect(got).not.toContain('INHERITED');
        expect(got).not.toContain('[native code]');
        expect(sorted(got.replaceAll(name, target)), name).toEqual(base);
      }
    }
  });
});
