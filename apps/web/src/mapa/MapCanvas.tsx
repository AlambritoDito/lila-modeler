/**
 * The map canvas (#794, RM-02 § 15: diagram-js directly): a diagram-js `Diagram` whose source of
 * truth is the map JSON — selection, move, zoom and scroll, keyboard, undo/redo and the app's
 * minimap, and with #808 the modelling: palette (`MapPalette.ts`), context pad
 * (`MapContextPad.ts`), rules and nesting (`MapRules.ts`), resize, bend points, delete, front/back
 * and names edited in place. It is loaded with its own `import()` the first time a map is shown
 * (`App.tsx`), and `MapView` stays the read-only fallback.
 *
 * - **Import** (`importMap.ts`): nodes in paint order as nested shapes, links as connections along
 *   the § 2.4 path; **render** (`MapRenderer.ts`); **export** (`exportMap.ts`): the canvas's model
 *   of the arrays (`mapaModelo`) with the canvas's geometry, rounded.
 * - **The model** (`ModeloDelMapa`): the map's `nodes` and `links` in array order as the canvas
 *   holds them, faulty items in place. After every top-level command (never on undo or redo, which
 *   replay it), in the same command: the model is brought up to the canvas (`reconciliar`, then
 *   `mapa.modelo`: new items appended, deleted ones gone, parents as nested, names as edited) and
 *   the canvas is put back in the model's paint order (`mapa.ordenar`: each shape in the group the
 *   model nests it in, siblings in array order, links above every node in array order). So canvas,
 *   JSON and `renderMapSvg` agree after any gesture, undo or redo (§ 11).
 * - **Commands → JSON** (`alCambiarPila` below, the one place): after each command, undo or redo the
 *   map is exported and handed to `onCambio`; back at the state it was read in (or last adopted),
 *   the very object it was given is handed back, so an untouched map stays the same object (§ 2.5)
 *   and the document is clean again. Nothing is exported on mouse moves.
 * - **A field that is not geometry** (a name; target, colour, category from the node panel, #795,
 *   through `MapCanvasHandle.cambiarNodo`) is written as one command `mapa.nodo` `{ figura, nodo }`:
 *   the shape's `nodo` replaced by a new object; the model takes it in the same command.
 * - **History** is this canvas's `commandStack`: it ends when the map is left (§ 15.2 item 8: the
 *   component unmounts), and when the map changes under it (a process delete detaching its nodes).
 *   A change of the map's own fields only (a rename, the revision a save gives it) keeps it.
 * - **Keys:** Delete / Backspace delete the selection; F2 edits the selected node's name; Enter
 *   edits a label's, a group's or an untargeted process's; double-click edits any node's but a
 *   targeted process's. On a targeted process box Enter and double-click **activate** it (#796,
 *   RM-02 § 5: `onActivar`, never while a name is being edited). While editing, Enter commits and
 *   Esc cancels. ⌘A selects every node.
 * - **Rounding** (§ 2.2): a command that leaves a fraction anywhere rounds the whole map in the
 *   same command.
 * - **Relations** (#1167) are not part of the model or of its connections: `capaRelaciones.ts`.
 */
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import Diagram from 'diagram-js';
import CommandInterceptor from 'diagram-js/lib/command/CommandInterceptor';
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementFactory from 'diagram-js/lib/core/ElementFactory';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import BendpointsModule from 'diagram-js/lib/features/bendpoints';
import type BendpointMove from 'diagram-js/lib/features/bendpoints/BendpointMove';
import ConnectModule from 'diagram-js/lib/features/connect';
import ContextPadModule from 'diagram-js/lib/features/context-pad';
import CreateModule from 'diagram-js/lib/features/create';
import EditorActionsModule from 'diagram-js/lib/features/editor-actions';
import type EditorActions from 'diagram-js/lib/features/editor-actions/EditorActions';
import GlobalConnectModule from 'diagram-js/lib/features/global-connect';
import KeyboardModule from 'diagram-js/lib/features/keyboard';
import type Keyboard from 'diagram-js/lib/features/keyboard/Keyboard';
import KeyboardMoveSelectionModule from 'diagram-js/lib/features/keyboard-move-selection';
import ModelingModule from 'diagram-js/lib/features/modeling';
import Modeling from 'diagram-js/lib/features/modeling/Modeling';
import MoveModule from 'diagram-js/lib/features/move';
import PaletteModule from 'diagram-js/lib/features/palette';
import ResizeModule from 'diagram-js/lib/features/resize';
import RulesModule from 'diagram-js/lib/features/rules';
import SelectionModule from 'diagram-js/lib/features/selection';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import KeyboardMoveModule from 'diagram-js/lib/navigation/keyboard-move';
import MoveCanvasModule from 'diagram-js/lib/navigation/movecanvas';
import ZoomScrollModule from 'diagram-js/lib/navigation/zoomscroll';
import { getClosure } from 'diagram-js/lib/util/Elements';
import DirectEditingModule from 'diagram-js-direct-editing';
import {
  linkPath, mapGeometry, newMapItemId, processesOf, serializeMap, shownName,
  type MapDocument, type MapFaultyItem, type MapGeometry, type MapLink, type MapNode, type MapPoint, type ProjectDocument,
  type KnownCatalogType, type MapTarget, MAP_COORDINATE, MAP_KINDS, MAP_OBJECT_TYPES,
} from '@lila-modeler/engine/project';
import { marcarBorradorDeMapa } from '../edicionEnCurso';
import { useLocale, useStrings } from '../i18n';
import { rotularMinimapa } from '../minimapa';
import { mapKey, type CanvasKeeper, type KeptCanvas } from '../useLienzos';
import { moduloMinimapa } from '../moduloMinimapa';
import { exportMap, reconciliar, type ElementosDelLienzo, type GeometriaDelLienzo, type ItemsDelMapa } from './exportMap';
import { idDeEnlace, idDeNodo, idDelMapa, importarMapa, trazado, type Rectangulo } from './importMap';
import { moduloMenuContextual } from './MapContextPad';
import type { DestinoObjeto } from './objetos';
import type { CatalogoPanel } from '../SelectorCatalogo';
import { SelectorVarios } from './SelectorVarios';
import { AvisosRelaciones } from './AvisosRelaciones';
import { CapaRelaciones } from './capaRelaciones';
import type { RelacionesDelMapa } from './useIndiceDeUsos';
import { esEtiquetaNueva, moduloPaleta, type ConfigDelModelado, type MapPalette, type TextosDelModelado } from './MapPalette';
import { esConexionMapa, esFiguraMapa, MapRenderer, type ConexionMapa, type ContextoDelMapa, type FiguraMapa, loQueDice } from './MapRenderer';
import { moduloReglas, movimientoDentro, puntoDentro } from './MapRules';

/** A shape or connection as the commands change it. */
type Figura = FiguraMapa & { x: number; y: number; width: number; height: number; nodo: MapNode; parent: Contenedor; children: Elemento[] };
type Conexion = ConexionMapa & { source: Figura; target: Figura; enlace: MapLink; parent: Contenedor };
type Elemento = Figura | Conexion;
/** The root or a shape: what holds children on the canvas. */
interface Contenedor { id: string; parent?: Contenedor | null; children: Elemento[] }

/** The geometry on the canvas, by map id (`exportMap`). Linear in elements. */
export function geometriaDelLienzo(registro: ElementRegistry): GeometriaDelLienzo {
  const rectangulos = new Map<string, Rectangulo>();
  const interiores = new Map<string, readonly MapPoint[]>();
  for (const el of registro.getAll() as unknown[]) {
    if (esFiguraMapa(el)) rectangulos.set(idDelMapa(el.id), { x: el.x, y: el.y, width: el.width, height: el.height });
    else if (esConexionMapa(el)) interiores.set(idDelMapa(el.id), el.waypoints.slice(1, -1));
  }
  return { rectangulos, interiores };
}

/** What the canvas holds beyond geometry (`reconciliar`), in the registry's order (new elements last). Linear. */
export function elementosDelLienzo(registro: ElementRegistry): ElementosDelLienzo {
  const nodos = new Map<string, { nodo: MapNode; padre: string | undefined }>();
  const enlaces = new Map<string, MapLink>();
  for (const el of registro.getAll() as unknown[]) {
    if (esFiguraMapa(el)) {
      const padre = (el as Figura).parent;
      nodos.set(idDelMapa(el.id), { nodo: el.nodo, padre: esFiguraMapa(padre) ? idDelMapa(padre.id) : undefined });
    } else if (esConexionMapa(el)) enlaces.set(idDelMapa(el.id), el.enlace);
  }
  return { nodos, enlaces };
}

/** The map's items in array order as the canvas holds them (#808): what `exportMap` writes. */
export class ModeloDelMapa implements ItemsDelMapa {
  nodes: readonly (MapNode | MapFaultyItem)[] = [];
  links: readonly (MapLink | MapFaultyItem)[] = [];
  private memoria: { nodes: ItemsDelMapa['nodes']; links: ItemsDelMapa['links']; geometria: MapGeometry } | undefined;

  /** `mapGeometry` of the items, computed once per change of them. */
  geometria(): MapGeometry {
    const m = this.memoria;
    if (m !== undefined && m.nodes === this.nodes && m.links === this.links) return m.geometria;
    const geometria = mapGeometry(this as unknown as MapDocument);
    this.memoria = { nodes: this.nodes, links: this.links, geometria };
    return geometria;
  }
}

/** Connections follow their ends along the § 2.4 path, through the inner waypoints they hold. */
class MapLayouter {
  layoutConnection(conexion: Conexion): MapPoint[] {
    return trazado(conexion.source, conexion.target, (conexion.waypoints ?? []).slice(1, -1)).puntos;
  }
}

interface ModelingDeMapa {
  moveElements(shapes: unknown[], delta: MapPoint, target?: unknown, hints?: unknown): void;
  createShape(shape: unknown, position: MapPoint, target: unknown, hints?: unknown): unknown;
  connect(source: unknown, target: unknown, attrs?: object, hints?: unknown): unknown;
  updateWaypoints(connection: unknown, waypoints: MapPoint[], hints?: unknown): void;
  resizeShape(shape: unknown, newBounds: Rectangulo, minBounds?: unknown, hints?: unknown): void;
  getHandlers(): Record<string, unknown>;
}
const ModelingBase = Modeling as unknown as { new (...args: unknown[]): ModelingDeMapa; $inject: string[] };

/** What the modelling reads from the canvas component: the texts and whether a map still fits § 2.1's 2 MiB. */
interface ConfigDelMapa extends ConfigDelModelado {
  readonly contexto: ContextoDelMapa;
  /** Whether the map with these items (the model's where absent) and these rectangles and inner waypoints (the canvas's where absent) still serialises within 2 MiB. */
  cabe(items: Partial<ItemsDelMapa>, lienzo?: Partial<GeometriaDelLienzo>): boolean;
  /** #796: a targeted process box activated (double-click, Enter). */
  activar?(nodo: MapNode): void;
  /** #1165: what an object box stands for, activated the same way; `undefined` when the shell does not take it. */
  objeto?(): ((destino: DestinoObjeto) => void) | undefined;
}

/**
 * #796: activates a box with a target, which Enter and double-click do instead of editing its name:
 * a process box, or an object box (RM-07 § 3) of a type of the registry. `false` for any other node.
 */
function activarNodoConDestino(config: ConfigDelMapa, nodo: MapNode, editando: boolean): boolean {
  const destino = nodo.target;
  if (nodo.kind === 'process' && destino !== undefined) {
    if (!editando) config.activar?.(nodo);
    return true;
  }
  const abrir = config.objeto?.();
  if (nodo.kind !== 'object' || destino === undefined || !('object' in destino) || !Object.hasOwn(MAP_OBJECT_TYPES, destino.type) || abrir === undefined) return false;
  if (!editando) abrir(destino);
  return true;
}

/** `items` with `nuevo` in place of the item of its id, or appended. Linear. */
function conItem<T extends { readonly id: string }>(items: readonly (T | MapFaultyItem)[], nuevo: T): (T | MapFaultyItem)[] {
  const i = items.findIndex((item) => !(item as { faulty?: unknown }).faulty && (item as T).id === nuevo.id);
  return i === -1 ? [...items, nuevo] : items.map((item, j) => (j === i ? nuevo : item));
}

/** `modeling` with the map's limits (see the module comment and `MapRules.ts`). */
class MapModeling extends ModelingBase {
  static override $inject = [...ModelingBase.$inject, 'mapaModelo', 'config.mapa'];
  private readonly modelo: ModeloDelMapa;
  private readonly config: ConfigDelMapa;

  constructor(...args: unknown[]) {
    super(...args.slice(0, ModelingBase.$inject.length));
    [this.modelo, this.config] = args.slice(ModelingBase.$inject.length) as [ModeloDelMapa, ConfigDelMapa];
  }

  override moveElements(shapes: unknown[], delta: MapPoint, target?: unknown, hints?: unknown): void {
    if (!movimientoDentro(shapes, delta)) return;
    // The drop target is a group or the root (`MapRules.ts` re-targets the drag); without one (the
    // arrow keys), every node keeps its parent.
    let destino = target ?? undefined;
    while (esFiguraMapa(destino) && destino.nodo.kind !== 'group') destino = (destino as Figura).parent;
    const { allShapes, enclosedConnections } = getClosure(shapes as never) as unknown as { allShapes: Record<string, Figura>; enclosedConnections: Record<string, Conexion> };
    if (destino !== undefined && Object.values(allShapes).includes(destino as Figura)) return;
    // A drop where it was is no gesture: no empty command on the stack.
    if (delta.x === 0 && delta.y === 0 && (destino === undefined || (shapes as Figura[]).every((f) => f.parent === destino))) return;
    // Refused before it runs when the moved map would not fit in 2 MiB (§ 2.1): once per gesture.
    const rectangulos = new Map<string, Rectangulo>();
    for (const f of Object.values(allShapes)) rectangulos.set(idDelMapa(f.id), { x: f.x + delta.x, y: f.y + delta.y, width: f.width, height: f.height });
    const interiores = new Map<string, readonly MapPoint[]>();
    for (const c of Object.values(enclosedConnections)) interiores.set(idDelMapa(c.id), c.waypoints.slice(1, -1).map((p) => ({ x: p.x + delta.x, y: p.y + delta.y })));
    let nodes = this.modelo.nodes;
    if (destino !== undefined) {
      const padre = esFiguraMapa(destino) ? idDelMapa(destino.id) : undefined;
      for (const f of shapes as Figura[]) {
        if (!esFiguraMapa(f) || f.parent === destino) continue;
        const { parent: _antes, ...sinPadre } = f.nodo;
        nodes = conItem(nodes, padre === undefined ? sinPadre : { ...sinPadre, parent: padre });
      }
    }
    if (!this.config.cabe({ nodes }, { rectangulos, interiores })) return;
    super.moveElements(shapes, delta, destino, hints);
  }

  /** Refused before it runs when the resized map would not fit in 2 MiB (§ 2.1). */
  override resizeShape(shape: unknown, newBounds: Rectangulo, minBounds?: unknown, hints?: unknown): void {
    if (!this.config.cabe({}, { rectangulos: new Map([[idDelMapa((shape as Figura).id), newBounds]]) })) return;
    super.resizeShape(shape, newBounds, minBounds, hints);
  }

  /** A new link: a fresh `link-<12>` id, `flow`, appended (`reconciliar`). */
  override connect(source: unknown, target: unknown, attrs?: object, hints?: unknown): unknown {
    // Whether it fits in 2 MiB is the rules' (`MapRules.ts`): a command never refuses half way.
    const id = newMapItemId('link');
    const enlace: MapLink = { id, kind: 'flow', from: idDelMapa((source as Figura).id), to: idDelMapa((target as Figura).id) };
    return super.connect(source, target, { ...attrs, id: idDeEnlace(id), enlace }, hints);
  }

  /**
   * Bend points within § 2.1 (rounded on write); the ends are laid out again (`MapaComandos`).
   * Refused when nothing changes once rounded, when § 2.4 could not draw the link through them
   * (§ 8.2: a gesture on the link never leaves it undrawn) or when the map would pass 2 MiB.
   */
  override updateWaypoints(connection: unknown, waypoints: MapPoint[], hints?: unknown): void {
    const interiores = waypoints.slice(1, -1);
    if (!interiores.every(puntoDentro)) return;
    const c = connection as Conexion;
    const redondos = interiores.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    const antes = c.waypoints.slice(1, -1);
    if (redondos.length === antes.length && redondos.every((p, i) => p.x === antes[i]!.x && p.y === antes[i]!.y)) return;
    if (!('points' in linkPath(c.source, c.target, redondos))) return;
    if (!this.config.cabe({}, { interiores: new Map([[idDelMapa(c.id), redondos]]) })) return;
    super.updateWaypoints(connection, waypoints, hints);
  }

  override getHandlers(): Record<string, unknown> {
    return { ...super.getHandlers(), 'mapa.redondear': RedondearMapa, 'mapa.modelo': CambiarModelo, 'mapa.ordenar': OrdenarMapa, 'mapa.nodo': CambiarNodo };
  }
}

const tamano = (v: number): number => Math.max(1, Math.round(v));
const entero = (v: number): boolean => Number.isInteger(v);

/** Whether anything on the canvas still holds a fraction (§ 2.2: the first edit rounds the whole map). */
function hayFracciones(registro: ElementRegistry): boolean {
  return (registro.getAll() as unknown[]).some((el) => (esFiguraMapa(el) && ![el.x, el.y, el.width, el.height].every(entero))
    || (esConexionMapa(el) && !el.waypoints.slice(1, -1).every((p) => entero(p.x) && entero(p.y))));
}

interface Cambio { readonly el: Figura | Conexion; readonly antes: Partial<Figura> | { waypoints: MapPoint[] } }

/** `mapa.redondear`: every rectangle and inner waypoint rounded (a size of 0 becomes 1), every link laid out again. */
class RedondearMapa {
  static $inject = ['elementRegistry'];
  constructor(private readonly registro: ElementRegistry) {}

  execute(contexto: { cambios?: Cambio[] }): unknown[] {
    const cambios: Cambio[] = [];
    const todos = this.registro.getAll() as unknown[];
    for (const el of todos) {
      if (!esFiguraMapa(el)) continue;
      const f = el as Figura;
      const r = { x: Math.round(f.x), y: Math.round(f.y), width: tamano(f.width), height: tamano(f.height) };
      if (r.x === f.x && r.y === f.y && r.width === f.width && r.height === f.height) continue;
      cambios.push({ el: f, antes: { x: f.x, y: f.y, width: f.width, height: f.height } });
      Object.assign(f, r);
    }
    for (const el of todos) {
      if (!esConexionMapa(el)) continue;
      const c = el as Conexion;
      const interiores = c.waypoints.slice(1, -1).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      const puntos = trazado(c.source, c.target, interiores).puntos;
      if (puntos.length === c.waypoints.length && puntos.every((p, i) => p.x === c.waypoints[i]!.x && p.y === c.waypoints[i]!.y)) continue;
      cambios.push({ el: c, antes: { waypoints: c.waypoints } });
      c.waypoints = puntos;
    }
    contexto.cambios = cambios;
    return cambios.map((c) => c.el);
  }

  revert(contexto: { cambios?: Cambio[] }): unknown[] {
    const cambios = contexto.cambios ?? [];
    for (const { el, antes } of [...cambios].reverse()) Object.assign(el, antes);
    return cambios.map((c) => c.el);
  }
}

/** `mapa.modelo` `{ nodes, links }`: the model's items replaced; each shape's `nodo` and connection's `enlace` follow it. */
class CambiarModelo {
  static $inject = ['mapaModelo', 'elementRegistry'];
  constructor(private readonly modelo: ModeloDelMapa, private readonly registro: ElementRegistry) {}

  execute(contexto: ItemsDelMapa & { antes?: ItemsDelMapa; elementos?: [Figura | Conexion, MapNode | MapLink][] }): unknown[] {
    contexto.antes = { nodes: this.modelo.nodes, links: this.modelo.links };
    this.modelo.nodes = contexto.nodes;
    this.modelo.links = contexto.links;
    const elementos: [Figura | Conexion, MapNode | MapLink][] = [];
    const geometria = this.modelo.geometria();
    for (const [id, nodo] of geometria.nodes) {
      const f = this.registro.get(idDeNodo(id)) as Figura | undefined;
      if (f !== undefined && f.nodo !== nodo) { elementos.push([f, f.nodo]); f.nodo = nodo; }
    }
    for (const { link } of geometria.links) {
      const c = this.registro.get(idDeEnlace(link.id)) as Conexion | undefined;
      if (c !== undefined && c.enlace !== link) { elementos.push([c, c.enlace]); c.enlace = link; }
    }
    contexto.elementos = elementos;
    return elementos.map(([el]) => el);
  }

  revert(contexto: { antes?: ItemsDelMapa; elementos?: [Figura | Conexion, MapNode | MapLink][] }): unknown[] {
    this.modelo.nodes = contexto.antes!.nodes;
    this.modelo.links = contexto.antes!.links;
    const elementos = contexto.elementos ?? [];
    for (const [el, antes] of [...elementos].reverse()) {
      if (esFiguraMapa(el)) (el as Figura).nodo = antes as MapNode;
      else (el as Conexion).enlace = antes as MapLink;
    }
    return elementos.map(([el]) => el);
  }
}

/** `mapa.nodo` `{ figura, nodo }`: a shape's `nodo` replaced (a name; target, colour, category from the node panel, #795). */
class CambiarNodo {
  execute(contexto: { figura: Figura; nodo: MapNode; antes?: MapNode }): unknown {
    contexto.antes = contexto.figura.nodo;
    contexto.figura.nodo = contexto.nodo;
    return contexto.figura;
  }

  revert(contexto: { figura: Figura; antes?: MapNode }): unknown {
    contexto.figura.nodo = contexto.antes!;
    return contexto.figura;
  }
}

/**
 * `mapa.ordenar`: the canvas in the model's order — each shape a child of the group the model nests
 * it in (`mapGeometry`'s effective parents), siblings in paint order, then the connections on the
 * root in array order. Only the containers whose children differ are touched. Linear.
 */
class OrdenarMapa {
  static $inject = ['mapaModelo', 'elementRegistry', 'canvas'];
  constructor(private readonly modelo: ModeloDelMapa, private readonly registro: ElementRegistry, private readonly canvas: Canvas) {}

  execute(contexto: { hijos?: [Contenedor, Elemento[]][]; padres?: [Elemento, Contenedor][] }): unknown[] {
    const raiz = this.canvas.getRootElement() as unknown as Contenedor;
    const geometria = this.modelo.geometria();
    const deseado = new Map<Contenedor, Elemento[]>([[raiz, []]]);
    const poner = (c: Contenedor, el: Elemento): void => { const l = deseado.get(c); if (l === undefined) deseado.set(c, [el]); else l.push(el); };
    for (const nodo of geometria.paintOrder) {
      const f = this.registro.get(idDeNodo(nodo.id)) as Figura | undefined;
      if (f === undefined) continue;
      const padre = geometria.parents.get(nodo.id);
      poner(padre === undefined ? raiz : this.registro.get(idDeNodo(padre)) as unknown as Contenedor, f);
    }
    for (const { link } of geometria.links) {
      const c = this.registro.get(idDeEnlace(link.id)) as Conexion | undefined;
      if (c !== undefined) poner(raiz, c);
    }
    const distintos: Contenedor[] = [];
    for (const c of [raiz, ...(this.registro.getAll() as unknown[]).filter(esFiguraMapa) as unknown as Contenedor[]]) {
      const quiero = deseado.get(c) ?? [];
      if (quiero.length !== c.children.length || quiero.some((el, i) => el !== c.children[i])) distintos.push(c);
    }
    contexto.hijos = distintos.map((c) => [c, [...c.children]]);
    contexto.padres = [];
    const nuevos: [Elemento, Contenedor][] = [];
    for (const c of distintos) for (const el of deseado.get(c) ?? []) if (el.parent !== c) { contexto.padres.push([el, el.parent]); nuevos.push([el, c]); }
    for (const [el, c] of nuevos) el.parent = c;
    for (const c of distintos) c.children.splice(0, c.children.length, ...(deseado.get(c) ?? []));
    return distintos.flatMap((c) => deseado.get(c) ?? []);
  }

  revert(contexto: { hijos?: [Contenedor, Elemento[]][]; padres?: [Elemento, Contenedor][] }): unknown[] {
    for (const [el, antes] of [...(contexto.padres ?? [])].reverse()) el.parent = antes;
    for (const [c, hijos] of contexto.hijos ?? []) c.children.splice(0, c.children.length, ...hijos);
    return (contexto.hijos ?? []).flatMap(([, hijos]) => hijos);
  }
}

/** The commands after which the canvas is rounded. */
const COMANDOS_QUE_REDONDEAN = ['elements.move', 'elements.create', 'shape.create', 'shape.resize', 'connection.create', 'connection.updateWaypoints'];

/** Whether `evento` is a bare key (no modifier). */
const sinModificadores = (evento: KeyboardEvent): boolean => !evento.ctrlKey && !evento.metaKey && !evento.altKey && !evento.shiftKey;

/**
 * The map's command hooks and keys: a moved element keeps its place among its siblings unless it
 * is dropped into another group; a deleted node's children go to its own parent first (§ 8.2); a
 * link whose bend points changed is laid out again (§ 2.4 rule 2); the rounding of § 2.2; after
 * every top-level command the model and the canvas order (see the module comment); ⌘A selects
 * every node; F2 and Enter edit a name.
 */
class MapaComandos extends CommandInterceptor {
  static override $inject = ['eventBus', 'commandStack', 'elementRegistry', 'keyboard', 'selection', 'modeling', 'mapaModelo', 'directEditing', 'config.mapa'];

  constructor(eventBus: EventBus, commandStack: CommandStack, registro: ElementRegistry, keyboard: Keyboard, selection: Selection,
    modeling: Modeling, modelo: ModeloDelMapa, edicion: { activate(el: unknown): boolean; isActive(): boolean }, config: ConfigDelMapa) {
    super(eventBus);
    this.preExecute(['shape.move', 'connection.move'], (evento: { context: { shape?: unknown; connection?: unknown; newParent?: unknown; newParentIndex?: number } }) => {
      const c = evento.context;
      const el = (c.shape ?? c.connection) as { parent: { children: unknown[] } };
      if ((c.newParent === undefined || c.newParent === null || c.newParent === false || c.newParent === el.parent) && typeof c.newParentIndex !== 'number') {
        c.newParentIndex = el.parent.children.indexOf(el);
      }
    });
    // Before diagram-js deletes a shape with its children: the children go to its parent.
    this.preExecute('shape.delete', (evento: { context: { shape: unknown } }) => {
      const figura = evento.context.shape;
      if (!esFiguraMapa(figura)) return;
      for (const hijo of [...(figura as Figura).children]) if (esFiguraMapa(hijo)) modeling.moveShape(hijo as never, { x: 0, y: 0 }, (figura as Figura).parent as never);
    });
    this.postExecuted('connection.updateWaypoints', 1500, (evento: { context: { connection: unknown } }) => {
      modeling.layoutConnection(evento.context.connection as never, {});
    });
    this.postExecuted(COMANDOS_QUE_REDONDEAN, () => {
      if (hayFracciones(registro)) commandStack.execute('mapa.redondear', {});
    });
    // After every top-level command (a nested one is part of it; undo and redo replay what it did).
    const pila = commandStack as unknown as { _currentExecution: { actions: { context: unknown }[] } };
    eventBus.on('commandStack.postExecuted', (evento: { context: unknown }) => {
      if (pila._currentExecution.actions[0]?.context !== evento.context) return;
      const items = reconciliar(modelo, elementosDelLienzo(registro));
      if (items.nodes !== modelo.nodes || items.links !== modelo.links) commandStack.execute('mapa.modelo', items);
      commandStack.execute('mapa.ordenar', {});
    });
    eventBus.on('editorActions.init', (evento: { editorActions: EditorActions }) => {
      evento.editorActions.register({ selectElements: () => { selection.select((registro.getAll() as unknown[]).filter(esFiguraMapa) as never); } });
    });
    keyboard.addListener((contexto: { keyEvent: KeyboardEvent }) => {
      const tecla = contexto.keyEvent;
      if (keyboard.isCmd(tecla) && keyboard.isKey(['a', 'A'], tecla)) {
        selection.select((registro.getAll() as unknown[]).filter(esFiguraMapa) as never);
        return true;
      }
      // F2 reaches here only without the shell (its F2 calls `MapCanvasHandle.renombrar`).
      if (tecla.defaultPrevented || !sinModificadores(tecla) || (tecla.key !== 'F2' && tecla.key !== 'Enter')) return undefined;
      const [unico, ...otros] = selection.get() as unknown[];
      if (!esFiguraMapa(unico) || otros.length > 0) return undefined;
      // Enter on a node with a target opens it (#796); F2 still edits its name.
      if (tecla.key === 'Enter' && activarNodoConDestino(config, unico.nodo, edicion.isActive())) return true;
      edicion.activate(unico);
      return true;
    });
  }
}

const FUENTE = 'Archivo, Helvetica, Arial, sans-serif';

/**
 * Names edited in place (`diagram-js-direct-editing`, RM-02 § 15.2 item 11): a label's text from
 * its corner, a group's at its top left, a process's centred. A committed name is one `mapa.nodo`
 * command; on a targeted process it is the user's own `name`, the `target` kept (§ 2.2), and the
 * target's name it starts from is never copied into it. A label committed empty is refused (an
 * existing one keeps its text; a new one, `MapPalette.ts`, is not created); a group or process
 * committed empty loses its `name`. A name that would take the map past 2 MiB is refused (§ 2.1).
 * #1046: a name typed and not committed yet makes the project unsaved (`marcarBorradorDeMapa`).
 */
class EdicionDeNombres {
  static $inject = ['directEditing', 'canvas', 'commandStack', 'modeling', 'elementFactory', 'eventBus', 'mapaModelo', 'config.mapa'];

  constructor(
    edicion: { registerProvider(p: object): void; activate(el: unknown): boolean; isActive(): boolean; complete(): void; getValue(): string },
    private readonly canvas: Canvas,
    private readonly pila: CommandStack,
    private readonly modeling: Modeling,
    private readonly fabrica: ElementFactory,
    eventBus: EventBus,
    private readonly modelo: ModeloDelMapa,
    private readonly config: ConfigDelMapa,
  ) {
    edicion.registerProvider(this);
    // #796: a double-click on a targeted process box opens what it targets; on any other node it edits the name.
    eventBus.on('element.dblclick', (evento: { element: unknown }) => {
      const el = evento.element;
      if (!esFiguraMapa(el)) return;
      if (!activarNodoConDestino(config, el.nodo, edicion.isActive())) edicion.activate(el);
    });
    eventBus.on(['canvas.viewbox.changing', 'drag.init', 'element.mousedown'], () => { if (edicion.isActive()) edicion.complete(); });
    let abierta: { element: FiguraMapa; context: { text: string } } | undefined;
    eventBus.on('directEditing.activate', (evento: { active: typeof abierta }) => { abierta = evento.active; });
    canvas.getContainer().addEventListener('input', () => {
      if (abierta !== undefined) marcarBorradorDeMapa(this, this.conTexto(abierta.element, edicion.getValue(), abierta.context.text) !== undefined);
    });
    eventBus.on(['directEditing.deactivate', 'diagram.clear', 'diagram.destroy'], () => { abierta = undefined; marcarBorradorDeMapa(this, false); });
  }

  activate(el: unknown): object | null {
    if (!esFiguraMapa(el)) return null;
    const nodo = el.nodo;
    const zoom = this.canvas.zoom();
    const centrado = nodo.kind === 'process' || nodo.kind === 'object';
    const mostrado = centrado && nodo.target !== undefined ? shownName(this.config.contexto.documento, nodo) : undefined;
    // Only a name that resolves is offered: an id typed over would be stored, and a person's shown (RM-07 § 19).
    const texto = nodo.name ?? (mostrado?.target?.resolved === true ? mostrado.name : '');
    const margen = nodo.kind === 'label' ? 0 : 8 * zoom;
    return {
      bounds: this.canvas.getAbsoluteBBox(el as never),
      text: texto,
      style: { fontFamily: FUENTE, fontSize: `${12 * zoom}px`, lineHeight: 1.2, paddingTop: `${margen}px`, paddingBottom: `${margen}px`, paddingLeft: `${margen}px`, paddingRight: `${margen}px`, textAlign: centrado ? 'center' : 'left' },
      options: { centerVertically: centrado, resizable: false, autoResize: false },
    };
  }

  /** The node that committing `texto` writes, or `undefined` when it writes nothing. */
  private conTexto(el: FiguraMapa, texto: string, anterior: string): MapNode | undefined {
    const nodo = el.nodo;
    if (texto === anterior && !esEtiquetaNueva(el)) return undefined;
    if (texto.trim() !== '') return { ...nodo, name: texto };
    if (nodo.kind === 'label' || !Object.hasOwn(nodo, 'name')) return undefined;
    const { name: _nombre, ...resto } = nodo;
    return resto;
  }

  update(el: FiguraMapa, texto: string, anterior: string): void {
    const nuevo = this.conTexto(el, texto, anterior);
    if (nuevo === undefined) return;
    if (esEtiquetaNueva(el)) {
      // The create rule saw the label without its name; checked with the longest coordinates, as the rule does.
      if (!this.config.cabe({ nodes: [...this.modelo.nodes, { ...nuevo, x: -MAP_COORDINATE, y: -MAP_COORDINATE, ...(esFiguraMapa(el.nueva.padre) ? { parent: idDelMapa(el.nueva.padre.id) } : {}) }] })) return;
      this.modeling.createShape(this.fabrica.createShape({ id: el.id, nodo: nuevo, width: el.width, height: el.height }) as never, el.nueva.posicion, el.nueva.padre as never);
      return;
    }
    if (!this.config.cabe({ nodes: conItem(this.modelo.nodes, nuevo) })) return;
    this.pila.execute('mapa.nodo', { figura: el, nodo: nuevo });
  }
}

/**
 * A drag from the middle of a link's segment adds a bend point there, as from anywhere else on it:
 * diagram-js's segment move is for right-angled connections and would shift the whole segment.
 */
class InsertarCodo {
  static $inject = ['bendpointMove'];
  constructor(private readonly codos: BendpointMove) {}

  start(evento: unknown, conexion: unknown, indice: number): unknown {
    return this.codos.start(evento as never, conexion as never, indice, true);
  }
}

const moduloMapa = {
  __init__: ['mapRenderer', 'mapaComandos', 'edicionDeNombres'],
  mapRenderer: ['type', MapRenderer],
  mapaComandos: ['type', MapaComandos],
  edicionDeNombres: ['type', EdicionDeNombres],
  mapaModelo: ['type', ModeloDelMapa],
  layouter: ['type', MapLayouter],
  modeling: ['type', MapModeling],
  connectionSegmentMove: ['type', InsertarCodo],
};

/**
 * The map canvas's diagram-js modules, in one place: the core comes with `Diagram`; #808 adds the
 * palette, context pad, rules, resize, bend points, connect and direct editing.
 */
export const MODULOS_MAPA = [
  SelectionModule, MoveModule, ModelingModule, ZoomScrollModule, MoveCanvasModule,
  KeyboardModule, KeyboardMoveModule, KeyboardMoveSelectionModule, EditorActionsModule,
  RulesModule, CreateModule, PaletteModule, ContextPadModule, ConnectModule, GlobalConnectModule, ResizeModule, BendpointsModule,
  DirectEditingModule, moduloMinimapa, moduloMapa, moduloReglas, moduloPaleta, moduloMenuContextual,
];

/** What the shell can do with the canvas (`ref`). */
export interface MapCanvasHandle {
  deshacer(): void;
  rehacer(): void;
  /** Gives the canvas the keyboard focus. */
  enfocar(): void;
  /** Edits the name of the one selected node in place (F2, `App.tsx`). */
  renombrar(): void;
  /**
   * #795: the node `id` with `cambio` applied to it as the canvas holds it, as one undoable
   * `mapa.nodo` command. `false`, and nothing written, when `cambio` hands back the same object, the
   * node is not drawn, or the map would no longer fit in 2 MiB (RM-02 § 2.1).
   */
  cambiarNodo(id: string, cambio: (nodo: MapNode) => MapNode): boolean;
  /** #795: selects the drawn node or link `id` and scrolls it into view; `false` when it is not drawn. */
  seleccionar(id: string): boolean;
  /**
   * #1168 (*Put on the map*): a box for `destino` as one command, placed as the object tools place
   * theirs; the selection and the focus stay. A text, and nothing placed, when it cannot.
   */
  ponerEnMapa(destino: MapTarget): string | null;
  /** The diagram-js instance, for what builds on this canvas and the tests. */
  diagrama(): Diagram | null;
}

export interface MapCanvasProps {
  /** The repository as the canvas shows it: targets are resolved against it. */
  documento: ProjectDocument;
  mapa: MapDocument;
  /** The theme's scheme (RM-02 § 2.6). */
  canvas: 'light' | 'dark';
  /** Changes with the theme (the token values included): the map is painted again. */
  tema: unknown;
  /** The map after each command, undo or redo, to store as it is (`revision` untouched). */
  onCambio(mapa: MapDocument): void;
  /** #795: the map ids of the selected nodes and links, on every change of the selection. */
  onSeleccion?: ((ids: readonly string[]) => void) | undefined;
  /** #796: a process box with a target activated (double-click, or Enter on the one selected node). */
  onActivar?: ((nodo: MapNode) => void) | undefined;
  /** #1165: an object box with a target activated the same way. Without it, Enter and double-click edit its name. */
  onObjeto?: ((destino: DestinoObjeto) => void) | undefined;
  /** #1166: what the object tools pick from and create in. Without it the palette offers none. */
  catalogo?: CatalogoPanel | undefined;
  /** #1167: the relations and numbers of this map (`useIndiceDeUsos`). Without it the canvas draws none. */
  relaciones?: RelacionesDelMapa | undefined;
  /**
   * #796: what the shell asks of this canvas once it has drawn the map: select the node `nodo`
   * («On maps»), give the canvas the keyboard focus (a keyboard navigation landed here). Applied
   * once per request object, after the load: a canvas that comes back does not do it again.
   */
  pedido?: { readonly nodo?: string; readonly enfocar?: boolean } | undefined;
  ref?: Ref<MapCanvasHandle>;
  /** #1098: keeps the diagram while nothing draws it; without one it is destroyed on unmount. */
  keeper?: CanvasKeeper | undefined;
}

/** Selects the drawn node or link `id` on `d` and scrolls it into view; `false` when it is not drawn. */
function seleccionarEn(d: Diagram | null, id: string): boolean {
  const registro = d?.get<ElementRegistry>('elementRegistry');
  const el = registro?.get(idDeNodo(id)) ?? registro?.get(idDeEnlace(id));
  if (d === null || d === undefined || (!esFiguraMapa(el) && !esConexionMapa(el))) return false;
  d.get<Selection>('selection').select(el as never);
  try { d.get<Canvas>('canvas').scrollToElement(el as never); } catch { /* a canvas without a size (hidden, jsdom) does not scroll */ }
  return true;
}

/** A design token resolved to a colour right now (`--diagram-fill`…). */
const token = (nombre: string): string => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
const coloresDelTema = (): ContextoDelMapa['colores'] => ({ fill: token('--diagram-fill') || '#FFFFFF', stroke: token('--diagram-stroke') || '#000000', label: token('--diagram-label') || '#000000' });

/** The names the canvas shows from the document: a change repaints it. */
function firmaDeNombres(documento: ProjectDocument): string {
  return JSON.stringify([processesOf(documento).map((p) => [p.id ?? '', p.name]), (documento.maps ?? []).map((m) => [m.id, m.name]),
    // #1164: an object node shows its object's name, which the catalog panel changes over the canvas.
    (documento.catalog ?? []).map((o) => [o.id, o.name])]);
}

/** Where the history stands against the map it was given: back at `posicionLimpia` the canvas is `limpio`. */
interface Estado {
  /** The map exports are written over (its own fields, unknown fields, faulty items). */
  base: MapDocument;
  limpio: MapDocument;
  posicion: number;
  posicionLimpia: number;
  /** The last map handed to `onCambio`, or the one imported. */
  emitido: MapDocument;
}

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 4;

/** #1166: the type whose picker is open, and its objects on the map already. */
interface Eligiendo { readonly tipo: string; readonly enElMapa: ReadonlySet<string> }

/** #1098: one diagram and what its listeners read, as `CanvasKeeper` holds it. */
interface Sesion extends KeptCanvas {
  readonly diagrama: React.MutableRefObject<Diagram | null>;
  readonly estado: React.MutableRefObject<Estado | null>;
  readonly contexto: React.MutableRefObject<ContextoDelMapa>;
  readonly textos: React.MutableRefObject<TextosDelModelado>;
  readonly config: React.MutableRefObject<ConfigDelMapa | null>;
  readonly alCambiar: React.MutableRefObject<MapCanvasProps['onCambio']>;
  readonly alSeleccionar: React.MutableRefObject<MapCanvasProps['onSeleccion']>;
  readonly alActivar: React.MutableRefObject<MapCanvasProps['onActivar']>;
  readonly alAbrirObjeto: React.MutableRefObject<MapCanvasProps['onObjeto']>;
  /** #1166: the object types of the palette, the words of a refusal, and what opens the picker of a type. */
  readonly herramientas: React.MutableRefObject<readonly { type: string; nombre: string }[]>;
  readonly rechazos: React.MutableRefObject<ReturnType<ConfigDelMapa['rechazos']>>;
  readonly alElegir: React.MutableRefObject<(eligiendo: Eligiendo) => void>;
  /** #1167: the layer of the relations, and whether its switch is on. */
  readonly capa: React.MutableRefObject<CapaRelaciones | null>;
  conLineas: boolean;
  readonly inicial: React.MutableRefObject<MapDocument>;
  /** The element the diagram is drawn in. */
  nodo: HTMLDivElement | null;
  /** The last `pedido` done. */
  pedido: MapCanvasProps['pedido'];
}

function nuevaSesion(contexto: ContextoDelMapa, mapa: MapDocument): Sesion {
  return {
    diagrama: { current: null }, estado: { current: null }, contexto: { current: contexto },
    textos: { current: undefined as unknown as TextosDelModelado }, config: { current: null },
    // Written on every render, before anything reads them.
    alCambiar: { current: undefined as unknown as MapCanvasProps['onCambio'] }, alSeleccionar: { current: undefined }, alActivar: { current: undefined },
    alAbrirObjeto: { current: undefined }, herramientas: { current: [] },
    rechazos: { current: undefined as unknown as ReturnType<ConfigDelMapa['rechazos']> }, alElegir: { current: () => {} },
    capa: { current: null }, conLineas: true,
    inicial: { current: mapa }, nodo: null, pedido: undefined, destroy: () => {},
  };
}

export function MapCanvas({ documento, mapa, canvas, tema, onCambio, onSeleccion, onActivar, onObjeto, catalogo, relaciones, pedido, ref, keeper }: MapCanvasProps): React.JSX.Element {
  const S = useStrings();
  const locale = useLocale();
  const contenedor = useRef<HTMLDivElement>(null);
  // #1098: what belongs to the diagram, not to this mount: a canvas set aside comes back with it.
  const [sesion] = useState(() => keeper?.find<Sesion>(mapKey(mapa.id)) ?? nuevaSesion({ documento, canvas, colores: coloresDelTema(), locale, dicho: new WeakMap() }, mapa));
  const { diagrama, estado, contexto, config, alCambiar, alSeleccionar, alActivar, alAbrirObjeto, herramientas, rechazos, alElegir, capa, inicial } = sesion;
  contexto.current.documento = documento;
  contexto.current.locale = locale;
  const listas = relaciones?.estado === 'listas' ? relaciones.relaciones : undefined;
  contexto.current.relaciones = listas;
  // #1167: a switch of this canvas only: nothing is stored and no export changes.
  const [conLineas, setConLineas] = useState(sesion.conLineas);
  sesion.conLineas = conLineas;
  const textos = sesion.textos;
  textos.current = S.mapas.modelado;
  // #1166: the types the map's kind offers, and the one whose picker is open.
  const tipos = catalogo !== undefined && mapa.kind !== undefined && Object.hasOwn(MAP_KINDS, mapa.kind)
    ? MAP_KINDS[mapa.kind]!.objectTypes.filter((t) => Object.hasOwn(MAP_OBJECT_TYPES, t)) : [];
  herramientas.current = tipos.map((type) => ({ type, nombre: MAP_OBJECT_TYPES[type]!.names[locale] }));
  rechazos.current = S.mapas;
  const [eligiendo, setEligiendo] = useState<Eligiendo | null>(null);
  // The diagram outlives this mount: the picker it opens is that of the one on screen.
  alElegir.current = setEligiendo;
  config.current ??= {
    herramientas: () => herramientas.current,
    rechazos: () => rechazos.current,
    elegirObjetos: (tipo) => {
      const enElMapa = new Set<string>();
      for (const n of diagrama.current?.get<ModeloDelMapa>('mapaModelo').nodes ?? []) {
        const destino = (n as { faulty?: unknown }).faulty ? undefined : (n as MapNode).target;
        if (destino !== undefined && 'object' in destino && destino.type === tipo) enElMapa.add(destino.object);
      }
      alElegir.current({ tipo, enElMapa });
    },
    contexto: contexto.current,
    textos: () => textos.current,
    activar: (nodo) => alActivar.current?.(nodo),
    objeto: () => alAbrirObjeto.current,
    cabe: (items, lienzo) => {
      const e = estado.current;
      const d = diagrama.current;
      if (e === null || d === null) return true;
      const modelo = d.get<ModeloDelMapa>('mapaModelo');
      const { rectangulos, interiores } = geometriaDelLienzo(d.get<ElementRegistry>('elementRegistry'));
      const con = <T,>(base: ReadonlyMap<string, T>, cambios?: ReadonlyMap<string, T>): ReadonlyMap<string, T> => (cambios === undefined ? base : new Map([...base, ...cambios]));
      try {
        serializeMap(exportMap(e.base, { rectangulos: con(rectangulos, lienzo?.rectangulos), interiores: con(interiores, lienzo?.interiores), nodes: items.nodes ?? modelo.nodes, links: items.links ?? modelo.links }));
        return true;
      } catch {
        return false;
      }
    },
  };
  alCambiar.current = onCambio;
  alSeleccionar.current = onSeleccion;
  alActivar.current = onActivar;
  alAbrirObjeto.current = onObjeto;

  useImperativeHandle(ref, () => ({
    deshacer: () => { const pila = diagrama.current?.get<CommandStack>('commandStack'); if (pila?.canUndo()) pila.undo(); },
    rehacer: () => { const pila = diagrama.current?.get<CommandStack>('commandStack'); if (pila?.canRedo()) pila.redo(); },
    enfocar: () => { diagrama.current?.get<Canvas>('canvas').focus(); },
    renombrar: () => {
      const d = diagrama.current;
      const [unico, ...otros] = d?.get<Selection>('selection').get() ?? [];
      if (esFiguraMapa(unico) && otros.length === 0) d!.get<{ activate(el: unknown): boolean }>('directEditing').activate(unico);
    },
    cambiarNodo: (id, cambio) => {
      const d = diagrama.current;
      const figura = d?.get<ElementRegistry>('elementRegistry').get(idDeNodo(id));
      if (d === null || d === undefined || !esFiguraMapa(figura)) return false;
      const nuevo = cambio(figura.nodo);
      if (nuevo === figura.nodo || !config.current!.cabe({ nodes: conItem(d.get<ModeloDelMapa>('mapaModelo').nodes, nuevo) })) return false;
      d.get<CommandStack>('commandStack').execute('mapa.nodo', { figura, nodo: nuevo });
      return true;
    },
    seleccionar: (id) => seleccionarEn(diagrama.current, id),
    ponerEnMapa: (destino) => diagrama.current?.get<MapPalette>('mapPalette').poner([destino], false) ?? null,
    diagrama: () => diagrama.current,
  }), []);

  /** Empties the canvas and draws `m` on it, with a new history. */
  const cargar = (d: Diagram, m: MapDocument): void => {
    d.clear();
    importarMapa({ canvas: d.get('canvas'), elementFactory: d.get('elementFactory') }, m);
    Object.assign(d.get<ModeloDelMapa>('mapaModelo'), { nodes: m.nodes, links: m.links });
    d.get<CommandStack>('commandStack').clear();
    estado.current = { base: m, limpio: m, posicion: 0, posicionLimpia: 0, emitido: m };
  };

  useEffect(() => {
    const container = contenedor.current;
    if (container === null) return;
    const clave = mapKey(inicial.current.id);
    /** Sizes follow `container` while it is on screen; unmounted, the keeper says what happens to the diagram. */
    const montar = (d: Diagram): (() => void) => {
      sesion.nodo = container;
      keeper?.hold(clave, sesion);
      const observador = typeof ResizeObserver === 'undefined' ? null
        : new ResizeObserver(() => { if (container.clientWidth > 0 && container.clientHeight > 0) d.get<Canvas>('canvas').resized(); });
      observador?.observe(container);
      return () => {
        observador?.disconnect();
        if (keeper === undefined) sesion.destroy();
        else keeper.letGo(clave, sesion);
      };
    };
    // #1098: set aside: the same diagram, moved here.
    if (diagrama.current !== null) {
      if (sesion.nodo !== null && sesion.nodo !== container) {
        container.append(...sesion.nodo.childNodes);
        diagrama.current.get<Canvas>('canvas').resized();
      }
      return montar(diagrama.current);
    }
    sesion.pedido = undefined;
    const d = new Diagram({ canvas: { container }, modules: MODULOS_MAPA, minimap: { open: true }, mapa: config.current } as never);
    diagrama.current = d;
    capa.current = new CapaRelaciones(d, () => d.get<ModeloDelMapa>('mapaModelo').geometria().nodes);
    cargar(d, inicial.current);
    const lienzo = d.get<Canvas>('canvas');
    // At 100 %, the map's top left corner 20 units in (a drag of 40 px moves a node by 40).
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      const caja = lienzo.viewbox().inner;
      if (caja.width > 0 || caja.height > 0) lienzo.viewbox({ x: caja.x - 20, y: caja.y - 20, width: container.clientWidth, height: container.clientHeight });
    }
    const eventos = d.get<EventBus>('eventBus');
    eventos.on('selection.changed', (evento: { newSelection: unknown[] }) => {
      alSeleccionar.current?.(evento.newSelection.filter((el) => esFiguraMapa(el) || esConexionMapa(el)).map((el) => idDelMapa((el as { id: string }).id)));
    });
    eventos.on('commandStack.changed', (evento: { trigger: string }) => {
      const e = estado.current;
      if (e === null || evento.trigger === 'clear') return;
      // A command below the clean point drops the redo branch it was on: that state is gone for good.
      if (evento.trigger === 'execute' && e.posicion < e.posicionLimpia) e.posicionLimpia = -1;
      e.posicion += evento.trigger === 'undo' ? -1 : 1;
      const modelo = d.get<ModeloDelMapa>('mapaModelo');
      e.emitido = e.posicion === e.posicionLimpia ? e.limpio
        : exportMap(e.base, { ...geometriaDelLienzo(d.get<ElementRegistry>('elementRegistry')), nodes: modelo.nodes, links: modelo.links });
      alCambiar.current(e.emitido);
    });
    // The minimap writes its header in English on every fold (as on the BPMN canvas, `Modeler.tsx`).
    const alPlegar = ({ open }: { open: boolean }): void => { rotularMinimapa(lienzo.getContainer().querySelector('.djs-minimap .toggle'), open); };
    eventos.on('minimap.toggle', alPlegar);
    alPlegar({ open: container.querySelector('.djs-minimap')?.classList.contains('open') === true });
    sesion.destroy = () => {
      // A canvas shown again starts with nothing selected (#795).
      alSeleccionar.current?.([]);
      d.destroy();
      diagrama.current = null;
      estado.current = null;
    };
    return montar(d);
  }, []);

  // #796: after the load above (declared after it, so it runs after it on every mount, StrictMode's
  // second one included) and for every new request.
  useEffect(() => {
    const d = diagrama.current;
    // #1098: a canvas that comes back does not do a request it has done: the selection is as it was left.
    if (pedido === undefined || d === null || pedido === sesion.pedido) return;
    sesion.pedido = pedido;
    if (pedido.nodo !== undefined) seleccionarEn(d, pedido.nodo);
    if (pedido.enfocar === true) d.get<Canvas>('canvas').focus();
  }, [pedido]);

  // The map from the shell: what this canvas handed up is ignored; the same nodes and links under
  // other map fields (a rename, a save's revision) are adopted as the clean state; anything else is
  // drawn again with a new history.
  useEffect(() => {
    const e = estado.current;
    const d = diagrama.current;
    if (e === null || d === null || mapa === e.emitido) return;
    if (mapa.nodes === e.emitido.nodes && mapa.links === e.emitido.links) {
      Object.assign(e, { base: mapa, limpio: mapa, posicionLimpia: e.posicion, emitido: mapa });
      return;
    }
    cargar(d, mapa);
    capa.current?.pintar();
  }, [mapa]);

  const repintar = (): void => {
    const d = diagrama.current;
    if (d === null) return;
    d.get<EventBus>('eventBus').fire('elements.changed', { elements: d.get<ElementRegistry>('elementRegistry').filter((el) => el.parent != null) });
  };
  useEffect(() => {
    contexto.current.canvas = canvas;
    contexto.current.colores = coloresDelTema();
    repintar();
    capa.current?.colorear(contexto.current.colores);
    // `tema` is only the repaint trigger: the tokens are read from the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, tema]);
  const firma = useMemo(() => firmaDeNombres(documento), [documento]);
  // The language too: an object box says its type (#1165). One repaint for the two.
  useEffect(repintar, [firma, locale]);
  // #1167: the lines, then the boxes whose numbers changed. After the canvas has the map they are of.
  useEffect(() => {
    const d = diagrama.current;
    if (d === null) return;
    capa.current?.pintar({ relaciones: listas, visibles: conLineas, colores: contexto.current.colores });
    const registro = d.get<ElementRegistry>('elementRegistry');
    const graficos = d.get<{ update(tipo: 'shape', el: unknown, gfx: unknown): void }>('graphicsFactory');
    const cambiadas: object[] = [];
    for (const el of registro.getAll() as unknown[]) {
      if (!esFiguraMapa(el) || el.nodo.kind !== 'object') continue;
      // Against what the box last drew, so a detach, another target or an undo are seen too.
      if (loQueDice(contexto.current.documento, el.nodo, listas) !== (contexto.current.dicho?.get(el) ?? '')) cambiadas.push(el);
    }
    // Drawn in turns: a map of 2,000 boxes would hold the page.
    let i = 0;
    let turno: ReturnType<typeof setTimeout> | undefined;
    const dibujar = (): void => {
      for (const hasta = performance.now() + 30; i < cambiadas.length && performance.now() < hasta; i++) {
        const el = cambiadas[i]!;
        // Gone with its canvas, or deleted meanwhile.
        const gfx = diagrama.current === d ? registro.getGraphics(el as never) : undefined;
        if (gfx === undefined) continue;
        graficos.update('shape', el, gfx);
      }
      if (i < cambiadas.length) turno = setTimeout(dibujar);
    };
    dibujar();
    return () => clearTimeout(turno);
  }, [listas, conLineas]);
  useEffect(() => {
    const minimapa = contenedor.current?.querySelector('.djs-minimap');
    rotularMinimapa(minimapa?.querySelector('.toggle'), minimapa?.classList.contains('open') === true);
    // The palette writes its entries again in the new language (the context pad does on each open).
    diagrama.current?.get<EventBus>('eventBus').fire('i18n.changed');
    // And when the map's kind changes its tools.
  }, [locale, tipos.join()]);

  /** #1166: closes the picker; the focus goes back to its tool, or to the canvas once it placed. */
  const cerrarSelector = (tipo: string, colocado: boolean): void => {
    flushSync(() => setEligiendo(null));
    // The second click of a double click on the dialog's button falls on what was behind it.
    const tragar = (e: MouseEvent): void => { if (e.detail > 1) { e.preventDefault(); e.stopPropagation(); } };
    for (const tipoDeEvento of ['mousedown', 'click', 'dblclick'] as const) {
      document.addEventListener(tipoDeEvento, tragar, true);
      setTimeout(() => document.removeEventListener(tipoDeEvento, tragar, true), 500);
    }
    if (colocado) diagrama.current?.get<Canvas>('canvas').focus();
    else contenedor.current?.querySelector<HTMLElement>(`.lila-mapa-objeto-${tipo}`)?.focus();
  };

  const zoom = (factor: number | 'ajustar'): void => {
    const lienzo = diagrama.current?.get<Canvas>('canvas');
    const caja = contenedor.current;
    if (lienzo === undefined || caja === null || caja.clientWidth <= 0 || caja.clientHeight <= 0) return;
    if (factor === 'ajustar') lienzo.zoom('fit-viewport', 'auto' as never);
    else lienzo.zoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, lienzo.zoom() * factor)), 'auto' as never);
  };

  return (
    <section className="mapa" aria-labelledby="mapa-titulo">
      <h2 id="mapa-titulo" className="mapa-titulo">{mapa.name}</h2>
      {relaciones !== undefined && (
        <div className="mapa-relaciones">
          <label><input type="checkbox" checked={conLineas} onChange={(e) => setConLineas(e.target.checked)} /> {S.mapas.relaciones.mostrar}</label>
          <AvisosRelaciones de={relaciones} anunciar />
        </div>
      )}
      <div ref={contenedor} className="lienzo lienzo-mapa" role="group" aria-label={S.mapas.lienzo(mapa.name)} />
      <div className="zoom">
        <button type="button" className="boton icono" aria-label={S.app.acercar} title={S.app.acercar} onClick={() => zoom(1.2)}>+</button>
        <button type="button" className="boton icono" aria-label={S.app.alejar} title={S.app.alejar} onClick={() => zoom(1 / 1.2)}>−</button>
        <button type="button" className="boton icono" aria-label={S.app.ajustarPantalla} title={S.app.ajustarPantalla} onClick={() => zoom('ajustar')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </button>
      </div>
      {eligiendo !== null && catalogo !== undefined && tipos.includes(eligiendo.tipo) && (
        <SelectorVarios tipo={eligiendo.tipo as KnownCatalogType} catalogo={catalogo} enElMapa={eligiendo.enElMapa}
          onColocar={(ids) => {
            const rechazo = diagrama.current?.get<MapPalette>('mapPalette').colocar(eligiendo.tipo, ids) ?? null;
            if (rechazo === null) cerrarSelector(eligiendo.tipo, true);
            return rechazo;
          }}
          onCerrar={() => cerrarSelector(eligiendo.tipo, false)} />
      )}
    </section>
  );
}
