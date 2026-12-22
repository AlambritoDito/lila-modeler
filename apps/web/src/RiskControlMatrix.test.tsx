// @vitest-environment jsdom
/**
 * The risk–control matrix (#787): `RiskControlMatrix` over the synthetic Risk Hotel
 * (`RiskHotel.fixture.ts`, `docs/EXAMPLES_POLICY.md`). What is shown is checked against the engine's
 * `riskControlMatrix` and `riskCoverage` of the whole fixture, computed here on their own, and
 * against the values of the issue. The shell's side (File menu, ⌘K, the live canvas, navigation) is
 * `App.test.tsx`.
 */
import { annotateElement } from '@lila-modeler/engine/bpmn';
import {
  processesOf, riskControlMatrix, riskControlMatrixCsv, riskControlMatrixWorkbook, riskCoverage, usageIndex, withProcesses, type CatalogObject, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { hotelRepository } from './RaciView.fixture';
import { ARCHIVE_LOST, CONTROL_MISSING, KEY_CARD_AUDIT, LOST_KEYS, OVERBOOKING, RISK_CATALOG, riskHotelRepository } from './RiskHotel.fixture';
import { COLUMNAS_MATRIZ, ENTRADAS_POR_TANDA, FILAS_MATRIZ, RiskControlMatrix } from './RiskControlMatrix';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const R = T.matrizRiesgos;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.matriz-riesgos')!;

async function montar(documento: ProjectDocument, mostrarIds = false) {
  const boton = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(boton, contenedor);
  boton.focus();
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void>();
  const ir = vi.fn<(destino: { slug: string; element: string; nombre: string }, delProceso: boolean) => void>();
  const abrir = vi.fn<(objeto: { type: string; id: string }) => void>();
  const leer = vi.fn(async () => ({ documento }));
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <RiskControlMatrix leer={leer} mostrarIds={mostrarIds} onExportar={exportar} onIr={ir} onAbrirObjeto={abrir} onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  // The XLSX button waits for every process to have been read.
  await vi.waitFor(() => { expect(dialogo().querySelectorAll<HTMLButtonElement>('header .boton')[1]!.disabled).toBe(false); });
  return { boton, exportar, ir, abrir };
}

const boton = (texto: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto)!;
async function pulsar(elemento: HTMLElement): Promise<void> { await act(async () => { elemento.click(); }); }
const aCobertura = (): Promise<void> => pulsar(dialogo().querySelectorAll<HTMLElement>('[role="tab"]')[1]!);
const columnas = (): string[] => [...dialogo().querySelectorAll('thead th')].slice(2, -1).map((c) => c.textContent!);
const filas = (): HTMLTableRowElement[] => [...dialogo().querySelectorAll<HTMLTableRowElement>('tbody tr')];
/** The marks of the drawn table as `risk × control`. */
const marcas = (): string[] => filas().flatMap((tr) => [...tr.querySelectorAll('.matriz-celda')].flatMap((td, i) => {
  if (td.textContent === '') return [];
  expect(td.querySelector('[aria-hidden="true"]')!.textContent).toBe('●');
  return [`${tr.cells[0]!.textContent} × ${columnas()[i]}`];
}));
const listas = (): [string, string[]][] => [...dialogo().querySelectorAll('section')]
  .map((s) => [s.querySelector('h3')!.textContent!, [...s.querySelectorAll('li')].map((li) => li.textContent!)]);

/** The Risk Hotel with the `controlRef` of one element replaced. */
async function conControl(slug: string, element: string, controlRef: string[]): Promise<ProjectDocument> {
  const doc = await riskHotelRepository();
  const procesos = await Promise.all(processesOf(doc).map(async (p) =>
    p.slug === slug ? { ...p, model: { ...p.model, xml: await annotateElement(p.model.xml, element, { refs: { controlRef } }) } } : p));
  return withProcesses(doc, procesos, { repository: true });
}

describe('Matrix', () => {
  it('rows, columns, marks, counts and unresolved ids of the Risk Hotel are riskControlMatrix’s', async () => {
    const doc = await riskHotelRepository();
    await montar(doc);
    const m = riskControlMatrix(doc.catalog!);
    expect(filas().map((tr) => tr.cells[0]!.textContent)).toEqual(['Archived records lost', 'Card fraud at the desk', 'Guest data leak', 'Lost key cards', 'No-show without deposit', 'Overbooking']);
    expect(filas().map((tr) => tr.cells[0]!.textContent)).toEqual(m.risks.map((r) => r.name));
    expect(columnas()).toEqual(['Card tokenisation', 'Daily booking reconciliation', 'Deposit check at booking', 'Key card audit']);
    expect(columnas()).toEqual(m.controls.map((c) => c.name));
    expect(marcas()).toEqual([
      'Card fraud at the desk × Card tokenisation', 'Guest data leak × Card tokenisation',
      'No-show without deposit × Deposit check at booking', 'Overbooking × Daily booking reconciliation',
    ]);
    expect(marcas()).toEqual(m.risks.flatMap((r, i) => m.controls.flatMap((c, j) => (m.cells[i]![j] ? [`${r.name} × ${c.name}`] : []))));
    expect(dialogo().querySelector('.matriz-celda .matriz-oculto')!.textContent).toBe(R.aborda);
    expect(filas().map((tr) => tr.cells[1]!.textContent)).toEqual(['0 controls', '1 control', '1 control', '0 controls', '1 control', '1 control']);
    expect([...dialogo().querySelectorAll('tfoot td')].map((td) => td.textContent)).toEqual(['', '2 risks', '1 risk', '1 risk', '0 risks', '']);
    expect(filas().map((tr) => tr.cells[tr.cells.length - 1]!.textContent)).toEqual(['—', '—', CONTROL_MISSING, '—', '—', '—']);
    expect(dialogo().querySelector('caption')!.textContent).toBe('6 risks × 4 controls');
    expect(dialogo().textContent).toContain(R.nota);
  });

  it('risk and control names open the catalog; `constructor` is a risk and a control like any other; ids with Advanced', async () => {
    const doc = await riskHotelRepository([...RISK_CATALOG, { type: 'control', id: 'constructor', name: 'Vault log', revision: 1 }]);
    let m = await montar(doc);
    expect(columnas()).toContain('Vault log');
    await pulsar(boton('Archived records lost'));
    expect(m.abrir).toHaveBeenLastCalledWith({ type: 'risk', id: ARCHIVE_LOST });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(m.boton);
    m = await montar(doc);
    await pulsar(boton('Vault log'));
    expect(m.abrir).toHaveBeenLastCalledWith({ type: 'control', id: 'constructor' });
    await montar(doc, true);
    expect([...dialogo().querySelectorAll('.matriz-id')].map((s) => s.textContent)).toContain(LOST_KEYS);
  });

  it('a large repository is drawn a page of rows and of columns at a time, and the last mark is reached', async () => {
    const grandes: CatalogObject[] = [];
    for (let i = 0; i < 250; i++) grandes.push({ type: 'control', id: `control-${i}`, name: `C ${String(i).padStart(3, '0')}`, revision: 1 });
    for (let i = 0; i < 450; i++) grandes.push({ type: 'risk', id: `risk-${i}`, name: `R ${String(i).padStart(3, '0')}`, revision: 1, controlRefs: i === 449 ? ['control-249'] : [] });
    await montar(await riskHotelRepository(grandes));
    expect([filas().length, columnas().length]).toEqual([FILAS_MATRIZ, COLUMNAS_MATRIZ]);
    expect(dialogo().querySelectorAll('.matriz-celda')).toHaveLength(FILAS_MATRIZ * COLUMNAS_MATRIZ);
    expect(dialogo().textContent).toContain(R.rangoRiesgos(1, 100, 450));
    expect(boton(R.riesgosAntes).getAttribute('aria-disabled')).toBe('true');
    for (let i = 0; i < 4; i++) await pulsar(boton(R.riesgosDespues));
    for (let i = 0; i < 12; i++) await pulsar(boton(R.controlesDespues));
    expect(dialogo().textContent).toContain(R.rangoRiesgos(401, 450, 450));
    expect(dialogo().textContent).toContain(R.rangoControles(241, 250, 250));
    expect(marcas()).toEqual(['R 449 × C 249']);
    // The end stays a focusable button that does nothing.
    await pulsar(boton(R.riesgosDespues));
    expect(dialogo().textContent).toContain(R.rangoRiesgos(401, 450, 450));
    await aCobertura();
    expect(listas()[0]![1]).toHaveLength(ENTRADAS_POR_TANDA);
    expect(listas()[0]![0]).toBe(R.sinControles(449));
    await pulsar(boton(R.mas(200, 449)));
    expect(listas()[0]![1]).toHaveLength(400);
    expect(document.activeElement!.textContent).toBe('R 200');
    // The last step removes the button: the focus is on the first entry it drew.
    await pulsar(boton(R.mas(400, 449)));
    expect(listas()[0]![1]).toHaveLength(449);
    expect(document.activeElement!.textContent).toBe('R 400');
  });
});

describe('Coverage', () => {
  it('the three lists of the Risk Hotel are riskControlMatrix’s and riskCoverage’s', async () => {
    const doc = await riskHotelRepository();
    await montar(doc);
    await aCobertura();
    expect(listas()).toEqual([
      [R.sinControles(2), ['Archived records lost', 'Lost key cards']],
      [R.sinRiesgos(1), ['Key card audit']],
      [R.sinControl(4), [
        'Billing — the process — Guest data leak',
        `Billing — Issue invoice — ${T.catalogo.noEnCatalogo('risk-legacy')}`,
        'Check-out — Close the stay — Lost key cards',
        'Archive — File documents — Archived records lost',
      ]],
    ]);
    const huecos = await riskCoverage(doc, await usageIndex(doc));
    expect(listas()[2]![1]).toHaveLength(huecos.flatMap((p) => p.elementsWithoutControl).length);
  });

  it.each([['removed', []], ['unresolved', [CONTROL_MISSING]]])('a process-level control does not cover a task: Verify booking with its control %s is listed', async (_caso, controlRef) => {
    await montar(await conControl('check-in', 'Task_Verify', controlRef));
    await aCobertura();
    expect(listas()[2]![1]).toContain('Check-in — Verify booking — Overbooking');
    expect(listas()[2]![1]).toHaveLength(5);
  });

  it('an entry goes to its element, or to the process with nothing selected', async () => {
    const doc = await riskHotelRepository();
    let m = await montar(doc);
    await aCobertura();
    await pulsar(boton('Check-out — Close the stay — Lost key cards'));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'check-out', element: 'Task_Close', nombre: 'Close the stay' }, false);
    expect(dialogo()).toBeNull();
    m = await montar(doc);
    await aCobertura();
    await pulsar(boton('Billing — the process — Guest data leak'));
    expect(m.ir).toHaveBeenLastCalledWith(expect.objectContaining({ slug: 'billing', element: '' }), true);
  });

  it('a risk held on the pool counts for the process, and selects the pool', async () => {
    const doc = await riskHotelRepository();
    const procesos = await Promise.all(processesOf(doc).map(async (p) => {
      if (p.slug !== 'check-out') return p;
      const conPool = p.model.xml.replace(/(<(?:bpmn:)?process )/, '<bpmn:collaboration id="C"><bpmn:participant id="Pool_1" name="Front desk" processRef="Process_CheckOut"/></bpmn:collaboration>$1');
      return { ...p, model: { ...p.model, xml: await annotateElement(conPool, 'Pool_1', { refs: { riskRef: [OVERBOOKING] } }) } };
    }));
    const m = await montar(withProcesses(doc, procesos, { repository: true }));
    await aCobertura();
    await pulsar(boton('Check-out — the process — Overbooking'));
    // The entry is the process (#908), named after the process; the pool is still what is selected.
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'check-out', element: 'Pool_1', nombre: 'Check-out' }, false);
  });

  it('a process that cannot be read is named, the list says it is incomplete, and XLSX is refused', async () => {
    const doc = await riskHotelRepository();
    const procesos = processesOf(doc).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<nope' } } : p));
    const m = await montar(withProcesses(doc, procesos, { repository: true }));
    await aCobertura();
    expect(dialogo().textContent).toContain('Billing could not be read');
    expect(listas()[2]![0]).toBe(R.sinControlAlMenos(2));
    await pulsar(boton(R.exportarXlsx));
    expect(m.exportar).not.toHaveBeenCalled();
    expect(dialogo().querySelector('[role="alert"]')!.textContent).toContain('Billing');
    await pulsar(boton(R.exportarCsv));
    expect(m.exportar).toHaveBeenLastCalledWith('csv', riskControlMatrixCsv(riskControlMatrix(doc.catalog!)).text);
  });

  it('links «Key card audit» to «Lost key cards»: both leave their lists', async () => {
    await montar(await riskHotelRepository(RISK_CATALOG.map((o) => (o.id === LOST_KEYS ? { ...o, controlRefs: [KEY_CARD_AUDIT] } : o))));
    await aCobertura();
    expect(listas()[0]).toEqual([R.sinControles(1), ['Archived records lost']]);
    expect(listas()[1]).toEqual([R.sinRiesgos(0), []]);
  });
});

it('CSV is riskControlMatrixCsv and XLSX is riskControlMatrixWorkbook of the same document', async () => {
  const doc = await riskHotelRepository();
  const m = await montar(doc);
  await pulsar(boton(R.exportarCsv));
  expect(m.exportar).toHaveBeenLastCalledWith('csv', riskControlMatrixCsv(riskControlMatrix(doc.catalog!)).text);
  await pulsar(boton(R.exportarXlsx));
  expect(m.exportar.mock.calls.at(-1)).toEqual(['xlsx', riskControlMatrixWorkbook(riskControlMatrix(doc.catalog!), await riskCoverage(doc, await usageIndex(doc))).bytes]);
});

it.each([['en', /mitigat|covered|treated/i], ['es', /mitigad|cubiert|tratad/i]] as const)('no text says a control works (%s)', async (idioma, prohibido) => {
  setLocale(idioma);
  await montar(await riskHotelRepository());
  const textos = [dialogo().textContent!, ...[...dialogo().querySelectorAll('[title]')].map((e) => e.getAttribute('title')!)];
  await aCobertura();
  textos.push(dialogo().textContent!, ...[...dialogo().querySelectorAll('[title]')].map((e) => e.getAttribute('title')!));
  textos.push(...Object.values(idioma === 'en' ? R : ES.matrizRiesgos).filter((v): v is string => typeof v === 'string'));
  for (const t of textos) expect(t).not.toMatch(prohibido);
});

it('Spanish, a project without risks, and the arrow keys between the tabs', async () => {
  setLocale('es');
  await montar(hotelRepository());
  expect(dialogo().querySelector('h2')!.textContent).toBe(ES.matrizRiesgos.titulo);
  expect(dialogo().textContent).toContain(ES.matrizRiesgos.vacio);
  const [matriz, cobertura] = dialogo().querySelectorAll<HTMLElement>('[role="tab"]');
  expect(document.activeElement).toBe(matriz);
  await act(async () => { matriz!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(document.activeElement).toBe(cobertura);
  expect(cobertura!.getAttribute('aria-selected')).toBe('true');
});
