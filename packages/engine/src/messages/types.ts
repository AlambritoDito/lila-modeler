/**
 * Types of the full engine message catalog (LILA-211).
 *
 * It composes the `core/` subset (`src/core/messages/`) with the namespaces that live outside
 * `core/`: the model validator (`bpmn/validate.ts`), the scenario lint and the zod texts. The
 * rules for an entry are the ones documented in `src/core/messages/types.ts`.
 *
 * PR-2 (CLI `--lang`, MCP `locale`) adds the `cli` and `mcp` namespaces here: the chrome of
 * `cli.ts`/`cli-shared.ts` and of `@lila-modeler/mcp`. They live here and **not** in `core/messages/` on
 * purpose: the web worker bundles `core/` only, and it has no console and no tools to describe.
 */
import type { VersionState } from '../project/versions.js';
import type { CoreChrome, CoreCodeMessages } from '../core/messages/types.js';
import type { RefKind } from '../bpmn/annotate.js';
import type { KnownCatalogType } from '../project/catalog.js';
import type { ConstructionId } from './constructions.js';

export type { Locale } from '../core/messages/types.js';

/** The catalog types the repository manual writes (#986): a risk scale has no annex, and products and data entities are left out (RM-08 § 20). */
export type ManualType = Exclude<KnownCatalogType, 'risk-scale' | 'product' | 'data-entity'>;
/** The annex columns of the manual that no other document has. */
export type ManualColumn =
  | 'name' | 'description' | 'parent' | 'roles' | 'head' | 'heldBy' | 'url' | 'file' | 'assessedOn' | 'evidence'
  | 'measuredIn' | 'target' | 'direction' | 'source' | 'attributes' | 'usedIn' | 'positions'
  | 'where' | 'value' | 'status' | 'date';

/** Message bodies of the codes emitted outside `core/`. */
export interface OuterCodeMessages {
  /* --- bpmn/validate.ts --------------------------------------------- */
  /** R-NOSOP-1: `{id} ({qname})` or `{id} ({qname}, "{name}")` plus the construction. */
  'E-NOSOP': (id: string, qname: string, name: string, construction: string) => string;
  'E-PARSE-INCOMPLETO': (id: string, notice: string) => string;
  'W-PARSE/otro-proceso': (id: string, processId: string, notice: string) => string;
  'W-PARSE/flujo-ausente': (id: string, notice: string) => string;
  'W-PARSE/inofensivo': (id: string, notice: string) => string;
  'W-XOR-DEFAULT-ROTO': (id: string, notice: string) => string;
  'W-MSGFLOW': (processId: string, count: number) => string;
  'W-COND': (flowId: string) => string;
  /** #722: `node` is the node's label, «Name (id)» or the bare id (`nodeLabel`), here and in `E-INALCANZABLE`. */
  'E-GATEWAY-SIN-ARISTAS/sin-entradas': (node: string) => string;
  'E-GATEWAY-SIN-ARISTAS/sin-salidas': (node: string) => string;
  'E-SIN-START': (process: string) => string;
  'E-SIN-END': (process: string) => string;
  'E-INALCANZABLE': (node: string) => string;

  /* --- scenario.ts (lint) ------------------------------------------- */
  'E-RESERVADO': (path: string) => string;
  'E-REF-DESCONOCIDA': (path: string, calendar: string) => string;
  'E-REF-DESCONOCIDA/flujo': (path: string, flowId: string) => string;
  'E-SUBPROC-PARAMETRO': (path: string, id: string) => string;
  'E-ELEMENTO-DESCONOCIDO': (path: string, id: string) => string;
  /** #546: the id is in another process of the file, not in the simulated one. */
  'E-ELEMENTO-DESCONOCIDO/otro-proceso': (
    path: string,
    id: string,
    ownerId: string,
    ownerName: string,
    simulatedId: string,
    simulatedName: string,
  ) => string;
  'E-PROB-EN-NODO': (path: string) => string;
  'E-PROB-RANGO': (path: string, value: number) => string;
  'E-CAMPO-NO-APLICA/solo-inicio': (path: string) => string;
  'E-CAMPO-NO-APLICA/solo-tarea': (path: string) => string;
  'E-CAMPO-NO-APLICA/selection': (path: string) => string;
  'E-CAMPO-NO-APLICA/solo-flujo-xor': (path: string) => string;
  /** ADR-033 § 3: `loop` on an element without a loop marker. */
  'E-CAMPO-NO-APLICA/solo-bucle': (path: string) => string;
  /** ADR-033 § 4 (#701): `instances` on an element without a multi-instance marker. */
  'E-CAMPO-NO-APLICA/solo-multi': (path: string) => string;
  'E-TIMER-RECURSO': (path: string) => string;
  'E-REC-DESCONOCIDO/recurso': (path: string, ref: string) => string;
  'E-REC-DUPLICADO/ref': (path: string, ref: string) => string;
  'E-REC-CANTIDAD/excede-ruta': (
    path: string,
    quantity: number,
    capacity: number,
    ref: string,
  ) => string;
  'E-XOR-SUMA-CERO': (path: string) => string;
  /** ADR-033 § 3, R-LOOP-2: `loop.probability: 1` on a loop marker with no `loopMaximum`. */
  'E-BUCLE-SIN-SALIDA': (path: string) => string;
  'E-SIN-PARADA': (path: string) => string;
  'W-SIN-SEED': (path: string) => string;
  'W-ELEMENTO-SIN-PARAMETROS': (path: string) => string;
  'W-COND-INALCANZABLE': (path: string, flowId: string, gatewayId: string) => string;
  /** R-OR-2, #398: one entry per undeclared flow of an OR that declares probability on some others. */
  'W-OR-PROB-PARCIAL': (path: string, flowId: string, gatewayId: string) => string;

  /* --- scenario.ts (lint): error boundary events (ADR-033 § 5, #702) */
  /** `sum` arrives already formatted as `String(Number(sum.toFixed(6)))`. */
  'E-PROB-ERROR-SUMA/lint': (path: string, hostId: string, sum: string) => string;
  'E-CAMPO-NO-APLICA/solo-error': (path: string) => string;

  /* --- scenario.ts (schema) ----------------------------------------- */
  'E-CLAVE-DESCONOCIDA': (keys: string) => string;

  /* --- project/catalog-lint.ts (#95) --------------------------------- */
  /** `process` is the process id (its slug when it has none); `relation` as in the usage index. */
  'W-REF-SIN-CATALOGO': (process: string, element: string, relation: string, ref: string, type: string) => string;
  /** A supplier or customer whose type is neither role nor unit (RM-06 § 7). */
  'W-REF-SIN-CATALOGO/tipo': (process: string, element: string, relation: string, ref: string) => string;
  /** Something used or made whose type is neither product nor data-entity (RM-08 § 7). */
  'W-REF-SIN-CATALOGO/tipo-objeto': (process: string, element: string, relation: string, ref: string) => string;
  'W-ACTIVIDAD-SIN-RESPONSABLE': (process: string, element: string) => string;
  /** A reference field of a catalog object; `object` is `<type>/<id>`, `found` another type that has the id (RM-03 § 8.2). */
  'W-REF-SIN-CATALOGO/objeto': (object: string, field: string, ref: string, expected: string, found: string | undefined) => string;
  'W-REF-DUPLICADA': (object: string, field: string, ref: string) => string;
  'W-RIESGO-FUERA-DE-ESCALA': (object: string, pair: string, likelihood: number, impact: number, scale: string) => string;
  'W-RIESGO-EVALUACION-INCOMPLETA': (object: string, pair: string, field: string, partner: string) => string;
  'W-RIESGO-EVALUACION-INCOMPLETA/sin-escala': (object: string) => string;
  /** A product that contains itself (RM-08 § 7); `object` is `product/<id>`. */
  'W-PRODUCTO-CICLO': (object: string) => string;
  /** `role.poolLinks` (RM-03 § 8.2): a missing process, a missing resource, a malformed value. */
  'W-UNIDAD-EXTERNA': (object: string) => string;
  'W-SISTEMA-DEPENDENCIA': (object: string) => string;
  'W-SISTEMA-DEPENDENCIA/propio': (object: string) => string;
  'W-ENLACE-POOL/proceso': (object: string, pool: string, process: string) => string;
  'W-ENLACE-POOL/recurso': (object: string, process: string, pool: string) => string;
  'W-ENLACE-POOL/formato': (object: string) => string;

  /** A KPI measurement file (RM-05 § 9.2): `file` is its path; a place is a process id, and an element of it. */
  'W-MEDICION-SIN-KPI': (file: string, kpi: string, count: number) => string;
  'W-MEDICION-DUPLICADA': (file: string, count: number, date: string) => string;
  'W-MEDICION-CONFLICTO': (file: string, count: number, date: string) => string;
  'W-MEDICION-AMBITO': (file: string, count: number, process: string, element: string | undefined) => string;

  /** A quality record (RM-10 § 9.1): `file` is its path, `state` a state token. */
  'W-REGISTRO-AUSENTE': (file: string, field: string, target: string) => string;
  'W-REGISTRO-ESTADO': (file: string, field: string, state: string) => string;
  'W-REGISTRO-ESTADO/accion': (file: string, state: string, action: string) => string;
  'W-REGISTRO-FECHAS': (file: string, field: string, other: string) => string;
  'W-REGISTRO-LIMITE': (count: number) => string;

  /* --- project/catalog-lint.ts (#962, RM-05 § 9.2) ------------------- */
  'W-KPI-METRICA/unidad': (kpi: string, unit: string, metric: string) => string;
  'W-KPI-METRICA/nivel': (kpi: string, metric: string, process: string, element: string | undefined) => string;

  /* --- versions (#1224, RM-09 § 2.4): `file` is the card, `name` the frozen file --- */
  'W-VERSION-CAMBIADA': (file: string, name: string) => string;
  'W-VERSION-INCOMPLETA': (file: string, name: string) => string;
  'W-VERSION-LIBERADAS': (count: number, process: string, ids: string) => string;

  /* --- project/map-lint.ts (#776, RM-02 § 8.2) ----------------------- */
  /** `item` is the node's or link's id, or `#<position>` (from 1) when it has no string id. */
  'W-MAPA-ELEMENTO/nodo': (map: string, item: string) => string;
  'W-MAPA-ELEMENTO/enlace': (map: string, item: string) => string;
  'W-MAPA-PROCESO-AUSENTE': (map: string, node: string, process: string) => string;
  'W-MAPA-SUBMAPA-AUSENTE': (map: string, node: string, target: string) => string;
  'W-MAPA-CICLO': (map: string, node: string, target: string) => string;
  'W-MAPA-PADRE': (map: string, node: string, parent: string) => string;
  'W-MAPA-ENLACE': (map: string, link: string) => string;
  /** RM-07 § 9 (#1154). `value` is the JSON text of the kind, already cut. */
  'W-MAPA-TIPO': (map: string, value: string) => string;
  'W-MAPA-OBJETO-TIPO': (map: string, node: string, type: string) => string;
  'W-MAPA-OBJETO-AUSENTE': (map: string, node: string, type: string, object: string) => string;
}

export type CodeMessages = CoreCodeMessages & OuterCodeMessages;

/** Display text of every row of the R-NOSOP-2 catalogue (`docs/SEMANTICS.md` § 3). */
export type Constructions = Record<ConstructionId, string>;

/**
 * Texts of the zod layer: the error map of `parseScenario` and the `message:` strings that live
 * inside `ScenarioSchema` and therefore never reach the map.
 *
 * The operators (`<`, `≤`, `>`, `≥`) and the joined lists arrive already rendered, so a number or
 * a key set reads the same in both locales.
 */
export interface ZodMessages {
  /** zod type name, e.g. `string` -> `a string`. Unknown names come back unchanged. */
  typeName: (name: string) => string;
  /** Unit of a size bound, by container: `string` counts characters, everything else elements. */
  units: (origin: string, amount: number | bigint) => string;
  required: (expected: string) => string;
  wrongType: (expected: string, received: string) => string;
  tooBigNumber: (operator: string, maximum: string) => string;
  tooBigSize: (maximum: string, units: string) => string;
  tooSmallNumber: (operator: string, minimum: string) => string;
  tooSmallSize: (minimum: string, units: string) => string;
  invalidValue: (value: string) => string;
  invalidValues: (values: string) => string;
  unrecognizedKey: (key: string) => string;
  unrecognizedKeys: (keys: string) => string;
  invalidUnion: () => string;

  /** `min ≤ max` / `min ≤ mode ≤ max` of a distribution, named by its `type`. */
  distributionMinMax: (type: string) => string;
  distributionMinModeMax: (type: string) => string;
  startIso: () => string;
  startInvalidDate: (start: string, monthDay: string) => string;
  startInvalidTime: (start: string, clock: string) => string;
  startInvalidOffset: (start: string, offset: string) => string;
  currencyIso: () => string;
  /** ADR-033 § 3: `elements.<id>.loop` with neither or both of `count` and `probability`. */
  loopExactlyOne: () => string;
  intervalFrom: () => string;
  intervalTo: () => string;
  intervalOrder: () => string;
  /** #82: the day selectors of a calendar interval and its holidays. */
  intervalSelector: () => string;
  monthDay: () => string;
  monthWeekdayNth: () => string;
  annualDate: () => string;
  holidayDate: () => string;
}

/**
 * Chrome of the `lila` CLI (`cli.ts`) and of the code it shares with the MCP server
 * (`cli-shared.ts`): usage, table and section titles, the labels of a problem line, and the errors
 * of the argument parsing. The Bizagi table titles (`Process elements`, `Sequence flows`,
 * `Resources`, `Process summary (extras)`) and every column name are **not** here: they are the
 * parity contract with Bizagi (`docs/BIZAGI_PARITY.md`) and read the same in both locales.
 *
 * Entries are message **bodies**: `lila <command>: ` is `commandError()`, exactly like `coded()`
 * puts the `CODE: ` prefix on a problem.
 */
export interface CliMessages {
  /** `lila --help`, and what an empty or wrong command line prints. */
  usage: () => string;

  /* --- `lila validate` ---------------------------------------------- */
  /** `subject` is `id` or `id (name)`, already assembled by the caller. */
  process: (subject: string) => string;
  exportedBy: (exporter: string, version: string) => string;
  nodes: (count: number, byType: string) => string;
  flows: (count: number) => string;
  /** Mark of the default flow of a XOR, appended to its line. */
  defaultFlow: () => string;
  otherProcesses: (ids: string) => string;
  /** Closing line of `validate`; not pluralised, same as the CLI has always printed it. */
  problemCounts: (errors: number, warnings: number) => string;
  /** #95: title of the catalog warnings of a version 3 `.lila`, printed only when there are some. */
  catalogWarnings: (count: number) => string;
  errorLabel: () => string;
  warningLabel: () => string;

  /* --- `lila run` --------------------------------------------------- */
  scenario: (name: string) => string;
  runHeader: (seed: number, replications: number, unit: string) => string;
  /** Appended to `runHeader` after a `·` when the scenario declares one. */
  currency: (currency: string) => string;
  bottlenecks: () => string;
  /** Title of the per-outcome table of `lila run` (#316). */
  outcomes: () => string;
  noResourceWait: () => string;
  warnings: () => string;

  /* --- `lila compare` ----------------------------------------------- */
  comparedScenarios: () => string;
  timeUnitHeader: (unit: string) => string;
  columnName: () => string;
  columnFile: () => string;
  columnSeed: () => string;
  columnReplications: () => string;
  baseColumn: (name: string) => string;
  significantMark: () => string;

  /* --- `--xlsx` workbook (issue #80) -------------------------------- */
  /**
   * Sheet names and the labels of the sheets the spreadsheet adds on top of the CSV tables
   * (`Summary`, `Parameters`, `Comparison`). The **column** names of the Elements / Flows /
   * Resources tables are not here: they are the Bizagi contract of `docs/BIZAGI_PARITY.md` and
   * come from `format.ts` untranslated, exactly as in the CSV.
   */
  xlsxSheetSummary: () => string;
  xlsxSheetElements: () => string;
  xlsxSheetFlows: () => string;
  xlsxSheetResources: () => string;
  xlsxSheetParameters: () => string;
  /** The resource-wait percentiles sheet of `exportResults` (#666). */
  xlsxSheetPercentiles: () => string;
  xlsxSheetComparison: () => string;
  xlsxColumnSection: () => string;
  xlsxColumnParameter: () => string;
  xlsxColumnValue: () => string;
  xlsxSectionProcess: () => string;
  xlsxSectionOutcomes: () => string;
  xlsxSectionPayroll: () => string;
  xlsxSectionRun: () => string;
  xlsxSectionArrivals: () => string;
  xlsxSectionTasks: () => string;
  xlsxSectionGateways: () => string;
  xlsxSectionCalendars: () => string;
  xlsxCapacity: () => string;
  xlsxWorkingHours: () => string;
  xlsxPayrollCost: () => string;
  xlsxTotal: () => string;
  /**
   * `Notes` block of the `Summary` sheet (#358, #359): what the numbers next to it mean, so a
   * workbook read away from the app does not invite the wrong arithmetic. Text only — the block
   * adds no metric and changes no value.
   */
  xlsxSectionNotes: () => string;
  xlsxNoteDurations: () => string;
  xlsxNoteSeconds: () => string;
  /**
   * Label of the `Cost per case` note. It is a catalog string and not `columnHeader`'s label,
   * which is English by contract (`docs/RESULTS_FORMAT.md` § 10) and left the Spanish `Notas`
   * block half translated.
   */
  xlsxCostPerCase: () => string;
  xlsxNoteCostPerCase: () => string;
  xlsxNotePayroll: () => string;
  /** Column headers of the `Comparison` sheet, one group per compared scenario. */
  xlsxDelta: (scenario: string) => string;
  xlsxDeltaRelative: (scenario: string) => string;
  xlsxCi95Low: (scenario: string) => string;
  xlsxCi95High: (scenario: string) => string;
  xlsxOverlap: (scenario: string) => string;

  /* --- process document (`process-document.ts`, #454) --------------- */
  /** Cover lines: `lila:versionTag` of the process, the export date and the engine version. */
  docVersion: (version: string) => string;
  docDate: (date: string) => string;
  docGeneratedBy: (version: string) => string;
  docDescription: () => string;
  docNoDescription: () => string;
  /** Label of an extended attribute value that names no attribute (#509). */
  docAttributeNoRef: () => string;
  /** The single Heading 1 when the process has no lanes. */
  docElements: () => string;
  /** Heading 1 of the elements outside every lane, when the process has lanes. */
  docNoLane: () => string;
  /** Labels of an element's paragraphs. */
  docType: () => string;
  docId: () => string;
  docLane: () => string;
  docSubprocess: () => string;
  docAttachedTo: () => string;
  docDocumentation: () => string;
  docNote: () => string;
  docResponsibilities: () => string;
  docScenario: (name: string) => string;
  docResults: () => string;
  docDiagramAlt: () => string;
  /** #733: a reference whose id is no object of the type it expects, in a document with catalog names. */
  docNotInCatalog: (id: string) => string;
  docContents: () => string;
  docPersonOmitted: () => string;
  /** RM-07 § 4.4: the processes that use an object; `partial`, some could not be read, so `count` is a minimum. */
  mapUsedBy: (count: number, partial: boolean) => string;
  /** RM-08 § 8: the processes that make a product or a data entity; `partial` as in `mapUsedBy`. */
  mapMadeBy: (count: number, partial: boolean) => string;
  /** RM-08 § 8: the two numbers at the bottom of such a box, `+` after each when `partial`. */
  mapMadeAndUsedBy: (made: number, used: number, partial: boolean) => string;
  /** RM-07 § 4.5: the relations of a map over the limit. */
  mapRelationsLeftOut: (count: number) => string;
  docUnknownValue: () => string;

  /* --- #987, the risk and control report (`risk-report.ts`) --- */
  riskReportTitle: () => string;
  riskReportNeedsCatalog: () => string;
  riskReportRepository: () => string;
  /** On the cover when persons are left out. */
  riskReportFreeText: () => string;
  riskReportSection: (section: 'summary' | 'register' | 'matrix' | 'controls' | 'gaps' | 'unassessed' | 'holders') => string;
  riskReportGap: (gap: 'risks' | 'elements' | 'controls' | 'references') => string;
  riskReportColumn: (column: 'measure' | 'value' | 'counted' | 'number' | 'name' | 'id' | 'method' | 'risks' | 'missing' | 'writtenIn' | 'element' | 'reason' | 'role' | 'persons') => string;
  riskReportMeasure: (measure: 'risks' | 'controls' | 'uncontrolled' | 'elements' | 'unassessed') => string;
  riskReportCounted: (measure: 'risks' | 'controls' | 'uncontrolled' | 'elements' | 'unassessed') => string;
  riskReportOf: (count: number, examined: number) => string;
  riskReportIncomplete: (processes: string) => string;
  riskReportNone: () => string;
  riskReportNotSet: () => string;
  /** A `method` token of RM-03 § 4.6; an unknown one reads as written. */
  riskReportMethod: (token: string) => string;
  riskReportReason: (reason: 'outside' | 'incomplete' | 'no-scale' | 'no-grid') => string;
  riskReportMatrixKey: () => string;
  riskReportMatrixTooLarge: (risks: number, controls: number) => string;
  riskReportCatalog: (name: string) => string;
  /** With persons on: a person written where a role, risk or control belongs. */
  riskReportIsPerson: (name: string) => string;
  /** A note for the caller of a report that was written. */
  riskReportUnreadable: (name: string, slug: string, message: string) => string;
  /** #733, the report per role. */
  docUnit: () => string;
  /** #1145: after the name of a unit outside the organization; `from` is the marked unit above it. */
  docExternal: (from?: string) => string;
  docElement: () => string;
  docRoleTotals: () => string;
  docRoleNoResponsibilities: () => string;

  /* --- #779, the "Risks and controls" section of the process document --- */
  docRisks: () => string;
  docRiskProcess: () => string;
  docRisk: () => string;
  docRiskControl: () => string;
  docRiskOwner: () => string;
  docRiskInherent: () => string;
  docRiskResidual: () => string;
  docRiskControls: () => string;
  docRiskKind: () => string;
  docRiskFrequencyHeader: () => string;
  /** The column of the key controls, and its cell for one. */
  docRiskKey: () => string;
  docRiskNotAssessed: () => string;
  docRiskNotPlaceable: () => string;
  docRiskScaleNotInCatalog: () => string;
  /** A `kind` or `frequency` token of RM-03 § 4.6; an unknown one reads as written. */
  docRiskControlKind: (token: string) => string;
  docRiskFrequency: (token: string) => string;
  docRiskMore: (count: number) => string;
  docRiskTruncated: (count: number) => string;

  /* --- `buildRepositoryManual` (repository-manual.ts, #985) --- */
  manualProcessCount: (included: number, total: number) => string;
  manualPersonsLeftOut: () => string;
  manualNoRasterizer: () => string;
  manualDiagramAlt: (process: string) => string;
  manualScale: (percent: number) => string;
  manualNoDiagram: () => string;
  manualNotDrawable: () => string;
  manualRasterFailed: () => string;
  manualTooLarge: () => string;
  manualUnreadable: () => string;
  manualNoDescriptions: () => string;
  manualNotSimulated: (count: number) => string;
  manualOtherProcesses: () => string;
  manualNote: (process: string, note: string) => string;
  manualRelation: () => string;
  manualProcess: () => string;
  manualCalls: () => string;
  manualCalledBy: () => string;
  manualOutside: (activity: string) => string;
  manualCallsHeading: () => string;
  /** A BPMN element type in words, by its local name (`CallActivity`); unknown ones read «Element». */
  manualElementType: (local: string) => string;
  /** The label of the line of `lila:*Ref` ids of one kind, in the process document and the manual. */
  manualRefKind: (kind: RefKind) => string;
  manualUnlisted: (count: number) => string;
  /** An element without a name where another one mentions it; `type` is its type in words. */
  manualUnnamed: (type: string) => string;
  manualUnnamedAttribute: () => string;
  manualUnnamedProcess: () => string;
  /** The title of the manual of a repository without a name. */
  manualTitle: () => string;
  manualUnknownProcess: (slug: string) => string;
  manualNoProcess: () => string;
  /* --- the catalog annexes of the manual (#986) --- */
  manualAnnex: (type: ManualType) => string;
  /** One object's type, in the table of a chapter. */
  manualObjectType: (type: ManualType) => string;
  manualCount: (type: ManualType, count: number) => string;
  manualColumn: (column: ManualColumn) => string;
  manualObjectsHeading: () => string;
  /** `counts` arrives joined, each from `manualCount`. */
  manualOmitted: (counts: string) => string;
  manualNothingOmitted: () => string;
  manualNoCatalog: () => string;
  manualIncomplete: (processes: string) => string;
  manualOtherUses: (count: number) => string;
  /** Processes that are not in the manual and could not be read: the counts above leave them out. */
  manualUncounted: (processes: string) => string;
  manualAttached: (mediaType: string, size: string) => string;
  manualKpiDirection: (token: string) => string;
  manualKpiSource: (token: string) => string;
  manualBytes: (size: string) => string;
  /* --- the KPI values of the manual (#989); their words are those of `lila kpi status` --- */
  manualKpiHeading: () => string;
  manualKpiValues: (date: string) => string;
  /** The run of a simulated value. */
  manualKpiRun: (scenario: string, replications: number) => string;
  manualKpiUndated: () => string;
  manualKpiNoElement: () => string;
  manualKpiElsewhere: (count: number) => string;
  manualKpiOnlyElsewhere: () => string;

  /* --- `chartsSvg()` (charts.ts, #636): the app's Results charts --- */
  chartUtilization: () => string;
  chartInstances: () => string;
  chartPercentiles: (unit: string) => string;
  chartCycle: () => string;
  chartWait: () => string;
  chartHistogram: (unit: string) => string;
  chartHistogramSub: (cases: number, replications: number) => string;
  /** A chart's description and alt text: every value, since the table is the source. */
  chartValue: (label: string, text: string) => string;
  chartNoValue: () => string;
  chartCases: (n: number) => string;
  chartCasesAxis: () => string;
  /** Short name of a time unit (`s`, `min`, `h`, `day`), for a duration that also reads in hours. */
  chartUnit: (unit: 's' | 'min' | 'h' | 'day') => string;

  /* --- `compareWarnings()` (cli-shared.ts) -------------------------- */
  mixedTimeUnit: (unit: string, others: string) => string;
  differentSeeds: (seeds: string) => string;
  fewReplications: (label: string) => string;
  /** `count` is how many warnings of that code were dropped, never the total. */
  moreWarnings: (count: number) => string;

  /* --- loading a model or a scenario (cli-shared.ts) ---------------- */
  invalidJson: (file: string, detail: string) => string;
  /** Its own entry: `patch_scenario` rewrites this label into its own (`docs/MCP.md`). */
  invalidScenarioLabel: () => string;
  missingModel: (file: string) => string;
  missingRun: (file: string) => string;
  temporaryFileClosed: (file: string) => string;
  cannotWrite: (target: string) => string;

  /* --- arguments ---------------------------------------------------- */
  commandError: (command: string, body: string) => string;
  unknownCommand: (command: string) => string;
  integerRequired: (option: string, raw: string) => string;
  safeIntegerRequired: (option: string, raw: string) => string;
  minimumIntegerRequired: (option: string, minimum: number, raw: string) => string;
  expectedPositionals: (expected: string) => string;
  bpmnPath: () => string;
  runPaths: () => string;
  comparePaths: () => string;
  missingBpmnPath: () => string;
  modelMismatch: (modelPath: string, scenarioModel: string) => string;
  modelMismatchIn: (modelPath: string, scenarioModel: string, file: string) => string;
  mcpNoArguments: () => string;
  mcpMissingPackage: (packageName: string) => string;
  /** `accepted` arrives already joined (`en, es`), like every list in the catalog. */
  invalidLang: (value: string, accepted: string) => string;
  missingLangValue: (accepted: string) => string;

  /* --- a `.lila` as input (#466), shared by the CLI and the MCP server -- */
  /** `slugs` arrives already joined (`cobro, pedido`). */
  lilaProcessRequired: (file: string, slugs: string) => string;
  lilaUnknownProcess: (file: string, slug: string, slugs: string) => string;
  processOnlyForLila: () => string;
  /** #726: warnings of a `.bpmn` that is not the UTF-8 it should be. */
  encodingAssumed: (file: string) => string;
  encodingMismatch: (file: string, declared: string, readAs: string) => string;
  encodingReplaced: (file: string, readAs: string) => string;
  lilaUnreadable: (file: string, detail: string) => string;
  lilaNewerVersion: (file: string, version: number) => string;
  lilaChecksum: (entry: string) => string;
  lilaInflated: () => string;
  /** `available` arrives already joined, or empty when the process has no scenarios. */
  lilaScenarioNotFound: (name: string, slug: string, file: string, available: string) => string;
  /** Same as `lilaScenarioNotFound`, where no file of that name was looked for. */
  lilaScenarioUnknown: (name: string, slug: string, file: string, available: string) => string;
  lilaScenarioAmbiguous: (name: string, matches: string) => string;
  lilaScenarioEntryName: (name: string) => string;
  /** #1147: `entry` (a `model.bpmn` of `file`) is not UTF-8 and the write would change it. */
  lilaModelNotUtf8: (file: string, entry: string) => string;
  /** #1361: the same for `entry`, a scenario of `file`. */
  lilaScenarioNotUtf8: (file: string, entry: string) => string;
  /** #1361: the same for a scenario file written where it lies. */
  scenarioNotUtf8: (file: string) => string;
  /** #1361: `file`, a scenario just written (or that would be), took U+FFFD from a file or version that has no more than that. */
  manifestNotUtf8: (file: string) => string;
  lilaManifestNotUtf8: (file: string) => string;
  scenarioHoldsUnreadable: (file: string) => string;
  lilaChangedOnDisk: (file: string) => string;
  /** Another writer held the file's lock for too long (the busy code of `project-fs/lilaFile.ts`). */
  lilaBusy: (file: string) => string;
  lilaReadOnly: (file: string) => string;
  lilaLeftover: (file: string, path: string, kind: 'folder' | 'file', reason: string) => string;
  lilaBrokenLink: (file: string) => string;

  /* --- app-free exports (#538): `lila export` and the MCP export tools -- */
  exportNeedsLila: (file: string) => string;
  reportNeedsLila: (file: string) => string;
  /** `runs` arrives already joined (`id (scenario), …`), empty when the process has none. */
  exportRunUnknown: (id: string, slug: string, file: string, runs: string) => string;
  /* --- `--version` of the exports (#1230, RM-09 § 11); `versions` is empty when the process has none --- */
  exportVersionUnknown: (id: string, slug: string, file: string, versions: string) => string;
  exportVersionWithRun: () => string;
  exportVersionNeedsProject: () => string;
  exportVersionNeedsKind: () => string;
  /** `scenario` is empty when no scenario was named. */
  exportNoRun: (file: string, slug: string, scenario: string) => string;
  exportNoCurrentRun: (file: string, slug: string, runs: string) => string;
  exportRunAmbiguous: (file: string, slug: string, scenarios: string) => string;
  exportRunStale: (id: string, slug: string, file: string) => string;
  exportNoDiagram: () => string;
  reservedModelId: (element: string) => string;
  exportDiagramNone: () => string;
  exportDiagramUnreadable: (detail: string) => string;
  exportDocxNoDiagram: () => string;
  exportDocumentNoRun: () => string;
  exportDocxNoCharts: () => string;
  exportNoHistogram: () => string;
  /** #666: a stored run cannot be reproduced from its inputs (re-run mismatch, cancelled, other replications). */
  exportPercentilesNotReproduced: () => string;
  /** #666: the re-simulation of a stored run failed; `reason` is the engine's message. */
  exportPercentilesFailed: (reason: string) => string;
  exportTargetExists: (target: string) => string;
  exportSameTarget: (target: string) => string;
  /** `code` is the system's, e.g. `ENAMETOOLONG`. */
  exportWriteFailed: (target: string, code: string) => string;
  exportAlreadyWritten: (files: string) => string;
  exportNotDirectory: (path: string) => string;
  /** An export whose destination is a device, a pipe or a socket (#1362). */
  exportNotRegular: (target: string) => string;
  exportUnknownKind: (kind: string) => string;
  exportPaths: () => string;
  /** `accepted` arrives already joined (`docx, html`). */
  exportInvalidFormat: (value: string, accepted: string) => string;
  exportOutRequired: (kind: string) => string;
  exportTargetIsSource: (target: string) => string;
  exportTargetInProject: (target: string) => string;
  /** `code` is the reader's own; `reason` says what it found. */
  exportFolderUnreadable: (folder: string, code: string, reason: 'model' | 'link' | 'manifest') => string;
  exportFileNeeded: (path: string) => string;
  exportRunAndScenario: () => string;
  /* --- the run overlay of `lila export diagram` / `export_diagram` (#669) -- */
  exportProcessNeedsProject: () => string;
  exportOverlayNeedsLila: (file: string) => string;
  exportOverlayNoRun: (overlay: string, detail: string) => string;
  exportRunNeedsOverlay: () => string;
  exportInvalidOverlay: (value: string) => string;
  /** The heat map's badge: the task's mean resource wait, `wait` with its short unit. */
  exportOverlayWait: (wait: string) => string;
  /** The mark of the bottleneck ranking's tasks in the heat map. */
  exportOverlayBottleneck: () => string;
  /* --- saving a run into a `.lila` (#538): `lila run --save`, `run_simulation` `saveRun` -- */
  saveRunNeedsLila: () => string;
  saveRunNeedsArchiveScenario: (scenario: string) => string;
  lilaRunStale: (file: string, scenario: string) => string;
  runSaved: (id: string, file: string, slug: string) => string;
  /* --- outlines and `lila process` (#97), shared by the CLI and the MCP server -- */
  /** `detail` is one problem per line, already joined. */
  outlineInvalid: (detail: string) => string;
  outlineDuplicateId: (id: string) => string;
  outlineBadId: (id: string) => string;
  outlineProtoId: (id: string) => string;
  outlineReservedId: (id: string) => string;
  outlineDuplicateLane: (lane: string) => string;
  outlineUnknownLane: (step: string, lane: string) => string;
  outlineStartUnknownLane: (start: string, lane: string) => string;
  outlineFromWithoutStarts: (step: string) => string;
  outlineUnknownStart: (step: string, start: string) => string;
  outlineStartUnused: (start: string) => string;
  outlineStartManySteps: (start: string, steps: string) => string;
  outlineUnknownTarget: (step: string, target: string) => string;
  outlineBranchesNeedGateway: (step: string, type: string) => string;
  outlineManyNextNeedGateway: (step: string) => string;
  outlineBranchTarget: (step: string) => string;
  outlineBoundaryTarget: (boundary: string) => string;
  outlineManyDefaults: (step: string) => string;
  outlineEventGatewayTarget: (step: string, target: string) => string;
  outlineEventTargetWaysIn: (target: string, gateway: string, waysIn: string) => string;
  outlineMessageNeedsEventGateway: (step: string) => string;
  outlineDuplicateData: (step: string, name: string, direction: string) => string;
  outlineDuplicateNote: (step: string, text: string) => string;
  outlineEndWithNext: (step: string) => string;
  outlineFieldNotApplicable: (step: string, field: string, type: string) => string;
  outlineProbabilityOnAnd: (step: string) => string;
  outlineProbabilitySum: (step: string, sum: number) => string;
  outlineBadDuration: (step: string, text: string) => string;
  /** `detail` is the validator's problems, one per line. */
  outlineBpmnInvalid: (detail: string) => string;
  outlineNoProcess: () => string;
  outlineUnsupported: (id: string, type: string) => string;
  outlineLostFlow: (id: string) => string;
  outlineStartManyFlows: (start: string, flows: string) => string;
  outlineDroppedTrigger: (id: string, definitions: string) => string;
  outlineFileUnreadable: (file: string, detail: string) => string;
  outlineUnknownKey: (key: string) => string;
  outlineNotObject: () => string;
  outlineNotText: () => string;
  outlineNotTextList: () => string;
  outlineNotList: () => string;
  outlineNotBoolean: () => string;
  outlineNotProbability: () => string;
  outlineNotQuantity: () => string;
  outlineNoSteps: () => string;
  outlineBadType: (value: string, accepted: string) => string;
  outlineBadNext: () => string;
  outlineBadFrom: () => string;
  outlineBadEnd: () => string;
  outlineBadChoice: (accepted: string) => string;
  outlineBadResource: () => string;
  outlineBadSelection: () => string;
  outlineNoWayOut: (step: string) => string;
  outlineLayoutFailed: (detail: string) => string;
  outlineXorAndJoin: (join: string, split: string) => string;
  /** `names` arrives already joined. */
  outlineDroppedPools: (names: string) => string;
  outlineDroppedMessageFlows: (count: number) => string;
  outlineDroppedEventNames: (events: string) => string;
  outlineDroppedArtifacts: (count: number) => string;
  outlineDroppedDefaults: (ids: string) => string;
  outlineDroppedFlowNames: (flows: string) => string;
  /** `notes` arrives already joined: `step "text"`, … */
  outlineMergedNotes: (notes: string) => string;
  outlineDroppedTimerExpressions: (ids: string) => string;
  outlineDroppedProbabilities: (flows: string) => string;
  /** `kinds` are keys joined by `,` (`arrivals,calendars`): arrivals, calendars, costs, capacities, conditions. */
  outlineScenarioOutside: (kinds: string) => string;
  processSlugNewFile: (slug: string, derived: string) => string;
  processNotLila: (file: string) => string;
  processBadSlug: (slug: string) => string;
  processExists: (slug: string, file: string) => string;
  /** One-line summary of `create_process` / `lila process create`. */
  processCreated: (name: string, slug: string, file: string, steps: number, lanes: number, newFile: boolean) => string;
  processDryRun: (name: string, slug: string, file: string, steps: number, lanes: number, newFile: boolean) => string;
  processUnknownSubcommand: (sub: string) => string;
  processMissingOption: (option: string) => string;
  processShowHeader: (name: string, slug: string) => string;
  processShowLanes: (lanes: string) => string;
  /* --- edits and `lila process edit` (#98), shared by the CLI and the MCP server -- */
  editInvalid: (detail: string) => string;
  editBpmnInvalid: (detail: string) => string;
  editContentLoss: (detail: string) => string;
  /* --- content a writer cannot carry to its output (#724); `line` is 1-based ---- */
  lossDuplicateId: (id: string, tag: string, line: number) => string;
  lossReservedId: (id: string, tag: string, line: number) => string;
  lossIllegalId: (id: string, tag: string, line: number) => string;
  lossStrayText: (text: string, line: number) => string;
  lossMisplaced: (tag: string, line: number, anchor: string) => string;
  lossMixedContent: (tag: string, parent: string, line: number) => string;
  lossTwinAttribute: (attributes: string, tag: string, line: number) => string;
  lossPrefixedAttribute: (attribute: string, element: string) => string;
  lossDanglingRef: (property: string, ref: string, element: string) => string;
  lossOther: (detail: string) => string;
  /** `options="a,b"` on a `lila:attributeDefinition` (#1042); `id` is `''` when it has none. */
  lossListAttribute: (tag: string, id: string, line: number) => string;
  /** A namespace IRI written with an entity other than XML's five (#1148); `entity` is `&name;`. */
  lossIriEntity: (entity: string, line: number) => string;
  /** A write would move or drop something by its namespace (#1174); `name` as the file writes it, if known. */
  /** A write would drop an element, and not for its namespace (#1174). */
  lossName: (name: string) => string;
  lossNamespaces: (name: string | undefined, iri: string | undefined) => string;
  /** One of Lila's prefixes is bound to another namespace and used (RM-06 § 7). */
  prefixInUse: (prefix: string, iri: string) => string;
  /* Why a side of a comparison of versions cannot be read (RM-09, `docs/VERSIONS.md` § 6.1). */
  unreadableContentMissing: () => string;
  unreadableNotXml: () => string;
  unreadableNoDefinitions: () => string;
  unreadableTooDeep: () => string;
  editUnknownId: (id: string) => string;
  editNotAStep: (id: string, type: string) => string;
  editOtherProcess: (id: string, process: string) => string;
  editBadId: (id: string) => string;
  editIdTaken: (id: string) => string;
  editAfterAndBetween: () => string;
  editAfterAndBefore: () => string;
  editBeforeOrAfter: () => string;
  editAfterEnd: (id: string) => string;
  editAfterAmbiguous: (id: string, count: number) => string;
  editNoFlowBetween: (from: string, to: string) => string;
  editOtherContainer: (from: string, to: string) => string;
  editFromEnd: (id: string) => string;
  editToStart: (id: string) => string;
  editProbabilityNeedsChoice: (id: string) => string;
  editNeedsScenario: (field: string, scenario: string) => string;
  editRemoveAmbiguous: (id: string, incoming: number, outgoing: number) => string;
  editRemoveBoundary: (id: string, boundaries: string) => string;
  editCannotRemove: (id: string, type: string) => string;
  editLaneHasSubLanes: (lane: string, children: string) => string;
  editLaneNotEmpty: (lane: string, nodes: string) => string;
  editLaneTargetNotLeaf: (lane: string, children: string) => string;
  editLaneSameTarget: (lane: string) => string;
  editLaneNotSibling: (lane: string, other: string) => string;
  editLaneSelf: (lane: string) => string;
  editNoNote: (step: string, text: string, notes: string) => string;
  editNoDataObject: (name: string, names: string) => string;
  editDataNotConnected: (name: string, step: string) => string;
  editBoundaryNeedsActivity: (id: string, boundaries: string) => string;
  editNotOneEnd: (id: string, ends: string) => string;
  editLaneUnknown: (lane: string, lanes: string) => string;
  editLaneAmbiguous: (lane: string, ids: string) => string;
  editLaneOutsideProcess: (id: string) => string;
  editProbabilityNote: (gateway: string, scenario: string, sum: number, flows: string) => string;
  editScenarioRemoved: (scenario: string, id: string, removed: string) => string;
  editScenarioBroken: (detail: string) => string;
  editPositionAfter: (id: string) => string;
  editPositionBetween: (from: string, to: string) => string;
  editPositionAlone: () => string;
  editPositionLane: (lane: string) => string;
  editAdded: (id: string, type: string, position: string) => string;
  editConnected: (from: string, to: string, flow: string) => string;
  editBoundaryAdded: (id: string, host: string, interrupting: boolean, target: string) => string;
  editRemovedFlow: (id: string) => string;
  editRemovedStep: (id: string, reconnected: string, also: string) => string;
  editAlsoRemoved: (ids: string) => string;
  editRenamed: (id: string, before: string, after: string) => string;
  editRetyped: (id: string, from: string, to: string) => string;
  editMoved: (id: string, lane: string) => string;
  editLaneAdded: (name: string, id: string) => string;
  editLaneRemoved: (lane: string, id: string, to: string, nodes: string) => string;
  editLastLaneRemoved: (lane: string, id: string) => string;
  editLaneMoved: (lane: string, where: 'before' | 'after', other: string) => string;
  editNoteAdded: (step: string, text: string, id: string) => string;
  editNoteExists: (step: string, text: string) => string;
  editNoteNotStep: (id: string, type: string) => string;
  editNoteRemoved: (step: string, text: string, ids: string) => string;
  editDataAdded: (name: string, step: string, direction: 'in' | 'out', id: string, created: boolean) => string;
  editDataExists: (name: string, step: string, direction: 'in' | 'out') => string;
  editDataRemoved: (name: string, step: string | undefined, ids: string) => string;
  editRemovedElement: (id: string, type: string, also: string) => string;
  /** One-line summary of `edit_process` / `lila process edit`. */
  processEdited: (name: string, slug: string, file: string, operations: number, removed: number) => string;
  processEditDryRun: (name: string, slug: string, file: string, operations: number, removed: number) => string;
  editOpsUnreadable: (file: string, detail: string) => string;
  editNotList: () => string;
  editUnknownOp: (op: string, accepted: string) => string;
  editBadBetween: () => string;
  editDuplicateLane: (lane: string) => string;
  editLayoutFailed: (detail: string) => string;
  /* `setCalledProcess` (#664) */
  editNotACallActivity: (id: string, type: string) => string;
  editCallNeedsLila: () => string;
  editCallUnknownProcess: (slug: string, slugs: string) => string;
  editCallSelf: (slug: string, processId: string) => string;
  editCallShared: (slug: string, processId: string, others: string, count: number) => string;
  editCallUnresolved: (slug: string, declared: string) => string;
  editBadCalledProcess: () => string;
  editCalled: (id: string, name: string, slug: string) => string;
  editCallCleared: (id: string) => string;

  /* --- `resolveExtends` (`scenario.ts`) and JSON Patch (`json-patch.ts`), #645 ---------------- */
  /** `chain` is the files of the cycle, already joined by ` -> `. */
  extendsCycle: (chain: string) => string;
  scenarioNotObject: (file: string) => string;
  extendsNotPath: (file: string) => string;
  /** `__proto__` as a calendar, pool or element key (#802). */
  scenarioReservedId: (path: string) => string;
  patchRoot: () => string;
  patchBadPointer: (pointer: string) => string;
  patchForbiddenSegment: (key: string, pointer: string) => string;
  patchForbiddenKey: (key: string, path: string) => string;
  patchMissingSegment: (segment: string) => string;
  patchNotContainer: () => string;
  patchUnsupportedOp: (op: string) => string;
  patchNeedsValue: (op: string, path: string) => string;
  patchTestFailed: (path: string) => string;
  patchBadIndex: (path: string) => string;
  patchMissingPath: (path: string) => string;
}

/**
 * Chrome of the MCP server (`packages/mcp/src/server.ts`): the readable summary of
 * `describe_process` and the bodies of the `isError` messages. The tools' own `title`,
 * `description` and `.describe()` are **not** here: they are the protocol surface an MCP client
 * reads, they are fixed in English, and a per-call `locale` cannot change what was already
 * advertised in `tools/list`.
 *
 * As in `CliMessages`, entries are bodies: `<tool>: ` is added by the caller.
 */
export interface McpMessages {
  /** #1049: `narrower` are arguments that shrink the answer; `written` is `null` for a tool that only reads. */
  answerTooLarge: (narrower: string | null, written: boolean | null) => string;
  errorTooLarge: (beginning: string) => string;
  /* --- `describe_process` summary ----------------------------------- */
  /** Node type of the IR (`task`, `xor`, …) in prose. An unknown type comes back unchanged. */
  nodeType: (type: string) => string;
  nodes: (count: number) => string;
  gateways: () => string;
  lanes: () => string;
  embeddedSubprocesses: () => string;
  /** `counts` is `errorCount` + `warningCount`, already joined by the caller. */
  validation: (counts: string) => string;
  validationWithErrors: (counts: string) => string;
  errorCount: (count: number) => string;
  warningCount: (count: number) => string;
  referencedResources: () => string;
  referencedResourcesNone: () => string;
  referencedResourcesUnreadable: (detail: string) => string;

  /* --- `isError` bodies --------------------------------------------- */
  fileMissing: (file: string) => string;
  bothPathAndXml: () => string;
  pathOrXml: () => string;
  /** `export_diagram` (#538): a `.lila` in `project` or a model in `path`. */
  projectOrPath: () => string;
  bothProjectAndPath: () => string;
  modelMismatch: (modelPath: string, scenarioModel: string) => string;
  modelInvalid: (detail: string) => string;
  scenarioInvalid: (detail: string) => string;
  atLeastTwoScenarios: () => string;
  /** `compare_scenarios` with `format: "xlsx"` and no `saveTo` (#665): a workbook is only written. */
  xlsxNeedsSaveTo: () => string;
  /** `compare_scenarios` with `all: true` and `detail: "summary"` (#665). */
  allWithSummary: () => string;
  /** `run_simulation` whose `logTo` is the model, the `.lila`, the scenario or `saveTo` (#665). */
  logToTaken: (target: string) => string;
  patchNotAnObject: () => string;
  /** Replaces `CliMessages.invalidScenarioLabel` when the defect came from a patch. */
  invalidAfterPatchLabel: () => string;
  patchedMissingModel: () => string;
  patchedMissingRun: () => string;
  patchedName: (name: string) => string;
  /** Etiqueta del escenario que llegó inline, en vez del archivo virtual que nunca existió. */
  inlineScenario: () => string;
  /** `patch_scenario` with a `project` that is not a `.lila` (#466). */
  projectNotLila: (file: string) => string;
  /** `patch_scenario` whose result is the scenario it read (#627): nothing is written. */
  patchNoChange: () => string;
  /** `patch_scenario` with `saveTo` whose target already holds the candidate (#627). */
  patchSameTarget: (target: string) => string;
  /** `patch_scenario` with `saveTo` naming an entry the file holds but could not read (#725). */
  patchTargetUnreadable: (target: string) => string;
  /** `patch_scenario` with `saveTo` naming a file on disk that cannot be read (#1441). */
  patchTargetFileUnreadable: (target: string) => string;
}

/** The texts of versions (RM-09, `docs/VERSIONS.md`), for the CLI, the documents and the app. */
export interface VersionMessages {
  /** § 4.1. */
  states: Record<VersionState, string>;
  /* --- § 8, the origin lines of documents and reports --- */
  savedVersion: (name: string, state: VersionState, date: string) => string;
  releasedOn: (date: string) => string;
  validUntil: (date: string) => string;
  workingDraft: () => string;
  releasedVersion: (name: string) => string;
  fromDrafts: () => string;
  /* --- § 4.4; a command that writes as it goes leaves out `createdSave` and `deleteSave` --- */
  stateNote: () => string;
  textNote: () => string;
  listNote: () => string;
  beforeCreate: (bytes: string, packed: string) => string;
  created: (name: string, bytes: string, packed: string) => string;
  createdSave: () => string;
  expired: (date: string) => string;
  changed: () => string;
  missing: () => string;
  deleteConfirm: () => string;
  deleteSave: () => string;
  namesToday: () => string;
  /** § 9: the refusals, by the reason of `VersionError`. */
  errors: {
    'no-version': (id: string) => string;
    'unreadable-card': (file: string) => string;
    'no-process': (id: string) => string;
    invalid: (field: string) => string;
    /** Without `other`, the name is too long for a folder. */
    'scenario-name': (name: string, other?: string) => string;
    'no-changes': (name: string, id: string) => string;
    transition: (from: VersionState, to: VersionState) => string;
    'content-changed': () => string;
    'content-missing': () => string;
    'released-exists': (name: string, id: string) => string;
    released: () => string;
    'draft-not-saved': () => string;
    'unreadable-scenario': (file: string) => string;
    'other-process': () => string;
    limit: (count: number, scope: 'process' | 'repository') => string;
    frozen: (repository: string) => string;
  };
}

export interface Catalog {
  versions: VersionMessages;
  codes: CodeMessages;
  chrome: CoreChrome;
  constructions: Constructions;
  zod: ZodMessages;
  cli: CliMessages;
  mcp: McpMessages;
}

/** `'E-CAL-VACIO/sin-intervalos'` -> `'E-CAL-VACIO'`; a key without a variant is its own code. */
export type CodeOf<K> = K extends `${infer C}/${string}` ? C : K;

/** Every `E-*`/`W-*` code the engine can emit. */
export type ProblemCode = CodeOf<keyof CodeMessages>;
