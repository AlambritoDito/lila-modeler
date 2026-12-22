/** Safe delete with risks, controls and scales (#770, RM-03 § 8.4, § 6.4) on the Risk Hotel. */
import { describe, expect, test } from 'vitest';

import { readCatalogReferences } from '../../src/bpmn/index.js';
import {
  CatalogError,
  createCatalogObject,
  decodeLilaArchive,
  deleteCatalogObject,
  encodeLila,
  processesOf,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { AUDITOR, SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import {
  ARCHIVE_LOST,
  CARD_FRAUD,
  CONTROL_MISSING,
  DATA_LEAK,
  DEPOSIT_CHECK,
  LOST_KEYS,
  NIGHT_AUDIT,
  NO_SHOW,
  OVERBOOKING,
  RECONCILIATION,
  RISK_CATALOG,
  SCALE_5X5,
  SCALE_MISSING,
  TOKENISATION,
  riskHotelLila,
  riskHotelRepository,
  withReferences,
} from './fixtures/risk-hotel.js';

const open = async (): Promise<ProjectDocument> => decodeLilaArchive(await riskHotelLila()).document;
const find = (document: ProjectDocument, type: string, id: string): CatalogObject | undefined =>
  document.catalog!.find((o) => o.type === type && o.id === id);
const problemOf = async (work: Promise<unknown>): Promise<CatalogError['problem']> =>
  work.then(
    () => { throw new Error('expected a CatalogError'); },
    (error: unknown) => (error as CatalogError).problem,
  );
const references = async (document: ProjectDocument, slug: string) =>
  readCatalogReferences(processesOf(document).find((p) => p.slug === slug)!.model.xml);
const ON_SCALE = [ARCHIVE_LOST, CARD_FRAUD, NO_SHOW, LOST_KEYS, OVERBOOKING];

describe('safe delete of the Risk Hotel', () => {
  test('a document used as evidence is in use', async () => {
    const problem = await problemOf(deleteCatalogObject(await open(), { id: NIGHT_AUDIT }));
    expect(problem).toMatchObject({ reason: 'in-use', uses: [{ object: `control/${RECONCILIATION}`, field: 'evidenceRefs' }] });
  });

  test('replacing the Auditor rewrites the owners of controls and risks', async () => {
    const result = await deleteCatalogObject(await open(), { id: AUDITOR, replaceWith: SHIFT_SUPERVISOR });
    expect(result.change.updated).toEqual([`control/${RECONCILIATION}`, `document/${NIGHT_AUDIT}`, `risk/${ARCHIVE_LOST}`, `risk/${DATA_LEAK}`]);
    for (const key of result.change.updated) {
      const [type, id] = key.split('/') as [string, string];
      expect(find(result.document, type, id)).toMatchObject({ revision: 2, ownerRef: SHIFT_SUPERVISOR });
    }
    expect(result.change.processes.map((p) => [p.slug, p.references])).toEqual([['check-in', 1], ['archive', 1]]);
  });

  test('removing a control leaves every assessment as it was', async () => {
    const document = await open();
    const result = await deleteCatalogObject(document, { id: TOKENISATION, removeReferences: true });
    const fraud = find(result.document, 'risk', CARD_FRAUD)!;
    expect(fraud).not.toHaveProperty('controlRefs');
    expect(fraud).toMatchObject({ inherentLikelihood: 3, inherentImpact: 5 });
    expect(find(result.document, 'risk', DATA_LEAK)).toMatchObject({ controlRefs: [CONTROL_MISSING], inherentLikelihood: 3, inherentImpact: 3 });
    expect((await references(result.document, 'check-in')).filter((r) => r.elementId === 'Task_Payment' && r.kind === 'controlRef')).toEqual([]);
  });

  test('replacing a control listed twice writes the new one once', async () => {
    const result = await deleteCatalogObject(await open(), { id: TOKENISATION, replaceWith: RECONCILIATION });
    expect(find(result.document, 'risk', CARD_FRAUD)!['controlRefs']).toEqual([RECONCILIATION]);
  });

  test('a scale: in use, removed with the assessments, replaced only by one of its size', async () => {
    const document = await open();
    const refused = await problemOf(deleteCatalogObject(document, { id: SCALE_5X5 }));
    expect(refused).toMatchObject({ reason: 'in-use', uses: ON_SCALE.map((id) => ({ object: `risk/${id}`, field: 'scaleRef' })) });

    const removed = await deleteCatalogObject(document, { id: SCALE_5X5, removeReferences: true });
    expect(removed.change.updated).toEqual(ON_SCALE.map((id) => `risk/${id}`));
    expect(find(removed.document, 'risk', OVERBOOKING)).toEqual({
      type: 'risk', id: OVERBOOKING, name: 'Overbooking', revision: 2, ownerRef: SHIFT_SUPERVISOR, controlRefs: [RECONCILIATION],
    });
    for (const id of ON_SCALE) {
      const keys = Object.keys(find(removed.document, 'risk', id)!);
      expect(keys.filter((k) => /^(scaleRef|inherent|residual|assessedOn)/.test(k))).toEqual([]);
    }
    expect(find(removed.document, 'risk', DATA_LEAK)).toEqual(find(document, 'risk', DATA_LEAK));

    const small = createCatalogObject(document, { type: 'risk-scale', name: '3 × 3', likelihoodLevels: ['L', 'M', 'H'], impactLevels: ['L', 'M', 'H'] });
    const other = await problemOf(deleteCatalogObject(small.document, { id: SCALE_5X5, replaceWith: small.object.id }));
    expect(other).toEqual({ reason: 'replace-scale', id: SCALE_5X5, replaceWith: small.object.id });
    const missing = await problemOf(deleteCatalogObject(document, { id: SCALE_5X5, replaceWith: SCALE_MISSING }));
    expect(missing.reason).toBe('no-object');

    const five = createCatalogObject(document, { type: 'risk-scale', name: 'again', likelihoodLevels: ['1', '2', '3', '4', '5'], impactLevels: ['1', '2', '3', '4', '5'] });
    const moved = await deleteCatalogObject(five.document, { id: SCALE_5X5, replaceWith: five.object.id });
    expect(find(moved.document, 'risk', OVERBOOKING)).toMatchObject({ scaleRef: five.object.id, inherentLikelihood: 4, assessedOn: '2026-11-30' });
  });

  test('a risk with a use loses its riskRef; an unused one just goes', async () => {
    const document = await open();
    const before = processesOf(document).find((p) => p.slug === 'archive')!.model.revision;
    const result = await deleteCatalogObject(document, { type: 'risk', id: ARCHIVE_LOST, removeReferences: true });
    expect(processesOf(result.document).find((p) => p.slug === 'archive')!.model.revision).toBe(before + 1);
    expect((await references(result.document, 'archive')).filter((r) => r.kind === 'riskRef')).toEqual([]);
    const unused = await deleteCatalogObject(document, { id: NO_SHOW });
    expect(unused.change.deleted).toEqual([`risk/${NO_SHOW}`]);
  });

  test('a read-only control keeps its evidence: the delete is refused', async () => {
    const catalog = RISK_CATALOG.map((o) => (o.id === RECONCILIATION ? { ...o, kind: 'compensating' } : o));
    const document = await riskHotelRepository(catalog);
    const problem = await problemOf(deleteCatalogObject(document, { id: NIGHT_AUDIT, removeReferences: true }));
    expect(problem).toMatchObject({ reason: 'read-only', id: RECONCILIATION });
  });

  test('a control with the id `constructor` is listed, used and deletable like any other', async () => {
    const catalog = RISK_CATALOG.map((o) => {
      if (o.id === DEPOSIT_CHECK) return { ...o, id: 'constructor' };
      return o.id === NO_SHOW ? { ...o, controlRefs: ['constructor'] } : o;
    });
    const base = await riskHotelRepository(catalog);
    const document = decodeLilaArchive(
      encodeLila(await withReferences(base, [['check-in', 'Task_Verify', { controlRef: ['constructor'] }]])),
    ).document;
    expect((await usageIndex(document)).uses['control/constructor']).toEqual([
      expect.objectContaining({ element: 'Task_Verify', relation: 'controlRef' }),
      { object: `risk/${NO_SHOW}`, field: 'controlRefs' },
    ]);
    const result = await deleteCatalogObject(document, { type: 'control', id: 'constructor', removeReferences: true });
    expect(find(result.document, 'risk', NO_SHOW)).not.toHaveProperty('controlRefs');
    expect((await references(result.document, 'check-in')).filter((r) => r.ref === 'constructor')).toEqual([]);
  });
});
