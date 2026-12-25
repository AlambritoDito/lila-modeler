/**
 * Shell de la app web (LILA-057): barra superior con los modos, paleta propia de figuras a la
 * izquierda (LILA-207), lienzo al centro, panel derecho con pestañas y barra de estado abajo. La
 * disposición es la del brief `prompts/claude-design-ui.md`; los colores salen todos de los
 * tokens de LILA-112, sin un solo hex aquí.
 *
 * Ni un solo literal de UI aquí: todo el texto que se lee en pantalla sale de `strings.es.ts`
 * (LILA-066), que es también lo que vigila `strings.test.ts`.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ResolvedScenario } from '@lila-modeler/engine/schema';
import { compare } from '@lila-modeler/engine';
import { CompareView } from './CompareView';
import { runMetaFrom } from './compareWarnings';
import { catalogToken, conservadasDe } from './project';
import { guardarArchivo } from './guardarArchivo';
import { guardadoRetenido } from './edicionEnCurso';
import { descargar } from './exportarDiagrama';
import { qualityEnabled, adoptReference, applyCatalogBatch, CatalogError, catalogKey, createCatalogObject, formatVersionOf, isKnownCatalogType, updateCatalogObject, processesOf, processSlug, resolveMapTarget, withProcesses, type CatalogObject, type KnownCatalogType, type ProcessDocument, type KpiPlace, OBJECT_CARD_TYPES } from '@lila-modeler/engine/project';
import { attemptDelete, type DeleteChoice, type DeleteStatement } from './catalogDelete';
import type { CatalogoPanel } from './SelectorCatalogo';
import { CatalogPanel } from './CatalogPanel';
import { evaluarRiesgo } from './EvaluacionRiesgo';
import { RaciView } from './RaciView';
import { ObjectCard, type ObjetoFicha } from './ObjectCard';
import { RepositorySummary } from './RepositorySummary';
import { devolverFoco, ProcessCard, type DestinoFicha } from './ProcessCard';
import { RiskRegister } from './RiskRegister';
import { qualityTexts } from './calidad/comun';
import { qualityDeleteLines } from './calidad/DeleteQuality';
import { QualityRecordWindow } from './calidad/QualityRecordWindow';
import type { QualityCards, QualityOpenRecord } from './calidad/QualitySection';
import { holdsQualityData } from './calidad/copy';
import { CopyWithoutRecords } from './calidad/CopyWithoutRecords';
import { ExportWorkbook } from './calidad/ExportWorkbook';
import { QualityRecordsWindow } from './calidad/QualityRecords';
import type { QualityFilters, QualityTarget } from '@lila-modeler/engine/project';
import { KpiBoard } from './KpiBoard';
import { expiredNotice } from './versiones/comunVersiones';
import { CompareVersionsWindow } from './versiones/CompareVersions';
import { processVersionIds } from './versiones/DeleteProcessVersions';
import type { SessionResults } from './versiones/VersionResults';
import { DeleteWindow } from './versiones/DeleteVersion';
import { anyVersion } from './versiones/ObjectVersions';
import { RecoverWindow } from './versiones/RecoverVersion';
import { VersionsWindow } from './versiones/VersionsView';
import { VersionWindow } from './versiones/VersionViewer';
import { KpiDetail } from './KpiDetail';
import { KpiImport } from './KpiImport';
import { attemptDeleteValues, attemptImport, attemptRecord, attemptRelabel } from './kpiWrite';
import { RiskHeatmap } from './RiskHeatmap';
import { RiskControlMatrix } from './RiskControlMatrix';
import { TablesView } from './TablesView';
import { TextualView } from './TextualView';
import { ProcessTree } from './ProcessTree';
import { OrgChart } from './OrgChart';
import { rolesByPool } from './catalogo';
import { PestanasProcesos } from './PestanasProcesos';
import { mapasEnOrden, MapView } from './MapView';
import { MapNodePanel } from './mapa/MapNodePanel';
import { MapOutline } from './mapa/MapOutline';
import type { DestinoObjeto } from './mapa/objetos';
import type { ProcessIR } from '@lila-modeler/engine';
import { Lienzo, type Alineacion } from './Modeler';
import { Paleta } from './Paleta';
import { PaletaComandos, type Comando } from './PaletaComandos';
import { accionesPaleta, activoEnMenu, ALINEACIONES, ALINEAR_IDS, COMANDOS, menuArchivo, soloBpmn, type AtajoAlinear, type EstadoMenu, type EstadoPaleta, type Manos } from './comandos';
import { nombreDeTipo, PanelPropiedades, procesosLlamables } from './PropertiesPanel';
import { ScenarioPanel } from './ScenarioPanel';
import { SelectorEscenario } from './SelectorEscenario';
import { TablaResultados, type AvisoDock } from './DockSimular';
import { PanelResumen } from './PanelResumen';
import { MenuComparar, VistaComparar } from './VistaComparar';
import { ResultsView } from './ResultsView';
import { TokenSim } from './TokenSim';
import { sinHuerfanas } from './simulationGate';
import type { ProjectDocument, StoredRun } from './store/ProjectStore';
import type { MenuAction } from '../../desktop/src/bridge.js';
import { Replay } from './replay/Replay';
import { temaDe } from './theme/temas';
import type { TemaId } from './theme/temaPorDefecto';
// Aliased: `Ajustes` is already the bridge's settings-payload type (`readSettings`/
// `writeSettings`); this is the dialog body component of the same name (`settings/Ajustes.tsx`).
import { Ajustes as AjustesDialogo } from './settings/Ajustes';
import { About, Karaoke } from './About';
import { abrirVentanaFlotante, geometriaDe, geometriaValida, VentanaFlotante, type Geometria } from './VentanaFlotante';
import { Bienvenida } from './Bienvenida';
import { LOCALES, strings, useStrings, type Locale } from './i18n';
import { ATAJOS, atajoPorId, coincide, etiqueta, MAC, tooltip, type AtajoId, type AtajoPropio } from './atajos';
import { MODO_IDS, PASO_IDS, PESTANA_IDS, type Densidad, type ModoId, type PasoId } from './ids';
import { datosVistaRapida } from './vistaRapida';
// El benchmark se compila dentro del bundle: es el único archivo que la app trae de serie, y
// así no hay que copiarlo a `public/` ni abrir `examples/` con `server.fs.allow`.
import pedido from '../../../examples/pedido/model.bpmn?raw';
import { DialogoPerdido } from './confirmacion';
import { abrirReporte } from './reportarProblema';
import { storageKey } from './channel';
import { recordar } from './usePreferencias';
import { extrasDe } from './useProyecto';
import { etiquetaEscenario, escenarioResuelto, semillaEscenario, type Escenarios } from './useSimulacion';
import { SipocView } from './SipocView';
import { ImpactView, type SujetoImpacto } from './ImpactView';
import { serviciosDe } from './useLienzos';
import { SIN_RASTRO } from './useNavegacion';
import { exportarDeVersion, temaClaro } from './useExportaciones';
import { useMenuNativo, DESKTOP } from './useMenuNativo';
import type { Nucleo } from './App';
import type { Ajustes } from '../../desktop/src/bridge.js';

/**
 * Nombre del cuello de botella principal para el panel derecho (#226): antes se enseñaba el id
 * BPMN en crudo (`Task_Preparar`), que no es lo que el usuario ve en el lienzo. El id se añade
 * entre paréntesis solo cuando aporta algo —tareas sin nombre, o ids sanitizados por el motor—,
 * porque sigue siendo la única clave (regla 5 de BACKLOG.md). `undefined` = no hubo cuellos.
 */
function nombreDeCuello(id: string | undefined, ir: ProcessIR | null, avanzado: boolean): string | undefined {
  const S = strings();
  if (id === undefined) return undefined;
  const nombre = ir?.nodes[id]?.name;
  if (nombre === undefined || nombre.trim() === '' || nombre === id) return id;
  // #447: the id is noise for a student; «Advanced» brings it back.
  return avanzado ? S.app.nombreDeCuello(nombre, id) : nombre;
}

/**
 * Shortcut text for a tooltip, from the one map (#413): ` (⌘S)` on Mac, ` (Ctrl+S)` elsewhere.
 * `soloDesktop` entries are announced only inside Electron: the browser keeps ⌘N, ⌘, and ⌘1…⌘6.
 */
function atajo(id: AtajoId): string {
  const a = atajoPorId(id);
  return a.soloDesktop && !DESKTOP ? '' : tooltip(a, MAC);
}
/** Where a key without ⌘/Ctrl is somebody's typing, not a shortcut. */
const CAMPO = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** A modal dialog or the welcome screen is up: no shortcut reaches what is behind it. */
const bloqueado = (): boolean => document.querySelector('dialog[open], .bienvenida, .karaoke') !== null;
/** An open dropdown of the bar takes Esc for itself: it closes on it (QA of #436, M2). */
const menuAbierto = (): boolean => document.querySelector('.menu-archivo[open], .menu-vista[open]') !== null;

/** Right panel width limits, in px (design 2a, `docs/design/COMPARACION-2026-09-07.md`). */
const PANEL_MIN = 300;
const PANEL_MAX = 520;
const limitar = (px: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(px)));
const anchoPanel = (px: number): number => limitar(px, PANEL_MIN, PANEL_MAX);
/** Left column width limits (#406): the shape palette in Model. */
const PALETA_MIN = 180;
const PALETA_MAX = 360;
/** Height limits of the results table (the Simulate dock of #394), in px, and the height it starts with. */
const DOCK_MIN = 120;
const DOCK_MAX = 640;
const DOCK_ALTO = 240;
/**
 * What the dock leaves to the rest of the window (QA of #394): the top bar, the diagram tabs, the
 * status bar and a canvas of at least ~160 px. The dock's ceiling is the window height minus this,
 * never more than `DOCK_MAX` nor less than `DOCK_MIN`.
 */
const DOCK_RESERVA = 360;
const dockMax = (altoVentana: number): number => Math.max(DOCK_MIN, Math.min(DOCK_MAX, altoVentana - DOCK_RESERVA));
/** Width of the compact palette, and the drag width under which the palette snaps to it (#406). */
const PALETA_COMPACTA = 48;
const PALETA_SALTO = 114;

/**
 * The regions that can be hidden, per mode (#412). `REGIONES` are the four with a toggle in the top
 * bar; `dock` is the results table under the Results map (Lote M), collapsed with its ▾ button,
 * ⌘J, its divider or the command palette.
 */
type Region = 'izquierda' | 'derecha' | 'diagramas' | 'estado' | 'dock';
const REGIONES: readonly Region[] = ['izquierda', 'derecha', 'diagramas', 'estado'];
type Paneles = Record<ModoId, Record<Region, boolean>>;
/** Modes that draw a left column: the palette in Model (the Simulate rail became «Scenario ▾», Lote M). */
const conIzquierda = (modo: ModoId): boolean => modo === 'modelar';
/**
 * Saved visibility, trimmed to the known modes and regions: anything missing or not a boolean is
 * visible, so a corrupt or older value can only show a panel, never lose one.
 */
function sanearPaneles(valor: unknown): Paneles {
  const guardado = (valor !== null && typeof valor === 'object' ? valor : {}) as Record<string, unknown>;
  return Object.fromEntries(MODO_IDS.map((modo) => {
    const entrada = (guardado[modo] !== null && typeof guardado[modo] === 'object' ? guardado[modo] : {}) as Record<string, unknown>;
    return [modo, Object.fromEntries([...REGIONES, 'dock'].map((r) => [r, typeof entrada[r] === 'boolean' ? entrada[r] : true]))];
  })) as Paneles;
}
/** Ids of the regions, for `aria-controls` on their toggles. */
const ID_REGION: Record<Region, string> = { izquierda: 'region-izquierda', derecha: 'region-derecha', diagramas: 'region-diagramas', estado: 'region-estado', dock: 'region-dock' };
/**
 * Toggle icon (#412): the window frame with the region it stands for as a rectangle, filled
 * while shown (`app.css`). Square corners, like the rest of the system.
 */
const RECT_REGION: Record<Region, { x: number; y: number; width: number; height: number }> = {
  izquierda: { x: 3, y: 3, width: 3, height: 7 },
  derecha: { x: 10, y: 3, width: 3, height: 7 },
  diagramas: { x: 6, y: 10, width: 4, height: 1.5 },
  estado: { x: 3, y: 11.5, width: 10, height: 1.5 },
  dock: { x: 6, y: 8, width: 4, height: 2 },
};
function IconoRegion({ region }: { region: Region | null }): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" />
      {region === null
        ? REGIONES.map((r) => <rect key={r} className="region" {...RECT_REGION[r]} />)
        : <rect className="region" {...RECT_REGION[region]} />}
    </svg>
  );
}
/** A guide line plus the shapes on it, per alignment (24×24). */
const TRAZO_ALINEAR: Record<Alineacion, [string, ...[number, number, number, number][]]> = {
  left: ['M4 3v18', [4, 6, 14, 4], [4, 14, 9, 4]],
  center: ['M12 3v18', [5, 6, 14, 4], [7.5, 14, 9, 4]],
  right: ['M20 3v18', [6, 6, 14, 4], [11, 14, 9, 4]],
  top: ['M3 4h18', [6, 4, 4, 14], [14, 4, 4, 9]],
  middle: ['M3 12h18', [6, 5, 4, 14], [14, 7.5, 4, 9]],
  bottom: ['M3 20h18', [6, 6, 4, 14], [14, 11, 4, 9]],
  horizontal: ['M3 3v18M21 3v18', [7, 7, 3, 10], [14, 7, 3, 10]],
  vertical: ['M3 3h18M3 21h18', [7, 7, 10, 3], [7, 14, 10, 3]],
};
function IconoAlinear({ tipo }: { tipo: Alineacion }): React.JSX.Element {
  const [linea, ...cajas] = TRAZO_ALINEAR[tipo];
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d={linea} />
      {cajas.map(([x, y, width, height]) => <rect key={`${x},${y}`} x={x} y={y} width={width} height={height} />)}
    </svg>
  );
}
/** Focus the toggle of `region` that is on screen: the button group or, when narrow, the «View» menu. */
function enfocarToggle(region: Region): void {
  // The dock's divider is what brings it back (QA of #394): the focus waits there.
  if (region === 'dock') { document.querySelector<HTMLElement>('.divisor-dock')?.focus(); return; }
  const boton = document.querySelector<HTMLElement>(`.vista-grupo [data-region="${region}"]`);
  if (boton !== null && boton.offsetParent !== null) boton.focus();
  else document.querySelector<HTMLElement>('.menu-vista > summary')?.focus();
}
/**
 * What the Compare mode showed (`CompareView`: every scenario with a current run, the reference
 * first) plus the summary line of each run, inside Compare's disclosure. Its own component so the
 * comparison is only computed when it is drawn.
 */
function DetalleComparar({ ir, runs, escenarios, locale }: { ir: ProcessIR; runs: readonly StoredRun[]; escenarios: Escenarios; locale: Locale }): React.JSX.Element {
  const S = useStrings();
  const resuelto = (r: StoredRun): ResolvedScenario => r.inputs.scenario as unknown as ResolvedScenario;
  return <>
    <CompareView ir={ir} comparison={compare(runs.map((r) => r.result), { locale })}
      entries={runs.map((r) => ({ result: r.result, scenario: resuelto(r) }))}
      runs={runs.map((r) => runMetaFrom(etiquetaEscenario(r.scenarioName, escenarios), resuelto(r), r.result))}
      scenarioNames={runs.map((r) => etiquetaEscenario(r.scenarioName, escenarios))}
      seriesSlots={runs.map((r) => Object.keys(escenarios).indexOf(r.scenarioName))}
      baseTimeUnit={resuelto(runs[0]!).run.baseTimeUnit ?? 's'} />
    {runs.map((run) => <p key={run.id} className="c5-nota">{S.app.corridaResumen(
      etiquetaEscenario(run.scenarioName, escenarios),
      run.inputs.modelRevision,
      run.inputs.scenarioRevision,
      String((run.inputs.scenario.run as Record<string, unknown>).seed ?? 1),
      String((run.inputs.scenario.run as Record<string, unknown>).currency ?? ''),
    )}</p>)}
  </>;
}

/** A card over the Results map: running, the run failed, or nothing simulated yet (design 05). */
function Tarjeta({ tono, kicker, titulo, texto, children, lila = false }: { tono: 'acento' | 'error'; kicker: string; titulo: string; texto?: string | undefined; children?: React.ReactNode; lila?: boolean }): React.JSX.Element {
  return (
    <div className="c5-tarjeta-fondo">
      <div role="status" className={`c5-tarjeta ${tono}`}>
        <div className="c5-tarjeta-cabeza">
          {lila && <img src={`${import.meta.env.BASE_URL}branding/lila-transparent.png`} alt="" aria-hidden="true" width="48" height="48" />}
          <div><span className="c5-kicker">{kicker}</span><strong className="c5-tarjeta-titulo">{titulo}</strong></div>
        </div>
        {texto !== undefined && <p>{texto}</p>}
        {children !== undefined && <div className="c5-tarjeta-acciones">{children}</div>}
      </div>
    </div>
  );
}

/** #554: a held key's repeats do not click the Run/Cancel button again once it has swapped. */
function sinAutorepeticion(e: React.KeyboardEvent): void {
  if (e.repeat) e.preventDefault();
}

/** Classic's own layout, remembered between starts. Held by `App`, above the shell that draws it. */
export function useDisposicion() {
  /** Width of the right panel (design 2a); the divider drags it and `recordar` keeps it. */
  const [panelAncho, setPanelAncho] = useState(320);
  const arrastre = useRef<{ x: number; ancho: number } | null>(null);
  /** Left column width (#406): the palette in Model. */
  const [paletaAncho, setPaletaAncho] = useState(236);
  const arrastreIzquierda = useRef<{ x: number; ancho: number } | null>(null);
  /** Height of the results table under the Results map (the dock of #394) and its tab. */
  const [dockAlto, setDockAlto] = useState(DOCK_ALTO);
  const arrastreDock = useRef<{ x: number; ancho: number } | null>(null);
  /**
   * Which regions each mode shows (#412). Written by the toggles only, through the ref, and
   * always whole — the desktop bridge merges shallowly, so a partial map would forget modes.
   */
  const [paneles, setPaneles] = useState<Paneles>(() => sanearPaneles(null));
  const panelesRef = useRef(paneles);
  /** Last known geometry of that window; read with the preferences, written when it moves away. */
  const geomEscenario = useRef<Geometria | undefined>(undefined);
  const geomResultados = useRef<Geometria | undefined>(undefined);
  /** What the saved preferences say of the layout; `useAplicarPreferencias` calls it at start. */
  const alLeer = (guardadas: Ajustes): void => {
    if (typeof guardadas.panelAncho === 'number') setPanelAncho(anchoPanel(guardadas.panelAncho));
    if (typeof guardadas.paletaAncho === 'number') setPaletaAncho(limitar(guardadas.paletaAncho, PALETA_MIN, PALETA_MAX));
    if (typeof guardadas.dockAlto === 'number') setDockAlto(limitar(guardadas.dockAlto, DOCK_MIN, DOCK_MAX));
    panelesRef.current = sanearPaneles(guardadas.paneles);
    setPaneles(panelesRef.current);
    geomEscenario.current = guardadas.ventanaEscenario;
    geomResultados.current = guardadas.ventanaResultados;
  };
  return {
    panelAncho, setPanelAncho, arrastre, paletaAncho, setPaletaAncho, arrastreIzquierda, dockAlto, setDockAlto, arrastreDock,
    paneles, setPaneles, panelesRef, geomEscenario, geomResultados, alLeer,
  };
}

/** The arrangement of the classic interface: bar, columns, dialogs, dock and windows, over what `App` holds. */
export function ShellClasico(nucleo: Nucleo): React.JSX.Element {
  const {
    keeper, modo, alineable, dockAlto, suelto, extras, documentoDelCatalogo, cambiarCatalogo, ioBusy, karaoke, modelador,
    setErrorCatalogo, setCatalogoAbierto, catalogoAbierto, irDesdeFicha, setTablasAbierto, bpmnEnLienzo, setIoError, S,
    procesos, escenarios, projectName, revision, runs, activo, carga, cargaRef, idSinLista, projectProblems, procesoId,
    archivo, revisionRef, scenarioRevisions, snapshotConRevision, projectId, projectAction, guardar, exportar,
    exportarImagen, exportarDocumento, deshacerCambioCatalogo, abrirElMapa, elegirModo, setRutasActivas, setRecientesMenu,
    deshacerCatalogo, bpmnFilesEnabled, geomEscenario, geomResultados, comparando, setComparacion, sim, replay, abrirMapa,
    elegirEscenario, opcionesComparar, compararCon, paneles, pestana, ir, cambiarEscenario, datosPerdidos, mapaEnLienzo,
    ioError, perdidasAlExportar, estado, avisoTema, cambioExterno, validacion, panelesRef, setPaneles, problemasModelo,
    simular, lienzoMapa, enVuelo, cancelarCorrida, verTokens, setReproduciendo, corrida, corridaActual, logs, escenarioId,
    comparacion, latest, duplicarActivo, fallaComparar, setFallaComparar, pausaComparar, setPausaComparar, tareasIr,
    temaId, tema, locale, origenDuplicado, anadirEscenario, otrosProcesos, nombresModelo, seleccion, avanzado,
    setPasoVisible, pasoVisible, setPestana, setSeleccion, densidad, decoratedTheme, panelAncho, paletaAncho,
    pendingAction, replaceDialog, setPendingAction, avisoSistema, avisoDialog, setAvisoSistema, temas, cambiarSeguir,
    confirmarPerdida, exportDialog, responderPerdida, preguntaMejora, mejoraDialog, responderMejora, faltantes,
    faltantesDialog, responderFaltantes, faltantesCancelar, cambiarCatalogoEnProcesos, indiceCatalogo, procesosDelCatalogo,
    irAUso, procesoEnLienzo, errorCatalogo, exportarRaci, exportarInformeRol, apertura, abrirMapaEnNodo, irAUsoDeRiesgo,
    borrarMedicionesSinKpi, documentoDeMediciones, escribirMediciones, aperturaActual, tablasAbierto, extrasDelRepositorio,
    editarCeldaCatalogo, abrirProcesoDelArbol, bienvenida, recientes, dirty, recientesMenu, conLienzoMapa, idioma,
    cambiarIdioma, setDensidad, cambiarAvanzado, guardarTemas, seleccionarTema, seguir, ranuras, cambiarRanura, setKaraoke,
    arrastreIzquierda, setPaletaAncho, verCuellos, setVerCuellos, setVerTokens, documentoDeMapas, LienzoMapa, escribirMapa,
    setSeleccionMapa, activarNodo, pedidoMapa, documentoDelPanel, setAvisoLlamada, relacionesDelMapa, borradorPerdido, setBorradorPerdido, seleccionMapa, activarDestino, hayCarriles, setModelador,
    setEstado, rutasActivas, reproduciendo, arrastreDock, setDockAlto, pestanaDock, setPestanaDock, arrastre,
    setPanelAncho, escribirCamposDelMapa, nombreArriba, volver, volverAlProceso, setRastro, cambiarProceso, nuevoProceso,
    renombrarProceso, borrarProceso, nuevoMapa, renombrarMapa, borrarMapa, usosDeMapa, usosDeProceso,
    rolesConEnlaceAlProceso, medicionesDeProceso, avisoLlamada, setDatosPerdidos, recargar, setCambioExterno, adapter,
    savedToken, versiones, versionesDeProceso, qualityHost, registrosOcultos, setRegistrosOcultos,
    mapasAlGuardar, aceptaPerdida, confirmarEdicion,
  } = nucleo;
  // #1098: a question up, or asked while no shell was drawn, is shown by the shell that comes: the
  // hook that asks shows it only when the question changes, and unshown it would never be answered.
  useEffect(() => {
    for (const dialogo of [replaceDialog, avisoDialog, exportDialog, mejoraDialog, faltantesDialog]) {
      if (dialogo.current !== null && !dialogo.current.open) dialogo.current.showModal();
    }
    faltantesCancelar.current?.focus(); // #819: Cancel is the default.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Whether an align entry would move anything: only in Model, the one mode that edits the layout. */
  const puedeAlinear = (id: AtajoAlinear): boolean => modo === 'modelar' && alineable[id.startsWith('distribuir') ? 'distribuir' : 'alinear'];
  /** #94: the RACI view, a dialog mounted while open. */
  const [raciAbierto, setRaciAbierto] = useState(false);
  const [registroAbierto, setRegistroAbierto] = useState(false);
  /** #1302: the quality records view, a dialog mounted while open. */
  const [calidadAbierta, setCalidadAbierta] = useState(false);
  /** #1303: the filters the list opens with. They are read when it mounts, so `vez` is in its key: another `vez`, another list. */
  /** #1303: the saved version a row of the quality records opened, over them, and the opening it belongs to. */
  const [versionDeCalidad, setVersionDeCalidad] = useState<{ readonly id: string; readonly apertura: number } | null>(null);
  const [filtroCalidad, setFiltroCalidad] = useState<{ readonly filtros?: QualityFilters; readonly vez: number }>({ vez: 0 });
  /**
   * #1307: the record windows asked for from a card or the panel, the one on top last: a card opened over
   * one of them may ask for another, and what was typed under it stays.
   */
  const [registrosDeFicha, setRegistrosDeFicha] = useState<readonly { readonly record: QualityOpenRecord; readonly apertura: number; readonly n: number }[]>([]);
  const registrosPedidos = useRef(0);
  /** #1307: how each of them is asked before it is taken away, as the list is (`salidaCalidad`). */
  const muestrasDeFicha = useRef(new Map<number, () => void>());
  const salidasDeFicha = useRef(new Map<number, (then: () => void) => boolean>());
  /** #1309: the copy without quality records, the opening it was asked in and what a reload left out. */
  const [copia, setCopia] = useState<{ readonly apertura: number; readonly faltan: { readonly entries: readonly string[]; readonly objects: number } | undefined } | null>(null);
  const pidiendoCopia = useRef(false);
  /** #968: the KPI board. */
  const [kpisAbierto, setKpisAbierto] = useState(false);
  /** #969: the KPI shown, over the board or the catalog panel. */
  const [kpiVisto, setKpiVisto] = useState<{ readonly kpi: string; readonly lugar: KpiPlace | null } | null>(null);
  /** What had the focus when the board was opened. */
  const previoKpis = useRef<HTMLElement | null>(null);
  /** #971: the import of KPI values, over the board. */
  const [importandoKpis, setImportandoKpis] = useState(false);
  const [fichaAbierta, setFichaAbierta] = useState(false);
  /** #1235: the opening the versions window was opened in: another document never gets it. */
  const [versionesEn, setVersionesEn] = useState<number | null>(null);
  /** #1236: the version opened read-only over that list. */
  const [versionVista, setVersionVista] = useState<string | null>(null);
  /** #1237: the version being recovered, over the list or the open version. */
  const [versionRecuperada, setVersionRecuperada] = useState<string | null>(null);
  /** #1238: the version being deleted, over the list or the open version. */
  const [versionBorrada, setVersionBorrada] = useState<string | null>(null);
  /** #1239: the comparison on screen; `version` against the draft, or `null` to choose. `en` as `versionesEn`. */
  const [versionesComparadas, setVersionesComparadas] = useState<{ readonly en: number; readonly version: string | null } | null>(null);
  /** #1241: what *Simulate this version* gave, never saved: it lasts as long as the project is open. */
  const resultadosDeVersiones = useMemo<SessionResults>(() => new Map(), [apertura]);
  /** #929: the object card, and whether the catalog panel it asked for is over it. */
  const [fichaObjeto, setFichaObjeto] = useState<ObjetoFicha | null>(null);
  const [fichaTapada, setFichaTapada] = useState(false);
  /** #930: the repository summary, whether the catalog panel is over it, and the process card asked from it. */
  const [resumenAbierto, setResumenAbierto] = useState(false);
  const [resumenTapado, setResumenTapado] = useState(false);
  const [fichaDeProceso, setFichaDeProceso] = useState<string | undefined>(undefined);
  /** #1015: the SIPOC view, on the process asked for or else the canvas one. */
  const [sipocDe, setSipocDe] = useState<{ readonly inicial?: string } | null>(null);
  /** #1016: the impact report, on its subject. */
  const [impacto, setImpacto] = useState<SujetoImpacto | null>(null);
  /** #1016: how a row that replaces everything asks the catalog panel to leave (#1044). */
  const salidaPanel = useRef<(() => Promise<boolean>) | null>(null);
  /** #1304: asks the quality records, when a form there holds typed text, before they are taken away. */
  const salidaCalidad = useRef<((then: () => void) => boolean) | null>(null);
  /** #1304: shows the window of the quality records again, as it was. */
  const mostrarCalidad = useRef<(() => void) | null>(null);
  /** #785: the risk heatmap. */
  const [mapaAbierto, setMapaAbierto] = useState(false);
  const [matrizAbierta, setMatrizAbierta] = useState(false);
  /** #735: the process tree dialog. */
  const [arbolAbierto, setArbolAbierto] = useState(false);
  const [organigramaAbierto, setOrganigramaAbierto] = useState(false);
  /** #826: the textual view of the canvas process, a dialog mounted while open. */
  const [textoAbierto, setTextoAbierto] = useState(false);
  /** #824: the object (`<type>/<id>`) a table row asked the catalog panel to open on. */
  const [objetoPedido, setObjetoPedido] = useState<string | null>(null);
  /** #675: the unresolved value a picker asked the panel to adopt; the panel opens on its review. */
  const [adopcionPedida, setAdopcionPedida] = useState<{ readonly type: KnownCatalogType; readonly id: string } | null>(null);
  const [paletaAbierta, setPaletaAbierta] = useState(false);
  const cerrarMenuFuera = useRef<{ menu: HTMLDetailsElement; cerrar: (e: PointerEvent) => void } | null>(null);
  /** The window height bounds the dock (QA of #394): a saved 640 px must not swallow a small window. */
  const [altoVentana, setAltoVentana] = useState(() => window.innerHeight);
  useEffect(() => {
    const medir = (): void => setAltoVentana(window.innerHeight);
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, []);
  /** The height drawn: the saved one, or less while the window cannot fit it. */
  const altoDock = Math.min(dockAlto, dockMax(altoVentana));
  /** Compact (icons only) palette; lifted from `Paleta` so the divider can snap to it (#406). */
  const [compacta, setCompacta] = useState(() => {
    try { return localStorage.getItem(storageKey('paleta')) === 'compacta'; } catch { return false; }
  });
  /**
   * The right panel shown anyway while the scenario window is detached (#412). Not persisted:
   * the detached window hides the panel it came from, and each detach starts hidden again.
   */
  const [verConVentana, setVerConVentana] = useState(false);
  const ajustesDialog = useRef<HTMLDialogElement>(null);
  /** The About window (#408, LILA-381), or `null` while closed. Same model as the scenario window. */
  const [ventanaAcerca, setVentanaAcerca] = useState<Window | null>(null);
  /**
   * The scenario panel detached to its own window (design 2c), or `null` while docked. It is the
   * `Window` itself: `VentanaFlotante` portals into it from this same tree, so there is no state
   * to sync between the two.
   */
  const [ventanaEscenario, setVentanaEscenario] = useState<Window | null>(null);
  /** #396: the step the quick view's «Edit in …» asked the scenario panel to open, until it does. */
  const [pasoPedido, setPasoPedido] = useState<PasoId | null>(null);
  /**
   * Lote M, C1: the problems that hold a run back as the panel counts them (E-* only: warnings
   * run), for the badge of «▶ Simulate»; and a request to the panel to take the person to the first
   * one (a new number is a new request, `null` none; the panel acknowledges it).
   */
  const [conteoPanel, setConteoPanel] = useState(0);
  const [irAlProblema, setIrAlProblema] = useState<number | null>(null);
  /**
   * Lote M, C6: the slot of the Simulate sub-bar where the panel draws its six named steps (a DOM
   * node, not a copy of the step: the step stays the panel's own state, see `barraPasos`).
   */
  const [ranuraPasos, setRanuraPasos] = useState<HTMLDivElement | null>(null);
  const toggleEscenario = useRef<HTMLButtonElement>(null);
  /** The Results view detached to its own window (#395), same pattern as the scenario's. */
  const [ventanaResultados, setVentanaResultados] = useState<Window | null>(null);
  const toggleResultados = useRef<HTMLButtonElement>(null);
  /** #93: the catalog the properties panel picks from. A loose diagram is no repository: it has none. */
  const catalogoPanel: CatalogoPanel | undefined = suelto ? undefined : {
    objetos: extras.catalog ?? [],
    conCatalogo: formatVersionOf(documentoDelCatalogo(extras)) === 3,
    crear: (tipo, nombre) => cambiarCatalogo((doc) => createCatalogObject(doc, { type: tipo, name: nombre })),
    adoptar: (tipo, id) => cambiarCatalogo((doc) => adoptReference(doc, { type: tipo, ref: id })),
    // #675: a value that cannot be an id is adopted from the catalog panel, which lists what it rewrites first.
    revisarAdopcion: (tipo, id) => { if (abrirCatalogo()) setAdopcionPedida({ type: tipo, id }); },
  };

  /** #674: the catalog panel, from the File menu and ⌘K. Not over another modal, nor for a loose diagram (no catalog). */
  function abrirCatalogo(): boolean {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return false;
    setErrorCatalogo(null);
    setAdopcionPedida(null);
    setObjetoPedido(null);
    setCatalogoAbierto(true);
    return true;
  }
  /** #94: the RACI view, from the File menu and ⌘K, under the same conditions as the catalog panel. */
  function abrirRaci(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setRaciAbierto(true);
  }
  /** #782: the risk register, under the same conditions as the catalog panel. */
  function abrirRegistroRiesgos(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setRegistroAbierto(true);
  }
  /** #1302: the quality records, under the same conditions as the catalog panel. */
  function abrirCalidad(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    // What the notice says is in the view, and turning the records on makes it untrue.
    setRegistrosOcultos(0);
    // The menu opens the first view, whatever the list was last opened with.
    setFiltroCalidad(({ vez }) => ({ vez }));
    setVersionDeCalidad(null);
    setCalidadAbierta(true);
  }
  /**
   * #1309: the copy, after what a save does before it writes (#1043, #509, LILA-192). It is not a
   * save: the question of #819 is in its own dialog, and nothing is accepted for the next Save.
   */
  async function abrirCopiaSinRegistros(): Promise<void> {
    if (pidiendoCopia.current || suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    if (guardadoRetenido(() => {})) return;
    pidiendoCopia.current = true;
    try {
      confirmarEdicion();
      const de = aperturaActual.current;
      if (!await aceptaPerdida('guardar')) return;
      const faltan = await adapter?.missingKeptEntries?.(projectId);
      if (aperturaActual.current === de) setCopia({ apertura, faltan });
    } finally {
      pidiendoCopia.current = false;
    }
  }
  /**
   * #1304: the one rule of what is under what. A card or a report closes the window it opens over and
   * shows it again when it closes, but one that is taken away (a row that leads to another card) shows
   * nothing: whatever went, and by whatever way, the quality records are on screen while they are open
   * and nothing is over them. After every render, once what was drawn has opened its own dialog.
   */
  useEffect(() => {
    if (document.querySelector('dialog[open]') !== null) return;
    const [ultima] = [...muestrasDeFicha.current].sort(([a], [b]) => b - a);
    if (ultima !== undefined) ultima[1]();
    else if (calidadAbierta) mostrarCalidad.current?.();
  });
  // Another project: the cards of the one before do not stay under the window it opens, where they could not be asked for again.
  useEffect(() => {
    if (calidadAbierta) cerrarSobreCalidad();
  }, [apertura]); // eslint-disable-line react-hooks/exhaustive-deps
  /** #1303: what a record is about, from its row: a card opens over the window, which has closed itself for anything else. A version opens its own way. */
  function irACalidad(target: QualityTarget): void {
    if ('object' in target) setFichaObjeto({ type: target.object.type as 'risk' | 'control', id: target.object.id });
    else void irAUso({ slug: target.process.slug!, element: target.element?.id ?? '' }, target.element === undefined);
  }
  /** #1307: the list filtered as a card or the panel asks. A card has closed by then. */
  function verCalidad(filtros: QualityFilters): void {
    soltarVistas(() => {
      setRegistrosOcultos(0);
      setFiltroCalidad(({ vez }) => ({ filtros, vez: vez + 1 }));
      setCalidadAbierta(true);
    });
  }
  /** #1307: what the cards and the panel need to show the quality records; none for a loose diagram. */
  const tarjetasCalidad: QualityCards | undefined = suelto ? undefined : {
    on: qualityEnabled(extras), host: qualityHost, onShowAll: verCalidad,
    onOpen: (record) => setRegistrosDeFicha((all) => [...all, { record, apertura, n: ++registrosPedidos.current }]),
  };
  // #1307: a record window of another opening is not drawn, and the cards it left closed under it go.
  useEffect(() => {
    if (registrosDeFicha.every((r) => r.apertura === apertura)) return;
    // Another project: what was typed about the one before goes with it, unasked.
    cerrarVistas();
  }, [apertura]); // eslint-disable-line react-hooks/exhaustive-deps
  /** #968: the KPI board, under the same conditions as the catalog panel. */
  function abrirKpis(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    previoKpis.current = document.activeElement as HTMLElement | null;
    setKpisAbierto(true);
  }
  /** #928: the process card, under the same conditions as the catalog panel. */
  function abrirFicha(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setFichaDeProceso(undefined);
    setFichaAbierta(true);
  }
  /** #1235: the versions of a process, under the same conditions as the catalog panel. */
  function abrirVersiones(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setVersionVista(null);
    setVersionRecuperada(null);
    setVersionBorrada(null);
    setVersionesEn(apertura);
  }
  /** #1239: «Compare with a version», from the draft. */
  function abrirComparacion(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setVersionesComparadas({ en: apertura, version: null });
  }
  /** #1015: the SIPOC view, under the same conditions as the catalog panel. */
  function abrirSipoc(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setSipocDe({});
  }
  /** #1016: the impact report from ⌘K, under the same conditions as the catalog panel. */
  function abrirImpacto(sujeto: SujetoImpacto): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setImpacto(sujeto);
  }
  /** #930: the repository summary, under the same conditions as the catalog panel. */
  function abrirResumen(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setResumenTapado(false);
    setResumenAbierto(true);
  }
  /** #929: the object card from ⌘K, under the same conditions as the catalog panel. */
  function abrirFichaObjeto({ type, id }: ObjetoFicha): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setFichaTapada(false);
    setFichaObjeto({ type, id });
  }
  /** #1165: an object box activated (canvas, outline, panel «Open»): the card of its object. */
  function activarObjeto({ type, object }: DestinoObjeto): void {
    if (documentoDelPanel === undefined) return;
    const r = resolveMapTarget(documentoDelPanel, { type, object });
    if (r.resolved) abrirFichaObjeto({ type: type as ObjetoFicha['type'], id: object });
    else setAvisoLlamada(S.mapas.destinoAusente.objeto);
  }
  /** #929: «Open card» in the catalog panel. A panel that was over a card gives way to it. */
  function fichaDesdeCatalogo({ type, id }: ObjetoFicha): void {
    if (fichaTapada) { setCatalogoAbierto(false); setFichaTapada(false); }
    setObjetoPedido(null);
    setFichaObjeto({ type, id });
  }
  /** #929: the card asks for the panel on an object: the one under it, or a new one over it. */
  function catalogoDesdeFicha(objeto: ObjetoFicha): 'esperar' | 'cerrar' | 'no' {
    if (catalogoAbierto) { setObjetoPedido(catalogKey(objeto)); return 'cerrar'; }
    if (!abrirCatalogo()) return 'no';
    setObjetoPedido(catalogKey(objeto));
    setFichaTapada(true);
    return 'esperar';
  }
  /**
   * #929: a row leads away from the dialogs (canvas, map): every one of them goes, and then `seguir`.
   * The only way the quality records are taken away: a form with typed text is asked first (#1304), with
   * what was over it gone, and `seguir` runs only if the text is discarded.
   */
  function soltarVistas(seguir: () => void): void {
    const fin = (): void => { flushSync(cerrarVistas); seguir(); };
    // #1307: the record windows first, the one on top before the ones under it, then the list.
    const salidas = [...salidasDeFicha.current].sort(([a], [b]) => b - a).map(([, salida]) => salida);
    if (salidaCalidad.current !== null) salidas.push(salidaCalidad.current);
    if (salidas.length > 0) flushSync(cerrarSobreCalidad);
    const desde = (i: number): void => {
      const salida = salidas[i];
      if (salida === undefined) fin();
      else if (salida(() => desde(i + 1))) desde(i + 1);
    };
    desde(0);
  }
  function cerrarVistas(): void {
    cerrarSobreCalidad();
    setCalidadAbierta(false);
    setRegistrosDeFicha([]);
    setVersionDeCalidad(null);
  }
  /** Every dialog that can be over the quality records. */
  function cerrarSobreCalidad(): void {
    setFichaObjeto(null);
    setFichaAbierta(false);
    setCatalogoAbierto(false);
    setResumenAbierto(false);
    setSipocDe(null);
    setImpacto(null);
    setKpiVisto(null);
    setFichaTapada(false);
    setResumenTapado(false);
  }
  /**
   * #1016: a row of an impact report that replaces what is under it: the report and every card go,
   * then the catalog panel, if one is left, through its own way out, so that nothing typed is dropped
   * in silence (#1044). The row is not followed while the panel stays, nor in another project. A row
   * that opens a card or the panel (`sale` false) stays over the quality records and what is typed there.
   */
  async function seguirDesdeImpacto(seguir: () => void, sale = true): Promise<void> {
    const de = aperturaActual.current;
    // Gone from the page before the row opens anything: a card that was closed is not reused.
    flushSync(() => {
      setImpacto(null);
      setFichaObjeto(null);
      setFichaAbierta(false);
      setResumenAbierto(false);
      setSipocDe(null);
      setFichaTapada(false);
      setResumenTapado(false);
    });
    if (salidaPanel.current !== null && !(await salidaPanel.current())) return;
    if (aperturaActual.current !== de) return;
    if (sale) { soltarVistas(seguir); return; }
    flushSync(cerrarSobreCalidad);
    seguir();
  }
  /** #1016: the process card a report row asks for. */
  function fichaDeProcesoDesdeImpacto(slug: string): void {
    setFichaDeProceso(slug);
    setFichaAbierta(true);
  }
  /**
   * #1016: the report of a process by its BPMN id, which no other process shares; by its slug when it
   * has none. A slug alone could be read as the id of another process.
   */
  function impactoDeProceso(slug: string): SujetoImpacto {
    const id = procesos.length > 0 ? procesos.find((p) => p.slug === slug)?.id : idSinLista.current;
    return { type: 'process', id: id ?? slug };
  }
  function irDesdeFichaObjeto(destino: DestinoFicha): void {
    soltarVistas(() => void irDesdeFicha(destino));
  }
  /**
   * #1015: a process without suppliers or customers leads to its panel, where they are added: the
   * pool selected, or nothing, which shows the process of the diagram.
   */
  function irAPanelDeProceso(slug: string, proceso: { bpmnProcess: string; name: string }, lista: 'suppliers' | 'customers'): void {
    soltarVistas(() => void mostrarPanelDeProceso(slug, proceso, lista));
  }
  async function mostrarPanelDeProceso(slug: string, { bpmnProcess, name }: { bpmnProcess: string; name: string }, lista: 'suppliers' | 'customers'): Promise<void> {
    await irAUso({ slug, element: '' }, true);
    // A switch of process that was refused has said why itself.
    if (procesos.length > 1 && procesoEnLienzo.current !== slug) return;
    elegirModo('modelar');
    setPestana('documentacion');
    fijarRegion('modelar', 'derecha', true);
    const pool = serviciosDe(modelador)?.elementRegistry.filter((el) =>
      el.type === 'bpmn:Participant' && (el.businessObject as { processRef?: { id?: string } } | undefined)?.processRef?.id === bpmnProcess)[0];
    if (pool?.id !== undefined) modelador?.seleccionar?.(pool.id, { centrar: true });
    // Another process of the same file, without a pool: the canvas does not draw it, and the panel shows the first.
    else if (modelador?.elemento !== undefined && modelador.elemento(bpmnProcess) === undefined) { setIoError(S.registroRiesgos.sinDibujo(name)); return; }
    // The lists are far down the tab: its add button takes the focus, which brings it into view, once the panel is drawn.
    requestAnimationFrame(() => document.getElementById(ID_REGION.derecha)?.querySelector<HTMLElement>(`section.partes[aria-label="${S.partes.titulo[lista]}"] .anadir`)?.focus());
  }
  /** #785: the risk heatmap, under the same conditions as the catalog panel. */
  function abrirMapaRiesgos(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setMapaAbierto(true);
  }
  /** #787: the risk–control matrix, under the same conditions as the catalog panel. */
  function abrirMatrizRiesgos(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setMatrizAbierta(true);
  }
  /** #824: the tables view, under the same conditions as the catalog panel. */
  function abrirTablas(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setTablasAbierto(true);
  }
  /** #826: the textual view, under the same conditions as the tables view. */
  function abrirTexto(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setTextoAbierto(true);
  }
  /** #735: the process tree, under the same conditions as the catalog panel. */
  function abrirArbol(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setArbolAbierto(true);
  }
  /** #790: the organization chart, under the same conditions as the catalog panel. */
  function abrirOrganigrama(): void {
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    setOrganigramaAbierto(true);
  }
  /** #791: the maps as the Maps list, ⌘K and File → Open map… show them (RM-02 § 1.1); none in a loose diagram. */
  const mapas = useMemo(() => (suelto ? undefined : mapasEnOrden(extras.maps)), [suelto, extras.maps]);
  /** #791: a bump opens the Maps list of the tab row (File → Open map…). */
  const [pedirMapas, setPedirMapas] = useState(0);
  /** #791: File → Open map…: the Maps list of the tab row, which comes back if it was hidden. */
  function abrirListaMapas(): void {
    // #994: the native menu reaches this with a dialog open, or on a loose diagram.
    if (suelto || ioBusy || karaoke || modelador === null || document.querySelector('dialog[open], .bienvenida') !== null) return;
    if (!visible.diagramas) alternarRegion('diagramas');
    setPedirMapas((n) => n + 1);
  }
  /** #791: a BPMN-only action (`soloBpmn`) while a map is shown is ignored with a notice; `true` when it was. */
  function bloqueadaPorMapa(accion: MenuAction): boolean {
    if (bpmnEnLienzo || !soloBpmn(accion)) return false;
    setIoError(S.mapas.noDisponible);
    return true;
  }
  /** A new value when something the cards read changed, so none of them shows or exports what it was. */
  const revisionDelRepositorio = useMemo(() => ({}), [extras, procesos, escenarios, projectName]);
  /** #968: a reload can change the diagram or the runs alone. */
  const revisionDeKpis = useMemo(() => ({}), [revisionDelRepositorio, revision, runs]);
  /** #735: what «Called process» offers; nothing in a loose diagram or a one-process project. */
  const llamables = useMemo(() => (suelto ? undefined : procesosLlamables(procesos, activo)), [suelto, procesos, activo]);
  /** #972: the canvas process alone, read live without parsing it, for the KPI readings of the panel. */
  async function procesoDelLienzo(): Promise<ProjectDocument> {
    const xml = await modelador!.exportar({ aceptarPerdida: true });
    // #973, as `procesoActual`: with another document on the canvas the XML and the rest would mix.
    if (carga !== cargaRef.current) throw new Error(S.app.errorModeloCambio);
    const yo = procesos[activo];
    const id = yo !== undefined ? yo.id : idSinLista.current;
    return withProcesses({ ...documentoDelCatalogo(), problems: projectProblems }, [{ ...(id !== undefined ? { id } : {}), slug: yo?.slug ?? processSlug(projectName), name: yo?.name ?? projectName,
      model: { id: procesoId, name: archivo, xml, revision: revisionRef.current }, scenarios: escenarios, scenarioRevisions, runs }], { repository: true });
  }
  /** #94: the repository as a save would write it (the canvas process read live), and the canvas process's slug. */
  async function leerParaRaci(): Promise<{ documento: ProjectDocument; enLienzo: string }> {
    const { doc, enLienzo } = await snapshotConRevision();
    return { documento: doc, enLienzo: processesOf(doc)[enLienzo]!.slug };
  }
  /**
   * #792: the repository as the pool links read it — process ids and names, and the canvas
   * process's scenarios as they are now. One object per change; the engine is asked by the panel.
   */
  const documentoDePools = useMemo((): ProjectDocument | undefined => {
    if (suelto) return undefined;
    const base = documentoDelCatalogo(extras);
    const lista: readonly ProcessDocument[] = procesos.length > 0
      ? procesos.map((p, i) => (i === activo ? { ...p, scenarios: escenarios } : p))
      : [{ ...(idSinLista.current !== undefined ? { id: idSinLista.current } : {}), slug: processSlug(projectName), name: projectName,
        model: base.model, scenarios: escenarios, scenarioRevisions: {}, runs: [] }];
    return withProcesses(base, lista);
    // `documentoDelCatalogo` reads the project's identity, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suelto, extras, procesos, activo, escenarios, projectId, projectName, procesoId, archivo]);
  /** #792: the roles linked to each pool of the canvas process, for the Resources step and Results. */
  const idDelProcesoEnLienzo = procesos.length > 0 ? procesos[activo]?.id : idSinLista.current;
  const rolesDelProceso = useMemo(() => rolesByPool(extras.catalog ?? [], idDelProcesoEnLienzo), [extras.catalog, idDelProcesoEnLienzo]);
  /**
   * A column divider (design 2a, #406): primary-button drag and arrow keys, persisted when the
   * gesture ends and only if the width changed. Arrows follow the ARIA splitter convention: they
   * move the divider, so ArrowLeft widens the right panel and narrows the left column (`signo`).
   * Double-click and Enter hide or show that side (#412) instead; while it is hidden, dragging and
   * arrows do nothing. `resolver` turns a proposed width into the one to keep (clamped, or the
   * palette's compact snap). `eje: 'y'` (the Simulate dock, #394) reads the pointer's `clientY` and
   * the up and down arrows instead; `gesto.x` then holds that coordinate and `ancho` the height.
   */
  function divisor(o: {
    valor: number;
    signo: 1 | -1;
    eje?: 'x' | 'y';
    resolver: (px: number, teclado: boolean) => number;
    fijar: (px: number) => void;
    persistir: (px: number) => void;
    alternar: () => void;
    oculto: boolean;
    gesto: React.MutableRefObject<{ x: number; ancho: number } | null>;
  }): React.HTMLAttributes<HTMLDivElement> {
    const vertical = o.eje === 'y';
    const punto = (e: React.PointerEvent): number => (vertical ? e.clientY : e.clientX);
    const mover = (x: number): number => o.resolver(o.gesto.current!.ancho + o.signo * (x - o.gesto.current!.x), false);
    const terminar = (px: number): void => {
      const inicial = o.gesto.current!.ancho;
      o.gesto.current = null;
      o.fijar(px);
      if (px !== inicial) o.persistir(px);
    };
    // A cancelled or lost capture ends the drag where the last move left it.
    const soltar = (): void => { if (o.gesto.current !== null) terminar(o.valor); };
    return {
      onPointerDown: (e) => {
        if (e.button !== 0 || o.oculto) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        o.gesto.current = { x: punto(e), ancho: o.valor };
      },
      onPointerMove: (e) => { if (o.gesto.current !== null) o.fijar(mover(punto(e))); },
      onPointerUp: (e) => { if (o.gesto.current !== null) terminar(mover(punto(e))); },
      onPointerCancel: soltar,
      onLostPointerCapture: soltar,
      onDoubleClick: o.alternar,
      onKeyDown: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); o.alternar(); return; }
        const [menos, mas] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
        const paso = e.key === menos ? -16 : e.key === mas ? 16 : 0;
        if (paso === 0 || o.oculto) return;
        e.preventDefault();
        const px = o.resolver(o.valor + o.signo * paso, true);
        o.fijar(px);
        if (px !== o.valor) o.persistir(px);
      },
    };
  }

  /** #1097: what the commands of `comandos.ts` call. Built again on every render, like the handlers. */
  const manos: Manos = {
    projectAction, guardar, exportar, exportarImagen, exportarDocumento, abrirCatalogo, abrirRaci, abrirTablas, abrirTexto, abrirArbol,
    abrirOrganigrama, abrirRegistroRiesgos, abrirMapaRiesgos, abrirMatrizRiesgos, abrirCalidad, abrirCopiaSinRegistros, abrirKpis, abrirFicha, abrirVersiones, abrirComparacion, abrirSipoc, abrirResumen,
    deshacerCambioCatalogo, abrirListaMapas, abrirElMapa, abrirAcerca, abrirReporte, elegirModo, setRutasActivas,
    abrirAjustes: () => { if (!karaoke && !ajustesDialog.current?.open) ajustesDialog.current?.showModal(); },
  };

  /**
   * Único despachador de acciones globales: los atajos del navegador y el menú nativo de Electron
   * (`window.lila.onMenu`) llaman a lo mismo que los botones de la barra.
   */
  function ejecutar(accion: MenuAction): void {
    if (bloqueadaPorMapa(accion)) return;
    if (typeof accion === 'string') {
      // #1045: like the shortcuts below, not behind a dialog: what it changes could not be seen.
      if (accion !== 'deshacerCatalogo' || !bloqueado()) COMANDOS[accion].hacer(manos);
    }
    // A shortcut the native menu owns (#413): same handlers as the keyboard; unknown ids are ignored.
    else if ('atajo' in accion) { if (Object.hasOwn(atajosRef.current, accion.atajo) && !bloqueado()) atajosRef.current[accion.atajo as AtajoPropio](); }
    else void projectAction({ recent: accion.openRecent });
  }

  /**
   * `onToggle` of the bar's dropdowns — File (#411, in both modes) and View (#412): on opening it
   * closes the other one, arms the click-outside listener and, for File in desktop mode, asks the
   * bridge for the recents (so the dropdown shows the up-to-date list, not whatever was there when
   * the app started); on closing — or on reopening, in case the previous close never fired
   * `toggle` — it removes that listener. `<details>` has no built-in click-outside close (that's a
   * `<dialog>`/popover feature); `Esc` is still handled by each dropdown's `onKeyDown`.
   */
  function alternarMenu(e: React.SyntheticEvent<HTMLDetailsElement>): void {
    const el = e.currentTarget;
    // `toggle` fires late: when one dropdown opens and closes the other, the other's «closed»
    // event arrives after this one armed its listener. A closing dropdown may only remove the
    // listener it armed itself (seams QA of #433, S1b).
    const armado = cerrarMenuFuera.current;
    if (armado !== null && (el.open || armado.menu === el)) {
      document.removeEventListener('pointerdown', armado.cerrar);
      cerrarMenuFuera.current = null;
    }
    if (!el.open) return;
    // #994: a menu taller than the window scrolls; the room is what is left under its button.
    if (el.classList.contains('menu-archivo')) el.style.setProperty('--arriba', `${el.getBoundingClientRect().bottom}px`);
    for (const otro of document.querySelectorAll<HTMLDetailsElement>('.barra > details[open]')) {
      if (otro !== el) otro.open = false;
    }
    if (DESKTOP && el.classList.contains('menu-archivo')) void window.lila?.listRecents().then(setRecientesMenu).catch(() => setRecientesMenu([]));
    const cerrar = (ev: PointerEvent): void => {
      if (el.contains(ev.target as Node)) return;
      el.open = false;
      document.removeEventListener('pointerdown', cerrar);
      if (cerrarMenuFuera.current?.cerrar === cerrar) cerrarMenuFuera.current = null;
    };
    cerrarMenuFuera.current = { menu: el, cerrar };
    document.addEventListener('pointerdown', cerrar);
  }
  // #742: the native menu enables its catalog entries as the in-window File menu does.
  const hayDeshacerCatalogo = deshacerCatalogo !== null;
  // #797: and whether a map is shown (its BPMN-only entries off) and the repository has maps («Open the map»).
  const hayMapas = (mapas?.length ?? 0) > 0;
  const estadoMenu: EstadoMenu = {
    escritorio: DESKTOP, ioBusy, hayModelador: modelador !== null, suelto, bpmnEnLienzo, hayDeshacerCatalogo,
    datosDeCalidad: !DESKTOP && !suelto && holdsQualityData(documentoDeMediciones(), conservadasDe(projectId)),
    hayListaDeMapas: mapas !== undefined, hayMapas, bpmnFilesEnabled,
  };
  const catalogoHabilitado = activoEnMenu('catalogo', estadoMenu);
  useMenuNativo({ ejecutar, catalogoHabilitado, suelto, hayDeshacerCatalogo, bpmnEnLienzo, hayMapas });

  /** Only a sane size counts: a window already gone reports zeros. */
  function recordarGeometria(geometria: Geometria, clave: 'ventanaEscenario' | 'ventanaResultados' = 'ventanaEscenario'): void {
    if (!geometriaValida(geometria)) return;
    (clave === 'ventanaEscenario' ? geomEscenario : geomResultados).current = geometria;
    recordar({ [clave]: geometria });
  }
  /** Detach the scenario panel (design 2c). A blocked popup leaves it docked and says why. */
  function desacoplar(): void {
    const ventana = abrirVentanaFlotante('lila-escenario', geomEscenario.current);
    if (ventana === null) { setIoError(S.app.ventanaBloqueada); return; }
    setVerConVentana(false);
    setVentanaEscenario(ventana);
  }
  /** Back to the panel. Idempotent: the child's own `pagehide` lands here too. */
  function acoplar(): void {
    const ventana = ventanaEscenario;
    if (ventana === null) return;
    if (!ventana.closed) { recordarGeometria(geometriaDe(ventana)); ventana.close(); }
    setVentanaEscenario(null);
    window.focus();
    toggleEscenario.current?.focus();
  }
  /** Detach the Results view (#395). It shows whatever run is current, so a new run updates it. */
  function desacoplarResultados(): void {
    const ventana = abrirVentanaFlotante('lila-resultados', geomResultados.current);
    if (ventana === null) { setIoError(S.app.resultadosBloqueada); return; }
    setVentanaResultados(ventana);
  }
  /** Idempotent, like `acoplar`: the child's own `pagehide` lands here too. */
  function acoplarResultados(): void {
    const ventana = ventanaResultados;
    if (ventana === null) return;
    if (!ventana.closed) { recordarGeometria(geometriaDe(ventana), 'ventanaResultados'); ventana.close(); }
    setVentanaResultados(null);
    window.focus();
    toggleResultados.current?.focus();
  }
  /**
   * Command palette (#410). Not while a file operation holds the app (`ioBusy`: the canvas and the
   * rail are inert), nor over another modal, the welcome screen or the karaoke: those own the
   * keyboard until they close.
   */
  function abrirPaleta(desdeHija = false): void {
    if (ioBusy || karaoke || document.querySelector('dialog[open], .bienvenida') !== null) return;
    // ponytail: from the detached scenario window the palette opens in the main one. A browser
    // ignores `focus()` on another window (QA of #438, headed Chrome), so there it would open
    // unseen while the typing kept going to the child: in the browser ⌘K from the child does
    // nothing. Electron honours `focus()`. Ceiling: render the palette inside the child window.
    if (desdeHija) {
      if (!DESKTOP) return;
      window.focus();
    }
    setPaletaAbierta(true);
  }
  const abrirPaletaRef = useRef(abrirPaleta);
  abrirPaletaRef.current = abrirPaleta;
  /** Set while `teclasHija` dispatches, so the `paleta` handler knows to raise the main window. */
  const desdeHija = useRef(false);
  /** The palette's rows, built when it opens: the canvas elements are read at that moment. */
  function comandosPaleta(): Comando[] {
    const irAModo = (m: ModoId): void => elegirModo(m);
    // #791: with a map on the canvas ⌘K lists no BPMN command: no elements, scenarios, Simulate,
    // Results or diagram exports (`soloBpmn`), and one «Open map: …» per map.
    const elementos: Comando[] = !bpmnEnLienzo ? [] : serviciosDe(modelador)?.elementRegistry.filter((el) =>
      // Roots have no parent: the process, the collaboration and each collapsed sub-process's plane.
      el.id !== undefined && el.labelTarget === undefined && el.parent !== undefined
      && !(el.waypoints !== undefined && !el.businessObject?.name))
      .map((el): Comando => ({
        grupo: 'elementos', nombre: el.businessObject?.name || el.businessObject?.text || el.id!, id: el.id!, tipo: nombreDeTipo(el.type ?? ''),
        elegir: () => {
          // Comparing hides the canvas behind the two maps; it has to be on screen before the focus.
          if (comparando) flushSync(() => setComparacion(null));
          modelador?.seleccionar?.(el.id!, { centrar: true });
          modelador?.enfocar?.();
        },
      })) ?? [];
    const libre = !ioBusy && modelador !== null;
    // The actions are the app's own entries of the shortcut map (#413), with the same labels the
    // Settings → Shortcuts table prints and the same handlers the keys run; modes are their own
    // group above, and the focus-moving keys make no sense from a palette.
    const teclaDe = (id: AtajoId): string | undefined => {
      const a = atajoPorId(id);
      return a.soloDesktop && !DESKTOP ? undefined : etiqueta(a, MAC);
    };
    const estadoPaleta: EstadoPaleta = {
      ...estadoMenu, corriendo: sim.tipo === 'simulando', comparando, enResultados: modo === 'resultados', hayReplay: replay !== null, puedeAlinear,
    };
    const acciones = accionesPaleta(S, estadoPaleta).flatMap((fila): Comando[] => {
      if (fila === 'objetos') {
        return (suelto || modelador === null ? [] : (extras.catalog ?? []).filter((o) => OBJECT_CARD_TYPES.has(o.type))).map((o): Comando => ({
          grupo: 'objetos', nombre: S.fichaObjeto.comando(o.name), id: o.id, tipo: S.catalogo.panel.tipo[o.type as keyof typeof S.catalogo.panel.tipo], elegir: () => abrirFichaObjeto(o),
        }));
      }
      if (fila === 'impacto') {
        if (suelto || modelador === null) return [];
        // #1016: of every object something can depend on (not a person or a position), and of every process.
        return [
          ...(extras.catalog ?? []).filter((o) => isKnownCatalogType(o.type) && o.type !== 'person' && o.type !== 'position').map((o): Comando => ({
            grupo: 'objetos', nombre: S.impacto.tituloDe(o.name), id: o.id, tipo: S.catalogo.panel.tipo[o.type as keyof typeof S.catalogo.panel.tipo], elegir: () => abrirImpacto(o),
          })),
          ...procesosDelCatalogo.map((p): Comando => {
            const sujeto = impactoDeProceso(p.slug);
            return { grupo: 'objetos', nombre: S.impacto.tituloDe(p.name), id: sujeto.id, tipo: S.fichaProceso.proceso, elegir: () => abrirImpacto(sujeto) };
          }),
        ];
      }
      if (fila === 'mapas') return (libre ? mapas ?? [] : []).map((m): Comando => ({ grupo: 'acciones', nombre: S.mapas.abrir(m.name), elegir: () => abrirMapa(m.id) }));
      if ('atajo' in fila) return [{ grupo: 'acciones', nombre: S.atajos[fila.atajo], tecla: teclaDe(fila.atajo), elegir: () => atajosRef.current[fila.atajo]() }];
      return [{ grupo: 'acciones', nombre: fila.nombre, elegir: () => COMANDOS[fila.id].hacer(manos) }];
    });
    return [
      ...elementos,
      ...Object.keys(bpmnEnLienzo ? escenarios : {}).map((id): Comando => ({
        grupo: 'escenarios', nombre: etiquetaEscenario(id, escenarios), elegir: () => { elegirEscenario(id); irAModo('simular'); },
      })),
      // Compare (Lote M): from anywhere, straight to Results compared with that scenario.
      ...(bpmnEnLienzo ? opcionesComparar : []).map((o): Comando => ({ grupo: 'escenarios', nombre: S.c5.compararConEscenario(o.nombre), elegir: () => compararCon(o.id) })),
      ...MODO_IDS.filter((m) => bpmnEnLienzo || m === 'modelar').map((m): Comando => ({ grupo: 'modos', nombre: S.app.modos[m], tecla: teclaDe(`modo:${m}`), elegir: () => irAModo(m) })),
      ...acciones,
    ];
  }

  /**
   * Opens the About window (#408), centred over the app, or focuses it if it is already open.
   * Like `desacoplar`, only from a click or a menu action: popup blockers need the gesture.
   */
  function abrirAcerca(): void {
    if (karaoke) return;
    if (ventanaAcerca !== null && !ventanaAcerca.closed) { ventanaAcerca.focus(); return; }
    const ventana = abrirVentanaFlotante('lila-acerca', {
      width: 440,
      height: 600,
      x: Math.round(window.screenX + (window.outerWidth - 440) / 2),
      y: Math.round(window.screenY + (window.outerHeight - 600) / 2),
    });
    if (ventana === null) { setIoError(S.app.acercaBloqueada); return; }
    setVentanaAcerca(ventana);
  }
  /** Idempotent: the child's own `pagehide` lands here too. Unmounting `About` resets its egg. */
  function cerrarAcerca(): void {
    if (ventanaAcerca !== null && !ventanaAcerca.closed) ventanaAcerca.close();
    setVentanaAcerca(null);
    window.focus();
  }
  const acoplarRef = useRef(acoplar);
  acoplarRef.current = () => { acoplar(); acoplarResultados(); };
  // Another project (or the app going away) docks the windows: they showed the previous one.
  useEffect(() => () => acoplarRef.current(), [projectId]);

  // --- Hideable regions (#412) ---
  const visibles = paneles[modo];
  // #791: the shape palette draws on the BPMN canvas; a map has none.
  const hayIzquierda = conIzquierda(modo) && bpmnEnLienzo;
  /** The detached scenario window counts as «right panel hidden» while it shows the scenario. */
  const ocultoPorVentana = ventanaEscenario !== null && pestana === 'simulacion' && modo !== 'resultados' && bpmnEnLienzo;
  // #791/#795: a map shows its own node panel in the same slot, with the same toggle and width.
  const derechaVisible = visibles.derecha && !(ocultoPorVentana && !verConVentana) && !comparando;
  /**
   * #419: a failed Run is drawn in the Simulation tab; when that tab is not the one on screen the
   * error goes to the status bar instead, so Run never fails silently and never shows it twice.
   * Everything that hides the tab belongs in this one condition, the hidden right panel (#412)
   * included.
   */
  const errorSimOculto = sim.tipo === 'error' && modo !== 'resultados' && (pestana !== 'simulacion' || !derechaVisible || !bpmnEnLienzo) ? sim.mensaje : null;
  /**
   * #430: a Run refused only because of orphan scenario entries (a configured shape was deleted)
   * offers to drop them in the status bar; the scenario panel lists them with the same button.
   * Changing the scenarios clears the failed run (`cambiarEscenario` → `cancelarCorrida`).
   */
  const soloHuerfanas = sim.tipo === 'error' && sim.mensaje.split('\n').every((linea) => linea.startsWith('E-ELEMENTO-DESCONOCIDO:'));
  const quitarHuerfanas = soloHuerfanas && ir !== null && Object.keys(sinHuerfanas(escenarios, ir)).length > 0 && (
    <button type="button" className="boton" onClick={() => {
      for (const [otro, escenario] of Object.entries(sinHuerfanas(escenarios, ir))) cambiarEscenario(otro, escenario);
    }}>{S.escenario.quitarHuerfanas}</button>
  );
  // Only in the status bar: with the Simulation tab on screen the scenario panel already offers it.
  const botonHuerfanas = errorSimOculto !== null && quitarHuerfanas;
  // And on the Results error card, where a failed Run lands when it is pressed from Results.
  const botonHuerfanasTarjeta = quitarHuerfanas;
  // Over a map, Undo is the map's: the notice waits for the diagram.
  const avisoDatosPerdidos = datosPerdidos && mapaEnLienzo === undefined;
  /**
   * An error the status bar is showing right now. A hidden status bar comes back for it: an
   * error nobody can see is worse than a bar the user asked to hide. Errors only — the loose
   * `.bpmn` notice and the import warnings last as long as the model, and would pin the bar for
   * the whole session (QA of #429).
   */
  const hayAlerta = ioError !== null || perdidasAlExportar.length > 0 || estado.error !== null || avisoTema !== null
    || errorSimOculto !== null || cambioExterno || avisoDatosPerdidos || borradorPerdido !== null;
  const visible: Record<Region, boolean> = {
    izquierda: hayIzquierda && visibles.izquierda,
    derecha: derechaVisible,
    diagramas: visibles.diagramas,
    estado: visibles.estado || hayAlerta,
    dock: modo === 'resultados' && visibles.dock,
  };
  /**
   * What the toggles show as pressed and flip: what is on screen, except for the status bar, whose
   * toggle keeps showing (and recording) the user's choice while an error forces the bar in.
   */
  const pulsado: Record<Region, boolean> = { ...visible, estado: visibles.estado };
  /** The Warnings tab of the results table: the live lint, then a failed Run. */
  const avisosDock: AvisoDock[] = [
    ...validacion.problemas.map((p) => ({ mensaje: p.mensaje, severidad: p.severidad, codigo: p.codigo, ruta: p.ruta })),
    ...(sim.tipo === 'error' ? [{ mensaje: S.app.errorSimular(sim.mensaje), severidad: 'error' as const }] : []),
  ];
  const tituloRegion = (r: Region): string => (r === 'estado' && hayAlerta ? S.app.tituloEstadoForzado : S.app.tituloRegiones[r]);

  /** Show or hide `region` in the current mode, and save the whole map. `false` = nothing to do. */
  function alternarRegion(region: Region): boolean {
    if (region === 'izquierda' && !hayIzquierda) return false;
    if (region === 'dock' && modo !== 'resultados') return false;
    const mostrar = !pulsado[region];
    // Hiding the region that holds the focus would drop it on `<body>`: it goes to the toggle.
    // The collapsed results table keeps its header, so the focus can stay where it is.
    if (!mostrar && region !== 'dock' && !(region === 'estado' && hayAlerta) && document.getElementById(ID_REGION[region])?.contains(document.activeElement)) enfocarToggle(region);
    // While detached the right toggle only peeks at the docked panel: the saved choice stays.
    if (region === 'derecha' && ocultoPorVentana) {
      setVerConVentana(mostrar);
      if (!mostrar || visibles.derecha) return true;
    }
    fijarRegion(modo, region, mostrar);
    return true;
  }
  /** Write one region of one mode into the map, and save it whole (the bridge merges shallowly). */
  function fijarRegion(m: ModoId, region: Region, mostrar: boolean): void {
    const actual = panelesRef.current;
    if (actual[m][region] === mostrar) return;
    const siguiente = { ...actual, [m]: { ...actual[m], [region]: mostrar } };
    panelesRef.current = siguiente;
    setPaneles(siguiente);
    recordar({ paneles: siguiente });
  }

  // --- Shortcuts (#413): one handler per entry of `atajos.ts` that the app owns ---
  /**
   * «▶ Simulate» of the top bar and ⌘↩ (Lote M, C1): with problems that hold the run back it takes
   * the person to the first one in the Simulate panel instead of running; otherwise it runs.
   */
  /**
   * The badge's count. While the panel is mounted (its tab, or detached) it is the panel's own
   * number, so the two always agree; otherwise (Results, or another tab) the shell's lint: its
   * errors, plus the unsupported elements that Model shows as warnings and every other mode, and
   * Run, treats as errors (#455).
   */
  const panelMontado = ventanaEscenario !== null || modo === 'simular' || (modo !== 'resultados' && pestana === 'simulacion');
  const conteoProblemas = panelMontado
    ? conteoPanel
    : validacion.problemas.filter((p) => p.severidad === 'error').length + problemasModelo.filter((p) => p.severidad === 'warning').length;
  function simularDesdeBarra(): void {
    if (conteoProblemas > 0) {
      elegirModo('simular');
      // The panel has to be on screen to show the problem (a hidden right panel would swallow it).
      fijarRegion('simular', 'derecha', true);
      setIrAlProblema((n) => (n ?? 0) + 1);
      return;
    }
    void simular();
  }
  /** F2: rename the one selected element in place (bpmn-js has no key for it); on a map, its node (#808). */
  function renombrar(): void {
    if (!bpmnEnLienzo) { lienzoMapa.current?.renombrar(); return; }
    const s = serviciosDe(modelador);
    const [unico, ...otros] = s?.selection.get() ?? [];
    if (unico !== undefined && otros.length === 0) s!.directEditing.activate(unico);
  }
  /** Shift+F6: to the right panel's first control, or to its toggle while it is hidden (#412). */
  function irPanel(): void {
    const panel = document.getElementById(ID_REGION.derecha);
    const destino = panel?.offsetParent === null ? null
      : panel?.querySelector<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea, [tabindex]:not([tabindex="-1"])');
    if (destino) destino.focus(); else enfocarToggle('derecha');
  }
  // Exhaustive on purpose: a new entry in `ATAJOS` does not compile until it has a handler here.
  const atajos: Record<AtajoPropio, () => void> = {
    nuevo: () => ejecutar('nuevo'),
    abrir: () => ejecutar('abrir'),
    guardar: () => ejecutar('guardar'),
    guardarComo: () => ejecutar('guardarComo'),
    imprimir: () => COMANDOS.imprimir.hacer(manos),
    ajustes: () => ejecutar('ajustes'),
    paleta: () => abrirPaletaRef.current(desdeHija.current),
    ...Object.fromEntries(MODO_IDS.map((m) => [`modo:${m}`, () => elegirModo(m)])) as Record<`modo:${ModoId}`, () => void>,
    // The Run button is replaced by Cancel while a run is in flight; the key follows the button.
    ejecutar: () => { if (enVuelo.current === null && modelador !== null) simularDesdeBarra(); },
    cancelar: cancelarCorrida,
    // Space (Lote M): the tokens on the Results map; nothing elsewhere (`despachar` lets it through).
    reproducir: () => { if (modo === 'resultados' && !comparando && verTokens && replay !== null) setReproduciendo((r) => !r); },
    zoomMas: () => modelador?.zoom(1.2),
    zoomMenos: () => modelador?.zoom(1 / 1.2),
    ajustarVista: () => modelador?.ajustar(),
    renombrar,
    ...Object.fromEntries(ALINEAR_IDS.map((id) => [id, () => { if (modo === 'modelar') modelador?.alinear?.(ALINEACIONES[id]); }])) as Record<AtajoAlinear, () => void>,
    izquierda: () => alternarRegion('izquierda'),
    derecha: () => alternarRegion('derecha'),
    diagramas: () => alternarRegion('diagramas'),
    estado: () => alternarRegion('estado'),
    dock: () => alternarRegion('dock'),
    irModos: () => document.querySelector<HTMLElement>('.modos .modo')?.focus(),
    irPanel,
  };
  const atajosRef = useRef(atajos);
  atajosRef.current = atajos;

  /**
   * The one keyboard dispatcher (#413), on `window` in the CAPTURE phase: it runs before bpmn-js's
   * canvas listener, so ⌘0 fits the diagram instead of bpmn-js's 100 % and ⌘+/⌘− zoom once, not
   * twice. Rules, in order: the first own entry that matches wins; in Electron the entries of the
   * native menu are left to it (they come back through `onMenu`, and would fire twice on
   * Windows/Linux otherwise); a key without ⌘/Ctrl is typing inside a field; nothing fires while a
   * dialog or the welcome screen is up (they handle their own keys); Esc only cancels a run.
   * Tab is Tab again: #412's Tab-on-the-canvas panel toggle is gone (WCAG 2.1.2).
   */
  const despachar = (e: KeyboardEvent, soloHija = false): void => {
    if (e.isComposing) return;
    // bpmn-js-token-simulation toggles on a T with any modifier and locks the canvas (#492); only
    // «Validate paths» turns it on and off, so a modified T never reaches the canvas, in any mode.
    // This runs before the `ATAJOS` lookup below: Ctrl+T/⌘T/Alt+T and their ⇧ variants match no
    // entry of Lila's own map (QA of #504, M1), so without this line they would fall straight
    // through the `a === undefined` return just below and reach bpmn-js untouched.
    // `e.key`, not `e.code`: the library reads the typed character, so on Dvorak the physical T
    // types «y» and «t» sits on KeyK (QA of #504, second pass).
    if ((e.key === 't' || e.key === 'T') && (e.altKey || e.ctrlKey || e.metaKey)) e.stopPropagation();
    // Lote M: Alt+1…6 open a Simulate step from any mode. The panel handles them itself on its own
    // document: docked in Simulate (where it is always mounted, C6) and in the detached window.
    // Elsewhere — Model, Results, or the main window while the panel is detached (QA of #604) —
    // the shell switches to Simulate and asks the panel for the step, wherever it is.
    const pasoEnPantalla = soloHija || (ventanaEscenario === null && modo === 'simular');
    const paso = pasoEnPantalla ? undefined : ATAJOS.find((x) => 'panel' in x && coincide(x, e, MAC));
    if (paso !== undefined && !bloqueado() && !(e.target as Element | null)?.closest?.(CAMPO)) {
      e.preventDefault();
      e.stopPropagation();
      elegirModo('simular');
      const pedido = paso.id.slice('paso:'.length) as PasoId;
      setPasoPedido(pedido);
      // C6 (QA of #605): the focus lands on that step's tab in the sub-bar, like Alt+n docked — once
      // the bar is drawn and the step selected (the slot mounts a render or two after the mode).
      let intentos = 0;
      const luego = (f: () => void): void => { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(f); else setTimeout(f, 16); };
      const enfocar = (): void => {
        const tab = document.getElementById(`sim-paso-${pedido}`);
        if (tab?.getAttribute('aria-selected') === 'true') { tab.focus(); return; }
        if ((intentos += 1) < 20) luego(enfocar);
      };
      luego(enfocar);
      return;
    }
    const a = ATAJOS.find((x) => !('lienzo' in x) && (!soloHija || 'hija' in x) && coincide(x, e, MAC));
    if (a === undefined || (DESKTOP && 'menu' in a) || bloqueado()) return;
    // On the web Ctrl+1…6 (and ⌘1…⌘6 in Firefox) switch browser tabs: the modes are the tabs'
    // and ⌘K's there, the keys belong to the desktop app only.
    if (!DESKTOP && a.grupo === 'modos') return;
    const conMod = a.tecla.startsWith('Mod+');
    if (!conMod && (e.target as Element | null)?.closest?.(CAMPO)) return;
    if ('ambito' in a && (enVuelo.current === null || menuAbierto())) return;
    // Space is the tokens' key in Results only, and a focused control's own key everywhere: a
    // button, a tab, a summary or a link presses on Space, so it is left to it (design 05).
    if (a.id === 'reproducir' && (modo !== 'resultados' || comparando || replay === null || !verTokens
      || (e.target as Element | null)?.closest?.('button, summary, a, [role="tab"], [role="slider"], input, select, textarea, [contenteditable]'))) return;
    // Comparing hides the canvas behind the maps: its keys go back to the browser (page zoom, WCAG 1.4.4).
    if (a.grupo === 'lienzo' && comparando) return;
    // Aligning is a Model action (#453): elsewhere ⌥⇧ + letter stays out of the app's own
    // handling, but it must still be kept from bpmn-js-token-simulation's canvas listener (#492:
    // Alt+Shift+T toggled the token simulation in Simulate/Validate paths) — same hiding as below.
    // ⌘J / Ctrl+J only acts in Results (the results table); elsewhere it stays the browser's (Downloads).
    if (a.id === 'dock' && (modo !== 'resultados' || comparando)) return;
    if (a.id in ALINEACIONES && modo !== 'modelar') {
      if (conMod || e.altKey) e.stopPropagation();
      return;
    }
    e.preventDefault();
    // #791: a key the app would act on the hidden BPMN canvas with: a notice instead.
    if (bloqueadaPorMapa({ atajo: a.id })) { e.stopPropagation(); return; }
    // Only the ⌘ and ⌥ keys are hidden from the target (bpmn-js zooms on ⌘ ones, and the token
    // simulation toggles on a T with any modifier, locking the canvas: #453); Esc, F2 and F6 still
    // reach whatever else listens.
    if (conMod || e.altKey) e.stopPropagation();
    // A held key is swallowed, not repeated (QA of #436, M1): one save / run / toggle per press,
    // and the browser never gets the repeats (⌘S «Save page as», ⇧⌘B bookmarks bar). Zoom repeats.
    if (e.repeat && a.id !== 'zoomMas' && a.id !== 'zoomMenos') return;
    atajosRef.current[a.id as AtajoPropio]();
  };
  /**
   * The detached scenario window (design 2c) forwards only the `hija` entries (QA of #391): Open
   * would click the file input of the MAIN document with the popup's user activation, the browser
   * refuses the chooser without ever settling it and the app stays busy until reload; Settings
   * would open modal behind the window the user is looking at.
   */
  const teclasHija = (e: KeyboardEvent): void => {
    desdeHija.current = true;
    try { despachar(e, true); } finally { desdeHija.current = false; }
  };
  const despacharRef = useRef(despachar);
  despacharRef.current = despachar;
  useEffect(() => {
    const oyente = (e: KeyboardEvent): void => despacharRef.current(e);
    window.addEventListener('keydown', oyente, true);
    return () => window.removeEventListener('keydown', oyente, true);
  }, []);

  /** The compact palette keeps its own `localStorage` key, as before #406 (web and desktop). */
  function guardarCompacta(activa: boolean): void {
    try { localStorage.setItem(storageKey('paleta'), activa ? 'compacta' : 'normal'); } catch { /* private mode: nothing persists, nothing breaks */ }
  }
  function cambiarCompacta(): void {
    guardarCompacta(!compacta);
    setCompacta(!compacta);
  }

  /**
   * The full Results view (its four sections, charts and CSV/XLSX), written once: the «Full
   * results» tab of the results table, or the detached Results window (#395) with the summary.
   */
  const vistaResultados = corrida !== null && ir !== null
    ? <ResultsView ir={ir} scenario={corrida.scenario} result={corrida.result}
        roles={rolesDelProceso}
        log={corridaActual === undefined ? undefined : logs.current.get(corridaActual.id)} />
    : <p>{S.app.sinResultados} {runs.length > 0 && S.app.sinCorridaActual}</p>;

  const nombreActivo = etiquetaEscenario(escenarioId, escenarios);
  const tarjetaResultados = sim.tipo === 'simulando' ? null
    : sim.tipo === 'error' ? (
      <Tarjeta tono="error" kicker={S.c5.resultados.errorKicker} titulo={S.c5.resultados.errorTitulo(Math.max(1, validacion.errores))} texto={sim.mensaje.split('\n')[0]}>
        {validacion.primero !== null && (
          <button type="button" className="boton" onClick={() => { const id = validacion.primero!; elegirModo('simular'); modelador?.seleccionar?.(id); }}>{S.c5.resultados.irAlPrimero}</button>
        )}
        {botonHuerfanasTarjeta}
        <button type="button" className="boton primario" disabled={modelador === null} onClick={() => void simular()}>{S.c5.resultados.reintentar}</button>
      </Tarjeta>
    ) : corrida === null ? (
      <Tarjeta tono="acento" lila kicker={S.c5.resultados.vacioKicker} titulo={S.c5.resultados.vacioTitulo(nombreActivo)} texto={S.c5.resultados.vacioTexto}>
        <button type="button" className="boton primario" disabled={modelador === null} onClick={() => void simular()}>{S.c5.resultados.simularAhora}</button>
      </Tarjeta>
    ) : null;

  /** Compare (design 06): cards while a side is missing, the comparison once both have a run. */
  const vistaComparar = ((): React.ReactNode => {
    if (comparacion === null) return null;
    const runDe = (id: string): StoredRun | undefined => latest.find((r) => r.scenarioName === id);
    const nombreRef = etiquetaEscenario(comparacion.ref, escenarios);
    const nombreOtro = etiquetaEscenario(comparacion.otro, escenarios);
    const cerrar = (
      <button type="button" className="boton" onClick={() => setComparacion(null)}>{`${S.c5.comparar.cerrar} ✕`}</button>
    );
    if (!(comparacion.ref in escenarios) || !(comparacion.otro in escenarios)) {
      return (
        <Tarjeta tono="acento" kicker={S.c5.comparar.vacioKicker} titulo={S.c5.comparar.vacioTitulo} texto={S.c5.comparar.vacioTexto}>
          <button type="button" className="boton primario" onClick={() => { setComparacion(null); duplicarActivo(); }}>{S.c5.comparar.duplicarComo(nombreActivo)}</button>
          {cerrar}
        </Tarjeta>
      );
    }
    if (fallaComparar !== null) {
      const nombre = etiquetaEscenario(fallaComparar.id, escenarios);
      return (
        <Tarjeta tono="error" kicker={S.c5.comparar.errorKicker} titulo={S.c5.comparar.errorTitulo(nombre)} texto={fallaComparar.mensaje.split('\n')[0]}>
          <button type="button" className="boton primario" onClick={() => { const id = fallaComparar.id; setComparacion(null); setFallaComparar(null); elegirEscenario(id); elegirModo('simular'); }}>{S.c5.comparar.corregir}</button>
          <MenuComparar opciones={opcionesComparar} onElegir={compararCon} etiqueta={S.c5.comparar.elegirOtro} />
          {cerrar}
        </Tarjeta>
      );
    }
    const a = runDe(comparacion.ref);
    const b = runDe(comparacion.otro);
    if (a === undefined || b === undefined || ir === null) {
      const faltaId = a === undefined ? comparacion.ref : comparacion.otro;
      const falta = etiquetaEscenario(faltaId, escenarios);
      // Cancelled (QA of #603): the card says so and offers Retry, instead of «Simulating…» forever.
      if (pausaComparar === faltaId && sim.tipo !== 'simulando') {
        return (
          <Tarjeta tono="acento" kicker={S.c5.comparar.canceladaKicker} titulo={S.c5.comparar.cancelada(falta)} texto={S.c5.comparar.canceladaTexto}>
            <button type="button" className="boton primario" onClick={() => setPausaComparar(null)}>{S.c5.resultados.reintentar}</button>
            {cerrar}
          </Tarjeta>
        );
      }
      return (
        <Tarjeta tono="acento" kicker={S.c5.comparar.simulandoKicker} titulo={S.c5.comparar.simulando(falta)} texto={S.c5.comparar.simulandoTexto}>
          {sim.tipo === 'simulando' && sim.progreso !== null && (
            <div className="progreso-pista c5-progreso"><div style={{ width: `${Math.round(sim.progreso.fraction * 100)}%` }} /></div>
          )}
          {sim.tipo === 'simulando' && <button type="button" className="boton" onClick={cancelarCorrida}>{S.app.cancelar}</button>}
          {cerrar}
        </Tarjeta>
      );
    }
    const lado = (r: StoredRun): { result: StoredRun['result']; scenario: ResolvedScenario; originalIds: Readonly<Record<string, string>> } =>
      ({ result: r.result, scenario: r.inputs.scenario as unknown as ResolvedScenario, originalIds: ir.source.originalIds });
    // The full comparison of before (CompareView): the reference first, then the other side, then
    // every other scenario with a current run (its chips hide them), as the Compare mode did.
    const todos = [a, b, ...latest.filter((r) => r !== a && r !== b)];
    return (
      <VistaComparar
        referencia={lado(a)}
        otro={lado(b)}
        nombreRef={nombreRef}
        nombreOtro={nombreOtro}
        metas={[a, b].map((r) => runMetaFrom(etiquetaEscenario(r.scenarioName, escenarios), r.inputs.scenario as unknown as ResolvedScenario, r.result))}
        mapas={{ xml: b.inputs.xml ?? null, tareas: tareasIr, tema: `${temaId}|${tema?.tokens?.['diagram.fill'] ?? ''}` }}
        opciones={opcionesComparar}
        onElegir={compararCon}
        onIntercambiar={() => setComparacion({ ref: comparacion.otro, otro: comparacion.ref })}
        onCerrar={() => setComparacion(null)}
        detalle={<DetalleComparar ir={ir} runs={todos} escenarios={escenarios} locale={locale} />}
      />
    );
  })();
  /**
   * The scenario panel, written once: it is drawn docked in the aside or inside the detached window
   * (design 2c), never both. ponytail: moving it between the two remounts it, so the step it was
   * on goes back to the first one (an «Edit in …» ask is consumed once, #396); lift `paso` to the
   * shell if anybody minds.
   */
  const panelEscenario = (
    <ScenarioPanel
      rolesDePool={suelto ? undefined : { porPool: rolesDelProceso, abrirCatalogo: () => { abrirCatalogo(); } }}
      enVentana={ventanaEscenario !== null}
      archivo={escenarioId}
      escenarios={escenarios}
      onCambio={cambiarEscenario}
      onGuardar={() => { void guardar(); }}
      onDuplicar={(copia, escenario) => { origenDuplicado.current.set(copia, escenarioId); anadirEscenario(copia, escenario); }}
      ir={ir}
      otrosProcesos={otrosProcesos}
      problemasExtra={problemasModelo}
      nombresExtra={nombresModelo}
      seleccion={seleccion}
      avanzado={avanzado}
      pasoPedido={pasoPedido}
      onPasoAtendido={() => { setPasoPedido(null); }}
      onSimular={() => { void simular(); }}
      sinSimular={bpmnEnLienzo ? null : S.mapas.sinSimular}
      onConteoProblemas={setConteoPanel}
      irAlProblema={irAlProblema}
      onProblemaAtendido={() => { setIrAlProblema(null); }}
      onPasoVisible={setPasoVisible}
      barraPasos={modo === 'simular' ? ranuraPasos : null}
      pasoInicial={pasoVisible}
      cuerpoOculto={ventanaEscenario === null && pestana !== 'simulacion'}
      onElegirPaso={() => { if (modo === 'simular') setPestana('simulacion'); }}
      onSeleccionar={(id) => { setSeleccion(id); if (id !== null) modelador?.seleccionar?.(id); else modelador?.servicios.selection.select([]); }}
    />
  );

  /** Light or dark native controls (design 2d); the detached window copies it like the theme. */
  const esquema = temaClaro(tema) ? 'claro' : 'oscuro';
  const rotuloArchivo = procesos.length > 1 ? procesos[activo]?.name ?? archivo : archivo;

  return (
    <div
      className={['app', ...(hayIzquierda && !visible.izquierda ? ['sin-izquierda'] : []), ...(visible.derecha ? [] : ['sin-panel']),
        ...(visible.diagramas ? [] : ['sin-diagramas']), ...(visible.estado ? [] : ['sin-estado']),
        ...(modo === 'resultados' && !visible.dock ? ['sin-dock'] : []), `modo-${modo}`, ...(comparando ? ['comparando'] : [])].join(' ')}
      data-densidad={densidad}
      data-theme={decoratedTheme}
      data-esquema={esquema}
      style={{ '--panel-ancho': `${panelAncho}px`, '--paleta-ancho': `${paletaAncho}px`, '--dock-alto': `${altoDock}px` } as React.CSSProperties}
    >
      {pendingAction !== null && <dialog ref={replaceDialog} className="confirmar-reemplazo" aria-labelledby="reemplazo-titulo" onCancel={(event) => { event.preventDefault(); if (!ioBusy) setPendingAction(null); }}>
        <h2 id="reemplazo-titulo">{S.app.reemplazoTitulo}</h2>
        <p>{S.app.reemplazoTexto(projectName)}</p>
        {ioError && <p role="alert">{ioError}</p>}
        <div className="acciones">
          <button className="boton primario" disabled={ioBusy} onClick={() => void (async () => {
            const next = pendingAction;
            if (await guardar()) { setPendingAction(null); await projectAction(next, true); }
          })()}>{S.app.guardarYContinuar}</button>
          <button className="boton" disabled={ioBusy} onClick={() => { const next = pendingAction; setPendingAction(null); void projectAction(next, true); }}>{S.app.descartar}</button>
          <button className="boton" disabled={ioBusy} onClick={() => setPendingAction(null)}>{S.app.cancelar}</button>
        </div>
      </dialog>}
      {/* #472: shown once, the first time the theme follows the system on its own. Esc = Keep.
          It opens unasked, so every answer `close()`s it before unmounting: that is what makes the
          browser give the focus back to whatever had it. */}
      {avisoSistema !== null && <dialog ref={avisoDialog} className="aviso-sistema" aria-labelledby="aviso-sistema-titulo" aria-describedby="aviso-sistema-texto" onCancel={(event) => { event.preventDefault(); avisoDialog.current?.close(); setAvisoSistema(null); }}>
        <h2 id="aviso-sistema-titulo">{S.apariencia.avisoTitulo}</h2>
        <p id="aviso-sistema-texto">{S.apariencia.avisoTexto(temaDe(temaId, temas)?.tema.name ?? S.app.temas[temaId as TemaId] ?? temaId, avisoSistema.oscuro)}</p>
        <div className="acciones">
          <button className="boton primario" type="button" onClick={() => { avisoDialog.current?.close(); setAvisoSistema(null); }}>{S.apariencia.mantener}</button>
          <button className="boton" type="button" onClick={() => { const { anterior } = avisoSistema; avisoDialog.current?.close(); setAvisoSistema(null); cambiarSeguir(false, anterior); }}>{S.apariencia.apagar}</button>
        </div>
      </dialog>}
      {confirmarPerdida !== null && <dialog ref={exportDialog} className="confirmar-perdida" aria-labelledby="perdida-titulo" onCancel={(event) => { event.preventDefault(); responderPerdida(false); }}>
        <h2 id="perdida-titulo">{S.app.perdidaTitulo(perdidasAlExportar.length)}</h2>
        <p>{S.app.perdidaTexto(confirmarPerdida === 'guardar')}</p>
        <ul>{perdidasAlExportar.map((perdida) => <li key={perdida}>{perdida}</li>)}</ul>
        <div className="acciones">
          <button className="boton primario" type="button" onClick={() => responderPerdida(true)}>{S.app.perdidaConfirmar(S.app.perdidaVerbo[confirmarPerdida])}</button>
          <button className="boton" type="button" onClick={() => responderPerdida(false)}>{S.app.cancelar}</button>
        </div>
      </dialog>}
      {preguntaMejora !== null && <dialog ref={mejoraDialog} className="confirmar-mejora" aria-labelledby="mejora-titulo" aria-describedby="mejora-texto" onCancel={(event) => { event.preventDefault(); responderMejora(false); }}>
        <h2 id="mejora-titulo">{preguntaMejora.quality ? S.calidad.host.upgradeTitle : preguntaMejora.mapa ? S.mapas.mejoraTitulo : S.catalogo.mejoraTitulo}</h2>
        <p id="mejora-texto">{(preguntaMejora.quality ? S.calidad.host.upgradeText : preguntaMejora.mapa ? S.mapas.mejoraTexto : S.catalogo.mejoraTexto)(preguntaMejora.appVersion)}</p>
        {/* #1302: a switch of quality records asks this one, and its buttons can open under the
            pointer: the second click of a double click, or a key held down, answers nothing. */}
        <div className="acciones" {...(preguntaMejora.quality ? {
          onClickCapture: (event: React.MouseEvent) => { if (event.detail > 1) event.stopPropagation(); },
          onKeyDownCapture: sinAutorepeticion,
        } : {})}>
          <button className="boton primario" type="button" onClick={() => responderMejora(true)}>{S.catalogo.mejoraConfirmar}</button>
          <button className="boton" type="button" onClick={() => responderMejora(false)}>{S.app.cancelar}</button>
        </div>
      </dialog>}
      {faltantes !== null && <dialog ref={faltantesDialog} className="confirmar-faltantes" aria-labelledby="faltantes-titulo" aria-describedby="faltantes-texto" onCancel={(event) => { event.preventDefault(); responderFaltantes(false); }}>
        <h2 id="faltantes-titulo">{S.app.faltantesTitulo}</h2>
        <div id="faltantes-texto">
          {faltantes.entries.length > 0 && <p>{S.app.faltantesTexto(faltantes.entries.slice(0, 10).join(', ')
            + (faltantes.entries.length > 10 ? ` ${S.app.faltantesMas(faltantes.entries.length - 10)}` : ''))}</p>}
          {faltantes.objects > 0 && <p>{S.app.faltantesObjetos(faltantes.objects)}</p>}
        </div>
        <div className="acciones">
          <button className="boton primario" type="button" onClick={() => responderFaltantes(true)}>{S.app.faltantesConfirmar}</button>
          <button ref={faltantesCancelar} className="boton" type="button" onClick={() => responderFaltantes(false)}>{S.app.cancelar}</button>
        </div>
      </dialog>}
      {catalogoAbierto && catalogoPanel !== undefined && <CatalogPanel
        catalogo={{
          ...catalogoPanel,
          crear: (tipo, nombre, campos) => cambiarCatalogo((doc) => createCatalogObject(doc, { ...campos, type: tipo, name: nombre }), true),
          // #675: from the panel an adopt may rewrite references in every process.
          adoptar: async (tipo, id) => (await cambiarCatalogoEnProcesos(async (doc) => ({ result: await adoptReference(doc, { type: tipo, ref: id }) })))?.result.object ?? null,
        }}
        eliminar={async (objeto: CatalogObject, como?: DeleteChoice, visto?: DeleteStatement) => {
          const intento = await cambiarCatalogoEnProcesos(async (doc) => {
            const ahora = objeto.type === 'kpi' ? await adapter?.measurementFile?.(doc.id, objeto.id) ?? null : null;
            const hecho = await attemptDelete(doc, objeto, como, visto, ahora);
            return hecho.state === 'deleted' ? { result: hecho.result } : { refused: hecho };
          });
          return intento === null ? null : 'refused' in intento ? intento.refused : 'deleted';
        }}
        adopcion={adopcionPedida}
        objeto={objetoPedido}
        versiones={{ current: versiones.current, read: versiones.read, any: () => anyVersion({ ...extras, problems: projectProblems }), opening: () => aperturaActual.current }}
        indice={indiceCatalogo}
        procesos={procesosDelCatalogo}
        documento={documentoDePools}
        // #792: a new pool link is checked against the processes, which the catalog document leaves out.
        actualizar={async (objeto, campos, enUso) => {
          // #773: a scale in use (RM-03 § 6.2) is worded by the panel, which names the risks.
          let riesgos: readonly string[] | undefined;
          const escrito = await cambiarCatalogo((doc) => {
            try {
              return updateCatalogObject(campos['poolLinks'] === undefined ? doc : { ...documentoDePools!, ...extrasDe(doc) }, { ...campos, id: objeto.id, type: objeto.type, baseRevision: objeto.revision });
            } catch (e) {
              if (e instanceof CatalogError && e.problem.reason === 'scale-in-use') riesgos = e.problem.risks;
              throw e;
            }
          }, true);
          if (riesgos !== undefined && enUso !== undefined) { setErrorCatalogo(null); enUso(riesgos); }
          return escrito;
        }}
        // #813: the scale a first assessment creates has its labels in the UI language of that moment.
        evaluar={(riesgo, peticion) => cambiarCatalogo((doc) => evaluarRiesgo(doc, riesgo, peticion, S, locale), true)}
        puedeDeshacer={deshacerCatalogo !== null}
        onDeshacer={() => void deshacerCambioCatalogo()}
        onIr={(uso, proceso) => soltarVistas(() => void irAUso(uso, proceso))}
        onMapa={(uso) => soltarVistas(() => abrirMapaEnNodo(uso.map, uso.node, true))}
        onFicha={fichaDesdeCatalogo}
        onImpacto={({ type, id }) => setImpacto({ type, id })}
        salir={salidaPanel}
        onValoresKpi={(kpi) => setKpiVisto({ kpi, lugar: null })}
        error={errorCatalogo}
        onCerrar={() => { setCatalogoAbierto(false); setFichaTapada(false); setResumenTapado(false); }}
      />}
      {raciAbierto && <RaciView
        leer={leerParaRaci}
        mostrarIds={avanzado}
        onExportar={(tipo, datos) => void exportarRaci(tipo, datos)}
        onInforme={(tipo, datos, rol) => void exportarInformeRol(tipo, datos, rol)}
        onIr={(destino) => void irAUso(destino)}
        onCerrar={() => setRaciAbierto(false)}
      />}
      {fichaAbierta && <ProcessCard
        leer={leerParaRaci}
        revision={revisionDeKpis}
        apertura={apertura}
        onKpi={(kpi, lugar) => setKpiVisto({ kpi, lugar })}
        mostrarIds={avanzado}
        onExportar={(datos, proceso) => exportarRaci('xlsx', datos, `${S.fichaProceso.archivo} ${proceso}`)}
        inicial={fichaDeProceso}
        onIr={(destino) => {
          // Over the quality records, the card leads away from them too.
          if (calidadAbierta || registrosDeFicha.length > 0) { irDesdeFichaObjeto(destino); return; }
          setResumenAbierto(false); setImpacto(null); void irDesdeFicha(destino);
        }}
        onImpacto={(slug) => setImpacto(impactoDeProceso(slug))}
        onFicha={setFichaObjeto}
        onSipoc={(slug) => setSipocDe({ inicial: slug })}
        quality={tarjetasCalidad}
        onCerrar={() => setFichaAbierta(false)}
      />}
      {versionesEn === apertura && <Fragment key={apertura}>
        <VersionsWindow host={versiones} onView={setVersionVista} onCompare={(version) => setVersionesComparadas({ en: apertura, version })} onRecover={setVersionRecuperada} onDelete={setVersionBorrada} onClose={() => setVersionesEn(null)} />
        {versionVista !== null && <VersionWindow host={versiones} version={versionVista} onExport={exportarDeVersion} onCompare={(version) => setVersionesComparadas({ en: apertura, version })} onRecover={setVersionRecuperada} onDelete={setVersionBorrada} onClose={() => setVersionVista(null)} />}
        {versionRecuperada !== null && <RecoverWindow host={versiones} version={versionRecuperada} onClose={() => setVersionRecuperada(null)} />}
        {versionBorrada !== null && <DeleteWindow host={versiones} version={versionBorrada} onClose={() => setVersionBorrada(null)} />}
      </Fragment>}
      {versionesComparadas?.en === apertura && <CompareVersionsWindow key={`comparar:${apertura}`} host={versiones} before={versionesComparadas.version} after={null} session={resultadosDeVersiones} onClose={() => setVersionesComparadas(null)} />}
      {sipocDe !== null && <SipocView
        leer={leerParaRaci}
        revision={revisionDeKpis}
        apertura={apertura}
        mostrarIds={avanzado}
        inicial={sipocDe.inicial}
        onExportar={async (tipo, datos, proceso) => {
          let cancelado = false;
          const fallo = await exportarRaci(tipo, datos, `${S.sipoc.titulo} ${proceso}`, () => { cancelado = true; });
          return cancelado ? false : fallo;
        }}
        onIr={irDesdeFichaObjeto}
        onFicha={setFichaObjeto}
        onPanelProceso={irAPanelDeProceso}
        onCerrar={() => setSipocDe(null)}
      />}
      {resumenAbierto && <RepositorySummary
        leer={leerParaRaci}
        revision={revisionDelRepositorio}
        mostrarIds={avanzado}
        tapada={resumenTapado || fichaAbierta || fichaObjeto !== null}
        onExportar={(datos) => exportarRaci('xlsx', datos, S.resumenRepositorio.archivo)}
        onIr={irDesdeFichaObjeto}
        onMapa={(mapa, nodo) => soltarVistas(() => abrirMapaEnNodo(mapa, nodo, true))}
        onFicha={setFichaObjeto}
        onProceso={(slug) => { setFichaDeProceso(slug); setFichaAbierta(true); }}
        onCatalogo={(objeto) => {
          if (!abrirCatalogo()) return false;
          setObjetoPedido(catalogKey(objeto));
          setResumenTapado(true);
          return true;
        }}
        onCerrar={() => { setResumenAbierto(false); setResumenTapado(false); }}
      />}
      {impacto !== null && <ImpactView
        leer={leerParaRaci}
        revision={revisionDelRepositorio}
        apertura={apertura}
        sujeto={impacto}
        mostrarIds={avanzado}
        onExportar={async (tipo, datos, nombre) => {
          let cancelado = false;
          const fallo = await exportarRaci(tipo, datos, `${S.impacto.titulo} ${nombre}`, () => { cancelado = true; });
          return cancelado ? false : fallo;
        }}
        onIr={(destino) => void seguirDesdeImpacto(() => void irDesdeFicha(destino))}
        onMapa={(mapa, nodo) => void seguirDesdeImpacto(() => abrirMapaEnNodo(mapa, nodo, true))}
        onFicha={(objeto, encima) => { if (encima) setFichaObjeto(objeto); else void seguirDesdeImpacto(() => setFichaObjeto(objeto), false); }}
        onFichaProceso={(slug, encima) => { if (encima) fichaDeProcesoDesdeImpacto(slug); else void seguirDesdeImpacto(() => fichaDeProcesoDesdeImpacto(slug), false); }}
        // Set here: `abrirCatalogo` refuses while a dialog is open.
        onCatalogo={(objeto) => void seguirDesdeImpacto(() => {
          setErrorCatalogo(null);
          setAdopcionPedida(null);
          setObjetoPedido(catalogKey(objeto));
          setCatalogoAbierto(true);
        }, false)}
        onCerrar={() => setImpacto(null)}
      />}
      {fichaObjeto !== null && <ObjectCard
        leer={leerParaRaci}
        revision={revisionDelRepositorio}
        pedido={fichaObjeto}
        mostrarIds={avanzado}
        tapada={fichaTapada}
        onImpacto={setImpacto}
        onExportar={(datos, nombre) => exportarRaci('xlsx', datos, `${S.fichaObjeto.archivo} ${nombre}`)}
        onIr={irDesdeFichaObjeto}
        onMapa={(mapa, nodo) => soltarVistas(() => abrirMapaEnNodo(mapa, nodo, true))}
        onCatalogo={catalogoDesdeFicha}
        quality={tarjetasCalidad}
        onCerrar={() => { setFichaObjeto(null); setFichaTapada(false); }}
      />}
      {registroAbierto && <RiskRegister
        leer={leerParaRaci}
        mostrarIds={avanzado}
        onExportar={(tipo, datos) => void exportarRaci(tipo, datos, S.registroRiesgos.archivo)}
        onIr={(destino, delProceso) => void irAUsoDeRiesgo(destino, delProceso)}
        // The register has closed by then: the panel opens on the risk, as from a table row (#824).
        onAbrirRiesgo={(id) => { if (abrirCatalogo()) setObjetoPedido(catalogKey({ type: 'risk', id })); }}
        onCerrar={() => setRegistroAbierto(false)}
      />}
      {calidadAbierta && <QualityRecordsWindow key={`${apertura}:${filtroCalidad.vez}`} host={qualityHost} salir={salidaCalidad} mostrar={mostrarCalidad} loose={suelto} initialFilter={filtroCalidad.filtros} onGoTo={irACalidad}
        tools={<ExportWorkbook host={qualityHost} onFile={async (datos, nombre) => (await guardarArchivo(nombre, { tipo: 'xlsx', datos })) !== null || window.lila === undefined} />}
        onOpenVersion={(target) => { if (!('object' in target) && target.version !== undefined) setVersionDeCalidad({ id: target.version.id, apertura }); }}
        onClose={() => {
          setVersionDeCalidad(null);
          setCalidadAbierta(false);
          // #1307: opened from a card, what had the focus went with it: the canvas takes it.
          if (document.activeElement === document.body) modelador?.enfocar?.();
        }} />}
      {/* #1307: beside the cards, not inside one, and keyed by the opening: nothing typed reaches another project. */}
      {registrosDeFicha.filter((r) => r.apertura === apertura).map((r) => <QualityRecordWindow
        key={`${r.apertura}:${r.n}`} host={qualityHost} record={r.record}
        salir={(guarda) => { if (guarda === null) return undefined; salidasDeFicha.current.set(r.n, guarda); return () => { salidasDeFicha.current.delete(r.n); }; }}
        mostrar={(muestra) => { if (muestra === null) return undefined; muestrasDeFicha.current.set(r.n, muestra); return () => { muestrasDeFicha.current.delete(r.n); }; }}
        // Before going to the canvas, every view under the window goes too.
        onGoTo={(target) => { if ('object' in target) irACalidad(target); else soltarVistas(() => irACalidad(target)); }}
        onOpenVersion={(target) => { if (!('object' in target) && target.version !== undefined) setVersionDeCalidad({ id: target.version.id, apertura }); }}
        onClose={() => {
          setRegistrosDeFicha((all) => all.filter((o) => o.n !== r.n));
          // What had the focus before it may have left (its card, through «Open in the list»): the canvas takes it.
          const foco = document.activeElement;
          if (foco === null || foco === document.body || foco.closest('dialog:not([open])') !== null) modelador?.enfocar?.();
        }}
      />)}
      {(calidadAbierta || registrosDeFicha.length > 0) && versionDeCalidad?.apertura === apertura && <VersionWindow host={versiones} version={versionDeCalidad.id} onExport={exportarDeVersion} onClose={() => setVersionDeCalidad(null)} />}
      {copia !== null && copia.apertura === apertura && <CopyWithoutRecords
        // The document as a save would write it: the maps the canvas edited with their new revision (#794).
        host={{ ...qualityHost, current: async () => mapasAlGuardar(await qualityHost.current()) }}
        kept={(doc) => adapter?.keptForCopy?.(doc) ?? conservadasDe(doc.id) ?? null}
        missing={copia.faltan}
        onSave={(bytes, nombre) => descargar(new Blob([bytes], { type: 'application/vnd.lila-modeler+zip' }), nombre)}
        onClose={() => setCopia(null)}
      />}
      {kpisAbierto && <KpiBoard
        leer={leerParaRaci}
        revision={revisionDeKpis}
        apertura={apertura}
        mostrarIds={avanzado}
        onIr={(destino, delProceso) => void irAUsoDeRiesgo(destino, delProceso)}
        onAbrirKpi={(kpi, lugar) => setKpiVisto({ kpi, lugar })}
        onBorrar={borrarMedicionesSinKpi}
        onImportar={() => setImportandoKpis(true)}
        onExportar={(tipo, datos) => exportarRaci(tipo, datos, S.tableroKpi.archivo)}
        onCerrar={() => setKpisAbierto(false)}
      />}
      {kpisAbierto && importandoKpis && <KpiImport
        documento={documentoDeMediciones}
        leer={leerParaRaci}
        revision={revisionDeKpis}
        apertura={apertura}
        mostrarIds={avanzado}
        onAplicar={(visto) => escribirMediciones(null, (doc) => attemptImport(doc, aperturaActual.current, visto))}
        onCerrar={() => setImportandoKpis(false)}
      />}
      {kpiVisto !== null && <KpiDetail
        leer={leerParaRaci}
        revision={revisionDeKpis}
        apertura={apertura}
        kpi={kpiVisto.kpi}
        lugar={kpiVisto.lugar}
        mostrarIds={avanzado}
        // Only from the board: under it the panel is already open. The board goes too.
        onCatalogo={kpisAbierto ? (id) => {
          setKpiVisto(null);
          setKpisAbierto(false);
          devolverFoco(previoKpis.current);
          if (abrirCatalogo()) setObjetoPedido(catalogKey({ type: 'kpi', id }));
        } : undefined}
        onRecord={(visto) => escribirMediciones(visto.kpi, (doc) => attemptRecord(doc, aperturaActual.current, visto))}
        onDelete={(visto) => escribirMediciones(visto.kpi, (doc) => attemptDeleteValues(doc, aperturaActual.current, visto))}
        onRelabel={(visto) => escribirMediciones(visto.kpi, (doc) => attemptRelabel(doc, aperturaActual.current, visto))}
        onCerrar={() => setKpiVisto(null)}
      />}
      {mapaAbierto && <RiskHeatmap
        catalogo={extras.catalog ?? []}
        mostrarIds={avanzado}
        onExportar={(tipo, datos) => void exportarRaci(tipo, datos, S.mapaRiesgos.archivo)}
        // As the register: the dialog has closed by then.
        onAbrirRiesgo={(id) => { if (abrirCatalogo()) setObjetoPedido(catalogKey({ type: 'risk', id })); }}
        onAbrirCatalogo={abrirCatalogo}
        onCerrar={() => setMapaAbierto(false)}
      />}
      {matrizAbierta && <RiskControlMatrix
        leer={leerParaRaci}
        mostrarIds={avanzado}
        onExportar={(tipo, datos) => void exportarRaci(tipo, datos, S.matrizRiesgos.archivo)}
        onIr={(destino, delProceso) => void irAUsoDeRiesgo(destino, delProceso)}
        onAbrirObjeto={(objeto) => { if (abrirCatalogo()) setObjetoPedido(catalogKey(objeto)); }}
        onCerrar={() => setMatrizAbierta(false)}
      />}
      {tablasAbierto && <TablesView
        leer={leerParaRaci}
        mostrarIds={avanzado}
        onExportar={(tipo, datos, tabla) => void exportarRaci(tipo, datos, tabla)}
        // The view has closed by then: the panel opens on the object, as a picker's adoption does.
        onAbrirObjeto={({ type, id }) => { if (abrirCatalogo()) setObjetoPedido(`${type}/${id}`); }}
        onIr={(destino) => void irAUso(destino)}
        onLeerComoTexto={abrirTexto}
        // #825: planned against what the view read; refused when the catalog changed since.
        onImportar={async (planeado, filas) => (catalogToken(planeado) !== catalogToken(extrasDelRepositorio.current) ? 'cambiado'
          // #881: a role's new pool link is checked against the processes, which the catalog document leaves out (as #792's panel).
          : cambiarCatalogo((doc) => applyCatalogBatch(documentoDePools === undefined ? doc : { ...documentoDePools, ...extrasDe(doc) }, filas)))}
        catalogo={extras.catalog}
        onEditarCatalogo={editarCeldaCatalogo}
        puedeDeshacerCatalogo={deshacerCatalogo !== null}
        onDeshacerCatalogo={deshacerCambioCatalogo}
        // #810: the Elements cells of the canvas process are one canvas command each; ⌘Z there is the canvas's.
        lienzo={modelador === null ? undefined : {
          revision,
          carga,
          ocupado: ioBusy,
          // #1043: never an element of what was loaded after this render.
          elemento: (id) => (carga === cargaRef.current ? modelador.elemento?.(id) : undefined),
          escritor: () => { try { return modelador.servicios; } catch { return null; } },
          // `alCambiarModelo` runs inside the command (`commandStack.changed`): a step was taken when the revision moved.
          deshacer: () => { const antes = revisionRef.current; modelador.deshacer?.(); return revisionRef.current !== antes; },
          rehacer: () => { const antes = revisionRef.current; modelador.rehacer?.(); return revisionRef.current !== antes; },
        }}
        onCerrar={() => setTablasAbierto(false)}
      />}
      {textoAbierto && <TextualView leer={leerParaRaci} onIr={(destino) => void irAUso(destino)} onCerrar={() => setTextoAbierto(false)} />}
      {organigramaAbierto && <OrgChart
        catalogo={extras.catalog ?? []}
        // The chart has closed by then: the panel opens on the object, as from a table row (#824).
        onAbrir={(objeto) => { if (abrirCatalogo()) setObjetoPedido(catalogKey(objeto)); }}
        onCerrar={() => setOrganigramaAbierto(false)}
      />}
      {arbolAbierto && <ProcessTree
        leer={leerParaRaci}
        onAbrir={abrirProcesoDelArbol}
        onIr={(destino) => void irAUso(destino)}
        onMapa={(uso) => abrirMapaEnNodo(uso.map, uso.node)}
        onCerrar={() => setArbolAbierto(false)}
      />}
      {bienvenida && <Bienvenida
        recientes={recientes}
        temaNombre={tema?.name ?? S.app.temas[temaId as TemaId] ?? temaId}
        densidadTexto={S.app.densidadEstado(S.app.densidadNombre(densidad))}
        // #458, QA of #505 (S2): every action from the welcome screen — including an example —
        // goes through `projectAction`, so it gets the same dirty confirmation, `ioLock` and
        // `respuestaPerdida` guard as «New»/«Open»/a recent project.
        onAccion={(accion) => void projectAction(accion)}
        onAjustes={() => ejecutar('ajustes')}
      />}
      <header className="barra">
        <div className="identidad">
          <img className="logo" src={`${import.meta.env.BASE_URL}branding/lila-transparent.png`} alt="" aria-hidden="true" width="26" height="26" />
          {/* En Electron el nombre del producto ya va en la barra de título del sistema
              (diseño 2d): repetirlo aquí encima del icono sería ruido. */}
          {!DESKTOP && <span className="producto">{S.app.marca}</span>}
          <span className="separador" aria-hidden="true" />
          <div>
            <div className="proyecto">{projectName}</div>
            {/* Several processes share the file name `model.bpmn`: the bar names the process on the canvas (#537). */}
            <div className={dirty ? 'archivo sucio' : 'archivo'} title={`${rotuloArchivo} · ${dirty ? S.app.sinGuardar : S.app.guardado}`}>
              {rotuloArchivo}<span className="archivo-estado"> · {dirty ? S.app.sinGuardar : S.app.guardado}</span>
            </div>
          </div>
        </div>
        <nav className="modos">
          {MODO_IDS.map((m) => (
            <button
              key={m}
              type="button"
              className={m === modo ? 'modo activo' : 'modo'}
              aria-current={m === modo ? 'page' : undefined}
              title={DESKTOP ? `${S.app.modos[m]}${atajo(`modo:${m}`)}` : undefined}
              disabled={!bpmnEnLienzo && m !== 'modelar'}
              onClick={() => elegirModo(m)}
            >
              {S.app.modos[m]}
              {/* Results has a run to show (design 05): a dot, named for screen readers by the title. */}
              {m === 'resultados' && corridaActual !== undefined && <span className="c5-punto" title={S.c5.escenario.simulado} />}
            </button>
          ))}
        </nav>
        {/* In desktop (#411) these same actions also live here, with the same wording as the
            native menu (`apps/desktop/src/menu.ts`, which stays with its accelerators): the owner
            wasn't finding them there alone. The `<details>` is the same element in both modes —no
            library, no React state, keyboard support for free— only its entries change. `Esc`
            closes it by hand —`<details>` doesn't ship that, it's a `<dialog>`/popover feature—
            with the usual `onKeyDown`, which also returns focus to the summary (QA of #432, N2):
            otherwise it lands on an item hidden inside the now-closed `<details>`. A click outside
            closes it via `alternarMenu`'s `pointerdown` on `document` (there was none
            before). */}
        <details className="menu-archivo" onToggle={alternarMenu} onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          const d = e.currentTarget;
          d.open = false;
          d.querySelector<HTMLElement>(':scope > summary')?.focus();
        }}>
          <summary>{S.app.menuArchivo}</summary>
          <div onClick={(e) => {
            // #411: a click on the "Open recent" `<summary>` should only open/close THAT submenu
            // (its own native `<details>` already does that); without this `return`, the click
            // also bubbles up here and closes the whole dropdown before the user gets to see the
            // recents list.
            if ((e.target as HTMLElement).closest('summary') !== null) return;
            (e.currentTarget.parentElement as HTMLDetailsElement).open = false;
          }}>
            {menuArchivo(S, estadoMenu).map((fila, i) => {
              if (fila === '---') return <hr key={`${fila}${i}`} />;
              if (fila === 'recientes') {
                return (
                  <details key={fila} className="menu-archivo-reciente">
                    <summary>{S.app.menuEscritorio.abrirReciente}</summary>
                    <div>
                      {recientesMenu.length === 0
                        ? <button type="button" disabled>{S.app.menuEscritorio.ninguno}</button>
                        : recientesMenu.map((r) => (
                          <button key={r.dir} type="button" title={r.dir} disabled={ioBusy || modelador === null} onClick={() => ejecutar({ openRecent: r.dir })}>
                            {r.name} <small className="mono">{r.dir}</small>
                          </button>
                        ))}
                    </div>
                  </details>
                );
              }
              return (
                <button key={fila.id} type="button" title={fila.atajo === undefined ? fila.titulo : `${fila.titulo}${atajo(fila.atajo)}`}
                  disabled={fila.apagado} onClick={() => COMANDOS[fila.id].hacer(manos)}>{fila.nombre}</button>
              );
            })}
          </div>
        </details>
        {/* The search box is a button that opens the command palette (#410); the artboard fixes
            its place and width. Its zone is the bar's spring: when fewer than 120 px are left the
            box wraps to a second, clipped line instead of shrinking to an empty box (#423). */}
        <div className="zona-buscador">
          <div className="buscador">
            <button type="button" className="buscador-boton" aria-haspopup="dialog" aria-keyshortcuts={MAC ? 'Meta+K' : 'Control+K'}
              aria-label={S.app.buscar} title={`${S.app.buscar}${atajo('paleta')}`} onClick={() => abrirPaleta()}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" /></svg>
              <span className="pista">{S.app.buscarPista}</span>
              <kbd>{etiqueta(atajoPorId('paleta'), MAC)}</kbd>
            </button>
          </div>
        </div>
        <div className="iconos">
          <button type="button" className="boton icono" aria-label={S.app.deshacer} title={S.app.deshacer} disabled={ioBusy || (bpmnEnLienzo ? !modelador?.deshacer : !conLienzoMapa)} onClick={() => (bpmnEnLienzo ? modelador?.deshacer?.() : lienzoMapa.current?.deshacer())}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 7v6h6" /><path d="M21 17a9 9 0 0 0-15.5-6.4L3 13" /></svg>
          </button>
          <button type="button" className="boton icono" aria-label={S.app.rehacer} title={S.app.rehacer} disabled={ioBusy || (bpmnEnLienzo ? !modelador?.rehacer : !conLienzoMapa)} onClick={() => (bpmnEnLienzo ? modelador?.rehacer?.() : lienzoMapa.current?.rehacer())}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 7v6h-6" /><path d="M3 17a9 9 0 0 1 15.5-6.4L21 13" /></svg>
          </button>
        </div>
        {(pestana === 'simulacion' || ventanaEscenario !== null) && (
          <button ref={toggleEscenario} type="button" className="boton icono desacoplar" aria-pressed={ventanaEscenario !== null}
            aria-label={ventanaEscenario === null ? S.app.escenarioAcoplado : S.app.escenarioDesacoplado}
            title={ventanaEscenario === null ? S.app.escenarioAcoplado : S.app.escenarioDesacoplado}
            onClick={() => { if (ventanaEscenario === null) desacoplar(); else acoplar(); }}>
            {/* Icon-only at every width (#405): the label lives in `aria-label`/`title`. */}
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v6H4V6h6" /></svg>
          </button>
        )}
        {(modo === 'resultados' || ventanaResultados !== null) && (
          <button ref={toggleResultados} type="button" className="boton icono desacoplar" aria-pressed={ventanaResultados !== null}
            aria-label={ventanaResultados === null ? S.app.resultadosAcoplados : S.app.resultadosDesacoplados}
            title={ventanaResultados === null ? S.app.resultadosAcoplados : S.app.resultadosDesacoplados}
            onClick={() => { if (ventanaResultados === null) desacoplarResultados(); else acoplarResultados(); }}>
            {/* Bars + the same ↗: it sits next to the scenario toggle, which keeps the plain one. */}
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 21h18M6 17v-5M11 17V9M16 17v-3M15 3h6v6M21 3l-6 6" /></svg>
          </button>
        )}
        {/* Única acción primaria de la app (artboard 01), y el mismo hueco enseña el progreso y
            el botón de cancelar mientras corre (artboard 03). Corre desde cualquier modo.
            #554: Run and Cancel are one keyed button, so the focus a keyboard Run put there stays. 
            Holding Enter repeats the keydown, and each repeat would click the button it has become
            (Run → Cancel → Run…), so the repeats are dropped (`sinAutorepeticion`). */}
        {sim.tipo === 'simulando' ? (
          <>
            <div key="progreso" className="progreso">
              <div className="progreso-cifras">
                <span>{sim.progreso === null ? S.app.preparando : S.app.replicacion(sim.progreso.replication + 1, sim.progreso.totalReplications)}</span>
                {sim.progreso !== null && <span className="por-ciento">{S.app.porCiento(Math.round(sim.progreso.fraction * 100))}</span>}
              </div>
              <div className="progreso-pista"><div style={{ width: `${Math.round((sim.progreso?.fraction ?? 0) * 100)}%` }} /></div>
            </div>
            <button key="accion" type="button" className="boton cancelar" title={`${S.app.cancelar}${atajo('cancelar')}`} onKeyDown={sinAutorepeticion} onClick={cancelarCorrida}>{S.app.cancelar}</button>
          </>
        ) : (<>
          <button key="accion" type="button" className="boton primario ejecutar" title={`${S.app.ejecutar}${atajo('ejecutar')}`} disabled={modelador === null || !bpmnEnLienzo} onKeyDown={sinAutorepeticion} onClick={simularDesdeBarra}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l14 8-14 8z" /></svg>
            {S.app.ejecutar}
            {/* Design 01: the number of problems that hold the run back, on the button itself. */}
            {conteoProblemas > 0 && <span className="c5-insignia" title={S.c5.problemasPendientes(conteoProblemas)}>{conteoProblemas}</span>}
          </button>
        </>)}
        <button type="button" className="boton icono" title={`${S.app.ajustes}${atajo('ajustes')}`} aria-label={S.app.ajustes} onClick={() => ejecutar('ajustes')}>⚙</button>
        {/* Panel toggles (#412): four icon buttons in wide windows, one «View» menu in narrow
            ones (`app.css` swaps them). Pressed = the region is on screen (see `pulsado`). */}
        <div className="iconos vista-grupo" role="group" aria-label={S.app.vista}>
          {REGIONES.map((r) => (
            <button key={r} type="button" className="boton icono" data-region={r} aria-pressed={pulsado[r]}
              aria-controls={r === 'izquierda' && !hayIzquierda ? undefined : ID_REGION[r]}
              aria-label={S.app.regiones[r]} title={`${tituloRegion(r)}${atajo(r)}`}
              disabled={r === 'izquierda' && !hayIzquierda} onClick={() => alternarRegion(r)}>
              <IconoRegion region={r} />
            </button>
          ))}
        </div>
        {/* Plain toggle buttons like the File menu (QA of #429): no `role="menu"`, which would
            promise arrow-key navigation. Escape closes it and gives the focus back to its button. */}
        <details className="menu-vista" onToggle={alternarMenu} onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          const menu = e.currentTarget as HTMLDetailsElement;
          menu.open = false;
          menu.querySelector('summary')?.focus();
        }}>
          <summary className="boton icono" aria-label={S.app.vista} title={S.app.vista}><IconoRegion region={null} /></summary>
          <div>
            {/* The results table has no top-bar button; in Results it is listed here (QA of #394). */}
            {[...REGIONES, ...(modo === 'resultados' && !comparando ? ['dock' as const] : [])].map((r) => (
              <button key={r} type="button" data-region={r} aria-pressed={pulsado[r]} title={`${tituloRegion(r)}${atajo(r)}`}
                disabled={r === 'izquierda' && !hayIzquierda}
                onClick={(e) => {
                  const menu = e.currentTarget.closest('details')!;
                  menu.open = false;
                  menu.querySelector('summary')?.focus();
                  alternarRegion(r);
                }}>
                <span className="marca-menu" aria-hidden="true">{pulsado[r] ? '✓' : ''}</span>{S.app.regiones[r]}
              </button>
            ))}
            {/* #653: the read-only viewer, for a tablet (phones open it on their own). */}
            {!DESKTOP && <button type="button" onClick={() => location.assign('?visor')}><span className="marca-menu" aria-hidden="true" />{S.visor.modo}</button>}
          </div>
        </details>
      </header>

      <dialog ref={ajustesDialog} className="ajustes" aria-labelledby="ajustes-titulo">
        <AjustesDialogo
          idioma={idioma}
          cambiarIdioma={cambiarIdioma}
          LOCALES={LOCALES}
          temaId={temaId}
          tema={tema ?? null}
          temas={temas}
          densidad={densidad}
          onDensidad={(d) => setDensidad(d as Densidad)}
          avanzado={avanzado}
          onAvanzado={cambiarAvanzado}
          onTemas={guardarTemas}
          onSeleccionar={(id) => void seleccionarTema(id)}
          seguir={seguir}
          onSeguir={(on) => cambiarSeguir(on)}
          ranuras={ranuras}
          onRanura={(esquema, id) => cambiarRanura(esquema, id)}
          abrirAcerca={abrirAcerca}
          cerrarDialogo={() => ajustesDialog.current?.close()}
        />
      </dialog>

      {paletaAbierta && <PaletaComandos comandos={comandosPaleta()} mostrarIds={avanzado} onCerrar={() => setPaletaAbierta(false)} />}

      {ventanaAcerca !== null && (
        <VentanaFlotante
          ventana={ventanaAcerca}
          titulo={S.app.acercaDe}
          tema={decoratedTheme}
          esquema={esquema}
          densidad={densidad}
          cabecera={false}
          onAcoplar={cerrarAcerca}
          onTecla={(e) => { if (e.key === 'Escape') cerrarAcerca(); }}
        >
          <About onCerrar={cerrarAcerca} onKaraoke={() => { cerrarAcerca(); setKaraoke(true); }} />
        </VentanaFlotante>
      )}
      {karaoke && <Karaoke onTerminar={() => setKaraoke(false)} />}

      {ventanaEscenario !== null && (
        <VentanaFlotante
          ventana={ventanaEscenario}
          titulo={S.app.tituloVentanaEscenario(etiquetaEscenario(escenarioId, escenarios))}
          tema={decoratedTheme}
          esquema={esquema}
          densidad={densidad}
          inert={ioBusy}
          onAcoplar={acoplar}
          onGeometria={recordarGeometria}
          onTecla={teclasHija}
        >
          {panelEscenario}
        </VentanaFlotante>
      )}
      {ventanaResultados !== null && (
        <VentanaFlotante
          ventana={ventanaResultados}
          titulo={S.app.tituloVentanaResultados}
          tema={decoratedTheme}
          esquema={esquema}
          densidad={densidad}
          inert={ioBusy}
          onAcoplar={acoplarResultados}
          onGeometria={(g) => recordarGeometria(g, 'ventanaResultados')}
          onTecla={teclasHija}
        >
          <div className="zona-resultados">{vistaResultados}</div>
        </VentanaFlotante>
      )}

      {/* Paleta propia (LILA-207): un raíl a la izquierda del lienzo, no los iconos que bpmn-js
          pinta dentro del contenedor (escondidos en `app.css`). Only Model draws a left column: the
          Simulate rail became «Scenario ▾» over the canvas (Lote M). */}
      {hayIzquierda && <Paleta servicios={serviciosDe(modelador)} seleccion={seleccion} id={ID_REGION.izquierda} compacta={compacta} onCompacta={cambiarCompacta} />}
      {/* Divider of the left column (#406). It stays on screen when the column is hidden, so a
          double-click or Enter can bring it back. */}
      {hayIzquierda && (() => {
        const valor = compacta ? PALETA_COMPACTA : paletaAncho;
        return <div className="divisor-izquierdo" role="separator" aria-orientation="vertical" tabIndex={0} aria-label={S.app.redimensionarIzquierda}
          aria-valuemin={PALETA_COMPACTA} aria-valuemax={PALETA_MAX} aria-valuenow={valor} aria-controls={ID_REGION.izquierda}
          {...divisor({
            valor,
            signo: 1,
            oculto: !visible.izquierda,
            gesto: arrastreIzquierda,
            alternar: () => alternarRegion('izquierda'),
            resolver: (px, teclado) => {
              if (!teclado) return px < PALETA_SALTO ? PALETA_COMPACTA : limitar(px, PALETA_MIN, PALETA_MAX);
              // Arrows: below the minimum, a step left lands on 180 first and then on compact;
              // a step right from compact lands on 180.
              if (px >= PALETA_MIN) return limitar(px, PALETA_MIN, PALETA_MAX);
              return px > valor || valor > PALETA_MIN ? PALETA_MIN : PALETA_COMPACTA;
            },
            fijar: (px) => {
              setCompacta(px === PALETA_COMPACTA);
              if (px !== PALETA_COMPACTA) setPaletaAncho(px);
            },
            persistir: (px) => {
              guardarCompacta(px === PALETA_COMPACTA);
              if (px !== PALETA_COMPACTA) recordar({ paletaAncho: px });
            },
          })} />;
      })()}

      {/* «Scenario ▾» over the canvas in Simulate and Results (Lote M), and Results' own tools:
          the meta of the run, the two map layers and «Compare with…». Comparing has its own bar. */}
      {(modo === 'simular' || (modo === 'resultados' && !comparando)) && (
        <div className="c5-subbarra" role="toolbar" aria-label={modo === 'resultados' ? S.c5.resultados.barra : S.c5.escenario.lista} inert={ioBusy}>
          <SelectorEscenario
            escenarios={escenarios}
            activo={escenarioId}
            corridas={latest}
            validacion={validacion}
            ir={ir}
            onElegir={elegirEscenario}
            onDuplicar={duplicarActivo}
            onCambio={cambiarEscenario}
            onGuardar={() => { void guardar(); }}
            onProblema={(id) => { modelador?.seleccionar?.(id); }}
            enVentana={ventanaEscenario !== null ? escenarioId : null}
          />
          {/* Lote M, C6: the six named steps and the keys' hint, drawn here by the panel (design 1a). */}
          {modo === 'simular' && <>
            <span className="c6-separador" aria-hidden="true" />
            <div ref={setRanuraPasos} className="c6-ranura-pasos" />
          </>}
          {modo === 'resultados' && <>
            {corridaActual !== undefined && (
              <span className="c5-meta mono">{S.c5.resultados.meta(
                Number((corridaActual.inputs.scenario.run as Record<string, unknown> | undefined)?.replications ?? 1),
                String((corridaActual.inputs.scenario.run as Record<string, unknown> | undefined)?.seed ?? 1),
                String((corridaActual.inputs.scenario.run as Record<string, unknown> | undefined)?.baseTimeUnit ?? 's'),
              )}</span>
            )}
            <span className="c5-hueco" />
            {corrida !== null && (
              <div className="c5-capas" role="group" aria-label={S.c5.resultados.capas}>
                <button type="button" className="boton" aria-pressed={verCuellos} onClick={() => setVerCuellos(!verCuellos)}>{S.c5.resultados.mapaCalor}</button>
                <button type="button" className="boton" aria-pressed={verTokens} onClick={() => { setVerTokens(!verTokens); setReproduciendo(false); }}>{S.c5.resultados.tokens}</button>
              </div>
            )}
            <MenuComparar className="c5-comparar-con" opciones={opcionesComparar} onElegir={compararCon} etiqueta={S.c5.resultados.compararCon} titulo={S.c5.resultados.compararTitulo} />
          </>}
        </div>
      )}

      {/* La esquina inferior derecha del lienzo queda libre para la marca de agua
          «Powered by bpmn.io», que es obligatoria por la licencia de bpmn.io. */}
      <div className={mapaEnLienzo === undefined ? 'zona-modelo' : 'zona-modelo con-mapa'} inert={ioBusy} style={{ visibility: comparando ? 'hidden' : 'visible' }}>
      {/* #791: a map hides everything else here (`app.css`); the BPMN canvas stays mounted behind it. */}
      {mapaEnLienzo !== undefined && documentoDeMapas !== undefined && (LienzoMapa !== null
        ? <LienzoMapa key={mapaEnLienzo.id} keeper={keeper} ref={lienzoMapa} documento={documentoDeMapas} mapa={mapaEnLienzo} canvas={esquema === 'claro' ? 'light' : 'dark'} tema={tema} onCambio={escribirMapa}
          onSeleccion={(ids) => setSeleccionMapa({ mapa: mapaEnLienzo.id, ids })} onActivar={(nodo) => activarNodo(mapaEnLienzo.id, nodo)} onObjeto={activarObjeto} catalogo={catalogoPanel} relaciones={relacionesDelMapa}
          pedido={pedidoMapa?.mapa === mapaEnLienzo.id ? pedidoMapa : undefined} />
        : <MapView documento={documentoDeMapas} mapa={mapaEnLienzo} canvas={esquema === 'claro' ? 'light' : 'dark'} tema={tema} relaciones={relacionesDelMapa} />
      )}
      {/* #796: the map as a list (RM-02 § 11), after the canvas in Tab order, also beside the read-only fallback. */}
      {mapaEnLienzo !== undefined && documentoDelPanel !== undefined && (
        <MapOutline documento={documentoDelPanel} mapa={mapaEnLienzo.id} relaciones={relacionesDelMapa} seleccion={seleccionMapa.mapa === mapaEnLienzo.id ? seleccionMapa.ids : []}
          // The read-only fallback has no canvas selection: the list marks the entry itself.
          onSeleccionar={(id) => { if (lienzoMapa.current?.seleccionar(id) !== true) setSeleccionMapa({ mapa: mapaEnLienzo.id, ids: [id] }); }} onActivar={(destino) => activarDestino(mapaEnLienzo.id, destino)} onObjeto={activarObjeto} />
      )}
      {/* Lote M, C6: the step's short hint over the canvas (design 1a, «PASO 2 · Elige una tarea…»). */}
      {modo === 'simular' && pasoVisible !== null && (
        <p className="c6-chip-lienzo"><span className="mono">{S.c6.pasoLienzo(PASO_IDS.indexOf(pasoVisible) + 1)}</span>{pasoVisible === 'resources' && hayCarriles ? S.c7.pistaRecursosCarril : S.c6.pistasLienzo[pasoVisible]}</p>
      )}
      {tema === undefined ? (
        <div className="lienzo" />
      ) : (
        <Lienzo
          xmlInicial={pedido}
          onListo={setModelador}
          onEstado={setEstado}
          onSeleccion={setSeleccion}
          keeper={keeper}
        />
      )}

        {/* Controles de zoom (LILA-208). Van sobre la marca de agua, no encima: el `bottom` de
            `.zoom` en `app.css` deja libres sus 15 px inferiores derechos. */}
        <div className="zoom">
          <button type="button" className="boton icono" aria-label={S.app.acercar} title={S.app.acercar} disabled={modelador === null} onClick={() => modelador?.zoom(1.2)}>+</button>
          <button type="button" className="boton icono" aria-label={S.app.alejar} title={S.app.alejar} disabled={modelador === null} onClick={() => modelador?.zoom(1 / 1.2)}>−</button>
          <button type="button" className="boton icono" aria-label={S.app.ajustarPantalla} title={S.app.ajustarPantalla} disabled={modelador === null} onClick={() => modelador?.ajustar()}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
        </div>
      {/* Aviso de «Validar rutas» (LILA-065): deja claro que la animación de tokens no es la
          simulación DES del motor antes de que alguien la confunda con una corrida de verdad. */}
      {/* La `key`: los colores neutros del modo se escriben en el DI al activarlo
          (`ColoresNeutrosDelTema`), y el DI gana a los colores por defecto que repinta
          `repintar()`. Como el lienzo ya no se remonta al cambiar de tema, sin esta `key` el
          diagrama se quedaba con los colores del tema anterior y la etiqueta con los del nuevo
          —texto invisible—. Remontar `TokenSim` apaga y vuelve a encender el modo, que es donde
          el módulo relee los tokens (QA de #275). No basta con `temaId`: editar un token del tema
          activo no cambia el id (LILA-114), así que la `key` lleva además los dos tokens que el
          modo congela en el DI (QA de #277). Y el idioma (LILA-210): el módulo escribe su interfaz
          una sola vez al encenderse, así que sin remontar quedaba medio lienzo en el anterior. */}
      {modo === 'modelar' && rutasActivas && (
        <TokenSim key={`${locale}|${temaId}|${tema?.tokens?.['diagram.fill'] ?? ''}|${tema?.tokens?.['diagram.stroke'] ?? ''}`} modelador={modelador} />
      )}
      {/* Results on the map (Lote M, design 05): the card when there is nothing to show yet or the
          run failed, and the time bar of the tokens over the bottom of the same canvas. */}
      {modo === 'resultados' && !comparando && tarjetaResultados}
      {modo === 'resultados' && !comparando && corrida !== null && verTokens && (
        <Replay
          modelador={modelador}
          replay={replay}
          originalIds={ir?.source.originalIds ?? {}}
          motivo={corridaActual === undefined ? S.animacion.sinCorrida : S.animacion.sinLog}
          reproduciendo={reproduciendo}
          onReproducir={setReproduciendo}
          leyenda={verCuellos ? (
            <span className="c5-leyenda" title={S.c5.tiempo.leyenda}>
              {(['low', 'mid', 'high'] as const).map((n) => <span key={n} className={`c5-nivel ${n}`}>{S.c5.tiempo.niveles[n]}</span>)}
            </span>
          ) : undefined}
        />
      )}
      {/* The top edge of the canvas (#453): validation chips on the left, the align group on the
          right; one wrapping row, so a narrow canvas drops the group below the chips instead of
          stacking one on the other. */}
      <div className="lienzo-arriba">
        {/* In Simulate and Results «Scenario ▾» carries the same chips (QA of #603: not twice). */}
        {modo === 'modelar' && (validacion.errores > 0 || validacion.avisos > 0) && (
          <div className="chips-validacion">
            {validacion.errores > 0 && (
              <button type="button" className="chip error" title={S.app.irAlPrimerProblema} disabled={validacion.primerError === null}
                onClick={() => { if (validacion.primerError !== null) modelador?.seleccionar?.(validacion.primerError); }}>
                <span className="punto" />{S.app.errores(validacion.errores)}
              </button>
            )}
            {validacion.avisos > 0 && (
              <button type="button" className="chip" title={S.app.irAlPrimerProblema} disabled={validacion.primerAviso === null}
                onClick={() => { if (validacion.primerAviso !== null) modelador?.seleccionar?.(validacion.primerAviso); }}>
                <span className="punto" />{S.app.avisos(validacion.avisos)}
              </button>
            )}
          </div>
        )}
        {/* Validate paths (LILA-065) is a Model tool since Lote M: a toggle here and in ⌘K. */}
        {modo === 'modelar' && (
          <button type="button" className="boton c5-validar-rutas" aria-pressed={rutasActivas} title={S.c5.validarRutasTitulo}
            disabled={modelador === null} onClick={() => setRutasActivas(!rutasActivas)}>
            {S.c5.validarRutas}
          </button>
        )}
        {/* Align and distribute (#453): on the canvas, not in the top bar, which is already full at
            1440 px. Disabled until bpmn-js would move something. */}
        {modo === 'modelar' && !rutasActivas && (
          <div className="alinear-grupo" role="group" aria-label={S.app.alinear}>
            {ALINEAR_IDS.map((id) => (
              <button key={id} type="button" className="boton icono" aria-label={S.atajos[id]} title={`${S.atajos[id]}${atajo(id)}`}
                disabled={!puedeAlinear(id)} onClick={() => atajos[id]()}>
                <IconoAlinear tipo={ALINEACIONES[id]} />
              </button>
            ))}
          </div>
        )}
      </div>
      </div>
      {/* The results table under the Results map (Lote M; the Simulate dock of #394 before) and
          its divider, which stays while the table is collapsed so a double-click or Enter opens it. */}
      {modo === 'resultados' && !comparando && <>
        <div className="divisor-dock" role="separator" aria-orientation="horizontal" tabIndex={0} aria-label={S.c5.tabla.redimensionar}
          aria-valuemin={DOCK_MIN} aria-valuemax={dockMax(altoVentana)} aria-valuenow={altoDock} aria-controls={ID_REGION.dock}
          {...divisor({
            valor: altoDock,
            signo: -1,
            eje: 'y',
            oculto: !visible.dock,
            gesto: arrastreDock,
            alternar: () => alternarRegion('dock'),
            resolver: (px) => limitar(px, DOCK_MIN, dockMax(window.innerHeight)),
            fijar: setDockAlto,
            persistir: (px) => recordar({ dockAlto: px }),
          })} />
        <TablaResultados
          id={ID_REGION.dock}
          ir={ir}
          corrida={corrida}
          log={corridaActual === undefined ? undefined : logs.current.get(corridaActual.id)}
          avisos={avisosDock}
          pestana={pestanaDock}
          onPestana={setPestanaDock}
          onSeleccionar={(id) => { setSeleccion(id); modelador?.seleccionar?.(id, { centrar: true }); }}
          seleccion={seleccion}
          plegada={!visible.dock}
          onPlegar={() => alternarRegion('dock')}
          detalle={ventanaResultados === null ? vistaResultados : (
            <div className="panel-desacoplado">
              <p>{S.app.resultadosEnVentana}</p>
              <button type="button" className="boton" onClick={() => ventanaResultados.focus()}>{S.app.mostrarVentana}</button>
              <button type="button" className="boton" onClick={acoplarResultados}>{S.app.acoplar}</button>
            </div>
          )}
        />
      </>}
      {/* Compare inside Results (design 06): the six deltas, the two maps and the full comparison. */}
      {comparando && (
        <section className="zona-resultados c5-zona-comparar" tabIndex={-1} aria-label={S.c5.comparar.comparando} inert={ioBusy}>
          {vistaComparar}
        </section>
      )}
      <div className="divisor" role="separator" aria-orientation="vertical" tabIndex={0} aria-label={S.app.redimensionarPanel}
        aria-valuemin={PANEL_MIN} aria-valuemax={PANEL_MAX} aria-valuenow={panelAncho} aria-controls={ID_REGION.derecha}
        {...divisor({
          valor: panelAncho,
          signo: -1,
          oculto: !visible.derecha,
          gesto: arrastre,
          alternar: () => alternarRegion('derecha'),
          resolver: anchoPanel,
          fijar: setPanelAncho,
          persistir: (px) => recordar({ panelAncho: px }),
        })} />
      <aside id={ID_REGION.derecha} className={`${panelAncho >= 440 ? 'panel ancho' : 'panel'}${bpmnEnLienzo ? '' : ' con-mapa'}`} inert={ioBusy}>
        {/* #795: a map's node panel; the BPMN panels below stay mounted, hidden (`app.css`). */}
        {mapaEnLienzo !== undefined && conLienzoMapa && documentoDelPanel !== undefined && (
          <MapNodePanel
            documento={documentoDelPanel}
            mapa={mapaEnLienzo}
            seleccion={seleccionMapa.mapa === mapaEnLienzo.id ? seleccionMapa.ids : []}
            onNodo={(id, cambio) => lienzoMapa.current?.cambiarNodo(id, cambio) ?? false}
            onSeleccionar={(id) => lienzoMapa.current?.seleccionar(id) ?? false}
            onMapa={escribirCamposDelMapa}
            onTipo={escribirCamposDelMapa}
            onObjeto={activarObjeto}
            relaciones={relacionesDelMapa}
            // #1168: the lists and the dependency editor of an object box. An edit is a change of the catalog.
            catalogo={catalogoPanel}
            actualizar={(objeto, campos) => cambiarCatalogo((doc) => updateCatalogObject(doc, { ...campos, id: objeto.id, type: objeto.type, baseRevision: objeto.revision }))}
            onPonerEnMapa={(destino) => lienzoMapa.current?.ponerEnMapa(destino) ?? null}
            onAbrir={(destino) => {
              if ('object' in destino) activarObjeto(destino);
              else if ('process' in destino) activarDestino(mapaEnLienzo.id, { kind: 'process', id: destino.process, resolved: true });
            }}
            onDescartado={(campos, nombre, seAnadio) => setBorradorPerdido({ aviso: S.tabla.descartada(campos, nombre), seAnadio })}
          />
        )}
        {/* In Results the panel is the run's summary (design 05): the six KPIs, the engine's
            bottlenecks and the selected task. The properties tabs say nothing about a finished run. */}
        {modo === 'resultados' ? (
          ventanaResultados !== null ? (
            <div className="panel-desacoplado">
              <p>{S.c5.resultados.enVentana}</p>
              <button type="button" className="boton" onClick={() => ventanaResultados.focus()}>{S.app.mostrarVentana}</button>
              <button type="button" className="boton" onClick={acoplarResultados}>{S.app.acoplar}</button>
            </div>
          ) : corrida !== null && ir !== null ? (
            <PanelResumen ir={ir} result={corrida.result} scenario={corrida.scenario} seleccion={seleccion}
              onSeleccionar={(id) => { setSeleccion(id); modelador?.seleccionar?.(id, { centrar: true }); }} />
          ) : <p className="vacio c5-resumen-vacio">{S.app.sinResultados}</p>
        ) : <>
        <nav className="pestanas">
          {PESTANA_IDS.map((p) => (
            <button
              key={p}
              type="button"
              className={p === pestana ? 'pestana activa' : 'pestana'}
              onClick={() => {
                setPestana(p);
              }}
            >
              {S.app.pestanas[p]}
            </button>
          ))}
        </nav>
        {/* In Simulate the scenario panel stays mounted behind Properties and Documentation (C6):
            it draws the sub-bar's steps, so they must not vanish with the tab. */}
        {(pestana === 'simulacion' || modo === 'simular') && (
          <div className="simulacion" hidden={pestana !== 'simulacion'}>
            {/* Correr, el progreso y cancelar viven en la barra superior (#237): la acción
                primaria de la app es una sola y está siempre a la vista. */}
            {sim.tipo === 'error' && (
              <p role="alert" className="error">
                {S.app.errorSimular(sim.mensaje)}
              </p>
            )}
            {/* The bottlenecks switch moved to Results' «Heat map» (Lote M); the main one is still
                named here once there is a run, as a pointer to it. */}
            {corrida !== null && nombreDeCuello(corrida.result.bottlenecks[0]?.elementId, ir, avanzado) !== undefined && (
              <p className="vacio">{`${S.c5.resultados.cuellos}: ${nombreDeCuello(corrida.result.bottlenecks[0]?.elementId, ir, avanzado)}`}</p>
            )}
            {ventanaEscenario === null ? panelEscenario : (
              <div className="panel-desacoplado">
                <p>{S.app.enVentanaAparte}</p>
                <button type="button" className="boton" onClick={() => ventanaEscenario.focus()}>{S.app.mostrarVentana}</button>
                <button type="button" className="boton" onClick={acoplar}>{S.app.acoplar}</button>
              </div>
            )}
          </div>
        )}
        {pestana !== 'simulacion' && (
          <DialogoPerdido value={setIoError}><PanelPropiedades
            key={`${projectId}:${procesos[activo]?.slug ?? ''}`}
            modelador={modelador}
            pestana={pestana}
            avisos={validacion.avisos}
            avanzado={avanzado}
            catalogo={catalogoPanel}
            llamables={llamables}
            quality={tarjetasCalidad && { ...tarjetasCalidad, proceso: procesos[activo]?.slug ?? processSlug(projectName) }}
            vencida={suelto ? null : expiredNotice(documentoDelCatalogo(extras), idDelProcesoEnLienzo, versiones.today(), locale)}
            kpis={suelto ? undefined : { leer: procesoDelLienzo, revision: revisionDeKpis, clave: `${apertura}:${carga}:${procesos[activo]?.slug ?? ''}`,
              onAbrir: (kpi, lugar) => setKpiVisto({ kpi, lugar }) }}
            simulacion={{
              datos: (id) => {
                const { resuelto, error } = escenarioResuelto(escenarioId, escenarios);
                return datosVistaRapida({
                  id, ir, S, escenario: error === null ? resuelto as Record<string, unknown> : null,
                  resultado: corridaActual?.result ?? null,
                  log: corridaActual === undefined ? undefined : logs.current.get(corridaActual.id),
                });
              },
              onEditar: (paso) => {
                setPasoPedido(paso);
                elegirModo('simular');
                ventanaEscenario?.focus();
              },
            }}
          /></DialogoPerdido>
        )}
        </>}
      </aside>

      <PestanasProcesos
        idRegion={ID_REGION.diagramas}
        proyecto={projectId}
        procesos={procesos.length > 1 ? procesos : [{ slug: processSlug(projectName), name: projectName }]}
        activo={procesos.length > 1 ? activo : 0}
        archivo={archivo}
        deshabilitado={ioBusy || modelador === null}
        origen={nombreArriba}
        onVolver={volver}
        // #791: the tab of the process behind a map only brings it back, without re-importing it (#796: a tab clears the trail).
        onCambiar={(i) => { if (!bpmnEnLienzo && i === (procesos.length > 1 ? activo : 0)) { volverAlProceso(); setRastro(SIN_RASTRO); } else void cambiarProceso(i); }}
        onNuevo={(nombre) => void nuevoProceso(nombre)}
        onRenombrar={renombrarProceso}
        onBorrar={(i, conVersiones) => void borrarProceso(i, conVersiones)}
        versionesDeProceso={versionesDeProceso}
        registrosDeProceso={(i, conVersiones) => {
          // #1308: with its problems, or a record file that was not read would go uncounted.
          const documento = { ...documentoDelCatalogo(), problems: projectProblems };
          const id = procesos[i]?.id;
          return qualityDeleteLines(documento, id === undefined ? {} : conVersiones ? { process: id, versions: processVersionIds(documento, id) } : { process: id }, locale);
        }}
        onCerrarProyecto={() => void projectAction('new')}
        mapas={mapas}
        mapa={mapaEnLienzo ?? null}
        onMapa={abrirMapa}
        onAbrirElMapa={abrirElMapa}
        pedirMapas={pedirMapas}
        elegirTipoDeMapa
        onNuevoMapa={(nombre, tipo) => void nuevoMapa(nombre, tipo)}
        onRenombrarMapa={renombrarMapa}
        onBorrarMapa={borrarMapa}
        usosDeMapa={usosDeMapa}
        usosDeProceso={usosDeProceso}
        rolesDeProceso={rolesConEnlaceAlProceso}
        medicionesDeProceso={medicionesDeProceso}
      />

      {/* Barra de estado del artefacto: validación, escenario y semilla a la izquierda; densidad
          y zoom a la derecha. Los mensajes largos (E/S, tema, importación) van al final para no
          descolocar esa retícula. Los conteos son los mismos que los chips del lienzo (#241). */}
      <footer id={ID_REGION.estado} className="estado">
        {/* #430: the counters are the live lint, not the Run gate; a failed Run still marks the chip. */}
        <span className={`marca${validacion.errores > 0 || sim.tipo === 'error' ? ' error' : ''}`}
          title={sim.tipo === 'error' ? S.app.errorSimular(sim.mensaje) : undefined}>{S.app.errores(validacion.errores)}</span>
        <span className={`marca${validacion.avisos > 0 ? ' aviso' : ''}`}>{S.app.avisos(validacion.avisos)}</span>
        <span className="separador" />
        <span>{S.app.escenario} <span className="acento">{etiquetaEscenario(escenarioId, escenarios)}</span></span>
        {/* The seed of the run on screen when there is one (an agent may have run with `--seed`),
            otherwise the one the next run would use. */}
        <span>{S.app.semilla(corridaActual !== undefined
          ? String((corridaActual.inputs.scenario.run as Record<string, unknown> | undefined)?.seed ?? 1)
          : semillaEscenario(escenarioId, escenarios))}</span>
        <span className="hueco" />
        <span>{S.app.densidadEstado(S.app.densidadNombre(densidad))}</span>
        <button
          type="button"
          className="enlace"
          onClick={() => {
            modelador?.ajustar();
          }}
        >
          {S.app.zoom(Math.round(estado.zoom * 100))}
        </button>
        {suelto && (
          <span className="aviso">{S.app.diagramaSuelto}</span>
        )}
        {avisoLlamada !== null && <span role="status" className="aviso">{avisoLlamada}</span>}
        {registrosOcultos > 0 && (
          <span role="status" className="aviso">
            {qualityTexts(locale).qualityHidden(registrosOcultos)}{' '}
            <button type="button" className="enlace" aria-label={`${S.app.cerrarAvisoPool}: ${S.calidad.ventana.titulo}`} onClick={() => { setRegistrosOcultos(0); modelador?.enfocar?.(); }}>{S.app.cerrarAvisoPool}</button>
          </span>
        )}
        {borradorPerdido !== null && (
          <span role="alert" className="aviso">
            {borradorPerdido.aviso}{' '}
            {/* The button goes with its notice: the focus goes to the canvas on screen. */}
            <button type="button" className="enlace" onClick={() => {
              setBorradorPerdido(null);
              if (lienzoMapa.current !== null) lienzoMapa.current.enfocar();
              else modelador?.enfocar?.();
            }}>{S.app.cerrar}</button>
          </span>
        )}
        {avisoDatosPerdidos && (
          <span role="alert" className="aviso">
            {S.app.datosDelPoolPerdidos}{' '}
            <button type="button" className="enlace" onClick={() => { modelador?.descartarDatosPerdidos?.(); setDatosPerdidos(false); modelador?.enfocar?.(); }}>{S.app.cerrarAvisoPool}</button>
          </span>
        )}
        {cambioExterno && (
          <span role="alert" className="aviso cambio-externo">
            {S.app.cambioExterno}{' '}
            <button type="button" className="enlace" disabled={ioBusy} onClick={() => void recargar(true)}>{S.app.recargarCambioExterno}</button>{' '}
            <button type="button" className="enlace" onClick={() => { setCambioExterno(false); modelador?.enfocar?.(); }}>{S.app.mantenerMios}</button>
          </span>
        )}
        {ioError !== null && (
          <span role="alert" className="error">
            {ioError}
            {/* #568: the error says «Reload»; after «Keep mine» the notice with that button is gone. */}
            {/* #1002: a restored copy has no file behind it yet, so there is nothing to reload. */}
            {adapter?.reload !== undefined && savedToken !== '' && ioError.startsWith('E-CAMBIO-EXTERNO') && (
              <>{' '}<button type="button" className="enlace" disabled={ioBusy} onClick={() => void recargar(true)}>{S.app.recargarCambioExterno}</button></>
            )}
          </span>
        )}
        {errorSimOculto !== null && (
          <span role="alert" className="error corrida-fallida" title={errorSimOculto}>{S.app.errorSimular(errorSimOculto.split('\n')[0]!)}</span>
        )}
        {botonHuerfanas}
        {perdidasAlExportar.length > 0 && (
          <span role="alert" className="error">
            {S.app.perdidaAlExportar(perdidasAlExportar.length, perdidasAlExportar.join(' · '))}
          </span>
        )}
        {estado.avisos - estado.perdidas.length > 0 && (
          <span role="alert" className="aviso">
            {S.app.avisosAlImportar(estado.avisos - estado.perdidas.length)}
          </span>
        )}
        {estado.error !== null && (
          <span role="alert" className="error">{S.app.errorAbrirDiagrama(estado.error)}</span>
        )}
        {avisoTema !== null && (
          <span role="alert" className="error">{S.app.errorTema(avisoTema)}</span>
        )}
      </footer>
    </div>
  );
}
