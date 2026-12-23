/**
 * The type fields `lila catalog create|update` and `create_catalog_object`/`update_catalog_object`
 * can set (#786): one row per field of `SETTABLE` (`catalog-ops.ts`, which says what each type
 * takes), with the kind its CLI option and MCP member are built from. A new field is a row here.
 */
import { CONTROL_TOKENS, KPI_TOKENS } from '../project/catalog.js';
import { SETTABLE } from '../project/catalog-ops.js';

export interface CatalogFieldSpec {
  readonly field: string;
  /**
   * `ref`, `url`, `text`: one text. `number`. `token`: one of `tokens`. `boolean`. The others are lists, replaced
   * whole: `ids`, `labels` (texts), `bands` (`{ from, name }`), `pool-links` (`{ process, pool }`), `entries` (the two members of `ENTRY_KEYS`, one entry per option).
   */
  readonly kind: 'ref' | 'url' | 'text' | 'number' | 'token' | 'boolean' | 'ids' | 'labels' | 'bands' | 'pool-links' | 'entries';
  readonly tokens?: readonly [string, ...string[]];
  /** The CLI option; a list field also has `--clear-<option>s`, a boolean `--no-<option>`. */
  readonly option: string;
  /** What the field holds, for the MCP member's description. */
  readonly about: string;
}

export const CATALOG_FIELDS: readonly CatalogFieldSpec[] = [
  { field: 'unitRef', kind: 'ref', option: 'unit-ref', about: 'the id of its unit.' },
  { field: 'parentRef', kind: 'ref', option: 'parent-ref', about: 'the id of its parent unit.' },
  { field: 'external', kind: 'boolean', option: 'external', about: 'true when the unit is outside the organization, and so are the units under it; false removes it.' },
  { field: 'ownerRef', kind: 'ref', option: 'owner-ref', about: 'the id of the owning role.' },
  { field: 'url', kind: 'url', option: 'url', about: 'an http or https URL, shown as a link, never fetched.' },
  { field: 'dependsOnRefs', kind: 'ids', option: 'depends-on-ref', about: 'the ids of the systems it needs to work; replaces the list.' },
  { field: 'roleRefs', kind: 'ids', option: 'role-ref', about: 'the ids of its roles, in order; replaces the list.' },
  { field: 'head', kind: 'boolean', option: 'head', about: 'true when it heads its unit; false removes it.' },
  { field: 'positionRefs', kind: 'ids', option: 'position-ref', about: 'the ids of the positions held, in order; replaces the list.' },
  { field: 'poolLinks', kind: 'pool-links', option: 'pool-link', about: 'the scenario resource pools it stands for; replaces the list.' },
  { field: 'controlRefs', kind: 'ids', option: 'control-ref', about: 'the ids of the controls that treat it, in order; replaces the list.' },
  { field: 'kind', kind: 'token', option: 'kind', tokens: CONTROL_TOKENS.kind, about: 'whether it prevents, detects or corrects.' },
  { field: 'method', kind: 'token', option: 'method', tokens: CONTROL_TOKENS.method, about: 'how it is performed.' },
  { field: 'frequency', kind: 'token', option: 'frequency', tokens: CONTROL_TOKENS.frequency, about: 'how often it is performed.' },
  { field: 'key', kind: 'boolean', option: 'key', about: 'true for a key control; false removes it.' },
  { field: 'evidenceRefs', kind: 'ids', option: 'evidence-ref', about: 'the ids of the documents that evidence it, in order; replaces the list.' },
  { field: 'componentRefs', kind: 'ids', option: 'component-ref', about: 'the ids of the products it is made of, in order; replaces the list.' },
  { field: 'dataFields', kind: 'entries', option: 'data-field', about: 'what is known about each one, in reading order, 1 to 100 { name, description? }, never values; replaces the list.' },
  { field: 'relatesTo', kind: 'entries', option: 'relation', about: 'the data entities it is related to, 1 to 100 { ref, label? }: an id and the words on the line, e.g. "made by"; replaces the list.' },
  { field: 'unit', kind: 'text', option: 'unit', about: 'the unit of its value, e.g. "min" or "%"; at most 32 characters.' },
  { field: 'target', kind: 'number', option: 'target', about: 'the value aimed for, in `unit`.' },
  { field: 'tolerance', kind: 'number', option: 'tolerance', about: 'how far from the target is still near it, in `unit`; 0 or more.' },
  { field: 'direction', kind: 'token', option: 'direction', tokens: KPI_TOKENS.direction, about: 'whether higher, lower or closest to the target is better.' },
  { field: 'source', kind: 'token', option: 'source', tokens: KPI_TOKENS.source, about: 'how it gets its values.' },
  { field: 'metric', kind: 'token', option: 'metric', tokens: KPI_TOKENS.metric, about: 'the simulation result a simulated indicator reads.' },
  { field: 'scenario', kind: 'text', option: 'scenario', about: 'the scenario whose run it reads, e.g. "as-is.scenario.json".' },
  {
    field: 'likelihoodLevels',
    kind: 'labels',
    option: 'likelihood-level',
    about: 'the likelihood labels, lowest first, 2 to 10, none empty; level 1 is the first. Required; replaces the list.',
  },
  {
    field: 'impactLevels',
    kind: 'labels',
    option: 'impact-level',
    about: 'the impact labels, lowest first, 2 to 10, none empty; level 1 is the first. Required; replaces the list.',
  },
  {
    field: 'bands',
    kind: 'bands',
    option: 'band',
    about:
      'named score ranges, a score being likelihood × impact: `from` is the lowest score of the band, the first 1, ascending, ' +
      'at most likelihood levels × impact levels; replaces the list.',
  },
];

/** `true` for the kinds that hold a list: repeatable options with a `--clear-<option>s`. */
export function isListKind(kind: CatalogFieldSpec['kind']): boolean {
  return kind === 'ids' || kind === 'labels' || kind === 'bands' || kind === 'pool-links' || kind === 'entries';
}

/** The types that take `field`. */
export function catalogTypesWithField(field: string): string[] {
  return Object.keys(SETTABLE).filter((type) => SETTABLE[type]!.includes(field));
}

/** The fields `type` takes, as the `unknown-field` refusal lists them; `undefined` when it takes none. */
export function catalogFieldsOfType(type: string): string | undefined {
  return Object.hasOwn(SETTABLE, type) ? SETTABLE[type]!.join(', ') : undefined;
}
