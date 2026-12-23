/**
 * White space around a reference id (#1316): a file another tool reformatted reads as the file it
 * was, in the one reader every consumer uses.
 */
import { describe, expect, test } from 'vitest';

import { annotateElement, compareModels, parseBpmn, roundTripXml, sanitizeXmlIds } from '../src/bpmn/index.js';
import { editBpmn } from '../src/bpmn/edit.js';
import { BpmnModdle } from '../src/bpmn/moddle.js';

/** `{{id}}` is a reference written as text, `[[id]]` one written as an attribute. */
const template = (task = 'Task_1') => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:v="urn:v" id="D" targetNamespace="x">
  <bpmn:process id="P" isExecutable="true">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="L" name="  A  ">
        <bpmn:flowNodeRef>{{S}}</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>{{${task}}}</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>{{E}}</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="S"><bpmn:outgoing>{{F1}}</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="${task}" name=" ${task} " default="[[F2]]">
      <bpmn:documentation>  ${task}
  </bpmn:documentation>
      <bpmn:extensionElements><v:x a=" ${task} "> ${task} </v:x></bpmn:extensionElements>
      <bpmn:incoming>{{F1}}</bpmn:incoming><bpmn:outgoing>{{F2}}</bpmn:outgoing>
      <bpmn:property id="Prop" />
      <bpmn:dataInputAssociation id="DIA"><bpmn:sourceRef>{{DORef}}</bpmn:sourceRef><bpmn:targetRef>{{Prop}}</bpmn:targetRef></bpmn:dataInputAssociation>
    </bpmn:task>
    <bpmn:endEvent id="E"><bpmn:incoming>{{F2}}</bpmn:incoming></bpmn:endEvent>
    <bpmn:dataObject id="DO" />
    <bpmn:dataObjectReference id="DORef" dataObjectRef="[[DO]]" />
    <bpmn:sequenceFlow id="F1" sourceRef="[[S]]" targetRef="[[${task}]]" />
    <bpmn:sequenceFlow id="F2" sourceRef="[[${task}]]" targetRef="[[E]]" />
  </bpmn:process>
</bpmn:definitions>`;

const fill = (text: (id: string) => string, attribute: (id: string) => string, task?: string) =>
  template(task)
    .replace(/\{\{(\w+)\}\}/g, (_, id: string) => text(id))
    .replace(/\[\[(\w+)\]\]/g, (_, id: string) => attribute(id));
const same = (id: string) => id;

const TEXT: Record<string, (id: string) => string> = {
  spaces: (id) => `  ${id}  `,
  tab: (id) => `\t${id}\t`,
  'line break': (id) => `\n  ${id}\n  `,
  crlf: (id) => `\r\n  ${id}\r\n`,
  'character references': (id) => `&#10;&#x9;${id}&#13;&#32;`,
  comments: (id) => ` <!-- a --> ${id} <!-- b --> `,
  CDATA: (id) => `\n <![CDATA[ ${id} ]]>\n `,
};

const read = async (xml: string) => {
  const parsed = await parseBpmn(xml);
  return { ir: parsed.ir, lanes: parsed.nodeLanes, written: await roundTripXml(xml) };
};

describe('white space around a reference id (#1316)', () => {
  test.each(Object.keys(TEXT))('%s: reads and writes back as without them', async (name) => {
    const clean = await read(fill(same, same));
    expect(clean.lanes).toEqual({ S: 'L', Task_1: 'L', E: 'L' });
    expect(clean.ir.source.warnings).toEqual([]);
    expect(await read(fill(TEXT[name]!, same))).toEqual(clean);
  });

  test.each(Object.keys(TEXT).slice(0, 5))('%s in an attribute', async (name) => {
    expect(await read(fill(same, TEXT[name]!))).toEqual(await read(fill(same, same)));
  });

  test('free text and the content of other tools keep theirs', async () => {
    const written = await roundTripXml(fill(TEXT['line break']!, TEXT.spaces!));
    expect(written).toContain('<bpmn:documentation>  Task_1\n  </bpmn:documentation>');
    expect(written).toContain('<v:x a=" Task_1 "> Task_1 </v:x>');
    expect(written).toContain('name=" Task_1 "');
  });

  test('a writer that keeps the rest of the file, and the comparison, see the references', async () => {
    const clean = fill(same, same);
    const padded = fill(TEXT.crlf!, TEXT.spaces!);
    const note = { documentation: 'n' };
    expect(await annotateElement(padded, 'E', note)).toBe(await annotateElement(clean, 'E', note));
    const edit = [{ op: 'rename', id: 'E', name: 'Done' }];
    expect((await editBpmn(padded, edit, { layout: false })).xml).toBe((await editBpmn(clean, edit, { layout: false })).xml);
    expect(await compareModels(clean, padded)).toEqual(await compareModels(clean, clean));
  });

  test('an id that does not exist is still named, without the white space', async () => {
    const { warnings } = await BpmnModdle().fromXML(fill((id) => (id === 'E' ? '  Nope  ' : id), same));
    expect(warnings.map((w) => w.message)).toEqual(['unresolved reference <Nope>']);
  });

  test('an empty element is the unresolved reference it was', async () => {
    const xml = fill((id) => (id === 'E' ? '   ' : id), same);
    expect((await BpmnModdle().fromXML(xml)).warnings.map((w) => w.message)).toEqual(['unresolved reference <undefined>']);
  });

  test('padded references to an id that is rewritten for the reader', async () => {
    const { ir, nodeLanes } = await parseBpmn(fill(TEXT['line break']!, TEXT.spaces!, '9Task'));
    expect(nodeLanes).toEqual({ S: 'L', _9Task: 'L', E: 'L' });
    expect(Object.keys(ir.flows)).toEqual(['F1', 'F2']);
    expect(ir.source.warnings).toEqual([]);
    const { xml } = sanitizeXmlIds(fill(TEXT.spaces!, TEXT.spaces!, '9Task'));
    expect(xml).toContain('<bpmn:documentation>  9Task\n  </bpmn:documentation>');
    expect(xml).toContain('<v:x a=" 9Task "> 9Task </v:x>');
  });

  test.each(['', '  '])('id="%s" is one notice, and no other text or attribute changes', async (id) => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x">
  <bpmn:process id="P" isExecutable="true">
    <bpmn:startEvent id="S" name="">  <bpmn:outgoing>F</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="${id}" name="x"></bpmn:task>
    <bpmn:endEvent id="E"><bpmn:incoming>F</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="E" />
  </bpmn:process>
</bpmn:definitions>`;
    const sanitized = sanitizeXmlIds(xml);
    const [stand] = [...sanitized.sanitizedToOriginal.keys()];
    expect(sanitized.xml).toBe(xml.replace(`<bpmn:task id="${id}"`, `<bpmn:task id="${stand}"`));
    const { ir } = await parseBpmn(xml);
    expect(ir.source.warnings).toEqual([{ message: `empty ID read as <${stand}>`, elementId: stand }]);
    expect(ir.source.originalIds[stand!]).toBe(id);
  });
});
