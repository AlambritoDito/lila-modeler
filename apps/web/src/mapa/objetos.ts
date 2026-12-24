/**
 * What the map components share about kinds and object boxes (#1165, RM-07 §§ 2, 3). The names of
 * kinds and types come from the engine's registry, never from a list here.
 */
import { MAP_KINDS } from '@lila-modeler/engine/project';
import type { Strings } from '../strings.types';

/** What an object box stands for: its `target`. */
export interface DestinoObjeto {
  readonly type: string;
  readonly object: string;
}

/** A map's kind as the app says it; a token this build does not know, as written, in quotes (§ 2). */
export function nombreDeClase(S: Strings, locale: 'en' | 'es', kind: string | undefined): string {
  if (kind === undefined) return S.mapas.tipoProcesos;
  return Object.hasOwn(MAP_KINDS, kind) ? MAP_KINDS[kind]!.names[locale] : `«${kind}»`;
}
