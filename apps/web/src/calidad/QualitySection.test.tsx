// @vitest-environment jsdom
/**
 * "Quality records" on the cards and the element panel (#1307, RM-10 § 5.4): the acceptance criteria
 * over the quality Hotel on the versions Hotel, at `today` 2027-01-05.
 */
import { qualityList, type ProjectDocument, type QualityFilters, type QualityRecord } from '@lila-modeler/engine/project';
import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTION_DONE, CHECK_IN, FINDING, FINDING_KEYS, PHOTO, qualityHotel, SAVED_VERSION,
} from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { RECONCILIATION } from '../../../../packages/engine/test/project/fixtures/risk-hotel';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { memoryQualityHost, withVersion, type MemoryQualityHost } from './fixture';
import { QualityRecordWindow } from './QualityRecordWindow';
import { QualitySection, type QualityCards, type QualityOpenRecord, type QualitySubject } from './QualitySection';

vi.mock('@lila-modeler/engine/project', async (original) => {
  const engine = await original<typeof import('@lila-modeler/engine/project')>();
  return { ...engine, qualityList: vi.fn(engine.qualityList) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const T = en.calidad.seccion;
const L = en.calidad.lista;
const SUPERVISOR = 'role-h6sh3f8t2s7v';

const versions = withVersion(qualityHotel(), SAVED_VERSION, CHECK_IN);
let root: Root;
let box: HTMLDivElement;
let host: MemoryQualityHost;
const onShowAll = vi.fn<(filters: QualityFilters) => void>();
const onLeave = vi.fn();
beforeEach(() => {
  setLocale('en');
  onShowAll.mockReset();
  onLeave.mockReset();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); setLocale('en'); });

const settle = async (ms = 10): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** What a card does with a key that reaches it. */
const under = vi.fn();
const onGoTo = vi.fn();
/** Another opening of the app: a copy of the project has the same id. */
let reopen: () => void;
/** The app: the section inside what may drop it, and the one window of a record beside it, keyed by the opening. */
function App({ subject, extra, section: drawsSection = true }: { readonly subject: QualitySubject; readonly extra: Partial<QualityCards>; readonly section?: boolean }): React.JSX.Element {
  const [opening, setOpening] = useState(1);
  const [asked, setAsked] = useState<{ readonly record: QualityOpenRecord; readonly opening: number } | null>(null);
  reopen = () => setOpening((n) => n + 1);
  return (
    <>
      <div onKeyDown={under}>
        {drawsSection && <QualitySection key={opening} on host={Object.create(host) as MemoryQualityHost} subject={subject} onShowAll={onShowAll} onLeave={onLeave} wait={0}
          onOpen={(record) => setAsked({ record, opening })} {...extra} />}
      </div>
      {asked?.opening === opening && <QualityRecordWindow key={opening} host={Object.create(host) as MemoryQualityHost} record={asked.record} onClose={() => setAsked(null)} onGoTo={onGoTo} />}
    </>
  );
}
let redraw: (section?: boolean) => void;
async function mount(subject: QualitySubject, project: ProjectDocument = versions, extra: Partial<QualityCards> = {}): Promise<void> {
  redraw = (drawsSection = true) => { root.render(<StrictMode><App subject={subject} extra={extra} section={drawsSection} /></StrictMode>); };
  host = memoryQualityHost(project, async () => null, { onChange: () => redraw() });
  await act(async () => { redraw(); });
  await settle();
}
const drawn = (): string => box.firstElementChild!.innerHTML;
const section = (): HTMLElement | null => box.querySelector('[data-seccion="quality"]');
const names = (within: ParentNode = box): string[] => [...within.querySelectorAll('li button.calidad-nombre')].map((b) => b.textContent!);
const row = (name: string): HTMLElement => [...box.querySelectorAll('li')].find((li) => li.querySelector('button')?.textContent === name)!;
const count = (): string | undefined => box.querySelector('.ficha-conteo')?.textContent ?? undefined;

const CHECK: QualitySubject = { process: 'check-in' };
const OF_CONTROL: QualitySubject = { object: { type: 'control', id: RECONCILIATION } };
const AUDIT = 'Front desk, autumn round';
const KEYS = 'Keys handed over before payment';
const IDENTITY = 'Identity not checked for late arrivals';
const PHOTOGRAPH = 'Photograph the printed form';
const PRINT = 'Print the form when the booking is made';
const SECOND = 'Add a second reader of the night log';

describe('what each card and the panel list', () => {
  it('check-in: the five records that concern it, pending first, actions marked as through their finding', async () => {
    await mount(CHECK);
    expect(names()).toEqual([KEYS, IDENTITY, PRINT, PHOTOGRAPH, AUDIT]);
    expect(count()).toBe('5');
    for (const name of [PHOTOGRAPH, PRINT]) expect(row(name).textContent).toContain(L.porHallazgo(IDENTITY));
    expect(row(IDENTITY).querySelector('.calidad-seccion-via')).toBeNull();
    // What is pending and overdue is said first, and overdue is a word with its date.
    expect(box.querySelector('.calidad-seccion-resumen')!.textContent).toBe(`${T.pendientes(2)} (${T.vencidos(1)})`);
    expect(row(KEYS).querySelector('.calidad-vencido')!.textContent).toBe(L.vencido('2026-12-15'));
  });

  it('the panel of Task_Verify: the finding and its two actions, under the name of version 1.0', async () => {
    await mount({ process: 'check-in', element: 'Task_Verify' });
    const groups = [...box.querySelectorAll('.calidad-seccion-grupo')];
    expect(groups.map((g) => g.querySelector('h4')?.textContent)).toEqual(['Version 1.0']);
    expect(names(groups[0]!)).toEqual([IDENTITY, PRINT, PHOTOGRAPH]);
  });

  it('elements called __proto__ and toString, and a record called constructor', async () => {
    for (const element of ['__proto__', 'toString']) {
      await mount({ process: 'check-in', element });
      expect(names()).toEqual([KEYS]);
      expect(box.querySelector('h4')).toBeNull();
    }
    host = memoryQualityHost(versions, async () => null, { showIds: true });
    await act(async () => { root.render(<QualitySection on host={host} subject={{ process: 'check-in', element: 'toString' }} onShowAll={onShowAll} onOpen={() => {}} />); });
    await settle();
    expect(box.querySelector('.registro-id')!.textContent).toBe(FINDING_KEYS);
    // Ids that name nothing are answered with nothing, not with what `Object.prototype` holds.
    for (const id of ['constructor', '__proto__']) {
      await mount({ object: { type: 'control', id } });
      expect(names()).toEqual([]);
    }
  });

  it('the control: four; the role: the four it owns; the photo: the one it is evidence of', async () => {
    await mount(OF_CONTROL);
    expect(names()).toHaveLength(4);
    expect(names().sort()).toEqual([IDENTITY, PHOTOGRAPH, PRINT, SECOND].sort());
    await mount({ object: { type: 'role', id: SUPERVISOR } });
    expect(names().sort()).toEqual([KEYS, IDENTITY, PRINT, SECOND].sort());
    await mount({ object: { type: 'document', id: PHOTO } });
    expect(names()).toEqual([PHOTOGRAPH]);
  });

  it('none, a unit or a system, and a process that is not there', async () => {
    await mount({ object: { type: 'risk', id: 'risk-nothing' } });
    expect(section()!.querySelector('.calidad-seccion-vacio')!.textContent).toBe(T.ninguno);
    expect(section()!.querySelector('button')).toBeNull();
    for (const subject of [{ object: { type: 'system', id: 'x' } }, { object: { type: 'unit', id: 'x' } }, { process: 'constructor' }]) {
      await mount(subject);
      expect(drawn()).toBe('');
    }
  });
});

/** The Hotel with `n` more open findings about check-in, every second one overdue. */
function many(n: number, base: ProjectDocument = qualityHotel()): ProjectDocument {
  const added: QualityRecord[] = Array.from({ length: n }, (_, i) => ({
    formatVersion: 1, type: 'quality-finding', id: `quality-finding-m${String(i).padStart(11, '0')}`, name: `Finding number ${i}`,
    state: 'open', kind: 'observation', about: [{ process: CHECK_IN }], dueOn: i % 2 === 0 ? '2026-12-01' : '2027-06-01',
  }));
  return { ...base, qualityRecords: [...base.qualityRecords!, ...added] };
}

describe('bounds', () => {
  it('60 records about one process: 50 rows, 10 more, and the list filtered by that process', async () => {
    await mount(CHECK, many(55)); // and the five of the fixture
    expect(names()).toHaveLength(50);
    expect(box.querySelector('.calidad-seccion-pie > span')!.textContent).toBe(T.mas(10));
    const link = [...box.querySelectorAll('button')].find((b) => b.textContent === T.verLista)!;
    await act(async () => link.click());
    expect(onLeave).toHaveBeenCalledOnce();
    expect(onShowAll).toHaveBeenCalledWith({ process: CHECK_IN });
  });

  it('gives the list the filter of an element and of an object', async () => {
    for (const [subject, filters] of [
      [{ process: 'check-in', element: 'toString' }, { process: CHECK_IN, element: 'toString' }],
      [OF_CONTROL, { object: `control/${RECONCILIATION}` }],
    ] as const) {
      await mount(subject);
      await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === T.verLista)!.click());
      expect(onShowAll).toHaveBeenLastCalledWith(filters);
    }
  });

  it('5,000 records: typing on the canvas does not compute them again', async () => {
    await mount(CHECK, many(4995));
    expect(names()).toHaveLength(50);
    const computed = vi.mocked(qualityList);
    computed.mockClear();
    // A new document with the same records, as an edit of the diagram gives.
    for (let i = 0; i < 20; i++) {
      await act(async () => { await host.change((now) => ({ document: { ...now, name: `typed ${i}` } })); });
    }
    await settle();
    expect(computed).not.toHaveBeenCalled();
    expect(names()).toHaveLength(50);
    // A record that changes is computed again.
    await act(async () => { await host.change((now) => ({ document: { ...now, qualityRecords: now.qualityRecords!.slice(0, -1) } })); });
    await settle();
    expect(computed).toHaveBeenCalled();
  });
});

describe('the switch', () => {
  it('off: nothing at all, and nothing before the project is read', async () => {
    const off = { ...versions, quality: { formatVersion: 1, enabled: false } } as ProjectDocument;
    await mount(CHECK, off);
    expect(drawn()).toBe('');
    const { quality: _quality, ...never } = versions;
    await mount(OF_CONTROL, never);
    expect(drawn()).toBe('');
    await act(async () => { await host.change((now) => ({ document: { ...now, quality: versions.quality! } })); });
    await settle();
    expect(names()).toHaveLength(4);
  });

  it('says how many record files could not be read', async () => {
    await mount(CHECK, { ...versions, problems: [{ file: 'records/quality-finding/bad.json', message: 'x' }] });
    expect(box.querySelector('.calidad-seccion-ilegibles')!.textContent).toBe('1 file of quality records could not be read and may name it.');
  });
});

describe('a row opens the form', () => {
  const dialog = (): HTMLDialogElement | null => document.querySelector('dialog.versiones-ventana');
  const closeButton = (): HTMLButtonElement => dialog()!.querySelector(':scope > header button')!;

  it('in a window of its own, which Escape closes without reaching what is under it; the focus comes back', async () => {
    under.mockReset();
    await mount(CHECK);
    const button = row(IDENTITY).querySelector('button')!;
    button.focus();
    await act(async () => button.click());
    await settle(30);
    expect(dialog()!.open).toBe(true);
    const title = dialog()!.querySelector<HTMLElement>('form h3')!;
    expect(title.textContent).toBe(IDENTITY);
    await act(async () => { title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await settle();
    expect(dialog()).toBeNull();
    expect(under).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(row(IDENTITY).querySelector('button'));
  });

  it('the button of the window closes it too, and `cancel` does not reach what is under it', async () => {
    const cancelled = vi.fn();
    await mount(CHECK);
    box.addEventListener('cancel', cancelled);
    await act(async () => row(KEYS).querySelector('button')!.click());
    await settle(30);
    await act(async () => { closeButton().click(); });
    expect(dialog()).toBeNull();
    expect(cancelled).not.toHaveBeenCalled();
  });

  /** Opens the first record with a button to open a process, or a catalog object, that it is about. */
  async function toEntry(process: boolean): Promise<HTMLButtonElement> {
    const open = (): HTMLButtonElement | undefined => [...dialog()!.querySelectorAll<HTMLButtonElement>('.calidad-sobre-botones button')]
      .find((b) => b.textContent === en.calidad.formulario.abrir && (b.closest('li')!.querySelector('.calidad-tipo')?.textContent === en.calidad.formulario.proceso) === process);
    for (const name of names()) {
      await act(async () => row(name).querySelector('button')!.click());
      await settle(100);
      if (open() !== undefined) break;
      await act(async () => { closeButton().click(); });
      await settle();
    }
    return open()!;
  }

  it.each([
    ['a process closes the window, then what the row is in, then goes', true, ['leave false', 'go']],
    ['a catalog object goes with the window still there, for the card to open over it', false, ['go']],
  ])('going to %s', async (_what, process, expected) => {
    const order: string[] = [];
    onLeave.mockImplementation(() => { order.push(`leave ${dialog()?.open === true}`); });
    onGoTo.mockReset();
    onGoTo.mockImplementation(() => { order.push('go'); });
    await mount(process ? { process: 'billing' } : OF_CONTROL);
    const go = await toEntry(process);
    await act(async () => { go.click(); });
    await settle();
    expect(order).toEqual(expected);
    expect(dialog() === null).toBe(process);
    expect('object' in onGoTo.mock.calls[0]![0]).toBe(!process);
  });

  it('a change made in the form is in the section', async () => {
    await mount(CHECK);
    await act(async () => row(IDENTITY).querySelector('button')!.click());
    await settle(30);
    const name = dialog()!.querySelector<HTMLInputElement>('input[name="name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Renamed finding');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { dialog()!.querySelector('form')!.requestSubmit(); });
    await settle(30);
    expect(dialog()).toBeNull();
    expect(names()).toContain('Renamed finding');
    expect(host.document.qualityRecords!.find((r) => r.id === FINDING)!.name).toBe('Renamed finding');
    expect(host.document.qualityRecords!.find((r) => r.id === ACTION_DONE)).toBeDefined();
  });
});

describe('nothing is read for nothing', () => {
  it('off, `current` is never called, whatever changes; turned on, it is read at once', async () => {
    const off = { ...versions, quality: { formatVersion: 1, enabled: false } } as ProjectDocument;
    host = memoryQualityHost(off, async () => null);
    const current = vi.fn(host.current);
    const view = (on: boolean, revision: number): React.JSX.Element => (
      <StrictMode><QualitySection on={on} host={{ ...host, revision, current }} subject={CHECK} onShowAll={onShowAll} onOpen={() => {}} wait={0} /></StrictMode>
    );
    for (const revision of [1, 2, 3]) { await act(async () => { root.render(view(false, revision)); }); await settle(); }
    expect(current).not.toHaveBeenCalled();
    expect(box.innerHTML).toBe('');
    await act(async () => { root.render(view(true, 3)); });
    await settle();
    expect(current).toHaveBeenCalled();
  });

  it('a late answer does not take the place of a newer one', async () => {
    const answers: ((d: ProjectDocument) => void)[] = [];
    const current = (): Promise<ProjectDocument> => new Promise((done) => { answers.push(done); });
    host = memoryQualityHost(versions, async () => null);
    const view = (revision: number): React.JSX.Element => <QualitySection on host={{ ...host, revision, current }} subject={CHECK} onShowAll={onShowAll} onOpen={() => {}} wait={0} />;
    await act(async () => { root.render(view(1)); });
    await act(async () => { root.render(view(2)); });
    await settle();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1]!(versions); });
    await act(async () => { answers[0]!({ ...versions, qualityRecords: [] }); });
    expect(names()).toHaveLength(5);
  });
});

describe('typed text in the window of a record', () => {
  const dialog = (): HTMLDialogElement | null => document.querySelector('dialog.versiones-ventana');
  const name = (): HTMLInputElement => dialog()!.querySelector('input[name="name"]')!;
  const asks = (): boolean => [...dialog()!.querySelectorAll('button')].some((b) => b.textContent === en.calidad.formulario.descartar);
  async function typeInto(): Promise<void> {
    await act(async () => row(IDENTITY).querySelector('button')!.click());
    await settle(30);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name(), 'Typed, not saved');
      name().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('the button and `cancel` of the window ask before they drop it', async () => {
    await mount(CHECK);
    await typeInto();
    await act(async () => { dialog()!.querySelector<HTMLButtonElement>(':scope > header button')!.click(); });
    expect(dialog()?.open).toBe(true);
    expect(asks()).toBe(true);
    expect(name().value).toBe('Typed, not saved');
  });

  it('a section that goes leaves the window and what was typed, and closing it still asks', async () => {
    await mount(CHECK);
    await typeInto();
    await act(async () => { redraw(false); });
    await settle(30);
    expect(section()).toBeNull();
    expect(name().value).toBe('Typed, not saved');
    await act(async () => { dialog()!.querySelector<HTMLButtonElement>(':scope > header button')!.click(); });
    expect(asks()).toBe(true);
  });

  it('another opening of the project takes the window and what was typed with it: nothing is written there', async () => {
    await mount(CHECK);
    await typeInto();
    const before = host.document.qualityRecords;
    await act(async () => { reopen(); });
    await settle(30);
    expect(dialog()).toBeNull();
    expect(host.document.qualityRecords).toBe(before);
    expect(names()).toContain(IDENTITY);
  });

  it('a row that is gone after a save, or deleted elsewhere, leaves the focus on the heading', async () => {
    await mount(CHECK);
    await typeInto();
    await act(async () => { dialog()!.querySelector('form')!.requestSubmit(); });
    await settle(30);
    expect(dialog()).toBeNull();
    // Moved or not, the row that was renamed has the focus.
    expect(document.activeElement?.textContent).toBe('Typed, not saved');
    await act(async () => { await host.change((now) => ({ document: { ...now, qualityRecords: now.qualityRecords!.filter((r) => r.id !== FINDING) } })); });
    await settle(30);
    expect(names()).not.toContain('Typed, not saved');
    expect(document.activeElement).toBe(section()!.querySelector('h3'));
  });

  it('Escape is the panel\'s of the form while there is one, then the window\'s', async () => {
    await mount(CHECK);
    await typeInto();
    const escape = async (): Promise<void> => { await act(async () => { dialog()!.dispatchEvent(new Event('cancel', { cancelable: true })); }); await settle(); };
    await escape();
    expect(asks()).toBe(true);
    // A second one answers the question, "Keep editing", and does not close.
    await escape();
    expect(asks()).toBe(false);
    expect(name().value).toBe('Typed, not saved');
  });

  it('Escape closes the question of a delete, not the window', async () => {
    await mount(CHECK);
    await act(async () => row(IDENTITY).querySelector('button')!.click());
    await settle(30);
    const asking = (): HTMLElement | null => dialog()!.querySelector('.calidad-panel');
    await act(async () => { dialog()!.querySelector<HTMLButtonElement>('.calidad-borrar button')!.click(); });
    expect(asking()).not.toBeNull();
    await act(async () => { dialog()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(asking()).toBeNull();
    expect(dialog()!.open).toBe(true);
  });

  it('a project that can no longer be read keeps the window and what was typed', async () => {
    await mount(CHECK);
    await typeInto();
    (host as { current: () => Promise<ProjectDocument> }).current = () => Promise.reject(new Error('no'));
    await act(async () => { await host.change((now) => ({ document: { ...now, name: 'x' } })); });
    await settle(30);
    expect(section()).toBeNull();
    expect(dialog()?.open).toBe(true);
    expect(name().value).toBe('Typed, not saved');
  });

  it('its keys stay in it', async () => {
    const heard = vi.fn();
    await mount(CHECK);
    await act(async () => row(IDENTITY).querySelector('button')!.click());
    await settle(30);
    document.addEventListener('keydown', heard);
    await act(async () => { name().dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    document.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
    expect(under).not.toHaveBeenCalled();
  });
});

it('speaks Spanish', async () => {
  setLocale('es');
  await mount(CHECK);
  expect(section()!.querySelector('h3')!.textContent).toBe(`${es.calidad.ventana.titulo}5`);
  expect(box.querySelector('.calidad-seccion-resumen')!.textContent).toBe(`${es.calidad.seccion.pendientes(2)} (${es.calidad.seccion.vencidos(1)})`);
  expect(row(PHOTOGRAPH).textContent).toContain(es.calidad.lista.porHallazgo(IDENTITY));
});
