/**
 * `lila kpi status|measurements|measure|unmeasure` (#965): the CLI side of the MCP tools
 * `get_kpi_status`, `list_kpi_measurements`, `record_kpi_measurements` and
 * `delete_kpi_measurements`, over the same `@lila-modeler/engine/project-fs` functions; `--json`
 * prints what those tools return. Ids of persons are left out unless `--persons`.
 */
import { parse } from './cli-catalog.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  deleteLilaKpiMeasurements,
  lilaKpiMeasurements,
  lilaKpiStatus,
  recordLilaKpiMeasurements,
  type LilaKpiStatus,
  type LilaKpiWrite,
  type LilaMeasurement,
} from './project-fs/index.js';

const SUBCOMMANDS = ['status', 'measurements', 'measure', 'unmeasure'] as const;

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
  const slugs = new Map(Object.entries(status.slugs));
  const named = (at: { readonly process: string; readonly element?: string }): string => {
    const process = slugs.get(at.process) ?? at.process;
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

/** `lila kpi <status|measurements|measure|unmeasure>`. */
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
    const { slugs: _slugs, ...shown } = status;
    return output(values.json === true, shown, () => printStatus(status, lang));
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
