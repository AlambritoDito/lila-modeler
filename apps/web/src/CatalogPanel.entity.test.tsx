// @vitest-environment jsdom
/**
 * Data entities in the catalog panel (#1254, RM-08 § 3): the real panel over the engine's operations
 * (`CatalogPanel.risk.harness`) and the entities of the product Hotel of #1244.
 */
import { decodeLila, encodeLila, type CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOOKING, DATA_OBJECTS, entity, GUEST, productsHotel, RELATED_BOOKING } from '../../../packages/engine/test/project/fixtures/products-hotel';
import { boton, control, crear, desmontar, detalle, deshacer, doc, elegir, esperar, montar, objeto, pulsar, tecla, teclear } from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
const E = P.entidad;
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const campos = (): unknown => objeto(BOOKING)['dataFields'];
const nombres = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll<HTMLInputElement>('[aria-label^="Data field "][aria-label$=" name"]')].map((i) => i.value);
const ORIGINALES = DATA_OBJECTS[0]!['dataFields'];
const salir = async (i: HTMLElement): Promise<void> => { await act(async () => { i.blur(); }); await esperar(); };
const abrir = async (...mas: readonly CatalogObject[]): Promise<HTMLElement> => {
  const d = await montar(productsHotel(...mas));
  await elegir(d, 'Booking');
  return d;
};
const anadir = async (d: HTMLElement, nombre: string): Promise<void> => {
  const nueva = control(detalle(d), E.campoNombre(null));
  await teclear(nueva, nombre);
  await tecla(nueva, 'Enter');
};
const estado = (d: HTMLElement): string => d.querySelector('.catalogo-borrador')!.textContent!;

describe('data entities in the catalog panel (#1254)', () => {
  it('adds, moves and removes a data field: one change and one revision each, in the order of the file', async () => {
    const d = await abrir();
    await anadir(d, 'Departure');
    expect(objeto(BOOKING).revision).toBe(2);
    await pulsar(control(detalle(d), E.campoSubir(3)));
    expect(objeto(BOOKING).revision).toBe(3);
    expect(nombres(d)).toEqual(['Arrival', 'Departure', 'Nights']);
    const reabierto = decodeLila(await encodeLila(doc)).catalog!.find((o) => o.id === BOOKING)!;
    expect((reabierto['dataFields'] as { name: string }[]).map((c) => c.name)).toEqual(nombres(d));
    await deshacer(d);
    expect(nombres(d)).toEqual(['Arrival', 'Nights', 'Departure']);
    await pulsar(control(detalle(d), E.campoQuitar(3)));
    expect(campos()).toEqual(ORIGINALES);
    expect(objeto(BOOKING).revision).toBe(3);
  });

  it.each([['Escape'], [P.cerrar]])('a data field name typed and not confirmed is said and kept on the first %s, never lost silently', async (salida) => {
    const d = await abrir();
    const caja = control(detalle(d), E.campoNombre(1));
    await teclear(caja, 'Check-in date');
    if (salida === 'Escape') await tecla(caja, 'Escape'); else await pulsar(boton(d, P.cerrar));
    expect(d.querySelector('dialog')!.open).toBe(true);
    expect(estado(d)).toBe(P.sinGuardar(E.campoNombre(1), 'Booking'));
    expect(caja.value).toBe('Check-in date');
    // Confirmed now, it is saved and the warning goes.
    await salir(caja);
    expect(campos()).toEqual([{ name: 'Check-in date', description: 'The first night' }, { name: 'Nights' }]);
    expect(estado(d)).toBe('');
  });

  it('a second close discards it, and the file is as it was', async () => {
    const d = await abrir();
    const antes = doc;
    await teclear(control(detalle(d), E.campoNombre(null)), 'Departure');
    await pulsar(boton(d, P.cerrar));
    expect(estado(d)).toBe(P.sinGuardar(E.campoNombre(null), 'Booking'));
    await pulsar(boton(d, P.cerrar));
    expect(d.querySelector('dialog')!.open).toBe(false);
    expect(doc).toBe(antes);
  });

  it('text of both editors is named together, and a refused one dropped by leaving the object is said', async () => {
    const d = await abrir();
    const caja = control(detalle(d), E.campoNombre(1));
    await teclear(caja, 'x'.repeat(81));
    await salir(caja);
    await teclear(control(detalle(d), E.relacionPalabras(null)), 'made by');
    await pulsar(boton(d, P.cerrar));
    expect(estado(d)).toBe(P.sinGuardar(`${E.campoNombre(1)}, ${E.relacionPalabras(null)}`, 'Booking'));
    await elegir(d, 'Guest');
    expect(estado(d)).toBe(T.tabla.descartada(`${E.campoNombre(1)}, ${E.relacionPalabras(null)}`, 'Booking'));
    expect(campos()).toEqual(ORIGINALES);
  });

  it.each([['', P.nombreVacio], ['n'.repeat(81), E.nombreLargo]])('refuses the name %j and keeps the typed text', async (texto, motivo) => {
    const d = await abrir();
    const caja = control(detalle(d), E.campoNombre(2));
    await teclear(caja, texto);
    await tecla(caja, 'Enter');
    expect(detalle(d).textContent).toContain(motivo);
    expect(caja.value).toBe(texto);
    expect(objeto(BOOKING).revision).toBe(1);
  });

  it('a relation to Guest with words shows on Booking, and on Guest read only under the incoming ones', async () => {
    const d = await abrir();
    const entidadNueva = control(detalle(d), E.relacionEntidad(null));
    await teclear(entidadNueva, 'Guest');
    await tecla(entidadNueva, 'Enter');
    const palabras = control(detalle(d), E.relacionPalabras(null));
    await teclear(palabras, 'made by');
    await tecla(palabras, 'Enter');
    expect(objeto(BOOKING)['relatesTo']).toEqual([{ ref: GUEST, label: 'made by' }]);
    expect(objeto(BOOKING).revision).toBe(2);
    expect(control(detalle(d), E.relacionEntidad(1)).value).toBe('Guest');
    expect(control(detalle(d), E.relacionPalabras(1)).value).toBe('made by');
    await elegir(d, 'Guest');
    expect(detalle(d).textContent).toContain(E.entrantes);
    expect(detalle(d).textContent).toContain('Booking: made by');
    expect(detalle(d).querySelector(`[aria-label="${E.relacionEntidad(1)}"]`)).toBeNull();
  });

  it('an entry with an unknown member, edited and moved in the form, keeps it in the file', async () => {
    const d = await abrir({ ...RELATED_BOOKING, dataFields: [{ name: 'Arrival', format: 'date' }, { name: 'Nights' }], relatesTo: [{ ref: GUEST, weight: 2 }] });
    const caja = control(detalle(d), E.campoNombre(1));
    await teclear(caja, 'Arrives');
    await salir(caja);
    await pulsar(control(detalle(d), E.campoBajar(1)));
    const palabras = control(detalle(d), E.relacionPalabras(1));
    await teclear(palabras, 'made by');
    await salir(palabras);
    const reabierto = decodeLila(await encodeLila(doc)).catalog!.find((o) => o.id === BOOKING)!;
    expect(reabierto['dataFields']).toEqual([{ name: 'Nights' }, { name: 'Arrives', format: 'date' }]);
    expect(reabierto['relatesTo']).toEqual([{ ref: GUEST, label: 'made by', weight: 2 }]);
  });

  it('a new entity gets an owner and its first data field; ids and names constructor and __proto__ work', async () => {
    const d = await montar(productsHotel(entity('constructor', '__proto__')));
    await crear(d, 'data-entity', 'constructor');
    await anadir(d, '__proto__');
    expect(doc.catalog!.find((o) => o.type === 'data-entity' && o.name === 'constructor')!['dataFields']).toEqual([{ name: '__proto__' }]);
    const entidadNueva = control(detalle(d), E.relacionEntidad(null));
    await teclear(entidadNueva, '__proto__');
    await tecla(entidadNueva, 'Enter');
    await pulsar(control(detalle(d), P.listaAnadirA(P.campos.relatesTo)));
    expect(doc.catalog!.find((o) => o.name === 'constructor')!['relatesTo']).toEqual([{ ref: 'constructor' }]);
  });

  it('a list the engine reads as invalid is read only and shows what the file holds', async () => {
    const d = await abrir({ ...DATA_OBJECTS[0]!, dataFields: 'x', relatesTo: [{ ref: GUEST, label: 'made by' }] });
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('data-entity', BOOKING));
    expect(detalle(d).querySelectorAll('input, textarea, select')).toHaveLength(0);
    expect([...detalle(d).querySelectorAll('.entradas-texto')].map((o) => o.textContent)).toEqual(['"x"', 'Guest: made by']);
  });

  /** A press as the browser makes it on these buttons: the box with the focus keeps it. */
  const presionar = async (d: HTMLElement, nombre: string): Promise<void> => {
    await pulsar(control(detalle(d), nombre));
  };

  it.each([
    ['Description', P.campos.dataFields], [P.nombre, P.campos.dataFields], [E.campoNombre(1), P.campos.dataFields],
    ['Description', P.campos.relatesTo], [E.campoNombre(1), P.campos.relatesTo],
  ])('«Add» writes what was typed in %s too (%s)', async (caja, lista) => {
    const d = await abrir();
    if (lista === P.campos.relatesTo) {
      const entidadNueva = control(detalle(d), E.relacionEntidad(null));
      await teclear(entidadNueva, 'Guest');
      await tecla(entidadNueva, 'Enter');
    } else await teclear(control(detalle(d), E.campoNombre(null)), 'Departure');
    const escrita = caja === 'Description'
      ? detalle(d).querySelector<HTMLTextAreaElement>('textarea')!
      : control(detalle(d), caja);
    await act(async () => {
      escrita.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(escrita), 'value')!.set!.call(escrita, 'Typed');
      escrita.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await presionar(d, P.listaAnadirA(lista));
    expect(d.querySelector('.catalogo-error')).toBeNull();
    const booking = objeto(BOOKING);
    const primero = (booking['dataFields'] as { name: string }[])[0]!.name;
    expect(caja === 'Description' ? booking.description : caja === P.nombre ? booking.name : primero).toBe('Typed');
    expect((booking[lista === P.campos.relatesTo ? 'relatesTo' : 'dataFields'] as unknown[]).length).toBe(lista === P.campos.relatesTo ? 1 : 3);
    // A box of the same editor goes in the one change; any other is a change of its own.
    expect(booking.revision).toBe(caja === E.campoNombre(1) && lista === P.campos.dataFields ? 2 : 3);
  });

  it.each([[1], [2]])('emptying the entity of relation %i and going to the words of relation 2 removes that one only, and takes no focus from there', async (vaciada) => {
    const d = await abrir({ ...RELATED_BOOKING, relatesTo: [{ ref: GUEST, label: 'made by' }, { ref: BOOKING, label: 'follows' }] });
    const picker = control(detalle(d), E.relacionEntidad(vaciada));
    await teclear(picker, '');
    const palabras = control(detalle(d), E.relacionPalabras(2));
    await act(async () => { palabras.focus(); });
    await esperar();
    expect(objeto(BOOKING)['relatesTo']).toEqual([vaciada === 1 ? { ref: BOOKING, label: 'follows' } : { ref: GUEST, label: 'made by' }]);
    expect(objeto(BOOKING).revision).toBe(2);
    // Its own words went with relation 2: then the focus goes on to the row that is left.
    expect(document.activeElement).toBe(vaciada === 1 ? palabras : control(detalle(d), E.relacionQuitar(1)));
    if (vaciada === 1) expect(palabras.getAttribute('aria-label')).toBe(E.relacionPalabras(1));
  });

  it('says under Data fields, in the language of the app, that they hold no real records', async () => {
    setLocale('es');
    const d = await abrir();
    expect(detalle(d).textContent).toContain(ES.catalogo.panel.entidad.notaCampos);
    expect(control(detalle(d), ES.catalogo.panel.entidad.campoSubir(2))).toBeDefined();
  });
});
