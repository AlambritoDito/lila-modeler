/**
 * `lastSavedRun` (#924): which saved run of a process is the last one, whatever order the archive
 * keeps them in, and whether the model or its scenario changed since.
 */
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, test } from 'vitest';

import { parseBpmn } from '../../src/bpmn/index.js';
import type { RunResult } from '../../src/core/result.js';
import { simulate } from '../../src/index.js';
import {
  decodeLila,
  defaultScenario,
  encodeLila,
  isCurrentRun,
  lastSavedRun,
  processesOf,
  storedRun,
  withProcesses,
  type ProcessDocument,
  type ProjectDocument,
  type StoredRun,
} from '../../src/project/index.js';
import { parseScenario, type ResolvedScenario } from '../../src/scenario.js';
import { insightsHotelRepository } from './fixtures/insights-hotel.js';

const AS_IS = 'as-is.scenario.json';
const EARLY = '2026-12-01T10:00:00.000Z';
const LATE = '2026-12-02T09:30:00.000Z';

// A real result and scenario: the archive refuses a run without them.
let result: RunResult;
let scenario: Record<string, unknown>;
beforeAll(async () => {
  const hotel = await insightsHotelRepository();
  const { ir } = await parseBpmn(processesOf(hotel).find((p) => p.slug === 'check-in')!.model.xml);
  scenario = defaultScenario(ir);
  result = simulate(ir, parseScenario(scenario).data as ResolvedScenario, { log: false });
});

function run(id: string, savedAt?: unknown, over: { scenarioName?: string; modelRevision?: number } = {}): StoredRun {
  const stored = storedRun({
    id,
    scenarioName: over.scenarioName ?? AS_IS,
    result,
    xml: '<xml/>',
    scenario,
    modelRevision: over.modelRevision ?? 1,
    scenarioRevision: 0,
  });
  return savedAt === undefined ? stored : { ...stored, savedAt: savedAt as string };
}

async function checkIn(runs: readonly StoredRun[]): Promise<{ document: ProjectDocument; process: ProcessDocument }> {
  const hotel = await insightsHotelRepository();
  const processes = processesOf(hotel).map((p) =>
    p.slug === 'check-in'
      ? { ...p, model: { ...p.model, revision: 1 }, scenarios: { [AS_IS]: { version: 1 } }, scenarioRevisions: { [AS_IS]: 0 }, runs }
      : p,
  );
  const document = withProcesses(hotel, processes, { repository: true });
  return { document, process: processesOf(document).find((p) => p.slug === 'check-in')! };
}

const reopened = (document: ProjectDocument): ProcessDocument =>
  processesOf(decodeLila(encodeLila(document))).find((p) => p.slug === 'check-in')!;

describe('lastSavedRun', () => {
  test('the latest date, whatever the array order, before and after an archive round trip', async () => {
    const runs = [run('run-a', LATE), run('run-b', EARLY)];
    for (const order of [runs, [...runs].reverse()]) {
      const { document, process } = await checkIn(order);
      for (const p of [process, reopened(document)]) {
        expect(lastSavedRun(p)).toMatchObject({ run: { id: 'run-a' }, savedAt: LATE, modelChanged: false, scenarioChanged: false, undated: 0 });
      }
    }
  });

  test('model and scenario changes are told apart', async () => {
    const { process } = await checkIn([run('run-a', LATE), run('run-b', EARLY)]);
    expect(lastSavedRun({ ...process, model: { ...process.model, revision: 2 } })).toMatchObject({ run: { id: 'run-a' }, modelChanged: true, scenarioChanged: false });
    expect(lastSavedRun({ ...process, scenarioRevisions: { [AS_IS]: 1 } })).toMatchObject({ modelChanged: false, scenarioChanged: true });
    expect(lastSavedRun({ ...process, scenarios: {} })).toMatchObject({ modelChanged: false, scenarioChanged: true });
    expect(lastSavedRun({ ...process, runs: [] })).toBeNull();
  });

  test('without dates a current run beats a stale one, then the largest id of any scenario', async () => {
    const { process } = await checkIn([]);
    const stale = { modelRevision: 0 };
    const pick = (...runs: StoredRun[]) => lastSavedRun({ ...process, runs });
    expect(pick(run('run-a'), run('run-b', undefined, stale))!.run.id).toBe('run-a');
    const two = pick(run('run-b', undefined, { scenarioName: 'to-be.scenario.json' }), run('run-a'))!;
    expect(two).toMatchObject({ run: { id: 'run-b' }, undated: 2 });
    expect(two).not.toHaveProperty('savedAt');
    // One dated stale run beats an undated current one.
    expect(pick(run('run-z'), run('run-a', EARLY, stale))).toMatchObject({ run: { id: 'run-a' }, modelChanged: true, undated: 1 });
  });

  test.each([7, 'yesterday', '2026', '2026-12-01T10:00:00', '2026-12-01T10:00:00+00:00'])('savedAt %j is undated and kept as stored', async (value) => {
    const { document } = await checkIn([run('run-a', value), run('run-b')]);
    const bytes = encodeLila(document);
    const opened = decodeLila(bytes);
    expect(opened.problems ?? []).toEqual([]);
    expect(lastSavedRun(reopened(document))).toMatchObject({ run: { id: 'run-b' }, undated: 2 });
    const entry = (archive: Uint8Array): string =>
      strFromU8(Object.entries(unzipSync(archive)).find(([name]) => name.endsWith('runs/run-a.result.json'))![1]);
    expect(entry(encodeLila(opened))).toBe(entry(bytes));
    expect(entry(bytes)).toContain(JSON.stringify(value));
  });

  test('equal instants go to the largest id, in either order', async () => {
    const runs = [run('run-a', '2026-12-01T10:00:00Z'), run('run-b', EARLY)];
    for (const order of [runs, [...runs].reverse()]) {
      expect(lastSavedRun((await checkIn(order)).process)!.run.id).toBe('run-b');
    }
  });

  test('a scenario called constructor has its own revision, not the prototype\'s (#762)', async () => {
    const { process } = await checkIn([]);
    const one = run('run-a', EARLY, { scenarioName: 'constructor' });
    expect(isCurrentRun(one, 1, {})).toBe(true);
    expect(lastSavedRun({ ...process, runs: [one] })).toMatchObject({ scenarioChanged: true });
    expect(lastSavedRun({ ...process, scenarios: { constructor: {} }, scenarioRevisions: {}, runs: [one] })).toMatchObject({ scenarioChanged: false });
  });

  test('storedRun copies savedAt and adds no key without one', () => {
    expect(Object.keys(run('run-a'))).toEqual(['id', 'scenarioName', 'result', 'inputs']);
    expect(storedRun({ id: 'x', scenarioName: AS_IS, result: {} as RunResult, xml: '', scenario: {}, modelRevision: 1, scenarioRevision: 0, savedAt: EARLY }).savedAt).toBe(EARLY);
  });
});
