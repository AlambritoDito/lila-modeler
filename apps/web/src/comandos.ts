/**
 * The one list of commands (#1097) that the File menu of both bars, ⌘K, the keys and the desktop
 * bridge read: per command its words, its key, when it is enabled and what it does, and the order of
 * each menu. Pure data and two readers, no React and no DOM: `App.tsx` hands in the state of this
 * render (`Estado*`) and its own handlers (`Manos`), so a command never sees older values than the
 * app does. The keys themselves stay in `atajos.ts`, and the native menu in
 * `apps/desktop/src/menu.ts`, which cannot import from here.
 *
 * The bars do not agree everywhere, and the differences are kept here as they are.
 */
import type { MenuAction } from '../../desktop/src/bridge.js';
import { ATAJOS, type AtajoPropio } from './atajos';
import type { Alineacion } from './Modeler';
import type { Strings } from './strings.types';

/** The align and distribute entries of the shortcut map and what each asks bpmn-js (#453). */
export const ALINEACIONES = {
  alinearIzquierda: 'left', alinearCentro: 'center', alinearDerecha: 'right',
  alinearArriba: 'top', alinearMedio: 'middle', alinearAbajo: 'bottom',
  distribuirHorizontal: 'horizontal', distribuirVertical: 'vertical',
} as const satisfies Record<string, Alineacion>;
export type AtajoAlinear = keyof typeof ALINEACIONES;
export const ALINEAR_IDS = Object.keys(ALINEACIONES) as AtajoAlinear[];

/** #791: the shortcuts of `atajos.ts` that act on the BPMN canvas or its process. #797: Print prints the map too. */
const ATAJOS_BPMN: ReadonlySet<string> = new Set(['modo:simular', 'modo:resultados', 'ejecutar', 'reproducir', 'dock',
  'zoomMas', 'zoomMenos', 'ajustarVista', ...ALINEAR_IDS]);
/**
 * #791: whether a menu action or a shortcut is BPMN-only — the process document, the textual view of
 * the canvas process and the shortcuts above. With a map on the canvas they are ignored with a
 * notice (`bloqueadaPorMapa`); #797 greys the same entries in the native menu (`map` of the menu
 * state) and lets the diagram exports and Print act on the map (`exportarImagen`).
 */
export function soloBpmn(accion: MenuAction): boolean {
  if (typeof accion === 'string') return ['exportarDocx', 'exportarHtml', 'texto'].includes(accion);
  return 'atajo' in accion && ATAJOS_BPMN.has(accion.atajo);
}

/** What the File menu and the desktop bridge read of the app. */
export interface EstadoMenu {
  readonly escritorio: boolean;
  readonly ioBusy: boolean;
  readonly hayModelador: boolean;
  /** A loose diagram: no repository. */
  readonly suelto: boolean;
  /** #791: false while a map is shown. */
  readonly bpmnEnLienzo: boolean;
  readonly hayDeshacerCatalogo: boolean;
  /** #1309: the repository holds one of the four names of quality records (RM-10 § 8.2). */
  readonly datosDeCalidad: boolean;
  /** The repository has a list of maps, empty or not. */
  readonly hayListaDeMapas: boolean;
  readonly hayMapas: boolean;
  readonly bpmnFilesEnabled: boolean;
}

/** What ⌘K also reads, for the entries of the shortcut map. */
export interface EstadoPaleta extends EstadoMenu {
  readonly corriendo: boolean;
  readonly comparando: boolean;
  readonly enResultados: boolean;
  readonly hayReplay: boolean;
  readonly puedeAlinear: (id: AtajoAlinear) => boolean;
}

/** The handlers of `App.tsx` that the commands call. */
export interface Manos {
  readonly projectAction: (accion: 'new' | 'open' | 'openFile' | 'bpmn') => Promise<unknown>;
  readonly guardar: (como?: boolean, carpeta?: boolean) => Promise<unknown>;
  readonly exportar: () => Promise<unknown>;
  readonly exportarImagen: (tipo: 'svg' | 'png' | 'pdf' | 'imprimir') => Promise<unknown>;
  readonly exportarDocumento: (tipo: 'docx' | 'html') => Promise<unknown>;
  readonly abrirCatalogo: () => unknown;
  readonly abrirRaci: () => void;
  readonly abrirTablas: () => void;
  readonly abrirTexto: () => void;
  readonly abrirArbol: () => void;
  readonly abrirOrganigrama: () => void;
  readonly abrirRegistroRiesgos: () => void;
  readonly abrirMapaRiesgos: () => void;
  readonly abrirMatrizRiesgos: () => void;
  readonly abrirCalidad: () => void;
  readonly abrirCopiaSinRegistros: () => unknown;
  readonly abrirKpis: () => void;
  readonly abrirFicha: () => void;
  readonly abrirVersiones: () => void;
  readonly abrirComparacion: () => void;
  readonly abrirSipoc: () => void;
  readonly abrirResumen: () => void;
  readonly deshacerCambioCatalogo: () => unknown;
  readonly abrirListaMapas: () => void;
  readonly abrirElMapa: () => void;
  readonly abrirAjustes: () => void;
  readonly abrirAcerca: () => void;
  readonly abrirReporte: () => void;
  readonly elegirModo: (modo: 'modelar') => void;
  readonly setRutasActivas: (activas: boolean) => void;
}

/** The native menu's actions, plus what only the window offers. */
export type ComandoId = Extract<MenuAction, string> | 'imprimir' | 'exportarBpmn' | 'validarRutas' | 'copiaSinRegistros';

interface Definicion {
  /** The words of the File menu, and of ⌘K unless `nombrePaleta` or the shortcut map gives its own. */
  readonly nombre: (S: Strings, escritorio: boolean) => string;
  readonly nombrePaleta?: (S: Strings) => string;
  /** The words of the File menu's tooltip before the key, where they are not `nombre`. */
  readonly titulo?: (S: Strings, escritorio: boolean) => string;
  /** The key the File menu's tooltip ends with (`atajos.ts`). */
  readonly atajo?: AtajoPropio;
  readonly activo: (e: EstadoMenu) => boolean;
  /**
   * Needs a repository: on a loose diagram the File menu says so, and it also waits while a file
   * operation runs, which ⌘K does not look at (it does not open then).
   */
  readonly repositorio?: true;
  /** Whether the File menu lists it at all. ⌘K does not look at this. */
  readonly enMenu?: (e: EstadoMenu) => boolean;
  readonly hacer: (m: Manos) => void;
}

const siempre = (): boolean => true;
const libre = (e: EstadoMenu): boolean => !e.ioBusy && e.hayModelador;
const conModelador = (e: EstadoMenu): boolean => e.hayModelador;
const conProceso = (e: EstadoMenu): boolean => e.hayModelador && e.bpmnEnLienzo;
const enRepositorio = (e: EstadoMenu): boolean => !e.suelto && e.hayModelador;
const barra = (S: Strings, escritorio: boolean) => (escritorio ? S.app.menuEscritorio : S.app);

export const COMANDOS: Readonly<Record<ComandoId, Definicion>> = {
  nuevo: {
    nombre: (S, d) => (d ? S.app.menuEscritorio.nuevoProyecto : S.app.nuevo), titulo: (S, d) => (d ? S.app.menuEscritorio.nuevoProyecto : S.app.tituloNuevo),
    atajo: 'nuevo', activo: libre, hacer: (m) => void m.projectAction('new'),
  },
  abrir: {
    nombre: (S, d) => (d ? S.app.menuEscritorio.abrirProyecto : S.app.abrir), titulo: (S, d) => (d ? S.app.menuEscritorio.abrirProyecto : S.app.tituloAbrir),
    atajo: 'abrir', activo: libre, hacer: (m) => void m.projectAction('open'),
  },
  abrirArchivo: { nombre: (S) => S.app.menuEscritorio.abrirProyectoArchivo, activo: libre, hacer: (m) => void m.projectAction('openFile') },
  // ⌘K says «Import BPMN…» in the words of the browser bar, in the desktop app too.
  importarBpmn: {
    nombre: (S, d) => barra(S, d).importarBpmn, nombrePaleta: (S) => S.app.importarBpmn,
    activo: libre, enMenu: (e) => e.escritorio || e.bpmnFilesEnabled, hacer: (m) => void m.projectAction('bpmn'),
  },
  guardar: {
    nombre: (S, d) => (d ? S.app.menuEscritorio.guardarProyecto : S.app.guardar), titulo: (S, d) => (d ? S.app.menuEscritorio.guardarProyecto : S.app.tituloGuardar),
    atajo: 'guardar', activo: libre, hacer: (m) => void m.guardar(),
  },
  guardarComo: {
    nombre: (S, d) => barra(S, d).guardarComo, titulo: (S, d) => (d ? S.app.menuEscritorio.guardarComo : S.app.tituloGuardarComo),
    atajo: 'guardarComo', activo: libre, hacer: (m) => void m.guardar(true),
  },
  // #1309: the browser only until the desktop app can write it (#945), and only for a project that holds records.
  copiaSinRegistros: {
    nombre: (S) => S.calidad.copia.command, activo: (e) => libre(e) && !e.suelto && !e.escritorio && e.datosDeCalidad,
    enMenu: (e) => !e.suelto && !e.escritorio && e.datosDeCalidad, hacer: (m) => void m.abrirCopiaSinRegistros(),
  },
  guardarComoCarpeta: { nombre: (S) => S.app.menuEscritorio.guardarComoCarpeta, activo: libre, hacer: (m) => void m.guardar(true, true) },
  exportarBpmn: { nombre: (S) => S.app.exportarBpmn, activo: (e) => e.bpmnEnLienzo, enMenu: (e) => e.bpmnFilesEnabled, hacer: (m) => void m.exportar() },
  // #742: the catalog entries of the native File menu, through the same guards as the in-window ones.
  catalogo: { nombre: (S) => S.catalogo.panel.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => void m.abrirCatalogo() },
  raci: { nombre: (S) => S.raci.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirRaci() },
  tablas: { nombre: (S) => S.tablas.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirTablas() },
  texto: { nombre: (S) => S.texto.abrir, activo: (e) => enRepositorio(e) && e.bpmnEnLienzo, repositorio: true, hacer: (m) => m.abrirTexto() },
  arbolProcesos: { nombre: (S) => S.arbolProcesos.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirArbol() },
  organigrama: { nombre: (S) => S.organigrama.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirOrganigrama() },
  registroRiesgos: { nombre: (S) => S.registroRiesgos.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirRegistroRiesgos() },
  mapaRiesgos: { nombre: (S) => S.mapaRiesgos.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirMapaRiesgos() },
  matrizRiesgosControles: { nombre: (S) => S.matrizRiesgos.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirMatrizRiesgos() },
  // #1302: on a loose diagram the File menu has no entry at all (RM-10 § 3.2), not a disabled one.
  registrosCalidad: { nombre: (S) => S.calidad.vista.abrir, activo: enRepositorio, repositorio: true, enMenu: (e) => !e.suelto, hacer: (m) => m.abrirCalidad() },
  kpis: { nombre: (S) => S.tableroKpi.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirKpis() },
  fichaProceso: { nombre: (S) => S.fichaProceso.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirFicha() },
  // #1235: the versions of the process on the canvas, also while a map covers it.
  versiones: { nombre: (S) => S.versiones.versionsView.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirVersiones() },
  compararVersiones: { nombre: (S) => S.versiones.compare.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirComparacion() },
  sipoc: { nombre: (S) => S.sipoc.abrir, nombrePaleta: (S) => S.sipoc.titulo, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirSipoc() },
  resumenRepositorio: { nombre: (S) => S.resumenRepositorio.abrir, activo: enRepositorio, repositorio: true, hacer: (m) => m.abrirResumen() },
  // #93: only while there is a catalog change to undo, as the menu entry is enabled.
  deshacerCatalogo: { nombre: (S) => S.catalogo.deshacer, activo: (e) => e.hayDeshacerCatalogo, hacer: (m) => void m.deshacerCambioCatalogo() },
  mapas: { nombre: (S) => S.mapas.abrirMenu, activo: libre, enMenu: (e) => e.hayListaDeMapas, hacer: (m) => m.abrirListaMapas() },
  // #797: File → Open the map of the native menu, the in-window entry of #796.
  abrirMapa: { nombre: (S) => S.mapas.abrirElMapa, activo: (e) => libre(e) && e.hayMapas, enMenu: (e) => e.hayMapas, hacer: (m) => m.abrirElMapa() },
  // The exports have no key of their own (#451): the File menu's entries, reachable from ⌘K too.
  // #797: with a map shown they export the map.
  exportarSvg: { nombre: (S, d) => barra(S, d).exportarSvg, activo: conModelador, hacer: (m) => void m.exportarImagen('svg') },
  exportarPng: { nombre: (S, d) => barra(S, d).exportarPng, activo: conModelador, hacer: (m) => void m.exportarImagen('png') },
  exportarPdf: { nombre: (S) => S.app.menuEscritorio.exportarPdf, activo: (e) => e.escritorio && e.hayModelador, hacer: (m) => void m.exportarImagen('pdf') },
  exportarDocx: { nombre: (S, d) => barra(S, d).exportarDocx, activo: conProceso, hacer: (m) => void m.exportarDocumento('docx') },
  exportarHtml: { nombre: (S, d) => barra(S, d).exportarHtml, activo: conProceso, hacer: (m) => void m.exportarDocumento('html') },
  imprimir: {
    nombre: (S, d) => (d ? S.app.menuEscritorio.imprimir : S.app.imprimirPdf),
    atajo: 'imprimir', activo: conModelador, hacer: (m) => void m.exportarImagen('imprimir'),
  },
  acerca: { nombre: (S) => S.app.acercaDe, activo: siempre, hacer: (m) => m.abrirAcerca() },
  reportarProblema: { nombre: (S) => S.app.reportarProblema, activo: siempre, hacer: (m) => m.abrirReporte() },
  // Not a File entry: the ⚙ button, ⌘K, ⌘, and the native menu.
  ajustes: { nombre: (S) => S.atajos.ajustes, activo: siempre, hacer: (m) => m.abrirAjustes() },
  // Validate paths (LILA-065) lost its mode (Lote M): a Model tool, in ⌘K and over the canvas.
  validarRutas: { nombre: (S) => S.c5.validarRutas, activo: conProceso, hacer: (m) => { m.elegirModo('modelar'); m.setRutasActivas(true); } },
};

/** The repository's entries of the File menu, the same in both bars. */
const DEL_REPOSITORIO = [
  'catalogo', 'raci', 'tablas', 'texto', 'arbolProcesos', 'organigrama', 'registroRiesgos', 'mapaRiesgos', 'matrizRiesgosControles',
  'registrosCalidad', 'kpis', 'fichaProceso', 'versiones', 'compararVersiones', 'sipoc', 'resumenRepositorio', 'deshacerCatalogo', 'mapas', 'abrirMapa',
] as const;

/** The File menu of each bar, in order. `---` is a rule; `recientes` is the «Open recent» submenu. */
const MENU_ARCHIVO: Readonly<Record<'web' | 'escritorio', readonly (ComandoId | '---' | 'recientes')[]>> = {
  web: [
    'nuevo', 'abrir', 'guardar', 'guardarComo', 'copiaSinRegistros', ...DEL_REPOSITORIO,
    'importarBpmn', 'exportarBpmn', 'exportarSvg', 'exportarPng', 'exportarDocx', 'exportarHtml', 'imprimir', 'acerca', 'reportarProblema',
  ],
  escritorio: [
    'nuevo', 'abrir', 'abrirArchivo', 'importarBpmn', 'recientes', '---',
    'guardar', 'guardarComo', 'guardarComoCarpeta', '---', ...DEL_REPOSITORIO, '---',
    'exportarSvg', 'exportarPng', 'exportarPdf', 'exportarDocx', 'exportarHtml', 'imprimir', '---',
    'acerca', 'reportarProblema',
  ],
};

export interface FilaMenu {
  readonly id: ComandoId;
  readonly nombre: string;
  /** The tooltip, without the key; `atajo` appends it. */
  readonly titulo: string | undefined;
  readonly atajo: AtajoPropio | undefined;
  readonly apagado: boolean;
}

/** Whether the File menu has it enabled. */
export function activoEnMenu(id: ComandoId, e: EstadoMenu): boolean {
  const { activo, repositorio } = COMANDOS[id];
  return activo(e) && !(repositorio === true && e.ioBusy);
}

export function menuArchivo(S: Strings, e: EstadoMenu): (FilaMenu | '---' | 'recientes')[] {
  return MENU_ARCHIVO[e.escritorio ? 'escritorio' : 'web'].flatMap((id): (FilaMenu | '---' | 'recientes')[] => {
    if (id === '---' || id === 'recientes') return [id];
    const c = COMANDOS[id];
    if (c.enMenu?.(e) === false) return [];
    const nombre = c.nombre(S, e.escritorio);
    const titulo = c.atajo !== undefined ? c.titulo?.(S, e.escritorio) ?? nombre
      : c.repositorio === true && e.suelto ? S.catalogo.necesitaProyecto : undefined;
    return [{ id, nombre, titulo, atajo: c.atajo, apagado: !activoEnMenu(id, e) }];
  });
}

/**
 * The «actions» group of ⌘K, in order. An id of the shortcut map is that entry, with its words and
 * key; `objetos`, `impacto` and `mapas` are where the app puts one row per catalog card, per impact
 * report and per map.
 */
const PALETA: readonly (ComandoId | AtajoPropio | 'objetos' | 'impacto' | 'mapas')[] = [
  'nuevo', 'abrir', 'guardar', 'guardarComo',
  'deshacerCatalogo',
  // #674: the catalog panel; a loose diagram has no catalog.
  'catalogo', 'raci', 'tablas', 'texto', 'arbolProcesos', 'organigrama', 'registroRiesgos', 'mapaRiesgos', 'matrizRiesgosControles',
  'imprimir',
  'ejecutar', 'cancelar',
  'zoomMas', 'zoomMenos', 'ajustarVista', 'renombrar',
  ...ALINEAR_IDS,
  'reproducir',
  'izquierda', 'derecha', 'diagramas', 'estado', 'dock',
  'validarRutas',
  'ajustes',
  'fichaProceso', 'versiones', 'compararVersiones', 'kpis',
  // #929: one card per catalog object that has one; listed only when searched for.
  'objetos',
  // #1016: one impact report per object and per process; listed only when searched for, too.
  'impacto',
  'exportarSvg', 'exportarPng', 'exportarPdf', 'exportarDocx', 'exportarHtml',
  'importarBpmn', 'acerca', 'reportarProblema',
  'abrirMapa', 'mapas',
  'resumenRepositorio',
  // Last: with no query ⌘K draws 30 rows, and a new entry must not push out one it showed.
  'sipoc',
  'registrosCalidad',
  'copiaSinRegistros',
];

// Zoom, fit and rename act on the canvas, hidden while comparing (the keys skip it too).
const conLienzo = (e: EstadoPaleta): boolean => e.hayModelador && !e.comparando;
/** When ⌘K lists an entry of the shortcut map that is no command above, or differs from it. */
const CUANDO_ATAJO: Partial<Record<AtajoPropio, (e: EstadoPaleta) => boolean>> = {
  ejecutar: (e) => libre(e) && !e.corriendo,
  cancelar: (e) => e.corriendo,
  zoomMas: conLienzo, zoomMenos: conLienzo, ajustarVista: conLienzo, renombrar: conLienzo,
  ...Object.fromEntries(ALINEAR_IDS.map((id) => [id, (e: EstadoPaleta) => e.puedeAlinear(id)])),
  reproducir: (e) => e.enResultados && !e.comparando && e.hayReplay,
  dock: (e) => e.enResultados && !e.comparando,
};

const esAtajo = (id: string): id is AtajoPropio => ATAJOS.some((a) => a.id === id);

export type FilaPaleta = 'objetos' | 'impacto' | 'mapas' | { readonly atajo: AtajoPropio } | { readonly id: ComandoId; readonly nombre: string };

export function accionesPaleta(S: Strings, e: EstadoPaleta): FilaPaleta[] {
  return PALETA.flatMap((id): FilaPaleta[] => {
    if (id === 'objetos' || id === 'impacto' || id === 'mapas') return [id];
    if (esAtajo(id)) {
      const cuando = CUANDO_ATAJO[id] ?? (COMANDOS as Partial<Record<string, Definicion>>)[id]?.activo ?? siempre;
      return cuando(e) && (e.bpmnEnLienzo || !soloBpmn({ atajo: id })) ? [{ atajo: id }] : [];
    }
    const c = COMANDOS[id];
    return c.activo(e) ? [{ id, nombre: c.nombrePaleta?.(S) ?? c.nombre(S, e.escritorio) }] : [];
  });
}
