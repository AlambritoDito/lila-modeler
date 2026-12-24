/** Where the saved versions use a catalog object (#1226, RM-09 § 3.4), over the versions Hotel. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeLilaArchive, versionFileReader, versionUses, type ProjectDocument, type ReadVersionFile, type VersionCard,
} from '../../src/project/index.js';
import { ARCHIVED, BILLING_2026, cardEntry, GONE, PROPERTY_SYSTEM, RELEASED, versionsHotel, versionsHotelLila } from './fixtures/versions-hotel.js';

const hotel = await versionsHotel();
const { document: HOTEL, preserved } = decodeLilaArchive(await versionsHotelLila());
const read = versionFileReader(preserved);
const PROCESS = HOTEL.process!.id!;
const RECEPTIONIST = { type: 'role', id: 'role-h5rc9p4t1n6s' };
const SYSTEM = { type: 'system', id: PROPERTY_SYSTEM };

/** One version per model, each with the digest of its text, as texts not saved yet. */
function withModels(models: readonly string[]): ProjectDocument {
  const card = hotel.cards.find((c) => c.id === RELEASED)!;
  const versions = models.map((text, i): VersionCard => ({
    ...card,
    id: `version-x${String(i).padStart(11, '0')}`,
    files: [{ name: 'model.bpmn', size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }],
  }));
  return { ...HOTEL, versions, versionContents: Object.fromEntries(versions.map((v, i) => [v.id, { model: models[i]!, scenarios: {} }])) };
}

const bpmn = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="t">
  <bpmn:process id="P">${body}</bpmn:process>
</bpmn:definitions>
`;
const task = (id: string, refs: string): string => `<bpmn:task id="${id}"><bpmn:extensionElements>${refs}</bpmn:extensionElements></bpmn:task>`;
const none: ReadVersionFile = async () => null;

describe('versionUses', () => {
  it('lists the uses of an object in the frozen models, and changes nothing', async () => {
    const before = structuredClone(HOTEL);
    const use = (version: string, element: string) => ({ version, process: PROCESS, element, relation: 'responsibility:R' });
    expect(await versionUses(HOTEL, read, RECEPTIONIST)).toEqual({
      uses: [use(ARCHIVED, 'Task_Greet'), use(ARCHIVED, 'Task_Verify'), use(RELEASED, 'Task_Greet'), use(RELEASED, 'Task_Verify')],
      unreadable: [],
    });
    expect((await versionUses(HOTEL, read, SYSTEM)).uses).toEqual([{ version: ARCHIVED, process: PROCESS, element: 'Task_Verify', relation: 'systemRef' }]);
    const legacy = await versionUses(HOTEL, read, { type: 'role', id: 'rol-legacy' });
    expect(legacy.uses.map((u) => u.version)).toEqual([GONE, BILLING_2026]);
    // The id under another type is not a use.
    expect((await versionUses(HOTEL, read, { type: 'system', id: RECEPTIONIST.id })).uses).toEqual([]);
    expect(HOTEL).toEqual(before);
  });

  it('counts a supplier once, and finds an id written with character references', async () => {
    const written = (ref: string) => bpmn(task('T', `<lila:systemRef ref="${ref}" />`));
    const supplier = bpmn(task('T', '<lilasipoc:supplier xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" type="role" ref="role-1" />'.repeat(2)));
    const models = withModels([
      written('system-h0pms0000&#48;a1'),
      written('system-h0pms0000&#x0030;a1'),
      // As the reader decodes it: 65,584 is U+10030, not the 48 it is in 16 bits (#1444).
      written('system-h0pms0000&#65584;a1'),
      written('system-h0pms0000&#49;a1'),
    ]);
    expect((await versionUses(models, none, SYSTEM)).uses.map((u) => u.version)).toEqual([0, 1].map((i) => `version-x0000000000${i}`));
    expect((await versionUses(withModels([supplier]), none, { type: 'role', id: 'role-1' })).uses.map((u) => u.relation)).toEqual(['supplier:role']);
  });

  it('names the versions it could not read, and never answers "no uses" for them', async () => {
    const missing: ReadVersionFile = async (version, name) => (version === RELEASED && name !== 'model.bpmn' ? null : read(version, name));
    const out = await versionUses(HOTEL, missing, RECEPTIONIST);
    expect(out.unreadable).toEqual([RELEASED]);
    expect(out.uses.map((u) => u.version)).toEqual([ARCHIVED, ARCHIVED]);
    const throwing: ReadVersionFile = async () => Promise.reject(new Error('gone'));
    expect((await versionUses(HOTEL, throwing, SYSTEM)).unreadable).toHaveLength(4);
    // A model that is not a diagram: one that says the id, and a changed one that no longer does.
    expect((await versionUses(withModels([`<x ${PROPERTY_SYSTEM}`]), none, SYSTEM)).unreadable).toHaveLength(1);
    const changed: ReadVersionFile = async (version, name) => (version === ARCHIVED ? new TextEncoder().encode('cut sh') : read(version, name));
    expect((await versionUses(HOTEL, changed, SYSTEM)).unreadable).toEqual([ARCHIVED]);
    // A card that was not loaded is a version too.
    const broken = decodeLilaArchive(await versionsHotelLila({ [cardEntry(ARCHIVED)]: '{' }));
    expect(await versionUses(broken.document, versionFileReader(broken.preserved), SYSTEM)).toEqual({ uses: [], unreadable: [ARCHIVED] });
  });

  it('answers for a project without versions, and for ids of members of every object', async () => {
    const { versions: _versions, ...without } = HOTEL;
    expect(await versionUses(without, none, SYSTEM)).toEqual({ uses: [], unreadable: [] });
    for (const id of ['constructor', '__proto__']) {
      const out = await versionUses(withModels([bpmn(task('T', `<lila:systemRef ref="${id}" />`))]), none, { type: 'system', id });
      expect(out.uses).toHaveLength(1);
    }
  });

  it('answers 1,000 versions of 70 nodes, 10 with the id, well under 5 s', async () => {
    const plain = bpmn(Array.from({ length: 70 }, (_, i) => task(`T${i}`, '<lila:systemRef ref="system-other" />')).join(''));
    const using = plain.replace('system-other', PROPERTY_SYSTEM);
    const document = withModels(Array.from({ length: 1000 }, (_, i) => (i % 100 === 0 ? using : plain)));
    const from = performance.now();
    expect((await versionUses(document, none, SYSTEM)).uses).toHaveLength(10);
    expect(performance.now() - from).toBeLessThan(5000);
  });
});
