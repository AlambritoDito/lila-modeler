/**
 * The registry of map kinds (RM-07 § 7.1, `docs/MAP_KINDS.md`): which kinds a map may name, which
 * catalog types a node may stand for and which facts of the repository join two nodes. The lint, the
 * renderer and the app read these tables and hold no list of their own. A map without `kind` is a process map: it has no token, so no row.
 *
 * The tables have no prototype: a token read from a file (`constructor`, `__proto__`) is a row or
 * `undefined`, never an inherited member (#762). `Object.hasOwn` works on them too.
 */
import type { CatalogObject } from './catalog.js';

/** A name shown in the app, in both languages. */
export interface MapRegistryNames {
  readonly en: string;
  readonly es: string;
}

/** A map kind: its names and the catalog types its tools offer. It never limits what a map holds (§ 2). */
export interface MapKindRow {
  readonly names: MapRegistryNames;
  readonly objectTypes: readonly string[];
}

/** A catalog type a node may stand for (§ 3). */
export interface MapObjectTypeRow {
  readonly names: MapRegistryNames;
}

/** One fact a field of an object holds; `label` is a role or a cardinality (§ 4.3, rule 2). */
export interface MapRelationFact {
  readonly type: string;
  readonly id: string;
  readonly label?: string;
}

/**
 * Where a relation is already stored, once (§ 7.2): `usage`, for each type at `to`, the relations of
 * `ProcessUse` that count (`from` is `process`); or `field`, for each type at `from`, a field of
 * `REFERENCE_FIELDS`, or a function for a field that holds more than ids.
 */
export type MapRelationSource =
  | { readonly usage: Readonly<Record<string, readonly string[]>> }
  | { readonly field: Readonly<Record<string, string | ((object: CatalogObject) => readonly MapRelationFact[])>> };

/** A relation between two nodes that nobody draws (§ 4). `from` and `to` are `process` or types of `MAP_OBJECT_TYPES`. */
export interface MapRelationRow {
  readonly from: readonly string[];
  readonly to: readonly string[];
  readonly source: MapRelationSource;
  /** The wordings: `from` *forward* `to`, `to` *backward* `from`. */
  readonly names: { readonly forward: MapRegistryNames; readonly backward: MapRegistryNames };
  readonly line: 'dashed' | 'dotted';
  /** Whether a thing may be related to itself (§ 4.3, rule 4). */
  readonly self: boolean;
}

function table<T>(rows: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, rows));
}

export const MAP_KINDS: Readonly<Record<string, MapKindRow>> = table({
  documents: { names: { en: 'Document map', es: 'Mapa de documentos' }, objectTypes: ['document'] },
  applications: { names: { en: 'Application map', es: 'Mapa de aplicaciones' }, objectTypes: ['system'] },
  products: { names: { en: 'Product map', es: 'Mapa de productos' }, objectTypes: ['product'] },
  data: { names: { en: 'Data map', es: 'Mapa de datos' }, objectTypes: ['data-entity'] },
});

export const MAP_OBJECT_TYPES: Readonly<Record<string, MapObjectTypeRow>> = table({
  document: { names: { en: 'Document', es: 'Documento' } },
  system: { names: { en: 'System', es: 'Sistema' } },
  product: { names: { en: 'Product', es: 'Producto' } },
  'data-entity': { names: { en: 'Data entity', es: 'Entidad de datos' } },
});

/** `relatesTo` of a data entity (RM-08 § 3.3): an entry is an object, and its `label` the words on the line. */
function entityRelations(object: CatalogObject): readonly MapRelationFact[] {
  const list = object['relatesTo'];
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown) => {
    const { ref, label } = Object(entry) as { readonly ref?: unknown; readonly label?: unknown };
    return typeof ref === 'string' ? [{ type: 'data-entity', id: ref, ...(typeof label === 'string' ? { label } : {}) }] : [];
  });
}

/** The order of the keys is the order of every list and of painting (§ 4.3, rule 7): a new row goes at the end. */
export const MAP_RELATIONS: Readonly<Record<string, MapRelationRow>> = table({
  'depends-on': {
    from: ['system'],
    to: ['system'],
    source: { field: { system: 'dependsOnRefs' } },
    names: { forward: { en: 'depends on', es: 'depende de' }, backward: { en: 'needed by', es: 'requerido por' } },
    line: 'dashed',
    self: false,
  },
  uses: {
    from: ['process'],
    to: ['document', 'system', 'product', 'data-entity'],
    source: {
      usage: { system: ['systemRef'], document: ['documentRef', 'input', 'output'], product: ['uses:product'], 'data-entity': ['uses:data-entity'] },
    },
    names: { forward: { en: 'uses', es: 'usa' }, backward: { en: 'used by', es: 'usado por' } },
    line: 'dotted',
    self: false,
  },
  'has-component': {
    from: ['product'],
    to: ['product'],
    source: { field: { product: 'componentRefs' } },
    names: { forward: { en: 'has component', es: 'tiene como componente' }, backward: { en: 'component of', es: 'componente de' } },
    line: 'dashed',
    self: false,
  },
  makes: {
    from: ['process'],
    to: ['product', 'data-entity'],
    source: { usage: { product: ['makes:product'], 'data-entity': ['makes:data-entity'] } },
    names: { forward: { en: 'makes', es: 'produce' }, backward: { en: 'made by', es: 'producido por' } },
    line: 'dashed',
    self: false,
  },
  'relates-to': {
    from: ['data-entity'],
    to: ['data-entity'],
    source: { field: { 'data-entity': entityRelations } },
    names: { forward: { en: 'relates to', es: 'se relaciona con' }, backward: { en: 'related from', es: 'relacionada desde' } },
    line: 'dashed',
    self: true,
  },
});
