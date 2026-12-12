/**
 * `npm run synthetic` (#806, RM-01 § 9.1): the archive is a function of the size and the seed,
 * every process has a diagram that draws each flow node, pool and lane, and adding it leaves the
 * counts of `syntheticOrg` (#820) as they were.
 */
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { orgCounts, syntheticOrgLila } from '../../bench/synthetic-org-lila.js';
import { decodeLila } from '../../src/project/index.js';
import { EVENTS, GATEWAYS, LANES, REFERENCES_PER_TASK, SYNTHETIC_ORG, syntheticOrg, TASKS } from '../fixtures/synthetic-org.js';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
// Changes with the engine version (the manifest names it): recompute on every bump, and update bench/README.md.
const SYNTHETIC_ORG_S_1_SHA = 'dac50364a93b4a92ffea5f04fa8efaec9171ec7f85aabbddf957bcd8c2f3557f';

/** The counts without what the diagram adds. */
const semantic = async (document: Parameters<typeof orgCounts>[0]) => {
  const { processes, ...rest } = await orgCounts(document);
  return { ...rest, processes: processes.map(({ drawn: _drawn, diagrams: _diagrams, ...p }) => p) };
};

describe('synthetic-org-s', () => {
  test('the same seed writes the same bytes; another seed, others', async () => {
    const bytes = await syntheticOrgLila('s', 1);
    expect(sha(bytes)).toBe(SYNTHETIC_ORG_S_1_SHA);
    expect(sha(await syntheticOrgLila('s', 1))).toBe(SYNTHETIC_ORG_S_1_SHA);
    expect(sha(await syntheticOrgLila('s', 2))).not.toBe(SYNTHETIC_ORG_S_1_SHA);
  }, 60_000);

  test('every process has a diagram with a shape for each flow node, pool and lane; the counts are the generator’s', async () => {
    const decoded = decodeLila(await syntheticOrgLila('s', 1));
    const counts = await orgCounts(decoded);
    expect(counts.processes).toHaveLength(SYNTHETIC_ORG.s.processes);
    for (const p of counts.processes) {
      expect(p.diagrams, p.slug).toBe(1);
      expect(p.drawn, p.slug).toEqual({ flowNodes: p.flowNodes, pools: p.pools, lanes: p.lanes });
      expect([p.flowNodes, p.pools, p.lanes], p.slug).toEqual([TASKS + GATEWAYS + EVENTS, 1, LANES]);
    }
    expect(await semantic(decoded)).toEqual(await semantic(syntheticOrg('s', 1)));
  }, 60_000);
});

test('synthetic-org-l: the diagrams leave the § 9.1 counts unchanged', async () => {
  const spec = SYNTHETIC_ORG.l;
  const counts = await orgCounts(decodeLila(await syntheticOrgLila('l', 1)));
  expect(counts.processes).toHaveLength(spec.processes);
  expect(counts.processes.reduce((sum, p) => sum + p.flowNodes, 0)).toBe(spec.processes * (TASKS + GATEWAYS + EVENTS)); // 14,000
  expect(counts.processes.every((p) => p.drawn.flowNodes === p.flowNodes && p.drawn.pools === 1 && p.drawn.lanes === LANES)).toBe(true);
  expect(Object.fromEntries(counts.catalogByType)).toEqual(spec.objects);
  expect(counts.references).toBe(spec.processes * TASKS * REFERENCES_PER_TASK); // 50,000
  expect(counts.unresolvedReferences).toBe(counts.references / 100); // 500
}, 120_000);
