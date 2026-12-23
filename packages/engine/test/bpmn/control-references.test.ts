/** A tab or carriage return written as a reference is one after a write too (#1417). */
import { describe, expect, it } from 'vitest';
import { annotateElement, writeAttributeDefinitions } from '../../src/bpmn/annotate.js';
import { annotateElements } from '../../src/bpmn/annotate-batch.js';
import { drawMissingDiagram, editBpmn } from '../../src/bpmn/edit.js';
import { roundTripXml } from '../../src/bpmn/parse.js';

const file = (task: string, inner = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:o="urn:o" id="D" targetNamespace="urn:t">
  <bpmn:process id="P">
    <bpmn:startEvent id="S"><bpmn:outgoing>F</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="T" ${task}>${inner}<bpmn:incoming>F</bpmn:incoming></bpmn:task>
    <bpmn:task id="W"/>
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="T"/>
  </bpmn:process>
</bpmn:definitions>
`;

const WRITES: readonly (readonly [string, (xml: string) => Promise<string>])[] = [
  ['annotate', (xml) => annotateElement(xml, 'W', { documentation: 'd' })],
  ['batch', async (xml) => (await annotateElements(xml, [{ elementId: 'W', name: 'R' }])).xml],
  ['attribute definitions', (xml) => writeAttributeDefinitions(xml, [{ id: 'z', name: 'Z', type: 'text', appliesTo: ['task'] }])],
  ['edit', async (xml) => (await editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }])).xml],
  ['edit without layout', async (xml) => (await editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }], { layout: false })).xml],
  ['re-serialisation', roundTripXml],
  ['drawing', async (xml) => (await drawMissingDiagram(xml)).xml!],
];

describe.each(WRITES)('%s', (_name, write) => {
  it('keeps the references in attributes of BPMN, Lila and another tool, and in text', async () => {
    const out = await write(
      file(
        'name="a&#9;b&#13;c&#xD;&#xA;d&#x09;&#60;"',
        '<bpmn:documentation>x&#13;\ny &amp; z&#xD;</bpmn:documentation><bpmn:extensionElements><o:thing k="&#9;" o:j="1&#13;2"><o:text>p&#13;q<![CDATA[&#9;<]]></o:text></o:thing><lila:versionTag value="m&#9;n"/></bpmn:extensionElements>',
      ),
    );
    // The writer's own `&#10;` for a line feed and its escapes, the references as the file spells them.
    expect(out).toContain('name="a&#9;b&#13;c&#xD;&#10;d&#x09;&#60;"');
    expect(out).toContain('>x&#13;\ny &amp; z&#xD;</bpmn:documentation>');
    expect(out).toContain('k="&#9;"');
    expect(out).toContain('j="1&#13;2"');
    // Another tool's text is written from the model (escaped) or as the file had it (CDATA).
    expect(out).toMatch(/>p&#13;q(&amp;#9;&lt;|<!\[CDATA\[&#9;<\]\]>)<\/o:text>/);
    expect(out).toContain('value="m&#9;n"');
  });

  it('leaves literal tabs and line breaks as the writer has them', async () => {
    const out = await write(file('name="a\tb\r\nc"', '<bpmn:documentation>x\r\ny\tz</bpmn:documentation>'));
    expect(out).toContain('name="a\tb\r&#10;c"');
    expect(out).toContain('>x\r\ny\tz</bpmn:documentation>');
  });

  it('turns only the references of a value that has both kinds', async () => {
    await expect(write(file('name="a\tb&#9;c"'))).resolves.toContain('name="a\tb&#9;c"');
  });
});
