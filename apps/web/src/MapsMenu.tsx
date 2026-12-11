/**
 * The Maps menu of the process tab row (#791, split out of `PestanasProcesos.tsx` by #793): the
 * «Maps» menu button with the repository's maps and «New map…», and the tab of the map on the
 * canvas with its «Rename…» (✎) and «Delete…» (✕), as the active process tab has them. The naming
 * and the confirmation are in-app dialogs, the same pattern as the process tabs' ones: modal (focus
 * kept inside), Esc cancels, and the browser gives focus back to what opened them.
 *
 * The delete confirmation lists the nodes of other maps that target the map (`usos`, as
 * `<map name> › <node shown name>`): they become placeholders in the same change (RM-02 § 7.4).
 */
import { useEffect, useRef, useState } from 'react';
import { useStrings } from './i18n';

export interface MapaListado {
  readonly id: string;
  readonly name: string;
}

type Peticion = { tipo: 'nuevo' } | { tipo: 'renombrar'; mapa: MapaListado } | { tipo: 'borrar'; mapa: MapaListado; usos: readonly string[] };

export function MapsMenu(props: {
  /** The maps in list order. */
  mapas: readonly MapaListado[];
  /** The map on the canvas; `null` while a process is. */
  mapa: MapaListado | null;
  deshabilitado: boolean;
  onMapa?: ((id: string) => void) | undefined;
  /** #796: «Open the map» (the first root map, RM-02 § 1.1), the first entry while there are maps. */
  onAbrirElMapa?: (() => void) | undefined;
  /** A new value opens the list (File → Open map…). */
  pedirMapas?: number | undefined;
  /** #793: «New map…» with a name already trimmed and not empty; none without it. */
  onNuevo?: ((nombre: string) => void) | undefined;
  /** #793: «Rename…» of the map on the canvas, with a name already trimmed and not empty. */
  onRenombrar?: ((id: string, nombre: string) => void) | undefined;
  /** #793: «Delete…» of the map on the canvas, after the confirmation. */
  onBorrar?: ((id: string) => void) | undefined;
  /** #793: the nodes of OTHER maps that target `id`, as the confirmation lists them. */
  usos?: ((id: string) => readonly string[]) | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const [listaAbierta, setListaAbierta] = useState(false);  const botonMapas = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const items = (): HTMLButtonElement[] => [...lista.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []];
  const cerrarLista = (enfocar: boolean): void => { setListaAbierta(false); if (enfocar) botonMapas.current?.focus(); };
  useEffect(() => { if (props.pedirMapas) setListaAbierta(true); }, [props.pedirMapas]);
  useEffect(() => {
    if (!listaAbierta) return undefined;
    items()[0]?.focus();
    // A press outside the button and the list closes it, as the bar's menus do.
    const fuera = (e: PointerEvent): void => {
      if (!lista.current?.contains(e.target as Node) && !botonMapas.current?.contains(e.target as Node)) setListaAbierta(false);
    };
    document.addEventListener('pointerdown', fuera);
    return () => document.removeEventListener('pointerdown', fuera);
  }, [listaAbierta]);
  /** Arrows, Home and End move through the list; Esc closes it and Tab leaves it (menu button pattern). */
  const teclaLista = (e: React.KeyboardEvent): void => {
    const todos = items();
    const i = todos.indexOf(document.activeElement as HTMLButtonElement);
    const ir = (j: number): void => { e.preventDefault(); todos[(j + todos.length) % todos.length]?.focus(); };
    if (e.key === 'ArrowDown') ir(i + 1);
    else if (e.key === 'ArrowUp') ir(i - 1);
    else if (e.key === 'Home') ir(0);
    else if (e.key === 'End') ir(todos.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrarLista(true); }
    else if (e.key === 'Tab') setListaAbierta(false);
  };

  const [peticion, setPeticion] = useState<Peticion | null>(null);
  const [nombre, setNombre] = useState('');
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (peticion !== null && !dialogo.current?.open) dialogo.current?.showModal();
  }, [peticion]);
  const pedir = (p: Peticion): void => {
    setNombre(p.tipo === 'renombrar' ? p.mapa.name : '');
    setPeticion(p);
  };
  const cerrar = (): void => { dialogo.current?.close(); setPeticion(null); };
  const aceptar = (): void => {
    if (peticion === null) return;
    const limpio = nombre.trim();
    if (peticion.tipo === 'borrar') {
      cerrar();
      // The tab that opened the dialog goes with the map: focus goes to the Maps button.
      botonMapas.current?.focus();
      props.onBorrar?.(peticion.mapa.id);
      return;
    }
    if (limpio === '') return;
    cerrar();
    if (peticion.tipo === 'nuevo') props.onNuevo?.(limpio);
    else props.onRenombrar?.(peticion.mapa.id, limpio);
  };
  const mapa = props.mapa;

  return (
    <>
      <span className="mapas">
        <button ref={botonMapas} type="button" className="boton" aria-haspopup="menu" aria-expanded={listaAbierta} aria-controls={listaAbierta ? 'mapas-lista' : undefined}
          disabled={props.deshabilitado} onClick={() => setListaAbierta(!listaAbierta)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setListaAbierta(true); } }}>
          {S.mapas.boton}
        </button>
        {listaAbierta && (
          <div ref={lista} id="mapas-lista" role="menu" aria-label={S.mapas.boton} className="mapas-lista" onKeyDown={teclaLista}>
            {props.mapas.length > 0 && props.onAbrirElMapa !== undefined && <>
              <button type="button" role="menuitem" tabIndex={-1} onClick={() => { cerrarLista(true); props.onAbrirElMapa?.(); }}>{S.mapas.abrirElMapa}</button>
              <hr role="separator" />
            </>}
            {props.mapas.length === 0
              ? <button type="button" role="menuitem" tabIndex={-1} aria-disabled="true">{S.mapas.vacio}</button>
              : props.mapas.map((m) => (
                <button key={m.id} type="button" role="menuitem" tabIndex={-1} onClick={() => { cerrarLista(true); props.onMapa?.(m.id); }}>{m.name}</button>
              ))}
            {props.onNuevo !== undefined && <>
              <hr role="separator" />
              <button type="button" role="menuitem" tabIndex={-1} onClick={() => { cerrarLista(true); pedir({ tipo: 'nuevo' }); }}>{S.mapas.nuevo}</button>
            </>}
          </div>
        )}
      </span>
      {mapa !== null && (
        <span className="pestana activa">
          <button type="button" className="pestana-mapa" aria-current="true">{S.mapas.pestana(mapa.name)}</button>
          {props.onRenombrar !== undefined && (
            <button type="button" className="cerrar" aria-label={S.mapas.renombrarMapa(mapa.name)} title={S.mapas.renombrar} disabled={props.deshabilitado}
              onClick={() => pedir({ tipo: 'renombrar', mapa })}>✎</button>
          )}
          {props.onBorrar !== undefined && (
            <button type="button" className="cerrar" aria-label={S.mapas.borrarMapa(mapa.name)} title={S.mapas.borrar} disabled={props.deshabilitado}
              onClick={() => pedir({ tipo: 'borrar', mapa, usos: props.usos?.(mapa.id) ?? [] })}>✕</button>
          )}
        </span>
      )}

      {peticion !== null && (
        <dialog ref={dialogo} className="confirmar-reemplazo dialogo-mapa" aria-labelledby="mapa-titulo" onCancel={(e) => { e.preventDefault(); cerrar(); }}>
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); aceptar(); }}>
            <h2 id="mapa-titulo">
              {peticion.tipo === 'nuevo' ? S.mapas.tituloNuevo : peticion.tipo === 'renombrar' ? S.mapas.tituloRenombrar : S.mapas.tituloBorrar}
            </h2>
            {peticion.tipo === 'borrar'
              ? <>
                <p>{S.mapas.confirmarBorrar(peticion.mapa.name)}</p>
                {peticion.usos.length > 0 && <>
                  <p>{S.mapas.confirmarBorrarUsos}</p>
                  <ul className="usos-mapa">{peticion.usos.map((u, i) => <li key={i}>{u}</li>)}</ul>
                </>}
              </>
              : (
                <label className="campo-proceso">
                  {S.mapas.nombre}
                  <input type="text" value={nombre} autoFocus onChange={(e) => setNombre(e.target.value)} />
                </label>
              )}
            <div className="acciones">
              <button type="submit" className="boton primario" disabled={peticion.tipo !== 'borrar' && nombre.trim() === ''}>
                {peticion.tipo === 'nuevo' ? S.mapas.crear : peticion.tipo === 'renombrar' ? S.mapas.renombrar : S.mapas.borrar}
              </button>
              <button type="button" className="boton" onClick={cerrar}>{S.app.cancelar}</button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
