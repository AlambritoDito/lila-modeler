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
import { MAP_KINDS } from '@lila-modeler/engine/project';
import { AvisoConfirmacion, cerrarDialogo, mismoContenido, sinDobleClic, type Aviso } from './confirmacion';
import { useLocale, useStrings } from './i18n';
import { nombreDeClase } from './mapa/objetos';

export interface MapaListado {
  readonly id: string;
  readonly name: string;
  /** The map's kind token (RM-07 § 2); absent for a process map. */
  readonly kind?: string | undefined;
}

type Objetivo = { proyecto: string | undefined; mapa: MapaListado };
type Peticion = { tipo: 'nuevo' } | ({ tipo: 'renombrar' } & Objetivo) | ({ tipo: 'borrar'; usos: readonly string[] } & Objetivo);

export function MapsMenu(props: {
  /** #1045: the project's id: a map of another one with the same id is another map. */
  proyecto?: string | undefined;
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
  onNuevo?: ((nombre: string, tipo?: string) => void) | undefined;
  /** #1165: the «New map» dialog asks the kind; only for an `onNuevo` that takes it. */
  elegirTipo?: boolean | undefined;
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
  /** The kind picked for a new map; `''`, a process map. */
  const [tipo, setTipo] = useState('');
  const locale = useLocale();
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (peticion !== null && !dialogo.current?.open) dialogo.current?.showModal();
  }, [peticion]);
  const pedir = (p: Peticion): void => {
    setNombre(p.tipo === 'renombrar' ? p.mapa.name : '');
    setTipo('');
    setAviso(null);
    setPeticion(p);
  };
  const pedirBorrar = (m: MapaListado): void => pedir({ tipo: 'borrar', proyecto: props.proyecto, mapa: m, usos: props.usos?.(m.id) ?? [] });
  const cerrar = (): void => { cerrarDialogo(dialogo.current, botonMapas.current); setPeticion(null); };
  const aceptar = (): void => {
    // While a file operation holds the app nothing would be done: the dialog stays.
    if (peticion === null || props.deshabilitado) return;
    const limpio = nombre.trim();
    if (peticion.tipo !== 'borrar' && limpio === '') return;
    // #1045: the map the dialog names, as it is now (`confirmacion.tsx`).
    const ahora = peticion.tipo === 'nuevo' || props.proyecto !== peticion.proyecto ? undefined : props.mapas.find((m) => m.id === peticion.mapa.id);
    if (peticion.tipo !== 'nuevo' && ahora === undefined) { setAviso({ texto: S.app.confirmarPerdido(peticion.mapa.name), fin: true }); return; }
    if (peticion.tipo === 'borrar') {
      if (ahora!.name !== peticion.mapa.name || !mismoContenido(props.usos?.(ahora!.id) ?? [], peticion.usos)) {
        pedirBorrar(ahora!);
        setAviso({ texto: S.app.confirmarCambio, fin: false });
        return;
      }
      cerrar();
      // The tab that opened the dialog goes with the map: focus goes to the Maps button.
      botonMapas.current?.focus();
      props.onBorrar?.(peticion.mapa.id);
      return;
    }
    cerrar();
    if (peticion.tipo !== 'nuevo') props.onRenombrar?.(peticion.mapa.id, limpio);
    // A process map has no token, so none is passed.
    else if (tipo === '') props.onNuevo?.(limpio);
    else props.onNuevo?.(limpio, tipo);
  };
  const mapa = props.mapa;
  // Kinds are said once some map has one: a repository of process maps only reads as before.
  const conClases = props.mapas.some((m) => m.kind !== undefined);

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
                <button key={m.id} type="button" role="menuitem" tabIndex={-1} onClick={() => { cerrarLista(true); props.onMapa?.(m.id); }}>
                  {m.name}{conClases && <> <small className="mapas-tipo">{nombreDeClase(S, locale, m.kind)}</small></>}
                </button>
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
              onClick={() => pedir({ tipo: 'renombrar', proyecto: props.proyecto, mapa })}>✎</button>
          )}
          {props.onBorrar !== undefined && (
            <button type="button" className="cerrar" aria-label={S.mapas.borrarMapa(mapa.name)} title={S.mapas.borrar} disabled={props.deshabilitado}
              onClick={() => pedirBorrar(mapa)}>✕</button>
          )}
        </span>
      )}

      {peticion !== null && (
        <dialog ref={dialogo} className="confirmar-reemplazo dialogo-mapa" aria-labelledby="mapa-titulo" onClickCapture={aviso === null ? undefined : sinDobleClic} onCancel={(e) => { e.preventDefault(); cerrar(); }}>
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); aceptar(); }}>
            <h2 id="mapa-titulo">
              {peticion.tipo === 'nuevo' ? S.mapas.tituloNuevo : peticion.tipo === 'renombrar' ? S.mapas.tituloRenombrar : S.mapas.tituloBorrar}
            </h2>
            {aviso !== null && <AvisoConfirmacion aviso={aviso} detalle="mapa-detalle" />}
            {aviso?.fin === true ? null : peticion.tipo === 'borrar'
              ? <div id="mapa-detalle">
                <p>{S.mapas.confirmarBorrar(peticion.mapa.name)}</p>
                {peticion.usos.length > 0 && <>
                  <p>{S.mapas.confirmarBorrarUsos}</p>
                  <ul className="usos-mapa">{peticion.usos.map((u, i) => <li key={i}>{u}</li>)}</ul>
                </>}
              </div>
              : (<>
                <label className="campo-proceso">
                  {S.mapas.nombre}
                  <input type="text" value={nombre} autoFocus onChange={(e) => setNombre(e.target.value)} />
                </label>
                {peticion.tipo === 'nuevo' && props.elegirTipo === true && (
                  <label className="campo-proceso">
                    {S.mapas.tipo}
                    <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
                      <option value="">{S.mapas.tipoProcesos}</option>
                      {Object.entries(MAP_KINDS).map(([token, fila]) => <option key={token} value={token}>{fila.names[locale]}</option>)}
                    </select>
                  </label>
                )}
              </>)}
            <div className="acciones">
              {aviso?.fin !== true && <button type="submit" className="boton primario" aria-disabled={props.deshabilitado || undefined} disabled={peticion.tipo !== 'borrar' && nombre.trim() === ''}>
                {peticion.tipo === 'nuevo' ? S.mapas.crear : peticion.tipo === 'renombrar' ? S.mapas.renombrar : S.mapas.borrar}
              </button>}
              <button type="button" className="boton" onClick={cerrar}>{aviso?.fin === true ? S.app.cerrar : S.app.cancelar}</button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
