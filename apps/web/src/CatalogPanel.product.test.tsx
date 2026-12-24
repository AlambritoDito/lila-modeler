// @vitest-environment jsdom
/**
 * Products in the catalog panel (#1253, RM-08 § 2): the real panel over the engine's operations
 * (`CatalogPanel.risk.harness`) and the product Hotel of #1244.
 */
import { decodeLila, encodeLila, processesOf, type CatalogObject } from '@lila-modeler/engine/project';
import { agentToolMessages } from '@lila-modeler/engine/messages';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BREAKFAST, HOTEL_STAY, PRODUCT_MANAGER, product, productsHotel, ROOM_NIGHT, WEEKEND_PACKAGE } from '../../../packages/engine/test/project/fixtures/products-hotel';
import { boton, control, crear, desmontar, detalle, deshacer, doc, elegir, montar, objeto, pulsar, tecla, teclear } from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const combo = (d: HTMLElement, campo: string): HTMLInputElement => control(detalle(d), campo);
const fila = (n: number, campos: typeof P.campos = P.campos): string => `${campos.componentRefs} ${n}`;
const filas = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll<HTMLInputElement>('[role="combobox"]')]
  .filter((i) => i.getAttribute('aria-label')!.startsWith(`${P.campos.componentRefs} `) || i.getAttribute('aria-label')!.startsWith(`${ES.catalogo.panel.campos.componentRefs} `))
  .map((i) => i.value);
const opciones = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll('[role="option"]')].map((o) => o.textContent!);
const alertas = (d: HTMLElement): (string | null)[] => [...detalle(d).querySelectorAll('[role="alert"]')].map((a) => a.textContent);
/** Adds a component by keyboard: «Add», the name, Enter. */
async function anadir(d: HTMLElement, nombre: string, P_: typeof P = P): Promise<HTMLInputElement> {
  await pulsar(control(detalle(d), P_.listaAnadirA(P_.campos.componentRefs)));
  const entrada = document.activeElement as HTMLInputElement;
  await teclear(entrada, nombre);
  await tecla(entrada, 'Enter');
  return entrada;
}
const refs = (id: string): unknown => objeto(id)['componentRefs'];

describe('products in the catalog panel (#1253)', () => {
  it('creates a product and adds two components, kept in the order added by the saved file', async () => {
    const d = await montar(productsHotel());
    await crear(d, 'product', 'Weekend');
    const id = doc.catalog!.find((o) => o.name === 'Weekend')!.id;
    expect(detalle(d).textContent).not.toContain(P.sinFormulario);
    await anadir(d, 'Breakfast');
    await anadir(d, 'Room night');
    expect(refs(id)).toEqual([BREAKFAST, ROOM_NIGHT]);
    const dueno = combo(d, P.campos.ownerRef);
    await teclear(dueno, 'manager');
    await tecla(dueno, 'Enter');
    expect(objeto(id)['ownerRef']).toBe(PRODUCT_MANAGER);
    const reabierto = decodeLila(await encodeLila(doc));
    expect(reabierto.catalog!.find((o) => o.id === id)).toEqual(objeto(id));
  });

  it.each([['en', T], ['es', ES]] as const)('refuses a component that closes a loop with the text of § 7 (%s), list unchanged and focus in it', async (locale, S) => {
    setLocale(locale);
    const d = await montar(productsHotel());
    await elegir(d, 'Room night');
    const antes = doc;
    const entrada = await anadir(d, 'Hotel stay', S.catalogo.panel as typeof P);
    const texto = agentToolMessages(locale).catalogComponentCycle(`product/${HOTEL_STAY}`, `product/${ROOM_NIGHT}`);
    expect(alertas(d)).toEqual([texto]);
    expect(doc).toBe(antes);
    expect(document.activeElement).toBe(entrada);
    expect(entrada.value).toBe('');
    // Itself too, and the next accepted choice takes the refusal away.
    await teclear(entrada, 'Room night');
    await tecla(entrada, 'Enter');
    expect(alertas(d)).toEqual([agentToolMessages(locale).catalogComponentCycle(`product/${ROOM_NIGHT}`, `product/${ROOM_NIGHT}`)]);
    await teclear(entrada, 'Breakfast');
    await tecla(entrada, 'Enter');
    expect(alertas(d)).toEqual([]);
    expect(refs(ROOM_NIGHT)).toEqual([BREAKFAST]);
  });

  it('a dismissed refusal does not come back when an undo restores the catalog it was said about', async () => {
    const d = await montar(productsHotel());
    await elegir(d, 'Room night');
    await anadir(d, 'Hotel stay');
    expect(alertas(d)).toHaveLength(1);
    const nombre = control(detalle(d), P.nombre);
    await teclear(nombre, 'Night');
    await tecla(nombre, 'Enter');
    expect(alertas(d)).toEqual([]);
    await deshacer(d);
    expect(objeto(ROOM_NIGHT).name).toBe('Room night');
    expect(alertas(d)).toEqual([]);
  });

  it('refuses a change of a row that closes a loop, and keeps what it had', async () => {
    const d = await montar(productsHotel(product(ROOM_NIGHT, 'Room night', [BREAKFAST])));
    await elegir(d, 'Room night');
    const entrada = combo(d, fila(1));
    await teclear(entrada, 'Hotel');
    await tecla(entrada, 'Enter');
    expect(alertas(d)).toHaveLength(1);
    expect(entrada.value).toBe('Breakfast');
    expect(refs(ROOM_NIGHT)).toEqual([BREAKFAST]);
  });

  it('warns about a loop written by hand, in EN and ES, and lets its entries be removed', async () => {
    setLocale('es');
    const d = await montar(productsHotel(product(ROOM_NIGHT, 'Room night', [HOTEL_STAY])));
    await elegir(d, 'Room night');
    expect(detalle(d).textContent).toContain(`product/${ROOM_NIGHT}: se contiene a sí mismo`);
    await act(async () => { setLocale('en'); });
    expect(detalle(d).textContent).toContain(`product/${ROOM_NIGHT}: it contains itself, directly or through its components; componentRefs is kept as it is.`);
    await pulsar(control(detalle(d), P.listaQuitar(P.campos.componentRefs, 1)));
    expect(Object.hasOwn(objeto(ROOM_NIGHT), 'componentRefs')).toBe(false);
    expect(detalle(d).textContent).not.toContain('it contains itself');
  });

  it('deleting a component lists what contains it; remove references and replace with, both undone', async () => {
    const d = await montar(productsHotel(product(WEEKEND_PACKAGE, 'Weekend package')));
    await elegir(d, 'Room night');
    const antes = doc;
    await pulsar(control(detalle(d), P.borrarDe('Room night')));
    expect(detalle(d).textContent).toContain(P.usoObjeto('Hotel stay', P.campos.componentRefs));
    await pulsar(boton(d, P.quitarYBorrar));
    expect(doc.catalog!.some((o) => o.id === ROOM_NIGHT)).toBe(false);
    expect(refs(HOTEL_STAY)).toEqual([BREAKFAST]);
    await deshacer(d);
    expect(doc.catalog).toEqual(antes.catalog);

    await elegir(d, 'Room night');
    await pulsar(control(detalle(d), P.borrarDe('Room night')));
    const por = combo(d, P.reemplazarPor);
    await teclear(por, 'Weekend');
    await tecla(por, 'Enter');
    await pulsar(boton(d, P.reemplazarYBorrar));
    expect(refs(HOTEL_STAY)).toEqual([WEEKEND_PACKAGE, BREAKFAST]);
    await deshacer(d);
    expect(doc.catalog).toEqual(antes.catalog);
    expect(processesOf(doc)).toEqual(processesOf(antes));
  });

  it('says why a replacement would close a loop, and does not offer to do it', async () => {
    // Weekend package holds Hotel stay: as a replacement of Room night it would contain itself.
    const d = await montar(productsHotel(product(WEEKEND_PACKAGE, 'Weekend package', [HOTEL_STAY])));
    await elegir(d, 'Room night');
    await pulsar(control(detalle(d), P.borrarDe('Room night')));
    const por = combo(d, P.reemplazarPor);
    await teclear(por, 'Weekend');
    await tecla(por, 'Enter');
    expect(alertas(d)).toContain(agentToolMessages('en').catalogComponentCycle(`product/${WEEKEND_PACKAGE}`, `product/${HOTEL_STAY}`));
    expect(boton(d, P.reemplazarYBorrar).disabled).toBe(true);
  });

  it('a product with "componentRefs": "x" is read only and shows what the file holds', async () => {
    const d = await montar(productsHotel(product(ROOM_NIGHT, 'Room night', 'x', { ownerRef: PRODUCT_MANAGER })));
    await elegir(d, 'Room night');
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('product', ROOM_NIGHT));
    expect(detalle(d).textContent).toContain('Product manager');
    expect(detalle(d).textContent).toContain('"x"');
    expect(detalle(d).querySelectorAll('input, textarea, select')).toHaveLength(0);
  });

  it('offers no person, and takes `constructor` as an id (#762)', async () => {
    const persona: CatalogObject = { type: 'person', id: 'person-ana', name: 'Ana', revision: 1 };
    const d = await montar(productsHotel(persona, product('constructor', 'Spa', [BREAKFAST])));
    await elegir(d, 'Spa');
    for (const campo of [P.campos.ownerRef, fila(1)]) {
      const entrada = combo(d, campo);
      await tecla(entrada, 'ArrowDown');
      expect(opciones(d).length).toBeGreaterThan(0);
      expect(opciones(d)).not.toContain('Ana');
      await tecla(entrada, 'Escape');
      expect(detalle(d).querySelectorAll('[role="option"]')).toHaveLength(0);
    }
    await anadir(d, 'Room night');
    expect(refs('constructor')).toEqual([BREAKFAST, ROOM_NIGHT]);
    await elegir(d, 'Breakfast');
    await anadir(d, 'Spa');
    expect(alertas(d)).toEqual([agentToolMessages('en').catalogComponentCycle('product/constructor', `product/${BREAKFAST}`)]);
    expect(filas(d)).toEqual(['']);
  });

  it('opening the panel writes nothing', async () => {
    const base = productsHotel();
    await montar(base);
    expect(doc).toBe(base);
  });
});
