/**
 * A read-only data table (#824, ADONIS "tabular editor" / "textual view"): a native `<table>` with
 * sort buttons in its header, one text filter over the visible cells, a column chooser, and a
 * roving focus over the cells. Generic over its rows: the tables view gives it the catalog of a
 * type or the elements of the processes, a later in-table editor replaces `renderCell` with an
 * input and keeps the keyboard model (arrows move, Home/End, Enter activates).
 *
 * Cell values are data: they render as text, never as markup. Row and column keys are compared
 * as strings and kept in `Map`s, never looked up on a plain object (`constructor`, `__proto__`).
 *
 * Rendering is windowed (measured in #824: every row of a 14,000-row table at once is far over the
 * budget): rows have one fixed height, and only those in view plus a margin are in the DOM; the
 * rest are two spacer rows. `aria-rowcount`/`aria-rowindex` keep the real counts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { storageKey } from './channel';
import { useLocale, useStrings } from './i18n';

export type DataCell = string | number | boolean | null | undefined;

export interface DataColumn {
  readonly key: string;
  readonly label: string;
  /** What the cell holds (the engine's column kind, or the view's own); a CSS hook, nothing more. */
  readonly kind: string;
  readonly defaultVisible: boolean;
  readonly align?: 'start' | 'end';
}

/** What the table shows: the visible columns in order and the filtered rows in the shown order. */
export interface DataTableView<Row> {
  readonly columns: readonly DataColumn[];
  readonly rows: readonly Row[];
}

interface Props<Row> {
  /** The table's name in `lila.tables.v1`, where its visible columns and sort are kept. Read on mount: give each table its own `key`. */
  id: string;
  /** The table's accessible name. */
  label: string;
  columns: readonly DataColumn[];
  rows: readonly Row[];
  /** A key unique within `rows`. */
  rowKey: (row: Row) => string;
  /** The value of a cell: what is filtered, sorted, exported, and shown when there is no `renderCell`. */
  cellValue: (row: Row, key: string) => DataCell;
  /** The cell's content; text of `cellValue` by default. The slot an editor replaces with an input. */
  renderCell?: ((row: Row, column: DataColumn) => ReactNode) | undefined;
  /** Enter on a cell, or a double-click on it. */
  onActivate?: ((row: Row, column: DataColumn) => void) | undefined;
  /** A cell that does not apply to its row (greyed). */
  inapplicable?: ((row: Row, column: DataColumn) => boolean) | undefined;
  /** The column whose cells are row headers (`<th scope="row">`). */
  rowHeader?: string | undefined;
  /** Controls next to the filter that act on what is shown (exports). */
  toolbar?: ((view: DataTableView<Row>) => ReactNode) | undefined;
  /** Shown instead of the body when there are no rows at all (before any filter). */
  empty?: ReactNode;
}

type Orden = { readonly key: string; readonly dir: 'asc' | 'desc' } | null;
interface Guardado { readonly shown: readonly string[]; readonly hidden: readonly string[]; readonly sort: Orden }

const CLAVE = (): string => storageKey('tables.v1');
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function todoGuardado(): Record<string, unknown> {
  try {
    const todo: unknown = JSON.parse(localStorage.getItem(CLAVE()) ?? '{}');
    return typeof todo === 'object' && todo !== null && !Array.isArray(todo) ? todo as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** The kept choices of table `id`; only column keys and a direction, no project data. */
function leer(id: string): Guardado {
  const todo = todoGuardado();
  const g = Object.hasOwn(todo, id) ? todo[id] : undefined;
  if (typeof g !== 'object' || g === null) return { shown: [], hidden: [], sort: null };
  const o = g as Record<string, unknown>;
  const s = Object.hasOwn(o, 'sort') ? o.sort as Record<string, unknown> | null : null;
  const sort: Orden = typeof s === 'object' && s !== null && typeof s.key === 'string' && (s.dir === 'asc' || s.dir === 'desc') ? { key: s.key, dir: s.dir } : null;
  return { shown: lista(Object.hasOwn(o, 'shown') ? o.shown : []), hidden: lista(Object.hasOwn(o, 'hidden') ? o.hidden : []), sort };
}

function guardar(id: string, g: Guardado): void {
  try {
    // A fresh object with `id` defined on it: an id such as `__proto__` is then a key like any other.
    const todo = todoGuardado();
    Object.defineProperty(todo, id, { value: g, enumerable: true, configurable: true, writable: true });
    localStorage.setItem(CLAVE(), JSON.stringify(todo));
  } catch {
    // Private mode or a full storage: the choice lasts as long as the dialog.
  }
}

/** Case- and accent-insensitive form of a text, for the filter. */
export function plegar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const texto = (v: DataCell): string => (v === null || v === undefined ? '' : String(v));

/** The longest tooltip of a cut cell; the whole text is in the filter and the export. */
const TITULO_MAX = 1000;
/** A cell cut off by its ellipsis gets its text as a tooltip (set as text), one that fits none. */
function titular(celda: HTMLElement, valor: string): void {
  if (celda.scrollWidth > celda.clientWidth) celda.title = valor.length > TITULO_MAX ? `${valor.slice(0, TITULO_MAX - 1)}…` : valor;
  else celda.removeAttribute('title');
}

/** The fixed row height before one is measured (jsdom has no layout), and the rows drawn beyond the view. */
const ALTO = 28;
const MARGEN = 20;
/** Rows drawn when the frame has no height to measure (jsdom). */
const SIN_ALTO = 60;

export function DataTable<Row>({ id, label, columns, rows, rowKey, cellValue, renderCell, onActivate, inapplicable, rowHeader, toolbar, empty }: Props<Row>): React.JSX.Element {
  const S = useStrings();
  const T = S.tablas;
  const locale = useLocale();
  const [guardado, setGuardado] = useState<Guardado>(() => leer(id));
  const [filtro, setFiltro] = useState('');
  const [foco, setFoco] = useState({ fila: 0, col: 0 });
  const [inicio, setInicio] = useState(0);
  const [alto, setAlto] = useState(ALTO);
  const [altoMarco, setAltoMarco] = useState(0);
  const marco = useRef<HTMLDivElement>(null);
  /** Set by a key in the body: the cell that gets the focus is then focused once drawn. */
  const mover = useRef(false);

  const cambiar = (g: Guardado): void => { setGuardado(g); guardar(id, g); };

  const shown = useMemo(() => new Set(guardado.shown), [guardado.shown]);
  const hidden = useMemo(() => new Set(guardado.hidden), [guardado.hidden]);
  const visibles = useMemo(() => {
    const elegidas = columns.filter((c) => shown.has(c.key) || (c.defaultVisible && !hidden.has(c.key)));
    if (elegidas.length > 0) return elegidas;
    // A kept choice that hides every column (only reachable by editing storage): the defaults.
    const porDefecto = columns.filter((c) => c.defaultVisible);
    return porDefecto.length > 0 ? porDefecto : columns;
  }, [columns, shown, hidden]);
  const orden = guardado.sort !== null && columns.some((c) => c.key === guardado.sort!.key) ? guardado.sort : null;

  // The visible cells of each row, folded once per row set and column choice: a keystroke in the filter only searches.
  const plegadas = useMemo(
    () => rows.map((row) => visibles.map((c) => plegar(texto(cellValue(row, c.key)))).join('\u0001')),
    [rows, visibles, cellValue],
  );
  const consulta = plegar(filtro.trim());
  const filtradas = useMemo(
    () => (consulta === '' ? rows : rows.filter((_, i) => plegadas[i]!.includes(consulta))),
    [rows, plegadas, consulta],
  );
  const mostradas = useMemo(() => {
    if (orden === null) return filtradas;
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
    const signo = orden.dir === 'asc' ? 1 : -1;
    const claves = filtradas.map((row) => ({ row, v: cellValue(row, orden.key), k: rowKey(row) }));
    claves.sort((a, b) => {
      const va = texto(a.v);
      const vb = texto(b.v);
      // Empty cells last, whichever the direction.
      if (va === '' || vb === '') return va === vb ? (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) : va === '' ? 1 : -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : collator.compare(va, vb);
      return c !== 0 ? signo * c : a.k < b.k ? -1 : a.k > b.k ? 1 : 0;
    });
    return claves.map((c) => c.row);
  }, [filtradas, orden, locale, cellValue, rowKey]);

  // The focused cell, kept inside what is shown.
  const fila = Math.min(foco.fila, Math.max(mostradas.length - 1, 0));
  const col = Math.min(foco.col, Math.max(visibles.length - 1, 0));

  // The window: the rows in view, plus a margin on both sides.
  const cuantas = altoMarco > 0 ? Math.ceil(altoMarco / alto) : SIN_ALTO;
  const desde = Math.max(0, Math.min(inicio, mostradas.length - 1) - MARGEN);
  const hasta = Math.min(mostradas.length, Math.max(inicio, 0) + cuantas + MARGEN);
  const enVentana = (f: number): boolean => f >= desde && f < hasta;
  // The cell Tab enters the body on: the focused one, or the same column of the first row drawn.
  const tabulable = { fila: enVentana(fila) ? fila : desde, col };

  useLayoutEffect(() => {
    const m = marco.current;
    if (m === null) return;
    if (m.clientHeight !== altoMarco) setAltoMarco(m.clientHeight);
    const h = m.querySelector('tbody tr[data-fila]')?.getBoundingClientRect().height ?? 0;
    if (h > 0 && Math.abs(h - alto) > 0.5) setAlto(h);
  });

  useEffect(() => {
    if (!mover.current) return;
    mover.current = false;
    marco.current?.querySelector<HTMLElement>(`[data-celda="${fila}:${col}"]`)?.focus();
  });

  function ir(f: number, c: number): void {
    const nf = Math.max(0, Math.min(f, mostradas.length - 1));
    const nc = Math.max(0, Math.min(c, visibles.length - 1));
    setFoco({ fila: nf, col: nc });
    mover.current = true;
    const m = marco.current;
    if (m === null) return;
    // Into view: the header row is sticky, so a row is in view below it.
    const cabecera = m.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const arriba = nf * alto;
    if (arriba < m.scrollTop) m.scrollTop = arriba;
    else if (m.clientHeight > 0 && arriba + alto + cabecera > m.scrollTop + m.clientHeight) m.scrollTop = arriba + alto + cabecera - m.clientHeight;
    // Drawn now, whether or not the frame scrolls (its scroll event then moves the window as usual).
    if (!enVentana(nf)) setInicio(nf < desde ? nf : Math.max(0, nf - cuantas + 1));
  }

  function tecla(e: React.KeyboardEvent): void {
    if (mostradas.length === 0 || visibles.length === 0) return;
    // From the cell the key was pressed on: the focus may have come before its state was drawn.
    const [fila, col] = ((e.target as HTMLElement).closest('[data-celda]')?.getAttribute('data-celda') ?? `${foco.fila}:${foco.col}`).split(':').map(Number) as [number, number];
    const pagina = Math.max(1, cuantas - 1);
    const pasos: Record<string, () => void> = {
      ArrowDown: () => ir(fila + 1, col),
      ArrowUp: () => ir(fila - 1, col),
      ArrowRight: () => ir(fila, col + 1),
      ArrowLeft: () => ir(fila, col - 1),
      PageDown: () => ir(fila + pagina, col),
      PageUp: () => ir(fila - pagina, col),
      Home: () => (e.ctrlKey || e.metaKey ? ir(0, 0) : ir(fila, 0)),
      End: () => (e.ctrlKey || e.metaKey ? ir(mostradas.length - 1, visibles.length - 1) : ir(fila, visibles.length - 1)),
      Enter: () => onActivate?.(mostradas[fila]!, visibles[col]!),
    };
    if (!Object.hasOwn(pasos, e.key)) return;
    e.preventDefault();
    pasos[e.key]!();
  }

  function ordenar(key: string): void {
    cambiar({ ...guardado, sort: { key, dir: orden?.key === key && orden.dir === 'asc' ? 'desc' : 'asc' } });
  }

  function alternar(c: DataColumn, ver: boolean): void {
    const s = new Set(guardado.shown);
    const h = new Set(guardado.hidden);
    s.delete(c.key);
    h.delete(c.key);
    if (ver && !c.defaultVisible) s.add(c.key);
    if (!ver && c.defaultVisible) h.add(c.key);
    cambiar({ ...guardado, shown: [...s], hidden: [...h] });
  }

  const vista: DataTableView<Row> = { columns: visibles, rows: mostradas };
  const antes = desde * alto;
  const despues = (mostradas.length - hasta) * alto;

  return (
    <div className="tabla-datos">
      <div className="tabla-datos-barra">
        <input
          type="search"
          aria-label={T.filtrar}
          placeholder={T.pistaFiltrar}
          value={filtro}
          onChange={(e) => { setFiltro(e.target.value); setFoco({ fila: 0, col }); setInicio(0); if (marco.current) marco.current.scrollTop = 0; }}
        />
        <details className="tabla-columnas">
          <summary>{T.columnas}</summary>
          <fieldset>
            <legend>{T.columnasVisibles}</legend>
            {columns.map((c) => {
              const ver = visibles.includes(c);
              return (
                <label key={c.key}>
                  <input type="checkbox" checked={ver} disabled={ver && visibles.length === 1} onChange={(e) => alternar(c, e.target.checked)} />
                  {c.label}
                </label>
              );
            })}
          </fieldset>
        </details>
        <span className="tabla-cuenta" role="status">{T.filas(mostradas.length, rows.length)}</span>
        {toolbar?.(vista)}
      </div>
      {rows.length === 0 && empty !== undefined
        ? <div className="tabla-datos-marco">
          <table className="tabla-datos-tabla" aria-label={label}>
            <thead><tr>{visibles.map((c) => <th key={c.key} scope="col">{c.label}</th>)}</tr></thead>
          </table>
          <p className="catalogo-vacio">{empty}</p>
        </div>
        : <div ref={marco} className="tabla-datos-marco" onScroll={(e) => {
          const n = Math.floor(e.currentTarget.scrollTop / alto);
          if (n !== inicio) setInicio(n);
        }}>
          <table className="tabla-datos-tabla" aria-label={label} aria-rowcount={mostradas.length + 1} aria-colcount={visibles.length}>
            <thead>
              <tr aria-rowindex={1}>
                {visibles.map((c) => (
                  <th key={c.key} scope="col" className={c.align === 'end' ? 'fin' : undefined}
                    aria-sort={orden?.key === c.key ? (orden.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <button type="button" className="tabla-orden" onClick={() => ordenar(c.key)}>
                      {c.label}
                      <span aria-hidden="true" className="tabla-flecha">{orden?.key === c.key ? (orden.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody onKeyDown={tecla}>
              {antes > 0 && <tr className="tabla-relleno" aria-hidden="true" style={{ height: antes }}><td colSpan={visibles.length} /></tr>}
              {mostradas.slice(desde, hasta).map((row, i) => {
                const f = desde + i;
                return (
                  <tr key={rowKey(row)} data-fila={f} aria-rowindex={f + 2}>
                    {visibles.map((c, j) => {
                      const Celda = c.key === rowHeader ? 'th' : 'td';
                      const clases = [c.align === 'end' ? 'fin' : '', inapplicable?.(row, c) === true ? 'no-aplica' : ''].filter((x) => x !== '').join(' ');
                      return (
                        <Celda
                          key={c.key}
                          {...(Celda === 'th' ? { scope: 'row' } : {})}
                          data-celda={`${f}:${j}`}
                          className={clases === '' ? undefined : clases}
                          tabIndex={tabulable.fila === f && tabulable.col === j ? 0 : -1}
                          onFocus={(e) => { titular(e.currentTarget, texto(cellValue(row, c.key))); if (foco.fila !== f || foco.col !== j) setFoco({ fila: f, col: j }); }}
                          onMouseEnter={(e) => titular(e.currentTarget, texto(cellValue(row, c.key)))}
                          onDoubleClick={() => onActivate?.(row, c)}
                        >
                          {renderCell === undefined ? texto(cellValue(row, c.key)) : renderCell(row, c)}
                        </Celda>
                      );
                    })}
                  </tr>
                );
              })}
              {despues > 0 && <tr className="tabla-relleno" aria-hidden="true" style={{ height: despues }}><td colSpan={visibles.length} /></tr>}
            </tbody>
          </table>
          {mostradas.length === 0 && <p className="catalogo-vacio">{T.sinCoincidencias}</p>}
        </div>}
    </div>
  );
}
