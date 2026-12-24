// @vitest-environment jsdom
import { compareVersions, decodeLilaArchive, processesOf, versionFileReader, withProcesses, type ProjectDocument, type ReadVersionFile, type ScenarioDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { CompareVersions, CompareVersionsWindow, type CompareShown, type CompareVersionsProps } from './CompareVersions';
import type { Compare } from './compareClient';
import { memoryHost, type MemoryHost } from './fixture';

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

/** The engine on this thread. */
const real: Compare = (document, read, before, after) => compareVersions(document, read, before, after);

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
  await act(async () => root.render(<CompareVersions host={host()} before={RELEASED} after={null} compare={real} {...props} />));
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

it('words the refusal of the engine for a process that is gone', async () => {
  await mount({ before: GONE });
  expect(shown.querySelector('[role="alert"]')!.textContent).toBe('there is no process process-h9n1ghtaud1t in the project.');
  expect([...selects()[1]!.options].map((o) => o.value)).toEqual(['', GONE]);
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
    return { ...real, ...(await compareModels(xml(''), xml(' x'))), scenarios: [] } as typeof real;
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
    calls.push({ before, after, signal: signal!, answer: async () => { await act(async () => { await compareVersions(project, read, before, after).then(resolve, reject); }); } });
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
