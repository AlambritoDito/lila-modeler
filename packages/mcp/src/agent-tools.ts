/**
 * The modelling tools of #99, #403, #514 and #633: `annotate_element`, `define_attribute`,
 * `get_raci_matrix`, `import_scenario_sheet`, `export_scenario_template` and `create_project`, the
 * read-only inventory of #628: `get_project` and `get_scenario`, the raw BPMN of a process
 * (#632): `get_process_bpmn` and `put_process_bpmn`, and renaming and deleting processes and
 * scenarios (#634): `rename_process`, `delete_process`, `rename_scenario` and `delete_scenario`, and
 * the catalog (#672): `list_catalog`, `get_catalog_object`, `create_catalog_object`,
 * `update_catalog_object`, `delete_catalog_object`, `find_usages` and `adopt_reference`, `assess_risk` (#772), and catalog
 * sheets (#823): `export_catalog_sheet` and `import_catalog_sheet`, and the read-only risk views (#777):
 * `get_risk_heatmap`, `get_risk_control_matrix` and `get_process_risks`, and the read-only insights
 * (#927): `get_process_card`, `get_object_card` and `get_repository_summary`, and the KPIs (#965):
 * `get_kpi_status`, `list_kpi_measurements`, `record_kpi_measurements` and `delete_kpi_measurements`,
 * and their sheet (#966): `export_kpi_sheet` and `import_kpi_sheet`, and the quality records, which
 * are only read: `list_quality_records`, `get_quality_record` (#1297) and `export_quality_records` (#1298).
 * Thin layers over
 * `@lila-modeler/engine/project-fs`, like `lila process annotate|raci` and
 * `lila scenario import|template`; registered by `createServer` (`server.ts`).
 *
 * As in the rest of the server, the schemas stay loose where a tighter one would make the SDK
 * answer in English only (a RACI type, a scenario that is not an object): the engine refuses those
 * in the caller's language, with nothing written.
 */
import { agentToolMessages, messages, type Locale } from '@lila-modeler/engine/messages';
import {
  annotateLilaElement,
  createLilaProject,
  defineLilaAttribute,
  deleteLilaProcess,
  deleteLilaScenario,
  importLilaScenarioSheet,
  isLilaPath,
  lilaProjectInventory,
  lilaRaciMatrix,
  lilaProcessRisks,
  lilaRiskHeatmap,
  lilaRiskMatrix,
  lilaScenarioTemplate,
  lilaScenarioView,
  putLilaProcessBpmn,
  readLilaProcessBpmn,
  renameLilaProcess,
  renameLilaScenario,
  writeExportFile,
  adoptLilaReference,
  deleteLilaKpiMeasurements,
  exportLilaKpiSheet,
  importLilaKpiSheet,
  lilaKpiMeasurements,
  lilaKpiStatus,
  recordLilaKpiMeasurements,
  assessLilaRisk,
  CATALOG_FIELDS,
  catalogTypesWithField,
  createLilaCatalogObject,
  deleteLilaCatalogObject,
  exportLilaCatalogSheet,
  importLilaCatalogSheet,
  lilaCatalogList,
  lilaCatalogListJson,
  lilaCatalogObject,
  lilaCatalogObjectJson,
  lilaObjectCard,
  lilaProcessCard,
  lilaProcessSipoc,
  lilaImpactReport,
  lilaRepositorySummary,
  lilaMapList,
  lilaMapShow,
  lilaMapSvg,
  lilaQualityExport,
  lilaQualityList,
  lilaQualityShow,
  lilaUsages,
  updateLilaCatalogObject,
  type CatalogFieldSpec,
} from '@lila-modeler/engine/project-fs';
import { CATALOG_TYPES, type RecordType } from '@lila-modeler/engine/project';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { fits } from './answer-size.js';

/** An answer that is already JSON. */
function jsonResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: false };
}

function textResult(payload: unknown): CallToolResult {
  return jsonResult(JSON.stringify(payload, null, 2));
}

function failure(tool: string, error: unknown): CallToolResult {
  return { content: [{ type: 'text', text: `${tool}: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
}

/** What an insights view could not read (scenarios, runs) goes in a second text, after the JSON. */
type InsightProblems = readonly { readonly file: string; readonly message: string }[];

/** Rows per section of one `get_repository_summary` answer. */
const SUMMARY_PAGE = 500;
const SUMMARY_SECTIONS = [
  'activitiesWithoutResponsible',
  'unresolvedReferences',
  'unresolvedCalls',
  'unresolvedPoolLinks',
  'unresolvedMapTargets',
  'unusedObjects',
  'risksWithoutControl',
  'elementsWithUncontrolledRisk',
  'risksWithoutAssessment',
] as const;

function insightResult(payload: unknown, problems: InsightProblems): CallToolResult {
  const content = [JSON.stringify(payload, null, 2), ...(problems.length === 0 ? [] : [JSON.stringify({ problems })])].map(
    (text) => ({ type: 'text' as const, text }),
  );
  return { content, isError: false };
}

/**
 * The summary with each checked section's `total` and at most `SUMMARY_PAGE` rows of it, from
 * `offset` in the one `section` asked for. A page too big for the wire is halved, so `total` still
 * says how many rows are left to ask for.
 */
function summaryPage(
  summary: Awaited<ReturnType<typeof lilaRepositorySummary>>['summary'],
  problems: InsightProblems,
  section: (typeof SUMMARY_SECTIONS)[number] | undefined,
  offset: number,
): CallToolResult {
  for (let limit = SUMMARY_PAGE; ; limit >>= 1) {
    const sections = (section === undefined ? SUMMARY_SECTIONS : [section]).map((name) => {
      const of = summary[name];
      return [name, of.checked ? { ...of, total: of.rows.length, rows: of.rows.slice(offset, offset + limit) } : of];
    });
    const result = insightResult({ unreadable: summary.unreadable, ...Object.fromEntries(sections) }, problems);
    // Not even one row fits: the bound on every answer refuses it (`answer-size.ts`).
    if (limit <= 1 || fits(result)) return result;
  }
}

/** Rows per list of one `get_impact_report` answer. */
const IMPACT_PAGE = 500;
const IMPACT_SECTIONS = ['objects', 'elements', 'processes', 'maps', 'cycles', 'unreadable'] as const;
/** The members of a row that can make it too large by itself; the rest says which row it is. */
const IMPACT_BULK: ReadonlySet<string> = new Set(['through', 'calls', 'message']);

interface ImpactList {
  total: number;
  rows: readonly object[];
  /** The `offset` of the next page; absent after the last row. */
  nextOffset?: number;
  /** The row at `offset` alone is over the size limit: what says which it is, without its bulk. */
  tooLarge?: { offset: number; bytes: number; row?: object };
}

/**
 * The report with each list's `total` and at most `IMPACT_PAGE` rows of it, from `offset` in the one
 * `section` asked for. A page too big for the wire is halved; when one row per list is still too big,
 * the largest lists come empty, and a row too big by itself is said to be and stepped over.
 */
function impactPage(
  report: Awaited<ReturnType<typeof lilaImpactReport>>['report'],
  problems: InsightProblems,
  section: (typeof IMPACT_SECTIONS)[number] | undefined,
  offset: number,
): CallToolResult {
  const names = section === undefined ? IMPACT_SECTIONS : [section];
  const { subject, processesRead, unreadable, unresolvedCalls, ambiguousCalls } = report;
  const header = { subject, partial: unreadable.length > 0, processesRead, unresolvedCalls, ambiguousCalls };
  const pageOf = (name: (typeof IMPACT_SECTIONS)[number], limit: number): ImpactList => {
    const all: readonly object[] = report[name];
    const rows = all.slice(offset, offset + limit);
    const next = offset + rows.length;
    return { total: all.length, rows, ...(next < all.length ? { nextOffset: next } : {}) };
  };
  const answer = (lists: ReadonlyMap<string, ImpactList>): CallToolResult => insightResult({ ...header, ...Object.fromEntries(lists) }, problems);

  for (let limit = IMPACT_PAGE; limit >= 1; limit >>= 1) {
    const result = answer(new Map(names.map((name) => [name, pageOf(name, limit)])));
    if (fits(result)) return result;
  }
  const lists = new Map(names.map((name) => [name, pageOf(name, 1)]));
  const size = (name: (typeof IMPACT_SECTIONS)[number]): number => Buffer.byteLength(JSON.stringify(lists.get(name)!.rows));
  for (const name of [...names].sort((a, b) => size(b) - size(a))) {
    const { total, rows } = lists.get(name)!;
    // Asked for alone, this row can never come; among the others, `section` may still bring it.
    const alone = section !== undefined;
    const bytes = size(name);
    const next = offset + (alone ? rows.length : 0);
    const list: ImpactList = { total, rows: [], ...(next < total ? { nextOffset: next } : {}) };
    if (alone && rows.length > 0) {
      const brief = Object.fromEntries(Object.entries(rows[0]!).filter(([key]) => !IMPACT_BULK.has(key)));
      list.tooLarge = { offset, bytes, row: brief };
      lists.set(name, list);
      // Its own name may be what is too large.
      if (!fits(answer(lists))) list.tooLarge = { offset, bytes };
    } else lists.set(name, list);
    const result = answer(lists);
    if (fits(result)) return result;
  }
  // Not even the header fits: the bound on every answer refuses it (`answer-size.ts`).
  return answer(lists);
}

/** Rows per list of one `list_maps` or `get_map` answer. */
const MAP_PAGE = 500;
const MAP_SECTIONS = ['nodes', 'links', 'relations', 'warnings'] as const;

/**
 * `answer` with each list in `names` as `{ total, rows }`, at most `MAP_PAGE` rows from `offset`
 * (RM-07 § 14). As `summaryPage`, a page too big for the wire is halved.
 */
function mapPage(answer: object, names: readonly string[], offset: number): CallToolResult {
  for (let limit = MAP_PAGE; ; limit >>= 1) {
    const lists = names.map((name) => {
      const all = (answer as Record<string, readonly unknown[]>)[name]!;
      return [name, { total: all.length, rows: all.slice(offset, offset + limit) }];
    });
    const result = textResult({ ...answer, ...Object.fromEntries(lists) });
    // Not even one row fits: the bound on every answer refuses it (`answer-size.ts`).
    if (limit <= 1 || fits(result)) return result;
  }
}

/** Rows of one `list_quality_records` answer, unless `limit`, and the most (RM-10 § 7.4). */
const QUALITY_PAGE = 100;
const QUALITY_PAGE_MAX = 500;
/** The references of one quality answer, and the `linked` rows of a record (§ 7.5). */
const QUALITY_REFERENCES = 1000;
const QUALITY_LINKED = 100;
/** Said by the three quality tools (§ 11). */
const QUALITY_TEXTS =
  '`name`, `description` and `cause` are free text, answered as written whatever `persons` says, and reach your ' +
  'model provider. A state is what somebody wrote down: it proves nothing. ' +
  // The note of § 3.3.
  'They are notes of your own work. They do not show that a standard is met.';

/** Registers the tools on `server`; `localeOf` turns a call's `locale` into the one to answer in. */
export function registerAgentTools(
  server: McpServer,
  localeOf: (locale: Locale | undefined) => Locale,
): void {
  const localeSchema = z
    .enum(['en', 'es'])
    .optional()
    .describe('Language of the texts this call returns. Defaults to the server locale (LILA_LANG).');
  const projectSchema = z.string().describe('Path to the .lila, relative to the cwd of the server process.');
  const processSchema = z
    .string()
    .optional()
    .describe('Slug of the process when the .lila holds several; implicit when it holds one.');
  const dryRunSchema = z.boolean().optional().describe('Report what would change and write nothing.');
  const allowUnsimulatableSchema = z
    .boolean()
    .optional()
    .describe('Save a model with validation errors as a diagram that does not simulate; the errors come back in `notes`. Default false: refused.');

  const partiesSchema = z
    .array(
      z.object({
        type: z.string().describe('role or unit.'),
        ref: z.string().describe('Id of the catalog object.'),
      }),
    )
    .optional();
  const objectsSchema = z
    .array(
      z.object({
        type: z.string().describe('product or data-entity.'),
        ref: z.string().describe('Id of the catalog object.'),
      }),
    )
    .optional();

  server.registerTool(
    'annotate_element',
    {
      title: 'Annotate element',
      description:
        'Writes the description, RACI responsibilities, catalog references and extended attribute ' +
        'values of one element (task, event, gateway, flow, lane, pool, the process…) of a process ' +
        'of a .lila, by its BPMN id, and saves the project atomically. `documentation` replaces ' +
        'the description ("" removes it); `responsibilities` replaces the whole RACI list ([] ' +
        'clears it); each kind in `refs` replaces that kind; `attributes` are merged by attribute ' +
        'id or name ("" removes a value) and checked against the project\'s attribute definitions. ' +
        'Writes where the app reads: a pool\'s description goes to the process it references ' +
        '(`documentationOn`), and the RACI and references of a process inside a pool belong to ' +
        'the pool (annotating them on the process is refused). `suppliers` and `customers` replace ' +
        'that list of the process ([] clears it): name the process or its pool, and entries written ' +
        'by hand on the pool are removed from it (`removedFromPools` says how many). Returns `before` and `after` as the ' +
        'app shows the element; `dryRun` writes nothing. Like `lila process annotate`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        elementId: z.string().describe('The BPMN id of the element.'),
        documentation: z.string().optional().describe('The element\'s description; "" removes it.'),
        responsibilities: z
          .array(
            z.object({
              type: z.string().describe('R, A, C or I.'),
              roleRef: z.string().describe('The role, e.g. "cashier".'),
            }),
          )
          .optional()
          .describe('The whole RACI list of the element; [] clears it.'),
        refs: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe('By kind (systemRef, documentRef, riskRef, controlRef, kpiRef, input, output): the ids it references.'),
        attributes: z
          .record(z.string(), z.string())
          .optional()
          .describe('Extended attribute values by attribute id or name; "" removes one.'),
        suppliers: partiesSchema.describe('The whole list of who provides what the process needs; [] clears it.'),
        customers: partiesSchema.describe('The whole list of who receives what the process produces; [] clears it.'),
        uses: objectsSchema.describe('The whole list of products and data entities the element uses; [] clears it.'),
        makes: objectsSchema.describe('The whole list of products and data entities the element makes; [] clears it.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, process, elementId, documentation, responsibilities, refs, attributes, suppliers, customers, uses, makes, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await annotateLilaElement({
            file: project, process, elementId, documentation, responsibilities, refs, attributes, suppliers, customers, uses, makes, dryRun, locale: localeOf(locale),
          }),
        );
      } catch (error) {
        return failure('annotate_element', error);
      }
    },
  );

  server.registerTool(
    'define_attribute',
    {
      title: 'Define attribute',
      description:
        'Defines, changes or removes one extended attribute of a process of a .lila (#633), what ' +
        '`annotate_element` then fills in on elements, with the rules of the app\'s attribute ' +
        'dialog: a name unique per element type, a `list` with at least one option, a `default` ' +
        'that fits. Pass the whole definition every time (`name`, `type`, `appliesTo`, and ' +
        '`options`/`default` when it has them): it updates the one with that `id`, else the one ' +
        'with that name (any case) and `appliesTo`, else creates one with a deterministic id ' +
        '(`Attr_<name>`), so calling it again changes nothing. A rename keeps the values; ' +
        '`remove: true` removes the definition and its values, and retyping, changing ' +
        '`appliesTo` or taking options away removes the values that no longer fit: ' +
        '`removedValues` lists them, a dry run too. Returns `before`, `after` and every ' +
        '`definition` of the process; `get_project` lists them too. Like ' +
        '`lila process attribute define`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        id: z.string().optional().describe('The definition to change or remove. Leave it out to find it by name and appliesTo, or to create one.'),
        name: z.string().optional().describe('Its name, as people read it ("SLA (h)"). Required unless removing by id.'),
        type: z.string().optional().describe('text, number, list or date. Required unless removing.'),
        appliesTo: z
          .string()
          .optional()
          .describe('The element type it applies to: task, gateway, event, subProcess, lane (pools and lanes) or process. Required unless removing by id.'),
        options: z.array(z.string()).optional().describe('The options of a list (only a list takes them).'),
        default: z.string().optional().describe('What an element without its own value shows; it has to fit the type.'),
        remove: z.boolean().optional().describe('Remove the definition and every value it has.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, process, id, name, type, appliesTo, options, default: fallback, remove, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await defineLilaAttribute({
            file: project, process, id, name, type, appliesTo, options, default: fallback, remove, dryRun, locale: localeOf(locale),
          }),
        );
      } catch (error) {
        return failure('define_attribute', error);
      }
    },
  );

  server.registerTool(
    'get_raci_matrix',
    {
      title: 'Get RACI matrix',
      description:
        'The RACI matrix of a process of a .lila: `roles` (every roleRef, in order of appearance) ' +
        'and `rows`, one per element with responsibilities, in the order of the process document ' +
        '(id, name, lane, the raw `responsibilities` and `cells`: role -> "R", "A, C"…), and ' +
        '`roleNames`: role id -> the name of the catalog role it resolves to (ids that match no ' +
        'role are left out; the ids stay the keys). Like `lila process raci --json`.',
      inputSchema: z.object({ project: projectSchema, process: processSchema, locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await lilaRaciMatrix({ file: project, process, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_raci_matrix', error);
      }
    },
  );

  server.registerTool(
    'get_risk_heatmap',
    {
      title: 'Get risk heatmap',
      description:
        'Read-only. The risk heatmap of a .lila for one scale and basis (RM-03 § 6.5): `scale`, ' +
        '`basis`, `cells[likelihood - 1][impact - 1]` with `score`, `band` and `risks`, and the lists ' +
        '`notAssessed`, `notPlaceable` and `unresolvedScale` (missing is not zero); `names` maps ids ' +
        'to catalog names. `scale` is implicit when the catalog has one (several are an error that ' +
        'names them; with none, `scale` is null and there are no cells). `basis` is inherent ' +
        '(default) or residual. Like `lila risk heatmap --json`.',
      inputSchema: z.object({
        project: projectSchema,
        scale: z.string().optional().describe('Id of a risk-scale of the catalog.'),
        basis: z.string().optional().describe('inherent (default) or residual.'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, scale, basis, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await lilaRiskHeatmap({ file: project, scale, basis, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_risk_heatmap', error);
      }
    },
  );

  server.registerTool(
    'get_risk_control_matrix',
    {
      title: 'Get risk-control matrix',
      description:
        'Read-only. Which risk lists which control in a .lila: `risks`, `controls`, `cells[r][c]`, ' +
        '`unresolved`, `risksWithoutControls`, `controlsWithoutRisks`, and `coverage` (per process, ' +
        'the elements with a risk and no control on that element); `names` maps ids to catalog ' +
        'names. With `truncated: true` the matrix was too large and `cells` is empty: it does not ' +
        'mean there are no links (see `note`; the lists are complete). Like `lila risk matrix --json`.',
      inputSchema: z.object({ project: projectSchema, locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await lilaRiskMatrix({ file: project, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_risk_control_matrix', error);
      }
    },
  );

  server.registerTool(
    'get_process_risks',
    {
      title: 'Get process risks',
      description:
        'Read-only. With `process` (a slug), its risks and controls: `processLevel` and `elements` ' +
        '(each ref has `id`, `name`, `resolved`). Without it, every risk of the catalog as `columns` ' +
        'and `rows` (the register summary: id, name, owner, controls, inherent, residual, assessed ' +
        'on, processes; texts in `locale`). `names` maps ids to catalog names. Like ' +
        '`lila risk register --json`.',
      inputSchema: z.object({ project: projectSchema, process: z.string().optional().describe('Slug of a process; without it, every risk.'), locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await lilaProcessRisks({ file: project, process, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_process_risks', error);
      }
    },
  );

  const personsSchema = z
    .boolean()
    .optional()
    .describe(
      'Default false: no person\'s name or id. true adds them: they are personal data that your model provider receives (CATALOG_TYPES § 4.3).',
    );

  const kpiSchema = z.string().describe('The id of the KPI.');
  // Loose values: the engine refuses them in the caller's language, naming the row and the field.
  const loose = z.unknown().optional();
  const placeShape = { process: z.string().optional().describe('Slug of the process measured; left out: the KPI as a whole.'), element: loose };

  server.registerTool(
    'get_kpi_status',
    {
      title: 'Get KPI status',
      description:
        'Read-only. What every KPI of a .lila is worth on a day: `readings` with `value` (`{ value, unit, date, ' +
        'source, origin, run? }`, or null, never 0), `status` (met, near, missed, or null), `reason` (why there is ' +
        'no value or status: unreadable, no-measurement, conflict, no-metric, not-linked, process-unreadable, ' +
        'wrong-level, no-scenario, scenario-not-chosen, no-run, not-in-run, no-cost, not-entered, no-observation, ' +
        'unit-mismatch, other-unit, no-target, no-direction, no-tolerance) and `old`. Also `today` (the day used), ' +
        '`unreadable` processes and `problems` of files. `origin` reaches your model provider. Like `lila kpi status --json`.',
      inputSchema: z.strictObject({
        project: projectSchema,
        process: processSchema,
        today: z.string().optional().describe('YYYY-MM-DD; default the local date of the server.'),
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, today, persons, locale }): Promise<CallToolResult> => {
      try {
        const status = await lilaKpiStatus({ file: project, process, today, persons, locale: localeOf(locale) });
        return insightResult(status, []);
      } catch (error) {
        return failure('get_kpi_status', error);
      }
    },
  );

  server.registerTool(
    'list_kpi_measurements',
    {
      title: 'List KPI measurements',
      description:
        'Read-only. The measurements of one KPI, newest first: 200 unless `limit` says otherwise, with `total`. ' +
        '`unresolved` marks a process that is not in the repository. `origin` reaches your model provider.',
      inputSchema: z.strictObject({
        project: projectSchema,
        kpi: kpiSchema,
        limit: z.number().int().positive().optional(),
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, kpi, limit, persons, locale }): Promise<CallToolResult> => {
      try {
        const list = await lilaKpiMeasurements({ file: project, kpi, limit: limit ?? 200, persons, locale: localeOf(locale) });
        return insightResult(list, []);
      } catch (error) {
        return failure('list_kpi_measurements', error);
      }
    },
  );

  server.registerTool(
    'record_kpi_measurements',
    {
      title: 'Record KPI measurements',
      description:
        'Writes measurements of one KPI and saves the .lila atomically, all rows or none. One value per place and ' +
        'date: a different one is refused (E-MEDICION, `exists`) unless `replace`. A row left without `unit` or ' +
        '`source` takes the KPI\'s. `origin` is free text that travels with the file: no person names.',
      inputSchema: z.strictObject({
        project: projectSchema,
        kpi: kpiSchema,
        measurements: z.array(z.strictObject({ ...placeShape, date: loose, value: loose, unit: loose, source: loose, origin: loose })),
        replace: z.boolean().optional(),
        dryRun: dryRunSchema,
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, kpi, measurements, replace, dryRun, persons, locale }): Promise<CallToolResult> => {
      try {
        const rows = measurements as unknown as Parameters<typeof recordLilaKpiMeasurements>[0]['rows'];
        return textResult(await recordLilaKpiMeasurements({ file: project, kpi, rows, replace, dryRun, persons, locale: localeOf(locale) }));
      } catch (error) {
        return failure('record_kpi_measurements', error);
      }
    },
  );

  server.registerTool(
    'delete_kpi_measurements',
    {
      title: 'Delete KPI measurements',
      description:
        'Deletes the measurements named by date and place, all or none, and saves the .lila atomically. A missing ' +
        'one is refused (E-MEDICION, `not-found`). `process` may be the id of a process that is gone.',
      inputSchema: z.strictObject({
        project: projectSchema,
        kpi: kpiSchema,
        measurements: z.array(z.strictObject({ ...placeShape, date: loose })),
        dryRun: dryRunSchema,
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, kpi, measurements, dryRun, persons, locale }): Promise<CallToolResult> => {
      try {
        const keys = measurements as unknown as Parameters<typeof deleteLilaKpiMeasurements>[0]['keys'];
        return textResult(await deleteLilaKpiMeasurements({ file: project, kpi, keys, dryRun, persons, locale: localeOf(locale) }));
      } catch (error) {
        return failure('delete_kpi_measurements', error);
      }
    },
  );

  server.registerTool(
    'export_kpi_sheet',
    {
      title: 'Export KPI sheet',
      description:
        'Writes every KPI measurement of a .lila as one sheet, `kpi-observation` (.xlsx, or the same table ' +
        'as .csv), with blank rows to fill in where there is no measurement yet. Hand it to a person, then ' +
        '`import_kpi_sheet`. Never overwrites an existing file unless `overwrite`, and never the .lila ' +
        'itself. Returns `{ file, project, format, rows, report, unreadable, leftOut }`: `report` has ' +
        '`lossy` cells and `tooLong` cells (their rows are left out), `leftOut` the KPIs that have no row ' +
        'because their measurement file could not be read, with why. The sheet holds names, ids and `origin` as ' +
        'stored. Like `lila kpi export`.',
      inputSchema: z.strictObject({
        project: projectSchema,
        format: z.enum(['xlsx', 'csv']).describe('xlsx: a workbook; csv: the same table as CSV.'),
        saveTo: z.string().describe('Path of the .xlsx or .csv to write.'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        persons: personsSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, format, saveTo, overwrite, persons, locale }): Promise<CallToolResult> => {
      const language = localeOf(locale);
      try {
        const { data, file: source, ...sheet } = await exportLilaKpiSheet({ file: project, format, persons, locale: language });
        const file = writeExportFile(saveTo, data, { overwrite, source, locale: language });
        return textResult({ file, project: source, ...sheet });
      } catch (error) {
        return failure('export_kpi_sheet', error);
      }
    },
  );

  server.registerTool(
    'import_kpi_sheet',
    {
      title: 'Import KPI sheet',
      description:
        'Applies a KPI measurement sheet (.xlsx or .csv, as `export_kpi_sheet` writes it) to a .lila. Call ' +
        'it with `dryRun: true` first and show the result: `counts`, `added`, `replaced` (each with every ' +
        'stored value it discards), `refused` (each with `row`, `column`, `reason`, `message`), ' +
        '`ignoredColumns` and `warnings`. Without `replace` a row with another value than the stored one is ' +
        'refused (`exists`). Without `dryRun` the accepted rows are written as one change, atomically; ' +
        'refused rows do not stop the others (read `refused`). Nothing is written when nothing changes. ' +
        '`origin` reaches your model provider. Like `lila kpi import`.',
      inputSchema: z.strictObject({
        project: projectSchema,
        sheet: z.string().describe('Path to the .xlsx or .csv, relative to the cwd of the server process.'),
        replace: z.boolean().optional().describe('Replace stored values that differ, for the whole import. Default false.'),
        dryRun: dryRunSchema,
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, sheet, replace, dryRun, persons, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await importLilaKpiSheet({ file: project, sheet, replace, dryRun, persons, locale: localeOf(locale) }));
      } catch (error) {
        return failure('import_kpi_sheet', error);
      }
    },
  );

  server.registerTool(
    'get_process_card',
    {
      title: 'Get process card',
      description:
        'Read-only. What one process of a .lila involves: `roles` (with RACI letters), `systems`, ' +
        '`documents`, `inputs`, `outputs`, `risks` and `controls` (each with the elements that use ' +
        'it; `resolved: false` points at no catalog object), `calls`, `calledBy` and `lastRun` (the ' +
        'last saved run, or null; a figure with no data is absent, not 0). With `unreadable` the ' +
        'model could not be read and the lists are absent. `uses` and `makes` (products and data ' +
        'entities, each with its `type`) are there only when they have an entry. Like ' +
        '`lila insights process --json`.',
      inputSchema: z.object({ project: projectSchema, process: processSchema, persons: personsSchema, locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, persons, locale }): Promise<CallToolResult> => {
      try {
        const { card, problems } = await lilaProcessCard({ file: project, process, persons, locale: localeOf(locale) });
        return insightResult(card, problems);
      } catch (error) {
        return failure('get_process_card', error);
      }
    },
  );

  server.registerTool(
    'get_object_card',
    {
      title: 'Get object card',
      description:
        'Read-only. One role, unit, system, document, risk, control, product or data entity of a ' +
        '.lila: the `object`, its `references`, where it is used (`processUses`, `objectUses` and, when a map shows it, ' +
        '`mapUses` with the node and its `group`), `unreadable` processes (it ' +
        'may be used there) and, for a role, `holders` (`positions` and `personCount`; `persons` ' +
        'only with `persons: true`) and `poolLinks`; for a risk, `inherent`, `residual` and ' +
        '`controls`. A `relatesTo` row of `references` or `objectUses` has the words of the ' +
        'relation in `labels`. `type` is needed when objects of several types have the id. Like ' +
        '`lila insights object --json`.',
      inputSchema: z.object({
        project: projectSchema,
        id: z.string().describe('Id of the catalog object.'),
        type: z.string().optional().describe('role, unit, system, document, risk, control, product or data-entity.'),
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, id, type, persons, locale }): Promise<CallToolResult> => {
      try {
        const { card, problems } = await lilaObjectCard({ file: project, id, type, persons, locale: localeOf(locale) });
        return insightResult(card, problems);
      } catch (error) {
        return failure('get_object_card', error);
      }
    },
  );

  server.registerTool(
    'get_repository_summary',
    {
      title: 'Get repository summary',
      description:
        'Read-only. What is missing in a .lila, in nine sections (' +
        SUMMARY_SECTIONS.join(', ') +
        '), and the `unreadable` processes. A checked section has `examined`, `total` (its rows) ' +
        `and at most ${SUMMARY_PAGE} \`rows\`; fewer than \`total - offset\` came when the page would be ` +
        'too large. Page with `section` + `offset`. `checked: false` (with `reason`) is not "no ' +
        'gaps", and `partial: true` means some process could not be read. A map target that is ' +
        'a missing object has `missingObject`; an unused object that maps show has `onMaps`. Like ' +
        '`lila insights summary --json`, which has no `total` and every row.',
      inputSchema: z.object({
        project: projectSchema,
        section: z.enum(SUMMARY_SECTIONS).optional().describe('Return only this section.'),
        offset: z.number().int().min(0).optional().describe('First row of `section` to return (default 0).'),
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, section, offset, persons, locale }): Promise<CallToolResult> => {
      try {
        if (offset !== undefined && section === undefined) throw new Error(agentToolMessages(localeOf(locale)).insightOffsetNeedsSection());
        const { summary, problems } = await lilaRepositorySummary({ file: project, persons, locale: localeOf(locale) });
        return summaryPage(summary, problems, section, offset ?? 0);
      } catch (error) {
        return failure('get_repository_summary', error);
      }
    },
  );

  server.registerTool(
    'get_process_sipoc',
    {
      title: 'Get process SIPOC',
      description:
        'Read-only. The SIPOC table of one process of a .lila: one of `tables` per bpmn:process, with ' +
        '`suppliers`, `inputs`, `tasks` (in reading order), `outputs`, `customers` and `dataObjects` ' +
        '(how many are drawn and not listed). The columns are not related by row. `inputs` also has ' +
        'the products and data entities the process uses, `outputs` those it makes, with a `type` ' +
        '(a document has none). `outside` counts ' +
        'references on no process, `checked: false` means ids were not looked up, and `unreadable` ' +
        '(instead of `tables`) says why the model cannot be read. `external` on a supplier or customer ' +
        'is the id of the unit marked external. Like `lila insights sipoc --json`.',
      inputSchema: z.object({
        project: projectSchema,
        process: z.string().optional().describe('Id or slug of the process (the id wins); implicit when the .lila holds one.'),
        persons: personsSchema,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, persons, locale }): Promise<CallToolResult> => {
      try {
        const { sipoc, problems } = await lilaProcessSipoc({ file: project, process, persons, locale: localeOf(locale) });
        return insightResult(sipoc, problems);
      } catch (error) {
        return failure('get_process_sipoc', error);
      }
    },
  );

  server.registerTool(
    'get_impact_report',
    {
      title: 'Get impact report',
      description:
        'Read-only. "If this changes, what does it reach?" for one catalog object (not a person or a ' +
        'position) or one process (`type: "process"`, by id or slug; the id wins) of a .lila. Unlike ' +
        '`find_usages` (one step, ids only) and `get_object_card` (what the object is and where it ' +
        'is used, one step), it follows every step: units to their units and roles, documents to ' +
        'controls, controls to risks, systems to the systems that depend on them, products to the products that contain ' +
        'them, objects to elements ' +
        'and processes to their callers. `maps` lists the nodes that show a reached process (`process`) ' +
        'or the subject or a followed object (`object`). ' +
        'Answers `subject`, `partial`, `processesRead`, `unresolvedCalls`, `ambiguousCalls` and the lists ' +
        IMPACT_SECTIONS.join(', ') +
        `, each \`{ total, rows }\` with at most ${IMPACT_PAGE} rows (\`distance\` 1 is direct) and ` +
        '`nextOffset` while rows remain: ask for them with `section` + `offset`. Fewer rows come when ' +
        'the page would be too large; `tooLarge` names a row that cannot be sent. `partial: true` means ' +
        'the processes in `unreadable` may use the subject too. `type` is needed when the id belongs to ' +
        'objects of several types. No person is ever named. Like `lila insights impact --json`.',
      inputSchema: z.object({
        project: projectSchema,
        id: z.string().describe('Id of the catalog object, or id or slug of the process.'),
        type: z.string().optional().describe('A catalog type, or process.'),
        section: z.enum(IMPACT_SECTIONS).optional().describe('Return only this list.'),
        offset: z.number().int().min(0).optional().describe('First row of `section` to return (default 0).'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, id, type, section, offset, locale }): Promise<CallToolResult> => {
      try {
        if (offset !== undefined && section === undefined) throw new Error(agentToolMessages(localeOf(locale)).insightOffsetNeedsSection());
        const { report, problems } = await lilaImpactReport({ file: project, id, type, locale: localeOf(locale) });
        return impactPage(report, problems, section, offset ?? 0);
      } catch (error) {
        return failure('get_impact_report', error);
      }
    },
  );

  const qualityPersons = z
    .boolean()
    .optional()
    .describe(
      'Default false: the id of a person written where something else is expected reads as "a person (name left ' +
        'out)". true prints it: personal data that your model provider receives.',
    );
  const qualityToday = z.string().optional().describe('YYYY-MM-DD, the day `overdue` is read on; default the local date of the server.');
  const filter = z.string().optional();

  server.registerTool(
    'list_quality_records',
    {
      title: 'List quality records',
      description:
        'Read-only. The quality records of a .lila (audits, findings and actions): `file`, `enabled`, `today`, ' +
        '`counts` of the whole repository, `total` after the filters, `records` (pending first, by due date) and ' +
        `\`unreadable\` files. ${QUALITY_PAGE} rows from \`offset\` unless \`limit\`, ${QUALITY_PAGE_MAX} at most, with at most ` +
        `${QUALITY_REFERENCES} references; \`<member>NotListed\` counts the rest. While the records are turned off: numbers ` +
        `and no content. ${QUALITY_TEXTS} Like \`lila quality list --json\`, which gives every row.`,
      inputSchema: z.strictObject({
        project: projectSchema,
        type: filter.describe('quality-audit, quality-finding or quality-action.'),
        kind: filter.describe('The kind of a finding or of an action.'),
        state: filter.describe('A state; `pending` is the pending state of each type.'),
        overdue: z.boolean().optional().describe('Only the overdue ones.'),
        process: filter.describe('What concerns this process: its slug, or the id of one that is gone.'),
        element: filter.describe('With `process`: what concerns this element.'),
        version: filter.describe('With `process`: what concerns this version.'),
        object: filter.describe('`<type>/<id>`: what concerns a risk or control, a role owns, or a document is evidence of.'),
        audit: filter.describe('Id of an audit: it, its findings and their actions.'),
        finding: filter.describe('Id of a finding: it and its actions.'),
        today: qualityToday,
        persons: qualityPersons,
        offset: z.number().int().min(0).optional().describe('First row to return (default 0).'),
        limit: z.number().int().positive().optional().describe(`Rows to return (default ${QUALITY_PAGE}; over ${QUALITY_PAGE_MAX} is ${QUALITY_PAGE_MAX}).`),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, type, limit, offset, locale, ...rest }): Promise<CallToolResult> => {
      try {
        return textResult(
          await lilaQualityList({
            ...rest,
            file: project,
            type: type as RecordType | undefined,
            offset,
            limit: Math.min(limit ?? QUALITY_PAGE, QUALITY_PAGE_MAX),
            references: QUALITY_REFERENCES,
            locale: localeOf(locale),
          }),
        );
      } catch (error) {
        return failure('list_quality_records', error);
      }
    },
  );

  server.registerTool(
    'get_quality_record',
    {
      title: 'Get quality record',
      description:
        'Read-only. One audit, finding or action of a .lila: `file`, `today`, `record` (its row plus `description`, ' +
        '`cause` and, for an action, `through`: what it concerns by its findings) and `linked`: the findings of an ' +
        `audit or the actions of a finding, ${QUALITY_LINKED} at most with \`linkedNotListed\`. Refused while the records ` +
        `are turned off. ${QUALITY_TEXTS} Like \`lila quality show --json\`.`,
      inputSchema: z.strictObject({
        project: projectSchema,
        id: z.string().describe('Id of the record, or `<type>/<id>` when records of several types have it.'),
        today: qualityToday,
        persons: qualityPersons,
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, id, today, persons, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await lilaQualityShow({
            file: project,
            record: id,
            today,
            persons,
            references: QUALITY_REFERENCES,
            linked: QUALITY_LINKED,
            locale: localeOf(locale),
          }),
        );
      } catch (error) {
        return failure('get_quality_record', error);
      }
    },
  );

  server.registerTool(
    'export_quality_records',
    {
      title: 'Export quality records',
      description:
        'Writes every quality record of a .lila as a workbook (export only; nothing imports it): sheets `summary`, ' +
        '`quality-audit`, `quality-finding`, `quality-action` and, with a file that could not be read, `unreadable`. ' +
        'Never overwrites an existing file unless `overwrite`, and never the .lila itself. Returns `{ file, project, ' +
        'today, rows, leftOut, unreadable }`: `rows` records written, `leftOut` those with a cell over 32,767 ' +
        'characters (no row; 100 at most, then `leftOutNotListed`), `unreadable` how many record files were excluded. ' +
        'Only when a cell lost characters a workbook cannot hold, also `lossy`: `[{ type, id, column }]` (100 at ' +
        'most, then `lossyNotListed`). A workbook of more than 50,000,000 characters is refused. ' +
        `Refused while the records are turned off. ${QUALITY_TEXTS} Like \`lila quality export\`.`,
      inputSchema: z.strictObject({
        project: projectSchema,
        saveTo: z.string().describe('Path of the .xlsx to write.'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        today: qualityToday,
        persons: qualityPersons,
        locale: localeSchema,
      }),
    },
    async ({ project, saveTo, overwrite, today, persons, locale }): Promise<CallToolResult> => {
      const language = localeOf(locale);
      try {
        const { data, file: source, ...answer } = await lilaQualityExport({ file: project, today, persons, locale: language });
        const file = writeExportFile(saveTo, data, { overwrite, source, locale: language });
        return textResult({ file, project: source, ...answer });
      } catch (error) {
        return failure('export_quality_records', error);
      }
    },
  );

  const mapProjectSchema = z.string().describe('Path of a .lila, of a project folder or of its lila-project.json.');
  const mapSchema = z.string().describe('Id of the map (`list_maps` gives it). A map is never found by its name.');

  server.registerTool(
    'list_maps',
    {
      title: 'List maps',
      description:
        'Read-only. The maps of a .lila or project folder: `file`, `maps` and `problems` (the map ' +
        `files that were not loaded). \`maps\` is \`{ total, rows }\` with at most ${MAP_PAGE} rows, ` +
        'by name then id (page with `offset`), each with `id`, `name`, `kind` (absent for a process ' +
        'map), `description`, `revision` and the numbers of `nodes`, `links` and `warnings`. Like ' +
        '`lila map list --json`, which has no `total` and every row.',
      inputSchema: z.object({
        project: mapProjectSchema,
        offset: z.number().int().min(0).optional().describe('First map to return (default 0).'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, offset, locale }): Promise<CallToolResult> => {
      try {
        return mapPage(await lilaMapList({ file: project, locale: localeOf(locale) }), ['maps'], offset ?? 0);
      } catch (error) {
        return failure('list_maps', error);
      }
    },
  );

  server.registerTool(
    'get_map',
    {
      title: 'Get map',
      description:
        'Read-only. One map of a .lila or project folder: `map`, `nodes` (in file order, with `name` ' +
        'as the box shows it, `parent`, `target` and, for an object, `usedBy`, the number of ' +
        'processes that use it, after `madeBy`, the number that make it, for a product or a data ' +
        'entity), `links` (drawn by hand), `relations` (`depends-on`, `uses`, `has-component`, ' +
        '`makes` and `relates-to`, derived from the catalog and the processes; `from` and `to` are node ids), `warnings`, ' +
        '`unreadable` (processes that could not be read: `madeBy`, `usedBy` and `relations` are then a ' +
        'minimum) and `notListed` (relations over the limit of 4000). The four lists are ' +
        `\`{ total, rows }\` with at most ${MAP_PAGE} rows; \`total\` does not count \`notListed\`. Page ` +
        'with `section` + `offset`; fewer rows come when the page would be too large. No geometry: ' +
        'that is `export_map`. Which processes use an object is in `find_usages`. Like ' +
        '`lila map show --json`, which has no `total` and every row.',
      inputSchema: z.object({
        project: mapProjectSchema,
        map: mapSchema,
        section: z.enum(MAP_SECTIONS).optional().describe('Return only this list.'),
        offset: z.number().int().min(0).optional().describe('First row of `section` to return (default 0).'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, map, section, offset, locale }): Promise<CallToolResult> => {
      try {
        if (offset !== undefined && section === undefined) throw new Error(agentToolMessages(localeOf(locale)).insightOffsetNeedsSection());
        const answer: Record<string, unknown> = { ...(await lilaMapShow({ file: project, map, locale: localeOf(locale) })) };
        if (section !== undefined) for (const name of MAP_SECTIONS) if (name !== section) delete answer[name];
        return mapPage(answer, section === undefined ? MAP_SECTIONS : [section], offset ?? 0);
      } catch (error) {
        return failure('get_map', error);
      }
    },
  );

  server.registerTool(
    'export_map',
    {
      title: 'Export map',
      description:
        'One map of a .lila or project folder as SVG, paper look, with its relations and ' +
        'uses: `{ map, svg }`, or `{ map, file }` with `saveTo`. An existing file is refused unless ' +
        '`overwrite`, and a file of the project always. An SVG over 9 MB needs `saveTo`. Like ' +
        '`lila export map`.',
      inputSchema: z.object({
        project: mapProjectSchema,
        map: mapSchema,
        saveTo: z.string().optional().describe('Path of the .svg to write.'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        locale: localeSchema,
      }),
    },
    async ({ project, map, saveTo, overwrite, locale }): Promise<CallToolResult> => {
      const language = localeOf(locale);
      try {
        const picture = await lilaMapSvg({ file: project, map, locale: language });
        if (saveTo === undefined) return textResult({ map: picture.map, svg: picture.svg });
        return textResult({ map: picture.map, file: writeExportFile(saveTo, picture.svg, { overwrite, source: picture.file, locale: language }) });
      } catch (error) {
        return failure('export_map', error);
      }
    },
  );

  server.registerTool(
    'import_scenario_sheet',
    {
      title: 'Import scenario sheet',
      description:
        'Applies a scenario sheet (.xlsx, or a .csv/.txt table; the template of ' +
        '`export_scenario_template`, docs/SCENARIO_SHEETS.md) to a scenario of a .lila, exactly ' +
        'like the app\'s Import Excel/CSV: `changes` (each with before, after and a readable ' +
        '`text`) and `issues` (rows not applied, notes, and `lint` errors the result would have). ' +
        'The scenario is saved atomically unless `dryRun`, nothing changes, or there is a `lint` ' +
        'issue (then it is an error and nothing is written). As in the app, the valid rows are ' +
        'written even when other rows are not applied: read `issues` before calling the import ' +
        'done. Like `lila scenario import`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        scenario: z.string().describe('A scenario of the process: its file name (with or without .scenario.json) or its "name".'),
        sheet: z.string().describe('Path to the .xlsx, .csv or .txt, relative to the cwd of the server process.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, process, scenario, sheet, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await importLilaScenarioSheet({ file: project, process, scenario, sheet, dryRun, locale: localeOf(locale) }));
      } catch (error) {
        return failure('import_scenario_sheet', error);
      }
    },
  );

  server.registerTool(
    'export_scenario_template',
    {
      title: 'Export scenario template',
      description:
        'Writes the scenario sheet of a scenario of a .lila as .xlsx (Elements, Arrivals, ' +
        'Resources, Assignments, Calendars), filled in with its current values, like the app\'s ' +
        'Download template: hand it to a person to fill in, then `import_scenario_sheet`. Never ' +
        'overwrites an existing file unless `overwrite`. Like `lila scenario template`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        scenario: z.string().describe('A scenario of the process: its file name or its "name".'),
        saveTo: z.string().describe('Path of the .xlsx to write.'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        locale: localeSchema,
      }),
    },
    async ({ project, process, scenario, saveTo, overwrite, locale }): Promise<CallToolResult> => {
      const language = localeOf(locale);
      try {
        const template = await lilaScenarioTemplate({ file: project, process, scenario, locale: language });
        const file = writeExportFile(saveTo, template.data, { overwrite, source: template.file, locale: language });
        return textResult({ file, project: template.file, process: template.process, scenario: template.scenario });
      } catch (error) {
        return failure('export_scenario_template', error);
      }
    },
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create project',
      description:
        'Creates a new .lila project from a BPMN model (inline XML, or a path to a .bpmn) and ' +
        'optional scenarios, without the app; the web and desktop apps open it. A model with ' +
        'validation errors is refused. Scenarios are saved as given (a scenario without `model` ' +
        'or `extends` gets "model.bpmn"): each comes back with `runnable` and its `errors`, so a ' +
        'draft is kept but flagged. Written atomically (no partial file on error); an existing ' +
        'file is refused unless `overwrite`. A model without a diagram (BPMN DI) gets one, drawn ' +
        'as `edit_process` with `layout: true` draws it (`laidOut: true`); one that cannot be is ' +
        'kept as given and `notes` says why. `allowUnsimulatable: ' +
        'true` keeps a model with validation errors as a diagram that does not simulate, the ' +
        'errors in `notes`.',
      inputSchema: z.object({
        path: z.string().describe('Path of the new .lila, relative to the cwd of the server process.'),
        name: z.string().describe('Name of the project.'),
        bpmn: z.string().describe('BPMN 2.0 XML, or a path to a .bpmn.'),
        scenarios: z
          .array(
            z.object({
              name: z.string().describe('Saved as <name>.scenario.json.'),
              scenario: z.unknown().describe('The scenario JSON object (docs/SCENARIO_FORMAT.md).'),
            }),
          )
          .optional(),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        allowUnsimulatable: allowUnsimulatableSchema,
        locale: localeSchema,
      }),
    },
    async ({ path, name, bpmn, scenarios, overwrite, allowUnsimulatable, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await createLilaProject({ path, name, bpmn, scenarios, overwrite, allowUnsimulatable, locale: localeOf(locale) }));
      } catch (error) {
        return failure('create_project', error);
      }
    },
  );

  server.registerTool(
    'get_project',
    {
      title: 'Get project',
      description:
        'What a .lila holds, read without writing anything: its name, `formatVersion` (3 for a ' +
        'repository with a catalog, 2 for a repository of several processes, 1 otherwise) and its `processes`, each with `slug`, ' +
        '`name`, `processId`, `modelRevision`, `elements` (flow nodes), its `scenarios` (entry, ' +
        'name, revision, extends), its stored `runs` (id, scenario, start, replications and ' +
        '`current`: false when the model or the scenario it ran changed after the run; a change in ' +
        'only an `extends` parent does not count) and its extended ' +
        '`attributes` (the definitions `annotate_element` can fill in, with `appliesTo` and ' +
        '`options`; null when the model cannot be read back whole), plus `problems`: the entries ' +
        'it could not use (an unreadable scenario or run, a file outside the layout), each ' +
        '`{ file, message }`, which every write keeps as they are. A repository with attached files ' +
        'also gets `attachments`: `{ count, bytes, missing, unreferenced }`. When the project has a saved ' +
        'version, each process also has `versions`, how many it has; those of deleted processes are in ' +
        'none of the counts. Call it first on an existing ' +
        'file. Like `lila project show --json`.',
      inputSchema: z.object({ project: projectSchema, locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, locale }): Promise<CallToolResult> => {
      // #645: a folder or an empty path is not a `.lila`; refused as `patch_scenario` refuses it.
      if (!isLilaPath(project)) return failure('get_project', new Error(messages(localeOf(locale)).mcp.projectNotLila(project)));
      try {
        return textResult(await lilaProjectInventory({ file: project, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_project', error);
      }
    },
  );

  server.registerTool(
    'get_scenario',
    {
      title: 'Get scenario',
      description:
        'One scenario of a process of a .lila, read without writing anything: as stored (with its ' +
        '`extends`), or with `resolved: true` merged through `extends` with the engine\'s defaults ' +
        '(the object `patch_scenario` patches). Also `revision`, `runnable` and `notes`: the ' +
        'validator against the process model, errors (E-…) first, then warnings (W-…), the checks ' +
        '`run_simulation` makes; so it works as a scenario lint. Like `lila scenario show --json`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        scenario: z.string().describe('A scenario of the process: its file name (with or without .scenario.json) or its "name".'),
        resolved: z.boolean().optional().describe('true: resolved through `extends`, with defaults. Default false: as stored.'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, scenario, resolved, locale }): Promise<CallToolResult> => {
      if (!isLilaPath(project)) return failure('get_scenario', new Error(messages(localeOf(locale)).mcp.projectNotLila(project)));
      try {
        return textResult(await lilaScenarioView({ file: project, process, scenario, resolved, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_scenario', error);
      }
    },
  );

  server.registerTool(
    'get_process_bpmn',
    {
      title: 'Get process BPMN',
      description:
        'The BPMN 2.0 XML of one process of a .lila, as stored, read without writing anything: ' +
        '`{ file, process, processId, revision, xml }`. Hand it to another tool, or edit it and ' +
        'write it back with `put_process_bpmn` `mode: "replace"`. With `version`, the XML of that saved ' +
        'version as it was frozen: `{ file, process, version, xml }`, `process` null when the project no ' +
        'longer has it. The text of an old version reaches your model provider, names written in it ' +
        'included. Like `lila process export-bpmn`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        version: z.string().optional().describe('Id of a saved version: its BPMN instead of the working draft\'s.'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, process, version, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await readLilaProcessBpmn(project, { process, version, locale: localeOf(locale) }));
      } catch (error) {
        return failure('get_process_bpmn', error);
      }
    },
  );

  server.registerTool(
    'put_process_bpmn',
    {
      title: 'Put process BPMN',
      description:
        'Adds a BPMN model (inline XML, or a path to a .bpmn: a Bizagi export, say) as a new ' +
        'process of an existing .lila (`mode: "add"`, with a default `as-is` scenario), or replaces ' +
        'the model of one of its processes (`mode: "replace"`: its revision goes up, so saved runs ' +
        'go stale; its annotations go with the old model). The model is validated as ' +
        '`create_project` validates it: one with errors is refused unless `allowUnsimulatable`. ' +
        'On replace, scenario entries that no longer apply are removed and listed in ' +
        '`scenarioRemovals`, as `edit_process` does, and a scenario error the old model did not ' +
        'cause refuses the call (unless `allowUnsimulatable`). A model whose simulated process has ' +
        'no diagram is laid out (`layout`, default true, `laidOut: true`); one that cannot be is ' +
        'kept as given and `notes` says why. Atomic and locked like every write; `dryRun` writes ' +
        'nothing. Like `lila process import`.',
      inputSchema: z.object({
        project: projectSchema,
        process: z
          .string()
          .optional()
          .describe('add: the slug of the new process (default: from its name). replace: the process replaced; implicit when the .lila holds one.'),
        bpmn: z.string().describe('BPMN 2.0 XML, or a path to a .bpmn.'),
        mode: z.enum(['add', 'replace']).describe('"add" (a new process) or "replace" (the model of an existing one).'),
        name: z.string().optional().describe('add only: the name of the new process. Default: its pool\'s, its process\'s, or the file\'s.'),
        layout: z.boolean().optional().describe('Lay out a model that has no diagram (BPMN DI). Default true.'),
        allowUnsimulatable: allowUnsimulatableSchema,
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, process, bpmn, mode, name, layout, allowUnsimulatable, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await putLilaProcessBpmn({ file: project, process, bpmn, mode, name, layout, allowUnsimulatable, dryRun, locale: localeOf(locale) }),
        );
      } catch (error) {
        return failure('put_process_bpmn', error);
      }
    },
  );

  // #634: one tool per operation, so the deletes carry `destructiveHint` and each schema is exact.
  const slugSchema = z.string().describe('Slug of the process, as `get_project` lists it.');
  const scenarioSchema = z.string().describe('A scenario of the process: its file name (with or without .scenario.json) or its "name".');

  server.registerTool(
    'rename_process',
    {
      title: 'Rename process',
      description:
        'Renames one process of a .lila: sets its `name`, the one its canvas tab shows; its slug never ' +
        'changes. Refused in a project with a single process, whose name is the project\'s. The same ' +
        'name writes nothing (`written: false`). Atomic and locked like every write; `dryRun` writes ' +
        'nothing. Returns `{ file, dryRun, written, process, before, after, summary, notes }`. Like ' +
        '`lila process rename`.',
      inputSchema: z.object({
        project: projectSchema,
        process: slugSchema,
        name: z.string().describe('The new name.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ project, process, name, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await renameLilaProcess({ file: project, process, name, dryRun, locale: localeOf(locale) }));
      } catch (error) {
        return failure('rename_process', error);
      }
    },
  );

  server.registerTool(
    'delete_process',
    {
      title: 'Delete process',
      description:
        'Deletes one process of a .lila with its scenarios and saved runs, listed in ' +
        '`removedScenarios` and `removedRuns`. Refused for the last process, and for a process that a ' +
        'call activity of another process names in its `calledElement` (the refusal lists them as ' +
        '`slug/elementId (name)`). Down to one process, the project is written as a version 1 archive ' +
        'and its process takes the project\'s name (`notes` says so; `slugs` lists what is left). ' +
        'A process that nodes of a map target is refused with E-PROCESO-EN-USO and those nodes as ' +
        '`mapId/nodeId`, unless `removeReferences: true`: then they become placeholders named after the ' +
        'process in the same write, listed in `detached`. `removeReferences` does not override the ' +
        'call-activity refusal. ' +
        'The `poolLinks` of catalog roles that name the process are removed in the same write, those ' +
        'roles listed in `updatedRoles`. ' +
        'Its saved versions stay, their ids in `keptVersions`, unless `deleteVersions: true`: then they are ' +
        'deleted in the same write, released ones included, their ids in `deletedVersions`; a refusal ' +
        'deletes none. Both members are there only when the project has a version. `unreadableVersions`, only ' +
        'when there are some, names the versions that could not be read: they stay and may be of this process. ' +
        'Quality records never refuse it and none changes: `qualityUses` is how many name the process or, with ' +
        '`deleteVersions`, one of its versions, and `unreadableRecords` how many record files could not be read, ' +
        'each only when not 0. ' +
        'Atomic and locked like every write; `dryRun` writes nothing. Like `lila process delete`.',
      inputSchema: z.object({
        project: projectSchema,
        process: slugSchema,
        removeReferences: z
          .boolean()
          .optional()
          .describe('Delete it even when map nodes target it: they become placeholders named after it. Not for call activities.'),
        deleteVersions: z.boolean().optional().describe('Delete its saved versions too, released ones included. Without it they stay.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, process, removeReferences, deleteVersions, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await deleteLilaProcess({ file: project, process, removeReferences, deleteVersions, dryRun, locale: localeOf(locale) }),
        );
      } catch (error) {
        return failure('delete_process', error);
      }
    },
  );

  server.registerTool(
    'rename_scenario',
    {
      title: 'Rename scenario',
      description:
        'Renames one scenario of a process of a .lila: sets its "name"; its entry (file name) stays. ' +
        'Its revision goes up, and so do those of the scenarios that extend it, as in the app, so their ' +
        'saved runs go stale. Refused when another scenario of the process already answers to that ' +
        'name (by its "name" or its file name). The same name writes nothing (`written: false`). ' +
        'Atomic and locked like every write; `dryRun` writes nothing. Returns `{ file, dryRun, ' +
        'written, process, entry, before, after, revision, summary, notes }`. Like `lila scenario rename`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        scenario: scenarioSchema,
        name: z.string().describe('The new name.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ project, process, scenario, name, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await renameLilaScenario({ file: project, process, scenario, name, dryRun, locale: localeOf(locale) }));
      } catch (error) {
        return failure('rename_scenario', error);
      }
    },
  );

  server.registerTool(
    'delete_scenario',
    {
      title: 'Delete scenario',
      description:
        'Deletes one scenario of a process of a .lila with its saved runs, listed in `removedRuns`. ' +
        'Refused for the last scenario of the process, and for one that other scenarios extend (the ' +
        'refusal lists them). Deleting `as-is.scenario.json` leaves `edit_process` nowhere to store ' +
        'durations; `notes` says so. Atomic and locked like every write; `dryRun` writes nothing. ' +
        'Returns `{ file, dryRun, written, process, entry, removedRuns, summary, notes }`. Like ' +
        '`lila scenario delete`.',
      inputSchema: z.object({
        project: projectSchema,
        process: processSchema,
        scenario: scenarioSchema,
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, process, scenario, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await deleteLilaScenario({ file: project, process, scenario, dryRun, locale: localeOf(locale) }));
      } catch (error) {
        return failure('delete_scenario', error);
      }
    },
  );

  // Catalog (#672, RM-01). Folder projects wait for the version 3 folder adapter (#671).
  const upgradeText =
    'The first object created or adopted in a version 1 or 2 file saves it as repository version 3: ' +
    'the result (a dry run too) says `wouldUpgrade: true` with a `note`, because Lila 1.0.0-beta.15 ' +
    'to beta.28 and older cannot open the upgraded file.';
  const catalogProjectSchema = z.string().describe('Path to the .lila, relative to the cwd of the server process.');
  const typeList = `${CATALOG_TYPES.slice(0, -1).join(', ')} or ${CATALOG_TYPES.at(-1)}`;
  const typeSchema = z.string().describe(`${typeList}.`);
  const optionalTypeSchema = z
    .string()
    .optional()
    .describe('The object\'s type; needed only when objects of several types share the id.');
  const idSchema = z.string().describe('The object\'s id, e.g. "role-4k9w2m7q1z8c".');
  const attributesSchema = z
    .array(z.strictObject({ name: z.string(), value: z.string() }))
    .describe('Free extended attributes, { name, value } text pairs, in order.');
  const descriptionSchema = z.string().describe('Plain text.');
  const valueSchemaOf = ({ field, kind, tokens }: CatalogFieldSpec) => {
    if (kind === 'token') return z.enum(tokens!);
    if (kind === 'ids' || kind === 'labels') return z.array(z.string());
    // Loose: an entry given with other members of its own is written as given (RM-08 § 3.4).
    if (kind === 'entries') {
      return field === 'relatesTo'
        ? z.array(z.looseObject({ ref: z.string(), label: z.string().optional() }))
        : z.array(z.looseObject({ name: z.string(), description: z.string().optional() }));
    }
    if (kind === 'bands') return z.array(z.strictObject({ from: z.number().int(), name: z.string() }));
    if (kind === 'boolean') return z.boolean();
    if (kind === 'number') return z.number();
    if (kind === 'pool-links') return z.array(z.strictObject({ process: z.string(), pool: z.string() }));
    return z.string();
  };
  /** One member per row of the engine's field table; `removable` (an update) also takes null. */
  const fieldMembers = (removable: boolean) =>
    Object.fromEntries(
      CATALOG_FIELDS.map((spec) => {
        const { field, about } = spec;
        const value = valueSchemaOf(spec).describe(`${catalogTypesWithField(field).join(', ')}: ${about}`);
        return [field, removable ? value.nullable().optional() : value.optional()];
      }),
    );
  // Declared only so that the engine's refusal, and its text, is reached whatever the value (RM-04 § 4.2).
  const attachmentSchema = z.unknown().optional().describe('Always refused: attach and detach are CLI commands.');
  const personalData = '`person` objects are personal data that travels with every copy of the file.';

  server.registerTool(
    'list_catalog',
    {
      title: 'List catalog',
      description:
        'The catalog objects of a .lila (roles, units, systems, documents, positions, persons, risk scales, risks, controls, KPIs, products, data entities, and objects ' +
        'of types this build only reads), by type then id, each whole: `type`, `id`, `name`, `revision`, and ' +
        'its fields. `formatVersion` says whether the file is already a version 3 repository. Read-only. ' +
        personalData,
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        type: z.string().optional().describe('Only objects of this type.'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, type, locale }): Promise<CallToolResult> => {
      try {
        return jsonResult(lilaCatalogListJson(await lilaCatalogList({ file: project, type, locale: localeOf(locale) }), localeOf(locale)));
      } catch (error) {
        return failure('list_catalog', error);
      }
    },
  );

  server.registerTool(
    'get_catalog_object',
    {
      title: 'Get catalog object',
      description:
        'One catalog object of a .lila by id, whole, with its `revision`: pass that revision as ' +
        '`baseRevision` to `update_catalog_object`. A document with an attached file also gets ' +
        '`attachmentState`: present, missing, damaged or invalid. No tool returns the bytes. An unknown id is an error. Read-only. ' +
        personalData,
      inputSchema: z.strictObject({ project: catalogProjectSchema, id: idSchema, type: optionalTypeSchema, locale: localeSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, id, type, locale }): Promise<CallToolResult> => {
      try {
        return jsonResult(lilaCatalogObjectJson(await lilaCatalogObject({ file: project, id, type, locale: localeOf(locale) }), localeOf(locale)));
      } catch (error) {
        return failure('get_catalog_object', error);
      }
    },
  );

  server.registerTool(
    'create_catalog_object',
    {
      title: 'Create catalog object',
      description:
        `Creates a catalog object (${typeList}) in a .lila with a generated id ` +
        '(`<type>-` and 12 characters) and revision 1, and saves the project atomically. Names are ' +
        'not unique and never a key: refer to the object by the returned id (`annotate_element` ' +
        'writes it in `responsibilities[].roleRef` or `refs`). ' + upgradeText +
        ' Returns `{ file, dryRun, changed, written, object, created, updated, deleted, processes, wouldUpgrade, note? }`.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        type: typeSchema,
        name: z.string().describe('What people read. Not empty.'),
        description: descriptionSchema.optional(),
        attributes: attributesSchema.optional(),
        ...fieldMembers(false),
        attachment: attachmentSchema,
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, dryRun, locale, ...fields }): Promise<CallToolResult> => {
      try {
        return textResult(await createLilaCatalogObject({ file: project, dryRun, locale: localeOf(locale), ...fields }));
      } catch (error) {
        return failure('create_catalog_object', error);
      }
    },
  );

  server.registerTool(
    'update_catalog_object',
    {
      title: 'Update catalog object',
      description:
        'Renames a catalog object of a .lila or changes its fields, and saves the project atomically. ' +
        'A rename writes only the object: no model changes, because models hold the id. ' +
        '`baseRevision` is the revision you read (`get_catalog_object`); if the object changed since, ' +
        'the call fails with E-REVISION and writes nothing. A field left out stays; null removes an ' +
        'optional one. Its revision goes up by one; an update that changes nothing writes nothing. ' +
        'Objects of types this build does not know are read-only. Returns what `create_catalog_object` returns.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        id: idSchema,
        type: optionalTypeSchema,
        baseRevision: z.number().int().describe('The revision you read.'),
        name: z.string().optional().describe('The new name. Not empty.'),
        description: descriptionSchema.nullable().optional(),
        attributes: attributesSchema.nullable().optional(),
        ...fieldMembers(true),
        attachment: attachmentSchema,
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, dryRun, locale, ...fields }): Promise<CallToolResult> => {
      try {
        return textResult(await updateLilaCatalogObject({ file: project, dryRun, locale: localeOf(locale), ...fields }));
      } catch (error) {
        return failure('update_catalog_object', error);
      }
    },
  );

  const levelSchema = z.number().int();
  const pairSchema = (pair: string) =>
    z
      .strictObject({ likelihood: levelSchema, impact: levelSchema })
      .nullable()
      .optional()
      .describe(`The ${pair} assessment: level numbers of the scale, 1 being its first label. null removes the pair; left out, it stays.`);

  server.registerTool(
    'assess_risk',
    {
      title: 'Assess risk',
      description:
        'Sets or clears the assessment of one risk of a .lila and saves the project atomically: `inherent` ' +
        '(before controls) and `residual` (after them), each a likelihood and an impact level on one ' +
        'risk scale, and `assessedOn`. Nothing is derived: the residual pair is what you give. The scale ' +
        'is `scaleRef`, else the risk\'s own, else the only one; when the file has none, a default 5 × 5 ' +
        '(labels in `locale`) is created in the same write and listed in `created`. A level above those ' +
        'of the scale is refused. `baseRevision` is the revision of the risk you read. These fields are ' +
        'not options of `update_catalog_object`. Returns what `create_catalog_object` returns. Like ' +
        '`lila catalog assess`.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        id: idSchema,
        baseRevision: z.number().int().describe('The revision you read.'),
        scaleRef: z.string().optional().describe('The id of the risk scale the levels are on.'),
        inherent: pairSchema('inherent'),
        residual: pairSchema('residual'),
        assessedOn: z.string().nullable().optional().describe('The day the values were judged, YYYY-MM-DD; null removes it.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, dryRun, locale, ...assessment }): Promise<CallToolResult> => {
      try {
        return textResult(await assessLilaRisk({ file: project, dryRun, locale: localeOf(locale), ...assessment }));
      } catch (error) {
        return failure('assess_risk', error);
      }
    },
  );

  server.registerTool(
    'delete_catalog_object',
    {
      title: 'Delete catalog object',
      description:
        'Deletes a catalog object of a .lila and saves the project atomically. An object in use (in ' +
        'a model, or in a reference field of another object, or shown by a node of a map) is refused ' +
        'with E-OBJETO-EN-USO, listing its uses (a map node as `map <map id>/<node id>`), unless you say what happens to the references: `replaceWith` another ' +
        'object of the same type (every reference is rewritten to it) or `removeReferences: true`. ' +
        'Rewritten models get a new revision, so their saved runs become stale; `processes` lists ' +
        'them. A map node then shows the replacement (keeping a name of its own) or becomes a ' +
        'placeholder with the object\'s name; `maps` lists the maps rewritten, only when there are ' +
        'any. There is no forced delete that leaves broken references (references held by objects ' +
        'of types this build does not know are not seen). Returns what ' +
        '`create_catalog_object` returns; `object` is the deleted one. Deleting a document with an ' +
        'attached file also removes the file when nothing else refers to it, and `attachmentsRemoved` ' +
        'lists what goes (on a dry run, what would). A document that is evidence of a quality record ' +
        '(or, with an attached file, may be: a record file could not be read) is refused, on a dry run ' +
        'too, unless `dropEvidence: true`; no record is changed. ' +
        'Uses in saved versions never refuse it and no ' +
        'version changes: when the project has a version, `versionUses` is the number of versions the ' +
        'object appears in (not of uses; `find_usages` with `versions` lists those), and ' +
        '`unreadableVersions`, only when there are some, the versions that could not be read, which are ' +
        'not in that number and may use it. `qualityUses` is how many quality records name the object, and ' +
        '`unreadableRecords` how many record files could not be read, each only when not 0; no name or id of a record.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        id: idSchema,
        type: optionalTypeSchema,
        baseRevision: z.number().int().optional().describe('The revision you read; when given, a changed object fails with E-REVISION.'),
        replaceWith: z.string().optional().describe('The id of an object of the same type that takes over every reference.'),
        removeReferences: z.boolean().optional().describe('Remove every reference to the object, then delete it.'),
        deleteMeasurements: z.boolean().optional().describe('For a `kpi` with measurements: delete them with it; without this it is refused.'),
        dropEvidence: z.boolean().optional().describe('For a `document` that is evidence of a quality record: delete it anyway.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
      annotations: { destructiveHint: true },
    },
    async ({ project, id, type, baseRevision, replaceWith, removeReferences, deleteMeasurements, dropEvidence, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(
          await deleteLilaCatalogObject({ file: project, id, type, baseRevision, replaceWith, removeReferences, deleteMeasurements, dropEvidence, dryRun, locale: localeOf(locale) }),
        );
      } catch (error) {
        return failure('delete_catalog_object', error);
      }
    },
  );

  server.registerTool(
    'find_usages',
    {
      title: 'Find usages',
      description:
        'Where catalog objects are used in a .lila. With `id`: the uses of that object, each ' +
        '`{ process, slug, element, relation }` (relation `responsibility:R`, `systemRef`, `input`, `supplier:unit`…; ' +
        '`process` is the process id, absent in a version 1 or 2 file) ' +
        'or `{ object, field }`; when no object has that id, `resolved: false` and the unresolved ' +
        'references to it (what `adopt_reference` would adopt). Without `id`: `uses` of every object ' +
        '(by `<type>/<id>`), every `unresolved` reference, `poolLinks` (each role\'s links to scenario ' +
        'resource pools, with `resolved`), and `duplicateProcessIds` (BPMN process ' +
        'ids declared by more than one process). When maps show objects, apart from `uses`: `mapUses`, ' +
        'with `id` a list of `{ map, node }` (with `resolved: false`, the broken nodes that name the id), ' +
        'without it by `<type>/<id>`; absent when there are none. With `versions` (needs `id`), when the ' +
        'project has a saved version, `versions` holds apart the `uses` in the frozen models ' +
        '(`{ version, process, element, relation }`) and `unreadable`, the versions that could not be read ' +
        'and may use it. Derived from the models and maps; read-only.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        id: z.string().optional().describe('An object id, or a reference value that matches no object.'),
        type: z.string().optional().describe('The type, when several types share the id or to narrow unresolved references.'),
        versions: z.boolean().optional().describe('Also the uses in saved versions of the object `id`.'),
        locale: localeSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ project, id, type, versions, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await lilaUsages({ file: project, id, type, versions, locale: localeOf(locale) }));
      } catch (error) {
        return failure('find_usages', error);
      }
    },
  );

  server.registerTool(
    'adopt_reference',
    {
      title: 'Adopt reference',
      description:
        'Turns a reference typed by hand before the catalog existed (a roleRef "cashier", a ' +
        'systemRef "POS") into a catalog object of `type`, and saves the project atomically. A value ' +
        'that is a valid id (lowercase letters, digits, hyphens, at most 64), not a reserved Windows ' +
        'name (con, nul…) and not the id of another object becomes the object\'s id, and no model is ' +
        'rewritten; any other value gets a generated id, and every reference of that type ' +
        'with that value, in every process, is rewritten to it (`processes` lists them). `name` ' +
        'defaults to the value. ' + upgradeText +
        ' Returns what `create_catalog_object` returns.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        type: typeSchema,
        ref: z.string().describe('The reference as it is written in the models.'),
        name: z.string().optional().describe('The object\'s name; defaults to `ref`.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, type, ref, name, dryRun, locale }): Promise<CallToolResult> => {
      try {
        return textResult(await adoptLilaReference({ file: project, type, ref, name, dryRun, locale: localeOf(locale) }));
      } catch (error) {
        return failure('adopt_reference', error);
      }
    },
  );

  server.registerTool(
    'export_catalog_sheet',
    {
      title: 'Export catalog sheet',
      description:
        'Writes the catalog of a .lila as a sheet (docs/CATALOG_SHEETS.md): `format: "xlsx"` gives one ' +
        `sheet per type (${CATALOG_TYPES.join(', ')}), or only \`type\`; \`format: "csv"\` gives one ` +
        'type, so it needs `type`. Hand it to a person to fill in, then `import_catalog_sheet`. ' +
        'Never overwrites an existing file unless `overwrite`, and never the .lila itself. Returns ' +
        '`{ file, project, format, types, report }`; `report` has `unknownTypes` (objects of types ' +
        'without a sheet, those this build does not know; not exported), `excluded` (catalog files that could not be read), ' +
        '`lossy` cells and `tooLong` cells (their rows are left out). Like `lila catalog export`.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        type: z.string().optional().describe(`${typeList}. Required for csv; for xlsx, only that sheet.`),
        format: z.enum(['xlsx', 'csv']).describe('xlsx: a workbook; csv: one type as a CSV table.'),
        saveTo: z.string().describe('Path of the .xlsx or .csv to write.'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Default false.'),
        locale: localeSchema,
      }),
    },
    async ({ project, type, format, saveTo, overwrite, locale }): Promise<CallToolResult> => {
      const language = localeOf(locale);
      try {
        const sheet = await exportLilaCatalogSheet({ file: project, format, type, locale: language });
        const file = writeExportFile(saveTo, sheet.data, { overwrite, source: sheet.file, locale: language });
        return textResult({ file, project: sheet.file, format, types: sheet.types, report: sheet.report });
      } catch (error) {
        return failure('export_catalog_sheet', error);
      }
    },
  );

  server.registerTool(
    'import_catalog_sheet',
    {
      title: 'Import catalog sheet',
      description:
        'Applies a catalog sheet (.xlsx, or a .csv of one `type`; the sheet of `export_catalog_sheet`, ' +
        'docs/CATALOG_SHEETS.md) to the catalog of a .lila, like the app\'s catalog import. Call it ' +
        'with `dryRun: true` first and show the plan: `rows` (each `create`, `update` with its ' +
        '`fields`, or `nothing`), `refused` (each with `sheet`, `row`, `column`, `reason`, `message`), ' +
        '`ignoredColumns`, `ignoredSheets`, `companionEdits` (name and attachment cells, never ' +
        'imported) and `wouldUpgrade`. Without `dryRun` the accepted rows are applied as one change and ' +
        'the project is saved once, atomically; refused rows do not stop the others (read `refused`). ' +
        'Nothing is written when no row applies. Ids are never deleted through a sheet. `createWithIds` ' +
        'creates a row whose id no object has with that id; without it such a row is refused ' +
        '(`unknown-id`). ' + upgradeText +
        ' Returns the plan with `{ file, sheet, format, dryRun, written, applied, created, updated, note? }`. Like `lila catalog import`.',
      inputSchema: z.strictObject({
        project: catalogProjectSchema,
        sheet: z.string().describe('Path to the .xlsx or .csv, relative to the cwd of the server process.'),
        type: z.string().optional().describe(`${typeList}. Required for a .csv; for an .xlsx, only that sheet is read.`),
        createWithIds: z.boolean().optional().describe('Create a row whose id no object has, with that id. Default false: refused.'),
        dryRun: dryRunSchema,
        locale: localeSchema,
      }),
    },
    async ({ project, sheet, type, createWithIds, dryRun, locale }): Promise<CallToolResult> => {
      try {
        const result = await importLilaCatalogSheet({ file: project, sheet, type, createWithIds, dryRun, locale: localeOf(locale) });
        return { ...textResult(result), structuredContent: result as unknown as Record<string, unknown> };
      } catch (error) {
        return failure('import_catalog_sheet', error);
      }
    },
  );
}
