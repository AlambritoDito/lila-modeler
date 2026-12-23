/**
 * #1044: a draft of an editor of the catalog panel that leaving would drop (a level or a scale held,
 * a new level or band, a date half typed). The editor says what it is; the panel announces it.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

export interface Salida {
  /** Where the mounted editor leaves what it would drop, by field name, or `null`. */
  readonly leer: { current: (() => string | null) | null };
  /** The panel is saying that closing again discards what is pending. */
  readonly avisada: boolean;
  /** These fields were dropped: the editor went, or what they were held over did. */
  readonly descartado: (campos: string) => void;
  /** Nothing to drop: a warning still shown about it goes. */
  readonly limpio: () => void;
}

export function useSalida(salida: Salida, perdida: () => string | null): void {
  const actual = useRef({ salida, perdida });
  actual.current = { salida, perdida };
  // A layout cleanup: it runs while the date input is still there to be asked.
  useLayoutEffect(() => {
    actual.current.salida.leer.current = () => actual.current.perdida();
    return () => {
      const campos = actual.current.perdida();
      actual.current.salida.leer.current = null;
      if (campos !== null) actual.current.salida.descartado(campos);
    };
  }, []);
  useEffect(() => { if (perdida() === null) salida.limpio(); });
}
