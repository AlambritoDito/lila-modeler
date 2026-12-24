/**
 * #1094: the modeler and its services out of `App.tsx` (step 4 of its split, design 4.8), and the
 * registry that holds the canvases outside what draws them. `Lienzo` and `MapCanvas` still create
 * their own canvas; the keeper says whether one that unmounts is destroyed or set aside (#1098).
 * Several hooks and not one so that every effect keeps the place it had among the effects of `App.tsx`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { validateBpmnModel, type ValidatedBpmnModel } from '@lila-modeler/engine/bpmn';
import { resolveScenarioPath } from '@lila-modeler/engine/schema';
import type { ProcessDocument } from '@lila-modeler/engine/project';
import type { ProcessIR } from '@lila-modeler/engine';
import type { Escenarios } from './App';
import type { Corrida } from './BottleneckOverlay';
import { apply as aplicarCarriles, useCarriles } from './carrilClic';
import { confirmarEdicionEnCurso } from './edicionEnCurso';
import { construirEtiquetas } from './etiquetasPorcentaje';
import { flujosSalientes, marcarSalientes } from './flujosSalientes';
import type { Locale } from './i18n';
import type { ModoId, PasoId } from './ids';
import type { MapCanvasHandle } from './mapa/MapCanvas';
import type { EstadoLienzo, Modelador, Servicios } from './Modeler';
import { erroresDeModeloEnVivo, type ErrorDeModelo } from './modeloEnVivo';
import { escribirPorcentaje } from './repartoRutas';
import { esUnidadTiempo } from './scenarioFields';
import { failStartup, finishStartup } from './startup';

/** What each kind of canvas hands up: what the shell commands it through. */
export interface CanvasByKind { readonly process: Modelador; readonly map: MapCanvasHandle }
/**
 * Design 4.8: the canvases of the app, held above what draws them. It holds them; it neither creates
 * nor destroys any.
 *
 * `get(kind)` is the canvas of that kind that is on screen, or that comes back to it:
 * - `process`: the modeler of the process on the canvas. It is held, though hidden, while a map is
 *   shown or two runs are compared. Null until a first diagram has been imported; a later import that
 *   fails leaves it, still with the diagram it had.
 * - `map`: the map canvas while it is mounted. Null otherwise, also while the read-only `MapView`
 *   draws the map (the chunk still loading, or failed).
 */
export interface CanvasRegistry {
  get<K extends keyof CanvasByKind>(kind: K): CanvasByKind[K] | null;
  set<K extends keyof CanvasByKind>(kind: K, canvas: CanvasByKind[K] | null): void;
}
export function createCanvasRegistry(): CanvasRegistry {
  const held: { [K in keyof CanvasByKind]: CanvasByKind[K] | null } = { process: null, map: null };
  return { get: (kind) => held[kind], set: (kind, canvas) => { held[kind] = canvas; } };
}

/** A canvas the keeper can end. */
export interface KeptCanvas { destroy(): void }
export const PROCESS_KEY = 'process';
export const mapKey = (id: string): string => `map:${id}`;
/**
 * #1098, design 4.8: what outlives the shell. A canvas is handed to the keeper when it is made; when
 * the component that draws it unmounts, the keeper decides by what the project still shows, not by
 * why it unmounted: the process canvas always stays (only the shell takes it away while `App` lives),
 * a map's stays while that map is the one shown. So a change of shell, or an error boundary that drops
 * one, keeps modeler, undo history, selection, zoom and scroll, and leaving a map destroys its canvas.
 * Closed (`App` unmounting) it keeps nothing.
 */
export interface CanvasKeeper {
  /** The canvas of `key`, on screen or set aside. */
  find<T extends KeptCanvas>(key: string): T | undefined;
  hold(key: string, canvas: KeptCanvas): void;
  /** What drew `canvas` unmounts: set it aside, or destroy it. */
  letGo(key: string, canvas: KeptCanvas): void;
  /** The map the project shows, or none. */
  showing(map: string | undefined): void;
  /** Destroys what was set aside and is not shown any more. */
  prune(): void;
  open(): void;
  close(): void;
}
export function createCanvasKeeper(): CanvasKeeper {
  const held = new Map<string, { readonly canvas: KeptCanvas; readonly aside: boolean }>();
  let closed = false;
  let shown: string | undefined;
  const stays = (key: string): boolean => !closed && (key === PROCESS_KEY || key === shown);
  function prune(): void {
    for (const [key, { canvas, aside }] of held) {
      if (aside && !stays(key)) { held.delete(key); canvas.destroy(); }
    }
  }
  return {
    find: <T extends KeptCanvas>(key: string) => held.get(key)?.canvas as T | undefined,
    hold: (key, canvas) => { held.set(key, { canvas, aside: false }); },
    letGo: (key, canvas) => {
      if (stays(key)) { held.set(key, { canvas, aside: true }); return; }
      if (held.get(key)?.canvas === canvas) held.delete(key);
      canvas.destroy();
    },
    showing: (map) => { shown = map === undefined ? undefined : mapKey(map); },
    prune,
    open: () => { closed = false; },
    close: () => { closed = true; prune(); },
  };
}

/**
 * Los servicios del lienzo para la paleta (LILA-207). El getter de `Modelador` lanza mientras no
 * haya un BPMN abierto; devolver `null` deja la paleta pintada pero inerte en vez de tumbar el
 * render.
 */
export function serviciosDe(modelador: Modelador | null): Servicios | null {
  try { return modelador?.servicios ?? null; } catch { return null; }
}

export function useLienzos() {
  const [registry] = useState(createCanvasRegistry);
  const [keeper] = useState(createCanvasKeeper);
  // A parent's cleanup runs before its children's on unmount: closed first, they destroy as they did.
  useEffect(() => { keeper.open(); return () => keeper.close(); }, [keeper]);
  const [modelador, fijarModelador] = useState<Modelador | null>(null);
  /** `onListo` of `Lienzo`. Stable, as a state setter: it is a dependency of the effect that mounts bpmn-js. */
  const setModelador = useCallback((nuevo: Modelador): void => { registry.set('process', nuevo); fijarModelador(nuevo); }, [registry]);
  // Re-render on every selection change: the align group (#453) counts the selected shapes.
  const [, setCambioSeleccion] = useState(0);
  useEffect(() => modelador?.suscribir(['selection.changed'], () => setCambioSeleccion((n) => n + 1)), [modelador]);
  const alineable = modelador?.alineable?.() ?? { alinear: false, distribuir: false };
  useEffect(() => { if (modelador !== null) finishStartup(); }, [modelador]);
  // #1030. `selection.changed` too: `abrir` fires it on the new diagram, which has nothing to undo.
  const [datosPerdidos, setDatosPerdidos] = useState(false);
  useEffect(() => modelador?.suscribir(['commandStack.changed', 'selection.changed'], () => setDatosPerdidos(modelador.datosPerdidos?.() ?? false)), [modelador]);
  // Lote M, C2: a click on a lane's name in the Resources step picks it (carrilClic.ts), and the
  // panel lists the lanes in their visual order with their names.
  useEffect(() => (modelador === null ? undefined : aplicarCarriles(modelador)), [modelador]);
  // Lote M, C7: the Resources hint names lanes only when there are some to click (C2); a pool never.
  const hayCarriles = (useCarriles()?.length ?? 0) > 0;
  const [estado, setEstado] = useState<EstadoLienzo>({
    zoom: 1,
    elementos: 0,
    avisos: 0,
    perdidas: [],
    refsRotas: [],
    error: null,
  });
  useEffect(() => { if (modelador === null && estado.error !== null) failStartup(); }, [modelador, estado.error]);
  // The ref of `MapCanvas`: the registry is where it is held, not a copy of it.
  const [lienzoMapa] = useState((): React.MutableRefObject<MapCanvasHandle | null> => ({
    get current() { return registry.get('map'); },
    set current(handle) { registry.set('map', handle); },
  }));
  /** What is being typed on the canvas shown — a name on the map included (#1046) — or in a field goes into the model. */
  function confirmarEdicion(): void {
    confirmarEdicionEnCurso(lienzoMapa.current?.diagrama()?.get('directEditing') ?? serviciosDe(modelador)?.directEditing);
  }
  return { keeper, modelador, setModelador, lienzoMapa, confirmarEdicion, alineable, datosPerdidos, setDatosPerdidos, hayCarriles, estado, setEstado };
}

/** Which change and which load of the model is on the canvas, and whether its reparse is still to land. */
export function useCanvasLoad() {
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);
  /**
   * #973: which load is on the canvas, one more each time a document or process is put on it. Two
   * versions of a project share process id and model revision, so those cannot tell them apart: a
   * read of the canvas that lands under another load is discarded. The ref changes with the canvas,
   * the state with the render that follows, as `revisionRef` and `revision` do.
   */
  const [carga, setCarga] = useState(0);
  const cargaRef = useRef(0);
  /**
   * #431: an edit is not settled until its deferred reparse and the #420 seeding it triggers have
   * landed; a Run pressed before that waits (`ejecutarPendiente`) instead of running without the
   * seeds and being cancelled by them a moment later. The ref is what Run reads: it is set in the
   * canvas's own event, before React renders the edit; the state is what wakes the waiting Run.
   */
  const [reparseando, setReparseandoEstado] = useState(false);
  const reparseandoRef = useRef(false);
  const setReparseando = (valor: boolean): void => { reparseandoRef.current = valor; setReparseandoEstado(valor); };
  return { revision, setRevision, revisionRef, carga, setCarga, cargaRef, reparseando, reparseandoRef, setReparseando };
}

/** What the canvas says of itself to the shell: a change of the model, another document on it. No React hook inside. */
export function canvasLoadHandlers(de: {
  readonly revisionRef: React.MutableRefObject<number>;
  readonly cargaRef: React.MutableRefObject<number>;
  readonly setRevision: (revision: number) => void;
  readonly setCarga: (carga: number) => void;
  readonly setReparseando: (valor: boolean) => void;
  readonly setEjecutarPendiente: (pendiente: boolean) => void;
  readonly setCorrida: (corrida: Corrida | null) => void;
  readonly cancelarCorrida: () => void;
}) {
  const { revisionRef, cargaRef, setRevision, setCarga, setReparseando, setEjecutarPendiente, setCorrida, cancelarCorrida } = de;
  /**
   * The model on the canvas changed: its revision goes one up, the live reparse starts and the run
   * in flight is dropped. From the command stack, and from a catalog change that rewrites the canvas
   * process outside it (#675). A function declaration: the subscription below is made once per canvas.
   */
  function alCambiarModelo(): void {
    revisionRef.current += 1;
    setRevision(revisionRef.current);
    setReparseando(true);
    cancelarCorrida();
    setCorrida(null);
  }
  /** #973: `modelador.abrir` has just put another document or process on the canvas; what was in flight belongs to the previous one. */
  function anunciarCarga(modelo: ProcessDocument['model']): void {
    cargaRef.current += 1; setCarga(cargaRef.current);
    revisionRef.current = modelo.revision; setRevision(modelo.revision);
    setEjecutarPendiente(false);
    cancelarCorrida();
  }
  return { alCambiarModelo, anunciarCarga };
}

/** The map canvas: its chunk, and the BPMN keyboard it takes over while it is shown. */
export function useMapCanvas(de: {
  readonly modelador: Modelador | null;
  readonly hayMapa: boolean;
  readonly bpmnEnLienzo: boolean;
  readonly keeper: CanvasKeeper;
  /** The id of the map shown, or none. */
  readonly mapa: string | undefined;
}) {
  const { modelador, hayMapa, bpmnEnLienzo, keeper, mapa } = de;
  // While rendering, so that the cleanup of a map canvas in this very commit already knows.
  keeper.showing(mapa);
  useEffect(() => { keeper.prune(); }, [keeper, mapa]);
  /**
   * #794: the map canvas (`mapa/MapCanvas.tsx`), its own chunk, loaded the first time a map is shown;
   * until then, and if it fails to load, the read-only `MapView` draws the map.
   */
  const [moduloMapa, setModuloMapa] = useState<typeof import('./mapa/MapCanvas') | 'fallo' | null>(null);
  useEffect(() => {
    if (hayMapa && moduloMapa === null) import('./mapa/MapCanvas').then(setModuloMapa, () => setModuloMapa('fallo'));
  }, [hayMapa, moduloMapa]);
  const LienzoMapa = typeof moduloMapa === 'object' && moduloMapa !== null ? moduloMapa.MapCanvas : null;
  const conLienzoMapa = hayMapa && LienzoMapa !== null;
  // #794: the hidden BPMN canvas does not listen to keys while a map is shown.
  useEffect(() => { modelador?.teclado?.(bpmnEnLienzo); }, [modelador, bpmnEnLienzo]);
  return { LienzoMapa, conLienzoMapa };
}

/** What Results and Simulate paint on the canvas. */
export function useCanvasLayers(de: {
  readonly modelador: Modelador | null;
  readonly modo: ModoId;
  readonly locale: Locale;
  readonly corrida: Corrida | null;
  readonly verCuellos: boolean;
  readonly tareasIr: string[];
  readonly rutasActivas: boolean;
  readonly ir: ProcessIR | null;
  readonly escenarios: Escenarios;
  readonly escenarioId: string;
  readonly seleccion: string | null;
  readonly pasoVisible: PasoId | null;
  readonly escenarioResuelto: (archivo: string, escenarios: Escenarios) => { resuelto: unknown; error: string | null };
  readonly cambiarEscenario: (archivo: string, escenario: Record<string, unknown>) => void;
}): void {
  const {
    modelador, modo, locale, corrida, verCuellos, tareasIr, rutasActivas, ir, escenarios, escenarioId, seleccion,
    pasoVisible, escenarioResuelto, cambiarEscenario,
  } = de;
  // Único punto donde se pinta o se limpia el overlay. Todo lo que puede cambiarlo —terminar una
  // corrida, elegir otro escenario, abrir otro `.bpmn`, mover el interruptor, remontar el lienzo—
  // pasa por aquí, y `cuellos` es idempotente, así que repetirlo no acumula nada. Lote M: it is the
  // Results heat map, so it shows in Results only (the modelling canvas stays clean), and never
  // under «Validate paths» (LILA-065), whose token walk does not mix with the tint.
  useEffect(() => {
    // El idioma está en las dependencias porque la etiqueta del overlay se escribe en el lienzo,
    // fuera de React: sin esto se quedaría en el idioma en el que se pintó (LILA-210).
    modelador?.cuellos(corrida === null ? null : { ...corrida, calor: { tareas: tareasIr } }, modo === 'resultados' && verCuellos && !rutasActivas);
  }, [modelador, corrida, verCuellos, modo, locale, tareasIr, rutasActivas]);
  // Lote M, C4 and C1: the Simulate layers of the canvas, from the panel's step on screen. The
  // percentages of every splitting gateway's outgoing flows are fields in Routes and text in the
  // other steps; under each element, the step's own parameter (`etiquetasPaso.ts`). Neither shows
  // outside Simulate, so they never meet the Results heat map. Both are idempotent, like `cuellos`.
  useEffect(() => {
    if (modelador === null) return;
    if (modo !== 'simular' || ir === null) {
      modelador.porcentajes?.(null);
      modelador.etiquetasPaso?.(null);
      return;
    }
    const delta = escenarios[escenarioId] ?? {};
    const { resuelto: r, error } = escenarioResuelto(escenarioId, escenarios);
    const resuelto = (error === null ? r : delta) as Record<string, unknown>;
    const referencia = delta['extends'];
    const padre = typeof referencia === 'string'
      ? (escenarioResuelto(resolveScenarioPath(escenarioId, referencia), escenarios).resuelto as Record<string, unknown>)
      : null;
    modelador.porcentajes?.(construirEtiquetas({
      ir,
      resuelto,
      editable: pasoVisible === 'routes',
      seleccion,
      onCambiar: (flujo, porcentaje) => { cambiarEscenario(escenarioId, escribirPorcentaje(delta, padre, flujo, porcentaje)); },
      // A field reports its flow, a text box outside Routes only its gateway (which opens Routes).
      onEnfocar: (compuerta, flujo) => { modelador.seleccionar?.(flujo ?? compuerta); },
    }));
    const run = resuelto['run'];
    const unidad = typeof run === 'object' && run !== null ? (run as Record<string, unknown>)['baseTimeUnit'] : undefined;
    modelador.etiquetasPaso?.(pasoVisible === null ? null : {
      paso: pasoVisible,
      resuelto,
      ir,
      unidad: esUnidadTiempo(unidad) ? unidad : 's',
      originalIds: ir.source.originalIds,
    });
    // `cambiarEscenario` is recreated every render and reads nothing stale that the deps miss.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelador, modo, ir, escenarios, escenarioId, seleccion, pasoVisible, locale]);
  // Lote M, C6: in Routes, the selected gateway's outgoing flows in the accent colour (design 1b).
  useEffect(() => {
    const canvas = modelador?.servicios.canvas;
    if (canvas === undefined) return;
    marcarSalientes(canvas, modo === 'simular' && pasoVisible === 'routes' ? flujosSalientes(ir, seleccion) : []);
  }, [modelador, modo, pasoVisible, ir, seleccion]);
}

/** The validation discs, and the news of each command on the canvas. */
export function useCanvasMarks(de: {
  readonly modelador: Modelador | null;
  readonly validacion: Parameters<Modelador['validacion']>[0];
  readonly rutasActivas: boolean;
  readonly locale: Locale;
  readonly alCambiarModelo: () => void;
}): void {
  const { modelador, validacion, rutasActivas, locale, alCambiarModelo } = de;
  // Único punto donde se pintan o se quitan los marcadores. Cualquier cosa que cambie los
  // problemas —editar el escenario en el panel, editar el diagrama (revision -> `ir` nuevo),
  // abrir otro proyecto, cambiar de tema (lienzo remontado)— pasa por aquí, y
  // `Modelador.validacion` es idempotente. En «Validar rutas» (LILA-065) se apaga: los discos de
  // validación no se pintan sobre la animación de tokens.
  useEffect(() => {
    // Same reason as the overlay for carrying the locale: the `title` of the disc is written by
    // `ValidationMarkers` onto the canvas DOM. The messages inside are the engine's, and since
    // #280 `validacion` is already recomputed in the active locale (see the `useMemo` above).
    modelador?.validacion(rutasActivas ? null : validacion);
  }, [modelador, validacion, rutasActivas, locale]);

  useEffect(() => {
    if (modelador === null) return;
    return modelador.suscribir(['commandStack.changed'], alCambiarModelo);
  }, [modelador]);
}

/** The IR and the model errors of what the canvas holds, parsed again a moment after it changes. */
export function useCanvasReparse(de: {
  readonly modelador: Modelador | null;
  readonly carga: number;
  readonly revision: number;
  readonly cargaRef: React.MutableRefObject<number>;
  readonly revisionRef: React.MutableRefObject<number>;
  readonly locale: Locale;
  readonly escenariosVivos: React.MutableRefObject<Escenarios>;
  readonly setIr: (ir: ProcessIR | null) => void;
  readonly setOtrosProcesos: (otros: ValidatedBpmnModel['elsewhere']) => void;
  readonly setErroresModelo: (errores: readonly (ErrorDeModelo & { name?: string })[]) => void;
  readonly setReparseando: (valor: boolean) => void;
}): void {
  const {
    modelador, carga, revision, cargaRef, revisionRef, locale, escenariosVivos, setIr, setOtrosProcesos, setErroresModelo,
    setReparseando,
  } = de;
  // Reparsear la revisión reciente, sin aceptar un parseo anterior que termine tarde.
  useEffect(() => {
    if (modelador === null) return;
    let montado = true;
    // The refs too (#973): the canvas changes before the render that cleans this effect up.
    const vigente = (): boolean => montado && carga === cargaRef.current && revision === revisionRef.current;
    const timer = setTimeout(() => {
      // `validateBpmnModel` is `parseBpmn` plus the engine's `validate()`, and never throws for an
      // invalid model: its `ir` is the same one `parseBpmn` returns (#455).
      // #546: the process the scenarios target is the one shown and run, wherever its pool is.
      const scenarios = Object.values(escenariosVivos.current);
      void modelador.exportar().then((xml) => validateBpmnModel(xml, { locale, scenarios })).then((informe) => {
        if (!vigente()) return;
        setIr(informe.ir); setOtrosProcesos(informe.elsewhere);
        // Unsupported elements never enter the IR, so the panel cannot read their name from it:
        // it comes from the canvas (seams QA of #476, E2 × E5).
        // #722: every error Run would raise for this model, not only `E-NOSOP`.
        const errores = erroresDeModeloEnVivo(informe);
        const ids = new Set(errores.filter((p) => p.code === 'E-NOSOP').map((p) => p.id));
        const nombres = new Map(modelador.servicios.elementRegistry.filter((el) => el.id !== undefined && ids.has(el.id)).map((el) => [el.id, el.businessObject?.name]));
        setErroresModelo(errores.map((p) => { const name = nombres.get(p.id); return name === undefined ? p : { ...p, name }; }));
      }).catch(() => { if (vigente()) { setIr(null); setErroresModelo([]); setReparseando(false); } });
    }, 150);
    return () => { montado = false; clearTimeout(timer); };
    // The locale reparses because the model's messages are the engine's, in the active language.
  }, [modelador, carga, revision, locale]);
}
