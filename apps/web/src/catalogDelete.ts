/**
 * Safe delete and adopt-with-rewrite of catalog objects (#675, RM-01 § 3.4): the logic between the
 * engine's operations (#672) and the catalog panel. Pure: no React, no bpmn-js, so
 * `catalogDelete.test.ts` covers it without a canvas.
 *
 * - Deleting an object in use is refused with its uses (`attemptDelete`); the caller asks again with
 *   one of the two choices, *replace with* or *remove references*. There is no forced delete.
 * - These operations, and adopting a value that cannot be an id, rewrite the BPMN of several
 *   processes. A process that is not on the canvas takes the engine's XML; the one on the canvas is
 *   changed in place (`Modelador.referencias`), so its ⌘Z history stays as it was. What to change
 *   there is `referenceChanges`: per element, the catalog references it must end up with.
 */
import {
  CatalogError,
  isAdoptableId,
  processesOf,
  isUnknownParty,
  type CatalogObject,
  type CatalogOperationResult,
  type CatalogUse,
  type MapUse,
  type ProcessDocument,
  type ProjectDocument,
  type UnresolvedReference,
  deleteCatalogObject,
  relationOf,
} from '@lila-modeler/engine/project';
import { AnnotationContentLossError, describeContentLoss, PrefixInUseError, readCatalogReferences } from '@lila-modeler/engine/bpmn';
import { messages } from '@lila-modeler/engine/messages';
import type { Locale } from './i18n';
import type { CatalogIndexState } from './catalogo';
import { mismoContenido } from './confirmacion';

/**
 * What happens to the references of an object in use when it is deleted (RM-01 § 3.4), and whether
 * the measurements of a KPI go with it (RM-05 § 10.4).
 */
export type DeleteChoice = ({ readonly replaceWith: string } | { readonly removeReferences: true } | {}) & { readonly deleteMeasurements?: true };

/** Why a delete was refused: the object is in use, has measurements, or their file cannot be read. */
export type DeleteRefusal =
  | { readonly state: 'in-use'; readonly uses: readonly (CatalogUse | MapUse)[] }
  | { readonly state: 'has-measurements'; readonly count: number }
  | { readonly state: 'unreadable'; readonly file: string };

export type DeleteAttempt = { readonly state: 'deleted'; readonly result: CatalogOperationResult } | DeleteRefusal;

/**
 * Deletes `object` from `document` — which must hold every process, or a use would be missed.
 * Without a `choice` an object in use is refused (`in-use`, the engine's `LILA-OBJECT-IN-USE`) and
 * nothing changes; a KPI with measurements and one with an unreadable file are answered too. Any other refusal (the object changed since it was read, the replacement is of
 * another type…) throws the engine's `CatalogError`.
 *
 * #1045: `seen` is the refusal `choice` answers. When the object is refused for something else now
 * (another use, another number of measurements), that is answered instead and nothing changes.
 */
export async function attemptDelete(
  document: ProjectDocument,
  object: Pick<CatalogObject, 'id' | 'type' | 'revision'>,
  choice?: DeleteChoice,
  seen?: DeleteRefusal,
): Promise<DeleteAttempt> {
  if (seen !== undefined) {
    const now = await attemptDelete(document, object);
    const said = (r: DeleteRefusal): readonly unknown[] => (r.state === 'in-use' ? r.uses : [r]);
    if (now.state !== 'deleted' && !(now.state === seen.state && mismoContenido(said(now), said(seen)))) return now;
  }
  try {
    const result = await deleteCatalogObject(document, { id: object.id, type: object.type, baseRevision: object.revision, ...choice });
    return { state: 'deleted', result };
  } catch (e) {
    if (e instanceof CatalogError && e.problem.reason === 'in-use') return { state: 'in-use', uses: e.problem.uses };
    if (e instanceof CatalogError && e.problem.reason === 'has-measurements') return { state: 'has-measurements', count: e.problem.count };
    if (e instanceof CatalogError && e.problem.reason === 'unreadable') return { state: 'unreadable', file: e.problem.file };
    throw e;
  }
}

/**
 * Whether adopting `id` rewrites BPMN (RM-01 § 2.3): a value that is not of the id grammar, is a
 * reserved name, or is already the id of an object of another type cannot be the new object's id,
 * so the object gets a generated one and every reference with that value is rewritten to it.
 */
export function adoptionRewrites(catalog: readonly CatalogObject[], id: string): boolean {
  return !(isAdoptableId(id) && !catalog.some((o) => o.id === id));
}

/** The unresolved references adopting `id` as a `type` resolves, or why they are not known yet. */
export function adoptionPlaces(index: CatalogIndexState, type: string, id: string): readonly UnresolvedReference[] | 'pending' | 'unavailable' {
  if (typeof index === 'string') return index;
  // A supplier or customer of an unknown type is not adopted: it points at no object (RM-06 § 5.4).
  return index.unresolved.filter((r) => r.type === type && r.id === id && !('element' in r && isUnknownParty(r.relation)));
}

const BPMN_MODEL = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

/** The words for a model the reader fails on with no content reason of its own. */
export interface RazonesDeLectura {
  readonly xmlRoto: string;
  readonly noEsBpmn: string;
  readonly noSeLee: string;
}

/**
 * #1050: why a model cannot be read or written back, in words: what the engine says of its content,
 * or else what a check of the XML finds. Never the parser's text: it arrives both as a plain error
 * and as a content issue of kind `other`.
 */
export function motivoDelModelo(error: unknown, xml: string, locale: Locale, razones: RazonesDeLectura): string {
  const C = messages(locale).cli;
  if (error instanceof PrefixInUseError) return C.prefixInUse(error.use.prefix, error.use.namespace);
  const issues = error instanceof AnnotationContentLossError ? error.issues : [];
  const words = issues.filter((issue) => issue.kind !== 'other');
  if (words.length > 0 && words.length === issues.length) return describeContentLoss(words, C);
  const leido = new DOMParser().parseFromString(xml, 'application/xml');
  // The control characters XML forbids are checked apart: a browser's parser may stop at a NUL.
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml) || leido.getElementsByTagName('parsererror').length > 0) return razones.xmlRoto;
  if (words.length > 0) return describeContentLoss(words, C);
  const raiz = leido.documentElement;
  return raiz.localName === 'definitions' && raiz.namespaceURI === BPMN_MODEL ? razones.noSeLee : razones.noEsBpmn;
}

/** One catalog reference of an element: its relation (`responsibility:R`, `systemRef`…) and the id it holds. */
export interface ElementReference {
  readonly relation: string;
  readonly id: string;
}

/** By element id, the catalog references that element must end up with, in order (`[]`: none). */
export type ReferenceChanges = ReadonlyMap<string, readonly ElementReference[]>;

/**
 * Every catalog reference of `xml` by element, in document order, each copy of a repeated one: the
 * usage index counts a repeated supplier or customer once, and the canvas must keep them all.
 */
async function referencesByElement(xml: string): Promise<Map<string, ElementReference[]>> {
  const out = new Map<string, ElementReference[]>();
  for (const reference of await readCatalogReferences(xml)) {
    const list = out.get(reference.elementId) ?? [];
    list.push({ relation: relationOf(reference), id: reference.ref });
    out.set(reference.elementId, list);
  }
  return out;
}

/**
 * What turns the references of `fromXml` into those of `toXml`: for each element whose references
 * differ, the ones it has in `toXml`. Elements whose references are the same are left out, so
 * applying the result to a diagram edited since touches only what the operation changed.
 */
export async function referenceChanges(fromXml: string, toXml: string): Promise<ReferenceChanges> {
  const [from, to] = [await referencesByElement(fromXml), await referencesByElement(toXml)];
  const changes = new Map<string, readonly ElementReference[]>();
  for (const element of new Set([...from.keys(), ...to.keys()])) {
    const target = to.get(element) ?? [];
    if (JSON.stringify(from.get(element) ?? []) !== JSON.stringify(target)) changes.set(element, target);
  }
  return changes;
}

/** A process an operation rewrote: as it is after it, and how to apply or revert it on a live canvas. */
export interface RewrittenProcess {
  readonly slug: string;
  /** The process in the document after the operation: its new XML, its revision one up. */
  readonly after: ProcessDocument;
  /** `referenceChanges` from the XML before to the XML after. */
  readonly apply: ReferenceChanges;
  /** The same elements with the references they had before: what «Undo last catalog change» puts back. */
  readonly revert: ReferenceChanges;
}

/** The processes `result` rewrote in `before` (`change.processes`), in that order. */
export async function rewrittenProcesses(before: ProjectDocument, result: Pick<CatalogOperationResult, 'document' | 'change'>): Promise<RewrittenProcess[]> {
  const was = new Map(processesOf(before).map((p) => [p.slug, p]));
  const is = new Map(processesOf(result.document).map((p) => [p.slug, p]));
  const out: RewrittenProcess[] = [];
  for (const { slug } of result.change.processes) {
    const [previous, after] = [was.get(slug), is.get(slug)];
    if (previous === undefined || after === undefined) continue;
    out.push({
      slug,
      after,
      apply: await referenceChanges(previous.model.xml, after.model.xml),
      revert: await referenceChanges(after.model.xml, previous.model.xml),
    });
  }
  return out;
}
