/**
 * The canvas tabs (bottom left) as the processes of a repository (ADR-029, #498). With one process
 * the bar looks as it did before: the file name, a ✕ that closes the project, and a «+» — which
 * now adds a process to the same project instead of opening a new one. With two or more, each tab
 * is a process: clicking one switches the canvas, and the active one can be renamed or deleted
 * (never the last). The naming and the confirmation are in-app dialogs: Electron has no
 * `window.prompt`.
 *
 * #791: a «Maps» menu button at the start of the row lists the repository's maps; the chosen one
 * gets a tab of its own, the active one, while the process tabs stay as they were. A click on the
 * tab of the process behind the map only brings it back (`onCambiar` with the active index).
 */
import { useEffect, useRef, useState } from 'react';
import { useStrings } from './i18n';

export interface PestanaProceso {
  readonly slug: string;
  readonly name: string;
}

type Peticion = { tipo: 'nuevo' } | { tipo: 'renombrar'; indice: number } | { tipo: 'borrar'; indice: number };

export function PestanasProcesos(props: {
  /** Every process, in order; one entry for a one-process project. */
  procesos: readonly PestanaProceso[];
  activo: number;
  /** Label of the single tab of a one-process project: the model's file name, as before. */
  archivo: string;
  deshabilitado: boolean;
  /** Where a call activity came from (#461): shows a «Back to …» crumb. */
  origen: string | null;
  onVolver: () => void;
  onCambiar: (indice: number) => void;
  onNuevo: (nombre: string) => void;
  onRenombrar: (indice: number, nombre: string) => void;
  onBorrar: (indice: number) => void;
  onCerrarProyecto: () => void;
  idRegion: string;
  /** #791: the maps in list order; `undefined` (a loose diagram) has no Maps entry. */
  mapas?: readonly { readonly id: string; readonly name: string }[] | undefined;
  /** #791: the map on the canvas; `null` while the process `activo` is. */
  mapa?: { readonly id: string; readonly name: string } | null;
  onMapa?: (id: string) => void;
  /** #791: a new value opens the Maps list (File → Open map…). */
  pedirMapas?: number;
}): React.JSX.Element {
  const S = useStrings();
  const [peticion, setPeticion] = useState<Peticion | null>(null);
  const [nombre, setNombre] = useState('');
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (peticion !== null && !dialogo.current?.open) dialogo.current?.showModal();
  }, [peticion]);
  const varios = props.procesos.length > 1;
  const mapa = props.mapa ?? null;
  /** The process tab that is the active one: none while a map is on the canvas. */
  const actual = mapa === null ? props.activo : -1;
  const [listaAbierta, setListaAbierta] = useState(false);
  const botonMapas = useRef<HTMLButtonElement>(null);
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
  const cerrar = (): void => { dialogo.current?.close(); setPeticion(null); };
  const pedir = (p: Peticion): void => {
    setNombre(p.tipo === 'nuevo' ? S.procesos.nombrePorDefecto(props.procesos.length + 1) : props.procesos[p.indice]?.name ?? '');
    setPeticion(p);
  };
  const aceptar = (): void => {
    if (peticion === null) return;
    const limpio = nombre.trim();
    if (peticion.tipo === 'borrar') props.onBorrar(peticion.indice);
    else if (limpio === '') return;
    else if (peticion.tipo === 'nuevo') props.onNuevo(limpio);
    else props.onRenombrar(peticion.indice, limpio);
    cerrar();
  };
  const activo = props.procesos[props.activo];

  return (
    <nav id={props.idRegion} className="diagramas">
      {props.mapas !== undefined && (
        <span className="mapas">
          <button ref={botonMapas} type="button" className="boton" aria-haspopup="menu" aria-expanded={listaAbierta} aria-controls={listaAbierta ? 'mapas-lista' : undefined}
            disabled={props.deshabilitado} onClick={() => setListaAbierta(!listaAbierta)}
            onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setListaAbierta(true); } }}>
            {S.mapas.boton}
          </button>
          {listaAbierta && (
            <div ref={lista} id="mapas-lista" role="menu" aria-label={S.mapas.boton} className="mapas-lista" onKeyDown={teclaLista}>
              {props.mapas.length === 0
                ? <button type="button" role="menuitem" tabIndex={-1} aria-disabled="true">{S.mapas.vacio}</button>
                : props.mapas.map((m) => (
                  <button key={m.id} type="button" role="menuitem" tabIndex={-1} onClick={() => { cerrarLista(true); props.onMapa?.(m.id); }}>{m.name}</button>
                ))}
            </div>
          )}
        </span>
      )}
      {mapa !== null && (
        <span className="pestana activa">
          <button type="button" className="pestana-mapa" aria-current="true">{S.mapas.pestana(mapa.name)}</button>
        </span>
      )}
      {props.origen !== null && (
        <button type="button" className="enlace volver-origen" disabled={props.deshabilitado} onClick={props.onVolver}>
          {S.procesos.volverA(props.origen)}
        </button>
      )}
      {varios ? props.procesos.map((p, i) => (
        <span key={p.slug} className={`pestana${i === actual ? ' activa' : ''}`}>
          <button type="button" className="pestana-proceso" aria-current={i === actual ? 'true' : undefined} disabled={props.deshabilitado} onClick={() => { if (i !== actual) props.onCambiar(i); }}>
            {p.name}
          </button>
          {i === actual && <>
            <button type="button" className="cerrar" aria-label={S.procesos.renombrarProceso(p.name)} title={S.procesos.renombrar} disabled={props.deshabilitado} onClick={() => pedir({ tipo: 'renombrar', indice: i })}>✎</button>
            <button type="button" className="cerrar" aria-label={S.procesos.borrarProceso(p.name)} title={S.procesos.borrar} disabled={props.deshabilitado} onClick={() => pedir({ tipo: 'borrar', indice: i })}>✕</button>
          </>}
        </span>
      )) : (
        // Un proceso: la pestaña de siempre (LILA-208), y su ✕ sigue cerrando el proyecto con la
        // guardia de cambios sin guardar de `projectAction('new')`.
        <span className={`pestana${mapa === null ? ' activa' : ''}`}>
          {/* #791: behind a map, the one process's name is what brings it back. */}
          {mapa === null ? props.archivo
            : <button type="button" className="pestana-proceso" disabled={props.deshabilitado} onClick={() => props.onCambiar(0)}>{props.archivo}</button>}
          <button type="button" className="cerrar" aria-label={S.app.cerrarArchivo(props.archivo)} title={S.app.cerrarDiagrama} disabled={props.deshabilitado} onClick={props.onCerrarProyecto}>✕</button>
        </span>
      )}
      <button type="button" className="boton icono" aria-label={S.procesos.nuevo} title={S.procesos.nuevo} disabled={props.deshabilitado} onClick={() => pedir({ tipo: 'nuevo' })}>+</button>

      {peticion !== null && (
        <dialog ref={dialogo} className="confirmar-reemplazo dialogo-proceso" aria-labelledby="proceso-titulo" onCancel={(e) => { e.preventDefault(); cerrar(); }}>
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); aceptar(); }}>
            <h2 id="proceso-titulo">
              {peticion.tipo === 'nuevo' ? S.procesos.tituloNuevo : peticion.tipo === 'renombrar' ? S.procesos.tituloRenombrar : S.procesos.tituloBorrar}
            </h2>
            {peticion.tipo === 'borrar'
              ? <p>{S.procesos.confirmarBorrar(props.procesos[peticion.indice]?.name ?? activo?.name ?? '')}</p>
              : (
                <label className="campo-proceso">
                  {S.procesos.nombre}
                  <input type="text" value={nombre} autoFocus onChange={(e) => setNombre(e.target.value)} />
                </label>
              )}
            <div className="acciones">
              <button type="submit" className="boton primario" disabled={peticion.tipo !== 'borrar' && nombre.trim() === ''}>
                {peticion.tipo === 'nuevo' ? S.procesos.crear : peticion.tipo === 'renombrar' ? S.procesos.renombrar : S.procesos.borrar}
              </button>
              <button type="button" className="boton" onClick={cerrar}>{S.app.cancelar}</button>
            </div>
          </form>
        </dialog>
      )}
    </nav>
  );
}
