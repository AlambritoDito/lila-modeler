// @vitest-environment jsdom
/**
 * The textual view (#826): `TextualView` over the "Hotel tables" fixture of #820/#821. The texts and
 * the order are the engine's (`repositoryElementTable`); what is checked here is what the view makes
 * of them: blocks, lines from the rows' arrays, details, `Next` and `Calls` navigation with its back
 * stack, unreadable processes, DOM ids, and text as data. The shell's side is `App.test.tsx`.
 */
import { decodeLila, encodeLila } from '../../../packages/engine/test/project/fixtures/lila-v1.js';
import { processesOf, raciView, type ProcessDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_IN_XML, GHOST_DOC, hotelTables, hotelTablesIds, PMS, TABLES_CATALOG } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { setLocale } from './i18n';
import { TextualView } from './TextualView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

async function montar(documento: ProjectDocument, enLienzo = 'check-in') {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const ir = vi.fn<(destino: { slug: string; element: string }) => void>();
  const cerrado = vi.fn<() => void>();
  const leer = vi.fn(async () => ({ documento, enLienzo }));
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <TextualView leer={leer} onIr={ir} onCerrar={() => { cerrado(); setAbierto(false); }} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await leido();
  return { ir, cerrado, leer };
}

const dialogo = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog.texto');
/** Waits, inside `act`, until the process on top is drawn (blocks, an unreadable message or the empty note). */
async function leido(): Promise<void> {
  await act(async () => { await vi.waitFor(() => { expect(dialogo()!.querySelector('[role="status"].catalogo-vacio')).toBeNull(); }); });
}
const titulo = (): string => dialogo()!.querySelector('h2')!.textContent!;
const encabezados = (): string[] => [...dialogo()!.querySelectorAll('article h3')].map((h) => h.textContent!);
const bloque = (nombre: string): HTMLElement => [...dialogo()!.querySelectorAll<HTMLElement>('article')].find((a) => a.querySelector('h3')!.textContent === nombre)!;
const lineas = (nombre: string): string[] => [...bloque(nombre).querySelectorAll('li')].map((li) => li.textContent!);
const enlace = (nombre: string, texto: string): HTMLButtonElement =>
  [...bloque(nombre).querySelectorAll<HTMLButtonElement>('li button')].find((b) => b.textContent === texto)!;
async function pulsar(b: HTMLElement): Promise<void> { await act(async () => { b.click(); }); }
async function boton(texto: string): Promise<void> {
  await pulsar([...dialogo()!.querySelectorAll<HTMLButtonElement>('header button')].find((b) => b.textContent === texto)!);
}

/** `doc` with one process's model replaced. */
function conModelo(doc: ProjectDocument, slug: string, cambiar: (xml: string) => string): ProjectDocument {
  if (processesOf(doc)[0]!.slug === slug) return { ...doc, model: { ...doc.model, xml: cambiar(doc.model.xml) } };
  return { ...doc, processes: (doc.processes ?? []).map((p): ProcessDocument => (p.slug !== slug ? p : { ...p, model: { ...p.model, xml: cambiar(p.model.xml) } })) };
}

describe('the textual view of Check-in', () => {
  it('shows the six blocks in flow order, under the process name', async () => {
    await montar(hotelTables());
    expect(titulo()).toBe('Check-in');
    expect(encabezados()).toEqual(['Guest arrives', 'Greet guest', 'Verify booking', 'Take payment', 'Bill the stay', 'Guest checked in']);
    // Real headings: the process an h2 (the dialog's name), each element an h3 holding a button.
    expect(document.getElementById(dialogo()!.getAttribute('aria-labelledby')!)!.tagName).toBe('H2');
    expect([...dialogo()!.querySelectorAll('article h3 > button')]).toHaveLength(6);
    expect(lineas('Guest arrives')).toEqual(['Start event · Reception desk', 'Next: Greet guest']);
  });

  it('Take payment: responsibilities expanded, systems and outputs by name, the unresolved document marked', async () => {
    await montar(hotelTables());
    expect(lineas('Take payment')).toEqual([
      'Task · Cashier',
      'Responsible: Billing clerk; Informed: Auditor',
      // The `constructor` id (#762) reads as its name.
      'Systems: Key card encoder, Property management system',
      `Documents: [${GHOST_DOC}]`,
      'Outputs: Invoice template',
      'Next: Bill the stay',
    ]);
    const marca = bloque('Take payment').querySelector('.no-en-catalogo')!;
    expect([marca.textContent, marca.getAttribute('title')]).toEqual([`[${GHOST_DOC}]`, T.catalogo.noEnCatalogo(GHOST_DOC)]);
    expect(bloque('Take payment').querySelectorAll('.no-en-catalogo')).toHaveLength(1);
  });

  it('details: off by default, on shows the documentation', async () => {
    await montar(hotelTables());
    const casilla = dialogo()!.querySelector<HTMLInputElement>('header input[type="checkbox"]')!;
    expect([casilla.checked, casilla.closest('label')!.textContent]).toEqual([false, T.texto.detalles]);
    expect(bloque('Greet guest').textContent).not.toContain('Welcome the guest');
    await pulsar(casilla);
    expect(lineas('Greet guest')).toContain('Documentation: Welcome the guest and ask for the booking reference.');
  });

  it('Next moves the focus to the target block; the end event has no Next', async () => {
    await montar(hotelTables());
    await pulsar(enlace('Greet guest', 'Verify booking'));
    expect(bloque('Verify booking').contains(document.activeElement)).toBe(true);
    expect(lineas('Guest checked in')).toEqual(['End event · Cashier']);
  });

  it('a click on a heading closes the view and goes to the element', async () => {
    const { ir, cerrado } = await montar(hotelTables());
    await pulsar(bloque('Take payment').querySelector('h3 button')!);
    expect(ir).toHaveBeenCalledWith({ slug: 'check-in', element: 'Task_Payment' });
    expect(cerrado).toHaveBeenCalledTimes(1);
    expect(dialogo()).toBeNull();
  });

  it('Esc closes and gives the focus back', async () => {
    const antes = document.createElement('button');
    document.body.append(antes);
    antes.focus();
    const { cerrado, leer } = await montar(hotelTables());
    expect(dialogo()!.contains(document.activeElement)).toBe(true);
    await act(async () => { dialogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(cerrado).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(antes);
    // Read once: the view asks for the document and writes nothing back.
    expect(leer).toHaveBeenCalledTimes(1);
  });
});

describe('calls', () => {
  it('Calls: Billing switches the view in place; Back to Check-in returns with the focus on Bill the stay', async () => {
    await montar(hotelTables());
    expect(lineas('Bill the stay')).toContain('Calls: Billing');
    await pulsar(enlace('Bill the stay', 'Billing'));
    await leido();
    expect(titulo()).toBe('Billing');
    expect(encabezados()).toEqual(['Start_1', 'Issue invoice', 'Archive papers', 'End_1']);
    expect(document.activeElement).toBe(dialogo()!.querySelector('h2'));
    await boton('Back to Check-in');
    expect(titulo()).toBe('Check-in');
    expect(document.activeElement).toBe(bloque('Bill the stay'));
    expect([...dialogo()!.querySelectorAll('header button')].map((b) => b.textContent)).toEqual([T.texto.cerrar]);
  });

  it('a cycle billing → archive → billing can be followed three times and back three times', async () => {
    // `Call_Back`: Archive calls Billing again.
    const doc = conModelo(hotelTables(), 'archive', (xml) => xml.replace(
      '<bpmn:endEvent id="End_1">',
      '<bpmn:callActivity id="Call_Back" name="Back to billing" calledElement="Process_Billing" /><bpmn:endEvent id="End_1">',
    ));
    await montar(doc, 'billing');
    const ida = [['Archive papers', 'Archive', 'Archive'], ['Back to billing', 'Billing', 'Billing'], ['Archive papers', 'Archive', 'Archive']] as const;
    for (const [elemento, destino, esperado] of ida) {
      await pulsar(enlace(elemento, destino));
      await leido();
      expect(titulo()).toBe(esperado);
    }
    for (const [volver, titular, foco] of [['Back to Billing', 'Billing', 'Archive papers'], ['Back to Archive', 'Archive', 'Back to billing'], ['Back to Billing', 'Billing', 'Archive papers']] as const) {
      await boton(volver);
      expect(titulo()).toBe(titular);
      expect(document.activeElement).toBe(bloque(foco));
    }
    expect([...dialogo()!.querySelectorAll('header button')].map((b) => b.textContent)).toEqual([T.texto.cerrar]);
  });

  it('a call to nothing reads Calls: [Process_Missing], disabled', async () => {
    await montar(hotelTables(), 'check-out');
    expect(lineas('Notify partner')).toContain('Calls: [Process_Missing]');
    expect(enlace('Notify partner', '[Process_Missing]').disabled).toBe(true);
  });
});

describe('the engine’s rows as text', () => {
  it('a gateway: named flows and the default marked', async () => {
    const doc = conModelo(hotelTables(), 'check-in', () => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x">
  <bpmn:process id="Process_CheckIn" isExecutable="false">
    <bpmn:startEvent id="S" name="Start" />
    <bpmn:exclusiveGateway id="G" name="Approved?" default="F_No" />
    <bpmn:task id="Approve" name="Approve" />
    <bpmn:task id="Reject" name="Reject" />
    <bpmn:endEvent id="E" name="End" />
    <bpmn:sequenceFlow id="F_1" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="F_Yes" name="Yes" sourceRef="G" targetRef="Approve" />
    <bpmn:sequenceFlow id="F_No" name="No" sourceRef="G" targetRef="Reject" />
    <bpmn:sequenceFlow id="F_2" sourceRef="Approve" targetRef="E" />
    <bpmn:sequenceFlow id="F_3" sourceRef="Reject" targetRef="E" />
  </bpmn:process>
</bpmn:definitions>`);
    await montar(doc);
    expect(lineas('Approved?')).toEqual(['Exclusive gateway (XOR)', 'Next: Yes → Approve; No → Reject (default)']);
    await pulsar(enlace('Approved?', 'No → Reject (default)'));
    expect(document.activeElement).toBe(bloque('Reject'));
  });

  it('a name with "; " is one name: the lines come from the rows’ arrays', async () => {
    const doc = { ...hotelTables(), catalog: TABLES_CATALOG.map((o) => (o.id === PMS ? { ...o, name: 'Desk; front' } : o)) };
    await montar(doc);
    expect(lineas('Verify booking')).toContain('Systems: Desk; front');
    expect(bloque('Verify booking').querySelectorAll('li:nth-child(3) > span')).toHaveLength(1);
  });

  it('the ids variant (#762): Archive shows raciView’s message; block DOM ids are encodeURIComponent forms', async () => {
    const doc = hotelTablesIds();
    const esperado = (await raciView(doc, { processes: ['archive'] })).unreadable[0]!;
    await montar(doc, 'archive');
    expect(dialogo()!.querySelector('.catalogo-error')!.textContent).toBe(T.raci.ilegible(esperado.name, esperado.message));
    expect(dialogo()!.querySelectorAll('article')).toHaveLength(0);
    for (const raw of ['__proto__', 'toString']) expect(document.getElementById(raw)).toBeNull();

    // A readable process: each block's id is the view's prefix plus `encodeURIComponent` of the
    // element id, never the raw id. (A readable id is an XML name of ASCII letters, digits, `_-.`,
    // which `encodeURIComponent` keeps as is: the engine reports any other id as unreadable.)
    await act(async () => { dialogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await montar(hotelTables());
    const ids = [...dialogo()!.querySelectorAll('article')].map((a) => a.id);
    const elementos = ['Start_1', 'Task_Greet', 'Task_Verify', 'Task_Payment', 'Call_Bill', 'End_1'];
    const prefijo = ids[0]!.slice(0, -'Start_1'.length);
    expect(prefijo).not.toBe('');
    expect(ids).toEqual(elementos.map((e) => `${prefijo}${encodeURIComponent(e)}`));
    for (const e of elementos) expect(document.getElementById(e)).toBeNull();
  });

  it('a version 1 project: its single process reads as text, references as their ids, unmarked', async () => {
    const tablas = hotelTables();
    const v1 = decodeLila(encodeLila({ version: 1, id: tablas.id, name: 'Hotel', model: tablas.model, scenarios: {}, scenarioRevisions: {}, runs: [] }));
    await montar(v1, processesOf(v1)[0]!.slug);
    expect(titulo()).toBe('Hotel');
    expect(encabezados()).toHaveLength(6);
    expect(lineas('Take payment')).toContain(`Systems: constructor, ${PMS}`);
    expect(lineas('Take payment')).toContain(`Documents: ${GHOST_DOC}`);
    expect(dialogo()!.querySelectorAll('.no-en-catalogo')).toHaveLength(0);
  });

  it('text is data: markup, entities, quotes, line breaks, RTL and emoji render as text; the process documentation is shown', async () => {
    const nombre = '<b>Pay</b> & "settle" مرحبا 🛎️';
    const doc = conModelo(hotelTables(), 'check-in', (xml) => xml
      .replace('name="Take payment"', 'name="&lt;b&gt;Pay&lt;/b&gt; &amp; &quot;settle&quot; مرحبا 🛎️"')
      .replace('<bpmn:laneSet', '<bpmn:documentation>Line one &lt;i&gt;\nLine two</bpmn:documentation><bpmn:laneSet')
      .replace('ask for the booking reference.', 'ask for the &lt;script&gt;\nbooking reference.'));
    await montar(doc);
    expect(encabezados()).toContain(nombre);
    expect(dialogo()!.querySelector('b, i, script')).toBeNull();
    const cabecera = dialogo()!.querySelector('.texto-cuerpo > .texto-documentacion')!;
    expect(cabecera.textContent).toBe('Line one <i>\nLine two');
    await pulsar(dialogo()!.querySelector<HTMLInputElement>('header input[type="checkbox"]')!);
    expect(lineas('Greet guest')).toContain('Documentation: Welcome the guest and ask for the <script>\nbooking reference.');
    expect(lineas('Verify booking')).toContain(`Next: ${nombre}`);
  });

  it('in Spanish', async () => {
    setLocale('es');
    await montar(hotelTables());
    expect(lineas('Take payment').slice(0, 2)).toEqual(['Tarea · Cashier', 'Responsable: Billing clerk; Informado: Auditor']);
    expect(lineas('Bill the stay')).toContain(`${ES.texto.llama}: Billing`);
  });

  it('a 700-element process opens whole (jsdom; not a browser number)', async () => {
    const n = 700;
    const tareas = Array.from({ length: n - 2 }, (_, i) => `<bpmn:task id="T${i}" name="Step ${i}" />`).join('');
    const ids = ['S', ...Array.from({ length: n - 2 }, (_, i) => `T${i}`), 'E'];
    const flujos = ids.slice(1).map((id, i) => `<bpmn:sequenceFlow id="F${i}" sourceRef="${ids[i]}" targetRef="${id}" />`).join('');
    const doc = conModelo(hotelTables(), 'check-in', () => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="x"><bpmn:process id="P" isExecutable="false">
<bpmn:startEvent id="S" name="Start" />${tareas}<bpmn:endEvent id="E" name="End" />${flujos}</bpmn:process></bpmn:definitions>`);
    await montar(doc);
    expect(dialogo()!.querySelectorAll('article')).toHaveLength(n);
    await pulsar(enlace('Step 400', 'Step 401'));
    expect(document.activeElement).toBe(bloque('Step 401'));
  });
});
