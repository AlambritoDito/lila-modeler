/**
 * The picker of a reference's companion cell in the tables view (#809, RM-01 § 3.1, RM-03 § 10):
 * an ARIA combobox inside the cell's edit mode that shows names and writes ids. It lists `None`
 * (removes the reference) and then the objects of the expected type, filtered as typed. It neither
 * creates nor adopts: the catalog panel does both.
 *
 * The edit's text (`EditorProps.value`) is what a commit writes: the chosen option's id (`''` for
 * `None`), or, when nothing matches, the typed text, which the table refuses as «pick from the
 * list». Up/Down move through the options; Enter, Tab and Esc stay the grid's (commit, cancel), so
 * the picker keeps the text in step with the option shown as chosen. A click on an option commits it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { plegar, type EditorProps } from './DataTable';
import { useStrings } from './i18n';

/** One option: the id written and the label shown (`name (id)` for a repeated name). */
export interface OpcionReferencia {
  readonly id: string;
  readonly label: string;
}

/** The options drawn at once; the rest are reached by typing (5,000 objects in a large repository). */
const MAX_OPCIONES = 100;

interface Props {
  readonly editor: EditorProps;
  /** The objects that may be picked, without `None`, in the picker's order. */
  readonly opciones: readonly OpcionReferencia[];
  /** The id the reference holds now (`''` when absent) and the name the cell shows for it. */
  readonly actual: { readonly id: string; readonly nombre: string };
}

export function CeldaReferencia({ editor, opciones, actual }: Props): React.JSX.Element {
  const S = useStrings();
  const base = useId();
  const listaId = `${base}-lista`;
  const campo = useRef<HTMLInputElement | null>(null);
  // F2 starts with the cell's name: the whole list, the current target chosen. A typed letter filters.
  const [filtro, setFiltro] = useState(() => (editor.value === actual.nombre ? '' : editor.value));
  const todas = useMemo(() => [{ id: '', label: S.tabla.ninguno }, ...opciones], [opciones, S]);
  const lista = useMemo(() => {
    const aguja = plegar(filtro.trim());
    return aguja === '' ? todas : todas.filter((o) => plegar(o.label).includes(aguja) || (o.id !== '' && o.id.includes(aguja)));
  }, [todas, filtro]);
  const [activo, setActivo] = useState(() => (filtro === '' ? Math.max(0, todas.findIndex((o) => o.id === actual.id)) : -1));
  /** What a commit writes: the chosen option, else the first match, else the typed text. */
  const valor = (i: number, de: readonly OpcionReferencia[], texto: string): string => (de[i] ?? de[0])?.id ?? texto;

  useEffect(() => { editor.onChange(valor(activo, lista, filtro)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function teclear(texto: string): void {
    setFiltro(texto);
    setActivo(-1);
    const aguja = plegar(texto.trim());
    const nueva = aguja === '' ? todas : todas.filter((o) => plegar(o.label).includes(aguja) || (o.id !== '' && o.id.includes(aguja)));
    editor.onChange(valor(-1, nueva, texto));
  }
  function mover(i: number): void {
    const n = Math.max(0, Math.min(i, Math.min(lista.length, MAX_OPCIONES) - 1));
    setActivo(n);
    editor.onChange(valor(n, lista, filtro));
    document.getElementById(`${base}-op-${n}`)?.scrollIntoView?.({ block: 'nearest' });
  }

  const mostradas = lista.slice(0, MAX_OPCIONES);
  return (
    <div className="tabla-selector">
      <input
        type="text"
        role="combobox"
        className="tabla-editor"
        aria-label={editor.label}
        aria-expanded={true}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={activo >= 0 && activo < mostradas.length ? `${base}-op-${activo}` : undefined}
        aria-invalid={editor.invalid ? true : undefined}
        aria-describedby={editor.describedBy}
        placeholder={actual.nombre}
        value={filtro}
        readOnly={editor.busy}
        ref={(el) => { campo.current = el; editor.focusRef(el); }}
        onChange={(e) => teclear(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          e.stopPropagation();
          mover(e.key === 'ArrowDown' ? activo + 1 : activo - 1);
        }}
      />
      <ul role="listbox" id={listaId} className="tabla-opciones" aria-label={S.catalogo.opciones(editor.label)}>
        {mostradas.map((o, i) => (
          <li
            key={o.id === '' ? '\u0000' : o.id}
            id={`${base}-op-${i}`}
            role="option"
            aria-selected={i === activo}
            className={o.id === '' ? 'ninguna' : undefined}
            onMouseDown={(e) => { e.preventDefault(); mover(i); }}
            // The choice is drawn by now (mousedown's update is flushed): commit it as Enter would.
            onClick={() => campo.current?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))}
          >{o.label}</li>
        ))}
        {mostradas.length === 0 && <li role="option" aria-disabled="true" aria-selected={false} className="vacia">{S.catalogo.sinResultados}</li>}
        {lista.length > MAX_OPCIONES && <li role="option" aria-disabled="true" aria-selected={false} className="vacia">{S.tabla.masOpciones(lista.length - MAX_OPCIONES)}</li>}
      </ul>
    </div>
  );
}
