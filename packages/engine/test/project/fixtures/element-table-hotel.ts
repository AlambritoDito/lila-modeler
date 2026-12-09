/**
 * The "Hotel tables" fixture of session 4 (#820, #821; synthetic, docs/EXAMPLES_POLICY.md):
 * `hotelRepository()` plus systems, documents, attributes, a `constructor` id, dangling references,
 * text that starts with formula characters, and a Check-in model with two lanes and `lila:*Ref`
 * references. #820 commits the same fixture as `hotel-tables.ts`; one of the two goes at rebase.
 */
import type { CatalogObject, ProcessDocument, ProjectDocument } from '../../../src/project/index.js';
import { hotelRepository, HOTEL_CATALOG, RECEPTIONIST, BILLING_CLERK, AUDITOR, FINANCE } from './hotel.js';

export const PMS = 'system-h9pms4b7k2xw';
export const KEY_ENCODER = 'constructor';
export const REG_CARD = 'document-h1rg5c4rd8mz';
export const INVOICE_TPL = 'document-h2nv0c3t1pqa';
export const GHOST_ROLE = 'role-h0gh0st0000r';
export const GHOST_DOC = 'document-h0gh0st0000d';

export const TABLES_CATALOG: readonly CatalogObject[] = [
  ...HOTEL_CATALOG.map((o) => (o.id === FINANCE ? { ...o, description: '@finance; back office' } : o)),
  { type: 'system', id: PMS, name: 'Property management system', revision: 3, ownerRef: RECEPTIONIST, url: 'https://pms.example.test/' },
  { type: 'system', id: KEY_ENCODER, name: 'Key card encoder', revision: 1, ownerRef: GHOST_ROLE },
  {
    type: 'document', id: REG_CARD, name: 'Registration card', revision: 2, ownerRef: RECEPTIONIST,
    attachment: { file: 'attachments/' + 'a'.repeat(64) + '.pdf', name: 'Registration card.pdf', mediaType: 'application/pdf', size: 23, sha256: 'a'.repeat(64) },
  },
  {
    type: 'document', id: INVOICE_TPL, name: 'Invoice template', description: '=HYPERLINK("https://x.test")', revision: 1, ownerRef: BILLING_CLERK,
    attributes: [{ name: 'Retention', value: '-7 years' }, { name: 'Format', value: 'A4; landscape' }],
  },
];

export const CHECK_IN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_Process_CheckIn" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" name="Hotel" processRef="Process_CheckIn" /></bpmn:collaboration>
  <bpmn:process id="Process_CheckIn" name="Check-in" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_Desk" name="Reception desk"><bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Greet</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Verify</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="Lane_Cashier" name="Cashier"><bpmn:flowNodeRef>Task_Payment</bpmn:flowNodeRef><bpmn:flowNodeRef>Call_Bill</bpmn:flowNodeRef><bpmn:flowNodeRef>End_1</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_1" name="Guest arrives"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Task_Greet" name="Greet guest">
      <bpmn:documentation>Welcome the guest and ask for the booking reference.</bpmn:documentation>
      <bpmn:extensionElements><lila:responsibility type="R" roleRef="${RECEPTIONIST}" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming><bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Verify" name="Verify booking">
      <bpmn:extensionElements><lila:responsibility type="R" roleRef="${RECEPTIONIST}" /><lila:responsibility type="A" roleRef="role-h6sh3f8t2s7v" /><lila:systemRef ref="${PMS}" /><lila:input ref="${REG_CARD}" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming><bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Payment" name="Take payment">
      <bpmn:extensionElements><lila:responsibility type="R" roleRef="${BILLING_CLERK}" /><lila:responsibility type="I" roleRef="${AUDITOR}" /><lila:systemRef ref="${KEY_ENCODER}" /><lila:systemRef ref="${PMS}" /><lila:output ref="${INVOICE_TPL}" /><lila:documentRef ref="${GHOST_DOC}" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_3</bpmn:incoming><bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:task>
    <bpmn:callActivity id="Call_Bill" name="Bill the stay" calledElement="Process_Billing"><bpmn:incoming>Flow_4</bpmn:incoming><bpmn:outgoing>Flow_5</bpmn:outgoing></bpmn:callActivity>
    <bpmn:endEvent id="End_1" name="Guest checked in"><bpmn:incoming>Flow_5</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_Greet" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Greet" targetRef="Task_Verify" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_Verify" targetRef="Task_Payment" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Task_Payment" targetRef="Call_Bill" />
    <bpmn:sequenceFlow id="Flow_5" sourceRef="Call_Bill" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>
`;

/** The Hotel tables repository: Check-in replaced by CHECK_IN_XML, catalog TABLES_CATALOG. */
export function hotelTables(): ProjectDocument {
  const doc = hotelRepository(TABLES_CATALOG);
  const model = { ...doc.model, xml: CHECK_IN_XML };
  return { ...doc, model };
}

/** Variant "ids": Archive's task renamed to the BPMN ids `__proto__` and `toString` (#762). */
export function hotelTablesIds(): ProjectDocument {
  const doc = hotelTables();
  const processes = doc.processes!.map((p): ProcessDocument =>
    p.slug !== 'archive' ? p : {
      ...p,
      model: {
        ...p.model,
        xml: p.model.xml.replaceAll('Task_File', '__proto__').replace('<bpmn:endEvent id="End_1">', '<bpmn:task id="toString" name="Shred copies" /><bpmn:endEvent id="End_1">'),
      },
    });
  return { ...doc, processes };
}
