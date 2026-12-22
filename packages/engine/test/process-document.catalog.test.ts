/**
 * Process documents with catalog names (#733): the synthetic hotel of `project/fixtures/hotel.ts`
 * rendered with its catalog, and the same documents without it, which must not change.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { parseBpmn, readAnnotations } from '../src/bpmn/index.js';
import { buildProcessDocument, toDocx, toHtml, type ProcessDocumentInput } from '../src/process-document.js';
import { elementTable } from '../src/element-table.js';
import { messages } from '../src/messages/index.js';
import { exportDocument } from '../src/project-fs/exports.js';
import { version } from '../src/version.js';
import { REF_KINDS } from '../src/bpmn/annotate.js';
import { encodeLila, processesOf, updateCatalogObject, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, LEGACY_ROLE, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './project/fixtures/hotel.js';
import { manualHotelRepository } from './project/fixtures/manual-hotel.js';
import { LEGACY_RISK, OVERBOOKING, RECONCILIATION, riskHotelRepository, withReferences } from './project/fixtures/risk-hotel.js';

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

  test('reference lines read names by the type each expects; duplicates get the id; unknown types stay ids', async () => {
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
    expect(html).toContain(`<p><strong>Systems:</strong> Property management system, ${AUDITOR} (not in catalog)</p>`);
    expect(html).toContain('<p><strong>Documents:</strong> Registration form</p>');
    expect(html).toContain('<p><strong>Inputs:</strong> Registration form</p>');
    expect(html).toContain('<p><strong>Outputs:</strong> paper (not in catalog)</p>');
    expect(html).toContain(`R: Billing clerk, I: Auditor (${AUDITOR})`);
    // No risk in the catalog: the reference is not judged.
    expect(html).toContain('<p><strong>Risks:</strong> risk-1</p>');
    // With an object of that type the reference resolves like the others.
    const withRisk = toHtml(buildProcessDocument({ ...input, catalog: [...catalog, { type: 'risk', id: 'risk-2', name: 'Overbooking', revision: 1 }] }));
    expect(withRisk).toContain('<p><strong>Risks:</strong> risk-1 (not in catalog)</p>');
    // Without the catalog every line is the ids as written.
    const plain = toHtml(buildProcessDocument(input));
    expect(plain).toContain(`<p><strong>Systems:</strong> ${PMS}, ${AUDITOR}</p>`);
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

/** #1024: the process document says what the app says, never the tag of the file. */
describe('reference lines are labelled in words (#1024)', () => {
  test.each(['en', 'es'] as const)('every reference kind has a word, in HTML and in Word (%s)', async (locale) => {
    const refs = REF_KINDS.map((kind) => `<lila:${kind} ref="ref-${kind}" />`).join('');
    const xml = processesOf(hotelRepository())[0]!.model.xml
      .replace(`<lila:responsibility type="I" roleRef="${AUDITOR}" />`, `<lila:responsibility type="I" roleRef="${AUDITOR}" />${refs}`);
    const doc = buildProcessDocument({ ...(await inputOf(hotelRepository(), 'check-in', xml)), locale });
    const [html, word] = [toHtml(doc), wordText(toDocx(doc))];
    for (const kind of REF_KINDS) {
      const label = messages(locale).cli.manualRefKind(kind);
      // A kind without a word of its own reads as itself.
      expect(label, kind).not.toBe(kind);
      expect(html).toContain(`<p><strong>${label}:</strong> ref-${kind}</p>`);
      expect(word).toContain(`${label}: ref-${kind}\n`);
    }
    expect(html + word).not.toContain('lila:');
  });

  test('the exported documents of the manual hotel hold no tag, in either language', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lila-1024-'));
    try {
      const file = join(dir, 'h.lila');
      const repository = await manualHotelRepository();
      writeFileSync(file, encodeLila(repository));
      for (const { slug } of processesOf(repository)) {
        for (const locale of ['en', 'es'] as const) {
          const source = { file, process: slug, date: '2026-12-22', locale };
          expect((await exportDocument({ ...source, format: 'html' })).data, slug).not.toContain('lila:');
          expect(wordText((await exportDocument({ ...source, format: 'docx' })).data as Uint8Array), slug).not.toContain('lila:');
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * RM-03 § 9 (#770): knowing `risk` and `control` changes no document (apart from the section of #779,
 * which is cut off here). The hashes were computed with
 * the engine of `lote/a1-v2` before the types existed (912c71ef); the engine version is replaced by
 * `X` so that a release does not move them. Word is hashed by its `word/document.xml`.
 */
describe('documents are unchanged by the risk types (#770)', () => {
  const sha = (text: string): string => createHash('sha256').update(text.replaceAll(version, 'X')).digest('hex');
  // #1024 changed the labels of the reference lines; with the tags back the bytes are the same.
  const tagged = (text: string): string =>
    REF_KINDS.reduce((out, kind) => {
      const word = messages('en').cli.manualRefKind(kind);
      return out.replaceAll(`<strong>${word}:</strong>`, `<strong>lila:${kind}:</strong>`).replaceAll(`>${word}: </w:t>`, `>lila:${kind}: </w:t>`);
    }, text);
  // #779 added one section for repositories with risks or controls; without it the bytes are the same.
  const withoutRisks = {
    html: (text: string): string => text.replace(/\n<h2>Risks and controls<\/h2>[\s\S]*(?=\n<\/body>)/, ''),
    word: (xml: string): string =>
      xml.replace(/<w:p><w:pPr><w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Risks and controls<[\s\S]*(?=<w:sectPr>)/, ''),
  };
  const hashes = async (document: ProjectDocument, process: string): Promise<[string, string]> => {
    const dir = mkdtempSync(join(tmpdir(), 'lila-770-'));
    try {
      const file = join(dir, 'h.lila');
      writeFileSync(file, encodeLila(document));
      const data = async (format: 'html' | 'docx') => (await exportDocument({ file, process, format, date: '2026-12-08' })).data;
      return [
        sha(tagged(withoutRisks.html((await data('html')) as string))),
        sha(tagged(withoutRisks.word(strFromU8(unzipSync((await data('docx')) as Uint8Array)['word/document.xml']!)))),
      ];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const refsOnly = (): Promise<ProjectDocument> =>
    withReferences(hotelRepository(), [['check-in', 'Task_Verify', { riskRef: [OVERBOOKING], controlRef: [RECONCILIATION] }]]);

  test.each([
    ['check-in', '0e1d005b05fb86bc507ce60480b30c76aa14a6dcc08845e21c48a9182fd779d4', 'e264c80f4521788b8d9a5520a54759218a425c8774b487ede5c78ea350f1a2f4'],
    ['billing', '6ddf136d19bbd387cbcb3a0e36a3eabe1c2d6940eb3991d4f734fcc8f9bc18a6', 'f77a8c4dd65863cfdba5041d0ab34e598dc18532603e97419759b8630a5deb46'],
    ['check-out', '2c9410dc15241355a3fcce831fd24e9fe1aaf1409b0eca9db5a398c95be97e60', '4d2ca67cf610d195e621f911b394bf343b7722e66f4eb8df558b65f3ce38f932'],
    ['archive', '47f25dea687b6021cb2cac5b749ba74a9eb30a6e4e22e25c47916aec5b6e37c0', 'b3e7990a3eafa2a529e0f706def75d5fff5527cc6f906ccf10c272c1092cf91e'],
  ])('the Risk Hotel, %s', async (process, html, word) => {
    expect(await hashes(await riskHotelRepository(), process)).toEqual([html, word]);
  });

  test('the Hotel, without and with hand-typed riskRef/controlRef and no objects of those types', async () => {
    expect(await hashes(hotelRepository(), 'check-in')).toEqual([
      '4867095dc8c1dff1032b70d1da7681b094c10c0a1514bb670ffdc3f357abddec', '2c890790ad5a30c5da1d76686d617e7ef00f978576161bb64400536e2070259a',
    ]);
    expect(await hashes(await refsOnly(), 'check-in')).toEqual([
      'd5ac97add802756992c8c7cd6e599452c2b391c51c4799c0a1d9cc817bfe620d', 'e43eecae2fce2b7cd06c77f959c5457ea2b31c8f2378bd3bd007cbf58310cda3',
    ]);
  });

  test('billing marks the hand-typed riskRef, the catalog holding risks', async () => {
    const document = await riskHotelRepository();
    const html = toHtml(buildProcessDocument({ ...(await inputOf(document, 'billing')), catalog: document.catalog }));
    expect(html).toContain(`${LEGACY_RISK} (not in catalog)`);
  });

  test('the element table reads bare ids while the catalog holds no risk or control', async () => {
    const document = await refsOnly();
    const process = processesOf(document)[0]!;
    const table = elementTable(await inputOf(document, 'check-in'), { process: { slug: process.slug, name: process.name }, catalog: document.catalog, xml: process.model.xml });
    const row = table.rows.find((r) => r.id === 'Task_Verify')!;
    expect([row.riskRef.names, row.controlRef.names]).toEqual([[OVERBOOKING], [RECONCILIATION]]);
  });
});
