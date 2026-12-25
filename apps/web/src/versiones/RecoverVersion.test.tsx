// @vitest-environment jsdom
/** #1237: recovering a version without losing the working draft, over the versions Hotel of the engine (#1222). */
import {
  createVersion, processesOf, recoverVersion, versionsOf, withProcesses,
  type ProcessDocument, type ProjectDocument, type ReadVersionFile, type VersionCard,
} from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { memoryHost, type MemoryHost, type MemoryOptions } from './fixture';
import type { VersionsHost } from './host';
import { RecoverVersion, RecoverWindow } from './RecoverVersion';
import { VersionsView } from './VersionsView';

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
const SAVE = 'Save the current draft as a version and recover';
const DISCARD = 'Recover without saving it';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.setConfig({ testTimeout: 30_000 });
let hotel: VersionsHotel;
let root: Root;

beforeAll(async () => { hotel = await (await load!()).versionsHotel(); });
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setLocale('en');
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.querySelector('#root')!);
});
afterEach(() => { act(() => root.unmount()); setLocale('en'); });

const reader = (changes: Readonly<Record<string, string | null>> = {}): ReadVersionFile => async (id, name) => {
  const entry = `records/process-version/${id}/${name}`;
  const text = Object.hasOwn(changes, entry) ? changes[entry] : hotel.files[entry];
  return text === null || text === undefined ? null : new TextEncoder().encode(text);
};
const project = (more: Partial<ProjectDocument> = {}): ProjectDocument => ({ ...hotel.document, versions: hotel.cards, ...more });
const named = (document: ProjectDocument, name: string): ProcessDocument => processesOf(document).find((p) => p.name === name)!;
const checkIn = (document: ProjectDocument): ProcessDocument => named(document, 'Check-in');
const editDraft = (document: ProjectDocument, process: Partial<ProcessDocument>): ProjectDocument =>
  withProcesses(document, processesOf(document).map((p) => (p.name === 'Check-in' ? { ...p, ...process } : p)), { repository: true });

async function until(check: () => void): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    await act(() => new Promise<void>((done) => { setTimeout(done, 5); }));
    try { check(); return; } catch (error) { if (Date.now() > end) throw error; }
  }
}
const page = (): string => document.body.textContent!;
const says = (text: string): Promise<void> => until(() => expect(page()).toContain(text));
const buttons = (): string[] => [...document.querySelectorAll('.versiones-acciones button')].map((b) => b.textContent!);
const button = (label: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const click = (label: string): void => { act(() => { button(label).focus(); button(label).click(); }); };
const nameField = (): HTMLInputElement => document.querySelector<HTMLInputElement>('input[type="text"]')!;
function type(value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameField(), value);
    nameField().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const asNewProcess = (): void => { act(() => { document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click(); }); };

async function show(version = RELEASED, options: Partial<MemoryOptions> & { document?: ProjectDocument; read?: ReadVersionFile; host?: Partial<VersionsHost> } = {}) {
  const onClose = vi.fn();
  let host!: MemoryHost;
  const draw = (): void => root.render(<RecoverVersion host={host} version={version} onClose={onClose} />);
  host = memoryHost(options.document ?? project(), options.read ?? reader(), { onCanvas: checkIn(hotel.document).slug, ...options, onChange: () => draw() });
  Object.assign(host, options.host);
  act(draw);
  await until(() => expect(page()).not.toMatch(/Reading the version|Leyendo la versión/));
  return { host, onClose, draw };
}
const recovered = (): Promise<void> => says('Save the project to keep it.');
const changedNotice = 'The project changed while this was open. Nothing was recovered.';

describe('the question', () => {
  it('has the three buttons in order, the first focused and the name proposed; Cancel changes nothing', async () => {
    const { host, onClose } = await show();
    const before = host.document;
    expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']);
    expect(document.activeElement).toBe(button(SAVE));
    expect(nameField().value).toBe('Version 3');
    expect(page()).toContain('It will add');
    click('Cancel');
    expect([onClose.mock.calls.length, host.changes, host.document === before]).toEqual([1, 0, true]);
  });

  it('saves the draft and recovers; that version gives the draft back byte for byte and asks nothing', async () => {
    const { host } = await show();
    const draft = checkIn(host.document);
    click(SAVE);
    await recovered();
    expect(host.changes).toBe(1);
    const card = versionsOf(host.document, draft.id).find((c) => c.name === 'Version 3')!;
    expect(page()).toContain('The draft it replaced is in the version "Version 3".');
    expect(checkIn(host.document).model.xml).toContain('Bill the stay');
    expect(checkIn(host.document).model.revision).toBe(draft.model.revision + 1);
    expect(document.activeElement).toBe(button('Close'));

    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    const again = await show(card.id, { document: host.document });
    expect(buttons()).toEqual(['Recover', 'Cancel']);
    expect(document.activeElement).toBe(button('Recover'));
    click('Recover');
    await recovered();
    expect(checkIn(again.host.document).model.xml).toBe(draft.model.xml);
    expect(checkIn(again.host.document).scenarios).toEqual(draft.scenarios);
    expect(versionsOf(again.host.document, draft.id)).toHaveLength(3);
  });

  it('recovers without saving: no new version', async () => {
    const { host } = await show();
    click(DISCARD);
    await recovered();
    expect(versionsOf(host.document)).toHaveLength(4);
    expect(checkIn(host.document).model.xml).not.toContain('Hand over the key');
    expect(page()).not.toContain('The draft it replaced');
  });

  it.each([['changed', 'changed\n'], ['missing', null]])('does not count a version of the draft whose model is %s', async (_, text) => {
    const made = await createVersion(project(), reader(), checkIn(hotel.document).id!, { name: '1.1', createdAt: '2026-12-20T10:00:00.000Z' });
    await show(RELEASED, { document: made.document });
    expect(buttons()).toEqual(['Recover', 'Cancel']);
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    // As a reopened file: the frozen files are read, not held by the document.
    const { versionContents, ...document_ } = made.document;
    const scenarios = Object.fromEntries(Object.entries(versionContents![made.id]!.scenarios).map(([name, value]) => [`records/process-version/${made.id}/${name}`, value]));
    await show(RELEASED, { document: document_, read: reader({ ...scenarios, [`records/process-version/${made.id}/model.bpmn`]: text }) });
    expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']);
  });

  it('asks again when the draft was edited after it was asked, and recovers nothing', async () => {
    const { host } = await show();
    const edited = editDraft(host.document, { model: { ...checkIn(host.document).model, xml: checkIn(host.document).model.xml.replace('Hand over the key', 'Give the key') } });
    // Not drawn again: what a value being typed does.
    host.document = edited;
    click(DISCARD);
    await says(changedNotice);
    expect([host.changes, host.document === edited]).toEqual([0, true]);
    expect(document.activeElement!.textContent).toContain(changedNotice);
    // It is read again before a second answer counts.
    await act(() => new Promise<void>((done) => { setTimeout(done, 200); }));
    click(DISCARD);
    await recovered();
    expect(host.changes).toBe(1);
  });

  it('asks the three buttons when a saved draft was edited before Recover', async () => {
    const made = await createVersion(project(), reader(), checkIn(hotel.document).id!, { name: '1.1', createdAt: '2026-12-20T10:00:00.000Z' });
    const { host } = await show(RELEASED, { document: made.document });
    host.document = editDraft(host.document, { scenarios: {} });
    click('Recover');
    await says(changedNotice);
    await until(() => expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']));
    expect(host.changes).toBe(0);
  });

  it('asks again when the version that held the draft was deleted meanwhile', async () => {
    const made = await createVersion(project(), reader(), checkIn(hotel.document).id!, { name: '1.1', createdAt: '2026-12-20T10:00:00.000Z' });
    const { host } = await show(RELEASED, { document: made.document });
    host.document = { ...made.document, versions: hotel.cards };
    click('Recover');
    await until(() => expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']));
    expect(host.changes).toBe(0);
  });

  it('says that the version was deleted while it was asked', async () => {
    const { host } = await show();
    host.document = project({ versions: hotel.cards.filter((c) => c.id !== RELEASED) });
    click(SAVE);
    await says(`there is no version ${RELEASED}.`);
    expect([host.changes, buttons()]).toEqual([0, ['Cancel']]);
  });
});

describe('refusals', () => {
  async function refused(host: MemoryHost, text: string): Promise<void> {
    const before = host.document;
    click(SAVE);
    await says(text);
    expect([host.changes, host.document === before]).toEqual([0, true]);
    expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']);
  }

  it('says a name of 121 characters beside the name, and keeps it', async () => {
    const { host } = await show();
    type('x'.repeat(121));
    await refused(host, '"name" is not valid.');
    expect(nameField().value).toBe('x'.repeat(121));
    expect(document.activeElement).toBe(nameField());
  });

  it('says two scenario names that are one on many systems', async () => {
    const scenario = checkIn(hotel.document).scenarios['as-is.scenario.json']!;
    const scenarios = { 'Base.scenario.json': scenario, 'base.scenario.json': scenario };
    const { host } = await show(RELEASED, { document: editDraft(project(), { scenarios }) });
    await refused(host, 'it is equal to');
  });

  it('says the limit of 200 versions', async () => {
    const card = hotel.cards.find((c) => c.id === ARCHIVED)!;
    const versions = [...hotel.cards, ...Array.from({ length: 198 }, (_, i) => ({ ...card, id: `version-${String(i).padStart(12, '0')}` }))];
    const { host } = await show(RELEASED, { document: project({ versions }) });
    await refused(host, '200 versions at most in this process.');
  });

  const problem = (name: string) => [{ file: `processes/${checkIn(hotel.document).slug}/${name}`, message: 'not JSON' }];

  it('names before pressing a scenario the new version will not have', async () => {
    await show(RELEASED, { document: project({ problems: problem('broken.scenario.json') }) });
    expect(page()).toContain('These scenarios could not be read and will not be in the version: broken.');
  });

  it('does not write over a scenario that could not be read', async () => {
    const { 'to-be.scenario.json': _, ...scenarios } = checkIn(hotel.document).scenarios;
    const { host } = await show(RELEASED, { document: editDraft(project({ problems: problem('to-be.scenario.json') }), { scenarios }) });
    await refused(host, 'to-be.scenario.json could not be read and would be overwritten');
  });

  it('says why the canvas could not open the recovered model, with no version made', async () => {
    const change: VersionsHost['change'] = async (operation) => {
      await operation(project(), reader());
      throw new Error('the canvas could not open it');
    };
    const { host } = await show(RELEASED, { host: { change } });
    await refused(host, 'the canvas could not open it');
  });

  it('waits for the answer, and a double click asks once', async () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    const { host, onClose } = await show();
    const real = host.change;
    const change = vi.fn(async (operation: Parameters<typeof real>[0]) => { await wait; return real(operation); });
    Object.assign(host, { change });
    click(DISCARD);
    click(DISCARD);
    click(SAVE);
    click('Cancel');
    expect(page()).toContain('Recovering…');
    await act(async () => { release(); });
    await recovered();
    expect([change.mock.calls.length, host.changes, onClose.mock.calls.length]).toEqual([1, 1, 0]);
  });

  it('keeps the question when the person did not accept version 3', async () => {
    const { host } = await show(RELEASED, { host: { change: async () => null } });
    click(SAVE);
    await until(() => expect(button(SAVE).getAttribute('aria-disabled')).toBe('false'));
    expect([host.changes, document.activeElement]).toEqual([0, button(SAVE)]);
  });
});

describe('what is recovered', () => {
  it('removes a scenario the version lacks, which the saved version keeps', async () => {
    const { host } = await show(ARCHIVED);
    click(SAVE);
    await recovered();
    expect(Object.keys(checkIn(host.document).scenarios)).toEqual(['as-is.scenario.json']);
    const card = versionsOf(host.document).find((c) => c.name === 'Version 3')!;
    expect(card.files.map((f) => f.name)).toContain('to-be.scenario.json');
  });

  it('changes the process of the version, not the one on the canvas', async () => {
    const { host } = await show(BILLING_2026);
    const before = checkIn(host.document);
    expect(page()).toContain('Recover "Billing 2026" of Billing');
    // Its draft is what 2026 froze.
    click('Recover');
    await recovered();
    expect(checkIn(host.document)).toEqual(before);
  });

  it('recovers as a new process, and says of the shared BPMN process id before', async () => {
    const { host } = await show();
    const before = checkIn(host.document);
    asNewProcess();
    expect(buttons()).toEqual(['Recover as a new process', 'Cancel']);
    expect(page()).toContain('A new process "Check-in (1.0)" is added.');
    expect(page()).toContain('It declares the same BPMN process id as Check-in,');
    click('Recover as a new process');
    await recovered();
    expect(named(host.document, 'Check-in (1.0)').model.xml).toContain('Bill the stay');
    expect(checkIn(host.document)).toEqual(before);
    expect(versionsOf(host.document)).toHaveLength(4);
  });

  it('recovers a deleted process only as a new one', async () => {
    const { host } = await show(GONE);
    expect(buttons()).toEqual(['Recover as a new process', 'Cancel']);
    expect(document.querySelector('input')).toBeNull();
    expect(page()).toContain('this version can only be recovered as a new process');
    expect(page()).toContain('the same BPMN process id as Billing,');
    click('Recover as a new process');
    await recovered();
    expect(named(host.document, 'Night audit (2025)')).toBeDefined();
  });

  it('does not offer a missing version, and says why', async () => {
    await show(RELEASED, { read: reader({ [`records/process-version/${RELEASED}/model.bpmn`]: null }) });
    expect(page()).toContain('the content of this version is not in this copy.');
    expect(buttons()).toEqual(['Cancel']);
  });

  it('offers a changed version with its notice, and says after what was left out', async () => {
    const { host } = await show(RELEASED, { read: reader({ [`records/process-version/${RELEASED}/to-be.scenario.json`]: 'broken' }) });
    expect(page()).toContain('The content changed after the version was created.');
    click(DISCARD);
    await recovered();
    expect(page()).toContain('Left out because they could not be read: to-be.');
    expect(Object.keys(checkIn(host.document).scenarios)).toEqual(['as-is.scenario.json']);
  });

  it('is in Spanish', async () => {
    setLocale('es');
    const { onClose } = await show(ARCHIVED);
    expect(buttons()).toEqual(['Guardar el borrador actual como versión y recuperar', 'Recuperar sin guardarlo', 'Cancelar']);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('the window', () => {
  it.each([['Escape'], ['Cancel'], ['after recovering']])('gives the focus back to the row: %s', async (how) => {
    let host!: MemoryHost;
    let open: string | null = null;
    const draw = (): void => root.render(<>
      <VersionsView host={host} onRecover={(id) => { open = id; draw(); }} />
      {open !== null && <RecoverWindow host={host} version={open} onClose={() => { open = null; draw(); }} />}
    </>);
    host = memoryHost(project(), reader(), { onCanvas: checkIn(hotel.document).slug, onChange: () => draw() });
    act(draw);
    await until(() => expect(document.querySelector('[data-version]')).not.toBeNull());
    const before = host.document;
    const row = document.querySelector<HTMLElement>(`[data-version="${ARCHIVED}"]`)!;
    const opener = button('Recover', row);
    act(() => { opener.focus(); opener.click(); });
    await until(() => expect(button(SAVE)).toBeDefined());
    const dialog = document.querySelector('dialog')!;
    if (how === 'Escape') act(() => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    else if (how === 'Cancel') click('Cancel');
    else {
      click(DISCARD);
      await recovered();
      act(() => button('Close', dialog.querySelector('.versiones-recuperar')!).click());
    }
    expect([document.querySelector('dialog'), document.activeElement]).toEqual([null, opener]);
    expect(host.document === before).toBe(how !== 'after recovering');
  });
});

describe('what changed while it asked', () => {
  const frozen = (name: string): string => `records/process-version/${RELEASED}/${name}`;

  async function asksAgain(host: MemoryHost, label: string): Promise<void> {
    const before = host.document;
    click(label);
    await says(changedNotice);
    expect([host.changes, host.document === before]).toEqual([0, true]);
  }

  it.each([['ok', undefined], ['already changed', 'first']])('asks again when a frozen file was altered: %s before', async (_, first) => {
    const changes: Record<string, string> = first === undefined ? {} : { [frozen('model.bpmn')]: `${hotel.files[frozen('model.bpmn')]!}<!--${first}-->` };
    const { host } = await show(RELEASED, { read: (id, name) => reader(changes)(id, name) });
    changes[frozen('model.bpmn')] = `${hotel.files[frozen('model.bpmn')]!}<!--later-->`;
    await asksAgain(host, DISCARD);
    await says('The content changed after the version was created.');
  });

  it('asks again when the version was renamed', async () => {
    const { host } = await show();
    host.document = { ...host.document, versions: hotel.cards.map((c) => (c.id === RELEASED ? { ...c, name: '1.0.1' } : c)) };
    await asksAgain(host, DISCARD);
  });

  it('asks again when a scenario of the draft was edited', async () => {
    const { host } = await show();
    const { scenarios } = checkIn(host.document);
    host.document = editDraft(host.document, { scenarios: { ...scenarios, 'as-is.scenario.json': { ...scenarios['as-is.scenario.json']!, name: 'Edited' } } });
    await asksAgain(host, DISCARD);
  });

  it('asks again when a file of the draft stopped being read', async () => {
    const { host } = await show();
    host.document = { ...host.document, problems: [{ file: `processes/${checkIn(host.document).slug}/new.scenario.json`, message: 'not JSON' }] };
    await asksAgain(host, DISCARD);
  });

  it('does not compare the draft for a new process', async () => {
    const { host } = await show();
    asNewProcess();
    host.document = editDraft(host.document, { scenarios: {} });
    click('Recover as a new process');
    await recovered();
    expect(host.changes).toBe(1);
  });

  it('asks, without the text of the refusal, when the engine says the draft is no longer saved', async () => {
    const made = await createVersion(project(), reader(), checkIn(hotel.document).id!, { name: '1.1', createdAt: '2026-12-20T10:00:00.000Z' });
    const { host } = await show(RELEASED, { document: made.document });
    host.document = { ...made.document, versions: hotel.cards };
    await asksAgain(host, 'Recover');
    expect(page()).not.toContain('the current draft is not saved in any version');
    expect(document.activeElement!.textContent).toContain(changedNotice);
  });

  const withTwin = async (document_: ProjectDocument): Promise<ProjectDocument> =>
    (await createVersion(document_, reader(), checkIn(hotel.document).id!, { name: 'Elsewhere', createdAt: '2026-12-20T10:00:00.000Z' })).document;
  const heldText = 'The working draft is already in the version "Elsewhere"';

  it('says which version holds the draft once one appears', async () => {
    const { host, draw } = await show();
    type('Mine');
    host.document = await withTwin(host.document);
    act(draw);
    await says(heldText);
    expect(buttons()).toEqual(['Recover', 'Cancel']);
    expect(host.changes).toBe(0);
  });

  it('names the version being recovered when the draft became what it holds', async () => {
    const { host, draw } = await show(ARCHIVED);
    expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']);
    const id = checkIn(host.document).id!;
    host.document = (await recoverVersion(host.document, reader(), ARCHIVED, { as: 'draft', createdAt: '2026-12-20T10:00:00.000Z', discardDraft: true })).document;
    expect(checkIn(host.document).id).toBe(id);
    act(draw);
    await says('The working draft is already in the version "Before the audit"');
  });

  it('says it too when one appeared without being drawn and the first button was pressed', async () => {
    const { host } = await show();
    type('Mine');
    host.document = await withTwin(host.document);
    click(SAVE);
    await recovered();
    expect(page()).toContain(heldText);
    expect(versionsOf(host.document).some((c) => c.name === 'Mine')).toBe(false);
  });
});

describe('a draft with characters that were not text', () => {
  const broken = (): ProjectDocument => editDraft(project(), {
    model: { ...checkIn(hotel.document).model, xml: checkIn(hotel.document).model.xml.replace('Hand over the key', 'Hand over the \uFFFD') },
  });
  const notice = 'characters that could not be read as text';

  it('says it before the first button', async () => {
    await show(RELEASED, { document: broken() });
    expect(page()).toContain(notice);
    expect(buttons()).toEqual([SAVE, DISCARD, 'Cancel']);
  });

  it('refuses to save it again when the newest version has that text, and leaves a new process as the way', async () => {
    const made = await createVersion(broken(), reader(), checkIn(hotel.document).id!, { name: 'Broken', createdAt: '2026-12-20T10:00:00.000Z' });
    const { host } = await show(RELEASED, { document: made.document });
    const before = host.document;
    click(SAVE);
    await says('nothing changed since the version "Broken"');
    expect(page()).toContain('recover this version as a new process.');
    expect([host.changes, host.document === before]).toEqual([0, true]);
    asNewProcess();
    click('Recover as a new process');
    await recovered();
    expect(checkIn(host.document)).toEqual(checkIn(before));
  });
});

describe('a press nobody meant', () => {
  it('ignores the second click of a double click', async () => {
    const { host } = await show();
    act(() => { button(DISCARD).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); });
    await act(() => new Promise<void>((done) => { setTimeout(done, 50); }));
    expect(host.changes).toBe(0);
    // Nor does it change where the version goes, when the second click lands on the choice.
    const radio = document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!;
    act(() => { radio.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); });
    expect(radio.checked).toBe(false);
  });

  it('does not let a held Enter press a button', async () => {
    await show();
    const press = (repeat: boolean): boolean => button(SAVE).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    expect([press(false), press(true)]).toEqual([true, false]);
  });

  it('keeps the window while it is recovering', async () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    const onClose = vi.fn();
    const host = memoryHost(project(), reader(), { onCanvas: checkIn(hotel.document).slug });
    const real = host.change;
    Object.assign(host, { change: async (operation: Parameters<typeof real>[0]) => { await wait; return real(operation); } });
    act(() => root.render(<RecoverWindow host={host} version={RELEASED} onClose={onClose} />));
    await until(() => expect(button(DISCARD)).toBeDefined());
    click(DISCARD);
    act(() => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    act(() => { button('Close').click(); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await recovered();
  });

  it('shows the id of the shared BPMN process with Advanced', async () => {
    await show(RELEASED, { showIds: true });
    asNewProcess();
    expect(page()).toContain(`the same BPMN process id as Check-in (${checkIn(hotel.document).model.id}),`);
  });
});
