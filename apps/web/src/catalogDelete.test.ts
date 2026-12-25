/**
 * Safe delete and adopt-with-rewrite (#675, `catalogDelete.ts`) over the real catalog operations of
 * #672: the refusal with its uses, the two choices, and what each one changes per element — the
 * list `Modelador.referencias` applies to the process on the canvas.
 */
import {
  adoptReference,
  CatalogError,
  processesOf,
  withCatalog,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { describe, expect, it } from 'vitest';
import { adoptionPlaces, adoptionRewrites, attemptDelete, referenceChanges, rewrittenProcesses, type DeleteChoice } from './catalogDelete';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { buildIndex, scanProcesses } from './catalogo';
import { SHIFT_SUPERVISOR } from '../../../packages/engine/test/project/fixtures/hotel.js';
import { qualityHotel } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { RECONCILIATION } from '../../../packages/engine/test/project/fixtures/risk-hotel.js';

const xml = (task: string, extensions: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D_${task}" targetNamespace="urn:test">
  <bpmn:process id="Process_${task}">
    <bpmn:task id="${task}" name="${task}"><bpmn:extensionElements>${extensions}</bpmn:extensionElements></bpmn:task>
    <bpmn:task id="${task}_Other" name="Other"><bpmn:extensionElements><lila:systemRef ref="POS" /></bpmn:extensionElements></bpmn:task>
  </bpmn:process>
</bpmn:definitions>`;
const proceso = (slug: string, task: string, extensions: string) => ({
  slug, name: slug, model: { id: `Process_${task}`, name: 'model.bpmn', xml: xml(task, extensions), revision: 4 }, scenarios: {}, scenarioRevisions: {}, runs: [],
});
const RECEPTIONIST: CatalogObject = { type: 'role', id: 'role-rec', name: 'Receptionist', revision: 1 };
const AGENT: CatalogObject = { type: 'role', id: 'role-agent', name: 'Front desk agent', revision: 1 };
const TEMP: CatalogObject = { type: 'role', id: 'role-temp', name: 'Temp', revision: 1 };
const CRM: CatalogObject = { type: 'system', id: 'sys-crm', name: 'CRM', revision: 1, ownerRef: 'role-rec' };
const PROCESOS = [
  proceso('check-in', 'Task_Welcome', '<lila:responsibility type="R" roleRef="role-rec" />'),
  proceso('billing', 'Task_Charge', '<lila:responsibility type="A" roleRef="role-rec" /><lila:responsibility type="A" roleRef="role-agent" /><lila:documentRef ref="doc-x" />'),
  proceso('check-out', 'Task_Farewell', '<lila:responsibility type="R" roleRef="role-rec" />'),
  proceso('laundry', 'Task_Wash', '<lila:responsibility type="R" roleRef="role-agent" />'),
];
const DOC: ProjectDocument = withCatalog(
  withProcesses({ ...PROCESOS[0]!, version: 1, id: 'hotel', name: 'Hotel' }, PROCESOS),
  [RECEPTIONIST, AGENT, TEMP, CRM],
);
const xmlDe = (doc: ProjectDocument): Record<string, string> => Object.fromEntries(processesOf(doc).map((p) => [p.slug, p.model.xml]));
const plano = (cambios: ReadonlyMap<string, unknown>): Record<string, unknown> => Object.fromEntries(cambios);

describe('safe delete (#675)', () => {
  it('an unused object is deleted, and no process is rewritten', async () => {
    const intento = await attemptDelete(DOC, TEMP);
    expect(intento.state).toBe('deleted');
    if (intento.state !== 'deleted') return;
    expect(intento.result.document.catalog!.map((o) => o.id)).not.toContain('role-temp');
    expect(intento.result.change.processes).toEqual([]);
    expect(xmlDe(intento.result.document)).toEqual(xmlDe(DOC));
  });

  it('an object in use is refused with every use, in processes and in other objects; nothing changes', async () => {
    const intento = await attemptDelete(DOC, RECEPTIONIST);
    expect(intento).toEqual({ state: 'asked', changed: false, says: { project: 'hotel', type: 'role', id: 'role-rec', name: 'Receptionist', measurements: 0, unreadable: null, repaired: false, replacement: null, quality: { qualityUses: 0, unreadableRecords: 0 }, evidence: null, uses: [
      expect.objectContaining({ slug: 'check-in', element: 'Task_Welcome', relation: 'responsibility:R' }),
      expect.objectContaining({ slug: 'billing', element: 'Task_Charge', relation: 'responsibility:A' }),
      expect.objectContaining({ slug: 'check-out', element: 'Task_Farewell', relation: 'responsibility:R' }),
      { object: 'system/sys-crm', field: 'ownerRef' },
    ] } });
  });

  it('«replace with» rewrites the references of every process, and of the objects that pointed at it', async () => {
    const intento = await attemptDelete(DOC, RECEPTIONIST, { replaceWith: 'role-agent' });
    if (intento.state !== 'deleted') throw new Error('refused');
    const { document, change } = intento.result;
    expect(document.catalog!.map((o) => o.id).sort()).toEqual(['role-agent', 'role-temp', 'sys-crm']);
    expect(document.catalog!.find((o) => o.id === 'sys-crm')).toMatchObject({ ownerRef: 'role-agent', revision: 2 });
    expect(change.processes.map((p) => p.slug)).toEqual(['check-in', 'billing', 'check-out']);
    expect(Object.values(xmlDe(document)).join('')).not.toContain('role-rec');
    expect(xmlDe(document)['laundry']).toBe(xmlDe(DOC)['laundry']);

    const reescritos = await rewrittenProcesses(DOC, intento.result);
    expect(reescritos.map((r) => r.slug)).toEqual(['check-in', 'billing', 'check-out']);
    expect(reescritos.map((r) => r.after.model.revision)).toEqual([5, 5, 5]);
    expect(plano(reescritos[0]!.apply)).toEqual({ Task_Welcome: [{ relation: 'responsibility:R', id: 'role-agent' }] });
    expect(plano(reescritos[0]!.revert)).toEqual({ Task_Welcome: [{ relation: 'responsibility:R', id: 'role-rec' }] });
    // «A role-rec» became «A role-agent», which the task already had: one is kept. The document
    // reference of the task is listed with them, untouched; the other task is not listed at all.
    expect(plano(reescritos[1]!.apply)).toEqual({ Task_Charge: [{ relation: 'responsibility:A', id: 'role-agent' }, { relation: 'documentRef', id: 'doc-x' }] });
    expect(plano(reescritos[1]!.revert)).toEqual({ Task_Charge: [
      { relation: 'responsibility:A', id: 'role-rec' }, { relation: 'responsibility:A', id: 'role-agent' }, { relation: 'documentRef', id: 'doc-x' },
    ] });
  });

  it('«remove references» takes them out of every process and clears the fields that pointed at it', async () => {
    const intento = await attemptDelete(DOC, RECEPTIONIST, { removeReferences: true });
    if (intento.state !== 'deleted') throw new Error('refused');
    expect(intento.result.document.catalog!.find((o) => o.id === 'sys-crm')).not.toHaveProperty('ownerRef');
    const reescritos = await rewrittenProcesses(DOC, intento.result);
    expect(plano(reescritos[0]!.apply)).toEqual({ Task_Welcome: [] });
    expect(plano(reescritos[1]!.apply)).toEqual({ Task_Charge: [{ relation: 'responsibility:A', id: 'role-agent' }, { relation: 'documentRef', id: 'doc-x' }] });
    expect(plano(reescritos[2]!.revert)).toEqual({ Task_Farewell: [{ relation: 'responsibility:R', id: 'role-rec' }] });
  });

  it('any other refusal is the engine\'s: an object changed since it was read, a replacement of another type', async () => {
    await expect(attemptDelete(DOC, { ...RECEPTIONIST, revision: 7 })).rejects.toMatchObject({ code: 'LILA-REVISION' });
    await expect(attemptDelete(DOC, RECEPTIONIST, { replaceWith: 'sys-crm' })).rejects.toBeInstanceOf(CatalogError);
    await expect(attemptDelete(DOC, RECEPTIONIST, { replaceWith: 'role-rec' })).rejects.toBeInstanceOf(CatalogError);
  });

  it('there is no forced delete: without a choice an object in use stays, whatever else is passed', async () => {
    await expect(attemptDelete(DOC, RECEPTIONIST, { force: true } as never)).rejects.toMatchObject({ code: 'LILA-OBJECT-IN-USE' });
  });
});

describe('quality records and the delete of an object (#1308, RM-10 § 5.3)', () => {
  const PHOTO_DOC: CatalogObject = { type: 'document', id: 'document-photo', name: 'Photo', revision: 1 };
  const evidence: ProjectDocument = {
    ...withCatalog(DOC, [...DOC.catalog!, PHOTO_DOC]),
    qualityRecords: [{ formatVersion: 1, type: 'quality-action', id: 'quality-action-a', name: 'A', state: 'open', evidenceRefs: [PHOTO_DOC.id] }],
  };
  const hotel = qualityHotel();
  const object = (doc: ProjectDocument, id: string): CatalogObject => doc.catalog!.find((o) => o.id === id)!;
  const asked = async (doc: ProjectDocument, id: string) => {
    const intento = await attemptDelete(doc, object(doc, id));
    if (intento.state !== 'asked') throw new Error(intento.state);
    return intento.says;
  };

  it('the control is named by 2 and the role by 4, with the switch off too', async () => {
    for (const doc of [hotel, { ...hotel, quality: { formatVersion: 1, enabled: false } } as ProjectDocument]) {
      expect((await asked(doc, RECONCILIATION)).quality).toEqual({ qualityUses: 2, unreadableRecords: 0 });
      expect((await asked(doc, SHIFT_SUPERVISOR)).quality).toEqual({ qualityUses: 4, unreadableRecords: 0 });
    }
  });

  it('an object only records name is asked about, and then it goes with every record as it was', async () => {
    const doc: ProjectDocument = { ...DOC, qualityRecords: [{ formatVersion: 1, type: 'quality-action', id: 'constructor', name: 'A', state: 'open', ownerRef: TEMP.id }] };
    const says = await asked(doc, TEMP.id);
    expect(says.uses).toEqual([]);
    expect(says.quality).toEqual({ qualityUses: 1, unreadableRecords: 0 });
    const done = await attemptDelete(doc, TEMP, {}, says);
    expect(done.state).toBe('deleted');
    if (done.state === 'deleted') expect(done.result.document.qualityRecords).toBe(doc.qualityRecords);
    // A record added behind the question is asked about.
    const more = { ...doc, qualityRecords: [...doc.qualityRecords!, { ...doc.qualityRecords![0]!, id: '__proto__' }] };
    expect(await attemptDelete(more, TEMP, {}, says)).toMatchObject({ state: 'asked', changed: true, says: { quality: { qualityUses: 2 } } });
  });

  it('an excluded record file is said, and asked about only for what a record could name', async () => {
    const doc: ProjectDocument = { ...DOC, problems: [{ file: 'records/quality-finding/bad.json', message: 'x' }] };
    expect((await asked(doc, TEMP.id)).quality).toEqual({ qualityUses: 0, unreadableRecords: 1 });
    const crm = withCatalog(doc, [...doc.catalog!, { type: 'system', id: 'sys-free', name: 'Free', revision: 1 }]);
    expect((await attemptDelete(crm, object(crm, 'sys-free'))).state).toBe('deleted');
  });

  it('evidence is a state, not an error, in use or not; it goes only as the answer to the question that said it', async () => {
    const says = await asked(evidence, PHOTO_DOC.id);
    expect(says.evidence).toEqual({ reason: 'is-evidence', id: PHOTO_DOC.id, records: 1, files: [], attachment: false, off: true });
    // No choice made of what was never asked deletes it.
    for (const choice of [undefined, {}, { removeReferences: true }] as (DeleteChoice | undefined)[]) {
      expect(await attemptDelete(evidence, PHOTO_DOC, choice)).toMatchObject({ state: 'asked', changed: false });
    }
    // A record that names it only after the question: asked again, nothing goes.
    const later = { ...evidence, qualityRecords: [...evidence.qualityRecords!, { ...evidence.qualityRecords![0]!, id: 'quality-action-b' }] };
    expect(await attemptDelete(later, PHOTO_DOC, {}, says)).toMatchObject({ state: 'asked', changed: true });
    // A question that did not say it was evidence does not let it go either.
    const without = await asked({ ...evidence, qualityRecords: [], problems: [{ file: 'records/quality-action/x.json', message: 'x' }] }, PHOTO_DOC.id);
    expect(without.evidence).toBeNull();
    expect(await attemptDelete(evidence, PHOTO_DOC, {}, without)).toMatchObject({ state: 'asked', changed: true });
    expect(evidence.catalog).toContainEqual(PHOTO_DOC);

    const done = await attemptDelete(evidence, PHOTO_DOC, {}, says);
    expect(done.state).toBe('deleted');
    if (done.state !== 'deleted') return;
    expect(done.result.document.catalog!.map((o) => o.id)).not.toContain(PHOTO_DOC.id);
    expect(done.result.document.qualityRecords).toBe(evidence.qualityRecords);
  });
});

describe('a KPI whose measurement file changed since it was read (#1191)', () => {
  const KPI: CatalogObject = { type: 'kpi', id: 'kpi-time', name: 'Time', revision: 1 };
  const OTHER: CatalogObject = { ...KPI, id: 'constructor', name: 'Other' };
  const file = 'records/kpi-observation/kpi-time.json';
  const held: ProjectDocument = { ...withCatalog(DOC, [KPI, OTHER]), measurements: [{ formatVersion: 1, type: 'kpi-observation', id: KPI.id, measurements: [{ date: '2026-10-31', value: 1, source: 'manual' }] }] };
  const { measurements: _none, ...without } = held;
  const broken = { problems: [{ file, message: 'x' }] };

  it.each([{}, { replaceWith: OTHER.id }, { removeReferences: true as const }])('damaged now: refused naming the file, whatever the choice (%o)', async (choice) => {
    expect(await attemptDelete(held, KPI, { ...choice, deleteMeasurements: true }, undefined, 'unreadable')).toMatchObject({ state: 'asked', says: { unreadable: file, measurements: 1 } });
    expect(held.problems).toBeUndefined();
  });

  it('damaged between the question and the answer: refused, saying it changed', async () => {
    const asked = await attemptDelete(held, KPI);
    if (asked.state !== 'asked') throw new Error(asked.state);
    expect(await attemptDelete(held, KPI, { deleteMeasurements: true }, asked.says, 'unreadable')).toMatchObject({ state: 'asked', changed: true, says: { unreadable: file } });
  });

  it('repaired or removed since it was read: deleted; repaired with measurements the document lacks, or not known: refused', async () => {
    const attempt = async (doc: ProjectDocument, now: Parameters<typeof attemptDelete>[4]) => (await attemptDelete(doc, KPI, { deleteMeasurements: true }, undefined, now)).state;
    expect(await attempt({ ...held, ...broken }, 'readable')).toBe('deleted');
    expect(await attempt({ ...held, ...broken }, 'absent')).toBe('deleted');
    expect(await attempt({ ...without, ...broken }, 'absent')).toBe('deleted');
    expect(await attempt({ ...without, ...broken }, 'readable')).toBe('asked');
    expect(await attemptDelete({ ...without, ...broken }, KPI, {}, undefined, 'readable')).toMatchObject({ says: { unreadable: file, repaired: true } });
    expect(await attemptDelete({ ...without, ...broken }, KPI, {}, undefined, 'unreadable')).toMatchObject({ says: { unreadable: file, repaired: false } });
    expect(await attempt({ ...held, ...broken }, null)).toBe('asked');
    expect(await attempt(held, null)).toBe('deleted');
  });
});

describe('evidence of a quality record (#1294)', () => {
  it.each([
    ['a document nothing uses', 'document-photo'],
    ['a document a task uses', 'doc-x'],
  ])('%s that a record names: asked, not refused; confirmed, one change that takes it and leaves the record', async (_what, id) => {
    const PHOTO: CatalogObject = { type: 'document', id, name: 'Photo', revision: 1 };
    const doc: ProjectDocument = {
      ...withCatalog(DOC, [...DOC.catalog!, PHOTO]),
      qualityRecords: [{ formatVersion: 1, type: 'quality-action', id: 'quality-action-a', name: 'A', state: 'open', evidenceRefs: [PHOTO.id] }],
    };
    for (const choice of [undefined, { removeReferences: true as const }]) {
      expect(await attemptDelete(doc, PHOTO, choice)).toMatchObject({ state: 'asked', changed: false, says: { evidence: { records: 1 } } });
    }
    expect(doc.catalog).toContainEqual(PHOTO);
    const asked = await attemptDelete(doc, PHOTO);
    if (asked.state !== 'asked') throw new Error(asked.state);
    const done = await attemptDelete(doc, PHOTO, asked.says.uses.length === 0 ? {} : { removeReferences: true }, asked.says);
    if (done.state !== 'deleted') throw new Error(done.state);
    // One result, which the app writes as one catalog change: one undo takes it all back (CatalogPanel.delete.test.tsx).
    expect(done.result.document.catalog).toEqual(DOC.catalog);
    expect(done.result.document.qualityRecords).toBe(doc.qualityRecords);
  });
});

describe('adopt with rewrite (#675)', () => {
  it('says which values are rewritten on adoption: not an id, or the id of an object of another type', () => {
    expect(adoptionRewrites(DOC.catalog!, 'cajero')).toBe(false);
    expect(adoptionRewrites(DOC.catalog!, 'POS')).toBe(true);
    expect(adoptionRewrites(DOC.catalog!, 'Head Cashier')).toBe(true);
    expect(adoptionRewrites(DOC.catalog!, 'role-rec')).toBe(true);
  });

  it('lists the references the adoption resolves, of that type only, once the index is built', async () => {
    const escaneos = await scanProcesses(PROCESOS.map((p) => ({ slug: p.slug, xml: p.model.xml })), new Map());
    const indice = buildIndex(DOC.catalog!, escaneos);
    expect(adoptionPlaces('pending', 'system', 'POS')).toBe('pending');
    expect(adoptionPlaces('unavailable', 'system', 'POS')).toBe('unavailable');
    expect(adoptionPlaces(indice, 'system', 'POS').length).toBe(4);
    expect(adoptionPlaces(indice, 'role', 'POS')).toEqual([]);
    expect(adoptionPlaces(indice, 'document', 'doc-x')).toEqual([expect.objectContaining({ slug: 'billing', element: 'Task_Charge', relation: 'documentRef' })]);
  });

  it('adopting «POS» rewrites every systemRef="POS" of every process to the generated id; reverting names the same elements', async () => {
    const adoptado = await adoptReference(DOC, { type: 'system', ref: 'POS' });
    const id = adoptado.object.id;
    expect(id).not.toBe('POS');
    expect(adoptado.object.name).toBe('POS');
    const reescritos = await rewrittenProcesses(DOC, adoptado);
    expect(reescritos.map((r) => r.slug)).toEqual(['check-in', 'billing', 'check-out', 'laundry']);
    expect(plano(reescritos[3]!.apply)).toEqual({ Task_Wash_Other: [{ relation: 'systemRef', id }] });
    expect(plano(reescritos[3]!.revert)).toEqual({ Task_Wash_Other: [{ relation: 'systemRef', id: 'POS' }] });
    expect(Object.values(xmlDe(adoptado.document)).join('')).not.toContain('ref="POS"');
  });
});

describe('reference changes (#675)', () => {
  it('lists only the elements whose references differ, with the ones they end up with', async () => {
    const [a, b] = [xml('T', '<lila:responsibility type="R" roleRef="x" /><lila:input ref="d1" />'), xml('T', '<lila:input ref="d1" /><lila:responsibility type="R" roleRef="y" />')];
    expect(plano(await referenceChanges(a, a))).toEqual({});
    expect(plano(await referenceChanges(a, b))).toEqual({ T: [{ relation: 'input', id: 'd1' }, { relation: 'responsibility:R', id: 'y' }] });
    expect(plano(await referenceChanges(a, xml('T', '')))).toEqual({ T: [] });
  });
});

describe('suppliers of an unknown type (#1004)', () => {
  const sipoc = xml('Task_Sipoc', '')
    .replace('xmlns:lila=', 'xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila=')
    .replace('<bpmn:task', '<bpmn:extensionElements><lilasipoc:supplier type="person" ref="person-x" /><lilasipoc:customer type="unit" ref="unit-x" /></bpmn:extensionElements><bpmn:task');

  it('resolve to nothing in the panel index and are not adopted', async () => {
    const person: CatalogObject = { type: 'person', id: 'person-x', name: 'X', revision: 1 };
    const index = buildIndex([person], await scanProcesses([{ slug: 'sipoc', xml: sipoc }], new Map()));
    expect(index.uses['person/person-x']).toEqual([]);
    expect(index.unresolved.map((r) => r.id)).toContain('person-x');
    expect(adoptionPlaces(index, 'person', 'person-x')).toEqual([]);
    expect(adoptionPlaces(index, 'unit', 'unit-x')).toHaveLength(1);
  });
});

describe('what a task uses, of an unknown type (#1247)', () => {
  const objects = xml('Task_Objects', '')
    .replace('xmlns:lila=', 'xmlns:lilaobjects="https://lila-modeler.org/schema/bpmn/objects/1" xmlns:lila=')
    .replace('<bpmn:task', '<bpmn:extensionElements><lilaobjects:uses type="system" ref="sys-x" /><lilaobjects:makes type="product" ref="product-x" /></bpmn:extensionElements><bpmn:task');

  it('resolves to nothing in the panel index and is not adopted; a product is', async () => {
    const catalog: CatalogObject[] = [{ type: 'system', id: 'sys-x', name: 'X', revision: 1 }];
    const scans = await scanProcesses([{ slug: 'objects', xml: objects }], new Map());
    const index = buildIndex(catalog, scans);
    expect(index.uses['system/sys-x']).toEqual([]);
    expect(adoptionPlaces(index, 'system', 'sys-x')).toEqual([]);
    expect(adoptionPlaces(index, 'product', 'product-x')).toHaveLength(1);
    const with_ = buildIndex([...catalog, { type: 'product', id: 'product-x', name: 'P', revision: 1 }], scans);
    expect(with_.uses['product/product-x']).toEqual([expect.objectContaining({ slug: 'objects', relation: 'makes:product' })]);
  });
});

it('#1164: the statement lists the map nodes that show the object, after its other uses', async () => {
  const hotel = mapKindsHotel();
  const gateway = hotel.catalog!.find((o) => o.id === PAYMENT_GATEWAY)!;
  const asked = await attemptDelete(hotel, gateway);
  expect(asked).toMatchObject({ state: 'asked', says: { uses: [
    { object: `system/${PROPERTY_SYSTEM}`, field: 'dependsOnRefs' }, { map: APPLICATIONS_MAP_ID, node: 'node-pay000000001' },
  ] } });
  const done = await attemptDelete(hotel, gateway, { removeReferences: true }, asked.state === 'asked' ? asked.says : undefined);
  expect(done).toMatchObject({ state: 'deleted', result: { change: { maps: [APPLICATIONS_MAP_ID] } } });
});
