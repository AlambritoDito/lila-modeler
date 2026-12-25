/**
 * #1258: a list in the panel of a map box (RM-07 § 4.4): processes or objects by name, what relates
 * each to the box, which are on the map already and *Put on the map* for the others, 100 at a time
 * with the total. It knows nothing of types, so the lists of a system or a document (#1168) use it.
 */
import type { MapTarget } from '@lila-modeler/engine/project';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStrings } from '../i18n';

export interface FilaDelMapa {
  /** Unique in its list. */
  readonly clave: string;
  readonly nombre: string;
  /** What relates it to the box, already worded («makes, uses»). */
  readonly relaciones: string;
  /** What a node of it would target; absent when nothing can (a process without an id). */
  readonly destino?: MapTarget | undefined;
  readonly enElMapa: boolean;
}

/** The rows shown at first, and those each «more» adds. */
export const FILAS_POR_TANDA = 100;

interface Props {
  /** The box the rows are of (`<type>/<id>`): another one starts again at the first rows. */
  de: string;
  titulo: string;
  filas: readonly FilaDelMapa[];
  /** Puts a node for `destino` on the map, as one canvas command. It must not move the selection or the focus. */
  onPonerEnMapa(destino: MapTarget): void;
  onAbrir(destino: MapTarget): void;
}

export function ListaDelMapa(props: Props): React.JSX.Element {
  return <Lista key={props.de} {...props} />;
}

function Lista({ titulo, filas, onPonerEnMapa, onAbrir }: Props): React.JSX.Element {
  const P = useStrings().panelObjeto;
  const base = useId();
  const lista = useRef<HTMLUListElement>(null);
  const [mostradas, setMostradas] = useState(FILAS_POR_TANDA);
  const masFilas = (e: React.MouseEvent): void => {
    const primera = mostradas;
    flushSync(() => setMostradas(primera + FILAS_POR_TANDA));
    if (primera + FILAS_POR_TANDA < filas.length) { (e.currentTarget as HTMLElement).focus(); return; }
    // With nothing left the button goes: the focus moves to the first button of the rows it added, or,
    // when none has one, to the first of those rows.
    const nuevas = [...lista.current!.querySelectorAll('li')].slice(primera);
    const boton = nuevas.map((li) => li.querySelector('button')).find((b) => b !== null);
    if (boton !== undefined) boton.focus();
    else if (nuevas[0] !== undefined) { nuevas[0].tabIndex = -1; nuevas[0].focus(); }
  };
  return (
    <section className="grupo panel-mapa-lista" aria-labelledby={base}>
      <h3 id={base}>{titulo}</h3>
      <ul ref={lista} aria-labelledby={base}>
        {filas.slice(0, mostradas).map(({ clave, nombre, relaciones, destino, enElMapa }) => (
          <li key={clave}>
            {destino === undefined
              ? <span>{nombre}</span>
              : <button type="button" className="catalogo-uso" aria-label={P.abrir(nombre)} title={P.abrir(nombre)} onClick={() => onAbrir(destino)}>{nombre}</button>}
            <small className="panel-mapa-nota">{relaciones}</small>
            {destino !== undefined && (
              // `aria-disabled`, not `disabled`: the button just pressed keeps the focus.
              <button type="button" className="boton" aria-disabled={enElMapa}
                aria-label={enElMapa ? P.estaEnElMapa(nombre) : P.ponerEnMapaDe(nombre)}
                onClick={(e) => {
                  if (enElMapa) return;
                  const boton = e.currentTarget;
                  onPonerEnMapa(destino);
                  boton.focus();
                }}>
                {enElMapa ? P.enElMapa : P.ponerEnMapa}
              </button>
            )}
          </li>
        ))}
      </ul>
      {filas.length > FILAS_POR_TANDA && <p className="panel-mapa-nota" role="status">{P.mostradas(Math.min(mostradas, filas.length), filas.length)}</p>}
      {filas.length > mostradas && <button type="button" className="boton" onClick={masFilas}>{P.mas(Math.min(FILAS_POR_TANDA, filas.length - mostradas))}</button>}
    </section>
  );
}
