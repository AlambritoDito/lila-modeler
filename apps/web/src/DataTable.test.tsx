// @vitest-environment jsdom
/**
 * The generic table of the tables view (#824): cells are text, keys such as `constructor` and
 * `__proto__` are keys like any other, the sort and filter rules, the choices kept in
 * `lila.tables.v1`, the view handed to the toolbar, and the windowed body of a large table.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTable, plegar, type CommitResult, type DataCell, type DataColumn, type DataTableView } from './DataTable';
import { setLocale } from './i18n';
import { en as T } from './strings.en';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Fila = ReadonlyMap<string, DataCell>;
const col = (key: string, extra: Partial<DataColumn> = {}): DataColumn => ({ key, label: key, kind: 'text', defaultVisible: true, ...extra });
const fila = (o: Record<string, DataCell>): Fila => new Map(Object.entries(o));
const valor = (row: Fila, key: string): DataCell => row.get(key) ?? null;

const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); localStorage.clear(); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); localStorage.clear(); });

async function montar(columns: readonly DataColumn[], rows: readonly Fila[], extra: { id?: string; toolbar?: (v: DataTableView<Fila>) => React.ReactNode; onActivate?: (row: Fila, c: DataColumn) => void } = {}) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => {
    raiz.render(<DataTable<Fila> id={extra.id ?? 't'} label="Test" columns={columns} rows={rows} rowKey={(r) => String(r.get('k'))}
      cellValue={valor} rowHeader="k" toolbar={extra.toolbar} onActivate={extra.onActivate} />);
  });
  const quitar = (): void => { act(() => { raiz.unmount(); }); contenedor.remove(); };
  desmontar.push(quitar);
  return { contenedor, quitar };
}
const filas = (c: ParentNode): string[][] => [...c.querySelectorAll('tbody tr[data-fila]')].map((tr) => [...tr.children].map((x) => x.textContent!));
const ordenar = async (c: ParentNode, label: string): Promise<void> => {
  const b = [...c.querySelectorAll<HTMLButtonElement>('.tabla-orden')].find((x) => x.firstChild?.textContent === label)!;
  await act(async () => { b.click(); });
};
async function filtrar(c: ParentNode, texto: string): Promise<void> {
  const campo = c.querySelector<HTMLInputElement>('input[type="search"]')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { set.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}

describe('DataTable', () => {
  it('renders cell values as text: markup, entities, quotes, newlines, RTL and emoji', async () => {
    const raros = ['<b>bold</b>', '&amp; & <', '"quoted" \'single\'', 'two\nlines', 'مرحبا بالعالم', '🐕 Lila'];
    const { contenedor } = await montar([col('k'), col('v')], raros.map((v, i) => fila({ k: `r${i}`, v })));
    expect(filas(contenedor).map((f) => f[1])).toEqual(raros);
    expect(contenedor.querySelector('tbody b')).toBeNull();
  });

  it('constructor and __proto__ are row keys, column keys and a table id like any other', async () => {
    const columnas = [col('k'), col('constructor'), col('__proto__')];
    const rows: Fila[] = [
      new Map<string, DataCell>([['k', '__proto__'], ['constructor', 'b'], ['__proto__', 2]]),
      new Map<string, DataCell>([['k', 'constructor'], ['constructor', 'a'], ['__proto__', 1]]),
    ];
    const { contenedor, quitar } = await montar(columnas, rows, { id: '__proto__' });
    expect(filas(contenedor)).toEqual([['__proto__', 'b', '2'], ['constructor', 'a', '1']]);
    await ordenar(contenedor, '__proto__');
    expect(filas(contenedor).map((f) => f[0])).toEqual(['constructor', '__proto__']);
    const casilla = [...contenedor.querySelectorAll('.tabla-columnas label')].find((l) => l.textContent === 'constructor')!.querySelector('input')!;
    await act(async () => { casilla.click(); });
    expect(filas(contenedor)).toEqual([['constructor', '1'], ['__proto__', '2']]);
    const guardado = JSON.parse(localStorage.getItem('lila.tables.v1')!) as unknown;
    expect(Object.getOwnPropertyDescriptor(guardado, '__proto__')!.value).toEqual({ shown: [], hidden: ['constructor'], sort: { key: '__proto__', dir: 'asc' } });
    quitar();
    const otra = await montar(columnas, rows, { id: '__proto__' });
    expect(filas(otra.contenedor)).toEqual([['constructor', '1'], ['__proto__', '2']]);
  });

  it('sorts numerically, empty cells last both ways, ties by row key; the default order is the given one', async () => {
    const rows = [fila({ k: 'c', n: 'item 10' }), fila({ k: 'a', n: null }), fila({ k: 'b', n: 'Item 9' }), fila({ k: 'd', n: 'item 9' }), fila({ k: 'e', n: '' })];
    const { contenedor } = await montar([col('k'), col('n')], rows);
    expect(filas(contenedor).map((f) => f[0])).toEqual(['c', 'a', 'b', 'd', 'e']);
    await ordenar(contenedor, 'n');
    expect(filas(contenedor).map((f) => f[0])).toEqual(['b', 'd', 'c', 'a', 'e']);
    await ordenar(contenedor, 'n');
    expect(filas(contenedor).map((f) => f[0])).toEqual(['c', 'b', 'd', 'a', 'e']);
  });

  it('filters on the visible cells only, folding case and accents; the toolbar gets the view', async () => {
    const vista = vi.fn<(v: DataTableView<Fila>) => void>();
    const rows = [fila({ k: 'a', n: 'Café', x: 'hidden match' }), fila({ k: 'b', n: 'CAFE', x: '' }), fila({ k: 'c', n: 'tea', x: '' })];
    const { contenedor } = await montar([col('k'), col('n'), col('x', { defaultVisible: false })], rows, { toolbar: (v) => { vista(v); return null; } });
    expect(plegar('Café ÁRBOL')).toBe('cafe arbol');
    await filtrar(contenedor, 'cafe');
    expect(filas(contenedor).map((f) => f[0])).toEqual(['a', 'b']);
    await filtrar(contenedor, 'hidden');
    expect(filas(contenedor)).toEqual([]);
    await filtrar(contenedor, 'CAFÉ');
    await ordenar(contenedor, 'k');
    await ordenar(contenedor, 'k');
    const ultima = vista.mock.calls.at(-1)![0];
    expect(ultima.columns.map((c) => c.key)).toEqual(['k', 'n']);
    expect(ultima.rows.map((r) => r.get('k'))).toEqual(['b', 'a']);
  });

  it('the last visible column cannot be hidden', async () => {
    const { contenedor } = await montar([col('k'), col('n', { defaultVisible: false })], [fila({ k: 'a', n: 'x' })]);
    const casillas = [...contenedor.querySelectorAll<HTMLInputElement>('.tabla-columnas input')];
    expect(casillas.map((c) => [c.checked, c.disabled])).toEqual([[true, true], [false, false]]);
  });

  it('a large table draws a window of rows; the keyboard reaches the last row and draws it', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => fila({ k: `r${String(i).padStart(4, '0')}`, n: i }));
    const activar = vi.fn<(row: Fila, c: DataColumn) => void>();
    const { contenedor } = await montar([col('k'), col('n', { align: 'end' })], rows, { onActivate: activar });
    expect(contenedor.querySelector('table')!.getAttribute('aria-rowcount')).toBe('1001');
    const dibujadas = contenedor.querySelectorAll('tbody tr[data-fila]');
    expect(dibujadas.length).toBeLessThan(100);
    expect(dibujadas[0]!.getAttribute('aria-rowindex')).toBe('2');
    const primera = contenedor.querySelector<HTMLElement>('[data-celda="0:0"]')!;
    await act(async () => { primera.focus(); });
    await act(async () => { primera.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement!.getAttribute('data-celda')).toBe('999:1');
    expect(document.activeElement!.closest('tr')!.getAttribute('aria-rowindex')).toBe('1001');
    expect(contenedor.querySelectorAll('tbody tr[data-fila]').length).toBeLessThan(100);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(activar.mock.calls[0]![0].get('k')).toBe('r0999');
    expect(activar.mock.calls[0]![1].key).toBe('n');
  });

  it('N8: a kept choice hiding every column falls back to the defaults', async () => {
    localStorage.setItem('lila.tables.v1', JSON.stringify({ t: { shown: [], hidden: ['k', 'n'], sort: null } }));
    const { contenedor } = await montar([col('k'), col('n'), col('x', { defaultVisible: false })], [fila({ k: 'a', n: 'x', x: 'y' })]);
    expect(filas(contenedor)).toEqual([['a', 'x']]);
  });

  it('N5: a cell cut by its ellipsis gets its whole text, capped, as a tooltip; a cell that fits gets none', async () => {
    const largo = `<i>${'z'.repeat(2000)}`;
    const { contenedor } = await montar([col('k'), col('n')], [fila({ k: 'a', n: largo }), fila({ k: 'b', n: 'short' })]);
    const anchos = (el: HTMLElement, scroll: number, client: number): void => {
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scroll });
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: client });
    };
    const cortada = contenedor.querySelector<HTMLElement>('[data-celda="0:1"]')!;
    const cabe = contenedor.querySelector<HTMLElement>('[data-celda="1:1"]')!;
    anchos(cortada, 500, 100);
    anchos(cabe, 50, 100);
    await act(async () => { cortada.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await act(async () => { cabe.focus(); });
    expect(cortada.title).toBe(`${largo.slice(0, 999)}…`);
    expect(cortada.querySelector('i')).toBeNull();
    expect(cabe.hasAttribute('title')).toBe(false);
  });

  it('a kept choice that is not a table state is ignored', async () => {
    localStorage.setItem('lila.tables.v1', '{"t": {"hidden": "n", "sort": {"key": 1}}}');
    const { contenedor } = await montar([col('k'), col('n')], [fila({ k: 'a', n: 'x' })]);
    expect(filas(contenedor)).toEqual([['a', 'x']]);
    localStorage.setItem('lila.tables.v1', 'not json');
    const otra = await montar([col('k'), col('n')], [fila({ k: 'a', n: 'x' })]);
    expect(filas(otra.contenedor)).toEqual([['a', 'x']]);
  });
});

// ---------- #807: grid roles, edit mode, commit hook, read-only reasons ----------

interface Edicion {
  editable?: (row: Fila, c: DataColumn) => boolean;
  readOnlyReason?: (row: Fila, c: DataColumn) => string | null;
  inapplicable?: (row: Fila, c: DataColumn) => boolean;
  onCommit?: (rowKey: string, columnKey: string, text: string) => Promise<CommitResult>;
  onActivate?: (row: Fila, c: DataColumn) => void;
}
async function montarGrid(columns: readonly DataColumn[], rows: readonly Fila[], extra: Edicion = {}) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => {
    raiz.render(<DataTable<Fila> id="g" label="Grid" columns={columns} rows={rows} rowKey={(r) => String(r.get('k'))}
      cellValue={valor} rowHeader="n" onActivate={extra.onActivate} editable={extra.editable} readOnlyReason={extra.readOnlyReason}
      inapplicable={extra.inapplicable} onCommit={extra.onCommit} />);
  });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}
const pulsar = async (el: Element, key: string, extra: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => { el.dispatchEvent(e); });
  return e;
};
const celdaEn = (c: ParentNode, f: number, j: number): HTMLElement => c.querySelector<HTMLElement>(`[data-celda="${f}:${j}"]`)!;
const editor = (c: ParentNode): HTMLInputElement | HTMLTextAreaElement | null => c.querySelector('.tabla-editor');
async function escribirEn(campo: HTMLInputElement | HTMLTextAreaElement, texto: string): Promise<void> {
  const proto = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
}
const anuncio = (c: ParentNode): string => c.querySelector('.tabla-anuncio')!.textContent!;
const COLS = [col('k'), col('n'), col('d', { multiline: true }), col('r', { align: 'end' })];
const FILAS = [fila({ k: 'a', n: 'Alpha', d: 'first', r: 1 }), fila({ k: 'constructor', n: 'Key card encoder', d: 'x', r: 2 }), fila({ k: '__proto__', n: 'Gamma', d: '', r: 3 })];
const editables = (row: Fila, c: DataColumn): boolean => c.key === 'n' || c.key === 'd';
const identidad = (_row: Fila, c: DataColumn): string | null => (c.key === 'r' ? 'Identity' : null);

describe('DataTable as a grid (#807)', () => {
  it('grid roles: the table is a labelled grid, one tabbable cell, aria-selected on it, rowheader and gridcell, aria-readonly where not editable', async () => {
    const c = await montarGrid(COLS, FILAS, { editable: editables, readOnlyReason: identidad });
    const tabla = c.querySelector('table')!;
    expect([tabla.getAttribute('role'), tabla.getAttribute('aria-label')]).toEqual(['grid', 'Grid']);
    expect(c.querySelectorAll('tbody [tabindex="0"]')).toHaveLength(1);
    expect(c.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
    expect(celdaEn(c, 0, 0).getAttribute('aria-selected')).toBe('true');
    expect([...c.querySelectorAll('tbody tr[data-fila] > *')].map((x) => x.getAttribute('role'))).toEqual(Array(3).fill(['gridcell', 'rowheader', 'gridcell', 'gridcell']).flat());
    expect(celdaEn(c, 0, 1).getAttribute('scope')).toBe('row');
    expect([...c.querySelectorAll('tbody tr[data-fila]:first-child > *')].map((x) => x.getAttribute('aria-readonly'))).toEqual(['true', null, null, 'true']);
    // The reason: a title, a description and the grey class; a cell that is simply not editable has none.
    const r = celdaEn(c, 0, 3);
    await act(async () => { r.focus(); });
    expect(r.title).toBe('Identity');
    expect(document.getElementById(r.getAttribute('aria-describedby')!)!.textContent).toBe('Identity');
    expect(r.classList.contains('solo-lectura')).toBe(true);
    const k = celdaEn(c, 0, 0);
    expect([k.getAttribute('aria-describedby'), k.classList.contains('solo-lectura'), k.hasAttribute('title')]).toEqual([null, false, false]);
    expect(r.getAttribute('aria-selected')).toBe('true');
  });

  it('F2 edits, Esc restores and leaves edit mode, a second Esc reaches the dialog; Enter in navigate mode activates', async () => {
    const activar = vi.fn<(row: Fila, c: DataColumn) => void>();
    const c = await montarGrid(COLS, FILAS, { editable: editables, readOnlyReason: identidad, onActivate: activar });
    // Above the table, as the dialog is: what the grid keeps does not get there.
    const fuera = vi.fn<(e: KeyboardEvent) => void>();
    document.body.addEventListener('keydown', fuera);
    desmontar.push(() => document.body.removeEventListener('keydown', fuera));
    const nombre = celdaEn(c, 1, 1);
    await act(async () => { nombre.focus(); });
    await pulsar(nombre, 'Enter');
    expect(activar).toHaveBeenCalledOnce();
    expect(activar.mock.calls[0]![0].get('k')).toBe('constructor');
    await pulsar(nombre, 'F2');
    const campo = editor(c)!;
    expect(campo).toBeInstanceOf(HTMLInputElement);
    expect(campo.value).toBe('Key card encoder');
    expect(document.activeElement).toBe(campo);
    await escribirEn(campo, 'Changed');
    // Keys the editor keeps: not taken by the grid.
    expect((await pulsar(campo, 'ArrowLeft')).defaultPrevented).toBe(false);
    fuera.mockClear();
    const esc = await pulsar(campo, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(fuera).not.toHaveBeenCalled();
    expect(editor(c)).toBeNull();
    expect(nombre.textContent).toBe('Key card encoder');
    expect(document.activeElement).toBe(nombre);
    const segunda = await pulsar(nombre, 'Escape');
    expect(segunda.defaultPrevented).toBe(false);
    expect(fuera).toHaveBeenCalledOnce();
    expect(activar).toHaveBeenCalledOnce();
  });

  it('typing a character on an editable cell edits with it; on a read-only one it announces the reason; Alt+Enter breaks a line in a multi-line cell', async () => {
    const c = await montarGrid(COLS, FILAS, { editable: editables, readOnlyReason: identidad });
    const d = celdaEn(c, 0, 2);
    await act(async () => { d.focus(); });
    const x = await pulsar(d, 'x');
    expect(x.defaultPrevented).toBe(true);
    const campo = editor(c)!;
    expect(campo).toBeInstanceOf(HTMLTextAreaElement);
    expect(campo.value).toBe('x');
    expect([campo.selectionStart, campo.selectionEnd]).toEqual([1, 1]);
    await pulsar(campo, 'Enter', { altKey: true });
    expect(editor(c)!.value).toBe('x\n');
    await pulsar(editor(c)!, 'Escape');
    const r = celdaEn(c, 0, 3);
    await act(async () => { r.focus(); });
    await pulsar(r, 'x');
    expect(editor(c)).toBeNull();
    expect(anuncio(c)).toBe('Identity');
    await pulsar(r, 'F2');
    expect(editor(c)).toBeNull();
    // A cell that is not editable and has no reason: nothing at all.
    const k = celdaEn(c, 0, 0);
    await act(async () => { k.focus(); });
    expect((await pulsar(k, 'x')).defaultPrevented).toBe(false);
    expect(editor(c)).toBeNull();
  });

  it('a refused commit keeps edit mode and the text, aria-invalid with the reason; an accepted one moves down and is announced', async () => {
    let respuesta: CommitResult = { refused: 'Name taken' };
    const commit = vi.fn<(rowKey: string, columnKey: string, text: string) => Promise<CommitResult>>(async () => respuesta);
    const c = await montarGrid(COLS, FILAS, { editable: editables, onCommit: commit });
    const nombre = celdaEn(c, 1, 1);
    await act(async () => { nombre.focus(); });
    await pulsar(nombre, 'F2');
    await escribirEn(editor(c)!, 'Alpha');
    await pulsar(editor(c)!, 'Enter');
    expect(commit).toHaveBeenCalledWith('constructor', 'n', 'Alpha', expect.anything());
    expect(editor(c)!.value).toBe('Alpha');
    expect(nombre.getAttribute('aria-invalid')).toBe('true');
    expect(editor(c)!.getAttribute('aria-invalid')).toBe('true');
    const ids = nombre.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((i) => document.getElementById(i)!.textContent)).toContain('Name taken');
    expect(anuncio(c)).toBe('Name taken');
    expect(nombre.getAttribute('aria-readonly')).toBeNull();

    respuesta = { ok: true };
    await escribirEn(editor(c)!, 'Beta');
    await pulsar(editor(c)!, 'Enter');
    expect(commit).toHaveBeenLastCalledWith('constructor', 'n', 'Beta', expect.anything());
    expect(editor(c)).toBeNull();
    expect(document.activeElement).toBe(celdaEn(c, 2, 1));
    expect(anuncio(c)).toBe(T.tabla.guardado('n', 'Key card encoder'));
  });

  it('while a commit runs the cell is busy; Tab commits and moves right; an unchanged cell is not committed', async () => {
    let soltar: (r: CommitResult) => void = () => {};
    const commit = vi.fn<(rowKey: string, columnKey: string, text: string) => Promise<CommitResult>>(() => new Promise((r) => { soltar = r; }));
    const c = await montarGrid(COLS, FILAS, { editable: editables, onCommit: commit });
    const nombre = celdaEn(c, 0, 1);
    await act(async () => { nombre.focus(); });
    await pulsar(nombre, 'F2');
    await pulsar(editor(c)!, 'Tab');
    expect(commit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(celdaEn(c, 0, 2));
    await pulsar(celdaEn(c, 0, 2), 'F2');
    await escribirEn(editor(c)!, 'new');
    await pulsar(editor(c)!, 'Tab', { shiftKey: true });
    expect(celdaEn(c, 0, 2).getAttribute('aria-busy')).toBe('true');
    expect(editor(c)!.readOnly).toBe(true);
    // Keys wait for the answer.
    expect((await pulsar(editor(c)!, 'Escape')).defaultPrevented).toBe(true);
    expect(editor(c)).not.toBeNull();
    await act(async () => { soltar({ ok: true }); });
    expect(editor(c)).toBeNull();
    expect(document.activeElement).toBe(celdaEn(c, 0, 1));
  });

  it('double-click edits an editable cell without activating; on a read-only cell it activates once; clicking another cell commits first', async () => {
    const activar = vi.fn<(row: Fila, c: DataColumn) => void>();
    const commit = vi.fn<(rowKey: string, columnKey: string, text: string) => Promise<CommitResult>>(async () => ({ ok: true }));
    const c = await montarGrid(COLS, FILAS, { editable: editables, readOnlyReason: identidad, onActivate: activar, onCommit: commit });
    await act(async () => { celdaEn(c, 1, 1).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(editor(c)!.value).toBe('Key card encoder');
    expect(activar).not.toHaveBeenCalled();
    await escribirEn(editor(c)!, 'Renamed');
    const otra = celdaEn(c, 2, 2);
    const abajo = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await act(async () => { otra.dispatchEvent(abajo); });
    expect(abajo.defaultPrevented).toBe(true);
    expect(commit).toHaveBeenCalledWith('constructor', 'n', 'Renamed', expect.anything());
    expect(editor(c)).toBeNull();
    expect(document.activeElement).toBe(otra);
    await act(async () => { celdaEn(c, 1, 3).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(activar).toHaveBeenCalledOnce();
    expect(activar.mock.calls[0]![1].key).toBe('r');
    expect(editor(c)).toBeNull();
  });

  it('an inapplicable cell keeps its grey with its own reason; a table reason comes first', async () => {
    const c = await montarGrid(COLS, FILAS, { inapplicable: (_r, col) => col.key === 'd' || col.key === 'r', readOnlyReason: identidad });
    const d = celdaEn(c, 0, 2);
    expect(d.classList.contains('no-aplica')).toBe(true);
    expect(d.classList.contains('solo-lectura')).toBe(false);
    expect(document.getElementById(d.getAttribute('aria-describedby')!)!.textContent).toBe(T.tabla.noAplica);
    expect(document.getElementById(celdaEn(c, 0, 3).getAttribute('aria-describedby')!)!.textContent).toBe('Identity');
  });

  it('the active cell follows its row through a sort, and a filter that hides it falls back to the same position', async () => {
    const c = await montarGrid(COLS, FILAS);
    const alpha = celdaEn(c, 0, 1);
    await act(async () => { alpha.focus(); });
    const activa = (): [string, string] => { const x = c.querySelector('[aria-selected="true"]')!; return [x.getAttribute('data-celda')!, x.textContent!]; };
    await ordenar(c, 'n');
    expect(activa()).toEqual(['0:1', 'Alpha']);
    await ordenar(c, 'n');
    expect(activa()).toEqual(['2:1', 'Alpha']);
    expect(c.querySelector('[tabindex="0"]')!.textContent).toBe('Alpha');
    await ordenar(c, 'n');
    expect(activa()).toEqual(['0:1', 'Alpha']);
    await filtrar(c, 'key card');
    expect(activa()).toEqual(['0:1', 'Key card encoder']);
  });
});

