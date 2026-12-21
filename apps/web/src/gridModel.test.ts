/**
 * The keyboard model of the tables (#807) as a pure function: #824's keys, the keys #807 adds, edit
 * mode, and the active cell following its row. Rows keyed `archive/__proto__` and `archive/toString`
 * (#762) are rows like any other: nothing resolves through `Object.prototype`.
 */
import { describe, expect, it } from 'vitest';
import { at, gridKey, gridShape, INITIAL_GRID, placeBlock, position, rectangle, selectedPositions, type GridCells, type GridKey, type GridState } from './gridModel';

const ROWS = ['archive/a', 'archive/__proto__', 'archive/toString', 'archive/constructor', 'archive/e'];
const COLS = ['name', 'description', 'revision'];
const shape = gridShape(ROWS, COLS, 2);
const cells = (editable: (row: string, column: string) => boolean = () => false): GridCells => ({ editable, multiline: (c) => c === 'description' });
const k = (key: string, extra: Omit<GridKey, 'key'> = {}): GridKey => ({ key, ...extra });

/** Presses keys from `state`, returning the positions after each. */
function run(state: GridState, keys: readonly GridKey[], c: GridCells = cells()): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let s = state;
  for (const key of keys) {
    s = gridKey(s, shape, key, c).state;
    const p = position(s, shape);
    out.push([p.row, p.column]);
  }
  return out;
}

describe('gridModel: navigate mode', () => {
  it('arrows, Home/End, Ctrl/⌘+Home/End and PageUp/PageDown move inside the grid', () => {
    expect(run(INITIAL_GRID, [k('ArrowRight'), k('ArrowRight'), k('ArrowDown'), k('End'), k('End', { ctrl: true }), k('Home')]))
      .toEqual([[0, 1], [0, 2], [1, 2], [1, 2], [4, 2], [4, 0]]);
    expect(run(INITIAL_GRID, [k('ArrowUp'), k('ArrowLeft'), k('PageDown'), k('PageDown'), k('PageDown'), k('PageUp'), k('Home', { meta: true })]))
      .toEqual([[0, 0], [0, 0], [2, 0], [4, 0], [4, 0], [2, 0], [0, 0]]);
    expect(gridKey(INITIAL_GRID, shape, k('ArrowDown'), cells()).intent).toEqual({ kind: 'move' });
  });

  it('Enter activates; Tab, Esc and shortcuts are not the grid’s', () => {
    expect(gridKey(INITIAL_GRID, shape, k('Enter'), cells()).intent).toEqual({ kind: 'activate' });
    for (const key of [k('Tab'), k('Tab', { shift: true }), k('Escape'), k('k', { meta: true }), k('s', { ctrl: true }), k('Shift'), k('F5')]) {
      expect(gridKey(INITIAL_GRID, shape, key, cells()).intent, key.key).toEqual({ kind: 'none' });
    }
  });

  it('F2 or a printable character edits an editable cell; on a read-only one they ask for the reason', () => {
    const name = cells((_r, c) => c === 'name');
    expect(gridKey(INITIAL_GRID, shape, k('F2'), name)).toEqual({ state: { ...at(shape, 0, 0), mode: 'edit' }, intent: { kind: 'edit', text: null } });
    expect(gridKey(INITIAL_GRID, shape, k('x'), name).intent).toEqual({ kind: 'edit', text: 'x' });
    expect(gridKey(INITIAL_GRID, shape, k('é'), name).intent).toEqual({ kind: 'edit', text: 'é' });
    const revision = at(shape, 0, 2);
    expect(gridKey(revision, shape, k('F2'), name)).toEqual({ state: revision, intent: { kind: 'reason' } });
    expect(gridKey(revision, shape, k('x'), name).intent).toEqual({ kind: 'reason' });
  });

  it('an empty grid ignores every key', () => {
    const vacia = gridShape([], COLS, 1);
    expect(gridKey(INITIAL_GRID, vacia, k('ArrowDown'), cells()).intent).toEqual({ kind: 'none' });
  });
});

describe('gridModel: edit mode', () => {
  const editando = (row: number, column: number): GridState => at(shape, row, column, 'edit');

  it('Enter / Shift+Enter commit and move down / up; Tab / Shift+Tab right / left', () => {
    const then = (s: GridState, key: GridKey): [number, number] => {
      const r = gridKey(s, shape, key, cells());
      if (r.intent.kind !== 'commit') throw new Error(r.intent.kind);
      expect(r.state.mode).toBe('edit');
      const p = position(r.intent.then, shape);
      expect(r.intent.then.mode).toBe('navigate');
      return [p.row, p.column];
    };
    expect(then(editando(1, 1), k('Enter'))).toEqual([2, 1]);
    expect(then(editando(1, 1), k('Enter', { shift: true }))).toEqual([0, 1]);
    expect(then(editando(1, 1), k('Tab'))).toEqual([1, 2]);
    expect(then(editando(1, 1), k('Tab', { shift: true }))).toEqual([1, 0]);
    // At the edge the active cell stays.
    expect(then(editando(4, 2), k('Enter'))).toEqual([4, 2]);
  });

  it('Esc cancels to navigate mode; Alt+Enter is a line break only in a multi-line cell; other keys are the editor’s', () => {
    expect(gridKey(editando(1, 1), shape, k('Escape'), cells())).toEqual({ state: at(shape, 1, 1), intent: { kind: 'cancel' } });
    expect(gridKey(editando(1, 1), shape, k('Enter', { alt: true }), cells()).intent).toEqual({ kind: 'newline' });
    expect(gridKey(editando(1, 0), shape, k('Enter', { alt: true }), cells()).intent.kind).toBe('commit');
    for (const key of ['ArrowDown', 'ArrowLeft', 'Home', 'End', 'x', 'F2', 'PageDown']) {
      expect(gridKey(editando(1, 1), shape, k(key), cells()).intent, key).toEqual({ kind: 'none' });
    }
  });
});

describe('gridModel: follow the row (#762 keys)', () => {
  it('the active cell follows its row key through a re-sort, a re-filter and a re-read', () => {
    const s = at(shape, 1, 1);
    expect(s.row).toBe('archive/__proto__');
    const reordenada = gridShape([...ROWS].reverse(), COLS, 2);
    expect(position(s, reordenada)).toEqual({ row: 3, column: 1 });
    const t = at(shape, 2, 0);
    expect(t.row).toBe('archive/toString');
    expect(position(t, reordenada)).toEqual({ row: 2, column: 0 });
    expect(position(t, gridShape(['archive/toString'], COLS, 1))).toEqual({ row: 0, column: 0 });
    // Back in the first order: the same cell.
    expect(position(s, shape)).toEqual({ row: 1, column: 1 });
    // A key moves from where the row is now.
    expect(position(gridKey(s, reordenada, k('ArrowDown'), cells()).state, reordenada)).toEqual({ row: 4, column: 1 });
  });

  it('when its row is gone the active cell falls back to the same position, kept inside the grid', () => {
    const s = at(shape, 3, 2);
    const sin = gridShape(ROWS.filter((r) => r !== 'archive/constructor'), COLS, 2);
    expect(position(s, sin)).toEqual({ row: 3, column: 2 });
    expect(position(s, gridShape(['archive/a'], COLS, 1))).toEqual({ row: 0, column: 2 });
    // A hidden column: same column position.
    expect(position(s, gridShape(ROWS, ['name', 'description'], 2))).toEqual({ row: 3, column: 1 });
  });

  it('no row key resolves through Object.prototype', () => {
    const sinFilas = gridShape(['archive/a'], COLS, 1);
    for (const row of ['__proto__', 'toString', 'constructor', 'hasOwnProperty', 'valueOf']) {
      expect(sinFilas.rowIndex.get(row)).toBeUndefined();
      expect(position({ ...INITIAL_GRID, row, rowIndex: 0 }, sinFilas)).toEqual({ row: 0, column: 0 });
    }
    expect(shape.rowIndex.get('archive/__proto__')).toBe(1);
    expect(shape.rowIndex.get('archive/toString')).toBe(2);
  });
});

describe('gridModel: selection, anchoring and sizes (#811)', () => {
  const intent = (state: GridState, key: GridKey, c: GridCells = cells()): string => gridKey(state, shape, key, c).intent.kind;
  it('Shift with a move key extends; Ctrl/⌘+A selects all; Ctrl/⌘+D fills down; Delete/Backspace clear; Ctrl/⌘+Enter in edit mode commits into all', () => {
    const s = at(shape, 1, 1);
    expect(intent(s, k('ArrowDown', { shift: true }))).toBe('extend');
    expect(position(gridKey(s, shape, k('ArrowDown', { shift: true }), cells()).state, shape)).toEqual({ row: 2, column: 1 });
    expect(intent(s, k('End', { shift: true, ctrl: true }))).toBe('extend');
    expect(intent(s, k('PageDown', { shift: true }))).toBe('extend');
    expect(intent(s, k('ArrowDown'))).toBe('move');
    expect(intent(s, k('a', { meta: true }))).toBe('select-all');
    expect(intent(s, k('A', { ctrl: true }))).toBe('select-all');
    expect(intent(s, k('d', { meta: true }))).toBe('fill-down');
    expect(intent(s, k('d', { meta: true, shift: true }))).toBe('none');
    expect(intent(s, k('Delete'))).toBe('clear');
    expect(intent(s, k('Backspace'))).toBe('clear');
    expect(intent(s, k('Backspace', { meta: true }))).toBe('none');
    const edit = at(shape, 1, 1, 'edit');
    expect(intent(edit, k('Enter', { meta: true }))).toBe('commit-all');
    expect(intent(edit, k('Enter', { ctrl: true }))).toBe('commit-all');
    expect(intent(edit, k('Enter'))).toBe('commit');
    expect(intent(edit, k('Delete'))).toBe('none');
    expect(intent(edit, k('a', { meta: true }))).toBe('none');
  });
  it('a rectangle is kept by keys, so it follows its rows through a re-sort', () => {
    const sel = rectangle(shape, { row: 3, column: 2 }, { row: 1, column: 0 });
    expect(sel.end).toEqual({ row: 'archive/__proto__', column: 'name' });
    expect([...sel.rows]).toEqual(['archive/__proto__', 'archive/toString', 'archive/constructor']);
    expect([...sel.columns]).toEqual(['name', 'description', 'revision']);
    const resorted = gridShape([...ROWS].reverse(), COLS, 2);
    expect(selectedPositions(sel, INITIAL_GRID, resorted).rows).toEqual([1, 2, 3]);
    // A row filtered out is not a position.
    const filtered = gridShape(['archive/a', 'archive/toString', 'archive/e'], COLS, 2);
    expect(selectedPositions(sel, INITIAL_GRID, filtered)).toEqual({ rows: [1], columns: [0, 1, 2] });
    // No selection: the active cell.
    expect(selectedPositions(null, at(shape, 4, 1), shape)).toEqual({ rows: [4], columns: [1] });
  });
  it('a block lands from its origin, or says the room there is', () => {
    expect(placeBlock(shape, { row: 3, column: 1 }, 2, 2)).toEqual({ rows: ['archive/constructor', 'archive/e'], columns: ['description', 'revision'] });
    expect(placeBlock(shape, { row: 3, column: 1 }, 3, 2)).toEqual({ room: { rows: 2, columns: 2 } });
    expect(placeBlock(shape, { row: 0, column: 2 }, 1, 2)).toEqual({ room: { rows: 5, columns: 1 } });
  });
});
