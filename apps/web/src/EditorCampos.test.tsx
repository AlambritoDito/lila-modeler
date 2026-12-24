// @vitest-environment jsdom
/**
 * The editor of data fields on its own (#1254): outside any dialog, mounted twice, over a list kept
 * by the test as a container would keep it.
 */
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { control, esperar, pulsar, tecla, teclear } from './CatalogPanel.risk.harness';
import { hayBorradorPendiente } from './edicionEnCurso';
import { EditorCampos } from './EditorCampos';
import { setLocale } from './i18n';
import type { Entrada } from './ListaEntradas';
import { en as T } from './strings.en';

const E = T.catalogo.panel.entidad;
const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const f of desmontar.splice(0)) f(); document.body.replaceChildren(); });

/** What each confirmed change asked for, and the pending text of each editor. */
let cambios: (readonly Entrada[] | null)[];
let fijar: (lista: readonly Entrada[]) => void;
const borradores = [{ current: null }, { current: null }] as { current: (() => string | null) | null }[];

async function montar(inicial: readonly Entrada[]): Promise<[HTMLElement, HTMLElement]> {
  cambios = [];
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [lista, setLista] = useState(inicial);
    fijar = setLista;
    const cambiar = (nueva: readonly Entrada[] | null): void => { cambios.push(nueva); setLista(nueva ?? []); };
    return <>{[0, 1].map((i) => <div key={i}><EditorCampos entradas={lista} onCambiar={cambiar} borrador={borradores[i]} /></div>)}</>;
  }
  act(() => { raiz.render(<Arnes />); });
  await esperar();
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return [contenedor.children[0] as HTMLElement, contenedor.children[1] as HTMLElement];
}

const nombres = (d: HTMLElement): string[] => [...d.querySelectorAll<HTMLInputElement>('[data-fila] .entradas-cabeza')].map((i) => i.value);
const salir = async (i: HTMLElement): Promise<void> => { await act(async () => { i.blur(); }); await esperar(); };

const DOS: readonly Entrada[] = [{ name: 'Arrival', description: 'The first night', unit: 'd' }, { name: 'Nights' }];

describe('EditorCampos (#1254)', () => {
  it('two of them over one list show the same rows, and a change in one is one change', async () => {
    const [a, b] = await montar(DOS);
    const caja = control(a, E.campoNombre(2));
    await teclear(caja, '  Guests  ');
    expect(cambios).toEqual([]);
    expect(hayBorradorPendiente()).toBe(true);
    await tecla(caja, 'Enter');
    expect(cambios).toEqual([[DOS[0], { name: 'Guests' }]]);
    expect(nombres(b)).toEqual(['Arrival', 'Guests']);
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('an edit keeps the unknown members of its entry, after the known ones, and leaves the others alone', async () => {
    const [a] = await montar(DOS);
    const caja = control(a, E.campoDescripcion(1));
    await teclear(caja, '');
    await salir(caja);
    expect(JSON.stringify(cambios[0])).toBe(JSON.stringify([{ name: 'Arrival', unit: 'd' }, { name: 'Nights' }]));
  });

  it('adds, moves and removes, with the focus on the row or the next one', async () => {
    const [a] = await montar(DOS);
    const nueva = control(a, E.campoNombre(null));
    await teclear(nueva, 'Departure');
    await tecla(nueva, 'Enter');
    expect(cambios.at(-1)).toEqual([...DOS, { name: 'Departure' }]);
    expect(document.activeElement).toBe(nueva);
    expect(nueva.value).toBe('');
    await pulsar(control(a, E.campoSubir(3)));
    expect(nombres(a)).toEqual(['Arrival', 'Departure', 'Nights']);
    expect(document.activeElement).toBe(control(a, E.campoSubir(2)));
    await pulsar(control(a, E.campoSubir(2)));
    // At the top «up» is disabled: «down» of the same row.
    expect(document.activeElement).toBe(control(a, E.campoBajar(1)));
    await pulsar(control(a, E.campoQuitar(1)));
    expect(cambios.at(-1)).toEqual(DOS);
    expect(document.activeElement).toBe(control(a, E.campoQuitar(1)));
    await pulsar(control(a, E.campoQuitar(2)));
    expect(document.activeElement).toBe(control(a, E.campoQuitar(1)));
    await pulsar(control(a, E.campoQuitar(1)));
    expect(cambios.at(-1)).toBeNull();
    expect(document.activeElement).toBe(control(a, E.campoNombre(null)));
    expect(cambios).toHaveLength(6);
  });

  it.each([
    ['', T.catalogo.panel.nombreVacio],
    ['x'.repeat(81), E.nombreLargo],
    ['a\u2028b', E.unaLinea],
  ])('refuses the name %j with its reason; the text stays and follows its row', async (texto, motivo) => {
    const [a] = await montar(DOS);
    const caja = control(a, E.campoNombre(1));
    await teclear(caja, texto);
    await salir(caja);
    expect(cambios).toEqual([]);
    expect(caja.value).toBe(texto);
    expect(caja.getAttribute('aria-invalid')).toBe('true');
    expect(a.textContent).toContain(motivo);
    expect(borradores[0]!.current!()).toBe(E.campoNombre(1));
    expect(hayBorradorPendiente()).toBe(true);
    await pulsar(control(a, E.campoBajar(1)));
    expect(cambios).toEqual([[DOS[1], DOS[0]]]);
    expect(control(a, E.campoNombre(2)).value).toBe(texto);
    expect(borradores[0]!.current!()).toBe(E.campoNombre(2));
    // Changed from outside (an undo): it stays with its entry.
    await act(async () => { fijar(DOS); });
    expect(control(a, E.campoNombre(1)).value).toBe(texto);
  });

  it('80 characters are written, 240 of a description too', async () => {
    const [a] = await montar(DOS);
    const nombre = control(a, E.campoNombre(2));
    await teclear(nombre, 'x'.repeat(80));
    await salir(nombre);
    const descripcion = control(a, E.campoDescripcion(2));
    await teclear(descripcion, 'y'.repeat(241));
    await salir(descripcion);
    expect(a.textContent).toContain(E.descripcionLarga);
    await teclear(descripcion, 'y'.repeat(240));
    await salir(descripcion);
    expect(cambios).toHaveLength(2);
  });

  it('what is typed goes in the same change as a press on a row button', async () => {
    const [a] = await montar(DOS);
    await teclear(control(a, E.campoNombre(2)), 'Guests');
    const subir = control(a, E.campoSubir(2));
    const pulsacion = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { subir.dispatchEvent(pulsacion); });
    expect(pulsacion.defaultPrevented).toBe(true);
    await pulsar(subir);
    expect(cambios).toEqual([[{ name: 'Guests' }, DOS[0]]]);
  });

  it('refuses the 101st field with a message, and the typed name stays', async () => {
    const [a] = await montar(Array.from({ length: 100 }, (_, i) => ({ name: `Field ${i}` })));
    const nueva = control(a, E.campoNombre(null));
    await teclear(nueva, 'One more');
    await tecla(nueva, 'Enter');
    expect(cambios).toEqual([]);
    expect(a.querySelector('[role="alert"]')!.textContent).toBe(E.demasiadosCampos);
    expect(nueva.value).toBe('One more');
    expect(borradores[0]!.current!()).toBe(E.campoNombre(null));
  });

  it('a change from outside to the entry being typed in keeps the text, its mark and the focus', async () => {
    const [a] = await montar(DOS);
    const caja = control(a, E.campoNombre(2));
    await teclear(caja, 'Guests');
    await act(async () => { fijar([DOS[0]!, { name: 'Nights', description: 'How many' }]); });
    expect(caja.value).toBe('Guests');
    expect(borradores[0]!.current!()).toBe(E.campoNombre(2));
    expect(hayBorradorPendiente()).toBe(true);
    // One inserted above: the box, its text and the focus stay with their entry.
    await act(async () => { fijar([{ name: 'Room' }, DOS[0]!, { name: 'Nights', description: 'How many' }]); });
    expect(control(a, E.campoNombre(3))).toBe(caja);
    expect(document.activeElement).toBe(caja);
    expect(caja.value).toBe('Guests');
    expect(cambios).toEqual([]);
    await salir(caja);
    expect(cambios.at(-1)![2]).toEqual({ name: 'Guests', description: 'How many' });
  });

  it('says that a text was not saved when its entry is removed from outside', async () => {
    const [a] = await montar(DOS);
    await teclear(control(a, E.campoNombre(2)), 'Guests');
    await act(async () => { fijar([DOS[0]!]); });
    expect(a.querySelector('[role="alert"]')!.textContent).toBe(E.descartada(E.campoNombre(2), 'Guests'));
    expect(borradores[0]!.current!()).toBeNull();
  });

  const x = (name: string, description?: string): Entrada => (description === undefined ? { name } : { name, description });
  const [A, C, Addr] = [x('A'), x('C'), x('Addr')];

  // Row and text typed in its name, what the list becomes, and the row that keeps the text.
  it.each<[string, Entrada[], number, Entrada[], number]>([
    ['the first of two equal entries edited: the text stays on the second', [Addr, Addr], 2, [x('Addr', 'd'), Addr], 2],
    ['equal entries, one inserted above: the second stays the second', [Addr, Addr], 2, [A, Addr, Addr], 3],
    ['the only changed one, in its place, with its name', [A, x('Nights'), C], 2, [A, x('Nights', 'd'), C], 2],
    ['the only changed one, renamed with the same description', [A, x('Nights', 'd'), C], 2, [A, x('Stays', 'd'), C], 2],
  ])('after a change from outside, %s', async (_, antes, fila, despues, queda) => {
    const [a] = await montar(antes);
    await teclear(control(a, E.campoNombre(fila)), 'Typed');
    await act(async () => { fijar(despues); });
    expect(control(a, E.campoNombre(queda)).value).toBe('Typed');
    expect([...a.querySelectorAll<HTMLInputElement>('[data-fila] .entradas-cabeza')].filter((i) => i.value === 'Typed')).toHaveLength(1);
    expect(a.querySelector('[role="alert"]')).toBeNull();
  });

  it.each<[string, Entrada[], number, Entrada[]]>([
    ['replaced by another', [A, x('Nights'), C], 2, [A, x('Price'), C]],
    ['moved down and renamed under a new one', [A, x('Nights')], 2, [A, x('New'), x('Nights booked')]],
    ['one of two equal entries, the other removed', [Addr, Addr], 2, [Addr]],
    ['changed along with another', [x('A', 'a'), x('B', 'b')], 1, [x('A', 'z'), x('B', 'z')]],
  ])('after a change from outside in doubt (%s) says the text was not saved, with the text', async (_, antes, fila, despues) => {
    const [a] = await montar(antes);
    await teclear(control(a, E.campoNombre(fila)), 'Typed');
    await act(async () => { fijar(despues); });
    expect([...a.querySelectorAll<HTMLInputElement>('[data-fila] input')].map((i) => i.value)).not.toContain('Typed');
    expect(a.querySelector('[role="alert"]')!.textContent).toBe(E.descartada(E.campoNombre(fila), 'Typed'));
    expect(borradores[0]!.current!()).toBeNull();
    // The message stays while the text is typed again.
    await teclear(control(a, E.campoNombre(1)), 'Typ');
    expect(a.querySelector('[role="alert"]')).not.toBeNull();
    expect(cambios).toEqual([]);
  });

  it('a second change from outside adds its text to the message, the first one still shown', async () => {
    const [a] = await montar(DOS);
    await teclear(control(a, E.campoNombre(2)), 'Guests');
    await act(async () => { fijar([DOS[0]!]); });
    await teclear(control(a, E.campoNombre(1)), 'Landing');
    await act(async () => { fijar([]); });
    expect(a.querySelector('[role="alert"]')!.textContent).toBe(`${E.descartada(E.campoNombre(2), 'Guests')} ${E.descartada(E.campoNombre(1), 'Landing')}`);
  });

  it('an entry goes past two equal ones by «Move down», the focus going with it', async () => {
    const [a] = await montar([Addr, Addr, x('Q')]);
    await pulsar(control(a, E.campoBajar(1)));
    expect(document.activeElement).toBe(control(a, E.campoBajar(2)));
    expect(cambios).toEqual([]);
    await pulsar(document.activeElement as HTMLElement);
    expect(nombres(a)).toEqual(['Addr', 'Q', 'Addr']);
    expect(document.activeElement).toBe(control(a, E.campoSubir(3)));
  });

  it('text in the row to add makes the project unsaved', async () => {
    const [a] = await montar(DOS);
    const nueva = control(a, E.campoDescripcion(null));
    await teclear(nueva, 'd');
    expect(hayBorradorPendiente()).toBe(true);
    await teclear(nueva, '');
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('keeps members called constructor and __proto__', async () => {
    const [a] = await montar(JSON.parse('[{"name":"__proto__","__proto__":{"a":1},"constructor":"c"},{"name":"constructor"}]') as Entrada[]);
    await pulsar(control(a, E.campoBajar(1)));
    expect(JSON.stringify(cambios[0])).toBe('[{"name":"constructor"},{"name":"__proto__","__proto__":{"a":1},"constructor":"c"}]');
    const caja = control(a, E.campoDescripcion(2));
    await teclear(caja, 'd');
    await salir(caja);
    expect(JSON.stringify(cambios[1]![1])).toBe('{"name":"__proto__","description":"d","__proto__":{"a":1},"constructor":"c"}');
  });
});
