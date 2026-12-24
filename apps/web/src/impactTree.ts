/**
 * The tree of the impact report (#1016, RM-06 § 6.4): a drawing of its rows, never a second walk of
 * the references. Subject → objects → elements grouped by process → callers; an item with several
 * ways in is drawn under the nearest one and says how many others it has, and a step of a loop is a
 * leaf, cut. Pure and iterative; every id is looked up through a `Map`.
 */
import type { ImpactElement, ImpactMap, ImpactObject, ImpactReport } from '@lila-modeler/engine/project';

export interface ProcessName {
  readonly slug: string;
  readonly id?: string | undefined;
  readonly name: string;
}

export interface TreeNode {
  /** Unique in the tree, and the same for the same report. */
  readonly key: string;
  readonly kind: 'subject' | 'object' | 'process' | 'element' | 'map' | 'cycle';
  /** What it is called: the object, process or element; `''` for a nameless element or a map node. */
  readonly name: string;
  /** How many ways in it has besides the one it is drawn under. */
  more: number;
  readonly children: TreeNode[];
  readonly object?: ImpactObject | { readonly type: string; readonly id: string; readonly name: string };
  readonly slug?: string;
  readonly element?: ImpactElement;
  readonly map?: ImpactMap;
  /**
   * A cut step: it goes back to itself, to a node above it, or to one that is not on its branch, the
   * one it is under (`parent`, or the process `parentSlug` when that is nameless).
   */
  readonly cycle?: { readonly kind: 'itself' } | { readonly kind: 'above' } | { readonly kind: 'with'; readonly parent: string; readonly parentSlug?: string };
  /** A process drawn because it calls the one above: the names of those call activities. */
  readonly calls?: readonly string[];
}

const objectKey = (type: string, id: string): string => JSON.stringify(['object', type, id]);

export function impactTree(report: ImpactReport, processes: readonly ProcessName[]): TreeNode {
  const bySlug = new Map(processes.map((p) => [p.slug, p]));
  const nameOf = (slug: string): string => bySlug.get(slug)?.name || slug;
  const { subject } = report;
  const subjectSlug = subject.type === 'process' ? processes.find((p) => (p.id ?? p.slug) === subject.id)?.slug : undefined;

  const root: TreeNode = {
    key: 'subject', kind: 'subject', name: subject.name, more: 0, children: [],
    ...(subjectSlug === undefined ? { object: subject } : { slug: subjectSlug }),
  };
  /** By object key, the node of the subject or of each listed object. */
  const objects = new Map<string, TreeNode>(subjectSlug === undefined ? [[objectKey(subject.type, subject.id), root]] : []);
  // The rows come by distance and `through` in their order, so the parent is already drawn.
  for (const row of report.objects) {
    const from = row.through[0];
    const node: TreeNode = { key: objectKey(row.type, row.id), kind: 'object', name: row.name, more: row.through.length - 1, children: [], object: row };
    objects.set(node.key, node);
    (from === undefined ? root : objects.get(objectKey(from.type, from.id)) ?? root).children.push(node);
  }

  // The elements, under the object that leads to them, one heading per process.
  const headings = new Map<string, TreeNode>();
  /** By slug, the heading nearest to the subject, and the distance of its nearest element. */
  const primary = new Map<string, TreeNode>(subjectSlug === undefined ? [] : [[subjectSlug, root]]);
  const elementDistance = new Map<string, number>();
  for (const row of report.elements) {
    const from = row.through[0];
    const parent = (from === undefined ? undefined : objects.get(objectKey(from.type, from.id))) ?? root;
    const key = JSON.stringify(['process', parent.key, row.slug]);
    let heading = headings.get(key);
    if (heading === undefined) {
      heading = { key, kind: 'process', name: nameOf(row.slug), more: 0, children: [], slug: row.slug };
      headings.set(key, heading);
      parent.children.push(heading);
    }
    if (row.distance < (elementDistance.get(row.slug) ?? Infinity)) {
      elementDistance.set(row.slug, row.distance);
      primary.set(row.slug, heading);
    }
    heading.children.push({
      key: JSON.stringify(['element', row.slug, row.element]), kind: 'element', name: row.elementName,
      more: row.through.length - 1, children: [], slug: row.slug, element: row,
    });
  }

  // The callers, under the nearest process they call. Rows come by distance: the target is drawn.
  const distances = new Map(report.processes.map((p) => [p.slug, p.distance]));
  if (subjectSlug !== undefined) distances.set(subjectSlug, 0);
  /** `called slug → caller slug`, for the steps drawn as such. */
  const drawn = new Set<string>();
  for (const row of report.processes) {
    // A process that calls itself is a loop, not a way in.
    const calls = row.calls.filter((call) => call.target !== row.slug);
    let target: string | undefined;
    for (const call of calls) {
      if (target === undefined || distances.get(call.target)! < distances.get(target)!) target = call.target;
    }
    const byElements = elementDistance.get(row.slug) ?? Infinity;
    const under = target === undefined ? undefined : primary.get(target);
    const heading = primary.get(row.slug);
    if (under === undefined || byElements <= distances.get(target!)! + 1) {
      if (heading !== undefined) heading.more = calls.length;
      continue;
    }
    const node: TreeNode = {
      key: JSON.stringify(['caller', row.slug]), kind: 'process', name: row.name || row.slug,
      more: calls.length - (heading === undefined ? 1 : 0), children: [], slug: row.slug,
      calls: calls.filter((call) => call.target === target).map((call) => call.elementName || call.element),
    };
    under.children.push(node);
    drawn.add(JSON.stringify([target, row.slug]));
    if (heading === undefined) primary.set(row.slug, node);
  }

  // The steps of a loop that the drawing does not already make: a leaf under what they reach, cut.
  const above = new Map<TreeNode, TreeNode>();
  for (const pending = [root]; pending.length > 0;) {
    const node = pending.pop()!;
    for (const child of node.children) {
      above.set(child, node);
      pending.push(child);
    }
  }
  /** What a step cut under `under` goes back to: `same` tells the node of what the leaf shows. */
  const back = (under: TreeNode, same: (node: TreeNode) => boolean): NonNullable<TreeNode['cycle']> => {
    if (same(under)) return { kind: 'itself' };
    for (let node = above.get(under); node !== undefined; node = above.get(node)) if (same(node)) return { kind: 'above' };
    return { kind: 'with', parent: under.name, ...(under.slug === undefined ? {} : { parentSlug: under.slug }) };
  };
  for (const cycle of report.cycles) {
    if (cycle.kind === 'call') {
      const step = JSON.stringify([cycle.to, cycle.from]);
      if (drawn.has(step)) continue;
      drawn.add(step);
      const under = primary.get(cycle.to);
      under?.children.push({
        key: JSON.stringify(['cycle', cycle.to, cycle.from]), kind: 'cycle', name: nameOf(cycle.from), more: 0, children: [], slug: cycle.from,
        cycle: back(under, (node) => (node.kind === 'process' || node.kind === 'subject') && node.slug === cycle.from),
      });
      continue;
    }
    const to = objects.get(objectKey(cycle.kind, cycle.to));
    const from = objects.get(objectKey(cycle.kind, cycle.from));
    if (to === undefined || from === undefined || to.children.includes(from)) continue;
    to.children.push({
      key: JSON.stringify(['cycle', to.key, from.key]), kind: 'cycle', name: from.name, more: 0, children: [],
      object: { type: cycle.kind, id: cycle.from, name: from.name },
      cycle: back(to, (node) => node === from),
    });
  }

  // The map nodes, under the object or the process they show.
  for (const row of report.maps) {
    const parent = row.object === undefined ? primary.get(row.process!) : objects.get(objectKey(row.object.type, row.object.id));
    (parent ?? root).children.push({
      key: JSON.stringify(['map', row.map, row.node]), kind: 'map', name: row.nodeName, more: 0, children: [], map: row,
    });
  }
  return root;
}

export interface TreeRow {
  readonly node: TreeNode;
  readonly level: number;
  /** Its place among its siblings, from 1, and how many they are. */
  readonly position: number;
  readonly siblings: number;
  /** The row of its parent; -1 for the root. */
  readonly parent: number;
}

/** The rows on view, top to bottom: every node whose ancestors are not in `collapsed`. */
export function treeRows(root: TreeNode, collapsed: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const pending: TreeRow[] = [{ node: root, level: 1, position: 1, siblings: 1, parent: -1 }];
  while (pending.length > 0) {
    const row = pending.pop()!;
    const at = rows.push(row) - 1;
    const { children, key } = row.node;
    if (collapsed.has(key)) continue;
    for (let i = children.length - 1; i >= 0; i--) {
      pending.push({ node: children[i]!, level: row.level + 1, position: i + 1, siblings: children.length, parent: at });
    }
  }
  return rows;
}
