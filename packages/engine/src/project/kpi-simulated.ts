/**
 * The value of a `simulated` KPI at one place it is linked from (RM-05 § 5): read from a stored run
 * of the chosen scenario, never computed, never stored and never a 0 that stands for what nobody
 * entered. A run that was stopped holds only part of what it was to simulate and is not read.
 */
import { parseBpmn } from '../bpmn/parse.js';
import { readableField, type CatalogObject } from './catalog.js';
import { KPI_METRICS, kpiUnitConversion } from './catalog-values.js';
import { kpiStatus, type KpiPlace, type KpiReading } from './kpi-readings.js';
import { processesOf } from './repository.js';
import { isCurrentRun, lastSavedRun } from './runs.js';
import type { ProcessDocument, ProjectDocument, StoredRun } from './types.js';

type Metric = keyof typeof KPI_METRICS;
type Outcome = Pick<KpiReading, 'value' | 'status' | 'reason' | 'old'>;
type Fields = Readonly<Record<string, unknown>>;

/** The run a place reads, and why it is old. */
interface Chosen {
  readonly run: StoredRun;
  readonly savedAt: string | undefined;
  readonly old: KpiReading['old'];
}

/** What the conditions of RM-05 § 5.1 ask of the model and scenario a run used. */
interface Model {
  /** `BPMN id -> id in the run`. */
  readonly ids: ReadonlyMap<string, string>;
  /** Run ids of the activities: tasks, and timers that are not boundary events. */
  readonly activities: ReadonlySet<string>;
  readonly duration: boolean;
  readonly wait: boolean;
  readonly cost: boolean;
  /** Whether the activity or element `id` has resources, a calendar, a duration, a fixed cost. */
  readonly element: (id: string) => { resources: boolean; calendar: boolean; duration: boolean; fixedCost: boolean };
}

const record = (value: unknown): Fields => (typeof value === 'object' && value !== null ? (value as Fields) : {});
/** An own entry only: an element may be called `constructor` or `toString` (#762). */
const own = (of: unknown, key: string): Fields => (Object.hasOwn(record(of), key) ? record(record(of)[key]) : {});
const positive = (value: unknown): boolean => typeof value === 'number' && value > 0;

function hasCost(scenario: Fields): boolean {
  return (
    Object.values(record(scenario['resources'])).some((pool) => positive(record(pool)['costPerHour']) || positive(record(pool)['fixedCost'])) ||
    Object.values(record(scenario['elements'])).some((element) => positive(record(element)['fixedCost']))
  );
}

/** `null` when the stored model cannot be read. */
async function modelOf(run: StoredRun): Promise<Model | null> {
  const scenario = record(run.inputs.scenario);
  let ir;
  try {
    ({ ir } = await parseBpmn(run.inputs.xml, { scenarios: [scenario] }));
  } catch {
    return null;
  }
  const ids = new Map<string, string>();
  const activities = new Set<string>();
  for (const [id, node] of Object.entries(ir.nodes)) {
    const original = ir.source.originalIds;
    ids.set(Object.hasOwn(original, id) ? original[id]! : id, id);
    if (node.type === 'task' || (node.type === 'timer' && node.attachedTo === undefined)) activities.add(id);
  }
  const element: Model['element'] = (id) => {
    const entry = own(scenario['elements'], id);
    const uses = Array.isArray(entry['resources']) ? (entry['resources'] as unknown[]) : [];
    const calendar =
      entry['calendar'] !== undefined ||
      uses.some((use) => {
        const pool = own(scenario['resources'], String(record(use)['ref']));
        return pool['calendar'] !== undefined || Array.isArray(pool['capacity']);
      }) ||
      (uses.length > 0 && Object.hasOwn(record(scenario['calendars']), 'default'));
    return { resources: uses.length > 0, calendar, duration: entry['processingTime'] !== undefined, fixedCost: entry['fixedCost'] !== undefined };
  };
  const all = [...activities].map(element);
  return {
    ids,
    activities,
    duration: all.some((a) => a.duration),
    wait: all.some((a) => a.resources || a.calendar),
    cost: hasCost(scenario),
    element,
  };
}

/** The number of `metric` in `run`, in the engine's units, or why it has none (RM-05 § 5.1, § 6.4). */
async function measure(run: StoredRun, metric: Metric, place: KpiPlace, model: () => Promise<Model | null>): Promise<number | string> {
  const [level, group, stat] = metric.split('.') as [string, string, string | undefined];
  const scenario = record(run.inputs.scenario);
  const process = run.result.process;
  let scope: unknown = process;
  let observed = true;
  if (level === 'element') {
    const parsed = await model();
    const id = parsed?.ids.get(place.element!);
    if (parsed === null || id === undefined || !Object.hasOwn(run.result.elements, id)) return 'not-in-run';
    const element = run.result.elements[id]!;
    scope = element;
    // The times and the queue are of activities; on anything else they are always 0.
    if (group !== 'completed' && group !== 'fixedCostTotal' && !parsed.activities.has(id)) return 'not-in-run';
    const has = parsed.element(id);
    if (group === 'fixedCostTotal' && !has.fixedCost) return 'no-cost';
    if (group === 'processing' && !has.duration) return 'not-entered';
    if (group === 'resourceWait' && !has.resources) return 'not-entered';
    if (group === 'offHoursWait' && !has.calendar) return 'not-entered';
    if (group === 'queueLength' && !has.resources && !has.calendar) return 'not-entered';
    if (group === 'processing' || group === 'resourceWait' || group === 'offHoursWait') observed = element.completed > 0;
  } else {
    if ((group === 'costPerCase' || group === 'totalCost') && !hasCost(scenario)) return 'no-cost';
    if (group === 'cycleTime' || group === 'waitTime' || group === 'withinServiceLevel') {
      const parsed = await model();
      if (parsed === null) return 'not-in-run';
      if (group === 'waitTime' ? !parsed.wait : !parsed.duration) return 'not-entered';
      if (group === 'withinServiceLevel' && record(scenario['run'])['serviceLevel'] === undefined) return 'not-entered';
    }
    if (group === 'cycleTime' || group === 'waitTime' || group === 'costPerCase' || group === 'withinServiceLevel') observed = process.completed > 0;
  }
  if (!observed || !(process.started > 0)) return 'no-observation';
  const value = stat === undefined ? record(scope)[group] : record(record(scope)[group])[stat];
  return typeof value === 'number' && Number.isFinite(value) ? value : 'no-observation';
}

/** Reads the simulated KPIs of `document`: each run is chosen once per process and scenario, and its model read once. */
export function simulatedReader(document: ProjectDocument): (kpi: CatalogObject, metric: Metric, place: KpiPlace) => Promise<Outcome> {
  const processes = new Map(processesOf(document).map((p) => [p.id, p]));
  const names = new Map<ProcessDocument, string[]>();
  const chosen = new Map<string, Chosen | null>();
  const models = new Map<StoredRun, Promise<Model | null>>();

  /** RM-05 § 5.2, rules 3 to 5. */
  const choose = (process: ProcessDocument, scenario: string): Chosen | null => {
    const key = JSON.stringify([process.id, scenario]);
    let found = chosen.get(key);
    if (found === undefined) {
      const runs = process.runs.filter((run) => run.scenarioName === scenario && run.result.cancelled !== true);
      const current = runs.filter((run) => isCurrentRun(run, process.model.revision, process.scenarioRevisions));
      const last = lastSavedRun({ ...process, runs: current.length > 0 ? current : runs });
      found =
        last === null
          ? null
          : { run: last.run, savedAt: last.savedAt, old: current.length > 0 ? null : last.modelChanged ? 'model-changed' : 'scenario-changed' };
      chosen.set(key, found);
    }
    return found;
  };

  return async (kpi, metric, place) => {
    const none = (reason: string): Outcome => ({ value: null, status: null, reason, old: null });
    if ((place.element === undefined) !== metric.startsWith('process.')) return none('wrong-level');

    const process = processes.get(place.process);
    if (process === undefined) return none('no-scenario');
    let scenarios = names.get(process);
    if (scenarios === undefined) names.set(process, (scenarios = Object.keys(process.scenarios)));
    const named = readableField(kpi, 'scenario') as string | undefined;
    // A broken `scenario` names none: the only scenario of the process is not what was asked for.
    const broken = named === undefined && Object.hasOwn(kpi, 'scenario') && kpi['scenario'] !== undefined;
    if (broken || (named !== undefined && !Object.hasOwn(process.scenarios, named))) return none('no-scenario');
    const scenario = named ?? (scenarios.length === 1 ? scenarios[0] : undefined);
    if (scenario === undefined) return none('scenario-not-chosen');
    const found = choose(process, scenario);
    if (found === null) return none('no-run');

    const { run, savedAt, old } = found;
    const model = (): Promise<Model | null> => {
      let parsed = models.get(run);
      if (parsed === undefined) models.set(run, (parsed = modelOf(run)));
      return parsed;
    };
    const measured = await measure(run, metric, place, model);
    if (typeof measured === 'string') return none(measured);
    const unit = readableField(kpi, 'unit') as string | undefined;
    const convert = kpiUnitConversion(metric, unit, record(record(run.inputs.scenario)['run'])['currency']);
    if (convert === undefined) return none('unit-mismatch');
    const value = convert(measured);
    const result = kpiStatus(kpi, value);
    return {
      value: { value, ...(unit === undefined ? {} : { unit }), date: savedAt ?? null, source: 'simulated', run: { id: run.id, scenario } },
      status: 'status' in result ? result.status : null,
      ...('reason' in result ? { reason: result.reason } : {}),
      old,
    };
  };
}
