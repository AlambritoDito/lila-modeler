// The text form of a `Ref` and back (#1084). An id is anything non-empty without '/': bpmn-moddle
// refuses '/' in an element id, and slugs, map, node and object ids are `[a-z0-9-]`.
import { CATALOG_TYPES } from '@lila-modeler/engine/project';
import type { Ref, RefKey } from './contracts';

export function keyOf(ref: Ref): RefKey {
  switch (ref.kind) {
    case 'process': return `process:${ref.process}`;
    case 'element': return `element:${ref.process}/${ref.id}`;
    case 'map': return `map:${ref.map}`;
    case 'map-node': return `map-node:${ref.map}/${ref.id}`;
    case 'object': return `${ref.type}:${ref.id}`;
  }
}

/** The `Ref` that `keyOf` writes as `key`; `null` when it writes none so. */
export function refOf(key: string): Ref | null {
  const colon = key.indexOf(':');
  if (colon < 0) return null;
  const kind = key.slice(0, colon);
  const [first = '', id, ...rest] = key.slice(colon + 1).split('/');
  if (first === '' || id === '' || rest.length > 0) return null;
  // Only these two kinds have a second part.
  if (kind === 'element') return id === undefined ? null : { kind, process: first, id };
  if (kind === 'map-node') return id === undefined ? null : { kind, map: first, id };
  if (id !== undefined) return null;
  if (kind === 'process') return { kind, process: first };
  if (kind === 'map') return { kind, map: first };
  const type = CATALOG_TYPES.find((t) => t === kind);
  return type === undefined ? null : { kind: 'object', type, id: first };
}
