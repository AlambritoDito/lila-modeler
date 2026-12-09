// @vitest-environment jsdom
/**
 * The generic table of the tables view (#824): cells are text, keys such as `constructor` and
 * `__proto__` are keys like any other, the sort and filter rules, the choices kept in
 * `lila.tables.v1`, the view handed to the toolbar, and the windowed body of a large table.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTable, plegar, type DataCell, type DataColumn, type DataTableView } from './DataTable';
import { setLocale } from './i18n';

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
