// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeLilaArchive, setQualityEnabled, versionFileReader, type ProjectDocument } from '@lila-modeler/engine/project';
import { PHOTO } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { setLocale } from '../i18n';
import { CopyWithoutRecords, type CopyWithoutRecordsProps } from './CopyWithoutRecords';
import { ExportWorkbook } from './ExportWorkbook';
import { memoryQualityHost } from './fixture';
import { copyFixture, MAP_ENTRY, PHOTO_ENTRY } from './fixture-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.querySelector('#root')!);
});
afterEach(() => { act(() => root.unmount()); setLocale('en'); vi.restoreAllMocks(); });

/** Lets the copy, which reads and writes a ZIP, finish. */
async function settle(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await act(() => new Promise((resolve) => { setTimeout(resolve, 10); }));
  expect(done()).toBe(true);
}
const text = (): string => document.body.textContent!;
const button = (name: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const headings = (): string[] => [...document.querySelectorAll('h3')].map((h) => h.textContent!);

async function mount(changes: Parameters<typeof copyFixture>[0] = {}, props: Partial<CopyWithoutRecordsProps> = {}) {
  const { bytes, pdfEntry } = await copyFixture(changes);
  const { document: project, preserved } = decodeLilaArchive(bytes);
  const host = memoryQualityHost(project, versionFileReader(preserved));
  const onSave = vi.fn<CopyWithoutRecordsProps['onSave']>();
  const onClose = vi.fn();
  const render = (host_: typeof host = host) => act(async () => root.render(<CopyWithoutRecords host={host_} kept={() => preserved} onSave={onSave} onClose={onClose} {...props} />));
  await render();
  await settle(() => !text().includes('Reading the project') && !text().includes('Leyendo el proyecto'));
  return { host, project, pdfEntry, onSave, onClose, render };
}

describe('CopyWithoutRecords (#1309)', () => {
  it('says what stays and lists, under its heading, each thing there is', async () => {
    await mount({ ['attachments/' + 'a'.repeat(64) + '.pdf']: strToU8('orphan') });
    expect(text()).toContain('KPI measurements and versions stay in the copy.');
    expect(headings()).toEqual(['Only evidence', 'Evidence that stays', 'Record files that could not be read, so their evidence is not listed', 'Attached files with no document']);
    const [only, stays] = document.querySelectorAll('section');
    expect(only!.textContent).toContain('Photo of the check-in form');
    expect(stays!.textContent).toContain('Night audit reportSomething else uses it.');
    expect(text()).toContain('records/quality-action/bad.json');
    expect(text()).toContain('Attached files in the copy that no document refers to: 1.');
    expect(document.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
    expect(text()).not.toContain(PHOTO);
  });

  it('in Spanish, with a broken map both documents stay, and there is no box', async () => {
    setLocale('es');
    await mount({ [MAP_ENTRY]: strToU8('not json') });
    expect(headings()).toEqual(['Evidencia que se queda', 'Archivos de registros que no se pudieron leer, así que su evidencia no aparece en la lista']);
    expect(text()).toContain('Las mediciones de KPI y las versiones se quedan en la copia.');
    expect(document.querySelectorAll('section li')).toHaveLength(3);
    expect(document.querySelector('input[type=checkbox]')).toBeNull();
  });

  it('gives the bytes and the name, with the photo and its file gone when the box is ticked, and closes', async () => {
    const { project, host, pdfEntry, onSave, onClose } = await mount();
    act(() => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    act(() => button('Save the copy').click());
    await settle(() => onClose.mock.calls.length === 1);
    const [bytes, name] = onSave.mock.calls[0]!;
    expect(name).toBe(`${project.name} (without quality records).lila`);
    const copy = decodeLilaArchive(bytes);
    expect(Object.keys(copy.preserved.entries)).not.toContain(pdfEntry);
    expect(copy.document.catalog!.map((o) => `catalog/document/${o.id}.json`)).not.toContain(PHOTO_ENTRY);
    expect(copy.document.qualityRecords).toBeUndefined();
    expect(host.document).toBe(project);
    expect(host.before).toEqual([]);
  });

  it('stays open and says why when the copy is refused, and stays when the person cancels', async () => {
    const onSave = vi.fn<CopyWithoutRecordsProps['onSave']>().mockRejectedValueOnce(new Error('E-DESTINO-INVALIDO')).mockResolvedValueOnce(false);
    const { onClose } = await mount({}, { onSave });
    act(() => button('Save the copy').click());
    await settle(() => text().includes('The copy was not saved. E-DESTINO-INVALIDO'));
    act(() => button('Save the copy').click());
    await settle(() => onSave.mock.calls.length === 2);
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog().open).toBe(true);
  });

  it('a reload that lost only the bytes of catalog objects says so, and the copy lacks nothing', async () => {
    await mount({}, { missing: { entries: [], objects: 29 } });
    expect(text()).toContain('29 catalog objects may be saved in standard formatting');
    expect(text()).not.toContain('could not be restored');
    expect(button('Save the copy')).toBeDefined();
    expect(button('Cancel')).toBeUndefined(); // No notice says «cancel»: Close is the way out.
  });

  it('record files a reload lost are not said: the copy leaves them out', async () => {
    await mount({}, { missing: { entries: ['records/quality.json', 'records/quality-finding/a.json'], objects: 0 } });
    expect(text()).not.toContain('could not be restored');
    expect(button('Save the copy')).toBeDefined();
  });

  it('names a lost attached file by its document, not by its hash, and counts the rest', async () => {
    const { pdfEntry } = await copyFixture();
    const hashed = ['a', 'b'].map((c) => `attachments/${c.repeat(64)}.pdf`);
    await mount({}, { missing: { entries: [pdfEntry, ...hashed, 'records/quality.json'], objects: 0 } });
    expect(text()).toContain('files it kept beside its document could not be restored: "Form.pdf" ("Photo of the check-in form") and 2 more.');
    expect(text()).not.toContain('a'.repeat(64));
    expect(button('Copy without them')).toBeDefined();
  });

  it('says what a reload could not recover before the copy is saved', async () => {
    const { onSave } = await mount({}, { missing: { entries: ['notes/gone.txt'], objects: 0 } });
    expect(text()).toContain('files it kept beside its document could not be restored: notes/gone.txt. The copy will not include them.');
    expect(onSave).not.toHaveBeenCalled();
    expect(button('Copy without them')).toBeDefined();
    expect(button('Save the copy')).toBeUndefined();
  });

  it('has the Cancel its notice of a reload names, which saves nothing', async () => {
    const { onSave, onClose } = await mount({}, { missing: { entries: ['notes/gone.txt'], objects: 0 } });
    act(() => button('Cancel').click());
    await settle(() => onClose.mock.calls.length === 1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('never calls the save picker: it only gives the bytes to the app', async () => {
    const picker = vi.fn();
    vi.stubGlobal('showSaveFilePicker', picker);
    const { onClose } = await mount();
    act(() => button('Save the copy').click());
    await settle(() => onClose.mock.calls.length === 1);
    expect(picker).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

const dialog = (): HTMLDialogElement => document.querySelector('dialog')!;
const box = (): HTMLInputElement | null => document.querySelector('input[type=checkbox]');
const escape = (): void => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })); };
const pause = () => act(() => new Promise((resolve) => { setTimeout(resolve, 200); }));
/** A control that names the photo: it is then evidence that stays. */
const usingPhoto = (d: ProjectDocument): ProjectDocument =>
  ({ ...d, catalog: [...d.catalog!, { type: 'control', id: 'control-new', name: 'New', revision: 1, evidenceRefs: [PHOTO] }] });

describe('CopyWithoutRecords: focus and late changes (#1309)', () => {
  it.each([false, true])('gives the focus back after saving (over another dialog: %s)', async (over) => {
    document.body.insertAdjacentHTML('afterbegin', over ? '<dialog open><button id="opener">Open</button></dialog>' : '<button id="opener">Open</button>');
    const opener = document.querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    const below = opener.closest('dialog');
    if (below !== null) {
      below.showModal = () => { below.open = true; };
      below.close = () => { below.open = false; };
    }
    const { onClose } = await mount();
    if (below !== null) expect(below.open).toBe(false);
    button('Save the copy').focus();
    act(() => button('Save the copy').click());
    await settle(() => onClose.mock.calls.length === 1);
    expect(document.activeElement).toBe(opener);
    if (below !== null) expect(below.open).toBe(true);
    below?.remove();
    opener.remove();
  });

  it('saves once for a double click', async () => {
    const { onSave, onClose } = await mount();
    act(() => { button('Save the copy').click(); button('Save the copy').click(); });
    await settle(() => onClose.mock.calls.length > 0);
    await pause();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when Escape comes before the copy is made', async () => {
    const { onSave, onClose } = await mount();
    act(() => { button('Save the copy').click(); escape(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => root.render(null));
    await pause();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('does not save, and unticks, when what the box would leave out is no longer what was shown', async () => {
    const { host, onSave } = await mount();
    act(() => box()!.click());
    host.document = usingPhoto(host.document); // Without the dialog being told.
    act(() => button('Save the copy').click());
    await settle(() => text().includes('The evidence changed'));
    expect(onSave).not.toHaveBeenCalled();
    expect(box()).toBeNull();
  });

  it('unticks and says so when a change takes a ticked document off the list, with the focus kept inside', async () => {
    const { host, render } = await mount();
    act(() => box()!.click());
    box()!.focus();
    await act(async () => { await host.change((d) => ({ document: usingPhoto(d) })); });
    await render();
    await settle(() => box() === null);
    expect(text()).toContain('The evidence changed');
    expect(document.activeElement).toBe(button('Save the copy'));
  });

  it('a later change clears the error of a project that could not be read', async () => {
    const { host, render } = await mount();
    const broken = { ...host, revision: 1, current: async (): Promise<ProjectDocument> => { throw new Error('busy'); } };
    await render(broken);
    await settle(() => text().includes('busy'));
    await render({ ...host, revision: 2 });
    await settle(() => !text().includes('busy'));
  });

  it('keeps the focus on the first new row after «Show more»', async () => {
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`records/quality-action/bad-${String(i).padStart(3, '0')}.json`, strToU8('{')]));
    await mount(many);
    act(() => button('Show more (200 of 201)').click());
    expect(document.activeElement?.tagName).toBe('LI');
    expect(document.activeElement).toBe(document.activeElement!.parentElement!.children[200]);
  });
});

describe('ExportWorkbook (#1309)', () => {
  it('gives the workbook and its name while on, and is not there while off', async () => {
    const { bytes } = await copyFixture();
    const { document: project, preserved } = decodeLilaArchive(bytes);
    const host = memoryQualityHost(project, versionFileReader(preserved));
    const onFile = vi.fn().mockReturnValueOnce(false);
    await act(async () => root.render(<ExportWorkbook host={host} onFile={onFile} />));
    act(() => button('Export').click());
    await settle(() => onFile.mock.calls.length === 1);
    await pause();
    expect(document.querySelector('[role=status]')).toBeNull(); // Cancelled: no notes.
    act(() => button('Export').click());
    await settle(() => document.querySelector('[role=status]') !== null);
    expect(document.querySelector('[role=status]')!.textContent).toBe('record files that could not be read: 1; see the unreadable sheet.');
    expect(onFile.mock.calls[0]![1]).toBe(`${project.name} quality records.xlsx`);
    expect((onFile.mock.calls[0]![0] as Uint8Array).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));

    await act(async () => { await host.change((d) => ({ document: setQualityEnabled(d, false) })); });
    await act(async () => root.render(<ExportWorkbook host={host} onFile={onFile} />));
    expect(button('Export')).toBeUndefined();
  });
});
