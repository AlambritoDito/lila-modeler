/**
 * The map context pad (#808): beside the selected node — link (groups and process boxes), delete,
 * bring to front, send to back; beside a selected link — delete. Every entry is a button (Tab
 * reaches it, Enter presses it), each one command.
 *
 * - **Delete** goes through diagram-js's delete: the node's links go with it and its children are
 *   moved to its own parent first, in the same command (`MapCanvas.tsx`, RM-02 § 8.2).
 * - **Front / back** reorder the node among its siblings only (`entreHermanos`, RM-02 § 2.2): it
 *   moves right after the last of them, or right before the first; its descendants follow by the
 *   paint rule and are not moved in the array. Already there, nothing happens.
 */
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type Connect from 'diagram-js/lib/features/connect/Connect';
import type ContextPad from 'diagram-js/lib/features/context-pad/ContextPad';
import type Modeling from 'diagram-js/lib/features/modeling/Modeling';
import { isFaultyMapItem, mapGeometry, type MapDocument, type MapFaultyItem, type MapNode } from '@lila-modeler/engine/project';
import type { ItemsDelMapa } from './exportMap';
import { idDelMapa } from './importMap';
import { botonDeEntrada, type ConfigDelModelado } from './MapPalette';
import { admiteEnlaces } from './MapRules';
import { esConexionMapa, esFiguraMapa } from './MapRenderer';

/**
 * `nodes` with node `id` moved among its siblings (the nodes with the same effective parent, or the
 * roots) to the front (right after the last sibling) or to the back (right before the first);
 * `undefined` when it already is there or is not a drawn node. Linear.
 */
export function entreHermanos(items: ItemsDelMapa, id: string, hacia: 'frente' | 'fondo'): readonly (MapNode | MapFaultyItem)[] | undefined {
  const geometria = mapGeometry(items as MapDocument);
  const nodo = geometria.nodes.get(id);
  if (nodo === undefined) return undefined;
  const padre = geometria.parents.get(id);
  const hermanos: number[] = [];
  items.nodes.forEach((item, i) => {
    if (!isFaultyMapItem(item) && geometria.nodes.get(item.id) === item && geometria.parents.get(item.id) === padre) hermanos.push(i);
  });
  const desde = items.nodes.indexOf(nodo);
  const hasta = hacia === 'frente' ? hermanos[hermanos.length - 1]! : hermanos[0]!;
  if (hasta === desde) return undefined;
  const nodes = [...items.nodes];
  nodes.splice(desde, 1);
  nodes.splice(hasta, 0, nodo);
  return nodes;
}

export class MapContextPad {
  static $inject = ['contextPad', 'connect', 'modeling', 'commandStack', 'mapaModelo', 'config.mapa'];

  constructor(
    contextPad: ContextPad,
    private readonly conectar: Connect,
    private readonly modeling: Modeling,
    private readonly pila: CommandStack,
    private readonly modelo: ItemsDelMapa,
    private readonly config: ConfigDelModelado,
  ) {
    contextPad.registerProvider(this as never);
  }

  /** Front or back among its siblings, as one command; nothing when it already is there. */
  ordenar(id: string, hacia: 'frente' | 'fondo'): void {
    const nodes = entreHermanos(this.modelo, id, hacia);
    if (nodes !== undefined) this.pila.execute('mapa.modelo', { nodes, links: this.modelo.links });
  }

  getContextPadEntries(el: unknown): Record<string, unknown> {
    const T = this.config.textos();
    const borrar = {
      group: 'editar', title: T.borrar, html: botonDeEntrada('', 'bpmn-icon-trash lila-mapa-borrar', T.borrar),
      action: { click: () => { this.modeling.removeElements([el as never]); } },
    };
    if (esConexionMapa(el)) return { 'mapa-borrar': borrar };
    if (!esFiguraMapa(el)) return {};
    const id = idDelMapa(el.id);
    const entradas: Record<string, unknown> = {};
    if (admiteEnlaces(el.nodo)) {
      const empezar = (evento: Event): void => { this.conectar.start(evento as never, el as never); };
      entradas['mapa-enlazar'] = {
        group: 'conectar', title: T.enlazar, html: botonDeEntrada('', 'bpmn-icon-connection-multi lila-mapa-enlazar', T.enlazar),
        action: { click: (evento: Event) => { if ((evento as MouseEvent).detail !== 0) empezar(evento); }, dragstart: empezar },
      };
    }
    entradas['mapa-borrar'] = borrar;
    entradas['mapa-al-frente'] = { group: 'orden', title: T.alFrente, html: botonDeEntrada('▲', 'lila-mapa-al-frente', T.alFrente), action: { click: () => { this.ordenar(id, 'frente'); } } };
    entradas['mapa-al-fondo'] = { group: 'orden', title: T.alFondo, html: botonDeEntrada('▼', 'lila-mapa-al-fondo', T.alFondo), action: { click: () => { this.ordenar(id, 'fondo'); } } };
    return entradas;
  }
}

export const moduloMenuContextual = {
  __init__: ['mapContextPad'],
  mapContextPad: ['type', MapContextPad],
};
