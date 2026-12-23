/**
 * A catalog value nested too deeply to be written (#1416), through `main()`. The reader's depth bound
 * is taken away, so that such a file opens here whatever that bound is: a value can be this deep in
 * any document a caller holds.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { encodeLila } from '../src/project/index.js';
import { hotelTables } from './project/fixtures/hotel-tables.js';

vi.mock('../src/project/json-bounds.js', async (actual) => ({ ...(await actual()), parseProjectJson: (text: string): unknown => JSON.parse(text) }));

let scratch: string;
let file: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-catalog-deep-'));
  file = join(scratch, 'deep.lila');
  const entries = unzipSync(encodeLila(hotelTables()));
  const deep = `${'['.repeat(200_000)}${']'.repeat(200_000)}`;
  const put = (type: string, id: string, fields: string): void => {
    entries[`catalog/${type}/${id}.json`] = strToU8(`{"type":"${type}","id":"${id}","name":"Deep","revision":1,${fields}}`);
  };
  put('position', 'position-deep', `"roleRefs":${deep}`);
  put('risk', 'risk-deep', `"controlRefs":[${deep}]`);
  put('risk-scale', 'scale-deep', `"likelihoodLevels":["a","b"],"impactLevels":["a","b"],"bands":[{"from":${deep},"name":"Low"}]`);
  writeFileSync(file, zipSync(entries));
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void err.push(args.join(' ')));
  const code = await main(argv);
  vi.restoreAllMocks();
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('list --json gives the other objects and names the ones it leaves out, in both languages', async () => {
  const plain = await lila('catalog', 'list', file);
  const listed = await lila('catalog', 'list', file, '--json');
  expect(listed.code, listed.err).toBe(0);
  const { objects, leftOut } = JSON.parse(listed.out) as { objects: { id: string }[]; leftOut: { type: string; id: string; message: string }[] };
  expect(leftOut.map((entry) => [entry.type, entry.id])).toEqual([['position', 'position-deep'], ['risk', 'risk-deep'], ['risk-scale', 'scale-deep']]);
  expect(leftOut[0]!.message).toBe('position/position-deep has a value nested too deeply to be written, in "roleRefs".');
  // Every other object, each listed by the plain list too.
  expect(plain.out.split('\n')).toHaveLength(1 + objects.length + leftOut.length);
  const spanish = await lila('catalog', 'list', file, '--json', '--locale', 'es');
  expect(spanish.out).toContain('position/position-deep tiene un valor anidado demasiado para escribirse, en \\"roleRefs\\".');
});

test('show prints such a value as a note; --json refuses the object by name', async () => {
  for (const [id, line] of [
    ['position-deep', '\n  roleRefs: (nested too deeply to be written)'],
    ['risk-deep', '\n  controlRefs:\n    (nested too deeply to be written)'],
    ['scale-deep', '\n    Low ≥ (nested too deeply to be written)'],
  ] as const) {
    const shown = await lila('catalog', 'show', file, id);
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain(line);
    const json = await lila('catalog', 'show', file, id, '--json');
    expect(json.code).toBe(1);
    expect(json.err).toContain(`${id} has a value nested too deeply to be written, in`);
  }
  expect((await lila('catalog', 'show', file, 'position-deep', '--locale', 'es')).out).toContain('roleRefs: (anidado demasiado para escribirse)');
});

test('the export gives no length for a value it never wrote', async () => {
  const exported = await lila('catalog', 'export', file, '--out', join(scratch, 'position.csv'), '--type', 'position');
  expect(exported.code, exported.err).toBe(0);
  expect(exported.out).toContain('row left out: position/position-deep roleRefs is nested too deeply to be written');
  expect(exported.out).toContain('row left out: position/position-deep roleRefs.name is nested too deeply to be written');
  expect(exported.out).not.toContain('characters');
  expect(readFileSync(join(scratch, 'position.csv'), 'utf8')).not.toContain('position-deep');
});
