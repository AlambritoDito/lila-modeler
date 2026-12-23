/**
 * The relations between the nodes of one map (RM-07 § 4, `docs/MAP_KINDS.md`): facts of the catalog
 * and of the processes that no map stores, derived from the rows of `MAP_RELATIONS`. Pure. The
 * picture, the text alternative, the CLI, the MCP server and the canvas use this list and no other.
 *
 * At most `MAP_RELATION_LIMIT` relations are produced and the rest are counted from the number of
 * nodes of each thing, never enumerated (§ 4.5): one process and one system on 1,000 nodes each
 * make 1,000,000. Everything read from a file is looked up in `Map`s or as an own key (#762).
 */
import { linkPath, mapGeometry, mapOf, resolveMapTarget } from './map-geometry.js';
import { MAP_RELATIONS, type MapRelationFact, type MapRelationRow } from './map-registry.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, referencesOf, type UsageIndex } from './usage.js';

/** The most relations of one map, the bound RM-02 § 2.1 puts on links (RM-07 § 4.5). */
export const MAP_RELATION_LIMIT = 4000;
/** The labels one relation lists, and the characters of each (§ 4.3, rule 2). */
const LABELS = 5;
const LABEL_LENGTH = 64;

/** One relation: a row of the registry, a `from` node and a `to` node (§ 4.3, rule 1). */
export interface MapRelation {
  readonly relation: string;
  readonly from: string;
  readonly to: string;
  /** `false` when the boxes overlap or contain each other, so there is no line (rule 5). */
  readonly drawn: boolean;
  /** The first 5 distinct labels, each cut to 64 characters; absent when there is none. */
  readonly labels?: readonly string[];
  /** The number of the other distinct labels; absent when there is none. */
  readonly moreLabels?: number;
}

/** A process that uses an object: its relations as `ProcessUse` has them, in the order of the registry. */
export interface MapRelationProcess {
  readonly slug: string;
  readonly relations: readonly string[];
}

export interface MapRelations {
  /** By row, then place of the `from` node, then of the `to` node, in `nodes` (§ 4.3, rule 7). */
  readonly relations: readonly MapRelation[];
  /**
   * By `<type>/<id>`, for each object of the map a process can be related to: every such process of
   * the repository, on the map or not, in project order; `[]` when there is none (§ 4.4).
   */
  readonly processes: ReadonlyMap<string, readonly MapRelationProcess[]>;
  /** Some process could not be read, so `relations` and `processes` are a minimum. */
  readonly partial: boolean;
  /** The exact number of relations over the limit. */
  readonly notListed: number;
}

export interface MapRelationsOptions {
  /** The rows, `MAP_RELATIONS` by default. */
  readonly rows?: Readonly<Record<string, MapRelationRow>>;
}

/** A process or an object of the map, with the places in `nodes` of the nodes that stand for it. */
interface Thing {
  readonly type: string;
  readonly places: number[];
}

/** What one row says of a `from` thing: its `to` things, each with the distinct labels if there are any. */
type Facts = Map<Thing, Set<string> | undefined>;

/**
 * The relations of the map `mapId` of `document` (§ 4). `usage` is the index the caller already has;
 * this never builds one (§ 20). A use in a process that `document` does not have is ignored. Throws
 * `MapError` `LILA-NO-MAP` when no loaded map has that id.
 */
export function mapRelations(
  document: ProjectDocument,
  mapId: string,
  usage: Pick<UsageIndex, 'uses' | 'unreadable'>,
  options: MapRelationsOptions = {},
): MapRelations {
  const rows = Object.entries(options.rows ?? MAP_RELATIONS);
  const nodes = [...mapGeometry(mapOf(document, mapId)).nodes.values()];

  // By `process/<id>` or `<type>/<id>`. A label, a group, a placeholder and a broken node are no thing.
  const things = new Map<string, Thing>();
  const thingAt = nodes.map((node, place) => {
    if ((node.kind !== 'process' && node.kind !== 'object') || node.target === undefined) return undefined;
    const target = resolveMapTarget(document, node.target);
    if (!target.resolved || target.kind !== node.kind) return undefined;
    const type = target.kind === 'object' ? target.type : 'process';
    const key = catalogKey({ type, id: target.id });
    let thing = things.get(key);
    if (thing === undefined) things.set(key, (thing = { type, places: [] }));
    thing.places.push(place);
    return thing;
  });

  // By slug: the index of the app has no process id in a use.
  const slugs = new Map<string, { readonly order: number; readonly thing: Thing | undefined }>();
  processesOf(document).forEach(({ slug, id }, order) => {
    slugs.set(slug, { order, thing: id === undefined ? undefined : things.get(catalogKey({ type: 'process', id })) });
  });
  const processes = processesByObject(usage.uses, things, slugs, rows);
  const relations: MapRelation[] = [];
  let total = 0;
  for (const [relation, row] of rows) {
    const facts = 'usage' in row.source ? usageFacts(row, row.source.usage, things, slugs, processes) : fieldFacts(document, row, row.source.field, things);
    if (!row.self) for (const [thing, others] of facts) others.delete(thing);
    for (const [from, others] of facts) {
      // A thing related to itself: from each of its nodes to that node only (§ 4.3, rule 4).
      for (const to of others.keys()) total += from.places.length * (to === from ? 1 : to.places.length);
    }
    // The `to` places of each `from` thing, sorted once and only while the list has room.
    const ordered = new Map<Thing, number[]>();
    for (let place = 0; place < nodes.length && relations.length < MAP_RELATION_LIMIT; place++) {
      const from = thingAt[place];
      const others = from && facts.get(from);
      if (from === undefined || others === undefined) continue;
      let places = ordered.get(from);
      if (places === undefined) ordered.set(from, (places = [...others.keys()].flatMap((to) => to.places).sort((a, b) => a - b)));
      for (const at of places) {
        const to = thingAt[at]!;
        if (to === from && at !== place) continue;
        if (relations.length === MAP_RELATION_LIMIT) break;
        relations.push({
          relation,
          from: nodes[place]!.id,
          to: nodes[at]!.id,
          drawn: at === place || 'points' in linkPath(nodes[place]!, nodes[at]!, []),
          ...labelled(others.get(to)),
        });
      }
    }
  }
  return { relations, processes, partial: (usage.unreadable?.length ?? 0) > 0, notListed: total - relations.length };
}

/**
 * The number of processes that use an object of the map (§ 4.4): those with a relation of the row
 * `uses`. `undefined` when the result says nothing of it: no such object on the map, or a type
 * that is no end of that row.
 */
export function mapUsedBy(result: MapRelations, type: string, id: string): number | undefined {
  return processCount(result, 'uses', type, id);
}

/**
 * The same for the processes that make it, those with a relation of the row `makes` (RM-08 § 8):
 * only a product and a data entity have the number.
 */
export function mapMadeBy(result: MapRelations, type: string, id: string): number | undefined {
  return processCount(result, 'makes', type, id);
}

/** The processes of the object with a token of `row`, a row of the registry that reads the usage index. */
function processCount(result: MapRelations, row: 'uses' | 'makes', type: string, id: string): number | undefined {
  const { source } = MAP_RELATIONS[row]!;
  const list = result.processes.get(catalogKey({ type, id }));
  if (list === undefined || !('usage' in source) || !Object.hasOwn(source.usage, type)) return undefined;
  const counted = source.usage[type]!;
  return list.filter((process) => process.relations.some((token) => counted.includes(token))).length;
}

/** `labels` and `moreLabels` of a relation (§ 4.3, rule 2). The cut never splits a surrogate pair. */
function labelled(labels: ReadonlySet<string> | undefined): Pick<MapRelation, 'labels' | 'moreLabels'> {
  if (labels === undefined) return {};
  const shown = [...labels].slice(0, LABELS).map((label) => [...label.slice(0, 2 * LABEL_LENGTH)].slice(0, LABEL_LENGTH).join(''));
  return { labels: shown, ...(labels.size > LABELS ? { moreLabels: labels.size - LABELS } : {}) };
}

/** The processes of the document by slug: their place in it, and what stands for them on the map. */
type Slugs = ReadonlyMap<string, { readonly order: number; readonly thing: Thing | undefined }>;

/** `MapRelations.processes`. */
function processesByObject(
  uses: UsageIndex['uses'],
  things: ReadonlyMap<string, Thing>,
  slugs: Slugs,
  rows: readonly (readonly [string, MapRelationRow])[],
): Map<string, MapRelationProcess[]> {
  const tokens = new Map<string, Set<string>>();
  for (const [, { source }] of rows) {
    if (!('usage' in source)) continue;
    for (const [type, counted] of Object.entries(source.usage)) tokens.set(type, new Set([...(tokens.get(type) ?? []), ...counted]));
  }
  const processes = new Map<string, MapRelationProcess[]>();
  for (const [key, { type }] of things) {
    const counted = tokens.get(type);
    if (counted === undefined) continue;
    const found = new Map<string, string[]>();
    for (const use of Object.hasOwn(uses, key) ? uses[key]! : []) {
      if (!('slug' in use) || !counted.has(use.relation) || !slugs.has(use.slug)) continue;
      const list = found.get(use.slug);
      if (list === undefined) found.set(use.slug, [use.relation]);
      else if (!list.includes(use.relation)) list.push(use.relation);
    }
    const list = [...found].map(([slug, held]) => ({ slug, relations: held.length === 1 ? held : [...counted].filter((token) => held.includes(token)) }));
    processes.set(key, list.sort((a, b) => slugs.get(a.slug)!.order - slugs.get(b.slug)!.order));
  }
  return processes;
}

/** The facts of a row that reads the usage index: from each process of the map to the objects of the map it uses. */
function usageFacts(
  row: MapRelationRow,
  usage: Readonly<Record<string, readonly string[]>>,
  things: ReadonlyMap<string, Thing>,
  slugs: Slugs,
  processes: ReadonlyMap<string, readonly MapRelationProcess[]>,
): Map<Thing, Facts> {
  const facts = new Map<Thing, Facts>();
  for (const [key, list] of processes) {
    const to = things.get(key)!;
    if (!row.to.includes(to.type) || !Object.hasOwn(usage, to.type)) continue;
    const counted = usage[to.type]!;
    for (const { slug, relations } of list) {
      const from = slugs.get(slug)!.thing;
      if (from !== undefined && relations.some((token) => counted.includes(token))) addFact(facts, from, to);
    }
  }
  return facts;
}

/** The facts of a row that reads a field: from each object of the map to the objects of the map the field names. */
function fieldFacts(
  document: ProjectDocument,
  row: MapRelationRow,
  fields: Extract<MapRelationRow['source'], { field: unknown }>['field'],
  things: ReadonlyMap<string, Thing>,
): Map<Thing, Facts> {
  const facts = new Map<Thing, Facts>();
  for (const object of document.catalog ?? []) {
    const from = things.get(catalogKey(object));
    if (from === undefined || !row.from.includes(from.type) || !Object.hasOwn(fields, from.type)) continue;
    const field = fields[from.type]!;
    const held: readonly MapRelationFact[] = typeof field === 'function' ? field(object) : referencesOf(object).filter((r) => r.field === field);
    for (const { type, id, label } of held) {
      const to = row.to.includes(type) ? things.get(catalogKey({ type, id })) : undefined;
      if (to !== undefined) addFact(facts, from, to, label);
    }
  }
  return facts;
}

function addFact(facts: Map<Thing, Facts>, from: Thing, to: Thing, label?: string): void {
  let others = facts.get(from);
  if (others === undefined) facts.set(from, (others = new Map()));
  let labels = others.get(to);
  if (label !== undefined && label !== '') (labels ??= new Set()).add(label);
  others.set(to, labels);
}
