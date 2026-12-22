/**
 * #952: a write of a scenario raises its own revision and that of every scenario that extends it,
 * so the stored runs of inherited values stop being current.
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../../src/cli.js';
import { decodeLila, encodeLila, isCurrentRun, nextScenarioRevisions } from '../../src/project/index.js';
import { openLilaProcess, patchLilaScenario, writeLilaScenario } from '../../src/project-fs/index.js';
import { EXAMPLE_LILA } from './export-fixture.js';

const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be-3-cajeros.scenario.json';

let scratch: string;
let file: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-descendants-'));
  file = join(scratch, 'pedido.lila');
  copyFileSync(EXAMPLE_LILA, file);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const stored = (): ReturnType<typeof decodeLila> => decodeLila(readFileSync(file));
const currency = (): boolean[] => {
  const { runs, model, scenarioRevisions } = stored();
  return runs.map((run) => isCurrentRun(run, model.revision, scenarioRevisions));
};

/** `file` with the scenarios `extra` added at revision 1. */
function add(extra: Record<string, Record<string, unknown>>): void {
  const document = stored();
  const revisions = Object.fromEntries(Object.keys(extra).map((name) => [name, 1]));
  writeFileSync(file, encodeLila({
    ...document,
    scenarios: { ...document.scenarios, ...extra },
    scenarioRevisions: { ...document.scenarioRevisions, ...revisions },
  }));
}

const child = (parent: string): Record<string, unknown> => ({ version: 1, extends: parent, name: 'child' });

describe('a write of a parent scenario (#952)', () => {
  test('lila scenario patch: the saved run of a child stops being current', async () => {
    add({ 'child.scenario.json': child(AS_IS), 'grandchild.scenario.json': child('./child.scenario.json'), 'other.scenario.json': { version: 1, model: 'model.bpmn' } });
    expect(await main(['run', file, 'grandchild', '--save'])).toBe(0);
    expect(await main(['run', file, 'child', '--save'])).toBe(0);
    expect(currency()).toEqual([true, true]);
    const before = stored().scenarioRevisions;

    const ops = join(scratch, 'ops.json');
    writeFileSync(ops, JSON.stringify([{ op: 'replace', path: '/resources/cocinero/capacity', value: 9 }]));
    expect(await main(['scenario', 'patch', file, AS_IS, '--patch', ops])).toBe(0);

    expect(currency()).toEqual([false, false]);
    const after = stored().scenarioRevisions;
    for (const name of [AS_IS, TO_BE, 'child.scenario.json', 'grandchild.scenario.json']) expect(after[name]).toBe(before[name]! + 1);
    expect(after['other.scenario.json']).toBe(1);
  }, 30_000); // two real runs: over the default 5 s on a CI runner

  test('a write of a leaf, and a patch that changes nothing, raise nobody else', async () => {
    add({ 'child.scenario.json': child(AS_IS) });
    const before = stored().scenarioRevisions;
    await patchLilaScenario({ file, scenario: AS_IS, patch: [] });
    expect(stored().scenarioRevisions).toEqual(before);
    await writeLilaScenario(await openLilaProcess(file), 'child.scenario.json', child(AS_IS));
    expect(stored().scenarioRevisions).toEqual({ ...before, 'child.scenario.json': 2 });
  });

  test('creating the missing parent of a scenario raises that scenario', async () => {
    add({ 'orphan.scenario.json': child('late.scenario.json') });
    await patchLilaScenario({ file, scenario: AS_IS, patch: [], saveTo: 'late' });
    expect(stored().scenarioRevisions).toMatchObject({ 'orphan.scenario.json': 2, 'late.scenario.json': 1, [AS_IS]: 1 });
  });

  test('a cycle, a missing parent and prototype names end, and lose nothing', async () => {
    const extra = {
      'a.scenario.json': child('b.scenario.json'),
      'b.scenario.json': child('a.scenario.json'),
      'constructor.scenario.json': child('a.scenario.json'),
      '__proto__.scenario.json': child('constructor.scenario.json'),
      'lost.scenario.json': child('nowhere.scenario.json'),
    };
    add(Object.fromEntries(Object.entries(extra)));
    await writeLilaScenario(await openLilaProcess(file), 'a.scenario.json', child('b.scenario.json'));
    const { scenarios, scenarioRevisions } = stored();
    expect(Object.keys(scenarios)).toEqual(expect.arrayContaining(Object.keys(extra)));
    expect(['a', 'b', 'constructor', '__proto__', 'lost'].map((n) => scenarioRevisions[`${n}.scenario.json`])).toEqual([2, 2, 2, 2, 1]);
  });

  test('the shared rule takes bare prototype names, and a chain of 50,000', () => {
    const scenarios = JSON.parse('{"constructor":{},"__proto__":{"extends":"constructor"},"toString":{"extends":"__proto__"}}') as Record<string, Record<string, unknown>>;
    expect(Object.entries(nextScenarioRevisions(['constructor'], scenarios, {}))).toEqual([['constructor', 1], ['__proto__', 1], ['toString', 1]]);
    const chain = Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`${i}`, i === 0 ? {} : { extends: `${i - 1}` }]));
    expect(Object.keys(nextScenarioRevisions(['0'], chain, {}))).toHaveLength(50_000);
  });
});
