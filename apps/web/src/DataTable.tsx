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
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { storageKey } from './channel';
import { at, gridKey, gridShape, INITIAL_GRID, position, type GridState } from './gridModel';
import { useLocale, useStrings } from './i18n';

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
  readonly focusRef: (el: HTMLInputElement | HTMLTextAreaElement | null) => void;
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
  /** #807: a cell that edit mode can enter. None by default. */
  editable?: ((row: Row, column: DataColumn) => boolean) | undefined;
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

/** The fixed row height before one is measured (jsdom has no layout), and the rows drawn beyond the view. */
const ALTO = 28;
const MARGEN = 20;
/** Rows drawn when the frame has no height to measure (jsdom). */
const SIN_ALTO = 60;

export function DataTable<Row>({
  id, label, columns, rows, rowKey, cellValue, renderCell, onActivate, inapplicable, rowHeader, toolbar, empty,
  editable, readOnlyReason, onCommit, renderEditor, onUndo, onDiscard, onPending,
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
    () => rows.map((row) => visibles.map((c) => plegar(texto(cellValue(row, c.key)))).join('\u0001')),
    [rows, visibles, cellValue],
  );
  const consulta = plegar(filtro.trim());
  // The row being edited stays shown while the filter changes (QA of #807): its typed text is never dropped by a filter.
  const fijada = edicion?.row;
  const filtradas = useMemo(
    () => (consulta === '' ? rows : rows.filter((row, i) => plegadas[i]!.includes(consulta) || (fijada !== undefined && rowKey(row) === fijada))),
    [rows, plegadas, consulta, fijada, rowKey],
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

  /** The edit (row and column keys) whose editor was focused; `null` out of edit mode. */
  const enfocada = useRef<string | null>(null);
  useEffect(() => { if (edicion === null) enfocada.current = null; }, [edicion]);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  /** The text an edit would lose, told rather than dropped silently (QA of #807); `null` when nothing was typed. */
  const perdida = (e: Edicion<Row>): string | null => (e.texto === e.original ? null
    : R.descartada(columns.find((c) => c.key === e.column)?.label ?? e.column, e.nombre));
  // An edit whose row is gone after a read, or whose column was hidden, ends: nothing else gets its text.
  useEffect(() => {
    if (edicion !== null && !edicion.ocupada && (!forma.rowIndex.has(edicion.row) || !forma.columnIndex.has(edicion.column))) {
      const texto = perdida(edicion);
      if (texto !== null) setAnuncio(texto);
      setEdicion(null);
    }
  }, [edicion, forma]); // eslint-disable-line react-hooks/exhaustive-deps
  // An open edit with typed text holds the dialog's close (QA of #869): the caller asks for Enter or Esc first.
  const pendiente = edicion === null || edicion.texto === edicion.original ? null
    : R.pendiente(columns.find((c) => c.key === edicion.column)?.label ?? edicion.column, edicion.nombre);
  useEffect(() => { onPending?.(pendiente); }, [pendiente]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPending?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps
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
    setEdicion({ row: rowKey(row), column: column.key, fila: row, original, nombre: nombreDeFila(row), texto: inicial ?? original, ocupada: false, rechazo: null });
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
    if (onCommit === undefined || e.texto === texto(cellValue(row, column.key))) { setAnuncioTexto(''); terminar(); return; }
    setEdicion({ ...e, ocupada: true, rechazo: null });
    setAviso(null);
    let resultado: CommitResult;
    try {
      resultado = await onCommit(e.row, e.column, e.texto, e.fila);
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
      return;
    }
    // From the cell the key was pressed on: the focus may have come before its state was drawn.
    const [f, c] = ((e.target as HTMLElement).closest('[data-celda]')?.getAttribute('data-celda') ?? `${fila}:${col}`).split(':').map(Number) as [number, number];
    const enEdicion = edicion !== null && edicion.row === forma.rows[f] && edicion.column === forma.columns[c];
    if (enEdicion && edicion.ocupada) {
      // A commit is running: its keys wait for the answer.
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    const { state, intent } = gridKey(at(forma, f, c, enEdicion ? 'edit' : 'navigate'), forma,
      { key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
      {
        editable: (r, k) => esEditable(mostradas[forma.rowIndex.get(r)!]!, visibles[forma.columnIndex.get(k)!]!),
        multiline: (k) => visibles[forma.columnIndex.get(k)!]?.multiline === true,
      });
    const row = mostradas[f]!;
    const column = visibles[c]!;
    switch (intent.kind) {
      case 'none':
        return;
      case 'move':
        e.preventDefault();
        ir(state);
        return;
      case 'activate':
        e.preventDefault();
        onActivate?.(row, column);
        return;
      case 'edit':
        e.preventDefault();
        editar(f, c, intent.text);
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
  const enfocarEditor = (el: HTMLInputElement | HTMLTextAreaElement | null): void => {
    const clave = edicion === null ? null : `${edicion.row}\u0000${edicion.column}`;
    if (el === null || clave === null || enfocada.current === clave) return;
    enfocada.current = clave;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  };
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
          onChange={(e) => { setFiltro(e.target.value); setInicio(0); if (marco.current) marco.current.scrollTop = 0; }}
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
          <table className="tabla-datos-tabla" role="grid" aria-label={label} aria-rowcount={mostradas.length + 1} aria-colcount={visibles.length}>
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
                      const valor = texto(cellValue(row, c.key));
                      const puede = esEditable(row, c);
                      const razon = razonDe(row, c);
                      const propia = readOnlyReason !== undefined && !puede && readOnlyReason(row, c) !== null;
                      const enEdicion = edicion !== null && edicion.row === forma.rows[f] && edicion.column === c.key;
                      const idRechazo = enEdicion && edicion.rechazo !== null ? `${base}-rechazo` : undefined;
                      const avisoAqui = !enEdicion && aviso !== null && aviso.row === forma.rows[f] && aviso.column === c.key ? aviso.texto : null;
                      const describe = [razon === null ? undefined : idDeRazon(razon), idRechazo].filter((x) => x !== undefined).join(' ');
                      const clases = [
                        c.align === 'end' ? 'fin' : '',
                        inapplicable?.(row, c) === true ? 'no-aplica' : '',
                        propia ? 'solo-lectura' : '',
                        enEdicion ? 'editando' : '',
                        avisoAqui !== null ? 'con-aviso' : '',
                      ].filter((x) => x !== '').join(' ');
                      return (
                        <Celda
                          key={c.key}
                          {...(Celda === 'th' ? { scope: 'row', role: 'rowheader' } : { role: 'gridcell' })}
                          data-celda={`${f}:${j}`}
                          className={clases === '' ? undefined : clases}
                          tabIndex={tabulable.fila === f && tabulable.col === j ? 0 : -1}
                          aria-selected={fila === f && col === j ? true : undefined}
                          aria-readonly={puede ? undefined : true}
                          aria-invalid={idRechazo !== undefined ? true : undefined}
                          aria-busy={enEdicion && edicion.ocupada ? true : undefined}
                          aria-describedby={describe === '' ? undefined : describe}
                          title={razon ?? undefined}
                          onFocus={(e) => {
                            if (e.target === e.currentTarget) titular(e.currentTarget, valor, razon);
                            if (fila !== f || col !== j) setGrid(at(forma, f, j));
                          }}
                          onMouseEnter={(e) => titular(e.currentTarget, valor, razon)}
                          onMouseDown={(e) => {
                            // Clicking another cell commits the edit first (#807); a refusal keeps it.
                            if (edicion === null || enEdicion) return;
                            e.preventDefault();
                            void confirmar(at(forma, f, j));
                          }}
                          onDoubleClick={() => {
                            if (enEdicion) return;
                            if (puede) { editar(f, j, null); return; }
                            if (razon !== null) setAnuncio(razon);
                            onActivate?.(row, c);
                          }}
                        >
                          {enEdicion
                            ? <>
                              {((p: EditorProps) => renderEditor?.(row, c, p) ?? editorDeTexto(p))({
                                value: edicion.texto,
                                onChange: (t) => setEdicion((x) => (x === null ? x : { ...x, texto: t })),
                                multiline: c.multiline === true,
                                busy: edicion.ocupada,
                                invalid: idRechazo !== undefined,
                                describedBy: idRechazo,
                                label: R.editor(c.label, edicion.nombre),
                                focusRef: enfocarEditor,
                              })}
                              {idRechazo !== undefined && <span id={idRechazo} className="tabla-rechazo">{edicion.rechazo}</span>}
                            </>
                            : <>
                              {renderCell === undefined ? valor : renderCell(row, c)}
                              {avisoAqui !== null && <span className="tabla-aviso">{avisoAqui}</span>}
                            </>}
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
          <div hidden>{[...razones].map(([t, i]) => <span key={i} id={i}>{t}</span>)}</div>
        </div>}
      <p className="tabla-anuncio" role="status" aria-live="polite">{anuncio}</p>
    </div>
  );
}
