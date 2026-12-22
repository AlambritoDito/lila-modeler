/**
 * #1061: the reason of a broken file of a repository quotes a piece of it; without `--persons`, no
 * command prints a person id in it, whole or cut.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { scrubber } from '../src/project/insights-persons.js';
import type { ProjectDocument } from '../src/project/index.js';
import { brokenHotel, CUT, LEAK, PERSON, SHORT } from './project/fixtures/broken-persons.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { CHECK_IN_TIME } from './project/fixtures/kpi-hotel.js';

let scratch: string;
let file: string;
let output: string[];

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-broken-'));
  file = join(scratch, 'hotel.lila');
  writeFileSync(file, await brokenHotel());
  output = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void output.push(`${args.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void output.push(`${args.join(' ')}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

/** stdout and stderr together, the path of a broken person's file aside. */
async function lila(...argv: string[]): Promise<string> {
  output.length = 0;
  await main(argv);
  return output.join('').replace(/catalog\/person\/[a-z0-9-]+\.json/g, 'catalog/person/(file)');
}

const INSIGHTS = [
  ['insights', 'summary'],
  ['insights', 'process', '--process', 'check-in'],
  ['insights', 'process', '--process', 'billing'],
  ['insights', 'object', '--id', RECEPTIONIST],
];

test.each([
  ['project', 'show'],
  ['project', 'show', '--json'],
  ...INSIGHTS,
  ...INSIGHTS.map((c) => [...c, '--json']),
  ['process', 'elements'],
  ['kpi', 'status'],
  ['kpi', 'measurements', CHECK_IN_TIME],
])('%s %s %s %s prints no person id', async (group, sub, ...rest) => {
  for (const lang of ['en', 'es']) {
    const id = rest[0] === CHECK_IN_TIME ? [CHECK_IN_TIME] : [];
    const out = await lila(group!, sub!, file, ...id, ...rest.slice(id.length), '--lang', lang);
    expect(out).not.toMatch(LEAK);
    // The file and the kind of failure are still said.
    if (sub !== 'elements') expect(out).toContain('records/kpi-observation/');
    if (sub !== 'elements') expect(out).toContain('is not valid JSON');
  }
});

test('the sheets of insights --xlsx and their warnings print no person id', async () => {
  for (const [at, command] of INSIGHTS.entries()) {
    const out = join(scratch, `${at}.xlsx`);
    const printed = await lila(command[0]!, command[1]!, file, ...command.slice(2), '--xlsx', out);
    const cells = Object.values(unzipSync(readFileSync(out))).map((entry) => strFromU8(entry)).join('\n');
    expect(printed + cells).not.toMatch(LEAK);
  }
});

test('a long reason full of quotes is scrubbed in linear time, and only a JSON quote is cut', () => {
  const scrub = scrubber({ catalog: [] } as unknown as ProjectDocument, false);
  const listed = `repeated id '${'"'.repeat(200_000)}' of ${PERSON}`;
  const started = performance.now();
  expect(scrub(listed)).toBe(`repeated id '${'"'.repeat(200_000)}' of a person (name left out)`);
  // Milliseconds here; a quadratic scan of this takes minutes.
  expect(performance.now() - started).toBeLessThan(2000);
  expect(scrub(`Unexpected token 'x', ..."3r5",x]"... is not valid JSON`)).toBe(`Unexpected token 'x', … is not valid JSON`);
});

test('insights --persons keeps the quote', async () => {
  for (const command of INSIGHTS) {
    const out = await lila(command[0]!, command[1]!, file, ...command.slice(2), '--persons');
    expect(out).toContain(SHORT);
    expect(out).toContain(CUT);
    // The model's parser quotes its tag too.
    if (command[1] === 'summary') expect(out).toContain(`</${PERSON}>`);
  }
});
