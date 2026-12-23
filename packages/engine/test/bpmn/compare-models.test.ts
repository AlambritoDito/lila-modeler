/**
 * #1228, `bpmn/compare-models.ts`: two diagrams of a process element by element (RM-09,
 * `docs/VERSIONS.md` §§ 6.1-6.4 and the model half of § 6.6). Every hostile file is built here.
 * M1, the working draft and the frozen diagram of `constructor` are built as the versions fixture
 * of #1222 builds them, until the test can take them from it.
 */
import { describe, expect, test } from 'vitest';
import { compareModels, type ItemChange, type ModelComparison } from '../../src/bpmn/compare-models.js';
import { autoLayout } from '../../src/bpmn/layout.js';
import { BpmnModdle } from '../../src/bpmn/moddle.js';
import { LILA_MODDLE } from '../../src/bpmn/moddle-extensions.js';
import { processesOf } from '../../src/project/repository.js';
import { HOTEL_CATALOG } from '../project/fixtures/hotel.js';
import { hotelPoolsRepository } from '../project/fixtures/hotel-pools.js';

const BPMN = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const NS = `xmlns:bpmn="${BPMN}" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:bioc="http://bpmn.io/schema/bpmn/biocolor/1.0"`;

const doc = (body: string): string => `<bpmn:definitions ${NS} id="D">${body}</bpmn:definitions>`;
const inProcess = (body: string): string => doc(`<bpmn:process id="P">${body}</bpmn:process>`);

type Compared = Extract<ModelComparison, { items: unknown }>;

async function compare(before: string, after: string): Promise<Compared> {
  const found = await compareModels(before, after);
  if ('unreadable' in found) throw new Error(JSON.stringify(found.unreadable));
  return found;
}
/** An item of the answer, its members in the order of § 6.6. */
const item = (id: string, change: ItemChange['change'], type: string, { name, parent, fields = [], visual = [] }: Partial<ItemChange> = {}): ItemChange => ({
  id, change, type, ...(name === undefined ? {} : { name }), ...(parent === undefined ? {} : { parent }), fields, visual,
});
const NOTHING = { file: [], totals: { added: 0, removed: 0, changed: 0, visual: 0 }, items: [] };

function replace(text: string, from: string | RegExp, to: string): string {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`the fixture found no ${String(from)}`);
  return out;
}

const [checkIn, billing] = processesOf(hotelPoolsRepository(HOTEL_CATALOG));
const m1 = await autoLayout(checkIn!.model.xml);
let draft = replace(m1, /<bpmn:task id="Task_Verify" name="Verify booking">/, '<bpmn:userTask id="Task_Verify" name="Verify booking">\n      <bpmn:documentation>Ask for the booking code.</bpmn:documentation>');
draft = replace(draft, /(<bpmn:userTask id="Task_Verify"[\s\S]*?)<\/bpmn:task>/, '$1</bpmn:userTask>');
draft = replace(draft, /\n *<lila:responsibility type="I" roleRef="[^"]*" \/>/, '');
draft = replace(draft, /<bpmn:callActivity id="Call_Bill"[^>]*>([\s\S]*?)<\/bpmn:callActivity>/, '<bpmn:task id="Task_Key" name="Hand over the key">$1</bpmn:task>');
draft = draft.replaceAll('Call_Bill', 'Task_Key');
draft = replace(draft, 'x="807"', 'x="857"');
draft = replace(draft, /(<bpmndi:BPMNEdge[^>]*bpmnElement="Flow_5"[\s\S]*?)x="807"/, '$1x="857"');
const audited = replace(
  replace(m1, 'name="Verify booking"', 'name="Check booking"'),
  /(<bpmn:task id="Task_Verify"[\s\S]*?)(\n *<\/bpmn:extensionElements>)/,
  '$1\n        <lila:systemRef ref="system-h0pms00000a1" />$2',
);

describe('the versions fixture (#1222)', () => {
  const [informed, responsible] = ['responsibility:I role-h8ad7t0r3x5q', 'responsibility:R role-h7bl1l5g4c2k'];
  const P = 'Process_CheckIn';

  test('M1 against the working draft', async () => {
    const found = await compare(m1, draft);
    expect(found.incomplete).toBeUndefined();
    expect(found.file).toEqual([]);
    expect(found.totals).toEqual({ added: 1, removed: 1, changed: 4, visual: 1 });
    expect(found.items).toEqual([
      item('Task_Key', 'added', 'bpmn:Task', { name: 'Hand over the key', parent: P }),
      item('Call_Bill', 'removed', 'bpmn:CallActivity', { name: 'Bill the stay', parent: P }),
      item('Task_Verify', 'changed', 'bpmn:UserTask', {
        name: 'Verify booking', parent: P,
        fields: [
          { field: 'type', before: 'bpmn:Task', after: 'bpmn:UserTask' },
          { field: 'documentation', after: ['Ask for the booking code.'] },
        ],
      }),
      item('Task_Payment', 'changed', 'bpmn:Task', {
        name: expect.any(String) as unknown as string, parent: P,
        fields: [{ field: 'references', before: [informed!, responsible!], after: [responsible!] }],
      }),
      item('Flow_4', 'changed', 'bpmn:SequenceFlow', { parent: P, fields: [{ field: 'target', before: 'Call_Bill', after: 'Task_Key' }] }),
      item('Flow_5', 'changed', 'bpmn:SequenceFlow', { parent: P, fields: [{ field: 'source', before: 'Call_Bill', after: 'Task_Key' }], visual: ['route'] }),
      item('End_1', 'visual', 'bpmn:EndEvent', { parent: P, visual: ['position'] }),
    ]);
  });

  test('with the sides swapped', async () => {
    const [there, back] = [await compare(m1, draft), await compare(draft, m1)];
    expect(back.totals).toEqual(there.totals);
    expect(back.items.slice(0, 2).map(({ id, change }) => [id, change])).toEqual([['Call_Bill', 'added'], ['Task_Key', 'removed']]);
    expect(back.items.slice(2)).toEqual(
      there.items.slice(2).map((found) => ({
        ...found,
        type: found.id === 'Task_Verify' ? 'bpmn:Task' : found.type,
        fields: found.fields.map(({ before, after, ...rest }) => ({
          ...rest, ...(after === undefined ? {} : { before: after }), ...(before === undefined ? {} : { after: before }),
        })),
      })),
    );
  });

  test('`constructor` against 1.0', async () => {
    const found = await compare(audited, m1);
    expect(found.items).toEqual([
      item('Task_Verify', 'changed', 'bpmn:Task', {
        name: 'Verify booking', parent: P,
        fields: [
          { field: 'name', before: 'Check booking', after: 'Verify booking' },
          { field: 'references', before: expect.arrayContaining(['systemRef system-h0pms00000a1']) as unknown as string[], after: expect.not.arrayContaining(['systemRef system-h0pms00000a1']) as unknown as string[] },
        ],
      }),
    ]);
  });
});

test('the example of § 6.6, to the byte', async () => {
  const before = inProcess(
    '<bpmn:startEvent id="S" /><bpmn:task id="Check" name="Check in"><bpmn:extensionElements><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:task><bpmn:task id="Pay" name="Pay" /><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" /><bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="Pay" />',
  );
  const after = inProcess(
    '<bpmn:startEvent id="S"><bpmn:timerEventDefinition id="x9"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:startEvent><bpmn:userTask id="Check" name="Check in"><bpmn:documentation>Ask for the booking.</bpmn:documentation>\n  <bpmn:extensionElements><lila:systemRef ref="system-2" /><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:userTask><bpmn:endEvent id="E" name="Done" /><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" /><bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="E" />',
  );
  expect(JSON.stringify(await compareModels(before, after))).toBe(
    JSON.stringify({
      file: [],
      totals: { added: 1, removed: 1, changed: 3, visual: 0 },
      items: [
        { id: 'E', change: 'added', type: 'bpmn:EndEvent', name: 'Done', parent: 'P', fields: [], visual: [] },
        { id: 'Pay', change: 'removed', type: 'bpmn:Task', name: 'Pay', parent: 'P', fields: [], visual: [] },
        { id: 'S', change: 'changed', type: 'bpmn:StartEvent', parent: 'P', fields: [
          { field: 'properties', path: 'eventDefinitions', after: [
            { $type: 'bpmn:TimerEventDefinition', timeDuration: { $type: 'bpmn:Expression', body: 'PT1H' } }] }], visual: [] },
        { id: 'Check', change: 'changed', type: 'bpmn:UserTask', name: 'Check in', parent: 'P', fields: [
          { field: 'type', before: 'bpmn:Task', after: 'bpmn:UserTask' },
          { field: 'documentation', after: ['Ask for the booking.'] },
          { field: 'references', before: ['systemRef system-1'], after: ['systemRef system-1', 'systemRef system-2'] }], visual: [] },
        { id: 'F2', change: 'changed', type: 'bpmn:SequenceFlow', parent: 'P', fields: [
          { field: 'target', before: 'Pay', after: 'E' }], visual: [] },
      ],
    }),
  );
});

describe('the lane sets of § 6.3', () => {
  const before = inProcess('<bpmn:task id="T" />');
  const lanes = (name: string, spare: string, inside = ''): string =>
    inProcess(`<bpmn:laneSet id="LS"${name}><bpmn:lane id="L" name="Front desk"><bpmn:flowNodeRef>T</bpmn:flowNodeRef>${inside}</bpmn:lane>${spare}</bpmn:laneSet><bpmn:task id="T" />`);
  const full = lanes(' name="Areas"', '<bpmn:lane name="Spare" />');
  const items = (laneSet: object): ItemChange[] => [
    item('L', 'added', 'bpmn:Lane', { name: 'Front desk', parent: 'P' }),
    item('P', 'changed', 'bpmn:Process', { fields: [{ field: 'properties', path: 'laneSets', after: [laneSet as never] }] }),
    item('T', 'changed', 'bpmn:Task', { parent: 'P', fields: [{ field: 'lane', after: ['L'] }] }),
  ];

  test('with a name and a spare lane, and without them', async () => {
    const whole = { $type: 'bpmn:LaneSet', lanes: [{ $type: 'bpmn:Lane', name: 'Spare' }], name: 'Areas' };
    expect(JSON.stringify((await compare(before, full)).items)).toBe(JSON.stringify(items(whole)));
    expect((await compare(before, lanes('', ''))).items).toEqual(items({ $type: 'bpmn:LaneSet' }));
  });

  test('an empty childLaneSet is an object on the lane', async () => {
    const found = await compare(full, lanes(' name="Areas"', '<bpmn:lane name="Spare" />', '<bpmn:childLaneSet />'));
    expect(found.items).toEqual([
      item('L', 'changed', 'bpmn:Lane', { name: 'Front desk', parent: 'P', fields: [{ field: 'properties', path: 'childLaneSet', after: { $type: 'bpmn:LaneSet' } }] }),
    ]);
  });

  test('renaming a lane changes it alone; moving an element between two lanes with an id changes it alone', async () => {
    expect((await compare(full, full.replace('Front desk', 'Desk'))).items.map((found) => found.id)).toEqual(['L']);
    const two = (first: string, second: string): string =>
      inProcess(`<bpmn:laneSet><bpmn:lane id="A">${first}</bpmn:lane><bpmn:lane id="B">${second}</bpmn:lane></bpmn:laneSet><bpmn:task id="T" />`);
    const ref = '<bpmn:flowNodeRef>T</bpmn:flowNodeRef>';
    expect((await compare(two(ref, ''), two('', ref))).items).toEqual([
      item('T', 'changed', 'bpmn:Task', { parent: 'P', fields: [{ field: 'lane', before: ['A'], after: ['B'] }] }),
    ]);
  });
});

describe('order (§ 6.3)', () => {
  const flow = (id: string, from: string, to: string): string => `<bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}"/>`;
  const boundary = (id: string): string => `<bpmn:boundaryEvent id="${id}" attachedToRef="T"/>`;
  const start = (id: string): string => `<bpmn:startEvent id="${id}"/>`;
  const order = (path: string, first: string, second: string) => ({ field: 'order', path, before: [first, second], after: [second, first] });

  test.each([
    ['outgoing', 'X', '<bpmn:exclusiveGateway id="X"><bpmn:outgoing>F1</bpmn:outgoing><bpmn:outgoing>F2</bpmn:outgoing></bpmn:exclusiveGateway>', flow('F1', 'X', 'a'), flow('F2', 'X', 'b')],
    ['boundaryEvents', 'T', '<bpmn:task id="T"/>', boundary('F1'), boundary('F2')],
    ['startEvents', 'P', '', start('F1'), start('F2')],
  ])('%s', async (path, owner, host, first, second) => {
    const found = await compare(inProcess(host + first + second), inProcess(host + second + first));
    expect(found.items.map(({ id, change, fields }) => ({ id, change, fields }))).toEqual([
      { id: owner, change: 'changed', fields: [order(path, 'F1', 'F2')] },
    ]);
  });

  test('processes, in `file`', async () => {
    const [first, second] = ['<bpmn:process id="F1"/>', '<bpmn:process id="F2"/>'];
    expect(await compare(doc(first! + second!), doc(second! + first!))).toEqual({ ...NOTHING, file: [order('processes', 'F1', 'F2')] });
  });

  test('over the ids that both sides have: one added in front, or moved to another source, is not a reordering', async () => {
    const [one, two, three] = [flow('F1', 'X', 'a'), flow('F2', 'X', 'b'), flow('F3', 'X', 'c')];
    expect((await compare(inProcess(one! + two!), inProcess(three! + one! + two!))).items.map((found) => found.id)).toEqual(['F3']);
    expect((await compare(inProcess(one! + two!), inProcess(two!.replace('"X"', '"Y"') + one!))).items.map((found) => found.id)).toEqual(['F2']);
    const swapped = await compare(inProcess(`<bpmn:task id="X"/>${one}${two}`), inProcess(`<bpmn:task id="X"/>${three}${two}${one}`));
    expect(swapped.items.find((found) => found.id === 'X')!.fields).toEqual([order('outgoing', 'F1', 'F2')]);
  });

  test('any other reordering gives nothing: 30 random ones on each of six models', async () => {
    let seed = 1228;
    const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
    type El = { $type: string; id: string; [key: string]: unknown };
    const moddle = BpmnModdle(LILA_MODDLE);
    /** Shuffles `list`, then puts the elements of each order back in their first order, in the places they hold. */
    const shuffle = (list: El[] | undefined, kept: (el: El) => string | undefined): void => {
      if (list === undefined) return;
      const first = [...list];
      for (let at = list.length - 1; at > 0; at--) {
        const from = random(at + 1);
        [list[at], list[from]] = [list[from]!, list[at]!];
      }
      const queues = new Map<string, El[]>();
      for (const el of first) {
        const key = kept(el);
        if (key !== undefined) queues.set(key, [...(queues.get(key) ?? []), el]);
      }
      list.forEach((el, at) => {
        const key = kept(el);
        if (key !== undefined) list[at] = queues.get(key)!.shift()!;
      });
    };
    const orderOf = (el: El): string | undefined => {
      if (el.$type === 'bpmn:SequenceFlow') return `flow ${(el['sourceRef'] as El).id}`;
      if (el.$type === 'bpmn:BoundaryEvent') return `boundary ${(el['attachedToRef'] as El).id}`;
      if (el.$type === 'bpmn:Process') return 'process';
      return el.$type === 'bpmn:StartEvent' ? 'start' : undefined;
    };
    const reordered = async (xml: string): Promise<string> => {
      const { rootElement } = await moddle.fromXML(xml);
      const walk = (el: El): void => {
        for (const name of ['rootElements', 'flowElements', 'artifacts', 'participants', 'messageFlows', 'lanes', 'planeElement']) {
          const list = el[name] as El[] | undefined;
          shuffle(list, orderOf);
          list?.forEach(walk);
        }
        for (const lanes of (el['laneSets'] as El[] | undefined) ?? []) walk(lanes);
        if (el['plane'] !== undefined) walk(el['plane'] as El);
        (el['diagrams'] as El[] | undefined)?.forEach(walk);
      };
      walk(rootElement as unknown as El);
      return (await moddle.toXML(rootElement)).xml;
    };

    const rich = doc(
      '<bpmn:message id="M"/><bpmn:collaboration id="C"><bpmn:participant id="PA" processRef="P"/><bpmn:participant id="QA" processRef="Q"/><bpmn:messageFlow id="MF" sourceRef="T" targetRef="QA"/></bpmn:collaboration><bpmn:process id="P"><bpmn:laneSet id="LS"><bpmn:lane id="A"><bpmn:flowNodeRef>T</bpmn:flowNodeRef><bpmn:flowNodeRef>X</bpmn:flowNodeRef></bpmn:lane><bpmn:lane id="B"/></bpmn:laneSet><bpmn:startEvent id="S1"/><bpmn:startEvent id="S2"/><bpmn:task id="T"/><bpmn:boundaryEvent id="B1" attachedToRef="T"/><bpmn:boundaryEvent id="B2" attachedToRef="T"/><bpmn:exclusiveGateway id="X"/><bpmn:task id="U"/><bpmn:sequenceFlow id="F0" sourceRef="S1" targetRef="X"/><bpmn:sequenceFlow id="F1" sourceRef="X" targetRef="T"/><bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="U"/><bpmn:sequenceFlow id="F3" sourceRef="S2" targetRef="U"/><bpmn:textAnnotation id="N"><bpmn:text>n</bpmn:text></bpmn:textAnnotation><bpmn:association id="As" sourceRef="T" targetRef="N"/></bpmn:process><bpmn:process id="Q"/><bpmn:message id="M2"/>',
    );
    for (const model of [m1, draft, audited, await autoLayout(billing!.model.xml), await autoLayout(rich), rich]) {
      for (let round = 0; round < 30; round++) expect(await compare(model, await reordered(model))).toEqual(NOTHING);
    }
  }, 60_000);
});

describe('each row of the table of § 6.4', () => {
  const shape = (bounds: string, label: string, attributes = ''): string =>
    `<bpmndi:BPMNShape bpmnElement="T"${attributes}><dc:Bounds ${bounds}/><bpmndi:BPMNLabel><dc:Bounds ${label}/></bpmndi:BPMNLabel></bpmndi:BPMNShape>`;
  const edge = (x: number): string =>
    `<bpmndi:BPMNEdge bpmnElement="T"><di:waypoint x="1" y="2"/><di:waypoint x="${x}" y="4"/></bpmndi:BPMNEdge>`;
  const drawn = (...shapes: string[]): string =>
    doc(`<bpmn:process id="P"><bpmn:task id="T"/></bpmn:process><bpmndi:BPMNDiagram><bpmndi:BPMNPlane bpmnElement="P">${shapes.join('')}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`);
  const BOUNDS = 'x="10" y="20" width="100" height="80"';
  const LABEL = 'x="1" y="1" width="50" height="14"';
  const base = drawn(shape(BOUNDS, LABEL));
  const visual = async (before: string, after: string): Promise<string[] | undefined> => {
    const found = await compare(before, after);
    if (found.items.length === 0) return undefined;
    expect(found.items).toEqual([item('T', 'visual', 'bpmn:Task', { parent: 'P', visual: found.items[0]!.visual })]);
    return found.items[0]!.visual;
  };

  test.each([
    ['position', drawn(shape(BOUNDS.replace('x="10"', 'x="11"'), LABEL))],
    ['size', drawn(shape(BOUNDS.replace('height="80"', 'height="81"'), LABEL))],
    ['label', drawn(shape(BOUNDS, LABEL.replace('50', '60')))],
    ['appearance', drawn(shape(BOUNDS, LABEL, ' isMarkerVisible="true"'))],
    ['appearance', drawn(shape(BOUNDS, LABEL, ' bioc:fill="#fff"'))],
    ['drawn', drawn()],
    ['drawn', drawn(shape(BOUNDS, LABEL), shape(BOUNDS, LABEL))],
  ])('%s alone', async (aspect, after) => {
    expect(await visual(base, after)).toEqual([aspect]);
  });

  test('route alone', async () => {
    expect(await visual(drawn(edge(3)), drawn(edge(5)))).toEqual(['route']);
  });

  test('the six together, in the order of the table', async () => {
    const after = drawn(shape('x="0" y="20" width="1" height="80"', 'x="2" y="1" width="50" height="14"', ' isExpanded="true"'), edge(5), edge(5));
    expect(await visual(drawn(shape(BOUNDS, LABEL), edge(3)), after)).toEqual(['drawn', 'position', 'size', 'route', 'label', 'appearance']);
  });

  test('numbers are compared as numbers; an empty label, the ids of the diagram and another diagram order say nothing', async () => {
    expect(await visual(base, drawn(shape('x="10.0" y="2e1" width="100" height="80"', LABEL, ' id="other"')))).toBeUndefined();
    expect(await visual(drawn('<bpmndi:BPMNShape bpmnElement="T"/>'), drawn('<bpmndi:BPMNShape bpmnElement="T"><bpmndi:BPMNLabel/></bpmndi:BPMNShape>'))).toBeUndefined();
  });

  test('content of the diagram nested more than 200 levels is too-deep', async () => {
    const deep = drawn(`<bpmndi:BPMNShape bpmnElement="T"><di:extension>${'<z:a xmlns:z="urn:z">'.repeat(5000)}${'</z:a>'.repeat(5000)}</di:extension></bpmndi:BPMNShape>`);
    expect(await compareModels(base, deep)).toEqual({ unreadable: [{ side: 'after', reason: 'too-deep' }] });
  });
});

describe('the same, and not the same', () => {
  test('an empty timer changed for an empty signal, a loop marker added; a default written out gives nothing', async () => {
    const xml = (event: string, loop: string): string =>
      inProcess(`<bpmn:startEvent id="S"><bpmn:${event}EventDefinition/></bpmn:startEvent><bpmn:task id="T">${loop}</bpmn:task>`);
    expect((await compare(xml('timer', ''), xml('signal', '<bpmn:standardLoopCharacteristics/>'))).items.map((found) => found.fields)).toEqual([
      [{ field: 'properties', path: 'eventDefinitions', before: [{ $type: 'bpmn:TimerEventDefinition' }], after: [{ $type: 'bpmn:SignalEventDefinition' }] }],
      [{ field: 'properties', path: 'loopCharacteristics', after: { $type: 'bpmn:StandardLoopCharacteristics' } }],
    ]);
    const plain = inProcess('<bpmn:task id="T"/>');
    expect(await compare(plain, plain.replace('id="P"', 'id="P" isExecutable="false"').replace('id="T"', 'id="T" isForCompensation="false" startQuantity="1"'))).toEqual(NOTHING);
  });

  test('other prefixes, CR LF, and written again by the BPMN library', async () => {
    const moddle = BpmnModdle(LILA_MODDLE);
    const written = (await moddle.toXML((await moddle.fromXML(draft)).rootElement, { format: true })).xml;
    const prefixed = draft.replace(/(<\/?|xmlns:)bpmn(?=[:=])/g, '$1b');
    expect(prefixed).not.toBe(draft);
    for (const other of [prefixed, draft.replaceAll('\n', '\r\n'), written]) expect(await compare(draft, other)).toEqual(NOTHING);
  });

  test('the same bytes twice give the same answer', async () => {
    expect(await compare(draft, draft)).toEqual(NOTHING);
    expect(JSON.stringify(await compare(m1, draft))).toBe(JSON.stringify(await compare(m1, draft)));
  });

  test('ids of Object.prototype, `__proto__` and ids that are not XML names', async () => {
    const xml = (name: string): string =>
      inProcess(['constructor', 'toString', 'hasOwnProperty', '1 S'].map((id) => `<bpmn:task id="${id}" name="${name}"/>`).join(''));
    const found = await compare(xml('a'), xml('b'));
    expect(found.items.map((change) => change.id)).toEqual(['constructor', 'toString', 'hasOwnProperty', '1 S']);
    expect((await compare(inProcess('<bpmn:task id="__proto__"/>'), inProcess(''))).incomplete).toEqual([
      { side: 'before', lost: [expect.stringContaining('reserved ID <__proto__>')] },
    ]);
  });
});

describe('a side that cannot be read, or is read with losses', () => {
  const fine = inProcess('');

  test('unreadable, and no other member; both sides, before first', async () => {
    expect(await compareModels(fine, '<bpmn:definitions')).toEqual({ unreadable: [{ side: 'after', reason: 'not-xml' }] });
    expect(await compareModels('<a/>', 'no')).toEqual({ unreadable: [{ side: 'before', reason: 'no-definitions' }, { side: 'after', reason: 'not-xml' }] });
  });

  test('a repeated id: compared, and the message names the id of the file', async () => {
    const twice = inProcess('<bpmn:task id="1 T"/><bpmn:task id="1 T" name="x"/>');
    const found = await compare(twice, inProcess('<bpmn:task id="1 T"/>'));
    expect(found.items).toEqual([]);
    expect(found.incomplete).toEqual([{ side: 'before', lost: [expect.stringContaining('duplicate ID <1 T>')] }]);
  });

  test('two spellings of one id are a repeated id, and the change of the first is not hidden by the second', async () => {
    const xml = (name: string): string => inProcess(`<bpmn:task id="a&amp;b" name="${name}"/><bpmn:task id="a&#38;b" name="2"/>`);
    const found = await compare(xml('1'), xml('3'));
    expect(found.items.map((change) => change.fields)).toEqual([[{ field: 'name', before: '1', after: '3' }]]);
    expect(found.incomplete).toEqual(['before', 'after'].map((side) => ({ side, lost: ['duplicate ID <a&b>'] })));
  });

  test('a child that BPMN allows once, written twice, is listed: the reader keeps one and says nothing', async () => {
    const once = (second: string): string =>
      inProcess(`<bpmn:task id="T"><bpmn:dataInputAssociation id="a"><bpmn:targetRef>x</bpmn:targetRef>${second}</bpmn:dataInputAssociation></bpmn:task>`);
    const found = await compare(once('<bpmn:targetRef>y</bpmn:targetRef>'), once(''));
    expect(found.incomplete).toEqual([{ side: 'before', lost: ['repeated element <bpmn:targetRef> in <bpmn:DataInputAssociation>'] }]);
    // The one kept is the last, as the reader keeps it.
    expect(found.items.map((change) => change.id)).toEqual(['T']);

    const loops = inProcess('<bpmn:task id="T"><bpmn:standardLoopCharacteristics/><bpmn:multiInstanceLoopCharacteristics/></bpmn:task>');
    expect((await compare(loops, loops)).incomplete).toEqual(
      ['before', 'after'].map((side) => ({ side, lost: ['repeated element <bpmn:loopCharacteristics> in <bpmn:Task>'] })),
    );
  });

  test('no message names a prefix that the file does not have', async () => {
    const xml = `<bpmn:definitions xmlns:bpmn="${BPMN}" xmlns="urn:u" xmlns:x="urn:u"><bpmn:process id="P"><bpmn:task id="T" x:a="1" x:a="2"/></bpmn:process></bpmn:definitions>`;
    expect((await compare(xml, fine)).incomplete![0]!.lost).toEqual([expect.stringContaining('attribute <x:a> already defined')]);
  });
});

describe('cost', () => {
  const model = (count: number, changed: number): string => {
    const each = (make: (index: number) => string): string => Array.from({ length: count }, (_, index) => make(index)).join('');
    return doc(
      `<bpmn:process id="P">${each((index) => `<bpmn:task id="T${index}" name="${index < changed ? 'new' : 'n'}"/>`)}</bpmn:process>` +
        `<bpmndi:BPMNDiagram><bpmndi:BPMNPlane bpmnElement="P">${each((index) => `<bpmndi:BPMNShape bpmnElement="T${index}"><dc:Bounds x="${index}" y="0" width="100" height="80"/></bpmndi:BPMNShape>`)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`,
    );
  };

  test('20,000 tasks against a copy with 100 changes take less than 3 times 10,000', async () => {
    const time = async (count: number, before: string, after: string): Promise<number> => {
      const start = performance.now();
      expect((await compare(before, after)).totals.changed).toBe(count);
      return performance.now() - start;
    };
    const [small, large] = [[model(10_000, 0), model(10_000, 100)], [model(20_000, 0), model(20_000, 100)]] as const;
    await time(100, ...small);
    // In turns, so that a busy moment of the machine falls on both sizes.
    const [one, two]: [number[], number[]] = [[], []];
    for (let round = 0; round < 3; round++) {
      one.push(await time(100, ...small));
      two.push(await time(100, ...large));
    }
    expect(Math.min(...two)).toBeLessThan(3 * Math.max(Math.min(...one), 50));
  }, 60_000);

  test('two models with 5,000 nested sub-processes finish', async () => {
    const nested = (name: string): string =>
      inProcess(`${Array.from({ length: 5000 }, (_, index) => `<bpmn:subProcess id="S${index}">`).join('')}<bpmn:task id="T" name="${name}"/>${'</bpmn:subProcess>'.repeat(5000)}`);
    expect((await compare(nested('a'), nested('b'))).totals).toEqual({ added: 0, removed: 0, changed: 1, visual: 0 });
  });
});
