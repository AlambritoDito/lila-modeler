/**
 * The risk and control report (#987). Every figure and mark is compared with what the function that
 * the screen calls returns for the same repository.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { messages, type Locale } from '../src/messages/index.js';
import { toDocx, toHtml, type DocBlock } from '../src/process-document.js';
import {
  processesOf,
  repositorySummary,
  riskControlMatrix,
  roleHolders,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
import { buildRiskReport, type RiskReportOptions } from '../src/risk-report.js';
import { syntheticOrg } from './fixtures/synthetic-org.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { leakyHotelRepository } from './project/fixtures/manual-hotel.js';
import { leakyHotelRepository as wrongTypeHotel } from './project/fixtures/insights-leaky.js';
import { BEN_CARTER, INSIGHTS_CATALOG, insightsHotelRepository } from './project/fixtures/insights-hotel.js';
import { CONTROL_MISSING, LEGACY_RISK, SCALE_5X5 } from './project/fixtures/risk-hotel.js';
import { versionsHotel } from './project/fixtures/versions-hotel.js';

const DATE = '2026-12-22';
const build = async (document: ProjectDocument, options: Partial<RiskReportOptions> = {}) =>
  buildRiskReport(document, { date: DATE, ...options });

type Table = Extract<DocBlock, { kind: 'table' }>;

/** The blocks under the level 1 (or 2) heading `title`, up to the next heading of that level or above. */
function section(blocks: readonly DocBlock[], title: string): readonly DocBlock[] {
  const from = blocks.findIndex((b) => b.kind === 'heading' && b.text === title);
  expect(from, title).toBeGreaterThanOrEqual(0);
  const level = (blocks[from] as { level: number }).level;
  const rest = blocks.slice(from + 1);
  const to = rest.findIndex((b) => b.kind === 'heading' && b.level <= level);
  return to < 0 ? rest : rest.slice(0, to);
}
const tables = (blocks: readonly DocBlock[], title: string): Table[] => section(blocks, title).filter((b) => b.kind === 'table');
const rows = (blocks: readonly DocBlock[], title: string) => tables(blocks, title).flatMap((t) => t.rows);
const paragraphs = (blocks: readonly DocBlock[]): string[] => blocks.flatMap((b) => (b.kind === 'paragraph' ? [b.text] : []));
/** Every part of the `.docx` and the whole HTML, as one text. */
const written = (doc: Parameters<typeof toDocx>[0]): string =>
  `${Object.values(unzipSync(toDocx(doc))).map((bytes) => strFromU8(bytes)).join('\n')}\n${toHtml(doc)}`;

const notChecked = (): never => {
  throw new Error('not checked');
};

const SECTIONS = ['Summary', 'Risk register', 'Risk–control matrix', 'Controls', 'Coverage gaps', 'Risks without assessment'];

describe('the Insights Hotel (#987)', () => {
  test('the summary reads the figures of the views on screen', async () => {
    const document = await insightsHotelRepository();
    const { doc, notes } = await build(document);
    const summary = await repositorySummary(document);
    const matrix = riskControlMatrix(document.catalog!);
    const uncontrolled = summary.elementsWithUncontrolledRisk.checked ? summary.elementsWithUncontrolledRisk : notChecked();
    const unassessed = summary.risksWithoutAssessment.checked ? summary.risksWithoutAssessment : notChecked();
    expect(notes).toEqual([]);
    expect(rows(doc.blocks, 'Summary').map((r) => r[1])).toEqual([
      String(matrix.risks.length),
      String(matrix.controls.length),
      String(matrix.risksWithoutControls.length),
      `${uncontrolled.rows.length} of ${uncontrolled.examined}`,
      `${unassessed.rows.length} of ${unassessed.examined}`,
    ]);
    expect(rows(doc.blocks, 'Summary').map((r) => r[1])).toEqual(['6', '4', '2', '4 of 6', '3 of 6']);
    expect(doc.blocks.flatMap((b) => (b.kind === 'heading' && b.level === 1 ? [b.text] : []))).toEqual(SECTIONS);
  });

  test('register and matrix', async () => {
    const document = await insightsHotelRepository();
    const { doc } = await build(document);
    const matrix = riskControlMatrix(document.catalog!);
    const register = rows(doc.blocks, 'Risk register');
    expect(register.map((r) => r[1])).toEqual(matrix.risks.map((r) => r.id));
    expect(register).toHaveLength(6);
    const row = (name: string) => register.find((r) => r[0] === name)!;
    expect(row('Card fraud at the desk').slice(2, 7)).toEqual(['Billing clerk', '3 × 5 = 15 (High)', 'not assessed', 'undated', 'Card tokenisation']);
    expect(row('Guest data leak')[3]).toBe('scale not in catalog');
    expect(row('Guest data leak')[6]).toBe(`Card tokenisation; ${CONTROL_MISSING} (not in catalog)`);
    expect(row('Lost key cards')[2]).toBe('None');
    expect(row('Archived records lost')[1]).toBe('constructor');
    // Two processes reference Overbooking's control.
    expect(rows(doc.blocks, 'Controls').find((r) => r[1] === 'Daily booking reconciliation')!.slice(3)).toEqual([
      'Detective', 'Manual', 'Daily', 'yes', 'Auditor', 'Overbooking', 'Check-in',
    ]);
    expect(rows(doc.blocks, 'Controls').find((r) => r[1] === 'Key card audit')!.slice(6)).toEqual(['Not set', 'None', 'None', 'None']);

    expect(paragraphs(section(doc.blocks, 'Risk–control matrix'))[1]).toBe(matrix.controls.map((c, at) => `C${at + 1} = ${c.name}`).join('; '));
    const [grid] = tables(doc.blocks, 'Risk–control matrix');
    expect(grid!.headers).toEqual(['Risk', 'C1', 'C2', 'C3', 'C4']);
    expect(grid!.rows.map((r) => r[0])).toEqual(matrix.risks.map((r) => r.name));
    expect(grid!.rows.map((r) => r.slice(1).map((mark) => mark === 'x'))).toEqual(matrix.cells);
    expect(rows(doc.blocks, 'Controls').map((r) => [r[0], r[2]])).toEqual(matrix.controls.map((c, at) => [`C${at + 1}`, c.id]));
  });

  test('gaps and risks without assessment', async () => {
    const { doc } = await build(await insightsHotelRepository());
    expect(rows(doc.blocks, 'Risks without a control').map((r) => r[1]).sort()).toEqual(['constructor', 'risk-h3l0stk3yc4d']);
    expect(rows(doc.blocks, 'Elements with a risk and no control').map((r) => [r[0], r[2]])).toEqual([
      ['Billing', 'Guest data leak'],
      ['Billing', `${LEGACY_RISK} (not in catalog)`],
      ['Check-out', 'Lost key cards'],
      ['Archive', 'Archived records lost'],
    ]);
    expect(rows(doc.blocks, 'Controls on no risk').map((r) => r[1])).toEqual(['Key card audit']);
    expect(rows(doc.blocks, 'References to a risk or control that does not exist').map((r) => r.slice(0, 3))).toEqual([
      ['Risk', LEGACY_RISK, 'Billing'],
      ['Control', CONTROL_MISSING, 'Catalog: Guest data leak'],
    ]);
    expect(rows(doc.blocks, 'Risks without assessment').map((r) => [r[0], r[2], r[3], r[4]])).toEqual([
      ['Guest data leak', 'scale not in catalog', '—', 'scale not in catalog'],
      ['Lost key cards', 'not placeable', 'a value is outside the scale', '2 × 2 = 4 (Low)'],
      ['No-show without deposit', 'not assessed', '—', 'not assessed'],
    ]);
  });

  test('a repository without risks or controls has every section, and no empty table', async () => {
    const catalog = INSIGHTS_CATALOG.filter((o) => o.type !== 'risk' && o.type !== 'control');
    const hotel = await insightsHotelRepository(catalog);
    // Without the references of the models too: nothing is left to report.
    const processes = processesOf(hotel).map((p) => ({
      ...p,
      model: { ...p.model, xml: p.model.xml.replace(/<lila:(riskRef|controlRef)\b[^>]*\/>/g, '') },
    }));
    const { doc } = await build(withProcesses(hotel, processes, { repository: true }));
    for (const title of SECTIONS.slice(1)) {
      expect(paragraphs(section(doc.blocks, title)), title).toContain('None');
    }
    expect(doc.blocks.every((b) => b.kind !== 'table' || b.rows.length > 0)).toBe(true);
    expect(rows(doc.blocks, 'Summary').map((r) => r[1])).toEqual(['0', '0', '0', '0 of 0', '0 of 0']);
  });

  test.each<Locale>(['en', 'es'])('persons off (%s): no name or id of a person in any part', async (locale) => {
    const C = messages(locale).cli;
    for (const document of [await leakyHotelRepository(), await wrongTypeHotel('person-ben-carter'), await wrongTypeHotel()]) {
      const { doc, notes } = await build(document, { locale });
      const file = `${written(doc)}\n${notes.join('\n')}`;
      expect(file).not.toMatch(/Ben Carter|Dana Kowal|person-h2b3nc4rt3r5|person-h4d4n4k0w4l7|person-ben-carter/);
      expect(paragraphs(doc.blocks)).toContain(C.riskReportFreeText());
      expect(file).toContain(C.docPersonOmitted());
      expect(doc.blocks.some((b) => b.kind === 'heading' && b.text === C.riskReportSection('holders'))).toBe(false);
    }
    const { doc } = await build(await leakyHotelRepository(), { locale });
    const register = rows(doc.blocks, C.riskReportSection('register'));
    expect(register.find((r) => r[0] === 'Overbooking')![2]).toBe(C.docPersonOmitted());
  });

  test('persons on: who holds the owner roles, as `roleHolders` finds them', async () => {
    const document = await insightsHotelRepository();
    const { doc } = await build(document, { persons: true });
    expect(paragraphs(doc.blocks)).not.toContain(messages('en').cli.riskReportFreeText());
    const holders = rows(doc.blocks, 'Who holds the owner roles');
    expect(holders.find((r) => r[0] === 'Receptionist')![1]).toBe('Ben Carter; Dana Kowal');
    expect(roleHolders(document.catalog!, RECEPTIONIST).persons.map((p) => p.name)).toEqual(['Ben Carter', 'Dana Kowal']);
    expect(holders.filter((r) => r[1] !== 'None')).toHaveLength(1);
    expect(holders.map((r) => r[0])).toEqual(['Auditor', 'Billing clerk', 'Receptionist', 'Shift supervisor']);
    const leaky = await build(await wrongTypeHotel(BEN_CARTER), { persons: true });
    // A person of the catalog written as an owner or a control is named as one, not as missing.
    expect(rows(leaky.doc.blocks, 'Risk register').find((r) => r[1] === 'risk-h1c4rdfr4ud0')![2]).toBe('Ben Carter (a person)');
    expect(written(leaky.doc)).not.toContain(`${BEN_CARTER} (not in catalog)`);
  });

  test('a version 1 project is refused', async () => {
    const hotel = await insightsHotelRepository([]);
    const project: ProjectDocument = { ...hotel, formatVersion: undefined, catalog: undefined, processes: undefined } as ProjectDocument;
    await expect(build(project)).rejects.toThrow(messages('en').cli.riskReportNeedsCatalog());
  });

  test('a model that cannot be read: written, marked incomplete, the parser message in the notes only', async () => {
    const hotel = await insightsHotelRepository();
    const processes = processesOf(hotel).map((p) =>
      p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<bpmn:task' } } : p);
    const { doc, notes } = await build(withProcesses(hotel, processes, { repository: true }));
    const incomplete = messages('en').cli.riskReportIncomplete('Billing');
    for (const title of ['Summary', 'Risk register', 'Controls', 'Elements with a risk and no control']) {
      expect(paragraphs(section(doc.blocks, title)), title).toContain(incomplete);
    }
    expect(notes).toHaveLength(1);
    const message = notes[0]!.slice(notes[0]!.indexOf('incomplete: ') + 'incomplete: '.length);
    expect(message.length).toBeGreaterThan(5);
    expect(written(doc)).not.toContain(message);
    expect(notes[0]).toBe(messages('en').cli.riskReportUnreadable('Billing', 'billing', message));
  });

  test.each([250, 1_000])('a name of %i unbroken characters wraps inside fixed columns', async (length) => {
    const long = 'W'.repeat(length);
    const catalog = INSIGHTS_CATALOG.map((o) => (o.type === 'risk' || o.type === 'control' || o.type === 'role' ? { ...o, name: `${long}${o.id}` } : o));
    const { doc } = await build(await insightsHotelRepository(catalog));
    const all = doc.blocks.filter((b): b is Table => b.kind === 'table');
    expect(all.every((t) => t.widths?.length === t.headers.length)).toBe(true);
    const html = toHtml(doc);
    expect(html).toContain('<main style="overflow-wrap:anywhere">');
    expect(html.match(/<table style="table-layout:fixed"><colgroup>/g)).toHaveLength(all.length);
    // In Word the columns take the same shares: the name of the matrix is the widest.
    const grids = [...strFromU8(unzipSync(toDocx(doc))['word/document.xml']!).matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)]
      .map((m) => [...m[1]!.matchAll(/w:w="(\d+)"/g)].map((c) => Number(c[1])));
    const matrix = grids[all.findIndex((t) => t.headers.includes('C1'))]!;
    expect(matrix[0]).toBeGreaterThan(3 * matrix[1]!);
  });

  test('both formats: landscape run, repeated headers, the same bytes twice', async () => {
    const { doc } = await build(await insightsHotelRepository(), { locale: 'es' });
    const parts = unzipSync(toDocx(doc));
    const xml = strFromU8(parts['word/document.xml']!);
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(3);
    expect(xml.match(/w:orient="landscape"/g)).toHaveLength(1);
    expect(xml.match(/<w:tblHeader\/>/g)).toHaveLength(doc.blocks.filter((b) => b.kind === 'table').length);
    expect(toDocx(doc)).toEqual(toDocx((await build(await insightsHotelRepository(), { locale: 'es' })).doc));
    expect(toHtml(doc)).toContain('Informe de riesgos y controles');
  });
});

/** `risks` risks that each list one of `controls` controls, added to `catalog`. */
function withRisks(catalog: readonly CatalogObject[], risks: number, controls: number): CatalogObject[] {
  const id = (type: string, n: number) => `${type}-added${String(n).padStart(7, '0')}`;
  return [
    ...catalog,
    ...Array.from({ length: controls }, (_, n): CatalogObject => ({ type: 'control', id: id('control', n), name: `Added control ${n}`, revision: 1 })),
    ...Array.from({ length: risks }, (_, n): CatalogObject => ({
      type: 'risk', id: id('risk', n), name: `Added risk ${n}`, revision: 1, scaleRef: SCALE_5X5,
      controlRefs: controls === 0 ? [] : [id('control', n % controls)], inherentLikelihood: 1 + (n % 5), inherentImpact: 1 + (n % 4),
    })),
  ];
}

describe('size (#987)', () => {
  test('20 controls give matrix tables of 8, 8 and 4 control columns', async () => {
    const { doc } = await build(await insightsHotelRepository(withRisks(INSIGHTS_CATALOG, 3, 16)));
    const grids = tables(doc.blocks, 'Risk–control matrix');
    expect(grids.map((t) => t.headers.length - 1)).toEqual([8, 8, 4]);
    expect(grids.every((t) => t.headers[0] === 'Risk' && t.rows.length === 9)).toBe(true);
    expect(grids[2]!.headers.slice(1)).toEqual(['C17', 'C18', 'C19', 'C20']);
  });

  test('over 20,000 cells the matrix is a sentence', async () => {
    const { doc } = await build(await insightsHotelRepository(withRisks(INSIGHTS_CATALOG, 195, 96)));
    expect(tables(doc.blocks, 'Risk–control matrix')).toEqual([]);
    expect(paragraphs(section(doc.blocks, 'Risk–control matrix'))).toEqual([messages('en').cli.riskReportMatrixTooLarge(201, 100)]);
  });

  test('over the size limit of the risk exports: a RangeError', async () => {
    const catalog = withRisks(INSIGHTS_CATALOG, 2_000, 1).map((o) => (o.id.startsWith('control-added') ? { ...o, name: 'x'.repeat(30_000) } : o));
    await expect(build(await insightsHotelRepository(catalog))).rejects.toThrow(RangeError);
  });

  test('synthetic-org-l with 500 risks and 500 controls, in under 10 s', async () => {
    const org = syntheticOrg('l');
    const scale = INSIGHTS_CATALOG.filter((o) => o.id === SCALE_5X5);
    const document: ProjectDocument = { ...org, catalog: withRisks([...org.catalog!, ...scale], 500, 500) };
    const start = performance.now();
    const { doc } = await build(document);
    const [docx, html] = [toDocx(doc), toHtml(doc)];
    const elapsed = performance.now() - start;
    console.log(`risk report, synthetic-org-l: ${elapsed.toFixed(0)} ms, docx ${docx.length} B, html ${html.length} B`);
    expect(rows(doc.blocks, 'Risk register')).toHaveLength(500);
    expect(elapsed).toBeLessThan(10_000);
  }, 60_000);
});

test('with a saved version, the report says after «Generated by» that it is made from the working drafts (#1230)', async () => {
  const { document, cards } = await versionsHotel();
  const without = paragraphs((await build(document)).doc.blocks);
  const withVersions = paragraphs((await build({ ...document, versions: cards })).doc.blocks);
  const at = without.findIndex((text) => text.startsWith('Generated by'));
  expect(withVersions).toEqual(without.toSpliced(at + 1, 0, 'Made from the working drafts, not from saved versions.'));
});
