/**
 * KPI measurement files (RM-05 § 2, ADR-037): `records/kpi-observation/<KPI id>.json`, every
 * measurement of one KPI. This module is the file half — what a file may hold, its canonical text
 * and when the bytes it was read from are written back — shared by the archive (`lila.ts`) and the
 * folder (`projectIO.ts`). A file is loaded whole or not at all (§ 9.1), and a loaded one keeps
 * every field this build does not know.
 *
 * It ends with the writes (RM-05 § 12, #960): record, delete and relabel. Each one is pure, takes a
 * document and returns a new one, and is all or nothing: a refusal is a `MeasurementError`
 * (`LILA-MEASUREMENT`, shown as `E-MEDICION`) and nothing changed.
 */
import { agentToolMessages, type Locale } from '../messages/index.js';
import { isCatalogId, isEditableCatalogObject, type CatalogObject } from './catalog.js';
import { isDate } from './catalog-values.js';
import { parseProjectEntry } from './json-bounds.js';
import { processesOf, processIds } from './repository.js';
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
    const parsed = parseProjectEntry(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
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

/** Write limits (RM-05 § 13): they only refuse adding. */
/** @internal */
export const MAX_PER_KPI = 5000;
/** @internal */
export const MAX_PER_REPOSITORY = 20000;

/** What a write gives for one measurement (RM-05 § 4.1). Other fields are not read. */
export interface MeasurementInput {
  readonly process?: string | undefined;
  readonly element?: string | undefined;
  readonly date: string;
  readonly value: number;
  /** Left out: the unit of the KPI. */
  readonly unit?: string | undefined;
  /** Left out: the stored one, or the KPI's for a new measurement. */
  readonly source?: 'manual' | 'observed' | undefined;
  /** Left out: the stored one is kept. `null` removes it. */
  readonly origin?: string | null | undefined;
}

/** The identity of a measurement inside the file of one KPI. */
export interface MeasurementKey {
  readonly process?: string | undefined;
  readonly element?: string | undefined;
  readonly date: string;
}

/**
 * What exactly was refused. `row` is the position, from 1, in the list the caller gave; in an import,
 * the row of the sheet, and `kpi` is `''` when that row names none.
 */
export type MeasurementProblem = { readonly kpi: string; readonly row?: number } & (
  | { readonly reason: 'no-kpi' | 'read-only' | 'simulated' | 'no-source' }
  | { readonly reason: 'unreadable'; readonly file: string }
  /**
   * A field breaks § 2.3; with `sameAs`, this row and that one give one measurement two contents.
   * With `sheet` (an import), there is no sheet to read, or its column `field` is missing or repeated.
   * With `alike` (an import), a sheet writes two stored elements the same way and the row equals neither.
   */
  | { readonly reason: 'invalid'; readonly field?: string; readonly sameAs?: number; readonly sheet?: 'none' | 'missing' | 'repeated'; readonly alike?: boolean }
  /** A cell of a kind its column does not take (§ 8.1). `shown`: its number is not the one on screen. */
  | { readonly reason: 'cell-type'; readonly field: string; readonly cause: 'formula' | 'shown' | 'number' | 'date' }
  /** Rows of one import with the same identity (§ 8.2): `sameAs` is another one. */
  | { readonly reason: 'duplicate-row'; readonly sameAs: number }
  | { readonly reason: 'no-process'; readonly process: string }
  | { readonly reason: 'unit-mismatch'; readonly unit: string | undefined; readonly expected: string | undefined }
  /** `unit`: the KPI's, which a `given` without one is read in. */
  | { readonly reason: 'exists'; readonly stored: readonly Measurement[]; readonly given: MeasurementInput; readonly unit?: string | undefined }
  | { readonly reason: 'not-found'; readonly key: MeasurementKey }
  | { readonly reason: 'limit'; readonly scope: 'kpi' | 'repository'; readonly limit: number }
);

/** A measurement was accepted for an element that no write checks against the diagram (§ 10.3). */
export interface MeasurementWriteWarning {
  readonly code: 'element-not-checked';
  readonly row: number;
  readonly process: string;
  readonly element: string;
}

export interface MeasurementResult {
  /** The document after the write; the input itself when nothing changed. */
  readonly document: ProjectDocument;
  readonly changed: boolean;
  readonly added: readonly Measurement[];
  /** The new content of the measurements that were replaced or relabelled. */
  readonly replaced: readonly Measurement[];
  /** The stored measurements that a row brought again. */
  readonly unchanged: readonly Measurement[];
  /** Every stored value that is gone: replaced or deleted. */
  readonly discarded: readonly Measurement[];
  readonly warnings: readonly MeasurementWriteWarning[];
}

/** `fields` with only the known ones of a measurement. */
function known(fields: object): Measurement {
  return compact<Measurement>(Object.fromEntries(Object.entries(fields).filter(([field]) => MEASUREMENT_NAMES.has(field))));
}

/** The text of a refusal, led by `E-MEDICION`. */
export function measurementProblemText(problem: MeasurementProblem, locale: Locale = 'en'): string {
  const T = agentToolMessages(locale);
  const kpi = `kpi/${problem.kpi}`;
  let text: string;
  switch (problem.reason) {
    case 'no-kpi':
      text = T.measurementNoKpi(kpi);
      break;
    case 'read-only':
      text = T.catalogReadOnlyField(kpi);
      break;
    case 'simulated':
      text = T.measurementSimulated(kpi);
      break;
    case 'no-source':
      text = T.measurementNoSource(kpi);
      break;
    case 'unreadable':
      text = T.measurementUnreadable(kpi, problem.file);
      break;
    case 'invalid':
      if (problem.sheet !== undefined) text = T.measurementSheet(problem.sheet, problem.field ?? '');
      else if (problem.alike === true) text = T.measurementAlike();
      else text = problem.sameAs === undefined ? T.measurementInvalid(problem.field ?? null) : T.measurementRepeated(problem.sameAs);
      break;
    case 'cell-type':
      text = T.measurementCellType(problem.field, problem.cause);
      break;
    case 'duplicate-row':
      text = T.measurementDuplicateRow(problem.sameAs);
      break;
    case 'no-process':
      text = T.measurementNoProcess(problem.process);
      break;
    case 'unit-mismatch':
      text = T.measurementUnitMismatch(problem.unit ?? null, problem.expected ?? null);
      break;
    case 'exists':
      // Only the fields of § 2.3, and the unit on both sides: after `kpi.unit` changes they differ only there.
      text = T.measurementExists(
        problem.stored.map((m) => measurementLine(known(m))).join(', '),
        measurementLine(known({ ...problem.given, unit: problem.given.unit ?? problem.unit })),
      );
      break;
    case 'not-found':
      text = T.measurementNotFound(JSON.stringify(problem.key));
      break;
    case 'limit':
      text = problem.scope === 'kpi' ? T.measurementLimitKpi(kpi, problem.limit) : T.measurementLimitRepository(problem.limit);
      break;
  }
  return T.measurementRefused(problem.row === undefined ? text : `${T.measurementRow(problem.row)}: ${text}`);
}

/** The text of a warning of a write. */
export function measurementWarningText(warning: MeasurementWriteWarning, locale: Locale = 'en'): string {
  const T = agentToolMessages(locale);
  return `${T.measurementRow(warning.row)}: ${T.measurementElementUnchecked(warning.element, warning.process)}`;
}

/** A refused write. Nothing was changed. */
export class MeasurementError extends Error {
  readonly code = 'LILA-MEASUREMENT';
  constructor(readonly problem: MeasurementProblem) {
    super(measurementProblemText(problem));
    this.name = 'MeasurementError';
  }
}

function refuse(problem: MeasurementProblem): never {
  throw new MeasurementError(problem);
}

/** @internal The identity (§ 4.1) inside one KPI's file; never joined with a separator an id could hold. */
export function identity({ process, element, date }: MeasurementKey): string {
  return JSON.stringify([process ?? null, element ?? null, date]);
}

/** `fields` without the absent ones. */
function compact<T>(fields: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

/** Two units are the same when their trimmed text is identical (§ 4.4). */
function unitText(unit: unknown): string | null {
  return typeof unit === 'string' ? unit.trim() : null;
}

/** @internal The entries of `file` by identity, with identical ones once (§ 4.1). */
export function groupsOf(file: MeasurementFile | undefined): Map<string, Map<string, Measurement>> {
  const groups = new Map<string, Map<string, Measurement>>();
  for (const entry of file?.measurements ?? []) {
    const key = identity(entry);
    let group = groups.get(key);
    if (group === undefined) groups.set(key, (group = new Map()));
    group.set(measurementLine(entry), entry);
  }
  return groups;
}

/** The file of `kpi` and its entries by identity. */
function openFile(document: ProjectDocument, kpi: string) {
  const path = measurementPath(kpi);
  if (document.problems?.some((p) => p.file === path) === true) refuse({ reason: 'unreadable', kpi, file: path });
  const file = document.measurements?.find((f) => f.id === kpi);
  return { file, groups: groupsOf(file) };
}

/** @internal `document` with each list as the measurements of its KPI; no measurement, no file (§ 2.1). */
export function writeFiles(document: ProjectDocument, lists: ReadonlyMap<string, readonly Measurement[]>): ProjectDocument {
  const files = new Map((document.measurements ?? []).map((f) => [f.id, f]));
  for (const [kpi, list] of lists) {
    if (list.length === 0) {
      files.delete(kpi);
      continue;
    }
    const distinct = new Map([...list].sort(compareMeasurements).map((m) => [measurementLine(m), m]));
    const base = files.get(kpi) ?? { formatVersion: 1 as const, type: 'kpi-observation' as const, id: kpi };
    files.set(kpi, { ...base, measurements: [...distinct.values()] });
  }
  return withMeasurements(document, [...files.values()]);
}

/** `document` with `list` as the measurements of `kpi`. */
function writeFile(document: ProjectDocument, kpi: string, list: readonly Measurement[]): ProjectDocument {
  return writeFiles(document, new Map([[kpi, list]]));
}

/** @internal Drops `element` when it is a `bpmn:process` of its process (§ 2.3), unless the file (`stored`) already names it. */
export function placer(document: ProjectDocument) {
  const processes = new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p.model.xml] as const])));
  const roots = new Map<string, ReadonlySet<string>>();
  return {
    has: (id: string): boolean => processes.has(id),
    place<T extends MeasurementKey>(key: T, stored: ReadonlyMap<string, unknown>): T {
      const { process, element } = key;
      if (process === undefined || element === undefined || stored.has(identity(key)) || !processes.has(process)) return key;
      let ids = roots.get(process);
      if (ids === undefined) roots.set(process, (ids = new Set(processIds(processes.get(process)!))));
      if (!ids.has(element)) return key;
      const { element: _element, ...rest } = key;
      return rest as T;
    },
  };
}

/** @internal The first field of `row` that breaks § 2.3, or `null`. */
export function badField(row: unknown, fields: readonly string[] = [...MEASUREMENT_NAMES]): string | null {
  if (!isPlainObject(row)) return 'row';
  const bad = MEASUREMENT_FIELDS.find(([field, holds]) => {
    if (!fields.includes(field)) return false;
    const value = row[field];
    // A write may leave the source out, and removes the origin with `null`.
    if ((field === 'source' && value === undefined) || (field === 'origin' && value === null)) return false;
    return !holds(value, row);
  });
  return bad?.[0] ?? null;
}

interface Row {
  readonly row: number;
  readonly input: MeasurementInput;
}

/** What a row (or a stored entry read with the same shape) says, as one comparable text. */
function contentKey(input: MeasurementInput, unit: unknown, source: unknown, origin: unknown): string {
  return JSON.stringify([
    input.value,
    unitText(unit),
    input.source === undefined ? 0 : [source],
    input.origin === undefined ? 0 : [origin ?? null],
  ]);
}

/** The stored entries each row equals, without comparing every row with every entry. */
function matcher(entries: readonly Measurement[], kpiUnit: unknown): (input: MeasurementInput) => readonly Measurement[] {
  const byShape = new Map<string, Map<string, Measurement[]>>();
  return (input) => {
    const shape = `${input.source === undefined}/${input.origin === undefined}`;
    let index = byShape.get(shape);
    if (index === undefined) {
      byShape.set(shape, (index = new Map()));
      for (const entry of entries) {
        const key = contentKey({ ...input, value: entry.value }, entry.unit, entry.source, entry.origin);
        const list = index.get(key);
        if (list === undefined) index.set(key, [entry]);
        else list.push(entry);
      }
    }
    return index.get(contentKey(input, input.unit ?? kpiUnit, input.source, input.origin)) ?? [];
  };
}

/** `true` when `rows` bring each of the `count` entries of a conflict exactly once. */
function bringsEach(rows: readonly Row[], match: (input: MeasurementInput) => readonly Measurement[], count: number): boolean {
  if (rows.length !== count) return false;
  const used = new Set<Measurement>();
  const next = new Map<readonly Measurement[], number>();
  return rows.every(({ input }) => {
    const found = match(input);
    let at = next.get(found) ?? 0;
    while (at < found.length && used.has(found[at]!)) at += 1;
    next.set(found, at + 1);
    if (at >= found.length) return false;
    used.add(found[at]!);
    return true;
  });
}

/**
 * @internal Why the KPI (`object`), the unit or the process stops a write, or `null` (§ 9.3). The
 * process is checked only for a `fresh` identity: a value of one that is gone can still be corrected.
 */
export function writeProblem(
  where: { readonly kpi: string; readonly row: number },
  object: CatalogObject | undefined,
  input: MeasurementInput,
  fresh: boolean,
  hasProcess: (id: string) => boolean,
): MeasurementProblem | null {
  if (object === undefined) return { ...where, reason: 'no-kpi' };
  if (!isEditableCatalogObject(object)) return { ...where, reason: 'read-only' };
  if (object.source === 'simulated') return { ...where, reason: 'simulated' };
  const unit = object.unit as string | undefined;
  if (input.unit !== undefined && unitText(input.unit) !== unitText(unit)) {
    return { ...where, reason: 'unit-mismatch', unit: input.unit, expected: unit };
  }
  if (fresh && input.process !== undefined && !hasProcess(input.process)) return { ...where, reason: 'no-process', process: input.process };
  return null;
}

/**
 * @internal The measurement `input` writes. What it does not give comes from `base`, the entry it
 * replaces or equals, then from the KPI; `null` when nothing says its source.
 */
export function newEntry(object: CatalogObject, input: MeasurementInput, base: Measurement | undefined): Measurement | null {
  const source = input.source ?? base?.source ?? object.source;
  if (source !== 'manual' && source !== 'observed') return null;
  return compact<Measurement>({
    ...base,
    process: input.process,
    element: input.element,
    date: input.date,
    value: input.value === 0 ? 0 : input.value,
    unit: object.unit,
    source,
    origin: input.origin === undefined ? base?.origin : (input.origin ?? undefined),
  });
}

/**
 * Records `rows` in the file of `kpi` (RM-05 § 4.1). A row equal to what is stored writes nothing;
 * one that changes a stored value needs `replace`, which also settles a conflict (§ 8.2). Refusals
 * about the KPI, the unit, the process or the source apply only to rows that would write.
 */
export function recordMeasurements(
  document: ProjectDocument,
  kpi: string,
  rows: readonly MeasurementInput[],
  options: { readonly replace?: boolean | undefined } = {},
): MeasurementResult {
  const { file, groups } = openFile(document, kpi);
  const object = document.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
  const places = placer(document);

  const wanted = new Map<string, Row[]>();
  rows.forEach((given, at) => {
    const bad = badField(given);
    if (bad !== null) refuse({ reason: 'invalid', kpi, row: at + 1, field: bad });
    const input = places.place(given, groups);
    const key = identity(input);
    const list = wanted.get(key);
    if (list === undefined) wanted.set(key, [{ row: at + 1, input }]);
    else list.push({ row: at + 1, input });
  });

  const added: Measurement[] = [];
  const addedRows: number[] = [];
  const replaced: Measurement[] = [];
  const unchanged: Measurement[] = [];
  const discarded: Measurement[] = [];
  const warnings: MeasurementWriteWarning[] = [];

  for (const [key, group] of wanted) {
    const stored = [...(groups.get(key)?.values() ?? [])];
    const match = matcher(stored, object?.unit);
    const found = group.map(({ input }) => match(input));
    const settles = stored.length > 1 && options.replace === true;
    const same = settles
      ? group.length > 1 && bringsEach(group, match, stored.length)
      : stored.length > 0 && found.every((entries) => entries.length > 0);
    if (same) {
      for (const entries of found) unchanged.push(entries[0]!);
      continue;
    }

    // This identity is written: by the first row that does not repeat a stored value.
    const writer = group[Math.max(0, found.findIndex((entries) => entries.length === 0))]!;
    const { row, input } = writer;
    const where = { kpi, row };
    const problem = writeProblem(where, object, input, stored.length === 0, places.has);
    if (problem !== null) refuse(problem);
    const unit = object!.unit as string | undefined;
    const content = (i: MeasurementInput): string => contentKey(i, i.unit ?? unit, i.source, i.origin);
    // One write per identity: rows that differ, or several that settle one conflict, are ambiguous.
    const other = group.find((r) => r !== writer && (settles || content(r.input) !== content(input)));
    if (other !== undefined) refuse({ kpi, reason: 'invalid', row: Math.max(row, other.row), sameAs: Math.min(row, other.row) });
    if (stored.length > 0 && options.replace !== true) refuse({ ...where, reason: 'exists', stored, given: input, unit });

    // What is not given comes from the only entry there is, or the one of a conflict that the row equals.
    const base = stored.length === 1 ? stored[0] : found[group.indexOf(writer)]!.length === 1 ? found[group.indexOf(writer)]![0] : undefined;
    const entry = newEntry(object!, input, base);
    if (entry === null) refuse({ ...where, reason: 'no-source' });
    groups.set(key, new Map([[measurementLine(entry), entry]]));
    if (stored.length === 0) {
      added.push(entry);
      addedRows.push(row);
    } else {
      replaced.push(entry);
      const line = measurementLine(entry);
      discarded.push(...stored.filter((m) => measurementLine(m) !== line));
    }
    if (entry.element !== undefined) warnings.push({ code: 'element-not-checked', row, process: entry.process!, element: entry.element });
  }

  if (added.length === 0 && replaced.length === 0) {
    return { document, changed: false, added, replaced, unchanged, discarded, warnings };
  }
  const list = [...groups.values()].flatMap((group) => [...group.values()]);
  if (added.length > 0) {
    const others = (document.measurements ?? []).reduce((sum, f) => (f === file ? sum : sum + f.measurements.length), 0);
    const room = Math.min(MAX_PER_KPI, MAX_PER_REPOSITORY - others);
    if (list.length > room) {
      const scope = list.length > MAX_PER_KPI ? 'kpi' : 'repository';
      const row = addedRows[Math.max(0, room - (list.length - added.length))] ?? addedRows.at(-1)!;
      refuse({ reason: 'limit', kpi, row, scope, limit: scope === 'kpi' ? MAX_PER_KPI : MAX_PER_REPOSITORY });
    }
  }
  return { document: writeFile(document, kpi, list), changed: true, added, replaced, unchanged, discarded, warnings };
}

/**
 * Deletes the measurements `keys` names, or all of them (RM-05 § 4.3): every entry of each identity.
 * It needs only a readable file, so it works on a simulated, read-only or missing KPI.
 */
export function deleteMeasurements(document: ProjectDocument, kpi: string, keys: readonly MeasurementKey[] | 'all'): MeasurementResult {
  const { file, groups } = openFile(document, kpi);
  const gone = new Set<string>();
  if (keys === 'all') {
    for (const key of groups.keys()) gone.add(key);
  } else {
    const places = placer(document);
    keys.forEach((given, at) => {
      const bad = badField(given, ['process', 'element', 'date']);
      if (bad !== null) refuse({ reason: 'invalid', kpi, row: at + 1, field: bad });
      const key = identity(places.place(given, groups));
      if (!groups.has(key)) refuse({ reason: 'not-found', kpi, row: at + 1, key: given });
      gone.add(key);
    });
  }
  const kept: Measurement[] = [];
  const discarded: Measurement[] = [];
  for (const entry of file?.measurements ?? []) (gone.has(identity(entry)) ? discarded : kept).push(entry);
  // `all` also removes a file that holds no measurement.
  const changed = discarded.length > 0 || (keys === 'all' && file !== undefined);
  return { document: changed ? writeFile(document, kpi, kept) : document, changed, added: [], replaced: [], unchanged: [], discarded, warnings: [] };
}

/** How many measurements of `kpi` are in another unit than the KPI's of today (RM-05 § 4.4). */
export function measurementsInOtherUnit(document: ProjectDocument, kpi: string): number {
  const unit = unitText(document.catalog?.find((o) => o.type === 'kpi' && o.id === kpi)?.unit);
  return document.measurements?.find((file) => file.id === kpi)?.measurements.filter((entry) => unitText(entry.unit) !== unit).length ?? 0;
}

/**
 * Changes the text of the unit `from` to `to` in every measurement of `kpi` that has it, and no
 * number (RM-05 § 4.4). `null` is no unit. It needs only a readable file, as a deletion.
 */
export function relabelMeasurements(document: ProjectDocument, kpi: string, from: string | null, to: string | null): MeasurementResult {
  const { file } = openFile(document, kpi);
  // A unit left out is refused, never read as «no unit»: that is `null`.
  for (const unit of [from, to]) {
    if (unit !== null && (unit === undefined || badField({ unit }, ['unit']) !== null)) refuse({ reason: 'invalid', kpi, field: 'unit' });
  }
  const unit = to === null ? null : to.trim();
  const replaced: Measurement[] = [];
  const list = (file?.measurements ?? []).map((entry) => {
    if (unitText(entry.unit) !== unitText(from) || (entry.unit ?? null) === unit) return entry;
    const next = compact<Measurement>({ ...entry, unit: unit ?? undefined });
    replaced.push(next);
    return next;
  });
  const changed = replaced.length > 0;
  return { document: changed ? writeFile(document, kpi, list) : document, changed, added: [], replaced, unchanged: [], discarded: [], warnings: [] };
}
