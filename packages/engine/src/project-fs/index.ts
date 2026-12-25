/**
 * `@lila-modeler/engine/project-fs`: the project on disk (#466), Node only. The folder reader and
 * writer (ADR-018, ADR-029), the `.lila` file (ADR-027) and the `.lila`-as-input helpers of the CLI
 * and MCP server. It moved here from `apps/desktop` so the desktop, the CLI and the MCP server
 * share one implementation.
 *
 * `@lila-modeler/engine/project` stays the browser-safe half (the document contract and the
 * in-memory codec, which the web app bundles); nothing in this subpath may be imported from there.
 */
export {
  adoptDiskState,
  assertNotAnotherProject,
  assertPathsUnchanged,
  checkKeptEntry,
  diskState,
  hasProjectModel,
  isOwnSnapshot,
  isRecordableProject,
  keptFromFolder,
  keptFromPreserved,
  rememberLilaCards,
  seenLilaCards,
  listKeptEntries,
  occupiedSlugs,
  openChecked,
  preservedFromFolder,
  ProjectIOError,
  readKeptEntry,
  folderVersionReader,
  readProjectFolder,
  readQuietly,
  rememberState,
  rememberSnapshot,
  isUnreadableScenario,
  writeProjectFolder,
  ExcludedMeasurementsError,
  FolderGoneError,
  LeftoverError,
  NotRegularFileError,
  WindowsNamesError,
} from './projectIO.js';
export type { CheckedEntry, DiskState, FolderKept, KeptEntries, KeptEntry, ProjectFolderRead, ProjectFolderReply, WriteProjectFsImpl, WriteProjectOptions, WriteReport } from './projectIO.js';
export { collectDamagedCarried, damagedCarried } from './damaged-carried.js';
export { asProjectIOError, NewerLilaError, readLilaFile, withLilaLock, writeLilaFile } from './lilaFile.js';
export type { WriteLilaOptions } from './lilaFile.js';
export { isLilaPath, isMiscasedModelFile, isSymlink } from './paths.js';
export {
  findLilaScenario,
  lilaScenarioEntryName,
  lilaScenarioPath,
  lilaScenarioReader,
  lilaWritten,
  openLilaProcess,
  writeLilaProject,
  writeLilaScenario,
} from './input.js';
export type { LilaProcess, LilaSnapshot } from './input.js';
export {
  DIAGRAM_OVERLAYS,
  exportDiagram,
  exportDocument,
  exportReport,
  exportResults,
  writeExportDirectory,
  writeExportFile,
  writeExportFiles,
} from './exports.js';
export type { DiagramOverlay, DocumentExport, ExportedRun, ExportSource, ReportExport, ReportRequest, ResultsExport, RunSelection, WriteExportOptions } from './exports.js';
export { assertScenarioBytesKept, writeProjectFolderScenario } from './folder-scenario.js';
export type { FolderScenarioWrite, ScenarioSources } from './folder-scenario.js';
export { saveLilaRun, saveSimulationRun } from './save-run.js';
export type { SavedRun } from './save-run.js';
export { BASE_SCENARIO, createLilaProcess, readLilaOutline } from './outline.js';
export type { CreatedLilaProcess, CreateLilaProcessOptions, LilaOutline } from './outline.js';
export {
  annotateLilaElement,
  createLilaProject,
  exportLilaCatalogSheet,
  importLilaCatalogSheet,
  importLilaScenarioSheet,
  lilaElementTable,
  tableFormatOf,
  readBpmnArgument,
  lilaRaciMatrix,
  lilaProcessRisks,
  lilaRiskHeatmap,
  lilaRiskHeatmapCsv,
  lilaRiskHeatmapWithLevels,
  lilaRiskMatrix,
  lilaRiskMatrixCsv,
  lilaRiskRegisterWorkbook,
  lilaProcessCard,
  lilaProcessSipoc,
  lilaProcessSipocExports,
  lilaImpactReport,
  lilaProcessCardWorkbook,
  lilaObjectCard,
  lilaObjectCardWorkbook,
  lilaRepositorySummary,
  lilaRepositorySummaryWorkbook,
  lilaScenarioTemplate,
  raciCsv,
} from './agent-tools.js';
export type {
  AnnotateRequest,
  AnnotateResult,
  CatalogSheetExport,
  CatalogSheetImportRequest,
  CatalogSheetImportResult,
  LilaElementTable,
  TableReportEntry,
  CreatedScenario,
  CreateProjectRequest,
  CreateProjectResult,
  LilaRaciMatrix,
  LilaProcessRisks,
  LilaRiskHeatmap,
  LilaRiskMatrix,
  LilaRiskSummary,
  LilaObjectCard,
  LilaObjectCardRequest,
  LilaProcessCardRequest,
  LilaImpactRequest,
  LilaSummaryRequest,
  RiskHeatmapRequest,
  LilaTarget,
  SheetImportChange,
  SheetImportRequest,
  SheetImportResult,
} from './agent-tools.js';
export {
  adoptLilaReference,
  assessLilaRisk,
  createLilaCatalogObject,
  deleteLilaCatalogObject,
  lilaCatalogList,
  lilaCatalogObject,
  lilaUsages,
  updateLilaCatalogObject,
} from './catalog.js';
export type { LilaCatalogList, LilaCatalogTarget, LilaCatalogWrite, LilaObjectUsages, LilaUsageIndex } from './catalog.js';
export {
  deleteLilaKpiMeasurements,
  exportLilaKpiSheet,
  importLilaKpiSheet,
  lilaKpiMeasurements,
  lilaKpiStatus,
  recordLilaKpiMeasurements,
} from './kpi.js';
export type { LilaKpiSheetExport, LilaKpiSheetImport, LilaKpiSheetRow, LilaKpiMeasurements, LilaKpiPlace, LilaKpiReading, LilaKpiStatus, LilaKpiWrite, LilaMeasurement, LilaMeasurementKeyInput, LilaMeasurementRow } from './kpi.js';
export { CATALOG_FIELDS, catalogTypesWithField, isListKind } from './catalog-fields.js';
export type { CatalogFieldSpec } from './catalog-fields.js';
export { CATALOG_CODES, MAP_CODES } from './lilaFile.js';
export { attributeDefinitionsOf, defineLilaAttribute, lilaAttributeList } from './attributes.js';
export type { DefineAttributeRequest, DefineAttributeResult, LilaAttributeList, RemovedAttributeValue } from './attributes.js';
export { attachLilaFile, copyLilaProject, detachLilaFile, extractLilaAttachment, lilaAttachmentList, lilaProjectLimits, pruneLilaAttachments } from './attachments.js';
export type { LilaAttachmentList, LilaAttachmentSummary, LilaLimits } from './attachments.js';
export { lilaMapList, lilaMapShow, lilaMapSvg } from './map.js';
export type { LilaMapHeader, LilaMapList, LilaMapNode, LilaMapRequest, LilaMapShow } from './map.js';
export { editLilaProcess } from './edit.js';
export { lilaProjectInventory, lilaScenarioView, versionsOfDeletedProcesses } from './inventory.js';
export type { LilaProcessSummary, LilaProjectInventory, LilaRunSummary, LilaScenarioSummary, LilaScenarioView } from './inventory.js';
export type { EditedLilaProcess, EditLilaProcessOptions } from './edit.js';
export { putLilaProcessBpmn, readLilaProcessBpmn } from './process-bpmn.js';
export {
  patchLilaScenario,
  sameScenario,
  validatePatchedScenario,
  withoutPhantomFile,
  withRelativeModel,
} from './patch-scenario.js';
export type { PatchLilaScenarioRequest, PatchLilaScenarioResult } from './patch-scenario.js';
// The JSON Patch of `patch_scenario` (#635: moved from `packages/mcp` so the CLI shares it).
export { applyJsonPatch, buildPatchDelta } from '../json-patch.js';
export type { JsonPatchOp } from '../json-patch.js';
export type { LilaProcessBpmn, PutLilaProcessBpmnRequest, PutLilaProcessBpmnResult } from './process-bpmn.js';
export { deleteLilaProcess, deleteLilaScenario, renameLilaProcess, renameLilaScenario } from './manage.js';
export type {
  DeleteLilaProcessRequest,
  DeleteLilaProcessResult,
  DeleteLilaScenarioRequest,
  DeleteLilaScenarioResult,
  RenameLilaProcessRequest,
  RenameLilaProcessResult,
  RenameLilaScenarioRequest,
  RenameLilaScenarioResult,
} from './manage.js';
export {
  lilaVersionCompare,
  lilaVersionCreate,
  lilaVersionDelete,
  lilaVersionList,
  lilaVersionRecover,
  lilaVersionSet,
  lilaVersionShow,
  printableVersionText,
} from './versions.js';
export type { LilaVersion, LilaVersionTarget } from './versions.js';
export {
  lilaQualityExport,
  lilaQualityList,
  lilaQualityShow,
  type LilaQualityExport,
  type LilaQualityExportRequest,
  type LilaQualityListRequest,
  type LilaQualityShowRequest,
} from './quality.js';
