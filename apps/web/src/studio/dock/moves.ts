// Where a panel can go (#1102): one list for the drag and for the "…" menu, so that both offer the
// same moves. The reducer decides: an action that returns the same state is not offered.
import type { PanelId, Side, StoredLayouts } from '../contracts';
import { currentLayout, placeOf, reduce, SIDES, type Action } from './modelo';

export interface Move {
  readonly side: Side;
  /** A tab of a group there, or a group of its own. */
  readonly kind: 'stack' | 'split';
  /** The group stacked on, or where the new one goes: before (0) or after (1). */
  readonly at: number;
  readonly action: Action;
}

export function movesOf(state: StoredLayouts, panel: PanelId): Move[] {
  const layout = currentLayout(state);
  const from = placeOf(layout, panel);
  const moves: Move[] = [];
  for (const side of SIDES) {
    const { groups } = layout.docks[side];
    if (!groups.length) moves.push({ side, kind: 'stack', at: 0, action: { type: 'move', panel, side } });
    groups.forEach((_, group) => {
      if (from?.side === side && from.group === group) return;
      moves.push({ side, kind: 'stack', at: group, action: { type: 'stack', panel, side, group } });
    });
    if (groups.length !== 1) continue;
    // A second group goes at either end of a side dock, and after the first of the bottom one (4.2).
    for (const at of side === 'bottom' ? [1] as const : [0, 1] as const) {
      moves.push({ side, kind: 'split', at, action: { type: 'split', panel, side, at } });
    }
  }
  return moves.filter((m) => reduce(state, m.action) !== state);
}

export interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export interface GroupBox { readonly side: Side; readonly group: number; readonly box: Box }

const inside = (x: number, y: number, b: Box): boolean =>
  x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height;

export interface Drop {
  readonly side: Side;
  readonly kind: 'stack' | 'split' | 'dock';
  readonly action: Action;
  /** What is drawn. For `dock` the caller sizes it from the layout the action gives. */
  readonly box: Box;
}

/**
 * The drop under the pointer, or null where nothing happens. Over a group: its last 30 % splits, in
 * a side dock its first 18 % too, the rest stacks. Outside the groups, the edge of the window docks
 * in a dock that is empty or closed (`closed`).
 */
export function dropAt(
  x: number, y: number, state: StoredLayouts, panel: PanelId,
  groups: readonly GroupBox[], frame: Box, centre: Box, closed: readonly Side[],
): Drop | null {
  const moves = movesOf(state, panel);
  const over = [...groups].reverse().find((g) => inside(x, y, g.box));
  if (over) {
    const { side, group, box } = over;
    const across = side === 'bottom';
    const f = across ? (x - box.left) / box.width : (y - box.top) / box.height;
    const at = f > 0.7 ? 1 : f < 0.18 && !across ? 0 : null;
    const split = at === null ? undefined : moves.find((m) => m.side === side && m.kind === 'split' && m.at === at);
    if (split) {
      const half = across ? { ...box, left: box.left + box.width / 2, width: box.width / 2 }
        : { ...box, top: box.top + (split.at ? box.height / 2 : 0), height: box.height / 2 };
      return { side, kind: 'split', action: split.action, box: half };
    }
    const stack = moves.find((m) => m.side === side && m.kind === 'stack' && m.at === group);
    return stack ? { side, kind: 'stack', action: stack.action, box } : null;
  }
  if (!inside(x, y, frame)) return null;
  const edge: Side | null = x < frame.left + 40 ? 'left' : x > frame.left + frame.width - 40 ? 'right'
    : inside(x, y, centre) && y > centre.top + centre.height - 60 ? 'bottom' : null;
  if (!edge || !closed.includes(edge) || placeOf(currentLayout(state), panel)?.side === edge) return null;
  const dock = moves.find((m) => m.side === edge && m.kind === 'stack' && m.at === 0);
  return dock ? { side: edge, kind: 'dock', action: dock.action, box: frame } : null;
}
