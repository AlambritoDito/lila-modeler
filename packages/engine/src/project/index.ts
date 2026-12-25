/**
 * `@lila-modeler/engine/project`: the project document contract (ADR-018) and the `.lila` container
 * (ADR-027), shared by `apps/web`, `apps/desktop` and anything else that reads a Lila project.
 */
export type { ProcessDocument, ProjectDocument, ProjectModel, ProjectProblem, ScenarioDocument, StoredRun } from './types.js';
export { isProcessSlug, processesOf, processIds, processSlug, withProcesses } from './repository.js';
export { ProjectFormatError, readProjectDocument, runProblem } from './document.js';
export type { ProjectErrorCode } from './document.js';
export { JSON_CHARS_PER_VALUE, JSON_DEPTH, JSON_SMALL, JSON_VALUES, localizedReason } from './json-bounds.js';
export { ARCHIVE_BYTES, ARCHIVE_ENTRIES, archiveSize, asideNames, checkLimits, decodeLila, decodeLilaArchive, encodeLila, folderEntryPath, folderNameClash, folderNameKey, isUtf8, manifestValue, scenarioOriginal, scenarioSource, writtenManifest, keepUnseenRecords, keepUnseenVersions, lilaRecordPaths, copyLilaEntries, isUnderQuality, lilaEntryNames, placeKeptEntries, readLilaPreserved, readRepositoryManifest, repositoryManifestOf, sameCatalogObjectBytes, survivorOf, unsupportedLilaVersion, version3ManifestOf } from './lila.js';
export type { DecodedLila, LilaPreserved, ProcessManifest, RepositoryManifest } from './lila.js';
export {
  ATTACHMENT_TYPES,
  AttachmentError,
  attachFile,
  attachmentExtension,
  attachmentIndex,
  attachmentIndexOf,
  attachmentName,
  attachmentOf,
  attachmentPath,
  attachmentProblem,
  attachmentReferences,
  catalogTextOf,
  referredEntries,
  checkNewAttachment,
  DEFAULT_LIMITS,
  detachFile,
  isAttachmentEntry,
  isLitter,
  limitsOf,
  MAX_LIMIT,
  PREVIEW_BYTES,
  PREVIEWABLE,
  pruneAttachments,
  safeExportName,
  settleAttachments,
  sha256Hex,
  verifyAttachment,
  withAttachments,
} from './attachments.js';
export type { AttachmentEntry, AttachmentIndex, AttachmentProblem, AttachmentRef, AttachmentRefusal, AttachmentState, UnloadedCatalogFile } from './attachments.js';
export { formatEntryLines, parseEntryLine, parseEntryLines } from './entry-lines.js';
export {
  CATALOG_TYPES,
  CONTROL_TOKENS,
  canonicalCatalogObject,
  catalogObjectPath,
  catalogFieldProblems,
  catalogObjectProblem,
  catalogObjectText,
  compareCatalogObjects,
  isAdoptableId,
  isCatalogId,
  isCatalogType,
  isEditableCatalogObject,
  isKnownCatalogType,
  isSilentWhenAbsent,
  KPI_METRICS,
  KPI_TOKENS,
  newCatalogId,
  newProcessId,
  readableField,
  readCatalogObject,
  repeatedCatalogIds,
  sameCatalogObject,
} from './catalog.js';
export type { CatalogAttribute, CatalogObject, KnownCatalogType } from './catalog.js';
export {
  compareMaps,
  isFaultyMapItem,
  isMapDocument,
  MAP_COORDINATE,
  MAP_FILE_BYTES,
  MAP_LINKS,
  MAP_NODES,
  MAP_PALETTE,
  newMapId,
  newMapItemId,
  mapFileBytes,
  readMap,
  readMapBytes,
  sameMapBytes,
  serializeMap,
  withMapKind,
  withMaps,
} from './maps.js';
export type { MapColorToken, MapDocument, MapFaultyItem, MapFields, MapLink, MapNode, MapNodeKind, MapPaletteEntry, MapTarget, MapWaypoint } from './maps.js';
export {
  compareMeasurementFiles,
  compareMeasurements,
  deleteMeasurements,
  measurementsInOtherUnit,
  isMeasurementFile,
  measurementFileBytes,
  measurementFileText,
  measurementPath,
  measurementProblemText,
  MeasurementError,
  MEASUREMENTS_DIR,
  measurementWarningText,
  readMeasurementBytes,
  recordMeasurements,
  relabelMeasurements,
  sameMeasurementBytes,
  withMeasurements,
} from './measurements.js';
export type { Measurement, MeasurementFile, MeasurementInput, MeasurementKey, MeasurementProblem, MeasurementResult, MeasurementWriteWarning } from './measurements.js';
export { kpiLinkedPlaces, kpiReadings, kpiSeries, kpiSeriesPlace, kpiStatus } from './kpi-readings.js';
export { applyMeasurementImport, measurementTable, measurementTableCsv, measurementTableWorkbook, planMeasurementImport } from './measurement-sheets.js';
export type { MeasurementImportResult, MeasurementPlan, MeasurementTable, PlannedMeasurement, RefusedMeasurement } from './measurement-sheets.js';
export type { KpiPlace, KpiReading, KpiSeries, KpiSeriesRequest, KpiStatus, KpiValue } from './kpi-readings.js';
export {
  compareQualityRecords,
  isQualityEntry,
  isQualityRecord,
  isQualitySettings,
  newQualityId,
  qualityEnabled,
  qualityFileBytes,
  qualityFiles,
  qualityFileText,
  qualityRecordEntry,
  qualityRecordPath,
  qualityUses,
  QUALITY_DIRS,
  QUALITY_FILE_BYTES,
  QUALITY_FILE_TOO_LARGE,
  QUALITY_KINDS,
  QUALITY_SETTINGS_FILE,
  QUALITY_STATES,
  readQualityFile,
  refusedQualityFile,
  withQualityRecords,
} from './quality.js';
export type { DeletedTargets, QualityFileRead, QualityRecord, QualitySettings, QualityWriteRefusal, RecordTarget, RecordType } from './quality.js';
export {
  createQualityRecord,
  deleteQualityRecord,
  RecordError,
  recordProblemText,
  recordWarningText,
  setQualityEnabled,
  updateQualityRecord,
} from './quality-ops.js';
export type { QualityFields, RecordKey, RecordProblem, RecordResult, RecordWriteWarning } from './quality-ops.js';
export {
  compareVersionCards,
  isVersionCard,
  isVersionCardPath,
  newVersionId,
  readVersionCardBytes,
  sameVersionCardBytes,
  versionCardBytes,
  versionCardPaths,
  versionCardText,
  versionPath,
  VERSIONS_DIR,
  deletedVersionFiles,
  versionContentFiles,
  withoutSavedVersionContents,
  isExpired,
  readVersion,
  VersionError,
  versionFileReader,
  versionsOf,
} from './versions.js';
export { createVersion, deleteProcessVersions, deleteVersion, notUtf8Scenarios, recoverVersion, updateVersion, versionSize } from './version-ops.js';
export type { RecoverOptions, VersionChange, VersionFields } from './version-ops.js';
export { versionUses } from './version-uses.js';
export type { VersionUse, VersionUses } from './version-uses.js';
export { evidenceOf, recordsCopyPlan } from './quality-evidence.js';
export type { Evidence } from './quality-evidence.js';
export { compareVersions, versionRuns } from './version-compare.js';
export type { ComparedSide, ScenarioChange, ScenarioResults, VersionComparison } from './version-compare.js';
export type { ReadVersionFile, VersionCard, VersionContent, VersionErrorReason, VersionFile, VersionIntegrity, VersionRead, VersionState } from './versions.js';
export { MAP_KINDS, MAP_OBJECT_TYPES, MAP_RELATIONS } from './map-registry.js';
export type { MapKindRow, MapObjectTypeRow, MapRegistryNames, MapRelationFact, MapRelationRow, MapRelationSource } from './map-registry.js';
export { MapError } from './map-error.js';
export type { MapErrorCode, MapErrorDetails } from './map-error.js';
export { linkPath, mapGeometry, mapOf, resolveMapTarget, shownName } from './map-geometry.js';
export type { MapGeometry, MapLinkPath, MapPoint, ResolvedMapTarget } from './map-geometry.js';
export { mapNodeSvg, mapRelationLines, renderMapSvg } from './map-render.js';
export { printedName } from './insights-persons.js';
export type { RenderMapSvgOptions } from './map-render.js';
export { mapOutline } from './map-outline.js';
export type { MapCategory, MapOutlineItem, MapOutlineLink, MapOutlineNode, MapOutlineRelation } from './map-outline.js';
export { mapIndex } from './map-index.js';
export type { MapIndex, MapUnresolved, MapUse } from './map-index.js';
export { MAP_RELATION_LIMIT, mapMadeBy, mapRelations, mapUsedBy } from './map-relations.js';
export type { MapRelation, MapRelationProcess, MapRelations, MapRelationsOptions } from './map-relations.js';
export { lintMaps } from './map-lint.js';
export type { MapWarning, MapWarningCode } from './map-lint.js';
export { createMap, deleteMap, detachProcess, mapWriteProblem, updateMap } from './map-ops.js';
export type { MapDetachResult, MapOperationResult, MapWriteResult } from './map-ops.js';
export { asVersion3, formatVersionOf, upgradesToVersion3, withCatalog } from './upgrade.js';
export { catalogKey, expectedTypeOf, isUnknownTyped, objectUses, REFERENCE_FIELDS, referencesOf, refOfEntry, relationOf, usageIndex, usageOfReadable } from './usage.js';
export type { CatalogUse, ObjectUse, Pause, ProcessUse, ReferenceField, ReferenceTable, UnresolvedReference, UsageIndex } from './usage.js';
export { externalUnits } from './external-units.js';
export { impactReport } from './impact.js';
export type { ImpactCycle, ImpactElement, ImpactMap, ImpactObject, ImpactProcess, ImpactReport } from './impact.js';
export { impactReportCsv, impactReportWorkbook } from './impact-exports.js';
export { kpiWarnings, lintCatalog, measurementWarnings, objectWarnings, qualityWarnings, versionWarnings } from './catalog-lint.js';
export { isOverdue, qualityList, qualityShow, recordModels, versionModelReader } from './quality-list.js';
export { qualityWorkbook } from './quality-sheets.js';
export type { QualityLeftOut, QualityLossy, QualityWorkbook, QualityWorkbookOptions } from './quality-sheets.js';
export type {
  QualityAnswerOptions,
  QualityCounts,
  QualityDetail,
  QualityFilters,
  QualityList,
  QualityListOptions,
  QualityReference,
  QualityRow,
  QualityShow,
  QualityShowOptions,
  QualityTarget,
  RecordModels,
} from './quality-list.js';
export { hasMalformedPoolLinks, poolLinksOf, processResourcePools, rolePools, withoutPoolLinksTo } from './pool-links.js';
export type { PoolLink, PoolLinkUse, PoolResource, RolePool, ScenarioPools } from './pool-links.js';
export type { AssessmentCatalogWarning, CatalogWarning, CatalogWarningCode, KpiCatalogWarning, MeasurementCatalogWarning, ObjectCatalogWarning, ExternalUnitCatalogWarning, SystemDependencyCatalogWarning, PoolLinkCatalogWarning, ProcessCatalogWarning, ProductCatalogWarning, RecordCatalogWarning, RecordLimitCatalogWarning, VersionCatalogWarning } from './catalog-lint.js';
export {
  assertNotEvidence,
  assessRisk,
  DEFAULT_SCALE_LABELS,
  adoptReference,
  CatalogError,
  catalogNames,
  evidenceText,
  componentCycles,
  createCatalogObject,
  deleteCatalogObject,
  getCatalogObject,
  listCatalog,
  referenceProblem,
  rewriteObjectFields,
  updateCatalogObject,
} from './catalog-ops.js';
export type { AssessRiskRequest, CatalogChange, CatalogErrorCode, CatalogFields, CatalogOperationResult, CatalogProblem, DefaultScaleLabels } from './catalog-ops.js';
export { CATALOG_TABLE_COLUMNS, CATALOG_TABLE_TYPES, catalogCsv, catalogTable, catalogTableCsv, catalogTableWorkbook, catalogWorkbook, isTableCatalogType, unloadedCatalogFiles } from './catalog-table.js';
export type { CatalogTable, CatalogTableInput, CatalogTableReport, TableColumn, TableColumnKind, TableCatalogType, TableExportReport } from './catalog-table.js';
export { applyCatalogBatch, parseCatalogCell, planCatalogImport, readCatalogSheets } from './catalog-import.js';
export type {
  CatalogBatchResult,
  CatalogBatchRow,
  CatalogImportOptions,
  CatalogImportPlan,
  CatalogImportReason,
  ParseCatalogCellOptions,
  ParsedCatalogCell,
  PlannedRow,
  RefusedRow,
} from './catalog-import.js';
export { csvCell, csvUnprefix } from '../csv.js';
export { raciView, raciViewCsv, raciViewWorkbook, roleAssignments, unitsUnder, unitTree } from './raci-view.js';
export type { RaciView, RaciViewOptions, RaciViewProcess, RaciViewRole, RoleAssignments, UnitNode } from './raci-view.js';
export { orgChart, roleHolders } from './org-chart.js';
export type { OrgPosition, OrgUnitNode } from './org-chart.js';
export { ELEMENT_TABLE_COLUMNS, elementTable, elementTableCells, elementTableColumns, elementTableCsv, elementTableWorkbook, RACI_KEYS, sequenceFlowsOf } from '../element-table.js';
export type { ElementCall, ElementNext, ElementRefs, ElementRow, ElementTable, ElementTableContext, UnreadableProcess } from '../element-table.js';
export { repositoryElementTable } from './element-table.js';
export type { RepositoryElementTable } from './element-table.js';
export { isCurrentRun, lastSavedRun, nextScenarioRevisions, storedRun, withStoredRun } from './runs.js';
export { DEFAULT_ARRIVALS, DEFAULT_PROCESSING_TIME, DEFAULT_RUN, defaultScenario } from './default-scenario.js';
export type { LastSavedRun, RunsOfProcess, StoredRunInput } from './runs.js';
export { callActivitiesOf, processTree } from './process-tree.js';
export type { CallActivity, ProcessCall, ProcessTree, ProcessTreeNode, ProcessUsedIn, UnresolvedCall } from './process-tree.js';
export { applyCatalogEdits, catalogColumns, formatCatalogCell, parseCatalogEdit } from './catalog-edits.js';
export type { CatalogColumn, CatalogColumnToken, CatalogEdit, CatalogEditRefusal, CatalogEditsResult, ParsedCatalogEdit } from './catalog-edits.js';
export { riskControlMatrixCsv, riskControlMatrixWorkbook, riskHeatmapCsv, riskHeatmapWorkbook, riskRegisterWorkbook } from './risk-exports.js';
export { readableUsageIndex, riskSummary } from './risk-exports.js';
export { MATRIX_CELLS, processRegister, riskAssessment, riskControlMatrix, riskCoverage, riskHeatmap } from './risk-views.js';
export type {
  HeatmapCell,
  ProcessRegister,
  RiskAssessment,
  RiskBasis,
  RiskControlMatrix,
  RiskCoverageProcess,
  RiskHeatmap,
  RiskHeatmapOptions,
  RiskViewRef,
} from './risk-views.js';
export { OBJECT_CARD_TYPES, objectCard, objectCardWorkbook, processCard, processCardWorkbook } from './insights-cards.js';
export type { CardElementUse, CardEntry, CardFigures, CardObjectEntry, CardReference, CardRun, ObjectCard, ProcessCard } from './insights-cards.js';
export { impactWithoutPersons, objectCardWithoutPersons, processCardWithoutPersons, processSipocWithoutPersons, summaryWithoutPersons } from './insights-persons.js';
export { processSipoc, processSipocCsv, processSipocWorkbook } from './sipoc.js';
export type { ProcessSipoc, SipocDocument, SipocParty, SipocTable, SipocTask } from './sipoc.js';
export { repositorySummary, repositorySummaryWorkbook } from './insights-summary.js';
export type {
  RepositorySummary,
  SummaryActivity,
  SummaryCall,
  SummaryMapTarget,
  SummaryObject,
  SummaryPoolLink,
  SummaryReference,
  SummaryRisk,
  SummarySection,
  SummaryUnassessedRisk,
  SummaryUncontrolled,
} from './insights-summary.js';
