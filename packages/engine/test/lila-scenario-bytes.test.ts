/**
 * #1361: a `.lila` or project folder with a scenario that is not UTF-8. It is warned about, a save
 * that does not edit it writes back the bytes it had, and a write that would edit it refuses.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { unzipSync, zipSync } from 'fflate';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { main } from '../src/cli.js';
import { writeProjectFolderScenario } from '../src/project-fs/folder-scenario.js';
import { patchLilaScenario } from '../src/project-fs/patch-scenario.js';
import { keptFromFolder, keptFromPreserved, preservedFromFolder, readProjectFolder, writeProjectFolder } from '../src/project-fs/projectIO.js';
import { readLilaFile, writeLilaFile } from '../src/project-fs/lilaFile.js';
import { decodeLilaArchive, encodeLila, isUtf8, readLilaPreserved } from '../src/project/lila.js';
import { processesOf, withProcesses } from '../src/project/repository.js';
import type { ProjectDocument } from '../src/project/types.js';
import { asVersion3 } from '../src/project/upgrade.js';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const root = mkdtempSync(join(tmpdir(), 'lila-1361-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let dir: string;
let n = 0;
beforeEach(() => {
  dir = join(root, String(++n));
  mkdirSync(dir);
});

const NAME = 'as-is.scenario.json';
const entries = unzipSync(new Uint8Array(readFileSync(EXAMPLE)));
const scenario = JSON.parse(new TextDecoder().decode(entries[NAME])) as Record<string, unknown>;
/** One byte per character, as Windows-1252 has them, and a layout of its own. */
const latin = (value: unknown): Uint8Array => Uint8Array.from(Buffer.from(`${JSON.stringify(value)}\n`, 'latin1'));
const cp1252 = latin({ ...scenario, description: 'Café' });
const original = Buffer.from(cp1252).toString('latin1');
const archive = (bytes: Uint8Array = cp1252): Uint8Array => zipSync({ ...entries, [NAME]: bytes });
/** Every scenario entry named `name`, by entry name. */
const held = (lila: Uint8Array, name = NAME): Record<string, string> =>
  Object.fromEntries(Object.entries(unzipSync(lila)).filter(([n]) => n.endsWith(name)).map(([n, b]) => [n, Buffer.from(b).toString('latin1')]));
const problem = (file: string) => expect.objectContaining({ file, encoding: { kind: 'replaced', readAs: 'UTF-8' } });

/** `document` with a second process, a copy of the first. */
const duplicated = (document: ProjectDocument, slugs = ['a', 'b']): ProjectDocument => {
  const [first] = processesOf(document);
  return withProcesses(document, slugs.map((slug) => ({ ...first!, ...(first!.id === undefined ? {} : { id: `p-${slug}` }), slug, name: slug, model: { ...first!.model, id: `m_${slug}` } })));
};

describe('the archive', () => {
  it('reports the entry, and both readings keep its bytes for the next save', () => {
    const { document, preserved } = decodeLilaArchive(archive());
    expect(document.problems).toEqual([problem(NAME)]);
    for (const kept of [preserved, readLilaPreserved(archive()).preserved]) {
      expect(held(encodeLila(document, kept))[NAME]).toBe(original);
    }
  });

  it.each([2, 3])('version %i: through unfolding, a copy of the process, a rename of its slug and folding', (version) => {
    const { document, preserved } = decodeLilaArchive(archive());
    const two = duplicated(version === 3 ? asVersion3(document) : document);
    const first = encodeLila(two, preserved);
    expect(held(first)).toEqual({ [`processes/a/${NAME}`]: original, [`processes/b/${NAME}`]: original });
    const read = decodeLilaArchive(first);
    expect(read.document.problems).toEqual([problem(`processes/a/${NAME}`), problem(`processes/b/${NAME}`)]);
    const renamed = withProcesses(read.document, processesOf(read.document).map((p) => (p.slug === 'a' ? { ...p, slug: 'c' } : p)));
    expect(held(encodeLila(renamed, read.preserved))[`processes/c/${NAME}`]).toBe(original);
    const folded = withProcesses(read.document, [processesOf(read.document)[1]!], { repository: true });
    expect(Object.values(held(encodeLila(folded, read.preserved)))).toEqual([original]);
  });

  it('writes the text of a scenario that was edited, and ignores the order of its keys', () => {
    const { document, preserved } = decodeLilaArchive(archive());
    const read = document.scenarios[NAME]!;
    const reordered = { ...document, scenarios: { ...document.scenarios, [NAME]: Object.fromEntries(Object.entries(read).reverse()) } };
    expect(held(encodeLila(reordered, preserved))[NAME]).toBe(original);
    const edited = { ...document, scenarios: { ...document.scenarios, [NAME]: { ...read, name: 'Edited' } } };
    expect(held(encodeLila(edited, preserved))[NAME]).toContain('Edited');
  });

  it('UTF-8, with a byte order mark or a U+FFFD of its own, says nothing', () => {
    const text = `\uFEFF${JSON.stringify({ ...scenario, description: 'Caf\uFFFD é' })}`;
    const { document, preserved } = decodeLilaArchive(archive(new TextEncoder().encode(text)));
    expect(document.problems).toBeUndefined();
    expect(preserved.objects).toEqual({});
  });
});

/**
 * Two processes, `a` and `b`, whose `as-is` scenarios read the same and have different bytes: the one of
 * `damaged` is Windows-1252, and its twin is valid UTF-8 with a U+FFFD of its own, or damaged too.
 */
const TWINS = [2, 3].flatMap((version) => ['a', 'b'].flatMap((damaged) => ['UTF-8', 'damaged'].map((twin) => ({ version, damaged, twin }))));
const twins = ({ version, damaged, twin }: (typeof TWINS)[number]) => {
  const { document, preserved } = decodeLilaArchive(archive());
  const two = duplicated(version === 3 ? asVersion3(document) : document);
  const other = twin === 'damaged' ? cp1252.map((b) => (b === 0xe9 ? 0xe8 : b)) : new TextEncoder().encode(`${JSON.stringify(JSON.parse(Buffer.from(cp1252).toString()), null, 2)}\n`); // as a save writes it
  const [own, its] = damaged === 'a' ? ['a', 'b'] : ['b', 'a'];
  const lila = zipSync({ ...unzipSync(encodeLila(two, preserved)), [`processes/${own}/${NAME}`]: cp1252, [`processes/${its}/${NAME}`]: other });
  return { lila, bytes: held(lila) };
};
/** `document` with a copy of the process `of` as `slug`. */
const copied = (document: ProjectDocument, of: string, slug: string): ProjectDocument => {
  const all = processesOf(document);
  const source = all.find((p) => p.slug === of)!;
  return withProcesses(document, [...all, { ...source, ...(source.id === undefined ? {} : { id: `p-${slug}` }), slug, name: slug, model: { ...source.model, id: `m_${slug}` } }]);
};

/** `true` when the bytes `latin1` holds, one per character, are UTF-8: the value was written, not another's bytes. */
const isText = (latin1: string | undefined): boolean => isUtf8(Buffer.from(latin1!, 'latin1'));

describe('a scenario takes no bytes of another one that reads the same', () => {
  it.each(TWINS)('version $version, damaged in $damaged, the twin $twin', (which) => {
    const { lila, bytes } = twins(which);
    for (const { document, preserved } of [decodeLilaArchive(lila), { ...decodeLilaArchive(lila), preserved: readLilaPreserved(lila).preserved }]) {
      expect(held(encodeLila({ ...document, name: 'Other' }, preserved))).toEqual(bytes);
      for (const of of ['a', 'b']) {
        // A copy of either, or a process that moved: which bytes are its own cannot be told.
        const made = held(encodeLila(copied(document, of, 'c'), preserved));
        expect(made).toMatchObject(bytes);
        expect(isText(made[`processes/c/${NAME}`])).toBe(true);
      }
    }
  });

  it.each(TWINS)('a folder and its copies, version $version, damaged in $damaged, the twin $twin', async (which) => {
    const { lila, bytes } = twins(which);
    const folder = folderOf(lila);
    const inFolder = (at: string): Record<string, string> => Object.fromEntries(Object.keys(bytes).map((entry) => [entry, onDisk(join(at, entry))]));
    const { document, kept } = await readProjectFolder(folder);
    await writeProjectFolder(folder, { ...document, name: 'Other' });
    expect(inFolder(folder)).toEqual(bytes);
    const copy = join(dir, 'copy');
    mkdirSync(copy);
    await writeProjectFolder(copy, document, { saveAs: true, kept: keptFromFolder(folder, kept) });
    expect(inFolder(copy)).toEqual(bytes);
    const file = join(dir, 'copy.lila');
    await writeLilaFile(file, document, { saveAs: true, preserved: await preservedFromFolder(folder, kept, document) });
    expect(held(readFileSync(file))).toEqual(bytes);
    const source = await readLilaFile(file);
    const back = join(dir, 'back');
    mkdirSync(back);
    await writeProjectFolder(back, source.document, { saveAs: true, kept: keptFromPreserved(source.preserved) });
    expect(inFolder(back)).toEqual(bytes);
    await writeProjectFolder(folder, copied({ ...document, name: 'Other' }, 'b', 'c'));
    expect(inFolder(folder)).toEqual(bytes);
    expect(isText(onDisk(join(folder, 'processes/c', NAME)))).toBe(true);
  });

  it.each(['a', 'b'])('folding back to %s, it takes the bytes of where it was', async (stays) => {
    const { lila, bytes } = twins({ version: 2, damaged: stays, twin: 'damaged' });
    for (const damaged of ['a', 'b']) {
      const { document, preserved } = decodeLilaArchive(lila);
      const one = withProcesses(document, processesOf(document).filter((p) => p.slug === damaged), { repository: true });
      expect(held(encodeLila(one, preserved))).toEqual({ [NAME]: bytes[`processes/${damaged}/${NAME}`] });
      const folder = folderOf(lila, `fold-${damaged}`);
      const read = await readProjectFolder(folder);
      await writeProjectFolder(folder, withProcesses(read.document, processesOf(read.document).filter((p) => p.slug === damaged), { repository: true }));
      expect(onDisk(join(folder, NAME))).toBe(bytes[`processes/${damaged}/${NAME}`]);
    }
  });

  it.each(TWINS.filter((w) => w.version === 2))('lila commands, damaged in $damaged, the twin $twin', async (which) => {
    const { lila, bytes } = twins(which);
    const file = join(dir, 'two.lila');
    writeFileSync(file, lila);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(await main(['process', 'rename', file, 'a', '--name', 'Alpha'])).toBe(0);
      expect(await main(['scenario', 'delete', file, 'to-be-3-cajeros', '--process', 'b'])).toBe(0);
      expect(held(readFileSync(file))).toEqual(bytes);
      expect(await main(['process', 'version', 'create', file, '--process', 'b', '--name', 'v1'])).toBe(0);
      const [version] = decodeLilaArchive(readFileSync(file)).document.versions!;
      expect(await main(['process', 'version', 'recover', file, version!.id, '--as', 'process'])).toBe(0);
      const after = held(readFileSync(file));
      expect(after).toMatchObject(bytes);
      const made = Object.keys(after).filter((entry) => !(entry in bytes) && !entry.startsWith('records/'));
      expect(made).toHaveLength(1);
      expect(isText(after[made[0]!])).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  }, 60_000);
});

/** The archive unzipped into a folder. */
const folderOf = (lila: Uint8Array, name = 'folder'): string => {
  const folder = join(dir, name);
  for (const [entry, bytes] of Object.entries(unzipSync(lila))) {
    mkdirSync(dirname(join(folder, entry)), { recursive: true });
    writeFileSync(join(folder, entry), bytes);
  }
  return folder;
};
const onDisk = (path: string): string => readFileSync(path).toString('latin1');

describe('a project folder', () => {
  it('reports the scenario, and a save in place keeps its bytes', async () => {
    const folder = folderOf(archive());
    const read = await readProjectFolder(folder);
    expect(read.problems).toEqual([problem(NAME)]);
    await writeProjectFolder(folder, read.document);
    await writeProjectFolder(folder, read.document);
    expect(onDisk(join(folder, NAME))).toBe(original);
    await writeProjectFolder(folder, { ...read.document, scenarios: { ...read.document.scenarios, [NAME]: { ...read.document.scenarios[NAME], name: 'Edited' } } });
    expect(onDisk(join(folder, NAME))).toContain('Edited');
  });

  it('keeps them in a copy to a folder and to a .lila, and from a .lila to a folder', async () => {
    const folder = folderOf(archive());
    const { document, kept } = await readProjectFolder(folder);
    const copy = join(dir, 'copy');
    mkdirSync(copy);
    await writeProjectFolder(copy, document, { saveAs: true, kept: keptFromFolder(folder, kept) });
    expect(onDisk(join(copy, NAME))).toBe(original);
    const lila = join(dir, 'copy.lila');
    await writeLilaFile(lila, document, { saveAs: true, preserved: await preservedFromFolder(folder, kept, document) });
    expect(held(readFileSync(lila))[NAME]).toBe(original);
    const source = await readLilaFile(lila);
    const back = join(dir, 'back');
    mkdirSync(back);
    await writeProjectFolder(back, source.document, { saveAs: true, kept: keptFromPreserved(source.preserved) });
    expect(onDisk(join(back, NAME))).toBe(original);
  });

  it.each([2, 3])('version %i: a repository, with a process copied and one moved to another folder', async (version) => {
    const { document, preserved } = decodeLilaArchive(archive());
    const one = duplicated(version === 3 ? asVersion3(document) : document, ['a']);
    const folder = folderOf(encodeLila(version === 3 ? one : duplicated(document, ['a', 'z']), preserved));
    const read = await readProjectFolder(folder);
    expect(read.problems).toContainEqual(problem(`processes/a/${NAME}`));
    const [a, ...rest] = processesOf(read.document);
    const next = withProcesses(read.document, [{ ...a!, slug: 'c' }, { ...a!, ...(a!.id === undefined ? {} : { id: 'p-d' }), slug: 'd', name: 'd', model: { ...a!.model, id: 'm_d' } }, ...rest]);
    await writeProjectFolder(folder, next);
    expect(onDisk(join(folder, 'processes/c', NAME))).toBe(original);
    expect(onDisk(join(folder, 'processes/d', NAME))).toBe(original);
  });

  it('a file that is no longer JSON is written over by an overwrite, as before', async () => {
    const folder = folderOf(archive());
    const { document } = await readProjectFolder(folder);
    writeFileSync(join(folder, NAME), Uint8Array.from([0xe9, 0x7b]));
    await writeProjectFolder(folder, document, { overwrite: true });
    expect(onDisk(join(folder, NAME))).toContain('"version"');
  });

  it('unfolding a one-process folder moves the bytes with the scenario', async () => {
    const folder = folderOf(archive());
    const { document } = await readProjectFolder(folder);
    await writeProjectFolder(folder, duplicated(document));
    for (const slug of ['a', 'b']) expect(onDisk(join(folder, 'processes', slug, NAME))).toBe(original);
  });
});

describe('commands and tools', () => {
  let err: string[];
  let out: string[];
  let file: string;
  beforeEach(() => {
    file = join(dir, 'hand.lila');
    writeFileSync(file, archive());
    out = [];
    err = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => (out.push(String(chunk)), true));
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void err.push(args.join(' ')));
  });
  afterEach(() => vi.restoreAllMocks());
  const warnings = (): number => err.join('\n').split('not valid UTF-8').length - 1;

  it.each([
    ['validate', '@'],
    ['run', '@', 'as-is', '--replications', '1', '--save'],
    ['scenario', 'show', '@', 'as-is'],
    ['scenario', 'patch', '@', 'to-be-3-cajeros', '--patch', 'PATCH'],
    ['catalog', 'create', '@', '--type', 'role', '--name', 'Cook'],
    ['project', 'show', '@'],
    ['export', 'manual', '@', '--out', 'manual.html'],
    ['insights', 'summary', '@'],
  ])('%s %s %s warns once, naming the file, and keeps its bytes', async (...argv) => {
    writeFileSync(join(dir, 'patch.json'), JSON.stringify([{ op: 'replace', path: '/name', value: 'Three' }]));
    const args = argv.map((a, i) => (a === '@' ? file : a === 'PATCH' ? join(dir, 'patch.json') : argv[i - 1] === '--out' ? join(dir, a) : a));
    expect(await main(args), err.join('\n')).toBe(0);
    expect(warnings()).toBe(1);
    expect(err.join('\n')).toContain(`${file}/${NAME}`);
    expect(Object.values(held(readFileSync(file)))).toEqual([original]);
  }, 60_000);

  it('warns in Spanish', async () => {
    expect(await main(['project', 'show', file, '--lang', 'es'])).toBe(0);
    expect(err.join('\n')).toContain(`"${file}/${NAME}" tiene bytes que no son UTF-8 válido`);
  });

  it('a project folder warns too', async () => {
    expect(await main(['export', 'diagram', folderOf(archive())])).toBe(0);
    expect(warnings()).toBe(1);
  });

  it('refuses to edit the scenario while U+FFFD stays in it, and accepts the repair', async () => {
    const before = readFileSync(file);
    const edit = { file, scenario: 'as-is', patch: [{ op: 'replace' as const, path: '/name', value: 'Now' }] };
    await expect(patchLilaScenario(edit)).rejects.toMatchObject({ code: 'E-ESCENARIO-NO-UTF8' });
    expect(await main(['scenario', 'rename', file, 'as-is', '--name', 'Now', '--lang', 'es'])).toBe(1);
    expect(err.join('\n')).toContain('no se escribió nada');
    expect(readFileSync(file).equals(before)).toBe(true);
    await patchLilaScenario({ ...edit, patch: [{ op: 'replace', path: '/description', value: 'Café' }] });
    expect(decodeLilaArchive(readFileSync(file)).document.problems).toBeUndefined();
  });

  it('saveTo may put a scenario without U+FFFD in its place, and it can be deleted', async () => {
    const child = 'to-be-3-cajeros.scenario.json';
    const hand = zipSync({ ...entries, [child]: latin({ ...JSON.parse(new TextDecoder().decode(entries[child])), description: 'Café' }) });
    writeFileSync(file, hand);
    await patchLilaScenario({ file, scenario: 'as-is', patch: [], saveTo: 'to-be-3-cajeros' });
    expect(decodeLilaArchive(readFileSync(file)).document.problems).toBeUndefined();
    writeFileSync(file, hand);
    expect(await main(['scenario', 'delete', file, 'to-be-3-cajeros']), err.join('\n')).toBe(0);
    expect(held(readFileSync(file), child)).toEqual({});
  });

  it('a process holding it can be deleted', async () => {
    const { document, preserved } = decodeLilaArchive(archive());
    writeFileSync(file, encodeLila(duplicated(document), preserved));
    expect(await main(['process', 'delete', file, 'a']), err.join('\n')).toBe(0);
    expect(Object.values(held(readFileSync(file)))).toEqual([original]);
  });

  it('a scenario file written where it lies keeps the same rule', async () => {
    const folder = folderOf(archive());
    const loose = join(dir, 'loose.scenario.json');
    cpSync(join(folder, NAME), loose);
    for (const path of [join(folder, NAME), loose]) {
      const read = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      await expect(writeProjectFolderScenario(path, { ...read, name: 'Now' })).rejects.toThrow('nothing was written');
      expect(onDisk(path)).toBe(original);
    }
  });
});
