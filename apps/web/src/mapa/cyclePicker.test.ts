/**
 * #795: which maps the target picker leaves out (RM-02 § 8.2): those with a sub-map path back to
 * the current map. On the Hotel fixture and on hand-built indexes, including a long chain (one
 * linear walk) and ids named like `Object.prototype` members.
 */
import { describe, expect, it } from 'vitest';
import { mapIndex, type MapUse } from '@lila-modeler/engine/project';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { mapasQueCierranCiclo } from './cyclePicker';

/** An index whose `maps` says, for each map, which maps have a node targeting it. */
const indice = (aristas: readonly [desde: string, hacia: string][]): { maps: ReadonlyMap<string, readonly MapUse[]> } => {
  const maps = new Map<string, MapUse[]>();
  for (const [desde, hacia] of aristas) {
    const l = maps.get(hacia) ?? [];
    l.push({ map: desde, node: `node-${desde}` });
    maps.set(hacia, l);
  }
  return { maps };
};

describe('mapasQueCierranCiclo (#795)', () => {
  it('Hotel targets Back office: from Back office, Hotel closes a cycle; from Hotel, Back office does not', () => {
    const i = mapIndex(hotelWithMapsDocument());
    expect([...mapasQueCierranCiclo(i, BACK_OFFICE_MAP_ID)].sort()).toEqual([BACK_OFFICE_MAP_ID, HOTEL_MAP_ID].sort());
    expect([...mapasQueCierranCiclo(i, HOTEL_MAP_ID)]).toEqual([HOTEL_MAP_ID]);
  });

  it('the current map itself, every map with a path to it, and no other', () => {
    // a → b → c, d → c, e → a, f alone, g → f.
    const i = indice([['a', 'b'], ['b', 'c'], ['d', 'c'], ['e', 'a'], ['g', 'f']]);
    expect([...mapasQueCierranCiclo(i, 'c')].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect([...mapasQueCierranCiclo(i, 'a')].sort()).toEqual(['a', 'e']);
    expect([...mapasQueCierranCiclo(i, 'f')].sort()).toEqual(['f', 'g']);
    expect([...mapasQueCierranCiclo(i, 'z')]).toEqual(['z']);
  });

  it('an existing cycle and self-targets end the walk', () => {
    const i = indice([['a', 'b'], ['b', 'a'], ['b', 'b'], ['c', 'a']]);
    expect([...mapasQueCierranCiclo(i, 'a')].sort()).toEqual(['a', 'b', 'c']);
  });

  it('ids named like prototype members are plain keys', () => {
    const i = indice([['constructor', '__proto__'], ['toString', 'constructor']]);
    expect([...mapasQueCierranCiclo(i, '__proto__')].sort()).toEqual(['__proto__', 'constructor', 'toString']);
  });

  it('a chain of 2,000 maps is one walk', () => {
    const n = 2000;
    const i = indice(Array.from({ length: n - 1 }, (_, k) => [`m${k + 1}`, `m${k}`] as [string, string]));
    const inicio = performance.now();
    expect(mapasQueCierranCiclo(i, 'm0').size).toBe(n);
    expect(performance.now() - inicio).toBeLessThan(1000);
  });
});
