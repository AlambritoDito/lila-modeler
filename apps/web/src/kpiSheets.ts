/**
 * The export of the KPI measurements (#971, RM-05 § 8.1): the engine's table of the document, written
 * by the engine. Nothing is added, left out or computed here.
 */
import {
  measurementTable, measurementTableCsv, measurementTableWorkbook, usageOfReadable,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import type { Locale } from '@lila-modeler/engine/messages';
import { ceder } from './RiskRegister';

export interface KpiSheet {
  readonly data: string | Uint8Array;
  /** Cells that lost text, or whose row was left out. */
  readonly incomplete: number;
  /** KPIs whose measurement file cannot be read: they have no row. */
  readonly unread: readonly string[];
}

export async function kpiSheet(document: ProjectDocument, format: 'xlsx' | 'csv', locale: Locale): Promise<KpiSheet> {
  const { index } = await usageOfReadable(document, { locale, pause: ceder });
  const table = await measurementTable(document, index);
  const written = format === 'csv' ? measurementTableCsv(table) : measurementTableWorkbook(table);
  return {
    data: 'text' in written ? written.text : written.bytes,
    incomplete: written.report.lossy.length + written.report.tooLong.length,
    unread: (document.problems ?? []).flatMap((p) => /^records\/kpi-observation\/(.*)\.json$/.exec(p.file)?.[1] ?? []),
  };
}
