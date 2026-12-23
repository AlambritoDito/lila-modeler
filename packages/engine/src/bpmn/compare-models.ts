/**
 * Two diagrams of a process, element by element (RM-09, `docs/VERSIONS.md` §§ 6.1-6.4 and the model
 * half of § 6.6): a pure function of the two texts. `model-items.ts` reads each side.
 */
import { byField, modelItems, type Drawing, type Entry, type Json, type ModelItem, type ModelItems, type UnreadableReason } from './model-items.js';

export type { Json };

/** One `(field, path)` that the two sides do not have alike (§ 6.3). */
export interface Difference {
  field: string;
  path?: string;
  before?: Json;
  after?: Json;
}

export interface ItemChange {
  id: string;
  change: 'added' | 'removed' | 'changed' | 'visual';
  type: string;
  name?: string;
  parent?: string;
  fields: Difference[];
  /** The aspects of § 6.4 that differ, in the order of its table. */
  visual: string[];
}

export type Side = 'before' | 'after';

export type ModelComparison =
  | { unreadable: { side: Side; reason: UnreadableReason }[] }
  | {
      /** The sides read with losses, with the reader's messages. */
      incomplete?: { side: Side; lost: string[] }[];
      /** The differences on `bpmn:definitions`. */
      file: Difference[];
      totals: Record<ItemChange['change'], number>;
      /** `added`, `removed`, `changed`, `visual`; in each, the order of *after*, of *before* for the removed. */
      items: ItemChange[];
    };

type Read = Extract<ModelItems, { items: unknown }>;

/** By field and path. Each is one value: two are equal when their JSON texts are (§ 6.3). */
function differences(before: readonly Entry[], after: readonly Entry[]): Difference[] {
  const key = (entry: Entry): string => `${entry.field} ${entry.path ?? ''}`;
  const left = new Map(before.map((entry) => [key(entry), entry]));
  const found: [Entry, Difference][] = [];
  const add = (of: Entry, sides: Pick<Difference, 'before' | 'after'>): void => {
    found.push([of, { field: of.field, ...(of.path === undefined ? {} : { path: of.path }), ...sides }]);
  };
  for (const entry of after) {
    const was = left.get(key(entry));
    left.delete(key(entry));
    if (was === undefined) add(entry, { after: entry.value });
    else if (JSON.stringify(was.value) !== JSON.stringify(entry.value)) add(entry, { before: was.value, after: entry.value });
  }
  for (const entry of left.values()) add(entry, { before: entry.value });
  return found.sort(([a], [b]) => byField(a, b)).map(([, difference]) => difference);
}

/**
 * The `order` entries of each side: for every owner whose list is in another order, over the ids
 * that both sides have under it (§ 6.3, "Order").
 */
function orderEntries(before: Read, after: Read): { items: Map<string, [Entry[], Entry[]]>; file: [Entry[], Entry[]] } {
  const items = new Map<string, [Entry[], Entry[]]>();
  const file: [Entry[], Entry[]] = [[], []];
  const compare = (path: string, was: readonly string[], is: readonly string[], into: () => [Entry[], Entry[]]): void => {
    const inWas = new Set(was);
    const inIs = new Set(is);
    const sides = [was.filter((id) => inIs.has(id)), is.filter((id) => inWas.has(id))] as const;
    if (sides[0].every((id, index) => id === sides[1][index])) return;
    into().forEach((entries, side) => entries.push({ field: 'order', path, value: sides[side]! }));
  };
  for (const path of ['boundaryEvents', 'outgoing', 'startEvents'] as const) {
    for (const [owner, was] of before.orders[path]) {
      const is = after.orders[path].get(owner);
      if (is === undefined) continue;
      compare(path, was, is, () => {
        let entries = items.get(owner);
        if (entries === undefined) items.set(owner, (entries = [[], []]));
        return entries;
      });
    }
  }
  compare('processes', before.orders.processes, after.orders.processes, () => file);
  return { items, file };
}

/** The aspects of § 6.4, the shapes and edges of an item paired by position. */
function visualOf(before: readonly Drawing[], after: readonly Drawing[]): string[] {
  const differ = (aspect: keyof Drawing): boolean =>
    before.some((drawing, index) => index < after.length && drawing[aspect] !== after[index]![aspect]);
  return [
    ...(before.length === after.length ? [] : ['drawn']),
    ...(['position', 'size', 'route', 'label', 'appearance'] as const).filter(differ),
  ];
}

function compareItems(before: Read, after: Read, order: ReadonlyMap<string, [Entry[], Entry[]]>): ItemChange[] {
  const left = new Map(before.items.map((item) => [item.id, item]));
  const right = new Set(after.items.map((item) => item.id));
  const groups: Record<ItemChange['change'], ItemChange[]> = { added: [], removed: [], changed: [], visual: [] };
  const add = (item: ModelItem, change: ItemChange['change'], fields: Difference[] = [], visual: string[] = []): void => {
    const { id, type, name, parent } = item;
    groups[change].push({ id, change, type, ...(name === undefined ? {} : { name }), ...(parent === undefined ? {} : { parent }), fields, visual });
  };

  for (const item of after.items) {
    const was = left.get(item.id);
    if (was === undefined) {
      add(item, 'added');
      continue;
    }
    const [ofBefore, ofAfter] = order.get(item.id) ?? [[], []];
    const fields = differences([...was.entries, ...ofBefore], [...item.entries, ...ofAfter]);
    const visual = visualOf(before.drawings.get(item.id) ?? [], after.drawings.get(item.id) ?? []);
    if (fields.length > 0) add(item, 'changed', fields, visual);
    else if (visual.length > 0) add(item, 'visual', fields, visual);
  }
  for (const item of before.items) if (!right.has(item.id)) add(item, 'removed');
  return [...groups.added, ...groups.removed, ...groups.changed, ...groups.visual];
}

/**
 * What changed from `before` to `after`, both BPMN texts of the same process. A side that cannot be
 * read gives `unreadable` and no lists.
 */
export async function compareModels(before: string, after: string): Promise<ModelComparison> {
  const sides = [
    ['before', await modelItems(before)],
    ['after', await modelItems(after)],
  ] as const;
  const [[, was], [, is]] = sides;
  if ('reason' in was || 'reason' in is) {
    return { unreadable: sides.flatMap(([side, read]) => ('reason' in read ? [{ side, reason: read.reason }] : [])) };
  }

  const incomplete = sides.flatMap(([side, read]) => ('lost' in read && read.lost.length > 0 ? [{ side, lost: [...read.lost] }] : []));
  const order = orderEntries(was, is);
  const items = compareItems(was, is, order.items);
  const totals = { added: 0, removed: 0, changed: 0, visual: 0 };
  for (const item of items) totals[item.change]++;
  const [ofBefore, ofAfter] = order.file;
  return {
    ...(incomplete.length > 0 ? { incomplete } : {}),
    file: differences([...was.file, ...ofBefore], [...is.file, ...ofAfter]),
    totals,
    items,
  };
}
