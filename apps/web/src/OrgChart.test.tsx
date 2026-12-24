// @vitest-environment jsdom
/** The organization chart dialog (#790) on the Hotel org fixture: its rows against the engine's `orgChart`. */
import { orgChart, type CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orgRows, type OrgRow } from './catalogo';
import { CASHIER, DANA, HOTEL_ORG_CATALOG } from './catalogOrg.fixture';
import { BOOKING_DESK, GUEST, SIPOC_CATALOG } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { setLocale } from './i18n';
import { OrgChart } from './OrgChart';
import { FINANCE, FRONT_OFFICE, HOTEL_CATALOG, OPERATIONS, RECEPTION_DESK } from './RaciView.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desmontar: Array<() => void> = [];

function montar(catalogo: readonly CatalogObject[], onAbrir = vi.fn(), onCerrar = vi.fn()): HTMLDialogElement {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  act(() => { raiz.render(<OrgChart catalogo={catalogo} onAbrir={onAbrir} onCerrar={onCerrar} />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor.querySelector('dialog')!;
}

beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const boton = (d: HTMLElement, nombre: string): HTMLButtonElement =>
  [...d.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!;
/** `[aria-level, the texts of the row]` of every row, in document order. */
const leidas = (d: HTMLElement): [string, string[]][] =>
  [...d.querySelectorAll('li')].map((li) => [li.getAttribute('aria-level')!, [...li.querySelector('button')!.children].map((c) => c.textContent!)]);

describe('the organization chart dialog (#790)', () => {
  it('shows the rows of orgRows(orgChart(catalog)), with their levels and texts', () => {
    const d = montar(HOTEL_ORG_CATALOG);
    expect(leidas(d)).toEqual([
      ['1', ['Finance']],
      ['2', ['Cashier', 'Performs: Billing clerk']],
      ['3', ['Chen Wei']],
      ['1', ['Operations']],
      ['2', ['Front office']],
      ['3', ['Front office manager', 'Head', 'Performs: Shift supervisor']],
      ['4', ['Ana Rivera']],
      ['3', ['Reception desk']],
      ['4', ['Receptionist (day)', 'Performs: Receptionist', 'Reports to: Front office manager']],
      ['5', ['Ben Carter']],
      ['5', ['Dana Kowal']],
      ['4', ['Receptionist (night)', 'Performs: Auditor, Receptionist', 'Reports to: Front office manager']],
      ['5', ['Chen Wei']],
      // Positions without a unit, then persons without a position.
      ['1', ['Concierge']],
      ['1', ['Emil Lopez']],
    ]);
    const filas = orgRows(orgChart(HOTEL_ORG_CATALOG));
    const todas: OrgRow[] = [...filas.tree, ...filas.unplacedPositions, ...filas.unplacedPersons];
    expect(leidas(d).map(([nivel, [nombre]]) => [nivel, nombre])).toEqual(todas.map((r) => [String(r.level), r.object.name]));
    expect([...d.querySelectorAll('section')].map((s) => [s.querySelector('h3')!.textContent, s.querySelector('.nombre')!.textContent]))
      .toEqual([[T.organigrama.puestosSinUnidad, 'Concierge'], [T.organigrama.personasSinPuesto, 'Emil Lopez']]);
    expect(d.querySelector('p.catalogo-vacio')).toBeNull();
  });

  it('a row closes the chart and asks for its object; Esc closes it and asks for nothing', () => {
    const onAbrir = vi.fn();
    const onCerrar = vi.fn();
    const d = montar(HOTEL_ORG_CATALOG, onAbrir, onCerrar);
    expect(document.activeElement?.textContent).toBe(T.organigrama.cerrar);
    act(() => { boton(d, 'Dana Kowal').click(); });
    expect(d.open).toBe(false);
    expect(onCerrar).toHaveBeenCalledOnce();
    expect(onAbrir.mock.calls[0]![0]).toMatchObject({ type: 'person', id: DANA });
    act(() => { boton(d, 'Cashier').click(); });
    expect(onAbrir.mock.calls[1]![0]).toMatchObject({ type: 'position', id: CASHIER });

    const otro = montar(HOTEL_ORG_CATALOG, onAbrir, onCerrar);
    act(() => { otro.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(otro.open).toBe(false);
    expect(onAbrir).toHaveBeenCalledTimes(2);
  });

  it('a parent cycle is shown broken, with the mark and the note', () => {
    const unidad = (id: string, name: string, parentRef: string): CatalogObject => ({ type: 'unit', id, name, parentRef, revision: 1 });
    const d = montar([unidad('unit-a', 'Loop A', 'unit-b'), unidad('unit-b', 'Loop B', 'unit-a')]);
    expect(leidas(d)).toEqual([['1', ['Loop A', T.catalogo.panel.ciclo]], ['2', ['Loop B']]]);
    expect(d.querySelector('.catalogo-aviso')!.textContent).toBe(T.catalogo.panel.cicloNota('Loop A', 'Loop B'));
  });

  it('units without positions say so; an empty catalog says there is nothing; an unresolved role is named', () => {
    const d = montar(HOTEL_CATALOG);
    expect(d.querySelector('p.catalogo-vacio')!.textContent).toBe(T.organigrama.sinPuestos);
    expect([...d.querySelectorAll('li .nombre')].map((n) => n.textContent)).toEqual(
      [FINANCE, OPERATIONS, FRONT_OFFICE, RECEPTION_DESK].map((id) => HOTEL_CATALOG.find((o) => o.id === id)!.name));
    expect(montar([]).querySelector('p.catalogo-vacio')!.textContent).toBe(T.organigrama.vacio);
    expect(montar([{ type: 'position', id: 'toString', name: 'Porter', roleRefs: ['constructor'], revision: 1 }]).textContent)
      .toContain(T.organigrama.desempena(T.catalogo.noEnCatalogo('constructor')));
  });

  it('is shown in Spanish', () => {
    setLocale('es');
    const d = montar(HOTEL_ORG_CATALOG);
    expect(d.querySelector('h2')!.textContent).toBe(ES.organigrama.titulo);
    expect(d.textContent).toContain(ES.organigrama.reportaA('Front office manager'));
  });
});

describe('external units in the chart (#1014)', () => {
  const catalogo: readonly CatalogObject[] = [
    ...SIPOC_CATALOG,
    { type: 'position', id: 'position-desk', name: 'Desk lead', revision: 1, unitRef: BOOKING_DESK, roleRefs: [GUEST] },
    { type: 'person', id: 'person-desk', name: 'Dana Diaz', revision: 1, positionRefs: ['position-desk'] },
  ];
  const fila = (d: HTMLElement, nombre: string): string => boton(d, nombre).textContent!;

  it('marks units and the roles a position performs, never the position or the person', () => {
    const d = montar(catalogo);
    expect(fila(d, 'Travel agency')).toBe('Travel agency External');
    expect(fila(d, 'Booking desk')).toBe('Booking desk External (from Travel agency)');
    expect(fila(d, 'Guests')).toBe('Guests External');
    expect(fila(d, 'Night cleaning')).toBe('Night cleaning');
    expect(fila(d, 'Finance')).toBe('Finance');
    expect(fila(d, 'Desk lead')).toBe(`Desk lead${T.organigrama.desempena('Guest · External (from Guests)')}`);
    expect(fila(d, 'Dana Diaz')).toBe('Dana Diaz');
    act(() => setLocale('es'));
    const es = montar(catalogo);
    expect(fila(es, 'Booking desk')).toBe('Booking desk Externa (por Travel agency)');
    expect(fila(es, 'Desk lead')).toBe(`Desk lead${ES.organigrama.desempena('Guest · Externo (por Guests)')}`);
  });

  it('follows the catalog it is given', () => {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const pintar = (c: readonly CatalogObject[]): void => { act(() => { raiz.render(<OrgChart catalogo={c} onAbrir={vi.fn()} onCerrar={vi.fn()} />); }); };
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    pintar(catalogo);
    expect(fila(contenedor, 'Booking desk')).toContain('External');
    pintar(catalogo.map((o) => { if (o.id !== BOOKING_DESK) return o; const { parentRef: _p, ...rest } = o; return rest as CatalogObject; }));
    expect(fila(contenedor, 'Booking desk')).toBe('Booking desk');
  });
});
