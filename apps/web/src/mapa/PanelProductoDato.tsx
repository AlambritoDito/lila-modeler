/**
 * #1258: what the panel of a product or data entity box shows below the node's own fields (RM-08
 * §§ 8, 13): its components or data fields and relations, edited with the editors of the catalog
 * panel; how many processes make and use it; those processes and the related objects, each with
 * *Put on the map*. Data in and callbacks out: it knows nothing of the app or the canvas.
 */
import { catalogKey, isEditableCatalogObject, MAP_RELATIONS, type CatalogFields, type CatalogObject, type MapNode, type MapTarget } from '@lila-modeler/engine/project';
import { messages } from '@lila-modeler/engine/messages';
import { useMemo, useRef } from 'react';
import type { CatalogIndexState } from '../catalogo';
import { DataEntityFields } from '../DataEntityFields';
import { useLocale, useStrings } from '../i18n';
import { ProductFields } from '../ProductFields';
import type { CatalogoPanel } from '../SelectorCatalogo';
import { ListaDelMapa, type FilaDelMapa } from './ListaDelMapa';
import { estaEnElMapa, objetosRelacionados, procesosDelObjeto, type ProcesoDelRepositorio } from './relacionesObjeto';

export interface PanelProductoDatoProps {
  /** A `product` or a `data-entity`, as `catalogo.objetos` holds it now. */
  objeto: CatalogObject;
  catalogo: CatalogoPanel;
  /** The app's usage index (`catalogo.ts`), of the whole repository. */
  indice: CatalogIndexState;
  /** The processes the index could not read: with any, the counts are a minimum. */
  ilegibles?: number | undefined;
  /** Every process of the repository, in project order. */
  procesos: readonly ProcesoDelRepositorio[];
  /** The nodes of the map on the canvas. */
  nodos: readonly MapNode[];
  /** Writes fields of the object at its revision: a change of the catalog. */
  actualizar(objeto: CatalogObject, campos: CatalogFields): Promise<unknown>;
  /** See `ListaDelMapa`: one canvas command that moves neither the selection nor the focus. */
  onPonerEnMapa(destino: MapTarget): void;
  onAbrir(destino: MapTarget): void;
  /**
   * The container's ref, filled with a function that names the boxes typed in and not written, or
   * `null`: it asks before it closes the panel. Such text already counts as unsaved.
   */
  borrador?: { current: (() => string | null) | null } | undefined;
  /** The panel went (another selection) with text it could not write, in the boxes `campos` of the object `nombre`. */
  onDescartado(campos: string, nombre: string): void;
}

/** The editors never discard on leaving: a box left is a box confirmed (a press on the canvas leaves it). */
const NUNCA = { current: false } as const;

export function PanelProductoDato(props: PanelProductoDatoProps): React.JSX.Element {
  // One per object, so typed text never passes to another.
  return <Panel key={catalogKey(props.objeto)} {...props} />;
}

function Panel({ objeto, catalogo, indice, ilegibles = 0, procesos, nodos, actualizar, onPonerEnMapa, onAbrir, borrador, onDescartado }: PanelProductoDatoProps): React.JSX.Element {
  const S = useStrings();
  const P = S.panelObjeto;
  const locale = useLocale();
  const C = messages(locale).cli;
  const propio = useRef<(() => string | null) | null>(null);
  const editable = isEditableCatalogObject(objeto);
  const cambiar = (campos: CatalogFields): void => { void actualizar(objeto, campos); };

  const enMapa = useMemo(() => estaEnElMapa(nodos), [nodos]);
  const relacionados = useMemo(() => objetosRelacionados(catalogo.objetos, objeto), [catalogo.objetos, objeto]);
  const usan = useMemo(() => (typeof indice === 'string' ? [] : procesosDelObjeto(indice, procesos, objeto)), [indice, procesos, objeto]);
  const nombreDe = (fila: string, sentido: 'forward' | 'backward'): string => MAP_RELATIONS[fila]!.names[sentido][locale];
  const cuenta = (fila: string): number => usan.filter((p) => p.filas.includes(fila)).length;

  const filasDeProcesos: FilaDelMapa[] = usan.map((p) => {
    const destino = p.id === undefined ? undefined : { process: p.id };
    return { clave: p.slug, nombre: p.name, relaciones: p.filas.map((f) => nombreDe(f, 'forward')).join(', '), destino, enElMapa: destino !== undefined && enMapa(destino) };
  });
  const filasDeObjetos: FilaDelMapa[] = relacionados.map(({ objeto: otro, relaciones }) => {
    const destino = { type: otro.type, object: otro.id };
    return { clave: catalogKey(otro), nombre: otro.name, relaciones: relaciones.map((r) => nombreDe(r.fila, r.sentido)).join(', '), destino, enElMapa: enMapa(destino) };
  });

  return (
    <div className="panel-producto-dato">
      <div className="campos">
        {editable && <p className="panel-mapa-nota">{P.cambiaCatalogo}</p>}
        {objeto.type === 'product' && <ProductFields producto={objeto} editable={editable} catalogo={catalogo} onCambiar={cambiar} />}
        {objeto.type === 'data-entity' && (
          <DataEntityFields entidad={objeto} editable={editable} catalogo={catalogo} descartar={NUNCA} onCambiar={cambiar}
            salida={{ leer: borrador ?? propio, avisada: false, descartado: (campos) => onDescartado(campos, objeto.name), limpio: () => {} }} />
        )}
        {indice === 'pending' ? <p className="panel-mapa-nota" role="status">{P.leyendo}</p>
          : indice === 'unavailable' ? <p className="panel-mapa-nota" role="status">{S.catalogo.panel.noDisponible}</p>
            : <p className="panel-producto-dato-cuentas" role="status">
              <span>{C.mapMadeBy(cuenta('makes'), ilegibles > 0)}</span>
              <span>{C.mapUsedBy(cuenta('uses'), ilegibles > 0)}</span>
            </p>}
        {filasDeProcesos.length > 0 && <ListaDelMapa de={catalogKey(objeto)} titulo={P.procesos} filas={filasDeProcesos} onPonerEnMapa={onPonerEnMapa} onAbrir={onAbrir} />}
        {filasDeObjetos.length > 0 && <ListaDelMapa de={catalogKey(objeto)} titulo={P.relacionados} filas={filasDeObjetos} onPonerEnMapa={onPonerEnMapa} onAbrir={onAbrir} />}
      </div>
    </div>
  );
}
