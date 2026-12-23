/**
 * What a KPI is worth today and whether it meets its target (RM-05 §§ 4, 6, 7, 12): computed here
 * once, so the app, the CLI and the MCP server agree. Missing is never zero: a reading without a
 * value or a status says why. Nothing reads a clock (`today` is an argument) and nothing is added,
 * averaged or borrowed from another place. A KPI field that fails its validation counts as absent
 * (a broken `scenario` of a simulated KPI is `no-scenario`).
 * The values of a `simulated` KPI come from stored runs (`kpi-simulated.ts`).
 */
import { readableField, type CatalogObject } from './catalog.js';
import { isDate, type KPI_METRICS } from './catalog-values.js';
import { simulatedReader } from './kpi-simulated.js';
import { compareMeasurements, measurementLine, measurementPath, type Measurement } from './measurements.js';
import { processesOf, processIds } from './repository.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, type UsageIndex } from './usage.js';

export type KpiStatus = 'met' | 'near' | 'missed';

/** A process, or one element of it. */
export interface KpiPlace {
  readonly process: string;
  readonly element?: string;
}

export interface KpiValue {
  readonly value: number;
  readonly unit?: string;
  /** Measured: the calendar date. Simulated: `savedAt` as stored, or `null` when undated. */
  readonly date: string | null;
  readonly source: 'manual' | 'observed' | 'simulated';
  readonly origin?: string;
  readonly run?: { readonly id: string; readonly scenario: string };
}

export interface KpiReading {
  readonly kpi: string;
  /** Where the value was measured; `null`: the KPI as a whole. Without a value, the place asked about. */
  readonly place: KpiPlace | null;
  /** With `process` only: the place of that process the reading answers for. */
  readonly at?: KpiPlace;
  readonly value: KpiValue | null;
  readonly status: KpiStatus | null;
  /** Why there is no value, or no status (RM-05 § 6.4). */
  readonly reason?: string;
  readonly old: 'age' | 'model-changed' | 'scenario-changed' | null;
}

export interface KpiSeriesRequest {
  readonly kpi: string;
  readonly process?: string;
  readonly element?: string;
  readonly today: string;
}

export interface KpiSeries {
  /** The values up to `today` in the KPI's unit, oldest first: at most the newest 500. */
  readonly points: Measurement[];
  /** How many points older than those there are. */
  readonly older: number;
  /** How many values up to `today` are in another unit. */
  readonly otherUnit: number;
  /** The dates up to `today` whose entries differ. */
  readonly conflicts: string[];
  /** The entries dated after `today`. */
  readonly future: Measurement[];
  /**
   * Every distinct entry of the series, oldest first, with why it is left out of `points`; an entry
   * without `leftOut` is a point, or one of the `older` ones. A future entry is `future` only.
   */
  readonly entries: { readonly measurement: Measurement; readonly leftOut?: 'conflict' | 'other-unit' | 'future' }[];
  /** The measurement file is excluded (RM-05 § 9.1): the lists are empty, which says nothing about it. */
  readonly reason?: 'unreadable';
}

const POINTS = 500;

/** Days after which a measured value is old, by frequency (RM-05 § 7); the others never are. */
const MAX_AGE: ReadonlyMap<unknown, number> = new Map([
  ['continuous', 4], ['daily', 4], ['weekly', 14], ['monthly', 62], ['quarterly', 184], ['yearly', 731],
]);

/** The status of `value` against the target and tolerance of `kpi` (RM-05 § 6.1). */
export function kpiStatus(kpi: CatalogObject, value: number): { status: KpiStatus } | { reason: string } {
  if (!Number.isFinite(value)) return { reason: 'no-measurement' };
  const target = readableField(kpi, 'target') as number | undefined;
  const direction = readableField(kpi, 'direction');
  const tolerance = readableField(kpi, 'tolerance') as number | undefined;
  if (target === undefined) return { reason: 'no-target' };
  if (direction === undefined) return { reason: 'no-direction' };
  // 12 significant digits, so that 0.8 − 0.1 is 0.7.
  const round = (x: number): number => Number(x.toPrecision(12));
  const v = round(value);
  const above = (margin: number): boolean => v >= round(target - margin);
  const below = (margin: number): boolean => v <= round(target + margin);
  if (direction === 'target') {
    if (tolerance === undefined) return { reason: 'no-tolerance' };
    const within = (margin: number): boolean => above(margin) && below(margin);
    return { status: within(tolerance) ? 'met' : within(2 * tolerance) ? 'near' : 'missed' };
  }
  const holds = direction === 'higher' ? above : below;
  return { status: holds(0) ? 'met' : holds(tolerance ?? 0) ? 'near' : 'missed' };
}

function checkToday(today: string): void {
  // Anything else would compare as text and call every value future or current.
  if (!isDate(today)) throw new RangeError(`"today" must be a date (YYYY-MM-DD), not ${JSON.stringify(today)}.`);
}

/** The files `document` could not load, among them excluded measurement files (RM-05 § 9.1). */
const excluded = (document: ProjectDocument): ReadonlySet<string> => new Set(document.problems?.map((problem) => problem.file));

/** @internal */
export const placeKey = (process?: string, element?: string): string => JSON.stringify([process ?? null, element ?? null]);

/** The order of RM-05 § 4.5: the whole indicator, then by process and element. */
const comparePlaces = (a: KpiPlace, b: KpiPlace): number => compareMeasurements(a as unknown as Measurement, b as unknown as Measurement);

function placeOf({ process, element }: { readonly process?: string; readonly element?: string }): KpiPlace | null {
  return process === undefined ? null : { process, ...(element === undefined ? {} : { element }) };
}

const collator = new Intl.Collator('en', { sensitivity: 'base' });

/** @internal By name, then id: the order KPIs are listed in. */
export const compareKpis = (a: CatalogObject, b: CatalogObject): number => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

type ProcessRoots = ReadonlyMap<string | undefined, ReadonlySet<string>>;

/** @internal The `bpmn:process` ids of each process: a link on any of them is the process itself (RM-05 § 2.3). */
export const processRoots = (document: ProjectDocument): ProcessRoots =>
  new Map(processesOf(document).map((p) => [p.id, new Set(processIds(p.model.xml))]));

/** @internal The places `kpi` is linked from (only those of `process`, when given), by `placeKey`. */
export function linkedPlaces(kpi: CatalogObject, index: UsageIndex, roots: ProcessRoots, process?: string): Map<string, KpiPlace> {
  const key = catalogKey(kpi);
  const linked = new Map<string, KpiPlace>();
  for (const use of Object.hasOwn(index.uses, key) ? index.uses[key]! : []) {
    if (!('element' in use) || use.relation !== 'kpiRef' || use.process === undefined) continue;
    if (process !== undefined && use.process !== process) continue;
    const element = roots.get(use.process)?.has(use.element) === true ? undefined : use.element;
    linked.set(placeKey(use.process, element), placeOf({ process: use.process, ...(element === undefined ? {} : { element }) })!);
  }
  return linked;
}

/** The places the KPI `kpi` is linked from (`lila:kpiRef`), whether or not they have a value; `index` as in `kpiReadings`. */
export function kpiLinkedPlaces(document: ProjectDocument, index: UsageIndex, kpi: string): KpiPlace[] {
  const object = document.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
  return object === undefined ? [] : [...linkedPlaces(object, index, processRoots(document)).values()].sort(comparePlaces);
}

/**
 * The readings of every KPI (one per series, or one without a value), or with `process` those of
 * that process and its elements, one per place; by KPI name, then id, then place. `index` is
 * `usageIndex(document)` or the index of `usageOfReadable(document)`. `today` is `YYYY-MM-DD`; anything else throws a `RangeError`.
 */
export async function kpiReadings(
  document: ProjectDocument,
  index: UsageIndex,
  options: { readonly today: string; readonly process?: string | undefined; readonly kpi?: string | undefined },
): Promise<KpiReading[]> {
  const { today, process } = options;
  checkToday(today);
  const kpis = (document.catalog ?? [])
    .filter((object) => object.type === 'kpi' && (options.kpi === undefined || object.id === options.kpi))
    .sort(compareKpis);
  const files = new Map((document.measurements ?? []).map((file) => [file.id, file.measurements]));
  const roots = processRoots(document);

  const unloaded = excluded(document);

  const simulated = simulatedReader(document);

  const readings: KpiReading[] = [];
  for (const kpi of kpis) {
    const linked = linkedPlaces(kpi, index, roots, process);
    /** A reading without a value, about `place`. */
    const none = (place: KpiPlace | null, reason: string): KpiReading => ({
      kpi: kpi.id,
      place,
      ...(process !== undefined && place !== null ? { at: place } : {}),
      value: null,
      status: null,
      reason,
      old: null,
    });
    /** `reason` for each linked place; in the whole list, once when there is none. */
    const unread = (reason: string): void => {
      for (const place of [...linked.values()].sort(comparePlaces)) readings.push(none(place, reason));
      if (linked.size === 0 && process === undefined) readings.push(none(null, reason));
    };

    if (readableField(kpi, 'source') === 'simulated') {
      const metric = readableField(kpi, 'metric') as keyof typeof KPI_METRICS | undefined;
      if (metric === undefined) unread('no-metric');
      else if (linked.size === 0) unread(index.unreadable === undefined ? 'not-linked' : 'process-unreadable');
      else {
        for (const place of [...linked.values()].sort(comparePlaces)) {
          readings.push({ kpi: kpi.id, place, ...(process === undefined ? {} : { at: place }), ...(await simulated(kpi, metric, place)) });
        }
      }
      continue;
    }
    const measurements = files.get(kpi.id);
    if (measurements === undefined && unloaded.has(measurementPath(kpi.id))) {
      // The file says for which places it has values; unread, only the links are known.
      if (process === undefined) readings.push(none(null, 'unreadable'));
      else unread('unreadable');
      continue;
    }

    const series = new Map<string, Measurement[]>();
    for (const measurement of [...(measurements ?? [])].sort(compareMeasurements)) {
      const at = placeKey(measurement.process, measurement.element);
      const list = series.get(at);
      if (list === undefined) series.set(at, [measurement]);
      else list.push(measurement);
    }
    /** The reading of one series: its last value up to today. */
    const read = (entries: readonly Measurement[]): KpiReading => {
      const place = placeOf(entries[0]!);
      let end = entries.length;
      while (end > 0 && entries[end - 1]!.date > today) end--;
      if (end === 0) return none(place, 'no-measurement');
      const last = entries[end - 1]!;
      let start = end - 1;
      while (start > 0 && entries[start - 1]!.date === last.date) start--;
      if (new Set(entries.slice(start, end).map(measurementLine)).size > 1) return none(place, 'conflict');
      const { value, unit, date, source, origin } = last;
      const result = unit?.trim() === (readableField(kpi, 'unit') as string | undefined)?.trim() ? kpiStatus(kpi, value) : { reason: 'other-unit' };
      const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000;
      return {
        kpi: kpi.id,
        place,
        value: { value, ...(unit === undefined ? {} : { unit }), date, source, ...(origin === undefined ? {} : { origin }) },
        status: 'status' in result ? result.status : null,
        ...('reason' in result ? { reason: result.reason } : {}),
        old: days > (MAX_AGE.get(readableField(kpi, 'frequency')) ?? Infinity) ? 'age' : null,
      };
    };

    if (process === undefined) {
      if (series.size === 0) readings.push(none(null, 'no-measurement'));
      for (const entries of series.values()) readings.push(read(entries));
      continue;
    }
    const asked = new Map(linked);
    for (const [at, entries] of series) if (entries[0]!.process === process) asked.set(at, placeOf(entries[0]!)!);
    /** A series with a value up to today, or in conflict: one with only later values says nothing yet. */
    const dated = (entries: Measurement[] | undefined): Measurement[] | undefined =>
      entries !== undefined && entries[0]!.date <= today ? entries : undefined;
    for (const at of [...asked.values()].sort(comparePlaces)) {
      // Its own series, else the one of the whole indicator; never another place's (§ 4.5).
      const shown = shownPlace(at, (p) => dated(series.get(placeKey(p?.process, p?.element))) !== undefined);
      const entries = dated(series.get(placeKey(shown?.process, shown?.element)));
      const reading = entries === undefined ? none(at, 'no-measurement') : read(entries);
      // Without a value, the place is the one asked about.
      readings.push({ ...reading, ...(reading.value === null ? { place: at } : {}), at });
    }
  }
  return readings;
}

/** § 4.5: a place shows its own series when it has one, else the one of the whole indicator; with neither, itself. */
const shownPlace = (at: KpiPlace, has: (place: KpiPlace | null) => boolean): KpiPlace | null => (has(at) ? at : has(null) ? null : at);

/**
 * The series a reading of `process` or one of its elements was read from, which a reading without a
 * value does not say (its `place` is the place asked about). For a measured KPI.
 */
export function kpiSeriesPlace(document: ProjectDocument, request: KpiSeriesRequest & { readonly process: string }): KpiPlace | null {
  checkToday(request.today);
  const list = document.measurements?.find((candidate) => candidate.id === request.kpi)?.measurements ?? [];
  return shownPlace(placeOf(request)!, (place) => list.some((m) => m.date <= request.today && placeKey(m.process, m.element) === placeKey(place?.process, place?.element)));
}

/** The values of one series of a KPI, for its line and its table (RM-05 § 6.3): exactly that place. */
export function kpiSeries(document: ProjectDocument, request: KpiSeriesRequest): KpiSeries {
  const { kpi, process, element, today } = request;
  checkToday(today);
  const series: KpiSeries = { points: [], older: 0, otherUnit: 0, conflicts: [], future: [], entries: [] };
  const file = document.measurements?.find((candidate) => candidate.id === kpi);
  if (file === undefined) return excluded(document).has(measurementPath(kpi)) ? { ...series, reason: 'unreadable' } : series;
  const object = document.catalog?.find((candidate) => candidate.type === 'kpi' && candidate.id === kpi);
  const unit = object === undefined ? undefined : (readableField(object, 'unit') as string | undefined)?.trim();

  /** The distinct entries of each date: identical ones count once (§ 4.1). */
  const dates = new Map<string, Map<string, Measurement>>();
  for (const measurement of file.measurements.filter((m) => m.process === process && m.element === element).sort(compareMeasurements)) {
    let entries = dates.get(measurement.date);
    if (entries === undefined) dates.set(measurement.date, (entries = new Map()));
    entries.set(measurementLine(measurement), measurement);
  }
  const points: Measurement[] = [];
  let otherUnit = 0;
  for (const [date, entries] of dates) {
    const [first] = entries.values() as IterableIterator<Measurement>;
    const leftOut = date > today ? 'future' : entries.size > 1 ? 'conflict' : first!.unit?.trim() !== unit ? 'other-unit' : undefined;
    for (const measurement of entries.values()) series.entries.push({ measurement, ...(leftOut === undefined ? {} : { leftOut }) });
    if (leftOut === 'future') for (const entry of entries.values()) series.future.push(entry);
    else if (leftOut === 'conflict') series.conflicts.push(date);
    else if (leftOut === 'other-unit') otherUnit++;
    else points.push(first!);
  }
  return { ...series, points: points.slice(-POINTS), older: Math.max(0, points.length - POINTS), otherUnit };
}
