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
  // References written as elements, each read into one property.
  ...(
    [
      ['targetRef', '<bpmn:task id="X"><bpmn:dataInputAssociation><bpmn:targetRef>d1</bpmn:targetRef><bpmn:targetRef>d2</bpmn:targetRef></bpmn:dataInputAssociation></bpmn:task>'],
      ['resourceRef', '<bpmn:userTask id="X"><bpmn:potentialOwner><bpmn:resourceRef>R1</bpmn:resourceRef><bpmn:resourceRef>R2</bpmn:resourceRef></bpmn:potentialOwner></bpmn:userTask>'],
      ['operationRef', '<bpmn:endEvent id="X"><bpmn:messageEventDefinition><bpmn:operationRef>o1</bpmn:operationRef><bpmn:operationRef>o2</bpmn:operationRef></bpmn:messageEventDefinition></bpmn:endEvent>'],
      ['loopDataInputRef', '<bpmn:task id="X"><bpmn:multiInstanceLoopCharacteristics><bpmn:loopDataInputRef>d1</bpmn:loopDataInputRef><bpmn:loopDataInputRef>d2</bpmn:loopDataInputRef></bpmn:multiInstanceLoopCharacteristics></bpmn:task>'],
      ['loopDataOutputRef', '<bpmn:task id="X"><bpmn:multiInstanceLoopCharacteristics><bpmn:loopDataOutputRef>d1</bpmn:loopDataOutputRef><bpmn:loopDataOutputRef>d2</bpmn:loopDataOutputRef></bpmn:multiInstanceLoopCharacteristics></bpmn:task>'],
      ['target', '<bpmn:intermediateThrowEvent id="X"><bpmn:linkEventDefinition name="l"><bpmn:target>l1</bpmn:target><bpmn:target>l2</bpmn:target></bpmn:linkEventDefinition></bpmn:intermediateThrowEvent>'],
      ['inputSet', '<bpmn:endEvent id="X"><bpmn:inputSet id="s1"/><bpmn:inputSet id="s2"/></bpmn:endEvent>'],
      ['outputSet', '<bpmn:startEvent id="X"><bpmn:outputSet id="s1"/><bpmn:outputSet id="s2"/></bpmn:startEvent>'],
    ] as const
  ).map(([name, element]) => [`two ${name}`, `bpmn:${name}`, file('', element)] as const),
  [
    'two inMessageRef of an operation',
    'bpmn:inMessageRef',
    file('').replace('<bpmn:process', '<bpmn:interface id="I" name="i"><bpmn:operation id="Op" name="o"><bpmn:inMessageRef>m1</bpmn:inMessageRef><bpmn:inMessageRef>m2</bpmn:inMessageRef></bpmn:operation></bpmn:interface><bpmn:process'),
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
    // Not drawn: a file with references that lead nowhere is not drawn for that already.
    await expect(drawMissingDiagram(xml)).resolves.not.toHaveProperty('xml');
  });

  it.each([
    ['one in each of two flows', file(condition, `<bpmn:sequenceFlow id="G" sourceRef="W" targetRef="T">${condition}</bpmn:sequenceFlow>`)],
    ['a first one with nothing in it', file('<bpmn:conditionExpression/><bpmn:conditionExpression></bpmn:conditionExpression>' + condition)],
    ['two sources of an association and two sets of a specification, which the format allows', file('', '<bpmn:task id="X"><bpmn:ioSpecification><bpmn:inputSet id="s1"/><bpmn:inputSet id="s2"/><bpmn:outputSet id="s3"/></bpmn:ioSpecification><bpmn:dataInputAssociation><bpmn:sourceRef>d1</bpmn:sourceRef><bpmn:sourceRef>d2</bpmn:sourceRef><bpmn:targetRef>d3</bpmn:targetRef></bpmn:dataInputAssociation></bpmn:task>')],
    [
      'two conversation associations, which the format allows and the reader takes one of',
      file('').replace('<bpmn:process', '<bpmn:collaboration id="C"><bpmn:conversationAssociation id="A1"/><bpmn:conversationAssociation id="A2"/></bpmn:collaboration><bpmn:process'),
    ],
    ['two documentations, which the format allows', file('<bpmn:documentation>a</bpmn:documentation><bpmn:documentation>b</bpmn:documentation>')],
    ["in another tool's content", file(`<bpmn:extensionElements><o:x>${condition}${condition}</o:x></bpmn:extensionElements>`)],
  ])('is not: %s', async (_case, xml) => {
    await expect(annotate(xml)).resolves.toContain('<bpmn:documentation>d</bpmn:documentation>');
  });
});
