/** `role.poolLinks` (#96, RM-03 § 7, § 8, § 11) on the "Hotel pools" fixture. */
import { describe, expect, test } from 'vitest';

import {
  applyCatalogBatch,
  CatalogError,
  createCatalogObject,
  decodeLila,
  encodeLila,
  getCatalogObject,
  isCurrentRun,
  isEditableCatalogObject,
  lintCatalog,
  processesOf,
  processResourcePools,
  rolePools,
  storedRun,
  updateCatalogObject,
  usageIndex,
  withoutPoolLinksTo,
  withStoredRun,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { resolveExtends, ResourceSchema } from '../../src/scenario.js';
import { CHECK_IN, HOTEL_POOLS_CATALOG, hotelPoolsRepository, MISSING_PROCESS } from './fixtures/hotel-pools.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, RECEPTIONIST, SHIFT_SUPERVISOR } from './fixtures/hotel.js';

const link = (pool: string, process = CHECK_IN) => ({ process, pool });
const role = (document: ProjectDocument, id: string): CatalogObject => getCatalogObject(document, { id, type: 'role' });
const reason = (work: () => unknown): unknown => {
  try {
    work();
  } catch (error) {
    if (error instanceof CatalogError) return error.problem;
    throw error;
  }
  return null;
};
const withAuditor = (poolLinks: unknown): ProjectDocument =>
  hotelPoolsRepository(HOTEL_POOLS_CATALOG.map((o) => (o.id === AUDITOR ? { ...o, poolLinks } : o)));

describe('writing role.poolLinks', () => {
  const plain = hotelPoolsRepository(HOTEL_CATALOG);
  const write = (poolLinks: unknown, document = plain, baseRevision = 1) =>
    updateCatalogObject(document, { id: RECEPTIONIST, baseRevision, poolLinks });

  test('sets the field after unitRef, and an empty list or null removes it', () => {
    const set = write([link('receptionist')]);
    expect(set.object).toMatchObject({ revision: 2, poolLinks: [link('receptionist')] });
    expect(Object.keys(set.object)).toEqual(['type', 'id', 'name', 'revision', 'unitRef', 'poolLinks']);
    for (const empty of [[], null]) {
      const cleared = write(empty, set.document, 2);
      expect(cleared.changed).toBe(true);
      expect(Object.hasOwn(cleared.object, 'poolLinks')).toBe(false);
    }
  });

  test('refuses a repeated pair, a missing process and a bad entry; accepts a pool no scenario has', () => {
    expect(reason(() => write([link('a'), link('a')]))).toMatchObject({ reason: 'duplicate-reference', field: 'poolLinks' });
    expect(reason(() => write([link('a', MISSING_PROCESS)]))).toMatchObject({ reason: 'no-reference', type: 'process', id: MISSING_PROCESS });
    for (const bad of [[link('')], [{ process: CHECK_IN }], ['a'], 'a']) expect(reason(() => write(bad))).toMatchObject({ reason: 'invalid' });
    expect(write([link('supervisor')]).changed).toBe(true);
    expect(() => createCatalogObject(plain, { type: 'role', name: 'X', poolLinks: [link('a', MISSING_PROCESS)] })).toThrow(/matches no process/);
    const batch = applyCatalogBatch(plain, [
      { sheet: 'role', row: 2, action: 'update', type: 'role', id: RECEPTIONIST, baseRevision: 1, fields: ['poolLinks'], changes: { poolLinks: [link('a', MISSING_PROCESS)] } },
    ]);
    expect(batch.refused).toMatchObject([{ column: 'poolLinks', reason: 'no-reference' }]);
  });

  test('a stored pair keeps the members this build does not know', () => {
    const noted = { ...link('cashier'), note: 'hand-written' };
    const grown = updateCatalogObject(withAuditor([noted]), { id: AUDITOR, baseRevision: 1, poolLinks: [link('cashier'), link('a')] });
    expect(grown.object.poolLinks).toEqual([noted, link('a')]);
    expect(updateCatalogObject(withAuditor([noted]), { id: AUDITOR, baseRevision: 1, poolLinks: [link('cashier')] }).changed).toBe(false);
  });

  test('only added pairs are checked: a list with a missing process can grow', () => {
    const stored = [link('auditor', MISSING_PROCESS)];
    const grown = updateCatalogObject(hotelPoolsRepository(), { id: AUDITOR, baseRevision: 1, poolLinks: [...stored, link('cashier')] });
    expect(grown.object.poolLinks).toEqual([...stored, link('cashier')]);
  });

  test('a malformed value loads editable, is warned about, survives a rename and is replaced whole', async () => {
    const read = decodeLila(encodeLila(withAuditor('auditor')));
    expect(read.problems ?? []).toEqual([]);
    expect(isEditableCatalogObject(role(read, AUDITOR))).toBe(true);
    expect((await lintCatalog(read)).filter((w) => 'object' in w && w.object === `role/${AUDITOR}`).map((w) => w.message)).toEqual([
      `role/${AUDITOR}: poolLinks is not a list of { "process", "pool" } pairs without repeats; it is kept as it is.`,
    ]);
    const renamed = updateCatalogObject(read, { id: AUDITOR, baseRevision: 1, name: 'Night auditor' });
    expect(renamed.object.poolLinks).toBe('auditor');
    expect(updateCatalogObject(renamed.document, { id: AUDITOR, baseRevision: 2, poolLinks: [link('cashier')] }).object.poolLinks).toEqual([link('cashier')]);
  });

  test('a link write leaves scenarios, revisions, the model and a stored run as they were', async () => {
    const scenario = hotelPoolsRepository().scenarios['as-is.scenario.json']!;
    const run = storedRun({
      scenarioName: 'as-is.scenario.json',
      modelRevision: 1,
      scenarioRevision: 1,
      engineVersion: 'test',
      result: {} as never,
      inputs: { modelXml: plain.model.xml, scenario },
    });
    const before = withStoredRun(plain, 'check-in', run);
    const after = write([link('receptionist')], before).document;
    expect(after.scenarios).toBe(before.scenarios);
    expect(after.scenarioRevisions).toBe(before.scenarioRevisions);
    expect(after.model).toBe(before.model);
    expect(isCurrentRun(after.runs[0]!, after.model.revision, after.scenarioRevisions)).toBe(true);
  });
});

describe('reading the links', () => {
  const document = hotelPoolsRepository();

  test('the usage index lists every link in catalog order, resolved or not', async () => {
    const use = (id: string, pool: string, resolved: boolean, process = CHECK_IN) => ({ role: id, process, pool, resolved });
    expect((await usageIndex(document)).poolLinks).toEqual([
      use(RECEPTIONIST, 'receptionist', true),
      use(SHIFT_SUPERVISOR, 'supervisor', false),
      use(BILLING_CLERK, 'cashier', true),
      use(BILLING_CLERK, 'constructor', false),
      use(AUDITOR, 'auditor', false, MISSING_PROCESS),
    ]);
    const prototype = withAuditor([link('toString'), link('__proto__')]);
    expect((await usageIndex(prototype)).poolLinks.slice(-2).map((l) => l.resolved)).toEqual([false, false]);
  });

  test('a pool only the parent of a scenario declares resolves; a broken extends has none', async () => {
    const scenarios = { ...document.scenarios, 'loop.scenario.json': { version: 1, name: 'Loop', extends: 'loop.scenario.json' }, 'lost.scenario.json': { version: 1, name: 'Lost', extends: 'gone.scenario.json' } };
    const pools = processResourcePools({ ...document, scenarios }, CHECK_IN);
    const both = [{ pool: 'receptionist', name: 'Receptionists' }, { pool: 'cashier', name: 'Cashier desk' }];
    expect(pools).toEqual([
      { scenario: 'as-is.scenario.json', pools: both },
      { scenario: 'loop.scenario.json', pools: [] },
      { scenario: 'lost.scenario.json', pools: [] },
      { scenario: 'to-be.scenario.json', pools: both },
    ]);
  });

  test('lint: the three W-ENLACE-POOL texts after the warnings of today, in both languages', async () => {
    const warnings = await lintCatalog(document);
    expect(warnings.slice(0, -3)).toEqual(await lintCatalog(hotelPoolsRepository(HOTEL_CATALOG)));
    expect(warnings.slice(-3).map((w) => w.message)).toEqual([
      `role/${SHIFT_SUPERVISOR}: no scenario of process ${CHECK_IN} has a resource "supervisor"; the link is kept as it is.`,
      `role/${BILLING_CLERK}: no scenario of process ${CHECK_IN} has a resource "constructor"; the link is kept as it is.`,
      `role/${AUDITOR}: the resource pool link "auditor" names process ${MISSING_PROCESS}, which is not in the repository; it is kept as it is.`,
    ]);
    expect((await lintCatalog(document, undefined, { locale: 'es' })).slice(-3).map((w) => w.message)).toEqual([
      `role/${SHIFT_SUPERVISOR}: ningún escenario del proceso ${CHECK_IN} tiene un recurso "supervisor"; el vínculo se conserva tal cual.`,
      `role/${BILLING_CLERK}: ningún escenario del proceso ${CHECK_IN} tiene un recurso "constructor"; el vínculo se conserva tal cual.`,
      `role/${AUDITOR}: el vínculo con el pool de recursos "auditor" nombra el proceso ${MISSING_PROCESS}, que no está en el repositorio; se conserva tal cual.`,
    ]);
  });

  test('rolePools: the pool as each scenario resolves it', () => {
    const resource = (capacity: number) => ({ name: 'Receptionists', type: 'role', capacity, costPerHour: 18, fixedCost: 0 });
    const receptionists = [
      { scenario: 'as-is.scenario.json', resource: resource(2) },
      { scenario: 'to-be.scenario.json', resource: resource(3) },
    ];
    expect(rolePools(document, RECEPTIONIST)).toEqual([{ ...link('receptionist'), scenarios: receptionists }]);
    expect(rolePools(document, SHIFT_SUPERVISOR)[0]!.scenarios).toEqual([{ scenario: 'as-is.scenario.json' }, { scenario: 'to-be.scenario.json' }]);
    expect(rolePools(document, 'constructor')).toEqual([]);
    const night = hotelPoolsRepository([...HOTEL_POOLS_CATALOG, { type: 'role', id: 'constructor', name: 'Night auditor', revision: 1, poolLinks: [link('receptionist')] }]);
    expect(rolePools(night, 'constructor')[0]!.scenarios).toEqual(receptionists);
  });

  test('resolves what resolveExtends resolves, on random scenario sets', async () => {
    let seed = 96;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const pick = <T>(values: readonly T[]): T => values[random(values.length)]!;
    const keys = ['a', 'b', 'c', 'constructor', '__proto__', 'toString'];
    const fields = ['name', 'type', 'capacity', 'capacity', 'costPerHour', 'calendar', 'priority', 'extra', 'constructor'];
    // A `__proto__` key refuses its whole file (#802), so it is drawn rarely or too little resolves.
    const poolKeys = [...Array.from({ length: 5 }, () => keys.filter((k) => k !== '__proto__')).flat(), '__proto__'];
    const values = [null, 1, 2, 'role', 'x', -1, [{ calendar: 'c', capacity: 1 }], [], { y: null }];
    const record = (names: readonly string[], value: () => unknown): Record<string, unknown> =>
      Object.fromEntries(Array.from({ length: random(4) }, () => [pick(names), value()]));
    const resources = (): unknown =>
      random(10) === 0 ? pick([null, 3, []]) : record(poolKeys, () => (random(6) === 0 ? pick([null, 4, []]) : { ...(random(2) ? { capacity: 1 } : {}), ...record(fields, () => pick(values)) }));
    let listed = 0;
    for (let round = 0; round < 1500; round++) {
      const count = 1 + random(7);
      const scenarios = Object.fromEntries(
        Array.from({ length: count }, (_, i) => {
          const parent = random(8) === 0 ? pick([null, 7, 'gone.scenario.json', `s${random(count)}.scenario.json`]) : i > 0 && random(5) > 0 ? pick(['', './']) + `s${random(i)}.scenario.json` : undefined;
          return [`s${i}.scenario.json`, { ...(parent === undefined ? {} : { extends: parent }), ...(random(4) === 0 ? {} : { resources: resources() }) }];
        }),
      );
      const expected = Object.keys(scenarios).map((scenario) => {
        let resolved: Record<string, unknown> = {};
        try {
          resolved = resolveExtends(scenario, (path) => {
            if (!Object.hasOwn(scenarios, path)) throw new Error(path);
            return scenarios[path];
          });
        } catch {
          // A cycle or a missing parent: no pools.
        }
        const own = resolved['resources'];
        const entries = typeof own === 'object' && own !== null && !Array.isArray(own) ? Object.entries(own) : [];
        const valid = entries.flatMap(([pool, raw]) => {
          const parsed = ResourceSchema.safeParse(raw);
          if (!parsed.success) return [];
          const { priority: _priority, preempt: _preempt, ...resource } = parsed.data;
          return [[pool, resource] as const];
        });
        return { scenario, valid: new Map(valid) };
      });
      const poolLinks = keys.map((pool) => link(pool));
      const random_ = { ...document, scenarios, catalog: HOTEL_POOLS_CATALOG.map((o) => (o.id === AUDITOR ? { ...o, poolLinks } : o)) };
      const context = JSON.stringify(scenarios);
      listed += expected.reduce((sum, e) => sum + e.valid.size, 0);
      expect((await usageIndex(random_)).poolLinks.slice(-keys.length).map((l) => l.resolved), context).toEqual(keys.map((pool) => expected.some((e) => e.valid.has(pool))));
      expect(
        processResourcePools(random_, CHECK_IN).map((s) => [s.scenario, s.pools.map((p) => [p.pool, p.name]).sort()]),
        context,
      ).toEqual(expected.map((e) => [e.scenario, [...e.valid].map(([pool, r]) => [pool, r.name]).sort()]));
      expect(rolePools(random_, AUDITOR).map((l) => l.scenarios), context).toEqual(
        keys.map((pool) => expected.map(({ scenario, valid }) => ({ scenario, ...(valid.has(pool) ? { resource: valid.get(pool) } : {}) }))),
      );
    }
    // The generator must reach valid pools often, or the comparison says little.
    expect(listed).toBeGreaterThan(1000);
  }, 60_000);
});

describe('large inputs stay bounded', () => {
  const document = hotelPoolsRepository();
  const many = <T>(n: number, entry: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => entry(i));
  const files = (n: number, scenario: (i: number) => object) => Object.fromEntries(many(n, (i) => [`s${i}.scenario.json`, scenario(i)]));
  const within = async <T>(work: () => T | Promise<T>): Promise<T> => {
    const start = performance.now();
    const result = await work();
    // Each takes well under a second here; the limit is the contract's, generous under load.
    expect(performance.now() - start).toBeLessThan(5000);
    return result;
  };

  test('many children of one large scenario are not copies of it', async () => {
    const x = Object.fromEntries(many(40_000, (i) => [`k${i}`, {}]));
    const scenarios = {
      ...files(2000, () => ({ extends: 'root.scenario.json' })),
      'root.scenario.json': { resources: { ok: { capacity: 1 }, bad: { capacity: 1, x } } },
    };
    const links = [link('ok'), link('bad')];
    const large = { ...withAuditor(links), scenarios };
    expect((await within(() => usageIndex(large))).poolLinks.slice(-2).map((l) => l.resolved)).toEqual([true, false]);
    await within(() => lintCatalog(large));
    expect((await within(() => processResourcePools(large, CHECK_IN))).at(-1)!.pools).toEqual([{ pool: 'ok' }]);
    await within(() => rolePools(large, AUDITOR));
  }, 30_000);

  test('5,000 links × 5,000 scenarios: what is not listed says so, and no link is called missing', async () => {
    const links = many(5000, (i) => link(`p${i}`));
    const large = { ...withAuditor(links), scenarios: files(5000, (i) => ({ ...(i === 0 ? {} : { extends: `s${i - 1}.scenario.json` }), resources: { [`p${i}`]: { capacity: 1 } } })) };
    expect((await within(() => usageIndex(large))).poolLinks.slice(-5000).every((l) => l.resolved)).toBe(true);
    const pools = await within(() => rolePools(large, AUDITOR));
    expect(pools.filter((p) => p.truncated === undefined).map((p) => p.scenarios.length)).toEqual(many(20, () => 5000));
    expect(pools.at(-1)).toEqual({ ...link('p4999'), scenarios: [], truncated: true });
    const listed = await within(() => processResourcePools(large, CHECK_IN));
    expect(listed).toHaveLength(5000);
    expect(listed.find((s) => s.scenario === 's0.scenario.json')).toEqual({ scenario: 's0.scenario.json', pools: [{ pool: 'p0' }] });
    expect(listed.some((s) => s.truncated === true)).toBe(true);
    expect(listed.reduce((sum, s) => sum + s.pools.length, 0)).toBeLessThanOrEqual(100_000);
  }, 60_000);
});

describe('withoutPoolLinksTo', () => {
  test('removes the links naming the process, one revision up, and nothing else', () => {
    const document = hotelPoolsRepository();
    const { document: after, updated } = withoutPoolLinksTo(document, CHECK_IN);
    expect(updated).toEqual([`role/${RECEPTIONIST}`, `role/${SHIFT_SUPERVISOR}`, `role/${BILLING_CLERK}`]);
    for (const id of [RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK]) {
      expect(role(after, id).revision).toBe(2);
      expect(Object.hasOwn(role(after, id), 'poolLinks')).toBe(false);
    }
    expect(role(after, AUDITOR)).toBe(role(document, AUDITOR));
    expect(withoutPoolLinksTo(document, processesOf(document)[1]!.id!)).toEqual({ document, updated: [] });
  });

  test('leaves no entry naming the process in a malformed list either', () => {
    const { document } = withoutPoolLinksTo(withAuditor([link('a'), link('a'), 'junk', link('b', MISSING_PROCESS)]), CHECK_IN);
    expect(role(document, AUDITOR).poolLinks).toEqual(['junk', link('b', MISSING_PROCESS)]);
  });
});
