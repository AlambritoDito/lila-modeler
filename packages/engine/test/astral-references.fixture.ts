/** One model, with each character above U+FFFF written directly or as a reference (#1444). */
export type Spell = (character: string) => string;

export const literal: Spell = (character) => character;
/** Decimal, hexadecimal and hexadecimal with leading zeros, by turns. */
export function references(): Spell {
  let turn = 0;
  return (character) => {
    const code = character.codePointAt(0)!;
    return [`&#${code};`, `&#x${code.toString(16).toUpperCase()};`, `&#x000${code.toString(16)};`][turn++ % 3]!;
  };
}

const shape = (id: string, x: number): string =>
  `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="80" width="100" height="80"/></bpmndi:BPMNShape>`;

export function model(c: Spell): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:v="urn:vendor" id="Definitions_1" targetNamespace="urn:t">
  <bpmn:collaboration id="Collab"><bpmn:participant id="Pool" name="Pool ${c('🏊')}" processRef="P"/></bpmn:collaboration>
  <bpmn:process id="P" name="Orders ${c('📦')}" isExecutable="true" v:note="${c('𠀀')} &#233;">
    <bpmn:laneSet id="LS"><bpmn:lane id="Lane" name="Sales ${c('💰')}"><bpmn:flowNodeRef>S</bpmn:flowNodeRef><bpmn:flowNodeRef>T</bpmn:flowNodeRef><bpmn:flowNodeRef>G</bpmn:flowNodeRef><bpmn:flowNodeRef>E</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
    <bpmn:startEvent id="S" name="Start ${c('😀')}"/>
    <bpmn:task id="T" name="Ship ${c('😀')}${c('🚀')}"><bpmn:documentation>Docs ${c('📦')} &amp;#x1F600;<![CDATA[ &#x1F600; ]]></bpmn:documentation><bpmn:extensionElements><lila:documentRef ref="Manual ${c('📘')}"/><lila:attributeValue ref="priority" value="high ${c('🔥')}"/><v:tag key="${c('😀')}">text ${c('😀')}</v:tag></bpmn:extensionElements></bpmn:task>
    <bpmn:exclusiveGateway id="G" name="Ok ${c('❓')}?" default="F3"/>
    <bpmn:endEvent id="E" name="End"/>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T"/>
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="G"/>
    <bpmn:sequenceFlow id="F3" name="yes ${c('👍')}" sourceRef="G" targetRef="E"/>
    <bpmn:sequenceFlow id="F4" name="no ${c('👎')}" sourceRef="G" targetRef="E"><bpmn:conditionExpression>x = "${c('😀')}"</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:textAnnotation id="Note"><bpmn:text>Note ${c('📝')}</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="A" sourceRef="T" targetRef="Note"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Collab">${shape('S', 0)}${shape('T', 150)}${shape('G', 300)}${shape('E', 450)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}
