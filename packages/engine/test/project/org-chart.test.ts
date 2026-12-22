import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { orgChart, roleHolders, unitTree, type CatalogObject, type OrgPosition, type OrgUnitNode, type UnitNode } from '../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, FINANCE, RECEPTIONIST, SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import { FRONT_OFFICE_MANAGER, HOTEL_ORG_CATALOG } from './fixtures/hotel-org.js';

const names = (list: readonly CatalogObject[]): string[] => list.map((o) => o.name);
const position = (p: OrgPosition) => ({
  name: p.position.name,
  head: p.head,
  roles: names(p.roles),
  unresolved: p.unresolvedRoles,
  persons: names(p.persons),
  reportsTo: p.reportsTo,
});
const unit = (n: OrgUnitNode): unknown => ({
  unit: n.unit.name,
  positions: n.positions.map(position),
  children: n.children.map(unit),
  ...(n.cycle ? { cycle: true } : {}),
});
const row = (name: string, roles: string[], persons: string[], reportsTo: string[] = [], head = false) => ({
  name, head, roles, unresolved: [], persons, reportsTo,
});
const object = (type: string, id: string, fields: Record<string, unknown> = {}, name = id): CatalogObject => ({ type, id, name, revision: 1, ...fields });
const all = (nodes: readonly OrgUnitNode[]): OrgPosition[] => nodes.flatMap((n) => [...n.positions, ...all(n.children)]);
const reporting = (catalog: readonly CatalogObject[]) => {
  const chart = orgChart(catalog);
  return Object.fromEntries([...all(chart.units), ...chart.unplacedPositions].map((p) => [p.position.id, p.reportsTo]));
};

describe('orgChart (#784)', () => {
  it('places positions, roles, persons and reporting lines of the hotel', () => {
    const chart = orgChart(HOTEL_ORG_CATALOG);
    const manager = [FRONT_OFFICE_MANAGER];
    expect(chart.units.map(unit)).toEqual([
      { unit: 'Finance', positions: [row('Cashier', ['Billing clerk'], ['Chen Wei'])], children: [] },
      {
        unit: 'Operations',
        positions: [],
        children: [
          {
            unit: 'Front office',
            positions: [row('Front office manager', ['Shift supervisor'], ['Ana Rivera'], [], true)],
            children: [
              {
                unit: 'Reception desk',
                positions: [
                  row('Receptionist (day)', ['Receptionist'], ['Ben Carter', 'Dana Kowal'], manager),
                  row('Receptionist (night)', ['Auditor', 'Receptionist'], ['Chen Wei'], manager),
                ],
                children: [],
              },
            ],
          },
        ],
      },
    ]);
    expect(chart.unplacedPositions.map(position)).toEqual([row('Concierge', [], [])]);
    expect(names(chart.unplacedPersons)).toEqual(['Emil Lopez']);
  });

  it('walks a parentRef cycle once, although the tree is broken at Loop A', () => {
    const chart = orgChart([
      ...HOTEL_ORG_CATALOG,
      object('unit', 'unit-h9cyc1ex0000', { parentRef: 'unit-h9cyc1ey0000' }, 'Loop A'),
      object('unit', 'unit-h9cyc1ey0000', { parentRef: 'unit-h9cyc1ex0000' }, 'Loop B'),
      object('position', 'position-h9l00pp0s000', { unitRef: 'unit-h9cyc1ex0000' }, 'Loop clerk'),
      object('position', 'position-h9l00ph3ad00', { unitRef: 'unit-h9cyc1ey0000', head: true }, 'Loop lead'),
    ]);
    expect(unit(chart.units.find((n) => n.unit.name === 'Loop A')!)).toEqual({
      unit: 'Loop A',
      cycle: true,
      positions: [row('Loop clerk', [], [], ['position-h9l00ph3ad00'])],
      children: [{ unit: 'Loop B', positions: [row('Loop lead', [], [], [], true)], children: [] }],
    });
  });

  it('reports to the nearest heads; a head never to its own unit', () => {
    const catalog = [
      object('unit', 'self', { parentRef: 'self' }),
      object('unit', 'a', { parentRef: 'b' }),
      object('unit', 'b', { parentRef: 'a' }),
      object('unit', 'top'),
      object('unit', 'mid', { parentRef: 'top' }),
      object('unit', 'low', { parentRef: 'mid' }),
      object('position', 'self-head', { unitRef: 'self', head: true }),
      object('position', 'self-staff', { unitRef: 'self' }),
      object('position', 'loop-head', { unitRef: 'a', head: true }),
      object('position', 'loop-staff', { unitRef: 'b' }),
      object('position', 'boss-2', { unitRef: 'top', head: true }, 'Zed'),
      object('position', 'boss-1', { unitRef: 'top', head: true }, 'Amy'),
      object('position', 'low-staff', { unitRef: 'low' }),
      object('position', 'low-head', { unitRef: 'low', head: true }),
      object('position', 'nowhere', { unitRef: 'ghost', head: true }),
    ];
    expect(reporting(catalog)).toEqual({
      'self-head': [],
      'self-staff': ['self-head'],
      'loop-head': [],
      'loop-staff': ['loop-head'],
      'boss-1': [],
      'boss-2': [],
      'low-head': ['boss-1', 'boss-2'],
      'low-staff': ['low-head'],
      nowhere: [],
    });
  });

  it('keeps unresolved roles and reads only the text fields of a read-only object', () => {
    const chart = orgChart([
      object('role', 'constructor'),
      object('position', 'p', { roleRefs: ['role-h0gh0st0000r', 7, 'constructor', 'role-h0gh0st0000r'], unitRef: 3, head: 'yes' }),
      object('position', 'q', { roleRefs: 'constructor' }),
      object('person', 'n', { positionRefs: [null, 'p', 'p'] }),
      object('person', 'm', { positionRefs: 'p' }),
      object('risk', 'p'),
    ]);
    expect(chart.unplacedPositions.map(position)).toEqual([
      { ...row('p', ['constructor'], ['n']), unresolved: ['role-h0gh0st0000r'] },
      row('q', [], []),
    ]);
    expect(names(chart.unplacedPersons)).toEqual(['m']);
  });

  it('takes each repeated id once', () => {
    const twice = [...HOTEL_ORG_CATALOG, ...HOTEL_ORG_CATALOG];
    expect(orgChart(twice)).toEqual(orgChart(HOTEL_ORG_CATALOG));
    expect(roleHolders(twice, RECEPTIONIST)).toEqual(roleHolders(HOTEL_ORG_CATALOG, RECEPTIONIST));
  });

  it('is the skeleton of unitTree without positions and persons, and deterministic', () => {
    const catalog = HOTEL_ORG_CATALOG.filter((o) => o.type !== 'position' && o.type !== 'person');
    const skeleton = (nodes: readonly UnitNode[]): unknown[] => nodes.map((n) => ({ ...n, children: skeleton(n.children), positions: [] }));
    expect(orgChart(catalog).units).toEqual(skeleton(unitTree(catalog)));
    expect(orgChart(catalog).units.map((n) => n.unit.id)).toContain(FINANCE);
    expect(orgChart(HOTEL_ORG_CATALOG)).toEqual(orgChart(HOTEL_ORG_CATALOG));
  });

  it('imports nothing from node', () => {
    expect(readFileSync(new URL('../../src/project/org-chart.ts', import.meta.url), 'utf8')).not.toContain("'node:");
  });
});

// Sizes at and near the archive bound (65,535 entries). The limit only catches a return to the
// quadratic or recursive walk, so it is far above the real time and does not flake under load.
describe('orgChart on large catalogs (#784)', () => {
  const id = (i: number): string => `unit-${String(i).padStart(6, '0')}`;
  const units = (count: number, chain: boolean): CatalogObject[] =>
    Array.from({ length: count }, (_, i) => object('unit', id(i), chain && i > 0 ? { parentRef: id(i - 1) } : {}));
  /** Units reached down first children, without recursion. */
  const depth = (nodes: readonly OrgUnitNode[]): number => {
    let count = 0;
    for (let at = nodes[0]; at !== undefined; at = at.children[0]) count += 1;
    return count;
  };

  it.each([3000, 65_000])('walks a chain of %i units', (count) => {
    const chart = orgChart([
      ...units(count, true),
      object('position', 'boss', { unitRef: id(0), head: true }),
      object('position', 'clerk', { unitRef: id(count - 1) }),
    ]);
    expect(chart.units).toHaveLength(1);
    expect(depth(chart.units)).toBe(count);
    let at = chart.units[0]!;
    while (at.children.length > 0) at = at.children[0]!;
    expect(at.positions.map((p) => p.reportsTo)).toEqual([['boss']]);
  }, 60_000);

  it('lists 65,000 flat units', () => {
    expect(orgChart(units(65_000, false)).units).toHaveLength(65_000);
  }, 60_000);
});

describe('roleHolders (#784)', () => {
  const holders = (id: string) => {
    const { positions, persons } = roleHolders(HOTEL_ORG_CATALOG, id);
    return [names(positions), names(persons)];
  };

  it('derives positions and persons behind a role', () => {
    expect(holders(RECEPTIONIST)).toEqual([['Receptionist (day)', 'Receptionist (night)'], ['Ben Carter', 'Chen Wei', 'Dana Kowal']]);
    expect(holders(AUDITOR)).toEqual([['Receptionist (night)'], ['Chen Wei']]);
    expect(holders(SHIFT_SUPERVISOR)).toEqual([['Front office manager'], ['Ana Rivera']]);
    expect(holders(BILLING_CLERK)).toEqual([['Cashier'], ['Chen Wei']]);
  });

  it('gives empty lists for an id that is no role', () => {
    for (const id of ['constructor', 'toString', '__proto__', FINANCE]) expect(holders(id)).toEqual([[], []]);
  });
});
