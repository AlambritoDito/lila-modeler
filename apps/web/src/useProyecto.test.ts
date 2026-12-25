/** #1093: what moving the project out of `App.tsx` made callable without React. */
import { describe, expect, it } from 'vitest';
import type { MapDocument } from '@lila-modeler/engine/project';
import { extrasDe, marcaDeMapas } from './useProyecto';

const mapa: MapDocument = { id: 'Map_1', name: 'A', revision: 1, nodes: [], links: [] } as unknown as MapDocument;

describe('marcaDeMapas', () => {
  it('sees a new object at the same revision, and is clean again with the one first read', () => {
    const leida = marcaDeMapas({ maps: [mapa] });
    expect(marcaDeMapas({ maps: [{ ...mapa }] })).not.toBe(leida);
    expect(marcaDeMapas({ maps: [mapa] })).toBe(leida);
  });
});

describe('extrasDe', () => {
  it('keeps the extras a document has and nothing else', () => {
    const doc = { formatVersion: 3 as const, maps: [mapa], id: 'x', name: 'y' };
    expect(extrasDe(doc)).toStrictEqual({ formatVersion: 3, maps: [mapa] });
    expect(extrasDe({})).toStrictEqual({});
  });
});
