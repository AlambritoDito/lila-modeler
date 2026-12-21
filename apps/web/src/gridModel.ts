/**
 * The keyboard model of `DataTable` as a pure function (#807; WAI-ARIA grid pattern, spreadsheet
 * conventions inside edit mode). The active cell is kept by row key and column key, with the
 * position it had, so it follows its row when the rows re-sort, re-filter or are read again, and
 * falls back to the same position when its row is gone.
 *
 * Keys are looked up in `Map`s, never on a plain object: `__proto__`, `toString` and `constructor`
 * are row keys like any other (#762).
 *
 * Navigate mode: arrows, Home/End (Ctrl/⌘ for the whole grid), PageUp/PageDown by a page, Enter
 * activates (#824), F2 or a printable character edits an editable cell or asks for the reason of a
 * read-only one. Tab and Esc are not the grid's: Tab leaves it, Esc closes the dialog. Edit mode:
 * Enter/Shift+Enter commit and move down/up, Tab/Shift+Tab commit and move right/left, Esc
 * cancels, Alt/Option+Enter is a line break in a multi-line cell.
 *
 * #811: a selection of cells (`GridSelection`) kept by row and column keys, so it follows its rows
 * through a re-sort. Shift with a move key extends it (the caller moves its far corner, the active
 * cell stays); Ctrl/⌘+A selects every shown
 * cell; Ctrl/⌘+D fills down; Delete/Backspace clear; Ctrl/⌘+Enter in edit mode commits into every
 * selected cell of the edited column.
 */

export type GridMode = 'navigate' | 'edit';

/** The active cell: its keys (null before any is known) and the position it was last seen at. */
export interface GridState {
  readonly row: string | null;
  readonly column: string | null;
  readonly rowIndex: number;
  readonly columnIndex: number;
  readonly mode: GridMode;
}

/** What is shown: row keys in the shown order, column keys in order, and the rows in one page. */
export interface GridShape {
  readonly rows: readonly string[];
  readonly columns: readonly string[];
  readonly page: number;
  readonly rowIndex: ReadonlyMap<string, number>;
  readonly columnIndex: ReadonlyMap<string, number>;
}

export interface GridKey {
  readonly key: string;
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly alt?: boolean;
}

/** What the table knows about a cell. */
export interface GridCells {
  editable(row: string, column: string): boolean;
  multiline(column: string): boolean;
}

export type GridIntent =
  /** Not the grid's key: the browser or the editor keeps it. */
  | { readonly kind: 'none' }
  | { readonly kind: 'move' }
  | { readonly kind: 'activate' }
  /** Enter edit mode; `text` is the content to start with, `null` for the cell's value. */
  | { readonly kind: 'edit'; readonly text: string | null }
  /** A read-only cell was asked to edit: say why it cannot be. */
  | { readonly kind: 'reason' }
  /** Commit the edit; on success the active cell becomes `then`. */
  | { readonly kind: 'commit'; readonly then: GridState }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'newline' }
  /** #811: the active cell moved with Shift: the selection runs from its anchor to `state`. */
  | { readonly kind: 'extend' }
  | { readonly kind: 'select-all' }
  | { readonly kind: 'fill-down' }
  | { readonly kind: 'clear' }
  /** #811: Ctrl/⌘+Enter in edit mode: the text goes into every selected cell of the edited column. */
  | { readonly kind: 'commit-all' };

export const INITIAL_GRID: GridState = { row: null, column: null, rowIndex: 0, columnIndex: 0, mode: 'navigate' };

export function gridShape(rows: readonly string[], columns: readonly string[], page: number): GridShape {
  const rowIndex = new Map<string, number>();
  rows.forEach((k, i) => { if (!rowIndex.has(k)) rowIndex.set(k, i); });
  const columnIndex = new Map<string, number>();
  columns.forEach((k, i) => { if (!columnIndex.has(k)) columnIndex.set(k, i); });
  return { rows, columns, page: Math.max(1, page), rowIndex, columnIndex };
}

const clamp = (n: number, length: number): number => Math.max(0, Math.min(n, length - 1));

/** Where the active cell is now: its row and column by key, else its last position, kept inside the grid. */
export function position(state: GridState, shape: GridShape): { readonly row: number; readonly column: number } {
  const r = state.row === null ? undefined : shape.rowIndex.get(state.row);
  const c = state.column === null ? undefined : shape.columnIndex.get(state.column);
  return {
    row: clamp(r ?? state.rowIndex, shape.rows.length),
    column: clamp(c ?? state.columnIndex, shape.columns.length),
  };
}

/** The state at a position, keyed by what is there. */
export function at(shape: GridShape, row: number, column: number, mode: GridMode = 'navigate'): GridState {
  const r = clamp(row, shape.rows.length);
  const c = clamp(column, shape.columns.length);
  return { row: shape.rows[r] ?? null, column: shape.columns[c] ?? null, rowIndex: r, columnIndex: c, mode };
}

/** One printable character, typed without Ctrl or ⌘. */
const printable = (k: GridKey): boolean => [...k.key].length === 1 && k.ctrl !== true && k.meta !== true;

const NONE: GridIntent = { kind: 'none' };

/** The next state and what the table must do for a key pressed on the active cell. */
export function gridKey(state: GridState, shape: GridShape, k: GridKey, cells: GridCells): { readonly state: GridState; readonly intent: GridIntent } {
  if (shape.rows.length === 0 || shape.columns.length === 0) return { state, intent: NONE };
  const { row, column } = position(state, shape);
  const rowKey = shape.rows[row]!;
  const columnKey = shape.columns[column]!;
  const here = at(shape, row, column, state.mode);

  if (state.mode === 'edit') {
    const commit = (r: number, c: number): { state: GridState; intent: GridIntent } => ({ state: here, intent: { kind: 'commit', then: at(shape, r, c) } });
    switch (k.key) {
      case 'Enter':
        if (k.alt === true && cells.multiline(columnKey)) return { state: here, intent: { kind: 'newline' } };
        if ((k.ctrl === true || k.meta === true) && k.alt !== true && k.shift !== true) return { state: here, intent: { kind: 'commit-all' } };
        return commit(k.shift === true ? row - 1 : row + 1, column);
      case 'Tab':
        return commit(row, k.shift === true ? column - 1 : column + 1);
      case 'Escape':
        return { state: at(shape, row, column), intent: { kind: 'cancel' } };
      default:
        return { state: here, intent: NONE };
    }
  }

  const whole = k.ctrl === true || k.meta === true;
  const move = (r: number, c: number): { state: GridState; intent: GridIntent } => ({ state: at(shape, r, c), intent: { kind: k.shift === true ? 'extend' : 'move' } });
  if (whole && k.alt !== true && k.shift !== true && k.key.toLowerCase() === 'a') return { state: here, intent: { kind: 'select-all' } };
  if (whole && k.alt !== true && k.shift !== true && k.key.toLowerCase() === 'd') return { state: here, intent: { kind: 'fill-down' } };
  switch (k.key) {
    case 'ArrowDown': return move(row + 1, column);
    case 'ArrowUp': return move(row - 1, column);
    case 'ArrowRight': return move(row, column + 1);
    case 'ArrowLeft': return move(row, column - 1);
    case 'PageDown': return move(row + shape.page, column);
    case 'PageUp': return move(row - shape.page, column);
    case 'Home': return whole ? move(0, 0) : move(row, 0);
    case 'End': return whole ? move(shape.rows.length - 1, shape.columns.length - 1) : move(row, shape.columns.length - 1);
    case 'Enter': return { state: here, intent: { kind: 'activate' } };
    case 'Delete':
    case 'Backspace':
      return whole || k.alt === true ? { state, intent: NONE } : { state: here, intent: { kind: 'clear' } };
    case 'F2':
      return cells.editable(rowKey, columnKey)
        ? { state: at(shape, row, column, 'edit'), intent: { kind: 'edit', text: null } }
        : { state: here, intent: { kind: 'reason' } };
    default:
      if (!printable(k)) return { state, intent: NONE };
      return cells.editable(rowKey, columnKey)
        ? { state: at(shape, row, column, 'edit'), intent: { kind: 'edit', text: k.key } }
        : { state: here, intent: { kind: 'reason' } };
  }
}

/**
 * #811: selected cells, by key: every shown row of `rows` crossed with every shown column of
 * `columns`. As in a spreadsheet, the active cell stays where the selection started; Shift moves its
 * other corner, `end`.
 */
export interface GridSelection {
  readonly end: { readonly row: string; readonly column: string };
  readonly rows: ReadonlySet<string>;
  readonly columns: ReadonlySet<string>;
}

/** The rectangle between two positions, its moving corner at `to`. */
export function rectangle(shape: GridShape, from: { readonly row: number; readonly column: number }, to: { readonly row: number; readonly column: number }): GridSelection {
  const [r0, r1] = from.row <= to.row ? [from.row, to.row] : [to.row, from.row];
  const [c0, c1] = from.column <= to.column ? [from.column, to.column] : [to.column, from.column];
  return {
    end: { row: shape.rows[to.row]!, column: shape.columns[to.column]! },
    rows: new Set(shape.rows.slice(r0, r1 + 1)),
    columns: new Set(shape.columns.slice(c0, c1 + 1)),
  };
}

/** The shown positions of a selection (the active cell's when there is none), each list in shown order. */
export function selectedPositions(selection: GridSelection | null, state: GridState, shape: GridShape): { readonly rows: number[]; readonly columns: number[] } {
  if (selection === null) {
    if (shape.rows.length === 0 || shape.columns.length === 0) return { rows: [], columns: [] };
    const p = position(state, shape);
    return { rows: [p.row], columns: [p.column] };
  }
  const indexes = (keys: ReadonlySet<string>, index: ReadonlyMap<string, number>): number[] => {
    const out: number[] = [];
    for (const k of keys) { const i = index.get(k); if (i !== undefined) out.push(i); }
    return out.sort((a, b) => a - b);
  };
  return { rows: indexes(selection.rows, shape.rowIndex), columns: indexes(selection.columns, shape.columnIndex) };
}

/**
 * #811: where a pasted block of `height` × `width` cells lands from `origin`: the shown rows and
 * columns it covers, or, when it does not fit below or right of `origin`, the room there is.
 */
export function placeBlock(
  shape: GridShape, origin: { readonly row: number; readonly column: number }, height: number, width: number,
): { readonly rows: readonly string[]; readonly columns: readonly string[] } | { readonly room: { readonly rows: number; readonly columns: number } } {
  const room = { rows: Math.max(0, shape.rows.length - origin.row), columns: Math.max(0, shape.columns.length - origin.column) };
  if (height > room.rows || width > room.columns) return { room };
  return { rows: shape.rows.slice(origin.row, origin.row + height), columns: shape.columns.slice(origin.column, origin.column + width) };
}
