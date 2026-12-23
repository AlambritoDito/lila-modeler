// @vitest-environment jsdom
/**
 * #810: the `Elements` tab writes the canvas process. The canvas is a real headless bpmn-js
 * `Modeler` with Lila's batch module (`lote.ts`), as `carrilRol.test.ts` mounts it (jsdom has no SVG
 * geometry: the few calls diagram-js makes while drawing are stubbed). The harness gives the view
 * what `App.tsx` gives it: `leer` (the repository with the canvas process exported live, ids put back
 * as in the file), and `lienzo` (the element by its exported id, `modeling`/`bpmnFactory`/`lote`,
 * undo/redo, and the revision that goes up on `commandStack.changed`).
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { annotateElements, formatIdListCell, readAnnotations, withRaciLetter } from '@lila-modeler/engine/bpmn';
import { layoutMissingDiagram } from '@lila-modeler/engine/edit';
import { formatVersionOf, processesOf, raciView, updateCatalogObject, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { hotelDocument } from '../../../packages/engine/test/project/fixtures/catalog-hotel.js';
import { GHOST_DOC, GHOST_ROLE, hotelTables, hotelTablesIds, KEY_ENCODER, PMS, REG_CARD } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { BOOKING, productsHotel, withMakesAndUses } from '../../../packages/engine/test/project/fixtures/products-hotel.js';
import { buildIndex, scanProcesses } from './catalogo';
import { setLocale } from './i18n';
import { moduloLote, type LilaLote } from './lote';
import { finalizarExportacion, prepararImportacionTransaccional } from './modelerXml';
import type { ElementoLienzo, Escritor } from './PropertiesPanel';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';
import { TablesView, type LienzoTabla } from './TablesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECEPTIONIST = 'role-h5rc9p4t1n6s';
const AUDITOR = 'role-h8ad7t0r3x5q';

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
async function montar(doc: ProjectDocument, { slug = 'check-in', mostrarIds = false, transformar = (x: string) => x, leido }: {
  slug?: string; mostrarIds?: boolean; transformar?: (xml: string) => string; leido?: ProjectDocument;
} = {}) {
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
  const estado = { revision: 0, lecturas: 0, documento: doc, exportado: '' };
  modeler.get<{ on(e: string, f: () => void): void }>('eventBus').on('commandStack.changed', () => { estado.revision += 1; });
  const leer = async () => {
    estado.lecturas += 1;
    estado.documento = leido ?? conXml(doc, slug, await exportar());
    return { documento: estado.documento, enLienzo: slug };
  };
  const elemento = (id: string): ElementoLienzo | undefined => registro.get(id) ?? (() => {
    const interno = [...originalIds].find(([, original]) => original === id)?.[0];
    return interno === undefined ? undefined : registro.get(interno);
  })();
  const escritor = (): Escritor => ({
    modeling: modeler.get('modeling'), bpmnFactory: modeler.get('bpmnFactory'), lote: modeler.get<LilaLote>('lilaLote').ejecutar,
  });
  let fijarCatalogo: (doc: ProjectDocument) => void = () => {};
  function Arnes(): React.JSX.Element {
    const [revision, setRevision] = useState(0);
    const [catalogo, setCatalogo] = useState(doc.catalog);
    fijarCatalogo = (d) => setCatalogo(d.catalog);
    useEffect(() => {
      const bus = modeler.get<{ on(e: string, f: () => void): void; off(e: string, f: () => void): void }>('eventBus');
      const subir = (): void => { setRevision((r) => r + 1); };
      bus.on('commandStack.changed', subir);
      return () => bus.off('commandStack.changed', subir);
    }, []);
    const lienzo: LienzoTabla = {
      revision, elemento, escritor,
      deshacer: () => { const a = estado.revision; if (pila.canUndo()) pila.undo(); return estado.revision !== a; },
      rehacer: () => { const a = estado.revision; if (pila.canRedo()) pila.redo(); return estado.revision !== a; },
    };
    return <TablesView leer={leer} mostrarIds={mostrarIds} catalogo={catalogo} lienzo={lienzo}
      onExportar={(_tipo, datos) => { estado.exportado = String(datos); }} onAbrirObjeto={() => {}} onIr={() => {}} onCerrar={() => {}} />;
  }
  const div = document.createElement('div');
  document.body.append(div);
  const raiz = createRoot(div);
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); modeler.destroy(); container.remove(); div.remove(); });
  await esperar(() => { expect(dialogo().querySelector('[role="tab"]')).not.toBeNull(); });
  return {
    modeler, pila, estado, exportar, elemento, container,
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

describe('an Elements cell of the canvas process is one canvas command (#810)', () => {
  it('add one role: I.name of Greet guest := Auditor by the picker; one ⌘Z entry, equal to annotateElements, 3 uses of Auditor, the RACI view', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const antes = await m.exportar();
    const c = celda('Greet guest', 'Informed (I)');
    await enfocar(c);
    await tecla(c, 'F2');
    expect(editor()!.getAttribute('aria-label')).toBe(T.tabla.editor('Informed (I)', 'Greet guest'));
    expect(opciones()).toEqual(['Auditor', 'Billing clerk', 'Receptionist', 'Shift supervisor']);
    expect(elegidas()).toEqual([]);
    await escribir(editor()!, 'aud');
    await tecla(editor()!, 'Enter');
    expect(editor()).not.toBeNull();
    expect(elegidas()).toEqual(['Auditor']);
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();

    expect(pasos(m.pila)).toBe(1);
    expect(celda('Greet guest', 'Informed (I)').textContent).toBe('Auditor');
    expect(anuncio()).toBe(T.tabla.guardado('Informed (I)', 'Greet guest'));
    const xml = await m.exportar();
    expect(await anotaciones(xml, 'Task_Greet')).toEqual({
      documentation: 'Welcome the guest and ask for the booking reference.',
      responsibilities: [{ type: 'R', roleRef: RECEPTIONIST }, { type: 'I', roleRef: AUDITOR }],
    });
    const greet = (await readAnnotations(antes)).Task_Greet!;
    const oraculo = await annotateElements(antes, [{ elementId: 'Task_Greet', responsibilities: withRaciLetter(greet.responsibilities ?? [], 'I', [AUDITOR]) }]);
    expect(await readAnnotations(xml)).toEqual(await readAnnotations(oraculo.xml));

    const doc = m.estado.documento;
    const scans = await scanProcesses(processesOf(doc).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map());
    expect(buildIndex(doc.catalog!, scans).uses[`role/${AUDITOR}`]).toHaveLength(3);
    const raci = await raciView(doc, { processes: ['check-in'] });
    expect(raci.processes[0]!.matrix.rows.find((r) => r.name === 'Greet guest')!.cells).toEqual({ [RECEPTIONIST]: 'R', [AUDITOR]: 'I' });
  });

  it('⌘Z in the tab removes the I from the row and the XML, ⇧⌘Z brings it back; one step each; then nothing to undo', async () => {
    const m = await montar(hotelTables());
    await elementos();
    await elegir('Greet guest', 'Informed (I)', 'aud');
    const con = await m.exportar();
    const activa = document.activeElement!.getAttribute('data-celda');
    const e = await deshacer();
    expect(e.defaultPrevented).toBe(true);
    await esperar(() => { expect(celda('Greet guest', 'Informed (I)').textContent).toBe(''); });
    expect(anuncio()).toBe(T.tabla.deshechoLienzo);
    expect((await anotaciones(await m.exportar(), 'Task_Greet'))!.responsibilities).toEqual([{ type: 'R', roleRef: RECEPTIONIST }]);
    expect(m.pila.canUndo()).toBe(false);
    await deshacer({ shiftKey: true });
    await esperar(() => { expect(celda('Greet guest', 'Informed (I)').textContent).toBe('Auditor'); });
    expect(anuncio()).toBe(T.tabla.rehechoLienzo);
    expect(await m.exportar()).toBe(con);
    // The active cell stayed on its element.
    expect(document.activeElement!.getAttribute('data-celda')).toBe(activa);
    await deshacer();
    await deshacer();
    expect(anuncio()).toBe(T.tabla.nadaQueDeshacerLienzo);
    // Ctrl+Y is redo too.
    await tecla(document.activeElement!, 'y', { ctrlKey: true });
    await esperar(() => { expect(celda('Greet guest', 'Informed (I)').textContent).toBe('Auditor'); });
  });

  it('rename: Take payment → Charge the stay, revision + 1, the canvas label reads it, ⌘Z on the canvas restores it', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const revision = m.estado.revision;
    await editarCelda('Take payment', 'Name', 'Charge the stay');
    expect(m.estado.revision).toBe(revision + 1);
    expect(anuncio()).toBe(T.tabla.guardado('Name', 'Charge the stay'));
    expect(celda('Charge the stay', 'Documentation')).toBeDefined();
    expect(m.container.querySelector('[data-element-id="Task_Payment"] text')!.textContent).toBe('Charge the stay');
    expect(m.elemento('Task_Payment')!.businessObject.name).toBe('Charge the stay');
    m.pila.undo();
    expect(m.container.querySelector('[data-element-id="Task_Payment"] text')!.textContent).toBe('Take payment');
    await esperar(() => { expect(celda('Take payment', 'Documentation')).toBeDefined(); });
  });

  it('replace a reference list: Systems of Verify booking := Property management system, Key card encoder; input kept; equal to annotateElements', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const antes = await m.exportar();
    await elegir('Verify booking', 'Systems', 'key card');
    const xml = await m.exportar();
    expect((await anotaciones(xml, 'Task_Verify'))!.refs).toEqual({ systemRef: [PMS, KEY_ENCODER], input: [REG_CARD] });
    const oraculo = await annotateElements(antes, [{ elementId: 'Task_Verify', refs: { systemRef: [PMS, KEY_ENCODER] } }]);
    expect(await readAnnotations(xml)).toEqual(await readAnnotations(oraculo.xml));
    expect(celda('Verify booking', 'Systems').textContent).toBe('Property management system; Key card encoder');
    expect(pasos(m.pila)).toBe(1);
  });

  it('no-op: Enter on Greet guest’s documentation and on its R with the same role executes no command', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const revision = m.estado.revision;
    const xml = await m.exportar();
    const doc = celda('Greet guest', 'Documentation');
    await enfocar(doc);
    await tecla(doc, 'F2');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    await elegir('Greet guest', 'Responsible (R)');
    expect(editor()).toBeNull();
    // Picking Receptionist off and on again is the same list.
    await elegir('Greet guest', 'Responsible (R)', 'recep', 'recep');
    expect(editor()).toBeNull();
    expect(pasos(m.pila)).toBe(0);
    expect(m.estado.revision).toBe(revision);
    expect(await m.exportar()).toBe(xml);
  });

  it('the #809 picker attacks on a list: F2 + Enter, F2 + Tab and a typed filter with no pick on a dangling ref write nothing and announce nothing', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const xml = await m.exportar();
    const docs = celda('Take payment', 'Documents');
    expect(docs.textContent).toBe(`[${GHOST_DOC}]`);
    for (const fin of ['Enter', 'Tab']) {
      await enfocar(celda('Take payment', 'Documents'));
      await tecla(celda('Take payment', 'Documents'), 'F2');
      await tecla(editor()!, fin);
      expect(editor()).toBeNull();
    }
    // A typed filter only filters; with no pick Enter on an empty match list commits the untouched list.
    await enfocar(celda('Take payment', 'Documents'));
    await tecla(celda('Take payment', 'Documents'), 'F2');
    await escribir(editor()!, 'none');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    expect(anuncio()).toBe('');
    expect(pasos(m.pila)).toBe(0);
    expect(await m.exportar()).toBe(xml);
    // Space is text while a filter is typed (QA of #870): «billing clerk» filters, nothing is toggled.
    await enfocar(celda('Greet guest', 'Responsible (R)'));
    await tecla(celda('Greet guest', 'Responsible (R)'), 'F2');
    await escribir(editor()!, 'billing');
    await tecla(editor()!, ' ');
    expect(dialogo().querySelector('.tabla-elegidos')!.textContent).toBe(T.tabla.elegidos('Receptionist'));
    await tecla(editor()!, 'Escape');
  });

  it('Close is held over a typed name and over a changed pick, not over a filter with no pick; the sentence leaves the live region after Esc', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const cerrar = [...dialogo().querySelectorAll<HTMLButtonElement>('header button')].find((b) => b.textContent === T.tablas.cerrar)!;
    const vivo = (): string => dialogo().querySelector('.tablas-vivo')!.textContent!.replace(/\u00a0$/, '');
    const nombre = celda('Take payment', 'Name');
    await enfocar(nombre);
    await tecla(nombre, 'F2');
    await escribir(editor()!, 'Charge the stay');
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(true);
    expect(vivo()).toBe(T.tabla.pendiente('Name', 'Take payment'));
    expect(document.activeElement).toBe(editor());
    await tecla(editor()!, 'Escape');
    expect(vivo()).toBe('');
    // An untouched pick does not hold; a changed one does.
    const r = celda('Greet guest', 'Informed (I)');
    await enfocar(r);
    await tecla(r, 'F2');
    await escribir(editor()!, 'aud');
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(false);
    await act(async () => { dialogo().showModal(); });
    await enfocar(celda('Greet guest', 'Informed (I)'));
    await tecla(celda('Greet guest', 'Informed (I)'), 'F2');
    await escribir(editor()!, 'aud');
    await tecla(editor()!, 'Enter');
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(true);
    expect(vivo()).toBe(T.tabla.pendiente('Informed (I)', 'Greet guest'));
    await tecla(editor()!, 'Escape');
    expect(pasos(m.pila)).toBe(0);
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(false);
  });

  it('refusals with Advanced on: a ghost role in C, a repeated role in R; edit mode kept, nothing written; in English and Spanish', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    await editarCelda('Greet guest', 'Consulted (id)', GHOST_ROLE);
    expect(editor()).not.toBeNull();
    expect(rechazo()).toBe(`No role has the id ${GHOST_ROLE}.`);
    await tecla(editor()!, 'Escape');
    await editarCelda('Greet guest', 'Responsible (id)', `${RECEPTIONIST}; ${RECEPTIONIST}`);
    expect(rechazo()).toBe(`Repeated role: ${RECEPTIONIST} is listed twice.`);
    await escribir(editor()!, PMS);
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toBe(`No role has the id ${PMS}: it is a system's.`);
    await escribir(editor()!, 'Greet\u0007');
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toBe(T.tabla.motivo.control('U+0007'));
    await tecla(editor()!, 'Escape');
    // A no-op after the refusal leaves the live region empty, not the old refusal (QA of #870).
    await enfocar(celda('Greet guest', 'Responsible (id)'));
    await tecla(celda('Greet guest', 'Responsible (id)'), 'F2');
    await tecla(editor()!, 'Enter');
    expect(anuncio()).toBe('');
    expect(pasos(m.pila)).toBe(0);

    await act(async () => { setLocale('es'); });
    await editarCelda('Greet guest', 'Consultado (id)', GHOST_ROLE);
    expect(rechazo()).toBe(ES.tabla.motivo.sinReferencia('rol', GHOST_ROLE));
    await tecla(editor()!, 'Escape');
    await editarCelda('Greet guest', 'Responsable (id)', `${RECEPTIONIST}; ${RECEPTIONIST}`);
    expect(rechazo()).toBe(ES.tabla.motivo.repetida('rol', RECEPTIONIST));
    expect(pasos(m.pila)).toBe(0);
  });

  it('stored unresolved ids are kept: Take payment’s Documents gains Registration card after [document-h0gh0st0000d]', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const docs = celda('Take payment', 'Documents');
    expect(docs.textContent).toBe(`[${GHOST_DOC}]`);
    expect(docs.querySelector('.no-en-catalogo')).not.toBeNull();
    await enfocar(docs);
    await tecla(docs, 'F2');
    // The held id is listed first, picked; then the documents of the catalog.
    expect(opciones()).toEqual([`[${GHOST_DOC}]`, 'Invoice template', 'Registration card']);
    expect(elegidas()).toEqual([`[${GHOST_DOC}]`]);
    await escribir(editor()!, 'regis');
    await tecla(editor()!, 'Enter');
    await tecla(editor()!, 'Enter');
    expect((await anotaciones(await m.exportar(), 'Task_Payment'))!.refs!.documentRef).toEqual([GHOST_DOC, REG_CARD]);
  });

  it('with Billing on the canvas, Issue invoice’s C shows [rol-legacy]; adding Auditor keeps it', async () => {
    const m = await montar(hotelTables(), { slug: 'billing' });
    await elementos();
    expect(celda('Issue invoice', 'Consulted (C)').textContent).toBe('[rol-legacy]');
    await elegir('Issue invoice', 'Consulted (C)', 'aud');
    const c = (await anotaciones(await m.exportar(), 'Task_Invoice'))!.responsibilities!.filter((r) => r.type === 'C').map((r) => r.roleRef);
    expect(c).toEqual(['rol-legacy', AUDITOR]);
  });

  it('read-only: other processes «Open Billing to edit it», risks «Picked in Properties», attributes their own columns', async () => {
    await montar(hotelTables(), { mostrarIds: true });
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    const factura = celda('Issue invoice', 'Name');
    expect([factura.getAttribute('aria-readonly'), razon(factura)]).toEqual(['true', 'Open Billing to edit it']);
    for (const col of ['Risks', 'Risks (id)', 'Controls', 'KPIs (id)']) {
      const c = celda('Greet guest', col);
      expect([c.getAttribute('aria-readonly'), razon(c)], col).toEqual(['true', T.tabla.enPropiedades]);
    }
    const atributos = celda('Greet guest', 'Attributes');
    expect([atributos.getAttribute('aria-readonly'), razon(atributos)]).toEqual(['true', T.tabla.enColumnasAtributo]);
    for (const col of ['Name', 'Documentation', 'Responsible (R)', 'Responsible (id)', 'Systems', 'Outputs (id)']) {
      expect(celda('Greet guest', col).getAttribute('aria-readonly'), col).toBeNull();
    }
  });

  it('sanitised ids: a task id the canvas sanitises (1-greet) makes the engine list the process as unreadable, so no row of it is offered (corrective comment on #810)', async () => {
    // The only ids the canvas sanitises are the ones that are not XML names (`sanitizeIds`), and the
    // engine's element table refuses such a model (#724's content-loss check): the criterion's edit
    // cannot be reached. The view says why and offers nothing to edit.
    const m = await montar(hotelTables(), { transformar: (x) => x.replaceAll('Task_Greet', '1-greet') });
    expect(m.elemento('1-greet')?.businessObject.name).toBe('Greet guest');
    const tab = [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === T.tablas.elementos)!;
    await act(async () => { tab.click(); });
    await esperar(() => { expect(dialogo().querySelector('.catalogo-error')).not.toBeNull(); });
    expect(dialogo().querySelector('.catalogo-error')!.textContent).toContain('"1-greet"');
    expect(filas()).toHaveLength(0);
  });

  it('#762: with Archive of hotelTablesIds() on the canvas, the tab shows the engine’s unreadable message and offers no edit', async () => {
    const doc = hotelTablesIds();
    // The canvas holds a readable copy (the canvas is not what is under test); the view reads the ids variant, as `leer` gives it.
    await montar(hotelTables(), { slug: 'archive', leido: doc });
    const tab = [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === T.tablas.elementos)!;
    await act(async () => { tab.click(); });
    await esperar(() => { expect(dialogo().querySelector('.catalogo-error')).not.toBeNull(); });
    const avisos = [...dialogo().querySelectorAll('.catalogo-error')].map((p) => p.textContent);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain('Archive');
    expect(filas()).toHaveLength(0);
    expect(dialogo().querySelectorAll('.tabla-editor')).toHaveLength(0);
  });


  it('hostile held ids (QA of #870): the id cell shows and starts from formatIdListCell, so appending one id changes only by that id and F2 + Enter is a no-op', async () => {
    const hostiles = ['x y', 'z;w', 'a,b', 'q"x', '[legacy]', ' sp ', '__proto__'];
    const m = await montar(hotelDocument(1));
    await elementos();
    const r = (): Promise<string[]> => m.exportar().then(async (xml) => (await anotaciones(xml, 'Task_1'))!.responsibilities!.filter((x) => x.type === 'R').map((x) => x.roleRef));
    await editarCelda('Register the guest', 'Responsible (id)', JSON.stringify(hostiles));
    expect(editor()).toBeNull();
    // Spaces around an id are trimmed on write, as annotateElements trims them; everything else is kept.
    const escritos = hostiles.map((id) => id.trim());
    expect(await r()).toEqual(escritos);
    expect(celda('Register the guest', 'Responsible (id)').textContent).toBe(formatIdListCell(escritos));
    // F2 + Enter with nothing typed: no command, same bytes.
    const pila = pasos(m.pila);
    const xml = await m.exportar();
    await enfocar(celda('Register the guest', 'Responsible (id)'));
    await tecla(celda('Register the guest', 'Responsible (id)'), 'F2');
    expect(editor()!.value).toBe(formatIdListCell(escritos));
    await tecla(editor()!, 'Enter');
    expect(pasos(m.pila)).toBe(pila);
    expect(await m.exportar()).toBe(xml);
    // Appending one id inside the array the editor starts from.
    await enfocar(celda('Register the guest', 'Responsible (id)'));
    await tecla(celda('Register the guest', 'Responsible (id)'), 'F2');
    await escribir(editor()!, editor()!.value.replace(/\]$/, ',"q"]'));
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    expect(await r()).toEqual([...escritos, 'q']);
    // The plain form stays plain: a list of grammar ids is shown joined by «; » and appends with «; ».
    await editarCelda('Register the guest', 'Responsible (id)', 'cajero; role-anything');
    expect(celda('Register the guest', 'Responsible (id)').textContent).toBe('cajero; role-anything');
    await enfocar(celda('Register the guest', 'Responsible (id)'));
    await tecla(celda('Register the guest', 'Responsible (id)'), 'F2');
    await escribir(editor()!, `${editor()!.value}; q`);
    await tecla(editor()!, 'Enter');
    expect(await r()).toEqual(['cajero', 'role-anything', 'q']);
  });

  it('version 1 project: the id cell is shown without Advanced and edited with no existence check; the companion is read-only; no upgrade', async () => {
    const doc = hotelDocument(1);
    const m = await montar(doc);
    await elementos();
    expect(cabeceras()).toContain('Responsible (id)');
    const comp = celda('Register the guest', 'Responsible (R)');
    expect([comp.getAttribute('aria-readonly'), razon(comp)]).toEqual(['true', T.tabla.idsSinCatalogo]);
    await editarCelda('Register the guest', 'Responsible (id)', 'cajero; role-anything');
    expect(editor()).toBeNull();
    const xml = await m.exportar();
    expect((await anotaciones(xml, 'Task_1'))!.responsibilities).toEqual([{ type: 'R', roleRef: 'cajero' }, { type: 'R', roleRef: 'role-anything' }]);
    expect([...new Set([...xml.matchAll(/<lila:(\w+)/g)].map((x) => x[1]))]).toEqual(['responsibility']);
    expect(formatVersionOf(m.estado.documento)).not.toBe(3);
    expect(m.estado.documento.catalog).toBeUndefined();
  });

  it('the gap #809 left: a catalog rename shows in the Elements rows without reopening', async () => {
    const m = await montar(hotelTables());
    await elementos();
    expect(celda('Greet guest', 'Responsible (R)').textContent).toBe('Receptionist');
    const renombrado = updateCatalogObject(hotelTables(), { type: 'role', id: RECEPTIONIST, baseRevision: 1, name: 'Front desk agent' });
    await m.catalogo(renombrado.document);
    expect(celda('Greet guest', 'Responsible (R)').textContent).toBe('Front desk agent');
  });
});

describe('uses and makes columns (#1249, RM-08 § 11)', () => {
  const boton = async (texto: string): Promise<void> => {
    const b = [...dialogo().querySelectorAll('button')].find((x) => x.textContent === texto)!;
    await act(async () => { b.click(); });
  };

  it('headed in EN, read only, renamed with the catalog, and in the export of the visible columns', async () => {
    const doc = withMakesAndUses(productsHotel());
    const m = await montar(doc);
    await elementos('todos');
    expect(cabeceras()).toEqual(expect.arrayContaining(['Uses', 'Makes']));
    expect(cabeceras()).not.toContain('Uses (id)');
    for (const columna of ['Uses', 'Makes']) {
      const c = celda('Verify booking', columna);
      expect([c.textContent, c.getAttribute('aria-readonly'), razon(c)]).toEqual(['Booking', 'true', T.tabla.delDiagrama]);
      await enfocar(c);
      await tecla(c, 'F2');
      expect(editor()).toBeNull();
    }
    await boton(T.tablas.exportarCsv);
    expect(m.estado.exportado).toContain(',uses.name,makes.name,');
    expect(m.estado.exportado).toContain('Booking,Booking');
    await m.catalogo(updateCatalogObject(doc, { type: 'data-entity', id: BOOKING, name: 'Reservation', baseRevision: 1 }).document);
    await esperar(() => { expect(celda('Verify booking', 'Uses').textContent).toBe('Reservation'); });
    // An edit reads the canvas process again: the columns stay.
    await editarCelda('Verify booking', 'Name', 'Check the booking');
    await esperar(() => { expect(celda('Check the booking', 'Makes').textContent).toBe('Reservation'); });
  });

  it('headed in ES, with the ids under Advanced', async () => {
    setLocale('es');
    await montar(withMakesAndUses(productsHotel()), { mostrarIds: true });
    await elementos();
    expect(cabeceras()).toEqual(expect.arrayContaining(['Usa (id)', 'Usa', 'Produce (id)', 'Produce']));
    expect(celda('Verify booking', 'Usa (id)').textContent).toBe(`data-entity/${BOOKING}`);
    expect(celda('Verify booking', 'Usa (id)').getAttribute('aria-readonly')).toBe('true');
  });

  it('without such references there are no columns', async () => {
    await montar(productsHotel());
    await elementos();
    expect(cabeceras()).not.toContain('Uses');
  });
});
