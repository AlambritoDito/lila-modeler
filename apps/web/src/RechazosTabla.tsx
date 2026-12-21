/**
 * The refused cells of a bulk change in the tables view (#811), under the grid: what happened, then
 * «row · column: reason» for the first entries, each a button that moves the active cell to its
 * cell, then «and N more». Esc (here or on the grid) or the dismiss button closes it.
 */
import { useStrings } from './i18n';

interface Props {
  readonly mensaje: string;
  /** The first entries: their text and how to go to their cell. */
  readonly entradas: readonly { readonly texto: string; readonly ir: () => void }[];
  /** How many cells were refused in all. */
  readonly total: number;
  readonly onCerrar: () => void;
}

export function RechazosTabla({ mensaje, entradas, total, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  return (
    <section
      className="tabla-rechazos"
      aria-label={S.tabla.lote.titulo}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCerrar(); } }}
    >
      <p>{mensaje}</p>
      {entradas.length > 0 && <ul>
        {entradas.map((e, i) => <li key={i}><button type="button" className="enlace" onClick={e.ir}>{e.texto}</button></li>)}
      </ul>}
      {total > entradas.length && <p>{S.tablas.yMas(total - entradas.length)}</p>}
      <button type="button" className="boton" onClick={onCerrar}>{S.tabla.lote.cerrar}</button>
    </section>
  );
}
