// @vitest-environment jsdom
/**
 * `ProcessParties` on its own (#1013): entries, a catalog and `onChange`. What it writes to the
 * BPMN is covered over the panel (`PropertiesPanel.catalogo.test.tsx`) and the real editor
 * (`sipocLienzo.test.ts`). Invented names (`docs/EXAMPLES_POLICY.md`).
 */
import type { CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { ProcessParties, type PartyEntry, type PartyList } from './ProcessParties';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en } from './strings.en';
import { es } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG: readonly CatalogObject[] = [
  { type: 'role', id: 'role-porter', name: 'Porter', revision: 1 },
  { type: 'unit', id: 'unit-porter', name: 'Porter', revision: 1 },
  // One id, two types (RM-01 § 2.3): the entry of one does not hide the other.
  { type: 'role', id: '__proto__', name: 'Valet', revision: 1 },
  { type: 'unit', id: '__proto__', name: 'Valet desk', revision: 1 },
  { type: 'person', id: 'person-a', name: 'Ada', revision: 1 },
];

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  setLocale('en');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

const catalog = (over: Partial<CatalogoPanel> = {}): CatalogoPanel => ({
  objetos: CATALOG, conCatalogo: true, crear: () => Promise.resolve(null), adoptar: () => Promise.resolve(null), ...over,
});

function mount(entries: { suppliers?: PartyEntry[]; customers?: PartyEntry[] }, panel: CatalogoPanel | undefined = catalog()) {
  const onChange = vi.fn<(list: PartyList, next: readonly PartyEntry[]) => void>();
  act(() => { root.render(<ProcessParties entries={{ suppliers: [], customers: [], ...entries }} catalog={panel} onChange={onChange} />); });
  return onChange;
}
const field = (label: string): HTMLInputElement => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const key = (input: HTMLInputElement, name: string): void => {
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
};
const button = (label: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
/** «+ Add» of a list, and the field it puts up. */
const open = (list: PartyList): HTMLInputElement => {
  act(() => { button(en.propiedades.anadirA(en.partes.titulo[list])).click(); });
  return field(en.partes.anadir[list]);
};
const type = (input: HTMLInputElement, text: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const options = (): string[] => [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');

describe('ProcessParties', () => {
  it('keyboard only: ↓ opens the roles and units by name, Enter adds, an entry is not offered twice', () => {
    const onChange = mount({ suppliers: [{ type: 'role', ref: '__proto__' }] });
    expect(container.querySelector('input')).toBeNull();
    const add = open('suppliers');
    expect(document.activeElement).toBe(add);
    expect(options()).toEqual(['Porter · Role', 'Porter · Unit', 'Valet desk · Unit']);
    key(add, 'ArrowDown');
    key(add, 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('suppliers', [{ type: 'role', ref: '__proto__' }, { type: 'unit', ref: 'unit-porter' }]);
    expect(field(en.partes.anadir.suppliers)).toBeNull();
    expect(document.activeElement).toBe(button(en.propiedades.anadirA(en.partes.titulo.suppliers)));
  });

  it('Tab leaves from «+ Add», not from nowhere', () => {
    mount({});
    key(open('suppliers'), 'Tab');
    expect(document.activeElement).toBe(button(en.propiedades.anadirA(en.partes.titulo.suppliers)));
  });

  it('Esc, an empty Enter and leaving the field put «+ Add» back, and write nothing', () => {
    const onChange = mount({});
    const add = button.bind(null, en.propiedades.anadirA(en.partes.titulo.suppliers));
    key(open('suppliers'), 'Escape');
    expect(document.activeElement).toBe(add());
    const input = open('suppliers');
    type(input, 'x');
    type(input, '');
    key(input, 'Enter');
    expect(document.activeElement).toBe(add());
    const left = open('suppliers');
    act(() => { left.blur(); });
    expect(container.querySelector('input')).toBeNull();
    expect(add()).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not offer to create the exact name of a listed object, of either type', () => {
    mount({ suppliers: [{ type: 'unit', ref: '__proto__' }] });
    const input = open('suppliers');
    type(input, 'valet DESK');
    expect(options()).toEqual([]);
    expect(container.querySelector('[role="listbox"]')!.textContent).toBe(en.partes.yaEsta('valet DESK'));
    type(input, 'Valet des');
    expect(options()).toEqual([en.catalogo.crearDe('Role', 'Valet des'), en.catalogo.crearDe('Unit', 'Valet des')]);
  });

  it('«Create» adds to the list as it is when the catalog answers', async () => {
    let answer!: (object: CatalogObject) => void;
    const panel = catalog({ crear: () => new Promise<CatalogObject>((done) => { answer = done; }) });
    const onChange = mount({}, panel);
    const input = open('suppliers');
    type(input, 'Florist');
    key(input, 'Enter');
    // The list changes while the object is being created (another entry, an undo).
    act(() => { root.render(<ProcessParties entries={{ suppliers: [{ type: 'role', ref: 'role-porter' }], customers: [] }} catalog={panel} onChange={onChange} />); });
    await act(async () => { answer({ type: 'role', id: 'role-florist', name: 'Florist', revision: 1 }); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('suppliers', [{ type: 'role', ref: 'role-porter' }, { type: 'role', ref: 'role-florist' }]);
  });

  it('a role and a unit of one name have buttons of two names', () => {
    mount({ suppliers: [{ type: 'role', ref: 'role-porter' }, { type: 'unit', ref: 'unit-porter' }] });
    const names = [...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(names.length);
  });

  it('a press on a row leaves the focus on the field, and its click removes and gives «+ Add» the focus', () => {
    const onChange = mount({ suppliers: [{ type: 'role', ref: 'role-porter' }] });
    open('suppliers');
    const remove = button(en.partes.quitar.suppliers('Porter', en.catalogo.panel.tipo.role));
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { remove.dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
    act(() => { remove.click(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('suppliers', []);
    expect(document.activeElement).toBe(button(en.propiedades.anadirA(en.partes.titulo.suppliers)));
  });

  it('removes one entry and keeps the focus in its list', () => {
    const onChange = mount({ customers: [{ type: 'role', ref: 'role-porter' }, { type: '', ref: 'x' }] });
    const remove = container.querySelector<HTMLButtonElement>(`button[aria-label="${en.partes.quitar.customers('x', '')}"]`)!;
    expect(remove.closest('li')!.textContent).toContain(en.partes.tipoDesconocido);
    act(() => { remove.click(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('customers', [{ type: 'role', ref: 'role-porter' }]);
    expect(document.activeElement).toBe(button(en.propiedades.anadirA(en.partes.titulo.customers)));
  });

  it('a person id is not resolved to a name, whatever object has it', () => {
    mount({ suppliers: [{ type: 'person', ref: 'person-a' }] });
    expect(container.textContent).not.toContain('Ada');
    expect(container.textContent).toContain('person-a');
    expect(container.querySelector('.adoptar')).toBeNull();
  });

  it('a value that is no id is handed to the catalog panel', () => {
    const review = vi.fn();
    mount({ suppliers: [{ type: 'unit', ref: 'Front desk' }] }, catalog({ revisarAdopcion: review }));
    act(() => { container.querySelector<HTMLButtonElement>('.adoptar')!.click(); });
    expect(review).toHaveBeenCalledExactlyOnceWith('unit', 'Front desk');
  });

  it('in Spanish', () => {
    setLocale('es');
    mount({ suppliers: [{ type: 'unit', ref: 'unit-porter' }] });
    expect(container.querySelector(`section[aria-label="${es.partes.titulo.suppliers}"]`)).not.toBeNull();
    expect(container.querySelector(`button[aria-label="${es.partes.quitar.suppliers('Porter', es.catalogo.panel.tipo.unit)}"]`)).not.toBeNull();
    act(() => { button(es.propiedades.anadirA(es.partes.titulo.customers)).click(); });
    expect(field(es.partes.anadir.customers).placeholder).toBe(es.partes.pista);
  });
});
