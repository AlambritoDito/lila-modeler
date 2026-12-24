/**
 * `lila risk heatmap|matrix|register` (#777) through `main()`, on the Risk Hotel of #770 written to
 * disk: every answer is the engine's view (RM-03 § 11), and no command changes the archive.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  decodeLila,
  encodeLila,
  processRegister,
  riskCoverage,
  riskControlMatrix,
  riskControlMatrixCsv,
  riskHeatmap,
  riskHeatmapCsv,
  riskRegisterWorkbook,
  usageIndex,
  type CatalogObject,
} from '../src/project/index.js';
import { ARCHIVE_LOST, KEY_CARD_AUDIT, LOST_KEYS, RISK_CATALOG, riskHotelLila, SCALE, SCALE_5X5 } from './project/fixtures/risk-hotel.js';

const pedido = fileURLToPath(new URL('../../../examples/pedido.lila', import.meta.url));

let scratch: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-risk-'));
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(`${args.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(`${args.join(' ')}\n`));
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (stdout.push(String(chunk)), true));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const identity = (file: string) => ({ sha: sha(readFileSync(file)), mtimeMs: statSync(file).mtimeMs });

/** `lila risk …` through `main()`; the archive `argv[1]` must come out as it went in. */
async function risk(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const file = argv[1]!;
  const before = existsSync(file) ? identity(file) : undefined;
  const code = await main(['risk', ...argv]);
  if (before !== undefined) expect(identity(file)).toEqual(before);
  return { code, out: stdout.join(''), err: stderr.join('') };
}

async function hotel(catalog: readonly CatalogObject[] = RISK_CATALOG, name = 'risk-hotel.lila'): Promise<string> {
  const file = join(scratch, name);
  writeFileSync(file, await riskHotelLila(catalog));
  return file;
}

/** `value` of a `--json` answer without the two members added to the engine object. */
function engineOnly(out: string): { view: unknown; names: Record<string, string> } {
  const { names, ...view } = JSON.parse(out) as { names: Record<string, string> };
  return { view, names };
}

test('heatmap: --json and --csv are the engine view; the text shows the grid and the three lists', async () => {
  const file = await hotel();
  const catalog = decodeLila(readFileSync(file)).catalog!;
  const view = riskHeatmap(catalog, { scale: SCALE_5X5, basis: 'inherent' });
  const json = engineOnly((await risk('heatmap', file, '--json')).out);
  expect(json.view).toEqual(view);
  expect(json.names[ARCHIVE_LOST]).toBe('Archived records lost');

  const csv = await risk('heatmap', file, '--basis', 'residual', '--csv');
  expect(csv).toEqual({ code: 0, err: '', out: riskHeatmapCsv(catalog, riskHeatmap(catalog, { scale: SCALE_5X5, basis: 'residual' })).text });

  const text = (await risk('heatmap', file)).out;
  expect(text).toMatch(/1 Insignificant\s+2 Minor\s+3 Moderate/);
  const likely = text.split('\n').find((line) => line.startsWith('4 Likely'))!;
  const header = text.split('\n').find((line) => line.includes('3 Moderate'))!;
  expect(likely.indexOf('Overbooking')).toBe(header.indexOf('3 Moderate'));
  expect(text.indexOf('5 Almost certain')).toBeLessThan(text.indexOf('1 Rare'));
  expect(text).toContain('Not assessed (1): No-show without deposit\n');
  expect(text).toContain('Not placeable (1): Lost key cards\n');
  expect(text).toContain('Scale not in catalog (1): Guest data leak\n');
});

test('heatmap refusals name what is available, in both languages', async () => {
  const file = await hotel([...RISK_CATALOG, { ...SCALE, id: 'risk-scale-second', name: 'Short' }]);
  const two = await risk('heatmap', file);
  expect(two.code).toBe(1);
  expect(two.err).toContain(`${SCALE_5X5} (5 × 5)`);
  expect(two.err).toContain('risk-scale-second (Short)');
  expect((await risk('heatmap', file, '--scale', 'risk-scale-second')).code).toBe(0);
  const unknown = await risk('heatmap', file, '--scale', 'nope', '--locale', 'es');
  expect(unknown.code).toBe(1);
  expect(unknown.err).toContain(`disponibles: ${SCALE_5X5} (5 × 5), risk-scale-second (Short).`);
  expect((await risk('heatmap', file, '--basis', 'net')).err).toContain('use inherent or residual');
  expect((await risk('heatmap', file, '--json', '--csv')).code).toBe(1);
});

test('without any scale the risks stay in their lists', async () => {
  const file = await hotel(RISK_CATALOG.filter((o) => o.type !== 'risk-scale'));
  const answer = JSON.parse((await risk('heatmap', file, '--json')).out) as { scale: unknown; cells: unknown; unresolvedScale: string[] };
  expect(answer.scale).toBeNull();
  expect(answer.cells).toEqual([]);
  expect(answer.unresolvedScale).toHaveLength(RISK_CATALOG.filter((o) => o.type === 'risk').length);
});

test('matrix: the matrix and coverage of the engine', async () => {
  const file = await hotel();
  const document = decodeLila(readFileSync(file));
  const matrix = riskControlMatrix(document.catalog!);
  const coverage = await riskCoverage(document, await usageIndex(document));
  const json = engineOnly((await risk('matrix', file, '--json')).out);
  expect(json.view).toEqual({ ...matrix, coverage });
  expect(matrix.risksWithoutControls).toEqual([ARCHIVE_LOST, LOST_KEYS]);
  expect(matrix.controlsWithoutRisks).toEqual([KEY_CARD_AUDIT]);
  expect(coverage).toHaveLength(4);
  expect((await risk('matrix', file, '--csv')).out).toBe(riskControlMatrixCsv(matrix).text);
  const text = (await risk('matrix', file)).out;
  expect(text).toContain('Risks without controls (2): Archived records lost; Lost key cards\n');
  expect(text).toContain('Elements with risks and no control (4)\n');
});

test('a truncated matrix says it was not evaluated, and never reads as no risks', async () => {
  const many = (type: 'risk' | 'control', count: number): CatalogObject[] =>
    Array.from({ length: count }, (_, at) => ({ type, id: `${type}-${at}`, name: `${type} ${at}`, revision: 1 }));
  const file = await hotel([...many('risk', 1001), ...many('control', 1000)]);
  const json = JSON.parse((await risk('matrix', file, '--json')).out) as { truncated: boolean; cells: unknown[]; risks: unknown[]; note: string };
  expect(json).toMatchObject({ truncated: true, cells: [] });
  expect(json.risks).toHaveLength(1001);
  expect(json.note).toContain('not evaluated');
  const text = (await risk('matrix', file)).out;
  expect(text).toContain('was not evaluated: 1001 risks by 1000 controls');
  expect(text).not.toContain('No risks.');
  const csv = await risk('matrix', file, '--csv');
  expect(csv.code).toBe(1);
  expect(csv.out).toBe('');
});

test('register: a process, the whole summary and the workbook', async () => {
  const file = await hotel();
  const document = decodeLila(readFileSync(file));
  const checkIn = document.processes === undefined ? undefined : await processRegister(document, await usageIndex(document), document.process!.id!);
  const json = engineOnly((await risk('register', file, '--process', document.process!.slug, '--json')).out);
  expect(document.process!.slug).toBe('check-in');
  expect(json.view).toEqual(checkIn);

  const all = (await risk('register', file)).out;
  expect(all).toContain('Overbooking (risk-h9ov3rb00k1n)\n  Owner: Shift supervisor\n');
  expect((JSON.parse((await risk('register', file, '--json')).out) as { rows: unknown[] }).rows).toHaveLength(6);

  const unknown = await risk('register', file, '--process', 'nope');
  expect(unknown.code).toBe(1);
  expect(unknown.err).toContain('check-in, billing, check-out, archive');

  const out = join(scratch, 'book.xlsx');
  expect((await risk('register', file, '--xlsx', out, '--locale', 'es')).code).toBe(0);
  expect(sha(readFileSync(out))).toBe(sha((await riskRegisterWorkbook(document, 'es')).bytes));
  const written = identity(out);
  expect((await risk('register', file, '--xlsx', out)).code).toBe(1);
  expect(identity(out)).toEqual(written);
  expect((await risk('register', file, '--xlsx', out, '--force')).code).toBe(0);
  expect((await risk('register', file, '--xlsx', file, '--force')).code).toBe(1);
  expect((await risk('register', file, '--xlsx', out, '--process', 'check-in', '--force')).code).toBe(1);
});

test('a project without a catalog answers empty and says so; a folder is refused', async () => {
  const v2 = join(scratch, 'v2.lila');
  const base = decodeLila(readFileSync(pedido));
  writeFileSync(
    v2,
    encodeLila({
      ...base,
      process: { slug: 'pedido', name: 'Pedido' },
      processes: [{ slug: 'copia', name: 'Copia', model: base.model, scenarios: base.scenarios, scenarioRevisions: base.scenarioRevisions, runs: [] }],
    }),
  );
  for (const argv of [['heatmap'], ['matrix'], ['register'], ['register', '--process', 'pedido']]) {
    const [sub, ...options] = argv as [string, ...string[]];
    const answer = await risk(sub, v2, ...options);
    expect(answer.code, answer.err).toBe(0);
    expect(answer.out).toContain('has no catalog.');
  }
  const json = JSON.parse((await risk('matrix', v2, '--json')).out) as { risks: unknown[]; controls: unknown[]; note: string };
  expect(json).toMatchObject({ risks: [], controls: [] });
  expect((await risk('register', v2, '--xlsx', join(scratch, 'v2.xlsx'))).out).toContain('has no catalog.');
  const folder = await main(['risk', 'matrix', scratch]);
  expect(folder).toBe(1);
});

test('a view whose names would repeat without bound is refused', async () => {
  const long = 'n'.repeat(100_000);
  const catalog: CatalogObject[] = [
    { type: 'control', id: 'control-long', name: long, revision: 1 },
    ...Array.from({ length: 600 }, (_, at): CatalogObject => ({ type: 'risk', id: `risk-${at}`, name: `risk ${at}`, revision: 1, controlRefs: ['control-long'] })),
  ];
  const file = await hotel(catalog);
  const text = await risk('matrix', file);
  expect(text.code).toBe(1);
  expect(text.err).toContain('too large');
  expect(text.out).toBe('');
  expect((await risk('matrix', file, '--json')).code).toBe(0);
  const register = await risk('register', file, '--json');
  expect(register.code).toBe(0);
  expect(register.out.length).toBeLessThan(200_000);
  expect(register.out).toContain('Not written: over 32,767 characters.');
});

test('heatmap answers for a scale whose level lists hold a label with no text form (#1435)', async () => {
  for (const [field, label] of [['likelihoodLevels', { toString: 1 }], ['impactLevels', { toString: null }]] as const) {
    const file = await hotel(RISK_CATALOG.map((o) => (o === SCALE ? { ...o, [field]: [label, 'b'] } : o)));
    const text = await risk('heatmap', file);
    expect(text).toMatchObject({ code: 0, err: '' });
    expect(text.out).toContain('This scale has no grid');
    const json = await risk('heatmap', file, '--json');
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toMatchObject({ cells: [], scale: SCALE_5X5 });
  }
});
