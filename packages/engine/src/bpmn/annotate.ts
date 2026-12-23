/**
 * Lectura y escritura de `bpmn:documentation` y de los elementos `lila:` dentro de
 * `bpmn:extensionElements` (ADR-013, `docs/BPMN_EXTENSION.md`).
 *
 * Vive fuera de `core/`, así que puede usar bpmn-moddle. Igual que `parse.ts`, trabaja con el
 * XML como cadena: no lee disco ni red.
 *
 * El `id` BPMN es la única clave: `annotateElement` localiza el elemento por su `id`, nunca
 * por su nombre.
 */
import type { Moddle, ModdleElement } from './moddle.js';
import { BpmnModdle, renameReferences } from './moddle.js';
import { LILA_MODDLE } from './moddle-extensions.js';
import type { AttributeDefinition, AttributeValue } from './attributes.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import { namedListCrash, prefixesFirst, readLossless, type LosslessBpmn } from './preserve.js';
import { sanitizeXmlIds } from './ids.js';

/** Una responsabilidad RACI: `lila:responsibility type="R" roleRef="rol-1"`. */
export interface Responsibility {
  type: string;
  roleRef: string;
}

/** A supplier or a customer of a process (RM-06 § 2): `lilasipoc:supplier type="unit" ref="unit-1"`. */
export interface Party {
  /** Written: one of `PARTY_TYPES`. Read: the text found, `''` without one. */
  type: string;
  ref: string;
}

/** The catalog types a supplier or a customer may be of. */
export const PARTY_TYPES = ['role', 'unit'] as const;

/** The two lists of parties a process has, in the order they are written. */
export const PARTY_LISTS = ['suppliers', 'customers'] as const;

export type PartyList = (typeof PARTY_LISTS)[number];

/** A product or a data entity an element uses or makes (RM-08 § 5): `lilaobjects:uses type="product" ref="product-1"`. */
export interface ObjectReference {
  /** Written: one of `OBJECT_TYPES`. Read: the text found, `''` without one. */
  readonly type: string;
  readonly ref: string;
}

/** The catalog types an element may use or make. */
export const OBJECT_TYPES = ['product', 'data-entity'] as const;

/** The two lists of objects an element has, in the order they are written. */
export const OBJECT_LISTS = ['uses', 'makes'] as const;

export type ObjectList = (typeof OBJECT_LISTS)[number];

/** Los `lila:*Ref` que son una simple referencia al catálogo, agrupados por tipo. */
export type Refs = Partial<Record<RefKind, string[]>>;

/** The `lila:*Ref` kinds an element can carry, in the order `annotateElement` writes them. */
export const REF_KINDS = [
  'systemRef',
  'documentRef',
  'riskRef',
  'controlRef',
  'kpiRef',
  'input',
  'output',
] as const;

export type RefKind = (typeof REF_KINDS)[number];

/** Los elementos de Lila de un elemento, más su `bpmn:documentation`. */
export interface Annotations {
  documentation?: string;
  responsibilities?: Responsibility[];
  refs?: Refs;
  /**
   * `lilasipoc:supplier` and `lilasipoc:customer` (RM-06 § 2), in file order. Read: what this element
   * holds, whatever it is. Written: the whole list of a process, addressed by it or by its pool.
   */
  suppliers?: Party[];
  customers?: Party[];
  /** `lilaobjects:uses` and `lilaobjects:makes` (RM-08 § 5), of this element alone, in file order. */
  uses?: readonly ObjectReference[];
  makes?: readonly ObjectReference[];
  /** `lila:versionTag`, que cuelga del `bpmn:process`. */
  versionTag?: string;
  /**
   * `lila:attributeDefinition` (#509): the extended attributes declared on this element — the
   * `bpmn:collaboration` that hosts them, or the only `bpmn:process` of a diagram without one
   * (older files may carry them on a pool's process; readers take them from any root element).
   */
  attributeDefinitions?: AttributeDefinition[];
  /** `lila:attributeValue` (#509): this element's extended attribute values, in file order. */
  attributes?: AttributeValue[];
}

/** `lila:responsibility` -> `lila:Responsibility`, `lila:systemRef` -> `lila:SystemRef`. */
function moddleType(tag: string): string {
  return `lila:${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
}

const RESPONSIBILITY_TYPE = moddleType('responsibility');
const VERSION_TAG_TYPE = moddleType('versionTag');
const DEFINITION_TYPE = moddleType('attributeDefinition');
const VALUE_TYPE = moddleType('attributeValue');
const PARTY_ELEMENT: Readonly<Record<PartyList, string>> = { suppliers: 'lilasipoc:Supplier', customers: 'lilasipoc:Customer' };
const partyListOf = (value: ModdleElement): PartyList | undefined => PARTY_LISTS.find((list) => PARTY_ELEMENT[list] === value.$type);
const OBJECT_ELEMENT: Readonly<Record<ObjectList, string>> = { uses: 'lilaobjects:Uses', makes: 'lilaobjects:Makes' };
const objectListOf = (value: ModdleElement): ObjectList | undefined => OBJECT_LISTS.find((list) => OBJECT_ELEMENT[list] === value.$type);

function createDefinition(moddle: Moddle, { options, ...definition }: AttributeDefinition): ModdleElement {
  // `default` goes in as text: see `readDefinition`.
  return moddle.create(DEFINITION_TYPE, {
    ...definition,
    ...(options === undefined ? {} : { options: options.map((value) => moddle.create(moddleType('option'), { value })) }),
  });
}

function readDefinition(value: ModdleElement): AttributeDefinition {
  const options = (value.options ?? []).map((option) => option.value ?? '');
  // `default` is typed as the gateway's default flow; on a `lila:attributeDefinition` it is text.
  const fallback: unknown = value.default;
  return {
    id: value.id ?? '',
    name: value.name ?? '',
    type: value.type ?? '',
    appliesTo: value.appliesTo ?? '',
    ...(typeof fallback === 'string' ? { default: fallback } : {}),
    ...(options.length === 0 ? {} : { options }),
  };
}
const REF_TYPE_TO_KIND = new Map<string, RefKind>(REF_KINDS.map((k) => [moddleType(k), k]));

/**
 * Recorre el árbol y devuelve todo elemento que tenga `id`, incluidos los anidados. Cubre lo que
 * `docs/BPMN_EXTENSION.md` §2 declara anotable: procesos, nodos de flujo (también dentro de
 * subprocesos), sequence flows, colaboraciones, participantes, message flows, lanes y artefactos.
 */
function* walk(root: ModdleElement): Generator<ModdleElement> {
  // A stack of its own: sub-processes nest thousands of levels deep.
  const pending = [root];
  for (let el = pending.pop(); el !== undefined; el = pending.pop()) {
    if (typeof el.id === 'string') yield el;
    const children = [
      ...(el.rootElements ?? []),
      ...(el.flowElements ?? []),
      ...(el.participants ?? []),
      ...(el.messageFlows ?? []),
      ...(el.artifacts ?? []),
      ...(el.laneSets ?? []),
      ...(el.lanes ?? []),
      ...(el.childLaneSet === undefined ? [] : [el.childLaneSet]),
    ];
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]!);
  }
}

/**
 * The file has content that would be lost by writing it back (#724, see `preserve.ts`): what
 * bpmn-moddle drops on reading and `readLossless` cannot carry either. Its own class, so a caller
 * that speaks another language (the MCP server, #99) can say so in its own words with
 * `describeContentLoss(issues, …)`.
 */
export { ContentLossError as AnnotationContentLossError, describeContentLoss, type ContentLossIssue } from './preserve.js';

/** An element `annotateElement` can reach: its BPMN `$type` and its `name` (`''` when it has none). */
export interface AnnotatableElement {
  type: string;
  name: string;
  /** A pool's `processRef` id (see `annotation-holders.ts`). */
  processRef?: string;
}

/**
 * Every element `annotateElement` can annotate, keyed by id (#99): what a caller checks an id
 * against before writing, and where the element type of an extended attribute comes from.
 * Throws `AnnotationContentLossError` where `annotateElement` would, except for an id outside
 * ASCII, which it reads (#1072): only the writer refuses that file.
 */
export async function annotatableElements(xml: string): Promise<Record<string, AnnotatableElement>> {
  const { root: definitions } = await readLossless(xml, { readOnly: true });
  const result: Record<string, AnnotatableElement> = Object.create(null) as Record<string, AnnotatableElement>;
  for (const el of walk(definitions)) {
    if (Object.hasOwn(result, el.id)) continue;
    const processRef = el.processRef?.id;
    result[el.id] = { type: el.$type, name: typeof el.name === 'string' ? el.name : '', ...(typeof processRef === 'string' ? { processRef } : {}) };
  }
  return result;
}

const partyOf = (value: ModdleElement): Party => ({ type: value.type ?? '', ref: value.ref ?? '' });

/** What makes two parties, or two objects, of one list the same: the type as found and the ref. */
const partyKey = ({ type, ref }: Party): string => JSON.stringify([type, ref]);

/**
 * A process with the pools that show it (RM-06 § 2.4), and its suppliers and customers: its own
 * elements, then those of its pools, in file order, the first of each `type` and `ref`, without
 * the ones that have no `ref`. The keys are those of `partyKey`.
 */
export interface ProcessParties extends Readonly<Record<PartyList, ReadonlyMap<string, ModdleElement>>> {
  readonly process: ModdleElement;
  readonly pools: readonly ModdleElement[];
}

/** The elements of type `$type` of `holders`, in order: the first of each `type` and `ref`, without those that have no `ref`. */
function entriesOf(holders: readonly ModdleElement[], $type: string): Map<string, ModdleElement> {
  const found = new Map<string, ModdleElement>();
  for (const value of holders.flatMap((holder) => holder.extensionElements?.values ?? [])) {
    if (value.$type !== $type || isBlank(value.ref)) continue;
    const key = partyKey(partyOf(value));
    if (!found.has(key)) found.set(key, value);
  }
  return found;
}

/** The parties of every process of `root`, by the process and by each pool that has one. */
export function processParties(root: ModdleElement): ReadonlyMap<ModdleElement, ProcessParties> {
  const pools = new Map<ModdleElement, ModdleElement[]>();
  const participants: ModdleElement[] = [];
  // From the root: `walk` passes over a process without an id.
  for (const el of root.rootElements ?? []) if (el.$type === 'bpmn:Process') pools.set(el, []);
  for (const el of walk(root)) if (el.$type === 'bpmn:Participant') participants.push(el);
  for (const pool of participants) if (pool.processRef !== undefined) pools.get(pool.processRef)?.push(pool);
  const result = new Map<ModdleElement, ProcessParties>();
  for (const [process, own] of pools) {
    const holders = [process, ...own];
    const listed = (list: PartyList): Map<string, ModdleElement> => entriesOf(holders, PARTY_ELEMENT[list]);
    const parties: ProcessParties = { process, pools: own, suppliers: listed('suppliers'), customers: listed('customers') };
    for (const holder of holders) result.set(holder, parties);
  }
  return result;
}

const isBlank = (ref: unknown): boolean => typeof ref !== 'string' || ref.trim() === '';

/** The element of `list` that `party` names, as found or once its `ref` is trimmed. */
const carried = (list: ReadonlyMap<string, ModdleElement>, party: Party): ModdleElement | undefined =>
  list.get(partyKey(party)) ?? list.get(partyKey({ type: party.type, ref: party.ref.trim() }));

/** Why suppliers or customers cannot be written; `type`, the one that is neither a role nor a unit. */
export type PartyProblem =
  | { readonly list: PartyList; readonly reason: 'not-a-process' | 'empty-ref' }
  | { readonly list: PartyList; readonly reason: 'party-type'; readonly type: string };

/**
 * What is wrong with the suppliers and customers of `given` for the process `parties`
 * (`processParties`, of the model as read), or for an element that stands for none (`undefined`). An
 * entry of an unknown type passes only when that list of the process already has it.
 */
export function partyProblems(
  given: { readonly [list in PartyList]?: readonly Party[] | undefined },
  parties: ProcessParties | undefined,
): PartyProblem[] {
  const out: PartyProblem[] = [];
  for (const list of PARTY_LISTS) {
    const entries = given[list];
    if (entries === undefined) continue;
    if (parties === undefined) {
      out.push({ list, reason: 'not-a-process' });
      continue;
    }
    if (entries.some(({ ref }) => isBlank(ref))) out.push({ list, reason: 'empty-ref' });
    for (const party of entries) {
      if ((PARTY_TYPES as readonly string[]).includes(party.type) || isBlank(party.ref) || carried(parties[list], party) !== undefined) continue;
      out.push({ list, reason: 'party-type', type: party.type });
    }
  }
  return out;
}

/** `problem` of a write to the element `id`, in the caller's language. */
export function partyProblemText(problem: PartyProblem, id: string, locale?: Locale): string {
  const T = agentToolMessages(locale);
  if (problem.reason === 'not-a-process') return T.notAProcess(id);
  return problem.reason === 'party-type' ? T.partyType(problem.type) : T.emptyRef(problem.list === 'suppliers' ? 'supplier' : 'customer');
}

/** The refusal of `annotateElement` to write suppliers or customers; nothing was written. */
export class PartyRefusedError extends Error {
  readonly reason: PartyProblem['reason'];
  constructor(problem: PartyProblem, id: string, locale?: Locale) {
    super(partyProblemText(problem, id, locale));
    this.name = 'PartyRefusedError';
    this.reason = problem.reason;
  }
}

/** Why what an element uses or makes cannot be written; `type`, the one that is neither a product nor a data entity. */
export type ObjectProblem =
  | { readonly list: ObjectList; readonly reason: 'empty-ref' }
  | { readonly list: ObjectList; readonly reason: 'object-type'; readonly type: string };

/**
 * What is wrong with the objects of `given` for `element` (RM-08 § 5.3). An entry of an unknown type
 * passes only when that list of the element already has it.
 */
export function objectProblems(
  given: { readonly [list in ObjectList]?: readonly ObjectReference[] | undefined },
  element: ModdleElement,
): ObjectProblem[] {
  const out: ObjectProblem[] = [];
  for (const list of OBJECT_LISTS) {
    const entries = given[list];
    if (entries === undefined) continue;
    if (entries.some(({ ref }) => isBlank(ref))) out.push({ list, reason: 'empty-ref' });
    const had = entriesOf([element], OBJECT_ELEMENT[list]);
    for (const entry of entries) {
      if ((OBJECT_TYPES as readonly string[]).includes(entry.type) || isBlank(entry.ref) || carried(had, entry) !== undefined) continue;
      out.push({ list, reason: 'object-type', type: entry.type });
    }
  }
  return out;
}

/** `problem` in the caller's language. */
export function objectProblemText(problem: ObjectProblem, locale?: Locale): string {
  const T = agentToolMessages(locale);
  return problem.reason === 'object-type' ? T.objectType(problem.type) : T.emptyRef(problem.list);
}

/** The refusal of `annotateElement` to write what an element uses or makes; nothing was written. */
export class ObjectRefusedError extends Error {
  readonly reason: ObjectProblem['reason'];
  constructor(problem: ObjectProblem, locale?: Locale) {
    super(objectProblemText(problem, locale));
    this.name = 'ObjectRefusedError';
    this.reason = problem.reason;
  }
}

/** What a reader is told of an element: its name (`''` when it has none), its BPMN `$type` and, for a flow, the ids of its ends. */
export interface ElementLabel {
  readonly type: string;
  readonly name: string;
  readonly from?: string;
  readonly to?: string;
}

/**
 * Every element of the file, by the id written in it and by the one `parseBpmn` gives it, which
 * differ where the written one is not an XML name (#985). It reads what `parseBpmn` reads.
 */
export async function readElementLabels(xml: string): Promise<ReadonlyMap<string, ElementLabel>> {
  const { xml: clean, sanitizedToOriginal } = sanitizeXmlIds(xml);
  const moddle = BpmnModdle(LILA_MODDLE);
  renameReferences(moddle, sanitizedToOriginal);
  const { rootElement: definitions } = await moddle.fromXML(clean);
  const labels = new Map<string, ElementLabel>();
  for (const el of walk(definitions)) {
    const flow = el.$type === 'bpmn:SequenceFlow' || el.$type === 'bpmn:MessageFlow';
    const label: ElementLabel = {
      type: el.$type,
      name: typeof el.name === 'string' ? el.name : '',
      ...(flow ? { from: el.sourceRef?.id ?? '', to: el.targetRef?.id ?? '' } : {}),
    };
    for (const id of [el.id, sanitizedToOriginal.get(el.id)]) if (id !== undefined && !labels.has(id)) labels.set(id, label);
  }
  return labels;
}

function readOne(el: ModdleElement): Annotations {
  const annotations: Annotations = {};

  // BPMN admite varios `bpmn:documentation` por elemento; se leen todos, en orden.
  const text = (el.documentation ?? [])
    .map((doc) => doc.text ?? '')
    .filter((t) => t !== '')
    .join('\n');
  if (text !== '') annotations.documentation = text;

  const responsibilities: Responsibility[] = [];
  const refs: Refs = {};
  const definitions: AttributeDefinition[] = [];
  const attributes: AttributeValue[] = [];
  const objects: { [list in ObjectList]?: ObjectReference[] } = {};
  for (const value of el.extensionElements?.values ?? []) {
    if (value.$type === DEFINITION_TYPE) {
      definitions.push(readDefinition(value));
      continue;
    }
    if (value.$type === VALUE_TYPE) {
      attributes.push({ ref: value.ref ?? '', value: value.value ?? '' });
      continue;
    }
    if (value.$type === RESPONSIBILITY_TYPE) {
      responsibilities.push({ type: value.type ?? '', roleRef: value.roleRef ?? '' });
      continue;
    }
    if (value.$type === VERSION_TAG_TYPE) {
      annotations.versionTag = value.value ?? '';
      continue;
    }
    const party = partyListOf(value);
    if (party !== undefined) {
      (annotations[party] ??= []).push(partyOf(value));
      continue;
    }
    const list = objectListOf(value);
    if (list !== undefined) {
      (objects[list] ??= []).push(partyOf(value));
      continue;
    }
    const kind = REF_TYPE_TO_KIND.get(value.$type);
    if (kind !== undefined) (refs[kind] ??= []).push(value.ref ?? '');
  }
  if (responsibilities.length > 0) annotations.responsibilities = responsibilities;
  if (Object.keys(refs).length > 0) annotations.refs = refs;
  if (definitions.length > 0) annotations.attributeDefinitions = definitions;
  if (attributes.length > 0) annotations.attributes = attributes;

  return { ...annotations, ...objects };
}

/**
 * Lee las anotaciones de todo el archivo, keyed por id. Solo aparecen los elementos que tienen
 * algo que contar: un elemento sin documentación ni `lila:` no entra en el resultado.
 */
export async function readAnnotations(xml: string): Promise<Record<string, Annotations>> {
  const { root: definitions } = await readLossless(xml, { readOnly: true });

  const result: Record<string, Annotations> = {};
  try {
    for (const el of walk(definitions)) {
      const annotations = readOne(el);
      if (Object.keys(annotations).length > 0) result[el.id] = annotations;
    }
  } catch (error) {
    namedListCrash(xml, error);
  }
  return result;
}

/**
 * The BPMN text annotations of the file (#645), by the id of the element an association links each
 * one to, in document order and each text once per element; `''` keys those linked to nothing.
 * Blank texts are left out. What bpmn-moddle cannot read is skipped, not refused: the process
 * document lists what it can.
 */
export async function readTextNotes(xml: string): Promise<Record<string, string[]>> {
  const { rootElement: definitions } = await BpmnModdle(LILA_MODDLE, { unicodeIds: true }).fromXML(xml);
  const all = [...walk(definitions)];
  const associations = all.filter((el) => el.$type === 'bpmn:Association');
  const result: Record<string, string[]> = {};
  const add = (key: string, text: string): void => {
    if (!Object.hasOwn(result, key)) result[key] = []; // `??=` would keep an inherited member (#762).
    const texts = result[key]!;
    if (!texts.includes(text)) texts.push(text);
  };
  for (const note of all) {
    if (note.$type !== 'bpmn:TextAnnotation' || note.text === undefined || note.text.trim() === '') continue;
    const linked = associations.flatMap((a) => (a.sourceRef === note ? [a.targetRef] : a.targetRef === note ? [a.sourceRef] : []));
    const ids = linked.flatMap((el) => (typeof el?.id === 'string' ? [el.id] : []));
    if (ids.length === 0) add('', note.text);
    for (const id of ids) add(id, note.text);
  }
  return result;
}

/**
 * Escribe las anotaciones del elemento `id` y devuelve el XML resultante. What bpmn-moddle cannot
 * interpret is carried to the output (#724, `preserve.ts`); `AnnotationContentLossError` otherwise.
 *
 * Cada clave presente en `annotations` REEMPLAZA lo que hubiera de ese tipo; una clave ausente
 * deja intacto lo que ya estaba. Los elementos de extensión ajenos (`bizagi:`, `bpsim:`, …) se
 * conservan siempre: solo se tocan los de Lila y la `bpmn:documentation`.
 *
 * Throws `PrefixInUseError`, before any other refusal, for a file that uses one of Lila's prefixes
 * for another namespace, `PartyRefusedError` for suppliers or customers that cannot be written, and
 * `ObjectRefusedError` for what the element uses or makes.
 *
 * ponytail: bpmn-moddle reserializa el documento entero, así que el "diff mínimo" que pide
 * LILA-022 es mínimo respecto de otra salida de bpmn-moddle, no respecto del XML escrito a
 * mano por otra herramienta. Techo: el primer guardado de un archivo ajeno reformatea el
 * documento. Camino de mejora, si algún día molesta: parchear el XML por rangos de texto en
 * vez de reserializar.
 */
export async function annotateElement(
  xml: string,
  id: string,
  annotations: Annotations,
  options: { readonly locale?: Locale } = {},
): Promise<string> {
  const { locale } = options;
  return prefixesFirst(xml, async () => {
    const read = await readLossless(xml);

    let target: ModdleElement | undefined;
    for (const el of walk(read.root)) {
      if (el.id === id) {
        target = el;
        break;
      }
    }
    if (target === undefined) {
      throw new Error(`${id}: no existe ningún elemento con ese id en el archivo.`);
    }
    const parties = PARTY_LISTS.some((list) => annotations[list] !== undefined) ? processParties(read.root).get(target) : undefined;
    const [problem] = partyProblems(annotations, parties);
    if (problem !== undefined) throw new PartyRefusedError(problem, id, locale);
    const [objectProblem] = objectProblems(annotations, target);
    if (objectProblem !== undefined) throw new ObjectRefusedError(objectProblem, locale);
    applyAnnotations(read, target, annotations, parties);
    return read.write();
  }, locale);
}

/**
 * What `annotateElement` does to `target`, on a tree already read with `readLossless`, without
 * writing: for `annotateElements` (#804), which edits several elements and writes once. Suppliers
 * and customers need `parties`, the process `target` stands for, as read before any edit, and go on
 * that process, whatever pool `target` is; `partyProblems` checked them. What an element uses and
 * makes goes on `target` itself; `objectProblems` checked it.
 */
export function applyAnnotations(
  read: Pick<LosslessBpmn, 'moddle' | 'holds'>,
  target: ModdleElement,
  annotations: Annotations,
  parties?: ProcessParties,
): void {
  const { moddle } = read;
  const lists = parties === undefined ? [] : PARTY_LISTS.filter((list) => annotations[list] !== undefined);
  const objects = OBJECT_LISTS.filter((list) => annotations[list] !== undefined);
  if (lists.length > 0 && target !== parties!.process) {
    const { suppliers, customers, ...rest } = annotations;
    applyAnnotations(read, target, rest);
    applyAnnotations(read, parties!.process, { ...(suppliers && { suppliers }), ...(customers && { customers }) }, parties);
    return;
  }
  if (annotations.documentation !== undefined) {
    // La cadena vacía BORRA la documentación; si no, `readAnnotations` devolvería `undefined`
    // para algo que sí está escrito en el archivo.
    target.documentation =
      annotations.documentation === ''
        ? []
        : [moddle.create('bpmn:Documentation', { text: annotations.documentation })];
  }

  if (
    annotations.responsibilities !== undefined ||
    annotations.refs !== undefined ||
    lists.length > 0 ||
    objects.length > 0 ||
    annotations.versionTag !== undefined ||
    annotations.attributeDefinitions !== undefined ||
    annotations.attributes !== undefined
  ) {
    const existing = target.extensionElements?.values ?? [];
    const kept = existing.filter((value) => {
      if (value.$type === RESPONSIBILITY_TYPE) return annotations.responsibilities === undefined;
      if (value.$type === VERSION_TAG_TYPE) return annotations.versionTag === undefined;
      if (value.$type === DEFINITION_TYPE) return annotations.attributeDefinitions === undefined;
      if (value.$type === VALUE_TYPE) return annotations.attributes === undefined;
      const party = partyListOf(value);
      if (party !== undefined) return !lists.includes(party);
      const list = objectListOf(value);
      if (list !== undefined) return !objects.includes(list);
      const kind = REF_TYPE_TO_KIND.get(value.$type);
      if (kind === undefined) return true; // extensión ajena: intacta
      return annotations.refs?.[kind] === undefined;
    });

    const added: ModdleElement[] = [];
    for (const responsibility of annotations.responsibilities ?? []) {
      added.push(moddle.create(RESPONSIBILITY_TYPE, { ...responsibility }));
    }
    for (const kind of REF_KINDS) {
      for (const ref of annotations.refs?.[kind] ?? []) {
        added.push(moddle.create(moddleType(kind), { ref }));
      }
    }
    const here = new Set(existing);
    /** The elements of a list given, each `type` and `ref` once; one of `had` goes as found, with whatever else it says. */
    const written = (given: readonly ObjectReference[], had: ReadonlyMap<string, ModdleElement>, $type: string): ModdleElement[] => {
      const out = new Map<ModdleElement | string, ModdleElement>();
      for (const entry of given) {
        const found = carried(had, entry);
        const next = { type: entry.type, ref: entry.ref.trim() };
        const same = found ?? partyKey(next);
        if (out.has(same)) continue;
        // A party may come from a pool of the process.
        if (found !== undefined && !here.has(found)) keepBindings(found, target);
        out.set(same, found ?? moddle.create($type, next));
      }
      return [...out.values()];
    };
    for (const list of lists) added.push(...written(annotations[list]!, parties![list], PARTY_ELEMENT[list]));
    if (annotations.versionTag !== undefined && annotations.versionTag !== '') {
      added.push(moddle.create(VERSION_TAG_TYPE, { value: annotations.versionTag }));
    }
    for (const definition of annotations.attributeDefinitions ?? []) added.push(createDefinition(moddle, definition));
    for (const attribute of annotations.attributes ?? []) {
      added.push(moddle.create(VALUE_TYPE, { ...attribute }));
    }

    const values = [...kept, ...added];
    for (const list of objects) {
      const entries = written(annotations[list]!, entriesOf([target], OBJECT_ELEMENT[list]), OBJECT_ELEMENT[list]);
      values.splice(placeOfList(values, list), 0, ...entries);
    }

    // One that holds elements set aside (#724) stays the object it is: they go back into it.
    // So does one such a list is written in: its own attributes may bind a prefix an entry uses.
    const listed = lists.length > 0 || objects.length > 0;
    if (target.extensionElements !== undefined && (listed || read.holds(target.extensionElements))) target.extensionElements.values = values;
    else target.extensionElements = moddle.create('bpmn:ExtensionElements', { values });
    if (listed) dropEmptyExtensions(target, read.holds);
    if (lists.length > 0) {
      // The list written is the only one of the process: its pools keep none of it.
      const outdated = (value: ModdleElement): boolean => lists.some((list) => value.$type === PARTY_ELEMENT[list]);
      for (const pool of parties!.pools) keepExtensions(pool, (value) => !outdated(value), read.holds);
    }
  }

}

/**
 * Where the entries of `list` go among `values`, which has none of them (RM-08 § 5.3): after every
 * reference and party, and before the other list, for `uses`, and what follows them, as late as that leaves.
 */
function placeOfList(values: readonly ModdleElement[], list: ObjectList): number {
  const after = new Set([VERSION_TAG_TYPE, DEFINITION_TYPE, VALUE_TYPE, ...(list === 'uses' ? [OBJECT_ELEMENT.makes] : [])]);
  let last = -1;
  values.forEach(({ $type }, at) => { if (KIND_OF.has($type) && !after.has($type)) last = at; });
  const next = values.findIndex(({ $type }, at) => at > last && after.has($type));
  return next < 0 ? values.length : next;
}

/** Declares on `value`, which moves into `target`, the prefixes of its attributes that are not bound the same there. */
function keepBindings(value: ModdleElement, target: ModdleElement): void {
  const binding = (from: ModdleElement | undefined, declaration: string): unknown => {
    let at = from;
    while (at !== undefined && at.$attrs?.[declaration] === undefined) at = at.$parent;
    return at?.$attrs?.[declaration];
  };
  for (const name of Object.keys(value.$attrs ?? {})) {
    if (!name.includes(':') || name.startsWith('xmlns:')) continue;
    const declaration = `xmlns:${name.slice(0, name.indexOf(':'))}`;
    const uri = binding(value, declaration);
    if (uri !== undefined && uri !== binding(target.extensionElements ?? target, declaration)) value.$attrs![declaration] = uri;
  }
}

/**
 * One catalog reference of an element (RM-01 § 3.1): a `lila:responsibility` (`kind:
 * 'responsibility'`, its RACI `type` and `roleRef` as `ref`) or a `lila:*Ref`/`lila:input`/
 * `lila:output` (`kind` is the `RefKind`), a `lilasipoc:supplier`/`customer` (RM-06 § 5.1) or a
 * `lilaobjects:uses`/`makes` (RM-08 § 5).
 */
export interface CatalogReference {
  readonly elementId: string;
  readonly kind: 'responsibility' | RefKind | 'supplier' | 'customer' | ObjectList;
  /**
   * The RACI type of a responsibility (`R`, `A`, `C`, `I`) or the `type` of a supplier, a customer or
   * an object used or made, as found (`''` without one); absent for the other kinds.
   */
  readonly type?: string;
  readonly ref: string;
}

/** @internal The kind of reference each element is, by its moddle type. */
export const KIND_OF: ReadonlyMap<string, CatalogReference['kind']> = new Map<string, CatalogReference['kind']>([
  [RESPONSIBILITY_TYPE, 'responsibility'],
  [PARTY_ELEMENT.suppliers, 'supplier'],
  [PARTY_ELEMENT.customers, 'customer'],
  ...OBJECT_LISTS.map((list) => [OBJECT_ELEMENT[list], list] as const),
  ...REF_TYPE_TO_KIND,
]);

/**
 * Every catalog reference of the diagram (#672), in document order and, inside an element, in file
 * order: what the usage index scans. Throws `AnnotationContentLossError` where `annotatableElements` would.
 */
export async function readCatalogReferences(xml: string): Promise<CatalogReference[]> {
  const out: CatalogReference[] = [];
  await rewriteReferences(xml, (reference) => {
    out.push(reference);
    return undefined;
  }, { readOnly: true });
  return out;
}

/**
 * Rewrites the catalog references of the whole diagram (#672): `rewrite` gets each one and answers
 * the id to write instead, `null` to remove the reference, or `undefined` to keep it. An element
 * left with no extension elements loses its empty `bpmn:extensionElements`. Returns the new XML and
 * how many references changed; with none, `xml` comes back **as given**, not reserialized, so a
 * model nobody had to touch keeps its bytes. Throws `AnnotationContentLossError` where
 * `annotateElement` would, and `PrefixInUseError` for a model with something to change that uses one
 * of Lila's prefixes for another namespace.
 */
export async function rewriteCatalogReferences(
  xml: string,
  rewrite: (reference: CatalogReference) => string | null | undefined,
): Promise<{ readonly xml: string; readonly changed: number }> {
  return prefixesFirst(xml, () => rewriteReferences(xml, rewrite));
}

/** `rewriteCatalogReferences`, also for `readCatalogReferences`, which changes nothing and refuses no prefix. */
async function rewriteReferences(
  xml: string,
  rewrite: (reference: CatalogReference) => string | null | undefined,
  { readOnly = false } = {},
): Promise<{ readonly xml: string; readonly changed: number }> {
  const read = await readLossless(xml, { readOnly });
  const { root } = read;
  let changed = 0;
  const seen = new Set<ModdleElement>();
  for (const el of walk(root)) {
    const values = el.extensionElements?.values;
    if (values === undefined || seen.has(el)) continue;
    seen.add(el);
    const removed = new Set<ModdleElement>();
    const rewritten: ModdleElement[] = [];
    /** What makes two references of one element the same: element type, RACI type and id. */
    const signature = (value: ModdleElement): string =>
      JSON.stringify([value.$type, value.type ?? '', (value.$type === RESPONSIBILITY_TYPE ? value.roleRef : value.ref) ?? '']);
    for (const value of values) {
      const responsibility = value.$type === RESPONSIBILITY_TYPE;
      const kind = KIND_OF.get(value.$type);
      if (kind === undefined) continue;
      const ref: string = (responsibility ? value.roleRef : value.ref) ?? '';
      const next = rewrite({ elementId: el.id, kind, ...(REF_TYPE_TO_KIND.has(value.$type) ? {} : { type: value.type ?? '' }), ref });
      if (next === undefined || next === ref) continue;
      changed++;
      if (next === null) removed.add(value);
      else {
        if (responsibility) value.roleRef = next;
        else value.ref = next;
        rewritten.push(value);
      }
    }
    // A rewrite that makes a reference repeat one the element already has (R r1 and R r2, r1
    // replaced by r2) keeps one: the duplicate says nothing more.
    const kept = new Set(values.filter((value) => !removed.has(value) && !rewritten.includes(value)).map(signature));
    for (const value of rewritten) {
      if (kept.has(signature(value))) removed.add(value);
      else kept.add(signature(value));
    }
    if (removed.size > 0) keepExtensions(el, (value) => !removed.has(value), read.holds);
  }
  if (changed === 0) return { xml, changed };
  return { xml: await read.write(), changed };
}

/** A `lila:attributeValue` and the id of the element that holds it. */
export interface HeldAttributeValue extends AttributeValue {
  elementId: string;
}

/** Keeps the `extensionElements` values `keep` picks; one left empty by this goes away. */
function keepExtensions(el: ModdleElement, keep: (value: ModdleElement) => boolean, holds: (element: ModdleElement) => boolean): void {
  const values = el.extensionElements?.values;
  if (values === undefined) return;
  const kept = values.filter(keep);
  if (kept.length === values.length) return;
  el.extensionElements!.values = kept;
  dropEmptyExtensions(el, holds);
}

/** Removes an `extensionElements` with nothing in it, unless elements set aside go back into it. */
function dropEmptyExtensions(el: ModdleElement, holds: (element: ModdleElement) => boolean): void {
  if (el.extensionElements !== undefined && (el.extensionElements.values ?? []).length === 0 && !holds(el.extensionElements)) delete el.extensionElements;
}

/**
 * Replaces every `lila:attributeDefinition` of the diagram with `definitions` (#633), the way the
 * app's attribute dialog saves them (`guardarDefiniciones`): written on the `bpmn:collaboration`
 * when there is one, else on the first `bpmn:process`, and removed from every other element of the
 * diagram (participants and flow nodes included, which `readAnnotations` also reads), so copies left
 * elsewhere are consolidated. The `lila:attributeValue`s `dropValue` picks, anywhere
 * in the diagram, are removed with them. Everything else stays as it was. Throws
 * `AnnotationContentLossError` or `PrefixInUseError` where `annotateElement` would.
 */
export async function writeAttributeDefinitions(
  xml: string,
  definitions: readonly AttributeDefinition[],
  dropValue: (value: HeldAttributeValue) => boolean = () => false,
): Promise<string> {
  return prefixesFirst(xml, async () => {
    const read = await readLossless(xml);
    const { moddle, root } = read;
    const roots = (root.rootElements ?? []).filter((el) => el.$type === 'bpmn:Collaboration' || el.$type === 'bpmn:Process');
    const host = roots.find((el) => el.$type === 'bpmn:Collaboration') ?? roots[0];
    if (host === undefined) throw new Error('the file has no bpmn:process to hold the attribute definitions.');
    for (const el of walk(root)) {
      keepExtensions(el, (value) =>
        value.$type !== DEFINITION_TYPE &&
        (value.$type !== VALUE_TYPE || !dropValue({ elementId: el.id, ref: value.ref ?? '', value: value.value ?? '' })), read.holds);
    }
    if (definitions.length > 0) {
      const created = definitions.map((definition) => createDefinition(moddle, definition));
      if (host.extensionElements === undefined) host.extensionElements = moddle.create('bpmn:ExtensionElements', { values: created });
      else host.extensionElements.values = [...(host.extensionElements.values ?? []), ...created];
    }
    return read.write();
  });
}

/** For `annotateElements` (#804): every element with an id, and one element's annotations, as `readAnnotations` reads them. */
export { walk as walkAnnotatable, readOne as readElementAnnotations };
