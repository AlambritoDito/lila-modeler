/**
 * The values of a catalog cell that need nothing else of the engine. The package entry exports the
 * cell parser (`catalog-cells.ts`), which the simulation worker bundles: this module imports
 * nothing, so that the parser brings neither the catalog operations nor the message catalogs.
 */

/** The tokens of a control's three enum fields (RM-03 § 4.6): what a write accepts and MCP declares. */
export const CONTROL_TOKENS = {
  kind: ['preventive', 'detective', 'corrective'],
  method: ['manual', 'semi-automated', 'automated'],
  frequency: ['continuous', 'per-event', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'ad-hoc'],
} as const;

/**
 * The results a `simulated` KPI can read, with the dimension of each, which says the units its value
 * may be shown in (RM-05 § 5.1). `rate` is cases per hour.
 */
export const KPI_METRICS = {
  'process.cycleTime.mean': 'time',
  'process.cycleTime.p50': 'time',
  'process.cycleTime.p90': 'time',
  'process.cycleTime.p95': 'time',
  'process.cycleTime.max': 'time',
  'process.waitTime.mean': 'time',
  'process.waitTime.p50': 'time',
  'process.waitTime.p90': 'time',
  'process.waitTime.p95': 'time',
  'process.waitTime.max': 'time',
  'process.completed': 'count',
  'process.throughputPerHour': 'rate',
  'process.costPerCase': 'money',
  'process.totalCost': 'money',
  'process.withinServiceLevel': 'fraction',
  'element.completed': 'count',
  'element.processing.mean': 'time',
  'element.processing.max': 'time',
  'element.resourceWait.mean': 'time',
  'element.resourceWait.max': 'time',
  'element.offHoursWait.mean': 'time',
  'element.offHoursWait.max': 'time',
  'element.queueLength.mean': 'count',
  'element.queueLength.max': 'count',
  'element.fixedCostTotal': 'money',
} as const;

/** The tokens of a KPI's enum fields (RM-03 § 4.7, RM-05 § 3). */
export const KPI_TOKENS = {
  direction: ['higher', 'lower', 'target'],
  frequency: CONTROL_TOKENS.frequency,
  source: ['manual', 'simulated', 'observed'],
  metric: Object.keys(KPI_METRICS) as [keyof typeof KPI_METRICS, ...(keyof typeof KPI_METRICS)[]],
} as const;

/** What each unit of time holds, in seconds; `d` is 24 hours (RM-05 § 5.1). */
export const TIME_UNITS: ReadonlyMap<string, number> = new Map([['s', 1], ['min', 60], ['h', 3600], ['d', 86_400]]);

/**
 * How a result of `metric` reads in `unit` (RM-05 § 5.1): the conversion from what the engine
 * reports (seconds, a fraction, the run's `currency`), or `undefined` when `unit` does not fit.
 */
export function kpiUnitConversion(
  metric: keyof typeof KPI_METRICS,
  unit: string | undefined,
  currency?: unknown,
): ((value: number) => number) | undefined {
  const dimension = KPI_METRICS[metric];
  const given = unit?.trim();
  if (dimension === 'time') {
    const seconds = given === undefined ? undefined : TIME_UNITS.get(given);
    return seconds === undefined ? undefined : (value) => value / seconds;
  }
  if (dimension === 'fraction') return given === '%' ? (value) => value * 100 : undefined;
  if (dimension === 'money' && (given === undefined || given !== currency)) return undefined;
  return (value) => value;
}

/** A calendar date as `YYYY-MM-DD`: `2026-02-30` is not one. */
export function isDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export type IdListCell =
  | { readonly ids: string[] }
  | { readonly refusal: 'invalid' | 'duplicate-reference'; readonly detail: string };

/**
 * Reads a list-of-ids cell (RM-03 § 10): one starting with `[` is a JSON array of strings; any other
 * is split on `;`, each part trimmed and empty parts dropped. A repeated id is refused, never
 * deduplicated.
 */
export function parseIdListCell(text: string): IdListCell {
  let ids: string[];
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { refusal: 'invalid', detail: trimmed };
    }
    if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string' || id.trim() === '')) return { refusal: 'invalid', detail: trimmed };
    ids = parsed as string[];
  } else {
    ids = trimmed.split(';').map((part) => part.trim()).filter((part) => part !== '');
  }
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) return { refusal: 'duplicate-reference', detail: id };
    seen.add(id);
  }
  return { ids };
}
