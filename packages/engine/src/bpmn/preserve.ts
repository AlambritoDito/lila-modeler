/**
 * Reading a BPMN file to write it back (#724) without losing what bpmn-moddle cannot interpret.
 *
 * bpmn-moddle reads leniently: what it cannot take it drops, and says so only as a warning. Writing
 * that tree back would silently lose content of the user's file (what ADR-021 forbids), so the
 * writers (`annotateElement`, `editBpmn`, …) used to refuse any file with a warning. Real exports
 * carry such content all the time, so here each kind of warning is either made harmless or named:
 *
 * - a declared encoding other than UTF-8: nothing is lost, the text is already decoded and the
 *   output declares UTF-8;
 * - an attribute without a prefix that bpmn-moddle does not know on a BPMN element: it keeps and
 *   writes it anyway;
 * - a reference to an id no element has (`messageRef="Message_1"` with the message left out of the
 *   export, `triso:unspecified`): the id is written back where it was read;
 * - an element bpmn-moddle does not know where it stands (`<LoopCounter>` of Bizagi, a foreign
 *   element outside `extensionElements`), and every element of another vendor's extension (which
 *   bpmn-moddle rewrites without a warning): its source text is taken out before reading and put back,
 *   verbatim, inside the same parent. The parent is marked with an attribute bpmn-moddle carries on
 *   the object it reads it into, so the fragment follows that object through an edit, wherever it
 *   goes; the mark is taken off the output.
 *
 * The rule for everything else: where this module cannot prove that content goes back to the place
 * it came from, the file (or the change) is refused with `ContentLossError`, whose issues name the
 * construct, its line and its repair. A refusal is what 1.0.1 did; a silent loss is not acceptable.
 *
 * A file without warnings takes none of these paths: its output is what bpmn-moddle writes.
 */
import type { Moddle, ModdleElement, ModdleWarning } from './moddle.js';
import { BpmnModdle, paddedReferences } from './moddle.js';
import { LILA_MODDLE } from './moddle-extensions.js';
import { messages, type CliMessages, type Locale } from '../messages/index.js';
import { collapseSpace, unescapeXml } from './ids.js';

/** Why a file cannot be written back; `line` is 1-based, in the file as it was read. */
export type ContentLossIssue =
  | { readonly kind: 'duplicateId'; readonly id: string; readonly tag: string; readonly line: number }
  /** `__proto__`, the one id the reader refuses by name (#762, `moddle.ts`). */
  | { readonly kind: 'reservedId'; readonly id: string; readonly tag: string; readonly line: number }
  | { readonly kind: 'illegalId'; readonly id: string; readonly tag: string; readonly line: number }
  | { readonly kind: 'strayText'; readonly text: string; readonly line: number }
  /** An element bpmn-moddle does not know stands in the middle of the text of `parent`. */
  | { readonly kind: 'mixedContent'; readonly tag: string; readonly parent: string; readonly line: number }
  /** Two attributes of one element differ only in their prefix: bpmn-moddle keeps one. */
  | { readonly kind: 'twinAttribute'; readonly attribute: string; readonly tag: string; readonly line: number }
  /** An unknown attribute in a namespace bpmn-moddle knows: it would be written without its prefix. */
  | { readonly kind: 'prefixedAttribute'; readonly attribute: string; readonly element: string }
  /** An element that was set aside has no parent to go back to: the change rebuilt it inside `anchor`. */
  | { readonly kind: 'misplaced'; readonly tag: string; readonly line: number; readonly anchor: string }
  /** A reference to an id no element has (`ref`) has no place in what the change made of `element`. */
  | { readonly kind: 'danglingRef'; readonly property: string; readonly ref: string; readonly element: string }
  /** A list of a `lila:` element written as an XML attribute (#1042): bpmn-moddle cannot write it. */
  | { readonly kind: 'listAttribute'; readonly tag: string; readonly id: string; readonly line: number }
  /** A prefix of one of Lila's namespaces is bound to another one too, and an element would change its namespace. */
  | { readonly kind: 'reboundPrefix'; readonly prefix: string; readonly namespace: string }
  /** A namespace IRI uses an entity other than XML's five (a DOCTYPE's), which the output does not define (#1148). */
  | { readonly kind: 'iriEntity'; readonly entity: string; readonly line: number }
  /** A write would move or drop an element or attribute of the file by its namespace (#1174); no `name` when the writer cannot say which. */
  | { readonly kind: 'namespaces'; readonly name?: string; readonly namespace?: string }
  /** A write would drop `name`, for no fault of its namespace: one the format allows once, say, stands twice. */
  | { readonly kind: 'lostName'; readonly name: string }
  /** What this module has no words for: bpmn-moddle's own text. */
  | { readonly kind: 'other'; readonly detail: string };

/** The file has content that would be lost by writing it back; `issues` name each construct. */
export class ContentLossError extends Error {
  constructor(readonly issues: readonly ContentLossIssue[]) {
    // A list written as an attribute (#1042) is worded here too: a caller that prints `message` shows no object.
    const text = (issue: ContentLossIssue): string =>
      issue.kind === 'listAttribute' ? describeContentLoss([issue], messages('en').cli) : JSON.stringify(issue);
    super(`the file has content that cannot be written back: ${issues.map(text).join('; ')}`);
    this.name = 'ContentLossError';
  }

  /** The issues in English, for a caller that has no catalog at hand. */
  get detail(): string {
    return describeContentLoss(this.issues, messages('en').cli);
  }
}

/** `issues` in the caller's language, one after another: what each construct is and how to repair it. */
export function describeContentLoss(issues: readonly ContentLossIssue[], C: CliMessages): string {
  return issues
    .map((issue) => {
      switch (issue.kind) {
        case 'duplicateId':
          return C.lossDuplicateId(issue.id, issue.tag, issue.line);
        case 'reservedId':
          return C.lossReservedId(issue.id, issue.tag, issue.line);
        case 'illegalId':
          return C.lossIllegalId(issue.id, issue.tag, issue.line);
        case 'strayText':
          return C.lossStrayText(issue.text, issue.line);
        case 'mixedContent':
          return C.lossMixedContent(issue.tag, issue.parent, issue.line);
        case 'twinAttribute':
          return C.lossTwinAttribute(issue.attribute, issue.tag, issue.line);
        case 'prefixedAttribute':
          return C.lossPrefixedAttribute(issue.attribute, issue.element);
        case 'misplaced':
          return C.lossMisplaced(issue.tag, issue.line, issue.anchor);
        case 'danglingRef':
          return C.lossDanglingRef(issue.property, issue.ref, issue.element);
        case 'listAttribute':
          return C.lossListAttribute(issue.tag, issue.id, issue.line);
        case 'reboundPrefix':
          return C.prefixInUse(issue.prefix, issue.namespace);
        case 'iriEntity':
          return C.lossIriEntity(issue.entity, issue.line);
        case 'lostName':
          return C.lossName(issue.name);
        case 'namespaces':
          return C.lossNamespaces(issue.name, issue.namespace);
        default:
          return C.lossOther(issue.detail);
      }
    })
    .join('; ');
}

/** A BPMN file read whole: `write` gives back everything that was in it. */
export interface LosslessBpmn {
  readonly moddle: Moddle;
  readonly root: ModdleElement;
  /**
   * Ids the tree does not show but the file has: those inside the elements set aside, and those
   * its references name without an element having them. A new element must not take one.
   */
  readonly reserved: ReadonlySet<string>;
  /** Whether elements set aside go back into `element`: a writer must keep that object, not make another. */
  holds(element: ModdleElement): boolean;
  /**
   * Serialises `root` as bpmn-moddle does (formatted), with what it could not interpret put back.
   * `removed`: the ids the change took out of the model on purpose; what was kept inside them goes
   * with them. Throws `ContentLossError` when something kept has no place left, and first of all
   * `PrefixInUseError` when the file uses one of Lila's prefixes for another namespace.
   */
  write(options?: { removed?: Iterable<string> }): Promise<string>;
}

/* ------------------------------------------------------------------------------------------- */
/* XML text                                                                                      */
/* ------------------------------------------------------------------------------------------- */

interface Tag {
  readonly kind: 'open' | 'self' | 'close';
  /** As written, prefix included. */
  readonly name: string;
  readonly start: number;
  /** Past the closing `>`. */
  readonly end: number;
  /** Attributes as written (values not unescaped), in order. Empty for a closing tag. */
  readonly attrs: readonly (readonly [string, string])[];
}

// The look-behind tries each name once, from its start: without it a long name with no value is quadratic.
const ATTRIBUTE = /(?<![^\s=<>/"'])([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The element tags of `xml` from `from` on, in order; comments, CDATA, PIs and the doctype are skipped. */
function* tags(xml: string, from = 0): Generator<Tag> {
  let at = from;
  for (;;) {
    const start = xml.indexOf('<', at);
    if (start === -1) return;
    const skip = (opening: string, closing: string): boolean => {
      if (!xml.startsWith(opening, start)) return false;
      const stop = xml.indexOf(closing, start + opening.length);
      at = stop === -1 ? xml.length : stop + closing.length;
      return true;
    };
    if (skip('<!--', '-->') || skip('<![CDATA[', ']]>') || skip('<?', '?>')) continue;
    if (xml.startsWith('<!', start)) {
      // A doctype, perhaps with an internal subset.
      at = doctypeEnd(xml, start);
      continue;
    }
    // The tag ends at the first `>` outside a quoted value.
    let end = start + 1;
    let quote = '';
    for (; end < xml.length; end += 1) {
      const ch = xml[end]!;
      if (quote !== '') {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    end = Math.min(end + 1, xml.length);
    at = end;
    const closing = xml[start + 1] === '/';
    const text = xml.slice(start + (closing ? 2 : 1), end - 1);
    const name = /^[^\s/>]*/.exec(text)![0];
    if (closing) {
      yield { kind: 'close', name, start, end, attrs: [] };
      continue;
    }
    const attrs: (readonly [string, string])[] = [];
    for (const match of text.slice(name.length).matchAll(ATTRIBUTE)) attrs.push([match[1]!, match[2] ?? match[3] ?? '']);
    yield { kind: text.endsWith('/') ? 'self' : 'open', name, start, end, attrs };
  }
}

/** A quoted string, a comment, or a character that opens or closes the doctype and its subset. */
const DOCTYPE_PART = /"[^"]*"|'[^']*'|<!--(?:[\s\S]*?-->|[\s\S]*$)|[[\]>]/g;

/** Past the `>` that closes the doctype (or other `<!`) at `start`. */
function doctypeEnd(xml: string, start: number): number {
  let depth = 0;
  DOCTYPE_PART.lastIndex = start + 2;
  for (let match = DOCTYPE_PART.exec(xml); match !== null; match = DOCTYPE_PART.exec(xml)) {
    if (match[0] === '[') depth += 1;
    else if (match[0] === ']') depth -= 1;
    else if (match[0] === '>' && depth <= 0) return DOCTYPE_PART.lastIndex;
  }
  return xml.length;
}

const local = (name: string): string => name.slice(name.indexOf(':') + 1);
const prefixOf = (name: string): string => (name.includes(':') ? name.slice(0, name.indexOf(':')) : '');

/** The namespace declarations of a tag, by prefix (`''` is the default namespace). */
function declared(tag: Tag): Map<string, string> {
  const result = new Map<string, string>();
  for (const [name, value] of tag.attrs) {
    if (name === 'xmlns') result.set('', value);
    else if (name.startsWith('xmlns:')) result.set(name.slice(6), value);
  }
  return result;
}

/* ------------------------------------------------------------------------------------------- */
/* Namespace IRIs that need escaping                                                             */
/* ------------------------------------------------------------------------------------------- */

// Nearly every file fails this: no declaration with a reference, a `<`, or a `"` in its value.
const ESCAPED_IRI = /\sxmlns(?::[^\s=<>"']*)?\s*=\s*(?:"[^"&<]*[&<]|'[^'&<"]*[&<"])/;

/** A reference to an entity other than the five of XML: only a DOCTYPE can have defined it. */
const OWN_ENTITY = /&(?!(?:lt|gt|quot|apos|amp);)[^\s&;#<]+;/;

/** The value XML reads from an attribute written as `raw`: line breaks and tabs are spaces, references are not. */
const attributeValue = (raw: string): string => unescapeXml(raw.replace(/\r\n|[\r\n\t]/g, ' '));

interface Shielded {
  /** The file as bpmn-moddle is to read it. */
  readonly xml: string;
  /** What was written from it, with the IRIs as the file had them; `ContentLossError` when one cannot be. */
  readonly restore: (out: string) => string;
}

/**
 * bpmn-moddle writes the value of a namespace declaration as it read it: decoded and not escaped, so
 * `&amp;` came out as `&`, and the file was no longer XML (#1148). Every namespace with a declaration
 * written that way goes through the read and the write under a stand-in, in all its declarations, and
 * `restore` puts back what the file had. The namespaces bpmn-moddle knows are left to it: it writes
 * those from its own descriptors.
 */
function shieldIris(xml: string): Shielded {
  const none: Shielded = { xml, restore: (out) => out };
  if (!ESCAPED_IRI.test(xml)) return none;
  const known = new Set(['http://www.w3.org/XML/1998/namespace', 'http://www.w3.org/2001/XMLSchema-instance']);
  for (const { uri } of BpmnModdle(LILA_MODDLE).getPackages()) known.add(uri);
  const declarations: { readonly tag: Tag; readonly value: string; readonly raw: string }[] = [];
  const shielded = new Set<string>();
  for (const tag of tags(xml)) {
    for (const [name, raw] of tag.attrs) {
      if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
      const value = attributeValue(raw);
      declarations.push({ tag, value, raw });
      if (/[&<"]/.test(raw) && !known.has(value)) shielded.add(value);
    }
  }
  if (shielded.size === 0) return none;

  // `<base>:<index>:`. Random: no text of the file, however it is spelled or split, can be a stand-in.
  const base = `urn:lila-modeler:iri:${Math.random().toString(36).slice(2)}`;
  const standIns = new Map<string, number>();
  const raws: string[] = [];
  const touched = new Set<Tag>();
  let entity: ContentLossIssue | undefined;
  for (const { tag, value, raw } of declarations) {
    if (!shielded.has(value)) continue;
    touched.add(tag);
    const found = OWN_ENTITY.exec(raw)?.[0];
    if (found !== undefined) entity ??= { kind: 'iriEntity', entity: found, line: lineOf(lineStarts(xml), tag.start) };
    if (standIns.has(value)) continue;
    standIns.set(value, raws.length);
    // Quotes and `<` are escaped so that the value stands in either kind of quote.
    raws.push(raw.replace(/["'<]/g, (c) => (c === '"' ? '&quot;' : c === "'" ? '&apos;' : '&lt;')));
  }
  const edits = [...touched].map(
    (tag): TextEdit => ({
      from: tag.start,
      to: tag.end,
      text: xml.slice(tag.start, tag.end).replace(ATTRIBUTE, (whole, name: string, double?: string, single?: string) => {
        if (name !== 'xmlns' && !name.startsWith('xmlns:')) return whole;
        const n = standIns.get(attributeValue(double ?? single ?? ''));
        return n === undefined ? whole : `${name}="${base}:${n}:"`;
      }),
    }),
  );
  const standIn = new RegExp(`${base}:(\\d+):`, 'g');
  return {
    xml: applyEdits(xml, edits),
    restore: (out) => {
      if (entity !== undefined) throw new ContentLossError([entity]);
      return out.replace(standIn, (_, n) => raws[Number(n)]!);
    },
  };
}

/* ------------------------------------------------------------------------------------------- */
/* Lila's prefixes, bound by another tool                                                        */
/* ------------------------------------------------------------------------------------------- */

/** One of Lila's prefixes that a file uses for a namespace bpmn-moddle has no descriptor for. */
export interface ForeignPrefixUse {
  readonly prefix: string;
  /** The IRI, with its entities decoded. */
  readonly namespace: string;
}

/** The namespace of each of Lila's prefixes. */
const LILA_NAMESPACES: ReadonlyMap<string, string> = new Map(Object.values(LILA_MODDLE).map(({ prefix, uri }) => [prefix, uri]));
const LILA_BINDING = new RegExp(`xmlns:(${[...LILA_NAMESPACES.keys()].join('|')})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'g');

/**
 * The first use, in file order, of one of Lila's prefixes for a namespace that is not its own
 * (RM-06 § 2.2), another one of Lila's included: an element or an attribute, at any depth,
 * wherever the prefix is declared. Read with it, bpmn-moddle renames an unknown namespace to one it
 * cannot write: writing the model throws (an element) or drops the content (an attribute); and with
 * a known one it may write an element under a prefix that is bound to another there. `undefined`
 * when there is none, as in a file that only declares the prefix.
 *
 * The rename holds for the namespace and not for the prefix. So once one of Lila's prefixes is the
 * first to be bound to a namespace, a use of that namespace through another prefix (the default
 * namespace is written well) is as lost: it is the answer when the prefix itself has no use.
 */
export function foreignPrefixUse(xml: string): ForeignPrefixUse | undefined {
  // Nearly every file: no prefix of Lila's is bound to anything but its own namespace.
  if ([...xml.matchAll(LILA_BINDING)].every(([, prefix, double, single]) => LILA_NAMESPACES.get(prefix!) === (double ?? single))) return undefined;

  const known = new Set(BpmnModdle(LILA_MODDLE).getPackages().map((pkg) => pkg.uri));
  /** The namespaces a prefix is bound to around this point, innermost last. */
  const scope = new Map<string, string[]>();
  /** Every namespace bound so far, with the prefix that did it first. */
  const boundBy = new Map<string, string>();
  let renamed: ForeignPrefixUse | undefined;
  const open: (readonly string[])[] = [];
  const leave = (prefixes: readonly string[] | undefined): void => {
    for (const prefix of prefixes ?? []) scope.get(prefix)!.pop();
  };
  for (const tag of tags(xml)) {
    if (tag.kind === 'close') {
      leave(open.pop());
      continue;
    }
    const bindings = declared(tag);
    for (const [prefix, value] of bindings) {
      const namespace = unescapeXml(value);
      if (!boundBy.has(namespace)) boundBy.set(namespace, prefix);
      const outer = scope.get(prefix);
      if (outer === undefined) scope.set(prefix, [namespace]);
      else outer.push(namespace);
    }
    for (const name of [tag.name, ...tag.attrs.map(([attribute]) => attribute).filter((attribute) => attribute.includes(':'))]) {
      const prefix = prefixOf(name);
      const namespace = scope.get(prefix)?.at(-1) ?? '';
      if (namespace === '') continue;
      const own = LILA_NAMESPACES.get(prefix);
      if (own !== undefined && own !== namespace) return { prefix, namespace };
      if (renamed !== undefined || prefix === '' || known.has(namespace)) continue;
      const first = boundBy.get(namespace)!;
      if (LILA_NAMESPACES.has(first)) renamed = { prefix: first, namespace };
    }
    if (tag.kind === 'open') open.push([...bindings.keys()]);
    else leave([...bindings.keys()]);
  }
  return renamed;
}

/** The refusal to write a file with a `foreignPrefixUse`; the file stays as it was. */
export class PrefixInUseError extends Error {
  readonly reason = 'prefix-in-use';
  constructor(readonly use: ForeignPrefixUse, locale: Locale = 'en') {
    super(messages(locale).cli.prefixInUse(use.prefix, use.namespace));
    this.name = 'PrefixInUseError';
  }
}

/** Throws `PrefixInUseError` when `xml` cannot be written for its `foreignPrefixUse`. */
export function assertPrefixesFree(xml: string, locale?: Locale): void {
  const use = foreignPrefixUse(xml);
  if (use !== undefined) throw new PrefixInUseError(use, locale);
}

/**
 * Runs `write`, a write of `xml` that may find nothing to write. When it refuses, a
 * `foreignPrefixUse` is the reason given, before any other (RM-06 § 2.2).
 */
export async function prefixesFirst<T>(xml: string, write: () => Promise<T>, locale?: Locale): Promise<T> {
  try {
    return await write();
  } catch (error) {
    assertPrefixesFree(xml, locale);
    throw error;
  }
}

/**
 * `xml`, what bpmn-moddle wrote of `root`, when it reads back with every element of `root`;
 * `ContentLossError` otherwise. The serialiser names an element with the nearest prefix declared for
 * its namespace, also where that prefix is bound again to another one bpmn-moddle knows: there the
 * element would change namespace without a word. Only prefixes of Lila's namespaces are looked at.
 */
export async function namespacesKept(moddle: Moddle, xml: string, root: ModdleElement, asRead = (iri: string): string => iri): Promise<string> {
  const lila = new Set(LILA_NAMESPACES.values());
  /** The namespace of each prefix; the one of Lila's once it had one. */
  const bound = new Map<string, string>();
  let rebound: ForeignPrefixUse | undefined;
  for (const [, prefix = '', uri] of xml.matchAll(/\sxmlns(?::([^\s=]+))?="([^"]*)"/g)) {
    const [namespace, before] = [uri!, bound.get(prefix) ?? uri!];
    if (before !== namespace && (lila.has(before) || lila.has(namespace))) rebound ??= { prefix, namespace: lila.has(before) ? namespace : before };
    bound.set(prefix, lila.has(before) ? before : namespace);
  }
  // Nearly every file: no prefix is bound to a namespace of Lila's and to another one.
  if (rebound === undefined) return xml;

  const left = new Map<string, number>();
  for (const { $type } of contained(root)) left.set($type, (left.get($type) ?? 0) + 1);
  for (const { $type } of contained((await moddle.fromXML(xml)).rootElement)) left.set($type, (left.get($type) ?? 0) - 1);
  if ([...left.values()].some((count) => count > 0)) {
    throw new ContentLossError([{ kind: 'reboundPrefix', prefix: rebound.prefix, namespace: unescapeXml(asRead(rebound.namespace)) }]);
  }
  return xml;
}

/* ------------------------------------------------------------------------------------------- */
/* Namespaces kept by a write (#1174)                                                           */
/* ------------------------------------------------------------------------------------------- */

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

/** The namespace of each prefix bpmn-moddle writes of its own. */
function ownPrefixes(moddle: Moddle): Map<string, string> {
  return new Map([['xml', XML_NS], ['xsi', XSI_NS], ...moddle.getPackages().map((pkg) => [pkg.prefix, pkg.uri] as [string, string])]);
}

/**
 * Whether the declarations of `xml` leave bpmn-moddle no way to mistake a namespace: no prefix bound
 * twice, or away from the namespace it writes it for, no two prefixes for one it does not know, no
 * default namespace but one it knows, and none of the `ns0` it makes up itself.
 */
function plainNamespaces(moddle: Moddle, xml: string): boolean {
  const own = ownPrefixes(moddle);
  const known = new Set(own.values());
  const uris = new Map(own);
  const prefixes = new Map<string, string>();
  for (const tag of tags(xml)) {
    for (const [prefix, raw] of declared(tag)) {
      const uri = attributeValue(raw);
      // bpmn-moddle reads a namespace it knows under its own prefix, so as the default one it is safe.
      if (prefix === '' && known.has(uri)) continue;
      if (/^ns\d+$/.test(prefix) || (uris.get(prefix) ?? uri) !== uri) return false;
      uris.set(prefix, uri);
      if (known.has(uri)) continue;
      if (prefix === '' || (prefixes.get(uri) ?? prefix) !== prefix) return false;
      prefixes.set(uri, prefix);
    }
  }
  return true;
}

/** BPMN DI and the two it draws with: the writer names a shape of one by the property of another. */
const DIAGRAM_NS: ReadonlySet<string> = new Set(['http://www.omg.org/spec/BPMN/20100524/DI', 'http://www.omg.org/spec/DD/20100524/DI', 'http://www.omg.org/spec/DD/20100524/DC']);

interface Name {
  /**
   * What the name is counted with. An element bpmn-moddle reads by its schema may come out under
   * another name (`formalExpression` as `expression xsi:type`, `dc:Point` as `di:waypoint`), so it
   * counts with all of its namespace; everything else only with its own name.
   */
  readonly group: string;
  count: number;
  /** The first one, as written. */
  readonly name: string;
  readonly namespace: string;
}

/** The start tags of `xml`, each with the namespace a name of theirs stands in by its prefix. */
function* resolved(xml: string): Generator<readonly [Tag, (name: string) => string, depth: number]> {
  const scope = new Map<string, string[]>([['xml', [XML_NS]]]);
  const open: (readonly string[])[] = [];
  const leave = (prefixes: readonly string[] | undefined): void => {
    for (const prefix of prefixes ?? []) scope.get(prefix)!.pop();
  };
  const namespaceOf = (name: string): string => scope.get(prefixOf(name))?.at(-1) ?? '';
  for (const tag of tags(xml)) {
    if (tag.kind === 'close') {
      leave(open.pop());
      continue;
    }
    const bindings = declared(tag);
    for (const [prefix, raw] of bindings) {
      const outer = scope.get(prefix);
      if (outer === undefined) scope.set(prefix, [attributeValue(raw)]);
      else outer.push(attributeValue(raw));
    }
    yield [tag, namespaceOf, open.length];
    if (tag.kind === 'open') open.push([...bindings.keys()]);
    else leave([...bindings.keys()]);
  }
}

/** The elements and prefixed attributes of `xml`, by namespace and local name. `xsi:` ones are the writer's. */
function expandedNames(moddle: Moddle, xml: string): Map<string, Name> {
  const known = new Set(ownPrefixes(moddle).values());
  const names = new Map<string, Name>();
  /** Where the outermost element of another tool around here ends: all in it is read as its content. */
  let foreignEnd = 0;
  for (const [tag, namespaceOf] of resolved(xml)) {
    const element = namespaceOf(tag.name);
    if (tag.start >= foreignEnd && !known.has(element)) foreignEnd = elementEnd(xml, tag);
    const bySchema = tag.start >= foreignEnd;
    const count = (kind: string, name: string): void => {
      const namespace = namespaceOf(name);
      if (kind === '@' && namespace === XSI_NS) return;
      const key = `${kind}${local(name)} ${namespace}`;
      const held = names.get(key);
      const group = kind === '' && bySchema ? (DIAGRAM_NS.has(namespace) ? 'diagram' : namespace) : key;
      if (held === undefined) names.set(key, { group, count: 1, name, namespace });
      else held.count += 1;
    };
    count('', tag.name);
    for (const [name] of tag.attrs) if (name.includes(':') && !name.startsWith('xmlns:')) count('@', name);
  }
  return names;
}

/**
 * moddle-xml writes an attribute of its element's own namespace without the prefix: `drools:name` on
 * `<drools:metaData>` came out as `name`, in no namespace and over a `name` that was there (#1174,
 * #1417). On another tool's element, and on all it holds, such an attribute goes through the read and
 * the write under an unprefixed stand-in, and `restore` puts its name back.
 */
function shieldOwnAttributes(moddle: Moddle, xml: string): Shielded {
  const known = new Set(ownPrefixes(moddle).values());
  // Random, as the stand-in of an IRI is.
  const base = `lilaOwn${Math.random().toString(36).slice(2)}-`;
  const names: string[] = [];
  const edits: TextEdit[] = [];
  // The prefix bpmn-moddle keeps for a namespace with several is the first the file declares.
  const first = new Map<string, string>();
  /** Where the outermost element of another tool around here ends: all in it is read as its content. */
  let foreignEnd = 0;
  for (const [tag, namespaceOf] of resolved(xml)) {
    for (const [prefix] of declared(tag)) if (prefix !== '' && !first.has(namespaceOf(`${prefix}:`))) first.set(namespaceOf(`${prefix}:`), prefix);
    const namespace = namespaceOf(tag.name);
    if (tag.start >= foreignEnd && !known.has(namespace)) foreignEnd = elementEnd(xml, tag);
    if (namespace === '' || tag.start >= foreignEnd) continue;
    const text = xml.slice(tag.start, tag.end);
    const renamed = text.replace(ATTRIBUTE, (whole, name: string) => {
      if (!name.includes(':') || name.startsWith('xmlns:') || namespaceOf(name) !== namespace) return whole;
      return `${base}${names.push(`${first.get(namespace) ?? prefixOf(name)}:${local(name)}`) - 1}${whole.slice(name.length)}`;
    });
    if (renamed !== text) edits.push({ from: tag.start, to: tag.end, text: renamed });
  }
  if (names.length === 0) return { xml, restore: (out) => out };
  const standIn = new RegExp(`${base}(\\d+)`, 'g');
  return { xml: applyEdits(xml, edits), restore: (out) => out.replace(standIn, (_, n) => names[Number(n)]!) };
}

/** `xml` as a writer has bpmn-moddle read it: `shieldIris`, then `shieldOwnAttributes`. */
export function shield(moddle: Moddle, xml: string): Shielded {
  const iris = shieldIris(xml);
  const own = shieldOwnAttributes(moddle, iris.xml);
  return { xml: own.xml, restore: (out) => iris.restore(own.restore(out)) };
}

const moved = ({ name, namespace }: Name): ContentLossError => new ContentLossError([{ kind: 'namespaces', name, namespace }]);

/**
 * The refusal when something in `after` stands in a namespace bpmn-moddle does not write of its own
 * more often than in `before`: a change never makes another tool's content, so it was moved there.
 */
function namesGained(moddle: Moddle, before: Map<string, Name>, after: Map<string, Name>): ContentLossError | undefined {
  const known = new Set(ownPrefixes(moddle).values());
  for (const [key, name] of after) if (!known.has(name.namespace) && name.count > (before.get(key)?.count ?? 0)) return moved(name);
  return undefined;
}

/** `namesGained`, and also when something of `before` is not in `after`: for a write that removes nothing. */
function namesChanged(moddle: Moddle, before: Map<string, Name>, after: Map<string, Name>): ContentLossError | undefined {
  const left = new Map<string, number>();
  for (const { group, count } of before.values()) left.set(group, (left.get(group) ?? 0) + count);
  for (const { group, count } of after.values()) left.set(group, (left.get(group) ?? 0) - count);
  // Elements first: an attribute usually goes because its element did.
  for (const [key, name] of [...before].sort(([a], [b]) => Number(a.startsWith('@')) - Number(b.startsWith('@')))) {
    const now = after.get(key)?.count ?? 0;
    if (left.get(name.group)! <= 0 || name.count <= now) continue;
    // In another namespace now, or nowhere: an element of the schema that stands once too often.
    const elsewhere = [...after].some(([other, held]) => other.startsWith(`${key.slice(0, key.indexOf(' '))} `) && held.count > (before.get(other)?.count ?? 0));
    return elsewhere ? moved(name) : new ContentLossError([{ kind: 'lostName', name: name.name }]);
  }
  return namesGained(moddle, before, after);
}

/* ------------------------------------------------------------------------------------------- */
/* A child the format allows once (#1417)                                                        */
/* ------------------------------------------------------------------------------------------- */

/** Lists in the schema that bpmn-moddle holds one of: two of them are a valid file, refused by nothing here. */
const MANY_IN_SCHEMA: ReadonlySet<string> = new Set(['conversationAssociations']);
const EMPTY_END = /\s*<\//y;

interface Descriptor {
  readonly properties: readonly Property[];
  readonly propertiesByName: Readonly<Record<string, Property>>;
}

interface Property {
  readonly name: string;
  readonly type: string;
  readonly isMany?: boolean;
  readonly isAttr?: boolean;
  readonly isVirtual?: boolean;
  readonly isReference?: boolean;
  readonly xml?: { readonly serialize?: string };
}

/** How the package of `prefix` writes its names in XML. */
const xmlOf = (moddle: Moddle, prefix: string): { readonly tagAlias?: string; readonly typePrefix?: string } =>
  (moddle.getPackages() as unknown as { prefix: string; xml?: ReturnType<typeof xmlOf> }[]).find((pkg) => pkg.prefix === prefix)?.xml ?? {};

/** The class of a type of bpmn-moddle; `undefined` for `String` and for what it has no type for. */
function typeNamed(moddle: Moddle, name: string): { readonly $descriptor: Descriptor; hasType(type: string): boolean } | undefined {
  try {
    return (moddle as unknown as { getType(n: string): ReturnType<typeof typeNamed> }).getType(name);
  } catch {
    return undefined;
  }
}

/**
 * The property of `parent` that the reader puts the child `prefix:local` in, and the type it reads it
 * as; `typed` is the child's `xsi:type`, prefix resolved. The rule of moddle-xml's reader.
 */
function childOf(moddle: Moddle, parent: Descriptor, prefix: string, name: string, typed: () => string | undefined): { property: Property; type: string } | undefined {
  const byName = Object.hasOwn(parent.propertiesByName, `${prefix}:${name}`) ? parent.propertiesByName[`${prefix}:${name}`] : undefined;
  if (byName !== undefined && byName.isAttr !== true) {
    return { property: byName, type: (byName.xml?.serialize === 'xsi:type' ? typed() : undefined) ?? byName.type };
  }
  const lowerCase = xmlOf(moddle, prefix).tagAlias === 'lowerCase';
  const type = `${prefix}:${lowerCase ? name.charAt(0).toUpperCase() + name.slice(1) : name}`;
  const element = typeNamed(moddle, type);
  if (element === undefined) return undefined;
  const property = parent.properties.find((p) => p.isVirtual !== true && p.isReference !== true && element.hasType(p.type));
  return property === undefined ? undefined : { property, type };
}

/**
 * The refusal when an element of `xml` has twice a child the reader holds one of (it keeps the last,
 * without a warning) and the one left out has an attribute or content. Another tool's content is
 * not looked into.
 */
function writtenTwice(moddle: Moddle, xml: string): ContentLossError | undefined {
  const prefixes = ownPrefixes(moddle);
  const byNamespace = new Map([...prefixes].map(([prefix, uri]) => [uri, prefix]));
  /** By depth: the open element's descriptor, and its filled single properties: whether each holds something. */
  const open: ({ descriptor: Descriptor; filled: Map<string, boolean> } | undefined)[] = [];
  for (const [tag, namespaceOf, depth] of resolved(xml)) {
    const prefix = byNamespace.get(namespaceOf(tag.name));
    const parent = open[depth - 1];
    open[depth] = undefined;
    let type: string | undefined;
    if (depth === 0) type = prefix === 'bpmn' ? 'bpmn:Definitions' : undefined;
    else if (parent !== undefined && prefix !== undefined) {
      const typed = (): string | undefined => {
        const value = tag.attrs.find(([name]) => local(name) === 'type' && namespaceOf(name) === XSI_NS)?.[1];
        const of = value === undefined ? undefined : byNamespace.get(namespaceOf(value));
        if (of === undefined) return undefined;
        const typePrefix = xmlOf(moddle, of).typePrefix ?? '';
        return `${of}:${local(value!).startsWith(typePrefix) ? local(value!).slice(typePrefix.length) : local(value!)}`;
      };
      const child = childOf(moddle, parent.descriptor, prefix, local(tag.name), typed);
      type = child?.type;
      if (child !== undefined && child.property.isMany !== true && !MANY_IN_SCHEMA.has(local(child.property.name))) {
        if (parent.filled.get(child.property.name) === true) return new ContentLossError([{ kind: 'lostName', name: tag.name }]);
        EMPTY_END.lastIndex = tag.end;
        const attributes = tag.attrs.some(([name]) => name !== 'xmlns' && !name.startsWith('xmlns:'));
        parent.filled.set(child.property.name, attributes || (tag.kind === 'open' && !EMPTY_END.test(xml)));
      }
    }
    const descriptor = type === undefined ? undefined : typeNamed(moddle, type)?.$descriptor;
    if (descriptor !== undefined) open[depth] = { descriptor, filled: new Map() };
  }
  return undefined;
}

/** Throws when a write of `source` that removes nothing gave an `out` with other namespaces (#1174) or lost a repeated child (#1417). */
export function assertNamespacesKept(moddle: Moddle, source: string, out: string): void {
  const twice = writtenTwice(moddle, source);
  if (twice !== undefined) throw twice;
  if (plainNamespaces(moddle, source)) return;
  const error = namesChanged(moddle, expandedNames(moddle, source), expandedNames(moddle, out));
  if (error !== undefined) throw error;
}

/**
 * bpmn-moddle's XML of `root`. Its writer throws, or warns on the console and leaves the attribute
 * out, when it loses track of a prefix: either is the refusal, in our words. `source` is what `root`
 * was read from.
 */
export async function serialise(moddle: Moddle, root: ModdleElement, options?: { format: boolean }, source = ''): Promise<string> {
  const { warn } = console;
  let dropped = false;
  let pending: Promise<{ xml: string }>;
  // The writer runs inside the call: nothing else can warn while the console is taken.
  console.warn = (...args: unknown[]) => {
    if (String(args[0]).startsWith('missing namespace information')) dropped = true;
    else warn(...args);
  };
  // Random, as the stand-in of an IRI is.
  const standIn = `lilaReturn${Math.random().toString(36).slice(2)}-`;
  const restore = CONTROL_REFERENCE.test(source) && RETURN_AFTER_LINE_FEED.test(source) ? hideReturns(root, standIn) : undefined;
  try {
    pending = moddle.toXML(root, options);
  } finally {
    console.warn = warn;
    restore?.();
  }
  try {
    const { xml } = await pending;
    if (!dropped) {
      const out = referencesKept(source, xml, options?.format === true, standIn);
      // What is left was no reference: gone from an attribute, as the writer has it, and a return in a text.
      return restore === undefined ? out : out.replaceAll(`&#10;${standIn}`, '&#10;').replaceAll(standIn, '\r');
    }
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith('no namespace uri given'))) throw error;
  }
  throw new ContentLossError([{ kind: 'namespaces' }]);
}

/* ------------------------------------------------------------------------------------------- */
/* Tabs and carriage returns written as references (#1417)                                       */
/* ------------------------------------------------------------------------------------------- */

/** A tab or a carriage return written as a reference. */
const CONTROL_REFERENCE = /&#(?:x0*[9dD]|0*(?:9|13));/;
/** A line feed and a return, each as itself or as a reference. */
const RETURN_AFTER_LINE_FEED = /(?:\n|&#(?:x0*[aA]|0*10);)(?:\r|&#(?:x0*[dD]|0*13);)/;
const SPACE_CHARACTER = /&#(?:x[\da-fA-F]+|\d+);|[\t\r\n]/g;
/** What the text of an element is made of between two tags. */
const TEXT_PART = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|([^<]+)/g;

/** An attribute value or the text of an element. */
interface Value {
  /** As written, with CDATA escaped. */
  readonly raw: string;
  /** What it says; the text of an element that has others in it, without the spaces at the end, where the writer indents. */
  readonly says: string;
  readonly from: number;
  readonly to: number;
  /**
   * Where it stands, nearest first; a move or a copy keeps some of them. The element with an id around
   * it and the names from there down (ids of what is in `extensionElements` are not the model's); then
   * that element; then any of the same name and id; then the file.
   */
  readonly places: readonly string[];
}

/**
 * The values of `xml` with a tab, a return, a line feed or a numeric reference. `paths` numbers the
 * paths, so that a deep tree has no long ones: the same map for two texts to be compared. In what the
 * writer `formatted`, a text after an element starts with the line feed that ends the element, and
 * `standIn` is a return (`hideReturns`).
 */
function* spacedValues(xml: string, paths: Map<string, number>, formatted = false, standIn = ''): Generator<Value> {
  const read = (raw: string): string => (standIn === '' ? unescapeXml(raw) : unescapeXml(raw).replaceAll(standIn, '\r'));
  const path = (from: string): number => paths.get(from) ?? (paths.set(from, paths.size), paths.size - 1);
  const spaced = (raw: string): boolean => /[\t\r\n]|&#/.test(raw);
  const open: { at: number; owner: number; kind: number; extension: boolean; nested: boolean; from: number; to: number; text: string }[] = [];
  let last = 0;
  for (const tag of tags(xml)) {
    const parent = open.at(-1);
    if (parent !== undefined && tag.start > last) {
      for (const part of xml.slice(last, tag.start).matchAll(TEXT_PART)) {
        // As the reader does: white space alone between two pieces of markup is nothing.
        const text = part[1]?.replaceAll('&', '&amp;') ?? (part[2] !== undefined && unescapeXml(part[2]).trim() !== '' ? part[2] : '');
        if (text === '') continue;
        const added = formatted && parent.nested && text.startsWith('\n') ? 1 : 0;
        if (parent.text === '') parent.from = last + part.index + added;
        parent.to = last + part.index + part[0].length;
        parent.text += text.slice(added);
      }
    }
    last = tag.end;
    if (tag.kind === 'close') {
      const element = open.pop();
      if (element === undefined || !spaced(element.text)) continue;
      const said = read(element.text);
      // The look-behind tries a run of spaces once: without it a long one is quadratic.
      const says = element.nested ? said.replace(/(?<! ) +$/, '') : said;
      const places = [`${element.at}#`, `${element.owner}`, `${element.kind}#`, ''];
      yield { raw: element.text, says, from: element.from, to: element.to, places };
      continue;
    }
    if (parent !== undefined) parent.nested = true;
    const attribute = (name: string): string => read(tag.attrs.find(([other]) => other === name)?.[1] ?? '');
    const id = collapseSpace(attribute('id'));
    const extension = parent?.extension === true || local(tag.name) === 'extensionElements';
    const named = `/${local(tag.name)} ${id || attribute('ref')}`;
    const kind = path(named);
    const root = id !== '' && !extension;
    const at = path(root ? `#${id}` : `${parent?.at ?? '#'}${named}`);
    const owner = root ? at : (parent?.owner ?? at);
    if (tag.attrs.some(([, raw]) => spaced(raw))) {
      for (const match of xml.slice(tag.start, tag.end).matchAll(ATTRIBUTE)) {
        const [whole, name, double, single] = match;
        const raw = double ?? single ?? '';
        if (!spaced(raw) || name === 'xmlns' || name!.startsWith('xmlns:')) continue;
        const to = tag.start + match.index + whole.length - 1;
        yield { raw, says: read(raw), from: to - raw.length, to, places: [`${at}@${name}`, `${owner}`, `${kind}@${name}`, ''] };
      }
    }
    if (tag.kind === 'open') open.push({ at, owner, kind, extension, nested: false, from: 0, to: 0, text: '' });
  }
}

/**
 * The writer drops, from an attribute, a return right after a line feed. Puts `standIn` for each in the
 * strings of `root`, and returns how to take them out again: it is there only while the writer runs.
 */
function hideReturns(root: ModdleElement, standIn: string): () => void {
  const undo: (() => void)[] = [];
  const seen = new Set<unknown>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const holder = stack.pop();
    if (typeof holder !== 'object' || holder === null || seen.has(holder)) continue;
    seen.add(holder);
    const values = holder as Record<string, unknown>;
    // `$attrs`, where the attributes bpmn-moddle does not know are, is not enumerable.
    for (const key of [...Object.keys(values), '$attrs']) {
      const value = values[key];
      if (typeof value !== 'string') {
        if (key !== '$parent') stack.push(value);
      } else if (value.includes('\n\r')) {
        values[key] = value.replaceAll('\n\r', `\n${standIn}`);
        undo.push(() => (values[key] = value));
      }
    }
  }
  // The white space around a Lila reference is not in the tree: the writer takes it from here (#1426).
  for (const reference of paddedReferences(root)) {
    const { written, read } = reference;
    if (!written.includes('\n\r')) continue;
    const hidden = (text: string): string => text.replaceAll('\n\r', `\n${standIn}`);
    Object.assign(reference, { written: hidden(written), read: hidden(read) });
    undo.push(() => Object.assign(reference, { written, read }));
  }
  return () => undo.forEach((step) => step());
}

/** For each tab, return and line feed of `raw`, the reference that writes the tab or return, or `''`. */
const referencesIn = (raw: string): string[] =>
  [...raw.matchAll(SPACE_CHARACTER)].flatMap(([written]) => {
    const character = unescapeXml(written);
    if (!/^[\t\r\n]$/.test(character)) return [];
    return written.length > 1 && character !== '\n' ? [written] : [''];
  });

/** A value of the file in one place. */
interface Group {
  /** `referencesIn` of each time it stands there. */
  readonly each: string[][];
  /** Whether all of them have references for the same characters. */
  agree: boolean;
  /** How often it stands there in what was written, and how many of those are done. */
  now: number;
  done: number;
}

/**
 * `out`, what bpmn-moddle wrote of the tree it read from `source`, with the tabs and returns that
 * `source` writes as references written so again. moddle-xml writes the character, which XML reads
 * back as a space (a return in text, as a line feed). A value is found by what it says, wherever the
 * change left or copied it. One that `source` has both with references and with the characters is
 * told by its place; where that does not tell, it stays as bpmn-moddle wrote it. `standIn`: `hideReturns`.
 */
function referencesKept(source: string, out: string, formatted: boolean, standIn: string): string {
  if (!CONTROL_REFERENCE.test(source)) return out;
  const paths = new Map<string, number>();
  const held = [...spacedValues(source, paths)].map(({ raw, says, places }) => ({ value: says, references: referencesIn(raw), places }));
  const written = new Set(held.filter(({ references }) => references.some((reference) => reference !== '')).map(({ value }) => value));
  if (written.size === 0) return out;
  const found = new Map<string, Group>();
  for (const { value, references, places } of held) {
    if (!written.has(value)) continue;
    for (const place of places) {
      const group = found.get(`${place} ${value}`);
      if (group === undefined) found.set(`${place} ${value}`, { each: [references], agree: true, now: 0, done: 0 });
      else {
        group.agree &&= references.every((reference, n) => (reference === '') === (group.each[0]![n] === ''));
        group.each.push(references);
      }
    }
  }
  const candidates: { value: Value; groups: Group[] }[] = [];
  for (const value of spacedValues(out, paths, formatted, standIn)) {
    if (!written.has(value.says)) continue;
    const [nearest, ...wider] = value.places.map((place) => found.get(`${place} ${value.says}`));
    if (nearest !== undefined) nearest.now += 1;
    candidates.push({ value, groups: [nearest, ...wider].filter((group) => group !== undefined) });
  }
  const edits: TextEdit[] = [];
  const spaces = new RegExp(`&#10;|[\\t\\r\\n]|${standIn}`, 'g');
  for (const { value, groups } of candidates) {
    // As often in its nearest place as before: the same ones, in the same order.
    const same = groups.find((group) => group.now === group.each.length);
    const references = same?.each[same.done++] ?? groups.find((group) => group.agree)?.each[0];
    if (references === undefined) continue;
    let n = 0;
    const text = value.raw.replace(spaces, (character) => references[n++] || character);
    edits.push({ from: value.from, to: value.to, text });
  }
  return applyEdits(out, edits);
}

/** An element set aside: its source text and where it stood. */
interface Fragment {
  readonly text: string;
  readonly tag: string;
  readonly line: number;
  /** The mark of its parent: fragments of one parent share it. */
  readonly slot: number;
  /** Id of the nearest element around it that has one; `null` when none has. */
  readonly anchor: string | null;
  /** The namespaces in scope where it stood. */
  readonly scope: ReadonlyMap<string, string>;
}

interface Open {
  readonly tag: Tag;
  readonly id: string | undefined;
  readonly scope: ReadonlyMap<string, string>;
  /** Whether it has text of its own (not only white space) between its children. */
  text: boolean;
}

const COMMENTS = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g;

/** Walks the elements of `xml`: `enter` may answer `'skip'` to pass over an element and its content. */
function walkXml(
  xml: string,
  enter: (tag: Tag, stack: readonly Open[], scope: ReadonlyMap<string, string>) => 'skip' | void,
  leave: (open: Open, close: Tag | undefined, stack: readonly Open[]) => void,
): void {
  const stack: Open[] = [];
  let skipping: { depth: number } | undefined;
  let last = 0;
  for (const tag of tags(xml)) {
    if (skipping !== undefined) {
      if (tag.kind === 'open') skipping.depth += 1;
      else if (tag.kind === 'close' && (skipping.depth -= 1) === 0) {
        skipping = undefined;
        last = tag.end;
      }
      continue;
    }
    const parent = stack.at(-1);
    if (parent !== undefined && !parent.text && xml.slice(last, tag.start).replace(COMMENTS, '').trim() !== '') parent.text = true;
    last = tag.end;
    if (tag.kind === 'close') {
      const open = stack.pop();
      if (open !== undefined) leave(open, tag, stack);
      continue;
    }
    const own = declared(tag);
    const scope = own.size === 0 && parent !== undefined ? parent.scope : new Map([...(parent?.scope ?? []), ...own]);
    if (enter(tag, stack, scope) === 'skip') {
      if (tag.kind === 'open') skipping = { depth: 1 };
      continue;
    }
    const open: Open = { tag, id: tag.attrs.find(([attr]) => attr === 'id')?.[1], scope, text: false };
    if (tag.kind === 'self') leave(open, undefined, stack);
    else stack.push(open);
  }
}

/** The end of the element whose opening tag is `tag`. */
function elementEnd(xml: string, tag: Tag): number {
  if (tag.kind === 'self') return tag.end;
  let depth = 1;
  for (const next of tags(xml, tag.end)) {
    if (next.kind === 'open') depth += 1;
    else if (next.kind === 'close' && (depth -= 1) === 0) return next.end;
  }
  return xml.length;
}

/** Offsets where the lines of `xml` start (a line ends at `\r\n`, `\r` or `\n`, as for saxen). */
function lineStarts(xml: string): number[] {
  const starts = [0];
  for (const match of xml.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length);
  return starts;
}

/** 1-based line of `offset`. */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

interface TextEdit {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

/** `xml` with `edits` applied; they do not overlap. One pass, whatever their number. */
function applyEdits(xml: string, edits: TextEdit[]): string {
  const pieces: string[] = [];
  let at = 0;
  for (const edit of edits.sort((x, y) => x.from - y.from || x.to - y.to)) {
    pieces.push(xml.slice(at, edit.from), edit.text);
    at = edit.to;
  }
  pieces.push(xml.slice(at));
  return pieces.join('');
}

/** The mark of the parents of what is set aside: a prefix and a namespace nothing in the file uses. */
interface Mark {
  readonly prefix: string;
  readonly uri: string;
}

/**
 * A mark for `xml`. Neither string stands anywhere in the file, whatever the file calls its own
 * prefixes and namespaces (one that already uses `lilaKept` or this URI included), so a mark is
 * never taken for content of the file, nor content for a mark.
 */
function markFor(xml: string): Mark {
  let n = 0;
  const fresh = (base: string): string => {
    let candidate = base;
    while (xml.includes(candidate)) candidate = `${base}${(n += 1)}`;
    return candidate;
  };
  return { prefix: fresh('lilaKept'), uri: fresh('urn:lila-modeler:kept') };
}

/**
 * `xml` without the elements that start at `starts`, and those elements. The parent of each gets
 * the mark `<prefix>:at="<slot>"`, which bpmn-moddle keeps on the object it reads the parent into.
 */
function setAside(xml: string, starts: ReadonlyMap<number, number>, mark: Mark): { xml: string; fragments: Fragment[]; issues: ContentLossIssue[] } {
  const fragments: Fragment[] = [];
  const issues: ContentLossIssue[] = [];
  const edits: TextEdit[] = [];
  const slots = new Map<Open, number>();
  const inText: { fragment: Fragment; parent: Open }[] = [];
  walkXml(
    xml,
    (tag, stack) => {
      const line = starts.get(tag.start);
      if (line === undefined) return undefined;
      const parent = stack.at(-1);
      const end = elementEnd(xml, tag);
      if (parent === undefined) {
        issues.push({ kind: 'other', detail: `unparsable content <${tag.name}> at line ${line}` });
        return 'skip';
      }
      let slot = slots.get(parent);
      if (slot === undefined) {
        slot = slots.size + 1;
        slots.set(parent, slot);
        const at = parent.tag.start + 1 + parent.tag.name.length;
        edits.push({ from: at, to: at, text: ` xmlns:${mark.prefix}="${mark.uri}" ${mark.prefix}:at="${slot}"` });
      }
      // Its line breaks stay, so that lines keep their numbers in what is read next.
      edits.push({ from: tag.start, to: end, text: xml.slice(tag.start, end).replace(/[^\r\n]/g, '') });
      const anchor = [...stack].reverse().find((open) => open.id !== undefined)?.id ?? null;
      const fragment: Fragment = { text: xml.slice(tag.start, end), tag: tag.name, line, slot, anchor, scope: parent.scope };
      fragments.push(fragment);
      inText.push({ fragment, parent });
      return 'skip';
    },
    () => undefined,
  );
  // Text around a fragment has a position among it that nothing here can keep.
  for (const { fragment, parent } of inText) {
    if (parent.text) issues.push({ kind: 'mixedContent', tag: fragment.tag, parent: parent.tag.name, line: fragment.line });
  }
  return { xml: applyEdits(xml, edits), fragments, issues };
}

/**
 * What bpmn-moddle rewrites without a warning, in a file that is only written thanks to this module.
 *
 * Generic content (another vendor's extension: any element of a namespace bpmn-moddle has no
 * descriptor for, which it reads only inside `extensionElements` and the like) does not come back
 * as it went in: an attribute with the element's own prefix loses it (`x:k` becomes `k`, and takes
 * the place of a `k` that was there), text between child elements moves. So every such element is
 * set aside, outermost first, to go back verbatim: `aside` has their offsets. `lila:` elements are
 * not generic: they are read and written as always, next to them.
 *
 * On an element bpmn-moddle knows, two attributes that differ only in their prefix, one of them
 * of a namespace it knows too, are read into one: an issue. `skip`: elements already set aside.
 */
function vendorContent(xml: string, known: ReadonlySet<string>, skip: ReadonlyMap<number, number>): { aside: Map<number, number>; issues: ContentLossIssue[] } {
  const aside = new Map<number, number>();
  const issues: ContentLossIssue[] = [];
  const starts = lineStarts(xml);
  walkXml(
    xml,
    (tag, _stack, scope) => {
      if (skip.has(tag.start)) return 'skip';
      if (!known.has(scope.get(prefixOf(tag.name)) ?? '')) {
        aside.set(tag.start, lineOf(starts, tag.start));
        return 'skip';
      }
      const names = tag.attrs.map(([name]) => name).filter((name) => name !== 'xmlns' && !name.startsWith('xmlns:'));
      if (names.length < 2) return undefined;
      for (const name of new Set(names.map(local))) {
        const twins = names.filter((other) => local(other) === name);
        if (twins.length > 1 && twins.some((twin) => twin.includes(':') && known.has(scope.get(prefixOf(twin)) ?? ''))) {
          issues.push({ kind: 'twinAttribute', attribute: twins.join(', '), tag: tag.name, line: lineOf(starts, tag.start) });
        }
      }
      return undefined;
    },
    () => undefined,
  );
  return { aside, issues };
}

/** `fragment`'s text, declaring on its own tag the namespaces it uses that `scope` binds otherwise. */
function withNamespaces(fragment: Fragment, scope: ReadonlyMap<string, string>): string {
  const first = tags(fragment.text).next().value as Tag;
  const own = declared(first);
  const used = new Set<string>();
  for (const tag of tags(fragment.text)) {
    if (tag.kind === 'close') continue;
    used.add(prefixOf(tag.name));
    for (const [name] of tag.attrs) if (name.includes(':') && !name.startsWith('xmlns:')) used.add(prefixOf(name));
  }
  let extra = '';
  for (const [prefix, uri] of fragment.scope) {
    if (own.has(prefix) || scope.get(prefix) === uri) continue;
    // A prefix may also be used inside a value (`xsi:type="tns:Thing"`, a QName as content).
    if (!used.has(prefix) && (prefix === '' || !fragment.text.includes(`${prefix}:`))) continue;
    // The value is as it was written: it has no quote of the kind that held it.
    const quote = uri.includes('"') ? "'" : '"';
    extra += ` xmlns${prefix === '' ? '' : `:${prefix}`}=${quote}${uri}${quote}`;
  }
  if (extra === '') return fragment.text;
  const cut = first.start + 1 + first.name.length;
  return fragment.text.slice(0, cut) + extra + fragment.text.slice(cut);
}

/**
 * `xml` (bpmn-moddle's output) with `fragments` back inside the elements that carry their marks,
 * and the marks taken off. A fragment whose mark is gone went with `removed` (and `ids`, those the
 * tree has now, no longer has its anchor), or has nowhere to go.
 */
function putBack(xml: string, fragments: readonly Fragment[], { prefix }: Mark, removed: (anchor: string) => boolean, ids: ReadonlySet<string>): string {
  const bySlot = new Map<number, Fragment[]>();
  for (const fragment of fragments) {
    const held = bySlot.get(fragment.slot);
    if (held === undefined) bySlot.set(fragment.slot, [fragment]);
    else held.push(fragment);
  }
  const found = new Map<number, number>();
  const edits: TextEdit[] = [];
  const unmark = (tag: string): string =>
    tag.replace(new RegExp(`\\s+xmlns:${prefix}\\s*=\\s*(?:"[^"]*"|'[^']*')`), '').replace(new RegExp(`\\s+${prefix}:at\\s*=\\s*(?:"[^"]*"|'[^']*')`), '');
  walkXml(
    xml,
    () => undefined,
    (open, close) => {
      const mark = open.tag.attrs.find(([name]) => name === `${prefix}:at`);
      if (mark === undefined) return;
      const slot = Number(mark[1]);
      found.set(slot, (found.get(slot) ?? 0) + 1);
      const texts = (bySlot.get(slot) ?? []).map((fragment) => withNamespaces(fragment, open.scope));
      // The line of the tag the fragments go before (or into), when the tag starts that line.
      const lead = (at: number): string | undefined => {
        const indent = xml.slice(xml.lastIndexOf('\n', at - 1) + 1, at);
        return indent.trim() === '' ? indent : undefined;
      };
      const head = unmark(xml.slice(open.tag.start, open.tag.end));
      if (close !== undefined) {
        edits.push({ from: open.tag.start, to: open.tag.end, text: head });
        const indent = lead(close.start);
        if (indent === undefined) edits.push({ from: close.start, to: close.start, text: texts.join('') });
        else edits.push({ from: close.start - indent.length, to: close.start - indent.length, text: texts.map((text) => `${indent}  ${text}\n`).join('') });
        return;
      }
      // `<parent … />` opens up to hold them.
      const indent = lead(open.tag.start);
      const body = indent === undefined ? texts.join('') : `\n${texts.map((text) => `${indent}  ${text}\n`).join('')}${indent}`;
      edits.push({ from: open.tag.start, to: open.tag.end, text: `${head.slice(0, -2).trimEnd()}>${body}</${open.tag.name}>` });
    },
  );
  const lost: ContentLossIssue[] = [];
  for (const [slot, held] of bySlot) {
    const times = found.get(slot) ?? 0;
    if (times === 1) continue;
    // Gone with an element the change removed on purpose: so is what it held. Anything else (the
    // parent rebuilt, or copied) leaves the fragment without the one place it came from.
    if (times === 0 && held.every((fragment) => fragment.anchor !== null && removed(fragment.anchor) && !ids.has(fragment.anchor))) continue;
    lost.push(...held.map((fragment): ContentLossIssue => ({ kind: 'misplaced', tag: fragment.tag, line: fragment.line, anchor: fragment.anchor ?? '' })));
  }
  if (lost.length > 0) throw new ContentLossError(lost);
  const out = applyEdits(xml, edits);
  if (out.includes(prefix)) throw new ContentLossError([{ kind: 'other', detail: `the mark ${prefix} of the kept elements is still in the output` }]);
  return out;
}

/* ------------------------------------------------------------------------------------------- */
/* Warnings                                                                                      */
/* ------------------------------------------------------------------------------------------- */

const UNPARSABLE = /^unparsable content ([\s\S]*?) ?detected\n\tline: (\d+)\n\tcolumn: (\d+)\n\tnested error: ([\s\S]*)$/;

interface Sorted {
  /** Elements to set aside: offset of the opening tag → 1-based line. */
  readonly aside: Map<number, number>;
  readonly unresolved: ModdleWarning[];
  readonly issues: ContentLossIssue[];
}

function sort(xml: string, warnings: readonly ModdleWarning[]): Sorted {
  const sorted: Sorted = { aside: new Map(), unresolved: [], issues: [] };
  let starts: number[] | undefined;
  for (const warning of warnings) {
    const message = typeof warning?.message === 'string' ? warning.message : String(warning);
    if (message.startsWith('unsupported document encoding ')) continue;
    if (message.startsWith('unknown attribute ') && warning.element !== undefined && typeof warning.property === 'string') {
      // Without a prefix it is written back as it is; with one (`bpmn:thing`) it would lose it.
      if (warning.property.includes(':')) {
        sorted.issues.push({ kind: 'prefixedAttribute', attribute: warning.property, element: warning.element.id ?? warning.element.$type });
      }
      continue;
    }
    if (message.startsWith('unresolved reference ') && warning.element !== undefined && warning.property !== undefined) {
      sorted.unresolved.push(warning);
      continue;
    }
    const match = UNPARSABLE.exec(message);
    if (match === null) {
      sorted.issues.push({ kind: 'other', detail: message });
      continue;
    }
    const [, data, lineText, columnText, nested] = match as unknown as [string, string, string, string, string];
    const line = Number(lineText) + 1;
    const tag = data.replace(/^<|>$/g, '').trim();
    const quoted = /<([\s\S]*)>$/.exec(nested)?.[1] ?? '';
    if (nested.startsWith('duplicate ID ')) sorted.issues.push({ kind: 'duplicateId', id: quoted, tag, line });
    else if (nested.startsWith('illegal ID ')) sorted.issues.push({ kind: 'illegalId', id: quoted, tag, line });
    else if (nested.startsWith('reserved ID ')) sorted.issues.push({ kind: 'reservedId', id: quoted, tag, line });
    else if (nested.startsWith('unexpected body text ')) sorted.issues.push({ kind: 'strayText', text: quoted.trim().replace(/\s+/g, ' '), line });
    else if (nested.startsWith('unrecognized element ') || nested.startsWith('unknown type ')) {
      // saxen's line and column are 0-based.
      starts ??= lineStarts(xml);
      const offset = line - 1 < starts.length ? starts[line - 1]! + Number(columnText) : -1;
      if (offset >= 0 && xml[offset] === '<' && /[^/!?]/.test(xml[offset + 1] ?? '')) sorted.aside.set(offset, line);
      else sorted.issues.push({ kind: 'other', detail: message });
    } else sorted.issues.push({ kind: 'other', detail: message });
  }
  return sorted;
}

/* ------------------------------------------------------------------------------------------- */
/* References                                                                                    */
/* ------------------------------------------------------------------------------------------- */

interface Dangling {
  readonly element: ModdleElement;
  /** Qualified name of the property (`bpmn:messageRef`). */
  readonly name: string;
  readonly isMany: boolean;
  /** Every id the property had in the file, in order, and which of them no element has. */
  readonly ids: readonly string[];
  readonly missing: ReadonlySet<number>;
  /** The id of the element, or of the nearest element around it that has one. */
  readonly owner: string | undefined;
}

function dangling(
  unresolved: readonly ModdleWarning[],
  references: readonly { element: ModdleElement; property: string; id: string }[],
): Dangling[] {
  const result: Dangling[] = [];
  const seen = new Map<ModdleElement, Set<string>>();
  for (const { element, property: name } of unresolved) {
    if (element === undefined || name === undefined) continue;
    const names = seen.get(element) ?? new Set<string>();
    seen.set(element, names);
    if (names.has(name)) continue;
    names.add(name);
    const property = element.$descriptor?.propertiesByName[name];
    if (property === undefined) continue;
    const mine = references.filter((r) => r.element === element && r.property === name);
    const missing = new Set(mine.flatMap((r, index) => (unresolved.some((w) => w.element === element && w.property === name && w.value === r.id) ? [index] : [])));
    let holder: ModdleElement | undefined = element;
    while (holder !== undefined && typeof holder.id !== 'string') holder = holder.$parent;
    result.push({ element, name, isMany: property.isMany === true, ids: mine.map((r) => r.id), missing, owner: holder?.id });
  }
  return result;
}

/** The elements bpmn-moddle knows the type of that `root` contains, itself included. */
function* contained(root: ModdleElement): Generator<ModdleElement> {
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      stack.push(...(value as unknown[]));
      continue;
    }
    const element = value as ModdleElement & Record<string, unknown>;
    // Generic content (another vendor's extension) is not part of the model: its `id` is no id.
    if (typeof element.$type !== 'string' || element.$descriptor === undefined || element.$descriptor.isGeneric === true) continue;
    yield element;
    // References are not enumerable on a moddle element: its own keys are what it contains.
    for (const key of Object.keys(element)) if (key !== '$parent') stack.push(element[key]);
  }
}

/**
 * Puts the ids no element has back where they were, as stand-ins that carry only the id (all the
 * serialiser reads of a reference), and returns how to take them out again. A single reference an
 * edit has set since keeps what the edit gave it. An element the edit replaced by another of the
 * same id (`setType`) hands them to its replacement, when that has the property too.
 */
function standIn(danglings: readonly Dangling[], root: ModdleElement, removed: ReadonlySet<string>): () => void {
  const tree = new Set<ModdleElement>();
  const byId = new Map<string, ModdleElement>();
  for (const element of contained(root)) {
    tree.add(element);
    if (typeof element.id === 'string') byId.set(element.id, element);
  }
  const undo: (() => void)[] = [];
  const issues: ContentLossIssue[] = [];
  for (const { element, name, isMany, ids, missing, owner } of danglings) {
    let target = element;
    if (!tree.has(element)) {
      const lost = (): void => {
        for (const index of missing) issues.push({ kind: 'danglingRef', property: local(name), ref: ids[index]!, element: owner ?? element.$type });
      };
      const replacement = typeof element.id === 'string' ? byId.get(element.id) : undefined;
      if (replacement !== undefined) {
        const property = replacement.$descriptor?.propertiesByName[name];
        if (property === undefined || property.isReference !== true || (property.isMany === true) !== isMany) {
          lost();
          continue;
        }
        target = replacement;
      } else if (owner !== undefined && removed.has(owner) && !byId.has(owner)) {
        // Removed on purpose, with what it referred to.
        continue;
      } else {
        lost();
        continue;
      }
    }
    if (!isMany) {
      if (target.get?.(name) !== undefined) continue;
      target.set?.(name, { id: ids[ids.length - 1]! });
      undo.push(() => target.set?.(name, undefined));
      continue;
    }
    const collection = target.get?.(name) as { id?: unknown }[] | undefined;
    if (collection === undefined) continue;
    const before = [...collection];
    // The list as it was read, each id in its place; the references still there are matched in
    // order (one that repeats, each time), and what the edit added stays where the edit put it.
    const next: { id?: unknown }[] = [];
    let from = 0;
    for (const [index, id] of ids.entries()) {
      if (missing.has(index)) {
        next.push({ id });
        continue;
      }
      const at = collection.findIndex((entry, position) => position >= from && entry?.id === id);
      if (at === -1) continue;
      next.push(...collection.slice(from, at + 1));
      from = at + 1;
    }
    next.push(...collection.slice(from));
    collection.splice(0, collection.length, ...next);
    undo.push(() => collection.splice(0, collection.length, ...before));
  }
  const restore = (): void => {
    for (const step of undo) step();
  };
  if (issues.length > 0) {
    restore();
    throw new ContentLossError(issues);
  }
  return restore;
}

/* ------------------------------------------------------------------------------------------- */

/**
 * Every `<lila:attributeDefinition options="a,b">` of `xml` (#1042). `options` is the one list among
 * Lila's elements: written as an attribute, bpmn-moddle keeps its text where the list goes, without a
 * warning. The model reads; reading that definition (`readAnnotations`) or writing it throws.
 */
export function listAttributeIssues(xml: string): ContentLossIssue[] {
  // Nearly every file: no attribute of that name anywhere.
  if (!/options\s*=/.test(xml)) return [];
  const issues: ContentLossIssue[] = [];
  let starts: number[] | undefined;
  walkXml(
    xml,
    (tag, _stack, scope) => {
      const lila = (name: string): boolean => unescapeXml(scope.get(prefixOf(name)) ?? '') === LILA_MODDLE.lila.uri;
      if (local(tag.name) !== 'attributeDefinition' || !lila(tag.name)) return;
      if (!tag.attrs.some(([name]) => name === 'options' || (local(name) === 'options' && name.includes(':') && lila(name)))) return;
      starts ??= lineStarts(xml);
      const id = tag.attrs.find(([name]) => name === 'id')?.[1] ?? '';
      issues.push({ kind: 'listAttribute', tag: tag.name, id: unescapeXml(id), line: lineOf(starts, tag.start) });
    },
    () => undefined,
  );
  return issues;
}

/** For a `catch`: throws the raw `TypeError` such a list gives (#1042) as the refusal that names it, anything else as it is. */
export function namedListCrash(xml: string, error: unknown): never {
  const lists = error instanceof TypeError ? listAttributeIssues(xml) : [];
  throw lists.length > 0 ? new ContentLossError(lists) : error;
}

/**
 * Reads `xml` with bpmn-moddle (and Lila's extensions) for a writer. Throws `ContentLossError`
 * when the file has content that neither bpmn-moddle nor this module can carry to the output.
 *
 * `readOnly`, for a caller that never calls `write`: an id outside ASCII is read, not refused
 * (#1072). Everything else refuses as for a writer, since its element or text is not in the tree.
 */
export async function readLossless(source: string, { readOnly = false } = {}): Promise<LosslessBpmn> {
  const moddle = BpmnModdle(LILA_MODDLE, { unicodeIds: readOnly });
  /** `write`, refused too when it would not keep the namespaces of the file (#1174). */
  const guarded = async (write: LosslessBpmn['write']): Promise<LosslessBpmn['write']> => {
    if (readOnly) return write;
    const twice = writtenTwice(moddle, source);
    const whole: LosslessBpmn['write'] = async (options) => {
      const out = await write(options);
      if (twice !== undefined) throw twice;
      return out;
    };
    if (plainNamespaces(moddle, source)) return whole;
    const before = expandedNames(moddle, source);
    // Asked now, of the model as read, so that what a change removes later is not taken for lost.
    const asRead = await write().then(
      (out) => namesChanged(moddle, before, expandedNames(moddle, out)),
      (error: unknown) => error,
    );
    return async (options) => {
      const out = await whole(options);
      const error = asRead ?? namesGained(moddle, before, expandedNames(moddle, out));
      if (error !== undefined) throw error;
      return out;
    };
  };
  // From here on `xml` is the file with stand-ins for the IRIs that need escaping (#1148).
  // A reader of the model sees the attributes as the file names them.
  const { xml, restore: restoreIris } = readOnly ? shieldIris(source) : shield(moddle, source);
  let read = await moddle.fromXML(xml);
  // The common case, and the only one before #724: nothing to carry, bpmn-moddle's output as it is.
  if (read.warnings.length === 0) {
    const root = read.rootElement;
    const write = async (): Promise<string> => {
      assertPrefixesFree(source);
      const out = await serialise(moddle, root, { format: true }, xml).catch((error: unknown) => namedListCrash(source, error));
      return namespacesKept(moddle, restoreIris(out), root);
    };
    return { moddle, root, reserved: new Set(), holds: () => false, write: await guarded(write) };
  }

  let sorted = sort(xml, read.warnings);
  let fragments: Fragment[] = [];
  const mark = markFor(xml);
  /** What the tree was read from. */
  let parsed = xml;
  if (sorted.issues.length === 0) {
    const vendor = vendorContent(xml, new Set(moddle.getPackages().map((pkg) => pkg.uri)), sorted.aside);
    sorted.issues.push(...vendor.issues);
    const aside = new Map([...sorted.aside, ...vendor.aside]);
    if (sorted.issues.length === 0 && aside.size > 0) {
      const cut = setAside(xml, aside, mark);
      fragments = cut.fragments;
      parsed = cut.xml;
      read = await moddle.fromXML(cut.xml);
      sorted = sort(cut.xml, read.warnings);
      sorted.issues.push(...cut.issues);
      // Whatever is still unreadable is not something this module knows how to carry.
      for (const line of sorted.aside.values()) sorted.issues.push({ kind: 'other', detail: `unparsable content at line ${line}` });
    }
  }
  if (sorted.issues.length > 0) throw new ContentLossError(sorted.issues);

  const root = read.rootElement;
  const danglings = dangling(sorted.unresolved, read.references);
  const reserved = new Set<string>();
  for (const { ids, missing } of danglings) for (const index of missing) reserved.add(ids[index]!);
  for (const fragment of fragments) {
    for (const tag of tags(fragment.text)) for (const [name, value] of tag.attrs) if (name === 'id') reserved.add(value);
  }
  /** Shape or edge id → id of the element it draws, as read. */
  const drawn = new Map<string, string>();
  for (const element of contained(root)) {
    if (typeof element.id === 'string' && typeof element.bpmnElement?.id === 'string') drawn.set(element.id, element.bpmnElement.id);
  }
  const write: LosslessBpmn['write'] = async (options = {}) => {
    assertPrefixesFree(source);
    const removed = new Set(options.removed ?? []);
    const restore = standIn(danglings, root, removed);
    let out: string;
    try {
      out = await namespacesKept(moddle, await serialise(moddle, root, { format: true }, parsed), root, restoreIris);
    } catch (error) {
      namedListCrash(source, error);
    } finally {
      restore();
    }
    if (fragments.length === 0) return restoreIris(out);
    const ids = new Set<string>();
    for (const element of contained(root)) if (typeof element.id === 'string') ids.add(element.id);
    // The drawing of a removed element is removed with it.
    const gone = (anchor: string): boolean => removed.has(anchor) || removed.has(drawn.get(anchor) ?? '');
    return restoreIris(putBack(out, fragments, mark, gone, ids));
  };
  return {
    moddle,
    root,
    reserved,
    holds: (element) => element.$attrs?.[`${mark.prefix}:at`] !== undefined,
    write: await guarded(write),
  };
}
