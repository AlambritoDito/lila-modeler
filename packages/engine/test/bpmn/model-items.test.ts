/**
 * #1227, `bpmn/model-items.ts`: a diagram as the items and fields a comparison sees (RM-09,
 * `docs/VERSIONS.md` §§ 6.1-6.3). Every hostile file is built here.
 */
import { describe, expect, test } from 'vitest';
import { autoLayout } from '../../src/bpmn/layout.js';
import { modelItems, unreadableText, type Entry, type ModelItem, type ModelItems } from '../../src/bpmn/model-items.js';
import { sanitizeXmlIds } from '../../src/bpmn/ids.js';
import { processesOf } from '../../src/project/repository.js';
import { hotelPoolsRepository } from '../project/fixtures/hotel-pools.js';

const BPMN = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const NS = `xmlns:bpmn="${BPMN}" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:x="urn:x"`;

const doc = (body: string, attributes = ''): string => `<bpmn:definitions ${NS} id="D"${attributes}>${body}</bpmn:definitions>`;
const inProcess = (body: string): string => doc(`<bpmn:process id="P">${body}</bpmn:process>`);
const task = (inside: string, attributes = ''): string => inProcess(`<bpmn:task id="T"${attributes}>${inside}</bpmn:task>`);
const extensions = (inside: string): string => task(`<bpmn:extensionElements>${inside}</bpmn:extensionElements>`);

type Read = Extract<ModelItems, { items: unknown }>;

async function read(xml: string): Promise<Read> {
  const found = await modelItems(xml);
  if ('reason' in found) throw new Error(found.reason);
  return found;
}
const itemOf = async (xml: string, id: string): Promise<ModelItem> => (await read(xml)).items.find((item) => item.id === id)!;
/** The entries of an item as `field` or `field path` to value. */
const table = (entries: readonly Entry[]): Record<string, unknown> =>
  Object.fromEntries(entries.map((entry) => [entry.path === undefined ? entry.field : `${entry.field} ${entry.path}`, entry.value]));
/** The entries of an item but for `type` and `parent`. */
const own = async (xml: string, id = 'T'): Promise<Record<string, unknown>> => {
  const { type: _type, parent: _parent, ...rest } = table((await itemOf(xml, id)).entries);
  return rest;
};

describe('M1 of the versions fixture (#1222)', async () => {
  const checkIn = processesOf(hotelPoolsRepository()).find((process) => process.slug === 'check-in')!;
  const m1 = await autoLayout(checkIn.model.xml);

  test('its items, once each and in file order', async () => {
    const { items, lost } = await read(m1);
    const inFile = [...m1.matchAll(/<bpmn:(?:process|startEvent|userTask|task|callActivity|endEvent|sequenceFlow) id="([^"]+)"/g)].map((found) => found[1]);
    expect(items.map((item) => item.id)).toEqual(inFile);
    expect(inFile.filter((id) => !id!.startsWith('Flow'))).toEqual(['Process_CheckIn', 'Start_1', 'Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill', 'End_1']);
    expect(lost).toEqual([]);
  });

  test('references and properties', async () => {
    expect(table((await itemOf(m1, 'Task_Payment')).entries)['references']).toEqual([
      'responsibility:I role-h8ad7t0r3x5q',
      'responsibility:R role-h7bl1l5g4c2k',
    ]);
    expect(table((await itemOf(m1, 'Call_Bill')).entries)['properties calledElement']).toBe('Process_Billing');
  });
});

describe('each row of the table of § 6.3', () => {
  test('type, name, documentation, parent; an empty name is no entry', async () => {
    const xml = inProcess(
      '<bpmn:subProcess id="S" name=""><bpmn:userTask id="T" name="Greet"><bpmn:documentation id="d1">one</bpmn:documentation><bpmn:documentation textFormat="text/html">two</bpmn:documentation><bpmn:documentation textFormat="text/plain"/></bpmn:userTask></bpmn:subProcess>',
    );
    expect((await itemOf(xml, 'T')).entries).toEqual([
      { field: 'type', value: 'bpmn:UserTask' },
      { field: 'name', value: 'Greet' },
      { field: 'documentation', value: ['one', { $type: 'bpmn:Documentation', text: 'two', textFormat: 'text/html' }, ''] },
      { field: 'parent', value: 'S' },
    ]);
    expect(table((await itemOf(xml, 'S')).entries)).toEqual({ type: 'bpmn:SubProcess', parent: 'P' });
    expect((await itemOf(xml, 'P')).parent).toBeUndefined();
  });

  test('source and target of a flow and of an association, written as found', async () => {
    const xml = inProcess('<bpmn:sequenceFlow id="F" sourceRef="A" targetRef="gone"/><bpmn:association id="As" sourceRef="F" targetRef="A"/>');
    expect(await own(xml, 'F')).toEqual({ source: 'A', target: 'gone' });
    expect(await own(xml, 'As')).toEqual({ source: 'F', target: 'A' });
  });

  test('references: the relation of RM-01 § 4, sorted and without repeats', async () => {
    const xml = extensions(
      '<lila:systemRef ref="system-2"/><lila:systemRef ref="system-1"/><lila:systemRef ref="system-2"/><lila:responsibility type="R" roleRef="role-1"/><lilasipoc:supplier type="role" ref="role-2"/><lilasipoc:customer type="unit" ref="unit-1"/><lila:input ref="document-1"/><lila:output ref="document-2"/><lila:documentRef ref="document-3"/><lila:riskRef ref="risk-1"/><lila:controlRef ref="control-1"/><lila:kpiRef ref="kpi-1"/>',
    );
    expect(await own(xml)).toEqual({
      references: [
        'controlRef control-1', 'customer:unit unit-1', 'documentRef document-3', 'input document-1', 'kpiRef kpi-1', 'output document-2',
        'responsibility:R role-1', 'riskRef risk-1', 'supplier:role role-2', 'systemRef system-1', 'systemRef system-2',
      ],
    });
  });

  test('what it uses and makes is a reference too, by type (#1247)', async () => {
    const xml = extensions('<lilaobjects:uses type="product" ref="a"/><lilaobjects:makes type="data-entity" ref="b"/>')
      .replace('<bpmn:definitions', '<bpmn:definitions xmlns:lilaobjects="https://lila-modeler.org/schema/bpmn/objects/1"');
    expect(await own(xml)).toEqual({ references: ['makes:data-entity b', 'uses:product a'] });
  });

  test('attributes by definition id, values in file order', async () => {
    const xml = extensions('<lila:attributeValue ref="b" value="2"/><lila:attributeValue ref="a" value="1"/><lila:attributeValue ref="b" value="1"/>');
    expect((await itemOf(xml, 'T')).entries.filter((entry) => entry.field === 'attributes')).toEqual([
      { field: 'attributes', path: 'a', value: ['1'] },
      { field: 'attributes', path: 'b', value: ['2', '1'] },
    ]);
  });

  test('properties: BPMN ones by name, Lila elements by type, definitions with their id', async () => {
    const xml = inProcess(
      '<bpmn:extensionElements><lila:versionTag value="1.0"/><lila:attributeDefinition id="a1" name="Cost" type="enum" appliesTo="bpmn:Task" default="x"><lila:option value="x"/></lila:attributeDefinition></bpmn:extensionElements><bpmn:callActivity id="T" calledElement="Q" startQuantity="2"><bpmn:multiInstanceLoopCharacteristics id="m" isSequential="true"><bpmn:loopCardinality id="c">3</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics></bpmn:callActivity>',
    );
    expect(await own(xml, 'P')).toEqual({
      'properties lila:AttributeDefinition': [
        { $type: 'lila:AttributeDefinition', appliesTo: 'bpmn:Task', default: 'x', id: 'a1', name: 'Cost', options: [{ $type: 'lila:Option', value: 'x' }], type: 'enum' },
      ],
      'properties lila:VersionTag': [{ $type: 'lila:VersionTag', value: '1.0' }],
    });
    expect(await own(xml)).toEqual({
      'properties calledElement': 'Q',
      'properties loopCharacteristics': {
        $type: 'bpmn:MultiInstanceLoopCharacteristics', isSequential: true, loopCardinality: { $type: 'bpmn:Expression', body: '3' },
      },
      'properties startQuantity': 2,
    });
  });

  test('extensions: foreign elements by name in file order, foreign attributes as text', async () => {
    const xml = task(
      '<bpmn:extensionElements><x:e id="1" b="2" x:a="1">  text <![CDATA[<i>]]></x:e><x:e><x:f x:id="7"/></x:e><bare/></bpmn:extensionElements>',
      ' x:flag="true" other="o"',
    );
    expect(await own(xml)).toEqual({
      'extensions @other': 'o',
      'extensions @{urn:x}flag': 'true',
      'extensions {}bare': [{ $name: '{}bare' }],
      'extensions {urn:x}e': [
        { $body: '  text <i>', $name: '{urn:x}e', '@b': '2', '@{urn:x}a': '1' },
        { $children: [{ $name: '{urn:x}f', '@{urn:x}id': '7' }], $name: '{urn:x}e' },
      ],
    });
  });

  test('the keys of every object are in code unit order, the entries in that of the fields', async () => {
    const found = await itemOf(extensions('<x:e z="1" B="2" a="3"/>'), 'T');
    expect(Object.keys((found.entries.at(-1)!.value as object[])[0]!)).toEqual(['$name', '@B', '@a', '@z']);
  });

  test('order: outgoing from the flows, boundary events, start events and processes, in file order', async () => {
    const { orders } = await read(
      doc(
        '<bpmn:process id="Q"/><bpmn:process id="P"><bpmn:startEvent id="S2"/><bpmn:exclusiveGateway id="X"><bpmn:outgoing>F1</bpmn:outgoing><bpmn:outgoing>F2</bpmn:outgoing></bpmn:exclusiveGateway><bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="S1"/><bpmn:sequenceFlow id="F1" sourceRef="X" targetRef="S2"/><bpmn:boundaryEvent id="B2" attachedToRef="T"/><bpmn:boundaryEvent id="B1" attachedToRef="T"/><bpmn:startEvent id="S1"/><bpmn:subProcess id="U"><bpmn:startEvent id="S3"/></bpmn:subProcess></bpmn:process>',
      ),
    );
    expect([...orders.outgoing]).toEqual([['X', ['F2', 'F1']]]);
    expect([...orders.boundaryEvents]).toEqual([['T', ['B2', 'B1']]]);
    expect([...orders.startEvents]).toEqual([['P', ['S2', 'S1']], ['U', ['S3']]]);
    expect(orders.processes).toEqual(['Q', 'P']);
  });

  test('file: what changes on bpmn:definitions', async () => {
    const { file, items } = await read(
      doc(
        '<bpmn:documentation>d</bpmn:documentation><bpmn:message name="anon"/><bpmn:message id="M"/>',
        ' name="n" targetNamespace="t" exporter="e" exporterVersion="1" expressionLanguage="l" typeLanguage="t" x:k="v"',
      ),
    );
    expect(table(file)).toEqual({
      name: 'n',
      documentation: ['d'],
      'properties rootElements': [{ $type: 'bpmn:Message', name: 'anon' }],
      'extensions @{urn:x}k': 'v',
    });
    expect(items.map((item) => item.id)).toEqual(['M']);
  });
});

describe('what § 6.3 leaves out', () => {
  test('ids of content, incoming and outgoing, namespaces, empty lists and the diagram', async () => {
    const xml = doc(
      '<bpmn:process id="P"><bpmn:task id="T" xmlns:y="urn:y"><bpmn:incoming>F</bpmn:incoming><bpmn:outgoing>F</bpmn:outgoing><bpmn:extensionElements/></bpmn:task></bpmn:process><bpmndi:BPMNDiagram xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" id="Di"><bpmndi:BPMNPlane id="Pl" bpmnElement="P"/></bpmndi:BPMNDiagram>',
      ' targetNamespace="t"',
    );
    const found = await read(xml);
    expect(found.items.map((item) => item.id)).toEqual(['P', 'T']);
    expect(await own(xml)).toEqual({});
    expect(await own(xml, 'P')).toEqual({});
    expect(found.file).toEqual([]);
  });

  /** `[element with %, attribute, default, another value]`; `%` is where the attribute goes. */
  const DEFAULTS: readonly (readonly [string, string, string, string])[] = [
    // Declared by the reader.
    ['<bpmn:exclusiveGateway id="T" %/>', 'gatewayDirection', 'Unspecified', 'Diverging'],
    ['<bpmn:eventBasedGateway id="T" %/>', 'instantiate', 'false', 'true'],
    ['<bpmn:eventBasedGateway id="T" %/>', 'eventGatewayType', 'Exclusive', 'Parallel'],
    ['<bpmn:startEvent id="T" %/>', 'isInterrupting', 'true', 'false'],
    ['<bpmn:startEvent id="T" %/>', 'parallelMultiple', 'false', 'true'],
    ['<bpmn:boundaryEvent id="T" %/>', 'cancelActivity', 'true', 'false'],
    ['<bpmn:intermediateThrowEvent id="T"><bpmn:compensateEventDefinition %/></bpmn:intermediateThrowEvent>', 'waitForCompletion', 'true', 'false'],
    ['<bpmn:dataObject id="T" %/>', 'isCollection', 'false', 'true'],
    ['<bpmn:dataStoreReference id="R"/><bpmn:textAnnotation id="T" %/>', 'textFormat', 'text/plain', 'text/html'],
    ['<bpmn:task id="T" %/>', 'isForCompensation', 'false', 'true'],
    ['<bpmn:task id="T" %/>', 'startQuantity', '1', '2'],
    ['<bpmn:task id="T" %/>', 'completionQuantity', '1', '2'],
    ['<bpmn:subProcess id="T" %/>', 'triggeredByEvent', 'false', 'true'],
    ['<bpmn:adHocSubProcess id="T" %/>', 'cancelRemainingInstances', 'true', 'false'],
    ['<bpmn:task id="T"><bpmn:multiInstanceLoopCharacteristics %/></bpmn:task>', 'isSequential', 'false', 'true'],
    ['<bpmn:task id="T"><bpmn:multiInstanceLoopCharacteristics %/></bpmn:task>', 'behavior', 'All', 'One'],
    ['<bpmn:task id="T"><bpmn:standardLoopCharacteristics %/></bpmn:task>', 'testBefore', 'false', 'true'],
    ['<bpmn:receiveTask id="T" %/>', 'instantiate', 'false', 'true'],
    // Not declared by it.
    ['<bpmn:association id="T" %/>', 'associationDirection', 'None', 'One'],
    ['<bpmn:transaction id="T" %/>', 'method', '##Compensate', '##Image'],
    ['<bpmn:serviceTask id="T" %/>', 'implementation', '##WebService', '##unspecified'],
    ['<bpmn:sendTask id="T" %/>', 'implementation', '##WebService', 'x'],
    ['<bpmn:receiveTask id="T" %/>', 'implementation', '##WebService', 'x'],
    ['<bpmn:userTask id="T" %/>', 'implementation', '##unspecified', '##WebService'],
    ['<bpmn:businessRuleTask id="T" %/>', 'implementation', '##unspecified', '##WebService'],
  ];

  const ROOT_DEFAULTS: readonly (readonly [string, string, string, string])[] = [
    ['<bpmn:process id="T" %/>', 'isExecutable', 'false', 'true'],
    ['<bpmn:process id="T" %/>', 'isClosed', 'false', 'true'],
    ['<bpmn:process id="T" %/>', 'processType', 'None', 'Private'],
    ['<bpmn:collaboration id="T" %/>', 'isClosed', 'false', 'true'],
    ['<bpmn:itemDefinition id="T" %/>', 'itemKind', 'Information', 'Physical'],
    ['<bpmn:itemDefinition id="T" %/>', 'isCollection', 'false', 'true'],
    ['<bpmn:dataStore id="T" %/>', 'isUnlimited', 'true', 'false'],
    ['<bpmn:globalUserTask id="T" %/>', 'implementation', '##unspecified', 'x'],
    ['<bpmn:globalBusinessRuleTask id="T" %/>', 'implementation', '##unspecified', 'x'],
  ];

  test.each([
    ...DEFAULTS.map((row) => [...row, inProcess] as const),
    ...ROOT_DEFAULTS.map((row) => [...row, doc] as const),
  ])('%s: %s="%s" is no entry, "%s" is one', async (element, attribute, fallback, other, wrap) => {
    const of = async (written: string) => (await itemOf(wrap(element.replace('%', written)), 'T')).entries;
    const bare = await of('');
    expect(await of(`${attribute}="${fallback}"`)).toEqual(bare);
    expect(await of(`${attribute}="${other}"`)).not.toEqual(bare);
  });
});

describe('the lane sets of § 6.3', () => {
  const lanes = (name: string, spare: string, child = ''): string =>
    inProcess(`<bpmn:laneSet id="LS"${name}><bpmn:lane id="L" name="Front desk"><bpmn:flowNodeRef>T</bpmn:flowNodeRef>${child}</bpmn:lane>${spare}</bpmn:laneSet><bpmn:task id="T"/>`);

  test('a first lane set, with a name and a lane without id', async () => {
    const { items } = await read(lanes(' name="Areas"', '<bpmn:lane name="Spare" />'));
    expect(items.map((item) => [item.id, table(item.entries)])).toEqual([
      ['P', { type: 'bpmn:Process', 'properties laneSets': [{ $type: 'bpmn:LaneSet', lanes: [{ $type: 'bpmn:Lane', name: 'Spare' }], name: 'Areas' }] }],
      ['L', { type: 'bpmn:Lane', name: 'Front desk', parent: 'P' }],
      ['T', { type: 'bpmn:Task', parent: 'P', lane: ['L'] }],
    ]);
  });

  test('without the name and the spare lane, a lane set still gives an entry', async () => {
    expect((await own(lanes('', ''), 'P'))['properties laneSets']).toEqual([{ $type: 'bpmn:LaneSet' }]);
  });

  test('an empty child lane set is an object of its lane', async () => {
    expect(await own(lanes('', '', '<bpmn:childLaneSet/>'), 'L')).toEqual({
      name: 'Front desk',
      'properties childLaneSet': { $type: 'bpmn:LaneSet' },
    });
  });

  test('a lane without id keeps its flowNodeRef', async () => {
    const xml = lanes('', '<bpmn:lane><bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane>');
    expect((await own(xml, 'P'))['properties laneSets']).toEqual([{ $type: 'bpmn:LaneSet', lanes: [{ $type: 'bpmn:Lane', flowNodeRef: ['T'] }] }]);
    expect((await own(xml))['lane']).toEqual(['L']);
  });

  test('only the innermost lanes with an id count, sorted', async () => {
    const lane = (id: string, inside = ''): string => `<bpmn:lane id="${id}"><bpmn:flowNodeRef>T</bpmn:flowNodeRef>${inside}</bpmn:lane>`;
    const child = (inside: string): string => `<bpmn:childLaneSet>${inside}</bpmn:childLaneSet>`;
    const xml = inProcess(
      `<bpmn:laneSet>${lane('c')}${lane('outer', child(lane('mid', child(lane('b')))))}${lane('a', child('<bpmn:lane><bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane>'))}${lane('c2')}</bpmn:laneSet><bpmn:task id="T"/>`,
    );
    expect((await own(xml))['lane']).toEqual(['a', 'b', 'c', 'c2']);
    expect((await itemOf(xml, 'b')).parent).toBe('mid');
  });
});

describe('content values and what is an item (§ 6.2)', () => {
  test('an empty timer and an empty loop marker are still written', async () => {
    const timer = inProcess('<bpmn:startEvent id="T"><bpmn:timerEventDefinition id="x9"/></bpmn:startEvent>');
    expect((await own(timer))['properties eventDefinitions']).toEqual([{ $type: 'bpmn:TimerEventDefinition' }]);
    expect((await own(task('<bpmn:standardLoopCharacteristics/>')))['properties loopCharacteristics']).toEqual({ $type: 'bpmn:StandardLoopCharacteristics' });
  });

  test('an element without id is content, with all it holds', async () => {
    const xml = inProcess('<bpmn:task name="anon"/><bpmn:subProcess><bpmn:task id="inside"/></bpmn:subProcess>');
    expect((await read(xml)).items.map((item) => item.id)).toEqual(['P']);
    expect((await own(xml, 'P'))['properties flowElements']).toEqual([
      { $type: 'bpmn:Task', name: 'anon' },
      { $type: 'bpmn:SubProcess', flowElements: [{ $type: 'bpmn:Task' }] },
    ]);
  });

  test('what is inside an extension element is never an item', async () => {
    const xml = extensions('<x:e><bpmn:task id="inside"/><x:f id="also"/></x:e>');
    expect((await read(xml)).items.map((item) => item.id)).toEqual(['P', 'T']);
  });
});

describe('namespaces', () => {
  const prefixed = task(
    '<bpmn:documentation>line\none</bpmn:documentation><bpmn:extensionElements><x:e a="1" x:b="2"><x:f/></x:e></bpmn:extensionElements>',
    ' x:flag="1"',
  );

  test('other prefixes, a default namespace and CR LF give the same entries', async () => {
    const expected = await read(prefixed);
    const renamed = prefixed.replaceAll('x:', 'other:').replaceAll('xmlns:x=', 'xmlns:other=').replaceAll('bpmn:', 'semantic:').replace('xmlns:bpmn=', 'xmlns:semantic=');
    const defaulted = `<definitions xmlns="${BPMN}" id="D"><process id="P"><task id="T" xmlns:q="urn:x" q:flag="1"><documentation>line\none</documentation><extensionElements><e xmlns="urn:x" xmlns:q="urn:x" a="1" q:b="2"><f/></e></extensionElements></task></process></definitions>`;
    for (const other of [renamed, defaulted, prefixed.replaceAll('\n', '\r\n'), prefixed.replaceAll('\n', '\r')]) {
      expect(await read(other)).toEqual(expected);
    }
    expect(JSON.stringify([...expected.items])).not.toMatch(/ns\d|x:|lila-written/);
  });

  /** A default namespace that also has a prefix of its own: the case where the text is rewritten before reading. */
  const twin = (inside: string, after = ''): string =>
    `<bpmn:definitions ${NS} xmlns="urn:d" xmlns:d="urn:d"><bpmn:process id="P">${inside}<bpmn:task id="T" d:k="1"/></bpmn:process></bpmn:definitions>${after}`;

  test('with such a twin, only tags are rewritten, whatever surrounds them', async () => {
    const around = '<?note <bpmn:task d:k="2"> ?><!-- <x d:k="3"> --><bpmn:documentation><![CDATA[<a d:k="4">]]></bpmn:documentation>';
    expect(await own(twin(around))).toEqual({ 'extensions @{urn:d}k': '1' });
    expect((await own(twin(around), 'P'))['documentation']).toEqual(['<a d:k="4">']);
  });

  // Each of these took seconds when every opener looked for its end by itself: 0.4 MB, 6.8 s.
  test.each([
    ['comments opened in a processing instruction', twin(`<?note ${'<!--'.repeat(200_000)} ?>`), ''],
    ['CDATA opened in a processing instruction', twin(`<?note ${'<![CDATA['.repeat(100_000)} ?>`), ''],
    ['comments never closed', twin('', '<!--'.repeat(200_000)), 'not-xml'],
    ['CDATA never closed', twin('', '<![CDATA['.repeat(100_000)), 'not-xml'],
    ['instructions never closed', twin('', '<?x '.repeat(200_000)), 'not-xml'],
    ['tags and quotes never closed', twin('', '<a x="'.repeat(100_000) + `<"'`.repeat(100_000)), 'not-xml'],
  ])('takes a time that grows with the text: %s', async (_name, xml, reason) => {
    const start = performance.now();
    const found = await modelItems(xml);
    // Tens of milliseconds; looking from every opener, over 8 s for each of the first four.
    expect(performance.now() - start).toBeLessThan(4000);
    expect('reason' in found ? found.reason : '').toBe(reason);
  }, 60_000);

  test('a prefix declared twice for different namespaces, and a prefix like a member of Object', async () => {
    const xml = extensions('<n:a xmlns:n="u1" n:k="1"/><n:a xmlns:n="u2" n:k="2"/><m:b xmlns:m="u1"/><constructor:c xmlns:constructor="urn:c" constructor:d="3"/>');
    expect(Object.keys(await own(xml))).toEqual(['extensions {u1}a', 'extensions {u1}b', 'extensions {u2}a', 'extensions {urn:c}c']);
    expect((await own(xml))['extensions {urn:c}c']).toEqual([{ $name: '{urn:c}c', '@{urn:c}d': '3' }]);
  });
});

describe('what cannot be read (§ 6.1)', () => {
  test.each([
    ['', 'not-xml'],
    ['not a diagram', 'not-xml'],
    [inProcess('').slice(0, -20), 'not-xml'],
    ['<a', 'not-xml'],
    ['<a/>', 'no-definitions'],
    ['<?xml version="1.0"?><definitions/>', 'no-definitions'],
  ])('%j is %s', async (xml, reason) => {
    expect(await modelItems(xml)).toEqual({ reason });
  });

  /** A foreign element `levels` deep, itself included. */
  const nested = (levels: number): string => extensions(`${'<x:e>'.repeat(levels)}${'</x:e>'.repeat(levels)}`);

  test('200 levels of content are read, 201 are too-deep, in file too', async () => {
    expect((await read(nested(200))).items).toHaveLength(2);
    expect(await modelItems(nested(201))).toEqual({ reason: 'too-deep' });
    expect(await modelItems(nested(100_000))).toEqual({ reason: 'too-deep' });
    const inFile = (levels: number): string => doc(`<bpmn:extensionElements>${'<x:e>'.repeat(levels)}${'</x:e>'.repeat(levels)}</bpmn:extensionElements>`);
    expect(await modelItems(inFile(201))).toEqual({ reason: 'too-deep' });
    expect((await read(inFile(200))).file).toHaveLength(1);
  });

  test('a text cut short is not-xml before it is anything else', async () => {
    expect(await modelItems(nested(300).slice(0, -30))).toEqual({ reason: 'not-xml' });
  });

  test('the four reasons have their normative texts in both languages', () => {
    const reasons = ['content-missing', 'not-xml', 'no-definitions', 'too-deep'] as const;
    expect(reasons.map((reason) => unreadableText(reason))).toEqual([
      'the content of this version is not in this copy.',
      'the diagram is not XML, or is cut short.',
      'the file is XML but not a BPMN diagram.',
      'the diagram has content nested more than 200 levels deep.',
    ]);
    expect(reasons.map((reason) => unreadableText(reason, 'es'))).toEqual([
      'el contenido de esta versión no está en esta copia.',
      'el diagrama no es XML, o está cortado.',
      'el archivo es XML pero no un diagrama BPMN.',
      'el diagrama tiene contenido anidado a más de 200 niveles.',
    ]);
  });
});

describe('ids', () => {
  test('a repeated and a reserved id: the rest is read, and the message is in lost', async () => {
    const found = await read(inProcess('<bpmn:task id="constructor" name="a"/><bpmn:task id="constructor" name="b"/><bpmn:task id="__proto__"/><bpmn:task id="toString"/>'));
    expect(found.items.map((item) => [item.id, item.name])).toEqual([['P', undefined], ['constructor', 'a'], ['toString', undefined]]);
    expect(found.lost).toHaveLength(2);
    expect(found.lost[0]).toContain('duplicate ID <constructor>');
    expect(found.lost[1]).toContain('reserved ID <__proto__>');
  });

  test('a reference to nothing and an unknown attribute leave nothing out; an unknown type does', async () => {
    const found = await read(inProcess('<bpmn:task id="T" default="gone" foo="1"/>'));
    expect(found.lost).toEqual([]);
    expect(await own(inProcess('<bpmn:task id="T" default="gone" foo="1"/>'))).toEqual({ 'extensions @foo': '1', 'properties default': 'gone' });
    expect((await read(inProcess('<bpmn:loopCounter/>'))).lost[0]).toContain('unknown type <bpmn:LoopCounter>');
  });

  test('an id that is not an XML name is that of the file, wherever it is', async () => {
    const xml = doc(
      '<bpmn:process id="1 P"><bpmn:laneSet><bpmn:lane id="2 L"><bpmn:flowNodeRef>1 S</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet><bpmn:task id="1 S" name="a&amp;b"><bpmn:documentation>1 S</bpmn:documentation></bpmn:task><bpmn:task id="a&amp;b"/><bpmn:sequenceFlow id="3" sourceRef="1 S" targetRef="a&amp;b"/></bpmn:process>',
    );
    const found = await read(xml);
    expect(found.items.map((item) => item.id)).toEqual(['1 P', '2 L', '1 S', 'a&b', '3']);
    expect(await own(xml, '1 S')).toEqual({ name: 'a&b', documentation: ['1 S'], lane: ['2 L'] });
    expect(await own(xml, '3')).toEqual({ source: '1 S', target: 'a&b' });
    expect([...found.orders.outgoing]).toEqual([['1 S', ['3']]]);
  });

  test('a number is typed from the text of the file, not from a rewritten id', async () => {
    const xml = task('<bpmn:extensionElements><x:e id="1"/></bpmn:extensionElements>', ' startQuantity="1" completionQuantity="1"');
    expect(Object.keys(await own(xml))).toEqual(['extensions {urn:x}e']);
  });

  test('the price of turning back: with the id `1 S`, a name `_1_S` reads as `1 S`', async () => {
    const xml = inProcess('<bpmn:task id="1 S"/><bpmn:task id="T" name="_1_S"/>');
    expect((await itemOf(xml, 'T')).name).toBe('1 S');
  });

  test('rewriting 20,000 ids is one pass over the text, with the same result', () => {
    const ids = Array.from({ length: 20_000 }, (_, index) => `${index} id`);
    const { xml } = sanitizeXmlIds(ids.map((id) => `<a id="${id}"><b>${id}</b></a>`).join(''));
    expect(xml).toContain('<a id="_19999_id"><b>_19999_id</b></a>');
    expect(sanitizeXmlIds('<a id="x>1"><b>x>1</b></a>').xml).toBe('<a id="x_1"><b>x_1</b></a>');
  });
});

describe('cost', () => {
  const tasks = (count: number, id: (index: number) => string): string =>
    inProcess(Array.from({ length: count }, (_, index) => `<bpmn:task id="${id(index)}" name="n"/>`).join(''));

  test('5,000 nested sub-processes are read', async () => {
    const xml = inProcess(`${Array.from({ length: 5000 }, (_, index) => `<bpmn:subProcess id="S${index}">`).join('')}${'</bpmn:subProcess>'.repeat(5000)}`);
    expect((await read(xml)).items).toHaveLength(5001);
  });

  test.each([
    ['ids', (index: number) => `T${index}`],
    ['ids that are not XML names', (index: number) => `${index} T`],
  ])('20,000 tasks with %s take less than 3 times 10,000', async (_name, id) => {
    const time = async (xml: string): Promise<number> => {
      const start = performance.now();
      await read(xml);
      return performance.now() - start;
    };
    const [small, large] = [tasks(10_000, id), tasks(20_000, id)];
    await time(small);
    // In turns, so that a busy moment of the machine falls on both sizes.
    const [one, two]: [number[], number[]] = [[], []];
    for (let round = 0; round < 3; round++) {
      one.push(await time(small));
      two.push(await time(large));
    }
    expect(Math.min(...two)).toBeLessThan(3 * Math.max(Math.min(...one), 50));
  }, 60_000);
});
