/**
 * The catalog lint (#95, RM-01 § 3.4, RM-03 § 8.2): warnings computed from the usage index (§ 4) and
 * the reference fields of the objects, so the CLI and the MCP server report them identically.
 *
 * - `W-REF-SIN-CATALOGO`: a BPMN reference (`roleRef`, or the `ref` of a `lila:*Ref`/`lila:input`/
 *   `lila:output`, or of a supplier, a customer or an object used or made) whose id matches no object of the type it expects (RM-01 § 3.1). The reference
 *   stays in the file as it is; this only says so.
 * - `W-ACTIVIDAD-SIN-RESPONSABLE`: a task, sub-process or call activity without a
 *   `lila:responsibility type="R"`. Lila's own check: ADONIS documents none like it.
 *
 * The reference fields of the objects (`unitRef`, `ownerRef`…) get `W-REF-SIN-CATALOGO` too, and
 * `W-REF-DUPLICADA` for an id repeated in a list, and a risk whose assessment cannot be placed on
 * its scale gets one warning per cause (`objectWarnings`), and a product that contains itself gets
 * `W-PRODUCTO-CICLO` (RM-08 § 7). KPI measurement files (RM-05 § 9.2) get
 * theirs from `measurementWarnings`, and quality records (RM-10 § 9.1) from `qualityWarnings`.
 *
 * Only a version 3 repository is linted: a version 1 or 2 project has no catalog to check against,
 * and its typed ids get no warnings. Read-only and never fatal: these are warnings, not errors.
 */
import { annotatableElements, type AnnotatableElement } from '../bpmn/annotate.js';
import { messages, type Locale } from '../messages/index.js';
import { gridOf, hasMalformedDependsOn, hasMalformedExternal, readableField, type CatalogObject } from './catalog.js';
import { kpiUnitConversion, KPI_METRICS } from './catalog-values.js';
import { componentCycles } from './catalog-ops.js';
import { compareMeasurements, measurementLine, measurementPath, type Measurement } from './measurements.js';
import { hasMalformedPoolLinks, type PoolLinkUse } from './pool-links.js';
import { QUALITY_STATES, qualityEnabled, qualityFieldNames } from './quality.js';
import { recordLookups, recordModels, recordsByFile, type RecordModels } from './quality-list.js';
import { DATE_PAIRS, REQUIRED, STATE_FIELDS } from './quality-ops.js';
import { processesOf, processIds } from './repository.js';
import type { ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';
import { compareVersionCards, readVersion, versionPath, versionsOf, type ReadVersionFile } from './versions.js';
import {
  catalogKey,
  entryKey,
  REFERENCE_FIELDS,
  referencesOf,
  refOfEntry,
  isUnknownTyped,
  usageIndex,
  type CatalogUse,
  type Pause,
  type ProcessUse,
  type ReferenceTable,
  type UsageIndex,
} from './usage.js';

export type CatalogWarningCode =
  | 'W-REF-SIN-CATALOGO'
  | 'W-ACTIVIDAD-SIN-RESPONSABLE'
  | 'W-REF-DUPLICADA'
  | 'W-RIESGO-FUERA-DE-ESCALA'
  | 'W-RIESGO-EVALUACION-INCOMPLETA'
  | 'W-ENLACE-POOL'
  | 'W-UNIDAD-EXTERNA'
  | 'W-SISTEMA-DEPENDENCIA'
  | 'W-PRODUCTO-CICLO'
  | VersionCatalogWarning['code']
  | MeasurementCatalogWarning['code']
  | KpiCatalogWarning['code']
  | RecordCatalogWarning['code']
  | RecordLimitCatalogWarning['code'];

/** A warning about an element of a process. */
export interface ProcessCatalogWarning {
  readonly code: 'W-REF-SIN-CATALOGO' | 'W-ACTIVIDAD-SIN-RESPONSABLE';
  /** The process id (RM-01 § 3.2); absent only for a process that has none yet. */
  readonly process?: string;
  /** The slug of the process: what `lila validate --process` takes. */
  readonly slug: string;
  /** The BPMN id of the element. */
  readonly element: string;
  /** `W-REF-SIN-CATALOGO` only: the relation, as in the usage index (`responsibility:R`, `systemRef`…). */
  readonly relation?: string;
  /** `W-REF-SIN-CATALOGO` only: the type the reference expects. */
  readonly type?: string;
  /** `W-REF-SIN-CATALOGO` only: the id that matches no object. */
  readonly ref?: string;
  readonly message: string;
}

/** A warning about a reference field of a catalog object (RM-03 § 8.2). */
export interface ObjectCatalogWarning {
  readonly code: 'W-REF-SIN-CATALOGO' | 'W-REF-DUPLICADA';
  /** The object, as `<type>/<id>`. */
  readonly object: string;
  readonly field: string;
  /** The type the field expects. */
  readonly type: string;
  readonly ref: string;
  /** `W-REF-SIN-CATALOGO` only: another type that has the id. */
  readonly found?: string;
  readonly message: string;
}

/** A warning about the assessment of a risk (RM-03 § 8.2): kept as it is, not placeable. */
export interface AssessmentCatalogWarning {
  readonly code: 'W-RIESGO-FUERA-DE-ESCALA' | 'W-RIESGO-EVALUACION-INCOMPLETA';
  /** The risk, as `risk/<id>`. */
  readonly object: string;
  /** The first field of the cause: the value outside the scale or without its partner, or `scaleRef`. */
  readonly field: string;
  readonly message: string;
}

/** `unit.external` holds something that is not a boolean (RM-06 § 7): kept, and it counts as not marked. */
export interface ExternalUnitCatalogWarning {
  readonly code: 'W-UNIDAD-EXTERNA';
  /** The unit, as `unit/<id>`. */
  readonly object: string;
  readonly field: 'external';
  readonly message: string;
}

/** `system.dependsOnRefs` is not a list of ids, or lists the system itself (RM-07 § 5): kept as it is. */
export interface SystemDependencyCatalogWarning {
  readonly code: 'W-SISTEMA-DEPENDENCIA';
  /** The system, as `system/<id>`. */
  readonly object: string;
  readonly field: 'dependsOnRefs';
  readonly message: string;
}

/** A product that contains itself, directly or through its components (RM-08 § 7): kept and editable. */
export interface ProductCatalogWarning {
  readonly code: 'W-PRODUCTO-CICLO';
  /** The product, as `product/<id>`. */
  readonly object: string;
  readonly field: 'componentRefs';
  readonly message: string;
}

/** A warning about the `poolLinks` of a role (RM-03 § 8.2). */
export interface PoolLinkCatalogWarning {
  readonly code: 'W-ENLACE-POOL';
  /** The role, as `<type>/<id>`. */
  readonly object: string;
  readonly field: 'poolLinks';
  /** The pool key of the link; absent, with `process`, for a malformed value. */
  readonly ref?: string;
  readonly process?: string;
  readonly message: string;
}

/** A simulated KPI that can have no value: its unit, or a place it is linked from (RM-05 § 9.2). */
export interface KpiCatalogWarning {
  readonly code: 'W-KPI-METRICA';
  /** The KPI, as `kpi/<id>`. */
  readonly object: string;
  /** `unit`: the unit does not fit the metric. `metric`: the metric does not apply to the place. */
  readonly field: 'unit' | 'metric';
  /** `metric` only: the place. */
  readonly process?: string;
  readonly element?: string;
  readonly message: string;
}

/** A warning about a KPI measurement file (RM-05 § 9.2): loaded, and every entry kept. */
export interface MeasurementCatalogWarning {
  readonly code: 'W-MEDICION-SIN-KPI' | 'W-MEDICION-DUPLICADA' | 'W-MEDICION-CONFLICTO' | 'W-MEDICION-AMBITO';
  /** `records/kpi-observation/<KPI id>.json`. */
  readonly file: string;
  /** The place, of the last three: absent for the KPI as a whole. */
  readonly process?: string;
  readonly element?: string;
  /** `W-MEDICION-DUPLICADA` and `W-MEDICION-CONFLICTO` only. */
  readonly date?: string;
  /** How many measurements the warning is about: the `<n>` of its message. */
  readonly count: number;
  readonly message: string;
}

/** A warning about a quality record (RM-10 § 9.1): loaded, and kept as it is. */
export interface RecordCatalogWarning {
  readonly code: 'W-REGISTRO-AUSENTE' | 'W-REGISTRO-ESTADO' | 'W-REGISTRO-FECHAS';
  /** `records/quality-<audit|finding|action>/<id>.json`. */
  readonly file: string;
  readonly field: string;
  readonly message: string;
}

/** The warnings about quality records past the limit (RM-10 § 9.1). */
export interface RecordLimitCatalogWarning {
  readonly code: 'W-REGISTRO-LIMITE';
  /** How many are left out. */
  readonly count: number;
  readonly message: string;
}

export type CatalogWarning = ProcessCatalogWarning | ObjectCatalogWarning | AssessmentCatalogWarning | ExternalUnitCatalogWarning | SystemDependencyCatalogWarning | ProductCatalogWarning | PoolLinkCatalogWarning | KpiCatalogWarning | MeasurementCatalogWarning | VersionCatalogWarning | RecordCatalogWarning | RecordLimitCatalogWarning;

/** @internal The BPMN types `W-ACTIVIDAD-SIN-RESPONSABLE` looks at: tasks, sub-processes and call activities. */
export const ACTIVITY_TYPES: ReadonlySet<string> = new Set([
  'bpmn:Task',
  'bpmn:UserTask',
  'bpmn:ManualTask',
  'bpmn:ServiceTask',
  'bpmn:ScriptTask',
  'bpmn:BusinessRuleTask',
  'bpmn:SendTask',
  'bpmn:ReceiveTask',
  'bpmn:SubProcess',
  'bpmn:AdHocSubProcess',
  'bpmn:Transaction',
  'bpmn:CallActivity',
]);

function isProcessUse(use: CatalogUse): use is ProcessUse {
  return 'element' in use;
}

/** @internal `slug\nelement` of every element with a Responsible, resolved or not: one whose role is missing is still one. */
export function responsibleElements(usage: UsageIndex): Set<string> {
  const responsible = new Set<string>();
  for (const use of [...Object.values(usage.uses).flat(), ...usage.unresolved]) {
    if (isProcessUse(use) && use.relation === 'responsibility:R') responsible.add(`${use.slug}\n${use.element}`);
  }
  return responsible;
}

/**
 * @internal The activities of one model (its `annotatableElements`) and those of them with no
 * Responsible, in walk order: `W-ACTIVIDAD-SIN-RESPONSABLE`, shared with the repository summary (#926).
 */
export function activityWalk(
  elements: Readonly<Record<string, AnnotatableElement>>,
  slug: string,
  responsible: ReadonlySet<string>,
): { activities: number; without: string[] } {
  let activities = 0;
  const without: string[] = [];
  for (const [element, { type }] of Object.entries(elements)) {
    if (!ACTIVITY_TYPES.has(type)) continue;
    activities += 1;
    if (!responsible.has(`${slug}\n${element}`)) without.push(element);
  }
  return { activities, without };
}

/**
 * The assessment warnings of the risk `object` (RM-03 § 6.3), in field order. None for a risk whose
 * `scaleRef` matches no scale: its `W-REF-SIN-CATALOGO` is the one warning. A scale without a grid
 * says nothing about its range.
 */
function assessmentWarnings(
  object: CatalogObject,
  grids: ReadonlyMap<unknown, readonly [number, number] | null>,
  locale: Locale,
): AssessmentCatalogWarning[] {
  if (object.scaleRef !== undefined && !grids.has(object.scaleRef)) return [];
  const M = messages(locale).codes;
  const at = catalogKey(object);
  const warnings: AssessmentCatalogWarning[] = [];
  const incomplete = 'W-RIESGO-EVALUACION-INCOMPLETA';
  const valued = ['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'].some((f) => object[f] !== undefined);
  if (object.scaleRef === undefined && valued) {
    warnings.push({ code: incomplete, object: at, field: 'scaleRef', message: M['W-RIESGO-EVALUACION-INCOMPLETA/sin-escala'](at) });
  }
  const grid = grids.get(object.scaleRef);
  for (const pair of ['inherent', 'residual']) {
    const [first, second] = [`${pair}Likelihood`, `${pair}Impact`];
    const [likelihood, impact] = [object[first], object[second]];
    if ((likelihood === undefined) !== (impact === undefined)) {
      const [field, partner] = likelihood === undefined ? [second, first] : [first, second];
      warnings.push({ code: incomplete, object: at, field, message: M[incomplete](at, pair, field, partner) });
    } else if (grid && typeof likelihood === 'number' && typeof impact === 'number' && (likelihood > grid[0] || impact > grid[1])) {
      const code = 'W-RIESGO-FUERA-DE-ESCALA';
      warnings.push({ code, object: at, field: likelihood > grid[0] ? first : second, message: M[code](at, pair, likelihood, impact, String(object.scaleRef)) });
    }
  }
  return warnings;
}

/**
 * The warnings of the reference fields of the objects of `catalog`, in catalog (array) order, then
 * field order, then list order: `W-REF-SIN-CATALOGO` for an id that matches no object of the type
 * the field expects, `W-REF-DUPLICADA` for an id a list repeats (in `relatesTo`, with the same
 * label). One of each per field and id. A
 * risk's assessment warnings, and a product's loop, follow those of its references.
 */
export function objectWarnings(
  catalog: readonly CatalogObject[],
  options: { readonly table?: ReferenceTable | undefined; readonly locale?: Locale | undefined } = {},
): CatalogWarning[] {
  const table = options.table ?? REFERENCE_FIELDS;
  const M = messages(options.locale ?? 'en').codes;
  const typesOf = new Map<string, string>();
  const keys = new Set<string>();
  /** The grid of each scale, by id: computed once, not once per risk. */
  const grids = new Map<unknown, readonly [number, number] | null>();
  for (const object of catalog) {
    keys.add(catalogKey(object));
    if (object.type === 'risk-scale') grids.set(object.id, gridOf(object));
    if (!typesOf.has(object.id)) typesOf.set(object.id, object.type);
  }
  const loops = componentCycles(catalog);
  const warnings: CatalogWarning[] = [];
  for (const object of catalog) {
    const at = catalogKey(object);
    const repeated = new Map<string, Set<unknown>>();
    for (const { field, type, id: ref } of referencesOf(object, table)) {
      const base = { object: at, field, type, ref };
      if (!keys.has(catalogKey({ type, id: ref }))) {
        const found = typesOf.get(ref);
        warnings.push({
          code: 'W-REF-SIN-CATALOGO',
          ...base,
          ...(found === undefined ? {} : { found }),
          message: M['W-REF-SIN-CATALOGO/objeto'](at, field, ref, type, found),
        });
      }
      let twice = repeated.get(field);
      if (twice === undefined) {
        const value = object[field];
        const seen = new Set<unknown>();
        twice = new Set<unknown>();
        const entries = table[object.type]![field]!.many === 'entries';
        for (const entry of Array.isArray(value) ? (value as unknown[]) : []) {
          // The same `ref` with another label is another relation (RM-08 § 3.3).
          const key = entries ? entryKey(entry) : entry;
          if (seen.has(key)) twice.add(entries ? refOfEntry(entry) : entry);
          else if (key !== null) seen.add(key);
        }
        repeated.set(field, twice);
      }
      if (twice.has(ref)) warnings.push({ code: 'W-REF-DUPLICADA', ...base, message: M['W-REF-DUPLICADA'](at, field, ref) });
    }
    if (hasMalformedExternal(object)) {
      warnings.push({ code: 'W-UNIDAD-EXTERNA', object: at, field: 'external', message: M['W-UNIDAD-EXTERNA'](at) });
    }
    if (object.type === 'system') {
      const warn = (message: string): void => {
        warnings.push({ code: 'W-SISTEMA-DEPENDENCIA', object: at, field: 'dependsOnRefs', message });
      };
      if (hasMalformedDependsOn(object)) warn(M['W-SISTEMA-DEPENDENCIA'](at));
      const value = object['dependsOnRefs'];
      if (Array.isArray(value) && value.includes(object.id)) warn(M['W-SISTEMA-DEPENDENCIA/propio'](at));
    }
    if (object.type === 'product' && loops.has(object.id)) {
      warnings.push({ code: 'W-PRODUCTO-CICLO', object: at, field: 'componentRefs', message: M['W-PRODUCTO-CICLO'](at) });
    }
    if (object.type === 'risk') warnings.push(...assessmentWarnings(object, grids, options.locale ?? 'en'));
  }
  return warnings;
}

/** @internal A case of `W-ENLACE-POOL`: a malformed value (no `link`), or a link that does not resolve. */
export interface BrokenPoolLink {
  readonly role: CatalogObject;
  readonly link?: PoolLinkUse;
  readonly reason: 'malformed' | 'process' | 'pool';
}

/** @internal The cases of `W-ENLACE-POOL`, in catalog order and then link order. `links` is `UsageIndex.poolLinks`. */
export function brokenPoolLinks(document: ProjectDocument, links: readonly PoolLinkUse[]): BrokenPoolLink[] {
  const processes = new Set(processesOf(document).map((p) => p.id));
  const byRole = new Map<string, PoolLinkUse[]>();
  for (const link of links) {
    if (link.resolved) continue;
    const list = byRole.get(link.role);
    if (list === undefined) byRole.set(link.role, [link]);
    else list.push(link);
  }
  return (document.catalog ?? []).flatMap((role): BrokenPoolLink[] => {
    if (role.type !== 'role') return [];
    if (hasMalformedPoolLinks(role)) return [{ role, reason: 'malformed' }];
    return (byRole.get(role.id) ?? []).map((link) => ({ role, link, reason: processes.has(link.process) ? 'pool' : 'process' }));
  });
}

/**
 * `W-ENLACE-POOL` (RM-03 § 8.2), in catalog order and then link order: a malformed value, or a
 * link whose process or pool does not exist. `links` is `UsageIndex.poolLinks`. A link may name any
 * process, so `document` is the whole repository (it reads no model).
 */
export function poolLinkWarnings(document: ProjectDocument, links: readonly PoolLinkUse[], locale: Locale): CatalogWarning[] {
  const M = messages(locale).codes;
  return brokenPoolLinks(document, links).map(({ role, link, reason }): CatalogWarning => {
    const base = { code: 'W-ENLACE-POOL', object: catalogKey(role), field: 'poolLinks' } as const;
    if (link === undefined) return { ...base, message: M['W-ENLACE-POOL/formato'](base.object) };
    const { process, pool } = link;
    return {
      ...base,
      ref: pool,
      process,
      message: reason === 'pool' ? M['W-ENLACE-POOL/recurso'](base.object, process, pool) : M['W-ENLACE-POOL/proceso'](base.object, pool, process),
    };
  });
}

/**
 * `W-KPI-METRICA` for the simulated KPIs with a metric, in catalog order: the unit, then each linked
 * place of the wrong level, as `usage` lists them. A money unit depends on the run: never a warning.
 * On its own for the app's KPI board, which reads a repository with unreadable processes (#968).
 */
export function kpiWarnings(document: ProjectDocument, usage: UsageIndex, locale: Locale): KpiCatalogWarning[] {
  const M = messages(locale).codes;
  const roots = new Map(processesOf(document).map((p) => [p.id, new Set(processIds(p.model.xml))]));
  const warnings: KpiCatalogWarning[] = [];
  for (const kpi of document.catalog ?? []) {
    if (kpi.type !== 'kpi' || readableField(kpi, 'source') !== 'simulated') continue;
    const metric = readableField(kpi, 'metric') as keyof typeof KPI_METRICS | undefined;
    if (metric === undefined) continue;
    const object = catalogKey(kpi);
    const unit = readableField(kpi, 'unit') as string | undefined;
    const money = KPI_METRICS[metric] === 'money';
    if (!money && kpiUnitConversion(metric, unit) === undefined) {
      warnings.push({ code: 'W-KPI-METRICA', object, field: 'unit', message: M['W-KPI-METRICA/unidad'](kpi.id, unit ?? '', metric) });
    }
    const seen = new Set<string>();
    for (const use of Object.hasOwn(usage.uses, object) ? usage.uses[object]! : []) {
      if (!isProcessUse(use) || use.relation !== 'kpiRef') continue;
      const { process } = use;
      const element = roots.get(process)?.has(use.element) === true ? undefined : use.element;
      if ((element === undefined) === metric.startsWith('process.')) continue;
      const key = JSON.stringify([process ?? use.slug, element ?? null]);
      if (seen.has(key)) continue;
      seen.add(key);
      const label = process ?? use.slug;
      warnings.push({
        code: 'W-KPI-METRICA',
        object,
        field: 'metric',
        ...(process === undefined ? {} : { process }),
        ...(element === undefined ? {} : { element }),
        message: M['W-KPI-METRICA/nivel'](kpi.id, metric, label, element),
      });
    }
  }
  return warnings;
}

/** `list` in runs of consecutive entries `same` puts together. */
function runsOf(list: readonly Measurement[], same: (a: Measurement, b: Measurement) => boolean): Measurement[][] {
  const runs: Measurement[][] = [];
  for (const entry of list) {
    const last = runs.at(-1);
    if (last !== undefined && same(last[0]!, entry)) last.push(entry);
    else runs.push([entry]);
  }
  return runs;
}

/**
 * The warnings of the KPI measurement files of `document` (RM-05 § 9.2), by file: no such KPI, then
 * equal and different entries of one identity, in canonical order, then one per place that is not in
 * the repository. `document` must hold every process: a place is looked for in all of them. A
 * process whose model cannot be read says nothing about its elements.
 */
export async function measurementWarnings(
  document: ProjectDocument,
  options: { readonly locale?: Locale | undefined; readonly pause?: Pause | undefined } = {},
): Promise<MeasurementCatalogWarning[]> {
  const M = messages(options.locale ?? 'en').codes;
  const kpis = new Set((document.catalog ?? []).flatMap((o) => (o.type === 'kpi' ? [o.id] : [])));
  const models = new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p.model.xml] as const])));
  /** The elements of each process a measurement names, read once; `null` when its model cannot be. */
  const elements = new Map<string, Readonly<Record<string, AnnotatableElement>> | null>();
  const isThere = async ({ process, element }: Measurement): Promise<boolean> => {
    if (process === undefined) return true;
    const xml = models.get(process);
    if (xml === undefined || element === undefined) return xml !== undefined;
    let found = elements.get(process);
    if (found === undefined) {
      // A model per process: a page stays responsive between them.
      await options.pause?.();
      elements.set(process, (found = await annotatableElements(xml).catch(() => null)));
    }
    // A measurement of the process itself has no `element` (RM-05 § 2.3): its id is not an element's.
    return found === null || (Object.hasOwn(found, element) && found[element]!.type !== 'bpmn:Process');
  };
  const warnings: MeasurementCatalogWarning[] = [];
  for (const { id, measurements } of document.measurements ?? []) {
    const file = measurementPath(id);
    const total = measurements.length;
    if (total > 0 && !kpis.has(id)) warnings.push({ code: 'W-MEDICION-SIN-KPI', file, count: total, message: M['W-MEDICION-SIN-KPI'](file, id, total) });
    const sorted = [...measurements].sort(compareMeasurements);
    const placeOf = ({ process, element }: Measurement) => ({ ...(process === undefined ? {} : { process }), ...(element === undefined ? {} : { element }) });
    for (const same of runsOf(sorted, (a, b) => compareMeasurements(a, b) === 0)) {
      if (same.length === 1) continue;
      const { date } = same[0]!;
      const times = new Map<string, number>();
      for (const entry of same) times.set(measurementLine(entry), (times.get(measurementLine(entry)) ?? 0) + 1);
      for (const count of times.values()) {
        if (count > 1) warnings.push({ code: 'W-MEDICION-DUPLICADA', file, ...placeOf(same[0]!), date, count, message: M['W-MEDICION-DUPLICADA'](file, count, date) });
      }
      if (times.size > 1) {
        warnings.push({ code: 'W-MEDICION-CONFLICTO', file, ...placeOf(same[0]!), date, count: times.size, message: M['W-MEDICION-CONFLICTO'](file, times.size, date) });
      }
    }
    for (const place of runsOf(sorted, (a, b) => a.process === b.process && a.element === b.element)) {
      const [first] = place as [Measurement];
      if (await isThere(first)) continue;
      const count = place.length;
      warnings.push({ code: 'W-MEDICION-AMBITO', file, ...placeOf(first), count, message: M['W-MEDICION-AMBITO'](file, count, first.process!, first.element) });
    }
  }
  return warnings;
}

/** The most warnings about quality records before `W-REGISTRO-LIMITE` (RM-10 § 9.1). */
const MAX_RECORD_WARNINGS = 1000;

/**
 * The warnings of the quality records of `document` (RM-10 § 9.1), none while they are off: by file,
 * then in the order of the table of § 9.1 and of the fields of § 2.2. `document` must hold every
 * process. `models` is `recordModels` of the caller that reads versions too; without it only the
 * working drafts are read, and an element of a version says nothing.
 */
export async function qualityWarnings(
  document: ProjectDocument,
  options: { readonly locale?: Locale | undefined; readonly models?: RecordModels | undefined } = {},
): Promise<(RecordCatalogWarning | RecordLimitCatalogWarning)[]> {
  if (!qualityEnabled(document)) return [];
  const M = messages(options.locale ?? 'en').codes;
  const lookups = recordLookups(document, options.models ?? (await recordModels(document)));
  const records = recordsByFile(document);

  /** The ids of the open actions of each finding, in code unit order. */
  const open = new Map<string, string[]>();
  for (const [, record] of records) {
    if (record.type !== 'quality-action' || record.state !== QUALITY_STATES[record.type][0]) continue;
    for (const id of new Set((record.findingRefs as readonly string[] | undefined) ?? [])) {
      const actions = open.get(id);
      if (actions === undefined) open.set(id, [record.id]);
      else actions.push(record.id);
    }
  }

  const warnings: (RecordCatalogWarning | RecordLimitCatalogWarning)[] = [];
  let leftOut = 0;
  const warn = (code: RecordCatalogWarning['code'], file: string, field: string, message: () => string): void => {
    if (warnings.length < MAX_RECORD_WARNINGS) warnings.push({ code, file, field, message: message() });
    else leftOut += 1;
  };
  for (const [file, record] of records) {
    const names = qualityFieldNames(record.type);
    const missing = (field: string, target: string): void => warn('W-REGISTRO-AUSENTE', file, field, () => M['W-REGISTRO-AUSENTE'](file, field, target));

    const targets = new Set<string>();
    for (const entry of record.about ?? []) {
      const target = lookups.missingTarget(entry);
      if (target !== null) targets.add(target);
    }
    for (const target of targets) missing('about', target);
    const refs = (field: string, type: string, has: (id: string) => boolean): void => {
      const value = names.includes(field) ? record[field] : undefined;
      for (const id of new Set(value === undefined ? [] : ([value].flat() as string[]))) {
        if (!has(id)) missing(field, `${type}/${id}`);
      }
    };
    refs('auditRef', 'quality-audit', (id) => lookups.record('quality-audit', id) !== undefined);
    refs('findingRefs', 'quality-finding', (id) => lookups.record('quality-finding', id) !== undefined);
    refs('ownerRef', 'role', (id) => lookups.object('role', id) !== undefined);
    refs('evidenceRefs', 'document', (id) => lookups.object('document', id) !== undefined);

    const required = REQUIRED[record.type][record.state] ?? [];
    const misfit = STATE_FIELDS.find((field) => names.includes(field) && required.includes(field) === (record[field] === undefined));
    if (misfit !== undefined) warn('W-REGISTRO-ESTADO', file, misfit, () => M['W-REGISTRO-ESTADO'](file, misfit, record.state));

    for (const [first, second] of DATE_PAIRS) {
      if (!names.includes(first) || !names.includes(second)) continue;
      const [low, high] = [record[first] as string | undefined, record[second] as string | undefined];
      if (low !== undefined && high !== undefined && high < low) {
        warn('W-REGISTRO-FECHAS', file, second, () => M['W-REGISTRO-FECHAS'](file, second, first));
      }
    }

    if (record.type === 'quality-finding' && record.state !== QUALITY_STATES[record.type][0]) {
      for (const action of open.get(record.id) ?? []) {
        warn('W-REGISTRO-ESTADO', file, 'state', () => M['W-REGISTRO-ESTADO/accion'](file, record.state, action));
      }
    }
  }
  if (leftOut > 0) warnings.push({ code: 'W-REGISTRO-LIMITE', count: leftOut, message: M['W-REGISTRO-LIMITE'](leftOut) });
  return warnings;
}

/**
 * The catalog warnings of `document`, in process order; inside a process, its unresolved references
 * in the order the usage index lists them, then its activities without a Responsible, each in the
 * order the model is walked (flow elements, a sub-process's content right after it, then lanes).
 * Every `bpmn:process` of the model counts, pools that are not simulated included. The object
 * warnings (`objectWarnings`), which are of the whole repository, follow, then `W-ENLACE-POOL`, `W-KPI-METRICA`, `measurementWarnings` and `qualityWarnings`. `[]` for a
 * version 1 or 2 document. `index` is `usageIndex(document)` when the caller already has it.
 * Throws `AnnotationContentLossError` where `usageIndex` would.
 */
export async function lintCatalog(
  document: ProjectDocument,
  index?: UsageIndex,
  options: { readonly locale?: Locale | undefined } = {},
): Promise<CatalogWarning[]> {
  if (formatVersionOf(document) !== 3) return [];
  const M = messages(options.locale ?? 'en').codes;
  const usage = index ?? (await usageIndex(document));

  const responsible = responsibleElements(usage);

  const warnings: CatalogWarning[] = [];
  for (const process of processesOf(document)) {
    const label = process.id ?? process.slug;
    const where = { ...(process.id !== undefined ? { process: process.id } : {}), slug: process.slug };
    const seen = new Set<string>();
    for (const use of usage.unresolved) {
      if (!isProcessUse(use) || use.slug !== process.slug) continue;
      const key = JSON.stringify([use.element, use.relation, use.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      warnings.push({
        code: 'W-REF-SIN-CATALOGO',
        ...where,
        element: use.element,
        relation: use.relation,
        type: use.type,
        ref: use.id,
        message: isUnknownTyped(use.relation)
          ? M[/^(uses|makes):/.test(use.relation) ? 'W-REF-SIN-CATALOGO/tipo-objeto' : 'W-REF-SIN-CATALOGO/tipo'](label, use.element, use.relation, use.id)
          : M['W-REF-SIN-CATALOGO'](label, use.element, use.relation, use.id, use.type),
      });
    }
    const elements = await annotatableElements(process.model.xml);
    for (const element of activityWalk(elements, process.slug, responsible).without) {
      warnings.push({
        code: 'W-ACTIVIDAD-SIN-RESPONSABLE',
        ...where,
        element,
        message: M['W-ACTIVIDAD-SIN-RESPONSABLE'](label, element),
      });
    }
  }
  return [
    ...warnings,
    ...objectWarnings(document.catalog ?? [], { locale: options.locale }),
    ...poolLinkWarnings(document, usage.poolLinks, options.locale ?? 'en'),
    ...kpiWarnings(document, usage, options.locale ?? 'en'),
    ...(await measurementWarnings(document, options)),
    ...(await qualityWarnings(document, options)),
  ];
}

/** A warning about saved versions (RM-09 § 2.4): a frozen file of one, or two released of one process. */
export type VersionCatalogWarning =
  | { readonly code: 'W-VERSION-CAMBIADA' | 'W-VERSION-INCOMPLETA'; readonly file: string; readonly version: string; readonly message: string }
  | { readonly code: 'W-VERSION-LIBERADAS'; readonly process: string; readonly versions: readonly string[]; readonly message: string };

/**
 * The warnings of § 2.4, reading every frozen file of every version: one per damaged file, by version
 * id and then in the order of `files`; then one per process with more than one released version, by
 * process id. Expiry is never warned: the output would depend on the day.
 */
export async function versionWarnings(
  document: ProjectDocument,
  read: ReadVersionFile,
  options: { readonly locale?: Locale | undefined } = {},
): Promise<VersionCatalogWarning[]> {
  const M = messages(options.locale ?? 'en').codes;
  const warnings: VersionCatalogWarning[] = [];
  const released = new Map<string, string[]>();
  for (const { id, process, state } of [...(document.versions ?? [])].sort(compareVersionCards)) {
    for (const { name, integrity } of (await readVersion(document, read, id)).files) {
      if (integrity === 'ok') continue;
      const code = integrity === 'changed' ? 'W-VERSION-CAMBIADA' : 'W-VERSION-INCOMPLETA';
      const file = versionPath(id);
      warnings.push({ code, file, version: id, message: M[code](file, name) });
    }
    if (state !== 'released') continue;
    const ids = released.get(process);
    if (ids === undefined) released.set(process, [id]);
    else ids.push(id);
  }
  const names = new Map(processesOf(document).map((p) => [p.id, p.name]));
  for (const process of [...released.keys()].sort()) {
    const versions = released.get(process)!;
    if (versions.length < 2) continue;
    // A process that is gone is named as its newest released version froze it.
    const name = names.get(process) ?? versionsOf(document, process).find((card) => card.state === 'released')!.processName;
    const message = M['W-VERSION-LIBERADAS'](versions.length, name.trim() === '' ? process : name, versions.join(', '));
    warnings.push({ code: 'W-VERSION-LIBERADAS', process, versions, message });
  }
  return warnings;
}
