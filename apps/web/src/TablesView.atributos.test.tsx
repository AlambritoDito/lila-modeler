// @vitest-environment jsdom
/**
 * #812: the extended attributes of the canvas process (#509) as columns of the `Elements` tab. The
 * harness is #810's (`TablesView.elementos.test.tsx`): a real headless bpmn-js canvas with Lila's
 * batch module, `leer` exporting it live, `lienzo` with its revision. The fixture is #820's "Hotel
 * tables" with the attribute definitions of the issue written on Check-in (`Collab_1`) and Verify
 * booking holding `Channel = Desk`, `Target minutes = 8`.
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { annotateElement, annotateElements, readAnnotations, writeAttributeDefinitions, type AttributeDefinition, type AttributeValue } from '@lila-modeler/engine/bpmn';
import { layoutMissingDiagram } from '@lila-modeler/engine/edit';
import { elementTableCsv, processesOf, repositoryElementTable, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { CHECK_IN_XML, hotelTables, hotelTablesIds } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { guardarDefiniciones, leerDefiniciones } from './atributos';
import { guardadoRetenido, hayBorradorPendiente } from './edicionEnCurso';
import { setLocale } from './i18n';
import { moduloLote, type LilaLote } from './lote';
import { finalizarExportacion, prepararImportacionTransaccional } from './modelerXml';
import type { ElementoLienzo, Escritor } from './PropertiesPanel';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';
import { TablesView, type LienzoTabla } from './TablesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  class Matriz {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    multiply(): Matriz { return this; }
    inverse(): Matriz { return this; }
    translate(): Matriz { return this; }
    scale(): Matriz { return this; }
    rotate(): Matriz { return this; }
  }
  class Transformacion { matrix = new Matriz(); setMatrix(m: Matriz): void { this.matrix = m; } setTranslate(): void {} setScale(): void {} setRotate(): void {} }
  const lista = () => {
    const items: Transformacion[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transformacion) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transformacion) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => items[0] ?? null,
      createSVGTransformFromMatrix: (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; },
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matriz;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', { configurable: true, get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: lista() }); } });
  proto['getBBox'] = function getBBox(this: Element) { return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 }; };
  proto['getComputedTextLength'] = function getComputedTextLength(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matriz();
  proto['createSVGMatrix'] = () => new Matriz();
  proto['createSVGTransform'] = () => new Transformacion();
  proto['createSVGTransformFromMatrix'] = (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; };
});

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); localStorage.clear(); });

/** `doc` with the model of `slug` replaced by `xml`. */
function conXml(doc: ProjectDocument, slug: string, xml: string): ProjectDocument {
  const procesos = processesOf(doc).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml } } : p));
  return doc.processes === undefined && procesos.length === 1 ? { ...doc, model: procesos[0]!.model } : withProcesses(doc, procesos);
}

interface CommandStack { undo(): void; redo(): void; canUndo(): boolean; canRedo(): boolean; _stack: { id: number }[] }
/** The undo steps on the stack: diagram-js keeps a command's nested ones under its id. */
const pasos = (pila: CommandStack): number => new Set(pila._stack.map((a) => a.id)).size;

/** The canvas (`slug` of `doc`, laid out and imported as the app imports it) and the view over it. */
const exportado = vi.fn();
const alTexto = vi.fn();
async function montar(doc: ProjectDocument, { slug = 'check-in', mostrarIds = false, transformar = (x: string) => x, leido }: {
  slug?: string; mostrarIds?: boolean; transformar?: (xml: string) => string; leido?: ProjectDocument;
} = {}) {
  exportado.mockReset();
  alTexto.mockReset();
  const fuente = processesOf(doc).find((p) => p.slug === slug)!.model.xml;
  const container = document.createElement('div');
  document.body.append(container);
  const modeler = new Modeler({ container, moddleExtensions: { lila }, additionalModules: [moduloLote] });
  // jsdom's stubbed text measuring never settles the external label of a named event: the canvas
  // holds its events unnamed (no test reads an event row).
  const dibujado = transformar((await layoutMissingDiagram(fuente)) ?? fuente).replace(/(<bpmn:(?:startEvent|endEvent|intermediateCatchEvent|intermediateThrowEvent|boundaryEvent)\b[^>]*?) name="[^"]*"/g, '$1');
  const { originalIds } = await prepararImportacionTransaccional(dibujado, () => modeler);
  const registro = modeler.get<{ get(id: string): ElementoLienzo | undefined }>('elementRegistry');
  const pila = modeler.get<CommandStack>('commandStack');
  const exportar = async (): Promise<string> => finalizarExportacion((await modeler.saveXML({ format: true })).xml ?? '', originalIds);
  const estado = { revision: 0, lecturas: 0, documento: doc, falla: false, enLienzo: slug };
  modeler.get<{ on(e: string, f: () => void): void }>('eventBus').on('commandStack.changed', () => { estado.revision += 1; });
  const leer = async () => {
    estado.lecturas += 1;
    if (estado.falla) throw new Error('crossed');
    estado.documento = leido ?? conXml(doc, slug, await exportar());
    // Another process on the canvas, the one read first gone: here, the same drawing under another slug.
    if (estado.enLienzo !== slug) estado.documento = withProcesses(doc, processesOf(estado.documento).filter((p) => p.slug === slug).map((p) => ({ ...p, slug: estado.enLienzo })));
    return { documento: estado.documento, enLienzo: estado.enLienzo };
  };
  const elemento = (id: string): ElementoLienzo | undefined => registro.get(id) ?? (() => {
    const interno = [...originalIds].find(([, original]) => original === id)?.[0];
    return interno === undefined ? undefined : registro.get(interno);
  })();
  const escritor = (): Escritor => ({
    modeling: modeler.get('modeling'), bpmnFactory: modeler.get('bpmnFactory'), lote: modeler.get<LilaLote>('lilaLote').ejecutar,
  });
  let fijarCatalogo: (doc: ProjectDocument) => void = () => {};
  let recargar: (ocupado: boolean) => void = () => {};
  function Arnes(): React.JSX.Element {
    const [revision, setRevision] = useState(0);
    const [catalogo, setCatalogo] = useState(doc.catalog);
    fijarCatalogo = (d) => setCatalogo(d.catalog);
    const [carga, setCarga] = useState(0);
    const [ocupado, setOcupado] = useState(false);
    recargar = (o) => { setOcupado(o); setCarga((n) => n + 1); };
    useEffect(() => {
      const bus = modeler.get<{ on(e: string, f: () => void): void; off(e: string, f: () => void): void }>('eventBus');
      const subir = (): void => { setRevision((r) => r + 1); };
      bus.on('commandStack.changed', subir);
      return () => bus.off('commandStack.changed', subir);
    }, []);
    const lienzo: LienzoTabla = {
      revision, carga, ocupado, elemento, escritor,
      deshacer: () => { const a = estado.revision; if (pila.canUndo()) pila.undo(); return estado.revision !== a; },
      rehacer: () => { const a = estado.revision; if (pila.canRedo()) pila.redo(); return estado.revision !== a; },
    };
    return <TablesView leer={leer} mostrarIds={mostrarIds} catalogo={catalogo} lienzo={lienzo}
      onExportar={exportado} onAbrirObjeto={() => {}} onIr={() => {}} onLeerComoTexto={alTexto} onImportar={async () => null} onEditarCatalogo={async () => null} onCerrar={() => {}} />;
  }
  const div = document.createElement('div');
  document.body.append(div);
  const raiz = createRoot(div);
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); modeler.destroy(); container.remove(); div.remove(); });
  await esperar(() => { expect(dialogo().querySelector('[role="tab"]')).not.toBeNull(); });
  return {
    modeler, pila, estado, exportar, elemento, container,
    /** A second value of `ref` the table has not read, as a reload brings it: no command, no revision. */
    otroValor: (id: string, ref: string, value: string) => {
      const ext = elemento(id)!.businessObject.extensionElements as { values: unknown[] };
      ext.values.push(Object.assign(modeler.get<Escritor['bpmnFactory']>('bpmnFactory').create('lila:AttributeValue', { ref, value }), { $parent: ext }));
    },
    /** A canvas load; `ocupado`: the file operation goes on, so its rows are not read yet. */
    recargar: async (ocupado = false) => { await act(async () => { recargar(ocupado); }); },
    catalogo: async (d: ProjectDocument) => { await act(async () => { fijarCatalogo(d); }); },
  };
}

async function esperar(comprobar: () => void): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    comprobar();
  }, { timeout: 5000 });
}
const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.tablas')!;
const cabeceras = (): string[] => [...dialogo().querySelectorAll('thead th')].map((th) => th.querySelector('.tabla-orden')?.firstChild?.textContent ?? th.textContent!);
const filas = (): HTMLElement[] => [...dialogo().querySelectorAll<HTMLElement>('tbody tr[data-fila]')];
function celda(fila: string, columna: string): HTMLElement {
  const i = cabeceras().indexOf(columna);
  const tr = filas().find((r) => r.querySelector('th')?.textContent === fila);
  if (tr === undefined || i < 0) throw new Error(`no cell ${fila} / ${columna}`);
  return tr.children[i] as HTMLElement;
}
async function elementos(alcance: 'proceso' | 'todos' = 'proceso'): Promise<void> {
  const tab = [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === T.tablas.elementos || b.textContent === ES.tablas.elementos)!;
  await act(async () => { tab.click(); });
  if (alcance === 'todos') {
    const radio = [...dialogo().querySelectorAll<HTMLLabelElement>('.raci-alcance label')].find((l) => l.textContent === T.raci.todos)!.querySelector('input')!;
    await act(async () => { radio.click(); });
  }
  await esperar(() => { expect(dialogo().querySelector('[aria-label="Elements"] tbody, [aria-label="Elementos"] tbody')).not.toBeNull(); });
}
const tecla = async (el: Element, key: string, extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => { el.dispatchEvent(e); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
  // A commit reads the canvas process again before it answers.
  if (dialogo().querySelector('[aria-busy="true"]') !== null) await esperar(() => { expect(dialogo().querySelector('[aria-busy="true"]')).toBeNull(); });
  return e;
};
const editor = (): HTMLInputElement | HTMLTextAreaElement | null => dialogo().querySelector('.tabla-editor');
const anuncio = (): string => dialogo().querySelector('.tabla-anuncio')!.textContent!.replace(/\u00a0$/, '');
const rechazo = (): string | null => dialogo().querySelector('.tabla-rechazo')?.textContent ?? null;
const opciones = (): string[] => [...dialogo().querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent!);
const elegidas = (): string[] => [...dialogo().querySelectorAll('[role="listbox"] [role="option"][aria-selected="true"]')].map((o) => o.textContent!);
const razon = (c: Element): string | null => {
  const ids = c.getAttribute('aria-describedby');
  return ids === null ? null : ids.split(' ').map((i) => document.getElementById(i)!.textContent).join(' | ');
};
async function escribir(campo: HTMLInputElement | HTMLTextAreaElement, texto: string): Promise<void> {
  const proto = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function enfocar(c: HTMLElement): Promise<void> { await act(async () => { c.focus(); }); }
/** F2, the text typed, Enter. */
async function editarCelda(fila: string, columna: string, texto: string): Promise<void> {
  const c = celda(fila, columna);
  await enfocar(c);
  await tecla(c, 'F2');
  await escribir(editor()!, texto);
  await tecla(editor()!, 'Enter');
}
/** F2 on a list companion, then each name typed and toggled with Enter, then Enter to commit. */
async function elegir(fila: string, columna: string, ...nombres: string[]): Promise<void> {
  const c = celda(fila, columna);
  await enfocar(c);
  await tecla(c, 'F2');
  expect(editor()!.getAttribute('role')).toBe('combobox');
  for (const nombre of nombres) {
    await escribir(editor()!, nombre);
    await tecla(editor()!, 'Enter');
  }
  await tecla(editor()!, 'Enter');
}
const anotaciones = async (xml: string, id: string) => (await readAnnotations(xml))[id];
const deshacer = async (extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => tecla(document.activeElement!, 'z', { metaKey: true, ...extra });


async function seleccionar(desde: HTMLElement, hasta: HTMLElement): Promise<void> {
  await act(async () => { desde.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); desde.focus(); });
  await act(async () => { hasta.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true, button: 0 })); });
}
/** A `paste` on the focused element carrying `texto` as text/plain. */
async function pegar(texto: string): Promise<void> {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? texto : ''), setData: () => {} } });
  await act(async () => { document.activeElement!.dispatchEvent(e); });
  await esperar(() => { expect(dialogo().querySelector('[aria-busy="true"]')).toBeNull(); });
}
async function copiar(): Promise<string> {
  let dato = '';
  const e = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: () => dato, setData: (_t: string, v: string) => { dato = v; } } });
  await act(async () => { document.activeElement!.dispatchEvent(e); });
  return dato;
}
const lista = (): string[] => [...dialogo().querySelectorAll('.tabla-rechazos li')].map((li) => li.textContent!);

const DEFINICIONES: AttributeDefinition[] = [
  { id: 'Attr_cost', name: 'Cost centre', type: 'text', appliesTo: 'task' },
  { id: 'Attr_minutes', name: 'Target minutes', type: 'number', appliesTo: 'task', default: '5' },
  { id: 'Attr_review', name: 'Next review', type: 'date', appliesTo: 'task' },
  { id: 'Attr_channel', name: 'Channel', type: 'list', appliesTo: 'task', options: ['Desk', 'Phone', 'Online'] },
  { id: 'Attr_trigger', name: 'Trigger note', type: 'text', appliesTo: 'event' },
];
const VERIFY: AttributeValue[] = [{ ref: 'Attr_channel', value: 'Desk' }, { ref: 'Attr_minutes', value: '8' }];
const ATRIBUTOS = ['Cost centre', 'Target minutes', 'Next review', 'Channel', 'Trigger note'];
async function checkIn(definiciones = DEFINICIONES, valores: Record<string, AttributeValue[]> = { Task_Verify: VERIFY }): Promise<string> {
  let xml = await writeAttributeDefinitions(CHECK_IN_XML, definiciones);
  for (const [id, attributes] of Object.entries(valores)) xml = await annotateElement(xml, id, { attributes });
  return xml;
}
async function fixture(definiciones = DEFINICIONES, valores?: Record<string, AttributeValue[]>, doc = hotelTables()): Promise<ProjectDocument> {
  return conXml(doc, 'check-in', await checkIn(definiciones, valores));
}
const defecto = (c: Element): string | null => c.querySelector('.atributo-defecto')?.textContent ?? null;
/** The canvas's XML and its undo steps stay as they were, and nothing was announced. */
async function nada(m: Awaited<ReturnType<typeof montar>>, antes: string, pasosAntes = 0): Promise<void> {
  expect(await m.exportar()).toBe(antes);
  expect(pasos(m.pila)).toBe(pasosAntes);
  expect(anuncio()).toBe('');
}

describe('#812: one column per attribute definition of the canvas process', () => {
  it('the five columns follow Attributes; defaults muted, own values plain', async () => {
    await montar(await fixture());
    await elementos();
    const h = cabeceras();
    expect(h.slice(h.indexOf(T.tablas.encabezados.attributes) + 1)).toEqual(ATRIBUTOS);
    expect(defecto(celda('Greet guest', 'Target minutes'))).toBe(`5 (${T.tabla.porDefecto})`);
    expect(defecto(celda('Take payment', 'Target minutes'))).toBe(`5 (${T.tabla.porDefecto})`);
    expect(celda('Verify booking', 'Target minutes').textContent).toBe('8');
    expect(defecto(celda('Verify booking', 'Target minutes'))).toBeNull();
    expect(celda('Verify booking', 'Channel').textContent).toBe('Desk');
    // Listed in the column chooser, shown by default.
    const chooser = [...dialogo().querySelectorAll('.tabla-columnas label')].map((l) => l.textContent);
    for (const a of ATRIBUTOS) expect(chooser).toContain(a);
  });

  it('greys the cells of other element types, read-only, with the reason', async () => {
    await montar(await fixture());
    await elementos();
    const gris = (fila: string, columna: string, razonEsperada: string): void => {
      const c = celda(fila, columna);
      expect(c.classList.contains('no-aplica')).toBe(true);
      expect(c.getAttribute('aria-readonly')).toBe('true');
      expect(razon(c)).toBe(razonEsperada);
    };
    for (const fila of ['Greet guest', 'Verify booking', 'Take payment']) gris(fila, 'Trigger note', 'Does not apply to task');
    gris('Bill the stay', 'Trigger note', 'Does not apply to sub-process');
    for (const columna of ATRIBUTOS.slice(0, 4)) {
      gris('Start_1', columna, 'Does not apply to event');
      gris('End_1', columna, 'Does not apply to event');
      gris('Bill the stay', columna, 'Does not apply to sub-process');
    }
    // A greyed cell shows no default either.
    expect(defecto(celda('Start_1', 'Target minutes'))).toBeNull();
    expect(celda('Greet guest', 'Target minutes').getAttribute('aria-readonly')).toBeNull();
  });

  it('Target minutes of Greet guest := 4.5 is one ⌘Z entry equal to annotateElements; 4,5 is refused with the number reason', async () => {
    const m = await montar(await fixture());
    await elementos();
    const antes = await m.exportar();
    await editarCelda('Greet guest', 'Target minutes', '4,5');
    expect(rechazo()).toBe(T.atributos.problemas.number);
    expect(await m.exportar()).toBe(antes);
    await escribir(editor()!, '4.5');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    expect(pasos(m.pila)).toBe(1);
    expect(anuncio()).toBe(T.tabla.guardado('Target minutes', 'Greet guest'));
    const xml = await m.exportar();
    expect((await readAnnotations(xml)).Task_Greet?.attributes).toEqual([{ ref: 'Attr_minutes', value: '4.5' }]);
    const oraculo = await annotateElements(antes, [{ elementId: 'Task_Greet', attributes: { Attr_minutes: '4.5' } }]);
    expect(await readAnnotations(xml)).toEqual(await readAnnotations(oraculo.xml));
    expect(celda('Greet guest', 'Target minutes').textContent).toBe('4.5');
  });

  it('Next review refuses 2026-02-30 and writes 2026-03-01; Channel refuses Email and writes Phone through its options', async () => {
    const m = await montar(await fixture());
    await elementos();
    await editarCelda('Take payment', 'Next review', '2026-02-30');
    expect(rechazo()).toBe(T.atributos.problemas.date);
    // The date picker is beside the text, and fills it.
    expect(dialogo().querySelector('.editando input[type="date"]')?.getAttribute('aria-label')).toBe(T.tabla.elegirFecha('Next review'));
    await escribir(editor()!, '2026-03-01');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    const c = celda('Greet guest', 'Channel');
    await enfocar(c);
    await tecla(c, 'F2');
    expect(editor()!.getAttribute('role')).toBe('combobox');
    expect(opciones()).toEqual([T.tabla.ninguno, 'Desk', 'Phone', 'Online']);
    await escribir(editor()!, 'Email');
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toBe(T.atributos.problemas.option);
    await escribir(editor()!, 'Pho');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    const a = await readAnnotations(await m.exportar());
    expect(a.Task_Payment?.attributes).toEqual([{ ref: 'Attr_review', value: '2026-03-01' }]);
    expect(a.Task_Greet?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Phone' }]);
    expect(pasos(m.pila)).toBe(2);
  });

  it('Clear on Verify booking’s Target minutes removes the value, the default shows muted, one ⌘Z brings 8 back', async () => {
    const m = await montar(await fixture());
    await elementos();
    const c = celda('Verify booking', 'Target minutes');
    await enfocar(c);
    await tecla(c, 'Delete');
    await esperar(() => { expect(defecto(celda('Verify booking', 'Target minutes'))).toBe(`5 (${T.tabla.porDefecto})`); });
    expect((await readAnnotations(await m.exportar())).Task_Verify?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Desk' }]);
    expect(pasos(m.pila)).toBe(1);
    await deshacer();
    await esperar(() => { expect(celda('Verify booking', 'Target minutes').textContent).toBe('8'); });
    expect((await readAnnotations(await m.exportar())).Task_Verify?.attributes).toEqual(VERIFY);
  });

  it('pastes Phone/Online/Desk into the three Channel cells as one command; Phone/Email/Desk is refused naming one cell, nothing written', async () => {
    const m = await montar(await fixture());
    await elementos();
    const antes = await m.exportar();
    await enfocar(celda('Greet guest', 'Channel'));
    await pegar('Phone\nEmail\nDesk');
    expect(lista()).toEqual([`Verify booking · Channel: ${T.atributos.problemas.option}`]);
    expect(await m.exportar()).toBe(antes);
    expect(pasos(m.pila)).toBe(0);
    await enfocar(celda('Greet guest', 'Channel'));
    await pegar('Phone\nOnline\nDesk');
    expect(pasos(m.pila)).toBe(1);
    const a = await readAnnotations(await m.exportar());
    expect(a.Task_Greet?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Phone' }]);
    expect(a.Task_Verify?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Online' }, { ref: 'Attr_minutes', value: '8' }]);
    expect(a.Task_Payment?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Desk' }]);
    // A paste of text into a greyed cell is refused with its reason.
    await enfocar(celda('Bill the stay', 'Channel'));
    await pegar('Desk');
    expect(lista()).toEqual([`Bill the stay · Channel: Does not apply to sub-process`]);
    expect(pasos(m.pila)).toBe(1);
  });

  it('copy gives the own values, not the default; fill down copies them; a fill from an empty cell clears', async () => {
    const m = await montar(await fixture());
    await elementos();
    await seleccionar(celda('Greet guest', 'Target minutes'), celda('Take payment', 'Target minutes'));
    expect(await copiar()).toBe('\n8\n\n');
    await tecla(document.activeElement!, 'd', { metaKey: true });
    await esperar(() => { expect(pasos(m.pila)).toBe(1); });
    const a = await readAnnotations(await m.exportar());
    expect(a.Task_Verify?.attributes).toEqual([{ ref: 'Attr_channel', value: 'Desk' }]);
    expect(a.Task_Greet?.attributes).toBeUndefined();
  });

  it('F2 and Enter (or Tab) with nothing typed writes nothing: a default, two values, a list, an empty date', async () => {
    const m = await montar(await fixture(DEFINICIONES, { Task_Verify: VERIFY, Task_Payment: [{ ref: 'Attr_cost', value: 'A-1' }, { ref: 'Attr_cost', value: 'A-2' }] }));
    await elementos();
    const antes = await m.exportar();
    expect(celda('Take payment', 'Cost centre').textContent).toBe('A-1, A-2');
    for (const [fila, columna, salida] of [['Greet guest', 'Target minutes', 'Enter'], ['Verify booking', 'Channel', 'Enter'], ['Greet guest', 'Channel', 'Tab'], ['Greet guest', 'Next review', 'Enter']] as const) {
      const c = celda(fila, columna);
      await enfocar(c);
      await tecla(c, 'F2');
      expect(editor()).not.toBeNull();
      await tecla(editor()!, salida);
      expect(editor()).toBeNull();
    }
    await nada(m, antes);
  });

  it('#1043: two values of one definition are read-only with the reason: F2, typing and Delete keep both', async () => {
    const m = await montar(await fixture(DEFINICIONES, { Task_Verify: VERIFY, Task_Payment: [{ ref: 'Attr_cost', value: 'A-1' }, { ref: 'Attr_cost', value: 'A-2' }] }));
    await elementos();
    const antes = await m.exportar();
    const c = celda('Take payment', 'Cost centre');
    expect(c.getAttribute('aria-readonly')).toBe('true');
    expect(razon(c)).toBe(T.atributos.varios(2));
    await enfocar(c);
    for (const t of ['F2', 'x', 'Delete']) await tecla(c, t);
    expect(editor()).toBeNull();
    await pegar('B-7');
    expect(await m.exportar()).toBe(antes);
    expect(pasos(m.pila)).toBe(0);
  });

  it('a cell holding several values (with «, », «;», tabs, line breaks, quotes): copy → paste back is a no-op; a fill or paste of them elsewhere is refused, never joined', async () => {
    const varios: AttributeValue[] = [{ ref: 'Attr_cost', value: 'a, b' }, { ref: 'Attr_cost', value: 'c; "d"\te\nf' }];
    const m = await montar(await fixture(DEFINICIONES, { Task_Verify: VERIFY, Task_Greet: varios }));
    await elementos();
    const antes = await m.exportar();
    const c = celda('Greet guest', 'Cost centre');
    expect(c.textContent).toBe('a, b, c; "d"\te\nf');
    await enfocar(c);
    const copiado = await copiar();
    await pegar(copiado);
    await nada(m, antes);
    // Filled down from it: refused with the reason for each cell, nothing written.
    await seleccionar(celda('Greet guest', 'Cost centre'), celda('Take payment', 'Cost centre'));
    await tecla(document.activeElement!, 'd', { metaKey: true });
    await esperar(() => { expect(lista()).toHaveLength(2); });
    expect(lista()).toEqual([`Verify booking · Cost centre: ${T.tabla.motivo.variosValores}`, `Take payment · Cost centre: ${T.tabla.motivo.variosValores}`]);
    // Pasted elsewhere: the same (a plain click ends the selection first).
    await act(async () => { celda('Take payment', 'Cost centre').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); });
    await enfocar(celda('Take payment', 'Cost centre'));
    await pegar(copiado);
    expect(lista()).toEqual([`Take payment · Cost centre: ${T.tabla.motivo.variosValores}`]);
    expect(await m.exportar()).toBe(antes);
    expect(pasos(m.pila)).toBe(0);
    // One value holding «, » stays one value when copied elsewhere.
    await editarCelda('Take payment', 'Cost centre', 'x, y');
    await enfocar(celda('Take payment', 'Cost centre'));
    const uno = await copiar();
    expect(uno).toBe('x, y\n');
    await enfocar(celda('Verify booking', 'Cost centre'));
    await pegar(uno);
    expect((await readAnnotations(await m.exportar())).Task_Verify?.attributes).toEqual([...VERIFY, { ref: 'Attr_cost', value: 'x, y' }]);
  });

  it('an orphan value is kept and has no column', async () => {
    const m = await montar(await fixture(DEFINICIONES, { Task_Verify: [{ ref: 'Attr_old', value: 'x' }, { ref: 'Attr_minutes', value: '8' }] }));
    await elementos();
    expect(cabeceras()).not.toContain('Attr_old');
    await editarCelda('Verify booking', 'Target minutes', '4');
    expect((await readAnnotations(await m.exportar())).Task_Verify?.attributes).toEqual([{ ref: 'Attr_old', value: 'x' }, { ref: 'Attr_minutes', value: '4' }]);
  });

  it('definition ids and names that are user data: constructor, toString, __proto__, a built-in header, names differing by case', async () => {
    const raras: AttributeDefinition[] = [
      { id: 'constructor', name: 'Builder', type: 'text', appliesTo: 'task' },
      { id: 'toString', name: 'Name', type: 'number', appliesTo: 'task' },
      { id: '__proto__', name: 'hasOwnProperty', type: 'text', appliesTo: 'task' },
      { id: 'Attr_a', name: 'Tab\there; "q"', type: 'text', appliesTo: 'task' },
      { id: 'Attr_b', name: 'tab\there; "Q"', type: 'list', appliesTo: 'task', options: ['x; y', 'z'] },
      { id: 'Attr_c', name: 'Odd', type: 'currency', appliesTo: 'task' },
    ];
    const m = await montar(await fixture(raras, {}));
    await elementos();
    const h = cabeceras();
    expect(h.slice(h.indexOf(T.tablas.encabezados.attributes) + 1)).toEqual(['Builder', 'Name [toString]', 'hasOwnProperty', 'Tab\there; "q" [Attr_a]', 'tab\there; "Q" [Attr_b]', 'Odd']);
    const antes = await m.exportar();
    await editarCelda('Greet guest', 'Builder', 'v');
    await editarCelda('Greet guest', 'Name [toString]', '7');
    await editarCelda('Greet guest', 'hasOwnProperty', 'p');
    const c = celda('Greet guest', 'tab\there; "Q" [Attr_b]');
    await enfocar(c);
    await tecla(c, 'F2');
    await escribir(editor()!, 'x; y');
    await tecla(editor()!, 'Enter');
    const xml = await m.exportar();
    expect((await readAnnotations(xml)).Task_Greet?.attributes).toEqual([
      { ref: 'constructor', value: 'v' }, { ref: 'toString', value: '7' }, { ref: '__proto__', value: 'p' }, { ref: 'Attr_b', value: 'x; y' },
    ]);
    const oraculo = await annotateElements(antes, [{ elementId: 'Task_Greet', attributes: Object.fromEntries([['constructor', 'v'], ['toString', '7'], ['__proto__', 'p'], ['Attr_b', 'x; y']]) }]);
    expect(await readAnnotations(xml)).toEqual(await readAnnotations(oraculo.xml));
    // The list value holding «;» is one value, kept whole, and F2 + Enter on it writes nothing.
    expect(celda('Greet guest', 'tab\there; "Q" [Attr_b]').textContent).toBe('x; y');
    const pasosAntes = pasos(m.pila);
    const d = celda('Greet guest', 'tab\there; "Q" [Attr_b]');
    await enfocar(d);
    await tecla(d, 'F2');
    await tecla(editor()!, 'Enter');
    expect(pasos(m.pila)).toBe(pasosAntes);
    // A type this build does not know is shown read-only, with the reason.
    expect(celda('Greet guest', 'Odd').getAttribute('aria-readonly')).toBe('true');
    expect(razon(celda('Greet guest', 'Odd'))).toBe(T.tabla.tipoDesconocido('currency'));
  });

  it('the columns follow the definitions: a change on the canvas while open and its ⌘Z re-read them', async () => {
    const m = await montar(await fixture());
    await elementos();
    const escritor: Escritor = { modeling: m.modeler.get('modeling'), bpmnFactory: m.modeler.get('bpmnFactory'), lote: m.modeler.get<LilaLote>('lilaLote').ejecutar };
    const tarea = m.elemento('Task_Greet')!;
    await act(async () => { guardarDefiniciones(escritor, tarea, [...leerDefiniciones(tarea), { id: 'Attr_owner', name: 'Owner team', type: 'text', appliesTo: 'task' }], () => false); });
    await esperar(() => { expect(cabeceras().at(-1)).toBe('Owner team'); });
    await enfocar(celda('Greet guest', 'Cost centre'));
    await deshacer();
    await esperar(() => { expect(cabeceras()).not.toContain('Owner team'); });
    expect(cabeceras().at(-1)).toBe('Trigger note');
  });

  it('the exports carry the engine’s columns only: byte for byte the element writer with every column shown', async () => {
    const doc = await fixture(DEFINICIONES, undefined, hotelTablesIds());
    const m = await montar(doc, { mostrarIds: true });
    await elementos();
    expect(cabeceras()).toContain('Target minutes [Attr_minutes]');
    // Advanced on: the same write.
    await editarCelda('Greet guest', 'Target minutes [Attr_minutes]', '4.5');
    expect((await readAnnotations(await m.exportar())).Task_Greet?.attributes).toEqual([{ ref: 'Attr_minutes', value: '4.5' }]);
    const boton = [...dialogo().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === T.tablas.exportarCsv)!;
    await act(async () => { boton.click(); });
    // The canvas holds its events unnamed (the harness): the table of what it reads.
    const tabla = await repositoryElementTable(m.estado.documento, { processes: ['check-in'] });
    expect(exportado.mock.calls[0]![1]).toBe(elementTableCsv(tabla).text);
  });

  it('in Spanish: the refusal and the category words', async () => {
    setLocale('es');
    const m = await montar(await fixture());
    await elementos();
    expect(razon(celda('Greet guest', 'Trigger note'))).toBe('No aplica a tareas');
    expect(defecto(celda('Greet guest', 'Target minutes'))).toBe('5 (por defecto)');
    await editarCelda('Greet guest', 'Target minutes', '4,5');
    expect(rechazo()).toBe(ES.atributos.problemas.number);
    expect(pasos(m.pila)).toBe(0);
  });
});

describe('#1043: line breaks and pending cells in the table', () => {
  const NOTA: AttributeDefinition = { id: 'constructor', name: 'Note', type: 'text', appliesTo: 'task' };

  it.each([['LF', '\n'], ['CRLF', '\r\n']])('editing a value with %s line breaks keeps them; Alt+Enter adds one', async (_n, salto) => {
    const m = await montar(await fixture([NOTA], { Task_Greet: [{ ref: 'constructor', value: `line one${salto}line two` }] }));
    await elementos();
    const antes = await m.exportar();
    const c = celda('Greet guest', 'Note');
    await enfocar(c);
    await tecla(c, 'F2');
    expect(editor()).toBeInstanceOf(HTMLTextAreaElement);
    expect(editor()!.value).toBe('line one\nline two');
    expect(hayBorradorPendiente()).toBe(false);
    await tecla(editor()!, 'Enter');
    await nada(m, antes);
    await enfocar(c);
    await tecla(c, 'F2');
    (editor() as HTMLTextAreaElement).setSelectionRange(17, 17);
    await tecla(editor()!, 'Enter', { altKey: true });
    await escribir(editor()!, `${editor()!.value}!`);
    await tecla(editor()!, 'Enter');
    expect((await readAnnotations(await m.exportar())).Task_Greet?.attributes)
      .toEqual([{ ref: 'constructor', value: `line one${salto}line two${salto}!` }]);
  });

  it('a value mixing line break styles is read-only with the reason', async () => {
    await montar(await fixture([NOTA], { Task_Greet: [{ ref: 'constructor', value: 'a\r\nb\nc' }] }));
    await elementos();
    expect(razon(celda('Greet guest', 'Note'))).toBe(T.atributos.saltosMezclados);
  });

  it('typed text not committed is pending (and holds a save) until it is committed or Esc', async () => {
    const m = await montar(await fixture([NOTA], { Task_Greet: [{ ref: 'constructor', value: 'a' }] }));
    await elementos();
    for (const salida of ['Escape', 'Enter']) {
      const c = celda('Greet guest', 'Name');
      await enfocar(c);
      await tecla(c, 'F2');
      expect(hayBorradorPendiente()).toBe(false);
      expect(guardadoRetenido()).toBe(false);
      await escribir(editor()!, `${editor()!.value} x`);
      expect(hayBorradorPendiente()).toBe(true);
      let retenido = false;
      await act(async () => { retenido = guardadoRetenido(); });
      expect(retenido).toBe(true);
      expect(dialogo().querySelector('.catalogo-aviso')!.textContent).toBe(T.tabla.pendiente('Name', 'Greet guest'));
      expect(document.activeElement).toBe(editor());
      await tecla(editor()!, salida);
      expect(hayBorradorPendiente()).toBe(false);
      expect(dialogo().querySelector('.catalogo-aviso')).toBeNull();
    }
    expect((await m.exportar())).toContain('name="Greet guest x"');
  });

  it('a tab switch and a filter leave no pending mark behind', async () => {
    await montar(await fixture());
    await elementos();
    const c = celda('Greet guest', 'Name');
    await enfocar(c);
    await tecla(c, 'F2');
    await escribir(editor()!, 'zzz');
    // The edited row stays under a filter that would hide it, still pending.
    await escribir(dialogo().querySelector<HTMLInputElement>('input[type="search"]')!, 'nothing matches');
    expect(editor()).not.toBeNull();
    expect(hayBorradorPendiente()).toBe(true);
    const otra = dialogo().querySelector<HTMLButtonElement>('[role="tab"]')!;
    await act(async () => { otra.click(); });
    expect(hayBorradorPendiente()).toBe(false);
    expect(guardadoRetenido()).toBe(false);
  });
});

describe('#1043: a held save', () => {
  it('lifts the tables above another modal that keeps the cell from taking the focus; import waits for the cell', async () => {
    await montar(await fixture());
    await elementos();
    const c = celda('Greet guest', 'Name');
    await enfocar(c);
    await tecla(c, 'F2');
    await escribir(editor()!, 'x');
    // As under a modal on top: inert, `focus()` does nothing until the tables are shown again.
    const campo = editor()!;
    await act(async () => { campo.blur(); });
    const foco = vi.spyOn(campo, 'focus').mockImplementationOnce(() => {});
    const mostrar = vi.spyOn(dialogo(), 'showModal');
    const ver = campo.scrollIntoView = vi.fn();
    await act(async () => { guardadoRetenido(); });
    expect(mostrar).toHaveBeenCalledTimes(1);
    expect(foco).toHaveBeenCalledTimes(2);
    expect(ver).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(campo);
  });

  const visible = (): string[] => [...dialogo().querySelectorAll('.catalogo-aviso')].map((p) => p.textContent!);
  it('every way out held by an open cell says why in view and goes back to it; Esc takes the sentence away', async () => {
    await montar(await fixture());
    const abrirCelda = async (fila: string): Promise<void> => {
      const c = celda(fila, 'Name');
      await enfocar(c);
      await tecla(c, 'F2');
      await escribir(editor()!, 'x');
    };
    const probar = async (fila: string, texto: string): Promise<void> => {
      const boton = [...dialogo().querySelectorAll('button')].find((b) => b.textContent === texto)!;
      await act(async () => { boton.focus(); boton.click(); });
      expect(visible(), texto).toEqual([T.tabla.pendiente('Name', fila)]);
      expect(dialogo().open).toBe(true);
      expect(dialogo().querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(editor());
      await tecla(editor()!, 'Escape');
      expect(visible()).toEqual([]);
    };
    for (const texto of [T.tablas.importar, T.tablas.exportarXlsx, T.tablas.exportarCsv, T.tablas.cerrar]) { await abrirCelda('Auditor'); await probar('Auditor', texto); }
    await elementos();
    for (const texto of [T.texto.abrir, T.tablas.exportarXlsx, T.tablas.exportarCsv, T.tablas.cerrar]) { await abrirCelda('Greet guest'); await probar('Greet guest', texto); }
    // Going to a row's element, from another cell.
    await abrirCelda('Greet guest');
    await act(async () => { celda('Take payment', T.tablas.encabezados.type).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(visible()).toEqual([T.tabla.pendiente('Name', 'Greet guest')]);
    expect(exportado).not.toHaveBeenCalled();
    expect(alTexto).not.toHaveBeenCalled();
  });

  it('a bulk key or a new edit on another cell waits for the open one, in view; one with nothing typed gives way', async () => {
    const m = await montar(await fixture());
    await elementos();
    const antes = await m.exportar();
    const abierta = celda('Greet guest', 'Name');
    await enfocar(abierta);
    await tecla(abierta, 'F2');
    await escribir(editor()!, 'x');
    const campo = editor()!;
    // As from the list of refused cells: the focus goes to another cell with the edit open.
    for (const hacer of [() => tecla(document.activeElement!, 'Delete'), () => tecla(document.activeElement!, 'F2'), () => pegar('y')]) {
      await enfocar(celda('Take payment', 'Name'));
      await hacer();
      expect(visible()).toEqual([T.tabla.pendiente('Name', 'Greet guest')]);
      expect(document.activeElement).toBe(campo);
      expect(campo.value).toBe('x');
    }
    expect(await m.exportar()).toBe(antes);
    await tecla(campo, 'Escape');
    await tecla(celda('Greet guest', 'Name'), 'F2');
    await enfocar(celda('Take payment', 'Name'));
    await tecla(document.activeElement!, 'F2');
    expect(editor()!.value).toBe('Take payment');
  });
});

describe('#1043: the element holds more values than the row shows (a reload from disk)', () => {
  const COSTE = { ref: 'Attr_cost', value: 'B-1' };
  const DOS = [COSTE, { ref: 'Attr_cost', value: 'B-2' }];
  const motivo = T.atributos.varios(2);
  const montarViejo = async () => {
    const m = await montar(await fixture(DEFINICIONES, { Task_Greet: [COSTE], Task_Verify: [{ ref: 'Attr_cost', value: 'V' }], Task_Payment: [] }));
    await elementos();
    return m;
  };
  const valores = async (m: Awaited<ReturnType<typeof montar>>) => (await readAnnotations(await m.exportar())).Task_Greet?.attributes;

  it.each(['Enter', 'paste', 'fill down', 'Ctrl+Enter', 'Delete'])('%s over the old row is refused with the reason and drops nothing', async (via) => {
    const m = await montarViejo();
    m.otroValor('Task_Greet', 'Attr_cost', 'B-2');
    const c = celda('Greet guest', 'Cost centre');
    expect(c.textContent).toBe('B-1');
    const entrada = `Greet guest · Cost centre: ${motivo}`;
    if (via === 'Enter') {
      await editarCelda('Greet guest', 'Cost centre', 'Q');
      expect(rechazo()).toBe(motivo);
    } else {
      await enfocar(c);
      if (via === 'paste') await pegar('Q');
      if (via === 'Delete') await tecla(c, 'Delete');
      if (via === 'Ctrl+Enter') { await tecla(c, 'F2'); await escribir(editor()!, 'Q'); await tecla(editor()!, 'Enter', { ctrlKey: true }); }
      if (via === 'fill down') {
        const orden = filas().map((f) => f.querySelector('th')!.textContent!);
        expect(orden.indexOf('Greet guest')).toBeLessThan(orden.indexOf('Verify booking'));
        m.otroValor('Task_Verify', 'Attr_cost', 'V-2');
        await seleccionar(c, celda('Verify booking', 'Cost centre'));
        await tecla(document.activeElement!, 'd', { ctrlKey: true });
      }
      await esperar(() => { expect(lista()).toEqual([via === 'fill down' ? entrada.replace('Greet guest', 'Verify booking') : entrada]); });
    }
    expect(await valores(m)).toEqual(DOS);
    if (via === 'fill down') expect((await readAnnotations(await m.exportar())).Task_Verify?.attributes).toHaveLength(2);
    expect(pasos(m.pila)).toBe(0);
  });

  it('a reload reads the rows again and keeps the open cell; its untouched text is not written over the new one', async () => {
    const m = await montarViejo();
    const c = celda('Greet guest', 'Cost centre');
    await enfocar(c);
    await tecla(c, 'F2');
    const campo = editor()!;
    m.otroValor('Task_Greet', 'Attr_cost', 'B-2');
    // A repository is loaded twice (its first process, then the one it was on): the first read may be crossed.
    m.estado.falla = true;
    await m.recargar();
    expect(dialogo().querySelector('[role="alert"]')).not.toBeNull();
    m.estado.falla = false;
    await m.recargar();
    await esperar(() => { expect(razon(celda('Greet guest', 'Cost centre'))).toBe(motivo); });
    expect(dialogo().querySelector('[role="alert"]')).toBeNull();
    expect(editor()).toBe(campo);
    await tecla(campo, 'Enter');
    expect(editor()).toBeNull();
    expect(rechazo()).toBeNull();
    expect(celda('Greet guest', 'Cost centre').textContent).toBe('B-1, B-2');
    expect(await valores(m)).toEqual(DOS);
    expect(pasos(m.pila)).toBe(0);
  });

  const leidas = (): string[] => filas().map((f) => f.firstElementChild!.textContent!);

  it.each(['Enter', 'paste', 'fill down', 'Ctrl+Enter', 'Delete'])('%s on rows read before the canvas was loaded again is refused with the reason', async (via) => {
    const m = await montarViejo();
    const antes = await m.exportar();
    await m.recargar(true);
    const motivoLectura = T.tabla.motivo.otraLectura;
    const c = celda('Greet guest', 'Name');
    await enfocar(c);
    if (via === 'Enter') {
      await editarCelda('Greet guest', 'Name', 'Q');
      expect(rechazo()).toBe(motivoLectura);
    } else {
      if (via === 'paste') await pegar('Q');
      if (via === 'Delete') await tecla(c, 'Delete');
      if (via === 'Ctrl+Enter') { await tecla(c, 'F2'); await escribir(editor()!, 'Q'); await tecla(editor()!, 'Enter', { ctrlKey: true }); }
      if (via === 'fill down') { await seleccionar(c, celda('Verify booking', 'Name')); await tecla(document.activeElement!, 'd', { ctrlKey: true }); }
      await esperar(() => { expect(lista()[0]).toContain(motivoLectura); });
    }
    expect(await m.exportar()).toBe(antes);
    expect(pasos(m.pila)).toBe(0);
  });

  it.each([['untouched', null], ['typed', 'WRONG']])('the canvas process is gone: its rows and its %s editor go, and only the new rows are written', async (_n, texto) => {
    const m = await montarViejo();
    const antes = await m.exportar();
    const n = filas().length;
    await enfocar(celda('Greet guest', 'Name'));
    await tecla(celda('Greet guest', 'Name'), 'F2');
    if (texto !== null) await escribir(editor()!, texto);
    m.estado.enLienzo = 'otro';
    await m.recargar();
    await esperar(() => { expect(new Set(leidas())).toEqual(new Set(['otro'])); });
    expect(filas()).toHaveLength(n);
    expect(editor()).toBeNull();
    expect([...dialogo().querySelectorAll('.catalogo-aviso')].map((p) => p.textContent)).toEqual(texto === null ? [] : [T.tabla.descartada('Name', 'Greet guest')]);
    expect(hayBorradorPendiente()).toBe(false);
    expect(document.activeElement!.getAttribute('role')).toBe('tab');
    expect(await m.exportar()).toBe(antes);
    await editarCelda('Greet guest', 'Name', 'Right');
    expect(await m.exportar()).toContain('name="Right"');
  });

  it('a reload that passes by another process keeps the rows and the open cell of the one it comes back to', async () => {
    const m = await montarViejo();
    await enfocar(celda('Greet guest', 'Name'));
    await tecla(celda('Greet guest', 'Name'), 'F2');
    const campo = editor();
    m.estado.enLienzo = 'otro';
    await m.recargar(true);
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 60); }); });
    m.estado.enLienzo = 'check-in';
    const lecturas = m.estado.lecturas;
    await m.recargar();
    await esperar(() => { expect(m.estado.lecturas).toBeGreaterThan(lecturas); });
    expect(leidas()[0]).toBe('check-in');
    expect(editor()).toBe(campo);
    // The rows read again are written.
    await escribir(editor()!, 'After');
    await tecla(editor()!, 'Enter');
    await esperar(() => { expect(editor()).toBeNull(); });
    expect(await m.exportar()).toContain('name="After"');
  });

  it('rows read again after an edit, and a read that failed, leave nothing behind when the process goes', async () => {
    const m = await montarViejo();
    await editarCelda('Greet guest', 'Name', 'Edited');
    await esperar(() => { expect(celda('Edited', 'Name').textContent).toBe('Edited'); });
    m.estado.falla = true;
    await m.recargar();
    await esperar(() => { expect(dialogo().querySelector('.catalogo-error')).not.toBeNull(); });
    m.estado.falla = false;
    m.estado.enLienzo = 'otro';
    await m.recargar();
    await esperar(() => { expect(new Set(leidas())).toEqual(new Set(['otro'])); });
    expect(dialogo().querySelector('.catalogo-error')).toBeNull();
  });

  it('an untouched editor starts again from the value a reload brings, a picker too; typed text stays', async () => {
    const m = await montarViejo();
    const poner = (value: string): void => { (m.elemento('Task_Greet')!.businessObject.extensionElements as { values: { ref?: string; value: string }[] }).values.find((v) => v.ref === 'Attr_cost')!.value = value; };
    await enfocar(celda('Greet guest', 'Cost centre'));
    await tecla(celda('Greet guest', 'Cost centre'), 'F2');
    poner('C-1');
    await m.recargar();
    await esperar(() => { expect(editor()!.value).toBe('C-1'); });
    expect(document.activeElement).toBe(editor());
    await escribir(editor()!, 'C-1Q');
    poner('D-1');
    await m.recargar();
    await esperar(() => { expect(filas().length).toBeGreaterThan(0); });
    expect(editor()!.value).toBe('C-1Q');
    await tecla(editor()!, 'Escape');
    // The list picker keeps its picks in a state of its own.
    const r = celda('Greet guest', 'Informed (I)');
    await enfocar(r);
    await tecla(r, 'F2');
    const picks = dialogo().querySelectorAll('[role="option"][aria-selected="true"]').length;
    const ext = m.elemento('Task_Greet')!.businessObject.extensionElements as { values: unknown[] };
    ext.values.push(Object.assign(m.modeler.get<Escritor['bpmnFactory']>('bpmnFactory').create('lila:Responsibility', { type: 'I', roleRef: m.estado.documento.catalog!.find((o) => o.type === 'role' && o.name === 'Auditor')!.id }), { $parent: ext }));
    await m.recargar();
    await esperar(() => { expect(dialogo().querySelectorAll('[role="option"][aria-selected="true"]')).toHaveLength(picks + 1); });
  });

  it('typed text whose column is hidden is told in view', async () => {
    await montarViejo();
    await enfocar(celda('Greet guest', 'Cost centre'));
    await tecla(celda('Greet guest', 'Cost centre'), 'F2');
    await escribir(editor()!, 'Q');
    const casilla = [...dialogo().querySelectorAll('.tabla-columnas label')].find((l) => l.textContent === 'Cost centre')!.querySelector('input')!;
    await act(async () => { casilla.click(); });
    expect([...dialogo().querySelectorAll('.catalogo-aviso')].map((p) => p.textContent)).toEqual([T.tabla.descartada('Cost centre', 'Greet guest')]);
  });
});
