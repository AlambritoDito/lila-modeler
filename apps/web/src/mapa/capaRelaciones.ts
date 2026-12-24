/**
 * The relations of a map on its canvas (#1167, RM-07 § 4.2): a layer of its own, never connections
 * of the canvas model, so nothing can select, move or write them (`reconciliar` does not see them).
 * The lines are the engine's (`mapRelationLines`), so they are the ones `renderMapSvg` draws, from
 * the boxes as the canvas has them. It sits above every node and below every link, and follows the
 * boxes during a move or a resize.
 */
import type Diagram from 'diagram-js';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import { getClosure } from 'diagram-js/lib/util/Elements';
import { mapRelationLines, type MapNode, type MapRelation, type MapRelations, type RenderMapSvgOptions } from '@lila-modeler/engine/project';
import { idDeNodo, idDelMapa, type Rectangulo } from './importMap';
import { esFiguraMapa, type FiguraMapa } from './MapRenderer';

export interface PinturaDeRelaciones {
  readonly relaciones: MapRelations | undefined;
  readonly visibles: boolean;
  readonly colores: NonNullable<RenderMapSvgOptions['colors']>;
}

const SVG = 'http://www.w3.org/2000/svg';
const grupo = (clase: string): SVGGElement => {
  const g = document.createElementNS(SVG, 'g');
  g.setAttribute('class', clase);
  return g;
};

export class CapaRelaciones {
  private readonly capa = grupo('lila-relaciones');
  private readonly fijas = grupo('lila-relaciones-fijas');
  /** The lines of the boxes under a drag, drawn where the drag has them. */
  private readonly movidas = grupo('lila-relaciones-movidas');
  private estado: PinturaDeRelaciones | undefined;
  private dibujado = '';
  private ocultas: Element[] = [];

  /** `nodos`: the nodes in array order (the model's), which says to which side a second line moves. */
  constructor(private readonly diagrama: Diagram, private readonly nodos: () => ReadonlyMap<string, MapNode>) {
    this.capa.append(this.fijas, this.movidas);
    // Not interactive: what is under a line is clicked through it.
    this.capa.setAttribute('pointer-events', 'none');
    const eventos = diagrama.get<EventBus>('eventBus');
    eventos.on(['commandStack.changed', 'elements.changed'], 100, () => { this.pintar(); });
    eventos.on('shape.move.move', 100, (e: { context: { shapes: unknown[] }; dx: number; dy: number }) => {
      const { allShapes } = getClosure(e.context.shapes as never) as unknown as { allShapes: Record<string, FiguraMapa> };
      this.arrastrar(new Map(Object.values(allShapes).filter(esFiguraMapa).map((f) => [idDelMapa(f.id), { x: f.x + e.dx, y: f.y + e.dy, width: f.width, height: f.height }])));
    });
    eventos.on('resize.move', 100, (e: { context: { shape: FiguraMapa; newBounds?: Rectangulo } }) => {
      if (e.context.newBounds !== undefined) this.arrastrar(new Map([[idDelMapa(e.context.shape.id), e.context.newBounds]]));
    });
    eventos.on(['shape.move.cleanup', 'resize.cleanup'], () => { this.soltar(); });
    // Painting thousands of dashed lines is what makes a pan or a zoom slow: hidden until it stops.
    let quieto: ReturnType<typeof setTimeout> | undefined;
    eventos.on('canvas.viewbox.changing', () => {
      this.capa.setAttribute('display', 'none');
      clearTimeout(quieto);
      quieto = setTimeout(() => this.capa.removeAttribute('display'), 200);
    });
  }

  /** Draws `estado`, or again what it was last given; nothing is redrawn while no line would change. */
  pintar(estado: PinturaDeRelaciones | undefined = this.estado): void {
    const nuevo = estado !== this.estado;
    this.estado = estado;
    if (estado?.relaciones === undefined || !estado.visibles || estado.relaciones.relations.length === 0) {
      this.capa.remove();
      this.fijas.replaceChildren();
      this.dibujado = '';
      return;
    }
    this.colocar();
    const nodos = this.enElLienzo(new Map());
    let firma = '';
    for (const n of nodos.values()) firma += `${n.id}\n${n.x},${n.y},${n.width},${n.height};`;
    if (!nuevo && firma === this.dibujado) return;
    this.dibujado = firma;
    this.soltar();
    this.fijas.innerHTML = this.lineas(estado.relaciones.relations, nodos);
  }

  /** The same lines in another theme's colours. */
  colorear(colores: PinturaDeRelaciones['colores']): void {
    if (this.estado !== undefined) this.pintar({ ...this.estado, colores });
  }

  private lineas(relaciones: readonly MapRelation[], nodos: ReadonlyMap<string, MapNode>): string {
    // Engine output whose text is escaped, as `MapView` inserts it.
    return mapRelationLines(relaciones, nodos, { look: 'theme', colors: this.estado!.colores }).join('');
  }

  /** The nodes with the rectangles the canvas has, or `movidos` for those under a drag. */
  private enElLienzo(movidos: ReadonlyMap<string, Rectangulo>): Map<string, MapNode> {
    const registro = this.diagrama.get<ElementRegistry>('elementRegistry');
    const nodos = new Map<string, MapNode>();
    for (const [id, nodo] of this.nodos()) {
      const figura = registro.get(idDeNodo(id)) as unknown as FiguraMapa | undefined;
      if (figura === undefined) continue;
      const { x, y, width, height } = movidos.get(id) ?? figura;
      nodos.set(id, { ...nodo, x, y, width, height });
    }
    return nodos;
  }

  private arrastrar(movidos: ReadonlyMap<string, Rectangulo>): void {
    if (!this.capa.isConnected) return;
    this.soltar();
    const suyas = (desde: string | null, hasta: string | null): boolean => movidos.has(desde!) || movidos.has(hasta!);
    for (const g of this.fijas.children) {
      if (!suyas(g.getAttribute('data-from'), g.getAttribute('data-to'))) continue;
      g.setAttribute('display', 'none');
      this.ocultas.push(g);
    }
    // Every relation between two nodes touches the moved one, so sides and double heads stay right.
    const relaciones = this.estado!.relaciones!.relations.filter((r) => suyas(r.from, r.to));
    if (relaciones.length > 0) this.movidas.innerHTML = this.lineas(relaciones, this.enElLienzo(movidos));
  }

  private soltar(): void {
    for (const g of this.ocultas) g.removeAttribute('display');
    this.ocultas = [];
    this.movidas.replaceChildren();
  }

  /** In the layer of the nodes, before the first link: diagram-js reorders that layer after commands. */
  private colocar(): void {
    const lienzo = this.diagrama.get<Canvas>('canvas') as unknown as { getActiveLayer(): SVGElement };
    const nodos = lienzo.getActiveLayer();
    const enlace = [...nodos.children].find((hijo) => hijo.querySelector(':scope > .djs-connection') !== null) ?? null;
    if (this.capa.parentNode !== nodos || this.capa.nextElementSibling !== enlace) nodos.insertBefore(this.capa, enlace);
  }
}
