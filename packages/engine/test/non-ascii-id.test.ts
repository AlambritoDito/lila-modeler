/**
 * An element id outside ASCII (`Táche_1`, #1072): bpmn-moddle drops the element that has it, so a
 * writer refuses the file, and the readers, which never write, read it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  AnnotationContentLossError,
  annotatableElements,
  annotateElement,
  annotateElements,
  readAnnotations,
  readCatalogReferences,
  readTextNotes,
  rewriteCatalogReferences,
  writeAttributeDefinitions,
} from '../src/bpmn/index.js';
import { editBpmn } from '../src/bpmn/edit.js';
import { elementTableCsv } from '../src/element-table.js';
import { repositoryElementTable } from '../src/project/element-table.js';
import { raciView } from '../src/project/raci-view.js';
import { exportDocument, lilaRaciMatrix } from '../src/project-fs/index.js';
import { buildRepositoryManual } from '../src/repository-manual.js';
import { main } from '../src/cli.js';
import { catalogKey, decodeLila, encodeLila, processesOf, usageIndex } from '../src/project/index.js';
import { CHECK_IN_XML, hotelTables, KEY_ENCODER } from './project/fixtures/hotel-tables.js';

/** Check-in with `id` for «Greet guest», a note on it and, in «Take payment»'s place, `id` again. */
const withId = (id: string, xml = CHECK_IN_XML): string =>
  xml
    .replaceAll('Task_Greet', id)
    .replace('</bpmn:process>', `<bpmn:textAnnotation id="Note_1"><bpmn:text>Smile</bpmn:text></bpmn:textAnnotation><bpmn:association id="Assoc_1" sourceRef="${id}" targetRef="Note_1" />\n  </bpmn:process>`);
/** The id is also on the task that alone uses the key card encoder. */
const XML = withId('Táche_1').replaceAll('Task_Payment', 'Pagó');
const GREETING = 'Welcome the guest and ask for the booking reference.';

const illegal = async (operation: Promise<unknown>): Promise<void> => {
  await expect(operation).rejects.toThrow('the file has content that cannot be written back: {"kind":"illegalId","id":"Táche_1"');
};

describe('readers', () => {
  test('both descriptions of the issue file, and each on its own element', async () => {
    const xml = withId('Táche_1').replace('name="Verify booking">', 'name="Verify booking"><bpmn:documentation>Check.</bpmn:documentation>');
    const read = await readAnnotations(xml);
    expect(read['Táche_1']!.documentation).toBe(GREETING);
    expect(read['Task_Verify']!.documentation).toBe('Check.');
    expect((await annotatableElements(xml))['Táche_1']).toEqual({ type: 'bpmn:Task', name: 'Greet guest' });
    expect((await readCatalogReferences(xml)).filter((r) => r.elementId === 'Táche_1')).toHaveLength(1);
    expect(await readTextNotes(xml)).toEqual({ 'Táche_1': ['Smile'] });
  });

  test('ids that differ by accents or normalisation stay apart, next to `constructor`', async () => {
    const ids = ['Ta\u0301che', 'T\u00e1che', 'Tache', 'constructor', 'タスク', '\u{20000}b'];
    const xml = CHECK_IN_XML.replace(
      '</bpmn:process>',
      `${ids.map((id, i) => `<bpmn:task id="${id}"><bpmn:documentation>${i}</bpmn:documentation></bpmn:task>`).join('')}</bpmn:process>`,
    );
    const read = await readAnnotations(xml);
    expect(ids.map((id) => read[id]?.documentation)).toEqual(ids.map((_, i) => String(i)));
  });

  test.each([
    ['a repeated non-ASCII id', XML.replaceAll('Task_Verify', 'Táche_1'), 'duplicateId'],
    ['__proto__', XML.replaceAll('Task_Verify', '__proto__'), 'reservedId'],
    ['an ASCII id that is no XML name', XML.replaceAll('Task_Verify', '1_Verify'), 'illegalId'],
    ['a non-ASCII id that is no XML name', XML.replaceAll('Task_Verify', 'Táche 2'), 'illegalId'],
  ])('%s still refuses: its element is not in what was read', async (_what, xml, kind) => {
    for (const read of [readAnnotations, annotatableElements, readCatalogReferences]) {
      const error = await read(xml).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AnnotationContentLossError);
      expect((error as AnnotationContentLossError).issues.map((issue) => issue.kind)).toContain(kind);
    }
  });
});

describe('writers', () => {
  test('suppliers and customers (#1003) are read, and writing them refuses', async () => {
    const party = { type: 'unit', ref: 'unit-1' };
    const xml = XML.replace('xmlns:lila=', 'xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila=').replace(
      /(<bpmn:process [^>]*>)/,
      '$1<bpmn:extensionElements><lilasipoc:supplier type="unit" ref="unit-1" /></bpmn:extensionElements>',
    );
    expect((await readAnnotations(xml))['Process_CheckIn']!.suppliers).toEqual([party]);
    await illegal(annotateElement(xml, 'Process_CheckIn', { customers: [party] }));
    await illegal(annotateElements(xml, [{ elementId: 'Pool_1', suppliers: [] }]));
  });

  test('every one refuses as before, even with nothing to change', async () => {
    await illegal(annotateElement(XML, 'Task_Verify', { documentation: 'x' }));
    await illegal(annotateElements(XML, [{ elementId: 'Task_Verify', documentation: 'x' }]));
    await illegal(rewriteCatalogReferences(XML, () => undefined));
    await illegal(rewriteCatalogReferences(XML, () => null));
    await illegal(writeAttributeDefinitions(XML, []));
    await expect(editBpmn(XML, [{ op: 'rename', id: 'Task_Verify', name: 'x' }])).rejects.toThrow('Táche_1');
  });
});

describe('a .lila with such a process', () => {
  let scratch: string;
  let printed: string[];
  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'lila-non-ascii-'));
    printed = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void printed.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void printed.push(args.join(' ')));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(scratch, { recursive: true, force: true });
  });

  const document = () => ({ ...hotelTables(), model: { ...hotelTables().model, xml: XML } });

  test('an object used only there is in use', async () => {
    const index = await usageIndex(document());
    const key = catalogKey({ type: 'system', id: KEY_ENCODER });
    expect(index.uses[key]!.map((use) => ('element' in use ? use.element : ''))).toEqual(['Pagó']);
  });

  test('the CLI shows it, and every command that would write refuses and leaves the file', async () => {
    const file = join(scratch, 'hotel.lila');
    writeFileSync(file, encodeLila(document()));
    const bytes = readFileSync(file);
    const slug = processesOf(decodeLila(new Uint8Array(bytes))).find((p) => p.model.xml === XML)!.slug;
    const lila = async (...argv: string[]) => {
      printed.length = 0;
      const code = await main(argv);
      return { code, out: printed.join('\n') };
    };
    const raci = await lila('process', 'raci', file, '--process', slug);
    expect(raci.code, raci.out).toBe(0);
    expect(raci.out).toContain('Greet guest');

    const ops = join(scratch, 'ops.json');
    writeFileSync(ops, JSON.stringify([{ op: 'rename', id: 'Task_Verify', name: 'x' }]));
    const role = 'role-h6sh3f8t2s7v';
    for (const argv of [
      ['process', 'annotate', file, 'Task_Verify', '--process', slug, '--documentation', 'x'],
      ['process', 'annotate', file, 'Táche_1', '--process', slug, '--documentation', 'x'],
      ['process', 'edit', '-p', file, '--ops', ops, '--process', slug],
      ['process', 'attribute', 'define', file, '--process', slug, '--name', 'n', '--type', 'text', '--applies-to', 'task'],
      ['catalog', 'delete', file, KEY_ENCODER, '--base-revision', '1', '--remove-references'],
      ['catalog', 'delete', file, role, '--base-revision', '1', '--replace-with', 'role-h0000000000x'],
    ]) {
      const run = await lila(...argv);
      expect(run.code, `${argv.join(' ')}: ${run.out}`).not.toBe(0);
    }
    const inUse = await lila('catalog', 'delete', file, KEY_ENCODER, '--base-revision', '1');
    expect(inUse.out).toContain('E-OBJETO-EN-USO');
    expect(inUse.out).toContain('Pagó');
    const removal = await lila('catalog', 'delete', file, KEY_ENCODER, '--base-revision', '1', '--remove-references');
    expect(removal.out).toContain('Táche_1');
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });
});

/** Every id of a process: itself, its pool and lane, two nested sub-processes, tasks and events. */
const NAMES = ['Proceso', 'Pool', 'Lane', 'Sub', 'Nido', 'Tarea', 'Inicio', 'Fin'] as const;
const nested = (suffix: string): string => {
  const [process, pool, lane, sub, inner, task, start, end] = NAMES.map((name) => name + suffix) as [string, string, string, string, string, string, string, string];
  const said = (what: string): string =>
    `<bpmn:documentation>${what} DESCRIPTION</bpmn:documentation><bpmn:extensionElements><lila:responsibility type="R" roleRef="role-${what}" /><lila:systemRef ref="system-${what}" /><lila:riskRef ref="risk-${what}" /></bpmn:extensionElements>`;
  const flow = (n: number, from: string, to: string): string => `<bpmn:sequenceFlow id="Flow_${suffix}${n}" sourceRef="${from}" targetRef="${to}" />`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Defs_1" targetNamespace="x">
<bpmn:collaboration id="Collab_1"><bpmn:participant id="${pool}" name="Hotel" processRef="${process}" /></bpmn:collaboration>
<bpmn:process id="${process}" name="Stay">${said('PROCESS')}
<bpmn:laneSet id="Set_1"><bpmn:lane id="${lane}" name="Desk"><bpmn:flowNodeRef>${start}</bpmn:flowNodeRef><bpmn:flowNodeRef>${sub}</bpmn:flowNodeRef><bpmn:flowNodeRef>${end}</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
<bpmn:startEvent id="${start}" name="In">${said('START')}</bpmn:startEvent>
<bpmn:subProcess id="${sub}" name="Outer">${said('OUTER')}
<bpmn:startEvent id="${start}_2" />
<bpmn:subProcess id="${inner}" name="Inner">${said('INNER')}
<bpmn:startEvent id="${start}_3" /><bpmn:task id="${task}" name="Work">${said('TASK')}</bpmn:task><bpmn:endEvent id="${end}_3" />
${flow(1, `${start}_3`, task)}${flow(2, task, `${end}_3`)}</bpmn:subProcess>
<bpmn:endEvent id="${end}_2" />${flow(3, `${start}_2`, inner)}${flow(4, inner, `${end}_2`)}</bpmn:subProcess>
<bpmn:endEvent id="${end}" name="Out">${said('END')}</bpmn:endEvent>
${flow(5, start, sub)}${flow(6, sub, end)}</bpmn:process>
</bpmn:definitions>`;
};

describe('every view that joins the parsed model with what was read (process and sub-process ids too)', () => {
  const SUFFIX = 'ñ';
  /** `text` with the ids of the non-ASCII file, as the file or the parser spells them, made ASCII. */
  const ascii = (text: string): string => text.replaceAll(SUFFIX, '');
  const project = (suffix: string) => {
    const base = hotelTables();
    return { ...base, model: { ...base.model, id: `Proceso${suffix}`, xml: nested(suffix) }, processes: undefined };
  };
  const views: [string, (suffix: string, scratch: string) => Promise<string>][] = [
    ['element table and textual view', async (s) => elementTableCsv(await repositoryElementTable(project(s))).text],
    ['RACI of the repository', async (s) => JSON.stringify((await raciView(project(s))).processes)],
    ['usages', async (s) => JSON.stringify(await usageIndex(project(s)))],
    ['RACI and process document of a .lila', async (s, scratch) => {
      const file = join(scratch, `p${s}.lila`);
      writeFileSync(file, encodeLila(project(s)));
      const { rows } = await lilaRaciMatrix({ file });
      const { data } = await exportDocument({ file, format: 'html', date: '2026-12-22' });
      return JSON.stringify(rows) + Buffer.from(data).toString('utf8').replace(/<svg[\s\S]*<\/svg>/, '');
    }],
    ['manual', async (s) => {
      const document = project(s);
      const [process] = processesOf(document);
      const manual = await buildRepositoryManual({ ...document, processes: [process!] }, { date: '2026-12-22', locale: 'en', format: 'html' });
      return JSON.stringify([manual.notes, manual.doc.blocks.filter((b) => b.kind !== 'image')]);
    }],
  ];

  test.each(views)('%s says the same as with ASCII ids', async (name, view) => {
    const scratch = mkdtempSync(join(tmpdir(), 'lila-non-ascii-views-'));
    try {
      const expected = await view('', scratch);
      // The tables have no row for the process itself.
      for (const what of ['OUTER', 'INNER', 'TASK']) expect(expected).toContain(what);
      if (/document|manual|usages/.test(name)) expect(expected).toContain('PROCESS');
      expect(ascii(await view(SUFFIX, scratch))).toBe(expected);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
