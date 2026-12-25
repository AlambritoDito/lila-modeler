// @vitest-environment jsdom
import {
  createCatalogObject, processesOf, withProcesses, type CatalogObject, type ProjectDocument, type ReadVersionFile, type VersionCard,
} from '@lila-modeler/engine/project';
import { annotateElement } from '@lila-modeler/engine/bpmn';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogPanel } from '../CatalogPanel';
import { attemptDelete, versionsStatement } from '../catalogDelete';
import { setLocale } from '../i18n';
import { anyVersion, type ObjectVersionsSource } from './ObjectVersions';

const [load] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<VersionsHotel> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
interface VersionsHotel {
  readonly document: ProjectDocument;
  readonly cards: readonly VersionCard[];
  readonly files: Readonly<Record<string, string>>;
}
const PROPERTY_SYSTEM = 'system-h0pms00000a1';
const ARCHIVED = 'constructor';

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
vi.setConfig({ testTimeout: 30_000 });

async function until(check: () => void): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    await act(() => new Promise<void>((done) => { setTimeout(done, 5); }));
    try { check(); return; } catch (error) { if (Date.now() > end) throw error; }
  }
}

const project = (): ProjectDocument => ({ ...hotel.document, versions: hotel.cards });
const page = (): string => document.body.textContent!;
const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!;
const click = (element: HTMLElement): void => { act(() => { element.focus(); element.click(); }); };
const objectNamed = (d: ProjectDocument, name: string): CatalogObject => d.catalog!.find((o) => o.name === name)!;

interface Shown { document: () => ProjectDocument; change: (next: ProjectDocument) => void; deletes: () => number }

/** The panel over a document, deleting as the app does; `versions` is the source it reads them from. */
async function show(initial: ProjectDocument, select: string, reader: ReadVersionFile = read, versions = true): Promise<Shown> {
  let now = initial;
  let set!: (next: ProjectDocument) => void;
  let deletes = 0;
  const source: ObjectVersionsSource = { current: async () => ({ document: now, onCanvas: '' }), read: reader, any: () => anyVersion(now), opening: () => 0 };
  function App(): React.JSX.Element {
    const [doc, setDoc] = useState(initial);
    set = (next) => { now = next; setDoc(next); };
    return <CatalogPanel
      catalogo={{ objetos: doc.catalog ?? [], conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable"
      procesos={[]}
      actualizar={async () => null}
      eliminar={async (objeto, como, visto) => {
        const made = await attemptDelete(now, objeto, como, visto);
        if (made.state !== 'deleted') return made;
        deletes += 1;
        set(made.result.document);
        return 'deleted';
      }}
      versiones={versions ? source : undefined}
      objeto={select}
      puedeDeshacer={false}
      onDeshacer={() => {}}
      onIr={() => {}}
      onCerrar={() => {}}
    />;
  }
  act(() => root.render(<App />));
  return { document: () => now, change: (next) => act(() => set(next)), deletes: () => deletes };
}
const exists = (shown: Shown, id: string): boolean => shown.document().catalog!.some((o) => o.id === id);
const press = (name: string): void => click(button(`Delete ${name}`));
const APPEARS = '"Property system" appears in 1 version. It will show there as unresolved.';
const confirmButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.catalogo-en-uso .acciones button:not(:last-child)')!;

describe('versionsStatement', () => {
  it('counts versions, not uses, and apart those it cannot read', async () => {
    const d = project();
    // Named three times in the frozen model of each version of Check-in.
    expect(await versionsStatement(d, read, objectNamed(d, 'Receptionist'))).toEqual({ versions: 2, unreadable: 0 });
    const system = objectNamed(d, 'Property system');
    expect(await versionsStatement(d, read, system)).toEqual({ versions: 1, unreadable: 0 });
    const lost: ReadVersionFile = async (id, name) => (id === ARCHIVED ? null : read(id, name));
    expect(await versionsStatement(d, lost, system)).toEqual({ versions: 0, unreadable: 1 });
    expect(await versionsStatement(d, read, { type: 'system', id: '__proto__' })).toBeNull();
  });
});

describe('deleting a catalog object that versions use', () => {
  it('says in how many versions it appears, goes on, and says it again', async () => {
    const shown = await show(project(), `system/${PROPERTY_SYSTEM}`);
    press('Property system');
    await until(() => expect(page()).toContain(APPEARS));
    expect(shown.deletes()).toBe(0);
    expect(document.activeElement).toBe(button('Cancel'));
    click(confirmButton());
    await until(() => expect(exists(shown, PROPERTY_SYSTEM)).toBe(false));
    await until(() => expect(page()).toContain('"Property system" deleted. It appears in 1 version, where it shows as unresolved.'));
    expect(shown.deletes()).toBe(1);
    expect(shown.document().versions).toEqual(hotel.cards);
  });

  it('asks too when the object was edited while the project was being read', async () => {
    const d = project();
    const edited = { ...d, catalog: d.catalog!.map((o) => (o.id === PROPERTY_SYSTEM ? { ...o, revision: o.revision + 1 } : o)) };
    const eliminar = vi.fn();
    act(() => root.render(<CatalogPanel
      catalogo={{ objetos: d.catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current: async () => ({ document: edited, onCanvas: '' }), read, any: () => true, opening: () => 0 }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    press('Property system');
    await until(() => expect(page()).toContain(APPEARS));
    expect(document.activeElement).toBe(button('Cancel'));
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('says how many record files could not be read in the question it asks on its own (#1308)', async () => {
    const shown = await show({ ...project(), problems: [{ file: 'records/quality-audit/broken.json', message: 'x' }] }, `system/${PROPERTY_SYSTEM}`);
    press('Property system');
    await until(() => { expect(page()).toContain(APPEARS); });
    expect(page()).toContain('1 file of quality records could not be read and may name it.');
    expect(shown.deletes()).toBe(0);
  });

  it('deletes without a question what no version uses, as before', async () => {
    const made = await createCatalogObject(project(), { type: 'system', name: 'Spare' });
    const shown = await show(made.document, `system/${made.object.id}`);
    press('Spare');
    await until(() => expect(exists(shown, made.object.id)).toBe(false));
    expect(page()).not.toContain('version');
  });

  it('is as before without a source', async () => {
    const shown = await show(project(), `system/${PROPERTY_SYSTEM}`, read, false);
    press('Property system');
    await until(() => expect(exists(shown, PROPERTY_SYSTEM)).toBe(false));
    expect(page()).not.toContain('version');
  });

  it('counts a version it cannot read apart, in words, for an object with the id `constructor`', async () => {
    const d = project();
    const odd = { ...d, catalog: [...d.catalog!, { type: 'system', id: 'constructor', name: 'Odd', revision: 1 }] };
    const lost: ReadVersionFile = async (id, name) => (id === ARCHIVED ? null : read(id, name));
    const shown = await show(odd, 'system/constructor', lost);
    press('Odd');
    await until(() => expect(page()).toContain('1 version could not be read; it may be used there too.'));
    expect(page()).not.toContain('appears in');
    click(confirmButton());
    await until(() => expect(exists(shown, 'constructor')).toBe(false));
  });

  it('cancels while it reads, and deletes nothing when the answer arrives', async () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    let reads = 0;
    const slow: ReadVersionFile = async (id, name) => { reads += 1; await wait; return read(id, name); };
    const made = await createCatalogObject(project(), { type: 'system', name: 'Spare' });
    const shown = await show(made.document, `system/${made.object.id}`, slow);
    press('Spare');
    await until(() => expect(reads).toBe(1));
    expect(page()).toContain('Reading the saved versions…');
    // A second press while it reads starts no other read.
    press('Spare');
    await until(() => {});
    expect(reads).toBe(1);
    click(button('Cancel'));
    expect(page()).not.toContain('Reading the saved versions…');
    expect(document.activeElement).toBe(button('Delete Spare'));
    await act(async () => { release(); });
    await until(() => {});
    expect(shown.deletes()).toBe(0);
    // Cancelled, the versions that were left are not read.
    expect(reads).toBe(1);
  });

  it('drops the answer for an object that is no longer the one shown', async () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    const slow: ReadVersionFile = async (id, name) => { await wait; return read(id, name); };
    // One version of one file: nothing is left to read, so only what is on screen stops the delete.
    const made = await createCatalogObject({ ...project(), versions: hotel.cards.filter((c) => c.files.length === 1).slice(0, 1) }, { type: 'system', name: 'Spare' });
    const shown = await show(made.document, `system/${made.object.id}`, slow);
    press('Spare');
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    click([...document.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.includes('Property system'))!);
    await act(async () => { release(); });
    await until(() => {});
    expect(page()).not.toContain('Reading the saved versions…');
    expect(shown.deletes()).toBe(0);
  });

  it('asks again when the versions changed between the question and the answer', async () => {
    const shown = await show(project(), `system/${PROPERTY_SYSTEM}`);
    press('Property system');
    await until(() => expect(page()).toContain(APPEARS));
    shown.change({ ...shown.document(), versions: hotel.cards.filter((c) => c.id !== ARCHIVED) });
    click(confirmButton());
    await until(() => expect(page()).toContain('The project changed while this was open. Nothing was deleted.'));
    expect(page()).not.toContain('appears in');
    expect(shown.deletes()).toBe(0);
    click(confirmButton());
    await until(() => expect(exists(shown, PROPERTY_SYSTEM)).toBe(false));
  });

  it('says it above the refusal of an object a working draft uses, and reads once', async () => {
    const d = project();
    // The released version and the working draft of Check-in name the same roles.
    const roles = d.catalog!.filter((o) => o.type === 'role');
    let used: CatalogObject | undefined;
    for (const role of roles) {
      const made = await attemptDelete(d, role);
      if (made.state === 'asked' && await versionsStatement(d, read, role) !== null) { used = role; break; }
    }
    let reads = 0;
    const shown = await show(d, `role/${used!.id}`, async (id, name) => { reads += 1; return read(id, name); });
    press(used!.name);
    await until(() => expect(page()).toContain('Remove references and delete'));
    await until(() => expect(page()).toContain(`"${used!.name}" appears in`));
    const first = reads;
    click(button('Remove references and delete'));
    await until(() => expect(exists(shown, used!.id)).toBe(false));
    expect(reads).toBe(first);
    expect(page()).toContain(`"${used!.name}" deleted. It appears in`);
  });

  /** A reader that waits to be let through; `true` while `hold` is on. */
  function gated(): { reader: ReadVersionFile; hold: () => void; release: () => Promise<void> } {
    let wait: Promise<void> | null = null;
    let open = (): void => {};
    return {
      reader: async (id, name) => { await wait; return read(id, name); },
      hold: () => { wait = new Promise<void>((done) => { open = done; }); },
      release: async () => { await act(async () => { open(); }); await until(() => expect(page()).not.toContain('Reading the saved versions…')); await until(() => {}); },
    };
  }
  const REMOVE = 'Remove references and delete';
  const cancels = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.catalogo-detalle button')].filter((b) => b.textContent === 'Cancel');
  /** The panel's question about Receptionist, with what is said of its versions; then another version goes. */
  async function inUse(): Promise<Shown & ReturnType<typeof gated> & { id: string }> {
    const gate = gated();
    const d = project();
    const id = objectNamed(d, 'Receptionist').id;
    const shown = await show(d, `role/${id}`, gate.reader);
    press('Receptionist');
    await until(() => expect(page()).toContain('"Receptionist" appears in 2 versions.'));
    await until(() => expect(button(REMOVE)).toBeDefined());
    return { ...shown, ...gate, id };
  }
  /** Changes the cards, so that the next press reads again, and keeps it waiting. */
  function again(shown: Awaited<ReturnType<typeof inUse>>, keep: (card: VersionCard) => boolean = (c) => c.files.length > 1): void {
    shown.change({ ...shown.document(), versions: hotel.cards.filter(keep) });
    shown.hold();
  }
  const pick = async (name: string): Promise<void> => {
    const input = document.querySelector<HTMLInputElement>('.catalogo-en-uso input')!;
    act(() => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await until(() => expect(input.value).toBe(name));
  };
  const BILLING_ONLY = (c: VersionCard): boolean => c.name !== 'Billing 2026';

  it('keeps one Cancel while it reads for an answer, and that Cancel stops the delete', async () => {
    const shown = await inUse();
    again(shown, BILLING_ONLY);
    click(button(REMOVE));
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    expect(cancels()).toHaveLength(1);
    click(cancels()[0]!);
    await shown.release();
    expect(shown.deletes()).toBe(0);
    expect(exists(shown, shown.id)).toBe(true);
    expect(button(REMOVE)).toBeUndefined();
  });

  it('stops when the replacement is changed while it reads, and then replaces with what is on screen', async () => {
    const shown = await inUse();
    await pick('Auditor');
    again(shown, BILLING_ONLY);
    click(button('Replace and delete'));
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    await pick('Billing clerk');
    await shown.release();
    expect(shown.deletes()).toBe(0);
    click(button('Replace and delete'));
    await until(() => expect(exists(shown, shown.id)).toBe(false));
    const xml = processesOf(shown.document())[0]!.model.xml;
    expect(xml).toContain(objectNamed(shown.document(), 'Billing clerk').id);
    expect(xml).not.toContain(objectNamed(shown.document(), 'Auditor').id);
    await until(() => expect(page()).toContain('"Receptionist" deleted. It appears in 2 versions'));
  });

  it('says after the delete the number of the turn that ran', async () => {
    const shown = await inUse();
    // Same cards for what is said, other cards in the project: it reads again and goes on.
    shown.change({ ...shown.document(), versions: hotel.cards.filter(BILLING_ONLY) });
    click(button(REMOVE));
    await until(() => expect(exists(shown, shown.id)).toBe(false));
    expect(page()).toContain('"Receptionist" deleted. It appears in 2 versions');
  });

  it('runs the last button pressed while it reads', async () => {
    const shown = await inUse();
    await pick('Auditor');
    again(shown, BILLING_ONLY);
    click(button('Replace and delete'));
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    click(button(REMOVE));
    await shown.release();
    await until(() => expect(exists(shown, shown.id)).toBe(false));
    expect(shown.deletes()).toBe(1);
    expect(processesOf(shown.document())[0]!.model.xml).not.toContain(objectNamed(shown.document(), 'Auditor').id);
  });

  it('stops when the same object is chosen again while the first press waits for the project', async () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    const d = project();
    const eliminar = vi.fn();
    act(() => root.render(<CatalogPanel
      catalogo={{ objetos: d.catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current: async () => { await wait; return { document: d, onCanvas: '' }; }, read, any: () => true, opening: () => 0 }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    press('Property system');
    const row = (name: string): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.includes(name))!;
    click(row('Auditor'));
    click(row('Property system'));
    await act(async () => { release(); });
    await until(() => {});
    expect(page()).not.toContain('appears in');
    expect(eliminar).not.toHaveBeenCalled();
  });

  it.each(['a version that uses it', 'another name'])('asks when the file read again meanwhile brings %s', async (brought) => {
    // Used by a version; before the reload the project has only the ones that do not name it.
    const all = project();
    const system = objectNamed(all, 'Property system');
    const without: VersionCard[] = [];
    for (const card of all.versions!) if (await versionsStatement({ ...all, versions: [card] }, read, system) === null) without.push(card);
    expect(without.length).toBeGreaterThan(0);
    let release!: () => void;
    const wait = new Promise<void>((done) => { release = done; });
    const shown = await show({ ...all, versions: without }, `system/${PROPERTY_SYSTEM}`, async (id, name) => { await wait; return read(id, name); });
    press('Property system');
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    shown.change(brought === 'another name'
      ? { ...shown.document(), catalog: all.catalog!.map((o) => (o === system ? { ...o, name: 'Renamed outside', revision: o.revision + 1 } : o)) }
      : { ...shown.document(), versions: all.versions! });
    release();
    await until(() => expect(page()).not.toContain('Reading the saved versions…'));
    expect(shown.deletes()).toBe(0);
    expect(page()).toContain(brought === 'another name' ? 'The project changed while this was open. Nothing was deleted.' : APPEARS);
    click(confirmButton());
    await until(() => expect(shown.deletes()).toBe(1));
    expect(exists(shown, PROPERTY_SYSTEM)).toBe(false);
  });

  it('does and says nothing in another project opened under it, a copy with the same ids included', async () => {
    let opened = 0;
    let release!: () => void;
    let wait = new Promise<void>((done) => { release = done; });
    const { document: d, object: unused } = createCatalogObject(project(), { type: 'system', name: 'Spare' });
    const eliminar = vi.fn();
    const render = (): void => act(() => root.render(<CatalogPanel
      catalogo={{ objetos: d.catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current: async () => ({ document: d, onCanvas: '' }), read: async (id, name) => { await wait; return read(id, name); }, any: () => true, opening: () => opened }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    render();
    const row = [...document.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.includes(unused.name))!;
    click(row);
    press(unused.name);
    await until(() => expect(page()).toContain('Reading the saved versions…'));
    // The other project is there before it is rendered.
    opened = 1;
    release();
    await act(() => new Promise<void>((done) => { setTimeout(done, 200); }));
    expect(eliminar).not.toHaveBeenCalled();
    render();
    expect(page()).not.toContain('Reading the saved versions…');

    // Nor does a question already asked stay.
    click([...document.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.textContent!.includes('Property system'))!);
    wait = Promise.resolve();
    press('Property system');
    await until(() => expect(page()).toContain(APPEARS));
    opened = 2;
    render();
    expect(page()).not.toContain('appears in');
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('shows what was read before the first answer to the panel, and deletes on the next press', async () => {
    const d = { ...project(), versions: [] };
    const id = objectNamed(d, 'Receptionist').id;
    const shown = await show(d, `role/${id}`);
    press('Receptionist');
    await until(() => expect(button(REMOVE)).toBeDefined());
    shown.change({ ...shown.document(), versions: hotel.cards });
    click(button(REMOVE));
    await until(() => expect(page()).toContain('"Receptionist" appears in 2 versions.'));
    expect(page()).toContain('Nothing was deleted.');
    expect(exists(shown, id)).toBe(true);
    click(button(REMOVE));
    await until(() => expect(exists(shown, id)).toBe(false));
  });

  it('asks the panel\'s question when the object is now used in a draft too and the versions changed', async () => {
    const shown = await show(project(), `system/${PROPERTY_SYSTEM}`);
    press('Property system');
    await until(() => expect(page()).toContain(APPEARS));
    const [checkIn, ...others] = processesOf(shown.document());
    const used = await annotateElement(checkIn!.model.xml, 'Task_Verify', { refs: { systemRef: [PROPERTY_SYSTEM] } });
    shown.change({
      ...withProcesses(shown.document(), [{ ...checkIn!, model: { ...checkIn!.model, xml: used } }, ...others], { repository: true }),
      versions: hotel.cards.filter((c) => c.id !== ARCHIVED),
    });
    click(confirmButton());
    await until(() => expect(button(REMOVE)).toBeDefined());
    expect(page()).toContain('The project changed while this was open. Nothing was deleted.');
    expect(shown.deletes()).toBe(0);
  });

  it('does not wait for the project when it has no versions', async () => {
    const d = { ...project(), versions: [] };
    const eliminar = vi.fn(async () => 'deleted' as const);
    const current = vi.fn(async (): Promise<never> => { throw new Error('The canvas is busy.'); });
    act(() => root.render(<CatalogPanel
      catalogo={{ objetos: d.catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current, read, any: () => anyVersion(d), opening: () => 0 }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    press('Property system');
    // At once, as before.
    expect(eliminar).toHaveBeenCalledTimes(1);
    expect(current).not.toHaveBeenCalled();
    await until(() => {});
  });

  it('says why when the versions cannot be read, and deletes nothing', async () => {
    const eliminar = vi.fn();
    act(() => root.render(<CatalogPanel
      catalogo={{ objetos: project().catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current: async () => { throw new Error('The canvas is busy.'); }, read, any: () => true, opening: () => 0 }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    press('Property system');
    await until(() => expect(page()).toContain('It could not be checked which saved versions use it, and nothing was deleted. The canvas is busy.'));
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await show(project(), `system/${PROPERTY_SYSTEM}`);
    click(button('Eliminar Property system'));
    await until(() => expect(page()).toContain('«Property system» aparece en 1 versión. Ahí se verá sin resolver.'));
  });

});
