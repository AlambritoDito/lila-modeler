/**
 * Process documents with catalog names (#733): the synthetic hotel of `project/fixtures/hotel.ts`
 * rendered with its catalog, and the same documents without it, which must not change.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { parseBpmn, readAnnotations } from '../src/bpmn/index.js';
import { buildProcessDocument, toDocx, toHtml, type ProcessDocumentInput } from '../src/process-document.js';
import { processesOf, updateCatalogObject, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, LEGACY_ROLE, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './project/fixtures/hotel.js';

const ROLE_IDS = [RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR];

/** The document input of one process of `document`, without the catalog. */
async function inputOf(document: ProjectDocument, slug: string, xml?: string): Promise<ProcessDocumentInput> {
  const process = processesOf(document).find((p) => p.slug === slug)!;
  const source = xml ?? process.model.xml;
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(source);
  const annotations = await readAnnotations(source);
  return { ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: process.name, date: '2026-12-07' };
}

/** The text of the paragraphs of the Word body, one per line, tags dropped. */
const wordText = (bytes: Uint8Array): string =>
  strFromU8(unzipSync(bytes)['word/document.xml']!).replaceAll('</w:p>', '\n').replace(/<[^>]+>/g, '');

/** The responsibilities lines of an HTML document. */
const responsibilityLines = (html: string): string[] => html.split('\n').filter((line) => line.includes('(RACI):</strong>'));

describe('process document with a catalog (#733)', () => {
  test('Check-in reads role names in HTML and in Word, and no role id in the responsibilities', async () => {
    const document = hotelRepository();
    const doc = buildProcessDocument({ ...(await inputOf(document, 'check-in')), catalog: document.catalog });
    const html = toHtml(doc);
    expect(responsibilityLines(html)).toEqual([
      '<p><strong>Responsibilities (RACI):</strong> R: Receptionist</p>',
      '<p><strong>Responsibilities (RACI):</strong> R: Receptionist, A: Shift supervisor</p>',
      '<p><strong>Responsibilities (RACI):</strong> R: Billing clerk, I: Auditor</p>',
    ]);
    expect(html.indexOf('<h3>Verify booking</h3>')).toBeLessThan(html.indexOf('R: Receptionist, A: Shift supervisor'));
    const word = wordText(toDocx(doc));
    expect(word).toContain('Responsibilities (RACI): R: Receptionist, A: Shift supervisor\n');
    for (const id of ROLE_IDS) {
      expect(html).not.toContain(id);
      expect(word).not.toContain(id);
    }
  });

  test('Billing marks the id that is not in the catalog, in English and in Spanish', async () => {
    const document = hotelRepository();
    const input = await inputOf(document, 'billing');
    const en = toHtml(buildProcessDocument({ ...input, catalog: document.catalog }));
    expect(responsibilityLines(en)).toEqual([`<p><strong>Responsibilities (RACI):</strong> R: Billing clerk, C: ${LEGACY_ROLE} (not in catalog)</p>`]);
    const es = buildProcessDocument({ ...input, locale: 'es', catalog: document.catalog });
    expect(toHtml(es)).toContain(`<p><strong>Responsabilidades (RACI):</strong> R: Billing clerk, C: ${LEGACY_ROLE} (no está en el catálogo)</p>`);
    expect(wordText(toDocx(es))).toContain(`R: Billing clerk, C: ${LEGACY_ROLE} (no está en el catálogo)\n`);
  });

  test('a rename shows in the rebuilt document and leaves the BPMN alone', async () => {
    const document = hotelRepository();
    const renamed = updateCatalogObject(document, { id: RECEPTIONIST, name: 'Front desk agent', baseRevision: 1 }).document;
    expect(processesOf(renamed).map((p) => p.model.xml)).toEqual(processesOf(document).map((p) => p.model.xml));
    const html = toHtml(buildProcessDocument({ ...(await inputOf(renamed, 'check-in')), catalog: renamed.catalog }));
    expect(html).toContain('R: Front desk agent, A: Shift supervisor');
    expect(html).not.toContain('Receptionist');
  });

  test('lila:*Ref lines read names by the type each expects; duplicates get the id; unknown types stay ids', async () => {
    const document = hotelRepository();
    const PMS = 'system-h9pm5s2y8t1m';
    const FORM = 'document-h0rg1f4m7x3d';
    const TWIN = 'role-h1tw1n6c0p9y';
    const catalog: CatalogObject[] = [
      ...HOTEL_CATALOG,
      { type: 'system', id: PMS, name: 'Property management system', revision: 1 },
      { type: 'document', id: FORM, name: 'Registration form', revision: 1 },
      // A second role named as the auditor, and a role that has the system's id: never a system.
      { type: 'role', id: TWIN, name: 'Auditor', revision: 1 },
    ];
    const refs =
      `<lila:systemRef ref="${PMS}" /><lila:systemRef ref="${AUDITOR}" /><lila:documentRef ref="${FORM}" />` +
      `<lila:riskRef ref="risk-1" /><lila:input ref="${FORM}" /><lila:output ref="paper" />`;
    const xml = processesOf(document)[0]!.model.xml
      .replace(`<lila:responsibility type="I" roleRef="${AUDITOR}" />`, `<lila:responsibility type="I" roleRef="${AUDITOR}" />${refs}`);
    const input = await inputOf(document, 'check-in', xml);
    const html = toHtml(buildProcessDocument({ ...input, catalog }));
    expect(html).toContain(`<p><strong>lila:systemRef:</strong> Property management system, ${AUDITOR} (not in catalog)</p>`);
    expect(html).toContain('<p><strong>lila:documentRef:</strong> Registration form</p>');
    expect(html).toContain('<p><strong>lila:input:</strong> Registration form</p>');
    expect(html).toContain('<p><strong>lila:output:</strong> paper (not in catalog)</p>');
    expect(html).toContain(`R: Billing clerk, I: Auditor (${AUDITOR})`);
    // No risk in the catalog: the reference is not judged.
    expect(html).toContain('<p><strong>lila:riskRef:</strong> risk-1</p>');
    // With an object of that type the reference resolves like the others.
    const withRisk = toHtml(buildProcessDocument({ ...input, catalog: [...catalog, { type: 'risk', id: 'risk-2', name: 'Overbooking', revision: 1 }] }));
    expect(withRisk).toContain('<p><strong>lila:riskRef:</strong> risk-1 (not in catalog)</p>');
    // Without the catalog every line is the ids as written.
    const plain = toHtml(buildProcessDocument(input));
    expect(plain).toContain(`<p><strong>lila:systemRef:</strong> ${PMS}, ${AUDITOR}</p>`);
    expect(plain).toContain(`<p><strong>Responsibilities (RACI):</strong> R: ${BILLING_CLERK}, I: ${AUDITOR}</p>`);
  });

  test('without a catalog the document is the ids as written, same bytes as before', async () => {
    const document = hotelRepository();
    const input = await inputOf(document, 'check-in');
    const doc = buildProcessDocument(input);
    expect(doc).toEqual(buildProcessDocument({ ...input, catalog: undefined }));
    expect(responsibilityLines(toHtml(doc))).toEqual([
      `<p><strong>Responsibilities (RACI):</strong> R: ${RECEPTIONIST}</p>`,
      `<p><strong>Responsibilities (RACI):</strong> R: ${RECEPTIONIST}, A: ${SHIFT_SUPERVISOR}</p>`,
      `<p><strong>Responsibilities (RACI):</strong> R: ${BILLING_CLERK}, I: ${AUDITOR}</p>`,
    ]);
    // The catalog changes texts only: same blocks, in the same order.
    const named = buildProcessDocument({ ...input, catalog: document.catalog });
    expect(named.blocks.map((b) => b.kind)).toEqual(doc.blocks.map((b) => b.kind));
    expect(Object.keys(unzipSync(toDocx(named)))).toEqual(Object.keys(unzipSync(toDocx(doc))));
  });
});
