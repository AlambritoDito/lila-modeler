import { describe, expect, it } from 'vitest';
import { conIds } from './procesoIds';

describe('conIds (#788)', () => {
  it('gives every process without an id a new one in a version 3 document, and keeps the others', () => {
    const lista = [{ slug: 'a' }, { slug: 'b', id: 'process-aaaaaaaaaaaa' }];
    const conId = conIds(lista, true);
    expect(conId[0]!.id).toMatch(/^process-[0-9a-z]{12}$/);
    expect(conId[0]!.slug).toBe('a');
    expect(conId[1]).toBe(lista[1]);
    expect(lista[0]).toEqual({ slug: 'a' });
  });

  it('returns the list unchanged outside version 3, or when every process has an id', () => {
    const lista = [{ slug: 'a' }, { slug: 'b', id: 'process-aaaaaaaaaaaa' }];
    expect(conIds(lista, false)).toBe(lista);
    const todos = [{ slug: 'b', id: 'process-aaaaaaaaaaaa' }];
    expect(conIds(todos, true)).toBe(todos);
  });

  it('never gives two processes the same id', () => {
    const dos: { slug: string; id?: string }[] = [{ slug: 'a' }, { slug: 'b' }];
    const conId = conIds(dos, true);
    expect(conId[0]!.id).not.toBe(conId[1]!.id);
  });
});
