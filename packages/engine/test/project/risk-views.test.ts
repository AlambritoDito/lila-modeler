/** The risk views of #799 (RM-03 § 6.3–6.5) on the Risk Hotel. */
import { describe, expect, test } from 'vitest';
import {
  CatalogError,
  decodeLilaArchive,
  MATRIX_CELLS,
  processRegister,
  riskAssessment,
  riskControlMatrix,
  riskCoverage,
  riskHeatmap,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
  type RiskBasis,
} from '../../src/project/index.js';
import {
  ARCHIVE_LOST,
  CARD_FRAUD,
  CONTROL_MISSING,
  DATA_LEAK,
  DEPOSIT_CHECK,
  KEY_CARD_AUDIT,
  LEGACY_RISK,
  LOST_KEYS,
  NO_SHOW,
  OVERBOOKING,
  RECONCILIATION,
  RISK_CATALOG,
  SCALE_5X5,
  TOKENISATION,
  riskHotelLila,
  riskHotelRepository,
  withReferences,
} from './fixtures/risk-hotel.js';

const RISKS = [ARCHIVE_LOST, CARD_FRAUD, DATA_LEAK, LOST_KEYS, NO_SHOW, OVERBOOKING];
const BASES: readonly RiskBasis[] = ['inherent', 'residual'];
const LEVELS = ['L', 'M', 'H'];
const SCALE_3X3: CatalogObject = { type: 'risk-scale', id: 'constructor', name: '3 × 3', revision: 1, likelihoodLevels: LEVELS, impactLevels: LEVELS };
const NO_GRID: CatalogObject = { type: 'risk-scale', id: 'risk-scale-nogrid000000', name: 'broken', revision: 1, likelihoodLevels: LEVELS, impactLevels: ['only'] };
const risk = (id: string, fields: Record<string, unknown>): CatalogObject => ({ type: 'risk', id, name: id, revision: 1, ...fields });

const heatmap = (basis: RiskBasis, catalog: readonly CatalogObject[] = RISK_CATALOG, scale = SCALE_5X5, risks?: string[]) =>
  riskHeatmap(catalog, { scale, basis, risks });

/** The non-empty cells as `"l,i": [ids, score, band]`. */
const filled = (view: ReturnType<typeof riskHeatmap>) =>
  Object.fromEntries(view.cells.flat().filter((c) => c.risks.length > 0).map((c) => [`${c.likelihood},${c.impact}`, [c.risks, c.score, c.band]]));

const sets = (view: ReturnType<typeof riskHeatmap>) => [view.notAssessed, view.notPlaceable, view.unresolvedScale];
const everyId = (view: ReturnType<typeof riskHeatmap>) => [...view.cells.flat().flatMap((c) => c.risks), ...sets(view).flat()];

describe('riskAssessment', () => {
  const placed = (likelihood: number, impact: number, band: string) => ({ state: 'placed', likelihood, impact, score: likelihood * impact, band });
  test.each([
    [ARCHIVE_LOST, placed(2, 4, 'Medium'), { state: 'not-placeable', reason: 'incomplete', likelihood: 2 }],
    [CARD_FRAUD, placed(3, 5, 'High'), { state: 'not-assessed' }],
    [NO_SHOW, { state: 'not-assessed' }, { state: 'not-assessed' }],
    [LOST_KEYS, { state: 'not-placeable', reason: 'outside', likelihood: 6, impact: 2 }, placed(2, 2, 'Low')],
    [DATA_LEAK, { state: 'scale-not-in-catalog', likelihood: 3, impact: 3 }, { state: 'scale-not-in-catalog' }],
    [OVERBOOKING, placed(4, 3, 'High'), placed(2, 3, 'Medium')],
  ])('%s', (id, inherent, residual) => {
    expect(riskAssessment(RISK_CATALOG, id, 'inherent')).toStrictEqual(inherent);
    expect(riskAssessment(RISK_CATALOG, id, 'residual')).toStrictEqual(residual);
  });

  test('no scale, no grid, unknown id', () => {
    const pair = { inherentLikelihood: 2, inherentImpact: 2 };
    const catalog = [NO_GRID, risk('a', pair), risk('b', { ...pair, scaleRef: NO_GRID.id })];
    expect(riskAssessment(catalog, 'a', 'inherent')).toMatchObject({ state: 'not-placeable', reason: 'no-scale' });
    expect(riskAssessment(catalog, 'b', 'inherent')).toMatchObject({ state: 'not-placeable', reason: 'no-grid' });
    expect(() => riskAssessment(catalog, 'risk-nope', 'inherent')).toThrow(RangeError);
  });

  test('broken bands leave a grid and no band', () => {
    const scale = { ...SCALE_3X3, bands: [{ name: 'Low', from: 2 }] };
    const catalog = [scale, risk('a', { scaleRef: scale.id, inherentLikelihood: 3, inherentImpact: 3 })];
    expect(riskAssessment(catalog, 'a', 'inherent')).toMatchObject({ state: 'placed', score: 9, band: null });
  });
});

describe('riskHeatmap', () => {
  test('inherent', () => {
    const view = heatmap('inherent');
    expect(view.cells.map((row) => row.length)).toEqual([5, 5, 5, 5, 5]);
    expect(filled(view)).toEqual({ '2,4': [[ARCHIVE_LOST], 8, 'Medium'], '3,5': [[CARD_FRAUD], 15, 'High'], '4,3': [[OVERBOOKING], 12, 'High'] });
    expect(view.cells[4]![4]).toEqual({ likelihood: 5, impact: 5, score: 25, band: 'Critical', risks: [] });
    expect(sets(view)).toEqual([[NO_SHOW], [LOST_KEYS], [DATA_LEAK]]);
  });

  test('residual', () => {
    const view = heatmap('residual');
    expect(filled(view)).toEqual({ '2,2': [[LOST_KEYS], 4, 'Low'], '2,3': [[OVERBOOKING], 6, 'Medium'] });
    expect(sets(view)).toEqual([[CARD_FRAUD, NO_SHOW], [ARCHIVE_LOST], [DATA_LEAK]]);
  });

  test.each(BASES)('partition and a second scale, %s', (basis) => {
    expect(everyId(heatmap(basis)).sort()).toEqual([...RISKS].sort());
    const other = heatmap(basis, [...RISK_CATALOG, SCALE_3X3], SCALE_3X3.id);
    expect(filled(other)).toEqual({});
    expect(sets(other)).toEqual([[], [], [DATA_LEAK]]);
  });

  test('no scaleRef, no grid, the risks filter, an unknown scale', () => {
    const catalog = [...RISK_CATALOG, SCALE_3X3, NO_GRID, risk('valued', { inherentLikelihood: 2, inherentImpact: 2 }), risk('bare', {})];
    for (const scale of [SCALE_5X5, SCALE_3X3.id]) {
      const view = heatmap('inherent', catalog, scale);
      expect(view.notPlaceable).toContain('valued');
      expect(view.notAssessed).toContain('bare');
    }
    const broken = heatmap('inherent', [...catalog, risk('on-broken', { scaleRef: NO_GRID.id, inherentLikelihood: 1, inherentImpact: 1 })], NO_GRID.id);
    expect(broken.cells).toEqual([]);
    expect(broken.notPlaceable).toEqual(['on-broken', 'valued']);
    const one = heatmap('inherent', RISK_CATALOG, SCALE_5X5, [OVERBOOKING]);
    expect(everyId(one)).toEqual([OVERBOOKING]);
    expect(() => heatmap('inherent', RISK_CATALOG, 'risk-scale-nope')).toThrow(CatalogError);
  });

  test('partition and agreement with riskAssessment over generated catalogs', () => {
    let seed = 7;
    const pick = <T>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length]!;
    const VALUES = [undefined, 1, 2, 3, 4, 6, 0, '2'];
    const SCALES = [undefined, SCALE_5X5, SCALE_3X3.id, NO_GRID.id, 'risk-scale-gone'];
    for (let round = 0; round < 50; round++) {
      const risks = Array.from({ length: 20 }, (_, n) =>
        risk(`r${n}`, Object.fromEntries(Object.entries({
          scaleRef: pick(SCALES), inherentLikelihood: pick(VALUES), inherentImpact: pick(VALUES), residualLikelihood: pick(VALUES), residualImpact: pick(VALUES),
        }).filter(([, value]) => value !== undefined))));
      const catalog = [...RISK_CATALOG.filter((o) => o.type !== 'risk'), SCALE_3X3, NO_GRID, ...risks];
      for (const basis of BASES) {
        for (const scale of [SCALE_5X5, SCALE_3X3.id, NO_GRID.id]) {
          const view = heatmap(basis, catalog, scale);
          const seen = everyId(view);
          expect(new Set(seen).size).toBe(seen.length);
          for (const { id, scaleRef } of risks) {
            const at = riskAssessment(catalog, id, basis);
            const elsewhere = at.state !== 'scale-not-in-catalog' && scaleRef !== undefined && scaleRef !== scale;
            expect(seen.includes(id)).toBe(!elsewhere);
            if (elsewhere) continue;
            const cell = view.cells.flat().find((c) => c.risks.includes(id));
            expect(cell !== undefined).toBe(at.state === 'placed');
            if (cell) expect(at).toMatchObject({ likelihood: cell.likelihood, impact: cell.impact, score: cell.score, band: cell.band });
            expect(view.notAssessed.includes(id)).toBe(at.state === 'not-assessed');
            expect(view.notPlaceable.includes(id)).toBe(at.state === 'not-placeable');
            expect(view.unresolvedScale.includes(id)).toBe(at.state === 'scale-not-in-catalog');
          }
        }
      }
    }
  });
});

describe('riskControlMatrix', () => {
  test('the Risk Hotel', () => {
    const view = riskControlMatrix(RISK_CATALOG);
    expect(view.risks.map((r) => r.name)).toEqual(['Archived records lost', 'Card fraud at the desk', 'Guest data leak', 'Lost key cards', 'No-show without deposit', 'Overbooking']);
    expect(view.controls.map((c) => c.name)).toEqual(['Card tokenisation', 'Daily booking reconciliation', 'Deposit check at booking', 'Key card audit']);
    const truths = view.cells.flatMap((row, r) => row.flatMap((on, c) => (on ? [[view.risks[r]!.id, view.controls[c]!.id]] : [])));
    expect(truths).toEqual([[CARD_FRAUD, TOKENISATION], [DATA_LEAK, TOKENISATION], [NO_SHOW, DEPOSIT_CHECK], [OVERBOOKING, RECONCILIATION]]);
    expect(view.unresolved).toEqual([{ risk: DATA_LEAK, control: CONTROL_MISSING }]);
    expect(view.risksWithoutControls).toEqual([ARCHIVE_LOST, LOST_KEYS]);
    expect(view.controlsWithoutRisks).toEqual([KEY_CARD_AUDIT]);
    expect(view.truncated).toBeUndefined();
  });

  test('a control and a scale with the id `constructor`', () => {
    const control: CatalogObject = { type: 'control', id: 'constructor', name: 'Aaa', revision: 1 };
    const view = riskControlMatrix([...RISK_CATALOG, control]);
    expect(view.controls[0]).toEqual({ id: 'constructor', name: 'Aaa' });
    expect(view.controlsWithoutRisks).toEqual(['constructor', KEY_CARD_AUDIT]);
    expect(heatmap('inherent', [...RISK_CATALOG, SCALE_3X3, control], 'constructor').cells).toHaveLength(3);
  });

  test('too many cells are left out, marked, and the lists stay whole', () => {
    const side = Math.ceil(Math.sqrt(MATRIX_CELLS)) + 1;
    const catalog = Array.from({ length: side }, (_, n): CatalogObject[] => [
      risk(`r${n}`, { controlRefs: ['c0'] }),
      { type: 'control', id: `c${n}`, name: `c${n}`, revision: 1 },
    ]).flat();
    const view = riskControlMatrix(catalog);
    expect(view.truncated).toBe(true);
    expect(view.cells).toEqual([]);
    expect([view.risks.length, view.controls.length, view.controlsWithoutRisks.length, view.risksWithoutControls.length]).toEqual([side, side, side - 1, 0]);
  });
});

const coverage = async (document: ProjectDocument) =>
  Object.fromEntries(
    (await riskCoverage(document, await usageIndex(document))).map((p) => [
      p.slug,
      p.elementsWithoutControl.map((e) => [e.element, e.processLevel, e.risks.map((r) => r.id)]),
    ]),
  );

describe('riskCoverage and processRegister', () => {
  test('coverage of the Risk Hotel', async () => {
    const document = await riskHotelRepository();
    expect(await coverage(document)).toEqual({
      'check-in': [],
      billing: [['Process_Billing', true, [DATA_LEAK]], ['Task_Invoice', false, [LEGACY_RISK]]],
      'check-out': [['Task_Close', false, [LOST_KEYS]]],
      archive: [['Task_File', false, [ARCHIVE_LOST]]],
    });
  });

  test.each([[[]], [[CONTROL_MISSING]]])('a process-level control does not cover a task whose controlRef is %j', async (controlRef) => {
    const document = await withReferences(await riskHotelRepository(), [['check-in', 'Task_Verify', { controlRef }]]);
    expect((await coverage(document))['check-in']).toEqual([['Task_Verify', false, [OVERBOOKING]]]);
  });

  describe('a pool and its process are one place (#908)', () => {
    /** Check-out with two pools on processes of their own and a black box, plus `controls` on the catalog. */
    async function pooled(refs: Record<string, { riskRef?: string[]; controlRef?: string[] }>) {
      const document = await riskHotelRepository();
      const processes = document.processes!.map((p) => p.slug !== 'check-out' ? p : { ...p, model: { ...p.model, xml: p.model.xml.replace(
        /(<(?:bpmn:)?process )/,
        '<bpmn:collaboration id="C"><bpmn:participant id="Pool_1" processRef="Process_CheckOut"/><bpmn:participant id="Pool_2" processRef="Process_Other"/>' +
          '<bpmn:participant id="Pool_Box"/></bpmn:collaboration><bpmn:process id="Process_Other"/>$1',
      ) } });
      const annotated = await withReferences({ ...document, processes }, Object.entries(refs).map(([element, r]) => ['check-out', element, r] as const));
      return (await coverage(annotated))['check-out']!.filter(([element]) => element !== 'Task_Close');
    }
    const controlRef = [DEPOSIT_CHECK];

    test.each([['Pool_1', 'Process_CheckOut'], ['Process_CheckOut', 'Pool_1']])('a risk on %s is covered by the control on %s', async (risked, controlled) => {
      expect(await pooled({ [risked]: { riskRef: [OVERBOOKING] }, [controlled]: { controlRef } })).toEqual([]);
    });

    test('both sides, or the pool alone, are one entry of the process', async () => {
      expect(await pooled({ Pool_1: { riskRef: ['__proto__', OVERBOOKING] }, Process_CheckOut: { riskRef: [OVERBOOKING, 'constructor'] } }))
        .toEqual([['Process_CheckOut', true, ['__proto__', 'constructor', OVERBOOKING]]]);
      expect(await pooled({ Pool_1: { riskRef: [OVERBOOKING], controlRef: [CONTROL_MISSING] } })).toEqual([['Process_CheckOut', true, [OVERBOOKING]]]);
    });

    test('other pools and a black box are places of their own', async () => {
      expect(await pooled({ Pool_1: { riskRef: [OVERBOOKING] }, Pool_2: { controlRef }, Pool_Box: { controlRef } }))
        .toEqual([['Process_CheckOut', true, [OVERBOOKING]]]);
      expect(await pooled({ Pool_1: { riskRef: [OVERBOOKING] }, Pool_2: { riskRef: [NO_SHOW] }, Pool_Box: { riskRef: [LOST_KEYS] } }))
        // Model order: the collaboration's pools come first.
        .toEqual([['Process_CheckOut', true, [OVERBOOKING]], ['Process_Other', true, [NO_SHOW]], ['Pool_Box', false, [LOST_KEYS]]]);
    });
  });

  test('registers', async () => {
    const document = await riskHotelRepository();
    const index = await usageIndex(document);
    const ref = (id: string, name: string) => ({ id, name, resolved: true });
    expect(await processRegister(document, index, 'process-h1chk1n0a2b3')).toEqual({
      process: 'process-h1chk1n0a2b3',
      slug: 'check-in',
      processLevel: { risks: [], controls: [ref(RECONCILIATION, 'Daily booking reconciliation')] },
      elements: [
        { element: 'Task_Verify', name: 'Verify booking', risks: [ref(OVERBOOKING, 'Overbooking')], controls: [ref(DEPOSIT_CHECK, 'Deposit check at booking')] },
        { element: 'Task_Payment', name: 'Take payment', risks: [ref(CARD_FRAUD, 'Card fraud at the desk')], controls: [ref(TOKENISATION, 'Card tokenisation')] },
      ],
    });
    const billing = await processRegister(document, index, 'process-h2b1ll1ng4c5');
    expect(billing.processLevel.risks).toEqual([ref(DATA_LEAK, 'Guest data leak')]);
    expect(billing.elements).toStrictEqual([{ element: 'Task_Invoice', name: 'Issue invoice', risks: [{ id: LEGACY_RISK, resolved: false }], controls: [] }]);
    await expect(processRegister(document, index, 'process-nope')).rejects.toThrow(RangeError);
  });

  const renamed = async (id: string): Promise<ProjectDocument> => {
    const document = await riskHotelRepository();
    const processes = document.processes!.map((p) =>
      p.slug === 'archive' ? { ...p, model: { ...p.model, xml: p.model.xml.replaceAll('Task_File', id) } } : p);
    return { ...document, processes };
  };

  test.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty'])('an element id `%s` is an id like any other (#762)', async (id) => {
    const document = await renamed(id);
    const index = await usageIndex(document);
    expect(JSON.stringify(await riskCoverage(document, index))).toContain(`"${id}"`);
    expect((await processRegister(document, index, 'process-h4arch1v8f9g')).elements.map((e) => e.element)).toContain(id);
  });

  test('the element id `__proto__` is refused by name (#762)', async () => {
    await expect(usageIndex(await renamed('__proto__'))).rejects.toThrow('"kind":"reservedId","id":"__proto__"');
  });

  test('deterministic, on the decoded archive too, and nothing is mutated', async () => {
    const views = async (document: ProjectDocument) => {
      const catalog = document.catalog!;
      const index = await usageIndex(document);
      return [
        RISKS.flatMap((id) => BASES.map((basis) => riskAssessment(catalog, id, basis))),
        BASES.map((basis) => heatmap(basis, catalog)),
        riskControlMatrix(catalog),
        await riskCoverage(document, index),
        await processRegister(document, index, 'process-h1chk1n0a2b3'),
      ];
    };
    const document = await riskHotelRepository();
    const before = structuredClone(document);
    const first = await views(document);
    expect(await views(document)).toEqual(first);
    expect(await views(decodeLilaArchive(await riskHotelLila()).document)).toEqual(first);
    expect(document).toEqual(before);
  });
});
