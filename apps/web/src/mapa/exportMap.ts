/**
 * Canvas → map JSON (#794, RM-02 § 2.2, § 2.5, § 8.2): the map as the canvas has it, written over
 * the map that was read. The geometry comes from the canvas — each node's rectangle and each link's
 * inner waypoints; the items come from the canvas's model of the arrays (#808, `reconciliar`
 * below: new items appended, deleted ones gone, names and parents as edited, front/back among
 * siblings); everything else is the read map's: the map's own fields, every member of a node or
 * link the canvas does not draw, the unknown fields in their order, and the faulty items in their
 * array positions (a writer never reorders the arrays on its own, § 2.2).
 *
 * Every coordinate is rounded with `Math.round`, on the nodes the edit did not move too (the first
 * edit of a map with fractions rewrites it whole, § 2.2); a size that would round to 0 becomes 1.
 * A node or waypoint whose rounded values are its own stays the same object. `revision` is the read
 * map's: the save gives a changed map `revision + 1` once (`App.tsx`, `mapasAlGuardar`).
 *
 * Pure and independent of diagram-js, so it is tested on its own; `MapCanvas.tsx` collects the
 * geometry from the canvas (`geometriaDelLienzo`).
 */
import { isFaultyMapItem, mapGeometry, type MapDocument, type MapFaultyItem, type MapLink, type MapNode, type MapPoint, type MapWaypoint } from '@lila-modeler/engine/project';
import type { Rectangulo } from './importMap';

/** The items of a map in array order, faulty ones in place. */
export interface ItemsDelMapa {
  readonly nodes: readonly (MapNode | MapFaultyItem)[];
  readonly links: readonly (MapLink | MapFaultyItem)[];
}

/**
 * The geometry on the canvas, by map id: each drawn node's rectangle and each connection's inner
 * waypoints; with #808, the items as the canvas's model holds them (absent: the read map's).
 */
export interface GeometriaDelLienzo extends Partial<ItemsDelMapa> {
  readonly rectangulos: ReadonlyMap<string, Rectangulo>;
  readonly interiores: ReadonlyMap<string, readonly MapPoint[]>;
}

const redondo = (v: number): number => Math.round(v);
const tamano = (v: number): number => Math.max(1, Math.round(v));

function nodoExportado(nodo: MapNode, r: Rectangulo): MapNode {
  const x = redondo(r.x);
  const y = redondo(r.y);
  const width = tamano(r.width);
  const height = tamano(r.height);
  return x === nodo.x && y === nodo.y && width === nodo.width && height === nodo.height ? nodo : { ...nodo, x, y, width, height };
}

/** `puntos` as stored waypoints, rounded; a stored waypoint at the same index keeps its unknown fields (and its object when equal). */
function waypointsExportados(antes: readonly MapWaypoint[] | undefined, puntos: readonly MapPoint[]): MapWaypoint[] {
  return puntos.map((p, i) => {
    const previo = antes?.[i];
    const x = redondo(p.x);
    const y = redondo(p.y);
    if (previo === undefined) return { x, y };
    return previo.x === x && previo.y === y ? previo : { ...previo, x, y };
  });
}

function enlaceExportado(enlace: MapLink, interiores: readonly MapPoint[] | undefined): MapLink {
  const puntos = interiores ?? enlace.waypoints ?? [];
  // No `waypoints` read and none now: the member stays absent.
  if (enlace.waypoints === undefined && puntos.length === 0) return enlace;
  const waypoints = waypointsExportados(enlace.waypoints, puntos);
  const igual = enlace.waypoints !== undefined && waypoints.length === enlace.waypoints.length && waypoints.every((w, i) => w === enlace.waypoints![i]);
  return igual ? enlace : { ...enlace, waypoints };
}

/** `base` with the canvas's geometry, rounded (see the module comment). Linear in nodes, links and waypoints. */
export function exportMap(base: MapDocument, lienzo: GeometriaDelLienzo): MapDocument {
  // The drawn node of an id is the first item of that id that is not faulty (`mapGeometry`).
  const vistos = new Set<string>();
  const nodes = (lienzo.nodes ?? base.nodes).map((item) => {
    if (isFaultyMapItem(item)) return item;
    const r = vistos.has(item.id) ? undefined : lienzo.rectangulos.get(item.id);
    vistos.add(item.id);
    return nodoExportado(item, r ?? item);
  });
  vistos.clear();
  const links = (lienzo.links ?? base.links).map((item) => {
    if (isFaultyMapItem(item)) return item;
    const interiores = vistos.has(item.id) ? undefined : lienzo.interiores.get(item.id);
    vistos.add(item.id);
    return enlaceExportado(item, interiores);
  });
  return { ...base, nodes, links };
}

/** What the canvas holds beyond geometry (#808): each drawn node with the group it is drawn in, each connection. */
export interface ElementosDelLienzo {
  /** By map id, in the canvas's order (a node created by the last command comes last): its `nodo` and its canvas parent's id (absent: a root). */
  readonly nodos: ReadonlyMap<string, { readonly nodo: MapNode; readonly padre: string | undefined }>;
  /** By map id: each connection's `enlace`. */
  readonly enlaces: ReadonlyMap<string, MapLink>;
}

/** `nodo` with `parent` set to `padre`, or without `parent`; the same object when it already is. */
export function conPadre(nodo: MapNode, padre: string | undefined): MapNode {
  if (nodo.parent === padre && (padre !== undefined || !Object.hasOwn(nodo, 'parent'))) return nodo;
  const { parent: _anterior, ...resto } = nodo;
  return padre === undefined ? resto : { ...resto, parent: padre };
}

/**
 * The items after a command (#808, RM-02 § 2.2, § 8.2), from the items before it and what the canvas
 * now holds — the same arrays when nothing changed. Faulty items stay where they are and as they are.
 *
 * - A drawn node takes its canvas `nodo` (its name and other fields as edited). Its `parent` changes
 *   only when the group it is drawn in is no longer its effective parent: then it is that group, or
 *   none at the root; it keeps its array position. A node whose `parent` is ignored (§ 8.2) and
 *   that stayed where it was drawn keeps it as written.
 * - A node gone from the canvas is deleted. A node whose `parent` named a deleted node loses it (its
 *   effective children were moved to the deleted node's own parent on the canvas first, and come
 *   out of the rule above). When a node on a parent cycle is deleted or re-parented, the other
 *   nodes of that cycle lose their (ignored) `parent`, so none of them becomes nested by it.
 * - A new node or connection is appended, in the canvas's order.
 * - A link that had a connection and lost it is deleted; a link drawn by no connection (an end that
 *   is a label, a missing id…) is kept unless an end it names was deleted: § 8.2, "a deleted node
 *   takes its links with it".
 *
 * Linear in nodes and links (plus a walk around each parent cycle touched).
 */
export function reconciliar(antes: ItemsDelMapa, lienzo: ElementosDelLienzo): ItemsDelMapa {
  const previa = mapGeometry(antes as MapDocument);
  const escritos = new Map<string, string | undefined>();
  for (const [id, nodo] of previa.nodes) escritos.set(id, nodo.parent);
  const borrados = new Set<string>();
  const movidos: string[] = [];
  const vistos = new Set<string>();
  let nodes: (MapNode | MapFaultyItem)[] = [];
  for (const item of antes.nodes) {
    if (isFaultyMapItem(item) || vistos.has(item.id)) { nodes.push(item); continue; }
    vistos.add(item.id);
    const en = lienzo.nodos.get(item.id);
    if (en === undefined) { borrados.add(item.id); continue; }
    if (en.padre === previa.parents.get(item.id)) nodes.push(en.nodo);
    else { nodes.push(conPadre(en.nodo, en.padre)); movidos.push(item.id); }
  }
  for (const [id, en] of lienzo.nodos) if (!vistos.has(id)) nodes.push(conPadre(en.nodo, en.padre));

  // Parent cycles touched (§ 8.2: every node on one is drawn as a root with its parent ignored).
  const enCiclo = (id: string): boolean => {
    const p = escritos.get(id);
    return p !== undefined && p !== id && previa.nodes.get(p)?.kind === 'group' && !previa.parents.has(id);
  };
  const sueltos = new Set<string>();
  for (const id of [...borrados, ...movidos]) {
    if (!enCiclo(id)) continue;
    let paso = escritos.get(id);
    for (let n = 0; paso !== undefined && paso !== id && n <= escritos.size; n++) { sueltos.add(paso); paso = escritos.get(paso); }
  }
  if (borrados.size > 0 || sueltos.size > 0) {
    const movido = new Set(movidos);
    nodes = nodes.map((item) => (isFaultyMapItem(item) || movido.has(item.id) || item.parent === undefined
      || (!sueltos.has(item.id) && !borrados.has(item.parent)) ? item : conPadre(item, undefined)));
  }

  const conConexion = new Set<MapLink>();
  for (const { link, path } of previa.links) if (!('notDrawn' in path && path.notDrawn === 'end')) conConexion.add(link);
  vistos.clear();
  const links: (MapLink | MapFaultyItem)[] = [];
  for (const item of antes.links) {
    if (isFaultyMapItem(item) || vistos.has(item.id)) { links.push(item); continue; }
    vistos.add(item.id);
    const en = lienzo.enlaces.get(item.id);
    if (en !== undefined) links.push(en);
    else if (!conConexion.has(item) && !borrados.has(item.from) && !borrados.has(item.to)) links.push(item);
  }
  for (const [id, en] of lienzo.enlaces) if (!vistos.has(id)) links.push(en);

  const iguales = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
  return { nodes: iguales(nodes, antes.nodes) ? antes.nodes : nodes, links: iguales(links, antes.links) ? antes.links : links };
}
