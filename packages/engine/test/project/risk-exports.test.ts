/** The risk exports of #800 (RM-03 § 6.5, § 10) on the Risk Hotel. */
import { describe, expect, test } from 'vitest';
import {
  catalogTableWorkbook,
  decodeLilaArchive,
  MATRIX_CELLS,
  riskControlMatrix,
  riskControlMatrixCsv,
  riskControlMatrixWorkbook,
  riskCoverage,
  riskHeatmap,
  riskHeatmapCsv,
  riskHeatmapWorkbook,
  riskRegisterWorkbook,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
  type RiskBasis,
} from '../../src/project/index.js';
import { readCsv, readWorkbook } from '../../src/xlsx-read.js';
import {
  ARCHIVE_LOST,
  CARD_FRAUD,
  CONTROL_MISSING,
  DATA_LEAK,
  LOST_KEYS,
  NO_SHOW,
  OVERBOOKING,
  RISK_CATALOG,
  SCALE_5X5,
  SCALE_MISSING,
  TOKENISATION,
  riskHotelLila,
  riskHotelRepository,
} from './fixtures/risk-hotel.js';

const view = (basis: RiskBasis, catalog: readonly CatalogObject[] = RISK_CATALOG) => riskHeatmap(catalog, { scale: SCALE_5X5, basis });
const views = (catalog: readonly CatalogObject[] = RISK_CATALOG) => [view('inherent', catalog), view('residual', catalog)];
/** The sheets of a workbook as `name -> rows of texts`, row 1 included. */
const sheets = (bytes: Uint8Array) =>
  Object.fromEntries(readWorkbook(bytes).map((sheet) => [sheet.name, sheet.rows.map((row) => Array.from(row, (cell) => String(cell ?? '')))]));
const coverageOf = async (document: ProjectDocument) => riskCoverage(document, await usageIndex(document));
const csvRows = (text: string) => readCsv(text).rows.map((row) => Array.from(row, (cell) => String(cell ?? '')));

/** Every export of the Risk Hotel, by file name. */
async function everyExport(document: ProjectDocument, locale: 'en' | 'es') {
  const catalog = document.catalog!;
  const matrix = riskControlMatrix(catalog);
  return {
    'heatmap-inherent.csv': riskHeatmapCsv(catalog, view('inherent', catalog), locale).text,
    'heatmap-residual.csv': riskHeatmapCsv(catalog, view('residual', catalog), locale).text,
    'heatmap.xlsx': riskHeatmapWorkbook(catalog, views(catalog), locale).bytes,
    'matrix.csv': riskControlMatrixCsv(matrix, locale).text,
    'matrix.xlsx': riskControlMatrixWorkbook(matrix, await coverageOf(document), locale).bytes,
    'register.xlsx': (await riskRegisterWorkbook(document, locale)).bytes,
  };
}

describe('heatmap', () => {
  test('the inherent CSV', () => {
    const { text, report } = riskHeatmapCsv(RISK_CATALOG, view('inherent'));
    expect(csvRows(text)).toEqual([
      ['Risk id', 'Risk', 'Basis', 'Likelihood', 'Likelihood label', 'Impact', 'Impact label', 'Score', 'Band', 'Status'],
      [ARCHIVE_LOST, 'Archived records lost', 'Inherent', '2', 'Unlikely', '4', 'Major', '8', 'Medium', 'placed'],
      [CARD_FRAUD, 'Card fraud at the desk', 'Inherent', '3', 'Possible', '5', 'Severe', '15', 'High', 'placed'],
      [DATA_LEAK, 'Guest data leak', 'Inherent', '3', '', '3', '', '', '', 'scale not in catalog'],
      [LOST_KEYS, 'Lost key cards', 'Inherent', '6', '', '2', 'Minor', '', '', 'not placeable'],
      [NO_SHOW, 'No-show without deposit', 'Inherent', '', '', '', '', '', '', 'not assessed'],
      [OVERBOOKING, 'Overbooking', 'Inherent', '4', 'Likely', '3', 'Moderate', '12', 'High', 'placed'],
    ]);
    expect(report).toEqual({ lossy: [], tooLong: [] });
  });

  test('the workbook: a table and a grid per basis, likelihood highest first', () => {
    const book = sheets(riskHeatmapWorkbook(RISK_CATALOG, views()).bytes);
    expect(Object.keys(book)).toEqual(['Inherent', 'Residual', 'Inherent grid', 'Residual grid']);
    const grid = book['Inherent grid']!;
    expect(grid[0]).toEqual(['Likelihood \\ Impact', 'Insignificant', 'Minor', 'Moderate', 'Major', 'Severe']);
    expect(grid.slice(1).map((row) => row[0])).toEqual(['Almost certain', 'Likely', 'Possible', 'Unlikely', 'Rare']);
    const at = (row: string, column: string) => grid.find((r) => r[0] === row)![grid[0]!.indexOf(column)];
    expect(at('Likely', 'Moderate')).toBe('Overbooking');
    expect(at('Unlikely', 'Major')).toBe('Archived records lost');
  });

  test('a scale without a grid says so', () => {
    const scale: CatalogObject = { type: 'risk-scale', id: 'risk-scale-nogrid000000', name: 'broken', revision: 1, likelihoodLevels: ['L', 'H'], impactLevels: ['only'] };
    const catalog = [...RISK_CATALOG, scale];
    const broken = riskHeatmap(catalog, { scale: scale.id, basis: 'inherent' });
    expect(sheets(riskHeatmapWorkbook(catalog, [broken]).bytes)['Inherent grid']![1]![0]).toContain('no grid');
  });

  test('views of two scales name theirs; no view at all is one sheet that says so', () => {
    const small: CatalogObject = { type: 'risk-scale', id: 'risk-scale-small', name: '2 × 2', revision: 1, likelihoodLevels: ['L', 'H'], impactLevels: ['L', 'H'] };
    const catalog = [...RISK_CATALOG, small];
    const two = [view('inherent', catalog), riskHeatmap(catalog, { scale: small.id, basis: 'inherent' })];
    const book = sheets(riskHeatmapWorkbook(catalog, two).bytes);
    expect(Object.values(book).map((rows) => rows[0]![0])).toEqual(['Scale: 5 × 5', 'Scale: 2 × 2', 'Scale: 5 × 5', 'Scale: 2 × 2']);
    expect(book['Inherent']![1]![0]).toBe('Risk id');
    expect(Object.keys(sheets(riskHeatmapWorkbook(catalog, []).bytes))).toEqual(['Heatmap']);
  });

  test('with several scales the report still names the object and the column', () => {
    const scale = (id: string, name: string): CatalogObject => ({ type: 'risk-scale', id, name, revision: 1, likelihoodLevels: ['a', 'b'], impactLevels: ['x', 'y'] });
    const catalog: CatalogObject[] = [
      scale('risk-scale-a', 'n'.repeat(40_000)),
      scale('risk-scale-b', 'B'),
      { type: 'risk', id: 'risk-a', name: 'Leak\uFFFE', revision: 1, scaleRef: 'risk-scale-a' },
      { type: 'risk', id: 'risk-b', name: 'N'.repeat(40_000), revision: 1, scaleRef: 'risk-scale-b' },
    ];
    const two = ['risk-scale-a', 'risk-scale-b'].map((id) => riskHeatmap(catalog, { scale: id, basis: 'inherent' }));
    const { bytes, report } = riskHeatmapWorkbook(catalog, two);
    expect(report.lossy).toEqual([{ id: 'risk-a', column: 'Risk' }]);
    expect(report.tooLong.map(({ id, column }) => [id, column])).toEqual([
      ['risk-scale-a', 'Scale'], ['risk-b', 'Risk'], ['risk-scale-a', 'Scale'],
    ]);
    expect(sheets(bytes)['Inherent']![0]![1]).toBe('risk-scale-a');
  });
});

describe('matrix', () => {
  test('the CSV', () => {
    const rows = csvRows(riskControlMatrixCsv(riskControlMatrix(RISK_CATALOG)).text);
    expect(rows[0]!.join(',')).toBe(
      'Risk,Risk id,Card tokenisation (control-h2c4rdt0k3n0),Daily booking reconciliation (control-h0d41lyr3c0n),Deposit check at booking (control-h1d3p0s1tck0),Key card audit (control-h3k3yc4rd4ud),Unresolved controls',
    );
    const leak = rows.find((r) => r[0] === 'Guest data leak')!;
    expect(leak.slice(2)).toEqual(['x', '', '', '', CONTROL_MISSING]);
  });

  test('the workbook', async () => {
    const coverage = await coverageOf(await riskHotelRepository());
    const book = sheets(riskControlMatrixWorkbook(riskControlMatrix(RISK_CATALOG), coverage).bytes);
    expect(Object.keys(book)).toEqual(['Matrix', 'Risks without controls', 'Controls without risks', 'Elements without control']);
    expect(book['Risks without controls']!.slice(1).map((r) => r[1])).toEqual(['Archived records lost', 'Lost key cards']);
    expect(book['Controls without risks']!.slice(1).map((r) => r[1])).toEqual(['Key card audit']);
    expect(book['Elements without control']!.slice(1).map((r) => r.slice(0, 3))).toEqual([
      ['billing', 'Process_Billing', 'the process'],
      ['billing', 'Task_Invoice', 'Issue invoice'],
      ['check-out', 'Task_Close', expect.any(String)],
      ['archive', 'Task_File', expect.any(String)],
    ]);
  });

  test('a truncated matrix is refused as CSV and said so in the workbook', () => {
    const side = Math.ceil(Math.sqrt(MATRIX_CELLS)) + 1;
    const catalog = Array.from({ length: side }, (_, n): CatalogObject[] => [
      { type: 'risk', id: `r${n}`, name: `r${n}`, revision: 1 },
      { type: 'control', id: `c${n}`, name: `c${n}`, revision: 1 },
    ]).flat();
    const matrix = riskControlMatrix(catalog);
    expect(() => riskControlMatrixCsv(matrix)).toThrow(/too large/);
    const book = sheets(riskControlMatrixWorkbook(matrix, []).bytes);
    expect(book['Matrix']![1]![0]).toMatch(/too large/);
    expect(book['Risks without controls']!).toHaveLength(side + 1);
  });

  test('more controls than a worksheet has columns', () => {
    const catalog = Array.from({ length: 16_382 }, (_, n): CatalogObject => ({ type: 'control', id: `c${n}`, name: `c${n}`, revision: 1 }));
    const matrix = riskControlMatrix(catalog);
    expect(sheets(riskControlMatrixWorkbook(matrix, []).bytes)['Matrix']![1]![0]).toMatch(/too large/);
  });
});

describe('register', () => {
  test('the § 10 sheets and the summary', async () => {
    const { bytes, report } = await riskRegisterWorkbook(await riskHotelRepository());
    const book = sheets(bytes);
    expect(Object.keys(book)).toEqual(['risk', 'control', 'risk-scale', 'Summary']);
    const [header, ...rows] = book['risk']!;
    expect(header!.join(', ')).toBe(
      'id, name, description, revision, ownerRef, ownerRef.name, controlRefs, controlRefs.name, scaleRef, scaleRef.name, inherentLikelihood, inherentImpact, residualLikelihood, residualImpact, assessedOn, attributes',
    );
    const cell = (id: string, key: string) => rows.find((r) => r[0] === id)![header!.indexOf(key)] ?? '';
    expect(cell(CARD_FRAUD, 'controlRefs')).toBe(`${TOKENISATION}; ${TOKENISATION}`);
    expect(cell(DATA_LEAK, 'controlRefs.name')).toBe(`Card tokenisation; [${CONTROL_MISSING}]`);
    expect(cell(DATA_LEAK, 'scaleRef.name')).toBe(`[${SCALE_MISSING}]`);
    expect(cell(OVERBOOKING, 'assessedOn')).toBe('2026-11-30');
    expect(readWorkbook(bytes)[0]!.rows.flat().find((c) => c === '2026-11-30')).toBe('2026-11-30');
    expect(rows.map((r) => r[0])).toContain(ARCHIVE_LOST);
    const control = book['control']!;
    expect(control[0]!.join(', ')).toBe('id, name, description, revision, ownerRef, ownerRef.name, kind, method, frequency, key, evidenceRefs, evidenceRefs.name, attributes');
    expect(book['risk-scale']![1]![book['risk-scale']![0]!.indexOf('likelihoodLevels')]).toBe('["Rare","Unlikely","Possible","Likely","Almost certain"]');
    const summary = new Map(book['Summary']!.slice(1).map((r) => [r[0], r]));
    expect(summary.get(OVERBOOKING)!.slice(3)).toEqual(['Daily booking reconciliation', '4 × 3 = 12 (High)', '2 × 3 = 6 (Medium)', '2026-11-30', expect.any(String)]);
    expect(summary.get(NO_SHOW)!.slice(4, 7)).toEqual(['not assessed', 'not assessed', 'undated']);
    expect(summary.get(LOST_KEYS)![4]).toBe('not placeable');
    expect(summary.get(ARCHIVE_LOST)![7]).not.toBe('');
    expect(report).toEqual({ lossy: [], tooLong: [], unknownTypes: 0, excluded: 0 });
  });

  test('a formula name, a U+FFFE name, a name too long for a cell and an unknown type', async () => {
    const extra: CatalogObject[] = [
      { type: 'risk', id: 'risk-formula', name: '=HYPERLINK("x")', revision: 1 },
      { type: 'risk', id: 'risk-fffe', name: 'bad\uFFFEname', revision: 1 },
      { type: 'risk', id: 'risk-long', name: 'x'.repeat(32_768), revision: 1 },
      { type: 'goal', id: 'goal-one', name: 'A goal', revision: 1 },
    ];
    const catalog = [...RISK_CATALOG, ...extra];
    const csv = riskHeatmapCsv(catalog, view('inherent', catalog));
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.report.tooLong).toEqual([{ id: 'risk-long', column: 'Risk', length: 32_768 }]);
    expect(csv.text).toContain('risk-long,"Not written');
    const { bytes, report } = await riskRegisterWorkbook(await riskHotelRepository(catalog));
    const rows = readWorkbook(bytes)[0]!.rows;
    const formula = rows.find((r) => r[0] === 'risk-formula')![1];
    expect(formula).toBe('=HYPERLINK("x")');
    expect(rows.find((r) => r[0] === 'risk-fffe')![1]).toBe('badname');
    expect(rows.some((r) => r[0] === 'risk-long')).toBe(false);
    expect(report.lossy).toContainEqual({ id: 'risk-fffe', column: 'name' });
    expect(report.lossy).toContainEqual({ id: 'risk-fffe', column: 'Risk' });
    expect(report.tooLong).toContainEqual({ id: 'risk-long', column: 'name', length: 32_768 });
    expect(report.unknownTypes).toBe(1);
  });

  test('more lossy cells than a call takes arguments', async () => {
    // Four lossy cells per risk in the `risk` sheet: its name, description and the two companions.
    const catalog: CatalogObject[] = [
      { type: 'role', id: 'role-a', name: 'Front\u000Bdesk', revision: 1 },
      { type: 'risk-scale', id: 'risk-scale-a', name: '5\u000Bx5', revision: 1, likelihoodLevels: ['a', 'b'], impactLevels: ['x', 'y'], bands: [] },
      ...Array.from({ length: 33_000 }, (_, n): CatalogObject => ({ type: 'risk', id: `r${n}`, name: `Risk\u000B${n}`, description: 'two\u000Blines', revision: 1, ownerRef: 'role-a', scaleRef: 'risk-scale-a' })),
    ];
    const { report } = await riskRegisterWorkbook({ ...(await riskHotelRepository()), catalog });
    expect(report.lossy.filter((l) => l.column.endsWith('.name') || l.column === 'name' || l.column === 'description').length).toBeGreaterThan(130_000);
    const tables = ['risk'].map(() => ({ type: 'role', columns: ['id', 'name'], rows: Array.from({ length: 140_000 }, (_, n) => [`r${n}`, 'a\u000Bb']) }));
    expect(catalogTableWorkbook(tables).report.lossy).toHaveLength(140_000);
  }, 60_000);

  test('a too-long name shared by many risks does not count against the size limit', async () => {
    const catalog: CatalogObject[] = [
      { type: 'role', id: 'role-a', name: 'n'.repeat(40_000), revision: 1 },
      ...Array.from({ length: 4_000 }, (_, n): CatalogObject => ({ type: 'risk', id: `r${n}`, name: `r${n}`, revision: 1, ownerRef: 'role-a' })),
    ];
    const { report } = await riskRegisterWorkbook({ ...(await riskHotelRepository()), catalog });
    expect(report.tooLong).toHaveLength(8_000);
  });

  test('an unreadable process is named', async () => {
    const document = await riskHotelRepository();
    const processes = document.processes!.map((p) => (p.slug === 'archive' ? { ...p, model: { ...p.model, xml: '<nope' } } : p));
    await expect(riskRegisterWorkbook({ ...document, processes })).rejects.toThrow(/\(archive\) cannot be read/);
  });

  test('a long control name repeated in many lists is refused, not written', async () => {
    const catalog: CatalogObject[] = [
      { type: 'control', id: 'c', name: 'n'.repeat(30_000), revision: 1 },
      ...Array.from({ length: 2_000 }, (_, n): CatalogObject => ({ type: 'risk', id: `r${n}`, name: `r${n}`, revision: 1, controlRefs: ['c'] })),
    ];
    await expect(riskRegisterWorkbook({ ...(await riskHotelRepository()), catalog })).rejects.toThrow(/too large to write/);
  });
});

test('Spanish: headers and statuses translated, the § 10 keys not', async () => {
  const csv = csvRows(riskHeatmapCsv(RISK_CATALOG, view('inherent'), 'es').text);
  expect(csv[0]!.slice(0, 3)).toEqual(['Id del riesgo', 'Riesgo', 'Base']);
  expect(csv.map((r) => r[9])).toContain('escala fuera del catálogo');
  const book = sheets((await riskRegisterWorkbook(await riskHotelRepository(), 'es')).bytes);
  expect(Object.keys(book)).toEqual(['risk', 'control', 'risk-scale', 'Resumen']);
  expect(book['risk']![0]![4]).toBe('ownerRef');
});

test('deterministic, on the decoded archive too, and `constructor` is in every export', async () => {
  for (const locale of ['en', 'es'] as const) {
    const document = await riskHotelRepository();
    const before = structuredClone(document);
    const first = await everyExport(document, locale);
    expect(await everyExport(document, locale)).toEqual(first);
    expect(await everyExport(decodeLilaArchive(await riskHotelLila()).document, locale)).toEqual(first);
    expect(document).toEqual(before);
    for (const [file, content] of Object.entries(first)) {
      const texts = typeof content === 'string' ? content : JSON.stringify(sheets(content));
      expect(texts, file).toContain(ARCHIVE_LOST);
    }
  }
});
