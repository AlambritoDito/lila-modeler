// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Ventana } from './Ventana';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let opener: HTMLButtonElement;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  document.body.innerHTML = '<button id="opener"></button><div id="root"></div>';
  opener = document.querySelector('#opener')!;
  opener.focus();
  root = createRoot(document.querySelector('#root')!);
});
afterEach(() => { act(() => root.unmount()); });

const dialog = (): HTMLDialogElement => document.querySelector('dialog')!;
const cancel = (): void => { act(() => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })); }); };

it('opens with the focus on its title, and gives it back when it closes', () => {
  const onClose = vi.fn();
  act(() => root.render(<Ventana title="Versions" onClose={onClose}><p>Rows</p></Ventana>));
  expect(document.activeElement?.textContent).toBe('Versions');
  cancel();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(opener);
});

it('leaves the focus where the view put it', () => {
  act(() => root.render(<Ventana title="Create" onClose={() => {}}><input ref={(el) => { el?.focus(); }} /></Ventana>));
  expect(document.activeElement?.tagName).toBe('INPUT');
});

it('stays open while closing would lose something, also after a second Escape', () => {
  const onClose = vi.fn();
  act(() => root.render(<Ventana title="Create" canClose={() => false} onClose={onClose}><p>Text</p></Ventana>));
  cancel();
  expect(dialog().open).toBe(true);
  // What a browser does with the second one: it closes without asking.
  act(() => { dialog().open = false; dialog().dispatchEvent(new Event('close')); });
  expect(dialog().open).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});
