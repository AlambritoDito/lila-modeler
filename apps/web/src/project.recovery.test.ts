// #1234: what the desktop does with its recovery copy and saved versions (RM-09 § 2.5).
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { asVersion3, createVersion, encodeLila, readVersion, versionFileReader, type ProjectDocument } from '@lila-modeler/engine/project';
import { conservadasDe, encodeProject, readRecovery } from './project';

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="P"/></bpmn:definitions>';
const none = versionFileReader({ entries: {} });

/** A project with a saved version (its files only on disk) and one made since, not saved. */
async function session(): Promise<{ document: ProjectDocument; saved: string; made: string }> {
  const draft = asVersion3({
    version: 1, id: 'p1', name: 'Hotel', model: { id: 'P', name: 'model.bpmn', xml: XML, revision: 0 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS' } }, scenarioRevisions: {}, runs: [],
  });
  const process = draft.process!.id!;
  const first = await createVersion(draft, none, process, { name: '1.0', createdAt: '2026-12-02T09:30:00.000Z' });
  const changed = { ...first.document, scenarios: { 'as-is.scenario.json': { version: 1, name: 'Café' } } };
  const second = await createVersion(changed, none, process, { name: '2.0', createdAt: '2026-12-03T09:30:00.000Z' });
  const { [first.id]: _written, ...versionContents } = second.document.versionContents!;
  return { document: { ...second.document, versionContents }, saved: first.id, made: second.id };
}

describe('readRecovery', () => {
  it('gives the versions no save had written back to versionContents, and takes the cards the copy lacks', async () => {
    const { document, saved, made } = await session();
    const lacked = document.versions!.find((card) => card.id === saved)!;
    const copy = encodeLila({ ...document, versions: document.versions!.filter((card) => card !== lacked) });

    const restored = readRecovery(copy, [lacked]);
    expect(restored.versions!.map((card) => card.id)).toEqual([saved, made].sort());
    expect(restored.versionContents).toEqual(document.versionContents);
    // They are in the document only, not also kept beside it.
    expect(Object.keys(conservadasDe(restored.id)?.entries ?? {}).filter((name) => name.startsWith('records/'))).toEqual([]);
    expect((await readVersion(restored, none, made)).integrity).toBe('ok');
    expect((await readVersion(restored, none, saved)).integrity).toBe('missing');
    // The next autosave holds them byte for byte.
    const again = unzipSync(encodeProject(restored));
    for (const [name, bytes] of Object.entries(unzipSync(copy))) {
      if (name.startsWith(`records/process-version/${made}`)) expect(again[name], name).toEqual(bytes);
    }
  });

  it('a copy without versions is read as before', async () => {
    const copy = encodeLila({ version: 1, id: 'p2', name: 'Plain', model: { id: 'P', name: 'model.bpmn', xml: XML, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] });
    const restored = readRecovery(copy);
    expect(restored).not.toHaveProperty('versionContents');
    expect(restored).not.toHaveProperty('versions');
    expect(encodeProject(restored)).toEqual(copy);
  });
});
