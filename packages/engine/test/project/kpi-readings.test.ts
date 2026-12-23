/**
 * KPI status, readings and series (#961, RM-05 §§ 4, 6, 7, 12). The values of simulated KPIs:
 * `kpi-simulated.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
  decodeLila,
  decodeLilaArchive,
  kpiLinkedPlaces,
  kpiReadings,
  kpiSeries,
  kpiSeriesPlace,
  kpiStatus,
  usageIndex,
  type CatalogObject,
  type Measurement,
  type ProjectDocument,
  type UsageIndex,
} from '../../src/project/index.js';
import { CHECK_IN_COST_SIMULATED, CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, GUEST_SATISFACTION, KPI_OBJECTS } from './fixtures/kpi-hotel.js';
import { CHECK_IN, hotelWith, TIME, TIME_ENTRY } from './fixtures/measurements-hotel.js';

const TODAY = '2026-12-22';
const hotel = async (): Promise<ProjectDocument> => decodeLila(await hotelWith({ [TIME_ENTRY]: TIME }));

const kpi = (fields: Record<string, unknown> = {}, id = 'k', name = id): CatalogObject => ({ type: 'kpi', id, name, revision: 1, ...fields });
const plain = { unit: 'min', target: 4, tolerance: 1, direction: 'lower' };
const at = (date: string, value: number, more: Partial<Measurement> = {}): Measurement => ({ date, value, unit: 'min', source: 'manual', ...more });
const EMPTY: UsageIndex = { uses: {}, unresolved: [], poolLinks: [], duplicateProcessIds: [] };
/** A document of one KPI `k` and its measurements. */
const doc = (measurements: readonly Measurement[], object: CatalogObject = kpi(plain)): ProjectDocument => ({
  version: 1,
  id: 'x',
  name: 'x',
  model: { id: 'm', name: 'm', xml: '', revision: 1 },
  scenarios: {},
  scenarioRevisions: {},
  runs: [],
  catalog: [object],
  measurements: [{ formatVersion: 1, type: 'kpi-observation', id: object.id, measurements }],
});
const one = async (document: ProjectDocument, today = TODAY) => (await kpiReadings(document, EMPTY, { today }))[0]!;

/** RM-05 § 6.2: direction, target, tolerance, value, status or reason. */
const _ = undefined;
const TABLE: readonly (readonly [string | undefined, number | undefined, number | undefined, number | undefined, string])[] = [
  ['lower', 4, 1, 3.8, 'met'],
  ['lower', 4, 1, 4, 'met'],
  ['lower', 4, 1, 4.6, 'near'],
  ['lower', 4, 1, 5, 'near'],
  ['lower', 4, 1, 5.1, 'missed'],
  ['lower', 4, _, 4.6, 'missed'],
  ['lower', 0, 2, 0, 'met'],
  ['lower', 0, 2, 2, 'near'],
  ['higher', 95, 5, 92, 'near'],
  ['higher', 95, 5, 0, 'missed'],
  ['higher', 95, 5, _, 'no-measurement'],
  ['higher', 0.8, 0.1, 0.7, 'near'],
  ['higher', -5, 1, -3, 'met'],
  ['higher', -5, 1, -5.5, 'near'],
  ['higher', -5, 1, -7, 'missed'],
  ['target', 21, 1, 21.5, 'met'],
  ['target', 21, 1, 19, 'near'],
  ['target', 21, 1, 24, 'missed'],
  ['target', 21, 0, 21.1, 'missed'],
  ['target', 21, _, 21, 'no-tolerance'],
  ['target', 10000, 0.01, 10000.01, 'met'],
  ['target', 10000, 0.01, 9999.98, 'near'],
  ['higher', _, 1, 5, 'no-target'],
  [_, 4, 1, 5, 'no-direction'],
];

describe('kpiStatus', () => {
  it.each(TABLE)('%s, target %s, tolerance %s, value %s: %s', async (direction, target, tolerance, value, expected) => {
    const reading = await one(doc(value === undefined ? [] : [at(TODAY, value)], kpi({ unit: 'min', direction, target, tolerance })));
    expect(reading.status ?? reading.reason).toBe(expected);
    if (value !== undefined) {
      const result = kpiStatus(kpi({ direction, target, tolerance }), value);
      expect('status' in result ? result.status : result.reason).toBe(expected);
    }
  });

  it.each([
    // [direction, target, tolerance, value, status]: the exact limits, in binary that misses them.
    ['lower', 0.3, 0, 0.1 + 0.2, 'met'],
    ['higher', 0.1 + 0.2, 0, 0.3, 'met'],
    ['lower', 0.1, 0.2, 0.3, 'near'],
    ['lower', 0.1, 0.2, 0.3000001, 'missed'],
    ['higher', 0.4, 0.1, 0.3, 'near'],
    ['higher', 0.4, 0.1, 0.2999999, 'missed'],
    ['target', 0.2, 0.1, 0.1, 'met'],
    ['target', 0.2, 0.1, 0.1 + 0.2, 'met'],
    ['target', 0.3, 0.1, 0.1, 'near'],
    ['target', 0.3, 0.1, 0.5, 'near'],
    ['target', 0.3, 0.1, 0.5000001, 'missed'],
    ['target', 0.3, 0.1, 0.0999999, 'missed'],
    ['target', 21, 0, 21, 'met'],
  ])('%s %s ± %s, %s: %s', (direction, target, tolerance, value, status) => {
    expect(kpiStatus(kpi({ direction, target, tolerance }), value as number)).toEqual({ status });
  });

  it('counts a field that fails its validation as absent', async () => {
    const cases: readonly [Record<string, unknown>, string | null, string | undefined][] = [
      [{ target: '4' }, null, 'no-target'],
      [{ direction: 'up' }, null, 'no-direction'],
      [{ tolerance: -1 }, 'missed', undefined],
      [{ unit: '   ' }, null, 'other-unit'],
    ];
    for (const [fields, status, reason] of cases) {
      const reading = await one(doc([at(TODAY, 4.5)], kpi({ ...plain, ...fields })));
      expect([reading.status, reading.reason]).toEqual([status, reason]);
      if (reason !== 'other-unit') expect(kpiStatus(kpi({ ...plain, ...fields }), 4.5)).toEqual(status === null ? { reason } : { status });
    }
    // With no unit on either side they are the same unit.
    expect((await one(doc([{ date: TODAY, value: 5, source: 'manual' }], kpi({ ...plain, unit: '   ' })))).status).toBe('near');
    expect((await one(doc([], kpi({ source: 'simulated', metric: 'process.nonsense' })))).reason).toBe('no-metric');
    expect((await one(doc([at(TODAY, 1)], kpi({ ...plain, source: 'api' })))).status).toBe('met');
  });
});

describe('the fixture of #959', () => {
  it('gives two series of check-in time and no value to guest satisfaction, by KPI name', async () => {
    const document = await hotel();
    const readings = await kpiReadings(document, await usageIndex(document), { today: TODAY });
    expect(readings.map((r) => [r.kpi, r.place?.element, r.value?.value ?? null, r.status ?? r.reason])).toEqual([
      [CHECK_IN_TIME, undefined, 4.6, 'near'],
      [CHECK_IN_TIME, 'Task_Verify', 1.5, 'met'],
      [CHECK_IN_TIME_SIMULATED, undefined, null, 'no-scenario'],
      [CHECK_IN_COST_SIMULATED, undefined, null, 'scenario-not-chosen'],
      [GUEST_SATISFACTION, undefined, null, 'no-measurement'],
    ]);
    expect(readings[0]).toEqual({
      kpi: CHECK_IN_TIME,
      place: null,
      value: { value: 4.6, unit: 'min', date: '2026-11-30', source: 'observed', origin: 'Front desk log' },
      status: 'near',
      old: null,
    });
    expect(readings[1]).toMatchObject({ place: { process: CHECK_IN, element: 'Task_Verify' }, value: { source: 'manual' } });
    expect(await kpiReadings(document, await usageIndex(document), { today: TODAY })).toEqual(readings);
  });

  it('answers for each linked place of a process', async () => {
    const document = await hotel();
    const readings = await kpiReadings(document, await usageIndex(document), { today: TODAY, process: CHECK_IN });
    const process = { process: CHECK_IN };
    const verify = { process: CHECK_IN, element: 'Task_Verify' };
    expect(readings.map((r) => [r.kpi, r.at, r.place, r.value?.value ?? null, r.status ?? r.reason])).toEqual([
      [CHECK_IN_TIME, process, null, 4.6, 'near'],
      [CHECK_IN_TIME, verify, verify, 1.5, 'met'],
      [CHECK_IN_TIME_SIMULATED, process, process, null, 'no-scenario'],
      [CHECK_IN_COST_SIMULATED, process, process, null, 'scenario-not-chosen'],
    ]);
    expect(await kpiReadings(document, await usageIndex(document), { today: TODAY, process: CHECK_IN, kpi: CHECK_IN_TIME })).toEqual(readings.slice(0, 2));
  });

  it('shows the whole indicator, or nothing, never another element', async () => {
    const document = decodeLila(await hotelWith({ [TIME_ENTRY]: TIME.replace('"Task_Verify"', '"Task_Other"') }));
    const index = await usageIndex(document);
    const readings = await kpiReadings(document, index, { today: TODAY, process: CHECK_IN, kpi: CHECK_IN_TIME });
    expect(readings.map((r) => [r.at?.element, r.place?.element, r.value?.value])).toEqual([
      [undefined, undefined, 4.6],
      ['Task_Other', 'Task_Other', 1.5],
      ['Task_Verify', undefined, 4.6],
    ]);
    const unmeasured = await kpiReadings({ ...document, measurements: [] }, index, { today: TODAY, process: CHECK_IN, kpi: CHECK_IN_TIME });
    expect(unmeasured.map((r) => [r.place, r.value, r.reason])).toEqual(unmeasured.map((r) => [r.at, null, 'no-measurement']));
    expect(unmeasured).toHaveLength(2);
  });

  it('falls back to the whole indicator when a place has only later values', async () => {
    const later = TIME.replace('"element":"Task_Verify","date":"2026-11-30"', '"element":"Task_Verify","date":"2027-11-30"');
    const document = decodeLila(await hotelWith({ [TIME_ENTRY]: later }));
    const index = await usageIndex(document);
    const verify = { process: CHECK_IN, element: 'Task_Verify' };
    const card = async (changed: ProjectDocument) =>
      (await kpiReadings(changed, index, { today: TODAY, process: CHECK_IN, kpi: CHECK_IN_TIME })).find((r) => r.at!.element === 'Task_Verify')!;
    expect(await card(document)).toMatchObject({ at: verify, place: null, value: { value: 4.6 }, status: 'near' });
    // With nothing up to today anywhere, there is no value, and the place is the one asked about.
    const none = await card({ ...document, measurements: document.measurements!.map((f) => ({ ...f, measurements: f.measurements.map((m) => ({ ...m, date: '2027-11-30' })) })) });
    expect(none).toMatchObject({ at: verify, place: verify, value: null, reason: 'no-measurement' });
    // The same for a conflict in the whole indicator.
    const whole = { date: '2026-12-01', source: 'manual' as const, unit: 'min' };
    const conflict = await card({ ...document, measurements: [{ formatVersion: 1, type: 'kpi-observation', id: CHECK_IN_TIME, measurements: [{ ...whole, value: 1 }, { ...whole, value: 2 }] }] });
    expect(conflict).toMatchObject({ at: verify, place: verify, value: null, reason: 'conflict' });
  });

  it('says that an excluded file cannot be read', async () => {
    const { document } = decodeLilaArchive(await hotelWith({ [TIME_ENTRY]: '{not json' }));
    const index = await usageIndex(document);
    const all = await kpiReadings(document, index, { today: TODAY, kpi: CHECK_IN_TIME });
    expect(all.map((r) => [r.place, r.value, r.status, r.reason])).toEqual([[null, null, null, 'unreadable']]);
    const process = await kpiReadings(document, index, { today: TODAY, kpi: CHECK_IN_TIME, process: CHECK_IN });
    expect(process.map((r) => [r.at?.element, r.reason])).toEqual([[undefined, 'unreadable'], ['Task_Verify', 'unreadable']]);
    expect(kpiSeries(document, { kpi: CHECK_IN_TIME, today: TODAY }).reason).toBe('unreadable');
    expect(kpiSeries(document, { kpi: GUEST_SATISFACTION, today: TODAY }).reason).toBeUndefined();
  });

  it('gives a simulated KPI that nothing links one reading, and none in a process', async () => {
    const document = await hotel();
    const readings = await kpiReadings(document, EMPTY, { today: TODAY, kpi: CHECK_IN_TIME_SIMULATED });
    expect(readings.map((r) => [r.place, r.reason])).toEqual([[null, 'not-linked']]);
    expect(await kpiReadings(document, EMPTY, { today: TODAY, kpi: CHECK_IN_TIME_SIMULATED, process: CHECK_IN })).toEqual([]);
    expect(KPI_OBJECTS).toHaveLength(4);
  });
});

describe('the last value', () => {
  it('is never one dated after today', async () => {
    const measurements = [at('2026-12-23', 9), at(TODAY, 3)];
    expect((await one(doc(measurements))).value!.value).toBe(3);
    expect(kpiSeries(doc(measurements), { kpi: 'k', today: TODAY }).future).toEqual([measurements[0]]);
    expect((await one(doc([measurements[0]!]))).reason).toBe('no-measurement');
    expect((await one(doc(measurements), '2026-12-23')).value!.value).toBe(9);
  });

  it('is no value when the newest date is in conflict, and one when its entries are equal', async () => {
    const reading = await one(doc([at('2026-11-30', 3), at(TODAY, 5), at(TODAY, 6)]));
    expect([reading.value, reading.status, reading.reason, reading.old]).toEqual([null, null, 'conflict', null]);
    expect((await one(doc([at(TODAY, 5), at(TODAY, 5)]))).value!.value).toBe(5);
    expect((await one(doc([at('2026-11-30', 3), at('2026-11-30', 4), at(TODAY, 5)]))).value!.value).toBe(5);
  });

  it('is shown in its own unit without a status', async () => {
    const reading = await one(doc([at('2026-11-30', 3), at(TODAY, 4, { unit: 'mins' })]));
    expect(reading).toMatchObject({ value: { value: 4, unit: 'mins' }, status: null, reason: 'other-unit' });
    expect((await one(doc([at(TODAY, 4, { unit: ' min ' })]))).status).toBe('met');
  });

  it('refuses a today that is not a date', async () => {
    for (const today of ['', '2026-2-1', '2027-02-29', '2026-12-22T00:00:00Z']) {
      await expect(one(doc([at(TODAY, 1)]), today)).rejects.toThrow(RangeError);
      expect(() => kpiSeries(doc([]), { kpi: 'k', today })).toThrow(RangeError);
    }
  });
});

describe('old by age', () => {
  const old = async (frequency: string | undefined, date: string, today: string) => (await one(doc([at(date, 4)], kpi({ ...plain, frequency })), today)).old;

  it.each([
    ['continuous', '2026-12-18', '2026-12-22', '2026-12-23'],
    ['daily', '2026-12-18', '2026-12-22', '2026-12-23'],
    ['daily', '2028-02-27', '2028-03-02', '2028-03-03'], // a leap day
    ['weekly', '2026-12-18', '2027-01-01', '2027-01-02'],
    ['monthly', '2026-11-30', '2027-01-31', '2027-02-01'],
    ['monthly', '2026-10-31', '2027-01-01', '2027-01-02'],
    ['quarterly', '2026-09-30', '2027-04-02', '2027-04-03'],
    ['yearly', '2026-12-31', '2028-12-31', '2029-01-01'],
  ])('%s from %s: current on %s, old on %s', async (frequency, date, current, after) => {
    expect(await old(frequency, date, current)).toBeNull();
    expect(await old(frequency, date, after)).toBe('age');
  });

  it('is never without an expected next value, and leaves the status', async () => {
    for (const frequency of ['per-event', 'ad-hoc', undefined, 'hourly', 'constructor']) expect(await old(frequency, '1900-01-01', TODAY)).toBeNull();
    const reading = await one(doc([at('2026-11-30', 4.6)], kpi({ ...plain, frequency: 'monthly' })), '2027-02-01');
    expect([reading.status, reading.old]).toEqual(['near', 'age']);
  });
});

describe('kpiSeries', () => {
  const day = (n: number): string => new Date(Date.UTC(2020, 0, 1 + n)).toISOString().slice(0, 10);

  it('gives one place: its newest 500 values and what was left out', () => {
    const measurements = [
      ...Array.from({ length: 502 }, (_, n) => at(day(501 - n), 501 - n)),
      at(day(600), 1),
      at(day(600), 2),
      at(day(601), 1, { unit: 'h' }),
      at(day(602), 1),
      at(day(602), 1),
      at('2027-01-01', 1),
      at('2027-01-01', 2),
      at(day(1), 77, { process: 'p' }),
    ];
    const series = kpiSeries(doc(measurements), { kpi: 'k', today: TODAY });
    expect(series.points).toHaveLength(500);
    expect([series.points[0]!.value, series.points.at(-1)!.date, series.older, series.otherUnit, series.conflicts]).toEqual([3, day(602), 3, 1, [day(600)]]);
    expect(series.future.map((m) => m.value)).toEqual([1, 2]);
    expect(kpiSeries(doc(measurements), { kpi: 'k', today: TODAY, process: 'p' }).points.map((m) => m.value)).toEqual([77]);
    expect(kpiSeries(doc(measurements), { kpi: 'k', today: TODAY, process: 'p', element: 'e' }).points).toEqual([]);
  });

  it('lists every distinct entry once, with why it is not on the line, as the counts do', () => {
    const measurements = [
      at('2026-11-01', 1), at('2026-11-01', 1), at('2026-11-02', 2, { unit: 'h' }), at('2026-11-03', 3), at('2026-11-03', 4, { unit: 'h' }),
      at('2027-01-01', 5, { unit: 'h' }), at('2027-01-02', 6), at('2027-01-02', 7),
    ];
    const series = kpiSeries(doc(measurements), { kpi: 'k', today: TODAY });
    expect(series.entries.map((e) => [e.measurement.value, e.leftOut])).toEqual([
      [1, undefined], [2, 'other-unit'], [3, 'conflict'], [4, 'conflict'], [5, 'future'], [6, 'future'], [7, 'future'],
    ]);
    expect([series.points.length, series.otherUnit, series.conflicts, series.future.length]).toEqual([1, 1, ['2026-11-03'], 3]);
    // A unit of the KPI that does not validate is no unit, for the marks as for the line.
    for (const unit of ['', '   ']) {
      const blank = kpiSeries(doc([at('2026-11-01', 1, { unit: undefined }), at('2026-11-02', 2)], kpi({ ...plain, unit })), { kpi: 'k', today: TODAY });
      expect(blank.entries.map((e) => e.leftOut)).toEqual([undefined, 'other-unit']);
    }
  });

  it('says which series a place of a process shows, as its reading takes it', () => {
    const shown = (measurements: Parameters<typeof doc>[0]) => kpiSeriesPlace(doc(measurements), { kpi: 'k', today: TODAY, process: 'p', element: 'e' });
    const own = { process: 'p', element: 'e' };
    expect(shown([at(TODAY, 1), at(TODAY, 2, own), at(TODAY, 3, own)])).toEqual(own);
    expect(shown([at(TODAY, 1), at('2027-01-01', 2, own)])).toBeNull();
    expect(shown([at(TODAY, 1), at(TODAY, 2, { process: 'p' })])).toBeNull();
    expect(shown([at('2027-01-01', 1)])).toEqual(own);
    expect(shown([])).toEqual(own);
  });

  it('gives one point for one value, of the whole indicator or of an element', async () => {
    const document = await hotel();
    expect(kpiSeries(document, { kpi: CHECK_IN_TIME, today: TODAY }).points.map((m) => m.value)).toEqual([5.2, 4.6]);
    const element = kpiSeries(document, { kpi: CHECK_IN_TIME, process: CHECK_IN, element: 'Task_Verify', today: TODAY });
    expect(element).toMatchObject({ points: [{ value: 1.5 }], older: 0, otherUnit: 0, conflicts: [], future: [] });
  });
});

describe('ids and references that are unusual', () => {
  it('lists places named like members of Object, and ones that are not there', async () => {
    const names = ['__proto__', 'constructor', 'toString'];
    const document = doc(
      names.map((name, n) => at(TODAY, n, { process: 'constructor', element: name })),
      kpi(plain, 'constructor'),
    );
    const index: UsageIndex = { ...EMPTY, uses: { 'kpi/constructor': [{ process: 'gone', slug: 'gone', element: 'toString', relation: 'kpiRef' }] } };
    expect((await kpiReadings(document, index, { today: TODAY, process: 'constructor' })).map((r) => [r.at!.element, r.value!.value])).toEqual([
      ['__proto__', 0],
      ['constructor', 1],
      ['toString', 2],
    ]);
    expect((await kpiReadings(document, index, { today: TODAY, process: 'gone' })).map((r) => r.reason)).toEqual(['no-measurement']);
    expect((await kpiReadings(document, EMPTY, { today: TODAY })).map((r) => r.place!.element)).toEqual(names);
    expect(await kpiReadings(document, EMPTY, { today: TODAY, process: 'toString' })).toEqual([]);
  });

  it('orders by name, then id', async () => {
    const catalog = [kpi({}, 'z', 'alpha'), kpi({}, 'b', 'Beta'), kpi({}, 'a', 'beta'), { type: 'role', id: 'r', name: 'r', revision: 1 }];
    const readings = await kpiReadings({ ...doc([]), catalog, measurements: [] }, EMPTY, { today: TODAY });
    expect(readings.map((r) => r.kpi)).toEqual(['z', 'a', 'b']);
  });
});

describe('the places a KPI is linked from', () => {
  it('has them with or without a value: the process itself, then its elements; none for another KPI', async () => {
    const document = decodeLila(await hotelWith({}));
    const index = await usageIndex(document);
    expect(kpiLinkedPlaces(document, index, CHECK_IN_TIME)).toEqual([{ process: CHECK_IN }, { process: CHECK_IN, element: 'Task_Verify' }]);
    expect(kpiLinkedPlaces(document, index, GUEST_SATISFACTION)).toEqual([]);
    expect(kpiLinkedPlaces(document, index, 'toString')).toEqual([]);
  });
});

/** 20,000 measurements in 100 KPIs (RM-05 § 13); the number is printed for the PR. */
describe('budget', () => {
  it('reads the repository far under a second', async () => {
    const ids = Array.from({ length: 100 }, (_, n) => `kpi-${n}`);
    const document: ProjectDocument = {
      ...doc([]),
      catalog: ids.map((id) => kpi({ ...plain, frequency: 'monthly' }, id)),
      measurements: ids.map((id) => ({
        formatVersion: 1,
        type: 'kpi-observation',
        id,
        measurements: Array.from({ length: 200 }, (_, n) => at(new Date(Date.UTC(2020, 0, 1 + n)).toISOString().slice(0, 10), n, { process: 'p', element: `e${n % 4}` })),
      })),
    };
    const times: number[] = [];
    for (let n = 0; n < 7; n++) {
      const start = performance.now();
      expect(await kpiReadings(document, EMPTY, { today: TODAY })).toHaveLength(400);
      times.push(performance.now() - start);
    }
    const median = times.sort((a, b) => a - b)[3]!;
    console.info(`kpiReadings, 20,000 measurements: median ${median.toFixed(1)} ms`);
    // A wide bound: a loaded runner must not fail it.
    expect(median).toBeLessThan(1000);
  });
});
