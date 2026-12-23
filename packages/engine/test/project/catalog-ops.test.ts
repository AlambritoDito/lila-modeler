/**
 * The catalog operations of #672 (RM-01 § 2.3, § 3.4, § 5.4) on the synthetic hotel of
 * `fixtures/catalog-hotel.ts`: pure functions that return a new document and a change summary and
 * never touch their input.
 */
import { strToU8 } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  adoptReference,
  applyCatalogBatch,
  applyCatalogEdits,
  catalogCsv,
  CatalogError,
  createCatalogObject,
  decodeLila,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  formatVersionOf,
  getCatalogObject,
  listCatalog,
  planCatalogImport,
  processesOf,
  readCatalogSheets,
  rewriteObjectFields,
  updateCatalogObject,
  usageIndex,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
  mapIndex,
  readMap,
  serializeMap,
  type MapDocument,
} from '../../src/project/index.js';
import { rewriteCatalogReferences } from '../../src/bpmn/annotate.js';
import { addedReferences, listWriteProblem } from '../../src/project/catalog-ops.js';
import { attachmentsHotel, FIELDS } from './fixtures/attachments-hotel.js';
import { HOTEL_PROCESSES, hotelDocument, hotelModel } from './fixtures/catalog-hotel.js';
import { AUDITOR, BILLING_CLERK, FINANCE, HOTEL_CATALOG, RECEPTIONIST as HOTEL_RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './fixtures/hotel.js';
import { CTOR_KIT, FRONT_KIT, KIT_TABLE } from './fixtures/kit.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from './fixtures/map-kinds-hotel.js';
import { BOOKING_DESK, GUEST, NIGHT_CLEANING, PERSON_SUPPLIER, sipocHotelRepository, TRAVEL_AGENCY, UNIT_MISSING } from './fixtures/sipoc-hotel.js';
import { BEN_CARTER } from './fixtures/insights-hotel.js';
import { RECEPTION_DESK } from './fixtures/hotel.js';
import { BOOKING, entity, GUEST as GUEST_ENTITY, HOTEL_STAY, product, productsHotel, ROOM_NIGHT, withMakesAndUses } from './fixtures/products-hotel.js';

/** The error `work` throws, which must be a `CatalogError`. */
async function refusal(work: () => unknown): Promise<CatalogError> {
  try {
    await work();
  } catch (error) {
    expect(error).toBeInstanceOf(CatalogError);
    return error as CatalogError;
  }
  throw new Error('expected a CatalogError');
}

/** The hotel with `extensions` on the task of every process (a version 3 document when `catalog` is given). */
function withRefs(document: ProjectDocument, extensions: (slug: string) => string): ProjectDocument {
  const processes = processesOf(document).map((p) => {
    const spec = HOTEL_PROCESSES.find((h) => h.slug === p.slug)!;
    return { ...p, model: { ...p.model, xml: hotelModel(spec.bpmnId, spec.name, spec.task, extensions(p.slug)) } };
  });
  const [first, ...rest] = processes;
  return {
    ...document,
    model: first!.model,
    ...(document.process === undefined ? {} : { process: { ...document.process } }),
    ...(rest.length === 0 ? {} : { processes: rest }),
  };
}

/** A hotel v3 with role "Receptionist" set as R on every task; returns the document and the role. */
function receptionistHotel(): { document: ProjectDocument; role: CatalogObject } {
  const created = createCatalogObject(hotelDocument(2), { type: 'role', name: 'Receptionist' });
  const role = created.object;
  return { document: withRefs(created.document, () => `<lila:responsibility type="R" roleRef="${role.id}" />`), role };
}

describe('createCatalogObject', () => {
  test('the first object upgrades a version 2 document to version 3; the second does not', () => {
    const before = hotelDocument(2);
    const frozen = structuredClone(before);
    const first = createCatalogObject(before, { type: 'role', name: '  Receptionist ' });
    expect(before).toEqual(frozen); // never mutated
    expect(first.object).toEqual({ type: 'role', id: first.object.id, name: 'Receptionist', revision: 1 });
    expect(first.object.id).toMatch(/^role-[0-9a-z]{12}$/);
    expect(first.change).toEqual({ created: [`role/${first.object.id}`], updated: [], deleted: [], processes: [], wouldUpgrade: true });
    expect(formatVersionOf(first.document)).toBe(3);
    // Every process got an id; slugs and models stay.
    const processes = processesOf(first.document);
    expect(processes.map((p) => p.slug)).toEqual(['check-in', 'check-out', 'room-service']);
    for (const p of processes) expect(p.id).toMatch(/^process-[0-9a-z]{12}$/);
    expect(processes.map((p) => p.model)).toEqual(processesOf(before).map((p) => p.model));

    const second = createCatalogObject(first.document, { type: 'unit', name: 'Front office' });
    expect(second.change.wouldUpgrade).toBe(false);
    expect(listCatalog(second.document).map((o) => o.type)).toEqual(['role', 'unit']);
  });

  test('a version 1 project is upgraded too, and keeps its process', () => {
    const result = createCatalogObject(hotelDocument(1), { type: 'system', name: 'Property management', url: 'https://pms.example.com/' });
    expect(result.change.wouldUpgrade).toBe(true);
    expect(processesOf(result.document).map((p) => p.slug)).toEqual(['check-in']);
    const reopened = decodeLila(encodeLila(result.document));
    expect(reopened.formatVersion).toBe(3);
    expect(reopened.catalog).toEqual([result.object]);
  });

  test('refuses an unknown type, an empty name, a bad url and a field the type does not have', async () => {
    const document = hotelDocument(2);
    expect((await refusal(() => createCatalogObject(document, { type: 'goal', name: 'No-show' }))).problem).toEqual({ reason: 'unknown-type', type: 'goal' });
    expect((await refusal(() => createCatalogObject(document, { type: 'role', name: '   ' }))).problem.reason).toBe('invalid');
    expect((await refusal(() => createCatalogObject(document, { type: 'document', name: 'Form', url: 'ftp://x' }))).problem.reason).toBe('invalid');
    expect((await refusal(() => createCatalogObject(document, { type: 'role', name: 'R', url: 'https://x.example' }))).problem).toEqual({
      reason: 'unknown-field', type: 'role', field: 'url',
    });
    expect((await refusal(() => createCatalogObject(document, { type: 'role', name: 'R', unitRef: 'Front Office' }))).code).toBe('LILA-CATALOG');
  });

  test('a document with a url round-trips through create, update, get and the archive', () => {
    const created = createCatalogObject(hotelDocument(2), {
      type: 'document', name: 'Registration card', url: 'https://intranet.example.com/forms/registration', attributes: [{ name: 'Retention', value: '5 years' }],
    });
    const id = created.object.id;
    const updated = updateCatalogObject(created.document, { id, baseRevision: 1, url: 'https://intranet.example.com/forms/registration-v2' });
    const reopened = decodeLila(encodeLila(updated.document));
    expect(getCatalogObject(reopened, { id })).toEqual({
      type: 'document', id, name: 'Registration card', revision: 2,
      attributes: [{ name: 'Retention', value: '5 years' }], url: 'https://intranet.example.com/forms/registration-v2',
    });
    const cleared = updateCatalogObject(reopened, { id, baseRevision: 2, url: null, attributes: null });
    expect(cleared.object).toEqual({ type: 'document', id, name: 'Registration card', revision: 3 });
  });
});

describe('updateCatalogObject', () => {
  test('a rename changes the object only: same models, revision one up', () => {
    const { document, role } = receptionistHotel();
    const renamed = updateCatalogObject(document, { id: role.id, baseRevision: 1, name: 'Front desk agent' });
    expect(renamed.object).toEqual({ ...role, name: 'Front desk agent', revision: 2 });
    expect(renamed.change).toEqual({ created: [], updated: [`role/${role.id}`], deleted: [], processes: [], wouldUpgrade: false });
    expect(processesOf(renamed.document).map((p) => p.model)).toEqual(processesOf(document).map((p) => p.model));
    expect(getCatalogObject(decodeLila(encodeLila(renamed.document)), { id: role.id }).revision).toBe(2);
  });

  test('a stale baseRevision is refused; an update to the same values changes nothing', async () => {
    const { document, role } = receptionistHotel();
    const renamed = updateCatalogObject(document, { id: role.id, baseRevision: 1, name: 'Front desk agent' }).document;
    const stale = await refusal(() => updateCatalogObject(renamed, { id: role.id, baseRevision: 1, name: 'Night auditor' }));
    expect(stale.code).toBe('LILA-REVISION');
    expect(stale.problem).toEqual({ reason: 'revision', id: role.id, expected: 1, actual: 2 });
    const same = updateCatalogObject(renamed, { id: role.id, baseRevision: 2, name: 'Front desk agent' });
    expect(same.changed).toBe(false);
    expect(same.document).toBe(renamed);
    expect(same.object.revision).toBe(2);
  });

  test('an unknown id is LILA-NO-OBJECT; an object of an unknown type is read-only', async () => {
    const { document } = receptionistHotel();
    expect((await refusal(() => updateCatalogObject(document, { id: 'role-nothere00000', baseRevision: 1, name: 'X' }))).code).toBe('LILA-NO-OBJECT');
    const risk: CatalogObject = { type: 'goal', id: 'goal-c5n2v8b1x7qa', name: 'No-show', revision: 1, likelihood: 'high' };
    const withRisk: ProjectDocument = { ...document, catalog: [...document.catalog!, risk] };
    expect((await refusal(() => updateCatalogObject(withRisk, { id: risk.id, baseRevision: 1, name: 'X' }))).problem.reason).toBe('read-only');
    expect((await refusal(() => deleteCatalogObject(withRisk, { id: risk.id }))).problem.reason).toBe('read-only');
  });
});

describe('deleteCatalogObject', () => {
  test('an object in use is refused with its uses', async () => {
    const { document, role } = receptionistHotel();
    const error = await refusal(() => deleteCatalogObject(document, { id: role.id }));
    expect(error.code).toBe('LILA-OBJECT-IN-USE');
    const ids = processesOf(document).map((p) => p.id);
    expect(error.problem).toEqual({
      reason: 'in-use', type: 'role', id: role.id,
      uses: HOTEL_PROCESSES.map((p, i) => ({ process: ids[i], slug: p.slug, element: 'Task_1', relation: 'responsibility:R' })),
    });
  });

  test('replaceWith rewrites every reference, then deletes; models get a new revision', async () => {
    const { document, role } = receptionistHotel();
    const agent = createCatalogObject(document, { type: 'role', name: 'Front desk agent' });
    const result = await deleteCatalogObject(agent.document, { id: role.id, replaceWith: agent.object.id });
    expect(listCatalog(result.document)).toEqual([agent.object]);
    expect(result.change.deleted).toEqual([`role/${role.id}`]);
    expect(result.change.processes.map((p) => [p.slug, p.references])).toEqual([['check-in', 1], ['check-out', 1], ['room-service', 1]]);
    for (const p of processesOf(result.document)) {
      expect(p.model.revision).toBe(2);
      expect(p.model.xml).toContain(`roleRef="${agent.object.id}"`);
      expect(p.model.xml).not.toContain(role.id);
    }
  });

  test('removeReferences removes them and the empty extension elements', async () => {
    const { document, role } = receptionistHotel();
    const result = await deleteCatalogObject(document, { id: role.id, removeReferences: true });
    expect(listCatalog(result.document)).toEqual([]);
    expect(formatVersionOf(result.document)).toBe(3); // stays version 3 (RM-01 § 1.3)
    for (const p of processesOf(result.document)) {
      expect(p.model.xml).not.toContain('lila:responsibility');
      expect(p.model.xml).not.toContain('extensionElements');
    }
  });

  test('an unused object is deleted with no model touched', async () => {
    const created = createCatalogObject(hotelDocument(2), { type: 'system', name: 'Minibar sensors' });
    const result = await deleteCatalogObject(created.document, { id: created.object.id });
    expect(result.change.processes).toEqual([]);
    expect(processesOf(result.document).map((p) => p.model)).toEqual(processesOf(created.document).map((p) => p.model));
  });

  test('replaceWith of another type, itself, or with removeReferences is refused', async () => {
    const { document, role } = receptionistHotel();
    const unit = createCatalogObject(document, { type: 'unit', name: 'Front office' });
    expect((await refusal(() => deleteCatalogObject(unit.document, { id: role.id, replaceWith: unit.object.id }))).problem.reason).toBe('replace-type');
    expect((await refusal(() => deleteCatalogObject(unit.document, { id: role.id, replaceWith: role.id }))).problem.reason).toBe('replace-self');
    expect((await refusal(() => deleteCatalogObject(unit.document, { id: role.id, replaceWith: 'role-nothere00000' }))).code).toBe('LILA-NO-OBJECT');
    expect(
      (await refusal(() => deleteCatalogObject(unit.document, { id: role.id, replaceWith: unit.object.id, removeReferences: true }))).problem.reason,
    ).toBe('replace-and-remove');
    expect((await refusal(() => deleteCatalogObject(unit.document, { id: role.id, baseRevision: 7, removeReferences: true }))).code).toBe('LILA-REVISION');
  });

  test('uses in other objects count too, and their reference fields follow the delete', async () => {
    const unit = createCatalogObject(hotelDocument(2), { type: 'unit', name: 'Front office' });
    const role = createCatalogObject(unit.document, { type: 'role', name: 'Receptionist', unitRef: unit.object.id });
    const error = await refusal(() => deleteCatalogObject(role.document, { id: unit.object.id }));
    expect(error.problem).toMatchObject({ reason: 'in-use', uses: [{ object: `role/${role.object.id}`, field: 'unitRef' }] });
    const result = await deleteCatalogObject(role.document, { id: unit.object.id, removeReferences: true });
    expect(getCatalogObject(result.document, { id: role.object.id })).toEqual({ type: 'role', id: role.object.id, name: 'Receptionist', revision: 2 });
    expect(result.change.updated).toEqual([`role/${role.object.id}`]);
  });
});

describe('deleteCatalogObject, QA of #672', () => {
  test('replaceWith does not repeat a responsibility the element already has', async () => {
    const first = createCatalogObject(hotelDocument(2), { type: 'role', name: 'Receptionist' });
    const second = createCatalogObject(first.document, { type: 'role', name: 'Front desk agent' });
    const [r1, r2] = [first.object.id, second.object.id];
    const document = withRefs(second.document, () =>
      `<lila:responsibility type="R" roleRef="${r1}" /><lila:responsibility type="R" roleRef="${r2}" /><lila:responsibility type="A" roleRef="${r1}" />`);
    const result = await deleteCatalogObject(document, { id: r1, replaceWith: r2 });
    const xml = processesOf(result.document)[0]!.model.xml;
    expect(xml.match(/<lila:responsibility [^>]*>/g)).toEqual([
      `<lila:responsibility type="R" roleRef="${r2}" />`,
      `<lila:responsibility type="A" roleRef="${r2}" />`,
    ]);
  });

  test('replaceWith never makes a unit its own parent; a unit that is its own parent is not in use by itself', async () => {
    const parent = createCatalogObject(hotelDocument(2), { type: 'unit', name: 'Rooms division' });
    const child = createCatalogObject(parent.document, { type: 'unit', name: 'Front office', parentRef: parent.object.id });
    const result = await deleteCatalogObject(child.document, { id: parent.object.id, replaceWith: child.object.id });
    expect(getCatalogObject(result.document, { id: child.object.id })).toEqual({ type: 'unit', id: child.object.id, name: 'Front office', revision: 2 });

    const loop: ProjectDocument = { ...parent.document, catalog: [{ ...parent.object, parentRef: parent.object.id }] };
    expect(listCatalog((await deleteCatalogObject(loop, { id: parent.object.id })).document)).toEqual([]);
  });
});

describe('adoptReference', () => {
  test('a value of the id grammar becomes the id, and no model is rewritten', async () => {
    const before = hotelDocument(2, { handTyped: true });
    const result = await adoptReference(before, { type: 'role', ref: 'cajero' });
    expect(result.object).toEqual({ type: 'role', id: 'cajero', name: 'cajero', revision: 1 });
    expect(result.change).toMatchObject({ created: ['role/cajero'], processes: [], wouldUpgrade: true });
    expect(processesOf(result.document).map((p) => p.model)).toEqual(processesOf(before).map((p) => p.model));
  });

  test('any other value gets a generated id and every reference is rewritten', async () => {
    const before = hotelDocument(2, { handTyped: true });
    const result = await adoptReference(before, { type: 'system', ref: 'POS', name: 'Point of sale' });
    const id = result.object.id;
    expect(id).toMatch(/^system-[0-9a-z]{12}$/);
    expect(result.object.name).toBe('Point of sale');
    expect(result.change.processes.map((p) => p.slug)).toEqual(['check-in', 'check-out', 'room-service']);
    for (const p of processesOf(result.document)) {
      expect(p.model.xml).toContain(`<lila:systemRef ref="${id}" />`);
      expect(p.model.xml).not.toContain('"POS"');
      expect(p.model.xml).toContain('roleRef="cajero"'); // other kinds untouched
      expect(p.model.revision).toBe(2);
    }
  });

  test('on a version 1 project it reports the upgrade', async () => {
    const result = await adoptReference(hotelDocument(1, { handTyped: true }), { type: 'role', ref: 'cajero' });
    expect(result.change.wouldUpgrade).toBe(true);
    expect(decodeLila(encodeLila(result.document)).catalog).toEqual([result.object]);
  });

  test('a reserved name or an id taken by another type gets a generated id; a resolved one is refused', async () => {
    const reserved = await adoptReference(hotelDocument(2), { type: 'role', ref: 'con' });
    expect(reserved.object.id).toMatch(/^role-/);
    const taken = await adoptReference(hotelDocument(2, { handTyped: true }), { type: 'unit', ref: 'cajero' });
    const again = await adoptReference(taken.document, { type: 'role', ref: 'cajero' });
    expect(again.object.id).toMatch(/^role-/);
    expect(processesOf(again.document)[0]!.model.xml).toContain(`roleRef="${again.object.id}"`);
    expect((await refusal(() => adoptReference(taken.document, { type: 'unit', ref: 'cajero' }))).problem.reason).toBe('already-resolved');
    expect((await refusal(() => adoptReference(taken.document, { type: 'unit', ref: '  ' }))).problem.reason).toBe('empty-ref');
  });
});

describe('getCatalogObject', () => {
  test('several types sharing an id need the type', async () => {
    const unit = await adoptReference(hotelDocument(2), { type: 'unit', ref: 'desk' });
    const both: ProjectDocument = { ...unit.document, catalog: [...unit.document.catalog!, { type: 'role', id: 'desk', name: 'Desk', revision: 1 }] };
    expect((await refusal(() => getCatalogObject(both, { id: 'desk' }))).problem).toEqual({ reason: 'ambiguous-id', id: 'desk', types: ['role', 'unit'] });
    expect(getCatalogObject(both, { id: 'desk', type: 'role' }).name).toBe('Desk');
  });
});

describe('parentRef cycles between units (#746)', () => {
  /** Operations > Front office > Reception desk, plus an unrelated Finance unit. */
  function units(): { document: ProjectDocument; ops: string; front: string; desk: string; finance: string } {
    const ops = createCatalogObject(hotelDocument(2), { type: 'unit', name: 'Operations' });
    const front = createCatalogObject(ops.document, { type: 'unit', name: 'Front office', parentRef: ops.object.id });
    const desk = createCatalogObject(front.document, { type: 'unit', name: 'Reception desk', parentRef: front.object.id });
    const finance = createCatalogObject(desk.document, { type: 'unit', name: 'Finance' });
    return { document: finance.document, ops: ops.object.id, front: front.object.id, desk: desk.object.id, finance: finance.object.id };
  }

  test('updateCatalogObject refuses the unit itself or one under it as parent', async () => {
    const { document, ops, front, desk } = units();
    for (const parentRef of [ops, front, desk]) {
      const error = await refusal(() => updateCatalogObject(document, { id: ops, baseRevision: 1, parentRef }));
      expect(error.code).toBe('LILA-CATALOG');
      expect(error.problem).toEqual({ reason: 'parent-cycle', id: ops, parentRef });
    }
    expect((await refusal(() => updateCatalogObject(document, { id: front, baseRevision: 1, parentRef: desk }))).message).toBe(
      `unit/${desk} is unit/${front} or under it: as its parent it would close a parentRef cycle.`,
    );
  });

  test('moving a unit elsewhere in the tree is still accepted', () => {
    const { document, ops, desk, finance } = units();
    expect(updateCatalogObject(document, { id: desk, baseRevision: 1, parentRef: ops }).object.parentRef).toBe(ops);
    expect(updateCatalogObject(document, { id: ops, baseRevision: 1, parentRef: finance }).object.parentRef).toBe(finance);
  });

  test('deleting with a replacement under one of its children is refused; a direct child is accepted', async () => {
    const { document, ops, front, desk } = units();
    const error = await refusal(() => deleteCatalogObject(document, { id: ops, replaceWith: desk }));
    expect(error.problem).toEqual({ reason: 'parent-cycle', id: front, parentRef: desk });
    const result = await deleteCatalogObject(document, { id: ops, replaceWith: front });
    expect(getCatalogObject(result.document, { id: front }).parentRef).toBeUndefined();
    expect(getCatalogObject(result.document, { id: desk }).parentRef).toBe(front);
  });

  test('a file that already holds a cycle opens and stays editable short of a new cycle', async () => {
    const { document, ops, front, desk, finance } = units();
    // Written before #746: Operations under Reception desk closes Operations > Front office > Reception desk > Operations.
    const cyclic: ProjectDocument = {
      ...document,
      catalog: document.catalog!.map((o) => (o.id === ops ? { ...o, parentRef: desk } : o)),
    };
    const reopened = decodeLila(encodeLila(cyclic));
    expect(getCatalogObject(reopened, { id: ops }).parentRef).toBe(desk);
    expect(updateCatalogObject(reopened, { id: front, baseRevision: 1, name: 'Front desk' }).object.name).toBe('Front desk');
    expect(updateCatalogObject(reopened, { id: ops, baseRevision: 1, parentRef: finance }).object.parentRef).toBe(finance);
    expect(updateCatalogObject(reopened, { id: finance, baseRevision: 1, parentRef: ops }).object.parentRef).toBe(ops);
    expect((await refusal(() => updateCatalogObject(reopened, { id: front, baseRevision: 1, parentRef: front }))).problem.reason).toBe('parent-cycle');
    const removed = await deleteCatalogObject(reopened, { id: desk, removeReferences: true });
    expect(getCatalogObject(removed.document, { id: ops }).parentRef).toBeUndefined();
  });
});

describe('references a write adds (#780)', () => {
  const doc = (catalog: readonly CatalogObject[] = HOTEL_CATALOG): ProjectDocument => decodeLila(encodeLila(hotelRepository(catalog)));
  const auditor = (d: ProjectDocument, unitRef: string) => updateCatalogObject(d, { id: AUDITOR, type: 'role', baseRevision: 1, unitRef });

  test('text outside the id grammar is `invalid`, as before', async () => {
    const detail = (field: string): string => `"${field}" must be the id of an object (^[a-z0-9][a-z0-9-]{0,63}$).`;
    expect((await refusal(() => auditor(doc(), 'Night manager'))).problem).toEqual({ reason: 'invalid', detail: detail('unitRef') });
    expect((await refusal(() => createCatalogObject(doc(), { type: 'system', name: 'PMS', ownerRef: 'Night manager' }))).problem)
      .toEqual({ reason: 'invalid', detail: detail('ownerRef') });
  });

  test('an id that names no object of the expected type is `no-reference`, and nothing changes', async () => {
    const document = doc();
    const before = encodeLila(document);
    const error = await refusal(() => auditor(document, 'unit-h0n0n3x1st00'));
    expect([error.code, error.problem]).toEqual(['LILA-CATALOG', { reason: 'no-reference', field: 'unitRef', type: 'unit', id: 'unit-h0n0n3x1st00' }]);
    expect(encodeLila(document)).toEqual(before);
    expect((await refusal(() => updateCatalogObject(document, { id: SHIFT_SUPERVISOR, type: 'role', baseRevision: 1, unitRef: BILLING_CLERK }))).problem)
      .toEqual({ reason: 'no-reference', field: 'unitRef', type: 'unit', id: BILLING_CLERK, found: 'role' });
    expect((await refusal(() => createCatalogObject(document, { type: 'system', name: 'PMS', ownerRef: 'constructor' }))).problem)
      .toEqual({ reason: 'no-reference', field: 'ownerRef', type: 'role', id: 'constructor' });

    const withRole = doc([...HOTEL_CATALOG, { type: 'role', id: 'constructor', name: 'Night auditor', revision: 1 }]);
    const created = createCatalogObject(withRole, { type: 'system', name: 'PMS', ownerRef: 'constructor' });
    const index = await usageIndex(created.document);
    expect(index.uses['role/constructor']).toEqual([{ object: `system/${created.object.id}`, field: 'ownerRef' }]);
    expect(index.uses['role/toString']).toBeUndefined();
  });

  test('a stored unresolved id is not re-checked, and can be replaced', () => {
    const document = doc(HOTEL_CATALOG.map((o) => (o.id === AUDITOR ? { ...o, unitRef: 'unit-h0n0n3x1st00' } : o)));
    const renamed = updateCatalogObject(document, { id: AUDITOR, type: 'role', baseRevision: 1, name: 'Night auditor', unitRef: 'unit-h0n0n3x1st00' });
    expect(renamed.object.unitRef).toBe('unit-h0n0n3x1st00');
    expect(updateCatalogObject(document, { id: AUDITOR, type: 'role', baseRevision: 1, unitRef: FINANCE }).object.unitRef).toBe(FINANCE);
  });

  test('a list write: repeats and entries outside the grammar are refused, stored ones are left alone', () => {
    const kit = { ...FRONT_KIT, roleRefs: ['Old text', 'role-a'] };
    expect(listWriteProblem(kit, { ...kit, roleRefs: ['Old text', 'role-b'] }, KIT_TABLE)).toBeNull();
    expect(listWriteProblem(FRONT_KIT, FRONT_KIT, KIT_TABLE)).toBeNull();
    expect(listWriteProblem(kit, { ...kit, roleRefs: ['role-b', 'role-b'] }, KIT_TABLE))
      .toEqual({ reason: 'duplicate-reference', field: 'roleRefs', id: 'role-b' });
    expect(listWriteProblem(kit, { ...kit, roleRefs: ['Night manager'] }, KIT_TABLE))
      .toEqual({ reason: 'invalid', detail: '"roleRefs" must be a list of object ids (^[a-z0-9][a-z0-9-]{0,63}$).' });
    expect(addedReferences({ ...kit, roleRefs: ['role-a', 'role-b'] }, kit, KIT_TABLE)).toEqual([{ field: 'roleRefs', type: 'role', id: 'role-b' }]);
  });
});

describe('safe delete over lists (#780)', () => {
  const catalog = [...HOTEL_CATALOG, FRONT_KIT, CTOR_KIT];
  const rewrite = (id: string, to: string | null) => rewriteObjectFields(catalog, 'role', id, to, KIT_TABLE);
  const kit = (result: ReturnType<typeof rewrite>, id: string): CatalogObject => result.catalog.find((o) => o.id === id)!;

  test('replaces in place without repeats, removes, and drops an emptied list', () => {
    const replaced = rewrite(HOTEL_RECEPTIONIST, AUDITOR);
    expect(kit(replaced, FRONT_KIT.id)).toMatchObject({ roleRefs: [AUDITOR], revision: 2 });
    expect(replaced.updated).toEqual([`kit/${FRONT_KIT.id}`]);
    expect(kit(rewrite(AUDITOR, null), FRONT_KIT.id)['roleRefs']).toEqual([HOTEL_RECEPTIONIST]);
    expect(kit(rewrite(BILLING_CLERK, null), CTOR_KIT.id)['roleRefs']).toEqual(['role-h0gh0st0000r']);
    expect(kit(rewrite(BILLING_CLERK, FINANCE), CTOR_KIT.id)['roleRefs']).toEqual([FINANCE, 'role-h0gh0st0000r']);
    const emptied = rewriteObjectFields([{ ...CTOR_KIT, roleRefs: ['role-a'] }], 'role', 'role-a', null, KIT_TABLE);
    expect(Object.keys(emptied.catalog[0]!)).not.toContain('roleRefs');
    // The default table skips the unknown type.
    expect(rewriteObjectFields(catalog, 'role', HOTEL_RECEPTIONIST, null)).toEqual({ catalog, updated: [] });
  });
});

describe('suppliers and customers in safe delete and adopt (#1004, RM-06 § 5.4)', () => {
  const checkIn = (document: ProjectDocument): string => processesOf(document).find((p) => p.slug === 'check-in')!.model.xml;
  const lines = (document: ProjectDocument): string[] => checkIn(document).match(/<lilasipoc:[^>]*>/g) ?? [];
  const supplier = (type: string, ref: string): string => `<lilasipoc:supplier type="${type}" ref="${ref}" />`;

  test('delete is refused with the use; replace, remove and `replace-type`', async () => {
    const document = await sipocHotelRepository();
    const refused = await refusal(() => deleteCatalogObject(document, { id: BOOKING_DESK }));
    expect(refused.problem).toMatchObject({ reason: 'in-use', uses: [{ slug: 'check-in', element: 'Process_CheckIn', relation: 'supplier:unit' }] });
    const replaced = await deleteCatalogObject(document, { id: BOOKING_DESK, replaceWith: RECEPTION_DESK });
    expect(lines(replaced.document)[0]).toBe(supplier('unit', RECEPTION_DESK));
    expect(lines(replaced.document)).toHaveLength(6);
    expect((await refusal(() => deleteCatalogObject(document, { id: BOOKING_DESK, replaceWith: GUEST }))).problem.reason).toBe('replace-type');
    const removed = await deleteCatalogObject(document, { id: BOOKING_DESK, removeReferences: true });
    expect(lines(removed.document)).toEqual(lines(document).slice(1));
    // The rest of the file is the engine's own write of it: only that element is gone.
    const written = await rewriteCatalogReferences(checkIn(document), (r) => (r.ref === BOOKING_DESK ? null : undefined));
    expect(checkIn(removed.document)).toBe(written.xml);
  });

  test('a replacement already in the same list leaves one entry; the other list keeps its own', async () => {
    const document = await sipocHotelRepository();
    const twice = await deleteCatalogObject(document, { id: BOOKING_DESK, replaceWith: RECEPTION_DESK });
    const merged = await deleteCatalogObject(twice.document, { id: RECEPTION_DESK, replaceWith: TRAVEL_AGENCY });
    expect(lines(merged.document).filter((l) => l.includes(TRAVEL_AGENCY))).toEqual([
      supplier('unit', TRAVEL_AGENCY), `<lilasipoc:customer type="unit" ref="${TRAVEL_AGENCY}" />`,
    ]);
    const desk = await deleteCatalogObject(
      { ...document, ...(await adoptReference(document, { type: 'unit', ref: UNIT_MISSING })).document },
      { id: UNIT_MISSING, replaceWith: BOOKING_DESK },
    );
    expect(lines(desk.document).filter((l) => l.includes(BOOKING_DESK))).toEqual([supplier('unit', BOOKING_DESK)]);
    expect(lines(desk.document)).toHaveLength(5);
  });

  test('adopting and deleting leave an entry of an unknown type as it is', async () => {
    const document = await sipocHotelRepository();
    const hand = supplier('person', PERSON_SUPPLIER);
    for (const type of ['person', 'unit']) {
      const adopted = await adoptReference(document, { type, ref: PERSON_SUPPLIER });
      expect(adopted.change.processes).toEqual([]);
      expect(lines(adopted.document)).toContain(hand);
      expect((await usageIndex(adopted.document)).unresolved).toContainEqual(expect.objectContaining({ relation: 'supplier:person' }));
      // The object is in no use, so its delete needs no choice and leaves the entry.
      for (const choice of [{ removeReferences: true }, {}]) {
        expect(lines((await deleteCatalogObject(adopted.document, { id: PERSON_SUPPLIER, ...choice })).document)).toContain(hand);
      }
    }
    const adopted = await adoptReference(document, { type: 'unit', ref: UNIT_MISSING });
    expect((await usageIndex(adopted.document)).unresolved.filter((u) => u.id === UNIT_MISSING)).toEqual([]);
    const partner = withProcesses(document, processesOf(document).map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replace('type="person"', 'type="partner"') } })), { repository: true });
    expect((await refusal(() => adoptReference(partner, { type: 'partner', ref: PERSON_SUPPLIER }))).problem.reason).toBe('unknown-type');
    // An entry with the id of a person who exists is not that person's use.
    const ben = withProcesses(document, processesOf(document).map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replace(PERSON_SUPPLIER, BEN_CARTER) } })), { repository: true });
    for (const choice of [{ removeReferences: true }, { replaceWith: 'person-anna-ruiz' }]) {
      const gone = await deleteCatalogObject(ben, { id: BEN_CARTER, ...choice }).catch((error: unknown) => error as CatalogError);
      if (!(gone instanceof CatalogError)) expect(lines(gone.document)).toContain(supplier('person', BEN_CARTER));
    }
  });

  test('a unit `constructor` as a supplier, and units that are each other\'s parent (#762, #761)', async () => {
    const base = await sipocHotelRepository();
    const document = withProcesses(
      { ...base, catalog: base.catalog!.map((o) => (o.id === TRAVEL_AGENCY ? { ...o, parentRef: BOOKING_DESK } : o)) },
      processesOf(base).map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replaceAll(BOOKING_DESK + '"', NIGHT_CLEANING + '"') } })),
      { repository: true },
    );
    expect((await refusal(() => deleteCatalogObject(document, { id: NIGHT_CLEANING, type: 'unit' }))).problem.reason).toBe('in-use');
    const replaced = await deleteCatalogObject(document, { id: NIGHT_CLEANING, type: 'unit', replaceWith: RECEPTION_DESK });
    expect(lines(replaced.document)[0]).toBe(supplier('unit', RECEPTION_DESK));
  });
});

describe('the `attachment` member (#934, RM-04 § 4.2)', () => {
  const TEXT = '"attachment" is set with attach and removed with detach; leave it out.';
  const ID = 'document-x9d2k7m4q1wa';
  const fixture = (): ProjectDocument => decodeLilaArchive(attachmentsHotel()).document;

  test('create, update and a batch row refuse it, whatever its value', async () => {
    const document = fixture();
    const before = JSON.stringify(document);
    for (const attachment of [{}, null, FIELDS.get(ID)]) {
      for (const work of [
        () => createCatalogObject(document, { type: 'document', name: 'New', attachment }),
        () => createCatalogObject(document, { type: 'role', name: 'New', attachment }),
        () => updateCatalogObject(document, { id: ID, baseRevision: 1, attachment }),
        () => updateCatalogObject(document, { id: ID, baseRevision: 1, name: 'Renamed', attachment }),
      ]) {
        const error = await refusal(work);
        expect([error.code, error.problem.reason, error.message]).toEqual(['LILA-CATALOG', 'unknown-field', TEXT]);
      }
      const batch = applyCatalogBatch(document, [
        { sheet: 'document', row: 2, type: 'document', action: 'update', id: ID, baseRevision: 1, fields: ['name', 'attachment'], changes: { name: 'Renamed', attachment } },
        { sheet: 'document', row: 3, type: 'document', action: 'create', fields: ['name', 'attachment'], changes: { name: 'New', attachment } },
      ]);
      expect([batch.document, batch.applied]).toEqual([document, 0]);
      expect(batch.refused.map((r) => [r.row, r.column, r.message])).toEqual([[2, 'attachment', TEXT], [3, 'attachment', TEXT]]);
    }
    // The table has no such column to type into.
    const cells = applyCatalogEdits(document, [{ type: 'document', id: ID, baseRevision: 1, key: 'attachment', text: '{}' }]);
    expect([cells.changed, cells.refusals.length]).toEqual([false, 1]);
    expect(JSON.stringify(document)).toBe(before);
  });

  test('a rename keeps the field byte for byte; an invalid one stays as it is', () => {
    const document = fixture();
    const field = (d: ProjectDocument, id: string): string => JSON.stringify(getCatalogObject(d, { id })['attachment']);
    expect(field(updateCatalogObject(document, { id: ID, baseRevision: 1, name: 'Renamed' }).document, ID)).toBe(field(document, ID));
    expect(field(updateCatalogObject(document, { id: 'document-bad', baseRevision: 1, name: 'Renamed' }).document, 'document-bad')).toBe('42');
  });

  test('an import of the exported table with an edited attachment.name cell changes no field', () => {
    const document = fixture();
    const csv = catalogCsv(document, 'document').text.replaceAll('Check-in form.pdf', 'Other.pdf');
    expect(csv).toContain('Other.pdf');
    const plan = planCatalogImport(document, readCatalogSheets('document.csv', strToU8(csv)), { type: 'document' });
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.document.catalog!.map((o) => o['attachment'])).toEqual(document.catalog!.map((o) => o['attachment']));
  });
});

describe('safe delete over the objects that maps show (#1157, RM-07 § 10.3)', () => {
  const nodeOf = (document: ProjectDocument, map: string, id: string): any => document.maps!.find((m) => m.id === map)!.nodes.find((n) => n.id === id);
  const mapText = (document: ProjectDocument, id: string): string => serializeMap(document.maps!.find((m) => m.id === id)!);
  const delPayment = { id: PAYMENT_GATEWAY, type: 'system' } as const;
  const mapOfObjects = (id: string, objects: readonly string[], extra: object = {}): MapDocument => {
    const nodes = objects.map((object, i) => ({ id: `node-${i}`, kind: 'object', x: 200 * i, y: 0, width: 180, height: 72, target: { type: 'system', object, note: 'kept' } }));
    const read = readMap(id, JSON.stringify({ formatVersion: 1, id, name: id, revision: 1, ...extra, nodes, links: [] }));
    if (!('map' in read)) throw new Error(read.problem);
    return read.map;
  };

  test('refused with the uses of the index and then the map nodes, the count of both; nothing changes', async () => {
    const document = mapKindsHotel();
    const problem = await deleteCatalogObject(document, delPayment).catch((e: CatalogError) => e.problem);
    expect(problem).toMatchObject({
      reason: 'in-use',
      uses: [{ object: `system/${PROPERTY_SYSTEM}`, field: 'dependsOnRefs' }, { map: APPLICATIONS_MAP_ID, node: 'node-pay000000001' }],
    });
    expect((problem as { uses: unknown[] }).uses).toHaveLength(2);
  });

  test('removeReferences: a named placeholder in the same place, one revision up; other maps as they were', async () => {
    const document = mapKindsHotel();
    const before = nodeOf(document, APPLICATIONS_MAP_ID, 'node-pay000000001');
    const { target: _target, ...kept } = before;
    const done = await deleteCatalogObject(document, { ...delPayment, removeReferences: true });
    expect(nodeOf(done.document, APPLICATIONS_MAP_ID, 'node-pay000000001')).toEqual({ ...kept, name: 'Payment gateway' });
    expect(done.document.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!.revision).toBe(2);
    expect(done.document.catalog!.find((o) => o.id === PROPERTY_SYSTEM)).not.toHaveProperty('dependsOnRefs');
    expect(done.change.maps).toEqual([APPLICATIONS_MAP_ID]);
    expect([...done.mapNodes!]).toEqual([[APPLICATIONS_MAP_ID, 1]]);
    expect(done.document.maps!.find((m) => m.id === DOCUMENTS_MAP_ID)).toBe(document.maps!.find((m) => m.id === DOCUMENTS_MAP_ID));
  });

  test('replaceWith: the node shows the other object, keeps its own name and other target fields; the list does not take itself', async () => {
    const document = mapKindsHotel();
    const done = await deleteCatalogObject(document, { ...delPayment, replaceWith: PROPERTY_SYSTEM });
    expect(nodeOf(done.document, APPLICATIONS_MAP_ID, 'node-pay000000001').target).toEqual({ type: 'system', object: PROPERTY_SYSTEM });
    expect(done.document.catalog!.find((o) => o.id === PROPERTY_SYSTEM)).not.toHaveProperty('dependsOnRefs');
    const own = mapKindsHotel([mapOfObjects('map-0wnname00001', [PAYMENT_GATEWAY], {})]);
    const named = { ...own, maps: own.maps!.map((m) => ({ ...m, nodes: m.nodes.map((n) => ({ ...n, name: 'Till' })) })) };
    const renamed = await deleteCatalogObject(named, { ...delPayment, replaceWith: PROPERTY_SYSTEM });
    expect(nodeOf(renamed.document, 'map-0wnname00001', 'node-0')).toMatchObject({ name: 'Till', target: { type: 'system', object: PROPERTY_SYSTEM } });
    expect(mapText(renamed.document, 'map-0wnname00001')).toContain('"note": "kept"');
  });

  test('two maps, two nodes on one: each map one revision up, once; the map without it is the same object', async () => {
    const maps = [
      mapOfObjects('map-aaaaaaaaaaa1', [PAYMENT_GATEWAY, PAYMENT_GATEWAY]),
      mapOfObjects('map-bbbbbbbbbbb2', [PAYMENT_GATEWAY]),
      mapOfObjects('map-ccccccccccc3', [PROPERTY_SYSTEM]),
    ];
    const document = mapKindsHotel(maps);
    const done = await deleteCatalogObject(document, { ...delPayment, removeReferences: true });
    expect(done.document.maps!.map((m) => m.revision)).toEqual([2, 2, 1]);
    expect(done.change.maps).toEqual(['map-aaaaaaaaaaa1', 'map-bbbbbbbbbbb2']);
    expect([...done.mapNodes!.values()]).toEqual([2, 1]);
    expect(done.document.maps![2]).toBe(document.maps![2]);
  });

  test('the Property system: its systemRef and its node go in the same result', async () => {
    const done = await deleteCatalogObject(mapKindsHotel(), { id: PROPERTY_SYSTEM, removeReferences: true });
    expect(done.document.model.xml).not.toContain(PROPERTY_SYSTEM);
    expect(nodeOf(done.document, APPLICATIONS_MAP_ID, 'node-pms000000001')).toMatchObject({ name: 'Property system' });
    expect(done.change.processes).toHaveLength(1);
    expect(done.change.maps).toEqual([APPLICATIONS_MAP_ID]);
  });

  test('a map the placeholders would take past 2 MiB refuses the whole operation', async () => {
    const maps = [mapOfObjects('map-hug300000001', [PROPERTY_SYSTEM], { description: 'x'.repeat(2 * 1024 * 1024 - 2000) })];
    const hotel = mapKindsHotel(maps);
    const document = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, name: 'n'.repeat(4000) } : o)) };
    await expect(deleteCatalogObject(document, { id: PROPERTY_SYSTEM, removeReferences: true })).rejects.toMatchObject({ code: 'LILA-MAP-INVALID' });
  });

  test('without a map use there is no maps member; an object with id constructor is kept in use by its node', async () => {
    const unused = await deleteCatalogObject(mapKindsHotel([]), { ...delPayment, removeReferences: true });
    expect(unused.change).not.toHaveProperty('maps');
    expect(unused).not.toHaveProperty('mapNodes');
    const hotel = mapKindsHotel([mapOfObjects('map-ct0r00000001', ['constructor'])]);
    const document = { ...hotel, catalog: [...hotel.catalog!, { type: 'system', id: 'constructor', name: 'Constructor', revision: 1 }] };
    await expect(deleteCatalogObject(document, { id: 'constructor' })).rejects.toMatchObject({ problem: { uses: [{ map: 'map-ct0r00000001', node: 'node-0' }] } });
  });

  test('adoptReference writes no map, and the broken node resolves (RM-07 § 10.3)', async () => {
    const document = mapKindsHotel([mapOfObjects('map-gh0st0000001', ['system-h0gh0st0000x'])]);
    expect(mapIndex(document).objects.size).toBe(0);
    const done = await adoptReference(document, { type: 'system', ref: 'system-h0gh0st0000x' });
    expect(done.object.id).toBe('system-h0gh0st0000x');
    expect(done.document.maps![0]).toBe(document.maps![0]);
    expect(done.change).not.toHaveProperty('maps');
    expect([...mapIndex(done.document).objects.keys()]).toEqual(['system/system-h0gh0st0000x']);
  });
});

describe('what an element uses and makes in safe delete and adopt (#1247, RM-08 § 6)', () => {
  const checkIn = (document: ProjectDocument): string => processesOf(document).find((p) => p.slug === 'check-in')!.model.xml;
  const lines = (document: ProjectDocument): string[] => checkIn(document).match(/<lilaobjects:[^>]*>/g) ?? [];
  const line = (list: string, type: string, ref: string): string => `<lilaobjects:${list} type="${type}" ref="${ref}" />`;

  test('delete is refused with the uses; replace and remove, with the empty extensionElements', async () => {
    const document = withMakesAndUses(productsHotel());
    const refused = await refusal(() => deleteCatalogObject(document, { id: BOOKING }));
    expect(refused.problem).toMatchObject({ reason: 'in-use', uses: [
      { slug: 'check-in', element: 'Task_Verify', relation: 'uses:data-entity' }, { slug: 'check-in', element: 'Task_Verify', relation: 'makes:data-entity' },
    ] });
    const replaced = await deleteCatalogObject(document, { id: BOOKING, replaceWith: GUEST_ENTITY });
    expect(lines(replaced.document)).toEqual([line('makes', 'product', HOTEL_STAY), line('uses', 'data-entity', GUEST_ENTITY), line('makes', 'data-entity', GUEST_ENTITY)]);
    expect(replaced.change.processes).toMatchObject([{ slug: 'check-in', references: 2 }]);
    expect(lines((await deleteCatalogObject(document, { id: BOOKING, removeReferences: true })).document)).toEqual([line('makes', 'product', HOTEL_STAY)]);
    expect((await refusal(() => deleteCatalogObject(document, { id: BOOKING, replaceWith: ROOM_NIGHT }))).problem.reason).toBe('replace-type');
    // The process had nothing else in its extensionElements: they go, and with everything gone so does the namespace.
    const { document: gone } = await deleteCatalogObject(document, { id: HOTEL_STAY, removeReferences: true });
    expect(checkIn(gone)).toMatch(/<bpmn:process [^>]*>\s*<bpmn:startEvent/);
    expect(checkIn((await deleteCatalogObject(gone, { id: BOOKING, removeReferences: true })).document)).not.toContain('<lilaobjects:');
  });

  test('a product and an entity with the same id, and an unknown type that names it, are told apart', async () => {
    const same = [product('constructor', 'Odd product'), entity('constructor', 'Odd entity')];
    const task = ['product', 'data-entity', 'later'].map((type) => line('uses', type, 'constructor')).join('');
    const document = withMakesAndUses(productsHotel(...same), task);
    const kept = (after: ProjectDocument): string[] => lines(after).slice(3);
    expect((await refusal(() => deleteCatalogObject(document, { id: 'constructor', type: 'product' }))).problem).toMatchObject({ uses: [{ relation: 'uses:product' }] });
    expect(kept((await deleteCatalogObject(document, { id: 'constructor', type: 'product', removeReferences: true })).document)).toEqual([line('uses', 'data-entity', 'constructor'), line('uses', 'later', 'constructor')]);
    expect(kept((await deleteCatalogObject(document, { id: 'constructor', type: 'data-entity', replaceWith: GUEST_ENTITY })).document)).toEqual([
      line('uses', 'product', 'constructor'), line('uses', 'data-entity', GUEST_ENTITY), line('uses', 'later', 'constructor'),
    ]);
  });

  test('adopting rewrites by type', async () => {
    const task = ['product', 'data-entity', 'system'].map((type) => line('uses', type, 'Old id')).join('');
    const document = withMakesAndUses(productsHotel(), `${task}<lila:input ref="Old id" />`);
    const adopted = await adoptReference(document, { type: 'product', ref: 'Old id' });
    expect(lines(adopted.document).slice(3)).toEqual([line('uses', 'product', adopted.object.id), line('uses', 'data-entity', 'Old id'), line('uses', 'system', 'Old id')]);
    expect(checkIn(adopted.document)).toContain('<lila:input ref="Old id" />');
    // `system` is no type of these: the object is made and the entry stays (RM-06 § 5.4).
    expect((await adoptReference(document, { type: 'system', ref: 'Old id' })).change.processes).toEqual([]);
  });
});
