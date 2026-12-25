/**
 * #1168: what the panel of an object box shows below the node's own fields (RM-07 §§ 4.4, 15): the
 * editor of the object's own fields, the objects related to it and the processes that use it, each
 * with *Put on the map*. Types and relations come from the engine's tables; only `EDITORES` says which
 * types have fields of their own to edit here. Data in and callbacks out: it knows nothing of the app
 * or the canvas.
 */
import {
  catalogKey, isEditableCatalogObject, MAP_KINDS, MAP_RELATIONS, processesOf,
  referencesOf, type CatalogFields, type CatalogObject, type MapDocument, type MapNode, type MapTarget, type ProjectDocument, type ResolvedMapTarget,
} from '@lila-modeler/engine/project';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { isNamed } from '../catalogPicker';
import { useLocale, useStrings } from '../i18n';
import type { CatalogoPanel } from '../SelectorCatalogo';
import { SystemDependencies } from '../SystemDependencies';
import { ListaDelMapa, type FilaDelMapa } from './ListaDelMapa';
import { estaEnElMapa, objetosRelacionados } from './relacionesObjeto';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

/** What the shell gives the panel for this. Each part is shown only with what it needs. */
export interface AccionesDeCaja {
  /** What the editors pick from and create in. */
  catalogo?: CatalogoPanel | undefined;
  /** Writes fields of the object at its revision: a change of the catalog. Without it nothing is edited. */
  actualizar?: ((objeto: CatalogObject, campos: CatalogFields) => Promise<unknown>) | undefined;
  /** One canvas command that moves neither the selection nor the focus; a text when nothing was placed. */
  onPonerEnMapa?: ((destino: MapTarget) => string | null) | undefined;
  /** Opens a listed process or object. Without it and `onPonerEnMapa` there are no lists. */
  onAbrir?: ((destino: MapTarget) => void) | undefined;
  /**
   * Text typed in the field `campos` of the object `nombre`, neither chosen nor written, is gone.
   * `seAnadio` tells whether the object lists, among the given catalog, one of that name after all.
   */
  onDescartado?: ((campos: string, nombre: string, seAnadio: (objetos: readonly CatalogObject[]) => boolean) => void) | undefined;
}

interface PropsDeEditor {
  objeto: CatalogObject;
  catalogo: CatalogoPanel;
  onCambiar(campos: CatalogFields): void;
}

/** The reference fields of an object that its panel edits, with the editor of the type's catalog form. */
const EDITORES: Readonly<Record<string, { campos: readonly string[]; Editor(props: PropsDeEditor): React.JSX.Element }>> = {
  system: {
    campos: ['dependsOnRefs'],
    Editor: ({ objeto, catalogo, onCambiar }) => (
      <SystemDependencies sistema={objeto} catalogo={catalogo} onCambiar={(ids) => onCambiar({ dependsOnRefs: ids })} />
    ),
  },
};

interface Props extends AccionesDeCaja {
  documento: ProjectDocument;
  mapa: MapDocument;
  /** The nodes of the map on the canvas. */
  nodos: readonly MapNode[];
  /** What the selected box stands for. */
  destino: ResolvedMapTarget | undefined;
  relaciones?: RelacionesDelMapa | undefined;
  /** Says why something was not put on the map, or `null` to take that back. */
  avisar(aviso: string | null): void;
}

export function RelacionesDeCaja({ destino, ...props }: Props): React.JSX.Element | null {
  // Nothing for a process box, a placeholder or a target that resolves to nothing (§ 4.4).
  const objeto = destino?.kind === 'object' && destino.resolved
    ? props.documento.catalog?.find((o) => o.type === destino.type && o.id === destino.id) : undefined;
  // One per object, so that typed text never passes to another.
  return objeto === undefined ? null : <DelObjeto key={catalogKey(objeto)} objeto={objeto} {...props} />;
}

function DelObjeto({ objeto, documento, mapa, nodos, relaciones, catalogo, actualizar, onPonerEnMapa, onAbrir, onDescartado, avisar }: Omit<Props, 'destino'> & { objeto: CatalogObject }): React.JSX.Element {
  const S = useStrings();
  const P = S.panelObjeto;
  const locale = useLocale();
  const enMapa = useMemo(() => estaEnElMapa(nodos), [nodos]);
  const relacionados = useMemo(() => objetosRelacionados(documento.catalog ?? [], objeto), [documento.catalog, objeto]);
  const procesos = useMemo(() => new Map(processesOf(documento).map((p) => [p.slug, p])), [documento]);
  const { campos, Editor } = (Object.hasOwn(EDITORES, objeto.type) ? EDITORES[objeto.type] : undefined) ?? {};
  const editable = isEditableCatalogObject(objeto);

  // A map only offers the object types of its kind (§ 2); a process box goes on any.
  const ofrecidos: readonly string[] = mapa.kind !== undefined && Object.hasOwn(MAP_KINDS, mapa.kind) ? MAP_KINDS[mapa.kind]!.objectTypes : [];
  const filasDeObjetos: FilaDelMapa[] = relacionados.map(({ objeto: otro, relaciones: suyas }) => {
    const target = { type: otro.type, object: otro.id };
    const enElMapa = enMapa(target);
    return {
      clave: catalogKey(otro), nombre: otro.name,
      relaciones: suyas.map((r) => MAP_RELATIONS[r.fila]!.names[r.sentido][locale]).join(', '),
      destino: enElMapa || ofrecidos.includes(otro.type) ? target : undefined, enElMapa,
    };
  });
  // Every process of the repository that uses it, from the app's one index, once it has been read.
  const usan = relaciones?.estado === 'listas' ? relaciones.relaciones.processes.get(catalogKey(objeto)) ?? [] : [];
  const palabras = S.catalogo.panel.relaciones;
  const filasDeProcesos: FilaDelMapa[] = usan.flatMap(({ slug, relations }) => {
    const proceso = procesos.get(slug);
    if (proceso === undefined) return [];
    const target = proceso.id === undefined ? undefined : { process: proceso.id };
    return [{
      clave: slug, nombre: proceso.name,
      relaciones: [...new Set(relations.map((r) => (Object.hasOwn(palabras, r) ? palabras[r as keyof typeof palabras] : r)))].join(', '),
      destino: target, enElMapa: target !== undefined && enMapa(target),
    }];
  });
  const poner = (target: MapTarget): void => avisar(onPonerEnMapa!(target));
  const conListas = onPonerEnMapa !== undefined && onAbrir !== undefined;
  const conEditor = campos !== undefined && Editor !== undefined && catalogo !== undefined && actualizar !== undefined;

  return (
    <>
      {conEditor && (editable ? (
        <SinPerderLoEscrito campos={campos} objeto={objeto} objetos={catalogo.objetos} onDescartado={onDescartado}>
          <p className="panel-mapa-nota">{P.cambiaCatalogo}</p>
          <Editor objeto={objeto} catalogo={catalogo} onCambiar={(campos) => { avisar(null); void actualizar(objeto, campos); }} />
        </SinPerderLoEscrito>
      ) : <p className="panel-mapa-nota">{S.catalogo.panel.soloLecturaCampo(objeto.type, objeto.id)}</p>)}
      {conListas && filasDeObjetos.length > 0 && <ListaDelMapa de={catalogKey(objeto)} titulo={P.relacionados} filas={filasDeObjetos} onPonerEnMapa={poner} onAbrir={onAbrir} />}
      {conListas && filasDeProcesos.length > 0 && <ListaDelMapa de={catalogKey(objeto)} titulo={P.procesos} filas={filasDeProcesos} onPonerEnMapa={poner} onAbrir={onAbrir} />}
    </>
  );
}

/** Whether the object `clave` refers in one of `campos` to one named `texto`. */
const loLista = (clave: string, campos: readonly string[], texto: string) => (objetos: readonly CatalogObject[]): boolean => {
  const suyo = objetos.find((o) => catalogKey(o) === clave);
  return suyo !== undefined && referencesOf(suyo).some(({ field, type, id }) => campos.includes(field) && objetos.some((o) => o.type === type && o.id === id && isNamed(o.name, texto)));
};

/**
 * A catalog picker writes only what is chosen: other text typed in one goes when it is left, when its
 * row goes, or with the panel (another selection, another map). Either way it is said, once.
 */
function SinPerderLoEscrito({ campos, objeto, objetos, onDescartado, children }: {
  campos: readonly string[];
  objeto: CatalogObject;
  objetos: readonly CatalogObject[];
  onDescartado?: AccionesDeCaja['onDescartado'];
  children: React.ReactNode;
}): React.JSX.Element {
  const raiz = useRef<HTMLDivElement>(null);
  const escrito = useRef<{ campo: HTMLInputElement; antes: string; texto: string } | null>(null);
  const alEntrar = useRef('');
  const actual = useRef({ campos, objeto, objetos, onDescartado });
  actual.current = { campos, objeto, objetos, onDescartado };
  const soltar = (campo?: EventTarget): void => {
    const e = escrito.current;
    if (e === null || (campo !== undefined && campo !== e.campo)) return;
    escrito.current = null;
    // Still what was typed: nothing was chosen or taken back, which would have changed it.
    if (e.campo.value === e.texto && e.texto.trim() !== '' && e.texto !== e.antes) {
      const { campos: editados, objeto: suyo, objetos: todos, onDescartado: decir } = actual.current;
      const seAnadio = loLista(catalogKey(suyo), editados, e.texto);
      // The name of one it lists: nothing is missing, as when the name just chosen is typed again.
      if (!seAnadio(todos)) decir?.(e.campo.getAttribute('aria-label') ?? '', suyo.name, seAnadio);
    }
  };
  useLayoutEffect(() => {
    // A row can go while this stays (an undo, a reload, another list stored, a «×»): no blur says so.
    const filas = new MutationObserver(() => { if (escrito.current?.campo.isConnected === false) soltar(); });
    filas.observe(raiz.current!, { childList: true, subtree: true });
    // A layout cleanup: the field is still there to be asked.
    return () => { filas.disconnect(); soltar(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={raiz} className="campos panel-mapa-editor"
      onFocus={(e) => { if (e.target instanceof HTMLInputElement) alEntrar.current = e.target.value; }}
      onInput={(e) => { const campo = e.target as HTMLInputElement; escrito.current = { campo, antes: alEntrar.current, texto: campo.value }; }}
      // Enter and a click choose: the name the field then shows may be the very text typed.
      onKeyDownCapture={(e) => { if (e.key === 'Enter') escrito.current = null; }}
      onBlurCapture={(e) => soltar(e.target)}
      onClickCapture={(e) => { if ((e.target as Element).closest('[role="option"]') !== null) escrito.current = null; }}>
      {children}
    </div>
  );
}
