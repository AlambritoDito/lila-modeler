/**
 * Canvas → map JSON (#794, RM-02 § 2.2, § 2.5, § 8.2): the map as the canvas has it, written over
 * the map that was read. Only the geometry comes from the canvas — each node's rectangle and each
 * link's inner waypoints; everything else is the read map's: the map's own fields, every member of
 * a node or link the canvas does not draw, the unknown fields in their order, the faulty items in
 * their array positions, and the order of both arrays (a writer never reorders them, § 2.2).
 *
 * Every coordinate is rounded with `Math.round`, on the nodes the edit did not move too (the first
 * edit of a map with fractions rewrites it whole, § 2.2); a size that would round to 0 becomes 1.
 * A node or waypoint whose rounded values are its own stays the same object. `revision` is the read
 * map's: the save gives a changed map `revision + 1` once (`App.tsx`, `mapasAlGuardar`).
 *
 * Pure and independent of diagram-js, so it is tested on its own; `MapCanvas.tsx` collects the
 * geometry from the canvas (`geometriaDelLienzo`).
 */
import { isFaultyMapItem, type MapDocument, type MapLink, type MapNode, type MapPoint, type MapWaypoint } from '@lila-modeler/engine/project';
import type { Rectangulo } from './importMap';

/** The geometry on the canvas, by map id: each drawn node's rectangle and each connection's inner waypoints. */
export interface GeometriaDelLienzo {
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
  const nodes = base.nodes.map((item) => {
    if (isFaultyMapItem(item)) return item;
    const r = vistos.has(item.id) ? undefined : lienzo.rectangulos.get(item.id);
    vistos.add(item.id);
    return nodoExportado(item, r ?? item);
  });
  vistos.clear();
  const links = base.links.map((item) => {
    if (isFaultyMapItem(item)) return item;
    const interiores = vistos.has(item.id) ? undefined : lienzo.interiores.get(item.id);
    vistos.add(item.id);
    return enlaceExportado(item, interiores);
  });
  return { ...base, nodes, links };
}
