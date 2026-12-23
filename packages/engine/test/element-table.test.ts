/**
 * The element table of one process (#821): rows from the process document's own walk, reference
 * columns with their companions, `next`, and the CSV/XLSX writers with their report.
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { parseBpmn, readAnnotations } from '../src/bpmn/index.js';
import { ELEMENT_TABLE_COLUMNS, elementTable, elementTableCells, elementTableCsv, elementTableWorkbook, sequenceFlowsOf, type ElementTable, type ElementTableContext } from '../src/element-table.js';
import { buildProcessDocument, flowOrder, raciMatrix, type ProcessDocumentInput } from '../src/process-document.js';
import type { CatalogObject } from '../src/project/index.js';
import { readCsv, readWorkbook } from '../src/xlsx-read.js';
import { CHECK_IN_XML, TABLES_CATALOG } from './project/fixtures/hotel-tables.js';

async function inputOf(xml: string, catalog?: readonly CatalogObject[]): Promise<ProcessDocumentInput> {
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {});
  const annotations = await readAnnotations(xml);
  return { ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: 'T', date: '2026-12-08', ...(catalog === undefined ? {} : { catalog }) };
}

const CHECK_IN: ElementTableContext = {
  process: { id: 'process-h1chk1n0a2b3', slug: 'check-in', name: 'Check-in' },
  catalog: TABLES_CATALOG,
  calls: (id) => (id === 'Call_Bill' ? { slug: 'billing', name: 'Billing' } : null),
  xml: CHECK_IN_XML,
};

/** The flattened cells of the row `id`, by column key. */
function cellsOf(table: ElementTable, id: string): Record<string, unknown> {
  const index = table.rows.findIndex((row) => row.id === id);
  const cells = elementTableCells(table)[index]!;
  return Object.fromEntries(table.columns.map((key, i) => [key, cells[i]]));
}

/** The rows `readWorkbook` gives back, padded with `null` to `width`: an empty cell is not written. */
const padded = (rows: readonly (readonly unknown[])[], width: number): unknown[][] =>
  rows.map((row) => [...row, ...Array<null>(width - row.length).fill(null)]);

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

/** A one-pool model whose body is `body` (start `Start_1` first). */
function model(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_1" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
${body}
  </bpmn:process>
</bpmn:definitions>
`;
}

describe('elementTable on check-in (#821)', async () => {
  const input = await inputOf(CHECK_IN_XML, TABLES_CATALOG);
  const table = elementTable(input, CHECK_IN);

  test('six rows in the document order, which is flowOrder', () => {
    const ids = ['Start_1', 'Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill', 'End_1'];
    expect(table.rows.map((row) => row.id)).toEqual(ids);
    expect(flowOrder(input.ir)).toEqual(ids);
    const headings = buildProcessDocument(input).blocks.flatMap((b) => (b.kind === 'heading' && b.level === 2 ? [b.text] : []));
    expect(headings).toEqual(table.rows.map((row) => row.name));
  });

  test('the columns, in order', () => {
    expect(table.columns).toEqual([
      'process', 'id', 'name', 'type', 'lane', 'subprocess', 'documentation',
      'R', 'R.name', 'A', 'A.name', 'C', 'C.name', 'I', 'I.name',
      'systemRef', 'systemRef.name', 'documentRef', 'documentRef.name', 'riskRef', 'riskRef.name',
      'controlRef', 'controlRef.name', 'kpiRef', 'kpiRef.name', 'input', 'input.name', 'output', 'output.name',
      'calls', 'next', 'attributes',
    ]);
  });

  test('Task_Payment: arrays in the row, joined cells, [id] for an unresolved reference', () => {
    const row = table.rows.find((r) => r.id === 'Task_Payment')!;
    expect(row.systemRef).toEqual({ ids: ['constructor', 'system-h9pms4b7k2xw'], names: ['Key card encoder', 'Property management system'] });
    expect(cellsOf(table, 'Task_Payment')).toMatchObject({
      process: 'check-in', type: 'task', lane: 'Cashier',
      R: 'role-h7bl1l5g4c2k', 'R.name': 'Billing clerk', I: 'role-h8ad7t0r3x5q', 'I.name': 'Auditor',
      A: null, 'A.name': null, C: null, 'C.name': null,
      systemRef: 'constructor; system-h9pms4b7k2xw', 'systemRef.name': 'Key card encoder; Property management system',
      output: 'document-h2nv0c3t1pqa', 'output.name': 'Invoice template',
      documentRef: 'document-h0gh0st0000d', 'documentRef.name': '[document-h0gh0st0000d]',
      next: 'Bill the stay', calls: null, attributes: null,
    });
  });

  test('Call_Bill is a callActivity calling billing; Task_Greet has its documentation; End_1 has no next', () => {
    expect(cellsOf(table, 'Call_Bill')).toMatchObject({ type: 'callActivity', calls: 'billing', R: null });
    expect(cellsOf(table, 'Task_Greet')).toMatchObject({ documentation: 'Welcome the guest and ask for the booking reference.' });
    expect(cellsOf(table, 'End_1')).toMatchObject({ type: 'endEvent', next: null });
    expect(cellsOf(table, 'Start_1')).toMatchObject({ type: 'startEvent', lane: 'Reception desk', next: 'Greet guest' });
  });

  test('the system id `constructor` reads its name, never a function', () => {
    expect(table.rows.find((r) => r.id === 'Task_Payment')!.systemRef.names[0]).toBe('Key card encoder');
  });

  test('raciMatrix of check-in is unchanged (tables.out of the issue)', () => {
    expect(raciMatrix(input)).toEqual({
      roles: ['role-h5rc9p4t1n6s', 'role-h6sh3f8t2s7v', 'role-h7bl1l5g4c2k', 'role-h8ad7t0r3x5q'],
      rows: [
        { id: 'Task_Greet', name: 'Greet guest', lane: 'Reception desk', responsibilities: [{ type: 'R', roleRef: 'role-h5rc9p4t1n6s' }], cells: { 'role-h5rc9p4t1n6s': 'R' } },
        { id: 'Task_Verify', name: 'Verify booking', lane: 'Reception desk', responsibilities: [{ type: 'R', roleRef: 'role-h5rc9p4t1n6s' }, { type: 'A', roleRef: 'role-h6sh3f8t2s7v' }], cells: { 'role-h5rc9p4t1n6s': 'R', 'role-h6sh3f8t2s7v': 'A' } },
        { id: 'Task_Payment', name: 'Take payment', lane: 'Cashier', responsibilities: [{ type: 'R', roleRef: 'role-h7bl1l5g4c2k' }, { type: 'I', roleRef: 'role-h8ad7t0r3x5q' }], cells: { 'role-h7bl1l5g4c2k': 'R', 'role-h8ad7t0r3x5q': 'I' } },
      ],
    });
  });

  test('XLSX: readWorkbook gives the columns and the cells back; CSV and XLSX are deterministic', () => {
    const { bytes, report } = elementTableWorkbook(table);
    expect(report).toEqual({ lossy: [], tooLong: [] });
    const sheets = readWorkbook(bytes);
    expect(sheets.map((s) => s.name)).toEqual(['elements']);
    expect(padded(sheets[0]!.rows, table.columns.length)).toEqual([table.columns, ...elementTableCells(table)]);
    expect(sha(elementTableWorkbook(elementTable(input, CHECK_IN)).bytes)).toBe(sha(bytes));
    expect(elementTableCsv(elementTable(input, CHECK_IN)).text).toBe(elementTableCsv(table).text);
  });
});

describe('elementTable cells (#821)', () => {
  test('a gateway lists its flows by name, the default flow marked', async () => {
    const xml = model(`    <bpmn:startEvent id="Start_1"><bpmn:outgoing>F0</bpmn:outgoing></bpmn:startEvent>
    <bpmn:exclusiveGateway id="Gw_1" name="Valid?" default="F2"><bpmn:incoming>F0</bpmn:incoming><bpmn:outgoing>F1</bpmn:outgoing><bpmn:outgoing>F2</bpmn:outgoing></bpmn:exclusiveGateway>
    <bpmn:task id="Task_A" name="Approve"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing></bpmn:task>
    <bpmn:task id="Task_R" name="Reject"><bpmn:incoming>F2</bpmn:incoming><bpmn:outgoing>F4</bpmn:outgoing></bpmn:task>
    <bpmn:endEvent id="End_1"><bpmn:incoming>F3</bpmn:incoming><bpmn:incoming>F4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F0" sourceRef="Start_1" targetRef="Gw_1" />
    <bpmn:sequenceFlow id="F1" name="Yes" sourceRef="Gw_1" targetRef="Task_A"><bpmn:conditionExpression>true</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" name="No" sourceRef="Gw_1" targetRef="Task_R" />
    <bpmn:sequenceFlow id="F3" sourceRef="Task_A" targetRef="End_1" />
    <bpmn:sequenceFlow id="F4" sourceRef="Task_R" targetRef="End_1" />`);
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
    expect(cellsOf(table, 'Gw_1')).toMatchObject({ type: 'exclusiveGateway', next: 'Yes → Approve; No → Reject (default)' });
    expect(table.rows.find((r) => r.id === 'Gw_1')!.next).toEqual([
      { flow: 'Yes', target: 'Task_A', targetName: 'Approve', isDefault: false },
      { flow: 'No', target: 'Task_R', targetName: 'Reject', isDefault: true },
    ]);
    // An unnamed end is named by its id.
    expect(cellsOf(table, 'Task_A')).toMatchObject({ next: 'End_1' });
  });

  test('a name with `; ` stays one entry in the row; names with <, &, quotes and newlines come out intact', async () => {
    const odd = 'A <b> & "c" \'d\'\nline two';
    const catalog: CatalogObject[] = [
      { type: 'system', id: 'system-desk', name: 'Desk; front', revision: 1 },
      { type: 'role', id: 'constructor', name: odd, revision: 1 },
    ];
    const xml = model(`    <bpmn:task id="Task_Odd" name="${odd.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;').replaceAll('\n', '&#10;')}">
      <bpmn:documentation>=SUM(A1)</bpmn:documentation>
      <bpmn:extensionElements><lila:responsibility type="R" roleRef="constructor" /><lila:systemRef ref="system-desk" /><lila:riskRef ref="risk-x" /></bpmn:extensionElements>
    </bpmn:task>`);
    const table = elementTable(await inputOf(xml, catalog), { process: { slug: 'p', name: 'P' }, catalog, xml });
    const row = table.rows.find((r) => r.id === 'Task_Odd')!;
    expect(row.systemRef).toEqual({ ids: ['system-desk'], names: ['Desk; front'] });
    expect(row.R.names).toEqual([odd]);
    // A risk type this build cannot create reads as the bare id, as the document does.
    expect(row.riskRef).toEqual({ ids: ['risk-x'], names: ['risk-x'] });
    expect(cellsOf(table, 'Task_Odd')).toMatchObject({ name: odd, 'R.name': odd, 'systemRef.name': 'Desk; front', 'riskRef.name': 'risk-x' });

    const csv = elementTableCsv(table);
    expect(csv.report).toEqual({ lossy: [], tooLong: [] });
    // The #743 rule: a cell starting with `=` gets a leading `'`.
    expect(csv.text).toContain(",'=SUM(A1),");
    const back = readCsv(csv.text).rows;
    expect(back[1]![table.columns.indexOf('name')]).toBe(odd);
    expect(back[1]![table.columns.indexOf('documentation')]).toBe("'=SUM(A1)");
    expect(padded(readWorkbook(elementTableWorkbook(table).bytes)[0]!.rows.slice(1), table.columns.length)).toEqual(elementTableCells(table));
  });

  test('a flattened sub-process has its own row before its children; a boundary event names its host', async () => {
    const xml = model(`    <bpmn:startEvent id="Start_1"><bpmn:outgoing>F0</bpmn:outgoing></bpmn:startEvent>
    <bpmn:subProcess id="Sub_1" name="Prepare room"><bpmn:incoming>F0</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing>
      <bpmn:startEvent id="SubStart"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
      <bpmn:task id="Task_Clean" name="Clean"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
      <bpmn:endEvent id="SubEnd"><bpmn:incoming>F2</bpmn:incoming></bpmn:endEvent>
      <bpmn:sequenceFlow id="F1" sourceRef="SubStart" targetRef="Task_Clean" />
      <bpmn:sequenceFlow id="F2" sourceRef="Task_Clean" targetRef="SubEnd" />
    </bpmn:subProcess>
    <bpmn:task id="Task_Hand" name="Hand over"><bpmn:incoming>F3</bpmn:incoming><bpmn:outgoing>F4</bpmn:outgoing></bpmn:task>
    <bpmn:boundaryEvent id="Late" name="Too late" attachedToRef="Task_Hand"><bpmn:outgoing>F5</bpmn:outgoing><bpmn:timerEventDefinition id="T1"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:endEvent id="End_1"><bpmn:incoming>F4</bpmn:incoming><bpmn:incoming>F5</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F0" sourceRef="Start_1" targetRef="Sub_1" />
    <bpmn:sequenceFlow id="F3" sourceRef="Sub_1" targetRef="Task_Hand" />
    <bpmn:sequenceFlow id="F4" sourceRef="Task_Hand" targetRef="End_1" />
    <bpmn:sequenceFlow id="F5" sourceRef="Late" targetRef="End_1" />`);
    const input = await inputOf(xml);
    const table = elementTable(input, { process: { slug: 'p', name: 'P' }, xml });
    const headings = buildProcessDocument(input).blocks.flatMap((b) => (b.kind === 'heading' && b.level === 2 ? [b.text] : []));
    expect(table.rows.map((r) => r.name)).toEqual(headings);
    expect(table.rows.find((r) => r.id === 'Sub_1')).toMatchObject({ type: 'subProcess', name: 'Prepare room' });
    expect(table.rows.find((r) => r.id === 'Task_Clean')).toMatchObject({ subprocess: 'Prepare room' });
    expect(table.rows.find((r) => r.id === 'Late')).toMatchObject({ type: 'boundaryEvent', attachedTo: 'Hand over' });
  });

  test('without a catalog, references read as their ids, unmarked', async () => {
    const xml = model(`    <bpmn:task id="Task_1"><bpmn:extensionElements><lila:responsibility type="C" roleRef="cajero" /><lila:systemRef ref="POS" /></bpmn:extensionElements></bpmn:task>`);
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
    expect(cellsOf(table, 'Task_1')).toMatchObject({ name: 'Task_1', C: 'cajero', 'C.name': 'cajero', systemRef: 'POS', 'systemRef.name': 'POS' });
  });

  test('extended attributes as compact JSON', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_1" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:extensionElements><lila:attributeDefinition id="Attr_Cost" name="Cost; centre" type="text" appliesTo="task" /></bpmn:extensionElements>
    <bpmn:task id="Task_1" name="Do"><bpmn:extensionElements><lila:attributeValue ref="Attr_Cost" value="CC-1" /></bpmn:extensionElements></bpmn:task>
  </bpmn:process>
</bpmn:definitions>
`;
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
    expect(table.rows[0]!.attributes).toEqual([{ name: 'Cost; centre', value: 'CC-1' }]);
    expect(cellsOf(table, 'Task_1')).toMatchObject({ attributes: '[{"name":"Cost; centre","value":"CC-1"}]' });
  });

  test('report: a dropped control character is lossy in XLSX only; a row over 32,767 characters is not exported', async () => {
    const long = 'x'.repeat(32_768);
    const xml = model(`    <bpmn:task id="Task_Bel" name="Front&#7;desk" />
    <bpmn:task id="Task_Long" name="Long"><bpmn:documentation>${long}</bpmn:documentation></bpmn:task>
    <bpmn:task id="Task_Max" name="Max"><bpmn:documentation>${long.slice(1)}</bpmn:documentation></bpmn:task>`);
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
    expect(table.rows).toHaveLength(3);
    const tooLong = [{ id: 'p/Task_Long', column: 'documentation', length: 32_768 }];
    const xlsx = elementTableWorkbook(table);
    expect(xlsx.report).toEqual({ lossy: [{ id: 'p/Task_Bel', column: 'name' }], tooLong });
    const rows = readWorkbook(xlsx.bytes)[0]!.rows.slice(1);
    expect(rows.map((r) => r[1])).toEqual(['Task_Bel', 'Task_Max']);
    expect(rows[0]![2]).toBe('Frontdesk');
    const csv = elementTableCsv(table);
    expect(csv.report).toEqual({ lossy: [], tooLong });
    expect(readCsv(csv.text).rows.slice(1).map((r) => r[2])).toEqual(['Front\u0007desk', 'Max']);
  });
});

/** `id → next cell` of every row of `xml`'s table. */
async function nextOf(xml: string): Promise<Record<string, unknown>> {
  const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
  return Object.fromEntries(table.rows.map((row) => [row.id, cellsOf(table, row.id)['next']]));
}

describe('next follows the model\'s sequence flows, not the flattened graph (#821, QA of #835)', () => {
  test('an expanded sub-process: flows into and out of it name it, and its inner end is a target', async () => {
    const next = await nextOf(model(`    <bpmn:startEvent id="Start" name="Start"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:subProcess id="Sub_1" name="Expanded"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing>
      <bpmn:startEvent id="S1_start"><bpmn:outgoing>S1_f1</bpmn:outgoing></bpmn:startEvent>
      <bpmn:task id="S1_task" name="Inner"><bpmn:incoming>S1_f1</bpmn:incoming><bpmn:outgoing>S1_f2</bpmn:outgoing></bpmn:task>
      <bpmn:endEvent id="S1_end"><bpmn:incoming>S1_f2</bpmn:incoming></bpmn:endEvent>
      <bpmn:sequenceFlow id="S1_f1" sourceRef="S1_start" targetRef="S1_task" /><bpmn:sequenceFlow id="S1_f2" sourceRef="S1_task" targetRef="S1_end" />
    </bpmn:subProcess>
    <bpmn:task id="After" name="After"><bpmn:incoming>F2</bpmn:incoming></bpmn:task>
    <bpmn:sequenceFlow id="F1" name="go" sourceRef="Start" targetRef="Sub_1" />
    <bpmn:sequenceFlow id="F2" name="done" sourceRef="Sub_1" targetRef="After" />`));
    expect(next).toEqual({ Start: 'go → Expanded', Sub_1: 'done → After', S1_task: 'S1_end', After: null });
  });

  test('nested sub-processes, a boundary event inside one, a second sub-process (collapsed or expanded is only the DI)', async () => {
    const xml = model(`    <bpmn:startEvent id="Start_1"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:subProcess id="Outer" name="Outer"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing>
      <bpmn:startEvent id="O_start"><bpmn:outgoing>O1</bpmn:outgoing></bpmn:startEvent>
      <bpmn:subProcess id="Inner" name="Inner"><bpmn:incoming>O1</bpmn:incoming><bpmn:outgoing>O2</bpmn:outgoing>
        <bpmn:startEvent id="I_start"><bpmn:outgoing>I1</bpmn:outgoing></bpmn:startEvent>
        <bpmn:task id="Deep" name="Deep"><bpmn:incoming>I1</bpmn:incoming><bpmn:outgoing>I2</bpmn:outgoing></bpmn:task>
        <bpmn:boundaryEvent id="Late" name="Late" attachedToRef="Deep"><bpmn:outgoing>I3</bpmn:outgoing><bpmn:timerEventDefinition id="T1"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
        <bpmn:endEvent id="I_end" name="Inner done"><bpmn:incoming>I2</bpmn:incoming><bpmn:incoming>I3</bpmn:incoming></bpmn:endEvent>
        <bpmn:sequenceFlow id="I1" sourceRef="I_start" targetRef="Deep" /><bpmn:sequenceFlow id="I2" sourceRef="Deep" targetRef="I_end" />
        <bpmn:sequenceFlow id="I3" name="too late" sourceRef="Late" targetRef="I_end" />
      </bpmn:subProcess>
      <bpmn:endEvent id="O_end"><bpmn:incoming>O2</bpmn:incoming></bpmn:endEvent>
      <bpmn:sequenceFlow id="O1" sourceRef="O_start" targetRef="Inner" /><bpmn:sequenceFlow id="O2" name="out" sourceRef="Inner" targetRef="O_end" />
    </bpmn:subProcess>
    <bpmn:subProcess id="Collapsed" name="Collapsed"><bpmn:incoming>F2</bpmn:incoming><bpmn:outgoing>F4</bpmn:outgoing>
      <bpmn:task id="C_task" name="Tidy" />
    </bpmn:subProcess>
    <bpmn:endEvent id="End_1"><bpmn:incoming>F4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="Start_1" targetRef="Outer" />
    <bpmn:sequenceFlow id="F2" name="then" sourceRef="Outer" targetRef="Collapsed" />
    <bpmn:sequenceFlow id="F4" sourceRef="Collapsed" targetRef="End_1" />
`);
    const next = await nextOf(xml);
    expect(next).toMatchObject({
      Start_1: 'Outer', Outer: 'then → Collapsed', Inner: 'out → O_end', Deep: 'Inner done',
      Late: 'too late → Inner done', Collapsed: 'End_1', C_task: null, End_1: null,
    });
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml });
    expect(table.rows.find((r) => r.id === 'Late')).toMatchObject({ type: 'boundaryEvent', attachedTo: 'Deep', subprocess: 'Inner' });
  });

  test('default and conditional flows of a gateway and of a task', async () => {
    const next = await nextOf(model(`    <bpmn:startEvent id="Start_1"><bpmn:outgoing>F0</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Check" name="Check" default="F2"><bpmn:incoming>F0</bpmn:incoming><bpmn:outgoing>F1</bpmn:outgoing><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
    <bpmn:inclusiveGateway id="Gw" default="F4"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing><bpmn:outgoing>F4</bpmn:outgoing></bpmn:inclusiveGateway>
    <bpmn:endEvent id="A" name="A"><bpmn:incoming>F3</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="B" name="B"><bpmn:incoming>F2</bpmn:incoming><bpmn:incoming>F4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F0" sourceRef="Start_1" targetRef="Check" />
    <bpmn:sequenceFlow id="F1" name="odd" sourceRef="Check" targetRef="Gw"><bpmn:conditionExpression>true</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="B" />
    <bpmn:sequenceFlow id="F3" sourceRef="Gw" targetRef="A"><bpmn:conditionExpression>true</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F4" name="else" sourceRef="Gw" targetRef="B" />`));
    expect(next).toMatchObject({ Check: 'odd → Gw; B (default)', Gw: 'A; else → B (default)' });
  });

  test('a flow whose target is in no element of the model reads [id], without throwing', () => {
    const flows = sequenceFlowsOf(model(`    <bpmn:task id="T" name="T" />
    <bpmn:sequenceFlow id="F1" sourceRef="T" targetRef="Ghost" />`));
    expect(flows.get('T')).toEqual([{ flow: null, target: 'Ghost', targetName: '[Ghost]', isDefault: false }]);
  });

  test('two pools: only sequence flows, never message flows; the other pool\'s flows stay there', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs_1" targetNamespace="x">
  <bpmn:collaboration id="C_1">
    <bpmn:participant id="Pool_A" name="Hotel" processRef="Process_A" /><bpmn:participant id="Pool_B" name="Guest" processRef="Process_B" />
    <bpmn:messageFlow id="M1" name="invoice" sourceRef="Send" targetRef="Receive" />
  </bpmn:collaboration>
  <bpmn:process id="Process_A" isExecutable="true">
    <bpmn:startEvent id="Start_A"><bpmn:outgoing>A1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Send" name="Send invoice"><bpmn:incoming>A1</bpmn:incoming><bpmn:outgoing>A2</bpmn:outgoing></bpmn:task>
    <bpmn:endEvent id="End_A"><bpmn:incoming>A2</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="A1" sourceRef="Start_A" targetRef="Send" /><bpmn:sequenceFlow id="A2" sourceRef="Send" targetRef="End_A" />
  </bpmn:process>
  <bpmn:process id="Process_B" isExecutable="false">
    <bpmn:startEvent id="Receive" name="Invoice received"><bpmn:outgoing>B1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:endEvent id="End_B"><bpmn:incoming>B1</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="B1" sourceRef="Receive" targetRef="End_B" />
  </bpmn:process>
</bpmn:definitions>
`;
    expect(await nextOf(xml)).toEqual({ Start_A: 'Send invoice', Send: 'End_A', End_A: null });
  });

  test('a call activity without calledElement gives an empty calls cell', async () => {
    const xml = model(`    <bpmn:callActivity id="Call_1" name="Call" />`);
    const table = elementTable(await inputOf(xml), { process: { slug: 'p', name: 'P' }, xml, calls: () => ({ calledElement: '' }) });
    expect(cellsOf(table, 'Call_1')).toMatchObject({ calls: null });
  });
});

describe('sequenceFlowsOf on hostile text (QA round 2)', () => {
  test('stays linear on unclosed tags and quotes, and ignores processing instructions', () => {
    const started = performance.now();
    expect(sequenceFlowsOf('<bpmn:sequenceFlow x'.repeat(20000)).size).toBe(0);
    const pi = `<?note ${"'<a'".repeat(40000)} ' ?><?x <bpmn:sequenceFlow id="P" sourceRef="A" targetRef="B"/> ?>`;
    const flows = sequenceFlowsOf(`<?xml version="1.0"?>${pi}<bpmn:task id="A" name="a"/><bpmn:task id="B" name="b"/><bpmn:sequenceFlow id="F" sourceRef="A" targetRef="B"/>`);
    expect(flows.get('A')).toEqual([{ flow: null, target: 'B', targetName: 'b', isDefault: false }]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('uses and makes (#1249, RM-08 § 11)', () => {
  const catalog: CatalogObject[] = [
    { type: 'product', id: 'constructor', name: '=Stay', revision: 1 },
    { type: 'data-entity', id: 'constructor', name: 'Booking', revision: 1 },
  ];
  const ref = (list: string, type: string, id: string): string => `<lilaobjects:${list} type="${type}" ref="${id}" />`;
  const xml = (inner: string): string => model(`<bpmn:startEvent id="Start_1" /><bpmn:task id="Task_1"><bpmn:extensionElements>${inner}</bpmn:extensionElements></bpmn:task>
<bpmn:sequenceFlow id="F" sourceRef="Start_1" targetRef="Task_1" />`).replace(' xmlns:lila=', ' xmlns:lilaobjects="https://lila-modeler.org/schema/bpmn/objects/1" xmlns:lila=');
  const of = async (inner: string, known: CatalogObject[] | null = catalog) => {
    const source = xml(inner);
    return elementTable(await inputOf(source, known ?? undefined), { ...CHECK_IN, catalog: known ?? undefined, xml: source });
  };

  test('four columns after output.name, also with only `uses`; file order, each once, a name per id', async () => {
    const table = await of(ref('uses', 'product', 'constructor') + ref('uses', 'data-entity', 'constructor') + ref('uses', 'product', 'constructor') +
      ref('uses', 'product', '') + ref('uses', 'data-entity', '__proto__') + ref('uses', 'toString', 'constructor'));
    const at = table.columns.indexOf('output.name');
    expect(table.columns.slice(at + 1, at + 6)).toEqual(['uses', 'uses.name', 'makes', 'makes.name', 'calls']);
    expect(cellsOf(table, 'Task_1')).toMatchObject({
      uses: 'product/constructor; data-entity/constructor; data-entity/__proto__; toString/constructor',
      'uses.name': '=Stay; Booking; [data-entity/__proto__]; [toString/constructor]',
      makes: null, 'makes.name': null,
    });
    const row = table.rows.find((r) => r.id === 'Task_1')!;
    expect(row.uses!.names).toHaveLength(row.uses!.ids.length);
    expect(row).not.toHaveProperty('makes');
    expect(table.rows.find((r) => r.id === 'Start_1')).not.toHaveProperty('uses');
    expect(elementTableCsv(table).text).toContain("'=Stay; Booking");
  });

  test('without a catalog the name is the id', async () => {
    const table = await of(ref('makes', 'product', 'constructor'), null);
    expect(cellsOf(table, 'Task_1')).toMatchObject({ makes: 'product/constructor', 'makes.name': 'product/constructor' });
  });

  test('none, or only empty refs: the constant columns', async () => {
    expect((await of(ref('uses', 'product', ''))).columns).toBe(ELEMENT_TABLE_COLUMNS);
    expect((await of('')).columns).toBe(ELEMENT_TABLE_COLUMNS);
  });

  test('a row with a cell over 32,767 characters is left out and reported', async () => {
    const table = await of(Array.from({ length: 2000 }, (_, i) => ref('uses', 'product', `product-${i}`)).join(''));
    const { text, report } = elementTableCsv(table);
    expect(text).not.toContain('check-in,Task_1,');
    expect(report.tooLong.map((e) => e.column)).toEqual(['uses', 'uses.name']);
  });
});
