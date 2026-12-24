/**
 * #796: the map as a list beside its canvas (RM-02 § 11: the map's text alternative) — the engine's
 * `mapOutline` as a real nested list: groups with their category in text and their content below,
 * process and object boxes with the name they show (marked when a placeholder, a sub-map or unresolved), labels,
 * then the links as "A → B (name)". #1167: with the relations, the numbers of each object box and,
 * after the links, one sentence per relation, which selects nothing: a relation cannot be. Every other item is a button, in Tab order after the canvas: focusing
 * one selects its node or link on the canvas; activating a process box with a target does what
 * activating the box does (`onActivar`), anything else only selects it. Collapsible, open at first.
 *
 * The outline is derived once per document object and map (`outlineDe`), not on every render or
 * selection change.
 */
import { useDeferredValue, useMemo, useState } from 'react';
import { agentToolMessages, messages } from '@lila-modeler/engine/messages';
import { MAP_OBJECT_TYPES, MAP_RELATIONS, mapOutline, type MapOutlineItem, type MapOutlineLink, type MapOutlineNode, type MapOutlineRelation, type MapRelations, type ProjectDocument } from '@lila-modeler/engine/project';
import { useLocale, useStrings } from '../i18n';
import { AvisosRelaciones } from './AvisosRelaciones';
import type { DestinoObjeto } from './objetos';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

/** What a process box opens, as `mapOutline` gives it. */
export interface DestinoDelIndice {
  readonly kind: 'process' | 'map';
  readonly id: string;
  readonly resolved: boolean;
}

const cache = new WeakMap<ProjectDocument, Map<string, { relations: MapRelations | undefined; items: readonly MapOutlineItem[] }>>();
/** `mapOutline(documento, mapa)` once per document object, language and relations; empty when the map cannot be read. */
export function outlineDe(documento: ProjectDocument, mapa: string, locale: 'en' | 'es' = 'en', relations?: MapRelations): readonly MapOutlineItem[] {
  let porMapa = cache.get(documento);
  if (porMapa === undefined) { porMapa = new Map(); cache.set(documento, porMapa); }
  const clave = `${locale}\n${mapa}`;
  let hecho = porMapa.get(clave);
  if (hecho === undefined || hecho.relations !== relations) {
    let items: readonly MapOutlineItem[];
    try { items = mapOutline(documento, mapa, { locale, ...(relations === undefined ? {} : { relations }) }); } catch { items = []; }
    hecho = { relations, items };
    porMapa.set(clave, hecho);
  }
  return hecho.items;
}

const esRelacion = (item: MapOutlineItem): item is MapOutlineRelation => 'relation' in item;
const esEnlace = (item: MapOutlineItem): item is MapOutlineLink => 'from' in item && !('relation' in item);
const esNodo = (item: MapOutlineItem): item is MapOutlineNode => !('from' in item);

export function MapOutline(props: {
  /** The repository as the canvas resolves it. */
  documento: ProjectDocument;
  /** The id of the map shown. */
  mapa: string;
  /** The map ids of the nodes and links selected on the canvas. */
  seleccion: readonly string[];
  /** Selects the node or link `id` on the canvas. */
  onSeleccionar: (id: string) => void;
  /** A process box with a target, activated. */
  onActivar: (destino: DestinoDelIndice) => void;
  /** #1165: an object box with a target of a type of the registry, activated; without it, only selected. */
  onObjeto?: ((destino: DestinoObjeto) => void) | undefined;
  /** #1167: the relations and numbers of the map (`useIndiceDeUsos`); without them the list has none. */
  relaciones?: RelacionesDelMapa | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const I = S.mapas.indice;
  const locale = useLocale();
  const [abierto, setAbierto] = useState(true);
  // Thousands of rows: they are rendered after the canvas has its lines.
  // Nothing but the lists waits: old numbers are not kept on screen while the processes are read.
  const diferidas = useDeferredValue(props.relaciones);
  const dadas = props.relaciones?.estado === 'listas' ? diferidas : props.relaciones;
  const listas = dadas?.estado === 'listas' ? dadas.relaciones : undefined;
  const items = outlineDe(props.documento, props.mapa, locale, listas);
  const nodos = items.filter(esNodo);
  const enlaces = items.filter(esEnlace);
  // Up to 4,000 sentences: kept while the list is the same, whatever is selected.
  const relaciones = useMemo(() => items.filter(esRelacion).map((r, i) => {
    const etiquetas = r.labels === undefined ? '' : ` (${r.labels.join(', ')}${r.moreLabels === undefined ? '' : ` +${r.moreLabels}`})`;
    const sinLinea = r.drawn ? '' : ` · ${agentToolMessages(locale).mapNoLine()}`;
    return <li key={i} className="mapa-indice-relacion">{`${r.from.name} ${MAP_RELATIONS[r.relation]!.names.forward[locale]} ${r.to.name}${etiquetas}${sinLinea}`}</li>;
  }), [items, locale]);

  const boton = (id: string, texto: string, activar?: () => void): React.JSX.Element => (
    <button type="button" className="mapa-indice-item" aria-current={props.seleccion.includes(id) ? 'true' : undefined}
      onFocus={() => props.onSeleccionar(id)} onClick={activar ?? (() => props.onSeleccionar(id))}>{texto}</button>
  );
  function nodo(item: MapOutlineNode): React.JSX.Element {
    if (item.kind === 'label') return <li key={item.id}>{boton(item.id, item.text)}</li>;
    if (item.kind === 'group') {
      const categoria = item.category === undefined ? '' : ` (${I.categorias[item.category]})`;
      return (
        <li key={item.id}>
          {boton(item.id, `${item.name}${categoria}`)}
          {item.children.length > 0 && <ul>{item.children.map(nodo)}</ul>}
        </li>
      );
    }
    if (item.kind === 'object') {
      // A broken box is marked as it is drawn, `! ` (RM-02 § 8.2); a type without a row is a plain box (RM-07 § 3).
      const { target } = item;
      // The type the box draws is always said here, also for a low one.
      const fila = target !== undefined && Object.hasOwn(MAP_OBJECT_TYPES, target.type) ? MAP_OBJECT_TYPES[target.type] : undefined;
      const texto = target === undefined ? `${item.name} — ${I.marcador}`
        : fila === undefined ? item.name : `${target.resolved ? '' : '! '}${item.name} — ${fila.names[locale]}`;
      const abrir = target !== undefined && fila !== undefined && props.onObjeto !== undefined
        ? () => props.onObjeto!({ type: target.type, object: target.id }) : undefined;
      // RM-07 § 4.4, RM-08 § 8: who makes it, then who uses it.
      const C = messages(locale).cli;
      const numeros = [
        ...(item.madeBy !== undefined ? [C.mapMadeBy(item.madeBy, listas!.partial)] : []),
        ...(item.usedBy !== undefined ? [C.mapUsedBy(item.usedBy, listas!.partial)] : []),
      ];
      return <li key={item.id}>{boton(item.id, [texto, ...numeros].join(' · '), abrir)}</li>;
    }
    const t = item.target;
    const marca = t === undefined ? I.marcador
      : !t.resolved ? (t.kind === 'process' ? I.procesoAusente(t.id) : I.mapaAusente(t.id))
        : t.kind === 'map' ? I.mapa : undefined;
    return <li key={item.id}>{boton(item.id, marca === undefined ? item.name : `${item.name} — ${marca}`, t === undefined ? undefined : () => props.onActivar(t))}</li>;
  }

  return (
    <details className="mapa-indice" open={abierto} onToggle={(e) => setAbierto(e.currentTarget.open)}>
      <summary>{I.titulo}</summary>
      <AvisosRelaciones de={dadas} />
      <ul aria-label={I.titulo}>{nodos.map(nodo)}</ul>
      {enlaces.length > 0 && <>
        <h3>{I.enlaces}</h3>
        <ul aria-label={I.enlaces}>
          {enlaces.map((e) => <li key={e.id}>{boton(e.id, `${e.from.name} → ${e.to.name}${e.name === undefined ? '' : ` (${e.name})`}`)}</li>)}
        </ul>
      </>}
      {relaciones.length > 0 && <>
        <h3>{S.mapas.relaciones.titulo}</h3>
        <ul aria-label={S.mapas.relaciones.titulo}>{relaciones}</ul>
      </>}
    </details>
  );
}
