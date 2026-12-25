/**
 * #1258: what the panel of an object box computes (RM-07 § 4.4, RM-08 § 8): the processes related to
 * the object, the objects related to it and what is already on the map. Pure, and about no type in
 * particular: the rows come from the engine's `MAP_RELATIONS`, so the panel of a system or a document
 * (#1168) can use it as it is.
 */
import { catalogKey, MAP_RELATIONS, referencesOf, type CatalogObject, type MapNode, type MapRelationFact, type MapTarget } from '@lila-modeler/engine/project';
import { isProcessUse, type CatalogIndex } from '../catalogo';

/** A process as the app lists it: in project order, `id` absent when its model declares none. */
export interface ProcesoDelRepositorio {
  readonly slug: string;
  readonly id?: string | undefined;
  readonly name: string;
}

export interface ProcesoRelacionado extends ProcesoDelRepositorio {
  /** The rows of `MAP_RELATIONS` it has with the object (`uses`, `makes`), in their order. */
  readonly filas: readonly string[];
  /** The relations of the usage index behind those rows (`documentRef`, `systemRef`, `uses:product`…), each once, in their order. */
  readonly relaciones: readonly string[];
}

/**
 * Every process of the repository related to `objeto`, each once, in project order: what
 * `mapRelations` puts in `processes`, from the same index. A use in a process that is not in
 * `procesos` is ignored, as there.
 */
export function procesosDelObjeto(indice: CatalogIndex, procesos: readonly ProcesoDelRepositorio[], objeto: Pick<CatalogObject, 'type' | 'id'>): ProcesoRelacionado[] {
  const filas = Object.entries(MAP_RELATIONS).flatMap(([fila, { source }]) =>
    ('usage' in source && Object.hasOwn(source.usage, objeto.type) ? [[fila, source.usage[objeto.type]!] as const] : []));
  const relaciones = new Map<string, Set<string>>();
  const clave = catalogKey(objeto);
  for (const use of Object.hasOwn(indice.uses, clave) ? indice.uses[clave]! : []) {
    if (!isProcessUse(use)) continue;
    let suyas = relaciones.get(use.slug);
    if (suyas === undefined) relaciones.set(use.slug, (suyas = new Set()));
    suyas.add(use.relation);
  }
  return procesos.flatMap((proceso) => {
    const suyas = relaciones.get(proceso.slug);
    const tiene = filas.flatMap(([fila, cuentan]) => {
      const tokens = cuentan.filter((token) => suyas?.has(token) === true);
      return tokens.length === 0 ? [] : [{ fila, tokens }];
    });
    return tiene.length === 0 ? [] : [{ ...proceso, filas: tiene.map((t) => t.fila), relaciones: tiene.flatMap((t) => t.tokens) }];
  });
}

export interface ObjetoRelacionado {
  readonly objeto: CatalogObject;
  /** Each way it is related, once: a row of `MAP_RELATIONS` and the side `objeto` is seen from. */
  readonly relaciones: readonly { readonly fila: string; readonly sentido: 'forward' | 'backward' }[];
}

/**
 * The objects on either side of a relation between objects with `objeto` (its components and what
 * contains it, what it relates to and what relates to it), each once, those it names first. A
 * reference that resolves to nothing is not listed: the editor shows it.
 */
export function objetosRelacionados(catalogo: readonly CatalogObject[], objeto: CatalogObject): ObjetoRelacionado[] {
  const porClave = new Map(catalogo.map((o) => [catalogKey(o), o]));
  const hallados = new Map<string, { objeto: CatalogObject; relaciones: Map<string, ObjetoRelacionado['relaciones'][number]> }>();
  const anadir = (otro: CatalogObject, fila: string, sentido: 'forward' | 'backward'): void => {
    const clave = catalogKey(otro);
    let hallado = hallados.get(clave);
    if (hallado === undefined) hallados.set(clave, (hallado = { objeto: otro, relaciones: new Map() }));
    hallado.relaciones.set(`${fila}/${sentido}`, { fila, sentido });
  };
  const propia = catalogKey(objeto);
  const haciaAqui: (() => void)[] = [];
  for (const [fila, { from, to, source, self }] of Object.entries(MAP_RELATIONS)) {
    if (!('field' in source)) continue;
    for (const desde of catalogo) {
      if (!from.includes(desde.type) || !Object.hasOwn(source.field, desde.type)) continue;
      const campo = source.field[desde.type]!;
      const hechos: readonly MapRelationFact[] = typeof campo === 'function' ? campo(desde) : referencesOf(desde).filter((r) => r.field === campo);
      const clave = catalogKey(desde);
      for (const { type, id } of hechos) {
        const hasta = to.includes(type) ? porClave.get(catalogKey({ type, id })) : undefined;
        if (hasta === undefined || (!self && hasta === desde)) continue;
        if (clave === propia) anadir(hasta, fila, 'forward');
        if (catalogKey(hasta) === propia) haciaAqui.push(() => anadir(desde, fila, 'backward'));
      }
    }
  }
  for (const una of haciaAqui) una();
  return [...hallados.values()].map((h) => ({ objeto: h.objeto, relaciones: [...h.relaciones.values()] }));
}

/** Whether some node of the map stands for `destino` (a process node or an object node with that target). */
export function estaEnElMapa(nodos: readonly MapNode[]): (destino: MapTarget) => boolean {
  const clave = (destino: MapTarget): string => ('process' in destino ? `process/${destino.process}` : 'map' in destino ? `map/${destino.map}` : catalogKey({ type: destino.type, id: destino.object }));
  const puestos = new Set(nodos.flatMap(({ kind, target }) =>
    (target !== undefined && ((kind === 'process' && 'process' in target) || (kind === 'object' && 'object' in target)) ? [clave(target)] : [])));
  return (destino) => puestos.has(clave(destino));
}
