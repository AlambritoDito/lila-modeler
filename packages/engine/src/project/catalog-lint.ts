/**
 * The catalog lint (#95, RM-01 § 3.4, RM-03 § 8.2): warnings computed from the usage index (§ 4) and
 * the reference fields of the objects, so the CLI and the MCP server report them identically.
 *
 * - `W-REF-SIN-CATALOGO`: a BPMN reference (`roleRef`, or the `ref` of a `lila:*Ref`/`lila:input`/
 *   `lila:output`) whose id matches no object of the type it expects (RM-01 § 3.1). The reference
 *   stays in the file as it is; this only says so.
 * - `W-ACTIVIDAD-SIN-RESPONSABLE`: a task, sub-process or call activity without a
 *   `lila:responsibility type="R"`. Lila's own check: ADONIS documents none like it.
 *
 * The reference fields of the objects (`unitRef`, `ownerRef`…) get `W-REF-SIN-CATALOGO` too, and
 * `W-REF-DUPLICADA` for an id repeated in a list, and a risk whose assessment cannot be placed on
 * its scale gets one warning per cause (`objectWarnings`).
 *
 * Only a version 3 repository is linted: a version 1 or 2 project has no catalog to check against,
 * and its typed ids get no warnings. Read-only and never fatal: these are warnings, not errors.
 */
import { annotatableElements, type AnnotatableElement } from '../bpmn/annotate.js';
import { messages, type Locale } from '../messages/index.js';
import { gridOf, type CatalogObject } from './catalog.js';
import { hasMalformedPoolLinks, type PoolLinkUse } from './pool-links.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';
import {
  catalogKey,
  REFERENCE_FIELDS,
  referencesOf,
  usageIndex,
  type CatalogUse,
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
  | 'W-ENLACE-POOL';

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

export type CatalogWarning = ProcessCatalogWarning | ObjectCatalogWarning | AssessmentCatalogWarning | PoolLinkCatalogWarning;

/** The BPMN types `W-ACTIVIDAD-SIN-RESPONSABLE` looks at: tasks, sub-processes and call activities. */
const ACTIVITY_TYPES: ReadonlySet<string> = new Set([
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
 * the field expects, `W-REF-DUPLICADA` for an id a list repeats. One of each per field and id. A
 * risk's assessment warnings follow those of its references.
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
        for (const entry of Array.isArray(value) ? value : []) (seen.has(entry) ? twice : seen).add(entry);
        repeated.set(field, twice);
      }
      if (twice.has(ref)) warnings.push({ code: 'W-REF-DUPLICADA', ...base, message: M['W-REF-DUPLICADA'](at, field, ref) });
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
 * link whose process or pool does not exist. `links` is `UsageIndex.poolLinks`.
 */
function poolLinkWarnings(document: ProjectDocument, links: readonly PoolLinkUse[], locale: Locale): CatalogWarning[] {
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
 * The catalog warnings of `document`, in process order; inside a process, its unresolved references
 * in the order the usage index lists them, then its activities without a Responsible, each in the
 * order the model is walked (flow elements, a sub-process's content right after it, then lanes).
 * Every `bpmn:process` of the model counts, pools that are not simulated included. The object
 * warnings (`objectWarnings`), which are of the whole repository, follow, then `W-ENLACE-POOL`. `[]` for a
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
      const key = `${use.element}\n${use.relation}\n${use.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      warnings.push({
        code: 'W-REF-SIN-CATALOGO',
        ...where,
        element: use.element,
        relation: use.relation,
        type: use.type,
        ref: use.id,
        message: M['W-REF-SIN-CATALOGO'](label, use.element, use.relation, use.id, use.type),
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
  ];
}
