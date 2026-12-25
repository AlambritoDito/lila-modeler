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
 * tab of the process behind the map only brings it back (`onCambiar` with the active index). The
 * button, its list and the map tab are `MapsMenu.tsx` (#793), which adds New, Rename and Delete.
 */
import { useEffect, useRef, useState } from 'react';
import { QualityDeleteLines } from './calidad/DeleteQuality';
import { AvisoConfirmacion, cerrarDialogo, mismoContenido, sinDobleClic, type Aviso } from './confirmacion';
import { useStrings } from './i18n';
import { MapsMenu } from './MapsMenu';
import { DeleteProcessVersions } from './versiones/DeleteProcessVersions';

export interface PestanaProceso {
  /** What tells it from another one that took its slug (version 3 repositories). */
  readonly id?: string;
  readonly slug: string;
  readonly name: string;
}

/** #1045: a dialog keeps the process it names, never its position: a reload moves the others under it. */
type Objetivo = { proyecto: string | undefined; proceso: PestanaProceso };
type Peticion = { tipo: 'nuevo' } | ({ tipo: 'renombrar' } & Objetivo) | ({ tipo: 'borrar'; usos: readonly string[]; roles: readonly string[]; mediciones: number; versiones: readonly string[]; registros: readonly [readonly string[], readonly string[]] } & Objetivo);

export function PestanasProcesos(props: {
  /** #1045: the project's id: a process of another one with the same slug is another process. */
  proyecto?: string | undefined;
  /** Every process, in order; one entry for a one-process project. */
  procesos: readonly PestanaProceso[];
  activo: number;
  /** Label of the single tab of a one-process project: the model's file name, as before. */
  archivo: string;
  deshabilitado: boolean;
  /** The name of where «Back to …» goes (#461; #796: the top of the trail of maps and processes); `null`, no crumb. */
  origen: string | null;
  onVolver: () => void;
  onCambiar: (indice: number) => void;
  onNuevo: (nombre: string) => void;
  onRenombrar: (indice: number, nombre: string) => void;
  /** `conVersiones`: its versions go too (#1238). */
  onBorrar: (indice: number, conVersiones: boolean) => void;
  onCerrarProyecto: () => void;
  idRegion: string;
  /** #791: the maps in list order; `undefined` (a loose diagram) has no Maps entry. */
  mapas?: readonly { readonly id: string; readonly name: string }[] | undefined;
  /** #791: the map on the canvas; `null` while the process `activo` is. */
  mapa?: { readonly id: string; readonly name: string } | null;
  onMapa?: (id: string) => void;
  /** #796: «Open the map», at the top of the Maps list. */
  onAbrirElMapa?: () => void;
  /** #791: a new value opens the Maps list (File → Open map…). */
  pedirMapas?: number;
  /** #793: «New map…», and «Rename…»/«Delete…» on the map tab (`MapsMenu`). */
  onNuevoMapa?: ((nombre: string, tipo?: string) => void) | undefined;
  /** #1165: «New map…» asks the kind (`MapsMenu`). */
  elegirTipoDeMapa?: boolean | undefined;
  onRenombrarMapa?: (id: string, nombre: string) => void;
  onBorrarMapa?: (id: string) => void;
  /** #793: the nodes of other maps that target the map `id`, as `<map name> › <node shown name>`. */
  usosDeMapa?: (id: string) => readonly string[];
  /** #793: the map nodes that target the process at `indice`; its delete confirmation lists them. */
  usosDeProceso?: (indice: number) => readonly string[];
  /** #803: the names of the roles with a pool link to the process at `indice`; the same confirmation names them. */
  rolesDeProceso?: (indice: number) => readonly string[];
  /** #970: how many KPI measurements the process at `indice` has: they are kept, and the same confirmation says so (RM-05 § 10.4). */
  medicionesDeProceso?: (indice: number) => number;
  /** #1308: what the same confirmation says of the quality records about the process (`qualityDeleteLines`, RM-10 § 5.3), with its versions or without. */
  registrosDeProceso?: (indice: number, conVersiones: boolean) => readonly string[];
  /** #1238: the ids of the versions of the process at `indice`: the same confirmation says how many. */
  versionesDeProceso?: (indice: number) => readonly string[];
}): React.JSX.Element {
  const S = useStrings();
  const [peticion, setPeticion] = useState<Peticion | null>(null);
  const [nombre, setNombre] = useState('');
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [conVersiones, setConVersiones] = useState(false);
  const botonAceptar = useRef<HTMLButtonElement>(null);
  const botonNuevo = useRef<HTMLButtonElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (peticion === null || dialogo.current?.open) return;
    dialogo.current?.showModal();
    // #1238: not on the box of the versions, which comes first.
    if (peticion.tipo === 'borrar') botonAceptar.current?.focus();
  }, [peticion]);
  const varios = props.procesos.length > 1;
  const mapa = props.mapa ?? null;
  /** The process tab that is the active one: none while a map is on the canvas. */
  const actual = mapa === null ? props.activo : -1;
  const cerrar = (): void => { cerrarDialogo(dialogo.current, botonNuevo.current); setPeticion(null); };
  const pedir = (p: Peticion): void => {
    setNombre(p.tipo === 'nuevo' ? S.procesos.nombrePorDefecto(props.procesos.length + 1) : p.proceso.name);
    setAviso(null);
    setConVersiones(false);
    setPeticion(p);
  };
  const registrosDe = (i: number): [readonly string[], readonly string[]] => [props.registrosDeProceso?.(i, false) ?? [], props.registrosDeProceso?.(i, true) ?? []];
  const pedirBorrar = (i: number): void => pedir({ tipo: 'borrar', proyecto: props.proyecto, proceso: props.procesos[i]!, usos: props.usosDeProceso?.(i) ?? [], roles: props.rolesDeProceso?.(i) ?? [], mediciones: props.medicionesDeProceso?.(i) ?? 0, versiones: props.versionesDeProceso?.(i) ?? [], registros: registrosDe(i) });
  const aceptar = (): void => {
    // While a file operation holds the app nothing would be done: the dialog stays.
    if (peticion === null || props.deshabilitado) return;
    const limpio = nombre.trim();
    if (peticion.tipo !== 'borrar' && limpio === '') return;
    if (peticion.tipo === 'nuevo') props.onNuevo(limpio);
    else {
      const { proceso } = peticion;
      const i = props.proyecto !== peticion.proyecto ? -1 : props.procesos.findIndex((p) => (proceso.id === undefined ? p.slug === proceso.slug : p.id === proceso.id));
      if (i < 0 || !varios) { setAviso({ texto: varios ? S.app.confirmarPerdido(proceso.name) : S.procesos.soloUno, fin: true }); return; }
      if (peticion.tipo === 'renombrar') props.onRenombrar(i, limpio);
      else if (props.procesos[i]!.name === proceso.name && mismoContenido(props.usosDeProceso?.(i) ?? [], peticion.usos) && mismoContenido(props.rolesDeProceso?.(i) ?? [], peticion.roles) && (props.medicionesDeProceso?.(i) ?? 0) === peticion.mediciones && mismoContenido(props.versionesDeProceso?.(i) ?? [], peticion.versiones) && registrosDe(i).every((lineas, caja) => mismoContenido(lineas, peticion.registros[caja]!))) props.onBorrar(i, conVersiones);
      else { pedirBorrar(i); setAviso({ texto: S.app.confirmarCambio, fin: false }); return; }
    }
    cerrar();
  };

  return (
    <nav id={props.idRegion} className="diagramas">
      {props.mapas !== undefined && (
        <MapsMenu proyecto={props.proyecto} mapas={props.mapas} mapa={mapa} deshabilitado={props.deshabilitado} onMapa={props.onMapa} onAbrirElMapa={props.onAbrirElMapa} pedirMapas={props.pedirMapas}
          onNuevo={props.onNuevoMapa} elegirTipo={props.elegirTipoDeMapa} onRenombrar={props.onRenombrarMapa} onBorrar={props.onBorrarMapa} usos={props.usosDeMapa} />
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
            <button type="button" className="cerrar" aria-label={S.procesos.renombrarProceso(p.name)} title={S.procesos.renombrar} disabled={props.deshabilitado} onClick={() => pedir({ tipo: 'renombrar', proyecto: props.proyecto, proceso: p })}>✎</button>
            <button type="button" className="cerrar" aria-label={S.procesos.borrarProceso(p.name)} title={S.procesos.borrar} disabled={props.deshabilitado} onClick={() => pedirBorrar(i)}>✕</button>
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
      <button ref={botonNuevo} type="button" className="boton icono" aria-label={S.procesos.nuevo} title={S.procesos.nuevo} disabled={props.deshabilitado} onClick={() => pedir({ tipo: 'nuevo' })}>+</button>

      {peticion !== null && (
        <dialog ref={dialogo} className="confirmar-reemplazo dialogo-proceso" aria-labelledby="proceso-titulo" onClickCapture={aviso === null ? undefined : sinDobleClic}
          // A key held since the button that opened this does not answer it: a deleted process has no undo.
          onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
          onCancel={(e) => { e.preventDefault(); cerrar(); }}>
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); aceptar(); }}>
            <h2 id="proceso-titulo">
              {peticion.tipo === 'nuevo' ? S.procesos.tituloNuevo : peticion.tipo === 'renombrar' ? S.procesos.tituloRenombrar : S.procesos.tituloBorrar}
            </h2>
            {aviso !== null && <AvisoConfirmacion aviso={aviso} detalle="proceso-detalle" />}
            {aviso?.fin === true ? null : peticion.tipo === 'borrar'
              ? <div id="proceso-detalle">
                <p>{S.procesos.confirmarBorrar(peticion.proceso.name)}</p>
                {/* #793: the map nodes that show it become placeholders in the same change (RM-02 § 7.3). */}
                {peticion.usos.length > 0 && <>
                  <p>{S.procesos.confirmarBorrarEnMapas}</p>
                  <ul className="usos-mapa">{peticion.usos.map((u, i) => <li key={i}>{u}</li>)}</ul>
                </>}
                {/* #803: the roles that lose a pool link with it (RM-03 § 7), after the map nodes. */}
                {peticion.roles.length > 0 && <p>{S.procesos.confirmarBorrarEnRoles(peticion.roles.length, peticion.roles.join(', '))}</p>}
                {peticion.mediciones > 0 && <p>{S.procesos.confirmarBorrarMediciones(peticion.mediciones)}</p>}
                <DeleteProcessVersions count={peticion.versiones.length} checked={conVersiones} onChange={setConVersiones} />
                {/* The box changes what is counted. */}
                <div aria-live="polite"><QualityDeleteLines lines={peticion.registros[conVersiones ? 1 : 0]} /></div>
              </div>
              : (
                <label className="campo-proceso">
                  {S.procesos.nombre}
                  <input type="text" value={nombre} autoFocus onChange={(e) => setNombre(e.target.value)} />
                </label>
              )}
            <div className="acciones">
              {aviso?.fin !== true && <button ref={botonAceptar} type="submit" className="boton primario" aria-disabled={props.deshabilitado || undefined} disabled={peticion.tipo !== 'borrar' && nombre.trim() === ''}>
                {peticion.tipo === 'nuevo' ? S.procesos.crear : peticion.tipo === 'renombrar' ? S.procesos.renombrar : S.procesos.borrar}
              </button>}
              <button type="button" className="boton" onClick={cerrar}>{aviso?.fin === true ? S.app.cerrar : S.app.cancelar}</button>
            </div>
          </form>
        </dialog>
      )}
    </nav>
  );
}
