/**
 * The map JSON on a diagram-js canvas (#794, RM-02 § 15.2 item 5): what the canvas holds for a map
 * and how it is built. There is no moddle here: each shape carries its `MapNode` (`nodo`) and each
 * connection its `MapLink` (`enlace`), and everything that decides what is drawn where comes from
 * the engine's `map-geometry.ts`, so the canvas and `renderMapSvg` agree (§ 11):
 *
 * - nodes in **paint order** (§ 2.2), each a diagram-js child of its effective parent, so its
 *   graphics live in the parent's layer and moving a group moves its descendants;
 * - faulty items are not drawn (§ 8.2) and stay in the JSON (`exportMap.ts`);
 * - a link whose ends are drawn nodes is a connection whose waypoints are the § 2.4 path
 *   (`linkPath`): S, W₁…Wₖ, E. A link the path rules do not draw (rules 1, 2, 4) is still a
 *   connection, through the centres, that the renderer hides, so it comes back when a move makes it
 *   drawable; a link with an end that is not a drawn process or group has no connection.
 *
 * Element ids are `n:<node id>` and `l:<link id>`: diagram-js keeps its elements in plain objects,
 * where `constructor` or `__proto__` (valid map ids, #762) would collide with the prototype.
 */
import { linkPath, mapGeometry, type MapDocument, type MapLink, type MapNode, type MapPoint } from '@lila-modeler/engine/project';

/** The canvas id of a node. */
export const idDeNodo = (id: string): string => `n:${id}`;
/** The canvas id of a link. */
export const idDeEnlace = (id: string): string => `l:${id}`;
/** The map id of a canvas element (`n:…`, `l:…`). */
export const idDelMapa = (id: string): string => id.slice(2);

export interface Rectangulo {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const centro = (r: Rectangulo): MapPoint => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/**
 * The waypoints of a link's connection from the rectangles of its ends and its inner waypoints as
 * stored: the § 2.4 path when it is drawn, else the centres around the waypoints (`dibujado` false).
 * Either way the inner waypoints are `puntos.slice(1, -1)`.
 */
export function trazado(desde: Rectangulo, hasta: Rectangulo, interiores: readonly MapPoint[]): { readonly puntos: MapPoint[]; readonly dibujado: boolean } {
  const path = linkPath(desde, hasta, interiores);
  if ('points' in path) return { puntos: [...path.points], dibujado: true };
  return { puntos: [centro(desde), ...interiores.map((w) => ({ x: w.x, y: w.y })), centro(hasta)], dibujado: false };
}

export interface FiguraDelMapa extends Rectangulo {
  readonly id: string;
  readonly nodo: MapNode;
  /** The canvas id of the effective parent; absent for a root. */
  readonly padre?: string;
}

export interface ConexionDelMapa {
  readonly id: string;
  readonly enlace: MapLink;
  readonly origen: string;
  readonly destino: string;
  readonly waypoints: readonly MapPoint[];
}

/** What the canvas holds for `map`: its shapes in paint order and its connections in array order. Linear. */
export function elementosDelMapa(map: MapDocument): { readonly figuras: readonly FiguraDelMapa[]; readonly conexiones: readonly ConexionDelMapa[] } {
  const geometria = mapGeometry(map);
  const figuras = geometria.paintOrder.map((nodo): FiguraDelMapa => {
    const padre = geometria.parents.get(nodo.id);
    return { id: idDeNodo(nodo.id), nodo, x: nodo.x, y: nodo.y, width: nodo.width, height: nodo.height, ...(padre !== undefined ? { padre: idDeNodo(padre) } : {}) };
  });
  const conexiones: ConexionDelMapa[] = [];
  for (const { link, path } of geometria.links) {
    if ('notDrawn' in path && path.notDrawn === 'end') continue;
    const desde = geometria.nodes.get(link.from)!;
    const hasta = geometria.nodes.get(link.to)!;
    conexiones.push({ id: idDeEnlace(link.id), enlace: link, origen: idDeNodo(desde.id), destino: idDeNodo(hasta.id),
      waypoints: trazado(desde, hasta, link.waypoints ?? []).puntos });
  }
  return { figuras, conexiones };
}

/** The part of diagram-js `importarMapa` uses. */
export interface LienzoParaImportar {
  readonly canvas: { getRootElement(): unknown; addShape(shape: unknown, parent: unknown): unknown; addConnection(connection: unknown, parent: unknown): unknown };
  readonly elementFactory: { createShape(attrs: object): unknown; createConnection(attrs: object): unknown };
}

/**
 * Adds `map` to an empty canvas: shapes parent first (paint order guarantees it), each appended to
 * its parent, so the graphics are in paint order; then the connections on the root, above every
 * node, in array order.
 */
export function importarMapa({ canvas, elementFactory }: LienzoParaImportar, map: MapDocument): void {
  const { figuras, conexiones } = elementosDelMapa(map);
  const raiz = canvas.getRootElement();
  const figurasPorId = new Map<string, unknown>();
  for (const { id, nodo, padre, x, y, width, height } of figuras) {
    const figura = elementFactory.createShape({ id, x, y, width, height, nodo });
    canvas.addShape(figura, padre === undefined ? raiz : figurasPorId.get(padre));
    figurasPorId.set(id, figura);
  }
  for (const { id, enlace, origen, destino, waypoints } of conexiones) {
    const conexion = elementFactory.createConnection({ id, source: figurasPorId.get(origen), target: figurasPorId.get(destino),
      waypoints: waypoints.map((p) => ({ x: p.x, y: p.y })), enlace });
    canvas.addConnection(conexion, raiz);
  }
}
