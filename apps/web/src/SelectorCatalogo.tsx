/**
 * The catalog picker of a `lila:*Ref` field (#93, RM-01 § 3.1): an ARIA combobox that shows the
 * object's name and writes its id. What it lists and how a value resolves is `catalogPicker.ts`;
 * this component only draws it and turns keys into choices.
 *
 * Typing filters, it does not write: the reference changes when a row is chosen (click or Enter),
 * or is cleared when the field is emptied and left (Enter, Tab or a click elsewhere), as the text
 * field cleared it. Esc puts the field back as it was. Every write goes through `onElegir`, which
 * the panel sends through `editarExtension`, so ⌘Z undoes it on the canvas as before.
 *
 * A field that takes several types (#1013) lists them together, each row with its type, at most
 * `FILAS_MAXIMAS` of them, and offers to create one of each type, unless an object with that exact
 * name is already listed. With `alSalir` the field is there only while it is used: it mounts focused
 * and open, and says when to take it away. The open list and its active row are scrolled into view.
 * With `agrupado` (#1255) the objects come type by type under a heading each, not merged by name.
 *
 * A value no object has is kept and shown (RM-01 § 3.4): with its id, and in a repository that
 * has a catalog (version 3) as «id — not in catalog»; a version 1 or 2 project shows its typed ids
 * without warnings. «Adopt» makes an object with that id when that rewrites no BPMN; a value that
 * cannot be an id is handed to the catalog panel («Adopt…», #675), which rewrites it across processes.
 */
import type { CatalogFields, CatalogObject, KnownCatalogType } from '@lila-modeler/engine/project';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { createName, isNamed, pickerOptionsOf, resolveReference } from './catalogPicker';
import { externalText, type PanelType } from './catalogo';
import { useStrings } from './i18n';

/**
 * The catalog as the properties panel sees it. `crear` and `adoptar` resolve to the object, or to
 * `null` when nothing was changed (the version 3 confirmation was cancelled, or the change failed).
 */
export interface CatalogoPanel {
  readonly objetos: readonly CatalogObject[];
  /** #1014: the whole catalog, when `objetos` is a part of it: who is external is read from the whole. */
  readonly completo?: readonly CatalogObject[] | undefined;
  /** `true` in a version 3 repository: only there is an unresolved value flagged (RM-01 § 3.4). */
  readonly conCatalogo: boolean;
  /** `campos`: what a type needs besides its name (#773: the levels of a new risk scale). */
  crear(tipo: KnownCatalogType, nombre: string, campos?: CatalogFields): Promise<CatalogObject | null>;
  adoptar(tipo: KnownCatalogType, id: string): Promise<CatalogObject | null>;
  /**
   * #675: opens the catalog panel on the adoption of a value that cannot be an id: the object gets
   * a generated id and the references are rewritten across processes, after the panel lists them.
   * Absent where there is no such panel to open: then such a value only gets its note.
   */
  revisarAdopcion?(tipo: KnownCatalogType, id: string): void;
}

interface Props {
  /** The field's accessible name, unique in the panel («Role 1», «Systems 2»). */
  campo: string;
  /** The type it picks; several make one list of all of them, and then `valor` is not resolved. */
  tipo: KnownCatalogType | readonly KnownCatalogType[];
  valor: string | undefined;
  catalogo: CatalogoPanel;
  /** Writes the reference: an object's id and type, or `''` to clear it. */
  onElegir: (id: string, tipo: KnownCatalogType) => void;
  /**
   * #789: ids not offered (a list field's other entries); they still resolve, and are not offered to
   * «Create». With several types, `${type}:${id}`: two objects of different types may share an id.
   */
  ocultos?: ReadonlySet<string>;
  /** The id of a note about this field, added to its description. */
  descripcion?: string | undefined;
  /** #1013: the field is done with: `conFoco` when the focus was still in it and needs a new place. */
  alSalir?: ((conFoco: boolean) => void) | undefined;
  /** #1255: the hint of a field of several types, when it is not that of a role or a unit. */
  pista?: string | undefined;
  /** #1255: the objects of several types under a heading per type, each with its share of the rows. */
  agrupado?: boolean | undefined;
  /** #1165: offers only objects that exist, no «Create». */
  sinCrear?: boolean | undefined;
}

/** #1013: the rows of a list of several types drawn at once; typing narrows the rest. */
export const FILAS_MAXIMAS = 200;

type Fila = { readonly clave: string; readonly texto: string; readonly elegir: () => void; readonly grupo?: KnownCatalogType };

export function SelectorCatalogo({ campo, tipo, valor, catalogo, onElegir, ocultos, descripcion, alSalir, pista, agrupado = false, sinCrear = false }: Props): React.JSX.Element {
  const S = useStrings();
  const base = useId();
  const entrada = useRef<HTMLInputElement>(null);
  const listaId = `${base}-lista`;
  /** What is being typed; `null` while the field shows the current value. */
  const [consulta, setConsulta] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(alSalir !== undefined);
  const [activo, setActivo] = useState(0);

  const tipos: readonly KnownCatalogType[] = typeof tipo === 'string' ? [tipo] : tipo;
  const varios = typeof tipo !== 'string';
  /** The type a value of the field is read as: a field of several types holds none. */
  const unico = tipos[0]!;
  const resolucion = resolveReference(catalogo.objetos, unico, valor);
  /** #675: a value that cannot be an id is adopted through the catalog panel, when there is one to open. */
  const revisar = resolucion.state === 'unresolved' && !resolucion.adoptable ? catalogo.revisarAdopcion : undefined;
  /** Why a value cannot be adopted as it is, in a repository with a catalog only (RM-01 § 3.4). */
  const nota = resolucion.state === 'unresolved' && !resolucion.adoptable && catalogo.conCatalogo;
  const notaId = `${base}-nota`;
  const mostrado =
    resolucion.state === 'object' ? resolucion.label
      : resolucion.state === 'unresolved' ? (catalogo.conCatalogo ? S.catalogo.noEnCatalogo(resolucion.id) : resolucion.id)
        : '';

  const cerrar = (): void => {
    setConsulta(null);
    setAbierto(false);
    setActivo(0);
  };
  const elegir = (id: string, de: KnownCatalogType = unico): void => {
    cerrar();
    if (id === (valor ?? '').trim()) return;
    onElegir(id, de);
    alSalir?.(true);
  };
  const crear = (de: KnownCatalogType, nombre: string): void => {
    cerrar();
    alSalir?.(true);
    void catalogo.crear(de, nombre).then((objeto) => { if (objeto !== null) onElegir(objeto.id, de); });
  };

  const texto = consulta ?? '';
  const ofrecidos = (de: readonly KnownCatalogType[]) => pickerOptionsOf(catalogo.objetos, de, texto)
    .filter((o) => ocultos?.has(varios ? `${o.object.type}:${o.object.id}` : o.object.id) !== true);
  // Grouped, one type cannot push the others off the list: each has an equal share of the rows, or more if the others leave it.
  const porGrupo = abierto && agrupado ? tipos.map((de) => ofrecidos([de])) : [];
  const todos = porGrupo.reduce((n, grupo) => n + grupo.length, 0);
  const opciones = !abierto ? []
    : !agrupado ? ofrecidos(tipos)
      : porGrupo.flatMap((grupo) => grupo.slice(0, Math.max(Math.floor(FILAS_MAXIMAS / tipos.length), FILAS_MAXIMAS - (todos - grupo.length))));
  const sobran = !varios ? 0 : agrupado ? todos - opciones.length : Math.max(0, opciones.length - FILAS_MAXIMAS);
  /** #1013: the name typed is that of an object already listed: creating it would repeat it. */
  const yaEsta = abierto && varios && texto.trim() !== '' && ocultos !== undefined
    && pickerOptionsOf(catalogo.objetos, tipos, texto).some((o) => ocultos.has(`${o.object.type}:${o.object.id}`) && isNamed(o.object.name, texto));
  const nombreDeTipo = (de: KnownCatalogType): string => S.catalogo.panel.tipo[de as PanelType];
  const filas: Fila[] = abierto
    ? [
      ...opciones.slice(0, agrupado ? opciones.length : opciones.length - sobran).map((o): Fila => {
        const de = o.object.type as KnownCatalogType;
        const mark = externalText(S.externas, catalogo.completo ?? catalogo.objetos, de, o.object.id);
        const texto = varios ? `${o.label} · ${nombreDeTipo(de)}` : o.label;
        return { clave: `o:${de}:${o.object.id}`, texto: mark === undefined ? texto : `${texto} · ${mark}`, elegir: () => elegir(o.object.id, de), ...(agrupado && { grupo: de }) };
      }),
      ...(yaEsta || sinCrear ? [] : tipos).flatMap((de): Fila[] => {
        const nombre = createName(catalogo.objetos, de, texto);
        return nombre === null ? [] : [{ clave: `crear:${de}`, texto: varios ? S.catalogo.crearDe(nombreDeTipo(de), nombre) : S.catalogo.crear(nombre), elegir: () => crear(de, nombre) }];
      }),
    ]
    : [];
  const indice = Math.min(activo, filas.length - 1);
  const filaId = (i: number): string => `${base}-fila-${i}`;

  const lista = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    lista.current?.scrollIntoView?.({ block: 'nearest' });
    lista.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [abierto, indice, filas.length]);

  /** Leaving the field: an emptied field clears the reference; anything else goes back as it was. */
  const confirmarVacio = (): void => {
    if (consulta !== null && consulta.trim() === '') elegir('');
    else cerrar();
  };

  return (
    <div className="selector-catalogo">
      <div className="selector-catalogo-campo">
        <input
          ref={entrada}
          type="text"
          role="combobox"
          aria-label={campo}
          aria-autocomplete="list"
          aria-expanded={abierto}
          aria-controls={listaId}
          aria-activedescendant={abierto && indice >= 0 ? filaId(indice) : undefined}
          aria-describedby={[nota ? notaId : '', descripcion ?? ''].join(' ').trim() || undefined}
          className={resolucion.state === 'unresolved' && catalogo.conCatalogo ? 'no-resuelto' : undefined}
          placeholder={varios ? pista ?? S.partes.pista : S.catalogo.pista[unico as PanelType]}
          value={consulta ?? mostrado}
          onChange={(e) => {
            setConsulta(e.target.value);
            setAbierto(true);
            setActivo(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!abierto) { setAbierto(true); setActivo(0); return; }
              const n = filas.length;
              if (n > 0) setActivo((indice + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              // A held key chooses nothing: the focus may have come from another control (#1304).
              if (e.repeat) return;
              // An emptied field clears the reference, even with every object listed under it.
              const fila = filas[indice];
              if (consulta !== null && consulta.trim() === '') confirmarVacio();
              else if (abierto && fila !== undefined) fila.elegir();
              else confirmarVacio();
              if (fila === undefined || consulta?.trim() === '') alSalir?.(true);
            } else if (e.key === 'Escape') {
              // Only when there is something to close: otherwise Esc is the panel's or the app's.
              if (!abierto && consulta === null && alSalir === undefined) return;
              e.preventDefault();
              e.stopPropagation();
              cerrar();
              alSalir?.(true);
            } else if (e.key === 'Tab' && alSalir !== undefined) {
              // «+ Add» takes the focus first, so that Tab goes on from there and not from nowhere.
              cerrar();
              alSalir(true);
            }
          }}
          onBlur={(e) => {
            confirmarVacio();
            // Another window taking the focus leaves it on the field, which stays.
            if (document.activeElement !== e.target) alSalir?.(false);
          }}
          autoFocus={alSalir !== undefined}
          onClick={alSalir === undefined ? undefined : () => { setAbierto(true); }}
        />
        {abierto && (
          // The field keeps the focus: a press on the list (a row, its scrollbar) must not blur it
          // first, which would close the list or, on an emptied field, clear the reference.
          <ul ref={lista} className="selector-catalogo-lista" role="listbox" id={listaId} aria-label={S.catalogo.opciones(campo)} onMouseDown={(e) => e.preventDefault()}>
            {filas.length === 0 && !yaEsta && <li className="vacio" role="presentation">{S.catalogo.sinResultados}</li>}
            {yaEsta && <li className="selector-catalogo-aviso" role="presentation">{S.partes.yaEsta(texto.trim())}</li>}
            {filas.map((fila, i) => (
              <Fragment key={fila.clave}>
                {fila.grupo !== undefined && fila.grupo !== filas[i - 1]?.grupo && (
                  <li className="selector-catalogo-grupo" role="presentation">{S.catalogo.panel.tipos[fila.grupo as PanelType]}</li>
                )}
                <li id={filaId(i)} role="option" aria-selected={i === indice} onClick={fila.elegir}>
                  {fila.texto}
                </li>
              </Fragment>
            ))}
            {sobran > 0 && <li className="selector-catalogo-aviso" role="presentation">{S.catalogo.masFilas(sobran)}</li>}
          </ul>
        )}
      </div>
      {resolucion.state === 'unresolved' && (resolucion.adoptable ? (
        <button
          type="button"
          className="boton adoptar"
          aria-label={S.catalogo.adoptarDe(campo, resolucion.id)}
          title={S.catalogo.adoptarDe(campo, resolucion.id)}
          // The button goes with the adoption: its field takes the focus.
          onClick={() => void catalogo.adoptar(unico, resolucion.id).then((objeto) => { if (objeto !== null) entrada.current?.focus(); })}
        >
          {S.catalogo.adoptar}
        </button>
      ) : <>
        {revisar !== undefined && <button
          type="button"
          className="boton adoptar"
          aria-label={S.catalogo.adoptarRevisandoDe(campo, resolucion.id)}
          title={S.catalogo.adoptarRevisandoDe(campo, resolucion.id)}
          onClick={() => revisar(unico, resolucion.id)}
        >
          {S.catalogo.adoptarRevisando}
        </button>}
        {nota && <small className="selector-catalogo-nota" id={notaId}>{revisar !== undefined ? S.catalogo.noAdoptableReescribe(resolucion.id) : S.catalogo.noAdoptable(resolucion.id)}</small>}
      </>)}
    </div>
  );
}
