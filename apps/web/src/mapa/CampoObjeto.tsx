/**
 * #1165: what an object box stands for, in the map node panel (RM-07 §§ 3, 15): the object's type
 * and name with *Open*, *Pick another* and *Detach*. The picker is the catalog one, over the objects
 * that exist: of the node's type, or, on a placeholder (which says no type), of the types of the
 * map's kind and every type of the registry on a process map.
 *
 * A target that resolves to nothing shows its id: the panel is where § 19 allows a person's.
 */
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { MAP_KINDS, MAP_OBJECT_TYPES, resolveMapTarget, type KnownCatalogType, type MapDocument, type MapNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { useLocale, useStrings } from '../i18n';
import { SelectorCatalogo, type CatalogoPanel } from '../SelectorCatalogo';
import { conCampo, sinDestino } from './MapNodePanel';
import type { DestinoObjeto } from './objetos';

/** The picker only chooses: it is offered no «Create» and no value to adopt. */
const nada = async (): Promise<null> => null;

export function CampoObjeto({ documento, mapa, nodo, aplicar, onObjeto }: {
  documento: ProjectDocument;
  mapa: MapDocument;
  nodo: MapNode;
  aplicar(cambio: (nodo: MapNode) => MapNode): boolean;
  onObjeto?: ((destino: DestinoObjeto) => void) | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const P = S.mapas.panel;
  const locale = useLocale();
  const [eligiendo, setEligiendo] = useState(false);
  const elegir = useRef<HTMLButtonElement>(null);
  const destino = nodo.target !== undefined && 'object' in nodo.target ? nodo.target : undefined;
  const resuelto = destino === undefined ? undefined : resolveMapTarget(documento, destino);
  const palabra = (tipo: string): string => (Object.hasOwn(MAP_OBJECT_TYPES, tipo) ? MAP_OBJECT_TYPES[tipo]!.names[locale] : tipo);
  const conFila = destino !== undefined && Object.hasOwn(MAP_OBJECT_TYPES, destino.type);
  const deLaClase = mapa.kind !== undefined && Object.hasOwn(MAP_KINDS, mapa.kind) ? MAP_KINDS[mapa.kind]!.objectTypes : Object.keys(MAP_OBJECT_TYPES);
  // A type without a row has nothing to pick: writers only target the registry's types.
  const tipos = (destino === undefined ? deLaClase : conFila ? [destino.type] : []) as readonly KnownCatalogType[];
  const catalogo: CatalogoPanel = { objetos: documento.catalog ?? [], conCatalogo: true, crear: nada, adoptar: nada };
  const roto = conFila && resuelto?.resolved === false;
  const texto = destino === undefined ? P.nada
    : resuelto?.resolved === true ? `${palabra(destino.type)}: ${resuelto.name}`
      : roto ? P.objetoAusente(palabra(destino.type).toLowerCase(), destino.object) : `${destino.type} ${destino.object}`;
  return (
    <div className="campo">
      <span>{P.muestra}</span>
      <p className={roto ? 'error' : 'panel-mapa-objeto'}>{texto}</p>
      {eligiendo && (
        <SelectorCatalogo campo={P.objeto} tipo={tipos} valor={undefined} catalogo={catalogo} sinCrear agrupado={tipos.length > 1} pista={P.pistaObjeto}
          onElegir={(object, type) => { if (object !== '') aplicar((n) => conCampo(n, 'target', { type, object })); }}
          alSalir={(conFoco) => { flushSync(() => setEligiendo(false)); if (conFoco) elegir.current?.focus(); }} />
      )}
      <div className="fila">
        {resuelto?.resolved === true && onObjeto !== undefined && <button type="button" className="boton" onClick={() => onObjeto(destino!)}>{P.abrirObjeto}</button>}
        {tipos.length > 0 && <button ref={elegir} type="button" className="boton" onClick={() => setEligiendo(true)}>{destino === undefined ? P.elegir : P.elegirOtro}</button>}
        {destino !== undefined && (
          <button type="button" className="boton" onClick={() => {
            // The button goes with the target: the focus stays in the field.
            flushSync(() => { aplicar((n) => sinDestino(documento, n)); });
            elegir.current?.focus();
          }}>{P.separar}</button>
        )}
      </div>
    </div>
  );
}
