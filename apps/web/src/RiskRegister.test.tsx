// @vitest-environment jsdom
/**
 * The risk register (#782): `RiskRegister` over the synthetic Risk Hotel (`RiskHotel.fixture.ts`,
 * `docs/EXAMPLES_POLICY.md`). What the tables show is checked against the engine's `riskAssessment`
 * and `processRegister` computed here on their own. The shell's side (File menu, ⌘K, the live
 * canvas, navigation) is `App.test.tsx`.
 */
import { annotateElement } from '@lila-modeler/engine/bpmn';
import {
  catalogTable, catalogTableCsv, processesOf, processRegister, riskAssessment, riskRegisterWorkbook, usageIndex, withProcesses, type CatalogObject, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { hotelRepository } from './RaciView.fixture';
import { ARCHIVE_LOST, CARD_FRAUD, CONTROL_MISSING, KEY_CARD_AUDIT, LOST_KEYS, OVERBOOKING, RISK_CATALOG, riskHotelRepository } from './RiskHotel.fixture';
import { FILAS_POR_TANDA, RiskRegister, USOS_VISIBLES } from './RiskRegister';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const R = T.registroRiesgos;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.registro-riesgos')!;

async function montar(documento: ProjectDocument, enLienzo = 'check-in', mostrarIds = false) {
  const boton = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(boton, contenedor);
  boton.focus();
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void>();
  const ir = vi.fn<(destino: { slug: string; element: string; nombre: string }, delProceso: boolean) => void>();
  const abrir = vi.fn<(id: string) => void>();
  const leer = vi.fn(async () => ({ documento, enLienzo }));
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <RiskRegister leer={leer} mostrarIds={mostrarIds} onExportar={exportar} onIr={ir} onAbrirRiesgo={abrir} onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await vi.waitFor(() => { expect([R.pendiente, ES.registroRiesgos.pendiente].some((t) => dialogo().textContent!.includes(t))).toBe(false); });
  return { boton, exportar, ir, abrir, leer };
}

/** A cell as its parts joined by ` | `: a list's items, or an assessment's score and level labels. */
const celda = (c: Element): string => {
  const partes = [...c.querySelectorAll('li, td > span:not(.registro-id)')].map((p) => p.textContent!);
  return partes.length > 0 ? partes.join(' | ') : c.textContent!;
};
const filas = (): string[][] => [...dialogo().querySelectorAll('tbody tr')].map((tr) => [...tr.children].map(celda));
const fila = (nombre: string): string[] => filas().find((f) => f[0] === nombre)!;
const boton = (texto: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto)!;
const trDe = (nombre: string): Element => [...dialogo().querySelectorAll('tbody tr')].find((tr) => tr.children[0]!.textContent === nombre)!;
async function pulsar(elemento: HTMLElement): Promise<void> { await act(async () => { elemento.click(); }); }
async function esteProceso(): Promise<void> {
  await pulsar(dialogo().querySelectorAll<HTMLInputElement>('.registro-alcance input')[1]!);
}

describe('All risks', () => {
  it('lists the six risks by name with owner, controls, both assessments, date and uses', async () => {
    await montar(await riskHotelRepository());
    expect([...dialogo().querySelectorAll('thead th')].map((c) => c.textContent)).toEqual([R.riesgo, R.responsable, R.controles, R.inherente, R.residual, R.evaluado, R.usadoEn]);
    expect(filas().map((f) => f[0])).toEqual(['Archived records lost', 'Card fraud at the desk', 'Guest data leak', 'Lost key cards', 'No-show without deposit', 'Overbooking']);
    expect(fila('Overbooking')).toEqual(['Overbooking', 'Shift supervisor', 'Daily booking reconciliation', '12 · High | Likely × Moderate', '6 · Medium | Unlikely × Moderate', '2026-11-30', 'Check-in']);
    expect(fila('Card fraud at the desk').slice(2, 5)).toEqual(['Card tokenisation', '15 · High | Possible × Severe', R.sinEvaluar]);
    expect(fila('Lost key cards').slice(1, 4)).toEqual(['—', '—', `${R.fueraDeEscala} (6, 2)`]);
    expect(fila('Guest data leak').slice(2)).toEqual([`Card tokenisation | ${T.catalogo.noEnCatalogo(CONTROL_MISSING)}`, `${R.escalaAusente} (3, 3)`, R.escalaAusente, R.sinFecha, R.usoProceso('Billing')]);
    expect(fila('No-show without deposit').slice(3)).toEqual([R.sinEvaluar, R.sinEvaluar, R.sinFecha, R.sinUso]);
    expect(fila('Archived records lost').slice(4, 5)).toEqual([R.incompleta]);
  });

  it('every state, score and band is riskAssessment’s', async () => {
    const doc = await riskHotelRepository();
    await montar(doc);
    for (const risk of doc.catalog!.filter((o) => o.type === 'risk')) {
      const f = fila(risk.name);
      for (const [columna, base] of [[3, 'inherent'], [4, 'residual']] as const) {
        const at = riskAssessment(doc.catalog!, risk.id, base);
        const esperado = at.state === 'placed' ? `${at.score} · ${at.band} |` : at.state === 'not-assessed' ? R.sinEvaluar
          : at.state === 'scale-not-in-catalog' ? R.escalaAusente : at.reason === 'incomplete' ? R.incompleta : R.fueraDeEscala;
        expect(f[columna]!.startsWith(esperado), `${risk.name} ${base}: ${f[columna]}`).toBe(true);
      }
    }
  });

  it('a risk name opens it, a use goes to its element or process, and `constructor` is a risk like any other', async () => {
    const doc = await riskHotelRepository();
    let m = await montar(doc);
    await pulsar(boton('Overbooking'));
    expect(m.abrir).toHaveBeenLastCalledWith(OVERBOOKING);
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(m.boton);
    m = await montar(doc);
    await pulsar(boton('Archived records lost'));
    expect(m.abrir).toHaveBeenLastCalledWith(ARCHIVE_LOST);
    m = await montar(doc);
    await pulsar(boton('Archive', trDe('Archived records lost')));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'archive', element: 'Task_File', nombre: 'File documents' }, false);
    m = await montar(doc);
    await pulsar(boton('Check-out', trDe('Lost key cards')));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'check-out', element: 'Task_Close', nombre: 'Close the stay' }, false);
    m = await montar(doc);
    await pulsar(boton(R.usoProceso('Billing')));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'billing', element: '', nombre: '' }, true);
  });

  it('with Advanced on, names the id; in Spanish reads in Spanish', async () => {
    setLocale('es');
    await montar(await riskHotelRepository(), 'check-in', true);
    expect(fila(`Lost key cards${LOST_KEYS}`)[3]).toBe(`${ES.registroRiesgos.fueraDeEscala} (6, 2)`);
    expect(dialogo().querySelector('h2')!.textContent).toBe(ES.registroRiesgos.titulo);
  });

  it('a version 2 project has no risks, and says so', async () => {
    const v3 = hotelRepository([]);
    const { formatVersion: _f, catalog: _c, ...v2 } = v3;
    await montar(v2 as ProjectDocument);
    expect(dialogo().textContent).toContain(R.vacio);
    expect(dialogo().querySelector('table')).toBeNull();
  });

  it('exports the engine’s register workbook and risk sheet, as CSV with formula characters neutralised', async () => {
    const catalog = RISK_CATALOG.map((o): CatalogObject => (o.id === OVERBOOKING ? { ...o, name: '=1+1' } : o));
    const doc = await riskHotelRepository(catalog);
    const m = await montar(doc);
    await pulsar(boton(R.exportarCsv));
    expect(m.exportar).toHaveBeenLastCalledWith('csv', catalogTableCsv(catalogTable(doc, 'risk')).text);
    expect(m.exportar.mock.calls.at(-1)![1]).toContain("'=1+1");
    await pulsar(boton(R.exportarXlsx));
    await vi.waitFor(() => { expect(m.exportar.mock.calls.at(-1)![0]).toBe('xlsx'); });
    expect(Buffer.from(m.exportar.mock.calls.at(-1)![1] as Uint8Array).equals(Buffer.from((await riskRegisterWorkbook(doc, 'en')).bytes))).toBe(true);
    expect(m.leer).toHaveBeenCalledTimes(1);
  });

  it('draws thousands of rows and uses in steps', async () => {
    const muchos = Array.from({ length: FILAS_POR_TANDA + 5 }, (_, i): CatalogObject => ({ type: 'risk', id: `risk-n${i}`, name: `R ${String(i).padStart(4, '0')}`, revision: 1 }));
    const doc = await riskHotelRepository([...RISK_CATALOG, ...muchos]);
    await montar(doc);
    expect(filas()).toHaveLength(FILAS_POR_TANDA);
    const mas = boton(R.mas(FILAS_POR_TANDA, muchos.length + 6));
    mas.focus();
    await pulsar(mas);
    expect(filas()).toHaveLength(muchos.length + 6);
    // The button is gone: the first new row has the focus.
    expect(mas.isConnected).toBe(false);
    expect(document.activeElement).toBe(dialogo().querySelectorAll('tbody tr')[FILAS_POR_TANDA]!.querySelector('button'));
  });

  it('draws at most twenty uses of one risk until asked for more, naming each element of a repeated process', async () => {
    const doc = await riskHotelRepository();
    const [primero, ...resto] = processesOf(doc);
    const tareas = Array.from({ length: USOS_VISIBLES + 1 }, (_, i) => `<bpmn:task id="Extra_${i}" name="Step ${i}" />`).join('');
    let xml = primero!.model.xml.replace('</bpmn:process>', `${tareas}</bpmn:process>`);
    for (let i = 0; i <= USOS_VISIBLES; i++) xml = await annotateElement(xml, `Extra_${i}`, { refs: { riskRef: [CARD_FRAUD] } });
    await montar(withProcesses(doc, [{ ...primero!, model: { ...primero!.model, xml } }, ...resto], { repository: true }));
    const usos = () => trDe('Card fraud at the desk').querySelectorAll('li button');
    expect(usos()).toHaveLength(USOS_VISIBLES);
    expect(usos()[0]!.textContent).toBe('Check-in — Take payment');
    const mas = boton(R.masUsos(USOS_VISIBLES, USOS_VISIBLES + 2));
    mas.focus();
    await pulsar(mas);
    expect(usos()).toHaveLength(USOS_VISIBLES + 2);
    expect(document.activeElement).toBe(usos()[USOS_VISIBLES]);
  });

  it('a process that cannot be read is named, and the others are still listed', async () => {
    const doc = await riskHotelRepository();
    const procesos = processesOf(doc).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<not-bpmn' } } : p));
    await montar(withProcesses(doc, procesos, { repository: true }));
    const avisos = [...dialogo().querySelectorAll('.catalogo-error')].map((p) => p.textContent!);
    expect(avisos).toHaveLength(1);
    // One line, not the parser's four.
    expect(avisos[0]).toBe(R.ilegible('Billing', 'unparsable content <not-bpmn detected'));
    expect(filas()).toHaveLength(6);
    expect(fila('Overbooking')[6]).toBe('Check-in');
  });
});

describe('This process', () => {
  it('shows processRegister of the canvas process: the process first, then its elements', async () => {
    const doc = await riskHotelRepository();
    const m = await montar(doc);
    await esteProceso();
    const id = processesOf(doc)[0]!.id!;
    const registro = await processRegister(doc, await usageIndex(doc), id);
    const nombres = (refs: readonly { name?: string; id: string }[]): string => (refs.length === 0 ? '—' : refs.map((r) => r.name ?? r.id).join(' | '));
    expect(filas()).toEqual([
      [R.elProceso, nombres(registro.processLevel.risks), nombres(registro.processLevel.controls)],
      ...registro.elements.map((e) => [e.name, nombres(e.risks), nombres(e.controls)]),
    ]);
    expect(filas()).toEqual([
      [R.elProceso, '—', 'Daily booking reconciliation'],
      ['Verify booking', 'Overbooking', 'Deposit check at booking'],
      ['Take payment', 'Card fraud at the desk', 'Card tokenisation'],
    ]);
    await pulsar(boton('Take payment'));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'check-in', element: 'Task_Payment', nombre: 'Take payment' }, false);
  });

  it('shows a hand-typed reference as not in the catalog', async () => {
    await montar(await riskHotelRepository(), 'billing');
    await esteProceso();
    expect(filas().map((f) => f[1])).toEqual(['Guest data leak', T.catalogo.noEnCatalogo('risk-legacy')]);
  });

  it('counts the references of a pool for the process, and selects the pool from there', async () => {
    const doc = await riskHotelRepository();
    const [primero, ...resto] = processesOf(doc);
    let xml = primero!.model.xml.replace(/(<bpmn:process id="Process_CheckIn")/, '<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" name="Hotel" processRef="Process_CheckIn" /></bpmn:collaboration>$1');
    xml = await annotateElement(xml, 'Pool_1', { refs: { riskRef: [LOST_KEYS], controlRef: [KEY_CARD_AUDIT] } });
    const m = await montar(withProcesses(doc, [{ ...primero!, model: { ...primero!.model, xml } }, ...resto], { repository: true }));
    await esteProceso();
    expect(filas()[0]).toEqual([R.elProceso, 'Lost key cards', 'Daily booking reconciliation | Key card audit']);
    expect(filas().map((f) => f[0])).not.toContain('Hotel');
    await pulsar(dialogo().querySelectorAll<HTMLInputElement>('.registro-alcance input')[0]!);
    await pulsar(boton(R.usoProceso('Check-in'), trDe('Lost key cards')));
    expect(m.ir).toHaveBeenLastCalledWith({ slug: 'check-in', element: 'Pool_1', nombre: 'Pool_1' }, false);
  });

  it('an empty reference row, added in the panel and not filled in, is not a row of the register', async () => {
    const doc = hotelRepository(RISK_CATALOG);
    const [primero, ...resto] = processesOf(doc);
    const xml = await annotateElement(primero!.model.xml, 'Task_Greet', { refs: { riskRef: ['x'] } });
    await montar(withProcesses(doc, [{ ...primero!, model: { ...primero!.model, xml: xml.replace('ref="x"', 'ref=""') } }, ...resto], { repository: true }));
    await esteProceso();
    expect(dialogo().textContent).toContain(R.vacioProceso);
  });

  it('a process without risks or controls says so', async () => {
    await montar(hotelRepository(RISK_CATALOG));
    await esteProceso();
    expect(dialogo().textContent).toContain(R.vacioProceso);
  });
});
