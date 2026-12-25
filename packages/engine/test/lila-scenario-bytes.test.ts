/**
 * #1361: a `.lila` or project folder with a scenario that is not UTF-8. It is warned about, a save
 * that does not edit it writes back the bytes it had, and a write that would edit it refuses.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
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

  it.each([2, 3])('version %i: through unfolding and folding; the process it is copied to gets the text', (version) => {
    const { document, preserved } = decodeLilaArchive(archive());
    const two = duplicated(version === 3 ? asVersion3(document) : document);
    const first = encodeLila(two, preserved);
    expect(held(first)[`processes/a/${NAME}`]).toBe(original);
    expect(isText(held(first)[`processes/b/${NAME}`])).toBe(true);
    const read = decodeLilaArchive(first);
    expect(read.document.problems).toEqual([problem(`processes/a/${NAME}`)]);
    const folded = withProcesses(read.document, [processesOf(read.document)[0]!], { repository: true });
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
      const said = vi.mocked(console.log).mockClear();
      expect(await main(['process', 'version', 'recover', file, version!.id, '--as', 'process'])).toBe(0);
      expect(said.mock.calls.flat().join('\n')).toMatch(/"processes\/b-v1\/as-is\.scenario\.json" holds unreadable characters/);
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

  it('a file that is no longer JSON is written over by an overwrite, as before', async () => {
    const folder = folderOf(archive());
    const { document } = await readProjectFolder(folder);
    writeFileSync(join(folder, NAME), Uint8Array.from([0xe9, 0x7b]));
    await writeProjectFolder(folder, document, { overwrite: true });
    expect(onDisk(join(folder, NAME))).toContain('"version"');
  });

  it('unfolding a one-process folder moves the bytes with the first process; the one copied from it gets the text', async () => {
    const folder = folderOf(archive());
    const { document } = await readProjectFolder(folder);
    await writeProjectFolder(folder, duplicated(document));
    expect(onDisk(join(folder, 'processes/a', NAME))).toBe(original);
    expect(isText(onDisk(join(folder, 'processes/b', NAME)))).toBe(true);
  });
});

/** A project of `files` opened as the app and the CLI do, in either container, and its two ways out. */
const opened = async (container: 'lila' | 'folder', lila: Uint8Array) => {
  const at = join(dir, `${container}-${++n}`);
  if (container === 'lila') writeFileSync(at, lila);
  else folderOf(lila, basename(at));
  const lilaRead = container === 'lila' ? await readLilaFile(at) : undefined;
  const folderRead = container === 'folder' ? await readProjectFolder(at) : undefined;
  const entriesOf = (path: string): Record<string, string> => {
    if (statSync(path).isFile()) return held(readFileSync(path));
    const names = readdirSync(path, { recursive: true, encoding: 'utf8' }).map((name) => name.split(sep).join('/'));
    return Object.fromEntries(names.filter((name) => name.endsWith(NAME)).map((name) => [name, onDisk(join(path, name))]));
  };
  return {
    document: (lilaRead ?? folderRead)!.document,
    /** Saved in place, with nothing told to the writer but the document. */
    save: async (next: ProjectDocument) => {
      if (container === 'lila') await writeLilaFile(at, next);
      else await writeProjectFolder(at, next);
      return entriesOf(at);
    },
    copy: async (to: 'lila' | 'folder', next: ProjectDocument) => {
      const target = join(dir, `copy-${++n}`);
      if (to === 'lila') {
        const preserved = lilaRead?.preserved ?? (await preservedFromFolder(at, folderRead!.kept, next));
        await writeLilaFile(target, next, { saveAs: true, preserved });
      } else {
        mkdirSync(target);
        await writeProjectFolder(target, next, { saveAs: true, kept: lilaRead === undefined ? keptFromFolder(at, folderRead!.kept) : keptFromPreserved(lilaRead.preserved) });
      }
      return entriesOf(target);
    },
  };
};

/** What the twin `a` of the damaged `b` holds: nothing alike, the same bytes, others that read the same, or its text. */
const TWIN_KINDS = {
  absent: Buffer.from(JSON.stringify(scenario)),
  identical: cp1252,
  'other bytes': cp1252.map((byte) => (byte === 0xe9 ? 0xe8 : byte)),
  'valid UTF-8': Buffer.from(JSON.stringify(JSON.parse(Buffer.from(cp1252).toString()))),
} as const;

/**
 * #1361: every way a scenario gets a path. A process keeps its bytes wherever its layout puts them, and
 * a scenario that did not come from a file (a copy) gets the text, never the bytes of one that reads alike.
 */
describe.each([2, 3])('version %i: whose bytes a scenario takes', (version) => {
  const { document, preserved } = decodeLilaArchive(archive());
  const skeleton = unzipSync(encodeLila(duplicated(version === 3 ? asVersion3(document) : document), preserved));
  const [A, B, C] = ['a', 'b', 'c'].map((slug) => `processes/${slug}/${NAME}`) as [string, string, string];
  const list = processesOf;

  for (const container of ['lila', 'folder'] as const) {
    describe.each(Object.keys(TWIN_KINDS) as (keyof typeof TWIN_KINDS)[])(`from a ${container}, twin: %s`, (kind) => {
      const lila = zipSync({ ...skeleton, [A]: TWIN_KINDS[kind], [B]: cp1252 });
      const a = Buffer.from(TWIN_KINDS[kind]).toString('latin1');
      const saves = [
        ['in place', (p: Awaited<ReturnType<typeof opened>>, next: ProjectDocument) => p.save(next)],
        ['copied to a .lila', (p: Awaited<ReturnType<typeof opened>>, next: ProjectDocument) => p.copy('lila', next)],
        ['copied to a folder', (p: Awaited<ReturnType<typeof opened>>, next: ProjectDocument) => p.copy('folder', next)],
      ] as const;
      /** A UTF-8 file that was not edited may be written as the app writes JSON. */
      const same = (now: string | undefined, before: string): void => {
        if (isText(before)) expect([isText(now), JSON.parse(now!)]).toEqual([true, JSON.parse(before)]);
        else expect(now).toBe(before);
      };

      it.each(saves)('%s: unchanged, renamed, in another order', async (_how, save) => {
        for (const change of [
          (d: ProjectDocument) => ({ ...d, name: 'Other' }),
          (d: ProjectDocument) => withProcesses(d, list(d).map((p) => ({ ...p, name: `${p.name} 2` }))),
          (d: ProjectDocument) => withProcesses(d, list(d).reverse()),
        ]) {
          const project = await opened(container, lila);
          const after = await save(project, change(project.document));
          same(after[A], a);
          expect(after[B]).toBe(original);
        }
      });

      // Without `repository`, as the app saves it: only the model id says which process stayed.
      it.each(saves)('%s: the other process deleted, folding a version 2 project', async (_how, save) => {
        for (const options of [{}, { repository: true }]) {
          for (const stays of ['a', 'b']) {
            const project = await opened(container, lila);
            const after = await save(project, withProcesses(project.document, list(project.document).filter((p) => p.slug === stays).map((p) => ({ ...p, name: project.document.name })), options));
            same(after[version === 2 ? NAME : `processes/${stays}/${NAME}`], stays === 'a' ? a : original);
          }
        }
      });

      it.each(saves)('%s: a process copied from either', async (_how, save) => {
        for (const of of ['a', 'b']) {
          const project = await opened(container, lila);
          const after = await save(project, copied(project.document, of, 'c'));
          same(after[A], a);
          expect(after[B]).toBe(original);
          expect(isText(after[C])).toBe(true);
        }
      });

      it.each(saves)('%s: a process added from another project, and one that is copied from a deleted one', async (_how, save) => {
        const other = decodeLilaArchive(archive(cp1252.map((byte) => (byte === 0xe9 ? 0xea : byte)))).document;
        const project = await opened(container, lila);
        const [, b] = list(project.document);
        const added = { ...list(other)[0]!, ...(version === 3 ? { id: 'p-c' } : {}), slug: 'c', name: 'c' };
        const after = await save(project, withProcesses(project.document, [added, b!]));
        expect(after[B]).toBe(original);
        expect(isText(after[C])).toBe(true);
      });

      it.each(saves)('%s: a scenario copied or renamed to another file name', async (_how, save) => {
        const project = await opened(container, lila);
        const next = withProcesses(project.document, list(project.document).map((p) => ({ ...p, scenarios: { ...p.scenarios, [`x-${NAME}`]: p.scenarios[NAME]! } })));
        const after = await save(project, next);
        expect(after[B]).toBe(original);
        for (const slug of ['a', 'b']) expect(isText(after[`processes/${slug}/x-${NAME}`])).toBe(true);
      });
    });

    it.each(['in place', 'lila', 'folder'] as const)(`a one-process ${container} that grows, %s: the first process takes them with it`, async (how) => {
      const project = await opened(container, archive());
      const next = duplicated(version === 3 ? asVersion3(project.document) : project.document);
      const after = await (how === 'in place' ? project.save(next) : project.copy(how, next));
      expect(after[A]).toBe(original);
      expect(isText(after[B])).toBe(true);
    });
  }

  // #1175: a process with a name of its own stays in its folder, and takes its bytes from there.
  it.runIf(version === 2)('the other process deleted, the one left with a name of its own: in place and as a copy', async () => {
    const lila = zipSync({ ...skeleton, [A]: TWIN_KINDS['other bytes'], [B]: cp1252 });
    for (const container of ['lila', 'folder'] as const) {
      for (const how of ['in place', 'lila', 'folder'] as const) {
        const project = await opened(container, lila);
        const next = withProcesses(project.document, [list(project.document)[1]!]);
        const after = await (how === 'in place' ? project.save(next) : project.copy(how, next));
        expect(after[B]).toBe(original);
        expect(after[NAME]).toBeUndefined();
      }
    }
  });

  // Version 3 never folds.
  it.runIf(version === 2)('two processes with one model id: the slug says which one stayed, and without it the text is written', async () => {
    const lila = zipSync({ ...skeleton, [A]: TWIN_KINDS['other bytes'], [B]: cp1252, 'lila-project.json': Buffer.from(new TextDecoder().decode(skeleton['lila-project.json']).replaceAll('"m_a"', '"m_b"')) });
    for (const container of ['lila', 'folder'] as const) {
      for (const repository of [true, false]) {
        const project = await opened(container, lila);
        const after = await project.save(withProcesses(project.document, [{ ...list(project.document)[1]!, name: project.document.name }], { repository }));
        if (repository) expect(after[NAME]).toBe(original);
        else expect(isText(after[NAME])).toBe(true);
      }
    }
  });
});

it('#1361: 50 processes copied at once, among 100, read no other scenario again', () => {
  const { document, preserved } = decodeLilaArchive(archive());
  const elements = Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`T${i}`, { processingTime: { type: 'constant', value: 60 } }]));
  const big = { ...document, scenarios: { [NAME]: { version: 1, name: 'x', description: 'Caf\uFFFD', elements } }, scenarioRevisions: {}, runs: [] };
  const written = encodeLila(duplicated(big, Array.from({ length: 100 }, (_, i) => `s${i}`)), preserved);
  const read = decodeLilaArchive(zipSync({ ...unzipSync(written), [`processes/s7/${NAME}`]: latin({ ...big.scenarios[NAME], description: 'Café' }) }));
  expect(read.document.problems).toHaveLength(1);
  const parse = vi.spyOn(JSON, 'parse');
  try {
    const all = processesOf(read.document);
    encodeLila(withProcesses(read.document, [...all, ...all.slice(0, 50).map((p, i) => ({ ...p, slug: `c${i}` }))]), read.preserved);
    expect(parse.mock.calls.length).toBeLessThan(10);
  } finally {
    parse.mockRestore();
  }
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

  it('a version recovered after its scenario was repaired or deleted takes no byte of another process, and says what it lacks', async () => {
    for (const gone of ['repaired', 'deleted']) {
      const { lila, bytes } = twins({ version: 3, damaged: 'a', twin: 'damaged' });
      writeFileSync(file, lila);
      expect(await main(['process', 'version', 'create', file, '--process', 'b', '--name', 'v1'])).toBe(0);
      expect(out.join('\n')).toContain('These scenarios were not UTF-8');
      const [version] = decodeLilaArchive(readFileSync(file)).document.versions!;
      if (gone === 'deleted') expect(await main(['process', 'delete', file, 'b'])).toBe(0);
      else await patchLilaScenario({ file, process: 'b', scenario: 'as-is', patch: [{ op: 'replace', path: '/description', value: 'Café' }] });
      out.length = 0;
      expect(await main(['process', 'version', 'recover', file, version!.id, '--as', 'process'])).toBe(0);
      const after = held(readFileSync(file));
      expect(after[`processes/a/${NAME}`]).toBe(bytes[`processes/a/${NAME}`]);
      expect(isText(after[`processes/b-v1/${NAME}`])).toBe(true);
      expect(out.join('\n')).toContain(`"processes/b-v1/${NAME}" holds unreadable characters`);
      if (gone === 'deleted') continue;
      // Over the repaired draft too, once somebody asks for it.
      out.length = 0;
      expect(await main(['process', 'version', 'recover', file, version!.id, '--as', 'draft', '--discard-draft', '--lang', 'es'])).toBe(0);
      expect(out.join('\n')).toContain(`"processes/b/${NAME}" tiene caracteres ilegibles`);
    }
  }, 60_000);

  it('a version does not save a draft whose scenario is not UTF-8: recovering another one over it has to be asked for', async () => {
    writeFileSync(file, twins({ version: 3, damaged: 'b', twin: 'UTF-8' }).lila);
    for (const name of ['v1', 'v2']) {
      expect(await main(['process', 'version', 'create', file, '--process', 'b', '--name', name])).toBe(0);
      if (name === 'v1') expect(await main(['scenario', 'rename', file, 'to-be-3-cajeros', '--process', 'b', '--name', 'Three'])).toBe(0);
    }
    const first = decodeLilaArchive(readFileSync(file)).document.versions!.find((v) => v.name === 'v1')!;
    const before = readFileSync(file);
    expect(await main(['process', 'version', 'recover', file, first.id, '--as', 'draft'])).toBe(1);
    expect(readFileSync(file).equals(before)).toBe(true);
    // The scenario says what the version says, so it keeps its bytes, and nothing is lost to tell.
    out.length = 0;
    expect(await main(['process', 'version', 'recover', file, first.id, '--as', 'draft', '--discard-draft'])).toBe(0);
    expect(held(readFileSync(file))[`processes/b/${NAME}`]).toBe(original);
    expect(out.join('\n')).not.toContain('unreadable');
  }, 60_000);

  it('a new scenario that takes unreadable characters from it says so, and one that takes none does not', async () => {
    writeFileSync(file, archive(latin({ ...scenario, name: 'Café' })));
    const patch = [{ op: 'replace' as const, path: '/run/seed', value: 7 }];
    expect((await patchLilaScenario({ file, scenario: 'as-is', patch, saveTo: 'copy' })).notes).toContainEqual(expect.stringContaining('"copy.scenario.json" holds unreadable'));
    const named = await patchLilaScenario({ file, scenario: 'as-is', patch, saveTo: 'named', name: 'Coffee' });
    expect(named.notes.join()).not.toContain('unreadable');
  });

  it('replacing the model of a repository of one process keeps them, whatever the new process id', async () => {
    const { document, preserved } = decodeLilaArchive(archive());
    const two = unzipSync(encodeLila(duplicated(document), preserved));
    const manifest = JSON.parse(new TextDecoder().decode(two['lila-project.json'])) as { name: string; processes: object[] };
    const one = Object.fromEntries(Object.entries(two).filter(([name]) => !name.startsWith('processes/b/')));
    writeFileSync(file, zipSync({ ...one, 'lila-project.json': Buffer.from(JSON.stringify({ ...manifest, processes: manifest.processes.slice(0, 1).map((p) => ({ ...p, name: manifest.name })) })) }));
    const model = join(dir, 'new.bpmn');
    const xml = new TextDecoder().decode(entries['model.bpmn']);
    const id = /<(?:\w+:)?process\b[^>]*?\sid="([^"]+)"/.exec(xml)![1]!;
    writeFileSync(model, xml.replaceAll(`"${id}"`, '"Process_New"'));
    expect(await main(['process', 'import', '-p', file, '--bpmn', model, '--replace']), err.join('\n')).toBe(0);
    expect(decodeLilaArchive(readFileSync(file)).document.model.id).toBe('Process_New');
    expect(held(readFileSync(file))).toEqual({ [NAME]: original });
  });

  it('a process holding it can be deleted', async () => {
    const { document, preserved } = decodeLilaArchive(archive());
    writeFileSync(file, encodeLila(duplicated(document), preserved));
    expect(await main(['process', 'delete', file, 'b']), err.join('\n')).toBe(0);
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
