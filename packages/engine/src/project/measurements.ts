/**
 * KPI measurement files (RM-05 § 2, ADR-037): `records/kpi-observation/<KPI id>.json`, every
 * measurement of one KPI. This module is the file half — what a file may hold, its canonical text
 * and when the bytes it was read from are written back — shared by the archive (`lila.ts`) and the
 * folder (`projectIO.ts`). A file is loaded whole or not at all (§ 9.1), and a loaded one keeps
 * every field this build does not know.
 */
import { isCatalogId } from './catalog.js';
import { isDate } from './catalog-values.js';
import type { ProjectDocument } from './types.js';
import { asVersion3 } from './upgrade.js';

/** One measurement (RM-05 § 2.3). */
export interface Measurement {
  /** The process id measured; absent for the KPI as a whole. */
  readonly process?: string;
  /** The BPMN id of the element of `process` measured. */
  readonly element?: string;
  /** `YYYY-MM-DD`: the last day of the period the value stands for. */
  readonly date: string;
  readonly value: number;
  readonly unit?: string;
  readonly source: 'manual' | 'observed';
  readonly origin?: string;
  readonly [field: string]: unknown;
}

/** The measurement file of the KPI `id` (RM-05 § 2.2). `measurements` is in the order of the file. */
export interface MeasurementFile {
  readonly formatVersion: 1;
  readonly type: 'kpi-observation';
  readonly id: string;
  readonly measurements: readonly Measurement[];
  readonly [field: string]: unknown;
}

/** The folder of the measurement files (RM-05 § 2.1). Every other name under `records/` is someone else's. */
export const MEASUREMENTS_DIR = 'records/kpi-observation';

/** The entry of the measurements of KPI `id`. */
export function measurementPath(id: string): string {
  return `${MEASUREMENTS_DIR}/${id}.json`;
}

type Fields = Readonly<Record<string, unknown>>;
type Rule = (value: unknown, measurement: Fields) => boolean;

const optional = (rule: Rule): Rule => (value, measurement) => value === undefined || rule(value, measurement);

/** What each field of a measurement may hold (RM-05 § 2.3), in the order a writer puts them. */
const MEASUREMENT_FIELDS: readonly (readonly [string, Rule])[] = [
  ['process', optional(isCatalogId)],
  ['element', optional((value, { process }) => typeof value === 'string' && value !== '' && process !== undefined)],
  ['date', isDate],
  ['value', Number.isFinite],
  ['unit', optional((value) => typeof value === 'string' && value.trim() !== '' && value.length <= 32)],
  ['source', (value) => value === 'manual' || value === 'observed'],
  ['origin', optional((value) => typeof value === 'string' && value.trim() !== '' && value.length <= 200 && !/[\n\r]/.test(value))],
];
const MEASUREMENT_NAMES: ReadonlySet<string> = new Set(MEASUREMENT_FIELDS.map(([field]) => field));
const FILE_NAMES: ReadonlySet<string> = new Set(['formatVersion', 'type', 'id', 'measurements']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why `value` is not the measurement file of the KPI `id` (any KPI when left out), or `null` (RM-05 § 9.1). */
function fileProblem(value: unknown, id?: string): string | null {
  if (!isPlainObject(value)) return 'the content is not a JSON object.';
  if (value.formatVersion === undefined) return '"formatVersion" is not valid.';
  if (value.formatVersion !== 1) return `"formatVersion" ${JSON.stringify(value.formatVersion)} is not understood by this version.`;
  if (value.type !== 'kpi-observation') return '"type" is not valid.';
  if (!isCatalogId(value.id) || (id !== undefined && value.id !== id)) return '"id" is not valid.';
  if (!Array.isArray(value.measurements)) return '"measurements" is not valid.';
  for (const [at, entry] of (value.measurements as unknown[]).entries()) {
    const measurement = isPlainObject(entry) ? entry : {};
    const bad = MEASUREMENT_FIELDS.find(([field, holds]) => !holds(measurement[field], measurement));
    if (bad !== undefined) return `measurements[${at}]: "${bad[0]}" is not valid.`;
  }
  return null;
}

/** `true` for a measurement file a document may hold. */
export function isMeasurementFile(value: unknown): value is MeasurementFile {
  return fileProblem(value) === null;
}

/**
 * Reads the bytes of `records/kpi-observation/<name>.json`: the file, or the text that explains in
 * `problems` why it is excluded (RM-05 § 9.1). Bytes that are not UTF-8 exclude it too: read with
 * replacement characters, an edit of one value would write them over the texts of the others.
 */
export function readMeasurementBytes(name: string, bytes: Uint8Array): { readonly file: MeasurementFile } | { readonly problem: string } {
  let problem: string | null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    problem = isCatalogId(name) ? fileProblem(parsed, name) : 'the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).';
    if (problem === null) return { file: parsed as MeasurementFile };
  } catch (error) {
    problem = (error as Error).message;
  }
  return { problem: `${problem} Not loaded; kept as is.` };
}

/** By code unit, an absent value first. */
function compareText(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined || b === undefined) return a === undefined ? -1 : 1;
  return a < b ? -1 : 1;
}

/** The canonical order (RM-05 § 2.4): place, then date. Entries with the same identity compare equal. */
export function compareMeasurements(a: Measurement, b: Measurement): number {
  return compareText(a.process, b.process) || compareText(a.element, b.element) || compareText(a.date, b.date);
}

/** @internal One measurement as its line of the file: compact JSON, the known fields first. */
export function measurementLine(measurement: Measurement): string {
  const names = [...MEASUREMENT_NAMES].filter((field) => Object.hasOwn(measurement, field));
  for (const field of Object.keys(measurement)) if (!MEASUREMENT_NAMES.has(field)) names.push(field);
  const members = names.flatMap((field) => {
    const value = JSON.stringify(measurement[field]) as string | undefined;
    return value === undefined ? [] : [`${JSON.stringify(field)}:${value}`];
  });
  return `{${members.join(',')}}`;
}

/**
 * The canonical text of `file` (RM-05 § 2.4): one measurement per line, sorted, and of several
 * identical entries one (§ 4.1). Entries that differ under one identity are all written.
 */
export function measurementFileText(file: MeasurementFile): string {
  const lines = new Set([...file.measurements].sort(compareMeasurements).map(measurementLine));
  const list = lines.size === 0 ? '[]' : `[\n    ${[...lines].join(',\n    ')}\n  ]`;
  const members = ['"formatVersion": 1', '"type": "kpi-observation"', `"id": ${JSON.stringify(file.id)}`, `"measurements": ${list}`];
  for (const field of Object.keys(file)) {
    if (FILE_NAMES.has(field)) continue;
    const value = JSON.stringify(file[field], null, 2) as string | undefined;
    // A JSON text holds no line break inside a string: every one here is indentation.
    if (value !== undefined) members.push(`${JSON.stringify(field)}: ${value.replaceAll('\n', '\n  ')}`);
  }
  return `{\n  ${members.join(',\n  ')}\n}\n`;
}

/** `true` when `original` holds the same measurements as `file`, however it is formatted or ordered. */
export function sameMeasurementBytes(original: Uint8Array, file: MeasurementFile): boolean {
  const read = readMeasurementBytes(file.id, original);
  return 'file' in read && measurementFileText(read.file) === measurementFileText(file);
}

/**
 * What to write for `file`: `original`, the bytes it was read from, when they hold it (an unedited
 * file keeps its bytes); else its canonical text, or `null` when it has no measurements, for a KPI
 * without any has no file (RM-05 § 2.1).
 */
export function measurementFileBytes(file: MeasurementFile, original?: Uint8Array): Uint8Array | null {
  if (original !== undefined && sameMeasurementBytes(original, file)) return original;
  return file.measurements.length === 0 ? null : new TextEncoder().encode(measurementFileText(file));
}

/** By KPI id, by code unit. */
export function compareMeasurementFiles(a: Pick<MeasurementFile, 'id'>, b: Pick<MeasurementFile, 'id'>): number {
  return compareText(a.id, b.id);
}

/**
 * `document` with its measurement files replaced by `files`, sorted by KPI id. A non-empty list makes
 * it version 3 (`asVersion3`, RM-05 § 11.2); an empty one keeps the version it had.
 */
export function withMeasurements(document: ProjectDocument, files: readonly MeasurementFile[]): ProjectDocument {
  if (files.length > 0) return asVersion3({ ...document, measurements: [...files].sort(compareMeasurementFiles) });
  const { measurements: _measurements, ...rest } = document;
  return rest;
}
