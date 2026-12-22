/**
 * The risk scale, risk and control types (#770, RM-03 § 4.4–4.6, § 2.6): field rules, read-only,
 * canonical order, settable fields, the usage index and the object lint on the Risk Hotel.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  applyCatalogBatch,
  CatalogError,
  catalogColumns,
  catalogFieldProblems,
  createCatalogObject,
  decodeLilaArchive,
  encodeLila,
  lintCatalog,
  updateCatalogObject,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import {
  ARCHIVE_LOST,
  CARD_FRAUD,
  CONTROL_MISSING,
  DATA_LEAK,
  DOCUMENT_MISSING,
  KEY_CARD_AUDIT,
  LOST_KEYS,
  OVERBOOKING,
  RISK_CATALOG,
  SCALE_5X5,
  SCALE_MISSING,
  TOKENISATION,
  riskHotelLila,
} from './fixtures/risk-hotel.js';

const open = async (catalog?: readonly CatalogObject[]) => decodeLilaArchive(await riskHotelLila(catalog));
const problemOf = (work: () => unknown): CatalogError['problem'] => {
  try {
    work();
  } catch (error) {
    if (error instanceof CatalogError) return error.problem;
    throw error;
  }
  throw new Error('expected a CatalogError');
};
const find = (document: ProjectDocument, id: string): CatalogObject => document.catalog!.find((o) => o.id === id)!;
const patched = (id: string, patch: Record<string, unknown>): CatalogObject[] =>
  RISK_CATALOG.map((o) => (o.id === id ? ({ ...o, ...patch } as CatalogObject) : o));
const THREE = ['Low', 'Medium', 'High'];
const TWO_BANDS = [{ from: 1, name: 'Low' }, { from: 5, name: 'Medium' }, { from: 12, name: 'High' }];
const scaleWrite = (fields: Record<string, unknown>) => ({ id: SCALE_5X5, baseRevision: 1, ...fields });

describe('the Risk Hotel', () => {
  test('all 20 objects load without problems and can be written', async () => {
    const { document } = await open();
    expect(document.catalog!).toHaveLength(RISK_CATALOG.length);
    expect(document.catalog!).toHaveLength(20);
    expect(document.problems ?? []).toEqual([]);
    const bytes = await riskHotelLila();
    const read = decodeLilaArchive(bytes);
    expect(Buffer.from(encodeLila(read.document, read.preserved)).equals(Buffer.from(bytes))).toBe(true);

    expect(updateCatalogObject(document, { id: OVERBOOKING, baseRevision: 1, name: 'Overbooking at peak' }).object.revision).toBe(2);
    const control = createCatalogObject(document, { type: 'control', name: 'Night key count', kind: 'detective' }).object;
    expect(control.id).toMatch(/^control-[0-9a-z]{12}$/);
    const scale = createCatalogObject(document, { type: 'risk-scale', name: '3 × 3', likelihoodLevels: THREE, impactLevels: THREE });
    expect(scale.object.id).toMatch(/^risk-scale-[0-9a-z]{12}$/);
    const refused = problemOf(() => createCatalogObject(document, { type: 'risk-scale', name: 'x', likelihoodLevels: ['Low'], impactLevels: THREE }));
    expect(refused).toMatchObject({ reason: 'invalid', detail: expect.stringContaining('"likelihoodLevels"') });
    expect(problemOf(() => createCatalogObject(document, { type: 'risk-scale', name: 'x' })).reason).toBe('invalid');
  });

  test('canonical order, false and empty lists removed, assessment fields not settable', async () => {
    const { document } = await open();
    const made = createCatalogObject(document, {
      type: 'control', name: 'C', evidenceRefs: [], key: false, frequency: 'weekly', method: 'manual', kind: 'corrective',
    });
    expect(Object.keys(made.object)).toEqual(['type', 'id', 'name', 'revision', 'kind', 'method', 'frequency']);
    const written = strFromU8(unzipSync(encodeLila(made.document))[`catalog/control/${made.object.id}.json`]!);
    expect(Object.keys(JSON.parse(written) as object)).toEqual(Object.keys(made.object));
    const scale = updateCatalogObject(document, scaleWrite({ bands: [] }));
    expect(Object.keys(scale.object)).toEqual(['type', 'id', 'name', 'revision', 'likelihoodLevels', 'impactLevels']);

    // Only a risk takes the assessment fields (#771).
    for (const field of ['scaleRef', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn']) {
      expect(problemOf(() => updateCatalogObject(document, { id: TOKENISATION, baseRevision: 1, [field]: 1 }))).toEqual({
        reason: 'unknown-field', type: 'control', field,
      });
    }
    expect(problemOf(() => updateCatalogObject(document, { id: OVERBOOKING, baseRevision: 1, controlRefs: [CONTROL_MISSING] })).reason).toBe('no-reference');
    expect(catalogColumns(find(document, OVERBOOKING)).filter((c) => c.editable).map((c) => c.key)).toEqual([
      'name', 'description', 'ownerRef', 'controlRefs', 'scaleRef', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn',
    ]);
  });

  test.each([
    ['kind', { kind: 'compensating' }],
    ['method', { method: 'robot' }],
    ['frequency', { frequency: 'hourly' }],
    ['key', { key: 'yes' }],
    ['evidenceRefs', { evidenceRefs: 'x' }],
    ['ownerRef', { ownerRef: 7 }],
  ])('a control with an invalid %s is read-only and keeps its bytes', async (field, patch) => {
    const { document, preserved } = await open(patched(KEY_CARD_AUDIT, patch));
    expect(document.problems).toEqual([
      { file: `catalog/control/${KEY_CARD_AUDIT}.json`, message: expect.stringMatching(new RegExp(`^"${field}" .* Loaded read-only; kept as is\\.$`)) },
    ]);
    const refused = problemOf(() => updateCatalogObject(document, { id: KEY_CARD_AUDIT, baseRevision: 1, name: 'X' }));
    expect(refused.reason).toBe('read-only');
    expect(new CatalogError(refused).message).toContain('has a field this build cannot read');
    const entry = `catalog/control/${KEY_CARD_AUDIT}.json`;
    const before = unzipSync(encodeLila(document, preserved))[entry]!;
    expect(unzipSync(await riskHotelLila(patched(KEY_CARD_AUDIT, patch)))[entry]).toEqual(before);
  });

  test('the other rules of a risk and a scale', () => {
    const risk = (patch: Record<string, unknown>) => catalogFieldProblems({ type: 'risk', id: 'r', name: 'R', revision: 1, ...patch });
    expect(risk({ inherentLikelihood: 0 })).toEqual(['"inherentLikelihood" must be an integer of at least 1.']);
    expect(risk({ residualImpact: 1.5, assessedOn: '2026-02-30', scaleRef: 3 }).map((p) => p.split('"')[1])).toEqual(['scaleRef', 'residualImpact', 'assessedOn']);
    expect(risk({ assessedOn: '2028-02-29', inherentLikelihood: 9, unknown: 1 })).toEqual([]);
    const scale = (patch: Record<string, unknown>) =>
      catalogFieldProblems({ type: 'risk-scale', id: 's', name: 'S', revision: 1, likelihoodLevels: THREE, impactLevels: THREE, ...patch }).map((p) => p.split('"')[1]);
    expect(scale({})).toEqual([]);
    expect(scale({ impactLevels: ['One'] })).toEqual(['impactLevels']);
    expect(scale({ likelihoodLevels: undefined, bands: [] })).toEqual(['likelihoodLevels']);
    expect(scale({ likelihoodLevels: ['a', ' '] })).toEqual(['likelihoodLevels']);
    expect(scale({ likelihoodLevels: Array.from({ length: 11 }, (_, i) => `${i}`) })).toEqual(['likelihoodLevels']);
    for (const bands of [[{ from: 2, name: 'a' }], [{ from: 1, name: 'a' }, { from: 1, name: 'b' }], [{ from: 1, name: 'a' }, { from: 10, name: 'b' }], [{ from: 1, name: ' ' }], 'x']) {
      expect(scale({ bands })).toEqual(['bands']);
    }
  });

  test('a band whose name and from both change keeps the members at its position (#1055)', async () => {
    const stored = (find((await open()).document, SCALE_5X5)['bands'] as object[]).map((band) => ({ ...band, color: 'kept' }));
    const { document } = await open(patched(SCALE_5X5, { bands: stored }));
    const written = stored.map((band, at) => (at === 1 ? { name: 'Z', from: 6 } : band));
    const { object } = updateCatalogObject(document, scaleWrite({ bands: written }));
    expect(object['bands']).toEqual(stored.map((band, at) => (at === 1 ? { ...band, name: 'Z', from: 6 } : band)));
  });

  test('a changed band with nothing to keep is written in the order its writer sends (#1055)', async () => {
    const { document } = await open();
    const written = [{ from: 1, name: 'Low' }, { from: 6, name: 'Z' }, { from: 12, name: 'High' }, { from: 20, name: 'Critical' }];
    const { object } = updateCatalogObject(document, scaleWrite({ bands: written }));
    expect(JSON.stringify((object['bands'] as object[])[1])).toBe('{"from":6,"name":"Z"}');
  });

  test('changing the number of levels', async () => {
    const { document } = await open();
    const fewer = { likelihoodLevels: ['Rare', 'Possible', 'Likely'], bands: TWO_BANDS };
    expect(problemOf(() => updateCatalogObject(document, scaleWrite(fewer)))).toEqual({
      reason: 'scale-in-use', id: SCALE_5X5, risks: [`risk/${LOST_KEYS}`, `risk/${OVERBOOKING}`],
    });
    // The stored band "from 20" is above 15: invalid comes first.
    expect(problemOf(() => updateCatalogObject(document, scaleWrite({ likelihoodLevels: fewer.likelihoodLevels })))).toMatchObject({
      reason: 'invalid', detail: expect.stringContaining('"bands"'),
    });
    const scale = find(document, SCALE_5X5);
    const renamed = updateCatalogObject(document, scaleWrite({ likelihoodLevels: ['Very rare', ...(scale['likelihoodLevels'] as string[]).slice(1)] }));
    expect(renamed.change.updated).toEqual([`risk-scale/${SCALE_5X5}`]);
    const batch = applyCatalogBatch(document, [{ sheet: 's', row: 2, type: 'risk-scale', action: 'update', id: SCALE_5X5, baseRevision: 1, fields: Object.keys(fewer), changes: fewer }]);
    expect(batch.applied).toBe(0);
    expect(batch.refused[0]!.message).toContain(`risk/${LOST_KEYS}`);
  });

  test.each([
    [OVERBOOKING, { inherentLikelihood: 0 }, 'risk'],
    [SCALE_5X5, { impactLevels: ['Only'] }, 'risk-scale'],
    [SCALE_5X5, { likelihoodLevels: undefined }, 'risk-scale'],
  ])('%s with %o is read-only, never excluded', async (id, patch, type) => {
    const { document } = await open(patched(id, patch));
    expect(document.catalog!).toHaveLength(20);
    expect(document.problems!.map((p) => p.file)).toEqual([`catalog/${type}/${id}.json`]);
    expect(problemOf(() => updateCatalogObject(document, { id, baseRevision: 1, name: 'X' })).reason).toBe('read-only');
  });

  test('lint: the object warnings, in catalog, field and list order, in both languages', async () => {
    const { document } = await open();
    const objects = async (locale: 'en' | 'es') => (await lintCatalog(document, undefined, { locale })).filter((w) => 'object' in w);
    const control = `control/${TOKENISATION}`;
    const fraud = `risk/${CARD_FRAUD}`;
    const leak = `risk/${DATA_LEAK}`;
    expect((await objects('en')).map((w) => [w.code, w.message])).toEqual([
      ['W-REF-SIN-CATALOGO', `${control}: the evidenceRefs reference "${DOCUMENT_MISSING}" matches no document object in the catalog; it is kept as it is.`],
      ['W-RIESGO-EVALUACION-INCOMPLETA', expect.stringContaining('risk/constructor: ')],
      ['W-REF-DUPLICADA', `${fraud}: controlRefs lists "${TOKENISATION}" more than once; it counts once.`],
      ['W-RIESGO-FUERA-DE-ESCALA', expect.stringContaining(`risk/${LOST_KEYS}: `)],
      ['W-REF-SIN-CATALOGO', `${leak}: the controlRefs reference "${CONTROL_MISSING}" matches no control object in the catalog; it is kept as it is.`],
      ['W-REF-SIN-CATALOGO', `${leak}: the scaleRef reference "${SCALE_MISSING}" matches no risk-scale object in the catalog; it is kept as it is.`],
    ]);
    expect((await objects('es')).filter((w) => !w.code.startsWith('W-RIESGO')).map((w) => w.message)).toEqual([
      `${control}: la referencia evidenceRefs "${DOCUMENT_MISSING}" no coincide con ningún objeto document del catálogo; se conserva tal cual.`,
      `${fraud}: controlRefs lista "${TOKENISATION}" más de una vez; cuenta una vez.`,
      `${leak}: la referencia controlRefs "${CONTROL_MISSING}" no coincide con ningún objeto control del catálogo; se conserva tal cual.`,
      `${leak}: la referencia scaleRef "${SCALE_MISSING}" no coincide con ningún objeto risk-scale del catálogo; se conserva tal cual.`,
    ]);
    const all = await lintCatalog(document);
    expect(all.slice(-6).every((w) => 'object' in w)).toBe(true);
    expect(find(document, ARCHIVE_LOST).type).toBe('risk');
  });
});
