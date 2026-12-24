/**
 * The marks of a comparison on a drawn side (RM-09, `docs/VERSIONS.md` § 6.7; #1240). What is marked
 * is what the engine's comparison lists: this file only finds each item on the canvas.
 */
import type NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import type { VersionComparison } from '@lila-modeler/engine/project';
import type { Comparison } from './compareWithNames';

export type CompareSide = 'before' | 'after';
export type Change = Item['change'];
type Item = Extract<VersionComparison, { items: unknown }>['items'][number];

export const SIGNS: Readonly<Record<Change, string>> = { added: '+', removed: '−', changed: '~', visual: '↔' };

/** The sides that can carry the mark of a change. */
const MARKED: Readonly<Record<Change, readonly CompareSide[]>> = {
  added: ['after'], removed: ['before'], changed: ['after', 'before'], visual: ['after', 'before'],
};

/** The sides on which `item` can be shown, *after* first; none: it is not on the diagram. */
export function sidesShowing(item: Item, drawn: Readonly<Record<CompareSide, ReadonlySet<string>>>): CompareSide[] {
  return MARKED[item.change].filter((side) => drawn[side].has(item.id));
}

/** What the viewer drew of each side; `null`: it could not draw it; absent: not drawn yet. */
export type Seen = Readonly<Partial<Record<CompareSide, ReadonlySet<string> | null>>>;

/** The viewer's word for a side it has drawn, and what the file says for the others. */
export function drawnSets(names: NonNullable<Comparison['names']>, seen: Seen): Record<CompareSide, ReadonlySet<string>> {
  return { before: seen.before ?? names.before.drawn, after: seen.after ?? names.after.drawn };
}

/** A shape or a connection of the canvas, as far as the marks need it. */
export interface Drawn {
  readonly id: string;
  readonly type: string;
  readonly parent?: unknown;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly waypoints?: readonly { readonly x: number; readonly y: number }[];
}

/** The shapes and connections of the canvas by the id written in the file. */
export function drawnElements(viewer: NavigatedViewer, originalIds: ReadonlyMap<string, string>): Map<string, Drawn> {
  const found = new Map<string, Drawn>();
  // `getAll`, not `get(id)`: the registry is a plain object. Roots have no parent and no shape.
  for (const element of viewer.get<ElementRegistry>('elementRegistry').getAll() as unknown as Drawn[]) {
    if (element.type !== 'label' && element.parent !== undefined && element.parent !== null) found.set(originalIds.get(element.id) ?? element.id, element);
  }
  return found;
}

export interface Mark {
  readonly id: string;
  readonly change: Change;
  /** What a screen reader calls it. */
  readonly label: string;
}

const SVG = 'http://www.w3.org/2000/svg';

function outline(element: Drawn, change: Change): SVGElement {
  const group = document.createElementNS(SVG, 'g');
  group.setAttribute('class', `versiones-contorno ${change}`);
  const add = (name: string, attributes: Record<string, string | number>): void => {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    group.append(node);
  };
  if (element.waypoints === undefined) {
    add('rect', { x: -5, y: -5, width: element.width! + 10, height: element.height! + 10, rx: 12 });
  } else {
    // Two rails beside the line: a wide stroke, and the canvas colour over its middle.
    const points = element.waypoints.map((p) => `${p.x},${p.y}`).join(' ');
    add('polyline', { points, class: 'rail' });
    add('polyline', { points, class: 'gap' });
  }
  return group;
}

/** Halfway along a connection, relative to its bounding box, which is where its overlays start. */
function middle(points: NonNullable<Drawn['waypoints']>): { x: number; y: number } {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  let at = 0;
  while (at < lengths.length - 1 && left > lengths[at]!) left -= lengths[at++]!;
  const [a, b] = [points[at]!, points[at + 1] ?? points[at]!];
  const part = lengths[at] ? left / lengths[at]! : 0;
  return {
    x: a.x + (b.x - a.x) * part - Math.min(...points.map((p) => p.x)),
    y: a.y + (b.y - a.y) * part - Math.min(...points.map((p) => p.y)),
  };
}

/** Marks painted at a time, so that thousands of them do not stop the page. */
const CHUNK = 100;
/** Half the side of a badge, as `.versiones-marca` draws it. */
const HALF = 12;

export interface Painting {
  /** The badge of each marked item, by file id; filled by the time `done` is called. */
  readonly badges: ReadonlyMap<string, HTMLButtonElement>;
  /** Takes every mark off; only while the viewer is alive. */
  readonly remove: () => void;
  /** Stops painting. */
  readonly cancel: () => void;
}

/** An outline and a badge on each mark that is drawn. */
export function paintMarks(
  viewer: NavigatedViewer,
  elements: ReadonlyMap<string, Drawn>,
  marks: readonly Mark[],
  choose: (id: string) => void,
  done: () => void,
): Painting {
  const canvas = viewer.get<Canvas>('canvas');
  const overlays = viewer.get<Overlays>('overlays');
  const badges = new Map<string, HTMLButtonElement>();
  const added: SVGElement[] = [];
  const present = marks.filter((mark) => elements.has(mark.id));
  let at = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const chunk = (): void => {
    for (const end = Math.min(at + CHUNK, present.length); at < end; at++) {
      const { id, change, label } = present[at]!;
      const element = elements.get(id)!;
      const graphics = canvas.getGraphics(element as unknown as Parameters<Canvas['getGraphics']>[0]);
      const shape = outline(element, change);
      // Under the connection, over the shape.
      if (element.waypoints === undefined) graphics.append(shape); else graphics.prepend(shape);
      added.push(shape);
      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = `versiones-marca ${change}`;
      badge.textContent = SIGNS[change];
      badge.setAttribute('aria-label', label);
      badge.title = label;
      badge.tabIndex = -1;
      badge.dataset['item'] = id;
      badge.addEventListener('click', () => choose(id));
      const point = element.waypoints === undefined ? { x: 0, y: 0 } : middle(element.waypoints);
      overlays.add(element.id, 'lila-version', { position: { left: point.x - HALF, top: point.y - HALF }, scale: { min: 1, max: 1.5 }, html: badge });
      badges.set(id, badge);
    }
    if (at < present.length) timer = setTimeout(chunk);
    else done();
  };
  timer = setTimeout(chunk);
  return {
    badges,
    cancel: () => clearTimeout(timer),
    remove: () => {
      clearTimeout(timer);
      overlays.remove({ type: 'lila-version' });
      for (const shape of added) shape.remove();
    },
  };
}

/** Puts `element` in the middle of the canvas, close enough to be read and small enough to fit. */
export function centre(viewer: NavigatedViewer, element: Drawn): void {
  const canvas = viewer.get<Canvas>('canvas');
  const { scale, outer } = canvas.viewbox();
  const points = element.waypoints ?? [
    { x: element.x!, y: element.y! },
    { x: element.x! + element.width!, y: element.y! + element.height! },
  ];
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min(Math.max(scale, 1), outer.width / (right - left + 80), outer.height / (bottom - top + 80));
  // A canvas that takes no space yet has no middle.
  if (!(zoom > 0 && Number.isFinite(zoom))) return;
  const [width, height] = [outer.width / zoom, outer.height / zoom];
  canvas.viewbox({ x: (left + right - width) / 2, y: (top + bottom - height) / 2, width, height });
}
