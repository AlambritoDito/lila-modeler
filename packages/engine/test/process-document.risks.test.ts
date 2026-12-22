/** The "Risks and controls" section of the process document (#779), on the Risk Hotel. */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { parseBpmn, readAnnotations } from '../src/bpmn/index.js';
import { buildProcessDocument, toDocx, toHtml, type DocBlock, type ProcessDocumentInput } from '../src/process-document.js';
import type { Locale } from '../src/messages/index.js';
import { exportDocument } from '../src/project-fs/exports.js';
import { version } from '../src/version.js';
import { encodeLila, processesOf, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { hotelRepository } from './project/fixtures/hotel.js';
import { OVERBOOKING, RECONCILIATION, RISK_CATALOG, riskHotelRepository, withReferences } from './project/fixtures/risk-hotel.js';

async function inputOf(document: ProjectDocument, slug: string, locale: Locale = 'en'): Promise<ProcessDocumentInput> {
  const process = processesOf(document).find((p) => p.slug === slug)!;
  const xml = process.model.xml;
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml);
  const annotations = await readAnnotations(xml);
  return {
    ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
    title: process.name, date: '2026-12-08', locale, catalog: document.catalog,
  };
}

/** The blocks of the section as lines: `# heading`, `## scope`, `a | b` per table row, or the paragraph. */
function section(blocks: readonly DocBlock[], heading = 'Risks and controls'): string[] {
  const at = blocks.findIndex((b) => b.kind === 'heading' && b.level === 1 && b.text === heading);
  if (at < 0) return [];
  return blocks.slice(at).flatMap((block) => {
    if (block.kind === 'heading') return [`${'#'.repeat(block.level)} ${block.text}`];
    if (block.kind === 'table') return [block.headers, ...block.rows].map((row) => row.join(' | '));
    return block.kind === 'paragraph' ? [block.text] : [];
  });
}

const sectionOf = async (document: ProjectDocument, slug: string, locale: Locale = 'en', heading?: string): Promise<string[]> =>
  section(buildProcessDocument(await inputOf(document, slug, locale)).blocks, heading);

const RISKS = 'Risk | Owner | Inherent | Residual | Controls';
const CONTROLS = 'Control | Owner | Kind | Frequency | Key';

describe('the "Risks and controls" section (#779)', () => {
  test('Check-in: the process first, then each element in document order', async () => {
    expect(await sectionOf(await riskHotelRepository(), 'check-in')).toEqual([
      '# Risks and controls',
      '## The process',
      CONTROLS,
      'Daily booking reconciliation | Auditor | Detective | Daily | Key',
      '## Verify booking',
      RISKS,
      'Overbooking | Shift supervisor | 4 Likely × 3 Moderate = 12 (High) | 2 Unlikely × 3 Moderate = 6 (Medium) | Daily booking reconciliation',
      CONTROLS,
      'Deposit check at booking | Receptionist | Preventive | Per event | ',
      '## Take payment',
      RISKS,
      'Card fraud at the desk | Billing clerk | 3 Possible × 5 Severe = 15 (High) | not assessed | Card tokenisation',
      CONTROLS,
      'Card tokenisation | Billing clerk | Preventive | Continuous | Key',
    ]);
  });

  test('a missing scale, an unresolved id, a pair outside the scale and half a pair', async () => {
    const document = await riskHotelRepository();
    expect(await sectionOf(document, 'billing')).toEqual([
      '# Risks and controls',
      '## The process',
      RISKS,
      'Guest data leak | Auditor | scale not in catalog (3, 3) | scale not in catalog | Card tokenisation, control-h9m1ss1ng0c0 (not in catalog)',
      '## Issue invoice',
      RISKS,
      'risk-legacy (not in catalog) |  |  |  | ',
    ]);
    expect(await sectionOf(document, 'check-out')).toContain('Lost key cards |  | not placeable (6, 2) | 2 Unlikely × 2 Minor = 4 (Low) | ');
    expect(await sectionOf(document, 'archive')).toContain('Archived records lost | Auditor | 2 Unlikely × 4 Major = 8 (Medium) | not placeable | ');
  });

  test('Spanish headings and cells; ids and names untouched', async () => {
    const document = await riskHotelRepository();
    const checkIn = await sectionOf(document, 'check-in', 'es', 'Riesgos y controles');
    expect(checkIn.slice(0, 4)).toEqual([
      '# Riesgos y controles',
      '## El proceso',
      'Control | Responsable | Tipo | Frecuencia | Clave',
      'Daily booking reconciliation | Auditor | Detectivo | Diaria | Clave',
    ]);
    expect(checkIn).toContain('Card fraud at the desk | Billing clerk | 3 Possible × 5 Severe = 15 (High) | no evaluado | Card tokenisation');
    expect(await sectionOf(document, 'billing', 'es', 'Riesgos y controles')).toContain('risk-legacy (no está en el catálogo) |  |  |  | ');
  });

  test('the element lines stay, and HTML and Word carry the same tables', async () => {
    const document = await riskHotelRepository();
    const doc = buildProcessDocument(await inputOf(document, 'check-in'));
    const html = toHtml(doc);
    expect(html).toContain('<p><strong>lila:riskRef:</strong> Overbooking</p>');
    expect(html).toContain('<td>4 Likely × 3 Moderate = 12 (High)</td>');
    const xml = strFromU8(unzipSync(toDocx(doc))['word/document.xml']!);
    expect(xml).toContain('>4 Likely × 3 Moderate = 12 (High)</w:t>');
    expect(xml.match(/<w:tbl>/g)).toHaveLength(html.match(/<table>/g)!.length);
  });

  test('a name with U+FFFE and markup is escaped', async () => {
    const catalog = RISK_CATALOG.map((o) => (o.id === OVERBOOKING ? { ...o, name: 'Over￾<b>&' } : o));
    const doc = buildProcessDocument(await inputOf(await riskHotelRepository(catalog), 'check-in'));
    expect(toHtml(doc)).toContain('&lt;b&gt;&amp;</td>');
    const xml = strFromU8(unzipSync(toDocx(doc))['word/document.xml']!);
    expect(xml).toContain('>Over&lt;b&gt;&amp;</w:t>');
    expect(xml).not.toContain('￾');
  });

  test('no section without risk or control objects, or without references', async () => {
    const refsOnly = await withReferences(hotelRepository(), [['check-in', 'Task_Verify', { riskRef: [OVERBOOKING], controlRef: [RECONCILIATION] }]]);
    expect(await sectionOf(refsOnly, 'check-in')).toEqual([]);
    expect(await sectionOf(hotelRepository(RISK_CATALOG), 'archive')).toEqual([]);
  });

  test('a process without references keeps its bytes although the catalog holds risks', async () => {
    const bytes = async (document: ProjectDocument): Promise<string[]> => {
      const dir = mkdtempSync(join(tmpdir(), 'lila-779-'));
      try {
        const file = join(dir, 'h.lila');
        writeFileSync(file, encodeLila(document));
        return await Promise.all((['html', 'docx'] as const).map(async (format) => {
          const { data } = await exportDocument({ file, process: 'archive', format, date: '2026-12-08' });
          const text = typeof data === 'string' ? data : strFromU8(unzipSync(data)['word/document.xml']!);
          return createHash('sha256').update(text.replaceAll(version, 'X')).digest('hex');
        }));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    // The Risk Hotel without `Task_File`'s `riskRef`: the archive of the Hotel.
    expect(await bytes(hotelRepository(RISK_CATALOG))).toEqual(await bytes(hotelRepository()));
  });

  test('many elements on a risk with many controls stays bounded, quick and says what is left out', async () => {
    const controls = Array.from({ length: 30_000 }, (_, i): CatalogObject => ({ type: 'control', id: `control-n${i}`, name: `Control number ${i}`, revision: 1 }));
    const risk: CatalogObject = { type: 'risk', id: 'constructor', name: 'Everywhere', revision: 1, controlRefs: controls.map((c) => c.id) };
    const input = await inputOf(await riskHotelRepository(), 'check-in');
    const ids = Object.keys(input.ir.nodes);
    const annotations = Object.fromEntries(ids.map((id) => [id, { refs: { riskRef: ['constructor'] } }]));
    const one = buildProcessDocument({ ...input, annotations, catalog: [risk, ...controls] });
    const cell = section(one.blocks).find((line) => line.startsWith('Everywhere'))!;
    expect(cell).toMatch(/, and \d+ more$/);
    expect(cell.length).toBeLessThan(4_200);

    const refs = Array.from({ length: 30_000 }, (_, i) => `control-n${i}`);
    const many = Object.fromEntries(ids.map((id) => [id, { refs: { controlRef: refs } }]));
    const doc = buildProcessDocument({ ...input, annotations: many, catalog: controls });
    const lines = section(doc.blocks);
    expect(lines.at(-1)).toMatch(/^Truncated: \d+ more risk and control rows are not listed\.$/);
    const written = doc.blocks.flatMap((b) => (b.kind === 'table' ? b.rows : [])).length;
    expect(written + Number(lines.at(-1)!.match(/\d+/)![0])).toBe(30_000 * ids.length);
  }, 30_000);
});
