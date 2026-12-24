// @vitest-environment jsdom
/**
 * `DESKTOP` en `App.tsx` (`typeof window.lila !== 'undefined'`) se lee una sola vez, al cargar el
 * módulo — no en cada render — así que la única forma de ejercitar sus dos ramas en la misma
 * corrida es una instancia de módulo fresca por rama: `vi.resetModules()` más un `import('./App')`
 * dinámico, después de poner o borrar `window.lila`. Va en su propio archivo para no tocar el
 * módulo que `App.test.tsx` ya tiene cargado (QA de la ronda 1 de #392, should-fix: nada probaba
 * que la marca de la cabecera se calla en Electron).
 *
 * El montaje reutiliza el mismo bloque de `vi.mock` que `App.test.tsx` —lienzo, panel de
 * propiedades, panel de escenario, resultados, simulación— porque es el que ya demostró que basta
 * para montar `App` bajo jsdom sin bpmn-js de verdad; `./Bienvenida` se suma aquí porque en
 * Electron `pendingOpenPath()` resuelve a `null` y eso abre el overlay de bienvenida, que no hace
 * falta renderizar para esta prueba.
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Modelador } from './Modeler';
import { newModelXml } from './project';
import type { ProjectSessionStore } from './store/ProjectStore';
import { en as T } from './strings.en';
import { atajoPorId, etiqueta } from './atajos';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate } from '../../desktop/src/menu';
import { desktopStrings } from '../../desktop/src/strings';
import { hotelWithMapsDocument } from './maps.fixture';
import { processesOf, withProcesses } from '@lila-modeler/engine/project';
import { sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';

vi.mock('./simulationGate', () => ({ prepareSimulation: vi.fn() }));
vi.mock('./simulationClient', () => ({ runInWorker: vi.fn() }));
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));
vi.mock('./ResultsView', () => ({ ResultsView: () => null }));
vi.mock('./PropertiesPanel', async (real) => ({ ...(await real<object>()), PanelPropiedades: () => null }));
vi.mock('./ScenarioPanel', () => ({ problemasEscenario: () => [], ScenarioPanel: () => null }));
vi.mock('./Bienvenida', () => ({ Bienvenida: () => null }));
vi.mock('./Modeler', () => ({
  Lienzo: ({ onListo }: { onListo: (modelo: Modelador) => void }) => {
    useEffect(() => {
      onListo({
        // #411: the new desktop menu's "Save project"/"Save as" go through here
        // (`App.tsx`'s `snapshot()` → `modelador.exportar` → `parseBpmn`), so a real XML is
        // needed instead of the `undefined` an unimplemented `vi.fn()` returns.
        exportar: vi.fn().mockResolvedValue(newModelXml()), abrir: vi.fn().mockResolvedValue({ warnings: [] }), cuellos: vi.fn(), ajustar: vi.fn(), zoom: vi.fn(),
        repintar: vi.fn(), validacion: vi.fn(), seleccionar: vi.fn(), simulacionTokens: vi.fn(),
        suscribir: () => () => {},
        servicios: {
          modeling: { createShape: vi.fn() },
          elementFactory: { createShape: vi.fn(), createParticipantShape: vi.fn() },
          canvas: { viewbox: () => ({ x: 0, y: 0, width: 800, height: 400 }), getRootElement: () => 'raiz', scrollToElement: vi.fn() },
          create: { start: vi.fn() },
          directEditing: { activate: vi.fn() },
          elementRegistry: { filter: () => [] },
          rules: { allowed: () => true },
        },
      } as unknown as Modelador);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div>Modelo montado</div>;
  },
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  delete (window as unknown as { lila?: unknown }).lila;
  vi.unstubAllGlobals();
  localStorage.clear();
});

/**
 * `sessionOverrides` (#411) is the only thing the desktop File dropdown adds to this mount:
 * `openRecent`, for the tests that open a recent from the menu. The rest of the fields are the
 * ones `App.identidad.test.tsx` already needed.
 */
async function montarApp(sessionOverrides: Record<string, unknown> = {}): Promise<{ contenedor: HTMLDivElement; session: ProjectSessionStore }> {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const { App } = await import('./App');
  const session = {
    openProject: vi.fn().mockResolvedValue(null),
    createProject: vi.fn(async (doc: unknown) => doc),
    saveProject: vi.fn(async (doc: unknown) => doc),
    setDirty: vi.fn(),
    putProcess: vi.fn(async () => {}),
    ...sessionOverrides,
  } as unknown as ProjectSessionStore;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<App store={session} />); });
  return { contenedor: container, session };
}

/**
 * `<details>`'s `toggle` is real HTML, not a React event: the standard itself queues it (`queue a
 * task`, `setTimeout(0)` in jsdom) instead of firing it in the same turn as the click — so a test
 * that depends on `onToggle` (recents, click-outside) has to yield a tick.
 */
async function tick(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Minimal desktop bridge: what `App.tsx` calls at startup, plus `listRecents` (its mock,
 * returned so the recents tests can assert on it without going through `window.lila`). */
function puenteEscritorio(recientes: readonly { dir: string; name: string; openedAt: string }[] = []) {
  const listRecents = vi.fn().mockResolvedValue(recientes);
  const onMenu = vi.fn((_cb: (accion: unknown) => void) => () => {});
  (window as unknown as { lila: unknown }).lila = {
    readSettings: vi.fn().mockResolvedValue({}),
    writeSettings: vi.fn().mockResolvedValue(undefined),
    onMenu,
    onOpenPath: vi.fn(() => () => {}),
    pendingOpenPath: vi.fn().mockResolvedValue(null),
    listRecents,
  };
  return { listRecents, onMenu };
}

it('en la web (sin `window.lila`), la marca del producto se enseña junto al icono', async () => {
  vi.resetModules();
  const { contenedor } = await montarApp();
  const producto = contenedor.querySelector('.identidad .producto');
  expect(producto).not.toBeNull();
  expect(producto?.textContent).toBe(T.app.marca);
});

it('en Electron (`window.lila` presente) la marca se calla: ya la lleva la barra de título del SO', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  expect(contenedor.querySelector('.identidad .producto')).toBeNull();
  // El icono se queda: solo el texto del producto se calla.
  expect(contenedor.querySelector('.identidad .logo')).not.toBeNull();
});

// ---------- desktop File menu (#411) ----------

it('en Electron, el desplegable Archivo se pinta en la barra con el mismo texto que el menú nativo', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  const menu = contenedor.querySelector('.menu-archivo');
  expect(menu).not.toBeNull();
  const acciones = [...menu!.querySelectorAll('button')].map((b) => b.textContent);
  expect(acciones).toEqual(expect.arrayContaining([
    T.app.menuEscritorio.nuevoProyecto, T.app.menuEscritorio.abrirProyecto, T.app.menuEscritorio.abrirProyectoArchivo,
    T.app.menuEscritorio.importarBpmn, T.app.menuEscritorio.guardarProyecto, T.app.menuEscritorio.guardarComo, T.app.menuEscritorio.guardarComoCarpeta,
    T.app.acercaDe,
  ]));
  // Export .bpmn is web-only (`bpmnFilesEnabled` is false here).
  expect(acciones).not.toContain(T.app.exportarBpmn);
});

/**
 * One entry per test, each with its own mount (#411): chaining them in a single one — New, then
 * Open, then Save — trips the same `projectAction`/`guardar` guards `App.test.tsx` already covers
 * (a dirty document, `ioLock`…), and those aren't what this file tests. All that matters here is
 * that each desktop dropdown button reaches the same function as its native-menu equivalent
 * (`ejecutar`/`projectAction`/`guardar`, already thoroughly tested in `App.test.tsx`).
 */
it('«Nuevo proyecto» crea el proyecto, como el menú nativo', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor, session } = await montarApp();
  const boton = [...contenedor.querySelectorAll('.menu-archivo button')].find((b) => b.textContent === T.app.menuEscritorio.nuevoProyecto) as HTMLButtonElement;
  await act(async () => { boton.click(); });
  expect(session.createProject).toHaveBeenCalledOnce();
});
it('«Abrir proyecto…» abre el selector nativo, como el menú nativo', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor, session } = await montarApp();
  const boton = [...contenedor.querySelectorAll('.menu-archivo button')].find((b) => b.textContent === T.app.menuEscritorio.abrirProyecto) as HTMLButtonElement;
  await act(async () => { boton.click(); });
  expect(session.openProject).toHaveBeenCalledOnce();
});
it('«Guardar proyecto» guarda, como el menú nativo', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor, session } = await montarApp();
  const boton = [...contenedor.querySelectorAll('.menu-archivo button')].find((b) => b.textContent === T.app.menuEscritorio.guardarProyecto) as HTMLButtonElement;
  await act(async () => { boton.click(); });
  expect(session.saveProject).toHaveBeenCalledOnce();
});

it('«Abrir reciente» pide los recientes al puente al abrirse y abre uno al pulsarlo', async () => {
  const { listRecents } = puenteEscritorio([
    { dir: '/p/uno', name: 'Uno', openedAt: new Date().toISOString() },
    { dir: '/p/dos', name: 'Dos', openedAt: new Date().toISOString() },
  ]);
  vi.resetModules();
  const openRecent = vi.fn().mockResolvedValue(null);
  const { contenedor } = await montarApp({ openRecent });
  const menu = contenedor.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  expect(listRecents).toHaveBeenCalledOnce();
  const submenu = menu.querySelector<HTMLDetailsElement>('.menu-archivo-reciente')!;
  await act(async () => { submenu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  // Opening "Open recent" only opens THAT submenu: a click on its `<summary>` must not close the
  // whole File dropdown (found via a real-Chrome CDP check, not caught by jsdom alone).
  expect(menu.open).toBe(true);
  const items = [...submenu.querySelectorAll('div button')];
  expect(items.map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Uno'), expect.stringContaining('Dos'), expect.stringContaining('/p/uno')]));
  await act(async () => { (items.find((b) => b.textContent?.includes('Uno')) as HTMLButtonElement).click(); });
  expect(openRecent).toHaveBeenCalledWith('/p/uno', undefined);
  // Clicking an entry closes the whole dropdown, not just the submenu (the wrapper's `onClick`).
  expect(menu.open).toBe(false);
});

it('«Abrir reciente» enseña una entrada deshabilitada cuando el puente no trae ninguno', async () => {
  puenteEscritorio([]);
  vi.resetModules();
  const { contenedor } = await montarApp();
  const menu = contenedor.querySelector<HTMLDetailsElement>('.menu-archivo')!;
  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  const submenu = menu.querySelector<HTMLDetailsElement>('.menu-archivo-reciente')!;
  await act(async () => { submenu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  const vacio = submenu.querySelector('button')!;
  expect(vacio.textContent).toBe(T.app.menuEscritorio.ninguno);
  expect(vacio.disabled).toBe(true);
});

it('el menú Archivo de escritorio se cierra con Esc y con un clic fuera', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  const menu = contenedor.querySelector<HTMLDetailsElement>('.menu-archivo')!;

  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  expect(menu.open).toBe(true);
  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(menu.open).toBe(false);

  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  expect(menu.open).toBe(true);
  await act(async () => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(menu.open).toBe(false);

  // A click INSIDE the dropdown (here, "Open recent"'s summary) doesn't count as outside.
  await act(async () => { menu.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await tick();
  expect(menu.open).toBe(true);
  await act(async () => { menu.querySelector('.menu-archivo-reciente summary')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(menu.open).toBe(true);
});

// ---------- shortcut map in the desktop app (#413) ----------

it('in Electron ⌘K and ⌘1 belong to the native menu: the keyboard leaves them, onMenu({ atajo }) runs them', async () => {
  const { onMenu } = puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  const activo = () => contenedor.querySelector('.modo.activo')?.textContent;
  const pulsar = async (init: KeyboardEventInit): Promise<boolean> => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    await act(async () => { document.body.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  expect(activo()).toBe(T.app.modos.modelar);
  expect(await pulsar({ key: 'k', metaKey: true })).toBe(false);
  expect(await pulsar({ key: '2', code: 'Digit2', metaKey: true })).toBe(false);
  expect(activo()).toBe(T.app.modos.modelar);
  const menu = onMenu.mock.calls[0]![0];
  await act(async () => menu({ atajo: 'modo:simular' }));
  expect(activo()).toBe(T.app.modos.simular);
  await act(async () => menu({ atajo: 'no-existe' }));
  await act(async () => menu({ atajo: 'toString' }));
  expect(activo()).toBe(T.app.modos.simular);
  // Not behind an open dialog either (QA of #436, S2).
  await act(async () => menu('ajustes'));
  expect(contenedor.querySelector<HTMLDialogElement>('dialog.ajustes')!.open).toBe(true);
  await act(async () => menu({ atajo: 'modo:resultados' }));
  expect(activo()).toBe(T.app.modos.simular);
  await act(async () => contenedor.querySelector<HTMLDialogElement>('dialog.ajustes')!.close());
  // The panel keys have no menu item: the keyboard keeps them in the desktop app too.
  expect(await pulsar({ key: 'P', metaKey: true, shiftKey: true })).toBe(true);
  expect(contenedor.querySelector('.app')!.classList.contains('sin-panel')).toBe(true);
});

it('in Electron the New and ⚙ tooltips show the native menu key', async () => {
  puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  const nuevo = [...contenedor.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.app.menuEscritorio.nuevoProyecto)!;
  expect(nuevo.title).toContain(`(${etiqueta(atajoPorId('nuevo'), false)})`);
  expect(contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.app.ajustes}"]`)!.title).toContain(`(${etiqueta(atajoPorId('ajustes'), false)})`);
});

it('in Electron each mode tab names its ⌘1…⌘3 key in its title; on the web, where the keys are the browser\'s, none does (#442)', async () => {
  vi.resetModules();
  const web = await montarApp();
  expect([...web.contenedor.querySelectorAll<HTMLButtonElement>('.modos .modo')].map((b) => b.title)).toEqual(['', '', '']);
  await act(async () => root!.unmount());
  web.contenedor.remove();

  puenteEscritorio();
  vi.resetModules();
  const { contenedor } = await montarApp();
  expect([...contenedor.querySelectorAll<HTMLButtonElement>('.modos .modo')].map((b) => b.title)).toEqual([
    `${T.app.modos.modelar} (${etiqueta(atajoPorId('modo:modelar'), false)})`,
    `${T.app.modos.simular} (${etiqueta(atajoPorId('modo:simular'), false)})`,
    `${T.app.modos.resultados} (${etiqueta(atajoPorId('modo:resultados'), false)})`,
  ]);
  // The visible text, and so the accessible name, stays the mode's alone.
  expect(contenedor.querySelector('.modos .modo')!.textContent).toBe(T.app.modos.modelar);
});

/**
 * #994: what the desktop window's File menu has, the menu bar has. Every entry of the window's menu
 * must be found by the same name in the native menu, or be listed here with the reason it is not, so
 * a new entry cannot be forgotten in silence.
 */
const SOLO_EN_LA_VENTANA: ReadonlyArray<readonly [entry: string, why: string]> = [];

it.each(['en', 'es'] as const)('every entry of the desktop File menu is in the native menu, and Open map… opens the list (%s, #994)', async (idioma) => {
  const puente = puenteEscritorio();
  vi.resetModules();
  const { setLocale } = await import('./i18n');
  const { contenedor } = await montarApp({ openProject: vi.fn().mockResolvedValue(await hotelWithMapsDocument()), occupiedSlugs: () => [] });
  const botones = (): HTMLElement[] => [...contenedor.querySelectorAll<HTMLElement>('.menu-archivo > div button, .menu-archivo > div summary')];
  await act(async () => { botones().find((b) => b.textContent === T.app.menuEscritorio.abrirProyecto)!.click(); });
  await vi.waitFor(async () => { await tick(); expect(botones().map((b) => b.textContent)).toContain(T.mapas.abrirElMapa); });
  await act(async () => setLocale(idioma));

  const S = desktopStrings(idioma);
  const planas = (items: MenuItemConstructorOptions[]): string[] =>
    items.flatMap((i) => [i.label ?? '', ...(Array.isArray(i.submenu) ? planas(i.submenu) : [])]);
  const nativo = planas(menuTemplate([], 'darwin', () => {}, S, { estado: { catalog: true, loose: false, undoCatalog: true, map: false, maps: true } }));
  const ventana = botones().map((b) => b.textContent!);
  // The whole menu was read: a project with maps shows every entry.
  expect(ventana).toContain(S.menu.abrirElMapa);
  const fuera = SOLO_EN_LA_VENTANA.map(([entry]) => entry);
  expect(ventana.filter((rotulo) => !nativo.includes(rotulo))).toEqual(fuera);

  const enviar = puente.onMenu.mock.calls.at(-1)![0];
  await act(async () => { enviar('mapas'); });
  await tick();
  expect(contenedor.querySelector('.mapas-lista')).not.toBeNull();
  setLocale('en');
});

it('a cancelled save dialog says no SIPOC was exported, and drops the notice of the export before (#1015)', async () => {
  puenteEscritorio();
  const exportar = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
  Object.assign((window as unknown as { lila: object }).lila, { exportar });
  vi.resetModules();
  const hotel = await sipocHotelRepository();
  // A data object outside the canvas process: a saved CSV says it leaves it out.
  const doc = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug !== 'billing' ? p : { ...p, model: { ...p.model,
    xml: p.model.xml.replace('</bpmn:process>', '<bpmn:dataObjectReference id="Datos"/></bpmn:process>') } })), { repository: true });
  const { contenedor } = await montarApp({ openProject: vi.fn().mockResolvedValue(doc) });
  const boton = (texto: string): HTMLButtonElement => [...contenedor.querySelectorAll('button')].find((b) => b.textContent === texto)!;
  await act(async () => { boton(T.app.menuEscritorio.abrirProyecto).click(); });
  await act(async () => { boton(T.sipoc.abrir).click(); });
  const vista = (): HTMLDialogElement => contenedor.querySelector<HTMLDialogElement>('dialog.sipoc')!;
  await vi.waitFor(() => { expect(vista().querySelector('select')!.options.length).toBeGreaterThan(1); });
  await act(async () => {
    const select = vista().querySelector('select')!;
    select.value = 'billing';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await vi.waitFor(() => { expect(boton(T.sipoc.exportarCsv).disabled).toBe(false); });
  const aviso = (): string => vista().querySelector('.sipoc-aviso')!.textContent!;
  const exportarCsv = async (veces: number): Promise<void> => {
    await act(async () => { boton(T.sipoc.exportarCsv).click(); });
    await vi.waitFor(() => { expect(exportar).toHaveBeenCalledTimes(veces); });
    await tick();
  };

  await exportarCsv(1);
  expect(aviso()).toBe('');
  exportar.mockResolvedValueOnce('/p/billing.csv');
  await exportarCsv(2);
  expect(aviso()).toBe(T.sipoc.csvOmite(T.sipoc.csvDatos('Billing (1)')));
  await exportarCsv(3);
  expect(aviso()).toBe('');
});

it('the impact report saves through the native dialog, and a cancelled one says nothing (#1016)', async () => {
  puenteEscritorio();
  const exportar = vi.fn<(que: unknown) => Promise<string | null>>().mockResolvedValue(null);
  Object.assign((window as unknown as { lila: object }).lila, { exportar });
  vi.resetModules();
  const hotel = await sipocHotelRepository();
  const { contenedor } = await montarApp({ openProject: vi.fn().mockResolvedValue(hotel) });
  const boton = (texto: string): HTMLButtonElement => [...contenedor.querySelectorAll('button')].find((b) => b.textContent === texto)!;
  await act(async () => { boton(T.app.menuEscritorio.abrirProyecto).click(); });
  await act(async () => { boton(T.fichaProceso.abrir).click(); });
  await vi.waitFor(() => { expect(boton(T.impacto.abrir).disabled).toBe(false); });
  await act(async () => { boton(T.impacto.abrir).click(); });
  const vista = (): HTMLDialogElement => contenedor.querySelector<HTMLDialogElement>('dialog.impacto')!;
  await vi.waitFor(() => { expect(vista().querySelector('[data-seccion="maps"]')).not.toBeNull(); });
  const exportarCsv = async (veces: number): Promise<void> => {
    await act(async () => { [...vista().querySelectorAll('button')].find((b) => b.textContent === T.sipoc.exportarCsv)!.click(); });
    await vi.waitFor(() => { expect(exportar).toHaveBeenCalledTimes(veces); });
    await tick();
  };
  const aviso = (): string => vista().querySelector('.impacto-aviso')!.textContent!;

  await exportarCsv(1);
  expect(aviso()).toBe('');
  expect(exportar.mock.calls[0]![0]).toMatchObject({ tipo: 'csv' });
});
