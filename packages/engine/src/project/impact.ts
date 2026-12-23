/**
 * The impact report (RM-06 § 6, #1008): everything a change to a catalog object or a process reaches,
 * with the distance and what leads to it. Derived, never stored; pure: no `node:*`, no clock. Every
 * walk is iterative and linear, and every lookup by an id read from a file goes through a `Map`.
 */
import { annotatableElements } from '../bpmn/annotate.js';
import type { UnreadableProcess } from '../element-table.js';
import type { Locale } from '../messages/index.js';
import { isKnownCatalogType, type CatalogObject } from './catalog.js';
import { CatalogError } from './catalog-ops.js';
import { byNameThenId, components, mapIndex } from './map-index.js';
import { isFaultyMapItem } from './maps.js';
import { attributesOf, markupOf, processTree, type ProcessCall } from './process-tree.js';
import { processesOf } from './repository.js';
import { byName } from './risk-views.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, referencesOf, usageOfReadable, type Pause } from './usage.js';

export interface ImpactObject {
  readonly type: string;
  readonly id: string;
  readonly name: string;
  readonly distance: number;
  /** The objects that lead to it, each with the fields of this one that name it. */
  readonly through: readonly { readonly type: string; readonly id: string; readonly fields: readonly string[] }[];
}

export interface ImpactElement {
  readonly slug: string;
  readonly element: string;
  readonly elementName: string;
  /** The `bpmn:process` itself, which a pool that names an object counts as (#908). */
  readonly processLevel: boolean;
  readonly distance: number;
  readonly through: readonly { readonly type: string; readonly id: string; readonly relations: readonly string[] }[];
}

export interface ImpactProcess {
  /** The process id (RM-01 § 3.2); absent in a version 1 or 2 document. */
  readonly id?: string;
  readonly slug: string;
  readonly name: string;
  readonly distance: number;
  /** Its call activities that call the subject or a listed process; `target` is a slug. */
  readonly calls: readonly { readonly element: string; readonly elementName: string; readonly target: string; readonly ambiguous?: true }[];
}

/** A map node that shows a process or an object: it has `process` (the slug) or `object`, never both. */
export interface ImpactMap {
  readonly map: string;
  readonly mapName: string;
  readonly node: string;
  readonly nodeName: string;
  readonly process?: string;
  /** The subject, or an object the walk goes on from (RM-07 § 11.3). */
  readonly object?: { readonly type: string; readonly id: string };
  readonly distance: number;
}

/** A step of a loop: a call (slugs), a unit and its parent, a system and one it depends on, or a product and a component (ids). */
export type ImpactCycle =
  | { readonly kind: 'call'; readonly from: string; readonly element: string; readonly to: string }
  | { readonly kind: 'unit' | 'system' | 'product'; readonly from: string; readonly to: string };

export interface ImpactReport {
  readonly subject: { readonly type: string; readonly id: string; readonly name: string };
  readonly objects: readonly ImpactObject[];
  readonly elements: readonly ImpactElement[];
  readonly processes: readonly ImpactProcess[];
  readonly maps: readonly ImpactMap[];
  readonly cycles: readonly ImpactCycle[];
  readonly processesRead: number;
  /** Processes whose model cannot be read: with any, the report is partial. */
  readonly unreadable: readonly UnreadableProcess[];
  readonly unresolvedCalls: number;
  readonly ambiguousCalls: number;
}

/**
 * The table of RM-06 § 6.2 for the steps between objects, by the type and field that names the object
 * the step leaves: whether the walk goes on from there. A field that is not here is no step.
 */
const GOES_ON: ReadonlyMap<string, boolean> = new Map([
  ['unit.parentRef', true],
  ['role.unitRef', true],
  ['system.dependsOnRefs', true],
  ['product.componentRefs', true],
  ['data-entity.relatesTo', false],
  ['position.unitRef', false],
  ['position.roleRefs', false],
  ['system.ownerRef', false],
  ['document.ownerRef', false],
  ['risk.ownerRef', false],
  ['control.ownerRef', false],
  ['kpi.ownerRef', false],
  ['product.ownerRef', false],
  ['data-entity.ownerRef', false],
  ['control.evidenceRefs', true],
  ['risk.controlRefs', true],
  ['risk.scaleRef', true],
]);

/** No report of these: positions and persons (RM-06 § 6.1). */
const NO_REPORT: ReadonlySet<string> = new Set(['person', 'position']);

/** key → the values added to it, each once, in the order they came. */
type Through = Map<string, Set<string>>;

function lead(through: Through, key: string, value: string): void {
  const values = through.get(key);
  if (values === undefined) through.set(key, new Set([value]));
  else values.add(value);
}

/** Where each element id of `xml` is first written: the file order of its elements. */
function fileOrder(xml: string): Map<string, number> {
  const order = new Map<string, number>();
  for (const [tag] of markupOf(xml).matchAll(/<[\w.:-]+(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
    const id = attributesOf(tag).get('id');
    if (id !== undefined && !order.has(id)) order.set(id, order.size);
  }
  return order;
}

/**
 * The impact report of a catalog object of a known type that is not in `NO_REPORT`, or of a
 * process (`type` `process`, by its id, or by its slug when it has none). Anything else is a
 * `CatalogError` (reason `no-reference`). `pause` is awaited between processes.
 */
export async function impactReport(
  document: ProjectDocument,
  { type, id }: { readonly type: string; readonly id: string },
  options: { readonly pause?: Pause | undefined; readonly locale?: Locale | undefined } = {},
): Promise<ImpactReport> {
  const catalog = document.catalog ?? [];
  const objects = new Map<string, CatalogObject>();
  for (const object of catalog) if (!objects.has(catalogKey(object))) objects.set(catalogKey(object), object);
  const processes = processesOf(document);

  const subjectProcess = type === 'process' ? processes.find((p) => (p.id ?? p.slug) === id) : undefined;
  const subjectKey = catalogKey({ type, id });
  const subject = type === 'process'
    ? subjectProcess
    : isKnownCatalogType(type) && !NO_REPORT.has(type) ? objects.get(subjectKey) : undefined;
  if (subject === undefined) throw new CatalogError({ reason: 'no-reference', field: 'id', type, id });

  const { index, unreadable } = await usageOfReadable(document, options);
  const alternatives = new Map<ProcessCall, readonly string[]>();
  const tree = processTree(document, alternatives);
  const calls = new Map(Object.entries(tree.calls));
  await options.pause?.();

  // The objects, breadth first. `walked` holds those the walk goes on from and `listed` every row:
  // ownership and positions end there (§ 6.2), whatever else reaches the same object.
  const walked = new Map<string, number>(subjectProcess === undefined ? [[subjectKey, 0]] : []);
  const listed = new Map<string, number>();
  const objectThrough = new Map<string, Through>();
  /** By slug, the references to the walked objects. */
  const uses = new Map<string, { element: string; distance: number; source: string; relation: string }[]>();
  for (const [key, distance] of walked) {
    for (const use of Object.hasOwn(index.uses, key) ? index.uses[key]! : []) {
      if ('slug' in use) {
        let inProcess = uses.get(use.slug);
        if (inProcess === undefined) uses.set(use.slug, (inProcess = []));
        inProcess.push({ element: use.element, distance: distance + 1, source: key, relation: use.relation });
        continue;
      }
      const goesOn = GOES_ON.get(`${objects.get(use.object)!.type}.${use.field}`);
      if (goesOn === undefined) continue;
      // A Map gives, in this same loop, what is added to it: the queue of the walk.
      if (goesOn && !walked.has(use.object)) walked.set(use.object, distance + 1);
      if (use.object === subjectKey) continue;
      if (!listed.has(use.object)) listed.set(use.object, distance + 1);
      let through = objectThrough.get(use.object);
      if (through === undefined) objectThrough.set(use.object, (through = new Map()));
      lead(through, key, use.field);
    }
  }

  const rows = [...listed]
    .map(([key, distance]) => ({ key, object: objects.get(key)!, distance }))
    .sort((a, b) => a.distance - b.distance || byName(a.object, b.object) || (a.object.type < b.object.type ? -1 : 1));
  const rank = new Map<string, number>([[subjectKey, -1], ...rows.map((row, at): [string, number] => [row.key, at])]);
  const inOrder = (through: Through): { type: string; id: string; values: string[] }[] =>
    [...through]
      .sort(([a], [b]) => rank.get(a)! - rank.get(b)!)
      .map(([key, values]) => ({ type: objects.get(key)!.type, id: objects.get(key)!.id, values: [...values] }));

  // The elements: the places of those references, a pool counting as its process.
  const elements: ImpactElement[] = [];
  /** The distance of each listed process; the subject's is 0. */
  const reached = new Map<string, number>(subjectProcess === undefined ? [] : [[subjectProcess.slug, 0]]);
  for (const { slug, model } of processes) {
    const found = uses.get(slug);
    if (found === undefined) continue;
    const all = await annotatableElements(model.xml);
    const places = new Map<string, { elementName: string; processLevel: boolean; distance: number; through: Through }>();
    for (const use of found) {
      const at = Object.hasOwn(all, use.element) ? all[use.element] : undefined;
      const ref = at?.type === 'bpmn:Participant' ? at.processRef : undefined;
      const element = ref !== undefined && Object.hasOwn(all, ref) && all[ref]!.type === 'bpmn:Process' ? ref : use.element;
      let place = places.get(element);
      if (place === undefined) {
        const own = Object.hasOwn(all, element) ? all[element] : undefined;
        places.set(element, (place = { elementName: own?.name ?? '', processLevel: own?.type === 'bpmn:Process', distance: use.distance, through: new Map() }));
      }
      place.distance = Math.min(place.distance, use.distance);
      lead(place.through, use.source, use.relation);
      reached.set(slug, Math.min(reached.get(slug) ?? use.distance, use.distance));
    }
    const order = places.size > 1 ? fileOrder(model.xml) : new Map<string, number>();
    for (const [element, { through, ...place }] of [...places].sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0))) {
      elements.push({ slug, element, ...place, through: inOrder(through).map(({ values, ...source }) => ({ ...source, relations: values })) });
    }
    await options.pause?.();
  }

  // The callers, distance by distance: the step from an element to its process cost nothing.
  const callers = new Map<string, string[]>();
  for (const [from, list] of calls) {
    for (const { target } of list) {
      if (target === undefined) continue;
      const of = callers.get(target);
      if (of === undefined) callers.set(target, [from]);
      else of.push(from);
    }
  }
  const buckets: string[][] = [];
  for (const [slug, distance] of reached) (buckets[distance] ??= []).push(slug);
  for (let distance = 0; distance < buckets.length; distance++) {
    for (const slug of buckets[distance] ?? []) {
      if (reached.get(slug) !== distance) continue;
      for (const caller of callers.get(slug) ?? []) {
        if ((reached.get(caller) ?? Infinity) <= distance + 1) continue;
        reached.set(caller, distance + 1);
        (buckets[distance + 1] ??= []).push(caller);
      }
    }
  }

  const inReport = processes.filter((p) => reached.has(p.slug));
  const processRows = inReport
    .filter((p) => p !== subjectProcess)
    .map((p): ImpactProcess => ({
      ...(p.id !== undefined ? { id: p.id } : {}),
      slug: p.slug,
      name: p.name,
      distance: reached.get(p.slug)!,
      calls: calls.get(p.slug)!.flatMap(({ element, name, target, ambiguous }) =>
        target !== undefined && reached.has(target)
          ? [{ element, elementName: name ?? '', target, ...(ambiguous === true ? { ambiguous } : {}) }]
          : []),
    }))
    .sort((a, b) => a.distance - b.distance);

  // The map nodes: those of each listed process, and of the subject and each object the walk goes on
  // from. An object that is only listed (ownership, a position) brings none (RM-07 § 11.3).
  const shown = mapIndex(document);
  const byId = new Map((document.maps ?? []).map((map) => [map.id, map]));
  /** Per map with a row, its nodes by id with their place in the file. */
  const nodesOf = new Map<string, Map<string, { at: number; name: string }>>();
  const nodeOf = (map: string, node: string): { at: number; name: string } => {
    let nodes = nodesOf.get(map);
    if (nodes === undefined) {
      nodesOf.set(map, (nodes = new Map()));
      // The drawn node of an id is its first item that is not faulty, as `mapGeometry` draws it.
      for (const [place, item] of byId.get(map)!.nodes.entries()) {
        if (!isFaultyMapItem(item) && !nodes.has(item.id)) nodes.set(item.id, { at: place, name: item.name ?? '' });
      }
    }
    return nodes.get(node)!;
  };
  const targets = [
    ...inReport.map((p) => ({
      uses: p.id === undefined ? undefined : shown.processes.get(p.id),
      name: p.name,
      what: { process: p.slug },
      distance: reached.get(p.slug)! + 1,
    })),
    ...[...walked].map(([key, distance]) => {
      const { type, id, name } = objects.get(key)!;
      return { uses: shown.objects.get(key), name, what: { object: { type, id } }, distance: distance + 1 };
    }),
  ];
  const maps = targets
    .flatMap((target) => (target.uses ?? []).map(({ map, node }) => {
      const { at: place, name } = nodeOf(map, node);
      const row: ImpactMap = {
        map,
        mapName: byId.get(map)!.name,
        node,
        nodeName: name.trim() === '' ? target.name : name,
        ...target.what,
        distance: target.distance,
      };
      return { row, place };
    }))
    .sort((a, b) => byNameThenId(byId.get(a.row.map)!, byId.get(b.row.map)!) || a.place - b.place)
    .map(({ row }) => row);

  // Cycles: the steps whose two ends are in the same loop. A loop is reached whole or not at all.
  const callLoop = components(processes.map((p) => p.slug), callers);
  const cycles: ImpactCycle[] = [];
  let ambiguousCalls = 0;
  for (const { slug } of processes) {
    for (const call of calls.get(slug)!) {
      const { element, target } = call;
      if (alternatives.get(call)?.some((other) => reached.has(other)) === true) ambiguousCalls++;
      if (target !== undefined && reached.has(target) && callLoop.get(slug) === callLoop.get(target)) {
        cycles.push({ kind: 'call', from: slug, element, to: target });
      }
    }
  }
  // Units, systems and then products, in catalog order: each step `from` → the object it names.
  const position = new Map([...objects.keys()].map((key, at): [string, number] => [key, at]));
  for (const [kind, field] of [['unit', 'parentRef'], ['system', 'dependsOnRefs'], ['product', 'componentRefs']] as const) {
    const names = new Map<string, string[]>();
    for (const [key, object] of objects) {
      if (object.type !== kind) continue;
      const to = referencesOf(object)
        .filter((reference) => reference.field === field)
        .map(catalogKey)
        .filter((other) => objects.has(other));
      if (to.length > 0) names.set(key, to.sort((a, b) => position.get(a)! - position.get(b)!));
    }
    const loop = components([...names.keys()], names);
    for (const [from, to] of names) {
      for (const other of to) {
        if (walked.has(other) && loop.get(from) === loop.get(other)) {
          cycles.push({ kind, from: objects.get(from)!.id, to: objects.get(other)!.id });
        }
      }
    }
  }

  return {
    subject: { type, id, name: subject.name },
    objects: rows.map(({ key, object, distance }): ImpactObject => ({
      type: object.type,
      id: object.id,
      name: object.name,
      distance,
      through: inOrder(objectThrough.get(key)!).map(({ values, ...source }) => ({ ...source, fields: values })),
    })),
    elements,
    processes: processRows,
    maps,
    cycles,
    processesRead: processes.length - unreadable.length,
    unreadable,
    unresolvedCalls: tree.unresolved.length,
    ambiguousCalls,
  };
}
