// @vitest-environment jsdom
/** Controls in the catalog panel (#773, RM-03 § 4.6, § 8), on the Risk Hotel. */
import { catalogObjectText } from '@lila-modeler/engine/project';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boton, campoDe, control, crear, deshacer, desmontar, detalle, doc, elegir, grupo, montar, objeto, pulsar, seleccionar, tecla, teclear,
} from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import {
  DOCUMENT_MISSING, KEY_CARD_AUDIT, NIGHT_AUDIT, RECONCILIATION, RISK_CATALOG, riskHotelRepository, TOKENISATION,
} from './RiskHotel.fixture';
import { en as T } from './strings.en';

const P = T.catalogo.panel;

beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const abrir = async (catalogo = RISK_CATALOG): Promise<HTMLElement> => montar(await riskHotelRepository(catalogo));

describe('controls in the catalog panel (#773)', () => {
  it('lists the controls with kind and frequency, and shows the fields of one', async () => {
    const d = await abrir();
    expect(grupo(d, P.tipos.control)).toEqual([
      ['Card tokenisation', 'Preventive · Continuous'],
      ['Daily booking reconciliation', 'Detective · Daily'],
      ['Deposit check at booking', 'Preventive · Per event'],
      ['Key card audit', 'Corrective · Weekly'],
    ]);
    await elegir(d, 'Daily booking reconciliation');
    expect(control(d, P.campos.ownerRef).value).toBe('Auditor');
    expect(campoDe(d, P.campos.kind).value).toBe('detective');
    expect(campoDe(d, P.campos.method).value).toBe('manual');
    expect(campoDe(d, P.campos.frequency).value).toBe('daily');
    expect(campoDe<HTMLInputElement>(d, P.campos.key).checked).toBe(true);
    expect(control(d, `${P.campos.evidenceRefs} 1`).value).toBe('Night audit report');
  });

  it('an unresolved evidence id stays through a rename until removed', async () => {
    const d = await abrir();
    await elegir(d, 'Card tokenisation');
    expect(control(d, `${P.campos.evidenceRefs} 1`).value).toBe(T.catalogo.noEnCatalogo(DOCUMENT_MISSING));
    const nombre = control(d, P.nombre);
    await teclear(nombre, 'Tokenised cards');
    await tecla(nombre, 'Enter');
    expect(objeto(TOKENISATION)).toMatchObject({ name: 'Tokenised cards', evidenceRefs: [DOCUMENT_MISSING], revision: 2 });
    await pulsar(control(d, P.listaQuitar(P.campos.evidenceRefs, 1)));
    expect(Object.keys(objeto(TOKENISATION))).not.toContain('evidenceRefs');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('adds evidence, unchecks Key and empties the frequency, each undone by «Undo last catalog change»', async () => {
    const d = await abrir();
    const antes = catalogObjectText(objeto(RECONCILIATION));
    await elegir(d, 'Daily booking reconciliation');
    await pulsar(campoDe<HTMLInputElement>(d, P.campos.key));
    expect(Object.keys(objeto(RECONCILIATION))).not.toContain('key');
    await deshacer(d);
    expect(catalogObjectText(objeto(RECONCILIATION))).toBe(antes);
    await seleccionar(campoDe(d, P.campos.frequency), '');
    expect(Object.keys(objeto(RECONCILIATION))).not.toContain('frequency');
    await deshacer(d);
    expect(catalogObjectText(objeto(RECONCILIATION))).toBe(antes);

    await elegir(d, 'Key card audit');
    await pulsar(control(d, P.listaAnadirA(P.campos.evidenceRefs)));
    const fila = control(d, `${P.campos.evidenceRefs} 1`);
    await teclear(fila, 'Night');
    await tecla(fila, 'Enter');
    expect(objeto(KEY_CARD_AUDIT).evidenceRefs).toEqual([NIGHT_AUDIT]);
    expect(Object.keys(objeto(KEY_CARD_AUDIT))).not.toContain('ownerRef');
    await deshacer(d);
    expect(Object.keys(objeto(KEY_CARD_AUDIT))).not.toContain('evidenceRefs');
  });

  it('creates a control and sets its kind', async () => {
    const d = await abrir();
    await crear(d, 'control', 'Night key count');
    await seleccionar(campoDe(d, P.campos.kind), 'detective');
    const nuevo = doc.catalog!.find((o) => o.name === 'Night key count')!;
    expect(nuevo.id).toMatch(/^control-[0-9a-z]{12}$/);
    expect(nuevo).toMatchObject({ kind: 'detective', revision: 2 });
  });

  it('a form writes only the field changed: unknown fields stay', async () => {
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === KEY_CARD_AUDIT ? { ...o, effectiveness: { score: 3 } } : o)));
    await elegir(d, 'Key card audit');
    await seleccionar(campoDe(d, P.campos.method), 'automated');
    const { method, revision, ...resto } = objeto(KEY_CARD_AUDIT);
    expect([method, revision]).toEqual(['automated', 2]);
    const { method: _m, revision: _r, ...original } = RISK_CATALOG.find((o) => o.id === KEY_CARD_AUDIT)!;
    expect(resto).toEqual({ ...original, effectiveness: { score: 3 } });
  });

  it('refuses to delete an evidence document, then removes the reference', async () => {
    const d = await abrir();
    await elegir(d, 'Night audit report');
    await pulsar(control(d, P.borrarDe('Night audit report')));
    expect(detalle(d).querySelector('.catalogo-en-uso')!.textContent).toContain(`Daily booking reconciliation · ${P.campos.evidenceRefs}`);
    await pulsar(boton(d, P.quitarYBorrar));
    expect(Object.keys(objeto(RECONCILIATION))).not.toContain('evidenceRefs');
  });

  it('shows a control with an unreadable field as text, with the reason', async () => {
    const d = await abrir(RISK_CATALOG.map((o) => (o.id === KEY_CARD_AUDIT ? { ...o, kind: 'compensating' } : o)));
    await elegir(d, 'Key card audit');
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('control', KEY_CARD_AUDIT));
    expect(detalle(d).textContent).toContain('compensating');
    expect(detalle(d).querySelector('input, textarea, select, .acciones')).toBeNull();
  });

  it('a control whose id is `constructor` is listed, edited and deleted', async () => {
    const d = await abrir([...RISK_CATALOG.filter((o) => o.type !== 'risk'), { type: 'control', id: 'constructor', name: 'Odd id', revision: 1 }]);
    await elegir(d, 'Odd id');
    await seleccionar(campoDe(d, P.campos.kind), 'preventive');
    expect(objeto('constructor')).toMatchObject({ kind: 'preventive' });
    await pulsar(control(d, P.borrarDe('Odd id')));
    expect(doc.catalog!.some((o) => o.id === 'constructor')).toBe(false);
  });
});
