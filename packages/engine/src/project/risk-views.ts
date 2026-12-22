/**
 * The views of risks and controls (RM-03 § 6.3–6.5, § 11; #799): the assessment state of a risk, the
 * heatmap, the risk–control matrix, the coverage lists and the register of a process. The app, the
 * CLI, the MCP server and the exports call these, so they cannot disagree. Derived, never stored;
 * pure: no `node:*`, no clock. Lists of objects are ordered by name (`en` collation), then id.
 */
import { annotatableElements, type AnnotatableElement } from '../bpmn/annotate.js';
import { catalogFieldProblems, isLevels, type CatalogObject } from './catalog.js';
import { CatalogError } from './catalog-ops.js';
import { processesOf } from './repository.js';
import type { ProcessDocument, ProjectDocument } from './types.js';
import { referencesOf, type Pause, type UsageIndex } from './usage.js';

export type RiskBasis = 'inherent' | 'residual';

/** The state of one risk on one basis (RM-03 § 6.3, § 6.5). `score` and `band` only when `placed`. */
export interface RiskAssessment {
  readonly state: 'placed' | 'not-assessed' | 'not-placeable' | 'scale-not-in-catalog';
  /** Only for `not-placeable`. */
  readonly reason?: 'outside' | 'incomplete' | 'no-scale' | 'no-grid';
  readonly likelihood?: number;
  readonly impact?: number;
  readonly score?: number;
  /** `null` when the scale has no bands. */
  readonly band?: string | null;
}

export interface HeatmapCell {
  readonly likelihood: number;
  readonly impact: number;
  readonly score: number;
  readonly band: string | null;
  readonly risks: readonly string[];
}

export interface RiskHeatmapOptions {
  /** The id of a `risk-scale`. */
  readonly scale: string;
  readonly basis: RiskBasis;
  /** Restricts the view to these risks. */
  readonly risks?: readonly string[] | undefined;
}

export interface RiskHeatmap {
  readonly scale: string;
  readonly basis: RiskBasis;
  /** `cells[likelihood - 1][impact - 1]`; `[]` for a scale without a grid. */
  readonly cells: readonly (readonly HeatmapCell[])[];
  readonly notAssessed: readonly string[];
  readonly notPlaceable: readonly string[];
  readonly unresolvedScale: readonly string[];
}

/** Above this many risk × control cells the matrix is returned without them (`truncated`). */
export const MATRIX_CELLS = 1_000_000;

export interface RiskControlMatrix {
  readonly risks: readonly { readonly id: string; readonly name: string }[];
  readonly controls: readonly { readonly id: string; readonly name: string }[];
  /** `cells[r][c]`: the risk `risks[r]` lists the control `controls[c]`. `[]` when `truncated`. */
  readonly cells: readonly (readonly boolean[])[];
  /** `true` when there are more than `MATRIX_CELLS` cells: they are left out, the lists are whole. */
  readonly truncated?: true;
  readonly unresolved: readonly { readonly risk: string; readonly control: string }[];
  readonly risksWithoutControls: readonly string[];
  readonly controlsWithoutRisks: readonly string[];
}

/** A `lila:riskRef` or `lila:controlRef`; `name` absent when no object of that type has the id. */
export interface RiskViewRef {
  readonly id: string;
  readonly name?: string;
  readonly resolved: boolean;
}

export interface RiskCoverageProcess {
  /** The process id (RM-01 § 3.2); absent in a version 1 or 2 document. */
  readonly process?: string;
  readonly slug: string;
  readonly elementsWithoutControl: readonly {
    readonly element: string;
    readonly name: string;
    /** `true` for the `bpmn:process` itself, which a pool that refers to it counts as (#908). */
    readonly processLevel: boolean;
    readonly risks: readonly RiskViewRef[];
  }[];
}

export interface ProcessRegister {
  readonly process?: string;
  readonly slug: string;
  readonly processLevel: { readonly risks: readonly RiskViewRef[]; readonly controls: readonly RiskViewRef[] };
  readonly elements: readonly {
    readonly element: string;
    readonly name: string;
    readonly risks: readonly RiskViewRef[];
    readonly controls: readonly RiskViewRef[];
  }[];
}

const collator = new Intl.Collator('en', { sensitivity: 'base' });
const byText = (a: string, aId: string, b: string, bId: string): number => collator.compare(a, b) || (aId < bId ? -1 : aId > bId ? 1 : 0);
/** @internal The order of every list of objects here: name (`en` collation), then id. */
export const byName = (a: CatalogObject, b: CatalogObject): number => byText(a.name, a.id, b.name, b.id);

interface Scale {
  /** Likelihood and impact level counts; absent on a read-only scale without a grid (RM-03 § 2.6). */
  readonly grid?: readonly [number, number];
  readonly bands: readonly { readonly name: string; readonly from: number }[];
}

interface CatalogIndex {
  readonly risks: ReadonlyMap<string, CatalogObject>;
  readonly controls: ReadonlyMap<string, CatalogObject>;
  readonly scales: ReadonlyMap<unknown, Scale>;
}

/** One index per catalog array, so a caller that asks risk by risk does not scan the catalog each time. */
const indexes = new WeakMap<readonly CatalogObject[], CatalogIndex>();

function indexOf(catalog: readonly CatalogObject[]): CatalogIndex {
  let index = indexes.get(catalog);
  if (index !== undefined) return index;
  const risks = new Map<string, CatalogObject>();
  const controls = new Map<string, CatalogObject>();
  const scales = new Map<unknown, Scale>();
  for (const object of catalog) {
    if (object.type === 'risk') risks.set(object.id, object);
    else if (object.type === 'control') controls.set(object.id, object);
    else if (object.type === 'risk-scale') {
      const { likelihoodLevels: likelihood, impactLevels: impact, bands } = object;
      const broken = catalogFieldProblems(object).some((problem) => problem.startsWith('"bands" '));
      scales.set(object.id, {
        ...(isLevels(likelihood) && isLevels(impact) ? { grid: [likelihood.length, impact.length] as const } : {}),
        bands: broken || bands === undefined ? [] : (bands as Scale['bands']),
      });
    }
  }
  index = { risks, controls, scales };
  indexes.set(catalog, index);
  return index;
}

const bandOf = (scale: Scale, score: number): string | null => scale.bands.filter((band) => band.from <= score).at(-1)?.name ?? null;

function assess(risk: CatalogObject, scales: CatalogIndex['scales'], basis: RiskBasis): RiskAssessment {
  const [likelihood, impact] = [risk[`${basis}Likelihood`], risk[`${basis}Impact`]];
  const stored = {
    ...(typeof likelihood === 'number' ? { likelihood } : {}),
    ...(typeof impact === 'number' ? { impact } : {}),
  };
  const scale = scales.get(risk.scaleRef);
  if (risk.scaleRef !== undefined && scale === undefined) return { state: 'scale-not-in-catalog', ...stored };
  if (likelihood === undefined && impact === undefined) return { state: 'not-assessed' };
  const not = (reason: NonNullable<RiskAssessment['reason']>): RiskAssessment => ({ state: 'not-placeable', reason, ...stored });
  if (scale === undefined) return not('no-scale');
  if (likelihood === undefined || impact === undefined) return not('incomplete');
  if (scale.grid === undefined) return not('no-grid');
  const inside = (value: unknown, levels: number): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= levels;
  if (!inside(likelihood, scale.grid[0]) || !inside(impact, scale.grid[1])) return not('outside');
  const score = likelihood * impact;
  return { state: 'placed', likelihood, impact, score, band: bandOf(scale, score) };
}

/** The § 6.3/§ 6.5 state of the risk `riskId` on `basis`; a `RangeError` for an id that is no risk. */
export function riskAssessment(catalog: readonly CatalogObject[], riskId: string, basis: RiskBasis): RiskAssessment {
  const { risks, scales } = indexOf(catalog);
  const risk = risks.get(riskId);
  if (risk === undefined) throw new RangeError(`no risk has the id "${riskId}".`);
  return assess(risk, scales, basis);
}

/**
 * The four sets of RM-03 § 6.5 for one scale and basis. A `scale` that names no `risk-scale` is
 * refused with a `CatalogError` (`LILA-CATALOG`, reason `no-reference`).
 */
export function riskHeatmap(catalog: readonly CatalogObject[], options: RiskHeatmapOptions): RiskHeatmap {
  const { scale: id, basis } = options;
  const { risks, scales } = indexOf(catalog);
  const scale = scales.get(id);
  if (scale === undefined) throw new CatalogError({ reason: 'no-reference', field: 'scale', type: 'risk-scale', id });
  const [rows, columns] = scale.grid ?? [0, 0];
  const cells = Array.from({ length: rows }, (_, l) =>
    Array.from({ length: columns }, (_, i) => {
      const score = (l + 1) * (i + 1);
      return { likelihood: l + 1, impact: i + 1, score, band: bandOf(scale, score), risks: [] as string[] };
    }),
  );
  const notAssessed: string[] = [];
  const notPlaceable: string[] = [];
  const unresolvedScale: string[] = [];
  const only = options.risks === undefined ? undefined : new Set(options.risks);
  for (const risk of [...risks.values()].sort(byName)) {
    if (only !== undefined && !only.has(risk.id)) continue;
    const at = assess(risk, scales, basis);
    if (at.state === 'scale-not-in-catalog') unresolvedScale.push(risk.id);
    else if (risk.scaleRef !== undefined && risk.scaleRef !== id) continue;
    else if (at.state === 'placed') cells[at.likelihood! - 1]![at.impact! - 1]!.risks.push(risk.id);
    else (at.state === 'not-assessed' ? notAssessed : notPlaceable).push(risk.id);
  }
  return { scale: id, basis, cells, notAssessed, notPlaceable, unresolvedScale };
}

/** Rows every risk, columns every control: which risk lists which control. BPMN placement plays no part. */
export function riskControlMatrix(catalog: readonly CatalogObject[]): RiskControlMatrix {
  const index = indexOf(catalog);
  const risks = [...index.risks.values()].sort(byName);
  const controls = [...index.controls.values()].sort(byName);
  const column = new Map(controls.map((control, at) => [control.id, at]));
  const truncated = risks.length * controls.length > MATRIX_CELLS;
  const listed = new Set<string>();
  const unresolved: { risk: string; control: string }[] = [];
  const risksWithoutControls: string[] = [];
  const cells: boolean[][] = [];
  for (const risk of risks) {
    const row = truncated ? undefined : new Array<boolean>(controls.length).fill(false);
    let resolved = false;
    for (const { field, id } of referencesOf(risk)) {
      if (field !== 'controlRefs') continue;
      const at = column.get(id);
      if (at === undefined) {
        unresolved.push({ risk: risk.id, control: id });
        continue;
      }
      resolved = true;
      listed.add(id);
      if (row !== undefined) row[at] = true;
    }
    if (!resolved) risksWithoutControls.push(risk.id);
    if (row !== undefined) cells.push(row);
  }
  const head = ({ id, name }: CatalogObject) => ({ id, name });
  return {
    risks: risks.map(head),
    controls: controls.map(head),
    cells,
    ...(truncated ? { truncated: true as const } : {}),
    unresolved,
    risksWithoutControls,
    controlsWithoutRisks: controls.filter((control) => !listed.has(control.id)).map((control) => control.id),
  };
}

interface Placed {
  readonly riskRef: Set<string>;
  readonly controlRef: Set<string>;
}

/** The risk and control ids of each element of each process (by slug), one pass over the usage index. */
const placements = new WeakMap<UsageIndex, ReadonlyMap<string, ReadonlyMap<string, Placed>>>();

function placementsOf(index: UsageIndex): ReadonlyMap<string, ReadonlyMap<string, Placed>> {
  const known = placements.get(index);
  if (known !== undefined) return known;
  const slugs = new Map<string, Map<string, Placed>>();
  const add = (slug: string, element: string, relation: string, id: string): void => {
    if (relation !== 'riskRef' && relation !== 'controlRef') return;
    let elements = slugs.get(slug);
    if (elements === undefined) slugs.set(slug, (elements = new Map()));
    let placed = elements.get(element);
    if (placed === undefined) elements.set(element, (placed = { riskRef: new Set(), controlRef: new Set() }));
    placed[relation].add(id);
  };
  for (const [key, uses] of Object.entries(index.uses)) {
    const id = key.slice(key.indexOf('/') + 1);
    for (const use of uses) if ('element' in use) add(use.slug, use.element, use.relation, id);
  }
  for (const use of index.unresolved) if ('element' in use) add(use.slug, use.element, use.relation, use.id);
  placements.set(index, slugs);
  return slugs;
}

function refsOf(ids: ReadonlySet<string>, objects: ReadonlyMap<string, CatalogObject>): RiskViewRef[] {
  return [...ids]
    .map((id): RiskViewRef => {
      const object = objects.get(id);
      return object === undefined ? { id, resolved: false } : { id, name: object.name, resolved: true };
    })
    .sort((a, b) => byText(a.name ?? a.id, a.id, b.name ?? b.id, b.id));
}

/**
 * The elements of `process` that hold a risk or a control, in model order; for a pool, also the
 * `bpmn:process` it refers to.
 */
async function placedElements(
  process: ProcessDocument,
  index: UsageIndex,
): Promise<[string, AnnotatableElement, Placed, ([string, AnnotatableElement] | undefined)][]> {
  const placed = placementsOf(index).get(process.slug);
  if (placed === undefined) return [];
  const all = await annotatableElements(process.model.xml);
  return Object.entries(all).flatMap(([id, element]): [string, AnnotatableElement, Placed, ([string, AnnotatableElement] | undefined)][] => {
    const at = placed.get(id);
    if (at === undefined) return [];
    const ref = element.type === 'bpmn:Participant' ? element.processRef : undefined;
    return [[id, element, at, ref !== undefined && all[ref]?.type === 'bpmn:Process' ? [ref, all[ref]] : undefined]];
  });
}

const headOf = (process: ProcessDocument) => ({ ...(process.id !== undefined ? { process: process.id } : {}), slug: process.slug });

/**
 * Per process, in project order, the elements (the process itself included) with a risk and no
 * resolved control on that same element. A pool and the process it refers to are one place, listed
 * under the process (#908). `index` is `usageIndex(document)`; `pause` is awaited between processes.
 */
export async function riskCoverage(
  document: ProjectDocument,
  index: UsageIndex,
  options: { readonly pause?: Pause | undefined } = {},
): Promise<RiskCoverageProcess[]> {
  return (await riskPlaces(document, index, options.pause)).processes;
}

/** @internal `riskCoverage` plus `examined`, the places with a risk that it looked at (#926). */
export async function riskPlaces(
  document: ProjectDocument,
  index: UsageIndex,
  pause?: Pause,
): Promise<{ processes: RiskCoverageProcess[]; examined: number }> {
  const { risks, controls } = indexOf(document.catalog ?? []);
  const out: RiskCoverageProcess[] = [];
  let examined = 0;
  for (const process of processesOf(document)) {
    const places = new Map<string, Placed & { readonly holder: AnnotatableElement }>();
    for (const [id, element, at, pooled] of await placedElements(process, index)) {
      const [key, holder] = pooled ?? [id, element];
      let place = places.get(key);
      if (place === undefined) places.set(key, (place = { holder, riskRef: new Set(), controlRef: new Set() }));
      for (const risk of at.riskRef) place.riskRef.add(risk);
      for (const control of at.controlRef) place.controlRef.add(control);
    }
    const atRisk = [...places].filter(([, at]) => at.riskRef.size > 0);
    examined += atRisk.length;
    const elementsWithoutControl = atRisk
      .filter(([, at]) => ![...at.controlRef].some((id) => controls.has(id)))
      .map(([element, { holder: { name, type }, riskRef }]) => ({ element, name, processLevel: type === 'bpmn:Process', risks: refsOf(riskRef, risks) }));
    out.push({ ...headOf(process), elementsWithoutControl });
    await pause?.();
  }
  return { processes: out, examined };
}

/**
 * The risks and controls of one process: those of the process itself, then per element in model
 * order. `processId` is the process id, or the slug of a process that has none (version 1 or 2);
 * a `RangeError` when no process has it. `index` is `usageIndex(document)`.
 */
export async function processRegister(document: ProjectDocument, index: UsageIndex, processId: string): Promise<ProcessRegister> {
  const process = processesOf(document).find((p) => (p.id ?? p.slug) === processId);
  if (process === undefined) throw new RangeError(`no process has the id "${processId}".`);
  const { risks, controls } = indexOf(document.catalog ?? []);
  // A collaboration has several `bpmn:process` elements: together they are the process level.
  const whole: Placed = { riskRef: new Set(), controlRef: new Set() };
  const elements: ProcessRegister['elements'][number][] = [];
  for (const [element, { name, type }, at] of await placedElements(process, index)) {
    if (type === 'bpmn:Process') {
      for (const id of at.riskRef) whole.riskRef.add(id);
      for (const id of at.controlRef) whole.controlRef.add(id);
    } else {
      elements.push({ element, name, risks: refsOf(at.riskRef, risks), controls: refsOf(at.controlRef, controls) });
    }
  }
  return { ...headOf(process), processLevel: { risks: refsOf(whole.riskRef, risks), controls: refsOf(whole.controlRef, controls) }, elements };
}
