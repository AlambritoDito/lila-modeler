// @vitest-environment jsdom
import { compareVersions, createVersion, decodeLilaArchive, processesOf, versionFileReader, withProcesses, type ProjectDocument, type ReadVersionFile, type ScenarioDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { CompareVersions, CompareVersionsWindow, type CompareShown, type CompareVersionsProps } from './CompareVersions';
import type { Compare } from './compareClient';
import { compareWithNames } from './compareWithNames';
import { memoryHost, type MemoryHost } from './fixture';

// The Results part (`VersionResults.test.tsx`) asks a worker of its own: here the engine, on this thread.
vi.mock('./compareClient', async (original) => {
  const { resultsOfSides } = await import('./compareWithNames');
  return { ...(await original<typeof import('./compareClient')>()), resultsInWorker: resultsOfSides };
});

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{
  versionsHotelLila: (extra?: Readonly<Record<string, string | null>>) => Promise<Uint8Array>;
  versionsHotel: () => Promise<VersionsHotel>;
}>('../../../../packages/engine/test/project/fixtures/versions-hotel.ts'));
interface VersionsHotel { readonly files: Readonly<Record<string, string>> }
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';
const BILLING_2026 = 'version-9p3x5t1r7b2d';
const GONE = 'version-7d2k4f6h8j1m';
const frozenEntry = (id: string, name: string): string => `records/process-version/${id}/${name}`;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let hotel: VersionsHotel;
let versionsHotelLila: Awaited<ReturnType<NonNullable<typeof load>>>['versionsHotelLila'];
let lila: { document: ProjectDocument; read: ReadVersionFile };
beforeAll(async () => {
  const fixture = await load!();
  versionsHotelLila = fixture.versionsHotelLila;
  hotel = await fixture.versionsHotel();
  lila = await opened();
});

async function opened(extra: Readonly<Record<string, string | null>> = {}): Promise<{ document: ProjectDocument; read: ReadVersionFile }> {
  const { document, preserved } = decodeLilaArchive(await versionsHotelLila(extra));
  return { document, read: versionFileReader(preserved) };
}

/** The engine on this thread. The diagram is left out: `VersionMarks.test.tsx` has it. */
const real: Compare = (document, read, before, after) => compareWithNames(document, read, before, after);

let root: Root;
let shown: HTMLDivElement;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setLocale('en');
  document.body.innerHTML = '<button id="opener"></button><div id="root"></div>';
  shown = document.querySelector('#root')!;
  root = createRoot(shown);
});
afterEach(() => { act(() => root.unmount()); });

const host = (from: { document: ProjectDocument; read: ReadVersionFile } = lila, showIds = false): MemoryHost =>
  memoryHost(from.document, from.read, { onCanvas: processesOf(from.document)[0]!.slug, showIds });

/** Lets the answers in: the digests of the frozen files are not microtasks. */
async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await act(() => new Promise((done) => setTimeout(done, 5)));
    const status = shown.querySelector('[role="status"]');
    if (status !== null && status.textContent !== 'Comparing…' && status.textContent !== 'Comparando…') return;
  }
  throw new Error('still comparing');
}

async function mount(props: Partial<CompareVersionsProps> = {}): Promise<void> {
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={null} compare={real} diagram={() => null} {...props} />));
  await settle();
}

const buttons = (): HTMLButtonElement[] => [...shown.querySelectorAll('button')];
const button = (text: string | RegExp): HTMLButtonElement => {
  const found = buttons().find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent!)));
  if (found === undefined) throw new Error(`no button ${String(text)}`);
  return found;
};
const press = (b: HTMLElement): void => { act(() => b.click()); };
const selects = (): HTMLSelectElement[] => [...shown.querySelectorAll('select')];
function choose(side: 0 | 1, value: string): void {
  const select = selects()[side]!;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const groups = (): string[] => [...shown.querySelectorAll('h3 button')].map((b) => b.textContent!);
const group = (title: RegExp): HTMLElement => button(title).closest('section')!;
const status = (): string => shown.querySelector('[role="status"]')!.textContent!;
/** The open row of `name`: its two values of the field `field`. */
const values = (name: RegExp, field: string): string[] => {
  const row = button(name).closest('li')!;
  const term = [...row.querySelectorAll('dt')].find((dt) => dt.textContent === field)!;
  return [...term.parentElement!.querySelectorAll('.versiones-valor')].map((v) => v.textContent!);
};

/** The working draft with the content of version 1.0, and then `edit`. */
function draftOfReleased(edit: (xml: string, scenarios: Record<string, ScenarioDocument>) => string = (xml) => xml): { document: ProjectDocument; read: ReadVersionFile } {
  const file = (name: string): string => hotel.files[frozenEntry(RELEASED, name)]!;
  const held = Object.fromEntries(['as-is.scenario.json', 'to-be.scenario.json'].map((name) => [name, JSON.parse(file(name)) as ScenarioDocument]));
  const xml = edit(file('model.bpmn'), held);
  const [first, ...rest] = processesOf(lila.document);
  return { read: lila.read, document: withProcesses(lila.document, [{ ...first!, model: { ...first!.model, xml }, scenarios: held }, ...rest]) };
}

it('compares 1.0 with the draft: groups, the fields of a row and the names of today', async () => {
  await mount();
  expect(groups()).toEqual(['Added (1)', 'Removed (1)', 'Changed (4)', 'Moved or redrawn (1)', 'Scenarios (1)']);
  expect(button('Moved or redrawn (1)').getAttribute('aria-expanded')).toBe('false');
  expect(group(/^Moved/).querySelectorAll('li')).toHaveLength(0);
  expect(status()).toBe('Added 1, removed 1, changed 4, visual 1.');

  press(button(/Verify booking$/));
  expect(values(/Verify booking$/, 'Type')).toEqual(['Task', 'User task']);
  expect(values(/Verify booking$/, 'Documentation')).toEqual(['(nothing)', 'Ask for the booking code.']);

  press(button(/Take payment$/));
  const [before, after] = values(/Take payment$/, 'References');
  expect(before).toContain('Informed: Auditor');
  expect(after).not.toContain('Informed: Auditor');
  expect(shown.textContent).not.toContain('Task_Verify');
});

it('shows the ids with Advanced', async () => {
  await mount({ host: host(lila, true) });
  press(button(/Take payment/));
  expect(button(/Take payment/).querySelector('code')!.textContent).toBe('Task_Payment');
  expect(values(/Take payment/, 'References')[0]).toMatch(/Informed: Auditor \(.+\)/);
});

it('lists the changed scenario with its paths in words, and not the equal one', async () => {
  await mount();
  const section = group(/^Scenarios/);
  expect(section.querySelector('p')!.textContent).toBe('AS-IS: Changed');
  expect(section.textContent).not.toContain('TO-BE');
  const paths = [...section.querySelectorAll('ul ul li')].map((li) => li.textContent);
  expect(paths).toEqual(['Elements › Bill the stay', 'Elements › Hand over the key', 'Elements › Verify booking › Processing time › Mode']);
});

it('keeps the path where a part has no label', async () => {
  await mount({ host: host(draftOfReleased((xml, scenarios) => {
    scenarios['as-is.scenario.json'] = { ...scenarios['as-is.scenario.json']!, madeUp: { a: 1 } };
    return xml;
  })) });
  expect(group(/^Scenarios/).querySelector('ul ul li')!.textContent).toBe('/madeUp');
});

it('says that a scenario could not be read', async () => {
  await mount({ host: host(await opened({ [frozenEntry(RELEASED, 'as-is.scenario.json')]: '{ cut' })) });
  expect(group(/^Scenarios/).textContent).toContain('AS-IS: could not be read (Before (1.0))');
  expect(shown.textContent).toContain('Before (1.0): The content changed after the version was created.');
});

it('says when there are only visual changes, only scenarios, or nothing', async () => {
  await mount({ host: host(draftOfReleased()) });
  expect(status()).toBe('There are no differences.');
  expect(groups()).toEqual([]);

  await act(async () => root.render(<CompareVersions key="v" host={host(draftOfReleased((xml) => xml.replace(/x="(\d+)"/, 'x="9999"')))} before={RELEASED} after={null} compare={real} />));
  await settle();
  expect(status()).toBe('Only visual changes exist.');

  await act(async () => root.render(<CompareVersions key="s" host={host(draftOfReleased((xml, scenarios) => {
    scenarios['as-is.scenario.json'] = { ...scenarios['as-is.scenario.json']!, name: 'Other' };
    return xml;
  }))} before={RELEASED} after={null} compare={real} />));
  await settle();
  expect(status()).toBe('Only the scenarios differ.');
});

it.each([
  ['missing', null, 'Before (1.0): the content of this version is not in this copy.'],
  ['cut short', '<?xml version="1.0"?><bpmn:definitions', 'Before (1.0): the diagram is not XML, or is cut short.'],
])('gives the side and why, and no groups, for a diagram %s', async (_, content, text) => {
  await mount({ host: host(await opened({ [frozenEntry(RELEASED, 'model.bpmn')]: content })) });
  expect([...shown.querySelectorAll('[role="alert"]')].map((p) => p.textContent)).toEqual([text]);
  expect(groups()).toEqual([]);
});

it('compares a side read with losses, with the messages of the reader', async () => {
  await mount({ host: host(draftOfReleased((xml) => xml.replace('</bpmn:process>', '<bpmn:task id="Task_Verify" name="Again" /></bpmn:process>'))) });
  expect(shown.textContent).toContain('After (Working draft): parts of the diagram could not be read');
  expect(shown.querySelector('.versiones-aviso li')!.textContent).toMatch(/Task_Verify/);
});

it('puts the older version before and the draft after, and swaps them', async () => {
  await mount({ before: null, after: RELEASED });
  expect(selects().map((s) => s.value)).toEqual([RELEASED, '']);
  press(button('Swap'));
  await settle();
  expect(selects().map((s) => s.value)).toEqual(['', RELEASED]);
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={ARCHIVED} compare={real} />));
  await settle();
  expect(selects().map((s) => s.value)).toEqual([ARCHIVED, RELEASED]);
});

it('changes places of what was added and removed on Swap', async () => {
  await mount();
  expect(group(/^Added/).querySelector('li strong')!.textContent).toBe('Hand over the key');
  press(button('Swap'));
  await settle();
  expect(group(/^Removed/).querySelector('li strong')!.textContent).toBe('Hand over the key');
});

it('takes the newest version of the process on the canvas when asked from the draft with none', async () => {
  await mount({ before: null });
  expect(selects().map((s) => s.value)).toEqual([RELEASED, '']);
  expect([...selects()[0]!.options].map((o) => o.value)).toEqual(['', RELEASED, ARCHIVED]);
});

it('says that both sides are the same, without comparing', async () => {
  const compare = vi.fn(real);
  await mount({ compare });
  compare.mockClear();
  choose(0, '');
  await settle();
  expect(shown.textContent).toContain('Both sides are the same.');
  expect(compare).not.toHaveBeenCalled();
  expect(groups()).toEqual([]);
});

it('has no draft for a deleted process: another of its versions, or it says there is none', async () => {
  const compare = vi.fn(real);
  await mount({ before: GONE, compare });
  expect(shown.textContent).toContain('There is no version to compare with.');
  expect(compare).not.toHaveBeenCalled();
  expect(shown.querySelector('[role="alert"]')).toBeNull();
  expect(selects().map((s) => [...s.options].map((o) => o.value))).toEqual([[GONE], [GONE]]);

  const card = lila.document.versions!.find((v) => v.id === GONE)!;
  const older = { ...card, id: 'version-0lder0000001', name: '2024', createdAt: '2024-01-01T00:00:00.000Z' };
  await act(async () => root.render(null));
  await mount({ before: GONE, host: host({ ...lila, document: { ...lila.document, versions: [...lila.document.versions!, older] } }) });
  expect(selects().map((s) => s.value)).toEqual([older.id, GONE]);
  expect(selects().map((s) => [...s.options].map((o) => o.value))).toEqual([[GONE, older.id], [GONE, older.id]]);
});

it('never calls a version deleted while the project is read or compared', async () => {
  let read!: () => void;
  let answer!: () => void;
  const slow = host();
  const current = slow.current;
  const wait = new Promise<void>((done) => { read = done; });
  Object.assign(slow, { current: async () => { await wait; return current.call(slow); } });
  const compare: Compare = async (...args) => { await new Promise<void>((done) => { answer = done; }); return real(...args); };
  await act(async () => root.render(<CompareVersions host={slow} before={RELEASED} after={null} compare={compare} />));
  expect([status(), ...selects().map((s) => s.textContent)]).toEqual(['Comparing…', '…', '…']);
  read();
  await vi.waitFor(async () => { await act(async () => {}); expect(answer).toBeDefined(); });
  expect([status(), selects()[0]!.selectedOptions[0]!.textContent]).toEqual(['Comparing…', '1.0 · Released · 2026-12-02']);
  answer();
  await settle();
});

it('offers only the versions of the process of the sides', async () => {
  await mount({ before: BILLING_2026 });
  expect([...selects()[0]!.options].map((o) => o.value)).toEqual(['', BILLING_2026]);
});

it('cuts a long documentation until asked, and shows markup as text', async () => {
  const long = `&lt;img src=x onerror=alert(1)&gt;${'a'.repeat(50_000)}`;
  await mount({ host: host(draftOfReleased((xml) => xml.replace(/(<bpmn:task id="Task_Verify"[^>]*>)/, `$1<bpmn:documentation>${long}</bpmn:documentation>`))) });
  press(button(/Verify booking$/));
  const [, cut] = values(/Verify booking$/, 'Documentation');
  expect(cut).toHaveLength(501);
  expect(cut!.startsWith('<img src=x onerror=alert(1)>')).toBe(true);
  press(button('Show all'));
  expect(values(/Verify booking$/, 'Documentation')[1]).toHaveLength(50_000 + '<img src=x onerror=alert(1)>'.length);
  expect(shown.querySelector('img')).toBeNull();
});

it('draws 2,000 changed items 100 rows at a time, with the total', async () => {
  const tasks = (suffix: string): string => Array.from({ length: 2000 }, (_, i) => `<bpmn:task id="T${i}" name="Task ${i}${suffix}" />`).join('');
  const xml = (suffix: string): string => `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><bpmn:process id="P">${tasks(suffix)}</bpmn:process></bpmn:definitions>`;
  const [first, ...rest] = processesOf(lila.document);
  const document_ = withProcesses(lila.document, [{ ...first!, model: { ...first!.model, xml: xml('') } }, ...rest]);
  const big = { document: document_, read: lila.read };
  const compare: Compare = async (project, read) => {
    const real = await compareVersions(project, read, RELEASED, null);
    const { compareModels } = await import('@lila-modeler/engine/bpmn');
    const none = { elements: new Map(), attributes: new Map(), resources: new Map(), drawn: new Set<string>() };
    return { comparison: { ...real, ...(await compareModels(xml(''), xml(' x'))), scenarios: [] } as typeof real, names: { before: none, after: none } };
  };
  await mount({ host: host(big), compare });
  const section = group(/^Changed \(2000\)/);
  expect(section.querySelectorAll('li')).toHaveLength(100);
  expect(button('Show more (100 of 2000)')).toBeDefined();
  press(button('Show more (100 of 2000)'));
  expect(section.querySelectorAll('li')).toHaveLength(200);
  expect(document.activeElement?.textContent).toContain('Task 100 x');
});

/** A `compare` that answers when the test says so. */
function held(): { compare: Compare; calls: { before: string | null; after: string | null; signal: AbortSignal; answer: () => Promise<void> }[] } {
  const calls: ReturnType<typeof held>['calls'] = [];
  const compare: Compare = (project, read, before, after, signal) => new Promise((resolve, reject) => {
    calls.push({ before, after, signal: signal!, answer: async () => { await act(async () => { await compareWithNames(project, read, before, after).then(resolve, reject); }); } });
  });
  return { compare, calls };
}
const tick = (): Promise<void> => act(() => new Promise<void>((done) => setTimeout(done, 10)));

it('ignores the answer for sides that are no longer chosen', async () => {
  const { compare, calls } = held();
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={null} compare={compare} />));
  await tick();
  expect(status()).toBe('Comparing…');
  press(button('Swap'));
  await tick();
  expect(calls.map((c) => [c.before, c.after])).toEqual([[RELEASED, null], [null, RELEASED]]);
  expect(calls[0]!.signal.aborted).toBe(true);
  await calls[1]!.answer();
  await calls[0]!.answer();
  await tick();
  expect(group(/^Removed/).querySelector('li strong')!.textContent).toBe('Hand over the key');
});

it('compares again when the project changes, keeping what is open and the focus inside', async () => {
  const shownHost = host();
  const { compare, calls } = held();
  const render = (): Promise<void> => act(async () => root.render(<CompareVersions host={shownHost} before={RELEASED} after={null} compare={compare} />));
  await render();
  await tick();
  await calls[0]!.answer();
  await tick();
  press(button(/Verify booking$/));
  act(() => button(/Verify booking$/).focus());

  shownHost.document = draftOfReleased().document;
  await render();
  await tick();
  // The old list stays, marked busy, until the new answer.
  expect(shown.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(button(/Verify booking$/).getAttribute('aria-expanded')).toBe('true');
  await calls[1]!.answer();
  await tick();
  expect(status()).toBe('There are no differences.');
  expect(document.activeElement).toBe(button('Swap'));

  // Other sides: the list of the previous ones is not left under their names.
  press(button('Swap'));
  await tick();
  expect(shown.querySelector('[aria-busy]')).toBeNull();
});

it('gives the comparison and the chosen item to the diagram and to the results', async () => {
  let last: CompareShown | undefined;
  await mount({ diagram: (s) => { last = s; return <p>diagram {s.selected}</p>; }, results: (s) => <p>results {s.comparison.process}</p> });
  expect(shown.textContent).toContain('results process-');
  press(button(/Verify booking$/));
  expect(shown.textContent).toContain('diagram Task_Verify');
  expect(button(/Verify booking$/).getAttribute('aria-current')).toBe('true');
  act(() => last!.select(null));
  expect(shown.querySelector('[aria-current]')).toBeNull();
});

it('changes nothing in the project, and gives the focus back to where it was opened from', async () => {
  const opener = document.querySelector<HTMLButtonElement>('#opener')!;
  opener.focus();
  const shownHost = host();
  const onClose = vi.fn();
  await act(async () => root.render(<CompareVersionsWindow host={shownHost} before={RELEASED} after={null} compare={real} onClose={onClose} />));
  await settle();
  press(button('Swap'));
  await settle();
  press(button('Close'));
  expect(onClose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(opener);
  expect(shownHost.changes).toBe(0);
});

it('speaks Spanish', async () => {
  setLocale('es');
  await mount();
  expect(groups()).toEqual(['Agregado (1)', 'Eliminado (1)', 'Cambiado (4)', 'Movido o redibujado (1)', 'Escenarios (1)']);
  expect(button('Intercambiar')).toBeDefined();
  press(button(/Verify booking$/));
  expect(values(/Verify booking$/, 'Tipo')).toEqual(['Tarea', 'Tarea de usuario']);
});

const NS = 'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1"';
/** A process with two lanes, a sub-process and an extended attribute, under ids that say nothing. */
function laned(side: 'before' | 'after'): string {
  const was = side === 'before';
  const lane = (id: string, name: string, refs: string): string => `<bpmn:lane id="${id}" name="${name}">${refs}</bpmn:lane>`;
  const ref = '<bpmn:flowNodeRef>Activity_1</bpmn:flowNodeRef>';
  const value = `<bpmn:extensionElements><lila:attributeValue ref="attr_1" value="${side}" /></bpmn:extensionElements>`;
  const moved = '<bpmn:task id="Activity_3" />';
  return `<bpmn:definitions ${NS} id="d"><bpmn:process id="P">
    <bpmn:extensionElements><lila:attributeDefinition id="attr_1" name="Priority" type="text" appliesTo="bpmn:Task" /></bpmn:extensionElements>
    <bpmn:laneSet id="LS">${lane('Lane_1', was ? 'Front desk' : 'Reception', was ? ref : '')}${lane('Lane_2', 'Back office', was ? '' : ref)}</bpmn:laneSet>
    <bpmn:task id="Activity_1" name="Check ID">${value}</bpmn:task>
    <bpmn:task id="Activity_2" name="Untouched" />
    <bpmn:task id="__proto__" name="Reserved" />
    <bpmn:subProcess id="Activity_4">${was ? '' : moved}</bpmn:subProcess>
    ${was ? moved : ''}
    <bpmn:sequenceFlow id="Flow_1" sourceRef="${was ? 'Activity_1' : 'Activity_2'}" targetRef="Activity_4" />
  </bpmn:process></bpmn:definitions>`;
}
async function named(): Promise<{ from: { document: ProjectDocument; read: ReadVersionFile }; version: string }> {
  const scenario = (value: number): ScenarioDocument => ({
    elements: { Activity_2: { fixedCost: value }, Flow_1: { probability: value } },
    resources: { pool_1: { name: 'Cashiers', capacity: value } },
  });
  const [first, ...rest] = processesOf(lila.document);
  const side = (which: 'before' | 'after', value: number): ProjectDocument => withProcesses(lila.document, [
    { ...first!, model: { ...first!.model, xml: laned(which) }, scenarios: { 'as-is.scenario.json': scenario(value) } }, ...rest,
  ]);
  const made = await createVersion({ ...side('before', 1), versions: [], versionContents: {} }, lila.read, first!.id!, { name: 'Base', createdAt: '2026-01-01T00:00:00.000Z' });
  const document_ = { ...side('after', 2), versions: made.document.versions!, versionContents: made.document.versionContents! };
  return { from: { document: document_, read: lila.read }, version: made.id };
}
/** Opens every row, the visual ones apart. */
const openAll = (): void => { for (const b of shown.querySelectorAll<HTMLButtonElement>('.versiones-fila[aria-expanded="false"]')) press(b); };

it('names by their side what did not change, and shows no id that has a name or a type', async () => {
  const { from, version } = await named();
  await mount({ host: host(from), before: version });
  openAll();
  expect(values(/Check ID$/, 'Lane')).toEqual(['Front desk', 'Back office']);
  expect(values(/Sequence flowFlow_1$/, 'From')).toEqual(['Check ID', 'Untouched']);
  expect(values(/TaskActivity_3$/, 'Inside')).toEqual(['Process P', 'Sub-process Activity_4']);
  expect(values(/Check ID$/, 'Attribute: Priority')).toEqual(['before', 'after']);
  const paths = [...group(/^Scenarios/).querySelectorAll('ul ul li')].map((li) => li.textContent);
  expect(paths).toEqual([
    'Elements › Untouched › Fixed cost', 'Elements › Sequence flow Flow_1 › Probability', 'Resources › Cashiers › Capacity',
  ]);
  expect(shown.textContent).not.toMatch(/Activity_[12]|Lane_|attr_1|pool_1/);
});

it('adds the ids to those names with Advanced', async () => {
  const { from, version } = await named();
  await mount({ host: host(from, true), before: version });
  openAll();
  expect(values(/Check ID/, 'Lane')).toEqual(['Front desk (Lane_1)', 'Back office (Lane_2)']);
  expect(shown.textContent).toContain('Attribute: Priority (attr_1)');
  expect(shown.textContent).toContain('Cashiers (pool_1)');
});

it.each([
  ['en', 'The comparison could not be made.', 'Try again'],
  ['es', 'No se pudo hacer la comparación.', 'Reintentar'],
] as const)('says that the comparison could not be made and tries again (%s)', async (locale, sentence, retry) => {
  setLocale(locale);
  let fails: string | null = '';
  const compare: Compare = (...args) => (fails === null ? real(...args) : Promise.reject(new Error(fails)));
  await mount({ compare });
  expect(shown.querySelector('[role="alert"] p')!.textContent).toBe(sentence);
  fails = 'Out of memory';
  press(button(retry));
  await settle();
  expect(shown.querySelector('[role="alert"] p')!.textContent).toBe(`${sentence} Out of memory`);
  fails = null;
  press(button(retry));
  expect(document.activeElement).toBe(button(locale === 'en' ? 'Swap' : 'Intercambiar'));
  await settle();
  expect(shown.querySelector('[role="alert"]')).toBeNull();
  expect(groups()).not.toEqual([]);
});

it('says in the status line that a scenario could not be read, when that is all', async () => {
  const [first, ...rest] = processesOf(lila.document);
  const same = draftOfReleased();
  const asVersion = processesOf(same.document)[0]!;
  const read = (await opened({ [frozenEntry(RELEASED, 'as-is.scenario.json')]: '{ cut' })).read;
  await mount({ host: host({ read, document: withProcesses(lila.document, [{ ...first!, model: asVersion.model, scenarios: asVersion.scenarios }, ...rest]) }) });
  expect(status()).toBe('A scenario could not be read.');
});

it('says that there is no version to compare with', async () => {
  await mount({ host: host({ read: lila.read, document: { ...lila.document, versions: [] } }), before: null });
  expect(shown.textContent).toContain('There is no version to compare with.');
  expect(shown.textContent).not.toContain('Both sides are the same.');
});

it('calls a chosen version that was deleted so, and shows its id only with Advanced', async () => {
  const shownHost = host();
  const render = (): Promise<void> => act(async () => root.render(<CompareVersions host={shownHost} before={RELEASED} after={null} compare={real} />));
  await render();
  await settle();
  shownHost.document = { ...shownHost.document, versions: shownHost.document.versions!.filter((c) => c.id !== RELEASED) };
  await render();
  await settle();
  expect(selects()[0]!.value).toBe(RELEASED);
  expect(selects()[0]!.selectedOptions[0]!.textContent).toBe('Deleted version');

  await act(async () => root.render(<CompareVersions key="ids" host={{ ...shownHost, showIds: true, current: shownHost.current, revision: shownHost.revision }} before={RELEASED} after={null} compare={real} />));
  await settle();
  expect(selects()[0]!.selectedOptions[0]!.textContent).toBe(`Deleted version · ${RELEASED}`);
});
