/**
 * #1098: exports and print out of `App.tsx` (step 7 of its split, design 4.8). A plain factory: made on every
 * render with that render's values, as the function declarations of `App.tsx` were.
 */
import { parseBpmn, readAnnotations, readTextNotes } from '@lila-modeler/engine/bpmn';
import { buildProcessDocument, DOCX_MIME_TYPE, draftOriginLines, toDocx, toHtml } from '@lila-modeler/engine/process-document';
import type { ResolvedScenario } from '@lila-modeler/engine/schema';
import { formatVersionOf, type ProcessDocument } from '@lila-modeler/engine/project';
import { graficasDelDocumento } from './GraficasResultados';
import { prepareSimulation } from './simulationGate';
import type { ProjectDocument, StoredRun } from './store/ProjectStore';
import type { Theme } from './theme/applyTheme';
import type { Locale } from './i18n';
import { aPng, descargar, imprimirSvg, nombreArchivo } from './exportarDiagrama';
import { svgDelMapa } from './exportarMapa';
import type { useIndiceDeUsos } from './mapa/useIndiceDeUsos';
import type { ProjectStore } from './store/ProjectStore';
import { guardadoRetenido } from './edicionEnCurso';
import { useOperacionesDeProyecto, type ExtrasRepositorio } from './useProyecto';
import { useSimulacion, type Escenarios } from './useSimulacion';
import { DESKTOP } from './useMenuNativo';
import type { MapDocument } from '@lila-modeler/engine/project';
import type { Modelador } from './Modeler';
import type { Strings } from './strings.types';
import type { VerboPerdida } from './ids';
import type { VersionExport } from './versiones/VersionViewer';
import type { Exportacion } from '../../desktop/src/bridge.js';

type Fijar<T> = React.Dispatch<React.SetStateAction<T>>;
type Simulacion = ReturnType<typeof useSimulacion>;
type Operaciones = ReturnType<typeof useOperacionesDeProyecto>;

/**
 * Si el tema se lee claro (letra oscura sobre fondo claro) — Papel, Tieso y Montana lo son hoy,
 * Eva-01 y Akira no. Decide qué `color-scheme` llevan los controles nativos (diseño 2d): sin
 * eso el `<select>` pinta sus `<option>` y el selector de fecha con los colores que trae por
 * fábrica el navegador, que son los de un tema oscuro, y salen ilegibles sobre uno claro.
 *
 * Ningún tema trae una marca «soy claro» (`docs/THEMES.md`) — ninguno la necesitaba antes de
 * esto—, así que se calcula del mismo `bg.base` que ya trae cada uno, con la misma caída a
 * Eva-01 que usa `aplicarTema` para el token que falte.
 * ponytail: umbral de luminancia relativa, no la fórmula de contraste completa — alcanza para
 * decidir claro/oscuro, no para medir accesibilidad.
 */
export function temaClaro(t: Theme | null | undefined): boolean {
  const crudo = (t?.tokens?.['bg.base'] ?? '#12101A').replace('#', '');
  // `#RGB`, `#RRGGBB` o `#RRGGBBAA` son los tres formatos válidos (`theme/temas.ts`, `HEX`); un
  // `#RGB` corto se expande antes de leerlo (QA de la ronda 1 de #392: sin esto, `#fff` no casaba
  // con la expresión de 6 dígitos de abajo y `temaClaro` lo daba por oscuro).
  const seis = crudo.length === 3 ? [...crudo].map((c) => c + c).join('') : crudo;
  const hex = /^([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})/.exec(seis);
  if (hex === null) return false;
  const canal = (i: number): number => Number.parseInt(hex[i] ?? '00', 16) / 255;
  return 0.2126 * canal(1) + 0.7152 * canal(2) + 0.0722 * canal(3) > 0.5;
}

/** #1236: saves a file of a saved version. Rejects when it is not written; a cancelled dialog is not an error. */
export async function exportarDeVersion({ name, type, data, mime }: VersionExport): Promise<void> {
  const lila = DESKTOP ? window.lila : undefined;
  if (lila !== undefined) await lila.exportar({ nombre: name, tipo: type, datos: data } as Exportacion);
  else if (type === 'pdf') imprimirSvg(data as string, name);
  else descargar(new Blob([typeof data === 'string' ? data : data.slice()], { type: mime }), `${name}.${type}`);
}

export function accionesDeExportacion(de: {
  readonly projectName: string;
  readonly setIoError: Fijar<string | null>;
  readonly modelador: Modelador | null;
  readonly mapaEnLienzo: MapDocument | undefined;
  readonly confirmarEdicion: () => void;
  readonly extrasDelRepositorio: React.MutableRefObject<ExtrasRepositorio>;
  readonly documentoDeMapas: ProjectDocument | undefined;
  readonly relacionesParaExportar: ReturnType<typeof useIndiceDeUsos>['paraExportar'];
  readonly tema: Theme | null | undefined;
  readonly ioLock: React.MutableRefObject<object | null>;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly procesoEnLienzo: React.MutableRefObject<string | undefined>;
  readonly S: Strings;
  readonly tomarIoLock: () => (() => void) | null;
  readonly corridaActual: StoredRun | undefined;
  readonly documentoDelCatalogo: Operaciones['documentoDelCatalogo'];
  readonly escenarios: Escenarios;
  readonly escenarioId: string;
  readonly modelosDeEscenarios: Parameters<typeof prepareSimulation>[3];
  readonly locale: Locale;
  readonly logs: Simulacion['logs'];
  readonly aceptaPerdida: (verbo: VerboPerdida) => Promise<boolean>;
  readonly store: ProjectStore;
  readonly procesoId: string;
  readonly idSinLista: React.MutableRefObject<string | undefined>;
}) {
  const {
    projectName, setIoError, modelador, mapaEnLienzo, confirmarEdicion, extrasDelRepositorio, documentoDeMapas,
    relacionesParaExportar, tema, ioLock, procesos, activo, procesoEnLienzo, S, tomarIoLock, corridaActual, documentoDelCatalogo, escenarios,
    escenarioId, modelosDeEscenarios, locale, logs, aceptaPerdida, store, procesoId, idSinLista,
  } = de;
  /**
   * #94: an export of the RACI view (#824: or of a table, `tabla` its name): a download on the web, the
   * save dialog on the desktop. #1015: `alCancelar` is called when that dialog is cancelled; the result
   * is `null` then, as after a save.
   */
  async function exportarRaci(tipo: 'csv' | 'xlsx', datos: string | Uint8Array, tabla = 'RACI', alCancelar?: () => void): Promise<string | null> {
    const nombre = nombreArchivo(`${projectName} ${tabla}`);
    const lila = DESKTOP ? window.lila : undefined;
    try {
      if (lila !== undefined) {
        if (await lila.exportar(typeof datos === 'string' ? { nombre, tipo: 'csv', datos } : { nombre, tipo: 'xlsx', datos }) === null) alCancelar?.();
      } else descargar(new Blob([typeof datos === 'string' ? datos : datos.slice()], { type: tipo === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${nombre}.${tipo}`);
      return null;
    } catch (e) {
      const motivo = e instanceof Error ? e.message : String(e);
      setIoError(motivo);
      return motivo;
    }
  }
  /** #737: a role report from the RACI view, named after the role, saved as the process document is. */
  async function exportarInformeRol(tipo: 'docx' | 'html', datos: string | Uint8Array, rol: string): Promise<void> {
    const nombre = nombreArchivo(rol);
    const lila = DESKTOP ? window.lila : undefined;
    try {
      if (lila !== undefined) await lila.exportar(typeof datos === 'string' ? { nombre, tipo: 'html', datos } : { nombre, tipo: 'docx', datos });
      else descargar(new Blob([typeof datos === 'string' ? datos : datos.slice()], { type: tipo === 'docx' ? DOCX_MIME_TYPE : 'text/html' }), `${nombre}.${tipo}`);
    } catch (e) {
      setIoError(e instanceof Error ? e.message : String(e));
    }
  }
  /**
   * The diagram as an image (#451): the SVG in the theme's colours, the PNG (2×), the PDF and the
   * printout on white paper. The web downloads SVG and PNG and hands PDF to the print dialog (where
   * «Save as PDF» lives); the desktop app saves the three through a native dialog, and prints from
   * the same throwaway iframe as the web. #797: with a map shown, the map (`svgDelMapa`, the same
   * looks) as the live document holds it — unsaved edits included — under the map's name.
   */
  async function exportarImagen(tipo: 'svg' | 'png' | 'pdf' | 'imprimir'): Promise<void> {
    if (modelador === null || guardadoRetenido()) return; // #1043: from the desktop menu, over an open table cell.
    // #1046: the native menu and ⌘P leave the focus on the name being typed. The maps are read from
    // the ref: this render's do not have it yet.
    if (mapaEnLienzo !== undefined) confirmarEdicion();
    const maps = extrasDelRepositorio.current.maps;
    const mapa = documentoDeMapas !== undefined && maps !== undefined ? maps.find((m) => m.id === mapaEnLienzo?.id) : undefined;
    const nombre = nombreArchivo(mapa?.name ?? projectName);
    const lila = DESKTOP ? window.lila : undefined;
    try {
      // #1167: the export has the relations, so it waits for the processes to be read.
      const relaciones = mapa === undefined ? undefined : await relacionesParaExportar({ ...documentoDeMapas!, maps: maps! }, mapa);
      const svg = mapa !== undefined
        ? svgDelMapa({ ...documentoDeMapas!, maps: maps! }, mapa.id, tipo, temaClaro(tema) ? 'light' : 'dark', relaciones)
        : await modelador.exportarSvg({ papel: tipo !== 'svg' });
      if (tipo === 'imprimir' || (tipo === 'pdf' && lila === undefined)) imprimirSvg(svg, nombre);
      else if (tipo === 'png') {
        const png = await aPng(svg);
        if (lila === undefined) descargar(png, `${nombre}.png`);
        else await lila.exportar({ nombre, tipo, datos: new Uint8Array(await png.arrayBuffer()) });
      } else if (lila === undefined) descargar(new Blob([svg], { type: 'image/svg+xml' }), `${nombre}.svg`);
      else await lila.exportar({ nombre, tipo, datos: svg });
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
  }

  /**
   * The process document (#454), Word or one HTML page: the diagram on paper (the PNG of #451),
   * every element's documentation in flow order, and the active scenario with its last run on
   * this revision — or, without a run, the scenario alone when it resolves.
   */
  async function exportarDocumento(tipo: 'docx' | 'html'): Promise<void> {
    if (modelador === null || guardadoRetenido()) return;
    // #522: one export at a time, and none while a tab switch, save or open has the canvas and the
    // process state out of step (or before the render that brings them back in step): either way
    // the document would mix two processes. It holds the same lock until it is written.
    if (ioLock.current || (procesos.length > 1 && procesos[activo]?.slug !== procesoEnLienzo.current)) {
      setIoError(S.app.exportacionOcupada);
      return;
    }
    // Before the lock: a KPI value being typed (#970) is not written while a file is.
    confirmarEdicion();
    const soltar = tomarIoLock()!; // Checked just above, in this same synchronous step.
    setIoError(null);
    try {
      // #498: the document is of the process on the canvas, and its cover says which one.
      const titulo = procesos.length > 1 ? procesos[activo]?.name ?? projectName : projectName;
      const nombre = nombreArchivo(titulo);
      const lila = DESKTOP ? window.lila : undefined;
      const run = corridaActual;
      // #737: a version 3 repository's catalog names the roles and references (unsaved changes
      // included); a version 1 or 2 project has typed ids, which stay as written.
      const repositorio = documentoDelCatalogo();
      const catalogo = formatVersionOf(repositorio) === 3 ? { catalog: repositorio.catalog ?? [] } : {};
      // A project of one process has no list: its id is `idSinLista`.
      const idDeProceso = procesos.length > 0 ? procesos[activo]?.id : idSinLista.current;
      // The diagram's XML and its picture, both read from the canvas in this same tick.
      const [xml, svg] = await Promise.all([modelador.exportar(), modelador.exportarSvg({ papel: true })]);
      const [{ ir: modelo, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types }, annotations, textNotes, png] = await Promise.all([
        // #546: the process the run and the scenarios target, the one Run simulates.
        parseBpmn(xml, { scenarios: [run?.inputs.scenario, ...Object.values(escenarios)] }),
        // A file bpmn-moddle cannot rewrite still gets its document, without the descriptions.
        readAnnotations(xml).catch(() => ({})),
        // #645: the text annotations, listed in the prose too.
        readTextNotes(xml).catch(() => ({})),
        aPng(svg).then(async (blob) => new Uint8Array(await blob.arrayBuffer())),
      ]);
      const escenario = run !== undefined
        ? { scenario: run.inputs.scenario as unknown as ResolvedScenario, result: run.result }
        : await prepareSimulation(xml, escenarioId, escenarios, modelosDeEscenarios, { locale }).then(({ scenario }) => ({ scenario }), () => ({}));
      const hoy = new Date();
      const date = [hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
      // #460: the run's charts, rasterised like the diagram; no run, no charts.
      const charts = run === undefined ? [] : await Promise.all(
        graficasDelDocumento({ ir: modelo, scenario: run.inputs.scenario as unknown as ResolvedScenario, result: run.result, log: logs.current.get(run.id) })
          .map(async ({ svg, alt }) => ({ alt, png: new Uint8Array(await (await aPng(svg)).arrayBuffer()) })),
      );
      const doc = buildProcessDocument({ ir: modelo, annotations, textNotes, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: titulo, date, locale, png, charts, ...escenario, ...catalogo,
        origin: draftOriginLines(repositorio.versions, idDeProceso, date, locale) });
      if (tipo === 'docx') {
        const datos = toDocx(doc);
        if (lila === undefined) descargar(new Blob([datos.slice()], { type: DOCX_MIME_TYPE }), `${nombre}.docx`);
        else await lila.exportar({ nombre, tipo, datos });
      } else {
        const datos = toHtml(doc);
        if (lila === undefined) descargar(new Blob([datos], { type: 'text/html' }), `${nombre}.html`);
        else await lila.exportar({ nombre, tipo, datos });
      }
    } catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
    finally { soltar(); }
  }

  async function exportar(): Promise<void> {
    if (modelador === null || guardadoRetenido()) return;
    confirmarEdicion();
    // Nada se descarga mientras el usuario no vea qué se pierde (LILA-192).
    if (!await aceptaPerdida('exportar')) return;
    try { await store.putProcess(procesoId, await modelador.exportar({ aceptarPerdida: true })); }
    catch (e) { setIoError(e instanceof Error ? e.message : String(e)); }
  }
  return { exportarRaci, exportarInformeRol, exportarImagen, exportarDocumento, exportar };
}
