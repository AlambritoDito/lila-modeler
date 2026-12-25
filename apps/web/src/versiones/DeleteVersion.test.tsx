// @vitest-environment jsdom
import {
  decodeLilaArchive, encodeLila, processesOf, updateVersion, versionFileReader, versionsOf, withProcesses,
  type ProjectDocument, type ReadVersionFile, type VersionCard,
} from '@lila-modeler/engine/project';
import { unzipSync } from 'fflate';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { DeleteWindow } from './DeleteVersion';
import { memoryHost, type MemoryHost } from './fixture';
import { VersionWindow } from './VersionViewer';
import { VersionsWindow } from './VersionsView';

// jsdom draws no SVG: the viewer is here for its buttons.
vi.mock('./VersionCanvas', () => ({ VersionCanvas: () => null }));

const [load] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<VersionsHotel>; versionsHotelLila: () => Promise<Uint8Array> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
interface VersionsHotel {
  readonly document: ProjectDocument;
  readonly cards: readonly VersionCard[];
  readonly files: Readonly<Record<string, string>>;
}
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';
const GONE = 'version-7d2k4f6h8j1m';
const CONFIRM = 'This cannot be undone. The version leaves the file when you save; until then, restoring a recovery copy brings it back.';
const RELEASED_REFUSAL = 'a released version cannot be deleted; archive it first.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let hotel: VersionsHotel;
let lila: Uint8Array;
let read: ReadVersionFile;
let root: Root;

beforeAll(async () => {
  const fixture = await load!();
  hotel = await fixture.versionsHotel();
  lila = await fixture.versionsHotelLila();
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
vi.setConfig({ testTimeout: 30_000 });

async function until(check: () => void): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    await act(() => new Promise<void>((done) => { setTimeout(done, 5); }));
    try { check(); return; } catch (error) { if (Date.now() > end) throw error; }
  }
}

const project = (cards: readonly VersionCard[] = hotel.cards): ProjectDocument => ({ ...hotel.document, versions: cards });
const slugOf = (name: string): string => processesOf(hotel.document).find((p) => p.name === name)!.slug;
const all = <T extends Element = HTMLElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];
const rows = (): string[] => all('li[data-version]').map((li) => li.dataset.version!);
const rowOf = (id: string): HTMLElement => document.querySelector<HTMLElement>(`li[data-version="${id}"]`)!;
const dialogs = (): HTMLDialogElement[] => all<HTMLDialogElement>('dialog[open]');
const question = (): HTMLElement => document.querySelector<HTMLElement>('.versiones-borrar')!;
const button = (label: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const click = (element: HTMLElement): void => { act(() => { element.focus(); element.click(); }); };
const has = (host: MemoryHost, id: string): boolean => versionsOf(host.document).some((c) => c.id === id);

/** The list with its delete on top, and the viewer between when it is asked for, as the app mounts them. */
function App({ host }: { host: MemoryHost }): React.JSX.Element {
  const [viewed, setViewed] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  return <>
    <VersionsWindow host={host} process={slugOf('Check-in')} onClose={() => {}} onView={setViewed} onDelete={setDeleting} />
    {viewed !== null && <VersionWindow host={host} version={viewed} onExport={() => {}} onDelete={setDeleting} onClose={() => setViewed(null)} />}
    {deleting !== null && <DeleteWindow host={host} version={deleting} onClose={() => setDeleting(null)} />}
  </>;
}

async function show(document_: ProjectDocument = project(), reader: ReadVersionFile = read): Promise<MemoryHost> {
  let host!: MemoryHost;
  const draw = (): void => root.render(<App host={host} />);
  host = memoryHost(document_, reader, { onCanvas: slugOf('Check-in'), onChange: () => draw() });
  act(draw);
  await until(() => expect(rows().length).toBeGreaterThan(0));
  return host;
}

async function ask(id: string): Promise<void> {
  click(button('Delete', rowOf(id)));
  await until(() => expect(question().querySelector('h3')).not.toBeNull());
}
/** Another screen changed the project while the question was up. */
async function elsewhere(host: MemoryHost, change: (d: ProjectDocument) => ProjectDocument): Promise<void> {
  await act(async () => { await host.change(async (d) => ({ document: change(d) })); });
  await until(() => {});
}
async function confirm(): Promise<void> {
  click(button('Delete', question()));
  await until(() => expect(question()).toBeNull());
}

describe('deleting a version', () => {
  it('asks with the text of § 4.4 and, confirmed, leaves the focus on the next row', async () => {
    const host = await show();
    const before = host.document;
    await ask(ARCHIVED);
    expect(question().textContent).toContain('Delete "Before the audit" of Check-in?');
    expect(question().textContent).toContain(CONFIRM);
    expect(document.activeElement).toBe(button('Cancel', question()));
    await confirm();
    await until(() => expect(rows()).toEqual([RELEASED, GONE]));
    expect(document.activeElement).toBe(rowOf(GONE));
    expect(dialogs()).toHaveLength(1);
    expect(host.changes).toBe(1);
    // Nothing else changed: the working drafts, their scenarios and runs are the same objects.
    expect(processesOf(host.document)).toEqual(processesOf(before));
    expect({ ...host.document, versions: before.versions }).toEqual(before);
    expect(host.document.versions).toEqual(before.versions!.filter((c) => c.id !== ARCHIVED));
  });

  it('takes the previous row after the last, and the heading after the only one', async () => {
    await show();
    await ask(GONE);
    await confirm();
    await until(() => expect(rows()).toEqual([RELEASED, ARCHIVED]));
    expect(document.activeElement).toBe(rowOf(ARCHIVED));
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    await show(project(hotel.cards.filter((c) => c.id === ARCHIVED)));
    await ask(ARCHIVED);
    await confirm();
    await until(() => expect(rows()).toEqual([]));
    expect(document.activeElement?.textContent).toBe('Versions of Check-in');
  });

  it('cancels without a change and gives the focus back to the button', async () => {
    const host = await show();
    await ask(ARCHIVED);
    click(button('Cancel', question()));
    await until(() => expect(question()).toBeNull());
    expect(host.changes).toBe(0);
    expect(document.activeElement).toBe(button('Delete', rowOf(ARCHIVED)));
  });

  it('is not offered on a released row, which says to archive it first', async () => {
    await show();
    expect(button('Delete', rowOf(RELEASED))).toBeUndefined();
    expect(rowOf(RELEASED).textContent).toContain(RELEASED_REFUSAL);
    expect(rowOf(ARCHIVED).textContent).not.toContain(RELEASED_REFUSAL);
  });

  it('refuses a version released between the question and the answer', async () => {
    const host = await show();
    await ask(ARCHIVED);
    await elsewhere(host, (d) => ({ ...d, versions: d.versions!.map((c) => (c.id === ARCHIVED ? { ...c, state: 'released' as const } : c)) }));
    await until(() => expect(question().textContent).toContain(RELEASED_REFUSAL));
    expect(button('Delete', question())).toBeUndefined();
    expect(has(host, ARCHIVED)).toBe(true);
  });

  it('asks again when the version changed, and deletes nothing until answered', async () => {
    const host = await show();
    await ask(ARCHIVED);
    // Between the answer and its turn: what the host runs the operation on is not what was shown.
    const change = host.change;
    Object.assign(host, { change: async (operation: Parameters<typeof change>[0]) => {
      Object.assign(host, { change });
      host.document = { ...host.document, versions: host.document.versions!.map((c) => (c.id === ARCHIVED ? { ...c, name: 'Renamed' } : c)) };
      return change(operation);
    } });
    click(button('Delete', question()));
    await until(() => expect(question().textContent).toContain('Delete "Renamed" of Check-in?'));
    expect(question().textContent).toContain('Nothing was deleted.');
    expect(has(host, ARCHIVED)).toBe(true);
    await confirm();
    expect(has(host, ARCHIVED)).toBe(false);
  });

  it('says so when the version is already gone, or its process was deleted', async () => {
    const host = await show();
    await ask(ARCHIVED);
    await elsewhere(host, (d) => {
      const checkIn = slugOf('Check-in');
      return withProcesses(d, processesOf(d).filter((p) => p.slug !== checkIn), { repository: true });
    });
    await until(() => expect(question().textContent).toContain('Nothing was deleted.'));
    await elsewhere(host, (d) => ({ ...d, versions: d.versions!.filter((c) => c.id !== ARCHIVED) }));
    await until(() => expect(question().textContent).toContain('there is no version constructor.'));
    expect(button('Delete', question())).toBeUndefined();
  });

  it('keeps the focus in the question when the version goes or is released under it', async () => {
    const host = await show();
    await ask(ARCHIVED);
    act(() => button('Delete', question()).focus());
    await elsewhere(host, (d) => ({ ...d, versions: d.versions!.map((c) => (c.id === ARCHIVED ? { ...c, state: 'released' as const } : c)) }));
    await until(() => expect(button('Delete', question())).toBeUndefined());
    expect(document.activeElement).toBe(button('Cancel', question()));
    await elsewhere(host, (d) => ({ ...d, versions: d.versions!.filter((c) => c.id !== ARCHIVED) }));
    await until(() => expect(question().textContent).toContain('there is no version constructor.'));
    expect(document.activeElement).toBe(button('Cancel', question()));
  });

  it('keeps the version and says why when the change is rejected or not accepted', async () => {
    const host = await show();
    Object.assign(host, { change: async () => { throw new Error('A save is running.'); } });
    await ask(ARCHIVED);
    click(button('Delete', question()));
    await until(() => expect(question().textContent).toContain('A save is running.'));
    Object.assign(host, { change: async () => null });
    click(button('Delete', question()));
    await until(() => expect(button('Delete', question()).getAttribute('aria-disabled')).toBe('false'));
    expect(has(host, ARCHIVED)).toBe(true);
  });

  it('writes once for a double click', async () => {
    const host = await show();
    await ask(ARCHIVED);
    const change = vi.spyOn(host, 'change');
    const remove = button('Delete', question());
    act(() => { remove.click(); remove.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); remove.click(); });
    await until(() => expect(question()).toBeNull());
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('from the viewer, closes it too', async () => {
    const host = await show();
    click(button('Open', rowOf(ARCHIVED)));
    await until(() => expect(button('Delete', document.querySelector('[data-viewer-of]')!)).toBeDefined());
    click(button('Delete', document.querySelector('[data-viewer-of]')!));
    await until(() => expect(question()?.querySelector('h3')).toBeTruthy());
    await confirm();
    await until(() => expect(rows()).toEqual([RELEASED, GONE]));
    expect(document.querySelector('[data-viewer-of]')).toBeNull();
    expect(dialogs()).toHaveLength(1);
    expect(document.activeElement).toBe(rowOf(GONE));
    expect(has(host, ARCHIVED)).toBe(false);
  });

  it('has no button in the viewer of a released version', async () => {
    await show();
    click(button('Open', rowOf(RELEASED)));
    await until(() => expect(document.querySelector('[data-viewer-of]')!.textContent).toContain(RELEASED_REFUSAL));
    expect(button('Delete', document.querySelector('[data-viewer-of]')!)).toBeUndefined();
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await show();
    click(button('Eliminar', rowOf(ARCHIVED)));
    await until(() => expect(question()?.textContent).toContain('¿Eliminar «Before the audit» de Check-in?'));
    expect(question().textContent).toContain('Esto no se puede deshacer. La versión sale del archivo cuando guardas; hasta entonces, restaurar una copia de recuperación la trae de vuelta.');
  });

  it('is in the file until the save, which leaves out its card and its files', async () => {
    const { document: opened, preserved } = decodeLilaArchive(lila);
    const host = await show(opened, versionFileReader(preserved));
    const entries = (bytes: Uint8Array): string[] => Object.keys(unzipSync(bytes)).filter((name) => name.startsWith(`records/process-version/${ARCHIVED}`));
    expect(entries(lila)).toHaveLength(3);
    await ask(ARCHIVED);
    await confirm();
    expect(entries(encodeLila(host.document, preserved))).toEqual([]);
    // What was not saved is what a reload reads: the version, `ok`.
    const again = decodeLilaArchive(lila);
    await expect(updateVersion(again.document, versionFileReader(again.preserved), ARCHIVED, { state: 'draft', today: '2027-01-01' })).resolves.toBeDefined();
  });
});
