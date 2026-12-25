/**
 * #1092: opening, saving and recovery, the file lock included, out of `App.tsx` (step 2 of its
 * split, design 4.8). Five hooks and not one so that every effect runs where it ran: each is called
 * where its first effect was. `useArchivo` holds the state and the lock, which the project code of
 * `App.tsx` needs early; `useGuardarYAbrir` is given that project code, so it is called later.
 * The dialogs stay drawn by `App.tsx`.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { parseBpmn, undrawableIds, type EncodingNote } from '@lila-modeler/engine/bpmn';
import { attachmentOf, compareMeasurementFiles, formatVersionOf, localizedReason, processesOf, serializeMap, updateMap, withMaps, withoutSavedVersionContents, type MapDocument, type ProcessDocument } from '@lila-modeler/engine/project';
import type { OpenPathRequest, Recent, SaveOutcome } from '../../desktop/src/bridge.js';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import type { Escenarios, ExtrasRepositorio } from './App';
import { createAttachmentNotice } from './avisoAdjuntos';
import type { CatalogUndoEntry } from './catalogUndo';
import { hiddenCount } from './calidad/comun';
import { guardadoRetenido, hayBorradorPendiente, hayFormularioPendiente } from './edicionEnCurso';
import { proyectoDeEjemplo, type EjemploId } from './ejemplos';
import { getLocale } from './i18n';
import type { ModoId, VerboPerdida } from './ids';
import type { EstadoLienzo, Modelador, Servicios } from './Modeler';
import { catalogToken, defaultScenarios, documentToken, encodeProject, escenariosDelProyecto, MODELO_PROYECTO, newModelXml, procesoDelProyecto, proyectoDeSuelto, readProject, readRecovery, repositoryToken, tomarAvisoRecuperacion, type ProcessTokenPart, type projectStore } from './project';
import { ordenarEscenarios } from './SelectorEscenario';
import type { ProjectDocument, StoredRun } from './store/ProjectStore';
import type { Strings } from './strings.types';
import type { Rastro } from './trail';

/** `file` (LILA-072): el `.bpmn` pulsado, cuando no es el `model.bpmn` de la carpeta. */
type ProjectAction = 'new' | 'open' | 'openFile' | 'bpmn' | { readonly recent: string; readonly file?: string } | { readonly ejemplo: EjemploId }
  // #572: a `.lila` the installed PWA was launched with (`window.launchQueue`).
  | { readonly lanzado: FileSystemFileHandle };

/** `window.launchQueue` (Chromium, installed PWA with `file_handlers`); not in TypeScript's DOM lib. */
interface LaunchQueue {
  setConsumer(consumer: (params: { readonly files: readonly FileSystemHandle[] }) => void): void;
}

/** What `takeRecovery` of the desktop bridge answers. */
type Copia = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<Window['lila']>['takeRecovery']>>>>;

/** Desktop autosave (#459): the recovery copy is written this long after the last change. */
const AUTOGUARDADO_MS = 5000;

type Adaptador = ReturnType<typeof projectStore>;
type Fijar<T> = React.Dispatch<React.SetStateAction<T>>;

/** The state of opening and saving, the file lock and the loss gate. Called where `ioError` was declared. */
export function useArchivo(S: Strings, estado: EstadoLienzo) {
  const [ioError, setIoError] = useState<string | null>(null);
  const [ioBusy, setIoBusy] = useState(false);
  /** The file lock (#522): the operation that holds it, taken and released only through `tomarIoLock`. */
  const ioLock = useRef<object | null>(null);
  /**
   * Takes the file lock for one operation (#535), or returns `null` when another one holds it. The
   * check and the take are one synchronous step, so an operation that awaits anything first (the
   * loss dialog) calls this after that await, never before: two operations started in the same JS
   * task would otherwise both pass the check. The release it returns frees the lock only while this
   * operation still holds it.
   */
  function tomarIoLock(): (() => void) | null {
    if (ioLock.current !== null) return null;
    const propio = {};
    ioLock.current = propio; setIoBusy(true);
    return () => { if (ioLock.current === propio) { ioLock.current = null; setIoBusy(false); } };
  }
  // A «still running» notice (#533) is only true while the lock is held: it goes once it is released (#537).
  useEffect(() => {
    if (!ioBusy) setIoError((e) => (e === S.app.exportacionOcupada || e === S.app.guardadoOcupado ? null : e));
  }, [ioBusy]);
  const [pendingAction, setPendingAction] = useState<ProjectAction | null>(null);
  /**
   * Bienvenida de escritorio (artboard 08): se enciende cuando el arranque no trae nada que
   * abrir por doble clic (`pendingOpenPath` → null) y la apaga `activate()`. En el navegador no
   * hay `window.lila`, así que nunca sale; lo que ve Pages no cambia.
   */
  const [bienvenida, setBienvenida] = useState(false);
  const [recientes, setRecientes] = useState<readonly Recent[]>([]);
  /** Recents for the desktop File dropdown (#411): fetched again every time it opens
   * (`alternarMenuArchivo`) instead of reusing `recientes` (that one is only for the welcome
   * screen), so opening one and reopening the menu shows the up-to-date list regardless of when
   * the welcome screen last ran. */
  const [recientesMenu, setRecientesMenu] = useState<readonly Recent[]>([]);
  const replaceDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pendingAction !== null && !replaceDialog.current?.open) replaceDialog.current?.showModal();
  }, [pendingAction]);
  // Decisión de escribir a pesar de la pérdida (LILA-192). Es estado de React y no un
  // `window.confirm` porque el diálogo tiene que verse, leerse y probarse como el resto de la app.
  // El estado es el verbo de la acción que espera respuesta —exportar o guardar—, y el `resolve`
  // de esa espera vive en la ref: así ambas pasan por el mismo diálogo y ninguna escribe sin el sí.
  const [confirmarPerdida, setConfirmarPerdida] = useState<VerboPerdida | null>(null);
  const respuestaPerdida = useRef<((acepta: boolean) => void) | null>(null);
  const exportDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirmarPerdida !== null && !exportDialog.current?.open) exportDialog.current?.showModal();
  }, [confirmarPerdida]);
  /** #539: the open project changed on disk while there were unsaved changes; asks Reload / Keep mine. */
  const [cambioExterno, setCambioExterno] = useState(false);
  /**
   * Todo lo que el archivo original tiene y el XML exportado no tendrá: los avisos del import
   * que implican pérdida (LILA-193) y las referencias que ya venían rotas (LILA-192). Es la
   * misma lista que se pinta en el pie y que enumera el diálogo de confirmación.
   */
  const perdidasAlExportar = [...estado.perdidas, ...estado.refsRotas];

  /**
   * `true` si se puede escribir: no hay pérdida, o el usuario la aceptó en el diálogo. Exportar y
   * guardar comparten esta puerta porque los dos escriben un .bpmn mutilado (LILA-192).
   */
  async function aceptaPerdida(verbo: VerboPerdida): Promise<boolean> {
    if (perdidasAlExportar.length === 0) return true;
    respuestaPerdida.current?.(false);
    return new Promise<boolean>((resolve) => { respuestaPerdida.current = resolve; setConfirmarPerdida(verbo); });
  }
  function responderPerdida(acepta: boolean): void {
    const resolver = respuestaPerdida.current;
    respuestaPerdida.current = null;
    setConfirmarPerdida(null);
    resolver?.(acepta);
  }
  return {
    ioError, setIoError, ioBusy, ioLock, tomarIoLock, pendingAction, setPendingAction, bienvenida, setBienvenida,
    recientes, setRecientes, recientesMenu, setRecientesMenu, replaceDialog, confirmarPerdida, respuestaPerdida,
    exportDialog, cambioExterno, setCambioExterno, perdidasAlExportar, aceptaPerdida, responderPerdida,
  };
}

/** What tells the outside that there is unsaved work. Called where the first of its effects was. */
export function useGuardadoPendiente(adapter: Adaptador, dirty: boolean, saveWithOutcome: () => Promise<SaveOutcome>): void {
  useEffect(() => { adapter?.setDirty?.(dirty); }, [adapter, dirty]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
    // Electron main coordina la confirmación nativa por el adaptador.
    if (!adapter?.onSaveRequested) window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [adapter, dirty]);
  const saveRef = useRef<() => Promise<SaveOutcome>>(async () => 'cancelled');
  saveRef.current = () => saveWithOutcome();
  useEffect(() => adapter?.onSaveRequested?.(() => saveRef.current()), [adapter]);
}

/** The question a save asks when a file would lack entries (#819). Called where its state was. */
export function useFaltantes() {
  /** #819: what a Save would lack after a reload (`missingKeptEntries`), answered by the dialog below. */
  const [faltantes, setFaltantes] = useState<{ readonly entries: readonly string[]; readonly objects: number } | null>(null);
  const respuestaFaltantes = useRef<((acepta: boolean) => void) | null>(null);
  const faltantesDialog = useRef<HTMLDialogElement>(null);
  const faltantesCancelar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (faltantes === null || faltantesDialog.current?.open) return;
    faltantesDialog.current?.showModal();
    // Cancel is the default: nothing is written unless the user picks the other button.
    faltantesCancelar.current?.focus();
  }, [faltantes]);
  function responderFaltantes(acepta: boolean): void {
    const resolver = respuestaFaltantes.current;
    respuestaFaltantes.current = null;
    faltantesDialog.current?.close();
    setFaltantes(null);
    resolver?.(acepta);
  }
  return { faltantes, setFaltantes, respuestaFaltantes, faltantesDialog, faltantesCancelar, responderFaltantes };
}

/** Save, open, autosave, session restore and external changes. Called where the autosave was. */
export function useGuardarYAbrir(de: {
  readonly S: Strings;
  readonly modelador: Modelador | null;
  readonly adapter: Adaptador;
  readonly dirty: boolean;
  readonly currentToken: string;
  readonly marcaCatalogo: string;
  readonly marcaMapas: string;
  readonly carga: number;
  readonly projectId: string;
  readonly suelto: boolean;
  readonly savedToken: string;
  readonly archivo: string;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly escenarioId: string;
  readonly baseId: string;
  readonly modo: ModoId;
  readonly tokenRef: React.MutableRefObject<string>;
  readonly revisionRef: React.MutableRefObject<number>;
  readonly aperturaActual: React.MutableRefObject<number>;
  readonly extrasDelRepositorio: React.MutableRefObject<ExtrasRepositorio>;
  readonly slugsEnDisco: React.MutableRefObject<Set<string>>;
  readonly slugsBorrados: React.MutableRefObject<Set<string>>;
  readonly procesoEnLienzo: React.MutableRefObject<string | undefined>;
  readonly idSinLista: React.MutableRefObject<string | undefined>;
  readonly respuestaMejora: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly origenDuplicado: React.MutableRefObject<Map<string, string>>;
  readonly nodosVistos: React.MutableRefObject<Set<string> | null>;
  readonly conocidos: React.MutableRefObject<Set<string>>;
  readonly sembrados: React.MutableRefObject<Map<string, Record<string, unknown>>>;
  readonly setIoError: Fijar<string | null>;
  readonly ioBusy: boolean;
  readonly ioLock: React.MutableRefObject<object | null>;
  readonly tomarIoLock: () => (() => void) | null;
  readonly pendingAction: ProjectAction | null;
  readonly setPendingAction: Fijar<ProjectAction | null>;
  readonly setBienvenida: Fijar<boolean>;
  readonly setCambioExterno: Fijar<boolean>;
  readonly respuestaPerdida: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly aceptaPerdida: (verbo: VerboPerdida) => Promise<boolean>;
  readonly respuestaFaltantes: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly setFaltantes: Fijar<{ readonly entries: readonly string[]; readonly objects: number } | null>;
  readonly setSuelto: Fijar<boolean>;
  readonly setArchivo: Fijar<string>;
  readonly setEscenarios: Fijar<Escenarios>;
  readonly setProcesos: Fijar<ProcessDocument[]>;
  readonly setSavedToken: Fijar<string>;
  readonly setCatalogoGuardado: Fijar<string>;
  readonly setMapasGuardados: Fijar<string>;
  readonly setTablasAbierto: Fijar<boolean>;
  readonly setActivo: Fijar<number>;
  readonly setRastro: Fijar<Rastro>;
  readonly setAvisoLlamada: Fijar<string | null>;
  readonly setRegistrosOcultos: Fijar<number>;
  readonly setProjectProblems: Fijar<NonNullable<ProjectDocument['problems']>>;
  readonly setApertura: Fijar<number>;
  readonly setDeshacerCatalogo: Fijar<CatalogUndoEntry | null>;
  readonly setProjectId: Fijar<string>;
  readonly setProjectName: Fijar<string>;
  readonly setProcesoId: Fijar<string>;
  readonly setComparacion: Fijar<{ ref: string; otro: string } | null>;
  readonly setFallaComparar: Fijar<{ id: string; mensaje: string } | null>;
  readonly setScenarioRevisions: Fijar<Record<string, number>>;
  readonly setRuns: Fijar<StoredRun[]>;
  readonly setEscenarioId: Fijar<string>;
  readonly setBaseId: Fijar<string>;
  readonly setSeleccion: Fijar<string | null>;
  readonly setCorrida: (corrida: null) => void;
  readonly setIr: (ir: Awaited<ReturnType<typeof parseBpmn>>['ir']) => void;
  readonly setModo: Fijar<ModoId>;
  readonly snapshot: () => Promise<ProjectDocument>;
  readonly snapshotConRevision: () => Promise<{ doc: ProjectDocument; revision: number; enLienzo: number }>;
  readonly partesDelToken: (revisionDelLienzo: number) => ProcessTokenPart[];
  readonly fijarExtras: (siguiente: ExtrasRepositorio) => void;
  readonly extrasDe: (doc: ExtrasRepositorio) => ExtrasRepositorio;
  readonly marcaDeMapas: (doc: Pick<ProjectDocument, 'maps' | 'measurements' | 'versions' | 'quality' | 'qualityRecords'>) => string;
  readonly sinRastro: () => Rastro;
  readonly cargarProceso: (lista: readonly ProcessDocument[], indice: number) => Promise<boolean>;
  readonly volverAlProceso: () => void;
  readonly anunciarCarga: (modelo: ProcessDocument['model']) => void;
  readonly cancelarCorrida: () => void;
  readonly confirmarEdicion: () => void;
  readonly responderMejora: (acepta: boolean) => void;
  readonly serviciosDe: (modelador: Modelador | null) => Servicios | null;
}) {
  const {
    S, modelador, adapter, dirty, currentToken, marcaCatalogo, marcaMapas, carga, projectId, suelto,
    savedToken, archivo, procesos, activo, escenarioId, baseId, modo, tokenRef, revisionRef, aperturaActual,
    extrasDelRepositorio, slugsEnDisco, slugsBorrados, procesoEnLienzo, idSinLista, respuestaMejora,
    origenDuplicado, nodosVistos, conocidos, sembrados, setIoError, ioBusy, ioLock, tomarIoLock,
    pendingAction, setPendingAction, setBienvenida, setCambioExterno, respuestaPerdida, aceptaPerdida,
    respuestaFaltantes, setFaltantes, setSuelto, setArchivo, setEscenarios, setProcesos, setSavedToken,
    setCatalogoGuardado, setMapasGuardados, setTablasAbierto, setActivo, setRastro, setAvisoLlamada, setRegistrosOcultos,
    setProjectProblems, setApertura, setDeshacerCatalogo, setProjectId, setProjectName, setProcesoId,
    setComparacion, setFallaComparar, setScenarioRevisions, setRuns, setEscenarioId, setBaseId, setSeleccion,
    setCorrida, setIr, setModo, snapshot, snapshotConRevision, partesDelToken, fijarExtras, extrasDe,
    marcaDeMapas, sinRastro: SIN_RASTRO, cargarProceso, volverAlProceso, anunciarCarga, cancelarCorrida,
    confirmarEdicion, responderMejora, serviciosDe,
  } = de;
  /** #794: the maps as last opened or saved, by id: what a save compares an edited map with (`mapasAlGuardar`). */
  const mapasLeidos = useRef<ReadonlyMap<string, MapDocument>>(new Map());
  /**
   * #794 (RM-02 § 2.1): what a save writes for the maps the canvas edited — those stored at the
   * revision they were opened or last saved at. One whose canonical text differs from that map's
   * gets `revision + 1` (`updateMap`); one whose text is the same (moved and moved back) is written
   * as the map it was, bytes included. Maps changed by an operation already carry their revision.
   */
  function mapasAlGuardar(doc: ProjectDocument): ProjectDocument {
    let salida = doc;
    for (const mapa of doc.maps ?? []) {
      const leido = mapasLeidos.current.get(mapa.id);
      if (leido === undefined || leido === mapa || leido.revision !== mapa.revision) continue;
      salida = serializeMap(mapa) === serializeMap(leido)
        ? withMaps(salida, (salida.maps ?? []).map((m) => (m === mapa ? leido : m)))
        // A copy: `updateMap` changes nothing when given the stored object itself.
        : updateMap(salida, { ...mapa }, mapa.revision).document;
    }
    return salida;
  }
  const avisoAdjuntos = useRef(createAttachmentNotice());
  async function guardar(saveAs = false, asFolder = false): Promise<boolean> {
    return await saveWithOutcome(saveAs, asFolder) === 'saved';
  }

  /** `asFolder` solo cuenta con `saveAs`: elige carpeta de proyecto en vez de `.lila` (ADR-027). */
  async function saveWithOutcome(saveAs = false, asFolder = false): Promise<SaveOutcome> {
    if (adapter === null) return 'cancelled';
    // #522: an export (or another save, open or tab switch) holds the file lock; say so.
    if (ioLock.current) { setIoError(S.app.guardadoOcupado); return 'cancelled'; }
    // #1043: an open table cell is not committed here: nothing is saved, and the table says why.
    // «Save and continue» goes back to the cell: its own dialog would hide the reason.
    if (guardadoRetenido(() => flushSync(() => setPendingAction(null)))) return 'cancelled';
    // A value still being typed goes into the file too, on ⌘S and on the close guard (#509).
    confirmarEdicion();
    // Guardar reescribe `model.bpmn` en disco: con pérdida pasa por el mismo diálogo que
    // exportar y no toca el archivo hasta que el usuario lo acepta (LILA-192). Cancelar
    // devuelve `false`, que es lo que el cierre de Electron lee como «no se guardó» y le hace
    // cancelar el cierre: la ventana sigue abierta con el diálogo delante, sin nada perdido.
    if (!await aceptaPerdida('guardar')) return 'cancelled';
    // #819: after a reload whose kept entries did not all come back, every Save (Save as, «Save
    // and continue» and the download fallback included) asks before writing a file without them.
    // Before the lock, like the loss dialog: the Save button stays enabled and gets the focus back.
    const id = projectId;
    const faltan = await adapter.missingKeptEntries?.(id);
    if (faltan !== undefined && (faltan.entries.length > 0 || faltan.objects > 0)) {
      if (!await new Promise<boolean>((resolve) => { respuestaFaltantes.current = resolve; setFaltantes(faltan); })) return 'cancelled';
      adapter.acceptMissingKeptEntries?.(id);
    }
    // #535: something started in the same task may have taken the lock during that await.
    const soltar = tomarIoLock();
    if (soltar === null) { setIoError(S.app.guardadoOcupado); return 'cancelled'; }
    setIoError(null);
    try {
      const { doc: instantanea, revision: revisionGuardada } = await snapshotConRevision();
      // #794: a map the canvas edited gets `revision + 1` here, once per save (RM-02 § 2.1).
      const leido = mapasAlGuardar(instantanea);
      // Un guardado normal en modo suelto escribe SOLO el `.bpmn` (`diagramOnly`, LILA-206): los
      // escenarios y las corridas siguen sin estar en disco. El token guardado avanza entonces
      // únicamente en la revisión del modelo y conserva los escenarios/corridas que SÍ estaban
      // guardados; con el token completo, editar un escenario y pulsar ⌘S dejaba el pie en
      // «Guardado» y la guardia de cierre dejaba salir sin escribirlo (LILA-208, hallazgo 2 del QA).
      // A loose diagram that grew a second process (#498) is saved whole, as a new destination
      // (`DesktopStore`): it is no longer a diagram-only save.
      const repositorio = (leido.processes?.length ?? 0) > 0 || leido.formatVersion === 3;
      // #613: saved as a project, a loose diagram becomes its `model.bpmn` (`proyectoDeSuelto`).
      const deSuelto = suelto && (saveAs || repositorio);
      const doc = deSuelto ? proyectoDeSuelto(leido) : leido;
      const previo: readonly [string, readonly [readonly [string, string, number, Record<string, number>, string[]]]] | null =
        suelto && !saveAs && !repositorio && savedToken !== '' ? JSON.parse(savedToken) : null;
      // From the session, not from `doc` (#1033): a version 1 document holds no process slug or name.
      const partes = partesDelToken(revisionGuardada);
      const token = repositoryToken(doc.id, previo === null ? partes
        : partes.map((p) => ({ ...p, scenarioRevisions: previo[1][0][3], runIds: previo[1][0][4] })));
      let informe = null as WriteReport | null;
      const saved = await adapter.saveProject(doc, { saveAs, ...(asFolder ? { asFolder: true } : {}), onReport: (report) => { informe = report; } });
      if (saved === null) return 'cancelled';
      // #940: the browser copies what the file keeps in the background; if that failed, it is said once.
      void adapter.recoveryNotice?.(doc.id).then((aviso) => { if (aviso !== null) setIoError((e) => (e === null ? aviso : `${e} · ${aviso}`)); });
      // A version 1 save: its old `processes/<slug>/` is no longer its own (#517). A diagram-only one has none.
      const enProcesos = formatVersionOf(doc) !== 1 && !(suelto && !saveAs && !repositorio);
      slugsEnDisco.current = new Set(enProcesos ? processesOf(doc).map((p) => p.slug) : []);
      // «Guardar como» crea el proyecto completo en la carpeta elegida: deja de ser suelto.
      if (saveAs || repositorio) setSuelto(false);
      if (deSuelto) {
        // What was written, from now on: the canvas file and every process are the project's model.bpmn.
        const viejo = archivo;
        if (viejo !== MODELO_PROYECTO) { setArchivo(MODELO_PROYECTO); setEscenarios((actuales) => escenariosDelProyecto(actuales, viejo)); }
        setProcesos((lista) => lista.map(procesoDelProyecto));
      }
      setSavedToken(token);
      setCatalogoGuardado(catalogToken(doc));
      // #794: the maps as written are the ones in memory from now on (a map edited during the save
      // keeps its edit, at the written revision), and what the next save compares with.
      if (leido !== instantanea && extrasDelRepositorio.current.maps !== undefined) {
        const escritos = new Map((doc.maps ?? []).map((m) => [m.id, m]));
        const antes = new Map((instantanea.maps ?? []).map((m) => [m.id, m]));
        fijarExtras({ ...extrasDelRepositorio.current, maps: extrasDelRepositorio.current.maps.map((m) => {
          const escrito = escritos.get(m.id);
          const previo = antes.get(m.id);
          if (escrito === undefined || previo === undefined || escrito === previo) return m;
          if (m === previo) return escrito;
          return m.revision === previo.revision ? { ...m, revision: escrito.revision } : m;
        }) });
      }
      mapasLeidos.current = new Map((doc.maps ?? []).map((m) => [m.id, m]));
      setMapasGuardados(marcaDeMapas(doc));
      // #1233 (RM-09 § 2.5): the texts just written leave the document as it is now, so a version
      // created during the save keeps its own. A diagram-only save wrote none.
      if (previo === null && doc.versionContents !== undefined) {
        const actuales = extrasDelRepositorio.current as ProjectDocument;
        const sinTextos = withoutSavedVersionContents(actuales, doc);
        if (sinTextos !== actuales) fijarExtras(extrasDe(sinTextos));
      }
      // B puede cerrar antes del siguiente efecto de React; publicar el dirty confirmado.
      const unchanged = token === tokenRef.current && revisionGuardada === revisionRef.current
        && catalogToken(doc) === catalogToken(extrasDelRepositorio.current) && marcaDeMapas(doc) === marcaDeMapas(extrasDelRepositorio.current);
      // #970: typed text that could not go into the file is still to be saved: a close or an open waits for it.
      const pendiente = hayBorradorPendiente();
      adapter.setDirty?.(!unchanged || pendiente);
      // #948: the attached files this save could not write right.
      const adjuntos = informe === null ? null : avisoAdjuntos.current(doc, informe);
      const avisos = [hayFormularioPendiente() ? S.app.formularioSinGuardar : null, adjuntos].filter((texto) => texto !== null);
      if (avisos.length > 0) setIoError(avisos.join(' · '));
      return unchanged ? (pendiente ? 'cancelled' : 'saved') : previo !== null ? 'diagram-only' : 'cancelled';
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); return 'failed'; }
    finally { soltar(); }
  }
  async function activate(raw: ProjectDocument, saved: boolean, expectedToken: string, recarga = false): Promise<boolean> {
    if (modelador === null) return false;
    const doc = readProject(raw);
    // #498: a repository opens on its first process; a version 1 project has no list at all. A
    // repository that lists a single process is still one (#517, item 5): it keeps its name and slug.
    const lista = doc.process !== undefined || (doc.processes?.length ?? 0) > 0 ? processesOf(doc) : [];
    // #762: a process the canvas refuses does not keep the others shut: open on the first it can draw.
    let indice = 0;
    const saltados: string[] = [];
    for (; indice < lista.length - 1; indice++) {
      const ids = await undrawableIds(lista[indice]!.model.xml);
      if (ids.length === 0) break;
      saltados.push(`${lista[indice]!.name}: ${S.lienzo.errorIdsReservados(ids.join(', '))}`);
    }
    const propio = indice === 0 ? doc : lista[indice]!;
    const parsed = await parseBpmn(propio.model.xml, { scenarios: Object.values(propio.scenarios), locale: getLocale() });
    if (expectedToken !== tokenRef.current) throw new Error(S.app.errorProyectoCambio);
    cancelarCorrida();
    volverAlProceso(); // #791: another project opens on its first process.
    if (!await modelador.abrir(propio.model.xml)) return false;
    // #1043: the tables belong to the project being left, and so does a cell still open in them
    // (discarded here): nothing typed there may be written into this one. A reload keeps them.
    if (!recarga) setTablasAbierto(false);
    anunciarCarga(propio.model);
    slugsEnDisco.current = new Set(lista.map((p) => p.slug));
    procesoEnLienzo.current = lista[indice]?.slug;
    setProcesos(lista); setActivo(indice); setRastro(SIN_RASTRO); setAvisoLlamada(null);
    slugsBorrados.current.clear();
    setProjectProblems(doc.problems ?? []);
    const leidos = extrasDe(doc);
    fijarExtras(leidos);
    // #1302: the hidden quality records are said once for each project opened; a reload keeps what there is.
    if (!recarga || doc.id !== projectId) { aperturaActual.current += 1; setApertura(aperturaActual.current); setRegistrosOcultos(hiddenCount(doc)); }
    setCatalogoGuardado(catalogToken(leidos));
    setMapasGuardados(marcaDeMapas(leidos));
    mapasLeidos.current = new Map((leidos.maps ?? []).map((m) => [m.id, m]));
    // #93: the catalog undo is in memory and belongs to the project being left, and so does a
    // version 3 question still up (the desktop menu can open a project behind it): it is cancelled.
    setDeshacerCatalogo(null);
    if (respuestaMejora.current !== null) responderMejora(false);
    idSinLista.current = undefined;
    setSuelto(doc.loose === true);
    setCambioExterno(false); // A notice about the project being left, or the one just reloaded.
    // #92: a `.lila` read with entries this version does not interpret says, once, that the
    // browser's automatic recovery will not carry them (owner decision 4 of #127). Not on the
    // desktop (`window.lila`), whose recovery copy is a `.lila` of its own.
    const avisos = [...saltados, ...(doc.problems ?? []).map((p) => p.encoding ? S.app.avisoCodificacion(p.file, p.encoding.kind, p.encoding.readAs, p.encoding.declared) : S.app.problemaDeArchivo(p.file, localizedReason(p.message, getLocale()))), ...[window.lila === undefined ? tomarAvisoRecuperacion(doc) : null].filter((a) => a !== null)];
    if (avisos.length) setIoError(avisos.join(' · '));
    setProjectId(doc.id); setProjectName(doc.name); setProcesoId(propio.model.id); setArchivo(propio.model.name);
    // Una carpeta sin `*.scenario.json` —un `.bpmn` suelto abierto por doble clic (LILA-072), o
    // una carpeta con el modelo puesto a mano— arranca con el AS-IS por defecto, el mismo de
    // «Nuevo», en vez de dejar el pie con un «escenario desconocido» que el usuario no provocó.
    // #581: bases first, each followed by what extends it — the engine stores them by file name.
    const scenarios = Object.keys(propio.scenarios).length === 0 ? defaultScenarios(parsed.ir) : ordenarEscenarios(propio.scenarios);
    setComparacion(null); setFallaComparar(null); origenDuplicado.current.clear();
    setEscenarios(scenarios); setScenarioRevisions({ ...propio.scenarioRevisions }); setRuns([...propio.runs]);
    const first = Object.keys(scenarios)[0] ?? 'as-is.scenario.json';
    // #420: the first IR of an opened project is a baseline, not a list of new nodes to seed.
    nodosVistos.current = null; conocidos.current.clear(); sembrados.current.clear();
    setEscenarioId(first); setBaseId(first); setSeleccion(null); setCorrida(null); setIr(parsed.ir); setModo('modelar'); setBienvenida(false);
    setSavedToken(saved ? documentToken(doc) : '');
    return true;
  }

  // Autosave (#459): a dirty document goes to main as a `.lila` 5 s after its first unsaved
  // change, then at most every 5 s while it stays dirty — a throttle, not a debounce, so steady
  // editing still gets copied. Main deletes the copy by itself when the document is clean again.
  // Only the desktop bridge has it.
  const autoguardado = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  // #794: the recovery copy holds the maps as a save would write them.
  const mapasAlGuardarRef = useRef(mapasAlGuardar);
  mapasAlGuardarRef.current = mapasAlGuardar;
  useEffect(() => {
    if (!dirty || modelador === null || window.lila?.writeRecovery === undefined) {
      if (autoguardado.current !== null) clearTimeout(autoguardado.current);
      autoguardado.current = null;
      return;
    }
    if (autoguardado.current !== null) return; // The pending write will carry this change too.
    const copiar = (): void => {
      // A tab switch, save or open in progress has the canvas and `procesos` out of step (QA of
      // #511, nit 8): wait for it instead of copying process B's diagram into process A's slot.
      if (ioLock.current) { autoguardado.current = setTimeout(copiar, 500); return; }
      autoguardado.current = null;
      void snapshotRef.current().then((doc) => window.lila?.writeRecovery?.(encodeProject(mapasAlGuardarRef.current(doc)))).catch(() => {});
    };
    autoguardado.current = setTimeout(copiar, AUTOGUARDADO_MS);
    // `carga`: a copy that a process switch discarded (#973) is made again.
  }, [currentToken, marcaCatalogo, marcaMapas, dirty, modelador, carga]);
  useEffect(() => () => { if (autoguardado.current !== null) clearTimeout(autoguardado.current); }, []);
  const sessionRestored = useRef(false);
  useEffect(() => {
    if (modelador === null || sessionRestored.current) return;
    sessionRestored.current = true;
    const doc = adapter?.restoreSession?.();
    if (!doc) return;
    // Nothing else runs before the first canvas, so the lock is free here.
    const soltar = tomarIoLock();
    if (soltar === null) return;
    const token = tokenRef.current; // Before the wait: an edit made meanwhile is not replaced.
    void (async () => {
      // #940: `presentEntries` has the attachments only once they are read back (2 s at most).
      if (doc.catalog?.some((o) => attachmentOf(o) !== null)) await adapter?.missingKeptEntries?.(doc.id);
      await activate(doc, true, token);
    })()
      .catch((error: unknown) => setIoError(error instanceof Error ? error.message : String(error)))
      .finally(soltar);
  }, [modelador, adapter]);

  /**
   * Activates what Open, Open recent, a double-click or Import BPMN… just read. The adapter took it
   * as the active project when it read it; if it does not open (it does not parse), the adapter goes
   * back to the project still on the canvas, or its Save would fail with E-PROYECTO-DISTINTO
   * (QA of #593).
   */
  async function activarLeido(doc: ProjectDocument, beforeToken: string): Promise<void> {
    let abierto = false;
    try { abierto = await activate(doc, true, beforeToken); } finally { if (!abierto) adapter?.undoOpen?.(); }
  }

  async function projectAction(kind: ProjectAction, confirmed = false): Promise<void> {
    // QA de #258: el diálogo de pérdida es modal para el ratón, pero Cmd+O/Cmd+N —y en Electron
    // los aceleradores del menú nativo— llegan igual por `window`. Sin esta puerta, abrir otro
    // proyecto mientras el diálogo espera cambiaba el documento por debajo y lo dejaba pidiendo
    // permiso para perder referencias que ya no son de este archivo. Es la ref y no el estado:
    // el `onClick` de «Guardar y continuar» quedó cerrado sobre el render en el que el diálogo
    // aún estaba abierto, y con el estado se bloquearía a sí mismo.
    if (adapter === null || modelador === null || ioLock.current || respuestaPerdida.current !== null) return;
    if (dirty && !confirmed) { setPendingAction(kind); return; }
    const beforeToken = tokenRef.current;
    recordarFocoLienzo();
    const soltar = tomarIoLock();
    if (soltar === null) return;
    setIoError(null); cancelarCorrida();
    try {
      if (kind === 'open' || kind === 'openFile') {
        const doc = await adapter.openProject(kind === 'openFile' ? { fileOnly: true } : undefined);
        if (doc) await activarLeido(doc, beforeToken); return;
      }
      if (typeof kind === 'object' && 'lanzado' in kind) {
        const doc = await adapter.openHandle?.(kind.lanzado) ?? null;
        if (doc) await activarLeido(doc, beforeToken);
        return;
      }
      if (typeof kind === 'object' && 'ejemplo' in kind) {
        // #458, QA of #505 (S2c, N3): forget the adapter's previously active folder/document so
        // the next «Save» treats this pathless project as a first save instead of comparing its
        // id against whatever was active before (E-PROYECTO-DISTINTO) — but only AFTER `activate`
        // succeeds. Forgetting first and then failing (`modelador.abrir` returning false) left the
        // old project on screen with the adapter's folder already gone, so the next ⌘S would have
        // asked «Save as» instead of saving it in place.
        const activado = await activate(proyectoDeEjemplo(kind.ejemplo), true, beforeToken);
        if (activado) adapter.forget?.();
        return;
      }
      if (typeof kind === 'object') {
        const doc = await adapter.openRecent?.(kind.recent, kind.file);
        if (doc) await activarLeido(doc, beforeToken);
        else if (doc === null) setIoError(S.app.errorRecienteAusente);
        return;
      }
      let data: { xml: string; name: string; encoding?: EncodingNote } = { xml: newModelXml(), name: 'model.bpmn' };
      if (kind === 'bpmn') {
        // File → Import BPMN… (#591). A `.bpmn` the desktop dialog authorized opens where it is,
        // through the same door as a double-click (`openRecent` with its `file`, a loose diagram);
        // anything else comes back as its text.
        const elegido = await adapter.importBpmn?.() ?? null;
        if (elegido === null) return;
        if ('dir' in elegido) {
          const doc = await adapter.openRecent?.(elegido.dir, elegido.file);
          if (doc) await activarLeido(doc, beforeToken);
          return;
        }
        data = elegido;
      }
      const parsed = await parseBpmn(data.xml, { locale: getLocale() });
      await modelador.comprobar?.(data.xml);
      const doc: ProjectDocument = { version: 1, id: crypto.randomUUID(), name: kind === 'new' ? S.app.proyectoNuevo : data.name.replace(/\.(bpmn|xml)$/i, ''),
        model: { id: parsed.ir.id, name: 'model.bpmn', xml: data.xml, revision: 0 },
        scenarios: defaultScenarios(parsed.ir), scenarioRevisions: {}, runs: [],
        // #726: said like any other problem of a file that was read.
        ...(data.encoding ? { problems: [{ file: data.name, message: '', encoding: data.encoding }] } : {}) };
      // An imported file is not a project yet: like a gallery example it opens with no file
      // behind it, and the first Save asks where (no folder dialog, no download up front).
      if (kind === 'bpmn') { if (await activate(doc, true, beforeToken)) adapter.forget?.(); return; }
      const created = await adapter.createProject(doc);
      if (created) await activate(created, true, beforeToken);
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      // An unreadable or non-BPMN import says so like any diagram that does not open (#591).
      setIoError(kind === 'bpmn' ? S.app.errorAbrirDiagrama(mensaje) : mensaje);
    }
    finally {
      soltar();
      if (enfocarTrasRecarga.current) setFocoPendiente((n) => n + 1);
    }
  }

  /**
   * #539: an agent rewrote the open project on disk (main's watcher, `projectWatcher.ts`). Clean,
   * it reloads at once; with unsaved changes it asks first (`cambioExterno`). «Keep mine» only
   * dismisses: the next save still meets `E-CAMBIO-EXTERNO`, as it did before there was a watcher.
   */
  const alCambiarFueraRef = useRef<() => void>(() => undefined);
  alCambiarFueraRef.current = () => {
    if (dirty) { setCambioExterno(true); return; }
    void recargar();
  };
  useEffect(() => adapter?.onExternalChange?.(() => alCambiarFueraRef.current()), [adapter]);

  /**
   * Reads the open project again through the same door as Open, keeping the mode, the process on
   * the canvas and the scenario in use when they are still there. A save, open or dialog in progress
   * goes first; the change is looked at again when it is over. `enfocar`: it came from the notice's
   * button, which goes away with it, so the focus goes to the canvas instead of falling to `body`.
   */
  async function recargar(enfocar = false): Promise<void> {
    setCambioExterno(false);
    if (adapter?.reload === undefined || modelador === null) return;
    if (ioLock.current || respuestaPerdida.current !== null || pendingAction !== null) {
      setTimeout(() => alCambiarFueraRef.current(), 500);
      return;
    }
    const slug = procesos[activo]?.slug;
    const escenario = escenarioId;
    const base = baseId;
    const modoPrevio = modo;
    // Every selected element by id, one or several (#568).
    const elegidos = (serviciosDe(modelador)?.selection.get() ?? []).map((el) => el.id);
    const beforeToken = tokenRef.current;
    recordarFocoLienzo();
    const soltar = tomarIoLock();
    if (soltar === null) return;
    setIoError(null); cancelarCorrida();
    try {
      const raw = await adapter.reload();
      // Deleted on disk: `openRecent` already took it off the recents, and says so.
      if (raw === null) { setIoError(S.app.errorRecienteAusente); return; }
      // #948: not drawn, not open: the next save is still of the document on screen.
      let abierto = false;
      try { abierto = await activate(raw, true, beforeToken, true); } finally { if (!abierto) adapter.undoOpen?.(); }
      if (!abierto) return;
      const doc = readProject(raw);
      const lista = (doc.processes?.length ?? 0) > 0 ? processesOf(doc) : [];
      const indice = slug === undefined ? -1 : lista.findIndex((p) => p.slug === slug);
      if (indice > 0 && !await cargarProceso(lista, indice)) return;
      const escenarios = indice > 0 ? lista[indice]!.scenarios : doc.scenarios;
      if (escenario in escenarios) setEscenarioId(escenario);
      if (base in escenarios) setBaseId(base);
      setModo(modoPrevio); // `activate` goes back to Model, as an Open does; a reload stays put.
      // The import made new elements: select the same ids in them, so the properties panel and the
      // quick view show (and edit) the reloaded elements, not the ones from before (QA of #539).
      // `seleccionar` leaves out an id that is gone or not on the plane on screen (#568).
      if (elegidos.length > 0) modelador.seleccionar?.(elegidos);
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
    finally {
      soltar();
      if (enfocar) enfocarTrasRecarga.current = true;
      if (enfocarTrasRecarga.current) setFocoPendiente((n) => n + 1);
    }
  }
  /**
   * The canvas is `inert` while `ioBusy` (QA round 2 of #551): focusing it from `recargar` itself
   * fails silently, so it is focused once the render that lifts `inert` has been committed. Set by
   * the notice's «Reload», and by `recordarFocoLienzo` when an open or an automatic reload starts
   * with the focus on the canvas: the import replaces the canvas's `svg`, and the focus with it.
   */
  const enfocarTrasRecarga = useRef(false);
  // Bumped when the operation ends, so the effect runs even if React batched `ioBusy`'s true and
  // false into one render (then `ioBusy` alone would not change).
  const [focoPendiente, setFocoPendiente] = useState(0);
  function recordarFocoLienzo(): void {
    if (document.activeElement?.closest('.djs-container') != null) enfocarTrasRecarga.current = true;
  }
  useEffect(() => {
    if (ioBusy || !enfocarTrasRecarga.current) return;
    enfocarTrasRecarga.current = false;
    modelador?.enfocar?.();
  }, [ioBusy, focoPendiente, modelador]);
  return { guardar, saveWithOutcome, activate, projectAction, recargar, mapasAlGuardar };
}

/** What arrives from outside: a path, a launched file, the recovery offer. Called where the first of them was. */
export function useAbrirDesdeFuera(de: {
  readonly S: Strings;
  readonly modelador: Modelador | null;
  readonly adapter: Adaptador;
  readonly tokenRef: React.MutableRefObject<string>;
  readonly setIoError: Fijar<string | null>;
  readonly ioLock: React.MutableRefObject<object | null>;
  readonly tomarIoLock: () => (() => void) | null;
  readonly respuestaPerdida: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly pendingAction: ProjectAction | null;
  readonly bienvenida: boolean;
  readonly setBienvenida: Fijar<boolean>;
  readonly setRecientes: Fijar<readonly Recent[]>;
  readonly activate: (raw: ProjectDocument, saved: boolean, expectedToken: string) => Promise<boolean>;
  readonly projectAction: (kind: ProjectAction) => Promise<void>;
}): void {
  const {
    S, modelador, adapter, tokenRef, setIoError, ioLock, tomarIoLock, respuestaPerdida, pendingAction,
    bienvenida, setBienvenida, setRecientes, activate, projectAction,
  } = de;
  /** `.bpmn` que llegó antes de que el lienzo estuviera listo; lo abre `abrirRuta` (LILA-072). */
  const rutaPendiente = useRef<OpenPathRequest | null>(null);
  /** #572: the same for a `.lila` the installed PWA was launched with; `abrirLanzado` opens it. */
  const lanzadoPendiente = useRef<FileSystemFileHandle | null>(null);
  /**
   * Abrir un `.bpmn` por asociación de archivo (LILA-072) y arranque en frío (LILA-074), o un
   * `.lila` por la misma puerta (issue #378): main captura la ruta —doble clic, `open-file` de
   * macOS, argumento de línea de comandos—, autoriza su carpeta y la entrega por
   * `pendingOpenPath()` (lo que llegó antes de que la ventana pudiera recibirla; se consume una
   * vez) o por `onOpenPath` (con la app ya corriendo). Las dos entran por la MISMA puerta que
   * «Abrir reciente», la única que abre una carpeta ya autorizada sin selector, llevando
   * `ruta.file` CUANDO existe: se abre EL `.bpmn` pulsado, no un `model.bpmn` fijo. `ruta.file` NO
   * existe para un `.lila` (`ruta.dir` es entonces la ruta del propio archivo, no una carpeta que
   * recorrer — ver el JSDoc de `OpenPathRequest` en `bridge.ts`) y no debe reenviarse: forwarding
   * incondicional dejaba `DesktopStore.activeModelFile` con un nombre `.lila`, y el siguiente
   * guardado normal reventaba en `lila:writeProject`/`requireBpmnName`.
   * ponytail: la carpeta del archivo sigue siendo el proyecto (escenarios y corridas salen de
   * ahí); un `.bpmn` suelto abre como proyecto sin escenarios y se coloca con «Guardar como».
   */
  function abrirRuta(ruta: OpenPathRequest): void {
    // El lienzo aún no existe: `projectAction` no haría nada y la ruta se perdería (hallazgo 3 del
    // QA). Se guarda y la abre el efecto de abajo en cuanto haya modelador.
    if (modelador === null) { rutaPendiente.current = ruta; return; }
    // Con una E/S en curso o el diálogo de cambios sin guardar abierto, `projectAction` saldría en
    // silencio o pisaría la acción pendiente (hallazgos 4 y 5): mejor decirlo — el banner se pinta
    // también dentro del diálogo. Sin `ruta.file` (un `.lila`), `ruta.dir` YA es la ruta completa
    // del archivo pulsado (ver el JSDoc de `OpenPathRequest` en `bridge.ts`): se le recorta a solo
    // el nombre, igual que el `.bpmn` de al lado, en vez de mostrar la ruta entera en el aviso.
    if (ioLock.current || pendingAction !== null) {
      setIoError(S.app.errorAbrirOcupado(ruta.file ?? ruta.dir.split(/[\\/]/).pop() ?? ruta.dir));
      return;
    }
    void projectAction(ruta.file === undefined ? { recent: ruta.dir } : { recent: ruta.dir, file: ruta.file });
  }
  const abrirRutaRef = useRef(abrirRuta);
  abrirRutaRef.current = abrirRuta;

  /**
   * #572 (ADR-031): a `.lila` double-clicked in the system opens the installed PWA, which hands it
   * over through `window.launchQueue` (the manifest's `file_handlers`). It goes through the same
   * door as Open — `projectAction`, unsaved-changes prompt included. Before the canvas exists it
   * waits like `rutaPendiente`; while the dialog of unsaved changes is up it says so, like a
   * double-click on the desktop; while another open or save holds the lock (the session restored
   * at startup, typically) it waits for it instead, since that is no choice the user made.
   */
  function abrirLanzado(handle: FileSystemFileHandle, intentos = 0): void {
    if (modelador === null) { lanzadoPendiente.current = handle; return; }
    if (pendingAction !== null) { setIoError(S.app.errorAbrirOcupado(handle.name)); return; }
    if (ioLock.current || respuestaPerdida.current !== null) {
      // Up to 30 s (a save dialog left open, a slow restore); then say so instead of waiting forever.
      if (intentos >= 100) { setIoError(S.app.errorAbrirOcupado(handle.name)); return; }
      setTimeout(() => abrirLanzadoRef.current(handle, intentos + 1), 300);
      return;
    }
    void projectAction({ lanzado: handle });
  }
  const abrirLanzadoRef = useRef(abrirLanzado);
  abrirLanzadoRef.current = abrirLanzado;
  useEffect(() => {
    // Chromium calls the consumer for every launch, also a plain one with no files.
    (window as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ files }) => {
      const handle = files.find((f): f is FileSystemFileHandle => f.kind === 'file');
      if (handle !== undefined) abrirLanzadoRef.current(handle);
    });
  }, []);
  useEffect(() => {
    const handle = lanzadoPendiente.current;
    if (modelador === null || handle === null) return;
    lanzadoPendiente.current = null;
    abrirLanzadoRef.current(handle);
  }, [modelador]);

  /** The autosave copy the user chose to restore (#459), waiting for the canvas like `rutaPendiente`. */
  const copiaPendiente = useRef<Copia | null>(null);
  /**
   * Opens the recovery copy DIRTY and with no file behind it (`saved = false`, and the store has
   * no folder yet on this launch): the first Save goes through «Save as», so the user's own file is
   * never overwritten without them choosing it.
   * ponytail: the copy does not remember where the project came from, so Save cannot go back to
   * it; upgrade path: store the source path in the copy and re-authorize it in main on restore.
   */
  function restaurarCopia(copia: Copia): void {
    if (modelador === null) { copiaPendiente.current = copia; return; }
    // An open or save the user started while main was still handing the copy over goes first.
    const soltar = tomarIoLock();
    if (soltar === null) { setTimeout(() => restaurarCopiaRef.current(copia), 300); return; }
    // The copy does not say which measurement files its source cannot read (#967): main does.
    void (async () => {
      // Nor hold what the session could not read and was repaired since (#1191).
      const leida = readRecovery(copia.bytes, copia.versions);
      const reparadas = copia.measurements ?? [];
      const measurements = [...(leida.measurements ?? []), ...reparadas].sort(compareMeasurementFiles);
      if (await activate({ ...leida, ...(reparadas.length > 0 ? { measurements } : {}), ...(copia.problems?.length ? { problems: copia.problems } : {}) }, false, tokenRef.current)) adapter?.restored?.(copia.attachments ?? []);
    })()
      .catch((error: unknown) => {
        setIoError(S.app.errorCopiaRecuperacion(error instanceof Error ? error.message : String(error)));
        // An unreadable copy must not come back on every launch: a clean document makes main
        // delete it (the offer is answered by now). The welcome screen takes the startup's place.
        adapter?.setDirty?.(false);
        setBienvenida(true);
      })
      .finally(soltar);
  }
  const restaurarCopiaRef = useRef(restaurarCopia);
  restaurarCopiaRef.current = restaurarCopia;
  useEffect(() => {
    const abrir = (ruta: OpenPathRequest): void => abrirRutaRef.current(ruta);
    const lila = window.lila;
    const unsubscribe = lila?.onOpenPath(abrir);
    if (lila !== undefined) void (async () => {
      // The recovery offer comes first (#459). `pendingOpenPath` is still asked for: it is the
      // handshake that lets main forward later double-clicks. A file double-clicked on this same
      // launch then meets the restore in progress and says so (`errorAbrirOcupado`).
      const copia = await lila.takeRecovery?.().catch(() => null) ?? null;
      if (copia !== null) restaurarCopiaRef.current(copia);
      const ruta = await lila.pendingOpenPath();
      if (ruta !== null) abrir(ruta); else if (copia === null) setBienvenida(true);
    })();
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (bienvenida) void adapter?.listRecents?.().then(setRecientes).catch(() => setRecientes([]));
  }, [bienvenida, adapter]);
  // Before the pending path below: the restore takes the I/O lock first.
  useEffect(() => {
    const copia = copiaPendiente.current;
    if (modelador === null || copia === null) return;
    copiaPendiente.current = null;
    restaurarCopiaRef.current(copia);
  }, [modelador]);
  useEffect(() => {
    const ruta = rutaPendiente.current;
    if (modelador === null || ruta === null) return;
    rutaPendiente.current = null;
    abrirRutaRef.current(ruta);
  }, [modelador]);
}
