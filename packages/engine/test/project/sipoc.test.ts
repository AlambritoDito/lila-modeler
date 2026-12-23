/**
 * The SIPOC table of a process (#1006, RM-06 § 4) with its exports, over the SIPOC Hotel.
 */
import { readFileSync } from 'node:fs';

import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import {
  processSipoc,
  processSipocCsv,
  processSipocWithoutPersons,
  processSipocWorkbook,
  processesOf,
  withProcesses,
  type ProcessSipoc,
  type ProjectDocument,
  type SipocTable,
} from '../../src/project/index.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { BEN_CARTER, REGISTRATION_CARD, insightsHotelRepository } from './fixtures/insights-hotel.js';
import { BOOKING, HOTEL_STAY, OBJECTS_NS, productsHotel, withMakesAndUses } from './fixtures/products-hotel.js';
import { leakyHotelRepository } from './fixtures/insights-leaky.js';
import { BOOKING_DESK, GUEST, GUESTS, PERSON_SUPPLIER, SIPOC_CATALOG, TRAVEL_AGENCY, UNIT_MISSING, sipocHotelRepository } from './fixtures/sipoc-hotel.js';

let hotel: ProjectDocument;
beforeAll(async () => {
  hotel = await sipocHotelRepository();
});

const of = (document: ProjectDocument, slug: string) => {
  const process = processesOf(document).find((p) => p.slug === slug)!;
  return processSipoc(document, process.id ?? process.slug);
};
const tablesOf = (sipoc: ProcessSipoc): readonly SipocTable[] => {
  if (!('tables' in sipoc)) throw new Error(sipoc.unreadable);
  return sipoc.tables;
};
const names = (list: readonly { id: string; name?: string }[]) => list.map((e) => e.name ?? e.id);
const tasks = (table: SipocTable) => table.tasks.map((t) => (t.parent === undefined ? t.element : `${t.element} < ${t.parent}`));

const definitions = (body: string): string =>
  '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
  'xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" ' +
  `id="D" targetNamespace="x">${body}</bpmn:definitions>`;
const ext = (inner: string): string => `<bpmn:extensionElements>${inner}</bpmn:extensionElements>`;
const task = (id: string, inner = ''): string => `<bpmn:task id="${id}">${inner}</bpmn:task>`;
const flow = (from: string, to: string): string => `<bpmn:sequenceFlow id="F_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`;
const sub = (id: string, inner: string, attributes = ''): string => `<bpmn:subProcess id="${id}"${attributes}>${inner}</bpmn:subProcess>`;

/** The SIPOC Hotel with the model of Archive replaced. */
const withModel = (xml: string, document = hotel): ProjectDocument =>
  withProcesses(document, processesOf(document).map((p) => (p.slug === 'archive' ? { ...p, model: { ...p.model, xml } } : p)), { repository: true });
const sipocOf = (body: string, document = hotel) => {
  const changed = withModel(definitions(body), document);
  return of(changed, 'archive');
};
const process = (inner: string): string => `<bpmn:process id="P">${inner}</bpmn:process>`;

const sheets = async (bytes: Uint8Array) =>
  Object.fromEntries((await readWorkbook(bytes)).map((s) => [s.name, s.rows.map((row) => Array.from({ length: s.rows[0]!.length }, (_, at) => row[at] ?? ''))]));
const everything = (bytes: Uint8Array): string => Object.values(unzipSync(bytes)).map((entry) => strFromU8(entry)).join('\n');

describe('processSipoc', () => {
  test('Check-in', async () => {
    const sipoc = await of(hotel, 'check-in');
    expect(sipoc).toMatchObject({ slug: 'check-in', checked: true, outside: 0 });
    const [table, ...others] = tablesOf(sipoc);
    expect(others).toEqual([]);
    expect(table!.suppliers.map((s) => [s.name ?? s.id, s.type, s.resolved, s.external])).toEqual([
      ['Booking desk', 'unit', true, TRAVEL_AGENCY],
      ['Guest', 'role', true, GUESTS],
      [PERSON_SUPPLIER, 'person', false, undefined],
      [UNIT_MISSING, 'unit', false, undefined],
    ]);
    expect(table!.suppliers.map((s) => s.id).slice(0, 2)).toEqual([BOOKING_DESK, GUEST]);
    expect(names(table!.inputs)).toEqual(['Registration card']);
    expect(table!.tasks.map((t) => t.element)).toEqual(['Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill']);
    expect(table!.tasks[3]).toMatchObject({ type: 'CallActivity', calls: { slug: 'billing', name: 'Billing' } });
    expect(names(table!.outputs)).toEqual(['Registration card']);
    expect(table!.customers.map((c) => [c.name, c.external])).toEqual([['Guest', GUESTS], ['Reception desk', undefined]]);
  });

  test('Billing: nothing in three columns, a repeated customer once', async () => {
    const [table] = tablesOf(await of(hotel, 'billing'));
    expect([table!.suppliers, table!.inputs, table!.outputs]).toEqual([[], [], []]);
    expect(table!.tasks.map((t) => t.element)).toEqual(['Task_Invoice', 'Call_Archive']);
    expect(names(table!.customers)).toEqual(['Finance', 'Guest']);
  });

  test('the order of RM-06 § 4.3', async () => {
    const body = [
      sub('OnCancel', task('Refund'), ' triggeredByEvent="true"'),
      task('Pack'),
      task('Close'),
      '<bpmn:startEvent id="Start" /><bpmn:exclusiveGateway id="G" />',
      sub('Prepare', task('Clean') + task('Inspect') + flow('Inspect', 'Clean')),
      '<bpmn:boundaryEvent id="Late" attachedToRef="Prepare"><bpmn:timerEventDefinition /></bpmn:boundaryEvent>',
      task('Escalate') + task('Alone1') + task('Alone2'),
      flow('Start', 'G'), flow('G', 'Prepare'), flow('G', 'Pack'), flow('Prepare', 'Close'), flow('Pack', 'Close'),
      flow('Close', 'G'), flow('Late', 'Escalate'), flow('Alone1', 'Alone2'), flow('Alone2', 'Alone1'),
    ].join('');
    expect(tasks(tablesOf(await sipocOf(process(body)))[0]!)).toEqual([
      'Prepare', 'Inspect < Prepare', 'Clean < Prepare', 'Pack', 'Close', 'Escalate', 'OnCancel', 'Refund < OnCancel', 'Alone1', 'Alone2',
    ]);
  });

  test('no flows, a loop, nothing at all', async () => {
    const order = async (body: string) => tasks(tablesOf(await sipocOf(process(body)))[0]!);
    expect(await order(task('B') + task('A'))).toEqual(['B', 'A']);
    expect(await order(task('B') + task('A') + flow('A', 'B') + flow('B', 'A'))).toEqual(['B', 'A']);
    expect(tablesOf(await sipocOf(process('')))).toEqual([
      { bpmnProcess: 'P', name: '', suppliers: [], inputs: [], tasks: [], outputs: [], customers: [], dataObjects: 0 },
    ]);
  });

  test('MIWG A.3.0: two tables', async () => {
    // The sub-process's name has two spaces in the file.
    const xml = readFileSync(new URL('../../../../examples/bizagi-exports/bizagi-miwg-A.3.0-roundtrip.bpmn', import.meta.url), 'utf8');
    const tables = tablesOf(await of(withModel(xml), 'archive'));
    expect(tables.map((t) => t.tasks.map((x) => x.name))).toEqual([['Task 1', 'Collapsed  Sub-Process', 'Task 2', 'Task 3', 'Task 4'], []]);
  });

  test('pools, hand-written parties and what is outside', async () => {
    const supplier = `<lilasipoc:supplier type="role" ref="${GUEST}" />`;
    const input = `<lila:input ref="${REGISTRATION_CARD}" />`;
    const body = [
      '<bpmn:collaboration id="C">',
      `<bpmn:participant id="Pool_1" processRef="P1">${ext(supplier + input)}</bpmn:participant>`,
      '<bpmn:participant id="Pool_2" processRef="P2" />',
      `<bpmn:participant id="Black">${ext(input)}</bpmn:participant>`,
      `<bpmn:messageFlow id="M" sourceRef="Black" targetRef="Pool_2">${ext(supplier)}</bpmn:messageFlow>`,
      '</bpmn:collaboration>',
      `<bpmn:process id="P1" name="First">${task('T', ext(supplier + supplier + '<lilasipoc:supplier type="role" ref="" />' + input))}`,
      '<bpmn:dataObjectReference id="Data" /><bpmn:dataStoreReference id="Store" /></bpmn:process>',
      '<bpmn:process id="P2" />',
    ].join('');
    const sipoc = await sipocOf(body);
    const tables = tablesOf(sipoc);
    expect(tables.map((t) => t.bpmnProcess)).toEqual(['P1', 'P2']);
    expect(names(tables[0]!.suppliers)).toEqual(['Guest']);
    expect(tables[0]!.inputs[0]!.uses).toEqual([
      { element: 'P1', elementName: 'First', processLevel: true },
      { element: 'T', elementName: '', processLevel: false },
    ]);
    expect(tables[0]!.dataObjects).toBe(2);
    expect([tables[1]!.suppliers, tables[1]!.inputs]).toEqual([[], []]);
    // The black-box input, the supplier on the message flow and the two on the task.
    expect(sipoc).toMatchObject({ outside: 4 });
  });

  test('a role before a unit of the same name and id; ids named like object members', async () => {
    const document: ProjectDocument = {
      ...hotel,
      catalog: [...SIPOC_CATALOG, { type: 'role', id: 'constructor', name: 'Night cleaning', revision: 1 }],
    };
    const parties = ['unit', 'role'].map((type) => `<lilasipoc:supplier type="${type}" ref="constructor" />`).join('') +
      '<lilasipoc:customer type="role" ref="__proto__" /><lilasipoc:customer type="toString" ref="toString" />';
    const [table] = tablesOf(await sipocOf(process(ext(parties) + task('toString') + task('constructor')), document));
    expect(table!.suppliers.map((s) => [s.type, s.name])).toEqual([['role', 'Night cleaning'], ['unit', 'Night cleaning']]);
    expect(table!.customers.map((c) => [c.id, c.resolved])).toEqual([['__proto__', false], ['toString', false]]);
    expect(tasks(table!)).toEqual(['toString', 'constructor']);
  });

  test.each(['<bpmn:task id="__proto__" />', task('T') + task('T')])('a model that cannot be read is not an empty table: %s', async (body) => {
    const sipoc = await sipocOf(process(body));
    expect(sipoc).not.toHaveProperty('tables');
    const reason = (sipoc as { unreadable: string }).unreadable;
    expect(reason).not.toBe('');
    const csv = processSipocCsv(sipoc).text.trimEnd().split('\r\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('archive,,unreadable,');
    const book = await sheets(processSipocWorkbook(sipoc).bytes);
    expect(book['sipoc']).toHaveLength(1);
    expect(book['summary']!.map((row) => row[0])).toEqual(['key', 'process', 'checked', 'unreadable']);
    expect(book['summary']![3]![1]).toBe(reason);
  });

  test('a long reason is cut without splitting a surrogate pair', async () => {
    const sipoc: ProcessSipoc = { slug: 's', name: 'S', checked: true, unreadable: `${'x'.repeat(32_766)}\u{1F600}tail` };
    const book = await sheets(processSipocWorkbook(sipoc).bytes);
    expect(book['summary']![3]![1]).toBe('x'.repeat(32_766));
    expect(processSipocCsv(sipoc).text).toContain(`,${'x'.repeat(32_766)},`);
  });

  test('a row with a cell over 32,767 characters is left out and reported', async () => {
    const id = 'x'.repeat(32_768);
    const sipoc = await sipocOf(process(ext(`<lilasipoc:supplier type="unit" ref="${id}" />`)));
    const { text, report } = processSipocCsv(sipoc);
    expect(text.trimEnd().split('\r\n')).toHaveLength(1);
    expect(report.tooLong.map((e) => [e.column, e.length])).toEqual([['id', 32_768]]);
    expect(processSipocWorkbook(sipoc).report.tooLong.map((e) => e.column)).toEqual(['supplier', 'id']);
  });

  test('thousands of nested sub-processes', async () => {
    const depth = 5000;
    const body = Array.from({ length: depth }, (_, i) => `<bpmn:subProcess id="S${i}">`).join('') +
      task('T', ext(`<lila:input ref="${REGISTRATION_CARD}" />`)) + '</bpmn:subProcess>'.repeat(depth);
    const [table] = tablesOf(await sipocOf(process(body)));
    expect(table!.tasks).toHaveLength(depth + 1);
    expect(table!.tasks.at(-1)).toMatchObject({ element: 'T', parent: `S${depth - 1}` });
    expect(table!.inputs[0]!.uses).toEqual([{ element: 'T', elementName: '', processLevel: false }]);
  });

  test('version 1 and 2: nothing is looked up', async () => {
    const xml = definitions(process(ext(`<lilasipoc:supplier type="unit" ref="${BOOKING_DESK}" />`) + task('T', ext('<lila:input ref="person-x" />'))));
    for (const formatVersion of [1, 2]) {
      const document = {
        format: 'lila-project', formatVersion, name: 'Old', processes: [], model: { id: 'P', name: 'Old', xml }, scenarios: {},
      } as unknown as ProjectDocument;
      const sipoc = await processSipoc(document, processesOf(document)[0]!.slug);
      expect(sipoc).toMatchObject({ checked: false });
      expect(tablesOf(sipoc)[0]!.suppliers).toEqual([{ type: 'unit', id: BOOKING_DESK, resolved: false }]);
      const csv = processSipocCsv(sipoc).text;
      expect(csv).toContain(`supplier,unit,${BOOKING_DESK},,,not checked`);
      expect(csv).toContain('input,document,a person (name left out),,,not checked,T');
      expect((await sheets(processSipocWorkbook(sipoc).bytes))['entries']![1]![7]).toBe('not checked');
    }
  });
});

describe('exports', () => {
  test('rows, header and sheets', async () => {
    const [checkIn, billing] = [await of(hotel, 'check-in'), await of(hotel, 'billing')];
    for (const [sipoc, entries, rows] of [[checkIn, 12, 4], [billing, 4, 2]] as const) {
      const csv = processSipocCsv(sipoc).text.trimEnd().split('\r\n');
      expect(csv[0]).toBe('process,bpmnProcess,column,type,id,name,external,resolved,elements,parent,calls');
      expect(csv).toHaveLength(entries + 1);
      const book = await sheets(processSipocWorkbook(sipoc).bytes);
      expect(Object.keys(book)).toEqual(['sipoc', 'entries', 'summary']);
      expect(book['sipoc']).toHaveLength(rows + 1);
      expect(book['entries']).toHaveLength(entries + 1);
    }
    const book = await sheets(processSipocWorkbook(checkIn).bytes);
    expect(book['sipoc']!.slice(0, 4)).toEqual([
      ['process', 'supplier', 'input', 'task', 'output', 'customer'],
      ['Check-in', 'Booking desk', 'Registration card', 'Greet guest', 'Registration card', 'Guest'],
      ['Check-in', 'Guest', '', 'Verify booking', '', 'Reception desk'],
      ['Check-in', 'a person (name left out)', '', 'Take payment', '', ''],
    ]);
    expect(book['sipoc']![4]![1]).toBe(`[${UNIT_MISSING}]`);
    const entries = book['entries']!;
    expect(entries.filter((r) => r[2] === 'supplier' || r[2] === 'customer').map((r) => r[8])).toEqual(['', '', '', '', '', '']);
    expect(entries.find((r) => r[2] === 'input')!.slice(3)).toEqual(['document', REGISTRATION_CARD, 'Registration card', '', 'TRUE', 'Task_Verify', '', '']);
    expect(book['summary']).toEqual([['key', 'value'], ['process', 'check-in'], ['checked', 'TRUE'], ['outside', 0], ['dataObjects Process_CheckIn', 0]]);
  });

  test.each([BEN_CARTER, 'person-ben-carter'])('no person name or id of %s unless asked for', async (person) => {
    const leaky = await leakyHotelRepository(person);
    const parties = `<lilasipoc:supplier type="person" ref="${person}" /><lilasipoc:supplier type="${person}" ref="x" />` +
      `<lilasipoc:customer type="role" ref="${person}" /><lilasipoc:customer type="unit" ref="${person}" />`;
    const documents = [
      leaky,
      await sipocHotelRepository(),
      withModel(definitions(process(ext(parties) + task('T', ext(`<lila:output ref="${person}" />`)))), leaky),
    ];
    const leak = new RegExp(`${person}|ben-carter|Ben Carter|Dana Kowal`);
    let hidden = 0;
    for (const document of documents) {
      for (const p of processesOf(document)) {
        const sipoc = await processSipoc(document, p.id ?? p.slug);
        for (const [locale, label] of [['en', 'a person (name left out)'], ['es', 'una persona (nombre omitido)']] as const) {
          const csv = processSipocCsv(sipoc, { locale });
          const book = processSipocWorkbook(sipoc, { locale });
          expect(csv.text).not.toMatch(leak);
          expect(everything(book.bytes)).not.toMatch(leak);
          expect(everything(book.bytes)).not.toContain(`[${label}]`);
          expect(JSON.stringify(processSipocWithoutPersons(sipoc, locale))).not.toMatch(leak);
          if (csv.text.includes(label)) hidden++;
          // The row stays and counts.
          expect(csv.text.split('\r\n')).toHaveLength(processSipocCsv(sipoc, { includePersons: true }).text.split('\r\n').length);
        }
      }
    }
    expect(hidden).toBeGreaterThan(0);
    const check = await of(leaky, 'check-in');
    expect(processSipocCsv(check, { includePersons: true }).text).toContain(person);
    expect(everything(processSipocWorkbook(check, { includePersons: true }).bytes)).toContain(person);
  });

  test('no person id in the reason of a model that cannot be read', async () => {
    const document = await sipocHotelRepository();
    for (const person of [BEN_CARTER, 'person-ben-carter']) {
      const sipoc = await sipocOf(process(task(person) + task(person)), document);
      const reason = (sipoc as { unreadable: string }).unreadable;
      expect(reason).toContain(person);
      expect(processSipocCsv(sipoc, { includePersons: true }).text).toContain(person);
      for (const shown of [sipoc, { ...sipoc }]) {
        // A copy knows no person: it hides what reads as one.
        if (shown !== sipoc && person === BEN_CARTER) continue;
        expect(processSipocCsv(shown).text).not.toContain(person);
        expect(processSipocCsv(shown, { locale: 'es' }).text).toContain('una persona (nombre omitido)');
        expect(everything(processSipocWorkbook(shown).bytes)).not.toContain(person);
      }
    }
  });

  test('a person who exists does not make a type="person" entry resolve', async () => {
    const document = await sipocHotelRepository();
    const sipoc = await sipocOf(process(ext(`<lilasipoc:supplier type="person" ref="${BEN_CARTER}" />`)), document);
    expect(tablesOf(sipoc)[0]!.suppliers).toEqual([{ type: 'person', id: BEN_CARTER, resolved: false }]);
    expect(tablesOf(processSipocWithoutPersons(sipoc))[0]!.suppliers[0]).toMatchObject({ id: 'a person (name left out)', person: true });
  });

  test('the same bytes in any time zone and twice; the document is unchanged', async () => {
    const document = await sipocHotelRepository();
    const before = JSON.stringify(document);
    const zone = globalThis.process.env['TZ'];
    const out: unknown[] = [];
    for (const tz of ['UTC', 'Asia/Kolkata', 'Asia/Kolkata']) {
      globalThis.process.env['TZ'] = tz;
      const sipoc = await of(document, 'check-in');
      // The writer pins its date when its module is loaded: load it again in this zone.
      vi.resetModules();
      const fresh = await import('../../src/project/sipoc.js');
      // The zip entries, not the bytes.
      const book = fresh.processSipocWorkbook(sipoc).bytes;
      expect(fresh.processSipocWorkbook(sipoc).bytes).toEqual(book);
      out.push([processSipocCsv(sipoc).text, everything(book)]);
    }
    if (zone === undefined) delete globalThis.process.env['TZ'];
    else globalThis.process.env['TZ'] = zone;
    expect(out[1]).toEqual(out[0]);
    expect(out[2]).toEqual(out[0]);
    expect(JSON.stringify(document)).toBe(before);
  });

  test('a formula is not run by a spreadsheet; an unknown id is a RangeError', async () => {
    const sipoc = await sipocOf(process(ext('<lilasipoc:supplier type="unit" ref="=1+1" />')));
    expect(processSipocCsv(sipoc).text).toContain("supplier,unit,'=1+1,");
    await expect(processSipoc(await insightsHotelRepository(), 'nope')).rejects.toThrow(RangeError);
  });
});

describe('products and data in the SIPOC table (#1249, RM-08 § 5.4)', () => {
  const objectsXml = (body: string): string => definitions(body).replace(' xmlns:lila=', ` xmlns:lilaobjects="${OBJECTS_NS}" xmlns:lila=`);
  const made = () => withMakesAndUses(productsHotel(), '<lilaobjects:uses type="data-entity" ref="' + BOOKING + '" />');
  const archive = (body: string, document: ProjectDocument = productsHotel()) => {
    const changed = withProcesses(document, processesOf(document).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, xml: objectsXml(body) } } : p)), { repository: true });
    return of(changed, 'check-in');
  };
  const entries = (list: readonly { type?: string; id: string }[]) => list.map((e) => [e.type, e.id]);

  test('Check-in: Booking in Inputs; Booking and Hotel stay in Outputs; a repeated one once', async () => {
    const [table] = tablesOf(await of(made(), 'check-in'));
    expect(table!.inputs).toEqual([{ type: 'data-entity', id: BOOKING, name: 'Booking', resolved: true, uses: [{ element: 'Task_Verify', elementName: 'Verify booking', processLevel: false }] }]);
    expect(Object.keys(table!.inputs[0]!)[0]).toBe('type');
    expect(table!.outputs.map((e) => [e.name, e.type, e.uses.map((u) => u.processLevel)])).toEqual([['Booking', 'data-entity', [false]], ['Hotel stay', 'product', [true]]]);
  });

  test('one list with the documents, by name, id and type; same id twice is two; empty ref none; unknown type kept', async () => {
    const uses = (type: string, ref: string) => `<lilaobjects:uses type="${type}" ref="${ref}" />`;
    const sipoc = await archive(process(task('T', ext(uses('product', 'x') + uses('data-entity', 'x') + uses('zed', 'x') + uses('document', 'x') +
      uses('product', 'x') + uses('product', '') + '<lilaobjects:uses ref="y" /><lila:input ref="x" />'))));
    const [table] = tablesOf(sipoc);
    expect(entries(table!.inputs)).toEqual([[undefined, 'x'], ['product', 'x'], ['data-entity', 'x'], ['document', 'x'], ['zed', 'x'], ['', 'y']]);
    expect(table!.inputs[0]).not.toHaveProperty('type');
    const csv = processSipocCsv(sipoc).text;
    expect(csv).toContain('check-in,P,input,product,x,,,FALSE,T,,');
    expect(csv).toContain('check-in,P,input,zed,x,,,FALSE,T,,');
    expect((await sheets(processSipocWorkbook(sipoc).bytes))['sipoc']!.map((row) => row[2])).toContain('[x]');
  });

  test('outside counts them; a pool counts for its process', async () => {
    const lane = '<bpmn:laneSet id="LS"><bpmn:lane id="L">' + ext(`<lilaobjects:makes type="product" ref="${HOTEL_STAY}" />`) + '</bpmn:lane></bpmn:laneSet>';
    const sipoc = await archive(`<bpmn:collaboration id="C">${ext(`<lilaobjects:uses type="product" ref="${HOTEL_STAY}" /><lilaobjects:uses type="product" ref="" />`)}` +
      `<bpmn:participant id="Pool" processRef="P">${ext(`<lilaobjects:uses type="product" ref="${HOTEL_STAY}" />`)}</bpmn:participant></bpmn:collaboration>${process(lane + task('T'))}`);
    expect(sipoc).toMatchObject({ outside: 1 });
    expect(tablesOf(sipoc)[0]!.inputs.map((e) => e.uses)).toEqual([[{ element: 'P', elementName: '', processLevel: true }]]);
  });

  test.each([BEN_CARTER, 'person-ben-carter'])('no id of %s unless asked for', async (person) => {
    const leaky = await leakyHotelRepository(person);
    const body = process(task('T', ext(`<lilaobjects:uses type="product" ref="${person}" /><lilaobjects:uses type="data-entity" ref="${person}" />` +
      `<lilaobjects:makes type="${person}" ref="x" /><lilaobjects:makes type="see Ben Carter, x${person}y" ref="${person}" />`)));
    const sipoc = await archive(body, leaky);
    const leak = new RegExp(`${person}|ben-carter|Ben Carter`);
    const shown = processSipocWithoutPersons(sipoc);
    expect(JSON.stringify(shown)).not.toMatch(leak);
    expect(processSipocCsv(sipoc).text).not.toMatch(leak);
    expect(everything(processSipocWorkbook(sipoc).bytes)).not.toMatch(leak);
    expect(tablesOf(shown)[0]!.inputs[0]).toMatchObject({ type: 'product', id: 'a person (name left out)', person: true });
    expect(processSipocCsv(sipoc, { includePersons: true }).text).toContain(person);
  });

  test('without uses and makes the outputs are the same bytes as before them', async () => {
    const sipoc = await of(productsHotel(), 'check-in');
    expect(JSON.stringify(sipoc)).not.toContain('"type":"product"');
    const [table] = tablesOf(sipoc);
    expect([...table!.inputs, ...table!.outputs]).toEqual([]);
  });
});
