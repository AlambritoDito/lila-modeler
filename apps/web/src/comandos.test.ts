// @vitest-environment jsdom
// #1097: what the File menu of each bar, ⌘K and the shortcut map list, written from the app as it was
// before the commands became one list (`comandos.ts`). It reads the rendered app only, so it also
// runs, unchanged, against the code before the move.
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comando } from './PaletaComandos';
import type { Strings } from './strings.types';
import type { ProjectDocument, ProjectSessionStore } from './store/ProjectStore';
import { en } from './strings.en';
import { es } from './strings.es';
import { ATAJOS, etiqueta } from './atajos';
import { encodeLila } from '@lila-modeler/engine/project';
import { newModelXml, readLila, seedModelXml } from './project';
import { hotelWithMapsDocument } from './maps.fixture';

const mocks = vi.hoisted(() => ({ comandos: [] as readonly Comando[], cerrar: () => {} }));
// The palette draws 30 rows at most: the test reads every row the app hands it.
vi.mock('./PaletaComandos', () => ({ PaletaComandos: ({ comandos, onCerrar }: { comandos: readonly Comando[]; onCerrar: () => void }) => { mocks.comandos = comandos; mocks.cerrar = onCerrar; return null; } }));
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));
vi.mock('./simulationClient', () => ({ runInWorker: vi.fn() }));
vi.mock('./mapa/MapCanvas', () => ({ MapCanvas: () => null }));
vi.mock('./Modeler', () => ({ Lienzo: ({ onListo }: { onListo: (model: unknown) => void }) => {
  useEffect(() => {
    let xml = seedModelXml();
    onListo({
      exportar: async () => xml, abrir: async (nuevo: string) => { xml = nuevo; return true; },
      cuellos: () => {}, ajustar: () => {}, zoom: () => {}, repintar: () => {}, validacion: () => {}, seleccionar: () => {},
      simulacionTokens: () => {}, enfocar: () => {}, porcentajes: () => {}, etiquetasPaso: () => {}, referencias: () => {},
      suscribir: () => () => {}, teclado: () => {}, redimensionar: () => {}, datosPerdidos: () => false, alinear: () => {},
      alineable: () => ({ alinear: true, distribuir: true }),
      servicios: { canvas: { getRootElement: () => undefined, viewbox: () => ({ x: 0, y: 0, width: 800, height: 400 }) }, elementRegistry: { filter: () => [] }, selection: { get: () => [], select: () => {} }, directEditing: { isActive: () => false, complete: () => {} } },
    });
  }, [onListo]);
  return null;
} }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Estado = 'repository' | 'loose' | 'map';
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
  localStorage.clear();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const click = async (boton: HTMLElement | undefined): Promise<void> => {
  expect(boton).toBeDefined();
  await act(async () => { boton!.click(); });
};
const boton = (texto: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === texto);
const esperar = (ms: number) => act(async () => { await new Promise((listo) => { setTimeout(listo, ms); }); });

function documento(estado: Estado): ProjectDocument {
  if (estado !== 'loose') return readLila(encodeLila(hotelWithMapsDocument()));
  return { version: 1, id: 'p1', name: 'Loose', model: { id: 'Process_1', name: 'model.bpmn', xml: newModelXml(), revision: 0 },
    scenarios: { 'as-is.scenario.json': {} }, scenarioRevisions: {}, runs: [], loose: true } as ProjectDocument;
}

/** Renders the app of the browser or of the desktop (`window.lila` is read when the module loads) in `estado`. */
async function abrirApp(escritorio: boolean, estado: Estado): Promise<(locale: 'en' | 'es') => Promise<void>> {
  if (escritorio) {
    vi.stubGlobal('lila', { onMenu: () => () => {}, setMenuState: () => {}, pendingOpenPath: async () => null, onOpenPath: () => () => {},
      readSettings: async () => ({}), writeSettings: async () => {}, listRecents: async () => [] });
  }
  const { App } = await import('./App');
  const { setLocale } = await import('./i18n');
  const session = { openProject: vi.fn().mockResolvedValue(documento(estado)), createProject: vi.fn(), saveProject: vi.fn(), setDirty: vi.fn(), putProcess: vi.fn() } as unknown as ProjectSessionStore;
  await act(async () => { setLocale('en'); root.render(createElement(App, { store: session })); });
  await esperar(20);
  await click(boton(escritorio ? en.app.menuEscritorio.abrirProyecto : en.app.abrir));
  const descartar = container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo');
  if (descartar?.open === true) await click(boton(en.app.descartar));
  await esperar(250);
  if (estado === 'map') await click(boton(en.mapas.abrirElMapa));
  return async (locale) => { await act(async () => { setLocale(locale); }); };
}

/** Every entry of the File menu, in order: `label | tooltip | off`, `---` for a rule, `>` for a submenu. */
function menuArchivo(): string[] {
  return [...container.querySelector('.menu-archivo > div')!.children].map((e) => {
    if (e.tagName === 'HR') return '---';
    if (e.tagName === 'DETAILS') return `> ${e.querySelector('summary')!.textContent}: ${[...e.querySelectorAll('button')].map((b) => `${b.textContent}${b.disabled ? ' off' : ''}`).join(', ')}`;
    const b = e as HTMLButtonElement;
    return `${b.textContent} | ${b.title} | ${b.disabled ? 'off' : 'on'}`;
  });
}

/** Every row ⌘K is given: `group | name | type | key`. */
async function paleta(): Promise<string[]> {
  mocks.comandos = [];
  await click(container.querySelector<HTMLButtonElement>('.buscador-boton')!);
  const filas = mocks.comandos.map((c) => `${c.grupo} | ${c.nombre} | ${c.tipo ?? ''} | ${c.tecla ?? ''}`);
  await act(async () => { mocks.cerrar(); });
  return filas;
}

// The expected entries. `[label, tooltip, off]`; a tooltip is '' when the entry has none.
type Fila = readonly [string, string?, boolean?];
const escribir = (filas: readonly (Fila | string)[]): string[] =>
  filas.map((f) => (typeof f === 'string' ? f : `${f[0]} | ${f[1] ?? ''} | ${f[2] === true ? 'off' : 'on'}`));

function catalogo(S: Strings, estado: Estado): Fila[] {
  const suelto = estado === 'loose';
  const fila = (label: string, soloProceso = false): Fila =>
    [label, suelto ? S.catalogo.necesitaProyecto : '', suelto || (soloProceso && estado === 'map')];
  return [
    fila(S.catalogo.panel.abrir), fila(S.raci.abrir), fila(S.tablas.abrir), fila(S.texto.abrir, true), fila(S.arbolProcesos.abrir),
    fila(S.organigrama.abrir), fila(S.registroRiesgos.abrir), fila(S.mapaRiesgos.abrir), fila(S.matrizRiesgos.abrir),
    // #1302: a loose diagram has no entry at all.
    ...(suelto ? [] : [fila(S.calidad.vista.abrir)]),
    fila(S.tableroKpi.abrir),
    fila(S.fichaProceso.abrir), fila(S.versiones.versionsView.abrir), fila(S.versiones.compare.abrir), fila(S.sipoc.abrir), fila(S.resumenRepositorio.abrir),
    [S.catalogo.deshacer, '', true],
  ];
}
const mapas = (S: Strings, estado: Estado): Fila[] => (estado === 'loose' ? [] : [[S.mapas.abrirMenu], [S.mapas.abrirElMapa]]);

function menuWeb(S: Strings, estado: Estado): string[] {
  const mapa = estado === 'map';
  return escribir([
    [S.app.nuevo, S.app.tituloNuevo], [S.app.abrir, `${S.app.tituloAbrir} (Ctrl+O)`],
    [S.app.guardar, `${S.app.tituloGuardar} (Ctrl+S)`], [S.app.guardarComo, `${S.app.tituloGuardarComo} (Ctrl+Shift+S)`],
    ...catalogo(S, estado), ...mapas(S, estado),
    [S.app.importarBpmn], [S.app.exportarBpmn, '', mapa],
    [S.app.exportarSvg], [S.app.exportarPng], [S.app.exportarDocx, '', mapa], [S.app.exportarHtml, '', mapa],
    [S.app.imprimirPdf, `${S.app.imprimirPdf} (Ctrl+P)`], [S.app.acercaDe], [S.app.reportarProblema],
  ]);
}

function menuDesktop(S: Strings, estado: Estado): string[] {
  const M = S.app.menuEscritorio;
  const mapa = estado === 'map';
  return escribir([
    [M.nuevoProyecto, `${M.nuevoProyecto} (Ctrl+N)`], [M.abrirProyecto, `${M.abrirProyecto} (Ctrl+O)`], [M.abrirProyectoArchivo], [M.importarBpmn],
    `> ${M.abrirReciente}: ${M.ninguno} off`,
    '---',
    [M.guardarProyecto, `${M.guardarProyecto} (Ctrl+S)`], [M.guardarComo, `${M.guardarComo} (Ctrl+Shift+S)`], [M.guardarComoCarpeta],
    '---',
    ...catalogo(S, estado), ...mapas(S, estado),
    '---',
    [M.exportarSvg], [M.exportarPng], [M.exportarPdf], [M.exportarDocx, '', mapa], [M.exportarHtml, '', mapa],
    [M.imprimir, `${M.imprimir} (Ctrl+P)`],
    '---',
    [S.app.acercaDe], [S.app.reportarProblema],
  ]);
}

/** ⌘K without the element and catalog-object rows, in the order the app gives them. */
function filasPaleta(S: Strings, estado: Estado, escritorio: boolean): string[] {
  const proceso = estado !== 'map';
  const repositorio = estado !== 'loose';
  const fila = (grupo: string, nombre: string, tecla = ''): string => `${grupo} | ${nombre} |  | ${tecla}`;
  const si = (cuando: boolean, ...filas: string[]): string[] => (cuando ? filas : []);
  const accion = (nombre: string, tecla = ''): string => fila('acciones', nombre, tecla);
  const M = escritorio ? S.app.menuEscritorio : S.app;
  const alinear = ['alinearIzquierda', 'alinearCentro', 'alinearDerecha', 'alinearArriba', 'alinearMedio', 'alinearAbajo', 'distribuirHorizontal', 'distribuirVertical'] as const;
  const letra = ['L', 'C', 'R', 'T', 'M', 'B', 'H', 'V'];
  return [
    ...si(proceso, ...(estado === 'loose' ? ['as-is.scenario.json'] : ['AS-IS', 'TO-BE']).map((e) => fila('escenarios', e))),
    ...si(estado === 'repository', fila('escenarios', S.c5.compararConEscenario('TO-BE'))),
    fila('modos', S.app.modos.modelar, escritorio ? 'Ctrl+1' : ''),
    ...si(proceso, fila('modos', S.app.modos.simular, escritorio ? 'Ctrl+2' : ''), fila('modos', S.app.modos.resultados, escritorio ? 'Ctrl+3' : '')),
    accion(S.atajos.nuevo, escritorio ? 'Ctrl+N' : ''), accion(S.atajos.abrir, 'Ctrl+O'), accion(S.atajos.guardar, 'Ctrl+S'), accion(S.atajos.guardarComo, 'Ctrl+Shift+S'),
    ...si(repositorio, accion(S.catalogo.panel.abrir), accion(S.raci.abrir), accion(S.tablas.abrir)),
    ...si(repositorio && proceso, accion(S.texto.abrir)),
    ...si(repositorio, accion(S.arbolProcesos.abrir), accion(S.organigrama.abrir), accion(S.registroRiesgos.abrir), accion(S.mapaRiesgos.abrir), accion(S.matrizRiesgos.abrir)),
    accion(S.atajos.imprimir, 'Ctrl+P'),
    ...si(proceso, accion(S.atajos.ejecutar, 'Ctrl+Enter'), accion(S.atajos.zoomMas, 'Ctrl++'), accion(S.atajos.zoomMenos, 'Ctrl+-'), accion(S.atajos.ajustarVista, 'Ctrl+0')),
    accion(S.atajos.renombrar, 'F2'),
    ...si(proceso, ...alinear.map((id, i) => accion(S.atajos[id], `Alt+Shift+${letra[i]}`))),
    accion(S.atajos.izquierda, 'Ctrl+Shift+L'), accion(S.atajos.derecha, 'Ctrl+Shift+P'), accion(S.atajos.diagramas, 'Ctrl+Shift+D'), accion(S.atajos.estado, 'Ctrl+Shift+B'),
    ...si(proceso, accion(S.c5.validarRutas)),
    accion(S.atajos.ajustes, escritorio ? 'Ctrl+,' : ''),
    ...si(repositorio, accion(S.fichaProceso.abrir), accion(S.versiones.versionsView.abrir), accion(S.versiones.compare.abrir), accion(S.tableroKpi.abrir)),
    accion(M.exportarSvg), accion(M.exportarPng),
    ...si(escritorio, accion(S.app.menuEscritorio.exportarPdf)),
    ...si(proceso, accion(M.exportarDocx), accion(M.exportarHtml)),
    accion(S.app.importarBpmn), accion(S.app.acercaDe), accion(S.app.reportarProblema),
    ...si(repositorio, accion(S.mapas.abrirElMapa), accion(S.mapas.abrir('Back office')), accion(S.mapas.abrir('Hotel'))),
    ...si(repositorio, accion(S.resumenRepositorio.abrir), accion(S.sipoc.titulo), accion(S.calidad.vista.abrir)),
  ];
}
describe.each([['browser', false], ['desktop', true]] as const)('the commands of the %s app (#1097)', (_nombre, escritorio) => {
  it.each(['repository', 'loose', 'map'] as const)('the File menu and ⌘K list the same entries as before: %s', async (estado) => {
    const idioma = await abrirApp(escritorio, estado);
    for (const [locale, S] of [['en', en], ['es', es]] as const) {
      await idioma(locale);
      expect(menuArchivo(), locale).toEqual((escritorio ? menuDesktop : menuWeb)(S, estado));
      const filas = (await paleta()).filter((f) => !f.startsWith('elementos') && !f.startsWith('objetos'));
      expect(filas, locale).toEqual(filasPaleta(S, estado, escritorio));
    }
    // The first case also imports the whole app: over 5 s on a loaded machine.
  }, 30_000);
});

it('the shortcut map lists the same entries and keys as before (#1097)', () => {
  const filas = ATAJOS.map((a) => `${a.id} ${a.grupo} ${etiqueta(a, false)} ${etiqueta(a, true)}`);
  expect(filas).toEqual([
    'nuevo archivo Ctrl+N ⌘N', 'abrir archivo Ctrl+O ⌘O', 'guardar archivo Ctrl+S ⌘S', 'guardarComo archivo Ctrl+Shift+S ⇧⌘S',
    'imprimir archivo Ctrl+P ⌘P', 'ajustes archivo Ctrl+, ⌘,', 'paleta buscar Ctrl+K ⌘K',
    'modo:modelar modos Ctrl+1 ⌘1', 'modo:simular modos Ctrl+2 ⌘2', 'modo:resultados modos Ctrl+3 ⌘3',
    'ejecutar simulacion Ctrl+Enter ⌘↩', 'cancelar simulacion Esc Esc',
    'paso:arrivals simulacion Alt+1 ⌥1', 'paso:times simulacion Alt+2 ⌥2', 'paso:routes simulacion Alt+3 ⌥3',
    'paso:resources simulacion Alt+4 ⌥4', 'paso:calendars simulacion Alt+5 ⌥5', 'paso:run simulacion Alt+6 ⌥6',
    'reproducir simulacion Space Space',
    'zoomMas lienzo Ctrl++ ⌘+', 'zoomMenos lienzo Ctrl+- ⌘−', 'ajustarVista lienzo Ctrl+0 ⌘0', 'renombrar lienzo F2 F2',
    'deshacer lienzo Ctrl+Z ⌘Z', 'rehacer lienzo Ctrl+Y ⇧⌘Z', 'borrar lienzo Del ⌫', 'seleccionarTodo lienzo Ctrl+A ⌘A',
    'copiar lienzo Ctrl+C ⌘C', 'pegar lienzo Ctrl+V ⌘V', 'lazo lienzo L L', 'mano lienzo H H', 'conectar lienzo C C',
    'editarEtiqueta lienzo E E', 'reemplazar lienzo R R',
    'alinearIzquierda lienzo Alt+Shift+L ⌥⇧L', 'alinearCentro lienzo Alt+Shift+C ⌥⇧C', 'alinearDerecha lienzo Alt+Shift+R ⌥⇧R',
    'alinearArriba lienzo Alt+Shift+T ⌥⇧T', 'alinearMedio lienzo Alt+Shift+M ⌥⇧M', 'alinearAbajo lienzo Alt+Shift+B ⌥⇧B',
    'distribuirHorizontal lienzo Alt+Shift+H ⌥⇧H', 'distribuirVertical lienzo Alt+Shift+V ⌥⇧V',
    'izquierda paneles Ctrl+Shift+L ⇧⌘L', 'derecha paneles Ctrl+Shift+P ⇧⌘P', 'diagramas paneles Ctrl+Shift+D ⇧⌘D',
    'estado paneles Ctrl+Shift+B ⇧⌘B', 'dock paneles Ctrl+J ⌘J', 'irModos paneles F6 F6', 'irPanel paneles Shift+F6 ⇧F6',
  ]);
  for (const S of [en, es]) {
    for (const a of ATAJOS) expect(S.atajos[a.id], a.id).toBeTypeOf('string');
  }
});
