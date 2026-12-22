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
  SCALE, SCALE_5X5, SCALE_MISSING,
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

  it('a change of one pair waits for the broken one and both are written together', async () => {
    const d = await abrir('Lost key cards');
    await elige(d, LR, '3');
    expect(salidas(d, 'residual')).toEqual([E.juntos.inherent]);
    expect(lee(d, LR)).toBe('3 · Possible');
    expect(objeto(LOST_KEYS).revision).toBe(1);
    await elige(d, LI, '4');
    expect(valores(LOST_KEYS)).toEqual([4, 2, 3, 2]);
    expect(objeto(LOST_KEYS).revision).toBe(2);
  });

  it('half a pair shows what is stored, and is completed', async () => {
    const d = await abrir('Archived records lost');
    expect([lee(d, LR), lee(d, IR)]).toEqual(['2 · Unlikely', E.sinEvaluar]);
    expect(salidas(d, 'residual')).toEqual([E.incompleta]);
    await elige(d, IR, '3');
    expect(valores(ARCHIVE_LOST)).toEqual([2, 4, 2, 3]);
    expect(salidas(d, 'residual')).toEqual(['6 · Medium']);
    expect(error(d)).toBe('');
  });

  it('with both pairs broken, the repairs are saved together as one change', async () => {
    const d = await abrir('Lost key cards', RISK_CATALOG.map((o) => (o.id === LOST_KEYS ? (({ residualImpact, ...r }) => r as CatalogObject)(o) : o)));
    await elige(d, LI, '5');
    expect(salidas(d, 'inherent')).toEqual([E.juntos.residual]);
    expect(objeto(LOST_KEYS).revision).toBe(1);
    await elige(d, IR, '1');
    expect(valores(LOST_KEYS)).toEqual([5, 2, 2, 1]);
    expect(objeto(LOST_KEYS).revision).toBe(2);
  });

  it.each([
    ['a missing scale', { scaleRef: SCALE_MISSING }, []],
    ['no scaleRef and two scales', {}, [SCALE_3X3]],
  ])('half a pair with %s: the scale is held, then written with the pair', async (_, referencia, mas) => {
    const roto = { type: 'risk', id: 'risk-half', name: 'Half', revision: 1, inherentLikelihood: 3, inherentImpact: 3, residualLikelihood: 2, ...referencia };
    const d = await abrir('Half', [...RISK_CATALOG, ...mas, roto as CatalogObject]);
    await elige(d, ESCALA, SCALE_5X5);
    expect(lee(d, ESCALA)).toBe('5 × 5');
    expect(salidas(d, 'residual')).toEqual([E.pendiente]);
    expect(lista(d, IR).disabled).toBe(false);
    expect(objeto('risk-half')).toEqual(roto);
    await elige(d, IR, '2');
    expect(objeto('risk-half')).toMatchObject({ scaleRef: SCALE_5X5, residualImpact: 2, inherentLikelihood: 3, revision: 2 });
    await deshacer(d);
    expect(objeto('risk-half')).toEqual(roto);
  });

  it('no scaleRef and values outside the only scale are said so and repaired', async () => {
    const roto = { type: 'risk', id: 'risk-out', name: 'Out', revision: 1, inherentLikelihood: 6, inherentImpact: 6, residualLikelihood: 2 };
    const d = await abrir('Out', [...RISK_CATALOG, roto as CatalogObject]);
    expect(salidas(d, 'inherent')).toEqual([E.fuera]);
    await elige(d, IR, '2');
    await elige(d, LI, '5');
    expect(objeto('risk-out')).toEqual(roto);
    await elige(d, II, '4');
    expect(objeto('risk-out')).toMatchObject({ scaleRef: SCALE_5X5, inherentLikelihood: 5, inherentImpact: 4, residualLikelihood: 2, residualImpact: 2 });
  });

  it('no scaleRef: a pair is cleared, and a date written, with the only scale', async () => {
    const suelto = { type: 'risk', id: 'risk-loose', name: 'Loose', revision: 1, inherentLikelihood: 2, inherentImpact: 2, residualLikelihood: 1, residualImpact: 1 };
    const d = await abrir('Loose', [...RISK_CATALOG, suelto as CatalogObject]);
    await elige(d, LR, '');
    expect(objeto('risk-loose')).toEqual({ type: 'risk', id: 'risk-loose', name: 'Loose', revision: 2, scaleRef: SCALE_5X5, inherentLikelihood: 2, inherentImpact: 2 });
    await deshacer(d);
    await teclear(control(d, E.fecha), '2026-12-01');
    await tecla(control(d, E.fecha), 'Enter');
    // #1044: a date writes only the date, and the engine takes none over levels without a scale.
    expect(objeto('risk-loose')).toEqual(suelto);
    expect(error(d)).toBe(T.catalogo.error(E.rechazo.reparar));
    // The repair it asks for: choosing the scale, offered even when there is only one.
    await elige(d, ESCALA, SCALE_5X5);
    await teclear(control(d, E.fecha), '2026-12-01');
    await tecla(control(d, E.fecha), 'Enter');
    expect(objeto('risk-loose')).toEqual({ ...suelto, revision: 3, scaleRef: SCALE_5X5, assessedOn: '2026-12-01' });
  });

  it('a date the engine will not take is refused in words', async () => {
    const d = await abrir('Lost key cards');
    const escribir = async (texto: string): Promise<void> => {
      await teclear(control(d, E.fecha), texto);
      await tecla(control(d, E.fecha), 'Enter');
    };
    await escribir('2026-12-01');
    expect(error(d)).toBe(T.catalogo.error(E.rechazo.reparar));
    // #1044: kept in the field, not saved.
    expect(control(d, E.fecha).value).toBe('2026-12-01');
    expect(objeto(LOST_KEYS).revision).toBe(1);
  });

  it('a date in the field is written by Close', async () => {
    const d = await abrir('Card fraud at the desk');
    await teclear(control(d, E.fecha), '2026-12-01');
    await pulsar(boton(d, P.cerrar));
    expect(objeto(CARD_FRAUD).assessedOn).toBe('2026-12-01');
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

  it('a scale the values do not fit is held until they do, as one change', async () => {
    const d = await abrir('Overbooking', [...RISK_CATALOG, SCALE_3X3]);
    await elige(d, ESCALA, SCALE_3X3.id);
    expect(lee(d, ESCALA)).toBe('3 × 3');
    expect(lee(d, LI)).toBe(`4 · ${E.fuera}`);
    expect(salidas(d, 'inherent')).toEqual([E.pendiente]);
    expect(salidas(d, 'residual')).toEqual([E.juntos.inherent]);
    expect(objeto(OVERBOOKING).revision).toBe(1);
    await elige(d, LI, '3');
    expect(objeto(OVERBOOKING)).toMatchObject({ scaleRef: SCALE_3X3.id, inherentLikelihood: 3, inherentImpact: 3, residualLikelihood: 2, revision: 2 });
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

  it('random malformed assessments: nothing changes before a write, every write is whole, and each one can be repaired', async () => {
    let semilla = 813;
    const azar = (n: number): number => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
    const campos = ['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact'];
    const base = await riskHotelRepository();
    for (let caso = 0; caso < 120; caso += 1) {
      const escalas = [[], [SCALE], [SCALE, SCALE_3X3]][azar(3)]!;
      const referencia = [undefined, SCALE_MISSING, ...escalas.map((e) => e.id)][azar(2 + escalas.length)];
      const riesgo: Record<string, unknown> = { type: 'risk', id: 'risk-random', name: 'Random', revision: 1 };
      // A missing scale is repairable only when there is a scale to point at.
      if (referencia !== undefined && escalas.length > 0) riesgo['scaleRef'] = referencia;
      for (const campo of campos) if (azar(3) > 0) riesgo[campo] = 1 + azar(7);
      const d = await montar({ ...base, catalog: [...escalas, riesgo as CatalogObject] });
      await elegir(d, 'Random');
      const rastro = (): string => `case ${caso}: ${JSON.stringify(riesgo)} with ${escalas.length} scales`;
      const niveles = (): number => (objeto('risk-random').scaleRef === SCALE_3X3.id ? 3 : 5);
      const entero = (): void => {
        const r = objeto('risk-random');
        for (const [l, i] of [['inherentLikelihood', 'inherentImpact'], ['residualLikelihood', 'residualImpact']] as const) {
          expect(r[l] === undefined, rastro()).toBe(r[i] === undefined);
          if (r[l] === undefined) continue;
          expect(doc.catalog!.some((o) => o.type === 'risk-scale' && o.id === r.scaleRef), rastro()).toBe(true);
          expect(Math.max(r[l] as number, r[i] as number), rastro()).toBeLessThanOrEqual(niveles());
        }
      };
      const poner = async (nombre: string, valor: string): Promise<void> => {
        const antes = catalogObjectText(objeto('risk-random'));
        await seleccionar(lista(d, nombre), valor);
        expect(error(d), rastro()).toBe('');
        if (catalogObjectText(objeto('risk-random')) !== antes) entero();
      };
      const hay = (nombre: string): HTMLSelectElement | null => d.querySelector<HTMLSelectElement>(`select[aria-label="${nombre}"]`);
      for (let paso = 0; paso < 5; paso += 1) {
        const libres = [ESCALA, LI, II, LR, IR].filter((n) => hay(n) !== null && !hay(n)!.disabled);
        if (libres.length === 0) break;
        const nombre = libres[azar(libres.length)]!;
        const opciones = [...hay(nombre)!.options].filter((o) => !o.disabled);
        await poner(nombre, opciones[azar(opciones.length)]!.value);
      }
      // The repair: a scale, each pair cleared, each pair chosen.
      if (hay(ESCALA) !== null) await poner(ESCALA, SCALE_5X5);
      for (const par of [[LI, II], [LR, IR]]) for (const nombre of par) if (lista(d, nombre).value !== '') await poner(nombre, '');
      for (const nombre of [LI, II, LR, IR]) await poner(nombre, '2');
      entero();
      expect(campos.map((c) => objeto('risk-random')[c]), rastro()).toEqual([2, 2, 2, 2]);
      for (const desmonta of desmontar.splice(0)) desmonta();
    }
  }, 60_000);
});
