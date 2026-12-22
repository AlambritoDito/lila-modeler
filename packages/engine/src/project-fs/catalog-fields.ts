/**
 * The type fields `lila catalog create|update` and `create_catalog_object`/`update_catalog_object`
 * can set (#786): one row per field of `SETTABLE` (`catalog-ops.ts`, which says what each type
 * takes), with the kind its CLI option and MCP member are built from. A new field is a row here.
 */
import { SETTABLE } from '../project/catalog-ops.js';

export interface CatalogFieldSpec {
  readonly field: string;
  /** `ref`, `url`: one text. `ids`: a list of ids, replaced whole. `boolean`. `pool-links`: `{ process, pool }` pairs. */
  readonly kind: 'ref' | 'url' | 'ids' | 'boolean' | 'pool-links';
  /** The CLI option; an `ids` or `pool-links` field also has `--clear-<option>s`, a boolean `--no-<option>`. */
  readonly option: string;
  /** What the field holds, for the MCP member's description. */
  readonly about: string;
}

export const CATALOG_FIELDS: readonly CatalogFieldSpec[] = [
  { field: 'unitRef', kind: 'ref', option: 'unit-ref', about: 'the id of its unit.' },
  { field: 'parentRef', kind: 'ref', option: 'parent-ref', about: 'the id of its parent unit.' },
  { field: 'ownerRef', kind: 'ref', option: 'owner-ref', about: 'the id of the owning role.' },
  { field: 'url', kind: 'url', option: 'url', about: 'an http or https URL, shown as a link, never fetched.' },
  { field: 'roleRefs', kind: 'ids', option: 'role-ref', about: 'the ids of its roles, in order; replaces the list.' },
  { field: 'head', kind: 'boolean', option: 'head', about: 'true when it heads its unit; false removes it.' },
  { field: 'positionRefs', kind: 'ids', option: 'position-ref', about: 'the ids of the positions held, in order; replaces the list.' },
  { field: 'poolLinks', kind: 'pool-links', option: 'pool-link', about: 'the scenario resource pools it stands for; replaces the list.' },
];

/** The types that take `field`. */
export function catalogTypesWithField(field: string): string[] {
  return Object.keys(SETTABLE).filter((type) => SETTABLE[type]!.includes(field));
}

/** The fields `type` takes, as the `unknown-field` refusal lists them; `undefined` when it takes none. */
export function catalogFieldsOfType(type: string): string | undefined {
  return Object.hasOwn(SETTABLE, type) ? SETTABLE[type]!.join(', ') : undefined;
}
