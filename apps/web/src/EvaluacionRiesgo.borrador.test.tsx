// @vitest-environment jsdom
/** #1044: the risk editor saves only what was chosen, and says what it drops. */
import { catalogObjectText, type CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boton, control, crear, deshacer, desmontar, detalle, doc, elegir, montar, objeto, pulsar, seleccionar, teclear, tecla,
} from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import { CARD_FRAUD, LOST_KEYS, NO_SHOW, OVERBOOKING, RISK_CATALOG, riskHotelRepository, SCALE_5X5 } from './RiskHotel.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
const E = P.evaluacion;
const ESCALA = P.campos.scaleRef;
const [LI, II] = [E.ejes.inherentLikelihood, E.ejes.inherentImpact];
const SCALE_3X3: CatalogObject = {
  type: 'risk-scale', id: 'risk-scale-h3x3x3x3x3x3', name: '3 x 3', revision: 1,
  likelihoodLevels: ['L1', 'L2', 'L3'], impactLevels: ['I1', 'I2', 'I3'], bands: [{ name: 'Low', from: 1 }],
};
const UNASSESSED: CatalogObject = { type: 'risk', id: 'constructor', name: 'Constructor', revision: 1 };
/** The fixture of the issue: a second scale, and «Card fraud at the desk» without its `scaleRef`. */
const CATALOG: readonly CatalogObject[] = [
  // The fixture's own `constructor` risk makes room for the unassessed one.
  ...RISK_CATALOG.filter((o) => o.id !== 'constructor').map((o) => (o.id === CARD_FRAUD ? (({ scaleRef, ...r }) => r as CatalogObject)(o) : o)), SCALE_3X3, UNASSESSED,
];

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const abrir = async (riesgo: string, catalogo = CATALOG): Promise<HTMLElement> => {
  const d = await montar(await riskHotelRepository(catalogo));
  await elegir(d, riesgo);
  return d;
};
const elige = (d: HTMLElement, nombre: string, valor: string): Promise<void> => seleccionar(control<HTMLSelectElement>(d, nombre), valor);
const texto = (id: string): string => catalogObjectText(objeto(id));
const aviso = (d: HTMLElement): string => d.querySelector('.catalogo-borrador')!.textContent!;
const abierto = (d: HTMLElement): boolean => d.querySelector('dialog')!.open;
const fecha = (d: HTMLElement, etiqueta: string = E.fecha): HTMLInputElement => control(d, etiqueta);
/** Chrome holds a date with no year as an empty value with `badInput`; jsdom does not. */
const aMedias = (input: HTMLInputElement): void => { Object.defineProperty(input, 'validity', { configurable: true, value: { badInput: true } }); };
const escape = (d: HTMLElement): Promise<void> => tecla(d.querySelector('dialog')!, 'Escape');
/** A real click on «Close»: pointer down (its default, moving the focus, is prevented), then click. */
const cierra = async (d: HTMLElement): Promise<void> => {
  const b = boton(d, P.cerrar);
  await act(async () => { if (b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) b.focus(); });
  await pulsar(b);
};

describe('held choices belong to their scale (#1044)', () => {
  it.each([['Overbooking', OVERBOOKING], ['constructor', 'constructor']])('%s: back to 5 x 5 writes nothing of 3 x 3', async (_, id) => {
    const riesgo = { ...RISK_CATALOG.find((o) => o.id === OVERBOOKING)!, id, name: 'Held' };
    const d = await abrir('Held', [...CATALOG.filter((o) => o.id !== id && o.id !== OVERBOOKING), riesgo]);
    const antes = texto(id);
    await elige(d, ESCALA, SCALE_3X3.id);
    await elige(d, II, '2');
    await elige(d, ESCALA, SCALE_5X5);
    expect(texto(id)).toBe(antes);
    expect([control<HTMLSelectElement>(d, LI).value, control<HTMLSelectElement>(d, II).value]).toEqual(['4', '3']);
    // And the choice is still there on the scale it was made on.
    await elige(d, ESCALA, SCALE_3X3.id);
    expect(control<HTMLSelectElement>(d, II).value).toBe('2');
    await elige(d, LI, '3');
    expect(objeto(id)).toMatchObject({ scaleRef: SCALE_3X3.id, inherentLikelihood: 3, inherentImpact: 2, revision: 2 });
  });

  it('a cleared pair held does not bring its stored levels back', async () => {
    const d = await abrir('Lost key cards');
    const antes = texto(LOST_KEYS);
    // Held: the inherent 6 does not fit 3 x 3.
    await elige(d, ESCALA, SCALE_3X3.id);
    await elige(d, E.ejes.residualImpact, '');
    await elige(d, E.ejes.residualLikelihood, '2');
    expect(control<HTMLSelectElement>(d, E.ejes.residualImpact).value).toBe('');
    expect(texto(LOST_KEYS)).toBe(antes);
  });

  it('the scale of held choices gone by undo: dropped, said, and the stored one is shown', async () => {
    const d = await abrir('Lost key cards');
    await crear(d, 'risk-scale', 'New one');
    const nueva = doc.catalog!.find((o) => o.name === 'New one')!;
    await elegir(d, 'Lost key cards');
    await elige(d, ESCALA, nueva.id);
    await deshacer(d);
    expect(doc.catalog!.some((o) => o.id === nueva.id)).toBe(false);
    expect(aviso(d)).toBe(T.tabla.descartada(ESCALA, 'Lost key cards'));
    expect(control<HTMLSelectElement>(d, ESCALA).value).toBe(SCALE_5X5);
  });

  it('choices held over values that an undo changes are dropped and said so', async () => {
    const d = await abrir('No-show without deposit');
    await elige(d, ESCALA, SCALE_5X5);
    await elige(d, LI, '4');
    await elige(d, II, '4');
    await elige(d, ESCALA, SCALE_3X3.id);
    await deshacer(d);
    expect(aviso(d)).toBe(T.tabla.descartada(ESCALA, 'No-show without deposit'));
    expect(objeto(NO_SHOW).inherentLikelihood).toBeUndefined();
  });
});

describe('a date writes only the date (#1044)', () => {
  it.each([
    ['two scales', CATALOG], ['one scale', CATALOG.filter((o) => o !== SCALE_3X3)], ['no scale', CATALOG.filter((o) => o.type !== 'risk-scale')],
  ])('values without a scaleRef, %s: refused and nothing written', async (_, catalogo) => {
    const d = await abrir('Card fraud at the desk', catalogo);
    const antes = JSON.stringify(doc.catalog);
    await teclear(fecha(d), '2026-12-01');
    await tecla(fecha(d), 'Enter');
    expect(JSON.stringify(doc.catalog)).toBe(antes);
    expect(d.querySelector('.catalogo-error')!.textContent).toBe(T.catalogo.error(E.rechazo.reparar));
  });

  it.each([['two scales', CATALOG], ['one scale', CATALOG.filter((o) => o !== SCALE_3X3)], ['no scale', [UNASSESSED]]])(
    'an unassessed risk, %s: only `assessedOn`, and no scale is made', async (_, catalogo) => {
      const d = await abrir('Constructor', catalogo);
      const escalas = doc.catalog!.filter((o) => o.type === 'risk-scale').length;
      await teclear(fecha(d), '2026-12-01');
      await tecla(fecha(d), 'Enter');
      expect(objeto('constructor')).toEqual({ ...UNASSESSED, revision: 2, assessedOn: '2026-12-01' });
      expect(doc.catalog!.filter((o) => o.type === 'risk-scale')).toHaveLength(escalas);
    });
});

describe('a dropped draft is announced (#1044)', () => {
  it.each(['en', 'es'] as const)('Close with a half-typed date is held and said, then closes (%s)', async (idioma) => {
    setLocale(idioma);
    const S = idioma === 'en' ? T : ES;
    const d = await abrir('Constructor');
    const campo = fecha(d, S.catalogo.panel.evaluacion.fecha);
    campo.focus();
    aMedias(campo);
    const cerrar = boton(d, S.catalogo.panel.cerrar);
    await pulsar(cerrar);
    expect(abierto(d)).toBe(true);
    expect(aviso(d)).toBe(S.catalogo.panel.sinGuardar(S.catalogo.panel.evaluacion.fecha, 'Constructor'));
    expect(document.activeElement).toBe(campo);
    await pulsar(cerrar);
    expect(abierto(d)).toBe(false);
    expect(objeto('constructor').revision).toBe(1);
  });

  it('Esc with a half-typed date, then another object', async () => {
    const d = await abrir('Constructor');
    aMedias(fecha(d));
    await escape(d);
    expect(abierto(d)).toBe(true);
    expect(aviso(d)).toBe(P.sinGuardar(E.fecha, 'Constructor'));
    await elegir(d, 'Overbooking');
    expect(aviso(d)).toBe(T.tabla.descartada(E.fecha, 'Constructor'));
    await elegir(d, 'No-show without deposit');
    expect(aviso(d)).toBe('');
  });

  it('a held level: said on switching to another risk; completed, the warning goes', async () => {
    const d = await abrir('No-show without deposit');
    await elige(d, ESCALA, SCALE_5X5);
    await elige(d, LI, '2');
    await escape(d);
    expect(aviso(d)).toBe(P.sinGuardar(E.pares.inherent, 'No-show without deposit'));
    await elige(d, II, '3');
    expect(aviso(d)).toBe('');
    await elige(d, E.ejes.residualLikelihood, '2');
    await elegir(d, 'Constructor');
    expect(aviso(d)).toBe(T.tabla.descartada(E.pares.residual, 'No-show without deposit'));
  });

  it.each([
    [P.escala.nuevoProbabilidad, P.escala.probabilidad],
    [P.escala.nuevoImpacto, P.escala.impacto],
    [P.escala.bandaNuevaNombre, P.escala.bandas],
    [P.escala.bandaNuevaDesde, P.escala.bandas],
  ])('«%s» typed and not added: Close, Esc and another object say it', async (campo, nombre) => {
    const d = await abrir('3 x 3');
    await teclear(control(d, campo), '7');
    await pulsar(boton(d, P.cerrar));
    expect(abierto(d)).toBe(true);
    expect(aviso(d)).toBe(P.sinGuardar(nombre, '3 x 3'));
    await elegir(d, 'Overbooking');
    expect(aviso(d)).toBe(T.tabla.descartada(nombre, '3 x 3'));
    await escape(d);
    expect(abierto(d)).toBe(false);
  });

  it('nothing typed: one Close closes and nothing is written', async () => {
    const d = await abrir('Overbooking');
    const antes = texto(OVERBOOKING);
    await pulsar(boton(d, P.cerrar));
    expect(abierto(d)).toBe(false);
    expect(texto(OVERBOOKING)).toBe(antes);
  });
});

describe('leaving commits first, and a refused commit is pending (#1044)', () => {
  it.each([
    ['Card fraud at the desk', '2026-12-01', E.rechazo.reparar],
    ['Constructor', '12026-12-01', E.rechazo.fecha],
  ])('Close with the focus on a refused date of «%s» holds, with the refusal shown', async (riesgo, dia, motivo) => {
    const d = await abrir(riesgo);
    const antes = JSON.stringify(doc.catalog);
    await teclear(fecha(d), dia);
    await cierra(d);
    expect(abierto(d)).toBe(true);
    expect(d.querySelector('.catalogo-error')!.textContent).toBe(T.catalogo.error(motivo));
    expect(aviso(d)).toBe(P.sinGuardar(E.fecha, riesgo));
    expect(document.activeElement).toBe(fecha(d));
    await cierra(d);
    expect(abierto(d)).toBe(false);
    expect(JSON.stringify(doc.catalog)).toBe(antes);
  });

  it.each([['Close', cierra], ['Esc', escape]])('Esc on a full date, then %s: discarded, nothing written', async (_, segundo) => {
    const d = await abrir('Constructor');
    await teclear(fecha(d), '2026-12-01');
    await escape(d);
    expect(abierto(d)).toBe(true);
    await segundo(d);
    expect(abierto(d)).toBe(false);
    expect(objeto('constructor')).toEqual(UNASSESSED);
  });

  it('a date edited after the warning is committed by Close, not discarded', async () => {
    const d = await abrir('Constructor');
    await teclear(fecha(d), '2026-12-01');
    await escape(d);
    await teclear(fecha(d), '2026-12-02');
    expect(aviso(d)).toBe('');
    await cierra(d);
    expect(abierto(d)).toBe(false);
    expect(objeto('constructor').assessedOn).toBe('2026-12-02');
  });

  it('a held key does not close again', async () => {
    const d = await abrir('Constructor');
    await teclear(fecha(d), '2026-12-01');
    await escape(d);
    await act(async () => { d.querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, cancelable: true })); });
    expect(abierto(d)).toBe(true);
  });

  it('a level held on another scale is named, and said when a write drops it', async () => {
    const d = await abrir('Overbooking');
    await elige(d, ESCALA, SCALE_3X3.id);
    await elige(d, II, '2');
    await elige(d, ESCALA, SCALE_5X5);
    const campo = `${E.pares.inherent} (3 x 3)`;
    await escape(d);
    expect(aviso(d)).toBe(P.sinGuardar(campo, 'Overbooking'));
    await elige(d, E.ejes.residualImpact, '1');
    expect(objeto(OVERBOOKING)).toMatchObject({ scaleRef: SCALE_5X5, inherentImpact: 3, residualImpact: 1 });
    expect(aviso(d)).toBe(T.tabla.descartada(campo, 'Overbooking'));
  });

  it.each(['keyup', 'focusout'])('the warning goes when the half date is emptied by hand (%s)', async (evento) => {
    const d = await abrir('Constructor');
    aMedias(fecha(d));
    await escape(d);
    expect(aviso(d)).not.toBe('');
    Object.defineProperty(fecha(d), 'validity', { configurable: true, value: { badInput: false } });
    await act(async () => { fecha(d).dispatchEvent(new FocusEvent(evento, { bubbles: true })); });
    expect(aviso(d)).toBe('');
  });

  it('«discarded» goes once the choice is made again and written', async () => {
    const d = await abrir('Lost key cards');
    await crear(d, 'risk-scale', 'New one');
    const nueva = doc.catalog!.find((o) => o.name === 'New one')!;
    await elegir(d, 'Lost key cards');
    await elige(d, ESCALA, nueva.id);
    await deshacer(d);
    expect(aviso(d)).not.toBe('');
    await elige(d, LI, '5');
    expect(objeto(LOST_KEYS).revision).toBe(2);
    expect(aviso(d)).toBe('');
  });
});

describe('a date that is not in the file never looks saved (#1044)', () => {
  const nota = (d: HTMLElement, etiqueta: string = E.fecha): string | null => {
    const id = fecha(d, etiqueta).getAttribute('aria-describedby');
    return id === null ? null : document.getElementById(id)!.textContent;
  };
  /** Pointer down on another field: the date loses the focus and is confirmed. */
  const sal = async (d: HTMLElement): Promise<void> => {
    await act(async () => { control(d, P.descripcion).focus(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it.each(['en', 'es'] as const)('refused, then the scale is chosen: still said; Enter writes it (%s)', async (idioma) => {
    setLocale(idioma);
    const F = (idioma === 'en' ? T : ES).catalogo.panel;
    const campo = F.evaluacion.fecha;
    const d = await abrir('Card fraud at the desk');
    await teclear(fecha(d, campo), '2026-12-01');
    expect(nota(d, campo)).toBeNull();
    await act(async () => { control(d, F.campos.scaleRef).focus(); });
    expect(nota(d, campo)).toBe(F.evaluacion.fechaRetenida.entera);
    await elige(d, F.campos.scaleRef, SCALE_5X5);
    expect(objeto(CARD_FRAUD)).toMatchObject({ scaleRef: SCALE_5X5, revision: 2 });
    expect(objeto(CARD_FRAUD).assessedOn).toBeUndefined();
    expect(d.querySelector('.catalogo-error')).toBeNull();
    expect(fecha(d, campo).value).toBe('2026-12-01');
    expect(nota(d, campo)).toBe(F.evaluacion.fechaRetenida.entera);
    await tecla(fecha(d, campo), 'Enter');
    expect(objeto(CARD_FRAUD)).toMatchObject({ assessedOn: '2026-12-01', revision: 3 });
    expect(nota(d, campo)).toBeNull();
  });

  it('refused over a stored date, then the risk is renamed: still said', async () => {
    const d = await abrir('Lost key cards');
    const guardada = objeto(LOST_KEYS).assessedOn;
    await teclear(fecha(d), '12026-12-01');
    await sal(d);
    await teclear(control(d, P.nombre), 'Renamed');
    await sal(d);
    expect(objeto(LOST_KEYS)).toMatchObject({ name: 'Renamed', assessedOn: guardada });
    expect(d.querySelector('.catalogo-error')).toBeNull();
    expect(nota(d)).toBe(E.fechaRetenida.entera);
    // Typed back to the stored one there is no draft.
    await teclear(fecha(d), String(guardada));
    expect(nota(d)).toBeNull();
    // Being cleared, it is not «Undated»: the file still has it.
    await teclear(fecha(d), '');
    expect(detalle(d).textContent).not.toContain(E.sinFecha);
  });

  it('half typed and left: said with what to do, until it is emptied', async () => {
    const d = await abrir('Constructor');
    fecha(d).focus();
    aMedias(fecha(d));
    await sal(d);
    expect(nota(d)).toBe(E.fechaRetenida.aMedias);
    Object.defineProperty(fecha(d), 'validity', { configurable: true, value: { badInput: false } });
    await act(async () => { fecha(d).dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace', bubbles: true })); });
    expect(nota(d)).toBeNull();
  });

  it('Esc on a full date, then the focus goes on to Close: not written, and Close discards it as said', async () => {
    const d = await abrir('Constructor');
    await teclear(fecha(d), '2026-12-01');
    await escape(d);
    expect(nota(d)).toBe(E.fechaRetenida.entera);
    await act(async () => { boton(d, P.cerrar).focus(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(objeto('constructor')).toEqual(UNASSESSED);
    expect(aviso(d)).toBe(P.sinGuardar(E.fecha, 'Constructor'));
    await pulsar(boton(d, P.cerrar));
    expect(abierto(d)).toBe(false);
    expect(objeto('constructor')).toEqual(UNASSESSED);
  });

  it('Esc on a full date, then Enter in the field: written', async () => {
    const d = await abrir('Constructor');
    await teclear(fecha(d), '2026-12-01');
    await escape(d);
    expect(nota(d)).toBe(E.fechaRetenida.entera);
    await tecla(fecha(d), 'Enter');
    expect(objeto('constructor').assessedOn).toBe('2026-12-01');
    expect([aviso(d), nota(d)]).toEqual(['', null]);
  });

  it('a double click on Close, or Enter held on it, is one press', async () => {
    const d = await abrir('Card fraud at the desk');
    await teclear(fecha(d), '2026-12-01');
    await cierra(d);
    const cerrar = boton(d, P.cerrar);
    await act(async () => { cerrar.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); });
    // The browser clicks a button on each Enter keydown that is not prevented.
    await act(async () => { if (cerrar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }))) cerrar.click(); });
    expect(abierto(d)).toBe(true);
    await cierra(d);
    expect(abierto(d)).toBe(false);
  });
});
