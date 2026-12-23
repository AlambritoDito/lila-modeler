/**
 * `lila export manual|risk-report` (#988): the CLI side of the MCP tools `export_manual` and
 * `export_risk_report`, over `exportReport`. Names and ids of persons are left out unless
 * `--persons`; the path goes to stdout and the notes to stderr.
 */
import { parse } from './cli-catalog.js';
import { alreadyWarned } from './cli-shared.js';
import { messages, type Locale } from './messages/index.js';
import { exportReport, writeExportFile, type ReportRequest } from './project-fs/exports.js';

export async function dispatchReportExport(kind: ReportRequest['kind'], argv: readonly string[], locale: Locale): Promise<number> {
  const options = {
    out: { type: 'string' }, format: { type: 'string' }, force: { type: 'boolean' }, persons: { type: 'boolean' }, locale: { type: 'string' },
    ...(kind === 'manual' ? { process: { type: 'string' as const, multiple: true as const } } : {}),
  } as const;
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  const usageError = (body: string): number => {
    console.error(C.commandError(`export ${kind}`, body));
    return 1;
  };
  if (positionals.length !== 2) return usageError(C.expectedPositionals('<project.lila>'));
  const out = values.out as string | undefined;
  if (out === undefined) return usageError(C.exportOutRequired(kind));
  const extension = /\.([a-z0-9]+)$/i.exec(out)?.[1]?.toLowerCase();
  const format = (values.format as string | undefined) ?? (extension === 'htm' ? 'html' : extension);
  if (format !== 'docx' && format !== 'html') return usageError(C.exportInvalidFormat((values.format as string | undefined) ?? '', 'docx, html'));
  const report = await exportReport({
    file: positionals[1]!,
    kind,
    format,
    processes: values.process as string[] | undefined,
    persons: values.persons === true,
    locale: lang,
  });
  const written = writeExportFile(out, report.data, { overwrite: values.force === true, source: report.file, locale: lang });
  console.log(`${format.toUpperCase()}: ${written}`);
  // #1147: a model already warned about on opening is not named again.
  for (const note of report.notes) if (!alreadyWarned(note)) console.error(note);
  return 0;
}
