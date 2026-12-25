// @vitest-environment jsdom
/**
 * The form of one audit, finding or action (#1304): the acceptance criteria over the quality Hotel
 * and the versions Hotel, through the view that shows it, at `today` 2027-01-05.
 */
import { createQualityRecord, encodeLila, processesOf, QUALITY_STATES, updateQualityRecord, withProcesses, type ProjectDocument, type QualityRecord, type QualityTarget, type ReadVersionFile, type VersionCard } from '@lila-modeler/engine/project';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTION_DONE, AUDIT_DONE, CHECK_IN, entryOf, FINDING, FINDING_KEYS, qualityHotel, SAVED_VERSION, withQuality,
} from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { qualityFieldNames } from '../../../../packages/engine/src/project/quality';
import { hayFormularioPendiente } from '../edicionEnCurso';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { qualityTexts } from './comun';
import { memoryQualityHost, TODAY, type MemoryQualityHost } from './fixture';
import { FIELDS } from './QualityForm';
import { QualityRecords, QualityRecordsWindow, type QualityRecordsProps } from './QualityRecords';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const F = en.calidad.formulario;
const L = en.calidad.lista;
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

const noRead: ReadVersionFile = async () => null;
let host: MemoryQualityHost;
async function mount(document_: ProjectDocument = qualityHotel(), props: Partial<QualityRecordsProps> = {}, read: ReadVersionFile = noRead): Promise<void> {
  const view = (): React.JSX.Element => <QualityRecords onGoTo={() => {}} {...props} host={Object.create(host) as MemoryQualityHost} />;
  host = memoryQualityHost(document_, read, { onChange: () => { root.render(view()); } });
  await act(async () => { root.render(view()); });
  await until(() => box.querySelector('table') !== null);
}
/** The project changed by somebody else: the view reads it again. */
async function elsewhere(change: (now: ProjectDocument) => ProjectDocument): Promise<void> {
  await act(async () => { await host.change((now) => ({ document: change(now) })); });
}
/** Lets React draw between one look and the next: inside one `act` it would never draw. */
const until = async (ready: () => boolean): Promise<void> => {
  const end = Date.now() + 8000;
  while (!ready()) {
    if (Date.now() > end) throw new Error('not yet');
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  }
};

const form = (): HTMLFormElement | null => box.querySelector('form');
const click = async (element: Element | null | undefined): Promise<void> => {
  expect(element).toBeTruthy();
  await act(async () => { (element as HTMLElement).click(); });
};
const button = (name: string, within: ParentNode = box): HTMLButtonElement | undefined =>
  [...within.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent!.replace(/^← /, '')) === name);
/** The control of the field of the form. */
const field = <E extends Element = HTMLInputElement>(name: string, css = 'input, textarea, select'): E => box.querySelector<HTMLElement>(`[data-field="${name}"]`)!.querySelector(css) as E;
/** Types in a control as a person does, so that React sees it. */
async function type(control: Element, value: string): Promise<void> {
  const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const press = async (control: Element, key: string): Promise<void> => {
  await act(async () => { control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
};
const combo = (label: string): HTMLInputElement => box.querySelector<HTMLInputElement>(`[role="combobox"][aria-label="${label}"]`)!;
/** The rows of the list of one picker (jsdom never blurs one that was left open). */
const options = (label: string): string[] => [...document.getElementById(combo(label).getAttribute('aria-controls')!)?.querySelectorAll('[role="option"]') ?? []].map((o) => o.textContent!);
/** Opens a picker, types `text` and takes the first row with Enter. */
async function pick(label: string, text: string): Promise<void> {
  await type(combo(label), text);
  await press(combo(label), 'Enter');
}
const submit = async (): Promise<void> => { await act(async () => { form()!.requestSubmit(); }); };
/** Opens a stored record from its row, among the records of every state. */
async function openRecord(name: string): Promise<void> {
  await type(box.querySelector('.calidad-filtros select')!, 'all');
  await click([...box.querySelectorAll('table button.calidad-nombre')].find((b) => b.textContent === name));
  await until(() => form()?.querySelector('h3')?.textContent === name);
}
async function openNew(name: string): Promise<void> {
  await click(button(name));
  await until(() => form() !== null);
}
const records = (): readonly QualityRecord[] => host.document.qualityRecords!;
const record = (id: string): QualityRecord => records().find((r) => r.id === id)!;
const added = (before: ProjectDocument): QualityRecord[] => records().filter((r) => !before.qualityRecords!.some((o) => o.id === r.id));
const entries = (document_: ProjectDocument): Record<string, string> =>
  Object.fromEntries(Object.entries(unzipSync(encodeLila(document_))).map(([name, bytes]) => [name, strFromU8(bytes)]));
const FINDING_NAME = 'Identity not checked for late arrivals';
const AUDIT_NAME = 'Front desk, autumn round';

/** The quality Hotel with two saved versions of Check-in, one released ("1.0") and one archived, and the reader of their models. */
function withVersions(): { readonly document: ProjectDocument; readonly read: ReadVersionFile } {
  const project = qualityHotel();
  const model = processesOf(project).find((p) => p.id === CHECK_IN)!.model.xml;
  const card = (id: string, name: string, state: VersionCard['state']): VersionCard => ({
    formatVersion: 1, type: 'process-version', id, process: CHECK_IN, processName: 'Check-in', name, state, createdAt: '2026-12-02T09:30:00.000Z',
    files: [{ name: 'model.bpmn', size: strToU8(model).length, sha256: '0'.repeat(64) }],
  });
  return {
    document: { ...project, versions: [card('constructor', 'Before the audit', 'archived'), card(SAVED_VERSION, '1.0', 'released')] },
    read: async (_version, name) => (name === 'model.bpmn' ? strToU8(model) : null),
  };
}

describe('the proposals of a new record', () => {
  it('a new audit about check-in proposes its one released version, which can be taken away', async () => {
    const { document: project, read } = withVersions();
    await mount(project, {}, read);
    await openNew(F.nuevos['quality-audit']);
    expect(document.activeElement).toBe(field('name'));
    await pick(F.agregarProceso, 'Check-in');
    const version = box.querySelector<HTMLSelectElement>(`select[aria-label="${F.version('Check-in')}"]`)!;
    expect(version.value).toBe(SAVED_VERSION);
    expect(version.selectedOptions[0]!.textContent).toBe(`${L.numeroDeVersion('1.0')} (${F.estadosDeVersion.released})`);
    await type(field('name'), 'Spring');
    await submit();
    expect(added(project)[0]!.about).toEqual([{ process: CHECK_IN, version: SAVED_VERSION }]);

    await openNew(F.nuevos['quality-audit']);
    await pick(F.agregarProceso, 'Check-in');
    await type(box.querySelector(`select[aria-label="${F.version('Check-in')}"]`)!, '');
    await type(field('name'), 'Summer');
    await submit();
    expect(records().find((r) => r.name === 'Summer')!.about).toEqual([{ process: CHECK_IN }]);
  });

  it('a new finding of an audit that names a version proposes the same one, and today as the day it was found', async () => {
    const { document: project, read } = withVersions();
    await mount(project, {}, read);
    await openRecord(AUDIT_NAME);
    expect(box.querySelector('.calidad-vinculados h4')!.textContent).toBe(F.listaHallazgos(1));
    await click(button(F.agregarUnHallazgo));
    await until(() => form()?.querySelector('h3')?.textContent === F.nuevos['quality-finding']);
    expect(field('foundOn').value).toBe(TODAY);
    expect(box.querySelector<HTMLSelectElement>(`select[aria-label="${F.version('Check-in')}"]`)!.value).toBe(SAVED_VERSION);
    await type(field('name'), 'Form left blank');
    await submit();
    expect(added(project)[0]).toMatchObject({ type: 'quality-finding', auditRef: AUDIT_DONE, foundOn: TODAY, state: 'open', kind: 'nonconformity', about: [{ process: CHECK_IN, version: SAVED_VERSION }] });
    // Back to the audit it was added from, which now lists it.
    await until(() => box.querySelector('.calidad-vinculados h4')?.textContent === F.listaHallazgos(2));
  });

  it('a finding is noted with its name alone', async () => {
    await mount();
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), '  Door left open  ');
    await submit();
    expect(records().find((r) => r.name === 'Door left open')).toMatchObject({ state: 'open', kind: 'nonconformity', foundOn: TODAY });
    expect(form()).toBeNull();
    expect(box.querySelector('.calidad-nuevos .calidad-guardado')!.textContent).toBe(F.guardado('Door left open'));
    // The row of the new record takes the focus once it is listed.
    await until(() => document.activeElement?.textContent === 'Door left open');
  });
});

describe('an action of a finding', () => {
  it('is saved with the finding in findingRefs', async () => {
    await mount();
    const before = host.document;
    await openRecord(FINDING_NAME);
    expect(box.querySelector('.calidad-vinculados h4')!.textContent).toBe(F.listaAcciones(2));
    await click(button(F.agregarUnaAccion));
    await until(() => form()?.querySelector('h3')?.textContent === F.nuevos['quality-action']);
    await type(field('name'), 'Check twice');
    await submit();
    expect(added(before)[0]).toMatchObject({ type: 'quality-action', findingRefs: [FINDING], state: 'open', kind: 'corrective' });
  });

  it.each(['en', 'es'] as const)('cannot be open for a closed finding, and the app says open-actions (%s)', async (locale) => {
    setLocale(locale);
    const project = qualityHotel();
    await mount({ ...project, qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING ? { ...r, state: 'closed', closedOn: '2027-01-02' } : r)) });
    const words = (locale === 'en' ? en : es).calidad.formulario;
      await openRecord(FINDING_NAME);
    await click(button(words.agregarUnaAccion));
    await until(() => form()?.querySelector('h3')?.textContent === words.nuevos['quality-action']);
    await type(field('name'), 'Too late');
    const before = host.document;
    await submit();
    expect(host.document).toBe(before);
    expect(box.querySelector('.calidad-acciones [role="alert"]')!.textContent).toContain(
      locale === 'en' ? `the finding ${FINDING} cannot be closed while these actions are open` : `el hallazgo ${FINDING} no puede estar en closed`,
    );
  });
});

describe('what a free field says and what is refused', () => {
  it.each(['en', 'es'] as const)('next to name, description and cause: the text about names of people (%s)', async (locale) => {
    setLocale(locale);
    await mount();
    await openNew((locale === 'en' ? en : es).calidad.formulario.nuevos['quality-finding']);
    for (const name of ['name', 'description', 'cause']) {
      const described = field(name).getAttribute('aria-describedby')!.split(' ').map((i) => document.getElementById(i)!.textContent);
      expect(described).toEqual([qualityTexts(locale).qualityFreeText()]);
    }
  });

  it('a name of 201 characters and a future foundOn are not saved, and the field says why', async () => {
    await mount();
    const before = host.document;
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'x'.repeat(201));
    await submit();
    expect(host.document).toBe(before);
    expect(box.querySelector('[data-field="name"] [role="alert"]')!.textContent).toBe(`${T.qualityInvalid('name')} ${F.pistaNombre}`);
    expect(field('name').getAttribute('aria-invalid')).toBe('true');
    await type(field('name'), 'A name');
    expect(box.querySelector('[data-field="name"] [role="alert"]')).toBeNull();
    await type(field('foundOn'), '2027-01-06');
    await submit();
    expect(host.document).toBe(before);
    expect(box.querySelector('[data-field="foundOn"] [role="alert"]')!.textContent).toBe(`${T.qualityInvalid('foundOn')} ${F.pistaFecha(TODAY)}`);
  });

  it('a refused field under "More details" is shown', async () => {
    await mount();
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'A name');
    await type(field('cause'), 'x'.repeat(4001));
    await submit();
    expect(box.querySelector<HTMLDetailsElement>('.calidad-detalles')!.open).toBe(true);
    expect(box.querySelector('[data-field="cause"] [role="alert"]')!.textContent).toContain(F.pistaTexto);
  });

  it('a new record may be created in any state, with the dates that state needs', async () => {
    await mount();
    const before = host.document;
    await openNew(F.nuevos['quality-action']);
    await type(field('name'), 'Done long ago');
    await type(field('state'), 'verified');
    expect([field('doneOn').value, field('verifiedOn').value]).toEqual([TODAY, TODAY]);
    await submit();
    expect(box.querySelector('[data-field="effective"] [role="alert"]')!.textContent).toBe(`${T.qualityInvalid('effective')} ${F.pistaRespuesta}`);
    await click(box.querySelectorAll('[data-field="effective"] input')[1]);
    await type(field('doneOn'), '2026-12-01');
    await submit();
    expect(added(before)[0]).toMatchObject({ state: 'verified', doneOn: '2026-12-01', verifiedOn: TODAY, effective: false });
  });
});

describe('an edit', () => {
  it('writes only the file of the record, keeps unknown fields, and is one change', async () => {
    const project = qualityHotel();
    const later = {
      ...project,
      qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING
        ? { ...r, later: { kept: true }, about: [{ ...(r.about![0] as object), mark: 1 } as never, r.about![1]!] } : r)),
    };
    await mount(later);
    await openRecord(FINDING_NAME);
    expect(document.activeElement).toBe(box.querySelector('h3'));
    await type(field('cause'), 'The printer is slow.');
    await submit();
    const [was, is] = [entries(later), entries(host.document)];
    const changed = Object.keys(is).filter((name) => is[name] !== was[name]);
    expect(changed).toEqual([entryOf('quality-finding', FINDING)]);
    expect(JSON.parse(is[changed[0]!]!)).toMatchObject({ cause: 'The printer is slow.', later: { kept: true }, about: [{ mark: 1 }, {}] });
    expect(host.before).toEqual([later]);
  });

  it('saved with nothing changed writes nothing', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await submit();
    expect(host.before).toEqual([]);
    expect(form()).toBeNull();
  });

  it('sends only what changed: a field somebody else changed meanwhile survives, and the form says so', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { description: 'Theirs', dueOn: '2027-02-02' }, { today: TODAY }).document);
    await until(() => box.textContent!.includes(F.cambiado));
    expect([field('description').value, field('cause').value, field('dueOn').value]).toEqual(['Theirs', 'Mine', '2027-02-02']);
    await submit();
    expect(record(FINDING)).toMatchObject({ cause: 'Mine', description: 'Theirs', dueOn: '2027-02-02' });
  });

  it('a record deleted meanwhile is said, the text stays and nothing is written', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    await elsewhere((now) => ({ ...now, qualityRecords: now.qualityRecords!.filter((r) => r.id !== FINDING) }));
    await until(() => box.textContent!.includes(F.borrado));
    const before = host.document;
    await submit();
    expect(host.document).toBe(before);
    expect(field('cause').value).toBe('Mine');
  });

  it('never lands on another project, and counts as unsaved while something is typed', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    expect(hayFormularioPendiente()).toBe(false);
    await type(field('cause'), 'Mine');
    expect(hayFormularioPendiente()).toBe(true);
    await elsewhere((now) => ({ ...now, id: 'another-project' }));
    await until(() => box.textContent!.includes(F.borrado));
    const before = host.document;
    await submit();
    expect(host.document).toBe(before);
  });

  it('keeps the buttons blocked while the write runs, and takes no second one', async () => {
    await mount();
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'Slow');
    let done!: () => void;
    const change = vi.fn(() => new Promise<null>((resolve) => { done = () => resolve(null); }));
    (host as { change: unknown }).change = change;
    await submit();
    await submit();
    expect(change).toHaveBeenCalledTimes(1);
    expect(button(F.guardando)!.getAttribute('aria-disabled')).toBe('true');
    await click(button(F.cancelar));
    await type(field('name'), 'Slower');
    expect(field('name').value).toBe('Slow');
    await act(async () => { done(); });
    // The person did not accept: the form is still there with its text.
    expect(field('name').value).toBe('Slow');
    expect(button(F.crear)!.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('leaving', () => {
  const rowButton = (): Element | null => box.querySelector(`tr[data-record="quality-finding/${FINDING}"] th button`);

  it('Esc leaves an untouched form, and the focus goes back to the row', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await press(box.querySelector('h3')!, 'Escape');
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(rowButton());
  });

  it('Esc with a changed form asks first; Esc again keeps editing', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    await press(field('cause'), 'Escape');
    expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(F.pregunta);
    expect(document.activeElement).toBe(button(F.seguir));
    await press(document.activeElement!, 'Escape');
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
    expect(field('cause').value).toBe('Mine');
    await click(button(F.cancelar));
    await click(button(F.descartar));
    expect(form()).toBeNull();
    expect(host.before).toEqual([]);
    expect(document.activeElement).toBe(rowButton());
  });

  it('another record with a changed form asks first', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    await click(button(F.agregarUnaAccion));
    expect(form()!.querySelector('h3')!.textContent).toBe(FINDING_NAME);
    await click(button(F.descartar));
    await until(() => form()?.querySelector('h3')?.textContent === F.nuevos['quality-action']);
    await click(button(F.volver(FINDING_NAME)));
    await until(() => form()?.querySelector('h3')?.textContent === FINDING_NAME);
    expect(field('cause').value).toBe('The night shift checks guests in before the form is printed.');
  });

  it('a new record that is left gives the focus back to the button that began it', async () => {
    await mount();
    await openNew(F.nuevos['quality-finding']);
    await click(button(F.cancelar));
    expect(document.activeElement).toBe(button(F.nuevos['quality-finding']));
  });

  it('Close of the window with a changed form asks first, and Discard closes it', async () => {
    const onClose = vi.fn();
    host = memoryQualityHost(qualityHotel(), noRead);
    await act(async () => { root.render(<QualityRecordsWindow host={host} onGoTo={() => {}} onClose={onClose} />); });
    await until(() => box.querySelector('table') !== null);
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    const close = box.querySelector<HTMLButtonElement>('dialog > header button')!;
    await click(close);
    expect(onClose).not.toHaveBeenCalled();
    await click(button(F.descartar));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('what a record is about', () => {
  it('a version entry opens that version read-only, a draft entry the process', async () => {
    const onGoTo = vi.fn<(t: QualityTarget) => void>();
    const onOpenVersion = vi.fn();
    const { document: project, read } = withVersions();
    await mount(project, { onGoTo, onOpenVersion }, read);
    await openRecord(FINDING_NAME);
    await until(() => button(F.abrirDe(`Check-in · ${L.numeroDeVersion('1.0')} · Verify booking`)) !== undefined);
    await click(button(F.abrirDe(`Check-in · ${L.numeroDeVersion('1.0')} · Verify booking`)));
    expect(onOpenVersion.mock.lastCall![0]).toMatchObject({ version: { id: SAVED_VERSION }, element: { id: 'Task_Verify' } });
    expect(onGoTo).not.toHaveBeenCalled();
    await click(button(F.cancelar));
    await openRecord('Billing, spring round');
    await click(button(F.abrirDe('Billing')));
    expect(onGoTo).toHaveBeenCalledWith(expect.objectContaining({ process: expect.objectContaining({ slug: 'billing', resolved: true }) }));
  });

  it('without a way to open a version, its entry offers none and never the draft in its place', async () => {
    await mount();
    await openRecord(AUDIT_NAME);
    expect(button(F.abrirDe('Check-in'))).toBeUndefined();
    expect(box.textContent).toContain(`${SAVED_VERSION} — ${L.versionNoEsta}`);
  });

  it('the record `constructor` keeps the elements `__proto__` and `toString` through an edit', async () => {
    await mount();
    await openRecord('Keys handed over before payment');
    await type(field('name'), 'Keys first');
    await submit();
    expect(record(FINDING_KEYS)).toMatchObject({ name: 'Keys first', about: [{ process: CHECK_IN, element: '__proto__' }, { process: CHECK_IN, element: 'toString' }] });
  });

  it('an element called `constructor` of the model can be picked, and a risk, a control, an owner and evidence', async () => {
    const project = qualityHotel();
    const renamed = withProcesses(project, processesOf(project).map((p) => (p.id === CHECK_IN
      ? { ...p, model: { ...p.model, xml: p.model.xml.replaceAll('"Task_Verify"', '"constructor"').replaceAll('>Task_Verify<', '>constructor<') } } : p)));
    await mount(renamed);
    const before = host.document;
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'Picked');
    await pick(F.agregarProceso, 'Check-in');
    await click(combo(F.elemento('Check-in')));
    await until(() => options(F.elemento('Check-in')).length > 0);
    await pick(F.elemento('Check-in'), 'Verify booking');
    await pick(F.agregarObjeto, 'Control');
    await pick(F.responsable, '');
    await pick(F.responsable, 'a');
    await pick(F.agregarEvidencia, 'Photo');
    await submit();
    const [made] = added(before);
    expect(made!.about![0]).toEqual({ process: CHECK_IN, element: 'constructor' });
    expect(made!.about![1]).toMatchObject({ object: { type: 'control' } });
    expect(made!.ownerRef).toMatch(/^role-/);
    expect(made!.evidenceRefs).toEqual(['document-h0ph0t000001']);
  });

  it('no picker offers a person', async () => {
    const project = qualityHotel();
    const person = { type: 'person', id: 'person-1', name: 'Ada Example', revision: 1 };
    await mount({ ...project, catalog: [...project.catalog!, person] });
    await openNew(F.nuevos['quality-finding']);
    for (const label of [F.responsable, F.agregarEvidencia, F.agregarObjeto, F.auditoria]) {
      await type(combo(label), 'Ada');
      expect(options(label)).toEqual([]);
      await press(combo(label), 'Escape');
    }
    expect(form()).not.toBeNull();
  });
});

describe('at the bounds', () => {
  it('5,000 records and 5,000 objects: the pickers draw 200 rows and narrow as one types', async () => {
    const project = qualityHotel();
    const roles = Array.from({ length: 5000 }, (_, i) => ({ type: 'role', id: `role-${i}`, name: `Role ${String(i).padStart(4, '0')}`, revision: 1 }));
    const many = Array.from({ length: 5000 }, (_, i): QualityRecord => ({
      formatVersion: 1, type: 'quality-finding', id: `quality-finding-many${i}`, name: `Finding ${String(i).padStart(4, '0')}`, state: 'open', kind: 'observation',
      ...(i < 1000 ? { auditRef: AUDIT_DONE } : {}),
    }));
    await mount({ ...project, catalog: [...project.catalog!, ...roles], qualityRecords: [...project.qualityRecords!, ...many] });
    let from = performance.now();
    await openNew(F.nuevos['quality-action']);
    await click(combo(F.agregarHallazgo));
    expect(options(F.agregarHallazgo)).toHaveLength(200);
    expect(box.querySelector('.selector-catalogo-aviso')!.textContent).toBe(en.catalogo.masFilas(4802));
    await type(combo(F.agregarHallazgo), 'finding 4999');
    expect(options(F.agregarHallazgo)).toEqual(['Finding 4999']);
    await click(combo(F.responsable));
    expect(options(F.responsable)).toHaveLength(200);
    await press(combo(F.responsable), 'Escape');
    await click(button(F.cancelar));
    expect(performance.now() - from).toBeLessThan(5000);
    from = performance.now();
    // Audits alone: 5,000 pending findings go before a finished audit.
    await type(box.querySelectorAll('.calidad-filtros select')[1]!, 'quality-audit');
    await openRecord(AUDIT_NAME);
    expect(box.querySelectorAll('.calidad-vinculados li')).toHaveLength(200);
    expect(performance.now() - from).toBeLessThan(5000);
  });

  it('an action done and an id of `Object.prototype` in a new link', async () => {
    await mount();
    await openRecord('Photograph the printed form');
    expect(field('doneOn').value).toBe('2026-12-15');
    await type(field('doneOn'), '2026-12-14');
    await click(button(F.quitar(FINDING_NAME)));
    await pick(F.agregarHallazgo, 'Keys handed');
    await submit();
    expect(record(ACTION_DONE)).toMatchObject({ doneOn: '2026-12-14', findingRefs: [FINDING_KEYS] });
  });
});

describe('what the review of #1304 found', () => {
  const TYPES = ['quality-audit', 'quality-finding', 'quality-action'] as const;
  const refusal = (name: string): string => box.querySelector(`[data-field="${name}"] [role="alert"]`)!.textContent!;
  const radio = (name: string, at: number): Element => box.querySelectorAll(`[data-field="${name}"] input`)[at]!;

  it('the form knows every field and state the engine has', () => {
    for (const type of TYPES) {
      expect([...FIELDS[type]].sort()).toEqual(qualityFieldNames(type).filter((f) => !['formatVersion', 'type', 'id'].includes(f)).sort());
      for (const state of QUALITY_STATES[type]) expect(qualityTexts('es').qualityStateLabels()[type]).toHaveProperty([state]);
    }
  });

  it('an emptied field is removed, and an emptied date of a state is explained by its own name', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), '');
    await submit();
    expect(Object.hasOwn(record(FINDING), 'cause')).toBe(false);
    await openRecord(AUDIT_NAME);
    await type(field('doneOn'), '');
    await submit();
    expect(refusal('doneOn')).toContain(F.pistaNecesaria('Done', F.doneOn));
    expect(refusal('doneOn')).not.toContain(F.verifiedOn);
  });

  it('the planned day of an audit is saved', async () => {
    await mount();
    const before = host.document;
    await openNew(F.nuevos['quality-audit']);
    await type(field('name'), 'Winter');
    await type(field('dueOn'), '2027-02-01');
    await submit();
    expect(added(before)[0]).toMatchObject({ dueOn: '2027-02-01' });
  });

  it('a date the person typed stays through a change of state, and back', async () => {
    await mount();
    await openNew(F.nuevos['quality-action']);
    await type(field('state', 'select'), 'verified');
    await type(field('doneOn'), '2026-12-01');
    await click(radio('effective', 1));
    await type(field('state', 'select'), 'done');
    expect(field('doneOn').value).toBe('2026-12-01');
    await type(field('state', 'select'), 'open');
    expect(box.querySelector('[data-field="doneOn"]')).toBeNull();
    await type(field('state', 'select'), 'verified');
    expect([field('doneOn').value, field('verifiedOn').value, (radio('effective', 1) as HTMLInputElement).checked]).toEqual(['2026-12-01', TODAY, true]);
  });

  it('the proposed `about` follows the audit until it is touched, and once removed does not come back', async () => {
    const project = qualityHotel();
    const two = createQualityRecord(project, 'quality-audit', { name: 'No process' }, { today: TODAY }).document;
    await mount(two);
    await openNew(F.nuevos['quality-finding']);
    const chosen = (): number => box.querySelectorAll('.calidad-sobre > ul > li').length;
    const audit = async (name: string): Promise<void> => { await pick(F.auditoria, name); };
    await audit(AUDIT_NAME);
    expect(chosen()).toBe(1);
    await audit('No process');
    expect(chosen()).toBe(0);
    await audit(AUDIT_NAME);
    await click(button(F.quitar('Check-in')));
    await audit('No process');
    await audit(AUDIT_NAME);
    expect(chosen()).toBe(0);
  });

  it('what was saved in a form over another is said in that one', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(F.agregarUnaAccion));
    await type(field('name'), 'Lock the desk');
    await submit();
    await until(() => form()?.querySelector('h3')?.textContent === FINDING_NAME);
    expect(form()!.querySelector('.calidad-guardado')!.textContent).toBe(F.guardado('Lock the desk'));
  });

  it('a save never lands on another project', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    const project = host.document;
    const change = host.change;
    // The project the write finds is not the one the form was opened on.
    (host as { change: typeof change }).change = (operation) => change((now) => operation({ ...now, id: 'another' }));
    await submit();
    expect(box.querySelector('.calidad-acciones [role="alert"]')!.textContent).toBe(T.qualityNoRecord(FINDING));
    expect(host.document).toBe(project);
  });

  it('half a date is not saved as no date', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const due = field('dueOn');
    await type(due, '');
    Object.defineProperty(due, 'validity', { value: { badInput: true } });
    await submit();
    expect(refusal('dueOn')).toBe(F.pistaFechaReal);
    expect(record(FINDING).dueOn).toBe('2027-01-31');
    expect(host.before).toEqual([]);
  });

  it('"Keep editing" gives the focus back to where it was', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    field('cause').focus();
    await press(field('cause'), 'Escape');
    await click(button(F.seguir));
    await until(() => document.activeElement === field('cause'));
    button(F.cancelar)!.focus();
    await click(button(F.cancelar));
    await click(button(F.seguir));
    await until(() => document.activeElement === button(F.cancelar));
  });

  it('Escape with the focus outside an untouched form goes back to the list, not out of the window', async () => {
    const onClose = vi.fn();
    host = memoryQualityHost(qualityHotel(), noRead);
    await act(async () => { root.render(<QualityRecordsWindow host={host} onGoTo={() => {}} onClose={onClose} />); });
    await until(() => box.querySelector('table') !== null);
    await openRecord(FINDING_NAME);
    const escape = async (): Promise<void> => { await act(async () => { box.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); }); };
    await escape();
    expect(form()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('what somebody else added to a list is kept beside what was added here', async () => {
    const PHOTO_ID = 'document-h0ph0t000001';
    await mount();
    await openRecord(FINDING_NAME);
    await pick(F.agregarEvidencia, 'Photo');
    const [first] = record(FINDING).evidenceRefs!;
    const other = { type: 'document', id: 'document-other', name: 'Other paper', revision: 1 };
    await elsewhere((now) => updateQualityRecord({ ...now, catalog: [...now.catalog!, other] }, { type: 'quality-finding', id: FINDING }, { evidenceRefs: [first!, other.id] }, { today: TODAY }).document);
    await until(() => box.querySelectorAll('[data-field="evidenceRefs"] li').length === 3);
    await submit();
    expect(record(FINDING).evidenceRefs).toEqual([first, other.id, PHOTO_ID]);
  });

  it('an expired released version says so', async () => {
    const { document: project, read } = withVersions();
    await mount({ ...project, versions: project.versions!.map((v) => (v.id === SAVED_VERSION ? { ...v, validUntil: '2026-12-31' } : v)) }, {}, read);
    await openRecord(FINDING_NAME);
    expect(box.querySelector<HTMLSelectElement>(`select[aria-label="${F.version('Check-in')}"]`)!.selectedOptions[0]!.textContent).toBe(`${L.numeroDeVersion('1.0')} (${F.caducada})`);
  });

  it('what was saved is said by a region that was there before its text', async () => {
    await mount();
    const region = box.querySelector('.calidad-vista > [role="status"]')!;
    expect(region.textContent).toBe('');
    await openRecord(FINDING_NAME);
    await type(field('name'), 'Renamed');
    await submit();
    expect(box.querySelector('.calidad-vista > [role="status"]')).toBe(region);
    expect(region.textContent).toBe(F.guardado('Renamed'));
  });

  it('the second click of a double click and a held key press neither Create nor Save', async () => {
    await mount();
    const taken = (element: Element, event: Event): boolean => { act(() => { element.dispatchEvent(event); }); return event.defaultPrevented; };
    const twice = (): Event => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 });
    const held = (key: string): Event => new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'Once');
    for (const event of [twice(), held('Enter'), held(' ')]) expect(taken(button(F.crear)!, event)).toBe(true);
    expect(taken(field('name'), held(' '))).toBe(false);
    expect(records().some((r) => r.name === 'Once')).toBe(false);
    await click(button(F.cancelar));
    await click(button(F.descartar));
    await openRecord(FINDING_NAME);
    await type(field('name'), 'Once');
    for (const event of [twice(), held('Enter'), held(' ')]) expect(taken(button(F.guardar)!, event)).toBe(true);
    expect(records().some((r) => r.name === 'Once')).toBe(false);
  });
});

describe('what the early QA of #1304 found', () => {
  const owner = (): HTMLInputElement => field('ownerRef', 'input');
  const asked = (): boolean => box.textContent!.includes(F.pregunta);
  const keep = async (): Promise<void> => { await click(button(F.seguir)); };

  it('a card or a saved version opens over the form and asks nothing; a process asks', async () => {
    const onGoTo = vi.fn();
    const onOpenVersion = vi.fn();
    const { document: project, read } = withVersions();
    await mount(project, { onGoTo, onOpenVersion }, read);
    await openRecord(FINDING_NAME);
    await type(field('name'), 'Typed, not saved');
    const version = F.abrirDe(`Check-in · ${L.numeroDeVersion('1.0')} · Verify booking`);
    await until(() => button(version) !== undefined);
    await click(button(version));
    await click(button(F.abrirDe('Daily booking reconciliation')));
    expect([asked(), onOpenVersion.mock.calls.length, onGoTo.mock.calls.length, field('name').value]).toEqual([false, 1, 1, 'Typed, not saved']);
    await click(button(F.cancelar));
    await click(button(F.descartar));
    await openRecord('Billing, spring round');
    await type(field('name'), 'Typed, not saved');
    await click(button(F.abrirDe('Billing')));
    expect([asked(), onGoTo.mock.calls.length]).toEqual([true, 1]);
  });

  it('half a date is something typed: leaving asks', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    Object.defineProperty(field('dueOn'), 'validity', { value: { badInput: true } });
    await press(box.querySelector('h3')!, 'Escape');
    expect(asked()).toBe(true);
  });

  it('a name typed in a picker and not chosen stays, is asked about, and nothing is written over it', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const held = owner().value;
    await act(async () => { owner().focus(); });
    await type(owner(), 'Night man');
    await act(async () => { owner().blur(); });
    expect(owner().value).toBe('Night man');
    await type(field('name'), 'Renamed');
    await submit();
    expect(box.querySelector('[data-field="ownerRef"] .calidad-error')!.textContent).toBe(F.pistaElegir);
    expect(host.before).toEqual([]);
    await press(box.querySelector('h3')!, 'Escape');
    expect(asked()).toBe(true);
    await keep();
    // Cleared, or written as what is held, it is no longer typed text.
    await type(owner(), held);
    await act(async () => { owner().focus(); owner().blur(); });
    await submit();
    expect(host.before).toHaveLength(1);
  });

  it('a Save with nothing changed does not say that anything was saved', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await submit();
    expect(form()).toBeNull();
    expect(box.textContent).not.toContain(F.guardado(FINDING_NAME));
    expect(host.before).toEqual([]);
  });
});

describe('what the first QA round of #1304 found', () => {
  const owner = (): HTMLInputElement => field('ownerRef', 'input');

  it('a name not chosen, or half a date, is unsaved for the whole app when it is all there is', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const held = owner().value;
    await act(async () => { owner().focus(); });
    await type(owner(), 'Night man');
    await act(async () => { owner().blur(); });
    expect(hayFormularioPendiente()).toBe(true);
    await type(owner(), held);
    await act(async () => { owner().focus(); owner().blur(); });
    expect(hayFormularioPendiente()).toBe(false);
    // A half date changes no value: the key that typed it is all the form hears.
    let badInput = true;
    Object.defineProperty(field('dueOn'), 'validity', { get: () => ({ badInput }) });
    await act(async () => { field('dueOn').dispatchEvent(new KeyboardEvent('keyup', { key: '1', bubbles: true })); });
    expect(hayFormularioPendiente()).toBe(true);
    badInput = false;
    await act(async () => { field('dueOn').dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace', bubbles: true })); });
    expect(hayFormularioPendiente()).toBe(false);
  });

  it('a refused picker under a closed "More details" is shown before it takes the focus', async () => {
    await mount();
    await openNew(F.nuevos['quality-finding']);
    await type(field('name'), 'A name');
    const details = box.querySelector<HTMLDetailsElement>('.calidad-detalles')!;
    await click(details.querySelector('summary'));
    await type(owner(), 'Night man');
    await act(async () => { details.open = false; details.dispatchEvent(new Event('toggle')); });
    const openAtFocus: boolean[] = [];
    owner().addEventListener('focus', () => openAtFocus.push(details.open));
    await submit();
    expect([openAtFocus, document.activeElement === owner()]).toEqual([[true], true]);
  });

  it('a held Enter on the button of a row removes that row and chooses nothing', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const rows = (): string[] => [...box.querySelectorAll('[data-field="evidenceRefs"] li')].map((li) => li.textContent!);
    const before = rows();
    await click(box.querySelector('[data-field="evidenceRefs"] li button[aria-label^="Remove"]'));
    const picker = combo(F.agregarEvidencia);
    expect(document.activeElement).toBe(picker);
    // The key is still down: it repeats on the picker the focus went to.
    for (let i = 0; i < 4; i++) await act(async () => { picker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })); });
    expect([rows().length, picker.getAttribute('aria-expanded')]).toEqual([before.length - 1, 'false']);
  });
});
