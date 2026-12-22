/**
 * CSV and XLSX of the views of `risk-views.ts` (#800, RM-03 § 6.5, § 10): the heatmap, the
 * risk–control matrix and the risk register. Nothing is assessed here. The writers, the formula
 * rule (#743) and the XML character rule (#744) are those of the other exports. Pure: no `node:*`,
 * no clock; same input, same bytes.
 *
 * In the sheets and CSVs that are reports, a cell over 32,767 characters says so and its row stays:
 * a missing row would read as a risk that does not exist. The register's `risk`, `control` and
 * `risk-scale` sheets follow § 10 instead (the row is left out). Both are listed in `tooLong`.
 */
import { readCatalogReferences } from '../bpmn/annotate.js';
import { toCsv } from '../csv.js';
import { agentToolMessages, type AgentToolMessages, type Locale } from '../messages/index.js';
import { workbook, type CellValue, type SheetSpec } from '../xlsx.js';
import { isKnownCatalogType, isLevels, type CatalogObject } from './catalog.js';
import { DROPPED_BY_XML, inspect, leftOut, MAX_CELL, tableOf, type CatalogTableReport, type TableColumn, type TableExportReport } from './catalog-table.js';
import { processesOf, processIds } from './repository.js';
import {
  byName,
  riskAssessment,
  type RiskAssessment,
  type RiskControlMatrix,
  type RiskCoverageProcess,
  type RiskHeatmap,
  type RiskViewRef,
} from './risk-views.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, referencesOf, usageIndex, type UsageIndex } from './usage.js';

/** The last column of a worksheet (`XFD`). */
const MAX_COLUMNS = 16_384;
/**
 * The characters one export may hold. Names repeat (a control in every risk that lists it), so the
 * output can grow as risks × controls: past this it is refused, before any of it is written.
 */
const MAX_CHARS = 50_000_000;

/** The § 10 type columns of the register's sheets, which have no table in the app yet (#880). */
const column = (key: string, kind: TableColumn['kind'], field = key): TableColumn => ({ key, field, kind });
const reference = (field: string, kind: 'reference' | 'idList' = 'reference'): TableColumn[] => [
  column(field, kind),
  column(`${field}.name`, 'companion', field),
];
const REGISTER_SHEETS: readonly (readonly [string, readonly TableColumn[]])[] = [
  ['risk', [
    ...reference('ownerRef'), ...reference('controlRefs', 'idList'), ...reference('scaleRef'),
    ...['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'].map((key) => column(key, 'number')),
    column('assessedOn', 'date'),
  ]],
  ['control', [
    ...reference('ownerRef'),
    ...['kind', 'method', 'frequency'].map((key) => column(key, 'enum')),
    column('key', 'boolean'),
    ...reference('evidenceRefs', 'idList'),
  ]],
  ['risk-scale', ['likelihoodLevels', 'impactLevels', 'bands'].map((key) => column(key, 'json'))],
];

/** A report sheet: `idOf` names the object a cell is about, for the report; row -1 is the headers. */
interface Sheet extends SheetSpec {
  readonly idOf?: (row: number, column: number) => string;
  /** The column a cell is in, for the report; the written header of its column when absent. */
  readonly columnOf?: (row: number, column: number) => string;
}

/** `; `-joined with `+=`: the names stay shared until the size of the export is known. */
function list(texts: readonly string[]): string {
  let out = '';
  for (let at = 0; at < texts.length; at++) out += `${at === 0 ? '' : '; '}${texts[at]!}`;
  return out;
}

/**
 * Refuses an export of more than `MAX_CHARS`, counting what would be written and reading only
 * lengths: a cell over the limit is its note or, in a § 10 sheet (`leftOutRows`), no row at all.
 */
function checkSize(sheets: readonly SheetSpec[], T: AgentToolMessages, leftOutRows: readonly SheetSpec[] = []): void {
  const note = T.riskCellTooLong().length;
  let total = 0;
  for (const sheet of [...sheets, ...leftOutRows]) {
    const dropped = leftOutRows.includes(sheet);
    for (const row of [sheet.headers, ...sheet.rows]) {
      let written = 0;
      for (const cell of row) {
        if (typeof cell !== 'string') continue;
        if (cell.length <= MAX_CELL) written += cell.length;
        else if (dropped) {
          written = 0;
          break;
        } else written += note;
      }
      total += written;
    }
    if (total > MAX_CHARS) throw new RangeError(T.riskExportTooLarge());
  }
}

/** The sheet with its too-long cells replaced, and what was replaced or will lose characters. */
function guarded(sheet: Sheet, xlsx: boolean, report: { lossy: { id: string; column: string }[]; tooLong: { id: string; column: string; length: number }[] }, T: AgentToolMessages): SheetSpec {
  const guard = (cell: CellValue, row: number, at: number): CellValue => {
    if (typeof cell !== 'string') return cell;
    const where = (): { id: string; column: string } => ({ id: sheet.idOf?.(row, at) ?? '', column: sheet.columnOf?.(row, at) ?? sheet.headers[at] ?? '' });
    if (cell.length > MAX_CELL) {
      report.tooLong.push({ ...where(), length: cell.length });
      return T.riskCellTooLong();
    }
    if (xlsx && DROPPED_BY_XML.test(cell)) report.lossy.push(where());
    return cell;
  };
  return {
    name: sheet.name,
    headers: sheet.headers.map((header, at) => guard(header, -1, at) as string),
    rows: sheet.rows.map((row, r) => row.map((cell, at) => guard(cell, r, at))),
  };
}

function csvOf(sheet: Sheet, T: AgentToolMessages): { text: string; report: TableExportReport } {
  checkSize([sheet], T);
  const report = { lossy: [], tooLong: [] };
  const { headers, rows } = guarded(sheet, false, report, T);
  // No report sheet holds a boolean.
  return { text: toCsv(headers, rows as (string | number | null)[][]), report };
}

function bookOf(sheets: readonly Sheet[], T: AgentToolMessages): { bytes: Uint8Array; report: TableExportReport } {
  checkSize(sheets, T);
  const report = { lossy: [], tooLong: [] };
  const written = sheets.map((sheet) => guarded(sheet, true, report, T));
  return { bytes: workbook(written), report };
}

const basisName = (T: AgentToolMessages, basis: RiskHeatmap['basis']): string => (basis === 'inherent' ? T.riskInherent() : T.riskResidual());

const stateName = (T: AgentToolMessages, state: RiskAssessment['state']): string =>
  state === 'placed' ? T.riskPlaced()
    : state === 'not-assessed' ? T.riskNotAssessed()
      : state === 'not-placeable' ? T.riskNotPlaceable()
        : T.riskScaleNotInCatalog();

const risksOf = (view: RiskHeatmap): string[] => [
  ...view.cells.flatMap((row) => row.flatMap((cell) => cell.risks)),
  ...view.notAssessed, ...view.notPlaceable, ...view.unresolvedScale,
];

function levelsOf(catalog: readonly CatalogObject[], scale: string): { likelihood: readonly string[]; impact: readonly string[] } {
  const object = catalog.find((o) => o.type === 'risk-scale' && o.id === scale);
  const of = (value: unknown): readonly string[] => (isLevels(value) ? value : []);
  return { likelihood: of(object?.likelihoodLevels), impact: of(object?.impactLevels) };
}

/** One row per risk of the view, by name then id. */
function heatmapTable(catalog: readonly CatalogObject[], view: RiskHeatmap, name: string, T: AgentToolMessages): Sheet {
  const inView = new Set(risksOf(view));
  const risks = catalog.filter((o) => o.type === 'risk' && inView.has(o.id)).sort(byName);
  const levels = levelsOf(catalog, view.scale);
  return {
    name,
    headers: [
      T.riskId(), T.riskName(), T.riskBasis(), T.riskLikelihood(), T.riskLikelihoodLabel(), T.riskImpact(),
      T.riskImpactLabel(), T.riskScore(), T.riskBand(), T.riskStatus(),
    ],
    rows: risks.map((risk) => {
      const at = riskAssessment(catalog, risk.id, view.basis);
      // Labels are those of this view's scale: a risk on no scale, or on a missing one, has none.
      const label = (labels: readonly string[], level: number | undefined): string =>
        risk.scaleRef === view.scale && level !== undefined ? (labels[level - 1] ?? '') : '';
      return [
        risk.id, risk.name, basisName(T, view.basis), at.likelihood, label(levels.likelihood, at.likelihood),
        at.impact, label(levels.impact, at.impact), at.score, at.band, stateName(T, at.state),
      ];
    }),
    idOf: (row) => risks[row]?.id ?? '',
  };
}

/** Likelihood rows highest first, impact columns, each cell the names of its risks. */
function gridSheet(catalog: readonly CatalogObject[], view: RiskHeatmap, T: AgentToolMessages): Sheet {
  const name = T.riskGridSheet(basisName(T, view.basis));
  if (view.cells.length === 0) return { name, headers: [T.riskGridCorner()], rows: [[T.riskNoGrid()]] };
  const names = new Map(catalog.filter((o) => o.type === 'risk').map((o) => [o.id, o.name]));
  const levels = levelsOf(catalog, view.scale);
  const rows = [...view.cells].reverse();
  return {
    name,
    headers: [T.riskGridCorner(), ...levels.impact],
    rows: rows.map((row) => [levels.likelihood[row[0]!.likelihood - 1], ...row.map((cell) => list(cell.risks.map((id) => names.get(id) ?? id)))]),
    idOf: (row, at) => (row < 0 ? view.scale : (rows[row]?.[at - 1]?.risks.join('; ') ?? '')),
  };
}

/** One row per risk of the view: placed, not assessed, not placeable or on a missing scale. */
export function riskHeatmapCsv(catalog: readonly CatalogObject[], view: RiskHeatmap, locale: Locale = 'en'): { text: string; report: TableExportReport } {
  const T = agentToolMessages(locale);
  return csvOf(heatmapTable(catalog, view, basisName(T, view.basis), T), T);
}

/**
 * The sheet under a row that says which scale it is, its name and its id: the headers become row 2.
 * The report still names the columns and objects of the sheet itself.
 */
function titled(sheet: Sheet, scale: { id: string; label: string; name: string }): Sheet {
  return {
    name: sheet.name,
    headers: [`${scale.label}: ${scale.name}`, scale.id],
    rows: [sheet.headers, ...sheet.rows],
    idOf: (row, at) => (row < 0 ? scale.id : (sheet.idOf?.(row - 1, at) ?? '')),
    columnOf: (row, at) => (row < 0 ? scale.label : (sheet.columnOf?.(row - 1, at) ?? String(sheet.headers[at] ?? ''))),
  };
}

/**
 * Per view, the table of `riskHeatmapCsv` on a sheet named by its basis; then per view its grid.
 * Views of more than one scale get a first row naming theirs; no view at all, one sheet saying so.
 */
export function riskHeatmapWorkbook(
  catalog: readonly CatalogObject[],
  views: readonly RiskHeatmap[],
  locale: Locale = 'en',
): { bytes: Uint8Array; report: TableExportReport } {
  const T = agentToolMessages(locale);
  // A workbook needs at least one sheet.
  if (views.length === 0) return bookOf([{ name: T.riskHeatmapSheet(), headers: [T.riskNoViews()], rows: [] }], T);
  const scales = new Map(catalog.filter((o) => o.type === 'risk-scale').map((o) => [o.id, o.name]));
  const several = new Set(views.map((view) => view.scale)).size > 1;
  const named = (sheet: Sheet, view: RiskHeatmap): Sheet =>
    several ? titled(sheet, { id: view.scale, label: T.riskScale(), name: scales.get(view.scale) ?? `[${view.scale}]` }) : sheet;
  return bookOf([
    ...views.map((view) => named(heatmapTable(catalog, view, basisName(T, view.basis), T), view)),
    ...views.map((view) => named(gridSheet(catalog, view, T), view)),
  ], T);
}

function matrixTable(matrix: RiskControlMatrix, T: AgentToolMessages): Sheet {
  const unresolved = new Map<string, string[]>();
  for (const { risk, control } of matrix.unresolved) {
    const ids = unresolved.get(risk);
    if (ids === undefined) unresolved.set(risk, [control]);
    else ids.push(control);
  }
  return {
    name: T.riskMatrixSheet(),
    headers: [T.riskName(), T.riskId(), ...matrix.controls.map((c) => `${c.name} (${c.id})`), T.riskUnresolvedControls()],
    rows: matrix.risks.map((risk, r) => [risk.name, risk.id, ...matrix.cells[r]!.map((on) => (on ? 'x' : '')), list(unresolved.get(risk.id) ?? [])]),
    idOf: (row, at) => (row < 0 ? matrix.controls[at - 2]?.id : matrix.risks[row]?.id) ?? '',
  };
}

const tooLarge = (matrix: RiskControlMatrix, T: AgentToolMessages): string => T.riskMatrixTooLarge(matrix.risks.length, matrix.controls.length);

/** Risks × controls. A `truncated` matrix is refused with a `RangeError`: it has no cells to write. */
export function riskControlMatrixCsv(matrix: RiskControlMatrix, locale: Locale = 'en'): { text: string; report: TableExportReport } {
  const T = agentToolMessages(locale);
  if (matrix.truncated === true) throw new RangeError(tooLarge(matrix, T));
  return csvOf(matrixTable(matrix, T), T);
}

/**
 * The matrix, the two lists of what is not linked and the elements with risks and no control. A
 * matrix that is `truncated`, or wider than a worksheet, has that said on its sheet instead.
 */
export function riskControlMatrixWorkbook(
  matrix: RiskControlMatrix,
  coverage: readonly RiskCoverageProcess[],
  locale: Locale = 'en',
): { bytes: Uint8Array; report: TableExportReport } {
  const T = agentToolMessages(locale);
  const unlisted = (name: string, headers: string[], all: RiskControlMatrix['risks'], ids: readonly string[]): Sheet => {
    const names = new Map(all.map((o) => [o.id, o.name]));
    return { name, headers, rows: ids.map((id) => [id, names.get(id)]), idOf: (row) => ids[row] ?? '' };
  };
  const uncovered = coverage.flatMap((process) => process.elementsWithoutControl.map((element) => ({ slug: process.slug, ...element })));
  const riskNames = (risks: readonly RiskViewRef[]): string => list(risks.map((risk) => risk.name ?? `[${risk.id}]`));
  return bookOf([
    matrix.truncated === true || matrix.controls.length + 3 > MAX_COLUMNS
      ? { name: T.riskMatrixSheet(), headers: [T.riskName()], rows: [[tooLarge(matrix, T)]] }
      : matrixTable(matrix, T),
    unlisted(T.riskWithoutControlsSheet(), [T.riskId(), T.riskName()], matrix.risks, matrix.risksWithoutControls),
    unlisted(T.riskControlsUnusedSheet(), [T.riskControlId(), T.riskControlName()], matrix.controls, matrix.controlsWithoutRisks),
    {
      name: T.riskUncoveredSheet(),
      headers: [T.riskProcess(), T.riskElement(), T.riskElementName(), T.riskRisks()],
      rows: uncovered.map((e) => [e.slug, e.element, e.processLevel ? T.riskProcessLevel() : e.name, riskNames(e.risks)]),
      idOf: (row) => uncovered[row]?.element ?? '',
    },
  ], T);
}

/** Rethrows what `usageIndex` threw, naming the process whose model it is about. */
async function unreadableProcess(document: ProjectDocument, error: unknown, T: AgentToolMessages): Promise<never> {
  for (const process of processesOf(document)) {
    try {
      await readCatalogReferences(process.model.xml);
      processIds(process.model.xml);
    } catch (own) {
      throw new Error(T.riskProcessUnreadable(process.name, process.slug, own instanceof Error ? own.message : String(own)), { cause: own });
    }
  }
  throw error;
}

/** `usageIndex`, with a model it cannot read named by its process, in the caller's language. @internal */
export function readableUsageIndex(document: ProjectDocument, locale: Locale = 'en'): Promise<UsageIndex> {
  return usageIndex(document).catch((error: unknown) => unreadableProcess(document, error, agentToolMessages(locale)));
}

/** The `Summary` sheet of the register as data (#777), its cells and its size bounded as in the workbook. */
export async function riskSummary(document: ProjectDocument, locale: Locale = 'en'): Promise<{ columns: readonly string[]; rows: SheetSpec['rows'] }> {
  const T = agentToolMessages(locale);
  const summary = await summarySheet(document, T);
  checkSize([summary], T);
  const { headers, rows } = guarded(summary, false, { lossy: [], tooLong: [] }, T);
  return { columns: headers, rows };
}

/** Per risk: who owns it, its controls, both assessments and the processes that reference it. */
async function summarySheet(document: ProjectDocument, T: AgentToolMessages): Promise<Sheet> {
  const catalog = document.catalog ?? [];
  const objects = new Map(catalog.map((o) => [catalogKey(o), o]));
  const nameOf = (type: string, id: string): string => objects.get(`${type}/${id}`)?.name ?? `[${id}]`;
  const processNames = new Map(processesOf(document).map((p) => [p.slug, p.name]));
  const { uses } = await usageIndex(document).catch((error: unknown) => unreadableProcess(document, error, T));
  const risks = catalog.filter((o) => o.type === 'risk').sort(byName);
  const assessment = (id: string, basis: RiskHeatmap['basis']): string => {
    const at = riskAssessment(catalog, id, basis);
    if (at.state !== 'placed') return stateName(T, at.state);
    return `${at.likelihood} × ${at.impact} = ${at.score}${at.band === null ? '' : ` (${at.band})`}`;
  };
  return {
    name: T.riskSummarySheet(),
    headers: [T.riskId(), T.riskName(), T.riskOwner(), T.riskControls(), T.riskInherent(), T.riskResidual(), T.riskAssessedOn(), T.riskProcesses()],
    rows: risks.map((risk) => {
      const controls = new Set(referencesOf(risk).filter((r) => r.field === 'controlRefs').map((r) => r.id));
      const slugs = new Set((uses[`risk/${risk.id}`] ?? []).flatMap((use) => ('slug' in use ? [use.slug] : [])));
      return [
        risk.id,
        risk.name,
        typeof risk.ownerRef === 'string' ? nameOf('role', risk.ownerRef) : '',
        list([...controls].map((id) => nameOf('control', id))),
        assessment(risk.id, 'inherent'),
        assessment(risk.id, 'residual'),
        typeof risk.assessedOn === 'string' ? risk.assessedOn : T.riskUndated(),
        list([...slugs].map((slug) => processNames.get(slug) ?? slug)),
      ];
    }),
    idOf: (row) => risks[row]?.id ?? '',
  };
}

/**
 * The risk register: the § 10 sheets `risk`, `control` and `risk-scale` (column keys in row 1,
 * never translated), then a localized summary that is not for import. A report: the import of
 * those sheets is #880's.
 */
export async function riskRegisterWorkbook(document: ProjectDocument, locale: Locale = 'en'): Promise<{ bytes: Uint8Array; report: CatalogTableReport }> {
  const T = agentToolMessages(locale);
  const tables = REGISTER_SHEETS.map(([type, columns]) => ({ type, ...tableOf(document, type, columns) }));
  const summary = await summarySheet(document, T);
  checkSize([summary], T, tables.map((t) => ({ name: t.type, headers: t.columns, rows: t.rows })));
  const report = { lossy: [] as TableExportReport['lossy'][number][], tooLong: [] as TableExportReport['tooLong'][number][] };
  const sheets: SheetSpec[] = tables.map((table) => {
    const { rows, report: own } = inspect(table, true);
    // Loops, not `push(...list)`: a list of this size overflows the call stack.
    for (const entry of own.lossy) report.lossy.push(entry);
    for (const entry of own.tooLong) report.tooLong.push(entry);
    return { name: table.type, headers: table.columns, rows };
  });
  sheets.push(guarded(summary, true, report, T));
  return {
    bytes: workbook(sheets),
    // `leftOut` counts every type without a table as not exported; here those of RM-03 § 10 are known.
    report: { ...report, ...leftOut(document), unknownTypes: (document.catalog ?? []).filter((o) => !isKnownCatalogType(o.type)).length },
  };
}
