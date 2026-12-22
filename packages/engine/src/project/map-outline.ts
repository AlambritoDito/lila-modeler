/**
 * `mapOutline` (RM-02 § 11): the text alternative of a map, a nested list in reading order. Built
 * on `map-geometry.ts`, so it lists what `renderMapSvg` draws, under the same effective parents.
 */
import type { Locale } from '../messages/index.js';
import { printedName } from './insights-persons.js';
import { mapGeometry, mapOf } from './map-geometry.js';
import type { MapNode } from './maps.js';
import type { ProjectDocument } from './types.js';

export type MapCategory = 'management' | 'core' | 'support';

export type MapOutlineNode =
  | { readonly kind: 'group'; readonly id: string; readonly name: string; readonly category?: MapCategory; readonly children: readonly MapOutlineNode[] }
  /** Without `target`, a placeholder. */
  | { readonly kind: 'process'; readonly id: string; readonly name: string; readonly target?: { readonly kind: 'process' | 'map'; readonly id: string; readonly resolved: boolean } }
  /**
   * A node that stands for a catalog object (RM-07 § 13). Without `target`, a placeholder. A person's
   * id in an unresolved target reads as left out, in `name` and `target.id` (§ 19).
   */
  | { readonly kind: 'object'; readonly id: string; readonly name: string; readonly target?: { readonly type: string; readonly id: string; readonly resolved: boolean } }
  | { readonly kind: 'label'; readonly id: string; readonly text: string };

/** A link, shown as "from → to (name)"; each end with the name that node shows. */
export interface MapOutlineLink {
  readonly id: string;
  readonly from: { readonly id: string; readonly name: string };
  readonly to: { readonly id: string; readonly name: string };
  readonly name?: string;
}

export type MapOutlineItem = MapOutlineNode | MapOutlineLink;

const CATEGORIES: readonly string[] = ['management', 'core', 'support'];

/**
 * The map `mapId` of `document` as a list: the top-level nodes in reading order (top to bottom by
 * `y`, then left to right by `x`, ties by array order), each group with its children in the same
 * order, then the links in array order. A link is listed unless one of its ends is not a node it
 * may join (§ 2.4); one the path rule leaves undrawn (two overlapping boxes) is still listed.
 * Sub-maps are not expanded. `locale` (default `en`) is the language of the words of an object
 * node. Throws `MapError` `LILA-NO-MAP` as `renderMapSvg` does.
 */
export function mapOutline(document: ProjectDocument, mapId: string, options: { readonly locale?: Locale } = {}): MapOutlineItem[] {
  const shownName = printedName(document, options.locale);
  const geometry = mapGeometry(mapOf(document, mapId));
  const arrayIndex = new Map<string, number>();
  [...geometry.nodes.values()].forEach((node, i) => arrayIndex.set(node.id, i));
  const byReading = (a: MapNode, b: MapNode): number => a.y - b.y || a.x - b.x || arrayIndex.get(a.id)! - arrayIndex.get(b.id)!;

  const children = new Map<string, MapNode[]>();
  const roots: MapNode[] = [];
  for (const node of geometry.nodes.values()) {
    const parent = geometry.parents.get(node.id);
    if (parent === undefined) roots.push(node);
    else if (children.has(parent)) children.get(parent)!.push(node);
    else children.set(parent, [node]);
  }

  // Reverse paint order puts every child before its parent: no recursion, however deep the groups.
  const items = new Map<string, MapOutlineNode>();
  for (const node of [...geometry.paintOrder].reverse()) {
    if (node.kind === 'label') {
      items.set(node.id, { kind: 'label', id: node.id, text: node.name ?? '' });
      continue;
    }
    const shown = shownName(node);
    const target = shown.target;
    if (node.kind === 'object') {
      items.set(node.id, { kind: 'object', id: node.id, name: shown.name, ...(target?.kind === 'object' ? { target: { type: target.type, id: target.id, resolved: target.resolved } } : {}) });
      continue;
    }
    if (node.kind === 'process') {
      items.set(node.id, { kind: 'process', id: node.id, name: shown.name, ...(target && target.kind !== 'object' ? { target: { kind: target.kind, id: target.id, resolved: target.resolved } } : {}) });
      continue;
    }
    const inside = (children.get(node.id) ?? []).sort(byReading).map((child) => items.get(child.id)!);
    const category = node.category !== undefined && CATEGORIES.includes(node.category) ? { category: node.category as MapCategory } : {};
    items.set(node.id, { kind: 'group', id: node.id, name: shown.name, ...category, children: inside });
  }

  const out: MapOutlineItem[] = roots.sort(byReading).map((node) => items.get(node.id)!);
  for (const { link, path } of geometry.links) {
    if ('notDrawn' in path && path.notDrawn === 'end') continue;
    const end = (id: string): { id: string; name: string } => ({ id, name: shownName(geometry.nodes.get(id)!).name });
    out.push({ id: link.id, from: end(link.from), to: end(link.to), ...(link.name !== undefined ? { name: link.name } : {}) });
  }
  return out;
}
