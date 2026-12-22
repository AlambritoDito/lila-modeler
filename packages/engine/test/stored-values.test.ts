/** A catalog value Lila has no word for, in the manual and the risk report (#1082). */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { annotateElement } from '../src/bpmn/index.js';
import { messages, type Locale } from '../src/messages/index.js';
import { toDocx, toHtml, type DocBlock, type ProcessDocument } from '../src/process-document.js';
import type { CatalogObject, ProjectDocument } from '../src/project/index.js';
import { buildRepositoryManual } from '../src/repository-manual.js';
import { buildRiskReport } from '../src/risk-report.js';
import { BEN_CARTER } from './project/fixtures/insights-hotel.js';
import { manualHotelRepository } from './project/fixtures/manual-hotel.js';

const DATE = '2026-12-22';
const CONTROL = 'Daily booking reconciliation';
/** Longer than a unit may be, so that it is an unknown value in a KPI's unit too. */
const LONG = 'zq9'.repeat(4_000);

/** The hotel with `value` in every enum field of a control and of a KPI that check-in reaches, and as the KPI's unit. */
async function repository(value: unknown, unit: unknown = value): Promise<ProjectDocument> {
  const hotel = await manualHotelRepository();
  const kpi: CatalogObject = { type: 'kpi', id: 'kpi-h0m1nut3s000', name: 'Minutes to check in', revision: 1, unit, direction: value, frequency: value, source: value };
  const catalog = hotel.catalog!.map((o) => (o.name === CONTROL ? ({ ...o, kind: value, method: value, frequency: value } as CatalogObject) : o));
  const xml = await annotateElement(hotel.model.xml, 'Task_Verify', { refs: { kpiRef: [kpi.id] } });
  return { ...hotel, model: { ...hotel.model, xml }, catalog: [...catalog, kpi] };
}

type Table = Extract<DocBlock, { kind: 'table' }>;
/** The cells under `header` of every row whose cell `key` is `name` (1 in the report), in every table of `doc`. */
const cells = (doc: ProcessDocument, name: string, header: string, key = 0): string[] =>
  doc.blocks.flatMap((block) => {
    if (block.kind !== 'table') return [];
    const at = (block as Table).headers.indexOf(header);
    return at < 0 ? [] : block.rows.filter((row) => row[key] === name).map((row) => row[at]!);
  });

async function both(document: ProjectDocument, locale: Locale, persons: boolean) {
  const options = { date: DATE, locale, persons };
  const manual = await buildRepositoryManual(document, { ...options, format: 'html' });
  const word = await buildRepositoryManual(document, { ...options, format: 'docx' });
  const report = await buildRiskReport(document, options);
  const written = [manual.doc, word.doc, report.doc]
    .flatMap((doc) => [toHtml(doc), ...Object.values(unzipSync(toDocx(doc))).map((bytes) => strFromU8(bytes))])
    .concat(manual.notes, word.notes, report.notes)
    .join('\n');
  return { manual: manual.doc, report: report.doc, written };
}

/** Every place that words one of the values: `[document, object, header]`. */
function places(C: ReturnType<typeof messages>['cli'], manual: ProcessDocument, report: ProcessDocument): string[][] {
  return [
    // The chapter's "Risks and controls" table and the Controls annex.
    cells(manual, CONTROL, C.docRiskKind()),
    cells(manual, CONTROL, C.docRiskFrequencyHeader()),
    cells(manual, CONTROL, C.riskReportColumn('method')),
    cells(manual, 'Minutes to check in', C.manualColumn('direction')),
    cells(manual, 'Minutes to check in', C.docRiskFrequencyHeader()),
    cells(manual, 'Minutes to check in', C.manualColumn('source')).slice(0, 1),
    cells(manual, 'Minutes to check in', C.manualColumn('measuredIn')),
    cells(report, CONTROL, C.docRiskKind(), 1),
    cells(report, CONTROL, C.riskReportColumn('method'), 1),
    cells(report, CONTROL, C.docRiskFrequencyHeader(), 1),
  ];
}

describe.each(['en', 'es'] as const)('a catalog value Lila has no word for, %s (#1082)', (locale) => {
  const C = messages(locale).cli;

  test('a person id with persons off reads as left out; no part has the id or the name', async () => {
    const { manual, report, written } = await both(await repository(BEN_CARTER), locale, false);
    for (const leak of [BEN_CARTER, 'Ben Carter']) expect(written).not.toContain(leak);
    for (const texts of places(C, manual, report)) {
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(text).toBe(C.docPersonOmitted());
    }
    // The chapter's table and the annex.
    expect(cells(manual, CONTROL, C.docRiskKind())).toHaveLength(2);
  });

  test.each([
    ['a token', 'zq9-token', false],
    ['a person’s name', 'Ben Carter', false],
    ['a person id, persons on', BEN_CARTER, true],
    ['constructor', 'constructor', false],
    ['__proto__', '__proto__', false],
    ['control characters', 'zq9\u0000\u0007\u001b\nzq9\uffff', false],
    ['a very long token', LONG, false],
    ['a number', 7, false],
    ['a list', ['zq9-token'], false],
  ])('%s is said in words, not dropped and not printed', async (_, value, persons) => {
    // A short text is a unit like any other; only an unreadable one (here, too long) is unknown.
    const { manual, report, written } = await both(await repository(value, LONG), locale, persons);
    for (const texts of places(C, manual, report)) {
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(text).toBe(C.docUnknownValue());
    }
    expect(written).not.toContain('zq9');
    // With persons on, the manual's People annex has the persons.
    if (!persons) expect(written).not.toContain('Ben Carter');
  });

  test('a readable unit is free text, printed as written', async () => {
    const { manual } = await both(await repository('daily', 'cases'), locale, false);
    expect(cells(manual, 'Minutes to check in', C.manualColumn('measuredIn'))).toEqual(['cases']);
    expect(cells(manual, CONTROL, C.docRiskFrequencyHeader())).toEqual([C.docRiskFrequency('daily'), C.docRiskFrequency('daily')]);
  });
});
