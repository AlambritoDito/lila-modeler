// @vitest-environment jsdom
/** The «Simulation resource pools» block of a role (#792), on the «Hotel pools» fixture of #96. */
import {
  adoptReference,
  createCatalogObject,
  processesOf,
  updateCatalogObject,
  type CatalogObject,
  type CatalogOperationResult,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CatalogPanel } from './CatalogPanel';
import { attemptDelete } from './catalogDelete';
import { buildIndex, scanProcesses, type ProcessScan } from './catalogo';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { AUDITOR, BILLING_CLERK, RECEPTIONIST, SHIFT_SUPERVISOR } from './RaciView.fixture';
import { CHECK_IN, hotelPoolsRepository, MISSING_PROCESS } from './catalogPools.fixture';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = T.catalogo.panel;
const desmontar: Array<() => void> = [];
let doc: ProjectDocument;

async function esperar(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function montar(inicial: ProjectDocument = hotelPoolsRepository()): Promise<HTMLElement> {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [documento, setDocumento] = useState(inicial);
    const [entrada, setEntrada] = useState<CatalogUndoEntry | null>(null);
    const [escaneos, setEscaneos] = useState<readonly ProcessScan[] | 'pending'>('pending');
    doc = documento;
    useEffect(() => {
      void scanProcesses(processesOf(documento).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map()).then(setEscaneos);
    }, [documento]);
    const aplicar = (resultado: CatalogOperationResult): CatalogObject => {
      setDocumento(resultado.document);
      if (resultado.changed) setEntrada(recordCatalogChange(documento, resultado));
      return resultado.object;
    };
    return <CatalogPanel
      catalogo={{
        objetos: documento.catalog ?? [],
        conCatalogo: true,
        crear: async (type, name) => aplicar(await createCatalogObject(documento, { type, name })),
        adoptar: async (type, ref) => aplicar(await adoptReference(documento, { type, ref })),
      }}
      indice={escaneos === 'pending' ? 'pending' : buildIndex(documento.catalog ?? [], escaneos)}
      procesos={processesOf(documento)}
      documento={documento}
      actualizar={async (o, campos) => aplicar(updateCatalogObject(documento, { ...campos, id: o.id, type: o.type, baseRevision: o.revision }))}
      eliminar={async (o, como, visto) => {
        const intento = await attemptDelete(documento, o, como, visto);
        if (intento.state !== 'deleted') return intento;
        aplicar(intento.result);
        return 'deleted';
      }}
      puedeDeshacer={entrada !== null}
      onDeshacer={() => { if (entrada !== null) { setDocumento(undoCatalogChange(documento, entrada)); setEntrada(null); } }}
      onIr={() => {}}
      onCerrar={() => {}}
    />;
  }
  act(() => { raiz.render(<Arnes />); });
  await esperar();
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}

beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const objeto = (id: string): CatalogObject => doc.catalog!.find((o) => o.id === id)!;
const detalle = (d: HTMLElement): HTMLElement => d.querySelector<HTMLElement>('section.catalogo-detalle')!;
const control = <E extends HTMLElement = HTMLInputElement>(d: ParentNode, etiqueta: string): E => d.querySelector<E>(`[aria-label="${etiqueta}"]`)!;
const boton = (d: ParentNode, texto: string): HTMLButtonElement => [...d.querySelectorAll('button')].find((b) => b.textContent === texto)!;
async function pulsar(el: HTMLElement): Promise<void> {
  await act(async () => { el.click(); });
  await esperar();
}
async function elegir(d: HTMLElement, nombre: string): Promise<void> {
  await pulsar([...d.querySelectorAll<HTMLElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!);
}
async function elegirTipo(d: HTMLElement, tipo: string, etiqueta: string = P.nuevoTipo): Promise<void> {
  const selector = control<HTMLSelectElement>(d, etiqueta);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(selector, tipo);
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const P2 = P.pools;
const bloque = (d: HTMLElement): HTMLElement => detalle(d).querySelector<HTMLElement>('.catalogo-pools')!;
const selector = (d: HTMLElement, etiqueta: string): HTMLSelectElement => control<HTMLSelectElement>(bloque(d), etiqueta);
const opciones = (s: HTMLSelectElement): string[] => [...s.options].map((o) => o.textContent!);
const lineas = (d: HTMLElement): string[] => [...bloque(d).querySelectorAll('li')].map((li) => li.textContent!);
const avisos = (d: HTMLElement): string[] => [...bloque(d).querySelectorAll('.catalogo-aviso')].map((n) => n.textContent!);
const enlaces = (id: string): unknown => objeto(id)['poolLinks'];

describe('catalog panel: simulation resource pools of a role (#792)', () => {
  it('shows a link with what each scenario of its process gives', async () => {
    const d = await montar();
    await elegir(d, 'Receptionist');
    expect(selector(d, P2.proceso(1)).selectedOptions[0]!.textContent).toBe('Check-in');
    expect(selector(d, P2.pool(1)).selectedOptions[0]!.textContent).toBe('Receptionists (receptionist)');
    expect(opciones(selector(d, P2.pool(1)))).toEqual(['Receptionists (receptionist)', 'Cashier desk (cashier)']);
    expect(lineas(d)).toEqual(['AS-IS: capacity 2 · 18 per busy hour', 'TO-BE: capacity 3 · 18 per busy hour']);
  });

  it('marks a pool no scenario has, a key of Object.prototype and a missing process, keeping their text', async () => {
    const d = await montar();
    await elegir(d, 'Shift supervisor');
    expect(selector(d, P2.pool(1)).value).toBe('supervisor');
    expect(avisos(d)).toEqual([`no scenario of process ${CHECK_IN} has a resource "supervisor"; the link is kept as it is.`]);
    await elegir(d, 'Billing clerk');
    expect(selector(d, P2.pool(2)).value).toBe('constructor');
    expect(avisos(d)).toEqual([`no scenario of process ${CHECK_IN} has a resource "constructor"; the link is kept as it is.`]);
    await elegir(d, 'Auditor');
    expect(selector(d, P2.proceso(1)).value).toBe(MISSING_PROCESS);
    expect(avisos(d)).toEqual([P2.sinProceso('auditor', MISSING_PROCESS)]);
  });

  it('adds a link once process and pool are chosen, keeps the focus, removes it, and undoes', async () => {
    const d = await montar();
    await elegir(d, 'Auditor');
    const antes = enlaces(AUDITOR);
    await pulsar(boton(bloque(d), P2.anadir));
    expect(boton(bloque(d), P2.anadir).disabled).toBe(true);
    expect(document.activeElement).toBe(selector(d, P2.proceso(2)));
    await pulsar(control(bloque(d), P2.quitar(2)));
    expect(document.activeElement).toBe(boton(bloque(d), P2.anadir));
    await pulsar(boton(bloque(d), P2.anadir));
    await elegirTipo(d, CHECK_IN, P2.proceso(2));
    expect(enlaces(AUDITOR)).toEqual(antes);
    const pool = selector(d, P2.pool(2));
    pool.focus();
    await elegirTipo(d, 'cashier', P2.pool(2));
    await esperar();
    expect(enlaces(AUDITOR)).toEqual([{ process: MISSING_PROCESS, pool: 'auditor' }, { process: CHECK_IN, pool: 'cashier' }]);
    expect(objeto(AUDITOR).revision).toBe(2);
    expect(document.activeElement).toBe(selector(d, P2.pool(2)));
    await pulsar(control(bloque(d), P2.quitar(2)));
    expect(enlaces(AUDITOR)).toEqual(antes);
    expect(document.activeElement).toBe(boton(bloque(d), P2.anadir));
    await pulsar(boton(d, T.catalogo.deshacer));
    expect(enlaces(AUDITOR)).toHaveLength(2);
  });

  it('does not offer a pair the role already has, and removes the field with the last link', async () => {
    const d = await montar();
    await elegir(d, 'Billing clerk');
    await pulsar(boton(bloque(d), P2.anadir));
    await elegirTipo(d, CHECK_IN, P2.proceso(3));
    const cashier = [...selector(d, P2.pool(3)).options].find((o) => o.value === 'cashier')!;
    expect(cashier.disabled).toBe(true);
    await pulsar(control(bloque(d), P2.quitar(3)));
    await elegir(d, 'Receptionist');
    await pulsar(control(bloque(d), P2.quitar(1)));
    expect(objeto(RECEPTIONIST)).not.toHaveProperty('poolLinks');
  });

  it('shows a malformed value and replaces it', async () => {
    const d = await montar(hotelPoolsRepository(hotelPoolsRepository().catalog!.map((o) => (o.id === SHIFT_SUPERVISOR ? { ...o, poolLinks: 'x' } : o))));
    await elegir(d, 'Shift supervisor');
    expect(avisos(d)).toEqual([P2.malformado]);
    await pulsar(boton(bloque(d), P2.reemplazar));
    expect(objeto(SHIFT_SUPERVISOR)).not.toHaveProperty('poolLinks');
    expect(objeto(BILLING_CLERK).revision).toBe(1);
  });

  it('draws a bounded part of a huge role, never calls a link it did not evaluate unresolved, and keeps every pair', async () => {
    const base = hotelPoolsRepository();
    const resources = { p0: { capacity: 1 }, p1: { capacity: 1 } };
    const scenarios = Object.fromEntries(Array.from({ length: 1_000 }, (_, i) => [`s${i}.scenario.json`, { version: 1, name: `s${i}`, resources }]));
    // 150 links over 1,000 scenarios: past the engine's 100,000 rows per process from link 101 on.
    const links = Array.from({ length: 150 }, (_, i) => ({ process: CHECK_IN, pool: i === 0 ? 'p0' : `x${i}`, note: i }));
    const catalog = base.catalog!.map((o) => (o.id === RECEPTIONIST ? { ...o, poolLinks: links } : o));
    const d = await montar({ ...base, catalog, scenarios, scenarioRevisions: Object.fromEntries(Object.keys(scenarios).map((k) => [k, 1])) });
    await elegir(d, 'Receptionist');
    expect(bloque(d).querySelectorAll('.catalogo-pool')).toHaveLength(100);
    expect(lineas(d)).toHaveLength(11);
    expect(bloque(d).textContent).toContain(P2.masVinculos(50));
    await pulsar(control(bloque(d), P2.quitar(2)));
    expect(enlaces(RECEPTIONIST)).toEqual(links.filter((_, i) => i !== 1));
  }, 30_000);

  it('says a link past the engine\'s bound was not evaluated', async () => {
    const base = hotelPoolsRepository();
    const scenarios = Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [`s${i}.scenario.json`, { version: 1, resources: { p0: { capacity: 1 } } }]));
    const catalog = base.catalog!.map((o) => (o.id === RECEPTIONIST ? { ...o, poolLinks: [{ process: CHECK_IN, pool: 'p0' }, { process: CHECK_IN, pool: 'absent' }] } : o));
    const d = await montar({ ...base, catalog, scenarios, scenarioRevisions: {} });
    await elegir(d, 'Receptionist');
    expect(bloque(d).textContent).toContain(P2.noEvaluado);
    expect(avisos(d)).toEqual([]);
  }, 30_000);

  it('removing a stored link with a new row open drops the row and leaves the focus on «Add link»', async () => {
    const d = await montar();
    await elegir(d, 'Billing clerk');
    await pulsar(boton(bloque(d), P2.anadir));
    await pulsar(control(bloque(d), P2.quitar(1)));
    expect(enlaces(BILLING_CLERK)).toEqual([{ process: CHECK_IN, pool: 'constructor' }]);
    expect(bloque(d).querySelectorAll('.catalogo-pool')).toHaveLength(1);
    expect(document.activeElement).toBe(boton(bloque(d), P2.anadir));
  });

  it('leaves the focus on «Add link» after «Replace»', async () => {
    const d = await montar(hotelPoolsRepository(hotelPoolsRepository().catalog!.map((o) => (o.id === SHIFT_SUPERVISOR ? { ...o, poolLinks: 'x' } : o))));
    await elegir(d, 'Shift supervisor');
    boton(bloque(d), P2.reemplazar).focus();
    await pulsar(boton(bloque(d), P2.reemplazar));
    expect(document.activeElement).toBe(boton(bloque(d), P2.anadir));
  });

  it('is in Spanish', async () => {
    setLocale('es');
    const d = await montar();
    await elegir(d, 'Receptionist');
    expect(bloque(d).querySelector('span')!.textContent).toBe(ES.catalogo.panel.pools.titulo);
    expect(lineas(d)[0]).toBe('AS-IS: capacidad 2 · 18 por hora ocupada');
  });
});
