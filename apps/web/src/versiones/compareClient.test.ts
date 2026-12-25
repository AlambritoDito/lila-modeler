import { compareVersions, decodeLilaArchive, processesOf, versionFileReader, VersionError, withProcesses, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { serve, type CompareRequest, type CompareResponse } from './compare.worker';
import { compareInWorker, resultsInWorker } from './compareClient';

// As in `CompareVersions.test.tsx`: the engine's fixture stays out of this project's type check.
const [load] = Object.values(import.meta.glob<{ versionsHotelLila: () => Promise<Uint8Array> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
const RELEASED = 'version-4k9w2m7q1z8c';
const BILLING_2026 = 'version-9p3x5t1r7b2d';

let document: ProjectDocument;
let read: ReadVersionFile;
beforeAll(async () => {
  const opened = decodeLilaArchive(await (await load!()).versionsHotelLila());
  document = opened.document;
  read = versionFileReader(opened.preserved);
});

const workers: InProcess[] = [];
/** The worker's handler behind the messages of a `Worker`, cloned as the browser clones them. */
class InProcess {
  onmessage: ((event: { data: CompareResponse }) => void) | null = null;
  onerror: unknown = null;
  terminated = false;
  posted: CompareRequest[] = [];
  private readonly handle = serve((message) => {
    const data = structuredClone(message);
    queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data }); });
  });
  constructor() { workers.push(this); }
  postMessage(message: CompareRequest): void {
    this.posted.push(message);
    void this.handle(structuredClone(message));
  }
  terminate(): void { this.terminated = true; }
}
vi.stubGlobal('Worker', InProcess);
afterEach(() => { workers.length = 0; });

it('answers what compareVersions answers, reading the files on the page, and ends the worker', async () => {
  const answer = await compareInWorker(document, read, RELEASED, null);
  expect(answer.comparison).toEqual(await compareVersions(document, read, RELEASED, null));
  expect(answer.names!.after.elements.get('Task_Verify')!.name).toBe('Verify booking');
  expect(workers[0]!.terminated).toBe(true);
});

it('does not copy the runs to the worker', async () => {
  const withRuns = { ...document, runs: [{ id: 'run' }] } as unknown as ProjectDocument;
  await compareInWorker(withRuns, read, RELEASED, null);
  const sent = workers[0]!.posted[0] as Extract<CompareRequest, { type: 'compare' }>;
  expect(sent.document.runs).toEqual([]);
  expect(sent.document.processes!.every((p) => p.runs.length === 0)).toBe(true);
});

it('rejects with a refusal of the engine that can be worded in Spanish', async () => {
  const error = await compareInWorker(document, read, RELEASED, BILLING_2026).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(VersionError);
  expect((error as VersionError).textIn('es')).toContain('procesos distintos');
});

it('rejects when a file cannot be read, and ends the worker when aborted', async () => {
  await expect(compareInWorker(document, async () => { throw new Error('gone'); }, RELEASED, null)).rejects.toThrow('gone');
  const abort = new AbortController();
  const pending = compareInWorker(document, read, RELEASED, null, abort.signal);
  abort.abort();
  await expect(pending).rejects.toThrow('aborted');
  expect(workers.every((w) => w.terminated)).toBe(true);
});

it('rejects with an Error when the worker cannot be loaded, whose event says nothing', async () => {
  vi.stubGlobal('Worker', class extends InProcess {
    override postMessage(): void {
      queueMicrotask(() => (this.onerror as (event: unknown) => void)({ type: 'error' }));
    }
  });
  const error = await compareInWorker(document, read, RELEASED, null).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe('');
  expect(workers[0]!.terminated).toBe(true);
  vi.stubGlobal('Worker', InProcess);
});

it('asks for the results with the runs of the compared process alone', async () => {
  const run = { id: 'run' } as unknown as ProjectDocument['runs'][number];
  const withRuns = withProcesses(document, processesOf(document).map((p) => ({ ...p, runs: [run] })));
  const kept = async (before: string): Promise<string[]> => {
    workers.length = 0;
    await resultsInWorker(withRuns, read, before, null);
    const sent = workers[0]!.posted[0] as Extract<CompareRequest, { type: 'results' }>;
    return processesOf(sent.document).filter((p) => p.runs.length > 0).map((p) => p.name);
  };
  // The first process of the repository and another one: their runs are held in different places.
  expect(await kept(RELEASED)).toEqual(['Check-in']);
  expect(await kept(BILLING_2026)).toEqual(['Billing']);
  const answer = await resultsInWorker(withRuns, read, RELEASED, null);
  expect(answer.results.map((r) => r.scenario)).toEqual(['as-is.scenario.json', 'to-be.scenario.json']);
  expect(answer.ir!.nodes['Task_Key']!.name).toBe('Hand over the key');
  expect(answer.ir!.nodes['Call_Bill']).toBeDefined();
  expect(workers[0]!.terminated).toBe(true);
});
