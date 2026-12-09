// @vitest-environment jsdom
/**
 * The tables view (#824): `TablesView` over the "Hotel tables" fixture of #820/#821. Every value is
 * the engine's (`catalogTable`, `repositoryElementTable`); what is checked here is what the dialog
 * makes of them: tabs, sort, filter, columns, exports of what is shown, the per-type notice, and
 * the activation of a row. The shell's side (File menu, ⌘K, the guard) is `App.test.tsx`.
 */
import {
  elementTableCsv, elementTableWorkbook, processesOf, repositoryElementTable, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GHOST_ROLE, hotelTables, hotelTablesIds } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { readCsv, readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { setLocale } from './i18n';
import { avisoDeTipo, TablesView } from './TablesView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); localStorage.clear(); });

interface Opciones { enLienzo?: string; mostrarIds?: boolean; aviso?: (type: string) => string | null }

async function montar(documento: ProjectDocument, { enLienzo = 'check-in', mostrarIds = false, aviso }: Opciones = {}) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array, nombre: string) => void>();
  const abrirObjeto = vi.fn<(objeto: { type: string; id: string }) => void>();
  const ir = vi.fn<(destino: { slug: string; element: string }) => void>();
  const cerrado = vi.fn<() => void>();
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <TablesView leer={async () => ({ documento, enLienzo })} mostrarIds={mostrarIds} {...(aviso !== undefined ? { avisoDeTipo: aviso } : {})}
      onExportar={exportar} onAbrirObjeto={abrirObjeto} onIr={ir} onCerrar={() => { cerrado(); setAbierto(false); }} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  const quitar = (): void => { act(() => { raiz.unmount(); }); contenedor.remove(); };
  desmontar.push(quitar);
  await listo();
  return { exportar, abrirObjeto, ir, cerrado, quitar };
}

/** Waits for the element table: it is read a frame after its tab opens, then over a few turns of the event loop. */
async function esperar(comprobar: () => void): Promise<void> {
  // Each poll lets a frame and the read's turns pass inside `act`, which then draws what they set.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 20); }); });
    comprobar();
  }, { timeout: 5000 });
}
const dialogo = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog.tablas');
async function listo(): Promise<void> {
  await vi.waitFor(() => { expect(dialogo()!.querySelector('table')).not.toBeNull(); });
}
const cabeceras = (): string[] => [...dialogo()!.querySelectorAll('thead th')].map((th) => th.querySelector('.tabla-orden')?.firstChild?.textContent ?? th.textContent!);
const filas = (): string[][] => [...dialogo()!.querySelectorAll('tbody tr[data-fila]')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent!));
const columna = (nombre: string): string[] => { const i = cabeceras().indexOf(nombre); return filas().map((f) => f[i]!); };
async function pestana(nombre: string): Promise<void> {
  const tab = [...dialogo()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === nombre)!;
  await act(async () => { tab.click(); });
}
async function filtrar(texto: string): Promise<void> {
  const campo = dialogo()!.querySelector<HTMLInputElement>('input[type="search"]')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { set.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function ordenar(nombre: string): Promise<void> {
  const boton = [...dialogo()!.querySelectorAll<HTMLButtonElement>('thead .tabla-orden')].find((b) => b.firstChild?.textContent === nombre)!;
  await act(async () => { boton.click(); });
}
const casilla = (nombre: string): HTMLInputElement | undefined =>
  [...dialogo()!.querySelectorAll<HTMLLabelElement>('.tabla-columnas label')].find((l) => l.textContent === nombre)?.querySelector('input') ?? undefined;
async function boton(nombre: string): Promise<void> {
  const b = [...dialogo()!.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === nombre)!;
  await act(async () => { b.click(); });
}
async function elementos(alcance: 'proceso' | 'todos' = 'proceso'): Promise<void> {
  await pestana(T.tablas.elementos);
  if (alcance === 'todos') {
    const radio = [...dialogo()!.querySelectorAll<HTMLLabelElement>('.raci-alcance label')].find((l) => l.textContent === T.raci.todos)!.querySelector('input')!;
    await act(async () => { radio.click(); });
  }
  await esperar(() => { expect(dialogo()!.querySelector('[aria-label="Elements"] tbody')).not.toBeNull(); });
}
const celda = (texto: string): HTMLElement => [...dialogo()!.querySelectorAll<HTMLElement>('tbody th, tbody td')].find((c) => c.textContent === texto)!;
const tecla = async (el: Element, key: string, extra: KeyboardEventInit = {}): Promise<void> => {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })); });
};

describe('the catalog tabs', () => {
  it('opens on Roles in the engine order; the Name header sorts ascending, then descending', async () => {
    await montar(hotelTables());
    expect(dialogo()!.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe('Roles');
    expect(columna('Name')).toEqual(['Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor']);
    await ordenar('Name');
    expect(columna('Name')).toEqual(['Auditor', 'Billing clerk', 'Receptionist', 'Shift supervisor']);
    expect(dialogo()!.querySelector('thead th[aria-sort]')!.getAttribute('aria-sort')).toBe('ascending');
    await ordenar('Name');
    expect(columna('Name')).toEqual(['Shift supervisor', 'Receptionist', 'Billing clerk', 'Auditor']);
    expect(dialogo()!.querySelector('thead th[aria-sort]')!.getAttribute('aria-sort')).toBe('descending');
    // Every header is a `<th scope="col">`, the name of each row a `<th scope="row">`.
    expect([...dialogo()!.querySelectorAll('thead th')].every((th) => th.getAttribute('scope') === 'col')).toBe(true);
    expect([...dialogo()!.querySelectorAll('tbody th')].map((th) => [th.getAttribute('scope'), th.textContent])).toHaveLength(4);
  });

  it('Systems: an owner not in the catalog reads as the engine’s [id], marked; the PMS row has its owner and revision', async () => {
    await montar(hotelTables());
    await pestana('Systems');
    expect(cabeceras()).toEqual(['Name', 'Description', 'Revision', 'Owner', 'URL', 'Attributes']);
    const filasPorNombre = new Map(filas().map((f) => [f[0], f]));
    expect(filasPorNombre.get('Key card encoder')![3]).toBe(`[${GHOST_ROLE}]`);
    const marca = celda(`[${GHOST_ROLE}]`).querySelector('.no-en-catalogo')!;
    expect(marca.textContent).toBe(`[${GHOST_ROLE}]`);
    expect(marca.getAttribute('title')).toBe(T.catalogo.noEnCatalogo(GHOST_ROLE));
    expect(filasPorNombre.get('Property management system')!.slice(2, 4)).toEqual(['3', 'Receptionist']);
    expect(celda('Receptionist').querySelector('.no-en-catalogo')).toBeNull();
  });

  it('the filter is case- and accent-insensitive over the visible cells', async () => {
    const doc = hotelTables();
    const conAcento = { ...doc, catalog: [...doc.catalog!, { type: 'unit', id: 'unit-h9rcp0000000', name: 'Recepción', revision: 1 }] };
    await montar(conAcento);
    await filtrar('recep');
    expect(columna('Name')).toEqual(['Receptionist']);
    expect(dialogo()!.querySelector('.tabla-cuenta')!.textContent).toBe(T.tablas.filas(1, 4));
    await pestana('Units');
    await filtrar('fin');
    expect(columna('Name')).toEqual(['Finance']);
    await filtrar('recepcion');
    expect(columna('Name')).toEqual(['Recepción']);
    await filtrar('zzz');
    expect(filas()).toEqual([]);
    expect(dialogo()!.textContent).toContain(T.tablas.sinCoincidencias);
  });

  it('hiding Description removes it, lasts across a reopening (lila.tables.v1) and leaves it out of the export; ids only with Advanced', async () => {
    const doc = hotelTables();
    const primera = await montar(doc);
    expect(casilla('Id')).toBeUndefined();
    await act(async () => { casilla('Description')!.click(); });
    expect(cabeceras()).not.toContain('Description');
    expect(JSON.parse(localStorage.getItem('lila.tables.v1')!)).toEqual({ role: { shown: [], hidden: ['description'], sort: null } });
    await pestana('Systems');
    // Advanced off: the owner's id column is neither shown nor offered.
    expect(cabeceras()).toContain('Owner');
    expect(cabeceras()).not.toContain('Owner (id)');
    expect(casilla('Owner (id)')).toBeUndefined();
    primera.quitar();

    const segunda = await montar(doc);
    expect(cabeceras()).toEqual(['Name', 'Revision', 'Unit', 'Attributes']);
    expect(casilla('Description')!.checked).toBe(false);
    await boton(T.tablas.exportarXlsx);
    const [tipo, bytes, nombre] = segunda.exportar.mock.calls[0]!;
    expect([tipo, nombre]).toEqual(['xlsx', 'Roles']);
    const hojas = readWorkbook(bytes as Uint8Array);
    expect(hojas.map((h) => h.name)).toEqual(['role']);
    expect(hojas[0]!.rows[0]).toEqual(['name', 'revision', 'unitRef.name', 'attributes']);
  });

  it('Advanced on: the id columns are shown and offered', async () => {
    await montar(hotelTables(), { mostrarIds: true });
    await pestana('Systems');
    expect(cabeceras()).toEqual(['Id', 'Name', 'Description', 'Revision', 'Owner (id)', 'Owner', 'URL', 'Attributes']);
    expect(casilla('Id')!.checked).toBe(true);
    expect(casilla('Owner (id)')!.checked).toBe(true);
    // `constructor` is a row like any other (#762).
    expect(columna('Id')).toContain('constructor');
  });

  it('exports the filtered rows of the visible columns: CSV through the #743 rule, XLSX with the same cells', async () => {
    const { exportar } = await montar(hotelTables());
    await pestana('Documents');
    await filtrar('invoice');
    await boton(T.tablas.exportarCsv);
    await boton(T.tablas.exportarXlsx);
    const [[tipoCsv, csv, nombre], [tipoXlsx, xlsx]] = exportar.mock.calls as [['csv', string, string], ['xlsx', Uint8Array, string]];
    expect([tipoCsv, tipoXlsx, nombre]).toEqual(['csv', 'xlsx', 'Documents']);
    const lineas = csv.split('\r\n');
    expect(lineas[0]).toBe('name,description,revision,ownerRef.name,url,attachment.name,attachment.size,attributes');
    expect(lineas).toHaveLength(3);
    expect(lineas[1]!.split(',').slice(0, 2)).toEqual(['Invoice template', `"'=HYPERLINK(""https://x.test"")"`]);
    const libro = readWorkbook(xlsx)[0]!.rows;
    const leido = readCsv(csv).rows;
    expect(libro[0]).toEqual(leido[0]);
    expect(libro).toHaveLength(2);
    expect(libro[1]![0]).toBe('Invoice template');
    // Nothing was lost: no report.
    expect(dialogo()!.querySelector('.catalogo-aviso[role="status"]')).toBeNull();
  });

  it('Enter or a double-click on a catalog row closes the view and opens the object', async () => {
    const { abrirObjeto, cerrado } = await montar(hotelTables());
    await pestana('Systems');
    await act(async () => { celda('Key card encoder').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(cerrado).toHaveBeenCalledOnce();
    expect(abrirObjeto).toHaveBeenCalledWith({ type: 'system', id: 'constructor' });
  });
});

describe('the Elements tab', () => {
  it('the canvas process: its rows in document order; Enter on a name closes and goes to the element', async () => {
    const { ir, cerrado } = await montar(hotelTables());
    await elementos();
    expect(columna('Name')).toEqual(['Guest arrives', 'Greet guest', 'Verify booking', 'Take payment', 'Bill the stay', 'Guest checked in']);
    const llamada = filas()[4]!;
    expect(llamada[cabeceras().indexOf('Type')]).toBe('callActivity');
    expect(llamada[cabeceras().indexOf('Calls')]).toBe('billing');
    // `calls` does not apply to a task: greyed.
    const calls = cabeceras().indexOf('Calls');
    expect(dialogo()!.querySelectorAll('tbody tr[data-fila]')[1]!.children[calls]!.classList.contains('no-aplica')).toBe(true);
    expect(dialogo()!.querySelectorAll('tbody tr[data-fila]')[4]!.children[calls]!.classList.contains('no-aplica')).toBe(false);
    // A document reference not in the catalog is marked.
    expect(celda('Key card encoder; Property management system').querySelector('.no-en-catalogo')).toBeNull();
    expect(dialogo()!.querySelector('tbody .no-en-catalogo')!.textContent).toBe('[document-h0gh0st0000d]');

    // The row header: «Take payment» is also the next cell of «Verify booking».
    const pago = [...dialogo()!.querySelectorAll<HTMLElement>('tbody th')].find((c) => c.textContent === 'Take payment')!;
    await act(async () => { pago.focus(); });
    await tecla(pago, 'Enter');
    expect(cerrado).toHaveBeenCalledOnce();
    expect(ir).toHaveBeenCalledWith({ slug: 'check-in', element: 'Task_Payment' });
  });

  it('a double-click on any cell of an element row does what Enter does', async () => {
    const { ir } = await montar(hotelTables());
    await elementos();
    const fila = dialogo()!.querySelectorAll('tbody tr[data-fila]')[3]!;
    await act(async () => { fila.children[cabeceras().indexOf('Lane')]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(ir).toHaveBeenCalledWith({ slug: 'check-in', element: 'Task_Payment' });
  });

  it('every process of the ids variant: Archive is listed as unreadable with the engine’s message, the others’ rows are shown', async () => {
    const doc = hotelTablesIds();
    const esperado = await repositoryElementTable(doc);
    expect(esperado.unreadable.map((p) => p.slug)).toEqual(['archive']);
    await montar(doc);
    await elementos('todos');
    await esperar(() => { expect(filas()).toHaveLength(esperado.rows.length); });
    expect(dialogo()!.textContent).toContain(T.raci.ilegible(esperado.unreadable[0]!.name, esperado.unreadable[0]!.message));
    expect(columna('Process')).toEqual(esperado.rows.map((r) => r.process));
  });

  it('with every column shown and no filter, the exports are byte for byte the engine’s element writers', async () => {
    const doc = hotelTablesIds();
    const { exportar } = await montar(doc, { mostrarIds: true });
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    await boton(T.tablas.exportarCsv);
    await boton(T.tablas.exportarXlsx);
    const tabla = await repositoryElementTable(doc);
    expect(exportar.mock.calls[0]![1]).toBe(elementTableCsv(tabla).text);
    expect(exportar.mock.calls[1]![1]).toEqual(elementTableWorkbook(tabla).bytes);
    expect(exportar.mock.calls[0]![2]).toBe('Elements All processes');
  });

  it('Advanced off: no element id column, in the table or the chooser; on: it is there', async () => {
    const primera = await montar(hotelTables());
    await elementos();
    expect(cabeceras()).not.toContain('Id');
    expect(cabeceras()).not.toContain('Responsible (id)');
    expect(cabeceras()).toContain('Responsible (R)');
    expect(casilla('Id')).toBeUndefined();
    primera.quitar();
    await montar(hotelTables(), { mostrarIds: true });
    await elementos();
    expect(cabeceras().slice(0, 3)).toEqual(['Process', 'Id', 'Name']);
    expect(casilla('Id')!.checked).toBe(true);
  });

  it('#826: «Read as text…» sits beside the exports on Elements only; it closes the view, then asks for the textual view', async () => {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const orden: string[] = [];
    const doc = hotelTables();
    await act(async () => {
      raiz.render(<TablesView leer={async () => ({ documento: doc, enLienzo: 'check-in' })} mostrarIds={false} onExportar={() => {}} onAbrirObjeto={() => {}} onIr={() => {}}
        onLeerComoTexto={() => orden.push(`texto ${String(dialogo()!.open)}`)} onCerrar={() => orden.push('cerrar')} />);
    });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    await listo();
    const leer = (): HTMLButtonElement | undefined => [...dialogo()!.querySelectorAll<HTMLButtonElement>('.tabla-datos-barra button')].find((b) => b.textContent === T.texto.abrir);
    expect(leer()).toBeUndefined();
    await elementos();
    expect([...dialogo()!.querySelectorAll('.tabla-datos-barra button')].map((b) => b.textContent)).toEqual([T.tablas.exportarXlsx, T.tablas.exportarCsv, T.texto.abrir]);
    await act(async () => { leer()!.click(); });
    expect(orden).toEqual(['cerrar', 'texto false']);
  });
});

describe('the export report names what it left out (QA of #837, M1)', () => {
  const LARGO = 'x'.repeat(32_768);
  const conRoles = (cambiar: (o: { type: string; id: string; name: string }) => object): ProjectDocument => {
    const doc = hotelTables();
    return { ...doc, catalog: doc.catalog!.map((o) => (o.type === 'role' ? { ...o, ...cambiar(o) } : o)) as NonNullable<ProjectDocument['catalog']> };
  };
  const aviso = (): string => dialogo()!.querySelector('.catalogo-aviso[role="status"]')!.textContent!;

  it('a cell lost on the sheet of unreadable processes is reported too, by the process’s slug (QA round 2)', async () => {
    const base = hotelTablesIds();
    const doc = { ...base, processes: base.processes!.map((p) => (p.slug === 'archive' ? { ...p, name: 'Arch\u0001ive' } : p)) } as ProjectDocument;
    await montar(doc);
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    await boton(T.tablas.exportarXlsx);
    expect(aviso()).toBe(T.tablas.informePerdidas(1, T.tablas.celda('archive', 'Name')));
    await boton(T.tablas.exportarCsv);
    expect(dialogo()!.querySelector('.catalogo-aviso[role="status"]')).toBeNull();
  });

  it('Advanced off: a dropped role is named by its name and the column by its header', async () => {
    await montar(conRoles((o) => (o.name === 'Auditor' ? { description: LARGO } : {})));
    await boton(T.tablas.exportarXlsx);
    expect(aviso()).toBe(T.tablas.informeLargas(1, 'Auditor (Description)'));
  });

  it('a lossy cell names its row; Advanced on adds the id', async () => {
    const doc = conRoles((o) => (o.name === 'Receptionist' ? { description: 'a\u0001b' } : {}));
    const primera = await montar(doc);
    await boton(T.tablas.exportarXlsx);
    expect(aviso()).toBe(T.tablas.informePerdidas(1, 'Receptionist (Description)'));
    // CSV keeps the character: nothing to report.
    await boton(T.tablas.exportarCsv);
    expect(dialogo()!.querySelector('.catalogo-aviso[role="status"]')).toBeNull();
    primera.quitar();
    await montar(doc, { mostrarIds: true });
    await boton(T.tablas.exportarXlsx);
    expect(aviso()).toBe(T.tablas.informePerdidas(1, 'Receptionist [role-h5rc9p4t1n6s] (Description)'));
  });

  it('more than five: the first five in the shown order, then «and N more»', async () => {
    const doc = hotelTables();
    const muchos = { ...doc, catalog: [...doc.catalog!, ...Array.from({ length: 4 }, (_, i) => ({ type: 'role', id: `role-hlong${i}0000000`, name: `Long ${i}`, revision: 1 }))]
      .map((o) => (o.type === 'role' ? { ...o, description: LARGO } : o)) } as ProjectDocument;
    await montar(muchos);
    await ordenar('Name');
    await boton(T.tablas.exportarCsv);
    expect(aviso()).toBe(T.tablas.informeLargas(8,
      ['Auditor', 'Billing clerk', 'Long 0', 'Long 1', 'Long 2'].map((n) => `${n} (Description)`).join('; ') + `; ${T.tablas.yMas(3)}`));
  });

  it('an element in the all-processes scope is named by its process and its name', async () => {
    const doc = hotelTables();
    await montar({ ...doc, model: { ...doc.model, xml: doc.model.xml.replace('Welcome the guest and ask for the booking reference.', LARGO) } });
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    await boton(T.tablas.exportarXlsx);
    expect(aviso()).toBe(T.tablas.informeLargas(1, `${T.tablas.filaElemento('Check-in', 'Greet guest')} (Documentation)`));
  });

  it('cuts a long row name in the notice', async () => {
    await montar(conRoles((o) => (o.name === 'Auditor' ? { name: `${'Ä'.repeat(100)}\n<b>`, description: LARGO } : {})));
    await boton(T.tablas.exportarCsv);
    expect(aviso()).toBe(T.tablas.informeLargas(1, `${'Ä'.repeat(59)}… (Description)`));
    expect(dialogo()!.querySelector('.catalogo-aviso b')).toBeNull();
  });
});

describe('round 2 of the QA of #837', () => {
  it('N4: each Elements scope exports under its own name', async () => {
    const { exportar } = await montar(hotelTables());
    await elementos();
    await boton(T.tablas.exportarCsv);
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    await boton(T.tablas.exportarCsv);
    expect(exportar.mock.calls.map((c) => c[2])).toEqual(['Elements check-in', 'Elements All processes']);
  });

  it('N1: the element table is read only after a frame, so «Reading the processes…» is drawn first', async () => {
    const marcos: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { marcos.push(cb); return marcos.length; });
    await montar(hotelTables());
    await pestana(T.tablas.elementos);
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 50); }); });
    expect(dialogo()!.querySelector('[role="status"]')!.textContent).toBe(T.tablas.pendiente);
    expect(dialogo()!.querySelector('[aria-label="Elements"]')).toBeNull();
    raf.mockRestore();
    for (const cb of marcos.splice(0)) cb(0);
    await esperar(() => { expect(filas()).toHaveLength(6); });
  });
});

describe('the per-type notice', () => {
  it('a stub notice for role shows above the Roles table only', async () => {
    await montar(hotelTables(), { aviso: (type) => (type === 'role' ? 'About roles' : null) });
    expect(dialogo()!.querySelector('.tablas-aviso')!.textContent).toBe('About roles');
    await pestana('Units');
    expect(dialogo()!.querySelector('.tablas-aviso')).toBeNull();
    await elementos();
    expect(dialogo()!.querySelector('.tablas-aviso')).toBeNull();
  });

  it('the shipped function: no A1 tab has one; person gets the personal-data notice, in both languages', async () => {
    await montar(hotelTables());
    for (const tab of ['Roles', 'Units', 'Systems', 'Documents']) {
      await pestana(tab);
      expect(dialogo()!.querySelector('.tablas-aviso')).toBeNull();
    }
    expect(['role', 'unit', 'system', 'document'].map(avisoDeTipo)).toEqual([null, null, null, null]);
    expect(avisoDeTipo('person')).toBe('What you write about a person (name, description, attributes) travels with every copy of this file.');
    act(() => { setLocale('es'); });
    expect(avisoDeTipo('person')).toBe(ES.catalogo.panel.datosPersonales);
    expect(ES.catalogo.panel.datosPersonales).toBe('Lo que escribas sobre una persona (nombre, descripción, atributos) viaja con cada copia de este archivo.');
  });
});

describe('the dialog', () => {
  it('a version 1 project: the catalog tabs have their header and an empty line; Elements has its process', async () => {
    const { formatVersion: _v, catalog: _c, processes: _p, process: _q, ...v1 } = hotelTables();
    const slug = processesOf(v1)[0]!.slug;
    await montar(v1, { enLienzo: slug });
    for (const tab of ['Roles', 'Units', 'Systems', 'Documents']) {
      await pestana(tab);
      expect(cabeceras()).toContain('Name');
      expect(filas()).toEqual([]);
      expect(dialogo()!.textContent).toContain(T.tablas.sinCatalogo);
    }
    await elementos();
    expect(columna('Name')).toHaveLength(6);
    // Without a catalog, references read as their ids, unmarked.
    expect(dialogo()!.querySelector('tbody .no-en-catalogo')).toBeNull();
  });

  it('keyboard: arrows move the cell focus, the tabs follow the arrows, Esc closes', async () => {
    const { cerrado } = await montar(hotelTables());
    const primera = celda('Receptionist');
    expect(primera.tabIndex).toBe(0);
    await act(async () => { primera.focus(); });
    await tecla(primera, 'ArrowDown');
    expect(document.activeElement!.textContent).toBe('Shift supervisor');
    await tecla(document.activeElement!, 'ArrowRight');
    expect(document.activeElement!.getAttribute('data-celda')).toBe('1:1');
    await tecla(document.activeElement!, 'End');
    expect(document.activeElement!.getAttribute('data-celda')).toBe('1:4');
    await tecla(document.activeElement!, 'Home', { ctrlKey: true });
    expect(document.activeElement!.getAttribute('data-celda')).toBe('0:0');
    // One tab stop in the body.
    expect(dialogo()!.querySelectorAll('tbody [tabindex="0"]')).toHaveLength(1);

    const tab = dialogo()!.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
    await act(async () => { tab.focus(); });
    await tecla(tab, 'ArrowRight');
    expect(document.activeElement!.textContent).toBe('Units');
    expect(document.activeElement!.getAttribute('aria-selected')).toBe('true');

    await tecla(dialogo()!, 'Escape');
    expect(cerrado).toHaveBeenCalledOnce();
    expect(dialogo()).toBeNull();
  });

  it('nothing is written: the document read is the same after the tables were built, sorted, filtered and exported', async () => {
    const doc = hotelTables();
    const antes = structuredClone(doc);
    const catalogo = doc.catalog;
    const modelo = doc.model;
    await montar(doc);
    await ordenar('Name');
    await filtrar('a');
    await boton(T.tablas.exportarXlsx);
    await elementos('todos');
    await esperar(() => { expect(filas().length).toBeGreaterThan(6); });
    await tecla(dialogo()!, 'Escape');
    expect(doc.catalog).toBe(catalogo);
    expect(doc.model).toBe(modelo);
    expect(doc).toEqual(antes);
  });

  it('a result for a scope that is no longer asked for, or after the view closed, is dropped', async () => {
    const doc = hotelTables();
    const { quitar } = await montar(doc);
    const error = vi.spyOn(console, 'error');
    await pestana(T.tablas.elementos);
    // Closed while the element table is being read: no update on the unmounted view.
    quitar();
    await new Promise((r) => { setTimeout(r, 0); });
    await repositoryElementTable(doc);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

it('#825: «Import Excel/CSV…» is offered only when the app gives `onImportar` (the import itself is ImportarCatalogo.test.tsx)', async () => {
  await montar(hotelTables());
  expect([...dialogo()!.querySelectorAll('button')].some((b) => b.textContent === T.tablas.importar)).toBe(false);
});
