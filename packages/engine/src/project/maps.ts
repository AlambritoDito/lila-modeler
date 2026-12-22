/**
 * Maps of a repository (RM-02, `docs/MAPS_FORMAT.md`): the drawn macroprocess map, one JSON file
 * each at `maps/<id>.json` of a version 3 repository. This module is the map half — the types, the
 * reader with the file-level checks of § 8.1, the canonical writer of § 2.5 and the palette of
 * § 2.6 — and stays free of any container: `lila.ts` and `project-fs/projectIO.ts` read and write
 * the files.
 *
 * **Member order.** § 2.5 asks that the fields a build does not know keep their order whatever
 * their names, on the map, on each node, on each link and inside `target`. A plain object cannot:
 * it moves integer-like keys (`"10"`, `"2"`) to the front, and assigning `__proto__` sets the
 * prototype (#762). So the order of those members is taken from the TEXT by a small tokenizer
 * (`members`, `elements`), never from an object `JSON.parse` built, and they are held as an ordered
 * list of `[name, json]` (`MapFields`), each value as its JSON source text. `JSON.parse` is used for
 * whole-file validation and for each known member's value on its own. The value of an unknown
 * member and a faulty item (§ 4) are kept as source text and written back by re-indenting that
 * text token by token (`reindent`): their members keep their order at every depth, and a value
 * nested deeper than `JSON.stringify` can recurse is still carried and written.
 *
 * **Size.** No writer emits a map file its reader would refuse (§ 2.1): `serializeMap` writes the
 * two-space layout of § 2.5 when it fits in `MAP_FILE_BYTES`, else the same members in the same
 * order without insignificant whitespace (compact: no indentation, no final newline), and when even that
 * does not fit it throws `LILA-MAP-LIMIT` naming the map, before anything is written. Its work is
 * bounded: a layout stops as soon as its output passes the bound.
 *
 * **Unchanged maps cost nothing.** A map read from bytes (`readMapBytes`) or written to bytes
 * (`mapFileBytes`) is remembered with them, by identity (`WeakMap`): saving that same object again
 * returns those bytes without parsing or printing. A copy of it (across IPC, from storage) is
 * compared with the map its original bytes hold, parsed once per bytes object.
 */
import { isCatalogId, newCatalogId } from './catalog.js';
import { ProjectFormatError } from './document.js';
import type { ProjectDocument } from './types.js';
import { asVersion3 } from './upgrade.js';

/** A map file is at most this many bytes (RM-02 § 2.1). */
export const MAP_FILE_BYTES = 2_097_152;
/** At most this many nodes and links in one map (RM-02 § 2.1). */
export const MAP_NODES = 2000;
export const MAP_LINKS = 4000;
/** Every coordinate is within ±this, every width and height at most this (RM-02 § 2.1). */
export const MAP_COORDINATE = 1_000_000;

/**
 * Members a build does not know, in the order the file had them (RM-02 § 2.5): each name with its
 * value as JSON text (`JSON.parse(json)` gives the value).
 */
export type MapFields = readonly (readonly [name: string, json: string])[];

/**
 * What a node stands for. A `process` node: exactly one of `process` and `map` (RM-02 § 2.3). An
 * `object` node: the `type` and the id of a catalog object (RM-07 § 3), which is never copied.
 */
export type MapTarget =
  | { readonly process: string; readonly unknownFields?: MapFields }
  | { readonly map: string; readonly unknownFields?: MapFields }
  | { readonly type: string; readonly object: string; readonly unknownFields?: MapFields };

export interface MapWaypoint {
  readonly x: number;
  readonly y: number;
  readonly unknownFields?: MapFields;
}

export type MapNodeKind = 'group' | 'process' | 'label' | 'object';

/**
 * One node (RM-02 § 2.2). A field that belongs to another kind (`target` on a group, `color` on a
 * label) is kept, ignored, in `unknownFields`; a writer still puts it in its table position.
 */
export interface MapNode {
  readonly id: string;
  readonly kind: MapNodeKind;
  readonly name?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly parent?: string;
  /** Every kind but `label`: a palette token (§ 2.6), unknown tokens included. */
  readonly color?: string;
  /** `group`: `management`, `core`, `support`, or any other value, kept and treated as absent. */
  readonly category?: string;
  /** `process` and `object`: absent, a placeholder. */
  readonly target?: MapTarget;
  readonly unknownFields?: MapFields;
}

/** One link (RM-02 § 2.4). */
export interface MapLink {
  readonly id: string;
  readonly kind: 'flow';
  readonly from: string;
  readonly to: string;
  readonly name?: string;
  readonly waypoints?: readonly MapWaypoint[];
  readonly unknownFields?: MapFields;
}

/**
 * A node or link with a fault (RM-02 § 4: a missing or mistyped field, an unknown `kind`, a
 * `target` without exactly one member, an id that repeats an earlier one): kept in its place as its
 * source text, never drawn, and written back unchanged. `id` is its `id` when that is a string.
 */
export interface MapFaultyItem {
  readonly faulty: true;
  readonly id?: string;
  readonly source: string;
}

/** One map (RM-02 § 2.1). `nodes` and `links` hold the faulty items in place. */
export interface MapDocument {
  readonly formatVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** What the map is of (RM-07 § 2), unknown texts included; absent: a process map. One that is not text is in `unknownFields`. */
  readonly kind?: string;
  readonly revision: number;
  readonly nodes: readonly (MapNode | MapFaultyItem)[];
  readonly links: readonly (MapLink | MapFaultyItem)[];
  readonly unknownFields?: MapFields;
}

/** `true` for an item a reader kept because of a fault (RM-02 § 4): never drawn, written back as is. */
export function isFaultyMapItem(item: MapNode | MapLink | MapFaultyItem): item is MapFaultyItem {
  return (item as { faulty?: unknown }).faulty === true;
}

/**
 * `map` as a map of `kind`, or as a process map (`undefined`: no such field, RM-07 § 2). A `kind`
 * that was not text, kept in `unknownFields`, is replaced: a map never has the field twice.
 */
export function withMapKind(map: MapDocument, kind: string | undefined): MapDocument {
  const { kind: _kind, unknownFields, ...rest } = map;
  const fields = (unknownFields ?? []).filter(([name]) => name !== 'kind');
  return { ...rest, ...(kind !== undefined ? { kind } : {}), ...(fields.length > 0 ? { unknownFields: fields } : {}) };
}

/** @internal `map` with the `kind` set on it, if any was (`undefined` included), as its only one. */
export function withOneKind(map: MapDocument): MapDocument {
  return Object.hasOwn(map, 'kind') ? withMapKind(map, map.kind) : map;
}

/** @internal The `kind` of `map` as JSON text, one that is not text included; `undefined` for a process map. */
export function mapKindJson(map: MapDocument): string | undefined {
  if (map.kind !== undefined) return JSON.stringify(map.kind);
  const other = (map.unknownFields ?? []).filter(([name]) => name === 'kind').at(-1);
  return other && withoutSpace(other[1]);
}

/** A new map id, `map-<12 of [0-9a-z]>` (RM-02 § 3). */
export function newMapId(): string {
  return newCatalogId('map');
}

/** A new node or link id, `node-<12…>` or `link-<12…>` (RM-02 § 3). */
export function newMapItemId(kind: 'node' | 'link'): string {
  return newCatalogId(kind);
}

/** One palette entry (RM-02 § 2.6). */
export interface MapPaletteEntry {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeDark: string;
  readonly text: string;
}

export type MapColorToken = 'blue' | 'green' | 'yellow' | 'orange' | 'red' | 'purple' | 'teal' | 'grey';

const entry = (fill: string, stroke: string, strokeDark: string): MapPaletteEntry => Object.freeze({ fill, stroke, strokeDark, text: stroke });

/**
 * The colour tokens of RM-02 § 2.6, in its order. Without a prototype: `MAP_PALETTE[token]` of a
 * token read from a file (`constructor`) is the entry or `undefined`, never an inherited member.
 */
export const MAP_PALETTE: Readonly<Record<MapColorToken, MapPaletteEntry>> = Object.freeze(
  Object.assign(Object.create(null) as Record<MapColorToken, MapPaletteEntry>, {
    blue: entry('#BBDEFB', '#0D4372', '#64B5F6'),
    green: entry('#C8E6C9', '#205022', '#81C784'),
    yellow: entry('#FFF59D', '#5F4B00', '#FFF176'),
    orange: entry('#FFE0B2', '#6B3C00', '#FFB74D'),
    red: entry('#FFCDD2', '#831311', '#E57373'),
    purple: entry('#E1BEE7', '#5B176D', '#CE93D8'),
    teal: entry('#B2DFDB', '#004D40', '#4DB6AC'),
    grey: entry('#E0E0E0', '#424242', '#BDBDBD'),
  }),
);

// -- Validation of the in-memory shape (also what the reader checks each item against) ----------

const KINDS: readonly string[] = ['group', 'process', 'label', 'object'];
const MAP_FIELDS = ['formatVersion', 'id', 'name', 'description', 'kind', 'revision', 'nodes', 'links'] as const;
const NODE_FIELDS = ['id', 'kind', 'name', 'x', 'y', 'width', 'height', 'parent', 'color', 'category', 'target'] as const;
const LINK_FIELDS = ['id', 'kind', 'from', 'to', 'name', 'waypoints'] as const;
/** The node fields that belong to some kinds only (RM-02 § 2.2); every other one belongs to all. */
const KIND_OF_FIELD: Readonly<Record<string, readonly string[]>> = { color: ['group', 'process', 'object'], category: ['group'], target: ['process', 'object'] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === 'string';

function isJson(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function isFields(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((f) => Array.isArray(f) && f.length === 2 && typeof f[0] === 'string' && isJson(f[1])));
}

function belongs(field: string, kind: string): boolean {
  return !Object.hasOwn(KIND_OF_FIELD, field) || (KIND_OF_FIELD[field] as readonly string[]).includes(kind);
}

function isTarget(value: unknown, kind: string): boolean {
  if (!isPlainObject(value) || !isFields(value.unknownFields)) return false;
  if (kind === 'object') return typeof value.type === 'string' && typeof value.object === 'string';
  const process = Object.hasOwn(value, 'process') && value.process !== undefined;
  const map = Object.hasOwn(value, 'map') && value.map !== undefined;
  return process !== map && typeof (process ? value.process : value.map) === 'string';
}

function isNode(value: unknown): boolean {
  if (!isPlainObject(value) || !isCatalogId(value.id) || typeof value.kind !== 'string' || !KINDS.includes(value.kind)) return false;
  const kind = value.kind;
  const name = value.name;
  if (kind === 'label' ? typeof name !== 'string' || name.trim() === '' : !isOptionalString(name)) return false;
  if (!isFinite(value.x) || !isFinite(value.y) || !isFinite(value.width) || !isFinite(value.height)) return false;
  if (value.width <= 0 || value.height <= 0) return false;
  if (!isOptionalString(value.parent)) return false;
  if (belongs('color', kind) && !isOptionalString(value.color)) return false;
  if (belongs('category', kind) && !isOptionalString(value.category)) return false;
  if (belongs('target', kind) && value.target !== undefined && !isTarget(value.target, kind)) return false;
  return isFields(value.unknownFields);
}

function isWaypoint(value: unknown): boolean {
  return isPlainObject(value) && isFinite(value.x) && isFinite(value.y) && isFields(value.unknownFields);
}

function isLink(value: unknown): boolean {
  if (!isPlainObject(value) || !isCatalogId(value.id) || value.kind !== 'flow') return false;
  if (typeof value.from !== 'string' || typeof value.to !== 'string' || !isOptionalString(value.name)) return false;
  if (value.waypoints !== undefined && !(Array.isArray(value.waypoints) && value.waypoints.every(isWaypoint))) return false;
  return isFields(value.unknownFields);
}

function isFaulty(value: unknown): boolean {
  return isPlainObject(value) && value.faulty === true && isJson(value.source) && isOptionalString(value.id);
}

const outside = (value: unknown): boolean => typeof value === 'number' && !(Math.abs(value) <= MAP_COORDINATE);
const tooLarge = (value: unknown): boolean => typeof value === 'number' && !(value <= MAP_COORDINATE);

/** `true` when a coordinate or a size of `nodes` or `links` (objects, as read or held) is beyond RM-02 § 2.1. */
function beyondBounds(nodes: readonly unknown[], links: readonly unknown[]): boolean {
  for (const node of nodes) {
    if (!isPlainObject(node)) continue;
    const at = (field: string): unknown => (Object.hasOwn(node, field) ? node[field] : undefined);
    if (outside(at('x')) || outside(at('y')) || tooLarge(at('width')) || tooLarge(at('height'))) return true;
  }
  for (const link of links) {
    if (!isPlainObject(link) || !Object.hasOwn(link, 'waypoints') || !Array.isArray(link.waypoints)) continue;
    for (const point of link.waypoints as unknown[]) {
      if (isPlainObject(point) && ((Object.hasOwn(point, 'x') && outside(point.x)) || (Object.hasOwn(point, 'y') && outside(point.y)))) return true;
    }
  }
  return false;
}

/**
 * `true` when `value` is a map as a document holds it (`ProjectDocument.maps`): the fields of RM-02
 * § 2.1 within its bounds, every node and link valid or a faulty item. What `readProjectDocument`
 * and the folder writer check.
 */
export function isMapDocument(value: unknown): value is MapDocument {
  if (!isPlainObject(value) || value.formatVersion !== 1 || !isCatalogId(value.id)) return false;
  if (typeof value.name !== 'string' || value.name.trim() === '' || !isOptionalString(value.description) || !isOptionalString(value.kind)) return false;
  if (!isPositiveInteger(value.revision) || !Array.isArray(value.nodes) || !Array.isArray(value.links)) return false;
  if (value.nodes.length > MAP_NODES || value.links.length > MAP_LINKS || !isFields(value.unknownFields)) return false;
  if (!value.nodes.every((n) => isFaulty(n) || isNode(n)) || !value.links.every((l) => isFaulty(l) || isLink(l))) return false;
  return !beyondBounds(value.nodes.filter((n) => !isFaulty(n)), value.links.filter((l) => !isFaulty(l)));
}

// -- The tokenizer: member order from the text --------------------------------------------------

interface Span {
  readonly start: number;
  readonly end: number;
}
interface Member extends Span {
  readonly name: string;
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

function skipSpace(text: string, at: number): number {
  let i = at;
  for (;;) {
    const c = text.charCodeAt(i);
    if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return i;
    i++;
  }
}

/** The end (exclusive) of the string token starting at `at`. */
function skipString(text: string, at: number): number {
  let i = at + 1;
  for (;;) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) return i + 1;
    i += c === BACKSLASH ? 2 : 1;
  }
}

/** The end (exclusive) of the value starting at `at`, in text `JSON.parse` already accepted. Iterative: no depth limit. */
function skipValue(text: string, at: number): number {
  const first = text[at];
  if (first === '"') return skipString(text, at);
  if (first === '{' || first === '[') {
    let depth = 0;
    let i = at;
    for (;;) {
      const c = text[i];
      if (c === '"') {
        i = skipString(text, i);
        continue;
      }
      if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
  }
  let i = at;
  while (i < text.length && !',}] \t\n\r'.includes(text[i] as string)) i++;
  return i;
}

/** The members of the object starting at `at` (`{`), in text order, duplicates included. */
function members(text: string, at: number): Member[] {
  const out: Member[] = [];
  let i = skipSpace(text, at + 1);
  if (text[i] === '}') return out;
  for (;;) {
    const keyEnd = skipString(text, i);
    const name = JSON.parse(text.slice(i, keyEnd)) as string;
    const start = skipSpace(text, skipSpace(text, keyEnd) + 1);
    const end = skipValue(text, start);
    out.push({ name, start, end });
    i = skipSpace(text, end);
    if (text[i] === '}') return out;
    i = skipSpace(text, i + 1);
  }
}

/** The elements of the array starting at `at` (`[`). */
function elements(text: string, at: number): Span[] {
  const out: Span[] = [];
  let i = skipSpace(text, at + 1);
  if (text[i] === ']') return out;
  for (;;) {
    const end = skipValue(text, i);
    out.push({ start: i, end });
    i = skipSpace(text, end);
    if (text[i] === ']') return out;
    i = skipSpace(text, i + 1);
  }
}

const valueOf = (text: string, span: Span): unknown => JSON.parse(text.slice(span.start, span.end));

interface Parts {
  /** The known members, the last one of each name (as `JSON.parse` keeps it). */
  readonly known: Map<string, Member>;
  /** The other members, in text order. */
  readonly unknown: Member[];
}

/** The members of the object at `span`, split into known and unknown; `null` when it is not an object. */
function split(text: string, span: Span, known: (name: string) => boolean): Parts | null {
  if (text[span.start] !== '{') return null;
  const parts: Parts = { known: new Map(), unknown: [] };
  for (const member of members(text, span.start)) {
    if (known(member.name)) parts.known.set(member.name, member);
    else parts.unknown.push(member);
  }
  return parts;
}

/** `value` with `fields` (members in text order) as its `unknownFields`, when there are any. */
function withFields<T extends object>(text: string, value: T, fields: readonly Member[]): T {
  if (fields.length === 0) return value;
  return { ...value, unknownFields: fields.map((m): [string, string] => [m.name, text.slice(m.start, m.end)]) };
}

/** The value of known member `name`, parsed; `undefined` when absent. */
function known(text: string, parts: Parts, name: string): unknown {
  const member = parts.known.get(name);
  return member === undefined ? undefined : valueOf(text, member);
}

/** An object of the known fields of `fields` that are present, in table order. */
function pick(parts: Parts, fields: readonly string[], convert: (name: string, member: Member) => unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of fields) {
    const member = parts.known.get(name);
    if (member !== undefined) out[name] = convert(name, member);
  }
  return out;
}

function readTarget(text: string, span: Span, kind: string): MapTarget | null {
  if (kind === 'object') {
    const parts = split(text, span, (name) => name === 'type' || name === 'object');
    if (parts === null) return null;
    const type = known(text, parts, 'type');
    const object = known(text, parts, 'object');
    return typeof type === 'string' && typeof object === 'string' ? withFields(text, { type, object }, parts.unknown) : null;
  }
  const parts = split(text, span, (name) => name === 'process' || name === 'map');
  if (parts === null || parts.known.size !== 1) return null;
  const process = known(text, parts, 'process');
  const map = known(text, parts, 'map');
  if (typeof process === 'string') return withFields(text, { process }, parts.unknown);
  if (typeof map === 'string') return withFields(text, { map }, parts.unknown);
  return null;
}

function readWaypoints(text: string, span: Span): MapWaypoint[] | null {
  if (text[span.start] !== '[') return null;
  const out: MapWaypoint[] = [];
  for (const point of elements(text, span.start)) {
    const parts = split(text, point, (name) => name === 'x' || name === 'y');
    if (parts === null) return null;
    out.push(withFields(text, { x: known(text, parts, 'x'), y: known(text, parts, 'y') } as MapWaypoint, parts.unknown));
  }
  return out;
}

function faulty(text: string, span: Span): MapFaultyItem {
  const source = text.slice(span.start, span.end);
  let id: unknown;
  if (text[span.start] === '{') {
    const last = members(text, span.start).filter((m) => m.name === 'id').at(-1);
    if (last !== undefined) id = valueOf(text, last);
  }
  return { faulty: true, ...(typeof id === 'string' ? { id } : {}), source };
}

function readNode(text: string, span: Span): MapNode | MapFaultyItem {
  const parts = split(text, span, (name) => (NODE_FIELDS as readonly string[]).includes(name));
  const kind = parts === null ? undefined : known(text, parts, 'kind');
  if (parts === null || typeof kind !== 'string' || !KINDS.includes(kind)) return faulty(text, span);
  let bad = false;
  const node = pick(parts, NODE_FIELDS.filter((name) => belongs(name, kind)), (name, member) => {
    if (name !== 'target') return valueOf(text, member);
    const target = readTarget(text, member, kind);
    bad ||= target === null;
    return target;
  });
  // A field of another kind is kept and ignored (§ 2.2): it travels with the unknown ones, in text order.
  const other = [...parts.known.values()].filter((member) => !belongs(member.name, kind));
  const candidate = withFields(text, node, [...other, ...parts.unknown].sort((a, b) => a.start - b.start));
  return !bad && isNode(candidate) ? (candidate as unknown as MapNode) : faulty(text, span);
}

function readLink(text: string, span: Span): MapLink | MapFaultyItem {
  const parts = split(text, span, (name) => (LINK_FIELDS as readonly string[]).includes(name));
  if (parts === null) return faulty(text, span);
  let bad = false;
  const link = pick(parts, LINK_FIELDS, (name, member) => {
    if (name !== 'waypoints') return valueOf(text, member);
    const points = readWaypoints(text, member);
    bad ||= points === null;
    return points;
  });
  const candidate = withFields(text, link, parts.unknown);
  return !bad && isLink(candidate) ? (candidate as unknown as MapLink) : faulty(text, span);
}

/** The UTF-8 length of `text`, or more than `limit` once it is known to be. */
function utf8Length(text: string, limit: number): number {
  if (text.length > limit) return text.length;
  if (text.length * 3 <= limit) return text.length;
  let bytes = 0;
  for (let i = 0; i < text.length && bytes <= limit; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Reads the text of the map file `maps/<id>.json` (RM-02 § 4): the map, or why it is excluded —
 * the first row of RM-02 § 8.1 that applies, with its exact text. A fault inside a node or a link
 * does not exclude the map: the item is kept in place as a `MapFaultyItem`.
 */
export function readMap(id: string, text: string): { readonly map: MapDocument } | { readonly problem: string } {
  return readSized(id, text, () => utf8Length(text, MAP_FILE_BYTES));
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();
/** The map each bytes object holds (`null`: none), as read or written by this process. */
const heldBy = new WeakMap<Uint8Array, MapDocument | null>();
/** The bytes each map object was read from or written as. */
const bytesOf = new WeakMap<MapDocument, Uint8Array>();

/**
 * `readMap` of the file's bytes: the size of § 8.1 is the file's size, whatever its encoding. A map
 * read is remembered with `bytes` (see "Unchanged maps cost nothing").
 */
export function readMapBytes(id: string, bytes: Uint8Array): { readonly map: MapDocument } | { readonly problem: string } {
  const read = readSized(id, bytes.length > MAP_FILE_BYTES ? '' : decoder.decode(bytes), () => bytes.length);
  heldBy.set(bytes, 'map' in read ? read.map : null);
  if ('map' in read) bytesOf.set(read.map, bytes);
  return read;
}

function readSized(id: string, text: string, size: () => number): { readonly map: MapDocument } | { readonly problem: string } {
  const excluded = (why: string): { readonly problem: string } => ({ problem: `${why} Not loaded; kept as is.` });
  if (!isCatalogId(id)) return excluded('the file name is not a map id (a-z, 0-9, -).');
  if (size() > MAP_FILE_BYTES) return excluded(`larger than ${MAP_FILE_BYTES} bytes.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return excluded('the content is not a JSON object.');
  }
  if (!isPlainObject(parsed)) return excluded('the content is not a JSON object.');
  const field = (name: string): unknown => (Object.hasOwn(parsed as object, name) ? (parsed as Record<string, unknown>)[name] : undefined);
  const formatVersion = field('formatVersion');
  if (!isPositiveInteger(formatVersion)) return excluded('"formatVersion" must be a positive integer.');
  if (formatVersion > 1) return excluded(`map format version ${formatVersion}; this version understands 1.`);
  if (!isCatalogId(field('id'))) return excluded('"id" must match ^[a-z0-9][a-z0-9-]{0,63}$.');
  const name = field('name');
  if (typeof name !== 'string' || name.trim() === '') return excluded('"name" must be a non-empty string.');
  const description = field('description');
  if (description !== undefined && typeof description !== 'string') return excluded('"description" must be a string.');
  if (!isPositiveInteger(field('revision'))) return excluded('"revision" must be a positive integer.');
  const nodes = field('nodes');
  const links = field('links');
  if (!Array.isArray(nodes)) return excluded('"nodes" must be an array.');
  if (!Array.isArray(links)) return excluded('"links" must be an array.');
  if (nodes.length > MAP_NODES) return excluded(`more than ${MAP_NODES} nodes.`);
  if (links.length > MAP_LINKS) return excluded(`more than ${MAP_LINKS} links.`);
  if (beyondBounds(nodes, links)) return excluded(`a coordinate or size is outside the limits (${MAP_COORDINATE}).`);
  if (field('id') !== id) return excluded('"id" must equal the file name.');

  // A `kind` that is not text is an unknown field (RM-07 § 2): it excludes nothing.
  const kind = field('kind');
  const parts = split(text, { start: skipSpace(text, 0), end: text.length }, (member) =>
    (MAP_FIELDS as readonly string[]).includes(member) && (member !== 'kind' || typeof kind === 'string'))!;
  // Nodes and links share one namespace (§ 3): an id that repeats an earlier one is a fault, the first wins.
  const seen = new Set<string>();
  const once = <T extends MapNode | MapLink | MapFaultyItem>(item: T, span: Span): T | MapFaultyItem => {
    const itemId = item.id;
    if (itemId === undefined) return item;
    if (seen.has(itemId)) return isFaultyMapItem(item) ? item : faulty(text, span);
    seen.add(itemId);
    return item;
  };
  const list = (member: string): Span[] => elements(text, parts.known.get(member)!.start);
  const map: MapDocument = {
    formatVersion: 1,
    id,
    name,
    ...(description !== undefined ? { description } : {}),
    ...(typeof kind === 'string' ? { kind } : {}),
    revision: field('revision') as number,
    nodes: list('nodes').map((span) => once(readNode(text, span), span)),
    links: list('links').map((span) => once(readLink(text, span), span)),
  };
  return { map: withFields(text, map, parts.unknown) };
}

// -- The canonical writer (§ 2.5) ----------------------------------------------------------------

/** The layout being written: two-space (§ 2.5) or compact. */
let compact = false;
/** Characters the layout may still emit: past it the output is surely over `MAP_FILE_BYTES`. */
let room = 0;
const OVER = new Error('over the map file bound');

function emit(text: string): string {
  room -= text.length;
  if (room < 0) throw OVER;
  return text;
}

const newline = (indent: number): string => (compact ? '' : `\n${' '.repeat(indent)}`);
const colon = (): string => (compact ? ':' : ': ');

/** A known field's value (a string or a number) as `JSON.stringify` writes it. */
const value = (v: unknown): Printer => () => emit(JSON.stringify(v));

type Printer = (indent: number) => string;

function object(entries: readonly (readonly [string, Printer])[], indent: number): string {
  if (entries.length === 0) return emit('{}');
  let out = emit('{');
  entries.forEach(([name, print], k) => {
    out += emit(`${k > 0 ? ',' : ''}${newline(indent + 2)}${JSON.stringify(name)}${colon()}`) + print(indent + 2);
  });
  return out + emit(`${newline(indent)}}`);
}

function array(items: readonly Printer[], indent: number): string {
  if (items.length === 0) return emit('[]');
  let out = emit('[');
  items.forEach((print, k) => {
    out += emit(`${k > 0 ? ',' : ''}${newline(indent + 2)}`) + print(indent + 2);
  });
  return out + emit(`${newline(indent)}]`);
}

/**
 * `source`, valid JSON, laid out as `JSON.stringify(…, null, 2)` would at `indent` (or compactly),
 * token by token: members keep their order and every string and number its exact text. Iterative,
 * and bounded by `room`.
 */
function reindent(source: string, indent: number): string {
  if (compact) return emit(withoutSpace(source));
  const parts: string[] = [];
  let depth = 0;
  let i = skipSpace(source, 0);
  while (i < source.length) {
    const c = source[i] as string;
    if (c === '{' || c === '[') {
      const next = skipSpace(source, i + 1);
      if (source[next] === (c === '{' ? '}' : ']')) {
        parts.push(emit(c === '{' ? '{}' : '[]'));
        i = next + 1;
      } else {
        depth++;
        parts.push(emit(c + newline(indent + 2 * depth)));
        i = next;
      }
    } else if (c === '}' || c === ']') {
      depth--;
      parts.push(emit(newline(indent + 2 * depth) + c));
      i++;
    } else if (c === ',') {
      parts.push(emit(`,${newline(indent + 2 * depth)}`));
      i = skipSpace(source, i + 1);
    } else if (c === ':') {
      parts.push(emit(colon()));
      i = skipSpace(source, i + 1);
    } else {
      const end = skipValue(source, i);
      parts.push(emit(source.slice(i, end)));
      i = end;
    }
    i = skipSpace(source, i);
  }
  return parts.join('');
}

/** `source`, valid JSON, without its insignificant whitespace: one pass, no tokens. */
function withoutSpace(source: string): string {
  let out = '';
  let from = 0;
  let inString = false;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) {
      out += source.slice(from, i);
      from = i + 1;
    }
  }
  return out + source.slice(from);
}

const json = (text: string): Printer => (indent) => reindent(text, indent);
const coordinate = (v: number): Printer => () => emit(JSON.stringify(Math.round(v) + 0));
const size = (v: number): Printer => () => emit(JSON.stringify(Math.max(1, Math.round(v))));

/** The members of an object: the known ones in table order (from `own`, or else from `fields`), then the other `fields` in order. */
function entriesOf(known: readonly string[], own: (name: string) => Printer | undefined, fields: MapFields | undefined): [string, Printer][] {
  const out: [string, Printer][] = [];
  const rest = [...(fields ?? [])];
  for (const name of known) {
    const print = own(name);
    if (print !== undefined) {
      out.push([name, print]);
      continue;
    }
    // A field of another kind, kept in `unknownFields`, still goes to its table position.
    const at = rest.findIndex(([field]) => field === name);
    if (at >= 0) out.push([name, json(rest.splice(at, 1)[0]![1])]);
  }
  for (const [name, text] of rest) out.push([name, json(text)]);
  return out;
}

function printTarget(target: MapTarget, kind: MapNodeKind): Printer {
  return (indent) => object(entriesOf(kind === 'object' ? ['type', 'object'] : ['process', 'map'], (name) => {
    const v = (target as Record<string, unknown>)[name];
    return Object.hasOwn(target, name) && typeof v === 'string' ? value(v) : undefined;
  }, target.unknownFields), indent);
}

function printNode(node: MapNode): Printer {
  return (indent) => object(entriesOf(NODE_FIELDS, (name) => {
    if (!belongs(name, node.kind)) return undefined;
    const v = (node as unknown as Record<string, unknown>)[name];
    if (v === undefined || !Object.hasOwn(node, name)) return undefined;
    if (name === 'x' || name === 'y') return coordinate(v as number);
    if (name === 'width' || name === 'height') return size(v as number);
    return name === 'target' ? printTarget(v as MapTarget, node.kind) : value(v);
  }, node.unknownFields), indent);
}

function printWaypoint(point: MapWaypoint): Printer {
  return (indent) => object(entriesOf(['x', 'y'], (name) => coordinate(name === 'x' ? point.x : point.y), point.unknownFields), indent);
}

function printLink(link: MapLink): Printer {
  return (indent) => object(entriesOf(LINK_FIELDS, (name) => {
    const v = (link as unknown as Record<string, unknown>)[name];
    if (v === undefined || !Object.hasOwn(link, name)) return undefined;
    return name === 'waypoints' ? (i) => array((v as readonly MapWaypoint[]).map(printWaypoint), i) : value(v);
  }, link.unknownFields), indent);
}

function printItem<T extends MapNode | MapLink>(print: (item: T) => Printer): (item: T | MapFaultyItem) => Printer {
  return (item) => (isFaultyMapItem(item) ? (indent) => reindent(item.source, indent) : print(item));
}

function printMap(given: MapDocument): string {
  const map = withOneKind(given);
  // A `kind` that is not text goes after the known fields, as any unknown one (RM-07 § 2).
  const fields = map.kind === undefined ? MAP_FIELDS.filter((name) => name !== 'kind') : MAP_FIELDS;
  const text = object(entriesOf(fields, (name) => {
    if (name === 'nodes') return (indent) => array(map.nodes.map(printItem(printNode)), indent);
    if (name === 'links') return (indent) => array(map.links.map(printItem(printLink)), indent);
    const v = (map as unknown as Record<string, unknown>)[name];
    return v === undefined || !Object.hasOwn(map, name) ? undefined : value(v);
  }, map.unknownFields), 0);
  return compact ? text : text + emit('\n');
}

/**
 * The text a writer puts in `maps/<id>.json` for `map` (RM-02 § 2.5): two-space JSON with a final
 * newline, the known fields first in table order, the unknown ones after them in their order,
 * every coordinate rounded with `Math.round` (a size that would round to 0 is 1), and each faulty
 * item written back as it was read. When that layout would pass `MAP_FILE_BYTES`, the same members
 * in the same order without any insignificant whitespace, final newline included (§ 2.1: a writer never produces a file its reader refuses);
 * when even that would, `ProjectFormatError` `LILA-MAP-LIMIT`.
 */
export function serializeMap(map: MapDocument): string {
  for (const flat of [false, true]) {
    compact = flat;
    room = MAP_FILE_BYTES;
    try {
      const text = printMap(map);
      if (utf8Length(text, MAP_FILE_BYTES) <= MAP_FILE_BYTES) return text;
    } catch (error) {
      if (error !== OVER) throw error;
    } finally {
      compact = false;
    }
  }
  throw new ProjectFormatError(
    'LILA-MAP-LIMIT',
    `maps/${map.id}.json would be larger than ${MAP_FILE_BYTES} bytes even written compactly (RM-02 § 2.1); nothing was written.`,
  );
}

/** Equal values: plain data, any member order. Maps nest a few levels (unknown values are text). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * `true` when `original`, the bytes a map file holds, holds `map` (RM-02 § 2.5: an unchanged map is
 * written with its bytes). Cheap for the map read from or written as those bytes; otherwise
 * `original` is parsed once (remembered) and compared member by member.
 */
export function sameMapBytes(original: Uint8Array, map: MapDocument): boolean {
  const own = bytesOf.get(map);
  if (own !== undefined && sameBytes(own, original)) return true;
  let held = heldBy.get(original);
  if (held === undefined) {
    const read = readMapBytes(map.id, original);
    held = 'map' in read ? read.map : null;
  }
  return held === map || (held !== null && same(held, map));
}

/**
 * The bytes to write for `map`: the bytes it was read from or last written as, or `original`,
 * when they hold it; else `serializeMap` (which may throw `LILA-MAP-LIMIT`), remembered.
 */
export function mapFileBytes(map: MapDocument, original?: Uint8Array): Uint8Array {
  const own = bytesOf.get(map);
  if (own !== undefined) return own;
  if (original !== undefined && sameMapBytes(original, map)) return original;
  const bytes = encoder.encode(serializeMap(map));
  heldBy.set(bytes, map);
  bytesOf.set(map, bytes);
  return bytes;
}

/** Map order (RM-02 § 1.1 lists by name; the document holds them by id). */
export function compareMaps(a: Pick<MapDocument, 'id'>, b: Pick<MapDocument, 'id'>): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * `document` with its maps replaced by `maps`, sorted by id. A non-empty list makes it version 3
 * (`asVersion3`, RM-02 § 1.2); an empty one keeps the version it had.
 */
export function withMaps(document: ProjectDocument, maps: readonly MapDocument[]): ProjectDocument {
  if (maps.length > 0) return asVersion3({ ...document, maps: [...maps].sort(compareMaps) });
  const { maps: _maps, ...rest } = document;
  return rest;
}
