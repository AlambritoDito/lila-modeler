// @vitest-environment jsdom
/**
 * The list of audits, findings and actions (#1303) over the Hotel of #1291 and a saved version of it. The
 * rows of each filter are those the engine's tests give (#1293). The app's side is the wiring's.
 */
import { createVersion, type ProjectDocument, type QualityFilters, type QualityRecord } from '@lila-modeler/engine/project';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTION_DONE, ACTION_OVERDUE, ACTION_VERIFIED, AUDIT_DONE, AUDIT_PLANNED, CHECK_IN, entryOf, FINDING, FINDING_KEYS, PHOTO, QUALITY_RECORDS, qualityHotel, SAVED_VERSION,
} from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { RECONCILIATION } from '../../../../packages/engine/test/project/fixtures/risk-hotel';
import { SHIFT_SUPERVISOR } from '../../../../packages/engine/test/project/fixtures/hotel';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { qualityTexts } from './comun';
import { memoryQualityHost, type MemoryQualityHost, type MemoryQualityOptions } from './fixture';
import { QualityList, type QualityListHandle, type QualityListProps } from './QualityList';
import { QualityRecords } from './QualityRecords';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const L = en.calidad.lista;
/** The hotel with check-in saved as version "1.0", which takes the place of the id the records name. */
const read = async (): Promise<null> => null;
const saved = await createVersion(qualityHotel(), read, CHECK_IN, { name: '1.0', createdAt: '2026-11-01T09:00:00Z' });
const VERSION = saved.id;
const HOTEL: ProjectDocument = { ...saved.document, qualityRecords: JSON.parse(JSON.stringify(QUALITY_RECORDS).replaceAll(SAVED_VERSION, VERSION)) as QualityRecord[] };

const [F, A, P2W8, DONE, OVERDUE] = [FINDING, AUDIT_DONE, ACTION_VERIFIED, ACTION_DONE, ACTION_OVERDUE];
/** Every record, in the order of § 7.1. */
const ORDER = [FINDING_KEYS, OVERDUE, F, AUDIT_PLANNED, P2W8, DONE, A];

let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); setLocale('en'); });

type Shown = Partial<QualityListProps> & MemoryQualityOptions;
let shown: QualityListProps;
async function draw(props: Partial<QualityListProps>): Promise<void> {
  shown = { ...shown, ...props };
  await act(async () => { root.render(<QualityList {...shown} />); });
}
async function mount({ today, showIds, ...props }: Shown = {}, project: ProjectDocument = HOTEL): Promise<MemoryQualityHost> {
  const host = memoryQualityHost(project, read, { ...(today === undefined ? {} : { today }), ...(showIds === undefined ? {} : { showIds }) });
  shown = { host, document: project, onGoTo: () => {}, onOpenRecord: () => {} };
  await draw(props);
  await until(() => box.querySelector('.calidad-resumen') !== null);
  return host;
}
/** Draws another revision of the project and waits for its rows. */
async function revise(project: ProjectDocument, ready: () => boolean): Promise<void> {
  await draw({ document: project });
  await until(ready);
}
/** Lets the page go on, a turn at a time, until `ready`: the models are read in between. */
async function until(ready: () => boolean): Promise<void> {
  for (let turns = 0; !ready() && turns < 200; turns++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(ready()).toBe(true);
}

const rows = (): HTMLTableRowElement[] => [...box.querySelectorAll<HTMLTableRowElement>('tr[data-record]')];
const ids = (): string[] => rows().map((r) => r.dataset['record']!.split('/')[1]!);
const row = (id: string): HTMLTableRowElement => rows().find((r) => r.dataset['record']!.endsWith(`/${id}`))!;
const click = async (element: Element | undefined | null): Promise<void> => { await act(async () => { (element as HTMLElement).click(); }); };
const button = (name: string): HTMLButtonElement | undefined => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(name));
const select = (label: string): HTMLSelectElement => [...box.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === label)!.querySelector('select')!;
async function choose(label: string, value: string): Promise<void> {
  const element = select(label);
  expect([...element.options].map((o) => o.value)).toContain(value);
  await act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
const chips = (): string[] => [...box.querySelectorAll('.calidad-ficha')].map((c) => c.firstElementChild!.textContent!);

describe('the first view', () => {
  it('keeps what is not finished, in the order of the engine, with 2 overdue; every state shows the seven', async () => {
    await mount();
    expect(ids()).toEqual([FINDING_KEYS, OVERDUE, F, AUDIT_PLANNED, DONE]);
    expect(button('Overdue')!.textContent).toBe('Overdue: 2');
    expect(box.querySelector('.calidad-resumen p')!.textContent).toBe('5 records');
    expect(button(L.limpiar)).toBeUndefined();
    expect(select(L.mostrar).value).toBe('unfinished');
    await choose(L.mostrar, 'all');
    expect(ids()).toEqual(ORDER);
    await click(button(L.limpiar));
    expect(ids()).toHaveLength(5);
  });

  it.each([['en', 'Overdue · ', 'Due '], ['es', 'Vencido · ', 'Vence ']] as const)('overdue is a word with its date, on the day of the host (%s)', async (locale, word, due) => {
    setLocale(locale);
    await mount();
    expect(row(FINDING_KEYS).querySelector('.calidad-vencido')!.textContent).toBe(`${word}2026-12-15`);
    expect(row(OVERDUE).querySelector('.calidad-vencido')!.textContent).toBe(`${word}2026-12-31`);
    expect(row(F).querySelector('.calidad-vencido')).toBeNull();
    expect(row(F).textContent).toContain(`${due}2027-01-31`);
    act(() => root.unmount());
    root = createRoot(box);
    await mount({ today: '2026-12-15' });
    expect(row(FINDING_KEYS).querySelector('.calidad-vencido')).toBeNull();
    expect(row(FINDING_KEYS).textContent).toContain(`${due}2026-12-15`);
  });

  it('a row says its type, name, state, date, owner and what it is about, by name', async () => {
    await mount({ initialFilter: {} });
    expect([...row(F).children].map((c) => c.textContent)).toEqual([
      'Finding · Nonconformity' + 'Identity not checked for late arrivals', 'Open', 'Due 2027-01-31', 'Shift supervisor',
      'Check-in · version 1.0 · Verify booking' + 'Control: Daily booking reconciliation',
    ]);
    expect(row(P2W8).textContent).toContain('Verified 2026-12-20');
    expect(row(P2W8).textContent).toContain('Finding: Identity not checked for late arrivals');
    expect(row(DONE).textContent).toContain('Done, not verified');
    expect(box.textContent).not.toContain(F);
  });

  it('nothing unfinished says so and offers every state; an empty project of records says that', async () => {
    await mount({}, { ...HOTEL, qualityRecords: QUALITY_RECORDS.filter((r) => r.id === A) });
    expect(box.textContent).toContain(L.nadaSinTerminar);
    await click(button(L.verTodos));
    expect(ids()).toEqual([A]);
    act(() => root.unmount());
    root = createRoot(box);
    const { qualityRecords: _records, ...none } = HOTEL;
    await mount({ initialFilter: { overdue: true } }, none);
    // The sentence, and nothing else: no filter, no count of nothing.
    expect(box.textContent).toBe(L.vacio);
    expect(box.querySelector('button, select, table')).toBeNull();
  });

  it('its page counts both halves: 150 pending and 150 done actions draw 200 rows of 300', async () => {
    const actions = (state: 'open' | 'done') => Array.from({ length: 150 }, (_, i): QualityRecord => ({
      formatVersion: 1, type: 'quality-action', id: `quality-action-${state}-${String(i).padStart(3, '0')}`, name: `${state} ${i}`, state,
      ...(state === 'done' ? { doneOn: '2026-12-01' } : {}),
    }));
    await mount({}, { ...HOTEL, qualityRecords: [...actions('open'), ...actions('done')] });
    expect(rows()).toHaveLength(200);
    expect(box.querySelector('.calidad-resumen p')!.textContent).toBe('300 records');
  });
});

describe('the filters of § 7.1', () => {
  it.each<[string, QualityFilters, string[]]>([
    ['process', { process: CHECK_IN }, [FINDING_KEYS, F, P2W8, DONE, A]],
    ['process and element', { process: CHECK_IN, element: 'Task_Verify' }, [F, P2W8, DONE]],
    ['process and version', { process: CHECK_IN, version: VERSION }, [F, P2W8, DONE, A]],
    ['a control', { object: `control/${RECONCILIATION}` }, [OVERDUE, F, P2W8, DONE]],
    ['a role', { object: `role/${SHIFT_SUPERVISOR}` }, [FINDING_KEYS, OVERDUE, F, P2W8]],
    ['a document', { object: `document/${PHOTO}` }, [DONE]],
    ['an audit', { audit: A }, [F, P2W8, DONE, A]],
    ['a finding', { finding: F }, [F, P2W8, DONE]],
    ['pending', { state: 'pending' }, ORDER.slice(0, 4)],
    ['overdue observations', { overdue: true, kind: 'observation' }, [FINDING_KEYS]],
    ['a type and a state', { type: 'quality-action', state: 'done' }, [DONE]],
  ])('given from outside: %s', async (_what, initialFilter, expected) => {
    await mount({ initialFilter });
    expect(ids()).toEqual(expected);
    // Active, and one click from gone.
    await click(button(L.limpiar));
    expect(ids()).toHaveLength(5);
    expect(chips()).toEqual([]);
  });

  it('each control filters, what is set behind "More filters" stays in sight, and one click removes it', async () => {
    await mount();
    expect(box.querySelectorAll('select')).toHaveLength(2);
    await choose(L.tipo, 'quality-action');
    expect(ids()).toEqual([OVERDUE, DONE]);
    expect([...select(L.mostrar).options].map((o) => o.textContent)).toEqual([L.sinTerminar, L.todosEstados, 'Open', 'Done, not verified', 'Verified', 'Cancelled']);
    await choose(L.mostrar, 'verified');
    expect(ids()).toEqual([P2W8]);
    await choose(L.tipo, 'quality-audit');
    // A state the type has not is let go.
    expect(select(L.mostrar).value).toBe('unfinished');
    expect(ids()).toEqual([AUDIT_PLANNED]);
    await click(button(L.limpiar));

    await click(button('Overdue'));
    expect(button('Overdue')!.getAttribute('aria-pressed')).toBe('true');
    expect(ids()).toEqual([FINDING_KEYS, OVERDUE]);
    await click(button('Overdue'));

    await click(button(L.masFiltros));
    await choose(L.mostrar, 'all');
    expect(() => select(L.elemento)).toThrow();
    await choose(L.proceso, CHECK_IN);
    await choose(L.elemento, 'Task_Verify');
    expect(ids()).toEqual([F, P2W8, DONE]);
    await choose(L.version, VERSION);
    expect(select(L.version).selectedOptions[0]!.textContent).toBe('version 1.0');
    expect(ids()).toEqual([F, P2W8, DONE]);
    expect(chips()).toEqual(['Process: Check-in', 'Element: Verify booking', 'Version: version 1.0']);
    // What passed through a finding says so.
    expect(row(DONE).textContent).toContain('Through the finding: Identity not checked for late arrivals');
    await click(box.querySelector('.calidad-ficha'));
    expect(chips()).toEqual([]);
    expect(ids()).toEqual(ORDER);

    await choose(L.clase, 'preventive');
    expect(ids()).toEqual([OVERDUE]);
    await choose(L.clase, '');
    await choose(L.objeto, `control/${RECONCILIATION}`);
    expect(ids()).toEqual([OVERDUE, F, P2W8, DONE]);
    expect(chips()).toEqual(['Control: Daily booking reconciliation']);
    await choose(L.objeto, `document/${PHOTO}`);
    expect(ids()).toEqual([DONE]);
    await choose(L.objeto, '');
    await choose(L.auditoria, A);
    expect(ids()).toEqual([F, P2W8, DONE, A]);
    await choose(L.auditoria, '');
    await choose(L.hallazgo, F);
    expect(ids()).toEqual([F, P2W8, DONE]);
  });

  it('offers no person as an owner', async () => {
    const [first] = QUALITY_RECORDS;
    const owned = { ...first!, ownerRef: 'person-night' } as QualityRecord;
    await mount({}, { ...HOTEL, catalog: [...HOTEL.catalog!, { type: 'person', id: 'person-night', name: 'Somebody', revision: 1 }], qualityRecords: [owned] });
    await click(button(L.masFiltros));
    expect(select(L.objeto).textContent).not.toContain('Somebody');
    expect(select(L.objeto).textContent).not.toContain('person-night');
    // On screen an id that does not resolve shows as written (§ 11).
    expect(row(owned.id).textContent).toContain('person-night — not in this repository');
  });
});

describe('what is not there', () => {
  const gone: ProjectDocument = { ...HOTEL, qualityRecords: [{
    formatVersion: 1, type: 'quality-finding', id: 'quality-finding-gone', name: '<script>alert(1)</script>', state: 'open', kind: 'observation',
    ownerRef: 'role-gone', about: [{ process: 'process-gone' }, { process: CHECK_IN, version: 'version-gone' }, { process: CHECK_IN, element: 'Task_Gone' }, { object: { type: 'risk', id: 'risk-gone' } }],
  }] };

  it.each([['en', en, 'not in this repository', 'version not in this repository'], ['es', es, 'no está en este repositorio', 'la versión no está en este repositorio']] as const)(
    'shows the id and says it is not in the repository, without a way to it; markup is text (%s)', async (locale, _strings, missing, version) => {
      setLocale(locale);
      await mount({}, gone);
      const text = row('quality-finding-gone').textContent!;
      for (const expected of [`process-gone — ${missing}`, `version-gone — ${version}`, `Task_Gone — ${missing}`, `risk-gone — ${missing}`, `role-gone — ${missing}`]) expect(text).toContain(expected);
      expect(row('quality-finding-gone').querySelectorAll('li button')).toHaveLength(0);
      expect(text).toContain('<script>alert(1)</script>');
      expect(box.querySelector('script')).toBeNull();
    });

  it('names an excluded record file above the list, with its reason', async () => {
    const file = entryOf('quality-finding', 'broken');
    await mount({}, { ...HOTEL, problems: [{ file, message: '"name" is not valid. Not loaded; kept as is.' }] });
    const block = box.querySelector('.calidad-ilegibles')!;
    expect(block.textContent).toBe(`${qualityTexts('en').qualityUnreadableFiles()}${file} — "name" is not valid. Not loaded; kept as is.`);
    expect(block.compareDocumentPosition(box.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([['audit', A, 'quality-audit'], ['finding', F, 'quality-finding']] as const)(
    'a filter on an %s that was deleted is let go, and an undo does not set it again', async (name, id, type) => {
      await mount({ initialFilter: { [name]: id } });
      expect(chips()).toHaveLength(1);
      await revise({ ...HOTEL, qualityRecords: HOTEL.qualityRecords!.filter((r) => !(r.type === type && r.id === id)) }, () => ids().length === 6);
      expect(chips()).toEqual([]);
      expect(box.querySelector('[role="alert"]')).toBeNull();
      await revise(HOTEL, () => ids().length === 7);
      expect(chips()).toEqual([]);
    });

  it('a filter given on a record the project does not have is not shown, since it does not filter', async () => {
    await mount({ initialFilter: { audit: 'quality-audit-nowhere', finding: 'quality-finding-nowhere' } });
    expect(ids()).toEqual(ORDER);
    expect(chips()).toEqual([]);
    await click(button(L.masFiltros));
    expect([select(L.auditoria).value, select(L.hallazgo).value]).toEqual(['', '']);
  });

  it('names that arrive late, of a project that is no longer shown, do not replace those of this one', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // The frozen files of the version are asked of the host, which here takes its time.
    const { versionContents: _held, ...slow } = HOTEL;
    const host = memoryQualityHost(slow, async () => { await held; return null; });
    shown = { host, document: slow, onGoTo: () => {} };
    await draw({});
    await revise({ ...slow, qualityRecords: QUALITY_RECORDS.filter((r) => r.id === A) }, () => box.querySelector('.calidad-resumen') !== null);
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 50)); });
    expect(box.querySelector('.calidad-resumen p')!.textContent).toBe('0 records');
    await click(button(L.verTodos));
    expect(ids()).toEqual([A]);
  });
});

describe('today', () => {
  it('is asked each time the list is worked out, and again when the window gets the focus back', async () => {
    let day = '2026-12-15';
    const host = await mount();
    act(() => root.unmount());
    root = createRoot(box);
    await draw({ host: { ...host, today: () => day, revision: host.revision, current: host.current } });
    await until(() => box.querySelector('table') !== null);
    expect(button('Overdue')!.textContent).toBe('Overdue: 0');
    day = '2027-01-05';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(button('Overdue')!.textContent).toBe('Overdue: 2');
    expect(row(OVERDUE).querySelector('.calidad-vencido')).not.toBeNull();
    day = '2026-12-15';
    await click(button('Overdue'));
    expect(button('Overdue')!.textContent).toBe('Overdue: 0');
    expect(ids()).toEqual([]);
  });
});

it('counts the overdue among what the other filters keep', async () => {
  await mount();
  await choose(L.tipo, 'quality-action');
  expect(button('Overdue')!.textContent).toBe('Overdue: 1');
  await choose(L.mostrar, 'verified');
  expect(button('Overdue')!.textContent).toBe('Overdue: 0');
});

describe('ways out and focus', () => {
  it('without a way to open a version, what is about one is text', async () => {
    await mount({ initialFilter: {} });
    expect([...row(F).querySelectorAll('li button')].map((b) => b.textContent)).toEqual(['Control: Daily booking reconciliation']);
    expect(row(F).textContent).toContain('Check-in · version 1.0 · Verify booking');
    expect(row(F).querySelector('.no-resuelto')).toBeNull();
  });

  it('a name opens the record and what it is about goes there, a version by its own way', async () => {
    const onOpenRecord = vi.fn();
    const onGoTo = vi.fn();
    const onOpenVersion = vi.fn();
    await mount({ onOpenRecord, onGoTo, onOpenVersion });
    await click(row(F).querySelector('th button'));
    expect(onOpenRecord).toHaveBeenCalledWith({ type: 'quality-finding', id: F });
    const [version, control] = row(F).querySelectorAll('li button');
    await click(version);
    expect(onOpenVersion.mock.lastCall![0]).toMatchObject({ process: { id: CHECK_IN, slug: 'check-in' }, version: { id: VERSION }, element: { id: 'Task_Verify' } });
    expect(onGoTo).not.toHaveBeenCalled();
    await click(control);
    expect(onGoTo.mock.lastCall![0]).toMatchObject({ object: { type: 'control', id: RECONCILIATION } });
  });

  it('without a way to open a record, its row still takes the focus', async () => {
    await mount({ onOpenRecord: undefined });
    expect(row(F).querySelector('th button')).toBeNull();
    expect(row(F).querySelector('th')!.tabIndex).toBe(0);
  });

  it('the row takes the focus back, and another revision keeps the filters, the rows drawn and the focus', async () => {
    const handle = createRef<QualityListHandle>();
    await mount({ handle });
    await choose(L.tipo, 'quality-finding');
    act(() => handle.current!.focusRecord({ type: 'quality-finding', id: F }));
    const held = document.activeElement;
    expect(held).toBe(row(F).querySelector('th button'));

    const renamed = { ...HOTEL, qualityRecords: HOTEL.qualityRecords!.map((r) => (r.id === F ? { ...r, name: 'Another name', dueOn: '2026-12-01' } : r)) };
    await revise(renamed, () => row(F).textContent!.includes('Another name'));
    expect(select(L.tipo).value).toBe('quality-finding');
    expect(ids()).toEqual([F, FINDING_KEYS]);
    expect(document.activeElement).toBe(row(F).querySelector('th button'));

    // Its row goes: the focus stays in the list, on the number of records.
    await revise({ ...renamed, qualityRecords: renamed.qualityRecords.filter((r) => r.id !== F) }, () => ids().length === 1);
    expect(document.activeElement).toBe(box.querySelector('.calidad-resumen p'));
    act(() => handle.current!.focusRecord({ type: 'quality-finding', id: 'nobody' }));
    expect(document.activeElement).toBe(box.querySelector('.calidad-resumen p'));
  });

  it('draws 200 rows at a time', async () => {
    const many = Array.from({ length: 450 }, (_, i): QualityRecord => ({ formatVersion: 1, type: 'quality-audit', id: `quality-audit-${String(i).padStart(12, '0')}`, name: `Audit ${i}`, state: 'planned' }));
    await mount({}, { ...HOTEL, qualityRecords: many });
    expect(rows()).toHaveLength(200);
    expect(box.textContent).toContain('450 records');
    await click(button('Show more'));
    expect(rows()).toHaveLength(400);
    expect(document.activeElement).toBe(rows()[200]!.querySelector('button'));
    await choose(L.mostrar, 'all');
    expect(rows()).toHaveLength(200);
  });

  it('tells apart two audits or findings of the same name in their filters', async () => {
    const audit = (id: string, dueOn: string): QualityRecord => ({ formatVersion: 1, type: 'quality-audit', id, name: 'Yearly', state: 'planned', dueOn });
    const project = { ...HOTEL, qualityRecords: [audit('quality-audit-a', '2026-01-10'), audit('quality-audit-b', '2027-01-10'), audit('quality-audit-c', '2027-01-10'), audit('quality-audit-d', '2027-01-10')] };
    const labels = (): string[] => [...select(L.auditoria).options].slice(1).map((o) => o.textContent!).sort();
    await mount({}, project);
    await click(button(L.masFiltros));
    expect(labels()).toEqual(['Yearly · 2026-01-10', 'Yearly · 2027-01-10 (1)', 'Yearly · 2027-01-10 (2)', 'Yearly · 2027-01-10 (3)']);
    act(() => root.unmount());
    root = createRoot(box);
    await mount({ showIds: true }, project);
    await click(button(L.masFiltros));
    expect(labels()).toEqual(['a', 'b', 'c', 'd'].map((x) => `Yearly · quality-audit-${x}`));
  });

  it('tells apart two risks of one name, and says of a version that is gone that it is', async () => {
    const risk = HOTEL.catalog!.find((o) => o.type === 'risk')!;
    const twin = { ...risk, id: 'risk-twin' };
    const finding: QualityRecord = { formatVersion: 1, type: 'quality-finding', id: 'quality-finding-twins', name: 'Twins', state: 'open', kind: 'observation',
      about: [{ process: CHECK_IN, version: 'version-gone' }, { object: { type: 'risk', id: risk.id } }, { object: { type: 'risk', id: twin.id } }] };
    await mount({}, { ...HOTEL, catalog: [...HOTEL.catalog!, twin], qualityRecords: [finding] });
    await click(button(L.masFiltros));
    expect([...select(L.objeto).options].slice(1).map((o) => o.textContent)).toEqual([`${risk.name} (1)`, `${risk.name} (2)`]);
    await choose(L.proceso, CHECK_IN);
    expect([...select(L.version).options].slice(1).map((o) => o.textContent)).toEqual([`version-gone — ${L.noEsta}`]);
  });

  it('a number skips a text already taken, and only an audit or a finding is told by a day', async () => {
    const audit = (id: string, name: string, dueOn?: string): QualityRecord => ({ formatVersion: 1, type: 'quality-audit', id, name, state: 'planned', ...(dueOn === undefined ? {} : { dueOn }) });
    const risk = HOTEL.catalog!.find((o) => o.type === 'risk')!;
    // Two risks of one name, one of them with the id of an audit that has a day.
    const catalog = [...HOTEL.catalog!.filter((o) => o !== risk), { ...risk, id: 'shared', name: 'Twin' }, { ...risk, id: 'other', name: 'Twin' }];
    const finding: QualityRecord = { formatVersion: 1, type: 'quality-finding', id: 'quality-finding-x', name: 'X', state: 'open', kind: 'observation',
      about: [{ object: { type: 'risk', id: 'shared' } }, { object: { type: 'risk', id: 'other' } }] };
    const records = [finding, audit('shared', 'Plain', '2026-12-15'), audit('a', 'Dup'), audit('b', 'Dup'), audit('c', 'Dup (1)'),
      audit('d', 'Day', '2026-01-10'), audit('e', 'Day', '2026-01-10'), audit('f', 'Day · 2026-01-10 (1)')];
    await mount({}, { ...HOTEL, catalog, qualityRecords: records });
    await click(button(L.masFiltros));
    const labels = (name: string): string[] => [...select(name).options].slice(1).map((o) => o.textContent!).sort();
    expect(labels(L.auditoria)).toEqual(['Day · 2026-01-10 (1)', 'Day · 2026-01-10 (2)', 'Day · 2026-01-10 (3)', 'Dup (1)', 'Dup (2)', 'Dup (3)', 'Plain']);
    expect(labels(L.objeto)).toEqual(['Twin (1)', 'Twin (2)']);
  });

  it('shows ids when the settings ask for them', async () => {
    await mount({ showIds: true });
    expect(row(F).textContent).toContain(F);
  });
});

it('inside the view: the first text of § 3.3 at its head, the list, and the second next to the switch below; off, no list', async () => {
  const host = memoryQualityHost(HOTEL, read);
  await act(async () => { root.render(<QualityRecords host={host} onGoTo={() => {}} />); });
  await until(() => box.querySelector('table') !== null);
  const texts = qualityTexts('en');
  // What a form covers (#1304) is in one block; the switch is below it.
  const view = box.firstElementChild!;
  const [front, foot] = [view.children[0]!, view.children[1]!];
  expect([front.firstElementChild!.textContent, front.children[1]!.className, front.children[2]!.className, foot.className]).toEqual([texts.qualityNotRecommended(), 'calidad-nuevos', 'calidad-lista', 'calidad-pie']);
  expect(foot.textContent).toContain(texts.qualityOwnNotes());
  const off = memoryQualityHost({ ...HOTEL, quality: { formatVersion: 1, enabled: false } }, read);
  await act(async () => { root.render(<QualityRecords host={off} onGoTo={() => {}} />); });
  expect(box.querySelector('.calidad-lista, table')).toBeNull();
  expect(box.textContent).not.toContain('Overdue');
});
