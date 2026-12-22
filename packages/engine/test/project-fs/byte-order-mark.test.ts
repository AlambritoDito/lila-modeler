/**
 * A byte order mark in the files of a project folder (#1070): a folder reads the files its `.lila`
 * reads, a save leaves an untouched marked file as it is, and `lila export diagram` takes a folder.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli.js';
import { decodeLila, processesOf, withProcesses } from '../../src/project/index.js';
import { keptFromFolder, preservedFromFolder, readProjectFolder, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../project/fixtures/maps-hotel.js';
import { hotelWith, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { pedidoWithRuns } from './export-fixture.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-bom-')); });
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

type Files = Record<string, Uint8Array>;
async function filesUnder(root: string, prefix = ''): Promise<Files> {
  const out: Files = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(out, await filesUnder(root, `${prefix}${entry.name}/`));
    else out[`${prefix}${entry.name}`] = new Uint8Array(await readFile(join(root, prefix, entry.name)));
  }
  return out;
}
/** `files` as a folder holds them: a manifest without the `engine` only a `.lila` has. */
function asSaved(files: Files): Files {
  const { engine: _, ...manifest } = JSON.parse(strFromU8(files['lila-project.json']!)) as Record<string, unknown>;
  return { ...files, 'lila-project.json': strToU8(`${JSON.stringify(manifest, null, 2)}\n`) };
}
async function folderOf(files: Files, name: string): Promise<string> {
  const root = join(dir, name);
  for (const [entry, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(root, entry)), { recursive: true });
    await writeFile(join(root, entry), bytes);
  }
  return root;
}
const BOM = '\uFEFF';
/** Every file with a mark, and every JSON file formatted as no writer of Lila formats it. */
const marked = (files: Files, marks = BOM): Files => Object.fromEntries(Object.entries(files).map(([name, bytes]) => {
  // `strFromU8` drops a mark, so the text never ends with more than the ones added here.
  const text = strFromU8(bytes);
  const body = name.endsWith('.json') && !name.startsWith('maps/') ? JSON.stringify(JSON.parse(text), null, '\t').replaceAll('\n', '\r\n') : text;
  return [name, strToU8(marks + body)];
}));

/** A version 1 project with a run, and a version 3 one with a catalog, a map and measurements. */
const PROJECTS: Record<string, () => Promise<Files>> = {
  'version 1': async () => {
    await pedidoWithRuns(join(dir, 'pedido.lila'), ['as-is']);
    return asSaved(unzipSync(await readFile(join(dir, 'pedido.lila'))));
  },
  'version 3': async () => {
    const run = (await PROJECTS['version 1']!())['runs/run-1.result.json']!;
    return asSaved(unzipSync(await hotelWith({
      [TIME_ENTRY]: TIME,
      [SATISFACTION_ENTRY]: SATISFACTION,
      [HOTEL_MAP_ENTRY]: HOTEL_MAP,
      'processes/check-out/as-is.scenario.json': '{\n  "name": "As is"\n}\n',
      'processes/check-out/runs/run-1.result.json': strFromU8(run),
    })));
  },
};

describe.each(Object.keys(PROJECTS))('a marked project folder, %s (#1070)', (version) => {
  it('reads as its .lila does, and as without the marks', async () => {
    const files = await PROJECTS[version]!();
    const plain = (await readProjectFolder(await folderOf(files, 'plain'))).document;
    const read = await readProjectFolder(await folderOf(marked(files), 'marked'));
    expect(read.problems).toEqual((await readProjectFolder(join(dir, 'plain'))).problems);
    expect(read.document).toEqual(plain);
    const lila = decodeLila(zipSync(marked(files)));
    expect(processesOf(read.document)).toEqual(processesOf(lila));
    expect([read.document.catalog, read.document.maps, read.document.measurements]).toEqual([lila.catalog, lila.maps, lila.measurements]);
  });

  it('keeps every byte on a save that changes nothing, with and without overwrite', async () => {
    const files = marked(await PROJECTS[version]!());
    const root = await folderOf(files, 'marked');
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, document);
    expect(await filesUnder(root)).toEqual(files);
    await writeProjectFolder(root, document, { overwrite: true });
    expect(await filesUnder(root)).toEqual(files);
  });

  it('writes a changed scenario, and only it, without the mark', async () => {
    const files = marked(await PROJECTS[version]!());
    const root = await folderOf(files, 'marked');
    const { document } = await readProjectFolder(root);
    const all = processesOf(document);
    const at = all.findIndex((process) => Object.keys(process.scenarios).length > 0);
    const first = all[at]!;
    const name = Object.keys(first.scenarios)[0]!;
    const scenarios = { ...first.scenarios, [name]: { ...first.scenarios[name], name: 'Renamed' } };
    const changed = version === 'version 1'
      ? { ...document, scenarios }
      : withProcesses(document, all.map((p) => (p === first ? { ...p, scenarios } : p)), { repository: true });
    await writeProjectFolder(root, changed);
    const entry = version === 'version 1' ? name : `processes/${first.slug}/${name}`;
    const after = await filesUnder(root);
    expect(strFromU8(after[entry]!)).toContain('Renamed');
    expect(after[entry]![0]).toBe('{'.charCodeAt(0));
    expect({ ...after, [entry]: files[entry] }).toEqual(files);
  });

  it('copies to a .lila and to a folder, and both read the same', async () => {
    const root = await folderOf(marked(await PROJECTS[version]!()), 'marked');
    const { document, kept } = await readProjectFolder(root);
    const file = join(dir, 'copy.lila');
    await writeLilaFile(file, document, { saveAs: true, preserved: await preservedFromFolder(root, kept, document) });
    const lila = decodeLila(await readFile(file));
    expect(processesOf(lila)).toEqual(processesOf(document));
    const copy = join(dir, 'copy');
    await mkdir(copy);
    await writeProjectFolder(copy, document, { saveAs: true, kept: keptFromFolder(root, kept) });
    expect(processesOf((await readProjectFolder(copy)).document)).toEqual(processesOf(document));
  });

  it('drops one mark only: a second one is read as a .lila reads it', async () => {
    const files = marked(await PROJECTS[version]!(), BOM + BOM);
    const scenario = Object.keys(files).find((name) => name.endsWith('.scenario.json'))!;
    const read = await readProjectFolder(await folderOf({ ...(await PROJECTS[version]!()), [scenario]: files[scenario]! }, 'twice'));
    expect(read.problems.map((problem) => problem.file)).toContain(scenario);
  });
});

describe('the CLI over marked files (#1070)', () => {
  const quiet = (): { out: () => string; err: () => string } => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    return { out: () => out.mock.calls.join('\n'), err: () => err.mock.calls.join('\n') };
  };

  it('runs a marked loose scenario file', async () => {
    const root = await folderOf(marked(await PROJECTS['version 1']!()), 'pedido');
    quiet();
    expect(await main(['run', join(root, 'model.bpmn'), join(root, 'as-is.scenario.json'), '--replications', '1'])).toBe(0);
  });

  it('draws the diagram of a folder, by itself or by its manifest, as of its .lila', async () => {
    const files = await PROJECTS['version 1']!();
    const root = await folderOf(marked(files), 'pedido');
    quiet();
    for (const [from, to] of [[join(dir, 'pedido.lila'), 'lila.svg'], [root, 'folder.svg'], [join(root, 'lila-project.json'), 'manifest.svg']] as const) {
      expect(await main(['export', 'diagram', from, '--out', join(dir, to)])).toBe(0);
    }
    const svg = await readFile(join(dir, 'lila.svg'), 'utf8');
    expect(await readFile(join(dir, 'folder.svg'), 'utf8')).toBe(svg);
    expect(await readFile(join(dir, 'manifest.svg'), 'utf8')).toBe(svg);
    expect(await main(['export', 'diagram', root, '--overlay', 'bottlenecks', '--out', join(dir, 'overlay.svg')])).toBe(0);
    // No file of the project is a destination.
    expect(await main(['export', 'diagram', root, '--out', join(root, 'model.bpmn'), '--force'])).toBe(1);
  });

  it.each([
    ['en', 'is not a .lila project or a project folder', 'a .lila project or a project folder'],
    ['es', 'no es un proyecto .lila ni una carpeta de proyecto', 'un proyecto .lila o de una carpeta de proyecto'],
  ])('says that a folder takes --overlay and --process too, on a loose .bpmn (%s)', async (locale, overlay, slug) => {
    const bpmn = join(await folderOf({ 'm.bpmn': strToU8('<x/>') }, 'loose'), 'm.bpmn');
    const { err } = quiet();
    expect(await main(['export', 'diagram', bpmn, '--overlay', 'heatmap', '--lang', locale])).toBe(1);
    expect(err()).toContain(overlay);
    expect(await main(['export', 'diagram', bpmn, '--process', 'x', '--lang', locale])).toBe(1);
    expect(err()).toContain(slug);
  });

  it.each(['en', 'es'])('refuses a folder that is not a project with a message (%s)', async (locale) => {
    const root = await folderOf({ 'model.bpmn': strToU8('<x/>') }, 'loose');
    const { err } = quiet();
    expect(await main(['export', 'diagram', root, '--lang', locale])).toBe(1);
    expect(err()).toContain('lila-project.json');
    expect(err()).not.toContain('EISDIR');
  });
});
