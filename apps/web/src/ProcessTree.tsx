/**
 * The process tree (#735, ROADMAP S6): the processes of the repository as the tree their call
 * activities make, fully expanded, with the «used in» paths of the chosen process and the calls
 * that resolve to nothing. Read-only: nothing is written to the model.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), as `CatalogPanel` and
 * `RaciView`: the browser traps the focus and closes on Esc, and closing puts the focus back where
 * it was. The data is the engine's `processTree` (#732) over the document `leer` gives — the canvas
 * process read live, the others as stored. A node is focused (Tab) or clicked to show its «used
 * in»; Enter, a double-click or «Open» opens its process. Every navigation closes the dialog first.
 *
 * #796 (RM-02 § 6): under «Used in» (the callers, derived), a separate list «On maps»: the map nodes
 * that show the process (`mapIndex(document).processes`, stored), as `<map name> › <node shown name>`;
 * one opens that map with the node selected (`onMapa`). Neither list feeds the other. Shown only
 * in a repository that has maps.
 */
import { readCatalogReferences } from '@lila-modeler/engine/bpmn';
import { processesOf, processIds, processTree, type MapUse, type ProcessCall, type ProcessTree as Arbol, type ProcessTreeNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { motivoDelModelo } from './catalogDelete';
import { useLocale, useStrings } from './i18n';
import { etiquetasDeUsos, indiceDe } from './mapa/MapNodePanel';

/** A map node that shows a process, with its label (`<map name> › <node shown name>`). */
type EnMapa = MapUse & { readonly texto: string };

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Opens the process `slug`; the dialog has closed by then. */
  onAbrir: (slug: string) => void;
  /** Opens the process `slug` and selects `element`; the dialog has closed by then. */
  onIr: (destino: { readonly slug: string; readonly element: string }) => void;
  /** #796: opens the map `map` with the node `node` selected; the dialog has closed by then. */
  onMapa?: (uso: MapUse) => void;
  onCerrar: () => void;
}

/** `record[slug]` for a slug of the repository; `constructor` is a valid slug, so never a bare lookup. */
function de<T>(record: Readonly<Record<string, T>>, slug: string): T | undefined {
  return Object.hasOwn(record, slug) ? record[slug] : undefined;
}

export function ProcessTree({ leer, onAbrir, onIr, onMapa, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const A = S.arbolProcesos;
  const dialogo = useRef<HTMLDialogElement>(null);
  const cerrarBoton = useRef<HTMLButtonElement>(null);
  const arbolLista = useRef<HTMLUListElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [leido, setLeido] = useState<{
    readonly arbol: Arbol; readonly nombres: ReadonlyMap<string, string>; readonly enLienzo: string;
    /** #796: by slug, the map nodes that show the process; `undefined` in a repository without maps. */
    readonly enMapas?: ReadonlyMap<string, readonly EnMapa[]>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const locale = useLocale();
  /** #1050: by slug, why the process cannot be read; `id` is the one held for a model that declares none. */
  const [ilegibles, setIlegibles] = useState<ReadonlyMap<string, { readonly id: string | undefined; readonly motivo: string }>>(new Map());

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    cerrarBoton.current?.focus();
    let vigente = true;
    leer().then(({ documento, enLienzo }) => {
      if (!vigente) return;
      const procesos = processesOf(documento);
      let enMapas: Map<string, readonly EnMapa[]> | undefined;
      if (documento.maps !== undefined) {
        const indice = indiceDe(documento);
        enMapas = new Map(procesos.map((p) => {
          const usos = p.id === undefined ? [] : indice.processes.get(p.id) ?? [];
          const textos = etiquetasDeUsos(documento, usos);
          return [p.slug, usos.map((uso, i) => ({ ...uso, texto: textos[i]! }))];
        }));
      }
      setLeido({ arbol: processTree(documento), nombres: new Map(procesos.map((p) => [p.slug, p.name])), enLienzo, ...(enMapas !== undefined ? { enMapas } : {}) });
      setElegido(enLienzo);
      // #1050: the tree reads the calls with a pattern, which is silent on a broken model: each one is
      // parsed after the tree is up, yielding between them.
      void (async () => {
        const fallan = new Map<string, { id: string | undefined; motivo: string }>();
        for (const p of procesos) {
          await new Promise((listo) => setTimeout(listo, 0));
          if (!vigente) return;
          try { await readCatalogReferences(p.model.xml); } catch (e) {
            fallan.set(p.slug, { id: processIds(p.model.xml).length === 0 ? p.model.id : undefined, motivo: motivoDelModelo(e, p.model.xml, locale, S.catalogo) });
          }
        }
        if (vigente && fallan.size > 0) setIlegibles(fallan);
      })();
    }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Once drawn, the focus goes to the canvas process's node (the first one, if it shows twice).
  useEffect(() => {
    if (leido !== null) arbolLista.current?.querySelector<HTMLElement>('[role="treeitem"][aria-current="true"]')?.focus();
  }, [leido]);

  /**
   * Closes and puts the focus back where it was. Opened from the File menu, that was an entry the
   * menu has hidden by now: the focus goes to the menu's own button instead.
   */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }
  const abrir = (slug: string): void => { cerrar(); onAbrir(slug); };
  const ir = (slug: string, element: string): void => { cerrar(); onIr({ slug, element }); };
  const irAlMapa = (uso: MapUse): void => { cerrar(); onMapa?.({ map: uso.map, node: uso.node }); };

  const nombre = (slug: string): string => leido?.nombres.get(slug) ?? slug;
  const llamadas = (slug: string): readonly ProcessCall[] => (leido === null ? [] : de(leido.arbol.calls, slug) ?? []);
  const nombreLlamada = (slug: string, element: string): string => llamadas(slug).find((c) => c.element === element)?.name ?? element;
  /** A broken model declares no id, so a call to it reads as missing: the id held for it says which it is. */
  const ilegibleLlamado = (calledElement: string): string | undefined => {
    const id = calledElement.slice(calledElement.lastIndexOf(':') + 1);
    const slug = [...ilegibles].find(([, p]) => p.id === id || p.id === calledElement)?.[0];
    return slug === undefined ? undefined : A.llamadaIlegible(nombre(slug), ilegibles.get(slug)!.motivo);
  };

  /**
   * One node and, below it, its children; `padre` is the caller's slug (none on a root). A plain
   * function, not a component: a component declared here would remount the tree on every render.
   */
  function dibujar(nodo: ProcessTreeNode, nivel: number, clave: string, padre?: string): React.JSX.Element {
    const conHijos = nodo.children.length > 0;
    return (
      <li
        key={clave}
        role="treeitem"
        tabIndex={0}
        aria-level={nivel}
        aria-selected={nodo.slug === elegido}
        aria-current={nodo.slug === leido?.enLienzo ? 'true' : undefined}
        {...(conHijos ? { 'aria-expanded': true } : {})}
        {...(nodo.cycle === true ? { 'aria-describedby': `${base}-ciclo` } : {})}
        data-slug={nodo.slug}
        className="arbol-nodo"
        style={{ '--nivel': nivel - 1 } as React.CSSProperties}
        onFocus={(e) => { if (e.target === e.currentTarget) setElegido(nodo.slug); }}
        onClick={(e) => { if ((e.target as Element).closest('button') === null) { e.stopPropagation(); setElegido(nodo.slug); } }}
        onDoubleClick={(e) => { if ((e.target as Element).closest('button') === null) { e.stopPropagation(); abrir(nodo.slug); } }}
        onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') { e.preventDefault(); abrir(nodo.slug); } }}
      >
        <span className="arbol-fila">
          <span className="arbol-nombre">{nombre(nodo.slug)}</span>
          {nodo.cycle === true && <span className="ciclo">{A.ciclo}</span>}
          {nodo.truncated === true && <span className="ciclo">{A.cortado}</span>}
          {padre !== undefined && nodo.elements.length > 0 && <span className="arbol-llamadas">
            {A.llamadoDesde}
            {nodo.elements.map((element) => {
              const texto = nombreLlamada(padre, element);
              return <button key={element} type="button" className="catalogo-uso" title={A.irA(texto, nombre(padre))} onClick={() => ir(padre, element)}>{texto}</button>;
            })}
          </span>}
          {ilegibles.has(nodo.slug) && <small className="catalogo-aviso arbol-ilegible">{A.ilegible(ilegibles.get(nodo.slug)!.motivo)}</small>}
        </span>
        {conHijos && <ul role="group">
          {nodo.children.map((hijo, i) => dibujar(hijo, nivel + 1, `${i}:${hijo.slug}`, nodo.slug))}
        </ul>}
      </li>
    );
  }

  const usos = leido === null || elegido === null ? undefined : de(leido.arbol.usedIn, elegido);
  const enMapas = elegido === null || leido?.enMapas === undefined ? undefined : leido.enMapas.get(elegido) ?? [];

  return (
    <dialog
      ref={dialogo}
      className="catalogo arbol-procesos"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{A.titulo}</h2>
        <button ref={cerrarBoton} type="button" className="boton" onClick={cerrar}>{A.cerrar}</button>
      </header>
      {error !== null && <p className="catalogo-error" role="alert">{A.error(error)}</p>}
      {/* Always in the page, so that what is found later is announced. */}
      <p className="catalogo-borrador" role="status">{ilegibles.size > 0 && A.ilegibles(ilegibles.size)}</p>
      {leido?.arbol.truncated === true && <p className="catalogo-error" role="status">{A.arbolTruncado}</p>}
      {error === null && leido === null && <p className="catalogo-detalle catalogo-vacio" role="status">{A.pendiente}</p>}
      {leido !== null && <div className="catalogo-cuerpo">
        <div className="catalogo-lista">
          <ul ref={arbolLista} role="tree" aria-labelledby={`${base}-titulo`} className="arbol-raiz">
            {leido.arbol.roots.map((raiz, i) => dibujar(raiz, 1, `${i}:${raiz.slug}`))}
          </ul>
          <small id={`${base}-ciclo`} hidden>{A.cicloNota}</small>
          {leido.arbol.unresolved.length > 0 && <section aria-labelledby={`${base}-sin-resolver`}>
            <h3 id={`${base}-sin-resolver`}>{A.sinResolver}</h3>
            <ul className="catalogo-usos arbol-sin-resolver">
              {leido.arbol.unresolved.map((u) => {
                const texto = u.name ?? u.element;
                return (
                  <li key={`${u.process}:${u.element}`}>
                    <button type="button" className="catalogo-uso" title={A.irA(texto, nombre(u.process))} onClick={() => ir(u.process, u.element)}>
                      {nombre(u.process)} › {texto}
                    </button>
                    <small className="catalogo-aviso">{u.reason === 'empty' ? A.sinDestino : ilegibleLlamado(u.calledElement) ?? A.noExiste(u.calledElement)}</small>
                  </li>
                );
              })}
            </ul>
          </section>}
        </div>
        {elegido !== null && usos !== undefined && <section className="catalogo-detalle arbol-detalle" aria-labelledby={`${base}-elegido`}>
          <div className="acciones">
            <h3 id={`${base}-elegido`}>{nombre(elegido)}</h3>
            <button type="button" className="boton" onClick={() => abrir(elegido)}>{A.abrirProceso}</button>
          </div>
          <h4>{A.usadoEn}</h4>
          {usos.truncated === true && <p className="catalogo-aviso" role="status">{A.rutasTruncadas}</p>}
          {usos.paths.length === 0
            ? <p className="catalogo-vacio">{usos.callers.length === 0 ? A.sinLlamadas : A.soloEnCiclo}</p>
            : <ul className="catalogo-usos arbol-rutas">
              {usos.paths.map((ruta) => (
                <li key={ruta.join('\u0000')}>
                  {ruta.map((slug, i) => <span key={i}>
                    {i > 0 && <span aria-hidden="true"> › </span>}
                    <button type="button" className="catalogo-uso" onClick={() => abrir(slug)}>{nombre(slug)}</button>
                  </span>)}
                </li>
              ))}
            </ul>}
          {enMapas !== undefined && <>
            <h4>{A.enMapas}</h4>
            {enMapas.length === 0
              ? <p className="catalogo-vacio">{A.enNingunMapa}</p>
              : <ul className="catalogo-usos arbol-en-mapas">
                {enMapas.map((uso) => (
                  <li key={`${uso.map}\u0000${uso.node}`}>
                    <button type="button" className="catalogo-uso" onClick={() => irAlMapa(uso)}>{uso.texto}</button>
                  </li>
                ))}
              </ul>}
          </>}
        </section>}
      </div>}
    </dialog>
  );
}
