// @vitest-environment jsdom
/**
 * The view "Quality records" (#1302) over the Hotel of #1291. The app's side (menu, ⌘K, the question of
 * version 3, saving, undo, the notice on opening) is the wiring's, in `App.test.tsx`.
 */
import { encodeLila, type ProjectDocument } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { entryOf, FINDING, qualityHotel, SWITCH_ENTRY, withoutQuality } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { hotelPoolsRepository } from '../../../../packages/engine/test/project/fixtures/hotel-pools';
import { hotelRepository } from '../RaciView.fixture';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { hiddenCount, qualityTexts, reason, recordCount } from './comun';
import { memoryQualityHost, type MemoryQualityHost } from './fixture';
import type { QualityHost } from './host';
import { QualityRecords, QualityRecordsWindow } from './QualityRecords';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const V = en.calidad.vista;
const T = qualityTexts('en');
let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); setLocale('en'); });

const render = async (node: React.ReactNode): Promise<void> => { await act(async () => { root.render(node); }); };
/** The view over a host that draws it again after each change, as the app does. */
async function mount(document_: ProjectDocument = qualityHotel(), change?: QualityHost['change']): Promise<MemoryQualityHost> {
  const view = (): React.JSX.Element => <QualityRecords onGoTo={() => {}} host={change === undefined ? Object.assign(Object.create(host) as QualityHost, {}) : Object.assign(Object.create(host) as QualityHost, { change })} />;
  const host: MemoryQualityHost = memoryQualityHost(document_, async () => null, { onChange: () => { root.render(view()); } });
  await render(view());
  return host;
}
const control = (): HTMLInputElement | null => box.querySelector('input[role="switch"]');
const click = async (element: Element): Promise<void> => { await act(async () => { (element as HTMLElement).click(); }); };
const button = (name: string): HTMLButtonElement | undefined => [...box.querySelectorAll('button')].find((b) => b.textContent === name);
/** `records/quality.json` as a save writes it. */
const saved = (document_: ProjectDocument): string => strFromU8(unzipSync(encodeLila(document_))[SWITCH_ENTRY]!);
const off = (): ProjectDocument => ({ ...qualityHotel(), quality: { formatVersion: 1, enabled: false } });

describe('off', () => {
  it.each(['en', 'es'] as const)('a project that never had records holds the two texts of § 3.3 and the switch (%s)', async (locale) => {
    setLocale(locale);
    await mount(hotelRepository());
    const texts = qualityTexts(locale);
    const described = control()!.getAttribute('aria-describedby')!.split(' ').map((i) => document.getElementById(i)!.textContent);
    expect(described).toEqual([texts.qualityNotRecommended(), texts.qualityOwnNotes()]);
    expect(control()!.checked).toBe(false);
    expect(control()!.parentElement!.textContent).toBe((locale === 'en' ? en : es).calidad.vista.interruptor);
    expect(box.querySelector('.calidad-lista, table')).toBeNull();
    expect(box.textContent).not.toContain(texts.qualityHidden(0).slice(0, 15));
  });

  it('turning on writes the 44 bytes of the switch and shows the list; a second click takes it back without a question when there is no record', async () => {
    const host = await mount(withoutQuality(hotelPoolsRepository()));
    await click(control()!);
    const file = saved(host.document);
    expect(new TextEncoder().encode(file)).toHaveLength(44);
    expect(JSON.parse(file)).toEqual({ formatVersion: 1, enabled: true });
    expect(control()!.checked).toBe(true);
    await vi.waitFor(() => { expect(box.querySelector('.calidad-lista')).not.toBeNull(); });
    await click(control()!);
    expect(host.document.quality!.enabled).toBe(false);
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
  });

  it('the question of version 3 not accepted changes nothing', async () => {
    const change = vi.fn(async () => null);
    const host = await mount(hotelRepository(), change);
    const before = host.document;
    await click(control()!);
    expect(change).toHaveBeenCalledTimes(1);
    expect(host.document).toBe(before);
    expect(control()!.checked).toBe(false);
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(control()!.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('turning off', () => {
  it('says the text with the 7 records, deletes nothing, and writes false once confirmed', async () => {
    const host = await mount();
    const records = host.document.qualityRecords;
    await click(control()!);
    expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(T.qualityTurningOff(7));
    expect(document.activeElement).toBe(button(V.cancelar));
    expect(host.before).toHaveLength(0);

    await click(button(V.cancelar)!);
    expect(control()!.checked).toBe(true);
    expect(document.activeElement).toBe(control());

    await click(control()!);
    await click(button(V.apagar)!);
    expect(host.before).toHaveLength(1);
    expect(JSON.parse(saved(host.document))).toEqual({ formatVersion: 1, enabled: false });
    expect(host.document.qualityRecords).toBe(records);
    expect(Object.keys(unzipSync(encodeLila(host.document))).filter((n) => /^records\/quality-/.test(n))).toHaveLength(7);
    expect(control()!.checked).toBe(false);
    expect(document.activeElement).toBe(control());
    expect(box.textContent).toContain(T.qualityHidden(7));
    expect(box.querySelector('.calidad-lista, table')).toBeNull();
  });

  it('<n> counts an excluded record file too, and the notice "hidden" is for a project that is off and has records', () => {
    const excluded: ProjectDocument = { ...off(), problems: [{ file: entryOf('quality-finding', 'broken'), message: 'x Not loaded; kept as is.' }] };
    expect([recordCount(qualityHotel()), recordCount(off()), recordCount(excluded)]).toEqual([7, 7, 8]);
    expect([off(), excluded, qualityHotel(), hotelRepository()].map(hiddenCount)).toEqual([7, 8, 0, 0]);
  });
});

describe('what cannot be changed', () => {
  it('a records/quality.json that could not be read: the switch says so and writes nothing', async () => {
    const { quality: _quality, ...rest } = qualityHotel();
    const host = await mount({ ...rest, problems: [{ file: SWITCH_ENTRY, message: 'x Not loaded; kept as is.' }] });
    expect(control()!.getAttribute('aria-disabled')).toBe('true');
    expect(box.textContent).toContain('records/quality.json could not be read; fix or remove it by hand first.');
    const described = control()!.getAttribute('aria-describedby')!.split(' ').map((i) => document.getElementById(i)!.textContent);
    expect(described[0]).toBe('records/quality.json could not be read; fix or remove it by hand first.');
    await click(control()!);
    expect(host.before).toHaveLength(0);
    expect(control()!.checked).toBe(false);
  });

  it('a loose diagram has no switch', async () => {
    await render(<QualityRecords onGoTo={() => {}} loose host={memoryQualityHost(hotelRepository(), async () => null)} />);
    expect(control()).toBeNull();
    expect(box.textContent).toBe(V.suelto);
  });

  it('a refusal is said in the language of the screen; the switch waits while the change runs', async () => {
    let refuse!: (error: unknown) => void;
    const change = vi.fn(() => new Promise<never>((_ok, no) => { refuse = no; }));
    await mount(hotelRepository(), change);
    await click(control()!);
    expect(control()!.getAttribute('aria-disabled')).toBe('true');
    await click(control()!);
    expect(change).toHaveBeenCalledTimes(1);
    await act(async () => { refuse(new Error('A save is running.')); });
    expect(box.querySelector('[role="alert"]')!.textContent).toBe(reason(new Error('A save is running.'), 'en'));
    expect(control()!.getAttribute('aria-disabled')).toBe('false');
  });

  it('a late refusal does not land on another project, and another project drops the question', async () => {
    let refuse!: (error: unknown) => void;
    const change = (): Promise<never> => new Promise((_ok, no) => { refuse = no; });
    const first = memoryQualityHost(hotelRepository(), async () => null);
    await render(<QualityRecords onGoTo={() => {}} host={{ ...first, revision: 1, change }} />);
    await click(control()!);
    const other = memoryQualityHost(qualityHotel(), async () => null);
    await render(<QualityRecords onGoTo={() => {}} host={{ ...other, revision: 2, change }} />);
    await act(async () => { refuse(new Error('a late refusal')); });
    expect(box.textContent).not.toContain('a late refusal');
    await click(control()!);
    expect(box.querySelector('.calidad-confirmar')).not.toBeNull();
    await render(<QualityRecords onGoTo={() => {}} host={{ ...other, revision: 3, change }} />);
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
  });
});

describe('the question of turning off', () => {
  it('hangs next to the switch, and Escape answers it without closing what it is in', async () => {
    const host = await mount();
    await click(control()!);
    const group = box.querySelector('.calidad-confirmar')!;
    expect(group.parentElement).toBe(control()!.parentElement!.parentElement);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => { group.querySelector('button')!.dispatchEvent(escape); });
    // The default of this key is what closes a dialog.
    expect(escape.defaultPrevented).toBe(true);
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
    expect(document.activeElement).toBe(control());
    expect(host.before).toHaveLength(0);

    const free = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => { control()!.dispatchEvent(free); });
    expect(free.defaultPrevented).toBe(false);
  });

  it('the project changing under it leaves the focus on the switch', async () => {
    const first = memoryQualityHost(qualityHotel(), async () => null);
    await render(<QualityRecords onGoTo={() => {}} host={{ ...first, revision: 1 }} />);
    await click(control()!);
    expect(document.activeElement).toBe(button(V.cancelar));
    await render(<QualityRecords onGoTo={() => {}} host={{ ...first, revision: 2 }} />);
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
    expect(document.activeElement).toBe(control());
  });

  it('a second press on "Hide the records" while the change runs does nothing', async () => {
    const change = vi.fn(() => new Promise<never>(() => {}));
    await mount(qualityHotel(), change);
    await click(control()!);
    await click(button(V.apagar)!);
    await click(button(V.apagar)!);
    expect(change).toHaveBeenCalledTimes(1);
  });
});

describe('a new revision', () => {
  it('takes no click until it is read, and a late reading of the old one does not replace it', async () => {
    const change = vi.fn(async () => null);
    let old!: (document: ProjectDocument) => void;
    let next!: (document: ProjectDocument) => void;
    const host = memoryQualityHost(qualityHotel(), async () => null);
    const later = (keep: (give: (document: ProjectDocument) => void) => void) => (): Promise<ProjectDocument> => new Promise(keep);
    await render(<QualityRecords onGoTo={() => {}} host={{ ...host, revision: 1, change }} />);
    await render(<QualityRecords onGoTo={() => {}} host={{ ...host, revision: 2, change, current: later((give) => { old = give; }) }} />);
    await click(control()!);
    expect(control()!.getAttribute('aria-disabled')).toBe('true');
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
    expect(change).not.toHaveBeenCalled();

    await render(<QualityRecords onGoTo={() => {}} host={{ ...host, revision: 3, change, current: later((give) => { next = give; }) }} />);
    await act(async () => { next(off()); });
    await act(async () => { old(qualityHotel()); });
    expect(control()!.checked).toBe(false);
    expect(control()!.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('in the window of Classic', () => {
  it('has its title, and Escape closes it and gives the focus back', async () => {
    const opener = document.createElement('button');
    document.body.prepend(opener);
    opener.focus();
    const close = vi.fn();
    await render(<QualityRecordsWindow onGoTo={() => {}} host={memoryQualityHost(qualityHotel(), async () => null)} onClose={close} />);
    const dialog = document.querySelector('dialog')!;
    expect(dialog.querySelector('h2')!.textContent).toBe(en.calidad.ventana.titulo);
    expect(dialog.className).toContain('ancha');
    expect(dialog.textContent).not.toContain(FINDING);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });
});
