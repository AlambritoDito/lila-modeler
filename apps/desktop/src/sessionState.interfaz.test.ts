/** #1099: `interfaz`, `espacio` and the start mark in the desktop's sanitiser and settings file. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseAjustes, readSessionState, withAjustes, writeSessionState, defaultSessionState, MAX_ESPACIO } from './sessionState.js';

it('keeps the two interfaces, the mark and a plain `espacio`', () => {
  for (const interfaz of ['clasica', 'estudio'] as const) {
    const ajustes = { interfaz, estudioArrancando: false, espacio: { v: 1 } };
    expect(parseAjustes(ajustes)).toEqual(ajustes);
  }
});

it.each([7, null, 'x', {}, ['estudio'], 'Estudio'])('drops `interfaz` as %j', (interfaz) => {
  expect(parseAjustes({ interfaz, tema: 'akira' })).toEqual({ tema: 'akira' });
});

it.each([7, null, 'x', [], true])('drops `espacio` as %j', (espacio) => {
  expect(parseAjustes({ espacio })).toEqual({});
});

it('bounds `espacio` at 64 KB of JSON, in bytes', () => {
  const de = (n: number) => ({ x: 'a'.repeat(n) });
  const justo = de(MAX_ESPACIO - JSON.stringify(de(0)).length);
  expect(parseAjustes({ espacio: justo }).espacio).toEqual(justo);
  expect(parseAjustes({ espacio: { x: `${justo.x}a` } })).toEqual({});
  expect(parseAjustes({ espacio: { x: 'é'.repeat(33 * 1024) } })).toEqual({});
});

it('sanitises the settings file the same way', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lila-interfaz-'));
  try {
    const file = join(dir, 'estado.json');
    await writeFile(file, JSON.stringify({ version: 1, ajustes: { interfaz: 7, espacio: 'x', estudioArrancando: 'yes', tema: 'akira' } }));
    expect((await readSessionState(file)).ajustes).toEqual({ tema: 'akira' });
    await writeSessionState(file, withAjustes(defaultSessionState(), { interfaz: 'estudio', espacio: { v: 1 } }));
    expect((await readSessionState(file)).ajustes).toEqual({ interfaz: 'estudio', espacio: { v: 1 } });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
