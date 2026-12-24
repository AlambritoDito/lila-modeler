/**
 * Texts of the agent tools of #99, #403, #514, #628, #633, #634, #635 and #672 (annotate an element,
 * the RACI matrix, a scenario sheet as a tool, creating a `.lila`, the read-only inventory, defining
 * an extended attribute, renaming and deleting processes and scenarios, patching a scenario from the
 * CLI, the catalog tools), English and Spanish, shared by the CLI and the MCP server.
 *
 * Their own file, like `sheets.ts`: none of them is an `E-*`/`W-*` code, and keeping them out of
 * `en.ts`/`es.ts` keeps the main catalog to the problems of a model or a scenario.
 * `test/project-fs/agent-tools.test.ts` checks that both languages declare the same entries.
 */
import { printable } from '../format.js';
import type { AttachmentRefusal } from '../project/attachments.js';
import type { Locale } from './types.js';

const REFUSED_EN: Readonly<Record<AttachmentRefusal, string>> = {
  'too-large': 'the file is too large',
  'repository-full': 'the attachments of the repository would be too large together',
  'type-not-allowed': 'files with this extension cannot be attached',
  'no-extension': 'the file name has no extension',
  empty: 'the file is empty',
  name: 'the file name is empty, too long, or holds characters it cannot have',
  'not-a-document': 'only a document can have an attached file',
  unreadable: 'the file could not be read',
  'no-attachment': 'the document has no attached file',
  invalid: 'the attachment of the document is not valid',
  missing: 'the attached file is not included in this copy',
  'hash-mismatch': 'the attached file is not the one the document describes',
  'not-openable': 'files with this extension are not opened from here',
  'not-marked': 'the file could not be marked as downloaded; save a copy instead',
};

const REFUSED_ES: Readonly<Record<AttachmentRefusal, string>> = {
  'too-large': 'el archivo es demasiado grande',
  'repository-full': 'los adjuntos del repositorio serían demasiado grandes en total',
  'type-not-allowed': 'no se pueden adjuntar archivos con esta extensión',
  'no-extension': 'el nombre del archivo no tiene extensión',
  empty: 'el archivo está vacío',
  name: 'el nombre del archivo está vacío, es demasiado largo o tiene caracteres que no puede tener',
  'not-a-document': 'solo un documento puede tener un archivo adjunto',
  unreadable: 'no se pudo leer el archivo',
  'no-attachment': 'el documento no tiene archivo adjunto',
  invalid: 'el adjunto del documento no es válido',
  missing: 'el archivo adjunto no viene en esta copia',
  'hash-mismatch': 'el archivo adjunto no es el que describe el documento',
  'not-openable': 'los archivos con esta extensión no se abren desde aquí',
  'not-marked': 'no se pudo marcar el archivo como descargado; guarda una copia',
};

/** The first 20 of a refusal about quality records, then how many more (RM-10 § 7.5). */
export const LISTED_IDS = 20;
const twentyIds = (ids: readonly string[], more: (rest: number) => string): string =>
  ids.length > LISTED_IDS ? `${ids.slice(0, LISTED_IDS).join(', ')}, ${more(ids.length - LISTED_IDS)}` : ids.join(', ');

/** At most five ids, then how many more: a partly drawn Bizagi export can miss dozens. */
const idList = (ids: readonly string[]): string => (ids.length > 5 ? `${ids.slice(0, 5).join(', ')} (+${ids.length - 5})` : ids.join(', '));

type QualityLabel =
  | 'about' | 'through' | 'via' | 'audit' | 'findings' | 'actions' | 'owner' | 'evidence' | 'description' | 'cause'
  | 'foundOn' | 'dueOn' | 'overdue' | 'doneOn' | 'closedOn' | 'verifiedOn' | 'effective' | 'notEffective' | 'notRead';

export interface AgentToolMessages {
  unknownElement: (id: string, slug: string, file: string) => string;
  contentLoss: (detail: string) => string;
  nothingToAnnotate: () => string;
  raciType: (type: string) => string;
  emptyRoleRef: () => string;
  unknownRefKind: (kind: string, accepted: string) => string;
  emptyRef: (kind: string) => string;
  // Suppliers and customers (RM-06 § 7)
  notAProcess: (id: string) => string;
  partyType: (type: string) => string;
  /** What an element uses or makes (RM-08 § 7). */
  objectType: (type: string) => string;
  /** The headings of what an element uses and makes (RM-08 § 10). */
  usesList: () => string;
  makesList: () => string;
  partyAndClear: (option: string, clear: string) => string;
  partiesRemovedFromPools: (count: number, dryRun: boolean) => string;
  sipocTable: () => string;
  sipocSuppliers: () => string;
  sipocInputs: () => string;
  sipocProcess: () => string;
  sipocOutputs: () => string;
  sipocCustomers: () => string;
  sipocExternal: () => string;
  sipocExternalFrom: (unit: string) => string;
  sipocInside: (element: string) => string;
  sipocCalls: (process: string) => string;
  sipocNotRelated: () => string;
  sipocNotLookedUp: () => string;
  sipocDataObjects: (process: string, count: number) => string;
  sipocOutside: (count: number) => string;
  unknownAttribute: (key: string, available: string) => string;
  ambiguousAttribute: (name: string, ids: string) => string;
  attributeNotApplicable: (name: string, appliesTo: string, id: string, category: string) => string;
  processRaciOnPool: (process: string, pool: string) => string;
  attributeNumber: (name: string, value: string) => string;
  attributeDate: (name: string, value: string) => string;
  attributeOption: (name: string, value: string, options: string) => string;
  // annotateElements (#804)
  noElement: (id: string) => string;
  noName: (id: string, type: string) => string;
  // define_attribute (#633)
  attributeIncomplete: () => string;
  attributeRemoveTarget: () => string;
  attributeUnknownId: (id: string, defined: string) => string;
  attributeNameEmpty: () => string;
  attributeTypeUnknown: (type: string, accepted: string) => string;
  attributeAppliesToUnknown: (appliesTo: string, accepted: string) => string;
  attributeNoOptions: (name: string) => string;
  attributeOptionsNotList: (name: string, type: string) => string;
  attributeDuplicate: (name: string, appliesTo: string, id: string) => string;
  none: () => string;
  sheetUnreadable: (file: string) => string;
  sheetTooLarge: (file: string) => string;
  sheetOutOfBounds: (file: string) => string;
  importLint: (count: number, detail: string) => string;
  createNotLila: (path: string) => string;
  createExists: (path: string) => string;
  createDirectory: (path: string) => string;
  createModelUnparsable: (detail: string) => string;
  createModelLossy: (detail: string) => string;
  createModelInvalid: (count: number, detail: string) => string;
  createScenarioNotObject: (name: string) => string;
  createScenarioDuplicate: (entry: string) => string;
  createScenarioModel: (name: string, model: string) => string;
  createEmptyName: () => string;
  // `put_process_bpmn` / `lila process import|export-bpmn` (#632)
  unsimulatableNote: (problem: string) => string;
  putMode: (mode: string) => string;
  putNoProject: (path: string) => string;
  putReplaceName: () => string;
  putEmptyName: () => string;
  bpmnEmpty: () => string;
  // #645: a model whose simulated process is left undrawn by `create_project` / `put_process_bpmn`
  diagramUnreadable: (detail: string) => string;
  diagramRefused: (detail: string) => string;
  diagramPartial: (missing: readonly string[]) => string;
  diagramLayoutFailed: (detail: string) => string;
  putScenarioBroken: (detail: string) => string;
  putScenarioNote: (entry: string, problem: string) => string;
  putSummary: (mode: 'add' | 'replace', dryRun: boolean, name: string, slug: string, file: string, revision: number) => string;
  bpmnRequired: () => string;
  bpmnWritten: (file: string) => string;
  // `rename_process`, `delete_process`, `rename_scenario`, `delete_scenario` (#634)
  manageEmptyName: () => string;
  manageSingleProcess: (file: string) => string;
  manageLastProcess: (slug: string, file: string) => string;
  /** `delete_process` of a process holding entries the file could not read (#725). */
  manageProcessHoldsUnreadable: (slug: string, entries: string) => string;
  manageProcessCalled: (slug: string, callers: string) => string;
  /** `delete_process` of a process that map nodes target (RM-02 § 7.3, #778). */
  manageProcessOnMaps: (slug: string, count: number, uses: string) => string;
  manageProcessOnMapsHint: () => string;
  /** `removeReferences` would take a map past RM-02 § 2.1's 2 MiB. */
  manageDetachedMapTooLarge: (slug: string, map: string) => string;
  manageDetachedNodes: (dryRun: boolean, count: number) => string;
  /** Roles whose resource pool links to a deleted process are removed (RM-03 § 7). */
  manageUpdatedRoles: (dryRun: boolean, count: number) => string;
  manageOneProcessLeft: (name: string, slug: string) => string;
  manageLastScenario: (entry: string, slug: string) => string;
  manageScenarioExtended: (entry: string, children: string) => string;
  manageScenarioNameTaken: (name: string, other: string) => string;
  manageBaseScenarioNote: (entry: string) => string;
  manageNoChange: () => string;
  processRenamed: (dryRun: boolean, slug: string, before: string, after: string, file: string) => string;
  processDeleted: (dryRun: boolean, slug: string, name: string, file: string, scenarios: number, runs: number) => string;
  scenarioRenamed: (dryRun: boolean, entry: string, slug: string, name: string, file: string) => string;
  scenarioDeleted: (dryRun: boolean, entry: string, slug: string, file: string, runs: number) => string;
  // CLI chrome
  processToolUnknown: (sub: string, accepted: string) => string;
  scenarioUnknown: (sub: string, accepted: string) => string;
  badResponsibilityArgument: (value: string) => string;
  badPairArgument: (option: string, value: string) => string;
  annotated: (id: string, file: string) => string;
  annotateDryRun: (id: string) => string;
  noChange: () => string;
  raciElement: () => string;
  raciLane: () => string;
  raciEmpty: (slug: string) => string;
  // RACI view across processes (#731): headers of its CSV and workbook
  raciViewProcess: () => string;
  raciViewId: () => string;
  raciViewName: () => string;
  raciViewRoles: () => string;
  raciViewUnit: () => string;
  raciViewUnitId: () => string;
  raciViewInCatalog: () => string;
  raciViewYes: () => string;
  raciViewNo: () => string;
  // Exports of the risk heatmap, matrix and register (#800)
  riskId: () => string;
  riskName: () => string;
  riskBasis: () => string;
  riskInherent: () => string;
  riskResidual: () => string;
  riskLikelihood: () => string;
  riskLikelihoodLabel: () => string;
  riskImpact: () => string;
  riskImpactLabel: () => string;
  riskScore: () => string;
  riskBand: () => string;
  riskStatus: () => string;
  riskPlaced: () => string;
  riskNotAssessed: () => string;
  riskNotPlaceable: () => string;
  riskScaleNotInCatalog: () => string;
  riskGridSheet: (basis: string) => string;
  riskGridCorner: () => string;
  riskNoGrid: () => string;
  riskMatrixSheet: () => string;
  riskUnresolvedControls: () => string;
  riskWithoutControlsSheet: () => string;
  riskControlsUnusedSheet: () => string;
  riskUncoveredSheet: () => string;
  riskControlId: () => string;
  riskControlName: () => string;
  riskProcess: () => string;
  riskElement: () => string;
  riskElementName: () => string;
  riskProcessLevel: () => string;
  riskRisks: () => string;
  riskSummarySheet: () => string;
  riskOwner: () => string;
  riskControls: () => string;
  riskAssessedOn: () => string;
  riskUndated: () => string;
  riskProcesses: () => string;
  riskCellTooLong: () => string;
  riskMatrixTooLarge: (risks: number, controls: number) => string;
  riskExportTooLarge: () => string;
  riskScale: () => string;
  riskHeatmapSheet: () => string;
  riskNoViews: () => string;
  riskProcessUnreadable: (name: string, slug: string, message: string) => string;
  // `lila risk` and the risk view tools (#777)
  riskNoCatalog: (file: string) => string;
  riskBadBasis: (basis: string) => string;
  riskUnknownScale: (id: string, available: string) => string;
  riskScaleRequired: (available: string) => string;
  riskViewTooLarge: () => string;
  riskMatrixNotEvaluated: (risks: number, controls: number) => string;
  riskNoScale: () => string;
  riskHeatmapTitle: (scale: string, basis: string) => string;
  riskList: (kind: 'notAssessed' | 'notPlaceable' | 'unresolvedScale' | 'risksWithoutControls' | 'controlsWithoutRisks' | 'uncovered' | 'unresolved', count: number) => string;
  riskNone: () => string;
  riskProcessHeading: (slug: string) => string;
  riskProcessLevelHeading: () => string;
  riskRisksAndControls: (risks: string, controls: string) => readonly string[];
  riskEmptyRegister: () => string;
  riskEmptyProcess: () => string;
  riskXlsxProcess: () => string;
  riskWorkbookWritten: (file: string) => string;
  importChanges: (count: number) => string;
  importNotApplied: (count: number) => string;
  importNotes: (count: number) => string;
  importDryRun: () => string;
  importWritten: (entry: string, file: string) => string;
  importNothing: () => string;
  templateWritten: (file: string) => string;
  outRequired: () => string;
  newEntry: () => string;
  attributeSaved: (name: string, id: string, file: string) => string;
  attributeRemoved: (id: string, file: string) => string;
  attributeDryRun: () => string;
  attributeNoChange: () => string;
  attributeRemovedValues: (count: number) => string;
  attributeLine: (id: string, name: string, type: string, appliesTo: string, options: string | null, fallback: string | null) => string;
  attributeListEmpty: (slug: string) => string;
  // `lila project show` / `lila scenario show` (#628)
  projectShowHeader: (name: string, file: string, version: number) => string;
  projectShowProcess: (slug: string, name: string, processId: string, revision: number, elements: number | null) => string;
  projectShowScenarios: (count: number) => string;
  projectShowRuns: (count: number) => string;
  projectShowAttributes: (count: number | null) => string;
  projectShowRevision: (revision: number) => string;
  projectShowExtends: (parent: string) => string;
  projectShowRun: (replications: number, start: string | null, current: boolean) => string;
  /** Heading of the entries the project could not use (#725): kept as is, never written over. */
  projectShowProblems: (count: number) => string;
  scenarioShowHeader: (entry: string, slug: string, revision: number, resolved: boolean) => string;
  scenarioShowNotes: (count: number) => string;
  scenarioShowRunnable: (runnable: boolean) => string;
  // `lila scenario patch` / `patch_scenario` `dryRun`, `lila project create` (#635)
  patchDryRun: (entry: string) => string;
  patchManifestUnreadable: (manifest: string) => string;
  patchManifestMissing: (manifest: string) => string;
  patchManifestNeverWritten: (manifest: string) => string;
  patchSaveCut: (project: string) => string;
  patchFolderGone: (project: string) => string;
  patchProjectBusy: (lock: string) => string;
  patchNotRaised: (project: string) => string;
  patchRequired: () => string;
  patchNotList: (file: string) => string;
  scenarioPatched: (entry: string, slug: string, file: string) => string;
  createNameRequired: () => string;
  projectCreated: (name: string, file: string, processId: string) => string;
  projectLaidOut: () => string;
  projectScenario: (entry: string, runnable: boolean) => string;
  // Catalog tools (#672)
  catalogNoObject: (id: string, type: string | null, file: string) => string;
  catalogFileNotLoaded: (file: string, id: string, entries: string) => string;
  catalogFilesNotLoaded: (count: number) => string;
  catalogAmbiguousId: (id: string, types: string) => string;
  catalogRevision: (key: string, expected: number, actual: number) => string;
  catalogInUse: (key: string, count: number, uses: string) => string;
  catalogUseInProcess: (slug: string, element: string, relation: string) => string;
  catalogUseInObject: (object: string, field: string) => string;
  /** A map node that shows the object (RM-07 § 10.3). */
  catalogUseInMap: (map: string, node: string) => string;
  /** The heading of the map nodes in `catalog usages`, apart from the uses. */
  catalogShownOnMaps: (count: number) => string;
  /** A map a delete rewrote: `now` is the `<type>/<id>` its nodes show instead, `null` for placeholders. */
  catalogMapRewritten: (map: string, count: number, now: string | null) => string;
  catalogRewrittenMapTooLarge: (map: string) => string;
  catalogUnknownType: (type: string, accepted: string) => string;
  catalogReadOnly: (key: string) => string;
  catalogReadOnlyField: (key: string) => string;
  catalogUnknownField: (type: string, field: string, accepted: string) => string;
  catalogAttachmentField: () => string;
  catalogInvalid: (detail: string) => string;
  catalogReplaceAndRemove: () => string;
  catalogReplaceSelf: (id: string) => string;
  catalogSelfDependency: (ref: string) => string;
  catalogReplaceType: (key: string, replaceWith: string, replaceType: string) => string;
  catalogAlreadyResolved: (key: string) => string;
  catalogEmptyRef: () => string;
  catalogParentCycle: (key: string, parentKey: string) => string;
  /** RM-08 § 7, both texts fixed there. */
  catalogComponentCycle: (componentKey: string, key: string) => string;
  catalogEntryLineBreak: (option: string) => string;
  catalogNoReference: (field: string, id: string, type: string, found?: string) => string;
  catalogDuplicateReference: (field: string, id: string) => string;
  catalogScaleInUse: (key: string, risks: string) => string;
  catalogScaleRange: (field: string, level: number, key: string, levels: number) => string;
  catalogReplaceScale: (key: string, replacement: string) => string;
  /** A KPI with measurements, and one whose measurement file cannot be read (RM-05 § 10.4). */
  catalogHasMeasurements: (key: string, count: number) => string;
  catalogUnreadableMeasurements: (key: string, file: string) => string;
  // KPI measurement writes (RM-05 § 9.3, #960)
  measurementRefused: (text: string) => string;
  measurementRow: (row: number) => string;
  measurementNoKpi: (key: string) => string;
  measurementSimulated: (key: string) => string;
  measurementNoSource: (key: string) => string;
  measurementUnreadable: (key: string, file: string) => string;
  measurementInvalid: (field: string | null) => string;
  measurementRepeated: (row: number) => string;
  measurementNoProcess: (process: string) => string;
  measurementUnitMismatch: (unit: string | null, expected: string | null) => string;
  measurementExists: (stored: string, given: string) => string;
  measurementNotFound: (key: string) => string;
  measurementLimitKpi: (key: string, limit: number) => string;
  measurementLimitRepository: (limit: number) => string;
  measurementElementUnchecked: (element: string, process: string) => string;
  // KPI measurement sheets (RM-05 § 8, #964)
  measurementSheet: (why: 'none' | 'missing' | 'repeated', column: string) => string;
  measurementCellType: (column: string, cause: 'formula' | 'shown' | 'number' | 'date') => string;
  measurementDuplicateRow: (row: number) => string;
  measurementAlike: () => string;
  // `lila process version` (RM-09 § 11)
  versionUpgradeNote: () => string;
  versionModelNotUtf8: () => string;
  /** #1361: the same for the scenarios `names`. */
  versionScenariosNotUtf8: (names: string) => string;
  versionBothValidUntil: () => string;
  versionBothDraftOptions: () => string;
  versionListHeader: (file: string, count: number, today: string) => string;
  versionDeletedProcess: () => string;
  versionProcessTotal: (process: string, count: number, bytes: number) => string;
  versionFields: (note: string | undefined, created: string, releasedOn: string | undefined, validUntil: string | undefined) => string[];
  versionBytes: (bytes: number) => string;
  versionDryRun: () => string;
  versionState: (name: string, id: string, state: string, written: boolean) => string;
  versionArchived: (ids: string) => string;
  versionDeleted: (name: string, id: string, dryRun: boolean) => string;
  versionRecovered: (id: string, slug: string, as: string, dryRun: boolean) => string;
  versionDraftSaved: (name: string, id: string | undefined) => string;
  versionDraftOptionUnused: () => string;
  versionLeftOut: (files: string) => string;
  versionDraftLeftOut: (files: string) => string;
  versionWorkingDraft: () => string;
  versionCompareHeader: (process: string, before: string, after: string) => string;
  versionIncomplete: (side: string) => string;
  versionFileGroup: (count: number) => string;
  versionGroup: (change: 'added' | 'removed' | 'changed' | 'visual', count: number) => string;
  versionVisualHidden: (count: number) => string;
  versionScenarioGroup: (count: number) => string;
  versionScenarioChange: (change: 'added' | 'removed' | 'changed' | 'unreadable') => string;
  versionNoDifferences: () => string;
  versionResultsHeader: () => string;
  versionNoSavedRun: () => string;
  versionRunRule: () => string;
  manageVersions: (dryRun: boolean, count: number, deleted: boolean) => string;
  manageVersionsUnread: (count: number, ids: string) => string;
  catalogVersionsNeedId: () => string;
  catalogUsesInVersions: (count: number) => string;
  catalogUsedByVersions: (count: number) => string;
  catalogVersionsUnread: (count: number, ids: string) => string;
  qualityNamedBy: (count: number) => string;
  qualityUnreadRecords: (count: number) => string;
  projectShowVersions: (count: number) => string;
  projectShowDeletedVersions: (count: number) => string;
  catalogUpgradeNote: () => string;
  // `lila catalog` (#673)
  catalogListHeader: (file: string, count: number, version: number) => string;
  catalogObjectLine: (key: string, name: string, revision: number) => string;
  catalogWrite: (kind: 'create' | 'update' | 'delete' | 'adopt' | 'attach' | 'detach', key: string, file: string, state: 'written' | 'dry-run' | 'no-change') => string;
  // Attachments (RM-04 § 15). `attachmentRefused` follows the bridge code and starts with the reason.
  attachmentRefused: (reason: AttachmentRefusal, limit: number | undefined) => string;
  attachmentEntry: (entry: string, removed: boolean, dryRun: boolean) => string;
  attachmentExtracted: (file: string, bytes: number) => string;
  attachmentListHeader: (file: string, count: number, bytes: number) => string;
  attachmentUnreferenced: (entry: string) => string;
  attachmentForeign: (name: string) => string;
  projectShowAttachments: (count: number, bytes: number, missing: number, unreferenced: number) => string;
  // `lila project copy|limits` (#937)
  projectCopied: (file: string) => string;
  projectCopyNotIncluded: (entry: string) => string;
  projectCopyDamaged: (entry: string) => string;
  // `lila project copy --without-records [--without-evidence]` (#1299)
  evidenceNeedsNoRecords: () => string;
  projectCopyRecordsLeftOut: (count: number) => string;
  projectCopyEvidenceLeftOut: (count: number) => string;
  projectCopyEvidenceOnly: (ids: string) => string;
  projectCopyEvidenceKept: (id: string, reason: 'used' | 'unknown') => string;
  projectCopyRecordsUnread: (files: string) => string;
  projectCopyUnreferenced: (count: number) => string;
  badLimit: (option: string, value: string, max: number) => string;
  limits: (attachmentBytes: number, repositoryBytes: number) => string;
  limitsSaved: (file: string) => string;
  limitsDryRun: (file: string) => string;
  limitsNoChange: () => string;
  limitsUpgradeNote: () => string;
  catalogRewritten: (slug: string, references: number, removed: boolean) => string;
  catalogAlsoUpdated: (key: string) => string;
  catalogAlsoCreated: (key: string) => string;
  catalogUses: (key: string, count: number) => string;
  catalogUnresolvedUses: (id: string, count: number) => string;
  catalogIndexUnresolved: (count: number) => string;
  catalogDuplicateProcessId: (id: string, slugs: string) => string;
  catalogInUseHint: () => string;
  catalogEitherOption: (first: string, second: string) => string;
  catalogBadLocale: (value: string, accepted: string) => string;
  catalogBadPair: (option: string, value: string) => string;
  catalogAssessOnlyRisk: (type: string) => string;
  catalogDefaultScaleRange: (field: string, level: number, levels: number) => string;
  // `lila catalog export|import`, `lila process elements`, export_catalog_sheet, import_catalog_sheet (#823)
  tableExtension: (file: string) => string;
  catalogCsvType: () => string;
  catalogExported: (file: string) => string;
  catalogReportCounts: (unknownTypes: number, excluded: number) => string;
  tableReportLossy: (key: string, column: string) => string;
  tableReportTooLong: (key: string, column: string, length: number) => string;
  catalogImportNewKey: (type: string, sheet: string, row: number) => string;
  catalogImportRefused: (sheet: string, row: number, column: string | null, reason: string, message: string) => string;
  catalogImportIgnoredColumn: (sheet: string, column: string) => string;
  catalogImportIgnoredSheet: (sheet: string) => string;
  catalogImportCompanionEdit: (sheet: string, row: number, column: string) => string;
  catalogImportSummary: (
    state: 'dry-run' | 'written' | 'unwritten',
    counts: { readonly create: number; readonly update: number; readonly nothing: number; readonly applied: number; readonly refused: number },
    file: string,
  ) => string;
  elementsWritten: (file: string) => string;
  elementsUnreadable: (slug: string, message: string) => string;
  // Cards of a process and of an object (#925).
  insightProcessSheet: () => string;
  insightRolesSheet: () => string;
  insightSystemsSheet: () => string;
  insightDocumentsSheet: () => string;
  insightInputsSheet: () => string;
  insightOutputsSheet: () => string;
  insightRisksSheet: () => string;
  insightControlsSheet: () => string;
  insightUsesSheet: () => string;
  insightMakesSheet: () => string;
  insightLabels: () => string;
  insightCallsSheet: () => string;
  insightCalledBySheet: () => string;
  insightLastRunSheet: () => string;
  insightObjectSheet: () => string;
  insightReferencesSheet: () => string;
  insightProcessUsesSheet: () => string;
  insightObjectUsesSheet: () => string;
  insightMapsSheet: () => string;
  insightGroup: () => string;
  // `lila map` and the map tools (#1161)
  /** After the `LILA-NO-MAP` code. */
  mapUnknown: (id: string) => string;
  mapNone: () => string;
  mapRevision: (revision: number) => string;
  mapCounts: (nodes: number, links: number, warnings: number) => string;
  mapNodes: () => string;
  mapLinks: () => string;
  mapRelationsHeading: () => string;
  mapWarnings: () => string;
  mapNodeKind: (kind: 'group' | 'process' | 'object' | 'label') => string;
  mapNoLine: () => string;
  mapUnreadable: (processes: number, names: string) => string;
  insightOnMaps: () => string;
  insightUnreadableSheet: () => string;
  insightHoldersSheet: () => string;
  insightPoolLinksSheet: () => string;
  insightAssessmentSheet: () => string;
  insightId: () => string;
  insightName: () => string;
  insightSlug: () => string;
  insightType: () => string;
  insightField: () => string;
  insightValue: () => string;
  insightInCatalog: () => string;
  insightElementId: () => string;
  insightElementName: () => string;
  insightRaci: () => string;
  insightRelation: () => string;
  insightProcessLevel: () => string;
  insightCalledElement: () => string;
  insightProcessId: () => string;
  insightProcessName: () => string;
  insightPool: () => string;
  insightResolved: () => string;
  insightBasis: () => string;
  insightState: () => string;
  insightReason: () => string;
  insightSource: () => string;
  insightScenario: () => string;
  insightSavedAt: () => string;
  insightModelChanged: () => string;
  insightScenarioChanged: () => string;
  insightStopped: () => string;
  insightReplications: () => string;
  insightStarted: () => string;
  insightCompleted: () => string;
  insightInFlight: () => string;
  insightCycleMean: () => string;
  insightCycleP50: () => string;
  insightCycleP90: () => string;
  insightWaitMean: () => string;
  insightThroughput: () => string;
  insightUnreadableMessage: () => string;
  insightKind: () => string;
  insightNotChecked: () => string;
  insightSimulated: () => string;
  insightDateUnknown: () => string;
  insightNotSimulated: () => string;
  insightCostPerCase: (currency: string | null) => string;
  insightTotalCost: (currency: string | null) => string;
  insightPersonsOmitted: (count: number) => string;
  // Repository summary (#926).
  insightSummarySheet: () => string;
  insightNoResponsibleSheet: () => string;
  insightUnresolvedReferencesSheet: () => string;
  insightUnresolvedCallsSheet: () => string;
  insightUnresolvedPoolSheet: () => string;
  insightUnresolvedMapSheet: () => string;
  insightUnusedSheet: () => string;
  insightNoControlSheet: () => string;
  insightUncontrolledSheet: () => string;
  insightUnassessedSheet: () => string;
  insightSection: () => string;
  insightGaps: () => string;
  insightExamined: () => string;
  insightStatus: () => string;
  insightChecked: () => string;
  insightPartial: () => string;
  insightNoCatalog: () => string;
  insightUnreadableReason: () => string;
  insightNameOmitted: () => string;
  insightMissingType: () => string;
  insightMissingId: () => string;
  insightSourceType: () => string;
  insightSourceId: () => string;
  insightSourceName: () => string;
  insightMapId: () => string;
  insightMapName: () => string;
  insightNodeId: () => string;
  insightNodeName: () => string;
  insightResidualState: () => string;
  insightResidualReason: () => string;
  // `lila insights` and its MCP tools (#927).
  insightNoCard: (type: string, accepted: string) => string;
  insightNotFound: () => string;
  insightPersonHidden: () => string;
  // The bounds of a JSON file of a project (#1080)
  jsonTooDeep: (levels: number) => string;
  jsonTooManyValues: () => string;
  jsonTooDeepToWrite: (file: string, levels: number) => string;
  jsonTooManyValuesToWrite: (file: string) => string;
  manifestNotWritable: () => string;
  // KPI status and measurements (#965)
  kpiStatusHeader: (file: string, today: string) => string;
  kpiNone: () => string;
  kpiWhole: () => string;
  kpiShownFor: (place: string) => string;
  kpiNoValue: (why: string) => string;
  kpiNoStatus: (why: string) => string;
  kpiStatusWord: (status: 'met' | 'near' | 'missed') => string;
  kpiOld: (why: 'age' | 'model-changed' | 'scenario-changed') => string;
  /** By the reason code of RM-05 § 6.4. */
  kpiReasons: () => Readonly<Record<string, string>>;
  kpiUnreadRun: () => string;
  kpiUnreadProcesses: (count: number, names: string) => string;
  kpiMeasurementsHeader: (key: string, total: number, shown: number) => string;
  kpiWrite: (key: string, counts: { added: number; replaced: number; unchanged: number; deleted: number }, state: 'written' | 'dry-run' | 'no-change') => string;
  kpiBadDate: (value: string) => string;
  kpiSheetExported: (file: string, rows: number) => string;
  kpiImportDiscarded: (measurement: string) => string;
  kpiSheetLeftOut: (key: string, file: string, why: string) => string;
  kpiImportMoreStored: (count: number) => string;
  kpiImportSummary: (
    file: string,
    counts: { added: number; replaced: number; unchanged: number; refused: number; discarded: number },
    state: 'written' | 'dry-run' | 'no-change',
  ) => string;
  kpiLilaOnly: (file: string) => string;
  kpiMeasurementsGone: (count: number, dryRun: boolean) => string;
  insightNoData: () => string;
  insightOffsetNeedsSection: () => string;
  impactHeading: () => string;
  impactObjects: () => string;
  impactElements: () => string;
  impactProcesses: () => string;
  impactMaps: () => string;
  impactCycles: () => string;
  impactDirect: () => string;
  impactIndirect: () => string;
  impactDistance: (distance: number) => string;
  impactCycle: (kind: 'call' | 'unit' | 'system' | 'product') => string;
  impactAmbiguous: () => string;
  impactNothing: (processes: number) => string;
  impactPartial: (processes: number, names: string) => string;
  impactCounts: (processes: number, unresolved: number, ambiguous: number) => string;
  // Quality records (RM-10, `docs/QUALITY_RECORDS.md`): the refusals of § 9.2, in its order.
  qualityRefused: (text: string) => string;
  qualitySettingsUnreadable: () => string;
  qualityOff: () => string;
  qualityUnreadable: (file: string) => string;
  qualityNoRecord: (id: string) => string;
  qualityAmbiguousId: (id: string, types: readonly string[]) => string;
  qualityInvalid: (field: string) => string;
  qualityTransition: (type: string, from: string, to: string) => string;
  qualityNoReference: (field: string, target: string) => string;
  qualityOpenActions: (finding: string, state: string, actions: readonly string[]) => string;
  qualityInUse: (id: string, records: readonly string[]) => string;
  /** #1367: a write kept these entries, which do not match their checksum, under a valid one. */
  damagedCarried: (entries: readonly string[]) => string;
  /** #1445: how many warnings about files that are not UTF-8 an MCP answer leaves out. */
  moreNotUtf8: (more: number) => string;
  qualityLimit: (limit: number) => string;
  // The sentences of the refusal that protects evidence (§ 5.3).
  evidenceNothingChanged: (key: string) => string;
  evidenceOfRecords: (count: number) => string;
  evidenceUnreadableFiles: (files: readonly string[]) => string;
  evidenceFileLeaves: () => string;
  evidenceRecordsOff: () => string;
  evidenceConfirm: () => string;
  /** The label of each state, by record type and token (§ 4.1). */
  qualityStateLabels: () => Readonly<Record<'quality-audit' | 'quality-finding' | 'quality-action', Readonly<Record<string, string>>>>;
  // The normative texts of § 3.3.
  qualityNotRecommended: () => string;
  qualityOwnNotes: () => string;
  qualityTurningOff: (count: number) => string;
  qualityHidden: (count: number) => string;
  qualityFreeText: () => string;
  qualityEvidenceAdded: () => string;
  /** The text of `lila quality list|show` (#1297). */
  qualityHeader: (file: string, today: string) => string;
  qualityCounts: (audits: number, findings: number, actions: number, overdue: number, unreadable: number) => string;
  qualityMatches: (total: number) => string;
  qualityUnreadableFiles: () => string;
  /** The text of `lila quality export` (#1298). */
  qualityExported: (file: string, rows: number) => string;
  qualityRowLeftOut: (record: string, column: string) => string;
  qualityUnreadableInSheet: (files: number) => string;
  qualityLabels: () => Readonly<Record<QualityLabel, string>>;
}

/** Extended-attribute element types (`appliesTo`), as the app's attribute dialog names them. */
const EN_CATEGORIES: Readonly<Record<string, string>> = {
  task: 'tasks', gateway: 'gateways', event: 'events', subProcess: 'sub-processes', lane: 'pools and lanes', process: 'the process',
};
const ES_CATEGORIES: Readonly<Record<string, string>> = {
  task: 'tareas', gateway: 'compuertas', event: 'eventos', subProcess: 'subprocesos', lane: 'pools y carriles', process: 'el proceso',
};

const en: AgentToolMessages = {
  unknownElement: (id, slug, file) => `no element of process ${slug} in ${file} has the id "${id}"; nothing was written.`,
  contentLoss: (detail) =>
    `the model has content that cannot be written back without losing it, so it cannot be annotated: ${detail}`,
  nothingToAnnotate: () => 'pass at least one of documentation, responsibilities, refs, attributes, suppliers, customers, uses or makes.',
  raciType: (type) => `"${type}" is not a RACI type; use R, A, C or I.`,
  emptyRoleRef: () => 'every responsibility needs a roleRef.',
  unknownRefKind: (kind, accepted) => `"${kind}" is not a kind of reference; use one of ${accepted}.`,
  emptyRef: (kind) => `a ${kind} reference cannot be empty.`,
  notAProcess: (id) => `${id}: suppliers and customers go on a process, or on a pool that has one.`,
  partyType: (type) => `a supplier or customer is a role or a unit, not "${type}".`,
  objectType: (type) => `an element makes or uses a product or a data-entity, not "${type}".`,
  usesList: () => 'Uses',
  makesList: () => 'Makes',
  partyAndClear: (option, clear) => `${option} and ${clear} cannot be used together.`,
  partiesRemovedFromPools: (count, dryRun) =>
    `${count} supplier or customer ${count === 1 ? 'entry' : 'entries'} written on a pool of the process ${dryRun ? 'would be' : count === 1 ? 'was' : 'were'} removed from it; the list is written on the process.`,
  sipocTable: () => 'Table',
  sipocSuppliers: () => 'Suppliers',
  sipocInputs: () => 'Inputs',
  sipocProcess: () => 'Process',
  sipocOutputs: () => 'Outputs',
  sipocCustomers: () => 'Customers',
  sipocExternal: () => 'external',
  sipocExternalFrom: (unit) => `external (from ${unit})`,
  sipocInside: (element) => `inside ${element}`,
  sipocCalls: (process) => `calls ${process}`,
  sipocNotRelated: () => 'The columns are not related by row: the first supplier does not provide the first input.',
  sipocNotLookedUp: () => 'Ids were not looked up: the project has no catalog.',
  sipocDataObjects: (process, count) => `Data objects and data stores not listed (${process}): ${count}`,
  sipocOutside: (count) => `References outside any process, not listed: ${count}`,
  unknownAttribute: (key, available) => `no extended attribute has the id or name "${key}"; defined: ${available}.`,
  ambiguousAttribute: (name, ids) => `the name "${name}" is shared by the attributes ${ids}; use the id.`,
  attributeNotApplicable: (name, appliesTo, id, category) =>
    `attribute "${name}" applies to ${EN_CATEGORIES[appliesTo] ?? appliesTo}, not to ${id} (${category === '' ? 'it cannot carry attributes' : (EN_CATEGORIES[category] ?? category)}).`,
  processRaciOnPool: (process, pool) =>
    `the responsibilities and references of process ${process} belong to its pool ${pool}, where the app shows them; annotate ${pool} instead. Nothing was written.`,
  attributeNumber: (name, value) => `"${value}" is not a number for attribute "${name}"; write it like 12 or -3.5.`,
  attributeDate: (name, value) => `"${value}" is not a date for attribute "${name}"; write it as YYYY-MM-DD.`,
  attributeOption: (name, value, options) => `"${value}" is not an option of attribute "${name}"; use one of ${options}.`,
  noElement: (id) => `no element of the model has the id "${id}".`,
  noName: (id, type) => `${id} is a ${type}, which has no name.`,
  attributeIncomplete: () =>
    'pass the whole definition of the attribute: name, type and appliesTo, and its options and default when it has them.',
  attributeRemoveTarget: () => 'to remove an attribute, pass its id, or its name and appliesTo.',
  attributeUnknownId: (id, defined) =>
    `no extended attribute has the id "${id}"; defined: ${defined}. Leave id out to create one. Nothing was written.`,
  attributeNameEmpty: () => 'an extended attribute needs a name.',
  attributeTypeUnknown: (type, accepted) => `"${type}" is not an attribute type; use one of ${accepted}.`,
  attributeAppliesToUnknown: (appliesTo, accepted) => `"${appliesTo}" is not an element type for attributes; use one of ${accepted}.`,
  attributeNoOptions: (name) => `attribute "${name}" is a list and needs at least one option.`,
  attributeOptionsNotList: (name, type) => `attribute "${name}" is of type ${type}; only a list takes options.`,
  attributeDuplicate: (name, appliesTo, id) =>
    `an attribute for ${EN_CATEGORIES[appliesTo] ?? appliesTo} is already named "${name}" (${id}); pass its id to change it.`,
  none: () => 'none',
  sheetUnreadable: (file) => `${file} cannot be read as a spreadsheet (.xlsx, or a .csv/.txt table).`,
  sheetTooLarge: (file) => `${file} is too large to import.`,
  sheetOutOfBounds: (file) => `${file} has cells beyond the limits of a spreadsheet; it was not read.`,
  importLint: (count, detail) =>
    `the import would leave the scenario with ${count} ${count === 1 ? 'error' : 'errors'}; nothing was written: ${detail}`,
  createNotLila: (path) => `${path} is not a .lila path.`,
  createExists: (path) => `${path} already exists; nothing was written. Pass \`overwrite\` to replace it.`,
  createDirectory: (path) => `${path} is a directory; nothing was written.`,
  createModelUnparsable: (detail) => `the BPMN cannot be read; nothing was written: ${detail}`,
  createModelLossy: (detail) => `the BPMN has content that cannot be kept; nothing was written: ${detail}`,
  createModelInvalid: (count, detail) =>
    `the model has ${count} validation ${count === 1 ? 'error' : 'errors'}; nothing was written: ${detail}. To keep it as a diagram that does not simulate, pass allowUnsimulatable (--allow-unsimulatable).`,
  createScenarioNotObject: (name) => `scenario "${name}" must be a JSON object.`,
  createScenarioDuplicate: (entry) => `two scenarios would be saved as ${entry}.`,
  createScenarioModel: (name, model) =>
    `scenario "${name}" points to the model "${model}"; inside a .lila it is "model.bpmn" (or leave it out).`,
  createEmptyName: () => 'the project needs a name.',
  unsimulatableNote: (problem) => `does not simulate: ${problem}`,
  putMode: (mode) => `mode must be "add" or "replace"; got "${mode}".`,
  putNoProject: (path) =>
    `${path} does not exist; nothing was written. put_process_bpmn adds to an existing .lila: create it first with create_project (or create_process).`,
  putReplaceName: () => 'with mode "replace" the process keeps its name; `name` only names a process that is added. Nothing was written.',
  putEmptyName: () => '`name` cannot be blank: leave it out to name the process after its pool, process or file. Nothing was written.',
  bpmnEmpty: () => '`bpmn` is empty: give inline BPMN XML (starting with `<`) or the path to a .bpmn file. Nothing was written.',
  diagramRefused: (detail) => `the process it simulates has no diagram (BPMN DI) and was saved as given: ${detail}`,
  diagramUnreadable: (detail) =>
    `the process it simulates has no diagram (BPMN DI) and was saved as given: bpmn-moddle cannot read the model whole (${detail}), so laying it out would lose that content. export_diagram cannot draw it; add the diagram in a BPMN editor.`,
  diagramPartial: (missing) =>
    `only part of the process it simulates is drawn: ${idList(missing)} ${missing.length === 1 ? 'has' : 'have'} no shape (BPMN DI). The diagram was saved as given; draw ${missing.length === 1 ? 'it' : 'them'} in a BPMN editor, or redraw the process with edit_process (layout: true).`,
  diagramLayoutFailed: (detail) => `the model has no diagram (BPMN DI) and the auto-layout could not place it (${detail}); it was saved without one.`,
  putScenarioBroken: (detail) =>
    `the new model would leave a scenario with errors it did not have; nothing was written:\n${detail}\nPass allowUnsimulatable (--allow-unsimulatable) to save it anyway.`,
  putScenarioNote: (entry, problem) => `${entry} cannot run as it is: ${problem}`,
  putSummary: (mode, dryRun, name, slug, file, revision) =>
    mode === 'add'
      ? dryRun
        ? `Dry run: would add process "${name}" (${slug}) to ${file}. Nothing was written.`
        : `Added process "${name}" (${slug}) to ${file}.`
      : dryRun
        ? `Dry run: would replace the model of process "${name}" (${slug}) in ${file} (revision ${revision}). Nothing was written.`
        : `Replaced the model of process "${name}" (${slug}) in ${file}: revision ${revision}.`,
  bpmnRequired: () => 'needs --bpmn <file.bpmn>.',
  bpmnWritten: (file) => `BPMN: ${file}`,
  manageEmptyName: () => 'the new name cannot be empty. Nothing was written.',
  manageSingleProcess: (file) =>
    `${file} has a single process, and a project with one process is saved under the project's name; a process is renamed only in a project with two or more. Nothing was written.`,
  manageLastProcess: (slug, file) => `${slug} is the only process of ${file}, and a project keeps at least one. Nothing was written.`,
  manageProcessHoldsUnreadable: (slug, entries) =>
    `${slug} holds entries that could not be read and are kept as they are (${entries}); deleting the process would lose them. Fix or remove them by hand first. Nothing was written.`,
  manageProcessCalled: (slug, callers) =>
    `process ${slug} is the target of call activities in other processes: ${callers}. Point them at another process first. Nothing was written.`,
  manageProcessOnMaps: (slug, count, uses) =>
    `process ${slug} is shown on maps by ${count} ${count === 1 ? 'node' : 'nodes'}: ${uses}. Delete it with removeReferences to turn them into placeholders named after it. Nothing was written.`,
  manageDetachedMapTooLarge: (slug, map) =>
    `map ${map} would be larger than 2 MiB with its nodes of process ${slug} turned into placeholders named after it. Give the process a shorter name, or remove some of those nodes, and delete again. Nothing was written.`,
  manageProcessOnMapsHint: () => 'From the CLI: --remove-references turns those map nodes into placeholders named after the process, in the same write.',
  manageDetachedNodes: (dryRun, count) =>
    `${count} map ${count === 1 ? 'node' : 'nodes'} ${dryRun ? (count === 1 ? 'would become a placeholder' : 'would become placeholders') : count === 1 ? 'became a placeholder' : 'became placeholders'}.`,
  manageUpdatedRoles: (dryRun, count) =>
    `${count} ${count === 1 ? 'role' : 'roles'} ${dryRun ? 'would lose' : 'lost'} ${count === 1 ? 'its' : 'their'} resource pool links to the process.`,
  manageOneProcessLeft: (name, slug) =>
    `"${name}" is now the only process: the project is written as a version 1 archive, where its process takes the project's name and the slug ${slug}.`,
  manageLastScenario: (entry, slug) => `${entry} is the only scenario of process ${slug}, and a process keeps at least one. Nothing was written.`,
  manageScenarioExtended: (entry, children) =>
    `other scenarios extend ${entry}: ${children}. Delete them first or change their extends. Nothing was written.`,
  manageScenarioNameTaken: (name, other) =>
    `the scenario ${other} of this process already goes by "${name}", so the name would no longer find one scenario. Nothing was written.`,
  manageBaseScenarioNote: (entry) =>
    `${entry} is gone: edit_process (lila process edit) stores the durations, resources and branch probabilities it is given in that scenario, so it can no longer take them.`,
  manageNoChange: () => 'Nothing changes: it already has that name. Nothing was written.',
  processRenamed: (dryRun, slug, before, after, file) =>
    dryRun
      ? `Dry run: would rename process ${slug} from "${before}" to "${after}" in ${file}. Nothing was written.`
      : `Renamed process ${slug} from "${before}" to "${after}" in ${file}.`,
  processDeleted: (dryRun, slug, name, file, scenarios, runs) => {
    const what = `${scenarios} ${scenarios === 1 ? 'scenario' : 'scenarios'} and ${runs} saved ${runs === 1 ? 'run' : 'runs'}`;
    return dryRun
      ? `Dry run: would delete process "${name}" (${slug}) from ${file}, with ${what}. Nothing was written.`
      : `Deleted process "${name}" (${slug}) from ${file}, with ${what}.`;
  },
  scenarioRenamed: (dryRun, entry, slug, name, file) =>
    dryRun
      ? `Dry run: would rename scenario ${entry} of process ${slug} to "${name}" in ${file}. Nothing was written.`
      : `Renamed scenario ${entry} of process ${slug} to "${name}" in ${file}.`,
  scenarioDeleted: (dryRun, entry, slug, file, runs) => {
    const what = `${runs} saved ${runs === 1 ? 'run' : 'runs'}`;
    return dryRun
      ? `Dry run: would delete scenario ${entry} of process ${slug} from ${file}, with ${what}. Nothing was written.`
      : `Deleted scenario ${entry} of process ${slug} from ${file}, with ${what}.`;
  },
  processToolUnknown: (sub, accepted) => `unknown subcommand "${sub}"; use ${accepted}.`,
  scenarioUnknown: (sub, accepted) => `unknown subcommand "${sub}"; use ${accepted}.`,
  badResponsibilityArgument: (value) => `--responsibility takes TYPE:role, such as R:cashier; got "${value}".`,
  badPairArgument: (option, value) => `${option} takes key=value; got "${value}".`,
  annotated: (id, file) => `Annotated ${id} in ${file}.`,
  annotateDryRun: (id) => `Dry run: ${id} would be annotated as shown; nothing was written.`,
  noChange: () => 'Nothing changes: the element already says this. Nothing was written.',
  raciElement: () => 'Element',
  raciLane: () => 'Lane',
  raciEmpty: (slug) => `No element of process ${slug} has responsibilities (RACI).`,
  raciViewProcess: () => 'Process',
  raciViewId: () => 'Id',
  raciViewName: () => 'Name',
  raciViewRoles: () => 'Roles',
  raciViewUnit: () => 'Unit',
  raciViewUnitId: () => 'Unit id',
  raciViewInCatalog: () => 'In catalog',
  raciViewYes: () => 'yes',
  raciViewNo: () => 'no',
  riskId: () => 'Risk id',
  riskName: () => 'Risk',
  riskBasis: () => 'Basis',
  riskInherent: () => 'Inherent',
  riskResidual: () => 'Residual',
  riskLikelihood: () => 'Likelihood',
  riskLikelihoodLabel: () => 'Likelihood label',
  riskImpact: () => 'Impact',
  riskImpactLabel: () => 'Impact label',
  riskScore: () => 'Score',
  riskBand: () => 'Band',
  riskStatus: () => 'Status',
  riskPlaced: () => 'placed',
  riskNotAssessed: () => 'not assessed',
  riskNotPlaceable: () => 'not placeable',
  riskScaleNotInCatalog: () => 'scale not in catalog',
  riskGridSheet: (basis) => `${basis} grid`,
  riskGridCorner: () => 'Likelihood \\ Impact',
  riskNoGrid: () => 'This scale has no grid: its level lists cannot be read.',
  riskMatrixSheet: () => 'Matrix',
  riskUnresolvedControls: () => 'Unresolved controls',
  riskWithoutControlsSheet: () => 'Risks without controls',
  riskControlsUnusedSheet: () => 'Controls without risks',
  riskUncoveredSheet: () => 'Elements without control',
  riskControlId: () => 'Control id',
  riskControlName: () => 'Control',
  riskProcess: () => 'Process',
  riskElement: () => 'Element',
  riskElementName: () => 'Element name',
  riskProcessLevel: () => 'the process',
  riskRisks: () => 'Risks',
  riskSummarySheet: () => 'Summary',
  riskOwner: () => 'Owner',
  riskControls: () => 'Controls',
  riskAssessedOn: () => 'Assessed on',
  riskUndated: () => 'undated',
  riskProcesses: () => 'Processes',
  riskCellTooLong: () => 'Not written: over 32,767 characters.',
  riskMatrixTooLarge: (risks, controls) => `The matrix is not written: ${risks} risks by ${controls} controls is too large.`,
  riskExportTooLarge: () => 'The export is too large to write. Nothing was exported.',
  riskScale: () => 'Scale',
  riskHeatmapSheet: () => 'Heatmap',
  riskNoViews: () => 'There is nothing to show: no risk scale was given.',
  // Cards (#925).
  insightProcessSheet: () => 'Process',
  insightRolesSheet: () => 'Roles',
  insightSystemsSheet: () => 'Systems',
  insightDocumentsSheet: () => 'Documents',
  insightInputsSheet: () => 'Inputs',
  insightOutputsSheet: () => 'Outputs',
  insightRisksSheet: () => 'Risks',
  insightControlsSheet: () => 'Controls',
  insightUsesSheet: () => 'Uses',
  insightMakesSheet: () => 'Makes',
  insightLabels: () => 'Labels',
  insightCallsSheet: () => 'Calls',
  insightCalledBySheet: () => 'Called by',
  insightLastRunSheet: () => 'Last run',
  insightObjectSheet: () => 'Object',
  insightReferencesSheet: () => 'References',
  insightProcessUsesSheet: () => 'Used in processes',
  insightObjectUsesSheet: () => 'Used by objects',
  insightMapsSheet: () => 'Maps',
  insightGroup: () => 'Group',
  mapUnknown: (id) => `no loaded map has the id "${id}". A map is not found by its name: \`lila map list\` (\`list_maps\`) gives the ids.`,
  mapNone: () => 'No maps.',
  mapRevision: (revision) => `revision ${revision}`,
  mapCounts: (nodes, links, warnings) =>
    `${nodes} ${nodes === 1 ? 'node' : 'nodes'}, ${links} ${links === 1 ? 'link' : 'links'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`,
  mapNodes: () => 'Nodes',
  mapLinks: () => 'Links',
  mapRelationsHeading: () => 'Relations',
  mapWarnings: () => 'Warnings',
  mapNodeKind: (kind) => kind,
  mapNoLine: () => 'no line drawn',
  mapUnreadable: (processes, names) =>
    `${processes === 1 ? '1 process' : `${processes} processes`} cannot be read, so uses and relations are a minimum: ${names}.`,
  insightOnMaps: () => 'On maps',
  insightUnreadableSheet: () => 'Unreadable processes',
  insightHoldersSheet: () => 'Holders',
  insightPoolLinksSheet: () => 'Pool links',
  insightAssessmentSheet: () => 'Assessment',
  insightId: () => 'Id',
  insightName: () => 'Name',
  insightSlug: () => 'Slug',
  insightType: () => 'Type',
  insightField: () => 'Field',
  insightValue: () => 'Value',
  insightInCatalog: () => 'In catalog',
  insightElementId: () => 'Element id',
  insightElementName: () => 'Element name',
  insightRaci: () => 'RACI',
  insightRelation: () => 'Relation',
  insightProcessLevel: () => 'Process level',
  insightCalledElement: () => 'Called element',
  insightProcessId: () => 'Process id',
  insightProcessName: () => 'Process name',
  insightPool: () => 'Pool',
  insightResolved: () => 'Resolved',
  insightBasis: () => 'Basis',
  insightState: () => 'State',
  insightReason: () => 'Reason',
  insightSource: () => 'Source',
  insightScenario: () => 'Scenario',
  insightSavedAt: () => 'Saved at (UTC)',
  insightModelChanged: () => 'Model changed since run',
  insightScenarioChanged: () => 'Scenario changed since run',
  insightStopped: () => 'Stopped run',
  insightReplications: () => 'Replications',
  insightStarted: () => 'Cases started',
  insightCompleted: () => 'Cases completed',
  insightInFlight: () => 'Cases in flight',
  insightCycleMean: () => 'Cycle time mean (s)',
  insightCycleP50: () => 'Cycle time p50 (s)',
  insightCycleP90: () => 'Cycle time p90 (s)',
  insightWaitMean: () => 'Wait time mean (s)',
  insightThroughput: () => 'Throughput (per hour)',
  insightUnreadableMessage: () => 'Message',
  insightKind: () => 'Kind',
  insightNotChecked: () => 'Not checked',
  insightSimulated: () => 'simulated',
  insightDateUnknown: () => 'date unknown',
  insightNotSimulated: () => 'Not simulated',
  insightCostPerCase: (currency) => `Cost per case (${currency ?? 'run currency'})`,
  insightTotalCost: (currency) => `Total cost (${currency ?? 'run currency'})`,
  insightPersonsOmitted: (count) => `${count} ${count === 1 ? 'person, name not included' : 'persons, names not included'}`,
  insightSummarySheet: () => 'Summary',
  insightNoResponsibleSheet: () => 'No responsible',
  insightUnresolvedReferencesSheet: () => 'Unresolved references',
  insightUnresolvedCallsSheet: () => 'Unresolved calls',
  insightUnresolvedPoolSheet: () => 'Unresolved pool links',
  insightUnresolvedMapSheet: () => 'Unresolved map targets',
  insightUnusedSheet: () => 'Unused objects',
  insightNoControlSheet: () => 'Risks without control',
  insightUncontrolledSheet: () => 'Uncontrolled elements',
  insightUnassessedSheet: () => 'Unassessed risks',
  insightSection: () => 'Section',
  insightGaps: () => 'Gaps',
  insightExamined: () => 'Examined',
  insightStatus: () => 'Status',
  insightChecked: () => 'Checked',
  insightPartial: () => 'Partial',
  insightNoCatalog: () => 'Not checked: no catalog',
  insightUnreadableReason: () => 'Not checked: a process cannot be read',
  insightNameOmitted: () => 'name not included',
  insightMissingType: () => 'Missing type',
  insightMissingId: () => 'Missing id',
  insightSourceType: () => 'Source type',
  insightSourceId: () => 'Source id',
  insightSourceName: () => 'Source name',
  insightMapId: () => 'Map id',
  insightMapName: () => 'Map name',
  insightNodeId: () => 'Node id',
  insightNodeName: () => 'Node name',
  insightResidualState: () => 'Residual state',
  insightResidualReason: () => 'Residual reason',
  insightNoCard: (type, accepted) => `a ${type} has no object card; the types with one are ${accepted}.`,
  insightNotFound: () => 'not found',
  insightPersonHidden: () => 'a person (name left out)',
  jsonTooDeep: (levels) => `the JSON is nested more than ${levels} levels deep, more than a project file needs; it was not parsed.`,
  jsonTooManyValues: () => 'the JSON holds too many values for its length, unlike any project file; it was not parsed.',
  jsonTooDeepToWrite: (file, levels) => `"${file}" is nested more than ${levels} levels deep, so the next open would leave it out. Nothing was written.`,
  jsonTooManyValuesToWrite: (file) => `"${file}" would be written with too many values for its length, so the next open would leave it out. Nothing was written.`,
  manifestNotWritable: () => '"lila-project.json" would be nested too deeply, or hold too many values, for the next open to read it. Nothing was written.',
  kpiStatusHeader: (file, today) => `KPIs of ${file} on ${today}:`,
  kpiNone: () => 'no KPI to show',
  kpiWhole: () => 'whole indicator',
  kpiShownFor: (place) => `whole indicator, shown for ${place}`,
  kpiNoValue: (why) => `no value: ${why}`,
  kpiNoStatus: (why) => `no status: ${why}`,
  kpiStatusWord: (status) => ({ met: 'met', near: 'near', missed: 'missed' })[status],
  kpiOld: (why) => ({ age: 'old', 'model-changed': 'old: the model changed since the run', 'scenario-changed': 'old: the scenario changed since the run' })[why],
  kpiReasons: () => ({
    unreadable: 'the measurement file cannot be read',
    'no-measurement': 'no measurement up to that day',
    conflict: 'the last date holds values that differ',
    'no-metric': 'the KPI has no metric',
    'not-linked': 'no process or element has this KPI',
    'process-unreadable': 'no link was read, and a process could not be read',
    'wrong-level': 'the metric does not apply to where it is linked',
    'no-scenario': 'the process has no such scenario',
    'scenario-not-chosen': 'the process has several scenarios and the KPI names none',
    'no-run': 'no saved run',
    'not-in-run': 'the run has no such figure for this element',
    'no-cost': 'the scenario of the run has no costs',
    'not-entered': 'the scenario lacks what the metric measures',
    'no-observation': 'no case observed it',
    'unit-mismatch': 'the unit does not fit the metric',
    'other-unit': 'the last value is in another unit',
    'no-target': 'the KPI has no target',
    'no-direction': 'the KPI has no direction',
    'no-tolerance': 'the KPI has no tolerance',
  }),
  kpiUnreadRun: () => 'a saved run of this process could not be read, so this may not be the newest',
  kpiUnreadProcesses: (count, names) => `${count === 1 ? '1 process' : `${count} processes`} could not be read: ${names}`,
  kpiMeasurementsHeader: (key, total, shown) => `${key}: ${total === 1 ? '1 measurement' : `${total} measurements`}${shown < total ? `, the newest ${shown}` : ''}, newest first`,
  kpiWrite: (key, c, state) =>
    `${key}: ${c.added} added, ${c.replaced} replaced, ${c.unchanged} unchanged, ${c.deleted} deleted (${{ written: 'written', 'dry-run': 'dry run, nothing written', 'no-change': 'nothing to change' }[state]})`,
  kpiBadDate: (value) => `"${value}" is not a date (YYYY-MM-DD).`,
  kpiSheetExported: (file, rows) => `KPI sheet written: ${file} (rows: ${rows})`,
  kpiImportDiscarded: (measurement) => `discards: ${measurement}`,
  kpiSheetLeftOut: (key, file, why) => `${key} is not in the sheet: ${file}: ${why}`,
  kpiImportMoreStored: (count) => `(stored values not quoted here: ${count}; \`lila kpi measurements\` lists them all)`,
  kpiImportSummary: (file, c, state) =>
    `${file}: ${c.added} added, ${c.replaced} replaced, ${c.unchanged} unchanged, ${c.refused} refused, ${c.discarded} discarded (${{ written: 'written', 'dry-run': 'dry run, nothing written', 'no-change': 'nothing written' }[state]})`,
  kpiLilaOnly: (file) => `${file} is a folder: the KPI commands open a .lila file only.`,
  kpiMeasurementsGone: (count, dryRun) => `${count === 1 ? '1 measurement' : `${count} measurements`} ${dryRun ? 'would be deleted with it' : 'deleted with it'}.`,
  insightNoData: () => 'no data',
  insightOffsetNeedsSection: () => '`offset` pages one section: pass `section` too.',
  impactHeading: () => 'Impact report',
  impactObjects: () => 'Objects',
  impactElements: () => 'Elements',
  impactProcesses: () => 'Processes',
  impactMaps: () => 'Map nodes',
  impactCycles: () => 'Cycles',
  impactDirect: () => 'Direct',
  impactIndirect: () => 'Indirect',
  impactDistance: (distance) => `distance ${distance}`,
  impactCycle: (kind) => kind,
  impactAmbiguous: () => 'ambiguous',
  impactNothing: (processes) => `Nothing found in ${processes} ${processes === 1 ? 'process' : 'processes'}.`,
  impactPartial: (processes, names) =>
    `Partial report: ${processes === 1 ? '1 process' : `${processes} processes`} cannot be read, so the subject may be used there: ${names}.`,
  impactCounts: (processes, unresolved, ambiguous) =>
    `Processes read: ${processes}. Calls that resolve to no process: ${unresolved}. Ambiguous calls that could also resolve to a process of this report: ${ambiguous}.`,
  riskProcessUnreadable: (name, slug, message) => `Process "${name}" (${slug}) cannot be read, so nothing was exported: ${message}`,
  // `lila risk` (#777)
  riskNoCatalog: (file) => `${file} has no catalog.`,
  riskBadBasis: (basis) => `"${basis}" is not a basis; use inherent or residual.`,
  riskUnknownScale: (id, available) => `no risk-scale has the id "${id}"; ${available === '' ? 'the catalog has none.' : `available: ${available}.`}`,
  riskScaleRequired: (available) => `the catalog has several risk scales; name one (scale): ${available}.`,
  riskViewTooLarge: () => 'the view is too large to write (over 50,000,000 characters).',
  riskMatrixNotEvaluated: (risks, controls) => `The matrix was not evaluated: ${risks} risks by ${controls} controls is too large. Its cells are left out; the lists are complete.`,
  riskNoScale: () => 'The catalog has no risk scale, so there is no grid.',
  riskHeatmapTitle: (scale, basis) => `Risk heatmap · ${scale} · ${basis}`,
  riskList: (kind, count) =>
    `${{
      notAssessed: 'Not assessed', notPlaceable: 'Not placeable', unresolvedScale: 'Scale not in catalog',
      risksWithoutControls: 'Risks without controls', controlsWithoutRisks: 'Controls without risks',
      uncovered: 'Elements with risks and no control', unresolved: 'Unresolved controls',
    }[kind]} (${count})`,
  riskNone: () => '·',
  riskProcessHeading: (slug) => `Process ${slug}`,
  riskProcessLevelHeading: () => 'The process',
  riskRisksAndControls: (risks, controls) => [`Risks: ${risks}`, `Controls: ${controls}`],
  riskEmptyRegister: () => 'No risks.',
  riskEmptyProcess: () => 'No element of this process has a risk or a control.',
  riskXlsxProcess: () => '--xlsx writes the register of the whole project; it takes neither --process nor --json.',
  riskWorkbookWritten: (file) => `Risk register: ${file}`,
  importChanges: (count) => `${count} ${count === 1 ? 'change' : 'changes'}:`,
  importNotApplied: (count) => `${count} ${count === 1 ? 'row' : 'rows'} not applied:`,
  importNotes: (count) => `${count} ${count === 1 ? 'note' : 'notes'}:`,
  importDryRun: () => 'Dry run: nothing was written.',
  importWritten: (entry, file) => `Saved ${entry} in ${file}.`,
  importNothing: () => 'The sheet changes nothing; nothing was written.',
  templateWritten: (file) => `Template: ${file}`,
  outRequired: () => 'needs --out <file.xlsx>.',
  newEntry: () => 'new',
  attributeSaved: (name, id, file) => `Saved attribute "${name}" (${id}) in ${file}.`,
  attributeRemoved: (id, file) => `Removed attribute ${id} from ${file}.`,
  attributeDryRun: () => 'Dry run: the attribute would be saved as shown; nothing was written.',
  attributeNoChange: () => 'Nothing changes: the project already says this. Nothing was written.',
  attributeRemovedValues: (count) => `${count} ${count === 1 ? 'value' : 'values'} removed:`,
  attributeLine: (id, name, type, appliesTo, options, fallback) =>
    `${id}  "${name}"  ${type}, for ${EN_CATEGORIES[appliesTo] ?? appliesTo}${options === null ? '' : `, options ${options}`}${fallback === null ? '' : `, default ${fallback}`}`,
  attributeListEmpty: (slug) => `Process ${slug} defines no extended attributes.`,
  projectShowHeader: (name, file, version) => `Project "${name}" (${file}), format version ${version}`,
  projectShowProcess: (slug, name, processId, revision, elements) =>
    `Process ${slug} "${name}": ${processId}, model revision ${revision}, ${elements === null ? 'model unreadable' : `${elements} ${elements === 1 ? 'element' : 'elements'}`}`,
  projectShowScenarios: (count) => `  ${count} ${count === 1 ? 'scenario' : 'scenarios'}${count === 0 ? '' : ':'}`,
  projectShowRuns: (count) => `  ${count} saved ${count === 1 ? 'run' : 'runs'}${count === 0 ? '' : ':'}`,
  projectShowAttributes: (count) =>
    count === null
      ? '  extended attributes: unreadable model'
      : `  ${count} extended ${count === 1 ? 'attribute' : 'attributes'}${count === 0 ? '' : ':'}`,
  projectShowRevision: (revision) => `revision ${revision}`,
  projectShowExtends: (parent) => `extends ${parent}`,
  projectShowRun: (replications, start, current) =>
    `${replications} ${replications === 1 ? 'replication' : 'replications'}${start === null ? '' : `, start ${start}`}, ${current ? 'current' : 'stale'}`,
  projectShowProblems: (count) =>
    `${count} ${count === 1 ? 'entry' : 'entries'} not loaded; every write keeps ${count === 1 ? 'it' : 'them'} as ${count === 1 ? 'it is' : 'they are'}:`,
  scenarioShowHeader: (entry, slug, revision, resolved) =>
    `Scenario ${entry} of process ${slug}, revision ${revision}${resolved ? ', resolved' : ', as stored'}:`,
  scenarioShowNotes: (count) => `${count} ${count === 1 ? 'note' : 'notes'} from the validator:`,
  scenarioShowRunnable: (runnable) => (runnable ? 'It can run.' : 'It cannot run as it is: see the errors above.'),
  patchDryRun: (entry) => `Dry run: the result validates and would be written to ${entry}; nothing was written.`,
  patchManifestNeverWritten: (manifest) =>
    `${manifest} is missing and only a temporary copy of it is there: a save that was creating this project was cut short, or is running. Nothing was written. Wait for it and try again; if none is running, delete the "lila-project.json.tmp-*" leftovers.`,
  patchFolderGone: (project) =>
    `${project} was moved or deleted while this write was running, so it did not finish. If the folder is elsewhere now, check its files.`,
  patchSaveCut: (project) =>
    `another program took over while this write was paused, so it stopped halfway: the files of ${project} may be from two saves. Each replaced file has its previous copy beside it (*.prev-*). Check them, then try again.`,
  patchManifestMissing: (manifest) =>
    `${manifest} is missing while a save has its folder open, or one was cut short. Nothing was written. Wait for the save to end and try again; if none is running, rename the newest "lila-project.json.prev-*" back to "lila-project.json" (or, if the folder is no longer a project, delete the "lila-project.json.*" leftovers).`,
  patchProjectBusy: (lock) =>
    `another program is saving this project right now; nothing was written. Try again in a moment. If none is, ${lock} was left by a crash: it is cleared on its own after 10 seconds, or delete it.`,
  patchNotRaised: (project) =>
    `No revision was raised: this scenario is not in the folders that hold the scenarios of ${project} (a subfolder of it, or outside it). Saved runs of that project's scenarios that extend it may still read as current: simulate them again.`,
  patchManifestUnreadable: (manifest) =>
    `${manifest} cannot be read, so the revisions of the project's scenarios cannot be raised and saved runs would still count as current. Nothing was written. Fix that file, or patch a .lila of the project (project and scenario names).`,
  patchRequired: () => 'needs --patch <ops.json>.',
  patchNotList: (file) =>
    `${file} must be a non-empty JSON list of operations, each with "op" and "path" (RFC 6902); nothing was written.`,
  scenarioPatched: (entry, slug, file) => `Saved scenario ${entry} of process ${slug} in ${file}.`,
  createNameRequired: () => 'needs --name <name>.',
  projectCreated: (name, file, processId) => `Created project "${name}" (${file}), process ${processId}.`,
  projectLaidOut: () => 'The model had no diagram; one was drawn.',
  projectScenario: (entry, runnable) => `  ${entry}: ${runnable ? 'can run' : 'draft, cannot run yet:'}`,
  catalogNoObject: (id, type, file) => `${file} has no catalog object ${type === null ? '' : `of type ${type} `}with the id "${id}".`,
  catalogFileNotLoaded: (file, id, entries) => `${file}: the file of "${id}" was not loaded: ${entries}`,
  catalogFilesNotLoaded: (count) =>
    `${count} catalog ${count === 1 ? 'file was' : 'files were'} not loaded and ${count === 1 ? 'is' : 'are'} not listed; "lila project show" says which and why.`,
  catalogAmbiguousId: (id, types) => `"${id}" is the id of objects of several types (${types}); give the type.`,
  catalogRevision: (key, expected, actual) =>
    `${key} is at revision ${actual}, not ${expected}: it changed since it was read. Nothing was written; read it again.`,
  catalogInUse: (key, count, uses) =>
    `${key} is in use (${count} ${count === 1 ? 'use' : 'uses'}: ${uses}). Nothing was written; delete it with replaceWith (another object of the same type) or removeReferences.`,
  catalogUseInProcess: (slug, element, relation) => `${slug} ${element} ${relation}`,
  catalogUseInObject: (object, field) => `${object} ${field}`,
  catalogUseInMap: (map, node) => `map ${map}/${node}`,
  catalogShownOnMaps: (count) => `shown on maps (${count}):`,
  catalogMapRewritten: (map, count, now) => `map ${map}: ${count} nodes ${now === null ? 'became placeholders' : `now show ${now}`}`,
  catalogRewrittenMapTooLarge: (map) =>
    `map ${map} would be larger than it may be (2 MiB) once its nodes of the object are rewritten. Give the object a shorter name, or remove some of those nodes, and delete again. Nothing was written.`,
  catalogUnknownType: (type, accepted) => `"${type}" is not a catalog type this build can create; accepted: ${accepted}.`,
  catalogReadOnly: (key) => `${key} is of a type this build does not know: it is read-only.`,
  catalogReadOnlyField: (key) => `${key} has a field this build cannot read (see the project's problems); it is read-only until the file is fixed.`,
  catalogUnknownField: (type, field, accepted) => `a ${type} has no field "${field}"; its fields: ${accepted}.`,
  catalogAttachmentField: () => '"attachment" is set with attach and removed with detach; leave it out.',
  catalogInvalid: (detail) => `the object would be invalid: ${detail}`,
  catalogReplaceAndRemove: () => 'give replaceWith or removeReferences, not both.',
  catalogReplaceSelf: (id) => `${id} cannot replace itself.`,
  catalogSelfDependency: (ref) => `${ref} cannot depend on itself.`,
  catalogReplaceType: (key, replaceWith, replaceType) => `${replaceWith} is a ${replaceType}: it cannot replace ${key}, which is of another type.`,
  catalogAlreadyResolved: (key) => `${key} is already in the catalog: the reference resolves.`,
  catalogEmptyRef: () => 'the reference to adopt is empty.',
  catalogParentCycle: (key, parentKey) => `${parentKey} is ${key} or a unit under it: as its parent it would close a parentRef cycle.`,
  catalogComponentCycle: (componentKey, key) => `${componentKey} is ${key} or contains it: as its component it would close a loop of components.`,
  catalogEntryLineBreak: (option) => `${option} is one entry: it cannot hold a line break. Repeat the option.`,
  catalogNoReference: (field, id, type, found) =>
    type === 'process'
      ? `the ${field} reference "${id}" matches no process of the repository.`
      : `the ${field} reference "${id}" matches no ${type === '' ? '' : `${type} `}object in the catalog${found === undefined ? '' : ` (a ${found} has that id)`}.`,
  catalogDuplicateReference: (field, id) => `${field} lists "${id}" more than once.`,
  catalogScaleInUse: (key, risks) => `${key} cannot have that number of levels: these risks hold a higher value: ${risks}.`,
  catalogScaleRange: (field, level, key, levels) => `"${field}" is ${level}, above the ${levels} levels of ${key}.`,
  catalogReplaceScale: (key, replacement) => `${replacement} does not have as many likelihood and impact levels as ${key}.`,
  catalogHasMeasurements: (key, count) => `${key} has measurements (${count}) and deleting it would lose them; nothing was deleted. To delete them with it, pass deleteMeasurements (CLI: --delete-measurements).`,
  measurementRefused: (text) => `E-MEDICION: ${text}`,
  measurementRow: (row) => `row ${row}`,
  measurementNoKpi: (key) => `there is no ${key} in the catalog.`,
  measurementSimulated: (key) => `${key} is simulated: its values are read from a run, none is recorded.`,
  measurementNoSource: (key) => `no source: give manual or observed, or set it on ${key}.`,
  measurementUnreadable: (key, file) => `the measurements of ${key} (${file}) could not be read and are kept as they are; fix or remove that file by hand first.`,
  measurementInvalid: (field) => (field === null || field === 'row' ? 'not a valid measurement.' : `"${field}" is not valid.`),
  measurementRepeated: (row) => `another content for the same measurement as row ${row}.`,
  measurementNoProcess: (process) => `the repository has no process ${process}.`,
  measurementUnitMismatch: (unit, expected) =>
    `the unit ${unit === null ? '(none)' : `"${unit}"`} is not the unit of the KPI, ${expected === null ? '(none)' : `"${expected}"`}; nothing is converted.`,
  measurementExists: (stored, given) => `there is already a different value: stored ${stored}, given ${given}. Replace it to change it.`,
  measurementNotFound: (key) => `there is no measurement ${key}.`,
  measurementLimitKpi: (key, limit) => `${key} holds at most ${limit} measurements.`,
  measurementLimitRepository: (limit) => `a repository holds at most ${limit} measurements.`,
  measurementElementUnchecked: (element, process) => `the element ${element} of process ${process} was not checked against its diagram.`,
  measurementSheet: (why, column) =>
    why === 'none'
      ? 'there is no sheet to read: a sheet named "kpi-observation" must be visible and the only one of that name; without a sheet of that name, the workbook must have exactly one visible sheet.'
      : `the sheet has ${why === 'missing' ? 'no' : 'more than one'} "${column}" column.`,
  measurementCellType: (column, cause) =>
    `"${column}" ${
      {
        formula: 'holds a formula without a saved value: open the file in a spreadsheet program and save it again.',
        shown: 'is shown as a percentage, a date or a time, so its stored number is not the one on screen; write it as a plain number or as text.',
        number: 'must be a number, with a decimal point.',
        date: 'must be a date cell, of March 1900 or later, or the text YYYY-MM-DD.',
      }[cause]
    }`,
  measurementDuplicateRow: (row) => `it is for the same KPI, place and date as row ${row}; neither is written.`,
  measurementAlike: () => '"element" is not valid: a sheet writes two stored elements the same way, and only a row equal to a stored value of one of them says which is meant.',
  catalogUnreadableMeasurements: (key, file) =>
    `the measurements of ${key} (${file}) could not be read and are kept as they are; fix or remove that file by hand before deleting the KPI. Nothing was deleted.`,
  versionUpgradeNote: () =>
    'This change saves the file as repository version 3 (it adds a version of a process). Lila 1.0.0-beta.15 to 1.0.0-beta.28 and older builds cannot open it; the upgrade cannot be undone.',
  versionModelNotUtf8: () =>
    'The model was not UTF-8: the version froze it with replacement characters (U+FFFD), not the original bytes.',
  versionScenariosNotUtf8: (names) => `These scenarios were not UTF-8: the version froze them with replacement characters (U+FFFD), not the original bytes: ${names}.`,
  versionBothValidUntil: () => 'give a "valid until" date or clear it, not both.',
  versionBothDraftOptions: () => 'save the current draft as a version or discard it, not both.',
  versionListHeader: (file, count, today) => `${file}: ${count} ${count === 1 ? 'version' : 'versions'} (today: ${today})${count === 0 ? '.' : ':'}`,
  versionDeletedProcess: () => 'deleted process',
  versionProcessTotal: (process, count, bytes) => `${process}: ${count} ${count === 1 ? 'version' : 'versions'}, ${bytes} bytes`,
  versionFields: (note, created, releasedOn, validUntil) => [
    `Created: ${created}`,
    ...(releasedOn === undefined ? [] : [`Released on: ${releasedOn}`]),
    ...(validUntil === undefined ? [] : [`Valid until: ${validUntil}`]),
    ...(note === undefined ? [] : [`Note: ${note}`]),
  ],
  versionBytes: (bytes) => `${bytes} bytes`,
  versionDryRun: () => 'Dry run: nothing was written.',
  versionState: (name, id, state, written) => `Version "${name}" (${id}): ${state}${written ? '.' : ' (nothing written).'}`,
  versionArchived: (ids) => `Archived: ${ids}.`,
  versionDeleted: (name, id, dryRun) => `Version "${name}" (${id}) ${dryRun ? 'would be deleted' : 'deleted'}.`,
  versionRecovered: (id, slug, as, dryRun) =>
    `${id} ${dryRun ? 'would be recovered' : 'recovered'} as ${as === 'process' ? 'the new process' : 'the working draft of'} ${slug}.`,
  versionDraftSaved: (name, id) =>
    id === undefined ? `The current draft would be saved as the version "${name}".` : `Current draft saved as the version "${name}" (${id}).`,
  versionDraftOptionUnused: () => 'A new process overwrites no draft: the option to save or discard the current draft was not used.',
  versionLeftOut: (files) => `Left out, because they could not be read: ${files}.`,
  versionDraftLeftOut: (files) => `Left out of the saved draft, because they could not be read: ${files}.`,
  versionWorkingDraft: () => 'working draft',
  versionCompareHeader: (process, before, after) => `${process}: ${before} → ${after}`,
  versionIncomplete: (side) => `${side}: read with losses; left out:`,
  versionFileGroup: (count) => `File (${count}):`,
  versionGroup: (change, count) => `${{ added: 'Added', removed: 'Removed', changed: 'Changed', visual: 'Moved or redrawn' }[change]} (${count}):`,
  versionVisualHidden: (count) => `Moved or redrawn (${count}): not listed; --visual lists them.`,
  versionScenarioGroup: (count) => `Scenarios (${count}):`,
  versionScenarioChange: (change) => ({ added: 'added', removed: 'removed', changed: 'changed', unreadable: 'could not be read' })[change],
  versionNoDifferences: () => 'No differences.',
  versionResultsHeader: () => 'Results (saved runs, before → after):',
  versionNoSavedRun: () => 'No saved run',
  versionRunRule: () => 'A saved run counts for a version only when it ran exactly that diagram and that scenario, names included.',
  manageVersions: (dryRun, count, deleted) => {
    const versions = `${count} ${count === 1 ? 'version' : 'versions'} of the process`;
    if (!deleted) return `${versions} ${dryRun ? 'would be' : count === 1 ? 'was' : 'were'} kept.`;
    return `${versions} ${dryRun ? 'would be' : count === 1 ? 'was' : 'were'} deleted.`;
  },
  manageVersionsUnread: (count, ids) =>
    `${count} ${count === 1 ? 'version' : 'versions'} could not be read and may be of this process: ${ids}.`,
  catalogVersionsNeedId: () => 'versions are searched for one object: give its id.',
  catalogUsesInVersions: (count) => `in saved versions (${count}):`,
  catalogUsedByVersions: (count) => `Used in ${count} saved ${count === 1 ? 'version' : 'versions'}.`,
  catalogVersionsUnread: (count, ids) => `${count} ${count === 1 ? 'version' : 'versions'} could not be read and may use it: ${ids}.`,
  qualityNamedBy: (count) => `Named by ${count} quality ${count === 1 ? 'record' : 'records'}.`,
  qualityUnreadRecords: (count) => `${count} ${count === 1 ? 'file' : 'files'} of quality records could not be read and may name it.`,
  projectShowVersions: (count) => `  versions: ${count}`,
  projectShowDeletedVersions: (count) => `${count} ${count === 1 ? 'version of a deleted process' : 'versions of deleted processes'}.`,
  catalogUpgradeNote: () =>
    'This change saves the file as repository version 3 (it adds a catalog). Lila 1.0.0-beta.15 to 1.0.0-beta.28 and older builds cannot open it; the upgrade cannot be undone.',
  catalogListHeader: (file, count, version) =>
    `${file}, format version ${version}: ${count} catalog ${count === 1 ? 'object' : 'objects'}${count === 0 ? '.' : ':'}`,
  catalogObjectLine: (key, name, revision) => `${key}  "${name}"  revision ${revision}`,
  catalogWrite: (kind, key, file, state) => {
    if (state === 'no-change') return `Nothing changes: ${key} already says this. Nothing was written.`;
    const verb = { create: 'create', update: 'update', delete: 'delete', adopt: 'adopt', attach: 'attach a file to', detach: 'detach the file of' }[kind];
    const done = { create: 'Created', update: 'Updated', delete: 'Deleted', adopt: 'Adopted', attach: 'Attached a file to', detach: 'Detached the file of' }[kind];
    return state === 'dry-run' ? `Dry run: would ${verb} ${key} in ${file}. Nothing was written.` : `${done} ${key} in ${file}.`;
  },
  attachmentRefused: (reason, limit) => `${reason}: ${REFUSED_EN[reason]}${limit === undefined ? '' : ` (at most ${limit} bytes)`}. Nothing was written.`,
  attachmentEntry: (entry, removed, dryRun) => `  ${dryRun ? 'would be ' : ''}${removed ? 'removed' : 'written'}: ${entry}`,
  attachmentExtracted: (file, bytes) => `Extracted ${file} (${bytes} bytes).`,
  attachmentListHeader: (file, count, bytes) => `${file}: ${count} attachment ${count === 1 ? 'entry' : 'entries'}, ${bytes} bytes.`,
  attachmentUnreferenced: (entry) => `  unreferenced: ${entry}`,
  attachmentForeign: (name) => `  not an attachment entry: ${name}`,
  projectCopied: (file) => `Copied to ${file}.`,
  projectCopyNotIncluded: (entry) => `  not included: ${entry}`,
  projectCopyDamaged: (entry) => `  damaged, copied as found: ${entry}`,
  evidenceNeedsNoRecords: () => '--without-evidence needs --without-records.',
  projectCopyRecordsLeftOut: (count) => `Entries of quality records left out: ${count}.`,
  projectCopyEvidenceLeftOut: (count) => `Documents left out that were only evidence: ${count}.`,
  projectCopyEvidenceOnly: (ids) => `Only evidence: ${ids}.`,
  projectCopyEvidenceKept: (id, reason) =>
    `  evidence that stays: ${id} (${reason === 'used' ? 'something else uses it' : 'something could not be read and may use it'})`,
  projectCopyRecordsUnread: (files) => `Record files that could not be read, so their evidence is not listed: ${files}.`,
  projectCopyUnreferenced: (count) => `Attached files in the copy that no document refers to: ${count}.`,
  badLimit: (option, value, max) => `${option} must be a whole number of bytes from 1 to ${max}; got ${JSON.stringify(value)}.`,
  limits: (attachmentBytes, repositoryBytes) => `attachmentBytes: ${attachmentBytes} (one file), repositoryBytes: ${repositoryBytes} (all files)`,
  limitsSaved: (file) => `Saved the limits in ${file}.`,
  limitsNoChange: () => 'Nothing changes: the file already has these limits. Nothing was written.',
  limitsDryRun: (file) => `Would save these limits in ${file}; nothing was written.`,
  limitsUpgradeNote: () =>
    'Setting limits saves the file as repository version 3. Lila 1.0.0-beta.15 to 1.0.0-beta.28 and older builds cannot open it; the upgrade cannot be undone.',
  projectShowAttachments: (count, bytes, missing, unreferenced) =>
    `Attachments: ${count} ${count === 1 ? 'entry' : 'entries'}, ${bytes} bytes; missing: ${missing}; unreferenced: ${unreferenced}.`,
  catalogRewritten: (slug, references, removed) =>
    `  model of ${slug}: ${references} ${references === 1 ? 'reference' : 'references'} ${removed ? 'removed' : 'rewritten'}`,
  catalogAlsoUpdated: (key) => `  also updated: ${key} (a reference field)`,
  catalogAlsoCreated: (key) => `  also created: ${key}`,
  catalogUses: (key, count) => `${key}: ${count} ${count === 1 ? 'use' : 'uses'}${count === 0 ? '.' : ':'}`,
  catalogUnresolvedUses: (id, count) =>
    `"${id}" is not the id of any catalog object: ${count} unresolved ${count === 1 ? 'reference' : 'references'} to it${count === 0 ? '.' : ':'}`,
  catalogIndexUnresolved: (count) => `${count} unresolved ${count === 1 ? 'reference' : 'references'}${count === 0 ? '.' : ':'}`,
  catalogDuplicateProcessId: (id, slugs) => `BPMN process id ${id} is declared by more than one process: ${slugs}.`,
  catalogInUseHint: () => 'From the CLI: --replace-with <id> (an object of the same type) or --remove-references.',
  catalogEitherOption: (first, second) => `give ${first} or ${second}, not both.`,
  catalogBadLocale: (value, accepted) => `--locale only accepts: ${accepted}; got "${value}".`,
  catalogBadPair: (option, value) => `${option} "${value}" must be likelihood,impact: two whole numbers, e.g. 3,4.`,
  catalogAssessOnlyRisk: (type) => `only risks are assessed, not "${type}".`,
  catalogDefaultScaleRange: (field, level, levels) => `"${field}" is ${level}, above the ${levels} levels of the default scale.`,
  tableExtension: (file) => `${file}: give an .xlsx or a .csv file.`,
  catalogCsvType: () => 'a CSV catalog sheet is one table: give its type.',
  catalogExported: (file) => `Catalog: ${file}`,
  catalogReportCounts: (unknownTypes, excluded) => `${unknownTypes === 0 ? 'unknown types' : 'types without a sheet'}: ${unknownTypes}; excluded files: ${excluded}`,
  tableReportLossy: (key, column) => `lossy cell: ${key} ${column} (characters a workbook cannot hold were dropped)`,
  tableReportTooLong: (key, column, length) => `row left out: ${key} ${column} has ${length} characters, over 32,767`,
  catalogImportNewKey: (type, sheet, row) => `${type} (${sheet} row ${row})`,
  catalogImportRefused: (sheet, row, column, reason, message) => `${sheet} row ${row}${column === null ? '' : ` column ${column}`}: ${reason}: ${message}`,
  catalogImportIgnoredColumn: (sheet, column) => `ignored column: ${sheet} ${column}`,
  catalogImportIgnoredSheet: (sheet) => `ignored sheet: ${sheet}`,
  catalogImportCompanionEdit: (sheet, row, column) => `ignored edit: ${sheet} row ${row} column ${column} (name and attachment cells are not imported)`,
  catalogImportSummary: (state, c, file) => {
    if (state === 'dry-run') return `Dry run: ${c.create} to create, ${c.update} to update, ${c.nothing} unchanged, ${c.refused} refused. Nothing was written.`;
    if (state === 'written') return `Applied ${c.applied} ${c.applied === 1 ? 'row' : 'rows'} to ${file}, ${c.refused} refused.`;
    return c.refused === 0 ? 'Nothing changes. Nothing was written.' : `Nothing applied, ${c.refused} refused. Nothing was written.`;
  },
  elementsWritten: (file) => `Elements: ${file}`,
  elementsUnreadable: (slug, message) => `${slug}: not read: ${message}`,
  qualityRefused: (text) => `E-REGISTRO: ${text}`,
  qualitySettingsUnreadable: () => 'records/quality.json could not be read; fix or remove it by hand first.',
  qualityOff: () => 'quality records are turned off for this repository.',
  qualityUnreadable: (file) => `${file} could not be read; fix it by hand first.`,
  qualityNoRecord: (id) => `there is no quality record ${id}.`,
  qualityAmbiguousId: (id, types) => `${id} is the id of records of several types (${types.join(', ')}); give <type>/<id>.`,
  qualityInvalid: (field) => `"${field}" is not valid.`,
  qualityTransition: (type, from, to) => `${type} cannot go from ${from} to ${to}.`,
  qualityNoReference: (field, target) => `"${field}" names ${target}, which is not in the repository.`,
  qualityOpenActions: (finding, state, actions) =>
    `the finding ${finding} cannot be ${state} while these actions are open: ${twentyIds(actions, (k) => `and ${k} more`)}.`,
  damagedCarried: (entries) =>
    `the write kept damaged entries as found: ${twentyIds(entries.map(printable), (k) => `and ${k} more`)}. They now have a valid checksum, so opening the project will not report them again; if you need them whole, recover them from a backup.`,
  moreNotUtf8: (more) =>
    `warning: and ${more} more ${more === 1 ? 'file that is' : 'files that are'} not UTF-8, not listed here; the lila CLI names them all.`,
  qualityInUse: (id, records) =>
    `${id} is named by ${records.length} records: ${twentyIds(records, (k) => `and ${k} more`)}. Say that the reference may be removed.`,
  qualityLimit: (limit) => `${limit} quality records at most in a repository.`,
  evidenceNothingChanged: (key) => `${key}: nothing was changed.`,
  evidenceOfRecords: (count) => `It is evidence of ${count} quality records.`,
  evidenceUnreadableFiles: (files) =>
    `${files.length} files of quality records could not be read and may name it: ${twentyIds(files.map(printable), (k) => `and ${k} more`)}.`,
  evidenceFileLeaves: () => 'Its file will leave the project unless another document uses it.',
  evidenceRecordsOff: () => 'Quality records are hidden; they are turned on in the view "Quality records" of the app.',
  evidenceConfirm: () => 'To go on, pass dropEvidence (CLI: --drop-evidence).',
  qualityStateLabels: () => ({
    'quality-audit': { planned: 'Planned', done: 'Done', cancelled: 'Cancelled' },
    'quality-finding': { open: 'Open', closed: 'Closed', dismissed: 'Dismissed (it was not a finding)' },
    'quality-action': { open: 'Open', done: 'Done, not verified', verified: 'Verified', cancelled: 'Cancelled' },
  }),
  qualityNotRecommended: () =>
    'Audits, findings and actions change often, and several people follow them. Keeping them in a file is optional and not recommended: two people can edit two copies, and nothing brings them together or records who changed what.',
  qualityOwnNotes: () => 'They are notes of your own work. They do not show that a standard is met.',
  qualityTurningOff: (count) => `The records will be hidden, not deleted: ${count} stay in the file and in every copy of it.`,
  qualityHidden: (count) => `This project holds ${count} quality records that are hidden. They travel with every copy.`,
  qualityFreeText: () => 'This text travels with every copy of the file. Leave out the names of people.',
  qualityEvidenceAdded: () => 'The file travels with every copy of the project. Check whether it names people.',
  qualityHeader: (file, today) => `Quality records of ${file} on ${today}:`,
  qualityCounts: (audits, findings, actions, overdue, unreadable) =>
    `audits: ${audits} · findings: ${findings} · actions: ${actions} · overdue: ${overdue} · unreadable files: ${unreadable}`,
  qualityMatches: (total) => `records listed: ${total}`,
  qualityUnreadableFiles: () => 'Files that could not be read:',
  qualityExported: (file, rows) => `Quality records: ${file} (${rows} rows)`,
  qualityRowLeftOut: (record, column) => `${record} has no row: "${column}" is over the limit of a cell.`,
  qualityUnreadableInSheet: (files) => `record files that could not be read: ${files}; see the unreadable sheet.`,
  qualityLabels: () => ({
    about: 'about', through: 'through its findings', via: 'via', audit: 'audit', findings: 'findings', actions: 'actions',
    owner: 'owner', evidence: 'evidence', description: 'description', cause: 'cause', foundOn: 'found', dueOn: 'due',
    overdue: 'overdue', doneOn: 'done', closedOn: 'closed', verifiedOn: 'verified', effective: 'effective', notEffective: 'not effective', notRead: 'model not read',
  }),
};

const es: AgentToolMessages = {
  unknownElement: (id, slug, file) => `ningún elemento del proceso ${slug} de ${file} tiene el id "${id}"; no se escribió nada.`,
  contentLoss: (detail) =>
    `el modelo tiene contenido que no se puede volver a escribir sin perderlo, así que no se puede anotar: ${detail}`,
  nothingToAnnotate: () => 'pasa al menos uno de documentation, responsibilities, refs, attributes, suppliers, customers, uses o makes.',
  raciType: (type) => `"${type}" no es un tipo RACI; usa R, A, C o I.`,
  emptyRoleRef: () => 'cada responsabilidad necesita un roleRef.',
  unknownRefKind: (kind, accepted) => `"${kind}" no es un tipo de referencia; usa uno de ${accepted}.`,
  emptyRef: (kind) => `una referencia ${kind} no puede estar vacía.`,
  notAProcess: (id) => `${id}: los proveedores y clientes van en un proceso, o en un pool que tenga uno.`,
  partyType: (type) => `un proveedor o cliente es un rol o una unidad, no "${type}".`,
  objectType: (type) => `un elemento produce o usa un product o una data-entity, no "${type}".`,
  usesList: () => 'Usa',
  makesList: () => 'Produce',
  partyAndClear: (option, clear) => `${option} y ${clear} no se pueden usar juntos.`,
  partiesRemovedFromPools: (count, dryRun) =>
    `${count} ${count === 1 ? 'entrada' : 'entradas'} de proveedores o clientes ${count === 1 ? 'escrita' : 'escritas'} en un pool del proceso ${dryRun ? (count === 1 ? 'se quitaría' : 'se quitarían') : count === 1 ? 'se quitó' : 'se quitaron'} de él; la lista se escribe en el proceso.`,
  sipocTable: () => 'Tabla',
  sipocSuppliers: () => 'Proveedores',
  sipocInputs: () => 'Entradas',
  sipocProcess: () => 'Proceso',
  sipocOutputs: () => 'Salidas',
  sipocCustomers: () => 'Clientes',
  sipocExternal: () => 'externo',
  sipocExternalFrom: (unit) => `externo (por ${unit})`,
  sipocInside: (element) => `dentro de ${element}`,
  sipocCalls: (process) => `llama a ${process}`,
  sipocNotRelated: () => 'Las columnas no se relacionan por fila: el primer proveedor no entrega la primera entrada.',
  sipocNotLookedUp: () => 'Los ids no se buscaron: el proyecto no tiene catálogo.',
  sipocDataObjects: (process, count) => `Objetos y almacenes de datos sin listar (${process}): ${count}`,
  sipocOutside: (count) => `Referencias fuera de todo proceso, sin listar: ${count}`,
  unknownAttribute: (key, available) => `ningún atributo extendido tiene el id o el nombre "${key}"; definidos: ${available}.`,
  ambiguousAttribute: (name, ids) => `el nombre "${name}" lo comparten los atributos ${ids}; usa el id.`,
  attributeNotApplicable: (name, appliesTo, id, category) =>
    `el atributo "${name}" se aplica a ${ES_CATEGORIES[appliesTo] ?? appliesTo}, no a ${id} (${category === '' ? 'no lleva atributos' : (ES_CATEGORIES[category] ?? category)}).`,
  processRaciOnPool: (process, pool) =>
    `las responsabilidades y referencias del proceso ${process} van en su pool ${pool}, que es donde la app las muestra; anota ${pool}. No se escribió nada.`,
  attributeNumber: (name, value) => `"${value}" no es un número para el atributo "${name}"; escríbelo como 12 o -3.5.`,
  attributeDate: (name, value) => `"${value}" no es una fecha para el atributo "${name}"; escríbela como AAAA-MM-DD.`,
  attributeOption: (name, value, options) => `"${value}" no es una opción del atributo "${name}"; usa una de ${options}.`,
  noElement: (id) => `ningún elemento del modelo tiene el id "${id}".`,
  noName: (id, type) => `${id} es un ${type}, que no tiene nombre.`,
  attributeIncomplete: () =>
    'pasa la definición entera del atributo: name, type y appliesTo, y sus opciones y su valor por defecto si los tiene.',
  attributeRemoveTarget: () => 'para quitar un atributo pasa su id, o su nombre y appliesTo.',
  attributeUnknownId: (id, defined) =>
    `ningún atributo extendido tiene el id "${id}"; definidos: ${defined}. Omite el id para crear uno. No se escribió nada.`,
  attributeNameEmpty: () => 'un atributo extendido necesita un nombre.',
  attributeTypeUnknown: (type, accepted) => `"${type}" no es un tipo de atributo; usa uno de ${accepted}.`,
  attributeAppliesToUnknown: (appliesTo, accepted) => `"${appliesTo}" no es un tipo de elemento para atributos; usa uno de ${accepted}.`,
  attributeNoOptions: (name) => `el atributo "${name}" es una lista y necesita al menos una opción.`,
  attributeOptionsNotList: (name, type) => `el atributo "${name}" es de tipo ${type}; solo una lista lleva opciones.`,
  attributeDuplicate: (name, appliesTo, id) =>
    `ya hay un atributo para ${ES_CATEGORIES[appliesTo] ?? appliesTo} llamado "${name}" (${id}); pasa su id para cambiarlo.`,
  none: () => 'ninguno',
  sheetUnreadable: (file) => `${file} no se puede leer como hoja de cálculo (.xlsx, o una tabla .csv/.txt).`,
  sheetTooLarge: (file) => `${file} es demasiado grande para importarlo.`,
  sheetOutOfBounds: (file) => `${file} tiene celdas fuera de los límites de una hoja de cálculo; no se leyó.`,
  importLint: (count, detail) =>
    `la importación dejaría el escenario con ${count} ${count === 1 ? 'error' : 'errores'}; no se escribió nada: ${detail}`,
  createNotLila: (path) => `${path} no es una ruta .lila.`,
  createExists: (path) => `${path} ya existe; no se escribió nada. Pasa \`overwrite\` para reemplazarlo.`,
  createDirectory: (path) => `${path} es una carpeta; no se escribió nada.`,
  createModelUnparsable: (detail) => `el BPMN no se puede leer; no se escribió nada: ${detail}`,
  createModelLossy: (detail) => `el BPMN tiene contenido que no se puede conservar; no se escribió nada: ${detail}`,
  createModelInvalid: (count, detail) =>
    `el modelo tiene ${count} ${count === 1 ? 'error' : 'errores'} de validación; no se escribió nada: ${detail}. Para guardarlo como diagrama que no se simula, pasa allowUnsimulatable (--allow-unsimulatable).`,
  createScenarioNotObject: (name) => `el escenario "${name}" debe ser un objeto JSON.`,
  createScenarioDuplicate: (entry) => `dos escenarios se guardarían como ${entry}.`,
  createScenarioModel: (name, model) =>
    `el escenario "${name}" apunta al modelo "${model}"; dentro de un .lila es "model.bpmn" (u omítelo).`,
  createEmptyName: () => 'el proyecto necesita un nombre.',
  unsimulatableNote: (problem) => `no se simula: ${problem}`,
  putMode: (mode) => `mode debe ser "add" o "replace"; llegó "${mode}".`,
  putNoProject: (path) =>
    `${path} no existe; no se escribió nada. put_process_bpmn añade a un .lila que ya existe: créalo antes con create_project (o create_process).`,
  putReplaceName: () => 'con mode "replace" el proceso conserva su nombre; `name` solo nombra un proceso que se añade. No se escribió nada.',
  putEmptyName: () => '`name` no puede estar en blanco: omítelo para que el proceso tome el nombre de su pool, de su proceso o del archivo. No se escribió nada.',
  bpmnEmpty: () => '`bpmn` está vacío: da el XML BPMN en línea (empieza por `<`) o la ruta de un .bpmn. No se escribió nada.',
  diagramRefused: (detail) => `el proceso que simula no tiene diagrama (BPMN DI) y se guardó como llegó: ${detail}`,
  diagramUnreadable: (detail) =>
    `el proceso que simula no tiene diagrama (BPMN DI) y se guardó como llegó: bpmn-moddle no puede leer el modelo entero (${detail}), así que maquetarlo perdería ese contenido. export_diagram no puede dibujarlo; añade el diagrama en un editor BPMN.`,
  diagramPartial: (missing) =>
    `solo parte del proceso que simula está dibujada: ${idList(missing)} no ${missing.length === 1 ? 'tiene' : 'tienen'} forma (BPMN DI). El diagrama se guardó como llegó; dibújal${missing.length === 1 ? 'o' : 'os'} en un editor BPMN, o vuelve a dibujar el proceso con edit_process (layout: true).`,
  diagramLayoutFailed: (detail) => `el modelo no tiene diagrama (BPMN DI) y el maquetado automático no pudo colocarlo (${detail}); se guardó sin él.`,
  putScenarioBroken: (detail) =>
    `el modelo nuevo dejaría un escenario con errores que no tenía; no se escribió nada:\n${detail}\nPasa allowUnsimulatable (--allow-unsimulatable) para guardarlo de todos modos.`,
  putScenarioNote: (entry, problem) => `${entry} no se puede correr así: ${problem}`,
  putSummary: (mode, dryRun, name, slug, file, revision) =>
    mode === 'add'
      ? dryRun
        ? `Simulacro: se añadiría el proceso "${name}" (${slug}) a ${file}. No se escribió nada.`
        : `Añadido el proceso "${name}" (${slug}) a ${file}.`
      : dryRun
        ? `Simulacro: se reemplazaría el modelo del proceso "${name}" (${slug}) en ${file} (revisión ${revision}). No se escribió nada.`
        : `Reemplazado el modelo del proceso "${name}" (${slug}) en ${file}: revisión ${revision}.`,
  bpmnRequired: () => 'necesita --bpmn <archivo.bpmn>.',
  bpmnWritten: (file) => `BPMN: ${file}`,
  manageEmptyName: () => 'el nombre nuevo no puede estar vacío. No se escribió nada.',
  manageSingleProcess: (file) =>
    `${file} tiene un solo proceso, y un proyecto con un proceso se guarda con el nombre del proyecto; un proceso solo se renombra en un proyecto con dos o más. No se escribió nada.`,
  manageLastProcess: (slug, file) => `${slug} es el único proceso de ${file}, y un proyecto conserva al menos uno. No se escribió nada.`,
  manageProcessHoldsUnreadable: (slug, entries) =>
    `${slug} tiene entradas que no se pudieron leer y se conservan tal cual (${entries}); borrar el proceso las perdería. Arréglalas o quítalas a mano antes. No se escribió nada.`,
  manageProcessCalled: (slug, callers) =>
    `el proceso ${slug} es el destino de actividades de llamada de otros procesos: ${callers}. Apúntalas a otro proceso antes. No se escribió nada.`,
  manageProcessOnMaps: (slug, count, uses) =>
    `el proceso ${slug} aparece en mapas en ${count} ${count === 1 ? 'nodo' : 'nodos'}: ${uses}. Bórralo con removeReferences para convertirlos en marcadores con su nombre. No se escribió nada.`,
  manageDetachedMapTooLarge: (slug, map) =>
    `el mapa ${map} pasaría de 2 MiB al convertir sus nodos del proceso ${slug} en marcadores con su nombre. Ponle un nombre más corto al proceso, o quita algunos de esos nodos, y bórralo de nuevo. No se escribió nada.`,
  manageProcessOnMapsHint: () => 'Desde la CLI: --remove-references convierte esos nodos de mapa en marcadores con el nombre del proceso, en la misma escritura.',
  manageDetachedNodes: (dryRun, count) =>
    `${count} ${count === 1 ? 'nodo' : 'nodos'} de mapa ${dryRun ? (count === 1 ? 'pasaría a ser un marcador' : 'pasarían a ser marcadores') : count === 1 ? 'pasó a ser un marcador' : 'pasaron a ser marcadores'}.`,
  manageUpdatedRoles: (dryRun, count) =>
    `${count} ${count === 1 ? 'rol' : 'roles'} ${dryRun ? (count === 1 ? 'perdería' : 'perderían') : count === 1 ? 'perdió' : 'perdieron'} sus vínculos con pools de recursos del proceso.`,
  manageOneProcessLeft: (name, slug) =>
    `"${name}" queda como único proceso: el proyecto se escribe como un archivo de versión 1, donde su proceso toma el nombre del proyecto y el slug ${slug}.`,
  manageLastScenario: (entry, slug) => `${entry} es el único escenario del proceso ${slug}, y un proceso conserva al menos uno. No se escribió nada.`,
  manageScenarioExtended: (entry, children) =>
    `otros escenarios heredan de ${entry}: ${children}. Bórralos antes o cambia su extends. No se escribió nada.`,
  manageScenarioNameTaken: (name, other) =>
    `el escenario ${other} de este proceso ya se llama "${name}", así que el nombre dejaría de encontrar un solo escenario. No se escribió nada.`,
  manageBaseScenarioNote: (entry) =>
    `${entry} ya no está: edit_process (lila process edit) guarda en ese escenario las duraciones, los recursos y las probabilidades de rama que recibe, así que ya no podrá recibirlos.`,
  manageNoChange: () => 'No cambia nada: ya tiene ese nombre. No se escribió nada.',
  processRenamed: (dryRun, slug, before, after, file) =>
    dryRun
      ? `Simulacro: se renombraría el proceso ${slug} de "${before}" a "${after}" en ${file}. No se escribió nada.`
      : `Renombrado el proceso ${slug} de "${before}" a "${after}" en ${file}.`,
  processDeleted: (dryRun, slug, name, file, scenarios, runs) => {
    const what = `${scenarios} ${scenarios === 1 ? 'escenario' : 'escenarios'} y ${runs} ${runs === 1 ? 'corrida guardada' : 'corridas guardadas'}`;
    return dryRun
      ? `Simulacro: se borraría el proceso "${name}" (${slug}) de ${file}, con ${what}. No se escribió nada.`
      : `Borrado el proceso "${name}" (${slug}) de ${file}, con ${what}.`;
  },
  scenarioRenamed: (dryRun, entry, slug, name, file) =>
    dryRun
      ? `Simulacro: se renombraría el escenario ${entry} del proceso ${slug} a "${name}" en ${file}. No se escribió nada.`
      : `Renombrado el escenario ${entry} del proceso ${slug} a "${name}" en ${file}.`,
  scenarioDeleted: (dryRun, entry, slug, file, runs) => {
    const what = `${runs} ${runs === 1 ? 'corrida guardada' : 'corridas guardadas'}`;
    return dryRun
      ? `Simulacro: se borraría el escenario ${entry} del proceso ${slug} de ${file}, con ${what}. No se escribió nada.`
      : `Borrado el escenario ${entry} del proceso ${slug} de ${file}, con ${what}.`;
  },
  processToolUnknown: (sub, accepted) => `subcomando desconocido "${sub}"; usa ${accepted}.`,
  scenarioUnknown: (sub, accepted) => `subcomando desconocido "${sub}"; usa ${accepted}.`,
  badResponsibilityArgument: (value) => `--responsibility recibe TIPO:rol, como R:cajero; llegó "${value}".`,
  badPairArgument: (option, value) => `${option} recibe clave=valor; llegó "${value}".`,
  annotated: (id, file) => `Anotado ${id} en ${file}.`,
  annotateDryRun: (id) => `Simulacro: ${id} quedaría anotado así; no se escribió nada.`,
  noChange: () => 'No cambia nada: el elemento ya dice esto. No se escribió nada.',
  raciElement: () => 'Elemento',
  raciLane: () => 'Carril',
  raciEmpty: (slug) => `Ningún elemento del proceso ${slug} tiene responsabilidades (RACI).`,
  raciViewProcess: () => 'Proceso',
  raciViewId: () => 'Id',
  raciViewName: () => 'Nombre',
  raciViewRoles: () => 'Roles',
  raciViewUnit: () => 'Unidad',
  raciViewUnitId: () => 'Id de la unidad',
  raciViewInCatalog: () => 'En el catálogo',
  raciViewYes: () => 'sí',
  raciViewNo: () => 'no',
  riskId: () => 'Id del riesgo',
  riskName: () => 'Riesgo',
  riskBasis: () => 'Base',
  riskInherent: () => 'Inherente',
  riskResidual: () => 'Residual',
  riskLikelihood: () => 'Probabilidad',
  riskLikelihoodLabel: () => 'Etiqueta de probabilidad',
  riskImpact: () => 'Impacto',
  riskImpactLabel: () => 'Etiqueta de impacto',
  riskScore: () => 'Puntuación',
  riskBand: () => 'Nivel',
  riskStatus: () => 'Estado',
  riskPlaced: () => 'ubicado',
  riskNotAssessed: () => 'sin evaluar',
  riskNotPlaceable: () => 'no ubicable',
  riskScaleNotInCatalog: () => 'escala fuera del catálogo',
  riskGridSheet: (basis) => `Cuadrícula ${basis}`,
  riskGridCorner: () => 'Probabilidad \\ Impacto',
  riskNoGrid: () => 'Esta escala no tiene cuadrícula: sus listas de niveles no se pueden leer.',
  riskMatrixSheet: () => 'Matriz',
  riskUnresolvedControls: () => 'Controles sin resolver',
  riskWithoutControlsSheet: () => 'Riesgos sin control',
  riskControlsUnusedSheet: () => 'Controles sin riesgo',
  riskUncoveredSheet: () => 'Elementos sin control',
  riskControlId: () => 'Id del control',
  riskControlName: () => 'Control',
  riskProcess: () => 'Proceso',
  riskElement: () => 'Elemento',
  riskElementName: () => 'Nombre del elemento',
  riskProcessLevel: () => 'el proceso',
  riskRisks: () => 'Riesgos',
  riskSummarySheet: () => 'Resumen',
  riskOwner: () => 'Responsable',
  riskControls: () => 'Controles',
  riskAssessedOn: () => 'Fecha de evaluación',
  riskUndated: () => 'sin fecha',
  riskProcesses: () => 'Procesos',
  riskCellTooLong: () => 'No escrito: supera los 32.767 caracteres.',
  riskMatrixTooLarge: (risks, controls) => `La matriz no se escribe: ${risks} riesgos por ${controls} controles es demasiado grande.`,
  riskExportTooLarge: () => 'La exportación es demasiado grande para escribirla. No se exportó nada.',
  riskScale: () => 'Escala',
  riskHeatmapSheet: () => 'Mapa de calor',
  riskNoViews: () => 'No hay nada que mostrar: no se indicó ninguna escala de riesgo.',
  // Cards (#925).
  insightProcessSheet: () => 'Proceso',
  insightRolesSheet: () => 'Roles',
  insightSystemsSheet: () => 'Sistemas',
  insightDocumentsSheet: () => 'Documentos',
  insightInputsSheet: () => 'Entradas',
  insightOutputsSheet: () => 'Salidas',
  insightRisksSheet: () => 'Riesgos',
  insightControlsSheet: () => 'Controles',
  insightUsesSheet: () => 'Usa',
  insightMakesSheet: () => 'Produce',
  insightLabels: () => 'Etiquetas',
  insightCallsSheet: () => 'Llamadas',
  insightCalledBySheet: () => 'Llamado por',
  insightLastRunSheet: () => 'Última corrida',
  insightObjectSheet: () => 'Objeto',
  insightReferencesSheet: () => 'Referencias',
  insightProcessUsesSheet: () => 'Uso en procesos',
  insightObjectUsesSheet: () => 'Uso en objetos',
  insightMapsSheet: () => 'Mapas',
  insightGroup: () => 'Grupo',
  mapUnknown: (id) => `ningún mapa cargado tiene el id "${id}". Un mapa no se busca por su nombre: \`lila map list\` (\`list_maps\`) da los ids.`,
  mapNone: () => 'No hay mapas.',
  mapRevision: (revision) => `revisión ${revision}`,
  mapCounts: (nodes, links, warnings) =>
    `${nodes} ${nodes === 1 ? 'nodo' : 'nodos'}, ${links} ${links === 1 ? 'conexión' : 'conexiones'}, ${warnings} ${warnings === 1 ? 'aviso' : 'avisos'}`,
  mapNodes: () => 'Nodos',
  mapLinks: () => 'Conexiones',
  mapRelationsHeading: () => 'Relaciones',
  mapWarnings: () => 'Avisos',
  mapNodeKind: (kind) => ({ group: 'grupo', process: 'proceso', object: 'objeto', label: 'etiqueta' })[kind],
  mapNoLine: () => 'sin línea dibujada',
  mapUnreadable: (processes, names) =>
    `${processes === 1 ? 'No se puede leer 1 proceso' : `No se pueden leer ${processes} procesos`}, así que los usos y las relaciones son un mínimo: ${names}.`,
  insightOnMaps: () => 'En mapas',
  insightUnreadableSheet: () => 'Procesos ilegibles',
  insightHoldersSheet: () => 'Titulares',
  insightPoolLinksSheet: () => 'Vínculos con pools',
  insightAssessmentSheet: () => 'Evaluación',
  insightId: () => 'Id',
  insightName: () => 'Nombre',
  insightSlug: () => 'Slug',
  insightType: () => 'Tipo',
  insightField: () => 'Campo',
  insightValue: () => 'Valor',
  insightInCatalog: () => 'En el catálogo',
  insightElementId: () => 'Id del elemento',
  insightElementName: () => 'Nombre del elemento',
  insightRaci: () => 'RACI',
  insightRelation: () => 'Relación',
  insightProcessLevel: () => 'Nivel de proceso',
  insightCalledElement: () => 'Elemento llamado',
  insightProcessId: () => 'Id del proceso',
  insightProcessName: () => 'Nombre del proceso',
  insightPool: () => 'Pool',
  insightResolved: () => 'Resuelto',
  insightBasis: () => 'Base',
  insightState: () => 'Estado',
  insightReason: () => 'Motivo',
  insightSource: () => 'Origen',
  insightScenario: () => 'Escenario',
  insightSavedAt: () => 'Guardada (UTC)',
  insightModelChanged: () => 'Modelo cambiado desde la corrida',
  insightScenarioChanged: () => 'Escenario cambiado desde la corrida',
  insightStopped: () => 'Corrida detenida',
  insightReplications: () => 'Replicaciones',
  insightStarted: () => 'Casos iniciados',
  insightCompleted: () => 'Casos completados',
  insightInFlight: () => 'Casos en curso',
  insightCycleMean: () => 'Tiempo de ciclo medio (s)',
  insightCycleP50: () => 'Tiempo de ciclo p50 (s)',
  insightCycleP90: () => 'Tiempo de ciclo p90 (s)',
  insightWaitMean: () => 'Tiempo de espera medio (s)',
  insightThroughput: () => 'Rendimiento (por hora)',
  insightUnreadableMessage: () => 'Mensaje',
  insightKind: () => 'Clase',
  insightNotChecked: () => 'No revisado',
  insightSimulated: () => 'simulado',
  insightDateUnknown: () => 'fecha desconocida',
  insightNotSimulated: () => 'Sin simular',
  insightCostPerCase: (currency) => `Costo por caso (${currency ?? 'moneda de la corrida'})`,
  insightTotalCost: (currency) => `Costo total (${currency ?? 'moneda de la corrida'})`,
  insightPersonsOmitted: (count) => `${count} ${count === 1 ? 'persona, nombre no incluido' : 'personas, nombres no incluidos'}`,
  insightSummarySheet: () => 'Resumen',
  insightNoResponsibleSheet: () => 'Sin responsable',
  insightUnresolvedReferencesSheet: () => 'Referencias sin resolver',
  insightUnresolvedCallsSheet: () => 'Llamadas sin resolver',
  insightUnresolvedPoolSheet: () => 'Vínculos de pool sin resolver',
  insightUnresolvedMapSheet: () => 'Destinos de mapa sin resolver',
  insightUnusedSheet: () => 'Objetos sin uso',
  insightNoControlSheet: () => 'Riesgos sin control',
  insightUncontrolledSheet: () => 'Elementos sin control',
  insightUnassessedSheet: () => 'Riesgos sin evaluación',
  insightSection: () => 'Sección',
  insightGaps: () => 'Faltantes',
  insightExamined: () => 'Revisados',
  insightStatus: () => 'Estado de la revisión',
  insightChecked: () => 'Revisado',
  insightPartial: () => 'Parcial',
  insightNoCatalog: () => 'No revisado: sin catálogo',
  insightUnreadableReason: () => 'No revisado: un proceso no se puede leer',
  insightNameOmitted: () => 'nombre no incluido',
  insightMissingType: () => 'Tipo faltante',
  insightMissingId: () => 'Id faltante',
  insightSourceType: () => 'Tipo de origen',
  insightSourceId: () => 'Id de origen',
  insightSourceName: () => 'Nombre de origen',
  insightMapId: () => 'Id del mapa',
  insightMapName: () => 'Nombre del mapa',
  insightNodeId: () => 'Id del nodo',
  insightNodeName: () => 'Nombre del nodo',
  insightResidualState: () => 'Estado residual',
  insightResidualReason: () => 'Motivo residual',
  insightNoCard: (type, accepted) => `un ${type} no tiene ficha de objeto; los tipos que la tienen son ${accepted}.`,
  insightNotFound: () => 'no encontrado',
  insightPersonHidden: () => 'una persona (nombre omitido)',
  jsonTooDeep: (levels) => `el JSON está anidado a más de ${levels} niveles, más de lo que necesita un archivo de proyecto; no se analizó.`,
  jsonTooManyValues: () => 'el JSON contiene demasiados valores para su longitud, a diferencia de cualquier archivo de proyecto; no se analizó.',
  jsonTooDeepToWrite: (file, levels) => `"${file}" está anidado a más de ${levels} niveles, así que la siguiente apertura lo dejaría fuera. No se escribió nada.`,
  jsonTooManyValuesToWrite: (file) => `"${file}" quedaría escrito con demasiados valores para su longitud, así que la siguiente apertura lo dejaría fuera. No se escribió nada.`,
  manifestNotWritable: () => '"lila-project.json" quedaría demasiado anidado, o con demasiados valores, para que la siguiente apertura lo lea. No se escribió nada.',
  kpiStatusHeader: (file, today) => `KPI de ${file} al ${today}:`,
  kpiNone: () => 'no hay ningún KPI que mostrar',
  kpiWhole: () => 'indicador completo',
  kpiShownFor: (place) => `indicador completo, mostrado para ${place}`,
  kpiNoValue: (why) => `sin valor: ${why}`,
  kpiNoStatus: (why) => `sin estado: ${why}`,
  kpiStatusWord: (status) => ({ met: 'cumple', near: 'cerca', missed: 'no cumple' })[status],
  kpiOld: (why) => ({ age: 'antiguo', 'model-changed': 'antiguo: el modelo cambió desde la ejecución', 'scenario-changed': 'antiguo: el escenario cambió desde la ejecución' })[why],
  kpiReasons: () => ({
    unreadable: 'no se puede leer el archivo de mediciones',
    'no-measurement': 'no hay mediciones hasta ese día',
    conflict: 'la última fecha tiene valores distintos',
    'no-metric': 'el KPI no tiene métrica',
    'not-linked': 'ningún proceso ni elemento tiene este KPI',
    'process-unreadable': 'no se leyó ningún vínculo y un proceso no se pudo leer',
    'wrong-level': 'la métrica no aplica al lugar donde está vinculado',
    'no-scenario': 'el proceso no tiene ese escenario',
    'scenario-not-chosen': 'el proceso tiene varios escenarios y el KPI no nombra ninguno',
    'no-run': 'no hay ninguna ejecución guardada',
    'not-in-run': 'la ejecución no tiene esa cifra para este elemento',
    'no-cost': 'el escenario de la ejecución no tiene costos',
    'not-entered': 'al escenario le falta lo que mide la métrica',
    'no-observation': 'ningún caso la observó',
    'unit-mismatch': 'la unidad no corresponde a la métrica',
    'other-unit': 'el último valor está en otra unidad',
    'no-target': 'el KPI no tiene meta',
    'no-direction': 'el KPI no tiene sentido',
    'no-tolerance': 'el KPI no tiene tolerancia',
  }),
  kpiUnreadRun: () => 'una ejecución guardada de este proceso no se pudo leer, así que esta puede no ser la más reciente',
  kpiUnreadProcesses: (count, names) => `${count === 1 ? '1 proceso no se pudo leer' : `${count} procesos no se pudieron leer`}: ${names}`,
  kpiMeasurementsHeader: (key, total, shown) => `${key}: ${total === 1 ? '1 medición' : `${total} mediciones`}${shown < total ? `, las ${shown} más recientes` : ''}, de la más reciente a la más antigua`,
  kpiWrite: (key, c, state) =>
    `${key}: ${c.added} añadidas, ${c.replaced} reemplazadas, ${c.unchanged} sin cambios, ${c.deleted} borradas (${{ written: 'escrito', 'dry-run': 'simulacro, no se escribió nada', 'no-change': 'nada que cambiar' }[state]})`,
  kpiBadDate: (value) => `"${value}" no es una fecha (AAAA-MM-DD).`,
  kpiSheetExported: (file, rows) => `Hoja de KPI escrita: ${file} (filas: ${rows})`,
  kpiImportDiscarded: (measurement) => `descarta: ${measurement}`,
  kpiSheetLeftOut: (key, file, why) => `${key} no está en la hoja: ${file}: ${why}`,
  kpiImportMoreStored: (count) => `(valores guardados que aquí no se citan: ${count}; \`lila kpi measurements\` los lista todos)`,
  kpiImportSummary: (file, c, state) =>
    `${file}: ${c.added} añadidas, ${c.replaced} reemplazadas, ${c.unchanged} sin cambios, ${c.refused} rechazadas, ${c.discarded} descartadas (${{ written: 'escrito', 'dry-run': 'simulacro, no se escribió nada', 'no-change': 'no se escribió nada' }[state]})`,
  kpiLilaOnly: (file) => `${file} es una carpeta: los comandos de KPI solo abren un archivo .lila.`,
  kpiMeasurementsGone: (count, dryRun) =>
    count === 1 ? `${dryRun ? 'Se borraría' : 'Se borró'} con él 1 medición.` : `${dryRun ? 'Se borrarían' : 'Se borraron'} con él ${count} mediciones.`,
  insightNoData: () => 'sin datos',
  insightOffsetNeedsSection: () => '`offset` pagina una sección: pasa también `section`.',
  impactHeading: () => 'Informe de impacto',
  impactObjects: () => 'Objetos',
  impactElements: () => 'Elementos',
  impactProcesses: () => 'Procesos',
  impactMaps: () => 'Nodos de mapa',
  impactCycles: () => 'Ciclos',
  impactDirect: () => 'Directos',
  impactIndirect: () => 'Indirectos',
  impactDistance: (distance) => `distancia ${distance}`,
  impactCycle: (kind) => ({ call: 'llamada', unit: 'unidad', system: 'sistema', product: 'producto' })[kind],
  impactAmbiguous: () => 'ambigua',
  impactNothing: (processes) => `No se encontró nada en ${processes} ${processes === 1 ? 'proceso' : 'procesos'}.`,
  impactPartial: (processes, names) =>
    `Informe parcial: ${processes === 1 ? '1 proceso no se puede leer' : `${processes} procesos no se pueden leer`}, así que el sujeto puede usarse ahí: ${names}.`,
  impactCounts: (processes, unresolved, ambiguous) =>
    `Procesos leídos: ${processes}. Llamadas que no resuelven a ningún proceso: ${unresolved}. Llamadas ambiguas que también podrían resolver a un proceso de este informe: ${ambiguous}.`,
  riskProcessUnreadable: (name, slug, message) => `No se puede leer el proceso "${name}" (${slug}), así que no se exportó nada: ${message}`,
  // `lila risk` (#777)
  riskNoCatalog: (file) => `${file} no tiene catálogo.`,
  riskBadBasis: (basis) => `"${basis}" no es una base; usa inherent o residual.`,
  riskUnknownScale: (id, available) => `ningún risk-scale tiene el id "${id}"; ${available === '' ? 'el catálogo no tiene ninguno.' : `disponibles: ${available}.`}`,
  riskScaleRequired: (available) => `el catálogo tiene varias escalas de riesgo; indica una (scale): ${available}.`,
  riskViewTooLarge: () => 'la vista es demasiado grande para escribirse (más de 50.000.000 de caracteres).',
  riskMatrixNotEvaluated: (risks, controls) => `La matriz no se evaluó: ${risks} riesgos por ${controls} controles es demasiado. Sus celdas se omiten; las listas están completas.`,
  riskNoScale: () => 'El catálogo no tiene escala de riesgo, así que no hay cuadrícula.',
  riskHeatmapTitle: (scale, basis) => `Mapa de calor de riesgos · ${scale} · ${basis}`,
  riskList: (kind, count) =>
    `${{
      notAssessed: 'Sin evaluar', notPlaceable: 'No ubicables', unresolvedScale: 'Escala ausente del catálogo',
      risksWithoutControls: 'Riesgos sin controles', controlsWithoutRisks: 'Controles sin riesgos',
      uncovered: 'Elementos con riesgos y sin control', unresolved: 'Controles sin resolver',
    }[kind]} (${count})`,
  riskNone: () => '·',
  riskProcessHeading: (slug) => `Proceso ${slug}`,
  riskProcessLevelHeading: () => 'El proceso',
  riskRisksAndControls: (risks, controls) => [`Riesgos: ${risks}`, `Controles: ${controls}`],
  riskEmptyRegister: () => 'Sin riesgos.',
  riskEmptyProcess: () => 'Ningún elemento de este proceso tiene un riesgo o un control.',
  riskXlsxProcess: () => '--xlsx escribe el registro de todo el proyecto; no admite --process ni --json.',
  riskWorkbookWritten: (file) => `Registro de riesgos: ${file}`,
  importChanges: (count) => `${count} ${count === 1 ? 'cambio' : 'cambios'}:`,
  importNotApplied: (count) => `${count} ${count === 1 ? 'fila no aplicada' : 'filas no aplicadas'}:`,
  importNotes: (count) => `${count} ${count === 1 ? 'nota' : 'notas'}:`,
  importDryRun: () => 'Simulacro: no se escribió nada.',
  importWritten: (entry, file) => `Guardado ${entry} en ${file}.`,
  importNothing: () => 'La hoja no cambia nada; no se escribió nada.',
  templateWritten: (file) => `Plantilla: ${file}`,
  outRequired: () => 'necesita --out <archivo.xlsx>.',
  newEntry: () => 'nuevo',
  attributeSaved: (name, id, file) => `Guardado el atributo "${name}" (${id}) en ${file}.`,
  attributeRemoved: (id, file) => `Quitado el atributo ${id} de ${file}.`,
  attributeDryRun: () => 'Simulacro: el atributo quedaría así; no se escribió nada.',
  attributeNoChange: () => 'No cambia nada: el proyecto ya dice esto. No se escribió nada.',
  attributeRemovedValues: (count) => `${count} ${count === 1 ? 'valor quitado' : 'valores quitados'}:`,
  attributeLine: (id, name, type, appliesTo, options, fallback) =>
    `${id}  "${name}"  ${type}, para ${ES_CATEGORIES[appliesTo] ?? appliesTo}${options === null ? '' : `, opciones ${options}`}${fallback === null ? '' : `, por defecto ${fallback}`}`,
  attributeListEmpty: (slug) => `El proceso ${slug} no define atributos extendidos.`,
  projectShowHeader: (name, file, version) => `Proyecto "${name}" (${file}), formato versión ${version}`,
  projectShowProcess: (slug, name, processId, revision, elements) =>
    `Proceso ${slug} "${name}": ${processId}, revisión del modelo ${revision}, ${elements === null ? 'modelo ilegible' : `${elements} ${elements === 1 ? 'elemento' : 'elementos'}`}`,
  projectShowScenarios: (count) => `  ${count} ${count === 1 ? 'escenario' : 'escenarios'}${count === 0 ? '' : ':'}`,
  projectShowRuns: (count) => `  ${count} ${count === 1 ? 'corrida guardada' : 'corridas guardadas'}${count === 0 ? '' : ':'}`,
  projectShowAttributes: (count) =>
    count === null
      ? '  atributos extendidos: modelo ilegible'
      : `  ${count} ${count === 1 ? 'atributo extendido' : 'atributos extendidos'}${count === 0 ? '' : ':'}`,
  projectShowRevision: (revision) => `revisión ${revision}`,
  projectShowExtends: (parent) => `hereda de ${parent}`,
  projectShowRun: (replications, start, current) =>
    `${replications} ${replications === 1 ? 'réplica' : 'réplicas'}${start === null ? '' : `, inicio ${start}`}, ${current ? 'vigente' : 'obsoleta'}`,
  projectShowProblems: (count) =>
    `${count} ${count === 1 ? 'entrada no se cargó' : 'entradas no se cargaron'}; cada escritura ${count === 1 ? 'la conserva tal cual' : 'las conserva tal cual'}:`,
  scenarioShowHeader: (entry, slug, revision, resolved) =>
    `Escenario ${entry} del proceso ${slug}, revisión ${revision}${resolved ? ', resuelto' : ', como está guardado'}:`,
  scenarioShowNotes: (count) => `${count} ${count === 1 ? 'nota' : 'notas'} del validador:`,
  scenarioShowRunnable: (runnable) => (runnable ? 'Se puede correr.' : 'No se puede correr así: mira los errores de arriba.'),
  patchDryRun: (entry) => `Simulacro: el resultado valida y se escribiría en ${entry}; no se escribió nada.`,
  patchManifestNeverWritten: (manifest) =>
    `falta ${manifest} y solo hay una copia temporal suya: un guardado que creaba este proyecto quedó cortado, o está en curso. No se escribió nada. Espera y vuelve a intentarlo; si no hay ninguno en curso, borra los restos "lila-project.json.tmp-*".`,
  patchFolderGone: (project) =>
    `${project} se movió o se borró mientras se hacía esta escritura, así que no terminó. Si la carpeta está ahora en otro sitio, revisa sus archivos.`,
  patchSaveCut: (project) =>
    `otro programa tomó el relevo mientras esta escritura estaba detenida y se cortó a la mitad: los archivos de ${project} pueden ser de dos guardados. Cada archivo reemplazado tiene al lado su copia anterior (*.prev-*). Revísalos y vuelve a intentarlo.`,
  patchManifestMissing: (manifest) =>
    `falta ${manifest} mientras un guardado tiene abierta su carpeta, o uno quedó cortado. No se escribió nada. Espera a que termine y vuelve a intentarlo; si no hay ninguno en curso, devuelve el nombre "lila-project.json" al "lila-project.json.prev-*" más reciente (o, si la carpeta ya no es un proyecto, borra los restos "lila-project.json.*").`,
  patchProjectBusy: (lock) =>
    `otro programa está guardando este proyecto ahora mismo; no se escribió nada. Vuelve a intentarlo en un momento. Si no hay ninguno, ${lock} quedó de un fallo: se borra solo a los 10 segundos, o bórralo.`,
  patchNotRaised: (project) =>
    `No se subió ninguna revisión: este escenario no está en las carpetas que guardan los escenarios de ${project} (está en una subcarpeta o fuera de él). Las corridas guardadas de los escenarios de ese proyecto que lo extienden pueden seguir figurando como vigentes: vuelve a simularlos.`,
  patchManifestUnreadable: (manifest) =>
    `no se puede leer ${manifest}, así que no se pueden subir las revisiones de los escenarios del proyecto y las corridas guardadas seguirían contando como actuales. No se escribió nada. Corrige ese archivo o parchea un .lila del proyecto (project y nombres de escenario).`,
  patchRequired: () => 'necesita --patch <operaciones.json>.',
  patchNotList: (file) =>
    `${file} debe ser una lista JSON no vacía de operaciones, cada una con "op" y "path" (RFC 6902); no se escribió nada.`,
  scenarioPatched: (entry, slug, file) => `Se guardó el escenario ${entry} del proceso ${slug} en ${file}.`,
  createNameRequired: () => 'necesita --name <nombre>.',
  projectCreated: (name, file, processId) => `Se creó el proyecto "${name}" (${file}), proceso ${processId}.`,
  projectLaidOut: () => 'El modelo no tenía diagrama; se dibujó uno.',
  projectScenario: (entry, runnable) => `  ${entry}: ${runnable ? 'se puede correr' : 'borrador, todavía no se puede correr:'}`,
  catalogNoObject: (id, type, file) => `${file} no tiene ningún objeto de catálogo ${type === null ? '' : `de tipo ${type} `}con el id "${id}".`,
  catalogFileNotLoaded: (file, id, entries) => `${file}: no se cargó el archivo de "${id}": ${entries}`,
  catalogFilesNotLoaded: (count) =>
    `${count === 1 ? 'No se cargó 1 archivo' : `No se cargaron ${count} archivos`} de catálogo, que no ${count === 1 ? 'figura' : 'figuran'} en la lista; "lila project show" dice cuáles y por qué.`,
  catalogAmbiguousId: (id, types) => `"${id}" es el id de objetos de varios tipos (${types}); indica el tipo.`,
  catalogRevision: (key, expected, actual) =>
    `${key} está en la revisión ${actual}, no en la ${expected}: cambió desde que se leyó. No se escribió nada; vuelve a leerlo.`,
  catalogInUse: (key, count, uses) =>
    `${key} está en uso (${count} ${count === 1 ? 'uso' : 'usos'}: ${uses}). No se escribió nada; bórralo con replaceWith (otro objeto del mismo tipo) o removeReferences.`,
  catalogUseInProcess: (slug, element, relation) => `${slug} ${element} ${relation}`,
  catalogUseInObject: (object, field) => `${object} ${field}`,
  catalogUseInMap: (map, node) => `mapa ${map}/${node}`,
  catalogShownOnMaps: (count) => `en mapas (${count}):`,
  catalogMapRewritten: (map, count, now) => `mapa ${map}: ${count} nodos ${now === null ? 'pasaron a ser marcadores' : `muestran ahora ${now}`}`,
  catalogRewrittenMapTooLarge: (map) =>
    `el mapa ${map} pasaría de su tamaño máximo (2 MiB) al reescribir sus nodos del objeto. Ponle un nombre más corto al objeto, o quita algunos de esos nodos, y bórralo de nuevo. No se escribió nada.`,
  catalogUnknownType: (type, accepted) => `"${type}" no es un tipo de catálogo que esta versión pueda crear; se aceptan: ${accepted}.`,
  catalogReadOnly: (key) => `${key} es de un tipo que esta versión no conoce: es de solo lectura.`,
  catalogReadOnlyField: (key) => `${key} tiene un campo que esta versión no puede leer (ver los problemas del proyecto); es de solo lectura hasta que se corrija el archivo.`,
  catalogUnknownField: (type, field, accepted) => `un ${type} no tiene el campo "${field}"; sus campos: ${accepted}.`,
  catalogAttachmentField: () => '"attachment" se pone con attach y se quita con detach; no lo incluyas.',
  catalogInvalid: (detail) => `el objeto quedaría inválido: ${detail}`,
  catalogReplaceAndRemove: () => 'indica replaceWith o removeReferences, no los dos.',
  catalogReplaceSelf: (id) => `${id} no puede reemplazarse a sí mismo.`,
  catalogSelfDependency: (ref) => `${ref} no puede depender de sí mismo.`,
  catalogReplaceType: (key, replaceWith, replaceType) => `${replaceWith} es un ${replaceType}: no puede reemplazar a ${key}, que es de otro tipo.`,
  catalogAlreadyResolved: (key) => `${key} ya está en el catálogo: la referencia se resuelve.`,
  catalogEmptyRef: () => 'la referencia que se quiere adoptar está vacía.',
  catalogParentCycle: (key, parentKey) => `${parentKey} es ${key} o una unidad bajo ella: como unidad padre cerraría un ciclo de parentRef.`,
  catalogComponentCycle: (componentKey, key) => `${componentKey} es ${key} o lo contiene: como componente suyo cerraría un ciclo de componentes.`,
  catalogEntryLineBreak: (option) => `${option} es una sola entrada: no puede tener un salto de línea. Repite la opción.`,
  catalogNoReference: (field, id, type, found) =>
    type === 'process'
      ? `la referencia ${field} "${id}" no coincide con ningún proceso del repositorio.`
      : `la referencia ${field} "${id}" no coincide con ningún objeto${type === '' ? '' : ` ${type}`} del catálogo${found === undefined ? '' : ` (un ${found} tiene ese id)`}.`,
  catalogDuplicateReference: (field, id) => `${field} lista "${id}" más de una vez.`,
  catalogScaleInUse: (key, risks) => `${key} no puede tener ese número de niveles: estos riesgos tienen un valor mayor: ${risks}.`,
  catalogScaleRange: (field, level, key, levels) => `"${field}" vale ${level}, más que los ${levels} niveles de ${key}.`,
  catalogReplaceScale: (key, replacement) => `${replacement} no tiene tantos niveles de probabilidad e impacto como ${key}.`,
  catalogHasMeasurements: (key, count) => `${key} tiene mediciones (${count}) y borrarlo las perdería; no se borró nada. Para borrarlas con él, pasa deleteMeasurements (CLI: --delete-measurements).`,
  measurementRefused: (text) => `E-MEDICION: ${text}`,
  measurementRow: (row) => `fila ${row}`,
  measurementNoKpi: (key) => `no hay ningún ${key} en el catálogo.`,
  measurementSimulated: (key) => `${key} es simulado: sus valores se leen de una corrida, no se registra ninguno.`,
  measurementNoSource: (key) => `falta el origen del dato (source): indica manual u observed, o ponlo en ${key}.`,
  measurementUnreadable: (key, file) => `las mediciones de ${key} (${file}) no se pudieron leer y se conservan tal cual; corrige o quita antes ese archivo a mano.`,
  measurementInvalid: (field) => (field === null || field === 'row' ? 'no es una medición válida.' : `"${field}" no es válido.`),
  measurementRepeated: (row) => `otro contenido para la misma medición que la fila ${row}.`,
  measurementNoProcess: (process) => `el repositorio no tiene el proceso ${process}.`,
  measurementUnitMismatch: (unit, expected) =>
    `la unidad ${unit === null ? '(ninguna)' : `"${unit}"`} no es la del KPI, ${expected === null ? '(ninguna)' : `"${expected}"`}; no se convierte nada.`,
  measurementExists: (stored, given) => `ya hay un valor distinto: guardado ${stored}, recibido ${given}. Reemplázalo para cambiarlo.`,
  measurementNotFound: (key) => `no existe la medición ${key}.`,
  measurementLimitKpi: (key, limit) => `${key} admite como máximo ${limit} mediciones.`,
  measurementLimitRepository: (limit) => `un repositorio admite como máximo ${limit} mediciones.`,
  measurementElementUnchecked: (element, process) => `el elemento ${element} del proceso ${process} no se comprobó contra su diagrama.`,
  measurementSheet: (why, column) =>
    why === 'none'
      ? 'no hay hoja que leer: una hoja llamada "kpi-observation" debe estar visible y ser la única con ese nombre; sin una hoja con ese nombre, el libro debe tener exactamente una hoja visible.'
      : `la hoja ${why === 'missing' ? 'no tiene la' : 'tiene más de una'} columna "${column}".`,
  measurementCellType: (column, cause) =>
    `"${column}" ${
      {
        formula: 'tiene una fórmula sin valor guardado: abre el archivo en un programa de hojas de cálculo y guárdalo otra vez.',
        shown: 'se muestra como porcentaje, fecha u hora, así que el número guardado no es el que se ve; escríbelo como número simple o como texto.',
        number: 'debe ser un número, con punto decimal.',
        date: 'debe ser una celda de fecha, de marzo de 1900 o posterior, o el texto AAAA-MM-DD.',
      }[cause]
    }`,
  measurementDuplicateRow: (row) => `es del mismo KPI, lugar y fecha que la fila ${row}; no se escribe ninguna.`,
  measurementAlike: () => '"element" no es válido: una hoja escribe igual dos elementos guardados, y solo una fila igual a un valor guardado de uno de ellos dice cuál es.',
  catalogUnreadableMeasurements: (key, file) =>
    `las mediciones de ${key} (${file}) no se pudieron leer y se conservan tal cual; corrige o quita ese archivo a mano antes de borrar el KPI. No se borró nada.`,
  versionUpgradeNote: () =>
    'Este cambio guarda el archivo como repositorio versión 3 (agrega una versión de un proceso). Lila 1.0.0-beta.15 a 1.0.0-beta.28 y las versiones anteriores no lo pueden abrir; la actualización no se puede deshacer.',
  versionModelNotUtf8: () =>
    'El modelo no estaba en UTF-8: la versión lo congeló con caracteres de reemplazo (U+FFFD), no con los bytes originales.',
  versionScenariosNotUtf8: (names) => `Estos escenarios no estaban en UTF-8: la versión los congeló con caracteres de reemplazo (U+FFFD), no con los bytes originales: ${names}.`,
  versionBothValidUntil: () => 'indica una fecha «válida hasta» o quítala, no las dos cosas.',
  versionBothDraftOptions: () => 'guarda el borrador actual como versión o descártalo, no las dos cosas.',
  versionListHeader: (file, count, today) => `${file}: ${count} ${count === 1 ? 'versión' : 'versiones'} (hoy: ${today})${count === 0 ? '.' : ':'}`,
  versionDeletedProcess: () => 'proceso eliminado',
  versionProcessTotal: (process, count, bytes) => `${process}: ${count} ${count === 1 ? 'versión' : 'versiones'}, ${bytes} bytes`,
  versionFields: (note, created, releasedOn, validUntil) => [
    `Creada: ${created}`,
    ...(releasedOn === undefined ? [] : [`Liberada el: ${releasedOn}`]),
    ...(validUntil === undefined ? [] : [`Válida hasta: ${validUntil}`]),
    ...(note === undefined ? [] : [`Nota: ${note}`]),
  ],
  versionBytes: (bytes) => `${bytes} bytes`,
  versionDryRun: () => 'Simulación: no se escribió nada.',
  versionState: (name, id, state, written) => `Versión «${name}» (${id}): ${state}${written ? '.' : ' (no se escribió nada).'}`,
  versionArchived: (ids) => `Archivadas: ${ids}.`,
  versionDeleted: (name, id, dryRun) => `${dryRun ? 'Se eliminaría' : 'Se eliminó'} la versión «${name}» (${id}).`,
  versionRecovered: (id, slug, as, dryRun) =>
    `${dryRun ? 'Se recuperaría' : 'Se recuperó'} ${id} como ${as === 'process' ? 'el proceso nuevo' : 'el borrador de trabajo de'} ${slug}.`,
  versionDraftSaved: (name, id) =>
    id === undefined ? `El borrador actual se guardaría como la versión «${name}».` : `El borrador actual se guardó como la versión «${name}» (${id}).`,
  versionDraftOptionUnused: () => 'Un proceso nuevo no sobrescribe ningún borrador: la opción de guardar o descartar el borrador actual no se usó.',
  versionLeftOut: (files) => `Se omitieron porque no se pudieron leer: ${files}.`,
  versionDraftLeftOut: (files) => `El borrador guardado omite, porque no se pudieron leer: ${files}.`,
  versionWorkingDraft: () => 'borrador de trabajo',
  versionCompareHeader: (process, before, after) => `${process}: ${before} → ${after}`,
  versionIncomplete: (side) => `${side}: leído con pérdidas; quedó fuera:`,
  versionFileGroup: (count) => `Archivo (${count}):`,
  versionGroup: (change, count) => `${{ added: 'Agregados', removed: 'Eliminados', changed: 'Cambiados', visual: 'Movidos o redibujados' }[change]} (${count}):`,
  versionVisualHidden: (count) => `Movidos o redibujados (${count}): no se listan; --visual los lista.`,
  versionScenarioGroup: (count) => `Escenarios (${count}):`,
  versionScenarioChange: (change) => ({ added: 'agregado', removed: 'eliminado', changed: 'cambiado', unreadable: 'no se pudo leer' })[change],
  versionNoDifferences: () => 'Sin diferencias.',
  versionResultsHeader: () => 'Resultados (corridas guardadas, antes → después):',
  versionNoSavedRun: () => 'Sin corrida guardada',
  versionRunRule: () => 'Una corrida guardada cuenta para una versión solo si simuló exactamente ese diagrama y ese escenario, nombres incluidos.',
  manageVersions: (dryRun, count, deleted) => {
    const [one, many] = deleted ? ['eliminó', 'eliminaron'] : ['conservó', 'conservaron'];
    const [willOne, willMany] = deleted ? ['eliminaría', 'eliminarían'] : ['conservaría', 'conservarían'];
    const versions = `${count} ${count === 1 ? 'versión' : 'versiones'} del proceso`;
    return `Se ${dryRun ? (count === 1 ? willOne : willMany) : count === 1 ? one : many} ${versions}.`;
  },
  manageVersionsUnread: (count, ids) =>
    `${count} ${count === 1 ? 'versión no se pudo leer y puede ser de este proceso' : 'versiones no se pudieron leer y pueden ser de este proceso'}: ${ids}.`,
  catalogVersionsNeedId: () => 'las versiones se consultan para un objeto: indica su id.',
  catalogUsesInVersions: (count) => `en versiones guardadas (${count}):`,
  catalogUsedByVersions: (count) => `Se usa en ${count} ${count === 1 ? 'versión guardada' : 'versiones guardadas'}.`,
  catalogVersionsUnread: (count, ids) =>
    `${count} ${count === 1 ? 'versión no se pudo leer y puede usarlo' : 'versiones no se pudieron leer y pueden usarlo'}: ${ids}.`,
  qualityNamedBy: (count) => (count === 1 ? 'Lo nombra 1 registro de calidad.' : `Lo nombran ${count} registros de calidad.`),
  qualityUnreadRecords: (count) =>
    count === 1
      ? '1 archivo de registros de calidad no se pudo leer y podría nombrarlo.'
      : `${count} archivos de registros de calidad no se pudieron leer y podrían nombrarlo.`,
  projectShowVersions: (count) => `  versiones: ${count}`,
  projectShowDeletedVersions: (count) => `${count} ${count === 1 ? 'versión de un proceso eliminado' : 'versiones de procesos eliminados'}.`,
  catalogUpgradeNote: () =>
    'Este cambio guarda el archivo como repositorio versión 3 (añade un catálogo). Lila 1.0.0-beta.15 a 1.0.0-beta.28 y las versiones anteriores no pueden abrirlo; la actualización no se puede deshacer.',
  catalogListHeader: (file, count, version) =>
    `${file}, formato versión ${version}: ${count} ${count === 1 ? 'objeto' : 'objetos'} de catálogo${count === 0 ? '.' : ':'}`,
  catalogObjectLine: (key, name, revision) => `${key}  "${name}"  revisión ${revision}`,
  catalogWrite: (kind, key, file, state) => {
    if (state === 'no-change') return `No cambia nada: ${key} ya dice esto. No se escribió nada.`;
    const verb = { create: 'crearía', update: 'actualizaría', delete: 'borraría', adopt: 'adoptaría', attach: 'adjuntaría un archivo a', detach: 'quitaría el archivo de' }[kind];
    const done = { create: 'Se creó', update: 'Se actualizó', delete: 'Se borró', adopt: 'Se adoptó', attach: 'Se adjuntó un archivo a', detach: 'Se quitó el archivo de' }[kind];
    return state === 'dry-run' ? `Simulacro: se ${verb} ${key} en ${file}. No se escribió nada.` : `${done} ${key} en ${file}.`;
  },
  attachmentRefused: (reason, limit) => `${reason}: ${REFUSED_ES[reason]}${limit === undefined ? '' : ` (como máximo ${limit} bytes)`}. No se escribió nada.`,
  attachmentEntry: (entry, removed, dryRun) => `  ${dryRun ? 'se ' : ''}${removed ? (dryRun ? 'quitaría' : 'quitado') : dryRun ? 'escribiría' : 'escrito'}: ${entry}`,
  attachmentExtracted: (file, bytes) => `Extraído ${file} (${bytes} bytes).`,
  attachmentListHeader: (file, count, bytes) => `${file}: ${count} ${count === 1 ? 'entrada de adjunto' : 'entradas de adjuntos'}, ${bytes} bytes.`,
  attachmentUnreferenced: (entry) => `  sin referencias: ${entry}`,
  attachmentForeign: (name) => `  no es una entrada de adjunto: ${name}`,
  projectCopied: (file) => `Copiado en ${file}.`,
  projectCopyNotIncluded: (entry) => `  no incluido: ${entry}`,
  projectCopyDamaged: (entry) => `  dañado, copiado tal cual: ${entry}`,
  evidenceNeedsNoRecords: () => '--without-evidence necesita --without-records.',
  projectCopyRecordsLeftOut: (count) => `Entradas de registros de calidad que se dejaron fuera: ${count}.`,
  projectCopyEvidenceLeftOut: (count) => `Documentos que eran solo evidencia y se dejaron fuera: ${count}.`,
  projectCopyEvidenceOnly: (ids) => `Solo evidencia: ${ids}.`,
  projectCopyEvidenceKept: (id, reason) =>
    `  evidencia que se queda: ${id} (${reason === 'used' ? 'la usa algo más' : 'algo no se pudo leer y puede usarla'})`,
  projectCopyRecordsUnread: (files) => `Archivos de registros que no se pudieron leer, así que su evidencia no aparece en la lista: ${files}.`,
  projectCopyUnreferenced: (count) => `Archivos adjuntos en la copia a los que ningún documento se refiere: ${count}.`,
  badLimit: (option, value, max) => `${option} debe ser un número entero de bytes entre 1 y ${max}; se recibió ${JSON.stringify(value)}.`,
  limits: (attachmentBytes, repositoryBytes) => `attachmentBytes: ${attachmentBytes} (un archivo), repositoryBytes: ${repositoryBytes} (todos los archivos)`,
  limitsSaved: (file) => `Límites guardados en ${file}.`,
  limitsNoChange: () => 'No cambia nada: el archivo ya tiene estos límites. No se escribió nada.',
  limitsDryRun: (file) => `Se guardarían estos límites en ${file}; no se escribió nada.`,
  limitsUpgradeNote: () =>
    'Fijar límites guarda el archivo como repositorio versión 3. Lila 1.0.0-beta.15 a 1.0.0-beta.28 y las versiones anteriores no pueden abrirlo; la actualización no se puede deshacer.',
  projectShowAttachments: (count, bytes, missing, unreferenced) =>
    `Adjuntos: ${count} ${count === 1 ? 'entrada' : 'entradas'}, ${bytes} bytes; faltan: ${missing}; sin referencias: ${unreferenced}.`,
  catalogRewritten: (slug, references, removed) =>
    `  modelo de ${slug}: ${references} ${references === 1 ? 'referencia' : 'referencias'} ${removed ? (references === 1 ? 'quitada' : 'quitadas') : references === 1 ? 'reescrita' : 'reescritas'}`,
  catalogAlsoUpdated: (key) => `  también se actualizó: ${key} (un campo de referencia)`,
  catalogAlsoCreated: (key) => `  también se creó: ${key}`,
  catalogUses: (key, count) => `${key}: ${count} ${count === 1 ? 'uso' : 'usos'}${count === 0 ? '.' : ':'}`,
  catalogUnresolvedUses: (id, count) =>
    `"${id}" no es el id de ningún objeto del catálogo: ${count} ${count === 1 ? 'referencia sin resolver' : 'referencias sin resolver'} a él${count === 0 ? '.' : ':'}`,
  catalogIndexUnresolved: (count) => `${count} ${count === 1 ? 'referencia sin resolver' : 'referencias sin resolver'}${count === 0 ? '.' : ':'}`,
  catalogDuplicateProcessId: (id, slugs) => `El id de proceso BPMN ${id} lo declara más de un proceso: ${slugs}.`,
  catalogInUseHint: () => 'Desde la CLI: --replace-with <id> (un objeto del mismo tipo) o --remove-references.',
  catalogEitherOption: (first, second) => `indica ${first} o ${second}, no los dos.`,
  catalogBadLocale: (value, accepted) => `--locale solo acepta: ${accepted}; llegó "${value}".`,
  catalogBadPair: (option, value) => `${option} "${value}" debe ser probabilidad,impacto: dos números enteros, por ejemplo 3,4.`,
  catalogAssessOnlyRisk: (type) => `solo se evalúan riesgos, no "${type}".`,
  catalogDefaultScaleRange: (field, level, levels) => `"${field}" vale ${level}, más que los ${levels} niveles de la escala por defecto.`,
  tableExtension: (file) => `${file}: indica un archivo .xlsx o .csv.`,
  catalogCsvType: () => 'una hoja de catálogo CSV es una sola tabla: indica su tipo.',
  catalogExported: (file) => `Catálogo: ${file}`,
  catalogReportCounts: (unknownTypes, excluded) => `${unknownTypes === 0 ? 'tipos desconocidos' : 'tipos sin hoja'}: ${unknownTypes}; archivos excluidos: ${excluded}`,
  tableReportLossy: (key, column) => `celda con pérdida: ${key} ${column} (se quitaron caracteres que un libro de Excel no admite)`,
  tableReportTooLong: (key, column, length) => `fila omitida: ${key} ${column} tiene ${length} caracteres, más de 32.767`,
  catalogImportNewKey: (type, sheet, row) => `${type} (${sheet} fila ${row})`,
  catalogImportRefused: (sheet, row, column, reason, message) => `${sheet} fila ${row}${column === null ? '' : ` columna ${column}`}: ${reason}: ${message}`,
  catalogImportIgnoredColumn: (sheet, column) => `columna ignorada: ${sheet} ${column}`,
  catalogImportIgnoredSheet: (sheet) => `hoja ignorada: ${sheet}`,
  catalogImportCompanionEdit: (sheet, row, column) => `edición ignorada: ${sheet} fila ${row} columna ${column} (las celdas de nombre y de adjunto no se importan)`,
  catalogImportSummary: (state, c, file) => {
    const refused = `${c.refused} ${c.refused === 1 ? 'rechazada' : 'rechazadas'}`;
    if (state === 'dry-run') return `Simulacro: ${c.create} por crear, ${c.update} por actualizar, ${c.nothing} sin cambios, ${refused}. No se escribió nada.`;
    if (state === 'written') return `${c.applied === 1 ? 'Se aplicó 1 fila' : `Se aplicaron ${c.applied} filas`} en ${file}, ${refused}.`;
    return c.refused === 0 ? 'No cambia nada. No se escribió nada.' : `No se aplicó nada, ${refused}. No se escribió nada.`;
  },
  elementsWritten: (file) => `Elementos: ${file}`,
  elementsUnreadable: (slug, message) => `${slug}: no se leyó: ${message}`,
  qualityRefused: (text) => `E-REGISTRO: ${text}`,
  qualitySettingsUnreadable: () => 'records/quality.json no se pudo leer; corrígelo o quítalo antes a mano.',
  qualityOff: () => 'los registros de calidad están desactivados en este repositorio.',
  qualityUnreadable: (file) => `${file} no se pudo leer; corrígelo antes a mano.`,
  qualityNoRecord: (id) => `no hay ningún registro de calidad ${id}.`,
  qualityAmbiguousId: (id, types) => `${id} es el id de registros de varios tipos (${types.join(', ')}); indica <type>/<id>.`,
  qualityInvalid: (field) => `«${field}» no es válido.`,
  qualityTransition: (type, from, to) => `${type} no puede pasar de ${from} a ${to}.`,
  qualityNoReference: (field, target) => `«${field}» nombra ${target}, que no está en el repositorio.`,
  qualityOpenActions: (finding, state, actions) =>
    `el hallazgo ${finding} no puede estar en ${state} mientras estas acciones estén abiertas: ${twentyIds(actions, (k) => `y ${k} más`)}.`,
  damagedCarried: (entries) =>
    `la escritura conservó entradas dañadas tal como estaban: ${twentyIds(entries.map(printable), (k) => `y ${k} más`)}. Ahora tienen una suma de verificación válida, así que al abrir el proyecto ya no se avisará de ellas; si las necesitas íntegras, recupéralas de una copia de seguridad.`,
  moreNotUtf8: (more) =>
    `aviso: y ${more} ${more === 1 ? 'archivo más que no es' : 'archivos más que no son'} UTF-8, sin listar aquí; la CLI de lila los nombra todos.`,
  qualityInUse: (id, records) =>
    `${id} está nombrado en ${records.length} registros: ${twentyIds(records, (k) => `y ${k} más`)}. Indica que se puede quitar la referencia.`,
  qualityLimit: (limit) => `${limit} registros de calidad como máximo en un repositorio.`,
  evidenceNothingChanged: (key) => `${key}: no se cambió nada.`,
  evidenceOfRecords: (count) => `Es evidencia de ${count} registros de calidad.`,
  evidenceUnreadableFiles: (files) =>
    `${files.length} archivos de registros de calidad no se pudieron leer y podrían nombrarlo: ${twentyIds(files.map(printable), (k) => `y ${k} más`)}.`,
  evidenceFileLeaves: () => 'Su archivo saldrá del proyecto salvo que lo use otro documento.',
  evidenceRecordsOff: () => 'Los registros de calidad están ocultos; se encienden en la vista «Registros de calidad» de la app.',
  evidenceConfirm: () => 'Para seguir, pasa dropEvidence (CLI: --drop-evidence).',
  qualityStateLabels: () => ({
    'quality-audit': { planned: 'Planeada', done: 'Hecha', cancelled: 'Cancelada' },
    'quality-finding': { open: 'Abierto', closed: 'Cerrado', dismissed: 'Descartado (no era un hallazgo)' },
    'quality-action': { open: 'Abierta', done: 'Hecha, sin verificar', verified: 'Verificada', cancelled: 'Cancelada' },
  }),
  qualityNotRecommended: () =>
    'Las auditorías, los hallazgos y las acciones cambian a menudo y los siguen varias personas. Guardarlos en un archivo es opcional y no se recomienda: dos personas pueden editar dos copias, y nada las junta ni registra quién cambió qué.',
  qualityOwnNotes: () => 'Son notas de tu propio trabajo. No demuestran que se cumpla ninguna norma.',
  qualityTurningOff: (count) => `Los registros se ocultarán, no se borrarán: ${count} se quedan en el archivo y en cada copia.`,
  qualityHidden: (count) => `Este proyecto contiene ${count} registros de calidad que están ocultos. Viajan con cada copia.`,
  qualityFreeText: () => 'Este texto viaja con cada copia del archivo. No escribas nombres de personas.',
  qualityEvidenceAdded: () => 'El archivo viaja con cada copia del proyecto. Revisa si nombra a personas.',
  qualityHeader: (file, today) => `Registros de calidad de ${file} al ${today}:`,
  qualityCounts: (audits, findings, actions, overdue, unreadable) =>
    `auditorías: ${audits} · hallazgos: ${findings} · acciones: ${actions} · vencidos: ${overdue} · archivos ilegibles: ${unreadable}`,
  qualityMatches: (total) => `registros listados: ${total}`,
  qualityUnreadableFiles: () => 'Archivos que no se pudieron leer:',
  qualityExported: (file, rows) => `Registros de calidad: ${file} (${rows} filas)`,
  qualityRowLeftOut: (record, column) => `${record} no tiene fila: «${column}» supera el límite de una celda.`,
  qualityUnreadableInSheet: (files) => `archivos de registros que no se pudieron leer: ${files}; consulta la hoja unreadable.`,
  qualityLabels: () => ({
    about: 'sobre', through: 'por sus hallazgos', via: 'por', audit: 'auditoría', findings: 'hallazgos', actions: 'acciones',
    owner: 'responsable', evidence: 'evidencia', description: 'descripción', cause: 'causa', foundOn: 'hallado', dueOn: 'vence',
    overdue: 'vencido', doneOn: 'hecho', closedOn: 'cerrado', verifiedOn: 'verificado', effective: 'eficaz', notEffective: 'no eficaz', notRead: 'modelo sin leer',
  }),
};

export const AGENT_TOOL_MESSAGES: Readonly<Record<Locale, AgentToolMessages>> = { en, es };

export function agentToolMessages(locale: Locale = 'en'): AgentToolMessages {
  return locale === 'es' ? es : en;
}
