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

/** Lets the reads and the digests of a view end. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await act(() => new Promise<void>((done) => { setTimeout(done, 0); }));
}

async function show(options: Partial<MemoryOptions> & { document?: ProjectDocument; read?: ReadVersionFile; host?: Partial<VersionsHost> } = {},
  props: Partial<VersionsViewProps> = {}): Promise<MemoryHost> {
  let host!: MemoryHost;
  const draw = (): void => root.render(<VersionsView host={options.host === undefined ? host : Object.assign(host, options.host)} {...props} />);
  host = memoryHost(options.document ?? project(), options.read ?? read, { onCanvas: slugOf('Check-in'), ...options, onChange: () => draw() });
  act(draw);
  await settle();
  return host;
}

const all = <T extends Element = HTMLElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];
const rows = (): string[] => all('[data-version]').map((li) => li.dataset.version!);
const rowOf = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-version="${id}"]`)!;
const page = (): string => document.body.textContent!;
const button = (label: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const field = <T extends HTMLElement = HTMLInputElement>(label: string): T =>
  all<HTMLLabelElement>('label.campo').find((l) => l.querySelector('span')!.textContent === label)!.querySelector('input, textarea, select') as unknown as T;

async function click(element: HTMLElement): Promise<void> {
  act(() => { element.focus(); element.click(); });
  await settle();
}
async function type(label: string, value: string): Promise<void> {
  const input = field<HTMLInputElement>(label);
  const proto = Object.getPrototypeOf(input) as object;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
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
    for (const label of ['Open', 'Recover', 'Compare', 'Delete']) await click(button(label, rowOf(ARCHIVED)));
    expect(calls).toEqual(['view', 'recover', 'compare', 'delete'].map((a) => `${a} ${ARCHIVED}`));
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
    await click(button('Show more (100 of 1000)'));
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
    await click(button('Create a version'));
    expect(field('Name').value).toBe('Version 3');
    expect(document.activeElement).toBe(field('Name'));
    expect(page()).toContain('Leave out the names of people.');
    // #1225 gives 6,498 and about 2,634 bytes for the name 1.1; "Version 3" is 6 bytes longer.
    expect(page()).toMatch(/It will add 6,504 bytes to the project \(2,6\d\d bytes in a \.lila\)\./);
    await type('Name', '1.1');
    expect(page()).toMatch(/It will add 6,498 bytes to the project \(2,6\d\d bytes in a \.lila\)\./);
    await type('Name', 'Version 3');
    await click(button('Create'));
    expect(page()).toMatch(/Version "Version 3" created: 6,504 bytes \(2,6\d\d bytes in a \.lila\)\. Save the project to keep it\./);
    expect(document.activeElement?.textContent).toContain('Version "Version 3" created');
    expect(versionsOf(host.document).some((c) => c.name === 'Version 3' && c.state === 'draft')).toBe(true);
    expect(processesOf(host.document)).toEqual(processesOf(hotel.document));
    expect(rows()).toHaveLength(4);
  });

  it('proposes the version tag of the diagram when no version has it', async () => {
    const [checkIn, ...others] = processesOf(hotel.document);
    const tagged = async (tag: string): Promise<ProjectDocument> => {
      const xml = await annotateElement(checkIn!.model.xml, checkIn!.model.id, { versionTag: tag });
      return project({ model: { ...checkIn!.model, xml }, processes: others, scenarios: checkIn!.scenarios });
    };
    for (const [tag, proposed] of [['1.1', '1.1'], ['1.0', 'Version 3']] as const) {
      await show({ document: await tagged(tag) });
      await click(button('Create a version'));
      expect(field('Name').value).toBe(proposed);
      act(() => root.unmount());
      root = createRoot(document.querySelector('#root')!);
    }
  });

  it('refuses when nothing changed, in the form, and creates nothing', async () => {
    const host = await show();
    await click(button('Create a version'));
    await click(button('Create'));
    await click(button('Create a version'));
    await click(button('Create'));
    expect(document.querySelector('form')!.textContent).toContain('nothing changed since the version "Version 3"');
    expect(host.changes).toBe(1);
  });

  it.each([['name', 'x'.repeat(121)], ['name', ''], ['note', 'x'.repeat(2001)]])('says beside the field why the %s is refused and keeps it', async (which, value) => {
    const host = await show();
    await click(button('Create a version'));
    const label = which === 'name' ? 'Name' : 'Note (optional)';
    await type(label, value);
    await click(button('Create'));
    expect(field(label).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field(label));
    expect(page()).toContain(`"${which}" is not valid.`);
    expect(field(label).value).toBe(value);
    expect(host.changes).toBe(0);
  });

  it('names before creating a scenario that could not be read', async () => {
    const problems = [{ file: `processes/${slugOf('Check-in')}/broken.scenario.json`, message: 'not JSON' }];
    await show({ document: project({ problems }) });
    await click(button('Create a version'));
    expect(page()).toContain('could not be read and will not be in the version: broken.');
    await click(button('Create'));
    expect(page()).toContain('Left out because they could not be read: broken.');
  });

  it('leaves a version 1 project as it was when the question is not accepted', async () => {
    const [checkIn] = processesOf(hotel.document);
    const single: ProjectDocument = { version: 1, id: 'p', name: 'Check-in', model: checkIn!.model, scenarios: checkIn!.scenarios, scenarioRevisions: checkIn!.scenarioRevisions, runs: [] };
    const slug = processesOf(single)[0]!.slug;
    const change = vi.fn(async () => null);
    await show({ document: single, onCanvas: slug, host: { change } });
    expect(rows()).toEqual([]);
    await click(button('Create a version'));
    await type('Name', 'First');
    await click(button('Create'));
    expect(change).toHaveBeenCalledTimes(1);
    expect(field('Name').value).toBe('First');
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    const host = await show({ document: single, onCanvas: slug });
    await click(button('Create a version'));
    await click(button('Create'));
    expect(host.document.formatVersion).toBe(3);
    expect(host.document.versions).toHaveLength(1);
  });

  it('writes once however many times it is pressed', async () => {
    const change = vi.fn(() => new Promise<null>(() => {}));
    await show({ host: { change } });
    await click(button('Create a version'));
    await click(button('Create'));
    await click(button('Create'));
    expect(change).toHaveBeenCalledTimes(1);
  });
});

describe('renaming and changing the state', () => {
  const draft = (): ProjectDocument => project({ versions: hotel.cards.map((c) => (c.id === ARCHIVED ? { ...c, state: 'draft' as const, releasedOn: undefined as never } : c)) });

  it('renames, and gives the focus back to the button', async () => {
    const host = await show();
    const opener = button('Rename and note', rowOf(ARCHIVED));
    await click(opener);
    await type('Name', ' After the audit ');
    await click(button('Save'));
    expect(versionsOf(host.document).find((c) => c.id === ARCHIVED)!.name).toBe('After the audit');
    expect(document.activeElement).toBe(opener);
    expect(page()).toContain('Version "After the audit" updated.');
  });

  it('says when another version has the name', async () => {
    await show();
    await click(button('Rename and note', rowOf(ARCHIVED)));
    await type('Name', '1.0');
    expect(page()).toContain('already has this name');
  });

  it('releases after naming the version it archives; Cancel changes nothing', async () => {
    const host = await show({ document: draft() });
    await click(button('State and dates', rowOf(ARCHIVED)));
    expect(page()).toContain('The state is a label');
    await type('State', 'released');
    await click(button('Save'));
    expect(page()).toContain('Releasing "Before the audit" archives "1.0".');
    expect(document.activeElement?.textContent).toContain('archives');
    await click(button('Cancel', document.querySelector('.versiones-confirmar')!));
    expect(host.changes).toBe(0);
    expect(document.activeElement).toBe(button('Save'));
    await click(button('Save'));
    await click(button('Release and archive'));
    const states = new Map(versionsOf(host.document).map((c) => [c.id, c]));
    expect(states.get(ARCHIVED)).toMatchObject({ state: 'released', releasedOn: '2027-01-01' });
    expect(states.get(RELEASED)!.state).toBe('archived');
    expect(rowOf(ARCHIVED).textContent).toContain('Released on 2027-01-01.');
  });

  it('asks again when another version was released behind the question', async () => {
    const host = await show({ document: draft() });
    await click(button('State and dates', rowOf(ARCHIVED)));
    await type('State', 'released');
    await click(button('Save'));
    host.document = { ...host.document, versions: host.document.versions!.map((c) => (c.id === RELEASED ? { ...c, name: '1.0b', id: 'version-other0000000' } : c)) };
    await click(button('Release and archive'));
    expect(host.changes).toBe(0);
    expect(page()).toContain('archives "1.0b".');
  });

  it('refuses a validity before the release beside the field, before asking', async () => {
    const host = await show({ document: draft() });
    await click(button('State and dates', rowOf(ARCHIVED)));
    await type('State', 'released');
    await type('Valid until (optional)', '2026-01-01');
    await click(button('Save'));
    expect(field('Valid until (optional)').getAttribute('aria-invalid')).toBe('true');
    expect(field('Valid until (optional)').value).toBe('2026-01-01');
    expect(page()).toContain('"validUntil" is not valid.');
    expect(page()).not.toContain('archives');
    expect(host.changes).toBe(0);
  });

  it('moves and removes the dates of a released version', async () => {
    const host = await show();
    await click(button('State and dates', rowOf(RELEASED)));
    expect(field('Released on').value).toBe('2026-12-04');
    await type('Valid until (optional)', '');
    await click(button('Save'));
    const card = versionsOf(host.document).find((c) => c.id === RELEASED)!;
    expect(card).toMatchObject({ state: 'released', releasedOn: '2026-12-04' });
    expect(card.validUntil).toBeUndefined();
  });

  it.each(['draft', 'in-review', 'released', 'archived'] as VersionState[])('offers from %s only what the engine accepts', async (from) => {
    const document_ = project({ versions: hotel.cards.map((c) => (c.id === ARCHIVED ? { ...c, state: from } : c)) });
    const accepted: VersionState[] = [];
    for (const to of Object.keys(TRANSITIONS) as VersionState[]) {
      await updateVersion(document_, read, ARCHIVED, { state: to, today: '2027-01-01', archivePrevious: true }).then(() => accepted.push(to), () => {});
    }
    expect([...TRANSITIONS[from]].sort()).toEqual(accepted.sort());
    await show({ document: document_ });
    await click(button('State and dates', rowOf(ARCHIVED)));
    const offered = [...field<HTMLSelectElement>('State').options].map((o) => o.value);
    expect(offered.sort()).toEqual([...accepted, ...(from === 'released' ? ['released'] : [])].sort());
  });

  it.each([
    ['changed', '<changed/>', 'so it cannot be released', 'The content changed after the version was created.'],
    ['missing', null, 'is not in this copy', 'The content of this version is not in this copy.'],
  ])('does not offer to release a version whose content is %s, and says why', async (_, bytes, why, inRow) => {
    const broken: ReadVersionFile = async (id, name) => (id === ARCHIVED && name === 'model.bpmn' ? (bytes === null ? null : new TextEncoder().encode(bytes)) : read(id, name));
    await show({ document: draft(), read: broken });
    await click(button('State and dates', rowOf(ARCHIVED)));
    expect([...field<HTMLSelectElement>('State').options].map((o) => o.value)).toEqual(['in-review', 'archived']);
    expect(document.querySelector('form')!.textContent).toContain(why);
    expect(rowOf(ARCHIVED).textContent).toContain(inRow);
  });
});

describe('the window', () => {
  it('does not close over typed text, and closes after Cancel', async () => {
    const onClose = vi.fn();
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    act(() => root.render(<VersionsWindow host={host} onClose={onClose} />));
    await settle();
    await click(button('Create a version'));
    await type('Name', 'Mine');
    act(() => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(onClose).not.toHaveBeenCalled();
    expect(page()).toContain('There is something typed.');
    await click(button('Rename and note', rowOf(ARCHIVED)));
    expect(field('Name').value).toBe('Mine');
    await click(button('Cancel'));
    expect(document.activeElement).toBe(button('Create a version'));
    await click(button('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when the row of an open form went, with what was typed', async () => {
    const onClose = vi.fn();
    let revision = 0;
    const host = memoryHost(project(), read, { onCanvas: slugOf('Check-in') });
    const later: VersionsHost = { ...host, get revision() { return revision; }, current: () => host.current() };
    act(() => root.render(<VersionsWindow host={later} onClose={onClose} />));
    await settle();
    await click(button('Rename and note', rowOf(ARCHIVED)));
    await type('Name', 'Mine');
    host.document = project({ versions: hotel.cards.filter((c) => c.id !== ARCHIVED) });
    revision = 1;
    act(() => root.render(<VersionsWindow host={later} onClose={onClose} />));
    await settle();
    expect(page()).toContain(`there is no version ${ARCHIVED}.`);
    await click(button('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
