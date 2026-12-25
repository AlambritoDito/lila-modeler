// @vitest-environment jsdom
/** #1166: the picker of several objects, on its props alone. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogObject } from '@lila-modeler/engine/project';
import { setLocale } from '../i18n';
import { FILAS, MAXIMO, SelectorVarios } from './SelectorVarios';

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
  setLocale('en');
});

const sistema = (id: string, name: string): CatalogObject => ({ type: 'system', id, name, revision: 1 });
const muchos = (n: number): CatalogObject[] => Array.from({ length: n }, (_, i) => sistema(`system-${String(i).padStart(12, '0')}`, `System ${String(i).padStart(4, '0')}`));

const onColocar = vi.fn<(ids: readonly string[]) => string | null>();
const onCerrar = vi.fn();
const creados = vi.fn();
beforeEach(() => { onColocar.mockReset().mockReturnValue(null); onCerrar.mockReset(); creados.mockReset(); });

/** The picker over a catalog that keeps what it creates, as the shell's. */
function Mesa({ inicial, enElMapa }: { inicial: CatalogObject[]; enElMapa: string[] }): React.JSX.Element {
  const [objetos, setObjetos] = useState(inicial);
  return <SelectorVarios tipo="system" enElMapa={new Set(enElMapa)} onColocar={onColocar} onCerrar={onCerrar}
    catalogo={{ objetos, crear: async (tipo, nombre) => {
      creados(tipo, nombre);
      const objeto = sistema('system-newnewnewnew', nombre);
      setObjetos((antes) => [...antes, objeto]);
      return objeto;
    } }} />;
}

const montar = (inicial: CatalogObject[], enElMapa: string[] = []) => act(async () => root.render(<Mesa inicial={inicial} enElMapa={enElMapa} />));
const busqueda = () => container.querySelector('input')!;
const lista = () => container.querySelector('[role="listbox"]')!;
const opciones = () => [...container.querySelectorAll<HTMLLIElement>('[role="option"]')];
const estado = () => container.querySelector('[role="status"]')!.textContent;
const tecla = async (el: Element, key: string): Promise<void> => { await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); };
const escribir = async (texto: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(busqueda(), texto);
    busqueda().dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('SelectorVarios', () => {
  it('lists only its type, marks those on the map and tells equal names apart', async () => {
    await montar([sistema('constructor', 'PMS'), sistema('system-bbbbbbbbbbbb', 'PMS'), sistema('__proto__', 'Till'), { type: 'person', id: 'person-ana', name: 'Ana', revision: 1 } as CatalogObject], ['constructor']);
    expect(lista().getAttribute('aria-multiselectable')).toBe('true');
    expect(document.activeElement).toBe(busqueda());
    expect(opciones().map((o) => o.textContent)).toEqual(['PMS (constructor) · on the map', 'PMS (system-bbbbbbbbbbbb)', 'Till']);
  });

  it('by keyboard: search, down to the list, Space toggles, Enter confirms in name order, Esc leaves', async () => {
    await montar([sistema('system-aaaaaaaaaaaa', 'Alpha'), sistema('constructor', 'Beta')], ['constructor']);
    await tecla(busqueda(), 'Enter');
    expect(onColocar).not.toHaveBeenCalled();
    await tecla(busqueda(), 'ArrowDown');
    expect(document.activeElement).toBe(lista());
    await tecla(lista(), 'ArrowDown');
    await tecla(lista(), ' ');
    await tecla(lista(), 'ArrowUp');
    await tecla(lista(), ' ');
    await tecla(lista(), ' ');
    await tecla(lista(), ' ');
    expect(estado()).toBe('2 of 200 chosen');
    expect(opciones().map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'true']);
    expect(lista().getAttribute('aria-activedescendant')).toBe(opciones()[0]!.id);
    await tecla(lista(), 'Enter');
    expect(onColocar).toHaveBeenCalledExactlyOnceWith(['system-aaaaaaaaaaaa', 'constructor']);
    await tecla(lista(), 'Escape');
    expect(onCerrar).toHaveBeenCalledOnce();
  });

  it(`refuses the ${MAXIMO + 1}st choice with a message, and keeps a refusal of the canvas`, async () => {
    await montar(muchos(MAXIMO + 50));
    // One render per click.
    for (let i = 0; i < MAXIMO; i++) await act(async () => opciones()[i]!.click());
    expect(estado()).toBe('200 of 200 chosen');
    await act(async () => opciones()[MAXIMO]!.click());
    expect(opciones()[MAXIMO]!.getAttribute('aria-selected')).toBe('false');
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('No more than 200 objects at once.');
    onColocar.mockReturnValue('nothing was placed');
    await tecla(lista(), 'Enter');
    expect(onColocar.mock.calls[0]![0]).toHaveLength(MAXIMO);
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('nothing was placed');
  }, 30000);

  it('draws a bounded number of rows and says how many more there are', async () => {
    await montar(muchos(FILAS + 3));
    expect(opciones()).toHaveLength(FILAS);
    expect(container.textContent).toContain('3 more: type to narrow the list');
  });

  it('creates as the other pickers do: no «Create» for a name that exists, and the new object is chosen', async () => {
    await montar([sistema('system-aaaaaaaaaaaa', 'Payment gateway')]);
    await escribir('  PAYMENT gateway ');
    expect(container.querySelector('.crear')).toBeNull();
    await escribir('Booking portal');
    expect(container.querySelector('.crear')!.textContent).toBe('Create «Booking portal»');
    await act(async () => container.querySelector<HTMLButtonElement>('.crear')!.click());
    expect(creados).toHaveBeenCalledExactlyOnceWith('system', 'Booking portal');
    expect(estado()).toBe('1 of 200 chosen');
    expect(opciones().map((o) => [o.textContent, o.getAttribute('aria-selected')])).toEqual([['Booking portal', 'true'], ['Payment gateway', 'false']]);
    expect(onColocar).not.toHaveBeenCalled();
  });

  const raton = async (el: Element, type: 'click' | 'mousedown', detail: number): Promise<boolean> => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, detail });
    await act(async () => { el.dispatchEvent(e); });
    return e.defaultPrevented;
  };

  it('the second click of a double click ticks nothing and moves no focus', async () => {
    await montar([sistema('system-aaaaaaaaaaaa', 'Alpha')]);
    await escribir('Booking portal');
    await act(async () => container.querySelector<HTMLButtonElement>('.crear')!.click());
    const alpha = opciones().find((o) => o.textContent === 'Alpha')!;
    expect(await raton(alpha, 'mousedown', 2)).toBe(true);
    await raton(alpha, 'click', 2);
    expect(estado()).toBe('1 of 200 chosen');
    expect(await raton(busqueda(), 'mousedown', 2)).toBe(false);
    await raton(alpha, 'click', 1);
    expect(estado()).toBe('2 of 200 chosen');
  });

  it('a held Enter neither confirms nor presses a button again', async () => {
    await montar([sistema('system-aaaaaaaaaaaa', 'Alpha')]);
    await act(async () => opciones()[0]!.click());
    for (const el of [busqueda(), lista(), container.querySelector('.primario')!]) {
      const e = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      await act(async () => { el.dispatchEvent(e); });
      expect(e.defaultPrevented).toBe(true);
    }
    expect(onColocar).not.toHaveBeenCalled();
  });

  it('says inside the dialog that nothing was created', async () => {
    await act(async () => root.render(<SelectorVarios tipo="system" enElMapa={new Set()} onColocar={onColocar} onCerrar={onCerrar}
      catalogo={{ objetos: [], crear: async () => null }} />));
    await escribir('Booking portal');
    await act(async () => container.querySelector<HTMLButtonElement>('.crear')!.click());
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('The object was not created.');
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await montar([sistema('system-aaaaaaaaaaaa', 'PMS')], ['system-aaaaaaaaaaaa']);
    expect(container.querySelector('h2')!.textContent).toBe('Añadir al mapa: Sistema');
    expect(estado()).toBe('0 de 200 elegidos');
    expect(opciones()[0]!.textContent).toBe('PMS · en el mapa');
  });
});
