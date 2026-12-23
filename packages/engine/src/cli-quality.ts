/**
 * `lila quality list|show|export` (#1297, #1298, RM-10 § 7.4): the CLI side of the MCP tools
 * `list_quality_records`, `get_quality_record` and `export_quality_records`, over the same
 * `@lila-modeler/engine/project-fs` functions; `--json` prints the whole answer, the tools page it.
 * Read only: `export` writes the workbook, never the project.
 */
import { parse } from './cli-catalog.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import { lilaQualityExport, lilaQualityList, lilaQualityShow, writeExportFile } from './project-fs/index.js';
import type { QualityDetail, QualityReference, QualityRow, QualityTarget, RecordType } from './project/index.js';

const COMMON = { json: { type: 'boolean' }, locale: { type: 'string' }, persons: { type: 'boolean' }, today: { type: 'string' } } as const;
const text = { type: 'string' } as const;
const FILTERS = {
  type: text, kind: text, state: text, overdue: { type: 'boolean' }, process: text, element: text, version: text, object: text, audit: text, finding: text,
} as const;

/** A line of a terminal: what a file may carry as a control character is escaped. */
const printable = (line: string): string => line.replace(/(?!\t)\p{Cc}/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/** What a row holds, one part per member it has, then the number of what an answer left out. */
function parts(row: QualityDetail, locale: Locale): string[] {
  const T = agentToolMessages(locale);
  const L = T.qualityLabels();
  // Without a name: what is missing and an element of a model that was not read say so, a hidden person nothing.
  const named = ({ id, name, resolved }: QualityReference): string => {
    if (name !== null) return name;
    if (resolved === true || id === T.insightPersonHidden()) return id;
    return `${id} (${resolved === null ? L.notRead : T.insightNotFound()})`;
  };
  const target = (entry: QualityTarget): string => {
    if ('object' in entry) return `${entry.object.type} ${named(entry.object)}`;
    const version = entry.version === undefined ? '' : ` (${named(entry.version)})`;
    const element = entry.element === undefined ? '' : ` / ${named(entry.element)}`;
    return `${named(entry.process)}${version}${element}`;
  };
  // A list may be cut to nothing: then the count stands alone.
  const list = <Item>(label: string, items: readonly Item[] | undefined, one: (item: Item) => string, left: number | undefined): string[] =>
    items === undefined ? [] : [`${label}: ${[items.map(one).join('; '), left === undefined ? '' : `(+${left})`].filter(Boolean).join(' ')}`];
  const date = (label: string, value: string | undefined): string[] => (value === undefined ? [] : [`${label} ${value}`]);
  return [
    T.qualityStateLabels()[row.type][row.state] ?? row.state,
    ...(row.kind === undefined ? [] : [row.kind]),
    ...(row.via === undefined ? [] : [`${L.via} ${row.via}`]),
    ...list(L.about, row.about, target, row.aboutNotListed),
    ...(row.audit === undefined ? [] : [`${L.audit}: ${named(row.audit)}`]),
    ...list(L.findings, row.findings, named, row.findingsNotListed),
    ...(row.owner === undefined ? [] : [`${L.owner}: ${named(row.owner)}`]),
    ...list(L.evidence, row.evidence, named, row.evidenceNotListed),
    ...date(L.foundOn, row.foundOn),
    ...date(L.dueOn, row.dueOn),
    ...(row.overdue ? [L.overdue] : []),
    ...date(L.doneOn, row.doneOn),
    ...date(L.closedOn, row.closedOn),
    ...date(L.verifiedOn, row.verifiedOn),
    ...(row.effective === undefined ? [] : [row.effective ? L.effective : L.notEffective]),
    ...list(L.through, row.through, (entry) => `${target(entry)} [${entry.finding}]`, row.throughNotListed),
  ];
}

const title = (row: QualityRow): string => `${row.type}/${row.id}  ${row.name}`;

async function listCommand(args: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(args, { ...COMMON, ...FILTERS }, locale);
  if (positionals.length !== 1) return usageError('list', lang);
  const { json, locale: _raw, ...options } = values as Record<string, string | boolean | undefined>;
  const answer = await lilaQualityList({
    ...(options as { type?: RecordType }),
    file: positionals[0]!,
    persons: values.persons === true,
    overdue: values.overdue === true,
    locale: lang,
  });
  if (json === true) {
    console.log(JSON.stringify(answer, null, 2));
    return 0;
  }
  const T = agentToolMessages(lang);
  const { counts } = answer;
  if (!answer.enabled) {
    console.log(T.qualityHidden(counts.audits + counts.findings + counts.actions + counts.unreadable));
    return 0;
  }
  const lines = [
    T.qualityHeader(answer.file, answer.today),
    T.qualityCounts(counts.audits, counts.findings, counts.actions, counts.overdue!, counts.unreadable),
    T.qualityMatches(answer.total),
    ...answer.records.map((row) => `  ${[title(row), ...parts(row, lang)].join(' · ')}`),
  ];
  if (counts.unreadable > 0) {
    lines.push(T.qualityUnreadableFiles(), ...answer.unreadable.map(({ file, message }) => `  ${file}: ${message}`));
    if (answer.unreadableNotListed !== undefined) lines.push(`  (+${answer.unreadableNotListed})`);
  }
  console.log(lines.map(printable).join('\n'));
  return 0;
}

async function showCommand(args: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(args, COMMON, locale);
  if (positionals.length !== 2) return usageError('show', lang);
  const [file, record] = positionals as [string, string];
  const answer = await lilaQualityShow({ file, record, today: values.today as string | undefined, persons: values.persons === true, locale: lang });
  if (values.json === true) {
    console.log(JSON.stringify(answer, null, 2));
    return 0;
  }
  const L = agentToolMessages(lang).qualityLabels();
  const { record: row, linked } = answer;
  const lines = [title(row), ...parts(row, lang).map((part) => `  ${part}`)];
  for (const [label, written] of [[L.description, row.description], [L.cause, row.cause]] as const) {
    if (written !== undefined) lines.push(`  ${label}:`, ...written.split(/\r?\n/).map((line) => `    ${line}`));
  }
  if (linked.length > 0 || answer.linkedNotListed !== undefined) {
    lines.push(`${row.type === 'quality-audit' ? L.findings : L.actions}:`);
    lines.push(...linked.map((other) => `  ${[title(other), ...parts(other, lang)].join(' · ')}`));
    if (answer.linkedNotListed !== undefined) lines.push(`  (+${answer.linkedNotListed})`);
  }
  console.log(lines.map(printable).join('\n'));
  return 0;
}

async function exportCommand(args: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(args, { ...COMMON, out: text, force: { type: 'boolean' } }, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 1) return usageError('export', lang);
  const out = values.out as string | undefined;
  if (out === undefined) {
    console.error(C.commandError('quality export', C.processMissingOption('--out <file.xlsx>')));
    return 1;
  }
  const { data, file: source, ...answer } = await lilaQualityExport({
    file: positionals[0]!,
    today: values.today as string | undefined,
    persons: values.persons === true,
    locale: lang,
  });
  const file = writeExportFile(out, data, { overwrite: values.force === true, source, locale: lang });
  if (values.json === true) {
    console.log(JSON.stringify({ file, project: source, ...answer }, null, 2));
    return 0;
  }
  const T = agentToolMessages(lang);
  console.log(printable(T.qualityExported(file, answer.rows)));
  for (const { type, id, field } of answer.leftOut) console.log(printable(`${C.warningLabel()} ${T.qualityRowLeftOut(`${type}/${id}`, field)}`));
  if (answer.leftOutNotListed !== undefined) console.log(`  (+${answer.leftOutNotListed})`);
  for (const { type, id, column } of answer.lossy ?? []) console.log(printable(`${C.warningLabel()} ${T.tableReportLossy(`${type}/${id}`, column)}`));
  if (answer.lossyNotListed !== undefined) console.log(`  (+${answer.lossyNotListed})`);
  if (answer.unreadable > 0) console.log(`${C.warningLabel()} ${T.qualityUnreadableInSheet(answer.unreadable)}`);
  return 0;
}

const POSITIONALS = { list: '<project.lila>', show: '<project.lila> <record id>', export: '<project.lila>' } as const;

function usageError(sub: keyof typeof POSITIONALS, locale: Locale): number {
  const C = messages(locale).cli;
  console.error(C.commandError(`quality ${sub}`, C.expectedPositionals(POSITIONALS[sub])));
  return 1;
}

export async function dispatchQualityTools(args: readonly string[], locale: Locale): Promise<number> {
  const [sub, ...rest] = args;
  const C = messages(locale).cli;
  if (sub === undefined || args.includes('--help') || args.includes('-h')) {
    console.log(C.usage());
    return sub === undefined ? 1 : 0;
  }
  if (sub === 'list') return listCommand(rest, locale);
  if (sub === 'show') return showCommand(rest, locale);
  if (sub === 'export') return exportCommand(rest, locale);
  console.error(C.unknownCommand(`quality ${sub}`));
  console.error(C.usage());
  return 1;
}
