// @vitest-environment jsdom
/**
 * KPIs in the catalog panel (#967): the real panel over the engine's operations
 * (`CatalogPanel.risk.harness`) and the KPI Hotel of #958 with the measurement files of #959.
 */
import { decodeLila, updateCatalogObject, withProcesses, processesOf, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHECK_IN_COST_SIMULATED, CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, GUEST_SATISFACTION, kpiHotelRepository } from '../../../packages/engine/test/project/fixtures/kpi-hotel';
import { measuredHotel } from '../../../packages/engine/test/project/fixtures/measurements-hotel';
import { boton, control, campoDe, desmontar, detalle, deshacer, doc, elegir, grupo, montar, objeto, pulsar, recargar, seleccionar, tecla, teclear } from './CatalogPanel.risk.harness';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

const P = T.catalogo.panel;
let medido: ProjectDocument;
beforeAll(async () => { medido = decodeLila(await measuredHotel()); });
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

/** Types in a text field of the details and confirms it with Enter. */
async function escribir(d: HTMLElement, campo: string, texto: string): Promise<void> {
  const input = control(detalle(d), campo);
  await teclear(input, texto);
  await tecla(input, 'Enter');
}
const valorDe = (d: HTMLElement, campo: string): string => control<HTMLInputElement>(detalle(d), campo).value;
const campos = (d: HTMLElement): string[] => [...detalle(d).querySelectorAll('.campo > span')].map((s) => s.textContent!);
const nombres = (o: CatalogObject): string => o.name;

describe('KPIs in the catalog panel (#967)', () => {
  it('lists the four KPIs under «KPIs», editable, without the «newer version» note', async () => {
    const d = await montar(await kpiHotelRepository());
    expect(grupo(d, P.tipos.kpi).map(([n]) => n)).toEqual(['Check-in time', 'Check-in time, simulated', 'Cost per check-in, simulated', 'Guest satisfaction']);
    await elegir(d, 'Check-in time');
    expect(detalle(d).querySelector('.catalogo-nota')).toBeNull();
    expect(valorDe(d, P.campos.unit)).toBe('min');
    expect(valorDe(d, P.campos.target)).toBe('4');
    expect(valorDe(d, P.campos.tolerance)).toBe('1');
    expect(campoDe(d, P.campos.direction).value).toBe('lower');
    expect(campoDe(d, P.campos.frequency).value).toBe('monthly');
    expect(campoDe(d, P.campos.source).value).toBe('observed');
    // `metric` and `scenario` only when the source is `simulated`.
    expect(campos(d)).not.toContain(P.campos.metric);
    expect(campos(d)).not.toContain(P.campos.scenario);
    expect(d.querySelector(`[aria-label="${P.borrarDe('Check-in time')}"]`)).not.toBeNull();
  });

  it('creates, renames, sets and clears every field as the engine writes them', async () => {
    const d = await montar(await kpiHotelRepository());
    await seleccionar(control<HTMLSelectElement>(d, P.nuevoTipo), 'kpi');
    await teclear(control(d, P.nuevoNombre), 'Occupancy');
    await pulsar(boton(d, P.crear));
    const id = doc.catalog!.find((o) => o.name === 'Occupancy')!.id;
    const inicial = doc;
    expect(objeto(id)).toEqual({ type: 'kpi', id, name: 'Occupancy', revision: 1 });

    await escribir(d, P.nombre, 'Occupancy rate');
    await escribir(d, P.campos.unit, ' % ');
    await escribir(d, P.campos.target, '80.5');
    await escribir(d, P.campos.tolerance, '0');
    await seleccionar(campoDe(d, P.campos.direction), 'higher');
    await seleccionar(campoDe(d, P.campos.frequency), 'weekly');
    await seleccionar(campoDe(d, P.campos.source), 'simulated');
    await seleccionar(campoDe(d, P.campos.metric), 'process.waitTime.mean');
    const dueno = control(detalle(d), P.campos.ownerRef);
    await teclear(dueno, 'shift');
    await tecla(dueno, 'Enter');
    const rol = inicial.catalog!.find((o) => o.type === 'role' && /shift/i.test(o.name))!;

    let esperado = inicial;
    for (const c of [{ name: 'Occupancy rate' }, { unit: '%' }, { target: 80.5 }, { tolerance: 0 }, { direction: 'higher' }, { frequency: 'weekly' }, { source: 'simulated' }, { metric: 'process.waitTime.mean' }, { ownerRef: rol.id }]) {
      esperado = updateCatalogObject(esperado, { id, type: 'kpi', baseRevision: esperado.catalog!.find((o) => o.id === id)!.revision, ...c }).document;
    }
    expect(objeto(id)).toEqual(esperado.catalog!.find((o) => o.id === id));
    expect(grupo(d, P.tipos.kpi)).toContainEqual(['Occupancy rate', rol.name]);

    for (const campo of [P.campos.metric, P.campos.source, P.campos.frequency, P.campos.direction]) await seleccionar(campoDe(d, campo), '');
    for (const campo of [P.campos.unit, P.campos.target, P.campos.tolerance]) await escribir(d, campo, '');
    await teclear(control(detalle(d), P.campos.ownerRef), '');
    await tecla(control(detalle(d), P.campos.ownerRef), 'Enter');
    expect(Object.keys(objeto(id))).toEqual(['type', 'id', 'name', 'revision']);
  });

  it('refuses a bad unit, target or tolerance in words of the UI language, and writes nothing', async () => {
    setLocale('es');
    const d = await montar(await kpiHotelRepository());
    await elegir(d, 'Check-in time');
    for (const [campo, texto, mensaje] of [
      [ES.catalogo.panel.campos.unit, 'x'.repeat(33), ES.kpi.invalido.unit],
      [ES.catalogo.panel.campos.target, '4,5', ES.kpi.invalido.target],
      [ES.catalogo.panel.campos.tolerance, '-1', ES.kpi.invalido.tolerance],
    ] as const) {
      await escribir(d, campo, texto);
      expect(detalle(d).textContent).toContain(mensaje);
    }
    expect(objeto(CHECK_IN_TIME)).toMatchObject({ revision: 1, unit: 'min', target: 4, tolerance: 1 });
  });

  it('`source` changed to manual hides `metric` and `scenario` and keeps them', async () => {
    const d = await montar(await kpiHotelRepository());
    await elegir(d, 'Check-in time, simulated');
    expect(campoDe(d, P.campos.metric).value).toBe('process.cycleTime.mean');
    expect(campoDe(d, P.campos.scenario).value).toBe('as-is.scenario.json');
    await seleccionar(campoDe(d, P.campos.source), 'manual');
    expect(campos(d)).not.toContain(P.campos.metric);
    expect(campos(d)).not.toContain(P.campos.scenario);
    expect(objeto(CHECK_IN_TIME_SIMULATED)).toMatchObject({ source: 'manual', metric: 'process.cycleTime.mean', scenario: 'as-is.scenario.json' });
  });

  it('`scenario` offers those of the linked processes and keeps an unknown one', async () => {
    const hotel = await kpiHotelRepository();
    const conEscenarios = withProcesses(hotel, processesOf(hotel).map((p) => ({ ...p, scenarios: { [`${p.slug}.scenario.json`]: {} } })), { repository: true });
    const d = await montar(conEscenarios);
    await elegir(d, 'Check-in time, simulated');
    // Only check-in links it; the stored name no process has stays offered.
    expect([...campoDe(d, P.campos.scenario).options].map((o) => o.value)).toEqual(['', 'check-in.scenario.json', 'as-is.scenario.json']);
    await seleccionar(campoDe(d, P.campos.scenario), 'check-in.scenario.json');
    expect(objeto(CHECK_IN_TIME_SIMULATED)['scenario']).toBe('check-in.scenario.json');
  });

  it('a read-only KPI shows its stored values', async () => {
    const hotel = await kpiHotelRepository();
    const roto = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === CHECK_IN_TIME ? { ...o, direction: 'sideways', metric: 'process.costPerCase' } : o)) };
    const d = await montar(roto);
    await elegir(d, 'Check-in time');
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('kpi', CHECK_IN_TIME));
    const leido = Object.fromEntries([...detalle(d).querySelectorAll('.campo')].map((c) => [c.querySelector('span')?.textContent, c.querySelector('output')?.textContent]));
    expect(leido).toMatchObject({ [P.campos.unit]: 'min', [P.campos.target]: '4', [P.campos.tolerance]: '1', [P.campos.direction]: 'sideways', [P.campos.source]: 'Observed', [P.campos.metric]: 'Cost per case' });
    expect(detalle(d).querySelector('select')).toBeNull();
  });

  it('after a unit change says how many measurements are in another unit', async () => {
    const d = await montar(medido);
    await elegir(d, 'Check-in time');
    expect(detalle(d).textContent).not.toContain('another unit');
    await escribir(d, P.campos.unit, 's');
    expect(detalle(d).textContent).toContain(T.kpi.otraUnidad(3, 's'));
    expect(doc.measurements).toEqual(medido.measurements);
    act(() => setLocale('es'));
    expect(detalle(d).textContent).toContain('3 mediciones están en otra unidad');
  });

  it('delete says how many measurements go with it, removes both, and the undo restores both', async () => {
    // In use: the refusal already says how many go with it.
    const d = await montar(medido);
    await elegir(d, 'Check-in time');
    await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
    expect(detalle(d).querySelector('.catalogo-en-uso')!.textContent).toContain(T.kpi.seBorranConElla(3));
    await pulsar(boton(d, P.quitarYBorrar));
    expect(doc.catalog!.some((o) => o.id === CHECK_IN_TIME)).toBe(false);
    expect(doc.measurements!.map((f) => f.id)).toEqual([GUEST_SATISFACTION]);
    await deshacer(d);
    expect(objeto(CHECK_IN_TIME).name).toBe('Check-in time');
    expect(doc.measurements).toEqual(medido.measurements);
  });

  it('an unlinked KPI with measurements asks before deleting; Cancel keeps it', async () => {
    const { processes: _p, process: _q, ...uno } = medido;
    const d = await montar({ ...uno, model: { ...uno.model, xml: '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t"><bpmn:process id="P"/></bpmn:definitions>' } });
    await elegir(d, 'Check-in time');
    await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
    expect(detalle(d).textContent).toContain(T.kpi.confirmarBorrado('Check-in time', 3));
    await pulsar(boton(detalle(d), T.app.cancelar));
    expect(objeto(CHECK_IN_TIME).name).toBe('Check-in time');
    await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
    await pulsar(boton(d, T.kpi.borrarConMediciones));
    expect(doc.catalog!.some((o) => o.id === CHECK_IN_TIME)).toBe(false);
    expect(doc.measurements!.map((f) => f.id)).toEqual([GUEST_SATISFACTION]);
  });

  /** The measured Hotel with `n` measurements of «Check-in time»; `usado` false takes its uses away. */
  const con = (n: number, usado = true): ProjectDocument => {
    const { processes: _p, process: _q, ...uno } = medido;
    const base = usado ? medido : { ...uno, model: { ...uno.model, xml: '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t"><bpmn:process id="P"/></bpmn:definitions>' } };
    const suya = medido.measurements!.find((f) => f.id === CHECK_IN_TIME)!;
    const otras = medido.measurements!.filter((f) => f !== suya);
    return { ...base, measurements: n === 0 ? otras : [{ ...suya, measurements: Array.from({ length: n }, (_, i) => ({ ...suya.measurements[0]!, date: `2026-0${i + 1}-28` })) }, ...otras] };
  };
  const grupoDe = (d: HTMLElement): HTMLElement => detalle(d).querySelector<HTMLElement>('.catalogo-en-uso')!;
  it.each([[0, 3], [3, 7], [3, 0]])('#1045: a KPI in use whose measurements go from %i to %i asks again with the new number; then it goes with them', async (antes, ahora) => {
    const d = await montar(con(antes));
    await elegir(d, 'Check-in time');
    await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
    const linea = (n: number): void => { for (const k of [3, 7]) expect(grupoDe(d).textContent!.includes(T.kpi.seBorranConElla(k))).toBe(k === n); };
    linea(antes);
    await recargar(con(ahora));
    linea(antes); // What is on screen is what was asked, until it is asked again.
    await pulsar(boton(grupoDe(d), P.quitarYBorrar));
    expect(objeto(CHECK_IN_TIME)).toBeDefined();
    expect(grupoDe(d).querySelector('[role="alert"]')!.textContent).toBe(T.app.confirmarCambio);
    expect(document.activeElement).toBe(grupoDe(d));
    linea(ahora);
    await pulsar(boton(grupoDe(d), P.quitarYBorrar));
    expect(objeto(CHECK_IN_TIME)).toBeUndefined();
    expect(doc.measurements!.map((f) => f.id)).toEqual([GUEST_SATISFACTION]);
  });

  it('#1045: a KPI that lost its uses while its measurements changed is asked about again, also when none is left', async () => {
    for (const [ahora, texto] of [[7, T.kpi.borrarConMediciones], [0, P.borrarDe('Check-in time')]] as const) {
      const d = await montar(con(3));
      await elegir(d, 'Check-in time');
      await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
      await recargar(con(ahora, false));
      await pulsar(boton(grupoDe(d), P.quitarYBorrar));
      expect(objeto(CHECK_IN_TIME)).toBeDefined();
      expect(grupoDe(d).textContent).toContain(T.app.confirmarCambio);
      await pulsar(boton(grupoDe(d), texto));
      expect(objeto(CHECK_IN_TIME)).toBeUndefined();
    }
  });

  it('#1045: a measurement file that stops being readable is said, and nothing is deleted', async () => {
    const d = await montar(con(3));
    await elegir(d, 'Check-in time');
    await pulsar(control(detalle(d), P.borrarDe('Check-in time')));
    const file = `records/kpi-observation/${CHECK_IN_TIME}.json`;
    await recargar({ ...con(0), problems: [{ file, message: 'x' }] });
    await pulsar(boton(grupoDe(d), P.quitarYBorrar));
    expect(grupoDe(d).textContent).toContain(T.app.confirmarCambio);
    expect(grupoDe(d).textContent).toContain(T.kpi.ilegible('Check-in time', file));
    expect([...grupoDe(d).querySelectorAll('button')].map((b) => b.textContent)).toEqual([T.app.cancelar]);
    expect(objeto(CHECK_IN_TIME)).toBeDefined();
  });

  it('refuses to delete a KPI whose measurement file cannot be read, with the reason', async () => {
    const file = `records/kpi-observation/${CHECK_IN_COST_SIMULATED}.json`;
    const d = await montar({ ...medido, problems: [{ file, message: 'x' }] });
    await elegir(d, 'Cost per check-in, simulated');
    await pulsar(control(detalle(d), P.borrarDe('Cost per check-in, simulated')));
    expect(detalle(d).textContent).toContain(T.kpi.ilegible('Cost per check-in, simulated', file));
    expect(objeto(CHECK_IN_COST_SIMULATED)).toBeDefined();
    act(() => setLocale('es'));
    expect(detalle(d).textContent).toContain(ES.kpi.ilegible('Cost per check-in, simulated', file));
  });

  it('the KPI `constructor` is edited apart from the risk `constructor`', async () => {
    const hotel = await kpiHotelRepository();
    const riesgo: CatalogObject = { type: 'risk', id: 'constructor', name: 'Lost archive', revision: 1 };
    const d = await montar({ ...hotel, catalog: [...hotel.catalog!.filter((o) => o.id !== 'constructor' || o.type !== 'risk'), riesgo] });
    await elegir(d, 'Guest satisfaction');
    await escribir(d, P.campos.target, '90');
    expect(doc.catalog!.filter((o) => o.id === 'constructor').map((o) => [o.type, nombres(o), o['target']]).sort()).toEqual([['kpi', 'Guest satisfaction', 90], ['risk', 'Lost archive', undefined]]);
  });

  it.each(['__proto__', 'toString', 'constructor'])('an element with the id %s never blanks the panel (#762)', async (id) => {
    const hotel = await kpiHotelRepository();
    const procesos = processesOf(hotel).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, xml: p.model.xml.replaceAll('Task_Verify', id) } } : p));
    const d = await montar(withProcesses(hotel, procesos, { repository: true }));
    await elegir(d, 'Check-in time');
    expect(valorDe(d, P.nombre)).toBe('Check-in time');
    expect(d.querySelectorAll('.catalogo-objeto').length).toBeGreaterThan(3);
  });

  it('the refusal to delete a role names the KPIs it owns with their type', async () => {
    const hotel = await kpiHotelRepository();
    const d = await montar(hotel);
    const rol = hotel.catalog!.find((o) => o.id === objeto(CHECK_IN_TIME)['ownerRef'])!;
    await elegir(d, rol.name);
    await pulsar(control(detalle(d), P.borrarDe(rol.name)));
    expect(detalle(d).querySelector('.catalogo-en-uso')!.textContent).toContain(P.usoObjeto('KPI Check-in time', P.campos.ownerRef));
  });
});
