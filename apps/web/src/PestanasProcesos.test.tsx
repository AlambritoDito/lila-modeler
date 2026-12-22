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
