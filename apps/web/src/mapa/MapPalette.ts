/**
 * The map palette (#808, RM-02 § 15.1): a rail of four entries on the canvas — group, process box,
 * label, link — that looks like the BPMN palette rail (`app.css`, `.lienzo-mapa .djs-palette`).
 *
 * - **Group, process box:** drag (or click, then click on the canvas) to create one at the drop
 *   point, its top left corner where diagram-js centres it on the cursor. Sizes: group 320 × 160,
 *   process 160 × 60, label 160 × 24 (`TAMANOS`). The node is appended to `nodes` with a new
 *   `node-<12>` id and no name, category or target (a placeholder); its parent is the innermost
 *   group it lands in (`MapRules.ts`).
 * - **Label:** the drop opens the name editor in place before anything is created; a committed
 *   text creates the label with it in one command, an empty one or Esc creates nothing.
 * - **Object tools** (#1166, RM-07 § 15): one per type the map's kind offers; each opens the picker
 *   of that type (`SelectorVarios`), and `colocar` puts the chosen objects in a grid. `poner` places the
 *   same way what the node panel asks for (#1168, *Put on the map*), leaving the selection as it is.
 * - **Link:** the connect tool (click a box, then another). With two boxes selected, it joins the
 *   first to the second at once.
 * - **Keyboard:** each entry is a button. Enter or Space on a node entry creates it in the middle
 *   of the view (a label opens its editor there) and selects it.
 */
import type Canvas from 'diagram-js/lib/core/Canvas';
import type EventBus from 'diagram-js/lib/core/EventBus';
import type ElementFactory from 'diagram-js/lib/core/ElementFactory';
import type Create from 'diagram-js/lib/features/create/Create';
import type GlobalConnect from 'diagram-js/lib/features/global-connect/GlobalConnect';
import type Modeling from 'diagram-js/lib/features/modeling/Modeling';
import type Palette from 'diagram-js/lib/features/palette/Palette';
import type Rules from 'diagram-js/lib/features/rules/Rules';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import { newMapItemId, MAP_NODES, type MapFaultyItem, type MapNode, type MapNodeKind, type MapPoint, type MapTarget, MAP_COORDINATE } from '@lila-modeler/engine/project';
import type { Strings } from '../strings.types';
import { idDeNodo, type Rectangulo } from './importMap';
import { destinoDeSoltar, rectanguloDentro } from './MapRules';
import type { FiguraMapa } from './MapRenderer';

/** The size of a new node (refiner default, reversible). */
export const TAMANOS: Readonly<Record<MapNodeKind, { readonly width: number; readonly height: number }>> = {
  group: { width: 320, height: 160 },
  process: { width: 160, height: 60 },
  label: { width: 160, height: 24 },
  // RM-07 § 3.
  object: { width: 180, height: 72 },
};

/** A new node of `kind` at the origin: a fresh id, the default size, nothing else. */
export function nodoNuevo(kind: MapNodeKind): MapNode {
  return { id: newMapItemId('node'), kind, x: 0, y: 0, ...TAMANOS[kind] };
}

/** The palette and context pad texts, in the language of the UI (`S.mapas.modelado`). */
export interface TextosDelModelado {
  readonly grupo: string;
  readonly proceso: string;
  readonly etiqueta: string;
  readonly enlace: string;
  readonly enlazar: string;
  readonly borrar: string;
  readonly alFrente: string;
  readonly alFondo: string;
}

/** What the palette, the context pad and the name editor read from the canvas component. */
export interface ConfigDelModelado {
  textos(): TextosDelModelado;
  /** #1166: the object tools to offer, in the UI's language; none without a catalog or on a process map. */
  herramientas(): readonly { readonly type: string; readonly nombre: string }[];
  elegirObjetos(type: string): void;
  /** #1166: the texts of a refused placement, and whether the map with these nodes is within 2 MiB. */
  rechazos(): Strings['mapas'];
  cabe(items: { readonly nodes: readonly (MapNode | MapFaultyItem)[] }): boolean;
}

/** Space between the boxes of a grid, and around it. */
const HUECO = 20;

/** A label being named before it exists: where it will be created and in which group. */
export type EtiquetaNueva = FiguraMapa & { readonly nueva: { readonly posicion: MapPoint; readonly padre: unknown } };
export const esEtiquetaNueva = (el: unknown): el is EtiquetaNueva => typeof el === 'object' && el !== null && 'nueva' in el;

const escapar = (texto: string): string => texto.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** An entry as a real button (Tab reaches it, Enter and Space press it), its text written in it; `nombre` names an icon-only one. */
export const botonDeEntrada = (texto: string, clase = '', nombre?: string): string =>
  `<button type="button" class="entry ${clase}" draggable="true"${nombre === undefined ? '' : ` aria-label="${escapar(nombre)}"`}><span class="nombre"${nombre === undefined ? '' : ' aria-hidden="true"'}>${escapar(texto)}</span></button>`;

/** A click from the keyboard (Enter or Space on the button) has no pointer: `detail` is 0. */
const desdeTeclado = (evento: Event): boolean => (evento as MouseEvent).detail === 0;

export class MapPalette {
  static $inject = ['palette', 'create', 'elementFactory', 'globalConnect', 'selection', 'rules', 'modeling', 'canvas', 'eventBus', 'directEditing', 'config.mapa', 'mapaModelo'];

  constructor(
    palette: Palette,
    private readonly create: Create,
    private readonly fabrica: ElementFactory,
    private readonly conectar: GlobalConnect,
    private readonly seleccion: Selection,
    private readonly reglas: Rules,
    private readonly modeling: Modeling,
    private readonly canvas: Canvas,
    eventBus: EventBus,
    private readonly edicion: { activate(el: unknown): boolean; isActive(): boolean },
    private readonly config: ConfigDelModelado,
    private readonly modelo: { readonly nodes: readonly (MapNode | MapFaultyItem)[] },
  ) {
    // The rail scrolls when the canvas is short (`app.css`): its wheel is not the canvas's zoom or pan.
    eventBus.on('palette.create', (evento: { container: HTMLElement }) => {
      evento.container.addEventListener('wheel', (e) => e.stopPropagation());
    });
    palette.registerProvider(this as never);
    // The entries are real buttons, so a click or a drag leaves the focus on one (or on `body` when
    // the context pad closes): the canvas takes it back after every palette and context pad action,
    // so ⌘Z and Delete keep working (bpmn-js's entries never take it). Not while a name is edited.
    eventBus.on(['palette.trigger', 'contextPad.trigger'], (evento: { event?: Event }) => {
      if (evento.event?.type !== 'click' && evento.event?.type !== 'dragstart') return;
      queueMicrotask(() => { if (!this.edicion.isActive()) this.canvas.focus(); });
    });
    // A label dropped from the palette is named first: the drop opens the editor instead of creating it.
    eventBus.on('create.end', 1500, (evento: { x: number; y: number; context: { shape: unknown; target?: unknown; canExecute?: unknown } }) => {
      const { shape, target, canExecute } = evento.context;
      if (!(shape as { etiqueta?: boolean }).etiqueta || !canExecute || !target) return undefined;
      this.nombrarEtiqueta(shape as FiguraMapa, { x: evento.x, y: evento.y }, target);
      return false;
    });
  }

  /** A shape for a new node of `kind`, ready for diagram-js create. */
  figura(kind: MapNodeKind): FiguraMapa {
    const nodo = nodoNuevo(kind);
    return this.fabrica.createShape({ id: idDeNodo(nodo.id), nodo, width: nodo.width, height: nodo.height, ...(kind === 'label' ? { etiqueta: true } : {}) }) as unknown as FiguraMapa;
  }

  /** Opens the name editor for a label that is created only when a text is committed (`MapCanvas.tsx`). */
  nombrarEtiqueta(figura: FiguraMapa, posicion: MapPoint, padre: unknown): void {
    const { width, height } = figura;
    const nueva: EtiquetaNueva = { id: figura.id, nodo: figura.nodo, x: posicion.x - width / 2, y: posicion.y - height / 2, width, height, nueva: { posicion, padre } };
    this.edicion.activate(nueva);
  }

  /** From the keyboard: `kind` in the middle of the view, in the group under that point. */
  crearEnElCentro(kind: MapNodeKind): void {
    const caja = this.canvas.viewbox();
    const posicion = { x: Math.round(caja.x + caja.width / 2), y: Math.round(caja.y + caja.height / 2) };
    const figura = this.figura(kind);
    const padre = destinoDeSoltar(this.canvas.getRootElement() as never, posicion);
    if (this.reglas.allowed('shape.create', { shape: figura, target: padre, position: posicion }) === false) return;
    if (kind === 'label') { this.nombrarEtiqueta(figura, posicion, padre); return; }
    const creada = this.modeling.createShape(figura as never, posicion, padre as never);
    this.seleccion.select(creada);
  }

  /** #1166: an object box for each id of `ids`, placed and selected (`poner`). */
  colocar(type: string, ids: readonly string[]): string | null {
    return this.poner(ids.map((object) => ({ type, object })), true);
  }

  /**
   * A box for each of `destinos` (all objects, or all processes), in a grid at the top left of the
   * view, or below what is there; one `elements.create` command. A text, and nothing placed, when it
   * cannot.
   */
  poner(destinos: readonly MapTarget[], seleccionar: boolean): string | null {
    const T = this.config.rechazos();
    if (this.modelo.nodes.length + destinos.length > MAP_NODES) return T.varios.sinSitio(MAP_NODES, this.modelo.nodes.length);
    const kind: MapNodeKind = destinos.every((d) => 'object' in d) ? 'object' : 'process';
    const { width, height } = TAMANOS[kind];
    const columnas = Math.ceil(Math.sqrt(destinos.length));
    const ancho = columnas * (width + HUECO) - HUECO;
    const alto = Math.ceil(destinos.length / columnas) * (height + HUECO) - HUECO;

    const vista = this.canvas.viewbox() as { x: number; y: number; width: number; height: number; scale: number; outer: { width: number; height: number } };
    const carril = this.canvas.getContainer().querySelector<HTMLElement>('.djs-palette');
    // Screen pixels the palette covers on the left.
    const izquierda = (carril === null ? 0 : carril.offsetLeft + carril.offsetWidth) + HUECO;
    const todas: Rectangulo[] = [];
    const juntar = (hijos: readonly unknown[]): void => {
      for (const h of hijos as (Rectangulo & { nodo?: unknown; children?: unknown[] })[]) {
        if (h.nodo === undefined) continue;
        todas.push(h);
        juntar(h.children ?? []);
      }
    };
    juntar((this.canvas.getRootElement() as unknown as { children: unknown[] }).children);

    // Every box is between the first one and the one of the last column and row: both within § 2.1.
    const [dx, dy] = [(columnas - 1) * (width + HUECO), alto - height];
    const dentro = (x: number, y: number): boolean => rectanguloDentro({ x, y, width, height }) && rectanguloDentro({ x: x + dx, y: y + dy, width, height });
    /** The first `y` from `y` on, going down or up, where the grid covers no box. */
    const libre = (x: number, y: number, abajo: boolean): number => {
      for (;;) {
        const debajo = todas.filter((c) => c.x < x + ancho + HUECO && c.x + c.width > x - HUECO && c.y < y + alto + HUECO && c.y + c.height > y - HUECO);
        if (debajo.length === 0) return y;
        y = abajo ? Math.ceil(debajo.reduce((fondo, c) => Math.max(fondo, c.y + c.height), y)) + HUECO
          : Math.floor(debajo.reduce((techo, c) => Math.min(techo, c.y), y + alto)) - HUECO - alto;
      }
    };
    // From the view's top left corner; past the limits, or with no room from there, from the boxes'.
    const deLaVista = { x: Math.round(vista.x + izquierda / vista.scale), y: Math.round(vista.y + HUECO / vista.scale) };
    const esquina = (lado: 'x' | 'y', margen: number): number => {
      const v = todas.length === 0 ? 0 : todas.reduce((min, c) => Math.min(min, c[lado]), Infinity);
      return Math.round(Math.min(MAP_COORDINATE - margen, Math.max(-MAP_COORDINATE, v)));
    };
    const deLasCajas = { x: esquina('x', dx), y: esquina('y', dy) };
    let sitio: MapPoint | undefined;
    for (const origen of dentro(deLaVista.x, deLaVista.y) ? [deLaVista, deLasCajas] : [deLasCajas]) {
      for (const abajo of [true, false]) {
        const y = libre(origen.x, origen.y, abajo);
        if (sitio === undefined && dentro(origen.x, y)) sitio = { x: origen.x, y };
      }
    }
    if (sitio === undefined) return T.varios.fuera;
    const { x, y } = sitio;

    const figuras = destinos.map((target, i) => {
      const nodo: MapNode = { ...nodoNuevo(kind), target, x: x + (i % columnas) * (width + HUECO), y: y + Math.floor(i / columnas) * (height + HUECO) };
      return this.fabrica.createShape({ id: idDeNodo(nodo.id), nodo, x: nodo.x, y: nodo.y, width, height }) as unknown as FiguraMapa;
    });
    if (!this.config.cabe({ nodes: [...this.modelo.nodes, ...figuras.map((f) => f.nodo)] })) return T.panel.noCabe;
    // diagram-js centres the elements on `position`: the grid's own middle keeps them where they are.
    const lleno = Math.min(columnas, destinos.length) * (width + HUECO) - HUECO;
    const creadas = this.modeling.createElements(figuras as never, { x: x + lleno / 2, y: y + alto / 2 }, this.canvas.getRootElement() as never);
    if (seleccionar) this.seleccion.select(creadas as never);

    // Into view, zoomed out as far as the grid needs.
    const { outer } = vista;
    const fuera = x < vista.x + izquierda / vista.scale || y < vista.y || x + ancho > vista.x + vista.width || y + alto > vista.y + vista.height;
    if (fuera && outer.width > izquierda && outer.height > 2 * HUECO) {
      const escala = Math.min(vista.scale, (outer.width - izquierda - HUECO) / ancho, (outer.height - 2 * HUECO) / alto);
      this.canvas.viewbox({ x: x - izquierda / escala, y: y - HUECO / escala, width: outer.width / escala, height: outer.height / escala });
    }
    return null;
  }

  /** The link entry: joins the two selected boxes at once, else starts the connect tool. */
  enlazar(evento: Event): void {
    const elegidos = this.seleccion.get();
    if (elegidos.length === 2 && this.reglas.allowed('connection.create', { source: elegidos[0], target: elegidos[1] }) !== false) {
      this.modeling.connect(elegidos[0] as never, elegidos[1] as never);
      return;
    }
    if (!desdeTeclado(evento)) this.conectar.start(evento as never, false);
  }

  getPaletteEntries(): Record<string, unknown> {
    const T = this.config.textos();
    const nodo = (kind: MapNodeKind, texto: string) => {
      const arrastrar = (evento: Event): void => { this.create.start(evento as never, this.figura(kind) as never); };
      return {
        group: 'mapa', title: texto, html: botonDeEntrada(texto, `lila-mapa-${kind}`),
        action: { dragstart: arrastrar, click: (evento: Event) => { if (desdeTeclado(evento)) this.crearEnElCentro(kind); else arrastrar(evento); } },
      };
    };
    return {
      'mapa-grupo': nodo('group', T.grupo),
      'mapa-proceso': nodo('process', T.proceso),
      'mapa-etiqueta': nodo('label', T.etiqueta),
      ...Object.fromEntries(this.config.herramientas().map(({ type, nombre }) => [`mapa-objeto-${type}`, {
        group: 'mapa', title: nombre, html: botonDeEntrada(nombre, `lila-mapa-objeto-${type}`).replace(' draggable="true"', ''),
        action: { click: () => this.config.elegirObjetos(type) },
      }])),
      // diagram-js highlights the active tool in the `tools` group by this id (`updateToolHighlight`).
      'global-connect-tool': {
        group: 'tools', title: T.enlace, html: botonDeEntrada(T.enlace, 'lila-mapa-enlace'),
        action: { click: (evento: Event) => this.enlazar(evento), dragstart: (evento: Event) => { this.conectar.start(evento as never, false); } },
      },
    };
  }
}

export const moduloPaleta = {
  __init__: ['mapPalette'],
  mapPalette: ['type', MapPalette],
};
