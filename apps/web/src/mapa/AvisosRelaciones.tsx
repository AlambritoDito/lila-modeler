/**
 * What a map says about its relations beside the lines (#1167, RM-07 §§ 4.4, 4.5): the processes are
 * being read, some could not be read, and relations left out. On the canvas, the list and the panel,
 * in the engine's words.
 */
import { agentToolMessages, messages } from '@lila-modeler/engine/messages';
import { useLocale, useStrings } from '../i18n';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

export function AvisosRelaciones({ de, anunciar = false }: {
  de: RelacionesDelMapa | undefined;
  /** The canvas's copy only: a screen reader says it once. */
  anunciar?: boolean;
}): React.JSX.Element | null {
  const R = useStrings().mapas.relaciones;
  const locale = useLocale();
  if (de === undefined) return null;
  const frases = de.estado === 'leyendo' ? [R.leyendo] : de.estado === 'fallo' ? [R.fallo] : [
    ...(de.ilegibles.length > 0 ? [agentToolMessages(locale).mapUnreadable(de.ilegibles.length, de.ilegibles.join(', '))] : []),
    ...(de.relaciones.notListed > 0 ? [messages(locale).cli.mapRelationsLeftOut(de.relaciones.notListed)] : []),
  ];
  return frases.length === 0 ? null : <div className="mapa-avisos" role={anunciar ? 'status' : undefined}>{frases.map((f) => <p key={f}>{f}</p>)}</div>;
}
