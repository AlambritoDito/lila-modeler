// @vitest-environment jsdom
/**
 * The form of one audit, finding or action (#1304): the acceptance criteria over the quality Hotel
 * and the versions Hotel, through the view that shows it, at `today` 2027-01-05.
 */
import { ATTACHMENT_TYPES, attachmentExtension, attachmentName, attachmentOf, attachmentPath, AttachmentError, checkNewAttachment, createQualityRecord, encodeLila, processesOf, QUALITY_STATES, sha256Hex, updateCatalogObject, updateQualityRecord, withProcesses, type AttachmentRef, type ProjectDocument, type QualityRecord, type QualityTarget, type ReadVersionFile, type VersionCard } from '@lila-modeler/engine/project';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTION_DONE, ACTION_VERIFIED, AUDIT_DONE, CHECK_IN, entryOf, FINDING, FINDING_KEYS, PHOTO, qualityHotel, SAVED_VERSION, withQuality,
} from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { NIGHT_AUDIT } from '../../../../packages/engine/test/project/fixtures/risk-hotel';
import { qualityFieldNames } from '../../../../packages/engine/src/project/quality';
import { qualityEditedSince, qualityUndo, undoCatalogChange } from '../catalogUndo';
import { hayFormularioPendiente } from '../edicionEnCurso';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { storeFiles } from './adjuntos';
import { qualityTexts } from './comun';
import { FIELDS, NEXT } from './registro';
import { memoryQualityHost, TODAY, type MemoryQualityHost } from './fixture';
import { QualityRecords, QualityRecordsWindow, type QualityRecordsGuard, type QualityRecordsProps } from './QualityRecords';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const F = en.calidad.formulario;
const L = en.calidad.lista;
const C = en.calidad.cambios;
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
  await until(() => box.querySelector('.calidad-resumen') !== null);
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

describe('the state (#1305)', () => {
  const TYPES = ['quality-audit', 'quality-finding', 'quality-action'] as const;
  const stored = (type: (typeof TYPES)[number], state: string): QualityRecord => ({
    formatVersion: 1, type, id: 'constructor', name: 'The one', state,
    ...(type === 'quality-audit' ? {} : { kind: type === 'quality-finding' ? 'observation' : 'preventive' }),
  });
  const only = (record: QualityRecord): ProjectDocument => ({ ...qualityHotel(), qualityRecords: [record] });
  const transitions = (): string[] => [...box.querySelectorAll('.calidad-transiciones[role="group"] button')].map((b) => b.textContent!);
  /** Opens the confirmation of a transition. */
  const ask = async (name: string): Promise<void> => { await click(button(`${name}…`)); };
  const panel = (): HTMLElement => box.querySelector<HTMLElement>('.calidad-panel')!;
  const confirm = async (): Promise<void> => { await click(panel().querySelector('.boton.primario')); };
  const dated = (name: string): HTMLInputElement => panel().querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const file = (type: string, id: string): Record<string, unknown> => JSON.parse(entries(host.document)[entryOf(type, id)]!) as Record<string, unknown>;

  it('the table the form offers is what the engine accepts, from every state to every state', () => {
    for (const type of TYPES) {
      for (const from of QUALITY_STATES[type]) {
        for (const to of QUALITY_STATES[type]) {
          const record = { ...stored(type, from), ...(from === 'open' || from === 'planned' || from === 'cancelled' ? {} : from === 'closed' || from === 'dismissed' ? { closedOn: TODAY } : { doneOn: TODAY, ...(from === 'verified' ? { verifiedOn: TODAY, effective: true } : {}) }) };
          let accepted = true;
          try { updateQualityRecord(only(record), record, { state: to, ...(to === 'verified' ? { effective: true } : {}) }, { today: TODAY }); }
          catch { accepted = false; }
          expect([type, from, to, accepted]).toEqual([type, from, to, NEXT[type][from]!.includes(to)]);
        }
      }
    }
  });

  it.each(TYPES.flatMap((type) => QUALITY_STATES[type].map((state) => [type, state] as const)))('%s %s offers exactly its transitions', async (type, state) => {
    await mount(only(stored(type, state)));
    await openRecord('The one');
    expect(transitions()).toEqual(NEXT[type][state]!.map((to) => `${(C.acciones[type] as Record<string, string>)[to]}…`));
    expect(form()!.querySelector('[data-field="state"]')).toBeNull();
  });

  it('Done proposes today, and Verified cannot be saved without yes or no', async () => {
    await mount();
    await openRecord('Add a second reader of the night log');
    await ask(C.acciones['quality-action'].done);
    expect(dated('doneOn').value).toBe(TODAY);
    expect(document.activeElement).toBe(panel());
    await confirm();
    expect(record('quality-action-0verdue00001')).toMatchObject({ state: 'done', doneOn: TODAY });
    expect(panel()).toBeNull();
    expect(box.querySelector('.calidad-estado [role="status"]')!.textContent).toBe(C.ahora('Done, not verified'));
    await ask(C.acciones['quality-action'].verified);
    expect([dated('doneOn').value, dated('verifiedOn').value]).toEqual([TODAY, TODAY]);
    await confirm();
    expect(host.before).toHaveLength(1);
    expect(panel().querySelector('[data-field="effective"] [role="alert"]')!.textContent).toContain(T.qualityInvalid('effective'));
    await click(panel().querySelector('[data-field="effective"] input'));
    await confirm();
    expect(record('quality-action-0verdue00001')).toMatchObject({ state: 'verified', verifiedOn: TODAY, effective: true });
    // Each change is one that the undo takes back.
    expect(host.before).toHaveLength(2);
  });

  it('closing b7x1 says one action is done and not verified, and the date that will be written', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    expect(panel().textContent).toContain(C.sinVerificar(1));
    expect(dated('closedOn').value).toBe('2027-01-05');
    await confirm();
    expect(file('quality-finding', FINDING)).toMatchObject({ state: 'closed', closedOn: '2027-01-05' });
    expect(host.before).toHaveLength(1);
  });

  it('with a foundOn of 2027-03-01 in the file it shows and writes that day', async () => {
    const project = qualityHotel();
    await mount({ ...project, qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING ? { ...r, foundOn: '2027-03-01' } : r)) });
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    expect(dated('closedOn').value).toBe('2027-03-01');
    await confirm();
    expect(record(FINDING)).toMatchObject({ state: 'closed', closedOn: '2027-03-01' });
  });

  it('a date typed in the confirmation is the one written; a refused one says why; Esc keeps the state', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].dismissed);
    await type(dated('closedOn'), '2027-02-01');
    await confirm();
    expect(panel().querySelector('[data-field="closedOn"] [role="alert"]')!.textContent).toContain(T.qualityInvalid('closedOn'));
    await type(dated('closedOn'), '');
    // Left empty, the proposal comes back.
    await act(async () => { dated('closedOn').dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(dated('closedOn').value).toBe(TODAY);
    await press(dated('closedOn'), 'Escape');

    expect(panel()).toBeNull();
    expect(form()).not.toBeNull();
    expect(host.before).toEqual([]);
    await ask(C.acciones['quality-finding'].dismissed);
    await type(dated('closedOn'), '2027-01-02');
    await press(dated('closedOn'), 'Enter');
    expect(record(FINDING)).toMatchObject({ state: 'dismissed', closedOn: '2027-01-02' });
  });

  it('what else was typed is saved with the change, in the same one', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('cause'), 'Mine');
    await ask(C.acciones['quality-finding'].closed);
    expect(panel().textContent).toContain(C.conCambios);
    await confirm();
    expect(record(FINDING)).toMatchObject({ state: 'closed', cause: 'Mine' });
    expect(host.before).toHaveLength(1);
    expect(hayFormularioPendiente()).toBe(false);
  });

  /** Two more open actions of b7x1, beside the fixture's. */
  const withOpen = (): ProjectDocument => ['First open', 'Second open'].reduce(
    (project, name) => createQualityRecord(project, 'quality-action', { name, kind: 'corrective', findingRefs: [FINDING, FINDING_KEYS] }, { today: TODAY }).document, qualityHotel());
  const choice = (name: string, at: number): Element => [...panel().querySelectorAll('.calidad-salidas li')].find((li) => li.querySelector('.calidad-nombre')!.textContent === name)!.querySelectorAll('input')[at]!;
  const named = (name: string): QualityRecord => records().find((r) => r.name === name)!;

  it('with open actions each one gets a choice, and one change applies them all and closes the finding', async () => {
    await mount(withOpen());
    const project = host.document;
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    expect(panel().querySelector('.calidad-atencion')!.textContent).toBe(C.abiertas(2));
    for (const name of ['First open', 'Second open']) expect(button(F.abrirDe(name), panel())).toBeDefined();
    await confirm();
    expect(panel().querySelector('[role="alert"]')!.textContent).toBe(C.elige);
    expect(host.before).toEqual([]);
    await click(choice('First open', 0));
    await click(choice('Second open', 1));
    // The one done already, and the one this marks.
    expect(panel().textContent).toContain(C.sinVerificar(2));
    await confirm();
    expect(host.before).toEqual([project]);
    expect(named('First open')).toMatchObject({ state: 'done', doneOn: TODAY, findingRefs: [FINDING, FINDING_KEYS] });
    // Unlinking takes this finding only.
    expect(named('Second open')).toMatchObject({ state: 'open', findingRefs: [FINDING_KEYS] });
    expect(record(FINDING).state).toBe('closed');
  });

  it('nothing is written when an action that was not chosen appears before the write', async () => {
    await mount(withOpen());
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    await click(button(C.todasHechas, panel()));
    const change = host.change;
    (host as { change: typeof change }).change = async (operation) => {
      (host as { change: typeof change }).change = change;
      await change((now) => createQualityRecord(now, 'quality-action', { name: 'Late', kind: 'corrective', findingRefs: [FINDING] }, { today: TODAY }));
      return change(operation);
    };
    await confirm();
    expect([named('First open').state, record(FINDING).state]).toEqual(['open', 'open']);
    await until(() => panel().querySelectorAll('.calidad-salidas li').length === 3);
    expect(panel().querySelector('[role="alert"]')!.textContent).toBe(C.elige);
  });

  it('an action of a closed finding is not reopened: the way to the finding is offered', async () => {
    const project = qualityHotel();
    await mount({ ...project, qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING ? { ...r, state: 'closed', closedOn: TODAY } : r)) });
    await openRecord('Photograph the printed form');
    await ask(C.acciones['quality-action'].open);
    expect(panel().textContent).toContain(C.hallazgoCerrado(FINDING_NAME, 'Closed'));
    expect(panel().querySelector('.boton.primario')).toBeNull();
    await click(button(C.abrirHallazgo(FINDING_NAME), panel()));
    await until(() => form()?.querySelector('h3')?.textContent === FINDING_NAME);
  });

  it.each([
    ['quality-action', ACTION_VERIFIED, 'Print the form when the booking is made', ['doneOn', 'verifiedOn', 'effective']],
    ['quality-finding', FINDING, FINDING_NAME, ['closedOn']],
  ] as const)('reopening a %s removes the dates of § 4.2 from the saved file', async (type, id, name, removed) => {
    const project = qualityHotel();
    await mount({ ...project, qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING ? { ...r, state: 'closed', closedOn: TODAY } : r)) });
    if (type === 'quality-action') await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { state: 'open' }, { today: TODAY }).document);
    await openRecord(name);
    await ask(C.acciones[type].open);
    expect(panel().textContent).toContain(C.seQuita('').slice(0, 10));
    await confirm();
    const saved = file(type, id);
    expect(saved['state']).toBe('open');
    for (const field_ of removed) expect(Object.hasOwn(saved, field_)).toBe(false);
  });

  it.each([true, false])('verified with "no", a new action is offered; accepting it is open only for an open finding (%s)', async (findingOpen) => {
    await mount();
    await openRecord('Photograph the printed form');
    await ask(C.acciones['quality-action'].verified);
    await click(panel().querySelectorAll('[data-field="effective"] input')[1]);
    await confirm();
    expect(record(ACTION_DONE)).toMatchObject({ state: 'verified', effective: false });
    expect(document.activeElement).toBe(button(C.nuevaAccion));
    if (!findingOpen) {
      await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { state: 'closed' }, { today: TODAY }).document);
      await until(() => box.textContent!.includes(C.hallazgoCerrado(FINDING_NAME, 'Closed')));
    }
    const before = host.document;
    await click(button(C.nuevaAccion));
    await until(() => form()?.querySelector('h3')?.textContent === F.nuevos['quality-action']);
    await type(field('name'), 'Another way');
    await submit();
    if (findingOpen) {
      expect(added(before)[0]).toMatchObject({ state: 'open', kind: 'corrective', findingRefs: [FINDING] });
    } else {
      expect(host.document).toBe(before);
      expect(box.querySelector('.calidad-acciones [role="alert"]')!.textContent).toContain('cannot be closed');
      expect(button(C.abrirHallazgo(FINDING_NAME))).toBeDefined();
    }
    expect(record(ACTION_DONE)).toMatchObject({ state: 'verified', effective: false });
    expect(record(FINDING).state).toBe(findingOpen ? 'open' : 'closed');
  });
});

describe('deleting (#1305)', () => {
  const panel = (): HTMLElement => box.querySelector<HTMLElement>('.calidad-borrar, .calidad-panel[aria-labelledby]')!;

  it('b7x1: says 2 actions and 1 evidence document; after it both stay, without the finding', async () => {
    await mount();
    const project = host.document;
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    const text = box.querySelector('.calidad-panel')!.textContent!;
    expect(text).toContain(C.nombranHallazgo(2));
    expect(text).toContain(C.evidenciaQueda(1, true));
    expect(document.activeElement).toBe(button(C.conservar));
    await press(document.activeElement!, 'Escape');
    expect(box.querySelector('.calidad-panel')).toBeNull();
    expect(panel()).not.toBeNull();
    await click(button(C.borrar));
    await click(button(C.borrarSi));
    expect(form()).toBeNull();
    expect(records().some((r) => r.id === FINDING)).toBe(false);
    expect([record(ACTION_DONE).findingRefs, record(ACTION_VERIFIED).findingRefs]).toEqual([undefined, undefined]);
    expect(host.document.catalog).toEqual(project.catalog);
    expect(record(ACTION_DONE).evidenceRefs).toEqual([PHOTO]);
    expect(host.before).toEqual([project]);
    expect(box.querySelector('.calidad-nuevos .calidad-guardado')!.textContent).toBe(C.eliminado(FINDING_NAME));
    await until(() => document.activeElement === box.querySelector('.calidad-resumen > p'));
  });

  it('an audit says its finding, which stays without it; a record nobody names asks and goes', async () => {
    await mount();
    await openRecord(AUDIT_NAME);
    await click(button(C.borrar));
    expect(box.querySelector('.calidad-panel')!.textContent).toContain(C.nombranAuditoria(1));
    await click(button(C.borrarSi));
    expect(record(FINDING).auditRef).toBeUndefined();
    await openRecord('Keys handed over before payment');
    await click(button(C.borrar));
    expect(box.querySelectorAll('.calidad-panel p')).toHaveLength(0);
    await click(button(C.borrarSi));
    expect(records().some((r) => r.id === FINDING_KEYS)).toBe(false);
  });

  it('asks again when more records name it than it said', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    // Another action appears between the question and the write, before the form reads it.
    const change = host.change;
    (host as { change: typeof change }).change = async (operation) => {
      (host as { change: typeof change }).change = change;
      await change((now) => createQualityRecord(now, 'quality-action', { name: 'Late', kind: 'corrective', findingRefs: [FINDING] }, { today: TODAY }));
      return change(operation);
    };
    await click(button(C.borrarSi));
    expect(records().some((r) => r.id === FINDING)).toBe(true);
    await until(() => box.querySelector('.calidad-panel')!.textContent!.includes(C.nombranHallazgo(3)));
    expect(box.querySelector('.calidad-panel [role="alert"]')!.textContent).toBe(C.masNombran(3));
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

describe('what the review of #1305 found', () => {
  const panel = (): HTMLElement => box.querySelector<HTMLElement>('.calidad-panel[aria-labelledby]')!;
  const ask = async (name: string): Promise<void> => { await click(button(`${name}…`)); };
  const confirm = async (): Promise<void> => { await click(panel().querySelector('.boton.primario')); };
  const dated = (name: string): HTMLInputElement => panel().querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const halve = (input: Element): void => { Object.defineProperty(input, 'validity', { configurable: true, value: { badInput: true } }); };
  const DONE_ACTION = 'Photograph the printed form';

  it('half a date stops a transition too', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('dueOn'), '');
    halve(field('dueOn'));
    await ask(C.acciones['quality-finding'].dismissed);
    await confirm();
    await click(button(C.todasHechas, panel()) ?? panel());
    expect(panel().querySelector('[role="alert"]')!.textContent).toBe(F.fechaDelFormulario(F.dueOn['quality-finding'], F.pistaFechaReal));
    expect(record(FINDING)).toMatchObject({ state: 'open', dueOn: '2027-01-31' });
    expect(host.before).toEqual([]);
  });

  it('with a panel open there is no Save, a submit writes nothing and leaving asks about its answers', async () => {
    await mount();
    await openRecord(DONE_ACTION);
    await ask(C.acciones['quality-action'].verified);
    expect(button(F.guardar)).toBeUndefined();
    expect(box.querySelectorAll('.boton.primario:not([hidden])')).toHaveLength(box.querySelectorAll('.calidad-portada .boton.primario').length + 1);
    await click(panel().querySelector('[data-field="effective"] input'));
    expect(hayFormularioPendiente()).toBe(true);
    await submit();
    expect(host.before).toEqual([]);
    expect(panel()).not.toBeNull();
    for (const way of [C.dejar, F.cancelar, F.volverLista]) {
      await click(button(way));
      expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(way === C.dejar ? C.preguntaRespuestas : F.pregunta);
      await click(button(F.seguir));
      expect(panel().querySelector<HTMLInputElement>('[data-field="effective"] input')!.checked).toBe(true);
    }
    await click(button(C.dejar));
    await click(button(C.descartarRespuestas));
    expect(panel()).toBeNull();
    expect(form()).not.toBeNull();
    expect(button(F.guardar)).toBeDefined();
  });

  it('the second click of a double click takes nothing', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const twice = async (element: Element): Promise<void> => { await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); }); };
    await twice(button(C.borrar)!);
    expect(panel()).toBeNull();
    await click(button(C.borrar));
    await twice(button(C.borrarSi)!);
    expect(host.before).toEqual([]);
  });

  it('a key held down presses no button, and still writes lines in a text', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const repeated = (element: Element, key = 'Enter'): boolean => {
      const event = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
      act(() => { element.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(repeated(button(C.borrar)!)).toBe(true);
    await ask(C.acciones['quality-finding'].closed);
    expect(repeated(dated('closedOn'))).toBe(true);
    expect(host.before).toEqual([]);
    expect(repeated(form()!.querySelector('textarea')!)).toBe(false);
    expect(repeated(button(C.borrar)!, ' ')).toBe(true);
    expect(repeated(form()!.querySelector('input[name="name"]')!, ' ')).toBe(false);
  });

  it('the date kept by the state left is shown and stays', async () => {
    await mount();
    await openRecord(DONE_ACTION);
    await ask(C.acciones['quality-action'].verified);
    expect(dated('doneOn').value).toBe('2026-12-15');
    await click(panel().querySelector('[data-field="effective"] input'));
    await confirm();
    expect(record(ACTION_DONE)).toMatchObject({ doneOn: '2026-12-15', verifiedOn: TODAY });
  });

  it('a date emptied in the form and then verified: what the panel shows is written', async () => {
    await mount();
    await openRecord(DONE_ACTION);
    await type(field('doneOn'), '');
    await ask(C.acciones['quality-action'].verified);
    expect(dated('doneOn').value).toBe(TODAY);
    await click(panel().querySelector('[data-field="effective"] input'));
    await confirm();
    expect(record(ACTION_DONE)).toMatchObject({ state: 'verified', doneOn: TODAY });
  });

  it('a panel left open past midnight asks today again, and shows the new date before writing it', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    (host as { today: () => string }).today = () => '2027-01-06';
    await confirm();
    expect(host.before).toEqual([]);
    expect(dated('closedOn').value).toBe('2027-01-06');
    expect(panel().querySelector('[role="alert"]')!.textContent).toBe(C.otroDia);
    await confirm();
    expect(record(FINDING)).toMatchObject({ state: 'closed', closedOn: '2027-01-06' });
  });

  it('the new action keeps the kind, and once added it is not offered again', async () => {
    const project = qualityHotel();
    await mount({ ...project, qualityRecords: project.qualityRecords!.map((r) => (r.id === ACTION_DONE ? { ...r, kind: 'preventive' } : r)) });
    await openRecord(DONE_ACTION);
    await ask(C.acciones['quality-action'].verified);
    await click(panel().querySelectorAll('[data-field="effective"] input')[1]);
    await confirm();
    const before = host.document;
    await click(button(C.nuevaAccion));
    await until(() => form()?.querySelector('h3')?.textContent === F.nuevos['quality-action']);
    await type(field('name'), 'Another way');
    await submit();
    await until(() => form()?.querySelector('h3')?.textContent === DONE_ACTION);
    expect(added(before)[0]).toMatchObject({ kind: 'preventive' });
    expect(box.textContent).toContain(C.yaSigue('Another way'));
    expect(box.textContent).toContain(F.guardado('Another way'));
    expect(button(C.nuevaAccion)).toBeUndefined();
  });

  it('the delete question counts only the evidence that resolves, and says what could not be read', async () => {
    const project = qualityHotel();
    await mount({
      ...project,
      qualityRecords: project.qualityRecords!.map((r) => (r.id === FINDING ? { ...r, evidenceRefs: [...r.evidenceRefs!, 'document-gone'] } : r)),
      problems: [...(project.problems ?? []), { file: 'records/quality-action/broken.json', message: 'broken' }],
    });
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    expect(panel().textContent).toContain(C.evidenciaQueda(1, true));
    expect(panel().textContent).toContain(C.ilegibles(1));
  });
});

/** #1306: files as evidence, over a store that stages one file at a time, as both of the app's do. */
describe('evidence with files', () => {
  const E = en.calidad.evidencias;
  const fake = (name: string, content = name): File => {
    const data = new TextEncoder().encode(content);
    return { name, size: data.length, arrayBuffer: async () => data.buffer } as unknown as File;
  };
  /** The files the next dialogs of the store answer with, one each, once `answer` says so; none: cancelled. */
  let queue: File[] = [];
  let answer = Promise.resolve();
  function dialog(files: readonly File[], after: Promise<void> = Promise.resolve()): void {
    queue = [...files];
    answer = after;
  }
  let limits: ProjectDocument['limits'];
  const stage = vi.fn(async (_project: string, _id: string): Promise<AttachmentRef | null> => {
    const file = queue.shift();
    await answer;
    if (file === undefined) return null;
    try {
      checkNewAttachment({ limits }, [], file);
    } catch (e) {
      // As the stores do: the refusal names the file.
      throw new AttachmentError({ ...(e as AttachmentError).problem, name: file.name });
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const [name, sha256] = [attachmentName(file.name), await sha256Hex(data)];
    return { file: attachmentPath(sha256, name), name, mediaType: ATTACHMENT_TYPES.get(attachmentExtension(name)!)!, size: data.length, sha256 };
  });
  /** A store that holds nothing yet. */
  const withFiles = (): void => {
    limits = undefined;
    dialog([]);
    stage.mockClear();
    host = Object.assign(host, { files: storeFiles({ stage }, () => host.document.id) });
  };
  async function start(open: () => Promise<void>): Promise<void> {
    await mount();
    withFiles();
    await open();
  }
  const list = (): string[] => [...box.querySelectorAll('[data-field="evidenceRefs"] li > span')].map((s) => s.textContent!);
  const notes = (): string[] => [...box.querySelectorAll('[data-field="evidenceRefs"] .calidad-error')].map((s) => s.textContent!);
  /** *Add file* once for each file of the dialog. */
  const addFile = async (): Promise<void> => {
    do {
      await click(button(E.agregarArchivo));
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      await until(() => button(E.agregarArchivo)!.getAttribute('aria-disabled') === 'false');
    } while (queue.length > 0);
  };
  const documents = (document: ProjectDocument) => (document.catalog ?? []).filter((o) => o.type === 'document');

  it('offers no file where the app cannot stage one', async () => {
    await mount();
    await openRecord(record(FINDING).name);
    expect(button(E.agregarArchivo)).toBeUndefined();
  });

  it('writes three photos, their documents and the record as one change, on Save', async () => {
    await start(() => openRecord(record(FINDING).name));
    expect(box.textContent).toContain(T.qualityEvidenceAdded());
    const before = host.document;
    dialog([fake('one.png'), fake('two.png'), fake('three.png')]);
    await addFile();
    expect(list()).toHaveLength(4);
    expect(list()[1]).toBe(`oneone.png · 7 B · ${E.porAgregar}`);
    expect(host.document).toBe(before);
    // What the screen accepted is staged for good.
    expect(host.files!.entries()).toHaveLength(3);
    await submit();
    expect(host.before).toHaveLength(1);
    expect(record(FINDING).evidenceRefs).toHaveLength(4);
    const made = documents(host.document).filter((o) => !documents(before).some((b) => b.id === o.id));
    expect(made.map((o) => o.name).sort()).toEqual(['one', 'three', 'two']);
    expect(made.every((o) => attachmentOf(o) !== null)).toBe(true);
    // Saved and read again, they are there.
    const read = entries(host.document);
    expect(made.every((o) => read[`catalog/document/${o.id}.json`] !== undefined)).toBe(true);

    // Undo takes back the record and the documents nobody else asked for.
    const entry = qualityUndo(before, host.document)!;
    const undone = undoCatalogChange(host.document, entry);
    expect(undone.catalog).toEqual(before.catalog);
    expect(undone.qualityRecords).toEqual(before.qualityRecords);
    // Unless one of them was edited since: then nothing is undone, and it is named.
    const edited = updateCatalogObject(host.document, { id: made[0]!.id, baseRevision: made[0]!.revision, name: 'Renamed' }).document;
    expect(qualityEditedSince(edited, entry)).toEqual(['Renamed']);
    expect(undoCatalogChange(edited, entry)).toBe(edited);
  });

  it('writes a new record and its file together, and nothing when the form is discarded', async () => {
    await start(() => openNew(F.nuevos['quality-finding']));
    await click(box.querySelector('summary'));
    const before = host.document;
    dialog([fake('desk.png')]);
    await addFile();
    await click(button(F.cancelar));
    expect(box.textContent).toContain(F.pregunta);
    await click(button(F.seguir));
    expect(host.document).toBe(before);
    await type(field('name'), 'Wet floor');
    await submit();
    expect(host.before).toHaveLength(1);
    const made = host.document.qualityRecords!.find((r) => r.name === 'Wet floor')!;
    expect(documents(host.document).find((o) => o.id === made.evidenceRefs![0])!.name).toBe('desk');
  });

  it('says why a file was not added, and keeps the others', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    dialog([fake('run.exe')]);
    await addFile();
    expect(notes()).toEqual([expect.stringContaining('Not added, run.exe: files with this extension cannot be attached.')]);
    expect(list()).toHaveLength(2);
    // The same file again.
    dialog([fake('one.png')]);
    await addFile();
    expect(notes()).toEqual([E.repetido('one.png')]);
    expect(list()).toHaveLength(2);
    // A cancelled dialog adds and says nothing.
    await addFile();
    expect([list().length, notes()]).toEqual([2, []]);
    // Removed before Save, it is never written.
    await click(button(F.quitar('one')));
    await submit();
    expect(documents(host.document).map((o) => o.name)).not.toContain('one');
  });

  it('shortens a very long name in a refusal, keeping its end and the reason', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake(`${'x'.repeat(1000)}.exe`)]);
    await addFile();
    expect(notes()).toEqual([`Not added, ${'x'.repeat(100)}…${'x'.repeat(8)}.exe: the file name is empty, too long, or holds characters it cannot have.`]);
  });

  it('announces a file that was added, until it is saved', async () => {
    await start(() => openRecord(record(FINDING).name));
    const region = (): string => box.querySelector('[data-field="evidenceRefs"] [role="status"]')!.textContent!;
    dialog([fake('one.png')]);
    await addFile();
    expect(region()).toBe(E.agregado('one.png'));
    dialog([fake('run.exe')]);
    await addFile();
    expect(region()).not.toContain(E.agregado('one.png'));
    dialog([fake('two.png')]);
    await addFile();
    await submit();
    expect(box.textContent).not.toContain(E.agregado('two.png'));
  });

  it('refuses a full repository and a too large file before anything is written', async () => {
    await start(() => openRecord(record(FINDING).name));
    limits = { repositoryBytes: 8, attachmentBytes: 8 };
    host = Object.assign(host, { current: async () => ({ ...host.document, limits }) });
    dialog([fake('one.png'), fake('two.png')]);
    await addFile();
    expect(notes()).toEqual([expect.stringContaining('two.png: the attachments of the repository would be too large together (at most 8 B).')]);
    dialog([fake('a-long-name.png')]);
    await addFile();
    expect(notes()).toEqual([expect.stringContaining('Not added, a-long-name.png: the file is too large (at most 8 B).')]);
    expect(host.before).toHaveLength(0);
  });

  it('waits for the files before Save, and drops an answer that arrives for another project', async () => {
    await start(() => openRecord(record(FINDING).name));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    dialog([fake('one.png')], slow);
    await click(button(E.agregarArchivo));
    expect(box.textContent).toContain(E.leyendo);
    await submit();
    expect(form()).not.toBeNull();
    await elsewhere((now) => ({ ...now, id: 'another-project' }));
    await act(async () => { answer(); });
    await until(() => notes().length > 0);
    expect(notes()).toEqual([E.otroProyecto]);
    expect(list()).toHaveLength(1);
  });

  it('keeps the focus on the button while reading and after', async () => {
    await start(() => openRecord(record(FINDING).name));
    let answer!: () => void;
    dialog([fake('one.png')], new Promise((resolve) => { answer = resolve; }));
    const add = button(E.agregarArchivo)!;
    add.focus();
    await click(add);
    await act(async () => { answer(); });
    await until(() => list().length === 2);
    expect(document.activeElement).toBe(add);
  });

  it('reads the evidence as it is when the files arrive', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    await openRecord(record(FINDING).name);
    let answer!: () => void;
    dialog([fake('one.png')], new Promise((resolve) => { answer = resolve; }));
    await click(button(E.agregarArchivo));
    // Taken off the record while the dialog was open.
    await click(button(F.quitar('one')));
    await act(async () => { answer(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(notes()).toEqual([]);
    expect(list()).toContain('oneone.png · 7 B');
  });

  it('brings back the document taken off the record, not a second one, when its file is added again', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    await openRecord(record(FINDING).name);
    const before = host.document;
    await click(button(F.quitar('one')));
    dialog([fake('one.png')]);
    await addFile();
    expect(list()).toEqual([expect.any(String), 'oneone.png · 7 B']);
    await submit();
    expect(host.document).toBe(before);
  });

  it('puts a brought-back document where the record had it, so that nothing changes', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png'), fake('two.png')]);
    await addFile();
    await submit();
    await openRecord(record(FINDING).name);
    const before = host.document;
    await click(button(F.quitar('one')));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    expect(host.document).toBe(before);
  });

  it('says that it cannot put back the file of a document it holds or held, and stages nothing', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    withFiles();
    await openRecord(record(FINDING).name);
    dialog([fake('one.png')]);
    await addFile();
    expect([notes(), host.files!.entries()]).toEqual([[E.sinReponer('one.png')], []]);
    await click(button(F.quitar('one')));
    dialog([fake('one.png')]);
    await addFile();
    expect([notes(), host.files!.entries(), list().length]).toEqual([[E.sinReponer('one.png')], [], 2]);
  });

  it('writes no transition and no delete while files are being read', async () => {
    await start(() => openRecord(record(FINDING).name));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    dialog([fake('one.png')], slow);
    await click(button(E.agregarArchivo));
    const ways = [...box.querySelectorAll('.calidad-transiciones button'), button(C.borrar)!];
    for (const way of ways) await click(way);
    expect(ways.map((w) => w.getAttribute('aria-disabled'))).toEqual(ways.map(() => 'true'));
    expect(box.querySelector('.calidad-panel')).toBeNull();
    await act(async () => { answer(); });
    await until(() => list().length === 2);
  });

  it('waits for the dialog of a store, which gets one dialog at a time', async () => {
    await mount();
    let answer!: (ref: null) => void;
    const stage = vi.fn(() => new Promise<null>((resolve) => { answer = resolve; }));
    host = Object.assign(host, { files: storeFiles({ stage }, () => host.document.id) });
    await openRecord(record(FINDING).name);
    await click(button(E.agregarArchivo));
    await click(button(E.agregarArchivo));
    await type(field('name'), 'Saved over the dialog');
    await submit();
    expect([stage.mock.calls.length, host.before.length, form() !== null]).toEqual([1, 0, true]);
    await act(async () => { answer(null); });
    await until(() => button(E.agregarArchivo)!.getAttribute('aria-disabled') === 'false');
    await submit();
    expect(host.before).toHaveLength(1);
  });

  it('says that the file of a document is not in this copy', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    withFiles();
    await openRecord(record(FINDING).name);
    expect(list()[1]).toBe(`oneone.png · 7 B · ${E.archivoFalta}`);
  });

  it('says nothing of a file where the app can add none', async () => {
    await start(() => openRecord(record(FINDING).name));
    dialog([fake('one.png')]);
    await addFile();
    await submit();
    host = Object.assign(host, { files: undefined });
    await openRecord(record(FINDING).name);
    expect(list()[1]).toBe('oneone.png · 7 B');
  });

  it('brings what was not added into sight', async () => {
    const seen = vi.fn();
    (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView = function (this: HTMLElement) { seen(this.className); };
    try {
      await start(() => openRecord(record(FINDING).name));
      dialog([fake('run.exe')]);
      await addFile();
      expect(seen).toHaveBeenCalledWith('calidad-notas');
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('forgets the picked files when the person discards, even if the form stays up', async () => {
    const guard: { current: QualityRecordsGuard | null } = { current: null };
    await mount(qualityHotel(), { guard });
    withFiles();
    await openRecord(record(FINDING).name);
    dialog([fake('one.png'), fake('run.exe')]);
    await addFile();
    expect(list()).toHaveLength(2);
    // Whoever asked to leave does nothing that takes the form down.
    await act(async () => { guard.current!.mayLeave(() => {}); });
    await click(button(F.descartar));
    expect(form()).not.toBeNull();
    expect([list().length, notes()]).toEqual([1, []]);
  });

  it('shows each document with its file and size or its URL, and takes it off the record only', async () => {
    await mount();
    await elsewhere((now) => ({ ...now, catalog: now.catalog!.map((o) => (o.id === NIGHT_AUDIT ? { ...o, url: 'https://example.test/night' } : o)) }));
    await openRecord(record(FINDING).name);
    expect(list()[0]).toContain('https://example.test/night');
    const before = documents(host.document);
    await click(button(F.quitar(before.find((o) => o.id === NIGHT_AUDIT)!.name)));
    await submit();
    expect(record(FINDING).evidenceRefs ?? []).toEqual([]);
    expect(documents(host.document)).toEqual(before);
  });
});

describe('what the second look at #1305 found', () => {
  const panel = (): HTMLElement => box.querySelector<HTMLElement>('.calidad-estado > .calidad-panel')!;
  const ask = async (name: string): Promise<void> => { await click(button(`${name}…`)); };
  const confirm = async (): Promise<void> => { await click(panel().querySelector('.boton.primario')); };
  const halve = (input: Element): void => { Object.defineProperty(input, 'validity', { configurable: true, value: { badInput: true } }); };
  const DONE_ACTION = 'Photograph the printed form';
  const named = (name: string): QualityRecord => host.document.qualityRecords!.find((r) => r.name === name)!;
  /** Somebody else writes just before the next write of this form, which is the first to see it. */
  const meanwhile = (type: QualityRecord['type'], id: string, change: Parameters<typeof updateQualityRecord>[2]): void => {
    const original = host.change;
    (host as { change: typeof original }).change = async (operation) => {
      (host as { change: typeof original }).change = original;
      host.document = updateQualityRecord(host.document, { type, id }, change, { today: TODAY }).document;
      return original(operation);
    };
  };
  const withOpen = (): ProjectDocument =>
    createQualityRecord(qualityHotel(), 'quality-action', { name: 'Still open', kind: 'corrective', findingRefs: [FINDING, FINDING_KEYS] }, { today: TODAY }).document;
  const choose = async (at: number): Promise<void> => { await click([...panel().querySelectorAll('.calidad-salidas input')][at]); };

  it('half a date of the form that the panel hid is named, shown and reached', async () => {
    await mount();
    await openRecord(DONE_ACTION);
    const inForm = field('doneOn');
    await type(inForm, '');
    halve(inForm);
    await ask(C.acciones['quality-action'].verified);
    await click(panel().querySelector('[data-field="effective"] input'));
    await confirm();
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(host.before).toEqual([]);
    expect(panel().querySelector('.catalogo-error')!.textContent).toBe(F.fechaDelFormulario(F.doneOn, F.pistaFechaReal));
    expect(inForm.closest('.del-estado')!.classList.contains('a-la-vista')).toBe(true);
    expect(document.activeElement).toBe(inForm);
  });

  it('half a date does not stop Delete', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    halve(field('dueOn'));
    await click(button(C.borrar));
    await click(button(C.borrarSi));
    expect(host.document.qualityRecords!.some((r) => r.id === FINDING)).toBe(false);
  });

  it('a transition keeps what somebody else added to a list meanwhile', async () => {
    await mount();
    await openRecord(DONE_ACTION);
    await click(button(F.quitar(named('Identity not checked for late arrivals').name)));
    const theirs = host.document.qualityRecords!.find((r) => r.type === 'quality-finding' && r.id !== FINDING)!.id;
    meanwhile('quality-action', ACTION_DONE, { findingRefs: [...(named(DONE_ACTION).findingRefs as readonly string[]), theirs] });
    await ask(C.acciones['quality-action'].verified);
    await click(panel().querySelector('[data-field="effective"] input'));
    await confirm();
    expect(named(DONE_ACTION).state).toBe('verified');
    // Theirs stays, and what was removed here stays removed.
    expect(named(DONE_ACTION).findingRefs).toEqual([theirs]);
  });

  it('a save keeps what was added elsewhere and does not bring back what was removed here', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(F.quitar(host.document.catalog!.find((o) => o.id === NIGHT_AUDIT)!.name)));
    meanwhile('quality-finding', FINDING, { evidenceRefs: [NIGHT_AUDIT, PHOTO] });
    await submit();
    expect(named(FINDING_NAME).evidenceRefs).toEqual([PHOTO]);
  });

  it('what was removed here stays removed when the list changed elsewhere and was read again', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(F.quitar(host.document.catalog!.find((o) => o.id === NIGHT_AUDIT)!.name)));
    await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { evidenceRefs: [NIGHT_AUDIT, PHOTO] }, { today: TODAY }).document);
    await until(() => box.querySelector('[data-field="evidenceRefs"] li') !== null);
    await submit();
    expect(named(FINDING_NAME).evidenceRefs).toEqual([PHOTO]);
  });

  it('the panel says the day Mark done will write, and an action finished meanwhile is still unlinked', async () => {
    await mount(withOpen());
    await openRecord(FINDING_NAME);
    await ask(C.acciones['quality-finding'].closed);
    await choose(0);
    expect(panel().textContent).toContain(C.hechasEl(TODAY));
    await choose(1);
    expect(panel().textContent).not.toContain(C.hechasEl(TODAY));
    const open = named('Still open').id;
    meanwhile('quality-action', open, { state: 'done' });
    await confirm();
    expect(named('Still open').findingRefs).toEqual([FINDING_KEYS]);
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

describe('what the early QA of #1305 found', () => {
  const ask = async (to: string): Promise<HTMLButtonElement> => {
    const opener = button(`${(C.acciones['quality-finding'] as Record<string, string>)[to]}…`)!;
    await act(async () => { opener.focus(); opener.click(); });
    return opener;
  };
  const closedOn = (): HTMLInputElement => box.querySelector<HTMLInputElement>('.calidad-panel input[name="closedOn"]')!;

  it('an answer changed and put back asks nothing', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await ask('closed');
    const proposed = closedOn().value;
    await type(closedOn(), '2027-01-03');
    expect(hayFormularioPendiente()).toBe(true);
    await type(closedOn(), proposed);
    expect(hayFormularioPendiente()).toBe(false);
    await click(button(C.dejar));
    expect(box.querySelector('.calidad-confirmar')).toBeNull();
    expect(box.querySelector('.calidad-panel')).toBeNull();
  });

  it('"Keep as it is" and Escape give the focus back to the button that opened the panel', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    const closing = await ask('closed');
    await act(async () => { button(C.dejar)!.focus(); button(C.dejar)!.click(); });
    expect(document.activeElement).toBe(closing);
    const dismissing = await ask('dismissed');
    await press(document.activeElement!, 'Escape');
    expect(document.activeElement).toBe(dismissing);
  });

  it('a record deleted elsewhere while the focus is in what goes with it leaves the focus on the notice', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await act(async () => { button(C.borrar)!.focus(); });
    await elsewhere((now) => ({ ...now, qualityRecords: now.qualityRecords!.filter((r) => r.id !== FINDING) }));
    await until(() => box.textContent!.includes(F.borrado));
    expect(document.activeElement!.textContent).toBe(F.borrado);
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

describe('the same meaning of typed text in the panels of a record (#1305)', () => {
  it('half a date in the panel of a change of state is unsaved and asked about', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(`${C.acciones['quality-finding'].closed}…`));
    const date = box.querySelector<HTMLInputElement>('.calidad-panel input[name="closedOn"]')!;
    Object.defineProperty(date, 'validity', { value: { badInput: true } });
    await act(async () => { date.dispatchEvent(new KeyboardEvent('keyup', { key: '1', bubbles: true })); });
    expect(hayFormularioPendiente()).toBe(true);
    await click(button(F.cancelar));
    expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(F.pregunta);
  });

  it('the question before leaving goes once a change of state has saved what it asks about', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await type(field('description'), 'Mine');
    await click(button(F.cancelar));
    expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(F.pregunta);
    await click(button(`${C.acciones['quality-finding'].closed}…`));
    // Still unsaved while the change is only asked for.
    expect(box.querySelector('.calidad-confirmar')).not.toBeNull();
    await click(button(C.acciones['quality-finding'].closed));
    await until(() => record(FINDING).state === 'closed' && box.querySelector('.calidad-confirmar') === null);
    expect(record(FINDING).description).toBe('Mine');
    expect(document.activeElement).not.toBe(document.body);
    expect(hayFormularioPendiente()).toBe(false);
  });

  it('a delete question alone holds nothing typed; over typed text, leaving asks', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    expect(hayFormularioPendiente()).toBe(false);
    await click(button(C.conservar));
    await type(field('cause'), 'Mine');
    await click(button(C.borrar));
    expect(hayFormularioPendiente()).toBe(true);
    await click(button(F.cancelar));
    expect(box.querySelector('.calidad-confirmar')!.textContent).toContain(F.pregunta);
  });
});

describe('a change made elsewhere is said where the question is (#1306, from the QA of #1581)', () => {
  const note = (): HTMLElement | null => box.querySelector('.calidad-panel .calidad-cambiado');
  const theirs = async (text: string): Promise<void> => {
    await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { description: text }, { today: TODAY }).document);
    await until(() => note() !== null);
  };

  it('the first Delete after a change only shows the notice, and the next one deletes', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    expect(note()).toBeNull();
    await theirs('Theirs');
    expect([note()!.textContent, note()!.getAttribute('role')]).toEqual([F.cambiado, 'alert']);
    await click(button(C.borrarSi));
    expect(record(FINDING)).toBeDefined();
    expect(document.activeElement).toBe(note());
    // A further change stops the next press again.
    await theirs('Theirs again');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    await click(button(C.borrarSi));
    expect(record(FINDING)).toBeDefined();
    await click(button(C.borrarSi));
    await until(() => host.document.qualityRecords!.every((r) => r.id !== FINDING));
  });

  it('a further change with the focus on the notice leaves it on the new notice', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    await theirs('Theirs');
    await click(button(C.borrarSi));
    const first = note()!;
    expect(document.activeElement).toBe(first);
    await theirs('Theirs again');
    await until(() => note() !== first);
    await until(() => document.activeElement === note());
    await click(button(C.borrarSi));
    expect(record(FINDING)).toBeDefined();
  });

  it('a change made before the question was opened is said in it, and stops the first Delete too', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await elsewhere((now) => updateQualityRecord(now, { type: 'quality-finding', id: FINDING }, { description: 'Theirs' }, { today: TODAY }).document);
    await until(() => box.textContent!.includes(F.cambiado));
    await click(button(C.borrar));
    await click(button(C.borrarSi));
    expect(record(FINDING)).toBeDefined();
  });

  it('a change after one of this form own writes stops Delete again', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(C.borrar));
    await theirs('Theirs');
    await click(button(C.borrarSi));
    await click(button(C.conservar));
    await click(button(`${C.acciones['quality-finding'].dismissed}…`));
    await click(button(C.acciones['quality-finding'].dismissed));
    await until(() => record(FINDING).state === 'dismissed' && !box.textContent!.includes(F.cambiado));
    await click(button(C.borrar));
    await theirs('Theirs again');
    await click(button(C.borrarSi));
    expect(record(FINDING)).toBeDefined();
  });

  it('the panel of a change of state says it too', async () => {
    await mount();
    await openRecord(FINDING_NAME);
    await click(button(`${C.acciones['quality-finding'].closed}…`));
    await theirs('Theirs');
    expect(note()!.textContent).toBe(F.cambiado);
  });
});
