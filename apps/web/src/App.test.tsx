import type { SaveOutcome } from '../../desktop/src/bridge.js';
// @vitest-environment jsdom
import { hotelOrgRepository } from './catalogOrg.fixture';
import { Blob as NodeBlob } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, StrictMode, useEffect } from 'react';
import { startStartup, finishStartup } from './startup';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Modelador } from './Modeler';
import { annotateElement, parseBpmn } from '@lila-modeler/engine/bpmn';
import { parseScenario, type ResolvedScenario } from '@lila-modeler/engine/schema';
import { simulate } from '@lila-modeler/engine';
import { asVersion3, catalogTable, catalogTableWorkbook, decodeLila, lintCatalog, defaultScenario, processesOf, storedRun, withProcesses, decodeLilaArchive, encodeLila, lilaEntryNames, renderMapSvg, withCatalog, objectCard, withMaps, createQualityRecord, deleteQualityRecord, setQualityEnabled, updateQualityRecord, processSipoc, type ProcessSipoc, type QualityRecord } from '@lila-modeler/engine/project';
import { lecturasDeProceso, type FuenteKpi } from './KpiList';
import { DesktopStore } from './store/DesktopStore';
import { encodeProject, newModelXml, readLila, seedModelXml } from './project';
import type { ProjectDocument, ProjectSessionStore } from './store/ProjectStore';
import { App, temaClaro } from './App';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, hotelRepository, LEGACY_ROLE, RECEPTIONIST as RECEPTIONIST_HOTEL, SHIFT_SUPERVISOR } from './RaciView.fixture';
import { MODELOS_ILEGIBLES } from './modelosIlegibles.fixture';
import { ARCHIVE_LOST, DATA_LEAK, KEY_CARD_AUDIT, LOST_KEYS, NO_SHOW, OVERBOOKING, RECONCILIATION, RISK_CATALOG, riskHotelRepository, SCALE_5X5, TOKENISATION } from './RiskHotel.fixture';
import { HOTEL_POOLS_CATALOG } from './catalogPools.fixture';
import { useQualityHost } from './calidad/appHost';
import { qualityTexts } from './calidad/comun';
import { qualityUndo } from './catalogUndo';
import type { QualityHost } from './calidad/host';
import { hotelPoolsRepository } from '../../../packages/engine/test/project/fixtures/hotel-pools.js';
import { hotelArchive, PHOTO, QUALITY_FILES, QUALITY_RECORDS, qualityHotel } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { hotelWith, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { hotelTables } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { insightsHotelRepository, SYSTEM_MISSING } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { applyTheme } from './theme/applyTheme';
// The app boots in English (jsdom's `navigator.language` is `en-US`), so the texts this suite
// clicks and reads come from the base catalog instead of being written by hand: a literal here
// would only pin which language the catalog happens to be in.
import { en as T } from './strings.en';
// The Spanish catalog is only read by the language tests (LILA-210): what they assert is
// that the app switched catalogs, and the only honest way to say that is with the other one.
import { es as ES } from './strings.es';
import { version } from '../package.json';
import { atajoPorId, etiqueta, type AtajoId } from './atajos';
import { publicarCarriles } from './carrilClic';
import { createHash } from 'node:crypto';
import { storageKey } from './channel';
import { strFromU8, unzipSync } from 'fflate';
import { marcarBorrador } from './edicionEnCurso';
import { getLocale, setLocale } from './i18n';
import { draftOriginLines } from '@lila-modeler/engine/process-document';
import { menuTemplate } from '../../desktop/src/menu';
import { desktopStrings } from '../../desktop/src/strings';
import { APPLICATIONS_MAP_ID, mapKindsHotel } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, HOTEL_MAP, HOTEL_MAP_ENTRY, HOTEL_MAP_ID, hotelWithMaps, hotelWithMapsDocument } from './maps.fixture';

const mocks = vi.hoisted(() => ({ negativa: null as string | null, gate: vi.fn(), worker: vi.fn(), exportXml: vi.fn(), zoom: vi.fn(), ajustar: vi.fn(), changed: () => {}, scenarioChange: (_raw?: object) => {},
  // The panel header's Duplicate (C1): what App wires as the panel's `onDuplicar`.
  duplicarPanel: (_archivo: string, _escenario: Record<string, unknown>) => {},
  // #420: the scenario map the panel last received, to see what the seeding wrote.
  escenarios: {} as Record<string, { elements?: Record<string, unknown>; extends?: string }>,
  // #226: abrir y el overlay son mocks propios para poder fallar una apertura y mirar con qué
  // corrida se pinta o se limpia el lienzo.
  abrir: vi.fn(), cuellos: vi.fn(),
  // #1235: what the header of the process was told.
  vencida: undefined as string | null | undefined,
  // LILA-209: el shell lintea el escenario activo con la misma función que el panel; aquí se
  // sustituye por una lista fija para poder mirar los chips sin montar el panel de verdad.
  problemas: [] as { ruta: string; mensaje: string; severidad: 'error' | 'warning' }[], seleccionar: vi.fn(), validacion: vi.fn(),
  // LILA-065: enciende y apaga la animación de tokens de bpmn-js-token-simulation.
  simulacionTokens: vi.fn(),
  // LILA-113: `repintar` relee los tokens en el modelador vivo. `montajes` cuenta cuántas veces se
  // montó el lienzo: cambiar de tema ya no lo remonta, y ese es justamente el punto del ticket.
  repintar: vi.fn(), montajes: 0,
  // #451: the diagram as an image, and the browser-only ends of it (print, rasterise, download).
  exportarSvg: vi.fn(), imprimir: vi.fn(), aPng: vi.fn(), descargar: vi.fn(),
  // LILA-072: con `retrasarLienzo`, el lienzo falso NO avisa de que está listo al montar — el test
  // decide cuándo llamando a `mocks.listo()`, que es lo que separa "la app arrancó" de "el
  // modelador existe" y permite probar una ruta .bpmn que llega en medio.
  retrasarLienzo: false, listo: (() => {}) as () => void,
  // LILA-207: los servicios que la paleta usa para insertar una figura.
  fabricar: vi.fn(), crearFigura: vi.fn(), editarNombre: vi.fn(), arrastrar: vi.fn(),
  // #413: what the canvas has selected, for F2.
  seleccionados: [] as unknown[],
  // LILA-192/193: el shell publica pérdida e ids rotos por `onEstado`; aquí se guarda el
  // callback para poder empujar un estado de lienzo concreto desde los tests.
  publicarEstado: (_estado: unknown) => {},
  // #410: the command palette focuses the canvas after picking an element.
  enfocar: vi.fn(),
  // #782: whether the canvas draws an element; absent, as a canvas that cannot say.
  elemento: undefined as undefined | ((id: string) => unknown),
  // QA S1 of #507: the label editor bpmn-js opens on every append.
  edicionActiva: vi.fn(), completarEdicion: vi.fn(),
  // #453: how many shapes the selection has to align, what was asked, and the selection listener.
  alineable: vi.fn(), alinear: vi.fn(), seleccionCambio: () => {},
  // #461: the canvas double-click listener, to play a double-click on a call activity.
  dobleClic: ((_evento: unknown) => undefined) as (evento: unknown) => unknown,
  // The last props the results table received (its real rendering is `DockSimular.test.tsx`).
  dock: null as null | { pestana: string; plegada: boolean; corrida: { result: { warnings: string[]; bottlenecks: { elementId: string }[] } } | null;
    onPestana: (p: string) => void; onSeleccionar: (id: string) => void },
  // QA of #539: the canvas's `onSeleccion`, to play bpmn-js reporting a selection.
  onSeleccion: (_id: string | null) => {},
  // Lote M: the last props of the time bar over the Results map.
  replay: null as null | { reproduciendo?: boolean },
  // Lote M, C1: the props the shell wires into the Simulate panel.
  panel: {} as { seleccion?: string | null; onConteoProblemas?: (n: number) => void; onSimular?: () => void; sinSimular?: string | null; irAlProblema?: number | null; onProblemaAtendido?: () => void; onPasoVisible?: (paso: string) => void; barraPasos?: HTMLElement | null; onElegirPaso?: () => void; pasoPedido?: string | null; enVentana?: boolean; pasoInicial?: string | null; cuerpoOculto?: boolean },
  // Lote M, C4 and C1: the Simulate layers of the canvas the shell feeds.
  porcentajes: vi.fn(), etiquetasPaso: vi.fn(),
  // Lote M, C5b: bpmn-js's `selection.select`, called with `[]` when the shell drops the selection.
  soltar: vi.fn(),
  // The live reparse's `validateBpmnModel` calls (the gate is mocked, so they are only App's):
  // what `esperarReparse` waits on instead of guessing how long a real parse takes under CI load.
  reparses: [] as Promise<unknown>[],
  // #675: the canvas's in-place rewrite of catalog references, outside its ⌘Z history.
  referencias: vi.fn(),
  // #93: the catalog the shell hands the properties panel, to play the pickers' create, adopt and read.
  catalogo: undefined as import('./SelectorCatalogo').CatalogoPanel | undefined,
  kpis: undefined as unknown,
  // #788: the process list the shell hands the process tabs, its in-memory state read before a save.
  pestanas: [] as readonly { slug: string; name: string; id?: string }[],
  // #791: the canvas's undo and its size reread, when it comes back from behind a map.
  deshacer: vi.fn(), redimensionar: vi.fn(),
  // #794: the map canvas stand-in (`./mapa/MapCanvas` below): its props and its undo/redo; the BPMN keyboard switch.
  enfocarMapa: vi.fn(),
  ponerEnMapa: vi.fn((): string | null => null),
  mapaCanvas: null as null | { mapa: { id: string; revision: number }; onCambio: (mapa: never) => void; onSeleccion?: (ids: readonly string[]) => void; onActivar?: (nodo: never) => void },
  /** #1046: the name editor of the stand-in's canvas. */
  edicionMapa: { isActive: (): boolean => false, complete: (): void => {} },
  deshacerMapa: vi.fn(), rehacerMapa: vi.fn(), teclado: vi.fn(),
  // #796: `MapCanvasHandle.seleccionar` of the stand-in.
  seleccionarMapa: vi.fn(),
  // #1030: what the canvas says a delete of the only pool took, and the shell's listener for it.
  perdidos: false, datos: () => {}, descartarDatos: vi.fn() }));
/**
 * The canvas elements the command palette lists (#410), with no box, so the shape palette's
 * drop-target search (which wants a width and a height) still ignores them. Three named shapes,
 * a lane, a named and an unnamed flow, an annotation, and two roots (no parent) that must stay
 * out: the process and a collapsed sub-process's plane (QA of #438).
 */
const ELEMENTOS = [
  { id: 'Task_1', type: 'bpmn:UserTask', parent: 'raiz', businessObject: { name: 'Revisar' } },
  { id: 'Task_2', type: 'bpmn:Task', parent: 'raiz', businessObject: { name: 'Enviar' } },
  { id: 'Gateway_1', type: 'bpmn:ExclusiveGateway', parent: 'raiz', businessObject: { name: 'Aprobado' } },
  { id: 'Lane_1', type: 'bpmn:Lane', parent: 'raiz', businessObject: { name: 'Ventas' } },
  { id: 'Flow_1', type: 'bpmn:SequenceFlow', parent: 'raiz', waypoints: [], businessObject: { name: 'Sí' } },
  { id: 'Flow_2', type: 'bpmn:SequenceFlow', parent: 'raiz', waypoints: [], businessObject: {} },
  { id: 'Ann_1', type: 'bpmn:TextAnnotation', parent: 'raiz', businessObject: { text: 'Llamar al cliente' } },
  { id: 'Process_1', type: 'bpmn:Process', businessObject: { name: 'Raíz' } },
  { id: 'Sub_1_plane', type: 'bpmn:SubProcess', businessObject: { name: 'Plano' } },
];
vi.mock('@lila-modeler/engine/bpmn', async (real) => {
  const bpmn = await real<typeof import('@lila-modeler/engine/bpmn')>();
  return { ...bpmn, validateBpmnModel: (...args: Parameters<typeof bpmn.validateBpmnModel>) => {
    const informe = bpmn.validateBpmnModel(...args);
    mocks.reparses.push(informe);
    return informe;
  } };
});
/** #793: what the app hands `createMap`, the engine's own function run unchanged. */
const mapasPedidos = vi.hoisted(() => [] as ProjectDocument[]);
/** #1304: the callbacks the views that lead away from a form last got; the views themselves are the real ones. */
const vistas = vi.hoisted(() => ({} as Partial<Record<'card' | 'impact' | 'process' | 'sipoc' | 'catalog', Record<string, (...args: unknown[]) => unknown>>>));
async function vista(nombre: keyof typeof vistas, modulo: Promise<object>, componente: string): Promise<object> {
  const { createElement } = await import('react');
  const real = await modulo as Record<string, never>;
  return { ...real, [componente]: (props: never) => { vistas[nombre] = props; return createElement(real[componente]!, props); } };
}
vi.mock('./ObjectCard', (real) => vista('card', real(), 'ObjectCard'));
vi.mock('./ImpactView', (real) => vista('impact', real(), 'ImpactView'));
vi.mock('./ProcessCard', (real) => vista('process', real(), 'ProcessCard'));
vi.mock('./SipocView', (real) => vista('sipoc', real(), 'SipocView'));
vi.mock('./CatalogPanel', (real) => vista('catalog', real(), 'CatalogPanel'));
vi.mock('@lila-modeler/engine/project', async (real) => {
  const engine = await real<typeof import('@lila-modeler/engine/project')>();
  return { ...engine, createMap: (doc: ProjectDocument, request: { name: string }) => { mapasPedidos.push(doc); return engine.createMap(doc, request); },
    // #1238: the one way to have a map refuse the delete of a process.
    detachProcess: (doc: ProjectDocument, id: string) => { if (mocks.negativa !== null) throw new Error(mocks.negativa); return engine.detachProcess(doc, id); } };
});
vi.mock('./calidad/appHost', async (real) => { const modulo = await real<typeof import('./calidad/appHost')>(); return { ...modulo, useQualityHost: vi.fn(modulo.useQualityHost) }; });
vi.mock('./simulationGate', () => ({ prepareSimulation: mocks.gate }));
// #1236: `VersionViewer.test.tsx` draws the real canvas; jsdom needs SVG stubs for it.
vi.mock('./versiones/VersionCanvas', async () => {
  const { useEffect } = await import('react');
  return { VersionCanvas: ({ xml, onReady }: { xml: string; onReady: (ready: null) => () => void }) => {
    useEffect(() => onReady(null), [xml]); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-mock="version" />;
  } };
});
vi.mock('./simulationClient', () => ({ runInWorker: mocks.worker }));
// #1239: jsdom has no `Worker`; `compareClient.test.ts` covers the one that runs.
vi.mock('./versiones/compareClient', () => {
  type Args = Parameters<import('./versiones/compareClient').Compare>;
  return {
    compareInWorker: async (...[document, read, before, after]: Args) => (await import('./versiones/compareWithNames')).compareWithNames(document, read, before, after),
    resultsInWorker: async (...[document, read, before, after]: Args) => (await import('./versiones/compareWithNames')).resultsOfSides(document, read, before, after),
  };
});
vi.mock('./exportarDiagrama', async (real) => ({ ...(await real<object>()), imprimirSvg: mocks.imprimir, aPng: mocks.aPng, descargar: mocks.descargar }));
// Mock parcial: `applyTheme` es un espía, pero `tokenToCssVar` sigue siendo el de verdad porque
// `App.tsx` lo usa para borrar las variables del tema anterior (QA de #277).
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));
vi.mock('./ResultsView', async (real) => ({ ...(await real<object>()), ResultsView: ({ result }: { result: { warnings: string[] } }) => <div>Resultado actual {result.warnings.join(' ')}</div> }));
// The results table reads a full `RunResult`; this suite's runs are stubs, so it is a marker with
// the callbacks the shell wires (its real rendering is `DockSimular.test.tsx`).
vi.mock('./DockSimular', () => ({ TablaResultados: (props: NonNullable<typeof mocks.dock> & { id: string; plegada: boolean; onPlegar: () => void; detalle: React.ReactNode }) => {
  mocks.dock = props;
  return (
    <section id={props.id} data-mock="dock" data-pestana={props.pestana} data-plegada={String(props.plegada)}>
      Dock {props.corrida === null ? 'vacío' : `con corrida ${props.corrida.result.warnings.join(' ')}`}
      <button type="button" onClick={props.onPlegar}>plegar</button>
      {props.pestana === 'detalle' && props.detalle}
    </section>
  );
} }));
// The Results summary and the compare maps read full runs and draw bpmn-js: markers here.
vi.mock('./PanelResumen', async (real) => ({ ...(await real<object>()), PanelResumen: ({ result }: { result: { bottlenecks: { elementId: string }[] } }) =>
  <div data-mock="resumen">Resumen {result.bottlenecks.map((b) => b.elementId).join(' ')}</div> }));
vi.mock('./VistaComparar', async (real) => ({ ...(await real<object>()), VistaComparar: ({ nombreRef, nombreOtro, onCerrar }: { nombreRef: string; nombreOtro: string; onCerrar: () => void }) =>
  <div><span data-mock="comparar">{nombreRef} vs {nombreOtro}</span><button type="button" onClick={onCerrar}>{`${T.c5.comparar.cerrar} ✕`}</button></div> }));
vi.mock('./MapasComparados', () => ({ MapasComparados: ({ nombreRef, nombreOtro }: { nombreRef: string; nombreOtro: string }) => <div data-mock="mapas">{nombreRef} vs {nombreOtro}</div> }));
vi.mock('./PropertiesPanel', async (real) => ({ ...(await real<object>()), PanelPropiedades: ({ catalogo, kpis, vencida }: { catalogo?: typeof mocks.catalogo; kpis?: unknown; vencida?: string | null }) => { mocks.catalogo = catalogo; mocks.kpis = kpis; mocks.vencida = vencida; return null; } }));
// Animate (#419 test) mounts the replay controls, which drive a real bpmn-js; not this suite's business.
vi.mock('./PestanasProcesos', async (real) => {
  const { PestanasProcesos } = await real<typeof import('./PestanasProcesos')>();
  return { PestanasProcesos: (props: Parameters<typeof PestanasProcesos>[0]) => { mocks.pestanas = props.procesos; return PestanasProcesos(props); } };
});
vi.mock('./replay/Replay', () => ({ Replay: (props: { reproduciendo?: boolean }) => { mocks.replay = props; return <div data-mock="tiempo" data-reproduciendo={String(props.reproduciendo)} />; } }));
vi.mock('./ScenarioPanel', async (importOriginal) => ({ problemasEscenario: () => mocks.problemas,
  // The rail «+» (#397) goes through the real naming, which is pure.
  duplicarEscenario: (await importOriginal<typeof import('./ScenarioPanel')>()).duplicarEscenario,
  VistaJson: (await importOriginal<typeof import('./ScenarioPanel')>()).VistaJson,
  ScenarioPanel: ({ onCambio, onDuplicar, escenarios, ...resto }: { onCambio: (file: string, raw: object) => void; onDuplicar: typeof mocks.duplicarPanel; escenarios: typeof mocks.escenarios } & typeof mocks.panel) => {
    mocks.panel = resto;
    mocks.scenarioChange = (raw = {}) => onCambio('as-is.scenario.json', raw);
    mocks.duplicarPanel = onDuplicar;
    mocks.escenarios = escenarios;
    // A marker, so the detached-window tests (design 2c) can tell which document it landed in.
    return <div data-mock="escenario" />;
  } }));
// #794: the map canvas runs diagram-js (`mapa/MapCanvas.test.tsx`); here a stand-in that draws the
// read-only view, so the #791/#793 tests read the same nodes, and hands its props and undo to the test.
vi.mock('./mapa/MapCanvas', async () => {
  const { MapView } = await import('./MapView');
  const { useEffect: alMontar, useImperativeHandle, useRef: referencia } = await import('react');
  return { MapCanvas: (props: Parameters<typeof MapView>[0] & { onCambio: (mapa: never) => void; pedido?: { nodo?: string; enfocar?: boolean }; ref?: React.Ref<unknown> }) => {
    mocks.mapaCanvas = props as never;
    const lienzo = referencia<HTMLDivElement>(null);
    useImperativeHandle(props.ref, () => ({ deshacer: mocks.deshacerMapa, rehacer: mocks.rehacerMapa, enfocar: mocks.enfocarMapa, ponerEnMapa: mocks.ponerEnMapa, diagrama: () => ({ get: () => mocks.edicionMapa }), cambiarNodo: () => false, seleccionar: mocks.seleccionarMapa }), []);
    // #796: the request applied after the load, as the real canvas does.
    alMontar(() => {
      if (props.pedido?.nodo !== undefined) mocks.seleccionarMapa(props.pedido.nodo);
      if (props.pedido?.enfocar === true) lienzo.current?.focus();
    }, [props.pedido]);
    return <div ref={lienzo} tabIndex={-1} data-mock="lienzo-mapa"><MapView documento={props.documento} mapa={props.mapa} canvas={props.canvas} tema={props.tema} /></div>;
  } };
});
vi.mock('./Modeler', () => ({ Lienzo: ({ onListo, onEstado, onSeleccion }: { onListo: (model: Modelador) => void; onEstado: (estado: unknown) => void; onSeleccion: (id: string | null) => void }) => {
  mocks.onSeleccion = onSeleccion;
  useEffect(() => { mocks.montajes += 1; mocks.publicarEstado = onEstado; mocks.listo = () => onListo({
    exportar: mocks.exportXml, abrir: mocks.abrir, cuellos: mocks.cuellos, ajustar: mocks.ajustar, zoom: mocks.zoom,
    repintar: mocks.repintar, exportarSvg: mocks.exportarSvg,
    get elemento() { return mocks.elemento as never; },
    validacion: mocks.validacion, seleccionar: mocks.seleccionar, simulacionTokens: mocks.simulacionTokens, enfocar: mocks.enfocar,
    porcentajes: mocks.porcentajes, etiquetasPaso: mocks.etiquetasPaso, referencias: mocks.referencias,
    suscribir: (events: string[], callback: () => void) => {
      // The lane layer of C2 (`carrilClic.ts`) listens to several events at once: not the shell's.
      // #1030: the one two-event listener that is the shell's.
      if (events.join() === 'commandStack.changed,selection.changed') mocks.datos = callback;
      if (events.length > 1) return () => {};
      if (events.includes('selection.changed')) mocks.seleccionCambio = callback;
      else if (events.includes('element.dblclick')) mocks.dobleClic = callback as (evento: unknown) => unknown;
      else mocks.changed = callback;
      return () => {};
    },
    datosPerdidos: () => mocks.perdidos, descartarDatosPerdidos: mocks.descartarDatos,
    alineable: () => mocks.alineable(), alinear: mocks.alinear, deshacer: mocks.deshacer, redimensionar: mocks.redimensionar, teclado: mocks.teclado,
    // El viewbox es fijo: su centro (500, 250) es donde la paleta tiene que soltar la figura.
    servicios: {
      modeling: { createShape: mocks.crearFigura },
      elementFactory: { createShape: mocks.fabricar, createParticipantShape: vi.fn() },
      canvas: { viewbox: () => ({ x: 100, y: 50, width: 800, height: 400 }), getRootElement: () => 'raiz', scrollToElement: vi.fn() },
      create: { start: mocks.arrastrar },
      directEditing: { activate: mocks.editarNombre, isActive: () => mocks.edicionActiva(), complete: () => mocks.completarEdicion() },
      selection: { get: () => mocks.seleccionados, select: mocks.soltar },
      // Sin elementos con caja, la figura cuelga de la raíz visible, que es lo que aquí permiten
      // las reglas; el reparto entre pools y carriles es de bpmn-js y se prueba en el navegador.
      elementRegistry: { filter: (prueba: (el: object) => boolean) => ELEMENTOS.filter(prueba) },
      rules: { allowed: () => true },
    },
  } as unknown as Modelador); if (!mocks.retrasarLienzo) mocks.listo(); }, [onListo]);
  // The canvas container of bpmn-js, as far as the panel keys (#412) care: its focusable `<svg>`
  // and the contenteditable label editor that lives next to it.
  return <div>Modelo montado<div className="djs-container"><svg tabIndex={0} /><div className="djs-direct-editing-parent" contentEditable /></div></div>;
} }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let session: ProjectSessionStore;
let container: HTMLDivElement;
// `nodes` es lo que el panel lee para nombrar el cuello principal (#226): una tarea con nombre
// y otra sin él, que son los dos caminos de `nombreDeCuello`.
const ir = { id: 'Process_1', nodes: { Task_Preparar: { name: 'Prepare food' }, Task_Anonima: { name: '' } }, source: { originalIds: {} } };
/** Corrida con un cuello de botella pintable, para el overlay y el panel derecho (#226). */
const conCuello = (elementId: string) => ({ result: { warnings: [], bottlenecks: [{ elementId, utilization: 0.9 }] }, logSample: [] });
/** Última llamada a `Modelador.cuellos`: `[corrida, visible]`. */
const ultimoOverlay = () => mocks.cuellos.mock.calls.at(-1) as [{ result: { bottlenecks: { elementId: string }[] } } | null, boolean];
const scenario = { model: 'model.bpmn', run: { seed: 42 } };
const done = { result: { warnings: ['W-MOTOR'], bottlenecks: [] }, logSample: [] };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; }
/** Los controles del lienzo y de las pestañas son iconos: se buscan por su etiqueta accesible. */
function porEtiqueta(etiqueta: string): HTMLButtonElement {
  const boton = container.querySelector<HTMLButtonElement>(`button[aria-label="${etiqueta}"]`);
  expect(boton, etiqueta).not.toBeNull();
  return boton!;
}
/**
 * Waits until the startup reparse has landed, not only fired (#494). Its 150 ms timer is followed by
 * a real `validateBpmnModel`, which under CI load could finish after a Run: its IR then replaced the
 * gate's, the #420 seeding rewrote AS-IS, and the run went stale mid-assertion. So: the timer, the
 * parse itself, then a macrotask so App's `.then` (setIr and the seeding) runs inside this act.
 */
async function esperarReparse(): Promise<void> {
  await act(async () => {
    await new Promise((listo) => { setTimeout(listo, 200); });
    // #645: under load the 150 ms timer can still be pending at 200 ms; wait until the test's
    // first reparse has started (`mocks.reparses` is reset per test, so this covers the first call).
    await vi.waitFor(() => { expect(mocks.reparses.length).toBeGreaterThan(0); }, { timeout: 5000 });
    await Promise.allSettled(mocks.reparses);
    await new Promise((listo) => { setTimeout(listo, 0); });
  });
}
/** Run once the startup reparse has landed (see `esperarReparse`). */
async function ejecutarTrasReparse(): Promise<void> {
  await esperarReparse();
  await click(T.app.ejecutar);
  // #645: the run is stored asynchronously (export → gate → worker); wait until it reaches the
  // canvas instead of relying on the click's act to cover the whole chain.
  await vi.waitFor(() => { expect(ultimoOverlay()?.[0]).toBeTruthy(); }, { timeout: 5000 });
}
async function click(label: string) {
  await act(async () => {
    const button = [...container.querySelectorAll('button')].filter((b) => b.textContent === label).at(-1);
    expect(button, label).toBeDefined(); button!.click();
  });
}
beforeEach(async () => {
  vi.resetAllMocks();
  mocks.reparses = [];
  mocks.problemas = [];
  mocks.retrasarLienzo = false;
  mocks.seleccionados = [];
  mocks.dock = null;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  // LILA-381: «Acerca de» cierra Ajustes con `close()` antes de abrir su propio diálogo; jsdom no
  // implementa ese método tampoco (mismo motivo que `showModal` arriba).
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
  mocks.gate.mockResolvedValue({ ir, scenario, warnings: ['W-FRONTERA'] });
  mocks.abrir.mockResolvedValue(true);
  mocks.worker.mockResolvedValue(done);
  // El reparseo diferido de `App.tsx` (150 ms tras montar) sustituye `ir` por el del XML
  // exportado. Para que ese XML nombre la misma tarea que el `ir` falso de `gate` —y el test no
  // dependa de terminar antes del temporizador— la tarea del modelo nuevo pasa a ser
  // `Task_Preparar` («Preparar alimento»); ver `ir` arriba. `newModelXml()` (#409) ya no tiene
  // tareas —es un proceso vacío—, así que este fixture usa `seedModelXml()`, la plantilla
  // inicio→tarea→fin de antes de #409 conservada solo para pruebas.
  mocks.exportXml.mockResolvedValue(seedModelXml().replaceAll(/Task_[0-9a-f]{32}/g, 'Task_Preparar').replace(/(<bpmn:task id="Task_Preparar" name=")[^"]*/, '$1Preparar alimento'));
  mocks.fabricar.mockImplementation((atributos: object) => ({ ...atributos, id: 'Figura_nueva' }));
  mocks.crearFigura.mockImplementation((figura: object) => figura);
  session = { openProject: vi.fn().mockResolvedValue(null), createProject: vi.fn(async (doc) => doc), saveProject: vi.fn(async (doc) => doc), setDirty: vi.fn(), putProcess: vi.fn(async () => {}) } as unknown as ProjectSessionStore;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  // Modo «Simular»: deja abierta la pestaña Simulación del panel derecho.
  await click(T.app.modos.simular);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
/** The results table marker (Lote M; the Simulate dock of #394), or `null` when it is not drawn. */
const dock = () => container.querySelector<HTMLElement>('[data-mock="dock"]');
it('valida antes del Worker; la corrida salta sola a Resultados, sobre el mapa, con la tabla y los avisos preservados (Lote M)', async () => {
  // The startup reparse (150 ms) settles and rewrites `ir`/`noSoportados` on its own timer; wait
  // it out before running, same fix as «abrir un .bpmn inválido...» below (#494): under CI load
  // it could land mid-assertion instead of before the click and fail only there.
  await esperarReparse();
  await click(T.app.ejecutar);
  expect(mocks.worker).toHaveBeenCalledOnce();
  // Lote M (design 01): a finished run lands in Results by itself, on the same map.
  expect(container.querySelector('.modo.activo')!.textContent).toContain(T.app.modos.resultados);
  expect(dock()!.dataset['pestana']).toBe('tareas');
  expect(dock()!.textContent).toContain('con corrida W-FRONTERA W-MOTOR');
  expect(container.textContent).toContain('Modelo montado');
  expect((container.querySelector('.zona-modelo') as HTMLElement).style.visibility).toBe('visible');
  // «Full results» holds the Results view of before, warnings included.
  await act(async () => mocks.dock!.onPestana('detalle'));
  expect(container.textContent).toContain('Resultado actual W-FRONTERA W-MOTOR');
});
it('un error de validación impide iniciar Worker', async () => {
  mocks.gate.mockRejectedValueOnce(new Error('E-NOSOP: Task_1'));
  await click(T.app.ejecutar);
  expect(mocks.worker).not.toHaveBeenCalled();
  expect(container.textContent).toContain('E-NOSOP: Task_1');
});
it('cancelar durante preparación no crea Worker ni queda Simulando', async () => {
  const gate = deferred<{ ir: typeof ir; scenario: typeof scenario; warnings: string[] }>();
  mocks.gate.mockReturnValueOnce(gate.promise);
  await click(T.app.ejecutar); await click(T.app.cancelar);
  await act(async () => gate.resolve({ ir, scenario, warnings: [] }));
  expect(mocks.worker).not.toHaveBeenCalled();
  // La barra vuelve a la acción primaria: ni progreso ni botón de cancelar (#237).
  expect(container.querySelector('.progreso')).toBeNull();
  expect(container.textContent).toContain(T.app.ejecutar);
});
it.each(['modelo', 'escenario'])('editar %s aborta y descarta resultado y progreso tardíos', async (kind) => {
  const run = deferred<typeof done>(); mocks.worker.mockReturnValueOnce(run.promise);
  await click(T.app.ejecutar);
  const options = mocks.worker.mock.calls[0]![2] as { signal: AbortSignal; onProgress: (progress: unknown) => void };
  await act(async () => { if (kind === 'modelo') mocks.changed(); else mocks.scenarioChange(); });
  expect(options.signal.aborted).toBe(true);
  await act(async () => { options.onProgress({ fraction: 1, replication: 1 }); run.resolve(done); });
  expect(container.textContent).not.toContain('Resultado actual');
  // The late result is dropped: no jump to Results, no table.
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.simular);
  expect(dock()).toBeNull();
  expect(container.querySelector('.progreso')).toBeNull();
});
it('desmontar termina la corrida activa', async () => {
  mocks.worker.mockReturnValueOnce(new Promise(() => {})); await click(T.app.ejecutar);
  const options = mocks.worker.mock.calls[0]![2] as { signal: AbortSignal };
  await act(async () => root.unmount()); expect(options.signal.aborted).toBe(true);
});

// #226 punto 4: el panel enseñaba `corrida.result.bottlenecks[0].elementId` en crudo. Since #447
// the id only comes back with «Advanced» (see the «Advanced» test below).
it.each([['Task_Preparar', 'Prepare food'], ['Task_Anonima', 'Task_Anonima']])(
  'el panel nombra el cuello principal %s',
  async (elementId, texto) => {
    mocks.worker.mockResolvedValue(conCuello(elementId));
    // Since #431 Run waits for the 150 ms startup reparse; under load it fires after the click,
    // so the run would still be pending when the panel is read. Same wait as «valida antes…».
    await esperarReparse();
    await click(T.app.ejecutar);
    // The run lands in Results; back in Simulate the panel still names the main bottleneck.
    await click(T.app.modos.simular);
    expect(container.querySelector('.simulacion > p.vacio')?.textContent).toBe(`${T.c5.resultados.cuellos}: ${texto}`);
  },
);

// #226 punto 6, Lote M: the «Bottlenecks» switch became Results' «Heat map» layer.
it('la capa «Mapa de calor» de Resultados limpia el overlay y lo vuelve a pintar; fuera de Resultados no se pinta', async () => {
  mocks.worker.mockResolvedValue(conCuello('Task_Preparar'));
  await ejecutarTrasReparse();
  expect(ultimoOverlay()[0]?.result.bottlenecks[0]?.elementId).toBe('Task_Preparar');
  expect(ultimoOverlay()[1]).toBe(true);

  const capa = [...container.querySelectorAll<HTMLButtonElement>('.c5-capas button')].find((b) => b.textContent === T.c5.resultados.mapaCalor)!;
  expect(capa.getAttribute('aria-pressed')).toBe('true');
  await act(async () => capa.click());
  // Apagar no descarta la corrida: `sincronizarOverlay` limpia el lienzo por `visible = false`.
  expect(ultimoOverlay()[0]).not.toBeNull();
  expect(ultimoOverlay()[1]).toBe(false);

  await act(async () => capa.click());
  expect(ultimoOverlay()[1]).toBe(true);
  expect(capa.getAttribute('aria-pressed')).toBe('true');
  // The modelling canvas stays clean: Simulate and Model do not paint it.
  await click(T.app.modos.simular);
  expect(ultimoOverlay()[1]).toBe(false);
});

/**
 * #226 punto 5. El ticket describía que tras un `abrir()` fallido había que mover el interruptor
 * dos veces, porque el lienzo se quedaba limpio con la corrida todavía en el estado. Ya no:
 * `Modeler.abrir` solo destruye la instancia anterior (y con ella su overlay) en el camino de
 * éxito, así que al fallar el diagrama en pantalla sigue siendo el de antes — y su overlay, su
 * corrida y su interruptor tienen que seguir intactos, que es lo que fija esta prueba.
 */
it('abrir un .bpmn inválido conserva el proyecto, la corrida y su overlay', async () => {
  // El reparseo con retardo del arranque (150 ms) reescribe `ir` cuando termina, y con el `ir`
  // del XML de mentira el cuello se queda sin nombre. Se le espera ANTES de simular: si no,
  // llegaba en mitad de las aserciones y el test fallaba solo bajo carga.
  await esperarReparse();
  mocks.worker.mockResolvedValue(conCuello('Task_Preparar'));
  await click(T.app.ejecutar);
  const pintadas = mocks.cuellos.mock.calls.length;

  const xml = newModelXml(); const parsed = await parseBpmn(xml);
  const doc: ProjectDocument = { version: 1, id: 'otro', name: 'Otra carpeta', model: { id: parsed.ir.id, name: 'roto.bpmn', xml, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc);
  mocks.abrir.mockResolvedValueOnce(false);
  // Simular deja el proyecto sin guardar: abrir pasa antes por la guardia de cambios.
  await click(T.app.abrir); await click(T.app.descartar);

  expect(mocks.abrir).toHaveBeenCalledOnce();
  expect(container.textContent).toContain(T.app.proyectoDemo);
  expect(container.querySelector('[data-mock="resumen"]')?.textContent).toContain('Task_Preparar');
  // Ni una sola limpieza del overlay: nadie llamó `cuellos(null, …)` ni apagó el interruptor.
  expect(mocks.cuellos.mock.calls.slice(pintadas).filter((c) => c[0] === null || c[1] === false)).toEqual([]);
  expect(container.querySelector('.c5-capas button')!.getAttribute('aria-pressed')).toBe('true');
});

// ---------- File → Import BPMN… (#591) ----------

/** Clicks Import BPMN… and, when the demo project has unsaved changes, discards them. */
async function importar(): Promise<void> {
  await click(T.app.importarBpmn);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
}
it('Import BPMN… opens the chosen file as the current diagram, with no folder dialog and no download (#591)', async () => {
  const xml = seedModelXml();
  const importBpmn = vi.fn().mockResolvedValue({ xml, name: 'De Signavio.xml' });
  Object.assign(session, { importBpmn, forget: vi.fn() });
  await importar();
  expect(importBpmn).toHaveBeenCalledOnce();
  expect(mocks.abrir).toHaveBeenCalledWith(xml);
  expect(container.textContent).toContain('De Signavio');
  expect(session.createProject).not.toHaveBeenCalled();
  expect(session.saveProject).not.toHaveBeenCalled();
  // Like a gallery example: nothing on disk behind it, so the first Save asks where.
  expect(session.forget).toHaveBeenCalledOnce();
});
it('Import BPMN… says how a file that was not UTF-8 was read (#726)', async () => {
  const xml = seedModelXml().replace('<bpmn:process ', '<!-- café --><bpmn:process ');
  const encoding = { kind: 'assumed', readAs: 'Windows-1252' };
  Object.assign(session, { importBpmn: vi.fn().mockResolvedValue({ xml, name: 'Bizagi.bpmn', encoding }), forget: vi.fn() });
  await importar();
  expect(container.textContent).toContain(T.app.avisoCodificacion('Bizagi.bpmn', 'assumed', 'Windows-1252'));
  expect(mocks.abrir).toHaveBeenCalledWith(xml);
});
it('Import BPMN… of a file that is not BPMN shows the open error and leaves the canvas as it was (#591)', async () => {
  Object.assign(session, { importBpmn: vi.fn().mockResolvedValue({ xml: '<html>no</html>', name: 'pagina.xml' }) });
  await importar();
  expect(mocks.abrir).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"].error')?.textContent).toMatch(new RegExp(`^${T.app.errorAbrirDiagrama('')}`));
  expect(container.textContent).toContain(T.app.proyectoDemo);
});
it('a cancelled Import BPMN… changes nothing (#591)', async () => {
  Object.assign(session, { importBpmn: vi.fn().mockResolvedValue(null) });
  await importar();
  expect(mocks.abrir).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"].error')).toBeNull();
  expect(container.textContent).toContain(T.app.proyectoDemo);
});
it("the native menu's Import BPMN… opens a .bpmn where it is, through the double-click's door (#591)", async () => {
  let menu: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menu = cb; return () => {}; },
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  const suelto = { version: 1, id: 'p9', name: 'De Camunda', loose: true, model: { id: 'Process_9', name: 'model.bpmn', xml: newModelXml(), revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  const openRecent = vi.fn().mockResolvedValue(suelto);
  Object.assign(session, { importBpmn: vi.fn().mockResolvedValue({ dir: '/descargas', file: 'De Camunda.bpmn' }), openRecent, forget: vi.fn() });
  await montar();
  await act(async () => { menu!('importarBpmn'); });
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(openRecent).toHaveBeenCalledWith('/descargas', 'De Camunda.bpmn');
  expect(container.textContent).toContain('De Camunda');
  // It is the file on disk now: Save writes back to it, so the adapter keeps it.
  expect(session.forget).not.toHaveBeenCalled();
});
it('QA #593: a failed Import BPMN… of a broken .bpmn leaves the open project saveable in place (#591)', async () => {
  let abrirRuta: (p: unknown) => void = () => {};
  const writeProject = vi.fn().mockResolvedValue(undefined);
  const roto = { version: 1, id: 'roto', name: 'roto', loose: true, model: { id: 'x', name: 'model.bpmn', xml: '<html>no</html>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  const puente = puenteRecuperacion(null, {
    onOpenPath: (cb: (p: unknown) => void) => { abrirRuta = cb; return () => {}; },
    openRecent: vi.fn(async (dir: string) => (dir === '/p/proj' ? proyecto('p1', 'Proyecto') : roto)),
    importBpmn: vi.fn().mockResolvedValue({ dir: '/descargas', file: 'roto.bpmn' }),
    writeProject, setDirty: vi.fn(), onCloseRequested: () => () => {},
  });
  await montar(new DesktopStore(puente as never));
  await act(async () => { abrirRuta({ dir: '/p/proj' }); });
  expect(container.textContent).toContain('Proyecto');
  await act(async () => { puente.menu('importarBpmn'); });
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.querySelector('[role="alert"].error')?.textContent).toMatch(new RegExp(`^${T.app.errorAbrirDiagrama('')}`));
  expect(container.textContent).toContain('Proyecto');
  // The canvas still shows «Proyecto», so ⌘S must write it back to /p/proj — not fail with
  // E-PROYECTO-DISTINTO because the store already moved to the broken file.
  await act(async () => { puente.menu('guardar'); });
  expect(container.querySelector('[role="alert"].error')?.textContent ?? '').not.toContain('E-PROYECTO-DISTINTO');
  expect(writeProject).toHaveBeenCalledWith('/p/proj', expect.objectContaining({ id: 'p1' }), expect.anything());
});

function puenteQa(openRecent: (dir: string, file?: string) => Promise<unknown>, extra: object = {}) {
  let abrirRuta: (p: unknown) => void = () => {};
  const writeProject = vi.fn().mockResolvedValue(undefined);
  const chooseSaveFile = vi.fn().mockResolvedValue(null);
  const watchProject = vi.fn(); const forgetProject = vi.fn();
  const puente = puenteRecuperacion(null, {
    onOpenPath: (cb: (p: unknown) => void) => { abrirRuta = cb; return () => {}; },
    openRecent: vi.fn(openRecent), writeProject, chooseSaveFile, watchProject, forgetProject,
    setDirty: vi.fn(), onCloseRequested: () => () => {}, ...extra,
  });
  return { puente, writeProject, chooseSaveFile, watchProject, forgetProject, abrir: async (p: unknown) => { await act(async () => { abrirRuta(p); }); } };
}
const ROTO = { version: 1, id: 'roto', name: 'roto', loose: true, model: { id: 'x', name: 'model.bpmn', xml: '<html>no</html>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
it('QA2 #593: double-click of a broken .bpmn over a LOOSE diagram goes back to that loose file', async () => {
  const suelto = { ...proyecto('s1', 'Suelto'), loose: true };
  const q = puenteQa(async (dir) => (dir === '/d' ? suelto : ROTO));
  await montar(new DesktopStore(q.puente as never));
  await q.abrir({ dir: '/d', file: 'ventas.bpmn' });
  expect(container.textContent).toContain('Suelto');
  await q.abrir({ dir: '/x', file: 'roto.bpmn' });
  expect(q.watchProject).toHaveBeenCalledWith('/d', 'ventas.bpmn');
  await act(async () => { q.puente.menu('guardar'); });
  expect(q.writeProject).toHaveBeenCalledWith('/d', expect.objectContaining({ id: 's1' }), expect.objectContaining({ modelFile: 'ventas.bpmn' }));
});
it('QA2 #593: with nothing open, a broken import forgets it and Save asks where', async () => {
  const q = puenteQa(async () => ROTO, { importBpmn: vi.fn().mockResolvedValue({ dir: '/x', file: 'roto.bpmn' }) });
  await montar(new DesktopStore(q.puente as never));
  await act(async () => { q.puente.menu('importarBpmn'); });
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(q.forgetProject).toHaveBeenCalled();
  await act(async () => { q.puente.menu('guardar'); });
  expect(container.querySelector('[role="alert"].error')?.textContent ?? '').not.toContain('E-PROYECTO-DISTINTO');
  expect(q.writeProject).not.toHaveBeenCalled();
});
it('QA2 #593: activate returning false (modeler refuses) also undoes the read', async () => {
  const q = puenteQa(async (dir) => (dir === '/p' ? proyecto('p1', 'Proyecto') : proyecto('p2', 'Otro')));
  await montar(new DesktopStore(q.puente as never));
  await q.abrir({ dir: '/p' });
  mocks.abrir.mockResolvedValueOnce(false);
  await q.abrir({ dir: '/o' });
  expect(container.textContent).toContain('Proyecto');
  expect(q.watchProject).toHaveBeenCalledWith('/p', undefined);
  await act(async () => { q.puente.menu('guardar'); });
  expect(q.writeProject).toHaveBeenCalledWith('/p', expect.objectContaining({ id: 'p1' }), expect.anything());
});
it('QA2 #593: a successful open commits: no undo, Save writes to the new folder', async () => {
  const q = puenteQa(async (dir) => (dir === '/p' ? proyecto('p1', 'Proyecto') : proyecto('p2', 'Otro')));
  await montar(new DesktopStore(q.puente as never));
  await q.abrir({ dir: '/p' });
  await q.abrir({ dir: '/o' });
  expect(container.textContent).toContain('Otro');
  expect(q.watchProject).not.toHaveBeenCalled();
  expect(q.forgetProject).not.toHaveBeenCalled();
  await act(async () => { q.puente.menu('guardar'); });
  expect(q.writeProject).toHaveBeenCalledWith('/o', expect.objectContaining({ id: 'p2' }), expect.anything());
});
it('QA2 #593: Open project… (folder) of a broken model undoes too', async () => {
  const q = puenteQa(async () => proyecto('p1', 'Proyecto'), {
    chooseFolder: vi.fn().mockResolvedValue('/r'),
    readProject: vi.fn().mockResolvedValue({ ...ROTO, loose: false }),
  });
  await montar(new DesktopStore(q.puente as never));
  await q.abrir({ dir: '/p' });
  await act(async () => { q.puente.menu('abrir'); });
  expect(container.textContent).toContain('Proyecto');
  expect(q.watchProject).toHaveBeenCalledWith('/p', undefined);
  await act(async () => { q.puente.menu('guardar'); });
  expect(q.writeProject).toHaveBeenCalledWith('/p', expect.objectContaining({ id: 'p1' }), expect.anything());
});

it('guardar cancelado mantiene cambios pendientes', async () => {
  await act(async () => mocks.changed());
  vi.mocked(session.saveProject).mockResolvedValueOnce(null);
  await click(T.app.guardar);
  expect(container.textContent).toContain(T.app.sinGuardar);
});
it('editar mientras se guarda conserva dirty y no confirma cierre limpio', async () => {
  await act(async () => mocks.changed());
  const pending = deferred<ProjectDocument | null>();
  vi.mocked(session.saveProject).mockReturnValueOnce(pending.promise);
  await click(T.app.guardar);
  const snapshot = vi.mocked(session.saveProject).mock.calls[0]![0];
  await act(async () => mocks.scenarioChange());
  await act(async () => pending.resolve(snapshot));
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(session.setDirty).toHaveBeenLastCalledWith(true);
});
it('abrir cancelado conserva proyecto y escenarios', async () => {
  await click(T.app.abrir);
  expect(container.textContent).toContain(T.app.proyectoDemo);
});
it('nuevo proyecto reemplaza escenarios del ejemplo por ids propios', async () => {
  await click(T.app.nuevo);
  expect(session.createProject).toHaveBeenCalledOnce();
  const doc = vi.mocked(session.createProject).mock.calls[0]![0];
  expect(doc.model.id).toMatch(/^Process_/);
  expect(JSON.stringify(doc.scenarios)).not.toContain('cajero');
  expect(Object.keys(doc.scenarios)).toHaveLength(2);
  expect(container.textContent).toContain(T.app.proyectoNuevo);
});
it('nuevo proyecto (#409) crea un diagrama vacío sin marcar E-SIN-START/E-SIN-END', async () => {
  await click(T.app.nuevo);
  const doc = vi.mocked(session.createProject).mock.calls[0]![0];
  expect(doc.model.xml).not.toContain('bpmn:startEvent');
  expect(doc.model.xml).not.toContain('bpmn:task');
  expect(doc.model.xml).not.toContain('bpmn:endEvent');
  expect(Object.keys(doc.scenarios)).toHaveLength(2);
  for (const escenario of Object.values(doc.scenarios) as Array<{ elements?: unknown }>) {
    expect(escenario.elements ?? {}).toEqual({});
  }
  // Un proceso sin figuras no es un error hasta que se dibuje la primera (ver el `ponytail` en
  // `App.tsx`, `validacion`): ni el chip flotante ni la cuenta del pie muestran errores o avisos.
  expect(container.querySelector('.chips-validacion')).toBeNull();
  expect(container.querySelector('.chip.error')).toBeNull();
  expect(container.textContent).not.toContain('E-SIN-START');
  expect(container.textContent).not.toContain('E-SIN-END');
  expect(container.textContent).toContain(T.app.errores(0));
  expect(container.textContent).toContain(T.app.avisos(0));
});

it('editar durante la exportación impide guardar un XML con revisión incorrecta', async () => {
  const pending = deferred<string>(); mocks.exportXml.mockReturnValueOnce(pending.promise);
  await click(T.app.guardar);
  await act(async () => mocks.changed());
  await act(async () => pending.resolve(newModelXml()));
  expect(session.saveProject).not.toHaveBeenCalled();
  expect(container.textContent).toContain(T.app.errorModeloCambio);
  expect(container.textContent).toContain(T.app.sinGuardar);
});
it('editar durante apertura conserva el proyecto activo y sus cambios', async () => {
  const xml = newModelXml(); const parsed = await parseBpmn(xml);
  const doc: ProjectDocument = { version: 1, id: 'new', name: 'Otra carpeta', model: { id: parsed.ir.id, name: 'model.bpmn', xml, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  const pending = deferred<ProjectDocument | null>(); vi.mocked(session.openProject).mockReturnValueOnce(pending.promise);
  await click(T.app.abrir);
  await act(async () => mocks.changed());
  await act(async () => pending.resolve(doc));
  expect(container.textContent).toContain(T.app.proyectoDemo);
  expect(container.textContent).toContain(T.app.errorProyectoCambio);
});

it('cancelar reemplazo conserva dirty y no abre otro proyecto', async () => {
  await act(async () => mocks.changed());
  await click(T.app.abrir);
  expect(container.querySelector('dialog')?.open).toBe(true);
  await click(T.app.cancelar);
  expect(session.openProject).not.toHaveBeenCalled();
  expect(container.textContent).toContain(T.app.sinGuardar);
});
it.each(['cancelado', 'fallido'])('guardar %s detiene reemplazo y conserva modelo', async (kind) => {
  await act(async () => mocks.changed());
  if (kind === 'cancelado') vi.mocked(session.saveProject).mockResolvedValueOnce(null);
  else vi.mocked(session.saveProject).mockRejectedValueOnce(new Error('E-PERMISO'));
  await click(T.app.nuevo); await click(T.app.guardarYContinuar);
  expect(session.createProject).not.toHaveBeenCalled();
  expect(container.querySelector('dialog')?.open).toBe(true);
  expect(container.textContent).toContain(T.app.sinGuardar);
});
it('guarda el proyecto actual antes de reemplazarlo', async () => {
  await act(async () => mocks.changed());
  await click(T.app.nuevo); await click(T.app.guardarYContinuar);
  expect(session.saveProject).toHaveBeenCalledOnce();
  expect(session.createProject).toHaveBeenCalledOnce();
  expect(vi.mocked(session.saveProject).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(session.createProject).mock.invocationCallOrder[0]!);
  expect(container.textContent).toContain(T.app.proyectoNuevo);
});
it('descartar permite reemplazar sin guardar', async () => {
  await act(async () => mocks.changed());
  await click(T.app.nuevo); await click(T.app.descartar);
  expect(session.saveProject).not.toHaveBeenCalled();
  expect(session.createProject).toHaveBeenCalledOnce();
});

// ---------- #819: a Save after a reload that lost kept entries asks first ----------

describe('Save lacking kept entries after a reload (#819)', () => {
  const TRES = ['attachments/96bc6c1c…af12.pdf', 'maps/m.json', 'notes.md'];
  let faltan: { entries: readonly string[]; objects: number };
  let missing: ReturnType<typeof vi.fn>;
  let accept: ReturnType<typeof vi.fn>;
  const dialogo = () => container.querySelector<HTMLDialogElement>('dialog.confirmar-faltantes');
  beforeEach(() => {
    faltan = { entries: TRES, objects: 0 };
    // What `BrowserStore` answers: what is missing until the user accepts saving without it.
    missing = vi.fn(async () => faltan);
    accept = vi.fn(() => { faltan = { entries: [], objects: 0 }; });
    Object.assign(session, { missingKeptEntries: missing, acceptMissingKeptEntries: accept });
  });
  async function abierto(): Promise<HTMLDialogElement> {
    await vi.waitFor(() => expect(dialogo()?.open).toBe(true));
    return dialogo()!;
  }

  it('asks before writing, names what is missing, Cancel is the default; Esc writes nothing and gives the focus back', async () => {
    let previo: HTMLElement | null = null;
    HTMLDialogElement.prototype.showModal = function () { previo = document.activeElement as HTMLElement; this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; previo?.focus(); };
    const guardarBoton = [...container.querySelectorAll('button')].find((b) => b.textContent === T.app.guardar)!;
    guardarBoton.focus();
    await act(async () => { guardarBoton.click(); });
    const d = await abierto();
    expect(d.querySelector('h2')!.textContent).toBe('This copy will be missing files');
    expect(d.querySelector('p')!.textContent).toBe(`The project was reloaded and the files it kept beside its document could not be restored: ${TRES.join(', ')}. The file you save now will not include them. To keep them, cancel and open the original .lila again.`);
    expect(d.querySelectorAll('p')).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe(T.app.cancelar);
    expect(d.getAttribute('aria-describedby')).toBe('faltantes-texto');
    await act(async () => { d.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(session.saveProject).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(guardarBoton);
  });

  it('«Save without them» accepts, then saves; the next Save does not ask', async () => {
    await click(T.app.guardar);
    await abierto();
    await click('Save without them');
    await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledOnce());
    const id = vi.mocked(missing).mock.calls[0]![0];
    expect(accept).toHaveBeenCalledWith(id);
    expect(vi.mocked(session.saveProject).mock.calls[0]![0].id).toBe(id);
    expect(accept.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(session.saveProject).mock.invocationCallOrder[0]!);
    await click(T.app.guardar);
    await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledTimes(2));
    expect(dialogo()).toBeNull();
  });

  it('nothing missing: no dialog (the #818 path and a different project)', async () => {
    faltan = { entries: [], objects: 0 };
    await click(T.app.guardar);
    await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledOnce());
    expect(dialogo()).toBeNull();
    expect(accept).not.toHaveBeenCalled();
  });

  it('Save as and «Save and continue» ask too; Cancel stops the action that was waiting', async () => {
    await click(T.app.guardarComo);
    await abierto();
    await click(T.app.cancelar);
    expect(session.saveProject).not.toHaveBeenCalled();
    await act(async () => mocks.changed());
    await click(T.app.nuevo);
    await click(T.app.guardarYContinuar);
    await abierto();
    await act(async () => { dialogo()!.querySelector<HTMLButtonElement>('.acciones button:last-child')!.click(); });
    expect(session.saveProject).not.toHaveBeenCalled();
    expect(session.createProject).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true);
    // Saved without them, the New it was waiting for goes on.
    await click(T.app.guardarYContinuar);
    await abierto();
    await click('Save without them');
    await vi.waitFor(() => expect(session.createProject).toHaveBeenCalledOnce());
    expect(session.saveProject).toHaveBeenCalledOnce();
  });

  it('12 names list ten and «and 2 more» / «y 2 más»; names are text', async () => {
    faltan = { entries: ['__proto__', 'maps/constructor.json', '<b>x</b>', ...Array.from({ length: 9 }, (_, i) => `n${i}.md`)], objects: 0 };
    const diez = faltan.entries.slice(0, 10).join(', ');
    await click(T.app.guardar);
    let d = await abierto();
    expect(d.querySelector('p')!.textContent).toBe(T.app.faltantesTexto(`${diez} and 2 more`));
    expect(d.querySelector('p')!.textContent).toContain('__proto__, maps/constructor.json, <b>x</b>');
    expect(d.querySelector('b')).toBeNull();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    await click(T.app.cancelar);
    // Spanish.
    const select = selectIdioma();
    await act(async () => { select.value = 'es'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(ES.app.guardar);
    d = await abierto();
    expect(d.querySelector('h2')!.textContent).toBe('A esta copia le faltarán archivos');
    expect(d.querySelector('p')!.textContent).toBe(`El proyecto se recargó y no se pudieron recuperar los archivos que guardaba junto al documento: ${diez} y 2 más. El archivo que guardes ahora no los incluirá. Para conservarlos, cancela y vuelve a abrir el .lila original.`);
    await click(ES.app.cancelar);
    expect(session.saveProject).not.toHaveBeenCalled();
  });

  it('only objects missing: the objects sentence alone, singular and plural; after the list when names are missing too', async () => {
    faltan = { entries: [], objects: 1 };
    await click(T.app.guardar);
    let d = await abierto();
    expect([...d.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['1 catalog object may be saved in standard formatting instead of the formatting it had in the file.']);
    await click(T.app.cancelar);
    faltan = { entries: [], objects: 2 };
    await click(T.app.guardar);
    d = await abierto();
    expect([...d.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['2 catalog objects may be saved in standard formatting instead of the formatting they had in the file.']);
    await click(T.app.cancelar);
    faltan = { entries: TRES, objects: 1 };
    await click(T.app.guardar);
    d = await abierto();
    expect([...d.querySelectorAll('p')].map((p) => p.textContent)).toEqual([T.app.faltantesTexto(TRES.join(', ')), T.app.faltantesObjetos(1)]);
    expect(ES.app.faltantesObjetos(1)).toBe('1 objeto del catálogo puede guardarse con el formato estándar en lugar del que tenía en el archivo.');
    expect(ES.app.faltantesObjetos(2)).toBe('2 objetos del catálogo pueden guardarse con el formato estándar en lugar del que tenían en el archivo.');
    await click(T.app.cancelar);
    expect(session.saveProject).not.toHaveBeenCalled();
  });
});

it('bloquea interacción con edición durante apertura y la restaura al cancelar', async () => {
  const pending = deferred<ProjectDocument | null>(); vi.mocked(session.openProject).mockReturnValueOnce(pending.promise);
  await click(T.app.abrir);
  expect(container.querySelector('.zona-modelo')?.hasAttribute('inert')).toBe(true);
  expect(container.querySelector('.panel')?.hasAttribute('inert')).toBe(true);
  await act(async () => pending.resolve(null));
  expect(container.querySelector('.zona-modelo')?.hasAttribute('inert')).toBe(false);
  expect(container.querySelector('.panel')?.hasAttribute('inert')).toBe(false);
});

it('cambiar de tema aplica el JSON nuevo, lo recuerda y repinta SIN remontar el lienzo (LILA-113)', async () => {
  // Let the independent initial XML parse finish before measuring the theme change.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  mocks.exportXml.mockClear();
  const papel = { name: 'Papel', tokens: { 'bg.base': '#F4F1EC' } };
  const montajesAntes = mocks.montajes;
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => papel } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
  expect(applyTheme).toHaveBeenLastCalledWith(papel);
  // La aceptación del ticket: el lienzo NO se vuelve a montar (antes cambiaba su `key`, lo que se
  // llevaba por delante la pila de deshacer) y tampoco hace falta exportar el XML para reabrirlo.
  expect(mocks.montajes).toBe(montajesAntes);
  expect(mocks.exportXml).not.toHaveBeenCalled();
  expect(mocks.repintar).toHaveBeenCalledOnce();
  expect(localStorage.getItem('lila.tema')).toBe('papel');
  // El tema ya no se anuncia en la barra de estado (#237): se ve y se cambia en Ajustes.
  expect(select.value).toBe('papel');
});
it('aplicar un tema parcial borra las variables del anterior (docs/THEMES.md)', async () => {
  // `docs/THEMES.md` promete que un token ausente se queda con el valor por defecto de
  // `tokens.css`. No era verdad en cuanto se había aplicado otro tema: `applyTheme` escribe en
  // línea sobre `:root` y no borra, así que un tema parcial —lo que sale de «Importar»— heredaba
  // en silencio los tokens del anterior y se veía distinto según lo que hubiera antes (QA de #277).
  const raiz = document.documentElement;
  raiz.style.setProperty('--bg-base', '#F3F2F2');
  raiz.style.setProperty('--accent-primary', '#EC3013');
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Cian', tokens: { 'accent.primary': '#00E5FF' } }) } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  // `applyTheme` es un mock aquí: lo que se mide es que el token que el tema nuevo NO trae ya no
  // está en línea, que es justo lo que lo devuelve al `:root` de `tokens.css` (Eva-01).
  expect(raiz.style.getPropertyValue('--bg-base')).toBe('');
  raiz.style.removeProperty('--accent-primary');
});
it('un tema que lanza no borra las variables del anterior (QA ronda 2 de #277)', async () => {
  // Es la razón de que `aplicarTema` borre DESPUÉS de escribir y no antes: la garantía de
  // `applyTheme` es que un tema malo deja el anterior intacto, y barrer primero la perdía.
  const raiz = document.documentElement;
  raiz.style.setProperty('--bg-base', '#F3F2F2');
  vi.mocked(applyTheme).mockImplementationOnce(() => { throw new Error('Tema "Malo": el token "x" no existe en Lila Modeler.'); });
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Malo', tokens: {} }) } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(raiz.style.getPropertyValue('--bg-base')).toBe('#F3F2F2');
  expect(container.textContent).toContain('no existe en Lila Modeler');
  raiz.style.removeProperty('--bg-base');
});
it('el lienzo se repinta DESPUÉS del barrido, no antes (QA ronda 2 de #277)', async () => {
  // `repintar()` relee los tokens del `:root`: si corriera antes del barrido, el diagrama se
  // quedaría con los colores del tema anterior hasta el siguiente repintado.
  const raiz = document.documentElement;
  raiz.style.setProperty('--bg-base', '#F3F2F2');
  let alRepintar = 'sin llamar';
  mocks.repintar.mockImplementationOnce(() => { alRepintar = raiz.style.getPropertyValue('--bg-base'); });
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Cian', tokens: { 'accent.primary': '#00E5FF' } }) } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(alRepintar).toBe('');
});
it('un `lila.temas` ilegible no se lleva por delante el tema ni la densidad (QA de #277)', async () => {
  localStorage.setItem('lila.tema', 'papel');
  localStorage.setItem('lila.densidad', 'compacta');
  localStorage.setItem('lila.temas', '{esto no es JSON');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
  expect(container.querySelector('.app')?.getAttribute('data-densidad')).toBe('compacta');
  // La lista ilegible se pierde sola: el selector solo trae los integrados.
  expect(selectTema().querySelectorAll('optgroup')).toHaveLength(1);
});
it('Enter en un campo de texto de Ajustes no cierra el diálogo (QA de #277)', async () => {
  const dialog = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
  expect(dialog.open).toBe(true);
  // El `<form method="dialog">` enviaba —o sea cerraba— al pulsar Enter en mitad de teclear un hex.
  // jsdom no implementa el envío implícito, así que lo que se mide es el `preventDefault`, que es
  // exactamente lo que en el navegador impide ese envío.
  const enHex = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => { hexDe('accent.primary').dispatchEvent(enHex); });
  expect(enHex.defaultPrevented).toBe(true);
  expect(dialog.open).toBe(true);
  // Y el botón «Cerrar» sigue cerrando con Enter: ahí el objetivo no es un `<input>`.
  const cerrar = [...container.querySelectorAll('dialog.ajustes button')].at(-1)!;
  const enBoton = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => { cerrar.dispatchEvent(enBoton); });
  expect(enBoton.defaultPrevented).toBe(false);
});
it('arranca con el tema recordado y la densidad como atributo', async () => {
  localStorage.setItem('lila.tema', 'papel'); localStorage.setItem('lila.densidad', 'compacta');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
  expect(container.querySelector('.app')?.getAttribute('data-densidad')).toBe('compacta');
  expect(document.documentElement.style.getPropertyValue('--density')).toBe('compacta');
});
it('con puente (escritorio) las preferencias salen y entran por userData, no por localStorage (LILA-113)', async () => {
  const escrito: unknown[] = [];
  // localStorage dice otra cosa a propósito: con puente no se lee ni se escribe.
  localStorage.setItem('lila.tema', 'centinela');
  localStorage.setItem('lila.idioma', 'centinela');
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({ tema: 'papel', densidad: 'comoda', idioma: 'es' }),
    writeSettings: async (a: unknown) => { escrito.push(a); },
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
  expect(container.querySelector('.app')?.getAttribute('data-densidad')).toBe('comoda');
  // Solo la densidad al arrancar (su efecto la reescribe tal cual); el tema, al cambiarlo.
  expect(escrito).toEqual([{ densidad: 'comoda' }]);
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Eva-01', tokens: {} }) } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'eva-01'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(escrito).toContainEqual({ tema: 'eva-01' });
  expect(localStorage.getItem('lila.tema')).toBe('centinela');
  // El idioma viaja por el mismo camino (LILA-210): lo que dice el puente es lo que se aplica —la
  // app arranca en español aunque jsdom hable `en-US`— y lo que se cambia vuelve al puente.
  expect(container.textContent).toContain(ES.app.modos.simular);
  expect(document.documentElement.lang).toBe('es');
  const idioma = selectIdioma();
  await act(async () => { idioma.value = 'en'; idioma.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(escrito).toContainEqual({ idioma: 'en' });
  expect(localStorage.getItem('lila.idioma')).toBe('centinela');
});
it('un puente sin readSettings (preload viejo) arranca igual, con lienzo (QA #275)', async () => {
  // `preferencias()` no puede rechazar: el efecto que la llama no recoge el rechazo, así que la app
  // se quedaría con `tema === undefined` para siempre, o sea sin lienzo.
  vi.stubGlobal('lila', { pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {} });
  const montajesAntes = mocks.montajes;
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  // jsdom has no `matchMedia`, so the system-based default is Lila Light (#404).
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  expect(mocks.montajes).toBe(montajesAntes + 1);
});
it('un valor guardado que ya no existe cae al de fábrica sin pedirlo por fetch (LILA-113)', async () => {
  localStorage.setItem('lila.tema', 'tema-borrado'); localStorage.setItem('lila.densidad', 'gigante');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  expect(container.querySelector('.app')?.getAttribute('data-densidad')).toBe('normal');
});

// ---------- default theme by prefers-color-scheme (#404) ----------

/**
 * A fake OS scheme: `matchMedia` answers only `(prefers-color-scheme: dark)` from it, and
 * `cambiarEsquema` fires `change` on the subscribed lists, as the OS does (#472).
 */
const sistema = { oscuro: false, oyentes: new Set<(e: { matches: boolean }) => void>() };
function esquemaDelSistema(oscuro: boolean): void {
  sistema.oscuro = oscuro;
  sistema.oyentes.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return sistema.oscuro && query === '(prefers-color-scheme: dark)'; },
    media: query,
    addEventListener: (_tipo: string, oyente: (e: { matches: boolean }) => void) => { sistema.oyentes.add(oyente); },
    removeEventListener: (_tipo: string, oyente: (e: { matches: boolean }) => void) => { sistema.oyentes.delete(oyente); },
  }));
}
async function cambiarEsquema(oscuro: boolean): Promise<void> {
  sistema.oscuro = oscuro;
  await act(async () => { for (const oyente of [...sistema.oyentes]) oyente({ matches: oscuro }); });
}
/** Serves the real built-in theme JSONs, so `data-esquema` is computed from their `bg.base`. */
function temasReales(): void {
  vi.mocked(fetch).mockImplementation(async (url) => {
    const archivo = resolve(dirname(fileURLToPath(import.meta.url)), 'theme/themes', String(url).replace('./', ''));
    return { ok: true, json: async () => JSON.parse(readFileSync(archivo, 'utf8')) as unknown } as Response;
  });
}
async function rearrancar(): Promise<void> {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
}
it.each([[true, 'lila-dark', 'oscuro'], [false, 'lila-light', 'claro']] as const)(
  'with nothing saved and a dark OS = %s it starts in %s (%s) and does not save it (#404)',
  async (oscuro, id, esquema) => {
    esquemaDelSistema(oscuro); temasReales();
    await rearrancar();
    expect(fetch).toHaveBeenLastCalledWith(`./${id}.json`);
    expect(container.querySelector('.app')?.getAttribute('data-esquema')).toBe(esquema);
    expect(localStorage.getItem('lila.tema')).toBeNull();
  },
);
it('a saved theme wins over the OS scheme (#404)', async () => {
  esquemaDelSistema(true);
  localStorage.setItem('lila.tema', 'papel');
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
});
it('an invalid saved theme falls back to the OS-based Lila theme (#404)', async () => {
  esquemaDelSistema(true);
  localStorage.setItem('lila.tema', 'nope');
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./lila-dark.json');
});
it('desktop without a saved theme follows the OS and never writes the automatic choice (#404)', async () => {
  esquemaDelSistema(true);
  const escrito: Record<string, unknown>[] = [];
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({}),
    writeSettings: async (a: Record<string, unknown>) => { escrito.push(a); },
  });
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./lila-dark.json');
  expect(escrito.some((a) => 'tema' in a)).toBe(false);
});

// ---------- theme follows the system scheme (#472) ----------

const avisoSistema = (): HTMLDialogElement | null => container.querySelector<HTMLDialogElement>('dialog.aviso-sistema');
const ranura = (etiqueta: string): HTMLSelectElement | null =>
  container.querySelector<HTMLSelectElement>(`dialog.ajustes select[aria-label="${etiqueta}"]`);
async function responderAviso(texto: string): Promise<void> {
  const boton = [...avisoSistema()!.querySelectorAll('button')].find((b) => b.textContent === texto);
  expect(boton, texto).toBeDefined();
  await act(async () => { boton!.click(); });
}
it('follows the system by default: the theme is the current scheme\'s slot (#472)', async () => {
  esquemaDelSistema(true); temasReales();
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./lila-dark.json');
  expect(selectTema().value).toBe('lila-dark');
  expect(container.querySelector<HTMLInputElement>('dialog.ajustes .campo.interruptor input')!.checked).toBe(true);
  expect(ranura(T.apariencia.temaClaro)!.value).toBe('lila-light');
  expect(ranura(T.apariencia.temaOscuro)!.value).toBe('lila-dark');
});
it('a system switch applies the other slot and asks once, saving that it asked (#472)', async () => {
  esquemaDelSistema(false); temasReales();
  await rearrancar();
  await cambiarEsquema(true);
  expect(fetch).toHaveBeenLastCalledWith('./lila-dark.json');
  expect(container.querySelector('.app')?.getAttribute('data-esquema')).toBe('oscuro');
  expect(avisoSistema()?.open).toBe(true);
  expect(avisoSistema()!.textContent).toContain(T.apariencia.avisoTexto(T.app.temas['lila-dark'], true));
  expect(localStorage.getItem('lila.avisoSeguirSistema')).toBe('1');
  // An automatic switch is not a choice: nothing but the prompt flag is saved.
  expect(localStorage.getItem('lila.tema')).toBeNull();
  expect(localStorage.getItem('lila.temaOscuro')).toBeNull();
  // A second switch while it is still open follows too, and the one prompt says so.
  await cambiarEsquema(false);
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  expect(container.querySelectorAll('dialog.aviso-sistema')).toHaveLength(1);
  expect(avisoSistema()!.textContent).toContain(T.apariencia.avisoTexto(T.app.temas['lila-light'], false));
});
it('«Turn off» restores the previous theme, saves it and stops following (#472)', async () => {
  esquemaDelSistema(false); temasReales();
  await rearrancar();
  await cambiarEsquema(true);
  await responderAviso(T.apariencia.apagar);
  expect(avisoSistema()).toBeNull();
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  expect(localStorage.getItem('lila.seguirSistema')).toBe('0');
  expect(localStorage.getItem('lila.tema')).toBe('lila-light');
  expect(container.querySelector<HTMLInputElement>('dialog.ajustes .campo.interruptor input')!.checked).toBe(false);
  expect(ranura(T.apariencia.temaOscuro)).toBeNull();
  vi.mocked(fetch).mockClear();
  await cambiarEsquema(false);
  await cambiarEsquema(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(avisoSistema()).toBeNull();
  // And it survives a restart: off means the saved `tema` rules, whatever the OS says.
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
});
it('«Keep» (or Esc) keeps following and the prompt never comes back (#472)', async () => {
  esquemaDelSistema(false); temasReales();
  await rearrancar();
  await cambiarEsquema(true);
  await responderAviso(T.apariencia.mantener);
  expect(avisoSistema()).toBeNull();
  await cambiarEsquema(false);
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  expect(avisoSistema()).toBeNull();
  expect(localStorage.getItem('lila.seguirSistema')).toBeNull();
  // Esc on a fresh prompt is «Keep» too.
  localStorage.removeItem('lila.avisoSeguirSistema');
  await rearrancar();
  await cambiarEsquema(true);
  await act(async () => { avisoSistema()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(avisoSistema()).toBeNull();
  expect(fetch).toHaveBeenLastCalledWith('./lila-dark.json');
  expect(localStorage.getItem('lila.seguirSistema')).toBeNull();
});
it('answering the prompt gives the focus back and the prompt describes itself (#472)', async () => {
  // The suite's `showModal`/`close` polyfill, plus what the browser does with the focus.
  let previo: HTMLElement | null = null;
  HTMLDialogElement.prototype.showModal = function () { previo = document.activeElement as HTMLElement; this.open = true; this.querySelector('button')?.focus(); };
  HTMLDialogElement.prototype.close = function () { this.open = false; previo?.focus(); };
  esquemaDelSistema(false); temasReales();
  await rearrancar();
  const boton = porEtiqueta(T.app.ajustes);
  boton.focus();
  await cambiarEsquema(true);
  expect(avisoSistema()!.getAttribute('aria-describedby')).toBe(avisoSistema()!.querySelector('p')!.id);
  await responderAviso(T.apariencia.mantener);
  expect(document.activeElement).toBe(boton);
});
it('migration: a saved non-Lila theme fills both slots, so a system switch changes nothing (#472)', async () => {
  esquemaDelSistema(false); temasReales();
  localStorage.setItem('lila.tema', 'akira');
  await rearrancar();
  expect(fetch).toHaveBeenLastCalledWith('./akira.json');
  expect(ranura(T.apariencia.temaClaro)!.value).toBe('akira');
  expect(ranura(T.apariencia.temaOscuro)!.value).toBe('akira');
  vi.mocked(fetch).mockClear();
  await cambiarEsquema(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(avisoSistema()).toBeNull();
  expect(localStorage.getItem('lila.avisoSeguirSistema')).toBeNull();
});
it('picking a theme while following writes the current scheme\'s slot (#472)', async () => {
  esquemaDelSistema(true); temasReales();
  localStorage.setItem('lila.avisoSeguirSistema', '1');
  await rearrancar();
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
  expect(localStorage.getItem('lila.temaOscuro')).toBe('papel');
  expect(localStorage.getItem('lila.temaClaro')).toBe('lila-light');
  expect(ranura(T.apariencia.temaOscuro)!.value).toBe('papel');
  await cambiarEsquema(false);
  expect(fetch).toHaveBeenLastCalledWith('./lila-light.json');
  await cambiarEsquema(true);
  expect(fetch).toHaveBeenLastCalledWith('./papel.json');
});

// ---------- idioma (LILA-210) ----------

it('sin nada guardado arranca en el idioma del sistema (LILA-210)', async () => {
  // `navigator.language` es de solo lectura y vive en el prototipo: se tapa con una propiedad
  // propia y se quita al terminar, que es como el resto de la suite vuelve a ver «en-US».
  Object.defineProperty(navigator, 'language', { value: 'es-MX', configurable: true });
  try {
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<App store={session} />));
    expect(container.textContent).toContain(ES.app.modos.simular);
    expect(container.textContent).not.toContain(T.app.modos.simular);
    expect(document.documentElement.lang).toBe('es');
    // Y sin escribir nada: seguir al sistema es la preferencia de fábrica, no una elección.
    expect(localStorage.getItem('lila.idioma')).toBeNull();
    expect(selectIdioma().value).toBe('auto');
  } finally {
    delete (navigator as { language?: string }).language;
  }
});

it('cambiar de idioma repinta SIN remontar el lienzo y lo recuerda (LILA-210)', async () => {
  const montajesAntes = mocks.montajes;
  const validacionesAntes = mocks.validacion.mock.calls.length;
  const cuellosAntes = mocks.cuellos.mock.calls.length;
  expect(container.textContent).toContain(T.app.modos.simular);
  const select = selectIdioma();
  await act(async () => { select.value = 'es'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  // El árbol entero se repinta con el catálogo nuevo…
  expect(container.textContent).toContain(ES.app.modos.simular);
  expect(container.textContent).not.toContain(T.app.modos.simular);
  expect(document.documentElement.lang).toBe('es');
  // …y el lienzo sigue siendo el mismo: la pila de deshacer y la selección no se pierden por
  // cambiar de idioma, que es justo el punto (el mismo trato que el tema en LILA-113).
  expect(mocks.montajes).toBe(montajesAntes);
  // Lo que se escribe SOBRE el lienzo no lo repinta React, así que sus efectos tienen que volver
  // a correr: los discos de validación y el overlay de cuellos se vuelven a aplicar (QA de #301).
  expect(mocks.validacion.mock.calls.length).toBeGreaterThan(validacionesAntes);
  expect(mocks.cuellos.mock.calls.length).toBeGreaterThan(cuellosAntes);
  // Se guarda la PREFERENCIA, que aquí coincide con el idioma porque se eligió a mano.
  expect(localStorage.getItem('lila.idioma')).toBe('es');
});

it('volver a «auto» devuelve el idioma al sistema (LILA-210)', async () => {
  const select = selectIdioma();
  await act(async () => { select.value = 'es'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { select.value = 'auto'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  // jsdom habla `en-US`, así que seguir al sistema es volver al catálogo base.
  expect(container.textContent).toContain(T.app.modos.simular);
  expect(localStorage.getItem('lila.idioma')).toBe('auto');
});

it('un idioma guardado que no existe cae en «auto» sin romper nada (LILA-210)', async () => {
  // De una versión anterior, o de un `estado.json` tocado a mano: `fr` no es un catálogo que la
  // app tenga, y arrancar tiene que seguir arrancando.
  localStorage.setItem('lila.idioma', 'fr');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.textContent).toContain(T.app.modos.simular);
  expect(document.documentElement.lang).toBe('en');
  expect(selectIdioma().value).toBe('auto');
});

it('el idioma guardado manda sobre el del sistema (LILA-210)', async () => {
  localStorage.setItem('lila.idioma', 'es');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.textContent).toContain(ES.app.modos.simular);
  expect(selectIdioma().value).toBe('es');
});

// ---------- el idioma viaja al motor (#280) ----------

/**
 * La frontera de validación y el worker son mocks en esta suite, así que lo que se comprueba no
 * es el texto del motor —eso lo hace `simulationGate.test.ts`— sino lo que la app le **pide**:
 * el idioma activo en el momento de arrancar la corrida. Una corrida ya guardada conserva el
 * idioma en el que se produjo, y por eso el idioma se lee al arrancar y no al pintar.
 */
it('la corrida pide los mensajes del motor en el idioma activo (#280)', async () => {
  await click(T.app.ejecutar);
  expect(mocks.gate.mock.calls.at(-1)?.at(-1)).toEqual({ locale: 'en' });
  expect(mocks.worker.mock.calls.at(-1)?.[2]).toMatchObject({ locale: 'en' });

  const select = selectIdioma();
  await act(async () => { select.value = 'es'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await click(ES.app.ejecutar);

  expect(mocks.gate.mock.calls.at(-1)?.at(-1)).toEqual({ locale: 'es' });
  expect(mocks.worker.mock.calls.at(-1)?.[2]).toMatchObject({ locale: 'es' });
});

/** Un tema del usuario tal y como lo deja Apariencia (LILA-114). */
const temaMio = { id: 'u:1', tema: { name: 'Mío', tokens: { 'accent.primary': '#123456' } }, origen: { 'accent.primary': '#9EF01A' } };
/**
 * El selector de tema dentro del diálogo de Ajustes. Va por su `.campo`: el primer `<select>` del
 * diálogo es el del idioma, que se pinta encima de Apariencia (LILA-210).
 */
const selectTema = (): HTMLSelectElement =>
  container.querySelector<HTMLSelectElement>('dialog.ajustes .campo:not(.idioma) select')!;
/** El selector de idioma del mismo diálogo. */
const selectIdioma = (): HTMLSelectElement =>
  container.querySelector<HTMLSelectElement>('dialog.ajustes .idioma select')!;

/** El campo hex de un token dentro del diálogo de Ajustes. */
const hexDe = (token: string) =>
  container.querySelector<HTMLInputElement>(`dialog.ajustes input[aria-label="${T.apariencia.hex(token)}"]`)!;

it('un tema del usuario sobrevive a recargar y se aplica sin fetch (LILA-114)', async () => {
  localStorage.setItem('lila.tema', 'u:1');
  localStorage.setItem('lila.temas', JSON.stringify([temaMio]));
  await act(async () => root.unmount());
  root = createRoot(container);
  vi.mocked(fetch).mockClear();
  await act(async () => root.render(<App store={session} />));
  // Ni una petición: el tema del usuario sale del almacén, no de `themes/*.json`.
  expect(fetch).not.toHaveBeenCalled();
  expect(applyTheme).toHaveBeenLastCalledWith(temaMio.tema);
  expect(selectTema().value).toBe('u:1');
});

it('editar un token guarda la lista donde toca en cada modalidad (LILA-114)', async () => {
  // Web: la lista va a `localStorage`, junto al tema elegido.
  teclear(hexDe('accent.primary'), '#00FF00');
  const guardado = JSON.parse(localStorage.getItem('lila.temas')!) as (typeof temaMio)[];
  expect(guardado).toHaveLength(1);
  expect(guardado[0]!.tema.tokens['accent.primary']).toBe('#00FF00');
  expect(localStorage.getItem('lila.tema')).toBe(guardado[0]!.id);

  // Escritorio: la misma lista sale y entra por el puente, y el `localStorage` ni se mira.
  const escrito: { temas?: unknown }[] = [];
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({ tema: 'u:1', temas: [temaMio] }),
    writeSettings: async (a: { temas?: unknown }) => { escrito.push(a); },
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(applyTheme).toHaveBeenLastCalledWith(temaMio.tema);
  teclear(hexDe('accent.primary'), '#0000FF');
  // `toContainEqual` y no la última llamada: el efecto de la densidad escribe la suya después.
  expect(escrito).toContainEqual({ temas: [{ ...temaMio, tema: { ...temaMio.tema, tokens: { 'accent.primary': '#0000FF' } } }] });
});

/**
 * QA of #432 (S1 follow-up): `seleccionarTema`'s '' branch had no test through the real code path
 * — `Apariencia.test.tsx` only exercises a copy of the resolution logic written inside that test's
 * own bench, not `App.tsx`'s `seleccionarTema`. Reverting `recordar({ tema: id })` back to
 * `recordar({ tema: idAplicado })` left every existing test green. This one mounts the real `App`
 * in desktop mode (a `window.lila` stub, same as "editar un token guarda la lista…" above), makes
 * a user theme active via `readSettings`, deletes it from Appearance, and asserts on what actually
 * gets sent to `writeSettings`.
 */
it('eliminar el tema activo en escritorio persiste un `tema` vacío, no el id de Lila resuelto (QA de #432)', async () => {
  const escrito: { tema?: string }[] = [];
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({ tema: 'u:1', temas: [temaMio] }),
    writeSettings: async (a: { tema?: string }) => { escrito.push(a); },
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  // The active theme is the user's ('u:1'), matching what `readSettings` seeded.
  expect(selectTema().value).toBe('u:1');
  const ajustes = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  const botonEliminar = [...ajustes.querySelectorAll('button')].find((b) => b.textContent === T.apariencia.eliminar);
  expect(botonEliminar, T.apariencia.eliminar).toBeDefined();
  await act(async () => { botonEliminar!.click(); });
  // The selector now shows a resolved, concrete Lila id (jsdom has no `matchMedia`, so
  // `temaPorDefecto()` reads "not dark" and falls to Lila Light) …
  expect(selectTema().value).toBe('lila-light');
  // … but what got PERSISTED is an empty `tema`, not that resolved id: saving the resolved id
  // would freeze the app on today's OS scheme instead of following it on every future launch.
  expect(escrito).toContainEqual(expect.objectContaining({ tema: '' }));
  expect(escrito.some((a) => a.tema === 'lila-light')).toBe(false);
  // #472: the migration put the deleted theme in both slots; both fall back to their Lila theme.
  expect(escrito).toContainEqual({ temaClaro: 'lila-light', temaOscuro: 'lila-dark' });
});

it('⌘, abre Ajustes y ⌘S guarda; sin modificador no pasa nada', async () => {
  const dialog = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's' })); });
  expect(session.saveProject).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
  expect(dialog.open).toBe(true);
  // #413: no shortcut reaches what is behind an open dialog.
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })); });
  expect(session.saveProject).not.toHaveBeenCalled();
  await act(async () => dialog.close());
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })); });
  expect(session.saveProject).toHaveBeenCalledOnce();
});
// ---------- About window (#408, LILA-381) ----------

/**
 * A fake popup for the About window: an `about:blank` iframe's window (same origin, its own
 * document, like the real popup), handed out by a stubbed `window.open`. jsdom's `close()` would
 * empty the body under React's feet, so it is only watched — as in the scenario-window tests.
 */
function ventanaAcercaFalsa() {
  const marco = document.createElement('iframe');
  marco.src = 'about:blank';
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  const cerrar = vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  const acerca = (): Element | null => hijo.document.querySelector('.acerca');
  const clic = async (nodo: Element): Promise<void> => {
    await act(async () => { nodo.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true, cancelable: true })); });
  };
  const clicarImagen = async (veces: number): Promise<void> => {
    for (let i = 0; i < veces; i += 1) await clic(hijo.document.querySelector('.acerca-icono')!);
  };
  const enviarClave = async (texto: string): Promise<void> => {
    const campo = hijo.document.querySelector<HTMLInputElement>('.acerca-clave input')!;
    const receptor = Object.getOwnPropertyDescriptor((hijo as unknown as typeof globalThis).HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { receptor.call(campo, texto); campo.dispatchEvent(new (hijo as unknown as typeof globalThis).Event('input', { bubbles: true })); });
    await clic(hijo.document.querySelector('.acerca-clave button[type="submit"]')!);
  };
  const tecla = async (key: string): Promise<void> => {
    await act(async () => { hijo.dispatchEvent(new (hijo as unknown as typeof globalThis).KeyboardEvent('keydown', { key })); });
  };
  return { hijo, cerrar, abrir, acerca, clicarImagen, enviarClave, tecla, quitar: () => { abrir.mockRestore(); marco.remove(); } };
}
/** «About» from the web File menu (a `<details>`, clicked directly: it needs no opening). */
function ejecutarArchivo(etiqueta: string): void {
  [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === etiqueta)!.click();
}
async function remontarConMenu(): Promise<(a: unknown) => void> {
  let menu: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menu = cb; return () => {}; },
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(menu).not.toBeNull();
  return menu!;
}

it('in Settings, «About Lila Modeler» closes Settings and opens the About window (#408)', async () => {
  const v = ventanaAcercaFalsa();
  try {
    const ajustes = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
    expect(ajustes.open).toBe(true);
    await click(T.app.acercaDe);
    expect(ajustes.open).toBe(false);
    expect(v.abrir).toHaveBeenCalledWith('', 'lila-acerca', expect.stringMatching(/popup,width=440,height=600/));
    expect(v.acerca()!.textContent).toContain(T.bienvenida.nombre);
    expect(container.querySelector('.acerca')).toBeNull();
    expect(document.querySelector('dialog.acerca')).toBeNull();
    expect(v.hijo.document.title).toBe(T.app.acercaDe);
    // A window that docks nothing has no «Dock» header.
    expect(v.hijo.document.querySelector('.ventana-titulo')).toBeNull();
  } finally { v.quitar(); }
});
it('the native menu dispatches "acerca" and opens the About window (#408, LILA-381)', async () => {
  const menu = await remontarConMenu();
  const v = ventanaAcercaFalsa();
  try {
    expect(v.acerca()).toBeNull();
    await act(async () => { menu('acerca'); });
    expect(v.abrir).toHaveBeenCalledWith('', 'lila-acerca', expect.any(String));
    expect(v.acerca()).not.toBeNull();
  } finally { v.quitar(); }
});
it('six clicks reveal the key form; Esc closes the window and reopening starts the count over (#408)', async () => {
  const v = ventanaAcercaFalsa();
  try {
    await act(async () => { ejecutarArchivo(T.app.acercaDe); });
    await v.clicarImagen(5);
    expect(v.hijo.document.querySelector('.acerca-clave')).toBeNull();
    await v.clicarImagen(1);
    expect(v.hijo.document.querySelector('.acerca-clave')).not.toBeNull();
    await v.tecla('Escape');
    expect(v.cerrar).toHaveBeenCalled();
    expect(v.acerca()).toBeNull();
    await act(async () => { ejecutarArchivo(T.app.acercaDe); });
    expect(v.hijo.document.querySelector('.acerca-clave')).toBeNull();
    await v.clicarImagen(5);
    expect(v.hijo.document.querySelector('.acerca-clave')).toBeNull();
    await v.clicarImagen(1);
    expect(v.hijo.document.querySelector('.acerca-clave')).not.toBeNull();
  } finally { v.quitar(); }
});
it('a blocked About popup says so with its own message (QA of #427, S1)', async () => {
  const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    await act(async () => { ejecutarArchivo(T.app.acercaDe); });
    expect(abrir).toHaveBeenCalledWith('', 'lila-acerca', expect.any(String));
    expect(container.textContent).toContain(T.app.acercaBloqueada);
    expect(container.textContent).not.toContain(T.app.ventanaBloqueada);
  } finally { abrir.mockRestore(); }
});
it('«scuba» in the About window opens its YouTube link through the main window (#408)', async () => {
  const v = ventanaAcercaFalsa();
  try {
    await act(async () => { ejecutarArchivo(T.app.acercaDe); });
    await v.clicarImagen(6);
    await v.enviarClave('scuba');
    expect(v.abrir).toHaveBeenLastCalledWith('https://www.youtube.com/watch?v=1jvqMJ379rc', '_blank', 'noopener,noreferrer');
    expect(v.acerca()).not.toBeNull();
  } finally { v.quitar(); }
});
it('«brito» closes the About window and plays the karaoke in the main window; meanwhile neither ⌘, nor "acerca" open anything (QA of #387)', async () => {
  const menu = await remontarConMenu();
  const v = ventanaAcercaFalsa();
  vi.useFakeTimers();
  try {
    await act(async () => { menu('acerca'); });
    await v.clicarImagen(6);
    await v.enviarClave('brito');
    expect(v.cerrar).toHaveBeenCalled();
    expect(v.acerca()).toBeNull();
    expect(document.querySelector('.karaoke')!.parentElement).toBe(document.body);
    expect(v.hijo.document.querySelector('.karaoke')).toBeNull();
    const aperturas = v.abrir.mock.calls.length;
    const ajustes = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
    await act(async () => { menu('ajustes'); });
    await act(async () => { menu('acerca'); });
    expect(ajustes.open).toBe(false);
    expect(v.abrir.mock.calls.length).toBe(aperturas);
    expect(v.acerca()).toBeNull();
    // Cancelled so the test ends without live timers or the link opened.
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(document.querySelector('.karaoke')).toBeNull();
    expect(v.abrir.mock.calls.length).toBe(aperturas);
    // With the karaoke gone, the menu opens About again.
    await act(async () => { menu('acerca'); });
    expect(v.acerca()).not.toBeNull();
  } finally { vi.useRealTimers(); v.quitar(); }
});
it('no shortcut reaches the inert app behind the karaoke (QA of #436, N1)', async () => {
  const v = ventanaAcercaFalsa();
  vi.useFakeTimers();
  try {
    await act(async () => { ejecutarArchivo(T.app.acercaDe); });
    await v.clicarImagen(6);
    await v.enviarClave('brito');
    expect(document.querySelector('.karaoke')).not.toBeNull();
    await pulsar(document.body, { key: 'P', metaKey: true, shiftKey: true });
    expect(conClase('sin-panel')).toBe(false);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(document.querySelector('.karaoke')).toBeNull();
    // Control: with the karaoke gone the same key works.
    await pulsar(document.body, { key: 'P', metaKey: true, shiftKey: true });
    expect(conClase('sin-panel')).toBe(true);
  } finally { vi.useRealTimers(); v.quitar(); }
});
it('el menú nativo despacha a las mismas acciones y abrir reciente activa el proyecto', async () => {
  let menu: ((a: unknown) => void) | null = null;
  const doc = { version: 1, id: 'p2', name: 'Reciente', model: { id: 'Process_2', name: 'model.bpmn', xml: newModelXml(), revision: 0 }, scenarios: { 'as-is.scenario.json': {} }, scenarioRevisions: {}, runs: [] };
  // El puente falso trae también las dos rutas de apertura de LILA-072/074: `App` las llama al
  // montar y un puente a medias reventaría aquí igual que en Electron.
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menu = cb; return () => {}; },
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(doc);
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(menu).not.toBeNull();
  await act(async () => { menu!({ openRecent: '/p/reciente' }); });
  // Sin `file`: «Abrir reciente» abre el `model.bpmn` de la carpeta, como siempre.
  expect((session as unknown as { openRecent: ReturnType<typeof vi.fn> }).openRecent).toHaveBeenCalledWith('/p/reciente', undefined);
  expect(container.textContent).toContain('Reciente');
  await act(async () => { menu!('guardar'); });
  expect(session.saveProject).toHaveBeenCalledOnce();
});

// ---------- abrir un .bpmn por asociación de archivo / arranque en frío (LILA-072, LILA-074) ----------

/** Puente falso con solo lo que mira este bloque; devuelve el espía de baja de `onOpenPath`. */
function puenteConRutas(pendiente: { dir: string; file?: string } | null) {
  const quitar = vi.fn();
  let emitir: ((ruta: { dir: string; file?: string }) => void) | null = null;
  let menu: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', {
    pendingOpenPath: vi.fn().mockResolvedValue(pendiente),
    onOpenPath: (cb: (ruta: { dir: string; file?: string }) => void) => { emitir = cb; return quitar; },
    onMenu: (cb: (a: unknown) => void) => { menu = cb; return () => {}; },
    readSettings: async () => ({}),
    writeSettings: async () => {},
  });
  return {
    quitar,
    emitir: (ruta: { dir: string; file?: string }) => emitir!(ruta),
    menu: (accion: unknown) => menu!(accion),
  };
}
function proyecto(id: string, name: string) {
  return { version: 1, id, name, model: { id: `Process_${id}`, name: 'model.bpmn', xml: newModelXml(), revision: 0 }, scenarios: { 'as-is.scenario.json': {} }, scenarioRevisions: {}, runs: [] };
}
async function remontar() {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  // El efecto espera al modelador y `pendingOpenPath()` es asíncrono: un turno más de microtareas.
  await act(async () => {});
}

it('una ruta .bpmn pendiente al arrancar abre su carpeta en el editor', async () => {
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p3', 'Desde doble clic'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  puenteConRutas({ dir: '/p/descargas', file: 'model.bpmn' });
  await remontar();
  expect(abrirReciente).toHaveBeenCalledWith('/p/descargas', 'model.bpmn');
  expect(container.textContent).toContain('Desde doble clic');
});

it('se abre EL .bpmn pulsado, no el model.bpmn de la carpeta (LILA-072)', async () => {
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p7', 'Ventas'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  expect(abrirReciente).toHaveBeenCalledWith('/p/descargas', 'ventas.bpmn');
});

// ---------- abrir un .lila por asociación de archivo / arranque en frío (issue #378) ----------
// Un `.lila` llega por la MISMA puerta que un `.bpmn` (arriba), pero SIN `ruta.file`: `ruta.dir`
// es entonces la ruta del propio `.lila`, no una carpeta que recorrer (ver `OpenPathRequest` en
// `bridge.ts`). El bug de #378 era reenviar `file` de todos modos con el nombre del `.lila`, lo
// que dejaba `DesktopStore.activeModelFile` mal puesto y reventaba el siguiente guardado normal
// en `lila:writeProject`/`requireBpmnName`.

it('una ruta .lila pendiente al arrancar abre el archivo SIN reenviar `file` a openRecent (issue #378)', async () => {
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p14', 'Desde .lila'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  puenteConRutas({ dir: '/descargas/launch.lila' });
  await remontar();
  expect(abrirReciente).toHaveBeenCalledWith('/descargas/launch.lila', undefined);
  expect(container.textContent).toContain('Desde .lila');
});

it('una ruta .lila que llega con la app abierta también abre sin `file` (issue #378)', async () => {
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p15', 'Segundo .lila'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  const puente = puenteConRutas(null);
  await remontar();
  await act(async () => { puente.emitir({ dir: '/descargas/otro.lila' }); });
  expect(abrirReciente).toHaveBeenCalledWith('/descargas/otro.lila', undefined);
  expect(container.textContent).toContain('Segundo .lila');
});

it('una ruta .lila que llega con una E/S en curso avisa con solo el nombre del archivo, sin "undefined" (issue #378)', async () => {
  const guardado = deferred<ProjectDocument | null>();
  session.saveProject = vi.fn().mockReturnValue(guardado.promise);
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p16', 'Nunca'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  const puente = puenteConRutas(null);
  await remontar();
  await act(async () => { puente.menu('guardar'); }); // toma `ioLock` y no lo suelta.
  await act(async () => { puente.emitir({ dir: '/descargas/launch.lila' }); });
  expect(abrirReciente).not.toHaveBeenCalled();
  // Solo el nombre, como con un `.bpmn` (`ruta.file`) — no la ruta entera de `ruta.dir`.
  expect(container.textContent).toContain(T.app.errorAbrirOcupado('launch.lila'));
  expect(container.textContent).not.toContain('/descargas/launch.lila');
  expect(container.textContent).not.toContain('undefined');
  await act(async () => { guardado.resolve(null); });
});

it('una ruta .bpmn que llega con la app abierta cambia de proyecto', async () => {
  const abrirReciente = vi.fn()
    .mockResolvedValueOnce(proyecto('p4', 'Primero'))
    .mockResolvedValueOnce(proyecto('p5', 'Segundo'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  const puente = puenteConRutas({ dir: '/p/uno', file: 'model.bpmn' });
  await remontar();
  expect(container.textContent).toContain('Primero');
  await act(async () => { puente.emitir({ dir: '/p/dos', file: 'model.bpmn' }); });
  expect(abrirReciente).toHaveBeenLastCalledWith('/p/dos', 'model.bpmn');
  expect(container.textContent).toContain('Segundo');
});

it('un .bpmn suelto (carpeta sin escenarios) abre con el AS-IS por defecto y sin errores', async () => {
  const suelto = { ...proyecto('p10', 'Suelto'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  expect(container.textContent).toContain('Suelto');
  const pie = container.querySelector('.estado')!;
  expect(pie.textContent).toContain(T.app.errores(0)); // sin AS-IS por defecto sería «escenario desconocido».
  expect(pie.textContent).toContain('AS-IS');
});

it('un diagrama suelto lo advierte en el pie, y «Guardar como» deja de advertirlo (LILA-072)', async () => {
  const suelto = { ...proyecto('p12', 'Suelto'), scenarios: {}, loose: true };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  const puente = puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  const pie = container.querySelector('.estado')!;
  expect(pie.textContent).toContain(T.app.diagramaSuelto);
  // El aviso nombra las dos cosas que un ⌘S en modo suelto NO escribe (LILA-208, aceptación 2).
  expect(T.app.diagramaSuelto).toContain('scenarios and runs are not saved');
  expect(T.app.diagramaSuelto).toContain(T.app.guardarComo);

  await act(async () => { puente.menu('guardarComo'); });
  expect(session.saveProject).toHaveBeenCalledWith(expect.anything(), { saveAs: true, onReport: expect.any(Function) });
  expect(pie.textContent).not.toContain(T.app.diagramaSuelto);
});

// #610: a loose diagram is read with the opened file's name as its model's (`readProjectFolder`),
// and its default scenarios name model.bpmn. Run checked them against «ventas.bpmn» and never ran;
// it checks against model.bpmn, where the scenarios live once «Save As» writes the project.
it('Run on a loose ventas.bpmn checks its default scenarios against model.bpmn (#610)', async () => {
  const base = proyecto('p610', 'Ventas');
  const suelto = { ...base, model: { ...base.model, name: 'ventas.bpmn' }, scenarios: {}, loose: true };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  await click(T.app.ejecutar);
  const [, file, escenarios, modelo] = mocks.gate.mock.calls.at(-1)!;
  expect(file).toBe('as-is.scenario.json');
  expect((escenarios as Record<string, { model?: string }>)[file]?.model).toBe('model.bpmn');
  expect(modelo).toEqual(['model.bpmn', 'ventas.bpmn']);
});

it('«Save As» of a loose ventas.bpmn writes a project whose model is model.bpmn, and so do its scenarios (#613)', async () => {
  const base = proyecto('p613', 'Ventas');
  // A CLI-style folder: one scenario names the loose file, another the folder's model.bpmn.
  const suelto = { ...base, model: { ...base.model, name: 'ventas.bpmn' }, loose: true, scenarios: {
    'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'ventas.bpmn' },
    'otro.scenario.json': { version: 1, name: 'Otro', model: 'model.bpmn' },
  } };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  const puente = puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  const rotulo = () => container.querySelector('header.barra .archivo')!.firstChild!.textContent;
  expect(rotulo()).toBe('ventas.bpmn');

  await act(async () => { puente.menu('guardarComo'); });
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.model.name).toBe('model.bpmn');
  expect(Object.values(guardado.scenarios).map((e) => e['model'])).toEqual(['model.bpmn', 'model.bpmn']);
  // The session follows what was written: the bar names model.bpmn, the next save writes it again,
  // and Run checks the scenarios against model.bpmn alone, which they now name.
  expect(rotulo()).toBe('model.bpmn');
  await act(async () => { puente.menu('guardar'); });
  const otra = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect([otra.model.name, otra.scenarios['as-is.scenario.json']?.['model']]).toEqual(['model.bpmn', 'model.bpmn']);
  await click(T.app.ejecutar);
  const [, file, escenarios, modelo] = mocks.gate.mock.calls.at(-1)!;
  expect(modelo).toBe('model.bpmn');
  expect((escenarios as Record<string, { model?: string }>)[file]?.model).toBe('model.bpmn');
});

it('a loose diagram grown to two processes saves its own as model.bpmn, also from the other tab (#613)', async () => {
  const base = proyecto('p613b', 'Ventas');
  const suelto = { ...base, model: { ...base.model, name: 'ventas.bpmn' }, loose: true };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  const puente = puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  lienzoQueRecuerda();
  await nuevoProcesoConNombre('Cobro');
  // A repository is saved whole, as a new destination; the canvas is on the second process.
  await act(async () => { puente.menu('guardar'); });
  const nombres = (d: ProjectDocument) => [d.model.name, ...(d.processes ?? []).map((p) => p.model.name)];
  expect(nombres(vi.mocked(session.saveProject).mock.calls.at(-1)![0])).toEqual(['model.bpmn', 'model.bpmn']);
  await act(async () => { puente.menu('guardar'); });
  expect(nombres(vi.mocked(session.saveProject).mock.calls.at(-1)![0])).toEqual(['model.bpmn', 'model.bpmn']);
});

it.each([
  ['escenario editado', 'escenario', T.app.sinGuardar],
  ['corrida sin guardar', 'corrida', T.app.sinGuardar],
  ['solo el XML editado', 'modelo', T.app.guardado],
] as const)('diagrama suelto, %s: guardar solo limpia el indicador de lo escrito (LILA-208)', async (_caso, que, esperado) => {
  // Un guardado normal en modo suelto escribe SOLO el `.bpmn`: el escenario editado sigue sin
  // estar en disco, así que el indicador NO puede quedarse en «Guardado» (y la guardia de cierre
  // sale del mismo token).
  const suelto = { ...proyecto('p13', 'Suelto'), loose: true };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(suelto);
  let pedirGuardado!: () => Promise<SaveOutcome>;
  (session as unknown as { onSaveRequested: unknown }).onSaveRequested =
    (cb: () => Promise<SaveOutcome>) => { pedirGuardado = cb; return () => {}; };
  const puente = puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
  await remontar();
  expect(container.textContent).toContain(T.app.guardado);

  // El `onCambio` del panel de escenario solo existe con su pestaña montada.
  await click(T.app.pestanas.simulacion);
  if (que === 'corrida') await click(T.app.ejecutar);
  else await act(async () => { if (que === 'modelo') mocks.changed(); else mocks.scenarioChange(); });
  expect(container.textContent).toContain(T.app.sinGuardar);
  await act(async () => { puente.menu('guardar'); });
  expect(session.saveProject).toHaveBeenCalledWith(expect.anything(), { saveAs: false, onReport: expect.any(Function) });
  expect(container.textContent).toContain(esperado);
  expect(session.setDirty).toHaveBeenLastCalledWith(esperado === T.app.sinGuardar);

  // La guardia de cierre (`onSaveRequested` → `closeGuard`) sale del MISMO token: con el escenario
  // todavía sin escribir, «Guardar» en el diálogo nativo devuelve `false` y la ventana no se
  // cierra, en vez de irse llevándose el escenario editado (QA de LILA-208).
  let cerrar: SaveOutcome | null = null;
  await act(async () => { cerrar = await pedirGuardado(); });
  expect(cerrar).toBe(esperado === T.app.guardado ? 'saved' : 'diagram-only');
});

it('una ruta que llega con el lienzo aún no listo se abre en cuanto lo está', async () => {
  mocks.retrasarLienzo = true;
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p8', 'Tardío'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  const puente = puenteConRutas(null);
  await remontar();
  await act(async () => { puente.emitir({ dir: '/p/tres', file: 'ventas.bpmn' }); });
  expect(abrirReciente).not.toHaveBeenCalled(); // sin modelador `projectAction` no haría nada.
  await act(async () => { mocks.listo(); });
  expect(abrirReciente).toHaveBeenCalledWith('/p/tres', 'ventas.bpmn');
  expect(container.textContent).toContain('Tardío');
});

it('una ruta que llega con una E/S en curso avisa en vez de descartarse', async () => {
  const guardado = deferred<ProjectDocument | null>();
  session.saveProject = vi.fn().mockReturnValue(guardado.promise);
  const abrirReciente = vi.fn().mockResolvedValue(proyecto('p9', 'Nunca'));
  (session as unknown as { openRecent: unknown }).openRecent = abrirReciente;
  const puente = puenteConRutas(null);
  await remontar();
  await act(async () => { puente.menu('guardar'); }); // toma `ioLock` y no lo suelta.
  await act(async () => { puente.emitir({ dir: '/p/cuatro', file: 'ventas.bpmn' }); });
  expect(abrirReciente).not.toHaveBeenCalled();
  expect(container.textContent).toContain(T.app.errorAbrirOcupado('ventas.bpmn'));
  await act(async () => { guardado.resolve(null); });
});

it('una ruta que llega con el diálogo de cambios sin guardar abierto no pisa la acción pendiente', async () => {
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(proyecto('p11', 'Nunca'));
  const puente = puenteConRutas(null);
  await remontar();
  await act(async () => mocks.changed());
  await click(T.app.nuevo); // deja `pendingAction = 'new'` con el diálogo abierto.
  await act(async () => { puente.emitir({ dir: '/p/cinco', file: 'ventas.bpmn' }); });
  expect(container.textContent).toContain(T.app.errorAbrirOcupado('ventas.bpmn'));
  // «Descartar» sigue haciendo lo que el usuario pidió (Nuevo), no la ruta que llegó en medio.
  await click(T.app.descartar);
  expect(session.createProject).toHaveBeenCalledOnce();
  expect((session as unknown as { openRecent: ReturnType<typeof vi.fn> }).openRecent).not.toHaveBeenCalled();
});

it('desmontar da de baja la suscripción a onOpenPath', async () => {
  const puente = puenteConRutas(null);
  await remontar();
  expect(puente.quitar).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(puente.quitar).toHaveBeenCalled();
});

// ---------- lienzo: zoom, minimapa y pestañas de diagrama (LILA-208) ----------

it('los botones del lienzo acercan, alejan y ajustan el zoom', async () => {
  await act(async () => porEtiqueta(T.app.acercar).click());
  expect(mocks.zoom).toHaveBeenLastCalledWith(1.2);
  await act(async () => porEtiqueta(T.app.alejar).click());
  expect(mocks.zoom).toHaveBeenLastCalledWith(1 / 1.2);
  expect(mocks.ajustar).not.toHaveBeenCalled();
  await act(async () => porEtiqueta(T.app.ajustarPantalla).click());
  expect(mocks.ajustar).toHaveBeenCalledOnce();
});
it('cerrar la pestaña del diagrama abre un proyecto nuevo; «+» ya no (#498)', async () => {
  await act(async () => porEtiqueta(T.app.cerrarArchivo('model.bpmn')).click());
  expect(session.createProject).toHaveBeenCalledOnce();
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  expect(session.createProject).toHaveBeenCalledOnce();
  expect(container.querySelector<HTMLDialogElement>('dialog.dialogo-proceso')?.open).toBe(true);
});

// ---------- repository: several processes in one project (#498) and call activities (#461) ----------

/** The canvas follows what was last opened, so exporting gives back the diagram on screen. */
function lienzoQueRecuerda(): { xml: () => string } {
  let enLienzo = seedModelXml().replaceAll(/Task_[0-9a-f]{32}/g, 'Task_Preparar');
  mocks.abrir.mockImplementation(async (xml: string) => { enLienzo = xml; return true; });
  mocks.exportXml.mockImplementation(async () => enLienzo);
  return { xml: () => enLienzo };
}
async function nuevoProcesoConNombre(nombre: string): Promise<void> {
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  const campo = container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!;
  expect(campo.value).toBe(T.procesos.nombrePorDefecto(2));
  teclear(campo, nombre);
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
}
const pestanasProceso = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas .pestana-proceso')];

it('«+» crea un segundo proceso en el mismo proyecto y cada pestaña trae su diagrama y sus escenarios', async () => {
  const lienzo = lienzoQueRecuerda();
  const primero = lienzo.xml();
  expect(Object.keys(mocks.escenarios)).toContain('to-be-3-cajeros.scenario.json');

  await nuevoProcesoConNombre('Facturación');

  expect(session.createProject).not.toHaveBeenCalled();
  expect(pestanasProceso().map((b) => b.textContent)).toEqual([T.app.proyectoDemo, 'Facturación']);
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  const segundo = mocks.abrir.mock.calls.at(-1)![0] as string;
  expect(segundo).toContain('name="Facturación"');
  expect(Object.keys(mocks.escenarios)).toEqual(['as-is.scenario.json', 'to-be.scenario.json']);

  // Back to the first tab: its own diagram and its own scenarios.
  await act(async () => pestanasProceso()[0]!.click());
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(primero);
  expect(Object.keys(mocks.escenarios)).toContain('to-be-3-cajeros.scenario.json');
  // And forth again.
  await act(async () => pestanasProceso()[1]!.click());
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(segundo);

  // The project is dirty and saves both processes, in tab order.
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.model.xml).toBe(primero);
  expect(guardado.process).toMatchObject({ name: T.app.proyectoDemo });
  expect(guardado.processes?.map((p) => [p.slug, p.name, p.model.xml])).toEqual([['facturacion', 'Facturación', segundo]]);
  expect(decodeLila(encodeLila(guardado))).toEqual(guardado);
});

it('with several processes the top bar names the process on the canvas, not model.bpmn (#537)', async () => {
  lienzoQueRecuerda();
  const rotulo = () => container.querySelector('header.barra .archivo')!.firstChild!.textContent;
  expect(rotulo()).toBe('model.bpmn');
  await nuevoProcesoConNombre('Facturación');
  expect(rotulo()).toBe('Facturación');
  await act(async () => pestanasProceso()[0]!.click());
  expect(rotulo()).toBe(T.app.proyectoDemo);
});

it('un proceso se renombra y se borra con confirmación; el último no se puede borrar', async () => {
  const lienzo = lienzoQueRecuerda();
  const primero = lienzo.xml();
  await nuevoProcesoConNombre('Facturación');

  await act(async () => porEtiqueta(T.procesos.renombrarProceso('Facturación')).click());
  const campo = container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!;
  expect(campo.value).toBe('Facturación');
  teclear(campo, 'Cobro');
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  expect(pestanasProceso().map((b) => b.textContent)).toEqual([T.app.proyectoDemo, 'Cobro']);

  await act(async () => porEtiqueta(T.procesos.borrarProceso('Cobro')).click());
  expect(container.querySelector('dialog.dialogo-proceso')?.textContent).toContain(T.procesos.confirmarBorrar('Cobro'));
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  // One process again: the plain tab with its file name, and no delete button anywhere.
  expect(pestanasProceso()).toEqual([]);
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(primero);
  expect(container.querySelector(`button[aria-label^="${T.procesos.borrarProceso('')}"]`)).toBeNull();
  porEtiqueta(T.app.cerrarArchivo('model.bpmn'));
});

it('a tab switch while the process document is being exported waits: the document is all of one process (#522)', async () => {
  const lienzo = lienzoQueRecuerda();
  await nuevoProcesoConNombre('Facturación');
  // The picture says which process was on the canvas when it was taken.
  mocks.exportarSvg.mockImplementation(async () => `<svg id="${lienzo.xml().includes('Facturación') ? 'facturacion' : 'primero'}"/>`);
  // A PNG header whose width tells the two pictures apart (the document drops what is not a PNG).
  const png = (ancho: number): Uint8Array => {
    const bytes = new Uint8Array(24);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, ancho);
    new DataView(bytes.buffer).setUint32(20, 1);
    return bytes;
  };
  mocks.aPng.mockImplementation(async (svg: string) => new Blob([png(svg.includes('facturacion') ? 2 : 1).slice()], { type: 'image/png' }));
  let soltar!: () => void;
  const retenido = new Promise<void>((r) => { soltar = r; });
  await act(async () => {
    // The export's read of the canvas is slow; the tab click lands in the middle of it.
    mocks.exportXml.mockImplementationOnce(async () => { const xml = lienzo.xml(); await retenido; return xml; });
    ejecutarArchivo(T.app.exportarHtml);
  });
  await act(async () => pestanasProceso()[0]!.click());
  await act(async () => soltar());
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  const [html, nombre] = mocks.descargar.mock.calls[0]! as [Blob, string];
  expect(nombre).toBe('Facturación.html');
  const texto = await html.text();
  expect(texto).toContain('<h1>Facturación</h1>');
  expect(texto).toContain(`data:image/png;base64,${btoa(String.fromCharCode(...png(2)))}"`);
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  // Once the export is done the switch goes through.
  await act(async () => pestanasProceso()[0]!.click());
  expect(pestanasProceso()[0]!.getAttribute('aria-current')).toBe('true');
});

it('a tab switch, a save and an export started in the same JS task: only the export takes the file lock (#535)', async () => {
  const lienzo = lienzoQueRecuerda();
  await nuevoProcesoConNombre('Facturación');
  mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
  mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  const abiertos = mocks.abrir.mock.calls.length;
  let soltar!: () => void;
  const retenido = new Promise<void>((r) => { soltar = r; });
  await act(async () => {
    mocks.exportXml.mockImplementationOnce(async () => { const xml = lienzo.xml(); await retenido; return xml; });
    // QA of #533: three clicks dispatched in one task. The switch and the save await the loss
    // check before they lock; the export locks at once, in between.
    pestanasProceso()[0]!.click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...mod('s') }));
    ejecutarArchivo(T.app.exportarHtml);
  });
  // Neither the switch nor the save ran next to the export: the canvas is still the second process.
  expect(mocks.abrir.mock.calls.length).toBe(abiertos);
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  expect(session.saveProject).not.toHaveBeenCalled();
  expect(container.querySelector('footer.estado [role="alert"].error')?.textContent).toBe(T.app.guardadoOcupado);
  // The lock is still the export's, not released by an operation that finished first.
  await pulsar(document.body, mod('s'));
  expect(session.saveProject).not.toHaveBeenCalled();
  await act(async () => soltar());
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  expect(mocks.descargar.mock.calls[0]![1]).toBe('Facturación.html');
  // Once the export is done, the switch goes through.
  await act(async () => pestanasProceso()[0]!.click());
  expect(pestanasProceso()[0]!.getAttribute('aria-current')).toBe('true');
});

it('a second process document export while one is running is refused with a notice (#522)', async () => {
  mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
  let soltar!: () => void;
  const retenido = new Promise<void>((r) => { soltar = r; });
  mocks.aPng.mockImplementation(async () => { await retenido; return new Blob(['png'], { type: 'image/png' }); });
  await act(async () => ejecutarArchivo(T.app.exportarDocx));
  await act(async () => ejecutarArchivo(T.app.exportarHtml));
  expect(container.querySelector('footer.estado [role="alert"].error')?.textContent).toBe(T.app.exportacionOcupada);
  // ⌘S waits too, and says why (QA of #533).
  await pulsar(document.body, mod('s'));
  expect(container.querySelector('footer.estado [role="alert"].error')?.textContent).toBe(T.app.guardadoOcupado);
  expect(session.saveProject).not.toHaveBeenCalled();
  await act(async () => soltar());
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalled());
  await act(async () => {});
  expect(mocks.descargar.mock.calls.map((c) => c[1])).toEqual([`${T.app.proyectoDemo}.docx`]);
  // The notice goes with the export it was about, not with the next action (#537).
  expect(container.querySelector('footer.estado [role="alert"].error')).toBeNull();
  // Once it is done, the next export goes through and the notice goes away.
  await act(async () => ejecutarArchivo(T.app.exportarHtml));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
  expect(container.querySelector('footer.estado [role="alert"].error')).toBeNull();
});

it('guardar desde la segunda pestaña guarda de verdad: «Guardar y continuar» continúa (QA de #511, must-fix 1)', async () => {
  lienzoQueRecuerda();
  // The first process ends at revision 1, the second at 0: they must not be compared.
  await act(async () => mocks.changed());
  await nuevoProcesoConNombre('Cobro');
  await act(async () => porEtiqueta(T.procesos.renombrarProceso('Cobro')).click());
  teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, 'Cobranza');
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());

  await click(T.app.nuevo);
  expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true);
  await click(T.app.guardarYContinuar);
  expect(session.saveProject).toHaveBeenCalledOnce();
  expect(vi.mocked(session.saveProject).mock.calls[0]![0].processes?.[0]?.name).toBe('Cobranza');
  expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([false]);
  expect(session.createProject).toHaveBeenCalledOnce();
});

it('borrar y volver a añadir un proceso en la misma sesión no reutiliza su slug (QA de #511)', async () => {
  lienzoQueRecuerda();
  await nuevoProcesoConNombre('Cobro');
  await act(async () => porEtiqueta(T.procesos.borrarProceso('Cobro')).click());
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, 'Cobro');
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].processes?.map((p) => p.slug)).toEqual(['cobro-2']);
});

it('las carpetas ocupadas que conoce el almacén tampoco se reutilizan (QA de #511)', async () => {
  (session as { occupiedSlugs?: () => readonly string[] }).occupiedSlugs = () => ['cobro', 'sample-order'];
  lienzoQueRecuerda();
  await nuevoProcesoConNombre('Cobro');
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.process?.slug).toBe('sample-order-2');
  expect(guardado.processes?.map((p) => p.slug)).toEqual(['cobro-2']);
});

it('borrar el primer proceso deja al otro con su nombre (QA de #511, nit 9)', async () => {
  lienzoQueRecuerda();
  await nuevoProcesoConNombre('Cobro');
  await act(async () => pestanasProceso()[0]!.click());
  await act(async () => porEtiqueta(T.procesos.borrarProceso(T.app.proyectoDemo)).click());
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  expect(pestanasProceso()).toEqual([]);
  // Growing again: the remaining process is still «Cobro».
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, 'Envío');
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Cobro', 'Envío']);
});

/** A repository read from disk (#517): its processes' folders are on disk and listed by it. */
function repositorio(procesos: readonly { slug: string; name: string }[]): ProjectDocument {
  const proceso = ({ slug, name }: { slug: string; name: string }) => ({
    slug, name, model: { id: `Process_${slug}`, name: 'model.bpmn', xml: newModelXml(name), revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn' } }, scenarioRevisions: {}, runs: [],
  });
  const [first, ...rest] = procesos.map(proceso);
  return { version: 1, id: 'repo', name: 'Organización', model: first!.model, scenarios: first!.scenarios, scenarioRevisions: {}, runs: [],
    process: { slug: first!.slug, name: first!.name }, ...(rest.length > 0 ? { processes: rest } : {}) };
}
async function abrirRepositorio(doc: ProjectDocument): Promise<void> {
  (session as { occupiedSlugs?: () => readonly string[] }).occupiedSlugs = () => [doc.process!.slug, ...(doc.processes ?? []).map((p) => p.slug)];
  vi.mocked(session.openProject).mockResolvedValueOnce(doc);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
}
async function borrarConfirmando(nombre: string): Promise<void> {
  // The delete button is on the tab on the canvas.
  await act(async () => pestanasProceso().find((b) => b.textContent === nombre)!.click());
  await act(async () => porEtiqueta(T.procesos.borrarProceso(nombre)).click());
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
}

it('a first process the canvas refuses does not keep the repository shut (#762)', async () => {
  lienzoQueRecuerda();
  const doc = repositorio([{ slug: 'malo', name: 'Malo' }, { slug: 'cobro', name: 'Cobro' }]);
  const xml = doc.model.xml.replace('isExecutable="false"/>', 'isExecutable="false"><bpmn:task id="constructor" /></bpmn:process>');
  expect(xml).not.toBe(doc.model.xml);
  await abrirRepositorio({ ...doc, model: { ...doc.model, xml } });
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Malo', 'Cobro']);
  expect(mocks.abrir).toHaveBeenLastCalledWith(doc.processes![0]!.model.xml);
  expect(container.textContent).toContain(`Malo: ${T.lienzo.errorIdsReservados('constructor')}`);
});

it('deleting down to one process says which one stayed only when a scenario is not UTF-8 (#1361)', async () => {
  for (const problems of [undefined, [{ file: 'processes/organizacion/as-is.scenario.json', message: '', encoding: { kind: 'replaced', readAs: 'UTF-8' } as const }]]) {
    lienzoQueRecuerda();
    // Named as the project: one with a name of its own always says it (#1175).
    const doc = repositorio([{ slug: 'pedido', name: 'Pedido' }, { slug: 'organizacion', name: 'Organización' }]);
    await abrirRepositorio(problems === undefined ? doc : { ...doc, problems });
    await borrarConfirmando('Pedido');
    await click(T.app.guardar);
    expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].process).toEqual(problems === undefined ? undefined : { slug: 'organizacion', name: 'Organización' });
  }
});

it('deleting down to one process and adding another keeps the first in its own folder (#517, item 4)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(repositorio([{ slug: 'pedido', name: 'Pedido' }, { slug: 'cobro', name: 'Cobro' }]));
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Pedido', 'Cobro']);
  await borrarConfirmando('Cobro');
  await nuevoProcesoConNombre('Envío');
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Pedido', 'Envío']);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.process).toEqual({ slug: 'pedido', name: 'Pedido' });
  expect(guardado.processes?.map((p) => p.slug)).toEqual(['envio']);
});

it('a repository that lists a single process opens with its name and keeps its slug when it grows (#517, item 5)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(repositorio([{ slug: 'facturacion', name: 'Facturación' }]));
  // One process: the plain tab, as for any one-process project.
  expect(pestanasProceso()).toEqual([]);
  await nuevoProcesoConNombre('Envío');
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Facturación', 'Envío']);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.process).toEqual({ slug: 'facturacion', name: 'Facturación' });
  expect(guardado.processes?.map((p) => p.slug)).toEqual(['envio']);
});

describe('the only process keeps its name in the file (#1175)', () => {
  const guardado = (): ProjectDocument => vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const releer = (): ProjectDocument => decodeLila(encodeLila(guardado()));
  async function renombrarPrimero(nombre: string, nuevo: string): Promise<void> {
    await act(async () => pestanasProceso()[0]!.click());
    await act(async () => porEtiqueta(T.procesos.renombrarProceso(nombre)).click());
    teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, nuevo);
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  }

  it('a version 2 file with one named process, edited and saved twice; growing keeps its folder', async () => {
    lienzoQueRecuerda();
    await abrirRepositorio(repositorio([{ slug: 'archivo', name: 'Archivo' }]));
    for (let vez = 0; vez < 2; vez++) {
      await act(async () => mocks.changed());
      await click(T.app.guardar);
      expect(releer().process).toEqual({ slug: 'archivo', name: 'Archivo' });
    }
    await nuevoProcesoConNombre('Envío');
    await click(T.app.guardar);
    expect(guardado().process).toEqual({ slug: 'archivo', name: 'Archivo' });
  });

  it('deleting down to one process', async () => {
    lienzoQueRecuerda();
    await abrirRepositorio(repositorio([{ slug: 'pedido', name: 'Pedido' }, { slug: 'cobro', name: 'Cobro' }]));
    await borrarConfirmando('Pedido');
    await click(T.app.guardar);
    expect(releer().process).toEqual({ slug: 'cobro', name: 'Cobro' });
  });

  it('a version 1 project: edited it is version 1; its only process renamed it is not, and named back it is', async () => {
    lienzoQueRecuerda();
    const { process: _process, ...v1 } = repositorio([{ slug: 'x', name: 'x' }]);
    vi.mocked(session.openProject).mockResolvedValueOnce(v1);
    await click(T.app.abrir);
    await act(async () => mocks.changed());
    await click(T.app.guardar);
    expect(guardado().process).toBeUndefined();
    await nuevoProcesoConNombre('Segundo');
    await renombrarPrimero('Organización', 'Archivo');
    await borrarConfirmando('Segundo');
    await click(T.app.guardar);
    expect(releer().process).toEqual({ slug: 'organizacion', name: 'Archivo' });
    await nuevoProcesoConNombre('Segundo');
    await renombrarPrimero('Archivo', 'Organización');
    await borrarConfirmando('Segundo');
    await click(T.app.guardar);
    expect(guardado().process).toBeUndefined();
  });
});

it('once saved back to one process (version 1), growing again takes a new folder: the old one is stale (#517)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(repositorio([{ slug: 'pedido', name: 'Organización' }, { slug: 'cobro', name: 'Cobro' }]));
  await borrarConfirmando('Cobro');
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].processes).toBeUndefined();
  await nuevoProcesoConNombre('Envío');
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  // `processes/pedido/` still holds the copy from before the version 1 save; it is not reused.
  expect(guardado.process).toEqual({ slug: 'organizacion', name: 'Organización' });
  expect(guardado.processes?.map((p) => p.slug)).toEqual(['envio']);
});

describe('the unsaved mark sees which process is left, and its name (#1033)', () => {
  const marca = () => (container.textContent!.includes(T.app.sinGuardar) ? 'unsaved' : container.textContent!.includes(T.app.guardado) ? 'saved' : 'none');
  async function renombrar(nombre: string, nuevo: string): Promise<void> {
    await act(async () => pestanasProceso().find((b) => b.textContent === nombre)!.click());
    await act(async () => porEtiqueta(T.procesos.renombrarProceso(nombre)).click());
    teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, nuevo);
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  }
  const v2 = () => repositorio([{ slug: 'archivo', name: 'Archivo' }]);
  const { process: _process, ...v1 } = v2();
  // Name of the only process once opened: a version 1 file has the project's.
  const VERSIONES: [string, ProjectDocument, string][] = [
    ['1', v1, 'Organización'],
    ['2', v2(), 'Archivo'],
    ['3', { ...v2(), formatVersion: 3, process: { id: 'process-aaaaaaaaaaaa', slug: 'archivo', name: 'Archivo' } }, 'Archivo'],
  ];
  /** Opens `doc` with every folder in `ocupados` already on disk. */
  async function abrirCon(doc: ProjectDocument, ocupados: readonly string[] = []): Promise<void> {
    lienzoQueRecuerda();
    (session as { occupiedSlugs?: () => readonly string[] }).occupiedSlugs = () => ocupados;
    vi.mocked(session.openProject).mockResolvedValueOnce(doc);
    await click(T.app.abrir);
  }

  it.each(VERSIONES)('version %s: opens Saved; a second process added and deleted says Saved again; a save leaves it Saved', async (_v, doc, nombre) => {
    // `organizacion` on disk makes the version 1 process take another slug when it grows.
    await abrirCon(doc, ['organizacion']);
    expect(marca()).toBe('saved');
    await nuevoProcesoConNombre('Segundo');
    expect(marca()).toBe('unsaved');
    await borrarConfirmando('Segundo');
    expect(marca()).toBe('saved');
    await act(async () => mocks.changed());
    expect(marca()).toBe('unsaved');
    await click(T.app.guardar);
    expect(marca()).toBe('saved');
    expect(vi.mocked(session.setDirty!)).toHaveBeenLastCalledWith(false);
    // The same once saved by this session.
    await nuevoProcesoConNombre('Tercero');
    expect(pestanasProceso()[0]!.textContent).toBe(nombre);
    await borrarConfirmando('Tercero');
    expect(marca()).toBe('saved');
  });

  it.each(VERSIONES)('version %s, A: the process left was renamed: Unsaved until it is saved', async (_v, doc, nombre) => {
    await abrirCon(doc);
    await nuevoProcesoConNombre('Segundo');
    await renombrar(nombre, 'Renombrado');
    await borrarConfirmando('Segundo');
    expect(marca()).toBe('unsaved');
    expect(vi.mocked(session.setDirty!)).toHaveBeenLastCalledWith(true);
    await click(T.app.guardar);
    expect(marca()).toBe('saved');
    expect(vi.mocked(session.setDirty!)).toHaveBeenLastCalledWith(false);
  });

  it.each(VERSIONES)('version %s, A: renamed back to the name in the file, Saved again', async (_v, doc, nombre) => {
    await abrirCon(doc);
    await nuevoProcesoConNombre('Segundo');
    await renombrar(nombre, 'Renombrado');
    await renombrar('Renombrado', nombre);
    await borrarConfirmando('Segundo');
    expect(marca()).toBe('saved');
  });

  it.each(VERSIONES)('version %s, B: another process, at the same revision, is the one left: Unsaved until it is saved', async (_v, doc, nombre) => {
    await abrirCon(doc);
    // The same name too: only the slug tells them apart.
    await nuevoProcesoConNombre(nombre);
    await act(async () => pestanasProceso()[0]!.click());
    await act(async () => porEtiqueta(T.procesos.borrarProceso(nombre)).click());
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
    expect(pestanasProceso()).toEqual([]);
    expect(marca()).toBe('unsaved');
    await click(T.app.guardar);
    expect(marca()).toBe('saved');
  });

  it('a loose .bpmn whose only process was renamed: ⌘S writes the diagram and says Saved, with an edited scenario still Unsaved', async () => {
    (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue({ ...proyecto('p1033', 'Ventas'), loose: true });
    const puente = puenteConRutas({ dir: '/p/descargas', file: 'ventas.bpmn' });
    await remontar();
    lienzoQueRecuerda();
    expect(marca()).toBe('saved');
    await nuevoProcesoConNombre('Segundo');
    await renombrar('Ventas', 'Renombrado');
    await borrarConfirmando('Segundo');
    expect(marca()).toBe('unsaved');
    await act(async () => { puente.menu('guardar'); });
    expect(marca()).toBe('saved');
    await click(T.app.pestanas.simulacion);
    await act(async () => mocks.scenarioChange());
    await act(async () => { puente.menu('guardar'); });
    expect(marca()).toBe('unsaved');
  });
});

it('doble clic en una actividad de llamada abre el proceso llamado y «Volver a» regresa (#461)', async () => {
  const lienzo = lienzoQueRecuerda();
  const primero = lienzo.xml();
  await nuevoProcesoConNombre('Facturación');
  const segundo = lienzo.xml();
  const llamado = /<bpmn:process id="([^"]+)"/.exec(segundo)![1]!;
  await act(async () => pestanasProceso()[0]!.click());

  let respuesta: unknown;
  await act(async () => { respuesta = mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: llamado } } }); });
  expect(respuesta).toBe(false);
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(segundo);
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');

  await click(T.procesos.volverA(T.app.proyectoDemo));
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(primero);
  expect(container.textContent).not.toContain(T.procesos.volverA(T.app.proyectoDemo));

  // A calledElement that is not a process here: a notice, and the name editing goes on.
  const abiertos = mocks.abrir.mock.calls.length;
  await act(async () => { respuesta = mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: 'Process_Otro' } } }); });
  expect(respuesta).toBeUndefined();
  expect(mocks.abrir.mock.calls.length).toBe(abiertos);
  expect(container.querySelector('.estado [role="status"]')?.textContent).toBe(T.procesos.llamadaSinResolver('Process_Otro'));
  // Its own process: said as such (QA of #511, nit 3).
  await act(async () => { mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: /<bpmn:process id="([^"]+)"/.exec(primero)![1]! } } }); });
  expect(container.querySelector('.estado [role="status"]')?.textContent).toBe(T.procesos.llamadaMismoProceso);
  // A QName with its prefix names the same process.
  await act(async () => { respuesta = mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: `tns:${llamado}` } } }); });
  expect(respuesta).toBe(false);
  expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(segundo);
  // Any other element is none of this listener's business.
  await act(async () => { respuesta = mocks.dobleClic({ element: { type: 'bpmn:Task', businessObject: {} } }); });
  expect(respuesta).toBeUndefined();
});
it('cerrar la pestaña con cambios sin guardar pasa por la guardia', async () => {
  await act(async () => mocks.changed());
  await act(async () => porEtiqueta(T.app.cerrarArchivo('model.bpmn')).click());
  expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true);
  expect(session.createProject).not.toHaveBeenCalled();
});

it('los chips cuentan errores y avisos y llevan al primer elemento con problemas', async () => {
  await act(async () => {
    mocks.problemas = [
      { ruta: 'elements.Task_1', mensaje: 'sin parámetros', severidad: 'warning' },
      { ruta: 'run.duration', mensaje: 'falta parada', severidad: 'error' },
    ];
    mocks.scenarioChange();
  });
  // In Simulate the chips sit next to «Scenario ▾», once (QA of #603); in Model, over the canvas.
  const chips = (donde: string) => [...container.querySelectorAll(`${donde} .chips-validacion .chip`)].map((c) => c.textContent);
  expect(chips('.c5-subbarra')).toEqual([T.app.errores(1), T.app.avisos(1)]);
  expect(chips('.zona-modelo')).toEqual([]);
  await click(T.app.modos.modelar);
  expect(chips('.zona-modelo')).toEqual([T.app.errores(1), T.app.avisos(1)]);
  // El disco se pinta por el modelador, no por React: el shell no importa bpmn-js.
  const validacion = mocks.validacion.mock.calls.at(-1)![0] as { marcadores: Map<string, unknown> };
  expect([...validacion.marcadores.keys()]).toEqual(['Task_1']);

  await click(T.app.avisos(1));
  expect(mocks.seleccionar).toHaveBeenCalledWith('Task_1');
});

it('sin problemas no hay chips', () => {
  // Over the canvas only: the rail footer always shows its two counts (design 2a).
  expect(container.querySelector('.zona-modelo .chips-validacion')).toBeNull();
});

// --- «Validar rutas» (LILA-065), a Model tool since Lote M ---

/** Model, then the «Validate paths» toggle over the canvas. */
async function entrarRutas(): Promise<void> {
  await click(T.app.modos.modelar);
  await click(T.c5.validarRutas);
}

it('three modes; «Validar rutas» is a Model tool and says it is not the DES simulation (Lote M)', async () => {
  const modos = [...container.querySelectorAll('.modos .modo')].map((b) => b.textContent);
  expect(modos).toEqual([T.app.modos.modelar, T.app.modos.simular, T.app.modos.resultados]);
  // Not over the Simulate canvas: it is Model's.
  expect([...container.querySelectorAll('button')].some((b) => b.textContent === T.c5.validarRutas)).toBe(false);
  await entrarRutas();
  expect(container.querySelector('.c5-validar-rutas')!.getAttribute('aria-pressed')).toBe('true');
  expect(container.textContent).toContain(T.tokenSim.aviso);
});

it('the «Validate paths» toggle starts and stops the token walk, and leaving Model stops it', async () => {
  await entrarRutas();
  expect(mocks.simulacionTokens).toHaveBeenLastCalledWith(true);
  await click(T.c5.validarRutas);
  expect(mocks.simulacionTokens).toHaveBeenLastCalledWith(false);
  await click(T.c5.validarRutas);
  expect(mocks.simulacionTokens).toHaveBeenLastCalledWith(true);
  await click(T.app.modos.simular);
  expect(mocks.simulacionTokens).toHaveBeenLastCalledWith(false);
  await click(T.app.modos.modelar);
  expect(container.querySelector('.c5-validar-rutas')!.getAttribute('aria-pressed')).toBe('false');
});

it.each([
  ['Validar rutas', entrarRutas],
  ['Modelar', () => click(T.app.modos.modelar)],
] as const)('a T with any modifier never reaches bpmn-js-token-simulation, in %s (#492, QA of #504 M1)', async (_modo, entrar) => {
  // `alinearArriba` is Alt+Shift+T (#453) and matches Lila's own `ATAJOS` map, so its
  // `stopPropagation` used to run late, inside the `ALINEACIONES` branch, only for modes other
  // than Model. Ctrl+T, ⌘T, Alt+T and their ⇧ variants match no entry at all, so they used to fall
  // straight through `despachar`'s `a === undefined` return — in every mode, Model included — and
  // reach bpmn-js-token-simulation's any-modifier `T` binding, which locks the canvas. The listener
  // below is the assertion that can actually fail: `mocks.simulacionTokens` is Lila's own toggle
  // and a keypress never calls it either way (QA of #504, N2).
  await entrar();
  const alLienzo = vi.fn();
  svgLienzo().addEventListener('keydown', alLienzo);
  for (const init of [
    { key: 'T', code: 'KeyT', altKey: true, shiftKey: true },
    { key: 't', code: 'KeyT', ctrlKey: true },
    { key: 't', code: 'KeyT', metaKey: true },
    { key: 't', code: 'KeyT', altKey: true },
    { key: 't', code: 'KeyT', ctrlKey: true, shiftKey: true },
    { key: 't', code: 'KeyT', metaKey: true, shiftKey: true },
    { key: 't', code: 'KeyT', ctrlKey: true, altKey: true },
    // Dvorak: «t» sits on the physical K key; the guard reads the typed character.
    { key: 't', code: 'KeyK', ctrlKey: true },
    { key: 't', code: 'KeyK', altKey: true },
  ]) {
    alLienzo.mockClear();
    await pulsar(svgLienzo(), init);
    expect(alLienzo).not.toHaveBeenCalled();
  }
  // Dvorak: the physical T key types «y», which must still reach the canvas (Ctrl+Y = redo).
  alLienzo.mockClear();
  await pulsar(svgLienzo(), { key: 'y', code: 'KeyT', ctrlKey: true });
  expect(alLienzo).toHaveBeenCalled();
});

it('cambiar de tema con «Validar rutas» encendido reinicia el modo (QA #275)', async () => {
  // Los colores neutros del modo se escriben en el DI y el DI gana a lo que repinte `repintar()`:
  // sin apagar y volver a encender, el diagrama se queda con el relleno del tema anterior y la
  // etiqueta con el color del nuevo (medido: `#1F1A36` bajo texto `#201E1D`, contraste 1,0:1).
  await entrarRutas();
  mocks.simulacionTokens.mockClear();
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Papel', tokens: {} }) } as Response);
  const select = selectTema();
  await act(async () => { select.value = 'papel'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(mocks.simulacionTokens.mock.calls.map(([activa]) => activa)).toEqual([false, true]);
});

it('editar un token de diagrama con «Validar rutas» encendido reinicia el modo (QA #277)', async () => {
  // Con un tema del usuario ya activo, editar un token NO cambia `temaId`: si la `key` de
  // `TokenSim` fuera solo el id, el modo no se reiniciaría y el diagrama se quedaría con el
  // relleno viejo, porque `ColoresNeutrosDelTema` lo escribió en el DI al activar el modo y el DI
  // gana a `repintar()` (medido por CDP: `fill` en línea `rgb(31,26,54)` con `--diagram-fill`
  // ya en `#FFFFFF`).
  localStorage.setItem('lila.tema', 'u:1');
  localStorage.setItem('lila.temas', JSON.stringify([temaMio]));
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await entrarRutas();
  mocks.simulacionTokens.mockClear();
  // Un token que el modo no congela en el DI no reinicia nada: no hay por qué cortar la animación.
  teclear(hexDe('accent.primary'), '#00FFAA');
  expect(mocks.simulacionTokens).not.toHaveBeenCalled();
  teclear(hexDe('diagram.fill'), '#FFFFFF');
  expect(mocks.simulacionTokens.mock.calls.map(([activa]) => activa)).toEqual([false, true]);
});

it('en «Validar rutas» no se pintan el overlay de cuellos ni los marcadores de validación', async () => {
  await act(async () => {
    mocks.problemas = [{ ruta: 'elements.Task_1', mensaje: 'sin parámetros', severidad: 'warning' }];
    mocks.scenarioChange();
  });
  mocks.validacion.mockClear();
  mocks.cuellos.mockClear();
  await entrarRutas();
  expect(mocks.validacion).toHaveBeenLastCalledWith(null);
  expect(mocks.cuellos).toHaveBeenLastCalledWith(null, false);
  await click(T.c5.validarRutas);
  expect(mocks.validacion).toHaveBeenLastCalledWith(expect.objectContaining({ marcadores: expect.anything() }));
});

// --- Barra superior y barra de estado como el artboard 01 (#237) ---

it('la barra tiene una sola acción primaria y corre el escenario desde cualquier modo', async () => {
  // Same wait as «valida antes del Worker…» (#494): the 150 ms startup reparse would make the run stale.
  await esperarReparse();
  await click(T.app.modos.modelar);
  expect(container.querySelectorAll('.barra .boton.primario')).toHaveLength(1);
  await click(T.app.ejecutar);
  expect(mocks.worker).toHaveBeenCalledOnce();
  // From Model too the run lands in Results, on the map, with its table (Lote M).
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.resultados);
  expect(dock()!.textContent).toContain('con corrida');
});
it('mientras simula, la barra enseña la replicación, el porcentaje y CANCELAR', async () => {
  mocks.worker.mockReturnValueOnce(new Promise(() => {}));
  await click(T.app.ejecutar);
  const { onProgress } = mocks.worker.mock.calls[0]![2] as { onProgress: (p: unknown) => void };
  await act(async () => { onProgress({ replication: 2, totalReplications: 10, fraction: 0.31 }); });
  const barra = container.querySelector('.barra')!;
  expect(barra.textContent).toContain(T.app.replicacion(3, 10));
  expect(barra.textContent).toContain(T.app.porCiento(31));
  expect(barra.textContent).not.toContain(T.app.ejecutar);
  await click(T.app.cancelar);
  expect(barra.textContent).toContain(T.app.ejecutar);
});
it('las acciones de proyecto viven en el desplegable Archivo, no sueltas en la barra', async () => {
  const menu = container.querySelector('.menu-archivo')!;
  const acciones = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect(acciones).toEqual(expect.arrayContaining([T.app.nuevo, T.app.abrir, T.app.guardar, T.app.guardarComo]));
  const sueltos = [...container.querySelectorAll('.barra > .boton')].map((b) => b.textContent);
  expect(sueltos).not.toContain(T.app.guardar);
  // El desplegable se cierra al elegir: `<details>` no lo hace solo.
  await click(T.app.guardar);
  expect((menu as HTMLDetailsElement).open).toBe(false);
  // …y con `Esc`, que `<details>` tampoco trae de serie (#237 [QA]).
  await act(async () => { (menu as HTMLDetailsElement).open = true; });
  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect((menu as HTMLDetailsElement).open).toBe(false);
});
it('el pie lleva errores, avisos, escenario y semilla heredada del escenario activo', async () => {
  const pie = container.querySelector('.estado')!;
  expect(pie.textContent).toContain(T.app.errores(0));
  expect(pie.textContent).toContain(T.app.avisos(0));
  expect(pie.textContent).toContain(T.app.escenario);
  expect(pie.textContent).toContain('AS-IS');
  expect(pie.textContent).toContain(T.app.semilla('42'));
  // The scenario is picked in «Scenario ▾» (Lote M), not in a `<select>`.
  await abrirEscenarios();
  await act(async () => { filaRail('TO-BE 3 cashiers').click(); });
  expect(pie.textContent).toContain('TO-BE 3 cashiers');
  expect(pie.textContent).toContain(T.app.semilla('42'));
});

/** El setter nativo + el evento `input` es lo que React traduce a `onChange`. */
function teclear(campo: HTMLInputElement, texto: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(campo, texto);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** A row of «Scenario ▾» (Lote M, the rail before), by the scenario's name; open it first. */
const filaRail = (nombre: string): HTMLButtonElement =>
  [...container.querySelectorAll<HTMLButtonElement>('.c5-escenario-fila')].find((b) => b.querySelector('.c5-escenario-nombre')!.firstChild!.textContent === nombre)!;
/** Opens «Scenario ▾» when it is closed. */
async function abrirEscenarios(): Promise<void> {
  const boton = container.querySelector<HTMLButtonElement>('.c5-escenario-boton')!;
  if (boton.getAttribute('aria-expanded') !== 'true') await act(async () => boton.click());
}

const figuras = (): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('.paleta .figura')];

it('la paleta inserta una tarea de usuario con el teclado, filtra la lista y se compacta', async () => {
  // The palette is Model's only since design 2a: in Simulate its column is the scenario rail.
  await click(T.app.modos.modelar);
  const tarea = figuras().find((b) => b.title === T.paleta.figuras.tareaUsuario);
  expect(tarea).toBeDefined();
  // `Enter` sobre un ítem es la activación por defecto del `<button>`; jsdom no la ejecuta
  // (no implementa el comportamiento de activación del teclado), así que se comprueba que el
  // ítem es un botón nativo enfocable —que es lo que da ese `Enter`— y se activa.
  await act(async () => { tarea!.focus(); });
  expect(document.activeElement).toBe(tarea);
  await act(async () => { tarea!.click(); });
  expect(mocks.fabricar).toHaveBeenCalledWith({ type: 'bpmn:UserTask', eventDefinitionType: undefined, isExpanded: undefined });
  // Centro del viewbox de arriba, y colgada de la raíz visible.
  expect(mocks.crearFigura).toHaveBeenCalledWith({ type: 'bpmn:UserTask', eventDefinitionType: undefined, isExpanded: undefined, id: 'Figura_nueva' }, { x: 500, y: 250 }, 'raiz');
  expect(mocks.editarNombre).toHaveBeenCalledOnce();

  // El filtro deja solo las coincidencias, sin mayúsculas, y se lleva los grupos vacíos. Que
  // tampoco mire los acentos se prueba en `Paleta.test.ts`, donde el catálogo sí los tiene.
  const filtro = container.querySelector<HTMLInputElement>('.paleta input[type="search"]')!;
  teclear(filtro, 'annotation');
  expect(figuras().map((b) => b.title)).toEqual([T.paleta.figuras.anotacion]);
  expect([...container.querySelectorAll('.paleta summary')].map((s) => s.textContent)).toEqual([T.paleta.grupos.artefactos]);
  teclear(filtro, '');
  expect(figuras().length).toBeGreaterThan(15);

  // Modo compacto: se va el campo de filtro y los nombres, pero cada ítem conserva su tooltip.
  await act(async () => { porEtiqueta(T.paleta.modoCompacto).click(); });
  expect(container.querySelector('.paleta.compacta')).not.toBeNull();
  expect(container.querySelector('.paleta input[type="search"]')).toBeNull();
  expect(figuras().find((b) => b.title === T.paleta.figuras.tareaUsuario)).toBeDefined();
  expect(localStorage.getItem('lila.paleta')).toBe('compacta');
});

// #447: Settings → General → «Advanced» brings the BPMN ids back; off by default, remembered.
it('the «Advanced» switch is off by default, persists as lila.avanzado and survives a remount (#447)', async () => {
  const general = container.querySelector('#ajustes-panel-general')!;
  const casilla = (): HTMLInputElement =>
    [...container.querySelectorAll<HTMLInputElement>('#ajustes-panel-general .interruptor input[type="checkbox"]')]
      .find((c) => c.closest('.fila')?.textContent?.includes(T.ajustes.avanzado))!;
  expect(general.textContent).toContain(T.ajustes.avanzadoAyuda);
  expect(casilla().checked).toBe(false);
  expect(localStorage.getItem('lila.avanzado')).toBeNull();

  await act(async () => casilla().click());
  expect(casilla().checked).toBe(true);
  expect(localStorage.getItem('lila.avanzado')).toBe('1');
  // The bottleneck line is one of the places the id returns to.
  mocks.worker.mockResolvedValue(conCuello('Task_Preparar'));
  await ejecutarTrasReparse();
  await click(T.app.modos.simular);
  expect(container.querySelector('.simulacion > p.vacio')?.textContent).toBe(`${T.c5.resultados.cuellos}: ${T.app.nombreDeCuello('Prepare food', 'Task_Preparar')}`);

  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(casilla().checked).toBe(true);

  await act(async () => casilla().click());
  expect(localStorage.getItem('lila.avanzado')).toBeNull();
});

// --- «Scenario ▾» (Lote M; the Simulate rail of design 2a before) and the right panel ---

it('in Simulate «Scenario ▾» sits over the canvas with no left column; a row picks the scenario and clears the result', async () => {
  expect(container.querySelector('.c5-subbarra .c5-escenario-boton')).not.toBeNull();
  expect(container.querySelector('.paleta')).toBeNull();
  expect(container.querySelector('.divisor-izquierdo')).toBeNull();
  mocks.worker.mockResolvedValue(conCuello('Task_Preparar'));
  await ejecutarTrasReparse();
  expect(ultimoOverlay()[0]).not.toBeNull();
  await click(T.app.modos.simular);
  await abrirEscenarios();
  expect(filaRail('AS-IS').querySelector('.c5-escenario-sub')!.textContent).toContain(T.c5.escenario.simulado);
  expect(filaRail('TO-BE 3 cashiers').querySelector('.c5-escenario-sub')!.textContent).toContain(T.c5.escenario.sinSimular);
  await act(async () => { filaRail('TO-BE 3 cashiers').click(); });
  // Picking closes the dropdown and gives the focus back to its button.
  expect(container.querySelector('.c5-escenario-menu')).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('.c5-escenario-boton'));
  expect(container.querySelector('.c5-escenario-boton')!.textContent).toContain('TO-BE 3 cashiers');
  await abrirEscenarios();
  expect(filaRail('TO-BE 3 cashiers').getAttribute('aria-current')).toBe('true');
  expect(filaRail('AS-IS').hasAttribute('aria-current')).toBe(false);
  expect(ultimoOverlay()[0]).toBeNull();
  // Esc closes it too.
  await act(async () => { container.querySelector('.c5-escenario-menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(container.querySelector('.c5-escenario-menu')).toBeNull();
  // Back in Model the palette returns, and «Scenario ▾» goes.
  await click(T.app.modos.modelar);
  expect(container.querySelector('.paleta')).not.toBeNull();
  expect(container.querySelector('.c5-escenario-boton')).toBeNull();
});

it('the visible Duplicate next to «Scenario ▾» is one click and opens the copy\'s name to edit (step 7)', async () => {
  const boton = container.querySelector<HTMLButtonElement>('.c5-subbarra .c5-duplicar')!;
  expect(boton.textContent).toContain(T.c5.escenario.duplicar);
  await act(async () => boton.click());
  const campo = container.querySelector<HTMLInputElement>('.c5-escenario-campo')!;
  expect(campo.value).toBe('AS-IS (copy)');
  expect(document.activeElement).toBe(campo);
  expect(container.querySelector('.c5-escenario-boton')!.textContent).toContain('AS-IS (copy)');
});

it('Duplicate twice numbers the copies, and the copy can be renamed right away (#397, #581)', async () => {
  const duplicar = async (): Promise<void> => {
    await abrirEscenarios();
    await act(async () => { [...container.querySelectorAll<HTMLButtonElement>('.c5-escenario-acciones button')].find((b) => b.textContent === T.c5.escenario.duplicar)!.click(); });
  };
  await duplicar();
  // The copy's name is ready to edit: type TO-BE and Enter.
  const campo = container.querySelector<HTMLInputElement>('.c5-escenario-campo')!;
  expect(campo.value).toBe('AS-IS (copy)');
  expect(document.activeElement).toBe(campo);
  teclear(campo, 'TO-BE');
  await act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(container.querySelector('.c5-escenario-boton')!.textContent).toContain('TO-BE');
  expect(mocks.escenarios['as-is (copy).scenario.json']).toMatchObject({ name: 'TO-BE', extends: 'as-is.scenario.json' });
  // A second copy of AS-IS does not overwrite the first.
  await abrirEscenarios();
  await act(async () => { filaRail('AS-IS').click(); });
  await duplicar();
  await act(async () => { container.querySelector('.c5-escenario-campo')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await abrirEscenarios();
  expect(filaRail('TO-BE')).toBeDefined();
  expect(filaRail('AS-IS (copy 2)').getAttribute('aria-current')).toBe('true');
});

it('the divider resizes the right panel between 300 and 520 px and remembers it', async () => {
  const app = container.querySelector<HTMLElement>('.app')!;
  const divisor = container.querySelector<HTMLElement>('.divisor[role="separator"]')!;
  const ancho = () => app.style.getPropertyValue('--panel-ancho');
  const puntero = (tipo: string, clientX: number, button = 0) => act(async () => {
    divisor.dispatchEvent(new MouseEvent(tipo, { bubbles: true, clientX, button }));
  });
  expect(ancho()).toBe('320px');
  // Only the primary button drags.
  await puntero('pointerdown', 1000, 2); await puntero('pointermove', 900);
  expect(ancho()).toBe('320px');
  // Dragging left widens the panel: it grows from the right edge.
  await puntero('pointerdown', 1000); await puntero('pointermove', 900);
  expect(ancho()).toBe('420px');
  await puntero('pointermove', 100);
  expect(ancho()).toBe('520px');
  await puntero('pointermove', 1500);
  expect(ancho()).toBe('300px');
  await puntero('pointermove', 880); await puntero('pointerup', 880);
  expect(ancho()).toBe('440px');
  expect(localStorage.getItem('lila.panelAncho')).toBe('440');
  expect(container.querySelector('.panel.ancho')).not.toBeNull();
  // Moving without a pointerdown does nothing.
  await puntero('pointermove', 0);
  expect(ancho()).toBe('440px');
  // ARIA splitter convention: the arrow moves the divider, so ArrowLeft widens the panel.
  await act(async () => { divisor.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
  expect(ancho()).toBe('456px');
  expect(localStorage.getItem('lila.panelAncho')).toBe('456');
  await act(async () => { divisor.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(ancho()).toBe('440px');
  // A cancelled pointer ends the drag where the last move left it, and saves that.
  await puntero('pointerdown', 1000); await puntero('pointermove', 1040); await puntero('pointercancel', 0);
  expect(ancho()).toBe('400px');
  expect(localStorage.getItem('lila.panelAncho')).toBe('400');
  await puntero('pointermove', 0);
  expect(ancho()).toBe('400px');
});

it('the divider stays below the File menu (QA of #390)', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'app.css'), 'utf8');
  const zIndex = (selector: string) => Number(new RegExp(`^${selector.replace(/[.>]/g, '\\$&')} \\{[^}]*z-index: (\\d+)`, 'm').exec(css)![1]);
  expect(zIndex('.divisor')).toBeLessThan(zIndex('.menu-archivo > div'));
});

it('the panel width saved in the browser is restored, clamped', async () => {
  await act(async () => root.unmount());
  localStorage.setItem('lila.panelAncho', '9999');
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--panel-ancho')).toBe('520px');
  // Blank means never saved: the 320 default, not 0 clamped to 300.
  await act(async () => root.unmount());
  localStorage.setItem('lila.panelAncho', '  ');
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--panel-ancho')).toBe('320px');
});

// --- Hideable panels (#412) and the resizable left column (#406) ---

type RegionT = keyof typeof T.app.regiones;
const appEl = () => container.querySelector<HTMLElement>('.app')!;
const conClase = (clase: string) => appEl().classList.contains(clase);
const toggleDe = (r: RegionT) => container.querySelector<HTMLButtonElement>(`.vista-grupo [data-region="${r}"]`)!;
const itemVista = (r: RegionT) => container.querySelector<HTMLButtonElement>(`.menu-vista > div > [data-region="${r}"]`)!;
/** A keydown on `destino`; returns whether the app took it (`preventDefault`). */
async function pulsar(destino: EventTarget, init: KeyboardEventInit): Promise<boolean> {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  await act(async () => { destino.dispatchEvent(e); });
  return e.defaultPrevented;
}
const svgLienzo = () => container.querySelector<SVGElement>('.djs-container > svg')!;

it('each panel toggle hides its region with a class, keeps it mounted and flips aria-pressed (#412)', async () => {
  // The left column is Model's only since Lote M (the palette).
  await click(T.app.modos.modelar);
  const casos: [RegionT, string, string][] = [
    ['izquierda', 'sin-izquierda', '.paleta'],
    ['derecha', 'sin-panel', 'aside.panel'],
    ['diagramas', 'sin-diagramas', 'nav.diagramas'],
    ['estado', 'sin-estado', 'footer.estado'],
  ];
  for (const [r, clase, selector] of casos) {
    const boton = toggleDe(r);
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    expect(boton.getAttribute('aria-controls')).toBe(container.querySelector(selector)!.id);
    expect(itemVista(r).getAttribute('aria-pressed')).toBe('true');
    expect(itemVista(r).textContent).toContain(T.app.regiones[r]);
    await act(async () => boton.click());
    expect(conClase(clase)).toBe(true);
    expect(boton.getAttribute('aria-pressed')).toBe('false');
    expect(itemVista(r).getAttribute('aria-pressed')).toBe('false');
    // Still mounted: its state survives, only the CSS hides it.
    expect(container.querySelector(selector)).not.toBeNull();
    // The «View» menu item is the same switch.
    await act(async () => itemVista(r).click());
    expect(conClase(clase)).toBe(false);
    expect(boton.getAttribute('aria-pressed')).toBe('true');
  }
});

it('hiding the region that holds the focus hands it to the toggle (#412)', async () => {
  await click(T.app.modos.modelar);
  const fila = container.querySelector<HTMLInputElement>('.paleta input[type="search"]')!;
  await act(async () => { fila.focus(); });
  await act(async () => toggleDe('izquierda').click());
  // jsdom has no layout, so the group counts as off screen and the «View» menu gets it.
  expect(document.activeElement).toBe(container.querySelector('.menu-vista > summary'));
});

it('panel visibility is remembered per mode in lila.paneles and restored, invalid JSON shows all (#412)', async () => {
  await act(async () => toggleDe('derecha').click());
  expect(conClase('sin-panel')).toBe(true);
  await click(T.app.modos.modelar);
  expect(conClase('sin-panel')).toBe(false);
  await act(async () => toggleDe('estado').click());
  await click(T.app.modos.simular);
  expect(conClase('sin-panel')).toBe(true);
  expect(conClase('sin-estado')).toBe(false);
  const guardado = JSON.parse(localStorage.getItem('lila.paneles')!) as Record<string, Record<string, boolean>>;
  // The whole map, every mode.
  expect(Object.keys(guardado)).toEqual(['modelar', 'simular', 'resultados']);
  expect(guardado['simular']).toEqual({ izquierda: true, derecha: false, diagramas: true, estado: true, dock: true });
  expect(guardado['modelar']).toEqual({ izquierda: true, derecha: true, diagramas: true, estado: false, dock: true });

  await remontar();
  expect(conClase('sin-estado')).toBe(true);
  expect(conClase('sin-panel')).toBe(false);
  await click(T.app.modos.simular);
  expect(conClase('sin-panel')).toBe(true);
  // Mounting does not write over what was saved.
  expect(JSON.parse(localStorage.getItem('lila.paneles')!)).toEqual(guardado);

  localStorage.setItem('lila.paneles', '{not json');
  await remontar();
  await click(T.app.modos.simular);
  expect([...appEl().classList].filter((c) => c.startsWith('sin-'))).toEqual([]);
});

it('with the desktop bridge the panel map and the left widths go through Ajustes, not localStorage (#406, #412)', async () => {
  const escrito: Record<string, unknown>[] = [];
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({ paneles: { simular: { derecha: false }, raro: { estado: false }, comparar: { estado: false } }, paletaAncho: 300, railAncho: 9999 }),
    writeSettings: async (a: Record<string, unknown>) => { escrito.push(a); },
  });
  await remontar();
  expect(appEl().style.getPropertyValue('--paleta-ancho')).toBe('300px');
  // The rail is gone (Lote M): its saved width is read and ignored.
  expect(appEl().style.getPropertyValue('--rail-ancho')).toBe('');
  await click(T.app.modos.simular);
  expect(conClase('sin-panel')).toBe(true);
  await act(async () => toggleDe('estado').click());
  const paneles = escrito.filter((a) => 'paneles' in a).at(-1)!['paneles'] as Record<string, Record<string, boolean>>;
  // Always the full map (the bridge merges shallowly), sanitised to the known modes.
  expect(Object.keys(paneles)).toEqual(['modelar', 'simular', 'resultados']);
  expect(paneles['simular']).toEqual({ izquierda: true, derecha: false, diagramas: true, estado: false, dock: true });
  expect(localStorage.getItem('lila.paneles')).toBeNull();
});

/** A ⌘/Ctrl key (jsdom is not a Mac: the labels read `Ctrl+…`, and both modifiers match). */
const mod = (key: string, extra: KeyboardEventInit = {}): KeyboardEventInit => ({ key, metaKey: true, ...extra });

it('⌘⇧L/P/D/B toggle the four regions, from the page and from the canvas (#413)', async () => {
  await click(T.app.modos.modelar);
  const casos: [string, string][] = [['L', 'sin-izquierda'], ['P', 'sin-panel'], ['D', 'sin-diagramas'], ['B', 'sin-estado']];
  for (const [key, clase] of casos) {
    expect(await pulsar(document.body, mod(key, { shiftKey: true })), key).toBe(true);
    expect(conClase(clase), key).toBe(true);
    expect(await pulsar(svgLienzo(), { key, ctrlKey: true, shiftKey: true }), key).toBe(true);
    expect(conClase(clase), key).toBe(false);
  }
  // Without Shift, ⌘D / ⌘B are not ours (⌘P prints since #451).
  expect(await pulsar(document.body, mod('d'))).toBe(false);
  expect(await pulsar(document.body, mod('b'))).toBe(false);
});

it('on the web ⌘1…⌘6 / Ctrl+1…6 stay the browser\'s: no mode change, nothing prevented (#413)', async () => {
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.simular);
  expect(await pulsar(document.body, { key: '1', code: 'Digit1', ctrlKey: true })).toBe(false);
  expect(await pulsar(svgLienzo(), mod('3', { code: 'Digit3' }))).toBe(false);
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.simular);
});

it('Tab on the canvas no longer toggles anything: it moves the focus again (#413, was #412)', async () => {
  expect(await pulsar(svgLienzo(), { key: 'Tab' })).toBe(false);
  expect(await pulsar(svgLienzo(), { key: 'Tab', shiftKey: true })).toBe(false);
  expect([...appEl().classList].filter((c) => c.startsWith('sin-'))).toEqual([]);
});

it('F2 renames the one selected element, not from a field and not with several selected (#413)', async () => {
  mocks.seleccionados = [{ id: 'Task_1' }];
  expect(await pulsar(svgLienzo(), { key: 'F2' })).toBe(true);
  expect(mocks.editarNombre).toHaveBeenCalledExactlyOnceWith({ id: 'Task_1' });
  await pulsar(selectIdioma(), { key: 'F2' });
  await pulsar(container.querySelector('.djs-direct-editing-parent')!, { key: 'F2' });
  mocks.seleccionados = [{ id: 'Task_1' }, { id: 'Task_2' }];
  await pulsar(svgLienzo(), { key: 'F2' });
  expect(mocks.editarNombre).toHaveBeenCalledOnce();
});

it('⌘↩ runs the simulation, not while Settings is open; Esc cancels only a run in flight (#413)', async () => {
  expect(await pulsar(document.body, { key: 'Escape' })).toBe(false);
  const dialog = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  await act(async () => dialog.showModal());
  await pulsar(document.body, mod('Enter'));
  expect(mocks.gate).not.toHaveBeenCalled();
  await act(async () => dialog.close());

  mocks.worker.mockReturnValueOnce(new Promise(() => {}));
  expect(await pulsar(svgLienzo(), mod('Enter'))).toBe(true);
  await act(async () => {});
  expect(mocks.worker).toHaveBeenCalledOnce();
  const { signal } = mocks.worker.mock.calls[0]![2] as { signal: AbortSignal };
  // A second ⌘↩ while it runs does not restart it: the Run button is not there either.
  await pulsar(document.body, mod('Enter'));
  expect(signal.aborted).toBe(false);
  // Esc typed in a field is typing, not a cancel.
  await pulsar(selectIdioma(), { key: 'Escape' });
  expect(signal.aborted).toBe(false);
  expect(await pulsar(document.body, { key: 'Escape' })).toBe(true);
  expect(signal.aborted).toBe(true);
  expect(container.querySelector('.boton.cancelar')).toBeNull();
});

it('⌘P prints the diagram alone on paper, from the page or the canvas; not while Settings is open (#451)', async () => {
  mocks.exportarSvg.mockResolvedValue('<svg/>');
  expect(await pulsar(svgLienzo(), mod('p'))).toBe(true);
  await act(async () => {});
  expect(mocks.exportarSvg).toHaveBeenCalledExactlyOnceWith({ papel: true });
  expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith('<svg/>', T.app.proyectoDemo);
  const dialog = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  await act(async () => dialog.showModal());
  await pulsar(document.body, mod('p'));
  await act(async () => {});
  expect(mocks.exportarSvg).toHaveBeenCalledOnce();
  await act(async () => dialog.close());
});

it('the web File menu downloads the SVG in the theme\'s colours and the PNG on paper (#451)', async () => {
  mocks.exportarSvg.mockImplementation(async ({ papel }: { papel: boolean }) => (papel ? '<svg id="papel"/>' : '<svg id="tema"/>'));
  const png = new Blob(['png'], { type: 'image/png' });
  mocks.aPng.mockResolvedValue(png);
  await act(async () => ejecutarArchivo(T.app.exportarSvg));
  const [svg, nombreSvg] = mocks.descargar.mock.calls[0]! as [Blob, string];
  expect([await svg.text(), svg.type, nombreSvg]).toEqual(['<svg id="tema"/>', 'image/svg+xml', `${T.app.proyectoDemo}.svg`]);
  await act(async () => ejecutarArchivo(T.app.exportarPng));
  expect(mocks.aPng).toHaveBeenCalledExactlyOnceWith('<svg id="papel"/>');
  expect(mocks.descargar).toHaveBeenLastCalledWith(png, `${T.app.proyectoDemo}.png`);
  // «Print / Save as PDF» is the print dialog on the web.
  await act(async () => ejecutarArchivo(T.app.imprimirPdf));
  expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith('<svg id="papel"/>', T.app.proyectoDemo);
});

it('the web File menu downloads the process document as <project>.docx and <project>.html (#454)', async () => {
  mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
  mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  await act(async () => ejecutarArchivo(T.app.exportarDocx));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  const [docx, nombreDocx] = mocks.descargar.mock.calls[0]! as [Blob, string];
  expect([docx.type, nombreDocx]).toEqual(['application/vnd.openxmlformats-officedocument.wordprocessingml.document', `${T.app.proyectoDemo}.docx`]);
  // A zip: the local file header signature.
  expect((await docx.text()).slice(0, 2)).toBe('PK');
  // The diagram is the paper PNG of #451, never the theme's colours.
  expect(mocks.exportarSvg).toHaveBeenCalledWith({ papel: true });
  expect(mocks.aPng).toHaveBeenCalledWith('<svg id="papel"/>');
  await act(async () => ejecutarArchivo(T.app.exportarHtml));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
  const [html, nombreHtml] = mocks.descargar.mock.calls[1]! as [Blob, string];
  expect([html.type, nombreHtml]).toEqual(['text/html', `${T.app.proyectoDemo}.html`]);
  const texto = await html.text();
  expect(texto).toContain(`<h1>${T.app.proyectoDemo}</h1>`);
  expect(texto).toContain('<h3>Preparar alimento</h3>');
});

it('⌘0 fits and ⌘+/⌘− zoom once: the canvas never sees the key (#413)', async () => {
  const lienzoVe = vi.fn();
  svgLienzo().addEventListener('keydown', lienzoVe);
  expect(await pulsar(svgLienzo(), mod('0'))).toBe(true);
  expect(mocks.ajustar).toHaveBeenCalledOnce();
  await pulsar(svgLienzo(), mod('+', { shiftKey: true }));
  await pulsar(svgLienzo(), mod('-'));
  expect(mocks.zoom.mock.calls).toEqual([[1.2], [1 / 1.2]]);
  expect(lienzoVe).not.toHaveBeenCalled();
  // bpmn-js's own keys (⌘Z, ⌘A…) are left alone.
  expect(await pulsar(svgLienzo(), mod('z'))).toBe(false);
  expect(lienzoVe).toHaveBeenCalledOnce();
});

it('a held shortcut runs once and every repeat stays swallowed; zoom repeats (QA of #436, M1)', async () => {
  expect(await pulsar(document.body, mod('s'))).toBe(true);
  for (let i = 0; i < 3; i += 1) expect(await pulsar(document.body, mod('s', { repeat: true })), `repeat ${i}`).toBe(true);
  expect(session.saveProject).toHaveBeenCalledOnce();
  expect(await pulsar(document.body, mod('B', { shiftKey: true }))).toBe(true);
  expect(await pulsar(document.body, mod('B', { shiftKey: true, repeat: true }))).toBe(true);
  expect(conClase('sin-estado')).toBe(true);
  await pulsar(svgLienzo(), mod('+'));
  expect(await pulsar(svgLienzo(), mod('+', { repeat: true }))).toBe(true);
  expect(mocks.zoom).toHaveBeenCalledTimes(2);
});

it('Esc that closes an open bar dropdown does not cancel the run (QA of #436, M2)', async () => {
  mocks.worker.mockReturnValueOnce(new Promise(() => {}));
  await pulsar(document.body, mod('Enter'));
  await act(async () => {});
  const { signal } = mocks.worker.mock.calls[0]![2] as { signal: AbortSignal };
  const menu = container.querySelector<HTMLDetailsElement>('.menu-vista')!;
  menu.open = true;
  await pulsar(menu.querySelector('summary')!, { key: 'Escape' });
  expect(menu.open).toBe(false);
  expect(signal.aborted).toBe(false);
  // With the dropdown closed, Esc cancels again.
  await pulsar(document.body, { key: 'Escape' });
  expect(signal.aborted).toBe(true);
});

it('Results keeps the canvas and its keys; comparing hides it and they go back to the browser (QA of #436, S1, Lote M)', async () => {
  await click(T.app.modos.resultados);
  expect(await pulsar(document.body, mod('0'))).toBe(true);
  expect(mocks.ajustar).toHaveBeenCalledOnce();
  await compararCon('TO-BE 3 cashiers');
  expect(container.querySelector('[data-mock="comparar"]')!.textContent).toBe('AS-IS vs TO-BE 3 cashiers');
  expect((container.querySelector('.zona-modelo') as HTMLElement).style.visibility).toBe('hidden');
  expect(await pulsar(document.body, mod('0'))).toBe(false);
  expect(await pulsar(document.body, mod('+'))).toBe(false);
  expect(mocks.ajustar).toHaveBeenCalledOnce();
  expect(mocks.zoom).not.toHaveBeenCalled();
});

/** «Compare with…» in Results, picking `nombre`; waits for the runs it starts. */
async function compararCon(nombre: string): Promise<void> {
  await act(async () => container.querySelector<HTMLButtonElement>('.c5-comparar-con .c5-comparar-boton')!.click());
  const fila = [...container.querySelectorAll<HTMLButtonElement>('.c5-comparar-lista .c5-escenario-fila')].find((b) => b.querySelector('.c5-escenario-nombre')!.textContent === nombre)!;
  await act(async () => fila.click());
  // Each missing side is simulated in turn (the reparse first: 150 ms).
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); });
}

it('tooltips carry the key from the map; the browser-kept ones stay quiet on the web (#413)', async () => {
  const titulo = (texto: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === texto)!.title;
  const tecla = (id: AtajoId) => `(${etiqueta(atajoPorId(id), false)})`;
  expect(titulo(T.app.guardar)).toContain(tecla('guardar'));
  expect(titulo(T.app.guardarComo)).toContain(tecla('guardarComo'));
  expect(container.querySelector<HTMLButtonElement>('.boton.ejecutar')!.title).toContain(tecla('ejecutar'));
  for (const r of ['izquierda', 'derecha', 'diagramas', 'estado'] as const) {
    expect(toggleDe(r).title, r).toContain(tecla(r));
    expect(itemVista(r).title, r).toContain(tecla(r));
  }
  expect(titulo(T.app.nuevo)).toBe(T.app.tituloNuevo);
  expect(porEtiqueta(T.app.ajustes).title).toBe(T.app.ajustes);
});

it('F6 goes to the modes and Shift+F6 to the right panel or its toggle, the way out of the canvas (#412)', async () => {
  expect(await pulsar(svgLienzo(), { key: 'F6' })).toBe(true);
  expect(document.activeElement).toBe(container.querySelector('.modos .modo'));
  await pulsar(svgLienzo(), { key: 'Tab' });
  await pulsar(svgLienzo(), { key: 'F6', shiftKey: true });
  expect(document.activeElement).toBe(container.querySelector('.menu-vista > summary'));
});

it('double-click and Enter on a divider hide and show its side without saving a width (#406, #412)', async () => {
  const derecho = container.querySelector<HTMLElement>('.divisor[role="separator"]')!;
  await act(async () => { derecho.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(conClase('sin-panel')).toBe(true);
  // Hidden: arrows and drags do nothing.
  await pulsar(derecho, { key: 'ArrowLeft' });
  await act(async () => { derecho.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 1000, button: 0 })); });
  await act(async () => { derecho.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 900 })); });
  expect(appEl().style.getPropertyValue('--panel-ancho')).toBe('320px');
  await pulsar(derecho, { key: 'Enter' });
  expect(conClase('sin-panel')).toBe(false);
  expect(localStorage.getItem('lila.panelAncho')).toBeNull();

  // The left column is Model's palette (Lote M).
  await click(T.app.modos.modelar);
  const izquierdo = container.querySelector<HTMLElement>('.divisor-izquierdo[role="separator"]')!;
  expect(izquierdo.getAttribute('aria-label')).toBe(T.app.redimensionarIzquierda);
  await act(async () => { izquierdo.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(conClase('sin-izquierda')).toBe(true);
  // The divider stays, so it can bring the column back.
  expect(container.querySelector('.divisor-izquierdo')).not.toBeNull();
  await pulsar(izquierdo, { key: 'ArrowRight' });
  expect(appEl().style.getPropertyValue('--paleta-ancho')).toBe('236px');
  await pulsar(izquierdo, { key: 'Enter' });
  expect(conClase('sin-izquierda')).toBe(false);
  expect(localStorage.getItem('lila.paletaAncho')).toBeNull();
  expect(JSON.parse(localStorage.getItem('lila.paneles')!)['modelar']['izquierda']).toBe(true);
});

it('the detached scenario window hides the right panel; its toggle peeks without saving, docking restores (#412)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(conClase('sin-panel')).toBe(true);
    expect(toggleDe('derecha').getAttribute('aria-pressed')).toBe('false');
    await act(async () => toggleDe('derecha').click());
    expect(conClase('sin-panel')).toBe(false);
    expect(container.querySelector('aside')!.textContent).toContain(T.app.enVentanaAparte);
    expect(localStorage.getItem('lila.paneles')).toBeNull();
    await act(async () => toggleDe('derecha').click());
    expect(conClase('sin-panel')).toBe(true);
    // Model on the Properties tab: the window is not what the panel shows, so it is not hidden.
    await click(T.app.modos.modelar);
    expect(conClase('sin-panel')).toBe(true);
    await click(T.app.pestanas.propiedades);
    expect(conClase('sin-panel')).toBe(false);
    await click(T.app.pestanas.simulacion);
    expect(conClase('sin-panel')).toBe(true);

    const acoplar = [...hijo.document.querySelectorAll('button')].find((b) => b.textContent === T.app.acoplar)!;
    await act(async () => {
      acoplar.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true }));
    });
    expect(conClase('sin-panel')).toBe(false);
    expect(localStorage.getItem('lila.paneles')).toBeNull();
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('a hidden status bar comes back for an error, while its toggle keeps the saved choice (#412, QA of #429)', async () => {
  await act(async () => toggleDe('estado').click());
  expect(conClase('sin-estado')).toBe(true);
  const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(conClase('sin-estado')).toBe(false);
    expect(container.querySelector('footer.estado [role="alert"]')!.textContent).toBe(T.app.ventanaBloqueada);
    // The toggle shows the preference (hidden), and says why the bar is there anyway.
    expect(toggleDe('estado').getAttribute('aria-pressed')).toBe('false');
    expect(toggleDe('estado').title).toBe(`${T.app.tituloEstadoForzado} (${etiqueta(atajoPorId('estado'), false)})`);
    // Pressing it is not dead: it records «shown»…
    await act(async () => toggleDe('estado').click());
    expect(toggleDe('estado').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem('lila.paneles')!)['simular']['estado']).toBe(true);
    // …and «hidden» again, which applies as soon as the error goes.
    await act(async () => toggleDe('estado').click());
    expect(JSON.parse(localStorage.getItem('lila.paneles')!)['simular']['estado']).toBe(false);
    expect(conClase('sin-estado')).toBe(false);
  } finally {
    abrir.mockRestore();
  }
});

it('import warnings do not pin the status bar: they are not errors (QA of #429)', async () => {
  await act(async () => toggleDe('estado').click());
  await act(async () => { mocks.publicarEstado({ zoom: 1, elementos: 3, avisos: 2, perdidas: [], refsRotas: [], error: null }); });
  expect(container.querySelector('footer.estado')!.textContent).toContain(T.app.avisosAlImportar(2));
  expect(conClase('sin-estado')).toBe(true);
  expect(toggleDe('estado').title).toBe(`${T.app.tituloRegiones.estado} (${etiqueta(atajoPorId('estado'), false)})`);
});

it('Escape in the View menu closes it and gives the focus back to its button (QA of #429)', async () => {
  const menu = container.querySelector<HTMLDetailsElement>('.menu-vista')!;
  expect(menu.querySelector('[role="menu"], [role="menuitemcheckbox"]')).toBeNull();
  menu.open = true;
  await act(async () => { itemVista('diagramas').focus(); });
  await pulsar(itemVista('diagramas'), { key: 'Escape' });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector('summary'));
});

it('the View menu closes on a click outside and the File and View menus close each other (QA of #433)', async () => {
  const vista = container.querySelector<HTMLDetailsElement>('.menu-vista')!;
  const archivo = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const abrir = async (menu: HTMLDetailsElement) => {
    await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  await abrir(vista);
  expect(vista.open).toBe(true);
  await act(async () => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(vista.open).toBe(false);

  await abrir(vista);
  expect(vista.open).toBe(true);
  await abrir(archivo);
  expect(archivo.open).toBe(true);
  expect(vista.open).toBe(false);
  await abrir(vista);
  expect(vista.open).toBe(true);
  expect(archivo.open).toBe(false);
  // The late «closed» toggle of the other dropdown must not disarm this one (QA of #433, S1b):
  // let every queued `toggle` task run before clicking outside.
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(vista.open).toBe(false);
  await abrir(vista);
  // A click inside the open dropdown is not «outside».
  await act(async () => { itemVista('diagramas').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(vista.open).toBe(true);
});

it('the left divider sizes the palette in Model (180–360, compact below 114) (#406)', async () => {
  const izquierdo = () => container.querySelector<HTMLElement>('.divisor-izquierdo[role="separator"]')!;
  const puntero = (tipo: string, clientX: number) => act(async () => {
    izquierdo().dispatchEvent(new MouseEvent(tipo, { bubbles: true, clientX, button: 0 }));
  });
  const ancho = (v: string) => appEl().style.getPropertyValue(v);
  // Model: the palette.
  await click(T.app.modos.modelar);
  expect(ancho('--paleta-ancho')).toBe('236px');
  await puntero('pointerdown', 200); await puntero('pointermove', 500);
  expect(ancho('--paleta-ancho')).toBe('360px');
  await puntero('pointerup', 300);
  expect(ancho('--paleta-ancho')).toBe('336px');
  expect(localStorage.getItem('lila.paletaAncho')).toBe('336');
  // Below 114 px it snaps to the compact palette; the width is kept for later.
  await puntero('pointerdown', 300); await puntero('pointermove', 0); await puntero('pointerup', 0);
  expect(container.querySelector('.paleta.compacta')).not.toBeNull();
  expect(localStorage.getItem('lila.paleta')).toBe('compacta');
  expect(localStorage.getItem('lila.paletaAncho')).toBe('336');
  expect(izquierdo().getAttribute('aria-valuenow')).toBe('48');
  // ArrowRight from compact lands on 180, not compact; ArrowLeft at 180 goes back to compact.
  await pulsar(izquierdo(), { key: 'ArrowRight' });
  expect(container.querySelector('.paleta.compacta')).toBeNull();
  expect(ancho('--paleta-ancho')).toBe('180px');
  expect(localStorage.getItem('lila.paleta')).toBe('normal');
  expect(localStorage.getItem('lila.paletaAncho')).toBe('180');
  await pulsar(izquierdo(), { key: 'ArrowLeft' });
  expect(container.querySelector('.paleta.compacta')).not.toBeNull();
  // Dragging out of compact leaves at max(180, x).
  await puntero('pointerdown', 100); await puntero('pointermove', 200);
  expect(container.querySelector('.paleta.compacta')).toBeNull();
  expect(ancho('--paleta-ancho')).toBe('180px');
  await puntero('pointermove', 350); await puntero('pointerup', 350);
  expect(ancho('--paleta-ancho')).toBe('298px');
  expect(localStorage.getItem('lila.paletaAncho')).toBe('298');
  // The palette's own button still toggles it, under the same key.
  await act(async () => { porEtiqueta(T.paleta.modoCompacto).click(); });
  expect(localStorage.getItem('lila.paleta')).toBe('compacta');
});

it('saved left widths are clamped, blank means never saved; no left divider without a left column (#406)', async () => {
  localStorage.setItem('lila.paletaAncho', '9999');
  await remontar();
  expect(appEl().style.getPropertyValue('--paleta-ancho')).toBe('360px');
  for (const modo of [T.app.modos.simular, T.app.modos.resultados]) {
    await click(modo);
    expect(container.querySelector('.divisor-izquierdo')).toBeNull();
    expect(toggleDe('izquierda').disabled).toBe(true);
    expect(toggleDe('izquierda').getAttribute('aria-pressed')).toBe('false');
    // Nothing to toggle: ⌘⇧L does nothing.
    await pulsar(svgLienzo(), mod('L', { shiftKey: true }));
    expect(conClase('sin-izquierda')).toBe(false);
  }
});

// --- Pérdida al importar y al exportar (LILA-192 #214, LILA-193 #216) ---

const ESTADO_CON_PERDIDA = {
  zoom: 1, elementos: 12, avisos: 3, error: null,
  perdidas: ['unresolved reference <Flow_inexistente>'],
  refsRotas: ['Message_1373655174960', 'DS1373655174514'],
};
const dialogoPerdida = (): HTMLDialogElement | null => container.querySelector('.confirmar-perdida');
/** «Cancelar» existe también en la barra de simulación: los botones se buscan dentro del diálogo. */
function enDialogo(dialogo: HTMLDialogElement, etiqueta: string): HTMLButtonElement {
  const boton = [...dialogo.querySelectorAll('button')].find((b) => b.textContent === etiqueta);
  expect(boton, etiqueta).toBeDefined();
  return boton!;
}

it('la pérdida al importar se ve como error con los ids, y el resto sigue siendo el contador de avisos', async () => {
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });
  const pie = container.querySelector('.estado')!;
  const alerta = [...pie.querySelectorAll('[role="alert"]')].find((s) => s.classList.contains('error'))!;
  expect(alerta).toBeDefined();
  expect(alerta.textContent).toContain(T.app.perdidaAlExportar(3, ''));
  expect(alerta.textContent).toContain('Message_1373655174960');
  expect(alerta.textContent).toContain('DS1373655174514');
  expect(alerta.textContent).toContain('Flow_inexistente');
  // De los 3 avisos del import, 1 implicaba pérdida y ya se cuenta arriba: quedan 2.
  const aviso = [...pie.querySelectorAll('[role="alert"]')].find((s) => s.classList.contains('aviso'))!;
  expect(aviso.textContent).toContain(T.app.avisosAlImportar(2));
});

it('sin pérdida, exportar descarga directamente y no abre ningún diálogo', async () => {
  await click(T.app.exportarBpmn);
  expect(dialogoPerdida()).toBeNull();
  expect(session.putProcess).toHaveBeenCalledOnce();
});

it('con pérdida, exportar pide confirmación: cancelar no descarga y aceptar sí', async () => {
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });

  await click(T.app.exportarBpmn);
  const dialogo = dialogoPerdida()!;
  expect(dialogo).not.toBeNull();
  expect(dialogo.textContent).toContain(T.app.perdidaTitulo(3));
  expect([...dialogo.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
    'unresolved reference <Flow_inexistente>', 'Message_1373655174960', 'DS1373655174514',
  ]);
  expect(session.putProcess).not.toHaveBeenCalled();

  await act(async () => { [...dialogo.querySelectorAll('button')].find((b) => b.textContent === T.app.cancelar)!.click(); });
  expect(dialogoPerdida()).toBeNull();
  expect(session.putProcess).not.toHaveBeenCalled();

  await click(T.app.exportarBpmn);
  await act(async () => { [...dialogoPerdida()!.querySelectorAll('button')].find((b) => b.textContent === T.app.perdidaConfirmar(T.app.perdidaVerbo.exportar))!.click(); });
  expect(session.putProcess).toHaveBeenCalledOnce();
  expect(dialogoPerdida()).toBeNull();
});

it('sin pérdida, guardar escribe directamente y no abre ningún diálogo', async () => {
  await click(T.app.guardar);
  expect(dialogoPerdida()).toBeNull();
  expect(session.saveProject).toHaveBeenCalledOnce();
});

// QA de #258: guardar reescribe `model.bpmn` en disco, así que no puede aceptar la pérdida por
// el usuario. Pasa por el mismo diálogo que exportar, con el verbo de la acción que espera.
it('con pérdida, guardar pide la misma confirmación: cancelar no escribe nada y aceptar guarda una vez', async () => {
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });

  await click(T.app.guardar);
  const dialogo = dialogoPerdida()!;
  expect(dialogo).not.toBeNull();
  expect([...dialogo.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
    T.app.perdidaConfirmar(T.app.perdidaVerbo.guardar), T.app.cancelar,
  ]);
  expect(session.saveProject).not.toHaveBeenCalled();

  await act(async () => { enDialogo(dialogo, T.app.cancelar).click(); });
  expect(dialogoPerdida()).toBeNull();
  expect(session.saveProject).not.toHaveBeenCalled();

  // El atajo llega al mismo sitio que el botón: `guardar()` es el único camino al disco.
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true })); });
  expect(dialogoPerdida()).not.toBeNull();
  await act(async () => { enDialogo(dialogoPerdida()!, T.app.perdidaConfirmar(T.app.perdidaVerbo.guardar)).click(); });
  expect(session.saveProject).toHaveBeenCalledOnce();
  expect(dialogoPerdida()).toBeNull();
});

// QA de #258: el cierre de Electron pide guardar por `onSaveRequested` y espera un booleano. El
// diálogo se ve —la ventana sigue abierta—, y cancelar devuelve `false`, que `closeGuard` lee
// como «no se guardó» y le hace cancelar el cierre: nada se escribe y nada se queda colgado.
it.each([
  [T.app.cancelar, 'cancelled', 0],
  [T.app.perdidaConfirmar(T.app.perdidaVerbo.guardar), 'saved', 1],
] as const)('cerrar con pérdida espera el diálogo; «%s» devuelve %s al puente', async (accion, esperado, guardados) => {
  let pedirGuardado!: () => Promise<SaveOutcome>;
  await act(async () => root.unmount());
  const conCierre = { ...session, onSaveRequested: (cb: () => Promise<SaveOutcome>) => { pedirGuardado = cb; return () => {}; } } as unknown as ProjectSessionStore;
  root = createRoot(container);
  await act(async () => root.render(<App store={conCierre} />));
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });

  let resultado: SaveOutcome | 'pendiente' = 'pendiente';
  await act(async () => { void pedirGuardado().then((r) => { resultado = r; }); });
  expect(dialogoPerdida()).not.toBeNull();
  expect(resultado).toBe('pendiente');
  expect(session.saveProject).not.toHaveBeenCalled();

  await act(async () => { enDialogo(dialogoPerdida()!, accion).click(); });
  expect(resultado).toBe(esperado);
  expect(session.saveProject).toHaveBeenCalledTimes(guardados);
});

// QA de #258 (ronda 2): Escape dispara el `cancel` nativo del `<dialog>`; si no resolviera la
// espera, el cierre de Electron se quedaría 30 s colgado antes de cancelarse. Resuelve «cancelar».
it('Escape en el diálogo de pérdida resuelve la espera con «cancelar» y no escribe nada', async () => {
  let pedirGuardado!: () => Promise<SaveOutcome>;
  await act(async () => root.unmount());
  const conCierre = { ...session, onSaveRequested: (cb: () => Promise<SaveOutcome>) => { pedirGuardado = cb; return () => {}; } } as unknown as ProjectSessionStore;
  root = createRoot(container);
  await act(async () => root.render(<App store={conCierre} />));
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });

  let resultado: SaveOutcome | 'pendiente' = 'pendiente';
  await act(async () => { void pedirGuardado().then((r) => { resultado = r; }); });
  await act(async () => { dialogoPerdida()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(resultado).toBe('cancelled');
  expect(dialogoPerdida()).toBeNull();
  expect(session.saveProject).not.toHaveBeenCalled();
});

// QA de #258 (ronda 2): el diálogo bloquea el ratón, pero no los atajos ni los aceleradores del
// menú nativo. Abrir o crear un proyecto mientras espera cambiaría el documento por debajo.
it('con el diálogo de pérdida abierto, Cmd+O y Cmd+N no tocan el proyecto', async () => {
  await act(async () => { mocks.publicarEstado(ESTADO_CON_PERDIDA); });
  await click(T.app.guardar);
  expect(dialogoPerdida()).not.toBeNull();

  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', metaKey: true })); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true })); });
  expect(session.openProject).not.toHaveBeenCalled();
  expect(dialogoPerdida()).not.toBeNull();

  // Contestado el diálogo, la puerta se abre otra vez.
  await act(async () => { enDialogo(dialogoPerdida()!, T.app.cancelar).click(); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', metaKey: true })); });
  expect(session.openProject).toHaveBeenCalledOnce();
});

// QA: con una sola referencia el texto va en singular, en el pie y en el diálogo.
it('el aviso de pérdida concuerda en singular', async () => {
  await act(async () => { mocks.publicarEstado({ zoom: 1, elementos: 4, avisos: 1, error: null, perdidas: [], refsRotas: ['Message_1'] }); });
  const pie = container.querySelector('.estado')!;
  expect(pie.textContent).toContain(T.app.perdidaAlExportar(1, 'Message_1'));
  expect(pie.textContent).toContain(T.app.avisosAlImportar(1));
  await click(T.app.exportarBpmn);
  expect(dialogoPerdida()!.querySelector('h2')!.textContent).toBe(T.app.perdidaTitulo(1));
});

it.each(['cancelled', 'failed'] as const)('close-time save distinguishes %s from a partial save', async (outcome) => {
  let requestSave!: () => Promise<SaveOutcome>;
  (session as unknown as { onSaveRequested: unknown }).onSaveRequested =
    (cb: () => Promise<SaveOutcome>) => { requestSave = cb; return () => {}; };
  await remontar();
  await act(async () => { mocks.changed(); });
  if (outcome === 'cancelled') vi.mocked(session.saveProject).mockResolvedValueOnce(null);
  else vi.mocked(session.saveProject).mockRejectedValueOnce(new Error('Disk write failed'));
  let result: SaveOutcome | undefined;
  await act(async () => { result = await requestSave(); });
  expect(result).toBe(outcome);
  expect(container.textContent).toContain(T.app.sinGuardar);
});

it('restores the saved browser project after the canvas becomes ready', async () => {
  const saved = proyecto('browser-project', 'Restored project');
  (session as unknown as { restoreSession: unknown }).restoreSession = vi.fn(() => saved);
  await remontar();
  expect(mocks.abrir).toHaveBeenCalledWith(saved.model.xml);
  expect(container.textContent).toContain('Restored project');
});

describe('attachments kept by the browser (#940)', () => {
  const sha256 = 'a'.repeat(64);
  const attachment = { file: `attachments/${sha256}.pdf`, name: 'a.pdf', mediaType: 'application/pdf', size: 1, sha256 };
  const withFile = (): ProjectDocument => ({ ...proyecto('browser-project', 'Restored project'), formatVersion: 3, catalog: [{ type: 'document', id: 'form', name: 'Form', revision: 1, attachment }] } as ProjectDocument);
  async function restore(saved: ProjectDocument) {
    const back = deferred<{ entries: string[]; objects: number }>();
    const missingKeptEntries = vi.fn(() => back.promise);
    Object.assign(session, { restoreSession: vi.fn(() => saved), missingKeptEntries });
    mocks.abrir.mockClear();
    await remontar();
    return { back, missingKeptEntries };
  }

  it('a restored project with an attached file is shown once its files are read back', async () => {
    const { back, missingKeptEntries } = await restore(withFile());
    expect(missingKeptEntries).toHaveBeenCalledWith('browser-project');
    expect(container.textContent).not.toContain('Restored project');
    await act(async () => { back.resolve({ entries: [], objects: 0 }); });
    await vi.waitFor(() => expect(container.textContent).toContain('Restored project'));
  });

  it('an edit made while it waits is not replaced', async () => {
    const { back } = await restore(withFile());
    await act(async () => mocks.changed());
    await act(async () => { back.resolve({ entries: [], objects: 0 }); });
    await vi.waitFor(() => expect(container.textContent).toContain(T.app.errorProyectoCambio));
    expect(container.textContent).not.toContain('Restored project');
  });

  it('one without attached files does not wait, nor asks', async () => {
    const { missingKeptEntries } = await restore({ ...withFile(), catalog: [{ type: 'document', id: 'form', name: 'Form', revision: 1 }] });
    expect(container.textContent).toContain('Restored project');
    expect(missingKeptEntries).not.toHaveBeenCalled();
  });

  it('a save says what a reload will not bring back, when the store has something to say', async () => {
    const recoveryNotice = vi.fn(async (): Promise<string | null> => null).mockResolvedValueOnce('Not in recovery: a.pdf');
    Object.assign(session, { recoveryNotice });
    vi.mocked(session.saveProject).mockResolvedValueOnce(null);
    await click(T.app.guardar);
    expect(recoveryNotice).not.toHaveBeenCalled();
    await click(T.app.guardar);
    await vi.waitFor(() => expect(container.textContent).toContain('Not in recovery: a.pdf'));
    await click(T.app.guardar);
    await vi.waitFor(() => expect(recoveryNotice).toHaveBeenCalledTimes(2));
    expect(container.textContent).not.toContain('Not in recovery');
  });

  it('beside what the save could not write (#948), each said once', async () => {
    await abrirDocumento(withFile());
    await esperarReparse();
    const report = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [attachment.file], attachmentsDamaged: [] };
    Object.assign(session, { recoveryNotice: vi.fn(async (): Promise<string | null> => null).mockResolvedValueOnce('Not in recovery: notes.md') });
    vi.mocked(session.saveProject).mockImplementation(async (saved, options) => { options?.onReport?.(report); return saved; });
    const alert = () => container.querySelector('[role="alert"].error')?.textContent ?? '';
    await click(T.app.guardar);
    await vi.waitFor(() => expect(alert()).toContain(`${T.app.adjuntosNoIncluidos('"a.pdf" ("Form")')} · Not in recovery: notes.md`));
    await click(T.app.guardar);
    await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledTimes(2));
    expect(alert()).toBe('');
  });
});

// Integration: the splash waits for the real shell's readiness callback, including StrictMode.
it('startup waits for the canvas and does not return after simulation', async () => {
  await act(async () => root.unmount());
  container.id = 'root'; container.setAttribute('inert', '');
  const splash = document.createElement('div'); splash.id = 'startup';
  splash.innerHTML = '<p id="startup-status"></p><a id="startup-reload" href=""></a>';
  document.body.append(splash); startStartup();
  mocks.retrasarLienzo = true;
  root = createRoot(container);
  try {
    await act(async () => root.render(<StrictMode><App store={session} /></StrictMode>));
    expect(document.getElementById('startup')).not.toBeNull();
    expect(container.hasAttribute('inert')).toBe(true);
    await act(async () => mocks.listo());
    expect(document.getElementById('startup')).toBeNull();
    expect(container.hasAttribute('inert')).toBe(false);
    await click(T.app.modos.simular); await click(T.app.ejecutar);
    expect(document.getElementById('startup')).toBeNull();
  } finally { finishStartup(); splash.remove(); container.removeAttribute('id'); }
});
it('an initial import error offers recovery on the startup screen', async () => {
  await act(async () => root.unmount());
  const splash = document.createElement('div'); splash.id = 'startup';
  splash.innerHTML = '<p id="startup-status"></p><a id="startup-reload" href=""></a>';
  document.body.append(splash); startStartup(); mocks.retrasarLienzo = true;
  root = createRoot(container);
  try {
    await act(async () => root.render(<App store={session} />));
    await act(async () => mocks.publicarEstado({ zoom: 1, elementos: 0, avisos: 0, error: 'broken XML', perdidas: [], refsRotas: [] }));
    expect(splash.dataset['state']).toBe('error');
    expect(splash.textContent).toContain('could not');
  } finally { finishStartup(); splash.remove(); }
});

// ---------- bienvenida de escritorio (artboard 08) ----------

/** Puente falso mínimo: `pendingOpenPath` decide si la bienvenida sale (`null`) o no (una ruta). */
function puenteBienvenida(pendiente: { dir: string; file: string } | null) {
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => pendiente, onOpenPath: () => () => {}, onMenu: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {},
  });
}
it('la bienvenida sale en escritorio con los recientes y abre uno al pulsarlo', async () => {
  const doc = { version: 1, id: 'p3', name: 'Click&Go', model: { id: 'Process_3', name: 'model.bpmn', xml: newModelXml(), revision: 0 }, scenarios: { 'as-is.scenario.json': {} }, scenarioRevisions: {}, runs: [] };
  puenteBienvenida(null);
  const listRecents = vi.fn().mockResolvedValue([{ dir: '/p/clickandgo.lila', name: 'Click&Go', openedAt: new Date(Date.now() - 7_200_000).toISOString() }]);
  const openRecent = vi.fn().mockResolvedValue(doc);
  Object.assign(session, { listRecents, openRecent });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  const bienvenida = container.querySelector('.bienvenida')!;
  expect(bienvenida).not.toBeNull();
  expect(bienvenida.textContent).toContain('/p/clickandgo.lila');
  expect(bienvenida.querySelector('time')!.textContent).toBe('2 hours ago');
  // #425: the heading follows the manifest and the paragraph is this version's CHANGELOG intro
  // (`__LILA_NOVEDADES__`), not a fixed text; the theme line never ends with a stray «·».
  expect(bienvenida.querySelector('.bienvenida-novedades h3')!.textContent).toBe(T.bienvenida.novedades(version));
  expect(__LILA_NOVEDADES__).not.toBe('');
  expect(bienvenida.querySelector('.bienvenida-novedades p')!.textContent).toBe(__LILA_NOVEDADES__);
  // One flex item after the swatch: text and link wrap inline together, and the «·» travels with
  // the link inside a `nowrap` span, so no line can end with it (QA of #427, M1).
  const lineaTema = bienvenida.querySelector('.bienvenida-tema')!;
  expect([...lineaTema.children].map((hijo) => hijo.tagName)).toEqual(['SPAN', 'SPAN']);
  const texto = lineaTema.children[1]!;
  expect(texto.firstChild!.textContent!.trim()).not.toMatch(/·$/);
  const enlace = texto.querySelector('.enlace-tema')!;
  expect(enlace.parentElement).toBe(texto);
  expect(enlace.textContent).toBe(`· ${T.bienvenida.cambiarApariencia}`);
  expect(enlace.querySelector('button.enlace')!.textContent).toBe(T.bienvenida.cambiarApariencia);
  await act(async () => { bienvenida.querySelector<HTMLButtonElement>('.bienvenida-recientes button')!.click(); });
  expect(openRecent).toHaveBeenCalledWith('/p/clickandgo.lila', undefined);
  expect(container.querySelector('.bienvenida')).toBeNull();
  expect(container.textContent).toContain('Click&Go');

  // Sin recientes: el hueco lo dice. La galería (#458) lista los ejemplos públicos junto a los
  // botones de arriba; pulsar uno los abre sin pasar por `openProject`/`openRecent`.
  listRecents.mockResolvedValue([]);
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.querySelector('.bienvenida')!.textContent).toContain(T.bienvenida.sinRecientes);
  expect(container.querySelectorAll('.bienvenida-ejemplos li')).toHaveLength(7);
  const nivel1 = T.bienvenida.ejemplos['bizagi-level-1'];
  await act(async () => { [...container.querySelectorAll<HTMLElement>('.bienvenida-ejemplos strong')].find((el) => el.textContent === nivel1.titulo)!.closest('button')!.click(); });
  expect(container.querySelector('.bienvenida')).toBeNull();
  expect(session.openProject).not.toHaveBeenCalled();
  expect(openRecent).toHaveBeenCalledOnce();
});
it('abrir un ejemplo deja el proyecto limpio (sin ruta) y con su nombre', async () => {
  puenteBienvenida(null);
  Object.assign(session, { listRecents: vi.fn().mockResolvedValue([]) });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  const nivel1 = T.bienvenida.ejemplos['bizagi-level-1'];
  await act(async () => { [...container.querySelectorAll<HTMLElement>('.bienvenida-ejemplos strong')].find((el) => el.textContent === nivel1.titulo)!.closest('button')!.click(); });
  expect(container.querySelector('.bienvenida')).toBeNull();
  // Clean and pathless: `dirty` reads false (no «unsaved» footer) and «Save» would ask for a
  // folder (`saveAs`), exactly like today's built-in `pedido` demo — never `session.createProject`
  // or `session.openProject`, neither of which this path touches.
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  expect(container.textContent).toContain(nivel1.titulo);
  expect(session.createProject).not.toHaveBeenCalled();
  expect(session.openProject).not.toHaveBeenCalled();
});
it('a dirty project plus a click on an example asks first, and only activates it after Discard (QA of #505, S3)', async () => {
  puenteBienvenida(null);
  Object.assign(session, { listRecents: vi.fn().mockResolvedValue([]), forget: vi.fn() });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await act(async () => mocks.changed()); // the project behind the welcome overlay is now dirty.
  const nivel1 = T.bienvenida.ejemplos['bizagi-level-1'];
  await act(async () => { [...container.querySelectorAll<HTMLElement>('.bienvenida-ejemplos strong')].find((el) => el.textContent === nivel1.titulo)!.closest('button')!.click(); });
  // Asks first: the example isn't opened yet, and the welcome overlay stays up behind the dialog.
  expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true);
  expect(container.querySelector('.bienvenida')).not.toBeNull();
  expect(session.forget).not.toHaveBeenCalled();
  await click(T.app.descartar);
  expect(container.querySelector('.bienvenida')).toBeNull();
  expect(container.textContent).toContain(nivel1.titulo);
  expect(session.forget).toHaveBeenCalledOnce();
});
it("forget() runs only after the example's activation succeeds, not before (QA N3 of #505)", async () => {
  // If `activate` fails (`modelador.abrir` returning false), the old project must stay exactly as
  // it was — including the adapter's folder, which forgetting it early would have discarded even
  // though nothing new was actually activated.
  puenteBienvenida(null);
  Object.assign(session, { listRecents: vi.fn().mockResolvedValue([]), forget: vi.fn() });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  mocks.abrir.mockResolvedValueOnce(false);
  const nivel1 = T.bienvenida.ejemplos['bizagi-level-1'];
  await act(async () => { [...container.querySelectorAll<HTMLElement>('.bienvenida-ejemplos strong')].find((el) => el.textContent === nivel1.titulo)!.closest('button')!.click(); });
  expect(session.forget).not.toHaveBeenCalled();
  // The failed activation left the welcome overlay up (`setBienvenida(false)` only runs inside a
  // successful `activate`).
  expect(container.querySelector('.bienvenida')).not.toBeNull();

  await act(async () => { [...container.querySelectorAll<HTMLElement>('.bienvenida-ejemplos strong')].find((el) => el.textContent === nivel1.titulo)!.closest('button')!.click(); });
  expect(session.forget).toHaveBeenCalledOnce();
  expect(container.querySelector('.bienvenida')).toBeNull();
});
it('la bienvenida no sale cuando el arranque trae un archivo que abrir (doble clic)', async () => {
  puenteBienvenida({ dir: '/p/suelto', file: 'ventas.bpmn' });
  Object.assign(session, { openRecent: vi.fn().mockResolvedValue(null) });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  expect(container.querySelector('.bienvenida')).toBeNull();
});

// ---------- autosave and recovery on desktop (#459) ----------

/** A desktop bridge with the two autosave methods; the rest is the minimum the shell reads. */
function puenteRecuperacion(copia: Uint8Array | null, extra: object = {}) {
  const puente = {
    pendingOpenPath: vi.fn().mockResolvedValue(null), onOpenPath: () => () => {},
    onMenu: (cb: (a: unknown) => void) => { puente.menu = cb; return () => {}; },
    readSettings: async () => ({}), writeSettings: async () => {},
    writeRecovery: vi.fn().mockResolvedValue(undefined), takeRecovery: vi.fn().mockResolvedValue(copia === null ? null : { bytes: copia }),
    menu: (_a: unknown) => {}, ...extra,
  };
  vi.stubGlobal('lila', puente);
  return puente;
}
async function montar(store: ProjectSessionStore = session) {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={store} />));
  await act(async () => {});
}
const EDITADO = () => seedModelXml().replace(/(<bpmn:task id="[^"]+" name=")[^"]*/, '$1Tarea renombrada');

it('the recovery copy of a version 1 project keeps the name given to its only process (#1175)', async () => {
  vi.useFakeTimers();
  try {
    const puente = puenteRecuperacion(null);
    await montar();
    lienzoQueRecuerda();
    await nuevoProcesoConNombre('Segundo');
    await act(async () => pestanasProceso()[0]!.click());
    await act(async () => porEtiqueta(T.procesos.renombrarProceso(T.app.proyectoDemo)).click());
    teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, 'Archivo');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
    await act(async () => pestanasProceso()[1]!.click());
    await act(async () => porEtiqueta(T.procesos.borrarProceso('Segundo')).click());
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    const copia = decodeLila(puente.writeRecovery.mock.calls.at(-1)![0] as Uint8Array);
    expect(copia.name).toBe(T.app.proyectoDemo);
    expect(processesOf(copia).map((p) => p.name)).toEqual(['Archivo']);
  } finally { vi.useRealTimers(); }
});

it('5 s after an edit the desktop sends writeRecovery a .lila with the edit; with no changes it writes nothing (#459)', async () => {
  const puente = puenteRecuperacion(null);
  // Fake timers before mounting: a timer armed at mount must be one this test can run.
  vi.useFakeTimers();
  try {
    await montar();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(puente.writeRecovery).not.toHaveBeenCalled();
    mocks.exportXml.mockResolvedValue(EDITADO());
    await act(async () => mocks.changed());
    await act(async () => { await vi.advanceTimersByTimeAsync(4900); });
    expect(puente.writeRecovery).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(puente.writeRecovery).toHaveBeenCalledOnce();
    const copia = decodeLila(puente.writeRecovery.mock.calls[0]![0] as Uint8Array);
    expect(copia.model.xml).toContain('Tarea renombrada');
  } finally { vi.useRealTimers(); }
});

it('steady editing every 3 s still writes a copy at most every 5 s (#459, a throttle, not a debounce)', async () => {
  const puente = puenteRecuperacion(null);
  vi.useFakeTimers();
  try {
    await montar();
    for (let t = 0; t < 21; t += 3) {
      mocks.exportXml.mockResolvedValue(seedModelXml().replace(/(<bpmn:task id="[^"]+" name=")[^"]*/, `$1Edit at ${t}s`));
      await act(async () => mocks.changed());
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    }
    // Edits at 0, 3, …, 18 s: writes at 5, 11 and 17 s.
    expect(puente.writeRecovery.mock.calls.length).toBeGreaterThanOrEqual(3);
  } finally { vi.useRealTimers(); }
});

it('an unreadable copy says so, shows the welcome screen and lets main delete it (#459)', async () => {
  const puente = puenteRecuperacion(new Uint8Array([1, 2, 3]));
  await montar();
  expect(container.textContent).toContain(T.app.errorCopiaRecuperacion('').trim());
  expect(container.querySelector('.bienvenida')).not.toBeNull();
  // A clean document AFTER the offer: main ignored the one sent at mount, while it was pending.
  const setDirty = session.setDirty as unknown as ReturnType<typeof vi.fn>;
  expect(setDirty).toHaveBeenLastCalledWith(false);
  expect(Math.max(...setDirty.mock.invocationCallOrder)).toBeGreaterThan(puente.takeRecovery.mock.invocationCallOrder[0]!);
});

it('takeRecovery opens the copy dirty, without the welcome screen (#459)', async () => {
  const doc = proyecto('p9', 'Recuperado') as ProjectDocument;
  const puente = puenteRecuperacion(encodeLila(doc));
  await montar();
  expect(puente.takeRecovery).toHaveBeenCalledOnce();
  expect(mocks.abrir).toHaveBeenLastCalledWith(doc.model.xml);
  expect(container.textContent).toContain('Recuperado');
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(container.querySelector('.bienvenida')).toBeNull();
});

it('#948: a restored copy tells the store which attached files its source holds; one that does not open says nothing', async () => {
  const attachments = [{ file: `attachments/${'a'.repeat(64)}.pdf`, size: 3 }];
  const copia = encodeLila(proyecto('p9', 'Recuperado') as ProjectDocument);
  for (const [bytes, veces] of [[copia, 1], [new Uint8Array([1, 2, 3]), 0]] as const) {
    const restored = vi.fn();
    Object.assign(session, { restored });
    puenteRecuperacion(bytes, { takeRecovery: vi.fn().mockResolvedValue({ bytes, attachments }) });
    await montar();
    expect(restored).toHaveBeenCalledTimes(veces);
    if (veces === 1) expect(restored).toHaveBeenCalledWith(attachments);
  }
});

it('saving a restored copy goes through «Save as», never back to a file (#459)', async () => {
  const chooseSaveFile = vi.fn().mockResolvedValue('/p/nuevo.lila');
  const writeProject = vi.fn().mockResolvedValue(undefined);
  const puente = puenteRecuperacion(encodeLila(proyecto('p9', 'Recuperado') as ProjectDocument),
    { chooseSaveFile, writeProject, setDirty: vi.fn(), onCloseRequested: () => () => {} });
  await montar(new DesktopStore(puente as never));
  await act(async () => { puente.menu('guardar'); });
  expect(chooseSaveFile).toHaveBeenCalledWith('Recuperado.lila');
  expect(writeProject).toHaveBeenCalledWith('/p/nuevo.lila', expect.objectContaining({ id: 'p9' }), expect.objectContaining({ saveAs: true }));
  expect(container.textContent).toContain(T.app.guardado);
});


// ---------- repository version 3 and the entries kept beside the document (#92) ----------

const RECEPCIONISTA = { type: 'role', id: 'role-7k2m9q4x1pzd', name: 'Receptionist', revision: 1 };
/** `doc` as a `.lila` that also holds a `notes.md` this version does not interpret. */
function conNotas(doc: ProjectDocument): Uint8Array {
  return encodeLila(doc, { entries: { 'notes.md': new TextEncoder().encode('# Notes\n') }, objects: {}, slugs: [] });
}
const avisos = (texto: string): number => (container.textContent ?? '').split(texto).length - 1;

it('a .lila with an entry Lila does not interpret warns once that browser recovery will not include it; saving keeps it (#92)', async () => {
  const conEntradas = readLila(conNotas(proyecto('p20', 'Con notas') as ProjectDocument));
  vi.mocked(session.openProject).mockResolvedValueOnce(conEntradas);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain('Con notas');
  expect(avisos(T.app.avisoEntradasSinRecuperacion('notes.md'))).toBe(1);

  // Saving to a file is `encodeProject` of what the app hands the store: notes.md goes back as it was.
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect([...decodeLilaArchive(encodeProject(guardado)).preserved.entries['notes.md']!]).toEqual([...new TextEncoder().encode('# Notes\n')]);
  // Saved: the banner is gone and nothing brings the warning back.
  expect(avisos(T.app.avisoEntradasSinRecuperacion('notes.md'))).toBe(0);

  // A file without such entries says nothing.
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(encodeLila(proyecto('p21', 'Sin notas') as ProjectDocument)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain('Sin notas');
  expect(container.textContent).not.toContain(T.app.avisoEntradasSinRecuperacion('notes.md'));
});

it('the recovery warning is in Spanish with the UI in Spanish (#92)', async () => {
  Object.defineProperty(navigator, 'language', { value: 'es-MX', configurable: true });
  try {
    await remontar();
    vi.mocked(session.openProject).mockResolvedValueOnce(readLila(conNotas(proyecto('p22', 'Con notas') as ProjectDocument)));
    await click(ES.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(ES.app.descartar);
    expect(avisos(ES.app.avisoEntradasSinRecuperacion('notes.md'))).toBe(1);
    expect(container.textContent).not.toContain(T.app.avisoEntradasSinRecuperacion('notes.md'));
  } finally {
    delete (navigator as { language?: string }).language;
  }
});

it('a version 3 project keeps its catalog, its version and its process id through a save (#92)', async () => {
  const v3 = withCatalog(proyecto('p23', 'Recepción') as ProjectDocument, [RECEPCIONISTA]);
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(encodeLila(v3)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado).toMatchObject({ formatVersion: 3, catalog: [RECEPCIONISTA], process: { id: v3.process!.id, slug: v3.process!.slug } });
  expect(guardado.processes).toBeUndefined();
  expect(lilaEntryNames(encodeLila(guardado))).toContain(`processes/${v3.process!.slug}/model.bpmn`);
});

it('version cards go through the app: a save writes every file under records/ as it was opened (#1222)', async () => {
  const card = '{"formatVersion":1,"type":"process-version","id":"constructor","process":"process-h1chk1n0a2b3","processName":"Check-in",'
    + `"name":"1.0","createdAt":"2026-12-02T09:30:00.000Z","state":"draft","files":[{"name":"model.bpmn","size":4,"sha256":"${'a'.repeat(64)}"}]}`;
  const records: Record<string, string> = { 'records/process-version/constructor.json': card, 'records/process-version/constructor/model.bpmn': '<a/>' };
  const hotel = readLila(await hotelWith(records));
  vi.mocked(session.openProject).mockResolvedValueOnce(hotel);
  await click(T.app.abrir);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.versions).toEqual(hotel.versions);
  const escritos = Object.entries(unzipSync(encodeProject(guardado))).filter(([n]) => n.startsWith('records/process-version/'));
  expect(Object.fromEntries(escritos.map(([n, b]) => [n, strFromU8(b)]))).toEqual(records);
});

it('KPI measurements go through the app: a save, a new process, a catalog change and its undo keep every file under records/ (#959)', async () => {
  const records: Record<string, string> = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{' };
  const hotel = readLila(await hotelWith(records));
  vi.mocked(session.openProject).mockResolvedValueOnce(hotel);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const escritos = async (): Promise<Record<string, string>> => {
    await click(T.app.guardar);
    const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
    expect(guardado.measurements).toEqual(hotel.measurements);
    return Object.fromEntries(Object.entries(unzipSync(encodeProject(guardado))).filter(([n]) => n.startsWith('records/')).map(([n, b]) => [n, strFromU8(b)]));
  };
  expect(await escritos()).toEqual(records);
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  expect(await escritos()).toEqual(records);
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  await (await enCatalogo((c) => c.crear('role', 'Valet'))).resultado;
  expect(await escritos()).toEqual(records);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(await escritos()).toEqual(records);
});

it('quality records and their switch go through the app: a save, a new process, a catalog change and its undo keep every file under records/ (#1291)', async () => {
  const records: Record<string, string> = { ...QUALITY_FILES, 'records/quality-audit/bad.json': '{' };
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(records)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const escritos = async (): Promise<Record<string, string>> => {
    await click(T.app.guardar);
    const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
    expect(guardado.quality).toEqual({ formatVersion: 1, enabled: true });
    expect(guardado.qualityRecords).toEqual(QUALITY_RECORDS);
    return Object.fromEntries(Object.entries(unzipSync(encodeProject(guardado))).filter(([n]) => n.startsWith('records/')).map(([n, b]) => [n, strFromU8(b)]));
  };
  expect(await escritos()).toEqual(records);
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  expect(await escritos()).toEqual(records);
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  await (await enCatalogo((c) => c.crear('role', 'Valet'))).resultado;
  expect(await escritos()).toEqual(records);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(await escritos()).toEqual(records);
});

it('a record written through the quality host is unsaved, saved, and taken back by the catalog undo (#1300)', async () => {
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  // The mocked canvas seeds the scenarios once its reparse ends: save that, so only the records can be unsaved.
  await asentarReparse();
  await click(T.app.guardar);
  const host = () => vi.mocked(useQualityHost).mock.results.at(-1)!.value as QualityHost;
  const estado = () => container.textContent!;
  const guardados = async () => { await click(T.app.guardar); return vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords!.map((r) => r.id); };
  await act(async () => { await host().change((d) => createQualityRecord(d, 'quality-finding', { name: 'New', kind: 'observation' }, { today: '2027-01-05' })); });
  expect(estado()).toContain(T.app.sinGuardar);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(estado()).not.toContain(T.app.sinGuardar);
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  await act(async () => { await host().change((d) => deleteQualityRecord(d, { type: 'quality-finding', id: 'constructor' })); });
  expect(estado()).toContain(T.app.sinGuardar);
  expect(await guardados()).not.toContain('constructor');
  expect(estado()).not.toContain(T.app.sinGuardar);
  await act(async () => { await host().change((d) => ({ document: setQualityEnabled(d, false) })); });
  expect(estado()).toContain(T.app.sinGuardar);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(estado()).not.toContain(T.app.sinGuardar);
});

it('turning quality records on in a version 1 project asks in the words of the records (#1300)', async () => {
  vi.mocked(session.openProject).mockResolvedValueOnce(proyecto('p26', 'Recepción') as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const host = vi.mocked(useQualityHost).mock.results.at(-1)!.value as QualityHost;
  let change!: Promise<unknown>;
  await act(async () => { change = host.change((d) => ({ document: setQualityEnabled(d, true) })); });
  expect(dialogoMejora()!.querySelector('h2')!.textContent).toBe(T.calidad.host.upgradeTitle);
  expect(dialogoMejora()!.textContent).toContain(T.calidad.host.upgradeText(__LILA_VERSION__));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await act(async () => { await change; });
  expect(container.textContent).toContain(T.app.sinGuardar);
  // The undo takes the switch back, not the version 3 the person accepted: still unsaved.
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(vi.mocked(useQualityHost).mock.calls.at(-1)![0].document().quality).toBeUndefined();
  expect(container.textContent).toContain(T.app.sinGuardar);
});

it('turning records on waits for the question a catalog change has up, and does not answer it (#1300)', async () => {
  await abrirDocumento(proyecto('p27', 'Recepción') as ProjectDocument);
  const host = vi.mocked(useQualityHost).mock.results.at(-1)!.value as QualityHost;
  const creado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  let interruptor!: Promise<unknown>;
  await act(async () => { interruptor = host.change((d) => ({ document: setQualityEnabled(d, true) })); });
  expect(dialogoMejora()!.querySelector('h2')!.textContent).toBe(T.catalogo.mejoraTitulo);
  await responderMejora(T.catalogo.mejoraConfirmar);
  await act(async () => { await interruptor; });
  expect(await creado.resultado).not.toBeNull();
});

it('the catalog undo of a record that was written again since is refused, says so and keeps the entry (#1300)', async () => {
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const app = () => vi.mocked(useQualityHost).mock.calls.at(-1)![0];
  const host = () => vi.mocked(useQualityHost).mock.results.at(-1)!.value as QualityHost;
  const rename = (name: string) => (d: ProjectDocument) => updateQualityRecord(d, { type: 'quality-finding', id: 'constructor' }, { name }, { today: '2027-01-05' });
  const before = app().document();
  await act(async () => { await host().change(rename('A')); });
  const after = app().document();
  // The seam: a write that leaves the entry of the one before it, as no screen does.
  await act(async () => { app().apply(rename('B')(after).document, qualityUndo(before, after)!); });
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(container.textContent).toContain(T.calidad.host.undoEdited(['B']));
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  expect(app().document().qualityRecords!.find((r) => r.id === 'constructor')!.name).toBe('B');
});

it('the desktop recovery copy carries the quality records and their switch (#1291)', async () => {
  const puente = puenteRecuperacion(hotelArchive(QUALITY_FILES));
  vi.useFakeTimers();
  try {
    await montar();
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    const copia = decodeLila(puente.writeRecovery.mock.calls.at(-1)![0] as Uint8Array);
    expect(copia.qualityRecords).toEqual(QUALITY_RECORDS);
    expect(copia.quality?.enabled).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('a process added to a version 3 project gets one id, the same in every save (#92)', async () => {
  const v3 = withCatalog(proyecto('p25', 'Recepción') as ProjectDocument, [RECEPCIONISTA]);
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(encodeLila(v3)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  await nuevoProcesoConNombre('Cobro');
  await click(T.app.guardar);
  const primero = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  await click(T.app.guardar);
  const segundo = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(primero.processes).toHaveLength(1);
  expect(primero.process?.id).toBe(v3.process!.id);
  expect(primero.processes![0]!.id).toMatch(/^process-[0-9a-z]{12}$/);
  expect(segundo.processes![0]!.id).toBe(primero.processes![0]!.id);
  expect(segundo.catalog).toEqual([RECEPCIONISTA]);
});

it('the desktop autosave of a version 3 project carries its catalog (#92)', async () => {
  const v3 = withCatalog(proyecto('p24', 'Recepción') as ProjectDocument, [RECEPCIONISTA]);
  const puente = puenteRecuperacion(encodeLila(v3));
  vi.useFakeTimers();
  try {
    await montar();
    // The restored copy opens dirty, so the next copy follows 5 s later.
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    expect(puente.writeRecovery).toHaveBeenCalled();
    const bytes = puente.writeRecovery.mock.calls.at(-1)![0] as Uint8Array;
    expect(lilaEntryNames(bytes)).toContain(`catalog/role/${RECEPCIONISTA.id}.json`);
    const copia = decodeLila(bytes);
    expect(copia.catalog).toEqual([RECEPCIONISTA]);
    expect(copia.process?.id).toBe(v3.process!.id);
  } finally { vi.useRealTimers(); }
});

// ---------- catalog pickers: version 3 confirmation and «Undo last catalog change» (#93) ----------

const dialogoMejora = () => container.querySelector<HTMLDialogElement>('dialog.confirmar-mejora');
const botonDeshacerCatalogo = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.catalogo.deshacer)!;
async function abrirDocumento(doc: ProjectDocument): Promise<void> {
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(encodeLila(doc)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  // The pickers live in the Properties panel's tabs, not behind the scenario tab this suite starts on.
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
}
/**
 * Lets the reparse of the opened model land (its 150 ms timer, then the parse and the seeding of
 * #420, which can rewrite a scenario): a save before it would be followed by an unrelated edit.
 */
async function asentarReparse(): Promise<void> {
  await act(async () => {
    await new Promise((listo) => { setTimeout(listo, 250); });
    await Promise.allSettled(mocks.reparses);
    await new Promise((listo) => { setTimeout(listo, 0); });
  });
}
/** Starts a catalog operation through the panel's catalog; the promise settles after the dialog, if any. */
async function enCatalogo(operar: (c: NonNullable<typeof mocks.catalogo>) => Promise<unknown>): Promise<{ resultado: Promise<unknown> }> {
  let resultado!: Promise<unknown>;
  await act(async () => { resultado = operar(mocks.catalogo!); });
  // Wrapped: an async function would otherwise wait for the dialog's answer before returning.
  return { resultado };
}
async function responderMejora(boton: string): Promise<void> {
  await act(async () => { [...dialogoMejora()!.querySelectorAll('button')].find((b) => b.textContent === boton)!.click(); });
}

// ---------- process ids held from creation (#788) ----------

const HOTEL_IDS = ['process-h1chk1n0a2b3', 'process-h2b1ll1ng4c5', 'process-h3chk0ut6d7e', 'process-h4arch1v8f9g'];
async function nuevoProcesoLlamado(nombre: string): Promise<void> {
  await act(async () => porEtiqueta(T.procesos.nuevo).click());
  teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, nombre);
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
}
const idEnMemoria = (nombre: string) => mocks.pestanas.find((p) => p.name === nombre)?.id;
const processIdsOf = (doc: ProjectDocument) => processesOf(doc).map((p) => p.id);
const guardadoDe = (doc: ProjectDocument, nombre: string) => [doc.process, ...(doc.processes ?? [])].find((p) => p?.name === nombre);

it('«+» in a version 3 project gives the new process its id before any save; saves and the autosave write that id; a new process of the same name gets another (#788)', async () => {
  const puente = puenteRecuperacion(null);
  await montar();
  lienzoQueRecuerda();
  await abrirDocumento(hotelRepository());
  await nuevoProcesoLlamado('Housekeeping');
  expect(mocks.pestanas.map((p) => p.name)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive', 'Housekeeping']);
  const id = idEnMemoria('Housekeeping');
  expect(id).toMatch(/^process-[0-9a-z]{12}$/);
  expect(mocks.pestanas.slice(0, 4).map((p) => p.id)).toEqual(HOTEL_IDS);

  await click(T.app.guardar);
  expect(guardadoDe(vi.mocked(session.saveProject).mock.calls.at(-1)![0], 'Housekeeping')?.id).toBe(id);
  // An edit, and the desktop autosave writes its copy before the next save.
  vi.useFakeTimers();
  try {
    await act(async () => mocks.changed());
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
  } finally { vi.useRealTimers(); }
  expect(puente.writeRecovery).toHaveBeenCalledOnce();
  expect(guardadoDe(decodeLila(puente.writeRecovery.mock.calls[0]![0] as Uint8Array), 'Housekeeping')?.id).toBe(id);
  await click(T.app.guardar);
  const segundo = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardadoDe(segundo, 'Housekeeping')?.id).toBe(id);
  expect(processIdsOf(segundo)).toEqual([...HOTEL_IDS, id]);
  expect(idEnMemoria('Housekeeping')).toBe(id);

  await borrarConfirmando('Housekeeping');
  await nuevoProcesoLlamado('Housekeeping');
  const otro = idEnMemoria('Housekeeping');
  expect(otro).toMatch(/^process-[0-9a-z]{12}$/);
  expect(otro).not.toBe(id);
  await click(T.app.guardar);
  expect(guardadoDe(vi.mocked(session.saveProject).mock.calls.at(-1)![0], 'Housekeeping')?.id).toBe(otro);
});

it('a version 2 project adds a process without id until the version 3 upgrade, which gives all three theirs before the save (#788)', async () => {
  lienzoQueRecuerda();
  await abrirDocumento(repositorio([{ slug: 'cobro', name: 'Cobro' }, { slug: 'envio', name: 'Envío' }]));
  await nuevoProcesoLlamado('Billing');
  await asentarReparse();
  expect(mocks.pestanas.map((p) => [p.name, p.id])).toEqual([['Cobro', undefined], ['Envío', undefined], ['Billing', undefined]]);
  await click(T.app.guardar);
  const v2 = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(v2.formatVersion).toBeUndefined();
  expect(processIdsOf(v2)).toEqual([undefined, undefined, undefined]);

  const creado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await creado.resultado;
  const ids = mocks.pestanas.map((p) => p.id);
  expect(ids).toHaveLength(3);
  for (const id of ids) expect(id).toMatch(/^process-[0-9a-z]{12}$/);
  expect(new Set(ids).size).toBe(3);
  await click(T.app.guardar);
  const v3 = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(v3.formatVersion).toBe(3);
  expect(processIdsOf(v3)).toEqual(ids);
});

it('a one-process project upgraded to version 3 holds its process id: two saves and a later «+» keep it (#788)', async () => {
  lienzoQueRecuerda();
  await abrirDocumento(proyecto('p788', 'Front office') as ProjectDocument);
  const creado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await creado.resultado;
  await click(T.app.guardar);
  const id = vi.mocked(session.saveProject).mock.calls.at(-1)![0].process?.id;
  expect(id).toMatch(/^process-[0-9a-z]{12}$/);
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].process?.id).toBe(id);
  await nuevoProcesoLlamado('Billing');
  expect(idEnMemoria('Billing')).toMatch(/^process-[0-9a-z]{12}$/);
  expect(mocks.pestanas.map((p) => p.id)).toEqual([id, idEnMemoria('Billing')]);
  await click(T.app.guardar);
  expect(processIdsOf(vi.mocked(session.saveProject).mock.calls.at(-1)![0])).toEqual([id, idEnMemoria('Billing')]);
});

it('on a version 2 project the first catalog create asks once; Cancel changes nothing, Confirm makes it version 3 and unsaved (#93)', async () => {
  await abrirDocumento(proyecto('p30', 'Front office') as ProjectDocument);
  await nuevoProcesoConNombre('Billing');
  await asentarReparse();
  await click(T.app.guardar);
  expect(container.textContent).toContain(T.app.guardado);
  expect(mocks.catalogo?.conCatalogo).toBe(false);
  expect(botonDeshacerCatalogo().disabled).toBe(true);

  const cancelado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  expect(dialogoMejora()?.open).toBe(true);
  expect(dialogoMejora()!.textContent).toContain(T.catalogo.mejoraTexto(version));
  await responderMejora(T.app.cancelar);
  expect(await cancelado.resultado).toBeNull();
  expect(dialogoMejora()).toBeNull();
  expect(mocks.catalogo?.objetos).toEqual([]);
  expect(container.textContent).toContain(T.app.guardado);
  expect(botonDeshacerCatalogo().disabled).toBe(true);

  const confirmado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  await responderMejora(T.catalogo.mejoraConfirmar);
  const recepcionista = await confirmado.resultado as { id: string; name: string };
  expect(recepcionista).toMatchObject({ type: 'role', name: 'Receptionist', revision: 1 });
  expect(mocks.catalogo?.objetos).toEqual([recepcionista]);
  expect(mocks.catalogo?.conCatalogo).toBe(true);
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(botonDeshacerCatalogo().disabled).toBe(false);

  // Version 3 in memory from now on: a second create does not ask.
  const segundo = await enCatalogo((c) => c.crear('role', 'Temp'));
  expect(dialogoMejora()).toBeNull();
  expect(await segundo.resultado).toMatchObject({ name: 'Temp' });

  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.formatVersion).toBe(3);
  expect(guardado.catalog?.map((o) => o.name)).toEqual(['Receptionist', 'Temp']);
  expect(guardado.process?.id).toMatch(/^process-[0-9a-z]{12}$/);
  expect(guardado.processes?.[0]?.id).toMatch(/^process-[0-9a-z]{12}$/);
  expect(container.textContent).toContain(T.app.guardado);
});

it('«Undo last catalog change» from the File menu removes the object, keeps version 3 and disables itself; ⌘K lists it only while there is one (#93)', async () => {
  await abrirDocumento(proyecto('p31', 'Front office') as ProjectDocument);
  const creado = await enCatalogo((c) => c.crear('role', 'Temp'));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await creado.resultado;
  expect(mocks.catalogo?.objetos.map((o) => o.name)).toEqual(['Temp']);

  await abrirConTeclado();
  await escribir(T.catalogo.deshacer);
  expect(opciones()).toEqual([T.catalogo.deshacer]);
  await teclaPaleta('Escape');

  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(mocks.catalogo?.objetos).toEqual([]);
  expect(mocks.catalogo?.conCatalogo).toBe(true);
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  await abrirConTeclado();
  await escribir(T.catalogo.deshacer);
  expect(opciones()).toEqual([]);
  await teclaPaleta('Escape');

  // Still version 3 and unsaved: the upgrade is never undone, and the file on disk is version 1.
  expect(container.textContent).toContain(T.app.sinGuardar);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado).toMatchObject({ formatVersion: 3, catalog: [] });

  // The undo from ⌘K does the same; opening another project drops what there was to undo.
  const otro = await enCatalogo((c) => c.crear('system', 'CRM'));
  await otro.resultado;
  await abrirConTeclado();
  await escribir(T.catalogo.deshacer);
  await teclaPaleta('Enter');
  expect(mocks.catalogo?.objetos).toEqual([]);
  const tercero = await enCatalogo((c) => c.crear('system', 'CRM'));
  await tercero.resultado;
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  await abrirDocumento(proyecto('p32', 'Another') as ProjectDocument);
  expect(botonDeshacerCatalogo().disabled).toBe(true);
});

it('a version 3 project never asks; adopting an id keeps it as the object id; a discarded upgrade asks again on reopening (#93)', async () => {
  const v3 = withCatalog(proyecto('p33', 'Recepción') as ProjectDocument, [RECEPCIONISTA]);
  await abrirDocumento(v3);
  expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA]);
  const adoptado = await enCatalogo((c) => c.adoptar('role', 'cajero'));
  expect(dialogoMejora()).toBeNull();
  expect(await adoptado.resultado).toEqual({ type: 'role', id: 'cajero', name: 'cajero', revision: 1 });
  expect(container.textContent).toContain(T.app.sinGuardar);

  // A version 1 project, upgraded and then discarded without saving, is version 1 on disk: it asks again.
  const v1 = proyecto('p34', 'Front office') as ProjectDocument;
  await abrirDocumento(v1);
  const primero = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await primero.resultado;
  await abrirDocumento(v1);
  expect(mocks.catalogo?.objetos).toEqual([]);
  const otraVez = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  expect(dialogoMejora()?.open).toBe(true);
  await responderMejora(T.app.cancelar);
  expect(await otraVez.resultado).toBeNull();
});

it('a project opened while the version 3 question is up cancels it; nothing changes in either project (#93)', async () => {
  await abrirDocumento(proyecto('p35', 'Front office') as ProjectDocument);
  const pendiente = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  expect(dialogoMejora()?.open).toBe(true);
  // As the desktop native menu or a double-clicked file would: straight to the open, dialog or not.
  await abrirDocumento(proyecto('p36', 'Another') as ProjectDocument);
  expect(await pendiente.resultado).toBeNull();
  expect(dialogoMejora()).toBeNull();
  expect(container.textContent).toContain('Another');
  expect(mocks.catalogo?.objetos).toEqual([]);
  expect(mocks.catalogo?.conCatalogo).toBe(false);
});

// ---------- catalog panel: File menu, ⌘K, where used, rename and undo (#674) ----------

const panelCatalogo = () => container.querySelector<HTMLDialogElement>('dialog.catalogo:not(.ficha)');
const botonCatalogo = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.catalogo.panel.abrir)!;
const filasCatalogo = () => [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].map((b) => [b.querySelector('.nombre')!.textContent, b.querySelector('.conteo')!.textContent]);
const usosCatalogo = () => [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('section.catalogo-detalle .catalogo-uso')];
const campoCatalogo = (etiqueta: string) => panelCatalogo()!.querySelector<HTMLInputElement>(`[aria-label="${etiqueta}"]`)!;
/** Opens the panel from the File menu and waits for the usage index, built in the background. */
async function abrirCatalogo(): Promise<void> {
  await act(async () => { botonCatalogo().click(); });
  expect(panelCatalogo()?.open).toBe(true);
  await vi.waitFor(() => { expect(panelCatalogo()!.textContent).not.toContain(T.catalogo.panel.pendiente); });
}
async function elegirEnCatalogo(nombre: string): Promise<void> {
  await act(async () => { [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!.click(); });
}
async function renombrarEnCatalogo(nombre: string): Promise<void> {
  const campo = campoCatalogo(T.catalogo.panel.nombre);
  teclear(campo, nombre);
  await act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
}
async function escapeEnCatalogo(): Promise<void> {
  await act(async () => { panelCatalogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
}
/** A process with one task whose Responsible is `rol` (synthetic, `docs/EXAMPLES_POLICY.md`). */
const xmlConRol = (proceso: string, tarea: string, rol: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="Definitions_${proceso}" targetNamespace="https://lila-modeler.org/bpmn">
<bpmn:process id="${proceso}" isExecutable="false">
<bpmn:task id="${tarea}" name="${tarea}"><bpmn:extensionElements><lila:responsibility type="R" roleRef="${rol}" /></bpmn:extensionElements></bpmn:task>
</bpmn:process></bpmn:definitions>`;
/** A version 3 repository with three processes, one task each, all three with «Receptionist» as Responsible. */
function tresProcesos(): ProjectDocument {
  const proceso = (slug: string, name: string, tarea: string) => ({
    slug, name, model: { id: `Process_${slug}`, name: 'model.bpmn', xml: xmlConRol(`Process_${slug}`, tarea, RECEPCIONISTA.id), revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn' } }, scenarioRevisions: {}, runs: [],
  });
  const [uno, dos, tres] = [proceso('check-in', 'Check-in', 'Task_Welcome'), proceso('billing', 'Billing', 'Task_Charge'), proceso('check-out', 'Check-out', 'Task_Farewell')];
  return withCatalog({ version: 1, id: 'hotel', name: 'Hotel', model: uno!.model, scenarios: uno!.scenarios, scenarioRevisions: {}, runs: [],
    process: { slug: uno!.slug, name: uno!.name }, processes: [dos!, tres!] }, [RECEPCIONISTA]);
}
const xmlDe = (doc: ProjectDocument): string[] => [doc.model.xml, ...(doc.processes ?? []).map((p) => p.model.xml)];

it('the catalog panel opens from the File menu and from ⌘K; Escape closes it and returns the focus (#674)', async () => {
  await abrirDocumento(withCatalog(proyecto('p40', 'Front office') as ProjectDocument, [RECEPCIONISTA]));
  expect(panelCatalogo()).toBeNull();

  // From the File menu: the entry is hidden once the menu closes, so the focus returns to the menu button.
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  menu.open = true;
  botonCatalogo().focus();
  await act(async () => { botonCatalogo().click(); });
  expect(panelCatalogo()?.open).toBe(true);
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(campoCatalogo(T.catalogo.panel.buscar));
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(['Receptionist']);
  // ⌘K stays out of the way of an open modal.
  await abrirConTeclado();
  expect(paleta()).toBeNull();
  await escapeEnCatalogo();
  expect(panelCatalogo()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  // From ⌘K: the focus returns to where it was before the palette.
  const origen = container.querySelector<HTMLButtonElement>('.modo.activo')!;
  origen.focus();
  await abrirConTeclado();
  await escribir(T.catalogo.panel.abrir);
  expect(opciones()).toEqual([T.catalogo.panel.abrir]);
  await teclaPaleta('Enter');
  expect(paleta()).toBeNull();
  expect(panelCatalogo()?.open).toBe(true);
  await escapeEnCatalogo();
  expect(panelCatalogo()).toBeNull();
  expect(document.activeElement).toBe(origen);
});

it('«Receptionist» used in three processes shows 3 uses; each use opens its process tab and selects the task (#674)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = tresProcesos();
  await abrirRepositorio(doc);
  await asentarReparse();
  expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Check-in', 'Billing', 'Check-out']);

  await abrirCatalogo();
  expect(filasCatalogo()).toEqual([['Receptionist', T.catalogo.panel.usos(3)]]);
  await elegirEnCatalogo('Receptionist');
  const R = T.catalogo.panel.relaciones['responsibility:R'];
  expect(usosCatalogo().map((b) => b.textContent)).toEqual([
    T.catalogo.panel.usoProceso('Check-in', 'Task_Welcome', R),
    T.catalogo.panel.usoProceso('Billing', 'Task_Charge', R),
    T.catalogo.panel.usoProceso('Check-out', 'Task_Farewell', R),
  ]);

  // The third process: its tab opens, then the task is selected and centred, and the canvas focused.
  mocks.seleccionar.mockClear(); mocks.enfocar.mockClear();
  await act(async () => { usosCatalogo()[2]!.click(); });
  expect(panelCatalogo()).toBeNull();
  expect(pestanasProceso()[2]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.processes![1]!.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Farewell', { centrar: true });
  expect(mocks.enfocar).toHaveBeenCalled();

  // The second, from the third.
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  expect(usosCatalogo()).toHaveLength(3);
  await act(async () => { usosCatalogo()[1]!.click(); });
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.processes![0]!.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Charge', { centrar: true });

  // A use in the process already on the canvas selects without loading anything.
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  const cargas = mocks.abrir.mock.calls.length;
  await act(async () => { usosCatalogo()[1]!.click(); });
  expect(mocks.abrir.mock.calls.length).toBe(cargas);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Charge', { centrar: true });

  // And the first, back from the second.
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  await act(async () => { usosCatalogo()[0]!.click(); });
  expect(pestanasProceso()[0]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Welcome', { centrar: true });
});

it('a rename in the catalog panel reaches the pickers, leaves the BPMN alone, marks the document unsaved and keeps the id through save and reopen; the undo restores the name (#674)', async () => {
  lienzoQueRecuerda();
  const doc = tresProcesos();
  await abrirRepositorio(doc);
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  await click(T.app.guardar);
  expect(container.textContent).toContain(T.app.guardado);
  const antes = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(antes.catalog).toEqual([RECEPCIONISTA]);
  const cargas = mocks.abrir.mock.calls.length;

  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  await renombrarEnCatalogo('Front desk agent');
  const renombrado = { ...RECEPCIONISTA, name: 'Front desk agent', revision: 2 };
  // The panel, and the catalog the three pickers read their names from.
  expect(filasCatalogo()).toEqual([['Front desk agent', T.catalogo.panel.usos(3)]]);
  expect(mocks.catalogo?.objetos).toEqual([renombrado]);
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(vi.mocked(session.setDirty)).toHaveBeenLastCalledWith(true);

  // «Undo last catalog change», from the panel: the name is back everywhere, and the canvas was never touched.
  await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.deshacer)!.click(); });
  expect(filasCatalogo()).toEqual([['Receptionist', T.catalogo.panel.usos(3)]]);
  expect(campoCatalogo(T.catalogo.panel.nombre).value).toBe('Receptionist');
  expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA]);
  expect(container.textContent).toContain(T.app.guardado);
  expect(mocks.abrir.mock.calls.length).toBe(cargas);

  // Renamed again, undone from the File menu this time, then renamed for good.
  await renombrarEnCatalogo('Front desk agent');
  await escapeEnCatalogo();
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA]);
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  await renombrarEnCatalogo('Front desk agent');
  await escapeEnCatalogo();
  expect(mocks.abrir.mock.calls.length).toBe(cargas);

  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.catalog).toEqual([renombrado]);
  // Not one byte of BPMN changed, nor a model revision: the names are not in the models.
  expect(xmlDe(guardado)).toEqual(xmlDe(antes));
  expect([guardado.model.revision, ...guardado.processes!.map((p) => p.model.revision)]).toEqual([antes.model.revision, ...antes.processes!.map((p) => p.model.revision)]);
  expect(xmlDe(guardado).every((xml) => xml.includes(`roleRef="${RECEPCIONISTA.id}"`))).toBe(true);
  expect(container.textContent).toContain(T.app.guardado);

  // Reopened from the `.lila` it encodes to: same id, new name, still three uses.
  await abrirDocumento(guardado);
  expect(mocks.catalogo?.objetos).toEqual([renombrado]);
  await abrirCatalogo();
  expect(filasCatalogo()).toEqual([['Front desk agent', T.catalogo.panel.usos(3)]]);
});

it('creating the first object of a version 2 project from the catalog panel asks once (#674)', async () => {
  await abrirDocumento(proyecto('p41', 'Front office') as ProjectDocument);
  await nuevoProcesoConNombre('Billing');
  await asentarReparse();
  await abrirCatalogo();
  const crear = async (nombre: string): Promise<void> => {
    teclear(campoCatalogo(T.catalogo.panel.nuevoNombre), nombre);
    await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.panel.crear)!.click(); });
  };
  await crear('Receptionist');
  expect(dialogoMejora()?.open).toBe(true);
  expect(filasCatalogo()).toEqual([]);
  await responderMejora(T.catalogo.mejoraConfirmar);
  expect(dialogoMejora()).toBeNull();
  // Still open, with the new role listed and selected.
  expect(panelCatalogo()?.open).toBe(true);
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(['Receptionist']);
  expect(campoCatalogo(T.catalogo.panel.nombre).value).toBe('Receptionist');
  expect(mocks.catalogo?.conCatalogo).toBe(true);

  await crear('Night porter');
  expect(dialogoMejora()).toBeNull();
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(['Night porter', 'Receptionist']);
  expect(container.textContent).toContain(T.app.sinGuardar);
});

// ---------- RACI view: File menu, ⌘K, the live canvas and going to an element (#94) ----------

const vistaRaci = () => container.querySelector<HTMLDialogElement>('dialog.raci');
const botonRaci = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.raci.abrir)!;
async function vistaRaciLista(): Promise<void> {
  expect(vistaRaci()?.open).toBe(true);
  await vi.waitFor(() => { expect(vistaRaci()!.querySelector('table')).not.toBeNull(); });
}
const filasRaci = () => [...vistaRaci()!.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent));

it('the RACI view opens from the File menu and from ⌘K; Escape closes it and returns the focus; a loose diagram has it disabled (#94)', async () => {
  lienzoQueRecuerda();
  await abrirDocumento(hotelRepository());
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  menu.open = true;
  botonRaci().focus();
  await act(async () => { botonRaci().click(); });
  await vistaRaciLista();
  expect(menu.open).toBe(false);
  await act(async () => { vistaRaci()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(vistaRaci()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  const origen = container.querySelector<HTMLButtonElement>('.modo.activo')!;
  origen.focus();
  await abrirConTeclado();
  await escribir(T.raci.abrir);
  expect(opciones()).toEqual([T.raci.abrir]);
  await teclaPaleta('Enter');
  await vistaRaciLista();
  await act(async () => { vistaRaci()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(vistaRaci()).toBeNull();
  expect(document.activeElement).toBe(origen);

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p94', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain(T.app.diagramaSuelto);
  expect(botonRaci().disabled).toBe(true);
  await abrirConTeclado();
  await escribir(T.raci.abrir);
  expect(opciones()).toEqual([]);
});

it('the native menu opens the catalog entries and learns their state; on a loose diagram the in-window ones say a project is needed (#742)', async () => {
  lienzoQueRecuerda();
  const setMenuState = vi.fn();
  let menu: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menu = cb; return () => {}; }, setMenuState,
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  const botones = () => [T.catalogo.panel.abrir, T.raci.abrir, T.arbolProcesos.abrir, T.organigrama.abrir]
    .map((nombre) => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === nombre)!);

  await abrirDocumento(hotelRepository());
  expect(setMenuState).toHaveBeenLastCalledWith({ catalog: true, loose: false, undoCatalog: false, map: false, maps: false });
  expect(botones().map((b) => [b.disabled, b.title])).toEqual([[false, ''], [false, ''], [false, ''], [false, '']]);
  await act(async () => { menu!('raci'); });
  await vistaRaciLista();
  await act(async () => { vistaRaci()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  await act(async () => { menu!('catalogo'); });
  expect(container.querySelector<HTMLDialogElement>('dialog.catalogo')?.open).toBe(true);
  await act(async () => { container.querySelector('dialog.catalogo')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(container.querySelector('dialog.catalogo')).toBeNull();

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p742', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain(T.app.diagramaSuelto);
  expect(setMenuState).toHaveBeenLastCalledWith({ catalog: false, loose: true, undoCatalog: false, map: false, maps: false });
  expect(botones().map((b) => [b.disabled, b.title])).toEqual([
    [true, T.catalogo.necesitaProyecto], [true, T.catalogo.necesitaProyecto], [true, T.catalogo.necesitaProyecto], [true, T.catalogo.necesitaProyecto],
  ]);
  // The native entry is disabled there too; an action that still arrives opens nothing.
  await act(async () => { menu!('catalogo'); });
  expect(container.querySelector('dialog.catalogo')).toBeNull();
});

it('the RACI view reads the canvas process live, unsaved, and a click on an element opens its process and selects it (#94)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = hotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  expect(lienzo.xml()).toBe(doc.model.xml);
  // An edit on the canvas, not saved: «Greet guest» now also informs the Auditor.
  mocks.exportXml.mockImplementation(async () => doc.model.xml.replace(
    `roleRef="${RECEPTIONIST_HOTEL}" /></bpmn:extensionElements>`,
    `roleRef="${RECEPTIONIST_HOTEL}" /><lila:responsibility type="I" roleRef="${AUDITOR}" /></bpmn:extensionElements>`,
  ));
  await act(async () => { botonRaci().click(); });
  await vistaRaciLista();
  // The roles come in order of first appearance: the Auditor is now second.
  expect([...vistaRaci()!.querySelectorAll('thead th')].map((th) => (th.querySelector('.raci-rol') ?? th).textContent).slice(2)).toEqual(['Receptionist', 'Auditor', 'Shift supervisor', 'Billing clerk']);
  expect(filasRaci()[0]).toEqual(['Greet guest', '', 'R', 'I', '', '']);

  // All processes, then «Close the stay» of Check-out.
  mocks.exportXml.mockImplementation(async () => lienzo.xml());
  const todos = [...vistaRaci()!.querySelectorAll<HTMLLabelElement>('.raci-alcance label')].find((l) => l.textContent === T.raci.todos)!.querySelector('input')!;
  await act(async () => { todos.click(); });
  await vi.waitFor(() => { expect(vistaRaci()!.querySelectorAll('tbody')).toHaveLength(4); });
  mocks.seleccionar.mockClear();
  const cerrar = [...vistaRaci()!.querySelectorAll<HTMLButtonElement>('tbody th button')].find((b) => b.textContent === 'Close the stay')!;
  await act(async () => { cerrar.click(); });
  expect(vistaRaci()).toBeNull();
  expect(pestanasProceso()[2]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.processes![1]!.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Close', { centrar: true });
});

// ---------- tables view: File menu, ⌘K, native menu, activation, read-only (#824) ----------

const vistaTablas = () => container.querySelector<HTMLDialogElement>('dialog.tablas');
const botonTablas = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.tablas.abrir)!;
async function vistaTablasLista(): Promise<void> {
  expect(vistaTablas()?.open).toBe(true);
  await vi.waitFor(() => { expect(vistaTablas()!.querySelector('table')).not.toBeNull(); });
}
async function pestanaTablas(nombre: string): Promise<void> {
  await act(async () => { [...vistaTablas()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === nombre)!.click(); });
}
const encabezadoDeFila = (nombre: string) => [...vistaTablas()!.querySelectorAll<HTMLElement>('tbody th')].find((c) => c.textContent === nombre)!;

it('the tables view opens from the File menu, ⌘K and the native menu; Esc returns the focus; a loose diagram has it disabled (#824)', async () => {
  lienzoQueRecuerda();
  const setMenuState = vi.fn();
  let menuNativo: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menuNativo = cb; return () => {}; }, setMenuState,
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await abrirDocumento(hotelTables());

  // In-window File menu, after «RACI matrix…».
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const entradas = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect(entradas.indexOf(T.tablas.abrir)).toBe(entradas.indexOf(T.raci.abrir) + 1);
  menu.open = true;
  botonTablas().focus();
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  expect(menu.open).toBe(false);
  expect([...vistaTablas()!.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual(['Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor']);
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(vistaTablas()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  // ⌘K.
  await abrirConTeclado();
  await escribir(T.tablas.abrir);
  expect(opciones()).toEqual([T.tablas.abrir]);
  await teclaPaleta('Enter');
  await vistaTablasLista();
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  // The native menu's action.
  await act(async () => { menuNativo!('tablas'); });
  await vistaTablasLista();
  // Not over another modal: a second action while it is open opens nothing more.
  await act(async () => { menuNativo!('raci'); });
  expect(container.querySelector('dialog.raci')).toBeNull();
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p824', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain(T.app.diagramaSuelto);
  expect([botonTablas().disabled, botonTablas().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await act(async () => { menuNativo!('tablas'); });
  expect(vistaTablas()).toBeNull();
  await abrirConTeclado();
  await escribir(T.tablas.abrir);
  expect(opciones()).toEqual([]);
});

it('the tables view: Enter on an element opens its process and selects it; a catalog row opens the panel on it; nothing is saved (#824)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = hotelTables();
  await abrirRepositorio(doc);
  await esperarReparse();
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  const procesosGuardados = vi.mocked(session.putProcess).mock.calls.length;

  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await pestanaTablas(T.tablas.elementos);
  // The element table is read a frame after its tab opens (N1): each poll lets that pass inside `act`.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    expect(vistaTablas()!.querySelector('[aria-label="Elements"] tbody')).not.toBeNull();
  }, { timeout: 5000 });
  mocks.seleccionar.mockClear();
  const pago = encabezadoDeFila('Take payment');
  await act(async () => { pago.focus(); });
  await act(async () => { pago.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(vistaTablas()).toBeNull();
  expect(pestanasProceso()[0]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Payment', { centrar: true });

  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await pestanaTablas('Systems');
  // #809: a name is editable now, so a double-click edits it; Enter on it still opens the object.
  const encoder = encabezadoDeFila('Key card encoder');
  await act(async () => { encoder.focus(); });
  await act(async () => { encoder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(vistaTablas()).toBeNull();
  expect(container.querySelector<HTMLDialogElement>('dialog.catalogo')?.open).toBe(true);
  expect(container.querySelector('dialog.catalogo .catalogo-objeto[aria-current="true"] .nombre')!.textContent).toBe('Key card encoder');
  await act(async () => { container.querySelector('dialog.catalogo')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(vi.mocked(session.putProcess).mock.calls.length).toBe(procesosGuardados);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

it('#807/#809: the grid keys without a commit (F2, typing, Esc, arrows) write nothing: no save, no catalog undo, not dirty', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  const procesosGuardados = vi.mocked(session.putProcess).mock.calls.length;
  const deshacerAntes = botonDeshacerCatalogo()?.disabled;
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const tabla = vistaTablas()!.querySelector('table')!;
  expect(tabla.getAttribute('role')).toBe('grid');
  const nombre = encabezadoDeFila('Auditor');
  await act(async () => { nombre.focus(); });
  const tecla = async (key: string): Promise<void> => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); };
  // #809: the name is editable now: F2 opens its editor, typing goes into it, Esc drops it.
  await tecla('F2');
  expect(vistaTablas()!.querySelector('.tabla-editor')).not.toBeNull();
  await tecla('Escape');
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBeNull();
  // Revision is identity: F2 on it says why and opens nothing.
  for (const key of ['ArrowRight', 'ArrowRight', 'F2']) await tecla(key);
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBeNull();
  expect(vistaTablas()!.querySelector('.tabla-anuncio')!.textContent).toBe(T.tabla.identidad);
  await tecla('Escape');
  expect(vistaTablas()).toBeNull();
  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(vi.mocked(session.putProcess).mock.calls.length).toBe(procesosGuardados);
  expect(botonDeshacerCatalogo()?.disabled).toBe(deshacerAntes);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

// ---------- catalog cells written from the tables view (#809) ----------

/** In the open tables view: F2 on `fila`'s cell under `columna`, `texto` typed, Enter; the commit answers after a turn. */
async function editarEnTablas(fila: string, columna: string, texto: string): Promise<void> {
  const cabeceras = [...vistaTablas()!.querySelectorAll('thead th')].map((th) => th.querySelector('.tabla-orden')?.firstChild?.textContent ?? th.textContent!);
  const tr = [...vistaTablas()!.querySelectorAll<HTMLElement>('tbody tr[data-fila]')].find((r) => r.querySelector('th')?.textContent === fila)!;
  const c = tr.children[cabeceras.indexOf(columna)] as HTMLElement;
  const tecla = async (el: Element, key: string): Promise<void> => {
    await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
  };
  await act(async () => { c.focus(); });
  await tecla(c, 'F2');
  const campo = vistaTablas()!.querySelector<HTMLInputElement>('.tabla-editor')!;
  teclear(campo, texto);
  await tecla(campo, 'Enter');
}
const anuncioTablas = (): string => vistaTablas()!.querySelector('.tabla-anuncio')!.textContent!.replace(/\u00a0$/, '');
async function deshacerEnTablas(): Promise<void> {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, ctrlKey: true, bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
}

it('#809: a rename in Tables → Roles reaches the pickers and the RACI header with the same id, marks the document unsaved; ⌘Z in the tab undoes it once', async () => {
  lienzoQueRecuerda();
  const doc = hotelTables();
  await abrirRepositorio(doc);
  // The properties panel (and its pickers) is drawn in Documentation.
  await click(T.app.pestanas.documentacion);
  await esperarReparse();
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await editarEnTablas('Receptionist', 'Name', 'Front desk agent');
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBeNull();
  expect(anuncioTablas()).toBe(T.tabla.guardado('Name', 'Front desk agent'));
  expect(encabezadoDeFila('Front desk agent')).toBeDefined();
  expect(container.textContent).toContain(T.app.sinGuardar);
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(vistaTablas()).toBeNull();

  // The Properties pickers read their names from this catalog (the role of «Greet guest» is the Receptionist's id).
  expect(mocks.catalogo?.objetos.find((o) => o.id === RECEPTIONIST_HOTEL)).toMatchObject({ name: 'Front desk agent', revision: 2 });
  await act(async () => { botonRaci().click(); });
  await vistaRaciLista();
  expect([...vistaRaci()!.querySelectorAll('thead th')].map((th) => (th.querySelector('.raci-rol') ?? th).textContent)).toContain('Front desk agent');
  await act(async () => { vistaRaci()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await act(async () => { encabezadoDeFila('Front desk agent').focus(); });
  await deshacerEnTablas();
  expect(encabezadoDeFila('Receptionist')).toBeDefined();
  expect(mocks.catalogo?.objetos.find((o) => o.id === RECEPTIONIST_HOTEL)).toMatchObject({ name: 'Receptionist', revision: 1 });
  expect(anuncioTablas()).toBe(T.tabla.deshecho);
  await act(async () => { encabezadoDeFila('Receptionist').focus(); });
  await deshacerEnTablas();
  expect(anuncioTablas()).toBe(T.tabla.nadaQueDeshacer);
});

it('#809: a commit that changes nothing keeps the undo entry, from Tables and from the catalog panel (the fix in cambiarCatalogo)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await click(T.app.pestanas.documentacion);
  await esperarReparse();
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await editarEnTablas('Auditor', 'Name', 'Internal auditor');
  const renombrado = mocks.catalogo?.objetos;
  await editarEnTablas('Receptionist', 'Name', ' Receptionist ');
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBeNull();
  expect(mocks.catalogo?.objetos).toBe(renombrado);
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(botonDeshacerCatalogo().disabled).toBe(false);

  // The catalog panel: the same outer-space rename reaches the engine, changes nothing, and keeps the entry.
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  await renombrarEnCatalogo(' Receptionist ');
  await escapeEnCatalogo();
  expect(mocks.catalogo?.objetos).toBe(renombrado);
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(mocks.catalogo?.objetos.find((o) => o.id === AUDITOR)?.name).toBe('Auditor');
});

// ---------- catalog import from the tables view: one change, one undo (#825) ----------

/** Picks `bytes` as `nombre` in the import dialog and waits for its preview. */
async function importarEnTablas(nombre: string, bytes: Uint8Array): Promise<HTMLDialogElement> {
  await act(async () => { [...vistaTablas()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === T.tablas.importar)!.click(); });
  const importar = container.querySelector<HTMLDialogElement>('dialog.importar-catalogo')!;
  const entrada = importar.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(entrada, 'files', { value: [new File([bytes.slice()], nombre)], configurable: true });
  await act(async () => { entrada.dispatchEvent(new Event('change', { bubbles: true })); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    expect(importar.querySelector('p[role="status"] strong')).not.toBeNull();
  }, { timeout: 5000 });
  return importar;
}

it('a catalog import from the tables view is one catalog change: File → Undo catalog change reverts all of it; on a version 2 project it asks the upgrade first (#825)', async () => {
  const doc = hotelTables();
  await abrirDocumento(doc);
  const guardar = async (): Promise<ProjectDocument> => { await click(T.app.guardar); return vi.mocked(session.saveProject).mock.calls.at(-1)![0]; };
  const antes = (await guardar()).catalog;
  expect(botonDeshacerCatalogo().disabled).toBe(true);

  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const tabla = catalogTable(doc, 'role');
  const rows = tabla.rows.map((r) => (r[0] === AUDITOR ? r.map((c, i) => (tabla.columns[i] === 'unitRef' ? 'unit-h4fn2c3e7a9z' : c)) : r));
  const unidad = catalogTable(doc, 'unit');
  const importar = await importarEnTablas('edited.xlsx', catalogTableWorkbook([
    { type: 'role', columns: tabla.columns, rows },
    { type: 'unit', columns: unidad.columns, rows: [...unidad.rows, unidad.columns.map((c) => (c === 'name' ? 'Housekeeping' : null))] },
  ]).bytes);
  expect(importar.textContent).toContain('1 to update, 1 to create');
  await act(async () => { [...importar.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.aplicar)!.click(); });
  await vi.waitFor(() => { expect(importar.textContent).toContain('1 object updated, 1 created.'); });
  await act(async () => { [...importar.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.cerrar)!.click(); });
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  // Unsaved, through the normal dirty path; nothing written until Save.
  expect(container.textContent).toContain(T.app.sinGuardar);
  const importado = (await guardar()).catalog!;
  expect(importado.find((o) => o.id === AUDITOR)).toMatchObject({ unitRef: 'unit-h4fn2c3e7a9z', revision: 2 });
  expect(importado.filter((o) => o.name === 'Housekeeping')).toHaveLength(1);

  // One undo takes both back.
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  expect((await guardar()).catalog).toEqual(antes);

  // A project without a catalog: Apply asks the version 3 question; Cancel applies nothing.
  await abrirDocumento(proyecto('p825', 'Front office') as ProjectDocument);
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const roles = catalogTable(doc, 'role');
  const v2 = await importarEnTablas('roles.xlsx', catalogTableWorkbook([{ type: 'role', columns: roles.columns, rows: [roles.columns.map((c) => (c === 'name' ? 'Receptionist' : null))] }]).bytes);
  expect(v2.textContent).toContain(T.catalogo.mejoraTexto(version));
  await act(async () => { [...v2.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.aplicar)!.click(); });
  expect(dialogoMejora()?.open).toBe(true);
  await responderMejora(T.app.cancelar);
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  await act(async () => { [...v2.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.aplicar)!.click(); });
  await responderMejora(T.catalogo.mejoraConfirmar);
  await vi.waitFor(() => { expect(v2.textContent).toContain('1 object created.'); });
  expect(botonDeshacerCatalogo().disabled).toBe(false);
  const guardado = await guardar();
  expect(guardado.formatVersion).toBe(3);
  expect(guardado.catalog!.map((o) => o.name)).toEqual(['Receptionist']);
});

it('a new pool link imported from the tables view is checked against the processes and applied (#881)', async () => {
  const doc = hotelTables();
  await abrirDocumento(doc);
  const proceso = processesOf(doc)[0]!.id!;
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const roles = catalogTable(doc, 'role');
  const enlaces = JSON.stringify([{ process: proceso, pool: 'cashier' }]);
  const importar = await importarEnTablas('roles.xlsx', catalogTableWorkbook([{ type: 'role', columns: roles.columns,
    rows: roles.rows.map((r) => (r[0] === AUDITOR ? r.map((c, i) => (roles.columns[i] === 'poolLinks' ? enlaces : c)) : r)) }]).bytes);
  await act(async () => { [...importar.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.aplicar)!.click(); });
  await vi.waitFor(() => { expect(importar.textContent).toContain('1 object updated.'); });
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0] as ProjectDocument;
  expect(guardado.catalog!.find((o) => o.id === AUDITOR)!.poolLinks).toEqual([{ process: proceso, pool: 'cashier' }]);
});

it('a catalog import whose catalog changed under the preview is refused by the app: nothing applied, «import it again» (#825)', async () => {
  const doc = hotelTables();
  await abrirDocumento(doc);
  const guardar = async (): Promise<ProjectDocument> => { await click(T.app.guardar); return vi.mocked(session.saveProject).mock.calls.at(-1)![0]; };
  const antes = (await guardar()).catalog;
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const unidad = catalogTable(doc, 'unit');
  const importar = await importarEnTablas('units.xlsx', catalogTableWorkbook([
    { type: 'unit', columns: unidad.columns, rows: [...unidad.rows, unidad.columns.map((c) => (c === 'name' ? 'Housekeeping' : null))] },
  ]).bytes);
  expect(importar.textContent).toContain('1 to create');
  // The catalog changes underneath, through the same handle the pickers use.
  const creado = await enCatalogo((c) => c.crear('role', 'Night porter'));
  await creado.resultado;
  await act(async () => { [...importar.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.aplicar)!.click(); });
  await vi.waitFor(() => { expect(importar.querySelector('[role="alert"]')?.textContent).toBe(T.tablas.importacion.caducado); });
  await act(async () => { [...importar.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importacion.cancelar)!.click(); });
  await act(async () => { vistaTablas()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  const catalogo = (await guardar()).catalog!;
  expect(catalogo.filter((o) => o.name === 'Housekeeping')).toEqual([]);
  expect(catalogo.filter((o) => o.name === 'Night porter')).toHaveLength(1);
  expect(catalogo).toHaveLength(doc.catalog!.length + 1);
  // The one undo entry is the panel's create, not an import.
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect((await guardar()).catalog).toEqual(antes);
});

// ---------- textual view: File menu, ⌘K, native menu, from Tables, read-only (#826) ----------

const vistaTexto = () => container.querySelector<HTMLDialogElement>('dialog.texto');
const botonTexto = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.texto.abrir)!;
async function vistaTextoLista(): Promise<void> {
  expect(vistaTexto()?.open).toBe(true);
  await act(async () => { await vi.waitFor(() => { expect(vistaTexto()!.querySelectorAll('article').length).toBeGreaterThan(0); }); });
}
const escTexto = async () => { await act(async () => { vistaTexto()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); }); };

it('the textual view opens from the File menu after «Tables…», ⌘K and the native menu; Esc returns the focus; a loose diagram has it disabled (#826)', async () => {
  lienzoQueRecuerda();
  let menuNativo: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menuNativo = cb; return () => {}; }, setMenuState: vi.fn(),
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await abrirDocumento(hotelTables());

  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const entradas = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect(entradas.indexOf(T.texto.abrir)).toBe(entradas.indexOf(T.tablas.abrir) + 1);
  menu.open = true;
  botonTexto().focus();
  await act(async () => { botonTexto().click(); });
  await vistaTextoLista();
  expect(menu.open).toBe(false);
  expect(vistaTexto()!.querySelector('h2')!.textContent).toBe('Check-in');
  expect([...vistaTexto()!.querySelectorAll('article h3')].map((h) => h.textContent))
    .toEqual(['Guest arrives', 'Greet guest', 'Verify booking', 'Take payment', 'Bill the stay', 'Guest checked in']);
  await escTexto();
  expect(vistaTexto()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.texto.abrir);
  expect(opciones()).toEqual([T.texto.abrir]);
  await teclaPaleta('Enter');
  await vistaTextoLista();
  await escTexto();

  await act(async () => { menuNativo!('texto'); });
  await vistaTextoLista();
  // Not over another modal.
  await act(async () => { menuNativo!('tablas'); });
  expect(vistaTablas()).toBeNull();
  await escTexto();

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p826', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain(T.app.diagramaSuelto);
  expect([botonTexto().disabled, botonTexto().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await act(async () => { menuNativo!('texto'); });
  expect(vistaTexto()).toBeNull();
  await abrirConTeclado();
  await escribir(T.texto.abrir);
  expect(opciones()).toEqual([]);
});

it('the textual view from the Tables view; a heading selects its element on the canvas; nothing is saved (#826)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = hotelTables();
  await abrirRepositorio(doc);
  await esperarReparse();
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  const procesosGuardados = vi.mocked(session.putProcess).mock.calls.length;

  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await pestanaTablas(T.tablas.elementos);
  // The element table is read a frame after its tab opens (#824): each poll lets that pass inside `act`.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    expect(vistaTablas()!.querySelector('[aria-label="Elements"] tbody')).not.toBeNull();
  }, { timeout: 5000 });
  await act(async () => { [...vistaTablas()!.querySelectorAll<HTMLButtonElement>('.tabla-datos-barra button')].find((b) => b.textContent === T.texto.abrir)!.click(); });
  expect(vistaTablas()).toBeNull();
  await vistaTextoLista();

  // Details, a call and back: still nothing written.
  await act(async () => { vistaTexto()!.querySelector<HTMLInputElement>('header input[type="checkbox"]')!.click(); });
  const bloque = (nombre: string) => [...vistaTexto()!.querySelectorAll<HTMLElement>('article')].find((a) => a.querySelector('h3')!.textContent === nombre)!;
  await act(async () => { [...bloque('Bill the stay').querySelectorAll<HTMLButtonElement>('li button')].find((b) => b.textContent === 'Billing')!.click(); });
  await act(async () => { await vi.waitFor(() => { expect(vistaTexto()!.querySelector('h2')!.textContent).toBe('Billing'); }); });
  await act(async () => { [...vistaTexto()!.querySelectorAll<HTMLButtonElement>('header button')].find((b) => b.textContent === T.texto.volver('Check-in'))!.click(); });
  expect(document.activeElement).toBe(bloque('Bill the stay'));

  mocks.seleccionar.mockClear();
  await act(async () => { bloque('Take payment').querySelector<HTMLButtonElement>('h3 button')!.click(); });
  expect(vistaTexto()).toBeNull();
  expect(pestanasProceso()[0]!.getAttribute('aria-current')).toBe('true');
  expect(lienzo.xml()).toBe(doc.model.xml);
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Payment', { centrar: true });

  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(vi.mocked(session.putProcess).mock.calls.length).toBe(procesosGuardados);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

// ---------- process documents with catalog names; the role report (#737) ----------

/** Exports the process document of the canvas as HTML and returns its text and file name. */
async function documentoHtml(): Promise<{ texto: string; nombre: string }> {
  mocks.descargar.mockClear();
  await act(async () => { ejecutarArchivo(T.app.exportarHtml); });
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  const [html, nombre] = mocks.descargar.mock.calls[0]! as [Blob, string];
  return { texto: await html.text(), nombre };
}
/** The responsibilities lines of a process document, each as `<element heading> → <line>`. */
function lineasRaci(html: string): string[] {
  const etiqueta = 'Responsibilities (RACI):';
  let elemento = '';
  return [...new DOMParser().parseFromString(html, 'text/html').body.querySelectorAll('h3, p')].flatMap((e) => {
    if (e.tagName === 'H3') { elemento = e.textContent!; return []; }
    return e.querySelector('strong')?.textContent === etiqueta ? [`${elemento} → ${e.textContent!.slice(etiqueta.length).trim()}`] : [];
  });
}

it('a version 3 document names the roles from the catalog, unsaved renames included, and marks an id not in it; a version 2 one keeps its ids (#737)', async () => {
  lienzoQueRecuerda();
  mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
  mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  await abrirRepositorio(hotelRepository());
  await asentarReparse();
  const { texto, nombre } = await documentoHtml();
  expect(nombre).toBe('Check-in.html');
  expect(lineasRaci(texto)).toHaveLength(3);
  expect(lineasRaci(texto)).toContain('Verify booking → R: Receptionist, A: Shift supervisor');
  for (const linea of lineasRaci(texto)) expect(linea).not.toContain('role-');
  expect(texto).not.toContain('not in catalog');

  // Renamed in the catalog panel, not saved: the next document has the new name.
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  await renombrarEnCatalogo('Front desk agent');
  await escapeEnCatalogo();
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(lineasRaci((await documentoHtml()).texto)).toContain('Verify booking → R: Front desk agent, A: Shift supervisor');

  await act(async () => pestanasProceso()[1]!.click());
  await asentarReparse();
  const billing = await documentoHtml();
  expect(billing.nombre).toBe('Billing.html');
  expect(lineasRaci(billing.texto)).toContain(`Issue invoice → R: Billing clerk, C: ${LEGACY_ROLE} (not in catalog)`);

  // Version 2: the ids as typed, no mark.
  const { formatVersion: _v, catalog: _c, ...v2 } = hotelRepository();
  await abrirRepositorio(v2 as ProjectDocument);
  await asentarReparse();
  const tipado = await documentoHtml();
  expect(lineasRaci(tipado.texto)).toContain(`Verify booking → R: ${RECEPTIONIST_HOTEL}, A: ${SHIFT_SUPERVISOR}`);
  expect(tipado.texto).not.toContain('not in catalog');
});

it('the RACI view\'s role report downloads «<role>.html» and «.docx», named after the role and cleaned for a file name (#737)', async () => {
  lienzoQueRecuerda();
  const raro = 'Night/desk: <lead> "A"';
  await abrirRepositorio(hotelRepository(HOTEL_CATALOG.map((o) => (o.id === RECEPTIONIST_HOTEL ? { ...o, name: raro } : o))));
  await asentarReparse();
  await act(async () => { botonRaci().click(); });
  await vistaRaciLista();
  mocks.descargar.mockClear();
  const informe = async (columna: number, formato: string): Promise<[Blob, string]> => {
    const menu = vistaRaci()!.querySelectorAll('thead th')[columna]!.querySelector<HTMLDetailsElement>('details.raci-informe')!;
    await act(async () => { menu.querySelector('summary')!.click(); });
    await act(async () => { [...menu.querySelectorAll('button')].find((b) => b.textContent === formato)!.click(); });
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalled());
    const llamada = mocks.descargar.mock.calls.at(-1)! as [Blob, string];
    mocks.descargar.mockClear();
    return llamada;
  };
  const [html, nombreHtml] = await informe(2, 'HTML');
  expect(nombreHtml).toBe('Night-desk- -lead- -A-.html');
  expect(html.type).toBe('text/html');
  const texto = await html.text();
  expect(texto).toContain('<h1>Night/desk: &lt;lead&gt; &quot;A&quot;</h1>');
  for (const fila of ['Greet guest', 'Verify booking', 'Close the stay']) expect(texto).toContain(`<td>${fila}</td>`);
  const [docx, nombreDocx] = await informe(5, 'Word');
  expect(nombreDocx).toBe('Auditor.docx');
  expect(docx.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  // Nothing was written to the project.
  expect(session.saveProject).not.toHaveBeenCalled();
});

// ---------- catalog panel: safe delete and adopt with rewrite across processes (#675) ----------

const AGENTE = { type: 'role', id: 'role-3f8h2n6v0bqk', name: 'Front desk agent', revision: 1 };
type CambiosDeReferencias = ReadonlyMap<string, readonly { relation: string; id: string }[]>;
/**
 * A canvas that remembers what was opened and plays `Modelador.referencias` on it: the references
 * of each listed task are rewritten in the XML it exports, and nothing is loaded again. The real
 * one, over bpmn-js, is `Modeler.abrir.test.tsx`.
 */
function lienzoConReferencias(): { xml: () => string } {
  const lienzo = lienzoQueRecuerda();
  let reescrito: string | null = null;
  const abrir = mocks.abrir.getMockImplementation()!;
  mocks.abrir.mockImplementation(async (xml: string) => { reescrito = null; return abrir(xml); });
  const actual = (): string => reescrito ?? lienzo.xml();
  mocks.exportXml.mockImplementation(async () => actual());
  mocks.referencias.mockImplementation((cambios: CambiosDeReferencias) => {
    for (const [elemento, referencias] of cambios) {
      const cuerpo = referencias.map((r) => (r.relation.startsWith('responsibility:')
        ? `<lila:responsibility type="${r.relation.slice('responsibility:'.length)}" roleRef="${r.id}" />`
        : `<lila:${r.relation} ref="${r.id}" />`)).join('');
      // The task may have no extension elements left (the engine drops them when it removes the last one).
      const tarea = new RegExp(`<bpmn:task id="${elemento}"([^>]*?)(?:/>|>(?:\\s*<bpmn:extensionElements>.*?</bpmn:extensionElements>)?(.*?)</bpmn:task>)`, 's');
      reescrito = actual().replace(tarea, (_todo: string, atributos: string, resto = '') =>
        `<bpmn:task id="${elemento}"${atributos.trimEnd()}>${cuerpo === '' ? '' : `<bpmn:extensionElements>${cuerpo}</bpmn:extensionElements>`}${resto}</bpmn:task>`);
      if (!reescrito.includes('xmlns:lila=')) reescrito = reescrito.replace('<bpmn:definitions ', '<bpmn:definitions xmlns:lila="https://lila-modeler.org/schema/bpmn/1" ');
    }
    return cambios.size;
  });
  return { xml: actual };
}
const rechazoCatalogo = () => panelCatalogo()!.querySelector<HTMLElement>('.catalogo-en-uso');
const botonEnCatalogo = (texto: string) => [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === texto)!;
/** Presses a button of the panel and lets the operation, which reads every process, land. */
async function pulsarEnCatalogo(boton: HTMLElement): Promise<void> {
  await act(async () => { boton.click(); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
}
async function borrarEnCatalogo(nombre: string): Promise<void> {
  await elegirEnCatalogo(nombre);
  await pulsarEnCatalogo(campoCatalogo(T.catalogo.panel.borrarDe(nombre)));
}
const revisionesDe = (doc: ProjectDocument): number[] => [doc.model.revision, ...(doc.processes ?? []).map((p) => p.model.revision)];
async function guardarYLeer(): Promise<ProjectDocument> {
  await click(T.app.guardar);
  expect(container.textContent).toContain(T.app.guardado);
  return vi.mocked(session.saveProject).mock.calls.at(-1)![0];
}

it('deleting «Receptionist», used in three processes, is refused with its three uses; «replace with» rewrites them in all three and the undo restores them, without ever reloading the canvas (#675)', async () => {
  lienzoConReferencias();
  const doc = tresProcesos();
  await abrirRepositorio({ ...doc, catalog: [RECEPCIONISTA, AGENTE] });
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  const antes = await guardarYLeer();
  const cargas = mocks.abrir.mock.calls.length;

  await abrirCatalogo();
  await borrarEnCatalogo('Receptionist');
  // Refused: the object is still there, nothing to undo, the three uses listed.
  const R = T.catalogo.panel.relaciones['responsibility:R'];
  expect(rechazoCatalogo()!.querySelector('[role="alert"]')!.textContent).toBe(T.catalogo.panel.enUso('Receptionist', 3));
  expect([...rechazoCatalogo()!.querySelectorAll('.catalogo-uso')].map((b) => b.textContent)).toEqual([
    T.catalogo.panel.usoProceso('Check-in', 'Task_Welcome', R), T.catalogo.panel.usoProceso('Billing', 'Task_Charge', R), T.catalogo.panel.usoProceso('Check-out', 'Task_Farewell', R),
  ]);
  expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA, AGENTE]);
  expect(container.textContent).toContain(T.app.guardado);
  expect(mocks.referencias).not.toHaveBeenCalled();

  // «Replace with» Front desk agent.
  const selector = campoCatalogo(T.catalogo.panel.reemplazarPor);
  teclear(selector, 'front');
  await act(async () => { selector.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.reemplazarYBorrar));
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([['Front desk agent', T.catalogo.panel.usos(3)]]); });
  expect(mocks.catalogo?.objetos).toEqual([AGENTE]);
  expect(container.textContent).toContain(T.app.sinGuardar);
  // The canvas process was rewritten in place — not loaded again, so its ⌘Z history is as it was.
  expect(mocks.referencias).toHaveBeenCalledExactlyOnceWith(new Map([['Task_Welcome', [{ relation: 'responsibility:R', id: AGENTE.id }]]]));
  expect(mocks.abrir.mock.calls.length).toBe(cargas);

  const reemplazado = await guardarYLeer();
  expect(reemplazado.catalog).toEqual([AGENTE]);
  expect(xmlDe(reemplazado).every((xml) => xml.includes(`roleRef="${AGENTE.id}"`) && !xml.includes(RECEPCIONISTA.id))).toBe(true);
  // Every rewritten model is one revision up: its runs are stale.
  expect(revisionesDe(reemplazado)).toEqual(revisionesDe(antes).map((r) => r + 1));

  // «Undo last catalog change»: the object and the three original references, in all three processes.
  await abrirCatalogo();
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.deshacer));
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([['Front desk agent', T.catalogo.panel.usos(0)], ['Receptionist', T.catalogo.panel.usos(3)]]); });
  expect(mocks.referencias).toHaveBeenLastCalledWith(new Map([['Task_Welcome', [{ relation: 'responsibility:R', id: RECEPCIONISTA.id }]]]));
  expect(mocks.abrir.mock.calls.length).toBe(cargas);
  expect(botonEnCatalogo(T.catalogo.deshacer).disabled).toBe(true);
  await escapeEnCatalogo();
  const deshecho = await guardarYLeer();
  expect(deshecho.catalog).toEqual([RECEPCIONISTA, AGENTE]);
  expect(xmlDe(deshecho)).toEqual(xmlDe(antes));
  expect(revisionesDe(deshecho)).toEqual(revisionesDe(antes).map((r) => r + 2));
});

it('«remove references and delete» reaches the processes that are not on the canvas; undone from another tab, that tab\'s canvas gets its references back in place (#675)', async () => {
  const lienzo = lienzoConReferencias();
  const doc = tresProcesos();
  await abrirRepositorio(doc);
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  const cargas = mocks.abrir.mock.calls.length;

  await abrirCatalogo();
  await borrarEnCatalogo('Receptionist');
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.quitarYBorrar));
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([]); });
  expect(mocks.referencias).toHaveBeenCalledExactlyOnceWith(new Map([['Task_Welcome', []]]));
  expect(mocks.abrir.mock.calls.length).toBe(cargas);
  await escapeEnCatalogo();

  // The second process, which was not on the canvas, opens without its responsibility.
  await act(async () => pestanasProceso()[1]!.click());
  expect(lienzo.xml()).toContain('Task_Charge');
  expect(lienzo.xml()).not.toContain('lila:responsibility');
  expect(lienzo.xml()).not.toContain(RECEPCIONISTA.id);
  await asentarReparse();

  // Undone from the File menu with the second process on the canvas: in place there, by snapshot elsewhere.
  const cargasEnBilling = mocks.abrir.mock.calls.length;
  await pulsarEnCatalogo(botonDeshacerCatalogo());
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA]); });
  expect(mocks.referencias).toHaveBeenLastCalledWith(new Map([['Task_Charge', [{ relation: 'responsibility:R', id: RECEPCIONISTA.id }]]]));
  expect(mocks.abrir.mock.calls.length).toBe(cargasEnBilling);
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  const deshecho = await guardarYLeer();
  expect(deshecho.catalog).toEqual([RECEPCIONISTA]);
  // The two that were not on the canvas at the undo are back byte for byte; the canvas one has its reference again.
  expect([xmlDe(deshecho)[0], xmlDe(deshecho)[2]]).toEqual([xmlDe(doc)[0], xmlDe(doc)[2]]);
  expect(xmlDe(deshecho)[1]).toContain(`<lila:responsibility type="R" roleRef="${RECEPCIONISTA.id}" />`);
});

it('a picker hands a value that cannot be an id to the catalog panel: adopting «POS» asks the version 3 question, rewrites it in every process, and the undo takes it all back (#675)', async () => {
  lienzoConReferencias();
  const conPos = (proceso: string, tarea: string): string => xmlConRol(proceso, tarea, 'cajero').replace('<lila:responsibility type="R" roleRef="cajero" />', '<lila:systemRef ref="POS" />');
  const proceso = (slug: string, name: string, tarea: string) => ({
    slug, name, model: { id: `Process_${slug}`, name: 'model.bpmn', xml: conPos(`Process_${slug}`, tarea), revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn' } }, scenarioRevisions: {}, runs: [],
  });
  const [uno, dos] = [proceso('check-in', 'Check-in', 'Task_Welcome'), proceso('billing', 'Billing', 'Task_Charge')];
  const v2: ProjectDocument = { version: 1, id: 'hotel', name: 'Hotel', model: uno.model, scenarios: uno.scenarios, scenarioRevisions: {}, runs: [], process: { slug: uno.slug, name: uno.name }, processes: [dos] };
  await abrirRepositorio(v2);
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  const cargas = mocks.abrir.mock.calls.length;

  // The picker's «Adopt…» of a value that is not an id: the panel opens on its review.
  expect(panelCatalogo()).toBeNull();
  await act(async () => { mocks.catalogo!.revisarAdopcion!('system', 'POS'); });
  const P = T.catalogo.panel;
  const revision = () => panelCatalogo()!.querySelector<HTMLElement>('.catalogo-adopcion')!;
  expect(revision().textContent).toContain(P.adoptarReescribe('POS'));
  await vi.waitFor(() => { expect(revision().textContent).not.toContain(P.pendiente); });
  expect([...revision().querySelectorAll('.catalogo-uso')].map((b) => b.textContent)).toEqual([
    P.usoProceso('Check-in', 'Task_Welcome', P.relaciones.systemRef), P.usoProceso('Billing', 'Task_Charge', P.relaciones.systemRef),
  ]);
  expect(mocks.catalogo?.objetos).toEqual([]);

  await pulsarEnCatalogo(botonEnCatalogo(P.adoptarConfirmar));
  expect(dialogoMejora()?.open).toBe(true);
  expect(mocks.referencias).not.toHaveBeenCalled();
  await responderMejora(T.catalogo.mejoraConfirmar);
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos.map((o) => o.name)).toEqual(['POS']); });
  const pos = mocks.catalogo!.objetos[0]!;
  expect(pos.id).not.toBe('POS');
  expect(mocks.catalogo?.conCatalogo).toBe(true);
  expect(mocks.referencias).toHaveBeenCalledExactlyOnceWith(new Map([['Task_Welcome', [{ relation: 'systemRef', id: pos.id }]]]));
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([['POS', P.usos(2)]]); });
  await escapeEnCatalogo();
  const adoptado = await guardarYLeer();
  expect(adoptado.formatVersion).toBe(3);
  expect(xmlDe(adoptado).every((xml) => xml.includes(`<lila:systemRef ref="${pos.id}" />`) && !xml.includes('ref="POS"'))).toBe(true);

  await pulsarEnCatalogo(botonDeshacerCatalogo());
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos).toEqual([]); });
  const deshecho = await guardarYLeer();
  expect(xmlDe(deshecho)).toEqual(xmlDe(v2));
  expect(deshecho.formatVersion).toBe(3); // The upgrade is never undone (RM-01 § 1.3).
  expect(mocks.abrir.mock.calls.length).toBe(cargas);
});

it('the undo is refused, naming the process, while one the change rewrote was edited since and is not on the canvas; from that process it goes through (#675)', async () => {
  lienzoConReferencias();
  const doc = tresProcesos();
  await abrirRepositorio({ ...doc, catalog: [RECEPCIONISTA, AGENTE] });
  await click(T.app.pestanas.documentacion);
  await asentarReparse();
  await abrirCatalogo();
  await borrarEnCatalogo('Receptionist');
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.quitarYBorrar));
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos).toEqual([AGENTE]); });
  await escapeEnCatalogo();

  // «Billing» is edited on the canvas, then left for «Check-out».
  await act(async () => pestanasProceso()[1]!.click());
  await act(async () => mocks.changed());
  await asentarReparse();
  await act(async () => pestanasProceso()[2]!.click());
  await asentarReparse();
  mocks.referencias.mockClear();

  await pulsarEnCatalogo(botonDeshacerCatalogo());
  expect(container.textContent).toContain(T.catalogo.error(T.catalogo.deshacerEditado('Billing')));
  expect(mocks.catalogo?.objetos).toEqual([AGENTE]);
  expect(mocks.referencias).not.toHaveBeenCalled();
  expect(botonDeshacerCatalogo().disabled).toBe(false);

  // From «Billing» itself the undo is done in place there, and by snapshot in the two it did not edit.
  await act(async () => pestanasProceso()[1]!.click());
  await asentarReparse();
  await pulsarEnCatalogo(botonDeshacerCatalogo());
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos).toEqual([RECEPCIONISTA, AGENTE]); });
  expect(mocks.referencias).toHaveBeenCalledExactlyOnceWith(new Map([['Task_Charge', [{ relation: 'responsibility:R', id: RECEPCIONISTA.id }]]]));
  const deshecho = await guardarYLeer();
  expect(xmlDe(deshecho).every((xml) => xml.includes(`roleRef="${RECEPCIONISTA.id}"`))).toBe(true);
});

it('in a one-process version 1 project the only process is the canvas one: an adopt that rewrites changes it in place, and so does its undo (#675)', async () => {
  lienzoConReferencias();
  const base = proyecto('p50', 'Front desk') as ProjectDocument;
  const xml = xmlConRol('Process_Solo', 'Task_Welcome', 'cajero').replace('<lila:responsibility type="R" roleRef="cajero" />', '<lila:systemRef ref="POS" />');
  await abrirDocumento({ ...base, model: { ...base.model, xml } });
  const cargas = mocks.abrir.mock.calls.length;
  expect(pestanasProceso()).toHaveLength(0);

  await act(async () => { mocks.catalogo!.revisarAdopcion!('system', 'POS'); });
  await vi.waitFor(() => { expect(panelCatalogo()!.querySelector('.catalogo-adopcion')!.querySelectorAll('.catalogo-uso')).toHaveLength(1); });
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.adoptarConfirmar));
  await responderMejora(T.catalogo.mejoraConfirmar);
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos.map((o) => o.name)).toEqual(['POS']); });
  const pos = mocks.catalogo!.objetos[0]!;
  expect(mocks.referencias).toHaveBeenCalledExactlyOnceWith(new Map([['Task_Welcome', [{ relation: 'systemRef', id: pos.id }]]]));
  await escapeEnCatalogo();
  expect((await guardarYLeer()).model.xml).toContain(`<lila:systemRef ref="${pos.id}" />`);

  await pulsarEnCatalogo(botonDeshacerCatalogo());
  await vi.waitFor(() => { expect(mocks.catalogo?.objetos).toEqual([]); });
  expect(mocks.referencias).toHaveBeenLastCalledWith(new Map([['Task_Welcome', [{ relation: 'systemRef', id: 'POS' }]]]));
  expect((await guardarYLeer()).model.xml).toContain('<lila:systemRef ref="POS" />');
  expect(mocks.abrir.mock.calls.length).toBe(cargas);
});

it('a delete while a save or an export holds the file lock is refused in the panel, and changes nothing (#675)', async () => {
  lienzoConReferencias();
  await abrirRepositorio(tresProcesos());
  await asentarReparse();
  await abrirCatalogo();
  await elegirEnCatalogo('Receptionist');
  // A save that does not finish holds the lock.
  let terminar!: (doc: ProjectDocument | null) => void;
  vi.mocked(session.saveProject).mockReturnValueOnce(new Promise((listo) => { terminar = listo; }));
  await act(async () => { [...container.querySelectorAll('button')].filter((b) => b.textContent === T.app.guardar).at(-1)!.click(); });
  await pulsarEnCatalogo(campoCatalogo(T.catalogo.panel.borrarDe('Receptionist')));
  expect(panelCatalogo()!.querySelector('.catalogo-error')!.textContent).toBe(T.catalogo.error(T.app.guardadoOcupado));
  expect(rechazoCatalogo()).toBeNull();
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(['Receptionist']);
  await act(async () => { terminar(null); });
  // Once it is released the delete goes through to the refusal: the object is in use.
  await pulsarEnCatalogo(campoCatalogo(T.catalogo.panel.borrarDe('Receptionist')));
  expect(panelCatalogo()!.querySelector('.catalogo-error')).toBeNull();
  expect(rechazoCatalogo()).not.toBeNull();
});

it('the catalog panel reports its own refusals: a file notice is not its banner, and a picker create leaves that notice alone (QA of #674, M2)', async () => {
  await abrirDocumento(withCatalog(proyecto('p44', 'Front office') as ProjectDocument, [{ type: 'system', id: 'sys-pms', name: 'PMS', revision: 1 }]));
  // A notice of the app's own, unrelated to the catalog: a save that failed.
  vi.mocked(session.saveProject).mockRejectedValueOnce(new Error('E-DISCO-LLENO'));
  await act(async () => mocks.changed());
  await click(T.app.guardar);
  expect(avisos('E-DISCO-LLENO')).toBeGreaterThan(0);
  const antes = avisos('E-DISCO-LLENO');

  // A picker's create (#93) does not wipe it, as before #674.
  const creado = await enCatalogo((c) => c.crear('role', 'Receptionist'));
  expect(await creado.resultado).toMatchObject({ name: 'Receptionist' });
  expect(avisos('E-DISCO-LLENO')).toBe(antes);

  // Nor is it the panel's «change refused» banner.
  await act(async () => { botonCatalogo().click(); });
  const error = () => panelCatalogo()!.querySelector('.catalogo-error');
  expect(error()).toBeNull();
  expect(panelCatalogo()!.textContent).not.toContain('E-DISCO-LLENO');

  // A change the engine refuses is: a URL with no host passes the field's own check, not the engine's.
  await elegirEnCatalogo('PMS');
  const url = campoCatalogo(T.catalogo.panel.campos.url);
  teclear(url, 'http://@nowhere');
  await act(async () => { url.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(error()?.getAttribute('role')).toBe('alert');
  expect(error()!.textContent).toBe(T.catalogo.error('"url" must be an http or https URL.'));
  expect(mocks.catalogo?.objetos.find((o) => o.id === 'sys-pms')).toEqual({ type: 'system', id: 'sys-pms', name: 'PMS', revision: 1 });
  // The app's notice is still the app's, outside the panel, and the refusal did not join it.
  expect(avisos('E-DISCO-LLENO')).toBe(antes);
  expect(avisos(T.catalogo.error('"url" must be an http or https URL.'))).toBe(1);

  // The next change that goes through clears the banner; reopening starts without one.
  teclear(url, 'https://example.org/pms');
  await act(async () => { url.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(mocks.catalogo?.objetos.find((o) => o.id === 'sys-pms')).toMatchObject({ url: 'https://example.org/pms', revision: 2 });
  expect(error()).toBeNull();
  expect(avisos('E-DISCO-LLENO')).toBe(antes);
});

it('the catalog panel takes its link colour, focus ring and selection marker from --accent-tertiary, as `.enlace` does (QA of #674, S2)', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'app.css'), 'utf8');
  const reglas = css.split('\n').filter((linea) => linea.startsWith('.catalogo'));
  expect(reglas.length).toBeGreaterThan(10);
  expect(reglas.filter((r) => r.includes('--accent-primary'))).toEqual([]);
  const regla = (selector: string): string => reglas.find((r) => r.startsWith(`${selector} {`) || r.includes(`, ${selector} {`))!;
  expect(regla('.catalogo-enlace')).toContain('color: var(--accent-tertiary)');
  expect(regla('.catalogo a:focus-visible')).toContain('outline: 2px solid var(--accent-tertiary)');
  expect(regla(".catalogo-objeto[aria-current='true']")).toContain('var(--accent-tertiary)');
  expect(/\n\.enlace \{[^}]*color: var\(--accent-tertiary\)/.test(css)).toBe(true);
});

it('the desktop autosave carries a rename made in the catalog panel (#674)', async () => {
  const v3 = withCatalog(proyecto('p43', 'Recepción') as ProjectDocument, [RECEPCIONISTA]);
  const puente = puenteRecuperacion(encodeLila(v3));
  vi.useFakeTimers();
  try {
    await montar();
    // The restored copy opens dirty; let its own copy go out first.
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(decodeLila(puente.writeRecovery.mock.calls.at(-1)![0] as Uint8Array).catalog).toEqual([RECEPCIONISTA]);
    puente.writeRecovery.mockClear();

    await act(async () => { botonCatalogo().click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await elegirEnCatalogo('Receptionist');
    await renombrarEnCatalogo('Front desk agent');
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    expect(puente.writeRecovery).toHaveBeenCalled();
    const copia = decodeLila(puente.writeRecovery.mock.calls.at(-1)![0] as Uint8Array);
    expect(copia.catalog).toEqual([{ ...RECEPCIONISTA, name: 'Front desk agent', revision: 2 }]);
  } finally { vi.useRealTimers(); }
});

it('the catalog panel shows its counts as pending, not 0, until the models are read (#674)', async () => {
  await abrirDocumento(withCatalog(proyecto('p42', 'Front office') as ProjectDocument, [RECEPCIONISTA]));
  const lectura = deferred<string>();
  const xml = await mocks.exportXml();
  mocks.exportXml.mockImplementation(() => lectura.promise);
  await act(async () => { botonCatalogo().click(); });
  expect(filasCatalogo()).toEqual([['Receptionist', T.catalogo.panel.pendiente]]);
  expect(panelCatalogo()!.textContent).not.toContain(T.catalogo.panel.usos(0));
  await act(async () => { lectura.resolve(xml); });
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([['Receptionist', T.catalogo.panel.usos(0)]]); });
});

it('scopes Montana decoration to successfully applied built-in themes', async () => {
  const select = selectTema();
  const choose = async (id: string) => {
    await act(async () => { select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const app = () => container.querySelector('.app')!;
  expect(app().hasAttribute('data-theme')).toBe(false);
  await choose('montana');
  expect(app().getAttribute('data-theme')).toBe('montana');
  vi.mocked(fetch).mockRejectedValueOnce(new Error('Unavailable theme'));
  await choose('papel');
  expect(app().getAttribute('data-theme')).toBe('montana');
  await choose('papel');
  expect(app().hasAttribute('data-theme')).toBe(false);
  await choose('montana');
  await click(T.apariencia.duplicar);
  expect(app().hasAttribute('data-theme')).toBe(false);
  expect(select.value).toMatch(/^u:/);
});

it('restores Montana decoration when the built-in theme was saved', async () => {
  localStorage.setItem('lila.tema', 'montana');
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await act(async () => { root.render(<App store={session} />); });
  expect(container.querySelector('.app')?.getAttribute('data-theme')).toBe('montana');
});

it('desacopla el escenario a una ventana propia y lo vuelve a acoplar (diseño 2c)', async () => {
  // The child is an `about:blank` iframe's window: same origin and its own document, like the popup.
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  // jsdom's `close()` empties the body (its own teardown) under React's feet; a browser closes
  // asynchronously and keeps the nodes, so here it is only watched.
  const cerrar = vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(abrir).toHaveBeenCalledWith('', 'lila-escenario', expect.stringMatching(/popup/));
    expect(hijo.document.querySelector('[data-mock="escenario"]')).not.toBeNull();
    expect(container.querySelector('[data-mock="escenario"]')).toBeNull();
    expect(container.querySelector('aside')!.textContent).toContain(T.app.enVentanaAparte);
    expect(hijo.document.title).toBe(T.app.tituloVentanaEscenario('AS-IS'));

    const acoplar = [...hijo.document.querySelectorAll('button')].find((b) => b.textContent === T.app.acoplar);
    expect(acoplar).toBeDefined();
    await act(async () => {
      acoplar!.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-mock="escenario"]')).not.toBeNull();
    expect(container.textContent).not.toContain(T.app.enVentanaAparte);
    expect(cerrar).toHaveBeenCalled();
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('«Scenario ▾» marks the detached scenario and the popup gets data-esquema (seams of #390, #391, #392)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  const sub = async (nombre: string): Promise<string> => { await abrirEscenarios(); return filaRail(nombre).querySelector('.c5-escenario-sub')!.textContent!; };
  try {
    expect(await sub('AS-IS')).not.toContain(T.c5.escenario.enVentana);
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    // Only the scenario that lives in the window says so.
    expect(await sub('AS-IS')).toContain(T.c5.escenario.enVentana);
    expect(await sub('TO-BE 3 cashiers')).not.toContain(T.c5.escenario.enVentana);
    // The window follows the active scenario, and the subtitle follows the window.
    await abrirEscenarios();
    await act(async () => { filaRail('TO-BE 3 cashiers').click(); });
    expect(await sub('TO-BE 3 cashiers')).toContain(T.c5.escenario.enVentana);
    expect(await sub('AS-IS')).not.toContain(T.c5.escenario.enVentana);
    // Themed native controls (design 2d) key off `data-esquema`: the popup copies it like the theme.
    const esquema = container.querySelector('.app')!.getAttribute('data-esquema');
    expect(esquema).toMatch(/^(claro|oscuro)$/);
    expect(hijo.document.querySelector('.app.ventana-flotante')!.getAttribute('data-esquema')).toBe(esquema);

    const acoplar = [...hijo.document.querySelectorAll('button')].find((b) => b.textContent === T.app.acoplar);
    await act(async () => {
      acoplar!.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true }));
    });
    expect(await sub('TO-BE 3 cashiers')).not.toContain(T.c5.escenario.enVentana);
    expect(container.querySelector('.c5-escenario-menu')!.textContent).not.toContain(T.c5.escenario.enVentana);
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('detaches Results to its own window that follows the current run, and docks it back (#395)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  const cerrar = vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  // The full Results view lives in the table's «Full results» tab now (Lote M).
  const zona = (): HTMLElement => dock()!;
  const acoplarEnHija = async (): Promise<void> => {
    const boton = [...hijo.document.querySelectorAll('button')].find((b) => b.textContent === T.app.acoplar);
    expect(boton).toBeDefined();
    await act(async () => {
      boton!.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true }));
    });
  };
  try {
    // Not in Simulate: the toggle only shows in Results.
    expect(container.querySelector(`button[aria-label="${T.app.resultadosAcoplados}"]`)).toBeNull();
    // The startup reparse (150 ms) bumps the revision and would make the run stale mid-test: wait
    // it out first, like «valida antes del Worker…» (#494).
    await esperarReparse();
    await click(T.app.ejecutar);
    // The run lands in Results by itself (Lote M).
    await act(async () => mocks.dock!.onPestana('detalle'));
    await vi.waitFor(() => expect(zona().textContent).toContain('Resultado actual W-FRONTERA W-MOTOR'));
    await act(async () => porEtiqueta(T.app.resultadosAcoplados).click());
    expect(abrir).toHaveBeenCalledWith('', 'lila-resultados', expect.stringMatching(/popup/));
    expect(hijo.document.title).toBe(T.app.tituloVentanaResultados);
    expect(hijo.document.body.textContent).toContain('Resultado actual W-FRONTERA W-MOTOR');
    expect(zona().textContent).not.toContain('Resultado actual');
    expect(zona().textContent).toContain(T.app.resultadosEnVentana);
    expect(porEtiqueta(T.app.resultadosDesacoplados).getAttribute('aria-pressed')).toBe('true');

    // A new run lands in the window.
    mocks.worker.mockResolvedValueOnce({ result: { warnings: ['W-NUEVA'], bottlenecks: [] }, logSample: [] });
    await click(T.app.ejecutar);
    await vi.waitFor(() => expect(hijo.document.body.textContent).toContain('Resultado actual W-FRONTERA W-NUEVA'));

    // While detached, the summary panel stands in for it and «Show window» raises it.
    const enfocar = vi.spyOn(hijo, 'focus').mockImplementation(() => {});
    expect(container.querySelector('aside.panel')!.textContent).toContain(T.c5.resultados.enVentana);
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('aside.panel button')].find((b) => b.textContent === T.app.mostrarVentana)!.click());
    expect(enfocar).toHaveBeenCalled();

    // «Dock» in the stand-in brings it back and remembers where the window was.
    await click(T.app.acoplar);
    expect(cerrar).toHaveBeenCalled();
    expect(zona().textContent).toContain('Resultado actual');
    expect(zona().textContent).not.toContain(T.app.resultadosEnVentana);
    expect(JSON.parse(localStorage.getItem('lila.ventanaResultados')!)).toMatchObject({ width: hijo.innerWidth, height: hijo.innerHeight });

    // The window's own «Dock» button, and closing the window, dock it too.
    await act(async () => porEtiqueta(T.app.resultadosAcoplados).click());
    await acoplarEnHija();
    expect(zona().textContent).toContain('Resultado actual');
    await act(async () => porEtiqueta(T.app.resultadosAcoplados).click());
    expect(zona().textContent).toContain(T.app.resultadosEnVentana);
    await act(async () => { hijo.dispatchEvent(new (hijo as unknown as typeof globalThis).Event('pagehide')); });
    expect(zona().textContent).toContain('Resultado actual');
    expect(container.querySelector(`button[aria-label="${T.app.resultadosAcoplados}"]`)!.getAttribute('aria-pressed')).toBe('false');
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('reopens the Results window where it was last left (#395)', async () => {
  localStorage.setItem('lila.ventanaResultados', JSON.stringify({ x: 12, y: 34, width: 640, height: 480 }));
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await act(async () => { root.render(<App store={session} />); });
  const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    // The startup reparse (150 ms) bumps the revision and would make the run stale mid-test: wait
    // it out first, like «valida antes del Worker…» (#494).
    await esperarReparse();
    await click(T.app.ejecutar);
    await act(async () => mocks.dock!.onPestana('detalle'));
    await vi.waitFor(() => expect(dock()?.textContent).toContain('Resultado actual'));
    await act(async () => porEtiqueta(T.app.resultadosAcoplados).click());
    expect(abrir).toHaveBeenCalledWith('', 'lila-resultados', 'popup,width=640,height=480,left=12,top=34');
    // Blocked: it stays docked and says why.
    expect(container.textContent).toContain(T.app.resultadosBloqueada);
    expect(dock()!.textContent).toContain('Resultado actual');
  } finally {
    abrir.mockRestore();
  }
});

it('si el navegador bloquea la ventana, el escenario se queda acoplado y lo dice (diseño 2c)', async () => {
  const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(container.textContent).toContain(T.app.ventanaBloqueada);
    expect(container.querySelector('[data-mock="escenario"]')).not.toBeNull();
    expect(container.textContent).not.toContain(T.app.enVentanaAparte);
  } finally {
    abrir.mockRestore();
  }
});

it('desde la ventana desacoplada solo llegan Guardar, Guardar como y ⌘K, no Abrir ni Ajustes (QA de #391, #413)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  const tecla = async (key: string): Promise<boolean> => {
    const e = new (hijo as unknown as typeof globalThis).KeyboardEvent('keydown', { key, metaKey: true, cancelable: true });
    await act(async () => { hijo.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    // Open would click the main page's file input with the popup's activation: the browser never
    // settles it and the app stays busy. Settings would open behind the window.
    await tecla('o');
    await tecla('n');
    await tecla(',');
    expect(session.openProject).not.toHaveBeenCalled();
    expect(session.createProject).not.toHaveBeenCalled();
    expect(container.querySelector('dialog.confirmar-reemplazo')).toBeNull();
    expect(container.querySelector<HTMLDialogElement>('dialog.ajustes')!.open).toBe(false);
    await tecla('s');
    expect(session.saveProject).toHaveBeenCalledOnce();
    // #413: the command palette is forwarded (taken from the popup), Open is not.
    expect(await tecla('k')).toBe(true);
    expect(await tecla('o')).toBe(false);
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

// QA de la ronda 1 de #392: `#fff` no casaba con la expresión de 6 dígitos que lee
// `temaClaro` y el tema se daba por oscuro sin serlo. Un `it.each` corto en vez de una función
// por caso: mismo assert, solo cambia el hex y lo que se espera.
it.each([
  ['#fff', true],
  ['#FFFFFF', true],
  ['#000', false],
  // Los siete temas integrados (`theme/themes/*.json`): Papel, Tieso, Montana y Lila Light son
  // claros; Eva-01, Akira y Lila Dark, oscuros.
  ['#12101A', false], // eva-01
  ['#F3F2F2', true], // papel
  ['#EEF3F8', true], // tieso
  ['#0B0A14', false], // akira
  ['#EBC7FA', true], // montana
  ['#FAF8EE', true], // lila-light
  ['#1C0F2E', false], // lila-dark
] as const)('temaClaro(%s) es %s', (bgBase, claro) => {
  expect(temaClaro({ name: 't', tokens: { 'bg.base': bgBase } })).toBe(claro);
});

// ---------- first use of an empty process (#419, #420) ----------

it('a failed Run outside the Simulation tab shows in the status bar, and only once with the tab open (#419)', async () => {
  const mensaje = 'E-SIN-START: Process_1: the process has no start event.\nE-SIN-END: Process_1: the process has no end event and no terminate.';
  mocks.gate.mockRejectedValue(new Error(mensaje));
  await click(T.app.pestanas.propiedades);
  await click(T.app.ejecutar);
  const alerta = container.querySelector<HTMLElement>('footer.estado [role="alert"].error');
  expect(alerta?.textContent).toBe(T.app.errorSimular('E-SIN-START: Process_1: the process has no start event.'));
  expect(alerta?.title).toBe(mensaje);
  await click(T.app.pestanas.simulacion);
  expect(container.querySelector('footer.estado [role="alert"].error')).toBeNull();
  expect(container.textContent!.split('E-SIN-START')).toHaveLength(2);
});

it('a failed Run with the right panel hidden goes to the status bar and brings a hidden bar back (#419 + #412)', async () => {
  mocks.gate.mockRejectedValue(new Error('E-SIN-START: Process_1: the process has no start event.'));
  await click(T.app.pestanas.simulacion);
  await act(async () => toggleDe('derecha').click());
  await act(async () => toggleDe('estado').click());
  expect(conClase('sin-panel')).toBe(true);
  expect(conClase('sin-estado')).toBe(true);
  await click(T.app.ejecutar);
  expect(conClase('sin-estado')).toBe(false);
  expect(container.querySelector('footer.estado [role="alert"].error')?.textContent).toBe(T.app.errorSimular('E-SIN-START: Process_1: the process has no start event.'));
  // The panel back on screen shows the error in the tab, so the bar no longer needs it.
  await act(async () => toggleDe('derecha').click());
  expect(container.querySelector('footer.estado [role="alert"].error')).toBeNull();
  expect(conClase('sin-estado')).toBe(true);
  expect(container.textContent!.split('E-SIN-START')).toHaveLength(2);
});

/** A process with the given start events and tasks, no flows: enough for `parseBpmn` to list them. */
function modelo(inicios: string[], tareas: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x"><bpmn:process id="Process_semilla" isExecutable="false">
${inicios.map((id) => `<bpmn:startEvent id="${id}"/>`).join('')}${tareas.map((id) => `<bpmn:task id="${id}"/>`).join('')}<bpmn:endEvent id="End_A"/>
</bpmn:process></bpmn:definitions>`;
}
/** Hands the canvas a new XML and lets the deferred reparse (150 ms) turn it into the next `ir`. */
async function reparsear(xml: string) {
  mocks.exportXml.mockResolvedValue(xml);
  // Two acts: React renders the new revision (and arms the timer) when the first one ends.
  await act(async () => mocks.changed());
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
}
const asIs = () => mocks.escenarios['as-is.scenario.json']!.elements ?? {};

it('a start and a task drawn on an empty process get the defaults in the BASE scenario only (#420)', async () => {
  mocks.exportXml.mockResolvedValue(modelo([], []));
  await click(T.app.nuevo);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  expect(asIs()).toEqual({});

  await reparsear(modelo(['Start_A'], ['Task_A']));
  expect(asIs()).toEqual({ Start_A: { triggerCount: 20, interTriggerTimer: { type: 'constant', value: 60 } }, Task_A: { processingTime: { type: 'constant', value: 60 } } });
  expect(mocks.escenarios['to-be.scenario.json']).toEqual(expect.not.objectContaining({ elements: expect.anything() }));

  // Task_A edited and Task_B configured before it is drawn: neither is overwritten.
  const editado = { processingTime: { type: 'constant', value: 7 } };
  const previo = { processingTime: { type: 'constant', value: 5 } };
  await act(async () => mocks.scenarioChange({ ...mocks.escenarios['as-is.scenario.json'], elements: { ...asIs(), Task_A: editado, Task_B: previo } }));
  await reparsear(modelo(['Start_A', 'Start_B'], ['Task_A', 'Task_B', 'Task_C']));
  expect(asIs()['Task_A']).toEqual(editado);
  expect(asIs()['Task_B']).toEqual(previo);
  expect(asIs()['Task_C']).toEqual({ processingTime: { type: 'constant', value: 60 } });
  // A second start does not get arrivals of its own.
  expect(asIs()['Start_B']).toBeUndefined();

  // Undo/delete: the untouched seed (Task_C) goes with its node; the edited entry stays.
  await reparsear(modelo(['Start_A'], []));
  expect(Object.keys(asIs()).sort()).toEqual(['Start_A', 'Task_A', 'Task_B']);
  // ⌘Z of that delete: Task_C comes back with its seed (#534).
  await reparsear(modelo(['Start_A', 'Start_B'], ['Task_A', 'Task_B', 'Task_C']));
  expect(asIs()['Task_C']).toEqual({ processingTime: { type: 'constant', value: 60 } });
});

it('nodes that come back (⌘Z of a pool delete) are not seeded: the scenario is the one before the delete (#534)', async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  const xml = modelo(['Start_A'], ['Task_A']);
  const llegadas = { triggerCount: 5, interTriggerTimer: { type: 'constant', value: 10 } };
  const doc = { version: 1, id: 'abierto', name: 'Abierto', model: { id: 'Process_semilla', name: 'model.bpmn', xml, revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, model: 'model.bpmn', run: { duration: 60 }, elements: { Start_A: llegadas } } }, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc as unknown as ProjectDocument);
  mocks.exportXml.mockResolvedValue(xml);
  await click(T.app.abrir);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  // The first pool deleted: the engine simulates the other one, whose nodes are new.
  await reparsear(modelo(['Start_Z'], ['Task_Z']));
  // ⌘Z: the first pool is back, Task_A without a seed it never had, the other pool's seeds gone.
  await reparsear(xml);
  expect(asIs()).toEqual({ Start_A: llegadas });
});

it('Sample order with the Restaurant pool deleted and pasted back after Customer still runs the Restaurant (#546)', async () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const pedido = readFileSync(resolve(aqui, '../../../examples/pedido/model.bpmn'), 'utf8');
  const asIsInicial = JSON.parse(readFileSync(resolve(aqui, '../../../examples/pedido/as-is.scenario.json'), 'utf8')) as Record<string, unknown>;
  const proceso = /\s*<bpmn:process id="Process_Restaurante"[\s\S]*?<\/bpmn:process>/.exec(pedido)![0];
  const participante = /\s*<bpmn:participant id="Participant_Restaurante"[^>]*\/>/.exec(pedido)![0];
  // Deleting the pool takes its process, its participant and its message flows.
  const borrado = pedido.replace(proceso, '').replace(participante, '').replace(/\s*<bpmn:messageFlow [^>]*\/>/g, '');
  // Pasting it back appends both at the end: Customer is now first in the document.
  const pegado = borrado
    .replace(/(\s*<\/bpmn:collaboration>)/, `${participante}$1`)
    .replace(/(\s*<bpmn:process id="Process_Cliente"[\s\S]*?<\/bpmn:process>)/, `$1${proceso}`);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  const doc = { version: 1, id: 'pedido', name: 'Pedido', model: { id: 'Process_Restaurante', name: 'model.bpmn', xml: pedido, revision: 0 },
    scenarios: { 'as-is.scenario.json': asIsInicial }, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc as unknown as ProjectDocument);
  mocks.exportXml.mockResolvedValue(pedido);
  await click(T.app.abrir);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  const antes = asIs();
  expect(Object.keys(antes)).toContain('StartEvent_Pedido');

  // With Restaurant gone, Customer is the only process: its start and task get seeds (#420).
  await reparsear(borrado);
  expect(Object.keys(asIs())).toEqual(expect.arrayContaining(['StartEvent_ClienteInicio', 'Task_ClienteRecibe']));
  // Pasted back, last: the scenario still targets Restaurant, so the reparse follows it and the
  // Customer seeds go away with their nodes.
  await reparsear(pegado);
  expect(asIs()).toEqual(antes);

  // And Run's gate (the real one) simulates Restaurant with those scenarios.
  const { prepareSimulation } = await vi.importActual<typeof import('./simulationGate')>('./simulationGate');
  const { ir } = await prepareSimulation(pegado, 'as-is.scenario.json', mocks.escenarios, 'model.bpmn', { locale: 'en' });
  expect(ir.id).toBe('Process_Restaurante');

});

it('opening a Sample order saved with Customer first does not touch its scenario (#546, QA of #560)', async () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const pedido = readFileSync(resolve(aqui, '../../../examples/pedido/model.bpmn'), 'utf8');
  const asIsInicial = JSON.parse(readFileSync(resolve(aqui, '../../../examples/pedido/as-is.scenario.json'), 'utf8')) as Record<string, unknown>;
  const proceso = /\s*<bpmn:process id="Process_Restaurante"[\s\S]*?<\/bpmn:process>/.exec(pedido)![0];
  const participante = /\s*<bpmn:participant id="Participant_Restaurante"[^>]*\/>/.exec(pedido)![0];
  const clienteDelante = pedido.replace(proceso, '').replace(participante, '')
    .replace(/(\s*<\/bpmn:collaboration>)/, `${participante}$1`)
    .replace(/(\s*<bpmn:process id="Process_Cliente"[\s\S]*?<\/bpmn:process>)/, `$1${proceso}`);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  const doc = { version: 1, id: 'pedido', name: 'Pedido', model: { id: 'Process_Restaurante', name: 'model.bpmn', xml: clienteDelante, revision: 0 },
    scenarios: { 'as-is.scenario.json': asIsInicial }, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc as unknown as ProjectDocument);
  mocks.exportXml.mockResolvedValue(clienteDelante);
  await click(T.app.abrir);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  // The open's baseline is Restaurant, like the live reparse: nothing is new, nothing is seeded.
  expect(asIs()).toEqual(asIsInicial['elements']);
});

it('a start configured with only an inter-arrival timer counts as the first start (#420)', async () => {
  mocks.exportXml.mockResolvedValue(modelo([], []));
  await click(T.app.nuevo);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  const soloTimer = { interTriggerTimer: { type: 'exponential', mean: 30 } };
  await act(async () => mocks.scenarioChange({ ...mocks.escenarios['as-is.scenario.json'], elements: { Start_A: soloTimer } }));
  await reparsear(modelo(['Start_A', 'Start_B'], []));
  expect(asIs()).toEqual({ Start_A: soloTimer });
});

it('Run pressed right after drawing waits for the reparse and the seeding, and keeps its results (#431)', async () => {
  mocks.exportXml.mockResolvedValue(modelo([], []));
  await click(T.app.nuevo);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  // The gate parses what it is given, like the real one: its IR is the canvas's, not the fixture's.
  mocks.gate.mockImplementation(async (xml: string) => ({ ir: (await parseBpmn(xml)).ir, scenario, warnings: [] }));
  // A start and a task drawn, and Run pressed before React has even rendered the edit (one act).
  mocks.exportXml.mockResolvedValue(modelo(['Start_A'], ['Task_A']));
  await act(async () => {
    mocks.changed();
    [...container.querySelectorAll('button')].find((b) => b.textContent === T.app.ejecutar)!.click();
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(mocks.gate).toHaveBeenCalledOnce();
  const escenarios = mocks.gate.mock.calls[0]![2] as typeof mocks.escenarios;
  expect(Object.keys(escenarios['as-is.scenario.json']!.elements ?? {}).sort()).toEqual(['Start_A', 'Task_A']);
  expect(dock()!.textContent).toContain('con corrida');
});

it('Run with a label being typed commits it first and waits for that edit too (QA S1 of #507, #431)', async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  mocks.gate.mockImplementation(async (xml: string) => ({ ir: (await parseBpmn(xml)).ir, scenario, warnings: [] }));
  mocks.edicionActiva.mockReturnValue(true);
  // Committing the label is a command, like bpmn-js's `element.updateLabel`.
  mocks.completarEdicion.mockImplementation(() => { mocks.edicionActiva.mockReturnValue(false); mocks.changed(); });
  await click(T.app.ejecutar);
  expect(mocks.completarEdicion).toHaveBeenCalledOnce();
  expect(mocks.gate).not.toHaveBeenCalled();
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(mocks.gate).toHaveBeenCalledOnce();
  expect(dock()!.textContent).toContain('con corrida');
});

it('a failed Run in Model shows in the status bar; in Results it is the card over the map, with Retry (#419, Lote M)', async () => {
  mocks.gate.mockRejectedValue(new Error('E-SIN-START: Process_1: the process has no start event.'));
  await click(T.app.modos.modelar);
  await act(async () => toggleDe('derecha').click());
  await click(T.app.ejecutar);
  expect(container.querySelector('footer.estado [role="alert"].error')?.textContent).toBe(T.app.errorSimular('E-SIN-START: Process_1: the process has no start event.'));
  await click(T.app.modos.resultados);
  const tarjeta = container.querySelector('.c5-tarjeta.error')!;
  expect(tarjeta.textContent).toContain(T.c5.resultados.errorKicker);
  expect(tarjeta.textContent).toContain('E-SIN-START');
  expect(container.querySelector('footer.estado .corrida-fallida')).toBeNull();
  mocks.gate.mockClear();
  await act(async () => [...tarjeta.querySelectorAll('button')].find((b) => b.textContent === T.c5.resultados.reintentar)!.click());
  expect(mocks.gate).toHaveBeenCalledOnce();
});

it('opening a project with unconfigured tasks does not modify its scenarios (#420)', async () => {
  // The demo diagram is parsed first, so the opened one would look like a batch of new nodes.
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  const xml = modelo(['Start_A'], ['Task_A']);
  const doc = { version: 1, id: 'abierto', name: 'Abierto', model: { id: 'Process_semilla', name: 'model.bpmn', xml, revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, model: 'model.bpmn', run: { duration: 60 }, elements: {} } }, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc as unknown as ProjectDocument);
  mocks.exportXml.mockResolvedValue(xml);
  await click(T.app.abrir);
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  await click(T.app.modos.simular);
  expect(container.textContent).toContain('Abierto');
  expect(asIs()).toEqual({});
});

// ---------- Settings dialog: General / Appearance / Shortcuts sections (#407) ----------

/** A `role="tab"` button of the Settings nav, by its visible label. */
function pestanaAjustes(etiqueta: string): HTMLButtonElement {
  const b = [...container.querySelectorAll<HTMLButtonElement>('dialog.ajustes [role="tab"]')].find((x) => x.textContent === etiqueta);
  expect(b, etiqueta).toBeDefined();
  return b!;
}
function panelAjustes(id: 'general' | 'apariencia' | 'atajos'): HTMLElement {
  return container.querySelector<HTMLElement>(`#ajustes-panel-${id}`)!;
}

it('the three tabs of Settings swap the visible panel, General first (#407)', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  // General is the section Settings always opens on.
  expect(pestanaAjustes(T.ajustes.secciones.general).getAttribute('aria-selected')).toBe('true');
  expect(panelAjustes('general').hidden).toBe(false);
  expect(panelAjustes('apariencia').hidden).toBe(true);
  expect(panelAjustes('atajos').hidden).toBe(true);

  await act(async () => { pestanaAjustes(T.ajustes.secciones.apariencia).click(); });
  expect(pestanaAjustes(T.ajustes.secciones.apariencia).getAttribute('aria-selected')).toBe('true');
  expect(pestanaAjustes(T.ajustes.secciones.general).getAttribute('aria-selected')).toBe('false');
  expect(panelAjustes('general').hidden).toBe(true);
  expect(panelAjustes('apariencia').hidden).toBe(false);

  await act(async () => { pestanaAjustes(T.ajustes.secciones.atajos).click(); });
  expect(pestanaAjustes(T.ajustes.secciones.atajos).getAttribute('aria-selected')).toBe('true');
  expect(panelAjustes('apariencia').hidden).toBe(true);
  expect(panelAjustes('atajos').hidden).toBe(false);
  // Hidden, not unmounted: the theme selector is still in the DOM under the panel that just hid.
  expect(selectTema()).not.toBeNull();
});

it('language and density keep working from the General section, and density stays there (#407, QA nit N4)', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  const idioma = selectIdioma();
  await act(async () => { idioma.value = 'es'; idioma.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container.querySelector('dialog.ajustes')!.textContent).toContain(ES.app.ajustes);

  // Scoped to `#ajustes-panel-general`, not just `dialog.ajustes`: a query against the whole
  // dialog would still find the control even if density moved to another panel, and would not
  // catch that regression (QA of #407, N4). The label reads in Spanish now that the language
  // above switched.
  const densidad = panelAjustes('general').querySelector<HTMLSelectElement>(`select[aria-label="${ES.app.densidad}"]`)!;
  expect(densidad).not.toBeNull();
  await act(async () => { densidad.value = 'compacta'; densidad.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container.querySelector('.app')?.getAttribute('data-densidad')).toBe('compacta');
});

it('Appearance still shows the theme selector with its optgroup (#407)', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  await act(async () => { pestanaAjustes(T.ajustes.secciones.apariencia).click(); });
  expect(selectTema()).not.toBeNull();
  expect(selectTema().querySelectorAll('optgroup')).toHaveLength(1);
});

it('Close is still the last button of the dialog and About sits in the header, from every tab (#407)', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  const ultimo = () => [...container.querySelectorAll('dialog.ajustes button')].at(-1)!;
  expect(ultimo().textContent).toBe(T.app.cerrar);
  expect(container.querySelector('.ajustes-encabezado')?.textContent).toContain(T.app.acercaDe);

  await act(async () => { pestanaAjustes(T.ajustes.secciones.atajos).click(); });
  expect(ultimo().textContent).toBe(T.app.cerrar);
  expect(container.querySelector('.ajustes-encabezado')?.textContent).toContain(T.app.acercaDe);
});

// ---------- Impact report: entry points, rows and what they leave behind (#1016) ----------

const impacto = () => container.querySelector<HTMLDialogElement>('dialog.impacto');
async function impactoListo(nombre: string): Promise<void> {
  await vi.waitFor(() => { expect(impacto()?.querySelector('h2')?.textContent).toBe(T.impacto.tituloDe(nombre)); });
  expect(impacto()!.open).toBe(true);
  expect(abiertos()).toBe(1);
}
async function impactoDesdePaleta(nombre: string): Promise<void> {
  await abrirConTeclado();
  await escribir(T.impacto.tituloDe(nombre));
  // «Impact of Billing» finds «Impact of Billing clerk» too: down to the exact one.
  const at = opciones().indexOf(T.impacto.tituloDe(nombre));
  expect(at).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < at; i += 1) await teclaPaleta('ArrowDown');
  await teclaPaleta('Enter');
  await impactoListo(nombre);
}
/** The row button of a list of the report: by its text (an id shown beside the name is left out). */
const filaDeImpacto = (grupo: string, nombre: string): HTMLButtonElement =>
  [...impacto()!.querySelectorAll<HTMLButtonElement>(`[data-seccion="${grupo}"] .impacto-filas > li button`)].find((b) => b.textContent === nombre)!;
async function hotelDeImpacto(): Promise<ProjectDocument> {
  lienzoQueRecuerda();
  const doc = await sipocHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  return doc;
}

it('⌘K offers the impact report of every object but a person or a position, and of every process; not over a dialog, nor on a loose diagram (#1016)', async () => {
  await hotelDeImpacto();
  await abrirConTeclado();
  await escribir(T.impacto.tituloDe('Ben Carter'));
  expect(opciones()).toEqual([]);
  await escribir(T.impacto.tituloDe('Receptionist (day)'));
  expect(opciones()).toEqual([]);
  await escapar(paleta()!);

  await impactoDesdePaleta('Front office');
  await escapar(impacto()!);
  expect(impacto()).toBeNull();
  await impactoDesdePaleta('Billing');
  await escapar(impacto()!);

  // A project of one process has no list of processes: it is offered all the same.
  const uno = await insightsHotelRepository();
  await abrirRepositorio(withProcesses(uno, processesOf(uno).slice(0, 1), { repository: true }));
  await asentarReparse();
  await impactoDesdePaleta(processesOf(uno)[0]!.name);
  await escapar(impacto()!);

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p1016s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  await abrirConTeclado();
  await escribir(T.impacto.titulo);
  expect(opciones()).toEqual([]);
});

it('the impact report opens from the process card, the object card and the catalog panel, and Esc gives the focus back to the button (#1016)', async () => {
  await hotelDeImpacto();
  await abrirFichaDe('billing');
  const enProceso = botonDe(ficha()!, T.impacto.abrir);
  await activar(enProceso);
  await impactoListo('Billing');
  await escapar(impacto()!);
  expect([impacto(), ficha()!.open, abiertos()]).toEqual([null, true, 1]);
  expect(document.activeElement).toBe(enProceso);

  // The object card, over the process card.
  const rol = ficha()!.querySelector<HTMLButtonElement>('[data-seccion="roles"] button')!;
  const nombre = rol.textContent!;
  await activar(rol);
  await fichaObjetoLista(nombre);
  const enObjeto = botonDe(fichaObjeto()!, T.impacto.abrir);
  await activar(enObjeto);
  await impactoListo(nombre);
  await escapar(impacto()!);
  expect([impacto(), fichaObjeto()!.open, abiertos()]).toEqual([null, true, 1]);
  expect(document.activeElement).toBe(enObjeto);
  await escapar(fichaObjeto()!);
  await escapar(ficha()!);

  await abrirCatalogo();
  await elegirEnCatalogo('Front office');
  const buscador = panelCatalogo()!.querySelector<HTMLInputElement>('input[type="search"]')!;
  teclear(buscador, 'Front');
  const enPanel = botonDe(panelCatalogo()!, T.impacto.abrir);
  await activar(enPanel);
  await impactoListo('Front office');
  await escapar(impacto()!);
  expect([impacto(), panelCatalogo()!.open, abiertos(), buscador.value]).toEqual([null, true, 1, 'Front']);
  expect(document.activeElement).toBe(enPanel);
});

it('a row of the impact report leads to the canvas and to the map; the unsaved canvas is in the report (#1016)', async () => {
  const doc = await hotelDeImpacto();
  // Renamed on the canvas and not saved.
  const sinGuardar = doc.model.xml.replace('name="Verify booking"', 'name="Renamed under it"');
  expect(sinGuardar).not.toBe(doc.model.xml);
  const lienzo = mocks.exportXml.getMockImplementation()!;
  mocks.exportXml.mockImplementation(async () => sinGuardar);
  await impactoDesdePaleta('Front office');
  expect(filaDeImpacto('elements', 'Renamed under it')).toBeDefined();
  mocks.exportXml.mockImplementation(lienzo);
  await escapar(impacto()!);

  await impactoDesdePaleta('Front office');
  mocks.seleccionar.mockClear();
  await activar(filaDeImpacto('elements', 'Greet guest'));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Greet', { centrar: true }); });
  expect([impacto(), abiertos(), pestanaActual()]).toEqual([null, 0, 0]);

  // A row of another process switches to it.
  await impactoDesdePaleta('Front office');
  await activar(filaDeImpacto('elements', 'Close the stay'));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Close', { centrar: true }); });
  expect([impacto(), pestanaActual()]).toEqual([null, processesOf(doc).findIndex((p) => p.slug === 'check-out')]);

  await impactoDesdePaleta('Billing');
  await activar(impacto()!.querySelector<HTMLButtonElement>('[data-seccion="maps"] .impacto-filas > li button')!);
  await vi.waitFor(() => { expect(mocks.mapaCanvas?.mapa.id).toBeDefined(); });
  expect([impacto(), abiertos()]).toEqual([null, 0]);
});

it('from ⌘K a card opens over the report, without its own «Impact», and closing it returns to the row (#1016)', async () => {
  await hotelDeImpacto();
  await impactoDesdePaleta('Front office');
  const fila = filaDeImpacto('objects', 'Receptionist');
  await activar(fila);
  await fichaObjetoLista('Receptionist');
  expect(botonDe(fichaObjeto()!, T.impacto.abrir)).toBeUndefined();
  await escapar(fichaObjeto()!);
  expect([impacto()!.open, abiertos()]).toEqual([true, 1]);
  expect(document.activeElement).toBe(fila);

  const proceso = filaDeImpacto('processes', 'Check-out');
  await activar(proceso);
  await fichaLista();
  expect(ficha()!.querySelector('select')!.value).toBe('check-out');
  expect(botonDe(ficha()!, T.impacto.abrir)).toBeUndefined();
  await escapar(ficha()!);
  expect([impacto()!.open, abiertos()]).toEqual([true, 1]);
  expect(document.activeElement).toBe(proceso);
});

it('a report opened from a card gives its place to what a row opens: that dialog alone (#1016)', async () => {
  await hotelDeImpacto();
  await abrirFichaDe('check-in');
  await activar(botonDe(ficha()!.querySelector('[data-seccion="roles"]')!, 'Receptionist'));
  await fichaObjetoLista('Receptionist');
  await activar(botonDe(fichaObjeto()!, T.impacto.abrir));
  await impactoListo('Receptionist');
  await activar(impacto()!.querySelector<HTMLButtonElement>('[data-seccion="processes"] .impacto-filas > li button')!);
  await fichaLista();
  expect([impacto(), fichaObjeto(), abiertos()]).toEqual([null, null, 1]);
  // The card alone offers its report again.
  expect(botonDe(ficha()!, T.impacto.abrir)).toBeDefined();
  await activar(botonDe(ficha()!, T.impacto.abrir));
  await impactoListo(processesOf(await sipocHotelRepository()).find((p) => p.slug === ficha()!.querySelector('select')!.value)!.name);

  // To an object's card, and to the catalog panel for an object without one.
  await escapar(impacto()!);
  await activar(botonDe(ficha()!, T.impacto.abrir));
  await vi.waitFor(() => { expect(impacto()!.querySelector('[data-seccion="maps"]')).not.toBeNull(); });
  await escapar(impacto()!);
  await escapar(ficha()!);
  expect(abiertos()).toBe(0);
});

it('a row followed from a report over the catalog panel says what is typed and not added before it goes (#1016)', async () => {
  await hotelDeImpacto();
  await abrirCatalogo();
  await elegirEnCatalogo('5 × 5');
  const nivel = campoCatalogo(T.catalogo.panel.escala.nuevoProbabilidad);
  teclear(nivel, 'Half typed');
  await activar(botonDe(panelCatalogo()!, T.impacto.abrir));
  await impactoListo('5 × 5');

  await activar(filaDeImpacto('elements', 'Verify booking'));
  await vi.waitFor(() => { expect(panelCatalogo()!.open).toBe(true); });
  expect([impacto(), abiertos(), nivel.value]).toEqual([null, 1, 'Half typed']);
  expect(panelCatalogo()!.textContent).toContain(T.catalogo.panel.sinGuardar(T.catalogo.panel.escala.probabilidad, '5 × 5'));

  // Asked again, it is discarded and the row is followed.
  await activar(botonDe(panelCatalogo()!, T.impacto.abrir));
  await impactoListo('5 × 5');
  mocks.seleccionar.mockClear();
  await activar(filaDeImpacto('elements', 'Verify booking'));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Verify', { centrar: true }); });
  expect([impacto(), panelCatalogo(), abiertos()]).toEqual([null, null, 0]);
});

it('a row of a report over the SIPOC view takes every dialog with it (#1016)', async () => {
  await hotelDeImpacto();
  await abrirSipocDe('check-in');
  const fila = columnaSipoc('tasks').closest('.sipoc-tabla')!.querySelector<HTMLButtonElement>('[data-seccion="suppliers"] .sipoc-filas button')!;
  const nombre = fila.textContent!;
  await activar(fila);
  await fichaObjetoLista(nombre);
  await activar(botonDe(fichaObjeto()!, T.impacto.abrir));
  await impactoListo(nombre);
  await activar(impacto()!.querySelector<HTMLButtonElement>('[data-seccion="processes"] .impacto-filas > li button')!);
  await fichaLista();
  expect([impacto(), sipoc(), fichaObjeto(), abiertos()]).toEqual([null, null, null, 1]);
});

it('the export of the impact report downloads what is shown, named after the subject (#1016)', async () => {
  const doc = await hotelDeImpacto();
  await impactoDesdePaleta('Front office');
  mocks.descargar.mockClear();
  await activar(botonDe(impacto()!, T.sipoc.exportarCsv));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  expect(mocks.descargar.mock.calls[0]![1]).toBe(`${doc.name} ${T.impacto.titulo} Front office.csv`);
  await activar(botonDe(impacto()!, T.fichaProceso.exportarXlsx));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
  expect(mocks.descargar.mock.calls[1]![1]).toBe(`${doc.name} ${T.impacto.titulo} Front office.xlsx`);
});

// ---------- Command palette, ⌘K (#410) ----------

const paleta = () => container.querySelector<HTMLDialogElement>('dialog.paleta-comandos');
const campoPaleta = () => paleta()!.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const opciones = () => [...paleta()!.querySelectorAll('[role="option"]')].map((o) => o.querySelector('.nombre')!.textContent);
const modoActivo = () => container.querySelector('.modo.activo')!.textContent;
async function abrirConTeclado(init: KeyboardEventInit = { metaKey: true }): Promise<void> {
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', cancelable: true, ...init })); });
}
async function escribir(texto: string): Promise<void> {
  const campo = campoPaleta();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, texto);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function teclaPaleta(key: string): Promise<void> {
  await act(async () => { campoPaleta().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}

it('⌘K finds an element by name; ↓ Enter selects and centres it and focuses the canvas, which Results keeps on screen (#410, Lote M)', async () => {
  await click(T.app.modos.resultados);
  await abrirConTeclado();
  expect(paleta()?.open).toBe(true);
  expect(document.activeElement).toBe(campoPaleta());
  await escribir('rev');
  expect(opciones()).toEqual(['Revisar']);
  const fila = paleta()!.querySelector('[role="option"]')!;
  expect(campoPaleta().getAttribute('aria-activedescendant')).toBe(fila.id);
  // One row: ↓ wraps around to it.
  await teclaPaleta('ArrowDown');
  await teclaPaleta('Enter');
  expect(paleta()).toBeNull();
  expect(mocks.seleccionar).toHaveBeenCalledWith('Task_1', { centrar: true });
  expect(mocks.enfocar).toHaveBeenCalled();
  expect(modoActivo()).toBe(T.app.modos.resultados);
});

it('the palette lists no elements with an empty query, and picks a scenario, a mode or an action (#410)', async () => {
  await abrirConTeclado({ ctrlKey: true });
  expect(opciones()).not.toContain('Revisar');
  expect(opciones()).toEqual(expect.arrayContaining(['AS-IS', 'TO-BE 3 cashiers', T.app.modos.resultados, T.atajos.guardar,
    T.c5.validarRutas, T.c5.compararConEscenario('TO-BE 3 cashiers')]));
  expect(opciones()).not.toContain('Compare');
  await escribir('to-be');
  await teclaPaleta('Enter');
  expect(container.querySelector('footer.estado')!.textContent).toContain('TO-BE 3 cashiers');
  expect(modoActivo()).toBe(T.app.modos.simular);

  await abrirConTeclado();
  await escribir(T.app.modos.resultados);
  await teclaPaleta('Enter');
  expect(modoActivo()).toBe(T.app.modos.resultados);

  // Validate paths lost its mode: ⌘K takes it to Model with the toggle on.
  await abrirConTeclado();
  await escribir(T.c5.validarRutas);
  await teclaPaleta('Enter');
  expect(modoActivo()).toBe(T.app.modos.modelar);
  expect(container.querySelector('.c5-validar-rutas')!.getAttribute('aria-pressed')).toBe('true');

  await abrirConTeclado();
  await escribir(T.atajos.guardar);
  expect(opciones()[0]).toBe(T.atajos.guardar);
  await teclaPaleta('Enter');
  expect(session.saveProject).toHaveBeenCalledOnce();
});

it('Esc closes the palette and gives the focus back; the bar button opens it; not over Settings (#410)', async () => {
  const engranaje = porEtiqueta(T.app.ajustes);
  engranaje.focus();
  await abrirConTeclado();
  await teclaPaleta('ArrowUp');
  await teclaPaleta('Escape');
  expect(paleta()).toBeNull();
  expect(document.activeElement).toBe(engranaje);

  await act(async () => container.querySelector<HTMLButtonElement>('.buscador-boton')!.click());
  expect(paleta()?.open).toBe(true);
  await teclaPaleta('Escape');

  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true })); });
  await abrirConTeclado();
  expect(paleta()).toBeNull();
});

it('in the browser ⌘K from the detached window opens nothing: the main window cannot take the focus (#410, QA of #438)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  const enfocarPrincipal = vi.spyOn(window, 'focus').mockImplementation(() => {});
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    await act(async () => {
      hijo.dispatchEvent(new (hijo as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true }));
    });
    expect(paleta()).toBeNull();
    expect(enfocarPrincipal).not.toHaveBeenCalled();
  } finally {
    abrir.mockRestore();
    enfocarPrincipal.mockRestore();
    marco.remove();
  }
});

// ---------- Seams of Lote C: the map feeds Settings → Shortcuts and the palette ----------

it('Settings → Shortcuts lists every entry of the map the web app announces, with this platform\'s keys', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  await act(async () => { pestanaAjustes(T.ajustes.secciones.atajos).click(); });
  const texto = panelAjustes('atajos').textContent!;
  // jsdom reports no platform, so the keys print as Ctrl+…; ⌘N and the modes stay desktop-only.
  expect(texto).toContain(T.atajos.derecha);
  expect(texto).toContain('Ctrl+Shift+P');
  expect(texto).toContain(T.atajos.deshacer);
  expect(texto).not.toContain(T.atajos['modo:simular']);
  expect(texto).not.toContain(T.atajos.nuevo);
});

it('the palette\'s actions are the map\'s entries, labelled with their keys, and run the same handlers', async () => {
  await abrirConTeclado();
  await escribir(T.atajos.derecha);
  const fila = paleta()!.querySelector('[role="option"]')!;
  expect(fila.querySelector('.nombre')!.textContent).toBe(T.atajos.derecha);
  expect(fila.querySelector('kbd')!.textContent).toBe('Ctrl+Shift+P');
  await teclaPaleta('Enter');
  expect(container.querySelector('.app')!.classList.contains('sin-panel')).toBe(true);
});

it('Settings resets to General when the dialog closes, whichever way it closes (#407, QA must-fix S4)', async () => {
  await act(async () => porEtiqueta(T.app.ajustes).click());
  await act(async () => { pestanaAjustes(T.ajustes.secciones.atajos).click(); });
  expect(panelAjustes('atajos').hidden).toBe(false);

  const dialog = container.querySelector<HTMLDialogElement>('dialog.ajustes')!;
  // jsdom's `close()` stub (above, LILA-381) only flips `.open`; a real `<dialog>` also dispatches
  // a `close` event on every closing path — Esc, the form's own `method="dialog"` submit, and
  // `cerrarDialogo()` alike — which is what `Ajustes.tsx`'s listener reacts to. Dispatching it here
  // exercises that listener the way any of those three paths would in a real browser.
  await act(async () => { dialog.close(); dialog.dispatchEvent(new Event('close')); });
  expect(dialog.open).toBe(false);

  await act(async () => porEtiqueta(T.app.ajustes).click());
  expect(pestanaAjustes(T.ajustes.secciones.general).getAttribute('aria-selected')).toBe('true');
  expect(panelAjustes('general').hidden).toBe(false);
  expect(panelAjustes('atajos').hidden).toBe(true);
});

it('roots, labels and unnamed flows stay out; lanes, flows and annotations are found by type or text in Spanish (#410, QA of #438)', async () => {
  localStorage.setItem('lila.idioma', 'es');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await abrirConTeclado();
  await escribir('carril');
  expect(opciones()).toEqual(['Ventas']);
  await escribir('flujo');
  expect(opciones()).toEqual(['Sí']);
  await escribir('llamar');
  expect(opciones()).toEqual(['Llamar al cliente']);
  for (const fuera of ['raíz', 'plano', 'flow_2']) {
    await escribir(fuera);
    expect(opciones(), fuera).toEqual([]);
  }
});

it('↑ from the first row wraps to the last and ↓ back to the first; a click picks a row (#410)', async () => {
  await abrirConTeclado();
  const filas = () => [...paleta()!.querySelectorAll('[role="option"]')];
  const activa = () => campoPaleta().getAttribute('aria-activedescendant');
  expect(activa()).toBe(filas()[0]!.id);
  await teclaPaleta('ArrowUp');
  expect(activa()).toBe(filas().at(-1)!.id);
  expect(filas().at(-1)!.getAttribute('aria-selected')).toBe('true');
  await teclaPaleta('ArrowDown');
  expect(activa()).toBe(filas()[0]!.id);
  const resultados = filas().find((f) => f.querySelector('.nombre')!.textContent === T.app.modos.resultados)!;
  await act(async () => { (resultados as HTMLElement).click(); });
  expect(paleta()).toBeNull();
  expect(modoActivo()).toBe(T.app.modos.resultados);
});

it('Enter that confirms an IME composition does not pick a row (#410)', async () => {
  await abrirConTeclado();
  await act(async () => { campoPaleta().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); });
  expect(paleta()?.open).toBe(true);
});

it('the palette does not open while a file operation holds the app (#410, QA of #438)', async () => {
  const pending = deferred<ProjectDocument | null>(); vi.mocked(session.openProject).mockReturnValueOnce(pending.promise);
  await click(T.app.abrir);
  expect(container.querySelector('.zona-modelo')?.hasAttribute('inert')).toBe(true);
  await abrirConTeclado();
  await act(async () => container.querySelector<HTMLButtonElement>('.buscador-boton')!.click());
  expect(paleta()).toBeNull();
  await act(async () => pending.resolve(null));
  await abrirConTeclado();
  expect(paleta()?.open).toBe(true);
});

// --- #455: modelling without simulating ---

/** A message intermediate catch event: correct BPMN, outside the simulated subset (E-NOSOP). */
const CON_MENSAJE = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x"><bpmn:process id="Process_mensaje" isExecutable="false">
<bpmn:startEvent id="Start_A"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
<bpmn:intermediateCatchEvent id="Msg_1" name="Wait"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing><bpmn:messageEventDefinition id="Def_1"/></bpmn:intermediateCatchEvent>
<bpmn:endEvent id="End_A"><bpmn:incoming>F2</bpmn:incoming></bpmn:endEvent>
<bpmn:sequenceFlow id="F1" sourceRef="Start_A" targetRef="Msg_1"/><bpmn:sequenceFlow id="F2" sourceRef="Msg_1" targetRef="End_A"/>
</bpmn:process></bpmn:definitions>`;
// Model: over the canvas; Simulate and Results: next to «Scenario ▾» (QA of #603).
const chipsDelLienzo = () => [...container.querySelectorAll('.zona-modelo .chips-validacion .chip, .c5-subbarra .chips-validacion .chip')].map((c) => c.textContent);

it('an unsupported construct is a warning in Model, an error in Simulate, and only Run fails (#455)', async () => {
  await click(T.app.modos.modelar);
  await reparsear(CON_MENSAJE);
  // No error while modelling: the unsupported construct is a warning, and so is what follows from
  // it (#722: the end behind it is E-INALCANZABLE because the parser left Msg_1 out of the graph).
  expect(chipsDelLienzo()).toEqual([T.app.avisos(2)]);
  const marcadores = (mocks.validacion.mock.calls.at(-1)![0] as { marcadores: Map<string, { nivel: string; mensajes: string[] }> }).marcadores;
  expect([...marcadores.keys()]).toEqual(['Msg_1', 'End_A']);
  expect(marcadores.get('Msg_1')).toEqual({ nivel: 'aviso', mensajes: [expect.stringContaining('not supported by the simulator')] });
  expect(marcadores.get('End_A')).toEqual({ nivel: 'aviso', mensajes: ['End_A: the node is not reachable from any start event.'] });

  await click(T.app.modos.simular);
  expect(chipsDelLienzo()).toEqual([T.app.errores(2)]);

  // Run goes through the gate with this model, and the gate's E-NOSOP (pinned for real in
  // `simulationGate.test.ts`) stops it before the Worker.
  mocks.gate.mockRejectedValueOnce(new Error('E-NOSOP: Msg_1'));
  await click(T.app.ejecutar);
  expect(mocks.gate.mock.calls.at(-1)![0]).toContain('Msg_1');
  expect(mocks.worker).not.toHaveBeenCalled();
  expect(container.textContent).toContain('E-NOSOP: Msg_1');
});

// ---------- Structural errors while editing (#722) ----------

/** A valid start → task → end, plus `extra` inside the process. */
const conExtra = (extra: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x"><bpmn:process id="Process_722" isExecutable="false">
<bpmn:startEvent id="Start_A"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
<bpmn:task id="Task_A" name="Prepare"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
<bpmn:endEvent id="End_A"><bpmn:incoming>F2</bpmn:incoming></bpmn:endEvent>
<bpmn:sequenceFlow id="F1" sourceRef="Start_A" targetRef="Task_A"/><bpmn:sequenceFlow id="F2" sourceRef="Task_A" targetRef="End_A"/>
${extra}</bpmn:process></bpmn:definitions>`;
const ultimaValidacion = () => mocks.validacion.mock.calls.at(-1)![0] as { errores: number; avisos: number; marcadores: Map<string, { nivel: string; mensajes: string[] }> };

it('a task no flow reaches is an error while editing, named by its name, without running (#722)', async () => {
  await click(T.app.modos.modelar);
  await reparsear(conExtra(''));
  expect(ultimaValidacion().errores).toBe(0);
  expect(container.querySelector('.chip.error')).toBeNull();

  await reparsear(conExtra('<bpmn:task id="Activity_14428r5" name="Review order"/>'));
  // The canvas chip, the status bar's count and the marker on the task: all before any Run.
  expect(chipsDelLienzo()).toContain(T.app.errores(1));
  expect(container.querySelector('.estado')?.textContent ?? container.textContent).toContain(T.app.errores(1));
  expect([...ultimaValidacion().marcadores]).toEqual([
    ['Activity_14428r5', { nivel: 'error', mensajes: ['Review order (Activity_14428r5): the node is not reachable from any start event.'] }],
  ]);
  expect(mocks.gate).not.toHaveBeenCalled();
  expect(mocks.worker).not.toHaveBeenCalled();

  // QA of #722: with a warning listed first, «1 error» still goes to the unreachable task and
  // «1 warning» to the task with the warning.
  await act(async () => { mocks.problemas = [{ ruta: 'elements.Task_A', mensaje: 'no parameters', severidad: 'warning' }]; mocks.scenarioChange(); });
  expect(chipsDelLienzo()).toEqual([T.app.errores(1), T.app.avisos(1)]);
  await click(T.app.errores(1));
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Activity_14428r5');
  await click(T.app.avisos(1));
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_A');
  await act(async () => { mocks.problemas = []; mocks.scenarioChange(); });

  // In Simulate it is the same error (the panel's own list is pinned in `ScenarioPanel.test.tsx`
  // and `modeloEnVivo.test.ts`: this suite mocks the panel).
  await click(T.app.modos.simular);
  expect(chipsDelLienzo()).toEqual([T.app.errores(1)]);

  // Connecting it clears the error with the next reparse.
  await reparsear(conExtra(''));
  expect(ultimaValidacion().errores).toBe(0);
});

it('what flow never reaches by design is not flagged: boundary timer, annotation, data object (#722)', async () => {
  await click(T.app.modos.modelar);
  await reparsear(conExtra(`<bpmn:boundaryEvent id="Limit" attachedToRef="Task_A"><bpmn:outgoing>F3</bpmn:outgoing><bpmn:timerEventDefinition id="TD"/></bpmn:boundaryEvent>
<bpmn:endEvent id="End_Late"><bpmn:incoming>F3</bpmn:incoming></bpmn:endEvent><bpmn:sequenceFlow id="F3" sourceRef="Limit" targetRef="End_Late"/>
<bpmn:textAnnotation id="Note"><bpmn:text>note</bpmn:text></bpmn:textAnnotation><bpmn:association id="Assoc" sourceRef="Task_A" targetRef="Note"/>
<bpmn:dataObjectReference id="Data" dataObjectRef="DO"/><bpmn:dataObject id="DO"/>`));
  expect(ultimaValidacion().errores).toBe(0);
  expect([...ultimaValidacion().marcadores.keys()]).not.toEqual(expect.arrayContaining(['Limit', 'End_Late', 'Note', 'Data']));
});

it('the Bizagi sample A.3.0 shows its unreachable tasks on import, by name (#722)', async () => {
  const { readFileSync } = await import('node:fs');
  const a30 = readFileSync('examples/bizagi-exports/bizagi-miwg-A.3.0-roundtrip.bpmn', 'utf8');
  await click(T.app.modos.modelar);
  await reparsear(a30);
  const mensajes = [...ultimaValidacion().marcadores.values()].flatMap((m) => m.mensajes);
  const inalcanzables = mensajes.filter((m) => m.endsWith('the node is not reachable from any start event.'));
  expect(inalcanzables).toHaveLength(5);
  // Named, with the id behind: none is the bare `_<uuid>: …` Run used to print.
  for (const m of inalcanzables) expect(m).toMatch(/^.+ \(_[0-9a-f-]{36}\): the node/);
  // In Model they follow the two unsupported boundary events that cause them (warnings, #455)…
  expect(chipsDelLienzo()).toEqual([T.app.avisos(ultimaValidacion().avisos)]);
  expect(ultimaValidacion().avisos).toBeGreaterThanOrEqual(7);
  // …and in Simulate they are the errors Run raises.
  await click(T.app.modos.simular);
  expect(ultimaValidacion().errores).toBe(7);
});

it('boundary events and the lane wait for a fitting selection, and say which (#456)', async () => {
  await click(T.app.modos.modelar);
  const borde = figuras().find((b) => b.textContent!.startsWith(T.paleta.figuras.bordeTemporizador))!;
  expect(borde.disabled).toBe(true);
  expect(borde.title).toBe(T.paleta.requiereActividad(T.paleta.figuras.bordeTemporizador));
  const carril = figuras().find((b) => b.textContent!.startsWith(T.paleta.figuras.carril))!;
  expect(carril.disabled).toBe(true);
  expect(carril.title).toBe(T.paleta.requiereContenedor(T.paleta.figuras.carril));
  expect(carril.draggable).toBe(false);
  // The rest of the palette is not held back by the selection.
  expect(figuras().find((b) => b.title === T.paleta.figuras.tareaManual)!.disabled).toBe(false);
});

// ---------- Align and distribute (#453) ----------

it('the canvas group aligns and distributes when bpmn-js would move something; keys and ⌘K too, in Model only (#453)', async () => {
  const boton = (id: AtajoId) => container.querySelector<HTMLButtonElement>(`.alinear-grupo button[aria-label="${T.atajos[id as keyof typeof T.atajos]}"]`)!;
  const seleccionar = async (alinear: boolean, distribuir: boolean) => { mocks.alineable.mockReturnValue({ alinear, distribuir }); await act(async () => mocks.seleccionCambio()); };
  const altShift = (letra: string) => ({ key: letra, code: `Key${letra}`, altKey: true, shiftKey: true });
  // Simulate: no group, the keys stay the browser's and ⌘K offers nothing to align.
  await seleccionar(true, true);
  expect(container.querySelector('.alinear-grupo')).toBeNull();
  expect(await pulsar(svgLienzo(), altShift('T'))).toBe(false);
  await abrirConTeclado();
  await escribir(T.atajos.alinearArriba);
  expect(opciones()).toEqual([]);
  await teclaPaleta('Escape');
  expect(mocks.alinear).not.toHaveBeenCalled();

  await click(T.app.modos.modelar);
  await seleccionar(false, false);
  expect(boton('alinearArriba').disabled).toBe(true);
  await seleccionar(true, false);
  expect(boton('alinearArriba').disabled).toBe(false);
  expect(boton('distribuirHorizontal').disabled).toBe(true);
  await seleccionar(true, true);
  expect(boton('distribuirHorizontal').disabled).toBe(false);
  await act(async () => boton('alinearArriba').click());
  expect(mocks.alinear).toHaveBeenLastCalledWith('top');
  // ⌥⇧H on a Mac types «Ó»: the key is matched by its position. It never reaches the canvas:
  // bpmn-js's token simulation toggles on a T with any modifier and would lock it.
  const alLienzo = vi.fn();
  svgLienzo().addEventListener('keydown', alLienzo);
  expect(await pulsar(svgLienzo(), { key: 'Ó', code: 'KeyH', altKey: true, shiftKey: true })).toBe(true);
  expect(mocks.alinear).toHaveBeenLastCalledWith('horizontal');
  expect(await pulsar(svgLienzo(), altShift('T'))).toBe(true);
  expect(mocks.alinear).toHaveBeenLastCalledWith('top');
  expect(alLienzo).not.toHaveBeenCalled();
  await abrirConTeclado();
  await escribir(T.atajos.distribuirVertical);
  expect(opciones()).toEqual([T.atajos.distribuirVertical]);
  await teclaPaleta('Enter');
  expect(mocks.alinear).toHaveBeenLastCalledWith('vertical');
  // Aligning, but nothing to distribute: the palette offers only the first.
  await seleccionar(true, false);
  await abrirConTeclado();
  await escribir(T.atajos.distribuirVertical);
  expect(opciones()).toEqual([]);
});

// ---------- Simulate dock (#394) ----------

const divisorDock = () => container.querySelector<HTMLElement>('.divisor-dock[role="separator"]')!;

it('a run from Simulate lands in Results; the table keeps its tab and its collapsed state (Lote M)', async () => {
  // The startup reparse (150 ms) bumps the revision and would make a run stale mid-test: wait it
  // out first, like «valida antes del Worker…» (#494).
  await esperarReparse();
  // No table outside Results.
  expect(dock()).toBeNull();
  await click(T.app.modos.resultados);
  // Before any run: the card invites to simulate, on the map.
  expect(container.querySelector('.c5-tarjeta')!.textContent).toContain(T.c5.resultados.vacioTitulo('AS-IS'));
  await act(async () => mocks.dock!.onPestana('log'));
  expect(await pulsar(document.body, mod('j'))).toBe(true);
  expect(conClase('sin-dock')).toBe(true);
  expect(dock()!.dataset['plegada']).toBe('true');
  await click(T.app.modos.simular);
  await click(T.app.ejecutar);
  expect(modoActivo()).toBe(T.app.modos.resultados);
  expect(container.querySelector('.c5-tarjeta')).toBeNull();
  // A collapsed table stays collapsed: the summary and the map are what the run opens on.
  expect(conClase('sin-dock')).toBe(true);
  expect(dock()!.dataset['pestana']).toBe('log');
  expect(container.querySelector('[data-mock="resumen"]')).not.toBeNull();
  expect(JSON.parse(localStorage.getItem('lila.paneles')!).resultados.dock).toBe(false);
});

it('picking a task in the table selects and centres it on the canvas (Lote M)', async () => {
  mocks.worker.mockResolvedValue(conCuello('Task_Preparar'));
  await ejecutarTrasReparse();
  await act(async () => mocks.dock!.onSeleccionar(mocks.dock!.corrida!.result.bottlenecks[0]!.elementId));
  expect(mocks.seleccionar).toHaveBeenCalledWith('Task_Preparar', { centrar: true });
});

it('the table divider resizes it by drag and arrows, remembers the height and collapses it with Enter (#394)', async () => {
  await click(T.app.modos.resultados);
  const alto = () => appEl().style.getPropertyValue('--dock-alto');
  expect(alto()).toBe('240px');
  expect(divisorDock().getAttribute('aria-orientation')).toBe('horizontal');
  expect(divisorDock().getAttribute('aria-controls')).toBe(dock()!.id);
  // Dragging up makes it taller; the limits are 120 and the window height minus 360 (jsdom: 768).
  expect(window.innerHeight).toBe(768);
  const puntero = (tipo: string, clientY: number) => act(async () => {
    divisorDock().dispatchEvent(new MouseEvent(tipo, { bubbles: true, clientY, clientX: 5, button: 0 }));
  });
  await puntero('pointerdown', 600); await puntero('pointermove', 500);
  expect(alto()).toBe('340px');
  await puntero('pointermove', -2000);
  expect(alto()).toBe('408px');
  expect(divisorDock().getAttribute('aria-valuemax')).toBe('408');
  await puntero('pointermove', 2000); await puntero('pointerup', 2000);
  expect(alto()).toBe('120px');
  expect(localStorage.getItem('lila.dockAlto')).toBe('120');
  // ArrowUp moves the divider up: a taller dock, 16 px a step. Left and right do nothing here.
  expect(await pulsar(divisorDock(), { key: 'ArrowUp' })).toBe(true);
  expect(alto()).toBe('136px');
  expect(await pulsar(divisorDock(), { key: 'ArrowLeft' })).toBe(false);
  expect(localStorage.getItem('lila.dockAlto')).toBe('136');
  await remontar();
  expect(alto()).toBe('136px');
  localStorage.setItem('lila.dockAlto', '5');
  await remontar();
  expect(alto()).toBe('120px');
  // Enter collapses it (the divider stays to bring it back).
  await click(T.app.modos.resultados);
  await pulsar(divisorDock(), { key: 'Enter' });
  expect(conClase('sin-dock')).toBe(true);
  expect(divisorDock()).not.toBeNull();
  await act(async () => { divisorDock().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(conClase('sin-dock')).toBe(false);
});

it('the table is remembered: collapsed in Results stays collapsed after a trip to Model, and its tab too (#394)', async () => {
  await click(T.app.modos.resultados);
  await act(async () => mocks.dock!.onPestana('avisos'));
  await pulsar(document.body, mod('j'));
  expect(conClase('sin-dock')).toBe(true);
  await click(T.app.modos.modelar);
  // Only Results draws it.
  expect(dock()).toBeNull();
  expect(container.querySelector('.divisor-dock')).toBeNull();
  expect(conClase('sin-dock')).toBe(false);
  await click(T.app.modos.resultados);
  expect(conClase('sin-dock')).toBe(true);
  await pulsar(document.body, mod('j'));
  expect(dock()!.dataset['pestana']).toBe('avisos');
  await remontar();
  await click(T.app.modos.resultados);
  expect(conClase('sin-dock')).toBe(false);
  localStorage.setItem('lila.paneles', JSON.stringify({ resultados: { dock: false } }));
  await remontar();
  await click(T.app.modos.resultados);
  expect(conClase('sin-dock')).toBe(true);
});

it('⌘J toggles the table in Results only, and the palette offers it there (#394)', async () => {
  await click(T.app.modos.resultados);
  expect(etiqueta(atajoPorId('dock'), false)).toBe('Ctrl+J');
  expect(await pulsar(svgLienzo(), { key: 'j', ctrlKey: true })).toBe(true);
  expect(conClase('sin-dock')).toBe(true);
  expect(await pulsar(document.body, mod('j'))).toBe(true);
  expect(conClase('sin-dock')).toBe(false);
  await abrirConTeclado();
  await escribir(T.atajos.dock);
  expect(opciones()).toEqual([T.atajos.dock]);
  await teclaPaleta('Enter');
  expect(conClase('sin-dock')).toBe(true);
  await click(T.app.modos.modelar);
  await pulsar(document.body, mod('j'));
  expect(JSON.parse(localStorage.getItem('lila.paneles')!).modelar.dock).toBe(true);
  await abrirConTeclado();
  await escribir(T.atajos.dock);
  expect(opciones()).toEqual([]);
});

/** Plays a window resize to `alto` px (jsdom's `innerHeight` is a plain writable property). */
async function altoDeVentana(alto: number): Promise<void> {
  await act(async () => { Object.defineProperty(window, 'innerHeight', { value: alto, configurable: true, writable: true }); window.dispatchEvent(new Event('resize')); });
}

it('the dock never takes the canvas: its height is bounded by the window, saved or resized (QA of #394)', async () => {
  const alto = () => appEl().style.getPropertyValue('--dock-alto');
  try {
    localStorage.setItem('lila.dockAlto', '640');
    await altoDeVentana(1200);
    await remontar();
    await click(T.app.modos.resultados);
    expect(alto()).toBe('640px');
    // 1280×800, 1024×768, 1024×600 and Electron's 360 px floor: at least ~160 px of canvas stays.
    for (const [ventana, esperado] of [[800, 440], [768, 408], [600, 240], [360, 120]] as const) {
      await altoDeVentana(ventana);
      expect(alto(), String(ventana)).toBe(`${esperado}px`);
      expect(divisorDock().getAttribute('aria-valuenow'), String(ventana)).toBe(String(esperado));
    }
    // The saved preference is kept: a taller window gives it back.
    expect(localStorage.getItem('lila.dockAlto')).toBe('640');
    await altoDeVentana(1200);
    expect(alto()).toBe('640px');
    // Restoring a saved 640 into a small window draws it bounded too.
    await altoDeVentana(600);
    await remontar();
    await click(T.app.modos.resultados);
    expect(alto()).toBe('240px');
  } finally {
    await altoDeVentana(768);
  }
});

it('the View menu lists the table in Results only; collapsing it with the focus inside sends the focus to its divider (QA of #394)', async () => {
  await click(T.app.modos.resultados);
  const item = () => container.querySelector<HTMLButtonElement>('.menu-vista > div > [data-region="dock"]');
  expect(item()!.textContent).toContain(T.app.regiones.dock);
  await act(async () => item()!.click());
  expect(conClase('sin-dock')).toBe(true);
  await act(async () => item()!.click());
  expect(conClase('sin-dock')).toBe(false);
  // Focus on the table's header, ⌘J: collapsed, the header stays, and so does the focus.
  const boton = dock()!.querySelector('button')!;
  await act(async () => boton.focus());
  await pulsar(document.activeElement!, mod('j'));
  expect(conClase('sin-dock')).toBe(true);
  expect(document.activeElement).toBe(boton);
  await click(T.app.modos.modelar);
  expect(item()).toBeNull();
  // Outside Simulate ⌘J / Ctrl+J is not taken: the browser keeps it (Downloads).
  expect(await pulsar(document.body, { key: 'j', ctrlKey: true })).toBe(false);
});

it('a failed run opens the table on Warnings (QA of #394)', async () => {
  await click(T.app.modos.resultados);
  await act(async () => mocks.dock!.onPestana('log'));
  mocks.gate.mockRejectedValueOnce(new Error('E-NOSOP: Task_1'));
  await click(T.app.ejecutar);
  expect(dock()!.dataset['pestana']).toBe('avisos');
});

// ---------- the open project changed on disk (#539) ----------

/**
 * Mounts the app again on a session that has the desktop's `onExternalChange`/`reload`; `avisar`
 * plays main's watcher reporting a change Lila did not make.
 */
async function montarConVigilancia(): Promise<{ avisar: () => Promise<void>; reload: ReturnType<typeof vi.fn> }> {
  let avisar: () => void = () => {};
  const reload = vi.fn();
  session = { ...session, onExternalChange: (cb: () => void) => { avisar = cb; return () => {}; }, reload } as unknown as ProjectSessionStore;
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await click(T.app.modos.simular);
  return { avisar: async () => { await act(async () => { avisar(); await new Promise((r) => setTimeout(r, 0)); }); }, reload };
}
const avisoCambioExterno = () => [...container.querySelectorAll('[role="alert"]')].find((n) => n.textContent?.includes(T.app.cambioExterno));

it('a change on disk with nothing unsaved reloads, keeping the mode, the process and the scenario on screen (#539)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  lienzoQueRecuerda();
  await nuevoProcesoConNombre('Cobro');
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  await abrirEscenarios();
  await act(async () => { filaRail(T.proyecto.escenarioToBe).click(); });
  // An agent renames the second process's diagram through the CLI.
  const deFuera: ProjectDocument = { ...guardado, processes: guardado.processes!.map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replace('name="Cobro"', 'name="Cobro por agente"') } })) };
  reload.mockResolvedValue(deFuera);

  await avisar();
  // The reload parses the BPMN for real: wait for it to put the second process back on the canvas.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(mocks.abrir.mock.calls.at(-1)![0]).toContain('name="Cobro por agente"');
  });

  expect(reload).toHaveBeenCalledOnce();
  expect(avisoCambioExterno()).toBeUndefined();
  expect(pestanasProceso().map((b) => b.textContent)).toEqual([T.app.proyectoDemo, 'Cobro']);
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  expect(container.querySelector('.estado')!.textContent).toContain(T.proyecto.escenarioToBe);
  expect(modoActivo()).toBe(T.app.modos.simular); // Still in Simulate.
  // Reloaded is saved: nothing asks before closing.
  expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([false]);
});

it('#948: a reload that does not draw is taken back, and one that does is not', async () => {
  const { avisar, reload } = await montarConVigilancia();
  const undoOpen = vi.fn();
  Object.assign(session, { undoOpen });
  const doc = proyecto('p2', 'Outside') as ProjectDocument;
  const [setDirty, dibujado] = [vi.mocked(session.setDirty!), mocks.abrir.mock.calls.length];
  reload.mockResolvedValueOnce({ ...doc, model: { ...doc.model, xml: '<broken' } });
  await avisar();
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); expect(undoOpen).toHaveBeenCalledOnce(); });
  expect(container.querySelector('[role="alert"].error')).not.toBeNull();
  expect(container.textContent).not.toContain('Outside');
  expect(setDirty.mock.calls.at(-1)).toEqual([false]);
  reload.mockResolvedValueOnce(doc);
  await avisar();
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); expect(container.textContent).toContain('Outside'); });
  expect(mocks.abrir.mock.calls.length).toBeGreaterThan(dibujado);
  expect(undoOpen).toHaveBeenCalledOnce();
});

it('#948: a save says once which attached file it could not write, by its name and its document', async () => {
  const [bytes, entry] = ['a'.repeat(64), `attachments/${'a'.repeat(64)}.pdf`];
  const doc = { ...hotelTables(), catalog: [{ type: 'document', id: 'constructor', name: 'Check-in form', revision: 1,
    attachment: { file: entry, name: 'form.pdf', mediaType: 'application/pdf', size: 1, sha256: bytes } }] } as ProjectDocument;
  const report = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [entry], attachmentsDamaged: [] };
  await abrirRepositorio(doc);
  await esperarReparse();
  vi.mocked(session.saveProject).mockImplementation(async (saved, options) => { options?.onReport?.(report); return saved; });
  const alerta = () => container.querySelector('[role="alert"].error')?.textContent ?? '';
  await click(T.app.guardar);
  expect(alerta()).toContain(T.app.adjuntosNoIncluidos('"form.pdf" ("Check-in form")'));
  expect(container.textContent).toContain(T.app.guardado);
  await click(T.app.guardar);
  expect(alerta()).toBe('');
});

it('#1043: a reload with the tables open reads their rows again', async () => {
  const { avisar, reload } = await montarConVigilancia();
  const lienzo = lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await act(async () => { [...vistaTablas()!.querySelectorAll<HTMLElement>('[role="tab"]')].at(-1)!.click(); });
  const filas = () => [...vistaTablas()!.querySelectorAll('tbody tr[data-fila] th')].map((th) => th.textContent);
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); expect(filas()).toContain('Greet guest'); });
  const doc = hotelTables();
  reload.mockResolvedValue({ ...doc, model: { ...doc.model, xml: doc.model.xml.replace('name="Greet guest"', 'name="Greet outside"') } });
  await avisar();
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); expect(filas()).toContain('Greet outside'); });
  expect(lienzo.xml()).toContain('Greet outside');
  expect(filas()).not.toContain('Greet guest');
});

it('#1043: a reload keeps the open cell when the process is still there, though it loads the first one before; gone, its rows go', async () => {
  const { avisar, reload } = await montarConVigilancia();
  lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  await act(async () => { pestanasProceso().find((b) => b.textContent === 'Billing')!.click(); });
  const espera = async (comprobar: () => void): Promise<void> => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); comprobar(); }, { timeout: 5000 });
  await espera(() => { expect(pestanasProceso().find((b) => b.textContent === 'Billing')!.getAttribute('aria-current')).toBe('true'); });
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  await act(async () => { [...vistaTablas()!.querySelectorAll<HTMLElement>('[role="tab"]')].at(-1)!.click(); });
  const procesos = () => [...new Set([...vistaTablas()!.querySelectorAll('tbody tr[data-fila]')].map((f) => f.firstElementChild!.textContent))];
  await espera(() => { expect(procesos()).toEqual(['billing']); });
  // A slow second load: the first process stays on the canvas long enough to be read.
  const abrir = mocks.abrir.getMockImplementation()!;
  mocks.abrir.mockImplementation(async (xml: string) => { if (xml.includes('Process_Billing')) await new Promise((r) => setTimeout(r, 200)); return abrir(xml); });
  const celda = [...vistaTablas()!.querySelectorAll<HTMLElement>('tbody tr[data-fila] [role="rowheader"]')][0]!;
  await act(async () => { celda.focus(); });
  await act(async () => { celda.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })); });
  const campo = vistaTablas()!.querySelector('.tabla-editor');
  expect(campo).not.toBeNull();
  const cargas = mocks.abrir.mock.calls.length;
  reload.mockResolvedValue(hotelTables());
  await avisar();
  await espera(() => { expect(mocks.abrir.mock.calls.length).toBe(cargas + 2); });
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  expect(procesos()).toEqual(['billing']);
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBe(campo);
  const doc = hotelTables();
  reload.mockResolvedValue({ ...doc, processes: doc.processes!.filter((p) => p.slug !== 'billing') });
  const elemento = vi.fn(() => undefined);
  mocks.elemento = elemento;
  await act(async () => {
    await avisar();
    await new Promise((r) => setTimeout(r, 300));
    // The other process is on the canvas and React has not painted it: the old row still takes the key.
    expect(procesos()).toEqual(['billing']);
    elemento.mockClear();
    const vieja = [...vistaTablas()!.querySelectorAll<HTMLElement>('tbody tr[data-fila]')][1]!.querySelectorAll<HTMLElement>('[data-celda]')[[...vistaTablas()!.querySelectorAll('thead th')].findIndex((h) => h.textContent!.startsWith('Name'))]!;
    vieja.focus();
    vieja.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(elemento).not.toHaveBeenCalled();
  mocks.elemento = undefined;
  await espera(() => { expect(procesos()).toEqual(['check-in']); });
  expect(vistaTablas()!.querySelector('.tabla-editor')).toBeNull();
});

it('with unsaved changes it asks: «Keep mine» keeps them, «Reload» reads the file again (#539)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  reload.mockResolvedValue(null);
  await act(async () => mocks.scenarioChange({ version: 1, name: 'AS-IS editado' }));
  expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([true]);

  await avisar();
  const aviso = avisoCambioExterno();
  expect(aviso).toBeDefined();
  expect(reload).not.toHaveBeenCalled();
  const botones = [...aviso!.querySelectorAll('button')];
  expect(botones.map((b) => b.textContent)).toEqual([T.app.recargarCambioExterno, T.app.mantenerMios]);
  expect(botones.every((b) => b.type === 'button')).toBe(true); // Reachable and pressed by keyboard.

  await click(T.app.mantenerMios);
  expect(avisoCambioExterno()).toBeUndefined();
  expect(mocks.enfocar).toHaveBeenCalledOnce(); // The button went away: the focus goes to the canvas.
  expect(reload).not.toHaveBeenCalled();
  expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([true]);

  await avisar();
  await click(T.app.recargarCambioExterno);
  expect(reload).toHaveBeenCalledOnce();
  expect(avisoCambioExterno()).toBeUndefined();
  expect(mocks.enfocar).toHaveBeenCalledTimes(2);
  // `null`: the file is gone from disk; the store already took it off the recents.
  expect(container.textContent).toContain(T.app.errorRecienteAusente);
});

it('an automatic reload gives the focus back to the canvas only if it had it (#539)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  reload.mockImplementation(async () => vi.mocked(session.saveProject).mock.calls.at(-1)?.[0] ?? null);
  await click(T.app.guardar);
  const svg = container.querySelector<SVGSVGElement>('.djs-container svg')!;
  mocks.enfocar.mockClear();

  await act(async () => svg.focus());
  expect(document.activeElement).toBe(svg);
  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(mocks.enfocar).toHaveBeenCalledOnce();
  });
  expect(reload).toHaveBeenCalledOnce();

  // With the focus elsewhere (a field, a button) a reload leaves it to the user.
  await act(async () => porEtiqueta(T.procesos.nuevo).focus());
  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(reload).toHaveBeenCalledTimes(2);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  expect(mocks.enfocar).toHaveBeenCalledOnce();
});


it('an automatic reload selects the same element again in the new import (QA of #539)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  reload.mockImplementation(async () => vi.mocked(session.saveProject).mock.calls.at(-1)?.[0] ?? null);
  await click(T.app.guardar);
  // The canvas reported `Task_TomarPedido` selected (the properties panel shows it).
  mocks.seleccionados = [{ id: 'Task_TomarPedido' }];
  await act(async () => { mocks.onSeleccion('Task_TomarPedido'); });
  mocks.abrir.mockClear();
  mocks.seleccionar.mockClear();

  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(mocks.seleccionar).toHaveBeenCalledWith(['Task_TomarPedido']);
  });
  expect(reload).toHaveBeenCalledOnce();
  // After the import, against its new elements: `Modeler.abrir` cleared the old selection, and
  // `seleccionar` finds the id in the reloaded diagram (or does nothing when it is gone).
  expect(mocks.abrir.mock.invocationCallOrder[0]!).toBeLessThan(mocks.seleccionar.mock.invocationCallOrder[0]!);

  // Several selected (`onSeleccion` says none, #568): all of them, in one selection.
  mocks.seleccionados = [{ id: 'Task_TomarPedido' }, { id: 'Task_Preparar' }];
  await act(async () => { mocks.onSeleccion(null); });
  mocks.seleccionar.mockClear();
  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(mocks.seleccionar).toHaveBeenCalledWith(['Task_TomarPedido', 'Task_Preparar']);
  });
  expect(mocks.seleccionar).toHaveBeenCalledOnce();

  // Nothing selected before: nothing is selected after.
  mocks.seleccionados = [];
  await act(async () => { mocks.onSeleccion(null); });
  mocks.seleccionar.mockClear();
  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(reload).toHaveBeenCalledTimes(3);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(mocks.seleccionar).not.toHaveBeenCalled();
});

it('after «Keep mine», a save refused with E-CAMBIO-EXTERNO offers «Reload» next to the error (#568)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  reload.mockResolvedValue(null);
  await act(async () => mocks.scenarioChange({ version: 1, name: 'AS-IS editado' }));
  await avisar();
  await click(T.app.mantenerMios);
  expect(avisoCambioExterno()).toBeUndefined();
  // The next save meets the disk's guard, as before there was a watcher.
  vi.mocked(session.saveProject).mockRejectedValueOnce(new Error(T.almacen.errorCambioExterno('pedido.lila')));
  await click(T.app.guardar);
  const error = [...container.querySelectorAll('footer.estado [role="alert"].error')].find((n) => n.textContent?.startsWith('E-CAMBIO-EXTERNO'));
  expect(error).toBeDefined();
  const recargar = [...error!.querySelectorAll('button')];
  expect(recargar.map((b) => [b.textContent, b.type])).toEqual([[T.app.recargarCambioExterno, 'button']]);
  expect(reload).not.toHaveBeenCalled();
  await act(async () => recargar[0]!.click());
  expect(reload).toHaveBeenCalledOnce();
  // The reload took the error's place (here the file is gone from disk).
  expect(container.textContent).not.toContain('E-CAMBIO-EXTERNO');
  expect(container.textContent).toContain(T.app.errorRecienteAusente);
  // Another error has no such button.
  vi.mocked(session.saveProject).mockRejectedValueOnce(new Error('E-ARCHIVO-OCUPADO: boom'));
  await click(T.app.guardar);
  expect(container.querySelector('footer.estado [role="alert"].error button')).toBeNull();
});

it('the status bar shows the seed of the run on screen, not only the scenario\'s (QA of #539)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  const pedido = decodeLila(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila')));
  const nombre = 'as-is.scenario.json';
  const escenario = pedido.scenarios[nombre] as { run: Record<string, unknown> };
  expect(escenario.run.seed).toBe(42);
  // An agent ran AS-IS with `--seed 7` (short, so the test stays fast) and saved the run.
  const entradas = { ...escenario, run: { ...escenario.run, seed: 7, duration: 600, warmup: 0, replications: 1 } };
  const { ir: irPedido } = await parseBpmn(pedido.model.xml, { scenarios: Object.values(pedido.scenarios) });
  const result = simulate(irPedido, entradas as unknown as Parameters<typeof simulate>[1], { log: false });
  const corrida = { id: 'run-agente', scenarioName: nombre, result,
    inputs: { modelRevision: pedido.model.revision, scenarioRevision: pedido.scenarioRevisions[nombre] ?? 0, xml: pedido.model.xml, scenario: entradas } };
  reload.mockResolvedValue({ ...pedido, runs: [corrida] });

  await avisar();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(container.querySelector('.estado')!.textContent).toContain(T.app.semilla('7'));
  });
  expect(container.querySelector('.estado')!.textContent).not.toContain(T.app.semilla('42'));
});

// ---------- a reparse that lands late (#973) ----------

describe('a read of the canvas that lands when its document is no longer open is discarded (#973)', () => {
  const ESCENARIO = 'as-is.scenario.json';
  const pasar = (ms: number) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
  /** The canvas of `lienzoQueRecuerda` whose export answers `ms` later, with the diagram there was when it was asked. */
  function lienzoLento(ms: number): { ms: number; dibujar: (xml: string) => Promise<void> } {
    const lienzo = { ms, dibujar: async (xml: string) => { enLienzo = xml; await act(async () => mocks.changed()); } };
    let enLienzo = modelo([], []);
    mocks.abrir.mockImplementation(async (xml: string) => { enLienzo = xml; return true; });
    mocks.exportXml.mockImplementation(async () => {
      const xml = enLienzo;
      if (lienzo.ms > 0) await new Promise((r) => { setTimeout(r, lienzo.ms); });
      return xml;
    });
    return lienzo;
  }
  /** One version of the same project on disk, all with the same ids and model revision, with a saved run of `seed`. */
  async function version(tareas: string[], seed: number): Promise<ProjectDocument> {
    const pasos = ['Start_A', ...tareas, 'End_A'];
    const xml = modelo(['Start_A'], tareas).replace('</bpmn:process>', `${pasos.slice(1)
      .map((id, i) => `<bpmn:sequenceFlow id="Flow_${i}" sourceRef="${pasos[i]}" targetRef="${id}"/>`).join('')}</bpmn:process>`);
    const escenario = { version: 1, name: 'AS-IS', model: 'model.bpmn', run: { start: '2026-01-05T08:00:00Z', duration: 60, seed: 42 }, resources: {}, elements: {} };
    const entradas = { ...escenario, run: { ...escenario.run, seed } };
    const result = simulate((await parseBpmn(xml)).ir, entradas as unknown as Parameters<typeof simulate>[1], { log: false });
    return { version: 1, id: 'fuera', name: `Version ${seed}`, model: { id: 'Process_semilla', name: 'model.bpmn', xml, revision: 3 },
      scenarios: { [ESCENARIO]: escenario }, scenarioRevisions: {},
      runs: [{ id: `run-${seed}`, scenarioName: ESCENARIO, result, inputs: { modelRevision: 3, scenarioRevision: 0, xml, scenario: entradas } }] };
  }
  const LARGA = () => version(['Task_A', 'Task_Extra'], 7);
  const CORTA = () => version(['Task_A'], 8);

  it.each([['the longer version first', LARGA, CORTA], ['the shorter version first', CORTA, LARGA]])('two reloads with the reparse of the first still running, %s', async (_orden, una, otra) => {
    const [primera, segunda] = [await una(), await otra()];
    const { avisar, reload } = await montarConVigilancia();
    await pasar(200);
    lienzoLento(500);
    reload.mockResolvedValueOnce(primera).mockResolvedValueOnce(segunda);
    await avisar();
    await pasar(250); // The reparse of the first version has read the canvas and waits.
    await avisar();
    expect(container.textContent).toContain(segunda.name);
    await pasar(900);

    expect(reload).toHaveBeenCalledTimes(2);
    expect(asIs()).toEqual({});
    expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([false]);
    // Its last saved run is the one shown.
    expect(container.querySelector('.estado')!.textContent).toContain(T.app.semilla(segunda.name.split(' ')[1]!));
    // And another change outside reloads at once: nothing is unsaved.
    reload.mockResolvedValueOnce(primera);
    await avisar();
    expect(avisoCambioExterno()).toBeUndefined();
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it('two reloads one right after the other end with the second', async () => {
    const { avisar, reload } = await montarConVigilancia();
    const [A, B] = [await LARGA(), await CORTA()];
    const lenta = deferred<ProjectDocument>();
    lienzoLento(300);
    reload.mockReturnValueOnce(lenta.promise).mockResolvedValueOnce(B);
    await avisar();
    await avisar(); // The first still holds the lock: looked at again 500 ms later.
    await act(async () => lenta.resolve(A));
    await pasar(1500);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain(B.name);
    expect(asIs()).toEqual({});
    expect(vi.mocked(session.setDirty!).mock.calls.at(-1)).toEqual([false]);
  });

  /** Two processes with the same BPMN id and revision: only the load tells them apart. */
  async function abrirDos(): Promise<void> {
    const doc = repositorio([{ slug: 'uno', name: 'Uno' }, { slug: 'dos', name: 'Dos' }]);
    const model = (tareas: string[]) => ({ id: 'Process_semilla', name: 'model.bpmn', xml: modelo(['Start_A'], tareas), revision: 0 });
    await abrirRepositorio({ ...doc, model: model(['Task_A']), processes: [{ ...doc.processes![0]!, model: model(['Task_B']) }] });
    await click(T.app.modos.simular);
    await pasar(200);
  }

  it('a reparse running when the process on the canvas changes does not reach the other process', async () => {
    const lienzo = lienzoLento(0);
    await abrirDos();
    lienzo.ms = 600;
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Nueva']));
    await pasar(200); // That reparse waits for its export; the switch reads the canvas at once.
    lienzo.ms = 0;
    await act(async () => pestanasProceso()[1]!.click());
    await pasar(900);
    expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
    expect(asIs()).toEqual({});
  });

  it('a task drawn right before leaving its process is seeded there, once, and saved', async () => {
    const lienzo = lienzoLento(0);
    await abrirDos();
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Nueva']));
    await act(async () => pestanasProceso()[1]!.click()); // Well within the 150 ms of the reparse.
    expect(asIs()).toEqual({});
    await pasar(200);
    expect(asIs()).toEqual({});
    await act(async () => pestanasProceso()[0]!.click());
    await pasar(200);
    const semilla = { Task_Nueva: { processingTime: { type: 'constant', value: 60 } } };
    expect(asIs()).toEqual(semilla);
    await click(T.app.guardar);
    const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
    expect(guardado.scenarios[ESCENARIO]!['elements']).toEqual(semilla);
    expect(guardado.scenarioRevisions[ESCENARIO]).toBe(1);
  });

  it('the seeding is kept when the reparse lands while the process is being left', async () => {
    const lienzo = lienzoLento(0);
    await abrirDos();
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Nueva']));
    lienzo.ms = 400;
    // The switch reads the canvas for 400 ms; the reparse starts meanwhile and answers first.
    await act(async () => pestanasProceso()[1]!.click());
    lienzo.ms = 0;
    await pasar(800);
    await act(async () => pestanasProceso()[0]!.click());
    await pasar(200);
    expect(asIs()).toEqual({ Task_Nueva: { processingTime: { type: 'constant', value: 60 } } });
  });

  it('of two quick edits the last one stays, although the first reparse ends later', async () => {
    const lienzo = lienzoLento(0);
    await abrirDos();
    lienzo.ms = 600;
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Uno']));
    await pasar(200);
    lienzo.ms = 0;
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Dos']));
    await pasar(900);
    expect(Object.keys(asIs())).toEqual(['Task_Dos']);
  });

  it('Run waiting for the reparse of a process does not run the one it is left for', async () => {
    const lienzo = lienzoLento(0);
    await abrirDos();
    await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Nueva']));
    await click(T.app.ejecutar);
    await act(async () => pestanasProceso()[1]!.click());
    await pasar(300);
    expect(mocks.gate).not.toHaveBeenCalled();
    expect(modoActivo()).toBe(T.app.modos.simular);
  });

  it('a recovery copy being read when the process changes is not written with the two mixed, and is made again', async () => {
    const puente = puenteRecuperacion(null);
    vi.useFakeTimers();
    const avanzar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    try {
      const lienzo = lienzoLento(0);
      await montar();
      const doc = repositorio([{ slug: 'uno', name: 'Uno' }, { slug: 'dos', name: 'Dos' }]);
      const model = (tarea: string) => ({ id: 'Process_semilla', name: 'model.bpmn', xml: modelo(['Start_A'], [tarea]), revision: 1 });
      await abrirRepositorio({ ...doc, model: { ...model('Task_A'), revision: 0 }, processes: [{ ...doc.processes![0]!, model: model('Task_B') }] });
      await avanzar(200);
      await lienzo.dibujar(modelo(['Start_A'], ['Task_A', 'Task_Nueva']));
      await avanzar(4500);
      lienzo.ms = 1000;
      await avanzar(700); // The copy is waiting for the canvas.
      lienzo.ms = 0;
      await act(async () => pestanasProceso()[1]!.click());
      await avanzar(1000);
      expect(puente.writeRecovery).not.toHaveBeenCalled();
      await avanzar(5000);
      expect(puente.writeRecovery).toHaveBeenCalledOnce();
      const copia = decodeLila(puente.writeRecovery.mock.calls[0]![0] as Uint8Array);
      expect(copia.model.xml).toContain('Task_Nueva');
      expect(copia.processes![0]!.model.xml).toContain('Task_B');
    } finally { vi.useRealTimers(); }
  });
});

// ---------- Lote M, C5: results on the map, Space, compare from a duplicate ----------

it('Space plays and pauses the tokens on the Results map, never while typing, on a button, or outside Results (Lote M)', async () => {
  await esperarReparse();
  // Outside Results Space is not taken.
  expect(await pulsar(document.body, { key: ' ', code: 'Space' })).toBe(false);
  await click(T.app.ejecutar);
  expect(modoActivo()).toBe(T.app.modos.resultados);
  // The time bar is on the map from the start: one key, no click.
  const tiempo = () => container.querySelector<HTMLElement>('[data-mock="tiempo"]')!;
  expect(tiempo().dataset['reproduciendo']).toBe('false');
  expect(await pulsar(document.body, { key: ' ', code: 'Space' })).toBe(true);
  expect(tiempo().dataset['reproduciendo']).toBe('true');
  // On a focused button Space is the button's own key.
  const capa = container.querySelector<HTMLButtonElement>('.c5-capas button')!;
  expect(await pulsar(capa, { key: ' ', code: 'Space' })).toBe(false);
  expect(await pulsar(selectIdioma(), { key: ' ', code: 'Space' })).toBe(false);
  expect(tiempo().dataset['reproduciendo']).toBe('true');
  expect(await pulsar(svgLienzo(), { key: ' ', code: 'Space' })).toBe(true);
  expect(tiempo().dataset['reproduciendo']).toBe('false');
  // The «Tokens» layer off takes the bar away, and Space with it.
  await click(T.c5.resultados.tokens);
  expect(container.querySelector('[data-mock="tiempo"]')).toBeNull();
  expect(await pulsar(document.body, { key: ' ', code: 'Space' })).toBe(false);
});

it('Duplicate + Simulate opens the copy compared with the scenario it came from; Close comparison goes back to the map (#581, design 06)', async () => {
  await esperarReparse();
  await abrirEscenarios();
  await act(async () => { [...container.querySelectorAll<HTMLButtonElement>('.c5-escenario-acciones button')].find((b) => b.textContent === T.c5.escenario.duplicar)!.click(); });
  const campo = container.querySelector<HTMLInputElement>('.c5-escenario-campo')!;
  teclear(campo, 'TO-BE');
  await act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  // Duplicate leaves Results for Simulate (the copy is made to be changed): here we are already.
  expect(modoActivo()).toBe(T.app.modos.simular);
  await click(T.app.ejecutar);
  // The copy ran; AS-IS had no run, so it is simulated for the comparison (same seed: its own).
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); });
  expect(mocks.gate.mock.calls.map((c) => c[1])).toEqual(['as-is (copy).scenario.json', 'as-is.scenario.json']);
  expect(modoActivo()).toBe(T.app.modos.resultados);
  expect(container.querySelector('[data-mock="comparar"]')!.textContent).toBe('AS-IS vs TO-BE');
  expect(conClase('sin-panel')).toBe(true);
  expect(dock()).toBeNull();
  // A second run of the copy does not reopen a comparison that was closed.
  await click(`${T.c5.comparar.cerrar} ✕`);
  expect(container.querySelector('[data-mock="comparar"]')).toBeNull();
  expect(dock()).not.toBeNull();
  await click(T.app.ejecutar);
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 50); }); });
  expect(container.querySelector('[data-mock="comparar"]')).toBeNull();
});

it('a side that fails to run shows its card with «Fix it in Simulate» instead of looping (design 06)', async () => {
  await esperarReparse();
  await click(T.app.ejecutar);
  mocks.gate.mockRejectedValue(new Error('E-SIN-RECURSO: Task_1'));
  await compararCon('TO-BE 3 cashiers');
  const tarjeta = container.querySelector('.c5-tarjeta.error')!;
  expect(tarjeta.textContent).toContain(T.c5.comparar.errorTitulo('TO-BE 3 cashiers'));
  expect(tarjeta.textContent).toContain('E-SIN-RECURSO');
  // Tried once: no retry loop.
  expect(mocks.gate.mock.calls.filter((c) => c[1] === 'to-be-3-cajeros.scenario.json')).toHaveLength(1);
  await act(async () => [...tarjeta.querySelectorAll('button')].find((b) => b.textContent === T.c5.comparar.corregir)!.click());
  expect(modoActivo()).toBe(T.app.modos.simular);
  expect(container.querySelector('.c5-escenario-boton')!.textContent).toContain('TO-BE 3 cashiers');
});

it('reopening a project puts each base scenario before the ones that extend it, and opens on the base (#581)', async () => {
  const xml = seedModelXml();
  const parsed = await parseBpmn(xml);
  // The engine stores scenarios sorted by file name: the copy first.
  const doc: ProjectDocument = { version: 1, id: 'orden', name: 'Orden', model: { id: parsed.ir.id, name: 'model.bpmn', xml, revision: 0 },
    scenarios: {
      'as-is (copy).scenario.json': { version: 1, name: 'TO-BE', extends: 'as-is.scenario.json' },
      'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn', run: { duration: 60 }, elements: {} },
    }, scenarioRevisions: {}, runs: [] };
  vi.mocked(session.openProject).mockResolvedValueOnce(doc);
  await click(T.app.abrir);
  await click(T.app.modos.simular);
  expect(container.querySelector('.c5-escenario-boton')!.textContent).toContain('AS-IS');
  await abrirEscenarios();
  expect([...container.querySelectorAll('.c5-escenario-fila .c5-escenario-nombre')].map((n) => n.firstChild!.textContent)).toEqual(['AS-IS', 'TO-BE']);
});

it('cancelling the run of a comparison side leaves a card with Retry, not «Simulating…» forever (QA of #603)', async () => {
  await esperarReparse();
  await click(T.app.ejecutar);
  const colgada = deferred<typeof done>();
  mocks.worker.mockReturnValueOnce(colgada.promise);
  await compararCon('TO-BE 3 cashiers');
  expect(container.querySelector('.c5-tarjeta')!.textContent).toContain(T.c5.comparar.simulando('TO-BE 3 cashiers'));
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.c5-tarjeta button')].find((b) => b.textContent === T.app.cancelar)!.click());
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 50); }); });
  const tarjeta = container.querySelector('.c5-tarjeta')!;
  expect(tarjeta.textContent).toContain(T.c5.comparar.cancelada('TO-BE 3 cashiers'));
  const llamadas = mocks.gate.mock.calls.length;
  await act(async () => [...tarjeta.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === T.c5.resultados.reintentar)!.click());
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); });
  expect(mocks.gate.mock.calls.length).toBe(llamadas + 1);
  expect(container.querySelector('[data-mock="comparar"]')!.textContent).toBe('AS-IS vs TO-BE 3 cashiers');
});

it('a comparison side that finishes while the person is in another mode leaves them there (QA of #603)', async () => {
  await esperarReparse();
  await click(T.app.ejecutar);
  const lenta = deferred<typeof done>();
  mocks.worker.mockReturnValueOnce(lenta.promise);
  await compararCon('TO-BE 3 cashiers');
  await click(T.app.modos.modelar);
  await act(async () => { lenta.resolve(done); await new Promise((listo) => { setTimeout(listo, 50); }); });
  expect(modoActivo()).toBe(T.app.modos.modelar);
});

it('the Duplicate of the panel header (C1) also records the copy\'s origin: its first run opens compared (QA of #603)', async () => {
  await esperarReparse();
  await act(async () => mocks.duplicarPanel('as-is (copy).scenario.json', { version: 1, name: 'AS-IS (copy)', extends: 'as-is.scenario.json' }));
  await click(T.app.ejecutar);
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); });
  expect(mocks.gate.mock.calls.map((c) => c[1])).toEqual(['as-is (copy).scenario.json', 'as-is.scenario.json']);
  expect(container.querySelector('[data-mock="comparar"]')!.textContent).toBe('AS-IS vs AS-IS (copy)');
});

it('«▶ Simulate» and ⌘↩ go to the first problem in the panel while the panel counts errors, and run otherwise (Lote M, C1)', async () => {
  await esperarReparse();
  await act(async () => mocks.panel.onConteoProblemas!(2));
  expect(container.querySelector('.ejecutar .c5-insignia')!.textContent).toBe('2');
  await click(T.app.modos.modelar);
  await act(async () => container.querySelector<HTMLButtonElement>('.ejecutar')!.click());
  expect(mocks.gate).not.toHaveBeenCalled();
  expect(modoActivo()).toBe(T.app.modos.simular);
  expect(mocks.panel.irAlProblema).toBe(1);
  await pulsar(document.body, mod('Enter'));
  expect(mocks.panel.irAlProblema).toBe(2);
  expect(mocks.gate).not.toHaveBeenCalled();
  // The panel's own «▶ Simulate» runs through the shell; with no problems the bar runs too.
  await act(async () => mocks.panel.onConteoProblemas!(0));
  expect(container.querySelector('.ejecutar .c5-insignia')).toBeNull();
  await act(async () => { mocks.panel.onSimular!(); });
  expect(mocks.gate).toHaveBeenCalledOnce();
});

it('the badge of «▶ Simulate» counts only the errors (E-*) while the panel is not mounted; warnings still run (Lote M, C1)', async () => {
  await click(T.app.modos.modelar);
  await click(T.app.pestanas.propiedades);
  await act(async () => {
    mocks.problemas = [
      { ruta: 'elements.Task_1', mensaje: 'sin duración', severidad: 'warning' },
      { ruta: 'run.duration', mensaje: 'falta parada', severidad: 'error' },
    ];
    mocks.scenarioChange();
  });
  expect(container.querySelector('.ejecutar .c5-insignia')!.textContent).toBe('1');
  await act(async () => {
    mocks.problemas = [{ ruta: 'elements.Task_1', mensaje: 'sin duración', severidad: 'warning' }];
    mocks.scenarioChange();
  });
  expect(container.querySelector('.ejecutar .c5-insignia')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.ejecutar')!.click());
  expect(mocks.gate).toHaveBeenCalledOnce();
});

it('the panel acknowledging the jump clears it, and Alt+n from Model opens Simulate on step n (Lote M, C1)', async () => {
  await act(async () => mocks.panel.onConteoProblemas!(1));
  await pulsar(document.body, mod('Enter'));
  expect(mocks.panel.irAlProblema).toBe(1);
  await act(async () => mocks.panel.onProblemaAtendido!());
  expect(mocks.panel.irAlProblema).toBeNull();
  await click(T.app.modos.modelar);
  await click(T.app.pestanas.propiedades);
  expect(await pulsar(document.body, { key: '5', code: 'Digit5', altKey: true })).toBe(true);
  expect(modoActivo()).toBe(T.app.modos.simular);
  expect((mocks.panel as { pasoPedido?: string }).pasoPedido).toBe('calendars');
});

it('in Simulate the panel draws its steps in the full-width sub-bar; elsewhere it gets no slot (Lote M, C6)', async () => {
  await click(T.app.modos.simular);
  const ranura = mocks.panel.barraPasos;
  expect(ranura).toBeInstanceOf(HTMLElement);
  expect(ranura!.closest('.c5-subbarra')).not.toBeNull();
  // Next to «Scenario ▾», after its separator, inside the main window.
  expect(container.querySelector('.c5-subbarra .c6-separador')).not.toBeNull();
  expect(container.contains(ranura!)).toBe(true);
  await click(T.app.modos.modelar);
  expect(mocks.panel.barraPasos).toBeNull();
  expect(container.querySelector('.c6-ranura-pasos')).toBeNull();
});

it('in Simulate the panel stays mounted behind Properties, and picking a step brings its tab back (Lote M, C6)', async () => {
  await click(T.app.modos.simular);
  await click(T.app.pestanas.propiedades);
  const simulacion = container.querySelector<HTMLElement>('aside .simulacion');
  expect(simulacion).not.toBeNull();
  expect(simulacion!.hidden).toBe(true);
  expect(mocks.panel.barraPasos).toBeInstanceOf(HTMLElement);
  await act(async () => mocks.panel.onElegirPaso!());
  expect(container.querySelector<HTMLElement>('aside .simulacion')!.hidden).toBe(false);
});

it('Alt+n in the main window opens Simulate on step n while the panel is detached (Lote M, C6; QA of #604)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  try {
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(mocks.panel.enVentana).toBe(true);
    await click(T.app.modos.modelar);
    expect(await pulsar(document.body, { key: '3', code: 'Digit3', altKey: true })).toBe(true);
    expect(modoActivo()).toBe(T.app.modos.simular);
    expect(mocks.panel.pasoPedido).toBe('routes');
    // The floating panel still draws the main window's sub-bar steps in Simulate (design 1a).
    expect(container.contains(mocks.panel.barraPasos!)).toBe(true);
    await act(async () => (mocks.panel as { onPasoAtendido?: () => void }).onPasoAtendido!());
    // Already in Simulate: the shell asks again, the panel (in its window) moves.
    expect(await pulsar(document.body, { key: '5', code: 'Digit5', altKey: true })).toBe(true);
    expect(mocks.panel.pasoPedido).toBe('calendars');
    // Inside a field of the main window the key is the field's (⌥2 types «@» on macOS).
    await act(async () => (mocks.panel as { onPasoAtendido?: () => void }).onPasoAtendido!());
    const campo = document.createElement('input');
    container.append(campo);
    expect(await pulsar(campo, { key: '2', code: 'Digit2', altKey: true })).toBe(false);
    expect(mocks.panel.pasoPedido).toBeNull();
    campo.remove();
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('the panel remounts on the step it was on: detaching, docking and coming back from Results (Lote M, C6; QA of #605)', async () => {
  const marco = document.createElement('iframe');
  document.body.append(marco);
  const hijo = marco.contentWindow!;
  vi.spyOn(hijo, 'close').mockImplementation(() => {});
  const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
  try {
    await click(T.app.modos.simular);
    await act(async () => mocks.panel.onPasoVisible!('resources'));
    await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
    expect(mocks.panel.enVentana).toBe(true);
    expect(mocks.panel.pasoInicial).toBe('resources');
    await act(async () => mocks.panel.onPasoVisible!('calendars'));
    const acoplar = [...hijo.document.querySelectorAll('button')].find((b) => b.textContent === T.app.acoplar)!;
    await act(async () => { acoplar.dispatchEvent(new (hijo as unknown as typeof globalThis).MouseEvent('click', { bubbles: true })); });
    expect(mocks.panel.enVentana).toBe(false);
    expect(mocks.panel.pasoInicial).toBe('calendars');
    await click(T.app.modos.resultados);
    await click(T.app.modos.simular);
    expect(mocks.panel.pasoInicial).toBe('calendars');
  } finally {
    abrir.mockRestore();
    marco.remove();
  }
});

it('Simulate shows the step\'s hint over the canvas; Model and Results do not (Lote M, C6, design 1a)', async () => {
  await click(T.app.modos.simular);
  await act(async () => mocks.panel.onPasoVisible!('routes'));
  const chip = container.querySelector('.zona-modelo .c6-chip-lienzo');
  expect(chip?.textContent).toBe(`${T.c6.pasoLienzo(3)}${T.c6.pistasLienzo.routes}`);
  await click(T.app.modos.modelar);
  expect(container.querySelector('.c6-chip-lienzo')).toBeNull();
});

it('the Resources hint mentions lanes only when the diagram has some, never the pool (Lote M, C7)', async () => {
  await click(T.app.modos.simular);
  await act(async () => mocks.panel.onPasoVisible!('resources'));
  // Sample order has pools and no lane (the mocked canvas may have published some earlier).
  await act(async () => publicarCarriles([]));
  const chip = (): string | null | undefined => container.querySelector('.zona-modelo .c6-chip-lienzo')?.textContent;
  expect(chip()).toBe(`${T.c6.pasoLienzo(4)}${T.c6.pistasLienzo.resources}`);
  expect(T.c6.pistasLienzo.resources).not.toMatch(/lane|pool/i);
  try {
    await act(async () => publicarCarriles([{ id: 'Lane_1', nombre: 'Kitchen', nodos: ['Task_A'] }]));
    expect(chip()).toBe(`${T.c6.pasoLienzo(4)}${T.c7.pistaRecursosCarril}`);
    expect(T.c7.pistaRecursosCarril).not.toMatch(/pool/i);
    await act(async () => publicarCarriles([]));
    expect(chip()).toBe(`${T.c6.pasoLienzo(4)}${T.c6.pistasLienzo.resources}`);
  } finally {
    await act(async () => publicarCarriles(null));
  }
});

it('with Properties in front the sub-bar tabs control nothing; Alt+n from the main window focuses the step tab (Lote M, C6)', async () => {
  await click(T.app.modos.simular);
  expect(mocks.panel.cuerpoOculto).toBe(false);
  await click(T.app.pestanas.propiedades);
  expect(mocks.panel.cuerpoOculto).toBe(true);
  // The shell's Alt+n (here from Model) focuses the tab the panel draws in the slot once it is the open one.
  await click(T.app.modos.modelar);
  expect(await pulsar(document.body, { key: '4', code: 'Digit4', altKey: true })).toBe(true);
  const tab = document.createElement('button');
  tab.id = 'sim-paso-resources';
  tab.setAttribute('aria-selected', 'true');
  mocks.panel.barraPasos!.append(tab);
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  expect(document.activeElement).toBe(tab);
  tab.remove();
});

/** Start → XOR «Approved?» → Yes / No → end: one gateway that splits cases. */
const conCompuerta = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x"><bpmn:process id="Process_semilla" isExecutable="false">
<bpmn:startEvent id="Start_A"/><bpmn:exclusiveGateway id="Gw_A"/><bpmn:task id="Task_Si"/><bpmn:task id="Task_No"/><bpmn:endEvent id="End_A"/>
<bpmn:sequenceFlow id="F0" sourceRef="Start_A" targetRef="Gw_A"/><bpmn:sequenceFlow id="Flow_Si" name="Yes" sourceRef="Gw_A" targetRef="Task_Si"/>
<bpmn:sequenceFlow id="Flow_No" name="No" sourceRef="Gw_A" targetRef="Task_No"/><bpmn:sequenceFlow id="F3" sourceRef="Task_Si" targetRef="End_A"/><bpmn:sequenceFlow id="F4" sourceRef="Task_No" targetRef="End_A"/>
</bpmn:process></bpmn:definitions>`;

it('Routes turns the canvas percentages into fields that write 0.7/0.3; outside Simulate they go (Lote M, C4)', async () => {
  await reparsear(conCompuerta);
  await act(async () => mocks.panel.onPasoVisible!('times'));
  type Estado = { editable: boolean; repartos: { id: string }[]; onCambiar: (flujo: string, p: number | null) => void; onEnfocar: (g: string, f: string | null) => void };
  const ultimo = () => mocks.porcentajes.mock.calls.at(-1)![0] as Estado | null;
  expect(ultimo()!.editable).toBe(false);
  await act(async () => mocks.panel.onPasoVisible!('routes'));
  expect(ultimo()!.editable).toBe(true);
  expect(ultimo()!.repartos.map((r) => r.id)).toEqual(['Gw_A']);
  await act(async () => ultimo()!.onCambiar('Flow_Si', 70));
  await act(async () => ultimo()!.onCambiar('Flow_No', 30));
  expect(asIs()['Flow_Si']).toEqual({ probability: 0.7 });
  expect(asIs()['Flow_No']).toEqual({ probability: 0.3 });
  await act(async () => ultimo()!.onEnfocar('Gw_A', 'Flow_Si'));
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Flow_Si');
  await click(T.app.modos.modelar);
  expect(ultimo()).toBeNull();
});

it('the step labels follow the panel\'s step under each element and are cleared outside Simulate (Lote M, C1)', async () => {
  await reparsear(conCompuerta);
  await act(async () => mocks.panel.onPasoVisible!('times'));
  const ultima = () => mocks.etiquetasPaso.mock.calls.at(-1)![0] as { paso: string; ir: { nodes: object }; unidad: string } | null;
  expect(ultima()!.paso).toBe('times');
  expect(Object.keys(ultima()!.ir.nodes)).toContain('Task_Si');
  await act(async () => mocks.panel.onPasoVisible!('resources'));
  expect(ultima()!.paso).toBe('resources');
  await click(T.app.modos.resultados);
  expect(ultima()).toBeNull();
});

it('duplicating drops the selection, so the copy\'s next step is not filtered to the old element, and its first ▶ Simulate opens compared (Lote M, C5b)', async () => {
  await esperarReparse();
  await act(async () => mocks.onSeleccion('Flow_Si'));
  expect(mocks.panel.seleccion).toBe('Flow_Si');
  await act(async () => mocks.panel.onConteoProblemas!(0));
  await act(async () => container.querySelector<HTMLButtonElement>('.c5-subbarra .c5-duplicar')!.click());
  expect(mocks.panel.seleccion).toBeNull();
  expect(mocks.soltar).toHaveBeenLastCalledWith([]);
  await act(async () => container.querySelector<HTMLButtonElement>('.ejecutar')!.click());
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); });
  expect(mocks.gate.mock.calls.map((c) => c[1])).toEqual(['as-is (copy).scenario.json', 'as-is.scenario.json']);
  expect(container.querySelector('[data-mock="comparar"]')!.textContent).toBe('AS-IS vs AS-IS (copy)');
});

// #572 (ADR-031): a `.lila` double-clicked with the installed PWA arrives through
// `window.launchQueue` and goes through the same door as Open.
describe('launchQueue (#572)', () => {
  /** Stubs `window.launchQueue`; `lanzar` plays Chromium handing the consumer a launch. */
  function colaDeLanzamiento() {
    let consumidor: ((params: { files: readonly unknown[] }) => void) | null = null;
    vi.stubGlobal('launchQueue', { setConsumer: (c: typeof consumidor) => { consumidor = c; } });
    return {
      lanzar: async (...files: unknown[]) => {
        await act(async () => { consumidor!({ files }); await new Promise((r) => setTimeout(r, 0)); });
      },
    };
  }
  const archivo = (name: string) => ({ kind: 'file', name, getFile: vi.fn() });

  it('a launched .lila opens like Open when nothing is unsaved', async () => {
    const cola = colaDeLanzamiento();
    const openHandle = vi.fn().mockResolvedValue(proyecto('p9', 'Lanzado'));
    session = { ...session, openHandle } as unknown as ProjectSessionStore;
    await remontar();
    const lila = archivo('Lanzado.lila');
    await cola.lanzar(lila);
    expect(openHandle).toHaveBeenCalledWith(lila);
    expect(container.textContent).toContain('Lanzado');
  });

  it('with unsaved changes it asks first, and opens the file after Discard', async () => {
    const cola = colaDeLanzamiento();
    const openHandle = vi.fn().mockResolvedValue(proyecto('p9', 'Lanzado'));
    session = { ...session, openHandle } as unknown as ProjectSessionStore;
    await remontar();
    await act(async () => mocks.changed());
    await cola.lanzar(archivo('Lanzado.lila'));
    expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true);
    expect(openHandle).not.toHaveBeenCalled();
    await click(T.app.descartar);
    expect(openHandle).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Lanzado');
  });

  it('cold start: a launch queued before the canvas exists waits for the restored session, then opens once', async () => {
    // Chromium hands queued launches to the consumer as soon as it is set: before the canvas.
    const lila = archivo('Lanzado.lila');
    let consumidor: ((params: { files: readonly unknown[] }) => void) | null = null;
    vi.stubGlobal('launchQueue', { setConsumer: (c: typeof consumidor) => { consumidor = c; c!({ files: [lila] }); } });
    const openHandle = vi.fn().mockResolvedValue(proyecto('p9', 'Lanzado'));
    const restaurado = proyecto('p1', 'Restaurado');
    session = { ...session, openHandle, restoreSession: vi.fn(() => restaurado) } as unknown as ProjectSessionStore;
    // The restore holds the I/O lock for a while: the launch must wait for it, not be dropped.
    mocks.abrir.mockImplementationOnce(() => new Promise((ok) => setTimeout(() => ok(true), 400)));
    // The canvas holds the restored model: the startup reparse must not seed tasks into it.
    mocks.exportXml.mockResolvedValue(restaurado.model.xml);
    await remontar();
    expect(consumidor).not.toBeNull();
    expect(openHandle).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(openHandle).toHaveBeenCalledOnce();
      expect(container.textContent).toContain('Lanzado');
    }, { timeout: 3000 });
    expect(mocks.abrir).toHaveBeenNthCalledWith(1, restaurado.model.xml);
    expect(openHandle).toHaveBeenCalledWith(lila);
  });

  it('a second launch while the unsaved-changes dialog is up is refused; only the first file opens', async () => {
    const cola = colaDeLanzamiento();
    const openHandle = vi.fn().mockResolvedValue(proyecto('p9', 'Lanzado'));
    session = { ...session, openHandle } as unknown as ProjectSessionStore;
    await remontar();
    await act(async () => mocks.changed());
    const primero = archivo('Lanzado.lila');
    await cola.lanzar(primero);
    await cola.lanzar(archivo('Otro.lila'));
    expect(container.textContent).toContain(T.app.errorAbrirOcupado('Otro.lila'));
    expect(openHandle).not.toHaveBeenCalled();
    await click(T.app.descartar);
    expect(openHandle).toHaveBeenCalledOnce();
    expect(openHandle).toHaveBeenCalledWith(primero);
  });

  it('a plain launch with no files opens nothing', async () => {
    const cola = colaDeLanzamiento();
    const openHandle = vi.fn();
    session = { ...session, openHandle } as unknown as ProjectSessionStore;
    await remontar();
    await cola.lanzar();
    await cola.lanzar({ kind: 'directory', name: 'carpeta' });
    expect(openHandle).not.toHaveBeenCalled();
  });
});

// ---------- A map on the canvas (#791) ----------

describe('a map on the canvas (#791)', () => {
  const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton);
  // #796 adds «Open the map» at the top of the list; these tests read the maps and «New map…».
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')].filter((b) => b.textContent !== T.mapas.abrirElMapa);
  const actuales = () => [...container.querySelectorAll('.diagramas [aria-current="true"]')].map((b) => b.textContent);
  const tabProceso = (nombre: string) => pestanasProceso().find((b) => b.textContent === nombre)!;
  const nodos = () => [...container.querySelectorAll('.mapa [data-map-node]')].map((g) => g.getAttribute('data-map-node'));
  const nodo = (id: string) => container.querySelector(`.mapa [data-map-node="${id}"]`)!;
  const modo = (m: 'modelar' | 'simular' | 'resultados') => [...container.querySelectorAll<HTMLButtonElement>('.modos .modo')].find((b) => b.textContent!.startsWith(T.app.modos[m]))!;
  const entradaArchivo = (texto: string) => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === texto)!;
  async function abrirHotel(doc: ProjectDocument = hotelWithMapsDocument()): Promise<void> {
    vi.mocked(session.openProject).mockResolvedValueOnce(doc);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  }
  async function elegirMapa(nombre: string): Promise<void> {
    await act(async () => botonMapas()!.click());
    await act(async () => itemsMapas().find((b) => b.textContent === nombre)!.click());
  }
  const entradasDe = (doc: ProjectDocument) => unzipSync(encodeProject(doc));

  it('lists the maps by name, opens one read-only in place of the BPMN canvas, and turns every BPMN-only command off', async () => {
    await abrirHotel();
    expect(actuales()).toEqual(['Check-in']);
    await act(async () => botonMapas()!.click());
    expect(itemsMapas().map((b) => b.textContent)).toEqual(['Back office', 'Hotel', T.mapas.nuevo]);
    await act(async () => itemsMapas()[1]!.click());

    expect(actuales()).toEqual([T.mapas.pestana('Hotel')]);
    expect(nodos()).toEqual(['node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001']);
    expect(['node-ch3ck1n00001', 'node-ch3ck0ut0001', 'node-b1ll1ng00001', 'node-arch1v300001'].map((id) => nodo(id).textContent))
      .toEqual(['Check-in', 'Check-out', 'Billing', 'Archive']);
    expect(container.querySelector('.mapa rect[rx]')).toBeNull();
    // The BPMN canvas is hidden, not unmounted: its undo history stays.
    expect(container.querySelector('.zona-modelo')!.classList.contains('con-mapa')).toBe(true);
    expect(container.textContent).toContain('Modelo montado');

    // Simulate and Results off, in Model; undo/redo and Run off; no Properties panel (#795: the map's
    // node panel in its slot), no shape palette.
    expect(modoActivo()).toBe(T.app.modos.modelar);
    expect([modo('simular').disabled, modo('resultados').disabled, modo('modelar').disabled]).toEqual([true, true, false]);
    // #794: undo/redo act on the map canvas once it has loaded.
    await vi.waitFor(() => expect([porEtiqueta(T.app.deshacer).disabled, porEtiqueta(T.app.rehacer).disabled]).toEqual([false, false]));
    expect([...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.startsWith(T.app.ejecutar))!.disabled).toBe(true);
    expect(container.querySelector('.app')!.classList.contains('sin-panel')).toBe(false);
    expect(container.querySelector('aside.panel')!.classList.contains('con-mapa')).toBe(true);
    expect(container.querySelector('aside.panel > .panel-mapa')).not.toBeNull();
    expect(container.querySelector('.paleta')).toBeNull();
    // File: the process document off; the repository's entries still on; #797: the diagram exports
    // and Print act on the map.
    for (const t of [T.app.exportarDocx, T.app.exportarHtml, T.texto.abrir]) expect(entradaArchivo(t).disabled, t).toBe(true);
    for (const t of [T.raci.abrir, T.mapas.abrirMenu, T.app.exportarSvg, T.app.exportarPng, T.app.imprimirPdf]) expect(entradaArchivo(t).disabled, t).toBe(false);

    // ⌘K: no BPMN command, and one «Open map: …» per map.
    await abrirConTeclado();
    const filas = opciones();
    for (const t of [T.app.modos.simular, T.app.modos.resultados, T.app.exportarDocx, T.atajos.ejecutar,
      T.atajos.zoomMas, T.c5.validarRutas, T.texto.abrir, 'Revisar', 'AS-IS']) expect(filas, t).not.toContain(t);
    // #797: the image exports and Print are the map's.
    for (const t of [T.app.exportarSvg, T.app.exportarPng, T.atajos.imprimir]) expect(filas, t).toContain(t);
    // The unfiltered list stops at 30 rows, which #1235 and #1239 filled: the maps are asked for.
    await escribir(T.mapas.abrir(''));
    expect(opciones()).toEqual(expect.arrayContaining([T.mapas.abrir('Back office'), T.mapas.abrir('Hotel')]));
    await escribir('');
    // #808: F2 renames the selected map node in place.
    expect(filas).toContain(T.atajos.renombrar);
    expect(filas).toContain(T.app.modos.modelar);
    await teclaPaleta('Escape');
  });

  it('a BPMN-only command from the native menu or a key is ignored with a notice', async () => {
    const puente = puenteRecuperacion(null);
    // #797: the image exports and Print act on the map now (`exportarMapa` tests below).
    for (const accion of ['exportarDocx', 'exportarHtml', 'texto', { atajo: 'modo:simular' }, { atajo: 'ejecutar' }]) {
      await montar();
      await abrirHotel();
      await elegirMapa('Hotel');
      expect(container.querySelector('.estado [role="alert"].error')).toBeNull();
      await act(async () => { puente.menu(accion); });
      expect(container.querySelector('.estado [role="alert"].error')?.textContent, JSON.stringify(accion)).toBe(T.mapas.noDisponible);
    }
    // And a key the app owns: ⌘↩ runs nothing.
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, ctrlKey: true, cancelable: true })); });
    expect(mocks.exportarSvg).not.toHaveBeenCalled();
    expect(mocks.worker).not.toHaveBeenCalled();
    expect(container.querySelector('dialog.texto')).toBeNull();
    expect(mocks.gate).not.toHaveBeenCalled();
    expect(modoActivo()).toBe(T.app.modos.modelar);
    expect(nodos()).toHaveLength(10);
    // Not BPMN-only: the catalog's entries still work.
    await act(async () => { puente.menu('raci'); });
    expect(container.querySelector('dialog.raci')).not.toBeNull();
  });

  it('the tab of the process behind the map brings it back as it was: no re-import, the same canvas and its undo', async () => {
    await abrirHotel();
    await click(T.app.modos.simular);
    const montajes = mocks.montajes;
    const importaciones = mocks.abrir.mock.calls.length;
    await elegirMapa('Hotel');
    expect(modoActivo()).toBe(T.app.modos.modelar);
    await act(async () => tabProceso('Check-in').click());
    expect(container.querySelector('.mapa')).toBeNull();
    expect(container.querySelector('.zona-modelo')!.classList.contains('con-mapa')).toBe(false);
    expect(actuales()).toEqual(['Check-in']);
    expect(mocks.abrir.mock.calls.length).toBe(importaciones);
    expect(mocks.montajes).toBe(montajes);
    expect(mocks.redimensionar).toHaveBeenCalledOnce();
    // The map switched the mode to Model, and Model it stays; ⌘Z is the same canvas's.
    expect(modoActivo()).toBe(T.app.modos.modelar);
    await act(async () => porEtiqueta(T.app.deshacer).click());
    expect(mocks.deshacer).toHaveBeenCalledOnce();
    // Another process tab from the map: that process, imported once.
    await elegirMapa('Back office');
    await act(async () => tabProceso('Billing').click());
    expect(actuales()).toEqual(['Billing']);
    expect(mocks.abrir.mock.calls.length).toBe(importaciones + 1);
  });

  it.each([false, true])('a renamed process reads with its new name on the map, and a save from the map writes the same bytes as from the process (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    lienzoQueRecuerda();
    await abrirHotel();
    await act(async () => porEtiqueta(T.procesos.renombrarProceso('Check-in')).click());
    teclear(container.querySelector<HTMLInputElement>('dialog.dialogo-proceso input')!, 'Arrival');
    await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
    await elegirMapa('Hotel');
    expect(nodo('node-ch3ck1n00001').textContent).toBe('Arrival');

    await click(T.app.guardar);
    const desdeMapa = entradasDe(vi.mocked(session.saveProject).mock.calls.at(-1)![0]);
    expect(sha256(desdeMapa[HOTEL_MAP_ENTRY]!)).toMatch(/^633aef20/);
    expect(sha256(desdeMapa[BACK_OFFICE_MAP_ENTRY]!)).toMatch(/^c1e7b107/);
    expect(strFromU8(desdeMapa[HOTEL_MAP_ENTRY]!)).toBe(HOTEL_MAP);
    expect(strFromU8(desdeMapa[BACK_OFFICE_MAP_ENTRY]!)).toBe(BACK_OFFICE_MAP);
    // The map is still on the canvas after the save.
    expect(actuales()).toEqual([T.mapas.pestana('Hotel')]);

    await act(async () => tabProceso('Arrival').click());
    await click(T.app.guardar);
    const desdeProceso = entradasDe(vi.mocked(session.saveProject).mock.calls.at(-1)![0]);
    expect(Object.keys(desdeMapa)).toEqual(Object.keys(desdeProceso));
    for (const nombre of Object.keys(desdeMapa)) expect(strFromU8(desdeMapa[nombre]!), nombre).toBe(strFromU8(desdeProceso[nombre]!));
  });

  it('excluded maps are not listed and keep their notice; broken references open, drawn broken', async () => {
    await abrirHotel(hotelWithMapsDocument('broken'));
    expect(container.querySelector('.estado')!.textContent).toContain('map format version 2; this version understands 1. Not loaded; kept as is.');
    await act(async () => botonMapas()!.click());
    expect(itemsMapas().map((b) => b.textContent)).toEqual(['Back office', 'Broken references', 'Hotel', T.mapas.nuevo]);
    await act(async () => itemsMapas()[1]!.click());
    expect(nodo('node-m1ss1ngpr0c1').textContent).toContain('process-zz9m1ss1ng00');
    expect(nodo('node-m1ss1ngm4p01').textContent).toContain('map-n3w3rf0rm4t1');
  });

  it('ids (#762): `constructor` is a map like any other; `__proto__`, a name for an id and an out-of-bounds map are excluded', async () => {
    const doc = hotelWithMapsDocument('ids');
    expect(doc.problems!.map((p) => p.file)).toEqual(expect.arrayContaining(['maps/__proto__.json', 'maps/Hotel.json', 'maps/map-0utofb0unds1.json']));
    await abrirHotel(doc);
    await act(async () => botonMapas()!.click());
    expect(itemsMapas().map((b) => b.textContent)).toEqual(['Back office', 'Constructor', 'Hotel', T.mapas.nuevo]);
    await act(async () => itemsMapas()[1]!.click());
    // Its target names no process here: drawn broken, with the id it names.
    expect(nodo('constructor').textContent).toBe('! constructor');
  });

  it('a repository without maps says so; a loose diagram has no Maps entry, in the tab row or the File menu', async () => {
    expect(botonMapas()).toBeDefined();
    await act(async () => botonMapas()!.click());
    expect(itemsMapas().map((b) => b.textContent)).toEqual([T.mapas.vacio, T.mapas.nuevo]);
    expect(container.querySelector('.pestana-mapa')).toBeNull();
    vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p791', 'Suelto'), loose: true } as ProjectDocument);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    expect(botonMapas()).toBeUndefined();
    expect(entradaArchivo(T.mapas.abrirMenu)).toBeUndefined();
  });

  it('File → Open map… opens the same list; opening another project goes back to its process', async () => {
    await abrirHotel();
    await act(async () => entradaArchivo(T.mapas.abrirMenu).click());
    expect(itemsMapas().map((b) => b.textContent)).toEqual(['Back office', 'Hotel', T.mapas.nuevo]);
    // #796: the list's first entry is «Open the map».
    expect(document.activeElement?.textContent).toBe(T.mapas.abrirElMapa);
    await act(async () => itemsMapas()[0]!.click());
    expect(actuales()).toEqual([T.mapas.pestana('Back office')]);
    await abrirHotel();
    expect(container.querySelector('.mapa')).toBeNull();
    expect(actuales()).toEqual(['Check-in']);
  });

  it('⌘K «Open map: …» shows that map', async () => {
    await abrirHotel();
    await abrirConTeclado();
    await escribir(T.mapas.abrir('Back office'));
    await teclaPaleta('Enter');
    expect(actuales()).toEqual([T.mapas.pestana('Back office')]);
    expect(nodos()).toEqual(['node-b1ll1ng00002', 'node-n0t3b4ck0001']);
  });

  it('«Go to» from the RACI view leaves the map, also when the element is in the process behind it', async () => {
    const lienzo = lienzoQueRecuerda();
    await abrirHotel();
    mocks.exportXml.mockImplementation(async () => lienzo.xml());
    await elegirMapa('Hotel');
    await act(async () => { botonRaci().click(); });
    await vistaRaciLista();
    mocks.seleccionar.mockClear();
    const saludo = [...vistaRaci()!.querySelectorAll<HTMLButtonElement>('tbody th button')].find((b) => b.textContent === 'Greet guest')!;
    await act(async () => { saludo.click(); });
    expect(vistaRaci()).toBeNull();
    expect(actuales()).toEqual(['Check-in']);
    expect(container.querySelector('.zona-modelo')!.classList.contains('con-mapa')).toBe(false);
    expect(mocks.seleccionar).toHaveBeenLastCalledWith(expect.any(String), { centrar: true });
  });
});

describe('create, rename and delete maps; a process delete detaches map nodes (#793)', () => {
  const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  // #796 adds «Open the map» at the top of the list; these tests read the maps and «New map…».
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')].filter((b) => b.textContent !== T.mapas.abrirElMapa);
  const actuales = () => [...container.querySelectorAll('.diagramas [aria-current="true"]')].map((b) => b.textContent);
  const tabProceso = (nombre: string) => pestanasProceso().find((b) => b.textContent === nombre)!;
  const nodo = (id: string) => container.querySelector(`.mapa [data-map-node="${id}"]`);
  const dialogoMapa = () => container.querySelector<HTMLDialogElement>('dialog.dialogo-mapa');
  const dialogoProceso = () => container.querySelector<HTMLDialogElement>('dialog.dialogo-proceso');
  const sinGuardar = () => container.textContent!.includes(T.app.sinGuardar);
  const guardado = () => vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const entradas = (doc: ProjectDocument) => unzipSync(encodeProject(doc));
  const mapasListados = async (): Promise<(string | null)[]> => {
    await act(async () => botonMapas().click());
    const nombres = itemsMapas().map((b) => b.textContent);
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    return nombres;
  };
  async function abrirHotel(doc: ProjectDocument = hotelWithMapsDocument()): Promise<void> {
    vi.mocked(session.openProject).mockResolvedValueOnce(doc);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  }
  async function elegirMapa(nombre: string): Promise<void> {
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === nombre)!.click());
  }
  async function nuevoMapa(nombre: string): Promise<void> {
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === T.mapas.nuevo)!.click());
    teclear(dialogoMapa()!.querySelector('input')!, nombre);
    await act(async () => dialogoMapa()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  }
  async function renombrarMapa(actual: string, nombre: string): Promise<void> {
    await act(async () => porEtiqueta(T.mapas.renombrarMapa(actual)).click());
    teclear(dialogoMapa()!.querySelector('input')!, nombre);
    await act(async () => dialogoMapa()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  }
  /** Opens the confirmation of the map on the canvas; `responder` presses its Delete or Cancel. */
  async function pedirBorrarMapa(nombre: string): Promise<string[]> {
    await act(async () => porEtiqueta(T.mapas.borrarMapa(nombre)).click());
    return [...dialogoMapa()!.querySelectorAll('li')].map((li) => li.textContent!);
  }
  async function responder(dialogo: HTMLDialogElement, boton: string): Promise<void> {
    await act(async () => [...dialogo.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === boton)!.click());
  }
  async function pedirBorrarProceso(nombre: string): Promise<{ textos: string[]; nodos: string[] }> {
    await act(async () => tabProceso(nombre).click());
    await act(async () => porEtiqueta(T.procesos.borrarProceso(nombre)).click());
    return { textos: [...dialogoProceso()!.querySelectorAll('p')].map((p) => p.textContent!), nodos: [...dialogoProceso()!.querySelectorAll('li')].map((li) => li.textContent!) };
  }

  it.each([false, true])('New map «Overview»: listed and shown empty, the document changed; the save adds its canonical entry and keeps the other two (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    lienzoQueRecuerda();
    await abrirHotel();
    expect(sinGuardar()).toBe(false);
    await nuevoMapa('  Overview ');
    expect(dialogoMejora()).toBeNull(); // Already version 3.
    expect(actuales()).toEqual([T.mapas.pestana('Overview')]);
    expect(container.querySelectorAll('.mapa [data-map-node]')).toHaveLength(0);
    expect(sinGuardar()).toBe(true);
    expect(await mapasListados()).toEqual(['Back office', 'Hotel', 'Overview', T.mapas.nuevo]);

    await click(T.app.guardar);
    expect(sinGuardar()).toBe(false);
    const archivo = entradas(guardado());
    const nuevos = Object.keys(archivo).filter((n) => n.startsWith('maps/') && n !== HOTEL_MAP_ENTRY && n !== BACK_OFFICE_MAP_ENTRY);
    expect(nuevos).toHaveLength(1);
    const id = /^maps\/(map-[0-9a-z]{12})\.json$/.exec(nuevos[0]!)![1];
    expect(strFromU8(archivo[nuevos[0]!]!)).toBe(`${JSON.stringify({ formatVersion: 1, id, name: 'Overview', revision: 1, nodes: [], links: [] }, null, 2)}\n`);
    expect(strFromU8(archivo[HOTEL_MAP_ENTRY]!)).toBe(HOTEL_MAP);
    expect(sha256(archivo[BACK_OFFICE_MAP_ENTRY]!)).toMatch(/^c1e7b107/);
    // Still shown after the save.
    expect(actuales()).toEqual([T.mapas.pestana('Overview')]);
  });

  it('a saved map comes back with the browser mirror (the saved document read back from JSON)', async () => {
    lienzoQueRecuerda();
    await abrirHotel();
    await nuevoMapa('Overview');
    await click(T.app.guardar);
    const espejo = JSON.parse(JSON.stringify(guardado())) as ProjectDocument;
    (session as unknown as { restoreSession: unknown }).restoreSession = vi.fn(() => espejo);
    await remontar();
    expect(await mapasListados()).toEqual(['Back office', 'Hotel', 'Overview', T.mapas.nuevo]);
    expect(sinGuardar()).toBe(false);
  });

  it('a version 2 project: New map asks the version 3 question; Cancel changes nothing, yes gives both processes their ids with the map', async () => {
    lienzoQueRecuerda();
    await abrirDocumento(repositorio([{ slug: 'cobro', name: 'Cobro' }, { slug: 'envio', name: 'Envío' }]));
    await nuevoMapa('Overview');
    expect(dialogoMejora()!.open).toBe(true);
    expect(dialogoMejora()!.querySelector('h2')!.textContent).toBe(T.mapas.mejoraTitulo);
    expect(dialogoMejora()!.textContent).toContain(T.mapas.mejoraTexto(version));
    await responderMejora(T.app.cancelar);
    expect(container.querySelector('.mapa')).toBeNull();
    expect(await mapasListados()).toEqual([T.mapas.vacio, T.mapas.nuevo]);
    expect(sinGuardar()).toBe(false);
    expect(mocks.pestanas.map((p) => p.id)).toEqual([undefined, undefined]);
    await click(T.app.guardar);
    expect(guardado().formatVersion).toBeUndefined();
    expect(guardado().maps).toBeUndefined();

    await nuevoMapa('Overview');
    await responderMejora(T.catalogo.mejoraConfirmar);
    expect(actuales()).toEqual([T.mapas.pestana('Overview')]);
    const ids = mocks.pestanas.map((p) => p.id);
    for (const id of ids) expect(id).toMatch(/^process-[0-9a-z]{12}$/);
    expect(sinGuardar()).toBe(true);
    await click(T.app.guardar);
    const v3 = guardado();
    expect(v3.formatVersion).toBe(3);
    expect(processIdsOf(v3)).toEqual(ids);
    expect(v3.maps!.map((m) => [m.name, m.revision])).toEqual([['Overview', 1]]);
  });

  it('Rename «Hotel» → «Hotel 2027»: tab and list follow; the save rewrites Hotel at revision 2 and keeps Back office byte for byte', async () => {
    lienzoQueRecuerda();
    await abrirHotel();
    await elegirMapa('Hotel');
    await renombrarMapa('Hotel', 'Hotel 2027');
    expect(actuales()).toEqual([T.mapas.pestana('Hotel 2027')]);
    expect(await mapasListados()).toEqual(['Back office', 'Hotel 2027', T.mapas.nuevo]);
    expect(sinGuardar()).toBe(true);
    await click(T.app.guardar);
    expect(sinGuardar()).toBe(false);
    const archivo = entradas(guardado());
    const hotel = strFromU8(archivo[HOTEL_MAP_ENTRY]!);
    expect(JSON.parse(hotel)).toEqual({ ...JSON.parse(HOTEL_MAP), name: 'Hotel 2027', revision: 2 });
    expect(hotel).toBe(`${JSON.stringify(JSON.parse(hotel), null, 2)}\n`);
    expect(sha256(archivo[BACK_OFFICE_MAP_ENTRY]!)).toMatch(/^c1e7b107/);
  });

  it('Delete «Back office», which Hotel targets: lists the node; Cancel changes nothing; yes detaches it and the canvas goes back to the process', async () => {
    lienzoQueRecuerda();
    await abrirHotel();
    await elegirMapa('Back office');
    expect(await pedirBorrarMapa('Back office')).toEqual(['Hotel › Back office']);
    expect(dialogoMapa()!.textContent).toContain(T.mapas.confirmarBorrarUsos);
    await responder(dialogoMapa()!, T.app.cancelar);
    expect(actuales()).toEqual([T.mapas.pestana('Back office')]);
    expect(sinGuardar()).toBe(false);

    const redimensiones = mocks.redimensionar.mock.calls.length;
    await pedirBorrarMapa('Back office');
    await responder(dialogoMapa()!, T.mapas.borrar);
    expect(container.querySelector('.mapa')).toBeNull();
    expect(actuales()).toEqual(['Check-in']);
    expect(mocks.redimensionar.mock.calls.length).toBe(redimensiones + 1);
    expect(await mapasListados()).toEqual(['Hotel', T.mapas.nuevo]);
    expect(sinGuardar()).toBe(true);
    await click(T.app.guardar);
    const archivo = entradas(guardado());
    expect(archivo[BACK_OFFICE_MAP_ENTRY]).toBeUndefined();
    expect(sha256(archivo[HOTEL_MAP_ENTRY]!)).toBe('bd3952694e37289db69ccb4d9f0c93f3416a16cef723ae76f4f54dfd1c3f4857');
    // No process went with it.
    expect(processesOf(guardado())).toHaveLength(4);
  });

  it('Delete «Hotel», which no other map targets: a plain confirmation; Back office keeps its bytes', async () => {
    lienzoQueRecuerda();
    await abrirHotel();
    await elegirMapa('Hotel');
    expect(await pedirBorrarMapa('Hotel')).toEqual([]);
    expect([...dialogoMapa()!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([T.mapas.confirmarBorrar('Hotel')]);
    await responder(dialogoMapa()!, T.mapas.borrar);
    expect(await mapasListados()).toEqual(['Back office', T.mapas.nuevo]);
    await click(T.app.guardar);
    const archivo = entradas(guardado());
    expect(archivo[HOTEL_MAP_ENTRY]).toBeUndefined();
    expect(strFromU8(archivo[BACK_OFFICE_MAP_ENTRY]!)).toBe(BACK_OFFICE_MAP);
  });

  it.each([false, true])('Delete the Check-out process that Hotel shows: listed; yes detaches it in the same change, Hotel saves as expected and shows the placeholder (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    lienzoQueRecuerda();
    await abrirHotel();
    const { textos, nodos } = await pedirBorrarProceso('Check-out');
    expect(textos).toEqual([T.procesos.confirmarBorrar('Check-out'), T.procesos.confirmarBorrarEnMapas]);
    expect(nodos).toEqual(['Hotel › Check-out']);
    // Cancel changes nothing.
    await responder(dialogoProceso()!, T.app.cancelar);
    expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive']);
    expect(sinGuardar()).toBe(false);

    await pedirBorrarProceso('Check-out');
    await responder(dialogoProceso()!, T.procesos.borrar);
    expect(pestanasProceso().map((b) => b.textContent)).toEqual(['Check-in', 'Billing', 'Archive']);
    await click(T.app.guardar);
    const doc = guardado();
    expect(processesOf(doc).map((p) => [p.name, p.id])).toEqual([['Check-in', 'process-h1chk1n0a2b3'], ['Billing', 'process-h2b1ll1ng4c5'], ['Archive', 'process-h4arch1v8f9g']]);
    const archivo = entradas(doc);
    expect(sha256(archivo[HOTEL_MAP_ENTRY]!)).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
    expect(sha256(archivo[BACK_OFFICE_MAP_ENTRY]!)).toMatch(/^c1e7b107/);
    await elegirMapa('Hotel');
    expect(nodo('node-ch3ck0ut0001')!.textContent).toBe('Check-out');
  });

  it('Delete Archive (called by Billing, targeted by Hotel): the map node becomes the placeholder «Archive»; a process no map shows asks exactly as before', async () => {
    lienzoQueRecuerda();
    await abrirHotel();
    expect((await pedirBorrarProceso('Archive')).nodos).toEqual(['Hotel › Archive']);
    await responder(dialogoProceso()!, T.procesos.borrar);
    await elegirMapa('Hotel');
    expect(nodo('node-arch1v300001')!.textContent).toBe('Archive');
    await act(async () => tabProceso('Check-in').click());

    await nuevoProcesoLlamado('Housekeeping');
    const { textos, nodos } = await pedirBorrarProceso('Housekeeping');
    expect(textos).toEqual([T.procesos.confirmarBorrar('Housekeeping')]);
    expect(nodos).toEqual([]);
  });

  /** #803: #793's Hotel with #96's pool links, and Receptionist also linked to Check-out. */
  function hotelConEnlaces(): ProjectDocument {
    const doc = hotelWithMapsDocument();
    const enlaces = new Map(HOTEL_POOLS_CATALOG.map((o) => [o.id, o.poolLinks]));
    return { ...doc, catalog: doc.catalog!.map((o) => {
      const poolLinks = enlaces.get(o.id) as { process: string; pool: string }[] | undefined;
      if (poolLinks === undefined) return o;
      return { ...o, poolLinks: o.id === RECEPTIONIST_HOTEL ? [...poolLinks, { process: 'process-h3chk0ut6d7e', pool: 'front-desk' }] : poolLinks };
    }) };
  }
  const rol = (doc: ProjectDocument, id: string) => doc.catalog!.find((o) => o.id === id)!;
  const enlacesA = async (doc: ProjectDocument, proceso: string) => (await lintCatalog(doc)).filter((w) => w.code === 'W-ENLACE-POOL' && JSON.stringify(w).includes(proceso));
  const entradaDeRol = (id: string) => `catalog/role/${id}.json`;

  it.each([false, true])('#803: Delete Check-out: the map nodes, then the roles; Cancel changes nothing; yes rewrites the map and Receptionist in one change (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    lienzoQueRecuerda();
    const original = entradas(hotelConEnlaces());
    await abrirHotel(hotelConEnlaces());
    const lineas = [T.procesos.confirmarBorrar('Check-out'), T.procesos.confirmarBorrarEnMapas, T.procesos.confirmarBorrarEnRoles(1, 'Receptionist')];
    const pedido = await pedirBorrarProceso('Check-out');
    expect(pedido).toEqual({ textos: lineas, nodos: ['Hotel › Check-out'] });
    await responder(dialogoProceso()!, T.app.cancelar);
    expect(sinGuardar()).toBe(false);
    await click(T.app.guardar);
    const trasCancelar = entradas(guardado());
    // Visiting a tab seeds its default scenarios; nothing else is new.
    expect(Object.keys(trasCancelar).filter((n) => !(n in original) && !n.endsWith('.scenario.json'))).toEqual([]);
    expect(Object.keys(original).filter((n) => Buffer.compare(original[n]!, trasCancelar[n] ?? new Uint8Array()) !== 0)).toEqual([]);

    await pedirBorrarProceso('Check-out');
    await responder(dialogoProceso()!, T.procesos.borrar);
    expect(sinGuardar()).toBe(true);
    await click(T.app.guardar);
    const doc = guardado();
    const archivo = entradas(doc);
    expect(sha256(archivo[HOTEL_MAP_ENTRY]!)).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
    expect(rol(doc, RECEPTIONIST_HOTEL)).toMatchObject({ revision: 2, poolLinks: [{ process: 'process-h1chk1n0a2b3', pool: 'receptionist' }] });
    for (const n of Object.keys(original).filter((n) => n.startsWith('catalog/') && n !== entradaDeRol(RECEPTIONIST_HOTEL))) expect(archivo[n], n).toEqual(original[n]);
    expect(await enlacesA(doc, 'process-h3chk0ut6d7e')).toEqual([]);
  });

  it('#803: Delete Check-in: three roles lose every link to it; Auditor keeps its dangling link', async () => {
    lienzoQueRecuerda();
    await abrirHotel(hotelConEnlaces());
    const pedido = await pedirBorrarProceso('Check-in');
    expect(pedido.nodos).toEqual(['Hotel › Check-in']);
    expect(pedido.textos.at(-1)).toBe(T.procesos.confirmarBorrarEnRoles(3, 'Billing clerk, Receptionist, Shift supervisor'));
    await responder(dialogoProceso()!, T.procesos.borrar);
    await click(T.app.guardar);
    const doc = guardado();
    expect(rol(doc, BILLING_CLERK)).not.toHaveProperty('poolLinks');
    expect(rol(doc, SHIFT_SUPERVISOR)).not.toHaveProperty('poolLinks');
    expect(rol(doc, RECEPTIONIST_HOTEL).poolLinks).toEqual([{ process: 'process-h3chk0ut6d7e', pool: 'front-desk' }]);
    expect(rol(doc, AUDITOR)).toEqual(rol(hotelConEnlaces(), AUDITOR));
    expect(await enlacesA(doc, 'process-h1chk1n0a2b3')).toEqual([]);
  });

  describe('#1045: the project changes behind the confirmation', () => {
    const CHECK_OUT = 'process-h3chk0ut6d7e';
    /** The Hotel open and watched; `recargar` is a reload that leaves `doc`. */
    async function vigilado(): Promise<(doc: ProjectDocument) => Promise<void>> {
      const { avisar, reload } = await montarConVigilancia();
      lienzoQueRecuerda();
      await abrirHotel();
      return async (doc) => {
        reload.mockResolvedValue(doc);
        await avisar();
        await vi.waitFor(async () => {
          await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
          expect(pestanasProceso().map((b) => [b.textContent, b.disabled])).toEqual(processesOf(doc).map((p) => [p.name, false]));
        });
      };
    }

    it('a role linked to the process meanwhile is named, and only the second confirm deletes', async () => {
      const recargar = await vigilado();
      expect((await pedirBorrarProceso('Check-out')).textos).toEqual([T.procesos.confirmarBorrar('Check-out'), T.procesos.confirmarBorrarEnMapas]);
      await recargar(hotelConEnlaces());
      await responder(dialogoProceso()!, T.procesos.borrar);
      expect(dialogoProceso()!.open).toBe(true);
      expect(dialogoProceso()!.textContent).toContain(T.app.confirmarCambio);
      expect(dialogoProceso()!.textContent).toContain(T.procesos.confirmarBorrarEnRoles(1, 'Receptionist'));
      expect(mocks.pestanas.map((p) => p.id)).toContain(CHECK_OUT);
      expect(sinGuardar()).toBe(false);
      await responder(dialogoProceso()!, T.procesos.borrar);
      expect(dialogoProceso()).toBeNull();
      expect(mocks.pestanas.map((p) => p.id)).not.toContain(CHECK_OUT);
      await click(T.app.guardar);
      expect(rol(guardado(), RECEPTIONIST_HOTEL).poolLinks).toEqual([{ process: 'process-h1chk1n0a2b3', pool: 'receptionist' }]);
    });

    it('processes in another order: the one named goes; with it already gone, none does', async () => {
      const recargar = await vigilado();
      const doc = hotelWithMapsDocument();
      const lista = processesOf(doc);
      await pedirBorrarProceso('Check-out');
      await recargar(withProcesses(doc, [...lista].reverse()));
      await responder(dialogoProceso()!, T.procesos.borrar);
      expect(dialogoProceso()).toBeNull();
      expect(pestanasProceso().map((b) => b.textContent)).toEqual(lista.map((p) => p.name).filter((n) => n !== 'Check-out').reverse());
      await click(T.app.guardar);

      await pedirBorrarProceso('Archive');
      const quedan = lista.filter((p) => p.name !== 'Archive');
      await recargar(withProcesses(doc, quedan));
      await responder(dialogoProceso()!, T.procesos.borrar);
      expect(dialogoProceso()!.textContent).toContain(T.app.confirmarPerdido('Archive'));
      await responder(dialogoProceso()!, T.app.cerrar);
      expect(pestanasProceso().map((b) => b.textContent)).toEqual(quedan.map((p) => p.name));
      expect(sinGuardar()).toBe(false);
    });

    it('the native «Undo last catalog change» does nothing behind Settings, a confirmation or a panel, and works once they close', async () => {
      const menu = await remontarConMenu();
      lienzoQueRecuerda();
      await abrirHotel();
      await abrirCatalogo();
      await elegirEnCatalogo('Receptionist');
      await renombrarEnCatalogo('Front desk');
      const nombres = () => mocks.catalogo!.objetos.map((o) => o.name);
      await act(async () => { menu('deshacerCatalogo'); });
      expect(nombres()).toContain('Front desk');
      await escapeEnCatalogo();

      await act(async () => { menu('ajustes'); });
      await act(async () => { menu('deshacerCatalogo'); });
      expect(nombres()).toContain('Front desk');
      await act(async () => { container.querySelector<HTMLDialogElement>('dialog.ajustes')!.close(); });

      await pedirBorrarProceso('Check-out');
      await act(async () => { menu('deshacerCatalogo'); });
      expect(nombres()).toContain('Front desk');
      await responder(dialogoProceso()!, T.app.cancelar);

      await act(async () => { menu('deshacerCatalogo'); });
      expect(nombres()).not.toContain('Front desk');
      expect(nombres()).toContain('Receptionist');
    });
  });

  it('#803: Delete Archive, which no role links: the map line and no role line', async () => {
    lienzoQueRecuerda();
    await abrirHotel(hotelConEnlaces());
    expect(await pedirBorrarProceso('Archive')).toEqual({ textos: [T.procesos.confirmarBorrar('Archive'), T.procesos.confirmarBorrarEnMapas], nodos: ['Hotel › Archive'] });
  });

  it('#803: without maps the roles are still named, and «Undo last catalog change» after the delete brings no link back', async () => {
    lienzoQueRecuerda();
    const { maps: _sinMapas, ...sinMapas } = hotelConEnlaces();
    await abrirHotel(sinMapas);
    await abrirCatalogo();
    await elegirEnCatalogo('Receptionist');
    await renombrarEnCatalogo('Front desk');
    await escapeEnCatalogo();
    const pedido = await pedirBorrarProceso('Check-in');
    expect(pedido).toEqual({ textos: [T.procesos.confirmarBorrar('Check-in'), T.procesos.confirmarBorrarEnRoles(3, 'Billing clerk, Front desk, Shift supervisor')], nodos: [] });
    await responder(dialogoProceso()!, T.procesos.borrar);
    await act(async () => botonDeshacerCatalogo().click());
    await click(T.app.guardar);
    const doc = guardado();
    expect(rol(doc, RECEPTIONIST_HOTEL)).toMatchObject({ name: 'Receptionist', poolLinks: [{ process: 'process-h3chk0ut6d7e', pool: 'front-desk' }] });
    expect(rol(doc, BILLING_CLERK)).not.toHaveProperty('poolLinks');
    expect(await enlacesA(doc, 'process-h1chk1n0a2b3')).toEqual([]);
  });

  it('cycle: Delete Hotel lists «Back office › Up to Hotel»; the node keeps its own name, loses its target, and Back office is rewritten at revision 3', async () => {
    lienzoQueRecuerda();
    await abrirHotel(hotelWithMapsDocument('cycle'));
    await elegirMapa('Hotel');
    expect(await pedirBorrarMapa('Hotel')).toEqual(['Back office › Up to Hotel']);
    await responder(dialogoMapa()!, T.mapas.borrar);
    await click(T.app.guardar);
    const texto = strFromU8(entradas(guardado())[BACK_OFFICE_MAP_ENTRY]!);
    const back = JSON.parse(texto) as { revision: number; nodes: { id: string; name?: string; target?: unknown; x: number }[] };
    // Canonical: two-space layout, final newline (its unknown integer-like keys keep the writer's order).
    expect(texto.startsWith('{\n  "formatVersion": 1,\n  "id": "map-b4ck0ff1c3x9",\n')).toBe(true);
    expect(texto.endsWith('}\n')).toBe(true);
    expect(back.revision).toBe(3);
    const arriba = back.nodes.find((n) => n.id === 'node-b4ckh0m30001')!;
    expect([arriba.name, arriba.target]).toEqual(['Up to Hotel', undefined]);
    expect(back.nodes.find((n) => n.id === 'node-b1ll1ng00002')!.x).toBe(81);
  });

  it('a new map never takes the id of an excluded map file: the project problems reach createMap', async () => {
    lienzoQueRecuerda();
    await abrirHotel(hotelWithMapsDocument('broken'));
    mapasPedidos.length = 0;
    await nuevoMapa('Overview');
    // `createMap` skips the ids `problems` names (`takenMapIds`): the excluded file's among them.
    expect(mapasPedidos).toHaveLength(1);
    expect(mapasPedidos[0]!.problems!.map((p) => p.file)).toContain('maps/map-n3w3rf0rm4t1.json');
    await click(T.app.guardar);
    expect(container.querySelector('.estado [role="alert"].error')).toBeNull();
    const nuevos = Object.keys(entradas(guardado())).filter((n) => /^maps\/map-[0-9a-z]{12}\.json$/.test(n) && JSON.parse(strFromU8(entradas(guardado())[n]!)).name === 'Overview');
    expect(nuevos).toHaveLength(1);
  });

  it('ids (#762): Rename «Constructor» → «Builder» and Delete it; the excluded entries are never listed and keep their bytes', async () => {
    lienzoQueRecuerda();
    await abrirHotel(hotelWithMapsDocument('ids'));
    await elegirMapa('Constructor');
    await renombrarMapa('Constructor', 'Builder');
    expect(actuales()).toEqual([T.mapas.pestana('Builder')]);
    expect(await mapasListados()).toEqual(['Back office', 'Builder', 'Hotel', T.mapas.nuevo]);
    await click(T.app.guardar);
    const original = unzipSync(hotelWithMaps('ids'));
    let archivo = entradas(guardado());
    expect(JSON.parse(strFromU8(archivo['maps/constructor.json']!))).toMatchObject({ name: 'Builder', revision: 2 });
    for (const n of ['maps/__proto__.json', 'maps/Hotel.json']) expect(archivo[n], n).toEqual(original[n]);

    await pedirBorrarMapa('Builder');
    await responder(dialogoMapa()!, T.mapas.borrar);
    expect(await mapasListados()).toEqual(['Back office', 'Hotel', T.mapas.nuevo]);
    await click(T.app.guardar);
    archivo = entradas(guardado());
    expect(archivo['maps/constructor.json']).toBeUndefined();
    for (const n of ['maps/__proto__.json', 'maps/Hotel.json']) expect(archivo[n], n).toEqual(original[n]);
  });
});

describe('the map canvas in the shell (#794)', () => {
  const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')];
  const tabProceso = (nombre: string) => pestanasProceso().find((b) => b.textContent === nombre)!;
  const sinGuardar = () => container.textContent!.includes(T.app.sinGuardar);
  const entradas = () => unzipSync(encodeProject(vi.mocked(session.saveProject).mock.calls.at(-1)![0]));
  type Mapa = import('@lila-modeler/engine/project').MapDocument;
  type Nodo = import('@lila-modeler/engine/project').MapNode;
  /** The map on the canvas with Check-in at `x`, as the canvas would hand it up after a move. */
  const conCheckIn = (mapa: Mapa, x: number): Mapa => ({ ...mapa, nodes: mapa.nodes.map((n) => ('id' in n && n.id === 'node-ch3ck1n00001' ? { ...(n as Nodo), x } : n)) });
  async function abrirHotelEnMapa(): Promise<Mapa> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(hotelWithMapsDocument());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === 'Hotel')!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
    return mocks.mapaCanvas!.mapa as unknown as Mapa;
  }
  const cambiar = async (mapa: Mapa): Promise<void> => { await act(async () => mocks.mapaCanvas!.onCambio(mapa as never)); };
  const esperado = (cambios: (m: { revision: number; nodes: { id: string; x: number }[] }) => void): string => {
    const m = JSON.parse(HOTEL_MAP) as { revision: number; nodes: { id: string; x: number }[] };
    cambios(m);
    return `${JSON.stringify(m, null, 2)}\n`;
  };

  it('undo/redo and the keyboard belong to the map canvas while it is shown, to the BPMN canvas otherwise', async () => {
    await abrirHotelEnMapa();
    expect(mocks.teclado).toHaveBeenLastCalledWith(false);
    await act(async () => porEtiqueta(T.app.deshacer).click());
    await act(async () => porEtiqueta(T.app.rehacer).click());
    expect([mocks.deshacerMapa.mock.calls.length, mocks.rehacerMapa.mock.calls.length, mocks.deshacer.mock.calls.length]).toEqual([1, 1, 0]);
    await act(async () => tabProceso('Check-in').click());
    expect(mocks.teclado).toHaveBeenLastCalledWith(true);
    await act(async () => porEtiqueta(T.app.deshacer).click());
    expect([mocks.deshacerMapa.mock.calls.length, mocks.deshacer.mock.calls.length]).toEqual([1, 1]);
  });

  it.each([false, true])('a move is stored at once, at the read revision; the save gives it revision + 1 once (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    const leido = await abrirHotelEnMapa();
    expect(sinGuardar()).toBe(false);
    await cambiar(conCheckIn(leido, 100));
    await cambiar(conCheckIn(leido, 120));
    expect(sinGuardar()).toBe(true);
    expect(mocks.mapaCanvas!.mapa.revision).toBe(1);
    await click(T.app.guardar);
    expect(sinGuardar()).toBe(false);
    const archivo = entradas();
    expect(strFromU8(archivo[HOTEL_MAP_ENTRY]!)).toBe(esperado((m) => { m.revision = 2; m.nodes.find((n) => n.id === 'node-ch3ck1n00001')!.x = 120; }));
    expect(sha256(archivo[BACK_OFFICE_MAP_ENTRY]!)).toMatch(/^c1e7b107/);
    // The canvas gets the map as written: the same nodes at revision 2, so its history stays.
    const guardado = mocks.mapaCanvas!.mapa as unknown as Mapa;
    expect(guardado.revision).toBe(2);
    // A second edit and save: revision 3.
    await cambiar(conCheckIn(guardado, 140));
    await click(T.app.guardar);
    expect(strFromU8(entradas()[HOTEL_MAP_ENTRY]!)).toContain('"revision": 3');
  });

  it('undoing back to the map as read leaves the document clean and the save writes the read bytes', async () => {
    const leido = await abrirHotelEnMapa();
    await cambiar(conCheckIn(leido, 120));
    expect(sinGuardar()).toBe(true);
    await cambiar(leido);
    expect(sinGuardar()).toBe(false);
    await click(T.app.guardar);
    expect(sha256(entradas()[HOTEL_MAP_ENTRY]!)).toBe('633aef20dd81972ea47bb79af32e39ae05caa8e8148b3f2d685d4f5ee1f9bcd5');
  });

  it('moved and moved back: the same text as read is written as read, at the read revision', async () => {
    const leido = await abrirHotelEnMapa();
    await cambiar(conCheckIn(leido, 120));
    await cambiar(conCheckIn(leido, 80));
    expect(sinGuardar()).toBe(true);
    await click(T.app.guardar);
    expect(sinGuardar()).toBe(false);
    expect(strFromU8(entradas()[HOTEL_MAP_ENTRY]!)).toBe(HOTEL_MAP);
    expect(mocks.mapaCanvas!.mapa).toBe(leido);
  });
});

describe('a map name being typed, and the detached scenario window over a map (#1046)', () => {
  type Mapa = import('@lila-modeler/engine/project').MapDocument;
  type Nodo = import('@lila-modeler/engine/project').MapNode;
  const NODO = 'node-pl4nn1ng0001';
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')];
  const elegirMapa = async (nombre: string): Promise<void> => {
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === nombre)!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
  };
  const estado = () => container.querySelector('.archivo-estado')!.textContent;
  const nombreEn = (mapa: unknown): string | undefined => (mapa as Mapa).nodes.find((n): n is Nodo => 'id' in n && n.id === NODO)?.name;
  const guardado = () => nombreEn(vi.mocked(session.saveProject).mock.calls.at(-1)![0].maps!.find((m) => m.id === HOTEL_MAP_ID));
  const enMemoria = () => nombreEn(mocks.mapaCanvas!.mapa);
  /** `texto` in the name editor of the map canvas, not committed: as the real one, `complete` hands the map up. */
  const teclear = async (texto = 'Plan the season TYPED'): Promise<void> => {
    const { onCambio, mapa } = mocks.mapaCanvas!;
    let activa = true;
    mocks.edicionMapa = { isActive: () => activa, complete: () => {
      activa = false;
      const actual = mapa as unknown as Mapa;
      onCambio({ ...actual, nodes: actual.nodes.map((n) => ('id' in n && n.id === NODO ? { ...n, name: texto } : n)) } as never);
      marcarBorrador(mocks, false);
    } };
    await act(async () => marcarBorrador(mocks, true));
  };
  beforeEach(async () => {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(hotelWithMapsDocument());
    await click(T.app.abrir);
    await elegirMapa('Hotel');
  });
  afterEach(() => { mocks.edicionMapa = { isActive: () => false, complete: () => {} }; marcarBorrador(mocks, false); });

  it('counts as unsaved while it is typed, and ⌘S writes it', async () => {
    expect(estado()).toContain(T.app.guardado);
    await teclear();
    expect(estado()).toContain(T.app.sinGuardar);
    const salir = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(salir);
    expect(salir.defaultPrevented).toBe(true);
    await pulsar(document.body, mod('s'));
    expect(guardado()).toBe('Plan the season TYPED');
    expect(estado()).toContain(T.app.guardado);
  });

  it('is in the exported SVG and in the printout', async () => {
    await teclear();
    await pulsar(document.body, mod('p'));
    expect(mocks.imprimir.mock.calls.at(-1)![0]).toContain('TYPED');
    await teclear('Plan the season AGAIN');
    await act(async () => ejecutarArchivo(T.app.exportarSvg));
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalled());
    expect(await (mocks.descargar.mock.calls.at(-1)![0] as Blob).text()).toContain('AGAIN');
  });

  it('stays when the map is left for a process or another map', async () => {
    await teclear();
    await act(async () => pestanasProceso().find((b) => b.textContent === 'Check-in')!.click());
    await elegirMapa('Hotel');
    expect(enMemoria()).toBe('Plan the season TYPED');
    await teclear();
    await elegirMapa('Back office');
    expect(mocks.edicionMapa.isActive()).toBe(false);
    expect(estado()).toContain(T.app.sinGuardar);
  });

  it('the detached scenario window cannot start a run while a map is shown', async () => {
    const marco = document.createElement('iframe');
    document.body.append(marco);
    const hijo = marco.contentWindow!;
    vi.spyOn(hijo, 'close').mockImplementation(() => {});
    const abrir = vi.spyOn(window, 'open').mockReturnValue(hijo);
    try {
      const tab = pestanasProceso().find((b) => b.textContent === 'Check-in')!;
      await act(async () => tab.click());
      await act(async () => porEtiqueta(T.app.escenarioAcoplado).click());
      expect(mocks.panel.sinSimular).toBeNull();
      await elegirMapa('Hotel');
      expect(mocks.panel.enVentana).toBe(true);
      expect(mocks.panel.sinSimular).toBe(T.mapas.sinSimular);
      await act(async () => { mocks.panel.onSimular!(); });
      expect(mocks.gate).not.toHaveBeenCalled();
      expect(estado()).toContain(T.app.guardado);
      await act(async () => tab.click());
      expect(mocks.panel.sinSimular).toBeNull();
      await act(async () => { mocks.panel.onSimular!(); });
      expect(mocks.gate).toHaveBeenCalledOnce();
    } finally {
      abrir.mockRestore();
      marco.remove();
    }
  });

  it('a scenario edited in the detached window over a map is not simulated for the open comparison until a process is shown', async () => {
    const espera = async (): Promise<void> => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((listo) => { setTimeout(listo, 200); }); }); };
    await act(async () => pestanasProceso().find((b) => b.textContent === 'Check-in')!.click());
    await espera();
    await act(async () => mocks.duplicarPanel('copy.scenario.json', { version: 1, name: 'Copy', extends: 'as-is.scenario.json' }));
    await click(T.app.ejecutar);
    await espera();
    expect(container.querySelector('[data-mock="comparar"]')).not.toBeNull();
    await click(T.app.modos.modelar);
    await elegirMapa('Hotel');
    mocks.gate.mockClear();
    await act(async () => mocks.scenarioChange({ version: 1, name: 'AS-IS', run: { duration: 120 }, elements: {} }));
    await espera();
    expect(mocks.gate).not.toHaveBeenCalled();
    await act(async () => pestanasProceso().find((b) => b.textContent === 'Check-in')!.click());
    await espera();
    expect(mocks.gate).toHaveBeenCalled();
  });
});

describe('the map node panel in the shell (#795)', () => {
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')];
  const sinGuardar = () => container.textContent!.includes(T.app.sinGuardar);
  const entradas = () => unzipSync(encodeProject(vi.mocked(session.saveProject).mock.calls.at(-1)![0]));
  const campo = (etiqueta: string) => [...container.querySelectorAll<HTMLLabelElement>('.panel-mapa label.campo')]
    .find((l) => l.querySelector('span')?.textContent === etiqueta)!.querySelector<HTMLInputElement>('input, textarea')!;
  /** Types `texto` into a panel text field and leaves it (blur commits). */
  const escribirYSalir = async (el: HTMLInputElement, texto: string): Promise<void> => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      el.focus();
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, texto);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.blur());
  };
  async function abrirHotelEnMapa(): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(hotelWithMapsDocument());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === 'Hotel')!.click());
    await vi.waitFor(() => expect(container.querySelector('.panel-mapa')).not.toBeNull());
  }

  it.each([false, true])('the map name and description are stored at the read revision and saved with revision + 1 once (Advanced %s)', async (avanzado) => {
    if (avanzado) { localStorage.setItem(storageKey('avanzado'), '1'); await montar(); }
    await abrirHotelEnMapa();
    expect(campo(T.mapas.panel.nombreMapa).value).toBe('Hotel');
    // Typed and put back: nothing is written.
    await escribirYSalir(campo(T.mapas.panel.nombreMapa), 'Hotel');
    expect(sinGuardar()).toBe(false);
    await escribirYSalir(campo(T.mapas.panel.nombreMapa), 'Grand hotel');
    await escribirYSalir(campo(T.mapas.panel.descripcion), 'All of it.');
    expect(sinGuardar()).toBe(true);
    expect(mocks.mapaCanvas!.mapa.revision).toBe(1);
    expect(container.querySelector('.mapa-titulo')?.textContent ?? 'Grand hotel').toBe('Grand hotel');
    await click(T.app.guardar);
    expect(sinGuardar()).toBe(false);
    const escrito = JSON.parse(strFromU8(entradas()[HOTEL_MAP_ENTRY]!)) as { name: string; description: string; revision: number };
    expect([escrito.name, escrito.description, escrito.revision]).toEqual(['Grand hotel', 'All of it.', 2]);
    // An empty description removes the member; an empty name is refused.
    await escribirYSalir(campo(T.mapas.panel.descripcion), '');
    await escribirYSalir(campo(T.mapas.panel.nombreMapa), '  ');
    expect(campo(T.mapas.panel.nombreMapa).value).toBe('Grand hotel');
    expect(container.querySelector('.panel-mapa [role="status"]')?.textContent).toBe(T.mapas.panel.nombreMapaObligatorio);
    await click(T.app.guardar);
    const segundo = JSON.parse(strFromU8(entradas()[HOTEL_MAP_ENTRY]!)) as { name: string; revision: number };
    expect([segundo.name, 'description' in segundo, segundo.revision]).toEqual(['Grand hotel', false, 3]);
  });

  it('the panel follows the canvas selection; the right panel toggle hides and shows it', async () => {
    await abrirHotelEnMapa();
    await act(async () => mocks.mapaCanvas!.onSeleccion!(['node-pl4nn1ng0001']));
    expect(container.querySelector('.panel-mapa select')).not.toBeNull();
    await act(async () => mocks.mapaCanvas!.onSeleccion!(['node-pl4nn1ng0001', 'node-ch3ck1n00001']));
    expect(container.querySelector('.panel-mapa')!.textContent).toBe(T.mapas.panel.variosSeleccionados(2));
    expect(container.querySelector('.panel-mapa select')).toBeNull();
    // The right panel's toggle (⌘⇧P) applies to the map's panel as to the Properties panel.
    expect(conClase('sin-panel')).toBe(false);
    await pulsar(document.body, { key: 'P', metaKey: true, shiftKey: true });
    expect(conClase('sin-panel')).toBe(true);
    await pulsar(document.body, { key: 'P', metaKey: true, shiftKey: true });
    expect(conClase('sin-panel')).toBe(false);
  });
});

describe('map navigation: macroprocess → process → activity and back (#796)', () => {
  type Mapa = import('@lila-modeler/engine/project').MapDocument;
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')];
  const actuales = () => [...container.querySelectorAll('.diagramas [aria-current="true"]')].map((b) => b.textContent);
  /** The map shown, or `null` with a process on the canvas. */
  const mapa = () => container.querySelector('.mapa-titulo')?.textContent ?? null;
  const migas = () => container.querySelector('.volver-origen')?.textContent ?? null;
  const aviso = () => container.querySelector('.estado [role="status"]')?.textContent ?? null;
  const xmlDe = (doc: ProjectDocument, slug: string) => processesOf(doc).find((p) => p.slug === slug)!.model.xml;
  /** Whether the keyboard focus is on the map canvas, or on the BPMN canvas (its focusable `<svg>`). */
  const focoEnMapa = () => document.activeElement !== null && document.activeElement === container.querySelector('[data-mock="lienzo-mapa"]');
  const focoEnBpmn = () => document.activeElement !== null && document.activeElement === container.querySelector('.zona-modelo .djs-container svg');
  async function abrirHotel(doc: ProjectDocument = hotelWithMapsDocument()): Promise<void> {
    lienzoQueRecuerda();
    mocks.enfocar.mockImplementation(() => container.querySelector<SVGElement>('.zona-modelo .djs-container svg')!.focus());
    vi.mocked(session.openProject).mockResolvedValueOnce(doc);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  }
  async function elegirMapa(nombre: string): Promise<void> {
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === nombre)!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
  }
  /** The map canvas's activation of node `id` (a double-click, or Enter on it). */
  async function activar(id: string): Promise<void> {
    const nodo = (mocks.mapaCanvas!.mapa as unknown as Mapa).nodes.find((n) => 'id' in n && n.id === id);
    expect(nodo, id).toBeDefined();
    await act(async () => mocks.mapaCanvas!.onActivar!(nodo as never));
  }
  const volver = async () => { await act(async () => container.querySelector<HTMLButtonElement>('.volver-origen')!.click()); };

  it('Open the map → Hotel; Back office; its Billing opens the process; Back to Back office; Back to Hotel; no crumb', async () => {
    const doc = hotelWithMapsDocument();
    await abrirHotel(doc);
    await act(async () => botonMapas().click());
    expect(itemsMapas()[0]!.textContent).toBe(T.mapas.abrirElMapa);
    await act(async () => itemsMapas()[0]!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
    await activar('node-b4ck0ff1c301');
    expect([mapa(), migas()]).toEqual(['Back office', T.procesos.volverA('Hotel')]);
    const abiertos = mocks.abrir.mock.calls.length;
    await activar('node-b1ll1ng00002');
    expect(mocks.abrir.mock.calls.length).toBe(abiertos + 1);
    expect(mocks.abrir.mock.calls.at(-1)![0]).toBe(xmlDe(doc, 'billing'));
    expect([mapa(), actuales(), migas()]).toEqual([null, ['Billing'], T.procesos.volverA('Back office')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Back office', T.procesos.volverA('Hotel')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
  });

  it('Enter on Check-in from Hotel opens it; its call activity → Billing, Back to Check-in; Back; Back to Hotel: one trail for maps and calls', async () => {
    const doc = hotelWithMapsDocument();
    await abrirHotel(doc);
    await elegirMapa('Hotel');
    await activar('node-ch3ck1n00001');
    expect([mapa(), actuales(), migas()]).toEqual([null, ['Check-in'], T.procesos.volverA('Hotel')]);
    const billing = /<bpmn:process id="([^"]+)"/.exec(xmlDe(doc, 'billing'))![1]!;
    await act(async () => { mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: billing } } }); });
    expect([actuales(), migas()]).toEqual([['Billing'], T.procesos.volverA('Check-in')]);
    await volver();
    expect([mapa(), actuales(), migas()]).toEqual([null, ['Check-in'], T.procesos.volverA('Hotel')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
  });

  it('a refused switch (the file lock: a save in progress) leaves the user on the map, with no crumb', async () => {
    await abrirHotel();
    await elegirMapa('Hotel');
    let terminar!: () => void;
    vi.mocked(session.saveProject).mockImplementationOnce(() => new Promise((r) => { terminar = () => r(undefined as never); }));
    await click(T.app.guardar);
    await activar('node-b1ll1ng00001');
    expect([mapa(), actuales(), migas()]).toEqual(['Hotel', [T.mapas.pestana('Hotel')], null]);
    await act(async () => terminar());
    // The lock released, the same activation goes through.
    await activar('node-b1ll1ng00001');
    expect([mapa(), actuales(), migas()]).toEqual([null, ['Billing'], T.procesos.volverA('Hotel')]);
  });

  it('the cycle variant: Hotel → Back office → Up to Hotel → Hotel; Back twice; no hang', async () => {
    await abrirHotel(hotelWithMapsDocument('cycle'));
    await elegirMapa('Hotel');
    await activar('node-b4ck0ff1c301');
    await activar('node-b4ckh0m30001');
    expect([mapa(), migas()]).toEqual(['Hotel', T.procesos.volverA('Back office')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Back office', T.procesos.volverA('Hotel')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
  });

  it('dangling references: a notice naming what is missing, and no navigation; ids: `constructor` is a missing process', async () => {
    await abrirHotel(hotelWithMapsDocument('broken'));
    await elegirMapa('Broken references');
    const abiertos = mocks.abrir.mock.calls.length;
    await activar('node-m1ss1ngpr0c1');
    expect([mapa(), migas(), aviso()]).toEqual(['Broken references', null, T.mapas.destinoAusente.proceso('process-zz9m1ss1ng00')]);
    await activar('node-m1ss1ngm4p01');
    expect([mapa(), aviso()]).toEqual(['Broken references', T.mapas.destinoAusente.mapa('map-n3w3rf0rm4t1')]);
    expect(mocks.abrir.mock.calls.length).toBe(abiertos);

    await abrirHotel(hotelWithMapsDocument('ids'));
    await elegirMapa('Constructor');
    await activar('constructor');
    expect([mapa(), aviso()]).toEqual(['Constructor', T.mapas.destinoAusente.proceso('constructor')]);
    expect(actuales()).toEqual([T.mapas.pestana('Constructor')]);
  });

  it.each([
    [undefined, 'Hotel'], ['cycle', 'Back office'], ['broken', 'Broken references'], ['ids', 'Constructor'],
  ] as const)('Open the map (File menu, ⌘K) in the %s variant opens %s; hidden without maps', async (variante, esperado) => {
    const entrada = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.mapas.abrirElMapa);
    expect(entrada()).toBeUndefined();
    await abrirHotel(hotelWithMapsDocument(variante));
    await act(async () => entrada()!.click());
    await vi.waitFor(() => expect(mapa()).toBe(esperado));
    expect(migas()).toBeNull();
    // ⌘K: the same command, from a process.
    await act(async () => pestanasProceso()[0]!.click());
    expect(mapa()).toBeNull();
    await abrirConTeclado();
    await escribir(T.mapas.abrirElMapa);
    await teclaPaleta('Enter');
    await vi.waitFor(() => expect(mapa()).toBe(esperado));
  });

  it('Process tree → Billing → On maps «Hotel › Billing» shows Hotel with node-b1ll1ng00001 selected', async () => {
    await abrirHotel();
    await click(T.arbolProcesos.abrir);
    await vi.waitFor(() => expect(container.querySelector('[role="tree"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLElement>('[role="treeitem"][data-slug="billing"]')!.focus());
    expect([...container.querySelectorAll('.arbol-en-mapas li')].map((li) => li.textContent)).toEqual(['Back office › Billing', 'Hotel › Billing']);
    await click('Hotel › Billing');
    await vi.waitFor(() => expect(mocks.seleccionarMapa).toHaveBeenCalledWith('node-b1ll1ng00001'));
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
  });

  it('the outline beside the map: Enter on Check-out opens Check-out with «Back to Hotel»', async () => {
    await abrirHotel();
    await elegirMapa('Hotel');
    const items = [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice button')];
    expect(items.map((b) => b.textContent)).toContain('Check-out');
    await act(async () => items.find((b) => b.textContent === 'Check-out')!.click());
    expect([mapa(), actuales(), migas()]).toEqual([null, ['Check-out'], T.procesos.volverA('Hotel')]);
  });

  it('deleting a map that is in the trail drops it from the crumb; nothing of the trail is saved', async () => {
    await abrirHotel(hotelWithMapsDocument('cycle'));
    await elegirMapa('Back office');
    await activar('node-b4ckh0m30001');
    await activar('node-b4ck0ff1c301');
    // Trail: Back office, Hotel; Back office shown.
    expect([mapa(), migas()]).toEqual(['Back office', T.procesos.volverA('Hotel')]);
    await act(async () => porEtiqueta(T.mapas.borrarMapa('Back office')).click());
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('dialog.dialogo-mapa button')].find((b) => b.textContent === T.mapas.borrar)!.click());
    expect([mapa(), migas()]).toEqual([null, T.procesos.volverA('Hotel')]);
    await volver();
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
    await click(T.app.guardar);
    const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
    expect(JSON.stringify(guardado)).not.toMatch(/rastro|trail/i);
  });

  it('focus after a keyboard navigation (QA of #857): the canvas now shown takes it — outline, canvas Enter and Back, both directions', async () => {
    const doc = hotelWithMapsDocument();
    await abrirHotel(doc);
    await elegirMapa('Hotel');
    const entrada = (texto: string) => [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice button')].find((b) => b.textContent === texto)!;
    // Outline → sub-map: the map canvas.
    await act(async () => { entrada('Back office — map').focus(); entrada('Back office — map').click(); });
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    expect(mapa()).toBe('Back office');
    // Canvas Enter → process: the BPMN canvas.
    await activar('node-b1ll1ng00002');
    await vi.waitFor(() => expect(focoEnBpmn()).toBe(true));
    expect(actuales()).toEqual(['Billing']);
    // Back (from the crumb) → map: the map canvas.
    await act(async () => { container.querySelector<HTMLButtonElement>('.volver-origen')!.focus(); });
    await volver();
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    expect(mapa()).toBe('Back office');
    // The last Back, whose crumb goes away: the map canvas, not the body.
    await act(async () => { container.querySelector<HTMLButtonElement>('.volver-origen')!.focus(); });
    await volver();
    expect([mapa(), migas()]).toEqual(['Hotel', null]);
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    // Outline → process, then canvas Enter → sub-map, then Back → process.
    await act(async () => { entrada('Check-out').focus(); entrada('Check-out').click(); });
    await vi.waitFor(() => expect(focoEnBpmn()).toBe(true));
    expect(actuales()).toEqual(['Check-out']);
    await volver();
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    await activar('node-b4ck0ff1c301');
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    await activar('node-b1ll1ng00002');
    await vi.waitFor(() => expect(focoEnBpmn()).toBe(true));
    await act(async () => { container.querySelector<HTMLButtonElement>('.volver-origen')!.focus(); });
    await volver();
    await vi.waitFor(() => expect(focoEnMapa()).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('a call-activity Back to a process focuses the BPMN canvas', async () => {
    const doc = hotelWithMapsDocument();
    await abrirHotel(doc);
    const billing = /<bpmn:process id="([^"]+)"/.exec(xmlDe(doc, 'billing'))![1]!;
    await act(async () => { mocks.dobleClic({ element: { type: 'bpmn:CallActivity', businessObject: { calledElement: billing } } }); });
    expect(migas()).toBe(T.procesos.volverA('Check-in'));
    await act(async () => { container.querySelector<HTMLButtonElement>('.volver-origen')!.focus(); });
    await volver();
    await vi.waitFor(() => expect(focoEnBpmn()).toBe(true));
    expect(actuales()).toEqual(['Check-in']);
  });

  it('the «On maps» request dies when its map is left; the missing-target notice goes on a later move; a self-target pushes nothing', async () => {
    await abrirHotel(hotelWithMapsDocument('broken'));
    await click(T.arbolProcesos.abrir);
    await vi.waitFor(() => expect(container.querySelector('[role="tree"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLElement>('[role="treeitem"][data-slug="billing"]')!.focus());
    await click('Hotel › Billing');
    await vi.waitFor(() => expect(mocks.seleccionarMapa).toHaveBeenCalledWith('node-b1ll1ng00001'));
    expect([...container.querySelectorAll('.mapa-indice [aria-current="true"]')].map((b) => b.textContent)).toEqual(['Billing']);
    await act(async () => pestanasProceso()[0]!.click());
    mocks.seleccionarMapa.mockClear();
    await elegirMapa('Hotel');
    expect(mocks.seleccionarMapa).not.toHaveBeenCalled();
    await elegirMapa('Broken references');
    await activar('node-m1ss1ngpr0c1');
    expect(aviso()).toBe(T.mapas.destinoAusente.proceso('process-zz9m1ss1ng00'));
    // «Itself» targets its own map: shown again, nothing pushed, and the notice is gone.
    await activar('node-s3lfc1rcl001');
    expect([mapa(), migas(), aviso()]).toEqual(['Broken references', null, null]);
  });
});

describe('export and print a map; the native menu knows when a map is shown (#797)', () => {
  type Mapa = import('@lila-modeler/engine/project').MapDocument;
  const botonMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas button')].find((b) => b.textContent === T.mapas.boton)!;
  const itemsMapas = () => [...container.querySelectorAll<HTMLButtonElement>('.diagramas [role="menuitem"]')];
  const mapa = () => container.querySelector('.mapa-titulo')?.textContent ?? null;
  const TOKENS = { '--diagram-fill': '#FAF7FF', '--diagram-stroke': '#3B2A63', '--diagram-label': '#22163D' } as const;
  async function abrirHotel(doc: ProjectDocument = hotelWithMapsDocument()): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(doc);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  }
  async function elegirMapa(nombre: string): Promise<void> {
    await act(async () => botonMapas().click());
    await act(async () => itemsMapas().find((b) => b.textContent === nombre)!.click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
  }
  /** The last download: its text and its file name. */
  async function descargado(): Promise<[string, string]> {
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalled());
    const [blob, nombre] = mocks.descargar.mock.calls.at(-1)! as [Blob, string];
    return [await blob.text(), nombre];
  }
  const tema = (doc: ProjectDocument, id: string) => renderMapSvg(doc, id, {
    look: 'theme', canvas: (mocks.mapaCanvas as unknown as { canvas: 'light' | 'dark' }).canvas,
    colors: { fill: TOKENS['--diagram-fill'], stroke: TOKENS['--diagram-stroke'], label: TOKENS['--diagram-label'] },
  });
  beforeEach(() => { for (const [k, v] of Object.entries(TOKENS)) document.documentElement.style.setProperty(k, v); });
  afterEach(() => { for (const k of Object.keys(TOKENS)) document.documentElement.style.removeProperty(k); });

  it('Hotel shown: Export SVG is renderMapSvg in the theme look as Hotel.svg; PNG and Print take the paper SVG; ⌘K and ⌘P too', async () => {
    const doc = hotelWithMapsDocument();
    await abrirHotel(doc);
    await elegirMapa('Hotel');
    mocks.exportarSvg.mockClear();
    await act(async () => ejecutarArchivo(T.app.exportarSvg));
    const [svg, nombre] = await descargado();
    expect([svg, nombre]).toEqual([tema(doc, HOTEL_MAP_ID), 'Hotel.svg']);
    expect(svg).toContain(`fill="${TOKENS['--diagram-fill']}"`);
    expect((mocks.descargar.mock.calls.at(-1)![0] as Blob).type).toBe('image/svg+xml');

    const papel = renderMapSvg(doc, HOTEL_MAP_ID, { look: 'paper' });
    const png = new Blob(['png'], { type: 'image/png' });
    mocks.aPng.mockResolvedValue(png);
    await act(async () => ejecutarArchivo(T.app.exportarPng));
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
    expect(mocks.aPng).toHaveBeenCalledExactlyOnceWith(papel);
    expect(mocks.descargar).toHaveBeenLastCalledWith(png, 'Hotel.png');

    await act(async () => ejecutarArchivo(T.app.imprimirPdf));
    expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith(papel, 'Hotel');
    // Paper: white fill and black stroke for uncoloured Check-in, the palette for the coloured ones.
    const hoja = new DOMParser().parseFromString(mocks.imprimir.mock.calls[0]![0] as string, 'image/svg+xml');
    const caja = (id: string) => hoja.querySelector(`[data-map-node="${id}"] > rect`)!;
    expect([caja('node-ch3ck1n00001').getAttribute('fill'), caja('node-ch3ck1n00001').getAttribute('stroke')]).toEqual(['#FFFFFF', '#000000']);
    expect(caja('node-arch1v300001').getAttribute('fill')).toBe('#C8E6C9');

    // ⌘P prints the map; ⌘K lists the exports and runs them on the map.
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', metaKey: true, ctrlKey: true, cancelable: true })); });
    expect(mocks.imprimir).toHaveBeenCalledTimes(2);
    expect(mocks.imprimir).toHaveBeenLastCalledWith(papel, 'Hotel');
    await abrirConTeclado();
    await escribir(T.app.exportarSvg);
    await teclaPaleta('Enter');
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(3));
    expect(await descargado()).toEqual([tema(doc, HOTEL_MAP_ID), 'Hotel.svg']);
    // The BPMN canvas was never asked for a picture, and no notice was shown.
    expect(mocks.exportarSvg).not.toHaveBeenCalled();
    expect(container.querySelector('.estado [role="alert"].error')).toBeNull();
  });

  it('an unsaved move of Check-in (+40) is in the export: the link reads 280,270 → 320,270', async () => {
    await abrirHotel();
    await elegirMapa('Hotel');
    const actual = mocks.mapaCanvas!.mapa as unknown as Mapa;
    const movido: Mapa = { ...actual, nodes: actual.nodes.map((n) => ('x' in n && n.id === 'node-ch3ck1n00001' ? { ...n, x: n.x + 40 } : n)) };
    await act(async () => mocks.mapaCanvas!.onCambio(movido as never));
    await act(async () => ejecutarArchivo(T.app.exportarSvg));
    const [svg] = await descargado();
    const puntos = /<g data-map-link="link-1n2out000001"><polyline points="([^"]+)"/.exec(svg)![1]!.split(' ');
    expect([puntos[0], puntos.at(-1)]).toEqual(['280,270', '320,270']);
    expect(session.saveProject).not.toHaveBeenCalled();
  });

  it.each([
    ['broken', 'Broken references'],
    ['ids', 'Constructor'],
  ] as const)('the %s variant: %s exports as renderMapSvg draws it, under a sanitised file name', async (variante, nombre) => {
    const doc = hotelWithMapsDocument(variante);
    const mapaId = doc.maps!.find((m) => m.name === nombre)!.id;
    await abrirHotel(doc);
    await elegirMapa(nombre);
    await act(async () => ejecutarArchivo(T.app.exportarSvg));
    const [svg, archivo] = await descargado();
    expect([svg, archivo]).toEqual([tema(doc, mapaId), `${nombre}.svg`]);
    if (variante === 'broken') {
      // The broken nodes carry their missing target with the marker; no link is drawn (§ 8.2).
      for (const ausente of ['>process-zz9m1ss1ng00</tspan>', '>! map-n3w3rf0rm4t1</tspan>']) expect(svg).toContain(ausente);
      expect(svg).toContain('stroke-dasharray="6 4"');
      expect(svg).not.toContain('<polyline');
    } else expect(svg).toContain('<g data-map-node="constructor">');
  });

  it('with a process shown the exports are the BPMN ones, byte for byte, also after a map was shown', async () => {
    mocks.exportarSvg.mockImplementation(async ({ papel }: { papel: boolean }) => (papel ? '<svg id="papel"/>' : '<svg id="tema"/>'));
    mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    await abrirHotel();
    const antes: unknown[][] = [];
    for (const pasada of [0, 1]) {
      mocks.descargar.mockClear();
      mocks.imprimir.mockClear();
      mocks.aPng.mockClear();
      await act(async () => ejecutarArchivo(T.app.exportarSvg));
      await act(async () => ejecutarArchivo(T.app.exportarPng));
      await act(async () => ejecutarArchivo(T.app.imprimirPdf));
      await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
      const [svg, nombreSvg] = mocks.descargar.mock.calls[0]! as [Blob, string];
      const vuelta = [await svg.text(), nombreSvg, mocks.aPng.mock.calls, mocks.descargar.mock.calls[1]![1], mocks.imprimir.mock.calls];
      expect(vuelta[0]).toBe('<svg id="tema"/>');
      expect(vuelta[2]).toEqual([['<svg id="papel"/>']]);
      if (pasada === 0) {
        antes.push(...vuelta);
        await elegirMapa('Hotel');
        await act(async () => pestanasProceso()[0]!.click());
        expect(mapa()).toBeNull();
      } else expect(vuelta).toEqual(antes);
    }
  });

  it('reports map and maps with the menu state; File → Open the map from the native menu shows Hotel', async () => {
    const setMenuState = vi.fn();
    const puente = puenteRecuperacion(null, { setMenuState });
    await montar();
    await abrirDocumento(hotelRepository());
    expect(setMenuState).toHaveBeenLastCalledWith({ catalog: true, loose: false, undoCatalog: false, map: false, maps: false });
    await abrirHotel();
    expect(setMenuState).toHaveBeenLastCalledWith({ catalog: true, loose: false, undoCatalog: false, map: false, maps: true });
    await act(async () => { puente.menu('abrirMapa'); });
    await vi.waitFor(() => expect(mapa()).toBe('Hotel'));
    expect(setMenuState).toHaveBeenLastCalledWith({ catalog: true, loose: false, undoCatalog: false, map: true, maps: true });
    await act(async () => pestanasProceso()[0]!.click());
    expect(setMenuState).toHaveBeenLastCalledWith({ catalog: true, loose: false, undoCatalog: false, map: false, maps: true });
    // A loose diagram has no maps.
    vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p797', 'Suelto'), loose: true } as ProjectDocument);
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    expect(setMenuState).toHaveBeenLastCalledWith({ catalog: false, loose: true, undoCatalog: false, map: false, maps: false });
    // An action that still arrives there opens nothing.
    await act(async () => { puente.menu('abrirMapa'); });
    expect(mapa()).toBeNull();
  });
});

it('the organization chart opens from the File menu and ⌘K and hands a row to the catalog panel (#790)', async () => {
  lienzoQueRecuerda();
  await abrirDocumento(hotelOrgRepository());
  await click(T.organigrama.abrir);
  const carta = () => container.querySelector<HTMLDialogElement>('dialog.organigrama');
  expect(carta()?.open).toBe(true);
  await act(async () => { [...carta()!.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent === 'Dana Kowal')!.click(); });
  expect(carta()).toBeNull();
  const panel = container.querySelector<HTMLDialogElement>('dialog.catalogo')!;
  expect(panel.querySelector('.catalogo-objeto[aria-current="true"] .nombre')!.textContent).toBe('Dana Kowal');
  await act(async () => { panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  await abrirConTeclado();
  await escribir(T.organigrama.abrir);
  expect(opciones()).toEqual([T.organigrama.abrir]);
  await teclaPaleta('Enter');
  expect(carta()?.open).toBe(true);
});

it('a pool link added in the catalog panel is checked against the processes and saved (#792)', async () => {
  lienzoQueRecuerda();
  const doc = hotelRepository();
  await abrirRepositorio({ ...doc, scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn', resources: { cashier: { capacity: 1 } } } }, scenarioRevisions: { 'as-is.scenario.json': 1 } });
  await asentarReparse();
  await abrirCatalogo();
  await elegirEnCatalogo('Auditor');
  const panel = (): HTMLElement => container.querySelector<HTMLElement>('.catalogo-pools')!;
  const poner = async (etiqueta: string, valor: string): Promise<void> => {
    const s = panel().querySelector<HTMLSelectElement>(`[aria-label="${etiqueta}"]`)!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(s, valor); s.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const P = T.catalogo.panel.pools;
  await act(async () => { [...panel().querySelectorAll('button')].find((b) => b.textContent === P.anadir)!.click(); });
  await poner(P.proceso(1), processesOf(doc)[0]!.id!);
  await poner(P.pool(1), 'cashier');
  await escapeEnCatalogo();
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.catalog!.find((o) => o.name === 'Auditor')!.poolLinks).toEqual([{ process: processesOf(doc)[0]!.id, pool: 'cashier' }]);
});

it('controls and risk scales are written from the catalog panel and saved; a scale in use is refused with its risks (#773)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  await abrirCatalogo();
  const P = T.catalogo.panel;
  const panel = panelCatalogo()!;
  const pulsarTexto = async (texto: string): Promise<void> => {
    await act(async () => { [...panel.querySelectorAll('button')].find((b) => b.textContent === texto)!.click(); });
  };
  await elegirEnCatalogo('Daily booking reconciliation');
  const casilla = panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => { casilla.click(); });
  // «New object» → a risk scale gets its levels, or the engine would refuse it.
  const tipo = panel.querySelector<HTMLSelectElement>(`[aria-label="${P.nuevoTipo}"]`)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(tipo, 'risk-scale'); tipo.dispatchEvent(new Event('change', { bubbles: true })); });
  teclear(campoCatalogo(P.nuevoNombre), 'Second');
  await pulsarTexto(P.crear);
  await elegirEnCatalogo('5 × 5');
  await pulsarTexto(P.escala.quitarProbabilidad('Almost certain'));
  await pulsarTexto(P.escala.confirmarQuitar);
  expect([...panel.querySelectorAll('.catalogo-en-uso button')].map((b) => b.textContent)).toEqual(['Lost key cards']);
  expect(panel.querySelector('.catalogo-error')).toBeNull();
  await pulsarTexto('Lost key cards');
  expect(panel.querySelector('section.catalogo-detalle')!.textContent).toContain(LOST_KEYS);
  await escapeEnCatalogo();
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const objeto = (id: string) => guardado.catalog!.find((o) => o.id === id)!;
  expect(objeto(RECONCILIATION)).not.toHaveProperty('key');
  expect(objeto(SCALE_5X5).revision).toBe(1);
  expect(guardado.catalog!.find((o) => o.name === 'Second')!.likelihoodLevels).toEqual(T.catalogo.escalaPorDefecto.likelihoodLevels);
});

it('risks are created and adopted from the pickers; a process-level use reads «the process» and leaves the live canvas with its control (#798)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  await act(async () => { await mocks.catalogo!.crear('risk', 'Wrong room'); });
  await act(async () => { await mocks.catalogo!.adoptar('risk', 'risk-legacy'); });
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect(guardado.catalog!.filter((o) => o.name === 'Wrong room' || o.id === 'risk-legacy').map((o) => o.type)).toEqual(['risk', 'risk']);

  await abrirCatalogo();
  const P = T.catalogo.panel;
  await elegirEnCatalogo('Daily booking reconciliation');
  const usos = [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('section.catalogo-detalle .catalogo-uso')];
  const delProceso = P.usoProceso('Check-in', P.elProceso, P.relaciones.controlRef);
  expect(usos.map((b) => b.textContent)).toEqual([delProceso, P.usoObjeto('Overbooking', P.campos.controlRefs)]);
  mocks.seleccionar.mockClear();
  await act(async () => { usos[0]!.click(); });
  expect(mocks.seleccionar.mock.calls).toEqual([[[]]]);

  await abrirCatalogo();
  await elegirEnCatalogo('Daily booking reconciliation');
  const pulsar = async (texto: string): Promise<void> => {
    await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === texto)!.click(); });
  };
  mocks.referencias.mockClear();
  await pulsar(P.borrar);
  await pulsar(P.quitarYBorrar);
  await vi.waitFor(() => expect(mocks.referencias).toHaveBeenCalled());
  expect(mocks.referencias.mock.calls.at(-1)![0].get('Process_CheckIn')).toEqual([]);
});

it('the risk form writes owner and controls through the app, the assessment untouched, and undoes it (#774)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  await abrirCatalogo();
  const P = T.catalogo.panel;
  const elegirOpcion = async (etiqueta: string, texto: string): Promise<void> => {
    const campo = campoCatalogo(etiqueta);
    await act(async () => { campo.focus(); });
    teclear(campo, texto);
    await act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  };
  await elegirEnCatalogo('Overbooking');
  await act(async () => { campoCatalogo(P.listaAnadirA(P.campos.controlRefs)).click(); });
  await elegirOpcion(`${P.campos.controlRefs} 2`, 'Key card');
  await elegirEnCatalogo('Guest data leak');
  await act(async () => { campoCatalogo(P.listaQuitar(P.campos.controlRefs, 2)).click(); });
  await elegirEnCatalogo('Archived records lost');
  await elegirOpcion(P.campos.ownerRef, 'Recept');
  expect(panelCatalogo()!.querySelector('.catalogo-error')).toBeNull();
  await escapeEnCatalogo();
  await click(T.app.guardar);
  const guardado = () => vi.mocked(session.saveProject).mock.calls.at(-1)![0].catalog!;
  const objeto = (id: string) => guardado().find((o) => o.id === id)!;
  const antes = (id: string) => RISK_CATALOG.find((o) => o.id === id)!;
  expect(objeto(OVERBOOKING)).toEqual({ ...antes(OVERBOOKING), controlRefs: [RECONCILIATION, KEY_CARD_AUDIT], revision: 2 });
  expect(objeto(DATA_LEAK)).toEqual({ ...antes(DATA_LEAK), controlRefs: [TOKENISATION], revision: 2 });
  expect(objeto(ARCHIVE_LOST)).toEqual({ ...antes(ARCHIVE_LOST), ownerRef: RECEPTIONIST_HOTEL, revision: 2 });

  await abrirCatalogo();
  await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.deshacer)!.click(); });
  await escapeEnCatalogo();
  await click(T.app.guardar);
  expect(objeto(ARCHIVE_LOST)).toEqual(antes(ARCHIVE_LOST));
});

it('the risk form assesses through the app: a refusal is worded, a write is saved and undone (#813)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  await abrirCatalogo();
  const E = T.catalogo.panel.evaluacion;
  const nivel = async (etiqueta: string, valor: string): Promise<void> => {
    const select = campoCatalogo(etiqueta) as unknown as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, valor);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  await elegirEnCatalogo('Lost key cards');
  const fecha = campoCatalogo(E.fecha);
  await act(async () => { fecha.focus(); });
  teclear(fecha, '2026-12-01');
  await act(async () => { fecha.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(panelCatalogo()!.querySelector('.catalogo-error')?.textContent).toBe(T.catalogo.error(E.rechazo.reparar)));
  await elegirEnCatalogo('No-show without deposit');
  await nivel(E.ejes.inherentLikelihood, '2');
  await nivel(E.ejes.inherentImpact, '3');
  expect(panelCatalogo()!.querySelector('.catalogo-error')).toBeNull();
  await escapeEnCatalogo();
  await click(T.app.guardar);
  const objeto = () => vi.mocked(session.saveProject).mock.calls.at(-1)![0].catalog!.find((o) => o.id === NO_SHOW)!;
  const antes = RISK_CATALOG.find((o) => o.id === NO_SHOW)!;
  expect(objeto()).toEqual({ ...antes, revision: 2, inherentLikelihood: 2, inherentImpact: 3 });

  await abrirCatalogo();
  await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.deshacer)!.click(); });
  await escapeEnCatalogo();
  await click(T.app.guardar);
  expect(objeto()).toEqual(antes);
});

// ---------- risk register: File menu, ⌘K, native menu, live canvas, navigation (#782) ----------

const registro = () => container.querySelector<HTMLDialogElement>('dialog.registro-riesgos');
const botonRegistro = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.registroRiesgos.abrir)!;
async function registroListo(): Promise<void> {
  expect(registro()?.open).toBe(true);
  await vi.waitFor(() => { expect(registro()!.textContent).not.toContain(T.registroRiesgos.pendiente); });
}
const escapeEnRegistro = () => act(async () => { registro()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
const enRegistro = async (texto: string, fila?: string): Promise<void> => {
  const raiz: ParentNode = fila === undefined ? registro()! : [...registro()!.querySelectorAll('tbody tr')].find((tr) => tr.children[0]!.textContent === fila)!;
  await act(async () => { [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto)!.click(); });
};

it('the risk register opens from the File menu, ⌘K and the native menu; Esc returns the focus; a loose diagram has it disabled (#782)', async () => {
  lienzoQueRecuerda();
  let menuNativo: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menuNativo = cb; return () => {}; }, setMenuState: vi.fn(),
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  // A version 1 or 2 project: enabled, and there is nothing to list.
  await abrirDocumento(proyecto('p782', 'Sin catálogo') as ProjectDocument);
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const entradas = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect(entradas.indexOf(T.registroRiesgos.abrir)).toBe(entradas.indexOf(T.organigrama.abrir) + 1);
  menu.open = true;
  botonRegistro().focus();
  await act(async () => { botonRegistro().click(); });
  await registroListo();
  expect(menu.open).toBe(false);
  expect(registro()!.textContent).toContain(T.registroRiesgos.vacio);
  await escapeEnRegistro();
  expect(registro()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.registroRiesgos.abrir);
  expect(opciones()).toEqual([T.registroRiesgos.abrir]);
  await teclaPaleta('Enter');
  await registroListo();
  await escapeEnRegistro();
  await act(async () => { menuNativo!('registroRiesgos'); });
  await registroListo();
  await escapeEnRegistro();

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p782s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect([botonRegistro().disabled, botonRegistro().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await act(async () => { menuNativo!('registroRiesgos'); });
  expect(registro()).toBeNull();
  await abrirConTeclado();
  await escribir(T.registroRiesgos.abrir);
  expect(opciones()).toEqual([]);
});

it('the risk register reads the canvas unsaved, goes to elements and processes, says when it cannot, and opens a risk in the catalog (#782)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = await riskHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  const abrir = async (): Promise<void> => {
    await act(async () => { botonRegistro().click(); });
    await registroListo();
  };
  // A reference added on the canvas, not saved.
  const sinGuardar = await annotateElement(doc.model.xml, 'Task_Greet', { refs: { riskRef: [OVERBOOKING] } });
  mocks.exportXml.mockImplementation(async () => sinGuardar);
  await abrir();
  await act(async () => { registro()!.querySelectorAll<HTMLInputElement>('.registro-alcance input')[1]!.click(); });
  expect([...registro()!.querySelectorAll('tbody th')].map((th) => th.textContent)).toContain('Greet guest');
  await escapeEnRegistro();

  mocks.exportXml.mockImplementation(async () => lienzo.xml());
  await abrir();
  mocks.seleccionar.mockClear();
  await enRegistro('Check-out', 'Lost key cards');
  expect(registro()).toBeNull();
  expect(pestanasProceso()[2]!.getAttribute('aria-current')).toBe('true');
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Close', { centrar: true });

  await abrir();
  await enRegistro(T.registroRiesgos.usoProceso('Billing'));
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  expect(mocks.seleccionar).toHaveBeenLastCalledWith([]);

  // The canvas draws no such element.
  mocks.elemento = () => undefined;
  await abrir();
  await enRegistro('Archive', 'Archived records lost');
  expect(container.textContent).toContain(T.registroRiesgos.sinDibujo('File documents'));
  mocks.elemento = undefined;
  // The next navigation that works takes the notice away.
  await abrir();
  await enRegistro('Check-out', 'Lost key cards');
  expect(container.textContent).not.toContain(T.registroRiesgos.sinDibujo('File documents'));

  await abrir();
  await enRegistro('Overbooking', 'Overbooking');
  expect(registro()).toBeNull();
  expect(panelCatalogo()?.open).toBe(true);
  expect(panelCatalogo()!.querySelector('section.catalogo-detalle')!.getAttribute('aria-label')).toBe(T.catalogo.panel.detalle('Overbooking'));
});

// ---------- risk heatmap: File menu, ⌘K, native menu, catalog panel (#785) ----------

const mapa = () => container.querySelector<HTMLDialogElement>('dialog.mapa-riesgos');
const escapeEnMapa = () => act(async () => { mapa()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

it('the risk heatmap opens from the File menu, ⌘K and the native menu, opens a risk in the catalog; a loose diagram has it disabled (#785)', async () => {
  lienzoQueRecuerda();
  let menuNativo: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menuNativo = cb; return () => {}; }, setMenuState: vi.fn(),
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const entradas = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect(entradas.indexOf(T.mapaRiesgos.abrir)).toBe(entradas.indexOf(T.registroRiesgos.abrir) + 1);
  menu.open = true;
  const entrada = [...menu.querySelectorAll('button')].find((b) => b.textContent === T.mapaRiesgos.abrir)!;
  entrada.focus();
  await act(async () => { entrada.click(); });
  expect(mapa()?.open).toBe(true);
  expect(menu.open).toBe(false);
  await escapeEnMapa();
  expect(mapa()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.mapaRiesgos.abrir);
  expect(opciones()).toEqual([T.mapaRiesgos.abrir]);
  await teclaPaleta('Enter');
  expect(mapa()?.open).toBe(true);
  await escapeEnMapa();
  await act(async () => { menuNativo!('mapaRiesgos'); });
  await act(async () => { [...mapa()!.querySelectorAll('button')].find((b) => b.textContent === 'Overbooking')!.click(); });
  expect(mapa()).toBeNull();
  const panel = container.querySelector<HTMLDialogElement>('dialog.catalogo')!;
  expect(panel.open).toBe(true);
  expect(panel.querySelector('.catalogo-objeto[aria-current="true"]')!.textContent).toContain('Overbooking');
  await act(async () => { panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p785s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const suelta = [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.mapaRiesgos.abrir)!;
  expect([suelta.disabled, suelta.title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await act(async () => { menuNativo!('mapaRiesgos'); });
  expect(mapa()).toBeNull();
  await abrirConTeclado();
  await escribir(T.mapaRiesgos.abrir);
  expect(opciones()).toEqual([]);
});

it('the risk heatmap follows an assessment made in the catalog panel, and its undo (#785, #813)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await riskHotelRepository());
  await asentarReparse();
  const E = T.catalogo.panel.evaluacion;
  const abrirMapa = () => act(async () => {
    [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.mapaRiesgos.abrir)!.click();
  });
  /** «No-show without deposit» as the reopened heatmap has it: the header of its cell's row and its column, or its list. */
  const donde = async (): Promise<string> => {
    await abrirMapa();
    const b = [...mapa()!.querySelectorAll('button')].find((x) => x.textContent === 'No-show without deposit')!;
    const td = b.closest('td');
    const sitio = td === null ? b.closest('[data-lista]')!.getAttribute('data-lista')!
      : `${td.parentElement!.querySelector('th')!.textContent!.split(' ')[0]},${td.cellIndex}`;
    await escapeEnMapa();
    return sitio;
  };
  const nivel = async (etiqueta: string, valor: string): Promise<void> => {
    const select = campoCatalogo(etiqueta) as unknown as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, valor);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  expect(await donde()).toBe('sin-evaluar');
  await abrirCatalogo();
  await elegirEnCatalogo('No-show without deposit');
  await nivel(E.ejes.inherentLikelihood, '2');
  await nivel(E.ejes.inherentImpact, '3');
  await escapeEnCatalogo();
  expect(await donde()).toBe('2,3');
  await abrirCatalogo();
  await act(async () => { [...panelCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.deshacer)!.click(); });
  await escapeEnCatalogo();
  expect(await donde()).toBe('sin-evaluar');
});

// ---------- risk–control matrix: File menu, ⌘K, native menu, live canvas, navigation (#787) ----------

const matrizRiesgos = () => container.querySelector<HTMLDialogElement>('dialog.matriz-riesgos');
const botonMatrizRiesgos = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.matrizRiesgos.abrir)!;
async function matrizRiesgosLista(): Promise<void> {
  expect(matrizRiesgos()?.open).toBe(true);
  await vi.waitFor(() => { expect(matrizRiesgos()!.querySelectorAll<HTMLButtonElement>('header .boton')[1]!.disabled).toBe(false); });
}
const escapeEnMatriz = () => act(async () => { matrizRiesgos()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
const enMatriz = async (texto: string): Promise<void> => {
  await act(async () => { [...matrizRiesgos()!.querySelectorAll('button')].find((b) => b.textContent === texto)!.click(); });
};

it('the risk–control matrix opens from the File menu, ⌘K and the native menu; Esc returns the focus; a loose diagram has it disabled (#787)', async () => {
  lienzoQueRecuerda();
  let menuNativo: ((a: unknown) => void) | null = null;
  vi.stubGlobal('lila', { onMenu: (cb: (a: unknown) => void) => { menuNativo = cb; return () => {}; }, setMenuState: vi.fn(),
    pendingOpenPath: async () => null, onOpenPath: () => () => {},
    readSettings: async () => ({}), writeSettings: async () => {} });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  await abrirDocumento(proyecto('p787', 'Sin catálogo') as ProjectDocument);
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  const entradas = [...menu.querySelectorAll('button')].map((b) => b.textContent);
  expect([T.mapaRiesgos.abrir, T.matrizRiesgos.abrir].map((e) => entradas.indexOf(e) - entradas.indexOf(T.registroRiesgos.abrir))).toEqual([1, 2]);
  menu.open = true;
  botonMatrizRiesgos().focus();
  await act(async () => { botonMatrizRiesgos().click(); });
  await matrizRiesgosLista();
  expect(menu.open).toBe(false);
  expect(matrizRiesgos()!.textContent).toContain(T.matrizRiesgos.vacio);
  await escapeEnMatriz();
  expect(matrizRiesgos()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.matrizRiesgos.abrir);
  expect(opciones()).toEqual([T.matrizRiesgos.abrir]);
  await teclaPaleta('Enter');
  await matrizRiesgosLista();
  await escapeEnMatriz();
  await act(async () => { menuNativo!('matrizRiesgosControles'); });
  await matrizRiesgosLista();
  await escapeEnMatriz();

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p787s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect(container.textContent).toContain(T.app.diagramaSuelto);
  expect([botonMatrizRiesgos().disabled, botonMatrizRiesgos().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await act(async () => { menuNativo!('matrizRiesgosControles'); });
  expect(matrizRiesgos()).toBeNull();
  await abrirConTeclado();
  await escribir(T.matrizRiesgos.abrir);
  expect(opciones()).toEqual([]);
});

it('the matrix reads the canvas unsaved, goes to an element and to a process, and opens a control in the catalog (#787)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = await riskHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  const abrir = async (): Promise<void> => {
    await act(async () => { botonMatrizRiesgos().click(); });
    await matrizRiesgosLista();
    await enMatriz(T.matrizRiesgos.pestanaCobertura);
  };
  // A control added on `Close the stay`, not saved.
  await abrir();
  await enMatriz('Check-out — Close the stay — Lost key cards');
  expect(matrizRiesgos()).toBeNull();
  expect(pestanasProceso()[2]!.getAttribute('aria-current')).toBe('true');
  expect(mocks.seleccionar).toHaveBeenLastCalledWith('Task_Close', { centrar: true });

  const sinGuardar = await annotateElement(lienzo.xml(), 'Task_Close', { refs: { controlRef: [KEY_CARD_AUDIT] } });
  mocks.exportXml.mockImplementation(async () => sinGuardar);
  await abrir();
  expect(matrizRiesgos()!.textContent).not.toContain('Close the stay');
  // Where a control is performed is not which risks it addresses (RM-03 § 5.2).
  expect(matrizRiesgos()!.textContent).toContain(T.matrizRiesgos.sinRiesgos(1));
  mocks.exportXml.mockImplementation(async () => lienzo.xml());

  await escapeEnMatriz();
  await abrir();
  await enMatriz('Billing — the process — Guest data leak');
  expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true');
  expect(mocks.seleccionar).toHaveBeenLastCalledWith([]);

  await abrir();
  await enMatriz('Key card audit');
  expect(matrizRiesgos()).toBeNull();
  expect(panelCatalogo()?.open).toBe(true);
  expect(panelCatalogo()!.querySelector('section.catalogo-detalle')!.getAttribute('aria-label')).toBe(T.catalogo.panel.detalle('Key card audit'));
});

it('#924: a finished run carries savedAt into the saved project', async () => {
  await ejecutarTrasReparse();
  await click(T.app.guardar);
  const [run] = vi.mocked(session.saveProject).mock.calls.at(-1)![0].runs;
  expect(run!.savedAt).toBe(new Date(Date.parse(run!.savedAt!)).toISOString());
});

it('#924: after reopening, Results shows the last saved run of the scenario, and without dates the last by id', async () => {
  const { avisar, reload } = await montarConVigilancia();
  const pedido = decodeLila(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila')));
  const nombre = 'as-is.scenario.json';
  const escenario = pedido.scenarios[nombre] as { run: Record<string, unknown> };
  const entradas = (seed: number) => ({ ...escenario, run: { ...escenario.run, seed, duration: 600, warmup: 0, replications: 1 } });
  const { ir: irPedido } = await parseBpmn(pedido.model.xml, { scenarios: Object.values(pedido.scenarios) });
  const result = simulate(irPedido, entradas(7) as unknown as Parameters<typeof simulate>[1], { log: false });
  const corrida = (id: string, seed: number, savedAt?: string) => ({ id, scenarioName: nombre, result, ...(savedAt === undefined ? {} : { savedAt }),
    inputs: { modelRevision: pedido.model.revision, scenarioRevision: pedido.scenarioRevisions[nombre] ?? 0, xml: pedido.model.xml, scenario: entradas(seed) } });
  const semilla = async (seed: string): Promise<void> => {
    await avisar();
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(container.querySelector('.estado')!.textContent).toContain(T.app.semilla(seed));
    });
  };
  // The canvas gives back this same model: the default mock's one would seed its tasks into the scenario on a late
  // reparse, and a project with changes is not reloaded.
  mocks.exportXml.mockResolvedValue(pedido.model.xml);
  // As an archive gives them: sorted by id.
  reload.mockResolvedValue({ ...pedido, runs: [corrida('run-a', 7), corrida('run-b', 9)] });
  await semilla('9');
  reload.mockResolvedValue({ ...pedido, name: 'dated', runs: [corrida('run-a', 7, '2026-12-02T09:30:00.000Z'), corrida('run-b', 9, '2026-12-01T10:00:00.000Z')] });
  await semilla('7');
});

// ---------- process card: File menu, ⌘K, live canvas, navigation (#928) ----------

const ficha = () => container.querySelector<HTMLDialogElement>('dialog.ficha');
const botonFicha = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.fichaProceso.abrir)!;
async function fichaLista(): Promise<void> {
  expect(ficha()?.open).toBe(true);
  await vi.waitFor(() => { expect(ficha()!.querySelector('[data-seccion="lastRun"]')).not.toBeNull(); });
}
async function abrirFichaDe(slug?: string): Promise<void> {
  await act(async () => { botonFicha().click(); });
  await fichaLista();
  if (slug === undefined) return;
  const select = ficha()!.querySelector('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, slug);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await fichaLista();
}
const enFicha = async (seccion: string, texto: string): Promise<void> => {
  const boton = [...ficha()!.querySelectorAll<HTMLButtonElement>(`[data-seccion="${seccion}"] button`)].find((b) => b.textContent === texto);
  expect(boton, `${seccion}: ${texto}`).toBeDefined();
  await act(async () => { boton!.click(); });
};
const pestanaActual = (): number => pestanasProceso().findIndex((b) => b.getAttribute('aria-current') === 'true');

it('the process card opens from the File menu and ⌘K; Esc returns the focus; a loose diagram has it disabled (#928)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await insightsHotelRepository());
  await asentarReparse();
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  menu.open = true;
  botonFicha().focus();
  await abrirFichaDe();
  expect(menu.open).toBe(false);
  await act(async () => { ficha()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(ficha()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.fichaProceso.abrir);
  expect(opciones()).toEqual([T.fichaProceso.abrir]);
  await teclaPaleta('Enter');
  await fichaLista();
  await act(async () => { ficha()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p928s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect([botonFicha().disabled, botonFicha().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await abrirConTeclado();
  await escribir(T.fichaProceso.abrir);
  expect(opciones()).toEqual([]);
});

it('the process card reads the canvas unsaved and every kind of row lands on its source (#928)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = await insightsHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  // A RACI letter added on the canvas, not saved.
  const receptionist = doc.catalog!.find((o) => o.name === 'Receptionist')!.id;
  const sinGuardar = doc.model.xml.replace(/(<bpmn:\w+ id="Task_Payment"[\s\S]*?)(<lila:responsibility)/, `$1<lila:responsibility type="C" roleRef="${receptionist}" />$2`);
  expect(sinGuardar).not.toBe(doc.model.xml);
  mocks.exportXml.mockImplementation(async () => sinGuardar);
  await abrirFichaDe();
  const roles = [...ficha()!.querySelectorAll('[data-seccion="roles"] .ficha-filas > li')];
  expect(roles.find((li) => li.querySelector('.ficha-objeto')!.textContent === 'Receptionist')!.textContent).toContain('Take paymentC');
  mocks.exportXml.mockImplementation(async () => lienzo.xml());
  await act(async () => { ficha()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

  const filas: Array<[string | undefined, string, string, number, string]> = [
    [undefined, 'roles', 'Take payment', 0, 'Task_Payment'],
    [undefined, 'systems', SYSTEM_MISSING, 0, 'Task_Payment'],
    ['billing', 'roles', 'rol-legacy', 1, 'Task_Invoice'],
    ['billing', 'risks', 'risk-legacy', 1, 'Task_Invoice'],
    ['billing', 'calledBy', 'Bill the stay', 0, 'Call_Bill'],
    ['check-out', 'calls', 'Process_Missing', 2, 'Call_Partner'],
  ];
  for (const [slug, seccion, texto, pestana, elemento] of filas) {
    await abrirFichaDe(slug);
    mocks.seleccionar.mockClear();
    // The first caller of Billing is Check-in's call activity.
    await enFicha(seccion, texto);
    await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith(elemento, { centrar: true }); });
    expect(ficha()).toBeNull();
    expect(pestanaActual(), texto).toBe(pestana);
  }

  await abrirFichaDe('check-in');
  await enFicha('calls', 'Billing');
  await vi.waitFor(() => { expect(pestanaActual()).toBe(1); });

  await abrirFichaDe('archive');
  await enFicha('risks', 'Archived records lost');
  await fichaObjetoLista('Archived records lost');
  expect(ficha()!.open).toBe(false);
});

// ---------- object card: entry points, one dialog at a time, navigation (#929) ----------

const fichaObjeto = () => container.querySelector<HTMLDialogElement>('dialog.ficha-de-objeto');
const abiertos = (): number => container.querySelectorAll('dialog[open]').length;
async function fichaObjetoLista(nombre: string): Promise<void> {
  await vi.waitFor(() => { expect(fichaObjeto()?.querySelector('.ficha-identidad h3')?.textContent).toBe(nombre); });
  expect(fichaObjeto()!.open).toBe(true);
  expect(abiertos()).toBe(1);
}
const escapar = (d: HTMLDialogElement) => act(async () => { d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
const botonDe = (raiz: ParentNode, rotulo: string): HTMLButtonElement =>
  [...raiz.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === rotulo)!;
const activar = (b: HTMLButtonElement) => act(async () => { b.focus(); b.click(); });
const detalleDelPanel = (): string | null | undefined => panelCatalogo()!.querySelector('section.catalogo-detalle')?.getAttribute('aria-label');

it('the object card from the process card: Esc returns to the row; a holder opens the panel over it and back (#929)', async () => {
  lienzoQueRecuerda();
  const doc = await insightsHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  await abrirFichaDe();
  const fila = botonDe(ficha()!.querySelector('[data-seccion="roles"]')!, 'Receptionist');
  await activar(fila);
  await fichaObjetoLista('Receptionist');

  await activar(botonDe(fichaObjeto()!.querySelector('[data-seccion="holders"]')!, 'Ben Carter'));
  expect(abiertos()).toBe(1);
  expect(detalleDelPanel()).toBe(T.catalogo.panel.detalle('Ben Carter'));
  await escapar(panelCatalogo()!);
  await fichaObjetoLista('Receptionist');
  expect(document.activeElement?.textContent).toBe('Ben Carter');

  await escapar(fichaObjeto()!);
  expect(fichaObjeto()).toBeNull();
  expect(ficha()!.open).toBe(true);
  expect(abiertos()).toBe(1);
  expect(document.activeElement).toBe(fila);

  // A use leads to the canvas and takes every dialog with it.
  await activar(fila);
  await fichaObjetoLista('Receptionist');
  mocks.seleccionar.mockClear();
  const uso = fichaObjeto()!.querySelector<HTMLButtonElement>('[data-seccion="processUses"] button')!;
  const destino = (await objectCard(doc, 'role', doc.catalog!.find((o) => o.name === 'Receptionist')!.id)).processUses[0]!;
  await activar(uso);
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith(destino.uses[0]!.element, { centrar: true }); });
  expect([ficha(), fichaObjeto(), abiertos()]).toEqual([null, null, 0]);
  expect(pestanaActual()).toBe(processesOf(doc).findIndex((p) => p.slug === destino.slug));
});

it('the object card from the catalog panel and ⌘K (#929)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await insightsHotelRepository());
  await asentarReparse();
  await abrirConTeclado();
  await escribir(T.fichaObjeto.comando('Fax gateway'));
  await teclaPaleta('Enter');
  await fichaObjetoLista('Fax gateway');
  expect(fichaObjeto()!.textContent).toContain(T.fichaObjeto.sinUso);

  // «Edit in catalog», then «Open card» there.
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  expect(detalleDelPanel()).toBe(T.catalogo.panel.detalle('Fax gateway'));
  expect(abiertos()).toBe(1);
  await activar(botonDe(panelCatalogo()!, T.fichaObjeto.abrir));
  // The panel was over the card, so it gives way to it: still one card, no panel.
  await fichaObjetoLista('Fax gateway');
  expect(panelCatalogo()).toBeNull();
  await escapar(fichaObjeto()!);
  expect([fichaObjeto(), abiertos()]).toEqual([null, 0]);

  await abrirConTeclado();
  await escribir(T.fichaObjeto.comando('Property system'));
  await teclaPaleta('Enter');
  await fichaObjetoLista('Property system');
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  await escapar(panelCatalogo()!);
  await fichaObjetoLista('Property system');
  await escapar(fichaObjeto()!);

  // From the panel: the text typed in its form is kept, Esc returns to the button.
  await click(T.catalogo.panel.abrir);
  const nuevo = panelCatalogo()!.querySelector<HTMLInputElement>(`input[aria-label="${T.catalogo.panel.nuevoNombre}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nuevo, 'Half typed');
    nuevo.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.startsWith('Receptionist'))!.click(); });
  const abrir = botonDe(panelCatalogo()!, T.fichaObjeto.abrir);
  await activar(abrir);
  await fichaObjetoLista('Receptionist');
  expect(panelCatalogo()!.open).toBe(false);
  await escapar(fichaObjeto()!);
  expect(panelCatalogo()!.open).toBe(true);
  expect(document.activeElement).toBe(abrir);
  expect(nuevo.value).toBe('Half typed');
  // A holder's panel is the one under the card.
  await activar(abrir);
  await fichaObjetoLista('Receptionist');
  await activar(botonDe(fichaObjeto()!.querySelector('[data-seccion="holders"]')!, 'Dana Kowal'));
  expect([fichaObjeto(), abiertos()]).toEqual([null, 1]);
  expect(detalleDelPanel()).toBe(T.catalogo.panel.detalle('Dana Kowal'));
  expect(nuevo.value).toBe('Half typed');
});

it('a scenario row of the process card selects it: Results for a current run, Simulate for a stale one (#928)', async () => {
  lienzoQueRecuerda();
  const doc = await insightsHotelRepository();
  const { ir: modelo } = await parseBpmn(doc.model.xml);
  const escenario = { ...defaultScenario(modelo), name: 'Peak' };
  const result = simulate(modelo, parseScenario(escenario).data as ResolvedScenario, { log: false });
  const procesos = processesOf(doc).map((p) => (p.slug !== 'billing' && p.slug !== 'archive' ? p : { ...p,
    scenarios: { 'as-is.scenario.json': { ...escenario, name: 'AS-IS' }, 'peak.scenario.json': escenario },
    runs: [storedRun({ id: `run-${p.slug}`, scenarioName: 'peak.scenario.json', result, xml: p.model.xml, scenario: escenario,
      modelRevision: p.model.revision + (p.slug === 'archive' ? 1 : 0), scenarioRevision: 0, savedAt: '2026-12-02T09:30:00.000Z' })] }));
  await abrirRepositorio(withProcesses(doc, procesos, { repository: true }));
  await asentarReparse();
  await abrirFichaDe('billing');
  await enFicha('lastRun', 'Peak');
  await vi.waitFor(() => { expect(modoActivo()).toBe(T.app.modos.resultados); });
  expect(pestanaActual()).toBe(1);
  expect(dock()?.textContent).toContain('Dock con corrida');

  await abrirFichaDe('archive');
  await enFicha('lastRun', 'Peak');
  await vi.waitFor(() => { expect(modoActivo()).toBe(T.app.modos.simular); });
  expect(pestanaActual()).toBe(3);
});

// ---------- repository summary: entry points, the live canvas, rows and the way back (#930) ----------

const resumen = () => container.querySelector<HTMLDialogElement>('dialog.resumen-repositorio');
const seccionResumen = (nombre: string): HTMLElement => resumen()!.querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
const estadoResumen = (nombre: string): string => seccionResumen(nombre).querySelector('.resumen-estado')!.textContent!;
async function resumenListo(): Promise<void> {
  await vi.waitFor(() => { expect(resumen()!.querySelector('.resumen-lista')).not.toBeNull(); });
  expect(resumen()!.open).toBe(true);
  expect(container.querySelectorAll('dialog[open]')).toHaveLength(1);
}
const botonResumen = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.resumenRepositorio.abrir)!;
async function abrirResumenDeMenu(): Promise<void> {
  await act(async () => { botonResumen().click(); });
  await resumenListo();
}
const desplegar = (nombre: string) => act(async () => { seccionResumen(nombre).querySelector('summary')!.click(); });
const enResumen = (nombre: string, rotulo: string) => act(async () => {
  const b = [...seccionResumen(nombre).querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === rotulo)!;
  b.focus(); b.click();
});
const escaparDe = (selector: string) => act(async () => {
  container.querySelector<HTMLDialogElement>(selector)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
});

it('the repository summary opens from the File menu and ⌘K, reads the canvas unsaved, and rows come back (#930)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = await insightsHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  await abrirConTeclado();
  await escribir(T.resumenRepositorio.abrir);
  expect(opciones()).toEqual([T.resumenRepositorio.abrir]);
  await teclaPaleta('Enter');
  await resumenListo();
  expect(estadoResumen('activitiesWithoutResponsible')).toContain('4 of 10');

  // A card from a row, over the summary, and back to the row.
  await desplegar('unusedObjects');
  await enResumen('unusedObjects', 'Fax gateway');
  await fichaObjetoLista('Fax gateway');
  await escaparDe('dialog.ficha-de-objeto');
  await resumenListo();
  expect(document.activeElement?.textContent).toBe('Fax gateway');
  // The process card, and an object card over it.
  await desplegar('activitiesWithoutResponsible');
  await enResumen('activitiesWithoutResponsible', 'Billing');
  await fichaLista();
  expect(resumen()!.open).toBe(false);
  expect(ficha()!.querySelector('select')!.value).toBe('billing');
  await escaparDe('dialog.ficha');
  await resumenListo();
  // The catalog panel over it, and back.
  await desplegar('unresolvedReferences');
  await enResumen('unresolvedReferences', 'Dana Kowal');
  expect(panelCatalogo()!.open).toBe(true);
  expect(container.querySelectorAll('dialog[open]')).toHaveLength(1);
  await escaparDe('dialog.catalogo:not(.ficha)');
  await resumenListo();
  await escaparDe('dialog.resumen-repositorio');
  expect(resumen()).toBeNull();

  // An R on Call_Bill of Check-in, on the canvas and not saved.
  const receptionist = doc.catalog!.find((o) => o.name === 'Receptionist')!.id;
  const conR = doc.model.xml.replace(/<bpmn:callActivity id="Call_Bill"([^>]*?)>/, (todo) => `${todo}<bpmn:extensionElements><lila:responsibility type="R" roleRef="${receptionist}" /></bpmn:extensionElements>`);
  expect(conR).not.toBe(doc.model.xml);
  mocks.exportXml.mockImplementation(async () => conR);
  await abrirResumenDeMenu();
  expect(estadoResumen('activitiesWithoutResponsible')).toContain('3 of 10');
  mocks.exportXml.mockImplementation(async () => lienzo.xml());

  // An element row leads to the canvas.
  await desplegar('activitiesWithoutResponsible');
  mocks.seleccionar.mockClear();
  await enResumen('activitiesWithoutResponsible', 'Notify partner');
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith('Call_Partner', { centrar: true }); });
  expect(container.querySelectorAll('dialog[open]')).toHaveLength(0);
  expect(resumen()).toBeNull();
});

it('a map row of the summary opens that map at its node; a loose diagram has the summary disabled (#930)', async () => {
  lienzoQueRecuerda();
  const doc = await insightsHotelRepository();
  const roto = JSON.parse(HOTEL_MAP.replace('process-h4arch1v8f9g', 'process-zz9m1ss1ng00'));
  await abrirRepositorio(withMaps(doc, [roto, JSON.parse(BACK_OFFICE_MAP)]));
  await asentarReparse();
  await abrirResumenDeMenu();
  expect(estadoResumen('unresolvedMapTargets')).toContain('1 of 6');
  await desplegar('unresolvedMapTargets');
  await act(async () => { seccionResumen('unresolvedMapTargets').querySelector<HTMLButtonElement>('.ficha-objeto button')!.click(); });
  expect(resumen()).toBeNull();
  await vi.waitFor(() => { expect(mocks.seleccionarMapa).toHaveBeenLastCalledWith('node-arch1v300001'); });
  // The map takes the focus (QA of #1026).
  await vi.waitFor(() => { expect(document.activeElement?.getAttribute('data-mock')).toBe('lienzo-mapa'); });

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p930s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect([botonResumen().disabled, botonResumen().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await abrirConTeclado();
  await escribir(T.resumenRepositorio.abrir);
  expect(opciones()).toEqual([]);
});

// ---------- the native menu's views (#994) ----------

describe.each(['en', 'es'] as const)('native menu views (%s, #994)', (idioma) => {
  it('lists every view of the window File menu, under the same condition, and opens each of the four', async () => {
    const W = idioma === 'en' ? T : ES;
    lienzoQueRecuerda();
    const setMenuState = vi.fn();
    let menu!: (a: string) => void;
    vi.stubGlobal('lila', { onMenu: (cb: typeof menu) => { menu = cb; return () => {}; }, setMenuState,
      pendingOpenPath: async () => null, onOpenPath: () => () => {}, readSettings: async () => ({}), writeSettings: async () => {} });
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<App store={session} />));
    await abrirDocumento(await insightsHotelRepository());
    await asentarReparse();
    await act(async () => setLocale(idioma));

    const botones = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')];
    const nativas = (loose: boolean) => (menuTemplate([], 'darwin', () => {}, desktopStrings(idioma), {
      estado: { catalog: !loose, loose, undoCatalog: false, map: false, maps: false },
    }).find((m) => m.label === desktopStrings(idioma).menu.archivo)!.submenu as { label?: string; enabled?: boolean; toolTip?: string }[]);

    for (const [accion, rotulo, vista] of [
      ['organigrama', W.organigrama.abrir, 'dialog[open]'],
      ['fichaProceso', W.fichaProceso.abrir, 'dialog.ficha[open]'],
      ['resumenRepositorio', W.resumenRepositorio.abrir, 'dialog.resumen-repositorio[open]'],
      ['sipoc', W.sipoc.abrir, 'dialog.sipoc[open]'],
    ] as const) {
      expect(botones().map((b) => b.textContent)).toContain(rotulo);
      await act(async () => { menu(accion); });
      await vi.waitFor(() => { expect(container.querySelector(vista)?.textContent).toContain(rotulo.replace('…', '')); });
      await act(async () => { container.querySelector('dialog[open]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
      expect(container.querySelector('dialog[open]')).toBeNull();
    }

    // A loose diagram: the window's views are the entries that say a project is needed.
    vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p994', 'Suelto'), loose: true } as ProjectDocument);
    await click(W.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(W.app.descartar);
    const enVentana = botones().filter((b) => b.title === W.catalogo.necesitaProyecto);
    const enNativo = nativas(true).filter((i) => i.toolTip !== undefined);
    expect(enNativo.map((i) => i.label)).toEqual(enVentana.map((b) => b.textContent));
    expect([...enVentana.map((b) => b.disabled), ...enNativo.map((i) => i.enabled)].filter((v, i) => (i < enVentana.length ? !v : v))).toEqual([]);
    expect(setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ catalog: false, loose: true }));
    setLocale('en');
  });
});

// ---------- a card never shows nor exports what was renamed or deleted under it (QA of #1010) ----------

/** The workbook the next export downloads, as the text of its cells. */
async function libroExportado(dialogo: HTMLDialogElement): Promise<string> {
  // jsdom's Blob cannot be read back; Node's can.
  const anterior = globalThis.Blob;
  vi.stubGlobal('Blob', NodeBlob);
  mocks.descargar.mockClear();
  const boton = botonDe(dialogo, T.fichaProceso.exportarXlsx);
  await vi.waitFor(() => { expect(boton.disabled).toBe(false); });
  await act(async () => { boton.click(); });
  vi.stubGlobal('Blob', anterior);
  const blob = mocks.descargar.mock.calls.at(-1)![0] as Blob;
  return JSON.stringify(readWorkbook(new Uint8Array(await blob.arrayBuffer())));
}

it('the process card reads again after a rename under it, on screen and in the XLSX (QA of #1010)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await insightsHotelRepository());
  await asentarReparse();
  await abrirFichaDe();
  const roles = () => ficha()!.querySelector('[data-seccion="roles"]')!;
  await activar(botonDe(roles(), 'Receptionist'));
  await fichaObjetoLista('Receptionist');
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  await renombrarEnCatalogo('Night boss');
  await escapeEnCatalogo();
  await fichaObjetoLista('Night boss');
  await escapar(fichaObjeto()!);
  await vi.waitFor(() => { expect(botonDe(roles(), 'Night boss')).toBeDefined(); });
  expect(roles().textContent).not.toContain('Receptionist');
  expect(ficha()!.contains(document.activeElement)).toBe(true);
  const libro = await libroExportado(ficha()!);
  expect(libro).toContain('Night boss');
  expect(libro).not.toContain('"Receptionist"');
});

it('a chain of object cards reads again after a rename and a delete under it; the focus stays inside (QA of #1010)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await insightsHotelRepository());
  await asentarReparse();
  await abrirConTeclado();
  await escribir(T.fichaObjeto.comando('Receptionist'));
  await teclaPaleta('Enter');
  await fichaObjetoLista('Receptionist');
  const referencias = () => fichaObjeto()!.querySelector('[data-seccion="references"]')!;
  const unidad = referencias().querySelector<HTMLButtonElement>('button')!.textContent!;
  await activar(botonDe(referencias(), unidad));
  await fichaObjetoLista(unidad);
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  await renombrarEnCatalogo('West wing');
  await escapeEnCatalogo();
  await fichaObjetoLista('West wing');
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.volver));
  await fichaObjetoLista('Receptionist');
  await vi.waitFor(() => { expect(botonDe(referencias(), 'West wing')).toBeDefined(); });
  const libro = await libroExportado(fichaObjeto()!);
  expect(libro).toContain('West wing');
  expect(libro).not.toContain(`"${unidad}"`);

  // Deleted under the card: the buttons go off and the focus stays in the dialog.
  await escapar(fichaObjeto()!);
  await abrirConTeclado();
  await escribir(T.fichaObjeto.comando('Fax gateway'));
  await teclaPaleta('Enter');
  await fichaObjetoLista('Fax gateway');
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  await act(async () => { botonDe(panelCatalogo()!, T.catalogo.panel.borrar).click(); });
  await vi.waitFor(() => { expect(panelCatalogo()!.textContent).not.toContain('Fax gateway'); });
  await escapeEnCatalogo();
  await vi.waitFor(() => { expect(fichaObjeto()!.textContent).toContain(T.fichaObjeto.noEsta); });
  expect(botonDe(fichaObjeto()!, T.fichaObjeto.editar).disabled).toBe(true);
  expect(document.activeElement).toBe(fichaObjeto()!.querySelector('h2'));
});

it('the summary reads again after a rename under it, on screen and in the XLSX (QA of #1026)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await insightsHotelRepository());
  await asentarReparse();
  await abrirResumenDeMenu();
  await desplegar('unusedObjects');
  await enResumen('unusedObjects', 'Fax gateway');
  await fichaObjetoLista('Fax gateway');
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  await renombrarEnCatalogo('Telex gateway');
  await escapeEnCatalogo();
  await fichaObjetoLista('Telex gateway');
  await escapar(fichaObjeto()!);
  await vi.waitFor(() => { expect(botonDe(seccionResumen('unusedObjects'), 'Telex gateway')).toBeDefined(); });
  expect(seccionResumen('unusedObjects').textContent).not.toContain('Fax gateway');
  expect(resumen()!.contains(document.activeElement)).toBe(true);
  const libro = await libroExportado(resumen()!);
  expect(libro).toContain('Telex gateway');
  expect(libro).not.toContain('Fax gateway');
});

// ---------- KPIs in the catalog panel: writes, delete with measurements, recovery (#967) ----------

const KPI_967 = { type: 'kpi', id: 'kpi-time', name: 'Check-in time', revision: 1, unit: 'min', target: 4 };
const MEDICIONES_967 = [{ formatVersion: 1 as const, type: 'kpi-observation' as const, id: KPI_967.id, measurements: [
  { date: '2026-10-31', value: 5.2, unit: 'min', source: 'observed' as const },
  { date: '2026-11-30', value: 4.6, unit: 'min', source: 'observed' as const },
] }];
const pulsarPanel967 = (texto: string) => pulsarEnCatalogo(botonEnCatalogo(texto));

it('a KPI is edited from the catalog panel, deleted with its measurements and both restored by one undo, through the real app (#967, #888)', async () => {
  lienzoQueRecuerda();
  const doc = tresProcesos();
  await abrirRepositorio({ ...doc, catalog: [RECEPCIONISTA, KPI_967], measurements: MEDICIONES_967 });
  await abrirCatalogo();
  await elegirEnCatalogo(KPI_967.name);
  const unidad = campoCatalogo(T.catalogo.panel.campos.unit);
  teclear(unidad, 's');
  await act(async () => { unidad.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(panelCatalogo()!.textContent).toContain(T.kpi.otraUnidad(2, 's'));
  await borrarEnCatalogo(KPI_967.name);
  expect(rechazoCatalogo()!.textContent).toContain(T.kpi.confirmarBorrado(KPI_967.name, 2));
  await pulsarPanel967(T.kpi.borrarConMediciones);
  const sin = await guardarYLeer();
  expect(sin.catalog).toEqual([RECEPCIONISTA]);
  expect(sin.measurements ?? []).toEqual([]);

  await abrirCatalogo();
  await pulsarPanel967(T.catalogo.deshacer);
  const con = await guardarYLeer();
  expect(con.catalog).toEqual([RECEPCIONISTA, { ...KPI_967, unit: 's', revision: 2 }]);
  expect(con.measurements).toEqual(MEDICIONES_967);
});

it('#1045: the catalog delete is checked against the project it acts on: new measurements ask again, another project with the same ids is not touched', async () => {
  const { avisar, reload } = await montarConVigilancia();
  lienzoQueRecuerda();
  const doc = { ...tresProcesos(), catalog: [RECEPCIONISTA, KPI_967], measurements: MEDICIONES_967 };
  await abrirRepositorio(doc);
  const recargar = async (nuevo: ProjectDocument): Promise<void> => {
    reload.mockResolvedValue(nuevo);
    const antes = mocks.abrir.mock.calls.length;
    await avisar();
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(mocks.abrir.mock.calls.length).toBeGreaterThan(antes);
      expect(pestanasProceso()[0]!.disabled).toBe(false);
    });
  };
  await abrirCatalogo();
  await borrarEnCatalogo(KPI_967.name);
  const mas = [{ ...MEDICIONES_967[0]!, measurements: [...MEDICIONES_967[0]!.measurements, { date: '2026-12-15', value: 9, unit: 'min', source: 'observed' as const }] }];
  await recargar({ ...doc, measurements: mas });
  await pulsarPanel967(T.kpi.borrarConMediciones);
  expect(rechazoCatalogo()!.textContent).toContain(T.app.confirmarCambio);
  expect(rechazoCatalogo()!.textContent).toContain(T.kpi.confirmarBorrado(KPI_967.name, 3));
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(expect.arrayContaining([KPI_967.name]));

  await recargar({ ...doc, id: 'another-project', measurements: mas });
  await pulsarPanel967(T.kpi.borrarConMediciones);
  expect(rechazoCatalogo()).toBeNull();
  expect(panelCatalogo()!.textContent).toContain(T.app.confirmarPerdido(KPI_967.name));
  expect(filasCatalogo().map(([nombre]) => nombre)).toEqual(expect.arrayContaining([KPI_967.name]));
});

it('after a desktop recovery, a KPI whose measurement file cannot be read is not deleted (#967)', async () => {
  const file = `records/kpi-observation/${KPI_967.id}.json`;
  const copia = encodeLila(withCatalog(proyecto('p967', 'Recuperado') as ProjectDocument, [KPI_967]));
  puenteRecuperacion(copia, { takeRecovery: vi.fn().mockResolvedValue({ bytes: copia, problems: [{ file, message: 'bad' }] }) });
  await montar();
  await abrirCatalogo();
  await borrarEnCatalogo(KPI_967.name);
  expect(rechazoCatalogo()!.textContent).toContain(T.kpi.ilegible(KPI_967.name, file));
  expect(mocks.catalogo?.objetos).toEqual([KPI_967]);
});

it('after a desktop recovery whose copy holds the measurements, the KPI stays while its file is damaged, and goes once repaired (#1191)', async () => {
  const file = `records/kpi-observation/${KPI_967.id}.json`;
  const copia = encodeLila({ ...withCatalog(proyecto('p1191', 'Recuperado') as ProjectDocument, [KPI_967]), measurements: MEDICIONES_967 });
  puenteRecuperacion(copia);
  const measurementFile = vi.fn().mockResolvedValue('unreadable');
  Object.assign(session, { measurementFile });
  await montar();
  await abrirCatalogo();
  await borrarEnCatalogo(KPI_967.name);
  expect(measurementFile).toHaveBeenCalledWith('p1191', KPI_967.id);
  expect(rechazoCatalogo()!.textContent).toContain(T.kpi.ilegible(KPI_967.name, file));
  expect(rechazoCatalogo()!.textContent).not.toContain(T.kpi.borrarConMediciones);
  expect(mocks.catalogo?.objetos).toEqual([KPI_967]);
  measurementFile.mockResolvedValue('readable');
  await pulsarPanel967(T.app.cancelar);
  await borrarEnCatalogo(KPI_967.name);
  await pulsarPanel967(T.kpi.borrarConMediciones);
  expect(mocks.catalogo?.objetos).toEqual([]);
});

it('a KPI whose file was repaired after the restore is not deleted, and the panel says to open the project again (#1191)', async () => {
  const file = `records/kpi-observation/${KPI_967.id}.json`;
  const copia = encodeLila(withCatalog(proyecto('p1191', 'Recuperado') as ProjectDocument, [KPI_967]));
  puenteRecuperacion(copia, { takeRecovery: vi.fn().mockResolvedValue({ bytes: copia, problems: [{ file, message: 'x' }] }) });
  Object.assign(session, { measurementFile: vi.fn().mockResolvedValue('readable') });
  await montar();
  await abrirCatalogo();
  await borrarEnCatalogo(KPI_967.name);
  expect(rechazoCatalogo()!.textContent).toContain(T.kpi.sinCargar(KPI_967.name, file));
  expect(mocks.catalogo?.objetos).toEqual([KPI_967]);
});

it('a measurement file repaired before the restore is in the restored project, and in what it saves (#1191)', async () => {
  const copia = encodeLila(withCatalog(proyecto('p1191', 'Recuperado') as ProjectDocument, [KPI_967]));
  puenteRecuperacion(copia, { takeRecovery: vi.fn().mockResolvedValue({ bytes: copia, measurements: MEDICIONES_967 }) });
  await montar();
  expect((await guardarYLeer()).measurements).toEqual(MEDICIONES_967);
});

it('#1043: a table cell typed and not committed makes the project unsaved and holds the save (close guard included)', async () => {
  lienzoQueRecuerda();
  let pedirGuardado!: () => Promise<SaveOutcome>;
  (session as unknown as { onSaveRequested: unknown }).onSaveRequested =
    (cb: () => Promise<SaveOutcome>) => { pedirGuardado = cb; return () => {}; };
  await remontar();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const nombre = encabezadoDeFila('Auditor');
  await act(async () => { nombre.focus(); });
  await act(async () => { nombre.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })); });
  teclear(vistaTablas()!.querySelector<HTMLInputElement>('.tabla-editor')!, 'Auditor x');
  await act(async () => {});
  expect(container.textContent).toContain(T.app.sinGuardar);
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  let resultado: SaveOutcome | undefined;
  await act(async () => { resultado = await pedirGuardado(); });
  expect(resultado).toBe('cancelled');
  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(vistaTablas()!.textContent).toContain(T.tabla.pendiente('Name', 'Auditor'));
  // So are the exports of the desktop menu, which would leave the text out.
  for (const accion of [T.app.exportarSvg, T.app.exportarDocx, T.app.exportarBpmn]) {
    await act(async () => vistaTablas()!.querySelector<HTMLElement>('.tabla-orden')!.focus());
    await act(async () => ejecutarArchivo(accion));
    expect(document.activeElement, accion).toBe(vistaTablas()!.querySelector('.tabla-editor'));
  }
  expect(mocks.exportarSvg).not.toHaveBeenCalled();
});

/** Opens the tables view and leaves « x» typed, not committed, in the Auditor role's name. */
async function celdaPendiente(): Promise<HTMLInputElement> {
  await act(async () => { botonTablas().click(); });
  await vistaTablasLista();
  const nombre = encabezadoDeFila('Auditor');
  await act(async () => { nombre.focus(); });
  await act(async () => { nombre.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })); });
  const campo = vistaTablas()!.querySelector<HTMLInputElement>('.tabla-editor')!;
  teclear(campo, 'Auditor x');
  await act(async () => {});
  return campo;
}
const preguntaReemplazo = () => container.querySelector('dialog.confirmar-reemplazo');

it('#1043: «Save and continue» with a cell open closes the question and goes back to the cell, saying why', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  const campo = await celdaPendiente();
  // Nor does the import dialog open over it: it would cover the cell.
  await act(async () => { [...vistaTablas()!.querySelectorAll('button')].find((b) => b.textContent === T.tablas.importar)!.click(); });
  expect(vistaTablas()!.querySelector('dialog')).toBeNull();
  expect([...vistaTablas()!.querySelectorAll('.catalogo-aviso')].map((p) => p.textContent)).toEqual([T.tabla.pendiente('Name', 'Auditor')]);
  await click(T.app.abrir);
  expect(preguntaReemplazo()).not.toBeNull();
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  await click(T.app.guardarYContinuar);
  expect(preguntaReemplazo()).toBeNull();
  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(vistaTablas()!.textContent).toContain(T.tabla.pendiente('Name', 'Auditor'));
  expect(document.activeElement).toBe(campo);
});

it('#1043: «Discard» drops the open cell: the next project opens without the tables and reads saved', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(hotelTables());
  await esperarReparse();
  await celdaPendiente();
  vi.mocked(session.openProject).mockResolvedValueOnce(hotelTables());
  await click(T.app.abrir);
  await click(T.app.descartar);
  await esperarReparse();
  expect(vistaTablas()).toBeNull();
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

describe('the notice of a deleted only pool (#1030)', () => {
  const aviso = (texto: string = T.app.datosDelPoolPerdidos) => [...container.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.startsWith(texto));
  /** The canvas after a command: whether something is lost now, and its events. */
  const lienzo = async (perdidos: boolean): Promise<void> => { await act(async () => { mocks.perdidos = perdidos; mocks.datos(); }); };

  it('shows it in the language on screen until Undo, and Close hides it and gives the canvas the focus back', async () => {
    expect(aviso()).toBeUndefined();
    await lienzo(true);
    expect(aviso()).toBeDefined();
    await act(async () => setLocale('es'));
    expect(aviso(ES.app.datosDelPoolPerdidos)).toBeDefined();
    await act(async () => setLocale('en'));
    await lienzo(false);
    expect(aviso()).toBeUndefined();
    await lienzo(true);
    await act(async () => aviso()!.querySelector('button')!.click());
    expect(aviso()).toBeUndefined();
    expect(mocks.descartarDatos).toHaveBeenCalled();
    expect(mocks.enfocar).toHaveBeenCalled();
  });

  it('is not shown over a map, and is back with the diagram', async () => {
    vi.mocked(session.openProject).mockResolvedValueOnce(hotelWithMapsDocument());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await lienzo(true);
    expect(aviso()).toBeDefined();
    const diagramas = (selector: string, texto: string) => [...container.querySelectorAll<HTMLButtonElement>(`.diagramas ${selector}`)].find((b) => b.textContent === texto)!;
    await act(async () => diagramas('button', T.mapas.boton).click());
    await act(async () => diagramas('[role="menuitem"]', 'Hotel').click());
    await vi.waitFor(() => expect(container.querySelector('[data-mock="lienzo-mapa"]')).not.toBeNull());
    expect(aviso()).toBeUndefined();
    await act(async () => diagramas('.pestana-proceso', 'Check-in').click());
    expect(aviso()).toBeDefined();
  });
});

it('a delete refused by one process that cannot be rewritten names it and the task in words, in EN and ES (#1050)', async () => {
  lienzoQueRecuerda();
  const doc = await riskHotelRepository();
  await abrirRepositorio(withProcesses(doc, processesOf(doc).map((p) => (p.slug === 'archive'
    ? { ...p, id: 'constructor', model: { ...p.model, xml: p.model.xml.replaceAll('Task_File', '1-Task_File') } } : p))));
  await asentarReparse();
  await abrirCatalogo();
  await borrarEnCatalogo('Auditor');
  const aviso = (): string => panelCatalogo()!.querySelector('.catalogo-error')!.textContent!;
  await vi.waitFor(() => { expect(aviso()).toMatch(/^The catalog was not changed: Archive cannot be rewritten: line \d+: the id "1-Task_File" of <bpmn:task> is not an XML name/); });
  expect(aviso()).not.toContain('{');
  act(() => setLocale('es'));
  await pulsarEnCatalogo(campoCatalogo(ES.catalogo.panel.borrarDe('Auditor')));
  await vi.waitFor(() => { expect(aviso()).toMatch(/No se puede reescribir Archive: línea \d+: el id "1-Task_File"/); });
  expect(aviso()).not.toContain('{');
  act(() => setLocale('en'));
});

it.each(MODELOS_ILEGIBLES)('a delete refused by %s says why in words, in EN and ES (#1050)', async (_nombre, romper, razon) => {
  lienzoQueRecuerda();
  const doc = await riskHotelRepository();
  await abrirRepositorio(withProcesses(doc, processesOf(doc).map((p) => (p.slug === 'archive'
    ? { ...p, model: { ...p.model, xml: romper(p.model.xml) } } : p))));
  await asentarReparse();
  await abrirCatalogo();
  await borrarEnCatalogo('Auditor');
  const aviso = (): string => panelCatalogo()!.querySelector('.catalogo-error')?.textContent ?? '';
  const dicho = (S: typeof T | typeof ES): string => S.catalogo.error(S.catalogo.procesoRechazado('Archive', S.catalogo[razon]));
  await vi.waitFor(() => { expect(aviso()).toBe(dicho(T)); });
  act(() => setLocale('es'));
  await pulsarEnCatalogo(campoCatalogo(ES.catalogo.panel.borrarDe('Auditor')));
  await vi.waitFor(() => { expect(aviso()).toBe(dicho(ES)); });
  act(() => setLocale('en'));
});

// ---------- KPI board (#968) ----------

const tablero968 = () => container.querySelector<HTMLDialogElement>('dialog.tablero-kpi');
const enTablero968 = (texto: string): HTMLButtonElement =>
  [...tablero968()!.querySelectorAll('button')].find((b) => b.textContent === texto || b.getAttribute('aria-label') === texto)!;
const HUERFANAS_968 = [{ ...MEDICIONES_967[0]!, id: 'kpi-h9gh0st0000x' }];
async function abrirTablero968(): Promise<void> {
  await act(async () => { [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.tableroKpi.abrir)!.click(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(tablero968()!.textContent).not.toContain(T.tableroKpi.pendiente);
  });
}

it('the KPI board deletes the measurements of a KPI that does not exist as one catalog change: unsaved, and one undo brings them back (#968)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio({ ...tresProcesos(), catalog: [RECEPCIONISTA, KPI_967], measurements: [...HUERFANAS_968, ...MEDICIONES_967] });
  await abrirTablero968();
  expect(tablero968()!.textContent).toContain('kpi-h9gh0st0000x — 2 measurements');
  await act(async () => { enTablero968(T.tableroKpi.borrarDe('kpi-h9gh0st0000x')).click(); });
  await act(async () => { enTablero968(T.tableroKpi.borrarSi).click(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(tablero968()!.textContent).not.toContain('kpi-h9gh0st0000x');
  });
  expect(container.textContent).toContain(T.app.sinGuardar);
  await act(async () => { enTablero968(T.tableroKpi.cerrar).click(); });
  expect(tablero968()).toBeNull();
  expect((await guardarYLeer()).measurements).toEqual(MEDICIONES_967);

  await click(T.catalogo.deshacer);
  expect((await guardarYLeer()).measurements).toEqual([...HUERFANAS_968, ...MEDICIONES_967]);
});

// ---------- KPI detail (#969) ----------

const detalle969 = () => container.querySelector<HTMLDialogElement>('dialog.detalle-kpi');
const boton969 = (raiz: ParentNode, texto: string): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto)!;
async function esperarDetalle969(): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(detalle969()!.textContent).not.toContain(T.tableroKpi.pendiente);
  });
}
const esc969 = async (): Promise<void> => {
  await act(async () => { detalle969()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
};

it('the KPI detail opens over the board, which comes back with the focus; its «Open in the catalog» leaves both (#969)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio({ ...tresProcesos(), catalog: [RECEPCIONISTA, KPI_967], measurements: MEDICIONES_967 });
  await abrirTablero968();
  const nombre = enTablero968(KPI_967.name);
  nombre.focus();
  await act(async () => { nombre.click(); });
  await esperarDetalle969();
  expect(detalle969()!.open).toBe(true);
  expect(tablero968()!.open).toBe(false);
  await esc969();
  expect(detalle969()).toBeNull();
  expect(tablero968()!.open).toBe(true);
  expect(document.activeElement).toBe(nombre);

  await act(async () => { nombre.click(); });
  await esperarDetalle969();
  await act(async () => { boton969(detalle969()!, T.detalleKpi.enCatalogo).click(); });
  expect(detalle969()).toBeNull();
  expect(tablero968()).toBeNull();
  expect(container.querySelector('dialog.catalogo[open] [aria-current="true"]')!.textContent).toContain(KPI_967.name);
});

it('the KPI detail opens over the catalog panel, which keeps what was typed (#969)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio({ ...tresProcesos(), catalog: [RECEPCIONISTA, KPI_967], measurements: MEDICIONES_967 });
  await click(T.catalogo.panel.abrir);
  const panel = container.querySelector<HTMLDialogElement>('dialog.catalogo')!;
  await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === KPI_967.name)!.click(); });
  const nuevo = panel.querySelector<HTMLInputElement>(`input[aria-label="${T.catalogo.panel.atributoNuevoNombre}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nuevo, 'typed');
    nuevo.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const abrir = boton969(panel, T.detalleKpi.abrir);
  abrir.focus();
  await act(async () => { abrir.click(); });
  await esperarDetalle969();
  expect(panel.open).toBe(false);
  expect(boton969(detalle969()!, T.detalleKpi.enCatalogo)).toBeUndefined();
  await esc969();
  expect(detalle969()).toBeNull();
  expect(panel.open).toBe(true);
  expect(document.activeElement).toBe(abrir);
  expect(nuevo.value).toBe('typed');
});

// ---------- KPI values (#970) ----------

const V970 = T.valoresKpi;
async function pulsar970(texto: string): Promise<void> {
  const b = [...detalle969()!.querySelectorAll('button')].find((x) => x.textContent === texto || x.getAttribute('aria-label') === texto)!;
  await act(async () => { b.click(); });
  if (detalle969() !== null) await esperarDetalle969();
}
const campo970 = (nombre: string): HTMLInputElement =>
  [...detalle969()!.querySelectorAll('.kpi-formulario label')].find((l) => l.querySelector('span')!.textContent!.startsWith(nombre))!.querySelector<HTMLInputElement>('input, select')!;
async function abrirDetalle970(kpi = KPI_967.name): Promise<void> {
  await abrirTablero968();
  await act(async () => { enTablero968(kpi).click(); });
  await esperarDetalle969();
}
/** The session of the desktop: the menu, the close guard and the watcher reach the app under a dialog. */
async function montarEscritorio970() {
  let pedir!: () => Promise<SaveOutcome>;
  let avisar!: () => void;
  const reload = vi.fn();
  session = { ...session, reload, onSaveRequested: (cb: typeof pedir) => { pedir = cb; return () => {}; }, onExternalChange: (cb: () => void) => { avisar = cb; return () => {}; } } as unknown as ProjectSessionStore;
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  lienzoQueRecuerda();
  return { reload, avisar: async () => { await act(async () => { avisar(); }); }, cerrar: async () => { let r!: SaveOutcome; await act(async () => { r = await pedir(); }); return r; } };
}
const PROCESOS_970 = (): ProjectDocument => {
  const doc = tresProcesos();
  return { ...doc, process: { ...doc.process!, id: 'process-check-in' }, processes: doc.processes!.map((p) => ({ ...p, id: `process-${p.slug}` })), catalog: [RECEPCIONISTA, { ...KPI_967, source: 'observed' }], measurements: MEDICIONES_967 };
};

it('a KPI value is recorded on a process of the repository: unsaved, saved, and one catalog undo that leaves the canvas alone (#970)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.fecha), '2026-12-15');
  teclear(campo970(V970.valor), '3.9');
  const elegir = async (nombre: string, valor: string): Promise<void> => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(campo970(nombre), valor);
    campo970(nombre).dispatchEvent(new Event('change', { bubbles: true }));
  });
  await elegir(V970.lugar, 'other');
  await elegir(V970.proceso, 'process-billing');
  await pulsar970(V970.registrar);
  expect(detalle969()!.querySelector('.kpi-escritura [role="status"]')!.textContent).toBe(V970.registrado('2026-12-15', '3.9 min'));
  expect(container.textContent).toContain(T.app.sinGuardar);
  await pulsar970(T.tableroKpi.cerrar);
  await act(async () => { enTablero968(T.tableroKpi.cerrar).click(); });
  const nuevo = { process: 'process-billing', date: '2026-12-15', value: 3.9, unit: 'min', source: 'observed' };
  expect((await guardarYLeer()).measurements![0]!.measurements).toEqual([...MEDICIONES_967[0]!.measurements, nuevo]);

  // Drawn since: the catalog undo takes the value away and nothing else.
  await act(async () => { mocks.changed(); });
  const xml = (await guardarYLeer()).model;
  await click(T.catalogo.deshacer);
  const deshecho = await guardarYLeer();
  expect(deshecho.measurements).toEqual(MEDICIONES_967);
  expect(deshecho.model).toEqual(xml);
});

it('a typed KPI value goes into the file on the close guard; one that cannot be recorded stays, says why and keeps the window open (#970)', async () => {
  const { cerrar } = await montarEscritorio970();
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.valor), '3,9');
  expect(container.textContent).toContain(T.app.sinGuardar);
  expect(await cerrar()).toBe('cancelled');
  expect(session.setDirty).toHaveBeenLastCalledWith(true);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].measurements).toEqual(MEDICIONES_967);
  expect(campo970(V970.valor).value).toBe('3,9');
  expect(detalle969()!.textContent).toContain(V970.valorInvalido);
  expect(container.textContent).toContain(T.app.formularioSinGuardar);
  // It would replace a stored value: a question is not answered by saving.
  teclear(campo970(V970.valor), '3.9');
  teclear(campo970(V970.fecha), MEDICIONES_967[0]!.measurements[0]!.date);
  expect(await cerrar()).toBe('cancelled');
  expect(detalle969()!.textContent).toContain(V970.seDescarta);
  teclear(campo970(V970.fecha), '2026-12-15');
  expect(await cerrar()).toBe('saved');
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].measurements![0]!.measurements).toContainEqual({ date: '2026-12-15', value: 3.9, unit: 'min', source: 'observed' });
});

it('a typed KPI value is asked about before a reload from disk or another project; discarded there, it does not reach the other (#970)', async () => {
  const { avisar, reload } = await montarEscritorio970();
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.valor), 'x');
  await avisar();
  expect(reload).not.toHaveBeenCalled();
  expect(container.textContent).toContain(T.app.recargarCambioExterno);

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...PROCESOS_970(), id: 'other', name: 'Other' });
  await click(T.app.abrir);
  const pregunta = container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')!;
  await act(async () => { enDialogo(pregunta, T.app.guardarYContinuar).click(); });
  expect(pregunta.textContent).toContain(T.app.formularioSinGuardar);
  expect(campo970(V970.valor).value).toBe('x');
  await act(async () => { enDialogo(pregunta, T.app.descartar).click(); });
  await esperarDetalle969();
  expect(detalle969()!.textContent).toContain(T.detalleKpi.otroProyecto);
  expect(detalle969()!.querySelector('.kpi-formulario')).toBeNull();
  expect(container.textContent).toContain(T.app.guardado);
});

/** The app with every door that opens a project, each handing over `doc`. */
async function montarPuertas970(doc: () => ProjectDocument) {
  let menu!: (a: unknown) => void;
  let ruta!: (r: { dir: string; file?: string }) => void;
  let lanzar!: (p: { files: readonly unknown[] }) => void;
  vi.stubGlobal('lila', { onMenu: (cb: typeof menu) => { menu = cb; return () => {}; }, pendingOpenPath: async () => null,
    onOpenPath: (cb: typeof ruta) => { ruta = cb; return () => {}; }, readSettings: async () => ({}), writeSettings: async () => {}, exportar: vi.fn(async () => null) });
  vi.stubGlobal('launchQueue', { setConsumer: (c: typeof lanzar) => { lanzar = c; } });
  const lee = vi.fn(async () => doc());
  Object.assign(session, { openRecent: lee, openHandle: lee, importBpmn: vi.fn(async () => ({ dir: '/copy', file: 'model.bpmn' })), forget: vi.fn() });
  const escritorio = await montarEscritorio970();
  const puertas: Record<string, () => void> = {
    open: () => { vi.mocked(session.openProject).mockResolvedValueOnce(doc()); menu('abrir'); },
    'open a file': () => { vi.mocked(session.openProject).mockResolvedValueOnce(doc()); menu('abrirArchivo'); },
    recent: () => menu({ openRecent: '/copy' }),
    'import BPMN': () => menu('importarBpmn'),
    'from the system': () => ruta({ dir: '/copy.lila' }),
    new: () => { vi.mocked(session.createProject).mockResolvedValueOnce(doc()); menu('nuevo'); },
    launched: () => lanzar({ files: [{ kind: 'file', name: 'copy.lila', getFile: vi.fn() }] }),
  };
  return { ...escritorio, menu: (a: unknown) => menu(a), puertas };
}

it.each(['open', 'open a file', 'recent', 'import BPMN', 'from the system', 'new', 'launched'])('a typed KPI value discarded to open a copy with the same id never reaches it: %s (#970)', async (puerta) => {
  const copia = (): ProjectDocument => PROCESOS_970();
  const { puertas, cerrar } = await montarPuertas970(copia);
  await abrirRepositorio(copia());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.valor), '3.3');
  await act(async () => { puertas[puerta]!(); });
  const pregunta = container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')!;
  await act(async () => { enDialogo(pregunta, T.app.descartar).click(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(detalle969()!.textContent).toContain(T.detalleKpi.otroProyecto);
  });
  expect(detalle969()!.querySelector('.kpi-formulario')).toBeNull();
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  expect(await cerrar()).toBe('saved');
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].measurements).toEqual(MEDICIONES_967);
});

it('a delete asked on the KPI board or detail is not done on a copy opened under it (#970)', async () => {
  const conHuerfanas = (): ProjectDocument => ({ ...PROCESOS_970(), measurements: [...HUERFANAS_968, ...MEDICIONES_967] });
  const { puertas, cerrar } = await montarPuertas970(conHuerfanas);
  await abrirRepositorio(conHuerfanas());
  await abrirTablero968();
  await act(async () => { enTablero968(T.tableroKpi.borrarDe('kpi-h9gh0st0000x')).click(); });
  await act(async () => { puertas['recent']!(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(tablero968()!.textContent).toContain(T.tableroKpi.yaNoEsta);
  });
  expect(enTablero968(T.tableroKpi.borrarSi)).toBeUndefined();
  await act(async () => { enTablero968(KPI_967.name).click(); });
  await esperarDetalle969();
  await pulsar970(V970.eliminarTodos(2));
  await act(async () => { puertas['recent']!(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(detalle969()!.textContent).toContain(T.detalleKpi.otroProyecto);
  });
  expect(detalle969()!.querySelector('.kpi-confirmar')).toBeNull();
  expect(await cerrar()).toBe('saved');
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].measurements).toEqual([...HUERFANAS_968, ...MEDICIONES_967]);
});

it('a reload of the same file keeps a typed KPI value, which can then be recorded (#970)', async () => {
  const { avisar, reload, cerrar } = await montarPuertas970(PROCESOS_970);
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.valor), '3.3');
  reload.mockResolvedValue(PROCESOS_970());
  await avisar();
  await click(T.app.recargarCambioExterno);
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(container.textContent).not.toContain(T.app.cambioExterno);
    expect(reload).toHaveBeenCalled();
    expect(detalle969()!.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
  });
  expect(campo970(V970.valor).value).toBe('3.3');
  expect(await cerrar()).toBe('saved');
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].measurements![0]!.measurements).toContainEqual(expect.objectContaining({ value: 3.3 }));
});

it('exporting the document records a complete KPI value, and does not call itself a busy file (#970)', async () => {
  const { menu } = await montarPuertas970(PROCESOS_970);
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  for (const [accion, valor] of [['exportarDocx', '3.3'], ['exportarHtml', '3.4']] as const) {
    await pulsar970(V970.agregar);
    teclear(campo970(V970.valor), valor);
    teclear(campo970(V970.fecha), accion === 'exportarDocx' ? '2026-12-10' : '2026-12-11');
    await act(async () => { menu(accion); });
    await esperarDetalle969();
    expect(detalle969()!.querySelector('.kpi-escritura [role="status"]')?.textContent, accion).toContain(`${valor} min`);
    expect(detalle969()!.textContent).not.toContain(V970.ocupado);
    await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); expect([...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.app.abrir)!.disabled).toBe(false); });
  }
});

it('a measurement file that cannot be read after a reload is not written over, and the typed value stays (#970)', async () => {
  const { avisar, reload } = await montarEscritorio970();
  await abrirRepositorio(PROCESOS_970());
  await abrirDetalle970();
  await pulsar970(V970.agregar);
  teclear(campo970(V970.valor), '3.9');
  const ruta = `records/kpi-observation/${KPI_967.id}.json`;
  const { measurements: _, ...sinArchivo } = PROCESOS_970();
  reload.mockResolvedValue({ ...sinArchivo, problems: [{ file: ruta, message: 'cut' }] });
  await avisar();
  await click(T.app.recargarCambioExterno);
  await esperarDetalle969();
  await vi.waitFor(() => expect(detalle969()!.querySelector('.catalogo-error')?.textContent).toBe(T.tableroKpi.motivos.unreadable));
  expect(campo970(V970.valor).value).toBe('3.9');
  await pulsar970(V970.registrar);
  expect(detalle969()!.textContent).toContain(`${V970.rechazo.inicio.add}: ${V970.rechazo.motivo.unreadable(ruta)}`);
  expect(campo970(V970.valor).value).toBe('3.9');
});

it('deleting a process says how many measurements are kept; they stay as unresolved and can be deleted from the detail (#970)', async () => {
  lienzoQueRecuerda();
  const doc = PROCESOS_970();
  const suya = { process: 'process-check-in', date: '2026-11-30', value: 1.5, unit: 'min', source: 'manual' as const };
  await abrirRepositorio({ ...doc, measurements: [{ ...MEDICIONES_967[0]!, measurements: [...MEDICIONES_967[0]!.measurements, suya] }] });
  await act(async () => porEtiqueta(T.procesos.borrarProceso('Check-in')).click());
  const dialogoBorrar = container.querySelector('dialog.dialogo-proceso')!;
  expect(dialogoBorrar.textContent).toContain(T.procesos.confirmarBorrarMediciones(1));
  await act(async () => container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click());
  await abrirTablero968();
  const fila = [...tablero968()!.querySelectorAll('tbody tr')].find((tr) => tr.textContent!.includes('process-check-in'))!;
  await act(async () => { fila.querySelector('button')!.click(); });
  await esperarDetalle969();
  expect(detalle969()!.textContent).toContain(T.detalleKpi.sinResolver);
  await pulsar970(V970.eliminarDe('2026-11-30, 1.5 min'));
  await pulsar970(V970.eliminarSi(1));
  await pulsar970(T.tableroKpi.cerrar);
  await act(async () => { enTablero968(T.tableroKpi.cerrar).click(); });
  expect((await guardarYLeer()).measurements).toEqual(MEDICIONES_967);
});

// ---------- KPI values from a sheet (#971) ----------

const importar971 = () => container.querySelector<HTMLDialogElement>('dialog.importar-kpi');
async function elegirHoja971(filas: string): Promise<void> {
  await act(async () => { enTablero968(T.tableroKpi.importar).click(); });
  const input = importar971()!.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([`kpi,date,value\n${filas}`], 'values.csv')] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(importar971()!.querySelector('[data-seccion="nuevas"]')).not.toBeNull();
  });
}

it('KPI values imported from the board are unsaved, saved, and one catalog undo takes them back (#971)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(PROCESOS_970());
  await abrirTablero968();
  await elegirHoja971(`${KPI_967.id},2026-12-15,3.9\n${KPI_967.id},2026-12-16,4.1\n`);
  expect(tablero968()!.open).toBe(false);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  await act(async () => { enDialogo(importar971()!, T.importarKpi.aplicar).click(); });
  expect(importar971()!.textContent).toContain(T.importarKpi.hecho(2, 0, T.catalogo.deshacer));
  expect(container.textContent).toContain(T.app.sinGuardar);
  await act(async () => { enDialogo(importar971()!, T.importarKpi.cerrar).click(); });
  expect(importar971()).toBeNull();
  expect(tablero968()!.open).toBe(true);
  await act(async () => { enTablero968(T.tableroKpi.cerrar).click(); });
  expect((await guardarYLeer()).measurements![0]!.measurements).toHaveLength(MEDICIONES_967[0]!.measurements.length + 2);
  await click(T.catalogo.deshacer);
  expect((await guardarYLeer()).measurements).toEqual(MEDICIONES_967);
});

it('a copy opened under the import closes it, and nothing of the file reaches the copy (#971)', async () => {
  const { puertas } = await montarPuertas970(PROCESOS_970);
  await abrirRepositorio(PROCESOS_970());
  await abrirTablero968();
  await elegirHoja971(`${KPI_967.id},2026-12-15,3.9\n`);
  await act(async () => { puertas['recent']!(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(importar971()).toBeNull();
  });
  expect(tablero968()!.open).toBe(true);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

it('the KPI board downloads the sheet of the values (#971)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(PROCESOS_970());
  await abrirTablero968();
  await act(async () => { enTablero968(T.tableroKpi.exportar('CSV')).click(); });
  await vi.waitFor(() => { expect(mocks.descargar).toHaveBeenCalled(); });
  const [blob, nombre] = mocks.descargar.mock.calls.at(-1)! as [Blob, string];
  expect(nombre).toMatch(/KPI values\.csv$/);
  expect(await blob.text()).toContain(`${KPI_967.id},${KPI_967.name}`);
});

// ---------- KPIs on the card and in Properties (#972) ----------

const kpisDelPanel = () => mocks.kpis as FuenteKpi;
const lineaDelPanel = async (): Promise<number | undefined> => {
  const doc = await kpisDelPanel().leer();
  const lecturas = await lecturasDeProceso(doc, processesOf(doc)[0]!.slug, 'en', () => true);
  return lecturas!.readings.find((r) => r.at?.element === undefined)?.value?.value;
};

it('the panel reads the canvas process live, the detail opens over it and over the card, and a value entered there is in both without reopening (#972)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = PROCESOS_970();
  const xml = doc.model.xml.replace(/<bpmn:process\b[^>]*[^/]>/, `$&<bpmn:extensionElements><lila:kpiRef ref="${KPI_967.id}" /></bpmn:extensionElements>`);
  await abrirRepositorio({ ...doc, formatVersion: 3, model: { ...doc.model, xml } });
  expect(lienzo.xml()).toBe(xml);
  await click(T.app.pestanas.documentacion);
  expect(await lineaDelPanel()).toBe(4.6);

  const anadir = async (valor: string, fecha: string): Promise<void> => {
    await esperarDetalle969();
    await pulsar970(V970.agregar);
    teclear(campo970(V970.fecha), fecha);
    teclear(campo970(V970.valor), valor);
    await pulsar970(V970.registrar);
    await pulsar970(T.tableroKpi.cerrar);
  };
  const antes = kpisDelPanel().revision;
  await act(async () => { kpisDelPanel().onAbrir(KPI_967.id, null); });
  await anadir('3.9', '2026-12-15');
  expect(kpisDelPanel().revision).not.toBe(antes);
  expect(await lineaDelPanel()).toBe(3.9);

  await act(async () => { botonFicha().click(); });
  const seccion = (): HTMLElement | null => ficha()!.querySelector<HTMLElement>('[data-seccion="kpis"]');
  const esperarTexto = async (texto: string): Promise<void> => {
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(seccion()?.textContent).toContain(texto);
    }, { timeout: 5000 });
  };
  await esperarTexto('3.9 min');
  const nombre = seccion()!.querySelector<HTMLButtonElement>('.kpi-fila-nombre > button')!;
  nombre.focus();
  await act(async () => { nombre.click(); });
  await esperarDetalle969();
  expect(ficha()!.open).toBe(false);
  await anadir('3.1', '2026-12-16');
  expect(ficha()!.open).toBe(true);
  await esperarTexto('3.1 min');
  expect(document.activeElement).toBe(nombre);
}, 30000);

it('#1233: the texts of new versions go to one save and leave the document with it', async () => {
  const card = { formatVersion: 1, type: 'process-version', id: 'constructor', process: 'process-a1b2c3d4e5f6', processName: 'Cobro', name: '1.0', createdAt: '2026-12-10T10:00:00.000Z', state: 'draft', files: [{ name: 'model.bpmn', size: 1, sha256: '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881' }] };
  const doc = { ...asVersion3(repositorio([{ slug: 'cobro', name: 'Cobro' }])), versions: [card], versionContents: { constructor: { model: 'x', scenarios: {} } } } as unknown as ProjectDocument;
  await abrirRepositorio(doc);
  await vi.waitFor(() => expect(container.textContent).toContain('Organización'));
  await click(T.app.guardar);
  await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledTimes(1));
  await click(T.app.guardar);
  await vi.waitFor(() => expect(session.saveProject).toHaveBeenCalledTimes(2));
  const [primero, segundo] = vi.mocked(session.saveProject).mock.calls.map(([d]) => d);
  expect(primero!.versionContents).toEqual(doc.versionContents);
  expect(segundo!.versions).toEqual([card]);
  expect(segundo).not.toHaveProperty('versionContents');
});

// ---------- SIPOC view: entry points, the live canvas, rows and the way back (#1015) ----------

const sipoc = () => container.querySelector<HTMLDialogElement>('dialog.sipoc');
const botonSipoc = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.sipoc.abrir)!;
const tablaSipoc = (): HTMLElement | null => sipoc()!.querySelector<HTMLElement>('.sipoc-tabla');
const columnaSipoc = (nombre: string): HTMLElement => tablaSipoc()!.querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
async function sipocListo(): Promise<void> {
  await vi.waitFor(() => { expect(tablaSipoc()).not.toBeNull(); });
  expect(sipoc()!.open).toBe(true);
  expect(abiertos()).toBe(1);
}
async function abrirSipocDe(slug?: string): Promise<void> {
  await act(async () => { botonSipoc().click(); });
  await sipocListo();
  if (slug === undefined) return;
  const select = sipoc()!.querySelector('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, slug);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sipocListo();
}
const nombreDelSipoc = (): string => sipoc()!.querySelector('select')!.selectedOptions[0]!.textContent!;

it('the SIPOC view opens from the File menu and ⌘K on the canvas process; Esc returns the focus; not over a dialog, nor on a loose diagram (#1015)', async () => {
  lienzoQueRecuerda();
  await abrirRepositorio(await sipocHotelRepository());
  await asentarReparse();
  const menu = container.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  menu.open = true;
  botonSipoc().focus();
  await abrirSipocDe();
  expect(menu.open).toBe(false);
  expect(nombreDelSipoc()).toBe(pestanasProceso()[0]!.textContent);
  await escapar(sipoc()!);
  expect(sipoc()).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));

  await abrirConTeclado();
  await escribir(T.sipoc.titulo);
  expect(opciones()).toEqual([T.sipoc.titulo]);
  await teclaPaleta('Enter');
  await sipocListo();
  await escapar(sipoc()!);

  await click(T.catalogo.panel.abrir);
  await act(async () => { botonSipoc().click(); });
  expect([sipoc(), abiertos()]).toEqual([null, 1]);
  await escapar(panelCatalogo()!);

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('p1015s', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect([botonSipoc().disabled, botonSipoc().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await abrirConTeclado();
  await escribir(T.sipoc.titulo);
  expect(opciones()).toEqual([]);
});

it('the SIPOC view reads the canvas unsaved, its rows lead to the canvas and the export downloads what is shown (#1015)', async () => {
  const lienzo = lienzoQueRecuerda();
  const doc = await sipocHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  const primera = (await processSipoc(doc, processesOf(doc)[0]!.id!)) as Extract<ProcessSipoc, { tables: unknown }>;
  const tarea = primera.tables[0]!.tasks[0]!;
  // Renamed on the canvas and not saved.
  const sinGuardar = doc.model.xml.replace(`name="${tarea.name}"`, 'name="Renamed under it"');
  expect(sinGuardar).not.toBe(doc.model.xml);
  mocks.exportXml.mockImplementation(async () => sinGuardar);
  await abrirSipocDe();
  expect(columnaSipoc('tasks').textContent).toContain('Renamed under it');

  mocks.descargar.mockClear();
  await activar(botonDe(sipoc()!, T.sipoc.exportarCsv));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  expect(mocks.descargar.mock.calls[0]![1]).toBe(`HotelCheck-in SIPOC ${nombreDelSipoc()}.csv`.replace('HotelCheck-in', doc.name));
  await activar(botonDe(sipoc()!, T.fichaProceso.exportarXlsx));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(2));
  expect(mocks.descargar.mock.calls[1]![1]).toBe(`${doc.name} SIPOC ${nombreDelSipoc()}.xlsx`);
  mocks.exportXml.mockImplementation(async () => lienzo.xml());
  await escapar(sipoc()!);
  await abrirSipocDe();

  mocks.seleccionar.mockClear();
  await activar(botonDe(columnaSipoc('tasks'), tarea.name));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith(tarea.element, { centrar: true }); });
  expect([sipoc(), abiertos(), pestanaActual()]).toEqual([null, 0, 0]);

  // A row of another process switches to it.
  const billing = processesOf(doc).findIndex((p) => p.slug === 'billing');
  const otra = (await processSipoc(doc, processesOf(doc)[billing]!.id!)) as Extract<ProcessSipoc, { tables: unknown }>;
  await abrirSipocDe('billing');
  await activar(botonDe(columnaSipoc('tasks'), otra.tables[0]!.tasks[0]!.name));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith(otra.tables[0]!.tasks[0]!.element, { centrar: true }); });
  expect([sipoc(), pestanaActual()]).toEqual([null, billing]);
});

it('an empty column of the SIPOC leads to the process panel of that process, with its pool selected if it has one (#1015)', async () => {
  lienzoQueRecuerda();
  const doc = await sipocHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  const billing = processesOf(doc).findIndex((p) => p.slug === 'billing');
  // Simulate with the right panel hidden: both give way.
  await click(T.app.modos.simular);
  await abrirSipocDe('billing');
  mocks.seleccionar.mockClear();
  await activar(botonDe(columnaSipoc('suppliers'), T.sipoc.alPanel));
  await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith([]); });
  expect([sipoc(), abiertos(), pestanaActual(), modoActivo()]).toEqual([null, 0, billing, T.app.modos.modelar]);
  expect(container.querySelector('.app')!.classList.contains('sin-panel')).toBe(false);
  expect(container.querySelector('nav.pestanas .pestana.activa')!.textContent).toBe(T.app.pestanas.documentacion);

  const tablas = (await processSipoc(doc, processesOf(doc)[billing]!.id!)) as Extract<ProcessSipoc, { tables: unknown }>;
  const piscina = { id: 'Pool_1', type: 'bpmn:Participant', businessObject: { processRef: { id: tablas.tables[0]!.bpmnProcess } } };
  ELEMENTOS.push(piscina as never);
  try {
    await abrirSipocDe('billing');
    await activar(botonDe(columnaSipoc('suppliers'), T.sipoc.alPanel));
    await vi.waitFor(() => { expect(mocks.seleccionar).toHaveBeenLastCalledWith('Pool_1', { centrar: true }); });
  } finally {
    ELEMENTOS.pop();
  }
});

it('the SIPOC view over the process card and under the object card: one dialog, back to the row, and typed text kept (#1015)', async () => {
  lienzoQueRecuerda();
  const doc = await sipocHotelRepository();
  await abrirRepositorio(doc);
  await asentarReparse();
  await abrirFichaDe('billing');
  const boton = botonDe(ficha()!, T.sipoc.abrir);
  await activar(boton);
  await sipocListo();
  expect(sipoc()!.querySelector('select')!.value).toBe('billing');
  await escapar(sipoc()!);
  expect([sipoc(), ficha()!.open, abiertos()]).toEqual([null, true, 1]);
  expect(document.activeElement).toBe(boton);

  // An object card over it, the catalog panel over that card, and back to the row.
  await activar(boton);
  await sipocListo();
  const fila = columnaSipoc('customers').querySelector<HTMLButtonElement>('.sipoc-filas button')!;
  const nombre = fila.textContent!;
  await activar(fila);
  await fichaObjetoLista(nombre);
  await activar(botonDe(fichaObjeto()!, T.fichaObjeto.editar));
  expect(abiertos()).toBe(1);
  await escapar(panelCatalogo()!);
  await fichaObjetoLista(nombre);
  await escapar(fichaObjeto()!);
  expect([sipoc()!.open, abiertos()]).toEqual([true, 1]);
  expect(document.activeElement).toBe(fila);

  // A row to the canvas takes the card under the view with it.
  await activar(columnaSipoc('tasks').querySelector<HTMLButtonElement>('.sipoc-filas button')!);
  await vi.waitFor(() => { expect([ficha(), sipoc(), abiertos()]).toEqual([null, null, 0]); });

  // Text typed in the catalog panel stays while the views open over it.
  await click(T.catalogo.panel.abrir);
  const nuevo = panelCatalogo()!.querySelector<HTMLInputElement>(`input[aria-label="${T.catalogo.panel.nuevoNombre}"]`)!;
  teclear(nuevo, 'Half typed');
  await act(async () => { [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.startsWith('Receptionist'))!.click(); });
  await activar(botonDe(panelCatalogo()!, T.fichaObjeto.abrir));
  await fichaObjetoLista('Receptionist');
  await escapar(fichaObjeto()!);
  expect(nuevo.value).toBe('Half typed');
});

describe('a catalog delete and its undo keep the maps consistent (#1164)', () => {
  const guardado = () => vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const caja = () => guardado().maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!.nodes.find((n) => !('faulty' in n) && n.id === 'node-pay000000001');
  const fila = () => [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-uso')].find((b) => b.textContent === 'Applications › Payment gateway')!;
  async function abrirYBorrar(): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(mapKindsHotel());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await asentarReparse();
    await abrirCatalogo();
    await borrarEnCatalogo('Payment gateway');
    await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.quitarYBorrar));
    await escapeEnCatalogo();
  }
  const abrirMapaDesdeElPanel = async (): Promise<void> => {
    await abrirCatalogo();
    await elegirEnCatalogo('Property system');
    await act(async () => { [...panelCatalogo()!.querySelectorAll<HTMLButtonElement>('.catalogo-uso')].find((b) => b.textContent === 'Applications › Property system')!.click(); });
    expect(panelCatalogo()).toBeNull();
  };

  it('undo restores the node; «On maps» of the panel opens the map', async () => {
    await abrirYBorrar();
    await abrirMapaDesdeElPanel();
    await act(async () => botonDeshacerCatalogo().click());
    await click(T.app.guardar);
    expect(caja()).toMatchObject({ target: { object: 'system-h0pay00000b2' } });
    expect(caja()).not.toHaveProperty('name');
    await abrirCatalogo();
    await elegirEnCatalogo('Payment gateway');
    expect(fila()).toBeDefined();
  });

  it('a map edited since refuses the undo, named, and nothing changes', async () => {
    await abrirYBorrar();
    await abrirMapaDesdeElPanel();
    await act(async () => porEtiqueta(T.mapas.renombrarMapa('Applications')).click());
    const dialogo = container.querySelector<HTMLDialogElement>('dialog.dialogo-mapa')!;
    teclear(dialogo.querySelector('input')!, 'Apps');
    await act(async () => dialogo.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => botonDeshacerCatalogo().click());
    expect(container.textContent).toContain(T.catalogo.error(T.catalogo.deshacerMapaEditado(['Apps'])));
    await click(T.app.guardar);
    expect(caja()).not.toHaveProperty('target');
    expect(guardado().catalog!.map((o) => o.name)).not.toContain('Payment gateway');
  });

  it('the native menu undo writes the name being typed first, and is refused', async () => {
    const menu = await remontarConMenu();
    await abrirYBorrar();
    await abrirMapaDesdeElPanel();
    await act(async () => mocks.mapaCanvas!.onSeleccion!([]));
    const nombre = () => [...container.querySelectorAll<HTMLLabelElement>('.panel-mapa label.campo')]
      .find((l) => l.querySelector('span')?.textContent === T.mapas.panel.nombreMapa)!.querySelector('input')!;
    await act(async () => nombre().focus());
    teclear(nombre(), 'Apps typed');
    await act(async () => { menu('deshacerCatalogo'); });
    expect(container.textContent).toContain(T.catalogo.error(T.catalogo.deshacerMapaEditado(['Apps typed'])));
    await click(T.app.guardar);
    expect(guardado().maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!.name).toBe('Apps typed');
    expect(caja()).not.toHaveProperty('target');
  });

  it('the undo that works takes the refusal back', async () => {
    const menu = await remontarConMenu();
    await abrirYBorrar();
    await abrirMapaDesdeElPanel();
    const renombrar = async (de: string, a: string): Promise<void> => {
      await act(async () => porEtiqueta(T.mapas.renombrarMapa(de)).click());
      const dialogo = container.querySelector<HTMLDialogElement>('dialog.dialogo-mapa')!;
      teclear(dialogo.querySelector('input')!, a);
      await act(async () => dialogo.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    };
    const rechazo = T.catalogo.error(T.catalogo.deshacerMapaEditado(['Apps']));
    await renombrar('Applications', 'Apps');
    await act(async () => { menu('deshacerCatalogo'); });
    expect(container.textContent).toContain(rechazo);
    await renombrar('Apps', 'Applications');
    await act(async () => { menu('deshacerCatalogo'); });
    expect(container.textContent).not.toContain(rechazo);
    await click(T.app.guardar);
    expect(caja()).toHaveProperty('target');
  });
});

describe('kinds of map and object boxes (#1165)', () => {
  const guardado = () => vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const mapa = () => guardado().maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  const campo = () => [...container.querySelectorAll<HTMLLabelElement>('.panel-mapa label.campo')].find((l) => l.querySelector('span')?.textContent === T.mapas.tipo)!.querySelector('select')!;
  const elegir = async (select: HTMLSelectElement, valor: string): Promise<void> => {
    await act(async () => { select.value = valor; select.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  async function abrirEl(nombre: string): Promise<void> {
    await click(T.mapas.boton);
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent!.startsWith(nombre))!.click());
    await asentarReparse();
  }
  async function abrir(): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(mapKindsHotel());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await asentarReparse();
  }

  it('a new map takes the kind picked; a process map has no field', async () => {
    await abrir();
    for (const [nombre, clase] of [['Docs', 'documents'], ['Plain', '']] as const) {
      await click(T.mapas.boton);
      await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === T.mapas.nuevo)!.click());
      const dialogo = container.querySelector<HTMLDialogElement>('dialog.dialogo-mapa')!;
      teclear(dialogo.querySelector('input')!, nombre);
      await elegir(dialogo.querySelector('select')!, clase);
      await act(async () => dialogo.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
      await asentarReparse();
    }
    await click(T.app.guardar);
    const nuevos = guardado().maps!.filter((m) => m.name === 'Docs' || m.name === 'Plain');
    expect(nuevos.map((m) => [m.name, m.kind, Object.hasOwn(m, 'kind')]).sort()).toEqual([['Docs', 'documents', true], ['Plain', undefined, false]]);
  });

  it('the kind changes from the panel: one revision, the nodes unchanged', async () => {
    await abrir();
    await abrirEl('Applications');
    const antes = mapKindsHotel().maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
    await elegir(campo(), '');
    await elegir(campo(), 'data');
    await click(T.app.guardar);
    expect(mapa().kind).toBe('data');
    expect(mapa().revision).toBe(antes.revision + 1);
    expect(mapa().nodes).toEqual(antes.nodes);
  });

  it('an object box of the outline opens the card of its object', async () => {
    await abrir();
    await abrirEl('Applications');
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice-item')].find((b) => b.textContent!.startsWith('Payment gateway'))!.click());
    await asentarReparse();
    expect([...container.querySelectorAll('dialog')].some((d) => d.textContent!.includes('Payment gateway'))).toBe(true);
  });
});

describe('the object tools of a map (#1166)', () => {
  it('the canvas is given the catalog, and what it creates is a catalog change with its undo', async () => {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(mapKindsHotel());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await asentarReparse();
    await click(T.mapas.boton);
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent!.startsWith('Applications'))!.click());
    await asentarReparse();
    const catalogo = () => (mocks.mapaCanvas as unknown as { catalogo: import('./SelectorCatalogo').CatalogoPanel }).catalogo;
    expect(catalogo().objetos.map((o) => o.name)).toContain('Payment gateway');
    await act(async () => { await catalogo().crear('system', 'Booking portal'); });
    expect(catalogo().objetos.map((o) => o.name)).toContain('Booking portal');
    await act(async () => botonDeshacerCatalogo().click());
    expect(catalogo().objetos.map((o) => o.name)).not.toContain('Booking portal');
  });
});

// ---------- quality records wired into the app (RM-10, #1302) ----------

const ventanaCalidad = () => [...container.querySelectorAll<HTMLDialogElement>('dialog.versiones-ventana')]
  .find((d) => d.open && d.querySelector('h2')?.textContent === T.calidad.ventana.titulo) ?? null;
const botonCalidad = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.calidad.vista.abrir);
const interruptor = () => ventanaCalidad()!.querySelector<HTMLInputElement>('input[role="switch"]')!;
async function abrirVistaCalidad(): Promise<void> {
  await act(async () => { botonCalidad()!.click(); });
  await vi.waitFor(async () => { await act(async () => {}); expect(interruptor()).not.toBeNull(); });
}
const pulsarEnCalidad = (texto: string) => act(async () => { [...ventanaCalidad()!.querySelectorAll('button')].find((b) => b.textContent === texto)!.click(); });
const cerrarCalidad = () => pulsarEnCalidad(T.versiones.ventana.cerrar);
const hayEspera = (prueba: () => void) => vi.waitFor(async () => { await act(async () => {}); prueba(); });
/** The window with a native menu, as `remontarConMenu`. */
async function abrirConCambios(doc: ProjectDocument): Promise<void> {
  vi.mocked(session.openProject).mockResolvedValueOnce(doc);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
}

it('quality records open from the File menu, ⌘K and the native menu; a loose diagram has no entry (#1302)', async () => {
  lienzoQueRecuerda();
  const menu = await remontarConMenu();
  await abrirDocumento(proyecto('p1302', 'Recepción') as ProjectDocument);
  await abrirVistaCalidad();
  expect(interruptor().checked).toBe(false);
  await cerrarCalidad();
  expect(ventanaCalidad()).toBeNull();
  await abrirConTeclado();
  await escribir(T.calidad.vista.abrir);
  expect(opciones()).toEqual([T.calidad.vista.abrir]);
  await teclaPaleta('Enter');
  expect(ventanaCalidad()).not.toBeNull();
  await cerrarCalidad();
  await act(async () => { menu('registrosCalidad'); });
  expect(ventanaCalidad()).not.toBeNull();
  await cerrarCalidad();
  await abrirConCambios({ ...proyecto('p1302s', 'Suelto'), loose: true } as ProjectDocument);
  expect(botonCalidad()).toBeUndefined();
  await act(async () => { menu('registrosCalidad'); });
  expect(ventanaCalidad()).toBeNull();
  await abrirConTeclado();
  await escribir(T.calidad.vista.abrir);
  expect(opciones()).toEqual([]);
});

it('a project without records shows the switch off and no other trace (#1302)', async () => {
  for (const doc of [proyecto('p1302n', 'Nuevo') as ProjectDocument, hotelPoolsRepository()]) {
    await abrirConCambios(readLila(encodeLila(doc)));
    expect(container.textContent).not.toContain(qualityTexts('en').qualityHidden(1).slice(3));
    await abrirVistaCalidad();
    expect(interruptor().checked).toBe(false);
    expect(ventanaCalidad()!.querySelector('table')).toBeNull();
    await cerrarCalidad();
  }
});

it('turning quality records on asks in a version 1 project, is unsaved until the save writes it, and the undo takes it back (#1302)', async () => {
  await abrirDocumento(proyecto('p1302v', 'Recepción') as ProjectDocument);
  await click(T.app.guardar);
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  await hayEspera(() => { expect(dialogoMejora()?.open).toBe(true); });
  await responderMejora(T.app.cancelar);
  await hayEspera(() => { expect(interruptor().checked).toBe(false); });
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  await act(async () => { interruptor().click(); });
  await hayEspera(() => { expect(dialogoMejora()?.open).toBe(true); });
  await responderMejora(T.catalogo.mejoraConfirmar);
  await hayEspera(() => { expect(interruptor().checked).toBe(true); });
  await cerrarCalidad();
  expect(container.textContent).toContain(T.app.sinGuardar);
  await click(T.app.guardar);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  const entrada = lilaEntryNames(encodeLila(guardado));
  expect(entrada).toContain('records/quality.json');
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  await hayEspera(() => { expect(interruptor().checked).toBe(false); });
  await cerrarCalidad();
  await act(async () => { botonDeshacerCatalogo().click(); });
  await abrirVistaCalidad();
  expect(interruptor().checked).toBe(true);
  expect(container.textContent).not.toContain(T.app.sinGuardar);
});

it('turned off, the 7 record files stay and the next opening says it once (#1302)', async () => {
  const aviso = qualityTexts('en').qualityHidden(7);
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  await pulsarEnCalidad(T.calidad.vista.apagar);
  await hayEspera(() => { expect(interruptor().checked).toBe(false); });
  await cerrarCalidad();
  expect(container.textContent).not.toContain(aviso);
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect([guardado.quality?.enabled, guardado.qualityRecords]).toEqual([false, QUALITY_RECORDS]);
  await abrirConCambios(readLila(encodeLila(guardado)));
  expect(container.textContent).toContain(aviso);
  await click(T.app.guardar);
  await act(async () => pestanasProceso()[1]!.click());
  expect(container.textContent!.split(aviso)).toHaveLength(2);
  // Worded when drawn, so it follows the language.
  const elegir = (idioma: string) => act(async () => { const s = selectIdioma(); s.value = idioma; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await elegir('es');
  expect(container.textContent).toContain(qualityTexts('es').qualityHidden(7));
  await elegir('en');
  const cerrar = container.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.cerrarAvisoPool}: ${T.calidad.ventana.titulo}"]`)!;
  await act(async () => { cerrar.click(); });
  expect(container.textContent).not.toContain(aviso);
  // Another project takes the notice away.
  await abrirConCambios(readLila(encodeLila(guardado)));
  expect(container.textContent).toContain(aviso);
  await abrirConCambios(proyecto('p1302x', 'Otro') as ProjectDocument);
  expect(container.textContent).not.toContain(aviso);
  // An excluded record file is counted too.
  const excluded = hotelArchive({ ...QUALITY_FILES, 'records/quality.json': '{"formatVersion":1,"enabled":false}\n', 'records/quality-finding/quality-finding-zz.json': '{' });
  await abrirConCambios(readLila(excluded));
  expect(container.textContent).toContain(qualityTexts('en').qualityHidden(8));
});

it('another project opened under the view, a copy with the same id included, drops the question and is not written (#1302)', async () => {
  const menu = await remontarConMenu();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  expect(ventanaCalidad()!.querySelector('.calidad-confirmar')).not.toBeNull();
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await act(async () => { menu('abrir'); });
  await asentarReparse();
  await hayEspera(() => { expect(interruptor().checked).toBe(true); });
  expect(ventanaCalidad()!.querySelector('.calidad-confirmar')).toBeNull();
  await cerrarCalidad();
  await click(T.app.guardar);
  const guardado = vi.mocked(session.saveProject).mock.calls.at(-1)![0];
  expect([guardado.quality?.enabled, guardado.qualityRecords]).toEqual([true, QUALITY_RECORDS]);
});

it('the list of quality records goes to what a record is about, and the menu opens its first view again (#1303)', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T12:00:00') });
  try {
    lienzoQueRecuerda();
    await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
    await asentarReparse();
    const tabla = () => hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
    await abrirVistaCalidad();
    await tabla();
    expect(ventanaCalidad()!.textContent).toContain('Overdue: 2');
    const filas = () => ventanaCalidad()!.querySelectorAll('tr[data-record]').length;
    expect(filas()).toBe(5);
    const goal = [...ventanaCalidad()!.querySelectorAll<HTMLButtonElement>('button.calidad-enlace')].find((b) => b.textContent === 'Billing')!;
    mocks.seleccionar.mockClear(); mocks.enfocar.mockClear();
    await act(async () => { goal.click(); });
    expect(ventanaCalidad()).toBeNull();
    await hayEspera(() => { expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true'); });
    expect(mocks.seleccionar).toHaveBeenLastCalledWith([]);
    // The canvas takes the focus, as after a row of the other views.
    await hayEspera(() => { expect(mocks.enfocar).toHaveBeenCalled(); });
    await abrirVistaCalidad();
    await tabla();
    expect(filas()).toBe(5);
    // Nothing about overdue items outside the view.
    await cerrarCalidad();
    expect(container.textContent).not.toMatch(/overdue/i);
  } finally {
    vi.useRealTimers();
  }
});

it('a saved version in the list of quality records opens its viewer over it, and the focus comes back to the row (#1303)', async () => {
  const hotel = await (await cargarHotel!()).versionsHotel();
  const released = hotel.cards!.find((card) => card.id === 'version-4k9w2m7q1z8c')!;
  const finding = (version: string): QualityRecord => ({ formatVersion: 1, type: 'quality-finding', id: `quality-finding-${version.slice(-12)}`,
    name: `About ${version}`, state: 'open', kind: 'observation', about: [{ process: released.process, version }] });
  lienzoQueRecuerda();
  await abrirRepositorio({ ...hotel.document, versions: hotel.cards!, quality: { formatVersion: 1, enabled: true }, qualityRecords: [finding(released.id), finding('version-deleted0000')] });
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
  const enlaces = () => [...ventanaCalidad()!.querySelectorAll<HTMLButtonElement>('button.calidad-enlace:not(.calidad-nombre)')];
  // The deleted version is text.
  expect(ventanaCalidad()!.textContent).toContain('version-deleted0000 — version not in this repository');
  expect(enlaces()).toHaveLength(1);
  const visor = () => [...container.querySelectorAll<HTMLDialogElement>('dialog.versiones-ventana[open]')].find((d) => d.querySelector('h2')!.textContent === T.versiones.visor.title);
  const enlace = enlaces()[0]!;
  await act(async () => { enlace.focus(); enlace.click(); });
  await hayEspera(() => { expect(visor()?.textContent).toContain(released.name); });
  // Never a second modal: the list is closed while the viewer is up, and comes back as it was.
  expect(ventanaCalidad()).toBeNull();
  await act(async () => { visor()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(visor()).toBeUndefined();
  expect(ventanaCalidad()).not.toBeNull();
  expect(enlace.isConnected).toBe(true);
  expect(document.activeElement).toBe(enlace);
  await cerrarCalidad();
  await abrirVistaCalidad();
  expect(visor()).toBeUndefined();
});

it('a risk or a control in the list of quality records opens its card (#1303)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
  const goal = [...ventanaCalidad()!.querySelectorAll<HTMLButtonElement>('button.calidad-enlace')].find((b) => b.textContent!.startsWith('Control: '))!;
  const name = goal.textContent!.slice('Control: '.length);
  goal.focus();
  await act(async () => { goal.click(); });
  const ficha = () => [...container.querySelectorAll<HTMLDialogElement>('dialog:not(.versiones-ventana)')].find((d) => d.open && d.textContent!.includes(name));
  await hayEspera(() => { expect(ficha()).toBeDefined(); });
  // Escape on the card: the list is there again, with the focus on the row's link.
  await act(async () => { ficha()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await hayEspera(() => { expect(ficha()).toBeUndefined(); });
  expect(ventanaCalidad()).not.toBeNull();
  expect(document.activeElement).toBe(goal);
});

it('the warnings of the quality records are among the problems of the app only while they are on (#1303)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  const avisos = () => Number(/(\d+) warning/.exec(container.textContent!)![1]);
  await hayEspera(() => { expect(avisos()).toBeGreaterThan(0); });
  const antes = avisos();
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  await pulsarEnCalidad(T.calidad.vista.apagar);
  await cerrarCalidad();
  await hayEspera(() => { expect(avisos()).toBeLessThan(antes); });
});

const formularioCalidad = () => ventanaCalidad()!.querySelector('form');
const campoCalidad = (nombre: string) => formularioCalidad()!.querySelector<HTMLInputElement>(`input[name="${nombre}"]`)!;
async function nuevoHallazgo(): Promise<void> {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await abrirVistaCalidad();
  await pulsarEnCalidad(T.calidad.formulario.nuevos['quality-finding']);
  await hayEspera(() => { expect(formularioCalidad()).not.toBeNull(); });
}

it('a finding written in the window is one unsaved change that the catalog undo takes back (#1304)', async () => {
  await nuevoHallazgo();
  teclear(campoCalidad('name'), 'Late arrivals');
  await act(async () => { formularioCalidad()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
  await hayEspera(() => { expect(container.textContent).toContain(T.app.sinGuardar); });
  await cerrarCalidad();
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(container.textContent).not.toContain(T.app.sinGuardar);
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords).toEqual(QUALITY_RECORDS);
});

it('typed text in a quality form is named by a save, asked about on another opening, and not written into the copy (#1304)', async () => {
  const menu = await remontarConMenu();
  await nuevoHallazgo();
  teclear(campoCalidad('name'), 'Typed, not saved');
  await act(async () => { menu('guardar'); });
  await hayEspera(() => { expect(container.textContent).toContain(T.app.formularioSinGuardar); });
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords).toEqual(QUALITY_RECORDS);
  // A copy with the same id: the app asks first, and the form left open belongs to no project.
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await act(async () => { menu('abrir'); });
  await hayEspera(() => { expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open).toBe(true); });
  await click(T.app.descartar);
  await asentarReparse();
  await hayEspera(() => { expect(interruptor()).not.toBeNull(); });
  expect(formularioCalidad()).toBeNull();
  await cerrarCalidad();
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords).toEqual(QUALITY_RECORDS);
});

it('a target picked in a quality form closes the window and selects the element (#1304)', async () => {
  lienzoQueRecuerda();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('button.calidad-nombre')).not.toBeNull(); });
  const fila = ventanaCalidad()!.querySelector<HTMLButtonElement>('tr[data-record="quality-audit/quality-audit-0p1an0000001"] button.calidad-nombre')!;
  await act(async () => { fila.click(); });
  await hayEspera(() => { expect(formularioCalidad()).not.toBeNull(); });
  mocks.seleccionar.mockClear();
  const abrir = () => formularioCalidad()!.querySelector<HTMLButtonElement>('[data-field="about"] button[aria-label^="Open "]');
  await hayEspera(() => { expect(abrir()).not.toBeNull(); });
  await act(async () => { abrir()!.click(); });
  expect(ventanaCalidad()).toBeNull();
  await hayEspera(() => { expect(pestanasProceso()[1]!.getAttribute('aria-current')).toBe('true'); });
  expect(mocks.seleccionar).toHaveBeenLastCalledWith([]);
});

it('closing and deleting a finding from the window are each one change that the catalog undo takes back (#1305)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  const guardados = async () => { await click(T.app.guardar); return vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords!; };
  const antes = await guardados();
  const name = 'Identity not checked for late arrivals';
  const abrirHallazgo = async () => {
    await abrirVistaCalidad();
    await hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
    await act(async () => { [...ventanaCalidad()!.querySelectorAll<HTMLElement>('table button, table tr')].find((b) => b.textContent!.startsWith(name))!.click(); });
    await hayEspera(() => { expect(formularioCalidad()).not.toBeNull(); });
  };
  const deshacer = async () => { await act(async () => { botonDeshacerCatalogo().click(); }); expect(container.textContent).not.toContain(T.app.sinGuardar); };
  await abrirHallazgo();
  await hayEspera(() => { expect(ventanaCalidad()!.textContent).toContain(T.calidad.cambios.acciones['quality-finding'].closed); });
  await pulsarEnCalidad(`${T.calidad.cambios.acciones['quality-finding'].closed}…`);
  await pulsarEnCalidad(T.calidad.cambios.acciones['quality-finding'].closed);
  await hayEspera(() => { expect(container.textContent).toContain(T.app.sinGuardar); });
  await cerrarCalidad();
  await deshacer();
  await abrirHallazgo();
  await hayEspera(() => { expect(ventanaCalidad()!.textContent).toContain(T.calidad.cambios.borrar); });
  await pulsarEnCalidad(T.calidad.cambios.borrar);
  await pulsarEnCalidad(T.calidad.cambios.borrarSi);
  await hayEspera(() => { expect(container.textContent).toContain(T.app.sinGuardar); });
  await cerrarCalidad();
  const borrados = await guardados();
  expect(borrados.map((r) => r.id)).toEqual(antes.map((r) => r.id).filter((id) => id !== 'quality-finding-b7x1n5t9c3ld'));
  expect(JSON.stringify(borrados)).not.toContain('quality-finding-b7x1n5t9c3ld');
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(await guardados()).toEqual(antes);
});

const controlDelHallazgo = () => [...formularioCalidad()!.querySelectorAll<HTMLButtonElement>('[data-field="about"] button')].find((b) => b.getAttribute('aria-label') === T.calidad.formulario.abrirDe('Daily booking reconciliation'));
/** The form of a finding about that control, over the list. */
async function hallazgoAbierto(): Promise<void> {
  lienzoQueRecuerda();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('button.calidad-nombre')).not.toBeNull(); });
  await act(async () => { ventanaCalidad()!.querySelector<HTMLButtonElement>('tr[data-record="quality-finding/quality-finding-b7x1n5t9c3ld"] button.calidad-nombre')!.click(); });
  await hayEspera(() => { expect(controlDelHallazgo()).toBeDefined(); });
}

// Every way from a card over the form to somewhere else: each one asks first, and only Discard goes.
const ELEMENTO = { tipo: 'elemento', slug: 'check-in', element: 'Task_Verify', nombre: 'Verify booking', delProceso: false };
const PROCESO = { tipo: 'proceso', slug: 'billing' };
const llamar = (nombre: keyof typeof vistas, prop: string, ...args: unknown[]) => act(async () => { vistas[nombre]![prop]!(...args); });
const verImpacto = async (): Promise<void> => { await llamar('card', 'onImpacto', { type: 'role', id: 'auditor' }); };
const fichaDeProcesoEncima = async (): Promise<void> => { await verImpacto(); await llamar('impact', 'onFichaProceso', 'check-in', true); };
const verSipoc = async (): Promise<void> => { await fichaDeProcesoEncima(); await llamar('process', 'onSipoc', 'check-in'); };
const panel = async (): Promise<void> => { await verImpacto(); await llamar('impact', 'onCatalogo', { type: 'role', id: 'auditor' }); };
it.each([
  ['object card, element', async () => {}, 'card', 'onIr', [ELEMENTO]],
  ['object card, map', async () => {}, 'card', 'onMapa', ['map-x', 'Node_x']],
  ['impact report, element', verImpacto, 'impact', 'onIr', [ELEMENTO]],
  ['impact report, map', verImpacto, 'impact', 'onMapa', ['map-x', 'Node_x']],
  ['process card', fichaDeProcesoEncima, 'process', 'onIr', [PROCESO]],
  ['SIPOC, row', verSipoc, 'sipoc', 'onIr', [PROCESO]],
  ['SIPOC, panel of a process', verSipoc, 'sipoc', 'onPanelProceso', ['check-in', { bpmnProcess: 'Process_1', name: 'Check-in' }, 'suppliers']],
  ['catalog panel, use', panel, 'catalog', 'onIr', [{ slug: 'check-in', element: 'Task_Verify' }, false]],
  ['catalog panel, map', panel, 'catalog', 'onMapa', [{ map: 'map-x', node: 'Node_x' }]],
] as const)('leaving a quality form with typed text from the %s asks first (#1304)', async (_name, abrir, origen, prop, args) => {
  await hallazgoAbierto();
  teclear(campoCalidad('name'), 'Typed, not saved');
  const boton = controlDelHallazgo()!;
  await activar(boton);
  await hayEspera(() => { expect(fichaObjeto()?.open).toBe(true); });
  await abrir();
  const vaA = async (): Promise<void> => { await llamar(origen, prop, ...args); await asentarReparse(); };
  const pregunta = () => formularioCalidad()?.textContent?.includes(T.calidad.formulario.pregunta) === true;
  mocks.seleccionar.mockClear();
  const antes = pestanaActual();
  await vaA();
  // Asked in the form, with nothing over it and nowhere gone.
  expect([pregunta(), abiertos(), pestanaActual(), mocks.seleccionar.mock.calls.length]).toEqual([true, 1, antes, 0]);
  await pulsarEnCalidad(T.calidad.formulario.seguir);
  await hayEspera(() => { expect(document.activeElement).toBe(boton); });
  expect([pregunta(), campoCalidad('name').value]).toEqual([false, 'Typed, not saved']);
  await activar(controlDelHallazgo()!);
  await hayEspera(() => { expect(fichaObjeto()?.open).toBe(true); });
  await abrir();
  await vaA();
  await pulsarEnCalidad(T.calidad.formulario.descartar);
  await asentarReparse();
  expect([ventanaCalidad(), abiertos()]).toEqual([null, 0]);
});

/** The dialog on top, by its class. */
const arriba = () => container.querySelector<HTMLDialogElement>('dialog[open]');
/** One step of a chain: `Esc`, a call to the view on top for what this fixture has no row of, or the button with that text. */
async function paso(que: string | (() => Promise<void>)): Promise<void> {
  if (typeof que === 'function') { await que(); return; }
  if (que === 'Esc') { await escapar(arriba()!); return; }
  const boton = () => [...arriba()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === que && !b.disabled);
  await hayEspera(() => { expect(boton(), que).toBeDefined(); });
  await activar(boton()!);
}
const IMPACTO = T.impacto.abrir;
const CATALOGO = T.fichaObjeto.editar;
const CERRAR = T.catalogo.panel.cerrar;
const aObjetoSinFicha = () => llamar('impact', 'onCatalogo', { type: 'kpi', id: 'kpi-none' });
const aKpi = () => llamar('process', 'onKpi', 'kpi-none', null);
// Every way through the cards, the reports and the panel that ends back in the window: [what is pressed, in order, from the card of a control].
describe.each([['with typed text', true], ['with nothing typed', false]] as const)('over the quality records, %s (#1304)', (_como, conTexto) => {
  it.each<readonly [string, ...(string | (() => Promise<void>))[]]>([
    ['card', 'Esc'],
    ['card, another card', 'Overbooking', 'Esc'],
    ['card, panel', CATALOGO, CERRAR, 'Esc'],
    ['card, panel, card', CATALOGO, T.fichaObjeto.abrir, 'Esc'],
    ['card, panel, report', CATALOGO, IMPACTO, 'Esc', 'Esc', 'Esc'],
    ['card, panel, report, card', CATALOGO, IMPACTO, 'Overbooking', 'Esc'],
    ['card, report', IMPACTO, 'Esc', 'Esc'],
    ['card, report, card', IMPACTO, 'Overbooking', 'Esc'],
    ['role, report, card, report, card', 'Auditor', IMPACTO, 'Daily booking reconciliation', IMPACTO, 'Overbooking', 'Esc'],
    ['card, report, card, panel', IMPACTO, 'Overbooking', CATALOGO, 'Esc', 'Esc'],
    ['card, report, panel', IMPACTO, aObjetoSinFicha, CERRAR],
    ['card, report, panel, card', IMPACTO, aObjetoSinFicha, () => llamar('catalog', 'onFicha', { type: 'role', id: 'auditor' }), 'Esc', 'Esc'],
    ['role, report, process card', 'Auditor', IMPACTO, 'Billing', 'Esc'],
    ['role, report, process card, card', 'Auditor', IMPACTO, 'Billing', 'Billing clerk', 'Esc', 'Esc'],
    ['role, report, process card, card, report, card', 'Auditor', IMPACTO, 'Billing', 'Billing clerk', IMPACTO, 'Billing', 'Esc'],
    ['role, report, process card, SIPOC', 'Auditor', IMPACTO, 'Billing', T.sipoc.abrir, 'Esc', 'Esc'],
    ['role, report, process card, report, process card', 'Auditor', IMPACTO, 'Billing', IMPACTO, 'Check-in', 'Esc'],
    ['role, report, process card, KPI', 'Auditor', IMPACTO, 'Billing', aKpi, 'Esc', 'Esc'],
  ])('%s: always one dialog up, and the window is back as it was', async (_cadena, ...pasos) => {
    await hallazgoAbierto();
    const antes = campoCalidad('name').value;
    if (conTexto) teclear(campoCalidad('name'), 'Typed, not saved');
    const ventana = ventanaCalidad()!;
    await activar(controlDelHallazgo()!);
    await hayEspera(() => { expect(fichaObjeto()?.open).toBe(true); });
    for (const [i, que] of pasos.entries()) {
      // Not back before the last step: something is over it until then.
      expect([ventanaCalidad(), ventana.isConnected], `before step ${i}`).toEqual([null, true]);
      await paso(que);
      await hayEspera(() => { expect(abiertos(), `after step ${i}`).toBe(1); });
      expect(arriba()!.contains(document.activeElement), `focus after step ${i}`).toBe(true);
    }
    expect(ventanaCalidad()).toBe(ventana);
    expect(document.activeElement).toBe(controlDelHallazgo());
    expect(campoCalidad('name').value).toBe(conTexto ? 'Typed, not saved' : antes);
    expect(formularioCalidad()!.textContent).not.toContain(T.calidad.formulario.pregunta);
    // Not a window that only looks open: it closes, asking when it has to, and the menu opens it again.
    await cerrarCalidad();
    if (conTexto) await pulsarEnCalidad(T.calidad.formulario.descartar);
    expect(abiertos()).toBe(0);
    await abrirVistaCalidad();
    expect(ventanaCalidad()).not.toBeNull();
  });
});

it('another project opened with a card over the quality records leaves no card under their window (#1304)', async () => {
  const menu = await remontarConMenu();
  await hallazgoAbierto();
  await activar(controlDelHallazgo()!);
  await hayEspera(() => { expect(fichaObjeto()?.open).toBe(true); });
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await act(async () => { menu('abrir'); });
  await asentarReparse();
  await hayEspera(() => { expect(ventanaCalidad()?.querySelector('button.calidad-nombre')).toBeTruthy(); });
  expect([abiertos(), fichaObjeto()]).toEqual([1, null]);
  await cerrarCalidad();
  expect(abiertos()).toBe(0);
});

it('a saved version opens over the quality form, which keeps what was typed (#1304)', async () => {
  const hotel = await (await cargarHotel!()).versionsHotel();
  const released = hotel.cards!.find((card) => card.id === 'version-4k9w2m7q1z8c')!;
  const about = [{ process: released.process, version: released.id }];
  lienzoQueRecuerda();
  await abrirRepositorio({ ...hotel.document, versions: hotel.cards!, quality: { formatVersion: 1, enabled: true }, qualityRecords: [{ formatVersion: 1, type: 'quality-finding', id: 'quality-finding-overtheform', name: 'About 1.0', state: 'open', kind: 'observation', about }] });
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('button.calidad-nombre')).not.toBeNull(); });
  await act(async () => { ventanaCalidad()!.querySelector<HTMLButtonElement>('button.calidad-nombre')!.click(); });
  await hayEspera(() => { expect(campoCalidad('name')).not.toBeNull(); });
  teclear(campoCalidad('name'), 'Typed, not saved');
  const abrir = () => formularioCalidad()!.querySelector<HTMLButtonElement>('[data-field="about"] button[aria-label^="Open "]');
  await hayEspera(() => { expect(abrir()).not.toBeNull(); });
  await act(async () => { abrir()!.click(); });
  const visor = () => [...container.querySelectorAll<HTMLDialogElement>('dialog.versiones-ventana[open]')].find((d) => d.querySelector('h2')!.textContent === T.versiones.visor.title);
  await hayEspera(() => { expect(visor()?.textContent).toContain(released.name); });
  await act(async () => { visor()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(campoCalidad('name').value).toBe('Typed, not saved');
});

it('the version 3 question of the switch ignores the second click of a double click and a held key (#1302)', async () => {
  await abrirDocumento(proyecto('p1302d', 'Recepción') as ProjectDocument);
  await abrirVistaCalidad();
  await act(async () => { interruptor().click(); });
  await hayEspera(() => { expect(dialogoMejora()?.open).toBe(true); });
  const botones = () => [...dialogoMejora()!.querySelectorAll('button')];
  for (const boton of botones()) {
    await act(async () => { boton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); });
    expect(dialogoMejora()?.open).toBe(true);
    // jsdom does not click a button from a key: what the browser would not do is the default.
    for (const key of ['Enter', ' ']) {
      expect(boton.dispatchEvent(new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true }))).toBe(false);
      expect(boton.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))).toBe(true);
    }
  }
  await act(async () => { botones()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
  await hayEspera(() => { expect(interruptor().checked).toBe(true); });
});

it('the notice "hidden" speaks of the document shown: a reload that turns the records on ends it (#1302)', async () => {
  const { avisar, reload } = await montarConVigilancia();
  lienzoQueRecuerda();
  const archivos = (enabled: boolean, mas: Record<string, string> = {}) => readLila(hotelArchive({ ...QUALITY_FILES, ...mas, 'records/quality.json': `{"formatVersion":1,"enabled":${enabled}}\n` }));
  const recargar = async (nuevo: ProjectDocument): Promise<void> => {
    reload.mockResolvedValue(nuevo);
    const antes = mocks.abrir.mock.calls.length;
    await avisar();
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(mocks.abrir.mock.calls.length).toBeGreaterThan(antes);
    });
    await asentarReparse();
  };
  await abrirConCambios(archivos(false));
  await asentarReparse();
  expect(container.textContent).toContain(qualityTexts('en').qualityHidden(7));
  // Still off: the count is the one of what was read now.
  await recargar(archivos(false, { 'records/quality-finding/quality-finding-zz.json': '{' }));
  expect(container.textContent).toContain(qualityTexts('en').qualityHidden(8));
  await recargar(archivos(true));
  expect(container.textContent).not.toContain('quality records that are hidden');
  // Not a new opening: turned off again from outside, it is not said again.
  await recargar(archivos(false));
  expect(container.textContent).not.toContain('quality records that are hidden');
});

// ---------- versions of a process: menu, ⌘K, the header and what happens under the window (#1235) ----------

const [cargarHotel] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<{ readonly document: ProjectDocument; readonly cards: ProjectDocument['versions'] }> }>(
  '../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
const ventanaVersiones = () => container.querySelector<HTMLDialogElement>('dialog.versiones-ventana');
const botonVersiones = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.versiones.versionsView.abrir)!;
async function abrirHotel(): Promise<void> {
  lienzoQueRecuerda();
  const hotel = await (await cargarHotel!()).versionsHotel();
  await abrirRepositorio({ ...hotel.document, versions: hotel.cards! });
  await asentarReparse();
}
async function versionesListas(): Promise<void> {
  await vi.waitFor(() => { expect(ventanaVersiones()?.querySelector('[data-version]')).toBeTruthy(); });
}
const cerrarVersiones = () => act(async () => { ventanaVersiones()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
const pulsarEnVersiones = (texto: string) => act(async () => {
  [...ventanaVersiones()!.querySelectorAll('button')].find((b) => b.textContent === texto)!.click();
});

it('Versions opens from the File menu and ⌘K for the process on the canvas; a loose diagram has it disabled (#1235)', async () => {
  await abrirHotel();
  // jsdom's click does not focus, as a browser's does.
  await act(async () => { botonVersiones().focus(); botonVersiones().click(); });
  await versionesListas();
  expect(ventanaVersiones()!.querySelector('h3')!.textContent).toBe(T.versiones.versionsView.of('Check-in'));
  await cerrarVersiones();
  expect(ventanaVersiones()).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('.menu-archivo > summary'));

  await act(async () => pestanasProceso().find((b) => b.textContent === 'Billing')!.click());
  await asentarReparse();
  await abrirConTeclado();
  await escribir(T.versiones.versionsView.abrir);
  await teclaPaleta('Enter');
  await versionesListas();
  expect(ventanaVersiones()!.querySelector('h3')!.textContent).toBe(T.versiones.versionsView.of('Billing'));
  await cerrarVersiones();

  // Not over another dialog.
  await click(T.catalogo.panel.abrir);
  await act(async () => { botonVersiones().click(); });
  expect([ventanaVersiones(), abiertos()]).toEqual([null, 1]);
  await escapar(panelCatalogo()!);

  vi.mocked(session.openProject).mockResolvedValueOnce({ ...proyecto('s1235', 'Suelto'), loose: true } as ProjectDocument);
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  expect([botonVersiones().disabled, botonVersiones().title]).toEqual([true, T.catalogo.necesitaProyecto]);
  await abrirConTeclado();
  await escribir(T.versiones.versionsView.abrir);
  expect(opciones()).toEqual([]);
});

it('the header of a process is told of its expired released version, from the day after (#1235)', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (const [ahora, aviso] of [['2026-12-31T12:00:00', null], ['2027-01-01T12:00:00', 'Expired: it was valid until 2026-12-31.']] as const) {
      vi.setSystemTime(new Date(ahora));
      await abrirHotel();
      await act(async () => pestanasProceso().find((b) => b.textContent === 'Billing')!.click());
      await asentarReparse();
      await click(T.app.modos.modelar);
      await click(T.app.pestanas.propiedades);
      expect(mocks.vencida).toBe(aviso);
      expect(document.querySelector('dialog[open]')).toBeNull();
      await act(async () => pestanasProceso().find((b) => b.textContent === 'Check-in')!.click());
      await asentarReparse();
      expect(mocks.vencida).toBeNull();
    }
  } finally {
    vi.useRealTimers();
  }
});

it('under the versions window the native menu and the keys leave the canvas alone; another document closes it (#1235)', async () => {
  const otro = { ...proyecto('otro', 'Otro'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(otro);
  const menu = await remontarConMenu();
  await abrirHotel();
  await act(async () => { menu('versiones'); });
  await versionesListas();
  for (const accion of [{ atajo: 'ejecutar' }, { atajo: 'modo:simular' }, { atajo: 'paleta' }, 'arbolProcesos'] as const) {
    await act(async () => { menu(accion); });
  }
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); });
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.modelar);
  expect(mocks.worker).not.toHaveBeenCalled();

  await act(async () => { menu({ openRecent: '/otro' }); });
  await vi.waitFor(() => { expect(ventanaVersiones()).toBeNull(); });
});

it('a version created from the window is saved with the project, and the canvas is not reloaded (#1235)', async () => {
  await abrirHotel();
  const cargas = mocks.abrir.mock.calls.length;
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  await act(async () => { botonVersiones().click(); });
  await versionesListas();
  await pulsarEnVersiones(T.versiones.versionsView.create);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector<HTMLInputElement>('form input')!.value).toBe('Version 3'); });
  await pulsarEnVersiones(T.versiones.createVersion.submit);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector('.versiones-dicho')!.textContent).toContain('Version 3'); });
  await cerrarVersiones();
  expect(container.querySelector('.archivo.sucio')).not.toBeNull();
  expect(mocks.abrir.mock.calls).toHaveLength(cargas);
  await click(T.app.guardar);
  await vi.waitFor(() => { expect(session.saveProject).toHaveBeenCalled(); });
  expect(vi.mocked(session.saveProject).mock.lastCall![0].versions!.map((v) => v.name)).toContain('Version 3');
});

// ---------- a saved version opened from the list (#1236) ----------

const ventanaVersion = () => container.querySelector<HTMLElement>('.versiones-visor')?.closest('dialog') ?? null;
const botonVer = () => ventanaVersiones()!.querySelector<HTMLButtonElement>('[data-version="version-4k9w2m7q1z8c"] button')!;
async function archivosDelHotel(): Promise<void> {
  const hotel = await (await cargarHotel!()).versionsHotel() as unknown as { files: Record<string, string> };
  Object.assign(session, { readVersionFile: async (_project: string, id: string, name: string) => {
    const text = hotel.files[`records/process-version/${id}/${name}`];
    return text === undefined ? null : new TextEncoder().encode(text);
  } });
}
async function verUnoPuntoCero(): Promise<void> {
  await archivosDelHotel();
  // jsdom's click does not focus, as a browser's does.
  await act(async () => { botonVer().focus(); botonVer().click(); });
  await vi.waitFor(() => { expect(ventanaVersion()?.querySelector('[data-mock="version"]')).toBeTruthy(); });
}

it('View opens the version over the list; its export and Close leave the draft as it was, the focus on the row (#1236)', async () => {
  await abrirHotel();
  const cargas = mocks.abrir.mock.calls.length;
  await act(async () => { botonVersiones().click(); });
  await versionesListas();
  expect(botonVer().textContent).toBe(T.versiones.versionsView.view);
  await verUnoPuntoCero();
  expect(ventanaVersion()!.querySelector('h3')!.textContent).toBe('1.0');
  await act(async () => { [...ventanaVersion()!.querySelectorAll('button')].find((b) => b.textContent === T.versiones.visor.bpmn)!.click(); });
  await vi.waitFor(() => { expect(mocks.descargar).toHaveBeenCalledOnce(); });
  expect(mocks.descargar.mock.calls[0]![1]).toMatch(/1\.0\.bpmn$/);
  await act(async () => { ventanaVersion()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(ventanaVersion()).toBeNull();
  expect(ventanaVersiones()!.open).toBe(true);
  expect(document.activeElement).toBe(botonVer());
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  expect(mocks.abrir.mock.calls).toHaveLength(cargas);
});

it('under an open version the native menu and the keys leave the draft alone; another document closes it (#1236)', async () => {
  const otro = { ...proyecto('otro', 'Otro'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(otro);
  const menu = await remontarConMenu();
  await abrirHotel();
  await act(async () => { menu('versiones'); });
  await versionesListas();
  await verUnoPuntoCero();
  for (const accion of [{ atajo: 'ejecutar' }, { atajo: 'modo:simular' }, { atajo: 'paleta' }, { atajo: 'renombrar' }, 'deshacerCatalogo'] as const) {
    await act(async () => { menu(accion); });
  }
  for (const key of ['Delete', 'k', 'v', 'z']) {
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: key !== 'Delete', bubbles: true })); });
  }
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.modelar);
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  expect(mocks.worker).not.toHaveBeenCalled();

  await act(async () => { menu({ openRecent: '/otro' }); });
  await vi.waitFor(() => { expect(ventanaVersion()).toBeNull(); });
  expect(ventanaVersiones()).toBeNull();
  // Nor does it come back with the list of the next project.
  await abrirHotel();
  await act(async () => { menu('versiones'); });
  await versionesListas();
  expect(ventanaVersion()).toBeNull();
});

it('the first version of a project of one process is named in the document of its draft (#1236)', async () => {
  lienzoQueRecuerda();
  mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
  mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  vi.mocked(session.openProject).mockResolvedValueOnce(proyecto('one', 'One process') as unknown as ProjectDocument);
  await click(T.app.abrir);
  await asentarReparse();
  await act(async () => { botonVersiones().click(); });
  await vi.waitFor(() => { expect(ventanaVersiones()?.textContent).toContain(T.versiones.versionsView.create); });
  await pulsarEnVersiones(T.versiones.versionsView.create);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector<HTMLInputElement>('form input')!.value).toBe('Version 1'); });
  await pulsarEnVersiones(T.versiones.createVersion.submit);
  await responderMejora(T.catalogo.mejoraConfirmar);
  await versionesListas();
  await cerrarVersiones();
  mocks.descargar.mockClear();
  await act(async () => ejecutarArchivo(T.app.exportarHtml));
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
  expect(await (mocks.descargar.mock.calls[0]![0] as Blob).text()).toContain('Working draft');
});

it('the document of the draft carries the origin lines, and without versions is the same as before (#1236)', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T12:00:00') });
  try {
    lienzoQueRecuerda();
    mocks.exportarSvg.mockResolvedValue('<svg id="papel"/>');
    mocks.aPng.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const hotel = await (await cargarHotel!()).versionsHotel();
    const documento = async (versions: ProjectDocument['versions']): Promise<string> => {
      await abrirRepositorio({ ...hotel.document, ...(versions === undefined ? {} : { versions }) });
      await asentarReparse();
      mocks.descargar.mockClear();
      await act(async () => ejecutarArchivo(T.app.exportarHtml));
      await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
      return (mocks.descargar.mock.calls[0]![0] as Blob).text();
    };
    const sin = await documento(undefined);
    const con = await documento(hotel.cards);
    const origen = draftOriginLines(hotel.cards, processesOf(hotel.document)[0]!.id, '2027-01-01', getLocale());
    expect(origen).toHaveLength(3); // The working draft, the released 1.0 and its validity.
    const parrafos = con.split('\n').filter((line) => !sin.split('\n').includes(line));
    expect(parrafos.map((p) => new DOMParser().parseFromString(p, 'text/html').body.textContent)).toEqual(origen);
    expect(con.split('\n').filter((line) => !parrafos.includes(line)).join('\n')).toBe(sin);
  } finally {
    vi.useRealTimers();
  }
});

// ---------- comparing versions: from the list, the open version and the draft (#1239) ----------

const ventanaComparar = () => container.querySelector<HTMLElement>('.versiones-compare')?.closest('dialog') ?? null;
const lados = () => [...ventanaComparar()!.querySelectorAll('select')].map((s) => s.value);
const cerrarComparacion = () => act(async () => { ventanaComparar()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
const entradaComparar = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.versiones.compare.abrir)!;
const comparado = () => vi.waitFor(() => {
  expect(ventanaComparar()?.querySelector('.versiones-grupo')).toBeTruthy();
});
const UNO = 'version-4k9w2m7q1z8c';

it('Compare in the list and in the open version puts it against the draft, over that window, and gives the focus back (#1239)', async () => {
  await abrirHotel();
  await act(async () => { botonVersiones().click(); });
  await versionesListas();
  await verUnoPuntoCero();
  await act(async () => { ventanaVersion()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  const cargas = mocks.abrir.mock.calls.length;
  // Not the newest, which is what is offered when none is asked for.
  const enFila = ventanaVersiones()!.querySelector<HTMLButtonElement>(`[data-version="constructor"] button[aria-label="${T.versiones.versionsView.actionOf(T.versiones.versionsView.compare, 'Before the audit')}"]`)!;
  await act(async () => { enFila.focus(); enFila.click(); });
  await comparado();
  expect(lados()).toEqual(['constructor', '']);
  await cerrarComparacion();
  expect(ventanaComparar()).toBeNull();
  expect(document.activeElement).toBe(enFila);

  await verUnoPuntoCero();
  const enVersion = [...ventanaVersion()!.querySelectorAll('button')].find((b) => b.textContent === T.versiones.versionsView.compare)!;
  await act(async () => { enVersion.focus(); enVersion.click(); });
  await comparado();
  expect(lados()).toEqual([UNO, '']);
  await cerrarComparacion();
  expect(document.activeElement).toBe(enVersion);
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  expect(mocks.abrir.mock.calls).toHaveLength(cargas);
});

it('Compare with a version opens from the File menu, ⌘K and the native menu with both sides free; the keys leave the draft alone (#1239)', async () => {
  const otro = { ...proyecto('otro', 'Otro'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(otro);
  const menu = await remontarConMenu();
  await abrirHotel();
  const listo = () => vi.waitFor(() => { expect(ventanaComparar()?.querySelectorAll('option').length).toBeGreaterThan(0); });
  await act(async () => { entradaComparar().focus(); entradaComparar().click(); });
  await listo();
  const [antes, despues] = [...ventanaComparar()!.querySelectorAll('select')];
  expect(despues!.value).toBe('');
  expect(antes!.value).not.toBe('');
  // Either side takes the draft or any version of the process.
  expect([antes!.options.length, despues!.options.length]).toEqual([3, 3]);
  await cerrarComparacion();
  expect(document.activeElement).toBe(container.querySelector('.menu-archivo > summary'));

  await abrirConTeclado();
  await escribir(T.versiones.compare.abrir);
  await teclaPaleta('Enter');
  await listo();
  await cerrarComparacion();

  await act(async () => { menu('compararVersiones'); });
  await listo();
  for (const accion of [{ atajo: 'ejecutar' }, { atajo: 'modo:simular' }, { atajo: 'paleta' }, { atajo: 'renombrar' }, 'deshacerCatalogo'] as const) {
    await act(async () => { menu(accion); });
  }
  for (const key of ['Delete', 'k', 'v', 'z']) {
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: key !== 'Delete', bubbles: true })); });
  }
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
  expect(container.querySelector('.modo.activo')!.textContent).toBe(T.app.modos.modelar);
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  expect(mocks.worker).not.toHaveBeenCalled();

  await act(async () => { menu({ openRecent: '/otro' }); });
  await vi.waitFor(() => { expect(ventanaComparar()).toBeNull(); });
  // Nor does it come back with the next project.
  await abrirHotel();
  expect(ventanaComparar()).toBeNull();
});

// The panel is mocked here: a name still being typed on the canvas is committed by the same call.
it('the draft side of a comparison has the value still being typed (#1239)', async () => {
  await abrirHotel();
  let enLienzo = lienzoQueRecuerda().xml();
  let escribiendo = true;
  mocks.abrir.mockImplementation(async (xml: string) => { enLienzo = xml; return true; });
  mocks.exportXml.mockImplementation(async () => enLienzo);
  mocks.edicionActiva.mockImplementation(() => escribiendo);
  mocks.completarEdicion.mockImplementation(() => {
    escribiendo = false;
    enLienzo = enLienzo.replace('name="', 'name="Half typed ');
    mocks.changed();
  });
  await archivosDelHotel();
  await act(async () => { entradaComparar().click(); });
  await vi.waitFor(() => { expect(ventanaComparar()?.textContent).toContain('Half typed '); });
});

it('a version simulated in the comparison keeps its result while the project is open, and nothing of it is the project\'s (#1241)', async () => {
  const { simulate } = await import('@lila-modeler/engine');
  mocks.worker.mockImplementation(async (ir: never, scenario: never) => ({ result: simulate(ir, scenario, { log: false }) }));
  await abrirHotel();
  await archivosDelHotel();
  const { prepareSimulation } = await vi.importActual<typeof import('./simulationGate')>('./simulationGate');
  mocks.gate.mockImplementation(prepareSimulation as never);
  const enSesion = () => ventanaComparar()!.textContent!.split(T.versiones.results.session).length - 1;
  const abrirComparacion = async (): Promise<void> => {
    await act(async () => { entradaComparar().click(); });
    await comparado();
    await vi.waitFor(() => { expect(ventanaComparar()!.querySelector('[data-simulate]')).toBeTruthy(); });
  };
  await abrirComparacion();
  expect(enSesion()).toBe(0);
  await act(async () => { ventanaComparar()!.querySelector<HTMLButtonElement>('[data-simulate]')!.click(); });
  await vi.waitFor(() => { expect(enSesion()).toBe(1); });
  expect(container.querySelector('.archivo.sucio')).toBeNull();
  await cerrarComparacion();
  await abrirComparacion();
  expect(enSesion()).toBe(1);
  expect(mocks.worker).toHaveBeenCalledOnce();
  await cerrarComparacion();

  await abrirHotel();
  await abrirComparacion();
  expect(enSesion()).toBe(0);
});

// ---------- recovering a saved version from the list and from the open version (#1237) ----------

const RECUPERADA = 'version-4k9w2m7q1z8c';
const ventanaRecuperar = () => container.querySelector<HTMLElement>('.versiones-recuperar')?.closest('dialog') ?? null;
const botonRecuperar = () => ventanaVersiones()!.querySelector<HTMLButtonElement>(`[data-version="${RECUPERADA}"] button[aria-label="${T.versiones.versionsView.actionOf(T.versiones.versionsView.recover, '1.0')}"]`)!;
const pulsarAlRecuperar = (texto: string) => act(async () => {
  [...ventanaRecuperar()!.querySelectorAll('button')].find((b) => b.textContent === texto)!.click();
});
/** The hotel open, with the versions window on it and the frozen files readable; returns the model of 1.0. */
async function versionesParaRecuperar(): Promise<string> {
  await abrirHotel();
  return abrirListaParaRecuperar();
}
async function abrirListaParaRecuperar(): Promise<string> {
  const hotel = await (await cargarHotel!()).versionsHotel() as unknown as { files: Record<string, string> };
  Object.assign(session, { readVersionFile: async (_project: string, id: string, name: string) => {
    const text = hotel.files[`records/process-version/${id}/${name}`];
    return text === undefined ? null : new TextEncoder().encode(text);
  } });
  await act(async () => { botonVersiones().click(); });
  await versionesListas();
  return hotel.files[`records/process-version/${RECUPERADA}/model.bpmn`]!;
}
async function preguntarPor(boton: HTMLButtonElement): Promise<void> {
  // jsdom's click does not focus, as a browser's does.
  await act(async () => { boton.focus(); boton.click(); });
  await vi.waitFor(() => { expect(ventanaRecuperar()?.querySelector('form')).toBeTruthy(); });
}
async function recuperarGuardando(): Promise<void> {
  await pulsarAlRecuperar(T.versiones.recoverVersion.saveAndRecover);
  await recuperado();
}
/** The dialog says what was done: the question is gone. */
const recuperado = () => vi.waitFor(() => { expect(ventanaRecuperar()!.querySelector('form')).toBeNull(); });

it('Recover from the list: Cancel gives the focus back to the row; the first button recovers and leaves the list, with the draft in a version (#1237)', async () => {
  const congelado = await versionesParaRecuperar();
  const cargas = mocks.abrir.mock.calls.length;
  await preguntarPor(botonRecuperar());
  await pulsarAlRecuperar(T.versiones.recoverVersion.cancel);
  expect(ventanaRecuperar()).toBeNull();
  expect(document.activeElement).toBe(botonRecuperar());
  expect(mocks.abrir.mock.calls).toHaveLength(cargas);
  expect(container.querySelector('.archivo.sucio')).toBeNull();

  await preguntarPor(botonRecuperar());
  await recuperarGuardando();
  expect(mocks.abrir.mock.lastCall![0]).toBe(congelado);
  expect(container.querySelector('.archivo.sucio')).not.toBeNull();
  await pulsarAlRecuperar(T.versiones.recoverVersion.close);
  expect(ventanaRecuperar()).toBeNull();
  expect(ventanaVersiones()!.textContent).toContain('Version 3');
  expect(document.activeElement).toBe(botonRecuperar());
});

it('Recover from the open version goes back to it when cancelled, and goes when another project is opened (#1237)', async () => {
  const otro = { ...proyecto('otro', 'Otro'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(otro);
  const menu = await remontarConMenu();
  await versionesParaRecuperar();
  await act(async () => { botonVer().focus(); botonVer().click(); });
  await vi.waitFor(() => { expect(ventanaVersion()?.querySelector('[data-mock="version"]')).toBeTruthy(); });
  const enVersion = () => [...ventanaVersion()!.querySelectorAll('button')].find((b) => b.textContent === T.versiones.versionsView.recover)!;
  await preguntarPor(enVersion());
  await pulsarAlRecuperar(T.versiones.recoverVersion.cancel);
  expect(ventanaRecuperar()).toBeNull();
  expect(document.activeElement).toBe(enVersion());

  await preguntarPor(enVersion());
  await act(async () => { menu({ openRecent: '/otro' }); });
  await vi.waitFor(() => { expect(ventanaRecuperar()).toBeNull(); });
  expect(ventanaVersiones()).toBeNull();
  // Nor does it come back with the list of the next project.
  await abrirHotel();
  await act(async () => { menu('versiones'); });
  await versionesListas();
  expect(ventanaRecuperar()).toBeNull();
});

it('a canvas that cannot open the recovered model says so in the dialog, with no version made and nothing unsaved (#1237)', async () => {
  await versionesParaRecuperar();
  const filas = () => ventanaVersiones()!.querySelectorAll('[data-version]').length;
  const antes = filas();
  await preguntarPor(botonRecuperar());
  mocks.abrir.mockResolvedValueOnce(false);
  await pulsarAlRecuperar(T.versiones.recoverVersion.saveAndRecover);
  await vi.waitFor(() => { expect(ventanaRecuperar()!.querySelector('[role="alert"]')).toBeTruthy(); });
  expect(ventanaRecuperar()!.querySelector('[role="alert"]')!.textContent).toBe(T.app.errorAbrirDiagrama('Check-in'));
  await pulsarAlRecuperar(T.versiones.recoverVersion.cancel);
  expect(filas()).toBe(antes);
  expect(container.querySelector('.archivo.sucio')).toBeNull();
});

it('recovering cancels a simulation that is running (#1237)', async () => {
  mocks.worker.mockReturnValue(new Promise(() => {}));
  await abrirHotel();
  await click(T.app.ejecutar);
  const { signal } = mocks.worker.mock.calls[0]![2] as { signal: AbortSignal };
  await abrirListaParaRecuperar();
  await preguntarPor(botonRecuperar());
  expect(signal.aborted).toBe(false);
  await recuperarGuardando();
  expect(signal.aborted).toBe(true);
});

// The panel is mocked here: a name still being typed on the canvas is committed by the same call.
it('a value still being typed when Recover is pressed is in the version that keeps the draft (#1237)', async () => {
  await abrirHotel();
  let enLienzo = lienzoQueRecuerda().xml();
  let escribiendo = true;
  mocks.abrir.mockImplementation(async (xml: string) => { enLienzo = xml; return true; });
  mocks.exportXml.mockImplementation(async () => enLienzo);
  mocks.edicionActiva.mockImplementation(() => escribiendo);
  mocks.completarEdicion.mockImplementation(() => {
    escribiendo = false;
    enLienzo = enLienzo.replace('name="', 'name="Half typed ');
    mocks.changed();
  });
  await abrirListaParaRecuperar();
  await preguntarPor(botonRecuperar());
  await recuperarGuardando();
  await pulsarAlRecuperar(T.versiones.recoverVersion.close);
  await cerrarVersiones();
  await click(T.app.guardar);
  await vi.waitFor(() => { expect(session.saveProject).toHaveBeenCalled(); });
  const guardado = vi.mocked(session.saveProject).mock.lastCall![0];
  const nueva = guardado.versions!.find((v) => v.name === 'Version 3')!;
  expect(JSON.stringify(guardado.versionContents![nueva.id])).toContain('Half typed ');
  expect(guardado.model.xml).not.toContain('Half typed ');
});

it('«Undo last catalog change» does not bring back a draft that a recovery replaced (#1237)', async () => {
  lienzoConReferencias();
  await abrirRepositorio({ ...tresProcesos(), catalog: [RECEPCIONISTA, AGENTE] });
  await asentarReparse();
  // A version of the draft as it is, with the reference the change will rewrite.
  await act(async () => { botonVersiones().click(); });
  await vi.waitFor(() => { expect(ventanaVersiones()?.textContent).toContain(T.versiones.versionsView.create); });
  await pulsarEnVersiones(T.versiones.versionsView.create);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector<HTMLInputElement>('form input')!.value).toBe('Version 1'); });
  await pulsarEnVersiones(T.versiones.createVersion.submit);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector('[data-version]')).toBeTruthy(); });
  await cerrarVersiones();
  await abrirCatalogo();
  await borrarEnCatalogo('Receptionist');
  const selector = campoCatalogo(T.catalogo.panel.reemplazarPor);
  teclear(selector, 'front');
  await act(async () => { selector.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.panel.reemplazarYBorrar));
  await vi.waitFor(() => { expect(filasCatalogo()).toEqual([['Front desk agent', T.catalogo.panel.usos(3)]]); });
  await escapeEnCatalogo();
  expect(botonDeshacerCatalogo().disabled).toBe(false);

  await act(async () => { botonVersiones().click(); });
  await versionesListas();
  await preguntarPor(ventanaVersiones()!.querySelector<HTMLButtonElement>(`[data-version] button[aria-label="${T.versiones.versionsView.actionOf(T.versiones.versionsView.recover, 'Version 1')}"]`)!);
  await pulsarAlRecuperar(T.versiones.recoverVersion.discard);
  await recuperado();
  expect(botonDeshacerCatalogo().disabled).toBe(true);
});

// ---------- deleting versions, and processes and objects that have them (#1238) ----------

const ventanaBorrar = () => [...container.querySelectorAll('dialog')].find((d) => d.querySelector('.versiones-borrar') !== null) ?? null;
const filaVersion = (id: string) => ventanaVersiones()!.querySelector<HTMLElement>(`[data-version="${id}"]`);
const filasVersiones = () => [...ventanaVersiones()!.querySelectorAll<HTMLElement>('[data-version]')].map((f) => f.dataset.version);
const boton = (dentro: Element, texto: string) => [...dentro.querySelectorAll('button')].find((b) => b.textContent === texto);
const dialogoProceso = () => container.querySelector<HTMLDialogElement>('dialog.dialogo-proceso');
const casillaVersiones = () => dialogoProceso()!.querySelector<HTMLInputElement>('input[type="checkbox"]');
const enviarDialogo = () => act(async () => { dialogoProceso()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
/** The versions window of the canvas process, open on the hotel. */
async function listaDelHotel(): Promise<void> {
  await abrirHotel();
  await abrirListaParaRecuperar();
}
async function pedirBorrarVersion(desde: Element): Promise<void> {
  const b = boton(desde, T.versiones.versionsView.remove)!;
  await act(async () => { b.focus(); b.click(); });
  await vi.waitFor(() => { expect(ventanaBorrar()?.querySelector('.versiones-borrar h3')).toBeTruthy(); });
}
async function confirmarBorrarVersion(): Promise<void> {
  await act(async () => { boton(ventanaBorrar()!, T.versiones.deleteVersion.remove)!.click(); });
  await vi.waitFor(() => { expect(ventanaBorrar()).toBeNull(); });
}
async function irABilling(): Promise<void> {
  await act(async () => pestanasProceso().find((b) => b.textContent === 'Billing')!.click());
  await asentarReparse();
}
async function pedirBorrarProceso(nombre: string): Promise<void> {
  await act(async () => porEtiqueta(T.procesos.borrarProceso(nombre)).click());
}

it('a version deleted from the list leaves the file with the next save, the focus on the next row and the draft as it was (#1238)', async () => {
  await listaDelHotel();
  const cargas = mocks.abrir.mock.calls.length;
  // A version made now has its texts in memory until the save: they go too.
  await pulsarEnVersiones(T.versiones.versionsView.create);
  await vi.waitFor(() => { expect(ventanaVersiones()!.querySelector<HTMLInputElement>('form input')!.value).toBe('Version 3'); });
  await pulsarEnVersiones(T.versiones.createVersion.submit);
  await vi.waitFor(() => { expect(filasVersiones()).toHaveLength(4); });
  const nueva = filasVersiones().find((id) => ventanaVersiones()!.querySelector(`[data-version="${id}"]`)!.textContent!.includes('Version 3'))!;
  await pedirBorrarVersion(filaVersion(nueva)!);
  expect(ventanaBorrar()!.textContent).toContain('This cannot be undone.');
  await confirmarBorrarVersion();
  const antes = filasVersiones();
  await pedirBorrarVersion(filaVersion('constructor')!);
  await confirmarBorrarVersion();
  expect(filasVersiones()).toEqual(antes.filter((id) => id !== 'constructor'));
  expect(document.activeElement).toBe(filaVersion(antes[antes.indexOf('constructor') + 1] ?? antes[antes.indexOf('constructor') - 1]!));
  // Released: not offered, and said why.
  expect(boton(filaVersion(RECUPERADA)!, T.versiones.versionsView.remove)).toBeUndefined();
  expect(filaVersion(RECUPERADA)!.textContent).toContain('archive it first');
  await cerrarVersiones();
  expect(container.querySelector('.archivo.sucio')).not.toBeNull();
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  expect(mocks.abrir.mock.calls).toHaveLength(cargas);
  const guardado = await guardarYLeer();
  expect(guardado.versions!.map((v) => v.id)).not.toContain('constructor');
  expect(guardado.versions!.map((v) => v.id)).not.toContain(nueva);
  expect(guardado).not.toHaveProperty('versionContents');
  expect(revisionesDe(guardado)).toEqual([2, 1, 1, 1]);
});

it('a version deleted from the open version closes it too, with the focus on the next row (#1238)', async () => {
  await listaDelHotel();
  await act(async () => { boton(filaVersion('constructor')!, T.versiones.versionsView.view)!.click(); });
  await vi.waitFor(() => { expect(boton(ventanaVersion()!, T.versiones.versionsView.remove)).toBeTruthy(); });
  await pedirBorrarVersion(ventanaVersion()!);
  await confirmarBorrarVersion();
  expect(ventanaVersion()).toBeNull();
  expect(filasVersiones()).toEqual([RECUPERADA, expect.any(String)]);
  expect(document.activeElement).toBe(filaVersion(filasVersiones()[1]!));
});

it('the question about deleting a version goes when another project is opened, and does not come back (#1238)', async () => {
  const otro = { ...proyecto('otro', 'Otro'), scenarios: {} };
  (session as unknown as { openRecent: unknown }).openRecent = vi.fn().mockResolvedValue(otro);
  const menu = await remontarConMenu();
  await listaDelHotel();
  await pedirBorrarVersion(filaVersion('constructor')!);
  await act(async () => { menu({ openRecent: '/otro' }); });
  await vi.waitFor(() => { expect(ventanaBorrar()).toBeNull(); });
  await abrirHotel();
  await act(async () => { menu('versiones'); });
  await versionesListas();
  expect(ventanaBorrar()).toBeNull();
});

it.each([false, true])('deleting a process says it has 1 version and, with the box %s, keeps or deletes it (#1238)', async (marcada) => {
  await abrirHotel();
  await irABilling();
  await pedirBorrarProceso('Billing');
  expect(dialogoProceso()!.textContent).toContain('This process has 1 version.');
  expect(casillaVersiones()!.checked).toBe(false);
  expect(document.activeElement).toBe(dialogoProceso()!.querySelector('button[type="submit"]'));
  // Ticked and cancelled: unticked the next time.
  await act(async () => casillaVersiones()!.click());
  await act(async () => { boton(dialogoProceso()!, T.app.cancelar)!.click(); });
  await pedirBorrarProceso('Billing');
  expect(casillaVersiones()!.checked).toBe(false);
  if (marcada) await act(async () => casillaVersiones()!.click());
  await enviarDialogo();
  await asentarReparse();
  expect(pestanasProceso().map((b) => b.textContent)).not.toContain('Billing');
  expect(botonDeshacerCatalogo().disabled).toBe(true);
  const guardado = await guardarYLeer();
  expect(guardado.versions!.map((v) => v.name).sort()).toEqual(marcada ? ['1.0', '2025', 'Before the audit'] : ['1.0', '2025', 'Before the audit', 'Billing 2026']);
  expect(guardado.versions!.filter((v) => v.state === 'released')).toHaveLength(marcada ? 1 : 2);
});

it('a map that refuses the delete of a process leaves it with every version (#1238)', async () => {
  await abrirHotel();
  await irABilling();
  await pedirBorrarProceso('Billing');
  await act(async () => casillaVersiones()!.click());
  mocks.negativa = 'a map says no';
  try { await enviarDialogo(); } finally { mocks.negativa = null; }
  expect(container.textContent).toContain(T.mapas.errorCambio('a map says no'));
  expect(pestanasProceso().map((b) => b.textContent)).toContain('Billing');
  expect((await guardarYLeer()).versions).toHaveLength(4);
});

const conObjetos = async (extra: (doc: ProjectDocument) => ProjectDocument = (doc) => doc): Promise<void> => {
  lienzoQueRecuerda();
  const hotel = await (await cargarHotel!()).versionsHotel() as unknown as { document: ProjectDocument; cards: NonNullable<ProjectDocument['versions']>; files: Record<string, string> };
  Object.assign(session, { readVersionFile: async (_project: string, id: string, name: string) => {
    const text = hotel.files[`records/process-version/${id}/${name}`];
    return text === undefined ? null : new TextEncoder().encode(text);
  } });
  await abrirRepositorio(extra({ ...hotel.document, versions: hotel.cards,
    catalog: [...hotel.document.catalog!, { type: 'system', id: 'constructor', name: 'Old switchboard', revision: 1 }] }));
  await asentarReparse();
  await abrirCatalogo();
};
const grupoBorrar = () => panelCatalogo()!.querySelector<HTMLElement>('[role="group"][aria-label]');

it('deleting an object only a version uses says in how many and goes on; its undo leaves the versions alone (#1238)', async () => {
  await conObjetos();
  await borrarEnCatalogo('Property system');
  await vi.waitFor(() => { expect(panelCatalogo()!.textContent).toContain('"Property system" appears in 1 version'); });
  await pulsarEnCatalogo(boton(grupoBorrar()!, T.catalogo.panel.borrarDe('Property system'))!);
  await vi.waitFor(() => { expect(filasCatalogo().map(([n]) => n)).not.toContain('Property system'); });
  // No version uses this one, and its id is `constructor`: deleted at once, as before.
  await borrarEnCatalogo('Old switchboard');
  await vi.waitFor(() => { expect(filasCatalogo().map(([n]) => n)).not.toContain('Old switchboard'); });
  await act(async () => { boton(panelCatalogo()!, T.catalogo.deshacer)!.click(); });
  await vi.waitFor(() => { expect(filasCatalogo().map(([n]) => n)).toContain('Old switchboard'); });
  await escapeEnCatalogo();
  expect((await guardarYLeer()).versions).toHaveLength(4);
});

it('an object shown on a map and used by a version: the refusal says both (#1238)', async () => {
  const map = { formatVersion: 1, id: 'map-s1ngle000001', name: 'Systems', kind: 'applications', revision: 1, links: [], nodes: [{ id: 'node-a', kind: 'object' as const, x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object: 'system-h0pms00000a1' } }] };
  await conObjetos((doc) => ({ ...doc, maps: [map as unknown as NonNullable<ProjectDocument['maps']>[number]] }));
  await borrarEnCatalogo('Property system');
  await vi.waitFor(() => { expect(rechazoCatalogo()).not.toBeNull(); });
  const texto = panelCatalogo()!.textContent!;
  expect(texto).toContain('"Property system" appears in 1 version');
  expect(texto).toContain('Systems');
  expect(rechazoCatalogo()!.querySelectorAll('li')).toHaveLength(1);
});


it('a project whose only version cannot be read still says so before an object is deleted (#1238)', async () => {
  await conObjetos((doc) => {
    const { versions: _none, ...rest } = doc;
    return { ...rest, problems: [{ file: 'records/process-version/version-br0ken000001.json', message: 'broken' }] };
  });
  await borrarEnCatalogo('Property system');
  await vi.waitFor(() => { expect(panelCatalogo()!.textContent).toContain(T.versiones.deleteObject.unreadable(1)); });
  expect(filasCatalogo().map(([n]) => n)).toContain('Property system');
});

describe('the relations of a map (#1167)', () => {
  const lienzoDeMapa = () => mocks.mapaCanvas as unknown as { mapa: { revision: number }; relaciones?: import('./mapa/useIndiceDeUsos').RelacionesDelMapa; catalogo: import('./SelectorCatalogo').CatalogoPanel };
  async function abrirAplicaciones(lectura?: Promise<string>): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(mapKindsHotel());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await asentarReparse();
    if (lectura !== undefined) mocks.exportXml.mockImplementation(() => lectura);
    await click(T.mapas.boton);
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent!.startsWith('Applications'))!.click());
    await asentarReparse();
  }
  const frases = (): string[] => [...container.querySelectorAll('.mapa-indice-relacion')].map((li) => li.textContent!);

  it('canvas and text list get them without the catalog panel, and a catalog edit updates them without touching the map', async () => {
    await abrirAplicaciones();
    await vi.waitFor(() => expect(lienzoDeMapa().relaciones?.estado).toBe('listas'));
    await vi.waitFor(() => expect(frases()).toHaveLength(2));
    const revision = lienzoDeMapa().mapa.revision;
    await act(async () => { await lienzoDeMapa().catalogo.crear('system', 'Booking portal'); });
    expect(frases()).toHaveLength(2);
    expect(lienzoDeMapa().mapa.revision).toBe(revision);
  });

  it('an export started while the processes are read waits, and has the lines', async () => {
    const lectura = deferred<string>();
    const xml = mapKindsHotel().model.xml;
    await abrirAplicaciones(lectura.promise);
    expect(lienzoDeMapa().relaciones).toEqual({ estado: 'leyendo' });
    await act(async () => ejecutarArchivo(T.app.exportarSvg));
    expect(mocks.descargar).not.toHaveBeenCalled();
    await act(async () => { lectura.resolve(xml); });
    await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledOnce());
    expect(await (mocks.descargar.mock.calls[0]![0] as Blob).text()).toContain('data-map-relation="depends-on"');
  });
});

describe('the panel of an object box (#1168)', () => {
  async function abrirPanel(): Promise<void> {
    lienzoQueRecuerda();
    vi.mocked(session.openProject).mockResolvedValueOnce(mapKindsHotel());
    await click(T.app.abrir);
    if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
    await asentarReparse();
    await click(T.mapas.boton);
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent!.startsWith('Applications'))!.click());
    await asentarReparse();
    const seleccionar = (mocks.mapaCanvas as unknown as { onSeleccion(ids: string[]): void }).onSeleccion;
    await act(async () => seleccionar(['node-pms000000001']));
  }
  const panel = (): HTMLElement => container.querySelector<HTMLElement>('.panel-mapa')!;
  const catalogo = () => (mocks.mapaCanvas as unknown as { catalogo: import('./SelectorCatalogo').CatalogoPanel }).catalogo;
  const dependencias = () => catalogo().objetos.find((o) => o.name === 'Property system')!;

  it('lists the processes and edits what the system depends on as a catalog change with its undo', async () => {
    await abrirPanel();
    await vi.waitFor(() => expect(panel().textContent).toContain('Check-in'));
    expect(panel().textContent).toContain('Payment gateway');
    const revision = dependencias().revision;
    await act(async () => panel().querySelector<HTMLButtonElement>(`button[aria-label="${T.catalogo.panel.listaQuitar(T.catalogo.panel.campos.dependsOnRefs, 1)}"]`)!.click());
    expect(dependencias().revision).toBe(revision + 1);
    expect(dependencias()['dependsOnRefs']).toBeUndefined();
    await act(async () => botonDeshacerCatalogo().click());
    expect(dependencias()['dependsOnRefs']).toHaveLength(1);
  });

  it('asks the canvas for a box, and says in the status bar what was typed and lost until it is listed or closed', async () => {
    await abrirPanel();
    const lienzo = mocks.mapaCanvas!;
    const mapa = lienzo.mapa as unknown as { nodes: { id?: string }[] };
    await act(async () => lienzo.onCambio({ ...mapa, nodes: mapa.nodes.filter((n) => n.id !== 'node-ch3ck1n00001') } as never));
    const ponerEnMapa = (): HTMLButtonElement | null => panel().querySelector(`button[aria-label="${T.panelObjeto.ponerEnMapaDe('Check-in')}"]`);
    await vi.waitFor(() => expect(ponerEnMapa()).not.toBeNull());
    await act(async () => ponerEnMapa()!.click());
    expect(mocks.ponerEnMapa).toHaveBeenCalledWith({ process: 'process-h1chk1n0a2b3' });

    const DEPENDE = T.catalogo.panel.campos.dependsOnRefs;
    const boton = (nombre: string): Promise<void> => act(async () => panel().querySelector<HTMLButtonElement>(`button[aria-label="${nombre}"]`)!.click());
    const anadirYTeclear = async (texto: string, fila = 1): Promise<HTMLInputElement> => {
      await boton(T.catalogo.panel.listaAnadirA(DEPENDE));
      const campo = panel().querySelector<HTMLInputElement>(`[aria-label="${DEPENDE} ${fila}"]`)!;
      await act(async () => { campo.focus(); teclear(campo, texto); });
      return campo;
    };
    const perdido = (fila = 1): HTMLElement | undefined => [...container.querySelectorAll<HTMLElement>('.aviso')]
      .find((a) => a.textContent!.includes(T.tabla.descartada(`${DEPENDE} ${fila}`, 'Property system')));
    const intro = (campo: HTMLInputElement): Promise<void> => act(async () => { campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await boton(T.catalogo.panel.listaQuitar(DEPENDE, 1));
    await intro(await anadirYTeclear('Payment gateway'));

    // «Undo» from the native menu moves no focus: the row goes under the typed text.
    await anadirYTeclear('Zzz', 2);
    await act(async () => botonDeshacerCatalogo().click());
    expect(perdido(2)).toBeDefined();
    await act(async () => perdido(2)!.querySelector('button')!.click());
    expect(perdido(2)).toBeUndefined();
    expect(mocks.enfocarMapa).toHaveBeenCalled();

    const campo = await anadirYTeclear('payment gateway');
    await act(async () => campo.blur());
    expect(perdido()).toBeDefined();
    await intro(await anadirYTeclear('Payment gateway'));
    expect(dependencias()['dependsOnRefs']).toHaveLength(1);
    expect(perdido()).toBeUndefined();
  });
});

it('a file added as evidence is one change that the save writes and the catalog undo takes back; a cancel and another project leave nothing (#1306)', async () => {
  const sha256 = 'a'.repeat(64);
  const ref = { file: `attachments/${sha256}.png`, name: 'desk.png', mediaType: 'image/png', size: 4, sha256 };
  let answer!: (given: typeof ref | null) => void;
  const stage = vi.fn(() => new Promise<typeof ref | null>((resolve) => { answer = resolve; }));
  Object.assign(session, { stage });
  await montar();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  const finding = QUALITY_RECORDS.find((r) => r.type === 'quality-finding')!.name;
  const app = () => vi.mocked(useQualityHost).mock.calls.at(-1)![0];
  const documents = () => (app().document().catalog ?? []).filter((o) => o.type === 'document').map((o) => o.name);
  const before = documents();
  const press = (text: string) => act(async () => { [...ventanaCalidad()!.querySelectorAll('button')].find((b) => b.textContent === text)!.click(); });
  const open = async () => { await abrirVistaCalidad(); await hayEspera(() => { expect(ventanaCalidad()!.textContent).toContain(finding); }); await press(finding); await hayEspera(() => { expect(ventanaCalidad()!.textContent).toContain(T.calidad.evidencias.agregarArchivo); }); };

  await open();
  await press(T.calidad.evidencias.agregarArchivo);
  await act(async () => { answer(null); });
  await press(T.calidad.formulario.guardar);
  expect(documents()).toEqual(before);
  expect(container.textContent).not.toContain(T.app.sinGuardar);

  await open();
  await press(T.calidad.evidencias.agregarArchivo);
  await act(async () => { answer(ref); });
  await hayEspera(() => { expect(ventanaCalidad()!.textContent).toContain('desk.png'); });
  await press(T.calidad.formulario.guardar);
  await hayEspera(() => { expect(documents()).toContain('desk'); });
  expect(container.textContent).toContain(T.app.sinGuardar);
  await cerrarCalidad();
  await act(async () => { botonDeshacerCatalogo().click(); });
  expect(documents()).toEqual(before);
  expect(app().document().qualityRecords).toEqual(QUALITY_RECORDS);

  // Another project is opened while the dialog is up: nothing lands in it.
  await open();
  await press(T.calidad.evidencias.agregarArchivo);
  await abrirConCambios(proyecto('p1306', 'Otro') as ProjectDocument);
  await act(async () => { answer(ref); });
  await act(async () => {});
  expect(app().document().catalog ?? []).toEqual([]);
  expect(app().document().qualityRecords ?? []).toEqual([]);
});

// ---------- quality records on the cards (RM-10, #1307) ----------

const seccionCalidad = () => ficha()?.querySelector<HTMLElement>('[data-seccion="quality"]') ?? null;
/** The record windows on screen, the list apart: it has its switch. */
const ventanasDeRegistro = () => [...container.querySelectorAll<HTMLDialogElement>('dialog.versiones-ventana')].filter((d) => d.querySelector('input[role="switch"]') === null);
const PROCESO_CON_REGISTROS = 'check-in';

async function fichaConRegistros(): Promise<void> {
  await abrirFichaDe(PROCESO_CON_REGISTROS);
  await hayEspera(() => { expect(seccionCalidad()).not.toBeNull(); });
}
async function abrirRegistro(id: string): Promise<HTMLInputElement> {
  await act(async () => { seccionCalidad()!.querySelector<HTMLButtonElement>(`[data-record="${id}"]`)!.click(); });
  await hayEspera(() => { expect(ventanasDeRegistro().at(-1)?.querySelector('input[type="text"], input:not([type])')).toBeTruthy(); });
  return ventanasDeRegistro().at(-1)!.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
}
const botonEn = (raiz: Element, texto: string) => [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto)!;

it('the process card lists its quality records; a write in the window of a row is unsaved and can be undone (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await fichaConRegistros();
  const nombre = await abrirRegistro('quality-finding/constructor');
  teclear(nombre, 'Renamed from the card');
  await act(async () => { botonEn(ventanasDeRegistro()[0]!, T.calidad.formulario.guardar).click(); });
  await hayEspera(() => { expect(container.textContent).toContain(T.app.sinGuardar); });
  // Saved, the window goes and the card is back.
  await hayEspera(() => { expect(ventanasDeRegistro()).toEqual([]); });
  expect(ficha()!.open).toBe(true);
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords!.map((r) => r.name)).toContain('Renamed from the card');
});

it('«Open in the list» closes the card and shows the list filtered by its process (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  const listados = seccionCalidad()!.querySelectorAll('[data-record]').length;
  await act(async () => { botonEn(seccionCalidad()!, T.calidad.seccion.verLista).click(); });
  expect(ficha()).toBeNull();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
  expect(ventanaCalidad()!.querySelectorAll('tr[data-record]').length).toBeLessThanOrEqual(listados);
  expect([...ventanaCalidad()!.querySelectorAll('button.calidad-ficha')].map((b) => b.textContent).join()).toContain('Check-in');
});

it('a control opened from a record window that is over its card comes on top of it (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirVistaCalidad();
  await hayEspera(() => { expect(ventanaCalidad()!.querySelector('table')).not.toBeNull(); });
  const enlace = [...ventanaCalidad()!.querySelectorAll<HTMLButtonElement>('button.calidad-enlace')].find((b) => b.textContent!.startsWith('Control: '))!;
  const control = enlace.textContent!.slice('Control: '.length);
  await act(async () => { enlace.click(); });
  const tarjeta = () => [...container.querySelectorAll<HTMLDialogElement>('dialog:not(.versiones-ventana)')].find((d) => d.textContent!.includes(control))!;
  await hayEspera(() => { expect(tarjeta()?.querySelector('[data-seccion="quality"] [data-record]')).toBeTruthy(); });
  await act(async () => { tarjeta().querySelector<HTMLButtonElement>('[data-record^="quality-action/"]')!.click(); });
  await hayEspera(() => { expect(ventanasDeRegistro()).toHaveLength(1); });
  expect(tarjeta().open).toBe(false);
  await hayEspera(() => { expect(ventanasDeRegistro()[0]!.querySelector(`button[aria-label="${T.calidad.formulario.abrirDe(control)}"]`)).not.toBeNull(); });
  await act(async () => { ventanasDeRegistro()[0]!.querySelector<HTMLButtonElement>(`button[aria-label="${T.calidad.formulario.abrirDe(control)}"]`)!.click(); });
  await hayEspera(() => { expect(tarjeta().open).toBe(true); });
  expect(ventanasDeRegistro()).toHaveLength(1);
  const abiertos = () => [...container.querySelectorAll<HTMLDialogElement>('dialog')].filter((d) => d.open);
  // The card over the window, then the window over the card again, then the card over the list.
  expect(abiertos()).toEqual([tarjeta()]);
  const escape = (d: HTMLDialogElement) => act(async () => { d.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await escape(tarjeta());
  expect(abiertos()).toEqual([ventanasDeRegistro()[0]]);
  await escape(ventanasDeRegistro()[0]!);
  await hayEspera(() => { expect(abiertos()).toEqual([tarjeta()]); });
  await escape(tarjeta());
  await hayEspera(() => { expect(abiertos()).toEqual([ventanaCalidad()]); });
});

it('a copy of the project opened with a record window open and typed in drops the window and is not written (#1307)', async () => {
  const menu = await remontarConMenu();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await fichaConRegistros();
  teclear(await abrirRegistro('quality-finding/constructor'), 'Typed, never saved');
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await act(async () => { menu('abrir'); });
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  await asentarReparse();
  await hayEspera(() => { expect(ventanasDeRegistro()).toEqual([]); });
  expect(ficha()).toBeNull();
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords).toEqual(QUALITY_RECORDS);
});

it('with quality records off a card has no section for them (#1307)', async () => {
  const apagado = hotelArchive({ ...QUALITY_FILES, 'records/quality.json': '{"formatVersion":1,"enabled":false}\n' });
  await abrirConCambios(readLila(apagado));
  await asentarReparse();
  await abrirFichaDe(PROCESO_CON_REGISTROS);
  await asentarReparse();
  expect(seccionCalidad()).toBeNull();
});

it('what leaves a record window from the card over it asks about the typed text first (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  const nombre = await abrirRegistro('quality-finding/quality-finding-b7x1n5t9c3ld');
  teclear(nombre, 'Typed over');
  const ventana = () => ventanasDeRegistro()[0]!;
  const tarjeta = () => container.querySelector<HTMLDialogElement>('dialog.ficha-de-objeto')!;
  const abrirControl = async (): Promise<void> => {
    await hayEspera(() => { expect(ventana().querySelector('button[aria-label*="reconciliation"]')).not.toBeNull(); });
    await act(async () => { botonEn(ventana().querySelector('button[aria-label*="reconciliation"]')!.parentElement!, T.calidad.formulario.abrir).click(); });
    await hayEspera(() => { expect(tarjeta()?.querySelector('[data-seccion="quality"]')).toBeTruthy(); });
  };
  const aLaLista = () => act(async () => { botonEn(tarjeta().querySelector('[data-seccion="quality"]')!, T.calidad.seccion.verLista).click(); });
  await abrirControl();
  // The card opened without a question; leaving from it does ask, and the window is back to be answered.
  expect(ventana().querySelector('.calidad-confirmar')).toBeNull();
  await aLaLista();
  expect(ventana().open).toBe(true);
  expect(container.querySelector('input[role="switch"]')).toBeNull();
  await act(async () => { botonEn(ventana(), T.calidad.formulario.seguir).click(); });
  expect(nombre.value).toBe('Typed over');
  await abrirControl();
  await aLaLista();
  await act(async () => { botonEn(ventana(), T.calidad.formulario.descartar).click(); });
  await hayEspera(() => { expect(container.querySelector('input[role="switch"]')).not.toBeNull(); });
  expect(ventanasDeRegistro()).toEqual([]);
});

it('typed text in a record window is the project\'s: opening another one asks, and so does a reload (#1307)', async () => {
  const menu = await remontarConMenu();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await fichaConRegistros();
  teclear(await abrirRegistro('quality-finding/constructor'), 'Typed only');
  expect(container.textContent).toContain(T.app.sinGuardar);
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await act(async () => { menu('abrir'); });
  expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')!.open).toBe(true);
});

it('saving from a record window of a card is said in its section (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  const escrito = () => seccionCalidad()!.querySelector('[role="status"]')!.textContent;
  expect(escrito()).toBe('');
  teclear(await abrirRegistro('quality-finding/constructor'), 'Said on the card');
  await act(async () => { botonEn(ventanasDeRegistro()[0]!, T.calidad.formulario.guardar).click(); });
  await hayEspera(() => { expect(escrito()).toBe(T.calidad.formulario.guardado('Said on the card')); });
});

it('closing the list a card opened leaves the focus on the canvas, not on the page (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  await act(async () => { botonEn(seccionCalidad()!, T.calidad.seccion.verLista).click(); });
  mocks.enfocar.mockClear();
  (document.activeElement as HTMLElement | null)?.blur();
  await cerrarCalidad();
  expect(mocks.enfocar).toHaveBeenCalled();
});

it('a row of a report opened from the card over a record window brings that window back (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  const nombre = await abrirRegistro('quality-finding/quality-finding-b7x1n5t9c3ld');
  teclear(nombre, 'Typed over');
  const ventana = (i: number) => ventanasDeRegistro()[i]!;
  const abrirControl = async (i: number): Promise<void> => {
    await hayEspera(() => { expect(ventana(i).querySelector('button[aria-label*="reconciliation"]')).not.toBeNull(); });
    await act(async () => { ventana(i).querySelector<HTMLButtonElement>('button[aria-label*="reconciliation"]')!.click(); });
    await hayEspera(() => { expect(fichaObjeto()?.open).toBe(true); });
  };
  const fila = async (): Promise<void> => { await paso(IMPACTO); await paso('Overbooking'); await fichaObjetoLista('Overbooking'); };
  await abrirControl(0);
  await fila();
  await paso('Esc');
  expect([abiertos(), ventana(0).open, nombre.value]).toEqual([1, true, 'Typed over']);
  // Two windows: the one on top comes back first, then the one under it.
  await abrirControl(0);
  await hayEspera(() => { expect(fichaObjeto()!.querySelector('[data-seccion="quality"] [data-record^="quality-action/"]')).not.toBeNull(); });
  await act(async () => { fichaObjeto()!.querySelector<HTMLButtonElement>('[data-record^="quality-action/"]')!.click(); });
  await hayEspera(() => { expect(ventanasDeRegistro()).toHaveLength(2); });
  await abrirControl(1);
  await fila();
  await paso('Esc');
  expect([abiertos(), ventana(1).open]).toEqual([1, true]);
  await act(async () => { ventana(1).dispatchEvent(new Event('cancel', { cancelable: true })); });
  await hayEspera(() => { expect(ventanasDeRegistro()).toHaveLength(1); });
  await hayEspera(() => { expect([abiertos(), ventana(0).open, nombre.value]).toEqual([1, true, 'Typed over']); });
});

it('a key held on the button that closed a record window does not press the row that gets the focus back (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  teclear(await abrirRegistro('quality-finding/constructor'), 'Held');
  await act(async () => { botonEn(ventanasDeRegistro()[0]!, T.calidad.formulario.guardar).click(); });
  const dicho = () => seccionCalidad()!.querySelector('[role="status"]')!.textContent;
  await hayEspera(() => { expect(dicho()).toBe(T.calidad.formulario.guardado('Held')); });
  const fila = seccionCalidad()!.querySelector<HTMLButtonElement>('[data-record="quality-finding/constructor"]')!;
  // A browser turns a repeat that is not prevented into a click of the button with the focus.
  for (const key of ['Enter', ' ']) {
    expect(fila.dispatchEvent(new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true }))).toBe(false);
  }
  expect(fila.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(true);
});

it('what a record window of a card wrote is no longer said once it is undone (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  const dicho = () => seccionCalidad()!.querySelector('[role="status"]')!.textContent;
  teclear(await abrirRegistro('quality-finding/constructor'), 'Undone soon');
  await act(async () => { botonEn(ventanasDeRegistro()[0]!, T.calidad.formulario.guardar).click(); });
  await hayEspera(() => { expect(dicho()).toBe(T.calidad.formulario.guardado('Undone soon')); });
  // Still said when the section has read the write.
  await hayEspera(() => { expect(seccionCalidad()!.textContent).toContain('Undone soon' + T.calidad.lista.tipos['quality-finding']); });
  expect(dicho()).toBe(T.calidad.formulario.guardado('Undone soon'));
  await act(async () => { botonDeshacerCatalogo().click(); });
  await hayEspera(() => { expect(dicho()).toBe(''); });
});

it('a record window closed after its card left leaves the focus on the canvas (#1307)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await fichaConRegistros();
  teclear(await abrirRegistro('quality-finding/quality-finding-b7x1n5t9c3ld'), 'Typed, then dropped');
  const ventana = () => ventanasDeRegistro()[0]!;
  await hayEspera(() => { expect(ventana().querySelector('button[aria-label*="reconciliation"]')).not.toBeNull(); });
  await act(async () => { botonEn(ventana().querySelector('button[aria-label*="reconciliation"]')!.parentElement!, T.calidad.formulario.abrir).click(); });
  const tarjeta = () => container.querySelector<HTMLDialogElement>('dialog.ficha-de-objeto')!;
  await hayEspera(() => { expect(tarjeta()?.querySelector('[data-seccion="quality"]')).toBeTruthy(); });
  await act(async () => { botonEn(tarjeta().querySelector('[data-seccion="quality"]')!, T.calidad.seccion.verLista).click(); });
  await act(async () => { botonEn(ventana(), T.calidad.formulario.seguir).click(); });
  mocks.enfocar.mockClear();
  await act(async () => { botonEn(ventana(), T.versiones.ventana.cerrar).click(); });
  await act(async () => { botonEn(ventana(), T.calidad.formulario.descartar).click(); });
  await hayEspera(() => { expect(ventanasDeRegistro()).toEqual([]); });
  expect(mocks.enfocar).toHaveBeenCalled();
});

it.each(['Delete', 'Close finding'])('an outside change is said at the %s question of a record window, which needs a second press (#1307)', async (pregunta) => {
  const reload = vi.fn();
  let avisar: () => void = () => {};
  session = { ...session, onExternalChange: (cb: () => void) => { avisar = cb; return () => {}; }, reload } as unknown as ProjectSessionStore;
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App store={session} />));
  lienzoQueRecuerda();
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await click(T.app.guardar);
  await fichaConRegistros();
  await abrirRegistro('quality-finding/constructor');
  const ventana = () => ventanasDeRegistro()[0]!;
  const C = T.calidad.cambios;
  const abrir = () => ventana().querySelector<HTMLButtonElement>(pregunta === 'Delete' ? '.calidad-borrar button, button[data-to]' : 'button[data-to]')!;
  await act(async () => { (pregunta === 'Delete' ? botonEn(ventana(), C.borrar) : abrir()).click(); });
  const otro = readLila(hotelArchive(QUALITY_FILES));
  reload.mockResolvedValueOnce({ ...otro, qualityRecords: otro.qualityRecords!.map((r) => (r.id === 'constructor' && r.type === 'quality-finding' ? { ...r, name: 'Changed on disk' } : r)) });
  await act(async () => { avisar(); await new Promise((r) => setTimeout(r, 0)); });
  await hayEspera(() => { expect(ventana().querySelector('.calidad-cambiado')).not.toBeNull(); });
  expect(ventana().querySelector('.calidad-cambiado')!.textContent).toBe(T.calidad.formulario.cambiado);
  if (pregunta !== 'Delete') return;
  await hayEspera(() => { expect(seccionCalidad()!.textContent).toContain('Changed on disk'); });
  // The first press only takes to the notice; the second deletes.
  await act(async () => { botonEn(ventana(), C.borrarSi).click(); });
  expect(ventanasDeRegistro()).toHaveLength(1);
  expect(document.activeElement).toBe(ventana().querySelector('.calidad-cambiado'));
  await act(async () => { botonEn(ventana(), C.borrarSi).click(); });
  await hayEspera(() => { expect(ventanasDeRegistro()).toEqual([]); });
  // Said although the project was read again since the row was pressed.
  const dicho = () => seccionCalidad()!.querySelector('[role="status"]')!.textContent;
  await hayEspera(() => { expect(dicho()).toBe(C.eliminado('Changed on disk')); });
});

// ---------- delete confirmations say what quality records name the target (RM-10 § 5.3, #1308) ----------

it('a version delete and a process delete say how many quality records name them, in one question (#1308)', async () => {
  lienzoQueRecuerda();
  const hotel = await (await cargarHotel!()).versionsHotel();
  // «1.0» is released in the fixture, and only an archived version is deleted.
  const tarjetas = hotel.cards!.map((card) => (card.name === '1.0' ? { ...card, state: 'archived' as const } : card));
  await abrirRepositorio({ ...hotel.document, versions: tarjetas, quality: { formatVersion: 1, enabled: false }, qualityRecords: qualityHotel().qualityRecords! });
  await asentarReparse();
  await abrirListaParaRecuperar();
  const dicho = () => ventanaBorrar()!.querySelector('.versiones-borrar')!.textContent!;
  const una = hotel.cards!.find((card) => card.name === '1.0')!;
  await pedirBorrarVersion(filaVersion(una.id)!);
  expect(dicho()).toContain('Named by 2 quality records.');
  await act(async () => { boton(ventanaBorrar()!, T.versiones.deleteVersion.cancel)!.click(); });
  await cerrarVersiones();
  await pedirBorrarProceso('Check-in');
  expect(dialogoProceso()!.textContent).toContain('Named by 1 quality record.');
  await act(async () => { casillaVersiones()!.click(); });
  expect(dialogoProceso()!.textContent).toContain('Named by 3 quality records.');
  await enviarDialogo();
  expect(dialogoProceso()).toBeNull();
});

it('deleting an evidence document shows the text of § 5.3 and no text for the command line (#1308)', async () => {
  await abrirConCambios(readLila(hotelArchive(QUALITY_FILES)));
  await asentarReparse();
  await abrirCatalogo();
  const foto = qualityHotel().catalog!.find((o) => o.id === PHOTO)!;
  await borrarEnCatalogo(foto.name);
  expect(rechazoCatalogo()!.textContent).toContain('It is evidence of 1 quality records.');
  expect(rechazoCatalogo()!.textContent).not.toMatch(/dropEvidence|--/);
  await pulsarEnCatalogo(botonEnCatalogo(T.app.cancelar));
  expect(filasCatalogo().map(([nombre]) => nombre)).toContain(foto.name);
  await borrarEnCatalogo(foto.name);
  await pulsarEnCatalogo([...rechazoCatalogo()!.querySelectorAll('button')].find((b) => b.textContent === T.catalogo.panel.borrarDe(foto.name))!);
  expect(filasCatalogo().map(([nombre]) => nombre)).not.toContain(foto.name);
  await pulsarEnCatalogo(botonEnCatalogo(T.catalogo.deshacer));
  expect(filasCatalogo().map(([nombre]) => nombre)).toContain(foto.name);
});

it('the copy without records is offered only with one of the four names, on or off, and downloads the project as it is without touching it (#1309)', async () => {
  const entrada = () => [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.calidad.copia.command);
  await abrirDocumento(proyecto('p28', 'Recepción') as ProjectDocument);
  expect(entrada()).toBeUndefined();
  vi.mocked(session.openProject).mockResolvedValueOnce(readLila(hotelArchive(QUALITY_FILES)));
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  await asentarReparse();
  await click(T.app.guardar);
  const host = () => vi.mocked(useQualityHost).mock.results.at(-1)!.value as QualityHost;
  await act(async () => { await host().change((d) => ({ document: setQualityEnabled(d, false) })); });
  await (await enCatalogo((c) => c.crear('role', 'Valet'))).resultado;
  const guardados = vi.mocked(session.saveProject).mock.calls.length;
  const picker = vi.fn();
  vi.stubGlobal('showSaveFilePicker', picker);
  await act(async () => { entrada()!.click(); });
  const boton = await vi.waitFor(() => {
    const b = [...container.querySelectorAll<HTMLButtonElement>('.calidad-copia button')].find((x) => x.textContent === T.calidad.copia.save);
    expect(b?.getAttribute('aria-disabled')).toBe('false');
    return b!;
  });
  await act(async () => { boton.click(); });
  await vi.waitFor(() => expect(mocks.descargar).toHaveBeenCalledTimes(1));
  const [blob, nombre] = mocks.descargar.mock.calls[0]! as [Blob, string];
  const copia = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  expect(nombre).toMatch(/\(without quality records\)\.lila$/);
  expect(Object.keys(copia).filter((n) => n.startsWith('records/'))).toEqual([]);
  expect(Object.values(copia).map((b) => strFromU8(b)).join('')).toContain('Valet');
  await vi.waitFor(() => expect(container.querySelector('.calidad-copia')).toBeNull());
  // Nothing of the open project moved: not saved, still unsaved, its records there.
  expect(vi.mocked(session.saveProject).mock.calls.length).toBe(guardados);
  expect(picker).not.toHaveBeenCalled();
  expect(container.textContent).toContain(T.app.sinGuardar);
  await click(T.app.guardar);
  expect(vi.mocked(session.saveProject).mock.calls.at(-1)![0].qualityRecords).toEqual(QUALITY_RECORDS);
  vi.unstubAllGlobals();
});
