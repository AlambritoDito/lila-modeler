/**
 * The catalog lint of #95 (RM-01 § 3.4): `W-REF-SIN-CATALOGO` for a BPMN reference that matches no
 * object of the type it expects, `W-ACTIVIDAD-SIN-RESPONSABLE` for an activity without an R, and
 * nothing at all for a version 1 or 2 project. Synthetic hotel of `fixtures/catalog-hotel.ts`.
 */
import { describe, expect, test } from 'vitest';

import { AnnotationContentLossError } from '../../src/bpmn/annotate.js';
import {
  asVersion3,
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  lintCatalog,
  objectWarnings,
  processesOf,
  qualityWarnings,
  recordModels,
  usageIndex,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
  type QualityRecord,
} from '../../src/project/index.js';
import { HOTEL_PROCESSES, hotelDocument, hotelModel } from './fixtures/catalog-hotel.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, RECEPTIONIST as RECEPTIONIST_ID, SHIFT_SUPERVISOR, hotelRepository } from './fixtures/hotel.js';
import { CTOR_KIT, FRONT_KIT, KIT_TABLE } from './fixtures/kit.js';
import { DATA_LEAK, RISK_CATALOG, SCALE_5X5, riskHotelLila, riskHotelRepository } from './fixtures/risk-hotel.js';
import { PERSON_SUPPLIER, sipocHotelRepository, UNIT_MISSING } from './fixtures/sipoc-hotel.js';
import { BEN_CARTER } from './fixtures/insights-hotel.js';
import { BOOKING, productsHotel, withMakesAndUses } from './fixtures/products-hotel.js';
import {
  ACTION_DONE, ACTION_OVERDUE, ACTION_VERIFIED, CHECK_IN, entryOf, FINDING, FINDING_KEYS, QUALITY_RECORDS, SAVED_VERSION, withQuality,
} from './fixtures/quality-hotel.js';
import { MISSING_PROCESS } from './fixtures/hotel-pools.js';
import { frozenEntry, versionsHotel } from './fixtures/versions-hotel.js';

const RECEPTIONIST: CatalogObject = { type: 'role', id: 'role-7k2m9q4x1pzd', name: 'Receptionist', revision: 1, unitRef: 'unit-b3r8w1c6k0qe' };
const FRONT_OFFICE: CatalogObject = { type: 'unit', id: 'unit-b3r8w1c6k0qe', name: 'Front office', revision: 1 };
/** Its owner resolves: object references have their own warnings, tested below (#780). */
const PMS: CatalogObject = { type: 'system', id: 'system-m4q8w2k6z1rd', name: 'Property management', revision: 1, ownerRef: 'role-7k2m9q4x1pzd' };
const NO_SHOW: CatalogObject = { type: 'risk', id: 'risk-c5n2v8b1x7qa', name: 'No-show', revision: 1 };

const R = `<lila:responsibility type="R" roleRef="${RECEPTIONIST.id}" />`;

/** The hotel v3 with the four objects above; `xml(slug)` replaces a process's model when it answers one. */
function hotel(extensions: (slug: string) => string, xml: (slug: string) => string | undefined = () => undefined): ProjectDocument {
  const base = asVersion3({ ...hotelDocument(2), catalog: [RECEPTIONIST, FRONT_OFFICE, PMS, NO_SHOW] });
  const processes = processesOf(base).map((p) => {
    const spec = HOTEL_PROCESSES.find((h) => h.slug === p.slug)!;
    return { ...p, model: { ...p.model, xml: xml(p.slug) ?? hotelModel(spec.bpmnId, spec.name, spec.task, extensions(p.slug)) } };
  });
  return withProcesses(base, processes);
}

/** A model with every kind of node: only the five activities may get `W-ACTIVIDAD-SIN-RESPONSABLE`. */
function everyKind(raci: string): string {
  const ext = (body: string): string => (body === '' ? '' : `<bpmn:extensionElements>${body}</bpmn:extensionElements>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_Kinds" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process_Kinds" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1"><bpmn:lane id="Lane_Desk" name="Desk">${ext(R)}<bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
    <bpmn:startEvent id="Start_1">${ext(R)}</bpmn:startEvent>
    <bpmn:userTask id="Task_User">${ext(raci)}</bpmn:userTask>
    <bpmn:serviceTask id="Task_Service">${ext(R)}</bpmn:serviceTask>
    <bpmn:exclusiveGateway id="Gateway_1" />
    <bpmn:intermediateThrowEvent id="Event_1" />
    <bpmn:subProcess id="Sub_1">
      <bpmn:task id="Task_Inner" />
    </bpmn:subProcess>
    <bpmn:callActivity id="Call_1" calledElement="Process_Other" />
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
</bpmn:definitions>
`;
}

describe('lintCatalog (#95)', () => {
  test('the Receptionist on every task: no warning; one task hand-edited to roleRef="ghost": one', async () => {
    expect(await lintCatalog(hotel(() => R))).toEqual([]);

    const edited = hotel((slug) => (slug === 'check-out' ? R.replace(RECEPTIONIST.id, 'ghost') : R));
    const ids = processesOf(edited).map((p) => p.id!);
    const warnings = await lintCatalog(edited);
    expect(warnings).toEqual([
      {
        code: 'W-REF-SIN-CATALOGO',
        process: ids[1],
        slug: 'check-out',
        element: 'Task_1',
        relation: 'responsibility:R',
        type: 'role',
        ref: 'ghost',
        message: `Task_1 (process ${ids[1]}): the responsibility:R reference "ghost" matches no role object in the catalog; it is kept as it is.`,
      },
    ]);
    // An R whose role is missing is still a Responsible: no `W-ACTIVIDAD-SIN-RESPONSABLE` on top.
    const [es] = await lintCatalog(edited, undefined, { locale: 'es' });
    expect(es!.message).toBe(`Task_1 (proceso ${ids[1]}): la referencia responsibility:R "ghost" no coincide con ningún objeto role del catálogo; se conserva tal cual.`);
  });

  test('a task with only A, C or I has no Responsible; events, gateways and lanes never warn', async () => {
    const document = hotel(
      () => R,
      (slug) => (slug === 'room-service' ? everyKind(`<lila:responsibility type="A" roleRef="${RECEPTIONIST.id}" /><lila:responsibility type="C" roleRef="${RECEPTIONIST.id}" /><lila:responsibility type="I" roleRef="${RECEPTIONIST.id}" />`) : undefined),
    );
    const process = processesOf(document)[2]!.id!;
    const warnings = await lintCatalog(document);
    expect(warnings.map((w) => [w.code, w.slug, w.element])).toEqual([
      ['W-ACTIVIDAD-SIN-RESPONSABLE', 'room-service', 'Task_User'],
      ['W-ACTIVIDAD-SIN-RESPONSABLE', 'room-service', 'Sub_1'],
      ['W-ACTIVIDAD-SIN-RESPONSABLE', 'room-service', 'Task_Inner'],
      ['W-ACTIVIDAD-SIN-RESPONSABLE', 'room-service', 'Call_1'],
    ]);
    expect(warnings[0]).toEqual({
      code: 'W-ACTIVIDAD-SIN-RESPONSABLE',
      process,
      slug: 'room-service',
      element: 'Task_User',
      message: `Task_User (process ${process}): the activity has no Responsible role (lila:responsibility type="R").`,
    });
  });

  test('a riskRef to a preserved risk object resolves; one to a missing risk does not', async () => {
    expect(await lintCatalog(hotel(() => `${R}<lila:riskRef ref="${NO_SHOW.id}" />`))).toEqual([]);
    const warnings = await lintCatalog(hotel((slug) => (slug === 'check-in' ? `${R}<lila:riskRef ref="risk-gone00000000" />` : R)));
    expect(warnings.map((w) => [w.code, w.slug, w.relation, w.type, w.ref])).toEqual([
      ['W-REF-SIN-CATALOGO', 'check-in', 'riskRef', 'risk', 'risk-gone00000000'],
    ]);
  });

  test('one warning per process, element, relation and id; a reference resolves only against the type it expects', async () => {
    const document = hotel((slug) =>
      slug === 'check-in'
        ? `${R}<lila:systemRef ref="POS" /><lila:systemRef ref="POS" /><lila:documentRef ref="POS" /><lila:documentRef ref="${PMS.id}" />`
        : R,
    );
    const warnings = await lintCatalog(document);
    expect(warnings.map((w) => [w.relation, w.type, w.ref])).toEqual([
      ['systemRef', 'system', 'POS'],
      ['documentRef', 'document', 'POS'],
      ['documentRef', 'document', PMS.id],
    ]);
  });

  test('a version 1 or 2 project gets no catalog warnings, whatever its typed ids', async () => {
    for (const version of [1, 2] as const) {
      const document = hotelDocument(version, { handTyped: true });
      expect((await usageIndex(document)).unresolved.length).toBeGreaterThan(0);
      expect(await lintCatalog(document)).toEqual([]);
    }
    expect(await lintCatalog({ ...hotelDocument(2), processes: [] })).toEqual([]);
  });

  test('an empty version 3 catalog: every reference is unresolved', async () => {
    const document = asVersion3(hotelDocument(2, { handTyped: true }));
    const warnings = await lintCatalog(document);
    expect(warnings).toHaveLength(6);
    expect(warnings.map((w) => w.slug)).toEqual(['check-in', 'check-in', 'check-out', 'check-out', 'room-service', 'room-service']);
  });

  test('uses the index it is given, and refuses a model it cannot read without losing content', async () => {
    const document = hotel((slug) => (slug === 'check-out' ? '' : R));
    const index = await usageIndex(document);
    expect(await lintCatalog(document, index)).toEqual(await lintCatalog(document));
    expect((await lintCatalog(document)).map((w) => [w.code, w.slug])).toEqual([['W-ACTIVIDAD-SIN-RESPONSABLE', 'check-out']]);

    const broken = hotel(() => R, (slug) => (slug === 'check-in' ? hotelModel('Process_CheckIn', 'Check-in', 'Twice').replace('id="End_1"', 'id="Task_1"') : undefined));
    await expect(lintCatalog(broken)).rejects.toBeInstanceOf(AnnotationContentLossError);
  });
});

describe('object warnings (#780)', () => {
  const broken = (): ProjectDocument => decodeLila(encodeLila(hotelRepository(HOTEL_CATALOG.map((o) =>
    o.id === AUDITOR ? { ...o, unitRef: 'unit-h0n0n3x1st00' } : o.id === SHIFT_SUPERVISOR ? { ...o, unitRef: BILLING_CLERK } : o,
  ))));

  test('follow the process warnings, in catalog order, in both languages', async () => {
    const before = await lintCatalog(hotelRepository());
    const warnings = await lintCatalog(broken());
    expect(before).toHaveLength(5);
    expect(warnings.slice(0, 5)).toEqual(before);
    expect(warnings.slice(5)).toEqual([
      {
        code: 'W-REF-SIN-CATALOGO', object: `role/${SHIFT_SUPERVISOR}`, field: 'unitRef', type: 'unit', ref: BILLING_CLERK, found: 'role',
        message: `role/${SHIFT_SUPERVISOR}: the unitRef reference "${BILLING_CLERK}" matches no unit object in the catalog (a role has that id); it is kept as it is.`,
      },
      {
        code: 'W-REF-SIN-CATALOGO', object: `role/${AUDITOR}`, field: 'unitRef', type: 'unit', ref: 'unit-h0n0n3x1st00',
        message: `role/${AUDITOR}: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog; it is kept as it is.`,
      },
    ]);
    expect((await lintCatalog(broken(), undefined, { locale: 'es' })).slice(5).map((w) => w.message)).toEqual([
      `role/${SHIFT_SUPERVISOR}: la referencia unitRef "${BILLING_CLERK}" no coincide con ningún objeto unit del catálogo (un role tiene ese id); se conserva tal cual.`,
      `role/${AUDITOR}: la referencia unitRef "unit-h0n0n3x1st00" no coincide con ningún objeto unit del catálogo; se conserva tal cual.`,
    ]);
  });

  test('a list: a repeated id and an unresolved one; unknown types are skipped by default', async () => {
    const catalog = [...HOTEL_CATALOG, FRONT_KIT, CTOR_KIT];
    expect(objectWarnings(catalog, { table: KIT_TABLE }).map((w) => [w.code, w.message])).toEqual([
      ['W-REF-DUPLICADA', `kit/kit-h1fr0ntk1t00: roleRefs lists "${RECEPTIONIST_ID}" more than once; it counts once.`],
      ['W-REF-SIN-CATALOGO', 'kit/constructor: the roleRefs reference "role-h0gh0st0000r" matches no role object in the catalog; it is kept as it is.'],
    ]);
    expect(objectWarnings(catalog, { table: KIT_TABLE, locale: 'es' })[0]!.message)
      .toBe(`kit/kit-h1fr0ntk1t00: roleRefs lista "${RECEPTIONIST_ID}" más de una vez; cuenta una vez.`);
    expect(objectWarnings(catalog)).toEqual([]);
  });

  test('a version 2 project gets none', async () => {
    expect(await lintCatalog({ ...broken(), formatVersion: 2, catalog: undefined } as unknown as ProjectDocument)).toEqual([]);
  });
});

describe('the assessment warnings of the Risk Hotel (#771)', () => {
  const assessmentOf = async (catalog: readonly CatalogObject[], locale: 'en' | 'es' = 'en') =>
    (await lintCatalog((await decodeLilaArchive(await riskHotelLila(catalog))).document, undefined, { locale })).filter((w) => w.code.startsWith('W-RIESGO'));

  test('two warnings, in both languages', async () => {
    expect((await assessmentOf(RISK_CATALOG)).map((w) => [w.code, w.message])).toEqual([
      ['W-RIESGO-EVALUACION-INCOMPLETA', 'risk/constructor: the residual assessment has residualLikelihood without residualImpact; it is kept as it is and not placed.'],
      ['W-RIESGO-FUERA-DE-ESCALA', `risk/risk-h3l0stk3yc4d: the inherent assessment (6, 2) is outside the scale ${SCALE_5X5}; it is kept as it is and not placed.`],
    ]);
    expect((await assessmentOf(RISK_CATALOG, 'es')).map((w) => w.message)).toEqual([
      'risk/constructor: la evaluación residual tiene residualLikelihood sin residualImpact; se conserva tal cual y no se ubica.',
      `risk/risk-h3l0stk3yc4d: la evaluación inherente (6, 2) está fuera de la escala ${SCALE_5X5}; se conserva tal cual y no se ubica.`,
    ]);
  });

  test('the full order of the object warnings', async () => {
    const all = await lintCatalog((await decodeLilaArchive(await riskHotelLila())).document);
    const first = all.findIndex((w) => 'object' in w);
    expect(all.slice(first).map((w) => ('object' in w ? [w.object, w.code, w.field] : []))).toEqual([
      ['control/control-h2c4rdt0k3n0', 'W-REF-SIN-CATALOGO', 'evidenceRefs'],
      ['risk/constructor', 'W-RIESGO-EVALUACION-INCOMPLETA', 'residualLikelihood'],
      ['risk/risk-h1c4rdfr4ud0', 'W-REF-DUPLICADA', 'controlRefs'],
      ['risk/risk-h3l0stk3yc4d', 'W-RIESGO-FUERA-DE-ESCALA', 'inherentLikelihood'],
      ['risk/risk-h4gu3std4t4l', 'W-REF-SIN-CATALOGO', 'controlRefs'],
      ['risk/risk-h4gu3std4t4l', 'W-REF-SIN-CATALOGO', 'scaleRef'],
    ]);
  });

  test('one warning per cause; values without a scale; a scale without a grid; an id `constructor`', async () => {
    const patched = (id: string, patch: Record<string, unknown>) => RISK_CATALOG.map((o) => (o.id === id ? ({ ...o, ...patch } as CatalogObject) : o));
    const codesOf = async (catalog: readonly CatalogObject[]) =>
      (await lintCatalog(await riskHotelRepository(catalog))).flatMap((w) => ('object' in w && w.object === `risk/${DATA_LEAK}` ? [w.code] : []));
    expect(await codesOf(patched(DATA_LEAK, { inherentLikelihood: 9, inherentImpact: 9, residualImpact: 1 }))).toEqual(['W-REF-SIN-CATALOGO', 'W-REF-SIN-CATALOGO']);

    const loose = patched(DATA_LEAK, { scaleRef: undefined, residualImpact: 1 });
    expect((await assessmentOf(loose)).filter((w) => 'object' in w && w.object === `risk/${DATA_LEAK}`).map((w) => w.message)).toEqual([
      `risk/${DATA_LEAK}: the assessment has values and no scaleRef; it is kept as it is and not placed.`,
      `risk/${DATA_LEAK}: the residual assessment has residualImpact without residualLikelihood; it is kept as it is and not placed.`,
    ]);

    const gridless = patched(SCALE_5X5, { likelihoodLevels: ['Only'] });
    expect((await assessmentOf(gridless)).map((w) => w.code)).toEqual(['W-RIESGO-EVALUACION-INCOMPLETA']);

    const renamed = RISK_CATALOG.map((o) =>
      o.id === SCALE_5X5 ? { ...o, id: 'constructor' } : o.scaleRef === SCALE_5X5 ? ({ ...o, scaleRef: 'constructor' } as CatalogObject) : o,
    );
    expect((await assessmentOf(renamed)).map((w) => w.message).join('\n')).toContain('outside the scale constructor;');
  });
});

describe('suppliers and customers (#1004, RM-06 § 7)', () => {
  const texts = async (locale: 'en' | 'es', edit: (xml: string) => string = (xml) => xml): Promise<string[]> => {
    const base = await sipocHotelRepository();
    const document = withProcesses(base, processesOf(base).map((p) => ({ ...p, model: { ...p.model, xml: edit(p.model.xml) } })), { repository: true });
    return (await lintCatalog(document, undefined, { locale })).flatMap((w) => (/(supplier|customer):/.test(w.message) ? [w.message] : []));
  };

  test('a missing unit and an entry of an unknown type, in both languages', async () => {
    expect(await texts('en')).toEqual([
      `Process_CheckIn (process process-h1chk1n0a2b3): the supplier:unit reference "${UNIT_MISSING}" matches no unit object in the catalog; it is kept as it is.`,
      `Process_CheckIn (process process-h1chk1n0a2b3): the type of the supplier:person reference "${PERSON_SUPPLIER}" is neither role nor unit, so it points at no object; it is kept as it is.`,
    ]);
    expect(await texts('es')).toEqual([
      `Process_CheckIn (proceso process-h1chk1n0a2b3): la referencia supplier:unit "${UNIT_MISSING}" no coincide con ningún objeto unit del catálogo; se conserva tal cual.`,
      `Process_CheckIn (proceso process-h1chk1n0a2b3): el tipo de la referencia supplier:person "${PERSON_SUPPLIER}" no es ni role ni unit, así que no apunta a ningún objeto; se conserva tal cual.`,
    ]);
  });

  test('a person who exists does not change it; no type and an empty ref', async () => {
    expect((await texts('en', (xml) => xml.replace(PERSON_SUPPLIER, BEN_CARTER)))[1]).toContain(`supplier:person reference "${BEN_CARTER}" is neither role nor unit`);
    expect((await texts('en', (xml) => xml.replace(' type="person"', '')))[1]).toContain(`the type of the supplier: reference "${PERSON_SUPPLIER}"`);
    expect((await texts('en', (xml) => xml.replace(UNIT_MISSING, '')))[0]).toContain('the supplier:unit reference "" matches no unit object');
  });
});

describe('quality records (RM-10 § 9.1, #1293)', () => {
  const recordOf = (id: string): QualityRecord => QUALITY_RECORDS.find((r) => r.id === id)!;
  const onVersions = async () => {
    const hotel = await versionsHotel();
    const document: ProjectDocument = { ...withQuality(hotel.document), versions: hotel.cards };
    const models = await recordModels(document, async (id) => hotel.files[frozenEntry(id, 'model.bpmn')] ?? null);
    return { document, models };
  };
  const changed = (document: ProjectDocument, ...records: readonly QualityRecord[]): ProjectDocument => ({
    ...document,
    qualityRecords: document.qualityRecords!.map((r) => records.find((c) => c.id === r.id) ?? r),
  });
  const codes = async (document: ProjectDocument) => (await qualityWarnings(document)).map((w) => ('file' in w ? [w.code, w.field] : [w.code]));
  const KEYS = entryOf('quality-finding', FINDING_KEYS);
  const absent = (element: string) => ({
    code: 'W-REGISTRO-AUSENTE',
    file: KEYS,
    field: 'about',
    message: `${KEYS}: about names ${element} (process ${CHECK_IN}), which is not in the repository; it is kept as it is.`,
  });

  test('the versions fixture has two warnings, the last of the catalog warnings, in both languages', async () => {
    const { document, models } = await onVersions();
    expect(await qualityWarnings(document, { models })).toEqual([absent('__proto__'), absent('toString')]);
    expect((await qualityWarnings(document, { models, locale: 'es' })).map((w) => w.message)).toEqual(
      ['__proto__', 'toString'].map((element) => `${KEYS}: about nombra ${element} (process ${CHECK_IN}), que no está en el repositorio; se conserva tal cual.`),
    );
    // Without the content of the versions, their elements say nothing.
    expect(await qualityWarnings(document)).toEqual([absent('__proto__'), absent('toString')]);
    const all = await lintCatalog(document);
    expect(all.slice(-2)).toEqual([absent('__proto__'), absent('toString')]);
    expect(all.slice(0, -2)).toEqual(await lintCatalog({ ...document, quality: undefined }));
  });

  test('off or without a switch: none', async () => {
    const { document, models } = await onVersions();
    // A missing owner is said without reading any model.
    const broken = changed(document, { ...recordOf(FINDING), ownerRef: 'gone' });
    expect(await codes(broken)).toContainEqual(['W-REGISTRO-AUSENTE', 'ownerRef']);
    for (const options of [{}, { models }]) {
      expect(await qualityWarnings({ ...broken, quality: { formatVersion: 1, enabled: false } }, options)).toEqual([]);
      expect(await qualityWarnings({ ...broken, quality: undefined }, options)).toEqual([]);
    }
  });

  test('each reference, once per distinct one, in the order of the fields', async () => {
    const { document, models } = await onVersions();
    const file = entryOf('quality-finding', FINDING);
    const finding: QualityRecord = {
      ...recordOf(FINDING),
      about: [
        { process: MISSING_PROCESS, element: 'a' },
        { process: MISSING_PROCESS, element: 'b' },
        { process: CHECK_IN, version: 'version-gone' },
        { process: CHECK_IN, version: SAVED_VERSION, element: 'Task_Gone' },
        { object: { type: 'system', id: 'system-h0pms00000a1' } },
      ],
      auditRef: 'gone', ownerRef: 'gone', evidenceRefs: ['gone', 'gone'],
    };
    const action = { ...recordOf(ACTION_DONE), findingRefs: ['gone'], auditRef: 'an unknown field of an action' };
    const warnings = await qualityWarnings(changed({ ...document, qualityRecords: [action, finding] }), { models });
    expect(warnings.map((w) => w.message.slice(w.message.indexOf(': ') + 2).replace(/, which is not.*/, ''))).toEqual([
      'findingRefs names quality-finding/gone',
      `about names process ${MISSING_PROCESS}`,
      'about names version version-gone',
      `about names Task_Gone (process ${CHECK_IN})`,
      'about names system/system-h0pms00000a1',
      'auditRef names quality-audit/gone',
      'ownerRef names role/gone',
      'evidenceRefs names document/gone',
    ]);
    expect((warnings.at(-1) as { file: string }).file).toBe(file);
  });

  test('a date that does not fit the state, and open actions of a closed finding', async () => {
    const { document, models } = await onVersions();
    const only = async (doc: ProjectDocument) => (await qualityWarnings(doc, { models })).filter((w) => w.code !== 'W-REGISTRO-AUSENTE');
    const verified = await only(changed(document, { ...recordOf(ACTION_OVERDUE), verifiedOn: '2026-12-20' }));
    expect(verified).toEqual([{
      code: 'W-REGISTRO-ESTADO', file: entryOf('quality-action', ACTION_OVERDUE), field: 'verifiedOn',
      message: `${entryOf('quality-action', ACTION_OVERDUE)}: "verifiedOn" does not fit the state open; it is kept as it is.`,
    }]);
    const closed: QualityRecord = { ...recordOf(FINDING), state: 'closed', closedOn: '2026-12-01' };
    const reopened = [ACTION_DONE, ACTION_VERIFIED].map((id): QualityRecord => {
      const { doneOn: _done, verifiedOn: _verified, effective: _effective, ...rest } = recordOf(id);
      return { ...rest, state: 'open' } as QualityRecord;
    });
    const pairs = await only(changed(document, closed, ...reopened));
    const file = entryOf('quality-finding', FINDING);
    expect(pairs).toEqual([ACTION_DONE, ACTION_VERIFIED].map((action) => ({
      code: 'W-REGISTRO-ESTADO', file, field: 'state', message: `${file}: the finding is closed and the action ${action} is still open.`,
    })));
    // A required date that is missing: the first field.
    expect(await codes(changed(document, { ...recordOf(ACTION_VERIFIED), doneOn: undefined, effective: undefined }))).toContainEqual(['W-REGISTRO-ESTADO', 'doneOn']);
  });

  test('a date before the other of its pair', async () => {
    const { document } = await onVersions();
    const file = entryOf('quality-finding', FINDING);
    const finding: QualityRecord = { ...recordOf(FINDING), state: 'closed', closedOn: '2026-11-01' };
    expect((await qualityWarnings(changed(document, finding))).filter((w) => w.code === 'W-REGISTRO-FECHAS')).toEqual([{
      code: 'W-REGISTRO-FECHAS', file, field: 'closedOn', message: `${file}: "closedOn" is before "foundOn"; it is kept as it is.`,
    }]);
    expect(await codes(changed(document, { ...recordOf(ACTION_VERIFIED), verifiedOn: '2026-12-07' }))).toContainEqual(['W-REGISTRO-FECHAS', 'verifiedOn']);
    // The same day is in order.
    const sameDay = changed(document, { ...finding, closedOn: finding.foundOn as string }, { ...recordOf(ACTION_VERIFIED), verifiedOn: '2026-12-08' });
    expect((await codes(sameDay)).filter(([code]) => code === 'W-REGISTRO-FECHAS')).toEqual([]);
  });

  test('1,000 warnings, then how many are left out', async () => {
    const { document } = await onVersions();
    const findings = Array.from({ length: 30 }, (_, f): QualityRecord => ({
      formatVersion: 1, type: 'quality-finding', id: `f-${f}`, name: 'F', state: 'open', kind: 'observation',
      about: Array.from({ length: 50 }, (_, i) => ({ process: CHECK_IN, element: `Task_${f}_${i}` })),
    }));
    const warnings = await qualityWarnings({ ...document, qualityRecords: findings });
    expect(warnings).toHaveLength(1001);
    expect(warnings.at(-1)).toEqual({ code: 'W-REGISTRO-LIMITE', count: 500, message: '500 more warnings about quality records are left out (limit 1,000).' });
  });
});

describe('what an element uses and makes (#1247, RM-08 § 7)', () => {
  test('a missing id and an unknown type, whatever object has that id, in both languages', async () => {
    const task = `<lilaobjects:uses type="product" ref="product-gone" /><lilaobjects:makes type="system" ref="constructor" /><lila:input ref="${BOOKING}" />`;
    const document = withMakesAndUses(productsHotel({ type: 'system', id: 'constructor', name: 'Front desk', revision: 1 }), task);
    const of = async (locale: 'en' | 'es') => (await lintCatalog(document, undefined, { locale })).filter((w) => 'element' in w && w.element === 'Task_Verify');
    const at = { code: 'W-REF-SIN-CATALOGO', process: 'process-h1chk1n0a2b3', slug: 'check-in', element: 'Task_Verify' };
    expect(await of('en')).toEqual([
      { ...at, relation: 'uses:product', type: 'product', ref: 'product-gone', message: 'Task_Verify (process process-h1chk1n0a2b3): the uses:product reference "product-gone" matches no product object in the catalog; it is kept as it is.' },
      { ...at, relation: 'makes:system', type: 'system', ref: 'constructor', message: 'Task_Verify (process process-h1chk1n0a2b3): the type of the makes:system reference "constructor" is neither product nor data-entity, so it points at no object; it is kept as it is.' },
      { ...at, relation: 'input', type: 'document', ref: BOOKING, message: `Task_Verify (process process-h1chk1n0a2b3): the input reference "${BOOKING}" matches no document object in the catalog; it is kept as it is.` },
    ]);
    expect((await of('es')).map((w) => w.message).slice(0, 2)).toEqual([
      'Task_Verify (proceso process-h1chk1n0a2b3): la referencia uses:product "product-gone" no coincide con ningún objeto product del catálogo; se conserva tal cual.',
      'Task_Verify (proceso process-h1chk1n0a2b3): el tipo de la referencia makes:system "constructor" no es ni product ni data-entity, así que no apunta a ningún objeto; se conserva tal cual.',
    ]);
  });
});
