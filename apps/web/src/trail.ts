/**
 * #796: the trail of «Back to …» (RM-02 § 5, § 8.3): where the user came from in this session,
 * maps and processes in one history. Following a map node or a call activity (#461) pushes the map
 * or the process it was followed from; «Back to …» opens the top entry and pops it. Session state,
 * never stored: opening another project, New, choosing a tab or a map from a menu clears it.
 *
 * - **A history, not a tree** (§ 8.3): a cycle (A → B → A) just grows it, up to `LIMITE_RASTRO`
 *   entries; past that the oldest entry is dropped, so following a cycle forever never grows it
 *   without bound.
 * - **Gone entries** (a map or process deleted since) are skipped, never shown: `vigentes` drops
 *   them, given what exists now.
 */

/** A map (by id) or a process (by slug). */
export type Paso = { readonly process: string } | { readonly map: string };
export type Rastro = readonly Paso[];

/** The most entries the trail keeps; past it the oldest go first. */
export const LIMITE_RASTRO = 50;

/** `rastro` with `paso` on top, at most `LIMITE_RASTRO` entries (the oldest dropped). */
export function empujar(rastro: Rastro, paso: Paso): Rastro {
  const siguiente = [...rastro, paso];
  return siguiente.length > LIMITE_RASTRO ? siguiente.slice(siguiente.length - LIMITE_RASTRO) : siguiente;
}

/** `rastro` without the entries `existe` refuses; the same array when it refuses none. */
export function vigentes(rastro: Rastro, existe: (paso: Paso) => boolean): Rastro {
  return rastro.every(existe) ? rastro : rastro.filter(existe);
}

/** The top entry that still exists, and the trail under it (gone entries dropped); `undefined` when none is left. */
export function cima(rastro: Rastro, existe: (paso: Paso) => boolean): { readonly paso: Paso; readonly resto: Rastro } | undefined {
  const vivos = vigentes(rastro, existe);
  const paso = vivos.at(-1);
  return paso === undefined ? undefined : { paso, resto: vivos.slice(0, -1) };
}
