/**
 * The usage index, "where used" (RM-01 § 4, #672): every reference of the repository to a catalog
 * object, from the BPMN of each process (`lila:responsibility roleRef`, `lila:systemRef`…) and from
 * the reference fields of other objects (`unitRef`, `parentRef`, `ownerRef`). Derived on demand and
 * never persisted. A pure function of the document, so the app, the CLI and the MCP server answer
 * "where used" identically.
 */
import { AnnotationContentLossError, describeContentLoss, OBJECT_TYPES, PARTY_TYPES, readCatalogReferences, type CatalogReference, type RefKind } from '../bpmn/annotate.js';
import type { UnreadableProcess } from '../element-table.js';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import type { CatalogObject } from './catalog.js';
import { poolLinkUses, type PoolLinkUse } from './pool-links.js';
import { processesOf, processIds } from './repository.js';
import type { ProjectDocument } from './types.js';

/** The catalog type each BPMN reference expects (RM-01 § 3.1); those of `TYPES_OF` say their own. */
const EXPECTED_TYPE: Readonly<Record<'responsibility' | RefKind, string>> = {
  responsibility: 'role',
  systemRef: 'system',
  documentRef: 'document',
  input: 'document',
  output: 'document',
  riskRef: 'risk',
  controlRef: 'control',
  kpiRef: 'kpi',
};

/** The types each reference that says its own may have (RM-06 § 2.1, RM-08 § 5.1). */
const TYPES_OF: Readonly<Record<'supplier' | 'customer' | 'uses' | 'makes', readonly string[]>> = {
  supplier: PARTY_TYPES,
  customer: PARTY_TYPES,
  uses: OBJECT_TYPES,
  makes: OBJECT_TYPES,
};
const saysItsType = (kind: string): kind is keyof typeof TYPES_OF => Object.hasOwn(TYPES_OF, kind);

/**
 * One reference field: the type its ids name; `many` is `true` for a list of ids (RM-03 § 4.1) and
 * `'entries'` for a list of objects that each hold their id in `ref` (RM-08 § 3.3).
 */
export interface ReferenceField {
  readonly type: string;
  readonly many?: true | 'entries';
}

/**
 * The reference fields of the known types, in the canonical field order of each (RM-01 § 2.2, § 3.1,
 * RM-03 § 11, RM-08 § 6). This table drives the usage index, the safe-delete rewrites, the check of added ids
 * and the object lint, so a type takes part in all of them by being a key of it.
 */
export const REFERENCE_FIELDS: Readonly<Record<string, Readonly<Record<string, ReferenceField>>>> = {
  role: { unitRef: { type: 'unit' } },
  unit: { parentRef: { type: 'unit' } },
  system: { ownerRef: { type: 'role' }, dependsOnRefs: { type: 'system', many: true } },
  document: { ownerRef: { type: 'role' } },
  position: { unitRef: { type: 'unit' }, roleRefs: { type: 'role', many: true } },
  person: { positionRefs: { type: 'position', many: true } },
  risk: { ownerRef: { type: 'role' }, controlRefs: { type: 'control', many: true }, scaleRef: { type: 'risk-scale' } },
  control: { ownerRef: { type: 'role' }, evidenceRefs: { type: 'document', many: true } },
  kpi: { ownerRef: { type: 'role' } },
  product: { ownerRef: { type: 'role' }, componentRefs: { type: 'product', many: true } },
  'data-entity': { ownerRef: { type: 'role' }, relatesTo: { type: 'data-entity', many: 'entries' } },
};

export type ReferenceTable = typeof REFERENCE_FIELDS;

/** The type a BPMN reference points at; `undefined` for one that says a type it cannot have (RM-06 § 2.1, RM-08 § 5.1). */
export function expectedTypeOf({ kind, type }: Pick<CatalogReference, 'kind' | 'type'>): string | undefined {
  if (!saysItsType(kind)) return EXPECTED_TYPE[kind];
  return TYPES_OF[kind].includes(type ?? '') ? type : undefined;
}

/**
 * A use in a process: `relation` is `responsibility:<R|A|C|I>`, `supplier:<type>`, `customer:<type>`,
 * `uses:<type>`, `makes:<type>` or the reference kind (`systemRef`, `input`…).
 */
export interface ProcessUse {
  /** The process id (RM-01 § 3.2); absent in a version 1 or 2 document, which has none yet. */
  readonly process?: string;
  readonly slug: string;
  readonly element: string;
  readonly relation: string;
}

/** A use in another catalog object: `object` is its `<type>/<id>`. */
export interface ObjectUse {
  readonly object: string;
  readonly field: string;
}

export type CatalogUse = ProcessUse | ObjectUse;

/**
 * A reference that matches no object of the type it expects: where it is, plus that type and id.
 * For one of an unknown type (`isUnknownTyped`), `type` is the text found.
 */
export type UnresolvedReference = CatalogUse & {
  readonly type: string;
  readonly id: string;
  /** Object uses only: the first other type, in catalog order, that has the id (RM-03 § 8.3). */
  readonly found?: string;
};

export interface UsageIndex {
  /**
   * Uses by `<type>/<id>`, one key for every object of the catalog (`[]` when it has none): process
   * uses in process order and then document order, then the uses in other objects, in catalog order.
   */
  readonly uses: Readonly<Record<string, readonly CatalogUse[]>>;
  readonly unresolved: readonly UnresolvedReference[];
  /** The `poolLinks` of the roles (RM-03 § 8.3): a process and a pool are not catalog objects, so not uses. */
  readonly poolLinks: readonly PoolLinkUse[];
  /** `usageOfReadable` only, when there are any: the processes whose links are not in `uses`. */
  readonly unreadable?: readonly UnreadableProcess[];
  /** BPMN process ids declared by more than one process (RM-01 § 3.2), with the slugs that declare each. */
  readonly duplicateProcessIds: readonly { readonly id: string; readonly slugs: readonly string[] }[];
}

/** The key of an object in `UsageIndex.uses`: `<type>/<id>`. */
export function catalogKey(object: Pick<CatalogObject, 'type' | 'id'>): string {
  return `${object.type}/${object.id}`;
}

/** The `ref` of an entry of an `'entries'` field; `undefined` when it has none. */
export function refOfEntry(entry: unknown): unknown {
  return typeof entry === 'object' && entry !== null && Object.hasOwn(entry, 'ref') ? (entry as { ref: unknown }).ref : undefined;
}

/**
 * What tells one relation from another, its `ref` and `label` together (RM-08 § 3.3); `null` for an
 * entry where either is not text, which is the same as no other. @internal
 */
export function entryKey(entry: unknown): string | null {
  const ref = refOfEntry(entry);
  if (typeof ref !== 'string') return null;
  const label: unknown = Object.hasOwn(entry as object, 'label') ? (entry as { label: unknown }).label : undefined;
  if (label === undefined) return JSON.stringify([ref]);
  return typeof label === 'string' ? JSON.stringify([ref, label]) : null;
}

/**
 * The references `object` holds: one per text value, one per distinct id per field, in field order
 * and then first-occurrence order (RM-03 § 8.3). A non-text value or entry, and a list field that is
 * not an array, contribute nothing. `[]` for an object whose type is not a key of `table`.
 */
export function referencesOf(object: CatalogObject, table: ReferenceTable = REFERENCE_FIELDS): { field: string; type: string; id: string }[] {
  if (!Object.hasOwn(table, object.type)) return [];
  return Object.entries(table[object.type]!).flatMap(([field, { type, many }]) => {
    const value = Object.hasOwn(object, field) ? object[field] : undefined;
    const values = many === undefined ? [value] : Array.isArray(value) ? [...new Set<unknown>(many === 'entries' ? value.map(refOfEntry) : value)] : [];
    return values.filter((id): id is string => typeof id === 'string').map((id) => ({ field, type, id }));
  });
}

/**
 * The object half of the usage index: the uses of each object of `catalog` in the reference fields
 * of the others, in catalog (array) order, and the references that match nothing. Shared by
 * `usageIndex` and the web app's index.
 */
export function objectUses(
  catalog: readonly CatalogObject[],
  table: ReferenceTable = REFERENCE_FIELDS,
): { uses: Record<string, ObjectUse[]>; unresolved: UnresolvedReference[] } {
  const uses: Record<string, ObjectUse[]> = Object.create(null) as Record<string, ObjectUse[]>;
  const typesOf = new Map<string, string>();
  for (const object of catalog) {
    uses[catalogKey(object)] = [];
    if (!typesOf.has(object.id)) typesOf.set(object.id, object.type);
  }
  const unresolved: UnresolvedReference[] = [];
  for (const object of catalog) {
    for (const { field, type, id } of referencesOf(object, table)) {
      const key = catalogKey({ type, id });
      const use = { object: catalogKey(object), field };
      if (Object.hasOwn(uses, key)) uses[key]!.push(use);
      else {
        // No object of `type` has the id, so whatever has it is of another type.
        const found = typesOf.get(id);
        unresolved.push({ ...use, type, id, ...(found === undefined ? {} : { found }) });
      }
    }
  }
  return { uses, unresolved };
}

/** The relation a BPMN reference is listed with. */
export function relationOf({ kind, type }: CatalogReference): string {
  return kind === 'responsibility' || saysItsType(kind) ? `${kind}:${type ?? ''}` : kind;
}

/**
 * Whether `relation` is that of a supplier or customer whose type is neither `role` nor `unit`
 * (RM-06 § 2.1), or of something used or made that is neither `product` nor `data-entity` (RM-08
 * § 5.1): it resolves to no object, whatever object has that type and id.
 */
export function isUnknownTyped(relation: string): boolean {
  const at = relation.indexOf(':');
  const kind = relation.slice(0, Math.max(at, 0));
  return saysItsType(kind) && !TYPES_OF[kind].includes(relation.slice(at + 1));
}

/** @internal #1050: `error` says which process it is about (`processSlug`), for a caller that words the refusal. */
export function ofProcess(error: unknown, slug: string): unknown {
  return error instanceof Error ? Object.assign(error, { processSlug: slug }) : error;
}

/** @internal Why a model could not be read, in the caller's language. */
export function unreadableReason(error: unknown, locale: Locale = 'en'): string {
  if (!(error instanceof AnnotationContentLossError)) return error instanceof Error ? error.message : String(error);
  return agentToolMessages(locale).contentLoss(describeContentLoss(error.issues, messages(locale).cli));
}

/** Awaited between processes, so a caller with a page to draw can yield to it. */
export type Pause = () => void | Promise<void>;

/**
 * Builds the usage index of `document` (RM-01 § 4). Reads every process's model; throws
 * `AnnotationContentLossError` when one cannot be read without losing content, as `annotateElement`
 * would, rather than answer "unused" for an object a model it could not read may use.
 */
export function usageIndex(document: ProjectDocument): Promise<UsageIndex> {
  return buildIndex(document, {});
}

/**
 * The usage index of the processes that can be read, with the others listed in `unreadable` (and the
 * message `repositoryElementTable` gives): an object may be used there. Never throws for a bad model.
 */
export async function usageOfReadable(
  document: ProjectDocument,
  options: { readonly pause?: Pause | undefined; readonly locale?: Locale | undefined } = {},
): Promise<{ readonly index: UsageIndex; readonly unreadable: readonly UnreadableProcess[] }> {
  const unreadable: UnreadableProcess[] = [];
  const index = await buildIndex(document, { unreadable, pause: options.pause, locale: options.locale });
  return { index, unreadable };
}

/** The index of `usageIndex`; with `unreadable`, a model that cannot be read is listed there instead of thrown. */
async function buildIndex(
  document: ProjectDocument,
  options: { readonly unreadable?: UnreadableProcess[]; readonly pause?: Pause | undefined; readonly locale?: Locale | undefined },
): Promise<UsageIndex> {
  const catalog = document.catalog ?? [];
  const uses: Record<string, CatalogUse[]> = Object.create(null) as Record<string, CatalogUse[]>;
  for (const object of catalog) uses[catalogKey(object)] = [];
  const unresolved: UnresolvedReference[] = [];
  const add = (type: string, id: string, use: CatalogUse): void => {
    const key = catalogKey({ type, id });
    if (Object.hasOwn(uses, key)) uses[key]!.push(use);
    else unresolved.push({ ...use, type, id });
  };

  const declared = new Map<string, string[]>();
  for (const process of processesOf(document)) {
    try {
      /** One that says its type and an element repeats counts once (RM-06 § 2.4, RM-08 § 5.3). */
      const typed = new Set<string>();
      for (const reference of await readCatalogReferences(process.model.xml)) {
        if (saysItsType(reference.kind)) {
          const key = JSON.stringify([reference.elementId, relationOf(reference), reference.ref]);
          if (typed.has(key)) continue;
          typed.add(key);
        }
        const type = expectedTypeOf(reference);
        const use = {
          ...(process.id !== undefined ? { process: process.id } : {}),
          slug: process.slug,
          element: reference.elementId,
          relation: relationOf(reference),
        };
        if (type === undefined) unresolved.push({ ...use, type: reference.type ?? '', id: reference.ref });
        else add(type, reference.ref, use);
      }
      for (const id of new Set(processIds(process.model.xml))) declared.set(id, [...(declared.get(id) ?? []), process.slug]);
    } catch (error) {
      if (options.unreadable === undefined) throw ofProcess(error, process.slug);
      const message = unreadableReason(error, options.locale);
      options.unreadable.push({ slug: process.slug, ...(process.id !== undefined ? { id: process.id } : {}), name: process.name, message });
    }
    await options.pause?.();
  }
  const objects = objectUses(catalog);
  for (const [key, list] of Object.entries(objects.uses)) for (const use of list) uses[key]!.push(use);
  for (const reference of objects.unresolved) unresolved.push(reference);
  const duplicateProcessIds = [...declared].filter(([, slugs]) => slugs.length > 1).map(([id, slugs]) => ({ id, slugs }));
  const unreadable = options.unreadable ?? [];
  return { uses, unresolved, poolLinks: poolLinkUses(document), duplicateProcessIds, ...(unreadable.length > 0 ? { unreadable } : {}) };
}
