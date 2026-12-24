// @vitest-environment jsdom
/**
 * What a system depends on, in the catalog panel (#1163, RM-07 § 5): the real panel over the
 * engine's operations (`CatalogPanel.risk.harness`) and the map-kinds Hotel of #1154.
 */
import { catalogObjectText, decodeLila, encodeLila, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel';
import { control, desmontar, detalle, deshacer, doc, elegir, montar, objeto, pulsar, tecla, teclear } from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import { en as T } from './strings.en';

const P = T.catalogo.panel;
const CAMPO = P.campos.dependsOnRefs;
const PROPIO = `system/${PROPERTY_SYSTEM}: dependsOnRefs lists the system itself; it is kept as it is and not drawn.`;
const MALFORMADO = `system/${PROPERTY_SYSTEM}: dependsOnRefs is not a list of system ids; it is kept as it is.`;
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

/** The Hotel with the Property system depending on `value`; `undefined` takes the field away. */
function hotel(value?: unknown): ProjectDocument {
  const base = mapKindsHotel();
  return { ...base, catalog: base.catalog!.map((o): CatalogObject => {
    if (o.id !== PROPERTY_SYSTEM) return o;
    const { dependsOnRefs: _, ...resto } = o as CatalogObject & { dependsOnRefs?: unknown };
    return (value === undefined ? resto : { ...resto, dependsOnRefs: value }) as CatalogObject;
  }) };
}
const deps = (): unknown => objeto(PROPERTY_SYSTEM)['dependsOnRefs'];
const filas = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll<HTMLInputElement>(`[role="combobox"][aria-label^="${CAMPO} "]`)].map((i) => i.value);
const opciones = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll('[role="option"]')].map((o) => o.textContent!);
const avisos = (d: HTMLElement): (string | null)[] => [...detalle(d).querySelectorAll('.catalogo-aviso')].map((a) => a.textContent);
async function anadir(d: HTMLElement, texto: string): Promise<HTMLInputElement> {
  await pulsar(control(detalle(d), P.listaAnadirA(CAMPO)));
  const entrada = document.activeElement as HTMLInputElement;
  await teclear(entrada, texto);
  return entrada;
}

describe('what a system depends on, in the form (#1163)', () => {
  it('adds the gateway by keyboard, written after url and kept by the saved file; undo takes it back', async () => {
    const d = await montar(hotel());
    await elegir(d, 'Property system');
    const entrada = await anadir(d, 'Payment');
    await tecla(entrada, 'Enter');
    expect(deps()).toEqual([PAYMENT_GATEWAY]);
    expect(document.activeElement).toBe(entrada);
    const texto = catalogObjectText(objeto(PROPERTY_SYSTEM));
    expect(texto.indexOf('"dependsOnRefs"')).toBeGreaterThan(texto.indexOf('"url"'));
    const reabierto = decodeLila(await encodeLila(doc));
    expect(reabierto.catalog!.find((o) => o.id === PROPERTY_SYSTEM)).toEqual(objeto(PROPERTY_SYSTEM));
    await deshacer(d);
    expect(Object.hasOwn(objeto(PROPERTY_SYSTEM), 'dependsOnRefs')).toBe(false);
    expect(filas(d)).toEqual([]);
  });

  it('removes an entry: the field goes, the focus stays on «Add», and undo restores the list', async () => {
    const d = await montar(hotel([PAYMENT_GATEWAY]));
    await elegir(d, 'Property system');
    await pulsar(control(detalle(d), P.listaQuitar(CAMPO, 1)));
    expect(Object.hasOwn(objeto(PROPERTY_SYSTEM), 'dependsOnRefs')).toBe(false);
    expect(document.activeElement).toBe(control(detalle(d), P.listaAnadirA(CAMPO)));
    await deshacer(d);
    expect(deps()).toEqual([PAYMENT_GATEWAY]);
    expect(filas(d)).toEqual(['Payment gateway']);
  });

  it('does not offer the system itself', async () => {
    const d = await montar(hotel());
    await elegir(d, 'Property system');
    await tecla(await anadir(d, ''), 'ArrowDown');
    expect(opciones(d)).toContain('Payment gateway');
    expect(opciones(d)).not.toContain('Property system');
  });

  it('shows and keeps an own id already in the file, with the warning in EN and ES', async () => {
    const d = await montar(hotel([PROPERTY_SYSTEM]));
    await elegir(d, 'Property system');
    expect(filas(d)).toEqual(['Property system']);
    expect(avisos(d)).toEqual([PROPIO]);
    await act(async () => { setLocale('es'); });
    expect(detalle(d).textContent).toContain(`system/${PROPERTY_SYSTEM}: dependsOnRefs lista el propio sistema; se conserva tal cual y no se dibuja.`);
    await act(async () => { setLocale('en'); });
    // Another row does not offer it either; adding one keeps the own id.
    const entrada = await anadir(d, '');
    await tecla(entrada, 'ArrowDown');
    expect(opciones(d)).not.toContain('Property system');
    await teclear(entrada, 'Payment');
    await tecla(entrada, 'Enter');
    expect(deps()).toEqual([PROPERTY_SYSTEM, PAYMENT_GATEWAY]);
    await pulsar(control(detalle(d), P.listaQuitar(CAMPO, 1)));
    expect(deps()).toEqual([PAYMENT_GATEWAY]);
    expect(avisos(d)).toEqual([]);
  });

  it.each([['x'], [['nobody', 3]]])('a malformed value %j is shown, survives a rename and is replaced whole by an edit', async (value) => {
    const d = await montar(hotel(value));
    await elegir(d, 'Property system');
    expect(avisos(d)).toEqual([MALFORMADO]);
    expect(detalle(d).textContent).toContain(JSON.stringify(value));
    expect(filas(d)).toEqual(typeof value === 'string' ? [] : [T.catalogo.noEnCatalogo('nobody')]);
    const nombre = control(detalle(d), P.nombre);
    await teclear(nombre, 'PMS');
    await tecla(nombre, 'Enter');
    expect(objeto(PROPERTY_SYSTEM).name).toBe('PMS');
    expect(deps()).toEqual(value);
    const entrada = await anadir(d, 'Payment');
    await tecla(entrada, 'Enter');
    expect(deps()).toEqual(typeof value === 'string' ? [PAYMENT_GATEWAY] : ['nobody', PAYMENT_GATEWAY]);
    expect(avisos(d)).toEqual([]);
    await deshacer(d);
    expect(deps()).toEqual(value);
  });

});
