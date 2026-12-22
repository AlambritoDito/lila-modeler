/**
 * `assessRisk` and the checked writes of the assessment fields (#771, RM-03 § 4.1, § 6, § 8.2) on the
 * Risk Hotel.
 */
import { describe, expect, test } from 'vitest';

import {
  applyCatalogBatch,
  assessRisk,
  CatalogError,
  createCatalogObject,
  decodeLilaArchive,
  DEFAULT_SCALE_LABELS,
  deleteCatalogObject,
  encodeLila,
  lintCatalog,
  processesOf,
  updateCatalogObject,
  type AssessRiskRequest,
  type CatalogObject,
  type PlannedRow,
  type ProjectDocument,
} from '../../src/project/index.js';
import {
  ARCHIVE_LOST,
  CARD_FRAUD,
  DATA_LEAK,
  LOST_KEYS,
  NO_SHOW,
  OVERBOOKING,
  RISK_CATALOG,
  SCALE_5X5,
  SCALE_MISSING,
  TOKENISATION,
  RECONCILIATION,
  riskHotelLila,
} from './fixtures/risk-hotel.js';

const ASSESSMENT = ['scaleRef', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn'];
const open = async (catalog?: readonly CatalogObject[]): Promise<ProjectDocument> => (await decodeLilaArchive(await riskHotelLila(catalog))).document;
const find = (document: ProjectDocument, id: string): CatalogObject => document.catalog!.find((o) => o.id === id)!;
const problemOf = (work: () => unknown): CatalogError['problem'] => {
  try {
    work();
  } catch (error) {
    if (error instanceof CatalogError) return error.problem;
    throw error;
  }
  throw new Error('expected a CatalogError');
};
const assess = (document: ProjectDocument, id: string, request: Partial<AssessRiskRequest>) => assessRisk(document, { id, baseRevision: 1, ...request });
const assessmentOf = (object: CatalogObject) => ASSESSMENT.map((f) => object[f]);
const THREE = ['Low', 'Medium', 'High'];
const SCALE_3X3: CatalogObject = { type: 'risk-scale', id: 'constructor', name: '3 × 3', revision: 1, likelihoodLevels: THREE, impactLevels: THREE };
const without = (object: CatalogObject, ...fields: string[]): CatalogObject =>
  Object.fromEntries(Object.entries(object).filter(([key]) => !fields.includes(key))) as unknown as CatalogObject;
/** The no-scale variant of #771: no scale, and no assessment field on any risk. */
const NO_SCALE = RISK_CATALOG.filter((o) => o.id !== SCALE_5X5).map((o) => (o.type === 'risk' ? without(o, ...ASSESSMENT) : o));

describe('assessRisk', () => {
  test('sets a pair and the date, and changes nothing else', async () => {
    const document = await open();
    const before = JSON.stringify(document.catalog);
    const result = assess(document, NO_SHOW, { inherent: { likelihood: 2, impact: 3 }, assessedOn: '2026-12-01' });
    expect(result.object).toEqual({ ...find(document, NO_SHOW), revision: 2, inherentLikelihood: 2, inherentImpact: 3, assessedOn: '2026-12-01' });
    expect(result.change).toMatchObject({ created: [], updated: [`risk/${NO_SHOW}`], deleted: [] });
    expect(result.document.catalog!.filter((o) => o.id !== NO_SHOW)).toEqual(document.catalog!.filter((o) => o.id !== NO_SHOW));
    expect(JSON.stringify(document.catalog)).toBe(before);
  });

  test('completes a half pair, clears a pair, and refuses what cannot be written', async () => {
    const document = await open();
    const fixed = assess(document, ARCHIVE_LOST, { residual: { likelihood: 2, impact: 3 } });
    expect(assessmentOf(fixed.object)).toEqual([SCALE_5X5, 2, 4, 2, 3, undefined]);
    expect((await lintCatalog(fixed.document)).some((w) => 'object' in w && w.object === `risk/${ARCHIVE_LOST}`)).toBe(false);

    const cleared = assess(document, OVERBOOKING, { residual: null });
    expect(assessmentOf(cleared.object)).toEqual([SCALE_5X5, 4, 3, undefined, undefined, '2026-11-30']);
    expect(assess(document, OVERBOOKING, { assessedOn: null }).object.assessedOn).toBeUndefined();

    expect(problemOf(() => assess(document, OVERBOOKING, { inherent: { likelihood: 6, impact: 1 } }))).toEqual({
      reason: 'scale-range', field: 'inherentLikelihood', id: SCALE_5X5, level: 6, levels: 5,
    });
    expect(problemOf(() => assess(document, OVERBOOKING, { assessedOn: '2026-02-30' })).reason).toBe('invalid');
    expect(problemOf(() => assess(document, OVERBOOKING, { inherent: { likelihood: 2 } as never })).reason).toBe('invalid');
    expect(() => assessRisk(document, { id: OVERBOOKING, baseRevision: 7, residual: null })).toThrow(expect.objectContaining({ code: 'LILA-REVISION' }));
    expect(() => assess(document, TOKENISATION, {})).toThrow(expect.objectContaining({ code: 'LILA-NO-OBJECT' }));
  });

  test('a request that changes nothing keeps the input', async () => {
    const document = await open();
    const same = assess(document, OVERBOOKING, { inherent: { likelihood: 4, impact: 3 } });
    expect(same.changed).toBe(false);
    expect(same.document).toBe(document);
  });

  test('with no scale, creates the default one in the same result, in the labels given', async () => {
    const document = await open(NO_SCALE);
    const request = { inherent: { likelihood: 3, impact: 4 }, defaultScaleLabels: DEFAULT_SCALE_LABELS.es };
    const result = assess(document, NO_SHOW, request);
    const [key] = result.change.created;
    expect(key).toMatch(/^risk-scale\/risk-scale-[0-9a-z]{12}$/);
    expect(result.change.updated).toEqual([`risk/${NO_SHOW}`]);
    const scale = find(result.document, key!.split('/')[1]!);
    expect(scale).toEqual({
      type: 'risk-scale', id: scale.id, name: '5 × 5', revision: 1,
      likelihoodLevels: ['Rara', 'Improbable', 'Posible', 'Probable', 'Casi segura'],
      impactLevels: ['Insignificante', 'Menor', 'Moderado', 'Mayor', 'Grave'],
      bands: [{ name: 'Bajo', from: 1 }, { name: 'Medio', from: 5 }, { name: 'Alto', from: 12 }, { name: 'Crítico', from: 20 }],
    });
    expect(result.object.scaleRef).toBe(scale.id);
    expect(document.catalog!.some((o) => o.type === 'risk-scale')).toBe(false);
    // English when no labels are given; nothing is created when nothing is assessed, or the write is refused.
    const english = assess(document, NO_SHOW, { inherent: { likelihood: 1, impact: 1 } });
    expect(english.document.catalog!.find((o) => o.type === 'risk-scale')!.likelihoodLevels).toEqual(DEFAULT_SCALE_LABELS.en.likelihoodLevels);
    expect(assess(document, NO_SHOW, { inherent: null }).change.created).toEqual([]);
    expect(problemOf(() => assess(document, NO_SHOW, { inherent: { likelihood: 6, impact: 1 } })).reason).toBe('scale-range');
  });

  test('an unresolved stored scale is refused unless the call names one', async () => {
    const document = await open();
    const residual = { likelihood: 1, impact: 2 };
    expect(problemOf(() => assess(document, DATA_LEAK, { residual }))).toEqual({ reason: 'no-reference', field: 'scaleRef', type: 'risk-scale', id: SCALE_MISSING });
    expect(problemOf(() => assess(document, DATA_LEAK, { residual, scaleRef: TOKENISATION }))).toMatchObject({ reason: 'no-reference', found: 'control' });
    const moved = assess(document, DATA_LEAK, { residual, scaleRef: SCALE_5X5 });
    expect(moved.object.revision).toBe(2);
    expect(assessmentOf(moved.object)).toEqual([SCALE_5X5, 3, 3, 1, 2, undefined]);
  });

  test('several scales: one must be named; a scale with the id `constructor` is like any other', async () => {
    const loose = RISK_CATALOG.map((o) => (o.id === NO_SHOW ? without(o, 'scaleRef') : o));
    const document = await open([...loose, SCALE_3X3]);
    const inherent = { likelihood: 3, impact: 3 };
    expect(problemOf(() => assess(document, NO_SHOW, { inherent }))).toMatchObject({ reason: 'invalid', detail: expect.stringContaining('choose a scale') });
    expect(assess(document, NO_SHOW, { inherent, scaleRef: 'constructor' }).object.scaleRef).toBe('constructor');
    const only = await open([...loose.filter((o) => o.id !== SCALE_5X5), SCALE_3X3]);
    expect(assess(only, NO_SHOW, { inherent }).object.scaleRef).toBe('constructor');
    expect(problemOf(() => assess(only, NO_SHOW, { inherent: { likelihood: 4, impact: 1 } })).reason).toBe('scale-range');
    expect(assess(document, ARCHIVE_LOST, { residual: inherent }).change.updated).toEqual([`risk/${ARCHIVE_LOST}`]);
  });
});

const update = (row: number, type: 'risk' | 'risk-scale' | 'unit' | 'role', id: string, changes: Record<string, unknown>): PlannedRow =>
  ({ sheet: 's', row, type, action: 'update', id, baseRevision: 1, fields: Object.keys(changes), changes });

describe('the assessment fields in a checked write', () => {
  test('update: half a pair, values without a scale, an added scale; a rename does not re-check', async () => {
    const document = await open();
    const update = (id: string, fields: Record<string, unknown>) => updateCatalogObject(document, { id, baseRevision: 1, ...fields });
    expect(problemOf(() => update(NO_SHOW, { inherentLikelihood: 3 })).reason).toBe('invalid');
    expect(problemOf(() => update(NO_SHOW, { scaleRef: null, inherentLikelihood: 3, inherentImpact: 3 }))).toMatchObject({ reason: 'invalid', detail: expect.stringContaining('scaleRef') });
    expect(problemOf(() => update(NO_SHOW, { scaleRef: SCALE_MISSING })).reason).toBe('no-reference');
    expect(problemOf(() => update(NO_SHOW, { inherentLikelihood: 1, inherentImpact: 6 })).reason).toBe('scale-range');
    expect(update(NO_SHOW, { inherentLikelihood: 1, inherentImpact: 5 }).changed).toBe(true);
    const renamed = update(ARCHIVE_LOST, { name: 'Lost archive' });
    expect(assessmentOf(renamed.object)).toEqual(assessmentOf(find(document, ARCHIVE_LOST)));
    // A stored scale that matches nothing is not re-checked (RM-03 § 8.2).
    expect(update(DATA_LEAK, { inherentLikelihood: 9 }).changed).toBe(true);
  });

  test('create checks them too', async () => {
    const document = await open();
    const risk = { type: 'risk', name: 'R', scaleRef: SCALE_5X5 };
    expect(problemOf(() => createCatalogObject(document, { ...risk, residualImpact: 1 })).reason).toBe('invalid');
    expect(problemOf(() => createCatalogObject(document, { ...risk, residualLikelihood: 6, residualImpact: 1 })).reason).toBe('scale-range');
  });

  test('batch: the range is checked against the scale as the batch leaves it', async () => {
    const document = await open(NO_SCALE);
    const scale = { name: 'S', likelihoodLevels: THREE, impactLevels: THREE };
    const values = (likelihood: number) => ({ scaleRef: 'scale-1', inherentLikelihood: likelihood, inherentImpact: 1 });
    const result = applyCatalogBatch(document, [
      { ...update(2, 'risk-scale', 'scale-1', scale), action: 'create' },
      update(3, 'risk', NO_SHOW, values(3)),
      update(4, 'risk', OVERBOOKING, values(4)),
      update(5, 'risk', CARD_FRAUD, { inherentLikelihood: 1 }),
    ]);
    expect(result.applied).toBe(2);
    expect(result.refused.map((r) => [r.row, r.column, r.reason])).toEqual([[4, 'inherentLikelihood', 'invalid'], [5, 'inherentImpact', 'invalid']]);
  });

  test('batch: a refusal elsewhere in the batch never lets a bad assessment through', async () => {
    const document = await open();
    const result = applyCatalogBatch(document, [
      update(2, 'risk', NO_SHOW, { inherentLikelihood: 99, inherentImpact: 1 }),
      update(3, 'risk', OVERBOOKING, { residualImpact: null }),
      update(4, 'risk', ARCHIVE_LOST, { ownerRef: 'nope' }),
    ]);
    expect(result.applied).toBe(0);
    expect(result.refused.map((r) => [r.row, r.reason])).toEqual([[2, 'invalid'], [3, 'invalid'], [4, 'no-reference']]);
    expect(result.document).toBe(document);
  });

  test('batch, random mixed rows: no applied row breaks the assessment rules', async () => {
    const units: CatalogObject[] = [
      { type: 'unit', id: 'unit-a', name: 'A', revision: 1 },
      { type: 'unit', id: 'unit-b', name: 'B', revision: 1 },
    ];
    const document = await open([...RISK_CATALOG, SCALE_3X3, ...units]);
    const risks = document.catalog!.filter((o) => o.type === 'risk');
    const assessmentWarningsOf = async (d: ProjectDocument) =>
      (await lintCatalog(d)).flatMap((w) => (w.code.startsWith('W-RIESGO') && 'object' in w ? [{ object: w.object, message: w.message }] : []));
    const old = new Set((await assessmentWarningsOf(document)).map((w) => w.message));
    const roles = document.catalog!.filter((o) => o.type === 'role').map((o) => o.id);
    const processes = processesOf(document).map((p) => p.id!);
    let linked = 0;
    let unlinked = 0;
    let seed = 771;
    const random = <T>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length]!;
    const LEVEL = [null, 1, 2, 3, 4, 5, 6, 99];
    let applied = 0;
    let refused = 0;
    for (let round = 0; round < 250; round++) {
      const rows = new Map<string, ReturnType<typeof update>>();
      for (let n = random([1, 2, 3, 4, 5, 6]); n > 0; n--) {
        const kind = random(['risk', 'risk', 'risk', 'create', 'scale', 'new-scale', 'dangling', 'stale', 'cycle', 'pool', 'pool']);
        const risk = random(risks).id;
        const pair = random(['inherent', 'residual']);
        const values = random([
          { [`${pair}Likelihood`]: random(LEVEL), [`${pair}Impact`]: random(LEVEL) },
          { [`${pair}Impact`]: random(LEVEL) },
          { scaleRef: random([null, SCALE_5X5, 'constructor', 'scale-new', SCALE_MISSING, 'gone']) },
          { scaleRef: random([SCALE_5X5, 'constructor', 'scale-new']), inherentLikelihood: random(LEVEL), inherentImpact: random(LEVEL) },
        ]);
        const levels = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, random([2, 3, 5, 6]));
        const scale = random([SCALE_5X5, 'constructor']);
        if (kind === 'risk') rows.set(risk, update(0, 'risk', risk, values));
        if (kind === 'create') rows.set(`new-${n}`, { ...update(0, 'risk', `risk-new-${n}`, { name: 'N', ...values }), action: 'create' });
        if (kind === 'scale') rows.set(scale, update(0, 'risk-scale', scale, { likelihoodLevels: levels, impactLevels: levels, bands: null }));
        if (kind === 'new-scale') rows.set('scale-new', { ...update(0, 'risk-scale', 'scale-new', { name: 'S', likelihoodLevels: levels, impactLevels: levels }), action: 'create' });
        if (kind === 'dangling') rows.set(risk, update(0, 'risk', risk, { ...values, ownerRef: 'nope' }));
        if (kind === 'stale') rows.set(risk, { ...update(0, 'risk', risk, values), baseRevision: 9 });
        if (kind === 'pool') {
          const role = random(roles);
          rows.set(role, update(0, 'role', role, { poolLinks: [{ process: random([...processes, 'process-missing']), pool: random(['a', 'b']) }] }));
        }
        if (kind === 'cycle') {
          rows.set('unit-a', update(0, 'unit', 'unit-a', { parentRef: 'unit-b' }));
          rows.set('unit-b', update(0, 'unit', 'unit-b', { parentRef: 'unit-a' }));
        }
      }
      const batch = [...rows.values()].map((row, at) => ({ ...row, row: at + 2 }));
      const result = applyCatalogBatch(document, batch);
      applied += result.applied;
      refused += result.refused.length;
      const changed = new Set(
        result.document.catalog!.filter((o) => o.type === 'risk' && JSON.stringify(assessmentOf(o)) !== JSON.stringify(assessmentOf(find(document, o.id) ?? {} as CatalogObject))).map((o) => `risk/${o.id}`),
      );
      const bad = (await assessmentWarningsOf(result.document)).filter((w) => changed.has(w.object) || !old.has(w.message));
      expect(bad, JSON.stringify(batch)).toEqual([]);
      // Nor does an applied role link a process the repository does not have (#96).
      for (const role of result.document.catalog!.filter((o) => o.type === 'role')) {
        for (const link of (role.poolLinks ?? []) as { process: string }[]) expect(processes, JSON.stringify(batch)).toContain(link.process);
      }
      linked += result.change.updated.filter((key) => key.startsWith('role/')).length;
      unlinked += result.refused.filter((r) => r.column === 'poolLinks').length;
    }
    expect(applied).toBeGreaterThan(100);
    expect(linked).toBeGreaterThan(10);
    expect(unlinked).toBeGreaterThan(10);
    expect(refused).toBeGreaterThan(100);
  }, 30_000);

  test('no operation on a control, a role or a risk touches any assessment, except deleting a scale with removeReferences', async () => {
    const document = await open([...RISK_CATALOG, SCALE_3X3]);
    const assessments = (d: ProjectDocument) => d.catalog!.filter((o) => o.type === 'risk').map((o) => [o.id, ...assessmentOf(o)]);
    const expected = assessments(document);
    const role = find(document, OVERBOOKING).ownerRef as string;
    const results = [
      await deleteCatalogObject(document, { id: TOKENISATION, removeReferences: true }),
      await deleteCatalogObject(document, { id: TOKENISATION, replaceWith: RECONCILIATION }),
      await deleteCatalogObject(document, { id: role, removeReferences: true }),
      updateCatalogObject(document, { id: TOKENISATION, baseRevision: 1, key: false, kind: 'detective' }),
      updateCatalogObject(document, { id: OVERBOOKING, baseRevision: 1, controlRefs: null }),
      updateCatalogObject(document, { id: SCALE_5X5, baseRevision: 1, name: 'Renamed' }),
      createCatalogObject(document, { type: 'control', name: 'New' }),
    ];
    for (const result of results) expect(assessments(result.document)).toEqual(expected);
    const replaced = await deleteCatalogObject(await open([...RISK_CATALOG, { ...SCALE_3X3, likelihoodLevels: find(document, SCALE_5X5).likelihoodLevels, impactLevels: find(document, SCALE_5X5).impactLevels } as CatalogObject]), { id: SCALE_5X5, replaceWith: 'constructor' });
    expect(assessments(replaced.document).map((row) => row.slice(2))).toEqual(expected.map((row) => row.slice(2)));
  });

  test('the assessed document saves and reopens without problems', async () => {
    const result = assess(await open(NO_SCALE), NO_SHOW, { inherent: { likelihood: 3, impact: 4 }, assessedOn: '2026-12-01' });
    const reopened = (await decodeLilaArchive(encodeLila(result.document))).document;
    expect(reopened.problems ?? []).toEqual([]);
    expect(find(reopened, NO_SHOW)).toEqual(result.object);
  });
});
