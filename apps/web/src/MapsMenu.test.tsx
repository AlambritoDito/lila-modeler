// @vitest-environment jsdom
/**
 * #793: the dialogs of the Maps menu — «New map…» in the list, «Rename…» and «Delete…» on the map
 * tab. What the app does with the answers (the engine operations, the version 3 question, the
 * change state) is in `App.test.tsx`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapsMenu } from './MapsMenu';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
/**
 * jsdom has no modal dialogs: what the browser does. An element of a closed dialog cannot take the
 * focus (React's `autoFocus` runs before `showModal`); `showModal` focuses the first control and
 * `close` gives the focus back to what had it.
 */
const enfocar = HTMLElement.prototype.focus;
let previo: HTMLElement | null = null;
beforeEach(() => {
  HTMLElement.prototype.focus = function (this: HTMLElement, opciones?: FocusOptions) {
    if (this.closest('dialog')?.open === false) return;
    enfocar.call(this, opciones);
  };
  HTMLDialogElement.prototype.showModal = function () {
    previo = document.activeElement as HTMLElement;
    this.open = true;
    this.querySelector<HTMLElement>('input, button')?.focus();
  };
  HTMLDialogElement.prototype.close = function () { this.open = false; previo?.focus(); };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setLocale('en');
  HTMLElement.prototype.focus = enfocar;
});

const MAPAS = [{ id: 'map-b4ck0ff1c3x9', name: 'Back office' }, { id: 'map-h0t3lm4pr00t', name: 'Hotel' }];
type Props = Parameters<typeof MapsMenu>[0];
const llamadas = { onNuevo: vi.fn(), onRenombrar: vi.fn(), onBorrar: vi.fn(), onMapa: vi.fn() };
async function pintar(extra: Partial<Props> = {}): Promise<void> {
  const props: Props = {
    mapas: MAPAS, mapa: null, deshabilitado: false, ...llamadas,
    usos: (id) => (id === 'map-b4ck0ff1c3x9' ? ['Hotel › Back office'] : []), ...extra,
  };
  await act(async () => root.render(<MapsMenu {...props} />));
}
const boton = (texto: string): HTMLButtonElement | undefined => [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === texto);
const porEtiqueta = (etiqueta: string): HTMLButtonElement | null => container.querySelector<HTMLButtonElement>(`button[aria-label="${etiqueta}"]`);
const items = (): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const dialogo = (): HTMLDialogElement | null => container.querySelector<HTMLDialogElement>('dialog.dialogo-mapa');
const entrada = (): HTMLInputElement => dialogo()!.querySelector('input')!;
const aceptar = (): HTMLButtonElement => dialogo()!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const tecla = async (key: string): Promise<void> => {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
};
function teclear(input: HTMLInputElement, valor: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(input, valor); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function enviar(): Promise<void> {
  await act(async () => { aceptar().closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

describe('MapsMenu: New map… (#793)', () => {
  beforeEach(() => { for (const f of Object.values(llamadas)) f.mockReset(); });

  it('is the last entry of the list, reached with the keys; its dialog refuses an empty name or spaces only', async () => {
    await pintar();
    const maps = boton(T.mapas.boton)!;
    maps.focus();
    await tecla('ArrowDown');
    expect(items().map((b) => b.textContent)).toEqual(['Back office', 'Hotel', T.mapas.nuevo]);
    await tecla('End');
    expect(document.activeElement).toBe(items()[2]);
    await act(async () => items()[2]!.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(dialogo()!.open).toBe(true);
    expect(dialogo()!.querySelector('h2')!.textContent).toBe(T.mapas.tituloNuevo);
    expect(entrada().value).toBe('');
    expect(document.activeElement).toBe(entrada());
    expect(aceptar().disabled).toBe(true);
    teclear(entrada(), '   ');
    expect(aceptar().disabled).toBe(true);
    // Enter in the field submits the form: refused too.
    await enviar();
    expect(llamadas.onNuevo).not.toHaveBeenCalled();
    expect(dialogo()!.open).toBe(true);

    teclear(entrada(), '  Overview ');
    expect(aceptar().disabled).toBe(false);
    await enviar();
    expect(llamadas.onNuevo).toHaveBeenCalledExactlyOnceWith('Overview');
    expect(dialogo()).toBeNull();
    // Focus back on the Maps button.
    expect(document.activeElement).toBe(maps);
  });

  it('with no maps the list still offers it; Cancel and Esc change nothing', async () => {
    await pintar({ mapas: [] });
    await act(async () => boton(T.mapas.boton)!.click());
    expect(items().map((b) => [b.textContent, b.getAttribute('aria-disabled')])).toEqual([[T.mapas.vacio, 'true'], [T.mapas.nuevo, null]]);
    await act(async () => items()[1]!.click());
    teclear(entrada(), 'Overview');
    await act(async () => boton(T.app.cancelar)!.click());
    expect(dialogo()).toBeNull();
    await act(async () => boton(T.mapas.boton)!.click());
    await act(async () => items()[1]!.click());
    await act(async () => { dialogo()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(llamadas.onNuevo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(boton(T.mapas.boton));
  });

  it('without the handler (a loose diagram, the #791 shell) there is no New map entry and no ✎/✕ on the map tab', async () => {
    await pintar({ onNuevo: undefined, onRenombrar: undefined, onBorrar: undefined, mapa: MAPAS[1]! });
    await act(async () => boton(T.mapas.boton)!.click());
    expect(items().map((b) => b.textContent)).toEqual(['Back office', 'Hotel']);
    expect(porEtiqueta(T.mapas.renombrarMapa('Hotel'))).toBeNull();
    expect(porEtiqueta(T.mapas.borrarMapa('Hotel'))).toBeNull();
  });
});

describe('MapsMenu: Rename… and Delete… on the map tab (#793)', () => {
  beforeEach(() => { for (const f of Object.values(llamadas)) f.mockReset(); });

  it('Rename starts from the current name, refuses an empty one and gives the trimmed new one', async () => {
    await pintar({ mapa: MAPAS[1]! });
    const lapiz = porEtiqueta(T.mapas.renombrarMapa('Hotel'))!;
    expect(lapiz.title).toBe(T.mapas.renombrar);
    lapiz.focus();
    await act(async () => lapiz.click());
    expect(dialogo()!.querySelector('h2')!.textContent).toBe(T.mapas.tituloRenombrar);
    expect(entrada().value).toBe('Hotel');
    teclear(entrada(), ' ');
    expect(aceptar().disabled).toBe(true);
    teclear(entrada(), 'Hotel 2027 ');
    await enviar();
    expect(llamadas.onRenombrar).toHaveBeenCalledExactlyOnceWith('map-h0t3lm4pr00t', 'Hotel 2027');
    expect(document.activeElement).toBe(lapiz);
  });

  it('Delete of an untargeted map is a plain confirmation; Cancel changes nothing', async () => {
    await pintar({ mapa: MAPAS[1]! });
    await act(async () => porEtiqueta(T.mapas.borrarMapa('Hotel'))!.click());
    expect(dialogo()!.querySelector('h2')!.textContent).toBe(T.mapas.tituloBorrar);
    expect(dialogo()!.querySelector('p')!.textContent).toBe(T.mapas.confirmarBorrar('Hotel'));
    expect(dialogo()!.querySelector('ul')).toBeNull();
    expect(dialogo()!.textContent).not.toContain(T.mapas.confirmarBorrarUsos);
    await act(async () => boton(T.app.cancelar)!.click());
    expect(llamadas.onBorrar).not.toHaveBeenCalled();
    await act(async () => porEtiqueta(T.mapas.borrarMapa('Hotel'))!.click());
    await act(async () => aceptar().click());
    expect(llamadas.onBorrar).toHaveBeenCalledExactlyOnceWith('map-h0t3lm4pr00t');
    // The tab goes with the map: focus on the Maps button.
    expect(document.activeElement).toBe(boton(T.mapas.boton));
  });

  it('Delete of a map other maps target lists their nodes and says they become placeholders', async () => {
    await pintar({ mapa: MAPAS[0]! });
    await act(async () => porEtiqueta(T.mapas.borrarMapa('Back office'))!.click());
    expect(dialogo()!.textContent).toContain(T.mapas.confirmarBorrarUsos);
    expect([...dialogo()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Hotel › Back office']);
    await act(async () => aceptar().click());
    expect(llamadas.onBorrar).toHaveBeenCalledExactlyOnceWith('map-b4ck0ff1c3x9');
  });

  it('#1045: nodes that changed behind the confirmation are shown and asked again; the same ones in another order are not', async () => {
    await pintar({ mapa: MAPAS[0]!, usos: () => ['Hotel › A', 'Hotel › B'] });
    await act(async () => porEtiqueta(T.mapas.borrarMapa('Back office'))!.click());
    // The canvas went back to a process and the maps moved: the map asked for is still the one.
    await pintar({ mapa: null, mapas: [MAPAS[1]!, MAPAS[0]!], usos: (id) => (id === MAPAS[0]!.id ? ['Hotel › B', 'Hotel › C'] : []) });
    await act(async () => aceptar().click());
    expect(llamadas.onBorrar).not.toHaveBeenCalled();
    const alerta = dialogo()!.querySelector('[role="alert"]')!;
    expect(alerta.textContent).toBe(T.app.confirmarCambio);
    expect(document.activeElement).toBe(alerta);
    expect([...dialogo()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Hotel › B', 'Hotel › C']);
    await pintar({ mapa: null, usos: () => ['Hotel › C', 'Hotel › B'] });
    await act(async () => aceptar().click());
    expect(llamadas.onBorrar).toHaveBeenCalledExactlyOnceWith(MAPAS[0]!.id);
  });

  it.each([['gone', { mapas: [MAPAS[1]!] }], ['of another project', { proyecto: 'p2' }]])('#1045: a map %s: Delete and Rename say it and do nothing', async (_, extra) => {
    for (const etiqueta of [T.mapas.borrarMapa('Back office'), T.mapas.renombrarMapa('Back office')]) {
      await pintar({ mapa: MAPAS[0]! });
      await act(async () => porEtiqueta(etiqueta)!.click());
      await pintar({ mapa: null, ...extra });
      await act(async () => aceptar().click());
      expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(T.app.confirmarPerdido('Back office'));
      expect([...dialogo()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([T.app.cerrar]);
      await act(async () => boton(T.app.cerrar)!.click());
      expect(dialogo()).toBeNull();
    }
    expect(llamadas.onBorrar).not.toHaveBeenCalled();
    expect(llamadas.onRenombrar).not.toHaveBeenCalled();
  });

  it('reads in Spanish', async () => {
    setLocale('es');
    await pintar({ mapa: MAPAS[0]! });
    expect(porEtiqueta(es.mapas.borrarMapa('Back office'))).not.toBeNull();
    await act(async () => porEtiqueta(es.mapas.borrarMapa('Back office'))!.click());
    expect(dialogo()!.querySelector('h2')!.textContent).toBe(es.mapas.tituloBorrar);
    expect(dialogo()!.textContent).toContain(es.mapas.confirmarBorrarUsos);
    expect(boton(es.mapas.borrar)).toBeDefined();
  });
});

describe('MapsMenu: the kind of a map (#1165)', () => {
  const CON_CLASES = [{ ...MAPAS[0]!, kind: 'documents' }, MAPAS[1]!, { id: 'map-x', name: 'Odd', kind: 'constructor' }];
  const abrir = async (): Promise<void> => { await act(async () => boton(T.mapas.boton)!.click()); };
  const clase = (): HTMLSelectElement | null => dialogo()!.querySelector('select');

  it('lists the kind beside each name, an unknown one in quotes; in ES too', async () => {
    await pintar({ mapas: CON_CLASES });
    await abrir();
    expect(items().slice(0, 3).map((b) => b.textContent)).toEqual(['Back office Document map', 'Hotel Process map', 'Odd «constructor»']);
    await act(async () => setLocale('es'));
    expect(items()[0]!.textContent).toBe('Back office Mapa de documentos');
    expect(items()[1]!.textContent).toBe('Hotel Mapa de procesos');
  });

  it('«New map» asks the kind, a process map by default, only when the shell takes it', async () => {
    await pintar();
    await abrir();
    await act(async () => boton(T.mapas.nuevo)!.click());
    expect(clase()).toBeNull();
    await act(async () => boton(T.app.cancelar)!.click());
    await pintar({ elegirTipo: true });
    await abrir();
    await act(async () => boton(T.mapas.nuevo)!.click());
    expect(clase()!.value).toBe('');
    expect([...clase()!.options].map((o) => o.textContent)).toEqual(['Process map', 'Document map', 'Application map', 'Product map', 'Data map']);
    teclear(entrada(), 'Rooms');
    await enviar();
    expect(llamadas.onNuevo).toHaveBeenLastCalledWith('Rooms');
    await abrir();
    await act(async () => boton(T.mapas.nuevo)!.click());
    teclear(entrada(), 'Docs');
    await act(async () => { clase()!.value = 'documents'; clase()!.dispatchEvent(new Event('change', { bubbles: true })); });
    await enviar();
    expect(llamadas.onNuevo).toHaveBeenLastCalledWith('Docs', 'documents');
  });
});
