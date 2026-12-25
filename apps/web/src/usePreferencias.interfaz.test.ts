// @vitest-environment jsdom
/** #1099: `interfaz`, `espacio` and the start mark in the web store, and what a start draws. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ajustes } from '../../desktop/src/bridge.js';
import { arranqueDeInterfaz, preferencias, recordar, VUELTA } from './usePreferencias';

beforeEach(() => { localStorage.clear(); delete window.lila; });

it('writes each under its own `lila.` key, reads it back, and the mark goes away when off', async () => {
  const guardado: Ajustes = { interfaz: 'estudio', estudioArrancando: true, espacio: { v: 1, docks: [] } };
  recordar(guardado);
  expect(Object.keys(localStorage).sort()).toEqual(['lila.espacio', 'lila.estudioArrancando', 'lila.interfaz']);
  expect(await preferencias()).toEqual(guardado);
  recordar(VUELTA);
  expect(localStorage.getItem('lila.estudioArrancando')).toBeNull();
  expect((await preferencias()).interfaz).toBe('clasica');
});

it.each(['7', 'null', 'x', '{}', '', 'Estudio'])('`interfaz` as %j is no preference, so Classic', async (valor) => {
  localStorage.setItem('lila.interfaz', valor);
  const leido = await preferencias();
  expect(leido.interfaz).toBeUndefined();
  expect(arranqueDeInterfaz(leido, '')).toEqual({ estudio: false });
});

const grande = { x: 'é'.repeat(33 * 1024) }; // under 64 K characters, over 64 KB
it.each([['not JSON', '{'], ['null', 'null'], ['an array', '[1]'], ['a number', '7'], ['a string', '"x"'], ['over 64 KB', JSON.stringify(grande)]])(
  '`espacio` that is %s is dropped, and the rest is read', async (_que, valor) => {
    localStorage.setItem('lila.espacio', valor);
    localStorage.setItem('lila.densidad', 'compacta');
    expect(await preferencias()).toEqual({ densidad: 'compacta' });
  });

it('does not write an `espacio` over 64 KB', () => {
  recordar({ espacio: grande });
  expect(localStorage.length).toBe(0);
});

it('hands back the write of the desktop bridge, to be waited for', async () => {
  let soltar = (): void => {};
  window.lila = { writeSettings: () => new Promise<void>((r) => { soltar = r; }) } as unknown as NonNullable<Window['lila']>;
  const escrito = vi.fn();
  void Promise.resolve(recordar({ estudioArrancando: true })).then(escrito);
  await Promise.resolve();
  expect(escrito).not.toHaveBeenCalled();
  soltar();
  await vi.waitFor(() => expect(escrito).toHaveBeenCalled());
});

describe('arranqueDeInterfaz', () => {
  const marca = { estudioArrancando: true };
  it.each<[string, Ajustes, string, ReturnType<typeof arranqueDeInterfaz>]>([
    ['nothing stored', {}, '', { estudio: false }],
    ['`clasica`, mark and parameter', { interfaz: 'clasica', ...marca }, '?interfaz=clasica', { estudio: false }],
    ['`estudio`', { interfaz: 'estudio' }, '?editor', { estudio: true, escribir: { estudioArrancando: true } }],
    ['`estudio` and another value in the address', { interfaz: 'estudio' }, '?interfaz=estudio', { estudio: true, escribir: { estudioArrancando: true } }],
    ['`estudio` and the parameter', { interfaz: 'estudio' }, '?editor&interfaz=clasica', { estudio: false, escribir: VUELTA }],
    ['`estudio`, the parameter and a mark', { interfaz: 'estudio', ...marca }, '?interfaz=clasica', { estudio: false, escribir: VUELTA }],
    ['`estudio` and a mark', { interfaz: 'estudio', ...marca }, '', { estudio: false, escribir: VUELTA, aviso: true }],
  ])('%s', (_caso, guardadas, busqueda, esperado) => {
    expect(arranqueDeInterfaz(guardadas, busqueda)).toEqual(esperado);
  });
});
