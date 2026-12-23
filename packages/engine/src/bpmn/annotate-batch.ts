/**
 * Several element edits of one process model as one atomic write (#804): the one semantic path a
 * table cell, a pasted block of cells and an agent (`annotateLilaElement`) all go through. Plus the
 * pure cell helpers of the element table: the RACI-letter rule and the id-list cell (RM-03 § 10).
 *
 * Pure and browser-safe: the XML is a string, nothing reads disk or network.
 */
import type { ModdleElement } from 'bpmn-moddle';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { isCatalogId } from '../project/catalog.js';
import { parseIdListCell, type IdListCell } from '../project/catalog-values.js';
import {
  REF_KINDS,
  PARTY_LISTS,
  OBJECT_LISTS,
  applyAnnotations,
  objectProblems,
  objectProblemText,
  partyProblems,
  partyProblemText,
  processParties,
  readElementAnnotations,
  walkAnnotatable,
  type Annotations,
  type ObjectList,
  type ObjectReference,
  type Party,
  type PartyList,
  type ProcessParties,
  type RefKind,
  type Refs,
  type Responsibility,
} from './annotate.js';
import { documentationHolder, poolOfProcess } from './annotation-holders.js';
import { categoryOf, uniqueDefinitions, validateAttributeValue, type AttributeDefinition, type AttributeValue } from './attributes.js';
import { foreignPrefixUse, namedListCrash, readLossless } from './preserve.js';

const RACI_TYPES: readonly string[] = ['R', 'A', 'C', 'I'];

/**
 * One edit of one element. Each key given replaces that part, as in `AnnotateRequest`:
 * `documentation: ''` removes it, `refs` replaces only the kinds given, `attributes` merges by
 * definition id or name (`''` removes a value), and `name: ''` clears the name. `suppliers` and
 * `customers` replace that list of the process the element is, or is the pool of (RM-06 § 2.4).
 * `uses` and `makes` replace that list of the element itself (RM-08 § 5).
 */
export interface ElementEdit {
  readonly elementId: string;
  readonly name?: string | undefined;
  readonly documentation?: string | undefined;
  readonly responsibilities?: readonly Responsibility[] | undefined;
  readonly refs?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly suppliers?: readonly Party[] | undefined;
  readonly customers?: readonly Party[] | undefined;
  readonly uses?: readonly ObjectReference[] | undefined;
  readonly makes?: readonly ObjectReference[] | undefined;
  readonly attributes?: Readonly<Record<string, string>> | undefined;
}

export type ElementEditRefusalReason =
  /** Of the file, not of an edit: `foreignPrefixUse`. It is the only refusal then, at index 0. */
  | 'prefix-in-use'
  | 'not-a-process'
  | 'party-type'
  | 'object-type'
  | 'no-element'
  | 'raci-type'
  | 'empty-role'
  | 'unknown-ref-kind'
  | 'empty-ref'
  | 'process-raci-on-pool'
  | 'no-name'
  | 'unknown-attribute'
  | 'ambiguous-attribute'
  | 'attribute-not-applicable'
  | 'attribute-number'
  | 'attribute-date'
  | 'attribute-option';

export interface ElementEditRefusal {
  /** Position of the edit in the list. */
  readonly index: number;
  readonly elementId: string;
  /** The key of the edit refused; absent for `no-element` and `prefix-in-use`. */
  readonly field?: 'name' | 'responsibilities' | 'refs' | 'attributes' | PartyList | ObjectList;
  readonly reason: ElementEditRefusalReason;
  /** The refusal explained, in the locale of the call. */
  readonly detail?: string;
}

export interface AnnotateElementsResult {
  /** The new model; the input string itself when anything is refused or nothing changes. */
  readonly xml: string;
  /** The ids of the edited elements that changed, in edit order. */
  readonly changed: readonly string[];
  readonly refusals: readonly ElementEditRefusal[];
}

/** `id (name)` of every definition, for a refusal that has to list them. */
export function definitionList(definitions: readonly AttributeDefinition[], locale: Locale): string {
  if (definitions.length === 0) return agentToolMessages(locale).none();
  return definitions.map((d) => (d.name === '' || d.name === d.id ? d.id : `${d.id} (${d.name})`)).join(', ');
}

/**
 * The checks of `edit` that need no model: RACI types, roles, reference kinds, empty references.
 * Those of `suppliers` and `customers` need one (`partyProblems`), as those of `uses` and `makes`
 * (`objectProblems`): `annotateElements` does them.
 * A RACI entry of another type passes only when the same `{type, roleRef}` is in `current` (a
 * foreign entry carried through); without `current` every one is refused.
 */
export function elementEditShapeRefusals(
  edit: Omit<ElementEdit, 'elementId'> & { readonly elementId?: string },
  options: { readonly index?: number; readonly locale?: Locale; readonly current?: readonly Responsibility[] } = {},
): ElementEditRefusal[] {
  const T = agentToolMessages(options.locale);
  const base = { index: options.index ?? 0, elementId: edit.elementId ?? '' };
  const out: ElementEditRefusal[] = [];
  for (const { type, roleRef } of edit.responsibilities ?? []) {
    const carried = (options.current ?? []).some((r) => r.type === type && r.roleRef === (typeof roleRef === 'string' ? roleRef.trim() : roleRef));
    if (!RACI_TYPES.includes(type) && !carried) out.push({ ...base, field: 'responsibilities', reason: 'raci-type', detail: T.raciType(type) });
    if (typeof roleRef !== 'string' || roleRef.trim() === '') out.push({ ...base, field: 'responsibilities', reason: 'empty-role', detail: T.emptyRoleRef() });
  }
  for (const [kind, list] of Object.entries(edit.refs ?? {})) {
    if (!(REF_KINDS as readonly string[]).includes(kind)) {
      out.push({ ...base, field: 'refs', reason: 'unknown-ref-kind', detail: T.unknownRefKind(kind, REF_KINDS.join(', ')) });
    } else if (list.some((ref) => typeof ref !== 'string' || ref.trim() === '')) {
      out.push({ ...base, field: 'refs', reason: 'empty-ref', detail: T.emptyRef(kind) });
    }
  }
  return out;
}

/**
 * The element's attribute values after `given`: a value given replaces that attribute's values in
 * place (`''` drops them), a new one goes last, and the rest stay as they were. Every value is
 * checked against its definition (`validateAttributeValue`) and the element's type.
 */
function mergedAttributes(
  given: Readonly<Record<string, string>>,
  element: { readonly id: string; readonly type: string },
  current: readonly AttributeValue[],
  definitions: readonly AttributeDefinition[],
  base: { readonly index: number; readonly elementId: string },
  locale: Locale,
): { values: AttributeValue[]; refusals: ElementEditRefusal[] } {
  const T = agentToolMessages(locale);
  const category = categoryOf(element.type);
  const refusals: ElementEditRefusal[] = [];
  const refuse = (reason: ElementEditRefusalReason, detail: string): void => {
    refusals.push({ ...base, field: 'attributes', reason, detail });
  };
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(given)) {
    let definition = definitions.find((d) => d.id === key);
    if (definition === undefined) {
      // By name: the exact spelling first, else regardless of case and outer spaces, as
      // define_attribute tells names apart (#645). The definition keeps its own spelling.
      const exact = definitions.filter((d) => d.name === key);
      const folded = key.trim().toLowerCase();
      const named = exact.length > 0 ? exact : definitions.filter((d) => d.name.trim().toLowerCase() === folded);
      if (named.length > 1) {
        refuse('ambiguous-attribute', T.ambiguousAttribute(key, named.map((d) => d.id).join(', ')));
        continue;
      }
      definition = named[0];
    }
    if (definition === undefined) {
      refuse('unknown-attribute', T.unknownAttribute(key, definitionList(definitions, locale)));
      continue;
    }
    const label = definition.name || definition.id;
    if (definition.appliesTo !== category) {
      refuse('attribute-not-applicable', T.attributeNotApplicable(label, definition.appliesTo, element.id, category ?? ''));
      continue;
    }
    const problem = validateAttributeValue(definition, value);
    if (problem === 'number') refuse('attribute-number', T.attributeNumber(label, value));
    else if (problem === 'date') refuse('attribute-date', T.attributeDate(label, value));
    else if (problem === 'option') refuse('attribute-option', T.attributeOption(label, value, (definition.options ?? []).join(', ') || T.none()));
    else values.set(definition.id, value);
  }
  const out: AttributeValue[] = [];
  const placed = new Set<string>();
  for (const attribute of current) {
    if (!values.has(attribute.ref)) {
      out.push(attribute);
    } else if (!placed.has(attribute.ref)) {
      placed.add(attribute.ref);
      if (values.get(attribute.ref) !== '') out.push({ ref: attribute.ref, value: values.get(attribute.ref)! });
    }
  }
  for (const [ref, value] of values) if (!placed.has(ref) && value !== '') out.push({ ref, value });
  return { values: out, refusals };
}

/** JSON with object keys sorted: deep equality that ignores key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v);
}

const namesParties = (edit: ElementEdit): boolean => PARTY_LISTS.some((list) => edit[list] !== undefined);

function nameOf(el: ModdleElement): string {
  return typeof el.name === 'string' ? el.name : '';
}

/** Whether the element's BPMN type has a `name` (`bpmn:Definitions` is left out: the app never shows it). */
function hasName(el: ModdleElement): boolean {
  if (el.$type === 'bpmn:Definitions') return false;
  const descriptor = (el as { $descriptor?: { propertiesByName?: Record<string, unknown> } }).$descriptor;
  return descriptor?.propertiesByName !== undefined && Object.hasOwn(descriptor.propertiesByName, 'name');
}

/**
 * Applies `edits` to the process model `xml` in one parse and one write (#804). Edits apply in
 * order; two edits of one element merge, the later key winning. Every edit is checked first: with
 * any refusal nothing is written and the result lists them all, in edit order. When nothing
 * changes, `xml` comes back as given (RM-01 § 5.4). A pool's documentation is written on the
 * process it references (`documentationHolder`). BPMN references are trimmed, never resolved
 * (RM-03 § 8.2). Throws `AnnotationContentLossError` where `annotateElement` would. A file that
 * uses one of Lila's prefixes for another namespace has that one refusal (`prefix-in-use`), unless
 * nothing changes.
 */
export async function annotateElements(
  xml: string,
  edits: readonly ElementEdit[],
  options: { readonly locale?: Locale } = {},
): Promise<AnnotateElementsResult> {
  let result: AnnotateElementsResult | undefined;
  let failure: unknown;
  try {
    result = await applyEdits(xml, edits, options).catch((error: unknown) => namedListCrash(xml, error));
    if (result.refusals.length === 0) return result;
  } catch (error) {
    failure = error;
  }
  const use = foreignPrefixUse(xml);
  if (use !== undefined) {
    const detail = messages(options.locale).cli.prefixInUse(use.prefix, use.namespace);
    return { xml, changed: [], refusals: [{ index: 0, elementId: edits[0]?.elementId ?? '', reason: 'prefix-in-use', detail }] };
  }
  if (result === undefined) throw failure;
  return result;
}

async function applyEdits(xml: string, edits: readonly ElementEdit[], options: { readonly locale?: Locale }): Promise<AnnotateElementsResult> {
  const locale = options.locale ?? 'en';
  const T = agentToolMessages(locale);
  const read = await readLossless(xml);
  const byId = new Map<string, ModdleElement>();
  for (const el of walkAnnotatable(read.root)) if (!byId.has(el.id)) byId.set(el.id, el);
  const hosts = [...byId].map(([id, el]) => ({ id, type: el.$type, processRef: el.processRef?.id as string | undefined }));
  const definitions = uniqueDefinitions([...byId.values()].flatMap((el) => readElementAnnotations(el).attributeDefinitions ?? []));

  const snapshot = (el: ModdleElement): string => canonical({ name: nameOf(el), annotations: readElementAnnotations(el) });
  const holderOf = (el: ModdleElement): ModdleElement =>
    byId.get(documentationHolder({ id: el.id, type: el.$type, processRef: el.processRef?.id as string | undefined })) ?? el;
  /** The process of each element, with its lists as read: what a batch may carry, whatever it edits first. */
  const parties = edits.some(namesParties) ? processParties(read.root) : new Map<ModdleElement, ProcessParties>();
  /**
   * Each edited element with the holder of its description and, when its suppliers or customers are
   * written, its process and every pool of it; and how each read before any edit.
   */
  const watched = new Map<string, Set<ModdleElement>>();
  const before = new Map<ModdleElement, string>();
  for (const edit of edits) {
    const el = byId.get(edit.elementId);
    if (el === undefined) continue;
    const els = watched.get(edit.elementId) ?? new Set([el, holderOf(el)]);
    watched.set(edit.elementId, els);
    const mine = namesParties(edit) ? parties.get(el) : undefined;
    if (mine !== undefined) for (const one of [mine.process, ...mine.pools]) els.add(one);
    for (const one of els) if (!before.has(one)) before.set(one, snapshot(one));
  }
  const refusals: ElementEditRefusal[] = [];
  /**
   * The last edit that names each list of objects of an element writes it, so every edit is checked
   * against what the element already had, as for suppliers and customers.
   */
  const listKey = (id: string, list: ObjectList): string => JSON.stringify([id, list]);
  const lastOf = new Map<string, number>();
  edits.forEach((edit, index) => {
    for (const list of OBJECT_LISTS) if (edit[list] !== undefined) lastOf.set(listKey(edit.elementId, list), index);
  });

  edits.forEach((edit, index) => {
    const id = edit.elementId;
    const base = { index, elementId: id };
    const el = byId.get(id);
    if (el === undefined) {
      refusals.push({ ...base, reason: 'no-element', detail: T.noElement(id) });
      return;
    }
    const host = { id, type: el.$type };
    const holder = holderOf(el);

    const own: Annotations = readElementAnnotations(el);
    const found = elementEditShapeRefusals(edit, { index, locale, current: own.responsibilities ?? [] });
    if (edit.name !== undefined && !hasName(el)) found.push({ ...base, field: 'name', reason: 'no-name', detail: T.noName(id, el.$type) });
    if (el.$type === 'bpmn:Process') {
      const pool = poolOfProcess(id, hosts);
      if (pool !== undefined) {
        for (const field of ['responsibilities', 'refs', ...OBJECT_LISTS] as const) {
          if (edit[field] !== undefined) found.push({ ...base, field, reason: 'process-raci-on-pool', detail: T.processRaciOnPool(id, pool) });
        }
      }
    }
    for (const problem of partyProblems(edit, parties.get(el))) {
      found.push({ ...base, field: problem.list, reason: problem.reason, detail: partyProblemText(problem, id, locale) });
    }
    for (const problem of objectProblems(edit, el)) {
      found.push({ ...base, field: problem.list, reason: problem.reason, detail: objectProblemText(problem, locale) });
    }
    let attributes: AttributeValue[] | undefined;
    if (edit.attributes !== undefined) {
      const merged = mergedAttributes(edit.attributes, host, own.attributes ?? [], definitions, base, locale);
      found.push(...merged.refusals);
      attributes = merged.values;
    }
    if (found.length > 0) {
      refusals.push(...found);
      return;
    }
    if (refusals.length > 0) return; // nothing will be written: no need to apply

    const change: Annotations = {};
    if (edit.documentation !== undefined && holder === el) change.documentation = edit.documentation;
    if (edit.responsibilities !== undefined) change.responsibilities = edit.responsibilities.map(({ type, roleRef }) => ({ type, roleRef: roleRef.trim() }));
    if (edit.refs !== undefined) {
      const refs: Refs = {};
      for (const [kind, list] of Object.entries(edit.refs)) refs[kind as RefKind] = list.map((ref) => ref.trim());
      change.refs = refs;
    }
    for (const list of PARTY_LISTS) if (edit[list] !== undefined) change[list] = [...edit[list]];
    for (const list of OBJECT_LISTS) if (edit[list] !== undefined && lastOf.get(listKey(id, list)) === index) change[list] = edit[list];
    if (attributes !== undefined) change.attributes = attributes;
    if (Object.keys(change).length > 0) applyAnnotations(read, el, change, parties.get(el));
    if (edit.documentation !== undefined && holder !== el) applyAnnotations(read, holder, { documentation: edit.documentation });
    if (edit.name === '') delete el.name;
    else if (edit.name !== undefined) el.name = edit.name;
  });

  if (refusals.length > 0) return { xml, changed: [], refusals };
  const changed = [...watched].filter(([, els]) => [...els].some((el) => snapshot(el) !== before.get(el))).map(([id]) => id);
  if (changed.length === 0) return { xml, changed: [], refusals: [] };
  return { xml: await read.write(), changed, refusals: [] };
}

/**
 * The whole RACI list of an element once "the `letter` column of this row now holds `roleRefs`":
 * the entries of `letter` are replaced, in the order given, at the position of the first one (at
 * the end when there was none); every other entry, foreign types included, keeps its order. Empty
 * `roleRefs` removes the letter.
 */
export function withRaciLetter(
  responsibilities: readonly Responsibility[],
  letter: string,
  roleRefs: readonly string[],
): Responsibility[] {
  const replacement = roleRefs.map((roleRef) => ({ type: letter, roleRef }));
  const out: Responsibility[] = [];
  let placed = false;
  for (const entry of responsibilities) {
    if (entry.type !== letter) out.push({ type: entry.type, roleRef: entry.roleRef });
    else if (!placed) {
      placed = true;
      out.push(...replacement);
    }
  }
  if (!placed) out.push(...replacement);
  return out;
}

/** A list-of-ids cell (RM-03 § 10): the ids joined by `; `, or the JSON of the array when an entry is outside the id grammar. */
export function formatIdListCell(ids: readonly string[]): string {
  return ids.every((id) => isCatalogId(id)) ? ids.join('; ') : JSON.stringify(ids);
}

export { parseIdListCell, type IdListCell };

