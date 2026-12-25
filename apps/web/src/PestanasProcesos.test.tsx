// @vitest-environment jsdom
/**
 * #791: the Maps menu button of the process tab row, and the map tab — the tab row's side of a map
 * on the canvas. The shell's side (what the canvas shows, the BPMN gating) is in `App.test.tsx`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PestanasProcesos } from './PestanasProcesos';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const PROCESOS = [{ slug: 'check-in', name: 'Check-in' }, { slug: 'billing', name: 'Billing' }];
const MAPAS = [{ id: 'map-b4ck0ff1c3x9', name: 'Back office' }, { id: 'map-h0t3lm4pr00t', name: 'Hotel' }];
type Props = Parameters<typeof PestanasProcesos>[0];
const llamadas = { onCambiar: vi.fn(), onMapa: vi.fn() };
async function pintar(extra: Partial<Props> = {}): Promise<void> {
  const props: Props = {
    procesos: PROCESOS, activo: 0, archivo: 'model.bpmn', deshabilitado: false, origen: null, idRegion: 'diagramas',
    onVolver: vi.fn(), onCambiar: llamadas.onCambiar, onNuevo: vi.fn(), onRenombrar: vi.fn(), onBorrar: vi.fn(), onCerrarProyecto: vi.fn(),
    mapas: MAPAS, mapa: null, onMapa: llamadas.onMapa, ...extra,
  };
  await act(async () => root.render(<PestanasProcesos {...props} />));
}
const botonMapas = (): HTMLButtonElement | undefined => [...container.querySelectorAll('button')].find((b) => b.textContent === T.mapas.boton);
const items = (): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const tecla = async (key: string): Promise<void> => {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
};

describe('PestanasProcesos: the Maps menu button (#791)', () => {
  beforeEach(() => { llamadas.onCambiar.mockReset(); llamadas.onMapa.mockReset(); });

  it('is a menu button at the start of the row; it opens on the first map, arrows move, Esc closes back to the button', async () => {
    await pintar();
    const boton = botonMapas()!;
    expect(container.querySelector('nav')!.firstElementChild!.contains(boton)).toBe(true);
    expect(boton.getAttribute('aria-haspopup')).toBe('menu');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    await act(async () => boton.click());
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[role="menu"]')!.getAttribute('aria-label')).toBe(T.mapas.boton);
    expect(items().map((b) => b.textContent)).toEqual(['Back office', 'Hotel']);
    expect(document.activeElement).toBe(items()[0]);
    await tecla('ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    await tecla('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    await tecla('End');
    expect(document.activeElement).toBe(items()[1]);
    await tecla('Escape');
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(boton);
    expect(llamadas.onMapa).not.toHaveBeenCalled();
  });

  it('choosing a map closes the list and asks for that map', async () => {
    await pintar();
    await act(async () => botonMapas()!.click());
    await act(async () => items()[1]!.click());
    expect(llamadas.onMapa).toHaveBeenCalledWith('map-h0t3lm4pr00t');
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(botonMapas());
  });

  it('with no maps the list says so; a loose diagram (`mapas` undefined) has no Maps entry', async () => {
    await pintar({ mapas: [] });
    await act(async () => botonMapas()!.click());
    expect(items().map((b) => [b.textContent, b.getAttribute('aria-disabled')])).toEqual([[T.mapas.vacio, 'true']]);
    await act(async () => items()[0]!.click());
    expect(llamadas.onMapa).not.toHaveBeenCalled();
    await pintar({ mapas: undefined });
    expect(botonMapas()).toBeUndefined();
  });

  it('a press outside closes the list; File → Open map… (`pedirMapas`) opens it; it is disabled while the app is busy', async () => {
    await pintar();
    await act(async () => botonMapas()!.click());
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    await pintar({ pedirMapas: 1 });
    expect(container.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.activeElement).toBe(items()[0]);
    await pintar({ deshabilitado: true });
    expect(botonMapas()!.disabled).toBe(true);
  });
});

describe('PestanasProcesos: a map on the canvas (#791)', () => {
  beforeEach(() => { llamadas.onCambiar.mockReset(); });

  it('the map tab is the active one; no process tab is current, and the active process tab brings it back', async () => {
    await pintar({ mapa: MAPAS[1]! });
    const actual = container.querySelectorAll('[aria-current="true"]');
    expect([...actual].map((b) => b.textContent)).toEqual([T.mapas.pestana('Hotel')]);
    // Rename and delete belong to the process on the canvas: none while a map is.
    expect(container.querySelector(`button[aria-label="${T.procesos.renombrarProceso('Check-in')}"]`)).toBeNull();
    const checkIn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Check-in')!;
    await act(async () => checkIn.click());
    expect(llamadas.onCambiar).toHaveBeenCalledWith(0);
    // Without a map, a click on the active tab does nothing, as before.
    llamadas.onCambiar.mockReset();
    await pintar({ mapa: null });
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Check-in')!.click());
    expect(llamadas.onCambiar).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-current="true"]')!.textContent).toBe('Check-in');
  });

  it('a one-process repository: behind a map, the process name is the button that brings it back', async () => {
    await pintar({ procesos: [PROCESOS[0]!], mapa: MAPAS[0]! });
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'model.bpmn')!.click());
    expect(llamadas.onCambiar).toHaveBeenCalledWith(0);
    await pintar({ procesos: [PROCESOS[0]!], mapa: null });
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'model.bpmn')).toBe(false);
  });
});

describe('PestanasProcesos: the roles in the delete confirmation (#803)', () => {
  it('one or many, in both languages; no line without roles', async () => {
    expect(T.procesos.confirmarBorrarEnRoles(1, 'Receptionist')).toBe("1 role loses its link to this process's resource pools: Receptionist");
    expect(T.procesos.confirmarBorrarEnRoles(3, 'A, B, C')).toBe("3 roles lose their link to this process's resource pools: A, B, C");
    expect(ES.procesos.confirmarBorrarEnRoles(1, 'A')).toBe('1 rol pierde su vínculo con los pools de recursos de este proceso: A');
    expect(ES.procesos.confirmarBorrarEnRoles(3, 'A, B, C')).toBe('3 roles pierden su vínculo con los pools de recursos de este proceso: A, B, C');
    const parrafos = () => [...container.querySelectorAll('dialog p')].map((p) => p.textContent);
    const pedir = async (): Promise<void> => {
      await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${T.procesos.borrarProceso('Check-in')}"]`)!.click());
    };
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    await pintar({ rolesDeProceso: () => ['Cashier', 'Receptionist'] });
    await pedir();
    expect(parrafos()).toEqual([T.procesos.confirmarBorrar('Check-in'), T.procesos.confirmarBorrarEnRoles(2, 'Cashier, Receptionist')]);
  });
});

describe('PestanasProcesos: a dialog does what it showed, or asks again (#1045)', () => {
  const ALFA = { slug: 'alpha', name: 'Alpha', id: 'process-aaaaaaaaaaaa' };
  const BETA = { slug: 'beta', name: 'Beta', id: 'process-bbbbbbbbbbbb' };
  const GAMMA = { slug: 'gamma', name: 'Gamma', id: 'process-cccccccccccc' };
  const onBorrar = vi.fn();
  const onRenombrar = vi.fn();
  /** What the project holds: name → what the delete lists. */
  const ver = (procesos: Props['procesos'], extra: Partial<Props> & { usos?: readonly string[]; roles?: readonly string[] } = {}): Promise<void> => {
    const { usos = [], roles = [], ...resto } = extra;
    const deBeta = <L,>(lista: L[] | readonly L[]) => (i: number): readonly L[] => (procesos[i]?.name.startsWith('Beta') ? lista : []);
    return pintar({ proyecto: 'p1', procesos, activo: procesos.findIndex((p) => p.name === 'Beta'), usosDeProceso: deBeta(usos), rolesDeProceso: deBeta(roles), onBorrar, onRenombrar, ...resto });
  };
  const dialogo = () => container.querySelector<HTMLDialogElement>('dialog.dialogo-proceso');
  const boton = (texto: string) => [...dialogo()!.querySelectorAll('button')].find((b) => b.textContent === texto)!;
  const pulsar = async (texto: string, detail = 1): Promise<void> => {
    await act(async () => { boton(texto).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); });
  };
  const alerta = () => dialogo()!.querySelector<HTMLElement>('[role="alert"]');
  const abrir = async (etiqueta: string): Promise<void> => { await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${etiqueta}"]`)!.click()); };
  beforeEach(() => {
    onBorrar.mockReset(); onRenombrar.mockReset();
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  });

  it('a list that changed is shown, focused off the button, and goes on the next confirm; the second click of a double click does not count', async () => {
    await ver([ALFA, BETA], { roles: ['Cashier'] });
    await abrir(T.procesos.borrarProceso('Beta'));
    expect(alerta()).toBeNull();
    // As many roles as before, but another one: compared by content, not by number.
    await ver([ALFA, BETA], { roles: ['Receptionist'] });
    await pulsar(T.procesos.borrar);
    expect(onBorrar).not.toHaveBeenCalled();
    expect(alerta()!.textContent).toBe(T.app.confirmarCambio);
    expect(document.activeElement).toBe(alerta());
    expect(document.getElementById(alerta()!.getAttribute('aria-describedby')!)!.textContent).toContain(T.procesos.confirmarBorrarEnRoles(1, 'Receptionist'));
    expect(dialogo()!.textContent).not.toContain('Cashier');
    await pulsar(T.procesos.borrar, 2);
    expect(onBorrar).not.toHaveBeenCalled();
    await pulsar(T.procesos.borrar);
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(1, false);
    expect(dialogo()).toBeNull();
  });

  it('new arrays with the same content, in another order, and other processes moving do not ask twice; Beta goes from where it is now', async () => {
    await ver([ALFA, BETA], { roles: ['A', 'B'], usos: ['M › x', 'N › y'] });
    await abrir(T.procesos.borrarProceso('Beta'));
    await ver([BETA, GAMMA, ALFA], { roles: ['B', 'A'], usos: ['N › y', 'M › x'], activo: 2 });
    await pulsar(T.procesos.borrar);
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(0, false);
    expect(dialogo()).toBeNull();
  });

  it('renamed behind the dialog: it asks again with the new name', async () => {
    await ver([ALFA, BETA]);
    await abrir(T.procesos.borrarProceso('Beta'));
    await ver([ALFA, { ...BETA, name: 'Beta 2' }], { activo: 0 });
    expect(dialogo()!.textContent).toContain(T.procesos.confirmarBorrar('Beta'));
    await pulsar(T.procesos.borrar);
    expect(onBorrar).not.toHaveBeenCalled();
    expect(dialogo()!.textContent).toContain(T.procesos.confirmarBorrar('Beta 2'));
    await pulsar(T.procesos.borrar);
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(1, false);
  });

  it.each([
    ['gone', [ALFA, GAMMA], {}, T.app.confirmarPerdido('Beta')],
    ['another process with its slug and name', [ALFA, { ...BETA, id: 'process-dddddddddddd' }], {}, T.app.confirmarPerdido('Beta')],
    ['the same process in another project', [ALFA, BETA], { proyecto: 'p2' }, T.app.confirmarPerdido('Beta')],
    ['the only process left', [{ slug: 'beta', name: 'Beta' }], {}, T.procesos.soloUno],
  ])('%s: says it and does nothing, on Delete and on Rename', async (_, procesos, extra, texto) => {
    for (const [etiqueta, accion] of [[T.procesos.borrarProceso('Beta'), T.procesos.borrar], [T.procesos.renombrarProceso('Beta'), T.procesos.renombrar]] as const) {
      await ver([ALFA, BETA]);
      await abrir(etiqueta);
      await ver(procesos, extra);
      await pulsar(accion);
      expect(alerta()!.textContent).toBe(texto);
      expect(document.activeElement).toBe(alerta());
      expect([...dialogo()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([T.app.cerrar]);
      await pulsar(T.app.cerrar);
      expect(dialogo()).toBeNull();
    }
    expect(onBorrar).not.toHaveBeenCalled();
    expect(onRenombrar).not.toHaveBeenCalled();
  });

  it('without ids (version 1 and 2) the slug tells the process, also once it is given an id; Rename follows it', async () => {
    const [a, b] = [{ slug: 'constructor', name: 'Alpha' }, { slug: 'beta', name: 'Beta' }];
    await ver([a, b]);
    await abrir(T.procesos.renombrarProceso('Beta'));
    await ver([BETA, { ...a, id: ALFA.id }]);
    await pulsar(T.procesos.renombrar);
    expect(onRenombrar).toHaveBeenCalledExactlyOnceWith(0, 'Beta');
  });

  it('while a file operation holds the app a confirm neither closes the dialog nor deletes', async () => {
    await ver([ALFA, BETA]);
    await abrir(T.procesos.borrarProceso('Beta'));
    await ver([ALFA, BETA], { deshabilitado: true });
    expect(boton(T.procesos.borrar).getAttribute('aria-disabled')).toBe('true');
    await pulsar(T.procesos.borrar);
    expect(onBorrar).not.toHaveBeenCalled();
    expect(dialogo()!.open).toBe(true);
    await ver([ALFA, BETA]);
    await pulsar(T.procesos.borrar);
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(1, false);
  });
});

describe('PestanasProcesos: quality records in the delete confirmation (#1308)', () => {
  const parrafos = () => [...container.querySelectorAll('dialog p')].map((p) => p.textContent);
  const borrar = () => [...container.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === T.procesos.borrar)!;
  const abrir = () => act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${T.procesos.borrarProceso('Check-in')}"]`)!.click());
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  it('shows the lines it is given after the rest, and asks again when they changed', async () => {
    let lineas = ['Named by 1 quality record.'];
    const onBorrar = vi.fn();
    await pintar({ onBorrar, registrosDeProceso: () => lineas });
    await abrir();
    expect(parrafos()).toEqual([T.procesos.confirmarBorrar('Check-in'), 'Named by 1 quality record.']);
    lineas = ['Named by 2 quality records.'];
    await act(async () => borrar().click());
    expect(onBorrar).not.toHaveBeenCalled();
    expect(parrafos()).toContain('Named by 2 quality records.');
    await act(async () => borrar().click());
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(0, false);
  });

  // A real browser turns a repeat that is not prevented into a click of the button with the focus.
  it('an Enter held since the button that opened it does not answer it; a new one does', async () => {
    await pintar({});
    await abrir();
    const enter = (repeat: boolean): boolean => borrar().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    expect(enter(true)).toBe(false);
    expect(enter(false)).toBe(true);
  });

  it('the box of the versions changes the number, and it is one question', async () => {
    const onBorrar = vi.fn();
    await pintar({ onBorrar, versionesDeProceso: () => ['version-a'], registrosDeProceso: (_i, conVersiones) => [conVersiones ? 'Named by 3 quality records.' : 'Named by 1 quality record.'] });
    await abrir();
    expect(parrafos().at(-1)).toBe('Named by 1 quality record.');
    await act(async () => container.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!.click());
    expect(parrafos()).toContain('Named by 3 quality records.');
    expect(parrafos()).not.toContain('Named by 1 quality record.');
    await act(async () => borrar().click());
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(0, true);
  });

  it('none without them', async () => {
    await pintar({ registrosDeProceso: () => [] });
    await abrir();
    expect(parrafos()).toEqual([T.procesos.confirmarBorrar('Check-in')]);
  });
});

describe('PestanasProcesos: the versions in the delete confirmation (#1238)', () => {
  it('starts on the button with the box unticked, asks again when the ids change, and says what was answered', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    const onBorrar = vi.fn();
    const con = (ids: readonly string[]) => pintar({ onBorrar, versionesDeProceso: () => ids });
    const pulsar = (texto: string) => act(async () => { [...container.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === texto)!.click(); });
    const casilla = () => container.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!;
    const abrir = () => act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${T.procesos.borrarProceso('Check-in')}"]`)!.click());

    await con([]);
    await abrir();
    expect(casilla()).toBeNull();
    await pulsar(T.app.cancelar);

    await con(['version-a', 'constructor']);
    await abrir();
    expect([casilla().checked, document.activeElement!.textContent]).toEqual([false, T.procesos.borrar]);
    await act(async () => casilla().click());
    // As many as before, but another one.
    await con(['version-b', 'constructor']);
    await pulsar(T.procesos.borrar);
    expect(onBorrar).not.toHaveBeenCalled();
    expect(casilla().checked).toBe(false);
    await act(async () => casilla().click());
    await pulsar(T.procesos.borrar);
    expect(onBorrar).toHaveBeenCalledExactlyOnceWith(0, true);
  });
});

