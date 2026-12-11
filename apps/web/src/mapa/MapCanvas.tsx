/**
 * The map canvas (#794, RM-02 § 15: diagram-js directly): a diagram-js `Diagram` whose source of
 * truth is the map JSON — selection, move, zoom and scroll, keyboard, undo/redo and the app's
 * minimap. It is loaded with its own `import()` the first time a map is shown (`App.tsx`), and
 * `MapView` stays the read-only fallback.
 *
 * - **Import** (`importMap.ts`): nodes in paint order as nested shapes, links as connections along
 *   the § 2.4 path; **render** (`MapRenderer.ts`); **export** (`exportMap.ts`): the read map with
 *   the canvas's geometry, rounded.
 * - **Commands → JSON** (`alCambiarPila` below, the one place): after each command, undo or redo the
 *   map is exported and handed to `onCambio`; back at the state it was read in (or last adopted),
 *   the very object it was given is handed back, so an untouched map stays the same object (§ 2.5)
 *   and the document is clean again. Nothing is exported on mouse moves.
 * - **History** is this canvas's `commandStack`: it ends when the map is left (§ 15.2 item 8: the
 *   component unmounts), and when the map changes under it (a process delete detaching its nodes).
 *   A change of the map's own fields only (a rename, the revision a save gives it) keeps it.
 * - **What part a allows** (`MODULOS_MAPA`, the one module list; #808 adds palette, context pad,
 *   rules, resize, bend points and direct editing there): moving keeps every node's parent and its
 *   place among its siblings; a move that would take a coordinate outside ±1,000,000 is refused
 *   (§ 2.1); the first move of a map with fractions rounds it whole in the same command (§ 2.2).
 */
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import Diagram from 'diagram-js';
import CommandInterceptor from 'diagram-js/lib/command/CommandInterceptor';
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import EditorActionsModule from 'diagram-js/lib/features/editor-actions';
import type EditorActions from 'diagram-js/lib/features/editor-actions/EditorActions';
import KeyboardModule from 'diagram-js/lib/features/keyboard';
import type Keyboard from 'diagram-js/lib/features/keyboard/Keyboard';
import KeyboardMoveSelectionModule from 'diagram-js/lib/features/keyboard-move-selection';
import ModelingModule from 'diagram-js/lib/features/modeling';
import Modeling from 'diagram-js/lib/features/modeling/Modeling';
import MoveModule from 'diagram-js/lib/features/move';
import SelectionModule from 'diagram-js/lib/features/selection';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import KeyboardMoveModule from 'diagram-js/lib/navigation/keyboard-move';
import MoveCanvasModule from 'diagram-js/lib/navigation/movecanvas';
import ZoomScrollModule from 'diagram-js/lib/navigation/zoomscroll';
import { getClosure } from 'diagram-js/lib/util/Elements';
import { MAP_COORDINATE, processesOf, type MapDocument, type MapPoint, type ProjectDocument } from '@lila-modeler/engine/project';
import { useLocale, useStrings } from '../i18n';
import { rotularMinimapa } from '../minimapa';
import { moduloMinimapa } from '../moduloMinimapa';
import { exportMap, type GeometriaDelLienzo } from './exportMap';
import { idDelMapa, importarMapa, trazado, type Rectangulo } from './importMap';
import { esConexionMapa, esFiguraMapa, MapRenderer, type ConexionMapa, type ContextoDelMapa, type FiguraMapa } from './MapRenderer';

/** A shape or connection as the commands change it. */
type Figura = FiguraMapa & { x: number; y: number; width: number; height: number };
type Conexion = ConexionMapa & { source: Figura; target: Figura };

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

/** Connections follow their ends along the § 2.4 path, through the inner waypoints they hold. */
class MapLayouter {
  layoutConnection(conexion: Conexion): MapPoint[] {
    return trazado(conexion.source, conexion.target, conexion.waypoints.slice(1, -1)).puntos;
  }
}

const dentro = (v: number): boolean => Math.abs(Math.round(v)) <= MAP_COORDINATE;

/** Whether moving `shapes` (their descendants and the links between them too) by `delta` keeps every coordinate within § 2.1. */
function movimientoDentro(shapes: unknown[], delta: MapPoint): boolean {
  const { allShapes, enclosedConnections } = getClosure(shapes as never) as unknown as { allShapes: Record<string, Figura>; enclosedConnections: Record<string, Conexion> };
  for (const s of Object.values(allShapes)) if (!dentro(s.x + delta.x) || !dentro(s.y + delta.y)) return false;
  for (const c of Object.values(enclosedConnections)) {
    for (const p of c.waypoints.slice(1, -1)) if (!dentro(p.x + delta.x) || !dentro(p.y + delta.y)) return false;
  }
  return true;
}

interface ModelingDeMapa {
  moveElements(shapes: unknown[], delta: MapPoint, target?: unknown, hints?: unknown): void;
  getHandlers(): Record<string, unknown>;
}
const ModelingBase = Modeling as unknown as { new (...args: unknown[]): ModelingDeMapa; $inject: string[] };

/** `modeling` with the map's two limits on moving (see the module comment). */
class MapModeling extends ModelingBase {
  static override $inject = ModelingBase.$inject;

  override moveElements(shapes: unknown[], delta: MapPoint, _target?: unknown, hints?: unknown): void {
    if (!movimientoDentro(shapes, delta)) return;
    // No new parent on drop: nesting rules are #808's.
    super.moveElements(shapes, delta, undefined, hints);
  }

  override getHandlers(): Record<string, unknown> {
    return { ...super.getHandlers(), 'mapa.redondear': RedondearMapa };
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

/** The commands after which the canvas is rounded (#808 adds its own). */
const COMANDOS_QUE_REDONDEAN = ['elements.move'];

/**
 * The map's command hooks and keys: a moved element keeps its place among its siblings (array order
 * is paint order, § 2.2), the rounding of § 2.2, no Delete (deleting is #808's), and ⌘A selects every
 * node, so the keyboard alone can select and then move with the arrows.
 */
class MapaComandos extends CommandInterceptor {
  static override $inject = ['eventBus', 'commandStack', 'elementRegistry', 'keyboard', 'selection'];

  constructor(eventBus: EventBus, commandStack: CommandStack, registro: ElementRegistry, keyboard: Keyboard, selection: Selection) {
    super(eventBus);
    this.preExecute(['shape.move', 'connection.move'], (evento: { context: { shape?: unknown; connection?: unknown; newParent?: unknown; newParentIndex?: number } }) => {
      const c = evento.context;
      const el = (c.shape ?? c.connection) as { parent: { children: unknown[] } };
      if ((c.newParent === undefined || c.newParent === null || c.newParent === false || c.newParent === el.parent) && typeof c.newParentIndex !== 'number') {
        c.newParentIndex = el.parent.children.indexOf(el);
      }
    });
    this.postExecuted(COMANDOS_QUE_REDONDEAN, () => {
      if (hayFracciones(registro)) commandStack.execute('mapa.redondear', {});
    });
    eventBus.on('editorActions.init', (evento: { editorActions: EditorActions }) => {
      const acciones = evento.editorActions;
      if (acciones.isRegistered('removeSelection')) acciones.unregister('removeSelection');
      acciones.register({ selectElements: () => { selection.select((registro.getAll() as unknown[]).filter(esFiguraMapa) as never); } });
    });
    keyboard.addListener((contexto: { keyEvent: KeyboardEvent }) => {
      const tecla = contexto.keyEvent;
      if (!keyboard.isCmd(tecla) || !keyboard.isKey(['a', 'A'], tecla)) return undefined;
      selection.select((registro.getAll() as unknown[]).filter(esFiguraMapa) as never);
      return true;
    });
  }
}

const moduloMapa = {
  __init__: ['mapRenderer', 'mapaComandos'],
  mapRenderer: ['type', MapRenderer],
  mapaComandos: ['type', MapaComandos],
  layouter: ['type', MapLayouter],
  modeling: ['type', MapModeling],
};

/**
 * The map canvas's diagram-js modules, in one place: the core comes with `Diagram`; #808 adds the
 * palette, context pad, rules, resize, bend points, connect and direct editing here.
 */
export const MODULOS_MAPA = [
  SelectionModule, MoveModule, ModelingModule, ZoomScrollModule, MoveCanvasModule,
  KeyboardModule, KeyboardMoveModule, KeyboardMoveSelectionModule, EditorActionsModule,
  moduloMinimapa, moduloMapa,
];

/** What the shell can do with the canvas (`ref`). */
export interface MapCanvasHandle {
  deshacer(): void;
  rehacer(): void;
  /** Gives the canvas the keyboard focus. */
  enfocar(): void;
  /** The diagram-js instance, for what builds on this canvas (#808, #795) and the tests. */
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
  ref?: Ref<MapCanvasHandle>;
}

/** A design token resolved to a colour right now (`--diagram-fill`…). */
const token = (nombre: string): string => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
const coloresDelTema = (): ContextoDelMapa['colores'] => ({ fill: token('--diagram-fill') || '#FFFFFF', stroke: token('--diagram-stroke') || '#000000', label: token('--diagram-label') || '#000000' });

/** The names the canvas shows from the document: a change repaints it. */
function firmaDeNombres(documento: ProjectDocument): string {
  return JSON.stringify([processesOf(documento).map((p) => [p.id ?? '', p.name]), (documento.maps ?? []).map((m) => [m.id, m.name])]);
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

export function MapCanvas({ documento, mapa, canvas, tema, onCambio, ref }: MapCanvasProps): React.JSX.Element {
  const S = useStrings();
  const locale = useLocale();
  const contenedor = useRef<HTMLDivElement>(null);
  const diagrama = useRef<Diagram | null>(null);
  const estado = useRef<Estado | null>(null);
  const contexto = useRef<ContextoDelMapa>({ documento, canvas, colores: coloresDelTema() });
  contexto.current.documento = documento;
  const alCambiar = useRef(onCambio);
  alCambiar.current = onCambio;
  const inicial = useRef(mapa);

  useImperativeHandle(ref, () => ({
    deshacer: () => { const pila = diagrama.current?.get<CommandStack>('commandStack'); if (pila?.canUndo()) pila.undo(); },
    rehacer: () => { const pila = diagrama.current?.get<CommandStack>('commandStack'); if (pila?.canRedo()) pila.redo(); },
    enfocar: () => { diagrama.current?.get<Canvas>('canvas').focus(); },
    diagrama: () => diagrama.current,
  }), []);

  /** Empties the canvas and draws `m` on it, with a new history. */
  const cargar = (d: Diagram, m: MapDocument): void => {
    d.clear();
    importarMapa({ canvas: d.get('canvas'), elementFactory: d.get('elementFactory') }, m);
    d.get<CommandStack>('commandStack').clear();
    estado.current = { base: m, limpio: m, posicion: 0, posicionLimpia: 0, emitido: m };
  };

  useEffect(() => {
    const container = contenedor.current;
    if (container === null) return;
    const d = new Diagram({ canvas: { container }, modules: MODULOS_MAPA, minimap: { open: true }, mapa: { contexto: contexto.current } } as never);
    diagrama.current = d;
    cargar(d, inicial.current);
    const lienzo = d.get<Canvas>('canvas');
    // At 100 %, the map's top left corner 20 units in (a drag of 40 px moves a node by 40).
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      const caja = lienzo.viewbox().inner;
      if (caja.width > 0 || caja.height > 0) lienzo.viewbox({ x: caja.x - 20, y: caja.y - 20, width: container.clientWidth, height: container.clientHeight });
    }
    const eventos = d.get<EventBus>('eventBus');
    eventos.on('commandStack.changed', (evento: { trigger: string }) => {
      const e = estado.current;
      if (e === null || evento.trigger === 'clear') return;
      // A command below the clean point drops the redo branch it was on: that state is gone for good.
      if (evento.trigger === 'execute' && e.posicion < e.posicionLimpia) e.posicionLimpia = -1;
      e.posicion += evento.trigger === 'undo' ? -1 : 1;
      e.emitido = e.posicion === e.posicionLimpia ? e.limpio : exportMap(e.base, geometriaDelLienzo(d.get<ElementRegistry>('elementRegistry')));
      alCambiar.current(e.emitido);
    });
    // The minimap writes its header in English on every fold (as on the BPMN canvas, `Modeler.tsx`).
    const alPlegar = ({ open }: { open: boolean }): void => { rotularMinimapa(container.querySelector('.djs-minimap .toggle'), open); };
    eventos.on('minimap.toggle', alPlegar);
    alPlegar({ open: container.querySelector('.djs-minimap')?.classList.contains('open') === true });
    const observador = typeof ResizeObserver === 'undefined' ? null
      : new ResizeObserver(() => { if (container.clientWidth > 0 && container.clientHeight > 0) lienzo.resized(); });
    observador?.observe(container);
    return () => {
      observador?.disconnect();
      d.destroy();
      diagrama.current = null;
      estado.current = null;
    };
  }, []);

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
    // `tema` is only the repaint trigger: the tokens are read from the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, tema]);
  const firma = useMemo(() => firmaDeNombres(documento), [documento]);
  useEffect(repintar, [firma]);
  useEffect(() => {
    const minimapa = contenedor.current?.querySelector('.djs-minimap');
    rotularMinimapa(minimapa?.querySelector('.toggle'), minimapa?.classList.contains('open') === true);
  }, [locale]);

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
      <div ref={contenedor} className="lienzo lienzo-mapa" role="group" aria-label={S.mapas.dibujo(mapa.name)} />
      <div className="zoom">
        <button type="button" className="boton icono" aria-label={S.app.acercar} title={S.app.acercar} onClick={() => zoom(1.2)}>+</button>
        <button type="button" className="boton icono" aria-label={S.app.alejar} title={S.app.alejar} onClick={() => zoom(1 / 1.2)}>−</button>
        <button type="button" className="boton icono" aria-label={S.app.ajustarPantalla} title={S.app.ajustarPantalla} onClick={() => zoom('ajustar')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </button>
      </div>
    </section>
  );
}
