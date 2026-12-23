/**
 * The process card and the object card with their workbooks (#925), over the Insights Hotel.
 */
import { beforeAll, describe, expect, test } from 'vitest';

import { annotateElement } from '../../src/bpmn/index.js';
import { parseBpmn } from '../../src/bpmn/parse.js';
import type { RunResult } from '../../src/core/result.js';
import { simulate } from '../../src/index.js';
import {
  CatalogError,
  defaultScenario,
  objectCard,
  objectCardWorkbook,
  processCard,
  processCardWorkbook,
  processesOf,
  storedRun,
  usageIndex,
  usageOfReadable,
  withProcesses,
  type MapDocument,
  type ProcessDocument,
  type ProjectDocument,
} from '../../src/project/index.js';
import { parseScenario, type ResolvedScenario } from '../../src/scenario.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { AUDITOR, BILLING_CLERK, FRONT_OFFICE, HOTEL_CATALOG, OPERATIONS, RECEPTIONIST, SHIFT_SUPERVISOR, hotelRepository } from './fixtures/hotel.js';
import {
  BEN_CARTER,
  DANA_KOWAL,
  INSIGHTS_CATALOG,
  PROPERTY_SYSTEM,
  RECEPTIONIST_DAY,
  REGISTRATION_CARD,
  SYSTEM_MISSING,
  insightsHotelRepository,
} from './fixtures/insights-hotel.js';
import { mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM as PMS } from './fixtures/map-kinds-hotel.js';
import { BOOKING, GUEST, HOTEL_STAY, productsHotel, RELATED_BOOKING, withMakesAndUses } from './fixtures/products-hotel.js';
import { ARCHIVE_LOST, CARD_FRAUD, CONTROL_MISSING, DATA_LEAK, DEPOSIT_CHECK, NO_SHOW, OVERBOOKING, RECONCILIATION, TOKENISATION } from './fixtures/risk-hotel.js';

let hotel: ProjectDocument;
beforeAll(async () => {
  hotel = await insightsHotelRepository();
});

const idOf = (document: ProjectDocument, slug: string): string => processesOf(document).find((p) => p.slug === slug)!.id ?? slug;
const cardOf = (slug: string, document = hotel) => processCard(document, idOf(document, slug));
const edit = (document: ProjectDocument, slug: string, over: (p: ProcessDocument) => Partial<ProcessDocument>): ProjectDocument =>
  withProcesses(document, processesOf(document).map((p) => (p.slug === slug ? { ...p, ...over(p) } : p)), { repository: true });
const editXml = (document: ProjectDocument, slug: string, change: (xml: string) => string): ProjectDocument =>
  edit(document, slug, (p) => ({ model: { ...p.model, xml: change(p.model.xml) } }));
/** Archive's end event takes the id of its start event. */
const broken = (): ProjectDocument => editXml(hotel, 'archive', (xml) => xml.replace('id="End_1"', 'id="Start_1"'));

/** `entry → element names (letters)`, readable at a glance. */
const brief = (entries: readonly { id: string; name?: string; resolved: boolean; uses: readonly { elementName: string; processLevel: boolean; raci?: readonly string[] }[] }[] = []) =>
  entries.map((e) => [e.name ?? `[${e.id}]`, e.uses.map((u) => `${u.processLevel ? '(process)' : u.elementName}${u.raci ? ` ${u.raci.join('')}` : ''}`)]);

describe('processCard', () => {
  test('Check-in', async () => {
    const card = await cardOf('check-in');
    expect(card).toMatchObject({ slug: 'check-in', name: 'Check-in', id: 'process-h1chk1n0a2b3', checked: true, calledBy: [], lastRun: null });
    expect(card).not.toHaveProperty('unreadable');
    expect(brief(card.roles)).toEqual([
      ['Auditor', ['Take payment I']],
      ['Billing clerk', ['Take payment R']],
      ['Receptionist', ['Greet guest R', 'Verify booking R']],
      ['Shift supervisor', ['Verify booking A']],
    ]);
    expect(brief(card.systems)).toEqual([['Property system', ['Verify booking', 'Take payment']], [`[${SYSTEM_MISSING}]`, ['Take payment']]]);
    expect(card.systems![1]).toMatchObject({ id: SYSTEM_MISSING, resolved: false });
    expect(card.documents).toEqual([]);
    expect(brief(card.inputs)).toEqual([['Registration card', ['Verify booking']]]);
    expect(brief(card.outputs)).toEqual([['Registration card', ['Take payment']]]);
    expect(card.risks!.map((r) => r.name)).toEqual(['Card fraud at the desk', 'Overbooking']);
    expect(brief(card.controls)).toEqual([
      ['Card tokenisation', ['Take payment']],
      ['Daily booking reconciliation', ['(process)']],
      ['Deposit check at booking', ['Verify booking']],
    ]);
    expect(card.calls).toEqual([{ element: 'Call_Bill', elementName: 'Bill the stay', calledElement: 'Process_Billing', target: { slug: 'billing', name: 'Billing' } }]);
  });

  test('Billing', async () => {
    const card = await cardOf('billing');
    expect(brief(card.roles).map(([name, uses]) => [name, (uses as string[]).map((u) => u.split(' ').at(-1))])).toEqual([['Billing clerk', ['R']], ['[rol-legacy]', ['C']]]);
    expect(card.documents!.map((d) => d.name)).toEqual(['Invoice template']);
    expect(card.risks!.map((r) => [r.name ?? `[${r.id}]`, r.uses[0]!.processLevel])).toEqual([['Guest data leak', true], ['[risk-legacy]', false]]);
    expect(card.calls.map((c) => c.target?.name)).toEqual(['Archive']);
    expect(card.calledBy.map((c) => [c.processName, c.elementName])).toEqual([['Check-in', 'Bill the stay'], ['Check-out', 'Bill the stay']]);
  });

  test('a pool and its process are one place, listed once (#908)', async () => {
    const pooled = editXml(hotel, 'check-in', (xml) =>
      xml.replace('<bpmn:process ', '<bpmn:collaboration id="Collab"><bpmn:participant id="Pool" processRef="Process_CheckIn" /></bpmn:collaboration><bpmn:process '));
    const model = processesOf(pooled).find((p) => p.slug === 'check-in')!.model.xml;
    const both = editXml(pooled, 'check-in', () => model);
    const xml = await annotateElement(model, 'Pool', { refs: { controlRef: [RECONCILIATION] } });
    const card = await cardOf('check-in', editXml(both, 'check-in', () => xml));
    expect(card.controls!.find((c) => c.id === RECONCILIATION)!.uses).toEqual([
      { element: 'Process_CheckIn', elementName: 'Check-in', processLevel: true },
    ]);
  });

  test('without a catalog the ids are as typed and nothing is looked up', async () => {
    const { catalog: _catalog, formatVersion: _version, maps: _maps, ...rest } = hotel;
    const card = await processCard(rest, idOf(rest, 'check-in'));
    expect(card.checked).toBe(false);
    expect(card.roles!.find((r) => r.id === RECEPTIONIST)).toEqual(expect.objectContaining({ resolved: false }));
    expect(card.roles!.some((r) => 'name' in r)).toBe(false);
    const book = processCardWorkbook(card);
    expect(JSON.stringify(readWorkbook(book.bytes))).not.toContain('W-');
  });

  test('an unreadable model has no reference lists, and keeps calls and callers', async () => {
    const card = await cardOf('archive', broken());
    expect(card.unreadable).toBeTruthy();
    for (const list of ['roles', 'systems', 'documents', 'inputs', 'outputs', 'risks', 'controls']) expect(card).not.toHaveProperty(list);
    expect(card.calledBy.map((c) => c.processName)).toEqual(['Billing']);
    // Another broken model does not matter.
    expect((await cardOf('check-in', broken())).roles).toHaveLength(4);
    const sheets = readWorkbook(processCardWorkbook(card).bytes);
    expect(sheets.find((s) => s.name === 'Roles')!.rows[1]![0]).toBe(`Not checked: ${card.unreadable}`);
  });

  test('an unknown process is a RangeError', async () => {
    for (const id of ['constructor', '__proto__', 'nope']) await expect(processCard(hotel, id)).rejects.toThrow(RangeError);
  });
});

describe('objectCard', () => {
  test('Receptionist', async () => {
    const card = await objectCard(hotel, 'role', RECEPTIONIST);
    expect(card.processUses.flatMap((p) => p.uses.map((u) => `${p.name}: ${u.elementName} ${u.relation}`))).toEqual([
      'Check-in: Greet guest responsibility:R',
      'Check-in: Verify booking responsibility:R',
      'Check-out: Close the stay responsibility:R',
    ]);
    expect(card.objectUses.map((u) => `${u.id}.${u.field}`).sort()).toEqual(
      [`${DEPOSIT_CHECK}.ownerRef`, `${RECEPTIONIST_DAY}.roleRefs`, `${NO_SHOW}.ownerRef`].sort());
    expect(card.holders!.positions.map((p) => p.name)).toEqual(['Receptionist (day)']);
    expect(card.holders!.persons.map((p) => p.name)).toEqual(['Ben Carter', 'Dana Kowal']);
    expect(card.poolLinks).toEqual([]);
    expect(card.unreadable).toEqual([]);
  });

  test('the process uses are the usage index\'s (where used)', async () => {
    const index = await usageIndex(hotel);
    for (const object of INSIGHTS_CATALOG.filter((o) => ['role', 'unit', 'system', 'document', 'risk', 'control'].includes(o.type))) {
      const card = await objectCard(hotel, object.type, object.id);
      const flat = card.processUses.flatMap((p) => p.uses.map((u) => `${p.slug}/${u.element}/${u.relation}`));
      expect(flat).toEqual(index.uses[`${object.type}/${object.id}`]!.flatMap((u) => ('slug' in u ? [`${u.slug}/${u.element}/${u.relation}`] : [])));
      expect(card.objectUses).toHaveLength(index.uses[`${object.type}/${object.id}`]!.length - flat.length);
    }
  });

  test('the risk called constructor', async () => {
    const card = await objectCard(hotel, 'risk', ARCHIVE_LOST);
    expect(card.processUses.map((p) => [p.name, p.uses.map((u) => u.elementName)])).toEqual([['Archive', ['File documents']]]);
    expect(card.inherent).toMatchObject({ state: 'placed', likelihood: 2, impact: 4, score: 8, band: 'Medium' });
    expect(card.residual).toMatchObject({ state: 'not-placeable', reason: 'incomplete' });
  });

  test('another type, or no such object, is no-reference', async () => {
    for (const [type, id] of [['risk', 'toString'], ['risk', '__proto__'], ['role', 'nope'], ['person', BEN_CARTER], ['position', RECEPTIONIST_DAY], ['constructor', 'x'], ['unit', RECEPTIONIST]] as const) {
      const error = await objectCard(hotel, type, id).then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(CatalogError);
      expect((error as CatalogError).problem.reason).toBe('no-reference');
    }
  });

  test('a dangling reference stays, unresolved', async () => {
    const card = await objectCard(hotel, 'risk', DATA_LEAK);
    expect(card.controls).toEqual([
      expect.objectContaining({ id: TOKENISATION, name: 'Card tokenisation', resolved: true }),
      { field: 'controlRefs', type: 'control', id: CONTROL_MISSING, resolved: false },
    ]);
  });

  test('a parentRef loop and two processes calling each other are finite (#761)', async () => {
    const loop = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === OPERATIONS ? { ...o, parentRef: FRONT_OFFICE } : o)) };
    const calls = editXml(loop, 'archive', (xml) => xml.replace('<bpmn:task id="Task_File"', '<bpmn:callActivity calledElement="Process_Billing" id="Task_File"').replace(/(id="Task_File"[\s\S]*?)<\/bpmn:task>/, '$1</bpmn:callActivity>'));
    expect((await objectCard(calls, 'unit', OPERATIONS)).references).toEqual([expect.objectContaining({ id: FRONT_OFFICE, resolved: true })]);
    expect((await cardOf('billing', calls)).calledBy.map((c) => c.processName)).toContain('Archive');
    expect((await cardOf('archive', calls)).calls.map((c) => c.target?.name)).toEqual(['Billing']);
  });

  test('an unreadable process is listed, and pause is awaited between processes', async () => {
    let pauses = 0;
    const { index, unreadable } = await usageOfReadable(broken(), { pause: async () => void pauses++ });
    expect(pauses).toBe(4);
    expect(unreadable).toEqual([{ slug: 'archive', id: 'process-h4arch1v8f9g', name: 'Archive', message: (await cardOf('archive', broken())).unreadable }]);
    expect(index.uses[`risk/${ARCHIVE_LOST}`]).toEqual([]);
    expect(index.uses[`risk/${OVERBOOKING}`]).toHaveLength(1);
    await expect(usageIndex(broken())).rejects.toThrow();
    pauses = 0;
    const card = await objectCard(broken(), 'role', RECEPTIONIST, { pause: () => void pauses++ });
    expect(card.unreadable.map((p) => p.name)).toEqual(['Archive']);
    // Once per process read, then once per process with uses.
    expect(pauses).toBe(4 + 2);
  });

  test('usageOfReadable is usageIndex when every model reads', async () => {
    expect(await usageOfReadable(hotel)).toEqual({ index: await usageIndex(hotel), unreadable: [] });
  });
});

test.each(['constructor', '__proto__', 'toString'])('a BPMN element called %s is read, or its process is listed', async (id) => {
  const odd = editXml(hotel, 'check-in', (xml) => xml.replaceAll('Task_Payment', id));
  const card = await cardOf('check-in', odd);
  const seen = card.unreadable !== undefined || card.systems!.some((s) => s.uses.some((u) => u.element === id && u.elementName === 'Take payment'));
  expect(seen).toBe(true);
  const object = await objectCard(odd, 'system', PROPERTY_SYSTEM);
  expect(object.unreadable.length > 0 || object.processUses[0]!.uses.some((u) => u.element === id && u.elementName === 'Take payment')).toBe(true);
});

describe('last run and workbooks', () => {
  let result: RunResult;
  let scenario: Record<string, unknown>;
  beforeAll(async () => {
    const { ir } = await parseBpmn(processesOf(hotelRepository(HOTEL_CATALOG)).find((p) => p.slug === 'check-in')!.model.xml);
    scenario = defaultScenario(ir);
    result = simulate(ir, parseScenario(scenario).data as ResolvedScenario, { log: false });
  });

  const withRun = (over: RunResult, savedAt?: string): ProjectDocument =>
    edit(hotel, 'check-in', (p) => ({
      scenarios: { 'as-is.scenario.json': scenario },
      runs: [storedRun({ id: 'run-a', scenarioName: 'as-is.scenario.json', result: over, xml: p.model.xml, scenario, modelRevision: p.model.revision, scenarioRevision: 0, savedAt })],
    }));

  test('figures are those of the stored run', async () => {
    const { lastRun } = await cardOf('check-in', withRun(result, '2026-12-02T09:30:00.000Z'));
    expect(result.process.completed).toBeGreaterThan(0);
    const { cycleTime, waitTime, byEndEvent: _by, withinServiceLevel: _level, ...rest } = result.process;
    expect(lastRun).toEqual({
      runId: 'run-a', savedAt: '2026-12-02T09:30:00.000Z', modelChanged: false, scenarioChanged: false, undated: 0,
      scenarioName: 'as-is.scenario.json', baseTimeUnit: 'min', cancelled: false,
      figures: { ...rest, cycleTime: { mean: cycleTime.mean, p50: cycleTime.p50, p90: cycleTime.p90 }, waitTime: { mean: waitTime.mean }, replications: 3 },
    });
  });

  test('with no completed case the times and the cost per case are absent, not 0', async () => {
    const zero = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
    const none = { ...result, process: { ...result.process, completed: 0, cycleTime: zero, waitTime: zero, costPerCase: 0, throughputPerHour: 0 } };
    const card = await cardOf('check-in', withRun(none));
    const { figures } = card.lastRun!;
    for (const key of ['cycleTime', 'waitTime', 'costPerCase']) expect(figures).not.toHaveProperty(key);
    expect(figures).toMatchObject({ completed: 0, started: result.process.started, totalCost: result.process.totalCost });
    const [headers, row] = readWorkbook(processCardWorkbook(card).bytes).find((s) => s.name === 'Last run')!.rows;
    const cell = (header: string) => row![headers!.indexOf(header)] ?? null;
    for (const header of ['Cycle time mean (s)', 'Cycle time p50 (s)', 'Cycle time p90 (s)', 'Wait time mean (s)', 'Cost per case (run currency)']) expect(cell(header)).toBeNull();
    expect(cell('Cases completed')).toBe(0);
    expect(cell('Total cost (run currency)')).toBe(result.process.totalCost);
    expect(cell('Saved at (UTC)')).toBe('date unknown');
    const [spanish] = readWorkbook(processCardWorkbook(card, 'es').bytes).find((s) => s.name === 'Última corrida')!.rows;
    expect(spanish).toEqual(expect.arrayContaining(['Costo por caso (moneda de la corrida)', 'Costo total (moneda de la corrida)']));
  });

  const rowsOf = (bytes: Uint8Array) => new Map(readWorkbook(bytes).map((s) => [s.name, s.rows.length - 1]));

  test('the process workbook has exactly the rows of the card', async () => {
    const card = await cardOf('check-in');
    const uses = (list: typeof card.roles) => list!.reduce((n, e) => n + e.uses.length, 0);
    const { bytes } = processCardWorkbook(card);
    expect(Object.fromEntries(rowsOf(bytes))).toEqual({
      Process: 1, Roles: uses(card.roles), Systems: uses(card.systems), Documents: 0, Inputs: 1, Outputs: 1, Risks: uses(card.risks),
      Controls: uses(card.controls), Calls: 1, 'Called by': 0, 'Last run': 1,
    });
    expect(processCardWorkbook(card).bytes).toEqual(bytes);
    expect(readWorkbook(processCardWorkbook(card, 'es').bytes).map((s) => s.name)).toContain('Llamado por');
  });

  test('the object workbook names persons only when asked', async () => {
    const card = await objectCard(hotel, 'role', RECEPTIONIST);
    const text = (bytes: Uint8Array) => JSON.stringify(readWorkbook(bytes));
    const { bytes } = objectCardWorkbook(card);
    for (const secret of ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL]) expect(text(bytes)).not.toContain(secret);
    expect(text(bytes)).toContain('2 persons, names not included');
    const named = text(objectCardWorkbook(card, { includePersons: true }).bytes);
    for (const name of ['Ben Carter', 'Dana Kowal']) expect(named).toContain(name);
    expect(Object.fromEntries(rowsOf(bytes))).toMatchObject({ References: 1, 'Used in processes': 3, 'Used by objects': 3, 'Unreadable processes': 0, Holders: 2, 'Pool links': 0 });
    expect(objectCardWorkbook(card).bytes).toEqual(bytes);
  });

  test('every object card writes a workbook', async () => {
    for (const [type, id] of [['risk', ARCHIVE_LOST], ['risk', CARD_FRAUD], ['unit', OPERATIONS], ['system', PROPERTY_SYSTEM], ['document', REGISTRATION_CARD], ['control', RECONCILIATION], ['role', AUDITOR], ['role', BILLING_CLERK], ['role', SHIFT_SUPERVISOR]] as const) {
      expect(readWorkbook(objectCardWorkbook(await objectCard(hotel, type, id), { locale: 'es' }).bytes).length).toBeGreaterThan(4);
    }
  });
});

describe('objectCard with maps (#1158, RM-07 § 11.2)', () => {
  const node = (id: string, object: string, over: Record<string, unknown> = {}) =>
    ({ id, kind: 'object' as const, x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object }, ...over });
  const map = (id: string, name: string, nodes: MapDocument['nodes']): MapDocument =>
    ({ formatVersion: 1, id, name, kind: 'applications', revision: 1, nodes, links: [] });

  test('the Hotel: where a system is shown, with its group', async () => {
    const hotel = mapKindsHotel();
    expect((await objectCard(hotel, 'system', PMS)).mapUses).toEqual([
      { map: 'map-app1icat10n1', mapName: 'Applications', node: 'node-pms000000001', nodeName: 'Property system', group: 'Front office' },
    ]);
    const gateway = (await objectCard(hotel, 'system', PAYMENT_GATEWAY)).mapUses!;
    expect(gateway).toEqual([{ map: 'map-app1icat10n1', mapName: 'Applications', node: 'node-pay000000001', nodeName: 'Payment gateway' }]);
    const sheets = readWorkbook(objectCardWorkbook(await objectCard(hotel, 'system', PMS), { locale: 'es' }).bytes);
    const names = sheets.map((s) => s.name);
    expect(names.indexOf('Mapas')).toBe(names.indexOf('Uso en objetos') + 1);
    expect(sheets.find((s) => s.name === 'Mapas')!.rows.at(1)).toEqual(['map-app1icat10n1', 'Applications', 'node-pms000000001', 'Property system', 'Front office']);
  });

  test('by map name, map id and node order; on no map, no key and no sheet', async () => {
    const hotel = mapKindsHotel([
      map('map-a00000000001', 'Zeta', [node('node-z00000000001', PMS)]),
      map('map-c00000000001', 'Alpha', [node('node-c00000000002', PMS, { name: 'Second' }), node('node-c00000000001', PMS)]),
      map('map-b00000000001', 'Alpha', [node('node-b00000000001', PMS)]),
    ]);
    expect((await objectCard(hotel, 'system', PMS)).mapUses!.map((u) => [u.map, u.node, u.nodeName])).toEqual([
      ['map-b00000000001', 'node-b00000000001', 'Property system'],
      ['map-c00000000001', 'node-c00000000002', 'Second'],
      ['map-c00000000001', 'node-c00000000001', 'Property system'],
      ['map-a00000000001', 'node-z00000000001', 'Property system'],
    ]);
    const none = await objectCard(hotel, 'system', PAYMENT_GATEWAY);
    expect(none).not.toHaveProperty('mapUses');
    expect(readWorkbook(objectCardWorkbook(none).bytes).map((s) => s.name)).not.toContain('Maps');
  });
});

describe('products and data in the cards (#1250, RM-08 § 10)', () => {
  const hotelWithProducts = (task = '') => withMakesAndUses(productsHotel(RELATED_BOOKING), task);
  const sheets = (bytes: Uint8Array) => new Map(readWorkbook(bytes).map((s) => [s.name, s.rows]));
  const checkIn = 'Process_CheckIn';
  const at = { element: 'Task_Verify', elementName: 'Verify booking', processLevel: false };

  test('Check-in: `uses` and then `makes`, after `controls`, and a sheet for each before `Calls`', async () => {
    const card = await cardOf('check-in', hotelWithProducts());
    expect(Object.keys(card).slice(Object.keys(card).indexOf('controls'), Object.keys(card).indexOf('calls') + 1))
      .toEqual(['controls', 'uses', 'makes', 'calls']);
    expect(card.uses).toEqual([{ type: 'data-entity', id: BOOKING, name: 'Booking', resolved: true, uses: [at] }]);
    expect(card.makes).toEqual([
      { type: 'data-entity', id: BOOKING, name: 'Booking', resolved: true, uses: [at] },
      { type: 'product', id: HOTEL_STAY, name: 'Hotel stay', resolved: true, uses: [{ element: checkIn, elementName: 'Check-in', processLevel: true }] },
    ]);
    expect(Object.keys(card.uses![0]!)).toEqual(['type', 'id', 'name', 'resolved', 'uses']);
    const book = readWorkbook(processCardWorkbook(card).bytes);
    const names = book.map((s) => s.name);
    expect(names.slice(names.indexOf('Controls'), names.indexOf('Calls') + 1)).toEqual(['Controls', 'Uses', 'Makes', 'Calls']);
    expect(book.find((s) => s.name === 'Makes')!.rows).toEqual([
      ['Type', 'Id', 'Name', 'In catalog', 'Element id', 'Element name'],
      ['data-entity', BOOKING, 'Booking', 'yes', 'Task_Verify', 'Verify booking'],
      ['product', HOTEL_STAY, 'Hotel stay', 'yes', checkIn, 'the process'],
    ]);
    const spanish = sheets(processCardWorkbook(card, 'es').bytes);
    expect([...spanish.keys()]).toEqual(expect.arrayContaining(['Usa', 'Produce']));
  });

  test('one entry per type and id; an unknown type and a lost id stay unresolved, an empty id is not listed', async () => {
    const card = await cardOf('check-in', hotelWithProducts(
      `<lilaobjects:uses type="product" ref="${BOOKING}" /><lilaobjects:uses type="data-entity" ref="${BOOKING}" /><lilaobjects:uses type="constructor" ref="__proto__" /><lilaobjects:uses type="product" ref="" />`,
    ));
    expect(card.uses!.map((e) => [e.type, e.id, e.resolved, e.uses.length])).toEqual([
      ['constructor', '__proto__', false, 1],
      ['data-entity', BOOKING, true, 1],
      ['product', BOOKING, false, 1],
    ]);
  });

  test('neither key nor sheet without them, or with a model that cannot be read', async () => {
    for (const document of [productsHotel(), edit(hotelWithProducts(), 'check-in', () => ({ model: { xml: '<nope' } as never }))]) {
      const card = await cardOf('check-in', document);
      expect(card).not.toHaveProperty('uses');
      expect(card).not.toHaveProperty('makes');
      expect([...sheets(processCardWorkbook(card).bytes).keys()]).not.toContain('Uses');
    }
  });

  test('Booking and Guest: the words of the relation on both rows, and `Labels` only in the sheet that has them', async () => {
    const document = hotelWithProducts();
    const booking = await objectCard(document, 'data-entity', BOOKING);
    expect(booking.object).toEqual(RELATED_BOOKING);
    expect(booking.references).toEqual([{ field: 'relatesTo', type: 'data-entity', id: GUEST, name: 'Guest', resolved: true, labels: ['made by'] }]);
    expect(booking.processUses.flatMap((p) => p.uses.map((u) => `${u.element} ${u.relation}`)))
      .toEqual(['Task_Verify uses:data-entity', 'Task_Verify makes:data-entity']);
    const guest = await objectCard(document, 'data-entity', GUEST);
    expect(guest.objectUses).toEqual([{ type: 'data-entity', id: BOOKING, name: 'Booking', field: 'relatesTo', labels: ['made by'] }]);

    const head = (card: typeof booking, sheet: string) => sheets(objectCardWorkbook(card).bytes).get(sheet)![0]!;
    expect(head(booking, 'References').at(-1)).toBe('Labels');
    expect(head(booking, 'Used by objects')).not.toContain('Labels');
    expect(head(guest, 'Used by objects').at(-1)).toBe('Labels');
    expect(head(guest, 'References')).not.toContain('Labels');
    expect(sheets(objectCardWorkbook(guest, { locale: 'es' }).bytes).get('Uso en objetos')![0]!.at(-1)).toBe('Etiquetas');
    expect(sheets(objectCardWorkbook(booking).bytes).get('Object')!).toContainEqual(['dataFields', JSON.stringify(RELATED_BOOKING['dataFields'])]);
  });

  test('labels are each once, in file order, and absent without words', async () => {
    const relatesTo = [{ ref: GUEST }, { ref: GUEST, label: 'b' }, { ref: GUEST, label: 'a' }, { ref: GUEST, label: 'b' }, { ref: BOOKING }, { ref: 'constructor', label: '__proto__' }];
    const card = await objectCard(productsHotel({ ...RELATED_BOOKING, relatesTo }), 'data-entity', BOOKING);
    expect(card.references.map((r) => [r.id, r.labels])).toEqual([[GUEST, ['b', 'a']], [BOOKING, undefined], ['constructor', ['__proto__']]]);
    expect(card.objectUses[0]).not.toHaveProperty('labels');
    expect(sheets(objectCardWorkbook(card).bytes).get('References')![1]!.at(-1)).toBe('b; a');
  });

  test('a product: its components, its owner and the process that makes it', async () => {
    const card = await objectCard(hotelWithProducts(), 'product', HOTEL_STAY);
    expect(card.references.map((r) => `${r.field} ${r.name}`)).toEqual(['ownerRef Product manager', 'componentRefs Room night', 'componentRefs Breakfast']);
    expect(card.processUses).toMatchObject([{ slug: 'check-in', uses: [{ element: checkIn, processLevel: true, relation: 'makes:product' }] }]);
  });
});
