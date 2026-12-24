/** A tab or carriage return written as a reference is one after a write too (#1417). */
import { describe, expect, it } from 'vitest';
import { annotateElement, writeAttributeDefinitions } from '../../src/bpmn/annotate.js';
import { annotateElements } from '../../src/bpmn/annotate-batch.js';
import { drawMissingDiagram, editBpmn } from '../../src/bpmn/edit.js';
import { roundTripXml } from '../../src/bpmn/parse.js';
import { readLossless } from '../../src/bpmn/preserve.js';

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

  it('never turns a literal one of the same text, here or on another element', async () => {
    const xml = file(
      'name="x&#9;y"',
      '<bpmn:documentation>a&#13;\nb</bpmn:documentation><bpmn:extensionElements><o:thing name="x&#9;y"/><o:thing name="x\ty"/></bpmn:extensionElements>',
    ).replace('<bpmn:task id="W"/>', '<bpmn:task id="W"/><bpmn:task id="Z" name="x\ty"><bpmn:documentation>a\r\nb</bpmn:documentation></bpmn:task>');
    const out = await write(xml);
    expect(out).toContain('id="T" name="x&#9;y"');
    expect(out).toContain('>a&#13;\nb</bpmn:documentation>');
    expect(out).toMatch(/id="Z" name="(x\ty|R)"/);
    expect(out).toContain('>a\r\nb</bpmn:documentation>');
    expect(out).toContain('<o:thing name="x&#9;y" />'.replace(' />', ''));
    expect(out).toMatch(/<o:thing name="x\ty"/);
  });
});

describe('the stand-ins of the references', () => {
  it('reach no name a caller reads, and the model keeps its own characters', async () => {
    const xml = file('name="a&#9;b"');
    const read = await readLossless(xml);
    const names = (read.root.rootElements![0] as unknown as { flowElements: { id: string; name?: string }[] }).flowElements.map((e) => e.name);
    expect(names).toContain('a\tb');
    await expect(read.write()).resolves.toContain('name="a&#9;b"');
    expect((read.root.rootElements![0] as unknown as { flowElements: { name?: string }[] }).flowElements.map((e) => e.name)).toContain('a\tb');
  });

  it('leave a value the change sets as the change wrote it', async () => {
    const { xml } = await editBpmn(file('name="a&#9;b"'), [{ op: 'rename', id: 'T', name: 'c' }]);
    expect(xml).toContain('id="T" name="c"');
  });
});

/** `docs/CLI.md`, "What a write of a model keeps". */
describe('what the documentation says is not kept', () => {
  it('is not: comments, processing instructions, the order of mixed text, white space alone', async () => {
    const xml = file(
      '',
      '<bpmn:documentation>&#9;</bpmn:documentation><bpmn:documentation> <![CDATA[x]]> </bpmn:documentation><bpmn:extensionElements><o:a>one<o:b/>two</o:a></bpmn:extensionElements>',
    ).replace('<bpmn:process id="P">', '<!-- c --><?tool p?><bpmn:process id="P">');
    const out = await annotateElement(xml, 'W', { documentation: 'd' });
    expect(out).not.toContain('<!--');
    expect(out).not.toContain('<?tool');
    expect(out).toContain('<bpmn:documentation />');
    expect(out).toContain('<bpmn:documentation>x</bpmn:documentation>');
    expect(out).toMatch(/<o:a>onetwo\s*<o:b \/>\s*<\/o:a>/);
  });
});
