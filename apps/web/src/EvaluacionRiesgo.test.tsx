// @vitest-environment jsdom
/** The risk assessment editor (#813, RM-03 § 4.5, § 6), in the catalog panel on the Risk Hotel. */
import { catalogObjectText, type CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boton, control, crear, deshacer, desmontar, detalle, doc, elegir, montar, objeto, pulsar, seleccionar, teclear, tecla,
} from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import {
  ARCHIVE_LOST, CARD_FRAUD, DATA_LEAK, LOST_KEYS, NO_SHOW, OVERBOOKING, RISK_CATALOG, riskHotelRepository,
  SCALE_5X5, SCALE_MISSING,
} from './RiskHotel.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
const E = P.evaluacion;
const ESCALA = P.campos.scaleRef;
const [LI, II, LR, IR] = [E.ejes.inherentLikelihood, E.ejes.inherentImpact, E.ejes.residualLikelihood, E.ejes.residualImpact];
const SCALE_3X3: CatalogObject = {
  type: 'risk-scale', id: 'risk-scale-h3x3x3x3x3x3', name: '3 × 3', revision: 1,
  likelihoodLevels: ['Low', 'Mid', 'High'], impactLevels: ['Small', 'Mid', 'Big'], bands: [{ name: 'Fine', from: 1 }, { name: 'Bad', from: 6 }],
};
const SIN_ESCALA = RISK_CATALOG.filter((o) => o.type !== 'risk-scale').map((o) => {
  if (o.type !== 'risk') return o;
  const { scaleRef, inherentLikelihood, inherentImpact, residualLikelihood, residualImpact, assessedOn, ...resto } = o;
  return resto as CatalogObject;
});

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const abrir = async (riesgo: string, catalogo = RISK_CATALOG): Promise<HTMLElement> => {
  const d = await montar(await riskHotelRepository(catalogo));
  await elegir(d, riesgo);
  return d;
};
const lista = (d: HTMLElement, nombre: string): HTMLSelectElement => control<HTMLSelectElement>(d, nombre);
const lee = (d: HTMLElement, nombre: string): string => lista(d, nombre).selectedOptions[0]!.textContent!;
const grupoPar = (d: HTMLElement, par: 'inherent' | 'residual'): HTMLElement =>
  [...detalle(d).querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.querySelector('span')!.textContent === E.pares[par])!;
const salidas = (d: HTMLElement, par: 'inherent' | 'residual'): string[] => [...grupoPar(d, par).querySelectorAll('output')].map((o) => o.textContent!);
const valores = (id: string): unknown[] => ['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'].map((c) => objeto(id)[c] ?? null);
const elige = async (d: HTMLElement, nombre: string, valor: string): Promise<void> => {
  const s = lista(d, nombre);
  s.focus();
  await seleccionar(s, valor);
  // Focus stays on the control just used.
  expect(document.activeElement).toBe(lista(d, nombre));
};
const error = (d: HTMLElement): string => d.querySelector('.catalogo-error')?.textContent ?? '';

describe('risk assessment editor (#813)', () => {
  it('Overbooking: scale line, both pairs with score and band, the date', async () => {
    const d = await abrir('Overbooking');
    expect(detalle(d).textContent).toContain('5 × 5');
    expect([LI, II, LR, IR].map((n) => lee(d, n))).toEqual(['4 · Likely', '3 · Moderate', '2 · Unlikely', '3 · Moderate']);
    expect(salidas(d, 'inherent')).toEqual(['12 · High']);
    expect(salidas(d, 'residual')).toEqual(['6 · Medium']);
    expect(control(d, E.fecha).value).toBe('2026-11-30');
    // One scale: a line, not a select.
    expect(detalle(d).querySelector(`select[aria-label="${ESCALA}"]`)).toBeNull();
  });

  it('a missing residual is not assessed, never the inherent position, controls or not', async () => {
    const d = await abrir('Card fraud at the desk');
    expect([lee(d, LR), lee(d, IR)]).toEqual([E.sinEvaluar, E.sinEvaluar]);
    expect(salidas(d, 'residual')).toEqual([E.parSinEvaluar.residual]);
    expect(salidas(d, 'inherent')).toEqual(['15 · High']);
    expect(control(d, `${P.campos.controlRefs} 1`).value).toBe('Card tokenisation');
    expect(control(d, E.fecha).value).toBe('');
    expect(detalle(d).textContent).toContain(E.sinFecha);
    expect(objeto(CARD_FRAUD).revision).toBe(1);
  });

  it('a first pair is written whole, alone, and undone', async () => {
    const d = await abrir('No-show without deposit');
    const antes = catalogObjectText(objeto(NO_SHOW));
    await elige(d, LI, '2');
    expect(salidas(d, 'inherent')).toEqual([E.pendiente]);
    expect(catalogObjectText(objeto(NO_SHOW))).toBe(antes);
    await elige(d, II, '3');
    expect(objeto(NO_SHOW)).toEqual({ ...JSON.parse(antes), revision: 2, inherentLikelihood: 2, inherentImpact: 3 });
    expect(salidas(d, 'inherent')).toEqual(['6 · Medium']);
    await deshacer(d);
    expect(catalogObjectText(objeto(NO_SHOW))).toBe(antes);
    expect([lee(d, LI), lee(d, II)]).toEqual([E.sinEvaluar, E.sinEvaluar]);
  });

  it('«Not assessed» on either value clears the pair only', async () => {
    const d = await abrir('Overbooking');
    await elige(d, LR, '');
    expect(valores(OVERBOOKING)).toEqual([4, 3, null, null]);
    expect(objeto(OVERBOOKING).assessedOn).toBe('2026-11-30');
    expect([lee(d, LR), lee(d, IR)]).toEqual([E.sinEvaluar, E.sinEvaluar]);
    await deshacer(d);
    expect(valores(OVERBOOKING)).toEqual([4, 3, 2, 3]);
  });

  it('a value outside the scale is shown as stored and repaired', async () => {
    const d = await abrir('Lost key cards');
    expect(lee(d, LI)).toBe(`6 · ${E.fuera}`);
    expect(salidas(d, 'inherent')).toEqual([E.fuera]);
    expect(objeto(LOST_KEYS).inherentLikelihood).toBe(6);
    await elige(d, LI, '5');
    expect(valores(LOST_KEYS)).toEqual([5, 2, 2, 2]);
    expect(detalle(d).textContent).not.toContain(E.fuera);
  });

  it('a change of the other pair is refused while one is broken, in words, and nothing moves', async () => {
    const d = await abrir('Lost key cards');
    await elige(d, LR, '3');
    expect(error(d)).toBe(T.catalogo.error(E.rechazo.fueraDeEscala(LI, 6, 5, '5 × 5')));
    expect(lee(d, LR)).toBe('2 · Unlikely');
    expect(objeto(LOST_KEYS).revision).toBe(1);
  });

  it('half a pair shows what is stored, and is completed', async () => {
    const d = await abrir('Archived records lost');
    expect([lee(d, LR), lee(d, IR)]).toEqual(['2 · Unlikely', E.sinEvaluar]);
    expect(salidas(d, 'residual')).toEqual([E.incompleta]);
    // The other pair cannot be written past the half one: refused, worded.
    await elige(d, II, '5');
    expect(error(d)).toBe(T.catalogo.error(E.rechazo.mitad('residual')));
    expect(lee(d, II)).toBe('4 · Major');
    await elige(d, IR, '3');
    expect(valores(ARCHIVE_LOST)).toEqual([2, 4, 2, 3]);
    expect(salidas(d, 'residual')).toEqual(['6 · Medium']);
    expect(error(d)).toBe('');
  });

  it('with both pairs broken, the repairs are saved together as one change', async () => {
    const d = await abrir('Lost key cards', RISK_CATALOG.map((o) => (o.id === LOST_KEYS ? (({ residualImpact, ...r }) => r as CatalogObject)(o) : o)));
    await elige(d, LI, '5');
    expect(salidas(d, 'inherent')).toEqual([E.juntos]);
    expect(objeto(LOST_KEYS).revision).toBe(1);
    await elige(d, IR, '1');
    expect(valores(LOST_KEYS)).toEqual([5, 2, 2, 1]);
    expect(objeto(LOST_KEYS).revision).toBe(2);
  });

  it('a scale that does not exist: the id, the numbers as text, and the select to re-point', async () => {
    const d = await abrir('Guest data leak');
    expect(lee(d, ESCALA)).toBe(T.catalogo.noEnCatalogo(SCALE_MISSING));
    expect(salidas(d, 'inherent')).toEqual(['3, 3', E.sinUbicar]);
    expect(detalle(d).querySelector(`select[aria-label="${LI}"]`)).toBeNull();
    await elige(d, ESCALA, SCALE_5X5);
    expect(objeto(DATA_LEAK)).toMatchObject({ scaleRef: SCALE_5X5, inherentLikelihood: 3, inherentImpact: 3 });
    expect(salidas(d, 'inherent')).toEqual(['9 · Medium']);
  });

  it('without a scale, the first assessment creates one in the UI language; one undo removes both', async () => {
    setLocale('es');
    const d = await abrir('No-show without deposit', SIN_ESCALA);
    const S = ES.catalogo.panel.evaluacion;
    expect(detalle(d).textContent).toContain(S.seCrea);
    await elige(d, S.ejes.inherentLikelihood, '2');
    await elige(d, S.ejes.inherentImpact, '3');
    const escala = doc.catalog!.find((o) => o.type === 'risk-scale')!;
    expect(escala.likelihoodLevels).toEqual(['Rara', 'Improbable', 'Posible', 'Probable', 'Casi segura']);
    expect(objeto(NO_SHOW)).toMatchObject({ scaleRef: escala.id, inherentLikelihood: 2, inherentImpact: 3 });
    expect(lee(d, S.ejes.inherentImpact)).toBe('3 · Moderado');
    await pulsar(boton(d, ES.catalogo.deshacer));
    expect(doc.catalog!.some((o) => o.type === 'risk-scale')).toBe(false);
    expect(objeto(NO_SHOW).scaleRef).toBeUndefined();
  });

  it('several scales: a new risk asks for the scale first', async () => {
    const d = await abrir('Overbooking', [...RISK_CATALOG, SCALE_3X3]);
    expect(lee(d, ESCALA)).toBe('5 × 5');
    expect(lista(d, LI).disabled).toBe(false);
    await crear(d, 'risk', 'Night shift theft');
    const nuevo = (): CatalogObject => doc.catalog!.find((o) => o.name === 'Night shift theft')!;
    for (const n of [LI, II, LR, IR]) {
      expect(lista(d, n).disabled).toBe(true);
      expect(lee(d, n)).toBe(E.elegirEscala);
    }
    await elige(d, ESCALA, SCALE_3X3.id);
    await elige(d, LI, '3');
    await elige(d, II, '3');
    expect(nuevo()).toMatchObject({ scaleRef: SCALE_3X3.id, inherentLikelihood: 3, inherentImpact: 3 });
    expect(salidas(d, 'inherent')).toEqual(['9 · Bad']);
  });

  it('a scale the values do not fit is refused and the select goes back', async () => {
    const d = await abrir('Overbooking', [...RISK_CATALOG, SCALE_3X3]);
    await elige(d, ESCALA, SCALE_3X3.id);
    expect(error(d)).toBe(T.catalogo.error(E.rechazo.fueraDeEscala(LI, 4, 3, '3 × 3')));
    expect(lee(d, ESCALA)).toBe('5 × 5');
    expect(objeto(OVERBOOKING).revision).toBe(1);
  });

  it('a scale renamed or deleted: the risk follows it', async () => {
    const d = await abrir('5 × 5');
    await teclear(control(d, P.escala.nivelImpacto(3)), 'Middling');
    await tecla(control(d, P.escala.nivelImpacto(3)), 'Enter');
    await elegir(d, 'Overbooking');
    expect(lee(d, II)).toBe('3 · Middling');
    await elegir(d, '5 × 5');
    await pulsar(control(d, P.borrarDe('5 × 5')));
    await pulsar(boton(d, P.quitarYBorrar));
    await elegir(d, 'Overbooking');
    expect(detalle(d).textContent).toContain(E.seCrea);
    expect([lee(d, LI), lee(d, IR)]).toEqual([E.sinEvaluar, E.sinEvaluar]);
  });

  it('the date is written when left, and undated again when emptied; unknown members stay', async () => {
    const d = await abrir('Card fraud at the desk', RISK_CATALOG.map((o) => (o.id === CARD_FRAUD ? { ...o, inherent: { note: 'by hand' } } : o)));
    const fecha = (): HTMLInputElement => control(d, E.fecha);
    await teclear(fecha(), '2026-12-01');
    expect(objeto(CARD_FRAUD).assessedOn).toBeUndefined();
    await tecla(fecha(), 'Enter');
    expect(objeto(CARD_FRAUD)).toMatchObject({ assessedOn: '2026-12-01', inherent: { note: 'by hand' }, revision: 2 });
    await teclear(fecha(), '');
    await act(async () => { fecha().blur(); });
    expect(Object.keys(objeto(CARD_FRAUD))).not.toContain('assessedOn');
  });

  it('a read-only risk shows its assessment as text', async () => {
    const d = await abrir('Overbooking', RISK_CATALOG.map((o) => (o.id === OVERBOOKING ? { ...o, assessedOn: 'soon' } : o)));
    expect(detalle(d).querySelector('select, input')).toBeNull();
    expect(salidas(d, 'inherent')).toEqual(['4, 3', '12 · High']);
    expect(detalle(d).textContent).toContain('soon');
  });
});
