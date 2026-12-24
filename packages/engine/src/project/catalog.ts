/**
 * Catalog objects of a repository (RM-01 § 2, ADR-032): roles, units, systems and documents, one
 * JSON file each at `catalog/<type>/<id>.json` of a version 3 repository. This module is the
 * object half — the envelope, the type fields, the ids and their grammar — and stays free of any
 * container: `lila.ts` reads and writes the files, `repository.ts` folds processes.
 *
 * Objects of a type this build does not know (RM-01 § 2.4) are loaded with the envelope
 * checked and every field kept, and are read-only; so is an object of an RM-03 type (position,
 * person, risk scale, risk, control, KPI) or of RM-08 (product, data entity) with a type field it cannot read (§ 2.6, `catalogFieldProblems`). When the bytes they were read
 * with travel too (`LilaPreserved.objects`), an unchanged object is written back with them;
 * otherwise (a browser reload) it is written canonically, with the same fields.
 */
import { CONTROL_TOKENS, isDate, KPI_METRICS, KPI_TOKENS } from './catalog-values.js';
import { parseProjectEntry, parseProjectJson } from './json-bounds.js';
import { RESERVED } from './repository.js';

export { CONTROL_TOKENS, isDate, KPI_METRICS, KPI_TOKENS };

/** The catalog types of lot A1 (owner, 2026-10-16), of RM-03 and of RM-08. Anything else is a type this build does not know. */
export const CATALOG_TYPES = ['role', 'unit', 'system', 'document', 'position', 'person', 'risk-scale', 'risk', 'control', 'kpi', 'product', 'data-entity'] as const;
export type KnownCatalogType = (typeof CATALOG_TYPES)[number];

/** A type token: the `<type>` folder of `catalog/<type>/<id>.json` (RM-01 § 2.4). */
const TYPE = /^[a-z][a-z0-9-]{0,31}$/;

/** The id grammar (RM-01 § 2.3): the process-slug grammar, so the id is a safe file name. */
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** One free extended attribute (RM-01 § 2.1). */
export interface CatalogAttribute {
  readonly name: string;
  readonly value: string;
}

/**
 * One catalog object (RM-01 § 2.1, § 5.2). The envelope fields are typed; the type fields of § 2.2
 * (`unitRef`, `parentRef`, `ownerRef`, `url`, `dependsOnRefs`, `attachment`, `roleRefs`, `head`, `positionRefs`) and any field this build does not know
 * live in the index signature and are kept, in their order, by every write.
 */
export interface CatalogObject {
  readonly type: string;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly revision: number;
  readonly attributes?: readonly CatalogAttribute[];
  readonly [field: string]: unknown;
}

/** The known fields of each type, in the order a writer puts them (RM-01 § 2.1, § 2.2). */
const ENVELOPE = ['type', 'id', 'name', 'description', 'revision', 'attributes'] as const;
export const TYPE_FIELDS: Readonly<Record<KnownCatalogType, readonly string[]>> = {
  role: ['unitRef', 'poolLinks'],
  unit: ['parentRef', 'external'],
  system: ['ownerRef', 'url', 'dependsOnRefs'],
  document: ['ownerRef', 'url', 'attachment'],
  position: ['unitRef', 'roleRefs', 'head'],
  person: ['positionRefs'],
  'risk-scale': ['likelihoodLevels', 'impactLevels', 'bands'],
  risk: ['ownerRef', 'controlRefs', 'scaleRef', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn'],
  control: ['ownerRef', 'kind', 'method', 'frequency', 'key', 'evidenceRefs'],
  kpi: ['ownerRef', 'unit', 'target', 'tolerance', 'direction', 'frequency', 'source', 'metric', 'scenario'],
  product: ['ownerRef', 'componentRefs'],
  'data-entity': ['ownerRef', 'dataFields', 'relatesTo'],
};

/**
 * `true` for a type whose absence from a catalog says nothing about a BPMN reference to it (RM-03 § 9):
 * one this build does not know, and `risk`, `control` and `kpi`, whose ids were typed before they were known.
 * With no object of such a type, documents and tables read the id bare, never "not in catalog".
 */
export function isSilentWhenAbsent(type: string): boolean {
  return type === 'risk' || type === 'control' || type === 'kpi' || !isKnownCatalogType(type);
}

/** A rule of RM-03 § 4 on one stored value, and what to say when it does not hold. */
interface FieldRule {
  readonly holds: (value: unknown, object: CatalogObject) => boolean;
  readonly detail: string;
  /** `true` for a field whose absence is a problem too (RM-03 § 4.4). */
  readonly required?: true;
}

const isText = (value: unknown): boolean => typeof value === 'string';
const ID_LIST = { holds: (value: unknown): boolean => Array.isArray(value) && value.every(isText), detail: 'must be a list of object ids.' };

const ref: FieldRule = { holds: isText, detail: 'must be text: the id of an object.' };
const flag: FieldRule = { holds: (value) => typeof value === 'boolean', detail: 'must be true or false.' };
const oneOf = (...tokens: readonly string[]): FieldRule => ({
  holds: (value) => typeof value === 'string' && tokens.includes(value),
  detail: `must be one of ${tokens.join(', ')}.`,
});
const level: FieldRule = {
  holds: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  detail: 'must be an integer of at least 1.',
};
/** @internal a level list a grid can be built from (RM-03 § 4.4). */
export const isLevels = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length >= 2 && value.length <= 10 && value.every((label) => typeof label === 'string' && label.trim() !== '');
const finite: FieldRule = { holds: (value) => Number.isFinite(value), detail: 'must be a number.' };
const levels: FieldRule = { holds: isLevels, detail: 'must be a list of 2 to 10 labels, none empty.', required: true };

/**
 * The likelihood and impact level counts of a scale, `null` when it has no grid (RM-03 § 2.6). It
 * reads every label, and labels may be long: once per scale and call, never once per risk.
 * @internal
 */
export function gridOf(scale: CatalogObject): readonly [number, number] | null {
  const { likelihoodLevels: likelihood, impactLevels: impact } = scale;
  return isLevels(likelihood) && isLevels(impact) ? [likelihood.length, impact.length] : null;
}

/** RM-03 § 4.4: named bands, `from` strictly ascending from 1 up to the largest score of the two level lists. */
function areBands(value: unknown, scale: CatalogObject): boolean {
  if (!Array.isArray(value)) return false;
  const { likelihoodLevels: likelihood, impactLevels: impact } = scale;
  // With an unreadable level list there is no largest score; that list is the problem reported.
  const largest = isLevels(likelihood) && isLevels(impact) ? likelihood.length * impact.length : Number.POSITIVE_INFINITY;
  let last = 0;
  return value.every((band, at) => {
    if (!isPlainObject(band) || typeof band.name !== 'string' || band.name.trim() === '') return false;
    const from = band.from;
    if (typeof from !== 'number' || !Number.isSafeInteger(from) || (at === 0 ? from !== 1 : from <= last) || from > largest) return false;
    last = from;
    return true;
  });
}

/** Text of one line (RM-08 § 3.2: no control character but the tab), not empty, of at most `max` UTF-16 units. */
const isLine = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value !== '' && value.length <= max && !/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029]/.test(value);

const DATA_FIELDS: FieldRule = {
  holds: (value) =>
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every(
      (entry) =>
        isPlainObject(entry) && isLine(entry.name, 80) && entry.name.trim() !== '' && (entry.description === undefined || isLine(entry.description, 240)),
    ),
  detail: 'must be a list of 1 to 100 { "name", "description" } entries: one line of text each, at most 80 and 240 characters.',
};

/** `ref` may be any text when read, an id outside the grammar being unresolved (RM-08 § 7). */
const RELATIONS: FieldRule = {
  holds: (value) =>
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every((entry) => isPlainObject(entry) && isText(entry.ref) && (entry.label === undefined || isLine(entry.label, 80))),
  detail: 'must be a list of 1 to 100 { "ref", "label" } entries: an id, and one line of text of at most 80 characters.',
};

/**
 * The type-field rules of the types whose bad field makes an object read-only rather than excluded
 * (RM-03 § 2.6), by type and then field, in `TYPE_FIELDS` order. A later type adds its entry here.
 */
const FIELD_RULES: Readonly<Record<string, Readonly<Record<string, FieldRule>>>> = {
  position: {
    unitRef: { holds: isText, detail: 'must be text: the id of an object.' },
    roleRefs: ID_LIST,
    head: { holds: (value) => typeof value === 'boolean', detail: 'must be true or false.' },
  },
  person: { positionRefs: ID_LIST },
  'risk-scale': {
    likelihoodLevels: levels,
    impactLevels: levels,
    bands: { holds: areBands, detail: 'must be a list of { "name", "from" } with a name, "from" starting at 1, ascending and at most the largest score.' },
  },
  risk: {
    ownerRef: ref,
    controlRefs: ID_LIST,
    scaleRef: ref,
    inherentLikelihood: level,
    inherentImpact: level,
    residualLikelihood: level,
    residualImpact: level,
    assessedOn: { holds: isDate, detail: 'must be a date (YYYY-MM-DD).' },
  },
  control: {
    ownerRef: ref,
    kind: oneOf(...CONTROL_TOKENS.kind),
    method: oneOf(...CONTROL_TOKENS.method),
    frequency: oneOf(...CONTROL_TOKENS.frequency),
    key: flag,
    evidenceRefs: ID_LIST,
  },
  kpi: {
    ownerRef: ref,
    unit: {
      holds: (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 32,
      detail: 'must be text that is not empty, at most 32 characters.',
    },
    target: finite,
    tolerance: { holds: (value) => Number.isFinite(value) && (value as number) >= 0, detail: 'must be a number of 0 or more.' },
    direction: oneOf(...KPI_TOKENS.direction),
    frequency: oneOf(...KPI_TOKENS.frequency),
    source: oneOf(...KPI_TOKENS.source),
    metric: oneOf(...KPI_TOKENS.metric),
    scenario: {
      holds: (value) => typeof value === 'string' && value.endsWith('.scenario.json') && !value.includes('/'),
      detail: 'must be the file name of a scenario, ending in .scenario.json, without "/".',
    },
  },
  product: { ownerRef: ref, componentRefs: ID_LIST },
  'data-entity': { ownerRef: ref, dataFields: DATA_FIELDS, relatesTo: RELATIONS },
};

/**
 * #1005: a unit whose `external` holds something that is not a boolean (RM-06 § 3.1). It has no field
 * rule: the unit stays editable.
 * @internal
 */
export function hasMalformedExternal(object: CatalogObject): boolean {
  return object.type === 'unit' && Object.hasOwn(object, 'external') && typeof object['external'] !== 'boolean';
}

/**
 * A system whose `dependsOnRefs` is not a list of text (RM-07 § 5). Like `external`, it has no field
 * rule: the system stays editable.
 * @internal
 */
export function hasMalformedDependsOn(object: CatalogObject): boolean {
  if (object.type !== 'system' || !Object.hasOwn(object, 'dependsOnRefs')) return false;
  const value = object['dependsOnRefs'];
  return !Array.isArray(value) || !value.every(isText);
}

/** The type fields of `object` that are invalid on their own (RM-03 § 4.2–§ 4.6), `[]` when none. */
export function catalogFieldProblems(object: CatalogObject): string[] {
  if (!Object.hasOwn(FIELD_RULES, object.type)) return [];
  return Object.entries(FIELD_RULES[object.type]!).flatMap(([field, { holds, detail, required }]) => {
    const value = Object.hasOwn(object, field) ? object[field] : undefined;
    return (value === undefined ? required !== true : holds(value, object)) ? [] : [`"${field}" ${detail}`];
  });
}

/** The value of the type field `field` of `object`, or `undefined` when it is absent or breaks its validation. */
export function readableField(object: CatalogObject, field: string): unknown {
  const value = Object.hasOwn(object, field) ? object[field] : undefined;
  const rule = Object.hasOwn(FIELD_RULES, object.type) && Object.hasOwn(FIELD_RULES[object.type]!, field) ? FIELD_RULES[object.type]![field]! : undefined;
  return value === undefined || rule === undefined || !rule.holds(value, object) ? undefined : value;
}

/** `true` for an object this build can change: of a known type, with every type field readable. */
export function isEditableCatalogObject(object: CatalogObject): boolean {
  return isKnownCatalogType(object.type) && catalogFieldProblems(object).length === 0;
}

export function isKnownCatalogType(value: unknown): value is KnownCatalogType {
  return typeof value === 'string' && (CATALOG_TYPES as readonly string[]).includes(value);
}

export function isCatalogType(value: unknown): value is string {
  return typeof value === 'string' && TYPE.test(value);
}

/** `true` for a value of the id grammar (RM-01 § 2.3). Reserved Windows names pass: see `isAdoptableId`. */
export function isCatalogId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/**
 * `true` when a hand-typed reference (`rol-1`, `sys-crm`) may become an object with that very id
 * (RM-01 § 2.3): it matches the grammar and is not a name Windows refuses as a file (`con`, `nul`…).
 */
export function isAdoptableId(value: unknown): value is string {
  return isCatalogId(value) && !RESERVED.test(value);
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * 12 characters of `[0-9a-z]` from `crypto.getRandomValues` (in the browser and in Node alike).
 * Bytes of 252 and above are drawn again, so every character is equally likely (252 = 7 × 36).
 */
function randomSuffix(): string {
  let out = '';
  const bytes = new Uint8Array(16);
  while (out.length < 12) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < 252 && out.length < 12) out += ALPHABET[byte % 36];
    }
  }
  return out;
}

/** A new object id, `<type>-<12 of [0-9a-z]>` (RM-01 § 2.3). Throws on a type outside the grammar. */
export function newCatalogId(type: string): string {
  if (!isCatalogType(type)) throw new RangeError(`not a catalog type: ${JSON.stringify(type)}.`);
  return `${type}-${randomSuffix()}`;
}

/** A new process id, `process-<12 of [0-9a-z]>` (RM-01 § 3.2). */
export function newProcessId(): string {
  return `process-${randomSuffix()}`;
}

/** The entry of `object` in a version 3 repository: `catalog/<type>/<id>.json`. */
export function catalogObjectPath(object: Pick<CatalogObject, 'type' | 'id'>): string {
  return `catalog/${object.type}/${object.id}.json`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * An absolute `http`/`https` URL with a host and no whitespace (RM-01 § 2.2: shown as a link, never
 * fetched). A pattern and not `new URL`, so it does not depend on the global the host provides.
 */
function isHttpUrl(value: unknown): boolean {
  return typeof value === 'string' && /^https?:\/\/[a-z0-9[][^\s/?#@]*(?:[/?#]\S*)?$/i.test(value);
}

/**
 * Why `value` is not a catalog object, or `null` when it is one (RM-01 § 2.1, § 2.2). `path`, when
 * given, is the entry it was read from: its `<type>` folder and file name must agree with `type`
 * and `id`. Type fields are checked for the four types of lot A1 only; an unknown type is the
 * envelope, and so is an RM-03 or RM-08 type, whose bad fields never exclude it (RM-03 § 2.6).
 */
export function catalogObjectProblem(value: unknown, path?: { readonly type: string; readonly id: string }): string | null {
  if (!isPlainObject(value)) return 'the content is not a JSON object.';
  if (!isCatalogType(value.type)) return '"type" must be a type token (a-z, 0-9, -).';
  if (!isCatalogId(value.id)) return '"id" must match ^[a-z0-9][a-z0-9-]{0,63}$.';
  if (path !== undefined && (value.type !== path.type || value.id !== path.id)) {
    return `"type" and "id" must match the entry path (catalog/${path.type}/${path.id}.json).`;
  }
  if (typeof value.name !== 'string' || value.name.trim() === '') return '"name" must be text that is not empty.';
  if (value.description !== undefined && typeof value.description !== 'string') return '"description" must be text.';
  if (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1) {
    return '"revision" must be an integer of at least 1.';
  }
  if (
    value.attributes !== undefined &&
    (!Array.isArray(value.attributes) ||
      !value.attributes.every((a) => isPlainObject(a) && typeof a.name === 'string' && typeof a.value === 'string'))
  ) {
    return '"attributes" must be a list of { "name", "value" } text pairs.';
  }
  if (!isKnownCatalogType(value.type) || Object.hasOwn(FIELD_RULES, value.type)) return null;
  for (const field of ['unitRef', 'parentRef', 'ownerRef'] as const) {
    if (TYPE_FIELDS[value.type].includes(field) && value[field] !== undefined && typeof value[field] !== 'string') {
      return `"${field}" must be text: the id of an object.`;
    }
  }
  if (TYPE_FIELDS[value.type].includes('url') && value.url !== undefined && !isHttpUrl(value.url)) {
    return '"url" must be an http or https URL.';
  }
  return null;
}

/**
 * `object` with its known fields first, in the order of RM-01 § 2.1 and § 2.2, and every other
 * field after them in its original order. What a writer puts on disk.
 */
export function canonicalCatalogObject(object: CatalogObject): CatalogObject {
  const known = [...ENVELOPE, ...(isKnownCatalogType(object.type) ? TYPE_FIELDS[object.type] : [])];
  const out: Record<string, unknown> = {};
  // `defineProperty` and `Object.hasOwn`, not `out[field] =` and `in`: a field named like a member of
  // `Object.prototype` (`constructor`, `__proto__`) is a field like any other and must survive.
  const put = (field: string, value: unknown): void => {
    Object.defineProperty(out, field, { value, enumerable: true, writable: true, configurable: true });
  };
  for (const field of known) if (Object.hasOwn(object, field) && object[field] !== undefined) put(field, object[field]);
  for (const [field, value] of Object.entries(object)) if (!Object.hasOwn(out, field) && value !== undefined) put(field, value);
  return out as CatalogObject;
}

/** What a writer puts in `catalog/<type>/<id>.json` for `object`: canonical JSON, two spaces, final newline. */
export function catalogObjectText(object: CatalogObject): string {
  return `${JSON.stringify(canonicalCatalogObject(object), null, 2)}\n`;
}

/**
 * Reads the text of the object file `catalog/<type>/<file>.json` (RM-01 § 2.4): the object, or why
 * it is not one. `file` is the file name without `.json`, which must be an id and agree with the
 * content. Shared by the archive (`lila.ts`) and the folder (`projectIO.ts`).
 */
export function readCatalogObject(type: string, file: string, text: string): { readonly object: CatalogObject } | { readonly problem: string } {
  try {
    const parsed = parseProjectEntry(text);
    const problem = isCatalogId(file)
      ? catalogObjectProblem(parsed, { type, id: file })
      : 'the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).';
    return problem === null ? { object: parsed as CatalogObject } : { problem };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

/**
 * `true` when `text` (the bytes an object file holds) is `object` once both are written canonically,
 * however the file is formatted: an object nobody changed keeps the bytes it was read with.
 */
export function sameCatalogObject(text: string, object: CatalogObject): boolean {
  try {
    return catalogObjectText(parseProjectJson(text) as CatalogObject) === catalogObjectText(object);
  } catch {
    return false;
  }
}

/**
 * The ids found under more than one type (RM-01 § 2.3), as one problem per repeated object of
 * `sorted` (in catalog order): both objects stay loaded, and each typed reference resolves against
 * the type it expects.
 */
export function repeatedCatalogIds(sorted: readonly CatalogObject[]): { readonly file: string; readonly message: string }[] {
  const first = new Map<string, CatalogObject>();
  const problems: { file: string; message: string }[] = [];
  for (const object of sorted) {
    const seen = first.get(object.id);
    if (seen === undefined) {
      first.set(object.id, object);
      continue;
    }
    problems.push({
      file: catalogObjectPath(object),
      message: `the id ${JSON.stringify(object.id)} is also used by ${catalogObjectPath(seen)}; references resolve by the type they expect.`,
    });
  }
  return problems;
}

/** Catalog order (RM-01 § 1.5): by type, then by id. */
export function compareCatalogObjects(a: Pick<CatalogObject, 'type' | 'id'>, b: Pick<CatalogObject, 'type' | 'id'>): number {
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
