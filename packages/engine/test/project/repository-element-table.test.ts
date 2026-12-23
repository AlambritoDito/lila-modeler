/**
 * The element table of a repository (#821): every process in manifest order, the unreadable ones
 * listed with `raciView`'s message, version 1 documents, and calls that resolve to nothing or loop.
 */
import { describe, expect, test } from 'vitest';

import {
  elementTableCells,
  elementTableWorkbook,
  processesOf,
  raciView,
  repositoryElementTable,
  type ProcessDocument,
  type ProjectDocument,
} from '../../src/project/index.js';
import { BOOKING, productsHotel, withMakesAndUses } from './fixtures/products-hotel.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { hotelDocument, HAND_TYPED } from './fixtures/catalog-hotel.js';
import { hotelTables, hotelTablesIds } from './fixtures/hotel-tables.js';

/** `document` with the model of `slug`, one of its processes after the first, changed by `edit`. */
function editModel(document: ProjectDocument, slug: string, edit: (xml: string) => string): ProjectDocument {
  const change = (p: ProcessDocument): ProcessDocument => (p.slug === slug ? { ...p, model: { ...p.model, xml: edit(p.model.xml) } } : p);
  return { ...document, processes: document.processes!.map(change) };
}

const cell = (table: { columns: readonly string[] }, row: readonly unknown[], key: string): unknown => row[table.columns.indexOf(key)];

describe('repositoryElementTable (#821)', () => {
  test('the rows of the four processes in manifest order; an unresolved role reads [id]', async () => {
    const table = await repositoryElementTable(hotelTables());
    expect(table.unreadable).toEqual([]);
    expect([...new Set(table.rows.map((r) => r.process))]).toEqual(['check-in', 'billing', 'check-out', 'archive']);
    expect(table.rows.filter((r) => r.process === 'check-in').map((r) => r.id)).toEqual(['Start_1', 'Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill', 'End_1']);
    const cells = elementTableCells(table);
    const invoice = cells[table.rows.findIndex((r) => r.process === 'billing' && r.id === 'Task_Invoice')]!;
    expect(cell(table, invoice, 'C')).toBe('rol-legacy');
    expect(cell(table, invoice, 'C.name')).toBe('[rol-legacy]');
    expect(cell(table, invoice, 'R.name')).toBe('Billing clerk');
    // Calls resolve through processTree; one that names no process keeps its text in brackets.
    const callsOf = (slug: string, id: string): unknown => cell(table, cells[table.rows.findIndex((r) => r.process === slug && r.id === id)]!, 'calls');
    expect(callsOf('check-in', 'Call_Bill')).toBe('billing');
    expect(callsOf('billing', 'Call_Archive')).toBe('archive');
    expect(callsOf('check-out', 'Call_Partner')).toBe('[Process_Missing]');
    expect(table.rows.find((r) => r.process === 'check-out' && r.id === 'Call_Partner')!.calls).toEqual({ calledElement: 'Process_Missing' });
    expect(table.rows.find((r) => r.process === 'check-in' && r.id === 'Call_Bill')!.calls).toEqual({ slug: 'billing', name: 'Billing' });
  });

  test('options.processes keeps the given slugs, in repository order', async () => {
    const table = await repositoryElementTable(hotelTables(), { processes: ['archive', 'billing'] });
    expect([...new Set(table.rows.map((r) => r.process))]).toEqual(['billing', 'archive']);
  });

  test('a version 1 document: its one process, references as ids, unmarked', async () => {
    const table = await repositoryElementTable(hotelDocument(1, { handTyped: true }));
    expect(HAND_TYPED).toContain('roleRef="cajero"');
    expect(table.unreadable).toEqual([]);
    expect(table.rows.map((r) => [r.process, r.id, r.type])).toEqual([['check-in', 'Start_1', 'startEvent'], ['check-in', 'Task_1', 'task'], ['check-in', 'End_1', 'endEvent']]);
    const task = elementTableCells(table)[1]!;
    expect([cell(table, task, 'R'), cell(table, task, 'R.name'), cell(table, task, 'systemRef'), cell(table, task, 'systemRef.name')]).toEqual(['cajero', 'cajero', 'POS', 'POS']);
  });

  test('ids variant (#762): archive is unreadable with raciView\'s message, the rest is there, nothing throws', async () => {
    const document = hotelTablesIds();
    const table = await repositoryElementTable(document);
    const view = await raciView(document);
    expect(table.unreadable).toHaveLength(1);
    expect(table.unreadable[0]).toEqual(view.unreadable[0]);
    expect(table.unreadable[0]!.slug).toBe('archive');
    expect(table.unreadable[0]!.message).toContain('the id "__proto__" of <bpmn:task> is reserved');
    expect(table.unreadable[0]!.message).not.toContain('toString');
    expect([...new Set(table.rows.map((r) => r.process))]).toEqual(['check-in', 'billing', 'check-out']);

    const sheets = readWorkbook(elementTableWorkbook(table).bytes);
    expect(sheets.map((s) => s.name)).toEqual(['elements', 'unreadable']);
    expect(sheets[1]!.rows).toEqual([['slug', 'id', 'name', 'message'], ['archive', 'process-h4arch1v8f9g', 'Archive', view.unreadable[0]!.message]]);
  });

  test('a self-call names its own slug; a cycle billing → archive → billing gives one row per element', async () => {
    let document = editModel(hotelTables(), 'archive', (xml) => xml
      .replace('<bpmn:endEvent id="End_1">', '<bpmn:callActivity id="Call_Back" name="Back to billing" calledElement="Process_Billing" /><bpmn:callActivity id="Call_Self" calledElement="Process_Archive" /><bpmn:endEvent id="End_1">'));
    document = editModel(document, 'check-out', (xml) => xml.replace('calledElement="Process_Missing"', 'calledElement="Process_CheckOut"'));
    const table = await repositoryElementTable(document);
    const archive = table.rows.filter((r) => r.process === 'archive');
    expect(archive.map((r) => [r.id, r.calls])).toEqual([
      ['Start_1', null],
      // Unconnected, so roots of the walk next to Start_1 (flowOrder), as in the document.
      ['Call_Back', { slug: 'billing', name: 'Billing' }],
      ['Call_Self', { slug: 'archive', name: 'Archive' }],
      ['Task_File', null],
      ['End_1', null],
    ]);
    expect(table.rows.find((r) => r.process === 'check-out' && r.id === 'Call_Partner')!.calls).toEqual({ slug: 'check-out', name: 'Check-out' });
    expect(processesOf(document)).toHaveLength(4);
    expect(table.rows).toHaveLength(6 + 4 + 5 + 5);
  });
});

describe('uses and makes in the repository table (#1249)', () => {
  test('one process with them gives every row the four columns; what the process makes is in no row', async () => {
    const table = await repositoryElementTable(withMakesAndUses(productsHotel()));
    expect(table.columns).toContain('makes.name');
    const cells = elementTableCells(table);
    const at = table.rows.findIndex((r) => r.id === 'Task_Verify');
    expect(['uses', 'uses.name', 'makes', 'makes.name'].map((key) => cell(table, cells[at]!, key))).toEqual([`data-entity/${BOOKING}`, 'Booking', `data-entity/${BOOKING}`, 'Booking']);
    expect(table.rows.filter((r) => r.uses !== undefined || r.makes !== undefined)).toHaveLength(1);
    expect(cells.every((row) => row.length === table.columns.length)).toBe(true);
    // Without the references the columns are those of before; only other processes asked for: the same.
    expect((await repositoryElementTable(productsHotel())).columns).not.toContain('uses');
    expect((await repositoryElementTable(withMakesAndUses(productsHotel()), { processes: ['billing'] })).columns).not.toContain('uses');
  });
});
