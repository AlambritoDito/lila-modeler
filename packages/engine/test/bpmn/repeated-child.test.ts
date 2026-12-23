/** The reader keeps the last of a child the format allows once; a write refuses to lose the other (#1417). */
import { describe, expect, it } from 'vitest';
import { annotateElement } from '../../src/bpmn/annotate.js';
import { drawMissingDiagram, editBpmn } from '../../src/bpmn/edit.js';
import { roundTripXml } from '../../src/bpmn/parse.js';

const file = (flow: string, more = '', root = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:o="urn:o" ${root} id="D" targetNamespace="urn:t">
  <bpmn:process id="P">
    <bpmn:task id="T"/><bpmn:task id="W"/>${more}
    <bpmn:sequenceFlow id="F" sourceRef="T" targetRef="W">${flow}</bpmn:sequenceFlow>
  </bpmn:process>
</bpmn:definitions>
`;
const condition = '<bpmn:conditionExpression>x</bpmn:conditionExpression>';
const annotate = (xml: string): Promise<string> => annotateElement(xml, 'W', { documentation: 'd' });

const LOST: readonly (readonly [string, string, string])[] = [
  ['two conditions', 'bpmn:conditionExpression', file(condition + condition)],
  ['a first one with only an attribute of another tool', 'bpmn:conditionExpression', file('<bpmn:conditionExpression o:p="false" />' + condition)],
  [
    'two loop characteristics under two names',
    'bpmn:standardLoopCharacteristics',
    file('', '<bpmn:task id="L"><bpmn:multiInstanceLoopCharacteristics id="M"/><bpmn:standardLoopCharacteristics/></bpmn:task>'),
  ],
  // A `script=` the writer turns into an element made up, in the count, for the one dropped.
  ['with a script written as an attribute', 'bpmn:conditionExpression', file(condition + condition, '<bpmn:scriptTask id="S" script="z"/>', 'xmlns="urn:u" xmlns:u="urn:u"')],
];

describe('a child that stands twice where the format allows one', () => {
  it.each(LOST)('is refused by every kind of write: %s', async (_case, name, xml) => {
    const refusal = `"${name}" would be lost`;
    await expect(annotate(xml)).rejects.toMatchObject({ message: expect.stringContaining(name) });
    await expect(editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }])).rejects.toThrow(refusal);
    await expect(roundTripXml(xml)).rejects.toMatchObject({ message: expect.stringContaining(name) });
    await expect(drawMissingDiagram(xml)).resolves.toMatchObject({ gap: { kind: 'unwritable' } });
  });

  it.each([
    ['one in each of two flows', file(condition, `<bpmn:sequenceFlow id="G" sourceRef="W" targetRef="T">${condition}</bpmn:sequenceFlow>`)],
    ['a first one with nothing in it', file('<bpmn:conditionExpression/><bpmn:conditionExpression></bpmn:conditionExpression>' + condition)],
    ['two documentations, which the format allows', file('<bpmn:documentation>a</bpmn:documentation><bpmn:documentation>b</bpmn:documentation>')],
    ["in another tool's content", file(`<bpmn:extensionElements><o:x>${condition}${condition}</o:x></bpmn:extensionElements>`)],
  ])('is not: %s', async (_case, xml) => {
    await expect(annotate(xml)).resolves.toContain('<bpmn:documentation>d</bpmn:documentation>');
  });
});
