/**
 * `lila kpi status|measurements|measure|unmeasure` (#965): the CLI side of the MCP tools
 * `get_kpi_status`, `list_kpi_measurements`, `record_kpi_measurements` and
 * `delete_kpi_measurements`, over the same `@lila-modeler/engine/project-fs` functions; `--json`
 * prints what those tools return. `export|import` (#966) are `export_kpi_sheet` and
 * `import_kpi_sheet`. Ids of persons are left out unless `--persons`.
 */
import { parse } from './cli-catalog.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  deleteLilaKpiMeasurements,
  exportLilaKpiSheet,
  importLilaKpiSheet,
  lilaKpiMeasurements,
  lilaKpiStatus,
  recordLilaKpiMeasurements,
  tableFormatOf,
  writeExportFile,
  type LilaKpiSheetImport,
  type LilaKpiPlace,
  type LilaKpiStatus,
  type LilaKpiWrite,
  type LilaMeasurement,
} from './project-fs/index.js';

const SUBCOMMANDS = ['status', 'measurements', 'measure', 'unmeasure', 'export', 'import'] as const;

const COMMON = { json: { type: 'boolean' }, locale: { type: 'string' }, persons: { type: 'boolean' } } as const;
const PLACE = { process: { type: 'string' }, element: { type: 'string' } } as const;

function usageError(command: string, body: string, locale: Locale): number {
  console.error(messages(locale).cli.commandError(`kpi ${command}`, body));
  return 1;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function output(json: boolean, result: unknown, print: () => void): number {
  if (json) console.log(JSON.stringify(result, null, 2));
  else print();
  return 0;
}

function printStatus(status: LilaKpiStatus, locale: Locale): void {
  const T = agentToolMessages(locale);
  const reasons = T.kpiReasons();
  const why = (code: string): string => (Object.hasOwn(reasons, code) ? reasons[code]! : code);
  const named = (at: LilaKpiPlace): string => {
    const process = at.slug ?? at.process;
    return at.element === undefined ? process : `${process} › ${at.element}`;
  };
  console.log(T.kpiStatusHeader(status.file, status.today));
  if (status.readings.length === 0) console.log(`  ${T.kpiNone()}`);
  for (const r of status.readings) {
    const place = r.place !== null ? named(r.place) : r.at !== undefined ? T.kpiShownFor(named(r.at)) : T.kpiWhole();
    const parts: string[] = [];
    if (r.value === null) parts.push(T.kpiNoValue(why(r.reason ?? '')));
    else {
      const { value, unit, date, source, origin } = r.value;
      parts.push(`${value}${unit === null ? '' : ` ${unit}`} (${[date, source, origin].filter((part) => part !== null).join(', ')})`);
      parts.push(r.status === null ? T.kpiNoStatus(why(r.reason ?? '')) : T.kpiStatusWord(r.status));
    }
    if (r.old !== null) parts.push(T.kpiOld(r.old));
    if (r.unreadableRun === true) parts.push(T.kpiUnreadRun());
    console.log(`  ${r.name} (${r.kpi}) [${place}]: ${parts.join('; ')}`);
  }
  const warn = messages(locale).cli.warningLabel();
  if (status.unreadable.length > 0) {
    console.log(`${warn} ${T.kpiUnreadProcesses(status.unreadable.length, status.unreadable.map((p) => `${p.name} (${p.slug})`).join(', '))}`);
  }
  for (const { file, message } of status.problems) console.log(`${warn} ${file}: ${message}`);
}

function measurementText(m: LilaMeasurement, locale: Locale): string {
  const place = m.process === null ? agentToolMessages(locale).kpiWhole() : m.element === null ? (m.slug ?? m.process) : `${m.slug ?? m.process} › ${m.element}`;
  return `${m.date}  ${m.value}${m.unit === null ? '' : ` ${m.unit}`}  ${m.source}  [${place}]${m.unresolved === true ? ' (?)' : ''}${m.origin === null ? '' : `  ${m.origin}`}`;
}

function printWrite(result: LilaKpiWrite, locale: Locale, deletion: boolean): void {
  const counts = {
    added: result.added.length,
    replaced: result.replaced.length,
    unchanged: result.unchanged.length,
    deleted: deletion ? result.discarded.length : 0,
  };
  const state = !result.changed ? 'no-change' : result.dryRun ? 'dry-run' : 'written';
  console.log(agentToolMessages(locale).kpiWrite(`kpi/${result.kpi}`, counts, state));
  for (const { message } of result.warnings) console.log(`${messages(locale).cli.warningLabel()} ${message}`);
}

/** A header of a sheet, which may be a binary file, as a terminal can take it: controls escaped, cut at 100. */
function printable(text: string): string {
  const cut = text.length > 100 ? `${text.slice(0, 100)}…` : text;
  return cut.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

/** What `lila kpi import` prints without `--json`: each row written, each refusal, what was ignored, the summary. */
function printImport(result: LilaKpiSheetImport, locale: Locale): void {
  const T = agentToolMessages(locale);
  const warn = messages(locale).cli.warningLabel();
  const line = (action: string, r: LilaKpiSheetImport['added'][number]): void =>
    console.log(`${T.measurementRow(r.row)} ${action} kpi/${r.kpi}: ${measurementText(r, locale)}`);
  for (const r of result.added) line('add', r);
  for (const r of result.replaced) {
    line('replace', r);
    for (const old of r.discarded) console.log(`  ${T.kpiImportDiscarded(measurementText(old, locale))}`);
  }
  for (const r of result.refused) {
    // The message names the row; a `limit` has no column.
    console.error(`${r.message} [${r.reason}${r.column === undefined ? '' : `, ${r.column}`}]`);
  }
  for (const column of result.ignoredColumns) console.log(T.catalogImportIgnoredColumn('kpi-observation', printable(column)));
  for (const { message } of result.warnings) console.log(`${warn} ${message}`);
  console.log(T.kpiImportSummary(result.file, result.counts, result.dryRun ? 'dry-run' : result.written ? 'written' : 'no-change'));
}

/** `lila kpi export`: every measurement as a workbook or CSV. Writes only `--out`. */
async function exportCommand(args: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(args, { ...COMMON, out: { type: 'string' }, force: { type: 'boolean' } }, locale);
  const L = messages(lang).cli;
  if (positionals.length !== 1) return usageError('export', L.expectedPositionals('<project.lila>'), lang);
  const out = text(values.out);
  if (out === undefined) return usageError('export', L.processMissingOption('--out <file.xlsx|file.csv>'), lang);
  const format = tableFormatOf(out, lang);
  const { data, file: source, ...sheet } = await exportLilaKpiSheet({ file: positionals[0]!, format, persons: values.persons === true, locale: lang });
  const file = writeExportFile(out, data, { overwrite: values.force === true, source, locale: lang });
  return output(values.json === true, { file, project: source, ...sheet }, () => {
    const T = agentToolMessages(lang);
    console.log(T.kpiSheetExported(file, sheet.rows));
    for (const { kpi, column } of sheet.report.lossy) console.log(`${L.warningLabel()} ${T.tableReportLossy(`kpi/${kpi}`, column)}`);
    for (const { kpi, column, length } of sheet.report.tooLong) console.log(`${L.warningLabel()} ${T.tableReportTooLong(`kpi/${kpi}`, column, length)}`);
    if (sheet.unreadable.length > 0) {
      console.log(`${L.warningLabel()} ${T.kpiUnreadProcesses(sheet.unreadable.length, sheet.unreadable.map((p) => `${p.name} (${p.slug})`).join(', '))}`);
    }
    for (const { kpi, file, message } of sheet.leftOut) console.log(`${L.warningLabel()} ${T.kpiSheetLeftOut(`kpi/${kpi}`, file, message)}`);
  });
}

/** `lila kpi import`: exits `1` when any row was refused, the other rows applied all the same (as `lila catalog import`). */
async function importCommand(args: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(args, { ...COMMON, replace: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, locale);
  if (positionals.length !== 2) return usageError('import', messages(lang).cli.expectedPositionals('<project.lila> <sheet.xlsx|sheet.csv>'), lang);
  const [file, sheet] = positionals as [string, string];
  const result = await importLilaKpiSheet({
    file,
    sheet,
    replace: values.replace === true,
    dryRun: values['dry-run'] === true,
    persons: values.persons === true,
    locale: lang,
  });
  output(values.json === true, result, () => printImport(result, lang));
  return result.refused.length > 0 ? 1 : 0;
}

/** `lila kpi <status|measurements|measure|unmeasure|export|import>`. */
export async function dispatchKpiTools(args: readonly string[], locale: Locale): Promise<number> {
  const [sub, ...rest] = args;
  const C = messages(locale).cli;
  if (sub === undefined || sub === '--help' || sub === '-h') {
    console.log(C.usage());
    return sub === undefined ? 1 : 0;
  }
  if (!(SUBCOMMANDS as readonly string[]).includes(sub)) {
    console.error(C.unknownCommand(`kpi ${sub}`));
    console.error(C.usage());
    return 1;
  }

  if (sub === 'export') return exportCommand(rest, locale);
  if (sub === 'import') return importCommand(rest, locale);

  if (sub === 'status') {
    const { values, positionals, locale: lang } = parse(rest, { ...COMMON, process: PLACE.process, today: { type: 'string' } }, locale);
    if (positionals.length !== 1) return usageError(sub, messages(lang).cli.expectedPositionals('<project.lila>'), lang);
    const status = await lilaKpiStatus({
      file: positionals[0]!,
      process: text(values.process),
      today: text(values.today),
      persons: values.persons === true,
      locale: lang,
    });
    return output(values.json === true, status, () => printStatus(status, lang));
  }

  const options =
    sub === 'measurements'
      ? COMMON
      : sub === 'measure'
        ? {
            ...COMMON,
            ...PLACE,
            date: { type: 'string' },
            value: { type: 'string' },
            unit: { type: 'string' },
            source: { type: 'string' },
            origin: { type: 'string' },
            replace: { type: 'boolean' },
            'dry-run': { type: 'boolean' },
          } as const
        : ({ ...COMMON, ...PLACE, date: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' } } as const);
  const { values, positionals, locale: lang } = parse(rest, options, locale);
  const L = messages(lang).cli;
  if (positionals.length !== 2) return usageError(sub, L.expectedPositionals('<project.lila> <kpi id>'), lang);
  const [file, kpi] = positionals as [string, string];
  const target = { file, kpi, persons: values.persons === true, locale: lang };

  if (sub === 'measurements') {
    const list = await lilaKpiMeasurements(target);
    return output(values.json === true, list, () => {
      console.log(agentToolMessages(lang).kpiMeasurementsHeader(`kpi/${kpi}`, list.total, list.measurements.length));
      for (const m of list.measurements) console.log(`  ${measurementText(m, lang)}`);
    });
  }

  const dryRun = values['dry-run'] === true;
  const process = text(values.process);
  const element = text(values.element);
  if (sub === 'unmeasure') {
    const dates = Array.isArray(values.date) ? values.date.map(String) : [];
    if (dates.length === 0) return usageError(sub, L.processMissingOption('--date YYYY-MM-DD'), lang);
    const result = await deleteLilaKpiMeasurements({ ...target, keys: dates.map((date) => ({ process, element, date })), dryRun });
    return output(values.json === true, result, () => printWrite(result, lang, true));
  }

  const date = text(values.date);
  if (date === undefined) return usageError(sub, L.processMissingOption('--date YYYY-MM-DD'), lang);
  const raw = text(values.value);
  if (raw === undefined) return usageError(sub, L.processMissingOption('--value <n>'), lang);
  const origin = text(values.origin);
  const row = {
    process,
    element,
    date,
    // Text that is not a number stays text, for the engine to refuse.
    value: (raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw) as number,
    unit: text(values.unit),
    source: text(values.source) as 'manual' | 'observed' | undefined,
    // As in `catalog update`, "" removes it.
    origin: origin === '' ? null : origin,
  };
  const result = await recordLilaKpiMeasurements({ ...target, rows: [row], replace: values.replace === true, dryRun });
  return output(values.json === true, result, () => printWrite(result, lang, false));
}
