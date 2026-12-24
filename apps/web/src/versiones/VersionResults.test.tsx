// @vitest-environment jsdom
import { simulate } from '@lila-modeler/engine';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import {
  compareVersions, decodeLilaArchive, processesOf, storedRun, versionFileReader, withProcesses,
  type ProjectDocument, type ReadVersionFile, type ScenarioDocument, type StoredRun,
} from '@lila-modeler/engine/project';
import { parseScenario, resolveExtends, type ResolvedScenario } from '@lila-modeler/engine/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { handleMessage } from '../worker';
import { CompareVersions, type CompareVersionsProps } from './CompareVersions';
import type { LoadResults } from './compareClient';
import { compareWithNames, resultsOfSides } from './compareWithNames';
import { memoryHost, type MemoryHost } from './fixture';
import type { SessionResults } from './VersionResults';

/** The simulation worker on this thread; `held` keeps a run until the test lets it go or cancels it. */
const sim = vi.hoisted(() => ({ held: false, fails: null as string | null, runs: [] as { signal: AbortSignal; release: () => void }[] }));
vi.mock('../simulationClient', () => ({
  runInWorker: (ir: never, scenario: never, options: { signal: AbortSignal; locale: 'en' | 'es'; onProgress: (p: unknown) => void }) =>
    new Promise((resolve, reject) => {
      if (sim.fails !== null) { reject(new Error(sim.fails)); return; }
      const run = (): void => handleMessage((message) => {
        if (message.type === 'done') resolve(message);
        else if (message.type === 'error') reject(new Error(message.message));
      }, { type: 'run', ir, scenario, locale: options.locale });
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      sim.runs.push({ signal: options.signal, release: run });
      if (sim.held) options.onProgress({ replication: 2, totalReplications: 30, fraction: 0.1 });
      else run();
    }),
}));

/** What *Export XLSX* hands to the engine. */
const workbook = vi.hoisted(() => ({ entries: [] as string[] }));
vi.mock('@lila-modeler/engine/xlsx-report', async (original) => {
  const module = await original<typeof import('@lila-modeler/engine/xlsx-report')>();
  return {
    ...module,
    compareWorkbook: (...args: Parameters<typeof module.compareWorkbook>) => {
      workbook.entries.push(...args[1].map((e) => e.scenario.name));
      return module.compareWorkbook(...args);
    },
  };
});

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{
  versionsHotelLila: (extra?: Readonly<Record<string, string | null>>) => Promise<Uint8Array>;
  versionsHotel: () => Promise<{ readonly files: Readonly<Record<string, string>> }>;
}>('../../../../packages/engine/test/project/fixtures/versions-hotel.ts'));
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';
const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be.scenario.json';
const frozenEntry = (id: string, name: string): string => `records/process-version/${id}/${name}`;
const WHY_EN = 'A saved run counts for a version only when it ran exactly that diagram and that scenario, names included. Simulate this version to see its results.';
const WHY_ES = 'Una corrida guardada cuenta para una versión solo si simuló exactamente ese diagrama y ese escenario, nombres incluidos. Simula esta versión para ver sus resultados.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Opened { document: ProjectDocument; read: ReadVersionFile }
let files: Readonly<Record<string, string>>;
let fixture: Awaited<ReturnType<NonNullable<typeof load>>>;
let lila: Opened;
/** The fixture with the two runs of #1229: one of version 1.0 and one of the draft. */
let withRuns: Opened;

async function opened(extra: Readonly<Record<string, string | null>> = {}): Promise<Opened> {
  const { document, preserved } = decodeLilaArchive(await fixture.versionsHotelLila(extra));
  return { document, read: versionFileReader(preserved) };
}

async function appRun(id: string, xml: string, scenarios: Record<string, ScenarioDocument>, revision: number): Promise<StoredRun> {
  const scenario = parseScenario(resolveExtends(AS_IS, (path) => scenarios[path]!)).data as ResolvedScenario;
  const { ir } = await parseBpmn(xml, { scenarios: Object.values(scenarios) });
  return storedRun({
    id, scenarioName: AS_IS, result: simulate(ir, scenario, { log: false }), xml,
    scenario: scenario as unknown as Record<string, unknown>, modelRevision: revision, scenarioRevision: revision, savedAt: '2026-12-05T00:00:00.000Z',
  });
}

const frozenScenarios = (id: string, names: readonly string[]): Record<string, ScenarioDocument> =>
  Object.fromEntries(names.map((name) => [name, JSON.parse(files[frozenEntry(id, name)]!) as ScenarioDocument]));

beforeAll(async () => {
  fixture = await load!();
  files = (await fixture.versionsHotel()).files;
  lila = await opened();
  const [checkIn, ...others] = processesOf(lila.document);
  const runs = [
    await appRun('run-released', files[frozenEntry(RELEASED, 'model.bpmn')]!, frozenScenarios(RELEASED, [AS_IS, TO_BE]), 1),
    await appRun('run-draft', checkIn!.model.xml, checkIn!.scenarios as Record<string, ScenarioDocument>, 2),
  ];
  withRuns = { read: lila.read, document: withProcesses(lila.document, [{ ...checkIn!, runs }, ...others]) };
}, 60_000);

let root: Root;
let shown: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  sim.held = false;
  sim.fails = null;
  workbook.entries.length = 0;
  sim.runs.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
  shown = document.querySelector('#root')!;
  root = createRoot(shown);
});
let mounted = true;
afterEach(() => { if (mounted) act(() => root.unmount()); mounted = true; });

const host = (from: Opened = withRuns): MemoryHost => memoryHost(from.document, from.read, { onCanvas: processesOf(from.document)[0]!.slug });

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (done()) return;
    await act(() => new Promise((go) => setTimeout(go, 5)));
  }
  throw new Error(`never: ${shown.textContent}`);
}
const results = (): HTMLElement | null => shown.querySelector('.versiones-resultados');
const ready = (): boolean => shown.querySelector('.versiones-escenario') !== null && results()!.getAttribute('aria-busy') === 'false';

const real = { compare: compareWithNames, loadResults: resultsOfSides as LoadResults };
async function mount(props: Partial<CompareVersionsProps> = {}): Promise<void> {
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={null} {...real} {...props} />));
  await until(ready);
}

/** The part of one scenario, by its heading. */
const scenario = (name: 'AS-IS' | 'TO-BE'): HTMLElement =>
  [...shown.querySelectorAll<HTMLElement>('.versiones-escenario')].find((s) => s.querySelector('h4')!.textContent!.includes(name))!;
const scenarios = (): string[] => [...shown.querySelectorAll('.versiones-escenario h4')].map((h) => h.textContent!);
const side = (name: 'AS-IS' | 'TO-BE', at: 0 | 1): HTMLElement => scenario(name).querySelectorAll<HTMLElement>('[role="group"]')[at]!;
const buttonOf = (within: HTMLElement, text: string): HTMLButtonElement => {
  const found = [...within.querySelectorAll('button')].find((b) => b.textContent === text);
  if (found === undefined) throw new Error(`no button ${text} in ${within.textContent}`);
  return found;
};
const press = (b: HTMLElement): void => { act(() => b.click()); };
const headers = (name: 'AS-IS' | 'TO-BE'): string[] =>
  [...scenario(name).querySelector('table')!.querySelectorAll('th')].map((th) => th.textContent!);
/** The cells of the row of the process metric `label`, as their exact values. */
function figures(name: 'AS-IS' | 'TO-BE', label: string): string[] {
  const table = [...scenario(name).querySelectorAll('table')].find((t) => [...t.querySelectorAll('tbody tr')].some((r) => r.textContent!.includes(label)))!;
  const row = [...table.querySelectorAll('tbody tr')].find((r) => r.textContent!.startsWith(label))!;
  return [...row.querySelectorAll('td')].slice(1).map((td) => td.title);
}

it('shows the two saved runs in the comparison view, with version 1.0 as the base', async () => {
  await mount();
  expect(scenarios()).toEqual(['AS-IS', 'TO-BE']);
  expect(side('AS-IS', 0).textContent).toBe('Before (1.0)Saved run');
  expect(side('AS-IS', 1).textContent).toBe('After (Working draft)Saved run');
  expect(headers('AS-IS').join('|')).toContain('Before (1.0) (base');
  const [cycle, cost] = [figures('AS-IS', 'Cycle time average'), figures('AS-IS', 'Cost per case')];
  expect(parseFloat(cycle[0]!).toFixed(2)).toBe('641.39');
  expect(parseFloat(cycle[1]!).toFixed(2)).toBe('654.45');
  expect(Number(cost[0]!.replace(/[^0-9.]/g, '')).toFixed(4)).toBe('2.5052');
  expect(parseFloat(cost[1]!.replace(/^[^0-9]*/, '')).toFixed(4)).toBe('2.4565');
});

it('says No saved run on both sides of TO-BE, with the reason under the version alone', async () => {
  await mount();
  expect(side('TO-BE', 0).textContent).toBe(`Before (1.0)No saved run${WHY_EN}Simulate this version`);
  expect(side('TO-BE', 1).textContent).toBe('After (Working draft)No saved runSimulate this version');
  expect(scenario('TO-BE').querySelector('table')).toBeNull();
});

it('simulates 1.0 TO-BE with progress, keeps it as not saved and leaves the project alone', async () => {
  const shownHost = host();
  const session: SessionResults = new Map();
  await mount({ host: shownHost, session });
  const before = shownHost.document;
  sim.held = true;
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => sim.runs.length === 1);
  expect(side('TO-BE', 0).textContent).toContain('Replication 3 of 30');
  expect(side('TO-BE', 0).textContent).toContain('10 %');
  expect(document.activeElement).toBe(buttonOf(side('TO-BE', 0), 'Cancel'));
  // One at a time.
  expect(buttonOf(side('TO-BE', 1), 'Simulate this version').disabled).toBe(true);
  await act(async () => sim.runs[0]!.release());
  expect(side('TO-BE', 0).textContent).toBe('Before (1.0)Simulated in this session. Not saved.');
  expect(document.activeElement).toBe(side('TO-BE', 0));
  expect(buttonOf(side('TO-BE', 1), 'Simulate this version').disabled).toBe(false);
  expect(headers('TO-BE').join('|')).toContain('Before (1.0), not saved (base');

  const frozen = frozenScenarios(RELEASED, [AS_IS, TO_BE]);
  const resolved = parseScenario(resolveExtends(TO_BE, (path) => frozen[path]!)).data as ResolvedScenario;
  const { ir } = await parseBpmn(files[frozenEntry(RELEASED, 'model.bpmn')]!, { scenarios: Object.values(frozen) });
  const expected = simulate(ir, resolved, { log: false });
  expect([...session.values()].map((kept) => kept.result.process)).toEqual([expected.process]);
  expect(shownHost.changes).toBe(0);
  expect(shownHost.document).toBe(before);

  // The store is the mounter's: a screen opened again still has it, and one without it has nothing.
  act(() => root.unmount());
  root = createRoot(shown);
  await mount({ host: shownHost, session });
  expect(side('TO-BE', 0).textContent).toContain('Simulated in this session');
  act(() => root.unmount());
  root = createRoot(shown);
  await mount({ host: shownHost, session: new Map() });
  expect(side('TO-BE', 0).textContent).toContain('No saved run');
});

it('labels no column as the base when only the draft has a result', async () => {
  await mount();
  press(buttonOf(side('TO-BE', 1), 'Simulate this version'));
  await until(() => scenario('TO-BE').querySelector('table') !== null);
  expect(headers('TO-BE').join('|')).toContain('After (Working draft), not saved');
  expect(scenario('TO-BE').textContent).not.toContain('(base');
  expect(scenario('TO-BE').textContent).toContain('Receptionists');
  expect(scenario('TO-BE').textContent).toContain('Time unit s · Utilization in %');
});

it('goes back to No saved run when cancelled', async () => {
  const session: SessionResults = new Map();
  await mount({ session });
  sim.held = true;
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => sim.runs.length === 1);
  press(buttonOf(side('TO-BE', 0), 'Cancel'));
  expect(sim.runs[0]!.signal.aborted).toBe(true);
  expect(side('TO-BE', 0).textContent).toContain('No saved run');
  expect(document.activeElement).toBe(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  expect(session.size).toBe(0);
});

it.each([
  ['the screen is closed', () => act(() => { root.unmount(); mounted = false; })],
  ['other sides are chosen', () => press(buttonOf(shown, 'Swap'))],
])('ends the simulation when %s', async (_what, leave) => {
  const session: SessionResults = new Map();
  await mount({ session });
  sim.held = true;
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => sim.runs.length === 1);
  leave();
  expect(sim.runs[0]!.signal.aborted).toBe(true);
  expect(session.size).toBe(0);
});

it('ends a simulation of the draft when the draft is edited under it', async () => {
  const shownHost = host();
  const render = (revision: unknown): Promise<void> => act(async () => root.render(
    <CompareVersions host={{ ...shownHost, revision, current: shownHost.current }} before={RELEASED} after={null} {...real} />));
  await render(1);
  await until(ready);
  sim.held = true;
  press(buttonOf(side('TO-BE', 1), 'Simulate this version'));
  await until(() => sim.runs.length === 1);
  const [checkIn, ...others] = processesOf(shownHost.document);
  shownHost.document = withProcesses(shownHost.document, [{ ...checkIn!, model: { ...checkIn!.model, xml: checkIn!.model.xml.replace('Verify booking', 'Verify it'), revision: 3 } }, ...others]);
  await render(2);
  await until(() => sim.runs[0]!.signal.aborted);
  expect(buttonOf(side('TO-BE', 1), 'Simulate this version').disabled).toBe(false);
});

it('drops the saved and the simulated results of the draft when one task is renamed, and keeps those of 1.0', async () => {
  const session: SessionResults = new Map();
  const shownHost = host();
  await mount({ host: shownHost, session });
  press(buttonOf(side('TO-BE', 1), 'Simulate this version'));
  await until(() => side('TO-BE', 1).textContent!.includes('Not saved'));
  const list = shown.querySelector('[role="status"]')!.textContent;
  const [checkIn, ...others] = processesOf(shownHost.document);
  shownHost.document = withProcesses(shownHost.document, [{ ...checkIn!, model: { ...checkIn!.model, xml: checkIn!.model.xml.replace('Take payment', 'Charge'), revision: 3 } }, ...others]);
  act(() => root.unmount());
  root = createRoot(shown);
  await mount({ host: shownHost, session });
  expect(list).not.toBe('');
  expect(side('AS-IS', 0).textContent).toBe('Before (1.0)Saved run');
  expect(side('AS-IS', 1).textContent).toContain('No saved run');
  expect(side('TO-BE', 1).textContent).toContain('No saved run');
});

it.each([['en', 'No saved run', WHY_EN, 'Simulate this version'], ['es', 'Sin corrida guardada', WHY_ES, 'Simular esta versión']] as const)(
  'says why Before the audit has no run, with the button next to it (%s)', async (locale, none, why, label) => {
    setLocale(locale);
    await mount({ before: ARCHIVED, after: RELEASED });
    expect(scenarios()).toEqual(['AS-IS']);
    const [audit, released] = [side('AS-IS', 0), side('AS-IS', 1)];
    expect(audit.textContent).toContain(`${none}${why}${label}`);
    expect(released.textContent).not.toContain(none);
  });

it('simulates two versions of a process the repository no longer has', async () => {
  const gone: Opened = { read: lila.read, document: withProcesses(lila.document, processesOf(lila.document).slice(1)) };
  await mount({ host: host(gone), before: ARCHIVED, after: RELEASED });
  expect(side('AS-IS', 1).textContent).toContain('No saved run');
  press(buttonOf(side('AS-IS', 1), 'Simulate this version'));
  await until(() => side('AS-IS', 1).textContent!.includes('Not saved'));
  press(buttonOf(side('AS-IS', 0), 'Simulate this version'));
  await until(() => headers('AS-IS').length > 2 && headers('AS-IS').join('|').includes('Before (Before the audit), not saved (base'));
});

it('shows the text of a frozen model with an error of validation in that side, and no result', async () => {
  const name = frozenEntry(RELEASED, 'model.bpmn');
  const broken = files[name]!.replace(/<bpmn:startEvent [\s\S]*?<\/bpmn:startEvent>|<bpmn:startEvent [^>]*\/>/, '').replace(/<bpmn:sequenceFlow [^>]*sourceRef="Start_1"[^>]*\/>/, '');
  const from = await opened({ [name]: broken });
  const session: SessionResults = new Map();
  await mount({ host: host(from), session });
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => side('TO-BE', 0).querySelector('[role="alert"]') !== null);
  expect(side('TO-BE', 0).querySelector('[role="alert"]')!.textContent).toContain('E-SIN-START');
  expect(side('TO-BE', 1).querySelector('[role="alert"]')).toBeNull();
  expect(buttonOf(side('TO-BE', 0), 'Simulate this version').disabled).toBe(false);
  expect(sim.runs).toHaveLength(0);
  expect(session.size).toBe(0);
});

it('leaves the list as it is: a difference in results is not a change of the diagram', async () => {
  const same = await compareVersions(withRuns.document, withRuns.read, RELEASED, null);
  await mount();
  const withResults = shown.querySelectorAll('.versiones-fila').length;
  expect(shown.querySelector('[role="status"]')!.textContent).toBe('Added 1, removed 1, changed 4, visual 1.');
  expect('items' in same && same.items.filter((i) => i.change !== 'visual').length).toBe(withResults);
});

it('says that the saved runs could not be read, and tries again', async () => {
  let fails = true;
  const loadResults: LoadResults = (d, r, b, a) => (fails ? Promise.reject(new Error('Out of memory')) : resultsOfSides(d, r, b, a));
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={null} compare={compareWithNames} loadResults={loadResults} />));
  await until(() => results()?.querySelector('[role="alert"]') != null);
  expect(results()!.querySelector('[role="alert"] p')!.textContent).toBe('The saved runs could not be read. Out of memory');
  fails = false;
  press(buttonOf(results()!, 'Try again'));
  await until(ready);
  expect(results()!.querySelector('[role="alert"]')).toBeNull();
});

const AS_IS_ELEMENTS = (text: string): Record<string, unknown> => (JSON.parse(text) as { elements: Record<string, unknown> }).elements;

it('does not show the result of one side on another with the same diagram and scenario and other scenarios beside it', async () => {
  // The draft is 1.0, but for AS-IS: what else the side holds can change which process is simulated.
  const frozen = frozenScenarios(RELEASED, [AS_IS, TO_BE]);
  const [first, ...rest] = processesOf(lila.document);
  const asIs = { ...frozen[AS_IS]!, elements: { ...AS_IS_ELEMENTS(files[frozenEntry(RELEASED, AS_IS)]!), Task_Other: {} } };
  const from: Opened = { read: lila.read, document: withProcesses(lila.document, [{ ...first!, model: { ...first!.model, xml: files[frozenEntry(RELEASED, 'model.bpmn')]! }, scenarios: { ...frozen, [AS_IS]: asIs } }, ...rest]) };
  await mount({ host: host(from) });
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => side('TO-BE', 0).textContent!.includes('Not saved'));
  expect(side('TO-BE', 1).textContent).toContain('No saved run');
});

it.each([['en', 'The simulation could not be run.', 'Simulate this version'], ['es', 'No se pudo hacer la simulación.', 'Simular esta versión']] as const)(
  'says that the simulation could not be run, with the reason when there is one (%s)', async (locale, sentence, label) => {
    setLocale(locale);
    await mount();
    for (const why of ['', 'Out of memory']) {
      sim.fails = why;
      press(buttonOf(side('TO-BE', 0), label));
      await until(() => side('TO-BE', 0).querySelector('[role="alert"]') !== null);
      expect([...side('TO-BE', 0).querySelectorAll('[role="alert"] p')].map((p) => p.textContent)).toEqual(why === '' ? [sentence] : [sentence, why]);
    }
  });

const STOPPED = 'The simulation was stopped because the comparison changed.';

/** A screen with a simulation of 1.0 TO-BE running, and a way to draw it again after the project changes. */
async function simulating(props: Partial<CompareVersionsProps> = {}): Promise<(change?: (document: ProjectDocument) => ProjectDocument) => Promise<void>> {
  const shownHost = host();
  let revision = 0;
  const render = async (change?: (document: ProjectDocument) => ProjectDocument): Promise<void> => {
    if (change !== undefined) shownHost.document = change(shownHost.document);
    await act(async () => root.render(
      <CompareVersions host={{ ...shownHost, revision: ++revision, current: shownHost.current }} before={RELEASED} after={null} {...real} {...props} />));
  };
  await render();
  await until(ready);
  sim.held = true;
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => sim.runs.length === 1);
  return render;
}

const editDraft = (document: ProjectDocument): ProjectDocument => {
  const [checkIn, ...others] = processesOf(document);
  const { [TO_BE]: _gone, ...scenarios } = checkIn!.scenarios;
  return withProcesses(document, [{ ...checkIn!, scenarios }, ...others]);
};

it('stops, and says so, when the scenario that runs is no longer on both sides', async () => {
  const render = await simulating();
  await render(editDraft);
  await until(() => sim.runs[0]!.signal.aborted);
  expect(results()!.textContent).toContain(STOPPED);
});

it('stops, and says so, when the results cannot be read again', async () => {
  let fails = false;
  const loadResults: LoadResults = (d, r, b, a) => (fails ? Promise.reject(new Error('Out of memory')) : resultsOfSides(d, r, b, a));
  const render = await simulating({ loadResults });
  fails = true;
  await render((document) => ({ ...document }));
  await until(() => sim.runs[0]!.signal.aborted);
  expect(results()!.textContent).toContain(STOPPED);
});

it('says so when the comparison itself cannot be made again', async () => {
  let fails = false;
  const compare: typeof compareWithNames = (d, r, b, a) => (fails ? Promise.reject(new Error('Out of memory')) : compareWithNames(d, r, b, a));
  const render = await simulating({ compare });
  fails = true;
  await render((document) => ({ ...document }));
  await until(() => sim.runs[0]!.signal.aborted);
  expect(shown.textContent).toContain(STOPPED);
});

it('names the scenario and the sides in the workbook, with the version and whether it is saved', async () => {
  const files: string[] = [];
  globalThis.URL.createObjectURL = () => 'blob:x';
  globalThis.URL.revokeObjectURL = () => {};
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
  await mount();
  press(buttonOf(scenario('AS-IS'), 'Export XLSX'));
  expect(workbook.entries).toEqual(['Before (1.0) · AS-IS', 'After (Working draft) · AS-IS']);
  workbook.entries.length = 0;
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => side('TO-BE', 0).textContent!.includes('Not saved'));
  press(buttonOf(side('TO-BE', 1), 'Simulate this version'));
  await until(() => side('TO-BE', 1).textContent!.includes('Not saved'));
  press(buttonOf(scenario('TO-BE'), 'Export XLSX'));
  expect(workbook.entries).toEqual(['Before, not saved (1.0) · TO-BE', 'After, not saved (Working draft) · TO-BE']);
  expect(files[0]).toMatch(/^AS-IS\b.*\.xlsx$/);
  expect(files[1]).toMatch(/^TO-BE\b.*\.xlsx$/);
  click.mockRestore();
});

it('keeps the validation warnings of what was simulated with its result', async () => {
  const name = frozenEntry(RELEASED, AS_IS);
  // Without a seed: a warning of the validation, which the simulation itself does not give.
  const base = JSON.parse(files[name]!) as { run: Record<string, unknown> };
  delete base.run['seed'];
  const from = await opened({ [name]: JSON.stringify(base) });
  const session: SessionResults = new Map();
  await mount({ host: host(from), session });
  press(buttonOf(side('TO-BE', 0), 'Simulate this version'));
  await until(() => session.size === 1);
  expect([...session.values()][0]!.result.warnings.filter((w) => w.startsWith('W-SIN-SEED'))).toHaveLength(1);
  expect(scenario('TO-BE').textContent).toContain('W-SIN-SEED');
});
