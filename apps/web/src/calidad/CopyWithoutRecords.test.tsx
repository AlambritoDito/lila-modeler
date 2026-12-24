// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeLilaArchive, setQualityEnabled, versionFileReader } from '@lila-modeler/engine/project';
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
  await act(async () => root.render(<CopyWithoutRecords host={host} kept={() => preserved} onSave={onSave} onClose={onClose} {...props} />));
  await settle(() => !text().includes('Reading the project') && !text().includes('Leyendo el proyecto'));
  return { host, project, pdfEntry, onSave, onClose };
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

describe('ExportWorkbook (#1309)', () => {
  it('gives the workbook and its name while on, and is not there while off', async () => {
    const { bytes } = await copyFixture();
    const { document: project, preserved } = decodeLilaArchive(bytes);
    const host = memoryQualityHost(project, versionFileReader(preserved));
    const onFile = vi.fn();
    await act(async () => root.render(<ExportWorkbook host={host} onFile={onFile} />));
    act(() => button('Export').click());
    await settle(() => onFile.mock.calls.length === 1);
    expect(onFile.mock.calls[0]![1]).toBe(`${project.name} quality records.xlsx`);
    expect((onFile.mock.calls[0]![0] as Uint8Array).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));

    await act(async () => { await host.change((d) => ({ document: setQualityEnabled(d, false) })); });
    await act(async () => root.render(<ExportWorkbook host={host} onFile={onFile} />));
    expect(button('Export')).toBeUndefined();
  });
});
