/**
 * #1166 (RM-07 § 15): the catalog picker of one object type with several choices, a modal dialog
 * over explicit props so that any shell can mount it. Search, tick up to `MAXIMO` (Space or a
 * click), create as the other pickers do (`catalogPicker.ts`), and confirm (Enter or the button).
 * It places nothing: `onColocar` does, or says why it did not, and the dialog stays.
 */
import { MAP_OBJECT_TYPES, type KnownCatalogType } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { createName, pickerOptions } from '../catalogPicker';
import { sinDobleClic } from '../confirmacion';
import { useLocale, useStrings } from '../i18n';
import type { CatalogoPanel } from '../SelectorCatalogo';

/** Choices of one placement (§ 15). */
export const MAXIMO = 200;
/** Rows drawn at once; typing narrows the rest. Above `MAXIMO`, so that the limit can be met by hand. */
export const FILAS = 500;

export function SelectorVarios({ tipo, catalogo, enElMapa, onColocar, onCerrar }: {
  tipo: KnownCatalogType;
  catalogo: Pick<CatalogoPanel, 'objetos' | 'crear'>;
  /** Ids already shown on the map: marked, and still choosable. */
  enElMapa: ReadonlySet<string>;
  /** The chosen ids by name; a text when nothing was placed. */
  onColocar(ids: readonly string[]): string | null;
  onCerrar(): void;
}): React.JSX.Element {
  const S = useStrings();
  const T = S.mapas.varios;
  const locale = useLocale();
  const base = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const busqueda = useRef<HTMLInputElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const [consulta, setConsulta] = useState('');
  const [activo, setActivo] = useState(0);
  const [elegidos, setElegidos] = useState<ReadonlySet<string>>(() => new Set());
  const [aviso, setAviso] = useState('');
  const [creando, setCreando] = useState(false);

  useEffect(() => {
    // jsdom has no `showModal`.
    if (dialogo.current?.open === false) dialogo.current.showModal?.();
    busqueda.current?.focus();
  }, []);

  const todas = pickerOptions(catalogo.objetos, tipo);
  const halladas = consulta.trim() === '' ? todas : pickerOptions(catalogo.objetos, tipo, consulta);
  const filas = halladas.slice(0, FILAS);
  const indice = Math.min(activo, filas.length - 1);
  // An object deleted while the dialog is open is no longer chosen.
  const marcados = todas.filter((o) => elegidos.has(o.object.id)).map((o) => o.object.id);
  const nombre = createName(catalogo.objetos, tipo, consulta);
  const filaId = (i: number): string => `${base}-fila-${i}`;

  useEffect(() => {
    lista.current?.querySelector('.activa')?.scrollIntoView?.({ block: 'nearest' });
  }, [indice]);

  const alternar = (id: string): void => {
    if (!elegidos.has(id) && marcados.length >= MAXIMO) { setAviso(T.limite(MAXIMO)); return; }
    const siguiente = new Set(elegidos);
    if (!siguiente.delete(id)) siguiente.add(id);
    setElegidos(siguiente);
    setAviso('');
  };
  const confirmar = (): void => {
    if (marcados.length > 0) setAviso(onColocar(marcados) ?? '');
  };
  const crear = (texto: string): void => {
    if (marcados.length >= MAXIMO) { setAviso(T.limite(MAXIMO)); return; }
    setCreando(true);
    void catalogo.crear(tipo, texto).then((objeto) => {
      setCreando(false);
      // The shell's own message may be behind this dialog.
      if (objeto === null) { setAviso(T.noCreado); return; }
      setElegidos((antes) => new Set(antes).add(objeto.id));
      setConsulta('');
      setAviso('');
      // The button goes with the creation.
      busqueda.current?.focus();
    });
  };

  const titulo = T.titulo(Object.hasOwn(MAP_OBJECT_TYPES, tipo) ? MAP_OBJECT_TYPES[tipo]!.names[locale] : tipo);
  return (
    <dialog ref={dialogo} className="selector-varios" aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); onCerrar(); }}
      // The browser may close a dialog on a second Esc without asking.
      onClose={onCerrar}
      // The list and the buttons move as it is used: the second click of a double click, and the
      // repeats of a held Enter, were meant for what was there before.
      onClickCapture={sinDobleClic}
      onMouseDownCapture={(e) => { if (e.detail > 1 && !(e.target instanceof HTMLInputElement)) e.preventDefault(); }}
      onKeyDownCapture={(e) => { if (e.key === 'Enter' && e.repeat) { e.preventDefault(); e.stopPropagation(); } }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onCerrar();
      }}>
      <h2 id={`${base}-titulo`}>{titulo}</h2>
      <input ref={busqueda} type="search" aria-label={T.buscar} placeholder={T.buscar} aria-controls={`${base}-lista`} value={consulta}
        onChange={(e) => { setConsulta(e.target.value); setActivo(0); setAviso(''); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); lista.current?.focus(); }
          else if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
        }} />
      <ul ref={lista} id={`${base}-lista`} role="listbox" aria-multiselectable="true" aria-label={titulo} tabIndex={0}
        aria-activedescendant={indice >= 0 ? filaId(indice) : undefined}
        onKeyDown={(e) => {
          const hasta = e.key === 'ArrowDown' ? indice + 1 : e.key === 'ArrowUp' ? indice - 1
            : e.key === 'Home' ? 0 : e.key === 'End' ? filas.length - 1 : null;
          if (hasta !== null) { e.preventDefault(); setActivo(Math.max(0, Math.min(filas.length - 1, hasta))); }
          else if (e.key === ' ') { e.preventDefault(); const fila = filas[indice]; if (fila !== undefined) alternar(fila.object.id); }
          else if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
        }}>
        {filas.map((o, i) => (
          <li key={o.object.id} id={filaId(i)} role="option" aria-selected={elegidos.has(o.object.id)} className={i === indice ? 'activa' : undefined}
            onClick={() => { setActivo(i); alternar(o.object.id); }}>
            <span>
              {o.label}
              {enElMapa.has(o.object.id) && <small> · {T.enElMapa}</small>}
            </span>
          </li>
        ))}
      </ul>
      {halladas.length === 0 && <p className="vacio">{S.catalogo.sinResultados}</p>}
      {halladas.length > filas.length && <p className="vacio">{S.catalogo.masFilas(halladas.length - filas.length)}</p>}
      {nombre !== null && <button type="button" className="boton crear" disabled={creando} onClick={() => crear(nombre)}>{S.catalogo.crear(nombre)}</button>}
      <p role="status">{T.elegidos(marcados.length, MAXIMO)}</p>
      {aviso !== '' && <p role="alert" className="error">{aviso}</p>}
      <div className="fila">
        <button type="button" className="boton" onClick={onCerrar}>{S.app.cancelar}</button>
        <button type="button" className="boton primario" disabled={marcados.length === 0} onClick={confirmar}>{T.anadir}</button>
      </div>
    </dialog>
  );
}
