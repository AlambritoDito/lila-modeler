/**
 * #1229, `project/version-compare.ts`: two versions of a process, or a version and its working
 * draft, with their scenarios and their saved results (RM-09, `docs/VERSIONS.md` §§ 6.5, 6.6, 7).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { autoLayout } from '../../src/bpmn/layout.js';
import { parseBpmn } from '../../src/bpmn/parse.js';
import { main } from '../../src/cli.js';
import { compare } from '../../src/core/compare.js';
import { simulate } from '../../src/index.js';
import {
  compareVersions,
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  processesOf,
  storedRun,
  versionFileReader,
  versionRuns,
  withProcesses,
  type ProjectDocument,
  type ReadVersionFile,
  type ScenarioDocument,
  type StoredRun,
  type VersionCard,
  type VersionComparison,
} from '../../src/project/index.js';
import { folderVersionReader, readProjectFolder } from '../../src/project-fs/index.js';
import { parseScenario, resolveExtends, type ResolvedScenario } from '../../src/scenario.js';
import { CHECK_IN } from './fixtures/hotel-pools.js';
import {
  ARCHIVED,
  BILLING_2026,
  contentOf,
  frozenEntry,
  GONE,
  RELEASED,
  versionsHotel,
  versionsHotelLila,
  type VersionsHotel,
} from './fixtures/versions-hotel.js';

vi.mock('../../src/bpmn/parse.js', async (original) => {
  const module = await original<typeof import('../../src/bpmn/parse.js')>();
  return { ...module, parseBpmn: vi.fn(module.parseBpmn) };
});

const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be.scenario.json';

interface Opened {
  document: ProjectDocument;
  read: ReadVersionFile;
}

/** The fixture as a `.lila` is opened, with entries replaced or removed. */
async function opened(extra: Readonly<Record<string, string | null>> = {}): Promise<Opened> {
  const { document, preserved } = decodeLilaArchive(await versionsHotelLila(extra));
  return { document, read: versionFileReader(preserved) };
}

type Scenarios = Record<string, ScenarioDocument>;

/** `document` with one more version of Check-in, its files not saved yet. */
function withVersion(document: ProjectDocument, id: string, model: string, scenarios: Readonly<Record<string, string>>): ProjectDocument {
  const files = [['model.bpmn', model] as const, ...Object.entries(scenarios).sort(([a], [b]) => (a < b ? -1 : 1))];
  const card: VersionCard = {
    formatVersion: 1, type: 'process-version', id, process: CHECK_IN, processName: 'Check-in', name: id,
    createdAt: '2026-12-03T00:00:00.000Z', state: 'draft',
    files: files.map(([name, text]) => ({ name, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') })),
  };
  return {
    ...document,
    versions: [...(document.versions ?? []), card],
    versionContents: { ...document.versionContents, [id]: { model, scenarios: Object.fromEntries(files.slice(1)) } },
  };
}

const nothing: ReadVersionFile = async () => null;
const parsedScenarios = (texts: Readonly<Record<string, string>>): Scenarios =>
  Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, JSON.parse(text) as ScenarioDocument]));

/** A run as the app stores it after simulating scenario `name` of `scenarios` on `xml`. */
async function appRun(
  xml: string,
  scenarios: Scenarios,
  { id = 'run-app', name = AS_IS, revision = 1, seed, replications, savedAt }:
  { id?: string; name?: string; revision?: number; seed?: number; replications?: number; savedAt?: string } = {},
): Promise<StoredRun> {
  const data = parseScenario(resolveExtends(name, (path) => scenarios[path])).data as ResolvedScenario;
  const scenario = { ...data, run: { ...data.run, ...(seed === undefined ? {} : { seed }), ...(replications === undefined ? {} : { replications }) } };
  const { ir } = await parseBpmn(xml, { scenarios: Object.values(scenarios) });
  return storedRun({
    id, scenarioName: name, result: simulate(ir, scenario, { log: false }), xml,
    scenario: scenario as unknown as Record<string, unknown>, modelRevision: revision, scenarioRevision: revision, savedAt,
  });
}

/** `document` with `runs` on Check-in. */
function withRuns(document: ProjectDocument, ...runs: StoredRun[]): ProjectDocument {
  const [checkIn, ...others] = processesOf(document);
  return withProcesses(document, [{ ...checkIn!, runs }, ...others]);
}

let hotel: VersionsHotel;
let m1: string;
let released: Scenarios;
let cliRun: StoredRun;

beforeAll(async () => {
  hotel = await versionsHotel();
  const content = contentOf(hotel, RELEASED);
  m1 = content.model;
  released = parsedScenarios(content.scenarios);

  // `lila run --save` on a project whose working draft is what 1.0 froze.
  const [checkIn, ...others] = processesOf(hotel.document);
  const at10 = withProcesses(hotel.document, [
    { ...checkIn!, model: { ...checkIn!.model, xml: m1, revision: 1 }, scenarios: released, scenarioRevisions: { [AS_IS]: 1, [TO_BE]: 1 } },
    ...others,
  ]);
  const dir = mkdtempSync(join(tmpdir(), 'lila-version-compare-'));
  const file = join(dir, 'hotel.lila');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    writeFileSync(file, encodeLila(at10));
    expect(await main(['run', file, 'as-is', '--process', 'check-in', '--seed', '7', '--replications', '3', '--save'])).toBe(0);
    cliRun = processesOf(decodeLila(new Uint8Array(readFileSync(file))))[0]!.runs[0]!;
  } finally {
    log.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('compareVersions on the versions fixture', () => {
  test('1.0 against the working draft, in the order of § 6.6', async () => {
    const { document, read } = await opened();
    const before = JSON.stringify(document);
    const found = await compareVersions(document, read, RELEASED, null);
    expect(Object.keys(found)).toEqual(['process', 'before', 'after', 'file', 'totals', 'items', 'scenarios']);
    expect(found).toMatchObject({
      process: CHECK_IN,
      before: { version: RELEASED, name: '1.0', state: 'released', integrity: 'ok' },
      after: { draft: true },
      file: [],
      totals: { added: 1, removed: 1, changed: 4, visual: 1 },
    });
    expect(Object.keys(found.before)).toEqual(['version', 'name', 'state', 'integrity']);
    expect('items' in found && found.items.map((item) => item.id)).toEqual(['Task_Key', 'Call_Bill', 'Task_Verify', 'Task_Payment', 'Flow_4', 'Flow_5', 'End_1']);
    expect(JSON.stringify(found)).toContain(
      `"scenarios":[{"name":"${AS_IS}","change":"changed","paths":["/elements/Call_Bill","/elements/Task_Key","/elements/Task_Verify/processingTime/mode"]}]`,
    );
    expect(JSON.stringify(document)).toBe(before);
    expect(JSON.stringify(await compareVersions(document, read, RELEASED, null))).toBe(JSON.stringify(found));
  });

  test('two versions, in the order given', async () => {
    const { document, read } = await opened();
    const there = await compareVersions(document, read, ARCHIVED, RELEASED);
    expect(there).toMatchObject({ before: { version: ARCHIVED }, after: { version: RELEASED }, scenarios: [{ name: TO_BE, change: 'added' }] });
    expect('scenarios' in there && there.scenarios).toHaveLength(1);
    expect(await compareVersions(document, read, RELEASED, ARCHIVED)).toMatchObject({
      before: { version: RELEASED }, after: { version: ARCHIVED }, scenarios: [{ name: TO_BE, change: 'removed' }],
    });
    expect(await compareVersions(document, read, null, RELEASED)).toMatchObject({ before: { draft: true }, after: { version: RELEASED } });
  });

  test('refusals', async () => {
    const { document, read } = await opened();
    await expect(compareVersions(document, read, RELEASED, BILLING_2026)).rejects.toMatchObject({ reason: 'other-process' });
    await expect(compareVersions(document, read, RELEASED, 'version-none00000000')).rejects.toMatchObject({ reason: 'no-version' });
    await expect(compareVersions(document, read, GONE, null)).rejects.toMatchObject({ reason: 'no-process' });
    await expect(compareVersions(document, read, null, null)).rejects.toThrow(RangeError);
  });

  test('a missing model: unreadable, and no member after it', async () => {
    const { document, read } = await opened({ [frozenEntry(RELEASED, 'model.bpmn')]: null });
    const found = await compareVersions(document, read, RELEASED, null, { results: true });
    expect(Object.keys(found)).toEqual(['process', 'before', 'after', 'unreadable']);
    expect(found).toMatchObject({ before: { integrity: 'missing' }, unreadable: [{ side: 'before', reason: 'content-missing' }] });
  });

  test('each side has its own reason, before first', async () => {
    const { document, read } = await opened({ [frozenEntry(RELEASED, 'model.bpmn')]: null, [frozenEntry(ARCHIVED, 'model.bpmn')]: '<a' });
    expect(await compareVersions(document, read, ARCHIVED, RELEASED)).toMatchObject({
      unreadable: [{ side: 'before', reason: 'not-xml' }, { side: 'after', reason: 'content-missing' }],
    });
    expect(await compareVersions(document, read, ARCHIVED, null)).toMatchObject({ unreadable: [{ side: 'before', reason: 'not-xml' }] });
  });

  test('a model changed by hand is compared and says so', async () => {
    const { document, read } = await opened({ [frozenEntry(RELEASED, 'model.bpmn')]: m1.replace('Verify booking', 'Verify it') });
    expect(await compareVersions(document, read, RELEASED, null)).toMatchObject({ before: { integrity: 'changed' }, totals: { changed: 4 } });
  });

  test('a frozen scenario that is no object is unreadable, never removed', async () => {
    const { document, read } = await opened({ [frozenEntry(RELEASED, AS_IS)]: '[]' });
    expect(await compareVersions(document, read, RELEASED, null)).toMatchObject({
      scenarios: [{ name: AS_IS, change: 'unreadable', sides: ['before'] }],
    });
  });

  test('a working scenario left out on opening is unreadable, also when the version lacks it', async () => {
    const { document, read } = await opened({ [`processes/check-in/${TO_BE}`]: '{', [`processes/check-in/${AS_IS}`]: '[]' });
    for (const id of [RELEASED, ARCHIVED]) {
      expect(await compareVersions(document, read, id, null)).toMatchObject({
        scenarios: [
          { name: AS_IS, change: 'unreadable', sides: ['after'] },
          { name: TO_BE, change: 'unreadable', sides: ['after'] },
        ],
      });
    }
  });

  test('a folder project, with the problems of opening it in the document', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lila-version-folder-'));
    try {
      const files = unzipSync(await versionsHotelLila({ [`processes/check-in/${AS_IS}`]: '{' }));
      for (const [name, bytes] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), bytes);
      }
      const { document, problems, kept } = await readProjectFolder(dir);
      const found = await compareVersions({ ...document, problems }, folderVersionReader(dir, kept), RELEASED, null);
      expect(found).toMatchObject({ before: { integrity: 'ok' }, scenarios: [{ name: AS_IS, change: 'unreadable', sides: ['after'] }] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a file at the root is the first process\'s, unless a repository does not know it', async () => {
    const { document, read } = await opened();
    const problems = [{ file: 'old.scenario.json', message: 'bad. Not loaded; kept as is.' }];
    expect(await compareVersions({ ...document, problems }, read, ARCHIVED, null)).toMatchObject({
      scenarios: expect.arrayContaining([{ name: 'old.scenario.json', change: 'unreadable', sides: ['after'] }]) as unknown,
    });
    const stray = [{ file: 'old.scenario.json', message: 'not understood by this version; kept as is.' }];
    expect(JSON.stringify(await compareVersions({ ...document, problems: stray }, read, ARCHIVED, null))).not.toContain('old.scenario');
    expect(JSON.stringify(await compareVersions({ ...document, problems }, read, BILLING_2026, null))).not.toContain('old.scenario');
  });
});

describe('scenarios by JSON pointer (§ 6.5)', () => {
  const compared = async (before: string, after: string, name = AS_IS): Promise<VersionComparison> => {
    const document = withVersion(withVersion(hotel.document, 'version-a', m1, { [name]: before }), 'version-b', m1, { [name]: after });
    return compareVersions(document, nothing, 'version-a', 'version-b');
  };
  const paths = async (before: string, after: string, name?: string): Promise<string[]> => {
    const found = await compared(before, after, name);
    return 'scenarios' in found ? found.scenarios.flatMap((entry) => entry.paths ?? []) : [];
  };

  test('escapes, lists, key order, numbers and duplicate keys', async () => {
    expect(await paths('{"a/b":1,"c~d":{"e":1},"":1}', '{"a/b":2,"c~d":{"e":2},"":2}')).toEqual(['/', '/a~1b', '/c~0d/e']);
    expect(await paths('{"l":[1,{"a":1,"b":2}],"m":[1,2],"o":{}}', '{"o":{},"m":[2,1],"l":[1,{"b":2,"a":1}]}')).toEqual(['/m']);
    expect(await paths('{"a":{"b":1},"c":null}', '{"a":[1]}')).toEqual(['/a', '/c']);
    expect(await paths('{"z":-0,"h":1e2,"d":1,"d":2}', '{"z":0,"h":100,"d":2}')).toEqual([]);
  });

  test('keys and names of every object (#762)', async () => {
    const odd = (n: number): string => `{"elements":{"__proto__":{"v":${n}},"constructor":{"v":${n}}}}`;
    for (const name of ['constructor.scenario.json', '__proto__.scenario.json']) {
      expect(await paths(odd(1), odd(2), name)).toEqual(['/elements/__proto__/v', '/elements/constructor/v']);
    }
    expect(await paths('{"elements":{}}', '{"elements":{"__proto__":{}}}')).toEqual(['/elements/__proto__']);
  });

  const nest = (depth: number, leaf: number, x = 1): string => `${`{"x":${x},"a":`.repeat(depth)}${leaf}${'}'.repeat(depth)}`;

  test('a deep difference keeps its pointer, and a large scenario is listed whole, in time', async () => {
    expect(await paths(nest(40_000, 1), nest(40_000, 2))).toEqual([`/${Array(40_000).fill('a').join('/')}`]);
    const wide = (value: number): string => `{${Array.from({ length: 100_000 }, (_, i) => `"k${i}":{"v":${value}}`).join(',')}}`;
    const started = performance.now();
    expect(await paths(wide(1), wide(2))).toHaveLength(100_000);
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  /** Every difference is a pointer of `found` or lies under one. */
  const covers = (found: readonly string[], pointer: string): boolean => found.some((at) => pointer === at || pointer.startsWith(`${at}/`));
  const length = (found: readonly string[]): number => found.reduce((sum, at) => sum + at.length, 0);

  test('long keys over many differences: the ancestor stands for them, with the sides swapped too', async () => {
    const long = 'k'.repeat(400_000);
    const many = (prefix: string, v: number): string =>
      `{"extra":{"${long}":{${Array.from({ length: 20_000 }, (_, i) => `"${prefix}${i}":1`).join(',')}}},"v":{"w":${v}}}`;
    const there = await paths(many('a', 1), many('b', 2));
    expect(there).toEqual([`/extra/${long}`, '/v/w']);
    expect(await paths(many('b', 2), many('a', 1))).toEqual(there);
  });

  test('a difference at every level of a hostile nesting is bounded and none is dropped', async () => {
    const [one, two] = [nest(40_000, 1, 1), nest(40_000, 2, 2)];
    const found = await paths(one, two);
    expect(await paths(two, one)).toEqual(found);
    expect(length(found)).toBeLessThan(1_000_000 + 8 * 200_000);
    expect(found.length).toBeGreaterThan(100);
    for (const depth of [0, 1, 99, 39_999]) expect(covers(found, `${'/a'.repeat(depth)}/x`)).toBe(true);
    expect(covers(found, '/a'.repeat(40_000))).toBe(true);
  });
});

test('`results`: 1.0 against the draft', async () => {
  const { document, read } = await opened();
  const draft = processesOf(document)[0]!;
  const current = await appRun(draft.model.xml, draft.scenarios as Scenarios, { id: 'run-draft', revision: 2 });
  const withBoth = withRuns(document, cliRun, current);
  const found = await compareVersions(withBoth, read, RELEASED, null, { results: true });
  expect(Object.keys(found).at(-1)).toBe('results');
  if (!('results' in found) || found.results === undefined) throw new Error('no results');
  expect(found.results).toEqual([
    { scenario: AS_IS, before: cliRun.id, after: 'run-draft', comparison: compare([cliRun.result, current.result]) },
    { scenario: TO_BE, before: null, after: null },
  ]);
  const row = (kpi: string): (number | null)[] => found.results![0]!.comparison!.rows.find((r) => r.kpi === kpi)!.values;
  expect(row('process.cycleTime.mean').map((v) => v!.toFixed(2))).toEqual(['641.39', '654.45']);
  expect(row('process.costPerCase').map((v) => v!.toFixed(4))).toEqual(['2.5052', '2.4565']);
  expect([cliRun, current].map((run) => run.result.elements['Start_1']!.started)).toEqual([95, 95]);
  // A run that is no longer current does not count for the draft.
  const stale = await compareVersions(withRuns(document, { ...current, inputs: { ...current.inputs, modelRevision: 1 } }), read, ARCHIVED, null, { results: true });
  expect('results' in stale && stale.results).toEqual([{ scenario: AS_IS, before: null, after: null }]);
});

test('a run\'s model is parsed once, whatever the sides that ask', async () => {
  const content = contentOf(hotel, RELEASED);
  const texts = { [AS_IS]: content.scenarios[AS_IS]! };
  const document = withVersion(withVersion(hotel.document, 'version-a', m1, texts), 'version-b', m1, texts);
  const runs = [1, 2, 3].map((i) => ({ ...cliRun, id: `run-${i}`, inputs: { ...cliRun.inputs, xml: `${m1}<!--${i}-->` } }));
  vi.mocked(parseBpmn).mockClear();
  const found = await compareVersions(withRuns(document, ...runs), nothing, 'version-a', 'version-b', { results: true });
  expect('results' in found && found.results?.[0]).toMatchObject({ before: 'run-3', after: 'run-3' });
  // The three models of the runs and the one the two versions share.
  expect(parseBpmn).toHaveBeenCalledTimes(4);
});

describe('versionRuns (§ 7)', () => {
  const found = async (run: StoredRun, id = RELEASED): Promise<string | null | undefined> => {
    const { document, read } = await opened();
    return (await versionRuns(withRuns(document, run), read, id))[AS_IS]?.id ?? null;
  };
  const withXml = (run: StoredRun, xml: string): StoredRun => ({ ...run, inputs: { ...run.inputs, xml } });

  test('a run of `lila run --save` and one of the app are of 1.0, not of the draft nor of `constructor`', async () => {
    const { document, read } = await opened();
    const app = await appRun(m1, released, { id: 'run-app' });
    for (const run of [cliRun, app]) {
      expect(await found(run)).toBe(run.id);
      expect(await found(run, ARCHIVED)).toBeNull();
      // For the draft: not current, its revisions being those of another working model.
      const draft = await compareVersions(withRuns(document, run), read, RELEASED, null, { results: true });
      expect('results' in draft && draft.results?.[0]).toMatchObject({ before: run.id, after: null });
    }
    expect(Object.keys(await versionRuns(withRuns(document, app), read, RELEASED))).toEqual([AS_IS, TO_BE]);
  });

  test('a moved shape and another revision still match; a later dated run wins', async () => {
    expect(await found(withXml(cliRun, m1.replace('x="807"', 'x="900"')))).toBe(cliRun.id);
    expect(await found({ ...cliRun, inputs: { ...cliRun.inputs, modelRevision: 9, scenarioRevision: 9 } })).toBe(cliRun.id);
    const { document, read } = await opened();
    const later = { ...cliRun, id: 'run-later', savedAt: '2099-01-01T00:00:00Z' };
    expect((await versionRuns(withRuns(document, later, cliRun), read, RELEASED))[AS_IS]?.id).toBe('run-later');
  });

  test('a doubt is not a match', async () => {
    expect(await found(await appRun(m1, released, { seed: 8 }))).toBeNull();
    expect(await found(await appRun(m1, released, { replications: 4 }))).toBeNull();
    // Only the name of a task: names are part of what is simulated.
    expect(await found(withXml(cliRun, m1.replace('name="Verify booking"', 'name="Check booking"')))).toBeNull();
    // A scenario deleted and created again with the same name and other values, at revision 1.
    const again = { ...released, [AS_IS]: { ...released[AS_IS], resources: { receptionist: { capacity: 5 }, cashier: { capacity: 1 } } } };
    expect(await found(await appRun(m1, again))).toBeNull();
    expect(await found(withXml(cliRun, '<a'))).toBeNull();
    expect(await found({ ...cliRun, inputs: { ...cliRun.inputs, xml: 7 as unknown as string } })).toBeNull();
    expect(await found({ ...cliRun, result: {} as StoredRun['result'] })).toBeNull();
    expect(await found({ ...cliRun, scenarioName: TO_BE })).toBeNull();
  });

  test('nothing for a missing version, an unread scenario or a deleted process', async () => {
    for (const extra of [{ [frozenEntry(RELEASED, TO_BE)]: null }, { [frozenEntry(RELEASED, TO_BE)]: '[]' }]) {
      const { document, read } = await opened(extra);
      const runs = await versionRuns(withRuns(document, cliRun), read, RELEASED);
      expect({ ...runs }).toEqual({ [AS_IS]: null, [TO_BE]: null });
    }
    const { document, read } = await opened();
    expect({ ...(await versionRuns(withRuns(document, cliRun), read, GONE)) }).toEqual({});
    const gone = { ...document, versions: document.versions!.map((card) => (card.id === RELEASED ? { ...card, process: 'process-h9n1ghtaud1t' } : card)) };
    expect({ ...(await versionRuns(withRuns(gone, cliRun), read, RELEASED)) }).toEqual({ [AS_IS]: null, [TO_BE]: null });
  });

  const NS = 'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"';
  const flow = (id: string, from: string, to: string): string => `<bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`;
  const timer = (id: string): string =>
    `<bpmn:boundaryEvent id="${id}" attachedToRef="T"><bpmn:timerEventDefinition /></bpmn:boundaryEvent>`;
  const [S1, S2] = ['<bpmn:startEvent id="S1" />', '<bpmn:startEvent id="S2" />'];
  const [B1, B2] = [timer('B1'), timer('B2')];
  const [F3, F4] = [flow('F3', 'X', 'E1'), flow('F4', 'X', 'E2')];
  const P = `<bpmn:process id="P" isExecutable="true">${S1}${S2}<bpmn:task id="T" />${B1}${B2}<bpmn:exclusiveGateway id="X" /><bpmn:endEvent id="E1" /><bpmn:endEvent id="E2" />${flow('F1', 'S1', 'T')}${flow('F2', 'S2', 'T')}${flow('F5', 'T', 'X')}${F3}${F4}${flow('F6', 'B1', 'E1')}${flow('F7', 'B2', 'E2')}</bpmn:process>`;
  const Q = '<bpmn:process id="Q" isExecutable="true"><bpmn:startEvent id="QS" /><bpmn:endEvent id="QE" />' + flow('QF', 'QS', 'QE') + '</bpmn:process>';
  const doc = (...processes: string[]): string => `<bpmn:definitions ${NS} id="D">${processes.join('')}</bpmn:definitions>`;
  const swap = (text: string, a: string, b: string): string => text.replace(a, '\0').replace(b, a).replace('\0', b);
  const plain: Scenarios = {
    [AS_IS]: {
      version: 1, name: 'x', model: 'model.bpmn',
      run: { start: '2026-09-07T08:00:00Z', duration: 3600, warmup: 0, replications: 1, seed: 1, baseTimeUnit: 's' },
    },
  };
  const synthetic = async (xml: string, run: StoredRun): Promise<string | null> => {
    const document = withVersion(hotel.document, 'version-s', xml, { [AS_IS]: JSON.stringify(plain[AS_IS]) });
    return (await versionRuns(withRuns(document, run), nothing, 'version-s'))[AS_IS]?.id ?? null;
  };
  /** A run of `xml` with a result made by hand: only the model and the elements are under test. */
  const runOf = async (xml: string, process?: string): Promise<StoredRun> => {
    const { ir } = await parseBpmn(xml, process === undefined ? {} : { scenarios: [{ elements: { [process]: {} } }] });
    const elements = Object.fromEntries(Object.keys(ir.nodes).map((id) => [id, cliRun.result.elements['Start_1']!]));
    return {
      ...cliRun, id: 'run-s',
      result: { ...cliRun.result, elements },
      inputs: { ...cliRun.inputs, xml, scenario: parseScenario(plain[AS_IS]).data as ScenarioDocument },
    };
  };

  test.each([
    ['outgoing', F3, F4],
    ['boundaryEvents', B1, B2],
    ['startEvents', S1, S2],
    ['processes', P, Q],
  ])('the order of %s swapped', async (_path, a, b) => {
    const xml = doc(P, Q);
    expect(await synthetic(xml, await runOf(xml))).toBe('run-s');
    expect(await synthetic(xml, await runOf(swap(xml, a, b)))).toBeNull();
  });

  test('a run of another process of the same file', async () => {
    const xml = doc(P, Q);
    expect(await synthetic(xml, await runOf(xml, 'QS'))).toBeNull();
  });

  test('the scenario is compared resolved', async () => {
    const child = { [AS_IS]: plain[AS_IS]!, 'child.scenario.json': { version: 1, name: 'child', extends: AS_IS } };
    const texts = Object.fromEntries(Object.entries(child).map(([name, value]) => [name, JSON.stringify(value)]));
    const document = withVersion(hotel.document, 'version-s', m1, texts);
    const run = await appRun(m1, child, { id: 'run-child', name: 'child.scenario.json' });
    const runs = await versionRuns(withRuns(document, run), nothing, 'version-s');
    expect(runs['child.scenario.json']?.id).toBe('run-child');
    expect(runs[AS_IS]).toBeNull();
  });
});

test('two versions of 70 nodes, reading included', async () => {
  const tasks = Array.from({ length: 68 }, (_, i) => i);
  const xml = await autoLayout(
    `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><bpmn:process id="P"><bpmn:startEvent id="S" />${tasks.map((i) => `<bpmn:task id="T${i}" name="Task ${i}" />`).join('')}<bpmn:endEvent id="E" />${tasks.map((i) => `<bpmn:sequenceFlow id="F${i}" sourceRef="${i === 0 ? 'S' : `T${i - 1}`}" targetRef="T${i}" />`).join('')}<bpmn:sequenceFlow id="FE" sourceRef="T67" targetRef="E" /></bpmn:process></bpmn:definitions>`,
  );
  const document = withVersion(withVersion(hotel.document, 'version-a', xml, {}), 'version-b', xml.replace('Task 3"', 'Task three"'), {});
  await compareVersions(document, nothing, 'version-a', 'version-b');
  const started = performance.now();
  await compareVersions(document, nothing, 'version-a', 'version-b');
  console.info(`compareVersions, 70 nodes: ${(performance.now() - started).toFixed(0)} ms`);
});
