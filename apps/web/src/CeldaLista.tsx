/**
 * The multi-select picker of a list companion cell (#810, RM-01 § 3.1): in the `Elements` tab the
 * roles of one RACI letter, or the systems, documents, inputs or outputs of an element; in a catalog
 * tab (#881) the roles of a position, the positions of a person, the controls of a risk or the
 * evidence of a control. It shows
 * names and writes ids: the edit's text (`EditorProps.value`) is the picked ids in the id-list cell
 * format (`formatIdListCell`), in picking order with the ids already held first.
 *
 * The ids the cell holds that name no object of the type (`[rol-legacy]`) are listed first, picked,
 * so they are kept unless unpicked (RM-03 § 8.2: an id already held is never re-checked).
 *
 * Keys: typing filters and makes the first match the active option; Up/Down move; Space toggles the
 * active option when no filter is typed (otherwise it is part of the filter); Enter toggles it and clears the filter, and with no active option commits (the
 * grid's Enter); Tab and Esc stay the grid's. A click on an option toggles it.
 */
import { formatIdListCell } from '@lila-modeler/engine/bpmn';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { plegar, type EditorProps } from './DataTable';
import type { OpcionReferencia } from './CeldaReferencia';
import { useStrings } from './i18n';

/** The options drawn at once; the rest are reached by typing (5,000 objects in a large repository). */
const MAX_OPCIONES = 100;

interface Props {
  readonly editor: EditorProps;
  /** The objects of the expected type, in the picker's order. */
  readonly opciones: readonly OpcionReferencia[];
  /** The ids the cell holds now, with the name the cell shows for each. */
  readonly actuales: readonly { readonly id: string; readonly nombre: string }[];
}

export function CeldaLista({ editor, opciones, actuales }: Props): React.JSX.Element {
  const S = useStrings();
  const base = useId();
  const listaId = `${base}-lista`;
  const campo = useRef<HTMLInputElement | null>(null);
  const textoActual = actuales.map((a) => a.nombre).join('; ');
  // F2 starts with the cell's names: the whole list. A typed letter starts the filter.
  const [filtro, setFiltro] = useState(() => (editor.value === textoActual ? '' : editor.value));
  const [elegidos, setElegidos] = useState<readonly string[]>(() => actuales.map((a) => a.id));
  const todas = useMemo(() => {
    const conocidos = new Set(opciones.map((o) => o.id));
    // A stored list may repeat an id (RM-03 § 2.6): one option for it.
    const sueltos = new Map(actuales.filter((a) => !conocidos.has(a.id)).map((a) => [a.id, { id: a.id, label: a.nombre }] as const));
    return [...sueltos.values(), ...opciones];
  }, [opciones, actuales]);
  const filtrar = (texto: string): readonly OpcionReferencia[] => {
    const aguja = plegar(texto.trim());
    return aguja === '' ? todas : todas.filter((o) => plegar(o.label).includes(aguja) || o.id.includes(aguja));
  };
  const lista = useMemo(() => filtrar(filtro), [todas, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  const [activo, setActivo] = useState(() => (filtro.trim() !== '' && lista.length > 0 ? 0 : -1));
  const etiquetas = useMemo(() => new Map(todas.map((o) => [o.id, o.label] as const)), [todas]);

  // The edit's text is the cell's own text until the picks change (a typed letter only filters), so an
  // untouched pick writes nothing and does not hold the dialog's close.
  useEffect(() => { if (editor.value !== textoActual) editor.onChange(textoActual); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Toggles `id`; the edit's text follows in the same event, so an Enter right after commits it. */
  function alternar(id: string): void {
    const nuevos = elegidos.includes(id) ? elegidos.filter((x) => x !== id) : [...elegidos, id];
    setElegidos(nuevos);
    const iguales = nuevos.length === actuales.length && nuevos.every((x, i) => x === actuales[i]!.id);
    // A changed list is written canonically (RM-03 § 4.1): an id it repeated goes once.
    editor.onChange(iguales ? textoActual : formatIdListCell([...new Set(nuevos)]));
  }
  function teclear(texto: string): void {
    setFiltro(texto);
    setActivo(texto.trim() !== '' && filtrar(texto).length > 0 ? 0 : -1);
  }
  function mover(i: number): void {
    const n = Math.max(0, Math.min(i, Math.min(lista.length, MAX_OPCIONES) - 1));
    setActivo(n);
    document.getElementById(`${base}-op-${n}`)?.scrollIntoView?.({ block: 'nearest' });
  }

  const mostradas = lista.slice(0, MAX_OPCIONES);
  const opcionActiva = activo >= 0 && activo < mostradas.length ? mostradas[activo] : undefined;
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
        aria-activedescendant={opcionActiva === undefined ? undefined : `${base}-op-${activo}`}
        aria-invalid={editor.invalid ? true : undefined}
        aria-describedby={editor.describedBy}
        placeholder={textoActual}
        value={filtro}
        readOnly={editor.busy}
        ref={(el) => { campo.current = el; editor.focusRef(el); }}
        onChange={(e) => teclear(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            mover(e.key === 'ArrowDown' ? activo + 1 : activo - 1);
            return;
          }
          if (opcionActiva === undefined || editor.busy || e.nativeEvent.isComposing) return;
          // Space is text while a filter is typed (QA of #870: «Billing clerk» could not be typed).
          if ((e.key === ' ' && filtro === '') || (e.key === 'Enter' && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey)) {
            e.preventDefault();
            e.stopPropagation();
            alternar(opcionActiva.id);
            if (e.key === 'Enter') { setFiltro(''); setActivo(-1); }
          }
        }}
      />
      <div className="tabla-lista">
      <p className="tabla-elegidos">{S.tabla.elegidos(elegidos.map((id) => etiquetas.get(id) ?? id).join('; ') || S.tabla.ninguno)}</p>
      <ul role="listbox" id={listaId} className="tabla-opciones" aria-multiselectable="true" aria-label={S.catalogo.opciones(editor.label)}>
        {mostradas.map((o, i) => (
          <li
            key={o.id}
            id={`${base}-op-${i}`}
            role="option"
            aria-selected={elegidos.includes(o.id)}
            className={i === activo ? 'activa' : undefined}
            onMouseDown={(e) => { e.preventDefault(); setActivo(i); alternar(o.id); }}
          >{o.label}{o.marca !== undefined && <>{' '}<span className="marca-externa">{o.marca}</span></>}</li>
        ))}
        {mostradas.length === 0 && <li role="option" aria-disabled="true" aria-selected={false} className="vacia">{S.catalogo.sinResultados}</li>}
        {lista.length > MAX_OPCIONES && <li role="option" aria-disabled="true" aria-selected={false} className="vacia">{S.tabla.masOpciones(lista.length - MAX_OPCIONES)}</li>}
      </ul>
      </div>
    </div>
  );
}
