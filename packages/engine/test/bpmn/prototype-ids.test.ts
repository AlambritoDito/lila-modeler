/** #762: ids named like `Object.prototype` members, from the reader to the results. */

import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { parseBpmn } from '../../src/bpmn/parse.js';
import { autoLayout } from '../../src/bpmn/layout.js';
import { editBpmn } from '../../src/bpmn/edit.js';
import { validateBpmnXml } from '../../src/bpmn/validate-report.js';
import { simulate } from '../../src/index.js';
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
