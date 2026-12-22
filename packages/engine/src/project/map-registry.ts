/**
 * The registry of map kinds (RM-07 § 7.1, `docs/MAP_KINDS.md`): which kinds a map may name and which
 * catalog types a node may stand for. The lint, the renderer and the app read these tables and hold
 * no list of their own. A map without `kind` is a process map: it has no token, so no row.
 *
 * Both tables have no prototype: a token read from a file (`constructor`, `__proto__`) is a row or
 * `undefined`, never an inherited member (#762). `Object.hasOwn` works on them too.
 */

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

function table<T>(rows: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, rows));
}

export const MAP_KINDS: Readonly<Record<string, MapKindRow>> = table({
  documents: { names: { en: 'Document map', es: 'Mapa de documentos' }, objectTypes: ['document'] },
  applications: { names: { en: 'Application map', es: 'Mapa de aplicaciones' }, objectTypes: ['system'] },
});

export const MAP_OBJECT_TYPES: Readonly<Record<string, MapObjectTypeRow>> = table({
  document: { names: { en: 'Document', es: 'Documento' } },
  system: { names: { en: 'System', es: 'Sistema' } },
});
