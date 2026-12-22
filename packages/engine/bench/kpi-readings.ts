/**
 * `npm run bench:kpi` (#961, #962; RM-05 § 13): `kpiReadings` of a repository with 20,000
 * measurements in 100 KPIs, 50 of them simulated, on `synthetic-org-l-1` (200 processes), each
 * simulated one linked from its own process with one stored run. The parse of each run's model is
 * included; building the repository and the usage index is not timed. Also the same with the 200
 * processes all read. Prints the numbers and asserts nothing.
 */
import { arch, cpus, platform } from 'node:os';
import { annotateElement, parseBpmn } from '../src/bpmn/index.js';
import { simulate, type SimScenario } from '../src/index.js';
import { kpiReadings, processesOf, storedRun, usageIndex, withProcesses, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { scenarioSchema } from '../src/scenario.js';
import { syntheticOrg } from '../test/fixtures/synthetic-org.js';

const RUNS = 5;
/** 1,000 cases through 50 tasks, five replications: a big stored run. */
const SCENARIO = {
  version: 1,
  name: 'AS-IS',
  model: 'model.bpmn',
  run: { start: '2026-09-07T08:00:00Z', warmup: 0, replications: 5, seed: 42, baseTimeUnit: 'min' },
  elements: {
    Start_1: { triggerCount: 1000, interTriggerTimer: { type: 'constant', value: 60 } },
    ...Object.fromEntries(Array.from({ length: 50 }, (_, n) => [`Task_${String(n + 1).padStart(2, '0')}`, { processingTime: { type: 'constant', value: 30 } }])),
  },
};

async function repository(simulated: number): Promise<ProjectDocument> {
  const org = syntheticOrg('l', 1);
  const scenario = scenarioSchema().parse(SCENARIO) as unknown as SimScenario;
  const processes = [...processesOf(org)];
  let result;
  for (let n = 0; n < simulated; n++) {
    const process = processes[n]!;
    const xml = await annotateElement(process.model.xml, process.model.id, { refs: { kpiRef: [`kpi-s${n}`] } });
    // Every process has the same flow, so one simulation stands for all.
    result ??= simulate((await parseBpmn(xml, { scenarios: [scenario] })).ir, scenario, { log: false });
    const run = storedRun({
      id: `run-${n}`, scenarioName: 'as-is.scenario.json', savedAt: '2026-12-01T10:00:00.000Z', modelRevision: 1, scenarioRevision: 1,
      result, xml, scenario: scenario as unknown as Record<string, unknown>,
    });
    processes[n] = { ...process, model: { ...process.model, xml }, runs: [run] };
  }
  const measured = Array.from({ length: 100 - Math.min(simulated, 50) }, (_, n) => `kpi-m${n}`);
  const base = { type: 'kpi', revision: 1, unit: 'min', target: 4, tolerance: 1, direction: 'lower' } as const;
  const kpis: CatalogObject[] = [
    ...Array.from({ length: simulated }, (_, n) => ({ ...base, id: `kpi-s${n}`, name: `Simulated ${n}`, source: 'simulated', metric: 'process.cycleTime.mean', scenario: 'as-is.scenario.json' })),
    ...measured.map((id) => ({ ...base, id, name: id, frequency: 'monthly' })),
  ];
  return {
    ...withProcesses(org, processes),
    catalog: [...org.catalog!, ...kpis],
    measurements: measured.map((id, at) => ({
      formatVersion: 1,
      type: 'kpi-observation',
      id,
      measurements: Array.from({ length: Math.floor(20_000 / measured.length) }, (_, n) => ({
        date: new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10), value: at + n, unit: 'min', source: 'manual' as const,
      })),
    })),
  };
}

console.log(`${platform()} ${arch()}, ${cpus()[0]?.model}, node ${process.version}`);
for (const simulated of [50, 200]) {
  const document = await repository(simulated);
  const index = await usageIndex(document);
  const ms: number[] = [];
  let values = 0;
  for (let n = 0; n < RUNS; n++) {
    const start = performance.now();
    const readings = await kpiReadings(document, index, { today: '2026-12-22' });
    ms.push(performance.now() - start);
    values = readings.filter((r) => r.value?.source === 'simulated').length;
  }
  if (values !== simulated) throw new Error(`${values} simulated values of ${simulated}`);
  ms.sort((a, b) => a - b);
  console.log(`${simulated} simulated KPIs on ${simulated} processes: median ${ms[2]!.toFixed(0)} ms, slowest ${ms[4]!.toFixed(0)} ms`);
}
