/** The "Risks and controls" section of the process document (#779), on the Risk Hotel. */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { parseBpmn, readAnnotations } from '../src/bpmn/index.js';
import { buildProcessDocument, toDocx, toHtml, type DocBlock, type ProcessDocumentInput } from '../src/process-document.js';
import { messages, type Locale } from '../src/messages/index.js';
import { exportDocument } from '../src/project-fs/exports.js';
import { version } from '../src/version.js';
import {
  encodeLila,
  processesOf,
  processRegister,
  usageIndex,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
} from '../src/project/index.js';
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

  test('without risk objects an unknown risk id still says it is not in the catalog', async () => {
    const controlsOnly = RISK_CATALOG.filter((o) => o.type !== 'risk');
    expect(await sectionOf(await riskHotelRepository(controlsOnly), 'archive')).toContain('constructor (not in catalog) |  |  |  | ');
  });

  test('the truncation line reads right for one row, in both languages', () => {
    expect(messages('en').cli.docRiskTruncated(1)).toBe('Truncated: 1 more risk and control row is not listed.');
    expect(messages('es').cli.docRiskTruncated(1)).toBe('Truncado: no se lista 1 fila más de riesgos y controles.');
  });
});

/** Two pools; `refs(id)` is the XML of the references each element holds. */
function pooled(refs: (id: string) => string): string {
  const x = (id: string): string => `<bpmn:extensionElements>${refs(id)}</bpmn:extensionElements>`;
  const flow = (id: string, from: string, to: string): string => `<bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">${x(id)}</bpmn:sequenceFlow>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs" targetNamespace="x">
  <bpmn:collaboration id="Collab">
    <bpmn:participant id="Pool" name="Hotel" processRef="P1">${x('Pool')}</bpmn:participant>
    <bpmn:participant id="Other" name="Guest" processRef="P2">${x('Other')}</bpmn:participant>
    <bpmn:messageFlow id="Message" sourceRef="Far" targetRef="Task_A">${x('Message')}</bpmn:messageFlow>
    <bpmn:group id="Group">${x('Group')}</bpmn:group>
  </bpmn:collaboration>
  <bpmn:process id="P1" isExecutable="true">${x('P1')}
    <bpmn:laneSet id="Lanes">
      <bpmn:lane id="Lane_1" name="Front desk">${x('Lane_1')}<bpmn:flowNodeRef>Start</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_A</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="Lane_2">${x('Lane_2')}<bpmn:flowNodeRef>Sub</bpmn:flowNodeRef><bpmn:flowNodeRef>Empty</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_B</bpmn:flowNodeRef><bpmn:flowNodeRef>End</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start">${x('Start')}<bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Task_A" name="Check">${x('Task_A')}<bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
    <bpmn:subProcess id="Sub" name="Stay">${x('Sub')}<bpmn:incoming>F2</bpmn:incoming><bpmn:outgoing>F3</bpmn:outgoing>
      <bpmn:startEvent id="In">${x('In')}<bpmn:outgoing>F4</bpmn:outgoing></bpmn:startEvent>
      <bpmn:endEvent id="Out">${x('Out')}<bpmn:incoming>F4</bpmn:incoming></bpmn:endEvent>
      ${flow('F4', 'In', 'Out')}
    </bpmn:subProcess>
    <bpmn:task id="Task_B" name="Check">${x('Task_B')}<bpmn:incoming>F3</bpmn:incoming><bpmn:outgoing>F5</bpmn:outgoing></bpmn:task>
    <bpmn:endEvent id="End">${x('End')}<bpmn:incoming>F5</bpmn:incoming></bpmn:endEvent>
    <bpmn:subProcess id="Empty" name="Later">${x('Empty')}</bpmn:subProcess>
    ${flow('F1', 'Start', 'Task_A')}${flow('F2', 'Task_A', 'Sub')}${flow('F3', 'Sub', 'Task_B')}${flow('F5', 'Task_B', 'End')}
    <bpmn:dataObject id="Data" />
    <bpmn:dataObjectReference id="DataRef" name="Form" dataObjectRef="Data">${x('DataRef')}</bpmn:dataObjectReference>
    <bpmn:dataStoreReference id="Store" name="Bookings">${x('Store')}</bpmn:dataStoreReference>
    <bpmn:textAnnotation id="Note">${x('Note')}<bpmn:text>note</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="Link" sourceRef="Task_A" targetRef="Note">${x('Link')}</bpmn:association>
  </bpmn:process>
  <bpmn:process id="P2" isExecutable="false">${x('P2')}<bpmn:task id="Far" name="Ask">${x('Far')}</bpmn:task></bpmn:process>
</bpmn:definitions>`;
}

describe('the section and pools, lanes and other elements without a section (#779)', () => {
  const RISK_IDS = RISK_CATALOG.filter((o) => o.type === 'risk').map((o) => o.id);
  const CONTROL_IDS = RISK_CATALOG.filter((o) => o.type === 'control').map((o) => o.id);
  const nameOf = (id: string): string => RISK_CATALOG.find((o) => o.id === id)?.name ?? `${id} (not in catalog)`;
  const xmlRefs = (risks: readonly string[], controls: readonly string[]): string =>
    risks.map((r) => `<lila:riskRef ref="${r}" />`).join('') + controls.map((c) => `<lila:controlRef ref="${c}" />`).join('');

  async function repositoryOf(xml: string): Promise<ProjectDocument> {
    const base = await riskHotelRepository();
    const processes = processesOf(base).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, xml } } : p));
    return withProcesses(base, processes, { repository: true });
  }

  /** The rows of the section, per scope heading: the first cell of each. */
  async function scopes(document: ProjectDocument): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    let at: string[] = [];
    for (const block of buildProcessDocument(await inputOf(document, 'check-in')).blocks.slice(-10_000)) {
      if (block.kind === 'heading' && block.level === 1) out.clear();
      if (block.kind === 'heading' && block.level === 2) {
        expect(out.has(block.text)).toBe(false);
        out.set(block.text, (at = []));
      }
      if (block.kind === 'table') at.push(...block.rows.map((row) => row[0]!));
    }
    return out;
  }

  test('references on the pool are process-level, once even when on both', async () => {
    const [risk, other] = [RISK_IDS[0]!, RISK_IDS[1]!];
    const document = await repositoryOf(pooled((id) => (id === 'Pool' ? xmlRefs([risk, other], [CONTROL_IDS[0]!]) : id === 'P1' ? xmlRefs([risk], []) : '')));
    const lines = await sectionOf(document, 'check-in');
    expect(lines.filter((l) => l.startsWith('## '))).toEqual(['## The process']);
    for (const id of [risk, other, CONTROL_IDS[0]!]) expect(lines.filter((l) => l.startsWith(`${nameOf(id)} |`))).toHaveLength(1);
  });

  test('a lane, a flow, a data store and an empty sub-process alone still make the section', async () => {
    const on = new Set(['Lane_1', 'F2', 'Store', 'Empty']);
    const found = await scopes(await repositoryOf(pooled((id) => (on.has(id) ? xmlRefs([RISK_IDS[0]!], []) : ''))));
    expect([...found.keys()].sort()).toEqual(['F2', 'Front desk', 'Later', 'Store']);
  });

  test('two elements with one name get their ids', async () => {
    const found = await scopes(await repositoryOf(pooled((id) => (id.startsWith('Task_') ? xmlRefs([RISK_IDS[0]!], []) : ''))));
    expect([...found.keys()]).toEqual(['Check (Task_A)', 'Check (Task_B)']);
  });

  test('random placements: every pair of the process register is in the section', async () => {
    let seed = 779;
    const random = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
    const pick = (ids: readonly string[]): string[] => Array.from({ length: random(3) }, () => ids[random(ids.length)]!);
    // The heading of each element: its name where the document has it, else its id.
    const heading: Record<string, string> = {
      Pool: 'The process', P1: 'The process', Lane_1: 'Front desk', Sub: 'Stay', Empty: 'Later', Task_A: 'Check (Task_A)', Task_B: 'Check (Task_B)',
    };
    let pairs = 0;
    for (let round = 0; round < 40; round++) {
      const sparse = 1 + random(4);
      const document = await repositoryOf(pooled(() => (random(sparse) === 0 ? xmlRefs(pick([...RISK_IDS, 'risk-gone']), pick([...CONTROL_IDS, 'control-gone'])) : '')));
      const register = await processRegister(document, await usageIndex(document), processesOf(document)[0]!.id!);
      const found = await scopes(document);
      const rows = (id: string): string[] => {
        const own = heading[id] ?? id;
        // A name carries its id only while two elements of the section share it.
        return found.get(own) ?? found.get(own.replace(/ \(.*\)$/, '')) ?? [];
      };
      for (const { element, risks, controls } of register.elements) {
        for (const { id } of [...risks, ...controls]) {
          expect(rows(element), `round ${round}: ${element} ${id}`).toContain(nameOf(id));
          pairs++;
        }
      }
      // The register puts every `bpmn:process` of the file at the process level.
      const whole = [...(found.get('The process') ?? []), ...(found.get('P2') ?? [])];
      for (const { id } of [...register.processLevel.risks, ...register.processLevel.controls]) {
        expect(whole, `round ${round}: process ${id}`).toContain(nameOf(id));
        pairs++;
      }
    }
    expect(pairs).toBeGreaterThan(500);
  });
});
