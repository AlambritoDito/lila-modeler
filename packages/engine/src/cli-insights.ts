/**
 * `lila insights process|object|summary` (#927), `sipoc` (#1011) and `impact` (#1012): the CLI side of the MCP
 * tools `get_process_card`, `get_object_card`, `get_repository_summary`, `get_process_sipoc` and `get_impact_report`,
 * over the same `@lila-modeler/engine/project-fs` functions; `--json` prints what those tools return. Read only: the only files it writes are `--xlsx`
 * and, for `sipoc` and `impact`, `--csv`, never the `.lila`.
 * Names and ids of persons are left out unless `--persons`; `impact` has no such option.
 */
import { parse } from './cli-catalog.js';
import { alreadyWarned } from './cli-shared.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  lilaObjectCard,
  lilaImpactReport,
  lilaObjectCardWorkbook,
  lilaProcessCard,
  lilaProcessCardWorkbook,
  lilaProcessSipoc,
  lilaProcessSipocExports,
  lilaRepositorySummary,
  lilaRepositorySummaryWorkbook,
  writeExportFile,
  writeExportFiles,
  type LilaObjectCard,
} from './project-fs/index.js';
import { impactReportCsv, impactReportWorkbook, type ImpactReport, type TableExportReport } from './project/index.js';
import type { CardElementUse, CardEntry, CardObjectEntry, CardReference, ProcessCard, ProcessSipoc, RepositorySummary, SipocDocument, SipocParty, SipocTable, SummaryActivity, SummarySection } from './project/index.js';

const SUBCOMMANDS = ['process', 'object', 'summary', 'sipoc', 'impact'] as const;
/** The same limit as the risk views: a name repeats once per use in the text. */
const MAX_TEXT_CHARS = 50_000_000;

type Line = (text: string) => void;

/** Collects the text of an answer and refuses it past the limit, so nothing is half printed. */
function print(locale: Locale, render: (line: Line) => void): void {
  const lines: string[] = [];
  let chars = 0;
  render((text) => {
    chars += text.length;
    if (chars > MAX_TEXT_CHARS) throw new Error(agentToolMessages(locale).riskViewTooLarge());
    lines.push(text);
  });
  console.log(lines.join('\n'));
}

/** A figure with no data says so: it is never written as 0. */
const figure = (value: number | undefined, locale: Locale): string =>
  value === undefined ? agentToolMessages(locale).insightNoData() : String(Number(value.toPrecision(6)));

/** A heading and its rows, indented; `·` when there is none. */
function block(line: Line, heading: string, rows: Iterable<string>, locale: Locale): void {
  line(`${heading}:`);
  let any = false;
  for (const row of rows) {
    line(`  ${row}`);
    any = true;
  }
  if (!any) line(`  ${agentToolMessages(locale).riskNone()}`);
}

const named = (entry: { readonly id: string; readonly name?: string }, locale: Locale): string =>
  entry.name === undefined ? `[${entry.id}] (${agentToolMessages(locale).insightNotFound()})` : `${entry.name} (${entry.id})`;

const elementText = (element: string, name: string): string => (name === '' ? element : `${name} (${element})`);

function processText(line: Line, card: ProcessCard, locale: Locale): void {
  const T = agentToolMessages(locale);
  const yesNo = (value: boolean): string => (value ? T.raciViewYes() : T.raciViewNo());
  line(`${T.insightProcessSheet()}: ${card.name} (${card.slug}${card.id === undefined ? '' : `, ${card.id}`})`);
  if (!card.checked) line(T.insightNoCatalog());
  const unread = card.unreadable === undefined ? undefined : `${T.insightNotChecked()}: ${card.unreadable}`;
  const useText = (use: CardElementUse): string => {
    const where = use.processLevel ? T.riskProcessLevel() : elementText(use.element, use.elementName);
    return use.raci === undefined ? where : `${where} [${use.raci.join(', ')}]`;
  };
  const list = (heading: string, entries: readonly CardEntry[] | undefined): void => {
    if (entries === undefined) return line(`${heading}: ${unread ?? T.insightNotChecked()}`);
    // Without a catalog nothing was looked up: the id as typed, not "not found".
    block(line, heading, entries.map((entry) => `${card.checked ? named(entry, locale) : entry.id}: ${entry.uses.map(useText).join('; ')}`), locale);
  };
  list(T.insightRolesSheet(), card.roles);
  list(T.insightSystemsSheet(), card.systems);
  list(T.insightDocumentsSheet(), card.documents);
  list(T.insightInputsSheet(), card.inputs);
  list(T.insightOutputsSheet(), card.outputs);
  list(T.insightRisksSheet(), card.risks);
  list(T.insightControlsSheet(), card.controls);
  // Only when they are there; each line has the type in front, unless it is empty (RM-08 § 10).
  const objectList = (heading: string, entries: readonly CardObjectEntry[] | undefined): void => {
    if (entries === undefined) return;
    block(line, heading, entries.map((entry) =>
      `${entry.type === '' ? '' : `${entry.type} `}${card.checked ? named(entry, locale) : entry.id}: ${entry.uses.map(useText).join('; ')}`), locale);
  };
  objectList(T.insightUsesSheet(), card.uses);
  objectList(T.insightMakesSheet(), card.makes);
  // A model that cannot be read has calls nobody saw: an empty list is not "no calls".
  if (unread !== undefined && card.calls.length === 0) line(`${T.insightCallsSheet()}: ${unread}`);
  else block(line, T.insightCallsSheet(), card.calls.map((call) =>
    `${elementText(call.element, call.elementName)}: ${call.target === undefined ? `[${call.calledElement}] (${T.insightNotFound()})` : `${call.target.name} (${call.target.slug})`}`), locale);
  block(line, T.insightCalledBySheet(), card.calledBy.map((c) => `${c.processName} (${c.slug}): ${elementText(c.element, c.elementName)}`), locale);
  const run = card.lastRun;
  if (run === null) return line(`${T.insightLastRunSheet()}: ${T.insightNotSimulated()}`);
  const f = run.figures;
  const currency = run.currency ?? null;
  line(`${T.insightLastRunSheet()}: ${T.insightSimulated()}`);
  const fields: readonly (readonly [string, string])[] = [
    [T.insightScenario(), run.scenarioName],
    [T.insightSavedAt(), run.savedAt ?? T.insightDateUnknown()],
    [T.insightModelChanged(), yesNo(run.modelChanged)],
    [T.insightScenarioChanged(), yesNo(run.scenarioChanged)],
    [T.insightStopped(), yesNo(run.cancelled)],
    [T.insightReplications(), figure(f.replications, locale)],
    [T.insightStarted(), figure(f.started, locale)],
    [T.insightCompleted(), figure(f.completed, locale)],
    [T.insightInFlight(), figure(f.inFlight, locale)],
    [T.insightCycleMean(), figure(f.cycleTime?.mean, locale)],
    [T.insightCycleP50(), figure(f.cycleTime?.p50, locale)],
    [T.insightCycleP90(), figure(f.cycleTime?.p90, locale)],
    [T.insightWaitMean(), figure(f.waitTime?.mean, locale)],
    [T.insightThroughput(), figure(f.throughputPerHour, locale)],
    [T.insightCostPerCase(currency), figure(f.costPerCase, locale)],
    [T.insightTotalCost(currency), figure(f.totalCost, locale)],
  ];
  for (const [label, value] of fields) line(`  ${label}: ${value}`);
}

function objectText(line: Line, card: LilaObjectCard, locale: Locale): void {
  const T = agentToolMessages(locale);
  const { object } = card;
  line(`${T.insightObjectSheet()}: ${object.type} ${object.name} (${object.id})`);
  for (const [field, value] of Object.entries(object)) {
    if (field !== 'type' && field !== 'id' && field !== 'name') line(`  ${field}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  const labels = (row: { readonly labels?: readonly string[] }): string => (row.labels === undefined ? '' : ` · ${row.labels.join('; ')}`);
  const reference = (r: CardReference): string => `${r.field}: ${r.type} ${named(r, locale)}${labels(r)}`;
  block(line, T.insightReferencesSheet(), card.references.map(reference), locale);
  block(line, T.insightProcessUsesSheet(), card.processUses.flatMap((p) => p.uses.map((u) =>
    `${p.name} (${p.slug}) · ${u.processLevel ? `${T.riskProcessLevel()} (${u.element})` : elementText(u.element, u.elementName)}: ${u.relation}`)), locale);
  block(line, T.insightObjectUsesSheet(), card.objectUses.map((u) => `${u.type} ${u.name} (${u.id}): ${u.field}${labels(u)}`), locale);
  if (card.mapUses !== undefined) {
    block(line, T.insightMapsSheet(), card.mapUses.map((u) =>
      `${u.mapName} (${u.map}) · ${elementText(u.node, u.nodeName)}${u.group === undefined ? '' : ` · ${T.insightGroup()}: ${u.group}`}`), locale);
  }
  if (card.unreadable.length > 0) block(line, T.insightUnreadableSheet(), card.unreadable.map((p) => `${p.name} (${p.slug}): ${p.message}`), locale);
  if (card.holders !== undefined) {
    const { positions } = card.holders;
    const rows = positions.map((p) => `${p.type} ${p.name} (${p.id})`);
    if ('persons' in card.holders) rows.push(...card.holders.persons.map((p) => `${p.type} ${p.name} (${p.id})`));
    else if (card.holders.personCount > 0) rows.push(T.insightPersonsOmitted(card.holders.personCount));
    block(line, T.insightHoldersSheet(), rows, locale);
  }
  if (card.poolLinks !== undefined) {
    block(line, T.insightPoolLinksSheet(), card.poolLinks.map((l) => `${l.process} ${l.pool}${l.resolved ? '' : ` (${T.insightNotFound()})`}`), locale);
  }
  if (card.inherent !== undefined && card.residual !== undefined) {
    block(line, T.insightAssessmentSheet(), ([[T.riskInherent(), card.inherent], [T.riskResidual(), card.residual]] as const).map(([basis, a]) => {
      const figures = ([[T.riskLikelihood(), a.likelihood], [T.riskImpact(), a.impact], [T.riskScore(), a.score], [T.riskBand(), a.band]] as const)
        .filter(([, value]) => value !== undefined)
        .map(([label, value]) => `${label}: ${value}`);
      return [`${basis}: ${a.state}${a.reason === undefined ? '' : ` (${a.reason})`}`, ...figures].join('; ');
    }), locale);
  }
}

function summaryText(line: Line, summary: RepositorySummary, locale: Locale): void {
  const T = agentToolMessages(locale);
  const omitted = T.insightNameOmitted();
  function section<Row>(title: string, of: SummarySection<Row>, text: (row: Row) => string): void {
    if (!of.checked) return line(`${title}: ${of.reason === 'no-catalog' ? T.insightNoCatalog() : T.insightUnreadableReason()}`);
    const partial = of.partial === true ? `; ${T.insightPartial()}` : '';
    block(line, `${title}: ${of.rows.length} (${T.insightExamined()}: ${of.examined}${partial})`, of.rows.map(text), locale);
  }
  const at = (row: SummaryActivity): string => `${row.processName} (${row.slug}) · ${elementText(row.element, row.elementName)}`;

  section(T.insightNoResponsibleSheet(), summary.activitiesWithoutResponsible, at);
  section(T.insightUnresolvedReferencesSheet(), summary.unresolvedReferences, (row) => {
    const target = `${row.type} [${row.id ?? omitted}]`;
    if ('element' in row) return `${target} ← ${at(row)}: ${row.relation}`;
    const { type, id, name } = row.source;
    return `${target} ← ${type} ${name ?? omitted}${id === undefined ? '' : ` (${id})`}: ${row.field}`;
  });
  section(T.insightUnresolvedCallsSheet(), summary.unresolvedCalls, (row) => `${at(row)}: [${row.calledElement}] (${row.reason})`);
  section(T.insightUnresolvedPoolSheet(), summary.unresolvedPoolLinks, (row) =>
    `${row.name} (${row.id}): ${[row.process, row.pool].filter((part) => part !== undefined).join(' ')} (${row.reason})`);
  section(T.insightUnresolvedMapSheet(), summary.unresolvedMapTargets, (row) => {
    const missing = row.missingObject !== undefined ? `${row.missingObject.type} [${row.missingObject.id}]`
      : row.process === undefined ? `map [${row.missingMap}]` : `process [${row.process}]`;
    return `${row.mapName} (${row.map}) · ${elementText(row.node, row.nodeName)}: ${missing}`;
  });
  section(T.insightUnusedSheet(), summary.unusedObjects, (row) =>
    `${row.type} ${row.name} (${row.id})${row.onMaps === undefined ? '' : ` · ${T.insightOnMaps()}: ${row.onMaps}`}`);
  section(T.insightNoControlSheet(), summary.risksWithoutControl, (row) => `${row.name} (${row.id})`);
  section(T.insightUncontrolledSheet(), summary.elementsWithUncontrolledRisk, (row) =>
    `${at(row)}: ${row.risks.map((r) => r.name ?? `[${r.id ?? omitted}]`).join('; ')}`);
  section(T.insightUnassessedSheet(), summary.risksWithoutAssessment, (row) =>
    `${row.name} (${row.id}): ${T.riskInherent()} ${row.state}${row.reason === undefined ? '' : ` (${row.reason})`}, ${T.riskResidual()} ${row.residual}${row.residualReason === undefined ? '' : ` (${row.residualReason})`}`);
  if (summary.unreadable.length > 0) block(line, T.insightUnreadableSheet(), summary.unreadable.map((p) => `${p.name} (${p.slug}): ${p.message}`), locale);
}

/** What a SIPOC says about itself and its CSV does not hold (RM-06 § 4.5, § 4.7). */
function sipocNotes(line: Line, sipoc: ProcessSipoc, locale: Locale): void {
  const T = agentToolMessages(locale);
  if (!sipoc.checked) line(T.sipocNotLookedUp());
  if (!('tables' in sipoc)) return line(`${T.insightNotChecked()}: ${sipoc.unreadable}`);
  for (const table of sipoc.tables) line(T.sipocDataObjects(table.name || table.bpmnProcess, table.dataObjects));
  line(T.sipocOutside(sipoc.outside));
}

function sipocTable(line: Line, table: SipocTable, checked: boolean, units: ReadonlyMap<string, string>, locale: Locale): void {
  const T = agentToolMessages(locale);
  // Without a catalog nothing was looked up, and a person's text is not an id.
  const entryText = (e: SipocParty | SipocDocument): string =>
    e.name !== undefined ? `${e.name} (${e.id})` : !checked || e.person === true ? e.id : named(e, locale);
  const party = (p: SipocParty): string => {
    const from = p.external;
    const external = from === undefined ? '' : `, ${p.type === 'unit' && from === p.id ? T.sipocExternal() : T.sipocExternalFrom(units.get(from) ?? from)}`;
    return `${p.type === '' || p.person === true ? '' : `${p.type} `}${entryText(p)}${external}`;
  };
  // A product or a data entity says its type; a hidden id with a hidden type says it once.
  const document = (d: SipocDocument): string =>
    `${!d.type || (d.person === true && d.type === d.id) ? '' : `${d.type} `}${entryText(d)}: ${d.uses.map((u) => (u.processLevel ? T.riskProcessLevel() : elementText(u.element, u.elementName))).join('; ')}`;
  const names = new Map(table.tasks.map((t) => [t.element, t.name]));
  const tasks = table.tasks.map((t) => {
    const inside = t.parent === undefined ? '' : `, ${T.sipocInside(elementText(t.parent, names.get(t.parent) ?? ''))}`;
    const calls = t.calls === undefined ? ''
      : `, ${T.sipocCalls('slug' in t.calls ? `${t.calls.name} (${t.calls.slug})` : t.calls.person === true ? t.calls.calledElement : `[${t.calls.calledElement}] (${T.insightNotFound()})`)}`;
    return `${elementText(t.element, t.name)}${inside}${calls}`;
  });
  line(`${T.sipocTable()}: ${table.name === '' ? table.bpmnProcess : `${table.name} (${table.bpmnProcess})`}`);
  block(line, T.sipocSuppliers(), table.suppliers.map(party), locale);
  block(line, T.sipocInputs(), table.inputs.map(document), locale);
  block(line, T.sipocProcess(), tasks, locale);
  block(line, T.sipocOutputs(), table.outputs.map(document), locale);
  block(line, T.sipocCustomers(), table.customers.map(party), locale);
}

function sipocText(line: Line, sipoc: ProcessSipoc, units: ReadonlyMap<string, string>, locale: Locale): void {
  const T = agentToolMessages(locale);
  line(`SIPOC: ${sipoc.name} (${sipoc.slug}${sipoc.id === undefined ? '' : `, ${sipoc.id}`})`);
  if ('tables' in sipoc) {
    for (const table of sipoc.tables) sipocTable(line, table, sipoc.checked, units, locale);
    line(T.sipocNotRelated());
  }
  sipocNotes(line, sipoc, locale);
}

/** The `--xlsx` and `--csv` of one answer, both or neither, and what they could not hold on stderr. */
function writeExports(
  books: {
    readonly workbook?: { readonly bytes: Uint8Array; readonly report: TableExportReport } | undefined;
    readonly csv?: { readonly text: string; readonly report: TableExportReport } | undefined;
  },
  paths: { readonly xlsx: string | undefined; readonly csv: string | undefined },
  source: string,
  overwrite: boolean,
  locale: Locale,
): string[] {
  const files: [string, string | Uint8Array][] = [];
  if (books.workbook !== undefined) files.push([paths.xlsx!, books.workbook.bytes]);
  if (books.csv !== undefined) files.push([paths.csv!, books.csv.text]);
  const written = writeExportFiles(files, { overwrite, source, locale });
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  for (const report of [books.workbook?.report, books.csv?.report]) {
    for (const { id, column } of report?.lossy ?? []) console.error(`${C.warningLabel()} ${T.tableReportLossy(id, column)}`);
    for (const { id, column, length } of report?.tooLong ?? []) console.error(`${C.warningLabel()} ${T.tableReportTooLong(id, column, length)}`);
  }
  return written;
}

/** Before the lists: a report with an unreadable process is partial (RM-06 § 6.6). */
function impactPartial(line: Line, report: ImpactReport, locale: Locale): void {
  if (report.unreadable.length === 0) return;
  line(agentToolMessages(locale).impactPartial(report.unreadable.length, report.unreadable.map((p) => `${p.name} (${p.slug})`).join(', ')));
}

/** What a report says about itself and its CSV does not hold. */
function impactNotes(line: Line, report: ImpactReport, locale: Locale): void {
  const T = agentToolMessages(locale);
  if (report.cycles.length > 0) {
    block(line, `${T.impactCycles()} (${report.cycles.length})`, report.cycles.map((c) =>
      `${T.impactCycle(c.kind)}: ${c.from}${c.kind === 'call' ? ` · ${c.element}` : ''} → ${c.to}`), locale);
  }
  line(T.impactCounts(report.processesRead, report.unresolvedCalls, report.ambiguousCalls));
}

const nothingFound = (report: ImpactReport): boolean =>
  report.objects.length + report.elements.length + report.processes.length + report.maps.length === 0;

function impactText(line: Line, report: ImpactReport, locale: Locale): void {
  const T = agentToolMessages(locale);
  const { subject } = report;
  line(`${T.impactHeading()}: ${subject.type} ${subject.name} (${subject.id})`);
  impactPartial(line, report, locale);
  const from = <Source extends { readonly type: string; readonly id: string }>(through: readonly Source[], by: (source: Source) => readonly string[]): string =>
    through.map((source) => `${source.type}/${source.id} ${by(source).join(', ')}`).join('; ');
  /** Direct and indirect apart, each indirect row with its distance. */
  function list<Row extends { readonly distance: number }>(title: string, rows: readonly Row[], text: (row: Row) => string): void {
    if (rows.length === 0) return block(line, `${title} (0)`, [], locale);
    line(`${title} (${rows.length}):`);
    for (const direct of [true, false]) {
      const part = rows.filter((row) => (row.distance === 1) === direct);
      if (part.length === 0) continue;
      line(`  ${direct ? T.impactDirect() : T.impactIndirect()} (${part.length}):`);
      for (const row of part) line(`    ${text(row)}${direct ? '' : ` [${T.impactDistance(row.distance)}]`}`);
    }
  }
  if (nothingFound(report)) line(T.impactNothing(report.processesRead));
  else {
    list(T.impactObjects(), report.objects, (o) => `${o.type} ${o.name} (${o.id}) ← ${from(o.through, (s) => s.fields)}`);
    list(T.impactElements(), report.elements, (e) =>
      `${e.slug} · ${e.processLevel ? `${T.riskProcessLevel()} (${e.element})` : elementText(e.element, e.elementName)} ← ${from(e.through, (s) => s.relations)}`);
    list(T.impactProcesses(), report.processes, (p) =>
      `${p.name} (${p.slug}${p.id === undefined ? '' : `, ${p.id}`})${p.calls.length === 0 ? '' : ` ← ${p.calls.map((c) =>
        `${elementText(c.element, c.elementName)} → ${c.target}${c.ambiguous === true ? ` (${T.impactAmbiguous()})` : ''}`).join('; ')}`}`);
    list(T.impactMaps(), report.maps, (m) => `${m.mapName} (${m.map}) · ${elementText(m.node, m.nodeName)} → ${m.process ?? `${m.object!.type}/${m.object!.id}`}`);
  }
  if (report.unreadable.length > 0) block(line, T.insightUnreadableSheet(), report.unreadable.map((p) => `${p.name} (${p.slug}): ${p.message}`), locale);
  impactNotes(line, report, locale);
}

async function impactCommand(
  request: { readonly file: string; readonly locale: Locale; readonly id: string; readonly type: string | undefined },
  values: { readonly json?: boolean; readonly xlsx?: string; readonly csv?: string; readonly force?: boolean },
): Promise<number> {
  const { locale } = request;
  const { xlsx, csv } = values;
  const { report, file, problems } = await lilaImpactReport(request);
  const exporting = xlsx !== undefined || csv !== undefined;
  const written = exporting
    ? writeExports(
      {
        workbook: xlsx === undefined ? undefined : impactReportWorkbook(report, { locale }),
        csv: csv === undefined ? undefined : impactReportCsv(report, { locale }),
      },
      { xlsx, csv }, file, values.force === true, locale,
    )
    : [];
  for (const { file, message } of problems) if (!alreadyWarned(`${file}: ${message}`)) console.error(`${messages(locale).cli.warningLabel()} ${file}: ${message}`);
  // With `--json`, stdout holds the JSON and nothing else.
  if (values.json === true) console.log(JSON.stringify(report, null, 2));
  else if (!exporting) print(locale, (line) => impactText(line, report, locale));
  else {
    print(locale, (line) => {
      for (const path of written) line(path);
      if (csv === undefined) return;
      impactPartial(line, report, locale);
      if (nothingFound(report)) line(agentToolMessages(locale).impactNothing(report.processesRead));
      impactNotes(line, report, locale);
    });
  }
  return 0;
}

async function sipocCommand(
  request: { readonly file: string; readonly locale: Locale; readonly persons: boolean; readonly process: string | undefined },
  values: { readonly json?: boolean; readonly xlsx?: string; readonly csv?: string; readonly force?: boolean },
): Promise<number> {
  const { locale } = request;
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  const { xlsx, csv } = values;
  const exporting = xlsx !== undefined || csv !== undefined;
  const answer = exporting
    ? await lilaProcessSipocExports(request, { xlsx: xlsx !== undefined, csv: csv !== undefined })
    : { ...(await lilaProcessSipoc(request)), workbook: undefined, csv: undefined };
  const written = exporting ? writeExports(answer, { xlsx, csv }, answer.file, values.force === true, locale) : [];
  for (const { file, message } of answer.problems) if (!alreadyWarned(`${file}: ${message}`)) console.error(`${C.warningLabel()} ${file}: ${message}`);
  // With `--json`, stdout holds the JSON and nothing else.
  if (values.json === true) console.log(JSON.stringify(answer.sipoc, null, 2));
  else if (!exporting) print(locale, (line) => sipocText(line, answer.sipoc, answer.units, locale));
  else {
    print(locale, (line) => {
      for (const file of written) line(file);
      if (csv !== undefined) sipocNotes(line, answer.sipoc, locale);
    });
  }
  return 0;
}

function usageError(command: string, body: string, locale: Locale): number {
  console.error(messages(locale).cli.commandError(`insights ${command}`, body));
  return 1;
}

async function command(sub: (typeof SUBCOMMANDS)[number], argv: readonly string[], locale: Locale): Promise<number> {
  const options = {
    json: { type: 'boolean' }, xlsx: { type: 'string' }, force: { type: 'boolean' }, locale: { type: 'string' },
    // The impact report has no `--persons` (RM-06 § 8).
    ...(sub === 'impact' ? {} : { persons: { type: 'boolean' as const } }),
    ...(sub === 'process' || sub === 'sipoc' ? { process: { type: 'string' as const } } : {}),
    ...(sub === 'sipoc' || sub === 'impact' ? { csv: { type: 'string' as const } } : {}),
    ...(sub === 'object' || sub === 'impact' ? { id: { type: 'string' as const }, type: { type: 'string' as const } } : {}),
  } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 1) return usageError(sub, C.expectedPositionals('<project.lila>'), lang);
  if ((sub === 'object' || sub === 'impact') && values.id === undefined) return usageError(sub, C.expectedPositionals('--id <id>'), lang);
  if (sub === 'impact') {
    const asked = { file: positionals[0]!, locale: lang, id: values.id as string, type: values.type as string | undefined };
    return impactCommand(asked, values as Parameters<typeof impactCommand>[1]);
  }
  const request = { file: positionals[0]!, locale: lang, persons: values.persons === true };
  if (sub === 'sipoc') {
    return sipocCommand({ ...request, process: values.process as string | undefined }, values as Parameters<typeof sipocCommand>[1]);
  }
  const ofProcess = { ...request, process: values.process as string | undefined };
  const ofObject = { ...request, id: values.id as string, type: values.type as string | undefined };
  const warn = (problems: readonly { readonly file: string; readonly message: string }[]): void => {
    for (const { file, message } of problems) if (!alreadyWarned(`${file}: ${message}`)) console.error(`${C.warningLabel()} ${file}: ${message}`);
  };

  const out = values.xlsx as string | undefined;
  if (out !== undefined) {
    const book = sub === 'process' ? await lilaProcessCardWorkbook(ofProcess) : sub === 'object' ? await lilaObjectCardWorkbook(ofObject) : await lilaRepositorySummaryWorkbook(request);
    const written = writeExportFile(out, book.bytes, { overwrite: values.force === true, source: book.file, locale: lang });
    const T = agentToolMessages(lang);
    for (const { id, column } of book.report.lossy) console.error(`${C.warningLabel()} ${T.tableReportLossy(id, column)}`);
    for (const { id, column, length } of book.report.tooLong) console.error(`${C.warningLabel()} ${T.tableReportTooLong(id, column, length)}`);
    // With `--json`, stdout holds the JSON and nothing else.
    if (values.json !== true) {
      warn(book.problems);
      console.log(written);
      return 0;
    }
  }

  const show = <T>(answer: T, render: (line: Line, value: T, locale: Locale) => void): void => {
    if (values.json === true) console.log(JSON.stringify(answer, null, 2));
    else print(lang, (line) => render(line, answer, lang));
  };
  if (sub === 'process') {
    const { card, problems } = await lilaProcessCard(ofProcess);
    warn(problems);
    show(card, processText);
  } else if (sub === 'object') {
    const { card, problems } = await lilaObjectCard(ofObject);
    warn(problems);
    show(card, objectText);
  } else {
    const { summary, problems } = await lilaRepositorySummary(request);
    warn(problems);
    show(summary, summaryText);
  }
  return 0;
}

export async function dispatchInsightsTools(argv: readonly string[], locale: Locale): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(messages(locale).cli.usage());
    return 0;
  }
  const [sub, ...rest] = argv;
  const known = SUBCOMMANDS.find((name) => name === sub);
  if (known !== undefined) return command(known, rest, locale);
  console.error(messages(locale).cli.commandError('insights', agentToolMessages(locale).processToolUnknown(sub ?? '', SUBCOMMANDS.join(', '))));
  return 1;
}
