// @vitest-environment jsdom
/** The list picker of a catalog object's list field (#789): whole-list writes, over a harness that stores what it is given. */
import type { CatalogObject } from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { ListaCatalogo } from './ListaCatalogo';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = T.catalogo.panel;
const OBJETOS: readonly CatalogObject[] = ['Auditor', 'Cashier', 'Receptionist'].map((name) => ({ type: 'role', id: name.toLowerCase(), name, revision: 1 }));
const desmontar: Array<() => void> = [];

function montar(inicial: readonly string[], conGuardar?: (guardar: (ids: readonly string[]) => void) => void): { raiz: HTMLElement; escrito: ReturnType<typeof vi.fn> } {
  const raiz = document.createElement('div');
  document.body.append(raiz);
  const react = createRoot(raiz);
  const escrito = vi.fn();
  const catalogo: CatalogoPanel = { objetos: OBJETOS, conCatalogo: true, crear: vi.fn(async () => null), adoptar: vi.fn(async () => null) };
  function Arnes(): React.JSX.Element {
    const [ids, setIds] = useState(inicial);
    conGuardar?.(setIds);
    return <ListaCatalogo campo="Roles" tipo="role" ids={ids} catalogo={catalogo} onCambiar={(v) => { escrito(v); setIds(v ?? []); }} />;
  }
  act(() => { react.render(<Arnes />); });
  desmontar.push(() => { act(() => { react.unmount(); }); raiz.remove(); });
  return { raiz, escrito };
}

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); });

const campos = (raiz: HTMLElement): HTMLInputElement[] => [...raiz.querySelectorAll<HTMLInputElement>('[role="combobox"]')];
const valores = (raiz: HTMLElement): string[] => campos(raiz).map((c) => c.value);
const boton = (raiz: HTMLElement, nombre: string): HTMLButtonElement => raiz.querySelector<HTMLButtonElement>(`button[aria-label="${nombre}"]`)!;
const pulsar = (b: HTMLElement): void => { act(() => { b.click(); }); };
function teclear(input: HTMLInputElement, texto: string): void {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function tecla(el: HTMLElement, key: string): void {
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}
const opciones = (raiz: HTMLElement): string[] => [...raiz.querySelectorAll('[role="option"]')].map((o) => o.textContent!);

describe('ListaCatalogo (#789)', () => {
  it('shows one row per stored id, a repeat noted on the second and an unknown id marked', () => {
    const { raiz } = montar(['receptionist', 'ghost;x', 'receptionist']);
    expect(valores(raiz)).toEqual(['Receptionist', T.catalogo.noEnCatalogo('ghost;x'), 'Receptionist']);
    const notas = [...raiz.querySelectorAll('.catalogo-fila')].map((f) => f.querySelector('.catalogo-nota')?.textContent ?? '');
    expect(notas).toEqual(['', '', P.listaRepetido]);
  });

  it('removing a row writes the whole list without it and without the repeat, the unknown id as it was', () => {
    const { raiz, escrito } = montar(['receptionist', 'auditor', 'receptionist', 'ghost;x']);
    pulsar(boton(raiz, P.listaQuitar('Roles', 2)));
    expect(escrito).toHaveBeenLastCalledWith(['receptionist', 'ghost;x']);
    expect(document.activeElement).toBe(boton(raiz, P.listaAnadirA('Roles')));
    pulsar(boton(raiz, P.listaQuitar('Roles', 1)));
    pulsar(boton(raiz, P.listaQuitar('Roles', 1)));
    expect(escrito).toHaveBeenLastCalledWith(null);
    expect(campos(raiz)).toHaveLength(0);
  });

  it('«Add» writes nothing until a choice; ids already listed are neither offered nor created again', () => {
    const { raiz, escrito } = montar(['receptionist']);
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    const nueva = campos(raiz)[1]!;
    expect(document.activeElement).toBe(nueva);
    expect(escrito).not.toHaveBeenCalled();
    teclear(nueva, 'receptionist');
    expect(opciones(raiz)).toEqual([]);
    teclear(nueva, '');
    expect(opciones(raiz)).toEqual(['Auditor', 'Cashier']);
    teclear(nueva, 'cash');
    tecla(nueva, 'Enter');
    expect(escrito).toHaveBeenCalledExactlyOnceWith(['receptionist', 'cashier']);
    expect(valores(raiz)).toEqual(['Receptionist', 'Cashier']);
  });

  it('opening nothing and confirming writes nothing; an emptied field removes its row', () => {
    const { raiz, escrito } = montar(['ghost', 'auditor']);
    for (const campo of campos(raiz)) {
      act(() => { campo.focus(); });
      tecla(campo, 'Enter');
      act(() => { campo.blur(); });
    }
    expect(escrito).not.toHaveBeenCalled();
    teclear(campos(raiz)[1]!, '');
    tecla(campos(raiz)[1]!, 'Enter');
    expect(escrito).toHaveBeenCalledExactlyOnceWith(['ghost']);
  });

  it('an emptied row leaves the focus on «Add», also the last row', () => {
    const { raiz, escrito } = montar(['receptionist', 'auditor']);
    const anadir = (): HTMLButtonElement => boton(raiz, P.listaAnadirA('Roles'));
    teclear(campos(raiz)[0]!, '');
    act(() => { campos(raiz)[0]!.blur(); });
    expect(escrito).toHaveBeenLastCalledWith(['auditor']);
    expect(document.activeElement).toBe(anadir());
    teclear(campos(raiz)[0]!, '');
    tecla(campos(raiz)[0]!, 'Enter');
    expect(escrito).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).toBe(anadir());
  });

  it('an added row does not come back when the list returns to what it was (undo)', () => {
    const raiz = document.createElement('div');
    document.body.append(raiz);
    const react = createRoot(raiz);
    const catalogo: CatalogoPanel = { objetos: OBJETOS, conCatalogo: true, crear: vi.fn(async () => null), adoptar: vi.fn(async () => null) };
    const pintar = (ids: readonly string[]): void => act(() => { react.render(<ListaCatalogo campo="Roles" tipo="role" ids={ids} catalogo={catalogo} onCambiar={() => {}} />); });
    desmontar.push(() => { act(() => { react.unmount(); }); raiz.remove(); });
    pintar(['receptionist']);
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    pintar(['receptionist', 'auditor']);
    pintar(['receptionist']);
    expect(valores(raiz)).toEqual(['Receptionist']);
  });

  it('never moves a typed text to the id another change puts in its row, and keeps it when the row is the same', () => {
    const raiz = document.createElement('div');
    document.body.append(raiz);
    const react = createRoot(raiz);
    const escrito = vi.fn();
    const catalogo: CatalogoPanel = { objetos: OBJETOS, conCatalogo: true, crear: vi.fn(async () => null), adoptar: vi.fn(async () => null) };
    const pintar = (ids: readonly string[]): void => act(() => { react.render(<ListaCatalogo campo="Roles" tipo="role" ids={ids} catalogo={catalogo} onCambiar={escrito} />); });
    desmontar.push(() => { act(() => { react.unmount(); }); raiz.remove(); });
    // An undo puts an id where the empty row was.
    pintar(['receptionist']);
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    teclear(campos(raiz)[1]!, 'cash');
    pintar(['receptionist', 'auditor']);
    expect(valores(raiz)).toEqual(['Receptionist', 'Auditor']);
    // And one before the row being changed.
    teclear(campos(raiz)[0]!, 'cash');
    pintar(['auditor', 'receptionist']);
    expect(valores(raiz)).toEqual(['Auditor', 'Receptionist']);
    // One after it moves nothing.
    pintar(['receptionist']);
    teclear(campos(raiz)[0]!, 'cash');
    pintar(['receptionist', 'auditor']);
    expect(valores(raiz)).toEqual(['cash', 'Auditor']);
    expect(escrito).not.toHaveBeenCalled();
  });

  it('keeps the field and the focus of a row whose own choice was stored', () => {
    const { raiz } = montar(['receptionist']);
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    const nueva = campos(raiz)[1]!;
    teclear(nueva, 'cash');
    tecla(nueva, 'Enter');
    expect(campos(raiz)[1]).toBe(nueva);
    expect(document.activeElement).toBe(nueva);
  });

  it('does not take for its own a list it wrote before and that an undo stores again', () => {
    let guardar!: (ids: readonly string[]) => void;
    const { raiz, escrito } = montar(['receptionist'], (g) => { guardar = g; });
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    teclear(campos(raiz)[1]!, 'cash');
    tecla(campos(raiz)[1]!, 'Enter');
    act(() => guardar(['receptionist']));
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    teclear(campos(raiz)[1]!, 'audi');
    act(() => guardar(['receptionist', 'cashier']));
    expect(valores(raiz)).toEqual(['Receptionist', 'Cashier']);
    tecla(campos(raiz)[1]!, 'Enter');
    expect(escrito).toHaveBeenCalledTimes(1);
  });

  it('describes the field of a repeated entry with its note', () => {
    const { raiz } = montar(['receptionist', 'receptionist']);
    const id = campos(raiz)[1]!.getAttribute('aria-describedby')!;
    expect(document.getElementById(id)!.textContent).toBe(P.listaRepetido);
    expect(campos(raiz)[0]!.hasAttribute('aria-describedby')).toBe(false);
  });

  it('leaves the focus on «Add» when a choice drops a stored repeat and with it the row', () => {
    const { raiz, escrito } = montar(['receptionist', 'receptionist']);
    pulsar(boton(raiz, P.listaAnadirA('Roles')));
    const nueva = campos(raiz)[2]!;
    teclear(nueva, 'cash');
    tecla(nueva, 'Enter');
    expect(escrito).toHaveBeenCalledExactlyOnceWith(['receptionist', 'cashier']);
    expect(document.activeElement).toBe(boton(raiz, P.listaAnadirA('Roles')));
  });
});
