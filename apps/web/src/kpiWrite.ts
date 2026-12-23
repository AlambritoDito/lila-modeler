/**
 * The writes of the KPI detail (#970, RM-05 § 4.1, § 4.3, § 4.4): record a value, delete values and
 * relabel a unit; and of the import of a sheet (#971, § 8.2). The rules are the engine's; what is here is the one of every dialog that writes
 * (#1045): it writes only on what it showed. The project can change behind the dialog, so each
 * attempt compares what is stored with what was seen; if it is not the same, it changes nothing and
 * says what there is now.
 */
import {
  applyMeasurementImport, deleteMeasurements, MeasurementError, planMeasurementImport, readableField, recordMeasurements, relabelMeasurements,
  type KpiPlace, type Measurement, type MeasurementInput, type MeasurementPlan, type MeasurementProblem, type MeasurementResult, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { mismoContenido } from './confirmacion';

/**
 * A value to record. `opened`, in every statement, is which opened document it was read from: a copy
 * of a project has its id, so the id does not say it.
 *
 * On which KPI, in which unit, over which stored entries.
 */
export interface RecordStatement {
  readonly opened: number;
  readonly kpi: string;
  /** The unit of the KPI the number was typed under. */
  readonly unit: string | undefined;
  readonly input: MeasurementInput;
  /** Every entry stored for that place and date that was shown as going to be replaced; empty for a new value. */
  readonly stored: readonly Measurement[];
}

/** The values to delete: one place and date, or with `key` `'all'` every value of the KPI. */
export interface DeleteStatement {
  readonly opened: number;
  readonly kpi: string;
  readonly key: { readonly place: KpiPlace | null; readonly date: string } | 'all';
  readonly stored: readonly Measurement[];
}

/** A unit text to change; `null` is no unit. */
export interface RelabelStatement {
  readonly opened: number;
  readonly kpi: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly stored: readonly Measurement[];
}

/** A file is being read or written: nothing was tried. */
export interface Busy { readonly state: 'busy' }
export interface Refused { readonly state: 'refused'; readonly problem: MeasurementProblem }
/** What it was about is not there any more (`project`: another one was opened). */
export interface Gone { readonly state: 'gone'; readonly project: boolean }
export interface Done { readonly state: 'done'; readonly document: ProjectDocument }

export type RecordAttempt =
  | (Done & { readonly entry: Measurement })
  | { readonly state: 'unchanged' }
  /** `says.stored` is what is stored now, `discarded` what of it goes and `entry` what would be written. */
  | { readonly state: 'asked'; readonly says: RecordStatement; readonly discarded: readonly Measurement[]; readonly entry: Measurement }
  | Refused | Gone;
export type DeleteAttempt = Done | { readonly state: 'asked'; readonly says: DeleteStatement } | Refused | Gone;
export type RelabelAttempt = Done | { readonly state: 'asked'; readonly says: RelabelStatement } | Refused | Gone;

const samePlace = (m: Measurement, place: KpiPlace | null): boolean => m.process === place?.process && m.element === place?.element;
/** Identical entries count once (RM-05 § 4.1). */
const distinct = (list: readonly Measurement[]): readonly Measurement[] => [...new Map(list.map((m) => [JSON.stringify(m), m])).values()];
const unitText = (unit: unknown): string | null => (typeof unit === 'string' ? unit.trim() : null);

const measured = (document: ProjectDocument, kpi: string): readonly Measurement[] => document.measurements?.find((f) => f.id === kpi)?.measurements ?? [];

/** The entries stored for `place` and `date`. */
export const entriesAt = (document: ProjectDocument, kpi: string, place: KpiPlace | null, date: string): readonly Measurement[] =>
  distinct(measured(document, kpi).filter((m) => m.date === date && samePlace(m, place)));

const kpiUnit = (document: ProjectDocument, kpi: string): string | undefined | null => {
  const object = document.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
  return object === undefined ? null : readableField(object, 'unit') as string | undefined;
};

/** The units of the values of `kpi` that are not its own, each with its values. */
export function otherUnits(document: ProjectDocument, kpi: string): readonly { readonly unit: string | null; readonly stored: readonly Measurement[] }[] {
  const own = kpiUnit(document, kpi);
  if (own === null) return [];
  const groups = new Map<string | null, Measurement[]>();
  for (const m of measured(document, kpi)) {
    const unit = unitText(m.unit);
    if (unit !== unitText(own)) groups.set(unit, [...(groups.get(unit) ?? []), m]);
  }
  return [...groups].map(([unit, stored]) => ({ unit, stored }));
}

/** `write()`, or why the engine refused it. */
function refusable(write: () => MeasurementResult): MeasurementResult | Refused {
  try { return write(); } catch (e) {
    if (e instanceof MeasurementError) return { state: 'refused', problem: e.problem };
    throw e;
  }
}

/** Records what `seen` says. A stored value it does not show is never replaced: it is asked about. */
export function attemptRecord(document: ProjectDocument, opened: number, seen: RecordStatement): RecordAttempt {
  if (opened !== seen.opened) return { state: 'gone', project: true };
  const unit = kpiUnit(document, seen.kpi);
  if (unit !== null && unitText(unit) !== unitText(seen.unit)) {
    return { state: 'refused', problem: { reason: 'unit-mismatch', kpi: seen.kpi, unit: seen.unit, expected: unit } };
  }
  const result = refusable(() => recordMeasurements(document, seen.kpi, [seen.input], { replace: true }));
  if ('state' in result) return result;
  if (!result.changed) return { state: 'unchanged' };
  const entry = (result.added[0] ?? result.replaced[0])!;
  const place = entry.process === undefined ? null : { process: entry.process, ...(entry.element === undefined ? {} : { element: entry.element }) };
  const stored = entriesAt(document, seen.kpi, place, entry.date);
  if (!mismoContenido(stored, seen.stored)) return { state: 'asked', says: { ...seen, stored }, discarded: result.discarded, entry };
  return { state: 'done', document: result.document, entry };
}

export function attemptDeleteValues(document: ProjectDocument, opened: number, seen: DeleteStatement): DeleteAttempt {
  if (opened !== seen.opened) return { state: 'gone', project: true };
  const { key } = seen;
  const result = refusable(() => deleteMeasurements(document, seen.kpi, key === 'all' ? 'all' : [{ ...key.place, date: key.date }]));
  if ('state' in result) return result.problem.reason === 'not-found' ? { state: 'gone', project: false } : result;
  const stored = key === 'all' ? measured(document, seen.kpi) : entriesAt(document, seen.kpi, key.place, key.date);
  if (stored.length === 0) return { state: 'gone', project: false };
  if (!mismoContenido(stored, seen.stored)) return { state: 'asked', says: { ...seen, stored } };
  return { state: 'done', document: result.document };
}

/** Changes the text of a unit to the one of the KPI. */
export function attemptRelabel(document: ProjectDocument, opened: number, seen: RelabelStatement): RelabelAttempt {
  if (opened !== seen.opened) return { state: 'gone', project: true };
  if (kpiUnit(document, seen.kpi) === null) return { state: 'refused', problem: { reason: 'no-kpi', kpi: seen.kpi } };
  const result = refusable(() => relabelMeasurements(document, seen.kpi, seen.from, seen.to));
  if ('state' in result) return result;
  const stored = otherUnits(document, seen.kpi).find((u) => u.unit === seen.from)?.stored;
  if (stored === undefined) return { state: 'gone', project: false };
  const to = unitText(kpiUnit(document, seen.kpi));
  if (to !== unitText(seen.to) || !mismoContenido(stored, seen.stored)) return { state: 'asked', says: { ...seen, to, stored } };
  return { state: 'done', document: result.document };
}

/** #971: an import as its preview shows it. */
export interface ImportStatement {
  readonly opened: number;
  readonly plan: MeasurementPlan;
}
export type ImportAttempt =
  /** `written`: the KPIs whose files changed. */
  | (Done & { readonly written: readonly string[]; readonly added: number; readonly replaced: number })
  | { readonly state: 'unchanged' }
  /** The sheet no longer does what was shown: `says` is what it does now. */
  | { readonly state: 'asked'; readonly says: ImportStatement }
  | Gone;

/** What a preview shows of a plan: two that are equal write the same into the two documents. */
export const samePlan = (a: MeasurementPlan, b: MeasurementPlan): boolean => {
  const shown = (p: MeasurementPlan): string => JSON.stringify([p.rows, p.refused, p.ignoredColumns, p.warnings]);
  return shown(a) === shown(b);
};

/** Imports the rows of `seen`, if the sheet still does to `document` what was shown. */
export function attemptImport(document: ProjectDocument, opened: number, seen: ImportStatement): ImportAttempt {
  if (opened !== seen.opened) return { state: 'gone', project: true };
  const plan = planMeasurementImport(document, seen.plan.sheets, { replace: seen.plan.replace });
  if (!samePlan(plan, seen.plan)) return { state: 'asked', says: { opened, plan } };
  const result = applyMeasurementImport(document, plan);
  if (!result.changed) return { state: 'unchanged' };
  const written = plan.rows.filter((r) => r.action !== 'unchanged').map((r) => r.kpi);
  return { state: 'done', document: result.document, written: [...new Set(written)], added: result.added.length, replaced: result.replaced.length };
}
