/**
 * A data table (#824, ADONIS "tabular editor" / "textual view"): a native `<table>` with sort
 * buttons in its header, one text filter over the visible cells, a column chooser, and a roving
 * focus over the cells. Generic over its rows: the tables view gives it the catalog of a type or
 * the elements of the processes.
 *
 * #807: the table is a keyboard grid (`role="grid"`, the keys of `gridModel.ts`) with an edit mode
 * a cell enters with F2, a printable character or a double-click, and leaves by committing through
 * `onCommit` (which may refuse) or by Esc. A cell that cannot be edited is `aria-readonly` and, when
 * the table gives one, says why (`readOnlyReason`). Nothing is written here: `onCommit` is the hook.
 *
 * Cell values are data: they render as text, never as markup. Row and column keys are compared
 * as strings and kept in `Map`s, never looked up on a plain object (`constructor`, `__proto__`).
 *
 * Rendering is windowed (measured in #824: every row of a 14,000-row table at once is far over the
 * budget): rows have one fixed height, and only those in view plus a margin are in the DOM; the
 * rest are two spacer rows. `aria-rowcount`/`aria-rowindex` keep the real counts.
 *
 * #811: a range of cells is selected (Shift+arrows, Shift+click, a drag, Ctrl/⌘+click or Shift+click
 * on row headers, Ctrl/⌘+A) and copied as TSV (`tsv.ts`); a paste, a fill down (Ctrl/⌘+D), a clear
 * (Delete/Backspace) or Ctrl/⌘+Enter in edit mode is one call of `onLote`, which writes all of it or
 * nothing. The read-only cells are the table's: a paste or fill that would change one is refused with
 * its reason; Clear leaves them alone and says how many. Refused cells are marked and listed under
 * the grid (`RechazosTabla`). The copy and paste listeners act only while the focus is in the grid.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { storageKey } from './channel';
import { aLf, comoAntes, conSaltos, marcarBorrador } from './edicionEnCurso';
import { at, gridKey, gridShape, INITIAL_GRID, placeBlock, position, rectangle, selectedPositions, type GridSelection, type GridState } from './gridModel';
import { useLocale, useStrings } from './i18n';
import { RechazosTabla } from './RechazosTabla';
import { parseTsv, toTsv } from './tsv';

export type DataCell = string | number | boolean | null | undefined;

export interface DataColumn {
  readonly key: string;
  readonly label: string;
  /** What the cell holds (the engine's column kind, or the view's own); a CSS hook, nothing more. */
  readonly kind: string;
  readonly defaultVisible: boolean;
  readonly align?: 'start' | 'end';
  /** #807: edited in a textarea, where Alt/Option+Enter is a line break. */
  readonly multiline?: boolean;
}

/**
 * What `onCommit` answers: the value was written (#809: with the row's name after it, and a warning
 * shown under the cell), or why it was not (`rebase`: the next commit is against the row as it is
 * then, not as it was when edit mode began).
 */
export type CommitResult =
  | { readonly ok: true; readonly rowName?: string; readonly warning?: string; readonly unchanged?: boolean }
  | { readonly refused: string; readonly rebase?: boolean };

/** What a cell editor gets (`renderEditor`); the default is a text input, a textarea when multi-line. */
export interface EditorProps {
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly multiline: boolean;
  /** A commit is running: the editor is read-only meanwhile. */
  readonly busy: boolean;
  /** The last commit was refused; `describedBy` then names the reason. */
  readonly invalid: boolean;
  readonly describedBy: string | undefined;
  /** The editor's accessible name: the column and the row. */
  readonly label: string;
  /** Give it to the element that takes the focus: it is focused, the caret at the end, on entering edit mode. */
  readonly focusRef: (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null) => void;
}

/** #811: what a bulk change does: a paste, a fill down, a clear, or one text into every selected cell. */
export type ModoLote = 'paste' | 'fill' | 'clear' | 'all';

/** #811: one editable cell of a bulk change and the text it gets (`''` for a clear). */
export interface CeldaLote<Row> {
  readonly row: Row;
  readonly rowKey: string;
  readonly column: DataColumn;
  readonly text: string;
  /** A fill down: the top row of the column (its value is the text); `all`: the edited row. */
  readonly origen?: Row;
}

/** #811: one bulk change: what it does and its editable cells. */
export interface PeticionLote<Row> {
  readonly modo: ModoLote;
  readonly celdas: readonly CeldaLote<Row>[];
}

/** #811: a refused cell, by its keys, and why. */
export interface RechazoLote {
  readonly row: string;
  readonly column: string;
  readonly motivo: string;
}

/**
 * #811: what `onLote` answers. `rechazos`: nothing was written; `escritas` cells changed (0: nothing
 * written) and `ignoradas` name cells left out of a paste; `noAplicado`: nothing was written, and why.
 */
export type ResultadoLote =
  | { readonly rechazos: readonly RechazoLote[] }
  | { readonly escritas: number; readonly ignoradas: number }
  | { readonly noAplicado: string };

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
  /** #881: what a cell shows when it is not the text of its value: the filter matches it too. */
  filterText?: ((row: Row, key: string) => string | null) | undefined;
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
  /** #807: a cell that edit mode can enter. None by default. */
  editable?: ((row: Row, column: DataColumn) => boolean) | undefined;
  /** #1254: a cell that is not typed into but takes part in a paste, which `onLote` leaves out. */
  pegable?: ((row: Row, column: DataColumn) => boolean) | undefined;
  /** #807: why a cell that cannot be edited cannot be; `null` when there is nothing to say. */
  readOnlyReason?: ((row: Row, column: DataColumn) => string | null) | undefined;
  /**
   * #807: writes the text of an edited cell; a refusal keeps edit mode and shows the reason. #809:
   * `row` is the row as it was when edit mode began (its revision is the commit's base).
   */
  onCommit?: ((rowKey: string, columnKey: string, text: string, row: Row) => Promise<CommitResult>) | undefined;
  /** #807: the editor of a cell (the pickers of later issues); a text input or textarea by default, and when it answers `null`/`undefined`. */
  renderEditor?: ((row: Row, column: DataColumn, props: EditorProps) => ReactNode) | undefined;
  /** #809: ⌘Z / Ctrl+Z (`redo` false) and ⇧⌘Z / Ctrl+Shift+Z (#810: or Ctrl+Y) in navigate mode; answers what to announce. */
  onUndo?: ((redo: boolean) => Promise<string | null>) | undefined;
  /** #809: an edit with typed text was dropped because the table went away (a tab switch); what to tell. */
  onDiscard?: ((message: string) => void) | undefined;
  /** #809: what to tell if the dialog closed now: an open edit with typed text, or `null`; told on every change. */
  onPending?: ((message: string | null) => void) | undefined;
  /** #1043: a bulk key or a new edit met an open edit with typed text: the caller says so in view. */
  onHeld?: (() => void) | undefined;
  /**
   * #811: checks and writes the editable cells of one bulk change, atomically. With `soloComprobar`
   * (the table refused a read-only cell already) nothing is written: only the refusals are wanted.
   */
  onLote?: ((peticion: PeticionLote<Row>, soloComprobar: boolean) => Promise<ResultadoLote>) | undefined;
}

/** The cell being edited, by its keys: it follows its row, and a commit writes to that row only. */
interface Edicion<Row> {
  readonly row: string;
  readonly column: string;
  /** #809: the row when edit mode began (or after a refusal asking to rebase), its text then, and its name. */
  readonly fila: Row;
  readonly original: string;
  readonly nombre: string;
  readonly texto: string;
  readonly ocupada: boolean;
  readonly rechazo: string | null;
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
/**
 * A cell cut off by its ellipsis gets its text as a tooltip (set as text), one that fits none; a
 * read-only cell's reason (#807) is its tooltip, after the text when the text is cut.
 */
function titular(celda: HTMLElement, valor: string, razon: string | null): void {
  const cortada = celda.scrollWidth > celda.clientWidth ? (valor.length > TITULO_MAX ? `${valor.slice(0, TITULO_MAX - 1)}…` : valor) : null;
  const titulo = [cortada, razon].filter((t) => t !== null).join('\n\n');
  if (titulo !== '') celda.title = titulo;
  else celda.removeAttribute('title');
}

/** The default editor: a text input, or a textarea for a multi-line cell. */
function editorDeTexto(props: EditorProps): ReactNode {
  const comunes = {
    className: 'tabla-editor',
    value: props.value,
    readOnly: props.busy,
    'aria-invalid': props.invalid ? true : undefined,
    'aria-describedby': props.describedBy,
    'aria-label': props.label,
    ref: props.focusRef,
  };
  return props.multiline
    ? <textarea {...comunes} onChange={(e) => props.onChange(e.target.value)} />
    : <input type="text" {...comunes} onChange={(e) => props.onChange(e.target.value)} />;
}

/** #811: refused cells listed under the grid before «and N more». */
const EN_LISTA = 20;

/** The fixed row height before one is measured (jsdom has no layout), and the rows drawn beyond the view. */
const ALTO = 28;
const MARGEN = 20;
/** Rows drawn when the frame has no height to measure (jsdom). */
const SIN_ALTO = 60;

export function DataTable<Row>({
  id, label, columns, rows, rowKey, cellValue, renderCell, onActivate, inapplicable, rowHeader, toolbar, empty,
  editable, pegable, readOnlyReason, onCommit, renderEditor, onUndo, onDiscard, onPending, onHeld, onLote, filterText,
}: Props<Row>): React.JSX.Element {
  const S = useStrings();
  const T = S.tablas;
  const R = S.tabla;
  const locale = useLocale();
  const base = useId();
  const [guardado, setGuardado] = useState<Guardado>(() => leer(id));
  const [filtro, setFiltro] = useState('');
  /** The active cell, by its row and column keys (#807: it follows its row). */
  const [grid, setGrid] = useState<GridState>(INITIAL_GRID);
  const [edicion, setEdicion] = useState<Edicion<Row> | null>(null);
  /** #811: the selected cells; `null` when only the active cell is. */
  const [seleccion, setSeleccionEstado] = useState<GridSelection | null>(null);
  /**
   * The selection as last set, read by a cell's focus handler (QA of #871): a handler that sets the
   * selection and then focuses a cell runs that cell's `onFocus` at once, before the render, where the
   * closure still holds the old selection and would end the new one.
   */
  const seleccionViva = useRef<GridSelection | null>(seleccion);
  seleccionViva.current = seleccion;
  const setSeleccion = (s: GridSelection | null): void => { seleccionViva.current = s; setSeleccionEstado(s); };
  /** #811: the last bulk change refused: what to say and the refused cells, listed under the grid. */
  const [rechazos, setRechazos] = useState<{ readonly mensaje: string; readonly celdas: readonly RechazoLote[] } | null>(null);
  /** #811: a bulk change is being written. */
  const ocupado = useRef(false);
  /** #811: what the last bulk change did, shown under the grid as the live region says it (ignored names, read-only cells left). */
  const [resultado, setResultado] = useState<string | null>(null);
  /** #811: where a drag started. */
  const arrastre = useRef<{ readonly row: number; readonly column: number } | null>(null);
  /** What the polite live region says: a reason, a refusal, or that a cell was saved. */
  const [anuncio, setAnuncioTexto] = useState('');
  /** The same message twice is told twice (QA of #807): a no-break space told apart from the last one. */
  const setAnuncio = (t: string): void => setAnuncioTexto((antes) => (antes === t ? `${t}\u00a0` : t));
  /** #809: a warning a commit left under its cell, until the next edit. */
  const [aviso, setAviso] = useState<{ readonly row: string; readonly column: string; readonly texto: string } | null>(null);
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
    () => rows.map((row) => visibles.map((c) => {
      const mostrado = filterText?.(row, c.key) ?? null;
      return plegar(mostrado === null ? texto(cellValue(row, c.key)) : `${texto(cellValue(row, c.key))}\u0001${mostrado}`);
    }).join('\u0001')),
    [rows, visibles, cellValue],
  );
  const consulta = plegar(filtro.trim());
  // The row being edited stays shown while the filter changes (QA of #807): its typed text is never dropped by a filter.
  const fijada = edicion?.row;
  /** #811: the rows a bulk change wrote stay shown, as an edited row does, until the filter changes. */
  const [retenidas, setRetenidas] = useState<ReadonlySet<string>>(() => new Set());
  const filtradas = useMemo(
    () => (consulta === '' ? rows : rows.filter((row, i) => plegadas[i]!.includes(consulta) || (fijada !== undefined && rowKey(row) === fijada) || retenidas.has(rowKey(row)))),
    [rows, plegadas, consulta, fijada, retenidas, rowKey],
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

  // The window: the rows in view, plus a margin on both sides.
  const cuantas = altoMarco > 0 ? Math.ceil(altoMarco / alto) : SIN_ALTO;
  const pagina = Math.max(1, cuantas - 1);
  const forma = useMemo(() => gridShape(mostradas.map(rowKey), visibles.map((c) => c.key), pagina), [mostradas, visibles, rowKey, pagina]);
  /** The shape as last drawn, for a commit that answers after other renders. */
  const formaActual = useRef(forma);
  formaActual.current = forma;
  /** The rows as last drawn, for a refusal that rebases the edit on its row as it is then. */
  const filasActuales = useRef(rows);
  filasActuales.current = rows;
  // The active cell where its row and column are now, kept inside what is shown.
  const { row: fila, column: col } = position(grid, forma);
  const desde = Math.max(0, Math.min(inicio, mostradas.length - 1) - MARGEN);
  const hasta = Math.min(mostradas.length, Math.max(inicio, 0) + cuantas + MARGEN);
  const enVentana = (f: number): boolean => f >= desde && f < hasta;
  // The cell Tab enters the body on: the active one, whose row is always drawn (#811).
  const tabulable = { fila, col };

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
  /**
   * #811: after a bulk write or an undo from the grid, the rows may re-sort or re-filter later (the
   * canvas is read back asynchronously); a focused row that moves out of the drawn window is unmounted
   * and the focus falls to the page, where the next ⌘Z does nothing. While armed, focus that fell to
   * the page goes back to the active cell, which follows its row, scrolled into view and drawn first.
   * Disarmed by the next key or pointer press anywhere, or by focus moving elsewhere.
   */
  const seguir = useRef(false);
  useLayoutEffect(() => {
    if (!seguir.current) return;
    const a = document.activeElement;
    if (a !== null && a !== document.body) {
      if (marco.current?.contains(a) !== true) seguir.current = false;
      return;
    }
    const el = marco.current?.querySelector<HTMLElement>(`[data-celda="${fila}:${col}"]`);
    if (el != null) el.focus();
    else mostrar(fila);
  });
  /** #811: arms `seguir` when the focus is in this grid's body. */
  const armarSeguir = (): void => {
    const a = document.activeElement;
    if (a !== null && marco.current?.querySelector('tbody')?.contains(a) === true) seguir.current = true;
  };

  /** The edit (row and column keys) whose editor was focused; `null` out of edit mode. */
  const enfocada = useRef<string | null>(null);
  useEffect(() => { if (edicion === null) enfocada.current = null; }, [edicion]);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  /** The text an edit would lose, told rather than dropped silently (QA of #807); `null` when nothing was typed. */
  const perdida = (e: Edicion<Row>): string | null => (e.texto === aLf(e.original) ? null
    : R.descartada(columns.find((c) => c.key === e.column)?.label ?? e.column, e.nombre));
  // An edit whose row is gone after a read, or whose column was hidden, ends: nothing else gets its text.
  useEffect(() => {
    if (edicion !== null && !edicion.ocupada && (!forma.rowIndex.has(edicion.row) || !forma.columnIndex.has(edicion.column))) {
      const texto = perdida(edicion);
      if (texto !== null) (onDiscard ?? setAnuncio)(texto);
      setEdicion(null);
    } else if (edicion !== null && !edicion.ocupada && edicion.rechazo === null && edicion.texto === aLf(edicion.original)) {
      // #1043: nothing typed yet and the cell changed (a reload): the editor starts again from what the cell holds.
      const row = mostradas[forma.rowIndex.get(edicion.row)!]!;
      const ahora = texto(cellValue(row, edicion.column));
      if (ahora === edicion.original || !esEditable(row, visibles[forma.columnIndex.get(edicion.column)!]!)) return;
      if (marco.current?.querySelector('.editando')?.contains(document.activeElement)) enfocada.current = null;
      setEdicion({ ...edicion, fila: row, original: ahora, texto: aLf(ahora) });
    }
  }, [edicion, forma]); // eslint-disable-line react-hooks/exhaustive-deps
  // An open edit with typed text holds the dialog's close (QA of #869): the caller asks for Enter or Esc first.
  const pendiente = edicion === null || edicion.texto === aLf(edicion.original) ? null
    : R.pendiente(columns.find((c) => c.key === edicion.column)?.label ?? edicion.column, edicion.nombre);
  useEffect(() => { onPending?.(pendiente); }, [pendiente]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPending?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  // #1043: typed text not committed makes the project unsaved, so leaving asks (edicionEnCurso.ts).
  const [borrador] = useState(() => ({}));
  const hayBorrador = pendiente !== null;
  useEffect(() => marcarBorrador(borrador, hayBorrador), [borrador, hayBorrador]);
  useEffect(() => () => marcarBorrador(borrador, false), [borrador]);
  // The table goes away (another tab) with typed text: the caller tells it.
  const alDescartar = useRef<{ e: Edicion<Row> | null; avisar: typeof onDiscard; perdida: typeof perdida }>({ e: null, avisar: undefined, perdida });
  alDescartar.current = { e: edicion, avisar: onDiscard, perdida };
  useEffect(() => () => {
    const { e, avisar, perdida: texto } = alDescartar.current;
    const t = e === null || e.ocupada ? null : texto(e);
    if (t !== null) avisar?.(t);
  }, []);

  const esEditable = (row: Row, c: DataColumn): boolean => editable?.(row, c) === true;
  /** Why a cell cannot be edited: the table's reason, else «does not apply» for a greyed cell. */
  const razonDe = (row: Row, c: DataColumn): string | null => {
    if (esEditable(row, c)) return null;
    return readOnlyReason?.(row, c) ?? (inapplicable?.(row, c) === true ? R.noAplica : null);
  };
  const nombreDeFila = (row: Row): string => {
    const nombre = rowHeader === undefined ? '' : texto(cellValue(row, rowHeader));
    return nombre === '' ? rowKey(row) : nombre;
  };

  /** Edit mode on the cell at `f`, `c`, starting with `inicial` (the cell's value when `null`). */
  function editar(f: number, c: number, inicial: string | null): void {
    const row = mostradas[f]!;
    const column = visibles[c]!;
    const original = texto(cellValue(row, column.key));
    setGrid(at(forma, f, c));
    setAviso(null);
    setEdicion({ row: rowKey(row), column: column.key, fila: row, original, nombre: nombreDeFila(row), texto: aLf(inicial ?? original), ocupada: false, rechazo: null });
  }

  /** Commits the edit; on success the active cell becomes `luego`. */
  async function confirmar(luego: GridState): Promise<void> {
    const e = edicion;
    if (e === null || e.ocupada) return;
    const f = forma.rowIndex.get(e.row);
    const c = forma.columnIndex.get(e.column);
    if (f === undefined || c === undefined) { setEdicion(null); return; }
    const row = mostradas[f]!;
    const column = visibles[c]!;
    const terminar = (): void => { setEdicion(null); ir(luego); };
    // Nothing typed: no write, as a spreadsheet leaves an unchanged cell alone.
    // The region drops what it said before (a refusal left by Esc, QA of #870): a no-op tells nothing.
    const escrito = comoAntes(e.texto, e.original);
    // #1043: also when the cell changed under the open editor (a reload): the old text is not written over it.
    if (onCommit === undefined || (e.rechazo === null && escrito === e.original) || escrito === texto(cellValue(row, column.key))) { setAnuncioTexto(''); terminar(); return; }
    setEdicion({ ...e, ocupada: true, rechazo: null });
    setAviso(null);
    setResultado(null);
    let resultado: CommitResult;
    try {
      resultado = await onCommit(e.row, e.column, escrito, e.fila);
    } catch (error) {
      resultado = { refused: error instanceof Error ? error.message : String(error) };
    }
    if (!vivo.current) return;
    if ('refused' in resultado) {
      // `rebase`: the row as it is now (the rows last drawn), so the next Enter applies to it.
      const ahora = resultado.rebase === true ? filasActuales.current.find((r) => rowKey(r) === e.row) : undefined;
      setEdicion({ ...e, ...(ahora === undefined ? {} : { fila: ahora }), ocupada: false, rechazo: resultado.refused });
      setAnuncio(resultado.refused);
      return;
    }
    // Named as the row is after the commit (QA of #807: a rename announced the old name); nothing to tell when nothing was written.
    const guardado = R.guardado(column.label, resultado.rowName ?? nombreDeFila(row));
    if (resultado.unchanged === true && resultado.warning === undefined) setAnuncioTexto('');
    else setAnuncio(resultado.warning === undefined ? guardado : `${guardado}. ${resultado.warning}`);
    if (resultado.warning !== undefined) setAviso({ row: e.row, column: e.column, texto: resultado.warning });
    terminar();
  }

  /** Makes `s` the active cell, draws it and scrolls it into view; it gets the focus once drawn. */
  function ir(s: GridState): void {
    const f = formaActual.current;
    const { row: nf } = position(s, f);
    setGrid(s);
    mover.current = true;
    mostrar(nf);
  }
  /** Scrolls the shown row `nf` into view and draws it. */
  function mostrar(nf: number): void {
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
    if (e.nativeEvent.isComposing) return;
    // #809: ⌘Z / ⇧⌘Z in navigate mode are the table's (the desktop's Edit menu must not also run them); in edit mode, the field's.
    // #810: Ctrl+Y is redo too (other systems than macOS).
    const deshacer = e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey);
    const rehacerY = e.key.toLowerCase() === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (onUndo !== undefined && (deshacer || rehacerY) && !e.altKey && (edicion === null || !(e.target as HTMLElement).closest('.editando'))) {
      e.preventDefault();
      e.stopPropagation();
      void onUndo(rehacerY || e.shiftKey).then((t) => { if (t !== null && vivo.current) setAnuncio(t); });
      setResultado(null);
      armarSeguir();
      return;
    }
    // From the cell the key was pressed on: the focus may have come before its state was drawn.
    const [f, c] = ((e.target as HTMLElement).closest('[data-celda]')?.getAttribute('data-celda') ?? `${fila}:${col}`).split(':').map(Number) as [number, number];
    const enEdicion = edicion !== null && edicion.row === forma.rows[f] && edicion.column === forma.columns[c];
    // #811: Esc dismisses the list of refused cells before it closes the dialog.
    if (!enEdicion && e.key === 'Escape' && rechazos !== null) {
      e.preventDefault();
      e.stopPropagation();
      setRechazos(null);
      return;
    }
    if (enEdicion && edicion.ocupada) {
      // A commit is running: its keys wait for the answer.
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    const { state, intent } = gridKey(at(forma, f, c, enEdicion ? 'edit' : 'navigate'), forma,
      { key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
      {
        editable: (r, k) => esEditable(mostradas[forma.rowIndex.get(r)!]!, visibles[forma.columnIndex.get(k)!]!),
        multiline: (k) => visibles[forma.columnIndex.get(k)!]?.multiline === true || (edicion !== null && conSaltos(edicion.original)),
      });
    const row = mostradas[f]!;
    const column = visibles[c]!;
    switch (intent.kind) {
      case 'none':
        return;
      case 'move':
        e.preventDefault();
        setSeleccion(null);
        ir(state);
        return;
      case 'extend': {
        // The active cell stays; the key moves the selection's far corner, which is scrolled into view.
        e.preventDefault();
        const fin = finActual();
        const movido = position(gridKey(at(forma, fin.row, fin.column), forma, { key: e.key, shift: true, ctrl: e.ctrlKey, meta: e.metaKey }, { editable: () => false, multiline: () => false }).state, forma);
        setSeleccion(rectangle(forma, { row: f, column: c }, movido));
        mostrar(movido.row);
        return;
      }
      case 'select-all':
        e.preventDefault();
        e.stopPropagation();
        setSeleccion({ end: { row: forma.rows.at(-1)!, column: forma.columns.at(-1)! }, rows: new Set(forma.rows), columns: new Set(forma.columns) });
        return;
      case 'fill-down':
        e.preventDefault();
        e.stopPropagation();
        rellenar();
        return;
      case 'clear':
        e.preventDefault();
        vaciar();
        return;
      case 'commit-all':
        e.preventDefault();
        void confirmarTodas();
        return;
      case 'activate':
        e.preventDefault();
        onActivate?.(row, column);
        return;
      case 'edit':
        e.preventDefault();
        if (!editando()) editar(f, c, intent.text);
        return;
      case 'reason': {
        const razon = razonDe(row, column);
        if (razon === null) return;
        e.preventDefault();
        setAnuncio(razon);
        return;
      }
      case 'commit':
        e.preventDefault();
        void confirmar(intent.then);
        return;
      case 'cancel':
        // Esc cancels the edit only: the dialog stays open until the next Esc.
        e.preventDefault();
        e.stopPropagation();
        setEdicion(null);
        ir(state);
        return;
      case 'newline': {
        e.preventDefault();
        const campo = e.target as HTMLTextAreaElement;
        const inicio = campo.selectionStart ?? edicion!.texto.length;
        const fin = campo.selectionEnd ?? inicio;
        const nuevo = `${edicion!.texto.slice(0, inicio)}\n${edicion!.texto.slice(fin)}`;
        setEdicion({ ...edicion!, texto: nuevo, rechazo: null });
        requestAnimationFrame(() => { campo.selectionStart = campo.selectionEnd = inicio + 1; });
        return;
      }
    }
  }

  /** #811: is the cell selected (the active cell when there is no selection). */
  const seleccionada = (f: number, j: number): boolean => (seleccion !== null
    ? seleccion.rows.has(forma.rows[f]!) && seleccion.columns.has(forma.columns[j]!)
    : fila === f && col === j);
  const invalidas = useMemo(() => new Set((rechazos?.celdas ?? []).map((r) => `${r.row}\u0000${r.column}`)), [rechazos]);
  /** #811: where the selection's moving corner is now, or the active cell when there is none. */
  const finActual = (): { row: number; column: number } => {
    const r = seleccion === null ? undefined : forma.rowIndex.get(seleccion.end.row);
    const c = seleccion === null ? undefined : forma.columnIndex.get(seleccion.end.column);
    return r !== undefined && c !== undefined ? { row: r, column: c } : { row: fila, column: col };
  };

  /**
   * #811: one bulk change over the shown cells `objetivos` (positions in what is shown and their
   * texts). Editable cells go to `onLote`; a read-only cell is left alone when its text is the same
   * and refused with its reason when it differs, or (`intactas`, a clear) skipped and counted.
   * Answers whether it was applied.
   */
  async function lote(modo: ModoLote, objetivos: readonly { readonly f: number; readonly c: number; readonly text: string; readonly origen?: Row }[]): Promise<boolean> {
    if (onLote === undefined) return false;
    if (ocupado.current) { setAnuncio(R.lote.ocupado); return false; }
    const propios: RechazoLote[] = [];
    const celdas: CeldaLote<Row>[] = [];
    let intactas = 0;
    for (const o of objetivos) {
      const row = mostradas[o.f]!;
      const column = visibles[o.c]!;
      const clave = rowKey(row);
      // An editable cell whose text is already the cell's is unchanged: not written, not refused, not
      // counted (QA of #811: copy → paste back must be a no-op). Fill down and ⌘Enter carry the source
      // row (`origen`), whose ids may differ under the same names: those are compared by `onLote`.
      const recibe = esEditable(row, column) || (modo === 'paste' && pegable?.(row, column) === true);
      if (recibe && o.origen === undefined && o.text === texto(cellValue(row, column.key))) continue;
      if (recibe) {
        celdas.push({ row, rowKey: clave, column, text: o.text, ...(o.origen === undefined ? {} : { origen: o.origen }) });
      } else if (modo === 'clear') {
        intactas += 1;
      } else if (o.text !== texto(cellValue(row, column.key))) {
        propios.push({ row: clave, column: column.key, motivo: razonDe(row, column) ?? R.lote.soloLectura });
      }
    }
    let resultado: ResultadoLote = { escritas: 0, ignoradas: 0 };
    setResultado(null);
    if (celdas.length > 0) {
      ocupado.current = true;
      armarSeguir();
      if (consulta !== '') setRetenidas(new Set([...retenidas, ...celdas.map((x) => x.rowKey)]));
      try {
        resultado = await onLote({ modo, celdas }, propios.length > 0);
      } catch (error) {
        resultado = { noAplicado: R.motivo.otro(error instanceof Error ? error.message : String(error)) };
      } finally {
        ocupado.current = false;
      }
    }
    if (!vivo.current) return false;
    if ('noAplicado' in resultado) {
      setRechazos({ mensaje: resultado.noAplicado, celdas: [] });
      setAnuncio(resultado.noAplicado);
      return false;
    }
    const todos = 'rechazos' in resultado ? [...propios, ...resultado.rechazos] : propios;
    if (todos.length > 0) {
      // In the order shown: row, then column.
      const orden = (r: RechazoLote): number => (forma.rowIndex.get(r.row) ?? 0) * (visibles.length + 1) + (forma.columnIndex.get(r.column) ?? 0);
      const celdasRechazadas = todos.map((r, i) => ({ r, i })).sort((a, b) => orden(a.r) - orden(b.r) || a.i - b.i).map((x) => x.r);
      const mensaje = R.lote.rechazadas(celdasRechazadas.length);
      setRechazos({ mensaje, celdas: celdasRechazadas });
      setAnuncio(`${mensaje} ${textoRechazo(celdasRechazadas[0]!)}`);
      return false;
    }
    setRechazos(null);
    const partes: string[] = [];
    if ('escritas' in resultado && resultado.escritas > 0) partes.push(R.lote.guardadas(resultado.escritas));
    if ('ignoradas' in resultado && resultado.ignoradas > 0) partes.push(R.lote.companeras(resultado.ignoradas));
    if (intactas > 0) partes.push(R.lote.intactas(intactas));
    if (partes.length > 0) { setAnuncio(partes.join(' ')); setResultado(partes.join(' ')); }
    else setAnuncioTexto('');
    return true;
  }
  /** #811: a refused cell as the list says it: «row · column: reason». */
  function textoRechazo(r: RechazoLote): string {
    const row = filasActuales.current.find((x) => rowKey(x) === r.row);
    return R.lote.rechazo(row === undefined ? r.row : nombreDeFila(row), columns.find((c) => c.key === r.column)?.label ?? r.column, r.motivo);
  }
  /** #811: a bulk key or paste while an edit is open elsewhere waits for it: say so. */
  function editando(): boolean {
    if (edicion === null) return false;
    if (pendiente === null && !edicion.ocupada) { setEdicion(null); return false; } // Nothing typed to lose.
    setAnuncio(R.pendiente(columns.find((c) => c.key === edicion.column)?.label ?? edicion.column, edicion.nombre));
    onHeld?.();
    return true;
  }
  /** #811: a paste on the selection: one value fills it; a block lands at its top-left cell. */
  function pegar(datos: string): void {
    if (editando()) return;
    const bloque = parseTsv(datos);
    if (bloque.length === 0) { setAnuncio(R.lote.vacio); return; }
    const sel = selectedPositions(seleccion, grid, forma);
    if (sel.rows.length === 0 || sel.columns.length === 0) return;
    const alto = bloque.length;
    const ancho = Math.max(...bloque.map((r) => r.length));
    const objetivos: { f: number; c: number; text: string }[] = [];
    if (alto === 1 && ancho === 1) {
      for (const f of sel.rows) for (const c of sel.columns) objetivos.push({ f, c, text: bloque[0]![0]! });
    } else {
      const origen = { row: sel.rows[0]!, column: sel.columns[0]! };
      const lugar = placeBlock(forma, origen, alto, ancho);
      if ('room' in lugar) {
        const mensaje = R.lote.noCabe(alto, ancho, lugar.room.rows, lugar.room.columns);
        setRechazos({ mensaje, celdas: [] });
        setAnuncio(mensaje);
        return;
      }
      bloque.forEach((linea, i) => linea.forEach((text, j) => objetivos.push({ f: origen.row + i, c: origen.column + j, text })));
    }
    void lote('paste', objetivos);
  }
  /** #811: Ctrl/⌘+D: in each selected column, the top selected cell's value into the others. */
  function rellenar(): void {
    if (editando()) return;
    const sel = selectedPositions(seleccion, grid, forma);
    if (sel.rows.length < 2) return;
    const objetivos: { f: number; c: number; text: string; origen: Row }[] = [];
    for (const c of sel.columns) {
      const origen = mostradas[sel.rows[0]!]!;
      const text = texto(cellValue(origen, visibles[c]!.key));
      for (const f of sel.rows.slice(1)) objetivos.push({ f, c, text, origen });
    }
    void lote('fill', objetivos);
  }
  /** #811: Delete/Backspace: every editable selected cell emptied. */
  function vaciar(): void {
    if (editando()) return;
    const sel = selectedPositions(seleccion, grid, forma);
    const objetivos: { f: number; c: number; text: string }[] = [];
    for (const f of sel.rows) for (const c of sel.columns) objetivos.push({ f, c, text: '' });
    void lote('clear', objetivos);
  }
  /** #811: Ctrl/⌘+Enter: the edit's text into every selected cell of its column; the edit stays open on a refusal. */
  async function confirmarTodas(): Promise<void> {
    const e = edicion;
    if (e === null || e.ocupada) return;
    const f = forma.rowIndex.get(e.row);
    const c = forma.columnIndex.get(e.column);
    if (f === undefined || c === undefined) return;
    const filas = seleccion !== null && seleccion.columns.has(e.column) ? selectedPositions(seleccion, grid, forma).rows : [];
    if (!filas.includes(f)) filas.push(f);
    setEdicion({ ...e, ocupada: true, rechazo: null });
    setAviso(null);
    setResultado(null);
    const hecho = await lote('all', filas.map((x) => ({ f: x, c, text: comoAntes(e.texto, e.original), origen: e.fila })));
    if (!vivo.current) return;
    if (hecho) { setEdicion(null); ir(at(formaActual.current, formaActual.current.rowIndex.get(e.row) ?? f, c)); return; }
    setEdicion((x) => (x === null ? x : { ...x, ocupada: false, rechazo: R.lote.verLista }));
  }
  /** #811: the latest copy and paste handlers, for the document listeners. */
  const portapapeles = useRef({ copiar: (_e: ClipboardEvent): void => {}, pegar: (_e: ClipboardEvent): void => {} });
  portapapeles.current = {
    copiar: (ev) => {
      if (ev.clipboardData === null) return;
      const sel = selectedPositions(seleccion, grid, forma);
      if (sel.rows.length === 0 || sel.columns.length === 0) return;
      ev.preventDefault();
      ev.clipboardData.setData('text/plain', toTsv(sel.rows.map((f) => sel.columns.map((c) => cellValue(mostradas[f]!, visibles[c]!.key)))));
    },
    pegar: (ev) => {
      const datos = ev.clipboardData?.getData('text/plain') ?? '';
      const activo = document.activeElement;
      const enEditor = activo?.closest('.editando');
      if (enEditor === null || enEditor === undefined) {
        ev.preventDefault();
        if (onLote !== undefined) pegar(datos);
        return;
      }
      // Inside an open editor the paste is that cell's text. A picker's field only filters: the browser's.
      if (edicion === null || !(activo instanceof HTMLInputElement || activo instanceof HTMLTextAreaElement) || !activo.classList.contains('tabla-editor') || activo.getAttribute('role') === 'combobox' || activo.type === 'checkbox') return;
      const multilinea = activo instanceof HTMLTextAreaElement;
      const bloque = parseTsv(datos);
      const una = bloque.length === 1 && bloque[0]!.length === 1 ? bloque[0]![0]! : null;
      // Several cells into a multi-line cell: the text as it is, as the browser pastes it.
      if (una === null && multilinea) return;
      ev.preventDefault();
      if (una === null || (!multilinea && /[\r\n]/.test(una))) { setAnuncio(R.lote.unaLinea); return; }
      const inicio = activo.selectionStart ?? edicion.texto.length;
      const fin = activo.selectionEnd ?? inicio;
      setEdicion({ ...edicion, texto: `${edicion.texto.slice(0, inicio)}${una}${edicion.texto.slice(fin)}`, rechazo: null });
      requestAnimationFrame(() => { activo.selectionStart = activo.selectionEnd = inicio + una.length; });
    },
  };
  useEffect(() => {
    /** Only while the focus is in this grid's body (a cell or its editor). */
    const enGrid = (): boolean => {
      const a = document.activeElement;
      return a !== null && marco.current?.querySelector('tbody')?.contains(a) === true;
    };
    const copiar = (e: ClipboardEvent): void => { if (enGrid() && document.activeElement?.closest('.editando') == null) portapapeles.current.copiar(e); };
    const pegarEn = (e: ClipboardEvent): void => { if (enGrid()) portapapeles.current.pegar(e); };
    const soltar = (): void => { arrastre.current = null; };
    const soltarSeguir = (): void => { seguir.current = false; };
    document.addEventListener('mousedown', soltarSeguir, true);
    document.addEventListener('keydown', soltarSeguir, true);
    document.addEventListener('copy', copiar);
    document.addEventListener('paste', pegarEn);
    document.addEventListener('mouseup', soltar);
    return () => {
      document.removeEventListener('copy', copiar);
      document.removeEventListener('paste', pegarEn);
      document.removeEventListener('mouseup', soltar);
      document.removeEventListener('mousedown', soltarSeguir, true);
      document.removeEventListener('keydown', soltarSeguir, true);
    };
  }, []);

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
  /** One hidden description per distinct reason among the drawn cells, referenced by `aria-describedby`. */
  const razones = new Map<string, string>();
  const idDeRazon = (razon: string): string => {
    let i = razones.get(razon);
    if (i === undefined) { i = `${base}-razon-${razones.size}`; razones.set(razon, i); }
    return i;
  };
  /**
   * Focuses the editor once, on entering edit mode, with the caret at the end of its text. Once per
   * edit (#809): the ref is called again on every render, and the focus may have left on purpose
   * (the filter, while the edited row stays shown).
   */
  const enfocarEditor = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null): void => {
    const clave = edicion === null ? null : `${edicion.row}\u0000${edicion.column}`;
    if (el === null || clave === null || enfocada.current === clave) return;
    enfocada.current = clave;
    el.focus();
    // A checkbox or a select has no caret.
    if (!(el instanceof HTMLSelectElement) && el.type !== 'checkbox') el.setSelectionRange(el.value.length, el.value.length);
  };
  // The window's rows, and the active cell's row wherever it is (QA of #811): it keeps the focus while a
  // selection is extended or a write moves it out of view. Each gap before a row is one spacer row.
  const dibujadas = Array.from({ length: Math.max(0, hasta - desde) }, (_, i) => desde + i);
  if (fila < mostradas.length && !enVentana(fila)) {
    if (fila < desde) dibujadas.unshift(fila);
    else dibujadas.push(fila);
  }
  const despues = (mostradas.length - (dibujadas.length === 0 ? 0 : dibujadas.at(-1)! + 1)) * alto;

  return (
    <div className="tabla-datos">
      <div className="tabla-datos-barra">
        <input
          type="search"
          aria-label={T.filtrar}
          placeholder={T.pistaFiltrar}
          value={filtro}
          onChange={(e) => { setFiltro(e.target.value); setRetenidas(new Set()); setInicio(0); if (marco.current) marco.current.scrollTop = 0; }}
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
          <table className="tabla-datos-tabla" role="grid" aria-label={label} aria-multiselectable="true" aria-rowcount={mostradas.length + 1} aria-colcount={visibles.length}>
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
              {dibujadas.map((f, i) => {
                const row = mostradas[f]!;
                const hueco = (f - (i === 0 ? 0 : dibujadas[i - 1]! + 1)) * alto;
                return (
                  <Fragment key={rowKey(row)}>
                  {hueco > 0 && <tr className="tabla-relleno" aria-hidden="true" style={{ height: hueco }}><td colSpan={visibles.length} /></tr>}
                  <tr data-fila={f} aria-rowindex={f + 2}>
                    {visibles.map((c, j) => {
                      const Celda = c.key === rowHeader ? 'th' : 'td';
                      const valor = texto(cellValue(row, c.key));
                      const puede = esEditable(row, c);
                      const razon = razonDe(row, c);
                      const propia = readOnlyReason !== undefined && !puede && readOnlyReason(row, c) !== null;
                      const enEdicion = edicion !== null && edicion.row === forma.rows[f] && edicion.column === c.key;
                      const idRechazo = enEdicion && edicion.rechazo !== null ? `${base}-rechazo` : undefined;
                      const marcada = invalidas.has(`${forma.rows[f]!}\u0000${c.key}`);
                      const elegida = seleccionada(f, j);
                      const avisoAqui = !enEdicion && aviso !== null && aviso.row === forma.rows[f] && aviso.column === c.key ? aviso.texto : null;
                      const describe = [razon === null ? undefined : idDeRazon(razon), idRechazo].filter((x) => x !== undefined).join(' ');
                      const clases = [
                        c.align === 'end' ? 'fin' : '',
                        inapplicable?.(row, c) === true ? 'no-aplica' : '',
                        propia ? 'solo-lectura' : '',
                        enEdicion ? 'editando' : '',
                        avisoAqui !== null ? 'con-aviso' : '',
                        elegida && seleccion !== null ? 'seleccionada' : '',
                      ].filter((x) => x !== '').join(' ');
                      return (
                        <Celda
                          key={c.key}
                          {...(Celda === 'th' ? { scope: 'row', role: 'rowheader' } : { role: 'gridcell' })}
                          data-celda={`${f}:${j}`}
                          className={clases === '' ? undefined : clases}
                          tabIndex={tabulable.fila === f && tabulable.col === j ? 0 : -1}
                          aria-selected={elegida ? true : undefined}
                          aria-readonly={puede ? undefined : true}
                          aria-invalid={idRechazo !== undefined || marcada ? true : undefined}
                          aria-busy={enEdicion && edicion.ocupada ? true : undefined}
                          aria-describedby={describe === '' ? undefined : describe}
                          title={razon ?? undefined}
                          onFocus={(e) => {
                            if (e.target === e.currentTarget) titular(e.currentTarget, valor, razon);
                            // Keyed by what is there (#811): the first focus of the initial cell has no keys, and an active cell without them would not follow its row.
                            if (fila !== f || col !== j || grid.row !== forma.rows[f] || grid.column !== forma.columns[j]) setGrid(at(forma, f, j));
                            // #811: a cell focused outside the selection (by the keyboard or a script) ends it: what is focused is what a paste fills.
                            const viva = seleccionViva.current;
                            if (viva !== null && !(viva.rows.has(forma.rows[f]!) && viva.columns.has(forma.columns[j]!))) setSeleccion(null);
                          }}
                          onMouseEnter={(e) => {
                            titular(e.currentTarget, valor, razon);
                            // #811: a drag extends the selection from where it started.
                            const desde = arrastre.current;
                            if (desde === null || (e.buttons & 1) === 0 || edicion !== null) return;
                            setSeleccion(rectangle(forma, desde, { row: f, column: j }));
                          }}
                          onMouseDown={(e) => {
                            // Clicking another cell commits the edit first (#807); a refusal keeps it.
                            if (enEdicion) return;
                            if (edicion !== null) {
                              e.preventDefault();
                              void confirmar(at(forma, f, j));
                              return;
                            }
                            if (e.button !== 0) return;
                            // #811: Shift extends from the anchor (whole rows on a row header); Ctrl/⌘ on a row header adds or removes its row.
                            const cabecera = Celda === 'th';
                            if (e.shiftKey || (cabecera && (e.metaKey || e.ctrlKey))) {
                              e.preventDefault();
                              // The active cell stays where it is, as in a spreadsheet; Ctrl/⌘ on a row header moves it there.
                              const ultima = visibles.length - 1;
                              if (!cabecera) setSeleccion(rectangle(forma, { row: fila, column: col }, { row: f, column: j }));
                              else if (e.shiftKey) setSeleccion(rectangle(forma, { row: fila, column: 0 }, { row: f, column: ultima }));
                              else {
                                const filas = new Set(seleccion !== null && seleccion.columns.size === visibles.length ? seleccion.rows : [forma.rows[fila]!]);
                                if (filas.has(forma.rows[f]!) && filas.size > 1) {
                                  // A row toggled off takes the active cell with it to the nearest row still selected (QA of #811: ⌘Enter wrote it).
                                  filas.delete(forma.rows[f]!);
                                  const quedan = [...filas].map((k) => forma.rowIndex.get(k)!).sort((a, b) => a - b);
                                  const otra = quedan.find((x) => x > f) ?? quedan.at(-1)!;
                                  setSeleccion({ end: { row: forma.rows[otra]!, column: forma.columns[j]! }, rows: filas, columns: new Set(forma.columns) });
                                  ir(at(forma, otra, j));
                                  return;
                                }
                                filas.add(forma.rows[f]!);
                                setSeleccion({ end: { row: forma.rows[f]!, column: forma.columns[j]! }, rows: filas, columns: new Set(forma.columns) });
                                setGrid(at(forma, f, j));
                                e.currentTarget.focus();
                              }
                              return;
                            }
                            setSeleccion(null);
                            arrastre.current = { row: f, column: j };
                          }}
                          onDoubleClick={() => {
                            if (enEdicion) return;
                            if (puede) { editar(f, j, null); return; }
                            if (razon !== null) setAnuncio(razon);
                            onActivate?.(row, c);
                          }}
                        >
                          {enEdicion
                            ? <Fragment key={edicion.original}>
                              {((p: EditorProps) => renderEditor?.(row, c, p) ?? editorDeTexto(p))({
                                value: edicion.texto,
                                onChange: (t) => setEdicion((x) => (x === null ? x : { ...x, texto: t })),
                                multiline: c.multiline === true || conSaltos(edicion.original),
                                busy: edicion.ocupada,
                                invalid: idRechazo !== undefined,
                                describedBy: idRechazo,
                                label: R.editor(c.label, edicion.nombre),
                                focusRef: enfocarEditor,
                              })}
                              {idRechazo !== undefined && <span id={idRechazo} className="tabla-rechazo">{edicion.rechazo}</span>}
                            </Fragment>
                            : <>
                              {renderCell === undefined ? valor : renderCell(row, c)}
                              {avisoAqui !== null && <span className="tabla-aviso">{avisoAqui}</span>}
                            </>}
                        </Celda>
                      );
                    })}
                  </tr>
                  </Fragment>
                );
              })}
              {despues > 0 && <tr className="tabla-relleno" aria-hidden="true" style={{ height: despues }}><td colSpan={visibles.length} /></tr>}
            </tbody>
          </table>
          {mostradas.length === 0 && <p className="catalogo-vacio">{T.sinCoincidencias}</p>}
          <div hidden>{[...razones].map(([t, i]) => <span key={i} id={i}>{t}</span>)}</div>
        </div>}
      {rechazos !== null && <RechazosTabla
        mensaje={rechazos.mensaje}
        total={rechazos.celdas.length}
        entradas={rechazos.celdas.slice(0, EN_LISTA).map((r) => ({
          texto: textoRechazo(r),
          ir: () => {
            const f = forma.rowIndex.get(r.row);
            const c = forma.columnIndex.get(r.column);
            if (f !== undefined && c !== undefined) ir(at(forma, f, c));
          },
        }))}
        onCerrar={() => { setRechazos(null); ir(grid); }}
      />}
      {resultado !== null && rechazos === null && <p className="tabla-resultado">{resultado}</p>}
      <p className="tabla-anuncio" role="status" aria-live="polite">{anuncio}</p>
    </div>
  );
}
