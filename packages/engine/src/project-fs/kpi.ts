/**
 * KPI status and measurements over a `.lila` (#965, RM-05 § 12): `lila kpi …` and the MCP tools
 * `get_kpi_status`, `list_kpi_measurements`, `record_kpi_measurements` and
 * `delete_kpi_measurements`. Thin layers over `kpiReadings` and the measurement writes of
 * `@lila-modeler/engine/project`, saved like a catalog write (`writeLilaProject`). A command line
 * names a process by its slug; the file stores its id. Ids of persons are left out unless
 * `persons`, by the rule of #993: from the answers, the warnings, the refusals and the messages of
 * files that could not be read.
 */
import { stat } from 'node:fs/promises';

import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { readableField } from '../project/catalog.js';
import { isDate } from '../project/catalog-values.js';
import { personRule } from '../project/insights-persons.js';
import { kpiReadings, type KpiPlace, type KpiReading, type KpiValue } from '../project/kpi-readings.js';
import {
  compareMeasurements,
  deleteMeasurements,
  MeasurementError,
  measurementLine,
  measurementPath,
  measurementProblemText,
  measurementWarningText,
  recordMeasurements,
  type Measurement,
  type MeasurementInput,
  type MeasurementProblem,
  type MeasurementResult,
  type MeasurementWriteWarning,
} from '../project/measurements.js';
import { processesOf } from '../project/repository.js';
import type { ProjectDocument } from '../project/types.js';
import { usageOfReadable } from '../project/usage.js';
import type { UnreadableProcess } from '../element-table.js';
import type { LilaCatalogTarget } from './catalog.js';
import { today as localToday } from './exports.js';
import { openLilaProject, writeLilaProject } from './input.js';

type Problem = { readonly file: string; readonly message: string };

/** A place of a reading, with the slug `--process` takes (`null` without one in the repository). */
export type LilaKpiPlace = KpiPlace & { readonly slug: string | null };

/** One reading of `kpiReadings`, with the KPI's name and every optional part present, `null` when missing. */
export interface LilaKpiReading extends Omit<KpiReading, 'value' | 'reason' | 'place' | 'at'> {
  readonly name: string;
  readonly place: LilaKpiPlace | null;
  readonly at?: LilaKpiPlace;
  readonly value: (Omit<KpiValue, 'unit' | 'origin'> & { readonly unit: string | null; readonly origin: string | null }) | null;
  readonly reason: string | null;
  /** A simulated value of a process with a run that could not be read: it may not be the newest. */
  readonly unreadableRun?: true;
}

export interface LilaKpiStatus {
  readonly file: string;
  /** The day the values were read on. */
  readonly today: string;
  readonly readings: readonly LilaKpiReading[];
  /** Processes that could not be read: their links are unknown. */
  readonly unreadable: readonly UnreadableProcess[];
  /** Measurement and run files that could not be loaded. */
  readonly problems: readonly Problem[];
}

/** One measurement as answered: the fields of RM-05 § 2.3 and no other, `null` when missing. */
export interface LilaMeasurement {
  readonly process: string | null;
  /** The slug of `process`, what `--process` takes; `null` without one in the repository. */
  readonly slug: string | null;
  readonly element: string | null;
  readonly date: string;
  readonly value: number;
  readonly unit: string | null;
  readonly source: 'manual' | 'observed';
  readonly origin: string | null;
  /** The process it names is not in the repository (#761). */
  readonly unresolved?: true;
}

export interface LilaKpiMeasurements {
  readonly file: string;
  readonly kpi: string;
  /** `null`: the file has measurements of a KPI that is not in the catalog. */
  readonly name: string | null;
  readonly unit: string | null;
  readonly total: number;
  /** Newest first. */
  readonly measurements: readonly LilaMeasurement[];
}

export interface LilaKpiWrite {
  readonly file: string;
  readonly kpi: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  /** `true` when the `.lila` was saved. */
  readonly written: boolean;
  readonly added: readonly LilaMeasurement[];
  readonly replaced: readonly LilaMeasurement[];
  readonly unchanged: readonly LilaMeasurement[];
  readonly discarded: readonly LilaMeasurement[];
  readonly warnings: readonly (MeasurementWriteWarning & { readonly message: string })[];
}

/** A row to record; `process` is a slug. */
export type LilaMeasurementRow = Omit<MeasurementInput, 'process'> & { readonly process?: string | undefined };
/** What names a measurement to delete; `process` is a slug, or the id of a process that is gone. */
export interface LilaMeasurementKeyInput {
  readonly process?: string | undefined;
  readonly element?: string | undefined;
  readonly date: string;
}

interface Read extends LilaCatalogTarget {
  readonly persons?: boolean | undefined;
}

/** A `.lila` only: a project folder would fail as `EISDIR`. */
async function openProject(file: string, locale: Locale): ReturnType<typeof openLilaProject> {
  if ((await stat(file).catch(() => null))?.isDirectory() === true) throw new Error(agentToolMessages(locale).kpiLilaOnly(file));
  return openLilaProject(file, { locale });
}

/**
 * A text of the engine or a parser, which may quote a piece of a file: without `persons`, every
 * person id in it, and anything that reads as one (a parser cuts its quotes), is replaced.
 */
function scrubber(document: ProjectDocument, persons: boolean | undefined, locale: Locale): (text: string) => string {
  if (persons === true) return (text) => text;
  const label = agentToolMessages(locale).insightPersonHidden();
  const ids = new Set((document.catalog ?? []).filter((o) => o.type === 'person').map((o) => o.id));
  // `JSON.parse` quotes a window of the file, which may hold only the tail of an id: the quote goes whole.
  return (text) =>
    text
      .replace(/(?:\.\.\.)?"[\s\S]*"(?:\.\.\.)?(?= is not valid JSON)/, '…')
      .replace(/[a-z0-9][a-z0-9-]*/g, (word) => (ids.has(word) || word.startsWith('person-') ? label : word));
}

/** `value`, unless it is the id of a person and they were not asked for. */
function hider(document: ProjectDocument, persons: boolean | undefined, locale: Locale) {
  const hidden = personRule(document);
  const label = agentToolMessages(locale).insightPersonHidden();
  return <T extends string | null | undefined>(value: T, type?: string): T =>
    persons !== true && typeof value === 'string' && hidden(type, value) ? (label as T) : value;
}

function measurementsOf(document: ProjectDocument, persons: boolean | undefined, locale: Locale) {
  const hide = hider(document, persons, locale);
  const processes = new Map(processesOf(document).map((p) => [p.id, p.slug]));
  return (m: Measurement): LilaMeasurement => ({
    process: hide(m.process ?? null, 'process'),
    slug: m.process === undefined ? null : (processes.get(m.process) ?? null),
    element: hide(m.element ?? null),
    date: m.date,
    value: m.value,
    unit: hide(m.unit ?? null),
    source: m.source,
    origin: hide(m.origin ?? null),
    ...(m.process === undefined || processes.has(m.process) ? {} : { unresolved: true as const }),
  });
}

export async function lilaKpiStatus(
  request: Read & { readonly process?: string | undefined; readonly today?: string | undefined },
): Promise<LilaKpiStatus> {
  const locale = request.locale ?? 'en';
  const project = await openProject(request.file, locale);
  const { document } = project;
  const today = request.today ?? localToday();
  if (!isDate(today)) throw new Error(agentToolMessages(locale).kpiBadDate(today));
  const processes = processesOf(document);
  let only: string | undefined;
  if (request.process !== undefined) {
    const found = processes.find((p) => p.slug === request.process);
    if (found === undefined) {
      throw new Error(messages(locale).cli.lilaUnknownProcess(project.file, request.process, processes.map((p) => p.slug).join(', ')));
    }
    // A process without an id has no place a value could name.
    only = found.id ?? '';
  }
  const { index, unreadable } = await usageOfReadable(document, { locale });
  const kpis = new Map((document.catalog ?? []).filter((o) => o.type === 'kpi').map((o) => [o.id, o]));
  const problems = (document.problems ?? []).filter((p) => p.file.startsWith('records/kpi-observation/') || /(^|\/)runs\//.test(p.file));
  const slugs = new Map(processes.flatMap((p) => (p.id === undefined ? [] : [[p.id, p.slug] as const])));
  const brokenRuns = (process: string): boolean => {
    const slug = slugs.get(process);
    return slug !== undefined && problems.some((p) => p.file.startsWith(`processes/${slug}/runs/`) || p.file.startsWith('runs/'));
  };
  const hide = hider(document, request.persons, locale);
  const place = (at: KpiPlace): LilaKpiPlace => ({
    process: hide(at.process, 'process'),
    slug: slugs.get(at.process) ?? null,
    ...(at.element === undefined ? {} : { element: hide(at.element) }),
  });
  const scrub = scrubber(document, request.persons, locale);
  const readings = (await kpiReadings(document, index, { today, process: only })).map((r): LilaKpiReading => {
    const kpi = kpis.get(r.kpi)!;
    const process = (r.at ?? r.place)?.process;
    const simulated = readableField(kpi, 'source') === 'simulated';
    return {
      kpi: r.kpi,
      name: hide(kpi.name),
      place: r.place === null ? null : place(r.place),
      ...(r.at === undefined ? {} : { at: place(r.at) }),
      value:
        r.value === null
          ? null
          : {
              ...r.value,
              unit: hide(r.value.unit ?? null),
              origin: hide(r.value.origin ?? null),
              ...(r.value.run === undefined ? {} : { run: { id: hide(r.value.run.id), scenario: hide(r.value.run.scenario) } }),
            },
      status: r.status,
      reason: r.reason ?? null,
      old: r.old,
      ...(simulated && process !== undefined && brokenRuns(process) ? { unreadableRun: true as const } : {}),
    };
  });
  return {
    file: project.file,
    today,
    readings,
    unreadable: unreadable.map((u) => ({ ...u, name: hide(u.name), message: scrub(u.message) })),
    problems: problems.map((p) => ({ file: p.file, message: scrub(p.message) })),
  };
}

/** What a refusal quotes (stored measurements, the KPI's unit, the row given) under the same rule. */
function withoutPersons(problem: MeasurementProblem, document: ProjectDocument, persons: boolean | undefined, locale: Locale): MeasurementProblem {
  const hide = hider(document, persons, locale);
  if (problem.reason === 'unit-mismatch') return { ...problem, expected: hide(problem.expected) };
  if (problem.reason !== 'exists') return problem;
  // What the caller typed too, as an answer shows it.
  const shown = <T extends MeasurementInput>(m: T): T => {
    const out = { ...(m as object) } as Record<string, unknown>;
    for (const field of ['element', 'unit', 'origin'] as const) if (out[field] !== undefined) out[field] = hide(out[field] as string | null);
    if (m.process !== undefined) out['process'] = hide(m.process, 'process');
    return out as unknown as T;
  };
  return { ...problem, stored: problem.stored.map(shown), given: shown(problem.given), unit: hide(problem.unit) };
}

/** The refusal in the caller's language, with its stable reason. */
function refusal(error: unknown, document: ProjectDocument, persons: boolean | undefined, locale: Locale): unknown {
  if (!(error instanceof MeasurementError)) return error;
  const text = measurementProblemText(withoutPersons(error.problem, document, persons, locale), locale);
  return Object.assign(new Error(`${text} [${error.problem.reason}]`), { code: 'E-MEDICION' });
}

export async function lilaKpiMeasurements(
  request: Read & { readonly kpi: string; readonly limit?: number | undefined },
): Promise<LilaKpiMeasurements> {
  const locale = request.locale ?? 'en';
  const project = await openProject(request.file, locale);
  const { document } = project;
  const { kpi } = request;
  const path = measurementPath(kpi);
  const broken = document.problems?.find((p) => p.file === path);
  if (broken !== undefined) {
    const text = measurementProblemText({ reason: 'unreadable', kpi, file: path }, locale);
    throw Object.assign(new Error(`${text} ${scrubber(document, request.persons, locale)(broken.message)} [unreadable]`), { code: 'E-MEDICION' });
  }
  const object = document.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
  const file = document.measurements?.find((f) => f.id === kpi);
  if (object === undefined && file === undefined) throw refusal(new MeasurementError({ reason: 'no-kpi', kpi }), document, request.persons, locale);
  // Identical entries count once (§ 4.1); entries that differ are all listed.
  const distinct = [...new Map((file?.measurements ?? []).map((m) => [measurementLine(m), m])).values()].sort((a, b) =>
    a.date === b.date ? compareMeasurements(a, b) : a.date < b.date ? 1 : -1,
  );
  return {
    file: project.file,
    kpi,
    name: hider(document, request.persons, locale)(object?.name ?? null),
    unit: hider(document, request.persons, locale)((object === undefined ? undefined : (readableField(object, 'unit') as string | undefined)) ?? null),
    total: distinct.length,
    measurements: distinct.slice(0, request.limit ?? distinct.length).map(measurementsOf(document, request.persons, locale)),
  };
}

async function write(
  target: Read & { readonly kpi: string; readonly dryRun?: boolean | undefined },
  operation: (document: ProjectDocument, processId: (process: string, stored: boolean) => string) => MeasurementResult,
): Promise<LilaKpiWrite> {
  const locale = target.locale ?? 'en';
  const project = await openProject(target.file, locale);
  const { document } = project;
  const processes = processesOf(document);
  const byslug = new Map(processes.map((p) => [p.slug, p.id]));
  /** `stored`: the id of a process that is gone names its measurements too. */
  const processId = (process: string, stored: boolean): string => {
    const id = byslug.get(process);
    if (id !== undefined) return id;
    if (stored && document.measurements?.find((f) => f.id === target.kpi)?.measurements.some((m) => m.process === process)) return process;
    throw new Error(messages(locale).cli.lilaUnknownProcess(project.file, process, [...byslug.keys()].join(', ')));
  };
  let result: MeasurementResult;
  try {
    result = operation(document, processId);
  } catch (error) {
    throw refusal(error, document, target.persons, locale);
  }
  const dryRun = target.dryRun === true;
  const written = result.changed && !dryRun;
  if (written) await writeLilaProject(project.processes[0]!, result.document, locale);
  const shown = measurementsOf(document, target.persons, locale);
  const hide = hider(document, target.persons, locale);
  return {
    file: project.file,
    kpi: target.kpi,
    dryRun,
    changed: result.changed,
    written,
    added: result.added.map(shown),
    replaced: result.replaced.map(shown),
    unchanged: result.unchanged.map(shown),
    discarded: result.discarded.map(shown),
    warnings: result.warnings.map((w) => {
      const warning = { ...w, process: hide(w.process, 'process'), element: hide(w.element) };
      return { ...warning, message: measurementWarningText(warning, locale) };
    }),
  };
}

export async function recordLilaKpiMeasurements(
  request: Read & { readonly kpi: string; readonly rows: readonly LilaMeasurementRow[]; readonly replace?: boolean | undefined; readonly dryRun?: boolean | undefined },
): Promise<LilaKpiWrite> {
  return write(request, (document, processId) =>
    recordMeasurements(
      document,
      request.kpi,
      request.rows.map((row) => (row.process === undefined ? row : { ...row, process: processId(row.process, false) })),
      { replace: request.replace },
    ),
  );
}

export async function deleteLilaKpiMeasurements(
  request: Read & { readonly kpi: string; readonly keys: readonly LilaMeasurementKeyInput[]; readonly dryRun?: boolean | undefined },
): Promise<LilaKpiWrite> {
  return write(request, (document, processId) =>
    deleteMeasurements(
      document,
      request.kpi,
      request.keys.map((key) => (key.process === undefined ? key : { ...key, process: processId(key.process, true) })),
    ),
  );
}
