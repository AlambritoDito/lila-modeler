// @vitest-environment jsdom
/** Risk scales in the catalog panel (#773, RM-03 § 4.4, § 6.2, § 8.4), on the Risk Hotel. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boton, control, crear, deshacer, desmontar, detalle, doc, elegir, grupo, montar, objeto, pulsar, tecla, teclear,
} from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import {
  ARCHIVE_LOST, CARD_FRAUD, CONTROL_MISSING, LOST_KEYS, NO_SHOW, OVERBOOKING, RISK_CATALOG, riskHotelRepository, SCALE, SCALE_5X5, SCALE_MISSING,
} from './RiskHotel.fixture';
import { en as T } from './strings.en';

const P = T.catalogo.panel;
const E = P.escala;

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

async function abrir(catalogo = RISK_CATALOG): Promise<HTMLElement> {
  const d = await montar(await riskHotelRepository(catalogo));
  await elegir(d, '5 × 5');
  return d;
}
const rangos = (d: HTMLElement): string[] => [...d.querySelectorAll('.catalogo-rango')].map((o) => o.textContent!);
const riesgosSinTocar = (): void => {
  for (const riesgo of RISK_CATALOG.filter((o) => o.type === 'risk')) expect(objeto(riesgo.id), riesgo.id).toEqual(riesgo);
};

describe('risk scales in the catalog panel (#773)', () => {
  it('lists the scale by size and shows its levels as lists and its bands with their ranges', async () => {
    const d = await abrir();
    expect(grupo(d, P.tipos['risk-scale'])).toEqual([['5 × 5', '5 × 5']]);
    expect(d.querySelectorAll('ol.catalogo-niveles li')).toHaveLength(10);
    expect(control(d, E.nivelProbabilidad(1)).value).toBe('Rare');
    expect(rangos(d)).toEqual(['1–4', '5–11', '12–19', '20–25']);
  });

  it('renames a level as a plain update', async () => {
    const d = await abrir();
    const nivel = control(d, E.nivelProbabilidad(1));
    await teclear(nivel, 'Very rare');
    await tecla(nivel, 'Enter');
    expect(objeto(SCALE_5X5)).toEqual({ ...SCALE, revision: 2, likelihoodLevels: ['Very rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'] });
    riesgosSinTocar();
  });

  it('asks before removing a level, then names the one risk that refuses it and selects it', async () => {
    const d = await abrir();
    const quitar = (): HTMLButtonElement => boton(d, E.quitarProbabilidad('Almost certain'));
    await pulsar(quitar());
    expect(detalle(d).textContent).toContain(E.confirmar(5));
    await pulsar(boton(d, T.app.cancelar));
    expect(objeto(SCALE_5X5).revision).toBe(1);
    expect(document.activeElement).toBe(quitar());

    await pulsar(quitar());
    await pulsar(boton(d, E.confirmarQuitar));
    expect(objeto(SCALE_5X5)).toEqual(SCALE);
    const rechazo = detalle(d).querySelector<HTMLElement>('.catalogo-en-uso')!;
    expect([...rechazo.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Lost key cards']);
    expect(d.querySelector('.catalogo-error')).toBeNull();
    expect(document.activeElement).toBe(rechazo);
    await pulsar(boton(rechazo, 'Lost key cards'));
    expect(detalle(d).textContent).toContain(LOST_KEYS);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('adds and removes levels of a scale no risk uses, without asking, keeping 2 to 10', async () => {
    const d = await abrir([...RISK_CATALOG, { type: 'risk-scale', id: 'risk-scale-small', name: 'Small', revision: 1, likelihoodLevels: ['Low', 'High'], impactLevels: ['Low', 'High'] }]);
    await elegir(d, 'Small');
    expect(boton(d, E.quitarProbabilidad('High')).disabled).toBe(true);
    const nuevo = control(d, E.nuevoProbabilidad);
    await teclear(nuevo, 'Higher');
    await tecla(nuevo, 'Enter');
    expect(objeto('risk-scale-small').likelihoodLevels).toEqual(['Low', 'High', 'Higher']);
    expect(nuevo.value).toBe('');
    await pulsar(boton(d, E.quitarProbabilidad('Higher')));
    expect(objeto('risk-scale-small').likelihoodLevels).toEqual(['Low', 'High']);
    // The button disables itself at 2 levels: the focus moves to the field beside it.
    expect(document.activeElement).toBe(nuevo);
    await deshacer(d);
    expect(objeto('risk-scale-small').likelihoodLevels).toEqual(['Low', 'High', 'Higher']);
  });

  it('adds a band in its place by score, edits and removes it; a refusal keeps what was typed', async () => {
    const d = await abrir();
    const nombre = control(d, E.bandaNuevaNombre);
    const desde = control(d, E.bandaNuevaDesde);
    await teclear(nombre, 'Elevated');
    await teclear(desde, '99');
    await tecla(desde, 'Enter');
    expect(objeto(SCALE_5X5).revision).toBe(1);
    expect(d.querySelector('.catalogo-error')).not.toBeNull();
    expect([nombre.value, desde.value]).toEqual(['Elevated', '99']);
    await teclear(desde, '8');
    await tecla(desde, 'Enter');
    expect(rangos(d)).toEqual(['1–4', '5–7', '8–11', '12–19', '20–25']);
    expect([nombre.value, desde.value]).toEqual(['', '']);
    const inicio = control(d, E.bandaDesde(3));
    await teclear(inicio, '10');
    await tecla(inicio, 'Enter');
    expect(rangos(d).slice(1, 3)).toEqual(['5–9', '10–11']);
    await pulsar(control(d, E.bandaQuitar(3)));
    expect(objeto(SCALE_5X5).bands).toEqual(SCALE.bands);
    expect(document.activeElement).toBe(nombre);
    riesgosSinTocar();
  });

  it('a band edit keeps the members this build does not know (RM-03 § 2.5)', async () => {
    const bandas = (SCALE.bands as readonly object[]).map((b, i) => ({ ...b, color: `tone-${i}` }));
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === SCALE_5X5 ? { ...o, bands: bandas } : o)));
    const nombre = control(d, E.bandaNombre(2));
    await teclear(nombre, 'Moderate');
    await tecla(nombre, 'Enter');
    const desde = control(d, E.bandaDesde(3));
    await teclear(desde, '10');
    await tecla(desde, 'Enter');
    await pulsar(control(d, E.bandaQuitar(4)));
    expect(objeto(SCALE_5X5).bands).toEqual([bandas[0], { ...bandas[1], name: 'Moderate' }, { ...bandas[2], from: 10 }]);
  });

  it('creates a scale from «New object» as the default 5 × 5', async () => {
    const d = await abrir();
    await crear(d, 'risk-scale', 'Second');
    const nueva = doc.catalog!.find((o) => o.name === 'Second')!;
    const { likelihoodLevels, impactLevels, bands } = SCALE;
    expect(nueva).toMatchObject({ likelihoodLevels, impactLevels, bands, revision: 1 });
  });

  it('refuses to delete a scale in use; removing the references also removes the assessments', async () => {
    const d = await abrir();
    await pulsar(control(d, P.borrarDe('5 × 5')));
    const aviso = detalle(d).querySelector<HTMLElement>('.catalogo-en-uso')!;
    const usos = [...aviso.querySelectorAll('.catalogo-uso')].map((b) => b.textContent);
    expect(usos.sort()).toEqual(['Archived records lost', 'Card fraud at the desk', 'Lost key cards', 'No-show without deposit', 'Overbooking'].map((n) => `${n} · ${P.campos.scaleRef}`));
    expect(aviso.textContent).toContain(E.quitarBorraEvaluaciones);
    await pulsar(boton(aviso, P.quitarYBorrar));
    for (const id of [OVERBOOKING, CARD_FRAUD, NO_SHOW, LOST_KEYS, ARCHIVE_LOST]) {
      expect(Object.keys(objeto(id)).filter((k) => /scaleRef|Likelihood|Impact|assessedOn/.test(k)), id).toEqual([]);
    }
  });

  it('offers no «Adopt» for an unresolved scale: an adopted object would have no levels', async () => {
    const d = await abrir();
    expect(d.querySelector(`[aria-label="${P.adoptarFila(SCALE_MISSING, P.tipo['risk-scale'])}"]`)).toBeNull();
    expect(d.querySelector(`[aria-label="${P.adoptarFila(CONTROL_MISSING, P.tipo.control)}"]`)).not.toBeNull();
  });

  it('shows a scale with an unreadable field as text', async () => {
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === SCALE_5X5 ? { ...o, bands: 'none' } : o)));
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('risk-scale', SCALE_5X5));
    expect(detalle(d).textContent).toContain('1. Rare');
    expect(detalle(d).textContent).toContain(`${E.bandas}none`);
    expect(detalle(d).querySelector('input, textarea, select, .acciones')).toBeNull();
  });
});
