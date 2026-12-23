/**
 * The repository summary with its workbook (#926), over the Insights Hotel.
 */
import { beforeAll, describe, expect, test } from 'vitest';

import { annotateElement } from '../../src/bpmn/index.js';
import {
  lintCatalog,
  objectCard,
  objectCardWorkbook,
  processesOf,
  repositorySummary,
  repositorySummaryWorkbook,
  riskControlMatrix,
  riskCoverage,
  summaryWithoutPersons,
  usageIndex,
  withMaps,
  withProcesses,
  type CatalogObject,
  type MapDocument,
  type ProcessDocument,
  type ProjectDocument,
  type RepositorySummary,
  type SummarySection,
} from '../../src/project/index.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { FRONT_OFFICE, OPERATIONS, RECEPTIONIST } from './fixtures/hotel.js';
import {
  BEN_CARTER,
  DANA_KOWAL,
  INSIGHTS_CATALOG,
  POSITION_MISSING,
  PROPERTY_SYSTEM,
  RECEPTIONIST_DAY,
  insightsHotelRepository,
} from './fixtures/insights-hotel.js';
import { MAP_KINDS_CATALOG, mapKindsHotel, PAYMENT_GATEWAY } from './fixtures/map-kinds-hotel.js';
import { BACK_OFFICE_MAP, HOTEL_MAP } from './fixtures/maps-hotel.js';
import { entity, product, productsHotel, RELATED_BOOKING, withMakesAndUses } from './fixtures/products-hotel.js';
import { GUEST, BOOKING_DESK, PERSON_SUPPLIER, sipocHotelRepository, UNIT_MISSING } from './fixtures/sipoc-hotel.js';

const SECTIONS = [
  'activitiesWithoutResponsible',
  'unresolvedReferences',
  'unresolvedCalls',
  'unresolvedPoolLinks',
  'unresolvedMapTargets',
  'unusedObjects',
  'risksWithoutControl',
  'elementsWithUncontrolledRisk',
  'risksWithoutAssessment',
] as const;

let hotel: ProjectDocument;
let summary: RepositorySummary;
beforeAll(async () => {
  hotel = await insightsHotelRepository();
  summary = await repositorySummary(hotel);
});

/** `[rows, examined]`, or why the section was not checked. */
const totals = (of: RepositorySummary): Record<string, unknown> =>
  Object.fromEntries(SECTIONS.map((name) => [name, of[name].checked ? [of[name].rows.length, of[name].examined] : of[name].reason]));
const rowsOf = <Row>(section: SummarySection<Row>): readonly Row[] => (section.checked ? section.rows : []);

const edit = (document: ProjectDocument, slug: string, over: (xml: string) => string): ProjectDocument =>
  withProcesses(
    document,
    processesOf(document).map((p): ProcessDocument => (p.slug === slug ? { ...p, model: { ...p.model, xml: over(p.model.xml) } } : p)),
    { repository: true },
  );
const withCatalogOf = (catalog: readonly CatalogObject[]): ProjectDocument => ({ ...hotel, catalog });

test('the Insights Hotel', () => {
  expect(totals(summary)).toEqual({
    activitiesWithoutResponsible: [4, 10],
    unresolvedReferences: [7, 58],
    unresolvedCalls: [1, 4],
    unresolvedPoolLinks: [0, 0],
    unresolvedMapTargets: [0, 0],
    unusedObjects: [3, 23],
    risksWithoutControl: [2, 6],
    elementsWithUncontrolledRisk: [4, 6],
    risksWithoutAssessment: [3, 6],
  });
  expect(summary.unreadable).toEqual([]);
  expect(rowsOf(summary.activitiesWithoutResponsible).map((r) => `${r.slug}/${r.element}`)).toEqual([
    'check-in/Call_Bill', 'billing/Call_Archive', 'check-out/Call_Bill', 'check-out/Call_Partner',
  ]);
  expect(rowsOf(summary.unresolvedReferences).map((r) => r.id).sort()).toEqual([
    'control-h9m1ss1ng0c0', 'document-h9m1ss1ng0d0', POSITION_MISSING, 'risk-legacy', 'risk-scale-h0ld3x3x3sc0', 'rol-legacy', 'system-h0gh0st0000x',
  ]);
  expect(rowsOf(summary.unresolvedCalls)[0]).toMatchObject({ calledElement: 'Process_Missing', reason: 'missing' });
  expect(rowsOf(summary.unusedObjects).map((r) => r.name)).toEqual(['Fax gateway', 'No-show without deposit', 'Key card audit']);
  expect(rowsOf(summary.risksWithoutControl).map((r) => r.name)).toEqual(['Archived records lost', 'Lost key cards']);
  expect(rowsOf(summary.elementsWithUncontrolledRisk).map((r) => [r.slug, r.elementName, r.processLevel])).toEqual([
    ['billing', 'Billing', true],
    ['billing', 'Issue invoice', false],
    ['check-out', 'Close the stay', false],
    ['archive', 'File documents', false],
  ]);
  expect(rowsOf(summary.risksWithoutAssessment).map((r) => [r.name, r.state, r.reason])).toEqual([
    ['Guest data leak', 'scale-not-in-catalog', undefined],
    ['Lost key cards', 'not-placeable', 'outside'],
    ['No-show without deposit', 'not-assessed', undefined],
  ]);
});

test('the figures are those of the views they come from', async () => {
  const lint = (await lintCatalog(hotel)).filter((w) => w.code === 'W-ACTIVIDAD-SIN-RESPONSABLE') as { slug: string; element: string }[];
  expect(rowsOf(summary.activitiesWithoutResponsible).map((r) => [r.slug, r.element])).toEqual(lint.map((w) => [w.slug, w.element]));
  const index = await usageIndex(hotel);
  expect(rowsOf(summary.unresolvedReferences)).toHaveLength(index.unresolved.length);
  expect(rowsOf(summary.risksWithoutControl).map((r) => r.id)).toEqual(riskControlMatrix(hotel.catalog!).risksWithoutControls);
  const coverage = await riskCoverage(hotel, index);
  expect(rowsOf(summary.elementsWithUncontrolledRisk).map((r) => r.element)).toEqual(coverage.flatMap((p) => p.elementsWithoutControl.map((e) => e.element)));
});

test('a reference an element holds twice is one, here and on the object card', async () => {
  const twice = edit(hotel, 'check-in', (xml) => {
    const [reference] = xml.match(new RegExp(`<lila:systemRef ref="${PROPERTY_SYSTEM}"\\s*/>`))!;
    const [missing] = xml.match(/<lila:systemRef ref="system-h0gh0st0000x"\s*\/>/)!;
    return xml.replace(reference!, reference + reference).replace(missing!, missing + missing);
  });
  expect(totals(await repositorySummary(twice))).toEqual(totals(summary));
  const card = await objectCard(twice, 'system', PROPERTY_SYSTEM);
  expect(card.processUses).toEqual((await objectCard(hotel, 'system', PROPERTY_SYSTEM)).processUses);
});

test('the Holders sheet names the object, not its kind, in the export report', async () => {
  const lossy = INSIGHTS_CATALOG.map((o) => (o.id === RECEPTIONIST_DAY ? { ...o, name: 'Day\u0001shift' } : o));
  const { report } = objectCardWorkbook(await objectCard(withCatalogOf(lossy), 'role', RECEPTIONIST));
  expect(report.lossy.map((l) => l.id)).toContain(RECEPTIONIST_DAY);
});

test('maps: a node that targets no process', async () => {
  const hotelMap = HOTEL_MAP.replace('process-h4arch1v8f9g', 'process-zz9m1ss1ng00');
  const of = await repositorySummary(withMaps(hotel, [JSON.parse(hotelMap), JSON.parse(BACK_OFFICE_MAP)]));
  expect(totals(of).unresolvedMapTargets).toEqual([1, 6]);
  expect(rowsOf(of.unresolvedMapTargets)[0]).toMatchObject({ node: 'node-arch1v300001', mapName: 'Hotel', process: 'process-zz9m1ss1ng00' });
});

test('loops of units and of calls end', async () => {
  const catalog = INSIGHTS_CATALOG.map((o) => (o.id === OPERATIONS ? { ...o, parentRef: FRONT_OFFICE } : o));
  const document = edit(withCatalogOf(catalog), 'archive', (xml) =>
    xml.replace(/<bpmn:\w*[tT]ask id="Task_File"/, '<bpmn:callActivity id="Task_File" calledElement="Process_Billing"')
      .replace(/(<bpmn:callActivity id="Task_File"[\s\S]*?)<\/bpmn:\w*[tT]ask>/, '$1</bpmn:callActivity>'));
  const of = await repositorySummary(document);
  expect(of.unreadable).toEqual([]);
  expect(totals(of)).toMatchObject({ unresolvedReferences: [7, expect.any(Number)], unresolvedCalls: [1, 5] });
});

test('without a catalog, what needs one is not checked', async () => {
  const { catalog: _catalog, formatVersion: _version, maps: _maps, ...plain } = hotel as ProjectDocument & { formatVersion?: unknown };
  const of = await repositorySummary(plain as ProjectDocument);
  expect(totals(of)).toEqual({
    activitiesWithoutResponsible: [4, 10],
    unresolvedReferences: 'no-catalog',
    unresolvedCalls: [1, 4],
    unresolvedPoolLinks: 'no-catalog',
    unresolvedMapTargets: [0, 0],
    unusedObjects: 'no-catalog',
    risksWithoutControl: 'no-catalog',
    elementsWithUncontrolledRisk: 'no-catalog',
    risksWithoutAssessment: 'no-catalog',
  });
  const [overview] = readWorkbook(repositorySummaryWorkbook(of).bytes);
  expect(overview!.rows[2]).toEqual(['Unresolved references', null, null, 'Not checked: no catalog']);
});

test('a catalog with no risks was checked and examined none', async () => {
  const of = await repositorySummary(withCatalogOf(INSIGHTS_CATALOG.filter((o) => o.type !== 'risk' && o.type !== 'control')));
  expect(totals(of)).toMatchObject({ risksWithoutControl: [0, 0], risksWithoutAssessment: [0, 0] });
  expect(of.elementsWithUncontrolledRisk.checked).toBe(true);
});

test('pool links: unresolved and malformed ones', async () => {
  const catalog = INSIGHTS_CATALOG.map((o) =>
    o.id === RECEPTIONIST ? { ...o, poolLinks: [{ process: 'process-zz9m1ss1ng00', pool: 'desk' }] } : o);
  const of = await repositorySummary(withCatalogOf(catalog));
  expect(totals(of).unresolvedPoolLinks).toEqual([1, 1]);
  expect(rowsOf(of.unresolvedPoolLinks)[0]).toMatchObject({ id: RECEPTIONIST, reason: 'process', pool: 'desk' });
  const broken = await repositorySummary(withCatalogOf(INSIGHTS_CATALOG.map((o) => (o.id === RECEPTIONIST ? { ...o, poolLinks: 'desk' } : o))));
  expect(totals(broken).unresolvedPoolLinks).toEqual([1, 1]);
});

test('an unused object with the id constructor is listed once', async () => {
  const system = { type: 'system', id: 'constructor', name: 'Spare', revision: 1 };
  const of = await repositorySummary(withCatalogOf([...INSIGHTS_CATALOG, system, system]));
  expect(rowsOf(of.unusedObjects).filter((r) => r.id === 'constructor' && r.type === 'system')).toHaveLength(1);
});

describe.each(['constructor', '__proto__', 'toString'])('a BPMN element with the id %s', (id) => {
  test('is read with its rows or its process is listed unreadable', async () => {
    const document = edit(hotel, 'check-out', (xml) => xml.replaceAll('Call_Partner', id));
    const of = await repositorySummary(document);
    const listed = rowsOf(of.activitiesWithoutResponsible).some((r) => r.element === id);
    expect(listed || of.unreadable.some((p) => p.slug === 'check-out')).toBe(true);
  });
});

test('a process that cannot be read', async () => {
  const of = await repositorySummary(edit(hotel, 'archive', (xml) => xml.replace(/(<bpmn:endEvent id=")[^"]*"/, '$1Start_1"')));
  expect(of.unreadable.map((p) => p.slug)).toEqual(['archive']);
  expect(of.unusedObjects).toEqual({ checked: false, reason: 'unreadable-process' });
  for (const name of ['activitiesWithoutResponsible', 'unresolvedReferences', 'unresolvedCalls', 'elementsWithUncontrolledRisk'] as const) {
    expect(of[name]).toMatchObject({ checked: true, partial: true });
  }
  expect(of.risksWithoutControl).not.toHaveProperty('partial');
  const sheets = readWorkbook(repositorySummaryWorkbook(of).bytes);
  expect(sheets.at(-1)!.rows[1]![0]).toBe('archive');
});

test('pause is awaited between processes', async () => {
  let pauses = 0;
  expect(await repositorySummary(hotel, { pause: () => void (pauses += 1) })).toEqual(summary);
  expect(pauses).toBeGreaterThanOrEqual(3 * processesOf(hotel).length);
});

describe('the workbook', () => {
  const textOf = (bytes: Uint8Array): string => JSON.stringify(readWorkbook(bytes));

  test('matches the summary row for row, and the same input gives the same bytes', async () => {
    const { bytes, report } = repositorySummaryWorkbook(summary);
    const [overview, ...sheets] = readWorkbook(bytes);
    expect(overview!.rows.slice(1).map((row) => [Number(row[1]), Number(row[2])])).toEqual(SECTIONS.map((name) => totals(summary)[name]));
    expect(sheets.slice(0, SECTIONS.length).map((s) => s.rows.length - 1)).toEqual(SECTIONS.map((name) => rowsOf<unknown>(summary[name]).length));
    expect(sheets[5]!.rows.slice(1).map((row) => row[2])).toEqual(rowsOf(summary.unusedObjects).map((r) => r.name));
    expect(report).toEqual({ lossy: [], tooLong: [] });
    expect(repositorySummaryWorkbook(await repositorySummary(hotel)).bytes).toEqual(bytes);
    expect(textOf(repositorySummaryWorkbook(summary, { locale: 'es' }).bytes)).toContain('Objetos sin uso');
  });

  test('a person is named only when asked', () => {
    const plain = textOf(repositorySummaryWorkbook(summary).bytes);
    for (const secret of ['Dana Kowal', DANA_KOWAL, 'Ben Carter', BEN_CARTER]) expect(plain).not.toContain(secret);
    expect(plain).toContain('name not included');
    expect(plain).toContain(POSITION_MISSING);
    expect(textOf(repositorySummaryWorkbook(summary, { includePersons: true }).bytes)).toContain('Dana Kowal');
    expect(JSON.stringify(summaryWithoutPersons(summary))).not.toContain(DANA_KOWAL);
  });

  test('a reference that holds the id of a person does not carry it', async () => {
    const process = processesOf(hotel).find((p) => p.slug === 'billing')!;
    const xml = await annotateElement(process.model.xml, 'Task_Invoice', { refs: { systemRef: [BEN_CARTER], riskRef: [DANA_KOWAL] } });
    const of = await repositorySummary(edit(hotel, 'billing', () => xml));
    const without = JSON.stringify(summaryWithoutPersons(of));
    expect(without).not.toContain(BEN_CARTER);
    expect(without).not.toContain(DANA_KOWAL);
    expect(textOf(repositorySummaryWorkbook(of).bytes)).not.toContain(BEN_CARTER);
  });

  test('is refused past the size guard', async () => {
    const huge = INSIGHTS_CATALOG.map((o) => (o.type === 'system' ? { ...o, name: 'x'.repeat(30_000) } : o));
    const many = Array.from({ length: 2000 }, (_, i) => ({ type: 'system', id: `system-${String(i).padStart(12, '0')}`, name: 'y'.repeat(30_000), revision: 1 }));
    const of = await repositorySummary(withCatalogOf([...huge, ...many]));
    expect(() => repositorySummaryWorkbook(of)).toThrow(RangeError);
  });
});

describe('suppliers and customers in the summary (#1004)', () => {
  test('9 unresolved references and 4 unused objects; Booking desk and Guest are used', async () => {
    const summary = await repositorySummary(await sipocHotelRepository());
    const { unresolvedReferences: unresolved, unusedObjects: unused } = summary;
    if (!unresolved.checked || !unused.checked) throw new Error('not checked');
    expect(unresolved.rows).toHaveLength(9);
    expect(unused.rows).toHaveLength(4);
    expect(unused.rows.map((r) => r.id)).not.toContain(BOOKING_DESK);
    expect(unused.rows.map((r) => r.id)).not.toContain(GUEST);
    const before = await repositorySummary(await sipocHotelRepository({ parties: false }));
    expect(before.unresolvedReferences.checked && before.unresolvedReferences.rows).toHaveLength(7);
    expect(before.unusedObjects.checked && before.unusedObjects.rows).toHaveLength(6);
  });

  test('an entry of an unknown type never names a person, whatever has its id (RM-06 § 8)', async () => {
    const base = await sipocHotelRepository();
    for (const [type, id] of [['person', PERSON_SUPPLIER], ['person', 'person-ben-carter'], ['system', 'person-x']] as const) {
      const catalog = [...base.catalog!, { type: 'system', id: 'person-x', name: 'Odd', revision: 1 }];
      const document = withProcesses({ ...base, catalog }, processesOf(base).map((p) => ({
        ...p, model: { ...p.model, xml: p.model.xml.replace(`type="person" ref="${PERSON_SUPPLIER}"`, `type="${type}" ref="${id}"`) },
      })), { repository: true });
      const without = summaryWithoutPersons(await repositorySummary(document));
      const listed = JSON.stringify(without.unresolvedReferences);
      expect(listed).not.toContain(id);
      expect(listed).toContain(UNIT_MISSING);
      expect(without.unresolvedReferences.checked && without.unresolvedReferences.rows.filter((r) => 'relation' in r && r.relation === `supplier:${type}`)).toHaveLength(1);
    }
  });
});

describe('what a task makes and uses in the summary (#1247)', () => {
  test('a person is never named, as the id or as the unknown type', async () => {
    const catalog = [{ type: 'person', id: BEN_CARTER, name: 'Ben', revision: 1 }];
    const task = `<lilaobjects:uses type="person" ref="${BEN_CARTER}" /><lilaobjects:makes type="${BEN_CARTER}" ref="x" /><lilaobjects:makes type="product" ref="gone" />`;
    const summary = await repositorySummary(withMakesAndUses(productsHotel(...catalog), task));
    const relations = (of: RepositorySummary) => (of.unresolvedReferences.checked ? of.unresolvedReferences.rows : []).flatMap((r) => ('relation' in r && /^(?:uses|makes):/.test(r.relation) ? [r.relation] : []));
    expect(relations(summary)).toEqual(['uses:person', `makes:${BEN_CARTER}`, 'makes:product']);
    const without = summaryWithoutPersons(summary);
    expect(JSON.stringify(without)).not.toContain(BEN_CARTER);
    expect(relations(without)).toHaveLength(3);
  });
});

describe('map objects in the summary (#1158, RM-07 § 11.1)', () => {
  const box = (id: string, target: Record<string, string>, name?: string) => ({
    id, kind: ('process' in target ? 'process' : 'object') as 'object', x: 0, y: 0, width: 180, height: 72,
    ...(name === undefined ? {} : { name }), target: target as never,
  });
  const map = (nodes: MapDocument['nodes']): MapDocument =>
    ({ formatVersion: 1, id: 'map-gh0st0000001', name: 'Ghosts', kind: 'applications', revision: 1, nodes, links: [] });
  const sheet = (of: RepositorySummary, name: string) => readWorkbook(repositorySummaryWorkbook(of).bytes).find((s) => s.name === name)!;
  const targets = (of: RepositorySummary) => (of.unresolvedMapTargets.checked ? of.unresolvedMapTargets : undefined)!;

  test('a missing object is a row; a type without a row is in none', async () => {
    const of = await repositorySummary(mapKindsHotel([map([
      box('node-000000000001', { type: 'system', object: 'system-h0gh0st0000x' }),
      box('node-000000000002', { type: 'system', object: PAYMENT_GATEWAY }),
      box('node-000000000003', { type: 'spaceship', object: 'spaceship-1' }),
    ])]));
    expect(targets(of).examined).toBe(2);
    expect(targets(of).rows).toEqual([{
      map: 'map-gh0st0000001', mapName: 'Ghosts', node: 'node-000000000001', nodeName: 'system-h0gh0st0000x',
      missingObject: { type: 'system', id: 'system-h0gh0st0000x' },
    }]);
    expect(sheet(of, 'Unresolved map targets').rows.at(1)!.slice(4)).toEqual(['system', 'system-h0gh0st0000x']);
  });

  test('an object only on maps is unused and says on how many; else the sheet is unchanged', async () => {
    const hotel = mapKindsHotel();
    const plain = await repositorySummary(hotel);
    expect(JSON.stringify(plain.unusedObjects)).not.toContain('onMaps');
    expect(sheet(plain, 'Unused objects').rows[0]).toEqual(['Type', 'Id', 'Name']);
    const catalog = hotel.catalog!.map((o) => {
      if (!MAP_KINDS_CATALOG.some((k) => k.id === o.id)) return o;
      const { dependsOnRefs: _, ...rest } = o as CatalogObject & { dependsOnRefs?: unknown };
      return rest as CatalogObject;
    });
    const of = await repositorySummary({ ...hotel, catalog });
    expect(rowsOf(of.unusedObjects)).toContainEqual({ type: 'system', id: PAYMENT_GATEWAY, name: 'Payment gateway', onMaps: 1 });
    const rows = sheet(of, 'Unused objects').rows;
    expect(rows[0]).toEqual(['Type', 'Id', 'Name', 'On maps']);
    expect(rows.find((r) => r[1] === PAYMENT_GATEWAY)![3]).toBe(1);
  });

  test("a person's id reads as left out, nodeName too; a label the user typed stays", async () => {
    const of = await repositorySummary(mapKindsHotel([map([
      box('node-000000000001', { type: 'system', object: 'person-ana' }),
      box('node-000000000002', { process: 'person-ana' }),
      box('node-000000000003', { process: 'person-ana' }, 'person-ana'),
    ])]));
    expect(JSON.stringify(targets(of).rows)).toContain('person-ana');
    for (const [locale, hidden] of [['en', 'a person (name left out)'], ['es', 'una persona (nombre omitido)']] as const) {
      // A copy has lost who typed which name: there the typed one goes too.
      expect(targets(summaryWithoutPersons(of, locale)).rows.map((r) => [r.missingObject?.id ?? r.process, r.nodeName]))
        .toEqual([[hidden, hidden], [hidden, hidden], [hidden, 'person-ana']]);
      const cells = JSON.stringify(readWorkbook(repositorySummaryWorkbook(of, { locale }).bytes));
      expect(cells.split('person-ana')).toHaveLength(2);
    }
    expect(JSON.stringify(readWorkbook(repositorySummaryWorkbook(of, { includePersons: true }).bytes))).toContain('person-ana');
  });
});

describe('products and data in the summary (#1250, RM-08 § 10)', () => {
  const vehicle = entity('data-entity-h0veh1c1e000', 'Vehicle');
  const spa = product('product-h0spa000000e', 'Spa');

  test('the two types are unused after `control`; a relation and a composition are uses', async () => {
    const document = withMakesAndUses(productsHotel(RELATED_BOOKING, vehicle, spa));
    expect(document.catalog!.filter((o) => o.type === 'product')).toHaveLength(4);
    const of = await repositorySummary(document);
    const unused = rowsOf(of.unusedObjects);
    expect(unused.filter((r) => r.type === 'product' || r.type === 'data-entity').map((r) => r.name)).toEqual(['Spa', 'Vehicle']);
    expect(unused.slice(-2).map((r) => r.name)).toEqual(['Spa', 'Vehicle']);
    const without = await repositorySummary(withMakesAndUses(productsHotel(RELATED_BOOKING)));
    expect((of.unusedObjects as { examined: number }).examined).toBe((without.unusedObjects as { examined: number }).examined + 2);
  });

  test('a use of nothing is a reference to nothing, with its type', async () => {
    const of = await repositorySummary(withMakesAndUses(productsHotel(), '<lilaobjects:uses type="product" ref="product-h0gh0st0000x" />'));
    expect(rowsOf(of.unresolvedReferences)).toContainEqual(expect.objectContaining({ type: 'product', id: 'product-h0gh0st0000x', element: 'Task_Verify', relation: 'uses:product' }));
  });
});
