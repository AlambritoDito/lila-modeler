/**
 * `lila insights process|object|summary` (#927): the CLI side of the MCP tools `get_process_card`,
 * `get_object_card` and `get_repository_summary`, over the same `@lila-modeler/engine/project-fs`
 * functions; `--json` prints what those tools return. Read only: the one file it writes is `--xlsx`,
 * never the `.lila`. Names and ids of persons are left out unless `--persons`.
 */
import { parse } from './cli-catalog.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  lilaObjectCard,
  lilaObjectCardWorkbook,
  lilaProcessCard,
  lilaProcessCardWorkbook,
  lilaRepositorySummary,
  lilaRepositorySummaryWorkbook,
  writeExportFile,
  type LilaObjectCard,
} from './project-fs/index.js';
import type { CardEntry, CardReference, ProcessCard, RepositorySummary, SummaryActivity, SummarySection } from './project/index.js';

const SUBCOMMANDS = ['process', 'object', 'summary'] as const;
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
  const list = (heading: string, entries: readonly CardEntry[] | undefined): void => {
    if (entries === undefined) return line(`${heading}: ${unread ?? T.insightNotChecked()}`);
    block(line, heading, entries.map((entry) => {
      const uses = entry.uses.map((use) => {
        const where = use.processLevel ? T.riskProcessLevel() : elementText(use.element, use.elementName);
        return use.raci === undefined ? where : `${where} [${use.raci.join(', ')}]`;
      });
      // Without a catalog nothing was looked up: the id as typed, not "not found".
      return `${card.checked ? named(entry, locale) : entry.id}: ${uses.join('; ')}`;
    }), locale);
  };
  list(T.insightRolesSheet(), card.roles);
  list(T.insightSystemsSheet(), card.systems);
  list(T.insightDocumentsSheet(), card.documents);
  list(T.insightInputsSheet(), card.inputs);
  list(T.insightOutputsSheet(), card.outputs);
  list(T.insightRisksSheet(), card.risks);
  list(T.insightControlsSheet(), card.controls);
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
  const reference = (r: CardReference): string => `${r.field}: ${r.type} ${named(r, locale)}`;
  block(line, T.insightReferencesSheet(), card.references.map(reference), locale);
  block(line, T.insightProcessUsesSheet(), card.processUses.flatMap((p) => p.uses.map((u) =>
    `${p.name} (${p.slug}) · ${u.processLevel ? `${T.riskProcessLevel()} (${u.element})` : elementText(u.element, u.elementName)}: ${u.relation}`)), locale);
  block(line, T.insightObjectUsesSheet(), card.objectUses.map((u) => `${u.type} ${u.name} (${u.id}): ${u.field}`), locale);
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
  section(T.insightUnresolvedMapSheet(), summary.unresolvedMapTargets, (row) =>
    `${row.mapName} (${row.map}) · ${elementText(row.node, row.nodeName)}: ${row.process === undefined ? `map [${row.missingMap}]` : `process [${row.process}]`}`);
  section(T.insightUnusedSheet(), summary.unusedObjects, (row) => `${row.type} ${row.name} (${row.id})`);
  section(T.insightNoControlSheet(), summary.risksWithoutControl, (row) => `${row.name} (${row.id})`);
  section(T.insightUncontrolledSheet(), summary.elementsWithUncontrolledRisk, (row) =>
    `${at(row)}: ${row.risks.map((r) => r.name ?? `[${r.id ?? omitted}]`).join('; ')}`);
  section(T.insightUnassessedSheet(), summary.risksWithoutAssessment, (row) =>
    `${row.name} (${row.id}): ${T.riskInherent()} ${row.state}${row.reason === undefined ? '' : ` (${row.reason})`}, ${T.riskResidual()} ${row.residual}${row.residualReason === undefined ? '' : ` (${row.residualReason})`}`);
  if (summary.unreadable.length > 0) block(line, T.insightUnreadableSheet(), summary.unreadable.map((p) => `${p.name} (${p.slug}): ${p.message}`), locale);
}

function usageError(command: string, body: string, locale: Locale): number {
  console.error(messages(locale).cli.commandError(`insights ${command}`, body));
  return 1;
}

async function command(sub: (typeof SUBCOMMANDS)[number], argv: readonly string[], locale: Locale): Promise<number> {
  const options = {
    json: { type: 'boolean' }, xlsx: { type: 'string' }, force: { type: 'boolean' }, persons: { type: 'boolean' }, locale: { type: 'string' },
    ...(sub === 'process' ? { process: { type: 'string' as const } } : {}),
    ...(sub === 'object' ? { id: { type: 'string' as const }, type: { type: 'string' as const } } : {}),
  } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 1) return usageError(sub, C.expectedPositionals('<project.lila>'), lang);
  if (sub === 'object' && values.id === undefined) return usageError(sub, C.expectedPositionals('--id <id>'), lang);
  const request = { file: positionals[0]!, locale: lang, persons: values.persons === true };
  const ofProcess = { ...request, process: values.process as string | undefined };
  const ofObject = { ...request, id: values.id as string, type: values.type as string | undefined };
  const warn = (problems: readonly { readonly file: string; readonly message: string }[]): void => {
    for (const { file, message } of problems) console.error(`${C.warningLabel()} ${file}: ${message}`);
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
