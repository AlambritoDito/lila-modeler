/**
 * The modelling tools an agent needs besides the process itself (#99, #403, #514): annotate an
 * element (documentation, RACI, catalog references, extended attributes), read the RACI matrix,
 * import a scenario sheet into a scenario of the project, hand out that sheet as a template, and
 * create a `.lila` from a BPMN and its scenarios. The CLI (`lila process annotate|raci`,
 * `lila scenario import|template`) and the MCP server (`annotate_element`, `get_raci_matrix`,
 * `import_scenario_sheet`, `export_scenario_template`, `create_project`) are thin layers over
 * these functions.
 *
 * Every write goes through the shared `.lila` writers: `writeLilaProject`/`writeLilaScenario` for
 * an opened project (atomic, under the cross-process lock, refused when the file changed since it
 * was read) and `writeLilaFile` for a new one. Nothing is written before everything is validated,
 * and a dry run never writes.
 */
import { existsSync, lstatSync, mkdirSync, rmdirSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

import {
  AnnotationContentLossError,
  describeContentLoss,
  listAttributeIssues,
  annotatableElements,
  annotateElements,
  elementEditShapeRefusals,
  documentationHolder,
  parseBpmn,
  readAnnotations,
  validateBpmnXml,
  OBJECT_LISTS,
  PARTY_LISTS,
  type AnnotatableElement,
  type Annotations,
  type ObjectReference,
  type Party,
  type Responsibility,
  type ValidateBpmnReport,
} from '../bpmn/index.js';
import { drawMissingDiagram } from '../bpmn/edit.js';
import { prefixesFirst } from '../bpmn/preserve.js';
import { LayoutError } from '../bpmn/layout.js';
import type { ProcessIR } from '../core/ir.js';
import { toCsv } from '../csv.js';
import { assertFolder } from '../cli-shared.js';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { JSON_DEPTH, localizedReason, tooDeepScenario } from '../project/json-bounds.js';
import { raciMatrix, type RaciMatrix } from '../process-document.js';
import {
  applyCatalogBatch,
  CATALOG_TABLE_TYPES,
  isKnownCatalogType,
  catalogCsv,
  catalogNames,
  catalogTable,
  catalogTableCsv,
  catalogTableWorkbook,
  catalogWorkbook,
  encodeLila,
  getCatalogObject,
  objectCard,
  objectCardWorkbook,
  OBJECT_CARD_TYPES,
  objectCardWithoutPersons,
  processCard,
  processCardWithoutPersons,
  processCardWorkbook,
  processSipoc,
  processSipocCsv,
  processSipocWithoutPersons,
  processSipocWorkbook,
  repositorySummary,
  repositorySummaryWorkbook,
  summaryWithoutPersons,
  type ObjectCard,
  type ProcessCard,
  type ProcessSipoc,
  type RepositorySummary,
  isTableCatalogType,
  planCatalogImport,
  ProjectFormatError,
  processesOf,
  processRegister,
  readableUsageIndex,
  riskControlMatrix,
  riskControlMatrixCsv,
  riskCoverage,
  riskHeatmap,
  riskHeatmapCsv,
  riskRegisterWorkbook,
  riskSummary,
  type CatalogObject,
  type ProcessRegister,
  type RiskControlMatrix,
  type RiskCoverageProcess,
  type RiskHeatmap,
  type RiskViewRef,
  raciView,
  readCatalogSheets,
  repositoryElementTable,
  withProcesses,
  type CatalogImportPlan,
  type TableCatalogType,
  type ProcessDocument,
  type ProjectDocument,
  type RefusedRow,
  type RepositoryElementTable,
  type ScenarioDocument,
  CatalogError,
  impactReport,
  type ImpactReport,
} from '../project/index.js';
import { levelsOf } from '../project/risk-exports.js';
import { impactWithoutPersons, scrubbedMessages, scrubber, withPersonRule } from '../project/insights-persons.js';
import {
  parseScenario,
  resolveExtends,
  resolveScenarioPath,
  schemaIssueLines,
  validateScenario,
  type ResolvedScenario,
  type ScenarioReader,
  type ValidateScenarioOptions,
} from '../scenario.js';
import {
  describeImportValue,
  planScenarioImport,
  readScenarioFile,
  scenarioTemplate,
  WorkbookReadError,
  type ImportPlan,
  type ImportIssue,
  type TableId,
} from '../scenario-sheets.js';
import { MAX_UNCOMPRESSED } from '../xlsx-read.js';
import { readBpmnFile } from './bpmn-file.js';
import { localized } from './catalog.js';
import {
  assertModelBytesKept,
  withLilaScenario,
  findLilaScenario,
  lilaScenarioEntryName,
  lilaScenarioPath,
  lilaScenarioReader,
  lilaWritten,
  openLilaProcess,
  openLilaProject,
  lilaWriteError,
  writeLilaProject,
  writeLilaScenario,
  type LilaProcess,
} from './input.js';
import { NewerLilaError, writeLilaFile } from './lilaFile.js';
import { isLilaPath } from './paths.js';
import { ProjectIOError } from './projectIO.js';
import { readFileSync } from './read-file.js';

/** `/`-separated absolute path, the rule of the rest of `project-fs`. */
function absolute(file: string): string {
  return resolve(file).replaceAll('\\', '/');
}

/** One process of a `.lila`, named the way every tool names it. */
export interface LilaTarget {
  /** Path to the `.lila`. */
  readonly file: string;
  /** Slug of the process; implicit when the project holds one. */
  readonly process?: string | undefined;
  readonly locale?: Locale | undefined;
}

/** `annotatableElements` and `readAnnotations`, with bpmn-moddle's content loss in the caller's language. */
export async function readElements(
  xml: string,
  locale: Locale,
): Promise<{ elements: Record<string, AnnotatableElement>; annotations: Record<string, Annotations> }> {
  try {
    return { elements: await annotatableElements(xml), annotations: await readAnnotations(xml) };
  } catch (error) {
    if (error instanceof AnnotationContentLossError) throw new Error(agentToolMessages(locale).contentLoss(describeContentLoss(error.issues, messages(locale).cli)));
    throw error;
  }
}

export { definitionList } from '../bpmn/index.js';

/** `document` with `slug`'s model replaced by `xml`, its revision one up (as the app's save does). */
export function withModelXml(document: ProjectDocument, slug: string, xml: string): ProjectDocument {
  const processes = processesOf(document).map((p): ProcessDocument =>
    p.slug !== slug ? p : { ...p, model: { ...p.model, xml, revision: p.model.revision + 1 } },
  );
  return withProcesses(document, processes);
}

/* ------------------------------------------------------------------ *
 * annotate_element (#99)
 * ------------------------------------------------------------------ */

export interface AnnotateRequest extends LilaTarget {
  /** The BPMN id of the element: a node, a flow, a lane, a pool, the process… */
  readonly elementId: string;
  /** Replaces the element's `bpmn:documentation`; `''` removes it. */
  readonly documentation?: string | undefined;
  /** Replaces the element's whole RACI list; `[]` clears it. */
  readonly responsibilities?: readonly Responsibility[] | undefined;
  /** Each kind given replaces that kind's list (`[]` clears it); the kinds left out stay. */
  readonly refs?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * Extended attribute values by definition id (or by name, when only one definition has it; the
   * exact spelling first, else regardless of case and outer spaces).
   * Merged into what the element has: `''` removes a value, the attributes left out stay.
   */
  readonly attributes?: Readonly<Record<string, string>> | undefined;
  /**
   * Replaces the whole list of suppliers (or customers) of the process that `elementId` is, or is
   * the pool of (RM-06 § 2.4); `[]` clears it.
   */
  readonly suppliers?: readonly Party[] | undefined;
  readonly customers?: readonly Party[] | undefined;
  /** Replaces the whole list of products and data entities the element uses (or makes); `[]` clears it. */
  readonly uses?: readonly ObjectReference[] | undefined;
  readonly makes?: readonly ObjectReference[] | undefined;
  readonly dryRun?: boolean | undefined;
}

export interface AnnotateResult {
  readonly file: string;
  readonly process: string;
  readonly elementId: string;
  /** For a pool: the process its description is written on (and read from), as in the app. */
  readonly documentationOn?: string;
  readonly dryRun: boolean;
  /** `false`: the element already said this, and nothing was (or would be) written. */
  readonly changed: boolean;
  /** `true` when the `.lila` was saved. */
  readonly written: boolean;
  readonly before: Annotations;
  readonly after: Annotations;
  /**
   * With `suppliers` or `customers`: how many entries of the lists given were written on a pool of
   * the process and were (or, in a dry run, would be) removed from it.
   */
  readonly removedFromPools?: number;
}

/**
 * Annotates one element of one process of a `.lila` (#99); see `AnnotateRequest` for what each field
 * does. The edit goes through `annotateElements` (#804), the path the element table uses; the
 * first of its refusals is thrown.
 */
export async function annotateLilaElement(request: AnnotateRequest): Promise<AnnotateResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const { elementId: id, documentation, responsibilities, refs, attributes, suppliers, customers, uses, makes } = request;
  const lists = PARTY_LISTS.filter((list) => request[list] !== undefined);
  const objects = OBJECT_LISTS.some((list) => request[list] !== undefined);
  if (documentation === undefined && responsibilities === undefined && refs === undefined && attributes === undefined && lists.length === 0 && !objects) {
    throw new Error(T.nothingToAnnotate());
  }
  // Checked before the file is opened, and with no foreign RACI type carried through: as before #804.
  const [shape] = elementEditShapeRefusals(request, { locale });
  if (shape !== undefined) throw new Error(shape.detail);
  const lila = await openLilaProcess(request.file, { process: request.process, locale });
  const xml = lila.process.model.xml;
  // A prefix the file uses for another namespace is said before any other refusal (RM-06 § 2.2).
  return prefixesFirst(xml, async () => {
    const { elements, annotations } = await readElements(xml, locale);
    if (!Object.hasOwn(elements, id)) throw new Error(T.unknownElement(id, lila.process.slug, lila.file));
    // Write where the app reads (`annotation-holders.ts`): a pool's description is its process's,
    // and a process inside a pool has its RACI and references on the pool.
    const holder = documentationHolder({ id, ...elements[id]! });
    // Suppliers and customers are those of a process, whichever of it or its pools is named (RM-06 § 2.4).
    const partiesOf = elements[id]!.processRef ?? (elements[id]!.type === 'bpmn:Process' ? id : undefined);
    const pools = lists.length === 0 || partiesOf === undefined ? [] : Object.keys(elements).filter((key) => elements[key]!.processRef === partiesOf);
    /** The element as the app shows it: its own annotations, with the description of its holder. */
    const view = (all: Readonly<Record<string, Annotations>>): Annotations => {
      const { documentation: _own, ...rest }: Annotations = Object.hasOwn(all, id) ? { ...all[id]! } : {};
      if (lists.length > 0 && partiesOf !== undefined) {
        for (const list of PARTY_LISTS) {
          const entries = [partiesOf, ...pools].flatMap((key) => (Object.hasOwn(all, key) ? (all[key]![list] ?? []) : []));
          if (entries.length > 0) rest[list] = entries;
          else delete rest[list];
        }
      }
      const description = Object.hasOwn(all, holder) ? all[holder]!.documentation : undefined;
      return { ...(description === undefined ? {} : { documentation: description }), ...rest };
    };
    const before = view(annotations);

    let result;
    try {
      result = await annotateElements(xml, [{ elementId: id, documentation, responsibilities, refs, attributes, suppliers, customers, uses, makes }], { locale });
    } catch (error) {
      if (error instanceof AnnotationContentLossError) throw new Error(T.contentLoss(describeContentLoss(error.issues, messages(locale).cli)));
      throw error;
    }
    const [refusal] = result.refusals;
    if (refusal !== undefined) throw new Error(refusal.detail);
    const next = result.xml;
    const after = view(await readAnnotations(next));
    const changed = result.changed.length > 0;
    const removedFromPools = !changed ? 0 : pools.reduce(
      (sum, key) => sum + lists.reduce((of, list) => of + (Object.hasOwn(annotations, key) ? (annotations[key]![list]?.length ?? 0) : 0), 0),
      0,
    );
    const dryRun = request.dryRun === true;
    if (changed && dryRun) assertModelBytesKept(lila, withModelXml(lila.document, lila.process.slug, next), locale);
    const written = changed && !dryRun ? await writeLilaProject(lila, withModelXml(lila.document, lila.process.slug, next), locale) : null;
    return {
      file: lila.file,
      // The slug in the file as written (#613): a one-process version 2 archive may be version 1 after it.
      process: written === null ? lila.process.slug : lilaWritten(lila, written).slug,
      elementId: id,
      ...(holder === id ? {} : { documentationOn: holder }),
      dryRun,
      changed,
      written: changed && !dryRun,
      before,
      after,
      ...(lists.length === 0 ? {} : { removedFromPools }),
    };
  }, locale);
}

/* ------------------------------------------------------------------ *
 * get_raci_matrix (#99)
 * ------------------------------------------------------------------ */

export interface LilaRaciMatrix extends RaciMatrix {
  readonly file: string;
  readonly process: string;
  /**
   * #672: role id → the name of the catalog role it resolves to, for the roles of `roles` that
   * resolve. Additive: the ids stay the keys of `roles` and `cells`; an id typed by hand that matches
   * no role is left out.
   */
  readonly roleNames: Readonly<Record<string, string>>;
}

/**
 * The RACI matrix of one process of a `.lila`: `raciMatrix` over the same inputs `exportDocument`
 * gives `buildProcessDocument`, so it lists what the process document lists, in its order.
 */
export async function lilaRaciMatrix(target: LilaTarget): Promise<LilaRaciMatrix> {
  const locale = target.locale ?? 'en';
  const lila = await openLilaProcess(target.file, { process: target.process, locale });
  const xml = lila.process.model.xml;
  // #546: the process its scenarios target, the one the process document describes.
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {
    scenarios: Object.values(lila.process.scenarios),
  });
  const { annotations } = await readElements(xml, locale);
  const matrix = raciMatrix({
    ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: '', date: '', locale,
  });
  return { file: lila.file, process: lila.process.slug, ...matrix, roleNames: catalogNames(lila.document, 'role', matrix.roles) };
}

/** The matrix as RFC 4180 CSV: `id`, `name`, `lane`, then one column per role. */
export function raciCsv(matrix: RaciMatrix): string {
  return toCsv(
    ['id', 'name', 'lane', ...matrix.roles],
    matrix.rows.map((row) => [row.id, row.name, row.lane ?? '', ...matrix.roles.map((role) => (Object.hasOwn(row.cells, role) ? row.cells[role]! : ''))]),
  );
}

/* ------------------------------------------------------------------ *
 * get_risk_heatmap, get_risk_control_matrix, get_process_risks (#777)
 *
 * Thin layers over the views of `risk-views.ts` and `risk-exports.ts` (RM-03 § 11): nothing is
 * assessed here. All read-only. `names` maps the ids of the answer to catalog names; `note` says
 * the project has no catalog, or that the matrix was too large to be evaluated.
 * ------------------------------------------------------------------ */

/** The names of an answer may repeat per element or per cell: past this many characters it is refused. */
const MAX_VIEW_CHARS = 50_000_000;
/** How many scales a refusal lists. */
const LISTED_SCALES = 50;

export interface RiskHeatmapRequest {
  readonly file: string;
  /** The id of a `risk-scale`; implicit when the catalog has one. */
  readonly scale?: string | undefined;
  /** `inherent` (default) or `residual`. */
  readonly basis?: string | undefined;
  readonly locale?: Locale | undefined;
}

export interface LilaRiskHeatmap extends Omit<RiskHeatmap, 'scale'> {
  /** `null`: the catalog has no `risk-scale`, so there is no grid. */
  readonly scale: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly note?: string;
}

export interface LilaRiskMatrix extends RiskControlMatrix {
  readonly coverage: readonly RiskCoverageProcess[];
  readonly names: Readonly<Record<string, string>>;
  readonly note?: string;
}

export type LilaProcessRisks = ProcessRegister & { readonly names: Readonly<Record<string, string>>; readonly note?: string };

/** Without a process: the `Summary` sheet of the register; `rows[n][0]` is the risk id. */
export interface LilaRiskSummary {
  readonly columns: readonly string[];
  readonly rows: Awaited<ReturnType<typeof riskSummary>>['rows'];
  readonly names: Readonly<Record<string, string>>;
  readonly note?: string;
}

async function openRisks(file: string, locale: Locale) {
  assertLilaFile(file, locale);
  const project = await openLilaProject(file, { locale });
  const catalog = project.document.catalog ?? [];
  const note = catalog.length === 0 ? { note: agentToolMessages(locale).riskNoCatalog(project.file) } : {};
  return { project, catalog, note };
}

/** id → name of the objects of `types`; a later type wins an id two share. */
function namesOf(catalog: readonly CatalogObject[], ...types: readonly string[]): Record<string, string> {
  return Object.fromEntries(types.flatMap((type) => catalog.filter((o) => o.type === type).map((o): [string, string] => [o.id, o.name])));
}

function checkViewSize(chars: number, locale: Locale): void {
  if (chars > MAX_VIEW_CHARS) throw new Error(agentToolMessages(locale).riskViewTooLarge());
}

const refChars = (refs: readonly RiskViewRef[]): number => refs.reduce((sum, ref) => sum + ref.id.length + (ref.name?.length ?? 0), 0);

async function heatmapOf(request: RiskHeatmapRequest) {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const basis = request.basis ?? 'inherent';
  if (basis !== 'inherent' && basis !== 'residual') throw new Error(T.riskBadBasis(basis));
  const { catalog, note } = await openRisks(request.file, locale);
  const scales = catalog.filter((o) => o.type === 'risk-scale');
  const available = (): string => {
    const listed = scales.slice(0, LISTED_SCALES).map((o) => `${o.id} (${o.name})`).join(', ');
    return scales.length > LISTED_SCALES ? `${listed}, +${scales.length - LISTED_SCALES}` : listed;
  };
  if (request.scale !== undefined && !scales.some((o) => o.id === request.scale)) throw new Error(T.riskUnknownScale(request.scale, available()));
  if (request.scale === undefined && scales.length > 1) throw new Error(T.riskScaleRequired(available()));
  const scale = request.scale ?? scales[0]?.id;
  // Without any scale the sets of RM-03 § 6.5 still hold their risks: ask for one without a grid.
  const view =
    scale === undefined
      ? riskHeatmap([...catalog, { type: 'risk-scale', id: '', name: '', revision: 1 }], { scale: '', basis })
      : riskHeatmap(catalog, { scale, basis });
  return { catalog, view, scale: scale ?? null, note };
}

export async function lilaRiskHeatmap(request: RiskHeatmapRequest): Promise<LilaRiskHeatmap> {
  return (await lilaRiskHeatmapWithLevels(request)).heatmap;
}

/** `lilaRiskHeatmap` with the level labels of its scale, for the text grid (none without a scale). */
export async function lilaRiskHeatmapWithLevels(request: RiskHeatmapRequest) {
  const { catalog, view, scale, note } = await heatmapOf(request);
  const heatmap: LilaRiskHeatmap = { ...view, scale, names: namesOf(catalog, 'risk-scale', 'risk'), ...note };
  return { heatmap, ...levelsOf(catalog, view.scale) };
}

/** `riskHeatmapCsv` of the same view. */
export async function lilaRiskHeatmapCsv(request: RiskHeatmapRequest) {
  const { catalog, view, note } = await heatmapOf(request);
  return { ...riskHeatmapCsv(catalog, view, request.locale), ...note };
}

/** The matrix and the coverage lists. */
export async function lilaRiskMatrix(request: { readonly file: string; readonly locale?: Locale | undefined }): Promise<LilaRiskMatrix> {
  const locale = request.locale ?? 'en';
  const { project, catalog, note } = await openRisks(request.file, locale);
  const matrix = riskControlMatrix(catalog);
  const coverage = await riskCoverage(project.document, await readableUsageIndex(project.document, locale));
  // The answer repeats a risk's name once per element it is left uncovered on.
  let chars = 0;
  for (const process of coverage) for (const element of process.elementsWithoutControl) chars += refChars(element.risks);
  checkViewSize(chars, locale);
  const truncated = matrix.truncated === true ? { note: agentToolMessages(locale).riskMatrixNotEvaluated(matrix.risks.length, matrix.controls.length) } : {};
  return { ...matrix, coverage, names: namesOf(catalog, 'control', 'risk'), ...note, ...truncated };
}

/** `riskControlMatrixCsv`; a truncated matrix is refused there. */
export async function lilaRiskMatrixCsv(request: { readonly file: string; readonly locale?: Locale | undefined }) {
  const { catalog, note } = await openRisks(request.file, request.locale ?? 'en');
  return { ...riskControlMatrixCsv(riskControlMatrix(catalog), request.locale), ...note };
}

/** `processRegister` of the process `process` (a slug), or every risk (`riskSummary`) without one. */
export async function lilaProcessRisks(request: {
  readonly file: string;
  readonly process?: string | undefined;
  readonly locale?: Locale | undefined;
}): Promise<LilaProcessRisks | LilaRiskSummary> {
  const locale = request.locale ?? 'en';
  const { project, catalog, note } = await openRisks(request.file, locale);
  const names = namesOf(catalog, 'control', 'risk');
  if (request.process === undefined) return { ...(await riskSummary(project.document, locale)), names: namesOf(catalog, 'risk'), ...note };
  const found = project.processes.find((p) => p.process.slug === request.process);
  if (found === undefined) {
    const slugs = project.processes.map((p) => p.process.slug).join(', ');
    throw new Error(messages(locale).cli.lilaUnknownProcess(project.file, request.process, slugs));
  }
  const index = await readableUsageIndex(project.document, locale);
  const register = await processRegister(project.document, index, found.process.id ?? found.process.slug);
  let chars = refChars(register.processLevel.risks) + refChars(register.processLevel.controls);
  for (const element of register.elements) chars += refChars(element.risks) + refChars(element.controls);
  checkViewSize(chars, locale);
  return { ...register, names, ...note };
}

/** `riskRegisterWorkbook` of the whole project, with `file`, the archive it was read from. */
export async function lilaRiskRegisterWorkbook(request: { readonly file: string; readonly locale?: Locale | undefined }) {
  const { project, note } = await openRisks(request.file, request.locale ?? 'en');
  return { ...(await riskRegisterWorkbook(project.document, request.locale)), file: project.file, ...note };
}

/* ------------------------------------------------------------------ *
 * insights: process card, object card, repository summary (#927)
 * ------------------------------------------------------------------ */

interface InsightsRequest {
  readonly file: string;
  readonly locale?: Locale | undefined;
}

export interface LilaProcessCardRequest extends InsightsRequest {
  /** A slug; implicit when the project holds one process. */
  readonly process?: string | undefined;
  /** Ids of persons written where something else is expected; left out by default (#993). */
  readonly persons?: boolean | undefined;
}

export interface LilaObjectCardRequest extends InsightsRequest {
  readonly id: string;
  readonly type?: string | undefined;
  /** Names and ids of persons (personal data); left out by default (CATALOG_TYPES § 4.3). */
  readonly persons?: boolean | undefined;
}

export interface LilaSummaryRequest extends InsightsRequest {
  readonly persons?: boolean | undefined;
}

/** The engine's card; without `persons`, the holders of a role are its positions and a count. */
export type LilaObjectCard = Omit<ObjectCard, 'holders'> & {
  readonly holders?:
    | NonNullable<ObjectCard['holders']>
    | { readonly positions: readonly CatalogObject[]; readonly personCount: number };
};

/** What the project could not read (scenarios, runs): a view may be missing what they hold. */
type Problems = NonNullable<ProjectDocument['problems']>;

/** `problems` as the answer shows them: without `persons`, no reason quotes a person id (#1061). */
async function openInsights(file: string, locale: Locale, persons: boolean | undefined) {
  assertLilaFile(file, locale);
  const project = await openLilaProject(file, { locale });
  return { project, problems: scrubbedMessages(project.document.problems ?? [], project.document, persons, locale) };
}

async function processCardOf(request: LilaProcessCardRequest) {
  const locale = request.locale ?? 'en';
  const { project, problems } = await openInsights(request.file, locale, request.persons);
  const C = messages(locale).cli;
  const slugs = project.processes.map((p) => p.process.slug).join(', ');
  if (request.process === undefined && project.processes.length > 1) throw new Error(C.lilaProcessRequired(project.file, slugs));
  const found = request.process === undefined ? project.processes[0] : project.processes.find((p) => p.process.slug === request.process);
  if (found === undefined) throw new Error(C.lilaUnknownProcess(project.file, request.process!, slugs));
  let card = await processCard(project.document, found.process.id ?? found.process.slug);
  if (card.unreadable !== undefined) {
    card = withPersonRule({ ...card, unreadable: scrubber(project.document, request.persons, locale)(card.unreadable) }, project.document);
  }
  return { card, file: project.file, problems };
}

export async function lilaProcessCard(request: LilaProcessCardRequest): Promise<{ readonly card: ProcessCard; readonly problems: Problems }> {
  const { card, problems } = await processCardOf(request);
  return { card: request.persons === true ? card : processCardWithoutPersons(card, request.locale), problems };
}

export async function lilaProcessCardWorkbook(request: LilaProcessCardRequest) {
  const { card, file, problems } = await processCardOf(request);
  return { ...processCardWorkbook(card, request.locale, { includePersons: request.persons }), file, problems };
}

async function objectCardOf(request: LilaObjectCardRequest) {
  const locale = request.locale ?? 'en';
  const { project, problems } = await openInsights(request.file, locale, request.persons);
  const { id, type } = request;
  const matches = (project.document.catalog ?? []).filter((o) => o.id === id && (type === undefined || o.type === type));
  try {
    // No object, or objects of several types: the catalog tools' refusal, which names the types.
    if (new Set(matches.map((o) => o.type)).size !== 1) getCatalogObject(project.document, { id, type });
    const found = matches[0]!.type;
    if (!OBJECT_CARD_TYPES.has(found)) throw new Error(agentToolMessages(locale).insightNoCard(found, [...OBJECT_CARD_TYPES].join(', ')));
    const read = await objectCard(project.document, found, id, { locale });
    const unreadable = scrubbedMessages(read.unreadable, project.document, request.persons, locale);
    const card = withPersonRule({ ...read, unreadable }, project.document);
    return { card, file: project.file, problems };
  } catch (error) {
    throw localized(error, project.file, locale);
  }
}

export async function lilaObjectCard(request: LilaObjectCardRequest): Promise<{ readonly card: LilaObjectCard; readonly problems: Problems }> {
  const { card: full, problems } = await objectCardOf(request);
  if (request.persons === true) return { card: full, problems };
  const card = objectCardWithoutPersons(full, request.locale);
  if (card.holders === undefined) return { card, problems };
  const { positions, persons } = card.holders;
  return { card: { ...card, holders: { positions, personCount: persons.length } }, problems };
}

export async function lilaObjectCardWorkbook(request: LilaObjectCardRequest) {
  const { card, file, problems } = await objectCardOf(request);
  return { ...objectCardWorkbook(card, { locale: request.locale, includePersons: request.persons }), file, problems };
}

async function summaryOf(request: LilaSummaryRequest) {
  const locale = request.locale ?? 'en';
  const { project, problems } = await openInsights(request.file, locale, request.persons);
  const read = await repositorySummary(project.document, { locale });
  const unreadable = scrubbedMessages(read.unreadable, project.document, request.persons, locale);
  return { summary: withPersonRule({ ...read, unreadable }, project.document), file: project.file, problems };
}

export async function lilaRepositorySummary(request: LilaSummaryRequest): Promise<{ readonly summary: RepositorySummary; readonly problems: Problems }> {
  const { summary, problems } = await summaryOf(request);
  return { summary: request.persons === true ? summary : summaryWithoutPersons(summary, request.locale), problems };
}

export async function lilaRepositorySummaryWorkbook(request: LilaSummaryRequest) {
  const { summary, file, problems } = await summaryOf(request);
  return { ...repositorySummaryWorkbook(summary, { locale: request.locale, includePersons: request.persons }), file, problems };
}

/* ------------------------------------------------------------------ *
 * get_process_sipoc (#1011)
 * ------------------------------------------------------------------ */

export interface LilaProcessSipoc {
  /** As `--json` and `get_process_sipoc` answer it: without person ids unless `persons`. */
  readonly sipoc: ProcessSipoc;
  /** Unit id → name, to say which unit makes a supplier or a customer external. */
  readonly units: ReadonlyMap<string, string>;
  readonly file: string;
  readonly problems: Problems;
}

async function sipocOf(request: LilaProcessCardRequest) {
  const locale = request.locale ?? 'en';
  const { project, problems } = await openInsights(request.file, locale, request.persons);
  const C = messages(locale).cli;
  const all = project.processes.map((p) => p.process);
  const slugs = all.map((p) => p.slug).join(', ');
  if (request.process === undefined && all.length > 1) throw new Error(C.lilaProcessRequired(project.file, slugs));
  // An id or a slug; when the slug of one process is the id of another, the id wins.
  const found = request.process === undefined ? all[0] : (all.find((p) => p.id === request.process) ?? all.find((p) => p.slug === request.process));
  if (found === undefined) throw new Error(C.lilaUnknownProcess(project.file, request.process!, slugs));
  const read = await processSipoc(project.document, found.id ?? found.slug, { locale });
  const units = new Map((project.document.catalog ?? []).flatMap((o) => (o.type === 'unit' ? [[o.id, o.name] as const] : [])));
  return { read, units, file: project.file, problems };
}

export async function lilaProcessSipoc(request: LilaProcessCardRequest): Promise<LilaProcessSipoc> {
  const { read, ...rest } = await sipocOf(request);
  return { sipoc: request.persons === true ? read : processSipocWithoutPersons(read, request.locale), ...rest };
}

/** `lilaProcessSipoc` with the XLSX and the CSV of the same read. */
export async function lilaProcessSipocExports(request: LilaProcessCardRequest, formats: { readonly xlsx: boolean; readonly csv: boolean }) {
  const { read, units, file, problems } = await sipocOf(request);
  const options = { locale: request.locale, includePersons: request.persons };
  return {
    sipoc: request.persons === true ? read : processSipocWithoutPersons(read, request.locale),
    units,
    file,
    problems,
    workbook: formats.xlsx ? processSipocWorkbook(read, options) : undefined,
    csv: formats.csv ? processSipocCsv(read, options) : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * get_impact_report (#1012)
 * ------------------------------------------------------------------ */

export interface LilaImpactRequest extends InsightsRequest {
  /** A catalog object, or a process by its id or slug (the id wins). */
  readonly id: string;
  /** Needed only when objects of several types, processes included, have the id. */
  readonly type?: string | undefined;
}

/** The impact report as `--json` and `get_impact_report` answer it: never with person ids. */
export async function lilaImpactReport(request: LilaImpactRequest): Promise<{ readonly report: ImpactReport; readonly file: string; readonly problems: Problems }> {
  const locale = request.locale ?? 'en';
  const { project, problems } = await openInsights(request.file, locale, false);
  const { document } = project;
  const { id } = request;
  const all = project.processes.map((p) => p.process);
  const process = all.find((p) => p.id === id) ?? all.find((p) => p.slug === id);
  const scrub = scrubber(document, false, locale);
  let type = request.type;
  try {
    if (type === undefined) {
      const types = [...new Set([...(document.catalog ?? []).filter((o) => o.id === id).map((o) => o.type as string), ...(process === undefined ? [] : ['process'])])].sort();
      if (types.length > 1) throw new CatalogError({ reason: 'ambiguous-id', id: scrub(id), types: types.map(scrub) });
      type = types[0] ?? '';
    }
    const subject = type === 'process' && process !== undefined ? (process.id ?? process.slug) : id;
    const report = await impactReport(document, { type, id: subject }, { locale });
    return { report: impactWithoutPersons(report, document, locale), file: project.file, problems };
  } catch (error) {
    // The refusal quotes what was asked, which may be a person's id.
    const refused = error instanceof CatalogError && error.problem.reason === 'no-reference'
      ? new CatalogError({ ...error.problem, id: scrub(id), type: scrub(type ?? '') })
      : error;
    throw localized(refused, project.file, locale);
  }
}

/* ------------------------------------------------------------------ *
 * import_scenario_sheet / export_scenario_template (#514)
 * ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function readAt(root: unknown, path: readonly string[]): unknown {
  let at: unknown = root;
  for (const key of path) {
    if (!isRecord(at) || !Object.hasOwn(at, key)) return undefined;
    at = at[key];
  }
  return at;
}

/** A copy of `root` with `value` at `path`, creating the objects that are missing (the app's `escribir`). */
function writeAt(root: unknown, path: readonly string[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [key, ...rest] = path as [string, ...string[]];
  const copy: Record<string, unknown> = isRecord(root) ? { ...root } : {};
  Object.defineProperty(copy, key, {
    value: writeAt(Object.hasOwn(copy, key) ? copy[key] : undefined, rest, value),
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return copy;
}

/**
 * What the delta needs so that the resolved scenario is exactly `value` (the app's `conBorrados`,
 * scenario § 6): the keys the parent has and `value` lacks are set to `null`, or a merge would
 * leave a `triangular`'s `min`/`mode`/`max` stuck to the `normal` that replaced it.
 */
function withDeletions(value: unknown, inherited: unknown): unknown {
  if (!isRecord(value) || !isRecord(inherited)) return value;
  const deletions: Record<string, unknown> = {};
  for (const key of Object.keys(inherited)) if (!Object.hasOwn(value, key)) deletions[key] = null;
  return { ...deletions, ...value };
}

/** The opened scenario of a process: its entry, the file content (delta), the resolved scenario and its parent. */
interface OpenedScenario {
  readonly lila: LilaProcess;
  readonly entry: string;
  readonly delta: Record<string, unknown>;
  readonly resolved: Record<string, unknown>;
  readonly parent: Record<string, unknown> | null;
  readonly ir: Awaited<ReturnType<typeof parseBpmn>>['ir'];
}

async function openScenario(target: LilaTarget & { readonly scenario: string }): Promise<OpenedScenario> {
  const locale = target.locale ?? 'en';
  const lila = await openLilaProcess(target.file, { process: target.process, locale });
  const entry = findLilaScenario(lila, target.scenario, locale);
  const path = lilaScenarioPath(lila, entry);
  const read = lilaScenarioReader(lila, (file) => JSON.parse(readFileSync(file, 'utf8')) as unknown, locale);
  const delta = lila.process.scenarios[entry] as Record<string, unknown>;
  const resolved = resolveExtends(path, read, locale);
  const parent = typeof delta['extends'] === 'string' ? resolveExtends(resolveScenarioPath(path, delta['extends']), read, locale) : null;
  const { ir } = await parseBpmn(lila.process.model.xml, { scenarios: Object.values(lila.process.scenarios) });
  return { lila, entry, delta, resolved, parent, ir };
}

export interface SheetImportRequest extends LilaTarget {
  /** The scenario of the process: entry name, that name without `.scenario.json`, or its `"name"`. */
  readonly scenario: string;
  /** Path to the `.xlsx`, `.csv` or `.txt` to import. */
  readonly sheet: string;
  readonly dryRun?: boolean | undefined;
}

/** One planned change, with the report line the app shows for it. */
export interface SheetImportChange {
  readonly table: TableId;
  readonly sheet: string;
  readonly row: number;
  readonly target: string;
  /** The field that changes; `''` when the whole entry is new. */
  readonly field: string;
  readonly path: readonly string[];
  readonly before: unknown;
  readonly after: unknown;
  /** `target · field: before → after` (`new` for a new entry), in the unit the row was written in. */
  readonly text: string;
}

export interface SheetImportResult {
  readonly file: string;
  readonly process: string;
  /** The scenario's entry name. */
  readonly scenario: string;
  readonly sheet: string;
  readonly dryRun: boolean;
  /** `true` when the scenario was saved into the `.lila`. */
  readonly written: boolean;
  readonly tables: ImportPlan['tables'];
  readonly changes: readonly SheetImportChange[];
  /**
   * Rows not applied (`error`, `unmatched`, `ambiguous`), notes (`warning`) and errors the import
   * would leave in the scenario (`lint`): a plan with `lint` is never written.
   */
  readonly issues: readonly ImportIssue[];
}

function readSheet(file: string, locale: Locale): ReturnType<typeof readScenarioFile> {
  const T = agentToolMessages(locale);
  const path = absolute(file);
  if (!existsSync(path) || lstatSync(path).isDirectory()) throw new Error(messages(locale).mcp.fileMissing(path));
  try {
    return readScenarioFile(basename(path), new Uint8Array(readFileSync(path)));
  } catch (error) {
    if (!(error instanceof WorkbookReadError)) throw error;
    throw new Error(
      error.reason === 'too-large' ? T.sheetTooLarge(path) : error.reason === 'out-of-bounds' ? T.sheetOutOfBounds(path) : T.sheetUnreadable(path),
    );
  }
}

/**
 * Imports a scenario sheet (#514) into a scenario of a `.lila`, the way the app's «Import
 * Excel/CSV…» does: `readScenarioFile`, then `planScenarioImport` against the **resolved**
 * scenario, then each change written into the scenario's own file (its delta when it `extends`
 * another) with the parent's keys a new value lacks set to `null`. Nothing is written on a dry run,
 * when nothing changes, or when the plan has `lint` issues (it throws then, listing them).
 */
export async function importLilaScenarioSheet(request: SheetImportRequest): Promise<SheetImportResult> {
  const locale = request.locale ?? 'en';
  const sheets = readSheet(request.sheet, locale);
  const opened = await openScenario(request);
  const plan = planScenarioImport(sheets, opened.resolved, opened.ir, { locale });
  const changes = plan.changes.map((change): SheetImportChange => ({
    table: change.table,
    sheet: change.sheet,
    row: change.row,
    target: change.target,
    field: change.field,
    path: change.path,
    before: change.before,
    after: change.after,
    text: `${change.target} · ${change.field === '' ? agentToolMessages(locale).newEntry() : change.field}: ${describeImportValue(change.before, { unit: change.unit, locale })} → ${describeImportValue(change.after, { unit: change.unit, locale })}`,
  }));
  const dryRun = request.dryRun === true;
  const lint = plan.issues.filter((issue) => issue.kind === 'lint');
  const result = {
    file: opened.lila.file,
    process: opened.lila.process.slug,
    scenario: opened.entry,
    sheet: absolute(request.sheet),
    dryRun,
    tables: plan.tables,
    changes,
    issues: plan.issues,
  };
  // #1311: a dry run refuses what the write would refuse; lint it only reports, in `issues`.
  if (changes.length === 0 || (dryRun && lint.length > 0)) return { ...result, written: false };
  if (lint.length > 0) {
    throw new Error(agentToolMessages(locale).importLint(lint.length, lint.map((issue) => issue.text).join('; ')));
  }
  let delta: unknown = opened.delta;
  for (const change of plan.changes) {
    delta = writeAt(delta, change.path, withDeletions(clone(change.after), readAt(opened.parent, change.path)));
  }
  if (dryRun) {
    assertModelBytesKept(opened.lila, withLilaScenario(opened.lila, opened.entry, delta as ScenarioDocument), locale);
    return { ...result, written: false };
  }
  const written = await writeLilaScenario(opened.lila, opened.entry, delta as ScenarioDocument, locale);
  return { ...result, process: lilaWritten(opened.lila, written).slug, written: true };
}

/**
 * The scenario sheet of a scenario of a `.lila` (#514): the app's «Download template»
 * (`scenarioTemplate` of the resolved scenario), for an agent to hand to a person to fill in.
 */
export async function lilaScenarioTemplate(
  target: LilaTarget & { readonly scenario: string },
): Promise<{ readonly data: Uint8Array; readonly file: string; readonly process: string; readonly scenario: string }> {
  const opened = await openScenario(target);
  return {
    data: scenarioTemplate(opened.resolved, opened.ir),
    file: opened.lila.file,
    process: opened.lila.process.slug,
    scenario: opened.entry,
  };
}

/* ------------------------------------------------------------------ *
 * Catalog sheets and the element table (#823)
 * ------------------------------------------------------------------ */

/** The format of a table file, from its extension: `.xlsx` or `.csv`, nothing else. */
export function tableFormatOf(file: string, locale: Locale = 'en'): 'xlsx' | 'csv' {
  if (/\.xlsx$/i.test(file)) return 'xlsx';
  if (/\.csv$/i.test(file)) return 'csv';
  throw new Error(agentToolMessages(locale).tableExtension(absolute(file)));
}

/**
 * The project of a catalog-sheet or element-table call: a `.lila` file. Folder projects are not
 * served, as for every catalog tool (they wait for the version 3 folder adapter, #671).
 */
function assertLilaFile(file: string, locale: Locale): void {
  const path = absolute(file);
  if (!isLilaPath(path) || (existsSync(path) && statSync(path).isDirectory())) throw new Error(messages(locale).cli.processNotLila(path));
}

/** A `type` argument of a catalog sheet: one of the known types (every one has a table). */
function tableType(type: string, locale: Locale): TableCatalogType {
  if (!isTableCatalogType(type)) throw new Error(agentToolMessages(locale).catalogUnknownType(type, CATALOG_TABLE_TYPES.join(', ')));
  return type;
}

/** One cell of an export's report: `<type>/<id>` (or `<process>/<id>`) and the column. */
export interface TableReportEntry {
  readonly id: string;
  readonly column: string;
}

export interface CatalogSheetExport {
  /** The `.lila` read. */
  readonly file: string;
  readonly format: 'xlsx' | 'csv';
  readonly types: readonly TableCatalogType[];
  /** The workbook (XLSX) or the CSV text: `catalogWorkbook` / `catalogCsv`, byte for byte. */
  readonly data: Uint8Array | string;
  readonly report: {
    /** Objects of types this build does not know: not exported. */
    readonly unknownTypes: number;
    /** Files under `catalog/` that could not be read: not exported (a count of files, not of objects). */
    readonly excluded: number;
    /** Cells whose text lost characters a workbook cannot hold, as `<type>/<id>`. */
    readonly lossy: readonly TableReportEntry[];
    /** Cells over 32,767 characters; their rows are left out. */
    readonly tooLong: readonly (TableReportEntry & { readonly length: number })[];
  };
}

/**
 * The catalog of a `.lila` as a sheet (#820, RM-03 § 10): every known type as a workbook, or one
 * type (`type`) as a workbook or a CSV. The data is the engine's (`catalogWorkbook`, `catalogCsv`);
 * the caller writes it (`writeExportFile`). Reads the `.lila`, writes nothing.
 */
export async function exportLilaCatalogSheet(request: {
  readonly file: string;
  readonly format: 'xlsx' | 'csv';
  readonly type?: string | undefined;
  readonly locale?: Locale | undefined;
}): Promise<CatalogSheetExport> {
  const locale = request.locale ?? 'en';
  assertLilaFile(request.file, locale);
  if (request.format === 'csv' && request.type === undefined) throw new Error(agentToolMessages(locale).catalogCsvType());
  const types = request.type === undefined ? [...CATALOG_TABLE_TYPES] : [tableType(request.type, locale)];
  const project = await openLilaProject(request.file, { locale });
  const { document } = project;
  const exported = request.format === 'csv' ? catalogCsv(document, types[0]!) : catalogWorkbook(document, types);
  // The engine's report names rows by id only, and ids repeat across types: each entry gets its
  // type from a per-type pass, run only when there is something to report.
  const lossy: TableReportEntry[] = [];
  const tooLong: (TableReportEntry & { length: number })[] = [];
  if (exported.report.lossy.length + exported.report.tooLong.length > 0) {
    for (const type of types) {
      const table = catalogTable(document, type);
      const { report } = request.format === 'csv' ? catalogTableCsv(table) : catalogTableWorkbook([table]);
      lossy.push(...report.lossy.map((entry) => ({ id: `${type}/${entry.id}`, column: entry.column })));
      tooLong.push(...report.tooLong.map((entry) => ({ id: `${type}/${entry.id}`, column: entry.column, length: entry.length })));
    }
  }
  return {
    file: project.file,
    format: request.format,
    types,
    data: 'bytes' in exported ? exported.bytes : exported.text,
    report: { unknownTypes: exported.report.unknownTypes, excluded: exported.report.excluded, lossy, tooLong },
  };
}

/**
 * @internal A catalog or KPI sheet named on the command line or by an agent: untrusted. Refused before it is read
 * when it is missing, not a regular file, or larger than a workbook may expand to
 * (`MAX_UNCOMPRESSED`); then read with `readCatalogSheets`, its failures worded as the scenario
 * import words them.
 */
export function readCatalogSheetFile(file: string, locale: Locale): ReturnType<typeof readCatalogSheets> {
  const T = agentToolMessages(locale);
  const path = absolute(file);
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') throw new Error(messages(locale).mcp.fileMissing(path));
    throw error;
  }
  if (!info.isFile()) throw new Error(messages(locale).mcp.fileMissing(path));
  if (info.size > MAX_UNCOMPRESSED) throw new Error(T.sheetTooLarge(path));
  try {
    return readCatalogSheets(basename(path), new Uint8Array(readFileSync(path)));
  } catch (error) {
    if (!(error instanceof WorkbookReadError)) throw error;
    throw new Error(
      error.reason === 'too-large' ? T.sheetTooLarge(path) : error.reason === 'out-of-bounds' ? T.sheetOutOfBounds(path) : T.sheetUnreadable(path),
    );
  }
}

export interface CatalogSheetImportRequest {
  /** Path to the `.lila`. */
  readonly file: string;
  /** Path to the `.xlsx` or `.csv`. */
  readonly sheet: string;
  /** The type of a CSV (required); with a workbook, only that type's sheet is read. */
  readonly type?: string | undefined;
  /** RM-03 § 10: a row whose adoptable id no object has creates it with that id. */
  readonly createWithIds?: boolean | undefined;
  readonly dryRun?: boolean | undefined;
  readonly locale?: Locale | undefined;
}

export interface CatalogSheetImportResult extends Omit<CatalogImportPlan, 'refused'> {
  readonly file: string;
  readonly sheet: string;
  readonly format: 'xlsx' | 'csv';
  readonly dryRun: boolean;
  /** `true` when the `.lila` was saved: never on a dry run, nor when no row applied. */
  readonly written: boolean;
  /** Rows that changed an object (0 when nothing was written). */
  readonly applied: number;
  /** The plan's refused rows, then any the batch refused when it applied. */
  readonly refused: readonly RefusedRow[];
  /** What the write created and updated, as `<type>/<id>` (empty when nothing was written). */
  readonly created: readonly string[];
  readonly updated: readonly string[];
  /** With `wouldUpgrade`: that older builds cannot open the upgraded file. */
  readonly note?: string;
}

/**
 * Imports a catalog sheet (#822) into a `.lila`, as the app's import does: `readCatalogSheets`,
 * `planCatalogImport`, then `applyCatalogBatch` of the plan's rows as one change, saved once by
 * `writeLilaProject` (atomic, under the lock, refused when the file changed since it was read; the
 * archive's kept entries are written back). The plan is made and applied once per call: applying a
 * plan twice would create its generated-id rows twice. Nothing is written on a dry run or when no
 * row applies (an unchanged sheet leaves the file untouched). Refused rows do not stop the others
 * (#822's partial apply); they are in `refused`.
 */
export async function importLilaCatalogSheet(request: CatalogSheetImportRequest): Promise<CatalogSheetImportResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  assertLilaFile(request.file, locale);
  const format = tableFormatOf(request.sheet, locale);
  if (format === 'csv' && request.type === undefined) throw new Error(T.catalogCsvType());
  const type = request.type === undefined ? undefined : tableType(request.type, locale);
  const read = readCatalogSheetFile(request.sheet, locale);
  // With a workbook, `type` reads only that type's sheet; the others are listed as ignored.
  const only = format === 'xlsx' && type !== undefined;
  const sheets = only ? read.filter((s) => s.name === type) : read;
  const skipped = only ? read.filter((s) => s.name !== type).map((s) => s.name) : [];
  const project = await openLilaProject(request.file, { locale });
  const plan = planCatalogImport(project.document, sheets, { createWithIds: request.createWithIds === true, type, format, locale });
  const dryRun = request.dryRun === true;
  const base = { file: project.file, sheet: absolute(request.sheet), format, dryRun, ...plan, ignoredSheets: [...skipped, ...plan.ignoredSheets] };
  const unwritten = { written: false, applied: 0, created: [], updated: [] };
  const upgradeNote = (upgrade: boolean) => (upgrade ? { note: T.catalogUpgradeNote() } : {});
  if (dryRun || plan.rows.every((row) => row.action === 'nothing')) return { ...base, ...unwritten, ...upgradeNote(plan.wouldUpgrade) };
  const batch = applyCatalogBatch(project.document, plan.rows, { locale });
  const refused = [...plan.refused, ...batch.refused];
  // A batch that applies nothing (the engine refused every row left) writes nothing.
  if (batch.applied === 0) return { ...base, refused, wouldUpgrade: false, ...unwritten };
  // `processes[0]` carries the file and the snapshot taken when it was read (`E-CAMBIO-EXTERNO`).
  await writeLilaProject(project.processes[0]!, batch.document, locale);
  return {
    ...base,
    refused,
    wouldUpgrade: batch.change.wouldUpgrade,
    written: true,
    applied: batch.applied,
    created: batch.change.created,
    updated: batch.change.updated,
    ...upgradeNote(batch.change.wouldUpgrade),
  };
}

export interface LilaElementTable extends RepositoryElementTable {
  readonly file: string;
}

/**
 * The element table (#821) of one process of a `.lila` (`process`, a slug) or of all of them, with
 * the processes whose model cannot be read in `unreadable`, with `raciView`'s message in the
 * caller's language. Writes nothing.
 */
export async function lilaElementTable(request: {
  readonly file: string;
  readonly process?: string | undefined;
  readonly locale?: Locale | undefined;
}): Promise<LilaElementTable> {
  const locale = request.locale ?? 'en';
  assertLilaFile(request.file, locale);
  const project = await openLilaProject(request.file, { locale });
  if (request.process !== undefined && !project.processes.some((p) => p.process.slug === request.process)) {
    const slugs = project.processes.map((p) => p.process.slug).join(', ');
    throw new Error(messages(locale).cli.lilaUnknownProcess(project.file, request.process, slugs));
  }
  const table = await repositoryElementTable(project.document, request.process === undefined ? {} : { processes: [request.process] });
  // No `persons` option here: a reason never quotes a person id (#1061).
  const clean = (list: typeof table.unreadable) => scrubbedMessages(list, project.document, false, locale);
  if (locale === 'en' || table.unreadable.length === 0) return { file: project.file, ...table, unreadable: clean(table.unreadable) };
  // The table's messages are English (#821 has no locale): `raciView`, which words the same check,
  // gives them in the caller's language, reading only the unreadable processes again.
  const view = await raciView(project.document, { processes: table.unreadable.map((p) => p.slug), locale });
  const worded = new Map(view.unreadable.map((p) => [p.slug, p.message]));
  const unreadable = table.unreadable.map((p) => ({ ...p, message: worded.get(p.slug) ?? p.message }));
  return { file: project.file, ...table, unreadable: clean(unreadable) };
}

/* ------------------------------------------------------------------ *
 * create_project (#403)
 * ------------------------------------------------------------------ */

export interface CreateProjectRequest {
  /** Where to write the new `.lila`. */
  readonly path: string;
  readonly name: string;
  /** The model: BPMN XML (it starts with `<`) or a path to a `.bpmn`. */
  readonly bpmn: string;
  /** Scenarios by name; each is saved as `<name>.scenario.json`. */
  readonly scenarios?: readonly { readonly name: string; readonly scenario: unknown }[] | undefined;
  /** Replace an existing file. Default: an existing file is never touched. */
  readonly overwrite?: boolean | undefined;
  /**
   * #632: save a model with validation errors too (a diagram kept for documentation), with the
   * errors in `notes`. Default: such a model is refused. An unreadable file is always refused.
   */
  readonly allowUnsimulatable?: boolean | undefined;
  readonly locale?: Locale | undefined;
}

/** Whether a scenario of the new project can be simulated as it is, and why not. */
export interface CreatedScenario {
  readonly entry: string;
  /** `false`: a draft, saved as given; `errors` says what it lacks before it can run. */
  readonly runnable: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface CreateProjectResult {
  readonly file: string;
  readonly name: string;
  /** The `bpmn:process` the project simulates. */
  readonly processId: string;
  /** #630: the model had no diagram (BPMN DI) and the project's has one drawn by the auto-layout. */
  readonly laidOut: boolean;
  /** The model's validation warnings (`code: message`). */
  readonly warnings: readonly string[];
  /**
   * #632: with `allowUnsimulatable`, the model's validation errors (`code: message`); #645: then
   * why the process it simulates was left without a (full) diagram, when it was.
   */
  readonly notes: readonly string[];
  readonly scenarios: readonly CreatedScenario[];
}

const MODEL_ENTRY = 'model.bpmn';

/** Removes `folder` and its parents up to `top` (included) while they are empty; anything else stays. */
function removeEmptyFolders(folder: string, top: string): void {
  for (let at = resolve(folder); ; at = dirname(at)) {
    try {
      rmdirSync(at);
    } catch {
      return;
    }
    if (at === resolve(top) || dirname(at) === at) return;
  }
}

function problemText(problem: { code: string; message: string }): string {
  return `${problem.code}: ${problem.message}`;
}

/** #1042: a `bpmn` argument with a list written as an attribute is refused before anything is written. */
export function assertListsKept(xml: string, locale: Locale): void {
  const issues = listAttributeIssues(xml);
  if (issues.length > 0) throw new Error(agentToolMessages(locale).createModelLossy(describeContentLoss(issues, messages(locale).cli)));
}

/**
 * #630, #645: `xml` with the process it simulates (`processId`) drawn when it had no diagram for
 * it (`laidOut`), else as given; `note` says why a process without a (full) drawing was left so.
 */
export async function withDiagram(
  xml: string,
  processId: string,
  locale: Locale,
): Promise<{ readonly xml: string; readonly laidOut: boolean; readonly note?: string }> {
  const T = agentToolMessages(locale);
  try {
    const { xml: drawn, gap } = await drawMissingDiagram(xml, { processId, locale });
    if (drawn !== undefined) return { xml: drawn, laidOut: true };
    if (gap === undefined) return { xml, laidOut: false };
    return { xml, laidOut: false, note: gap.kind === 'partial' ? T.diagramPartial(gap.missing) : gap.kind === 'prefix-in-use' || gap.kind === 'unwritable' ? T.diagramRefused(gap.detail) : T.diagramUnreadable(gap.detail) };
  } catch (error) {
    if (!(error instanceof LayoutError)) throw error;
    return { xml, laidOut: false, note: T.diagramLayoutFailed(error.message) };
  }
}

/**
 * The `bpmn` argument of `create_project` and `put_process_bpmn` (#632): inline XML when it starts
 * with `<`, otherwise a path to a `.bpmn`, read as UTF-8 (`file` is then its absolute path). A
 * blank one is neither (#645).
 */
export function readBpmnArgument(
  bpmn: string,
  locale: Locale,
): { readonly xml: string; readonly file?: string; readonly encodingWarning?: string } {
  if (bpmn.trim() === '') throw new Error(agentToolMessages(locale).bpmnEmpty());
  if (bpmn.trimStart().startsWith('<')) return { xml: bpmn };
  const source = absolute(bpmn);
  if (!existsSync(source) || lstatSync(source).isDirectory()) throw new Error(messages(locale).mcp.fileMissing(source));
  return { ...readBpmnFile(source, locale), file: source };
}

/** What `checkScenario` found: the scenario as far as it could be read, and its problems. */
export interface ScenarioCheck {
  /** The scenario with `extends` merged, unparsed; absent when the chain could not be read. */
  readonly merged?: Record<string, unknown>;
  /** The parsed scenario (defaults applied), when it has a valid shape with `model` and `run`. */
  readonly scenario?: ResolvedScenario;
  /** `code: message` of every problem that keeps it from running. */
  readonly errors: readonly string[];
  /** `code: message` of the lint warnings. */
  readonly warnings: readonly string[];
}

/**
 * The scenario at `path` checked the way it will run: `extends` resolved through `read`, the shape
 * (`parseScenario`), `model` and `run` present, then `validateScenario` against `ir`. Every problem
 * is reported instead of thrown, so a draft can be listed with what it lacks (`create_project`,
 * `get_scenario`).
 */
export function checkScenario(
  path: string,
  read: ScenarioReader,
  ir: ProcessIR,
  options: { readonly locale: Locale; readonly elsewhere?: ValidateScenarioOptions['elsewhere'] },
): ScenarioCheck {
  const { locale } = options;
  let merged: Record<string, unknown>;
  try {
    merged = resolveExtends(path, read, locale);
  } catch (error) {
    return { errors: [error instanceof Error ? error.message : String(error)], warnings: [] };
  }
  const parsed = parseScenario(merged, { locale });
  if (!parsed.success) return { merged, errors: schemaIssueLines(parsed.error.issues, { locale }), warnings: [] };
  const missing = [
    ...(parsed.data.model === undefined ? [messages(locale).mcp.patchedMissingModel()] : []),
    ...(parsed.data.run === undefined ? [messages(locale).mcp.patchedMissingRun()] : []),
  ];
  if (missing.length > 0) return { merged, errors: missing, warnings: [] };
  const scenario = parsed.data as ResolvedScenario;
  const problems = validateScenario(scenario, ir, { locale, ...(options.elsewhere === undefined ? {} : { elsewhere: options.elsewhere }) });
  return {
    merged,
    scenario,
    errors: problems.filter((p) => p.severity === 'error').map(problemText),
    warnings: problems.filter((p) => p.severity === 'warning').map(problemText),
  };
}

/** A scenario's diagnostics against the new model, its `extends` read from the scenarios given. */
function scenarioDiagnostics(
  root: string,
  entry: string,
  scenarios: Readonly<Record<string, ScenarioDocument>>,
  report: ValidateBpmnReport,
  locale: Locale,
): CreatedScenario {
  const C = messages(locale).cli;
  const read = (path: string): unknown => {
    const name = path.startsWith(root) ? path.slice(root.length) : '';
    if (!Object.hasOwn(scenarios, name)) {
      throw new Error(C.lilaScenarioUnknown(path.startsWith(root) ? name : path, 'model', root.slice(0, -1), Object.keys(scenarios).sort().join(', ')));
    }
    return scenarios[name];
  };
  const { errors, warnings } = checkScenario(`${root}${entry}`, read, report.ir, { locale });
  return { entry, runnable: errors.length === 0, errors, warnings };
}

/**
 * Creates a `.lila` (#403): one process, the model validated with `validateBpmnXml` (a model with
 * errors is refused unless `allowUnsimulatable`, #632), the scenarios saved as given (a draft that cannot run yet is kept, and its
 * diagnostics come back). The document is encoded before anything touches the disk, and written by
 * `writeLilaFile` (a temporary file and a `rename`, under the `.lila` lock), so an error never
 * leaves a partial file. An existing file is refused, inside the lock, unless `overwrite`.
 */
export async function createLilaProject(request: CreateProjectRequest): Promise<CreateProjectResult> {
  const locale = request.locale ?? 'en';
  const T = agentToolMessages(locale);
  const target = absolute(request.path);
  if (!isLilaPath(target)) throw new Error(T.createNotLila(target));
  const name = request.name.trim();
  if (name === '') throw new Error(T.createEmptyName());

  const source = readBpmnArgument(request.bpmn, locale);
  let { xml } = source;
  assertListsKept(xml, locale);
  let report: ValidateBpmnReport;
  try {
    // #546: validated as the process its scenarios target, the one that will run.
    report = await validateBpmnXml(xml, {
      locale,
      scenarios: (request.scenarios ?? []).map((entry) => entry.scenario as { readonly elements?: unknown } | null),
    });
  } catch (error) {
    throw new Error(T.createModelUnparsable(error instanceof Error ? error.message : String(error)));
  }
  // #632: with `allowUnsimulatable` a model with errors is kept, for documentation; they go to `notes`.
  if (report.errors.length > 0 && request.allowUnsimulatable !== true) {
    throw new Error(T.createModelInvalid(report.errors.length, report.errors.map(problemText).join('; ')));
  }
  // #630: a model without a diagram gets one, as `edit_process` with `layout: true` draws it, so
  // `export_diagram` and the apps show it. A model left undrawn is kept as given, with a note.
  const drawing = await withDiagram(xml, report.ir.id, locale);
  xml = drawing.xml;
  const laidOut = drawing.laidOut;

  const scenarios: Record<string, ScenarioDocument> = {};
  for (const { name: scenarioName, scenario } of request.scenarios ?? []) {
    const entry = lilaScenarioEntryName(scenarioName, locale);
    if (Object.hasOwn(scenarios, entry)) throw new Error(T.createScenarioDuplicate(entry));
    if (!isRecord(scenario)) throw new Error(T.createScenarioNotObject(scenarioName));
    const model = scenario['model'];
    if (model !== undefined && (typeof model !== 'string' || model.replace(/^\.\//, '') !== MODEL_ENTRY)) {
      throw new Error(T.createScenarioModel(scenarioName, String(model)));
    }
    // A scenario that extends none needs its model; inside the archive it is always `model.bpmn`.
    scenarios[entry] = model === undefined && scenario['extends'] === undefined ? { model: MODEL_ENTRY, ...scenario } : { ...scenario };
  }

  // #1414: said in the caller's language, before `encodeLila` refuses it in English.
  const deep = tooDeepScenario([{ scenarios }]);
  if (deep !== undefined) throw new Error(T.jsonTooDeepToWrite(deep, JSON_DEPTH));

  const document: ProjectDocument = {
    version: 1,
    id: crypto.randomUUID(),
    name,
    model: { id: report.ir.id, name: MODEL_ENTRY, xml, revision: 1 },
    scenarios,
    scenarioRevisions: Object.fromEntries(Object.keys(scenarios).map((entry) => [entry, 1])),
    runs: [],
  };
  try {
    encodeLila(document); // every format problem surfaces here, before the disk is touched
  } catch (error) {
    if (error instanceof ProjectFormatError) throw new Error(messages(locale).cli.lilaUnreadable(target, `${error.code}: ${localizedReason(error.message, locale)}`));
    throw error;
  }

  const overwrite = request.overwrite === true;
  const refuseExisting = (): void => {
    if (!existsSync(target)) return;
    const there = statSync(target);
    if (there.isDirectory()) throw new Error(T.createDirectory(target));
    // Followed, as the write follows a symlink: a device or a pipe is never replaced (#1362).
    if (!there.isFile()) throw new Error(messages(locale).cli.exportNotRegular(target));
    if (!overwrite) throw new Error(T.createExists(target));
  };
  assertFolder(dirname(target), locale);
  refuseExisting();
  // The first folder this call creates, if any: removed again when the write fails (QA of #559).
  const created = mkdirSync(dirname(target), { recursive: true });
  try {
    // Checked again inside the lock: another writer may have created the file in between. A new
    // project keeps nothing of the file it replaces (`preserved: null`), so whatever `overwrite`
    // lets it replace is not read first: an unreadable file is replaced, not refused (RM-04 § 10.1).
    await writeLilaFile(target, document, { overwrite: true, preserved: null, beforeWrite: async () => refuseExisting() });
  } catch (error) {
    if (created !== undefined) removeEmptyFolders(dirname(target), created);
    if (error instanceof ProjectIOError && error.code === 'E-ARCHIVO-OCUPADO') throw new Error(messages(locale).cli.lilaBusy(target));
    if (error instanceof NewerLilaError) throw new Error(`${error.code}: ${messages(locale).cli.lilaNewerVersion(target, error.version)}`);
    if (error instanceof ProjectIOError) throw lilaWriteError(error, target, locale);
    throw error;
  }

  const root = `${target}/`;
  return {
    file: target,
    name,
    processId: report.ir.id,
    laidOut,
    warnings: report.warnings.map(problemText),
    notes: [...(source.encodingWarning === undefined ? [] : [source.encodingWarning]), ...report.errors.map((problem) => T.unsimulatableNote(problemText(problem))), ...(drawing.note === undefined ? [] : [drawing.note])],
    scenarios: Object.keys(scenarios).sort().map((entry) => scenarioDiagnostics(root, entry, scenarios, report, locale)),
  };
}
