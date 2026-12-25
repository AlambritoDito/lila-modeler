/**
 * Operations on the catalog of a repository (#672, RM-01 § 2.3, § 3.4, § 5.4): list, read, create,
 * update, delete and adopt catalog objects. One mechanism for the known catalog types (role, unit,
 * system, document, position, person, risk scale, risk, control, KPI, product, data
 * entity).
 *
 * Every operation is pure: it takes a document and returns a new one plus a change summary, and
 * never mutates its input, so a caller can keep the previous document as an undo snapshot (#93)
 * and a file wrapper can write the result or, on a dry run, not. The first object created or adopted
 * takes a version 1 or 2 document to version 3 (`withCatalog`); the summary says so (`wouldUpgrade`).
 *
 * Failures are `CatalogError`s with a stable `LILA-…` code (the seam `ProjectFormatError` uses), so
 * each front end words them in its own language; the disk wrappers map `LILA-OBJECT-IN-USE` and
 * `LILA-REVISION` to the public codes of ADR-032.
 */
import { rewriteCatalogReferences, type CatalogReference } from '../bpmn/annotate.js';
import { trimSpace } from '../bpmn/ids.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import {
  canonicalCatalogObject,
  CATALOG_TYPES,
  catalogFieldProblems,
  catalogObjectProblem,
  compareCatalogObjects,
  isAdoptableId,
  isCatalogId,
  gridOf,
  isEditableCatalogObject,
  isKnownCatalogType,
  newCatalogId,
  TYPE_FIELDS,
  type CatalogAttribute,
  type CatalogObject,
} from './catalog.js';
import { ENTRY_KEYS } from './catalog-cells.js';
import { tooDeep } from './entry-lines.js';
import { components, mapIndex, type MapUse } from './map-index.js';
import { rewriteObjectNodes } from './map-ops.js';
import { MAP_OBJECT_TYPES } from './map-registry.js';
import { withMaps } from './maps.js';
import { measurementPath, withMeasurements } from './measurements.js';
import { isPoolLink, poolLinkKey } from './pool-links.js';
import { excludedRecordFiles, qualityEnabled } from './quality.js';
import { unitsUnder } from './raci-view.js';
import { processesOf, withProcesses } from './repository.js';
import type { ProcessDocument, ProjectDocument } from './types.js';
import { upgradesToVersion3, withCatalog } from './upgrade.js';
import { catalogKey, entryKey, expectedTypeOf, ofProcess, REFERENCE_FIELDS, referencesOf, refOfEntry, usageIndex, type CatalogUse, type ReferenceTable } from './usage.js';

/** Stable codes of a refused catalog operation (see the header). */
export type CatalogErrorCode = 'LILA-NO-OBJECT' | 'LILA-REVISION' | 'LILA-OBJECT-IN-USE' | 'LILA-CATALOG';

/** What exactly was refused, for the caller to word. */
export type CatalogProblem =
  | { readonly reason: 'no-object'; readonly id: string; readonly type?: string }
  | { readonly reason: 'ambiguous-id'; readonly id: string; readonly types: readonly string[] }
  | { readonly reason: 'revision'; readonly id: string; readonly expected: number; readonly actual: number }
  /** `uses`: those of the usage index, then the map nodes that show the object (RM-07 § 10.3). */
  | { readonly reason: 'in-use'; readonly type: string; readonly id: string; readonly uses: readonly (CatalogUse | MapUse)[] }
  | { readonly reason: 'unknown-type'; readonly type: string }
  | { readonly reason: 'read-only'; readonly type: string; readonly id: string }
  | { readonly reason: 'unknown-field'; readonly type: string; readonly field: string }
  | { readonly reason: 'invalid'; readonly detail: string }
  | { readonly reason: 'replace-and-remove' }
  | { readonly reason: 'replace-self'; readonly id: string }
  | { readonly reason: 'self-reference'; readonly id: string }
  | { readonly reason: 'replace-type'; readonly id: string; readonly type: string; readonly replaceWith: string; readonly replaceType: string }
  | { readonly reason: 'already-resolved'; readonly type: string; readonly id: string }
  | { readonly reason: 'empty-ref' }
  | { readonly reason: 'parent-cycle'; readonly id: string; readonly parentRef: string }
  /** RM-08 § 2: `component` is the product `id` or contains it. */
  | { readonly reason: 'component-cycle'; readonly id: string; readonly component: string }
  | { readonly reason: 'no-reference'; readonly field: string; readonly type: string; readonly id: string; readonly found?: string }
  | { readonly reason: 'duplicate-reference'; readonly field: string; readonly id: string }
  | { readonly reason: 'scale-in-use'; readonly id: string; readonly risks: readonly string[] }
  | { readonly reason: 'scale-range'; readonly field: string; readonly id: string; readonly level: number; readonly levels: number }
  | { readonly reason: 'replace-scale'; readonly id: string; readonly replaceWith: string }
  /** A KPI with measurements (RM-05 § 10.4): deleting it needs `deleteMeasurements`. */
  | { readonly reason: 'has-measurements'; readonly id: string; readonly count: number }
  /** A KPI whose measurement file was excluded because it could not be read. */
  | { readonly reason: 'unreadable'; readonly id: string; readonly file: string }
  /**
   * A document that is, or may be, evidence of a quality record (RM-10 § 5.3): `records` loaded ones
   * name it, `files` are the record files that could not be read, `attachment` says that it has a
   * file and `off` that the records are turned off.
   */
  | { readonly reason: 'is-evidence'; readonly id: string; readonly records: number; readonly files: readonly string[]; readonly attachment: boolean; readonly off: boolean };

const CODE_OF: Readonly<Record<CatalogProblem['reason'], CatalogErrorCode>> = {
  'no-object': 'LILA-NO-OBJECT',
  'ambiguous-id': 'LILA-NO-OBJECT',
  revision: 'LILA-REVISION',
  'in-use': 'LILA-OBJECT-IN-USE',
  'unknown-type': 'LILA-CATALOG',
  'read-only': 'LILA-CATALOG',
  'unknown-field': 'LILA-CATALOG',
  invalid: 'LILA-CATALOG',
  'replace-and-remove': 'LILA-CATALOG',
  'replace-self': 'LILA-CATALOG',
  'self-reference': 'LILA-CATALOG',
  'replace-type': 'LILA-CATALOG',
  'already-resolved': 'LILA-CATALOG',
  'empty-ref': 'LILA-CATALOG',
  'parent-cycle': 'LILA-CATALOG',
  'component-cycle': 'LILA-CATALOG',
  'no-reference': 'LILA-CATALOG',
  'duplicate-reference': 'LILA-CATALOG',
  'scale-in-use': 'LILA-CATALOG',
  'scale-range': 'LILA-CATALOG',
  'replace-scale': 'LILA-CATALOG',
  'has-measurements': 'LILA-CATALOG',
  unreadable: 'LILA-CATALOG',
  'is-evidence': 'LILA-CATALOG',
};

function englishOf(problem: CatalogProblem): string {
  switch (problem.reason) {
    case 'no-object':
      return `no catalog object ${problem.type === undefined ? '' : `of type ${problem.type} `}has the id "${problem.id}".`;
    case 'ambiguous-id':
      return `"${problem.id}" is the id of objects of several types (${problem.types.join(', ')}); give the type.`;
    case 'revision':
      return `${problem.id} is at revision ${problem.actual}, not ${problem.expected}: it changed since it was read.`;
    case 'in-use':
      return `${problem.type}/${problem.id} is in use (${problem.uses.length}); delete it with replaceWith or removeReferences.`;
    case 'unknown-type':
      // A known type gets here only from the sheets, which do not cover it yet.
      if (isKnownCatalogType(problem.type)) return `"${problem.type}" has no catalog sheet yet.`;
      return `"${problem.type}" is not a catalog type of this build (${CATALOG_TYPES.join(', ')}).`;
    case 'read-only':
      // An object of a known type is read-only only for a field it holds (RM-03 § 12).
      return isKnownCatalogType(problem.type)
        ? `${problem.type}/${problem.id} has a field this build cannot read (see the project's problems); it is read-only until the file is fixed.`
        : `${problem.type}/${problem.id} is of a type this build does not know; it is read-only.`;
    case 'unknown-field':
      return problem.field === 'attachment'
        ? '"attachment" is set with attach and removed with detach; leave it out.'
        : `a ${problem.type} has no field "${problem.field}".`;
    case 'invalid':
      return problem.detail;
    case 'replace-and-remove':
      return 'give replaceWith or removeReferences, not both.';
    case 'replace-self':
      return `${problem.id} cannot replace itself.`;
    case 'self-reference':
      return `system/${problem.id} cannot depend on itself.`;
    case 'replace-type':
      return `${problem.replaceWith} is a ${problem.replaceType}, not a ${problem.type} like ${problem.id}.`;
    case 'already-resolved':
      return `${problem.type}/${problem.id} is already in the catalog.`;
    case 'empty-ref':
      return 'the reference to adopt is empty.';
    case 'parent-cycle':
      return `unit/${problem.parentRef} is unit/${problem.id} or under it: as its parent it would close a parentRef cycle.`;
    case 'component-cycle':
      return `product/${problem.component} is product/${problem.id} or contains it: as its component it would close a loop of components.`;
    case 'no-reference':
      return problem.type === 'process'
        ? `the ${problem.field} reference "${problem.id}" matches no process of the repository.`
        : `the ${problem.field} reference "${problem.id}" matches no ${problem.type} object in the catalog.`;
    case 'duplicate-reference':
      return `${problem.field} lists "${problem.id}" more than once.`;
    case 'scale-in-use':
      return `risk-scale/${problem.id} cannot have that number of levels: these risks hold a higher value: ${problem.risks.join(', ')}.`;
    case 'scale-range':
      return `"${problem.field}" is ${problem.level}, above the ${problem.levels} levels of risk-scale/${problem.id}.`;
    case 'replace-scale':
      return `risk-scale/${problem.replaceWith} does not have as many likelihood and impact levels as risk-scale/${problem.id}.`;
    case 'has-measurements':
      return `kpi/${problem.id} has measurements (${problem.count}); delete it with deleteMeasurements to delete them too.`;
    case 'unreadable':
      return `the measurements of kpi/${problem.id} (${problem.file}) could not be read, so it cannot be deleted; fix or remove that file by hand first.`;
    case 'is-evidence':
      return evidenceText(problem, 'en');
  }
}

/** The text of an `is-evidence` refusal: the sentences of RM-10 § 5.3 that apply, in its order. */
export function evidenceText({ id, records, files, attachment, off }: Extract<CatalogProblem, { reason: 'is-evidence' }>, locale: Locale): string {
  const T = agentToolMessages(locale);
  return [
    T.evidenceNothingChanged(`document/${id}`),
    ...(records > 0 ? [T.evidenceOfRecords(records)] : []),
    ...(files.length > 0 ? [T.evidenceUnreadableFiles(files)] : []),
    ...(attachment ? [T.evidenceFileLeaves()] : []),
    ...(off ? [T.evidenceRecordsOff()] : []),
    T.evidenceConfirm(),
  ].join(' ');
}

/** A refused catalog operation. Nothing was changed: operations are pure. */
export class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  constructor(readonly problem: CatalogProblem) {
    super(englishOf(problem));
    this.name = 'CatalogError';
    this.code = CODE_OF[problem.reason];
  }
}

/** What an operation changed, by `<type>/<id>` and by process (#672). */
export interface CatalogChange {
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly deleted: readonly string[];
  /** The processes whose model was rewritten, with how many references changed in each. */
  readonly processes: readonly { readonly slug: string; readonly process?: string; readonly references: number }[];
  /** The ids of the maps rewritten (RM-07 § 10.3); only when there are any. */
  readonly maps?: readonly string[];
  /** `true` when the operation takes a version 1 or 2 document to version 3 (RM-01 § 1.3). */
  readonly wouldUpgrade: boolean;
}

export interface CatalogOperationResult {
  /** The document after the operation; the input itself when nothing changed. */
  readonly document: ProjectDocument;
  /** The object created, updated, adopted or (for a delete) removed, as it is (or was) in the catalog. */
  readonly object: CatalogObject;
  readonly changed: boolean;
  readonly change: CatalogChange;
  /** With `change.maps`: how many nodes were rewritten in each of those maps, by map id. */
  readonly mapNodes?: ReadonlyMap<string, number>;
}

/**
 * The editable fields of an object, by name. On create a field left out is not set; on update a
 * field left out stays, and `null` removes an optional one. The type fields are those of
 * RM-01 § 2.2, RM-03 § 4 and RM-07 § 5 (`unitRef`, `parentRef`, `ownerRef`, `url`, `dependsOnRefs`, `roleRefs`, `head`,
 * `positionRefs`, `external`) and RM-08 § 2 and § 3 (`componentRefs`, `dataFields`, `relatesTo`); a list is replaced whole.
 */
export interface CatalogFields {
  readonly name?: string | undefined;
  readonly description?: string | null | undefined;
  readonly attributes?: readonly CatalogAttribute[] | null | undefined;
  readonly [field: string]: unknown;
}

/** The type fields an agent may set, by type (`attachment` is only `attachFile`'s and `detachFile`'s). */
export const SETTABLE: Readonly<Record<string, readonly string[]>> = {
  role: ['unitRef', 'poolLinks'],
  unit: ['parentRef', 'external'],
  system: ['ownerRef', 'url', 'dependsOnRefs'],
  document: ['ownerRef', 'url'],
  position: ['unitRef', 'roleRefs', 'head'],
  person: ['positionRefs'],
  'risk-scale': ['likelihoodLevels', 'impactLevels', 'bands'],
  // The assessment fields of a risk have checks of their own on top of these (`assessmentProblem`).
  risk: TYPE_FIELDS.risk,
  control: ['ownerRef', 'kind', 'method', 'frequency', 'key', 'evidenceRefs'],
  kpi: TYPE_FIELDS.kpi,
  product: TYPE_FIELDS.product,
  'data-entity': TYPE_FIELDS['data-entity'],
};
/** Every field a request may name: a type that does not take one refuses it (`unknown-field`). */
const TYPE_FIELD_NAMES = [...new Set([...Object.values(SETTABLE).flat(), ...TYPE_FIELDS.risk])];

function fail(problem: CatalogProblem): never {
  throw new CatalogError(problem);
}

/** The catalog of `document`, in catalog order (by type, then id); only `type`'s objects when given. */
export function listCatalog(document: ProjectDocument, options: { readonly type?: string | undefined } = {}): CatalogObject[] {
  return (document.catalog ?? []).filter((object) => options.type === undefined || object.type === options.type).sort(compareCatalogObjects);
}

/** The object `id` (of `type`, when given). Throws `LILA-NO-OBJECT` when there is none, or several types share the id. */
export function getCatalogObject(document: ProjectDocument, target: { readonly id: string; readonly type?: string | undefined }): CatalogObject {
  const found = (document.catalog ?? []).filter((o) => o.id === target.id && (target.type === undefined || o.type === target.type));
  if (found.length === 0) fail({ reason: 'no-object', id: target.id, ...(target.type === undefined ? {} : { type: target.type }) });
  if (found.length > 1) fail({ reason: 'ambiguous-id', id: target.id, types: found.map((o) => o.type).sort() });
  return found[0]!;
}

/** `ids` → the name of the object of `type` each one resolves to; ids that match none are left out. */
export function catalogNames(document: ProjectDocument, type: string, ids: readonly string[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const id of ids) {
    const object = (document.catalog ?? []).find((o) => o.type === type && o.id === id);
    if (object !== undefined) names[id] = object.name;
  }
  return names;
}

function assertEditable(object: CatalogObject): void {
  if (!isEditableCatalogObject(object)) fail({ reason: 'read-only', type: object.type, id: object.id });
}

/** Refuses a rewrite of references that would change an object loaded read-only (RM-03 § 8.4). */
function assertRewritable(catalog: readonly CatalogObject[], rewritten: readonly string[]): void {
  const keys = new Set(rewritten);
  const locked = catalog.find((o) => keys.has(catalogKey(o)) && !isEditableCatalogObject(o));
  if (locked !== undefined) fail({ reason: 'read-only', type: locked.type, id: locked.id });
}

/** `base` with `fields` applied (see `CatalogFields`), checked and in canonical order. */
function applyFields(base: CatalogObject, fields: CatalogFields): CatalogObject {
  const out: Record<string, unknown> = { ...base };
  const settable = SETTABLE[base.type] ?? [];
  const set = (field: string, value: unknown): void => {
    if (value === undefined) return;
    if (value === null) delete out[field];
    else out[field] = value;
  };
  // Refused, not ignored, whatever its value (RM-04 § 4.2).
  if (fields['attachment'] !== undefined) fail({ reason: 'unknown-field', type: base.type, field: 'attachment' });
  if (fields.name !== undefined) out['name'] = typeof fields.name === 'string' ? fields.name.trim() : fields.name;
  set('description', fields.description);
  set('attributes', fields.attributes === undefined || fields.attributes === null ? fields.attributes : fields.attributes.map((a) => ({ name: a.name, value: a.value })));
  for (const field of TYPE_FIELD_NAMES) {
    const value = fields[field];
    if (value === undefined) continue;
    if (!settable.includes(field)) fail({ reason: 'unknown-field', type: base.type, field });
    const reference = REFERENCE_FIELDS[base.type]?.[field];
    if (reference !== undefined && reference.many === undefined && value !== null && !isCatalogId(value)) {
      fail({ reason: 'invalid', detail: `"${field}" must be the id of an object (^[a-z0-9][a-z0-9-]{0,63}$).` });
    }
    // #1005: `external` has no read rule (a value of another tool keeps the unit editable), so it is checked here.
    if (field === 'external') {
      if (value !== null && typeof value !== 'boolean') fail({ reason: 'invalid', detail: '"external" must be true or false.' });
      if (value === false && base[field] === false) continue; // a stored `false` is not rewritten
    }
    // An absent boolean is `false` and an absent list is empty: neither is stored (RM-03 § 4.1).
    const list = reference?.many !== undefined || field === 'bands' || field === 'poolLinks' || field === 'dataFields';
    const empty = field === 'head' || field === 'key' || field === 'external' ? value === false : list && Array.isArray(value) && value.length === 0;
    // A list is copied, and so is each band: the caller's objects never become the document's.
    const copy = (entry: unknown): unknown => (typeof entry === 'object' && entry !== null ? { ...entry } : entry);
    set(field, empty ? null : Array.isArray(value) ? (value as unknown[]).map(copy) : value);
  }
  // First: it refuses what nests too deeply for `listWriteProblem` to compare.
  writeEntries(base, out);
  const listProblem = listWriteProblem(base, out as CatalogObject);
  if (listProblem !== null) fail(listProblem);
  writePoolLinks(base, out);
  writeBands(base, out);
  const object = canonicalCatalogObject(out as CatalogObject);
  const problem = catalogObjectProblem(object) ?? catalogFieldProblems(object)[0] ?? null;
  if (problem !== null) fail({ reason: 'invalid', detail: problem });
  return object;
}

/**
 * Checks a `poolLinks` value being written (RM-03 § 7) and leaves it in `out` as `{ process, pool }`
 * pairs, a stored pair keeping the members this build does not know (§ 4.1): `invalid` for anything but a list of them, `duplicate-reference` for a repeated pair. A
 * value left as `base` stores it is not looked at, however it is (§ 2.6).
 */
function writePoolLinks(base: CatalogObject, out: Record<string, unknown>): void {
  const value = out['poolLinks'];
  if (base.type !== 'role' || value === undefined || JSON.stringify(value) === JSON.stringify(base.poolLinks)) return;
  if (!Array.isArray(value) || !value.every(isPoolLink)) {
    fail({ reason: 'invalid', detail: '"poolLinks" must be a list of { "process", "pool" } pairs, both text and "pool" not empty.' });
  }
  const seen = new Set<string>();
  for (const link of value) {
    if (seen.has(poolLinkKey(link))) fail({ reason: 'duplicate-reference', field: 'poolLinks', id: link.pool });
    seen.add(poolLinkKey(link));
  }
  const stored = new Map((Array.isArray(base.poolLinks) ? base.poolLinks.filter(isPoolLink) : []).map((l) => [poolLinkKey(l), l]));
  out['poolLinks'] = value.map((link) => stored.get(poolLinkKey(link)) ?? { process: link.process, pool: link.pool });
}

/**
 * Leaves the bands being written as `{ name, from }`, a stored band keeping the members this build
 * does not know (RM-03 § 2.5), as `writePoolLinks` does for its pairs. Each written band is at most
 * one stored band and no stored band is two: first the one with its `name` and `from`; then, among
 * those left, the one with its `name` when that name is on one band of each side; then the one with
 * its `from`, which is distinct in any stored list that can be edited (`areBands`: strictly
 * ascending, else the scale is read-only). A band that matches none is new. A value that is not a
 * list of objects is left for the field rules.
 */
function writeBands(base: CatalogObject, out: Record<string, unknown>): void {
  type Band = Record<string, unknown>;
  const isBand = (band: unknown): band is Band => typeof band === 'object' && band !== null && !Array.isArray(band);
  const value = out['bands'];
  if (base.type !== 'risk-scale' || !Array.isArray(value) || !value.every(isBand)) return;
  const before: unknown[] = Array.isArray(base.bands) ? base.bands : [];
  const free = new Set<Band>(before.filter(isBand));
  const matched = new Map<Band, Band>();
  /** Pairs the unmatched bands whose `key` is on exactly one of them on each side. */
  const match = (key: (band: Band) => unknown): void => {
    const only = (bands: Iterable<Band>): Map<unknown, Band | null> => {
      const found = new Map<unknown, Band | null>();
      for (const band of bands) found.set(key(band), found.has(key(band)) ? null : band);
      return found;
    };
    const stored = only(free);
    for (const [at, band] of only(value.filter((written) => !matched.has(written)))) {
      const old = stored.get(at);
      if (band === null || !old) continue;
      matched.set(band, old);
      free.delete(old);
    }
  };
  match((band) => JSON.stringify([band['name'], band['from']]));
  match((band) => band['name']);
  match((band) => band['from']);
  if (value.length === before.length) {
    value.forEach((band, at) => {
      const old = before[at];
      // A band with nothing to keep stays as the writer sends it, key order included.
      if (!matched.has(band) && isBand(old) && free.has(old) && Object.keys(old).some((member) => member !== 'name' && member !== 'from')) matched.set(band, old);
    });
  }
  out['bands'] = value.map((band) => {
    const stored = matched.get(band);
    if (stored) return { ...stored, name: band['name'], from: band['from'] };
    return Object.fromEntries(Object.entries(band).filter(([member]) => member === 'name' || member === 'from'));
  });
}

/** Leaves the data fields and the relations being written as RM-08 § 3.4 says. */
function writeEntries(base: CatalogObject, out: Record<string, unknown>): void {
  if (base.type === 'data-entity') for (const [field, [head, rest]] of Object.entries(ENTRY_KEYS)) writeEntryList(base, out, field, head, rest);
}

/**
 * One list of entries: an entry with only the known members `head` and `rest` is
 * written as the stored one with the same two, its other members included, each
 * stored entry answering for one; any other is written as given, the known members first. A value
 * that is not a list of objects is left for the field rules.
 */
function writeEntryList(base: CatalogObject, out: Record<string, unknown>, field: string, head: string, rest: string): void {
  type Entry = Record<string, unknown>;
  const isEntry = (entry: unknown): entry is Entry => typeof entry === 'object' && entry !== null && !Array.isArray(entry);
  const value = out[field];
  // A longer list is refused by the field rules: no work over it first.
  if (!Array.isArray(value) || value.length > 100 || !value.every(isEntry)) return;
  const before: unknown[] = Array.isArray(base[field]) ? base[field] : [];
  const ordered = (entry: Entry): Entry =>
    Object.fromEntries([
      ...[head, rest].flatMap((member) => (entry[member] === undefined ? [] : [[member, entry[member]] as const])),
      ...Object.entries(entry).filter(([member]) => member !== head && member !== rest),
    ]);
  const written = value.map(ordered);
  // Other members can come from an MCP call, which has no depth check of its own, and writing recurses over them.
  const refuse = (): never => fail({ reason: 'invalid', detail: `"${field}" is nested too deeply.` });
  let texts: string[];
  try {
    texts = written.map((entry) => JSON.stringify(entry));
  } catch {
    return refuse();
  }
  // As stored: nothing to check or to match.
  if (JSON.stringify(value) === JSON.stringify(base[field])) return;
  // Within the list, as the JSON of a sheet cell has it: what is written here must import back.
  if (texts.some((text) => tooDeep(`[${text}]`))) refuse();
  const stored = before.filter(isEntry);
  const free = new Set(stored);
  const queues = (key: (entry: Entry) => string): Map<string, Entry[]> => {
    const found = new Map<string, Entry[]>();
    for (const entry of stored) {
      const list = found.get(key(entry));
      if (list === undefined) found.set(key(entry), [entry]);
      else list.push(entry);
    }
    // Reversed, so that `pop` takes them in their order.
    for (const list of found.values()) list.reverse();
    return found;
  };
  const known = (entry: Entry): string => JSON.stringify([entry[head], entry[rest]]);
  const own = (entry: Entry): boolean => Object.keys(entry).some((member) => member !== head && member !== rest);
  // An entry given with members of its own that is one stored entry answers for it first.
  const whole = queues((entry) => JSON.stringify(ordered(entry)));
  written.forEach((entry, at) => {
    const same = own(entry) ? whole.get(texts[at]!)?.pop() : undefined;
    if (same !== undefined) free.delete(same);
  });
  const matching = queues(known);
  out[field] = written.map((entry) => {
    if (own(entry)) return entry;
    const list = matching.get(known(entry));
    let old = list?.pop();
    while (old !== undefined && !free.has(old)) old = list!.pop();
    if (old === undefined) return entry;
    free.delete(old);
    return old;
  });
}

/**
 * Refuses a pair `after` adds to `poolLinks` whose process is not in `document` (RM-03 § 8.2,
 * `no-reference`). The pool itself is not looked for: scenarios are edited separately.
 * @internal shared by create, update and `applyCatalogBatch`.
 */
export function assertPoolLinkProcesses(document: ProjectDocument, after: CatalogObject, before?: CatalogObject): void {
  const links = after.type === 'role' ? after.poolLinks : undefined;
  if (!Array.isArray(links) || links === before?.poolLinks) return;
  const old = before?.poolLinks;
  const stored = new Set(Array.isArray(old) ? old.filter(isPoolLink).map(poolLinkKey) : []);
  const processes = new Set(processesOf(document).map((p) => p.id));
  for (const link of links) {
    if (!isPoolLink(link) || stored.has(poolLinkKey(link)) || processes.has(link.process)) continue;
    fail({ reason: 'no-reference', field: 'poolLinks', type: 'process', id: link.process });
  }
}

/** `listWriteProblem` for the list of entries `value`, `old` as stored. */
function entriesWriteProblem(after: CatalogObject, field: string, value: unknown, old: unknown): CatalogProblem | null {
  // The rules of the field first: they bound the list, and what does not hold is `invalid` before it is a repeat.
  const detail = catalogFieldProblems(after).find((problem) => problem.startsWith(`"${field}" `));
  if (detail !== undefined) return { reason: 'invalid', detail };
  if (JSON.stringify(value) === JSON.stringify(old)) return null;
  const stored = new Set<unknown>(Array.isArray(old) ? old.map(refOfEntry) : []);
  const entries = value as readonly { readonly ref: string }[];
  if (!entries.every(({ ref }) => isCatalogId(ref) || stored.has(ref))) {
    return { reason: 'invalid', detail: `"${field}" must hold in "ref" the id of an object (^[a-z0-9][a-z0-9-]{0,63}$).` };
  }
  const seen = new Set<string | null>();
  for (const entry of entries) {
    const key = entryKey(entry);
    if (seen.has(key)) return { reason: 'duplicate-reference', field, id: entry.ref };
    seen.add(key);
  }
  return null;
}

/**
 * Why a list reference field cannot be written as `after` has it (RM-03 § 4.1, § 8.2): a repeated id
 * (`duplicate-reference`), an entry that is not text or an added one outside the id grammar (`invalid`),
 * or a system that adds itself to `dependsOnRefs` (`self-reference`, RM-07 § 5). `null` when it can,
 * and for a list left as `before` stores it: stored ids are never re-checked. In a list of entries
 * (RM-08 § 3.3) the id is the `ref` of each, and what may not repeat is the `ref` with its `label`.
 * @internal exported for its test.
 */
export function listWriteProblem(before: CatalogObject, after: CatalogObject, table: ReferenceTable = REFERENCE_FIELDS): CatalogProblem | null {
  if (!Object.hasOwn(table, after.type)) return null;
  for (const [field, { many }] of Object.entries(table[after.type]!)) {
    const value = Object.hasOwn(after, field) ? after[field] : undefined;
    const old = Object.hasOwn(before, field) ? before[field] : undefined;
    if (many === undefined || value === undefined) continue;
    if (many === 'entries') {
      const problem = entriesWriteProblem(after, field, value, old);
      if (problem !== null) return problem;
      continue;
    }
    if (JSON.stringify(value) === JSON.stringify(old)) continue;
    const stored = new Set<unknown>(Array.isArray(old) ? old : []);
    if (!Array.isArray(value) || !value.every((id) => isCatalogId(id) || (typeof id === 'string' && stored.has(id)))) {
      return { reason: 'invalid', detail: `"${field}" must be a list of object ids (^[a-z0-9][a-z0-9-]{0,63}$).` };
    }
    const seen = new Set<string>();
    for (const id of value as string[]) {
      if (seen.has(id)) return { reason: 'duplicate-reference', field, id };
      seen.add(id);
    }
    if (field === 'dependsOnRefs' && seen.has(after.id) && !stored.has(after.id)) return { reason: 'self-reference', id: after.id };
  }
  return null;
}

/**
 * The references `after` holds and `before` (absent for a new object) does not hold in that field:
 * what a checked write must resolve (RM-03 § 8.2).
 * @internal shared by create, update and `applyCatalogBatch`.
 */
export function addedReferences(
  after: CatalogObject,
  before?: CatalogObject,
  table: ReferenceTable = REFERENCE_FIELDS,
): { field: string; type: string; id: string }[] {
  const stored = new Set((before === undefined ? [] : referencesOf(before, table)).map((r) => `${r.field}\n${r.id}`));
  return referencesOf(after, table).filter((r) => !stored.has(`${r.field}\n${r.id}`));
}

/** Refuses `after` when a reference it adds resolves to nothing in `catalog`, the catalog as the operation leaves it. */
function assertReferences(catalog: readonly CatalogObject[], after: CatalogObject, before?: CatalogObject): void {
  const added = addedReferences(after, before);
  if (added.length === 0) return;
  const keys = new Set(catalog.map(catalogKey));
  const missing = added.find((r) => !keys.has(catalogKey(r)));
  if (missing !== undefined) fail(referenceProblem(catalog, missing.type, missing.field, missing.id)!);
}

/**
 * Why the reference `id` in `field` cannot be added (RM-03 § 8.2, reason `no-reference`): no object
 * of `type` (the type the field expects) has that id in `catalog`; `found` names another type that
 * does. `null` when it resolves. Shared by create, update (#780) and the batch of #822.
 */
export function referenceProblem(catalog: readonly CatalogObject[], type: string, field: string, id: string): CatalogProblem | null {
  if (catalog.some((o) => o.type === type && o.id === id)) return null;
  const found = catalog.find((o) => o.id === id)?.type;
  return { reason: 'no-reference', field, type, id, ...(found === undefined ? {} : { found }) };
}

/**
 * Why `parentRef` cannot become the parent of the unit `id` in `catalog`: it is that unit or one
 * under it (#746). `null` when it can. The check of `updateCatalogObject`, shared with the batch.
 * @internal
 */
export function parentCycleProblem(catalog: readonly CatalogObject[], id: string, parentRef: string): CatalogProblem | null {
  // Walks up from `parentRef`: it is `id` or under it exactly when `id` is met on the way. One pass
  // over the catalog per call, where listing everything under `id` was quadratic on a deep chain (#822).
  const parents = new Map<string, string | undefined>();
  for (const o of catalog) if (o.type === 'unit' && !parents.has(o.id)) parents.set(o.id, typeof o.parentRef === 'string' ? o.parentRef : undefined);
  const seen = new Set<string>();
  for (let at: string | undefined = parentRef; at !== undefined && !seen.has(at); at = parents.get(at)) {
    if (at === id) return { reason: 'parent-cycle', id, parentRef };
    seen.add(at);
  }
  return null;
}

/** The ids `object` lists as its components, as stored: none for a value that is not a list. @internal */
export function componentsOf(object: CatalogObject): string[] {
  const list = Object.hasOwn(object, 'componentRefs') ? object['componentRefs'] : undefined;
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
}

/** By product id, the ids it lists as components. @internal */
export function componentGraph(catalog: Iterable<CatalogObject>): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const o of catalog) if (o.type === 'product') graph.set(o.id, componentsOf(o));
  return graph;
}

/** The ids of the products of `catalog` that contain themselves, directly or through others (RM-08 § 2). Each is visited once, without recursion. */
export function componentCycles(catalog: readonly CatalogObject[]): ReadonlySet<string> {
  const graph = componentGraph(catalog);
  const loop = components([...graph.keys()], graph);
  const size = new Map<number, number>();
  for (const at of loop.values()) size.set(at, (size.get(at) ?? 0) + 1);
  return new Set([...graph].flatMap(([id, list]) => (size.get(loop.get(id)!)! > 1 || list.includes(id) ? [id] : [])));
}

/** `seen` with the product `id` and all it contains added to it. */
function addContents(graph: ReadonlyMap<string, readonly string[]>, id: string, seen: Set<string>): Set<string> {
  const pending = [id];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    for (const next of graph.get(at) ?? []) pending.push(next);
  }
  return seen;
}

/**
 * Why the product `after` cannot be written (RM-08 § 2, `component-cycle`): one of the components it
 * **adds** is that product or contains it in `catalog`, the catalog as the operation leaves it.
 * `null` when it can, and for any other type; a loop already in the file stops nothing.
 */
function componentCycleProblem(catalog: readonly CatalogObject[], after: CatalogObject, before?: CatalogObject): CatalogProblem | null {
  if (after.type !== 'product') return null;
  const added = addedReferences(after, before).filter((r) => r.field === 'componentRefs');
  if (added.length === 0) return null;
  const graph = componentGraph(catalog);
  const seen = new Set<string>();
  // `seen` is shared, so all the added ids cost one pass: the first that brings the product in is the one.
  const closing = added.find(({ id }) => addContents(graph, id, seen).has(after.id));
  return closing === undefined ? null : { reason: 'component-cycle', id: after.id, component: closing.id };
}

const levelCount = (scale: CatalogObject, field: 'likelihoodLevels' | 'impactLevels'): number | undefined => {
  const value = scale[field];
  return Array.isArray(value) ? value.length : undefined;
};

/**
 * Why the scale `before` cannot become `after` in `catalog` (RM-03 § 6.2): a number of levels that
 * changes while a risk on the scale holds a higher value. `null` when it can, and for any other type.
 * @internal shared by `updateCatalogObject` and `applyCatalogBatch`.
 */
export function scaleInUseProblem(catalog: readonly CatalogObject[], before: CatalogObject, after: CatalogObject): CatalogProblem | null {
  if (after.type !== 'risk-scale') return null;
  const limits = (['likelihood', 'impact'] as const).flatMap((axis) => {
    const count = levelCount(after, `${axis}Levels`);
    if (count === undefined || count === levelCount(before, `${axis}Levels`)) return [];
    return [[[`inherent${axis === 'impact' ? 'Impact' : 'Likelihood'}`, `residual${axis === 'impact' ? 'Impact' : 'Likelihood'}`], count] as const];
  });
  if (limits.length === 0) return null;
  const risks = catalog
    .filter(
      (o) =>
        o.type === 'risk' &&
        o.scaleRef === after.id &&
        limits.some(([fields, count]) => fields.some((field) => typeof o[field] === 'number' && (o[field] as number) > count)),
    )
    .map(catalogKey);
  return risks.length === 0 ? null : { reason: 'scale-in-use', id: after.id, risks };
}

/** What a risk holds on its scale (RM-03 § 6.1): removed with `scaleRef`, never on its own (§ 8.4). */
const ASSESSMENT_FIELDS = ['inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn'] as const;

/** `scaleRef` and what a risk holds on that scale: a write that changes one of these is checked whole. */
const SCALE_FIELDS = ['scaleRef', ...ASSESSMENT_FIELDS] as const;
const PAIRS = ['inherent', 'residual'] as const;

/**
 * Why the risk `after` cannot be written (RM-03 § 4.1, § 6.3), `before` being absent for a new one:
 * half a pair or values without `scaleRef` (`invalid`), or a level above those of its scale in
 * `catalog`, the catalog as the operation leaves it (`scale-range`). `null` when it can, and for a
 * write that changes no assessment field. A stored `scaleRef` that matches no scale, and a scale
 * without a grid, give no range to check; an added `scaleRef` is checked with the other references.
 * `grids` keeps the level counts of the scales across calls (`gridOf`).
 * @internal shared by create, update, `assessRisk` and `applyCatalogBatch`.
 */
export function assessmentProblem(
  catalog: readonly CatalogObject[],
  before: CatalogObject | undefined,
  after: CatalogObject,
  grids: Map<CatalogObject, readonly [number, number] | null> = new Map(),
): CatalogProblem | null {
  if (after.type !== 'risk' || SCALE_FIELDS.every((field) => after[field] === before?.[field])) return null;
  for (const pair of PAIRS) {
    const [likelihood, impact] = [`${pair}Likelihood`, `${pair}Impact`];
    if ((after[likelihood] === undefined) !== (after[impact] === undefined)) {
      const [field, partner] = after[likelihood] === undefined ? [likelihood, impact] : [impact, likelihood];
      return { reason: 'invalid', detail: `"${field}" is missing: a ${pair} assessment has both it and "${partner}", or neither.` };
    }
  }
  if (after.scaleRef === undefined) {
    const valued = ASSESSMENT_FIELDS.some((field) => field !== 'assessedOn' && after[field] !== undefined);
    return valued ? { reason: 'invalid', detail: '"scaleRef" is required: an assessment is on a scale.' } : null;
  }
  const scale = catalog.find((o) => o.type === 'risk-scale' && o.id === after.scaleRef);
  if (scale === undefined) return null;
  let grid = grids.get(scale);
  if (grid === undefined) grids.set(scale, (grid = gridOf(scale)));
  if (grid === null) return null;
  for (const pair of PAIRS) {
    for (const [axis, levels] of [['Likelihood', grid[0]], ['Impact', grid[1]]] as const) {
      const field = `${pair}${axis}`;
      const level = after[field];
      if (typeof level === 'number' && level > levels) return { reason: 'scale-range', field, id: scale.id, level, levels };
    }
  }
  return null;
}

/**
 * A new object of `type` with the id `id` and revision 1, `fields` applied and checked; throws
 * `CatalogError` as `createCatalogObject` does. The id is the caller's to choose and check.
 * @internal shared by `createCatalogObject` and `applyCatalogBatch` (#822).
 */
export function newCatalogObject(type: string, id: string, fields: CatalogFields): CatalogObject {
  if (!isKnownCatalogType(type)) fail({ reason: 'unknown-type', type });
  if (fields.name === undefined) fail({ reason: 'invalid', detail: '"name" must be text that is not empty.' });
  return applyFields({ type, id, name: '', revision: 1 }, fields);
}

/**
 * `current` with `fields` applied and checked at revision + 1, or `null` when that leaves it as it
 * was; throws `CatalogError` for a read-only object (`read-only`), a stale `baseRevision`
 * (`revision`) or an invalid field. Cycles and references are the caller's to check.
 * @internal shared by `updateCatalogObject` and `applyCatalogBatch` (#822).
 */
export function editedCatalogObject(current: CatalogObject, baseRevision: number, fields: CatalogFields): CatalogObject | null {
  assertEditable(current);
  if (current.revision !== baseRevision) fail({ reason: 'revision', id: current.id, expected: baseRevision, actual: current.revision });
  const edited = applyFields(current, fields);
  if (sameContent(edited, current)) return null;
  return canonicalCatalogObject({ ...edited, revision: current.revision + 1 });
}

function sameContent(a: CatalogObject, b: CatalogObject): boolean {
  return JSON.stringify(canonicalCatalogObject(a)) === JSON.stringify(canonicalCatalogObject(b));
}

/** The summary of an operation from `before` to `after`. @internal */
export function changeOf(
  before: ProjectDocument,
  after: ProjectDocument,
  parts: { created?: string[]; updated?: string[]; deleted?: string[]; processes?: ReadonlyMap<string, number>; maps?: readonly string[] },
): CatalogChange {
  const ids = new Map(processesOf(after).map((p) => [p.slug, p.id]));
  return {
    created: parts.created ?? [],
    updated: parts.updated ?? [],
    deleted: parts.deleted ?? [],
    processes: [...(parts.processes ?? new Map<string, number>())].map(([slug, references]) => {
      const process = ids.get(slug);
      return { slug, ...(process === undefined ? {} : { process }), references };
    }),
    ...(parts.maps !== undefined && parts.maps.length > 0 ? { maps: parts.maps } : {}),
    wouldUpgrade: upgradesToVersion3(before, after),
  };
}

/**
 * Rewrites the BPMN references of every process through `rewrite` (`rewriteCatalogReferences`).
 * A model with a change gets its revision one up, as the app's save does, so its runs become
 * stale; the others are untouched. Returns the document and the references changed per slug.
 */
async function rewriteProcesses(
  document: ProjectDocument,
  rewrite: (reference: CatalogReference) => string | null | undefined,
): Promise<{ document: ProjectDocument; touched: Map<string, number> }> {
  const touched = new Map<string, number>();
  const processes: ProcessDocument[] = [];
  for (const process of processesOf(document)) {
    const { xml, changed } = await rewriteCatalogReferences(process.model.xml, rewrite).catch((error: unknown) => {
      throw ofProcess(error, process.slug);
    });
    if (changed === 0) {
      processes.push(process);
      continue;
    }
    touched.set(process.slug, changed);
    processes.push({ ...process, model: { ...process.model, xml, revision: process.model.revision + 1 } });
  }
  if (touched.size === 0) return { document, touched };
  return { document: withProcesses(document, processes, { repository: document.process !== undefined }), touched };
}

/**
 * A list of entries with `id` replaced by `target` in place, the label and the other members kept, or
 * its entries dropped when `target` is `null`; one that would repeat the `ref` and `label` of another
 * is dropped too (RM-08 § 6). `null` when none is left.
 */
function rewriteEntries(list: readonly unknown[], id: string, target: string | null): unknown[] | null {
  const seen = new Set(list.flatMap((entry) => (refOfEntry(entry) === id ? [] : [entryKey(entry)])));
  const rewritten = list.flatMap((entry) => {
    if (refOfEntry(entry) !== id) return [entry];
    if (target === null) return [];
    const moved = { ...(entry as object), ref: target };
    const key = entryKey(moved);
    if (seen.has(key)) return [];
    seen.add(key);
    return [moved];
  });
  return rewritten.length === 0 ? null : rewritten;
}

/**
 * The catalog with the reference fields of other objects that point at `type`/`id` rewritten to
 * `to`, each such object one revision up, and the keys it changed (RM-03 § 8.4). A scalar takes `to`,
 * or is removed when `to` is `null`. A list replaces `id` in place (or drops it when `to` is `null`
 * or already listed) and is written without repeats; a list left empty is removed.
 * A list of entries is `rewriteEntries`. The object `to`
 * itself loses the reference instead: pointing it at itself (a unit its own parent) would make a cycle.
 * A risk that loses its `scaleRef` loses its assessment with it: numbers without a scale mean nothing.
 */
export function rewriteObjectFields(
  catalog: readonly CatalogObject[],
  type: string,
  id: string,
  to: string | null,
  table: ReferenceTable = REFERENCE_FIELDS,
): { catalog: CatalogObject[]; updated: string[] } {
  const updated: string[] = [];
  const out = catalog.map((object) => {
    const fields = referencesOf(object, table).filter((r) => r.type === type && r.id === id);
    if (fields.length === 0) return object;
    const next: Record<string, unknown> = { ...object, revision: object.revision + 1 };
    const target = object.type === type && object.id === to ? null : to;
    for (const { field } of fields) {
      let value: unknown = target;
      const { many } = table[object.type]![field]!;
      if (many === 'entries') value = rewriteEntries(object[field] as readonly unknown[], id, target);
      if (many === true) {
        const list = object[field] as readonly unknown[];
        const drop = target === null || list.includes(target);
        const rewritten = [...new Set(list.flatMap((entry) => (entry !== id ? [entry] : drop ? [] : [target])))];
        value = rewritten.length === 0 ? null : rewritten;
      }
      if (value === null) delete next[field];
      else next[field] = value;
      if (value === null && field === 'scaleRef') for (const assessed of ASSESSMENT_FIELDS) delete next[assessed];
    }
    updated.push(catalogKey(object));
    return canonicalCatalogObject(next as CatalogObject);
  });
  return { catalog: out, updated };
}

function freshId(document: ProjectDocument, type: string): string {
  return freshIdAmong(new Set((document.catalog ?? []).map((o) => o.id)), type);
}

/** A generated id of `type` that is not in `taken`. @internal */
export function freshIdAmong(taken: ReadonlySet<string>, type: string): string {
  for (;;) {
    const id = newCatalogId(type);
    if (!taken.has(id)) return id;
  }
}

/**
 * Creates an object of `type` (one of `CATALOG_TYPES`) with a generated id (RM-01 § 2.3) and
 * revision 1. The first object of a version 1 or 2 document makes it version 3 (`wouldUpgrade`).
 */
export function createCatalogObject(
  document: ProjectDocument,
  request: CatalogFields & { readonly type: string },
): CatalogOperationResult {
  const { type, ...fields } = request;
  if (!isKnownCatalogType(type)) fail({ reason: 'unknown-type', type });
  const object = newCatalogObject(type, freshId(document, type), fields);
  const catalog = [...(document.catalog ?? []), object];
  assertReferences(catalog, object);
  assertPoolLinkProcesses(document, object);
  const refused = componentCycleProblem(catalog, object) ?? assessmentProblem(catalog, undefined, object);
  if (refused !== null) fail(refused);
  const after = withCatalog(document, catalog);
  return { document: after, object, changed: true, change: changeOf(document, after, { created: [catalogKey(object)] }) };
}

/**
 * Updates the object `id`: `fields` as in `CatalogFields`. `baseRevision` must be the revision the
 * caller read (RM-01 § 5.4), or the update is refused (`LILA-REVISION`). An update that leaves the
 * object as it was changes nothing and keeps the revision; any other one adds one to it.
 * Objects of types this build does not know, or with a field it cannot read, are read-only.
 */
export function updateCatalogObject(
  document: ProjectDocument,
  request: CatalogFields & { readonly id: string; readonly type?: string | undefined; readonly baseRevision: number },
): CatalogOperationResult {
  const { id, type, baseRevision, ...fields } = request;
  const current = getCatalogObject(document, { id, type });
  const object = editedCatalogObject(current, baseRevision, fields);
  if (object === null) {
    return { document, object: current, changed: false, change: changeOf(document, document, {}) };
  }
  const catalog = (document.catalog ?? []).map((o) => (o === current ? object : o));
  assertReferences(catalog, object, current);
  assertPoolLinkProcesses(document, object, current);
  const refused = componentCycleProblem(catalog, object, current) ?? assessmentProblem(catalog, current, object);
  if (refused !== null) fail(refused);
  // A new parent may not be the unit itself or one under it (#746); a cycle already in the file stays editable.
  if (current.type === 'unit' && typeof object.parentRef === 'string' && object.parentRef !== current.parentRef) {
    const cycle = parentCycleProblem(document.catalog ?? [], current.id, object.parentRef);
    if (cycle !== null) fail(cycle);
  }
  const shrunk = scaleInUseProblem(document.catalog ?? [], current, object);
  if (shrunk !== null) fail(shrunk);
  const after = withCatalog(document, catalog);
  return { document: after, object, changed: true, change: changeOf(document, after, { updated: [catalogKey(object)] }) };
}

/** The labels of a new default scale, lowest first; `bands` are the names of its four bands. */
export interface DefaultScaleLabels {
  readonly likelihoodLevels: readonly string[];
  readonly impactLevels: readonly string[];
  readonly bands: readonly string[];
}

/** The default 5 × 5 of RM-03 § 4.4 in the two UI languages: what the app and the CLI create it with. */
export const DEFAULT_SCALE_LABELS: Readonly<Record<'en' | 'es', DefaultScaleLabels>> = {
  en: {
    likelihoodLevels: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
    impactLevels: ['Insignificant', 'Minor', 'Moderate', 'Major', 'Severe'],
    bands: ['Low', 'Medium', 'High', 'Critical'],
  },
  es: {
    likelihoodLevels: ['Rara', 'Improbable', 'Posible', 'Probable', 'Casi segura'],
    impactLevels: ['Insignificante', 'Menor', 'Moderado', 'Mayor', 'Grave'],
    bands: ['Bajo', 'Medio', 'Alto', 'Crítico'],
  },
};
/** The lowest score of each band of the default scale. */
const DEFAULT_BAND_FROM = [1, 5, 12, 20];

export interface AssessRiskRequest {
  readonly id: string;
  readonly baseRevision: number;
  /** The scale the values are on; left out, the risk's own or the only one of the repository. */
  readonly scaleRef?: string | undefined;
  /** `null` clears the pair; left out, it stays as it is. The same for `residual`. */
  readonly inherent?: { readonly likelihood: number; readonly impact: number } | null | undefined;
  readonly residual?: { readonly likelihood: number; readonly impact: number } | null | undefined;
  readonly assessedOn?: string | null | undefined;
  /** The labels of the scale created when the repository has none; English when left out. */
  readonly defaultScaleLabels?: DefaultScaleLabels | undefined;
}

/**
 * Sets or clears the assessment of the risk `id` (RM-03 § 6, § 11), as one operation: when a pair is
 * given and the repository has no scale, the default 5 × 5 is created in the same result. Only what
 * the request gives is written: no value is derived from another, and `controlRefs` and the other
 * risks are never touched.
 */
export function assessRisk(document: ProjectDocument, request: AssessRiskRequest): CatalogOperationResult {
  const current = getCatalogObject(document, { id: request.id, type: 'risk' });
  assertEditable(current);
  if (current.revision !== request.baseRevision) fail({ reason: 'revision', id: current.id, expected: request.baseRevision, actual: current.revision });
  const catalog = document.catalog ?? [];
  const fields: Record<string, unknown> = { assessedOn: request.assessedOn };
  for (const pair of PAIRS) {
    const given = request[pair];
    if (given === undefined) continue;
    if (given !== null && (given.likelihood === undefined || given.impact === undefined)) {
      fail({ reason: 'invalid', detail: `"${pair}" needs both likelihood and impact.` });
    }
    fields[`${pair}Likelihood`] = given === null ? null : given.likelihood;
    fields[`${pair}Impact`] = given === null ? null : given.impact;
  }

  // The scale: the one asked for, else the risk's own, else (only for new values) the only one, else a new one.
  let created: CatalogObject | undefined;
  const named: unknown = request.scaleRef ?? current.scaleRef;
  if (named !== undefined) {
    const missing = referenceProblem(catalog, 'risk-scale', 'scaleRef', String(named));
    if (missing !== null) fail(missing);
    fields['scaleRef'] = request.scaleRef;
  } else if (request.inherent || request.residual) {
    const scales = catalog.filter((o) => o.type === 'risk-scale');
    if (scales.length > 1) fail({ reason: 'invalid', detail: '"scaleRef" is required: choose a scale, this repository has several.' });
    if (scales.length === 0) {
      const { likelihoodLevels, impactLevels, bands } = request.defaultScaleLabels ?? DEFAULT_SCALE_LABELS.en;
      created = newCatalogObject('risk-scale', freshId(document, 'risk-scale'), {
        name: '5 × 5',
        likelihoodLevels,
        impactLevels,
        bands: DEFAULT_BAND_FROM.map((from, at) => ({ name: bands[at], from })),
      });
    }
    fields['scaleRef'] = (scales[0] ?? created)!.id;
  }

  const object = editedCatalogObject(current, request.baseRevision, fields);
  if (object === null) return { document, object: current, changed: false, change: changeOf(document, document, {}) };
  const next = [...catalog.map((o) => (o === current ? object : o)), ...(created === undefined ? [] : [created])];
  const refused = assessmentProblem(next, current, object);
  if (refused !== null) fail(refused);
  const after = withCatalog(document, next);
  const change = changeOf(document, after, { created: created === undefined ? [] : [catalogKey(created)], updated: [catalogKey(object)] });
  return { document: after, object, changed: true, change };
}

/**
 * Refuses (`is-evidence`) what would lose evidence (RM-10 § 5.3), unless `dropEvidence`: called to
 * delete `current`, or to remove or replace its file, after every other check of the operation. Only
 * a document can be evidence; one without a file only when a loaded record names it.
 */
export function assertNotEvidence(document: ProjectDocument, current: CatalogObject, dropEvidence: boolean | undefined): void {
  if (current.type !== 'document' || dropEvidence === true) return;
  const records = (document.qualityRecords ?? []).filter((record) => record.evidenceRefs?.includes(current.id) === true).length;
  const files = excludedRecordFiles(document);
  const attachment = current['attachment'] !== undefined;
  if (records === 0 && !(attachment && files.length > 0)) return;
  fail({ reason: 'is-evidence', id: current.id, records, files, attachment, off: !qualityEnabled(document) });
}

/**
 * Deletes the object `id` (RM-01 § 3.4). An object in use is refused (`LILA-OBJECT-IN-USE`, with
 * its uses) unless the caller says what happens to the references: `replaceWith` another object of
 * the same type (every reference rewritten to it) or `removeReferences`. Rewritten models get their
 * revision one up; other objects whose reference fields change get theirs. `baseRevision`, when
 * given, is checked as on update.
 *
 * The map nodes that show the object keep it in use too (RM-07 § 10.3): in the same result,
 * `replaceWith` makes them show the other object and `removeReferences` turns them into
 * placeholders. A map that would pass a bound refuses the whole operation (`MapError`,
 * `LILA-MAP-INVALID`).
 *
 * A KPI that has measurements is refused too (`has-measurements`, RM-05 § 10.4) unless
 * `deleteMeasurements`, and then its file goes with it; one whose file was excluded (`document.problems`
 * names it) is always refused (`unreadable`), also when the document holds measurements of it, as a
 * recovery copy may (#1191). Neither `replaceWith` nor `removeReferences` moves them.
 *
 * A document that is evidence of a quality record is refused last (`assertNotEvidence`) unless
 * `dropEvidence`; no record changes, whatever the request says of the references.
 */
export async function deleteCatalogObject(
  document: ProjectDocument,
  request: {
    readonly id: string;
    readonly type?: string | undefined;
    readonly baseRevision?: number | undefined;
    readonly replaceWith?: string | undefined;
    readonly removeReferences?: boolean | undefined;
    readonly deleteMeasurements?: boolean | undefined;
    readonly dropEvidence?: boolean | undefined;
  },
): Promise<CatalogOperationResult> {
  const current = getCatalogObject(document, { id: request.id, type: request.type });
  assertEditable(current);
  if (request.baseRevision !== undefined && current.revision !== request.baseRevision) {
    fail({ reason: 'revision', id: current.id, expected: request.baseRevision, actual: current.revision });
  }
  const remove = request.removeReferences === true;
  if (request.replaceWith !== undefined && remove) fail({ reason: 'replace-and-remove' });
  let to: string | null = null;
  if (request.replaceWith !== undefined) {
    if (request.replaceWith === current.id) fail({ reason: 'replace-self', id: current.id });
    const candidates = (document.catalog ?? []).filter((o) => o.id === request.replaceWith);
    const replacement = candidates.find((o) => o.type === current.type);
    if (replacement === undefined) {
      if (candidates.length === 0) fail({ reason: 'no-object', id: request.replaceWith, type: current.type });
      fail({ reason: 'replace-type', id: current.id, type: current.type, replaceWith: request.replaceWith, replaceType: candidates[0]!.type });
    }
    to = replacement.id;
    if (current.type === 'risk-scale' && (['likelihoodLevels', 'impactLevels'] as const).some((f) => levelCount(current, f) !== levelCount(replacement, f))) {
      fail({ reason: 'replace-scale', id: current.id, replaceWith: replacement.id });
    }
    // The children of `current` get `to` as parent: refused when `to` is under one of them (#746).
    const units = (document.catalog ?? []).filter((o) => o.type === 'unit' && o !== current);
    const closing = current.type === 'unit' ? units.find((o) => o.parentRef === current.id && o.id !== replacement.id && unitsUnder(units, o.id).includes(replacement.id)) : undefined;
    if (closing !== undefined) fail({ reason: 'parent-cycle', id: closing.id, parentRef: to });
    // The products that hold `current` get `to` as a component: refused when `to` contains one of them (RM-08 § 6).
    if (current.type === 'product') {
      const products = (document.catalog ?? []).filter((o) => o.type === 'product' && o !== current);
      const contents = addContents(componentGraph(products), to, new Set());
      const holder = products.find((o) => {
        const list = componentsOf(o);
        return o.id !== to && list.includes(current.id) && !list.includes(replacement.id) && contents.has(o.id);
      });
      if (holder !== undefined) fail({ reason: 'component-cycle', id: holder.id, component: to });
    }
  }
  // A unit that is its own parent does not keep itself in use.
  const uses = ((await usageIndex(document)).uses[catalogKey(current)] ?? []).filter((use) => !('object' in use && use.object === catalogKey(current)));
  const shown = Object.hasOwn(MAP_OBJECT_TYPES, current.type) ? (mapIndex(document).objects.get(catalogKey(current)) ?? []) : [];
  if (uses.length + shown.length > 0 && request.replaceWith === undefined && !remove) {
    fail({ reason: 'in-use', type: current.type, id: current.id, uses: [...uses, ...shown] });
  }
  const file = measurementPath(current.id);
  if (current.type === 'kpi' && document.problems?.some((p) => p.file === file) === true) {
    fail({ reason: 'unreadable', id: current.id, file });
  }
  const measured = current.type === 'kpi' ? document.measurements?.find((file) => file.id === current.id) : undefined;
  if (measured !== undefined && measured.measurements.length > 0 && request.deleteMeasurements !== true) {
    fail({ reason: 'has-measurements', id: current.id, count: measured.measurements.length });
  }

  const { document: rewritten, touched } = await rewriteProcesses(document, (reference) =>
    expectedTypeOf(reference) === current.type && reference.ref === current.id ? to : undefined,
  );
  const { catalog, updated } = rewriteObjectFields(
    (document.catalog ?? []).filter((o) => o !== current),
    current.type,
    current.id,
    to,
  );
  assertRewritable(document.catalog ?? [], updated);
  const remaining = withCatalog(rewritten, catalog);
  let after = measured === undefined ? remaining : withMeasurements(remaining, (remaining.measurements ?? []).filter((f) => f !== measured));
  const mapNodes = new Map<string, number>();
  for (const use of shown) mapNodes.set(use.map, (mapNodes.get(use.map) ?? 0) + 1);
  if (shown.length > 0) after = withMaps(after, rewriteObjectNodes(after.maps ?? [], shown, to, current.name));
  assertNotEvidence(document, current, request.dropEvidence);
  return {
    document: after,
    object: current,
    changed: true,
    change: changeOf(document, after, { deleted: [catalogKey(current)], updated, processes: touched, maps: [...mapNodes.keys()] }),
    ...(shown.length > 0 ? { mapNodes } : {}),
  };
}

/**
 * Turns a reference typed before the catalog existed into an object of `type` (RM-01 § 2.3, § 3.4).
 * A value of the id grammar that is not a reserved Windows name, and no object's id yet, becomes
 * the object's id, and no BPMN is rewritten. Any other value gets a generated id, and every
 * reference of that type with that value — in every process and in other objects' reference
 * fields — is rewritten to it. `name` defaults to the reference itself.
 */
export async function adoptReference(
  document: ProjectDocument,
  request: { readonly type: string; readonly ref: string; readonly name?: string | undefined },
): Promise<CatalogOperationResult> {
  const { type, ref } = request;
  if (!isKnownCatalogType(type)) fail({ reason: 'unknown-type', type });
  if (ref.trim() === '') fail({ reason: 'empty-ref' });
  const catalog = document.catalog ?? [];
  if (catalog.some((o) => o.type === type && o.id === ref)) fail({ reason: 'already-resolved', type, id: ref });
  const adopted = isAdoptableId(ref) && !catalog.some((o) => o.id === ref);
  const id = adopted ? ref : freshId(document, type);
  const object = applyFields({ type, id, name: '', revision: 1 }, { name: request.name ?? ref });

  let rewritten = document;
  let touched = new Map<string, number>();
  let fields: { catalog: CatalogObject[]; updated: string[] } = { catalog: [...catalog], updated: [] };
  if (!adopted) {
    ({ document: rewritten, touched } = await rewriteProcesses(document, (reference) =>
      // A BPMN reference is read without the white space around it (#1426): so is the one asked for.
      expectedTypeOf(reference) === type && reference.ref === trimSpace(ref) ? id : undefined,
    ));
    fields = rewriteObjectFields(catalog, type, ref, id);
    assertRewritable(catalog, fields.updated);
  }
  const after = withCatalog(rewritten, [...fields.catalog, object]);
  return {
    document: after,
    object,
    changed: true,
    change: changeOf(document, after, { created: [catalogKey(object)], updated: fields.updated, processes: touched }),
  };
}
