/**
 * The "KPI Hotel" of #958, the fixture of the KPI issues (`docs/EXAMPLES_POLICY.md`: invented
 * names): the Insights Hotel plus four KPI definitions and the `lila:kpiRef` that tie them to the
 * check-in process and to one of its tasks. One of them takes the id `constructor`, which the Risk
 * Hotel already gives to a risk.
 */
import { annotateElement, parseBpmn } from '../../../src/bpmn/index.js';
import { simulate, type SimScenario } from '../../../src/index.js';
import { scenarioSchema } from '../../../src/scenario.js';
import { encodeLila, processesOf, storedRun, withProcesses, type CatalogObject, type ProjectDocument, type StoredRun } from '../../../src/project/index.js';
import { SHIFT_SUPERVISOR } from './hotel.js';
import { INSIGHTS_CATALOG, insightsHotelRepository } from './insights-hotel.js';

export const CHECK_IN_TIME = 'kpi-h1ch3ck1nm1n';
export const CHECK_IN_TIME_SIMULATED = 'kpi-h2s1mcycl3tm';
export const CHECK_IN_COST_SIMULATED = 'kpi-h3s1mc0stc4s';
export const GUEST_SATISFACTION = 'constructor';
/** A KPI id no object has. */
export const KPI_MISSING = 'kpi-h9gh0st0000x';

export const KPI_OBJECTS: readonly CatalogObject[] = [
  { type: 'kpi', id: CHECK_IN_TIME, name: 'Check-in time', revision: 1, ownerRef: SHIFT_SUPERVISOR, unit: 'min', target: 4, tolerance: 1, direction: 'lower', frequency: 'monthly', source: 'observed' },
  { type: 'kpi', id: CHECK_IN_TIME_SIMULATED, name: 'Check-in time, simulated', revision: 1, ownerRef: SHIFT_SUPERVISOR, unit: 'min', target: 4, tolerance: 1, direction: 'lower', source: 'simulated', metric: 'process.cycleTime.mean', scenario: 'as-is.scenario.json' },
  { type: 'kpi', id: CHECK_IN_COST_SIMULATED, name: 'Cost per check-in, simulated', revision: 1, ownerRef: SHIFT_SUPERVISOR, unit: 'MXN', target: 50, direction: 'lower', source: 'simulated', metric: 'process.costPerCase' },
  { type: 'kpi', id: GUEST_SATISFACTION, name: 'Guest satisfaction', revision: 1, unit: '%', target: 95, tolerance: 5, direction: 'higher', frequency: 'yearly', source: 'manual' },
];

export const KPI_CATALOG: readonly CatalogObject[] = [...INSIGHTS_CATALOG, ...KPI_OBJECTS];

/** `[element of check-in, its kpiRef]`. */
const REFERENCES = [
  ['Process_CheckIn', [CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, CHECK_IN_COST_SIMULATED]],
  ['Task_Verify', [CHECK_IN_TIME]],
] as const;

/** The KPI Hotel as a version 3 repository. */
export async function kpiHotelRepository(catalog: readonly CatalogObject[] = KPI_CATALOG): Promise<ProjectDocument> {
  const document = await insightsHotelRepository(catalog);
  const processes = [...processesOf(document)];
  const at = processes.findIndex((p) => p.slug === 'check-in');
  const process = processes[at]!;
  let xml = process.model.xml;
  // `annotateElement` keeps the kinds it is not given: the other references stay.
  for (const [element, kpiRef] of REFERENCES) xml = await annotateElement(xml, element, { refs: { kpiRef: [...kpiRef] } });
  processes[at] = { ...process, model: { ...process.model, xml } };
  return withProcesses(document, processes, { repository: true });
}

/** The KPI Hotel as `.lila` bytes. */
export async function kpiHotelLila(catalog: readonly CatalogObject[] = KPI_CATALOG): Promise<Uint8Array<ArrayBuffer>> {
  return encodeLila(await kpiHotelRepository(catalog));
}

export const AS_IS = 'as-is.scenario.json';
export const SAVED_AT = '2026-12-01T10:00:00.000Z';

/** The check-in scenario of #962: ten cases, ten minutes apart, one desk clerk who verifies. */
export const CHECK_IN_SCENARIO = {
  version: 1,
  name: 'AS-IS',
  model: 'model.bpmn',
  run: { start: '2026-09-07T08:00:00Z', duration: 36_000, warmup: 0, replications: 1, seed: 42, baseTimeUnit: 'min', currency: 'MXN' },
  resources: { desk: { capacity: 1, costPerHour: 120 } },
  elements: {
    Start_1: { triggerCount: 10, interTriggerTimer: { type: 'constant', value: 600 } },
    Task_Greet: { processingTime: { type: 'constant', value: 60 } },
    Task_Verify: { processingTime: { type: 'constant', value: 90 }, resources: [{ ref: 'desk' }] },
    Task_Payment: { processingTime: { type: 'constant', value: 120 } },
    Call_Bill: { processingTime: { type: 'constant', value: 30 } },
  },
} as const;

/** A run of `scenario` over `xml`, as `lila run --save` stores it: id `run-a`, saved at `SAVED_AT`. */
export async function runOf(xml: string, scenario: Readonly<Record<string, unknown>>): Promise<StoredRun> {
  const resolved = scenarioSchema().parse(scenario) as unknown as SimScenario;
  const { ir } = await parseBpmn(xml, { scenarios: [resolved] });
  return storedRun({
    id: 'run-a',
    scenarioName: AS_IS,
    savedAt: SAVED_AT,
    modelRevision: 1,
    scenarioRevision: 1,
    result: simulate(ir, resolved, { log: false }),
    xml,
    scenario: resolved as unknown as Record<string, unknown>,
  });
}

/** `kpiHotelRepository` where check-in has its AS-IS scenario at revision 1 and one stored run of it. */
export async function kpiHotelSimulated(
  catalog: readonly CatalogObject[] = KPI_CATALOG,
  scenario: Readonly<Record<string, unknown>> = CHECK_IN_SCENARIO,
): Promise<ProjectDocument> {
  const document = await kpiHotelRepository(catalog);
  const processes = [...processesOf(document)];
  const at = processes.findIndex((p) => p.slug === 'check-in');
  const process = processes[at]!;
  processes[at] = {
    ...process,
    scenarios: { [AS_IS]: scenario as Record<string, unknown> },
    scenarioRevisions: { [AS_IS]: 1 },
    runs: [await runOf(process.model.xml, scenario)],
  };
  return withProcesses(document, processes, { repository: true });
}
