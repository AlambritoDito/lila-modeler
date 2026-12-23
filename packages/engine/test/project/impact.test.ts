/**
 * The impact report (RM-06 § 6, #1008): the acceptance values on the "SIPOC Hotel", the limits, and
 * a naive walk written here from the contract, which must give the same whole report on the hotel
 * and on 200 random small repositories.
 */
import { describe, expect, test } from 'vitest';
import { annotatableElements } from '../../src/bpmn/index.js';
import {
  callActivitiesOf,
  catalogKey,
  impactReport,
  processesOf,
  usageOfReadable,
  withProcesses,
  type CatalogError,
  type CatalogObject,
  type ImpactReport,
  type MapDocument,
  type ProcessDocument,
  type ProjectDocument,
} from '../../src/project/index.js';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM as PMS, REGISTRATION_CARD } from './fixtures/map-kinds-hotel.js';
import { AUDITOR, FRONT_OFFICE, RECEPTION_DESK, SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import { BEN_CARTER, DANA_KOWAL, PROPERTY_SYSTEM } from './fixtures/insights-hotel.js';
import { leakyHotelRepository } from './fixtures/insights-leaky.js';
import { DATA_MAP, mapOfText, productMapsHotel } from './fixtures/product-maps-hotel.js';
import { BOOKING, BREAKFAST, GUEST, HOTEL_STAY, product, PRODUCT_MANAGER, productsHotel, ROOM_NIGHT } from './fixtures/products-hotel.js';
import { NIGHT_AUDIT } from './fixtures/risk-hotel.js';
import { BOOKING_DESK, SIPOC_CATALOG, sipocHotelRepository, TRAVEL_AGENCY } from './fixtures/sipoc-hotel.js';

const ARCHIVE = 'process-h4arch1v8f9g';

// ---------------------------------------------------------------------------------------------
// The naive walk: relax until nothing changes, then find loops by asking who reaches whom.

const collator = new Intl.Collator('en', { sensitivity: 'base' });
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Everything `from` leads to in one step or more. */
function after(from: string, next: (node: string) => readonly string[]): Set<string> {
  const seen = new Set<string>();
  const pending = [...next(from)];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (seen.has(node)) continue;
    seen.add(node);
    pending.push(...next(node));
  }
  return seen;
}

/** The table of § 6.2 between objects: `[from, to, field, goes on]`. */
function steps(catalog: readonly CatalogObject[]): [string, string, string, boolean][] {
  const out: [string, string, string, boolean][] = [];
  const has = new Set(catalog.map(catalogKey));
  for (const object of catalog) {
    const to = catalogKey(object);
    const by = (field: string, type: string, goesOn: boolean): void => {
      for (const id of [object[field]].flat().map((v) => (field === 'relatesTo' ? (v as { ref?: unknown } | undefined)?.ref : v))) if (typeof id === 'string' && has.has(`${type}/${id}`)) out.push([`${type}/${id}`, to, field, goesOn]);
    };
    if (object.type === 'unit') by('parentRef', 'unit', true);
    if (object.type === 'role') by('unitRef', 'unit', true);
    if (object.type === 'system') by('dependsOnRefs', 'system', true);
    if (object.type === 'position') {
      by('unitRef', 'unit', false);
      by('roleRefs', 'role', false);
    }
    if (['system', 'document', 'risk', 'control', 'kpi', 'product', 'data-entity'].includes(object.type)) by('ownerRef', 'role', false);
    if (object.type === 'product') by('componentRefs', 'product', true);
    if (object.type === 'data-entity') by('relatesTo', 'data-entity', false);
    if (object.type === 'control') by('evidenceRefs', 'document', true);
    if (object.type === 'risk') {
      by('controlRefs', 'control', true);
      by('scaleRef', 'risk-scale', true);
    }
  }
  return out;
}

/** One read of each repository for all its subjects. */
const USAGE = new WeakMap<ProjectDocument, ReturnType<typeof usageOfReadable>>();

async function naive(document: ProjectDocument, type: string, id: string): Promise<ImpactReport> {
  const catalog = document.catalog ?? [];
  const object = new Map([...catalog].reverse().map((o) => [catalogKey(o), o]));
  const processes = processesOf(document);
  const subjectProcess = type === 'process' ? processes.find((p) => (p.id ?? p.slug) === id) : undefined;
  const subject = type === 'process' ? '' : `${type}/${id}`;
  const table = steps(catalog);

  // The objects the walk goes on from, then every row of `objects`.
  const walked = new Map<string, number>(subject === '' ? [] : [[subject, 0]]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const [from, to, , goesOn] of table) {
      if (goesOn && walked.has(from) && walked.get(from)! + 1 < (walked.get(to) ?? Infinity)) {
        walked.set(to, walked.get(from)! + 1);
        changed = true;
      }
    }
  }
  const listed = new Map<string, number>();
  for (const [from, to] of table) {
    if (walked.has(from) && to !== subject) listed.set(to, Math.min(listed.get(to) ?? Infinity, walked.get(from)! + 1));
  }
  const rows = [...listed].sort(([a, x], [b, y]) => {
    const [p, q] = [object.get(a)!, object.get(b)!];
    return x - y || collator.compare(p.name, q.name) || text(p.id, q.id) || text(p.type, q.type);
  });
  const order = [subject, ...rows.map(([key]) => key)];
  const source = (key: string): { type: string; id: string } => ({ type: object.get(key)!.type, id: object.get(key)!.id });

  // Calls, as the app's double-click resolves them.
  const bpmnIds = (p: ProcessDocument): string[] => [...p.model.xml.matchAll(/<bpmn:process id="([^"]*)"/g)].map((m) => m[1]!);
  const calls = processes.flatMap((caller) => callActivitiesOf(caller.model.xml).map((call) => {
    const local = call.calledElement.split(':').pop()!;
    const declares = (p: ProcessDocument): boolean => bpmnIds(p).some((i) => i === call.calledElement || i === local);
    const self = call.calledElement !== '' && declares(caller);
    const others = call.calledElement === '' ? [] : processes.filter((p) => p !== caller && declares(p));
    const candidates = [...(self ? [caller] : []), ...others].map((p) => p.slug);
    return { from: caller.slug, element: call.element, name: call.name ?? '', target: candidates[0], candidates };
  }));

  // Elements: every BPMN reference to an object the walk goes on from, a pool as its process.
  const usage = USAGE.get(document) ?? usageOfReadable(document);
  USAGE.set(document, usage);
  const { index, unreadable } = await usage;
  const elements: ImpactReport['elements'][number][] = [];
  const reached = new Map<string, number>(subjectProcess === undefined ? [] : [[subjectProcess.slug, 0]]);
  for (const p of processes) {
    const uses = [...walked.keys()].flatMap((key) => (index.uses[key] ?? []).flatMap((use) => ('slug' in use && use.slug === p.slug ? [{ key, ...use }] : [])));
    if (uses.length === 0) continue;
    const all = await annotatableElements(p.model.xml);
    const placeOf = (element: string): string => (all[element]!.type === 'bpmn:Participant' ? all[element]!.processRef ?? element : element);
    const places = [...new Set(uses.map((u) => placeOf(u.element)))].sort((a, b) => p.model.xml.indexOf(`id="${a}"`) - p.model.xml.indexOf(`id="${b}"`));
    for (const element of places) {
      const here = uses.filter((u) => placeOf(u.element) === element);
      const distance = Math.min(...here.map((u) => walked.get(u.key)! + 1));
      reached.set(p.slug, Math.min(reached.get(p.slug) ?? Infinity, distance));
      elements.push({
        slug: p.slug,
        element,
        elementName: all[element]!.name,
        processLevel: all[element]!.type === 'bpmn:Process',
        distance,
        through: order.filter((key) => here.some((u) => u.key === key)).map((key) => ({
          ...source(key),
          relations: [...new Set(here.filter((u) => u.key === key).map((u) => u.relation))],
        })),
      });
    }
  }

  // Callers.
  for (let changed = true; changed; ) {
    changed = false;
    for (const { from, target } of calls) {
      if (target !== undefined && reached.has(target) && reached.get(target)! + 1 < (reached.get(from) ?? Infinity)) {
        reached.set(from, reached.get(target)! + 1);
        changed = true;
      }
    }
  }
  const slugs = processes.map((p) => p.slug);
  const processRows = processes
    .filter((p) => reached.has(p.slug) && p !== subjectProcess)
    .sort((a, b) => reached.get(a.slug)! - reached.get(b.slug)! || slugs.indexOf(a.slug) - slugs.indexOf(b.slug))
    .map((p) => ({
      ...(p.id === undefined ? {} : { id: p.id }),
      slug: p.slug,
      name: p.name,
      distance: reached.get(p.slug)!,
      calls: calls.filter((c) => c.from === p.slug && c.target !== undefined && reached.has(c.target)).map((c) => ({
        element: c.element,
        elementName: c.name,
        target: c.target!,
        ...(c.candidates.length > 1 ? { ambiguous: true as const } : {}),
      })),
    }));

  const maps = [...(document.maps ?? [])]
    .sort((a, b) => text(a.name, b.name) || text(a.id, b.id))
    .flatMap((map) => map.nodes.flatMap((node): ImpactReport['maps'][number][] => {
      if (node.kind === 'object') {
        const { type, object: target } = node.target as { type: string; object: string };
        const key = `${type}/${target}`;
        if (!SHOWN.includes(type) || !walked.has(key) || !object.has(key)) return [];
        return [{ map: map.id, mapName: map.name, node: node.id, nodeName: node.name?.trim() ? node.name : object.get(key)!.name, object: { type, id: target }, distance: walked.get(key)! + 1 }];
      }
      const p = node.kind === 'process' ? processes.find((q) => q.id !== undefined && q.id === (node.target as { process?: string } | undefined)?.process) : undefined;
      if (p === undefined || !reached.has(p.slug)) return [];
      return [{ map: map.id, mapName: map.name, node: node.id, nodeName: node.name?.trim() ? node.name : p.name, process: p.slug, distance: reached.get(p.slug)! + 1 }];
    }));

  const calledBy = (from: string): string[] => calls.filter((c) => c.from === from && c.target !== undefined).map((c) => c.target!);
  const cycles: ImpactReport['cycles'][number][] = calls
    .filter((c) => c.target !== undefined && reached.has(c.target) && (c.target === c.from || after(c.target, calledBy).has(c.from)))
    .map((c) => ({ kind: 'call', from: c.from, element: c.element, to: c.target! }));
  const parentOf = (key: string): string[] => table.filter(([, to, field]) => to === key && field === 'parentRef').map(([from]) => from);
  for (const unit of object.size === 0 ? [] : catalog) {
    for (const parent of unit.type === 'unit' ? parentOf(catalogKey(unit)) : []) {
      if (walked.has(parent) && (parent === catalogKey(unit) || after(parent, parentOf).has(catalogKey(unit)))) {
        cycles.push({ kind: 'unit', from: unit.id, to: object.get(parent)!.id });
      }
    }
  }

  const at = [...object.keys()].reverse();
  const dependsOn = (key: string): string[] => table.filter(([, to, field]) => to === key && field === 'dependsOnRefs').map(([from]) => from);
  for (const key of at) {
    if (!key.startsWith('system/')) continue;
    for (const on of at.filter((other) => dependsOn(key).includes(other))) {
      if (walked.has(on) && (on === key || after(on, dependsOn).has(key))) {
        cycles.push({ kind: 'system', from: object.get(key)!.id, to: object.get(on)!.id });
      }
    }
  }

  const partsOf = (key: string): string[] => table.filter(([, to, field]) => to === key && field === 'componentRefs').map(([from]) => from);
  for (const key of at) {
    if (!key.startsWith('product/')) continue;
    for (const part of at.filter((other) => partsOf(key).includes(other))) {
      if (walked.has(part) && (part === key || after(part, partsOf).has(key))) {
        cycles.push({ kind: 'product', from: object.get(key)!.id, to: object.get(part)!.id });
      }
    }
  }

  return {
    subject: { type, id, name: subjectProcess?.name ?? object.get(subject)!.name },
    objects: rows.map(([key, distance]) => ({
      ...source(key),
      name: object.get(key)!.name,
      distance,
      through: order.filter((from) => walked.has(from) && table.some(([f, to]) => f === from && to === key)).map((from) => ({
        ...source(from),
        fields: [...new Set(table.filter(([f, to]) => f === from && to === key).map(([, , field]) => field))],
      })),
    })),
    elements,
    processes: processRows,
    maps,
    cycles,
    processesRead: processes.length - unreadable.length,
    unreadable,
    unresolvedCalls: calls.filter((c) => c.target === undefined).length,
    ambiguousCalls: calls.filter((c) => c.candidates.slice(1).some((other) => reached.has(other))).length,
  };
}

/** Every subject of `document`: its objects but persons and positions, and its processes. */
function subjects(document: ProjectDocument): { type: string; id: string }[] {
  return [
    ...(document.catalog ?? []).filter((o) => o.type !== 'person' && o.type !== 'position').map(({ type, id }) => ({ type, id })),
    ...processesOf(document).map((p) => ({ type: 'process', id: p.id ?? p.slug })),
  ];
}

// ---------------------------------------------------------------------------------------------
// Random small repositories.

function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const NAMES = ['Alpha', 'alpha', 'Beta', 'Gamma'];
const OBJECT_IDS = ['one', 'two', 'three', 'constructor'];
const TYPES = ['unit', 'role', 'position', 'system', 'document', 'control', 'risk', 'risk-scale', 'kpi', 'person', 'product', 'data-entity'];
/** The object types the random maps show. */
const SHOWN = ['system', 'document', 'product', 'data-entity'];

function randomRepository(seed: number): ProjectDocument {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[next(list.length)]!;
  const some = <T>(of: () => T, most = 2): T[] => Array.from({ length: next(most + 1) }, of);
  const anId = (): string => pick(OBJECT_IDS);
  const catalog: CatalogObject[] = TYPES.flatMap((type) => OBJECT_IDS.filter(() => next(3) > 0).map((id): CatalogObject => {
    const fields: Record<string, unknown> = {
      unit: { parentRef: anId() }, role: { unitRef: anId() }, position: { unitRef: anId(), roleRefs: some(anId) }, person: { positionRefs: some(anId) },
      system: { ownerRef: anId(), dependsOnRefs: some(anId, 3) }, document: { ownerRef: anId() }, kpi: { ownerRef: anId() }, control: { ownerRef: anId(), evidenceRefs: some(anId) },
      risk: { ownerRef: anId(), controlRefs: some(anId), scaleRef: anId() }, 'risk-scale': {},
      product: { ownerRef: anId(), componentRefs: some(anId, 3) }, 'data-entity': { ownerRef: anId(), relatesTo: some(() => ({ ref: anId() })) },
    }[type]!;
    return { type, id, name: pick(NAMES), revision: 1, ...(next(4) === 0 ? {} : fields) };
  }));
  const count = 1 + next(5);
  const bpmnIds = Array.from({ length: count }, (_, i) => (next(5) === 0 ? 'P0' : `P${i}`));
  const processes = bpmnIds.map((bpmnId, i): ProcessDocument => {
    const refs = (): string => some(() => {
      switch (next(9)) {
        case 0: return `<lila:responsibility type="${pick(['R', 'A', 'C', 'I'])}" roleRef="${anId()}" />`;
        case 1: return `<lila:systemRef ref="${anId()}" />`;
        case 2: return `<lila:${pick(['documentRef', 'input', 'output'])} ref="${anId()}" />`;
        case 3: return `<lila:riskRef ref="${anId()}" />`;
        case 4: return `<lila:controlRef ref="${anId()}" />`;
        case 5: return `<lila:kpiRef ref="${anId()}" />`;
        case 6:
        case 7: return `<lilaobjects:${pick(['uses', 'makes'])} type="${pick(['product', 'data-entity', 'system'])}" ref="${anId()}" />`;
        default: return `<lilasipoc:${pick(['supplier', 'customer'])} type="${pick(['role', 'unit', 'unit', 'person'])}" ref="${anId()}" />`;
      }
    }, 3).join('');
    const holder = (tag: string, id: string, extra = '', body = ''): string => `<bpmn:${tag} id="${id}"${extra}><bpmn:extensionElements>${refs()}</bpmn:extensionElements>${body}</bpmn:${tag}>`;
    const tasks = ['toString', 'constructor', 'Task_1'].filter(() => next(2) === 0).map((id) => holder('task', id, ` name="${pick(NAMES)}"`));
    const calls = some(() => next(1_000_000), 3).map((n, at) => {
      const called = pick([...bpmnIds, `tns:${pick(bpmnIds)}`, 'Missing', '']);
      return `<bpmn:callActivity id="Call_${at}"${n % 2 === 0 ? ` name="Call ${n % 7}"` : ''} calledElement="${called}" />`;
    });
    const lanes = next(2) === 0 ? `<bpmn:laneSet id="Lanes">${holder('lane', 'Lane_1', ' name="Desk"')}</bpmn:laneSet>` : '';
    const pool = next(2) === 0 ? `<bpmn:collaboration id="Collab">${holder('participant', 'Pool', ` name="Pool" processRef="${bpmnId}"`)}</bpmn:collaboration>` : '';
    // A repeated id makes the model unreadable; its calls still count.
    const broken = next(10) === 0 ? '<bpmn:endEvent id="Twice" /><bpmn:endEvent id="Twice" />' : '';
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lilaobjects="https://lila-modeler.org/schema/bpmn/objects/1" id="Defs" targetNamespace="https://lila-modeler.org/bpmn">
${pool}<bpmn:process id="${bpmnId}" name="Model ${i}" isExecutable="false"><bpmn:extensionElements>${refs()}</bpmn:extensionElements>${lanes}${tasks.join('')}${calls.join('')}${broken}</bpmn:process>
</bpmn:definitions>`;
    const slug = i === 0 && next(3) === 0 ? 'constructor' : `p${i}`;
    return { id: `process-${i}`, slug, name: pick(NAMES), model: { id: bpmnId, name: 'model.bpmn', xml, revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  });
  const maps: MapDocument[] = OBJECT_IDS.filter(() => next(3) === 0).map((id) => ({
    formatVersion: 1,
    id,
    name: pick(NAMES),
    revision: 1,
    nodes: some(() => next(count + 1), 4).map((target, at) => ({
      id: `node-${at}`, x: 0, y: 0, width: 160, height: 60,
      ...(next(2) === 0 ? { name: pick(NAMES) } : {}),
      ...(next(2) === 0
        ? { kind: 'process' as const, target: { process: `process-${target}` } }
        : { kind: 'object' as const, target: { type: pick(SHOWN), object: anId() } }),
    })),
    links: [],
  }));
  const [first, ...rest] = processes;
  return {
    version: 1, id: '7c2e9d41-5a3b-4f68-8e10-2b6d4c8a1f37', name: 'Random', formatVersion: 3, catalog, maps,
    model: first!.model, scenarios: {}, scenarioRevisions: {}, runs: [],
    process: { id: first!.id!, slug: first!.slug, name: first!.name }, processes: rest,
  };
}

// ---------------------------------------------------------------------------------------------

/** The report as short texts, the distance last. */
function brief(report: ImpactReport): { objects: string[]; elements: string[]; processes: string[]; maps: string[] } {
  return {
    objects: report.objects.map((o) => `${o.name} ${o.distance}`),
    elements: report.elements.map((e) => `${e.element} ${e.distance}`),
    processes: report.processes.map((p) => `${p.slug} ${p.distance}`),
    maps: report.maps.map((m) => `${m.node} ${m.distance}`),
  };
}

const nodes = (report: ImpactReport): string[] => brief(report).maps.sort();

async function withXml(document: ProjectDocument, slug: string, change: (xml: string) => string): Promise<ProjectDocument> {
  return withProcesses(document, processesOf(document).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: change(p.model.xml) } } : p)), { repository: true });
}

/** A version 3 repository of calls only: `[BPMN id, ids its call activities name]` per process. */
function callGraph(spec: readonly (readonly [string, readonly string[]])[]): ProjectDocument {
  const processes = spec.map(([bpmnId, called], i): ProcessDocument => ({
    id: `process-${i}`,
    slug: `p${i}`,
    name: `Process ${i}`,
    model: {
      id: bpmnId,
      name: 'model.bpmn',
      revision: 1,
      xml: `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="x"><bpmn:process id="${bpmnId}">${called.map((c, at) => `<bpmn:callActivity id="Call_${at}" calledElement="${c}" />`).join('')}</bpmn:process></bpmn:definitions>`,
    },
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
  }));
  const [first, ...rest] = processes;
  return {
    version: 1, id: '7c2e9d41-5a3b-4f68-8e10-2b6d4c8a1f37', name: 'Calls', formatVersion: 3, catalog: [],
    model: first!.model, scenarios: {}, scenarioRevisions: {}, runs: [],
    process: { id: first!.id!, slug: first!.slug, name: first!.name }, processes: rest,
  };
}

describe('impactReport on the SIPOC Hotel', () => {
  const report = async (type: string, id: string): Promise<ImpactReport> => impactReport(await sipocHotelRepository(), { type, id });

  test('a system: two tasks, their process and its map node', async () => {
    const at = await report('system', PROPERTY_SYSTEM);
    expect(brief(at)).toEqual({ objects: [], elements: ['Task_Verify 1', 'Task_Payment 1'], processes: ['check-in 1'], maps: ['node-ch3ck1n00001 2'] });
    expect(at.subject).toEqual({ type: 'system', id: PROPERTY_SYSTEM, name: 'Property system' });
  });

  test('a unit that only supplies through the unit under it', async () => {
    const at = await report('unit', TRAVEL_AGENCY);
    expect(brief(at)).toEqual({ objects: ['Booking desk 1'], elements: ['Process_CheckIn 2'], processes: ['check-in 2'], maps: ['node-ch3ck1n00001 3'] });
    expect(at.elements[0]).toMatchObject({ processLevel: true, through: [{ type: 'unit', id: BOOKING_DESK, relations: ['supplier:unit'] }] });
  });

  test('a unit: what its roles own is listed and not followed', async () => {
    const at = await report('unit', FRONT_OFFICE);
    expect(brief(at).objects).toEqual([
      'Reception desk 1', 'Shift supervisor 1', 'Overbooking 2', 'Property system 2', 'Receptionist 2', 'Receptionist (day) 2',
      'Deposit check at booking 3', 'No-show without deposit 3',
    ]);
    expect(brief(at).elements).toEqual(['Process_CheckIn 2', 'Task_Greet 3', 'Task_Verify 2', 'Task_Close 2']);
    expect(at.elements[2]!.through.map((t) => [t.id, t.relations])).toEqual([[SHIFT_SUPERVISOR, ['responsibility:A']], ['role-h5rc9p4t1n6s', ['responsibility:R']]]);
    expect(brief(at).processes).toEqual(['check-in 2', 'check-out 2']);
    expect(at.maps).toHaveLength(2);
    expect(at.maps.map((m) => m.distance)).toEqual([3, 3]);
  });

  test('a document: the controls, their risks and both elements', async () => {
    const at = await report('document', NIGHT_AUDIT);
    expect(brief(at)).toEqual({
      objects: ['Daily booking reconciliation 1', 'Overbooking 2'],
      elements: ['Process_CheckIn 2', 'Task_Verify 3'],
      processes: ['check-in 2'],
      maps: ['node-ch3ck1n00001 3'],
    });
  });

  test('a role: its four objects, one with the id constructor, and the callers', async () => {
    const at = await report('role', AUDITOR);
    expect(at.objects.map((o) => o.distance)).toEqual([1, 1, 1, 1]);
    expect(at.objects.map((o) => o.id)).toContain('constructor');
    expect(brief(at).elements).toEqual(['Task_Payment 1', 'Task_File 1']);
    expect(brief(at).processes).toEqual(['check-in 1', 'archive 1', 'billing 2', 'check-out 3']);
    expect(at.maps).toHaveLength(5);
  });

  test('a process: the callers, their calls and the maps', async () => {
    const at = await report('process', ARCHIVE);
    expect(brief(at)).toMatchObject({ objects: [], elements: [], processes: ['billing 1', 'check-in 2', 'check-out 2'] });
    expect(nodes(at)).toEqual(['node-arch1v300001 1', 'node-b1ll1ng00001 2', 'node-b1ll1ng00002 2', 'node-ch3ck0ut0001 3', 'node-ch3ck1n00001 3']);
    expect(at.processes[0]!.calls).toEqual([{ element: 'Call_Archive', elementName: 'Archive papers', target: 'archive' }]);
  });

  test('a unit nothing reaches', async () => {
    expect(await report('unit', 'constructor')).toMatchObject({ objects: [], elements: [], processes: [], maps: [], cycles: [], processesRead: 4, unreadable: [], unresolvedCalls: 1, ambiguousCalls: 0 });
  });

  test('shuffling the catalog and the suppliers and customers gives the same report', async () => {
    const shuffled = await sipocHotelRepository({ catalog: [...SIPOC_CATALOG].reverse() });
    // Within each of the two lists: between them the file order shows, as the order of the relations.
    const turned = (xml: string): string => xml.replace(/(?: +<lilasipoc:supplier [^\n]*\n)+|(?: +<lilasipoc:customer [^\n]*\n)+/g, (list) => `${list.trimEnd().split('\n').reverse().join('\n')}\n`);
    const document = await withXml(await withXml(shuffled, 'check-in', turned), 'billing', turned);
    expect(processesOf(document)[0]!.model.xml).not.toBe(processesOf(await sipocHotelRepository())[0]!.model.xml);
    for (const subject of subjects(document)) {
      expect(await impactReport(document, subject), `${subject.type}/${subject.id}`).toEqual(await report(subject.type, subject.id));
    }
  });

  test('a role and a unit with the same distance, name and id: by type; a pool takes the place of its process', async () => {
    const base = await sipocHotelRepository({
      catalog: [...SIPOC_CATALOG, { type: 'unit', id: 'twin', name: 'Twin', revision: 1, parentRef: FRONT_OFFICE }, { type: 'role', id: 'twin', name: 'Twin', revision: 1, unitRef: FRONT_OFFICE }],
    });
    const at = await impactReport(base, { type: 'unit', id: FRONT_OFFICE });
    expect(at.objects.filter((o) => o.id === 'twin').map((o) => o.type)).toEqual(['role', 'unit']);
    // A pool in front of the process, with a customer of its own, and a lane before the tasks.
    const document = await withXml(base, 'check-out', (xml) => xml
      .replace('<bpmn:process ', `<bpmn:collaboration id="Collab"><bpmn:participant id="Pool" processRef="Process_CheckOut"><bpmn:extensionElements><lilasipoc:customer type="unit" ref="${RECEPTION_DESK}" /></bpmn:extensionElements></bpmn:participant></bpmn:collaboration>\n  <bpmn:process `)
      .replace(/(<bpmn:process [^>]*>)/, `$1<bpmn:laneSet id="Lanes"><bpmn:lane id="Lane_1" name="Desk"><bpmn:extensionElements><lila:responsibility type="R" roleRef="${SHIFT_SUPERVISOR}" /></bpmn:extensionElements></bpmn:lane></bpmn:laneSet>`)
      .replace(' xmlns:lila=', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila='));
    const rows = (await impactReport(document, { type: 'unit', id: FRONT_OFFICE })).elements.filter((e) => e.slug === 'check-out');
    expect(rows.map((e) => e.element)).toEqual(['Process_CheckOut', 'Lane_1', 'Task_Close']);
    expect(rows[0]).toMatchObject({ processLevel: true, elementName: 'Check-out', through: [{ id: RECEPTION_DESK, relations: ['customer:unit'] }] });
  });

  test('loops of calls and of units: every step of a loop, each item once, the subject never a row', async () => {
    const called = await withXml(await sipocHotelRepository(), 'archive', (xml) => xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" calledElement="Process_Billing" /></bpmn:process>'));
    const at = await impactReport(called, { type: 'process', id: ARCHIVE });
    expect(brief(at).processes).toEqual(['billing 1', 'check-in 2', 'check-out 2']);
    expect(at.cycles).toEqual([
      { kind: 'call', from: 'billing', element: 'Call_Archive', to: 'archive' },
      { kind: 'call', from: 'archive', element: 'Call_Back', to: 'billing' },
    ]);
    const self = await impactReport(callGraph([['A', ['A']]]), { type: 'process', id: 'process-0' });
    expect(self.processes).toEqual([]);
    expect(self.cycles).toEqual([{ kind: 'call', from: 'p0', element: 'Call_0', to: 'p0' }]);
    const units = await sipocHotelRepository({
      catalog: [...SIPOC_CATALOG, { type: 'unit', id: 'a', name: 'A', revision: 1, parentRef: 'b' }, { type: 'unit', id: 'b', name: 'B', revision: 1, parentRef: 'a' }, { type: 'unit', id: 'c', name: 'C', revision: 1, parentRef: 'c' }],
    });
    const loop = await impactReport(units, { type: 'unit', id: 'a' });
    expect(loop.objects).toEqual([{ type: 'unit', id: 'b', name: 'B', distance: 1, through: [{ type: 'unit', id: 'a', fields: ['parentRef'] }] }]);
    expect(loop.cycles).toEqual([{ kind: 'unit', from: 'a', to: 'b' }, { kind: 'unit', from: 'b', to: 'a' }]);
    const own = await impactReport(units, { type: 'unit', id: 'c' });
    expect(own.objects).toEqual([]);
    expect(own.cycles).toEqual([{ kind: 'unit', from: 'c', to: 'c' }]);
  });

  test('an owned control whose evidence is also owned is listed, and the walk goes on from neither', async () => {
    const document = await sipocHotelRepository();
    const at = await impactReport(document, { type: 'role', id: AUDITOR });
    // The night audit report is evidence of the reconciliation; both are only owned here.
    expect(at.objects.find((o) => o.id === 'control-h0d41lyr3c0n')!.through).toEqual([{ type: 'role', id: AUDITOR, fields: ['ownerRef'] }]);
    expect(at.objects.map((o) => o.name)).not.toContain('Overbooking');
  });

  test('an unreadable process is said, and its calls still count', async () => {
    const whole = await sipocHotelRepository();
    const broken = await withXml(whole, 'archive', (xml) => xml.replace('<bpmn:endEvent id="End_1">', '<bpmn:endEvent id="Start_1">'));
    const at = await impactReport(broken, { type: 'process', id: ARCHIVE });
    expect(at.unreadable).toMatchObject([{ slug: 'archive', id: ARCHIVE, name: 'Archive', message: expect.stringContaining('Start_1') }]);
    expect(at).toEqual({ ...(await impactReport(whole, { type: 'process', id: ARCHIVE })), processesRead: 3, unreadable: at.unreadable });
    const auditor = await impactReport(broken, { type: 'role', id: AUDITOR }, { locale: 'es' });
    expect(brief(auditor).elements).toEqual(['Task_Payment 1']);
    expect(auditor.unreadable.map((u) => u.slug)).toEqual(['archive']);
  });

  test('elements with the ids toString and constructor are reached like any other', async () => {
    const document = await withXml(await sipocHotelRepository(), 'check-in', (xml) => xml.replaceAll('Task_Verify', 'toString').replaceAll('Task_Payment', 'constructor'));
    const at = await impactReport(document, { type: 'system', id: PROPERTY_SYSTEM });
    expect(at.unreadable).toEqual([]);
    expect(at.elements.map((e) => [e.element, e.elementName])).toEqual([['toString', 'Verify booking'], ['constructor', 'Take payment']]);
  });

  test('anything else is no subject, in both locales', async () => {
    const document = await sipocHotelRepository();
    for (const locale of ['en', 'es'] as const) {
      for (const [type, id] of [['person', BEN_CARTER], ['position', 'position-h0rcpd4y5a2b'], ['unit', 'unit-h0gh0st0000x'], ['constructor', 'constructor'], ['process', 'process-nothing']]) {
        const error = await impactReport(document, { type: type!, id: id! }, { locale }).catch((e: unknown) => e as CatalogError);
        expect(error, `${type}/${id}`).toMatchObject({ code: 'LILA-CATALOG', problem: { reason: 'no-reference' } });
      }
    }
  });

  test('a version 1 project: a process by its slug', async () => {
    const { model } = processesOf(await sipocHotelRepository())[0]!;
    const document: ProjectDocument = { version: 1, id: '7c2e9d41-5a3b-4f68-8e10-2b6d4c8a1f37', name: 'Hotel', model, scenarios: {}, scenarioRevisions: {}, runs: [] };
    expect(await impactReport(document, { type: 'process', id: 'hotel' })).toMatchObject({ subject: { name: 'Hotel' }, processes: [], maps: [], processesRead: 1 });
  });

  test('no report holds a person', async () => {
    const documents = [await sipocHotelRepository(), await leakyHotelRepository(), await leakyHotelRepository('person-ben-carter')];
    for (const document of documents) {
      for (const subject of subjects(document)) {
        const json = JSON.stringify(await impactReport(document, subject));
        expect(json).not.toMatch(new RegExp(`Ben Carter|Dana Kowal|${BEN_CARTER}|${DANA_KOWAL}|person-ben-carter`));
      }
    }
  });

  test('pause is awaited between processes', async () => {
    let pauses = 0;
    await impactReport(await sipocHotelRepository(), { type: 'role', id: AUDITOR }, { pause: () => void pauses++ });
    expect(pauses).toBeGreaterThanOrEqual(4 + 1 + 2);
  });
});

describe('calls to one of two processes with the same BPMN id', () => {
  const report = async (spec: Parameters<typeof callGraph>[0], at: number): Promise<ImpactReport> =>
    impactReport(callGraph(spec), { type: 'process', id: `process-${at}` });

  test('the second says a call could have been its own; the first does not', async () => {
    const spec = [['Same', []], ['Same', []], ['Caller', ['Same']]] as const;
    expect(await report(spec, 1)).toMatchObject({ processes: [], ambiguousCalls: 1 });
    const first = await report(spec, 0);
    expect(first.processes[0]!.calls).toEqual([{ element: 'Call_0', elementName: '', target: 'p0', ambiguous: true }]);
    expect(first.ambiguousCalls).toBe(0);
    expect((await report([['A', []], ['B', []], ['Caller', ['A']]], 1)).ambiguousCalls).toBe(0);
  });

  test('a call counts once, also when its target is in the report, and by its local part', async () => {
    // The second calls the first, so the report of the first holds both candidates.
    expect((await report([['Same', []], ['Same', ['tns:Base']], ['Caller', ['tns:Same']], ['Base', []]], 3)).ambiguousCalls).toBe(1);
    expect((await report([['Same', []], ['Same', []], ['Same', []], ['Caller', ['tns:Same']]], 0)).ambiguousCalls).toBe(0);
    expect((await report([['Same', ['Base']], ['Same', ['Base']], ['Caller', ['tns:Same']], ['Base', []]], 3)).ambiguousCalls).toBe(1);
  });
});

describe('bounds', () => {
  test('60 diamonds of calls, 2^60 paths, in at most 1 s', async () => {
    const spec: [string, string[]][] = [['J0', []]];
    for (let i = 1; i <= 60; i++) spec.push([`L${i}`, [`J${i - 1}`]], [`R${i}`, [`J${i - 1}`]], [`J${i}`, [`L${i}`, `R${i}`]]);
    const document = callGraph(spec);
    const from = performance.now();
    const at = await impactReport(document, { type: 'process', id: 'process-0' });
    expect(performance.now() - from).toBeLessThan(1000);
    expect(at.processes).toHaveLength(180);
    expect(at.processes.at(-1)!.distance).toBe(120);
  });

  test('a chain of 5,000 units, open or closed, in at most 1 s and with no deep recursion', async () => {
    const units = (root: string | undefined): CatalogObject[] => Array.from({ length: 5000 }, (_, i): CatalogObject => ({
      type: 'unit', id: `u${i}`, name: `Unit ${i}`, revision: 1, ...(i > 0 ? { parentRef: `u${i - 1}` } : root === undefined ? {} : { parentRef: root }),
    }));
    for (const root of [undefined, 'u4999']) {
      const document = { ...callGraph([['A', []]]), catalog: units(root) };
      const from = performance.now();
      const at = await impactReport(document, { type: 'unit', id: 'u0' });
      expect(performance.now() - from).toBeLessThan(1000);
      expect(at.objects).toHaveLength(4999);
      expect(at.objects.at(-1)!.distance).toBe(4999);
      expect(at.cycles).toHaveLength(root === undefined ? 0 : 5000);
    }
  });
});

describe('system dependencies and the maps that show an object (RM-07 § 11.3, #1162)', () => {
  const report = async (type: string, id: string, document: ProjectDocument = mapKindsHotel()): Promise<ImpactReport> =>
    impactReport(document, { type, id });
  const system = (id: string, ...dependsOnRefs: string[]): CatalogObject => ({ type: 'system', id, name: id, revision: 1, dependsOnRefs });
  /** A repository of one empty process with `catalog`, and one map with a node per id of `shown`. */
  const systems = (catalog: readonly CatalogObject[], shown: readonly string[] = []): ProjectDocument => ({
    ...callGraph([['A', []]]),
    catalog,
    maps: [{
      formatVersion: 1, id: 'map-1', name: 'Map', kind: 'applications', revision: 1, links: [],
      nodes: shown.map((object, at) => ({ id: `node-${at}`, kind: 'object' as const, x: 0, y: 0, width: 160, height: 60, target: { type: 'system', object } })),
    }],
  });

  test('a payment gateway: the property system, its task and process, and the three nodes in file order', async () => {
    const at = await report('system', PAYMENT_GATEWAY);
    expect(at.objects).toEqual([{ type: 'system', id: PMS, name: 'Property system', distance: 1, through: [{ type: 'system', id: PAYMENT_GATEWAY, fields: ['dependsOnRefs'] }] }]);
    expect(at.elements).toMatchObject([{ slug: 'check-in', element: 'Task_Verify', distance: 2, through: [{ type: 'system', id: PMS, relations: ['systemRef'] }] }]);
    expect(at.processes.map((p) => [p.slug, p.distance])).toEqual([['check-in', 2]]);
    const map = { map: APPLICATIONS_MAP_ID, mapName: 'Applications' };
    expect(at.maps).toEqual([
      { ...map, node: 'node-ch3ck1n00001', nodeName: expect.any(String), process: 'check-in', distance: 3 },
      { ...map, node: 'node-pms000000001', nodeName: expect.any(String), object: { type: 'system', id: PMS }, distance: 2 },
      { ...map, node: 'node-pay000000001', nodeName: expect.any(String), object: { type: 'system', id: PAYMENT_GATEWAY }, distance: 1 },
    ]);
    expect(at.maps.map((m) => Object.hasOwn(m, 'process') !== Object.hasOwn(m, 'object'))).toEqual([true, true, true]);
    expect(at.cycles).toEqual([]);
  });

  test('a dependency is not followed back, and a document brings its document map', async () => {
    const pms = await report('system', PMS);
    expect(JSON.stringify(pms)).not.toContain(PAYMENT_GATEWAY);
    const card = await report('document', REGISTRATION_CARD);
    expect(brief(card).maps).toEqual(['node-ch3ck1n00001 2', 'node-r3g000000001 1']);
  });

  test('a loop of two: both steps in catalog order, the other system once; a system on itself: one step', async () => {
    const two = systems([system('a', 'b', 'b'), system('b', 'a')]);
    for (const [subject, other] of [['a', 'b'], ['b', 'a']] as const) {
      const at = await report('system', subject, two);
      expect(at.cycles).toEqual([{ kind: 'system', from: 'a', to: 'b' }, { kind: 'system', from: 'b', to: 'a' }]);
      expect(at.objects.map((o) => o.id)).toEqual([other]);
    }
    const own = await report('system', 'a', systems([system('a', 'a')], ['a']));
    expect(own.objects).toEqual([]);
    expect(own.cycles).toEqual([{ kind: 'system', from: 'a', to: 'a' }]);
    expect(brief(own).maps).toEqual(['node-0 1']);
    // A bare text is no reference, as in the usage index.
    const bare = await report('system', 'b', systems([{ ...system('a'), dependsOnRefs: 'b' }, system('b')]));
    expect([bare.objects, bare.cycles]).toEqual([[], []]);
  });

  test('an object that is only listed brings no maps', async () => {
    const owned = systems([{ type: 'role', id: 'r', name: 'R', revision: 1 }, { ...system('a'), ownerRef: 'r' }, system('b', 'a')], ['a', 'b']);
    const at = await report('role', 'r', owned);
    expect(brief(at)).toEqual({ objects: ['a 1'], elements: [], processes: [], maps: [] });
  });

  test('a chain of 700 systems, ids constructor and __proto__, and no deep recursion', async () => {
    const ids = ['constructor', '__proto__', ...Array.from({ length: 698 }, (_, i) => `s${i}`)];
    const chain = systems(ids.map((id, i) => system(id, ...(i > 0 ? [ids[i - 1]!] : []))), ids);
    const at = await report('system', 'constructor', chain);
    expect(at.objects).toHaveLength(699);
    expect(at.objects[0]).toMatchObject({ id: '__proto__', distance: 1 });
    expect(at.objects.at(-1)!.distance).toBe(699);
    // A target outside the id grammar, as `__proto__`, resolves to nothing: its node shows no object.
    expect(at.maps).toHaveLength(699);
    expect(at.maps[0]).toMatchObject({ node: 'node-0', object: { id: 'constructor' }, distance: 1 });
    expect(at.maps.at(-1)).toMatchObject({ node: 'node-699', distance: 700 });
    expect(at.cycles).toEqual([]);
  });
});

describe('the naive walk gives the same report', () => {
  test('every subject of the SIPOC Hotel', async () => {
    const document = await sipocHotelRepository();
    for (const subject of subjects(document)) {
      expect(await impactReport(document, subject), `${subject.type}/${subject.id}`).toEqual(await naive(document, subject.type, subject.id));
    }
  });

  test('every subject of 200 random repositories', async () => {
    const seen = { objects: 0, elements: 0, processes: 0, maps: 0, cycles: 0, unreadable: 0, ambiguousCalls: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      const document = randomRepository(seed);
      const all = subjects(document);
      // Six subjects of each, a different run of them per seed: processes are at the end of the list.
      for (const subject of Array.from({ length: Math.min(6, all.length) }, (_, i) => all[(seed * 7 + i * 5) % all.length]!)) {
        const at = await impactReport(document, subject);
        expect(at, `seed ${seed}, ${subject.type}/${subject.id}`).toEqual(await naive(document, subject.type, subject.id));
        for (const key of ['objects', 'elements', 'processes', 'maps', 'cycles', 'unreadable'] as const) seen[key] += at[key].length;
        seen.ambiguousCalls += at.ambiguousCalls;
      }
    }
    // The generator reaches every part of the report.
    for (const [key, count] of Object.entries(seen)) expect(count, key).toBeGreaterThan(100);
  }, 120_000);
});

describe('impactReport on products and data (RM-08 § 10, #1252)', () => {
  const at = (type: string, id: string, document = productMapsHotel([mapOfText(DATA_MAP)])): Promise<ImpactReport> => impactReport(document, { type, id });

  test('a component: the product, the process that makes it and its map nodes', async () => {
    const report = await at('product', ROOM_NIGHT);
    expect(report.objects).toEqual([{ type: 'product', id: HOTEL_STAY, name: 'Hotel stay', distance: 1, through: [{ type: 'product', id: ROOM_NIGHT, fields: ['componentRefs'] }] }]);
    expect(report.elements).toMatchObject([{ element: 'Process_CheckIn', processLevel: true, distance: 2, through: [{ id: HOTEL_STAY, relations: ['makes:product'] }] }]);
    expect(brief(report)).toMatchObject({ processes: ['check-in 2'], maps: ['node-ch3ck1n00001 3'] });
    expect(report.cycles).toEqual([]);
  });

  test('an entity: what relates to it is listed and not followed; its own node only', async () => {
    const report = await at('data-entity', GUEST);
    expect(brief(report)).toEqual({ objects: ['Booking 1'], elements: [], processes: [], maps: ['node-gu3st0000001 1'] });
    expect(report.objects[0]!.through).toEqual([{ type: 'data-entity', id: GUEST, fields: ['relatesTo'] }]);
  });

  test('an entity a task uses and makes; a role lists what it owns and does not follow it', async () => {
    expect((await at('data-entity', BOOKING)).elements).toMatchObject([{ element: 'Task_Verify', distance: 1, through: [{ relations: ['uses:data-entity', 'makes:data-entity'] }] }]);
    const role = await at('role', PRODUCT_MANAGER);
    expect(brief(role)).toEqual({ objects: ['Hotel stay 1'], elements: [], processes: [], maps: [] });
  });

  test('a loop of products is two steps, and a product that lists itself one', async () => {
    const looped = await at('product', ROOM_NIGHT, productsHotel(product(ROOM_NIGHT, 'Room night', [HOTEL_STAY])));
    expect(looped.cycles).toEqual([
      { kind: 'product', from: ROOM_NIGHT, to: HOTEL_STAY },
      { kind: 'product', from: HOTEL_STAY, to: ROOM_NIGHT },
    ]);
    expect(looped.objects.map((o) => o.id)).toEqual([HOTEL_STAY]);
    const own = await at('product', BREAKFAST, productsHotel(product(BREAKFAST, 'Breakfast', [BREAKFAST])));
    expect(own.cycles).toEqual([{ kind: 'product', from: BREAKFAST, to: BREAKFAST }]);
  });

  test('a chain of 700 products', async () => {
    const chain = Array.from({ length: 700 }, (_, i) => product(`product-chain${i}`, `Chain ${i}`, i < 699 ? [`product-chain${i + 1}`] : [`product-chain0`]));
    const report = await at('product', 'product-chain699', productsHotel(...chain));
    expect(report.objects).toHaveLength(699);
    expect(report.objects.at(-1)!.distance).toBe(699);
    expect(report.cycles).toHaveLength(700);
  });
});
