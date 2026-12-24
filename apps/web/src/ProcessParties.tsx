/**
 * The suppliers and customers of a process (#1013, RM-06 § 2): two lists of roles and units of the
 * catalog. Entries in, one list out through `onChange`; no bpmn-js here, so another shell can mount
 * it. A change gives the whole list it names, each entry once, as the engine writes it (§ 2.4).
 *
 * Without a catalog (a loose diagram, a version 1 or 2 project) the entries show their ids and
 * nothing can be changed. An entry of a type that is neither a role nor a unit shows its id, says
 * so, and can only be removed (§ 2.1, § 5.4).
 *
 * The lists themselves (`TypedLists`) are also those of what an element uses and makes (`MakesUses.tsx`).
 */
import type { KnownCatalogType } from '@lila-modeler/engine/project';
import { useRef, useState } from 'react';
import { resolveReference } from './catalogPicker';
import type { PanelType } from './catalogo';
import { useStrings } from './i18n';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

export const PARTY_LISTS = ['suppliers', 'customers'] as const;
export type PartyList = (typeof PARTY_LISTS)[number];

/** `type` as found (`''` without one), and the id without the white space around it (#1426). */
export interface PartyEntry {
  readonly type: string;
  readonly ref: string;
}

/** The types a supplier or a customer may be of. */
const TYPES = ['role', 'unit'] as const satisfies readonly KnownCatalogType[];

interface ListsProps<L extends string> {
  /** Each entry once, in the order the file has them. */
  entries: Readonly<Record<L, readonly PartyEntry[]>>;
  /** The lists with entries on a pool: the next change of one writes them all on the process. */
  onPool?: readonly L[] | undefined;
  /** The catalog the entries resolve against and are picked from. */
  catalog?: CatalogoPanel | undefined;
  /** The whole `list` as it must be from now on. */
  onChange: (list: L, next: readonly PartyEntry[]) => void;
}

export function ProcessParties(props: ListsProps<PartyList>): React.JSX.Element {
  const P = useStrings().partes;
  return <TypedLists {...props} lists={PARTY_LISTS} types={TYPES} texts={{ ...P, tipoDesconocido: () => P.tipoDesconocido }} />;
}

/** What the lists say. */
export interface ListTexts<L extends string> {
  titulo: Readonly<Record<L, string>>;
  anadir: Readonly<Record<L, string>>;
  quitar: Readonly<Record<L, (name: string, type: string) => string>>;
  noEnCatalogo: string;
  tipoDesconocido: (type: string) => string;
  /** Said under a list named in `onPool`. */
  enElPool?: string;
}

/** Lists of entries with a `type` and a `ref`, each picked among the objects of `types`. */
export function TypedLists<L extends string>({ entries, onPool = [], catalog, onChange, lists, types, texts: P, pista, agrupado }: ListsProps<L> & {
  lists: readonly L[];
  types: readonly KnownCatalogType[];
  texts: ListTexts<L>;
  /** The hint of the add field, when it is not that of a role or a unit. */
  pista?: string;
  /** The add field lists its objects under a heading per type. */
  agrupado?: boolean;
}): React.JSX.Element {
  const S = useStrings();
  const isKnown = (type: string): type is KnownCatalogType => (types as readonly string[]).includes(type);
  const editable = catalog?.conCatalogo === true ? catalog : undefined;
  // «Create» answers later: what it adds to is the list of then.
  const now = useRef(entries);
  now.current = entries;
  /** The list whose add field is up, and the one whose «+ Add» takes the focus once it is back. */
  const [adding, setAdding] = useState<L | null>(null);
  const refocus = useRef<L | null>(null);
  /** The button about to be used goes away: the focus stays in the list, on its «+ Add». */
  const keepFocus = (section: Element | null): void => section?.querySelector<HTMLElement>('.anadir, [role="combobox"]')?.focus();

  return (
    <>
      {lists.map((list) => {
        const listed = entries[list];
        if (editable === undefined && listed.length === 0) return null;
        return (
          <section key={list} className="grupo partes" aria-label={P.titulo[list]}>
            <h3>{P.titulo[list]}</h3>
            {/* A press on a row must not blur the add field: closing its list moves the rows under the pointer. */}
            {listed.length > 0 && (
              <ul onMouseDown={(e) => e.preventDefault()}>
                {listed.map(({ type, ref }, i) => {
                  const known = isKnown(type);
                  const found = editable !== undefined && known ? resolveReference(editable.objetos, type, ref) : undefined;
                  const name = found?.state === 'object' ? found.label : ref;
                  const kind = known ? S.catalogo.panel.tipo[type as PanelType] : undefined;
                  /** What tells it from an entry of another type with the same name, for a button. */
                  const typed = kind ?? type;
                  const unresolved = editable !== undefined && found?.state !== 'object';
                  const adoptable = found?.state === 'unresolved' && found.adoptable;
                  const review = found?.state === 'unresolved' && !found.adoptable ? editable?.revisarAdopcion : undefined;
                  return (
                    <li key={JSON.stringify([type, ref])}>
                      <span className={unresolved ? 'partes-nombre no-resuelto' : 'partes-nombre'}>{name}</span>
                      {kind !== undefined && <small className="partes-tipo">{kind}</small>}
                      {editable !== undefined && (
                        <button
                          type="button"
                          className="quitar"
                          title={P.quitar[list](name, typed)}
                          aria-label={P.quitar[list](name, typed)}
                          onClick={(e) => {
                            if (adding === list) {
                              refocus.current = list;
                              setAdding(null);
                            } else keepFocus(e.currentTarget.closest('section'));
                            onChange(list, listed.filter((_, other) => other !== i));
                          }}
                        >
                          {S.propiedades.cruz}
                        </button>
                      )}
                      {(!known || (unresolved && found !== undefined)) && (
                        <span className="partes-nota">
                          <small>{known ? P.noEnCatalogo : P.tipoDesconocido(type)}</small>
                          {adoptable && isKnown(type) && (
                            <button
                              type="button"
                              className="boton adoptar"
                              aria-label={S.catalogo.adoptarDe(`${P.titulo[list]}, ${typed}`, ref)}
                              title={S.catalogo.adoptarDe(`${P.titulo[list]}, ${typed}`, ref)}
                              onClick={(e) => {
                                const section = e.currentTarget.closest('section');
                                void editable!.adoptar(type, ref).then((object) => { if (object !== null) keepFocus(section); });
                              }}
                            >
                              {S.catalogo.adoptar}
                            </button>
                          )}
                          {review !== undefined && isKnown(type) && (
                            <button
                              type="button"
                              className="boton adoptar"
                              aria-label={S.catalogo.adoptarRevisandoDe(`${P.titulo[list]}, ${typed}`, ref)}
                              title={S.catalogo.adoptarRevisandoDe(`${P.titulo[list]}, ${typed}`, ref)}
                              onClick={() => review(type, ref)}
                            >
                              {S.catalogo.adoptarRevisando}
                            </button>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {editable !== undefined && (adding === list ? (
              <SelectorCatalogo
                campo={P.anadir[list]}
                tipo={types}
                {...(pista !== undefined && { pista })}
                {...(agrupado === true && { agrupado })}
                valor={undefined}
                catalogo={editable}
                ocultos={new Set(listed.map(({ type, ref }) => `${type}:${ref}`))}
                alSalir={(withFocus) => {
                  refocus.current = withFocus ? list : null;
                  setAdding((current) => (current === list ? null : current));
                }}
                onElegir={(ref, type) => {
                  const current = now.current[list];
                  if (!current.some((e) => e.type === type && e.ref === ref)) onChange(list, [...current, { type, ref }]);
                }}
              />
            ) : (
              <button
                ref={(button) => {
                  if (button === null || refocus.current !== list) return;
                  refocus.current = null;
                  button.focus();
                }}
                type="button"
                className="anadir"
                aria-label={S.propiedades.anadirA(P.titulo[list])}
                onClick={() => { setAdding(list); }}
              >
                {S.propiedades.anadir}
              </button>
            ))}
            {editable !== undefined && onPool.includes(list) && <p className="nota-pool">{P.enElPool}</p>}
          </section>
        );
      })}
    </>
  );
}
