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
const options = (): string[] => [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');

describe('ProcessParties', () => {
  it('keyboard only: ↓ opens the roles and units by name, Enter adds, an entry is not offered twice', () => {
    const onChange = mount({ suppliers: [{ type: 'role', ref: '__proto__' }] });
    const add = field(en.partes.anadir.suppliers);
    act(() => { add.focus(); });
    key(add, 'ArrowDown');
    expect(options()).toEqual(['Porter · Role', 'Porter · Unit', 'Valet desk · Unit']);
    key(add, 'ArrowDown');
    key(add, 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('suppliers', [{ type: 'role', ref: '__proto__' }, { type: 'unit', ref: 'unit-porter' }]);
    expect(document.activeElement).toBe(add);
  });

  it('removes one entry and keeps the focus in its list', () => {
    const onChange = mount({ customers: [{ type: 'role', ref: 'role-porter' }, { type: '', ref: 'x' }] });
    const remove = container.querySelector<HTMLButtonElement>(`button[aria-label="${en.partes.quitar.customers('x')}"]`)!;
    expect(remove.closest('li')!.textContent).toContain(en.partes.tipoDesconocido);
    act(() => { remove.click(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('customers', [{ type: 'role', ref: 'role-porter' }]);
    expect(document.activeElement).toBe(field(en.partes.anadir.customers));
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
    expect(container.querySelector(`button[aria-label="${es.partes.quitar.suppliers('Porter')}"]`)).not.toBeNull();
    expect(field(es.partes.anadir.customers).placeholder).toBe(es.partes.pista);
  });
});
