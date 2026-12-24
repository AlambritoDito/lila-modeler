/**
 * #1098: navigation out of `App.tsx` (step 7 of its split, design 4.8): what the canvas shows, the trail,
 * and every way from one process or map to another. Plain factories and one hook per effect, so that every
 * effect runs where it ran.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { defaultScenarios } from './project';
import { resolveMapTarget, processIds, type MapNode, type ProcessDocument, type ProcessUse } from '@lila-modeler/engine/project';
import type { DestinoFicha } from './ProcessCard';
import { indiceDe } from './mapa/MapNodePanel';
import type { DestinoDelIndice } from './mapa/MapOutline';
import { cima, empujar, type Paso, type Rastro } from './trail';
import type { ProcessIR } from '@lila-modeler/engine';
import type { EventoLienzo } from './Modeler';
import { ordenarEscenarios } from './SelectorEscenario';
import type { ProjectDocument } from './store/ProjectStore';
import { getLocale } from './i18n';
import type { ModoId, PestanaId } from './ids';
import { useOperacionesDeProyecto, type ExtrasRepositorio } from './useProyecto';
import { useSimulacion, type Escenarios } from './useSimulacion';
import type { Modelador } from './Modeler';
import type { Strings } from './strings.types';
import type { MapCanvasHandle } from './mapa/MapCanvas';

type Fijar<T> = React.Dispatch<React.SetStateAction<T>>;
type Simulacion = ReturnType<typeof useSimulacion>;
type Operaciones = ReturnType<typeof useOperacionesDeProyecto>;
type Carga = ReturnType<typeof accionesDeCarga>;

/** #791: what the canvas area holds (RM-02 § 15.2 item 1): the process `activo`, or a map of the repository. */
export type EnLienzo = { readonly kind: 'process' } | { readonly kind: 'map'; readonly id: string };
export const EN_PROCESO: EnLienzo = { kind: 'process' };
/** #796: what a tab, a menu, New or another project leave of the trail (`trail.ts`): nothing. */
export const SIN_RASTRO = (): Rastro => [];

/** The state of navigation. Called where `enLienzo` was declared. */
export function useNavegacion(extras: ExtrasRepositorio) {
  /**
   * #791: what the canvas shows — the process `activo`, or a map — and the one place that says
   * it. Showing a map hides the BPMN canvas (still mounted: its undo history stays) and turns every
   * BPMN-only command off through `bpmnEnLienzo` below.
   */
  const [enLienzo, setEnLienzo] = useState<EnLienzo>(EN_PROCESO);
  /** #791: the map on the canvas, when `enLienzo` names one the repository still holds. */
  const mapaEnLienzo = enLienzo.kind === 'map' ? extras.maps?.find((m) => m.id === enLienzo.id) : undefined;
  /** #791: THE gate of every BPMN-only command (modes, undo, exports, panels, ⌘K, native menu): false while a map is shown. */
  const bpmnEnLienzo = mapaEnLienzo === undefined;
  /**
   * #796: where «Back to …» goes (`trail.ts`, RM-02 § 5): the maps and processes this session came
   * from through map nodes and call activities (#461). Never stored; gone entries are skipped.
   */
  const [rastro, setRastro] = useState<Rastro>([]);
  /** #461: a double-click on a call activity that calls nothing here; a notice, not an error. */
  const [avisoLlamada, setAvisoLlamada] = useState<string | null>(null);
  /**
   * #796: what the map canvas of `mapa` is asked to do once it has drawn the map (`MapCanvas`'s
   * `pedido`): select a node («On maps»), take the focus (a navigation landed on the map). The canvas
   * is keyed by map id and loaded lazily, and may mount more than once (StrictMode): it applies the
   * request after each load. The request dies when the map it was for is left.
   */
  const [pedidoMapa, setPedidoMapa] = useState<{ readonly mapa: string; readonly nodo?: string; readonly enfocar?: boolean } | null>(null);
  /**
   * #796: a process switch of a navigation; once it is on the canvas, the BPMN canvas takes the
   * keyboard focus — after the render that lifts the file lock (`inert` on the canvas area until then).
   */
  const [enfocarBpmn, setEnfocarBpmn] = useState(false);
  /** #795: the nodes and links selected on the map canvas, for the map it was told by. */
  const [seleccionMapa, setSeleccionMapa] = useState<{ readonly mapa: string; readonly ids: readonly string[] }>({ mapa: '', ids: [] });
  return {
    enLienzo, setEnLienzo, mapaEnLienzo, bpmnEnLienzo, rastro, setRastro, avisoLlamada, setAvisoLlamada, pedidoMapa, setPedidoMapa,
    enfocarBpmn, setEnfocarBpmn, seleccionMapa, setSeleccionMapa,
  };
}

type Navegacion = ReturnType<typeof useNavegacion>;

/** #796: the focus a navigation left pending. Called where its effect was. */
export function useEnfocarBpmn(navegacion: Navegacion, de: {
  readonly ioBusy: boolean;
  readonly modelador: Modelador | null;
}): void {
  const { enfocarBpmn, setEnfocarBpmn, bpmnEnLienzo } = navegacion;
  const { ioBusy, modelador } = de;
  useEffect(() => {
    if (!enfocarBpmn || ioBusy) return;
    setEnfocarBpmn(false);
    if (bpmnEnLienzo) modelador?.enfocar?.();
  }, [enfocarBpmn, ioBusy, bpmnEnLienzo, modelador]);
}

/** Called where its effect was. */
export function usePedidoMapa(navegacion: Navegacion): void {
  const { pedidoMapa, setPedidoMapa, mapaEnLienzo } = navegacion;
  // #796: a request for a map's canvas dies when that map is left.
  useEffect(() => {
    if (pedidoMapa !== null && mapaEnLienzo?.id !== pedidoMapa.mapa) setPedidoMapa(null);
  }, [pedidoMapa, mapaEnLienzo?.id]);
}

/** What the project operations need of the canvas: put a process on it, show a map, come back from one. */
export function accionesDeCarga(navegacion: Navegacion, de: {
  readonly suelto: boolean;
  readonly ioBusy: boolean;
  readonly karaoke: boolean;
  readonly modelador: Modelador | null;
  readonly extrasDelRepositorio: React.MutableRefObject<ExtrasRepositorio>;
  readonly confirmarEdicion: () => void;
  readonly setModo: Fijar<ModoId>;
  readonly lienzoMapa: React.MutableRefObject<MapCanvasHandle | null>;
  readonly cancelarCorrida: () => void;
  readonly anunciarCarga: (modelo: ProcessDocument['model']) => void;
  readonly procesoEnLienzo: React.MutableRefObject<string | undefined>;
  readonly setProcesoId: Fijar<string>;
  readonly setArchivo: Fijar<string>;
  readonly setComparacion: Simulacion['setComparacion'];
  readonly setFallaComparar: Simulacion['setFallaComparar'];
  readonly setEscenarios: Simulacion['setEscenarios'];
  readonly setScenarioRevisions: Simulacion['setScenarioRevisions'];
  readonly setRuns: Simulacion['setRuns'];
  readonly nodosVistos: Simulacion['nodosVistos'];
  readonly conocidos: Simulacion['conocidos'];
  readonly sembrados: Simulacion['sembrados'];
  readonly setEscenarioId: Simulacion['setEscenarioId'];
  readonly setBaseId: Simulacion['setBaseId'];
  readonly setSeleccion: Fijar<string | null>;
  readonly setCorrida: Simulacion['setCorrida'];
  readonly setIr: Simulacion['setIr'];
  readonly setProcesos: Fijar<ProcessDocument[]>;
  readonly setActivo: Fijar<number>;
  readonly fijarExtras: (siguientes: ExtrasRepositorio) => void;
}) {
  const {
    setEnLienzo, setRastro, setAvisoLlamada,
  } = navegacion;
  const {
    suelto, ioBusy, karaoke, modelador, extrasDelRepositorio, confirmarEdicion, setModo, lienzoMapa, cancelarCorrida,
    anunciarCarga, procesoEnLienzo, setProcesoId, setArchivo, setComparacion, setFallaComparar, setEscenarios,
    setScenarioRevisions, setRuns, nodosVistos, conocidos, sembrados, setEscenarioId, setBaseId, setSeleccion, setCorrida,
    setIr, setProcesos, setActivo, fijarExtras,
  } = de;
  /**
   * #791: a map on the canvas, in Model, with the BPMN canvas hidden behind it (`enLienzo`). #796:
   * the trail becomes `llegada(trail)` — a menu, the Maps list or «On maps» clear it; a map node
   * and «Back to …» pass their own. `false` when the map is not shown.
   */
  function abrirMapa(id: string, llegada: (r: Rastro) => Rastro = SIN_RASTRO): boolean {
    // The ref, not the state: a map just created (#793) is shown in the same handler.
    if (suelto || ioBusy || karaoke || modelador === null || !(extrasDelRepositorio.current.maps ?? []).some((m) => m.id === id)) return false;
    // A label being typed on the canvas goes into the model before the canvas is hidden (#509) or, a map's, unmounted.
    confirmarEdicion();
    setModo('modelar');
    setEnLienzo({ kind: 'map', id });
    setRastro(llegada);
    setAvisoLlamada(null);
    return true;
  }
  /**
   * #791: the process `activo` back on the canvas, as it was left (undo history included). Synchronous,
   * so a canvas import that follows (another tab, an open) works on a container with its size;
   * diagram-js then rereads that size (`redimensionar`).
   */
  function volverAlProceso(): void {
    // #1046: the map canvas goes away without committing the name being typed on it.
    if (lienzoMapa.current !== null) confirmarEdicion();
    // Read in the updater: an async caller (an open, a tab switch) may hold an older render's state.
    let habiaMapa = false;
    flushSync(() => setEnLienzo((actual) => { habiaMapa ||= actual.kind === 'map'; return EN_PROCESO; }));
    if (habiaMapa) modelador?.redimensionar?.();
  }
  /**
   * Puts process `indice` of `lista` on the canvas with its scenarios and runs (#498) — the part
   * of `activate` that is per process. The mode stays; the scenario goes back to the process's
   * first one, and the overlay and the run in flight belong to the process being left.
   */
  async function cargarProceso(lista: readonly ProcessDocument[], indice: number, conExtras?: ExtrasRepositorio): Promise<boolean> {
    const destino = lista[indice];
    if (modelador === null || destino === undefined) return false;
    const parsed = await parseBpmn(destino.model.xml, { scenarios: Object.values(destino.scenarios), locale: getLocale() });
    cancelarCorrida();
    if (!await modelador.abrir(destino.model.xml)) return false;
    anunciarCarga(destino.model);
    procesoEnLienzo.current = destino.slug;
    setProcesoId(destino.model.id); setArchivo(destino.model.name);
    const scenarios = Object.keys(destino.scenarios).length === 0 ? defaultScenarios(parsed.ir) : ordenarEscenarios(destino.scenarios);
    setComparacion(null); setFallaComparar(null);
    setEscenarios(scenarios); setScenarioRevisions({ ...destino.scenarioRevisions }); setRuns([...destino.runs]);
    const first = Object.keys(scenarios)[0] ?? 'as-is.scenario.json';
    nodosVistos.current = null; conocidos.current.clear(); sembrados.current.clear();
    setEscenarioId(first); setBaseId(first); setSeleccion(null); setCorrida(null); setIr(parsed.ir);
    // Back to one process the project is version 1 again (`snapshot` writes no list), but the
    // entry is kept so the process keeps its name if a second one comes back (QA of #511, nit 9).
    setProcesos([...lista]); setActivo(indice);
    // #793, #803: the maps and the catalog of a process delete, in the same update as the list without it.
    if (conExtras !== undefined) fijarExtras(conExtras);
    setAvisoLlamada(null);
    return true;
  }

  return { abrirMapa, volverAlProceso, cargarProceso };
}

/** The rest of the ways around. Called once the project operations exist. */
export function accionesDeNavegacion(navegacion: Navegacion, de: {
  readonly documentoDelCatalogo: Operaciones['documentoDelCatalogo'];
  readonly abrirMapa: Carga['abrirMapa'];
  readonly S: Strings;
  readonly procesos: ProcessDocument[];
  readonly idSinLista: React.MutableRefObject<string | undefined>;
  readonly documentoDelPanel: ProjectDocument | undefined;
  readonly extras: ExtrasRepositorio;
  readonly volverAlProceso: Carga['volverAlProceso'];
  readonly activo: number;
  readonly procesoEnLienzo: React.MutableRefObject<string | undefined>;
  readonly comparando: boolean;
  readonly setComparacion: Simulacion['setComparacion'];
  readonly modelador: Modelador | null;
  readonly setIoError: Fijar<string | null>;
  readonly avisoSinDibujo: React.MutableRefObject<string | null>;
  readonly escenarios: Escenarios;
  readonly setEscenarioId: Simulacion['setEscenarioId'];
  readonly soltarSeleccion: () => void;
  readonly cancelarCorrida: () => void;
  readonly setModo: Fijar<ModoId>;
  readonly setPestana: Fijar<PestanaId>;
  readonly setReproduciendo: Simulacion['setReproduciendo'];
  readonly ioLock: React.MutableRefObject<object | null>;
  readonly respuestaPerdida: React.MutableRefObject<((acepta: boolean) => void) | null>;
  readonly conProcesos: Operaciones['conProcesos'];
  readonly cargarProceso: Carga['cargarProceso'];
}) {
  const {
    setPedidoMapa, setSeleccionMapa, setEnfocarBpmn, setAvisoLlamada, rastro, bpmnEnLienzo, setRastro,
  } = navegacion;
  const {
    documentoDelCatalogo, abrirMapa, S, procesos, idSinLista, documentoDelPanel, extras, volverAlProceso, activo,
    procesoEnLienzo, comparando, setComparacion, modelador, setIoError, avisoSinDibujo, escenarios, setEscenarioId,
    soltarSeleccion, cancelarCorrida, setModo, setPestana, setReproduciendo, ioLock, respuestaPerdida, conProcesos,
    cargarProceso,
  } = de;
  /** #796: «Open the map» (RM-02 § 1.1): the first root map, or with no root the first map (`mapIndex().firstMap`). */
  function abrirElMapa(): void {
    const primero = indiceDe(documentoDelCatalogo()).firstMap;
    if (primero !== undefined) abrirMapa(primero);
  }
  /** #796: «On maps» of the process tree: that map, the trail cleared, with the node selected (marked in the outline too, also over the read-only fallback). */
  function abrirMapaEnNodo(mapa: string, nodo: string, enfocar = false): void {
    if (!abrirMapa(mapa)) return;
    setPedidoMapa({ mapa, nodo, enfocar });
    setSeleccionMapa({ mapa, ids: [nodo] });
  }
  /** #796: a map shown by a navigation (a map node, «Back to …»), with the keyboard focus on its canvas. */
  function irAlMapa(id: string, llegada: (r: Rastro) => Rastro): void {
    if (abrirMapa(id, llegada)) setPedidoMapa({ mapa: id, enfocar: true });
  }
  function irAlProceso(indice: number, llegada: (r: Rastro) => Rastro, desdeMapa: boolean): void {
    void cambiarProceso(indice, llegada, desdeMapa).then((llego) => { if (llego) setEnfocarBpmn(true); });
  }
  /**
   * #796: a process box with a target activated on the map `desde` (the canvas, or its outline;
   * RM-02 § 5): its process opens as its tab would, or its sub-map shows; either way the map is
   * pushed on the trail. A target that resolves to nothing only says what is missing.
   */
  function activarDestino(desde: string, destino: DestinoDelIndice): void {
    if (!destino.resolved) {
      setAvisoLlamada(destino.kind === 'process' ? S.mapas.destinoAusente.proceso(destino.id) : S.mapas.destinoAusente.mapa(destino.id));
      return;
    }
    // A box that targets its own map does not push that map on the trail.
    const llegada = (r: Rastro): Rastro => (destino.kind === 'map' && destino.id === desde ? r : empujar(r, { map: desde }));
    if (destino.kind === 'map') { irAlMapa(destino.id, llegada); return; }
    // A one-process version 3 project has no list: its process id is `idSinLista`.
    const indice = procesos.length > 0 ? procesos.findIndex((p) => p.id === destino.id) : idSinLista.current === destino.id ? 0 : -1;
    if (indice >= 0) irAlProceso(indice, llegada, true);
  }
  /** #796: a node of the map canvas activated (double-click, Enter): its target resolved against the document as shown. */
  function activarNodo(desde: string, nodo: MapNode): void {
    if (nodo.kind !== 'process' || nodo.target === undefined || documentoDelPanel === undefined) return;
    const r = resolveMapTarget(documentoDelPanel, nodo.target);
    if (r.kind !== 'object') activarDestino(desde, { kind: r.kind, id: r.id, resolved: r.resolved });
  }
  /** #796: whether a trail entry still names a map or process of the repository. */
  const existePaso = (paso: Paso): boolean => ('map' in paso ? (extras.maps ?? []).some((m) => m.id === paso.map) : procesos.some((p) => p.slug === paso.process));
  /** #796: the entry «Back to …» goes to, and the trail under it; `undefined` shows no crumb. */
  const arriba = cima(rastro, existePaso);
  const nombreDePaso = (paso: Paso): string | null => ('map' in paso ? extras.maps?.find((m) => m.id === paso.map)?.name
    : procesos.find((p) => p.slug === paso.process)?.name) ?? null;
  const nombreArriba = arriba === undefined ? null : nombreDePaso(arriba.paso);
  /** #796: «Back to …»: the top entry of the trail, popped once it is shown. */
  function volver(): void {
    if (arriba === undefined) return;
    const { paso, resto } = arriba;
    if ('map' in paso) { irAlMapa(paso.map, () => resto); return; }
    const indice = procesos.findIndex((p) => p.slug === paso.process);
    if (indice >= 0) irAlProceso(indice, () => resto, !bpmnEnLienzo);
  }
  /** #735: a node of the process tree opens its process; the dialog has closed by then. */
  function abrirProcesoDelArbol(slug: string): void {
    const indice = procesos.findIndex((p) => p.slug === slug);
    if (indice >= 0) void cambiarProceso(indice);
  }
  /**
   * #674: a use of the «where used» list: opens its process tab and selects the element, centred,
   * as picking an element in ⌘K does. The panel has closed itself by now.
   */
  async function irAUso(uso: Pick<ProcessUse, 'slug' | 'element'>, delProceso = false): Promise<void> {
    const indice = procesos.findIndex((p) => p.slug === uso.slug);
    volverAlProceso(); // #791: the element is on the BPMN canvas, also when its process is the one behind the map.
    if (procesos.length > 1 && indice >= 0 && indice !== activo) {
      await cambiarProceso(indice);
      // The switch was refused (a loss the user did not accept, another operation in progress).
      if (procesoEnLienzo.current !== uso.slug) return;
    }
    if (comparando) flushSync(() => setComparacion(null));
    // A use by the process itself (RM-03 § 5.2) is read with nothing selected.
    if (delProceso) modelador?.seleccionar?.([]);
    else modelador?.seleccionar?.(uso.element, { centrar: true });
    setIoError((e) => (e === avisoSinDibujo.current ? null : e));
    modelador?.enfocar?.();
  }

  /** #782: a use picked in the risk register. An element the canvas does not draw cannot be selected, and that is said. */
  async function irAUsoDeRiesgo(uso: Pick<ProcessUse, 'slug' | 'element'> & { readonly nombre: string }, delProceso: boolean): Promise<void> {
    await irAUso(uso, delProceso);
    // A switch of process that was refused has said why itself.
    if (delProceso || (procesos.length > 1 && procesoEnLienzo.current !== uso.slug)) return;
    if (modelador?.elemento !== undefined && modelador.elemento(uso.element) === undefined) {
      avisoSinDibujo.current = S.registroRiesgos.sinDibujo(uso.nombre);
      setIoError(avisoSinDibujo.current);
    }
  }

  /** #928: a row of the process card opens its source; the card has closed by then. */
  async function irDesdeFicha(destino: DestinoFicha): Promise<void> {
    if (destino.tipo === 'elemento') return irAUsoDeRiesgo(destino, destino.delProceso);
    if (destino.tipo === 'proceso') return abrirProcesoDelArbol(destino.slug);
    const indice = procesos.findIndex((p) => p.slug === destino.slug);
    volverAlProceso();
    if (procesos.length > 1 && indice >= 0 && indice !== activo) {
      await cambiarProceso(indice);
      if (procesoEnLienzo.current !== destino.slug) return;
    }
    setComparacion(null);
    // A scenario removed since the run is not selected: the process keeps the one it has.
    const escenariosDeEse = procesos.length > 1 ? procesos[indice]?.scenarios ?? {} : escenarios;
    if (Object.hasOwn(escenariosDeEse, destino.escenario)) { setEscenarioId(destino.escenario); soltarSeleccion(); cancelarCorrida(); }
    setModo(destino.vigente ? 'resultados' : 'simular');
    setPestana('simulacion');
    setReproduciendo(false);
  }

  /**
   * Another tab (#498), the process a call activity calls (#461), a map node's process or «Back to …»
   * (#796). Once it is on the canvas the trail becomes `llegada(trail)`; a tab clears it. With
   * `desdeMapa` the map stays on the canvas until the guards (loss dialog, file lock) let the switch
   * through: a refused switch leaves the user on the map. `true` once the process is on the canvas.
   */
  async function cambiarProceso(indice: number, llegada: (r: Rastro) => Rastro = SIN_RASTRO, desdeMapa = false): Promise<boolean> {
    if (desdeMapa && indice === activo) {
      // Its process is already behind the map: nothing to read back or load.
      if (ioLock.current || respuestaPerdida.current !== null) return false;
      volverAlProceso();
      setRastro(llegada);
      return true;
    }
    if (!desdeMapa) volverAlProceso();
    let llego = false;
    await conProcesos(async (lista) => {
      if (indice === activo || lista[indice] === undefined) return;
      if (desdeMapa) volverAlProceso();
      if (await cargarProceso(lista, indice)) { setRastro(llegada); llego = true; }
    });
    return llego;
  }

  return {
    abrirElMapa, abrirMapaEnNodo, activarDestino, activarNodo, nombreArriba, volver, abrirProcesoDelArbol, irAUso, irAUsoDeRiesgo,
    irDesdeFicha, cambiarProceso,
  };
}

/** #461: the double-click on a call activity. Called where its effect was. */
export function useLlamadas(navegacion: Navegacion, de: {
  readonly S: Strings;
  readonly procesoId: string;
  readonly ir: ProcessIR | null;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly cambiarProceso: (indice: number, llegada?: (r: Rastro) => Rastro, desdeMapa?: boolean) => Promise<boolean>;
  readonly modelador: Modelador | null;
}): void {
  const {
    setAvisoLlamada,
  } = navegacion;
  const {
    S, procesoId, ir, procesos, activo, cambiarProceso, modelador,
  } = de;
  /**
   * #461: a double-click on a call activity opens the process of this project whose BPMN process
   * id is its `calledElement`. Read through a ref so the canvas subscription, made once per canvas,
   * always sees the current list.
   */
  const dobleClicRef = useRef<(evento: EventoLienzo) => unknown>(() => undefined);
  dobleClicRef.current = (evento) => {
    const el = evento.element;
    if (el?.type !== 'bpmn:CallActivity') return undefined;
    const destino = el.businessObject?.calledElement?.trim() ?? '';
    if (destino === '') { setAvisoLlamada(S.procesos.llamadaSinDestino); return undefined; }
    // `tns:Process_B` names the same process as `Process_B` (a QName with its prefix).
    const local = destino.slice(destino.lastIndexOf(':') + 1);
    const nombra = (ids: readonly string[]): boolean => ids.includes(destino) || ids.includes(local);
    if (nombra([procesoId, ...(ir === null ? [] : [ir.id])])) { setAvisoLlamada(S.procesos.llamadaMismoProceso); return undefined; }
    const indice = procesos.findIndex((p, i) => i !== activo && nombra(processIds(p.model.xml)));
    // Unresolved: say so and let bpmn-js carry on with the name editing it does on a double-click.
    if (indice < 0) { setAvisoLlamada(S.procesos.llamadaSinResolver(destino)); return undefined; }
    const desde: Paso = { process: procesos[activo]!.slug };
    void cambiarProceso(indice, (r) => empujar(r, desde));
    return false;
  };
  useEffect(() => modelador?.suscribir(['element.dblclick'], (evento) => dobleClicRef.current(evento), 1500), [modelador]);
}
