/// <reference path="./moddle-xml.d.ts" />
/**
 * The one BPMN reader of the engine and the web app (#762).
 *
 * moddle-xml keeps the elements it has read in a plain `{}` (`elementsById`), so an id named like
 * an `Object.prototype` member (`constructor`, `toString`, `valueOf`, `hasOwnProperty`) looked
 * already taken: the element was dropped as a "duplicate ID". This is `BpmnModdle` with that map
 * made prototype-less, through moddle-xml's public `Reader` and nothing patched.
 *
 * `__proto__` stays out, by name: the scenario cannot key an element with it (`extends` and the
 * schema drop it against prototype pollution), and every record keyed by element id would write
 * its prototype instead.
 */

import { BpmnModdle as createModdle } from 'bpmn-moddle';
import { Reader } from 'moddle-xml';
import { collapseSpace, trimSpace, unescapeXml } from './ids.js';
import { LILA_MODDLE } from './moddle-extensions.js';

/** Nodo del árbol moddle. Solo los campos que lee el parser. */
export interface ModdleElement {
  $type: string;
  id: string;
  name?: string;
  /** Elemento que lo contiene; `undefined` en `bpmn:Definitions`. */
  $parent?: ModdleElement;
  /** `bpmn:Definitions` */
  rootElements?: ModdleElement[];
  exporter?: string;
  exporterVersion?: string;
  /** `bpmn:Process` / `bpmn:SubProcess` */
  isExecutable?: boolean;
  flowElements?: ModdleElement[];
  laneSets?: ModdleElement[];
  triggeredByEvent?: boolean;
  /** `bpmn:LaneSet` */
  lanes?: ModdleElement[];
  /** `bpmn:Lane` */
  childLaneSet?: ModdleElement;
  flowNodeRef?: ModdleElement[];
  /** eventos */
  eventDefinitions?: ModdleElement[];
  eventDefinitionRef?: ModdleElement[];
  parallelMultiple?: boolean;
  /** `bpmn:BoundaryEvent` */
  attachedToRef?: ModdleElement;
  cancelActivity?: boolean;
  /** `bpmn:EventBasedGateway` */
  instantiate?: boolean;
  eventGatewayType?: string;
  /** `bpmn:Activity` */
  loopCharacteristics?: ModdleElement;
  startQuantity?: number;
  completionQuantity?: number;
  /** `bpmn:MultiInstanceLoopCharacteristics` (ADR-033 § 4) */
  isSequential?: boolean;
  loopCardinality?: ModdleElement;
  /** `bpmn:Expression` / `bpmn:FormalExpression` */
  body?: string;
  /** `bpmn:SequenceFlow` (referencias ya resueltas por moddle) */
  sourceRef?: ModdleElement;
  targetRef?: ModdleElement;
  conditionExpression?: ModdleElement;
  /** flujo por defecto de un gateway o actividad */
  default?: ModdleElement;
  /** `bpmn:documentation` de cualquier elemento */
  documentation?: ModdleElement[];
  /** texto de un `bpmn:Documentation` */
  text?: string;
  /** `bpmn:extensionElements` */
  extensionElements?: ModdleElement;
  /** hijos de `bpmn:ExtensionElements` */
  values?: ModdleElement[];
  /** `bpmn:Collaboration` */
  participants?: ModdleElement[];
  /** `bpmn:Participant` */
  processRef?: ModdleElement;
  messageFlows?: ModdleElement[];
  conversations?: ModdleElement[];
  conversationNodes?: ModdleElement[];
  artifacts?: ModdleElement[];
  /** atributos de los elementos `lila:` */
  type?: string;
  roleRef?: string;
  ref?: string;
  value?: string;
  /** `lila:attributeDefinition` (#509); its `default` is a string, not the gateway's flow above. */
  appliesTo?: string;
  options?: ModdleElement[];
  /** Attributes of namespaces moddle does not know, by qualified name. */
  $attrs?: Record<string, unknown>;
  /** A property by qualified name, known (`bioc:fill`, `color:border-color`) or not. */
  get?(name: string): unknown;
  set?(name: string, value: unknown): void;
  /** The type's descriptor: its properties by qualified name (`bpmn:messageRef`). */
  $descriptor?: {
    /** A generic element: content of a namespace bpmn-moddle has no descriptor for. */
    isGeneric?: boolean;
    propertiesByName: Record<string, { name: string; isMany?: boolean; isReference?: boolean } | undefined>;
  };
  /** `bpmn:Definitions` → `bpmndi:BPMNDiagram` → `bpmndi:BPMNPlane` (DI, read by `render-svg.ts`). */
  diagrams?: ModdleElement[];
  plane?: ModdleElement;
  planeElement?: ModdleElement[];
  /** `bpmndi:BPMNShape` / `BPMNEdge` / `BPMNPlane` */
  bpmnElement?: ModdleElement;
  bounds?: { x: number; y: number; width: number; height: number };
  waypoint?: { x: number; y: number }[];
  label?: ModdleElement;
  isExpanded?: boolean;
  isHorizontal?: boolean;
  isMarkerVisible?: boolean;
  /** `bpmn:BoundaryEvent` / event sub-process start */
  isInterrupting?: boolean;
}

/**
 * Aviso que moddle-xml recoge en vez de lanzar, por dos motivos distintos: una referencia que
 * no se pudo resolver (`property` es la propiedad rota, p. ej. `bpmn:sourceRef`, `element` el
 * elemento que la declara) o un elemento entero descartado al leer el XML ("unparsable
 * content", con la razón en `error.message`: `illegal ID <...>` o `unknown type <...>`).
 */
export interface ModdleWarning {
  message: string;
  error?: { message: string };
  element?: ModdleElement;
  property?: string;
  /** The id an unresolved reference names. */
  value?: unknown;
}

/** A reference as read: `property` (qualified) of `element` names the element with the id `id`. */
export interface ModdleReference {
  element: ModdleElement;
  property: string;
  id: string;
}

export interface Moddle {
  fromXML(
    xml: string,
    typeName?: string,
  ): Promise<{
    rootElement: ModdleElement;
    warnings: ModdleWarning[];
    references: ModdleReference[];
    elementsById: Record<string, ModdleElement>;
  }>;
  toXML(element: ModdleElement, options?: unknown): Promise<{ xml: string }>;
  create(type: string, attrs?: Record<string, unknown>): ModdleElement;
  /** The packages (namespaces) this moddle has a descriptor for. */
  getPackages(): { uri: string; prefix: string }[];
}

/**
 * A name of XML 1.0 without a colon that has a character outside ASCII (`Táche_1`). moddle-xml
 * tests ids with an ASCII pattern and drops the whole element of one that fails (#1072).
 */
const NAME_START = 'A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}\\u{200D}' +
  '\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}';
const NON_ASCII_NAME = new RegExp(`^(?=.*[^\\0-\\x7F])[${NAME_START}][${NAME_START}\\-.0-9\\u{B7}\\u{300}-\\u{36F}\\u{203F}\\u{2040}]*$`, 'u');

/** Gets moddle-xml's root handler before a read, to watch the elements as they are read. */
export type Observe = (rootHandler: object) => void;

/** `unicodeIds`: for a reader that never writes the tree back, see `NON_ASCII_NAME`. */
export function BpmnModdle(
  packages?: Record<string, unknown>,
  { unicodeIds = false, observe }: { unicodeIds?: boolean; observe?: Observe } = {},
): Moddle {
  return idSafe(createModdle(packages), unicodeIds, observe);
}

/** By moddle, the new id of each one `sanitizeXmlIds` rewrote, as the reader would read the old one. */
const renames = new WeakMap<object, ReadonlyMap<string, string>>();

/**
 * For a moddle that reads what `sanitizeXmlIds` returned: a reference its text pass missed (white
 * space, a comment or CDATA around the id) takes the new id too (#1316).
 */
export function renameReferences(moddle: object, sanitizedToOriginal: ReadonlyMap<string, string>): void {
  renames.set(moddle, new Map([...sanitizedToOriginal].map(([sanitized, original]) => [unescapeXml(original), sanitized])));
}

/** The property of each Lila element that names something: `ref`, or `roleRef` of a responsibility. */
const LILA_REFERENCES: ReadonlyMap<string, 'ref' | 'roleRef'> = new Map(
  Object.values(LILA_MODDLE).flatMap(({ prefix, types }) =>
    types.flatMap(({ name, properties }) =>
      properties.flatMap((property) => {
        // The `ref` of an attribute value names a definition of the file, not a catalog object.
        if (name === 'AttributeValue' || (property.name !== 'ref' && property.name !== 'roleRef')) return [];
        return [[`${prefix}:${name}`, property.name as 'ref' | 'roleRef'] as const];
      }),
    ),
  ),
);

interface Padded {
  element: Record<string, unknown>;
  property: string;
  written: string;
  read: string;
}

/** By the root read, the Lila references the file writes with white space around them. */
const padded = new WeakMap<object, Padded[]>();

/**
 * Reads each Lila reference without the white space around its id (#1426), and keeps what the file
 * says so that a write of an untouched one gives it back.
 */
function trimReferences(root: object | undefined, elements: readonly Record<string, unknown>[]): void {
  const found: Padded[] = [];
  for (const element of elements) {
    const property = LILA_REFERENCES.get(element['$type'] as string);
    const written = property === undefined ? undefined : element[property];
    if (property === undefined || typeof written !== 'string') continue;
    const read = trimSpace(written);
    if (read === written) continue;
    element[property] = read;
    found.push({ element, property, written, read });
  }
  if (root !== undefined && found.length > 0) padded.set(root, found);
}

/** The padded Lila references of the tree read as `root`, for what rewrites values before a write (#1417). */
export const paddedReferences = (root: object): readonly { written: string; read: string }[] => padded.get(root) ?? [];

/** `moddle.toXML` with the references of `trimReferences` as the file has them, but for those changed since. */
function writeAsRead(moddle: Moddle): void {
  const write = moddle.toXML;
  if (write === undefined) return;
  moddle.toXML = function (root, options) {
    const same = (padded.get(root) ?? []).filter(({ element, property, read }) => element[property] === read);
    for (const { element, property, written } of same) element[property] = written;
    try {
      // The writer runs inside the call, before its promise: the tree is put back at once.
      return write.call(this, root, options);
    } finally {
      for (const { element, property, read } of same) element[property] = read;
    }
  };
}

/** A character reference that can be above U+FFFF. Nearly every file has none and is read as it is. */
const MAY_BE_ASTRAL = /&#(?:x0*[1-9A-Fa-f][0-9A-Fa-f]{4}|0*[1-9][0-9]{4})/;

/** The comments, CDATA sections, PIs and `<!` declarations of `xml`, in order, ended where saxen ends them. */
function* literalSpans(xml: string): Generator<readonly [from: number, to: number]> {
  /** Past the next `end` from `from`; the end of the text without one. */
  const past = (end: string, from: number): number => {
    const at = xml.indexOf(end, from);
    return at === -1 ? xml.length : at + end.length;
  };
  /** Past the `>` of the tag at `from`: the one inside a quoted value does not end it. */
  const pastTag = (from: number): number => {
    const stop = /[>"']/g;
    stop.lastIndex = from;
    for (let found = stop.exec(xml); found !== null; found = stop.exec(xml)) {
      if (found[0] === '>') return stop.lastIndex;
      const close = xml.indexOf(found[0], stop.lastIndex);
      if (close !== -1) stop.lastIndex = close + 1;
    }
    return xml.length;
  };
  let to: number;
  for (let from = xml.indexOf('<'); from !== -1; from = xml.indexOf('<', to)) {
    if (xml.startsWith('<![CDATA[', from)) to = past(']]>', from);
    else if (xml.startsWith('<!--', from)) to = past('-->', from);
    else if (xml.startsWith('<?', from)) to = past('?>', from);
    else {
      to = pastTag(from);
      if (xml[from + 1] !== '!') continue;
    }
    yield [from, to];
  }
}

/** A reference that was replaced: where its character stands in the new text, and how much shorter the text is up to it. */
interface Cut {
  readonly at: number;
  readonly removed: number;
}

/**
 * `xml` with each reference to a character above U+FFFF (`&#x1F600;`, `&#128512;`) as the character
 * itself: saxen decodes it with `String.fromCharCode`, which reads U+F600 (#1444). Only where saxen
 * decodes: not in a comment, CDATA or a PI. Every other reference stays, an invalid one included.
 */
function astralCharacters(xml: string): { readonly xml: string; readonly cuts: readonly Cut[] } {
  const cuts: Cut[] = [];
  if (!MAY_BE_ASTRAL.test(xml)) return { xml, cuts };
  const spans = literalSpans(xml);
  let span = spans.next().value;
  const pieces: string[] = [];
  let kept = 0;
  let removed = 0;
  for (const match of xml.matchAll(/&#(?:x([0-9A-Fa-f]+)|([0-9]+));/g)) {
    const code = match[1] === undefined ? Number(match[2]) : Number.parseInt(match[1], 16);
    if (!(code > 0xffff && code <= 0x10ffff)) continue;
    while (span !== undefined && span[1] <= match.index) span = spans.next().value;
    if (span !== undefined && span[0] <= match.index) continue;
    const character = String.fromCodePoint(code);
    pieces.push(xml.slice(kept, match.index), character);
    kept = match.index + match[0].length;
    const at = match.index - removed;
    removed += match[0].length - character.length;
    cuts.push({ at, removed });
  }
  if (cuts.length === 0) return { xml, cuts };
  pieces.push(xml.slice(kept));
  return { xml: pieces.join(''), cuts };
}

/**
 * The `line` and `column` moddle-xml puts in a message, as those of the text before `cuts`: whoever
 * reads them looks in the file (`readLossless`, a person). A reference has no line break.
 */
function inTheFile(xml: string, cuts: readonly Cut[]): (message: string) => string {
  let starts: number[] | undefined;
  /** How much shorter than the file the text is before `offset`. */
  const removedBefore = (offset: number): number => {
    let low = 0;
    let high = cuts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cuts[middle]!.at < offset) low = middle + 1;
      else high = middle;
    }
    return cuts[low - 1]?.removed ?? 0;
  };
  return (message) =>
    message.replace(/(\n\tline: (\d+)\n\tcolumn: )(\d+)/, (whole, head: string, line: string, column: string) => {
      starts ??= [0, ...Array.from(xml.matchAll(/\r\n|\r|\n/g), (end) => end.index + end[0].length)];
      const from = starts[Number(line)];
      if (from === undefined) return whole;
      return `${head}${Number(column) + removedBefore(from + Number(column)) - removedBefore(from)}`;
    });
}

/** `moddle`'s read of `xml`, with characters above U+FFFF read right and positions those of `xml`. */
async function readAstral(xml: string, read: (xml: string) => ReturnType<Moddle['fromXML']>): ReturnType<Moddle['fromXML']> {
  const decoded = astralCharacters(xml);
  if (decoded.cuts.length === 0) return read(xml);
  const restore = inTheFile(decoded.xml, decoded.cuts);
  const fix = (warnings: readonly { message: string }[] | undefined): void => {
    for (const warning of warnings ?? []) warning.message = restore(warning.message);
  };
  try {
    const result = await read(decoded.xml);
    fix(result.warnings);
    return result;
  } catch (error) {
    if (error instanceof Error) {
      error.message = restore(error.message);
      fix((error as Error & { warnings?: { message: string }[] }).warnings);
    }
    throw error;
  }
}

/**
 * Makes `moddle.fromXML` safe for those ids, and reads a reference whatever white space surrounds
 * it (`collapseSpace`, and `trimReferences` for the Lila ones, which `moddle.toXML` writes back);
 * bpmn-js reads with its own instance of moddle.
 */
export function idSafe<T extends object>(moddle: T, unicodeIds = false, observe?: Observe): T {
  const target = moddle as unknown as Moddle;
  writeAsRead(target);
  target.fromXML = (xml, typeName = 'bpmn:Definitions') => {
    // The same three steps as `BpmnModdle.prototype.fromXML`.
    const reader = new Reader({ model: target, lax: true });
    const rootHandler = reader.handler(typeName);
    let context: unknown;
    const read: Record<string, unknown>[] = [];
    Object.defineProperty(rootHandler, 'context', {
      get: () => context,
      set: (created: ReadContext) => {
        created.elementsById = Object.create(null) as Record<string, unknown>;
        const add = created.addElement;
        created.addElement = function (element) {
          // Thrown here, a lax reader reports it as it does an illegal or a repeated id. Only for
          // the types whose `id` identifies them (moddle-xml's own test): a `lila:` definition
          // id is not one.
          if (element?.id === '__proto__' && element.$descriptor?.idProperty !== undefined) throw new Error('reserved ID <__proto__>');
          const id = element?.id;
          if (unicodeIds && element?.$descriptor?.idProperty !== undefined && typeof id === 'string' && NON_ASCII_NAME.test(id)) {
            // What moddle-xml does after its own test.
            if (this.elementsById[id] !== undefined) throw new Error(`duplicate ID <${id}>`);
            this.elementsById[id] = element;
            return;
          }
          add.call(this, element);
          read.push(element as Record<string, unknown>);
        };
        context = created;
      },
    });
    // The end of the document element: every reference has its text, and the reader resolves them next.
    const root = rootHandler as unknown as { handleEnd: () => void };
    const end = root.handleEnd;
    root.handleEnd = function () {
      const { references, elementsById } = context as ReadContext;
      const renamed = renames.get(target);
      for (const reference of references) {
        // None for an empty element (`<incoming/>`).
        if (typeof reference.id !== 'string') continue;
        const id = collapseSpace(reference.id);
        // An element that has the id as it is written keeps its references.
        reference.id = elementsById[id] === undefined ? (renamed?.get(id) ?? id) : id;
      }
      end.call(this);
      trimReferences((this as { element?: object }).element, read);
    };
    observe?.(rootHandler as object);
    return readAstral(xml, (text) => reader.fromXML(text, rootHandler) as ReturnType<Moddle['fromXML']>);
  };
  return moddle;
}

interface ReadContext {
  elementsById: Record<string, unknown>;
  references: { id?: unknown }[];
  addElement: (element: { id?: unknown; $descriptor?: { idProperty?: unknown } } | undefined) => void;
}
