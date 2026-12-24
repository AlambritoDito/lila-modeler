import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { adoptReference, asVersion3, decodeLila, decodeLilaArchive, encodeLila, JSON_DEPTH, JSON_SMALL, JSON_VALUES, createVersion, localizedReason, measurementFileText, processesOf, readProjectDocument, storedRun, type ProjectDocument } from '../../src/project/index.js';
import { parseProjectEntry, parseProjectJson, roomToRead } from '../../src/project/json-bounds.js';
import { createLilaProject, readProjectFolder, writeLilaFile, writeProjectFolder, writeProjectFolderScenario } from '../../src/project-fs/index.js';
import { openLilaProcess, writeLilaProject } from '../../src/project-fs/input.js';

const example = unzipSync(readFileSync(new URL('../../../../examples/pedido.lila', import.meta.url)));
const pad = ' '.repeat(JSON_SMALL);
const deep = `${'['.repeat(JSON_DEPTH + 1)}${']'.repeat(JSON_DEPTH + 1)}${pad}`;
const wide = `[${'{},'.repeat(JSON_VALUES / 2)}{}]`;

describe('parseProjectJson', () => {
  test('refuses a long text over a bound, before parsing it', () => {
    expect(() => parseProjectJson(deep)).toThrow(`nested more than ${JSON_DEPTH} levels`);
    expect(() => parseProjectJson(wide)).toThrow('too many values');
    // Never closed: `JSON.parse` would not get to complain.
    expect(() => parseProjectJson('['.repeat(JSON_SMALL + 1))).toThrow('nested');
  });

  test('does not count what a string holds, escaped quotes and backslashes included', () => {
    const text = JSON.stringify({ a: `\\"${'[{,'.repeat(JSON_SMALL)}\\`, b: 'x\\' });
    expect(parseProjectJson(text)).toEqual(JSON.parse(text));
    expect(() => parseProjectJson(`{"a":"${'['.repeat(JSON_SMALL)}`)).toThrow(SyntaxError);
  });

  test('a short text and ordinary broken JSON are as with JSON.parse', () => {
    const short = `${'['.repeat(5_000)}${']'.repeat(5_000)}`;
    expect(() => parseProjectJson(short)).not.toThrow();
    for (const text of ['{"a":', `{"a":1,}${pad}`]) {
      let expected = '';
      try {
        JSON.parse(text);
      } catch (error) {
        expected = (error as Error).message;
      }
      expect(() => parseProjectJson(text)).toThrow(expected);
    }
  });

  test('the reason in Spanish', () => {
    let reason = '';
    try {
      parseProjectJson(deep);
    } catch (error) {
      reason = (error as Error).message;
    }
    expect(localizedReason(`${reason} Not loaded; kept as is.`, 'es')).toBe(
      `el JSON está anidado a más de ${JSON_DEPTH} niveles, más de lo que necesita un archivo de proyecto; no se analizó. No se cargó; se conserva tal cual.`,
    );
    expect(localizedReason(reason, 'en')).toBe(reason);
    expect(localizedReason('other', 'es')).toBe('other');
  });
});

describe('a project that holds such a file (#1080)', () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
  const folderOf = async (entries: Record<string, Uint8Array>): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-bounds-'));
    dirs.push(dir);
    for (const [name, bytes] of Object.entries(entries)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
    return dir;
  };
  const files = ['catalog/document/x.json', 'x.scenario.json', 'runs/x.result.json', 'records/kpi-observation/x.json'];
  // Each would be read, or left out for another reason, were the unknown field not too deep.
  const hostileWith = (nested: string): Record<string, string> => ({
    'catalog/document/x.json': `{"type":"document","id":"x","name":"X","revision":1,"extra":${nested}}`,
    'x.scenario.json': `{"version":1,"extra":${nested}}`,
    'runs/x.result.json': `{"id":"x","extra":${nested}}`,
    'records/kpi-observation/x.json': `{"formatVersion":1,"type":"kpi-observation","id":"x","measurements":[],"extra":${nested}}`,
  });
  const entriesWith = (hostile: Record<string, string>): Record<string, Uint8Array> => ({
    ...example,
    ...Object.fromEntries(files.map((name) => [name, strToU8(hostile[name]!)])),
  });
  const reason = `nested more than ${JSON_DEPTH} levels`;

  // A short one too (#1414): 1,000 levels in 2 KB, which a save would indent past `JSON_SMALL`.
  const sizes = [['long', deep], ['short', `${'['.repeat(1_000)}${']'.repeat(1_000)}`]] as const;

  test.each(sizes)('.lila, %s: each is left out, explained without its content and kept byte for byte', (_, nested) => {
    const hostile = hostileWith(nested);
    const entries = entriesWith(hostile);
    const { document, preserved } = decodeLilaArchive(zipSync(entries));
    expect(document.problems?.map((p) => p.file).sort()).toEqual([...files].sort());
    for (const problem of document.problems ?? []) {
      expect(problem.message).toContain(reason);
      expect(problem.message).not.toContain('[');
    }
    const saved = unzipSync(encodeLila(document, preserved));
    // An unreadable scenario or run moves with its process when the project becomes a repository (#725).
    for (const name of files) {
      const kept = Object.entries(saved).find(([written]) => written.endsWith(name))?.[1];
      expect([name, kept && strFromU8(kept) === hostile[name]]).toEqual([name, true]);
    }
  });

  test.each(sizes)('folder, %s: the same', async (_, nested) => {
    const hostile = hostileWith(nested);
    const entries = entriesWith(hostile);
    const dir = await folderOf(entries);
    const { document, problems } = await readProjectFolder(dir);
    expect(problems.map((p) => p.file).sort()).toEqual([...files].sort());
    for (const problem of problems) expect(problem.message).toContain(reason);
    await writeProjectFolder(dir, document);
    // The catalog makes it a repository: the scenario and the run move with their process (#1441).
    const { slug } = processesOf((await readProjectFolder(dir)).document)[0]!;
    for (const name of files) {
      const now = /scenario|^runs/.test(name) ? `processes/${slug}/${name}` : name;
      expect((await readFile(join(dir, now), 'utf8')) === hostile[name]).toBe(true);
    }
  });

  test.each([1, 3])('a version %i manifest is refused with its code', async (version) => {
    const document = decodeLila(zipSync(example));
    const made = version === 1 ? example : unzipSync(encodeLila(asVersion3(document)));
    const manifest = strFromU8(made['lila-project.json']!).replace('{', `{"x":${deep},`);
    const broken = { ...made, 'lila-project.json': strToU8(manifest) };
    expect(() => decodeLila(zipSync(broken))).toThrow(expect.objectContaining({ code: 'LILA-MANIFEST' }));
    const dir = await folderOf(broken);
    await expect(readProjectFolder(dir)).rejects.toMatchObject({ code: 'E-MANIFEST', message: expect.stringContaining('anidado') });
  });

  // `markedOriginal` reads the file on disk to keep the bytes of a marked one (#1070).
  test('a save does not parse such a file that starts with a byte order mark', async () => {
    const dir = await folderOf({ ...example, 'x.scenario.json': strToU8(`\uFEFF{"version":1,"extra":${deep}}`) });
    const document = decodeLila(zipSync(example));
    const parse = vi.spyOn(JSON, 'parse');
    try {
      await writeProjectFolder(dir, { ...document, scenarios: { ...document.scenarios, 'x.scenario.json': { version: 1 } } }, { overwrite: true });
      expect(parse.mock.calls.filter(([text]) => text.length > JSON_SMALL)).toHaveLength(0);
    } finally {
      parse.mockRestore();
    }
    expect(await readFile(join(dir, 'x.scenario.json'), 'utf8')).toContain('"version": 1');
  });

  test('«Save as» does not write over a folder whose only file is such a manifest', async () => {
    const manifest = `{"version":1,"id":"another","extra":${deep}}`;
    const dir = await folderOf({ 'lila-project.json': strToU8(manifest) });
    await expect(writeProjectFolder(dir, decodeLila(zipSync(example)), { saveAs: true })).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
    expect((await readFile(join(dir, 'lila-project.json'), 'utf8')) === manifest).toBe(true);
  });
});

describe('what Lila writes is read, however large (#1080)', () => {
  test('a run of a model of 14,000 tasks, also once another tool minifies it', () => {
    const base = decodeLila(zipSync(example));
    const scenario = base.scenarios['as-is.scenario.json']!;
    const ir = Object.keys((scenario['elements'] ?? {}) as object);
    expect(ir.length).toBeGreaterThan(0);
    const stat = { min: 0, max: 0, mean: 0, total: 0 };
    const sd = { ...stat, sd: 0 };
    const percentiles = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
    const tasks = Array.from({ length: 14_000 }, (_, i) => i);
    const run = storedRun({
      id: 'big',
      scenarioName: 'as-is.scenario.json',
      xml: base.model.xml,
      scenario: { ...scenario, model: 'model.bpmn' },
      modelRevision: 1,
      scenarioRevision: 1,
      result: {
        // The members `simulate` gives an element, a flow and a resource.
        elements: Object.fromEntries(
          tasks.map((i) => [`T${i}`, { started: 0, completed: 0, processing: stat, resourceWait: sd, offHoursWait: sd, queueLength: { mean: 0, max: 0 }, fixedCostTotal: 0 }]),
        ),
        flows: Object.fromEntries(tasks.map((i) => [`F${i}`, { count: 0 }])),
        resources: Object.fromEntries(tasks.map((i) => [`r${i}`, { utilization: 0, busyTime: 0, fixedCost: 0, unitCost: 0, totalCost: 0 }])),
        process: { started: 0, completed: 0, inFlight: 0, cycleTime: percentiles, waitTime: percentiles, throughputPerHour: 0, costPerCase: 0, totalCost: 0, byEndEvent: {} },
        bottlenecks: [],
        // Most of a run with replications: some twenty KPIs a task.
        replications: {
          count: 5,
          kpis: Object.fromEntries(Array.from({ length: 280_000 }, (_, i) => [`element.T${i % 14_000}.kpi${i}`, { mean: 0, n: 5, sd: 0, ci95: [0, 0] as [number, number] }])),
        },
        warnings: [],
      },
    });
    const written = unzipSync(encodeLila({ ...base, runs: [run] }));
    const text = strFromU8(written['runs/big.result.json']!);
    const minified = JSON.stringify(JSON.parse(text));
    expect(minified.match(/[,[{]/g)!.length).toBeGreaterThan(JSON_VALUES);
    for (const each of [text, minified]) {
      const read = decodeLila(zipSync({ ...written, 'runs/big.result.json': strToU8(each) }));
      expect(read.problems ?? []).toEqual([]);
      expect(read.runs).toHaveLength(1);
    }
  }, 120_000);

  test('a measurement file, the densest one, past the values any text may hold', () => {
    const measurements = Array.from({ length: 700_000 }, (_, i) => ({ date: '2026-01-01', value: i }));
    const text = measurementFileText({ formatVersion: 1, type: 'kpi-observation', id: 'x', measurements });
    expect(text.split(',').length + text.split('{').length).toBeGreaterThan(JSON_VALUES);
    expect(() => parseProjectJson(text)).not.toThrow();
  });
});

describe('a save writes nothing that the next open leaves out (#1414)', () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
  const temporary = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-deep-'));
    dirs.push(dir);
    return dir;
  };
  /** A draft scenario that is `levels` deep, its root object included. */
  const scenario = (levels: number): Record<string, unknown> => ({ version: 1, extra: JSON.parse(`${'['.repeat(levels - 1)}${']'.repeat(levels - 1)}`) as unknown });
  const holding = (levels: number) => {
    const document = decodeLila(zipSync(example));
    return { ...document, scenarios: { ...document.scenarios, 'x.scenario.json': scenario(levels) } };
  };
  const tooDeep = `"x.scenario.json" is nested more than ${JSON_DEPTH} levels deep`;

  test('a scenario at the bound is written and read back, in a `.lila` and in a folder', async () => {
    const document = holding(JSON_DEPTH);
    expect(decodeLila(encodeLila(document)).scenarios['x.scenario.json']).toEqual(scenario(JSON_DEPTH));
    const dir = await temporary();
    await writeProjectFolder(dir, document);
    const read = await readProjectFolder(dir);
    expect(read.problems).toEqual([]);
    expect(read.document.scenarios['x.scenario.json']).toEqual(scenario(JSON_DEPTH));
  });

  test.each([JSON_DEPTH + 1, 100_000])('one of %i levels is refused and nothing is written', async (levels) => {
    const document = holding(levels);
    expect(() => encodeLila(document)).toThrow(tooDeep);
    const dir = await temporary();
    await expect(writeProjectFolder(dir, document)).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringContaining('No se escribió nada') });
    expect(await readdir(dir)).toEqual([]);
  });

  test('`create_project` refuses such a draft in the language of the call', async () => {
    const path = join(await temporary(), 'x.lila');
    const request = { path, name: 'X', bpmn: strFromU8(example['model.bpmn']!), scenarios: [{ name: 'x', scenario: scenario(JSON_DEPTH + 1) }] };
    await expect(createLilaProject(request)).rejects.toThrow(`${tooDeep}, so the next open would leave it out. Nothing was written.`);
    await expect(createLilaProject({ ...request, locale: 'es' })).rejects.toThrow('No se escribió nada.');
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  // The manifest is read at any depth when short, so no save may indent it past `JSON_SMALL`.
  const nested = (levels: number): string => `${'['.repeat(levels)}${']'.repeat(levels)}`;
  const version3 = unzipSync(encodeLila(asVersion3(decodeLila(zipSync(example)))));
  // Each member a save writes back as found, or dropped.
  const manifests: [string, Record<string, Uint8Array>, (levels: number) => string][] = (
    [
      ['an unknown member', example, '{', (deep: string) => `{"x":${deep},`],
      ['an unknown member of version 3', version3, '{', (deep: string) => `{"x":${deep},`],
      ['`limits.x`', version3, '{', (deep: string) => `{"limits":{"x":${deep}},`],
      ['`limits`, not an object', version3, '{', (deep: string) => `{"limits":${deep},`],
      ['`scenarioRevisions.x`', example, '"scenarioRevisions": {', (deep: string) => `"scenarioRevisions": {"x":${deep},`],
    ] as const
  ).map(([what, made, at, put]) => [
    what,
    made,
    (levels) => {
      const text = strFromU8(made['lila-project.json']!);
      expect(text).toContain(at);
      return text.replace(at, put(nested(levels)));
    },
  ]);
  const folderWith = async (entries: Record<string, Uint8Array>): Promise<string> => {
    const dir = await temporary();
    for (const [name, bytes] of Object.entries(entries)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
    return dir;
  };

  test.each(manifests)('a short deep manifest (%s) still opens, and so does what a save makes of it', async (_, made, manifest) => {
    const entries = { ...made, 'lila-project.json': strToU8(manifest(1_000)) };
    const read = decodeLilaArchive(zipSync(entries));
    const saved = encodeLila(read.document, read.preserved);
    expect(unzipSync(saved)['lila-project.json']!.length).toBeLessThan(JSON_SMALL);
    expect(decodeLila(saved).scenarios).toEqual(read.document.scenarios);

    const dir = await folderWith(entries);
    const first = await readProjectFolder(dir);
    await writeProjectFolder(dir, first.document);
    // `patch_scenario` writes the manifest it read, every member of it.
    const scenarios = join(dir, strFromU8(made['lila-project.json']!).includes('"processes"') ? `processes/${processesOf(first.document)[0]!.slug}` : '.');
    const scenario = { ...first.document.scenarios['as-is.scenario.json'], name: 'changed' };
    await writeProjectFolderScenario(join(scenarios, 'as-is.scenario.json'), scenario);
    expect((await readFile(join(dir, 'lila-project.json'))).length).toBeLessThan(JSON_SMALL);
    const again = await readProjectFolder(dir);
    expect(again.document.scenarios['as-is.scenario.json']).toEqual(scenario);
    await writeProjectFolder(dir, again.document);
    expect((await readProjectFolder(dir)).document.scenarios).toEqual(again.document.scenarios);
  });

  test.each(manifests.slice(2))('one too deep to be written at all (%s) is refused, and nothing is written', async (what, made, manifest) => {
    const entries = { ...made, 'lila-project.json': strToU8(manifest(100_000)) };
    const refusal = 'lila-project.json" would be nested too deeply';
    // The `.lila` reader keeps only the revisions that are numbers, so only `limits` reaches its writer.
    if (!what.includes('scenarioRevisions')) {
      const read = decodeLilaArchive(zipSync(entries));
      expect(() => encodeLila(read.document, read.preserved)).toThrow(refusal);
    }

    const dir = await folderWith(entries);
    const first = await readProjectFolder(dir);
    await expect(writeProjectFolder(dir, first.document)).rejects.toThrow('No se escribió nada.');
    const listed = await readdir(dir, { recursive: true });
    expect((await readFile(join(dir, 'lila-project.json'), 'utf8')) === manifest(100_000)).toBe(true);
    expect(listed.sort()).toEqual([...new Set(Object.keys(entries).flatMap((name) => name.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))))].sort());
  });

  // #1441, for a file that is JSON and only too deep: both it and one of a free name are kept, and reported.
  test('the upgrade of a version 1 folder keeps such scenarios beside the saved one', async () => {
    const text = `{"version":1,"extra":${nested(1_000)}}`;
    const dir = await folderWith({ ...example, 'as-is.scenario.json': strToU8(text), 'other.scenario.json': strToU8(text) });
    const { document, problems } = await readProjectFolder(dir);
    expect(problems.map((p) => p.file).sort()).toEqual(['as-is.scenario.json', 'other.scenario.json']);
    const mine = { version: 1, name: 'mine' };
    await writeProjectFolder(dir, asVersion3({ ...document, scenarios: { ...document.scenarios, 'as-is.scenario.json': mine } }));
    const read = await readProjectFolder(dir);
    expect(read.document.scenarios['as-is.scenario.json']).toEqual(mine);
    const kept = ['as-is.unreadable.scenario.json', 'other.scenario.json'].map((name) => `processes/pedido/${name}`);
    expect(read.problems.map((p) => p.file).sort()).toEqual(kept);
    for (const name of kept) expect(await readFile(join(dir, name), 'utf8')).toBe(text);
  });

  // The catalog does not hold the object, so it can be adopted again under the same id and path.
  test('no save writes over such a catalog object', async () => {
    const file = 'catalog/role/a.json';
    const text = `{"type":"role","id":"a","name":"A","revision":1,"extra":${nested(1_000)}}`;
    const entries = { ...version3, [file]: strToU8(text) };
    const { document, preserved } = decodeLilaArchive(zipSync(entries));
    const adopted = (await adoptReference(document, { type: 'role', ref: 'a' })).document;
    expect(() => encodeLila(adopted, preserved)).toThrow(file);
    const dir = await folderWith(entries);
    const read = (await readProjectFolder(dir)).document;
    await expect(writeProjectFolder(dir, (await adoptReference(read, { type: 'role', ref: 'a' })).document)).rejects.toMatchObject({ code: 'E-DOCUMENTO' });
    expect(await readFile(join(dir, file), 'utf8')).toBe(text);
  });
});

// A run, catalog object, measurement file or version card comes this way from a `.lila.json` or from
// browser storage, as a document; a scenario also from a file whose padding let it be read.
describe('what a writer composes, the next open reads (#1440)', () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
  const temporary = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-written-'));
    dirs.push(dir);
    return dir;
  };
  const folderWith = async (entries: Record<string, Uint8Array>): Promise<string> => {
    const dir = await temporary();
    for (const [name, bytes] of Object.entries(entries)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
    return dir;
  };
  const base = decodeLila(zipSync(example));
  const percentiles = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
  const run = (extra: unknown) => ({
    ...storedRun({
      id: 'r',
      scenarioName: 'as-is.scenario.json',
      xml: base.model.xml,
      scenario: { ...base.scenarios['as-is.scenario.json'], model: 'model.bpmn' },
      modelRevision: 1,
      scenarioRevision: 1,
      result: {
        elements: {},
        flows: {},
        resources: {},
        process: { started: 0, completed: 0, inFlight: 0, cycleTime: percentiles, waitTime: percentiles, throughputPerHour: 0, costPerCase: 0, totalCost: 0, byEndEvent: {} },
        bottlenecks: [],
        warnings: [],
      },
    }),
    extra,
  });
  const card = (extra: unknown) => ({
    formatVersion: 1 as const,
    type: 'process-version' as const,
    id: 'v1',
    process: 'pedido',
    processName: 'Order',
    name: 'One',
    createdAt: '2026-01-01T00:00:00Z',
    state: 'draft' as const,
    files: [{ name: 'model.bpmn', size: 1, sha256: '0'.repeat(64) }],
    extra,
  });
  /** A document as a `.lila.json` gives it, whose one entry of each kind holds `extra`. */
  const kinds: [string, string, (extra: unknown) => ProjectDocument][] = [
    ['run', 'runs/r.result.json', (extra) => ({ ...base, runs: [run(extra)] })],
    ['catalog object', 'catalog/role/a.json', (extra) => asVersion3({ ...base, catalog: [{ type: 'role', id: 'a', name: 'A', revision: 1, extra }] })],
    [
      'measurement file',
      'records/kpi-observation/k.json',
      (extra) => asVersion3({ ...base, measurements: [{ formatVersion: 1, type: 'kpi-observation', id: 'k', measurements: [{ date: '2026-01-01', value: 1, source: 'manual', extra }] }] }),
    ],
    ['version card', 'records/process-version/v1.json', (extra) => asVersion3({ ...base, versions: [card(extra)] })],
  ];
  /** `levels` arrays and objects, the one that holds them not counted. */
  const nest = (levels: number): unknown => JSON.parse(`${'['.repeat(levels)}${']'.repeat(levels)}`);
  const deeply = 'is nested more than 100 levels deep, so the next open would leave it out. Nothing was written.';

  const refused = async (document: ProjectDocument, file: string, why: string): Promise<void> => {
    const read = readProjectDocument(document);
    let message = '';
    try {
      encodeLila(read);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`${file}" ${why}`);
    expect(localizedReason(message, 'es')).toContain('No se escribió nada.');
    const dir = await temporary();
    await expect(writeProjectFolder(dir, read)).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: localizedReason(message, 'es') });
    expect(await readdir(dir)).toEqual([]);
  };

  test.each(kinds)('a %s nested too deeply is refused by name and nothing is written', async (_, file, document) => {
    for (const levels of [JSON_DEPTH, 100_000]) await refused(document(nest(levels)), file, deeply);
  }, 60_000);

  /** Each entry of a `.lila` or a folder, as bytes. */
  const inFolder = async (dir: string): Promise<Record<string, string>> => {
    const names = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    return Object.fromEntries(await Promise.all(names.sort().map(async (name) => [name, await readFile(name, 'utf8')])));
  };
  const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

  // The document alone, as a `.lila.json` or the desktop's recovery copy writes it.
  test.each(kinds)('a %s with more values than its indented text may hold is written with room for them', async (_, file, document) => {
    const made = readProjectDocument(document(new Array(JSON_VALUES).fill(0)));
    const saved = encodeLila(made);
    const entry = strFromU8(Object.entries(unzipSync(saved)).find(([name]) => name.endsWith(file))![1]);
    // Eight characters a value, no more: the smallest text the reader takes.
    expect(entry.length).toBe(8 * entry.replace(/"(?:\\.|[^"\\])*"/g, '').match(/[,[{]/g)!.length);
    const read = decodeLilaArchive(saved);
    expect(read.document.problems ?? []).toEqual([]);
    expect(same(encodeLila(read.document, read.preserved), saved)).toBe(true);
    expect(same(encodeLila(read.document), saved)).toBe(true);

    const dir = await temporary();
    await writeProjectFolder(dir, made);
    const first = await inFolder(dir);
    const folder = await readProjectFolder(dir);
    expect(folder.problems).toEqual([]);
    await writeProjectFolder(dir, folder.document);
    expect(await inFolder(dir)).toEqual(first);
  }, 60_000);

  test('space is added only past the values any text may hold, and as little as is read', () => {
    const text = (values: number): string => `${JSON.stringify({ x: new Array(values - 1).fill(0) }, null, 2)}\n`;
    const at = text(JSON_VALUES);
    expect(roomToRead(at)).toBe(0);
    const over = text(JSON_VALUES + 1);
    const room = roomToRead(over) as number;
    expect(over.length + room).toBe(8 * (JSON_VALUES + 1));
    expect(() => parseProjectEntry(over + ' '.repeat(room))).not.toThrow();
    expect(() => parseProjectEntry(over + ' '.repeat(room - 1))).toThrow('too many values');
    // Past the longest text a reader takes, no space helps.
    expect(roomToRead(`[${'0,'.repeat(2 ** 26)}0]`)).toBe('values');
  }, 60_000);

  test.each(kinds)('a %s at the depth bound is written and read back', async (_, __, document) => {
    // The deepest holds `extra` three arrays and objects down: file, list, measurement.
    const made = readProjectDocument(document(nest(JSON_DEPTH - 3)));
    expect(decodeLila(encodeLila(made)).problems ?? []).toEqual([]);
    const dir = await temporary();
    await writeProjectFolder(dir, made);
    expect((await readProjectFolder(dir)).problems).toEqual([]);
  });

  // 22 MB of text, 11 characters a value: read. Written indented it has 7, over the bound.
  const padded = `{"version":1,"x":[${'0,         '.repeat(JSON_VALUES)}0]}`;
  const holding = { ...example, 'x.scenario.json': strToU8(padded) };

  test('a padded scenario is saved with room for its values, and saved again the same', async () => {
    const { document, preserved } = decodeLilaArchive(zipSync(holding));
    expect(document.problems ?? []).toEqual([]);
    for (const saved of [encodeLila(document, preserved), encodeLila(document)]) {
      const read = decodeLilaArchive(saved);
      expect(read.document.problems ?? []).toEqual([]);
      expect(read.document.scenarios).toEqual(document.scenarios);
      expect(unzipSync(saved)['x.scenario.json']!.length).toBeLessThan(padded.length);
      expect(same(encodeLila(read.document, read.preserved), saved)).toBe(true);
    }

    const dir = await folderWith(holding);
    await writeProjectFolder(dir, (await readProjectFolder(dir)).document);
    const first = await inFolder(dir);
    const again = await readProjectFolder(dir);
    expect(again.problems).toEqual([]);
    expect(again.document.scenarios).toEqual(document.scenarios);
    await writeProjectFolder(dir, again.document);
    expect(await inFolder(dir)).toEqual(first);
    await writeProjectFolderScenario(join(dir, 'x.scenario.json'), again.document.scenarios['x.scenario.json']);
    expect((await readProjectFolder(dir)).problems).toEqual([]);
  }, 120_000);

  test('a version of such a scenario freezes a file that can be read', async () => {
    const { document } = decodeLilaArchive(zipSync(holding));
    const version3 = asVersion3(document);
    const made = await createVersion(version3, async () => undefined, processesOf(version3)[0]!.id!, { name: '1', createdAt: '2026-01-01T00:00:00.000Z' });
    const frozen = made.document.versionContents![made.id]!.scenarios['x.scenario.json']!;
    expect(parseProjectEntry(frozen)).toEqual(document.scenarios['x.scenario.json']);
    expect(decodeLila(encodeLila(made.document)).problems ?? []).toEqual([]);
  }, 60_000);

  test('the desktop, the CLI and the MCP server name the file of a refused save, each in its language', async () => {
    const file = join(await temporary(), 'x.lila');
    const archive = zipSync(example);
    await writeFile(file, archive);
    const input = await openLilaProcess(file);
    const document = { ...input.document, runs: [run(nest(JSON_DEPTH))] };
    await expect(writeLilaProject(input, document, 'en')).rejects.toThrow(`E-DOCUMENTO: "runs/r.result.json" ${deeply}`);
    await expect(writeLilaProject(input, document, 'es')).rejects.toThrow('E-DOCUMENTO: "runs/r.result.json" está anidado');
    await expect(writeLilaFile(file, document)).rejects.toMatchObject({ code: 'E-DOCUMENTO', message: expect.stringMatching(/^"runs\/r\.result\.json" está anidado/) });
    expect((await readFile(file)).equals(archive)).toBe(true);
  });

  // A save keeps the bytes of these, so it goes on.
  test('a folder whose padded file a save does not rewrite is saved as before', async () => {
    const marked = strToU8(`\uFEFF${padded}`);
    const dir = await folderWith({ ...example, 'x.scenario.json': marked });
    await writeProjectFolder(dir, (await readProjectFolder(dir)).document);
    expect((await readFile(join(dir, 'x.scenario.json'))).equals(Buffer.from(marked))).toBe(true);

    const text = JSON.stringify(run(new Array(JSON_VALUES).fill(0))).replaceAll(',0', ',         0');
    const withRun = await folderWith({ ...example, 'runs/r.result.json': strToU8(text) });
    const read = await readProjectFolder(withRun);
    expect(read.problems).toEqual([]);
    await writeProjectFolder(withRun, read.document);
    expect((await readFile(join(withRun, 'runs/r.result.json'), 'utf8')) === text).toBe(true);
  }, 60_000);
});
