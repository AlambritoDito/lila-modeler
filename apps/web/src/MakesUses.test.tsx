// @vitest-environment jsdom
/**
 * `MakesUses` on its own (#1255): entries, a catalog and `onChange`. What it writes to the BPMN is
 * covered over the panel (`PropertiesPanel.catalogo.test.tsx`) and the real editor
 * (`makesUsesLienzo.test.ts`). The behaviour it shares with the suppliers and customers is in
 * `ProcessParties.test.tsx`. Invented names (`docs/EXAMPLES_POLICY.md`).
 */
import type { CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { MakesUses, objectPlace, type ObjectList } from './MakesUses';
import type { PartyEntry } from './ProcessParties';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en } from './strings.en';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  setLocale('en');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

const many = (type: 'product' | 'data-entity', n: number): CatalogObject[] =>
  Array.from({ length: n }, (_, i) => ({ type, id: `${type}-${i}`, name: `Item ${String(i).padStart(3, '0')}`, revision: 1 }));

function mount(objetos: readonly CatalogObject[], uses: PartyEntry[] = []) {
  const onChange = vi.fn<(list: ObjectList, next: readonly PartyEntry[]) => void>();
  const catalog: CatalogoPanel = { objetos, conCatalogo: true, crear: () => Promise.resolve(null), adoptar: () => Promise.resolve(null) };
  act(() => { root.render(<MakesUses entries={{ uses, makes: [] }} catalog={catalog} onChange={onChange} />); });
  return onChange;
}
/** «+ Add» of Uses, and the field it puts up. */
const open = (): HTMLInputElement => {
  act(() => { container.querySelector<HTMLButtonElement>(`button[aria-label="${en.propiedades.anadirA('Uses')}"]`)!.click(); });
  return container.querySelector<HTMLInputElement>(`input[aria-label="${en.objetos.anadir.uses}"]`)!;
};
const key = (input: HTMLInputElement, name: string): void => {
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
};
const options = (): string[] => [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
const headings = (): string[] => [...container.querySelectorAll('.selector-catalogo-grupo')].map((o) => o.textContent ?? '');

describe('MakesUses', () => {
  it('many products do not push the data entities off the list', () => {
    mount([...many('product', 300), ...many('data-entity', 30)]);
    open();
    expect(headings()).toEqual(['Products', 'Data entities']);
    expect(options().filter((o) => o.endsWith('· Product'))).toHaveLength(170);
    expect(options().filter((o) => o.endsWith('· Data entity'))).toHaveLength(30);
    expect(container.textContent).toContain(en.catalogo.masFilas(130));
  });

  it('keyboard: the arrows cross the groups and Enter adds after what is listed', () => {
    const onChange = mount([...many('product', 1), ...many('data-entity', 1)], [{ type: 'other', ref: 'x' }]);
    const add = open();
    key(add, 'ArrowDown');
    key(add, 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('uses', [{ type: 'other', ref: 'x' }, { type: 'data-entity', ref: 'data-entity-0' }]);
  });

  it('places `uses` before `makes`, after the references and before the rest', () => {
    const others = [{ $type: 'lila:Input' }, { $type: 'other:Note' }, { $type: 'lilaobjects:Makes' }, { $type: 'lila:VersionTag' }];
    expect(objectPlace(others, 'uses')).toBe(2);
    expect(objectPlace([{ $type: 'lila:Input' }, { $type: 'lilaobjects:Uses' }, { $type: 'lila:VersionTag' }], 'makes')).toBe(2);
    expect(objectPlace([{ $type: 'lila:VersionTag' }], 'uses')).toBe(0);
    expect(objectPlace([], 'makes')).toBe(0);
  });
});
