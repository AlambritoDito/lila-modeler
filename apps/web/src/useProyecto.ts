/**
 * #1093: the project — the document, its catalog, its maps, the undo of a catalog change and the
 * tokens behind Unsaved — out of `App.tsx` (step 3 of its split, design 4.8). Four pieces and not
 * one so that the state, the change token and the version 3 question stay where `App.tsx` had them:
 * `useOperacionesDeProyecto` is given what the canvas side of `App.tsx` holds, so it is called later.
 * The dialogs stay drawn by `App.tsx`.
 */
import { useEffect, useRef, useState } from 'react';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { applyCatalogEdits, createMap, deleteMap, deleteProcessVersions, detachProcess, mapIndex, updateMap, withoutPoolLinksTo, newProcessId, nextScenarioRevisions, processesOf, processSlug, withProcesses, type CatalogBatchResult, type CatalogEdit, type CatalogEditsResult, type CatalogObject, type CatalogOperationResult, type MapDocument, type ProcessDocument } from '@lila-modeler/engine/project';
import type { ProcessIR } from '@lila-modeler/engine';
import { attemptDeleteOrphan, motivoDelModelo, rewrittenProcesses, type OrphanAttempt, type OrphanStatement, type ReferenceChanges } from './catalogDelete';
import { confirmUpgrade, type UpgradeQuestion } from './catalogUpgrade';
import { editedMapsSince, editedSince, measurementUndo, nextCatalogUndo, qualityEditedSince, undoCatalogChange, undoRefusal, withoutUndoRefusal, type CatalogUndoEntry } from './catalogUndo';
import { useBorradorPendiente, hayBorradorDeMapa } from './edicionEnCurso';
import { getLocale, type Locale } from './i18n';
import type { VerboPerdida } from './ids';
import type { Busy } from './kpiWrite';
import { etiquetasDeUsos } from './mapa/MapNodePanel';
import type { Modelador } from './Modeler';
import { conIds } from './procesoIds';
import { catalogToken, defaultScenarios, mapsToken, measurementsToken, newModelXml, qualityToken, repositoryToken, tokenPart, versionsToken, type ProcessTokenPart, type projectStore } from './project';
import type { ProjectDocument, StoredRun } from './store/ProjectStore';
import type { Strings } from './strings.types';
import type { Rastro } from './trail';
import type { Escenarios } from './App';
import { processVersionIds } from './versiones/DeleteProcessVersions';

/** #794: a serial per map object, so the change state sees a map the canvas edited (same id and revision, new object). */
const serieDeMapas = new WeakMap<MapDocument, number>();
let ultimaSerieDeMapa = 0;
/**
 * #794: `mapsToken` plus each map's object: a command of the map canvas stores a new object at the
 * same revision (RM-02 § 2.1: the save gives it `revision + 1`), and undoing back to the map as read
 * stores that very object again, so the document is clean again. #959: the KPI measurement files too
 * (`measurementsToken`), and #1233: the version cards (`versionsToken`).
 */
export function marcaDeMapas(doc: Pick<ProjectDocument, 'maps' | 'measurements' | 'versions' | 'quality' | 'qualityRecords'>): string {
  const serie = (m: MapDocument): number => { let n = serieDeMapas.get(m); if (n === undefined) { n = ++ultimaSerieDeMapa; serieDeMapas.set(m, n); } return n; };
  return `${mapsToken(doc)}${(doc.maps ?? []).map(serie).join(',')}${measurementsToken(doc)}${versionsToken(doc)}${qualityToken(doc)}`;
}

/** #92: what a document holds beyond its processes, which the app carries as it is (`extrasDelRepositorio`). */
export type ExtrasRepositorio = Pick<ProjectDocument, 'formatVersion' | 'catalog' | 'limits' | 'maps' | 'measurements' | 'versions' | 'versionContents' | 'quality' | 'qualityRecords'>;

/** The version 3 mark, the catalog and the `limits` of `doc`, the ones it has. */
export function extrasDe(doc: ExtrasRepositorio): ExtrasRepositorio {
  return {
    ...(doc.formatVersion !== undefined ? { formatVersion: doc.formatVersion } : {}),
    ...(doc.catalog !== undefined ? { catalog: doc.catalog } : {}),
    ...(doc.limits !== undefined ? { limits: doc.limits } : {}),
    ...(doc.quality !== undefined ? { quality: doc.quality } : {}),
    ...(doc.qualityRecords !== undefined ? { qualityRecords: doc.qualityRecords } : {}),
    ...(doc.maps !== undefined ? { maps: doc.maps } : {}),
    ...(doc.measurements !== undefined ? { measurements: doc.measurements } : {}),
    ...(doc.versions !== undefined ? { versions: doc.versions } : {}),
    ...(doc.versionContents !== undefined ? { versionContents: doc.versionContents } : {}),
  };
}

type Fijar<T> = React.Dispatch<React.SetStateAction<T>>;

/** The state of the project's document. Called where `projectId` was declared. */
export function useProyecto(S: Strings) {
  const [projectId, setProjectId] = useState('demo-pedido');
  /**
   * #970: which opened document this is. A copy of a project has its id, so the id cannot tell a dialog
   * that another one was opened under it; a reload of the same file keeps the number. The ref moves
   * with `extrasDelRepositorio`, for the writes; the state, with the render.
   */
  const aperturaActual = useRef(0);
  const [apertura, setApertura] = useState(0);
  const [projectName, setProjectName] = useState<string>(S.app.proyectoDemo);
  const [savedToken, setSavedToken] = useState(() => repositoryToken('demo-pedido', [{ slug: processSlug(S.app.proyectoDemo), name: S.app.proyectoDemo, revision: 0, scenarioRevisions: {}, runIds: [] }]));
  const [projectProblems, setProjectProblems] = useState<NonNullable<ProjectDocument['problems']>>([]);
  /**
   * The processes of a repository (ADR-029, #498), `[]` for a one-process project. The active
   * one's entry is only the snapshot of when it was loaded or last left: its live content is the
   * canvas and the scenario/run state below, and `procesoActual()` is what reads it back.
   */
  const [procesos, setProcesos] = useState<ProcessDocument[]>([]);
  const [activo, setActivo] = useState(0);
  /**
   * Slugs a new process must not take (QA of #511): the ones deleted in this session and the
   * folders under `processes/` the store knows are on disk. A deleted process's folder stays, and a
   * new process in it would read the old scenarios and runs back.
   */
  const slugsBorrados = useRef(new Set<string>());
  /** The slugs the project lists on disk, as last opened or saved: `processes/<slug>/` of its own (#517). */
  const slugsEnDisco = useRef(new Set<string>());
  /**
   * #92: what the opened document holds beyond its processes — the version 3 mark, the catalog and
   * the manifest's `limits` — carried into every snapshot, so a save, the autosave and the browser
   * mirror keep them. The catalog pickers change it (#93) through `fijarExtras`: the ref is what
   * `snapshot` reads, the state is what the panel draws.
   */
  const extrasDelRepositorio = useRef<ExtrasRepositorio>({});
  const [extras, setExtras] = useState<ExtrasRepositorio>({});
  function fijarExtras(siguiente: ExtrasRepositorio): void {
    extrasDelRepositorio.current = siguiente;
    setExtras(siguiente);
    // #788: a document that is (or just became) version 3 holds every process id from now on.
    if (siguiente.formatVersion === 3) { setProcesos((lista) => conIds(lista, true)); idSinLista.current ??= newProcessId(); }
  }
  /** #93: `catalogToken` of the catalog as last opened or saved: the change token reads no catalog. */
  const [catalogoGuardado, setCatalogoGuardado] = useState(() => catalogToken({}));
  /** #793: `mapsToken` of the maps as last opened or saved, compared the same way. */
  const [mapasGuardados, setMapasGuardados] = useState(() => marcaDeMapas({}));
  /** #93: «Undo last catalog change», one level (`catalogUndo.ts`); `null` when there is nothing to undo. */
  const [deshacerCatalogo, setDeshacerCatalogo] = useState<CatalogUndoEntry | null>(null);
  /**
   * #788: the process id of the canvas process of a version 3 document with no process list yet (a
   * one-process project upgraded in this session); every listed process holds its own `id`.
   */
  const idSinLista = useRef<string | undefined>(undefined);
  /** Diagrama suelto: un `.bpmn` abierto en una carpeta que no es un proyecto (LILA-072). */
  const [suelto, setSuelto] = useState(false);
  return {
    projectId, setProjectId, aperturaActual, apertura, setApertura, projectName, setProjectName, savedToken, setSavedToken,
    projectProblems, setProjectProblems, procesos, setProcesos, activo, setActivo, slugsBorrados, slugsEnDisco,
    extrasDelRepositorio, extras, fijarExtras, catalogoGuardado, setCatalogoGuardado, mapasGuardados, setMapasGuardados,
    deshacerCatalogo, setDeshacerCatalogo, idSinLista, suelto, setSuelto,
  };
}

/** The change token and `dirty`, the one computation behind Unsaved. Called where the token was. */
export function useSinGuardar(de: {
  readonly projectId: string;
  readonly projectName: string;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly revision: number;
  readonly scenarioRevisions: Record<string, number>;
  readonly runs: StoredRun[];
  readonly extras: ExtrasRepositorio;
  readonly savedToken: string;
  readonly catalogoGuardado: string;
  readonly mapasGuardados: string;
}) {
  const { projectId, projectName, procesos, activo, revision, scenarioRevisions, runs, extras, savedToken, catalogoGuardado, mapasGuardados } = de;
  /** The processes as the change token reads them, the canvas one at `revisionDelLienzo`; without a list, the project's name is the process's, as in `documentToken`. */
  const partesDelToken = (revisionDelLienzo: number): ProcessTokenPart[] => {
    const lienzo = { revision: revisionDelLienzo, scenarioRevisions, runIds: runs.map((r) => r.id) };
    return procesos.length > 0
      ? procesos.map((p, i) => (i === activo ? { slug: p.slug, name: p.name, ...lienzo } : tokenPart(p)))
      : [{ slug: processSlug(projectName), name: projectName, ...lienzo }];
  };
  const currentToken = repositoryToken(projectId, partesDelToken(revision));
  // A value still being typed in an extended attribute also counts as unsaved (#509).
  const borradorPendiente = useBorradorPendiente();
  // A catalog change (#93) is unsaved too: the version 3 mark and the objects are part of the file.
  const marcaCatalogo = catalogToken(extras);
  // And so is a map created, renamed or deleted, or one whose nodes a process delete detached (#793).
  const marcaMapas = marcaDeMapas(extras);
  const dirty = currentToken !== savedToken || marcaCatalogo !== catalogoGuardado || marcaMapas !== mapasGuardados || borradorPendiente;
  const tokenRef = useRef(currentToken);
  tokenRef.current = currentToken;
  return { partesDelToken, currentToken, marcaCatalogo, marcaMapas, dirty, tokenRef };
}

/** #93: the version 3 question. Called where its state was. */
export function usePreguntaMejora() {
  /** #93: the version 3 confirmation (`catalogUpgrade.ts`), answered by the dialog below. */
  // #793: `mapa` when the first map asks it: the same question, worded for a map.
  const [preguntaMejora, setPreguntaMejora] = useState<(UpgradeQuestion & { readonly mapa?: true; readonly quality?: true }) | null>(null);
  const respuestaMejora = useRef<((acepta: boolean) => void) | null>(null);
  const mejoraDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preguntaMejora !== null && !mejoraDialog.current?.open) mejoraDialog.current?.showModal();
  }, [preguntaMejora]);
  function preguntarMejora(pregunta: UpgradeQuestion & { readonly mapa?: true; readonly quality?: true }): Promise<boolean> {
    respuestaMejora.current?.(false);
    return new Promise<boolean>((resolve) => { respuestaMejora.current = resolve; setPreguntaMejora(pregunta); });
  }
  function responderMejora(acepta: boolean): void {
    const resolver = respuestaMejora.current;
    respuestaMejora.current = null;
    mejoraDialog.current?.close();
    setPreguntaMejora(null);
    resolver?.(acepta);
  }
  return { preguntaMejora, respuestaMejora, mejoraDialog, preguntarMejora, responderMejora };
}

/**
 * The operations on the project. Plain functions, no React hook inside: made on every render with
 * that render's values, as the function declarations of `App.tsx` were. Called where `cambiarCatalogo` was.
 */
export function useOperacionesDeProyecto(de: {
  readonly S: Strings;
  readonly modelador: Modelador | null;
  readonly adapter: ReturnType<typeof projectStore>;
  readonly locale: Locale;
  readonly projectId: string;
  readonly projectName: string;
  readonly procesoId: string;
  readonly archivo: string;
  readonly suelto: boolean;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly projectProblems: NonNullable<ProjectDocument['problems']>;
  readonly deshacerCatalogo: CatalogUndoEntry | null;
  readonly catalogoAbierto: boolean;
  readonly currentToken: string;
  readonly carga: number;
  readonly escenarios: Escenarios;
  readonly scenarioRevisions: Record<string, number>;
  readonly runs: StoredRun[];
  readonly revisionRef: React.MutableRefObject<number>;
  readonly cargaRef: React.MutableRefObject<number>;
  readonly ioLock: React.MutableRefObject<object | null>;
  readonly respuestaPerdida: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly extrasDelRepositorio: React.MutableRefObject<ExtrasRepositorio>;
  readonly aperturaActual: React.MutableRefObject<number>;
  readonly idSinLista: React.MutableRefObject<string | undefined>;
  readonly slugsBorrados: React.MutableRefObject<Set<string>>;
  readonly slugsEnDisco: React.MutableRefObject<Set<string>>;
  readonly escenariosVivos: React.MutableRefObject<Escenarios>;
  readonly setIoError: Fijar<string | null>;
  readonly setErrorCatalogo: Fijar<string | null>;
  readonly setProcesos: Fijar<ProcessDocument[]>;
  readonly setActivo: Fijar<number>;
  readonly setSavedToken: Fijar<string>;
  readonly setDeshacerCatalogo: Fijar<CatalogUndoEntry | null>;
  readonly setRastro: Fijar<Rastro>;
  readonly fijarExtras: (siguiente: ExtrasRepositorio) => void;
  readonly tomarIoLock: () => (() => void) | null;
  readonly aceptaPerdida: (verbo: VerboPerdida) => Promise<boolean>;
  readonly preguntarMejora: (pregunta: UpgradeQuestion & { readonly mapa?: true }) => Promise<boolean>;
  readonly alCambiarModelo: () => void;
  readonly confirmarEdicion: () => void;
  readonly cargarProceso: (lista: readonly ProcessDocument[], indice: number, conExtras?: ExtrasRepositorio) => Promise<boolean>;
  readonly volverAlProceso: () => void;
  readonly abrirMapa: (id: string) => boolean;
  readonly sembrar: (ir: ProcessIR) => void;
  readonly sinRastro: () => Rastro;
}) {
  const {
    S, modelador, adapter, locale, projectId, projectName, procesoId, archivo, suelto, procesos, activo,
    projectProblems, deshacerCatalogo, catalogoAbierto, currentToken, carga, escenarios, scenarioRevisions, runs,
    revisionRef, cargaRef, ioLock, respuestaPerdida, extrasDelRepositorio, aperturaActual, idSinLista, slugsBorrados,
    slugsEnDisco, escenariosVivos, setIoError, setErrorCatalogo, setProcesos, setActivo, setSavedToken,
    setDeshacerCatalogo, setRastro, fijarExtras, tomarIoLock, aceptaPerdida, preguntarMejora, alCambiarModelo,
    cargarProceso, volverAlProceso, abrirMapa, sembrar, sinRastro: SIN_RASTRO, confirmarEdicion,
  } = de;
  const slugsOcupados = (): string[] => [...(adapter?.occupiedSlugs?.() ?? []), ...slugsBorrados.current];
  /**
   * #93: the document the catalog operations (#672) are given. They read and write the catalog and
   * the version 3 mark only (create and adopt rewrite no BPMN), so the processes are left out: they
   * stay on the canvas and in `procesos`, and `snapshot` gives them their ids once the document is
   * version 3. Without them a version 2 project reads as version 1 here, which changes nothing:
   * `wouldUpgrade` only asks whether it was version 3 already.
   */
  function documentoDelCatalogo(de: ExtrasRepositorio = extrasDelRepositorio.current): ProjectDocument {
    return { version: 1, id: projectId, name: projectName, model: { id: procesoId, name: archivo, xml: '', revision: 0 },
      scenarios: {}, scenarioRevisions: {}, runs: [], ...de };
  }
  /**
   * #93: applies one catalog operation of the pickers: asks the version 3 question when it upgrades
   * the document, keeps the document before it for «Undo last catalog change», and returns the
   * object, or `null` when nothing changed. A project opened while the question was up is not
   * touched. #825: a catalog import's batch is one change too; it answers the batch.
   */
  async function cambiarCatalogo(operar: (doc: ProjectDocument) => CatalogOperationResult | Promise<CatalogOperationResult>, enPanel?: boolean): Promise<CatalogObject | null>;
  async function cambiarCatalogo(operar: (doc: ProjectDocument) => CatalogBatchResult): Promise<CatalogBatchResult | null>;
  async function cambiarCatalogo(operar: (doc: ProjectDocument) => CatalogOperationResult | CatalogBatchResult | Promise<CatalogOperationResult>, enPanel = false): Promise<CatalogObject | CatalogBatchResult | null> {
    const leidos = extrasDelRepositorio.current;
    const antes = documentoDelCatalogo(leidos);
    // #674: a change from the catalog panel reports its refusal in the panel, behind which the
    // status bar cannot be seen; the pickers keep reporting through `ioError`, as before.
    if (enPanel) setErrorCatalogo(null);
    try {
      const operado = await operar(antes);
      // The pickers only offer changes that rewrite no BPMN (an adoptable id); one that would is
      // refused, before asking anything, rather than applied to a document that holds no processes.
      // Those go through `cambiarCatalogoEnProcesos` (#675), from the catalog panel.
      if (operado.change.processes.length > 0) return null;
      const resultado = await confirmUpgrade(operado, __LILA_VERSION__, preguntarMejora);
      if (resultado === null || extrasDelRepositorio.current !== leidos) return null;
      fijarExtras(extrasDe(resultado.document));
      // #809: a change that changed nothing keeps the entry it would otherwise erase.
      setDeshacerCatalogo((previa) => nextCatalogUndo(previa, antes, resultado));
      return 'object' in resultado ? resultado.object : resultado;
    } catch (e) {
      (enPanel ? setErrorCatalogo : setIoError)(S.catalogo.error(e instanceof Error ? e.message : String(e)));
      return null;
    }
  }
  /**
   * #809: one cell of a catalog tab of the tables view (`applyCatalogEdits`, RM-03 § 10), the
   * catalog panel's path: refused → nothing changes; nothing to write → nothing at all, the undo
   * entry kept; a change → the version 3 question as `cambiarCatalogo` asks it, then one catalog
   * change for «Undo last catalog change». `null` when declined or overtaken by another change.
   * #811: a bulk change of the table is the same call with all its cells: one operation, one undo entry.
   */
  async function editarCeldaCatalogo(ediciones: readonly CatalogEdit[]): Promise<CatalogEditsResult | null> {
    const leidos = extrasDelRepositorio.current;
    const antes = documentoDelCatalogo(leidos);
    const operado = applyCatalogEdits(antes, ediciones);
    if (operado.refusals.length > 0 || !operado.changed || operado.change.processes.length > 0) return operado;
    const resultado = await confirmUpgrade(operado, __LILA_VERSION__, preguntarMejora);
    if (resultado === null || extrasDelRepositorio.current !== leidos) return null;
    fijarExtras(extrasDe(resultado.document));
    setDeshacerCatalogo((previa) => nextCatalogUndo(previa, antes, resultado));
    return resultado;
  }
  /**
   * #675: a catalog operation that may rewrite the BPMN of several processes — a delete (*replace
   * with*, *remove references*) or an adopt of a value that cannot be an id. It is given the whole
   * document, the canvas process read back live, under the file lock. A process that is not on the
   * canvas takes the engine's XML; the canvas one is changed in place, outside its ⌘Z history
   * (`Modelador.referencias`), and its revision goes one up as any other model change. `operar`
   * answers `{ result }`, or anything else when it was refused and nothing is to be applied (an
   * object in use). `null`: cancelled, failed or overtaken by another change.
   */
  async function cambiarCatalogoEnProcesos<R extends { readonly result?: CatalogOperationResult }>(operar: (doc: ProjectDocument) => Promise<R>): Promise<R | null> {
    if (modelador === null) return null;
    const soltar = tomarIoLock();
    if (soltar === null) { setErrorCatalogo(S.catalogo.error(S.app.guardadoOcupado)); return null; }
    setErrorCatalogo(null);
    /** #1050: what was read, to name the process a refusal is about. */
    let documentoLeido: ProjectDocument | undefined;
    try {
      const leidos = extrasDelRepositorio.current;
      const { doc: antes, revision: leida, enLienzo } = await snapshotConRevision();
      documentoLeido = antes;
      const operado = await operar(antes);
      if (operado.result === undefined) return operado;
      const resultado = await confirmUpgrade(operado.result, __LILA_VERSION__, preguntarMejora);
      if (resultado === null || extrasDelRepositorio.current !== leidos || revisionRef.current !== leida) return null;
      const reescritos = await rewrittenProcesses(antes, resultado);
      const slugEnLienzo = processesOf(antes)[enLienzo]?.slug;
      let lista = procesos;
      for (const reescrito of reescritos) {
        if (reescrito.slug === slugEnLienzo) await reescribirLienzo(reescrito.apply, reescrito.after.model.xml);
        else lista = lista.map((p) => (p.slug === reescrito.slug ? { ...p, model: reescrito.after.model } : p));
      }
      if (lista !== procesos) setProcesos(lista);
      fijarExtras(extrasDe(resultado.document));
      setDeshacerCatalogo((previa) => nextCatalogUndo(previa, antes, resultado, reescritos));
      return operado;
    } catch (e) {
      // #1050: one process that cannot be rewritten refuses the whole change: it is named, with why in words.
      const slug = (e as { processSlug?: string }).processSlug;
      const proceso = documentoLeido === undefined ? undefined : processesOf(documentoLeido).find((p) => p.slug === slug);
      setErrorCatalogo(S.catalogo.error(proceso !== undefined
        ? S.catalogo.procesoRechazado(proceso.name, motivoDelModelo(e, proceso.model.xml, locale, S.catalogo))
        : e instanceof Error ? e.message : String(e)));
      return null;
    } finally { soltar(); }
  }
  /** #675: the canvas process with `cambios` applied in place; a canvas that cannot do that loads `xml` instead. */
  async function reescribirLienzo(cambios: ReferenceChanges, xml: string | undefined): Promise<void> {
    if (modelador?.referencias !== undefined) modelador.referencias(cambios);
    else if (xml !== undefined) await modelador?.abrir(xml);
    alCambiarModelo();
  }
  /**
   * #93: «Undo last catalog change»: the catalog as it was before it; the version 3 mark stays.
   * #675: a change that rewrote processes is undone in all of them: the ones not on the canvas go
   * back to the BPMN they had, the canvas one gets its references back in place. Refused, naming
   * it, while a process that is not on the canvas was edited after the change.
   */
  /** Answers whether the change was undone (#809: the table announces it). */
  async function deshacerCambioCatalogo(): Promise<boolean> {
    const entrada = deshacerCatalogo;
    if (entrada === null) return false;
    // #1164: a name still being typed on a map (the native menu takes no focus) is an edit: written first.
    if (hayBorradorDeMapa()) confirmarEdicion();
    const avisar = catalogoAbierto ? setErrorCatalogo : setIoError;
    const rechazar = (texto: string): false => { avisar(undoRefusal(S.catalogo.error(texto))); return false; };
    const retirarRechazo = (): void => { setIoError(withoutUndoRefusal); setErrorCatalogo(withoutUndoRefusal); };
    // RM-07 § 10.4: a map the change rewrote and edited since would lose that edit.
    const mapas = editedMapsSince(documentoDelCatalogo(), entrada);
    if (mapas.length > 0) return rechazar(S.catalogo.deshacerMapaEditado(mapas.map((m) => m.name)));
    // #1300: a quality record written again since would lose that edit.
    const reescritas = qualityEditedSince(documentoDelCatalogo(), entrada);
    if (reescritas.length > 0) { avisar(undoRefusal(S.calidad.host.undoEdited(reescritas))); return false; }
    if (entrada.change.processes.length === 0) {
      fijarExtras(extrasDe(undoCatalogChange(documentoDelCatalogo(), entrada)));
      setDeshacerCatalogo(null);
      retirarRechazo();
      return true;
    }
    if (modelador === null) return false;
    const soltar = tomarIoLock();
    if (soltar === null) { avisar(S.catalogo.error(S.app.guardadoOcupado)); return false; }
    try {
      const { doc: actual, enLienzo } = await snapshotConRevision();
      const slugEnLienzo = processesOf(actual)[enLienzo]?.slug;
      // A process edited since, and not on the canvas, would lose that edit to the snapshot.
      const editados = editedSince(actual, entrada, slugEnLienzo);
      if (editados.length > 0) return rechazar(S.catalogo.deshacerEditado(editados.map((p) => p.name).join(', ')));
      const restaurado = undoCatalogChange(actual, entrada);
      const previos = new Map(processesOf(restaurado).map((p) => [p.slug, p]));
      let lista = procesos;
      for (const { slug } of entrada.change.processes) {
        const previo = previos.get(slug);
        if (previo === undefined) continue; // A process deleted since.
        if (slug === slugEnLienzo) await reescribirLienzo(entrada.rewritten?.get(slug)?.revert ?? new Map(), previo.model.xml);
        else lista = lista.map((p) => (p.slug === slug ? { ...p, model: previo.model } : p));
      }
      if (lista !== procesos) setProcesos(lista);
      fijarExtras(extrasDe(restaurado));
      setDeshacerCatalogo(null);
      retirarRechazo();
      return true;
    } catch (e) {
      avisar(S.catalogo.error(e instanceof Error ? e.message : String(e)));
      return false;
    } finally { soltar(); }
  }
  /** #968: the one write of the board, as any catalog change: unsaved, autosaved and one undo step. */
  function borrarMedicionesSinKpi(visto: OrphanStatement): OrphanAttempt {
    const antes = documentoDelCatalogo();
    const hecho = attemptDeleteOrphan(antes, aperturaActual.current, visto);
    if (hecho.state === 'deleted') {
      fijarExtras(extrasDe(hecho.result.document));
      setDeshacerCatalogo((previa) => nextCatalogUndo(previa, antes, hecho.result));
    }
    return hecho;
  }
  /**
   * #970: the document the measurement writes read: the processes, to know a place, and the files that
   * could not be read, so that none is written over. A one-process project without a list has one too.
   */
  function documentoDeMediciones(): ProjectDocument {
    const base = { ...documentoDelCatalogo(), problems: projectProblems };
    const uno: ProcessDocument = { ...(idSinLista.current !== undefined ? { id: idSinLista.current } : {}), slug: processSlug(projectName), name: projectName,
      model: base.model, scenarios: {}, scenarioRevisions: {}, runs: [] };
    return withProcesses(base, procesos.length > 0 ? procesos : [uno]);
  }
  /**
   * #970: one write of a KPI's measurements (`kpiWrite.ts`), as any catalog change: unsaved, autosaved
   * and one undo step. Not while a file is read or written: a reload would drop it.
   */
  function escribirMediciones<R extends { readonly state: string }>(kpi: string | null, operar: (doc: ProjectDocument) => R): R | Busy {
    if (ioLock.current) return { state: 'busy' };
    const antes = documentoDelCatalogo();
    const hecho = operar(documentoDeMediciones());
    if ('document' in hecho) {
      fijarExtras(extrasDe(hecho.document as ProjectDocument));
      // #971: an import says which files it wrote.
      setDeshacerCatalogo(measurementUndo(antes, ...(kpi !== null ? [kpi] : (hecho as unknown as { written: readonly string[] }).written)));
    }
    return hecho;
  }
  /** #970: the measurements of the process at `indice`, which stay when it is deleted (RM-05 § 10.4). */
  function medicionesDeProceso(indice: number): number {
    const id = procesos[indice]?.id;
    return id === undefined ? 0 : (extrasDelRepositorio.current.measurements ?? []).reduce((n, f) => n + f.measurements.filter((m) => m.process === id).length, 0);
  }
  /** #1238: the versions of the process at `indice`; its delete confirmation says how many. */
  function versionesDeProceso(indice: number): readonly string[] {
    return processVersionIds(documentoDelCatalogo(), procesos[indice]?.id);
  }
  /**
   * #794: a command of the map canvas (or its undo/redo), stored at once in the document: the map
   * keeps the revision it was read at until a save (`mapasAlGuardar`). The map as read comes back as
   * that very object, so the document is clean again.
   */
  function escribirMapa(mapa: MapDocument): void {
    const actuales = extrasDelRepositorio.current.maps;
    if (actuales === undefined || !actuales.some((m) => m.id === mapa.id)) return;
    fijarExtras({ ...extrasDelRepositorio.current, maps: actuales.map((m) => (m.id === mapa.id ? mapa : m)) });
  }
  /**
   * #793: the document the map operations and their confirmations read: the repository's extras
   * (version 3 mark, catalog, maps) and the processes under their tab names, with the ids #788
   * keeps in state. A result is applied through `extrasDe` and `fijarExtras`: its processes are not.
   */
  function documentoConProcesos(): ProjectDocument {
    const base = documentoDelCatalogo();
    return procesos.length > 0 ? withProcesses(base, procesos) : base;
  }
  /**
   * #795: the map's name, description or kind from the node panel. Checked as `updateMap` checks it (RM-02
   * § 2.1) and stored at the revision it has, as a canvas edit: the save gives it `revision + 1`
   * once (`mapasAlGuardar`), however many edits came before. Not undoable, as #793's rename; the
   * canvas keeps its history (a change of the map's own fields only).
   */
  function escribirCamposDelMapa(nuevo: MapDocument): void {
    if (ioLock.current) return;
    const mapa = extrasDelRepositorio.current.maps?.find((m) => m.id === nuevo.id);
    if (mapa === undefined || (mapa.name === nuevo.name && mapa.description === nuevo.description && mapa.kind === nuevo.kind)) return;
    try {
      updateMap(documentoDelCatalogo(), nuevo, mapa.revision);
      escribirMapa({ ...nuevo, revision: mapa.revision });
    } catch (e) { setIoError(S.mapas.errorCambio(e instanceof Error ? e.message : String(e))); }
  }
  /** #793: the nodes of OTHER maps that target the map `id` (a map's own nodes do not count, RM-02 § 7.4). */
  function usosDeMapa(id: string): readonly string[] {
    const doc = documentoConProcesos();
    return etiquetasDeUsos(doc, (mapIndex(doc).maps.get(id) ?? []).filter((uso) => uso.map !== id));
  }
  /** #793: the map nodes that target the process at `indice` (RM-02 § 7.3); none without maps. */
  function usosDeProceso(indice: number): readonly string[] {
    const id = procesos[indice]?.id;
    if (id === undefined || extrasDelRepositorio.current.maps === undefined) return [];
    const doc = documentoConProcesos();
    return etiquetasDeUsos(doc, mapIndex(doc).processes.get(id) ?? []);
  }
  /** #803: the names, in order, of the roles that lose a pool link with the process at `indice`: the ones `borrarProceso` rewrites. */
  function rolesConEnlaceAlProceso(indice: number): readonly string[] {
    const id = procesos[indice]?.id;
    if (id === undefined) return [];
    const doc = documentoDelCatalogo();
    const tocados = new Set(withoutPoolLinksTo(doc, id).updated);
    return (doc.catalog ?? []).filter((o) => tocados.has(`${o.type}/${o.id}`)).map((o) => o.name).sort((a, b) => a.localeCompare(b));
  }
  /**
   * #793: «New map…»: an empty map, shown. The first map of a version 1 or 2 project asks the
   * version 3 question first (RM-02 § 1.2); Cancel changes nothing. On yes `fijarExtras` gives every
   * process its id in the same update (#788). Not undoable, as the other map changes.
   */
  async function nuevoMapa(nombre: string, kind?: string): Promise<void> {
    if (suelto || ioLock.current) return;
    const leidos = extrasDelRepositorio.current;
    try {
      // With the project's problems: a new id never takes the name of an excluded `maps/<id>.json`.
      const resultado = await confirmUpgrade(createMap({ ...documentoDelCatalogo(leidos), problems: projectProblems }, { name: nombre, kind }), __LILA_VERSION__, (p) => preguntarMejora({ ...p, mapa: true }));
      if (resultado === null || extrasDelRepositorio.current !== leidos) return;
      fijarExtras(extrasDe(resultado.document));
      abrirMapa(resultado.map.id);
    } catch (e) { setIoError(S.mapas.errorCambio(e instanceof Error ? e.message : String(e))); }
  }
  /** #793: «Rename…» of the map tab: that map at `revision + 1`; every other map stays the same object (RM-02 § 7.2). */
  function renombrarMapa(id: string, nombre: string): void {
    if (ioLock.current) return;
    const mapa = extrasDelRepositorio.current.maps?.find((m) => m.id === id);
    if (mapa === undefined || mapa.name === nombre) return;
    try {
      fijarExtras(extrasDe(updateMap(documentoDelCatalogo(), { ...mapa, name: nombre }, mapa.revision).document));
    } catch (e) { setIoError(S.mapas.errorCambio(e instanceof Error ? e.message : String(e))); }
  }
  /**
   * #793: «Delete…» of the map tab, after its confirmation: the nodes of other maps that targeted it
   * become placeholders in the same change (RM-02 § 7.4); no process is deleted. The canvas goes
   * back to the active process.
   */
  function borrarMapa(id: string): void {
    if (ioLock.current) return;
    try {
      const resultado = deleteMap(documentoConProcesos(), id, { removeReferences: true });
      fijarExtras(extrasDe(resultado.document));
      volverAlProceso();
    } catch (e) { setIoError(S.mapas.errorCambio(e instanceof Error ? e.message : String(e))); }
  }
  /** The process on the canvas as it is now: the exported XML plus its scenarios and runs, and the IR of that XML. */
  async function procesoActual(): Promise<{ proceso: ProcessDocument; ir: ProcessIR }> {
    if (modelador === null) throw new Error(S.app.errorModeladorNoListo);
    const atRevision = revisionRef.current;
    // `guardar()` ya obtuvo el sí del usuario si había pérdida; aquí no se decide nada.
    const xml = await modelador.exportar({ aceptarPerdida: true });
    if (atRevision !== revisionRef.current) throw new Error(S.app.errorModeloCambio);
    // #546: every reader of a process picks it by its scenarios (`ParseBpmnOptions.scenarios`).
    const parsed = await parseBpmn(xml, { scenarios: Object.values(escenarios), locale: getLocale() });
    // #973: the rest is this render's; with another document on the canvas it would mix the two.
    if (carga !== cargaRef.current) throw new Error(S.app.errorModeloCambio);
    const yo = procesos[activo];
    // A one-process project keeps the slug it already has (#517, item 4: deleting down to one and
    // adding another must not move it to a new folder) while that slug is still its own on disk —
    // listed by the repository it was read from or last saved as — or no folder holds it yet.
    // Otherwise (a version 1 project, or one saved back to version 1 over its old `processes/`
    // folder) the day it grows it takes a free one, never the folder of a process deleted before
    // (QA of #511).
    const propio = yo !== undefined && (procesos.length > 1 || slugsEnDisco.current.has(yo.slug) || !slugsOcupados().includes(yo.slug));
    const id = yo !== undefined ? yo.id : idSinLista.current;
    return { ir: parsed.ir, proceso: { ...(id !== undefined ? { id } : {}), slug: propio ? yo.slug : processSlug(yo?.name ?? projectName, slugsOcupados()), name: yo?.name ?? projectName,
      model: { id: parsed.ir.id, name: archivo, xml, revision: atRevision },
      scenarios: escenarios, scenarioRevisions, runs } };
  }
  async function snapshot(): Promise<ProjectDocument> {
    return (await snapshotConRevision()).doc;
  }
  /**
   * The document plus the revision of the CANVAS process it read (QA of #511, must-fix 1): the save
   * compares that one with `revisionRef`, not `doc.model.revision`, which is the first process's.
   */
  async function snapshotConRevision(): Promise<{ doc: ProjectDocument; revision: number; enLienzo: number }> {
    const { proceso: actual } = await procesoActual();
    const doc: ProjectDocument = { version: 1, id: projectId, name: projectName,
      model: actual.model, scenarios: actual.scenarios, scenarioRevisions: actual.scenarioRevisions, runs: actual.runs,
      ...extrasDelRepositorio.current,
      ...(projectProblems.length ? { problems: projectProblems } : {}) };
    // #498: every process of the repository, the canvas one read back live. A version 3 document
    // (#92) keeps its process list, and its process ids, even with a single process.
    const v3 = extrasDelRepositorio.current.formatVersion === 3;
    // #788: a safety net only: in a version 3 document every process already holds its id.
    const conId = (p: ProcessDocument): ProcessDocument => (!v3 || p.id !== undefined ? p : { ...p, id: newProcessId() });
    const lista = procesos.length > 0 ? procesos.map((p, i) => (i === activo ? actual : p)) : [actual];
    return {
      // #1175: an only process with a name of its own keeps it (`withProcesses`).
      doc: procesos.length > 1 || v3 || (procesos.length === 1 && procesos[0]!.name !== projectName) ? withProcesses(doc, lista.map(conId))
        // #1361: down to one process, its slug says which one stayed, so a scenario that is not UTF-8 keeps its own bytes.
        : procesos.length === 1 && projectProblems.some((p) => p.encoding !== undefined && p.file.endsWith('.scenario.json')) ? { ...doc, process: { slug: procesos[0]!.slug, name: procesos[0]!.name } }
        : doc,
      revision: actual.model.revision,
      // #675: where the canvas process is in `processesOf(doc)`.
      enLienzo: procesos.length > 0 ? activo : 0,
    };
  }
  /**
   * Runs `accion` with the canvas process read back (`procesoActual`) and the whole list, under the
   * same lock and loss dialog as a save: leaving a process serializes it, so a diagram that would
   * lose something on export asks first (LILA-192).
   */
  async function conProcesos(accion: (lista: ProcessDocument[]) => Promise<void>): Promise<void> {
    if (modelador === null || ioLock.current || respuestaPerdida.current !== null) return;
    if (!await aceptaPerdida('guardar')) return;
    // #535: an export clicked in the same task took the lock during that await; it stays the export's.
    const soltar = tomarIoLock();
    if (soltar === null) return;
    setIoError(null);
    try {
      const { proceso, ir: leido } = await procesoActual();
      // #973: the reparse of the last edit may still be pending, and leaving the process discards
      // it: what it would seed is seeded here, also on screen in case the switch does not go
      // through. Read back live, as that reparse may have seeded during the await instead.
      sembrar(leido);
      const vivos = escenariosVivos.current;
      const sembradosAhora = Object.keys(vivos).filter((nombre) => vivos[nombre] !== proceso.scenarios[nombre]);
      const actual = { ...proceso, scenarios: vivos, scenarioRevisions: nextScenarioRevisions(sembradosAhora, vivos, proceso.scenarioRevisions) };
      await accion(procesos.length > 1 ? procesos.map((p, i) => (i === activo ? actual : p)) : [actual]);
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
    finally { soltar(); }
  }
  /** The canvas «+» (#498): a new empty process in this project, named by the user. */
  function nuevoProceso(nombre: string): Promise<void> {
    volverAlProceso();
    return conProcesos(async (lista) => {
      const xml = newModelXml(nombre);
      await modelador?.comprobar?.(xml);
      const parsed = await parseBpmn(xml, { locale: getLocale() });
      const nuevo: ProcessDocument = {
        ...(extrasDelRepositorio.current.formatVersion === 3 ? { id: newProcessId() } : {}),
        slug: processSlug(nombre, [...lista.map((p) => p.slug), ...slugsOcupados()]), name: nombre,
        model: { id: parsed.ir.id, name: 'model.bpmn', xml, revision: 0 },
        scenarios: defaultScenarios(parsed.ir), scenarioRevisions: {}, runs: [],
      };
      if (!await cargarProceso([...lista, nuevo], lista.length)) return;
      setRastro(SIN_RASTRO);
      // #1033: growing may give the only process its slug (`procesoActual`); if it was saved, it still is
      // under that one, so deleting the new process says Saved again.
      if (lista.length === 1) setSavedToken((guardado) => (guardado === currentToken ? repositoryToken(projectId, lista.map(tokenPart)) : guardado));
    });
  }

  function renombrarProceso(indice: number, nombre: string): void {
    if (procesos.length < 2 || ioLock.current) return;
    setProcesos(procesos.map((p, i) => (i === indice ? { ...p, name: nombre } : p)));
  }

  /** Deletes a process (#498) after the tab's confirmation; the last one cannot go. */
  async function borrarProceso(indice: number, conVersiones = false): Promise<void> {
    if (procesos.length < 2 || ioLock.current || procesos[indice] === undefined) return;
    // #793: the map nodes that show it become placeholders named after it, applied in the same
    // update as the delete (RM-02 § 7.3); a map on the canvas stays there, drawn with them.
    // #803: the role pool links that name it go in that update too (RM-03 § 7).
    const id = procesos[indice]!.id;
    let cambios: ExtrasRepositorio | undefined;
    if (id !== undefined) {
      try {
        const separado = detachProcess(documentoConProcesos(), id);
        const limpio = withoutPoolLinksTo(separado.document, id);
        // #1238: its versions stay unless asked for; after the maps, so that a refusal there deletes none.
        const sin = conVersiones ? deleteProcessVersions(limpio.document, id) : { document: limpio.document, deleted: [] };
        if (separado.detached.length > 0 || limpio.updated.length > 0 || sin.deleted.length > 0) cambios = extrasDe(sin.document);
      } catch (e) { setIoError(S.mapas.errorCambio(e instanceof Error ? e.message : String(e))); return; }
    }
    // «Undo last catalog change» stays; what it puts back holds no link to the deleted process.
    const olvidarEnlaces = (): void => {
      if (id !== undefined) setDeshacerCatalogo((previa) => previa && { ...previa, before: withoutPoolLinksTo(previa.before, id).document });
    };
    const borrado = procesos[indice]!.slug;
    slugsBorrados.current.add(borrado);
    if (indice !== activo) {
      const lista = procesos.filter((_, i) => i !== indice);
      setProcesos(lista);
      setActivo(activo > indice ? activo - 1 : activo);
      if (cambios !== undefined) fijarExtras(cambios);
      olvidarEnlaces();
      return;
    }
    // The canvas process goes: nothing of it has to be read back, so no loss dialog either.
    const soltar = tomarIoLock();
    if (soltar === null) return;
    setIoError(null);
    try {
      const lista = procesos.filter((_, i) => i !== indice);
      if (await cargarProceso(lista, Math.max(0, indice - 1), cambios)) olvidarEnlaces();
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
    finally { soltar(); }
  }

  return {
    documentoDelCatalogo, cambiarCatalogo, editarCeldaCatalogo, cambiarCatalogoEnProcesos, deshacerCambioCatalogo,
    borrarMedicionesSinKpi, documentoDeMediciones, escribirMediciones, medicionesDeProceso, versionesDeProceso, escribirMapa,
    escribirCamposDelMapa, usosDeMapa, usosDeProceso, rolesConEnlaceAlProceso, nuevoMapa, renombrarMapa, borrarMapa,
    snapshot, snapshotConRevision, conProcesos, nuevoProceso, renombrarProceso, borrarProceso,
  };
}
