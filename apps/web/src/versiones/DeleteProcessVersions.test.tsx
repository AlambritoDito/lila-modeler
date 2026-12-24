// @vitest-environment jsdom
import {
  deleteProcessVersions, detachProcess, processesOf, withProcesses, type ProjectDocument, type VersionCard,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { DeleteProcessVersions, processVersionIds } from './DeleteProcessVersions';

const [load] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<{ readonly document: ProjectDocument; readonly cards: readonly VersionCard[] }> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
const BILLING_2026 = 'version-9p3x5t1r7b2d';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let project: ProjectDocument;
let root: Root;

beforeAll(async () => {
  const hotel = await (await load!()).versionsHotel();
  project = { ...hotel.document, versions: hotel.cards };
});
beforeEach(() => {
  setLocale('en');
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.querySelector('#root')!);
});
afterEach(() => { act(() => root.unmount()); });

const idOf = (name: string): string => processesOf(project).find((p) => p.name === name)!.id!;
const box = (): HTMLInputElement => document.querySelector('input')!;
function show(count: number): void {
  function Host(): React.JSX.Element {
    const [checked, setChecked] = useState(false);
    return <DeleteProcessVersions count={count} checked={checked} onChange={setChecked} />;
  }
  act(() => root.render(<Host />));
}

describe('the versions in the confirmation of deleting a process', () => {
  it('says 1 version, with the box not ticked', () => {
    show(processVersionIds(project, idOf('Billing')).length);
    expect(document.body.textContent).toContain('This process has 1 version.');
    expect(box().checked).toBe(false);
    expect(document.body.textContent).toContain('It stays in the file, under "Versions of deleted processes".');
    expect(document.body.textContent).not.toContain('This cannot be undone.');
    act(() => box().click());
    expect(document.body.textContent).toContain('Released versions are deleted too. This cannot be undone.');
    expect(document.body.textContent).toContain('restoring a recovery copy brings it back.');
  });

  it('says n versions, in Spanish too', () => {
    show(processVersionIds(project, idOf('Check-in')).length);
    expect(document.body.textContent).toContain('This process has 2 versions.');
    expect(document.body.textContent).toContain('Delete its 2 versions too');
    act(() => root.unmount());
    root = createRoot(document.querySelector('#root')!);
    setLocale('es');
    show(2);
    expect(document.body.textContent).toContain('Este proceso tiene 2 versiones.');
    expect(document.body.textContent).toContain('Eliminar también sus 2 versiones');
    expect(document.body.textContent).toContain('Se quedan en el archivo, en «Versiones de procesos eliminados».');
  });

  it('says nothing for a process without versions, or without an id', () => {
    expect(processVersionIds(project, undefined)).toEqual([]);
    show(0);
    expect(document.querySelector('#root')!.textContent).toBe('');
  });

  // What the app does with the answer, with the engine's operations (the wiring of #1238).
  it('keeps them unless asked, and asked deletes them, released ones included, and no other', () => {
    const billing = idOf('Billing');
    const rest = processesOf(project).filter((p) => p.id !== billing);
    const without = withProcesses(detachProcess(project, billing).document, rest, { repository: true });
    expect(processVersionIds(without, billing)).toEqual([BILLING_2026]);
    const gone = deleteProcessVersions(without, billing);
    expect(gone.deleted).toEqual([BILLING_2026]);
    expect(gone.document.versions!.map((c) => c.id)).not.toContain(BILLING_2026);
    expect(gone.document.versions).toHaveLength(3);
    expect(processesOf(gone.document)).toEqual(processesOf(without));
  });
});
