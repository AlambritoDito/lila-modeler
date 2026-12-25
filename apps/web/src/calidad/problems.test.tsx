// @vitest-environment jsdom
/** The warnings of quality records for the problem list of the app (#1303, RM-10 § 9.1), over the Hotel of #1291. */
import type { ProjectDocument, QualityRecord } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { entryOf, QUALITY_RECORDS, qualityHotel } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { setLocale } from '../i18n';
import { problemasPorElemento } from '../ValidationMarkers';
import { memoryQualityHost } from './fixture';
import { qualityProblems, useQualityProblems } from './problems';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const read = async (): Promise<null> => null;
const first = QUALITY_RECORDS.find((r) => r.type === 'quality-finding')!;
/** One finding that names a role the repository does not have, long overdue. */
const BROKEN: ProjectDocument = { ...qualityHotel(), qualityRecords: [{ ...first, ownerRef: 'role-gone', dueOn: '2000-01-01', about: [] } as QualityRecord] };
const FILE = entryOf('quality-finding', first.id);

describe('qualityProblems', () => {
  it.each([['en', 'which is not in the repository'], ['es', 'no está']] as const)('gives the warnings of the engine as warnings on the record file (%s)', async (locale, words) => {
    const problems = await qualityProblems(BROKEN, read, locale);
    expect(problems.map((p) => [p.ruta, p.severidad, p.codigo])).toEqual([[FILE, 'warning', 'W-REGISTRO-AUSENTE']]);
    expect(problems[0]!.mensaje).toContain('role/role-gone');
    expect(problems[0]!.mensaje).toContain(words);
    // The chips count it and no shape is marked.
    expect(problemasPorElemento(problems)).toMatchObject({ errores: 0, avisos: 1, primero: null });
    expect(problemasPorElemento(problems).marcadores.size).toBe(0);
  });

  it('says nothing while the records are off, and reads nothing', async () => {
    const off: ProjectDocument = { ...BROKEN, quality: { formatVersion: 1, enabled: false } };
    expect(await qualityProblems(off, () => Promise.reject(new Error('read')), 'en')).toEqual([]);
  });

  it('says nothing about dates that are past', async () => {
    const problems = await qualityProblems(qualityHotel(), read, 'en');
    expect(problems.filter((p) => /overdue/i.test(p.mensaje))).toEqual([]);
  });
});

it('the hook follows the revisions of the host', async () => {
  setLocale('en');
  const host = memoryQualityHost(BROKEN, read);
  let given: readonly unknown[] = [];
  const Probe = ({ revision }: { revision: number }): null => { given = useQualityProblems({ ...host, revision, current: host.current }); return null; };
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Probe revision={1} />); });
  for (let turns = 0; given.length === 0 && turns < 100; turns++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(given).toHaveLength(1);
  host.document = { ...BROKEN, quality: { formatVersion: 1, enabled: false } };
  await act(async () => { root.render(<Probe revision={2} />); });
  for (let turns = 0; given.length === 1 && turns < 100; turns++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(given).toHaveLength(0);
  act(() => root.unmount());
});

it('the hook computes again when records, catalog, versions or the ids of a diagram change, not on a move (#1303)', async () => {
  setLocale('en');
  const about = { ...first, ownerRef: 'role-gone', about: [{ process: BROKEN.process!.id!, element: 'Task_gone' }] } as QualityRecord;
  const start: ProjectDocument = { ...BROKEN, qualityRecords: [about] };
  const host = memoryQualityHost(start, read);
  let given: readonly unknown[] = [];
  const Probe = ({ revision }: { revision: number }): null => { given = useQualityProblems({ ...host, revision, current: host.current }); return null; };
  const root = createRoot(document.createElement('div'));
  let revision = 0;
  const show = async (next: ProjectDocument): Promise<readonly unknown[]> => {
    host.document = next;
    await act(async () => { root.render(<Probe revision={++revision} />); });
    for (let turns = 0; turns < 20; turns++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    return given;
  };
  const xml = (from: (text: string) => string, of: ProjectDocument = start): ProjectDocument => ({ ...of, model: { ...of.model, xml: from(of.model.xml) } });
  const before = await show(start);
  expect(before).toHaveLength(2);
  expect(await show(xml((text) => text.replace(/ x="(\d+)"/, (_, x) => ` x="${Number(x) + 10}"`)))).toBe(before);
  const added = await show(xml((text) => text.replace('</bpmn:process>', '<bpmn:task id="Task_gone" /></bpmn:process>')));
  expect(added).toHaveLength(1);
  expect(await show({ ...start, catalog: [...start.catalog!, { type: 'role', id: 'role-gone', name: 'Back', revision: 1 }] })).toHaveLength(1);
  expect(await show({ ...start, qualityRecords: [] })).toHaveLength(0);
  act(() => root.unmount());
});
