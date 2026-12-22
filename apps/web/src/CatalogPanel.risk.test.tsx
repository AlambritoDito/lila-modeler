// @vitest-environment jsdom
/** Risks in the catalog panel (#774, RM-03 § 4.5, § 6.4, § 8.2), on the Risk Hotel. */
import { catalogObjectText, processesOf } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boton, control, crear, deshacer, desmontar, detalle, doc, elegir, grupo, montar, objeto, pulsar, tecla, teclear,
} from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import {
  ARCHIVE_LOST, CARD_FRAUD, CONTROL_MISSING, DATA_LEAK, KEY_CARD_AUDIT, LOST_KEYS, NO_SHOW, OVERBOOKING,
  RECONCILIATION, RISK_CATALOG, riskHotelRepository, SCALE_5X5, TOKENISATION,
} from './RiskHotel.fixture';
import { AUDITOR, SHIFT_SUPERVISOR } from './RaciView.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
const DUENO = P.campos.ownerRef;
const CONTROLES = P.campos.controlRefs;
const EVALUACION = ['scaleRef', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn'];

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const abrir = async (catalogo = RISK_CATALOG): Promise<HTMLElement> => montar(await riskHotelRepository(catalogo));
const filas = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll<HTMLInputElement>(`[aria-label^="${CONTROLES} "][role="combobox"]`)].map((i) => i.value);
const evaluacion = (id: string): string => JSON.stringify(EVALUACION.map((campo) => objeto(id)[campo] ?? null));
const escribirYEnter = async (input: HTMLInputElement, texto: string): Promise<void> => {
  await teclear(input, texto);
  await tecla(input, 'Enter');
};

describe('risks in the catalog panel (#774)', () => {
  it('lists the six risks by name with their owner, and offers Risk in «New object»', async () => {
    const d = await abrir();
    expect(grupo(d, P.tipos.risk)).toEqual([
      ['Archived records lost', 'Auditor'],
      ['Card fraud at the desk', 'Billing clerk'],
      ['Guest data leak', 'Auditor'],
      ['Lost key cards', ''],
      ['No-show without deposit', 'Receptionist'],
      ['Overbooking', 'Shift supervisor'],
    ]);
    await crear(d, 'risk', 'Night shift theft');
    const nuevo = doc.catalog!.find((o) => o.name === 'Night shift theft')!;
    expect(nuevo.id).toMatch(/^risk-[0-9a-z]{12}$/);
    expect(nuevo).toEqual({ type: 'risk', id: nuevo.id, name: 'Night shift theft', revision: 1 });
    // Nothing is shown as a newer build's, and no assessment is offered.
    expect(detalle(d).textContent).not.toContain(P.soloLectura('risk'));
    expect(control(d, DUENO).value).toBe('');
    expect(filas(d)).toEqual([]);
  });

  it('shows owner, controls and the line of § 6.4; an owner set and emptied', async () => {
    const d = await abrir();
    await elegir(d, 'Overbooking');
    expect(control(d, DUENO).value).toBe('Shift supervisor');
    expect(filas(d)).toEqual(['Daily booking reconciliation']);
    expect(detalle(d).textContent).toContain(P.controlesNota);
    await escribirYEnter(control(d, DUENO), '');
    expect(Object.keys(objeto(OVERBOOKING))).not.toContain('ownerRef');
    await deshacer(d);
    expect(objeto(OVERBOOKING).ownerRef).toBe(SHIFT_SUPERVISOR);
  });

  it('a control stored twice is shown once and kept by a rename', async () => {
    const d = await abrir();
    await elegir(d, 'Card fraud at the desk');
    expect(filas(d)).toEqual(['Card tokenisation']);
    await escribirYEnter(control(d, P.nombre), 'Card fraud');
    expect(objeto(CARD_FRAUD)).toMatchObject({ name: 'Card fraud', controlRefs: [TOKENISATION, TOKENISATION], revision: 2 });
  });

  it('an unresolved control is marked and kept until removed', async () => {
    const d = await abrir();
    await elegir(d, 'Guest data leak');
    expect(filas(d)).toEqual(['Card tokenisation', T.catalogo.noEnCatalogo(CONTROL_MISSING)]);
    const antes = evaluacion(DATA_LEAK);
    await escribirYEnter(control(d, DUENO), 'Recept');
    expect(objeto(DATA_LEAK).controlRefs).toEqual([TOKENISATION, CONTROL_MISSING]);
    await pulsar(control(d, P.listaQuitar(CONTROLES, 2)));
    expect(objeto(DATA_LEAK).controlRefs).toEqual([TOKENISATION]);
    // The scale that does not exist and the values on it are not touched.
    expect(evaluacion(DATA_LEAK)).toBe(antes);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('adds a control, leaving the assessment as it is, and undoes it', async () => {
    const d = await abrir();
    const antes = catalogObjectText(objeto(OVERBOOKING));
    const valores = evaluacion(OVERBOOKING);
    await elegir(d, 'Overbooking');
    await pulsar(control(d, P.listaAnadirA(CONTROLES)));
    expect(document.activeElement).toBe(control(d, `${CONTROLES} 2`));
    await escribirYEnter(control(d, `${CONTROLES} 2`), 'Key card');
    expect(objeto(OVERBOOKING)).toMatchObject({ controlRefs: [RECONCILIATION, KEY_CARD_AUDIT], revision: 2 });
    expect(evaluacion(OVERBOOKING)).toBe(valores);
    await deshacer(d);
    expect(catalogObjectText(objeto(OVERBOOKING))).toBe(antes);
  });

  it('a control already listed is not offered again: nothing is written', async () => {
    const d = await abrir();
    const antes = catalogObjectText(objeto(OVERBOOKING));
    await elegir(d, 'Overbooking');
    await pulsar(control(d, P.listaAnadirA(CONTROLES)));
    const fila = control(d, `${CONTROLES} 2`);
    await teclear(fila, 'Daily booking reconciliation');
    expect([...detalle(d).querySelectorAll('[role="option"]')]).toEqual([]);
    await tecla(fila, 'Enter');
    expect(catalogObjectText(objeto(OVERBOOKING))).toBe(antes);
  });

  it('chooses an owner by typing, on a risk whose value is outside its scale', async () => {
    const d = await abrir();
    const valores = evaluacion(LOST_KEYS);
    await elegir(d, 'Lost key cards');
    await escribirYEnter(control(d, DUENO), 'Aud');
    expect(objeto(LOST_KEYS).ownerRef).toBe(AUDITOR);
    expect(evaluacion(LOST_KEYS)).toBe(valores);
  });

  it('a risk whose id is `constructor` is edited and deleted with its references', async () => {
    const d = await abrir();
    const valores = evaluacion(ARCHIVE_LOST);
    await elegir(d, 'Archived records lost');
    await escribirYEnter(control(d, DUENO), 'Recept');
    expect(objeto(ARCHIVE_LOST).ownerRef).not.toBe(AUDITOR);
    expect(evaluacion(ARCHIVE_LOST)).toBe(valores);
    await pulsar(control(d, P.borrarDe('Archived records lost')));
    await pulsar(boton(d, P.quitarYBorrar));
    expect(doc.catalog!.some((o) => o.id === ARCHIVE_LOST)).toBe(false);
    expect(processesOf(doc).find((p) => p.slug === 'archive')!.model.xml).not.toContain('riskRef');
  });

  it('a form writes only the field changed: unknown fields and unresolved ids stay', async () => {
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === DATA_LEAK ? { ...o, inherent: { note: 'by hand' } } : o)));
    await elegir(d, 'Guest data leak');
    await escribirYEnter(control(d, DUENO), 'Recept');
    await pulsar(control(d, P.listaAnadirA(CONTROLES)));
    await escribirYEnter(control(d, `${CONTROLES} 3`), 'Key card');
    expect(objeto(DATA_LEAK)).toMatchObject({ inherent: { note: 'by hand' }, scaleRef: expect.any(String), controlRefs: [TOKENISATION, CONTROL_MISSING, KEY_CARD_AUDIT] });
  });

  it('a risk with an unreadable field is shown as text, with the reason', async () => {
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === NO_SHOW ? { ...o, inherentLikelihood: 0, inherentImpact: 1 } : o.id === CARD_FRAUD ? { ...o, assessedOn: 'soon' } : o)));
    await elegir(d, 'No-show without deposit');
    const texto = detalle(d).textContent!;
    expect(texto).toContain(P.soloLecturaCampo('risk', NO_SHOW));
    expect(texto).not.toContain(P.soloLectura('risk'));
    expect(texto).toContain('Receptionist');
    expect(texto).toContain('Deposit check at booking');
    expect(texto).toContain(P.controlesNota);
    expect(detalle(d).querySelector('input, textarea, select, .acciones')).toBeNull();
    await elegir(d, 'Card fraud at the desk');
    expect([...detalle(d).querySelectorAll('output')].map((o) => o.textContent)).toContain('Card tokenisation');
  });

  it('a risk holding a level the scale loses is opened as an editable risk', async () => {
    const d = await abrir();
    await elegir(d, '5 × 5');
    await pulsar(boton(d, P.escala.quitarProbabilidad('Almost certain')));
    await pulsar(boton(d, P.escala.confirmarQuitar));
    await pulsar(boton(detalle(d), 'Lost key cards'));
    expect(detalle(d).textContent).not.toContain(P.soloLectura('risk'));
    expect(control(d, DUENO)).toBeDefined();
    expect(objeto(SCALE_5X5).revision).toBe(1);
  });

  it('in Spanish: the heading, the type and the line under the controls', async () => {
    setLocale('es');
    const d = await abrir();
    const E = ES.catalogo.panel;
    expect(grupo(d, E.tipos.risk)).toHaveLength(6);
    expect([...control<HTMLSelectElement>(d, E.nuevoTipo).options].map((o) => o.textContent)).toContain(E.tipo.risk);
    await elegir(d, 'Overbooking');
    expect(detalle(d).textContent).toContain(E.controlesNota);
    expect(control(d, `${E.campos.controlRefs} 1`).value).toBe('Daily booking reconciliation');
  });
});
