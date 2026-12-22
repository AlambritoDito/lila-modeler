/**
 * The map canvas's rules (#808, RM-02 § 2.1, § 2.2, § 2.4): what may be created, dropped, resized
 * and joined, so that no gesture writes a state the lint of § 8.2 would report.
 *
 * - **Only groups contain.** A node dropped (or created) inside a group takes the innermost group
 *   as its parent; dropped outside every group it is a root (`destinoDeSoltar`: the group around
 *   the element under the cursor, or, over a link or empty canvas, the topmost group under it). A
 *   group never goes into itself or a group inside it. Moving a group moves its descendants (they
 *   are its children on the canvas, `importMap.ts`).
 * - **Resize** keeps every child inside a group (the smallest box is the children's, diagram-js's
 *   own minimum), and a size never goes below 1.
 * - **Links** join two `process` or `group` nodes: never a label or an object node
 *   (RM-07 § 4.2: a line that touches one is a fact of the repository), never a node to itself, never a
 *   group and a node nested in it, and never two boxes the § 2.4 path would not draw (rule 1, the
 *   overlap of rule 4): the link would be reported (`W-MAPA-ENLACE`) the moment it was written.
 *   Ends are not reconnected: a link is deleted and drawn again.
 * - **Bounds (§ 2.1).** Every coordinate within ±1,000,000 and every size at most 1,000,000 after
 *   rounding, at most 2,000 nodes and 4,000 links: a gesture that would cross one is refused.
 *
 * Each rule looks at the shapes the gesture touches; only a drop over a link or empty canvas walks
 * the canvas once (`destinoDeSoltar`).
 */
import RuleProvider from 'diagram-js/lib/features/rules/RuleProvider';
import type EventBus from 'diagram-js/lib/core/EventBus';
import { getClosure } from 'diagram-js/lib/util/Elements';
import { linkPath, newMapItemId, MAP_COORDINATE, MAP_LINKS, MAP_NODES, type MapNode, type MapPoint } from '@lila-modeler/engine/project';
import type { ItemsDelMapa } from './exportMap';
import { idDelMapa, type Rectangulo } from './importMap';
import { esFiguraMapa, type FiguraMapa } from './MapRenderer';

/** An element of the canvas as the rules read it: a map shape, a connection or the root. */
interface Elemento { readonly parent?: Elemento | null; readonly children?: readonly Elemento[] }
type Figura = FiguraMapa & Elemento;

/** Whether the map with these items (the model's where absent) still fits § 2.1's 2 MiB (`MapCanvas.tsx`). */
interface Cabida { cabe(items: Partial<ItemsDelMapa>): boolean }

const coordenada = (v: number): boolean => Number.isFinite(v) && Math.abs(Math.round(v)) <= MAP_COORDINATE;
const medida = (v: number): boolean => Number.isFinite(v) && v > 0 && Math.round(v) <= MAP_COORDINATE;

/** Whether a rectangle stays within § 2.1 once rounded. */
export function rectanguloDentro(r: Rectangulo): boolean {
  return coordenada(r.x) && coordenada(r.y) && medida(r.width) && medida(r.height);
}

/** Whether a point stays within § 2.1 once rounded. */
export const puntoDentro = (p: MapPoint): boolean => coordenada(p.x) && coordenada(p.y);

const esGrupo = (el: unknown): el is Figura => esFiguraMapa(el) && el.nodo.kind === 'group';
const contiene = (r: Rectangulo, p: MapPoint): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/** The group `el` is drawn in, or `el` itself when it is a group; the root when there is none. */
function grupoDe(el: Elemento): Elemento {
  let at: Elemento = el;
  while (esFiguraMapa(at as unknown) && !esGrupo(at) && at.parent) at = at.parent;
  return at;
}

/** The root of the canvas `el` is on. */
function raizDe(el: Elemento): Elemento {
  let at = el;
  while (at.parent) at = at.parent;
  return at;
}

/** The topmost group (the last in paint order) under `p` outside `fuera`, or `undefined`. One walk of the canvas. */
function grupoBajo(raiz: Elemento, p: MapPoint, fuera: ReadonlySet<unknown>): Figura | undefined {
  let arriba: Figura | undefined;
  const pila: Elemento[] = [...(raiz.children ?? [])].reverse();
  while (pila.length > 0) {
    const el = pila.pop()!;
    if (!esGrupo(el) || fuera.has(el)) continue;
    if (contiene(el, p)) arriba = el;
    const hijos = el.children ?? [];
    for (let i = hijos.length - 1; i >= 0; i--) pila.push(hijos[i]!);
  }
  return arriba;
}

/**
 * Where a node dropped over `hover` at `p` goes: the group around the element under the cursor (the
 * element itself when it is a group); over a link or empty canvas, the topmost group under the
 * point outside `fuera` (the shapes being moved); else the root.
 */
export function destinoDeSoltar(hover: Elemento, p: MapPoint, fuera: ReadonlySet<unknown> = new Set()): Elemento {
  if (esFiguraMapa(hover)) return grupoDe(hover);
  const raiz = raizDe(hover);
  return grupoBajo(raiz, p, fuera) ?? raiz;
}

/** Whether `a` is `b` or one of the groups `b` is nested in on the canvas. */
function contieneA(a: Elemento, b: Elemento): boolean {
  for (let at: Elemento | null | undefined = b; at; at = at.parent) if (at === a) return true;
  return false;
}

/** Whether a link may start or end at `nodo` (§ 2.4). */
export const admiteEnlaces = (nodo: MapNode): boolean => nodo.kind === 'process' || nodo.kind === 'group';

/** Whether a link may join `desde` to `hasta` (see the module comment). */
export function puedeEnlazar(desde: unknown, hasta: unknown): boolean {
  if (!esFiguraMapa(desde) || !esFiguraMapa(hasta) || desde === hasta) return false;
  if (!admiteEnlaces(desde.nodo) || !admiteEnlaces(hasta.nodo)) return false;
  if (contieneA(desde as Figura, hasta as Figura) || contieneA(hasta as Figura, desde as Figura)) return false;
  return 'points' in linkPath(desde, hasta, []);
}

/** Whether `caja` keeps every child of `figura` inside (a group's children, § 2.2). */
export function cubreHijos(figura: Figura, caja: Rectangulo): boolean {
  return (figura.children ?? []).every((h) => !esFiguraMapa(h)
    || (h.x >= caja.x && h.y >= caja.y && h.x + h.width <= caja.x + caja.width && h.y + h.height <= caja.y + caja.height));
}

/** Whether moving `shapes` (with their descendants and the links between them) by `delta` stays within § 2.1. */
export function movimientoDentro(shapes: readonly unknown[], delta: MapPoint): boolean {
  const { allShapes, enclosedConnections } = getClosure(shapes as never) as unknown as {
    allShapes: Record<string, Rectangulo>; enclosedConnections: Record<string, { waypoints: MapPoint[] }>;
  };
  for (const s of Object.values(allShapes)) if (!coordenada(s.x + delta.x) || !coordenada(s.y + delta.y)) return false;
  for (const c of Object.values(enclosedConnections)) {
    for (const p of c.waypoints.slice(1, -1)) if (!puntoDentro({ x: p.x + delta.x, y: p.y + delta.y })) return false;
  }
  return true;
}

export class MapRules extends RuleProvider {
  static override $inject = ['eventBus', 'mapaModelo', 'config.mapa'];
  /** Whether a create or a link fits in 2 MiB, by shape and target: one serialisation per hover, not per mouse move. */
  private readonly cabidas = new Map<string, boolean>();

  constructor(eventBus: EventBus, private readonly modelo: ItemsDelMapa, private readonly cabida: Cabida) {
    super(eventBus as never);
    eventBus.on('commandStack.changed', () => { this.cabidas.clear(); });
    // The drop target is the innermost group, not the element under the cursor (after diagram-js
    // has set it: Move at 500, Create at 1000).
    eventBus.on('shape.move.move', 250, (evento: { x: number; y: number; context: { target?: Elemento | null; shapes: unknown[] } }) => {
      const c = evento.context;
      if (c.target) c.target = destinoDeSoltar(c.target, evento, cerrados(c.shapes));
    });
    // A resize stops at the children's box with no margin (diagram-js's default is 20); the
    // smallest box is diagram-js's 10 × 10 (its resize handler refuses less).
    eventBus.on('resize.start', 1500, (evento: { context: object }) => {
      Object.assign(evento.context, { childrenBoxPadding: 0 });
    });
    eventBus.on(['create.move', 'create.hover'], 250, (evento: { x: number; y: number; context: { target?: Elemento | null } }) => {
      const c = evento.context;
      if (c.target) c.target = destinoDeSoltar(c.target, evento);
    });
  }

  override init(): void {
    this.addRule('shape.create', ({ shape, target, position }: { shape: unknown; target?: unknown; position?: MapPoint }) => {
      if (!esFiguraMapa(shape) || this.modelo.nodes.length >= MAP_NODES) return false;
      if (position !== undefined && !rectanguloDentro({ x: position.x - shape.width / 2, y: position.y - shape.height / 2, width: shape.width, height: shape.height })) return false;
      // Checked with the longest coordinates (± 1,000,000), so the drop point never changes the answer.
      const padre = esGrupo(target) ? idDelMapa(target.id) : undefined;
      return this.recordar(`${shape.id}>${padre ?? ''}`, () => {
        const nodo: MapNode = { ...shape.nodo, x: -MAP_COORDINATE, y: -MAP_COORDINATE, width: Math.round(shape.width), height: Math.round(shape.height), ...(padre === undefined ? {} : { parent: padre }) };
        return this.cabida.cabe({ nodes: [...this.modelo.nodes, nodo] });
      });
    });
    this.addRule('elements.move', ({ shapes, delta, target }: { shapes: unknown[]; delta?: MapPoint; target?: unknown }) => {
      // A group never goes into itself or a group inside it (over a link or empty canvas, the moved
      // shapes are already left out of the pick).
      if (esFiguraMapa(target) && cerrados(shapes).has(grupoDe(target as Elemento))) return false;
      return delta === undefined || movimientoDentro(shapes, delta);
    });
    this.addRule('shape.resize', ({ shape, newBounds }: { shape: unknown; newBounds?: Rectangulo }) => {
      if (!esFiguraMapa(shape)) return false;
      // diagram-js's resize handler refuses less than 10 × 10.
      return newBounds === undefined || (rectanguloDentro(newBounds) && newBounds.width >= 10 && newBounds.height >= 10 && cubreHijos(shape as Figura, newBounds));
    });
    this.addRule('connection.start', ({ source }: { source: unknown }) => esFiguraMapa(source) && admiteEnlaces(source.nodo));
    this.addRule('connection.create', ({ source, target }: { source: unknown; target: unknown }) =>
      this.modelo.links.length < MAP_LINKS && puedeEnlazar(source, target)
      && this.recordar(`${(source as Figura).id}>${(target as Figura).id}`, () => this.cabida.cabe({
        links: [...this.modelo.links, { id: newMapItemId('link'), kind: 'flow', from: idDelMapa((source as Figura).id), to: idDelMapa((target as Figura).id) }],
      })));
    this.addRule('connection.reconnect', () => false);
  }

  private recordar(clave: string, calcular: () => boolean): boolean {
    let si = this.cabidas.get(clave);
    if (si === undefined) this.cabidas.set(clave, (si = calcular()));
    return si;
  }
}

/** The shapes being moved with every shape nested in them. */
function cerrados(shapes: readonly unknown[]): ReadonlySet<unknown> {
  return new Set(Object.values((getClosure(shapes as never) as unknown as { allShapes: Record<string, unknown> }).allShapes));
}

export const moduloReglas = {
  __init__: ['mapRules'],
  mapRules: ['type', MapRules],
};
