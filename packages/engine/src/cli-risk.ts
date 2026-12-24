/**
 * `lila risk heatmap|matrix|register` (#777): the CLI side of the MCP tools `get_risk_heatmap`,
 * `get_risk_control_matrix` and `get_process_risks`, over the same `@lila-modeler/engine/project-fs`
 * functions; `--json` prints what those tools return. Read only: the one file it writes is
 * `register --xlsx`, never the `.lila`.
 */
import { parse } from './cli-catalog.js';
import { formatTable } from './format.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  lilaProcessRisks,
  lilaRiskHeatmap,
  lilaRiskHeatmapCsv,
  lilaRiskHeatmapWithLevels,
  lilaRiskMatrix,
  lilaRiskMatrixCsv,
  lilaRiskRegisterWorkbook,
  writeExportFile,
  type LilaProcessRisks,
  type LilaRiskMatrix,
  type LilaRiskSummary,
} from './project-fs/index.js';
import type { RiskViewRef } from './project/index.js';
import { printJson } from './cli-shared.js';

const SUBCOMMANDS = ['heatmap', 'matrix', 'register'] as const;
/** The same limit as the views themselves, for what only the text repeats. */
const MAX_TEXT_CHARS = 50_000_000;

function usageError(command: string, body: string, locale: Locale): number {
  console.error(messages(locale).cli.commandError(`risk ${command}`, body));
  return 1;
}

const json = (value: unknown): void => printJson(value);

/** `names[id]` for an id of the view; the id itself when the catalog has no name for it. */
const nameIn = (names: Readonly<Record<string, string>>, id: string): string => (Object.hasOwn(names, id) ? names[id]! : id);

function line(label: string, entries: readonly string[]): void {
  console.log(entries.length === 0 ? label : `${label}: ${entries.join('; ')}`);
}

/** CSV on stdout; what it cannot say there (no catalog, cells not written) goes to stderr. */
function printCsv(csv: Awaited<ReturnType<typeof lilaRiskHeatmapCsv>>, locale: Locale): void {
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  if (csv.note !== undefined) console.error(`${C.warningLabel()} ${csv.note}`);
  for (const { id, column, length } of csv.report.tooLong) console.error(`${C.warningLabel()} ${T.tableReportTooLong(id, column, length)}`);
  process.stdout.write(csv.text);
}

async function heatmapCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options = { scale: { type: 'string' }, basis: { type: 'string' }, json: { type: 'boolean' }, csv: { type: 'boolean' }, locale: { type: 'string' } } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const T = agentToolMessages(lang);
  if (positionals.length !== 1) return usageError('heatmap', messages(lang).cli.expectedPositionals('<project.lila>'), lang);
  if (values.json === true && values.csv === true) return usageError('heatmap', T.catalogEitherOption('--json', '--csv'), lang);
  const request = { file: positionals[0]!, scale: values.scale as string | undefined, basis: values.basis as string | undefined, locale: lang };
  if (values.csv === true) {
    printCsv(await lilaRiskHeatmapCsv(request), lang);
    return 0;
  }
  if (values.json === true) {
    json(await lilaRiskHeatmap(request));
    return 0;
  }
  const { heatmap, likelihood, impact } = await lilaRiskHeatmapWithLevels(request);
  const { names, scale } = heatmap;
  const named = (ids: readonly string[]): string[] => ids.map((id) => nameIn(names, id));
  if (heatmap.note !== undefined) console.log(heatmap.note);
  if (scale === null) console.log(T.riskNoScale());
  else {
    const basis = heatmap.basis === 'inherent' ? T.riskInherent() : T.riskResidual();
    console.log(T.riskHeatmapTitle(`${nameIn(names, scale)} (${scale})`, basis));
    if (heatmap.cells.length === 0) console.log(T.riskNoGrid());
    else {
      const headers = [T.riskGridCorner(), ...impact.map((label, at) => `${at + 1} ${label}`)];
      const rows = heatmap.cells
        .map((row, at) => [`${at + 1} ${likelihood[at]!}`, ...row.map((cell) => named(cell.risks).join('; ') || T.riskNone())])
        .reverse();
      console.log(formatTable(headers, rows));
    }
  }
  for (const kind of ['notAssessed', 'notPlaceable', 'unresolvedScale'] as const) {
    line(T.riskList(kind, heatmap[kind].length), named(heatmap[kind]));
  }
  return 0;
}

const refName = (ref: RiskViewRef): string => ref.name ?? `[${ref.id}]`;

function printMatrix(matrix: LilaRiskMatrix, locale: Locale): void {
  const T = agentToolMessages(locale);
  const { names } = matrix;
  // The text repeats a control's name on every risk that lists it, which `--json` does not.
  let chars = 0;
  for (const row of matrix.cells) row.forEach((on, c) => (chars += on ? matrix.controls[c]!.name.length : 0));
  if (chars > MAX_TEXT_CHARS) throw new Error(T.riskViewTooLarge());
  if (matrix.note !== undefined) console.log(matrix.note);
  // A matrix that was not evaluated has no rows to print; an empty one has no risks.
  if (matrix.truncated !== true) {
    console.log(T.riskMatrixSheet());
    if (matrix.risks.length === 0) console.log(`  ${T.riskEmptyRegister()}`);
    matrix.risks.forEach((risk, r) => {
      const controls = matrix.controls.filter((_, c) => matrix.cells[r]![c]).map((control) => control.name);
      console.log(`  ${risk.name} (${risk.id}): ${controls.join('; ') || T.riskNone()}`);
    });
  }
  line(T.riskList('risksWithoutControls', matrix.risksWithoutControls.length), matrix.risksWithoutControls.map((id) => nameIn(names, id)));
  line(T.riskList('controlsWithoutRisks', matrix.controlsWithoutRisks.length), matrix.controlsWithoutRisks.map((id) => nameIn(names, id)));
  console.log(T.riskList('unresolved', matrix.unresolved.length));
  // One line per risk: a long name is not repeated per id it lists.
  const unresolved = new Map<string, string[]>();
  for (const { risk, control } of matrix.unresolved) {
    const ids = unresolved.get(risk);
    if (ids === undefined) unresolved.set(risk, [`[${control}]`]);
    else ids.push(`[${control}]`);
  }
  for (const [risk, ids] of unresolved) console.log(`  ${nameIn(names, risk)}: ${ids.join('; ')}`);
  const uncovered = matrix.coverage.flatMap((process) => process.elementsWithoutControl.map((element) => ({ slug: process.slug, ...element })));
  console.log(T.riskList('uncovered', uncovered.length));
  for (const e of uncovered) {
    const element = e.processLevel ? T.riskProcessLevel() : e.name || e.element;
    console.log(`  ${e.slug} · ${element} (${e.element}): ${e.risks.map(refName).join('; ')}`);
  }
}

async function matrixCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options = { json: { type: 'boolean' }, csv: { type: 'boolean' }, locale: { type: 'string' } } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  if (positionals.length !== 1) return usageError('matrix', messages(lang).cli.expectedPositionals('<project.lila>'), lang);
  if (values.json === true && values.csv === true) return usageError('matrix', agentToolMessages(lang).catalogEitherOption('--json', '--csv'), lang);
  const request = { file: positionals[0]!, locale: lang };
  if (values.csv === true) printCsv(await lilaRiskMatrixCsv(request), lang);
  else if (values.json === true) json(await lilaRiskMatrix(request));
  else printMatrix(await lilaRiskMatrix(request), lang);
  return 0;
}

function printRegister(register: LilaProcessRisks | LilaRiskSummary, locale: Locale): void {
  const T = agentToolMessages(locale);
  if (register.note !== undefined) console.log(register.note);
  if ('rows' in register) {
    if (register.rows.length === 0) console.log(T.riskEmptyRegister());
    // A block per risk, not a table: a padded column would be as wide as the longest list of all.
    for (const [id, name, ...rest] of register.rows) {
      console.log(`${String(name)} (${String(id)})`);
      rest.forEach((value, at) => console.log(`  ${register.columns[at + 2]!}: ${String(value ?? '')}`.trimEnd()));
    }
    return;
  }
  console.log(T.riskProcessHeading(register.slug));
  const block = (heading: string, risks: readonly RiskViewRef[], controls: readonly RiskViewRef[]): void => {
    console.log(heading);
    const list = (refs: readonly RiskViewRef[]): string => refs.map(refName).join('; ') || T.riskNone();
    for (const text of T.riskRisksAndControls(list(risks), list(controls))) console.log(`  ${text}`);
  };
  const { processLevel, elements } = register;
  const whole = processLevel.risks.length + processLevel.controls.length > 0;
  if (whole) block(T.riskProcessLevelHeading(), processLevel.risks, processLevel.controls);
  for (const e of elements) block(e.name === '' ? e.element : `${e.name} (${e.element})`, e.risks, e.controls);
  if (!whole && elements.length === 0) console.log(T.riskEmptyProcess());
}

async function registerCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options = { process: { type: 'string' }, json: { type: 'boolean' }, xlsx: { type: 'string' }, force: { type: 'boolean' }, locale: { type: 'string' } } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  const T = agentToolMessages(lang);
  if (positionals.length !== 1) return usageError('register', C.expectedPositionals('<project.lila>'), lang);
  const file = positionals[0]!;
  const out = values.xlsx as string | undefined;
  if (out === undefined) {
    const register = await lilaProcessRisks({ file, process: values.process as string | undefined, locale: lang });
    if (values.json === true) json(register);
    else printRegister(register, lang);
    return 0;
  }
  if (values.process !== undefined || values.json === true) return usageError('register', T.riskXlsxProcess(), lang);
  const book = await lilaRiskRegisterWorkbook({ file, locale: lang });
  const written = writeExportFile(out, book.bytes, { overwrite: values.force === true, source: book.file, locale: lang });
  if (book.note !== undefined) console.log(book.note);
  console.log(T.riskWorkbookWritten(written));
  console.log(T.catalogReportCounts(book.report.unknownTypes, book.report.excluded));
  for (const { id, column } of book.report.lossy) console.log(`${C.warningLabel()} ${T.tableReportLossy(id, column)}`);
  for (const { id, column, length } of book.report.tooLong) console.log(`${C.warningLabel()} ${T.tableReportTooLong(id, column, length)}`);
  return 0;
}

export async function dispatchRiskTools(argv: readonly string[], locale: Locale): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(messages(locale).cli.usage());
    return 0;
  }
  const [sub, ...rest] = argv;
  if (sub === 'heatmap') return heatmapCommand(rest, locale);
  if (sub === 'matrix') return matrixCommand(rest, locale);
  if (sub === 'register') return registerCommand(rest, locale);
  console.error(messages(locale).cli.commandError('risk', agentToolMessages(locale).processToolUnknown(sub ?? '', SUBCOMMANDS.join(', '))));
  return 1;
}
