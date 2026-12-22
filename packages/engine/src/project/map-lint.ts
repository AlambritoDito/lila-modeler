/**
 * The map lint (RM-02 § 8.2–8.3): the six warnings of a loaded map, and the three
 * of RM-07 § 9 on its kind and its object nodes. None stops a repository from
 * opening, a process from simulating or a save; every item stays in the file as written.
 *
 * What is drawn, each node's effective parent and each link's path come from `mapGeometry`, and
 * targets resolve through `resolveMapTarget` (#783): what the renderer does not draw is exactly
 * what is reported here. Cycles between maps come from `mapIndex`.
 */
import { messages, type Locale } from '../messages/index.js';
import { mapIndex } from './map-index.js';
import { mapGeometry, resolveMapTarget } from './map-geometry.js';
import { MAP_KINDS, MAP_OBJECT_TYPES } from './map-registry.js';
import { compareMaps, isFaultyMapItem, mapKindJson } from './maps.js';
import type { ProjectDocument } from './types.js';

export type MapWarningCode =
  | 'W-MAPA-TIPO'
  | 'W-MAPA-ELEMENTO'
  | 'W-MAPA-PROCESO-AUSENTE'
  | 'W-MAPA-SUBMAPA-AUSENTE'
  | 'W-MAPA-CICLO'
  | 'W-MAPA-OBJETO-TIPO'
  | 'W-MAPA-OBJETO-AUSENTE'
  | 'W-MAPA-PADRE'
  | 'W-MAPA-ENLACE';

export interface MapWarning {
  readonly code: MapWarningCode;
  /** The map holding the item. */
  readonly map: string;
  /** The node, for a warning on a node (absent for a faulty node without a string `id`). */
  readonly node?: string;
  /** The link, for a warning on a link (absent for a faulty link without a string `id`). */
  readonly link?: string;
  /** `W-MAPA-PROCESO-AUSENTE`, `W-MAPA-SUBMAPA-AUSENTE`, `W-MAPA-CICLO`, `W-MAPA-OBJETO-AUSENTE`: the id the target names. */
  readonly target?: string;
  /** `W-MAPA-OBJETO-TIPO`, `W-MAPA-OBJETO-AUSENTE`: the catalog type the target names. */
  readonly type?: string;
  /** `W-MAPA-PADRE`: the `parent` as written. */
  readonly parent?: string;
  readonly message: string;
}

/**
 * The map warnings of `document`, `[]` when it has no maps. Maps by id; inside a map, its kind,
 * its nodes in array order, then its links in array order; an item with several warnings gets them in the order
 * of the § 8.2 table. Linear in maps, nodes and links.
 */
export function lintMaps(document: ProjectDocument, options: { readonly locale?: Locale | undefined } = {}): MapWarning[] {
  if (document.maps === undefined || document.maps.length === 0) return [];
  const M = messages(options.locale ?? 'en').codes;
  const cycles = new Set(mapIndex(document).cycles.map(({ map, node }) => `${map}\n${node}`));
  const warnings: MapWarning[] = [];

  for (const map of [...document.maps].sort(compareMaps)) {
    const geometry = mapGeometry(map);
    const kind = mapKindJson(map);
    if (kind !== undefined && !(map.kind !== undefined && Object.hasOwn(MAP_KINDS, map.kind))) {
      // 64 characters, never half of a surrogate pair.
      warnings.push({ code: 'W-MAPA-TIPO', map: map.id, message: M['W-MAPA-TIPO'](map.id, [...kind.slice(0, 128)].slice(0, 64).join('')) });
    }
    map.nodes.forEach((item, index) => {
      if (isFaultyMapItem(item) || geometry.nodes.get(item.id) !== item) {
        const id = item.id;
        warnings.push({
          code: 'W-MAPA-ELEMENTO',
          map: map.id,
          ...(id !== undefined ? { node: id } : {}),
          message: M['W-MAPA-ELEMENTO/nodo'](map.id, id ?? `#${index + 1}`),
        });
        return;
      }
      const at = { map: map.id, node: item.id };
      if (item.kind === 'process' && item.target !== undefined) {
        const target = resolveMapTarget(document, item.target);
        if (!target.resolved && target.kind === 'process') {
          warnings.push({ code: 'W-MAPA-PROCESO-AUSENTE', ...at, target: target.id, message: M['W-MAPA-PROCESO-AUSENTE'](map.id, item.id, target.id) });
        } else if (!target.resolved) {
          warnings.push({ code: 'W-MAPA-SUBMAPA-AUSENTE', ...at, target: target.id, message: M['W-MAPA-SUBMAPA-AUSENTE'](map.id, item.id, target.id) });
        } else if (target.kind === 'map' && cycles.has(`${map.id}\n${item.id}`)) {
          warnings.push({ code: 'W-MAPA-CICLO', ...at, target: target.id, message: M['W-MAPA-CICLO'](map.id, item.id, target.id) });
        }
      }
      if (item.kind === 'object' && item.target !== undefined) {
        const target = resolveMapTarget(document, item.target);
        if (target.kind === 'object' && !Object.hasOwn(MAP_OBJECT_TYPES, target.type)) {
          warnings.push({ code: 'W-MAPA-OBJETO-TIPO', ...at, type: target.type, message: M['W-MAPA-OBJETO-TIPO'](map.id, item.id, target.type) });
        } else if (target.kind === 'object' && !target.resolved) {
          warnings.push({ code: 'W-MAPA-OBJETO-AUSENTE', ...at, type: target.type, target: target.id, message: M['W-MAPA-OBJETO-AUSENTE'](map.id, item.id, target.type, target.id) });
        }
      }
      if (item.parent !== undefined && !geometry.parents.has(item.id)) {
        warnings.push({ code: 'W-MAPA-PADRE', ...at, parent: item.parent, message: M['W-MAPA-PADRE'](map.id, item.id, item.parent) });
      }
    });

    const paths = new Map(geometry.links.map(({ link, path }) => [link, path] as const));
    map.links.forEach((item, index) => {
      const path = isFaultyMapItem(item) ? undefined : paths.get(item);
      if (path === undefined || isFaultyMapItem(item)) {
        const id = item.id;
        warnings.push({
          code: 'W-MAPA-ELEMENTO',
          map: map.id,
          ...(id !== undefined ? { link: id } : {}),
          message: M['W-MAPA-ELEMENTO/enlace'](map.id, id ?? `#${index + 1}`),
        });
      } else if ('notDrawn' in path) {
        warnings.push({ code: 'W-MAPA-ENLACE', map: map.id, link: item.id, message: M['W-MAPA-ENLACE'](map.id, item.id) });
      }
    });
  }
  return warnings;
}
