// @vitest-environment jsdom
import {
  createCatalogObject, type CatalogObject, type ProjectDocument, type ReadVersionFile, type VersionCard,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogPanel } from '../CatalogPanel';
import { attemptDelete, versionsStatement } from '../catalogDelete';
import { setLocale } from '../i18n';
import type { VersionsHost } from './host';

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
  const source: Pick<VersionsHost, 'current' | 'read'> = { current: async () => ({ document: now, onCanvas: '' }), read: reader };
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

  it('reads nothing in a project without versions', async () => {
    const shown = await show({ ...project(), versions: [] }, `system/${PROPERTY_SYSTEM}`, async () => { throw new Error('nothing to read'); });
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
    await until(() => expect(page()).toContain('The versions changed while this was open. Nothing was deleted.'));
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

  it('says why when the versions cannot be read, and deletes nothing', async () => {
    const eliminar = vi.fn();
    act(() => root.render(<CatalogPanel
      catalogo={{ objetos: project().catalog!, conCatalogo: true, crear: async () => null, adoptar: async () => null }}
      indice="unavailable" procesos={[]} actualizar={async () => null} eliminar={eliminar}
      versiones={{ current: async () => { throw new Error('The canvas is busy.'); }, read }}
      objeto={`system/${PROPERTY_SYSTEM}`} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={() => {}} />));
    press('Property system');
    await until(() => expect(page()).toContain('The versions could not be read, and nothing was deleted. The canvas is busy.'));
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await show(project(), `system/${PROPERTY_SYSTEM}`);
    click(button('Eliminar Property system'));
    await until(() => expect(page()).toContain('«Property system» aparece en 1 versión. Ahí se verá sin resolver.'));
  });

});
