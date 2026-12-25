/**
 * `renderMapSvg` (RM-02 § 11): a map drawn as a standalone SVG string, with no DOM, as `renderSvg`
 * draws a BPMN diagram. It applies §§ 2.2–2.6 literally through `map-geometry.ts`: square
 * rectangles in paint order, links after every node along the path of § 2.4, names resolved from
 * targets and unresolved targets drawn broken, text wrapped with `renderSvg`'s estimate. A node
 * that stands for a catalog object is the box of a process node with its type at the top (RM-07 § 3).
 * Given the relations of the map, it draws them above the nodes and below the links, says on an
 * object box how many processes use it (and, for a product or a data entity, make it) and, below everything, how many relations are left out
 * (RM-07 §§ 4.2–4.5).
 */
import { textWidth, wrapText } from '../bpmn/render-svg.js';
import { messages, type Locale } from '../messages/index.js';
import { escapeXml } from '../xlsx.js';
import { printedName } from './insights-persons.js';
import { linkPath, mapGeometry, mapOf, type MapPoint, type shownName as modelName } from './map-geometry.js';
import { MAP_OBJECT_TYPES, MAP_RELATIONS, type MapRelationRow } from './map-registry.js';
import { mapMadeBy, mapUsedBy, type MapRelation, type MapRelations } from './map-relations.js';
import { MAP_PALETTE, type MapColorToken, type MapNode, type MapPaletteEntry } from './maps.js';
import type { ProjectDocument } from './types.js';

export interface RenderMapSvgOptions {
  /** `paper` (default): white fill, black stroke and text for uncoloured nodes. `theme`: `colors`. */
  readonly look?: 'paper' | 'theme';
  /** The canvas the map is drawn on (§ 2.6): picks the palette's stroke. Default `light`. */
  readonly canvas?: 'light' | 'dark';
  /** The theme's resolved `diagram.fill`, `diagram.stroke` and `diagram.label`, for `look: 'theme'`. */
  readonly colors?: { readonly fill: string; readonly stroke: string; readonly label: string };
  /** The language of the words the engine writes (RM-07 §§ 3, 4.4, 4.5). Default `en`. */
  readonly locale?: Locale;
  /** `mapRelations(document, mapId, usage)`; without it no relation and no number of uses is drawn. */
  readonly relations?: MapRelations;
  /** The rows `relations` was derived from, `MAP_RELATIONS` by default: they say how a line looks. */
  readonly rows?: Readonly<Record<string, MapRelationRow>>;
}

const FONT = 'Archivo, Helvetica, Arial, sans-serif';
const FONT_SIZE = 12;
const LINE_HEIGHT = FONT_SIZE * 1.2;
/** The type line of an object box, and the height from which a box has it (RM-07 § 3). */
const SMALL_SIZE = 10;
const SMALL_FROM = 56;
/** Space around the drawn nodes and waypoints. */
const MARGIN = 20;
/** How far a loop goes out of its box, and how far each further row's line moves (RM-07 § 4.3). */
const LOOP = 16;
const NEXT_ROW = 8;
const LINES = { dashed: { dash: '8 4', open: false }, dotted: { dash: '2 4', open: true } } as const;
/** Where a group's name and a type line start, from the left and top edges of the box. */
const INSET = 8;
const PAPER = { fill: '#FFFFFF', stroke: '#000000', label: '#000000' };

/** A stored value as it is: readers never round (§ 2.2). `-0` is written `0`. */
const exact = (value: number): string => String(value + 0);
/** A computed value: at most two decimals. */
const n = (value: number): string => exact(Math.round(value * 100) / 100);

function paletteOf(node: MapNode): MapPaletteEntry | undefined {
  const token = node.kind === 'label' ? undefined : node.color;
  return token !== undefined && Object.hasOwn(MAP_PALETTE, token) ? MAP_PALETTE[token as MapColorToken] : undefined;
}

/** `<text>` lines from `top`, each anchored at `x`. */
function textLines(lines: readonly string[], x: number, top: number, colour: string, middle: boolean, size = FONT_SIZE): string {
  if (lines.length === 0) return '';
  const left = n(x);
  const tspan = (line: string, i: number): string => `<tspan x="${left}" y="${n(top + i * size * 1.2 + size * 0.9)}">${escapeXml(line)}</tspan>`;
  // In blocks: two million small strings alive at once cost more to collect than to write (#1186).
  let tspans = '';
  for (let from = 0; from < lines.length; from += 1000) {
    tspans += lines.slice(from, from + 1000).map((line, i) => tspan(line, from + i)).join('');
  }
  return `<text font-family="${FONT}" font-size="${size}" fill="${escapeXml(colour)}"${middle ? ' text-anchor="middle"' : ''}>${tspans}</text>`;
}

const wrap = (text: string, width: number): string[] => (text.trim() === '' ? [] : wrapText(text, Math.max(width, FONT_SIZE), FONT_SIZE));

/** The point halfway along a polyline. */
function middleOf(points: readonly MapPoint[]): MapPoint {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.sqrt((points[i]!.x - points[i - 1]!.x) ** 2 + (points[i]!.y - points[i - 1]!.y) ** 2);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    if (length > 0 && left <= length) return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length };
    left -= length;
  }
  return points[points.length - 1]!;
}

/** An arrowhead with its tip on `tip`, along the segment from `from`; filled, or `open`. */
function arrowhead(from: MapPoint, tip: MapPoint, colour: string, open = false): string {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const length = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const back = { x: tip.x - ux * 10, y: tip.y - uy * 10 };
  const side = (k: number): string => `${n(back.x - uy * 4 * k)},${n(back.y + ux * 4 * k)}`;
  if (open) return `<polyline points="${side(1)} ${n(tip.x)},${n(tip.y)} ${side(-1)}" fill="none" stroke="${colour}" stroke-width="1.5" stroke-linejoin="round"/>`;
  return `<polygon points="${n(tip.x)},${n(tip.y)} ${side(1)} ${side(-1)}" fill="${colour}" stroke="${colour}" stroke-width="1" stroke-linejoin="round"/>`;
}

/**
 * One `<g data-map-relation>` per line (RM-07 § 4.3), in the order of the list. A relation and its
 * opposite of the same row are one line with two heads; the line of each further row between the
 * same two nodes is moved sideways; a thing related to itself is a loop at the right edge.
 */
function relationLines(
  relations: readonly MapRelation[],
  nodes: ReadonlyMap<string, MapNode>,
  rows: Readonly<Record<string, MapRelationRow>>,
  ink: string,
  colour: string,
  extend: (x: number, y: number, width?: number, height?: number) => void,
): string[] {
  const order = new Map([...nodes.keys()].map((id, i) => [id, i]));
  const keyOf = (relation: string, from: string, to: string): string => JSON.stringify([relation, from, to]);
  const listed = new Map(relations.map((r) => [keyOf(r.relation, r.from, r.to), r]));
  const done = new Set<MapRelation>();
  /** The lines already drawn between two nodes: one per row. */
  const drawn = new Map<string, number>();
  const out: string[] = [];

  /** The labels of `relation`, their widest line centred on `x` or, without `middle`, starting there. */
  const labels = (relation: MapRelation, at: MapPoint, middle: boolean): string => {
    if (relation.labels === undefined) return '';
    const more = relation.moreLabels === undefined ? '' : ` +${relation.moreLabels}`;
    const lines = wrap(`${relation.labels.join(', ')}${more}`, 160);
    if (lines.length === 0) return '';
    const width = Math.max(...lines.map((line) => textWidth(line, FONT_SIZE)));
    const height = lines.length * LINE_HEIGHT;
    // As the name of a link, just above its point; beside a loop, level with it.
    const top = middle ? at.y - 4 - height : at.y - height / 2;
    extend(middle ? at.x - width / 2 : at.x, top, width, height);
    return textLines(lines, at.x, top, colour, middle);
  };
  const third = (a: MapPoint, b: MapPoint): MapPoint => ({ x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 });

  for (const relation of relations) {
    const row = Object.hasOwn(rows, relation.relation) ? rows[relation.relation] : undefined;
    const from = nodes.get(relation.from);
    const to = nodes.get(relation.to);
    if (done.has(relation) || row === undefined || from === undefined || to === undefined) continue;
    const loop = from === to;
    const path = loop ? undefined : linkPath(from, to, []);
    if (path !== undefined && !('points' in path)) continue;
    const back = loop ? undefined : listed.get(keyOf(relation.relation, relation.to, relation.from));
    if (back !== undefined) done.add(back);
    const pair = JSON.stringify([relation.from, relation.to].sort());
    const moved = (drawn.get(pair) ?? 0) * NEXT_ROW;
    drawn.set(pair, (drawn.get(pair) ?? 0) + 1);

    let points: readonly MapPoint[];
    if (path === undefined) {
      const right = from.x + from.width;
      const far = right + LOOP + moved;
      const upper = from.y + from.height / 3;
      const lower = from.y + (2 * from.height) / 3;
      points = [{ x: right, y: upper }, { x: far, y: upper }, { x: far, y: lower }, { x: right, y: lower }];
    } else {
      const [s, e] = [path.points[0]!, path.points[1]!];
      // To the right as seen from the node that comes first in `nodes` (the y axis points down).
      const sign = order.get(from.id)! < order.get(to.id)! ? 1 : -1;
      const length = Math.sqrt((e.x - s.x) ** 2 + (e.y - s.y) ** 2) || 1;
      const dx = (-(e.y - s.y) / length) * sign * moved;
      const dy = ((e.x - s.x) / length) * sign * moved;
      points = [{ x: s.x + dx, y: s.y + dy }, { x: e.x + dx, y: e.y + dy }];
    }
    for (const p of points) extend(p.x, p.y);

    const { dash, open } = LINES[row.line];
    const first = points[0]!;
    const last = points[points.length - 1]!;
    let marks = arrowhead(points[points.length - 2]!, last, ink, open);
    if (back !== undefined) marks += arrowhead(last, first, ink, open);
    let text: string;
    if (loop) text = labels(relation, { x: points[1]!.x + 4, y: from.y + from.height / 2 }, false);
    else text = labels(relation, third(first, last), true) + (back === undefined ? '' : labels(back, third(last, first), true));
    const line = `<polyline points="${points.map((p) => `${n(p.x)},${n(p.y)}`).join(' ')}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-dasharray="${dash}" stroke-linejoin="round"/>`;
    const ends = `data-from="${escapeXml(from.id)}" data-to="${escapeXml(to.id)}"${back === undefined ? '' : ' data-both="true"'}`;
    out.push(`<g data-map-relation="${escapeXml(relation.relation)}" ${ends}>${line}${marks}${text}</g>`);
  }
  return out;
}

/**
 * The `<g data-map-relation>` of each line of `relations`, as `renderMapSvg` draws them with the same
 * `options`; `nodes` in array order. The app's canvas draws its layer of relations with it.
 */
export function mapRelationLines(relations: readonly MapRelation[], nodes: ReadonlyMap<string, MapNode>, options: RenderMapSvgOptions = {}): string[] {
  const base = options.look === 'theme' && options.colors !== undefined ? options.colors : PAPER;
  return relationLines(relations, nodes, options.rows ?? MAP_RELATIONS, escapeXml(base.stroke), base.label, () => {});
}

/**
 * The `<g data-map-node>` of `node`, showing `shown` (`printedName`), as `renderMapSvg` draws it
 * with the same `options`. The app's canvas draws its object boxes with it (RM-07 § 3).
 */
export function mapNodeSvg(node: MapNode, shown: ReturnType<typeof modelName>, options: RenderMapSvgOptions = {}): string {
  const base = options.look === 'theme' && options.colors !== undefined ? options.colors : PAPER;
  const locale = options.locale ?? 'en';
  const box = `x="${exact(node.x)}" y="${exact(node.y)}" width="${exact(node.width)}" height="${exact(node.height)}"`;
  const id = escapeXml(node.id);
  if (node.kind === 'label') {
    const text = textLines(wrap(node.name ?? '', node.width), node.x, node.y, base.label, false);
    return `<g data-map-node="${id}"><rect ${box} fill="none" stroke="none"/>${text}</g>`;
  }
  const palette = paletteOf(node);
  const fill = palette?.fill ?? base.fill;
  const stroke = palette === undefined ? base.stroke : options.canvas === 'dark' ? palette.strokeDark : palette.stroke;
  const label = palette?.text ?? base.label;
  let text: string;
  if (node.kind === 'group') {
    text = textLines(wrap(shown.name, node.width - 2 * INSET), node.x + INSET, node.y + INSET, label, false);
  } else {
    // The broken marker (§ 8.2): a dashed border and a "!" before the name.
    const lines = wrap(shown.broken ? `! ${shown.name}` : shown.name, node.width - 2 * INSET);
    let type = '';
    // Only a type of the registry has a word; a placeholder says no type.
    const row = node.kind === 'object' && shown.target?.kind === 'object' ? MAP_OBJECT_TYPES[shown.target.type] : undefined;
    if (row !== undefined && node.height >= SMALL_FROM) {
      type = textLines([row.names[locale]], node.x + INSET, node.y + INSET, label, false, SMALL_SIZE);
    }
    text = type + textLines(lines, node.x + node.width / 2, node.y + (node.height - lines.length * LINE_HEIGHT) / 2, label, true);
    // How many processes use the object (and make it: RM-08 § 8), at the bottom of a box that has a type line (§ 4.4).
    const counted = type !== '' && options.relations !== undefined && shown.target?.kind === 'object' ? shown.target : undefined;
    const uses = counted && mapUsedBy(options.relations!, counted.type, counted.id);
    if (uses !== undefined) {
      const made = mapMadeBy(options.relations!, counted!.type, counted!.id);
      const C = messages(locale).cli;
      const { partial } = options.relations!;
      const words = made === undefined ? C.mapUsedBy(uses, partial) : C.mapMadeAndUsedBy(made, uses, partial);
      const under = wrapText(words, Math.max(node.width - 2 * INSET, SMALL_SIZE), SMALL_SIZE);
      text += textLines(under, node.x + INSET, node.y + node.height - INSET - under.length * SMALL_SIZE * 1.2, label, false, SMALL_SIZE);
    }
  }
  const dash = shown.broken ? ' stroke-dasharray="6 4"' : '';
  return `<g data-map-node="${id}"><rect ${box} fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="2"${dash}/>${text}</g>`;
}

/**
 * The map `mapId` of `document` as SVG. Throws `MapError` `LILA-NO-MAP` when `document` has no
 * loaded map with that id (an excluded map included).
 */
export function renderMapSvg(document: ProjectDocument, mapId: string, options: RenderMapSvgOptions = {}): string {
  const map = mapOf(document, mapId);
  const geometry = mapGeometry(map);
  const theme = options.look === 'theme';
  const base = theme && options.colors !== undefined ? options.colors : PAPER;
  const locale = options.locale ?? 'en';
  const shownName = printedName(document, locale);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const extend = (x: number, y: number, width = 0, height = 0): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  };

  const body: string[] = [];
  for (const node of geometry.paintOrder) {
    extend(node.x, node.y, node.width, node.height);
    body.push(mapNodeSvg(node, shownName(node), options));
  }

  const ink = escapeXml(base.stroke);
  if (options.relations !== undefined) {
    body.push(...relationLines(options.relations.relations, geometry.nodes, options.rows ?? MAP_RELATIONS, ink, base.label, extend));
  }
  for (const { link, path } of geometry.links) {
    if (!('points' in path)) continue;
    const points = path.points;
    for (const p of points) extend(p.x, p.y);
    const polyline = `<polyline points="${points.map((p) => `${n(p.x)},${n(p.y)}`).join(' ')}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linejoin="round"/>`;
    const head = arrowhead(points[points.length - 2]!, points[points.length - 1]!, ink);
    let name = '';
    if (link.name !== undefined) {
      const middle = middleOf(points);
      const lines = wrap(link.name, 160);
      // The name sits just above the middle of the line.
      name = textLines(lines, middle.x, middle.y - 4 - lines.length * LINE_HEIGHT, base.label, true);
    }
    body.push(`<g data-map-link="${escapeXml(link.id)}">${polyline}${head}${name}</g>`);
  }

  if (minX === Infinity) minX = minY = maxX = maxY = 0;
  // Never silent (§ 4.5): below everything else, and inside the viewBox.
  if ((options.relations?.notListed ?? 0) > 0) {
    const words = messages(locale).cli.mapRelationsLeftOut(options.relations!.notListed);
    const top = maxY + INSET;
    body.push(textLines([words], minX, top, base.label, false));
    extend(minX, top, textWidth(words, FONT_SIZE), LINE_HEIGHT);
  }
  const x = minX - MARGIN;
  const y = minY - MARGIN;
  const width = maxX - minX + 2 * MARGIN;
  const height = maxY - minY + 2 * MARGIN;
  const viewBox = `${n(x)} ${n(y)} ${n(width)} ${n(height)}`;
  const paper = theme ? '' : `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" fill="#FFFFFF"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="${viewBox}">${paper}${body.join('')}</svg>`;
}
