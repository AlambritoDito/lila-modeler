/** A tab or carriage return written as a reference is one after a write too (#1417). */
import { describe, expect, it } from 'vitest';
import { annotateElement, readAnnotations, rewriteCatalogReferences, writeAttributeDefinitions, type AttributeDefinition } from '../../src/bpmn/annotate.js';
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

/** A model that every operation finds something in, each value from `v`. */
const whole = (v: (text: string) => string, twins = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:o="urn:o" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="D" name="${v('defs')}" targetNamespace="urn:t">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" name="${v('pool')}" processRef="P"/></bpmn:collaboration>
  <bpmn:process id="P" name="${v('process')}">
    <bpmn:documentation>${v('process doc')}</bpmn:documentation>
    <bpmn:extensionElements><lila:attributeDefinition id="z" name="${v('def')}" type="list" appliesTo="task"><lila:option value="${v('option')}"/></lila:attributeDefinition></bpmn:extensionElements>
    <bpmn:laneSet id="LS">
      <bpmn:lane id="L1" name="${v('lane 1')}"><bpmn:documentation>${v('lane doc')}</bpmn:documentation><bpmn:flowNodeRef>S</bpmn:flowNodeRef><bpmn:flowNodeRef>T</bpmn:flowNodeRef><bpmn:flowNodeRef>G</bpmn:flowNodeRef><bpmn:flowNodeRef>W</bpmn:flowNodeRef><bpmn:flowNodeRef>E</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="L2" name="${v('lane 2')}"><bpmn:flowNodeRef>U</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="S" name="${v('start')}"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="T" name="${v('task')}" o:k="${v('foreign attribute')}">
      <bpmn:documentation>${v('doc')}</bpmn:documentation>
      <bpmn:extensionElements><lila:riskRef ref="r1"/><lila:responsibility type="R" roleRef="${v('role')}"/><lila:attributeValue ref="z" value="${v('value')}"/><o:x k="${v('k')}" j="${v('j')}">${v('foreign text')}<o:y>${v('inner')}</o:y></o:x></bpmn:extensionElements>
      <bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing>
      <bpmn:property id="Prop" name="${v('property')}"/>
      <bpmn:dataInputAssociation id="DA"><bpmn:sourceRef>DR</bpmn:sourceRef><bpmn:targetRef>Prop</bpmn:targetRef></bpmn:dataInputAssociation>
      <bpmn:potentialOwner id="PO" name="${v('owner')}"><bpmn:resourceAssignmentExpression><bpmn:formalExpression>${v('formal')}</bpmn:formalExpression></bpmn:resourceAssignmentExpression></bpmn:potentialOwner>
    </bpmn:task>
    <bpmn:exclusiveGateway id="G" name="${v('gateway')}"><bpmn:incoming>F2</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing><bpmn:outgoing>F4</bpmn:outgoing></bpmn:exclusiveGateway>
    <bpmn:task id="W" name="w"><bpmn:incoming>F3</bpmn:incoming><bpmn:outgoing>F5</bpmn:outgoing></bpmn:task>
    <bpmn:scriptTask id="U" name="${v('script task')}"><bpmn:incoming>F4</bpmn:incoming><bpmn:outgoing>F6</bpmn:outgoing><bpmn:script>${v('script')}</bpmn:script></bpmn:scriptTask>
    <bpmn:endEvent id="E" name="${v('end')}"><bpmn:incoming>F5</bpmn:incoming><bpmn:incoming>F6</bpmn:incoming></bpmn:endEvent>
    <bpmn:boundaryEvent id="B" name="${v('boundary')}" attachedToRef="T"><bpmn:outgoing>F7</bpmn:outgoing><bpmn:timerEventDefinition id="TD"><bpmn:timeDuration xsi:type="bpmn:tFormalExpression">${v('duration')}</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:endEvent id="E2" name="${v('end 2')}"><bpmn:incoming>F7</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T"/><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="G"/>
    <bpmn:sequenceFlow id="F3" name="${v('flow')}" sourceRef="G" targetRef="W"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${v('condition')}</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F4" sourceRef="G" targetRef="U"/><bpmn:sequenceFlow id="F5" sourceRef="W" targetRef="E"/><bpmn:sequenceFlow id="F6" sourceRef="U" targetRef="E"/><bpmn:sequenceFlow id="F7" sourceRef="B" targetRef="E2"/>
    <bpmn:dataObject id="DO"/><bpmn:dataObjectReference id="DR" name="data" dataObjectRef="DO"/><bpmn:dataObjectReference id="DR2" name="${v('data 2')}" dataObjectRef="DO"/>
    <bpmn:textAnnotation id="TA"><bpmn:text>note</bpmn:text></bpmn:textAnnotation><bpmn:association id="A1" sourceRef="T" targetRef="TA"/>
    <bpmn:textAnnotation id="TA2"><bpmn:text>${v('note 2')}</bpmn:text></bpmn:textAnnotation><bpmn:association id="A2" sourceRef="W" targetRef="TA2"/>${twins}
  </bpmn:process>
</bpmn:definitions>
`;

const edit = (...operations: object[]) => async (xml: string): Promise<string> => (await editBpmn(xml, operations)).xml;
const second = { id: 'y', name: 'Y', type: 'text' as const, appliesTo: ['task'] };
/** The definitions as the command and the tool read them and write them back, every one built anew. */
const definitions = (change: (now: AttributeDefinition[]) => AttributeDefinition[], drop = false) => async (xml: string): Promise<string> =>
  writeAttributeDefinitions(xml, change(Object.values(await readAnnotations(xml)).flatMap((held) => held.attributeDefinitions ?? [])), () => drop);

const SWEEP: readonly (readonly [string, (xml: string) => Promise<string>])[] = [
  ...(['userTask', 'serviceTask', 'scriptTask', 'callActivity'] as const).map((type) => [`setType ${type}`, edit({ op: 'setType', id: 'T', type })] as const),
  ['setType of a gateway', edit({ op: 'setType', id: 'G', type: 'or' })],
  ['setType terminate', edit({ op: 'setType', id: 'E', type: 'terminate' })],
  ['add', edit({ op: 'add', step: { id: 'N', type: 'task', name: 'n' }, between: ['T', 'G'] })],
  ['connect', edit({ op: 'connect', from: 'G', to: 'E' })],
  ['remove', edit({ op: 'remove', id: 'W' })],
  ['rename', edit({ op: 'rename', id: 'T', name: 'R' })],
  ['moveToLane', edit({ op: 'moveToLane', id: 'T', lane: 'L2' })],
  ['addLane', edit({ op: 'addLane', name: 'N' })],
  ['removeLane', edit({ op: 'removeLane', lane: 'L2', moveStepsTo: 'L1' })],
  ['moveLane', edit({ op: 'moveLane', lane: 'L2', before: 'L1' })],
  ['addBoundary', edit({ op: 'addBoundary', on: 'U', boundary: { id: 'B2', type: 'timer', end: true } })],
  ['annotate', edit({ op: 'annotate', on: 'T', text: 'n' })],
  ['removeAnnotation', edit({ op: 'removeAnnotation', on: 'T', text: 'note' })],
  ['addDataObject', edit({ op: 'addDataObject', name: 'data', on: 'W', direction: 'out' })],
  ['removeDataObject', edit({ op: 'removeDataObject', name: 'data' })],
  ['attribute define', definitions((now) => [...now, second])],
  ['attribute change', definitions((now) => now.map((definition) => ({ ...definition, appliesTo: ['task', 'userTask'] })))],
  ['attribute delete', definitions(() => [], true)],
  ['annotate every list', (xml) => annotateElement(xml, 'T', { refs: { control: ['c'] }, documentation: 'd' })],
  ['annotate a responsibility', (xml) => annotateElement(xml, 'T', { responsibilities: [{ type: 'A', roleRef: 'q' }] })],
  ['catalog references', async (xml) => (await rewriteCatalogReferences(xml, ({ kind }) => (kind === 'risk' ? 'r2' : undefined))).xml],
  ...WRITES,
];

/**
 * The oracle: what the same operation writes of the file with a letter where each reference is, the
 * references put back in the letters' places. Not the measures of the drawing: a letter is wider.
 */
describe.each(SWEEP)('every value with references, %s', (_name, write) => {
  const [tab, cr] = ['\u{e0001}', '\u{e0002}'];
  const letters = (xml: string): string => xml.replaceAll('&#9;', tab).replaceAll('&#13;', cr);
  const references = (xml: string): string => xml.replaceAll(tab, '&#9;').replaceAll(cr, '&#13;');
  const marked = (text: string): string => `${text}&#9;b&#13;c&lt;`;
  /** Elsewhere, the same text with the characters. */
  const literal = marked('').replace('&#9;', '\t').replace('&#13;', '\r');
  const texts: string[] = [];
  whole((text) => (texts.push(text), ''));
  const twins = `<bpmn:textAnnotation id="X"><bpmn:extensionElements>${texts.map((text) => `<o:x k="${text}${literal}">${text}${literal}</o:x>`).join('')}</bpmn:extensionElements></bpmn:textAnnotation>`;

  it.each([
    ['', whole(marked)],
    [', the same with the characters elsewhere', whole(marked, twins)],
  ])('are written as the file has them%s', async (_case, xml) => {
    const out = await write(xml);
    const drawn = (text: string): string => text.replace(/<d[ci]:[^>]*>/g, '');
    expect(drawn(out)).toBe(drawn(references(await write(letters(xml)))));
    expect(out).toContain('&#9;b&#13;c');
  });
});

describe('references', () => {
  it.each([
    ['a comment', '<!-- &#9; -->'],
    ['CDATA', '<bpmn:documentation><![CDATA[a&#13;b]]></bpmn:documentation>'],
    ['a processing instruction', '<?tool &#9;?>'],
  ])('only in %s are no reference', async (_case, inner) => {
    for (const [, write] of WRITES) expect(await write(file('name="a\tb"', inner))).toBe(await write(file('name="a\tb"', inner.replaceAll('#', '%'))).then((out) => out.replaceAll('%', '#')));
  });

  it('leave the private characters of the file alone, and are not seen in the model', async () => {
    const own = '\u{100000}\u{107fff}\u{10fffd}\ue000';
    const read = await readLossless(file(`name="a&#9;b${own}"`, `<bpmn:documentation>${own}</bpmn:documentation>`));
    const names = (read.root.rootElements![0] as unknown as { flowElements: { name?: string }[] }).flowElements.map((e) => e.name);
    expect(names).toContain(`a\tb${own}`);
    const out = await read.write();
    expect(out).toContain(`name="a&#9;b${own}"`);
    expect(out).toContain(`>${own}</bpmn:documentation>`);
  });

  it('leave a value the change sets as the change wrote it', async () => {
    const { xml } = await editBpmn(file('name="a&#9;b"'), [{ op: 'rename', id: 'T', name: 'c\td' }]);
    expect(xml).toContain('id="T" name="c\td"');
  });

  it('of a return after a line feed, which the writer drops in an attribute, are kept', async () => {
    const xml = file('name="a&#10;&#13;b" o:k="p&#13;&#10;&#13;&#10;q"', '<bpmn:documentation>a&#10;&#13;b</bpmn:documentation>');
    for (const [, write] of WRITES) await expect(write(xml)).resolves.toMatch(/name="a&#10;&#13;b" o:k="p&#13;&#10;&#13;&#10;q">\s*<bpmn:documentation>a\n&#13;b</);
  });

  it.each([
    ['a&#10;&#13;b', 'a\nb'],
    ['p&#13;&#10;&#13;&#10;q', 'p\r\n\nq'],
    ['a&#9;b', 'a\tb '],
  ])('of %j do not undo an edit that takes a little away', async (written, set) => {
    const plain = (text: string): string => file(`name="${text}"`, `<bpmn:documentation>${text}</bpmn:documentation>`);
    const change = async (xml: string): Promise<string> => annotateElement((await editBpmn(xml, [{ op: 'rename', id: 'T', name: set }])).xml, 'T', { documentation: set });
    expect(await change(plain(written))).toBe(await change(plain('other')));
  });

  it.each(['<bpmn:documentation>d</bpmn:documentation>x&#13;y', '\n<bpmn:documentation>d</bpmn:documentation>\n  x&#13;y&#9;\n  ', '<bpmn:documentation>d</bpmn:documentation>&#13;x '])(
    'are kept in a text beside an element: %j',
    async (inner) => {
      const flow = (text: string): string => file('').replace('targetRef="T"/>', `targetRef="T"><bpmn:conditionExpression>${text}</bpmn:conditionExpression></bpmn:sequenceFlow>`);
      const letters = inner.replaceAll('&#13;', '\u{e0001}').replaceAll('&#9;', '\u{e0002}');
      for (const [, write] of WRITES) {
        expect(await write(flow(inner))).toBe((await write(flow(letters))).replaceAll('\u{e0001}', '&#13;').replaceAll('\u{e0002}', '&#9;'));
      }
    },
  );

  it('are kept beside a character above U+FFFF written as a reference', async () => {
    const xml = file('name="&#x1F600;a&#9;b"', '<bpmn:documentation>&#128512;a&#13;b</bpmn:documentation>');
    for (const [, write] of WRITES) await expect(write(xml)).resolves.toMatch(/name="\u{1F600}a&#9;b">\s*<bpmn:documentation>\u{1F600}a&#13;b</u);
  });

  it('are told by a `ref` however it is written', async () => {
    const xml = file('', `<bpmn:extensionElements><o:q ref="Tom's"><o:v k="1&#9;"/></o:q><o:q ref="B"><o:v k="1\t"/></o:q><o:t ref="x&#9;y"/><lila:riskRef ref="x\ty"/></bpmn:extensionElements>`);
    const out = await annotateElement(xml, 'W', { documentation: 'd' });
    expect(out).toMatch(/<o:v k="1&#9;" \/>[^]*<o:v k="1\t" \/>[^]*<o:t ref="x&#9;y" \/>\s*<lila:riskRef ref="x\ty" \/>/);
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
