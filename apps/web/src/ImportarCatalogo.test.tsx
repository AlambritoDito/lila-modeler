// @vitest-environment jsdom
/**
 * The catalog import of the tables view (#825) over the "Hotel tables" fixture of #820, with
 * workbooks built here from the engine's own table writers (#820). The plan and the batch are the
 * engine's (#822); what is checked is what the dialog makes of them: the preview, the refusals
 * worded, «create with the ids», Apply once, the stale-plan refusal and the version 3 question. The
 * app's side (`cambiarCatalogo`, File → Undo catalog change) is emulated here with the same
 * functions the app uses (`confirmUpgrade`, `recordCatalogChange`, `undoCatalogChange`); the
 * wiring itself is `App.test.tsx`.
 */
import { createHash } from 'node:crypto';
import {
  applyCatalogBatch, CATALOG_TABLE_TYPES, catalogCsv, catalogTable, catalogTableWorkbook, catalogWorkbook, decodeLilaArchive, encodeLila, formatVersionOf,
  type CatalogObject, type LilaPreserved, type PlannedRow, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDITOR, FINANCE, OPERATIONS, RECEPTION_DESK } from '../../../packages/engine/test/project/fixtures/hotel.js';
import { CHECK_IN_XML, hotelTables, KEY_ENCODER, REG_CARD } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { decodeLila as decodeLilaV1, encodeLila as encodeLilaV1 } from '../../../packages/engine/test/project/fixtures/lila-v1.js';
import { confirmUpgrade } from './catalogUpgrade';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { setLocale } from './i18n';
import type { ResultadoImportacion } from './ImportarCatalogo';
import { catalogToken } from './project';
import { TablesView } from './TablesView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOTEL_SHA = 'efe6bb40ad2c7749544445c3b6e4c054f2d22c54132ed753328072cf62cf4e67';
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const I = T.tablas.importacion;

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); localStorage.clear(); });

function hotel(): { document: ProjectDocument; preserved: LilaPreserved } {
  return decodeLilaArchive(encodeLila(hotelTables()));
}

/**
 * The tables view with an app around it: `doc` is the app's document; Apply goes through the same
 * steps as `cambiarCatalogo` (refused when the catalog changed since the plan, the version 3
 * question, one undo entry).
 */
async function montar(inicial: ProjectDocument, { confirmar = async () => true }: { confirmar?: () => Promise<boolean> } = {}) {
  const app = { doc: inicial, deshacer: null as CatalogUndoEntry | null, preguntas: 0 };
  const importar = vi.fn(async (planeado: ProjectDocument, filas: readonly PlannedRow[]): Promise<ResultadoImportacion> => {
    if (catalogToken(planeado) !== catalogToken(app.doc)) return 'cambiado';
    const antes = app.doc;
    const lote = await confirmUpgrade(applyCatalogBatch(antes, filas), '2.0.0', async () => { app.preguntas += 1; return confirmar(); });
    if (lote === null) return null;
    app.doc = lote.document;
    app.deshacer = recordCatalogChange(antes, lote);
    return lote;
  });
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => {
    raiz.render(<TablesView leer={async () => ({ documento: app.doc, enLienzo: 'check-in' })} mostrarIds={false}
      onExportar={() => {}} onAbrirObjeto={() => {}} onIr={() => {}} onImportar={importar} onCerrar={() => {}} />);
  });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await vi.waitFor(() => { expect(tablas().querySelector('table')).not.toBeNull(); });
  return { app, importar };
}

const tablas = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.tablas:not(.importar-catalogo)')!;
const dialogo = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog.importar-catalogo');
const boton = (texto: string): HTMLButtonElement | undefined => [...dialogo()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === texto);
const lineas = (): string[] => [...dialogo()!.querySelectorAll('tbody tr[data-fila]')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent).join(' | '));
const estado = (): string => dialogo()!.querySelector('[role="status"]')?.textContent ?? '';

/** Lets the frame and the turns of the read and the plan pass inside `act`, until `comprobar` holds. */
async function esperar(comprobar: () => void): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    comprobar();
  }, { timeout: 5000 });
}
async function pestana(nombre: string): Promise<void> {
  await act(async () => { [...tablas().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === nombre)!.click(); });
}
async function abrirImportar(): Promise<void> {
  await act(async () => { [...tablas().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === T.tablas.importar)!.click(); });
  expect(dialogo()?.open).toBe(true);
}
/** Picks `bytes` as the file `nombre` and waits for the preview (or the error). */
async function elegir(nombre: string, bytes: Uint8Array | string): Promise<void> {
  const entrada = dialogo()!.querySelector<HTMLInputElement>('input[type="file"]')!;
  const archivo = new File([typeof bytes === 'string' ? bytes : bytes.slice()], nombre);
  Object.defineProperty(entrada, 'files', { value: [archivo], configurable: true });
  await act(async () => { entrada.dispatchEvent(new Event('change', { bubbles: true })); });
  await listoElPlan();
}
/** The read and the plan are done: their status line or an error is shown. */
async function listoElPlan(): Promise<void> {
  await esperar(() => {
    expect(dialogo()!.textContent).not.toContain(I.leyendo);
    expect(dialogo()!.textContent).not.toContain(ES.tablas.importacion.leyendo);
    expect(dialogo()!.querySelector('p[role="status"] strong, p[role="alert"]')).not.toBeNull();
  });
}
async function marcar(etiqueta: string): Promise<void> {
  const caja = [...dialogo()!.querySelectorAll('label')].find((l) => l.textContent?.includes(etiqueta))!.querySelector('input')!;
  await act(async () => { caja.click(); });
  await listoElPlan();
}
async function pulsar(texto: string): Promise<void> {
  await act(async () => { boton(texto)!.click(); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
}

type Celda = string | number | boolean | null;
/** The workbook an export would write, with `editar` applied to its tables first. */
function libro(doc: ProjectDocument, editar: (poner: (type: string, id: string | null, valores: Record<string, Celda>) => void) => void): Uint8Array {
  const hojas = CATALOG_TABLE_TYPES.map((type) => {
    const t = catalogTable(doc, type);
    return { type, columns: [...t.columns], rows: t.rows.map((r) => [...r] as Celda[]) };
  });
  editar((type, id, valores) => {
    const hoja = hojas.find((h) => h.type === type)!;
    let fila = id === null ? undefined : hoja.rows.find((r) => r[0] === id);
    if (fila === undefined) { fila = hoja.columns.map(() => null); fila[0] = id; hoja.rows.push(fila); }
    for (const [clave, valor] of Object.entries(valores)) fila[hoja.columns.indexOf(clave)] = valor;
  });
  return catalogTableWorkbook(hojas).bytes;
}
const objeto = (doc: ProjectDocument, type: string, id: string): CatalogObject | undefined => doc.catalog?.find((o) => o.type === type && o.id === id);

describe('the catalog import (#825)', () => {
  it('opens from the toolbar of a catalog tab, focus on the file picker; Esc closes it only', async () => {
    const { document: doc } = hotel();
    await montar(doc);
    await abrirImportar();
    expect(document.activeElement).toBe(dialogo()!.querySelector('input[type="file"]'));
    await act(async () => { dialogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(tablas().open).toBe(true);
    expect(document.activeElement?.textContent).toBe(T.tablas.importar);
    // Not on the Elements tab.
    await pestana(T.tablas.elementos);
    await esperar(() => { expect(tablas().querySelector('[aria-label="Elements"] tbody')).not.toBeNull(); });
    expect([...tablas().querySelectorAll('button')].some((b) => b.textContent === T.tablas.importar)).toBe(false);
  });

  it('an unmodified export: «Nothing to change», Apply disabled; Cancel writes nothing (same bytes, no undo)', async () => {
    const { document: doc, preserved } = hotel();
    const { app, importar } = await montar(doc);
    await abrirImportar();
    await elegir('Hotel catalog.xlsx', catalogWorkbook(doc).bytes);
    expect(estado()).toContain(I.sinCambios(I.cuentas(0, 0, 12, 0)));
    expect(estado()).toContain('Nothing to change (12 unchanged).');
    expect(boton(I.nadaQueCambiar)!.disabled).toBe(true);
    expect(boton(I.aplicar)).toBeUndefined();
    expect(dialogo()!.querySelector('table')).toBeNull();
    await pulsar(I.cancelar);
    expect(dialogo()).toBeNull();
    expect(importar).not.toHaveBeenCalled();
    expect(app.doc).toBe(doc);
    expect(app.deshacer).toBeNull();
    expect(sha(encodeLila(app.doc, preserved))).toBe(HOTEL_SHA);
  });

  it('an update and a create: the preview names the field and the names, Apply once, one undo restores the bytes', async () => {
    const { document: doc, preserved } = hotel();
    const { app, importar } = await montar(doc);
    await abrirImportar();
    await elegir('edited.xlsx', libro(doc, (poner) => {
      poner('role', AUDITOR, { unitRef: FINANCE });
      poner('unit', null, { name: 'Housekeeping' });
    }));
    expect(estado()).toContain('1 to update, 1 to create, 11 unchanged.');
    expect(lineas()).toEqual([
      'role, row 5 | Update | Role Auditor | Unit: — → Finance',
      'unit, row 6 | Create | Unit Housekeeping | Name: — → Housekeeping',
    ]);
    const aplicar = boton(I.aplicar)!;
    expect(aplicar.disabled).toBe(false);
    // Two clicks before anything settles: one batch (a second would create Housekeeping again).
    await act(async () => { aplicar.click(); aplicar.click(); aplicar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); aplicar.click(); });
    await esperar(() => { expect(dialogo()!.textContent).toContain(I.resumen(1, 1, 0)); });
    expect(importar).toHaveBeenCalledTimes(1);
    expect(dialogo()!.textContent).toContain('1 object updated, 1 created.');
    expect(boton(I.aplicar)).toBeUndefined();
    expect(boton(I.cerrar)).toBeDefined();
    expect(objeto(app.doc, 'role', AUDITOR)).toMatchObject({ unitRef: FINANCE, revision: 2 });
    expect(app.doc.catalog!.filter((o) => o.type === 'unit' && o.name === 'Housekeeping')).toHaveLength(1);
    // The view read the catalog again: its Units table has Housekeeping.
    await pulsar(I.cerrar);
    await pestana('Units');
    await esperar(() => { expect([...tablas().querySelectorAll('tbody th')].map((th) => th.textContent)).toContain('Housekeeping'); });
    // One undo entry for both: undoing it gives the bytes of before.
    const deshecho = undoCatalogChange(app.doc, app.deshacer!);
    expect(deshecho.catalog).toEqual(doc.catalog);
    expect(sha(encodeLila(deshecho, preserved))).toBe(HOTEL_SHA);
  });

  it('an unknown id is refused with the worded reason; «create with the ids» re-plans it as a create', async () => {
    const { document: doc } = hotel();
    const { app } = await montar(doc);
    await abrirImportar();
    expect(dialogo()!.textContent).not.toContain(I.crearConIds);
    await elegir('roles.xlsx', libro(doc, (poner) => { poner('role', 'role-h0n3w0000001', { name: 'Night auditor' }); }));
    const linea = `Sheet role, row 6, column id: No object has the id "role-h0n3w0000001". To create it with that id, tick "Create objects with the ids in the file".`;
    expect(lineas()).toEqual([`role, row 6 | Not imported | Role Night auditor | ${linea}`]);
    expect(estado()).toContain(I.nadaQueAplicar(I.cuentas(0, 0, 12, 1)));
    expect(boton(I.nadaQueCambiar)!.disabled).toBe(true);
    await marcar(I.crearConIds);
    expect(estado()).toContain('1 to create');
    expect(lineas()).toEqual(['role, row 6 | Create | Role Night auditor | Name: — → Night auditor']);
    await pulsar(I.aplicar);
    expect(objeto(app.doc, 'role', 'role-h0n3w0000001')).toMatchObject({ name: 'Night auditor', revision: 1 });
  });

  it('`constructor` (#762): a new url updates «Key card encoder»; nothing leaks from a name lookup', async () => {
    const { document: doc } = hotel();
    const { app } = await montar(doc);
    await abrirImportar();
    await elegir('systems.xlsx', libro(doc, (poner) => { poner('system', KEY_ENCODER, { url: 'https://keys.example.test/' }); }));
    expect(estado()).toContain('1 to update');
    expect(lineas()).toEqual(['system, row 2 | Update | System Key card encoder | URL: — → https://keys.example.test/']);
    await pulsar(I.aplicar);
    expect(objeto(app.doc, 'system', KEY_ENCODER)).toMatchObject({ url: 'https://keys.example.test/', revision: 2 });
  });

  it('a stale revision is listed worded (EN and ES); Apply applies the other rows; the summary counts it', async () => {
    const { document: doc } = hotel();
    const fichero = libro(doc, (poner) => {
      poner('role', AUDITOR, { description: 'Checks the night audit', revision: 0 });
      poner('unit', FINANCE, { description: 'Accounts' });
    });
    const { app } = await montar(doc);
    await abrirImportar();
    await elegir('stale.xlsx', fichero);
    expect(lineas()).toContain(`role, row 5 | Not imported | Role Auditor | Sheet role, row 5, column revision: ${I.motivos.revision('0', '1')}`);
    expect(I.motivos.revision('0', '1')).toBe('This row was exported at revision 0, but the object is now at revision 1: export again and redo the change.');
    expect(dialogo()!.textContent).toContain(I.parcial);
    await pulsar(I.aplicar);
    expect(dialogo()!.textContent).toContain('1 object updated; 1 row not imported.');
    expect(objeto(app.doc, 'role', AUDITOR)).toEqual(objeto(doc, 'role', AUDITOR));
    expect(objeto(app.doc, 'unit', FINANCE)).toMatchObject({ description: 'Accounts', revision: 2 });
  });

  it('a stale revision in Spanish', async () => {
    setLocale('es');
    const { document: doc } = hotel();
    await montar(doc);
    await act(async () => { [...tablas().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === ES.tablas.importar)!.click(); });
    await elegir('stale.xlsx', libro(doc, (poner) => { poner('role', AUDITOR, { description: 'x', revision: 0 }); }));
    expect(ES.tablas.importacion.motivos.revision('0', '1')).toBe('Esta fila se exportó en la revisión 0, pero el objeto ya está en la revisión 1: vuelve a exportar y repite el cambio.');
    expect(lineas()).toEqual([`role, fila 5 | Sin importar | Rol Auditor | Hoja role, fila 5, columna revision: ${ES.tablas.importacion.motivos.revision('0', '1')}`]);
  });

  it('no-reference and parent-cycle are refused with the column and the worded reason; all refused applies nothing', async () => {
    const { document: doc } = hotel();
    const { importar } = await montar(doc);
    await abrirImportar();
    await elegir('refs.xlsx', libro(doc, (poner) => {
      poner('role', AUDITOR, { unitRef: 'unit-h0n0n3x1st00' });
      poner('unit', OPERATIONS, { parentRef: RECEPTION_DESK });
    }));
    expect(lineas()).toEqual([
      `role, row 5 | Not imported | Role Auditor | Sheet role, row 5, column unitRef: ${I.motivos.sinReferencia('Unit', 'unit-h0n0n3x1st00')}`,
      `unit, row 2 | Not imported | Unit Operations | Sheet unit, row 2, column parentRef: ${I.motivos.cicloPadre('Reception desk')}`,
    ]);
    expect(estado()).toContain('Nothing will be applied');
    expect(boton(I.nadaQueCambiar)!.disabled).toBe(true);
    expect(importar).not.toHaveBeenCalled();
  });

  it('component-cycle is refused with the column and the worded reason (#1244)', async () => {
    const { document: hotelDoc } = hotel();
    const a = { type: 'product', id: 'product-a', name: 'Hotel stay', revision: 1, componentRefs: ['product-b'] };
    const doc = { ...hotelDoc, catalog: [...hotelDoc.catalog!, a, { type: 'product', id: 'product-b', name: 'Room night', revision: 1 }] };
    await montar(doc);
    await abrirImportar();
    await elegir('loop.xlsx', libro(doc, (poner) => { poner('product', 'product-b', { componentRefs: 'product-a' }); }));
    expect(lineas()).toEqual([`product, row 3 | Not imported | Product Room night | Sheet product, row 3, column componentRefs: ${I.motivos.cicloComponentes}`]);
  });

  it('the relations of a data entity are listed by the name of each entity and its words, or as they are (#1246)', async () => {
    const base = hotelTables();
    const entidad = (id: string, name: string, relatesTo?: unknown): CatalogObject => ({ type: 'data-entity', id, name, revision: 1, ...(relatesTo === undefined ? {} : { relatesTo }) });
    const doc = { ...base, catalog: [...base.catalog!, entidad('data-a', 'Booking', [{ ref: 'data-b', label: 'made by' }, { ref: 'data-a', n: 1 }]), entidad('data-b', 'Guest')] };
    await montar(doc);
    await abrirImportar();
    await elegir('rel.xlsx', libro(doc, (poner) => {
      poner('data-entity', 'data-a', { relatesTo: 'data-b: billing\ndata-b' });
      poner('data-entity', 'data-b', { relatesTo: 'nobody: x\ndata-a: y' });
    }));
    expect(lineas()).toEqual([
      `data-entity, row 3 | Not imported | Data entity Guest | Sheet data-entity, row 3, column relatesTo: ${I.motivos.sinReferencia('Relations', 'nobody')}`,
      'data-entity, row 2 | Update | Data entity Booking | Relations: Guest: made by; {"ref":"data-a","n":1} → Guest: billing; Guest',
    ]);
    expect(dialogo()!.textContent).not.toContain('[object Object]');
  });

  it('CSV: the type is asked, preselected to the tab; «@finance; back office» round-trips as unchanged', async () => {
    const { document: doc } = hotel();
    await montar(doc);
    await pestana('Units');
    await abrirImportar();
    await elegir('units.csv', catalogCsv(doc, 'unit').text);
    const tipo = dialogo()!.querySelector<HTMLSelectElement>('select')!;
    expect([tipo.value, tipo.required]).toEqual(['unit', true]);
    expect(estado()).toContain('Nothing to change (4 unchanged).');
    // Another type re-plans the same rows: units read as roles are unknown ids.
    await act(async () => { tipo.value = 'role'; tipo.dispatchEvent(new Event('change', { bubbles: true })); });
    await esperar(() => { expect(estado()).toContain('4 not imported'); });
  });

  it('edited attachment columns are listed as ignored and never applied', async () => {
    const { document: doc } = hotel();
    const { importar } = await montar(doc);
    await abrirImportar();
    await elegir('docs.xlsx', libro(doc, (poner) => { poner('document', REG_CARD, { 'attachment.name': 'Other.pdf', 'attachment.size': 99 }); }));
    expect(dialogo()!.textContent).toContain(I.adjuntos('document, row 2 (attachment.name); document, row 2 (attachment.size)'));
    expect(dialogo()!.textContent).not.toContain(I.companeras('').slice(0, 30));
    expect(estado()).toContain('Nothing to change');
    expect(importar).not.toHaveBeenCalled();
  });

  it('a version 1 project: the preview says it upgrades; Cancel of the question applies nothing, confirm makes it version 3 with one undo', async () => {
    const v1 = decodeLilaV1(encodeLilaV1({ version: 1, id: 'p-v1', name: 'Hotel', model: { id: 'm', name: 'model.bpmn', xml: CHECK_IN_XML, revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] }));
    expect(formatVersionOf(v1)).toBe(1);
    let respuesta = false;
    const { app, importar } = await montar(v1, { confirmar: async () => respuesta });
    await abrirImportar();
    await elegir('roles.xlsx', libro(v1, (poner) => { poner('role', null, { name: 'Receptionist' }); }));
    expect(estado()).toContain('1 to create');
    expect(dialogo()!.textContent).toContain(T.catalogo.mejoraTexto(__LILA_VERSION__));
    await pulsar(I.aplicar);
    expect(app.preguntas).toBe(1);
    expect([app.doc, app.deshacer]).toEqual([v1, null]);
    // Not applied: the same plan may be applied again.
    expect(boton(I.aplicar)!.disabled).toBe(false);
    respuesta = true;
    await pulsar(I.aplicar);
    expect(importar).toHaveBeenCalledTimes(2);
    expect(formatVersionOf(app.doc)).toBe(3);
    expect(app.doc.catalog!.map((o) => o.name)).toEqual(['Receptionist']);
    expect(app.deshacer).not.toBeNull();
  });

  it('the catalog changed under the preview: Apply is refused, nothing is applied, the file must be imported again', async () => {
    const { document: doc } = hotel();
    const { app } = await montar(doc);
    await abrirImportar();
    await elegir('edited.xlsx', libro(doc, (poner) => { poner('unit', null, { name: 'Housekeeping' }); }));
    // A panel edit while the preview is open.
    const editado = { ...doc, catalog: doc.catalog!.map((o) => (o.id === FINANCE ? { ...o, name: 'Accounts', revision: 2 } : o)) };
    app.doc = editado;
    await pulsar(I.aplicar);
    expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(I.caducado);
    expect(boton(I.aplicar)).toBeUndefined();
    expect(app.doc).toBe(editado);
    expect(app.deshacer).toBeNull();
    // Imported again, it is planned against the catalog as it is now.
    await elegir('edited.xlsx', libro(editado, (poner) => { poner('unit', null, { name: 'Housekeeping' }); }));
    await pulsar(I.aplicar);
    expect(app.doc.catalog!.filter((o) => o.name === 'Housekeeping')).toHaveLength(1);
  });

  it('an export made with Advanced off (no id column): one notice naming the sheet, no header row as an object, Apply disabled; sheets with ids are planned beside it', async () => {
    const { document: doc } = hotel();
    const sinIds = (type: (typeof CATALOG_TABLE_TYPES)[number]) => {
      const t = catalogTable(doc, type);
      const quedan = t.columns.map((c, i) => [c, i] as const).filter(([c]) => c !== 'id' && !/Ref$/.test(c));
      return { type, columns: quedan.map(([c]) => c), rows: t.rows.map((r) => quedan.map(([, i]) => r[i] ?? null)) };
    };
    const { importar } = await montar(doc);
    await abrirImportar();
    await elegir('Hotel Roles.xlsx', catalogTableWorkbook([sinIds('role')]).bytes);
    expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(I.sinColumnaId(['role']));
    expect(I.sinColumnaId(['role'])).toBe('The sheet "role" has no "id" column, so its rows cannot be matched to the catalog. Turn on Settings → Advanced, export the table again (the id columns are then included) and import that file.');
    expect(dialogo()!.querySelector('table')).toBeNull();
    expect(estado()).not.toContain('every row with a change was refused');
    expect(estado()).not.toContain('not imported');
    expect(boton(I.nadaQueCambiar)!.disabled).toBe(true);
    // With a sheet that has its ids: that one is planned as usual, the notice stays beside it.
    const unidades = catalogTable(doc, 'unit');
    await elegir('mixed.xlsx', catalogTableWorkbook([sinIds('role'), sinIds('system'),
      { type: 'unit', columns: unidades.columns, rows: unidades.rows.map((r) => (r[0] === FINANCE ? r.map((c, i) => (unidades.columns[i] === 'description' ? 'Accounts' : c)) : r)) }]).bytes);
    expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(I.sinColumnaId(['role', 'system']));
    expect(estado()).toContain('1 to update, 3 unchanged.');
    expect(lineas()).toEqual(['unit, row 5 | Update | Unit Finance | Description: @finance; back office → Accounts']);
    await pulsar(I.aplicar);
    expect(dialogo()!.textContent).toContain('1 object updated.');
    expect(importar).toHaveBeenCalledTimes(1);
  });

  it('a file that is not a workbook, and one over the size limit, say so', async () => {
    const { document: doc } = hotel();
    await montar(doc);
    await abrirImportar();
    await elegir('broken.xlsx', 'not a zip at all');
    expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(T.escenario.importarIlegible);
    expect(boton(I.aplicar)).toBeUndefined();
    const entrada = dialogo()!.querySelector<HTMLInputElement>('input[type="file"]')!;
    const grande = new File(['x'], 'huge.csv');
    Object.defineProperty(grande, 'size', { value: 51 * 1024 * 1024 });
    Object.defineProperty(entrada, 'files', { value: [grande], configurable: true });
    await act(async () => { entrada.dispatchEvent(new Event('change', { bubbles: true })); });
    await esperar(() => { expect(dialogo()!.querySelector('[role="alert"]')!.textContent).toBe(T.escenario.importarDemasiadoGrande); });
  });

  it('what the sheet holds renders as text: names, sheet names and long values', async () => {
    const { document: doc } = hotel();
    await montar(doc);
    await abrirImportar();
    const largo = 'y'.repeat(400);
    await elegir('hostile.xlsx', libro(doc, (poner) => {
      poner('role', null, { name: '<img src=x onerror="alert(1)">' });
      poner('unit', FINANCE, { description: largo });
    }));
    expect(dialogo()!.querySelector('img')).toBeNull();
    expect(lineas().find((l) => l.includes('Create'))).toContain('Role <img src=x onerror="alert(1)">');
    const celda = [...dialogo()!.querySelectorAll<HTMLElement>('td span[title]')].find((s) => s.title.includes(largo))!;
    expect(celda.textContent!.length).toBeLessThan(200);
  });
});

describe('the preview words the fields of positions, controls and pool links (#881)', () => {
  it('lists by name, booleans and tokens translated, the unknown ids of a list and a pool link’s missing process', async () => {
    const base = hotel().document;
    const auditor = base.catalog!.find((o) => o.name === 'Auditor')!.id;
    const clerk = base.catalog!.find((o) => o.name === 'Billing clerk')!.id;
    const doc: ProjectDocument = { ...base, catalog: [...base.catalog!,
      { type: 'position', id: 'position-a', name: 'Front lead', revision: 1, roleRefs: [auditor] },
      { type: 'position', id: 'position-b', name: 'Porter', revision: 1 },
      { type: 'control', id: 'control-a', name: 'Daily check', revision: 1, kind: 'detective' },
    ] };
    await montar(doc);
    await abrirImportar();
    await elegir('org.xlsx', libro(doc, (poner) => {
      poner('position', 'position-a', { roleRefs: `${auditor}; ${clerk}`, head: true });
      poner('position', 'position-b', { roleRefs: `${clerk}; role-nope` });
      poner('control', 'control-a', { kind: 'preventive' });
      poner('role', auditor, { poolLinks: '[{"process":"process-nope","pool":"cashier"}]' });
    }));
    const todas = lineas().join('\n');
    expect(todas).toContain('Roles performed: Auditor → Auditor; Billing clerk');
    expect(todas).toContain('Heads its unit: — → Yes');
    expect(todas).toContain('Kind: Detective → Preventive');
    expect(todas).toContain(I.motivos.sinReferencia('Roles performed', 'role-nope'));
    expect(todas).toContain(I.motivos.sinProceso('process-nope'));
  });
});

describe('KPIs in an import (#967)', () => {
  const KPI: CatalogObject = { type: 'kpi', id: 'kpi-time', name: 'Check-in time', revision: 1, unit: 'min' };

  it('a preview that creates a KPI says its measurements are not included, in EN and ES', async () => {
    await montar(hotel().document);
    await abrirImportar();
    await elegir('kpis.csv', catalogCsv({ ...hotel().document, catalog: [KPI] }, 'kpi').text);
    await act(async () => {
      const tipo = dialogo()!.querySelector<HTMLSelectElement>('select')!;
      // `kpi` is offered in a repository without KPIs.
      expect([...tipo.options].map((o) => o.value)).toContain('kpi');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(tipo, 'kpi');
      tipo.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await listoElPlan();
    await marcar(I.crearConIds);
    expect(dialogo()!.textContent).toContain(T.kpi.sinMediciones);
    act(() => setLocale('es'));
    expect(dialogo()!.textContent).toContain(ES.kpi.sinMediciones);
  });

  it('a preview that only updates KPIs says nothing about measurements', async () => {
    const doc = { ...hotel().document, catalog: [...hotel().document.catalog!, KPI] };
    await montar(doc);
    await abrirImportar();
    await elegir('kpis.xlsx', libro(doc, (poner) => poner('kpi', KPI.id, { name: 'Time to check in' })));
    expect(dialogo()!.textContent).toContain(I.cuentas(1, 0, 0, 0));
    expect(dialogo()!.textContent).not.toContain(T.kpi.sinMediciones);
  });
});

describe('a repeated import without ids (#1050)', () => {
  const aviso = (): HTMLElement | null => dialogo()!.querySelector('.importar-repetidos');

  it('`,Night porter` over a role of that name: the hint before Apply; Apply still works', async () => {
    const base = hotel().document;
    const doc = { ...base, catalog: [...base.catalog!, { type: 'role', id: 'constructor', name: 'Night porter', revision: 1 }] };
    const { app } = await montar(doc);
    await pestana(T.catalogo.panel.tipos.role);
    await abrirImportar();
    await elegir('roles.csv', 'id,name\n,night PORTER \n,Valet\n,Valet\n');
    expect(aviso()!.textContent).toBe(I.repetidos(1, 'night PORTER'));
    expect(boton(I.aplicar)!.getAttribute('aria-describedby')).toBe(aviso()!.id);
    act(() => setLocale('es'));
    expect(aviso()!.textContent).toBe(ES.tablas.importacion.repetidos(1, 'night PORTER'));
    act(() => setLocale('en'));
    await pulsar(I.aplicar);
    await esperar(() => { expect(dialogo()!.textContent).toContain(I.resumen(0, 3, 0)); });
    expect(app.doc.catalog!.filter((o) => o.type === 'role' && /night porter/i.test(o.name))).toHaveLength(2);
    expect(aviso()).toBeNull();
  });

  it('a name repeated in the sheet is said once, with the rows counted', async () => {
    await montar(hotel().document);
    await pestana(T.catalogo.panel.tipos.role);
    await abrirImportar();
    await elegir('roles.csv', 'id,name\n,Auditor\n,AUDITOR\n,Auditor\n');
    expect(aviso()!.textContent).toBe(I.repetidos(3, 'Auditor'));
  });

  it('no hint for new names, the same name of another type, or a row with its id', async () => {
    const { document: doc } = hotel();
    await montar(doc);
    await abrirImportar();
    await elegir('nothing.xlsx', libro(doc, (poner) => {
      poner('unit', null, { name: 'Auditor' });
      poner('role', AUDITOR, { name: 'Auditor' });
    }));
    expect(boton(I.aplicar)).toBeDefined();
    expect(aviso()).toBeNull();
  });
});

describe('a row that makes a system depend on itself (#1163, RM-07 § 12)', () => {
  it.each(['en', 'es'] as const)('is refused in the preview with the text of § 5 (%s)', async (locale) => {
    const doc = hotel().document;
    await montar(doc);
    await abrirImportar();
    await act(async () => { setLocale(locale); });
    await elegir('tablas.xlsx', libro(doc, (poner) => { poner('system', KEY_ENCODER, { dependsOnRefs: KEY_ENCODER }); }));
    expect(lineas().join()).toContain(locale === 'en' ? `system/${KEY_ENCODER} cannot depend on itself.` : `system/${KEY_ENCODER} no puede depender de sí mismo.`);
  });
});
