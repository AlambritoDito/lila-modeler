/**
 * A diagram as the items and fields a comparison sees (RM-09, `docs/VERSIONS.md` §§ 6.1-6.4): one
 * text in, no comparison. Internal: `compare-models.ts` puts two of them side by side.
 *
 * It reads with the engine's BPMN reader and watches it, because the tree alone no longer has the
 * order of the file, the namespaces in scope nor the ids references were written with. What it
 * watches is a flat list in file order, so nothing here recurses, however deep the file nests.
 */
import { messages, type Locale } from '../messages/index.js';
import { relationOf } from '../project/usage.js';
import { REF_KINDS, type CatalogReference } from './annotate.js';
import { sanitizeXmlIds, unescapeXml } from './ids.js';
import { BpmnModdle, type ModdleElement } from './moddle.js';
import { LILA_MODDLE } from './moddle-extensions.js';

/** Why a side of a comparison cannot be read (§ 6.1); `content-missing` is of a version, not of a text. */
export type UnreadableReason = 'content-missing' | 'not-xml' | 'no-definitions' | 'too-deep';

/** The text of a reason in the caller's language; the CLI and the app write it after the name of the side. */
export function unreadableText(reason: UnreadableReason, locale: Locale = 'en'): string {
  const C = messages(locale).cli;
  const texts: Record<UnreadableReason, () => string> = {
    'content-missing': C.unreadableContentMissing,
    'not-xml': C.unreadableNotXml,
    'no-definitions': C.unreadableNoDefinitions,
    'too-deep': C.unreadableTooDeep,
  };
  return texts[reason]();
}

export type Json = string | number | boolean | readonly Json[] | { readonly [key: string]: Json };

/** The fields of § 6.3, in their order. */
const FIELDS = ['type', 'name', 'documentation', 'parent', 'lane', 'source', 'target', 'references', 'attributes', 'properties', 'order', 'extensions'] as const;

/** One `(field, path) -> value` of an item or of `file`. */
export interface Entry {
  readonly field: (typeof FIELDS)[number];
  readonly path?: string;
  readonly value: Json;
}

export interface ModelItem {
  readonly id: string;
  readonly type: string;
  readonly name?: string;
  /** The id of the item that contains it; absent directly under `bpmn:definitions`. */
  readonly parent?: string;
  /** In the order of the fields, and then of the paths by code unit; `type`, `name` and `parent` included. */
  readonly entries: readonly Entry[];
}

/** The four orders the simulator uses (§ 6.3, "Order"), as they are in the file: owner id to ids. */
export interface Orders {
  readonly outgoing: ReadonlyMap<string, readonly string[]>;
  readonly boundaryEvents: ReadonlyMap<string, readonly string[]>;
  readonly startEvents: ReadonlyMap<string, readonly string[]>;
  readonly processes: readonly string[];
}

export type ModelItems =
  | { readonly reason: Exclude<UnreadableReason, 'content-missing'> }
  | {
      /** In file order. */
      readonly items: readonly ModelItem[];
      readonly file: readonly Entry[];
      readonly orders: Orders;
      /** By item id: the shapes and edges that name it, in file order over every diagram. */
      readonly drawings: ReadonlyMap<string, readonly Drawing[]>;
      /** The messages about what the reader left out. */
      readonly lost: readonly string[];
    };

/** What a shape or an edge says of each aspect of § 6.4, as JSON text. */
export interface Drawing {
  readonly position: string;
  readonly size: string;
  readonly route: string;
  readonly label: string;
  readonly appearance: string;
}

/** The defaults of § 6.3 that the reader does not declare. A subtype takes those of its type. */
const UNDECLARED_DEFAULTS: readonly (readonly [type: string, attribute: string, value: string | boolean])[] = [
  ['bpmn:Process', 'isExecutable', false],
  ['bpmn:Process', 'isClosed', false],
  ['bpmn:Process', 'processType', 'None'],
  ['bpmn:Collaboration', 'isClosed', false],
  ['bpmn:Association', 'associationDirection', 'None'],
  ['bpmn:ItemDefinition', 'itemKind', 'Information'],
  ['bpmn:Transaction', 'method', '##Compensate'],
  ['bpmn:ServiceTask', 'implementation', '##WebService'],
  ['bpmn:SendTask', 'implementation', '##WebService'],
  ['bpmn:ReceiveTask', 'implementation', '##WebService'],
  ['bpmn:UserTask', 'implementation', '##unspecified'],
  ['bpmn:BusinessRuleTask', 'implementation', '##unspecified'],
  ['bpmn:GlobalUserTask', 'implementation', '##unspecified'],
  ['bpmn:GlobalBusinessRuleTask', 'implementation', '##unspecified'],
];

/** Content nested deeper than this is `too-deep` (§ 6.1). */
const MAX_DEPTH = 200;

/** Elements with these types, and a flow node, artifact, participant... are items (§ 6.2). */
const ITEM_TYPES = ['bpmn:FlowElement', 'bpmn:Artifact', 'bpmn:Participant', 'bpmn:MessageFlow', 'bpmn:Lane'];
const CONNECTIONS = ['bpmn:SequenceFlow', 'bpmn:MessageFlow', 'bpmn:Association'];
/** Not compared on `bpmn:definitions` (§ 6.2). */
const DEFINITIONS_IGNORED = new Set(['exporter', 'exporterVersion', 'targetNamespace', 'expressionLanguage', 'typeLanguage']);

/** `lila:SystemRef` is the reference of kind `systemRef`, and so on; the relations are those of the usage index. */
const REFERENCE_KINDS = new Map<string, CatalogReference['kind']>([
  ['lila:Responsibility', 'responsibility'],
  ['lilasipoc:Supplier', 'supplier'],
  ['lilasipoc:Customer', 'customer'],
  ...REF_KINDS.map((kind) => [`lila:${kind[0]!.toUpperCase()}${kind.slice(1)}`, kind] as const),
]);

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
/** Marks an attribute written with a prefix that the reader would strip, see `keepPrefixes`. */
const WRITTEN = 'lila-written:';

/** A start tag as moddle-xml hands it to its handlers. */
interface XmlNode {
  readonly name: string;
  readonly originalName: string;
  readonly attributes: Readonly<Record<string, string>>;
  /** saxen's namespace matrix: written prefix (`xmlns` for the default) to the prefix it reads as. */
  readonly ns: Readonly<Record<string, string>>;
}

interface Handler {
  element?: ModdleElement;
  handleNode(node: XmlNode): Handler;
  handleChild?(node: XmlNode): Handler;
  getPropertyForNode?(node: XmlNode): { ns: { name: string; localName: string }; isMany?: boolean };
}

const NO_PREFIXED: ReadonlyMap<string, string> = new Map();

/** One element as read, in file order: a parent is before its children. */
interface Rec {
  readonly el: ModdleElement;
  readonly node: XmlNode;
  /** `{<IRI>}<name>` of an element of another namespace, from how it is written; `''` for the others. */
  readonly foreignName: string;
  /** The namespace of each attribute written with a prefix, by the name the reader gave it. */
  readonly prefixed: ReadonlyMap<string, string>;
  readonly parent: Rec | undefined;
  /** The property of the parent that holds it; `''` inside an element of another namespace. */
  readonly property: string;
  readonly children: Rec[];
  role: 'file' | 'item' | 'content' | 'skipped';
  /** Of content: its value and how many elements it has one inside another, itself included. */
  value?: Json;
  depth: number;
}

type Turn = (text: string) => string;

/** By code unit, as `Array.prototype.sort` does without a comparator. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const sorted = (entries: Iterable<readonly [string, Json]>): Json => Object.fromEntries([...entries].sort((a, b) => byCode(a[0], b[0])));

/** What `map` holds for `key`, made and set first when it holds nothing. */
function held<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = make()));
  return value;
}

const is = (rec: Rec, type: string): boolean => (rec.el as unknown as { $instanceOf?: (type: string) => boolean }).$instanceOf?.(type) === true;

const isForeign = (el: ModdleElement): boolean => el.$descriptor?.isGeneric === true;

/**
 * An attribute written `p:x`, where `p` names the namespace that is also the default one, loses its
 * prefix in the reader and would read as `x`. Such a prefix is renamed to one of a namespace of
 * its own, which `iriOf` takes off again. Every other file is left as it is.
 */
function keepPrefixes(xml: string, known: ReadonlySet<string>): string {
  const defaults = new Set<string>();
  for (const [, double, single] of xml.matchAll(/\sxmlns\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) defaults.add((double ?? single)!);
  if (defaults.size === 0) return xml;
  const twins = new Set<string>();
  for (const [, prefix, double, single] of xml.matchAll(/\sxmlns:([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const iri = (double ?? single)!;
    if (defaults.has(iri) && !known.has(iri)) twins.add(prefix!);
  }
  if (twins.size === 0) return xml;
  const rename = (tag: string): string =>
    tag.replace(/(\s)([^\s=/>]+)(\s*=\s*)("[^"]*"|'[^']*')/g, (whole, space: string, name: string, equals: string, value: string) => {
      const [prefix, local] = name.split(':') as [string, string | undefined];
      if (local === undefined) return whole;
      if (prefix === 'xmlns') {
        if (!twins.has(local)) return whole;
        return `${whole} xmlns:${local}.lila=${value[0]}${WRITTEN}${value.slice(1)}`;
      }
      return twins.has(prefix) ? `${space}${prefix}.lila:${local}${equals}${value}` : whole;
    });
  return mapTags(xml, rename);
}

/** What holds text that is not markup, and how each one ends. */
const OPAQUE = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>']] as const;

/**
 * `xml` with each tag replaced by what `change` makes of it. It finds them as the reader's parser
 * does and in one pass: at the first thing that never ends, the rest is left as it is, so no text
 * makes it look for that end again. A regular expression would, from every opener.
 */
function mapTags(xml: string, change: (tag: string) => string): string {
  const parts: string[] = [];
  const stop = /["'>]/g;
  let done = 0;
  for (let start = xml.indexOf('<'), next = 0; start >= 0; start = xml.indexOf('<', next)) {
    const opaque = OPAQUE.find(([open]) => xml.startsWith(open, start));
    if (opaque !== undefined) {
      const end = xml.indexOf(opaque[1], start);
      if (end < 0) break;
      next = end + opaque[1].length;
      continue;
    }
    // To the `>` that is not inside a quoted value.
    let end = -1;
    for (stop.lastIndex = start + 1; ; ) {
      const found = stop.exec(xml);
      if (found === null) break;
      if (found[0] === '>') {
        end = found.index;
        break;
      }
      const quote = xml.indexOf(found[0], found.index + 1);
      if (quote >= 0) stop.lastIndex = quote + 1;
    }
    if (end < 0) break;
    next = end + 1;
    // `<!DOCTYPE` and the like have no attributes.
    if (xml[start + 1] === '!') continue;
    parts.push(xml.slice(done, start), change(xml.slice(start, next)));
    done = next;
  }
  parts.push(xml.slice(done));
  return parts.join('');
}

/**
 * The namespaces in scope, kept as a stack of declarations and undone on leaving an element: a
 * chain of scopes would cost its length on every lookup, and files nest thousands of elements deep.
 */
class Namespaces {
  /** By written prefix (`''`, the default) and by the prefix the reader uses; the last one holds. */
  private readonly written = new Map<string, string[]>();
  private readonly read = new Map<string, string[]>();
  private readonly open: { readonly rec: Rec; readonly undo: string[][] }[] = [];

  /** Declarations of the whole document, which no element undoes. */
  preset(prefix: string, iri: string): void {
    this.written.set(prefix, [iri]);
    this.read.set(prefix, [iri]);
  }

  /** The namespaces of the element of `node`, a child of `parent`, which `rec` is built from. */
  enter(node: XmlNode, parent: Rec | undefined, generic: boolean, rec: (foreignName: string, prefixed: ReadonlyMap<string, string>) => Rec): Rec {
    // Elements come in file order: whatever is open below the parent has ended.
    while (this.open.length > 0 && this.open.at(-1)!.rec !== parent) for (const list of this.open.pop()!.undo) list.pop();

    const undo: string[][] = [];
    const declare = (map: Map<string, string[]>, key: string, iri: string): void => {
      const list = held(map, key, () => []);
      list.push(iri);
      undo.push(list);
    };
    for (const name in node.attributes) {
      if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
      const prefix = name.slice(6);
      declare(this.written, prefix, node.attributes[name]!);
      declare(this.read, node.ns[prefix || 'xmlns']!, node.attributes[name]!);
    }

    let prefixed: Map<string, string> | undefined;
    for (const name in node.attributes) {
      const colon = name.indexOf(':');
      if (colon < 0 || name.startsWith('xmlns:')) continue;
      const iri = this.read.get(name.slice(0, colon))?.at(-1) ?? '';
      (prefixed ??= new Map()).set(name, iri.startsWith(WRITTEN) ? iri.slice(WRITTEN.length) : iri);
    }
    let foreignName = '';
    if (generic) {
      const [first, second] = node.originalName.split(':') as [string, string | undefined];
      const [prefix, local] = second === undefined ? ['', first] : [first, second];
      foreignName = `{${this.written.get(prefix)?.at(-1) ?? ''}}${local}`;
    }
    const entered = rec(foreignName, prefixed ?? NO_PREFIXED);
    this.open.push({ rec: entered, undo });
    return entered;
  }
}

/** The reader over `xml`, with every element it takes, in file order. */
async function read(xml: string): Promise<{ records: Rec[]; references: Map<ModdleElement, Map<string, string[]>>; lost: string[] }> {
  const records: Rec[] = [];
  const namespaces = new Namespaces();

  const record = (element: ModdleElement, node: XmlNode, parent: Rec | undefined, property: string): Rec => {
    const rec = namespaces.enter(node, parent, isForeign(element), (foreignName, prefixed) => ({
      el: element, node, foreignName, prefixed, parent, property, children: [], role: 'content', depth: 1,
    }));
    parent?.children.push(rec);
    records.push(rec);
    return rec;
  };

  /** A child that BPMN allows once, written again: the reader keeps one and says nothing. */
  const repeated: string[] = [];

  /** Watches the children of the element that `handler` reads, the one of `rec`. */
  const watch = (handler: Handler, rec: Rec): void => {
    const child = handler.handleChild!;
    const once = new Set<string>();
    handler.handleChild = function (this: Handler, node) {
      // Throws for an element the reader drops: nothing of it is recorded.
      const next = child.call(this, node);
      const element = next.element;
      const property = this.getPropertyForNode?.(node);
      if (property !== undefined && property.isMany !== true) {
        if (once.has(property.ns.name)) repeated.push(`repeated element <${property.ns.name}> in <${rec.el.$type}>`);
        once.add(property.ns.name);
      }
      // A text child answers with its parent, a reference with no element: neither is an element.
      if (element !== undefined && element !== this.element && element.$type !== undefined) {
        watch(next, record(element, node, rec, property?.ns.localName ?? ''));
      }
      return next;
    };
  };

  const moddle = BpmnModdle(LILA_MODDLE, {
    observe: (rootHandler) => {
      const root = rootHandler as Handler;
      const handleNode = root.handleNode;
      root.handleNode = function (this: Handler, node) {
        const first = this.element === undefined;
        try {
          return handleNode.call(this, node);
        } finally {
          // Also when the reader keeps the root and drops what is in it (a reserved id).
          if (first && this.element !== undefined) watch(this, record(this.element, node, undefined, ''));
        }
      };
    },
  });

  const packages = moddle.getPackages();
  for (const { prefix, uri } of [...packages, { prefix: 'xsi', uri: XSI }, { prefix: 'xml', uri: 'http://www.w3.org/XML/1998/namespace' }]) {
    namespaces.preset(prefix, uri);
  }

  const kept = keepPrefixes(xml, new Set(packages.map((pkg) => pkg.uri)));
  const result = await moddle.fromXML(kept);

  const references = new Map<ModdleElement, Map<string, string[]>>();
  for (const { element, property, id } of result.references) {
    if (id === '') continue;
    held(held(references, element, () => new Map<string, string[]>()), property.slice(property.indexOf(':') + 1), () => []).push(id);
  }
  // The other two warnings leave nothing out: a reference keeps its id and an attribute is kept.
  const lost = result.warnings
    .map((warning) => warning.message)
    .filter((message) => !/^(unresolved reference|unknown attribute|unsupported document encoding) </.test(message))
    // The messages name what was read: the prefixes `keepPrefixes` made up are taken off again.
    .map((message) => (kept === xml ? message : message.replace(/<([^<>\s:]*)\.lila:/g, '<$1:')));
  return { records, references, lost: [...lost, ...repeated] };
}

/** The namespace and local name of an attribute; the namespace is `''` without a prefix. */
function iriOf(name: string, rec: Rec): [iri: string, local: string] {
  const colon = name.indexOf(':');
  return colon < 0 ? ['', name] : [rec.prefixed.get(name) ?? '', name.slice(colon + 1)];
}

/** The attributes of `rec` that no descriptor declares, as `@{<IRI>}<name>` or `@<name>`. */
function* foreignAttributes(rec: Rec, turn: Turn): Generator<[key: string, value: string]> {
  const known = isForeign(rec.el) ? undefined : rec.el.$descriptor!.propertiesByName;
  for (const [name, value] of Object.entries(rec.node.attributes)) {
    if (name === 'xmlns' || name.startsWith('xmlns:') || (known !== undefined && Object.hasOwn(known, name))) continue;
    const [iri, local] = iriOf(name, rec);
    // `xsi:type` of a BPMN element is its type, which `$type` says; `id` is left out of content.
    if (known !== undefined ? iri === XSI && local === 'type' : name === 'id') continue;
    yield [name.includes(':') ? `@{${iri}}${local}` : `@${local}`, turn(value)];
  }
}

/** As moddle types the text of an attribute. */
function typed(type: string, text: string): string | number | boolean {
  if (type === 'Boolean') return text === 'true';
  if (type === 'Integer') return Number.parseInt(text, 10);
  return type === 'Real' ? Number.parseFloat(text) : text;
}

interface Property {
  readonly name: string;
  readonly type: string;
  readonly isAttr?: boolean;
  readonly isMany?: boolean;
  readonly isReference?: boolean;
  readonly isVirtual?: boolean;
  readonly default?: unknown;
}

/**
 * What a BPMN or Lila element holds, by property: attributes that are not their default, references
 * as written, texts and child elements. `children` are the ones to take; `id`, `incoming` and
 * `outgoing` are never here.
 */
function propertiesOf(rec: Rec, children: readonly Rec[], references: Map<ModdleElement, Map<string, string[]>>, turn: Turn): Map<string, Json> {
  const { el, node } = rec;
  const out = new Map<string, Json>();
  const descriptor = el.$descriptor as unknown as { properties: readonly Property[]; propertiesByName: Readonly<Record<string, Property>> };

  for (const [name, text] of Object.entries(node.attributes)) {
    if (!Object.hasOwn(descriptor.propertiesByName, name)) continue;
    const property = descriptor.propertiesByName[name]!;
    if (property.isReference || (property.name === 'id' && el.$type !== 'lila:AttributeDefinition')) continue;
    // Typed here from the text: the reader has typed a number that may be a rewritten id.
    const value = typed(property.type, turn(text));
    const fallback =
      property.default ?? UNDECLARED_DEFAULTS.find(([type, attribute]) => attribute === property.name && is(rec, type))?.[2];
    if (value !== fallback) out.set(property.name, value);
  }

  const written = references.get(el);
  const own = el as unknown as Record<string, unknown>;
  for (const property of descriptor.properties) {
    if (property.name === 'incoming' || property.name === 'outgoing' || property.isVirtual) continue;
    if (property.isReference) {
      const ids = written?.get(property.name)?.map(turn);
      // A single reference written twice keeps the last, as the reader does.
      if (ids !== undefined) out.set(property.name, property.isMany ? ids : ids.at(-1)!);
    } else if (!property.isAttr && Object.hasOwn(own, property.name)) {
      // A text written as a child element (`bpmn:script`) or as the body; elements come below.
      const value = own[property.name];
      if (typeof value === 'string') out.set(property.name, turn(value));
      else if (Array.isArray(value) && typeof value[0] === 'string') out.set(property.name, (value as string[]).map(turn));
    }
  }

  const grouped = new Map<string, Rec[]>();
  for (const child of children) held(grouped, child.property, () => []).push(child);
  for (const [name, list] of grouped) {
    // A single-valued property written twice keeps the last, as the reader does.
    out.set(name, descriptor.propertiesByName[name]?.isMany ? list.map((child) => child.value!) : list.at(-1)!.value!);
  }
  return out;
}

/** The content value of `rec`, whose content children already have theirs, and its depth. */
function valueOf(rec: Rec, references: Map<ModdleElement, Map<string, string[]>>, turn: Turn): void {
  const { el } = rec;
  let children = rec.children;
  // A lane with an id of an item's lane set is a row of its own, not part of the lane set.
  if (el.$type === 'bpmn:LaneSet') children = children.filter((child) => child.role !== 'item');
  const deepest = children.reduce((depth, child) => Math.max(depth, child.depth), 0);
  // `bpmn:extensionElements` is written as the list of what it holds, not as an element.
  const wrapper = el.$type === 'bpmn:ExtensionElements';
  rec.depth = wrapper ? deepest : deepest + 1;
  // Past the limit the answer is `too-deep`: no value is built.
  if (rec.depth > MAX_DEPTH) return;

  if (isForeign(el)) {
    const out = new Map<string, Json>([['$name', rec.foreignName], ...foreignAttributes(rec, turn)]);
    const body = (el as unknown as { $body?: string }).$body;
    if (body !== undefined && body.trim() !== '') out.set('$body', turn(body));
    if (children.length > 0) out.set('$children', children.map((child) => child.value!));
    rec.value = sorted(out);
  } else if (wrapper) {
    rec.value = children.map((child) => child.value!);
  } else {
    const extensions = children.filter((child) => child.property === 'extensionElements');
    const out = propertiesOf(rec, children.filter((child) => child.property !== 'extensionElements'), references, turn);
    const held = extensions.at(-1)?.value as Json[] | undefined;
    if (held !== undefined && held.length > 0) out.set('extensionElements', held);
    for (const [key, value] of foreignAttributes(rec, turn)) out.set(key, value);
    for (const [key, value] of out) if (Array.isArray(value) && value.length === 0) out.delete(key);
    out.set('$type', el.$type);
    rec.value = sorted(out);
  }
}

/** Says what each element is (§ 6.2). Parents come first, so one pass does. */
function assignRoles(records: readonly Rec[]): void {
  for (const rec of records) {
    const { parent } = rec;
    const id = (rec.el as { id?: unknown }).id;
    const hasId = typeof id === 'string' && id !== '' && !isForeign(rec.el);
    if (parent === undefined) rec.role = 'file';
    else if (parent.role === 'skipped') rec.role = 'skipped';
    // The diagram interchange is the visual side (§ 6.4): no item and no field comes from it.
    else if (parent.role === 'file') rec.role = rec.property === 'diagrams' ? 'skipped' : rec.property === 'rootElements' && hasId ? 'item' : 'content';
    else if (parent.role === 'item') rec.role = hasId && ITEM_TYPES.some((type) => is(rec, type)) ? 'item' : 'content';
    // A lane of a lane set that hangs from an item.
    else if (parent.el.$type === 'bpmn:LaneSet' && parent.parent?.role === 'item') rec.role = hasId && is(rec, 'bpmn:Lane') ? 'item' : 'content';
    else rec.role = 'content';
  }
}

/** The ids of the innermost lanes that list each element (§ 6.3, `lane`). */
function lanesOf(items: readonly Rec[], references: Map<ModdleElement, Map<string, string[]>>, turn: Turn): Map<string, string[]> {
  // Items are in file order, so the lanes inside a lane are the ones right after it: `[at, end]`.
  const lanes = items.filter((rec) => is(rec, 'bpmn:Lane'));
  const at = new Map(lanes.map((lane, index) => [lane, index]));
  const end = lanes.map((_, index) => index);
  for (let index = lanes.length - 1; index >= 0; index--) {
    // The nearest item above: through the lane set, which is content.
    let above = lanes[index]!.parent;
    while (above !== undefined && above.role !== 'item') above = above.parent;
    const outer = above === undefined ? undefined : at.get(above);
    if (outer !== undefined) end[outer] = Math.max(end[outer]!, end[index]!);
  }

  const listed = new Map<string, number[]>();
  lanes.forEach((lane, index) => {
    for (const id of new Set(references.get(lane.el)?.get('flowNodeRef')?.map(turn))) held(listed, id, () => []).push(index);
  });
  return new Map(
    [...listed].map(([id, list]) => [
      id,
      // A lane holds a listed one exactly when the next one listed is inside it.
      list
        .filter((index, position) => (list[position + 1] ?? Infinity) > end[index]!)
        .map((index) => turn(lanes[index]!.el.id))
        .sort(),
    ]),
  );
}

/** The entries of an item or of `bpmn:definitions`, but for `parent` and `lane`, and its depth. */
function entriesOf(rec: Rec, references: Map<ModdleElement, Map<string, string[]>>, turn: Turn): { entries: Entry[]; depth: number } {
  const entries: Entry[] = [];
  const add = (field: Entry['field'], value: Json, path?: string): void => {
    entries.push({ field, ...(path === undefined ? {} : { path }), value });
  };
  const content = rec.children.filter((child) => child.role === 'content');
  const wrappers = content.filter((child) => child.property === 'extensionElements');
  const wrapper = wrappers.at(-1);
  const properties = propertiesOf(rec, content.filter((child) => child.property !== 'extensionElements' && child.property !== 'documentation'), references, turn);
  let depth = 0;
  const value = (child: Rec): Json => {
    depth = Math.max(depth, child.depth);
    return child.value!;
  };
  for (const child of content) if (child !== wrapper && child.property !== 'extensionElements') depth = Math.max(depth, child.depth);

  const take = (name: string, field: Entry['field']): void => {
    const found = properties.get(name);
    properties.delete(name);
    if (found !== undefined && found !== '') add(field, found);
  };
  if (rec.role === 'item') add('type', rec.el.$type);
  else for (const name of DEFINITIONS_IGNORED) properties.delete(name);
  take('name', 'name');

  const documentation = content.filter((child) => child.property === 'documentation');
  if (documentation.length > 0) {
    add(
      'documentation',
      documentation.map((child) => {
        // An element with nothing but its text is that text.
        const found = value(child) as { readonly [key: string]: Json } | undefined;
        if (found === undefined) return '';
        return Object.keys(found).every((key) => key === '$type' || key === 'text') ? (found['text'] ?? '') : found;
      }),
    );
  }

  if (CONNECTIONS.some((type) => is(rec, type))) {
    take('sourceRef', 'source');
    take('targetRef', 'target');
  }
  // A lane that is an item says it through the `lane` of each element.
  if (rec.role === 'item' && is(rec, 'bpmn:Lane')) properties.delete('flowNodeRef');

  const relations = new Set<string>();
  const attributes = new Map<string, Json[]>();
  const lila = new Map<string, Json[]>();
  const foreign = new Map<string, Json[]>();
  const other: Json[] = [];
  for (const child of wrapper?.children ?? []) {
    const { el } = child;
    if (isForeign(el)) {
      held(foreign, child.foreignName, () => []).push(value(child));
      continue;
    }
    const element = el as unknown as { type?: string; ref?: string; roleRef?: string; value?: string };
    const kind = REFERENCE_KINDS.get(el.$type);
    if (kind !== undefined) {
      const type = turn(element.type ?? '');
      const ref = turn((kind === 'responsibility' ? element.roleRef : element.ref) ?? '');
      relations.add(`${relationOf({ elementId: '', kind, type, ref })} ${ref}`);
    } else if (el.$type === 'lila:AttributeValue' && element.ref !== undefined) {
      held(attributes, turn(element.ref), () => []).push(turn(element.value ?? ''));
    } else if (el.$type.startsWith('lila')) {
      held(lila, el.$type, () => []).push(value(child));
    } else {
      other.push(value(child));
    }
  }

  if (relations.size > 0) add('references', [...relations].sort());
  for (const [path, values] of attributes) add('attributes', values, path);
  for (const [path, found] of properties) if (!Array.isArray(found) || found.length > 0) add('properties', found, path);
  for (const [path, found] of lila) add('properties', found, path);
  if (other.length > 0) add('properties', other, 'extensionElements');

  const extensions = new Map<string, Json>(foreignAttributes(rec, turn));
  // Attributes written on the wrapper itself have no other place.
  if (wrapper !== undefined) for (const [key, text] of foreignAttributes(wrapper, turn)) if (!extensions.has(key)) extensions.set(key, text);
  // `xsi:schemaLocation` and friends stay: the table of § 6.3 has no exception for them.
  for (const [path, found] of foreign) extensions.set(path, found);
  for (const [path, found] of extensions) add('extensions', found, path);
  return { entries, depth };
}

/** The order of the fields of § 6.3, and of the paths by code unit. */
export const byField = (a: Pick<Entry, 'field' | 'path'>, b: Pick<Entry, 'field' | 'path'>): number =>
  FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field) || byCode(a.path ?? '', b.path ?? '');

const inOrder = (entries: Entry[]): Entry[] => entries.sort(byField);

/** The aspects of one shape or edge, from its content value; what no other one takes is `appearance`. */
function drawingOf(value: Json): Drawing {
  type Members = Readonly<Record<string, Json>>;
  const { bounds, waypoint, label, bpmnElement: _element, ...rest } = value as Members;
  const { x, y, width, height, ...ofBounds } = (bounds ?? {}) as Members;
  // An empty `BPMNLabel` says the same as none.
  const { bounds: labelBounds, $type: _type, ...ofLabel } = (label ?? {}) as Members;
  return {
    position: JSON.stringify([x, y]),
    size: JSON.stringify([width, height]),
    route: JSON.stringify(waypoint ?? []),
    label: JSON.stringify(labelBounds ?? null),
    appearance: JSON.stringify([rest, ofBounds, ofLabel]),
  };
}

/** The items of one diagram (§§ 6.2-6.4), or why it cannot be read (§ 6.1). */
export async function modelItems(text: string): Promise<ModelItems> {
  // XML 1.0 § 2.11: a line ends in LF, whatever the file has; the reader does not do it.
  const { xml, sanitizedToOriginal } = sanitizeXmlIds(text.replace(/\r\n?/g, '\n'));
  // The ids are those of the file: each rewritten one is turned back, wherever its value is.
  const originals = new Map([...sanitizedToOriginal].map(([sanitized, original]) => [sanitized, unescapeXml(original)]));
  const turn: Turn = (value) => originals.get(value) ?? value;

  let found: Awaited<ReturnType<typeof read>>;
  try {
    found = await read(xml);
  } catch (error) {
    // moddle-xml's words for a text it read to the end and found no `bpmn:definitions` in.
    const complete = error instanceof Error && error.message.startsWith('failed to parse document as');
    return { reason: complete ? 'no-definitions' : 'not-xml' };
  }
  const { records, references, lost } = found;
  const root = records[0];
  if (root === undefined || root.el.$type !== 'bpmn:Definitions') return { reason: 'no-definitions' };

  assignRoles(records);
  // Children come after their parent, so from the end each value finds those of its children.
  for (let index = records.length - 1; index >= 0; index--) {
    const rec = records[index]!;
    if (rec.role === 'content' || rec.role === 'skipped') valueOf(rec, references, turn);
  }

  const drawings = new Map<string, Drawing[]>();
  let depth = 0;
  for (const rec of records) {
    if (rec.role !== 'skipped' || (rec.el.$type !== 'bpmndi:BPMNShape' && rec.el.$type !== 'bpmndi:BPMNEdge')) continue;
    depth = Math.max(depth, rec.depth);
    const written = references.get(rec.el)?.get('bpmnElement')?.at(-1);
    if (written !== undefined && rec.value !== undefined) held(drawings, turn(written), () => []).push(drawingOf(rec.value));
  }

  const rows = records.filter((rec) => rec.role === 'item');
  const lanes = lanesOf(rows, references, turn);
  const orders = {
    outgoing: new Map<string, string[]>(),
    boundaryEvents: new Map<string, string[]>(),
    startEvents: new Map<string, string[]>(),
    processes: [] as string[],
  };
  // The reader names a repeated id as it read it: that one is turned back too.
  const named = lost.map((message) => message.replace(/duplicate ID <([^<>]*)>/g, (_, id: string) => `duplicate ID <${turn(id)}>`));
  const items: ModelItem[] = [];
  const taken = new Set<string>();
  for (const rec of rows) {
    const id = turn(rec.el.id);
    // Two spellings of one id (`&amp;`, `&#38;`), rewritten apart: the second is left out, as a repeated one.
    if (taken.has(id)) {
      named.push(`duplicate ID <${id}>`);
      continue;
    }
    taken.add(id);
    let above = rec.parent!;
    while (above.role === 'content') above = above.parent!;
    const parent = above.role === 'item' ? turn(above.el.id) : undefined;
    const own = entriesOf(rec, references, turn);
    depth = Math.max(depth, own.depth);
    const lane = lanes.get(id);
    if (parent !== undefined) own.entries.push({ field: 'parent', value: parent });
    if (lane !== undefined) own.entries.push({ field: 'lane', value: lane });
    const entries = inOrder(own.entries);
    const name = entries.find((entry) => entry.field === 'name')?.value as string | undefined;
    items.push({ id, type: rec.el.$type, ...(name === undefined ? {} : { name }), ...(parent === undefined ? {} : { parent }), entries });

    const first = (property: string): string | undefined => {
      const written = references.get(rec.el)?.get(property)?.[0];
      return written === undefined ? undefined : turn(written);
    };
    const listUnder = (order: Map<string, string[]>, owner: string | undefined): void => {
      if (owner !== undefined) held(order, owner, () => []).push(id);
    };
    if (rec.el.$type === 'bpmn:SequenceFlow') listUnder(orders.outgoing, first('sourceRef'));
    else if (rec.el.$type === 'bpmn:BoundaryEvent') listUnder(orders.boundaryEvents, first('attachedToRef'));
    else if (rec.el.$type === 'bpmn:StartEvent') listUnder(orders.startEvents, parent);
    else if (rec.el.$type === 'bpmn:Process') orders.processes.push(id);
  }

  const file = entriesOf(root, references, turn);
  if (Math.max(depth, file.depth) > MAX_DEPTH) return { reason: 'too-deep' };
  return { items, file: inOrder(file.entries), orders, drawings, lost: named };
}
