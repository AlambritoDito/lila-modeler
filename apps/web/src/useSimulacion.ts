/**
 * #1095: scenarios, runs, comparison and replay, with the problems and counts, out of `App.tsx`
 * (step 5 of its split, design 4.8). Several pieces and not one so that every effect runs where it
 * ran: `useSimulacion` holds the state, which the other hooks of `App.tsx` need early, and the rest
 * is given what the shell holds, so it is called later. The views stay drawn by `App.tsx`.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ValidatedBpmnModel } from '@lila-modeler/engine/bpmn';
import { resolveExtends, type ResolvedScenario } from '@lila-modeler/engine/schema';
import { isCurrentRun, lastSavedRun, nextScenarioRevisions, storedRun } from '@lila-modeler/engine/project';
import type { ProcessIR, SimulationProgress } from '@lila-modeler/engine';
// Los dos escenarios del benchmark viajan en el bundle por la misma razón que el modelo: son lo
// único que la app trae de serie, y con ellos «cambiar de escenario» ya es una acción real de la
// UI (aceptación de LILA-064). Abrir escenarios propios es LILA-061.
import asIsJson from '../../../examples/pedido/as-is.scenario.json';
import toBeJson from '../../../examples/pedido/to-be-3-cajeros.scenario.json';
import type { Corrida } from './BottleneckOverlay';
import type { PestanaDock } from './DockSimular';
import type { LogDeCorrida } from './GraficasResultados';
import { getLocale, strings, type Locale } from './i18n';
import type { ModoId } from './ids';
import type { EstadoLienzo, Modelador } from './Modeler';
import { problemasDeModelo, type ErrorDeModelo } from './modeloEnVivo';
import { defaultElement } from './project';
import { buildReplay, LOG_SAMPLE_LIMIT } from './replay/replayModel';
import { duplicarEscenario, problemasEscenario, type Problema } from './ScenarioPanel';
import { runInWorker } from './simulationClient';
import { prepareSimulation } from './simulationGate';
import type { ProjectDocument, StoredRun } from './store/ProjectStore';
import { problemasPorElemento } from './ValidationMarkers';
import type { OpcionComparar } from './VistaComparar';

/** Escenarios de la sesión, por nombre de archivo (el que resuelve `extends`). */
export type Escenarios = Readonly<Record<string, Record<string, unknown>>>;

/** Los dos del benchmark; el panel de escenario (LILA-061) añade copias a este mismo mapa. */
const ESCENARIOS_INICIALES: Escenarios = {
  'as-is.scenario.json': asIsJson as Record<string, unknown>,
  'to-be-3-cajeros.scenario.json': toBeJson as Record<string, unknown>,
};

/** Etiqueta del selector: el `name` del escenario, que es lo que también imprime la CLI. */
export function etiquetaEscenario(archivo: string, escenarios: Escenarios): string {
  const nombre = escenarios[archivo]?.['name'];
  return typeof nombre === 'string' ? nombre : archivo;
}

/**
 * El escenario activo con `extends` ya aplicado, que es lo que valida el lint (§ 6 de
 * `docs/SCENARIO_FORMAT.md`) y lo mismo que resuelve el panel de escenario. Con la cadena rota
 * se lintea el delta tal cual y el fallo de la herencia cuenta como un error más, igual que en el panel;
 * dejar los chips en blanco escondería el resto de los problemas.
 */
export function escenarioResuelto(archivo: string, escenarios: Escenarios): { resuelto: unknown; error: string | null } {
  const S = strings();
  try {
    return { error: null, resuelto: resolveExtends(archivo, (ruta) => {
      const encontrado = escenarios[ruta];
      if (encontrado === undefined) throw new Error(S.app.errorEscenarioDesconocido(ruta));
      return encontrado;
    }, getLocale()) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), resuelto: escenarios[archivo] ?? {} };
  }
}

/**
 * Semilla que se usaría al simular, para la barra de estado (`docs/design/01-modelar-1440.png`).
 * Sale del escenario **resuelto**: `to-be-3-cajeros` no declara `run`, lo hereda por `extends`,
 * y `resolveExtends` es la misma función con la que `prepareSimulation` arma la corrida. Si el
 * escenario está a medio editar y no resuelve, la barra enseña «—» en vez de romperse.
 */
export function semillaEscenario(archivo: string, escenarios: Escenarios): string {
  const S = strings();
  try {
    const run = resolveExtends(archivo, (p) => escenarios[p] ?? {})['run'] as { seed?: unknown } | undefined;
    return run?.seed === undefined ? S.app.sinValor : String(run.seed);
  } catch { return S.app.sinValor; }
}

/** Fase de la simulación, para lo que enseña el panel derecho. */
export type EstadoSim =
  | { tipo: 'inactivo' }
  | { tipo: 'simulando'; progreso: SimulationProgress | null }
  | { tipo: 'error'; mensaje: string };

/** The state of scenarios, runs and comparison. Called where `baseId` was declared. */
export function useSimulacion() {
  const [baseId, setBaseId] = useState('as-is.scenario.json');
  const [ejecutarPendiente, setEjecutarPendiente] = useState(false);
  const [runs, setRuns] = useState<StoredRun[]>([]);
  const [scenarioRevisions, setScenarioRevisions] = useState<Record<string, number>>({});
  const [escenarioId, setEscenarioId] = useState('as-is.scenario.json');
  // Los escenarios se editan en el panel (LILA-061), así que dejan de ser una constante de
  // módulo: el mapa entero es estado, y `simular()` corre siempre lo que el panel tiene ahora.
  const [escenarios, setEscenarios] = useState<Escenarios>(ESCENARIOS_INICIALES);
  /** `elsewhere` of the live reparse: the ids of the file's other processes (#546). */
  const [otrosProcesos, setOtrosProcesos] = useState<ValidatedBpmnModel['elsewhere']>({});
  /** The scenarios as they are now, for the reparse that does not rerun when they change (#546). */
  const escenariosVivos = useRef(escenarios);
  escenariosVivos.current = escenarios;
  // IR del diagrama del lienzo, para que el panel valide con `validateScenario` (reglas R3…R14)
  // y no solo con el esquema. `null` mientras no se haya podido parsear.
  const [ir, setIr] = useState<ProcessIR | null>(null);
  /**
   * The errors of the canvas model, from the same deferred reparse that sets `ir`: the constructs
   * the simulator does not run (`E-NOSOP`, #455) and, since #722, the structural ones Run raises
   * (`E-INALCANZABLE`, `E-GATEWAY-SIN-ARISTAS`, `E-SIN-START`…). An empty «New» has none (#409):
   * see `erroresDeModeloEnVivo`. `name` is read from the canvas for what the IR does not hold.
   */
  const [erroresModelo, setErroresModelo] = useState<readonly (ErrorDeModelo & { name?: string })[]>([]);
  // La última corrida y el interruptor son todo el estado del overlay (LILA-064). Poner
  // `corrida` a `null` es lo que "apaga" el overlay al cambiar de escenario o de modelo: no hay
  // una segunda ruta de limpieza que se pueda olvidar de correr.
  const [corrida, setCorrida] = useState<Corrida | null>(null);
  /** Results' «Heat map» layer (it took the place of the Simulate panel's «Bottlenecks» switch). */
  const [verCuellos, setVerCuellos] = useState(true);
  /** Results' «Tokens» layer: the time bar and the replay on the same map (it replaced Animate). */
  const [verTokens, setVerTokens] = useState(true);
  /** The tokens playing; Space and the bar's button flip it. */
  const [reproduciendo, setReproduciendo] = useState(false);
  /**
   * Compare inside Results (Lote M): `ref` is the reference (left map, the base of every delta),
   * `otro` the scenario compared with it. A side without a current run is simulated by the effect
   * below («simulated when picked»); `fallaComparar` holds the side that failed, for its card.
   */
  const [comparacion, setComparacion] = useState<{ ref: string; otro: string } | null>(null);
  const [fallaComparar, setFallaComparar] = useState<{ id: string; mensaje: string } | null>(null);
  /** The comparison side being simulated right now, if the run in flight is one. */
  const ladoEnVuelo = useRef<string | null>(null);
  /** A comparison side whose run was cancelled: it waits on its card for Retry (QA of #603). */
  const [pausaComparar, setPausaComparar] = useState<string | null>(null);
  /** Sides already simulated for the comparison at a revision, so a run that fails is not retried in a loop. */
  const intentosComparar = useRef(new Set<string>());
  /** The scenario each duplicate came from (this session): its first run opens compared with it. */
  const origenDuplicado = useRef(new Map<string, string>());
  const [sim, setSim] = useState<EstadoSim>({ tipo: 'inactivo' });
  // Corrida en vuelo. `runInWorker` traduce `abort()` a `worker.terminate()` (LILA-059), que es
  // la única forma real de pararla: `simulate` es síncrono y el worker no lee su cola mientras
  // corre. Sin esto, cambiar de escenario a mitad de una corrida deja el worker vivo y su
  // resultado llega tarde y pinta el overlay del escenario **anterior** sobre el selector nuevo
  // — justo lo contrario de la aceptación de LILA-064, y verificado en navegador.
  const enVuelo = useRef<AbortController | null>(null);
  /**
   * Event log of each run, by run id (#331). It is memory only, on purpose: `StoredRun` and the
   * `.lila` container carry the `RunResult`, not the log — up to ten thousand rows per run would
   * multiply the size of a saved project for something only the replay reads.
   *
   * // ponytail: reopening a `.lila` therefore animates nothing until the scenario is run again,
   * // which is what `S.animacion.sinLog` says. Upgrade path: an optional `log.jsonl` entry in
   * // the container, gated by a setting.
   */
  const logs = useRef(new Map<string, LogDeCorrida>());
  /**
   * #420: a start or task drawn on the canvas gets `defaultElement` in each BASE scenario (the
   * ones without `extends`), so a process built from «New» runs with numbers. Only nodes new
   * against the previous IR, only entries that do not exist, and only the first start with
   * arrivals (`triggerCount` or `interTriggerTimer`). A seeded node that goes away (delete, ⌘Z) takes its untouched seed with it: an entry
   * for an id that is not in the model is E-ELEMENTO-DESCONOCIDO and would block Run.
   * #534: a node that comes back (⌘Z of a delete, a pool's process simulated again) is not new: it
   * gets back the seed it took away, and one that never had a seed gets none.
   * ponytail: «untouched» is a JSON.stringify comparison with the seed and the seeds are tracked per
   * id, not per scenario; an edit reverted by hand in another key order counts as edited. Move to a
   * per-scenario record with a structural equal if that ever matters.
   */
  const nodosVistos = useRef<Set<string> | null>(null);
  const sembrados = useRef(new Map<string, Record<string, unknown>>());
  /** Every node id seen since the project was opened, the baseline included. */
  const conocidos = useRef(new Set<string>());
  return {
    baseId, setBaseId, ejecutarPendiente, setEjecutarPendiente, runs, setRuns, scenarioRevisions,
    setScenarioRevisions, escenarioId, setEscenarioId, escenarios, setEscenarios, otrosProcesos, setOtrosProcesos,
    escenariosVivos, ir, setIr, erroresModelo, setErroresModelo, corrida, setCorrida, verCuellos, setVerCuellos,
    verTokens, setVerTokens, reproduciendo, setReproduciendo, comparacion, setComparacion, fallaComparar,
    setFallaComparar, ladoEnVuelo, pausaComparar, setPausaComparar, intentosComparar, origenDuplicado, sim, setSim,
    enVuelo, logs, nodosVistos, sembrados, conocidos,
  };
}

type Simulacion = ReturnType<typeof useSimulacion>;

/** The run each scenario shows and the replay of the chosen one. No state of its own; called where `vigenteDe` was. */
export function useCorridas(simulacion: Simulacion, de: { readonly revision: number }) {
  const { revision } = de;
  const { baseId, runs, scenarioRevisions, escenarioId, escenarios, ir, setCorrida, logs } = simulacion;
  /** The current run Results shows for a scenario: the last saved one (#924), as the process card picks it. */
  const vigenteDe = (name: string): StoredRun | undefined => lastSavedRun({
    runs: runs.filter((r) => r.scenarioName === name && isCurrentRun(r, revision, scenarioRevisions)),
    model: { revision }, scenarios: escenarios, scenarioRevisions,
  })?.run;
  const latest = Object.keys(escenarios).flatMap((name) => {
    const run = vigenteDe(name);
    return run ? [run] : [];
  });
  const ordered = [...latest].sort((a, b) => Number(b.scenarioName === baseId) - Number(a.scenarioName === baseId));
  const comparable = ordered.length >= 2 && ordered.some((r) => r.scenarioName === baseId);

  /** Última corrida válida del escenario elegido: la que pintan el overlay y la animación (#331). */
  const corridaActual = useMemo(
    () => vigenteDe(escenarioId),
    [runs, escenarioId, revision, escenarios, scenarioRevisions],
  );

  useEffect(() => {
    const run = corridaActual;
    setCorrida(run && ir ? { result: run.result, scenario: run.inputs.scenario as unknown as ResolvedScenario, originalIds: ir.source.originalIds } : null);
  }, [corridaActual, ir]);

  /**
   * Replay of that run's event log, or `null` when there is no run for the scenario or the log is
   * no longer in memory (a project reopened from a file). Rebuilt only when the run changes: it
   * walks the log once, and the clock of `Replay.tsx` reads it without touching the engine.
   */
  const replay = useMemo(() => {
    const log = corridaActual === undefined ? undefined : logs.current.get(corridaActual.id);
    if (log === undefined || ir === null || corridaActual === undefined) return null;
    return buildReplay(log.rows, ir, corridaActual.inputs.scenario as unknown as ResolvedScenario,
      { truncated: log.truncated });
  }, [corridaActual, ir]);
  return { latest, corridaActual, replay };
}

/** What the person does to scenarios and runs, and the #420 seeding. Plain closures, no React hook inside. */
export function accionesDeSimulacion(simulacion: Simulacion, de: {
  readonly modelador: Modelador | null;
  readonly modo: ModoId;
  readonly elegirModo: (m: ModoId) => void;
  readonly setSeleccion: (id: string | null) => void;
  readonly latest: readonly StoredRun[];
}) {
  const { modelador, modo, elegirModo, setSeleccion, latest } = de;
  const {
    setScenarioRevisions, escenarioId, setEscenarioId, escenarios, setEscenarios, escenariosVivos, ir, setCorrida,
    ladoEnVuelo, setPausaComparar, intentosComparar, origenDuplicado, setSim, enVuelo, nodosVistos, sembrados,
    conocidos,
  } = simulacion;
  /** Mata la corrida en vuelo, si la hay. Idempotente. */
  function cancelarCorrida(): void {
    // QA of #603: a comparison side cancelled here waits on its card for Retry.
    const lado = ladoEnVuelo.current;
    if (lado !== null && enVuelo.current !== null) {
      ladoEnVuelo.current = null;
      for (const k of [...intentosComparar.current]) if (k.startsWith(`${lado}@`)) intentosComparar.current.delete(k);
      setPausaComparar(lado);
    }
    enVuelo.current?.abort();
    enVuelo.current = null;
    setSim({ tipo: 'inactivo' });
  }

  /**
   * Cambiar de escenario invalida el resultado anterior: el overlay se limpia aquí y se vuelve a
   * pintar cuando termine la corrida nueva. La corrida en vuelo es del escenario viejo, así que se
   * mata: si no, terminaría después y pintaría sus cuellos de botella bajo el nombre del nuevo.
   */
  function elegirEscenario(id: string): void {
    setEscenarioId(id);
    soltarSeleccion();
    cancelarCorrida();
    const run = latest.find((r) => r.scenarioName === id);
    setCorrida(run && ir ? { result: run.result, scenario: run.inputs.scenario as unknown as ResolvedScenario, originalIds: ir.source.originalIds } : null);
  }

  /** Every write to an existing scenario: the panel (docked or detached) and the #420 seeding. */
  function cambiarEscenario(archivo: string, escenario: Record<string, unknown>): void {
    escenariosVivos.current = { ...escenariosVivos.current, [archivo]: escenario };
    setEscenarios((previos) => ({ ...previos, [archivo]: escenario }));
    // Editing an `extends` parent also invalidates its descendants.
    setScenarioRevisions((previous) => nextScenarioRevisions([archivo], escenarios, previous));
    // The scenario changed, so the result on screen belongs to the previous one: same treatment
    // as picking another scenario in the selector (LILA-064).
    cancelarCorrida();
    setCorrida(null);
  }

  /**
   * «Duplicate» of «Scenario ▾» (#581): the copy extends the active scenario, becomes the active
   * one with its name ready to edit in the dropdown, and remembers where it came from so its first
   * run opens compared with it. A copy is made to be changed, so Results gives way to Simulate.
   */
  function duplicarActivo(): { archivo: string; nombre: string } {
    const copia = duplicarEscenario(escenarioId, escenarios[escenarioId] ?? {}, Object.keys(escenarios));
    anadirEscenario(copia.archivo, copia.escenario);
    origenDuplicado.current.set(copia.archivo, escenarioId);
    if (modo === 'resultados') elegirModo('simular');
    return { archivo: copia.archivo, nombre: String(copia.escenario['name'] ?? copia.archivo) };
  }

  /** A new scenario (a duplicate, from the dropdown or the panel) becomes the active one. */
  function anadirEscenario(archivo: string, escenario: Record<string, unknown>): void {
    setEscenarios((previos) => ({ ...previos, [archivo]: escenario }));
    // Cualquier padre extends editado invalida también sus descendientes.
    setScenarioRevisions((previous) => nextScenarioRevisions([archivo], escenarios, previous));
    setEscenarioId(archivo);
    soltarSeleccion();
    cancelarCorrida();
    setCorrida(null);
  }

  /**
   * Lote M: another scenario starts with nothing selected. A selection left from the previous one
   * (the «Approved» flow of Routes) would filter the next step to that element only, so the copy's
   * Resources would open on «selected element» instead of the resource list.
   */
  function soltarSeleccion(): void {
    setSeleccion(null);
    modelador?.servicios.selection.select([]);
  }

  /** Seeds the scenarios for the nodes `ir` adds or drops; `ir` is the one seen from now on. */
  function sembrar(ir: ProcessIR): void {
    const vistos = nodosVistos.current;
    nodosVistos.current = new Set(Object.keys(ir.nodes));
    const vuelven = new Set([...nodosVistos.current].filter((id) => conocidos.current.has(id)));
    for (const id of nodosVistos.current) conocidos.current.add(id);
    // The first IR after opening a project is only a baseline: opening never modifies it.
    if (vistos === null) return;
    const nuevos = Object.keys(ir.nodes).filter((id) => !vistos.has(id));
    // A seed stays known while its node is away, so the node gets it back if it returns.
    const idos = [...sembrados.current.keys()].filter((id) => vistos.has(id) && !(id in ir.nodes));
    if (nuevos.length === 0 && idos.length === 0) return;
    const igual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    for (const [archivo, escenario] of Object.entries(escenariosVivos.current)) {
      if (escenario['extends'] !== undefined) continue;
      const elements = { ...(escenario['elements'] as Record<string, Record<string, unknown>> | undefined) };
      let cambio = false;
      for (const id of idos) {
        if (id in elements && igual(elements[id], sembrados.current.get(id))) { delete elements[id]; cambio = true; }
      }
      for (const id of nuevos) {
        const type = ir.nodes[id]!.type;
        if ((type !== 'start' && type !== 'task') || elements[id] !== undefined) continue;
        if (vuelven.has(id) && !sembrados.current.has(id)) continue;
        if (type === 'start' && Object.entries(elements).some(([otro, e]) => ir.nodes[otro]?.type === 'start' && (e['triggerCount'] !== undefined || e['interTriggerTimer'] !== undefined))) continue;
        elements[id] = vuelven.has(id) ? structuredClone(sembrados.current.get(id)!) : defaultElement(type);
        sembrados.current.set(id, elements[id]);
        cambio = true;
      }
      if (cambio) cambiarEscenario(archivo, { ...escenario, elements });
    }
  }
  return { cancelarCorrida, elegirEscenario, cambiarEscenario, duplicarActivo, anadirEscenario, soltarSeleccion, sembrar };
}

/** Problems and counts of the chosen scenario and the canvas model. Called where `tareasIr` was. */
export function useProblemas(simulacion: Simulacion, de: {
  readonly modo: ModoId;
  readonly locale: Locale;
  readonly estado: EstadoLienzo;
  readonly projectProblems: NonNullable<ProjectDocument['problems']>;
  /** #1303: the warnings of the quality records, none while they are off (`calidad/problems.ts`). */
  readonly problemasCalidad: readonly Problema[];
}) {
  const { modo, locale, estado, projectProblems, problemasCalidad } = de;
  const { escenarioId, escenarios, otrosProcesos, ir, erroresModelo } = simulacion;
  /** Task ids of the IR: the heat map tints and labels tasks only (the result has no node types). */
  const tareasIr = useMemo(() => (ir === null ? [] : Object.keys(ir.nodes).filter((id) => ir.nodes[id]!.type === 'task')), [ir]);

  /**
   * Errores y avisos de ahora mismo (LILA-209): el lint del escenario activo —la misma lista
   * que cuenta la cabecera del panel de escenario, así que los dos números coinciden siempre—
   * más los que no cuelgan de ninguna figura: el diagnóstico del proyecto abierto y los avisos
   * de bpmn-js al importar.
   */
  /**
   * #455: a construct outside the simulated subset is a correct BPMN diagram while modelling, so
   * in Model it is a warning; in every other mode it is the error Run is going to raise. Run itself
   * is untouched: `simulationGate.ts` still fails with the engine's `E-NOSOP`.
   * #722: the structural errors of the same validation are listed too (`problemasDeModelo`).
   */
  /** Names of the unsupported elements, for the panel's headings (seams QA of #476). */
  const nombresModelo = useMemo(
    () => Object.fromEntries(erroresModelo.flatMap((p) => (p.name?.trim() ? [[p.id, p.name] as const] : []))),
    [erroresModelo],
  );
  const problemasModelo = useMemo<Problema[]>(() => problemasDeModelo(erroresModelo, modo === 'modelar'), [erroresModelo, modo]);

  const validacion = useMemo(
    () => {
      // Misma lista que la cabecera del panel de escenario: el fallo de la cadena `extends` va
      // delante de los problemas del delta sin resolver.
      const { resuelto, error } = escenarioResuelto(escenarioId, escenarios);
      // The messages of `problemasEscenario` are the engine's (zod and `validateScenario`) and
      // are shown verbatim; since #280 the engine is asked for them in the active locale.
      // A copy: the model's problems (#455) are appended to it, not to the lint's own list.
      const problemas = [...problemasEscenario(resuelto, ir, locale, otrosProcesos), ...problemasModelo];
      // ponytail (#409): an empty process («New») is not an error yet; the live reparse leaves its
      // `E-SIN-START`/`E-SIN-END` out (`erroresDeModeloEnVivo`) and Run says them.
      if (error !== null) problemas.unshift({ ruta: 'extends', mensaje: error, severidad: 'error' });
      // Not with the model's: those count in the badge of «Simulate» and go to the scenario panel.
      problemas.push(...problemasCalidad);
      // Sin figura: archivos ilegibles del proyecto, el diagrama que no abrió y los avisos de importar.
      // The list itself also goes to the Simulate dock's Warnings tab (#394).
      return { ...problemasPorElemento(problemas, { avisos: estado.avisos + projectProblems.filter((p) => p.encoding).length, errores: projectProblems.filter((p) => !p.encoding).length + (estado.error === null ? 0 : 1) }), problemas };
    },
    // The locale is in the dependencies for two reasons now: `escenarioResuelto` calls
    // `strings()` inside and this `useMemo` caches the text it returned (LILA-210), and since
    // #280 it also picks the language of the engine messages. Without it a broken `extends` —and
    // the whole lint— would stay in the language it was resolved in.
    [escenarioId, escenarios, ir, otrosProcesos, estado.avisos, estado.error, projectProblems, locale, problemasModelo, problemasCalidad],
  );
  return { tareasIr, nombresModelo, problemasModelo, validacion };
}

/** The run in flight dies with the app. Called where its effect was. */
export function useAbortarAlSalir(simulacion: Simulacion): void {
  const { enVuelo } = simulacion;
  useEffect(() => () => { enVuelo.current?.abort(); }, []);
}

/** #431 and #420: what a new IR sets off. Called where its effect was. */
export function useSembrado(simulacion: Simulacion, de: {
  readonly setReparseando: (valor: boolean) => void;
  readonly sembrar: (ir: ProcessIR) => void;
}): void {
  const { ir } = simulacion;
  const { setReparseando, sembrar } = de;
  useEffect(() => {
    // #431: batched with the seeding below, so a waiting Run sees the seeded scenarios.
    setReparseando(false);
    if (ir !== null) sembrar(ir);
    // Only a new IR is a new diagram; the scenarios are read as they are when the diagram changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ir]);
}

/** Run, the waiting Run and the comparison. Called where `simular` was. */
export function useSimular(simulacion: Simulacion, de: {
  readonly modelador: Modelador | null;
  readonly bpmnEnLienzo: boolean;
  readonly confirmarEdicion: () => void;
  readonly reparseando: boolean;
  readonly reparseandoRef: React.MutableRefObject<boolean>;
  readonly revision: number;
  readonly revisionRef: React.MutableRefObject<number>;
  readonly locale: Locale;
  readonly modelosDeEscenarios: Parameters<typeof prepareSimulation>[3];
  readonly modo: ModoId;
  readonly elegirModo: (m: ModoId) => void;
  readonly setModo: (m: ModoId) => void;
  readonly setPestanaDock: (pestana: PestanaDock) => void;
  readonly latest: readonly StoredRun[];
  readonly cancelarCorrida: () => void;
}) {
  const {
    modelador, bpmnEnLienzo, confirmarEdicion, reparseando, reparseandoRef, revision, revisionRef, locale,
    modelosDeEscenarios, modo, elegirModo, setModo, setPestanaDock, latest, cancelarCorrida,
  } = de;
  const {
    baseId, ejecutarPendiente, setEjecutarPendiente, setRuns, scenarioRevisions, escenarioId, escenarios, setIr,
    setCorrida, setReproduciendo, comparacion, setComparacion, setFallaComparar, ladoEnVuelo, pausaComparar,
    setPausaComparar, intentosComparar, origenDuplicado, sim, setSim, enVuelo, logs,
  } = simulacion;
  /**
   * Corre el escenario elegido sobre lo que hay en el lienzo **ahora**: se exporta el XML y se
   * vuelve a parsear, así una tarea recién añadida entra en la simulación sin recargar nada. El
   * `ir.source.originalIds` que sale de ahí es el que deja al overlay pintar sobre los ids que
   * bpmn-js conoce cuando el archivo traía ids no-NCName (ver `BottleneckOverlay.ts`).
   */
  async function simular(objetivo: string = escenarioId, paraComparar = false): Promise<void> {
    if (modelador === null || !bpmnEnLienzo) return; // #1046: never the process hidden behind a map.
    // A label being typed (bpmn-js opens the editor on every append) is committed first, so Run
    // waits for that edit too instead of losing it and its own results to it (QA S1 of #507).
    // The same for a form field still being typed in (#509): `confirmarEdicion`.
    confirmarEdicion();
    // A comparison side waits for the reparse by itself (its effect re-runs when it settles).
    if (reparseandoRef.current) { if (!paraComparar) setEjecutarPendiente(true); return; }
    cancelarCorrida();
    const control = new AbortController();
    enVuelo.current = control;
    setSim({ progreso: null, tipo: 'simulando' });
    if (paraComparar) { setFallaComparar(null); setPausaComparar(null); }
    ladoEnVuelo.current = paraComparar ? objetivo : null;
    let ok = false;
    try {
      const modelRevision = revisionRef.current;
      const scenarioRevision = scenarioRevisions[objetivo] ?? 0;
      const xml = await modelador.exportar();
      // The language is decided when the run starts and travels with it: a run already stored
      // keeps the language it was produced in (its warnings are data, not text that is repainted).
      // A scenario lives (or will after «Save As») next to the project's `model.bpmn`, also for a
      // loose `ventas.bpmn` (#610); one that names the loose file itself (a CLI-style folder) runs too.
      const { ir, scenario, warnings } = await prepareSimulation(xml, objetivo, escenarios, modelosDeEscenarios, { locale });
      if (control.signal.aborted || enVuelo.current !== control) return;
      const { result: rawResult, logSample, cycleTimes } = await runInWorker(ir, scenario, {
        locale,
        logSampleLimit: LOG_SAMPLE_LIMIT,
        signal: control.signal,
        onProgress: (progreso) => {
          if (!control.signal.aborted && enVuelo.current === control) setSim({ progreso, tipo: 'simulando' });
        },
      });
      if (control.signal.aborted || enVuelo.current !== control || modelRevision !== revisionRef.current) return;
      const result = { ...rawResult, warnings: [...new Set([...warnings, ...rawResult.warnings])] };
      setIr(ir);
      const runId = crypto.randomUUID();
      logs.current.set(runId, { rows: logSample, truncated: logSample.length >= LOG_SAMPLE_LIMIT, ciclos: cycleTimes });
      // Only the last ten runs keep their log: ten thousand rows each is too much to hold for a
      // whole session of runs nobody will animate again (insertion order, so the oldest go first).
      for (const viejo of [...logs.current.keys()].slice(0, -10)) logs.current.delete(viejo);
      // The shape and the revisions of a stored run are the engine's (`storedRun`, #538), so a run an
      // agent saves with `lila run --save` is current here exactly when one of ours would be.
      setRuns((previous) => [...previous, storedRun({
        id: runId, scenarioName: objetivo, result, xml, modelRevision, scenarioRevision, savedAt: new Date().toISOString(),
        scenario: scenario as unknown as Record<string, unknown>,
      })]);
      if (objetivo === escenarioId) setCorrida({ originalIds: ir.source.originalIds, result, scenario });
      // Lote M (design 01, «if it ends well it moves to Results by itself»): a finished run lands in
      // Results, on the map, with the heat map, the bottlenecks, the KPIs and the tokens ready.
      // This replaces #394's «stay in Simulate with the dock open».
      // A comparison side lands where the person is: they may have left Results meanwhile.
      ok = true;
      if (!paraComparar) { setModo('resultados'); setReproduciendo(false); }
      // A duplicate's first run opens compared with the scenario it came from (#581, design 06):
      // Duplicate + the change + Simulate is the whole what-if.
      const origen = origenDuplicado.current.get(objetivo);
      if (!paraComparar && origen !== undefined && origen in escenarios) {
        origenDuplicado.current.delete(objetivo);
        setComparacion((c) => c ?? { ref: origen, otro: objetivo });
      }
      setSim({ tipo: 'inactivo' });
    } catch (e: unknown) {
      // Cancelar no es un error que enseñar: quien canceló ya dejó la UI como quería. Se
      // comprueba la señal y no el nombre de la excepción, porque `parseBpmn` puede fallar por
      // su cuenta después de que se haya cancelado.
      if (control.signal.aborted) return;
      const mensaje = e instanceof Error ? e.message : String(e);
      // A comparison side that fails is the comparison's card («B has problems»), not the active
      // scenario's error: Run on the active one did not fail.
      if (paraComparar) { ok = true; setFallaComparar({ id: objetivo, mensaje }); setSim({ tipo: 'inactivo' }); return; }
      setSim({ mensaje, tipo: 'error' });
      // The table lists the failure in its Warnings tab.
      setPestanaDock('avisos');
    } finally {
      if (enVuelo.current === control) { enVuelo.current = null; ladoEnVuelo.current = null; }
      // QA of #603: a comparison side whose run was cancelled (or went stale) must not leave
      // «Simulating…» on screen forever: it waits on its card for Retry instead of re-running.
      if (paraComparar && (control.signal.aborted || !ok)) {
        for (const k of [...intentosComparar.current]) if (k.startsWith(`${objetivo}@`)) intentosComparar.current.delete(k);
        setPausaComparar(objetivo);
      }
    }
  }

  useEffect(() => {
    if (reparseando || !ejecutarPendiente) return;
    setEjecutarPendiente(false);
    void simular();
    // `simular` is this render's, the one with the settled scenarios.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reparseando, ejecutarPendiente]);

  /**
   * «Simulated when picked» (design 06): a side of the comparison with no current run is run here,
   * one at a time, with its own seed and replications. Each side is tried once per revision of the
   * model and of that scenario, so a scenario that does not run shows its card instead of looping.
   */
  const faltaComparar = comparacion === null ? null
    : [comparacion.ref, comparacion.otro].find((id) => id in escenarios && !latest.some((r) => r.scenarioName === id)) ?? null;
  useEffect(() => {
    if (faltaComparar === null || faltaComparar === pausaComparar || modelador === null || !bpmnEnLienzo || reparseando || sim.tipo === 'simulando') return;
    const intento = `${faltaComparar}@${revision}:${scenarioRevisions[faltaComparar] ?? 0}`;
    if (intentosComparar.current.has(intento)) return;
    intentosComparar.current.add(intento);
    void simular(faltaComparar, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faltaComparar, pausaComparar, modelador, bpmnEnLienzo, reparseando, sim.tipo, revision, scenarioRevisions]);

  /**
   * «Compare with…» from Results (or ⌘K). Not comparing yet: the active scenario against `elegido`,
   * and the reference is the one the other descends from (`extends`), or the base scenario, or else
   * the active one. Already comparing («Choose scenario»): `elegido` replaces the other side.
   */
  function compararCon(elegido: string): void {
    setFallaComparar(null);
    setPausaComparar(null);
    intentosComparar.current.clear();
    if (comparacion !== null) {
      if (elegido !== comparacion.ref) setComparacion({ ref: comparacion.ref, otro: elegido });
    } else {
      const actual = escenarioId;
      if (elegido === actual) return;
      const desciende = (hijo: string, padre: string): boolean => {
        for (let p = escenarios[hijo]?.['extends'], n = 0; typeof p === 'string' && n < 20; p = escenarios[p]?.['extends'], n++) if (p === padre) return true;
        return false;
      };
      const ref = desciende(actual, elegido) || (elegido === baseId && !desciende(elegido, actual)) ? elegido : actual;
      setComparacion({ ref, otro: ref === elegido ? actual : elegido });
    }
    if (modo !== 'resultados') elegirModo('resultados');
  }
  /** The entries of «Compare with…»: every scenario not already on screen, «Simulated» or not. */
  const opcionesComparar: OpcionComparar[] = Object.keys(escenarios)
    .filter((id) => (comparacion === null ? id !== escenarioId : id !== comparacion.ref && id !== comparacion.otro))
    .map((id) => ({ id, nombre: etiquetaEscenario(id, escenarios), simulado: latest.some((r) => r.scenarioName === id) }));
  return { simular, compararCon, opcionesComparar };
}
