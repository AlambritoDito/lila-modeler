/**
 * What an element uses and makes (#1255, RM-08 § 5): two lists of products and data entities. Like
 * `ProcessParties`, whose lists these are: entries in, one list out through `onChange`, no bpmn-js.
 * Without a catalog (a version 1 or 2 project) the entries show their ids and nothing can be changed.
 */
import type { KnownCatalogType } from '@lila-modeler/engine/project';
import { referenceOf, type ModdleNode } from './catalogLive';
import { useStrings } from './i18n';
import { TypedLists, type PartyEntry } from './ProcessParties';
import type { CatalogoPanel } from './SelectorCatalogo';

export const OBJECT_LISTS = ['uses', 'makes'] as const;
export type ObjectList = (typeof OBJECT_LISTS)[number];

export const OBJECT_ELEMENT: Readonly<Record<ObjectList, string>> = { uses: 'lilaobjects:Uses', makes: 'lilaobjects:Makes' };

/** The types a used or made object may be of. */
const TYPES = ['product', 'data-entity'] as const satisfies readonly KnownCatalogType[];

/** BPMN data objects and data stores play no part (§ 5.4): the app offers them neither list. */
export const SIN_OBJETOS: ReadonlySet<string> = new Set(['bpmn:DataObjectReference', 'bpmn:DataStoreReference', 'bpmn:DataObject', 'bpmn:DataStore']);

/**
 * Where `list` goes among `others`, the extension elements without it, as `annotateElement` places
 * it (§ 5.3): after every reference and party, `uses` before `makes`, and before anything else that follows.
 */
export function objectPlace(others: readonly { $type: string }[], list: ObjectList): number {
  const later = (type: string): boolean => type === 'lila:VersionTag' || type === 'lila:AttributeDefinition'
    || type === 'lila:AttributeValue' || (list === 'uses' && type === OBJECT_ELEMENT.makes);
  let last = -1;
  others.forEach((value, at) => { if (!later(value.$type) && referenceOf(value as ModdleNode) !== null) last = at; });
  const next = others.findIndex((value, at) => at > last && later(value.$type));
  return next < 0 ? others.length : next;
}

interface Props {
  /** Each entry once, in the order the file has them. */
  entries: Readonly<Record<ObjectList, readonly PartyEntry[]>>;
  /** The lists with entries on a pool of the process: the next change of one writes them all on the process. */
  onPool?: readonly ObjectList[];
  catalog?: CatalogoPanel | undefined;
  /** The whole `list` as it must be from now on. */
  onChange: (list: ObjectList, next: readonly PartyEntry[]) => void;
}

export function MakesUses(props: Props): React.JSX.Element {
  const S = useStrings();
  const O = S.objetos;
  return (
    <TypedLists
      {...props}
      lists={OBJECT_LISTS}
      types={TYPES}
      texts={{ ...O, noEnCatalogo: S.partes.noEnCatalogo }}
      pista={O.pista}
      agrupado
    />
  );
}
