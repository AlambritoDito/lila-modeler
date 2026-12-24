// @vitest-environment jsdom
/**
 * #1091: the reading and writing of preferences, callable without React since they left `App.tsx`.
 * A preference written under another key loses the person's theme on update, so the names are
 * spelled out here.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import type { Ajustes } from '../../desktop/src/bridge.js';
import { preferencias, ranurasGuardadas, recordar } from './usePreferencias';

const TODOS: Ajustes = {
  tema: 'akira', densidad: 'compacta', idioma: 'es', temas: [], seguirSistema: false, temaClaro: 'papel',
  temaOscuro: 'eva-01', avisoSeguirSistema: true, panelAncho: 400, paletaAncho: 200, railAncho: 210, dockAlto: 300,
  paneles: {}, ventanaEscenario: { x: 1, y: 2, width: 500, height: 600 },
  ventanaResultados: { x: 3, y: 4, width: 700, height: 800 }, avanzado: true,
};

beforeEach(() => { localStorage.clear(); delete window.lila; });

it('reads empty storage as no preference at all', async () => {
  expect(await preferencias()).toEqual({});
});

it('writes each preference under its own `lila.` key and reads it back', async () => {
  recordar(TODOS);
  expect(Object.keys(localStorage).sort()).toEqual(Object.keys(TODOS).map((k) => `lila.${k}`).sort());
  expect(await preferencias()).toEqual(TODOS);
});

it('takes the desktop bridge over `localStorage`', async () => {
  const writeSettings = vi.fn(async () => {});
  window.lila = { readSettings: async () => ({ tema: 'papel' }), writeSettings } as unknown as NonNullable<Window['lila']>;
  recordar({ tema: 'akira' });
  expect(writeSettings).toHaveBeenCalledWith({ tema: 'akira' });
  expect(localStorage.length).toBe(0);
  expect(await preferencias()).toEqual({ tema: 'papel' });
});

it('gives the old single `tema` to both slots, unless it is a Lila theme', () => {
  expect(ranurasGuardadas({ tema: 'akira' })).toEqual({ claro: 'akira', oscuro: 'akira' });
  expect(ranurasGuardadas({ tema: 'lila-dark' })).toEqual({ claro: 'lila-light', oscuro: 'lila-dark' });
});
