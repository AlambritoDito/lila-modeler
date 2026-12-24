/**
 * The catalog panel's logic (#674): grouping and search, the repeated-name warning, and the usage
 * index built process by process, held equal to the engine's `usageIndex` of the whole document.
 *
 * The fixture is synthetic (`docs/EXAMPLES_POLICY.md`): a front office with three processes.
 */
import { orgChart, usageIndex, withCatalog, withProcesses, type CatalogObject, type ProcessDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { describe, expect, it } from 'vitest';
import { buildIndex, groupCatalog, isProcessUse, orgRows, repeatsName, REPORTS_TO_SHOWN, externalText, scanProcesses, unitDescendants, unitRows, usesOf, type ScanCache } from './catalogo';
import { BOOKING_DESK, GUEST, GUESTS, NIGHT_CLEANING, SIPOC_CATALOG, TRAVEL_AGENCY } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { en } from './strings.en';
import { es } from './strings.es';
import { FINANCE, FRONT_OFFICE, HOTEL_CATALOG, HOTEL_CYCLIC_CATALOG, OPERATIONS, RECEPTION_DESK } from './RaciView.fixture';

const RECEPTIONIST: CatalogObject = { type: 'role', id: 'role-rec', name: 'Receptionist', revision: 1, unitRef: 'unit-front' };
const CASHIER: CatalogObject = { type: 'role', id: 'role-cash', name: 'Cajéro', revision: 1, unitRef: 'unit-gone' };
const FRONT: CatalogObject = { type: 'unit', id: 'unit-front', name: 'Front office', revision: 1 };
const PMS: CatalogObject = { type: 'system', id: 'sys-pms', name: 'PMS', revision: 1, ownerRef: 'role-rec' };
const RISK: CatalogObject = { type: 'risk', id: 'risk-x', name: 'Overbooking', revision: 1 };
const CONTROL: CatalogObject = { type: 'control', id: 'control-a', name: 'Audit', revision: 1 };
const CATALOG = [RISK, PMS, CASHIER, RECEPTIONIST, FRONT, CONTROL];

const xml = (process: string, task: string, extensions: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D_${process}" targetNamespace="urn:test">
  <bpmn:process id="${process}">
    <bpmn:task id="${task}" name="${task}">
      <bpmn:extensionElements>${extensions}</bpmn:extensionElements>
    </bpmn:task>
  </bpmn:process>
</bpmn:definitions>`;

const proceso = (slug: string, id: string, model: string): ProcessDocument => ({
  id, slug, name: slug, model: { id: `Process_${slug}`, name: 'model.bpmn', xml: model, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [],
});
const PROCESSES = [
  proceso('check-in', 'process-aaaaaaaaaaaa', xml('Process_in', 'Task_Welcome', '<lila:responsibility type="R" roleRef="role-rec" /><lila:systemRef ref="sys-pms" />')),
  proceso('billing', 'process-bbbbbbbbbbbb', xml('Process_bill', 'Task_Charge', '<lila:responsibility type="A" roleRef="role-rec" /><lila:responsibility type="R" roleRef="ghost" /><lila:riskRef ref="risk-x" />')),
  proceso('check-out', 'process-cccccccccccc', xml('Process_out', 'Task_Farewell', '<lila:responsibility type="R" roleRef="role-rec" /><lila:documentRef ref="doc-missing" />')),
];
const BASE: ProjectDocument = { version: 1, id: 'p', name: 'Front office', model: PROCESSES[0]!.model, scenarios: {}, scenarioRevisions: {}, runs: [] };
const DOCUMENT = withCatalog(withProcesses(BASE, PROCESSES), CATALOG);
const sources = (list: readonly ProcessDocument[] = PROCESSES) => list.map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml }));

describe('groupCatalog', () => {
  it('lists positions and persons after documents, editable (#789)', () => {
    const groups = groupCatalog([{ type: 'position', id: 'position-a', name: 'A', revision: 1 }, RISK]);
    expect(groups.slice(4).map((g) => [g.type, g.readOnly])).toEqual([['position', false], ['person', false], ['control', false], ['risk-scale', false], ['risk', false], ['kpi', false], ['product', false], ['data-entity', false]]);
    expect(groupCatalog([]).map((g) => g.type)).toEqual(['role', 'unit', 'system', 'document', 'position', 'person', 'control', 'risk-scale', 'risk', 'kpi', 'product', 'data-entity']);
  });

  it('lists the known types in order, then unknown types by token, read-only; objects by name', () => {
    const groups = groupCatalog(CATALOG);
    expect(groups.map((g) => [g.type, g.readOnly, g.objects.map((o) => o.name)])).toEqual([
      ['role', false, ['Cajéro', 'Receptionist']],
      ['unit', false, ['Front office']],
      ['system', false, ['PMS']],
      ['document', false, []],
      ['position', false, []],
      ['person', false, []],
      ['control', false, ['Audit']],
      ['risk-scale', false, []],
      ['risk', false, ['Overbooking']],
      ['kpi', false, []],
      ['product', false, []],
      ['data-entity', false, []],
    ]);
  });

  it('an empty catalog still lists the types of the panel, empty', () => {
    expect(groupCatalog([]).map((g) => g.type)).toEqual(['role', 'unit', 'system', 'document', 'position', 'person', 'control', 'risk-scale', 'risk', 'kpi', 'product', 'data-entity']);
  });

  it('searches by name (accents and case ignored) and by id, and drops the groups without a match', () => {
    expect(groupCatalog(CATALOG, 'CAJERO').map((g) => [g.type, g.objects.map((o) => o.id)])).toEqual([['role', ['role-cash']]]);
    expect(groupCatalog(CATALOG, 'sys-').map((g) => [g.type, g.objects.map((o) => o.id)])).toEqual([['system', ['sys-pms']]]);
    expect(groupCatalog(CATALOG, 'over').map((g) => [g.type, g.readOnly])).toEqual([['risk', false]]);
    // A type this build does not know comes after the known ones, read-only.
    expect(groupCatalog([{ type: 'goal', id: 'goal-a', name: 'Occupancy', revision: 1 }, RISK], 'o').map((g) => [g.type, g.readOnly])).toEqual([['risk', false], ['goal', true]]);
    expect(groupCatalog(CATALOG, 'nothing like this')).toEqual([]);
  });
});

describe('repeatsName', () => {
  it('warns when another object of the same type has the name; never for the object itself, another type or an empty name', () => {
    expect(repeatsName(CATALOG, 'role', ' receptionist ')).toBe(true);
    expect(repeatsName(CATALOG, 'role', 'cajero')).toBe(true);
    expect(repeatsName(CATALOG, 'role', 'Receptionist', 'role-rec')).toBe(false);
    expect(repeatsName(CATALOG, 'unit', 'Receptionist')).toBe(false);
    expect(repeatsName(CATALOG, 'role', '   ')).toBe(false);
    expect(repeatsName(CATALOG, 'role', 'Night porter')).toBe(false);
  });
});

describe('unitDescendants', () => {
  it('lists every unit under a unit, at any depth, and survives a cycle already in the file', () => {
    const unit = (id: string, parentRef?: string): CatalogObject => ({ type: 'unit', id, name: id, revision: 1, ...(parentRef !== undefined ? { parentRef } : {}) });
    const units = [unit('a'), unit('b', 'a'), unit('c', 'b'), unit('d'), unit('e', 'c'), { type: 'role', id: 'r', name: 'r', revision: 1, parentRef: 'a' }];
    expect([...unitDescendants(units, 'a')].sort()).toEqual(['b', 'c', 'e']);
    expect([...unitDescendants(units, 'c')]).toEqual(['e']);
    expect([...unitDescendants(units, 'd')]).toEqual([]);
    // A cycle written by hand: x ← y ← x. It ends, and never lists the unit itself.
    expect([...unitDescendants([unit('x', 'y'), unit('y', 'x')], 'x')]).toEqual(['y']);
  });
});

describe('the usage index', () => {
  it('is the engine\'s: the same uses and unresolved references as `usageIndex` of the whole document', async () => {
    const engine = await usageIndex(DOCUMENT);
    const index = buildIndex(CATALOG, await scanProcesses(sources(), new Map()));
    expect(index.uses).toEqual(engine.uses);
    expect(index.unresolved).toEqual(engine.unresolved);
  });

  it('a role used in three processes has three process uses, each with its slug and element, plus the object that owns it', async () => {
    const index = buildIndex(CATALOG, await scanProcesses(sources(), new Map()));
    const uses = usesOf(index, RECEPTIONIST);
    expect(uses).toEqual([
      { process: 'process-aaaaaaaaaaaa', slug: 'check-in', element: 'Task_Welcome', relation: 'responsibility:R' },
      { process: 'process-bbbbbbbbbbbb', slug: 'billing', element: 'Task_Charge', relation: 'responsibility:A' },
      { process: 'process-cccccccccccc', slug: 'check-out', element: 'Task_Farewell', relation: 'responsibility:R' },
      { object: 'system/sys-pms', field: 'ownerRef' },
    ]);
    expect((uses as readonly Parameters<typeof isProcessUse>[0][]).filter(isProcessUse)).toHaveLength(3);
    // A risk's `riskRef` resolves too.
    expect(usesOf(index, RISK)).toEqual([{ process: 'process-bbbbbbbbbbbb', slug: 'billing', element: 'Task_Charge', relation: 'riskRef' }]);
    expect(usesOf(index, CONTROL)).toEqual([]);
  });

  it('lists the unresolved references of the processes and of the objects, with the type and id each expects', async () => {
    const index = buildIndex(CATALOG, await scanProcesses(sources(), new Map()));
    expect(index.unresolved).toEqual([
      { process: 'process-bbbbbbbbbbbb', slug: 'billing', element: 'Task_Charge', relation: 'responsibility:R', type: 'role', id: 'ghost' },
      { process: 'process-cccccccccccc', slug: 'check-out', element: 'Task_Farewell', relation: 'documentRef', type: 'document', id: 'doc-missing' },
      { object: 'role/role-cash', field: 'unitRef', type: 'unit', id: 'unit-gone' },
    ]);
  });

  it('a version 1 project has no process id: its uses carry the slug alone', async () => {
    const index = buildIndex([RECEPTIONIST, FRONT], await scanProcesses([{ slug: 'front-office', xml: PROCESSES[0]!.model.xml }], new Map()));
    expect(usesOf(index, RECEPTIONIST)).toEqual([{ slug: 'front-office', element: 'Task_Welcome', relation: 'responsibility:R' }]);
  });

  it('with `unreadable`, keeps the readable processes and lists the others; without it, throws, also from the cache (#1167)', async () => {
    const rotos = sources().map((p) => (p.slug === 'billing' ? { ...p, xml: `${p.xml}\0` } : p));
    const cache: ScanCache = new Map();
    const sinLeer: typeof rotos = [];
    const scans = await scanProcesses(rotos, cache, sinLeer);
    expect(scans.map((s) => s.slug)).toEqual(sources().map((p) => p.slug).filter((s) => s !== 'billing'));
    expect(sinLeer.map((p) => p.slug)).toEqual(['billing']);
    await expect(scanProcesses(rotos, cache)).rejects.toThrow();
    await expect(scanProcesses(rotos, new Map())).rejects.toThrow();
  });

  it('pauses after each process it reads, and not for one already read (#1167)', async () => {
    const cache: ScanCache = new Map();
    let pausas = 0;
    const pausa = (): void => { pausas += 1; };
    await scanProcesses(sources(), cache, undefined, pausa);
    await scanProcesses(sources(), cache, undefined, pausa);
    expect(pausas).toBe(sources().length);
  });

  it('editing a process re-scans that process only; a process no longer listed is forgotten', async () => {
    const cache: ScanCache = new Map();
    const first = await scanProcesses(sources(), cache);
    const edited = PROCESSES.map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: xml('Process_bill', 'Task_Charge', '<lila:responsibility type="R" roleRef="role-cash" />') } } : p));
    const second = await scanProcesses(sources(edited), cache);
    // The same objects: those two processes were not read again.
    expect(second[0]).toBe(first[0]);
    expect(second[2]).toBe(first[2]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1]!.references.map((r) => r.id)).toEqual(['role-cash']);
    expect(usesOf(buildIndex(CATALOG, second), RECEPTIONIST)).toHaveLength(3);

    await scanProcesses(sources(edited.slice(0, 1)), cache);
    expect([...cache.keys()]).toEqual(['check-in']);
  });

  it('editing an object needs no scan: the same scans resolve against the new catalog', async () => {
    const scans = await scanProcesses(sources(), new Map());
    const ghost: CatalogObject = { type: 'role', id: 'ghost', name: 'Night porter', revision: 1 };
    const index = buildIndex([...CATALOG, ghost], scans);
    expect(usesOf(index, ghost)).toEqual([{ process: 'process-bbbbbbbbbbbb', slug: 'billing', element: 'Task_Charge', relation: 'responsibility:R' }]);
    expect(index.unresolved.map((r) => r.id)).toEqual(['doc-missing', 'unit-gone']);
  });

  it('a model that cannot be read is an error, not «unused»', async () => {
    await expect(scanProcesses([{ slug: 'broken', xml: '<not-bpmn' }], new Map())).rejects.toThrow();
  });
});

describe('usesOf', () => {
  it('is pending until the index is built, and for an object the index has not seen yet: never an empty list', () => {
    expect(usesOf('pending', RECEPTIONIST)).toBe('pending');
    expect(usesOf('unavailable', RECEPTIONIST)).toBe('unavailable');
    expect(usesOf({ uses: {}, unresolved: [], procesos: new Map() }, RECEPTIONIST)).toBe('pending');
    expect(usesOf(buildIndex([RECEPTIONIST], []), RECEPTIONIST)).toEqual([]);
  });
});

describe('units tree (#736)', () => {
  const filas = (catalog: readonly CatalogObject[]): [string, number, number, string?][] =>
    unitRows(catalog).map((r) => [r.unit.name, r.level, r.roles, ...(r.cycleWith !== undefined ? [r.cycleWith.name] : [])] as [string, number, number, string?]);

  it('Hotel: roots and children by name, each unit with its own roles', () => {
    expect(filas(HOTEL_CATALOG)).toEqual([
      ['Finance', 1, 1],
      ['Operations', 1, 0],
      ['Front office', 2, 1],
      ['Reception desk', 3, 1],
    ]);
  });

  it('a hand-written cycle lists every unit once, broken at the unit the walk comes back to', () => {
    const rows = unitRows(HOTEL_CYCLIC_CATALOG);
    expect(filas(HOTEL_CYCLIC_CATALOG)).toEqual([
      ['Finance', 1, 1],
      ['Front office', 1, 1, 'Operations'],
      ['Reception desk', 2, 1],
      ['Operations', 3, 0],
    ]);
    expect(rows.map((r) => r.unit.id).sort()).toEqual([FINANCE, FRONT_OFFICE, OPERATIONS, RECEPTION_DESK].sort());
  });

  it('a parent that names no unit makes a root; a unit pointing at itself is a cycle of one', () => {
    const solo: CatalogObject = { type: 'unit', id: 'unit-self', name: 'Self', revision: 1, parentRef: 'unit-self' };
    const huerfana: CatalogObject = { type: 'unit', id: 'constructor', name: 'Orphan', revision: 1, parentRef: 'unit-gone' };
    expect(filas([solo, huerfana])).toEqual([['Orphan', 1, 0], ['Self', 1, 0, 'Self']]);
  });
});

describe('orgRows (#790)', () => {
  const unit = (i: number): CatalogObject => ({ type: 'unit', id: `u${i}`, name: `U${String(i).padStart(5, '0')}`, revision: 1, ...(i > 0 ? { parentRef: `u${i - 1}` } : {}) });
  const head: CatalogObject = { type: 'position', id: 'h', name: 'Chief', unitRef: 'u0', head: true, revision: 1 };
  const leaf: CatalogObject = { type: 'position', id: 'p', name: 'Clerk', unitRef: 'u4999', revision: 1 };
  const person: CatalogObject = { type: 'person', id: 'x', name: 'Ana', positionRefs: ['p'], revision: 1 };

  it('flattens a unit chain thousands deep without recursion', () => {
    const chain = Array.from({ length: 5000 }, (_, i) => unit(i));
    const { tree } = orgRows(orgChart([...chain, head, leaf, person]));
    expect(tree).toHaveLength(5003);
    expect(tree.slice(-3).map((r) => [r.kind, r.level, r.object.name])).toEqual([['unit', 5000, 'U04999'], ['position', 5001, 'Clerk'], ['person', 5002, 'Ana']]);
    expect(tree.at(-2)).toMatchObject({ reportsTo: 'Chief' });
  });

  it('names at most REPORTS_TO_SHOWN heads and counts the rest', () => {
    const heads: CatalogObject[] = Array.from({ length: 50 }, (_, i) => ({ type: 'position', id: `h${i}`, name: `H${String(i).padStart(2, '0')}`, unitRef: 'u0', head: true, revision: 1 }));
    const { tree } = orgRows(orgChart([unit(0), ...heads, { ...leaf, unitRef: 'u0' }]));
    const fila = tree.at(-1)!;
    expect(fila).toMatchObject({ moreReportsTo: 30, reportsTo: heads.slice(0, REPORTS_TO_SHOWN).map((h) => h.name).join(', ') });
  });
});

describe('externalText (#1014, RM-06 § 3)', () => {
  const marca = (catalog: readonly CatalogObject[], type: string, id: string, words: Parameters<typeof externalText>[0] = en.externas): string | undefined => externalText(words, catalog, type, id);
  const leidas = (words: Parameters<typeof externalText>[0] = en.externas): (string | undefined)[] => [
    ...[TRAVEL_AGENCY, BOOKING_DESK, GUESTS, NIGHT_CLEANING].map((id) => marca(SIPOC_CATALOG, 'unit', id, words)),
    marca(SIPOC_CATALOG, 'role', GUEST, words),
  ];

  it('the SIPOC Hotel: its own mark, an inherited one, a role by its unit, and nothing for a malformed value', () => {
    expect(leidas()).toEqual(['External', 'External (from Travel agency)', 'External', undefined, 'External (from Guests)']);
    expect(leidas(es.externas)).toEqual(['Externa', 'Externa (por Travel agency)', 'Externa', undefined, 'Externo (por Guests)']);
    expect(SIPOC_CATALOG.filter((o) => marca(SIPOC_CATALOG, o.type, o.id) !== undefined).map((o) => o.id).sort())
      .toEqual([TRAVEL_AGENCY, BOOKING_DESK, GUESTS, GUEST].sort());
  });

  it('a loop, the ids `constructor` and `__proto__`, and no mark on positions, persons or other types', () => {
    const loop: CatalogObject[] = [
      { type: 'unit', id: 'constructor', name: 'A', revision: 1, parentRef: '__proto__' },
      { type: 'unit', id: '__proto__', name: 'B', revision: 1, parentRef: 'constructor', external: true },
      { type: 'role', id: 'toString', name: 'R', revision: 1, unitRef: 'constructor' },
      { type: 'position', id: 'p', name: 'P', revision: 1, unitRef: 'constructor' },
      { type: 'person', id: 'x', name: 'X', revision: 1, positionRefs: ['p'] },
    ];
    expect(loop.map((o) => marca(loop, o.type, o.id))).toEqual(['External (from B)', 'External', 'External (from B)', undefined, undefined]);
    expect(marca(loop, 'role', 'gone')).toBeUndefined();
    expect(marca(loop, 'unit', 'hasOwnProperty')).toBeUndefined();
  });

  it('5,000 units deep, asked once per object, in under five seconds', () => {
    const chain: CatalogObject[] = Array.from({ length: 5000 }, (_, i) => ({ type: 'unit', id: `u${i}`, name: `U${i}`, revision: 1, ...(i > 0 ? { parentRef: `u${i - 1}` } : { external: true }) }));
    const inicio = performance.now();
    for (const unit of chain) expect(marca(chain, 'unit', unit.id)).toBeDefined();
    expect(performance.now() - inicio).toBeLessThan(5000);
  });
});
