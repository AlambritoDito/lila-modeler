/**
 * A list reference field of a catalog object (#789, RM-03 § 4.1): one `SelectorCatalogo` per stored
 * id with a remove button, and «Add», which appends an empty row whose first choice writes. Every
 * change hands the **whole** list to `onCambiar`, a repeated id dropped; an emptied list is `null`
 * (the field is removed). A stored id no object has stays, marked by its picker, until removed; a
 * stored repeat is shown with a note until the next write. Nothing is parsed from text, so any
 * stored id comes back as it was.
 */
import type { KnownCatalogType } from '@lila-modeler/engine/project';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStrings } from './i18n';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

interface Props {
  /** The field's label; row `n` is named «<label> <n>». */
  campo: string;
  /** The type the ids name. */
  tipo: KnownCatalogType;
  /** The stored ids, in their order. */
  ids: readonly string[];
  /** The id of the object that holds the list, when it names its own type: never offered (RM-07 § 5). */
  propio?: string | undefined;
  catalogo: CatalogoPanel;
  onCambiar: (ids: readonly string[] | null) => void;
}

export function ListaCatalogo({ campo, tipo, ids, propio, catalogo, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const base = useId();
  const grupo = useRef<HTMLDivElement>(null);
  const anadir = useRef<HTMLButtonElement>(null);
  /** The list an empty row was added to: the row goes away once another list is stored. */
  const [filaNueva, setFilaNueva] = useState<string | null>(null);
  /** Bumped when a row would become another id's: the rows start afresh, so a typed query never moves to it. */
  const [tanda, setTanda] = useState(0);
  const guardada = JSON.stringify(ids);
  const nueva = filaNueva === guardada;
  /** The list written here until it, or another, is stored: its rows keep their fields and focus. */
  const [escrita, setEscrita] = useState<string | null>(null);
  const [vistas, setVistas] = useState(ids);
  if (JSON.stringify(vistas) !== guardada) {
    setVistas(ids);
    setEscrita(null);
    // Stored by something else (an undo, a reload) with another id in a row on screen, the empty one included.
    const enPantalla = filaNueva === null ? vistas.length : vistas.length + 1;
    if (guardada !== escrita && ids.some((id, i) => i < enPantalla && id !== vistas[i])) setTanda((t) => t + 1);
  }
  // Once another list is stored the empty row is forgotten, so an undo does not bring it back.
  if (filaNueva !== null && !nueva) setFilaNueva(null);

  const escribir = (lista: readonly string[]): void => {
    const unicos = [...new Set(lista)];
    setEscrita(JSON.stringify(unicos));
    onCambiar(unicos.length > 0 ? unicos : null);
  };
  const quitar = (i: number): void => {
    flushSync(() => {
      setTanda((t) => t + 1);
      if (i === ids.length) setFilaNueva(null);
      else escribir(ids.filter((_, j) => j !== i));
    });
    anadir.current?.focus();
  };

  const filas: readonly (string | undefined)[] = nueva ? [...ids, undefined] : ids;
  return (
    <div ref={grupo} className="campo" role="group" aria-labelledby={`${base}-campo`}>
      <span id={`${base}-campo`}>{campo}</span>
      {filas.map((id, i) => {
        // Ids already in the list are not offered; the row's own stays, so it reads by its name.
        const ocultos = new Set(ids.filter((otro) => otro !== id));
        if (propio !== undefined && propio !== id) ocultos.add(propio);
        const repetido = id !== undefined && ids.indexOf(id) < i ? `${base}-repetido-${i}` : undefined;
        return (
          <div className="catalogo-fila" key={`${tanda}-${i}`}>
            <SelectorCatalogo
              campo={`${campo} ${i + 1}`}
              tipo={tipo}
              valor={id}
              ocultos={ocultos}
              descripcion={repetido}
              catalogo={catalogo}
              onElegir={(elegido) => {
                if (i === ids.length) { if (elegido !== '') escribir([...ids, elegido]); }
                // An emptied row is a removed one: the rows start afresh and the focus goes to «Add», never
                // to a «×» that by then removes another entry.
                else if (elegido === '') quitar(i);
                else escribir(ids.map((otro, j) => (j === i ? elegido : otro)));
                // A stored repeat is dropped with this write: when that takes this row away, the focus
                // goes to «Add» rather than with it.
                if (elegido !== '' && i >= new Set(i === ids.length ? [...ids, elegido] : ids.map((otro, j) => (j === i ? elegido : otro))).size) anadir.current?.focus();
              }}
            />
            {/* A press must not blur a field first: that would write it and move the rows under the pointer. */}
            <button type="button" className="boton" aria-label={P.listaQuitar(campo, i + 1)} title={P.listaQuitar(campo, i + 1)} onMouseDown={(e) => e.preventDefault()} onClick={() => quitar(i)}>
              <span aria-hidden="true">×</span>
            </button>
            {repetido !== undefined && <small className="catalogo-nota" id={repetido}>{P.listaRepetido}</small>}
          </div>
        );
      })}
      <button
        ref={anadir}
        type="button"
        className="boton catalogo-anadir"
        aria-label={P.listaAnadirA(campo)}
        onClick={() => {
          flushSync(() => setFilaNueva(guardada));
          const campos = grupo.current?.querySelectorAll<HTMLInputElement>('[role="combobox"]');
          campos?.[campos.length - 1]?.focus();
        }}
      >
        {P.listaAnadir}
      </button>
    </div>
  );
}
