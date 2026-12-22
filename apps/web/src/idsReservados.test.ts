/** #762: ids bpmn-js cannot draw are refused by name before the import. */
import { expect, it } from 'vitest';
import { exigirIdsDibujables } from './modelerXml';

it('refuses drawn elements named like Object.prototype members, and only those', () => {
  const xml = (body: string): string => `<bpmn:definitions>${body}</bpmn:definitions>`;
  expect(() => exigirIdsDibujables(xml('<bpmn:task name="A" id="constructor" /><bpmn:process id=\'toString\'>')))
    .toThrow(/toString|constructor/);
  expect(() => exigirIdsDibujables(xml('<bpmn:task id="__proto__" />'))).toThrow('__proto__');
  expect(() => exigirIdsDibujables(xml('<lila:attributeDefinition id="constructor" /><bpmndi:BPMNShape id="valueOf" /><bpmn:task id="prototype" name="constructor" />'))).not.toThrow();
});
