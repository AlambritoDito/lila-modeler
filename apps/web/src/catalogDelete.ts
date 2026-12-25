/**
 * Safe delete and adopt-with-rewrite of catalog objects (#675, RM-01 § 3.4): the logic between the
 * engine's operations (#672) and the catalog panel. Pure: no React, no bpmn-js, so
 * `catalogDelete.test.ts` covers it without a canvas.
 *
 * - Deleting an object in use is refused with its uses (`attemptDelete`); the caller asks again with
 *   one of the two choices, *replace with* or *remove references*. There is no forced delete.
 * - #1308 (RM-10 § 5.3): one that quality records name is asked about too, with their number, and
 *   evidence goes (`dropEvidence`) only as the answer to a question that said it was evidence.
 * - These operations, and adopting a value that cannot be an id, rewrite the BPMN of several
 *   processes. A process that is not on the canvas takes the engine's XML; the one on the canvas is
 *   changed in place (`Modelador.referencias`), so its ⌘Z history stays as it was. What to change
 *   there is `referenceChanges`: per element, the catalog references it must end up with.
 */
import {
  assertNotEvidence,
  CatalogError,
  qualityUses,
  isAdoptableId,
  processesOf,
  isUnknownTyped,
  measurementPath,
  type CatalogObject,
  type CatalogOperationResult,
  type CatalogProblem,
  type CatalogUse,
  type MapUse,
  type ProcessDocument,
  type ProjectDocument,
  type UnresolvedReference,
  deleteCatalogObject,
  deleteMeasurements,
  relationOf,
  type CatalogChange,
  type Measurement,
  versionUses,
  type ReadVersionFile,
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

/**
 * Everything the panel states about a delete it asks about (#1045), read from one document at once.
 * What the user answers is this, whole; the replacement is the only part they choose.
 */
export interface DeleteStatement {
  readonly project: string;
  readonly type: string;
  readonly id: string;
  readonly name: string;
  readonly uses: readonly (CatalogUse | MapUse)[];
  /** How many measurements of a KPI go with it (RM-05 § 10.4). */
  readonly measurements: number;
  /** The measurement file of a KPI that cannot be read: it cannot be deleted. */
  readonly unreadable: string | null;
  /** #1191: `unreadable` was repaired since, with measurements the document does not have: opening the project again loads them. */
  readonly repaired: boolean;
  readonly replacement: { readonly id: string; readonly name: string } | null;
  /** RM-10 § 5.3: how many quality records name the object, and how many record files could not be read. */
  readonly quality: { readonly qualityUses: number; readonly unreadableRecords: number };
  /** What the engine refuses the delete with without `dropEvidence` (`is-evidence`); `null` when it is no evidence. */
  readonly evidence: Extract<CatalogProblem, { reason: 'is-evidence' }> | null;
}

/** `asked`: the delete needs an answer to `says`; `changed`, when it is not what was answered. `gone`: the object is not there. */
export type DeleteRefusal = { readonly state: 'asked'; readonly says: DeleteStatement; readonly changed: boolean } | { readonly state: 'gone' };

export type DeleteAttempt = { readonly state: 'deleted'; readonly result: CatalogOperationResult } | DeleteRefusal;

type Target = Pick<CatalogObject, 'id' | 'type' | 'revision'>;

/** The types a record can name (§ 5.1, § 5.2): for another one, a record file that could not be read is no news. */
const NAMEABLE: ReadonlySet<string> = new Set(['risk', 'control', 'role', 'document']);

/** The refusal of the evidence rule, asked of the engine apart: an object in use is refused for that first. */
function evidenceOfDelete(document: ProjectDocument, object: CatalogObject): DeleteStatement['evidence'] {
  try {
    assertNotEvidence(document, object, false);
  } catch (e) {
    if (e instanceof CatalogError && e.problem.reason === 'is-evidence') return e.problem;
    throw e;
  }
  return null;
}

/** What `document` holds now of what the panel states about `object`; `null` when the object is gone. */
async function statementOf(document: ProjectDocument, { id, type, revision }: Target, now: FileNow, replaceWith?: string): Promise<DeleteStatement | null> {
  const find = (wanted: string | undefined): CatalogObject | undefined => document.catalog?.find((o) => o.type === type && o.id === wanted);
  const object = find(id);
  if (object === undefined) return null;
  let uses: DeleteStatement['uses'] = [];
  try {
    await deleteCatalogObject(document, { id, type, baseRevision: revision }); // Answers a new document: `document` stays as it is.
  } catch (e) {
    if (!(e instanceof CatalogError)) throw e;
    if (e.problem.reason === 'in-use') uses = e.problem.uses;
    else if (e.problem.reason !== 'has-measurements' && e.problem.reason !== 'unreadable' && e.problem.reason !== 'is-evidence') throw e;
  }
  const file = measurementPath(id);
  const measured = type === 'kpi' ? document.measurements?.find((m) => m.id === id) : undefined;
  const replacement = find(replaceWith);
  const unreadable = type === 'kpi' && document.problems?.some((p) => p.file === file) === true ? file : null;
  return {
    project: document.id, type, id, name: object.name, uses, measurements: measured?.measurements.length ?? 0,
    unreadable, repaired: unreadable !== null && now === 'readable',
    replacement: replacement === undefined ? null : { id: replacement.id, name: replacement.name },
    quality: qualityUses(document, { object: { type, id } }),
    evidence: evidenceOfDelete(document, object),
  };
}

/** What a store answers of the measurement file of a KPI now (`measurementFile`); `null`: not known. */
type FileNow = 'absent' | 'readable' | 'unreadable' | null;

/**
 * #1191: `document` with what its store says `now` of the measurement file of `kpi`: it may have been
 * damaged or repaired since it was read. One repaired whose measurements `document` does not have
 * still refuses: the delete would leave them without their KPI.
 */
function withMeasurementFile(document: ProjectDocument, kpi: string, now: FileNow): ProjectDocument {
  if (now === null || (now === 'readable' && document.measurements?.some((m) => m.id === kpi) !== true)) return document;
  const file = measurementPath(kpi);
  const problems = (document.problems ?? []).filter((p) => p.file !== file);
  return { ...document, problems: now === 'unreadable' ? [...problems, { file, message: '' }] : problems };
}

/**
 * Deletes `object` from `document` — which must hold every process, or a use would be missed.
 * Without a `choice` an object in use, a KPI with measurements, one with an unreadable file and one
 * that quality records name (or may name) are asked about, and nothing changes. Any other refusal (the object changed since it was read, the
 * replacement is of another type…) throws the engine's `CatalogError`.
 *
 * #1045: `seen` is the statement `choice` answers. When `document`, the one deleted from, no longer
 * says the same, it is asked again and nothing changes. An object that lost all its uses and is the
 * same in the rest goes: less happens than was announced.
 *
 * `now` (#1191): the measurement file of a KPI as the store of `opened` has it now.
 */
export async function attemptDelete(opened: ProjectDocument, object: Target, choice?: DeleteChoice, seen?: DeleteStatement, now: FileNow = null): Promise<DeleteAttempt> {
  const document = object.type === 'kpi' ? withMeasurementFile(opened, object.id, now) : opened;
  const says = await statementOf(document, object, now, seen?.replacement?.id);
  if (says === null || (seen !== undefined && says.project !== seen.project)) return { state: 'gone' };
  if (seen !== undefined) {
    const same = mismoContenido([{ ...says, uses: [] }], [{ ...seen, uses: [] }]) && (says.uses.length === 0 || mismoContenido(says.uses, seen.uses));
    if (!same) return { state: 'asked', says, changed: true };
  }
  const { qualityUses: named, unreadableRecords } = says.quality;
  const asks = says.uses.length + says.measurements + named > 0 || (unreadableRecords > 0 && NAMEABLE.has(object.type));
  // Evidence is never lost to a choice that answered no question, nor one that did not say it (`seen`).
  const confirmed = choice !== undefined && seen !== undefined;
  if (says.unreadable !== null || (choice === undefined && asks) || (says.evidence !== null && !confirmed)) return { state: 'asked', says, changed: false };
  const dropEvidence = says.evidence === null ? {} : { dropEvidence: true };
  return { state: 'deleted', result: await deleteCatalogObject(document, { id: object.id, type: object.type, baseRevision: object.revision, ...choice, ...dropEvidence }) };
}

/** RM-09 § 3.4: in how many saved versions an object appears, and how many could not be read. */
export interface VersionsStatement {
  readonly versions: number;
  readonly unreadable: number;
}

/** `null`: no version uses the object, and every one was read. */
export async function versionsStatement(document: ProjectDocument, read: ReadVersionFile, { type, id }: Pick<CatalogObject, 'type' | 'id'>): Promise<VersionsStatement | null> {
  const { uses, unreadable } = await versionUses(document, read, { type, id });
  const versions = new Set(uses.map((use) => use.version)).size;
  return versions + unreadable.length === 0 ? null : { versions, unreadable: unreadable.length };
}

/** What the KPI board shows before it deletes the measurements of a KPI that does not exist (#968). */
export interface OrphanStatement {
  /** Which opened document it was read from: a copy of a project has its id. */
  readonly opened: number;
  readonly kpi: string;
  readonly measurements: readonly Measurement[];
}

/** `asked`: `says` is what the document holds now, not what was shown. `gone`: no file, or its KPI is back. */
export type OrphanAttempt =
  | { readonly state: 'deleted'; readonly result: { readonly document: ProjectDocument; readonly changed: boolean; readonly change: CatalogChange } }
  | { readonly state: 'asked'; readonly says: OrphanStatement }
  | { readonly state: 'gone' };

/**
 * Deletes the measurements `seen` shows, if `document` still says the same (#1045). The change names
 * the KPI as deleted, which is what makes «Undo last catalog change» bring the file back.
 */
export function attemptDeleteOrphan(document: ProjectDocument, opened: number, seen: OrphanStatement): OrphanAttempt {
  const file = document.measurements?.find((m) => m.id === seen.kpi);
  if (opened !== seen.opened || file === undefined || file.measurements.length === 0 || document.catalog?.some((o) => o.type === 'kpi' && o.id === seen.kpi) === true) return { state: 'gone' };
  if (!mismoContenido(file.measurements, seen.measurements)) return { state: 'asked', says: { ...seen, measurements: file.measurements } };
  const { document: after, changed } = deleteMeasurements(document, seen.kpi, 'all');
  return { state: 'deleted', result: { document: after, changed, change: { created: [], updated: [], deleted: [`kpi/${seen.kpi}`], processes: [], wouldUpgrade: false } } };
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
  // One of an unknown type is not adopted: it points at no object (RM-06 § 5.4, RM-08 § 6).
  return index.unresolved.filter((r) => r.type === type && r.id === id && !('element' in r && isUnknownTyped(r.relation)));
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
 * usage index counts a repeated supplier, customer or object once, and the canvas must keep them all.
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
