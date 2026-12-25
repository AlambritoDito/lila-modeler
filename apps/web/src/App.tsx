/**
 * The web app: it holds what every interface needs — project, files, canvas, scenarios and runs, navigation,
 * exports and preferences — and draws a shell over it (#1098). Classic is `ShellClasico.tsx`; Studio (#1099) is
 * `studio/ShellStudio.tsx`, downloaded only when the stored preference asks for it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { projectStore } from './project';
import { processSlug, qualityEnabled, withProcesses, type CatalogObject, type ProcessDocument } from '@lila-modeler/engine/project';
import { storeFiles } from './calidad/adjuntos';
import { useQualityHost } from './calidad/appHost';
import { hiddenCount } from './calidad/comun';
import { useQualityProblems } from './calidad/problems';
import type { Problema } from './escenarioModelo';
import { useIndiceDeUsos } from './mapa/useIndiceDeUsos';
import type { PestanaDock } from './DockSimular';
import type { ProjectDocument } from './store/ProjectStore';
import { useLocale, useStrings } from './i18n';
import type { ModoId, PasoId, PestanaId } from './ids';
// Único punto de la SPA que conoce la implementación concreta (LILA-058, ADR-023): el resto
// del shell habla con `store` solo por el tipo `ProjectStore`. Cambiar de modalidad —
// `DesktopStore` (LILA-071), `RemoteStore` (LILA-086)— es cambiar esta línea.
import type { ProjectStore } from './store/ProjectStore';
// Before the sheets: its components bring their own CSS, which goes first, as it did.
import { useDisposicion, ShellClasico } from './ShellClasico';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import './theme/tokens.css';
import './app.css';
import './theme/montana.css';
import { arranqueDeInterfaz, recordar, useAplicarPreferencias, usePreferencias, VUELTA } from './usePreferencias';
import type { Ajustes } from '../../desktop/src/bridge.js';
import { AlAparecer, AvisoEstudio, LimiteEstudio } from './LimiteEstudio';
// Only the type: what it draws comes by `import()`.
import type { ShellStudio } from './studio/ShellStudio';
import { ocupada, useVersiones } from './useVersiones';
import { useAbrirDesdeFuera, useArchivo, useFaltantes, useGuardadoPendiente, useGuardarYAbrir } from './useArchivo';
import { extrasDe, marcaDeMapas, useOperacionesDeProyecto, usePreguntaMejora, useProyecto, useSinGuardar, type ExtrasRepositorio } from './useProyecto';
import { accionesDeSimulacion, escenarioResuelto, useAbortarAlSalir, useCorridas, useProblemas, useSembrado, useSimulacion, useSimular, type Escenarios } from './useSimulacion';
import { canvasLoadHandlers, serviciosDe, useCanvasLayers, useCanvasLoad, useCanvasMarks, useCanvasReparse, useLienzos, useMapCanvas } from './useLienzos';
import { useNavegacion, useEnfocarBpmn, usePedidoMapa, accionesDeCarga, accionesDeNavegacion, useLlamadas, SIN_RASTRO } from './useNavegacion';
import { accionesDeExportacion, temaClaro } from './useExportaciones';

/** Id del benchmark que trae la app de serie; cualquier otro se elige al vuelo (ver `abrir`). */
const PROCESO_INICIAL = 'pedido';

/** #92: defined in `useProyecto.ts`, re-exported here (#1093). */
export type { ExtrasRepositorio };

/** Defined in `useSimulacion.ts`, re-exported here (#1095). */
export type { Escenarios };
export { temaClaro };

/**
 * #1099: which shell stands. `estudio` is `null` while it is Classic, `'cargando'` while Studio's
 * code is on the way, and then Studio's frame.
 */
function useInterfaz() {
  const [estudio, setEstudio] = useState<null | 'cargando' | typeof ShellStudio>(null);
  const [aviso, setAviso] = useState<'noArranco' | 'noCargo' | null>(null);
  const decidido = useRef(false);
  /** A download that ends after the person left is dropped. */
  const turno = useRef(0);
  /** Set on leaving Studio or its boundary, until the focus is back on Classic. */
  const enfocar = useRef(false);
  function abrir(antes?: void | Promise<void>): void {
    const mio = ++turno.current;
    setEstudio('cargando');
    void Promise.resolve(antes).then(() => import('./studio/ShellStudio')).then(
      (m) => { if (turno.current === mio) setEstudio(() => m.ShellStudio); },
      // The preference stays: the next start tries again.
      () => {
        if (turno.current !== mio) return;
        void recordar({ estudioArrancando: false });
        setEstudio(null);
        setAviso('noCargo');
      },
    );
  }
  function dejar(): void {
    turno.current += 1;
    enfocar.current = true;
    setEstudio(null);
  }
  /** Once, at start, with what was stored. */
  function alLeer(guardadas: Ajustes): void {
    if (decidido.current) return;
    decidido.current = true;
    const arranque = arranqueDeInterfaz(guardadas, window.location.search);
    const escrito = arranque.escribir && recordar(arranque.escribir);
    if (arranque.estudio) abrir(escrito); // The mark is on disk before anything of Studio runs.
    if (arranque.aviso) setAviso('noArranco');
  }
  return { estudio, aviso, setAviso, enfocar, abrir, dejar, alLeer };
}

/** What `App` holds and a shell draws. */
export type Nucleo = ReturnType<typeof useNucleo>;

function useNucleo({ store, bpmnFilesEnabled = true }: { store: ProjectStore; bpmnFilesEnabled?: boolean }) {
  const S = useStrings();
  const {
    keeper, modelador, setModelador, lienzoMapa, confirmarEdicion, alineable, datosPerdidos, setDatosPerdidos, hayCarriles, estado, setEstado,
  } = useLienzos();
  const [procesoId, setProcesoId] = useState(PROCESO_INICIAL);
  const {
    projectId, setProjectId, aperturaActual, apertura, setApertura, projectName, setProjectName, savedToken, setSavedToken,
    projectProblems, setProjectProblems, procesos, setProcesos, activo, setActivo, slugsBorrados, slugsEnDisco,
    extrasDelRepositorio, extras, fijarExtras, catalogoGuardado, setCatalogoGuardado, mapasGuardados, setMapasGuardados,
    deshacerCatalogo, setDeshacerCatalogo, idSinLista, suelto, setSuelto,
  } = useProyecto(S);
  const navegacion = useNavegacion(extras);
  const {
    setEnLienzo, mapaEnLienzo, bpmnEnLienzo, rastro, setRastro, setAvisoLlamada, pedidoMapa, setPedidoMapa, setSeleccionMapa,
    setEnfocarBpmn, seleccionMapa, avisoLlamada,
  } = navegacion;
  /** #674: the catalog panel, a dialog mounted while open. */
  const [catalogoAbierto, setCatalogoAbierto] = useState(false);
  /** #824: the tables view, a dialog mounted while open. */
  const [tablasAbierto, setTablasAbierto] = useState(false);
  /** #674: why the panel's last change was refused. Its own: `ioError` is the app's file notices. */
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null);
  const {
    ioError, setIoError, ioBusy, ioLock, tomarIoLock, pendingAction, setPendingAction, bienvenida, setBienvenida,
    recientes, setRecientes, recientesMenu, setRecientesMenu, replaceDialog, confirmarPerdida, respuestaPerdida,
    exportDialog, cambioExterno, setCambioExterno, perdidasAlExportar, aceptaPerdida, responderPerdida,
  } = useArchivo(S, estado);
  /** #782: the last «is not drawn» notice, so that a later navigation that works takes it away. */
  const avisoSinDibujo = useRef<string | null>(null);
  /**
   * Slug of the process on the canvas (#522), set the moment `modelador.abrir` swaps it — before
   * the render that updates `procesos`/`activo`. A handler from an older render sees them differ.
   */
  const procesoEnLienzo = useRef<string | undefined>(undefined);
  const simulacion = useSimulacion();
  const {
    baseId, setBaseId, setEjecutarPendiente, runs, setRuns, scenarioRevisions,
    setScenarioRevisions, escenarioId, setEscenarioId, escenarios, setEscenarios, otrosProcesos, setOtrosProcesos,
    escenariosVivos, ir, setIr, setErroresModelo, corrida, setCorrida, verCuellos, setVerCuellos,
    verTokens, setVerTokens, reproduciendo, setReproduciendo, comparacion, setComparacion, fallaComparar,
    setFallaComparar, pausaComparar, setPausaComparar, origenDuplicado, sim,
    enVuelo, logs, nodosVistos, sembrados, conocidos,
  } = simulacion;
  const adapter = projectStore(store);
  const [modoElegido, setModo] = useState<ModoId>('modelar');
  /**
   * #791: a map on the canvas is shown in Model. `abrirMapa` switches to Model too; this covers what
   * sets the mode meanwhile (a run that ends lands in Results when the process comes back).
   */
  const modo: ModoId = bpmnEnLienzo ? modoElegido : 'modelar';
  const { revision, setRevision, revisionRef, carga, setCarga, cargaRef, reparseando, reparseandoRef, setReparseando } = useCanvasLoad();
  const [archivo, setArchivo] = useState('model.bpmn');
  /** What a scenario's `model` may name (#610): the project's `model.bpmn`, or the loose file on the canvas. */
  const modelosDeEscenarios = suelto && archivo !== 'model.bpmn' ? ['model.bpmn', archivo] : 'model.bpmn';
  const [pestana, setPestana] = useState<PestanaId>('propiedades');
  const preferenciasDeInterfaz = usePreferencias();
  const interfaz = useInterfaz();
  const {
    tema, avisoTema, decoratedTheme, temaId, temas, seguir, ranuras, avisoSistema, setAvisoSistema, avisoDialog,
    densidad, setDensidad, avanzado, idioma,
  } = preferenciasDeInterfaz;
  const disposicion = useDisposicion();
  const [pestanaDock, setPestanaDock] = useState<PestanaDock>('tareas');
  const locale = useLocale();
  /** The Easter-egg karaoke overlay (QA of #387, Low): while it plays neither ⌘, nor the native
   * menu may open Settings or About on top of it. `Karaoke` keeps its timer in a `ref`, so the
   * re-render this state causes does not restart it. */
  const [karaoke, setKaraoke] = useState(false);
  /** Lote M, C4: the Simulate panel's step on screen (`ScenarioPanel.onPasoVisible`). */
  const [pasoVisible, setPasoVisible] = useState<PasoId | null>(null);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  /** Model's «Validate paths» (the token walk of bpmn-js-token-simulation, LILA-065), on or off. */
  const [rutasActivas, setRutasActivas] = useState(false);

  const { partesDelToken, currentToken, marcaCatalogo, marcaMapas, dirty, tokenRef } = useSinGuardar({
    projectId, projectName, procesos, activo, revision, scenarioRevisions, runs, extras, savedToken, catalogoGuardado, mapasGuardados,
  });
  const { latest, corridaActual, replay } = useCorridas(simulacion, { revision });

  useGuardadoPendiente(adapter, dirty, () => saveWithOutcome());

  const { preguntaMejora, respuestaMejora, mejoraDialog, preguntarMejora, responderMejora } = usePreguntaMejora();
  const { faltantes, setFaltantes, respuestaFaltantes, faltantesDialog, faltantesCancelar, responderFaltantes } = useFaltantes();
  const {
    cancelarCorrida, elegirEscenario, cambiarEscenario, duplicarActivo, anadirEscenario, soltarSeleccion, sembrar,
  } = accionesDeSimulacion(simulacion, { modelador, modo, elegirModo, setSeleccion, latest });
  const { alCambiarModelo, anunciarCarga } = canvasLoadHandlers({
    revisionRef, cargaRef, setRevision, setCarga, setReparseando, setEjecutarPendiente, setCorrida, cancelarCorrida,
  });
  const { abrirMapa, volverAlProceso, cargarProceso } = accionesDeCarga(navegacion, {
    suelto, ioBusy, karaoke, modelador, extrasDelRepositorio, confirmarEdicion, setModo, lienzoMapa, cancelarCorrida,
    anunciarCarga, procesoEnLienzo, setProcesoId, setArchivo, setComparacion, setFallaComparar, setEscenarios,
    setScenarioRevisions, setRuns, nodosVistos, conocidos, sembrados, setEscenarioId, setBaseId, setSeleccion, setCorrida,
    setIr, setProcesos, setActivo, fijarExtras,
  });
  const {
    documentoDelCatalogo, cambiarCatalogo, editarCeldaCatalogo, cambiarCatalogoEnProcesos, deshacerCambioCatalogo,
    borrarMedicionesSinKpi, documentoDeMediciones, escribirMediciones, medicionesDeProceso, versionesDeProceso, escribirMapa,
    escribirCamposDelMapa, usosDeMapa, usosDeProceso, rolesConEnlaceAlProceso, nuevoMapa, renombrarMapa, borrarMapa,
    snapshot, snapshotConRevision, conProcesos, nuevoProceso, renombrarProceso, borrarProceso,
  } = useOperacionesDeProyecto({
    S, modelador, adapter, locale, projectId, projectName, procesoId, archivo, suelto, procesos, activo,
    projectProblems, deshacerCatalogo, catalogoAbierto, currentToken, carga, escenarios, scenarioRevisions, runs,
    revisionRef, cargaRef, ioLock, respuestaPerdida, extrasDelRepositorio, aperturaActual, idSinLista, slugsBorrados,
    slugsEnDisco, escenariosVivos, setIoError, setErrorCatalogo, setProcesos, setActivo, setSavedToken,
    setDeshacerCatalogo, setRastro, fijarExtras, tomarIoLock, aceptaPerdida, preguntarMejora, alCambiarModelo,
    cargarProceso, volverAlProceso, abrirMapa, sembrar, sinRastro: SIN_RASTRO, confirmarEdicion,
  });
  /** #1302: the records the opened project hides, for the notice of the status bar (RM-10 § 3.3); 0 says nothing. */
  const [registrosOcultos, setRegistrosOcultos] = useState(0);
  useEnfocarBpmn(navegacion, { ioBusy, modelador });
  const hayMapa = mapaEnLienzo !== undefined;
  const { LienzoMapa, conLienzoMapa } = useMapCanvas({ modelador, hayMapa, bpmnEnLienzo, keeper, mapa: mapaEnLienzo?.id });
  usePedidoMapa(navegacion);
  /** #791: what `renderMapSvg` reads — the maps, and the processes with the names their tabs show. */
  const documentoDeMapas = useMemo((): ProjectDocument | undefined => {
    if (extras.maps === undefined) return undefined;
    const base: ProjectDocument = { version: 1, id: projectId, name: projectName, model: { id: '', name: archivo, xml: '', revision: 0 },
      scenarios: {}, scenarioRevisions: {}, runs: [], maps: extras.maps, ...(extras.catalog === undefined ? {} : { catalog: extras.catalog }) };
    const uno: ProcessDocument = { ...(idSinLista.current !== undefined ? { id: idSinLista.current } : {}), slug: processSlug(projectName), name: projectName,
      model: base.model, scenarios: {}, scenarioRevisions: {}, runs: [] };
    return withProcesses(base, procesos.length > 0 ? procesos : [uno]);
  }, [extras.maps, extras.catalog, procesos, projectId, projectName, archivo]);
  /**
   * #795: `documentoConProcesos()` for the map node panel, one object per change of the extras or
   * the processes: the panel derives its index, lint and lists once per object, not per selection.
   */
  const documentoDelPanel = useMemo((): ProjectDocument | undefined => {
    if (!hayMapa) return undefined;
    const base = documentoDelCatalogo(extras);
    return procesos.length > 0 ? withProcesses(base, procesos) : base;
    // `documentoDelCatalogo` reads the project's identity, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hayMapa, extras, procesos, projectId, projectName, procesoId, archivo]);
  /** #674: the slug each process is indexed by; a one-process project has no list, and its slug is the project's. */
  const procesosDelCatalogo = procesos.length > 0 ? procesos : [{ slug: processSlug(projectName), name: projectName }];
  const activoDelCatalogo = procesos.length > 0 ? activo : 0;
  /** #674, #1167: the one usage index, for the catalog panel and for the map shown (`mapa/useIndiceDeUsos.ts`). */
  const { indiceCatalogo, relaciones: relacionesDelMapa, paraExportar: relacionesParaExportar } = useIndiceDeUsos({
    catalogoAbierto, documento: documentoDeMapas, mapa: mapaEnLienzo, catalogo: extras.catalog, modelador, procesos, activo, revision, projectName, proyecto: apertura,
  });
  /** #1168: text typed in the panel of a map box and dropped. Its own notice: the click that drops it may be the one that leaves the map, which clears the others. */
  const [borradorPerdido, setBorradorPerdido] = useState<{ readonly aviso: string; seAnadio(objetos: readonly CatalogObject[]): boolean } | null>(null);
  // It goes once an object of that name is listed after all, and with its project.
  useEffect(() => setBorradorPerdido((p) => (p?.seAnadio(extras.catalog ?? []) === true ? null : p)), [extras.catalog]);
  useEffect(() => setBorradorPerdido(null), [apertura]);
  /** Comparing takes the whole width for the two maps (design 06: no side panel). */
  const comparando = modo === 'resultados' && comparacion !== null;
  const {
    abrirElMapa, abrirMapaEnNodo, activarDestino, activarNodo, nombreArriba, volver, abrirProcesoDelArbol, irAUso, irAUsoDeRiesgo,
    irDesdeFicha, cambiarProceso,
  } = accionesDeNavegacion(navegacion, {
    documentoDelCatalogo, abrirMapa, S, procesos, idSinLista, documentoDelPanel, extras, volverAlProceso, activo,
    procesoEnLienzo, comparando, setComparacion, modelador, setIoError, avisoSinDibujo, escenarios, setEscenarioId,
    soltarSeleccion, cancelarCorrida, setModo, setPestana, setReproduciendo, ioLock, respuestaPerdida, conProcesos,
    cargarProceso,
  });
  useLlamadas(navegacion, {
    S, procesoId, ir, procesos, activo, cambiarProceso, modelador,
  });
  const { guardar, saveWithOutcome, activate, projectAction, recargar, mapasAlGuardar } = useGuardarYAbrir({
    S, modelador, adapter, dirty, currentToken, marcaCatalogo, marcaMapas, carga, projectId, suelto, savedToken, archivo, procesos, activo,
    escenarioId, baseId, modo, tokenRef, revisionRef, aperturaActual, extrasDelRepositorio, slugsEnDisco, slugsBorrados, procesoEnLienzo, idSinLista,
    respuestaMejora, origenDuplicado, nodosVistos, conocidos, sembrados, setIoError, ioBusy, ioLock, tomarIoLock, pendingAction, setPendingAction,
    setBienvenida, setCambioExterno, respuestaPerdida, aceptaPerdida, respuestaFaltantes, setFaltantes, setSuelto, setArchivo, setEscenarios,
    setProcesos, setSavedToken, setCatalogoGuardado, setMapasGuardados, setTablasAbierto, setActivo, setRastro, setAvisoLlamada, setRegistrosOcultos, setProjectProblems,
    setApertura, setDeshacerCatalogo, setProjectId, setProjectName, setProcesoId, setComparacion, setFallaComparar, setScenarioRevisions, setRuns,
    setEscenarioId, setBaseId, setSeleccion, setCorrida, setIr, setModo, snapshot, snapshotConRevision, partesDelToken, fijarExtras, extrasDe,
    marcaDeMapas, sinRastro: SIN_RASTRO, cargarProceso, volverAlProceso, anunciarCarga, cancelarCorrida, confirmarEdicion, responderMejora,
    serviciosDe,
  });

  // #1303: filled below, where the quality host is.
  const [problemasCalidad, setProblemasCalidad] = useState<readonly Problema[]>([]);
  const { tareasIr, nombresModelo, problemasModelo, validacion } = useProblemas(simulacion, { modo, locale, estado, projectProblems, problemasCalidad });
  useCanvasLayers({
    modelador, modo, locale, corrida, verCuellos, tareasIr, rutasActivas, ir, escenarios, escenarioId, seleccion,
    pasoVisible, escenarioResuelto, cambiarEscenario,
  });
  // «Validate paths» is a Model tool: leaving Model switches it off.
  useEffect(() => { if (modo !== 'modelar') setRutasActivas(false); }, [modo]);

  useCanvasMarks({ modelador, validacion, rutasActivas, locale, alCambiarModelo });

  useAbortarAlSalir(simulacion);

  useCanvasReparse({
    modelador, carga, revision, cargaRef, revisionRef, locale, escenariosVivos, setIr, setOtrosProcesos, setErroresModelo,
    setReparseando,
  });

  useSembrado(simulacion, { setReparseando, sembrar });

  const { cambiarRanura, seleccionarTema, cambiarSeguir, cambiarAvanzado, cambiarIdioma, guardarTemas } = useAplicarPreferencias(preferenciasDeInterfaz, modelador, (guardadas) => {
    disposicion.alLeer(guardadas);
    interfaz.alLeer(guardadas);
  });

  useAbrirDesdeFuera({
    S, modelador, adapter, tokenRef, setIoError, ioLock, tomarIoLock, respuestaPerdida, pendingAction, bienvenida, setBienvenida, setRecientes,
    activate, projectAction,
  });

  const { simular, compararCon, opcionesComparar } = useSimular(simulacion, {
    modelador, bpmnEnLienzo, confirmarEdicion, reparseando, reparseandoRef, revision, revisionRef, locale, modelosDeEscenarios,
    modo, elegirModo, setModo, setPestanaDock, latest, cancelarCorrida,
  });

  /** #1233: what the screens of versions take from the app. */
  const versiones = useVersiones({
    S, adapter, modelador, projectId, projectName, suelto, procesos, activo, currentToken, marcaCatalogo, marcaMapas, carga, apertura,
    avanzado, temaId, pendingAction, aperturaActual, revisionRef, cargaRef, tokenRef, reparseandoRef, ioLock, respuestaPerdida,
    respuestaFaltantes, respuestaMejora, extrasDelRepositorio, idSinLista, slugsBorrados, tomarIoLock, confirmarEdicion,
    snapshotConRevision, aceptaPerdida, preguntarMejora, cargarProceso, volverAlProceso, cancelarCorrida, setProcesos, setRastro,
    setDeshacerCatalogo, fijarExtras,
  });
  /** #1300: what the screens of quality records take from the app (RM-10). A new `revision` when what they show may have changed. */
  const qualityHost = useQualityHost({
    // #1306: offered by a store that can stage a file, and then its save writes it.
    files: adapter === null ? undefined : storeFiles(adapter, () => projectId, apertura),
    revision: useMemo(() => ({}), [extras, procesos, projectName, revision]),
    snapshot, showIds: avanzado, loose: suelto, document: documentoDeMediciones, ask: preguntarMejora, read: versiones.read,
    busy: () => ocupada({ ioLock, respuestaPerdida, respuestaFaltantes, respuestaMejora, pendingAction }),
    opening: () => aperturaActual.current, extras: () => extrasDelRepositorio.current,
    apply: (documento, entrada) => { fijarExtras(extrasDe(documento)); setDeshacerCatalogo(entrada); },
  });
  const avisosDeCalidad = useQualityProblems(qualityHost);
  useEffect(() => setProblemasCalidad(avisosDeCalidad), [avisosDeCalidad]);

  // #1302: the notice "hidden" speaks of the document shown. Records turned on by any means (the
  // switch, a reload of a file changed outside) end it until another project is opened.
  if (registrosOcultos > 0 && qualityEnabled(extras)) setRegistrosOcultos(0);
  const ocultosAhora = registrosOcultos > 0 ? hiddenCount(documentoDeMediciones()) : 0;

  function elegirModo(m: ModoId): void {
    if (!bpmnEnLienzo && m !== 'modelar') return; // #791: Simulate and Results are a process's.
    setModo(m);
    if (m === 'simular') setPestana('simulacion');
    if (m !== 'resultados') setReproduciendo(false);
  }
  const { exportarRaci, exportarInformeRol, exportarImagen, exportarDocumento, exportar } = accionesDeExportacion({
    projectName, setIoError, modelador, mapaEnLienzo, confirmarEdicion, extrasDelRepositorio, documentoDeMapas,
    relacionesParaExportar, tema, ioLock, procesos, activo, procesoEnLienzo, S, tomarIoLock, corridaActual, documentoDelCatalogo, escenarios,
    escenarioId, modelosDeEscenarios, locale, logs, aceptaPerdida, store, procesoId, idSinLista,
  });
  return {
    ...disposicion,
    keeper, confirmarEdicion, interfaz,
    modo, alineable, suelto, extras, documentoDelCatalogo, cambiarCatalogo, ioBusy, karaoke, modelador, setErrorCatalogo,
    setCatalogoAbierto, catalogoAbierto, irDesdeFicha, setTablasAbierto, bpmnEnLienzo, setIoError, S, procesos, escenarios,
    projectName, revision, runs, activo, carga, cargaRef, idSinLista, projectProblems, procesoId, archivo, revisionRef,
    scenarioRevisions, snapshotConRevision, projectId, projectAction, guardar, exportar, exportarImagen, exportarDocumento,
    deshacerCambioCatalogo, abrirElMapa, elegirModo, setRutasActivas, setRecientesMenu, deshacerCatalogo, bpmnFilesEnabled,
    comparando, setComparacion, sim, replay, abrirMapa, elegirEscenario, opcionesComparar, compararCon, pestana, ir,
    cambiarEscenario, datosPerdidos, mapaEnLienzo, ioError, perdidasAlExportar, estado, avisoTema, cambioExterno,
    validacion, problemasModelo, simular, lienzoMapa, enVuelo, cancelarCorrida, verTokens, setReproduciendo, corrida,
    corridaActual, logs, escenarioId, comparacion, latest, duplicarActivo, fallaComparar, setFallaComparar, pausaComparar,
    setPausaComparar, tareasIr, temaId, tema, locale, origenDuplicado, anadirEscenario, otrosProcesos, nombresModelo,
    seleccion, avanzado, setPasoVisible, pasoVisible, setPestana, setSeleccion, densidad, decoratedTheme, pendingAction,
    replaceDialog, setPendingAction, avisoSistema, avisoDialog, setAvisoSistema, temas, cambiarSeguir, confirmarPerdida,
    exportDialog, responderPerdida, preguntaMejora, mejoraDialog, responderMejora, faltantes, faltantesDialog,
    responderFaltantes, faltantesCancelar, cambiarCatalogoEnProcesos, indiceCatalogo, procesosDelCatalogo, irAUso, procesoEnLienzo,
    errorCatalogo, exportarRaci, exportarInformeRol, apertura, abrirMapaEnNodo, irAUsoDeRiesgo, borrarMedicionesSinKpi,
    documentoDeMediciones, escribirMediciones, aperturaActual, tablasAbierto, extrasDelRepositorio, editarCeldaCatalogo,
    abrirProcesoDelArbol, bienvenida, recientes, dirty, recientesMenu, conLienzoMapa, idioma, cambiarIdioma, setDensidad,
    cambiarAvanzado, guardarTemas, seleccionarTema, seguir, ranuras, cambiarRanura, setKaraoke, verCuellos, setVerCuellos,
    setVerTokens, documentoDeMapas, LienzoMapa, escribirMapa, setSeleccionMapa, activarNodo, pedidoMapa, documentoDelPanel, setAvisoLlamada, relacionesDelMapa, borradorPerdido, setBorradorPerdido,
    seleccionMapa, activarDestino, hayCarriles, setModelador, setEstado, rutasActivas, reproduciendo, pestanaDock,
    setPestanaDock, escribirCamposDelMapa, nombreArriba, volver, volverAlProceso, setRastro, cambiarProceso, nuevoProceso,
    renombrarProceso, borrarProceso, nuevoMapa, renombrarMapa, borrarMapa, usosDeMapa, usosDeProceso,
    rolesConEnlaceAlProceso, medicionesDeProceso, versionesDeProceso, avisoLlamada, setDatosPerdidos, recargar, setCambioExterno, adapter,
    savedToken, versiones, qualityHost, registrosOcultos: ocultosAhora, setRegistrosOcultos, mapasAlGuardar, aceptaPerdida,
  };
}

export function App({ store, bpmnFilesEnabled = true }: { store: ProjectStore; bpmnFilesEnabled?: boolean }): React.JSX.Element {
  const nucleo = useNucleo({ store, bpmnFilesEnabled });
  const { interfaz, modelador, mapaEnLienzo, lienzoMapa, S } = nucleo;
  const { estudio, aviso, enfocar } = interfaz;
  const [vacio, setVacio] = useState(false);
  // #1098, dev server only: `lila:dev-shell` with `'empty'` puts an empty component where the shell
  // is, `'studio'` puts Studio's frame there without storing anything (#1099), and anything else puts
  // the shell back. It is how to see that nothing is lost on the way.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const cambiar = (e: Event): void => {
      const { detail } = e as CustomEvent;
      nucleo.confirmarEdicion();
      setVacio(detail === 'empty');
      if (detail === 'studio') interfaz.abrir();
      else if (estudio !== null) interfaz.dejar();
    };
    window.addEventListener('lila:dev-shell', cambiar);
    return () => window.removeEventListener('lila:dev-shell', cambiar);
  });
  // #1099: a question needs a dialog, and Studio and its boundary have none: unanswered, the window
  // could not close and a save could not finish. So Classic comes, for this session.
  const preguntando = nucleo.pendingAction !== null || nucleo.confirmarPerdida !== null
    || nucleo.preguntaMejora !== null || nucleo.faltantes !== null;
  useEffect(() => { if (preguntando && estudio !== null) interfaz.dejar(); }, [preguntando, estudio]);
  // #1099: back in Classic, the focus goes to the canvas, or else to the File menu; the canvas of a
  // start that was in Studio is only now being made. A dialog keeps its own.
  useEffect(() => {
    if (!enfocar.current || estudio !== null || modelador === null) return;
    enfocar.current = false;
    if (document.querySelector('dialog[open]') !== null) return;
    // The canvas took the focus when it was made: the welcome screen over it takes it back.
    const bienvenida = document.querySelector<HTMLElement>('.bienvenida button');
    if (bienvenida !== null) { bienvenida.focus(); return; }
    if (mapaEnLienzo === undefined) modelador.enfocar?.();
    else lienzoMapa.current?.diagrama()?.get<{ focus(): void }>('canvas').focus();
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('.menu-archivo > summary')?.focus();
  }, [estudio, modelador]);
  if (import.meta.env.DEV && vacio) return <div data-shell="empty" />;
  if (estudio === 'cargando') return <div data-shell="cargando" />;
  if (estudio !== null) {
    const Estudio = estudio;
    const listo = nucleo.tema !== undefined;
    const aClasica = (): void => { void recordar(VUELTA); interfaz.dejar(); };
    return (
      <LimiteEstudio listo={listo} onClasica={aClasica}>
        <Estudio S={S.estudio} densidad={nucleo.densidad} onClasica={aClasica} />
        <AlAparecer listo={listo} luego={() => void recordar({ estudioArrancando: false })} />
      </LimiteEstudio>
    );
  }
  return <>
    {aviso !== null && <AvisoEstudio texto={S.estudio[aviso]} onCerrar={() => interfaz.setAviso(null)} />}
    <ShellClasico {...nucleo} />
  </>;
}
