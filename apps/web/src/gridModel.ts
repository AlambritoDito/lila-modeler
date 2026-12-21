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
  | { readonly kind: 'newline' };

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
  const move = (r: number, c: number): { state: GridState; intent: GridIntent } => ({ state: at(shape, r, c), intent: { kind: 'move' } });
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
