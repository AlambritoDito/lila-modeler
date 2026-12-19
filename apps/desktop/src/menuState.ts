/**
 * The payload of `lila:setMenuState` (#742; #797, RM-02 § 15.2 item 12), checked before the native
 * menu is rebuilt from it. Kept apart from `main.ts`, like `keptEntries.ts` and `authorizedPaths.ts`,
 * so that it can be tested without Electron.
 */
import type { MenuState } from './bridge.js';

const MIEMBROS = ['catalog', 'loose', 'undoCatalog', 'map', 'maps'] as const satisfies readonly (keyof MenuState)[];

/**
 * `value` as a `MenuState` when it is a plain object with exactly the members of `MenuState`, each a
 * boolean; otherwise `null`. A missing member, a non-boolean one or an extra one (new in #797: the
 * handler used to ignore extras) is refused, so a renderer and a main process that disagree on the
 * payload leave the menu as it was instead of losing a member silently.
 */
export function parseMenuState(value: unknown): MenuState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const claves = Object.keys(value);
  if (claves.length !== MIEMBROS.length || !MIEMBROS.every((m) => Object.hasOwn(value, m) && typeof (value as Record<string, unknown>)[m] === 'boolean')) return null;
  const v = value as Record<(typeof MIEMBROS)[number], boolean>;
  return { catalog: v.catalog, loose: v.loose, undoCatalog: v.undoCatalog, map: v.map, maps: v.maps };
}
