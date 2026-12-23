/**
 * The usage index of RM-01 § 4 (#672): uses by object, in process order then document order, the
 * unresolved references, and the BPMN process ids declared twice. Synthetic hotel of
 * `fixtures/catalog-hotel.ts`.
 */
import { describe, expect, test } from 'vitest';

import { asVersion3, decodeLilaArchive, deleteCatalogObject, objectUses, processesOf, referencesOf, usageIndex, withProcesses, type CatalogObject, type ProjectDocument } from '../../src/project/index.js';
import { HOTEL_PROCESSES, hotelDocument, hotelModel } from './fixtures/catalog-hotel.js';
import { AUDITOR, BILLING_CLERK, FINANCE, HOTEL_CATALOG, RECEPTIONIST as HOTEL_RECEPTIONIST, hotelRepository } from './fixtures/hotel.js';
import { CTOR_KIT, FRONT_KIT, KIT_TABLE } from './fixtures/kit.js';
import {
  ARCHIVE_LOST, CARD_FRAUD, CONTROL_MISSING, DATA_LEAK, DOCUMENT_MISSING, KEY_CARD_AUDIT, LEGACY_RISK, LOST_KEYS, NIGHT_AUDIT,
  NO_SHOW as NO_SHOW_RISK, OVERBOOKING, RECONCILIATION, SCALE_5X5, SCALE_MISSING, TOKENISATION, riskHotelLila,
} from './fixtures/risk-hotel.js';
import { BEN_CARTER } from './fixtures/insights-hotel.js';
import { BOOKING, entity, HOTEL_STAY, product, productsHotel, withMakesAndUses } from './fixtures/products-hotel.js';
import { BOOKING_DESK, GUEST, PERSON_SUPPLIER, SIPOC_CATALOG, sipocHotelRepository, UNIT_MISSING } from './fixtures/sipoc-hotel.js';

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

describe('usageIndex: risks and controls (#770)', () => {
  test('evidence, scale, control and owner uses of the Risk Hotel, and its dangling references', async () => {
    const index = await usageIndex(decodeLilaArchive(await riskHotelLila()).document);
    const owner = (object: string) => ({ object, field: 'ownerRef' });
    expect(index.uses[`document/${NIGHT_AUDIT}`]).toEqual([{ object: `control/${RECONCILIATION}`, field: 'evidenceRefs' }]);
    expect(index.uses[`risk-scale/${SCALE_5X5}`]).toEqual(
      [ARCHIVE_LOST, CARD_FRAUD, NO_SHOW_RISK, LOST_KEYS, OVERBOOKING].map((id) => ({ object: `risk/${id}`, field: 'scaleRef' })),
    );
    expect(index.uses[`control/${TOKENISATION}`]).toEqual([
      expect.objectContaining({ slug: 'check-in', element: 'Task_Payment', relation: 'controlRef' }),
      { object: `risk/${CARD_FRAUD}`, field: 'controlRefs' },
      { object: `risk/${DATA_LEAK}`, field: 'controlRefs' },
    ]);
    expect(index.uses[`control/${KEY_CARD_AUDIT}`]).toEqual([]);
    expect(index.uses[`role/${AUDITOR}`]).toEqual([
      expect.objectContaining({ slug: 'check-in', element: 'Task_Payment', relation: 'responsibility:I' }),
      expect.objectContaining({ slug: 'archive', element: 'Task_File', relation: 'responsibility:R' }),
      owner(`control/${RECONCILIATION}`),
      owner(`document/${NIGHT_AUDIT}`),
      owner(`risk/${ARCHIVE_LOST}`),
      owner(`risk/${DATA_LEAK}`),
    ]);
    expect(index.unresolved.map((u) => [u.type, u.id])).toEqual([
      ['role', 'rol-legacy'],
      ['risk', LEGACY_RISK],
      ['document', DOCUMENT_MISSING],
      ['control', CONTROL_MISSING],
      ['risk-scale', SCALE_MISSING],
    ]);
    expect(index.unresolved.slice(-3)).toEqual([
      { object: `control/${TOKENISATION}`, field: 'evidenceRefs', type: 'document', id: DOCUMENT_MISSING },
      { object: `risk/${DATA_LEAK}`, field: 'controlRefs', type: 'control', id: CONTROL_MISSING },
      { object: `risk/${DATA_LEAK}`, field: 'scaleRef', type: 'risk-scale', id: SCALE_MISSING },
    ]);
  });
});

describe('suppliers and customers (#1004, RM-06 § 5.1)', () => {
  test('are uses, with their type in the relation', async () => {
    const index = await usageIndex(await sipocHotelRepository());
    const of = (key: string): string[] => index.uses[key]!.flatMap((use) => ('element' in use ? [`${use.element} ${use.relation}`] : []));
    expect(of(`unit/${BOOKING_DESK}`)).toEqual(['Process_CheckIn supplier:unit']);
    expect(of(`role/${GUEST}`)).toEqual([
      'Process_CheckIn supplier:role', 'Process_CheckIn customer:role', 'Process_Billing customer:role',
    ]);
    expect(index.unresolved).toContainEqual(expect.objectContaining({ type: 'unit', id: UNIT_MISSING, relation: 'supplier:unit' }));
    expect(index.unresolved).toContainEqual(expect.objectContaining({ type: 'person', id: PERSON_SUPPLIER, relation: 'supplier:person' }));
  });

  test('a repeated one counts once, resolved or not; delete, replace and remove take every copy', async () => {
    const base = await sipocHotelRepository();
    const twice = (xml: string): string => xml.replace(/( *<lilasipoc:(?:supplier|customer) [^>]*>\n)/g, '$1$1');
    const document = withProcesses(base, processesOf(base).map((p) => ({ ...p, model: { ...p.model, xml: twice(p.model.xml) } })), { repository: true });
    expect(await usageIndex(document)).toEqual(await usageIndex(base));
    for (const choice of [{ removeReferences: true }, { replaceWith: FINANCE }]) {
      const { document: after } = await deleteCatalogObject(document, { id: BOOKING_DESK, ...choice });
      expect(processesOf(after).map((p) => p.model.xml).join()).not.toContain(BOOKING_DESK);
    }
    const guest = await deleteCatalogObject(document, { id: GUEST, removeReferences: true });
    expect(processesOf(guest.document).map((p) => p.model.xml).join()).not.toContain(GUEST);
  });

  test('one of an unknown type is no object\'s use, whatever has that type and id', async () => {
    const base = await sipocHotelRepository({ catalog: SIPOC_CATALOG });
    const document = withProcesses(base, processesOf(base).map((p) => (p.slug !== 'check-in' ? p : { ...p, model: {
      ...p.model,
      xml: p.model.xml.replace(`type="person" ref="${PERSON_SUPPLIER}"`, `type="person" ref="${BEN_CARTER}"`)
        .replace(`type="unit" ref="${BOOKING_DESK}"`, `type=" unit" ref="${BOOKING_DESK}"`),
    } })), { repository: true });
    const index = await usageIndex(document);
    expect(index.uses[`person/${BEN_CARTER}`]!.filter((use) => 'element' in use)).toEqual([]);
    expect(index.uses[`unit/${BOOKING_DESK}`]).toEqual([]);
    expect(index.unresolved).toContainEqual(expect.objectContaining({ type: ' unit', id: BOOKING_DESK, relation: 'supplier: unit' }));
  });
});

describe('what processes and tasks use and make (#1247, RM-08 § 6)', () => {
  const at = { process: 'process-h1chk1n0a2b3', slug: 'check-in' };

  test('are uses, with their type in the relation', async () => {
    const index = await usageIndex(withMakesAndUses(productsHotel()));
    expect(index.uses[`data-entity/${BOOKING}`]).toEqual([
      { ...at, element: 'Task_Verify', relation: 'uses:data-entity' }, { ...at, element: 'Task_Verify', relation: 'makes:data-entity' },
    ]);
    expect(index.uses[`product/${HOTEL_STAY}`]).toEqual([{ ...at, element: 'Process_CheckIn', relation: 'makes:product' }]);
    // Nothing else changed.
    const before = await usageIndex(productsHotel());
    expect({ ...index, uses: { ...index.uses, [`data-entity/${BOOKING}`]: [], [`product/${HOTEL_STAY}`]: [] } }).toEqual({ ...before, uses: { ...before.uses } });
  });

  test('an id of two types is told apart, a repeated one counts once, and an unknown type is no use', async () => {
    const named = (type: string, ref = 'constructor'): string => `<lilaobjects:uses type="${type}" ref="${ref}" />`;
    const document = withMakesAndUses(
      productsHotel(product('constructor', 'Odd product'), entity('constructor', 'Odd entity')),
      `${named('product').repeat(2)}${named('system').repeat(2)}${named('__proto__')}${named('product', '__proto__')}<lilaobjects:uses ref="constructor" /><lila:input ref="${BOOKING}" />`,
    );
    const index = await usageIndex(document);
    expect(index.uses['product/constructor']).toEqual([{ ...at, element: 'Task_Verify', relation: 'uses:product' }]);
    expect(index.uses['data-entity/constructor']).toEqual([]);
    expect(index.unresolved.filter((u) => 'element' in u && u.element === 'Task_Verify').map((u) => ['relation' in u && u.relation, u.type, u.id])).toEqual([
      ['uses:system', 'system', 'constructor'], ['uses:__proto__', '__proto__', 'constructor'], ['uses:product', 'product', '__proto__'], ['uses:', '', 'constructor'],
      // § 5.4: an input is a document; an entity with its id does not make it one.
      ['input', 'document', BOOKING],
    ]);
  });
});
