/**
 * The map canvas's renderer (#794, RM-02 §§ 2.2–2.6, § 11): what `renderMapSvg` draws, on diagram-js.
 * Every node is a rectangle with square corners; a group's name at its top left, a process's
 * centred, a label's text from its corner; a link is a polyline along its connection's waypoints
 * (the § 2.4 path, `importMap.ts`) with an arrowhead into its end and its name above its middle. A
 * process node shows its own name or its target's current name (`shownName`); an unresolved target
 * is drawn broken: a dashed border and "! " before the id it names (§ 8.2). An object node
 * (RM-07 § 3) is drawn by the engine's `mapNodeSvg`, so it is the export's box, text and all.
 *
 * Colours (§ 2.6): a node without `color`, or with a token this build does not know, takes the
 * theme's diagram tokens; one with a palette token takes its fill and text, and its stroke for the
 * canvas it is on (`strokeDark` on a dark canvas). They are read at draw time from `contexto`, so a
 * theme change only needs a repaint (`MapCanvas.tsx`, as `repintar` does for bpmn-js).
 *
 * Fonts may differ from `renderMapSvg` (§ 11 allows it): text is laid out by diagram-js's `Text`,
 * measured in the page.
 */
import BaseRenderer from 'diagram-js/lib/draw/BaseRenderer';
import type EventBus from 'diagram-js/lib/core/EventBus';
import Text from 'diagram-js/lib/util/Text';
import { MAP_PALETTE, mapMadeBy, mapNodeSvg, mapUsedBy, printedName, resolveMapTarget, shownName, type MapColorToken, type MapLink, type MapNode, type MapPaletteEntry, type MapPoint, type MapRelations, type ProjectDocument } from '@lila-modeler/engine/project';
import { trazado, type Rectangulo } from './importMap';

/** The numbers `relaciones` gives the box of `nodo`, as one string; '' when it has none to say. */
export function loQueDice(documento: ProjectDocument, nodo: MapNode, relaciones: MapRelations | undefined): string {
  if (relaciones === undefined || nodo.kind !== 'object' || nodo.target === undefined) return '';
  const destino = resolveMapTarget(documento, nodo.target);
  return destino.kind !== 'object' ? '' : `${mapMadeBy(relaciones, destino.type, destino.id)} ${mapUsedBy(relaciones, destino.type, destino.id)} ${relaciones.partial}`;
}

/** What the renderer reads at draw time; `MapCanvas` keeps it current. */
export interface ContextoDelMapa {
  /** The repository as the canvas shows it: targets are resolved against it. */
  documento: ProjectDocument;
  /** The canvas the map is drawn on (§ 2.6): picks the palette's stroke. */
  canvas: 'light' | 'dark';
  /** The theme's resolved `diagram.fill`, `diagram.stroke` and `diagram.label`. */
  colores: { fill: string; stroke: string; label: string };
  /** The language of the words the engine writes on an object box. */
  locale: 'en' | 'es';
  /** #1167: once the processes are read, what gives an object box its numbers. */
  relaciones?: MapRelations | undefined;
  /** What each object box said the last time it was drawn (`loQueDice`). */
  dicho?: WeakMap<object, string>;
}

/** A shape of the map canvas (`importMap.ts`). */
export interface FiguraMapa extends Rectangulo {
  readonly id: string;
  readonly nodo: MapNode;
}

/** A connection of the map canvas (`importMap.ts`). */
export interface ConexionMapa {
  readonly id: string;
  readonly enlace: MapLink;
  readonly source: FiguraMapa;
  readonly target: FiguraMapa;
  waypoints: MapPoint[];
}

const FUENTE = 'Archivo, Helvetica, Arial, sans-serif';
const TAMANO = 12;
const ESTILO = { fontFamily: FUENTE, fontSize: TAMANO, lineHeight: 1.2 };
/** Where a group's name starts, from its left and top edges (as `renderMapSvg`). */
const MARGEN = 8;
const SVG = 'http://www.w3.org/2000/svg';

function svg(nombre: string, atributos: Record<string, string | number>, padre: SVGElement): SVGElement {
  const el = document.createElementNS(SVG, nombre);
  for (const [k, v] of Object.entries(atributos)) el.setAttribute(k, String(v));
  padre.appendChild(el);
  return el;
}

function paletaDe(nodo: MapNode): MapPaletteEntry | undefined {
  const token = nodo.kind === 'label' ? undefined : nodo.color;
  return token !== undefined && Object.hasOwn(MAP_PALETTE, token) ? MAP_PALETTE[token as MapColorToken] : undefined;
}

/** The point halfway along a polyline (as `renderMapSvg`). */
function mitad(puntos: readonly MapPoint[]): MapPoint {
  let total = 0;
  for (let i = 1; i < puntos.length; i++) total += Math.hypot(puntos[i]!.x - puntos[i - 1]!.x, puntos[i]!.y - puntos[i - 1]!.y);
  let resto = total / 2;
  for (let i = 1; i < puntos.length; i++) {
    const a = puntos[i - 1]!;
    const b = puntos[i]!;
    const largo = Math.hypot(b.x - a.x, b.y - a.y);
    if (largo > 0 && resto <= largo) return { x: a.x + ((b.x - a.x) * resto) / largo, y: a.y + ((b.y - a.y) * resto) / largo };
    resto -= largo;
  }
  return puntos[puntos.length - 1]!;
}

export const esFiguraMapa = (el: unknown): el is FiguraMapa => typeof el === 'object' && el !== null && 'nodo' in el;
export const esConexionMapa = (el: unknown): el is ConexionMapa => typeof el === 'object' && el !== null && 'enlace' in el;

export class MapRenderer extends BaseRenderer {
  static $inject = ['eventBus', 'config.mapa'];
  private readonly texto = new Text({ style: ESTILO });
  /** `printedName` of a document and language: what hides a person's id is derived once, not per box. */
  private impreso: { documento: ProjectDocument; locale: 'en' | 'es'; nombre: ReturnType<typeof printedName> } | undefined;

  constructor(eventBus: EventBus, private readonly config: { contexto: ContextoDelMapa }) {
    // Above diagram-js's default renderer (1).
    super(eventBus, 1500);
  }

  override canRender(el: unknown): boolean {
    return esFiguraMapa(el) || esConexionMapa(el);
  }

  override drawShape(visual: SVGElement, el: never): SVGElement {
    const figura = el as FiguraMapa;
    const { documento, canvas, colores } = this.config.contexto;
    const nodo = figura.nodo;
    const caja = { width: figura.width, height: figura.height };
    if (nodo.kind === 'label') {
      const rect = svg('rect', { x: 0, y: 0, ...caja, fill: 'none', stroke: 'none' }, visual);
      this.escribir(visual, nodo.name ?? '', { box: caja, align: 'left-top', padding: 0 }, colores.label);
      return rect;
    }
    if (nodo.kind === 'object') return this.objeto(visual, figura);
    const paleta = paletaDe(nodo);
    const mostrado = shownName(documento, nodo);
    const rect = svg('rect', {
      x: 0, y: 0, ...caja,
      fill: paleta?.fill ?? colores.fill,
      stroke: paleta === undefined ? colores.stroke : canvas === 'dark' ? paleta.strokeDark : paleta.stroke,
      'stroke-width': 2,
      ...(mostrado.broken ? { 'stroke-dasharray': '6 4' } : {}),
    }, visual);
    const etiqueta = paleta?.text ?? colores.label;
    if (nodo.kind === 'group') this.escribir(visual, mostrado.name, { box: caja, align: 'left-top', padding: MARGEN }, etiqueta);
    else this.escribir(visual, mostrado.broken ? `! ${mostrado.name}` : mostrado.name, { box: caja, align: 'center-middle', padding: MARGEN }, etiqueta);
    return rect;
  }

  private objeto(visual: SVGElement, figura: FiguraMapa): SVGElement {
    const { documento, canvas, colores, locale, relaciones } = this.config.contexto;
    if (this.impreso?.documento !== documento || this.impreso.locale !== locale) this.impreso = { documento, locale, nombre: printedName(documento, locale) };
    // At the shape's own origin, with its size on the canvas.
    const nodo: MapNode = { ...figura.nodo, x: 0, y: 0, width: figura.width, height: figura.height };
    // Engine output whose text is escaped, as `MapView` inserts it.
    visual.innerHTML = mapNodeSvg(nodo, this.impreso.nombre(nodo), { look: 'theme', canvas, colors: colores, locale, ...(relaciones === undefined ? {} : { relations: relaciones }) });
    this.config.contexto.dicho?.set(figura, loQueDice(documento, figura.nodo, relaciones));
    return visual.querySelector('rect')!;
  }

  override drawConnection(visual: SVGElement, el: never): SVGElement {
    const conexion = el as ConexionMapa;
    const { colores } = this.config.contexto;
    const puntos = conexion.waypoints;
    // A link the § 2.4 rules do not draw keeps its connection, hidden with its hit area and outline.
    const { dibujado } = trazado(conexion.source, conexion.target, puntos.slice(1, -1));
    (visual.parentNode as SVGElement | null)?.setAttribute('display', dibujado ? 'inline' : 'none');
    const linea = svg('polyline', {
      points: puntos.map((p) => `${p.x},${p.y}`).join(' '),
      fill: 'none', stroke: colores.stroke, 'stroke-width': 1.5, 'stroke-linejoin': 'round',
    }, visual);
    const punta = puntos[puntos.length - 1]!;
    const desde = puntos[puntos.length - 2]!;
    const largo = Math.hypot(punta.x - desde.x, punta.y - desde.y) || 1;
    const ux = (punta.x - desde.x) / largo;
    const uy = (punta.y - desde.y) / largo;
    const atras = { x: punta.x - ux * 10, y: punta.y - uy * 10 };
    const lado = (k: number): string => `${atras.x - uy * 4 * k},${atras.y + ux * 4 * k}`;
    svg('polygon', { points: `${punta.x},${punta.y} ${lado(1)} ${lado(-1)}`, fill: colores.stroke, stroke: colores.stroke, 'stroke-width': 1, 'stroke-linejoin': 'round' }, visual);
    const nombre = conexion.enlace.name;
    if (nombre !== undefined && nombre.trim() !== '') {
      const medio = mitad(puntos);
      const { element, dimensions } = this.texto.layoutText(nombre, { box: { width: 160, height: 0 }, align: 'center-top', padding: 0 });
      // The name sits just above the middle of the line.
      element.setAttribute('transform', `translate(${medio.x - 80}, ${medio.y - 4 - dimensions.height})`);
      element.setAttribute('fill', colores.label);
      visual.appendChild(element);
    }
    return linea;
  }

  override getShapePath(el: never): string {
    const { x, y, width, height } = el as FiguraMapa;
    return `M${x},${y}h${width}v${height}h${-width}z`;
  }

  override getConnectionPath(el: never): string {
    return (el as ConexionMapa).waypoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join('');
  }

  private escribir(visual: SVGElement, texto: string, opciones: { box: { width: number; height: number }; align: 'left-top' | 'center-middle'; padding: number }, color: string): void {
    if (texto.trim() === '') return;
    const el = this.texto.createText(texto, opciones as never);
    el.setAttribute('fill', color);
    visual.appendChild(el);
  }
}
