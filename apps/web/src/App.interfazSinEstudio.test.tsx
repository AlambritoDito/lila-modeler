// @vitest-environment jsdom
/** #1099: Studio's code does not load. A file of its own, because the failure is the module's. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from './App';
import type { ProjectStore } from './store/ProjectStore';
import { en as T } from './strings.en';

vi.mock('./studio/ShellStudio', () => { throw new Error('blocked'); });
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));
vi.mock('./Modeler', () => ({ Lienzo: () => <div className="lienzo" /> }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('opens Classic with a notice, takes the mark off and keeps the preference for the next start', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App store={{} as ProjectStore} />));
  await vi.waitFor(async () => { await act(async () => {}); expect(container.querySelector('[role="alert"]')?.textContent).toBe(T.estudio.noCargo); });
  expect(container.querySelector('header .identidad')).not.toBeNull();
  expect(localStorage.getItem('lila.interfaz')).toBe('estudio');
  expect(localStorage.getItem('lila.estudioArrancando')).toBeNull();
  await act(async () => root.unmount());
});
