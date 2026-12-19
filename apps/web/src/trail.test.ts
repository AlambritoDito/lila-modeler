import { describe, expect, it } from 'vitest';
import { cima, empujar, LIMITE_RASTRO, vigentes, type Paso, type Rastro } from './trail';

const todo = (): boolean => true;

describe('the trail of «Back to …» (#796)', () => {
  it('is a stack: the last entry pushed is the top, and popping it leaves the one under it', () => {
    let r: Rastro = [];
    r = empujar(r, { map: 'hotel' });
    r = empujar(r, { map: 'back-office' });
    expect(cima(r, todo)).toEqual({ paso: { map: 'back-office' }, resto: [{ map: 'hotel' }] });
    r = cima(r, todo)!.resto;
    expect(cima(r, todo)).toEqual({ paso: { map: 'hotel' }, resto: [] });
    expect(cima([], todo)).toBeUndefined();
  });

  it('holds maps and processes in one history (a map node, then a call activity)', () => {
    const r = empujar(empujar([], { map: 'hotel' }), { process: 'check-in' });
    expect(cima(r, todo)!.paso).toEqual({ process: 'check-in' });
    expect(cima(cima(r, todo)!.resto, todo)!.paso).toEqual({ map: 'hotel' });
  });

  it('a cycle grows the history (§ 8.3), never past LIMITE_RASTRO: the oldest entries go', () => {
    let r: Rastro = [];
    for (let i = 0; i < 10_000; i++) r = empujar(r, { map: i % 2 === 0 ? 'hotel' : 'back-office' });
    expect(r).toHaveLength(LIMITE_RASTRO);
    expect(r.at(-1)).toEqual({ map: 'back-office' });
    r = empujar(empujar(empujar([], { map: 'a' }), { map: 'b' }), { map: 'a' });
    expect(r).toEqual([{ map: 'a' }, { map: 'b' }, { map: 'a' }]);
  });

  it('entries that no longer exist are skipped, never shown', () => {
    const r: Rastro = [{ map: 'hotel' }, { map: 'back-office' }, { process: 'billing' }];
    const borrados = new Set(['back-office', 'billing']);
    const existe = (p: Paso): boolean => !borrados.has('map' in p ? p.map : p.process);
    expect(vigentes(r, existe)).toEqual([{ map: 'hotel' }]);
    expect(cima(r, existe)).toEqual({ paso: { map: 'hotel' }, resto: [] });
    expect(cima(r, () => false)).toBeUndefined();
    // Nothing gone: the same array.
    expect(vigentes(r, todo)).toBe(r);
  });

  it('ids named like Object.prototype members are plain entries', () => {
    const r = empujar(empujar([], { map: 'constructor' }), { process: '__proto__' });
    expect(cima(r, todo)!.paso).toEqual({ process: '__proto__' });
    expect(cima(r, (p) => 'map' in p)!.paso).toEqual({ map: 'constructor' });
  });
});
