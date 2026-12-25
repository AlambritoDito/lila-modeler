// @vitest-environment jsdom
import { annotateElement } from '@lila-modeler/engine/bpmn';
import {
  processesOf, updateVersion, versionsOf, type ProjectDocument, type ReadVersionFile, type VersionCard, type VersionState,
} from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { expiredNotice, TRANSITIONS } from './comunVersiones';
import { memoryHost, type MemoryHost, type MemoryOptions } from './fixture';
import type { VersionsHost } from './host';
import { VersionsView, VersionsWindow, type VersionsViewProps } from './VersionsView';

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<VersionsHotel> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
interface VersionsHotel {
  readonly document: ProjectDocument;
  readonly cards: readonly VersionCard[];
  readonly files: Readonly<Record<string, string>>;
}
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';
const BILLING_2026 = 'version-9p3x5t1r7b2d';
const GONE = 'version-7d2k4f6h8j1m';
const cardEntry = (id: string): string => `records/process-version/${id}.json`;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let hotel: VersionsHotel;
let read: ReadVersionFile;
let root: Root;

beforeAll(async () => {
  hotel = await (await load!()).versionsHotel();
  read = async (id, name) => {
    const text = hotel.files[`records/process-version/${id}/${name}`];
    return text === undefined ? null : new TextEncoder().encode(text);
  };
});
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setLocale('en');
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.querySelector('#root')!);
});
afterEach(() => { act(() => root.unmount()); });

const project = (more: Partial<ProjectDocument> = {}): ProjectDocument => ({ ...hotel.document, versions: hotel.cards, ...more });
const slugOf = (name: string): string => processesOf(hotel.document).find((p) => p.name === name)!.slug;

// Above the deadline of `until`: a wait that outlived its test would run into the next one.
vi.setConfig({ testTimeout: 30_000 });

/** Draws until `check` holds: the reads and digests of a view take as long as the machine does. */
async function until(check: () => void): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    await act(() => new Promise<void>((done) => { setTimeout(done, 5); }));
    try { check(); return; } catch (error) { if (Date.now() > end) throw error; }
  }
}
const says = (text: string | RegExp): Promise<void> => until(() => (typeof text === 'string' ? expect(page()).toContain(text) : expect(page()).toMatch(text)));
const loaded = (): Promise<void> => until(() => expect(page()).not.toMatch(/Reading the versions|Leyendo las versiones/));

async function show(options: Partial<MemoryOptions> & { document?: ProjectDocument; read?: ReadVersionFile; host?: Partial<VersionsHost> } = {},
  props: Partial<VersionsViewProps> = {}): Promise<MemoryHost> {
  let host!: MemoryHost;
  const draw = (): void => root.render(<VersionsView host={options.host === undefined ? host : Object.assign(host, options.host)} {...props} />);
  host = memoryHost(options.document ?? project(), options.read ?? read, { onCanvas: slugOf('Check-in'), ...options, onChange: () => draw() });
  act(draw);
  await loaded();
  return host;
}

const all = <T extends Element = HTMLElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];
const rows = (): string[] => all('[data-version]').map((li) => li.dataset.version!);
const rowOf = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-version="${id}"]`)!;
const page = (): string => document.body.textContent!;
const form = (): HTMLFormElement | null => document.querySelector('form');
const button = (label: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const field = <T extends HTMLElement = HTMLInputElement>(label: string): T =>
  all<HTMLLabelElement>('label.campo').find((l) => l.querySelector('span')!.textContent === label)!.querySelector('input, textarea, select') as unknown as T;
const options = (): string[] => [...field<HTMLSelectElement>('State').options].map((o) => o.value);

const click = (element: HTMLElement): void => { act(() => { element.focus(); element.click(); }); };
function type(label: string, value: string): void {
  const input = field<HTMLInputElement>(label);
  const proto = Object.getPrototypeOf(input) as object;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
const FIGURES = /bytes (to the project|al proyecto)/;
/** The create form, with its proposed name and figures. */
async function openCreate(): Promise<void> {
  click(button('Create a version'));
  await until(() => { expect(field('Name').value).not.toBe(''); expect(page()).toMatch(FIGURES); });
}
/** The state form of a row, with its content read. */
async function openState(id: string): Promise<void> {
  click(button('State and dates', rowOf(id)));
  await until(() => expect(rowOf(id).textContent).not.toContain('Content: not checked.'));
}
/** Another screen changed the project. */
async function elsewhere(host: MemoryHost, change: (document: ProjectDocument) => ProjectDocument): Promise<void> {
  await act(async () => { await host.change(async (d) => ({ document: change(d) })); });
  await until(() => {});
}
const withCard = (id: string, more: Partial<VersionCard>) => (d: ProjectDocument): ProjectDocument =>
  ({ ...d, versions: d.versions!.map((c) => (c.id === id ? { ...c, ...more } : c)) });
const card = (host: MemoryHost, id: string): VersionCard => versionsOf(host.document).find((c) => c.id === id)!;
/** A write that waits to be let through. */
function held(): { gate: { open: () => void }; hold: (host: MemoryHost) => ReturnType<typeof vi.fn> } {
  let open!: () => void;
  const wait = new Promise<void>((done) => { open = done; });
  return { gate: { open: () => open() }, hold: (host) => {
    const change = host.change;
    const spy = vi.fn(async (operation: Parameters<typeof change>[0]) => { await wait; return change(operation); });
    Object.assign(host, { change: spy });
    return spy;
  } };
}

describe('the list', () => {
  it('shows the versions of the process, the total, and apart those of deleted processes', async () => {
    await show();
    expect(rows()).toEqual([RELEASED, ARCHIVED, GONE]);
    const released = rowOf(RELEASED).textContent!;
    for (const part of ['1.0', 'Released', 'Released on 2026-12-04.', 'Valid until 2027-12-31.', '6,653 bytes', 'Content: not checked.']) expect(released).toContain(part);
    const archived = rowOf(ARCHIVED).textContent!;
    for (const part of ['Before the audit', 'Archived', 'Released on 2026-11-03.', '6,273 bytes']) expect(archived).toContain(part);
    expect(page()).toContain('Total: 12,926 bytes in 2 versions.');
    const deleted = document.querySelector('section')!;
    expect(deleted.textContent).toContain('Versions of deleted processes');
    expect(deleted.textContent).toContain('Night audit');
    expect(deleted.querySelector('[data-version]')!.getAttribute('data-version')).toBe(GONE);
    expect(page()).toContain('Versions live in this file.');
    expect(page()).not.toContain('version-');
  });

  it('shows ids with Advanced', async () => {
    await show({ showIds: true });
    expect(rowOf(RELEASED).textContent).toContain(RELEASED);
  });

  it('draws only the buttons whose screen was given, and gives it the id', async () => {
    await show();
    expect(button('Open', rowOf(RELEASED))).toBeUndefined();
    expect(button('Delete', rowOf(RELEASED))).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    const calls: string[] = [];
    await show({}, { onView: (id) => calls.push(`view ${id}`), onRecover: (id) => calls.push(`recover ${id}`), onCompare: (id) => calls.push(`compare ${id}`), onDelete: (id) => calls.push(`delete ${id}`) });
    for (const label of ['Open', 'Recover', 'Compare', 'Delete']) click(button(label, rowOf(ARCHIVED)));
    expect(calls).toEqual(['view', 'recover', 'compare', 'delete'].map((a) => `${a} ${ARCHIVED}`));
  });

  it('keeps only rename, state and delete once a version was read as missing', async () => {
    const lost: ReadVersionFile = async (id, name) => (id === ARCHIVED ? null : read(id, name));
    const nothing = (): void => {};
    await show({ read: lost }, { onView: nothing, onRecover: nothing, onCompare: nothing, onDelete: nothing });
    await openState(ARCHIVED);
    const actions = [...rowOf(ARCHIVED).querySelector('.versiones-acciones')!.querySelectorAll('button')].map((b) => b.textContent);
    expect(actions).toEqual(['Rename and note', 'State and dates', 'Delete']);
    expect(button('Open', rowOf(RELEASED))).toBeDefined();
  });

  it.each([['2026-12-31', false], ['2027-01-01', true]])('says on %s whether Billing 2026 expired', async (today, expired) => {
    await show({ today, onCanvas: slugOf('Billing') });
    const text = 'Expired: it was valid until 2026-12-31.';
    expect(rowOf(BILLING_2026).textContent!.includes(text)).toBe(expired);
    expect(rowOf(BILLING_2026).querySelector('[data-estado]')!.textContent).toBe('Released');
    const billing = hotel.cards.find((c) => c.id === BILLING_2026)!.process;
    expect(expiredNotice(project(), billing, today, 'en')).toBe(expired ? text : null);
  });

  it('says of two released versions that neither is the released one', async () => {
    const versions = hotel.cards.map((c) => (c.id === ARCHIVED ? { ...c, state: 'released' as const } : c));
    await show({ document: project({ versions }) });
    expect(page()).toContain(`2 versions of Check-in are released: ${ARCHIVED}, ${RELEASED}. None counts as the released one until the others are archived.`);
    expect(all('[data-estado="released"]')).toHaveLength(2);
    expect(expiredNotice(project({ versions }), versions[0]!.process, '2030-01-01', 'en')).toBeNull();
  });

  it('says it too of a deleted process', async () => {
    const gone = hotel.cards.find((c) => c.id === GONE)!;
    const versions = [...hotel.cards.filter((c) => c.id !== GONE), ...['version-a00000000000', 'version-b00000000000'].map((id) => ({ ...gone, id, state: 'released' as const }))];
    await show({ document: project({ versions }) });
    expect(document.querySelector('section')!.textContent).toContain('2 versions of Night audit are released: version-a00000000000, version-b00000000000.');
  });

  it('lists a version file that could not be read', async () => {
    await show({ document: project({ problems: [{ file: cardEntry('version-broken000000'), message: '"state" is not valid. Not loaded; kept as is.' }] }) });
    expect(page()).toContain('records/process-version/version-broken000000.json: "state" is not valid.');
  });

  it('draws 100 rows at a time, names as text, and moves the focus to the new rows', async () => {
    const model = hotel.cards.find((c) => c.id === RELEASED)!;
    const name = '<img src=x onerror=alert(1)>';
    const versions = Array.from({ length: 1000 }, (_, i) => ({ ...model, id: `version-${String(i).padStart(12, '0')}`, name, state: 'draft' as const }));
    await show({ document: project({ versions }) });
    expect(rows()).toHaveLength(100);
    expect(page()).toContain('in 1000 versions');
    expect(document.querySelector('img')).toBeNull();
    click(button('Show more (100 of 1000)'));
    expect(rows()).toHaveLength(200);
    expect(all('[data-version]')[100]!.contains(document.activeElement)).toBe(true);
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await show();
    for (const part of ['Versiones de Check-in', 'Liberada', 'Versiones de procesos eliminados', 'Las versiones viven en este archivo.', 'Total: 12,926 bytes en 2 versiones.']) expect(page()).toContain(part);
  });
});

describe('creating', () => {
  it('proposes a name, says the size before and after, and changes nothing but the versions', async () => {
    const host = await show();
    await openCreate();
    expect(field('Name').value).toBe('Version 3');
    expect(document.activeElement).toBe(field('Name'));
    expect(page()).toContain('Leave out the names of people.');
    // #1225 gives 6,498 and about 2,634 bytes for the name 1.1; "Version 3" is 6 bytes longer.
    await says(/It will add 6,504 bytes to the project \(2,6\d\d bytes in a \.lila\)\./);
    type('Name', '1.1');
    await says(/It will add 6,498 bytes to the project \(2,6\d\d bytes in a \.lila\)\./);
    type('Name', 'Version 3');
    click(button('Create'));
    await says(/Version "Version 3" created: 6,504 bytes \(2,6\d\d bytes in a \.lila\)\. Save the project to keep it\./);
    expect(document.activeElement?.textContent).toContain('Version "Version 3" created');
    expect(versionsOf(host.document).some((c) => c.name === 'Version 3' && c.state === 'draft')).toBe(true);
    expect(processesOf(host.document)).toEqual(processesOf(hotel.document));
    expect(rows()).toHaveLength(4);
  });

  it('stops saying that it was created once it is deleted on another screen', async () => {
    const host = await show();
    await openCreate();
    click(button('Create'));
    await says('Version "Version 3" created');
    await elsewhere(host, withCard('constructor', { note: 'Another note' }));
    expect(page()).toContain('Version "Version 3" created');
    await elsewhere(host, (d) => ({ ...d, versions: d.versions!.filter((c) => c.name !== 'Version 3') }));
    expect(page()).not.toContain('Version "Version 3" created');
  });

  it('never shows the figures of a name that is no longer in the field', async () => {
    await show();
    await openCreate();
    type('Name', 'Another name');
    expect(page()).not.toMatch(FIGURES);
    expect(page()).toContain('Working out the size');
    await says(FIGURES);
    type('Name', 'x'.repeat(121));
    await until(() => expect(page()).not.toContain('Working out the size'));
    expect(page()).not.toMatch(FIGURES);
  });

  it('keeps the rest of a double click off what is drawn once the form goes', async () => {
    await show();
    await openCreate();
    click(button('Create'));
    await says('created:');
    const second = (kind: string, target: Element): boolean => {
      const event = new MouseEvent(kind, { bubbles: true, cancelable: true, detail: 2 });
      act(() => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(second('mousedown', document.body)).toBe(true);
    second('click', button('Rename and note', rowOf(ARCHIVED)));
    expect(form()).toBeNull();
    // The next click is a new one, and a double click in a text is again the browser's.
    act(() => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 1 })); });
    expect(second('mousedown', document.body)).toBe(false);
  });

  it('keeps Cancel and Close from a write that is running, and tells its result', async () => {
    const onClose = vi.fn();
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    const { gate, hold } = held();
    hold(host);
    act(() => root.render(<VersionsWindow host={host} onClose={onClose} />));
    await loaded();
    await openCreate();
    click(button('Create'));
    click(button('Cancel'));
    expect(button('Cancel').getAttribute('aria-disabled')).toBe('true');
    click(button('Close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(page()).toContain('The version is being written.');
    gate.open();
    await says('created:');
  });

  it('proposes the version tag of the diagram when no version has it', async () => {
    const [checkIn, ...others] = processesOf(hotel.document);
    const tagged = async (tag: string): Promise<ProjectDocument> => {
      const xml = await annotateElement(checkIn!.model.xml, checkIn!.model.id, { versionTag: tag });
      return project({ model: { ...checkIn!.model, xml }, processes: others, scenarios: checkIn!.scenarios });
    };
    for (const [tag, proposed] of [['1.1', '1.1'], ['1.0', 'Version 3']] as const) {
      await show({ document: await tagged(tag) });
      await openCreate();
      expect(field('Name').value).toBe(proposed);
      act(() => root.unmount());
      root = createRoot(document.querySelector('#root')!);
    }
  });

  it('says when another version has the name', async () => {
    await show();
    await openCreate();
    expect(page()).not.toContain('already has this name');
    type('Name', ' 1.0 ');
    expect(page()).toContain('already has this name');
  });

  it('refuses when nothing changed, in the form, and creates nothing', async () => {
    const host = await show();
    await openCreate();
    click(button('Create'));
    await says('created:');
    await openCreate();
    click(button('Create'));
    await until(() => expect(form()!.textContent).toContain('nothing changed since the version "Version 3"'));
    expect(host.changes).toBe(1);
  });

  it.each([['name', 'x'.repeat(121)], ['name', ''], ['note', 'x'.repeat(2001)]])('says beside the field why the %s is refused and keeps it', async (which, value) => {
    const host = await show();
    await openCreate();
    const label = which === 'name' ? 'Name' : 'Note (optional)';
    type(label, value);
    click(button('Create'));
    await says(`"${which}" is not valid.`);
    expect(field(label).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field(label));
    expect(field(label).value).toBe(value);
    expect(host.changes).toBe(0);
  });

  it('names before creating a scenario that could not be read', async () => {
    const problems = [{ file: `processes/${slugOf('Check-in')}/broken.scenario.json`, message: 'not JSON' }];
    await show({ document: project({ problems }) });
    await openCreate();
    await says('could not be read and will not be in the version: broken.');
    click(button('Create'));
    await says('Left out because they could not be read: broken.');
  });

  it('names before creating a scenario that was not UTF-8', async () => {
    const problems = [{ file: `processes/${slugOf('Check-in')}/as-is.scenario.json`, message: 'not UTF-8', encoding: {} as never }];
    await show({ document: project({ problems }) });
    await openCreate();
    expect(page()).toContain('were not UTF-8; the version keeps them with replacement characters: as-is.');
  });

  it('stays with the process it was asked for, with what was typed', async () => {
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    const draw = (process: string): void => { act(() => root.render(<VersionsView host={host} process={process} />)); };
    draw(slugOf('Check-in'));
    await loaded();
    await openCreate();
    type('Name', 'Of check-in');
    draw(slugOf('Billing'));
    await says('Versions of Billing');
    expect(field('Name').value).toBe('Of check-in');
    expect(form()!.textContent).toContain('New version of Check-in');
    click(button('Create'));
    await says('created:');
    const made = versionsOf(host.document).find((c) => c.name === 'Of check-in')!;
    expect(made.processName).toBe('Check-in');
  });

  it('writes nothing into another project that has a process with the same slug', async () => {
    const host = await show();
    await openCreate();
    const [checkIn, ...others] = processesOf(hotel.document);
    host.document = { ...host.document, process: { slug: checkIn!.slug, name: checkIn!.name, id: 'process-otherproject' }, processes: others, versions: [] };
    click(button('Create'));
    await says('there is no process');
    expect(host.changes).toBe(0);
  });

  it('leaves a version 1 project as it was when the question is not accepted', async () => {
    const [checkIn] = processesOf(hotel.document);
    const single: ProjectDocument = { version: 1, id: 'p', name: 'Check-in', model: checkIn!.model, scenarios: checkIn!.scenarios, scenarioRevisions: checkIn!.scenarioRevisions, runs: [] };
    const slug = processesOf(single)[0]!.slug;
    const change = vi.fn(async () => null);
    await show({ document: single, onCanvas: slug, host: { change } });
    expect(rows()).toEqual([]);
    await openCreate();
    type('Name', 'First');
    await act(async () => { button('Create').click(); });
    expect(change).toHaveBeenCalledTimes(1);
    expect(field('Name').value).toBe('First');
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    const host = await show({ document: single, onCanvas: slug });
    await openCreate();
    click(button('Create'));
    await says('created:');
    expect(host.document.formatVersion).toBe(3);
    expect(host.document.versions).toHaveLength(1);
  });

  it('writes once however many times it is pressed', async () => {
    const change = vi.fn(() => new Promise<null>(() => {}));
    await show({ host: { change } });
    await openCreate();
    click(button('Create'));
    click(button('Create'));
    expect(change).toHaveBeenCalledTimes(1);
  });
});

describe('renaming and changing the state', () => {
  const draft = (): ProjectDocument => withCard(ARCHIVED, { state: 'draft', releasedOn: undefined as never })(project());

  it('renames, and gives the focus back to the button', async () => {
    const host = await show();
    const opener = button('Rename and note', rowOf(ARCHIVED));
    click(opener);
    type('Name', ' After the audit ');
    click(button('Save'));
    await says('Version "After the audit" updated.');
    expect(card(host, ARCHIVED).name).toBe('After the audit');
    expect(document.activeElement).toBe(opener);
  });

  it('says when another version has the new name', async () => {
    await show();
    click(button('Rename and note', rowOf(ARCHIVED)));
    type('Name', '1.0');
    expect(page()).toContain('already has this name');
  });

  it.each([[ARCHIVED, 'archived'], [GONE, 'draft'], [RELEASED, 'released']])('writes nothing when nothing was chosen (%s)', async (id, state) => {
    const host = await show();
    await openState(id);
    expect(field<HTMLSelectElement>('State').value).toBe(state);
    click(button('Save'));
    await until(() => expect(form()).toBeNull());
    expect(host.changes).toBe(0);
  });

  it('does not write over a card that changed behind the form, and keeps what was typed', async () => {
    const host = await show();
    await openState(RELEASED);
    type('Valid until (optional)', '2028-06-30');
    await elsewhere(host, withCard(RELEASED, { state: 'archived', name: '1.0c' }));
    await says('The version changed while this form was open');
    expect(page()).toContain('Now: "1.0c" · Archived · Released on 2026-12-04 · Valid until 2027-12-31 · First version with the new payment step. It is no longer released, so the dates you typed do not apply.');
    expect(field<HTMLSelectElement>('State').value).toBe('archived');
    click(button('Save'));
    await until(() => expect(form()).toBeNull());
    expect(card(host, RELEASED).state).toBe('archived');
    expect(host.changes).toBe(1);
  });

  it.each(['the process is deleted', 'the list shows another process'])('keeps the form and what was typed when %s', async (how) => {
    const host = memoryHost(project(), read, { onCanvas: slugOf('Billing') });
    const { gate, hold } = held();
    const draw = (process: string): Promise<void> => act(async () => root.render(<VersionsView host={host} process={process} />));
    await draw(slugOf('Billing'));
    await loaded();
    click(button('Rename and note', rowOf(BILLING_2026)));
    type('Name', 'Mine');
    type('Note (optional)', 'My note');
    const goes = async (): Promise<void> => {
      if (how === 'the process is deleted') {
        host.document = { ...host.document, processes: host.document.processes!.filter((p) => p.slug !== slugOf('Billing')) };
        await draw(slugOf('Billing'));
      } else await draw(slugOf('Check-in'));
      await until(() => expect(page()).not.toContain('Versions of Billing'));
    };
    const change = hold(host);
    click(button('Save'));
    await goes();
    // The write is still running, and the form is the one that waits for it.
    expect([field('Name').value, field('Note (optional)').value]).toEqual(['Mine', 'My note']);
    expect(button('Cancel').getAttribute('aria-disabled')).toBe('true');
    gate.open();
    await says('Version "Mine" updated.');
    expect(change).toHaveBeenCalledTimes(1);
    expect(card(host, BILLING_2026)).toMatchObject({ name: 'Mine', note: 'My note' });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('does not take its own write for a change of somebody else', async () => {
    const host = await show();
    const change = host.change;
    let answer!: () => void;
    const wait = new Promise<void>((done) => { answer = done; });
    Object.assign(host, { change: async (operation: Parameters<typeof change>[0]) => { const done = await change(operation); await wait; return done; } });
    click(button('Rename and note', rowOf(ARCHIVED)));
    type('Name', 'Mine');
    click(button('Save'));
    await until(() => expect(rowOf(ARCHIVED).textContent).toContain('Mine'));
    expect(page()).not.toContain('The version changed while this form was open');
    answer();
    await says('Version "Mine" updated.');
    // The rest of a double click presses nothing.
    const second = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 });
    act(() => { button('Rename and note', rowOf(ARCHIVED)).dispatchEvent(second); });
    expect(form()).toBeNull();
  });

  it('says that the version changed before asking to archive another', async () => {
    const host = await show({ document: draft() });
    await openState(ARCHIVED);
    type('State', 'released');
    host.document = withCard(ARCHIVED, { name: 'Theirs' })(host.document);
    click(button('Save'));
    await says('Now: "Theirs"');
    expect(page()).not.toContain('Releasing');
  });

  it.each(['name', 'state'])('finds at Save a change the %s form was never drawn with', async (which) => {
    const host = await show({ document: draft() });
    if (which === 'name') click(button('Rename and note', rowOf(ARCHIVED)));
    else await openState(ARCHIVED);
    if (which === 'name') type('Name', 'Mine');
    else type('State', 'in-review');
    host.document = withCard(ARCHIVED, { name: 'Theirs' })(host.document);
    click(button('Save'));
    await says('Now: "Theirs"');
    expect(host.changes).toBe(0);
    if (which === 'name') expect(field('Name').value).toBe('Mine');
    else expect(field<HTMLSelectElement>('State').value).toBe('in-review');
    click(button('Save'));
    await until(() => expect(form()).toBeNull());
    expect(card(host, ARCHIVED)).toMatchObject(which === 'name' ? { name: 'Mine' } : { name: 'Theirs', state: 'in-review' });
  });

  it('releases after naming the version it archives; Cancel changes nothing', async () => {
    const host = await show({ document: draft() });
    await openState(ARCHIVED);
    expect(page()).toContain('The state is a label');
    type('State', 'released');
    click(button('Save'));
    await says('Releasing "Before the audit" archives "1.0".');
    expect(document.activeElement?.textContent).toContain('archives');
    click(button('Cancel', document.querySelector('.versiones-confirmar')!));
    expect(host.changes).toBe(0);
    expect(document.activeElement).toBe(button('Save'));
    click(button('Save'));
    await says('archives "1.0".');
    click(button('Release and archive'));
    await says('released; "1.0" archived.');
    expect(card(host, ARCHIVED)).toMatchObject({ state: 'released', releasedOn: '2027-01-01' });
    expect(card(host, RELEASED).state).toBe('archived');
    expect(rowOf(ARCHIVED).textContent).toContain('Released on 2027-01-01.');
  });

  it('writes a state once however many times it is pressed', async () => {
    const change = vi.fn(() => new Promise<null>(() => {}));
    await show({ host: { change } });
    await openState(ARCHIVED);
    type('State', 'draft');
    click(button('Save'));
    click(button('Save'));
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('asks again when another version was released behind the question', async () => {
    const host = await show({ document: draft() });
    await openState(ARCHIVED);
    type('State', 'released');
    click(button('Save'));
    await says('archives "1.0".');
    host.document = withCard(RELEASED, { name: '1.0b', id: 'version-other0000000' })(host.document);
    click(button('Release and archive'));
    await says('archives "1.0b".');
    expect(host.changes).toBe(0);
  });

  it('refuses a validity before the release beside the field, before asking', async () => {
    const host = await show({ document: draft() });
    await openState(ARCHIVED);
    type('State', 'released');
    type('Valid until (optional)', '2026-01-01');
    click(button('Save'));
    await says('"validUntil" is not valid.');
    expect(field('Valid until (optional)').getAttribute('aria-invalid')).toBe('true');
    expect(field('Valid until (optional)').value).toBe('2026-01-01');
    expect(page()).not.toContain('archives');
    expect(host.changes).toBe(0);
  });

  it('counts a half-typed date as typed, and refuses it', async () => {
    const onClose = vi.fn();
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    act(() => root.render(<VersionsWindow host={host} onClose={onClose} />));
    await loaded();
    await openState(RELEASED);
    // What a browser says of a date half typed: no value, and no change event.
    const releasedOn = field('Released on');
    Object.defineProperty(releasedOn, 'validity', { configurable: true, value: { badInput: true } });
    act(() => { releasedOn.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: '1' })); });
    click(button('Close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(page()).toContain('There is something typed.');
    click(button('Save'));
    await says('Complete the date or clear it.');
    expect(host.changes).toBe(0);
  });

  it('moves and removes the dates of a released version', async () => {
    const host = await show();
    await openState(RELEASED);
    expect(field('Released on').value).toBe('2026-12-04');
    type('Valid until (optional)', '');
    click(button('Save'));
    await says('updated.');
    expect(card(host, RELEASED)).toMatchObject({ state: 'released', releasedOn: '2026-12-04' });
    expect(card(host, RELEASED).validUntil).toBeUndefined();
  });

  it.each(['draft', 'in-review', 'released', 'archived'] as VersionState[])('offers from %s only what the engine accepts', async (from) => {
    const document_ = withCard(ARCHIVED, { state: from })(project());
    const accepted: VersionState[] = [];
    for (const to of Object.keys(TRANSITIONS) as VersionState[]) {
      await updateVersion(document_, read, ARCHIVED, { state: to, today: '2027-01-01', archivePrevious: true }).then(() => accepted.push(to), () => {});
    }
    expect([...TRANSITIONS[from]].sort()).toEqual(accepted.sort());
    await show({ document: document_ });
    await openState(ARCHIVED);
    expect(options().sort()).toEqual([from, ...accepted].sort());
  });

  it.each([
    ['changed', '<changed/>', 'so it cannot be released', 'The content changed after the version was created.'],
    ['missing', null, 'is not in this copy', 'The content of this version is not in this copy.'],
  ])('does not offer to release a version whose content is %s, and says why', async (_, bytes, why, inRow) => {
    const broken: ReadVersionFile = async (id, name) => (id === ARCHIVED && name === 'model.bpmn' ? (bytes === null ? null : new TextEncoder().encode(bytes)) : read(id, name));
    await show({ document: draft(), read: broken });
    await openState(ARCHIVED);
    expect(options()).toEqual(['draft', 'in-review', 'archived']);
    expect(form()!.textContent).toContain(why);
    expect(rowOf(ARCHIVED).textContent).toContain(inRow);
  });
});

describe('the window', () => {
  it('does not close over typed text, and closes after Cancel', async () => {
    const onClose = vi.fn();
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    act(() => root.render(<VersionsWindow host={host} onClose={onClose} />));
    await loaded();
    await openCreate();
    type('Name', 'Mine');
    act(() => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(onClose).not.toHaveBeenCalled();
    expect(page()).toContain('There is something typed.');
    click(button('Rename and note', rowOf(ARCHIVED)));
    expect(field('Name').value).toBe('Mine');
    click(button('Cancel'));
    expect(document.activeElement).toBe(button('Create a version'));
    click(button('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when the row of an open form went, with what was typed', async () => {
    const onClose = vi.fn();
    let revision = 0;
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    const later: VersionsHost = { ...host, get revision() { return revision; }, current: () => host.current() };
    act(() => root.render(<VersionsWindow host={later} onClose={onClose} />));
    await loaded();
    click(button('Rename and note', rowOf(ARCHIVED)));
    type('Name', 'Mine');
    host.document = project({ versions: hotel.cards.filter((c) => c.id !== ARCHIVED) });
    revision = 1;
    act(() => root.render(<VersionsWindow host={later} onClose={onClose} />));
    await says(`there is no version ${ARCHIVED}.`);
    click(button('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
