/**
 * Structural validation of a `ProjectDocument`, moved here from `apps/web/src/project.ts`
 * (`readProject`) so that the browser store, the desktop folder reader and the `.lila` container
 * all agree on what a project is. Messages are English and every failure carries a stable
 * `code`, so `apps/web` can keep showing its own localized wording without parsing text.
 *
 * Deliberately shallow where the format is deliberately loose: a `*.scenario.json` may hold a
 * draft that does not validate yet, so scenarios are only required to be JSON objects. Runs are
 * the opposite — a stored run is an engine output plus the inputs that produced it, and both are
 * validated in full: a run nobody can replay is worse than a run that is not there.
 */
import { ScenarioSchema } from '../scenario.js';
import { runResultSchema } from '../result.schema.js';
import { catalogObjectProblem } from './catalog.js';
import { isMapDocument } from './maps.js';
import { isMeasurementFile } from './measurements.js';
import { isQualityRecord, isQualitySettings, qualityRecordPath, type QualityRecord } from './quality.js';
import { isProcessSlug, processesOf } from './repository.js';
import { isVersionCard, versionContentFiles } from './versions.js';
import type { ProjectDocument } from './types.js';

/**
 * Stable codes so the UI can localize without matching on the message. The `LILA-` prefix and not
 * the `E-` of the rest of the app on purpose: `E-`/`W-` is the namespace of the engine's
 * *localized* problem catalog (`messages/`), and `messages.test.ts` sweeps `packages/engine/src`
 * to prove nothing invents a code outside it. These are not user-facing messages — they are the
 * seam that lets each front end pick its own wording. `apps/desktop` maps them back to its own
 * `E-…` shape at the IPC boundary (`lilaFile.ts`).
 */
export type ProjectErrorCode =
  | 'LILA-DOCUMENT'
  | 'LILA-PROBLEMS'
  | 'LILA-RUN'
  | 'LILA-RUN-INPUTS'
  | 'LILA-ENTRY-PATH'
  | 'LILA-ZIP'
  /** A ZIP whose records do not match its content: refused instead of read truncated (#845). */
  | 'LILA-ARCHIVE-DAMAGED'
  | 'LILA-NO-MANIFEST'
  | 'LILA-MANIFEST'
  | 'LILA-NO-MODEL'
  /** An archive at or past the limits of RM-04 § 10.1 (2 GiB, 65,535 entries): refused before writing, or before inflating it (`reason`). */
  | 'LILA-ARCHIVE-LIMIT'
  /** Two entry names a copy into a folder would write as the same file (RM-04 § 9.1). */
  | 'LILA-NAME-CLASH'
  /** A map whose file would be larger than RM-02's 2 MiB even written compactly: refused before writing. */
  | 'LILA-MAP-LIMIT';

export class ProjectFormatError extends Error {
  constructor(
    public readonly code: ProjectErrorCode,
    message: string,
    /** The file the refusal is about, when a front end must name it (RM-05 § 9.1). */
    public readonly file?: string,
    /** The archive entry whose content does not match its CRC-32 (`LILA-ARCHIVE-DAMAGED`, #951). */
    public readonly damagedEntry?: string,
    /** With `LILA-MANIFEST`, `'too-large'`: the manifest to write would be refused by the next open (#1414). With `LILA-ARCHIVE-LIMIT`, on read only: the records say the file takes too much once unpacked (#933). With `file`: that file would be larger than a reader loads. `'unreadable'`: the next open would leave `file` out for its depth or its values, so nothing was written (#1440). */
    public readonly reason?: 'inflated' | 'too-large' | 'unreadable',
  ) {
    super(message);
    this.name = 'ProjectFormatError';
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Checks one `runs/*.result.json`. Returns `null` when it is valid, or the reason why not —
 * callers that read a container (folder or zip) turn that reason into a `problems` entry instead
 * of refusing to open the project, exactly like an unreadable scenario.
 */
export function runProblem(run: unknown): ProjectFormatError | null {
  if (
    !isPlainObject(run) ||
    typeof run.id !== 'string' ||
    typeof run.scenarioName !== 'string' ||
    !isPlainObject(run.inputs) ||
    !isRevision(run.inputs.modelRevision) ||
    !isRevision(run.inputs.scenarioRevision) ||
    typeof run.inputs.xml !== 'string' ||
    !isPlainObject(run.inputs.scenario) ||
    !runResultSchema.safeParse(run.result).success
  ) {
    return new ProjectFormatError('LILA-RUN', 'a stored run has an invalid shape (id/scenarioName/inputs/result).');
  }
  const scenario = ScenarioSchema.safeParse(run.inputs.scenario);
  if (!scenario.success || scenario.data.model === undefined || scenario.data.run === undefined) {
    return new ProjectFormatError('LILA-RUN-INPUTS', 'a stored run keeps inputs that no longer describe a runnable scenario.');
  }
  return null;
}

/** The four fields a process carries, whether top-level or in `processes` (ADR-029). */
function isProcessContent(value: Record<string, unknown>): boolean {
  return (
    isPlainObject(value.model) &&
    typeof value.model.id === 'string' &&
    typeof value.model.name === 'string' &&
    typeof value.model.xml === 'string' &&
    isRevision(value.model.revision) &&
    isPlainObject(value.scenarios) &&
    Object.values(value.scenarios).every(isPlainObject) &&
    isPlainObject(value.scenarioRevisions) &&
    Object.values(value.scenarioRevisions).every(isRevision) &&
    Array.isArray(value.runs)
  );
}

/** A process id, when there is one (RM-01 § 3.2): the slug grammar. */
function isOptionalProcessId(value: unknown): boolean {
  return value === undefined || isProcessSlug(value);
}

/** `process` and `processes` of a repository document (ADR-029): shapes, unique slugs and unique process ids. */
function hasValidProcesses(value: Record<string, unknown>): boolean {
  if (value.process !== undefined) {
    if (
      !isPlainObject(value.process) ||
      !isProcessSlug(value.process.slug) ||
      typeof value.process.name !== 'string' ||
      !isOptionalProcessId(value.process.id)
    ) {
      return false;
    }
  }
  if (value.processes !== undefined) {
    if (!Array.isArray(value.processes)) return false;
    const valid = (p: unknown): boolean =>
      isPlainObject(p) && isProcessSlug(p.slug) && typeof p.name === 'string' && isOptionalProcessId(p.id) && isProcessContent(p);
    if (!value.processes.every(valid)) return false;
  }
  const all = processesOf(value as unknown as ProjectDocument);
  const slugs = all.map((p) => p.slug);
  const ids = all.flatMap((p) => (p.id !== undefined ? [p.id] : []));
  return new Set(slugs).size === slugs.length && new Set(ids).size === ids.length;
}

/** `formatVersion` and `catalog` (RM-01 § 1.3, § 2): valid objects, no type and id twice. */
function hasValidCatalog(value: Record<string, unknown>): boolean {
  if (value.formatVersion !== undefined && value.formatVersion !== 3) return false;
  if (value.catalog === undefined) return true;
  if (!Array.isArray(value.catalog) || !value.catalog.every((o) => catalogObjectProblem(o) === null)) return false;
  const keys = value.catalog.map((o: { type: string; id: string }) => `${o.type}/${o.id}`);
  return new Set(keys).size === keys.length;
}

/** `maps` (RM-02): valid maps, no id twice. */
function hasValidMaps(value: Record<string, unknown>): boolean {
  if (value.maps === undefined) return true;
  if (!Array.isArray(value.maps) || !value.maps.every(isMapDocument)) return false;
  return new Set(value.maps.map((m: { id: string }) => m.id)).size === value.maps.length;
}

/** `measurements` (RM-05 § 2): valid files, no KPI twice. */
function hasValidMeasurements(value: Record<string, unknown>): boolean {
  if (value.measurements === undefined) return true;
  if (!Array.isArray(value.measurements) || !value.measurements.every(isMeasurementFile)) return false;
  return new Set(value.measurements.map((f: { id: string }) => f.id)).size === value.measurements.length;
}

/** `quality` and `qualityRecords` (RM-10 §§ 2, 3.1): a valid switch, valid records, no type and id twice. */
function hasValidQuality(value: Record<string, unknown>): boolean {
  if (value.quality !== undefined && !isQualitySettings(value.quality)) return false;
  if (value.qualityRecords === undefined) return true;
  if (!Array.isArray(value.qualityRecords) || !value.qualityRecords.every(isQualityRecord)) return false;
  return new Set(value.qualityRecords.map((record: QualityRecord) => qualityRecordPath(record))).size === value.qualityRecords.length;
}

/** `versions` (RM-09 § 2): valid cards, no id twice. */
function hasValidVersions(value: Record<string, unknown>): boolean {
  if (value.versions === undefined) return true;
  if (!Array.isArray(value.versions) || !value.versions.every(isVersionCard)) return false;
  return new Set(value.versions.map((v: { id: string }) => v.id)).size === value.versions.length;
}

/** Structural validation; scenarios may hold drafts that do not validate yet. */
export function readProjectDocument(value: unknown): ProjectDocument {
  if (
    !isPlainObject(value) ||
    value.version !== 1 ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    !isProcessContent(value) ||
    !hasValidQuality(value) ||
    !hasValidProcesses(value) ||
    !hasValidCatalog(value) ||
    !hasValidMaps(value) ||
    !hasValidMeasurements(value) ||
    !hasValidVersions(value) ||
    versionContentFiles(value as unknown as ProjectDocument) === null
  ) {
    throw new ProjectFormatError('LILA-DOCUMENT', 'the value is not a Lila project document.');
  }
  if (
    value.problems !== undefined &&
    (!Array.isArray(value.problems) ||
      !value.problems.every((p) => isPlainObject(p) && typeof p.file === 'string' && typeof p.message === 'string'))
  ) {
    throw new ProjectFormatError('LILA-PROBLEMS', 'the project diagnostics have an invalid shape.');
  }
  for (const process of processesOf(value as unknown as ProjectDocument)) {
    for (const run of process.runs) {
      const problem = runProblem(run);
      if (problem !== null) throw problem;
    }
  }
  return value as unknown as ProjectDocument;
}
