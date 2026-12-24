// @vitest-environment jsdom
/**
 * Editing catalog objects in the tables view (#809): the catalog tabs over #820's "Hotel tables",
 * written through the app's path — `applyCatalogEdits` (#805) with the row's revision, the undo
 * entry of «Undo last catalog change» (`nextCatalogUndo`), the live catalog given back as a prop.
 * The harness does what `App.tsx`'s `editarCeldaCatalogo` does (a version 3 fixture never asks the
 * upgrade); the shell's side (Properties picker, RACI header, ⌘Z through the app) is `App.test.tsx`.
 */
import {
  applyCatalogEdits, catalogObjectText, processesOf, updateCatalogObject,
  type CatalogEdit, type CatalogEditsResult, type CatalogFields, type CatalogObject, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GHOST_ROLE, INVOICE_TPL, KEY_ENCODER, PMS, REG_CARD, hotelTables } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { nextCatalogUndo, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { buildIndex, scanProcesses } from './catalogo';
import { setLocale } from './i18n';
import { mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { catalogToken } from './project';
import { TablesView } from './TablesView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECEPTIONIST = 'role-h5rc9p4t1n6s';
const AUDITOR = 'role-h8ad7t0r3x5q';
const OPERATIONS = 'unit-h1op5r8t2n4s';
const FINANCE = 'unit-h4fn2c3e7a9z';

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); localStorage.clear(); });

interface Estado { doc: ProjectDocument; deshacer: CatalogUndoEntry | null; escrituras: number }

/** Mounts the view over `inicial` with the app's catalog path; `estado` is what the app would hold. */
async function montar(inicial: ProjectDocument, { mostrarIds = false } = {}) {
  const estado: Estado = { doc: inicial, deshacer: null, escrituras: 0 };
  let fijar: (doc: ProjectDocument) => void = () => {};
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [doc, setDoc] = useState(inicial);
    const [deshacer, setDeshacer] = useState<CatalogUndoEntry | null>(null);
    fijar = (d) => { estado.doc = d; setDoc(d); };
    async function editar(ediciones: readonly CatalogEdit[]): Promise<CatalogEditsResult | null> {
      const antes = estado.doc;
      const r = applyCatalogEdits(antes, ediciones);
      if (r.refusals.length > 0 || !r.changed) return r;
      estado.escrituras += 1;
      fijar(r.document);
      estado.deshacer = nextCatalogUndo(estado.deshacer, antes, r);
      setDeshacer(estado.deshacer);
      return r;
    }
    return <TablesView leer={async () => ({ documento: inicial, enLienzo: 'check-in' })} mostrarIds={mostrarIds}
      catalogo={doc.catalog} onEditarCatalogo={editar} puedeDeshacerCatalogo={deshacer !== null}
      onDeshacerCatalogo={() => {
        if (estado.deshacer === null) return false;
        fijar(undoCatalogChange(estado.doc, estado.deshacer));
        estado.deshacer = null;
        setDeshacer(null);
        return true;
      }}
      onExportar={() => {}} onAbrirObjeto={() => {}} onIr={() => {}} onCerrar={() => {}} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
  return { estado, fijar: async (doc: ProjectDocument) => { await act(async () => { fijar(doc); }); } };
}

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.tablas')!;
const cabeceras = (): string[] => [...dialogo().querySelectorAll('thead th')].map((th) => th.querySelector('.tabla-orden')?.firstChild?.textContent ?? th.textContent!);
/** The cell of row `fila` (its name) under the column headed `columna`. */
function celda(fila: string, columna: string): HTMLElement {
  const i = cabeceras().indexOf(columna);
  const tr = [...dialogo().querySelectorAll<HTMLElement>('tbody tr[data-fila]')].find((r) => r.querySelector('th')?.textContent === fila);
  if (tr === undefined || i < 0) throw new Error(`no cell ${fila} / ${columna}`);
  return tr.children[i] as HTMLElement;
}
async function pestana(nombre: string): Promise<void> {
  const tab = [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === nombre)!;
  await act(async () => { tab.click(); });
}
const tecla = async (el: Element, key: string, extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => { el.dispatchEvent(e); });
  // A commit answers after a turn of the event loop.
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
  return e;
};
const editor = (): HTMLInputElement | HTMLTextAreaElement | null => dialogo().querySelector('.tabla-editor');
const anuncio = (): string => dialogo().querySelector('.tabla-anuncio')!.textContent!.replace(/\u00a0$/, '');
const rechazo = (): string | null => dialogo().querySelector('.tabla-rechazo')?.textContent ?? null;
const opciones = (): string[] => [...dialogo().querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent!);
async function escribir(campo: HTMLInputElement | HTMLTextAreaElement, texto: string): Promise<void> {
  const proto = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}
/** F2 on the cell, the text typed, then Enter. */
async function editarCelda(fila: string, columna: string, texto: string): Promise<void> {
  const c = celda(fila, columna);
  await act(async () => { c.focus(); });
  await tecla(c, 'F2');
  await escribir(editor()!, texto);
  await tecla(editor()!, 'Enter');
}
const objeto = (doc: ProjectDocument, type: string, id: string): CatalogObject => doc.catalog!.find((o) => o.type === type && o.id === id)!;
const textos = (doc: ProjectDocument): Map<string, string> => new Map(doc.catalog!.map((o) => [`${o.type}/${o.id}`, catalogObjectText(o)]));
const deshacer = async (extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => tecla(document.activeElement!, 'z', { metaKey: true, ...extra });

describe('a catalog cell is written through the catalog operation (#809)', () => {
  it('rename: Receptionist → Front desk agent at revision 2, nothing else changed, announced under the new name; ⌘Z undoes it once', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    await editarCelda('Receptionist', 'Name', 'Front desk agent');
    expect(editor()).toBeNull();
    const recepcion = objeto(estado.doc, 'role', RECEPTIONIST);
    expect([recepcion.name, recepcion.revision]).toEqual(['Front desk agent', 2]);
    const antes = textos(inicial);
    for (const [clave, texto] of textos(estado.doc)) if (clave !== `role/${RECEPTIONIST}`) expect(texto, clave).toBe(antes.get(clave));
    expect(processesOf(estado.doc).map((p) => p.model.xml)).toEqual(processesOf(inicial).map((p) => p.model.xml));
    // QA of #807 (6): the announcement names the row as it is now.
    expect(anuncio()).toBe(T.tabla.guardado('Name', 'Front desk agent'));
    expect(celda('Front desk agent', 'Revision').textContent).toBe('2');

    const e = await deshacer();
    expect(e.defaultPrevented).toBe(true);
    expect([objeto(estado.doc, 'role', RECEPTIONIST).name, objeto(estado.doc, 'role', RECEPTIONIST).revision]).toEqual(['Receptionist', 1]);
    expect(celda('Receptionist', 'Revision').textContent).toBe('1');
    expect(anuncio()).toBe(T.tabla.deshecho);
    await deshacer();
    expect(anuncio()).toBe(T.tabla.nadaQueDeshacer);
    await deshacer({ shiftKey: true });
    expect(anuncio()).toBe(T.tabla.sinRehacer);
  });

  it('a no-op writes nothing and keeps the undo entry: outer spaces, the same unit picked, an empty description; ⌘Z then restores Auditor', async () => {
    const { estado } = await montar(hotelTables());
    await editarCelda('Auditor', 'Name', 'Internal auditor');
    const entrada = estado.deshacer;
    expect(entrada).not.toBeNull();
    const despues = estado.doc;
    const token = catalogToken(despues);
    const escrituras = estado.escrituras;

    await editarCelda('Receptionist', 'Name', ' Receptionist ');
    expect(editor()).toBeNull();
    // Nothing was written, so nothing is announced as saved (QA of #869).
    expect(anuncio()).not.toBe(T.tabla.guardado('Name', 'Receptionist'));
    // The same unit, picked again: F2 shows every option with the current one chosen; Enter.
    const unidad = celda('Receptionist', 'Unit');
    await act(async () => { unidad.focus(); });
    await tecla(unidad, 'F2');
    expect(dialogo().querySelector('[role="option"][aria-selected="true"]')!.textContent).toBe('Reception desk');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    const descripcion = celda('Receptionist', 'Description');
    await act(async () => { descripcion.focus(); });
    await tecla(descripcion, 'F2');
    await tecla(editor()!, 'Enter');

    expect(estado.doc).toBe(despues);
    expect(catalogToken(estado.doc)).toBe(token);
    expect(estado.escrituras).toBe(escrituras);
    expect(objeto(estado.doc, 'role', RECEPTIONIST).revision).toBe(1);
    expect(estado.deshacer).toBe(entrada);
    await deshacer();
    expect(objeto(estado.doc, 'role', AUDITOR).name).toBe('Auditor');
  });

  it('pick a reference: PMS owner → Auditor through the picker (None, then the four roles); revision 4, uses Auditor 3 and Receptionist 4', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    await pestana('Systems');
    const duenio = celda('Property management system', 'Owner');
    await act(async () => { duenio.focus(); });
    await tecla(duenio, 'F2');
    expect(editor()!.getAttribute('role')).toBe('combobox');
    expect(editor()!.getAttribute('aria-label')).toBe(T.tabla.editor('Owner', 'Property management system'));
    expect(opciones()).toEqual(['None', 'Auditor', 'Billing clerk', 'Receptionist', 'Shift supervisor']);
    await escribir(editor()!, 'aud');
    expect(opciones()).toEqual(['Auditor']);
    await tecla(editor()!, 'ArrowDown');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    const pms = objeto(estado.doc, 'system', PMS);
    expect([pms.ownerRef, pms.revision]).toEqual([AUDITOR, 4]);
    expect(celda('Property management system', 'Owner').textContent).toBe('Auditor');
    const scans = await scanProcesses(processesOf(estado.doc).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map());
    const usos = (antes: ProjectDocument, id: string): number => buildIndex(antes.catalog!, scans).uses[`role/${id}`]!.length;
    expect([usos(inicial, AUDITOR), usos(inicial, RECEPTIONIST)]).toEqual([2, 5]);
    expect([usos(estado.doc, AUDITOR), usos(estado.doc, RECEPTIONIST)]).toEqual([3, 4]);
  });

  it('remove a reference: None on Registration card’s owner gives revision 3, no ownerRef key, the attachment kept', async () => {
    const { estado } = await montar(hotelTables());
    await pestana('Documents');
    const duenio = celda('Registration card', 'Owner');
    await act(async () => { duenio.focus(); });
    await tecla(duenio, 'F2');
    for (let i = 0; i < 3; i += 1) await tecla(editor()!, 'ArrowUp');
    expect(dialogo().querySelector('[role="option"][aria-selected="true"]')!.textContent).toBe('None');
    await tecla(editor()!, 'Enter');
    const tarjeta = objeto(estado.doc, 'document', REG_CARD);
    expect(tarjeta.revision).toBe(3);
    expect(catalogObjectText(tarjeta)).not.toContain('ownerRef');
    expect(tarjeta.attachment).toEqual(objeto(hotelTables(), 'document', REG_CARD).attachment);
  });

  it('no cycle offered: Operations’ parent picker lists neither it nor a unit under it; Finance gives revision 2; a click on an option commits it', async () => {
    const { estado } = await montar(hotelTables());
    await pestana('Units');
    const padre = celda('Operations', 'Parent unit');
    await act(async () => { padre.focus(); });
    await tecla(padre, 'F2');
    expect(opciones()).toEqual(['None', 'Finance']);
    const finanzas = [...dialogo().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Finance')!;
    await act(async () => { finanzas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    await act(async () => { finanzas.click(); });
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
    const operaciones = objeto(estado.doc, 'unit', OPERATIONS);
    expect([operaciones.parentRef, operaciones.revision]).toEqual([FINANCE, 2]);
  });

  it('unresolved reference (#762): Key card encoder’s owner reads [role-h0gh0st0000r], marked; renaming keeps it; picking Receptionist replaces it', async () => {
    const { estado } = await montar(hotelTables());
    await pestana('Systems');
    const marca = celda('Key card encoder', 'Owner').querySelector('.no-en-catalogo');
    expect(marca?.textContent).toBe(`[${GHOST_ROLE}]`);
    await editarCelda('Key card encoder', 'Name', 'Encoder');
    expect(objeto(estado.doc, 'system', KEY_ENCODER)).toMatchObject({ name: 'Encoder', revision: 2, ownerRef: GHOST_ROLE });
    document.body.replaceChildren();

    const otra = await montar(hotelTables());
    await pestana('Systems');
    const duenio = celda('Key card encoder', 'Owner');
    await act(async () => { duenio.focus(); });
    await tecla(duenio, 'F2');
    // An id the catalog does not have is not an option: nothing is chosen, so Enter would keep it.
    expect(dialogo().querySelector('[role="option"][aria-selected="true"]')).toBeNull();
    await escribir(editor()!, 'Recep');
    await tecla(editor()!, 'Enter');
    expect(objeto(otra.estado.doc, 'system', KEY_ENCODER)).toMatchObject({ revision: 2, ownerRef: RECEPTIONIST });
  });

  it('typed ids (Advanced): an id of another type is «no unit has the id …», a name is «not an id»; nothing is written', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial, { mostrarIds: true });
    await editarCelda('Receptionist', 'Unit (id)', PMS);
    expect(rechazo()).toBe(T.tabla.motivo.sinReferencia('unit', PMS));
    expect(editor()!.value).toBe(PMS);
    await escribir(editor()!, 'Front office');
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toBe(T.tabla.motivo.noEsId('unit', 'Unit'));
    expect(anuncio()).toBe(T.tabla.motivo.noEsId('unit', 'Unit'));
    expect(estado.doc).toBe(inicial);
  });

  it('more refusals keep edit mode and the text: an empty name, a URL that is not http(s); F2 on an attachment says why; in Spanish too', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    await editarCelda('Receptionist', 'Name', '   ');
    expect([editor()!.value, rechazo()]).toEqual(['   ', T.catalogo.panel.nombreVacio]);
    await tecla(editor()!, 'Escape');
    await pestana('Systems');
    await editarCelda('Property management system', 'URL', 'pms.local');
    expect([editor()!.value, rechazo()]).toEqual(['pms.local', T.catalogo.panel.urlInvalida]);
    await tecla(editor()!, 'Escape');
    await pestana('Documents');
    const adjunto = celda('Registration card', 'Attachment');
    await act(async () => { adjunto.focus(); });
    await tecla(adjunto, 'F2');
    expect(editor()).toBeNull();
    expect(anuncio()).toBe(T.tabla.adjuntoEnPanel);
    expect(estado.doc).toBe(inicial);

    act(() => { setLocale('es'); });
    await pestana('Sistemas');
    await editarCelda('Property management system', 'URL', 'pms.local');
    expect(rechazo()).toBe(ES.catalogo.panel.urlInvalida);
    await tecla(editor()!, 'Escape');
    await pestana('Roles');
    document.body.replaceChildren();
    await montar(inicial, { mostrarIds: true });
    await editarCelda('Receptionist', 'Unidad (id)', 'Front office');
    expect(rechazo()).toBe(ES.tabla.motivo.noEsId('unidad', 'Unidad'));
  });

  it('E-REVISION: PMS changes to revision 4 while its description is edited at 3; Enter is refused «3 → 4» keeping the text; a second Enter applies it at 5', async () => {
    const { estado, fijar } = await montar(hotelTables());
    await pestana('Systems');
    const descripcion = celda('Property management system', 'Description');
    await act(async () => { descripcion.focus(); });
    await tecla(descripcion, 'F2');
    await escribir(editor()!, 'Front desk system');
    const otro = updateCatalogObject(estado.doc, { type: 'system', id: PMS, baseRevision: 3, url: 'https://pms2.example.test/' } as CatalogFields & { type: string; id: string; baseRevision: number });
    await fijar(otro.document);
    expect(objeto(estado.doc, 'system', PMS).revision).toBe(4);
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toBe(T.tabla.motivo.revision('Property management system', 3, 4));
    expect(editor()!.value).toBe('Front desk system');
    await tecla(editor()!, 'Enter');
    expect(editor()).toBeNull();
    expect(objeto(estado.doc, 'system', PMS)).toMatchObject({ revision: 5, description: 'Front desk system', url: 'https://pms2.example.test/' });
  });

  it('formula text (#743): Invoice template’s description edits the stored text, without the CSV quote; unchanged, it writes nothing', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    await pestana('Documents');
    const descripcion = celda('Invoice template', 'Description');
    await act(async () => { descripcion.focus(); });
    await tecla(descripcion, 'F2');
    expect(editor()!.value).toBe('=HYPERLINK("https://x.test")');
    await tecla(editor()!, 'Enter');
    expect(estado.doc).toBe(inicial);
    expect(objeto(estado.doc, 'document', INVOICE_TPL).revision).toBe(1);
  });

  it('a repeated name is accepted with the warning under the cell', async () => {
    const { estado } = await montar(hotelTables());
    await pestana('Systems');
    await editarCelda('Key card encoder', 'Name', 'Property management system');
    expect(objeto(estado.doc, 'system', KEY_ENCODER)).toMatchObject({ name: 'Property management system', revision: 2 });
    const aviso = dialogo().querySelector('.tabla-aviso');
    expect(aviso?.textContent).toBe(T.catalogo.panel.nombreRepetido('System'));
    expect(aviso!.closest('th, td')!.classList.contains('con-aviso')).toBe(true);
  });

  it('the table’s write equals updateCatalogObject with the same fields, for each editable column', async () => {
    const casos: Array<{ tab: string; fila: string; columna: string; texto: string; type: string; id: string; campos: CatalogFields; picker?: boolean }> = [
      { tab: 'Roles', fila: 'Billing clerk', columna: 'Name', texto: 'Cashier', type: 'role', id: 'role-h7bl1l5g4c2k', campos: { name: 'Cashier' } },
      { tab: 'Roles', fila: 'Billing clerk', columna: 'Description', texto: 'Takes payments\nand refunds', type: 'role', id: 'role-h7bl1l5g4c2k', campos: { description: 'Takes payments\nand refunds' } },
      { tab: 'Roles', fila: 'Billing clerk', columna: 'Unit (id)', texto: OPERATIONS, type: 'role', id: 'role-h7bl1l5g4c2k', campos: { unitRef: OPERATIONS } },
      { tab: 'Roles', fila: 'Billing clerk', columna: 'Unit', texto: 'Front', type: 'role', id: 'role-h7bl1l5g4c2k', campos: { unitRef: 'unit-h2fr0n7t9f3c' }, picker: true },
      { tab: 'Units', fila: 'Finance', columna: 'Parent unit (id)', texto: OPERATIONS, type: 'unit', id: FINANCE, campos: { parentRef: OPERATIONS } },
      { tab: 'Systems', fila: 'Property management system', columna: 'URL', texto: 'https://pms.example.test/v2', type: 'system', id: PMS, campos: { url: 'https://pms.example.test/v2' } },
      { tab: 'Systems', fila: 'Property management system', columna: 'Owner (id)', texto: AUDITOR, type: 'system', id: PMS, campos: { ownerRef: AUDITOR } },
      { tab: 'Documents', fila: 'Invoice template', columna: 'Description', texto: '', type: 'document', id: INVOICE_TPL, campos: { description: null } },
    ];
    for (const caso of casos) {
      document.body.replaceChildren();
      const inicial = hotelTables();
      const { estado } = await montar(inicial, { mostrarIds: true });
      await pestana(caso.tab);
      if (caso.picker === true) {
        const c = celda(caso.fila, caso.columna);
        await act(async () => { c.focus(); });
        await tecla(c, 'F2');
        await escribir(editor()!, caso.texto);
        await tecla(editor()!, 'Enter');
      } else {
        await editarCelda(caso.fila, caso.columna, caso.texto);
      }
      const o = objeto(inicial, caso.type, caso.id);
      const esperado = updateCatalogObject(inicial, { ...caso.campos, type: caso.type, id: caso.id, baseRevision: o.revision } as CatalogFields & { type: string; id: string; baseRevision: number });
      expect(catalogObjectText(objeto(estado.doc, caso.type, caso.id)), `${caso.tab} ${caso.columna}`).toBe(catalogObjectText(objeto(esperado.document, caso.type, caso.id)));
    }
  });
});

describe('the picker never writes what was not chosen (QA of #869)', () => {
  it('F2 then Enter, or F2 then Tab, on an unresolved owner keeps it: nothing written, nothing announced as saved', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    await pestana('Systems');
    for (const key of ['Enter', 'Tab']) {
      const duenio = celda('Key card encoder', 'Owner');
      await act(async () => { duenio.focus(); });
      await tecla(duenio, 'F2');
      await tecla(editor()!, key);
      expect(editor(), key).toBeNull();
      expect(estado.doc, key).toBe(inicial);
      expect(anuncio(), key).not.toContain('Saved');
    }
    expect(objeto(estado.doc, 'system', KEY_ENCODER).ownerRef).toBe(GHOST_ROLE);
  });

  it('a typed text never takes None: «on» highlights Front office, shown as the active option, and Enter writes it; emptying the text takes None', async () => {
    const { estado } = await montar(hotelTables());
    const unidad = celda('Receptionist', 'Unit');
    await act(async () => { unidad.focus(); });
    await tecla(unidad, 'F2');
    await escribir(editor()!, 'on');
    expect(opciones()).toEqual(['None', 'Front office', 'Operations', 'Reception desk']);
    const elegida = dialogo().querySelector('[role="option"][aria-selected="true"]')!;
    expect(elegida.textContent).toBe('Front office');
    expect(editor()!.getAttribute('aria-activedescendant')).toBe(elegida.id);
    await tecla(editor()!, 'Enter');
    expect(objeto(estado.doc, 'role', RECEPTIONIST)).toMatchObject({ unitRef: 'unit-h2fr0n7t9f3c', revision: 2 });

    // A letter typed on the cell in navigate mode opens the same list, the first object chosen.
    const otra = celda('Shift supervisor', 'Unit');
    await act(async () => { otra.focus(); });
    await tecla(otra, 'e', { key: 'e' });
    expect(editor()!.value).toBe('e');
    expect(dialogo().querySelector('[role="option"][aria-selected="true"]')!.textContent).not.toBe('None');
    await escribir(editor()!, '');
    expect(dialogo().querySelector('[role="option"][aria-selected="true"]')!.textContent).toBe('None');
    await tecla(editor()!, 'Enter');
    expect(catalogObjectText(objeto(estado.doc, 'role', 'role-h6sh3f8t2s7v'))).not.toContain('unitRef');
  });

  it('nothing typed: F2 on a set reference, then another tab, announces no discarded edit', async () => {
    await montar(hotelTables());
    const unidad = celda('Receptionist', 'Unit');
    await act(async () => { unidad.focus(); });
    await tecla(unidad, 'F2');
    await pestana('Systems');
    expect(dialogo().querySelector('.catalogo-aviso[role="status"]')).toBeNull();
  });
});

describe('closing the dialog over typed text (QA of #869)', () => {
  it('Close is held while an edit has typed text: it says so in the dialog’s live region and returns to the editor; after Esc it closes', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    const nombre = celda('Auditor', 'Name');
    await act(async () => { nombre.focus(); });
    await tecla(nombre, 'F2');
    await escribir(editor()!, 'Internal auditor');
    const cerrar = [...dialogo().querySelectorAll<HTMLButtonElement>('header button')].find((b) => b.textContent === T.tablas.cerrar)!;
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(true);
    expect(dialogo().querySelector('.tablas-vivo')!.textContent).toBe(T.tabla.pendiente('Name', 'Auditor'));
    expect(document.activeElement).toBe(editor());
    expect(editor()!.value).toBe('Internal auditor');
    // The dialog's own cancel (the browser's Esc) is held the same way.
    await act(async () => { dialogo().dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(dialogo().open).toBe(true);
    await tecla(editor()!, 'Escape');
    expect(editor()).toBeNull();
    await act(async () => { cerrar.click(); });
    expect(dialogo().open).toBe(false);
    expect(estado.doc).toBe(inicial);
  });
});

describe('typed text is never dropped silently (QA of #807)', () => {
  it('the edited row stays shown while the filter would hide it, and its text is committed', async () => {
    const { estado } = await montar(hotelTables());
    const nombre = celda('Auditor', 'Name');
    await act(async () => { nombre.focus(); });
    await tecla(nombre, 'F2');
    await escribir(editor()!, 'Internal auditor');
    const filtro = dialogo().querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => { filtro.focus(); });
    await escribir(filtro, 'reception');
    // The filter keeps the focus (the editor is focused once per edit), and the edited row stays.
    expect(document.activeElement).toBe(filtro);
    expect(editor()!.value).toBe('Internal auditor');
    await tecla(editor()!, 'Enter');
    expect(objeto(estado.doc, 'role', AUDITOR).name).toBe('Internal auditor');
  });

  it('switching tabs with typed text tells that the edit was discarded', async () => {
    const inicial = hotelTables();
    const { estado } = await montar(inicial);
    const nombre = celda('Auditor', 'Name');
    await act(async () => { nombre.focus(); });
    await tecla(nombre, 'F2');
    await escribir(editor()!, 'Internal auditor');
    await pestana('Systems');
    expect(dialogo().querySelector('.catalogo-aviso[role="status"]')!.textContent).toBe(T.tabla.descartada('Name', 'Auditor'));
    expect(estado.doc).toBe(inicial);
  });

  it('the same refusal twice is told twice (the live region changes)', async () => {
    await montar(hotelTables());
    await editarCelda('Receptionist', 'Name', '   ');
    const primero = dialogo().querySelector('.tabla-anuncio')!.textContent;
    await tecla(editor()!, 'Enter');
    const segundo = dialogo().querySelector('.tabla-anuncio')!.textContent;
    expect(segundo).not.toBe(primero);
    expect(segundo!.trim()).toBe(primero!.trim());
  });
});

describe('the data fields of a data entity (#1245, RM-08 § 11)', () => {
  const entidad = (dataFields: unknown): CatalogObject => ({ type: 'data-entity', id: 'data-entity-h0b00k1ng0a1', name: 'Booking', revision: 1, dataFields });
  const con = (dataFields: unknown): ProjectDocument => ({ ...hotelTables(), catalog: [...hotelTables().catalog!, entidad(dataFields)] });
  const campos = (doc: ProjectDocument): unknown => objeto(doc, 'data-entity', 'data-entity-h0b00k1ng0a1')['dataFields'];

  it('is edited as several lines, keeps every entry, and shows the JSON for what lines cannot carry', async () => {
    const { estado, fijar } = await montar(con([{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }]));
    await pestana('Data entities');
    const abrir = async () => {
      const c = celda('Booking', 'Data fields');
      await act(async () => { c.focus(); });
      await tecla(c, 'F2');
      return editor()!;
    };
    const campo = await abrir();
    expect(campo).toBeInstanceOf(HTMLTextAreaElement);
    expect(campo.value).toBe('Arrival: The first night\nNights');
    await escribir(campo, 'Arrival: The first night\nNights\nRoom: Its number');
    await tecla(editor()!, 'Enter');
    expect(campos(estado.doc)).toEqual([{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }, { name: 'Room', description: 'Its number' }]);
    await fijar(con([{ name: 'Address: street' }]));
    expect((await abrir()).value).toBe('[{"name":"Address: street"}]');
    await tecla(editor()!, 'Enter');
    expect(campos(estado.doc)).toEqual([{ name: 'Address: street' }]);
  });

  it('a pasted block keeps every entry of the cell; `[VIP] flag` is refused with the detail of § 7 in Spanish too', async () => {
    setLocale('es');
    const { estado } = await montar(con([{ name: 'Nights' }]));
    await pestana(ES.catalogo.panel.tipos['data-entity']);
    const c = celda('Booking', 'Campos de datos');
    await act(async () => { c.focus(); });
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? '"Arrival: The first night\nRoom"' : ''), setData: () => {} } });
    await act(async () => { c.dispatchEvent(e); await new Promise((listo) => { setTimeout(listo, 0); }); });
    expect(campos(estado.doc)).toEqual([{ name: 'Arrival', description: 'The first night' }, { name: 'Room' }]);
    await editarCelda('Booking', 'Campos de datos', '[VIP] flag');
    expect(rechazo()).toContain('"dataFields" starts with "[", so it is read as JSON, and it is not valid JSON: write the list as JSON, or put another entry first.');
    expect(campos(estado.doc)).toEqual([{ name: 'Arrival', description: 'The first night' }, { name: 'Room' }]);
  });
});

describe('the relations of a data entity (#1246, RM-08 § 11)', () => {
  const entidad = (id: string, name: string, relatesTo?: unknown): CatalogObject => ({ type: 'data-entity', id, name, revision: 1, ...(relatesTo === undefined ? {} : { relatesTo }) });
  const con = (relatesTo: unknown): ProjectDocument => ({ ...hotelTables(), catalog: [...hotelTables().catalog!, entidad('data-a', 'Booking', relatesTo), entidad('data-b', 'Guest')] });
  const relaciones = (doc: ProjectDocument): unknown => objeto(doc, 'data-entity', 'data-a')['relatesTo'];

  it('are edited as several lines, with no picker of ids; the names beside them only follow', async () => {
    const { estado } = await montar(con([{ ref: 'data-b', label: 'made by' }]));
    await pestana('Data entities');
    const c = celda('Booking', 'Relations');
    await act(async () => { c.focus(); });
    await tecla(c, 'F2');
    expect(editor()).toBeInstanceOf(HTMLTextAreaElement);
    expect(editor()!.value).toBe('data-b: made by');
    await escribir(editor()!, 'data-b: billing\ndata-b: delivery\ndata-a');
    await tecla(editor()!, 'Enter');
    expect(relaciones(estado.doc)).toEqual([{ ref: 'data-b', label: 'billing' }, { ref: 'data-b', label: 'delivery' }, { ref: 'data-a' }]);
    const nombres = celda('Booking', 'Related entities');
    expect(nombres.textContent).toBe('Guest; Guest; Booking');
    await act(async () => { nombres.focus(); });
    await tecla(nombres, 'F2');
    expect(editor()).toBeNull();
    expect(dialogo().textContent).not.toContain('[object Object]');
  });

  it('pasted with their name column, the ids apply and the names are left out, as for a list of ids (#1254)', async () => {
    const { estado } = await montar(con([{ ref: 'data-b', label: 'made by' }]));
    await pestana('Data entities');
    const pegar = async (columna: string, texto: string) => {
      const c = celda('Guest', columna);
      await act(async () => { c.focus(); });
      const e = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? texto : ''), setData: () => {} } });
      await act(async () => { c.dispatchEvent(e); await new Promise((listo) => { setTimeout(listo, 0); }); });
    };
    const anuncio = () => dialogo().querySelector('.tabla-anuncio')!.textContent!.trim();
    const deGuest = () => objeto(estado.doc, 'data-entity', 'data-b')['relatesTo'];
    await pegar('Relations', 'data-a: of\tBooking');
    expect(deGuest()).toEqual([{ ref: 'data-a', label: 'of' }]);
    expect(anuncio()).toBe(T.tabla.lote.guardadas(1));
    await pegar('Relations', 'data-a: for\tSomebody else');
    expect(deGuest()).toEqual([{ ref: 'data-a', label: 'for' }]);
    expect(anuncio()).toBe(`${T.tabla.lote.guardadas(1)} ${T.tabla.lote.companeras(1)}`);
    await pegar('Related entities', 'Somebody else');
    expect(deGuest()).toEqual([{ ref: 'data-a', label: 'for' }]);
    expect(anuncio()).toBe(T.tabla.lote.companeras(1));
  });

  it.each(['en', 'es'] as const)('a refused cell says why, by its own words (%s)', async (locale) => {
    setLocale(locale);
    const S = locale === 'es' ? ES : T;
    const { estado } = await montar(con([{ ref: 'lost' }]));
    await pestana(S.catalogo.panel.tipos['data-entity']);
    const columna = S.tablas.encabezados.relatesTo;
    await editarCelda('Booking', columna, 'data-b: x\ndata-b: x');
    expect(rechazo()).toContain(S.tabla.motivo.relacionRepetida);
    await escribir(editor()!, 'lost: a\nnobody: b\ndata-b');
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toContain(S.tabla.motivo.sinReferencia(S.tabla.tipos['data-entity']!, 'nobody'));
    await escribir(editor()!, `data-b: ${'l'.repeat(81)}`);
    await tecla(editor()!, 'Enter');
    expect(rechazo()).toContain('"relatesTo" must be a list of 1 to 100');
    expect(relaciones(estado.doc)).toEqual([{ ref: 'lost' }]);
  });
});

describe('what a system depends on, in the table (#1163, RM-07 § 12)', () => {
  const deps = (doc: ProjectDocument): unknown => objeto(doc, 'system', PROPERTY_SYSTEM)['dependsOnRefs'];

  it('the two columns follow URL; the picker offers the other systems only', async () => {
    const { estado } = await montar(mapKindsHotel(), { mostrarIds: true });
    await pestana('Systems');
    const columnas = cabeceras();
    expect(columnas.slice(columnas.indexOf('URL') + 1, columnas.indexOf('URL') + 3)).toEqual(['Depends on (ids)', 'Depends on']);
    const c = celda('Property system', 'Depends on');
    await act(async () => { c.focus(); });
    await tecla(c, 'F2');
    expect(opciones()).toContain('Payment gateway');
    expect(opciones()).not.toContain('Property system');
    expect(deps(estado.doc)).toEqual([PAYMENT_GATEWAY]);
  });

  it.each([['en', T, 'cannot depend on itself.'], ['es', ES, 'no puede depender de sí mismo.']] as const)('refuses the own id in the words of § 5 (%s), nothing written', async (locale, S, texto) => {
    setLocale(locale);
    const { estado } = await montar(mapKindsHotel(), { mostrarIds: true });
    await pestana(S.catalogo.panel.tipos.system);
    await editarCelda('Property system', S.tablas.encabezados.dependsOnRefs, PROPERTY_SYSTEM);
    expect(rechazo()).toContain(`system/${PROPERTY_SYSTEM} ${texto}`);
    expect(rechazo()).not.toContain('Not saved');
    expect(deps(estado.doc)).toEqual([PAYMENT_GATEWAY]);
  });
});
