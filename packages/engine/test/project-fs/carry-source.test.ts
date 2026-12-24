/** #1393: `carryFromLila` and `carryFromFolder`, and `held` in both writers, on real files. */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeLila, processesOf, withProcesses, type ProjectDocument } from '../../src/project/index.js';
import {
  carryFromFolder,
  carryFromLila,
  keptFromFolder,
  keptFromPreserved,
  readLilaFile,
  readProjectFolder,
  readQuietly,
  writeLilaFile,
  writeProjectFolder,
} from '../../src/project-fs/index.js';

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';
const ONE: ProjectDocument = {
  version: 1, id: 'p1', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML }, scenarios: {}, scenarioRevisions: {}, runs: [],
};

let dir: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-carry-')));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** `ONE` as a repository to which another program gave the process `night`. */
function grown(): ProjectDocument {
  const [mine] = processesOf(ONE);
  return withProcesses(ONE, [mine!, { ...mine!, slug: 'night', name: 'Night', model: { ...mine!.model, id: 'Process_Night' } }], { repository: true });
}

const slugs = (manifest: string): string[] => (JSON.parse(manifest) as { processes: { slug: string }[] }).processes.map((p) => p.slug);

describe('a copy of a source another program added a process to (#1393)', () => {
  it('a .lila: the copy lists it, and the next save of the same document keeps it', async () => {
    const src = join(dir, 'src.lila');
    await writeLilaFile(src, ONE);
    const { preserved, document } = await readLilaFile(src);
    await writeFile(src, encodeLila(grown()));
    const carried = await carryFromLila(src, document, preserved);
    expect(processesOf(carried.held).map((p) => p.slug)).not.toContain('night');
    const copy = join(dir, 'copy.lila');
    await writeLilaFile(copy, carried.document, { saveAs: true, preserved: carried.preserved, held: carried.held });
    const manifest = async (): Promise<string> => strFromU8(unzipSync(new Uint8Array(await readFile(copy)))['lila-project.json']!);
    expect(slugs(await manifest())).toContain('night');
    await writeLilaFile(copy, document);
    expect(slugs(await manifest())).toContain('night');
    expect(keptFromPreserved(carried.preserved).slugs).toContain('night');
  });

  it('a folder: the copy lists it, and the next save of the same document keeps it', async () => {
    const src = join(dir, 'src');
    await mkdir(src);
    await writeProjectFolder(src, ONE);
    const { document } = await readProjectFolder(src);
    for (const [name, bytes] of Object.entries(unzipSync(encodeLila(grown())))) {
      await mkdir(dirname(join(src, name)), { recursive: true });
      await writeFile(join(src, name), bytes);
    }
    const { kept } = await readQuietly(() => readProjectFolder(src)); // as the desktop lists it again
    const carried = await carryFromFolder(src, document, kept);
    const copy = join(dir, 'copy');
    await mkdir(copy);
    await writeProjectFolder(copy, carried.document, { saveAs: true, kept: keptFromFolder(src, carried.kept), held: carried.held });
    const manifest = (): Promise<string> => readFile(join(copy, 'lila-project.json'), 'utf8');
    expect(slugs(await manifest())).toContain('night');
    await writeProjectFolder(copy, document);
    expect(slugs(await manifest())).toContain('night');
  });
});
