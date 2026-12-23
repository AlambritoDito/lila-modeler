/** Simulated KPI values from stored runs, and `W-KPI-METRICA` (#962, RM-05 §§ 5, 6.4, 7, 9.2). */
import { describe, expect, it } from 'vitest';
import { annotateElement } from '../../src/bpmn/index.js';
import {
  decodeLila,
  encodeLila,
  kpiReadings,
  lintCatalog,
  nextScenarioRevisions,
  processesOf,
  usageIndex,
  usageOfReadable,
  withProcesses,
  type CatalogObject,
  type KpiReading,
  type ProcessDocument,
  type ProjectDocument,
  type StoredRun,
  type UsageIndex,
  kpiWarnings,
  measurementWarnings,
} from '../../src/project/index.js';
import {
  AS_IS,
  CHECK_IN_COST_SIMULATED,
  CHECK_IN_SCENARIO,
  CHECK_IN_TIME_SIMULATED,
  KPI_CATALOG,
  kpiHotelSimulated,
  runOf,
  SAVED_AT,
} from './fixtures/kpi-hotel.js';
import { CHECK_IN } from './fixtures/measurements-hotel.js';

const TODAY = '2026-12-22';
const K = 'kpi-x';
const TO_BE = 'to-be.scenario.json';
const kpi = (metric: string | undefined, fields: Record<string, unknown> = {}): CatalogObject => ({
  type: 'kpi', id: K, name: 'X', revision: 1, unit: 'min', target: 4, tolerance: 1, direction: 'lower', source: 'simulated',
  ...(metric === undefined ? {} : { metric }),
  ...fields,
});
/** An index that links KPI `x` to these elements of check-in. */
const linked = (...elements: string[]): UsageIndex => ({
  uses: { [`kpi/${K}`]: elements.map((element) => ({ process: CHECK_IN, slug: 'check-in', element, relation: 'kpiRef' })) },
  unresolved: [], poolLinks: [], duplicateProcessIds: [],
});

/** `document` with the check-in process changed. */
function checkIn(document: ProjectDocument, change: (process: ProcessDocument) => Partial<ProcessDocument>): ProjectDocument {
  return withProcesses(
    document,
    processesOf(document).map((p) => (p.id === CHECK_IN ? { ...p, ...change(p) } : p)),
    { repository: true },
  );
}

/** The simulated Hotel with KPI `x` linked from `elements` of check-in. */
async function hotel(object: CatalogObject, elements: readonly string[], scenario: Record<string, unknown> = CHECK_IN_SCENARIO): Promise<ProjectDocument> {
  const document = await kpiHotelSimulated([...KPI_CATALOG, object], scenario);
  let xml = processesOf(document).find((p) => p.id === CHECK_IN)!.model.xml;
  for (const element of elements) xml = await annotateElement(xml, element, { refs: { kpiRef: [object.id] } });
  return checkIn(document, (p) => ({ model: { ...p.model, xml } }));
}

const read = async (document: ProjectDocument, id = K): Promise<KpiReading[]> => kpiReadings(document, await usageIndex(document), { today: TODAY, kpi: id });
const one = async (object: CatalogObject, element: string, scenario?: Record<string, unknown>): Promise<KpiReading> => {
  const readings = await read(await hotel(object, [element], scenario));
  expect(readings).toHaveLength(1);
  return readings[0]!;
};
/** The value, or the reason there is none. */
const answer = (reading: KpiReading): number | string | undefined => reading.value?.value ?? reading.reason;
const without = (change: (scenario: any) => void): Record<string, unknown> => {
  const scenario = structuredClone(CHECK_IN_SCENARIO) as any;
  change(scenario);
  return scenario;
};

describe('the simulated KPI Hotel', () => {
  it('reads the cycle time and the cost per case of the stored run', async () => {
    const document = await kpiHotelSimulated();
    expect((await read(document, CHECK_IN_TIME_SIMULATED))[0]).toEqual({
      kpi: CHECK_IN_TIME_SIMULATED,
      place: { process: CHECK_IN },
      value: { value: 5, unit: 'min', date: SAVED_AT, source: 'simulated', run: { id: 'run-a', scenario: AS_IS } },
      status: 'near',
      old: null,
    });
    expect((await read(document, CHECK_IN_COST_SIMULATED))[0]).toMatchObject({ value: { value: 3, unit: 'MXN' }, status: 'met' });
  });

  it('reads the same from the archive, and changes nothing', async () => {
    const bytes = await encodeLila(await kpiHotelSimulated());
    const reopened = decodeLila(bytes);
    const readings = await kpiReadings(reopened, await usageIndex(reopened), { today: TODAY, process: CHECK_IN });
    expect(readings.filter((r) => r.kpi === CHECK_IN_TIME_SIMULATED || r.kpi === CHECK_IN_COST_SIMULATED).map((r) => [r.at, answer(r)])).toEqual([
      [{ process: CHECK_IN }, 5],
      [{ process: CHECK_IN }, 3],
    ]);
    expect(await encodeLila(reopened)).toEqual(bytes);
  });

  it('has no cost without a cost, not 0, and no money without the currency of the run', async () => {
    const free = await kpiHotelSimulated(KPI_CATALOG, without((s) => delete s.resources.desk.costPerHour));
    expect((await read(free, CHECK_IN_COST_SIMULATED))[0]).toMatchObject({ value: null, status: null, reason: 'no-cost' });
    const bare = await kpiHotelSimulated(KPI_CATALOG, without((s) => delete s.run.currency));
    expect(answer((await read(bare, CHECK_IN_COST_SIMULATED))[0]!)).toBe('unit-mismatch');
  });
});

describe('metrics and units', () => {
  it.each([
    // metric, linked element, unit, value
    ['process.cycleTime.mean', 'Process_CheckIn', 's', 300],
    ['process.cycleTime.p95', 'Process_CheckIn', 'h', 300 / 3600],
    ['process.cycleTime.max', 'Process_CheckIn', 'd', 300 / 86_400],
    ['process.waitTime.mean', 'Process_CheckIn', 'min', 0],
    ['process.completed', 'Process_CheckIn', 'cases', 10],
    ['process.totalCost', 'Process_CheckIn', 'MXN', 30],
    ['element.completed', 'Task_Verify', undefined, 10],
    ['element.processing.mean', 'Task_Verify', 'min', 1.5],
    ['element.processing.max', 'Task_Verify', 's', 90],
    ['element.resourceWait.mean', 'Task_Verify', 'min', 0],
    ['element.queueLength.max', 'Task_Verify', undefined, 0],
  ])('%s on %s in %s is %s', async (metric, element, unit, value) => {
    expect((await one(kpi(metric, { unit }), element)).value?.value).toBeCloseTo(value as number, 12);
  });

  it('gives a percentage for the service level, and a throughput per hour as it is', async () => {
    const served = without((s) => (s.run.serviceLevel = 300));
    expect(answer(await one(kpi('process.withinServiceLevel', { unit: '%' }), 'Process_CheckIn', served))).toBe(100);
    expect(answer(await one(kpi('process.withinServiceLevel', { unit: '%' }), 'Process_CheckIn'))).toBe('not-entered');
    expect((await one(kpi('process.throughputPerHour', { unit: 'x' }), 'Process_CheckIn')).value?.value).toBeGreaterThan(0);
  });

  it.each([
    ['process.cycleTime.mean', 'mins'],
    ['process.cycleTime.mean', undefined],
    ['process.withinServiceLevel', 'min'],
    ['process.costPerCase', 'USD'],
    ['process.costPerCase', undefined],
  ])('%s has no value in %s', async (metric, unit) => {
    const served = without((s) => (s.run.serviceLevel = 300));
    expect(await one(kpi(metric, { unit }), 'Process_CheckIn', served)).toMatchObject({ value: null, status: null, reason: 'unit-mismatch' });
  });
});

describe('the reasons of RM-05 § 6.4', () => {
  const cycle = kpi('process.cycleTime.mean');

  it('no-metric, not-linked', async () => {
    expect(answer(await one(kpi(undefined), 'Task_Verify'))).toBe('no-metric');
    const readings = await read(await kpiHotelSimulated([...KPI_CATALOG, cycle]));
    expect(readings.map((r) => [r.place, answer(r)])).toEqual([[null, 'not-linked']]);
  });

  it('says that a process could not be read instead of not-linked', async () => {
    const document = await hotel(cycle, ['Process_CheckIn']);
    const broken = checkIn(document, (p) => ({ model: { ...p.model, xml: '<not bpmn' } }));
    const { index, unreadable } = await usageOfReadable(broken);
    expect(unreadable.map((p) => p.slug)).toEqual(['check-in']);
    const readings = await kpiReadings(broken, index, { today: TODAY, kpi: K });
    expect(readings.map((r) => [r.place, r.value, r.reason])).toEqual([[null, null, 'process-unreadable']]);
    // With every model read, the index says nothing about it.
    expect((await usageOfReadable(document)).index).toEqual(await usageIndex(document));
  });

  it('wrong-level, for each place of the other level', async () => {
    const readings = await read(await hotel(cycle, ['Process_CheckIn', 'Task_Verify']));
    expect(readings.map((r) => [r.place?.element, answer(r)])).toEqual([[undefined, 5], ['Task_Verify', 'wrong-level']]);
    expect(answer(await one(kpi('element.completed'), 'Process_CheckIn'))).toBe('wrong-level');
  });

  it('no-scenario, scenario-not-chosen, no-run', async () => {
    // A name like a member of Object is a name like any other.
    for (const scenario of [TO_BE, 'constructor.scenario.json']) {
      expect(answer(await one(kpi('process.cycleTime.mean', { scenario }), 'Process_CheckIn'))).toBe('no-scenario');
    }
    const document = await hotel(cycle, ['Process_CheckIn']);
    const scenarios = (names: string[]) => checkIn(document, () => ({ scenarios: Object.fromEntries(names.map((n) => [n, { ...CHECK_IN_SCENARIO }])) }));
    expect(answer((await read(scenarios([AS_IS, TO_BE])))[0]!)).toBe('scenario-not-chosen');
    expect(answer((await read(scenarios([])))[0]!)).toBe('scenario-not-chosen');
    expect(answer((await read(checkIn(document, () => ({ runs: [] }))))[0]!)).toBe('no-run');
  });

  it('does not read the only scenario for a broken "scenario"', async () => {
    for (const scenario of ['to-be', 'a/b.scenario.json', 7, null]) {
      expect(await one(kpi('process.cycleTime.mean', { scenario }), 'Process_CheckIn')).toMatchObject({ value: null, reason: 'no-scenario' });
    }
    expect(answer(await one(kpi('process.cycleTime.mean', { scenario: undefined }), 'Process_CheckIn'))).toBe(5);
  });

  it('reads a scenario called constructor.scenario.json', async () => {
    const name = 'constructor.scenario.json';
    const document = await hotel(kpi('process.cycleTime.mean', { scenario: name }), ['Process_CheckIn']);
    const renamed = checkIn(document, (p) => ({
      scenarios: { [name]: { ...CHECK_IN_SCENARIO } },
      scenarioRevisions: { [name]: 1 },
      runs: p.runs.map((r) => ({ ...r, scenarioName: name })),
    }));
    expect((await read(renamed))[0]).toMatchObject({ value: { value: 5, run: { scenario: name } }, old: null });
  });

  it('not-in-run: a gateway, an embedded sub-process, an element the run did not have', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x">
  <bpmn:process id="Process_CheckIn" isExecutable="true">
    <bpmn:startEvent id="Start_1"/>
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="Inner_Start"/><bpmn:task id="Task_Verify"/><bpmn:endEvent id="Inner_End"/>
      <bpmn:sequenceFlow id="f1" sourceRef="Inner_Start" targetRef="Task_Verify"/><bpmn:sequenceFlow id="f2" sourceRef="Task_Verify" targetRef="Inner_End"/>
    </bpmn:subProcess>
    <bpmn:exclusiveGateway id="Gate"/>
    <bpmn:endEvent id="End_1"/>
    <bpmn:sequenceFlow id="f3" sourceRef="Start_1" targetRef="Sub"/><bpmn:sequenceFlow id="f4" sourceRef="Sub" targetRef="Gate"/><bpmn:sequenceFlow id="f5" sourceRef="Gate" targetRef="End_1"/>
  </bpmn:process>
</bpmn:definitions>`;
    const scenario = without((s) => {
      s.elements = { Start_1: s.elements.Start_1, Task_Verify: s.elements.Task_Verify };
    });
    const run = await runOf(xml, scenario);
    const document = checkIn(await kpiHotelSimulated(), () => ({ runs: [run], scenarios: { [AS_IS]: scenario } }));
    const at = async (element: string, metric = 'element.processing.mean') =>
      answer((await kpiReadings({ ...document, catalog: [kpi(metric)] }, linked(element), { today: TODAY }))[0]!);
    expect(await at('Task_Verify')).toBe(1.5);
    expect(await at('Sub')).toBe('not-in-run');
    expect(await at('Gate')).toBe('not-in-run');
    expect(await at('Gate', 'element.queueLength.mean')).toBe('not-in-run');
    expect(await at('Task_Gone')).toBe('not-in-run');
    expect(await at('constructor')).toBe('not-in-run');
    expect(await at('toString', 'element.completed')).toBe('not-in-run');
    // A count is of any element of the run.
    expect(await at('Gate', 'element.completed')).toBe(10);
  });

  it('reads elements named like members of Object as any other, and never an inherited one', async () => {
    const xml = processesOf(await kpiHotelSimulated()).find((p) => p.id === CHECK_IN)!.model.xml;
    for (const name of ['toString', 'constructor']) {
      const scenario = JSON.parse(JSON.stringify(CHECK_IN_SCENARIO).replace('"Task_Verify"', `"${name}"`)) as Record<string, unknown>;
      const run = await runOf(xml.replaceAll('Task_Verify', name), scenario);
      const document = checkIn(await kpiHotelSimulated(), () => ({ runs: [run] }));
      const read1 = async (runs: StoredRun[]) =>
        answer((await kpiReadings({ ...checkIn(document, () => ({ runs })), catalog: [kpi('element.completed')] }, linked(name), { today: TODAY }))[0]!);
      expect(await read1([run]), name).toBe(10);
      // Without an entry of its own, `elements[name]` is an inherited member: not a result.
      expect(await read1([{ ...run, result: { ...run.result, elements: {} } }]), name).toBe('not-in-run');
    }
    // The XML reader discards an element called `__proto__`: a reason, never a throw.
    const run = processesOf(await kpiHotelSimulated()).find((p) => p.id === CHECK_IN)!.runs[0]!;
    const dropped = { ...run, inputs: { ...run.inputs, xml: run.inputs.xml.replaceAll('Task_Verify', '__proto__') } };
    const document = checkIn(await kpiHotelSimulated(), () => ({ runs: [dropped] }));
    const readings = await kpiReadings({ ...document, catalog: [kpi('element.completed')] }, linked('__proto__'), { today: TODAY });
    expect(answer(readings[0]!)).toBe('not-in-run');
  });

  it('no-cost: an element without a fixed cost', async () => {
    expect(answer(await one(kpi('element.fixedCostTotal', { unit: 'MXN' }), 'Task_Verify'))).toBe('no-cost');
    const fee = without((s) => (s.elements.Task_Verify.fixedCost = 2));
    expect(answer(await one(kpi('element.fixedCostTotal', { unit: 'MXN' }), 'Task_Verify', fee))).toBe(20);
    const free = without((s) => delete s.resources.desk.costPerHour);
    expect(answer(await one(kpi('process.totalCost', { unit: 'MXN' }), 'Process_CheckIn', free))).toBe('no-cost');
  });

  it('not-entered: a wait, a duration or a queue nobody entered is not 0', async () => {
    for (const metric of ['element.resourceWait.mean', 'element.offHoursWait.mean', 'element.queueLength.mean']) {
      expect(await one(kpi(metric), 'Task_Payment')).toMatchObject({ value: null, status: null, reason: 'not-entered' });
    }
    const idle = without((s) => delete s.elements.Task_Verify.resources);
    expect(answer(await one(kpi('process.waitTime.mean'), 'Process_CheckIn', idle))).toBe('not-entered');
    const instant = without((s) => {
      for (const element of Object.values(s.elements) as any[]) delete element.processingTime;
    });
    expect(answer(await one(kpi('process.cycleTime.mean'), 'Process_CheckIn', instant))).toBe('not-entered');
    expect(answer(await one(kpi('element.processing.mean'), 'Task_Payment', instant))).toBe('not-entered');
  });

  it('a calendar of a pool, by name, by capacity or the default one, is a calendar', async () => {
    const day = { intervals: [{ days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], from: '00:00', to: '24:00' }] };
    for (const change of [
      (s: any) => ((s.calendars = { day }), (s.resources.desk.calendar = 'day')),
      (s: any) => ((s.calendars = { day }), (s.resources.desk.capacity = [{ calendar: 'day', capacity: 1 }])),
      (s: any) => (s.calendars = { default: day }),
      (s: any) => ((s.calendars = { day }), (s.elements.Task_Verify.calendar = 'day')),
    ]) {
      expect(answer(await one(kpi('element.offHoursWait.mean'), 'Task_Verify', without(change)))).toBe(0);
    }
  });

  it('no-observation: no case, or none where the metric needs one', async () => {
    const document = await hotel(kpi('element.processing.mean'), ['Task_Verify']);
    const zeroed = (change: (result: any) => void) =>
      checkIn(document, (p) => ({
        runs: p.runs.map((r) => {
          const result = structuredClone(r.result);
          change(result);
          return { ...r, result };
        }),
      }));
    expect(answer((await read(zeroed((r) => (r.elements.Task_Verify.completed = 0))))[0]!)).toBe('no-observation');
    const empty = zeroed((r) => (r.process.started = 0));
    expect(answer((await read(empty))[0]!)).toBe('no-observation');
    expect(answer((await read({ ...empty, catalog: [kpi('element.completed')] }))[0]!)).toBe('no-observation');
  });
});

describe('the run that is read', () => {
  const state = async (change: (process: ProcessDocument) => Partial<ProcessDocument>) =>
    (await read(checkIn(await kpiHotelSimulated(), change), CHECK_IN_TIME_SIMULATED))[0]!;
  const other = (run: StoredRun, id: string, savedAt: string | undefined, mean: number): StoredRun => {
    const { savedAt: _savedAt, ...rest } = run;
    const result = structuredClone(run.result);
    result.process.cycleTime.mean = mean;
    return { ...rest, id, result, ...(savedAt === undefined ? {} : { savedAt }) };
  };

  it('keeps its value and says what changed since: the model or the scenario', async () => {
    const model = await state((p) => ({ model: { ...p.model, revision: 2 } }));
    expect([model.value?.value, model.status, model.old]).toEqual([5, 'near', 'model-changed']);
    expect((await state(() => ({ scenarioRevisions: { [AS_IS]: 2 } }))).old).toBe('scenario-changed');
    expect((await state((p) => ({ model: { ...p.model, revision: 2 }, scenarioRevisions: { [AS_IS]: 2 } }))).old).toBe('model-changed');
  });

  it('is old when a parent of its scenario was written', async () => {
    const document = await hotel(kpi('process.cycleTime.mean', { scenario: TO_BE }), ['Process_CheckIn']);
    const written = checkIn(document, (p) => {
      const scenarios = { ...p.scenarios, [TO_BE]: { version: 1, name: 'TO-BE', extends: AS_IS } };
      return {
        scenarios,
        scenarioRevisions: nextScenarioRevisions([AS_IS], scenarios, { [AS_IS]: 1, [TO_BE]: 1 }),
        runs: p.runs.map((r) => ({ ...r, scenarioName: TO_BE })),
      };
    });
    expect((await read(written))[0]).toMatchObject({ value: { value: 5 }, old: 'scenario-changed' });
  });

  it('is the newest saved of the current ones, whatever their order; an undated one has no date', async () => {
    const newer = '2026-12-02T10:00:00.000Z';
    for (const reverse of [false, true]) {
      const reading = await state((p) => {
        const runs = [other(p.runs[0]!, 'run-z', SAVED_AT, 60), other(p.runs[0]!, 'run-b', newer, 120)];
        return { runs: reverse ? runs.reverse() : runs };
      });
      expect(reading.value).toMatchObject({ value: 2, date: newer });
    }
    // A newer run of an older model does not beat a current one.
    const stale = await state((p) => ({ runs: [p.runs[0]!, { ...other(p.runs[0]!, 'run-b', newer, 120), inputs: { ...p.runs[0]!.inputs, modelRevision: 0 } }] }));
    expect([stale.value?.value, stale.old]).toEqual([5, null]);
    expect((await state((p) => ({ runs: [other(p.runs[0]!, 'run-b', undefined, 120)] }))).value).toMatchObject({ value: 2, date: null });
  });

  it('is never one that was stopped', async () => {
    const stopped = (run: StoredRun): StoredRun => ({ ...other(run, 'run-b', '2026-12-02T10:00:00.000Z', 1), result: { ...run.result, cancelled: true, completedReplications: 0 } });
    expect(answer(await state((p) => ({ runs: [p.runs[0]!, stopped(p.runs[0]!)] })))).toBe(5);
    expect(answer(await state((p) => ({ runs: [stopped(p.runs[0]!)] })))).toBe('no-run');
  });

  it('whose stored model cannot be read gives no value that needs it', async () => {
    const broken = (run: StoredRun): StoredRun => ({ ...run, inputs: { ...run.inputs, xml: '<not bpmn' } });
    expect(answer(await state((p) => ({ runs: p.runs.map(broken) })))).toBe('not-in-run');
  });

  it('covers a collaboration with one reading of the process', async () => {
    const document = await kpiHotelSimulated([...KPI_CATALOG, kpi('process.cycleTime.mean')]);
    const two = checkIn(document, (p) => ({ model: { ...p.model, xml: p.model.xml.replace('</bpmn:definitions>', '<bpmn:process id="Process_Other"/></bpmn:definitions>') } }));
    const readings = await kpiReadings(two, linked('Process_CheckIn', 'Process_Other'), { today: TODAY, kpi: K });
    expect(readings.map(answer)).toEqual([5]);
  });
});

describe('W-KPI-METRICA', () => {
  const warnings = async (object: CatalogObject, elements: readonly string[], locale?: 'es') => {
    const found = await lintCatalog(await hotel(object, elements), undefined, { locale });
    return found.filter((w) => w.code === 'W-KPI-METRICA').map((w) => w.message);
  };

  it('says the unit that does not fit and the place of the wrong level, in both languages', async () => {
    const object = kpi('process.cycleTime.mean', { unit: 'hours' });
    expect(await warnings(object, ['Task_Verify'])).toEqual([
      `kpi/${K}: the unit "hours" does not fit the metric process.cycleTime.mean; it has no value.`,
      `kpi/${K}: the metric process.cycleTime.mean does not apply to Task_Verify (process ${CHECK_IN}), where it is linked.`,
    ]);
    expect(await warnings(object, ['Task_Verify'], 'es')).toEqual([
      `kpi/${K}: la unidad "hours" no corresponde a la métrica process.cycleTime.mean; no tiene valor.`,
      `kpi/${K}: la métrica process.cycleTime.mean no aplica a Task_Verify (proceso ${CHECK_IN}), donde está vinculado.`,
    ]);
    expect(await warnings(kpi('element.completed'), ['Process_CheckIn'])).toEqual([
      `kpi/${K}: the metric element.completed does not apply to ${CHECK_IN}, where it is linked.`,
    ]);
  });

  it('never warns about a currency, a right KPI or one that is not simulated', async () => {
    expect(await warnings(kpi('process.costPerCase', { unit: 'minutes' }), ['Process_CheckIn'])).toEqual([]);
    expect(await warnings(kpi('process.cycleTime.mean'), ['Process_CheckIn'])).toEqual([]);
    expect(await warnings(kpi('process.cycleTime.mean', { unit: 'x', source: 'manual' }), ['Task_Verify'])).toEqual([]);
    expect((await lintCatalog(await kpiHotelSimulated())).filter((w) => w.code === 'W-KPI-METRICA')).toEqual([]);
  });

  // #968: the app's board lists these without the lint of every model, and yields between models.
  it('are also given on their own, with a process that cannot be read, and the measurement ones pause per model', async () => {
    const document = await hotel(kpi('process.cycleTime.mean'), ['Task_Verify']);
    const broken = withProcesses(document, processesOf(document).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<broken' } } : p)), { repository: true });
    const { index } = await usageOfReadable(broken);
    expect(kpiWarnings(broken, index, 'en').map((w) => w.field)).toEqual(['metric']);
    let pauses = 0;
    const measured = { ...document, measurements: [{ formatVersion: 1 as const, type: 'kpi-observation' as const, id: K, measurements: [
      { process: CHECK_IN, element: 'Task_Verify', date: '2026-12-01', value: 1, source: 'manual' as const },
    ] }] };
    await measurementWarnings(measured, { pause: async () => { pauses++; } });
    expect(pauses).toBe(1);
  });
});
