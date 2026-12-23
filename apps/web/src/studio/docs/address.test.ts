import { describe, expect, it } from 'vitest';
import { CATALOG_TYPES } from '@lila-modeler/engine/project';
import type { Address, Ref, Selection } from '../contracts';
import { addressOf, exists, hashOf, nameOf, selectionOf } from './address';
import { fake } from './fake.fixture';

const ids = ['check-in', 'constructor', '__proto__', 'toString', 'a%b', 'a?b', 'a&b=c', 'a#b', 'node:x', 'año ñ 日本 😀', '.', '..', '%2F', 'list'];
const select = (ref: Ref): Selection => ({ primary: ref, items: [ref] });

describe('addresses (#1103)', () => {
  it('reads back one of each kind, each of the twelve types and any id', () => {
    const all: Address[] = [
      ...ids.flatMap((id): Address[] => [
        { doc: 'process', process: id, facet: 'diagram' }, { doc: 'process', process: id, facet: 'text' },
        { doc: 'process', process: id, facet: 'card' }, { doc: 'results', process: id },
        { doc: 'map', map: id, facet: 'canvas' }, { doc: 'map', map: id, facet: 'list' },
        ...CATALOG_TYPES.map((type): Address => ({ doc: 'object', type, id })),
      ]),
      ...[...CATALOG_TYPES, 'process' as const].map((type): Address => ({ doc: 'list', type })),
      ...(['home', 'elements', 'raci', 'process-tree', 'org', 'register', 'heatmap', 'risk-control', 'import'] as const)
        .map((view): Address => ({ doc: 'view', view })),
    ];
    expect(CATALOG_TYPES).toHaveLength(12);
    for (const a of all) {
      expect(addressOf(hashOf(a)), hashOf(a)).toEqual(a);
      // What a browser does to a fragment on the way through a URL.
      expect(addressOf(new URL(`http://x/app/?editor${hashOf(a)}`).hash), hashOf(a)).toEqual(a);
    }
  });

  it('writes them as the design does', () => {
    expect(hashOf({ doc: 'view', view: 'home' })).toBe('#/');
    expect(hashOf({ doc: 'object', type: 'risk-scale', id: 'scale-1' })).toBe('#/risk-scale/scale-1');
    expect(hashOf({ doc: 'process', process: 'check-in', facet: 'diagram' }, select({ kind: 'element', process: 'check-in', id: 'Task_Pay' })))
      .toBe('#/process/check-in?sel=Task_Pay');
    expect(hashOf({ doc: 'map', map: 'hotel', facet: 'canvas' }, select({ kind: 'map-node', map: 'hotel', id: 'n-1' })))
      .toBe('#/map/hotel?sel=node:n-1');
    // Something of another diagram is not written.
    expect(hashOf({ doc: 'process', process: 'check-in', facet: 'diagram' }, select({ kind: 'element', process: 'billing', id: 'T' })))
      .toBe('#/process/check-in');
  });

  it('keeps any selected id through ?sel', () => {
    for (const id of ids.filter((x) => x !== '%2F').concat('x?sel=y')) {
      const p: Address = { doc: 'process', process: 'p', facet: 'diagram' };
      const element = select({ kind: 'element', process: 'p', id });
      expect(selectionOf(hashOf(p, element), p), id).toEqual(element);
      expect(addressOf(hashOf(p, element))).toEqual(p);
      const m: Address = { doc: 'map', map: 'm', facet: 'list' };
      const node = select({ kind: 'map-node', map: 'm', id });
      expect(selectionOf(hashOf(m, node), m), id).toEqual(node);
    }
    for (const hash of ['#/process/p?sel=%E0%A4%A', '#/process/p?sel=', '#/process/p?sel=a%2Fb', '#/process/p']) {
      expect(selectionOf(hash, { doc: 'process', process: 'p', facet: 'diagram' })).toEqual({ primary: null, items: [] });
    }
  });

  it('gives null, and never throws, for what names nothing', () => {
    const project = fake(['check-in']);
    for (const hash of ['', '#', 'x', '#/process', '#/process/', '#/process/constructor', '#/process/check-in/nothing',
      '#/view/nothing', '#/view/constructor', '#/planet/x', '#/constructor/x', '#/__proto__/x', '#/list/planet', '#/role',
      '#/role/nobody', '#/map/nowhere', '#/results/nothing', '#/process/a%2Fb', '#/process/%E0%A4%A', '%E0%A4%A', '#/%E0%A4%A',
      `#/process/${'a'.repeat(10_000)}`, 'a'.repeat(10_000)]) {
      expect(addressOf(hash, project), hash.slice(0, 40)).toBeNull();
    }
    expect(() => hashOf({ doc: 'process', process: '\ud800', facet: 'diagram' })).not.toThrow();
  });

  it('knows what a project has, by its name', () => {
    const project = fake(['check-in']);
    for (const hash of ['#/process/check-in', '#/results/check-in', '#/map/hotel', '#/role/constructor', '#/list/kpi', '#/view/raci']) {
      expect(exists(addressOf(hash)!, project), hash).toBe(true);
    }
    expect(nameOf({ doc: 'process', process: 'check-in', facet: 'card' }, project)).toBe('Check-in');
    expect(nameOf({ doc: 'object', type: 'role', id: 'constructor' }, project)).toBe('Receptionist');
    expect(nameOf({ doc: 'process', process: '__proto__', facet: 'card' }, project)).toBe('__proto__');
  });
});
