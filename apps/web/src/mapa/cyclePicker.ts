/**
 * #795 (RM-02 § 8.2, § 8.3): which maps the target picker leaves out. A node of map `actual` that
 * targets map M closes a cycle when M leads back to `actual` through sub-map targets (M itself
 * when M is `actual`). The app's own writers never create that state (§ 8.2), so the picker does
 * not offer those maps; a cycle made otherwise is still drawn and reported (`W-MAPA-CICLO`).
 *
 * Pure and linear in the index's uses: one walk backwards from `actual` over `mapIndex(…).maps`
 * (map id → the nodes that target it), with a visited set — not one search per option.
 */
import type { MapIndex } from '@lila-modeler/engine/project';

/** The maps a node of `actual` must not target: every map with a sub-map path to `actual`, `actual` included. */
export function mapasQueCierranCiclo(indice: Pick<MapIndex, 'maps'>, actual: string): ReadonlySet<string> {
  const vistos = new Set<string>([actual]);
  const pendientes = [actual];
  for (let i = 0; i < pendientes.length; i++) {
    for (const uso of indice.maps.get(pendientes[i]!) ?? []) {
      if (vistos.has(uso.map)) continue;
      vistos.add(uso.map);
      pendientes.push(uso.map);
    }
  }
  return vistos;
}
