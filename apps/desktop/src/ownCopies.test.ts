/**
 * #1401: a copy is never refused when only the app touched the folders. Seeded random sequences of
 * what the app does, on real files, through the functions `main.ts` calls. `LILA_FUZZ=<cases>` runs
 * more of them, from `LILA_FUZZ_SEED` on.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { encodeLila, processesOf, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { diskState, rememberState } from '@lila-modeler/engine/project-fs';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { QUALITY_FILES } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { versionsHotelLila } from '../../../packages/engine/test/project/fixtures/versions-hotel.js';
import { readProjectKeeping, restoreSource, writeProjectKeeping, type SourceRegistry } from './keptEntries.js';

const CASES = Number(process.env['LILA_FUZZ'] ?? 12);
const SEED = Number(process.env['LILA_FUZZ_SEED'] ?? 1);
const FOLDERS = ['A', 'B', 'C'];
const PLACES = [...FOLDERS, 'X.lila', 'Y.lila'];
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://e.test"><bpmn:process id="Sales" isExecutable="false"><bpmn:startEvent id="S"/></bpmn:process></bpmn:definitions>`;

/** A stored run that any copy accepts: its inputs run. */
function storedRun(id: string, runnable: Record<string, unknown>): ProjectDocument['runs'][number] {
  const T = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
  return {
    id, scenarioName: 'n.scenario.json', inputs: { modelRevision: 1, scenarioRevision: 1, ...runnable },
    result: { elements: {}, flows: {}, resources: {}, process: { started: 1, completed: 1, inFlight: 0, cycleTime: T, waitTime: T, throughputPerHour: 1, costPerCase: 0, totalCost: 0 }, bottlenecks: [], warnings: [] },
  } as unknown as ProjectDocument['runs'][number];
}

/** The shapes a project starts in: everything a repository holds, and one process at the root; each with a stored run. */
async function starts(): Promise<{ shapes: Uint8Array[]; runnable: Record<string, unknown> }> {
  const kept = { 'attachments/loose.txt': strToU8('loose'), 'records/notes.txt': strToU8('notes'), 'notes.md': strToU8('kept') };
  const hotel = unzipSync(await versionsHotelLila({ ...QUALITY_FILES, [HOTEL_MAP_ENTRY]: HOTEL_MAP, [TIME_ENTRY]: TIME }));
  const runnable = {
    xml: strFromU8(hotel['processes/check-in/model.bpmn']!),
    scenario: JSON.parse(strFromU8(hotel['processes/check-in/as-is.scenario.json']!)),
  };
  const run = strToU8(`${JSON.stringify(storedRun('run-start', runnable), null, 2)}\n`);
  const single = {
    'lila-project.json': strToU8(JSON.stringify({ version: 1, id: 'own-project', name: 'P', model: { id: 'Sales', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} })),
    'model.bpmn': strToU8(XML),
    'as-is.scenario.json': strToU8('{"version":1,"name":"A"}'),
    'runs/run-start.result.json': run,
  };
  const repository = zipSync({ ...hotel, ...kept, 'processes/billing/runs/run-start.result.json': run });
  return { shapes: [repository, zipSync(single), zipSync({ ...single, ...kept })], runnable };
}

/** mulberry32. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One run of the app over the folder `tmp`; returns what it did, or throws it with the refusal. */
async function session(tmp: string, start: Uint8Array, runnable: Record<string, unknown>, seed: number): Promise<string[]> {
  const next = random(seed);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!;
  const forget = rememberState(tmp); // nothing yet: calling it is starting the app again
  const trail: string[] = [];
  const staged = new Map<string, Uint8Array>();
  let registry: SourceRegistry = new Map();
  let document: ProjectDocument;
  let current = '';
  const at = (name: string): string => join(tmp, name);
  const there = async (name: string): Promise<boolean> => (await stat(at(name)).catch(() => null)) !== null;
  const openable = async (name: string): Promise<boolean> =>
    (await there(name)) && (name.endsWith('.lila') || (await there(join(name, 'lila-project.json'))));
  const open = async (name: string): Promise<void> => {
    trail.push(`open ${name}`);
    document = (await readProjectKeeping(registry, at(name))).document;
    current = name;
  };
  const save = async (name: string, saveAs: boolean): Promise<void> => {
    trail.push(`${saveAs ? 'save as' : 'save'} ${name}`);
    const writing = document;
    try {
      await writeProjectKeeping(registry, at(name), writing, { ...(saveAs ? { saveAs } : {}), staged });
      current = name;
    } catch (error) {
      const code = (error as { code?: string }).code ?? (error as Error).message;
      trail.push(`refused: ${code} ${(error as Error).message}`);
      if (code.startsWith('E-CAMBIO')) throw new Error(`seed ${seed}: ${trail.join(' | ')}`);
    }
  };

  // Every folder holds a loose diagram of its own, as one kept beside a project.
  for (const name of FOLDERS) {
    await mkdir(at(name));
    await writeFile(join(at(name), 'ventas.bpmn'), XML.replaceAll('Sales', 'Ventas'));
  }
  await writeFile(at('X.lila'), start);
  await open('X.lila');
  for (let step = 0; step < 20; step++) {
    const roll = next();
    const processes = processesOf(document!);
    const repository = (document!.processes?.length ?? 0) > 0;
    if (roll < 0.35) await save(pick(PLACES), true);
    else if (roll < 0.43) await save(current, false);
    else if (roll < 0.53) {
      const name = pick(PLACES);
      if (await openable(name)) await open(name);
    } else if (roll < 0.59) {
      const name = pick(FOLDERS);
      trail.push(`loose diagram of ${name}`);
      await readProjectKeeping(registry, at(name), 'ventas.bpmn');
    } else if (roll < 0.69) {
      trail.push('start again');
      forget();
      registry = new Map();
      const name = pick(PLACES);
      await open(next() < 0.5 && (await openable(name)) ? name : current);
    } else if (roll < 0.74) {
      trail.push('crash and restore');
      const recovery = encodeLila(document!);
      const record = { project: sha(strToU8(document!.id)), source: at(current), files: diskState(at(current)) };
      forget();
      registry = new Map();
      await restoreSource(registry, recovery, record);
    } else if (roll < 0.84 && repository && processes.length > 1) {
      trail.push('delete a process');
      const gone = pick(processes);
      document = withProcesses(document!, processes.filter((p) => p !== gone), { repository: true });
    } else if (roll < 0.89) {
      trail.push('add a run and a scenario');
      const chosen = pick(processes);
      const run = storedRun(`run-${seed}-${step}`, runnable);
      const more = { ...chosen, runs: [...chosen.runs, run], scenarios: { ...chosen.scenarios, [`s${step}.scenario.json`]: { version: 1, name: `s${step}` } } };
      document = repository
        ? withProcesses(document!, processes.map((p) => (p === chosen ? more : p)), { repository: true })
        : { ...document!, runs: more.runs, scenarios: more.scenarios };
    } else if (roll < 0.92) {
      trail.push('delete a scenario');
      const chosen = pick(processes);
      const scenarios = Object.fromEntries(Object.entries(chosen.scenarios).slice(1));
      document = repository
        ? withProcesses(document!, processes.map((p) => (p === chosen ? { ...chosen, scenarios } : p)), { repository: true })
        : { ...document!, scenarios };
    } else if (roll < 0.96) {
      trail.push('attach a file');
      const bytes = strToU8(`attached ${Math.floor(next() * 3)}`);
      const name = `attachments/${sha(bytes)}.txt`;
      staged.set(name, bytes);
      const object = {
        type: 'document', id: `document-${sha(bytes).slice(0, 12)}`, name: 'Note', revision: 1,
        attachment: { file: name, name: 'note.txt', mediaType: 'text/plain', size: bytes.length, sha256: sha(bytes) },
      } as unknown as NonNullable<ProjectDocument['catalog']>[number];
      document = { ...document!, formatVersion: 3, catalog: [...(document!.catalog ?? []).filter((o) => o.id !== object.id), object] };
    } else if ((document!.versions?.length ?? 0) > 0) {
      trail.push('delete a version');
      const gone = pick(document!.versions!);
      const contents = { ...(document! as { versionContents?: Record<string, unknown> }).versionContents };
      delete contents[gone.id];
      document = { ...document!, versions: document!.versions!.filter((v) => v !== gone), versionContents: contents } as ProjectDocument;
    }
  }
  return trail;
}

it(`no copy is refused when only the app touched the folders (${CASES} sequences)`, async () => {
  const { shapes, runnable } = await starts();
  let copies = 0;
  for (let seed = SEED; seed < SEED + CASES; seed++) {
    const tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-own-')));
    try {
      const trail = await session(tmp, shapes[seed % shapes.length]!, runnable, seed);
      if (process.env['LILA_FUZZ_LOG'] !== undefined) console.log(seed, trail.join(' | '));
      copies += trail.filter((line) => line.startsWith('save as')).length;
      if ((seed - SEED + 1) % 250 === 0) process.stdout.write(`${seed - SEED + 1} sequences, ${copies} «Save as»\n`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  expect(copies).toBeGreaterThan(CASES);
}, 60_000 + CASES * 3_000);
