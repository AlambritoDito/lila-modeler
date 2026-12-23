/** A write never moves an element or an attribute to another namespace (#1174). */
import { describe, expect, it, vi } from 'vitest';

import { annotateElement, readCatalogReferences, rewriteCatalogReferences, writeAttributeDefinitions } from '../../src/bpmn/annotate.js';
import { annotateElements } from '../../src/bpmn/annotate-batch.js';
import { drawMissingDiagram, editBpmn } from '../../src/bpmn/edit.js';
import { marcarExportador } from '../../src/bpmn/ids.js';
import { roundTripXml } from '../../src/bpmn/parse.js';
import { withDiagram } from '../../src/project-fs/agent-tools.js';

const BPMN = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const SIPOC = 'https://lila-modeler.org/schema/bpmn/sipoc/1';
const LILA = 'https://lila-modeler.org/schema/bpmn/1';

function model(declarations: string, first: string, second = '>', prolog = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
${prolog}<bpmn:definitions xmlns:bpmn="${BPMN}" ${declarations} id="Defs" targetNamespace="urn:t">
  <bpmn:process id="P">
    <bpmn:task id="T"${first}</bpmn:task>
    <bpmn:task id="U"${second}</bpmn:task>
    <bpmn:task id="W" name="Do"/>
  </bpmn:process>
</bpmn:definitions>
`;
}
const holding = (inner: string, declarations = ''): string => ` ${declarations}><bpmn:extensionElements>${inner}</bpmn:extensionElements>`;

/** A foreign element under a second alias of its namespace, where the first is bound to one of Lila's. */
const moved = (uri: string, element: string): string =>
  model('xmlns:acme="urn:acme"', holding(element, `xmlns:acme="${uri}" xmlns:k="urn:acme"`));

const REFUSED: readonly (readonly [string, string])[] = [
  // The writer keeps the default namespace and drops the prefix the attribute needs.
  ['a prefix declared next to the same default namespace', model('', holding('<thing xmlns="urn:d" xmlns:d="urn:d" d:under="3"/>'))],
  ['a foreign element would become a supplier', moved(SIPOC, '<k:supplier type="unit" ref="z"/>')],
  ['a foreign element would become a Lila one', moved(LILA, '<k:riskRef ref="z"/>')],
  // These ended in the library's "no namespace uri given for prefix <ns0>", or lost the attribute with a console warning.
  [
    'a prefix declared on a sibling',
    model('xmlns:x="urn:a"', holding('<x:one/>', 'xmlns:dc="urn:b"'), holding('<dc:two dc:flag="1"/>', 'xmlns:dc="urn:b"')),
  ],
  [
    'one namespace under two prefixes',
    model('', holding('<p:a/>', 'xmlns:p="urn:x"'), holding('<q:b q:flag="1"/>', 'xmlns:q="urn:x"')),
  ],
];

describe.each(REFUSED)('%s', (_name, xml) => {
  it('is not written, and no text of the library reaches anyone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const writes = [
        annotateElement(xml, 'W', { documentation: 'd' }),
        editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }]),
        roundTripXml(xml),
      ];
      for (const write of writes) {
        const error = await write.then(
          () => expect.fail('written'),
          (e: unknown) => e as Error,
        );
        expect(error.message).not.toMatch(/no namespace uri|missing namespace information/);
      }
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

it.each([
  ['en', 'would not keep its namespace in a write'],
  ['es', 'no conservaría su espacio de nombres al escribir'],
] as const)('says what would move (%s)', async (locale, message) => {
  const edit = editBpmn(moved(SIPOC, '<k:supplier ref="z"/>'), [{ op: 'rename', id: 'W', name: 'R' }], { locale });
  await expect(edit).rejects.toThrow(`"k:supplier" (urn:acme) ${message}`);
});

it('says the writing failed, not the reading, when the diagram of a model is not drawn', async () => {
  const rebound = moved(LILA, '<k:riskRef ref="z"/>');
  expect((await drawMissingDiagram(rebound)).gap?.kind).toBe('unwritable');
  const { note } = await withDiagram(rebound, 'P', 'en');
  expect(note).toContain('would not keep its namespace');
  expect(note).not.toContain('cannot read the model');
});

it('writes a file that redeclares the default namespace among the ones it knows, and prefixes for one namespace each', async () => {
  const xml = model('xmlns:o="urn:o"', holding(`<o:thing flag="1"/><x xmlns="http://www.omg.org/spec/DD/20100524/DC"/><y xmlns="http://www.omg.org/spec/DD/20100524/DI"/>`));
  await expect(annotateElement(xml, 'W', { documentation: 'd' })).resolves.toContain('<bpmn:documentation>d');
});

describe('around a namespace IRI that needs escaping (#1148)', () => {
  const IRI = 'xmlns:o="http://a/?x=1&amp;y=2"';

  it('leaves alone text that spells a stand-in, however it spells it', async () => {
    const texts = 'urn:lila-modeler:iri0:0: urn:lila-modeler:iri0:7: urn&#58;lila-modeler:iri0:0:';
    const xml = model(IRI, ` name="${texts}">`, holding('<o:thing/>'));
    const out = await annotateElement(xml, 'W', { documentation: 'urn:lila-modeler:iri0:0:' });
    expect(out).toContain('name="urn:lila-modeler:iri0:0: urn:lila-modeler:iri0:7: urn:lila-modeler:iri0:0:"');
    expect(out).toContain('<bpmn:documentation>urn:lila-modeler:iri0:0:</bpmn:documentation>');
  });

  it('keeps it after a DOCTYPE whose system id has a [', async () => {
    const xml = model(IRI, holding('<o:thing/>'), '>', '<!DOCTYPE bpmn:definitions SYSTEM "a[1].dtd">\n');
    await expect(annotateElement(xml, 'W', { documentation: 'd' })).resolves.toContain(IRI);
  });

  it("marks the exporter outside an IRI that holds exporter='…'", () => {
    const xml = `<bpmn:definitions xmlns:o="urn:a exporter='z'>" xmlns:bpmn="${BPMN}" exporter="other">\n</bpmn:definitions>`;
    const out = marcarExportador(xml);
    expect(out).toContain(`xmlns:o="urn:a exporter='z'>"`);
    expect(out).toContain('exporter="Lila Modeler"');
  });
});

/** As jBPM and Kogito write them: attributes with the prefix of their own element (#1417). */
describe("an attribute with the prefix of another tool's element", () => {
  const ATTRIBUTES = [
    'drools:name="elementname"',
    'drools:name="a &#38; b" name="plain"',
    'drools:deep="1"',
    'drools:alias="2"', // `q:alias` in the file: one namespace is written under its first prefix.
    'd:under="3"',
    'xsi:type="bpmn:tExpression"',
    'xml:space="preserve"',
    'lila:ref="inside"', // A Lila element inside another tool's is that tool's content.
  ];
  const inner = `<drools:metaData drools:name="elementname"><drools:metaValue><![CDATA[Approve]]></drools:metaValue></drools:metaData>
<drools:twin drools:name="a &amp; b" name="plain"><drools:nested drools:deep="1" q:alias="2" xsi:type="bpmn:tExpression" xml:space="preserve"/></drools:twin>
<thing xmlns="urn:d" d:under="3"/>
<drools:wrap><lila:riskRef lila:ref="inside"/></drools:wrap>`;
  const xml = model(
    `xmlns:drools="urn:drools" xmlns:q="urn:drools" xmlns:d="urn:d" xmlns:lila="${LILA}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
    holding(`${inner}<lila:riskRef ref="r"/>`),
    holding('<drools:metaData drools:name="other"/>'),
  );

  it.each([
    ['annotate', () => annotateElement(xml, 'W', { documentation: 'd' })],
    ['batch', async () => (await annotateElements(xml, [{ elementId: 'W', name: 'R' }])).xml],
    ['edit', async () => (await editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }])).xml],
    ['edit without layout', async () => (await editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }], { layout: false })).xml],
    ['attribute definitions', () => writeAttributeDefinitions(xml, [{ id: 'a', name: 'A', type: 'text', appliesTo: ['task'] }])],
    ['catalog rewrite', async () => (await rewriteCatalogReferences(xml, () => 'z')).xml],
    ['reserialise', () => roundTripXml(xml)],
    ['draw', async () => (await drawMissingDiagram(xml)).xml!],
  ])('is kept by %s', async (_name, write) => {
    const out = await write();
    for (const attribute of ATTRIBUTES) expect(out).toContain(attribute);
    expect(out).toContain('drools:name="other"');
    expect(out).not.toContain('lilaOwn');
    expect(out).not.toMatch(/\sname="elementname"/);
  });

  it('changes nothing of what is read', async () => {
    const out = await annotateElement(xml, 'W', { documentation: 'd' });
    expect(await readCatalogReferences(out)).toEqual(await readCatalogReferences(xml));
  });
});

/** The check runs on each of these (an unused default namespace); the writer's other form of a name is no loss. */
describe('an element of the schema under its other name', () => {
  const file = (body: string, after = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns="urn:unused" xmlns:bpmn="${BPMN}" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D" targetNamespace="urn:t">
  <bpmn:process id="P">${body}<bpmn:task id="W"/></bpmn:process>${after}
</bpmn:definitions>`;
  const behaviour = (inner: string): string =>
    `<bpmn:task id="T"><bpmn:multiInstanceLoopCharacteristics><bpmn:complexBehaviorDefinition>${inner}</bpmn:complexBehaviorDefinition></bpmn:multiInstanceLoopCharacteristics></bpmn:task>`;

  it.each([
    [
      'formalExpression where an expression goes',
      '<bpmn:userTask id="T"><bpmn:potentialOwner><bpmn:resourceAssignmentExpression><bpmn:formalExpression>john</bpmn:formalExpression></bpmn:resourceAssignmentExpression></bpmn:potentialOwner></bpmn:userTask>',
      '<bpmn:expression xsi:type="bpmn:tFormalExpression">john</bpmn:expression>',
    ],
    [
      'formalExpression where a condition goes',
      '<bpmn:startEvent id="T"><bpmn:conditionalEventDefinition><bpmn:formalExpression>x</bpmn:formalExpression></bpmn:conditionalEventDefinition></bpmn:startEvent>',
      '<bpmn:condition xsi:type="bpmn:tFormalExpression">x</bpmn:condition>',
    ],
    ['a property written by the name of its type', behaviour('<bpmn:condition>x</bpmn:condition>'), '<bpmn:formalExpression>x</bpmn:formalExpression>'],
    ['a name with a capital', '<bpmn:Task id="T"/>', '<bpmn:task id="T" />'],
  ])('is written: %s', async (_name, body, written) => {
    await expect(annotateElement(file(body), 'W', { documentation: 'd' })).resolves.toContain(written);
  });

  it('is written: a point of an edge as di:waypoint', async () => {
    const edge = '<bpmndi:BPMNDiagram id="G"><bpmndi:plane id="Pl" bpmnElement="P"><bpmndi:BPMNEdge id="E" bpmnElement="F"><dc:Point x="1" y="2"/><dc:Point x="3" y="2"/></bpmndi:BPMNEdge></bpmndi:plane></bpmndi:BPMNDiagram>';
    const xml = file('<bpmn:sequenceFlow id="F" sourceRef="W" targetRef="W"/>', edge);
    await expect(annotateElement(xml, 'W', { documentation: 'd' })).resolves.toContain('<di:waypoint x="1" y="2" />');
  });

  it('keeps the refusal of one that stands twice where the format allows one, without blaming a namespace', async () => {
    const xml = file('<bpmn:sequenceFlow id="F" sourceRef="W" targetRef="W"><bpmn:conditionExpression o:p="1" xmlns:o="urn:o"/><bpmn:conditionExpression>x</bpmn:conditionExpression></bpmn:sequenceFlow>');
    const error = await editBpmn(xml, [{ op: 'rename', id: 'W', name: 'R' }]).then(
      () => expect.fail('written'),
      (e: unknown) => e as Error,
    );
    expect(error.message).toContain('"bpmn:conditionExpression" would be lost');
    expect(error.message).not.toContain('namespace');
  });
});
