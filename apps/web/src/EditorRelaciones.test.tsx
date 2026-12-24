// @vitest-environment jsdom
/** The editor of relations on its own (#1254): outside any dialog. */
import type { CatalogObject } from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { control, esperar, pulsar, tecla, teclear } from './CatalogPanel.risk.harness';
import { EditorRelaciones, type Entrante } from './EditorRelaciones';
import { setLocale } from './i18n';
import type { Entrada } from './ListaEntradas';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const E = T.catalogo.panel.entidad;
const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const f of desmontar.splice(0)) f(); document.body.replaceChildren(); });

const entidad = (id: string, name: string): CatalogObject => ({ type: 'data-entity', id, name, revision: 1 });
const OBJETOS = [entidad('booking', 'Booking'), entidad('guest', 'Guest'), entidad('constructor', 'Room')];
let cambios: (readonly Entrada[] | null)[];
let fijar: (lista: readonly Entrada[]) => void;

async function montar(inicial: readonly Entrada[], entrantes: readonly Entrante[] = []): Promise<HTMLElement> {
  cambios = [];
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const catalogo = { objetos: OBJETOS, conCatalogo: true, crear: async () => null, adoptar: async () => null };
  function Arnes(): React.JSX.Element {
    const [lista, setLista] = useState(inicial);
    fijar = setLista;
    return <EditorRelaciones entradas={lista} catalogo={catalogo} entrantes={entrantes} onCambiar={(nueva) => { cambios.push(nueva); setLista(nueva ?? []); }} />;
  }
  act(() => { raiz.render(<Arnes />); });
  await esperar();
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}
async function escoger(d: HTMLElement, campo: string, nombre: string): Promise<void> {
  const entrada = control(d, campo);
  await teclear(entrada, nombre);
  await tecla(entrada, 'Enter');
}
const salir = async (i: HTMLElement): Promise<void> => { await act(async () => { i.blur(); }); await esperar(); };

describe('EditorRelaciones (#1254)', () => {
  it('adds an entity with its words as one change, edits keeping unknown members, and removes', async () => {
    const d = await montar([{ ref: 'constructor', n: 1 }]);
    await escoger(d, E.relacionEntidad(null), 'Guest');
    expect(cambios).toEqual([]);
    const palabras = control(d, E.relacionPalabras(null));
    await teclear(palabras, 'made by');
    await tecla(palabras, 'Enter');
    expect(cambios.at(-1)).toEqual([{ ref: 'constructor', n: 1 }, { ref: 'guest', label: 'made by' }]);
    expect(document.activeElement).toBe(control(d, E.relacionEntidad(null)));
    const primera = control(d, E.relacionPalabras(1));
    await teclear(primera, 'of');
    await salir(primera);
    expect(JSON.stringify(cambios.at(-1)![0])).toBe('{"ref":"constructor","label":"of","n":1}');
    await escoger(d, E.relacionEntidad(1), 'Booking');
    expect(cambios.at(-1)![0]).toEqual({ ref: 'booking', label: 'of', n: 1 });
    await pulsar(control(d, E.relacionQuitar(1)));
    expect(cambios.at(-1)).toEqual([{ ref: 'guest', label: 'made by' }]);
    expect(document.activeElement).toBe(control(d, E.relacionQuitar(1)));
    expect(cambios).toHaveLength(4);
  });

  it('refuses the same entity and words twice, words of 81 characters, and a row without an entity', async () => {
    const d = await montar([{ ref: 'guest', label: 'made by' }]);
    const palabras = control(d, E.relacionPalabras(null));
    await teclear(palabras, 'made by');
    await tecla(palabras, 'Enter');
    expect(d.querySelector('[role="alert"]')!.textContent).toBe(E.entidadVacia);
    await escoger(d, E.relacionEntidad(null), 'Guest');
    await tecla(palabras, 'Enter');
    expect(d.querySelector('[role="alert"]')!.textContent).toBe(T.tabla.motivo.relacionRepetida);
    const primera = control(d, E.relacionPalabras(1));
    await teclear(primera, 'w'.repeat(81));
    await salir(primera);
    expect(primera.value).toBe('w'.repeat(81));
    expect(d.textContent).toContain(E.palabrasLargas);
    expect(cambios).toEqual([]);
  });

  it('of two relations to one entity, the words typed for one removed from outside are not put on the other', async () => {
    const d = await montar([{ ref: 'guest', label: 'made by' }, { ref: 'guest', label: 'paid by' }]);
    await teclear(control(d, E.relacionPalabras(1)), 'booked by');
    await act(async () => { fijar([{ ref: 'guest', label: 'paid by' }]); });
    expect(control(d, E.relacionPalabras(1)).value).toBe('paid by');
    expect(d.querySelector('[role="alert"]')!.textContent).toBe(E.descartada(E.relacionPalabras(1), 'booked by'));
    expect(cambios).toEqual([]);
  });

  it('an emptied picker over a relation replaced from outside removes nothing', async () => {
    const d = await montar([{ ref: 'guest', label: 'made by' }]);
    await teclear(control(d, E.relacionEntidad(1)), '');
    await act(async () => { fijar([{ ref: 'booking', label: 'follows' }]); });
    await salir(control(d, E.relacionEntidad(1)));
    expect(control(d, E.relacionEntidad(1)).value).toBe('Booking');
    expect(cambios).toEqual([]);
  });

  it('shows the incoming relations read only, in the language of the app', async () => {
    setLocale('es');
    const d = await montar([], [{ nombre: 'Booking', palabras: 'made by' }, { nombre: 'Room', palabras: '' }]);
    expect(d.textContent).toContain(ES.catalogo.panel.entidad.entrantes);
    expect([...d.querySelectorAll('output')].map((o) => o.textContent)).toEqual(['Booking: made by', 'Room']);
  });
});
