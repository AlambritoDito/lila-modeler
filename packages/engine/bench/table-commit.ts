/**
 * `npm run bench:table` (#806, RM-01 § 9.2, § 9.3): the engine half of one object-table cell
 * commit on `synthetic-org-l-1.lila` (`syntheticOrgLila('l', 1)`, built in memory first, not
 * timed). RM-01 § 9.3's budget for the whole commit, diagram and index updated, is 100 ms on
 * machine A and 150 ms on machine B; this script prints the numbers and asserts nothing: it exits 0
 * whatever they are. The in-app measurement is QA's (#811).
 *
 * Five runs of each, after one warm-up run that is not counted; median and p95 (nearest rank: of
 * five runs, the slowest). Each run starts from the same decoded document and edits a different
 * value, so no run is a no-op.
 *
 * - decode: `decodeLilaArchive` of the archive, as the app opens it.
 * - catalog cell commit: one role renamed with `applyCatalogEdits` (#805, the `name` cell), then the
 *   app's `buildIndex(catalog, cachedScans)`.
 * - element cell commit: one task of the first process renamed with `annotateElements` (#804),
 *   then the app's `scanProcesses` (that process is read again, the cache answers for the others)
 *   and `buildIndex`.
 *
 * `buildIndex` and `scanProcesses` are the app's own (`apps/web/src/catalogo.ts`, pure). A refused
 * or no-op edit throws: it would time nothing.
 */
import { createHash } from 'node:crypto';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { annotateElements } from '../src/bpmn/annotate-batch.js';
import { applyCatalogEdits, decodeLilaArchive, processesOf } from '../src/project/index.js';
import { version as engineVersion } from '../src/version.js';
import { buildIndex, scanProcesses, type ProcessSource, type ScanCache } from '../../../apps/web/src/catalogo.js';
import { syntheticId } from '../test/fixtures/synthetic-org.js';
import { syntheticOrgLila } from './synthetic-org-lila.js';

const RUNS = 5;
/** The role and the task renamed. */
const ROLE = syntheticId('role', 412);
const TASK = 'Task_01';

async function timed(label: string, run: (n: number) => unknown): Promise<void> {
  await run(0);
  const ms: number[] = [];
  for (let n = 1; n <= RUNS; n++) {
    const start = performance.now();
    await run(n);
    ms.push(performance.now() - start);
  }
  const sorted = [...ms].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1]!;
  console.log(`${label.padEnd(64)} median ${median.toFixed(1).padStart(7)} ms   p95 ${p95.toFixed(1).padStart(7)} ms   runs ${ms.map((v) => v.toFixed(1)).join(', ')}`);
}

const bytes = await syntheticOrgLila('l', 1);
const cpu = cpus();
console.log('Object table cell commit, engine half (RM-01 § 9.3; budget 100 ms machine A, 150 ms machine B)');
console.log(`Machine: ${cpu[0]?.model ?? 'unknown CPU'}, ${cpu.length} logical cores, ${(totalmem() / 2 ** 30).toFixed(1)} GiB`);
console.log(`OS: ${platform()} ${release()} ${arch()}`);
console.log(`Node: ${process.version}; engine ${engineVersion}`);
console.log(`Fixture: synthetic-org-l-1.lila (size l, seed 1), ${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex')}`);

const document = decodeLilaArchive(bytes).document;
const processes = processesOf(document);
const sources = (): ProcessSource[] => processes.map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml }));
const cache: ScanCache = new Map();
const scans = await scanProcesses(sources(), cache);
const role = (document.catalog ?? []).find((o) => o.type === 'role' && o.id === ROLE)!;
console.log(`Repository: ${processes.length} processes, ${(document.catalog ?? []).length} catalog objects; ${RUNS} runs each after one warm-up`);

await timed('decode (decodeLilaArchive)', () => decodeLilaArchive(bytes));
await timed('catalog cell commit (applyCatalogEdits + buildIndex)', (n) => {
  const result = applyCatalogEdits(document, [{ type: role.type, id: role.id, baseRevision: role.revision, key: 'name', text: `${role.name} renamed ${n}` }]);
  if (!result.changed) throw new Error(`applyCatalogEdits did not apply: ${JSON.stringify(result.refusals)}`);
  return buildIndex(result.document.catalog ?? [], scans);
});
const first = processes[0]!;
await timed('element cell commit (annotateElements + scanProcesses + buildIndex)', async (n) => {
  const { xml, changed, refusals } = await annotateElements(first.model.xml, [{ elementId: TASK, name: `Task renamed ${n}` }]);
  if (changed.length !== 1) throw new Error(`annotateElements did not apply: ${JSON.stringify(refusals)}`);
  const edited = sources().map((s, i) => (i === 0 ? { ...s, xml } : s));
  return buildIndex(document.catalog ?? [], await scanProcesses(edited, cache));
});
