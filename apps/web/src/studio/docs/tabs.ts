// The tabs of the centre, in two halves (#1103, design 4.2 rule 7). Pure.
import type { Address } from '../contracts';
import { hashOf, HOME } from './address';

export type HalfIndex = 0 | 1;
export interface Half { readonly tabs: readonly Address[]; readonly current: number }
/** Half 1 without tabs: the centre is not split. Half 0 always has one. */
export interface Tabs { readonly halves: readonly [Half, Half]; readonly active: HalfIndex }

export type TabsAction =
  /** `beside`: in the other half. `half` and `beside` absent: the half in use. */
  | { readonly type: 'open'; readonly address: Address; readonly half?: HalfIndex; readonly beside?: boolean }
  | { readonly type: 'show' | 'close'; readonly half: HalfIndex; readonly index: number }
  | { readonly type: 'focus'; readonly half: HalfIndex }
  | { readonly type: 'drop'; readonly gone: (address: Address) => boolean };

const NONE: Half = { tabs: [], current: 0 };
export const START: Tabs = { halves: [{ tabs: [HOME], current: 0 }, NONE], active: 0 };

/** The document a tab shows: the same one for every facet of a process or a map. */
export function docKey(address: Address): string {
  if (address.doc === 'process') return hashOf({ ...address, facet: 'diagram' });
  if (address.doc === 'map') return hashOf({ ...address, facet: 'canvas' });
  return hashOf(address);
}

/** A modeler or a canvas has one place: these are never in both halves. */
const drawn = (a: Address): boolean => (a.doc === 'process' && a.facet === 'diagram') || (a.doc === 'map' && a.facet === 'canvas');

export function shown(tabs: Tabs, half: HalfIndex = tabs.active): Address | undefined {
  return tabs.halves[half].tabs[tabs.halves[half].current];
}

function without(half: Half, index: number): Half {
  const tabs = half.tabs.filter((_, i) => i !== index);
  return { tabs, current: Math.max(0, Math.min(tabs.length - 1, index < half.current ? half.current - 1 : half.current)) };
}

function settle(first: Half, second: Half, active: HalfIndex): Tabs {
  if (first.tabs.length === 0) {
    return { halves: [second.tabs.length > 0 ? second : START.halves[0], NONE], active: 0 };
  }
  return { halves: [first, second], active: second.tabs.length > 0 ? active : 0 };
}

export function reduce(state: Tabs, action: TabsAction): Tabs {
  const halves: [Half, Half] = [state.halves[0], state.halves[1]];
  switch (action.type) {
    case 'focus':
      return halves[action.half].tabs.length > 0 ? { halves, active: action.half } : state;
    case 'show':
      if (halves[action.half].tabs[action.index] === undefined) return state;
      halves[action.half] = { ...halves[action.half], current: action.index };
      return { halves, active: action.half };
    case 'close':
      if (halves[action.half].tabs[action.index] === undefined) return state;
      halves[action.half] = without(halves[action.half], action.index);
      return settle(...halves, state.active);
    case 'drop': {
      for (const h of [0, 1] as const) {
        for (let i = halves[h].tabs.length - 1; i >= 0; i--) {
          if (action.gone(halves[h].tabs[i]!)) halves[h] = without(halves[h], i);
        }
      }
      return settle(...halves, state.active);
    }
    case 'open': {
      const { address } = action;
      const key = docKey(address);
      const split = halves[1].tabs.length > 0;
      let target: HalfIndex = action.beside ? (split && state.active === 1 ? 0 : 1) : (action.half ?? state.active);
      const other: HalfIndex = target === 0 ? 1 : 0;
      const there = drawn(address) ? halves[other].tabs.findIndex((t) => drawn(t) && docKey(t) === key) : -1;
      // Shown beside, it moves; opened any other way, it is shown where it already is.
      if (there >= 0 && action.beside) halves[other] = without(halves[other], there);
      else if (there >= 0) target = other;
      const half = halves[target];
      const at = half.tabs.findIndex((t) => docKey(t) === key);
      halves[target] = at >= 0
        ? { tabs: half.tabs.map((t, i) => (i === at ? address : t)), current: at }
        : {
          tabs: [...half.tabs.slice(0, half.current + 1), address, ...half.tabs.slice(half.current + 1)],
          current: half.tabs.length === 0 ? 0 : half.current + 1,
        };
      return settle(...halves, target);
    }
  }
}
