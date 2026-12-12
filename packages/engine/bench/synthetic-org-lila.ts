/**
 * `npm run synthetic -- --size s|l --seed <n> --out <dir>` (#806, RM-01 § 9.1): writes
 * `synthetic-org-<size>-<seed>.lila`, the seeded synthetic repository of `syntheticOrg` (#820)
 * with a diagram for every process, so the app opens each one on the canvas. `--size` defaults to
 * `s`, `--seed` to 1 and `--out` to `out/synthetic/` at the repository root (ignored by git).
 *
 * The generator writes no BPMN DI: a process without a `bpmndi:BPMNDiagram` gets one from
 * `autoLayout`, and its pool and lanes from `layOutLanes`, as `create_process` lays out a new
 * model. Both are deterministic, so the archive's sha256 is a function of the size, the seed and
 * the engine version (the manifest names it). The archive is never committed.
 */
/// <reference path="../src/bpmn/bpmn-moddle.d.ts" />
/// <reference path="../src/bpmn/bpmn-auto-layout.d.ts" />
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BpmnModdle } from 'bpmn-moddle';
import lila from '../src/bpmn/lila.moddle.json' with { type: 'json' };
import { autoLayout, layOutLanes, type El } from '../src/bpmn/layout.js';
import { decodeLilaArchive, encodeLila, processesOf, usageIndex, withProcesses, type ProjectDocument } from '../src/project/index.js';
import { syntheticOrg, type SyntheticOrgSize } from '../test/fixtures/synthetic-org.js';

const is = (el: El, type: string): boolean => (el['$instanceOf'] as (t: string) => boolean)(type);

/** `xml` with a diagram: the flow from `autoLayout`, then the pool and its lanes from `layOutLanes`. */
async function laidOut(xml: string): Promise<string> {
  const moddle = BpmnModdle({ lila });
  const { rootElement } = await moddle.fromXML(await autoLayout(xml));
  const definitions = rootElement as unknown as El;
  const create = (type: string, attrs: Record<string, unknown> = {}): El => moddle.create(type, attrs) as unknown as El;
  const roots = definitions['rootElements'] as El[];
  const process = roots.find((el) => el.$type === 'bpmn:Process')!;
  const participant = (roots.find((el) => el.$type === 'bpmn:Collaboration')?.['participants'] as El[] | undefined)?.[0];
  if (participant !== undefined) layOutLanes((definitions['diagrams'] as El[])[0]!['plane'] as El, process, participant, create);
  const { xml: out } = await moddle.toXML(definitions as never, { format: true });
  return out;
}

/** `document` with a diagram for every process that has none; models with one are left as they are. */
export async function withDiagrams(document: ProjectDocument): Promise<ProjectDocument> {
  const processes = [];
  for (const process of processesOf(document)) {
    const xml = process.model.xml.includes('bpmndi:BPMNDiagram') ? process.model.xml : await laidOut(process.model.xml);
    processes.push({ ...process, model: { ...process.model, xml } });
  }
  return withProcesses(document, processes);
}

/** The bytes of `synthetic-org-<size>-<seed>.lila`. */
export async function syntheticOrgLila(size: SyntheticOrgSize, seed = 1): Promise<Uint8Array> {
  return encodeLila(await withDiagrams(syntheticOrg(size, seed)));
}

/** What one process holds, and what its diagram draws. */
export interface ProcessCounts {
  readonly slug: string;
  readonly flowNodes: number;
  readonly pools: number;
  readonly lanes: number;
  /** Flow nodes, pools and lanes with a `bpmndi:BPMNShape` in a diagram of the model. */
  readonly drawn: { readonly flowNodes: number; readonly pools: number; readonly lanes: number };
  readonly diagrams: number;
}

/** The counts of one model: every flow node (nested ones too), participant and lane, and their shapes. */
export async function processCounts(slug: string, xml: string): Promise<ProcessCounts> {
  const { rootElement } = await BpmnModdle({ lila }).fromXML(xml);
  const definitions = rootElement as unknown as El;
  const flowNodes = new Set<El>();
  const pools = new Set<El>();
  const lanes = new Set<El>();
  const visitLanes = (laneSets: El[] | undefined): void => {
    for (const laneSet of laneSets ?? []) {
      for (const lane of (laneSet['lanes'] ?? []) as El[]) {
        lanes.add(lane);
        visitLanes(lane['childLaneSet'] !== undefined ? [lane['childLaneSet'] as El] : undefined);
      }
    }
  };
  const visit = (container: El): void => {
    visitLanes(container['laneSets'] as El[] | undefined);
    for (const el of (container['flowElements'] ?? []) as El[]) {
      if (!is(el, 'bpmn:FlowNode')) continue;
      flowNodes.add(el);
      if (is(el, 'bpmn:SubProcess')) visit(el);
    }
  };
  for (const root of (definitions['rootElements'] ?? []) as El[]) {
    if (root.$type === 'bpmn:Process') visit(root);
    if (root.$type === 'bpmn:Collaboration') for (const p of (root['participants'] ?? []) as El[]) pools.add(p);
  }
  const shaped = new Set<El>();
  const diagrams = (definitions['diagrams'] ?? []) as El[];
  for (const diagram of diagrams) {
    for (const di of (diagram['plane']?.['planeElement'] ?? []) as El[]) {
      if (di.$type === 'bpmndi:BPMNShape' && di['bpmnElement'] !== undefined) shaped.add(di['bpmnElement'] as El);
    }
  }
  const drawn = (set: Set<El>): number => [...set].filter((el) => shaped.has(el)).length;
  return {
    slug,
    flowNodes: flowNodes.size,
    pools: pools.size,
    lanes: lanes.size,
    drawn: { flowNodes: drawn(flowNodes), pools: drawn(pools), lanes: drawn(lanes) },
    diagrams: diagrams.length,
  };
}

/** The counts of a repository: per process, the catalog by type, and the references of its processes. */
export interface OrgCounts {
  readonly processes: readonly ProcessCounts[];
  readonly catalog: number;
  readonly catalogByType: ReadonlyMap<string, number>;
  /** Catalog references written in the processes (RM-01 § 3.1), resolved or not. */
  readonly references: number;
  readonly unresolvedReferences: number;
}

export async function orgCounts(document: ProjectDocument): Promise<OrgCounts> {
  const processes: ProcessCounts[] = [];
  for (const process of processesOf(document)) processes.push(await processCounts(process.slug, process.model.xml));
  const catalog = document.catalog ?? [];
  const catalogByType = new Map<string, number>();
  for (const object of catalog) catalogByType.set(object.type, (catalogByType.get(object.type) ?? 0) + 1);
  const index = await usageIndex(document);
  const unresolvedReferences = index.unresolved.filter((use) => 'slug' in use).length;
  const references = Object.values(index.uses).flat().filter((use) => 'slug' in use).length + unresolvedReferences;
  return { processes, catalog: catalog.length, catalogByType, references, unresolvedReferences };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { size: { type: 'string', default: 's' }, seed: { type: 'string', default: '1' }, out: { type: 'string' } },
  });
  const size = values.size;
  if (size !== 's' && size !== 'l') throw new Error(`--size must be s or l; got ${JSON.stringify(size)}.`);
  if (!/^\d+$/.test(values.seed) || Number(values.seed) > 0xffffffff) throw new Error(`--seed must be an integer from 0 to 4294967295; got ${JSON.stringify(values.seed)}.`);
  const seed = Number(values.seed);
  const dir = resolve(values.out ?? fileURLToPath(new URL('../../../out/synthetic/', import.meta.url)));

  const bytes = await syntheticOrgLila(size, seed);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `synthetic-org-${size}-${seed}.lila`);
  writeFileSync(file, bytes);

  const counts = await orgCounts(decodeLilaArchive(bytes).document);
  console.log(`${file}`);
  console.log(`sha256 ${createHash('sha256').update(bytes).digest('hex')}  ${bytes.length} bytes`);
  console.log(`processes ${counts.processes.length}; catalog ${counts.catalog} (${[...counts.catalogByType].map(([type, n]) => `${type} ${n}`).join(', ')}); references ${counts.references}, ${counts.unresolvedReferences} unresolved`);
  for (const p of counts.processes) {
    console.log(`  ${p.slug}: flow nodes ${p.flowNodes}, pools ${p.pools}, lanes ${p.lanes}; drawn ${p.drawn.flowNodes}/${p.drawn.pools}/${p.drawn.lanes}`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
