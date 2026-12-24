// @vitest-environment jsdom
/**
 * Bulk edits in the tables view (#811) over #820's "Hotel tables": a range selected, copied as TSV,
 * pasted, filled down, cleared or typed into all at once; each one `applyCatalogEdits` call (one
 * «Undo last catalog change») or one `escritor.lote` (one ⌘Z), all of it or nothing. The harness is
 * the two of #809 and #810 together: the app's catalog path (as `App.tsx`'s `editarCeldaCatalogo`)
 * and a real headless bpmn-js canvas with Lila's batch module. jsdom has no `ClipboardEvent` nor
 * `DataTransfer`: a `copy`/`paste` event carries a `clipboardData` of its own.
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { annotateElements, formatIdListCell, readAnnotations, withRaciLetter } from '@lila-modeler/engine/bpmn';
import { layoutMissingDiagram } from '@lila-modeler/engine/edit';
import {
  applyCatalogEdits, catalogObjectText, processesOf, withProcesses,
  type CatalogEdit, type CatalogEditsResult, type CatalogObject, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { GHOST_DOC, GHOST_ROLE, hotelTables, INVOICE_TPL, KEY_ENCODER, PMS, REG_CARD } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { buildIndex, scanProcesses } from './catalogo';
import { nextCatalogUndo, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { setLocale } from './i18n';
import { moduloLote, type LilaLote } from './lote';
import { finalizarExportacion, prepararImportacionTransaccional } from './modelerXml';
import type { ElementoLienzo, Escritor } from './PropertiesPanel';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';
import { TablesView, type LienzoTabla } from './TablesView';
import { parseTsv, tsvCell } from './tsv';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECEPTIONIST = 'role-h5rc9p4t1n6s';
const BILLING_CLERK = 'role-h7bl1l5g4c2k';
const AUDITOR = 'role-h8ad7t0r3x5q';
const OPERATIONS = 'unit-h1op5r8t2n4s';
const FINANCE = 'unit-h4fn2c3e7a9z';
const H = T.tablas.encabezados;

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

function conXml(doc: ProjectDocument, slug: string, xml: string): ProjectDocument {
  const procesos = processesOf(doc).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml } } : p));
  return withProcesses(doc, procesos);
}
interface CommandStack { undo(): void; redo(): void; canUndo(): boolean; canRedo(): boolean; _stack: { id: number }[] }
const pasos = (pila: CommandStack): number => new Set(pila._stack.map((a) => a.id)).size;

/** The view over `inicial` with the app's catalog path and the canvas of Check-in. */
async function montar(inicial: ProjectDocument, { mostrarIds = false } = {}) {
  const slug = 'check-in';
  const fuente = processesOf(inicial).find((p) => p.slug === slug)!.model.xml;
  const container = document.createElement('div');
  document.body.append(container);
  const modeler = new Modeler({ container, moddleExtensions: { lila }, additionalModules: [moduloLote] });
  const dibujado = ((await layoutMissingDiagram(fuente)) ?? fuente).replace(/(<bpmn:(?:startEvent|endEvent|intermediateCatchEvent|intermediateThrowEvent|boundaryEvent)\b[^>]*?) name="[^"]*"/g, '$1');
  const { originalIds } = await prepararImportacionTransaccional(dibujado, () => modeler);
  const registro = modeler.get<{ get(id: string): ElementoLienzo | undefined }>('elementRegistry');
  const pila = modeler.get<CommandStack>('commandStack');
  const exportar = async (): Promise<string> => finalizarExportacion((await modeler.saveXML({ format: true })).xml ?? '', originalIds);
  const estado = { revision: 0, doc: inicial, deshacer: null as CatalogUndoEntry | null, escrituras: 0, llamadas: 0 };
  modeler.get<{ on(e: string, f: () => void): void }>('eventBus').on('commandStack.changed', () => { estado.revision += 1; });
  const leer = async () => ({ documento: conXml(estado.doc, slug, await exportar()), enLienzo: slug });
  const elemento = (id: string): ElementoLienzo | undefined => registro.get(id) ?? (() => {
    const interno = [...originalIds].find(([, original]) => original === id)?.[0];
    return interno === undefined ? undefined : registro.get(interno);
  })();
  const escritor = (): Escritor => ({ modeling: modeler.get('modeling'), bpmnFactory: modeler.get('bpmnFactory'), lote: modeler.get<LilaLote>('lilaLote').ejecutar });
  function Arnes(): React.JSX.Element {
    const [revision, setRevision] = useState(0);
    const [doc, setDoc] = useState(inicial);
    const [deshacer, setDeshacer] = useState<CatalogUndoEntry | null>(null);
    useEffect(() => {
      const bus = modeler.get<{ on(e: string, f: () => void): void; off(e: string, f: () => void): void }>('eventBus');
      const subir = (): void => { setRevision((r) => r + 1); };
      bus.on('commandStack.changed', subir);
      return () => bus.off('commandStack.changed', subir);
    }, []);
    const fijar = (d: ProjectDocument): void => { estado.doc = d; setDoc(d); };
    async function editar(ediciones: readonly CatalogEdit[]): Promise<CatalogEditsResult | null> {
      estado.llamadas += 1;
      const antes = estado.doc;
      const r = applyCatalogEdits(antes, ediciones);
      if (r.refusals.length > 0 || !r.changed) return r;
      estado.escrituras += 1;
      fijar(r.document);
      estado.deshacer = nextCatalogUndo(estado.deshacer, antes, r);
      setDeshacer(estado.deshacer);
      return r;
    }
    const lienzo: LienzoTabla = {
      revision, elemento, escritor,
      deshacer: () => { const a = estado.revision; if (pila.canUndo()) pila.undo(); return estado.revision !== a; },
      rehacer: () => { const a = estado.revision; if (pila.canRedo()) pila.redo(); return estado.revision !== a; },
    };
    return <TablesView leer={leer} mostrarIds={mostrarIds} catalogo={doc.catalog} lienzo={lienzo}
      onEditarCatalogo={editar} puedeDeshacerCatalogo={deshacer !== null}
      onDeshacerCatalogo={() => {
        if (estado.deshacer === null) return false;
        fijar(undoCatalogChange(estado.doc, estado.deshacer));
        estado.deshacer = null;
        setDeshacer(null);
        return true;
      }}
      onExportar={() => {}} onAbrirObjeto={() => {}} onIr={() => {}} onCerrar={() => {}} />;
  }
  const div = document.createElement('div');
  document.body.append(div);
  const raiz = createRoot(div);
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); modeler.destroy(); container.remove(); div.remove(); });
  await esperar(() => { expect(dialogo().querySelector('tbody')).not.toBeNull(); });
  return { modeler, pila, estado, exportar, elemento, container };
}

async function esperar(comprobar: () => void): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    comprobar();
  }, { timeout: 5000 });
}
/** A few turns of the event loop: a bulk change answers after it (and after the canvas is read again). */
async function asentar(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((listo) => { setTimeout(listo, 15); }); });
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
async function pestana(nombre: string): Promise<void> {
  const tab = [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === nombre)!;
  await act(async () => { tab.click(); });
}
async function elementos(): Promise<void> {
  await pestana(T.tablas.elementos);
  await esperar(() => { expect(dialogo().querySelector('[aria-label="Elements"] tbody')).not.toBeNull(); });
}
const tecla = async (el: Element, key: string, extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => { el.dispatchEvent(e); });
  await asentar();
  return e;
};
const editor = (): HTMLInputElement | HTMLTextAreaElement | null => dialogo().querySelector('.tabla-editor');
const anuncio = (): string => dialogo().querySelector('.tabla-anuncio')!.textContent!.replace(/\u00a0$/, '');
async function escribir(campo: HTMLInputElement | HTMLTextAreaElement, texto: string): Promise<void> {
  const proto = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}
/** A click on the cell: a plain mousedown (the selection goes) and the focus. */
async function enfocar(c: HTMLElement): Promise<void> {
  await act(async () => { c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); c.focus(); });
}
/** Focuses `desde`, then Shift+click on `hasta`: the rectangle between them. */
async function seleccionar(desde: HTMLElement, hasta: HTMLElement): Promise<void> {
  await enfocar(desde);
  await act(async () => { hasta.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true, button: 0 })); });
}
/** A `paste` on the focused element carrying `texto` as text/plain. */
async function pegar(texto: string): Promise<Event> {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? texto : ''), setData: () => {} } });
  await act(async () => { document.activeElement!.dispatchEvent(e); });
  await asentar();
  return e;
}
/** A `copy` on the focused element: the text/plain the table set. */
async function copiar(): Promise<string> {
  let dato = '';
  const e = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: () => dato, setData: (_t: string, v: string) => { dato = v; } } });
  await act(async () => { document.activeElement!.dispatchEvent(e); });
  expect(e.defaultPrevented).toBe(true);
  return dato;
}
const seleccionadas = (): string[] => [...dialogo().querySelectorAll('tbody [aria-selected="true"]')].map((c) => {
  const tr = c.closest('tr')!;
  return `${tr.querySelector('th')!.textContent} · ${cabeceras()[[...tr.children].indexOf(c)]}`;
});
const marcadas = (): string[] => [...dialogo().querySelectorAll('tbody [role="gridcell"][aria-invalid="true"], tbody [role="rowheader"][aria-invalid="true"]')].map((c) => {
  const tr = c.closest('tr')!;
  return `${tr.querySelector('th')!.textContent} · ${cabeceras()[[...tr.children].indexOf(c)]}`;
});
const lista = (): string[] => [...dialogo().querySelectorAll('.tabla-rechazos li')].map((li) => li.textContent!);
const objeto = (doc: ProjectDocument, type: string, id: string): CatalogObject => doc.catalog!.find((o) => o.type === type && o.id === id)!;
const textos = (doc: ProjectDocument): Map<string, string> => new Map(doc.catalog!.map((o) => [`${o.type}/${o.id}`, catalogObjectText(o)]));
const deshacer = async (): Promise<KeyboardEvent> => tecla(document.activeElement!, 'z', { metaKey: true });
const anotaciones = async (xml: string, id: string) => (await readAnnotations(xml))[id];
const usos = async (m: Awaited<ReturnType<typeof montar>>, id: string): Promise<number> => {
  const doc = conXml(m.estado.doc, 'check-in', await m.exportar());
  const scans = await scanProcesses(processesOf(doc).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map());
  return buildIndex(doc.catalog!, scans).uses[id]?.length ?? 0;
};

describe('bulk edits in a catalog tab: one applyCatalogEdits call, one undo entry (#811)', () => {
  it('type into all (Systems): both owner cells by Shift+ArrowDown, F2, Auditor, Ctrl/⌘+Enter; one undo restores both', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    const c = celda('Key card encoder', H['ownerRef.name']);
    await enfocar(c);
    await tecla(c, 'ArrowDown', { shiftKey: true });
    expect(seleccionadas()).toEqual(['Key card encoder · Owner', 'Property management system · Owner']);
    await tecla(document.activeElement!, 'ArrowUp');
    expect(seleccionadas()).toEqual(['Key card encoder · Owner']);
    await tecla(document.activeElement!, 'ArrowDown', { shiftKey: true });
    await tecla(document.activeElement!, 'F2');
    await escribir(editor()!, 'Aud');
    await tecla(editor()!, 'Enter', { metaKey: true });
    expect(editor()).toBeNull();
    expect(m.estado.llamadas).toBe(1);
    const k = objeto(m.estado.doc, 'system', KEY_ENCODER);
    const p = objeto(m.estado.doc, 'system', PMS);
    expect([k.revision, k.ownerRef, p.revision, p.ownerRef, p.url]).toEqual([2, AUDITOR, 4, AUDITOR, 'https://pms.example.test/']);
    expect(anuncio()).toBe(T.tabla.lote.guardadas(2));
    expect(await usos(m, `role/${AUDITOR}`)).toBe(4);
    expect(await usos(m, `role/${RECEPTIONIST}`)).toBe(4);
    // The selection is kept.
    expect(seleccionadas()).toEqual(['Key card encoder · Owner', 'Property management system · Owner']);
    await deshacer();
    const k2 = objeto(m.estado.doc, 'system', KEY_ENCODER);
    const p2 = objeto(m.estado.doc, 'system', PMS);
    expect([k2.revision, k2.ownerRef, p2.revision, p2.ownerRef]).toEqual([1, GHOST_ROLE, 3, RECEPTIONIST]);
  });

  it('paste a column: two descriptions in one operation, then two URLs; one catalog ⌘Z each', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    await enfocar(celda('Key card encoder', H.description));
    const e = await pegar('Encodes room keys\nFront desk and rooms');
    expect(e.defaultPrevented).toBe(true);
    expect(m.estado.escrituras).toBe(1);
    expect([objeto(m.estado.doc, 'system', KEY_ENCODER).description, objeto(m.estado.doc, 'system', KEY_ENCODER).revision]).toEqual(['Encodes room keys', 2]);
    expect([objeto(m.estado.doc, 'system', PMS).description, objeto(m.estado.doc, 'system', PMS).revision]).toEqual(['Front desk and rooms', 4]);
    expect([...m.estado.deshacer!.change.updated].sort()).toEqual([`system/${KEY_ENCODER}`, `system/${PMS}`].sort());
    await enfocar(celda('Key card encoder', H.url));
    await pegar('https://keys.example.test/\nhttps://pms.example.test/v2');
    expect(m.estado.escrituras).toBe(2);
    expect([objeto(m.estado.doc, 'system', KEY_ENCODER).url, objeto(m.estado.doc, 'system', PMS).url]).toEqual(['https://keys.example.test/', 'https://pms.example.test/v2']);
    await deshacer();
    expect([objeto(m.estado.doc, 'system', KEY_ENCODER).url, objeto(m.estado.doc, 'system', PMS).url]).toEqual([undefined, 'https://pms.example.test/']);
    expect(objeto(m.estado.doc, 'system', KEY_ENCODER).description).toBe('Encodes room keys');
  });

  it('a paste that re-sorts its row out of the drawn window (Roles + 120, sorted by Name) keeps the focus on the active cell, which follows the row; ⌘Z undoes it', async () => {
    const base = hotelTables();
    const extra: CatalogObject[] = Array.from({ length: 120 }, (_, i) => ({ type: 'role', id: `role-q${String(i).padStart(11, '0')}`, name: `Role ${String(i).padStart(3, '0')}`, revision: 1 }));
    const m = await montar({ ...base, catalog: [...base.catalog!, ...extra] });
    await pestana('Roles');
    const ordenar = async (): Promise<void> => {
      const b = [...dialogo().querySelectorAll<HTMLButtonElement>('thead .tabla-orden')].find((x) => x.textContent!.startsWith(H.name))!;
      await act(async () => { b.click(); });
    };
    await ordenar();
    if (filas()[0]!.querySelector('th')!.textContent !== 'Auditor') await ordenar();
    expect(filas()[0]!.querySelector('th')!.textContent).toBe('Auditor');
    // The first focus of the initial cell (no click): the active cell must still be keyed to its row.
    await act(async () => { celda('Auditor', H.name).focus(); });
    await pegar('Zzz auditor');
    expect(objeto(m.estado.doc, 'role', AUDITOR).name).toBe('Zzz auditor');
    // Sorted last, far outside the 80 rows drawn first: drawn again and focused.
    await esperar(() => { expect(document.activeElement).toBe(celda('Zzz auditor', H.name)); });
    await deshacer();
    expect(objeto(m.estado.doc, 'role', AUDITOR).name).toBe('Auditor');
    await esperar(() => { expect(document.activeElement).toBe(celda('Auditor', H.name)); });
  });

  it('QA of #811 (3): a selection extended past the drawn rows keeps the focus on its anchor; ⌘C, ⌘D and Delete act on all of it', async () => {
    const base = hotelTables();
    const extra: CatalogObject[] = Array.from({ length: 120 }, (_, i) => ({ type: 'role', id: `role-q${String(i).padStart(11, '0')}`, name: `Role ${String(i).padStart(3, '0')}`, revision: 1 }));
    const m = await montar({ ...base, catalog: [...base.catalog!, ...extra] });
    await pestana('Roles');
    const ancla = filas()[0]!.querySelector('th')!.textContent!;
    await enfocar(celda(ancla, H.description));
    const anclaCelda = document.activeElement;
    for (let i = 0; i < 3; i += 1) await tecla(document.activeElement!, 'PageDown', { shiftKey: true });
    expect(document.activeElement).toBe(anclaCelda);
    await tecla(document.activeElement!, 'End', { shiftKey: true, metaKey: true });
    expect(document.activeElement).toBe(anclaCelda);
    // Shift+⌘End reaches the last cell (the columns to its right too): the column alone again, by pages.
    await enfocar(anclaCelda as HTMLElement);
    for (let i = 0; i < 3; i += 1) await tecla(document.activeElement!, 'PageDown', { shiftKey: true });
    expect(document.activeElement).toBe(anclaCelda);
    expect((await copiar()).split('\n')).toHaveLength(124 + 1);
    // One value fills the whole selection, Delete clears it: one write each.
    await pegar('Bulk');
    expect(m.estado.doc.catalog!.filter((o) => o.type === 'role' && o.description === 'Bulk')).toHaveLength(124);
    expect(document.activeElement).toBe(anclaCelda);
    await tecla(document.activeElement!, 'Delete');
    expect(m.estado.doc.catalog!.filter((o) => o.type === 'role' && o.description !== undefined)).toHaveLength(0);
    expect(m.estado.escrituras).toBe(2);
  });

  it('QA of #811: a bulk write that makes its rows leave the filter keeps them shown and focused, as a single edit does; ⌘Z undoes it', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    const filtro = dialogo().querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filtro, 'property');
      filtro.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(filas().map((tr) => tr.querySelector('th')!.textContent)).toEqual(['Property management system']);
    await enfocar(celda('Property management system', H.name));
    await pegar('Hotel system');
    expect(objeto(m.estado.doc, 'system', PMS).name).toBe('Hotel system');
    expect(filas().map((tr) => tr.querySelector('th')!.textContent)).toEqual(['Hotel system']);
    expect(document.activeElement).toBe(celda('Hotel system', H.name));
    // The visible sentence, not only the live region.
    expect(dialogo().querySelector('.tabla-resultado')!.textContent).toBe(T.tabla.lote.guardadas(1));
    // A paste that changes nothing leaves the live region empty, not the last «Saved» (QA of #871, round 2).
    await pegar('Hotel system');
    expect(anuncio()).toBe('');
    await deshacer();
    expect(objeto(m.estado.doc, 'system', PMS).name).toBe('Property management system');
    // The undo clears the visible sentence.
    expect(dialogo().querySelector('.tabla-resultado')).toBeNull();
  });

  it('QA of #811: ⌘-click toggling a row off moves the active cell to a row still selected, so ⌘Enter does not write the removed row', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    await enfocar(celda('Property management system', H.name));
    const cmdClick = async (c: HTMLElement): Promise<void> => { await act(async () => { c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey: true, button: 0 })); }); };
    await cmdClick(celda('Key card encoder', H.name));
    expect(document.activeElement).toBe(celda('Key card encoder', H.name));
    await cmdClick(celda('Key card encoder', H.name));
    expect(document.activeElement).toBe(celda('Property management system', H.name));
    await tecla(document.activeElement!, 'F2');
    await escribir(editor()!, 'Hotel system');
    await tecla(editor()!, 'Enter', { ctrlKey: true });
    expect(objeto(m.estado.doc, 'system', PMS).name).toBe('Hotel system');
    expect(objeto(m.estado.doc, 'system', KEY_ENCODER).name).toBe('Key card encoder');
  });

  it('QA of #871 (round 2): ⌘-click on five row headers one after another selects five rows; toggling two off leaves three', async () => {
    const base = hotelTables();
    const extra: CatalogObject[] = Array.from({ length: 2 }, (_, i) => ({ type: 'role', id: `role-q${String(i).padStart(11, '0')}`, name: `Role ${i}`, revision: 1 }));
    await montar({ ...base, catalog: [...base.catalog!, ...extra] });
    await pestana('Roles');
    const nombres = filas().map((tr) => tr.querySelector('th')!.textContent!).slice(0, 5);
    expect(nombres).toHaveLength(5);
    const cmdClick = async (c: HTMLElement): Promise<void> => { await act(async () => { c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey: true, button: 0 })); }); };
    const filasElegidas = (): string[] => [...new Set(seleccionadas().map((x) => x.split(' · ')[0]!))];
    await enfocar(celda(nombres[0]!, H.name));
    for (const n of nombres.slice(1)) await cmdClick(celda(n, H.name));
    expect(filasElegidas()).toEqual(nombres);
    await cmdClick(celda(nombres[1]!, H.name));
    await cmdClick(celda(nombres[3]!, H.name));
    expect(filasElegidas()).toEqual([nombres[0], nombres[2], nombres[4]]);
  });

  it('refused paste: a bad URL writes nothing, lists exactly that cell and marks it; Esc dismisses the list; the fixed text applies', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    const antes = textos(m.estado.doc);
    await enfocar(celda('Key card encoder', H.url));
    await pegar('not a url\nhttps://pms.example.test/v2');
    expect(m.estado.escrituras).toBe(0);
    expect(textos(m.estado.doc)).toEqual(antes);
    expect(lista()).toEqual([`Key card encoder · URL: ${T.catalogo.panel.urlInvalida}`]);
    expect(lista()[0]).toMatch(/http/);
    expect(marcadas()).toEqual(['Key card encoder · URL']);
    expect(anuncio()).toBe(`${T.tabla.lote.rechazadas(1)} ${lista()[0]}`);
    // An entry moves the active cell to its cell.
    await enfocar(celda('Property management system', H.name));
    await act(async () => { dialogo().querySelector<HTMLButtonElement>('.tabla-rechazos li button')!.click(); });
    await asentar();
    expect(document.activeElement).toBe(celda('Key card encoder', H.url));
    // Esc dismisses the list, not the dialog.
    const esc = await tecla(document.activeElement!, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(dialogo().querySelector('.tabla-rechazos')).toBeNull();
    expect(marcadas()).toEqual([]);
    await pegar('https://keys.example.test/\nhttps://pms.example.test/v2');
    expect(m.estado.escrituras).toBe(1);
    expect(objeto(m.estado.doc, 'system', PMS).url).toBe('https://pms.example.test/v2');
  });

  it('existence check (Roles, Advanced on): both unitRef cells refused, every one named; nothing written', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await pestana('Roles');
    await enfocar(celda('Receptionist', H.unitRef));
    await pegar(`${PMS}\nunit-h0n0n3x1st00`);
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([
      `Receptionist · ${H.unitRef}: ${T.tabla.motivo.sinReferencia('unit', PMS)}`,
      `Shift supervisor · ${H.unitRef}: ${T.tabla.motivo.sinReferencia('unit', 'unit-h0n0n3x1st00')}`,
    ]);
    expect(marcadas()).toEqual([`Receptionist · ${H.unitRef}`, `Shift supervisor · ${H.unitRef}`]);
  });

  it('exact copy (Systems, Advanced on, ten columns, both rows); pasted back it writes nothing and keeps the undo entry', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await pestana('Systems');
    const id = celda('Key card encoder', H.id);
    await enfocar(id);
    const todo = await tecla(id, 'a', { metaKey: true });
    expect(todo.defaultPrevented).toBe(true);
    const texto = await copiar();
    expect(texto).toBe(`constructor\tKey card encoder\t\t1\t${GHOST_ROLE}\t[${GHOST_ROLE}]\t\t\t\t\n${PMS}\tProperty management system\t\t3\t${RECEPTIONIST}\tReceptionist\thttps://pms.example.test/\t\t\t\n`);
    await enfocar(celda('Key card encoder', H.id));
    await pegar(texto);
    expect(m.estado.escrituras).toBe(0);
    expect(m.estado.deshacer).toBeNull();
    expect(lista()).toEqual([]);
    expect(anuncio()).toBe('');
    // With an undo entry: a paste of what is stored keeps it.
    await enfocar(celda('Property management system', H.description));
    await pegar('Front desk');
    const entrada = m.estado.deshacer;
    expect(entrada).not.toBeNull();
    await enfocar(celda('Key card encoder', H.id));
    await tecla(document.activeElement!, 'a', { metaKey: true });
    const otra = await copiar();
    await enfocar(celda('Key card encoder', H.id));
    await pegar(otra);
    expect(m.estado.escrituras).toBe(1);
    expect(m.estado.deshacer).toBe(entrada);
    expect(lista()).toEqual([]);
  });

  it('formula prefix (Documents, Units): only the first character is protected; both paste back as no-ops', async () => {
    const m = await montar(hotelTables());
    await pestana('Documents');
    // Only Name, Description and Attributes shown, as #824's column chooser leaves them.
    for (const h of [H.revision, H['ownerRef.name'], H.url, H['attachment.name'], H['attachment.size']]) {
      const caja = [...dialogo().querySelectorAll<HTMLLabelElement>('.tabla-columnas label')].find((l) => l.textContent === h)!.querySelector('input')!;
      await act(async () => { caja.click(); });
    }
    await seleccionar(celda('Invoice template', H.description), celda('Invoice template', H.attributes));
    const t = await copiar();
    expect(t).toBe('"\'=HYPERLINK(""https://x.test"")"\t"[{""name"":""Retention"",""value"":""-7 years""},{""name"":""Format"",""value"":""A4; landscape""}]"\n');
    await pegar(t);
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([]);
    await pestana('Units');
    await enfocar(celda('Finance', H.description));
    const u = await copiar();
    expect(u).toBe("'@finance; back office\n");
    await pegar(u);
    expect(m.estado.escrituras).toBe(0);
    expect(objeto(m.estado.doc, 'unit', FINANCE).description).toBe('@finance; back office');
  });

  it('companion cells: a name pasted into a name cell writes nothing; the announcement counts it', async () => {
    const m = await montar(hotelTables());
    await pestana('Roles');
    await enfocar(celda('Receptionist', H['unitRef.name']));
    await pegar('Finance');
    expect(m.estado.llamadas).toBe(0);
    expect(anuncio()).toBe(T.tabla.lote.companeras(1));
    // A name that is the reference's own is ignored silently: nothing is said (the last sentence is cleared).
    await pegar('Reception desk');
    expect(anuncio()).toBe('');
    expect(m.estado.escrituras).toBe(0);
  });

  it('cycle inside one paste (Units, Advanced on): Operations under Finance and Finance under Operations, refused parent-cycle, nothing written', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await pestana('Units');
    await enfocar(celda('Operations', H.parentRef));
    // Operations, Front office, Reception desk, Finance: the two in the middle as they are.
    await pegar(`${FINANCE}\n${OPERATIONS}\nunit-h2fr0n7t9f3c\n${OPERATIONS}`);
    expect(m.estado.escrituras).toBe(0);
    expect(marcadas()).toEqual([`Operations · ${H.parentRef}`, `Finance · ${H.parentRef}`]);
    expect(lista()).toEqual([
      `Operations · ${H.parentRef}: ${T.tabla.motivo.ciclo('Operations', 'Finance')}`,
      `Finance · ${H.parentRef}: ${T.tabla.motivo.ciclo('Finance', 'Operations')}`,
    ]);
  });

  it('read-only and size refusals: changed id and revision cells are named; a block too tall gives both sizes', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await pestana('Systems');
    await enfocar(celda('Key card encoder', H.id));
    await pegar('constructor2\tKey card encoder\t\t5');
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([`Key card encoder · ${H.id}: ${T.tabla.identidad}`, `Key card encoder · ${H.revision}: ${T.tabla.identidad}`]);
    await enfocar(celda('Property management system', H.description));
    await pegar('a\nb\nc');
    expect(m.estado.escrituras).toBe(0);
    expect(dialogo().querySelector('.tabla-rechazos p')!.textContent).toBe(T.tabla.lote.noCabe(3, 1, 1, 8));
    expect(anuncio()).toBe(T.tabla.lote.noCabe(3, 1, 1, 8));
  });

  it('a pasted catalog cell with a control character is refused, naming the code point', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    await enfocar(celda('Key card encoder', H.description));
    await pegar('ok\nbad\u0001');
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([`Property management system · ${H.description}: ${T.tabla.lote.controlCatalogo('U+0001')}`]);
  });

  it('clear on a selection holding a catalog name is refused, nothing written; without it the fields become absent', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    await seleccionar(celda('Property management system', H.name), celda('Property management system', H.url));
    await tecla(document.activeElement!, 'Delete');
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([`Property management system · ${H.name}: ${T.catalogo.panel.nombreVacio}`]);
    await seleccionar(celda('Property management system', H['ownerRef.name']), celda('Property management system', H.url));
    await tecla(document.activeElement!, 'Backspace');
    const p = objeto(m.estado.doc, 'system', PMS);
    expect([p.ownerRef, p.url, p.revision]).toEqual([undefined, undefined, 4]);
    expect(anuncio()).toBe(T.tabla.lote.guardadas(2));
  });

  it('fill down a reference by its name cell gives the top row’s id; one undo entry; a dangling top id is refused, never copied', async () => {
    const m = await montar(hotelTables());
    await pestana('Roles');
    await seleccionar(celda('Receptionist', H['unitRef.name']), celda('Shift supervisor', H['unitRef.name']));
    const e = await tecla(document.activeElement!, 'd', { metaKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(objeto(m.estado.doc, 'role', 'role-h6sh3f8t2s7v').unitRef).toBe('unit-h3rc6p1d5k8e');
    expect(m.estado.escrituras).toBe(1);
    await pestana('Systems');
    await seleccionar(celda('Key card encoder', H['ownerRef.name']), celda('Property management system', H['ownerRef.name']));
    await tecla(document.activeElement!, 'd', { metaKey: true });
    expect(objeto(m.estado.doc, 'system', PMS).ownerRef).toBe(RECEPTIONIST);
    expect(m.estado.escrituras).toBe(1);
    expect(lista()).toEqual([`Property management system · ${H['ownerRef.name']}: ${T.tabla.motivo.sinReferencia('role', GHOST_ROLE)}`]);
  });

  it('re-sorting: a 2 × 3 selection keeps its cells', async () => {
    await montar(hotelTables());
    await pestana('Roles');
    await seleccionar(celda('Receptionist', H.name), celda('Shift supervisor', H.revision));
    const antes = seleccionadas().sort();
    expect(antes).toHaveLength(6);
    const orden = [...dialogo().querySelectorAll<HTMLButtonElement>('.tabla-orden')].find((b) => b.firstChild?.textContent === H.name)!;
    await act(async () => { orden.click(); });
    await act(async () => { orden.click(); });
    expect(filas().map((r) => r.querySelector('th')!.textContent)).toEqual(['Shift supervisor', 'Receptionist', 'Billing clerk', 'Auditor']);
    expect(seleccionadas().sort()).toEqual(antes);
  });

  it('the paste in an open editor is that cell’s text: one cell is inserted, several cells or a line break into a single-line cell are refused aloud', async () => {
    const m = await montar(hotelTables());
    await pestana('Systems');
    const c = celda('Key card encoder', H.name);
    await enfocar(c);
    await tecla(c, 'F2');
    await escribir(editor()!, '');
    await act(async () => { editor()!.focus(); });
    const e1 = await pegar('"Card \tencoder"\r\n');
    expect(e1.defaultPrevented).toBe(true);
    expect(editor()!.value).toBe('Card \tencoder');
    await pegar('a\tb');
    expect(anuncio()).toBe(T.tabla.lote.unaLinea);
    expect(editor()!.value).toBe('Card \tencoder');
    await pegar('"one\ntwo"');
    expect(anuncio()).toBe(T.tabla.lote.unaLinea);
    expect(m.estado.llamadas).toBe(0);
  });

  it('ES: a refused paste is listed in Spanish', async () => {
    setLocale('es');
    const m = await montar(hotelTables());
    await pestana('Sistemas');
    await enfocar(celda('Key card encoder', ES.tablas.encabezados.url));
    await pegar('not a url');
    expect(m.estado.escrituras).toBe(0);
    expect(lista()).toEqual([`Key card encoder · URL: ${ES.catalogo.panel.urlInvalida}`]);
    expect(anuncio()).toBe(`${ES.tabla.lote.rechazadas(1)} ${lista()[0]}`);
  });
});

describe('bulk edits in Elements: one escritor.lote, one ⌘Z (#811)', () => {
  it('exact copy (Check-in, Advanced on) of systemRef … documentRef.name; pasted back no command; R copies', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    await seleccionar(celda('Greet guest', H.systemRef), celda('Take payment', H['documentRef.name']));
    const t = await copiar();
    expect(t).toBe(`\t\t\t\n${PMS}\tProperty management system\t\t\n${KEY_ENCODER}; ${PMS}\tKey card encoder; Property management system\t${GHOST_DOC}\t[${GHOST_DOC}]\n`);
    await pegar(t);
    expect(pasos(m.pila)).toBe(0);
    expect(m.estado.revision).toBe(0);
    expect(lista()).toEqual([]);
    await seleccionar(celda('Greet guest', H.R), celda('Take payment', H.R));
    expect(await copiar()).toBe(`${RECEPTIONIST}\n${RECEPTIONIST}\n${BILLING_CLERK}\n`);
  });

  it('copy one row onto another: Verify booking’s four cells onto Greet guest; one ⌘Z; no ignored-cell note', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    await seleccionar(celda('Verify booking', H.systemRef), celda('Verify booking', H['documentRef.name']));
    const t = await copiar();
    await enfocar(celda('Greet guest', H.systemRef));
    await pegar(t);
    expect((await anotaciones(await m.exportar(), 'Task_Greet'))!.refs).toEqual({ systemRef: [PMS] });
    expect(pasos(m.pila)).toBe(1);
    expect(anuncio()).toBe(T.tabla.lote.guardadas(1));
    await deshacer();
    expect((await anotaciones(await m.exportar(), 'Task_Greet'))!.refs).toBeUndefined();
  });

  it('type into all (Elements): I of the three tasks := Auditor; one ⌘Z; equal to annotateElements with withRaciLetter; Auditor 4 uses', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const antes = await m.exportar();
    await seleccionar(celda('Greet guest', H['I.name']), celda('Take payment', H['I.name']));
    await tecla(document.activeElement!, 'F2');
    await escribir(editor()!, 'aud');
    await tecla(editor()!, 'Enter');
    await tecla(editor()!, 'Enter', { ctrlKey: true });
    expect(editor()).toBeNull();
    expect(pasos(m.pila)).toBe(1);
    const xml = await m.exportar();
    const leidas = await readAnnotations(xml);
    for (const id of ['Task_Greet', 'Task_Verify', 'Task_Payment']) expect(leidas[id]!.responsibilities!.filter((r) => r.type === 'I')).toEqual([{ type: 'I', roleRef: AUDITOR }]);
    const previas = await readAnnotations(antes);
    const oraculo = await annotateElements(antes, ['Task_Greet', 'Task_Verify', 'Task_Payment'].map((elementId) => ({ elementId, responsibilities: withRaciLetter(previas[elementId]!.responsibilities ?? [], 'I', [AUDITOR]) })));
    expect(leidas).toEqual(await readAnnotations(oraculo.xml));
    expect(await usos(m, `role/${AUDITOR}`)).toBe(4);
    await deshacer();
    expect(await m.exportar()).toBe(antes);
  });

  it('fill down (⌘D) on Inputs from Verify booking to Take payment: input := Registration card, other kinds kept; one ⌘Z', async () => {
    const m = await montar(hotelTables());
    await elementos();
    await seleccionar(celda('Verify booking', H['input.name']), celda('Take payment', H['input.name']));
    await tecla(document.activeElement!, 'd', { metaKey: true });
    expect((await anotaciones(await m.exportar(), 'Task_Payment'))!.refs).toEqual({ systemRef: [KEY_ENCODER, PMS], output: [INVOICE_TPL], documentRef: [GHOST_DOC], input: [REG_CARD] });
    expect(pasos(m.pila)).toBe(1);
  });

  it('clear (Delete, Advanced off) from name to R.name of Greet guest: name, documentation, R removed; 3 read-only cells left; one ⌘Z restores', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const antes = await m.exportar();
    await seleccionar(celda('Greet guest', H.name), celda('Greet guest', H['R.name']));
    await tecla(document.activeElement!, 'Delete');
    expect(anuncio()).toBe(`${T.tabla.lote.guardadas(3)} ${T.tabla.lote.intactas(3)}`);
    expect(await anotaciones(await m.exportar(), 'Task_Greet')).toBeUndefined();
    expect(m.elemento('Task_Greet')!.businessObject.name).toBeUndefined();
    expect(pasos(m.pila)).toBe(1);
    await deshacer();
    expect(await m.exportar()).toBe(antes);
    expect(m.container.querySelector('[data-element-id="Task_Greet"] text')!.textContent).toBe('Greet guest');
  });

  it('refused element paste (Advanced on): C of the three tasks; nothing written, the stack unchanged, Verify booking named', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    const xml = await m.exportar();
    await enfocar(celda('Greet guest', H.C));
    await pegar(`${AUDITOR}\n${GHOST_ROLE}\n${AUDITOR}`);
    expect(m.pila.canUndo()).toBe(false);
    expect(await m.exportar()).toBe(xml);
    expect(lista()).toEqual([`Verify booking · ${H.C}: ${T.tabla.motivo.sinReferencia('role', GHOST_ROLE)}`]);
    expect(marcadas()).toEqual([`Verify booking · ${H.C}`]);
  });

  it('hostile held ids (QA of #870) round-trip: copy → paste back is a no-op, the held list plus an id is written whole, another row refuses them whole', async () => {
    const hostiles = ['z;w', 'a,b', 'q"x', 'c\\d', '[legacy]', 'f\tg', 'h\ni', 'x y', 'constructor', '__proto__', '=sum'];
    const base = hotelTables();
    const fuente = processesOf(base).find((p) => p.slug === 'check-in')!.model.xml;
    const sembrado = (await annotateElements(fuente, [{ elementId: 'Task_Greet', refs: { systemRef: hostiles } }])).xml;
    const m = await montar(conXml(base, 'check-in', sembrado), { mostrarIds: true });
    await elementos();
    const sistemas = async (id: string): Promise<readonly string[] | undefined> => (await anotaciones(await m.exportar(), id))?.refs?.systemRef;
    const held = (await sistemas('Task_Greet'))!;
    expect(held).toEqual(hostiles);
    const antes = await m.exportar();
    expect(celda('Greet guest', H.systemRef).textContent).toBe(formatIdListCell(held));
    // Copy: the id cell and its name cell, TSV-quoted on top of the JSON array; parsed back to the same text.
    await seleccionar(celda('Greet guest', H.systemRef), celda('Greet guest', H['systemRef.name']));
    const t = await copiar();
    expect(t.startsWith(tsvCell(formatIdListCell(held)) + '\t')).toBe(true);
    expect(parseTsv(t)[0]![0]).toBe(formatIdListCell(held));
    // Pasted back over itself: nothing written, nothing announced, same bytes.
    await pegar(t);
    expect(lista()).toEqual([]);
    expect(pasos(m.pila)).toBe(0);
    expect(await m.exportar()).toBe(antes);
    // On its own row the held list plus one catalog id is written exactly: nothing split, nothing lost.
    await enfocar(celda('Greet guest', H.systemRef));
    await pegar(tsvCell(formatIdListCell([...held, PMS])));
    expect(lista()).toEqual([]);
    expect(await sistemas('Task_Greet')).toEqual([...held, PMS]);
    expect(pasos(m.pila)).toBe(1);
    await deshacer();
    expect(await m.exportar()).toBe(antes);
    // Onto another row, by paste, fill down (id or name column) or ⌘Enter, the held ids are new there:
    // #810's existence rule refuses the cell naming the first unknown id whole (never a piece of it).
    const refusal = [`Verify booking · ${H.systemRef}: ${T.tabla.motivo.sinReferencia('system', 'z;w')}`];
    await enfocar(celda('Verify booking', H.systemRef));
    await pegar(t);
    expect(lista()).toEqual(refusal);
    for (const columna of [H.systemRef, H['systemRef.name']]) {
      await seleccionar(celda('Greet guest', columna), celda('Verify booking', columna));
      await tecla(document.activeElement!, 'd', { metaKey: true });
      expect(lista()).toEqual(columna === H.systemRef ? refusal : [refusal[0]!.replace(H.systemRef, H['systemRef.name'])]);
    }
    await seleccionar(celda('Greet guest', H.systemRef), celda('Verify booking', H.systemRef));
    await tecla(document.activeElement!, 'F2');
    expect(editor()!.value).toBe(formatIdListCell(held));
    await tecla(editor()!, 'Enter', { ctrlKey: true });
    expect(lista()).toEqual(refusal);
    // No command after the undo above: its redo is still there.
    expect(m.pila.canRedo()).toBe(true);
    expect(await m.exportar()).toBe(antes);
  });

  it('a paste, fill down or clear that re-sorts Elements rows (sorted by Name) keeps the focus on the active cell; ⌘Z undoes each', async () => {
    const m = await montar(hotelTables());
    await elementos();
    // bpmn-js leaves an empty BPMNLabel after undoing a name, so the names are compared, not the bytes.
    const nombres = async (): Promise<string[]> => [...(await m.exportar()).matchAll(/<bpmn:task\b[^>]*>/g)].map((t) => t[0].match(/ name="([^"]*)"/)?.[1] ?? '');
    const antes = await nombres();
    const b = [...dialogo().querySelectorAll<HTMLButtonElement>('thead .tabla-orden')].find((x) => x.textContent!.startsWith(H.name))!;
    await act(async () => { b.click(); });
    const orden = (): string[] => filas().map((tr) => tr.querySelector('th')!.textContent!);
    const primero = 'Greet guest';
    expect(orden().indexOf(primero)).toBeLessThan(orden().length - 1);
    // Paste: Greet guest renamed to sort last.
    await enfocar(celda(primero, H.name));
    await pegar('Zzz last');
    await esperar(() => { expect(orden()).toContain('Zzz last'); });
    expect(orden().at(-1)).toBe('Zzz last');
    expect(document.activeElement).toBe(celda('Zzz last', H.name));
    expect(pasos(m.pila)).toBe(1);
    await deshacer();
    await esperar(() => { expect(orden()).toContain(primero); });
    expect(await nombres()).toEqual(antes);
    expect(document.activeElement?.closest('tbody')).not.toBeNull();
    // Fill down: Take payment's name into Verify booking.
    // (A Shift+click on the name cell, the row header, would select whole rows: Shift+ArrowDown instead.)
    await enfocar(celda('Take payment', H.name));
    await tecla(document.activeElement!, 'ArrowDown', { shiftKey: true });
    expect(seleccionadas()).toEqual([`Take payment · ${H.name}`, `Verify booking · ${H.name}`]);
    await tecla(document.activeElement!, 'd', { metaKey: true });
    await esperar(() => { expect(orden().filter((n) => n === 'Take payment')).toHaveLength(2); });
    expect(document.activeElement?.closest('tbody')).not.toBeNull();
    await deshacer();
    await esperar(() => { expect(orden()).toContain('Verify booking'); });
    expect(await nombres()).toEqual(antes);
    // Clear: Greet guest's name removed, the row now sorts by its id; the active cell follows it.
    await enfocar(celda('Greet guest', H.name));
    await tecla(document.activeElement!, 'Delete');
    await esperar(() => { expect(orden()).not.toContain('Greet guest'); });
    // The focused cell is the cleared row's name cell, wherever that row now sorts.
    const nuevo = orden().find((n) => !['Bill the stay', 'End_1', 'Start_1', 'Take payment', 'Verify booking'].includes(n))!;
    expect(document.activeElement).toBe(celda(nuevo, H.name));
    await deshacer();
    await esperar(() => { expect(orden()).toContain('Greet guest'); });
    expect(await nombres()).toEqual(antes);
  }, 20000);

  it('QA of #811 (1): a column whose last cell is empty, an empty cell alone and an all-empty block paste back as copied: no write, nothing said', async () => {
    const m = await montar(hotelTables());
    await elementos();
    const antes = await m.exportar();
    // Greet guest has documentation, Verify booking none.
    await enfocar(celda('Greet guest', H.documentation));
    await tecla(document.activeElement!, 'ArrowDown', { shiftKey: true });
    const t = await copiar();
    expect(t).toBe('Welcome the guest and ask for the booking reference.\n\n');
    await pegar(t);
    expect(pasos(m.pila)).toBe(0);
    expect(anuncio()).toBe('');
    expect(await m.exportar()).toBe(antes);
    // The empty cell alone, and an all-empty block (Verify booking and Take payment, Documentation).
    await enfocar(celda('Verify booking', H.documentation));
    expect(await copiar()).toBe('\n');
    await pegar('\n');
    await tecla(document.activeElement!, 'ArrowDown', { shiftKey: true });
    const vacias = await copiar();
    expect(vacias).toBe('\n\n');
    await pegar(vacias);
    expect(pasos(m.pila)).toBe(0);
    expect(await m.exportar()).toBe(antes);
    // The stated rule: a text that is only a line break is one empty cell; pasted on a cell that has text it clears it.
    await enfocar(celda('Greet guest', H.documentation));
    await pegar('\n');
    expect(pasos(m.pila)).toBe(1);
    expect((await anotaciones(await m.exportar(), 'Task_Greet'))!.documentation).toBeUndefined();
  });

  it('QA of #811 (2), #1426: a held id with spaces around it reads without them; copy → paste back keeps the file\'s text; fill down from it is refused as an id not in the catalog', async () => {
    const base = hotelTables();
    const fuente = processesOf(base).find((p) => p.slug === 'check-in')!.model.xml;
    // annotateElements trims ids: the spaced id is put in the XML by hand, as an older or edited file holds it.
    const sembrado = (await annotateElements(fuente, [{ elementId: 'Task_Greet', responsibilities: [{ type: 'R', roleRef: 'SPX' }], refs: { systemRef: ['SPX', PMS] } }])).xml.replaceAll('"SPX"', '" sp "');
    const m = await montar(conXml(base, 'check-in', sembrado), { mostrarIds: true });
    await elementos();
    const antes = await m.exportar();
    expect((await anotaciones(antes, 'Task_Greet'))!.responsibilities).toEqual([{ type: 'R', roleRef: 'sp' }]);
    expect(antes.match(/(?:roleRef|ref)=" sp "/g)).toEqual(['roleRef=" sp "', 'ref=" sp "']);
    for (const [id, nombre] of [[H.R, H['R.name']], [H.systemRef, H['systemRef.name']]] as const) {
      await seleccionar(celda('Greet guest', id), celda('Greet guest', nombre));
      await pegar(await copiar());
      expect(lista()).toEqual([]);
      expect(anuncio()).toBe('');
    }
    expect(pasos(m.pila)).toBe(0);
    expect(await m.exportar()).toBe(antes);
    await enfocar(celda('Greet guest', H.R));
    await tecla(document.activeElement!, 'ArrowDown', { shiftKey: true });
    await tecla(document.activeElement!, 'd', { metaKey: true });
    expect(lista()).toEqual([`Verify booking · ${H.R}: ${T.tabla.motivo.sinReferencia('role', 'sp')}`]);
    expect(pasos(m.pila)).toBe(0);
    expect(await m.exportar()).toBe(antes);
  });

  it('a pasted name with a control character is refused; a read-only cell of the pasted block that changes is refused', async () => {
    const m = await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    await enfocar(celda('Greet guest', H.name));
    await pegar('Greet\u0007\nVerify booking');
    expect(lista()).toEqual([`Greet guest · ${H.name}: ${T.tabla.motivo.control('U+0007')}`]);
    await enfocar(celda('Greet guest', H.id));
    await pegar('Task_X\tGreet');
    expect(lista()).toEqual([`Greet guest · ${H.id}: ${T.tabla.delDiagrama}`]);
    expect(pasos(m.pila)).toBe(0);
  });

});
