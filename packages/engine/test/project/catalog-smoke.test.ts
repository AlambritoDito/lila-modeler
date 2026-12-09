/**
 * Performance smoke test of the catalog operations (#672): `synthetic-org-s` of RM-01 § 9.1
 * (`fixtures/synthetic-org.ts`, #820): 10 processes × 50 tasks and 200 catalog objects, each task
 * with two RACI responsibilities, a system, an input and an output. It opens the archive, builds
 * the usage index, renames an object, deletes a used one with `replaceWith` and saves, and prints
 * how long each step took.
 *
 * No timing is asserted: the budgets of RM-01 § 9 are out of v1 (orchestrator default of #672).
 * Only the generator is committed, never its output; every name is synthetic
 * (`docs/EXAMPLES_POLICY.md`).
 */
import { expect, test } from 'vitest';

import { decodeLila, deleteCatalogObject, encodeLila, processesOf, updateCatalogObject, usageIndex } from '../../src/project/index.js';
import { syntheticId as idOf, syntheticOrg, SYNTHETIC_ORG } from '../fixtures/synthetic-org.js';

const SIZE = 's';
const PROCESSES = SYNTHETIC_ORG[SIZE].processes;
const OBJECTS = Object.values(SYNTHETIC_ORG[SIZE].objects).reduce((sum, n) => sum + n, 0);

async function timed<T>(timings: Record<string, number>, step: string, work: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  timings[step] = Math.round(performance.now() - start);
  return result;
}

test('smoke: open, index, rename, delete with replaceWith and save a synthetic repository', async () => {
  const timings: Record<string, number> = {};
  const archive = encodeLila(syntheticOrg(SIZE));
  const opened = await timed(timings, 'open (decode)', () => decodeLila(archive));
  expect(processesOf(opened)).toHaveLength(PROCESSES);
  expect(opened.catalog).toHaveLength(OBJECTS);

  const index = await timed(timings, 'usage index', () => usageIndex(opened));
  const roleUses = index.uses[`role/${idOf('role', 7)}`]!;
  const replacementUses = index.uses[`role/${idOf('role', 8)}`]!;
  expect(roleUses.length).toBeGreaterThan(0);
  // 1 % of the 2,500 references of the processes point at nothing (RM-01 § 9.1).
  expect(index.unresolved).toHaveLength(25);

  const renamed = await timed(timings, 'rename', () =>
    updateCatalogObject(opened, { id: idOf('role', 7), baseRevision: 1, name: 'Role 0007 renamed' }),
  );
  const deleted = await timed(timings, 'delete with replaceWith', () =>
    deleteCatalogObject(renamed.document, { id: idOf('role', 7), replaceWith: idOf('role', 8) }),
  );
  expect(deleted.change.processes.reduce((sum, p) => sum + p.references, 0)).toBe(roleUses.filter((use) => 'slug' in use).length);

  const saved = await timed(timings, 'save (encode)', () => encodeLila(deleted.document));
  const reopened = decodeLila(saved);
  expect(reopened.catalog).toHaveLength(OBJECTS - 1);
  expect((await usageIndex(reopened)).uses[`role/${idOf('role', 8)}`]).toHaveLength(roleUses.length + replacementUses.length);

  console.log(
    `catalog smoke (synthetic-org-${SIZE}: ${PROCESSES} processes, ${OBJECTS} objects, ${(archive.length / 1024).toFixed(0)} KB): ` +
      Object.entries(timings).map(([step, ms]) => `${step} ${ms} ms`).join(', '),
  );
}, 120_000);
