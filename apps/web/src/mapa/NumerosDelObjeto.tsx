/**
 * The numbers of an object box in the map node panel (#1167, RM-07 § 4.4, RM-08 § 8): the processes
 * that make it and use it, or that they are still being read. The lists of those processes (#1168)
 * are in `RelacionesDeCaja.tsx`, from `de.relaciones.processes`.
 */
import { messages } from '@lila-modeler/engine/messages';
import { MAP_RELATIONS, mapMadeBy, mapUsedBy, type ResolvedMapTarget } from '@lila-modeler/engine/project';
import { useLocale } from '../i18n';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

export function NumerosDelObjeto({ destino, de }: { destino: ResolvedMapTarget | undefined; de: RelacionesDelMapa | undefined }): React.JSX.Element | null {
  const locale = useLocale();
  // While reading, the panel says so below (`AvisosRelaciones`).
  if (de?.estado !== 'listas' || destino?.kind !== 'object' || !destino.resolved) return null;
  const { relaciones } = de;
  if (!MAP_RELATIONS.uses!.to.includes(destino.type)) return null;
  const C = messages(locale).cli;
  const made = mapMadeBy(relaciones, destino.type, destino.id);
  const used = mapUsedBy(relaciones, destino.type, destino.id);
  if (used === undefined) return null;
  return (
    <div className="panel-mapa-numeros">
      {made !== undefined && <p>{C.mapMadeBy(made, relaciones.partial)}</p>}
      <p>{C.mapUsedBy(used, relaciones.partial)}</p>
    </div>
  );
}
