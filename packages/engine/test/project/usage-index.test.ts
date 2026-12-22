/**
 * The usage index of RM-01 § 4 (#672): uses by object, in process order then document order, the
 * unresolved references, and the BPMN process ids declared twice. Synthetic hotel of
 * `fixtures/catalog-hotel.ts`.
 */
import { describe, expect, test } from 'vitest';

import { asVersion3, objectUses, processesOf, referencesOf, usageIndex, withProcesses, type CatalogObject, type ProjectDocument } from '../../src/project/index.js';
import { HOTEL_PROCESSES, hotelDocument, hotelModel } from './fixtures/catalog-hotel.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, RECEPTIONIST as HOTEL_RECEPTIONIST, hotelRepository } from './fixtures/hotel.js';
import { CTOR_KIT, FRONT_KIT, KIT_TABLE } from './fixtures/kit.js';

const RECEPTIONIST: CatalogObject = { type: 'role', id: 'role-7k2m9q4x1pzd', name: 'Receptionist', revision: 1, unitRef: 'unit-b3r8w1c6k0qe' };
const FRONT_OFFICE: CatalogObject = { type: 'unit', id: 'unit-b3r8w1c6k0qe', name: 'Front office', revision: 1 };
const PMS: CatalogObject = { type: 'system', id: 'system-m4q8w2k6z1rd', name: 'Property management', revision: 1, ownerRef: 'role-gone00000000' };
const NO_SHOW: CatalogObject = { type: 'risk', id: 'risk-c5n2v8b1x7qa', name: 'No-show', revision: 1 };

/** The hotel v3 with `extensions(slug)` on the task of every process, and the four objects above. */
function hotel(extensions: (slug: string) => string, bpmnId: (slug: string) => string = (slug) => HOTEL_PROCESSES.find((p) => p.slug === slug)!.bpmnId): ProjectDocument {
  const base = asVersion3({ ...hotelDocument(2), catalog: [RECEPTIONIST, FRONT_OFFICE, PMS, NO_SHOW] });
  const processes = processesOf(base).map((p) => {
    const spec = HOTEL_PROCESSES.find((h) => h.slug === p.slug)!;
    return { ...p, model: { ...p.model, xml: hotelModel(bpmnId(p.slug), spec.name, spec.task, extensions(p.slug)) } };
  });
  return withProcesses(base, processes);
}

describe('usageIndex', () => {
  test('lists the uses of every object, in process order and then document order', async () => {
    const document = hotel((slug) =>
      slug === 'check-out'
        ? `<lila:systemRef ref="${PMS.id}" /><lila:responsibility type="A" roleRef="${RECEPTIONIST.id}" /><lila:riskRef ref="${NO_SHOW.id}" />`
        : `<lila:responsibility type="R" roleRef="${RECEPTIONIST.id}" />`,
    );
    const ids = processesOf(document).map((p) => p.id!);
    const index = await usageIndex(document);
    expect(Object.keys(index.uses).sort()).toEqual([`risk/${NO_SHOW.id}`, `role/${RECEPTIONIST.id}`, `system/${PMS.id}`, `unit/${FRONT_OFFICE.id}`]);
    expect(index.uses[`role/${RECEPTIONIST.id}`]).toEqual([
      { process: ids[0], slug: 'check-in', element: 'Task_1', relation: 'responsibility:R' },
      { process: ids[1], slug: 'check-out', element: 'Task_1', relation: 'responsibility:A' },
      { process: ids[2], slug: 'room-service', element: 'Task_1', relation: 'responsibility:R' },
    ]);
    expect(index.uses[`system/${PMS.id}`]).toEqual([{ process: ids[1], slug: 'check-out', element: 'Task_1', relation: 'systemRef' }]);
    // A type this build does not know still resolves its references (RM-01 § 2.4).
    expect(index.uses[`risk/${NO_SHOW.id}`]).toEqual([{ process: ids[1], slug: 'check-out', element: 'Task_1', relation: 'riskRef' }]);
    expect(index.uses[`unit/${FRONT_OFFICE.id}`]).toEqual([{ object: `role/${RECEPTIONIST.id}`, field: 'unitRef' }]);
    // The owner role of the system matches no object.
    expect(index.unresolved).toEqual([{ object: `system/${PMS.id}`, field: 'ownerRef', type: 'role', id: 'role-gone00000000' }]);
    expect(index.duplicateProcessIds).toEqual([]);
  });

  test('a reference resolves only against the type it expects', async () => {
    const document = hotel((slug) => (slug === 'check-in' ? `<lila:documentRef ref="${PMS.id}" /><lila:input ref="form-1" />` : ''));
    const index = await usageIndex(document);
    expect(index.uses[`system/${PMS.id}`]).toEqual([]);
    expect(index.unresolved.filter((u) => 'element' in u)).toEqual([
      { process: processesOf(document)[0]!.id, slug: 'check-in', element: 'Task_1', relation: 'documentRef', type: 'document', id: PMS.id },
      { process: processesOf(document)[0]!.id, slug: 'check-in', element: 'Task_1', relation: 'input', type: 'document', id: 'form-1' },
    ]);
  });

  test('reports BPMN process ids declared by more than one process', async () => {
    const index = await usageIndex(hotel(() => '', (slug) => (slug === 'room-service' ? 'Process_RoomService' : 'Process_Front')));
    expect(index.duplicateProcessIds).toEqual([{ id: 'Process_Front', slugs: ['check-in', 'check-out'] }]);
  });

  test('a version 2 document has no process ids and no catalog: every reference is unresolved', async () => {
    const index = await usageIndex(hotelDocument(2, { handTyped: true }));
    expect(index.uses).toEqual({});
    expect(index.unresolved).toHaveLength(6);
    expect(index.unresolved[0]).toEqual({ slug: 'check-in', element: 'Task_1', relation: 'responsibility:R', type: 'role', id: 'cajero' });
    expect(index.unresolved[1]).toEqual({ slug: 'check-in', element: 'Task_1', relation: 'systemRef', type: 'system', id: 'POS' });
  });
});

describe('list reference fields and objectUses (#780), on the test-only type `kit`', () => {
  const catalog = [...HOTEL_CATALOG, FRONT_KIT, CTOR_KIT];

  test('referencesOf: one per distinct text id per field', () => {
    expect(referencesOf(FRONT_KIT, KIT_TABLE)).toEqual([
      { field: 'roleRefs', type: 'role', id: HOTEL_RECEPTIONIST },
      { field: 'roleRefs', type: 'role', id: AUDITOR },
    ]);
    expect(referencesOf({ ...FRONT_KIT, roleRefs: 'role-x' }, KIT_TABLE)).toEqual([]);
    expect(referencesOf({ ...FRONT_KIT, roleRefs: [7, null, 'a'] }, KIT_TABLE)).toEqual([{ field: 'roleRefs', type: 'role', id: 'a' }]);
    // The default table has no `kit`: it takes no part.
    expect(referencesOf(FRONT_KIT)).toEqual([]);
  });

  test('objectUses: one use per object and id, the unresolved one listed', () => {
    const index = objectUses(catalog, KIT_TABLE);
    const inKits = (key: string): string[] => index.uses[key]!.map((u) => u.object).filter((o) => o.startsWith('kit/'));
    expect(inKits(`role/${HOTEL_RECEPTIONIST}`)).toEqual(['kit/kit-h1fr0ntk1t00']);
    expect(inKits(`role/${AUDITOR}`)).toEqual(['kit/kit-h1fr0ntk1t00']);
    expect(inKits(`role/${BILLING_CLERK}`)).toEqual(['kit/constructor']);
    expect(index.unresolved).toEqual([{ object: 'kit/constructor', field: 'roleRefs', type: 'role', id: 'role-h0gh0st0000r' }]);
  });

  test('usageIndex: an object of an unknown type is skipped with the default table; `found` names the type that has the id', async () => {
    const index = await usageIndex(hotelRepository([
      ...HOTEL_CATALOG.map((o) => (o.id === AUDITOR ? { ...o, unitRef: BILLING_CLERK } : o)),
      FRONT_KIT,
    ]));
    expect(index.uses[`role/${HOTEL_RECEPTIONIST}`]!.filter((u) => 'object' in u)).toEqual([]);
    expect(index.unresolved.filter((u) => 'object' in u)).toEqual([
      { object: `role/${AUDITOR}`, field: 'unitRef', type: 'unit', id: BILLING_CLERK, found: 'role' },
    ]);
  });
});
