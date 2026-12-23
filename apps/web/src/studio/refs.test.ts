import { describe, expect, it } from 'vitest';
import { CATALOG_TYPES } from '@lila-modeler/engine/project';
import type { Ref } from './contracts';
import { keyOf, refOf } from './refs';

/** One reference of each kind, and of each object type, with `id` as every slug and id. */
const every = (id: string): Ref[] => [
  { kind: 'process', process: id },
  { kind: 'element', process: id, id },
  { kind: 'map', map: id },
  { kind: 'map-node', map: id, id },
  ...CATALOG_TYPES.map((type): Ref => ({ kind: 'object', type, id })),
];

describe('keyOf and refOf', () => {
  it.each(['a-1', 'constructor', '__proto__', 'toString', 'ns:Task_1'])('round trips every kind with the id %s (#762)', (id) => {
    const refs = every(id);
    expect(refs).toHaveLength(15);
    for (const ref of refs) expect(refOf(keyOf(ref))).toStrictEqual(ref);
    expect(new Set(refs.map(keyOf)).size).toBe(refs.length);
  });

  it('writes the kind, or the type of an object, before the colon', () => {
    expect(keyOf({ kind: 'element', process: 'check-in', id: 'Task_Pay' })).toBe('element:check-in/Task_Pay');
    expect(keyOf({ kind: 'map-node', map: 'm', id: 'n' })).toBe('map-node:m/n');
    expect(keyOf({ kind: 'object', type: 'risk-scale', id: 'x' })).toBe('risk-scale:x');
  });

  it.each([
    '', 'role:', 'nothing:x', 'element:a', 'map:a/b',
    'role', ':a', 'process:', 'process:a/b', 'role:a/b', 'map:', 'map-node:a', 'element:', 'element:/b',
    'element:a/', 'element:a/b/c', 'map-node:a//b', 'object:a', 'Role:a', 'constructor:a', '__proto__:a', 'toString:a',
  ])('gives null for %j', (key) => {
    expect(refOf(key)).toBeNull();
  });
});
