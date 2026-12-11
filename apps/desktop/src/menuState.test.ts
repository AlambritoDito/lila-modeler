/**
 * `parseMenuState` (#797, RM-02 § 15.2 item 12): the payload of `lila:setMenuState` is exactly the
 * five booleans of `MenuState`; anything else leaves the native menu as it was (`main.ts` returns
 * before rebuilding it).
 */
import { describe, expect, it } from 'vitest';
import { parseMenuState } from './menuState.js';

const BUENO = { catalog: true, loose: false, undoCatalog: true, map: true, maps: false };

describe('parseMenuState', () => {
  it('accepts the five booleans and hands back a fresh object with only them', () => {
    const estado = parseMenuState(BUENO);
    expect(estado).toEqual(BUENO);
    expect(estado).not.toBe(BUENO);
    for (const map of [false, true]) for (const maps of [false, true]) expect(parseMenuState({ ...BUENO, map, maps })).toEqual({ ...BUENO, map, maps });
  });

  it('refuses a payload with an extra member (new: the handler used to ignore extras)', () => {
    expect(parseMenuState({ ...BUENO, extra: true })).toBeNull();
    expect(parseMenuState({ ...BUENO, constructor: true })).toBeNull();
    expect(parseMenuState(JSON.parse('{"catalog":true,"loose":false,"undoCatalog":true,"map":true,"maps":false,"__proto__":true}'))).toBeNull();
  });

  it('refuses a missing member: the three-boolean payload of #742 included', () => {
    expect(parseMenuState({ catalog: true, loose: false, undoCatalog: false })).toBeNull();
    for (const k of Object.keys(BUENO)) {
      const { [k]: _, ...resto } = BUENO as Record<string, boolean>;
      expect(parseMenuState(resto), k).toBeNull();
    }
    // A member that is only inherited is missing too.
    expect(parseMenuState(Object.assign(Object.create({ maps: false }), { catalog: true, loose: false, undoCatalog: true, map: true, x: 1 }))).toBeNull();
  });

  it('refuses a non-boolean member and anything that is not a plain object', () => {
    for (const k of Object.keys(BUENO)) {
      for (const v of [0, 1, 'true', null, undefined, {}]) expect(parseMenuState({ ...BUENO, [k]: v }), `${k}: ${String(v)}`).toBeNull();
    }
    for (const v of [null, undefined, true, 1, 'state', [], [true, false, true, true, false]]) expect(parseMenuState(v), String(v)).toBeNull();
  });
});
