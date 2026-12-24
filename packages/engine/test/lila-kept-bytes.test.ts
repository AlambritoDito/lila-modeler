/**
 * #1421: the other text files of a project that are not UTF-8 (manifest, model, runs, catalog objects,
 * maps), beside the scenarios of `lila-scenario-bytes.test.ts`: warned about, written back with their
 * own bytes while they say the same, and not edited into U+FFFD by the CLI.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { main } from '../src/cli.js';
import { messages } from '../src/messages/index.js';
import { writeProjectFolderScenario } from '../src/project-fs/folder-scenario.js';
import { keptFromFolder, keptFromPreserved, preservedFromFolder, readProjectFolder, writeProjectFolder } from '../src/project-fs/projectIO.js';
import { readLilaFile, writeLilaFile } from '../src/project-fs/lilaFile.js';
import { createCatalogObject } from '../src/project/catalog-ops.js';
import { decodeLilaArchive, encodeLila } from '../src/project/lila.js';
import { createMap } from '../src/project/map-ops.js';
import { processesOf, withProcesses } from '../src/project/repository.js';
import type { ProjectDocument, StoredRun } from '../src/project/types.js';
import { asVersion3 } from '../src/project/upgrade.js';

const encodingEs = (path: string): string => messages('es').cli.encodingReplaced(path, 'UTF-8');
const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const root = mkdtempSync(join(tmpdir(), 'lila-1421-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let dir: string;
let n = 0;
/** A new folder: the writers remember what they saw at a path. */
const fresh = (): void => {
  dir = join(root, String(++n));
  mkdirSync(dir);
};
beforeEach(fresh);

type Files = Record<string, Uint8Array>;

const example = decodeLilaArchive(new Uint8Array(readFileSync(EXAMPLE))).document;
const scenarioName = 'as-is.scenario.json';
/** A real stored run, with a field of its own. */
const run: StoredRun = await (async () => {
  const file = join(root, 'run.lila');
  writeFileSync(file, readFileSync(EXAMPLE));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await main(['run', file, 'as-is', '--replications', '1', '--save']);
  log.mockRestore();
  return { ...decodeLilaArchive(readFileSync(file)).document.runs[0]!, id: 'r1', note: 'Café' } as StoredRun;
})();

/** The project of format `version`, with an `é` in every file the table damages. */
function project(version: 1 | 2 | 3): ProjectDocument {
  const first = processesOf(example)[0]!;
  const process = {
    ...first,
    model: { ...first.model, xml: first.model.xml.replace('<bpmn:process ', '<bpmn:process name="Café" ').replace(/(<bpmn:process name="Café" [^>]*?) name="[^"]*"/, '$1') },
    scenarios: { ...first.scenarios, [scenarioName]: { ...first.scenarios[scenarioName]!, description: 'Café' } },
    runs: [run],
  };
  let document: ProjectDocument = { ...example, name: 'Café', model: process.model, scenarios: process.scenarios, runs: process.runs };
  if (version === 1) return document;
  document = withProcesses(document, ['a', 'b'].map((slug) => ({ ...process, slug, name: slug, model: { ...process.model, id: `m_${slug}` } })));
  if (version === 2) return document;
  document = asVersion3(document);
  for (const name of ['Café', 'Café 2']) {
    document = createCatalogObject(document, { type: 'role', name }).document;
    document = createMap(document, { name }).document;
  }
  return document;
}

/** `bytes` with one byte per character, as Windows-1252 has them; `e8` gives a twin that reads the same. */
const latin = (bytes: Uint8Array, e8 = false): Uint8Array => {
  const out = Uint8Array.from(Buffer.from(new TextDecoder().decode(bytes), 'latin1'));
  return e8 ? out.map((b) => (b === 0xe9 ? 0xe8 : b)) : out;
};

const KINDS = {
  manifest: /^lila-project\.json$/,
  model: /model\.bpmn$/,
  scenario: /as-is\.scenario\.json$/,
  run: /runs\/r1\.result\.json$/,
  catalog: /^catalog\//,
  map: /^maps\//,
} as const;
type Kind = keyof typeof KINDS;

/** The files of the project, those of `kind` damaged; the second of them is a twin with other bytes. */
function damaged(version: 1 | 2 | 3, kind: Kind): { files: Files; own: Files } {
  const files = unzipSync(encodeLila(project(version))) as Files;
  const names = Object.keys(files).filter((name) => KINDS[kind].test(name)).sort();
  const own: Files = {};
  names.forEach((name, i) => (own[name] = files[name] = latin(files[name]!, i === 1)));
  return { files, own };
}

const folderOf = (files: Files, name = 'folder'): string => {
  const folder = join(dir, name);
  for (const [entry, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, entry)), { recursive: true });
    writeFileSync(join(folder, entry), bytes);
  }
  return folder;
};
const empty = (name: string): string => {
  const folder = join(dir, name);
  mkdirSync(folder);
  return folder;
};
const inFolder = (folder: string, names: Files): Files => Object.fromEntries(Object.keys(names).map((name) => [name, new Uint8Array(readFileSync(join(folder, name)))]));
const inLila = (bytes: Uint8Array, names: Files): Files => {
  const files = unzipSync(bytes);
  return Object.fromEntries(Object.keys(names).map((name) => [name, new Uint8Array(files[name]!)]));
};

type Save = (files: Files, edit: (document: ProjectDocument) => ProjectDocument, own: Files) => Promise<Files>;

/** Every way a project is saved, each giving the files of `own` as they were left. */
const SAVES: Record<string, Save> = {
  // As the desktop saves in place: no options.
  '.lila in place': async (files, edit, own) => {
    const file = join(dir, 'p.lila');
    writeFileSync(file, zipSync(files));
    await writeLilaFile(file, edit((await readLilaFile(file)).document));
    return inLila(readFileSync(file), own);
  },
  // As the web app saves: with what the read kept.
  'web .lila': async (files, edit, own) => {
    const { document, preserved } = decodeLilaArchive(zipSync(files));
    return inLila(encodeLila(edit(document), preserved), own);
  },
  'folder in place': async (files, edit, own) => {
    const folder = folderOf(files);
    await writeProjectFolder(folder, edit((await readProjectFolder(folder)).document));
    return inFolder(folder, own);
  },
  'folder to folder': async (files, edit, own) => {
    const folder = folderOf(files);
    const { document, kept } = await readProjectFolder(folder);
    const copy = empty('copy');
    await writeProjectFolder(copy, edit(document), { saveAs: true, kept: keptFromFolder(folder, kept) });
    expect(inFolder(folder, own)).toEqual(own);
    return inFolder(copy, own);
  },
  'folder to .lila': async (files, edit, own) => {
    const folder = folderOf(files);
    const { document, kept } = await readProjectFolder(folder);
    const file = join(dir, 'copy.lila');
    const after = edit(document);
    await writeLilaFile(file, after, { saveAs: true, preserved: await preservedFromFolder(folder, kept, after) });
    return inLila(readFileSync(file), own);
  },
  '.lila to folder': async (files, edit, own) => {
    const file = join(dir, 'p.lila');
    writeFileSync(file, zipSync(files));
    const { document, preserved } = await readLilaFile(file);
    const copy = empty('copy');
    await writeProjectFolder(copy, edit(document), { saveAs: true, kept: keptFromPreserved(preserved) });
    return inFolder(copy, own);
  },
};

/** `document` with `change` applied to the value of each file of `kind`. */
function edited(document: ProjectDocument, kind: Kind, change: (text: string) => string): ProjectDocument {
  const each = <T>(value: T): T => JSON.parse(change(JSON.stringify(value))) as T;
  if (kind === 'manifest') return { ...document, name: change(document.name) };
  if (kind === 'catalog') return { ...document, catalog: each(document.catalog!) };
  if (kind === 'map') return { ...document, maps: each(document.maps!) };
  const all = processesOf(document).map((p) => ({
    ...p,
    ...(kind === 'model' ? { model: { ...p.model, xml: change(p.model.xml) } } : {}),
    ...(kind === 'scenario' ? { scenarios: { ...p.scenarios, [scenarioName]: each(p.scenarios[scenarioName]!) } } : {}),
    // A stored run is never written over: another one is added instead of editing it.
    ...(kind === 'run' ? { runs: p.runs.map(each) } : {}),
  }));
  return withProcesses(document, all, document.processes === undefined && document.process === undefined ? {} : { repository: true });
}

const CASES = (Object.keys(KINDS) as Kind[]).flatMap((kind) =>
  ([1, 2, 3] as const).filter((version) => version === 3 || (kind !== 'catalog' && kind !== 'map')).map((version) => ({ kind, version })),
);

describe.each(CASES)('$kind, format $version', ({ kind, version }) => {
  it.each(Object.keys(SAVES))('%s: unchanged, or with another file changed, keeps its own bytes', async (way) => {
    const { files, own } = damaged(version, kind);
    expect(Object.keys(own).length).toBeGreaterThan(0);
    expect(await SAVES[way]!(files, (d) => d, own)).toEqual(own);
    fresh();
    const other: Kind = kind === 'scenario' ? 'model' : 'scenario';
    expect(await SAVES[way]!(files, (d) => edited(d, other, (t) => t.replace('Café', 'Cafe')), own)).toEqual(own);
  });

  it('is named in the problems of both readers', async () => {
    const { files, own } = damaged(version, kind);
    const named = Object.keys(own).map((file) => expect.objectContaining({ file, encoding: expect.anything() }));
    expect(decodeLilaArchive(zipSync(files)).document.problems).toEqual(expect.arrayContaining(named));
    const read = await readProjectFolder(folderOf(files));
    // The folder's manifest is the `.lila`'s here, `engine` included.
    expect(read.problems).toEqual(expect.arrayContaining(named));
    expect(read.problems).toHaveLength(named.length);
  });

  if (kind !== 'run') {
    it.each(['.lila in place', 'folder in place', '.lila to folder'])('%s: edited or repaired, is written as UTF-8', async (way) => {
      for (const change of [(t: string) => t.replace(/Caf./, 'Tea �'), (t: string) => t.replace(/Caf./, 'Café')]) {
        const { files, own } = damaged(version, kind);
        const written = await SAVES[way]!(files, (d) => edited(d, kind, change), own);
        const first = new TextDecoder('utf-8', { fatal: true });
        expect(first.decode(written[Object.keys(own).sort()[0]!])).toMatch(/Tea|Café/);
        fresh();
      }
    });
  }
});

describe('only the layout moves a file, and a folder\'s model', () => {
  it('unfolding and folding a folder takes the bytes with the first process; its copy gets the text', async () => {
    const { files, own } = damaged(1, 'run');
    const model = latin(files['model.bpmn']!);
    const folder = folderOf({ ...files, 'model.bpmn': model });
    const { document } = await readProjectFolder(folder);
    const first = processesOf(document)[0]!;
    const two = withProcesses(document, ['a', 'b'].map((slug) => ({ ...first, slug, name: slug, model: { ...first.model, id: `m_${slug}` } })));
    await writeProjectFolder(folder, two);
    const bytes = (name: string) => new Uint8Array(readFileSync(join(folder, name)));
    const [name, original] = Object.entries(own)[0]!;
    expect(bytes(`processes/a/${name}`)).toEqual(original);
    expect(bytes('processes/a/model.bpmn')).toEqual(model);
    expect(bytes(`processes/b/${name}`)).not.toEqual(original);
    expect(bytes('processes/b/model.bpmn')).not.toEqual(model);
    const read = await readProjectFolder(folder);
    await writeProjectFolder(folder, withProcesses(read.document, [processesOf(read.document)[0]!], { repository: true }));
    expect(bytes('processes/a/model.bpmn')).toEqual(model);
    expect(bytes(`processes/a/${name}`)).toEqual(original);
  });

  it('a Windows-1252 model keeps its bytes in place, and a .lila copy holds the same characters in UTF-8', async () => {
    const files = unzipSync(encodeLila(project(1))) as Files;
    const model = latin(new TextEncoder().encode(new TextDecoder().decode(files['model.bpmn']).replace(/<\?xml[^>]*\?>/, '')));
    const folder = folderOf({ ...files, 'model.bpmn': model });
    const { document, kept } = await readProjectFolder(folder);
    await writeProjectFolder(folder, document);
    expect(new Uint8Array(readFileSync(join(folder, 'model.bpmn')))).toEqual(model);
    const file = join(dir, 'copy.lila');
    await writeLilaFile(file, document, { saveAs: true, preserved: await preservedFromFolder(folder, kept, document) });
    const copy = decodeLilaArchive(readFileSync(file)).document;
    expect(copy.model.xml).toContain('Café');
    expect(copy.problems?.map((p) => p.file) ?? []).not.toContain('model.bpmn');
  });
});

describe('a .lila moves a run with its process', () => {
  const path = 'runs/r1.result.json';
  it('unfolding: the first process takes its bytes, a copy under another slug gets the text', () => {
    const { files, own } = damaged(1, 'run');
    const { document, preserved } = decodeLilaArchive(zipSync(files));
    const first = processesOf(document)[0]!;
    const two = withProcesses(document, ['a', 'b'].map((slug) => ({ ...first, slug, name: slug, model: { ...first.model, id: `m_${slug}` } })));
    const written = unzipSync(encodeLila(two, preserved));
    expect(written[`processes/a/${path}`]).toEqual(own[path]);
    expect(new TextDecoder('utf-8', { fatal: true }).decode(written[`processes/b/${path}`])).toContain('Caf\uFFFD');
  });

  it.each([0, 1])('folding: the survivor (%i) takes the bytes of its own run, not of its twin', (i) => {
    const { files, own } = damaged(2, 'run');
    const { document, preserved } = decodeLilaArchive(zipSync(files));
    const survivor = processesOf(document)[i]!;
    const written = unzipSync(encodeLila(withProcesses(document, [survivor], { repository: true }), preserved));
    expect(written[path] ?? written[`processes/${survivor.slug}/${path}`]).toEqual(own[`processes/${survivor.slug}/${path}`]);
  });
});

describe('lila', () => {
  const said = () => vi.mocked(console.error).mock.calls.flat().join('\n');
  const quiet = async <T>(work: () => Promise<T>): Promise<T> => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      return await work();
    } finally {
      vi.restoreAllMocks();
    }
  };
  const lilaOf = (version: 1 | 2 | 3, kind: Kind) => {
    const made = damaged(version, kind);
    const file = join(dir, 'p.lila');
    writeFileSync(file, zipSync(made.files));
    return { file, ...made };
  };

  it.each(['manifest', 'run', 'catalog', 'map'] as const)('warns about a damaged %s, in both languages', (kind) =>
    quiet(async () => {
      const { file, own } = lilaOf(3, kind);
      const entry = Object.keys(own).sort()[0]!;
      const process = entry.startsWith('processes/') ? entry.split('/')[1]! : 'a';
      expect(await main(['scenario', 'show', file, 'as-is', '--process', process])).toBe(0);
      expect(said()).toContain(`"${file}/${entry}" has bytes that are not valid UTF-8`);
      vi.mocked(console.error).mockClear();
      expect(await main(['scenario', 'show', file, 'as-is', '--process', process, '--lang', 'es'])).toBe(0);
      expect(said()).toContain(encodingEs(`${file}/${entry}`));
    }));

  it.each([1, 2, 3] as const)('format %i: refuses a change of one field of a damaged manifest, and writes nothing', (version) =>
    quiet(async () => {
      const { file } = lilaOf(version, 'manifest');
      const before = readFileSync(file);
      const processOption = version === 1 ? [] : ['--process', 'a'];
      const patch = join(dir, 'patch.json');
      writeFileSync(patch, JSON.stringify([{ op: 'replace', path: '/name', value: 'Now' }]));
      for (const extra of [[], ['--dry-run']]) {
        expect(await main(['scenario', 'patch', file, 'as-is', ...processOption, '--patch', patch, ...extra])).toBe(1);
        expect(said()).toContain('"lila-project.json"');
        expect(said()).toContain('convert that file to UTF-8');
        expect(said()).not.toContain('same change');
      }
      expect(readFileSync(file)).toEqual(before);
    }));

  it('accepts a change that leaves nothing unreadable in the manifest', () =>
    quiet(async () => {
      // Only a field nothing writes is damaged.
      const files = unzipSync(encodeLila({ ...project(1), name: 'Plain' }));
      files['lila-project.json'] = latin(new TextEncoder().encode(new TextDecoder().decode(files['lila-project.json']).replace('{', '{"by":"Café",')));
      const file = join(dir, 'p.lila');
      writeFileSync(file, zipSync(files));
      expect(await main(['scenario', 'rename', file, 'as-is', '--name', 'Now'])).toBe(0);
      expect(decodeLilaArchive(readFileSync(file)).document.problems).toBeUndefined();
    }));

  it('refuses to edit a damaged catalog object into U+FFFD, and repairs it', () =>
    quiet(async () => {
      const { file, own } = lilaOf(3, 'catalog');
      const before = readFileSync(file);
      const id = Object.keys(own).sort()[0]!.slice('catalog/role/'.length, -'.json'.length);
      expect(await main(['catalog', 'update', file, id, '--description', 'x', '--base-revision', '1'])).toBe(1);
      expect(said()).toContain('is not UTF-8, so this change would replace');
      expect(readFileSync(file)).toEqual(before);
      vi.mocked(console.error).mockClear();
      expect(await main(['catalog', 'update', file, id, '--name', 'Cafetería', '--base-revision', '1']), said()).toBe(0);
    }));

  it('a scenario given as a file is warned about, by run and by project create', () =>
    quiet(async () => {
      const files = unzipSync(encodeLila(project(1)));
      const model = join(dir, 'model.bpmn');
      const scenario = join(dir, scenarioName);
      writeFileSync(model, files['model.bpmn']!);
      writeFileSync(scenario, latin(files[scenarioName]!));
      for (const args of [['run', model, scenario, '--replications', '1'], ['project', 'create', join(dir, 'new.lila'), '--name', 'x', '--bpmn', model, '--scenario', `as-is=${scenario}`]]) {
        vi.mocked(console.error).mockClear();
        expect(await main(args), said()).toBe(0);
        expect(said().split(`"${scenario}" has bytes that are not valid UTF-8`)).toHaveLength(2);
      }
    }));

  it('a scenario of a folder is not written when its manifest would be written with U+FFFD', async () => {
    const { files } = damaged(1, 'manifest');
    const folder = folderOf(files);
    const file = join(folder, scenarioName);
    const scenario = { ...(JSON.parse(readFileSync(file, 'utf8')) as object), name: 'Now' };
    const before = readFileSync(join(folder, 'lila-project.json'));
    await expect(writeProjectFolderScenario(file, scenario)).rejects.toThrow(/lila-project\.json.*is not UTF-8.*Convert that file to UTF-8\.$/);
    expect(readFileSync(join(folder, 'lila-project.json'))).toEqual(before);
  });
});
