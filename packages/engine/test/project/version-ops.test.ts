/**
 * Creating a version, changing its state and dates, deleting it (#1225) and recovering it (#1226),
 * RM-09 §§ 3.1, 3.3, 3.4, 4.2, 5, 9 and 10, over the versions Hotel.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  adoptReference, createVersion, decodeLilaArchive, deleteCatalogObject, deleteProcessVersions, deleteVersion, encodeLila, isCurrentRun,
  processesOf, readMap, readVersion, readVersionCardBytes, recoverVersion, updateVersion, versionCardText, versionFileReader, versionSize,
  withProcesses, VersionError,
  type MapDocument, type ProjectDocument, type ReadVersionFile, type RecoverOptions, type StoredRun, type VersionCard, type VersionChange,
  type VersionFields, type VersionState,
} from '../../src/project/index.js';
import { MAX_SEGMENT_BYTES, readProjectFolder, writeProjectFolder } from '../../src/project-fs/projectIO.js';
import {
  ARCHIVED, BILLING_2026, cardEntry, contentOf, filesWithout, frozenEntry, GONE, ODD, ODD_CONTENT, PROPERTY_SYSTEM, RELEASED, versionsHotel,
  versionsHotelLila, withOddVersion,
} from './fixtures/versions-hotel.js';

const hotel = await versionsHotel();
const archive = await versionsHotelLila();
const { document: HOTEL, preserved } = decodeLilaArchive(archive);
const read = versionFileReader(preserved);
const nothing: ReadVersionFile = async () => null;
const [checkIn, billing] = processesOf(HOTEL);
const CHECK_IN = checkIn!.id!;
const TODAY = '2026-12-22';
const NEW: VersionFields = { name: ' 1.1 ', createdAt: '2026-12-22T10:00:00.000Z' };

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const cardOf = (document: ProjectDocument, id: string): VersionCard => document.versions!.find((v) => v.id === id)!;
const patch = (document: ProjectDocument, id: string, fields: Record<string, unknown>): ProjectDocument =>
  ({ ...document, versions: document.versions!.map((v) => (v.id === id ? { ...v, ...fields } : v)) });
const set = (document: ProjectDocument, id: string, change: Omit<VersionChange, 'today'>, today = TODAY) =>
  updateVersion(document, read, id, { today, ...change });

/** `reason` and what it names, of the refusal of `run`. */
async function refusal(run: () => unknown): Promise<unknown[]> {
  try {
    await run();
  } catch (error) {
    if (error instanceof VersionError) return [error.reason, ...error.params];
    throw error;
  }
  return ['not refused'];
}

/** The document with Check-in changed. */
const withCheckIn = (fields: Partial<typeof checkIn & object>, base = HOTEL): ProjectDocument => {
  const [first, ...rest] = processesOf(base);
  return withProcesses(base, [{ ...first!, ...fields }, ...rest]);
};

/** `count` more cards of `process`. */
const crowded = (process: string, count: number, base = HOTEL): ProjectDocument => ({
  ...base,
  versions: [
    ...base.versions!,
    ...Array.from({ length: count }, (_, i): VersionCard => ({ ...cardOf(HOTEL, BILLING_2026), id: `version-x${String(i).padStart(11, '0')}`, process, state: 'draft' })),
  ],
});

/** Every card of `document` is what the reader of a `.lila` reads back after a save (§ 2.2). */
function expectReadBack(document: ProjectDocument): void {
  const reread = decodeLilaArchive(encodeLila(document, preserved)).document;
  expect(reread.problems).toBeUndefined();
  expect((reread.versions ?? []).map(versionCardText)).toEqual((document.versions ?? []).map(versionCardText));
}

describe('createVersion', () => {
  it('freezes the working draft of the process', async () => {
    const before = structuredClone(HOTEL);
    const made = await createVersion(HOTEL, read, CHECK_IN, NEW);
    expect(made.id).toMatch(/^version-[0-9a-z]{12}$/);
    const card = cardOf(made.document, made.id);
    expect(card).toMatchObject({ formatVersion: 1, type: 'process-version', process: CHECK_IN, processName: 'Check-in', name: '1.1', state: 'draft', createdAt: NEW.createdAt });
    expect(Object.keys(card)).not.toEqual(expect.arrayContaining(['releasedOn']));
    expect(card).not.toHaveProperty('validUntil');
    expect(card).not.toHaveProperty('note');
    expect(card.files.map((f) => [f.name, f.size, f.sha256.slice(0, 8)])).toEqual([
      ['model.bpmn', 4224, 'e2e51967'], ['as-is.scenario.json', 1376, '596c6b0f'], ['to-be.scenario.json', 200, 'eee6fc9c'],
    ]);
    const content = made.document.versionContents![made.id]!;
    expect(content.model).toBe(checkIn!.model.xml);
    expect(card.files.map((f) => f.sha256)).toEqual([content.model, ...Object.values(content.scenarios)].map(sha));
    expect(made.bytes).toBe(6498);
    expect(made.bytes).toBe(4224 + 1376 + 200 + strToU8(versionCardText(card)).length);
    expect(made.leftOut).toEqual([]);
    expect(made.document.versions!.map((v) => v.id)).toEqual([...made.document.versions!.map((v) => v.id)].sort());
    // Nothing else changes, and the document given does not.
    expect(HOTEL).toEqual(before);
    for (const key of ['model', 'scenarios', 'runs', 'scenarioRevisions', 'processes', 'catalog'] as const) expect(made.document[key]).toBe(HOTEL[key]);
    expect((await readVersion(made.document, nothing, made.id)).integrity).toBe('ok');
    expectReadBack(made.document);
  });

  it('answers the bytes the archive grows by, which versionSize estimates', async () => {
    const before = encodeLila(HOTEL, preserved).length;
    const size = versionSize(HOTEL, CHECK_IN, NEW);
    expect(versionSize(HOTEL, CHECK_IN, NEW)).toEqual(size);
    for (let i = 0; i < 20; i++) {
      const made = await createVersion(HOTEL, read, CHECK_IN, NEW);
      expect(encodeLila(made.document, preserved).length - before).toBe(made.packed);
      expect(made.bytes).toBe(size.bytes);
      expect(Math.abs(made.packed - size.packed)).toBeLessThanOrEqual(16);
    }
  });

  it('the four versions of the fixture grow the archive by the figures of § 3.1', async () => {
    const growth = await Promise.all([RELEASED, ARCHIVED, BILLING_2026, GONE].map(async (id) => {
      const without = Object.fromEntries([cardEntry(id), ...Object.keys(hotel.files).filter((n) => !(n in filesWithout(hotel, id)))].map((n) => [n, null]));
      return archive.length - (await versionsHotelLila(without)).length;
    }));
    expect(growth).toEqual([2705, 2243, 1135, 1120]);
  });

  it('digests line ends as LF, keeps the text as it is, and agrees with SHA-256 at any length', async () => {
    for (const length of [0, 1, 54, 55, 56, 63, 64, 65, 119, 128, 1000, 100_003]) {
      const xml = `${'é<\r\n'.repeat(length).slice(0, length)}\r\n`;
      const made = await createVersion(withCheckIn({ model: { ...checkIn!.model, xml } }), read, CHECK_IN, NEW);
      const [model] = cardOf(made.document, made.id).files;
      const lf = xml.replaceAll('\r\n', '\n');
      expect([model!.size, model!.sha256]).toEqual([strToU8(lf).length, sha(lf)]);
      expect(made.document.versionContents![made.id]!.model).toBe(xml);
      expect((await readVersion(made.document, nothing, made.id)).integrity).toBe('ok');
    }
  });

  it('refuses when nothing changed since the newest version, only while its content is ok', async () => {
    const made = await createVersion(HOTEL, read, CHECK_IN, NEW);
    const again = { name: 'again', createdAt: '2026-12-22T11:00:00.000Z' };
    expect(await refusal(() => createVersion(made.document, nothing, CHECK_IN, again))).toEqual(['no-changes', '1.1', made.id]);
    // Saved, then gone from the copy, then changed by hand.
    const { versionContents: _contents, ...saved } = made.document;
    expect((await createVersion(saved, nothing, CHECK_IN, again)).document.versions).toHaveLength(6);
    const altered: ReadVersionFile = async () => strToU8('changed');
    expect((await createVersion(saved, altered, CHECK_IN, again)).document.versions).toHaveLength(6);
    // Only the newest counts: the draft of 1.0 again is a new version once 1.1 is newer.
    const older = withCheckIn({ model: { ...checkIn!.model, xml: contentOf(hotel, RELEASED).model } }, made.document);
    expect((await createVersion(older, read, CHECK_IN, again)).id).not.toBe(RELEASED);
  });

  it('refuses in the order of § 9', async () => {
    const at = (fields: Partial<VersionFields>, document = HOTEL, process = CHECK_IN) => refusal(() => createVersion(document, read, process, { ...NEW, ...fields }));
    expect(await at({ name: '' }, HOTEL, 'process-none00000000')).toEqual(['no-process', 'process-none00000000']);
    for (const name of ['', '  ', 'a'.repeat(121), 'a\tb', '1.1\t']) expect(await at({ name })).toEqual(['invalid', 'name']);
    expect(await at({ note: 'n'.repeat(2001) })).toEqual(['invalid', 'note']);
    expect(await at({ createdAt: '2026-02-30T00:00:00Z' })).toEqual(['invalid', 'createdAt']);
    // A name of 120 code points, 240 code units, and a note of 2,000 are taken.
    expect(await at({ name: '🐕'.repeat(120), note: 'n'.repeat(2000) })).toEqual(['not refused']);
    const clash = withCheckIn({ scenarios: { 'base.scenario.json': {}, 'Base.scenario.json': {} } });
    expect(await at({ name: '' }, clash)).toEqual(['invalid', 'name']);
    expect(await at({}, clash)).toEqual(['scenario-name', 'Base', 'base']);
    const suffix = '.scenario.json';
    const long = (bytes: number) => withCheckIn({ scenarios: { [`${'a'.repeat(bytes - suffix.length)}${suffix}`]: {} } });
    expect(await at({}, long(MAX_SEGMENT_BYTES))).toEqual(['not refused']);
    expect(await at({}, long(MAX_SEGMENT_BYTES + 1))).toEqual(['scenario-name', 'a'.repeat(MAX_SEGMENT_BYTES + 1 - suffix.length)]);
    // Nothing changed comes before the limits.
    const full = crowded(CHECK_IN, 200, (await createVersion(HOTEL, read, CHECK_IN, { ...NEW, createdAt: '2027-01-01T00:00:00.000Z' })).document);
    expect((await at({}, full))[0]).toBe('no-changes');
  });

  it('needs a process id: a version 1 or 2 project goes through asVersion3 first', async () => {
    const { formatVersion: _version, process: _process, processes: _processes, catalog: _catalog, versions: _versions, problems: _problems, ...one } = HOTEL;
    expect(await refusal(() => createVersion(one, read, undefined as unknown as string, NEW))).toEqual(['no-process', undefined]);
  });

  it('freezes a blank process name as it is, and names the scenarios it could not read', async () => {
    const problems = [
      { file: `processes/${checkIn!.slug}/broken.scenario.json`, message: 'Unexpected token' },
      { file: `processes/${checkIn!.slug}/runs/x.result.json`, message: 'Unexpected token' },
      { file: `processes/${billing!.slug}/other.scenario.json`, message: 'Unexpected token' },
      { file: 'stray.scenario.json', message: 'not understood by this version; kept as is.' },
      { file: 'root.scenario.json', message: 'Unexpected token Not loaded; kept as is.' },
    ];
    const made = await createVersion({ ...withCheckIn({ name: '' }), problems }, read, CHECK_IN, NEW);
    expect(cardOf(made.document, made.id).processName).toBe('');
    expect(made.leftOut).toEqual(['broken.scenario.json', 'root.scenario.json']);
    expect(cardOf(made.document, made.id).files.map((f) => f.name)).toEqual(['model.bpmn', 'as-is.scenario.json', 'to-be.scenario.json']);
    // As the reader of a `.lila` leaves it.
    const opened = decodeLilaArchive(await versionsHotelLila({ [`processes/${checkIn!.slug}/broken.scenario.json`]: '{' }));
    expect((await createVersion(opened.document, versionFileReader(opened.preserved), CHECK_IN, NEW)).leftOut).toEqual(['broken.scenario.json']);
  });

  it('creates up to 200 versions of a process and 1,000 in the repository', async () => {
    const two = HOTEL.versions!.filter((v) => v.process === CHECK_IN).length;
    expect((await createVersion(crowded(CHECK_IN, 199 - two), read, CHECK_IN, NEW)).document.versions).toHaveLength(202);
    expect(await refusal(() => createVersion(crowded(CHECK_IN, 200 - two), read, CHECK_IN, NEW))).toEqual(['limit', 200, 'process']);
    const gone = 'process-h9n1ghtaud1t';
    expect((await createVersion(crowded(gone, 995), read, CHECK_IN, NEW)).document.versions).toHaveLength(1000);
    expect(await refusal(() => createVersion(crowded(gone, 996), read, CHECK_IN, NEW))).toEqual(['limit', 1000, 'repository']);
    // Over the limits it saves, opens and changes.
    const over = crowded(CHECK_IN, 1200);
    expect(decodeLilaArchive(encodeLila(over, preserved)).document.versions).toHaveLength(1204);
    expect((await set(over, RELEASED, { state: 'archived' })).archived).toEqual([]);
  });

  it('works with 1,000 versions and a large model in well under 5 s', async () => {
    const big = withCheckIn({ model: { ...checkIn!.model, xml: `<x>${'<t id="Task_0123456789" name="Step"/>\n'.repeat(120_000)}</x>` } }, crowded('process-h9n1ghtaud1t', 990));
    const from = performance.now();
    const made = await createVersion(big, read, CHECK_IN, NEW);
    await set(made.document, made.id, { state: 'released', archivePrevious: true });
    deleteVersion(made.document, made.id);
    expect(performance.now() - from).toBeLessThan(5000);
  });
});

describe('updateVersion', () => {
  const STATES: readonly VersionState[] = ['draft', 'in-review', 'released', 'archived'];
  // § 4.2: from the row to the column.
  const CELLS: Readonly<Record<VersionState, readonly boolean[]>> = {
    draft: [false, true, true, true],
    'in-review': [true, false, true, true],
    released: [false, false, false, true],
    archived: [true, false, false, false],
  };

  it('allows 8 of the 16 transitions', async () => {
    for (const from of STATES) {
      for (const [at, to] of STATES.entries()) {
        const document = patch(HOTEL, ARCHIVED, { state: from });
        const run = () => set(document, ARCHIVED, { state: to, archivePrevious: true });
        if (CELLS[from][at]) expect(cardOf((await run()).document, ARCHIVED).state, `${from} ${to}`).toBe(to);
        else expect(await refusal(run), `${from} ${to}`).toEqual(['transition', from, to]);
      }
    }
  });

  it('releases one version per process, archiving the others when told to', async () => {
    const draft = (await set(HOTEL, ARCHIVED, { state: 'draft' })).document;
    expect(cardOf(draft, ARCHIVED)).not.toHaveProperty('releasedOn');
    expect(await refusal(() => set(draft, ARCHIVED, { state: 'released' }))).toEqual(['released-exists', '1.0', RELEASED]);
    const { document, archived } = await set(draft, ARCHIVED, { state: 'released', archivePrevious: true });
    expect(archived).toEqual([RELEASED]);
    expect(cardOf(document, ARCHIVED)).toMatchObject({ state: 'released', releasedOn: '2026-12-22' });
    expect(cardOf(document, RELEASED)).toMatchObject({ state: 'archived', releasedOn: '2026-12-04', validUntil: '2027-12-31' });
    expect(cardOf(document, BILLING_2026)).toBe(cardOf(draft, BILLING_2026));
    expectReadBack(document);
    // A merge left two released ones: both are archived.
    const merged = patch(crowded(CHECK_IN, 1, draft), 'version-x00000000000', { state: 'released' });
    expect((await set(merged, ARCHIVED, { state: 'released', archivePrevious: true })).archived).toEqual([RELEASED, 'version-x00000000000']);
  });

  it('keeps the dates of the table of § 4.2', async () => {
    const draft = patch(HOTEL, ARCHIVED, { state: 'draft', releasedOn: undefined });
    const dates = async (document: ProjectDocument, id: string, change: Omit<VersionChange, 'today'>) => {
      const card = cardOf((await set(document, id, { archivePrevious: true, ...change })).document, id);
      return [card.releasedOn, card.validUntil];
    };
    const bad = (document: ProjectDocument, id: string, change: Omit<VersionChange, 'today'>) =>
      refusal(() => set(document, id, { archivePrevious: true, ...change }));
    const old = { releasedOn: '2020-01-01', validUntil: '2020-02-01' };

    // draft and in-review: not accepted; a transition here removes them, a rename keeps what a hand put there.
    for (const state of ['draft', 'in-review'] as const) {
      const held = patch(HOTEL, ARCHIVED, { state, ...old });
      expect(await bad(held, ARCHIVED, { releasedOn: TODAY })).toEqual(['invalid', 'releasedOn']);
      expect(await bad(held, ARCHIVED, { validUntil: '2027-01-01' })).toEqual(['invalid', 'validUntil']);
      expect(await bad(held, ARCHIVED, { validUntil: null })).toEqual(['invalid', 'validUntil']);
      expect(await dates(held, ARCHIVED, { name: 'n' })).toEqual([old.releasedOn, old.validUntil]);
    }
    expect(await dates(patch(HOTEL, ARCHIVED, { state: 'draft', ...old }), ARCHIVED, { state: 'in-review' })).toEqual([undefined, undefined]);
    expect(await dates(patch(HOTEL, ARCHIVED, { state: 'archived', ...old }), ARCHIVED, { state: 'draft' })).toEqual([undefined, undefined]);
    expect(await bad(draft, ARCHIVED, { state: 'in-review', releasedOn: TODAY })).toEqual(['invalid', 'releasedOn']);

    // released by a transition: the ones given, or today and none; old ones go.
    const held = patch(HOTEL, ARCHIVED, { state: 'draft', ...old });
    expect(await dates(held, ARCHIVED, { state: 'released' })).toEqual([TODAY, undefined]);
    expect(await dates(held, ARCHIVED, { state: 'released', releasedOn: '2026-12-01', validUntil: '2026-12-01' })).toEqual(['2026-12-01', '2026-12-01']);
    expect(await dates(held, ARCHIVED, { state: 'released', validUntil: null })).toEqual([TODAY, undefined]);
    expect(await bad(held, ARCHIVED, { state: 'released', releasedOn: '2026-12-23' })).toEqual(['invalid', 'releasedOn']);
    expect(await bad(held, ARCHIVED, { state: 'released', validUntil: '2026-12-21' })).toEqual(['invalid', 'validUntil']);
    expect(await bad(held, ARCHIVED, { state: 'released', releasedOn: '2026-12-10', validUntil: '2026-12-09' })).toEqual(['invalid', 'validUntil']);

    // released, already there: moved, set, removed; never past each other.
    expect(await dates(HOTEL, RELEASED, { releasedOn: '2026-12-10' })).toEqual(['2026-12-10', '2027-12-31']);
    expect(await dates(HOTEL, RELEASED, { validUntil: '2028-01-01' })).toEqual(['2026-12-04', '2028-01-01']);
    expect(await dates(HOTEL, RELEASED, { validUntil: null })).toEqual(['2026-12-04', undefined]);
    expect(await dates(HOTEL, RELEASED, { name: 'n' })).toEqual(['2026-12-04', '2027-12-31']);
    expect(await bad(HOTEL, RELEASED, { releasedOn: '2026-12-23' })).toEqual(['invalid', 'releasedOn']);
    expect(await bad(HOTEL, RELEASED, { validUntil: '2026-12-03' })).toEqual(['invalid', 'validUntil']);
    expect(await bad(patch(HOTEL, RELEASED, { validUntil: '2026-12-05' }), RELEASED, { releasedOn: '2026-12-06' })).toEqual(['invalid', 'releasedOn']);
    expect(await bad(HOTEL, RELEASED, { releasedOn: '2026-12-10', validUntil: '2026-12-09' })).toEqual(['invalid', 'validUntil']);
    // A combination a hand made loads and is kept by what touches no date.
    const crossed = patch(HOTEL, RELEASED, { releasedOn: '2030-01-01', validUntil: '2029-01-01' });
    expect(await dates(crossed, RELEASED, { name: 'n' })).toEqual(['2030-01-01', '2029-01-01']);

    // archived: not accepted; kept from released, removed from another state.
    expect(await dates(HOTEL, RELEASED, { state: 'archived' })).toEqual(['2026-12-04', '2027-12-31']);
    expect(await dates(held, ARCHIVED, { state: 'archived' })).toEqual([undefined, undefined]);
    expect(await dates(patch(HOTEL, ARCHIVED, { state: 'in-review', ...old }), ARCHIVED, { state: 'archived' })).toEqual([undefined, undefined]);
    for (const change of [{ releasedOn: TODAY }, { validUntil: '2027-01-01' }, { validUntil: null }]) {
      expect(await bad(HOTEL, ARCHIVED, change)).toEqual(['invalid', Object.keys(change)[0]]);
      expect((await bad(HOTEL, RELEASED, { state: 'archived', ...change }))[0]).toBe('invalid');
    }
  });

  it('refuses in the order of § 9', async () => {
    expect(await refusal(() => set(HOTEL, 'version-none00000000', { name: '' }))).toEqual(['no-version', 'version-none00000000']);
    expect(await refusal(() => set(HOTEL, ARCHIVED, { name: 'a\n', state: 'released' }))).toEqual(['invalid', 'name']);
    expect(await refusal(() => set(HOTEL, ARCHIVED, { note: 'n'.repeat(2001) }))).toEqual(['invalid', 'note']);
    expect(await refusal(() => set(HOTEL, ARCHIVED, { state: 'gone' as VersionState }))).toEqual(['invalid', 'state']);
    expect(await refusal(() => set(HOTEL, RELEASED, { validUntil: '2027-02-30' }))).toEqual(['invalid', 'validUntil']);
    expect(await refusal(() => set(HOTEL, RELEASED, { name: 'n' }, 'today'))).toEqual(['invalid', 'today']);
    expect(await refusal(() => set(HOTEL, ARCHIVED, { state: 'archived', releasedOn: TODAY }))).toEqual(['invalid', 'releasedOn']);
    // Content before the released one.
    const draft = patch(HOTEL, ARCHIVED, { state: 'draft' });
    const changed: ReadVersionFile = async () => strToU8('changed');
    const release = (reader: ReadVersionFile) => refusal(() => updateVersion(draft, reader, ARCHIVED, { state: 'released', today: TODAY }));
    expect(await release(changed)).toEqual(['content-changed']);
    expect(await release(nothing)).toEqual(['content-missing']);
    expect(await refusal(() => updateVersion(HOTEL, nothing, ARCHIVED, { state: 'released', today: TODAY }))).toEqual(['transition', 'archived', 'released']);
    // Both can still be renamed and archived without reading anything, and deleted.
    for (const reader of [changed, nothing]) {
      const renamed = await updateVersion(draft, reader, ARCHIVED, { name: '  new  ', note: 'why', today: TODAY });
      const archived = await updateVersion(renamed.document, reader, ARCHIVED, { state: 'archived', today: TODAY });
      expect(cardOf(archived.document, ARCHIVED)).toMatchObject({ name: 'new', note: 'why', state: 'archived' });
      expect(cardOf((await updateVersion(archived.document, reader, ARCHIVED, { note: null, today: TODAY })).document, ARCHIVED)).not.toHaveProperty('note');
      expect(deleteVersion(archived.document, ARCHIVED).versions).toHaveLength(3);
    }
  });

  it('keeps what a newer build wrote in a card, and the frozen files of every version', async () => {
    const unknown = JSON.parse('{"__proto__":{"a":1},"constructor":"c","later":[1,{"b":null}]}') as Record<string, unknown>;
    const card = cardOf(HOTEL, RELEASED);
    const extended = { ...card, ...unknown, files: card.files.map((file) => ({ ...file, checked: true })) };
    const document = { ...HOTEL, versions: HOTEL.versions!.map((v) => (v === card ? extended : v)) } as ProjectDocument;
    const { document: after } = await set(document, RELEASED, { name: '2', state: 'archived' });
    const text = versionCardText(cardOf(after, RELEASED));
    expect(text).toContain('"__proto__": {');
    expect(text).toContain('"constructor": "c"');
    expect(text.match(/"checked": true/g)).toHaveLength(3);
    const saved = unzipSync(encodeLila(after, preserved));
    expect(strFromU8(saved[cardEntry(RELEASED)]!)).toBe(text);
    for (const [name, bytes] of Object.entries(unzipSync(archive))) {
      if (name !== cardEntry(RELEASED)) expect(saved[name], name).toEqual(bytes);
    }
  });

  it('refuses a change after which this build would exclude the card', async () => {
    // Just under the 1,000,000 characters past which a text is scanned: nested deeper than 100, written compactly.
    const deep = JSON.parse(`${'['.repeat(400_000)}${']'.repeat(400_000)}`) as unknown;
    const nested = JSON.parse(`${'['.repeat(200)}${']'.repeat(200)}`) as unknown;
    const wide = Array.from({ length: 4000 }, () => nested);
    for (const later of [deep, wide]) {
      const document = patch(HOTEL, RELEASED, { later });
      expect(await refusal(() => set(document, RELEASED, { name: 'n' }))).toEqual(['invalid', 'name']);
      expect(await refusal(() => set(document, RELEASED, { state: 'archived' }))).toEqual(['invalid', 'state']);
      expect(await refusal(() => set(patch(document, ARCHIVED, { state: 'draft' }), ARCHIVED, { state: 'released', archivePrevious: true }))).toEqual(['invalid', 'state']);
      expect(deleteVersion(patch(document, RELEASED, { state: 'archived' }), RELEASED).versions).toHaveLength(3);
    }
  });

  it('refuses a change that puts a card over the bound of values', async () => {
    const many = (count: number) => patch(HOTEL, ARCHIVED, { later: Array.from({ length: count }, () => 0) });
    const count = 1_999_967;
    expect(await refusal(() => set(many(count + 40), ARCHIVED, { note: 'n' }))).toEqual(['invalid', 'note']);
    const card = cardOf((await set(many(count - 40), ARCHIVED, { note: 'n' })).document, ARCHIVED);
    expect(readVersionCardBytes(ARCHIVED, strToU8(versionCardText(card)))).toHaveProperty('card');
  });
});

describe('deleteVersion', () => {
  it('removes the card and its unsaved content, never the working draft', async () => {
    expect(await refusal(() => deleteVersion(HOTEL, RELEASED))).toEqual(['released']);
    const before = structuredClone(HOTEL);
    const after = deleteVersion(HOTEL, ARCHIVED);
    expect(after.versions!.map((v) => v.id)).toEqual([RELEASED, GONE, BILLING_2026]);
    expect(after.model).toBe(HOTEL.model);
    expect(after.processes).toBe(HOTEL.processes);
    expect(HOTEL).toEqual(before);
    const made = await createVersion(HOTEL, read, CHECK_IN, NEW);
    const gone = deleteVersion(made.document, made.id);
    expect(gone).toEqual(HOTEL);
    expect(encodeLila(gone, preserved)).toEqual(encodeLila(HOTEL, preserved));
    const none = [ARCHIVED, GONE].reduce(deleteVersion, patch(patch(HOTEL, RELEASED, { state: 'draft' }), BILLING_2026, { state: 'draft' }));
    expect([RELEASED, BILLING_2026].reduce(deleteVersion, none)).not.toHaveProperty('versions');
  });

  it('refuses a card that could not be read, for every operation', async () => {
    const broken = decodeLilaArchive(await versionsHotelLila({ [cardEntry(ARCHIVED)]: '{' })).document;
    const file = cardEntry(ARCHIVED);
    expect(await refusal(() => deleteVersion(broken, ARCHIVED))).toEqual(['unreadable-card', file]);
    expect(await refusal(() => set(broken, ARCHIVED, { name: '' }))).toEqual(['unreadable-card', file]);
    expect(await refusal(() => deleteVersion(broken, 'constructor2'))).toEqual(['no-version', 'constructor2']);
  });
});

it('versions and scenarios called like members of every object go through every operation (#762)', async () => {
  const odd = withOddVersion(HOTEL, hotel);
  const named = withCheckIn({ scenarios: { '__proto__.scenario.json': {}, 'constructor.scenario.json': {} } }, odd);
  const made = await createVersion(named, read, CHECK_IN, NEW);
  expect(Object.keys(made.document.versionContents![made.id]!.scenarios)).toEqual(['__proto__.scenario.json', 'constructor.scenario.json']);
  expect(made.document.versionContents![ODD]).toBe(ODD_CONTENT);
  const { document } = await set(made.document, ODD, { state: 'archived' });
  expect((await readVersion(document, read, ODD)).integrity).toBe('ok');
  const after = deleteVersion(document, ODD);
  expect(Object.keys(after.versionContents!)).toEqual([made.id]);
  expectReadBack(after);
});

it('every card an operation writes is read back by the reader, whatever the fields (property)', async () => {
  let seed = 1225;
  const random = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
  const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
  const CHARS = ['a', ' ', '"', '\\', '\u2028', '\ud800', '🐕', 'é', '\u00a0', '{', '['];
  const text = (max: number): string => Array.from({ length: random(max) }, () => pick(CHARS)).join('');
  const date = (): string => `202${random(9)}-0${1 + random(9)}-1${random(10)}`;
  let document = HOTEL;
  let written = 0;
  for (let i = 0; i < 600; i++) {
    const ids = (document.versions ?? []).map((v) => v.id);
    const before = document;
    try {
      const op = random(8);
      if (op === 0) {
        document = withCheckIn({ name: text(5), model: { ...checkIn!.model, xml: `<a>${i}</a>` } }, document);
        document = (await createVersion(document, read, CHECK_IN, { name: text(130), ...(random(2) === 0 ? {} : { note: text(50) }), createdAt: `${date()}T10:00:00.000Z` })).document;
      } else if (op === 1 && ids.length > 0) document = deleteVersion(document, pick(ids));
      else if (ids.length > 0) {
        document = (await set(document, pick(ids), {
          ...(random(3) === 0 ? { name: text(8) } : {}),
          ...(random(3) === 0 ? { note: random(3) === 0 ? null : text(8) } : {}),
          ...(random(4) === 0 ? {} : { state: pick(['draft', 'in-review', 'released', 'archived'] as const) }),
          ...(random(6) === 0 ? { releasedOn: date() } : {}),
          ...(random(6) === 0 ? { validUntil: random(3) === 0 ? null : date() } : {}),
          archivePrevious: random(2) === 0,
        }, '2026-12-22')).document;
      }
    } catch (error) {
      if (!(error instanceof VersionError)) throw error;
    }
    if (document !== before) {
      written++;
      if (written % 20 === 0) expectReadBack(document);
    }
  }
  expect(written).toBeGreaterThan(200);
  expectReadBack(document);
});

const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be.scenario.json';
const AT = '2026-12-22T10:00:00.000Z';
const DISCARD: RecoverOptions = { as: 'draft', discardDraft: true, createdAt: AT };
const recover = (id: string, options: Partial<RecoverOptions> = {}, document = HOTEL, reader = read) =>
  recoverVersion(document, reader, id, { as: 'draft', createdAt: AT, ...options });
const processById = (document: ProjectDocument, id: string) => processesOf(document).find((p) => p.id === id)!;
const frozenText = (id: string, name: string): string => hotel.files[frozenEntry(id, name)]!;
const run = (scenarioName: string, modelRevision: number, scenarioRevision: number): StoredRun =>
  ({ id: `run-${modelRevision}-${scenarioRevision}`, scenarioName, inputs: { modelRevision, scenarioRevision } }) as unknown as StoredRun;

/** Freezes it so that a write to the input throws. */
function frozenDeep<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(frozenDeep);
  return value;
}

/** The draft of Check-in that version 1.1 holds. */
const withDraftSaved = async () => (await createVersion(HOTEL, read, CHECK_IN, NEW)).document;

describe('recoverVersion as the working draft', () => {
  it('refuses over a draft that no version holds', async () => {
    for (const options of [{}, { discardDraft: false }]) {
      expect(await refusal(() => recover(RELEASED, options, frozenDeep(structuredClone(HOTEL))))).toEqual(['draft-not-saved']);
    }
  });

  it('saves the draft first when asked, and writes the frozen files to it', async () => {
    const before = frozenDeep(structuredClone(HOTEL));
    const out = await recover(RELEASED, { saveDraftAs: ' 1.1 ' }, before);
    expect(out.process).toBe(CHECK_IN);
    expect(out.leftOut).toEqual([]);
    expect(out.document.versions).toHaveLength(5);
    const saved = cardOf(out.document, out.savedAs!);
    expect(saved.name).toBe('1.1');
    expect(saved.files.map((f) => f.sha256.slice(0, 8))).toEqual(['e2e51967', '596c6b0f', 'eee6fc9c']);
    expect(cardOf(out.document, RELEASED)).toBe(cardOf(before, RELEASED));

    const process = processById(out.document, CHECK_IN);
    expect(process.model).toEqual({ ...checkIn!.model, xml: frozenText(RELEASED, 'model.bpmn'), revision: 3 });
    expect(process.scenarioRevisions).toEqual({ [AS_IS]: 3, [TO_BE]: 3 });
    expect([process.slug, process.name]).toEqual([checkIn!.slug, checkIn!.name]);
    expect(process.runs).toEqual(checkIn!.runs);
    expect(processesOf(out.document).map((p) => p.slug)).toEqual(processesOf(HOTEL).map((p) => p.slug));
    expect(processById(out.document, billing!.id!).model).toBe(processById(before, billing!.id!).model);

    const entries = unzipSync(encodeLila(out.document, preserved));
    for (const name of ['model.bpmn', AS_IS, TO_BE]) {
      expect(strFromU8(entries[`processes/${checkIn!.slug}/${name}`]!), name).toBe(frozenText(RELEASED, name));
    }
    for (const [name, text] of Object.entries(hotel.files)) expect(strFromU8(entries[name]!), name).toBe(text);

    // And back: the draft that was saved is now replaced without a question, as 1.0 holds this one.
    const back = await recover(out.savedAs!, {}, out.document);
    expect(back.savedAs).toBeUndefined();
    expect(processById(back.document, CHECK_IN).model).toEqual({ ...checkIn!.model, revision: 4 });
    expect(processById(back.document, CHECK_IN).scenarios).toEqual(checkIn!.scenarios);
  });

  it('discards the draft when told to, and refuses an empty name', async () => {
    const out = await recover(RELEASED, DISCARD);
    expect(out.document.versions).toBe(HOTEL.versions);
    expect(out).not.toHaveProperty('savedAs');
    expect(processById(out.document, CHECK_IN).model.xml).toBe(frozenText(RELEASED, 'model.bpmn'));
    for (const options of [{ saveDraftAs: '' }, { saveDraftAs: '', discardDraft: true }]) {
      expect(await refusal(() => recover(RELEASED, options))).toEqual(['invalid', 'name']);
    }
    expect(await refusal(() => recover(RELEASED, { saveDraftAs: '1.1', createdAt: 'now' }))).toEqual(['invalid', 'createdAt']);
  });

  it('asks nothing while a version holds the draft, and only while its content is ok', async () => {
    const document = await withDraftSaved();
    for (const options of [{}, { saveDraftAs: '1.2' }, { saveDraftAs: '' }, { discardDraft: true }]) {
      const out = await recover(RELEASED, options, document);
      expect(out.document.versions).toBe(document.versions);
      expect(out).not.toHaveProperty('savedAs');
    }
    // Saved: the texts are in the source, which lost them or has other ones.
    const { versionContents, ...saved } = document;
    const held = saved.versions!.find((v) => v.name === '1.1')!.id;
    const content = versionContents![held]!;
    const source = (damage: (name: string, text: string) => string | null): ReadVersionFile => async (version, name) => {
      if (version !== held) return read(version, name);
      const text = damage(name, name === 'model.bpmn' ? content.model : content.scenarios[name]!);
      return text === null ? null : strToU8(text);
    };
    expect((await recover(RELEASED, {}, saved, source((_, text) => text))).process).toBe(CHECK_IN);
    for (const damage of [(name: string, text: string) => (name === TO_BE ? null : text), (name: string, text: string) => (name === AS_IS ? `${text} ` : text)]) {
      expect(await refusal(() => recover(RELEASED, {}, saved, source(damage)))).toEqual(['draft-not-saved']);
      // And a new version can then hold it.
      const out = await recover(RELEASED, { saveDraftAs: '1.2' }, saved, source(damage));
      expect(out.savedAs).toBeDefined();
    }
    // The same from `versionContents`.
    const altered = { ...document, versionContents: { [held]: { ...content, model: `${content.model} ` } } };
    expect(await refusal(() => recover(RELEASED, {}, altered))).toEqual(['draft-not-saved']);
    // A scenario more, or one less, is another draft.
    for (const scenarios of [{ ...checkIn!.scenarios, 'new.scenario.json': {} }, { [AS_IS]: checkIn!.scenarios[AS_IS]! }]) {
      expect(await refusal(() => recover(RELEASED, {}, withCheckIn({ scenarios }, document)))).toEqual(['draft-not-saved']);
    }
  });

  it('holds no draft whose model was not UTF-8: its bytes are only in the draft', async () => {
    const xml = checkIn!.model.xml.replace('name="Greet guest"', 'name="Greet the guest at the café"');
    // As windows-1252 writes it: one byte per character.
    const bytes = Uint8Array.from(xml, (c) => c.charCodeAt(0));
    const opened = decodeLilaArchive(await versionsHotelLila({ [`processes/${checkIn!.slug}/model.bpmn`]: bytes }));
    expect(processById(opened.document, CHECK_IN).model.xml).toContain('caf\uFFFD');
    const reader = versionFileReader(opened.preserved);
    const made = await createVersion(opened.document, reader, CHECK_IN, NEW);
    expect(await refusal(() => recover(RELEASED, {}, made.document, reader))).toEqual(['draft-not-saved']);
    // The newest version has the same text, so there is nothing new to save: only discarding goes on.
    expect((await refusal(() => recover(RELEASED, { saveDraftAs: '1.2' }, made.document, reader)))[0]).toBe('no-changes');
    expect((await recover(RELEASED, DISCARD, made.document, reader)).process).toBe(CHECK_IN);
  });

  it('takes the scenarios the version lacks, and gives no revision a stored run names', async () => {
    // The last one as a folder read may give it: without revisions.
    const runs = [run(AS_IS, 2, 5), run(TO_BE, 9, 4), { id: 'bad', scenarioName: AS_IS, inputs: {} } as unknown as StoredRun];
    const out = await recover(ARCHIVED, DISCARD, withCheckIn({ runs }));
    const process = processById(out.document, CHECK_IN);
    expect(Object.keys(process.scenarios)).toEqual([AS_IS]);
    expect(process.scenarioRevisions).toEqual({ [AS_IS]: 6 });
    // One more than the draft, and than any run.
    expect(process.model.revision).toBe(10);
    expect(process.runs).toBe(runs);
  });

  it('leaves no stored run looking current, after a recovery and after the way back', async () => {
    const before = run(AS_IS, 2, 2);
    const toBe = run(TO_BE, 2, 2);
    const start = withCheckIn({ runs: [before, toBe] });
    const current = (document: ProjectDocument) => {
      const p = processById(document, CHECK_IN);
      return p.runs.filter((r) => Object.hasOwn(p.scenarios, r.scenarioName) && isCurrentRun(r, p.model.revision, p.scenarioRevisions));
    };
    expect(current(start)).toEqual([before, toBe]);
    const saved = await recover(ARCHIVED, { saveDraftAs: '1.1' }, start);
    expect(current(saved.document)).toEqual([]);
    // `to-be` comes back, above the revision its run names.
    const back = await recover(saved.savedAs!, DISCARD, saved.document);
    expect(processById(back.document, CHECK_IN).scenarioRevisions).toEqual({ [AS_IS]: 4, [TO_BE]: 3 });
    expect(current(back.document)).toEqual([]);
  });

  it('never writes over a scenario that could not be read', async () => {
    const file = `processes/${checkIn!.slug}/As-Is.scenario.json`;
    const opened = decodeLilaArchive(await versionsHotelLila({ [`processes/${checkIn!.slug}/${AS_IS}`]: null, [file]: '{' }));
    const reader = versionFileReader(opened.preserved);
    for (const options of [{ discardDraft: true }, { saveDraftAs: 'x' }]) {
      expect(await refusal(() => recover(RELEASED, options, opened.document, reader))).toEqual(['unreadable-scenario', file]);
    }
    expect(await refusal(() => recover(RELEASED, {}, opened.document, reader))).toEqual(['draft-not-saved']);
    // One the version does not have stays where it is, and the recovery goes on.
    const other = decodeLilaArchive(await versionsHotelLila({ [`processes/${checkIn!.slug}/mine.scenario.json`]: '{' }));
    expect((await recover(RELEASED, DISCARD, other.document, versionFileReader(other.preserved))).process).toBe(CHECK_IN);
  });

  it('knows the unreadable scenarios of a folder once its problems are merged, as the desktop does', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recover-'));
    try {
      await writeProjectFolder(dir, HOTEL);
      const file = `processes/${checkIn!.slug}/${AS_IS}`;
      await writeFile(join(dir, file), '{');
      for (const [name, text] of Object.entries(hotel.files)) {
        await mkdir(dirname(join(dir, name)), { recursive: true });
        await writeFile(join(dir, name), text);
      }
      const folder = await readProjectFolder(dir);
      const document = { ...folder.document, problems: folder.problems };
      const reader: ReadVersionFile = async (version, name) => strToU8(await readFile(join(dir, frozenEntry(version, name)), 'utf8'));
      expect(await refusal(() => recover(RELEASED, DISCARD, document, reader))).toEqual(['unreadable-scenario', file]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses in the order of § 9, and as creating does', async () => {
    expect(await refusal(() => recover('version-none00000000'))).toEqual(['no-version', 'version-none00000000']);
    expect(await refusal(() => recover(GONE, { saveDraftAs: '' }))).toEqual(['no-process', 'process-h9n1ghtaud1t']);
    const clash = withCheckIn({ scenarios: { 'base.scenario.json': {}, 'Base.scenario.json': {} } });
    expect(await refusal(() => recover(RELEASED, { saveDraftAs: 'x' }, clash))).toEqual(['scenario-name', 'Base', 'base']);
    const full = crowded(CHECK_IN, 198);
    expect(await refusal(() => recover(RELEASED, { saveDraftAs: 'x' }, full))).toEqual(['limit', 200, 'process']);
    // A full process can still be recovered into, discarding.
    expect((await recover(RELEASED, DISCARD, full)).process).toBe(CHECK_IN);
    // A draft that cannot be saved can be discarded.
    expect((await recover(RELEASED, DISCARD, clash)).process).toBe(CHECK_IN);
  });

  // The second is an object, too deep for a project (#1414).
  it.each(['[1]', `{"x":${'['.repeat(100)}${']'.repeat(100)}}`])('recovers a changed version, and says which of its scenarios no project can hold (%#)', async (text) => {
    const source: ReadVersionFile = async (version, name) => (name === TO_BE ? strToU8(text) : name === 'model.bpmn' ? strToU8('<changed/>') : read(version, name));
    const out = await recover(RELEASED, DISCARD, HOTEL, source);
    const process = processById(out.document, CHECK_IN);
    expect(process.model.xml).toBe('<changed/>');
    expect(Object.keys(process.scenarios)).toEqual([AS_IS]);
    expect(out.leftOut).toEqual([TO_BE]);
    for (const as of ['draft', 'process'] as const) {
      const missing: ReadVersionFile = async (version, name) => (name === TO_BE ? null : read(version, name));
      expect(await refusal(() => recover(RELEASED, { as, discardDraft: true }, HOTEL, missing))).toEqual(['content-missing']);
    }
  });
});

describe('recoverVersion as a new process', () => {
  it('adds a process with a new id and slug, at revision 1 and without runs', async () => {
    const before = frozenDeep(structuredClone(HOTEL));
    const out = await recover(GONE, { as: 'process' }, before);
    const process = processById(out.document, out.process);
    expect(out.process).toMatch(/^process-[0-9a-z]{12}$/);
    expect([process.slug, process.name, process.model.revision]).toEqual(['night-audit-2025', 'Night audit (2025)', 1]);
    expect(process.model.xml).toBe(frozenText(GONE, 'model.bpmn'));
    expect(process.runs).toEqual([]);
    expect(out).not.toHaveProperty('savedAs');
    expect(processesOf(out.document).at(-1)).toEqual(process);
    expect(processesOf(out.document).slice(0, -1)).toEqual(processesOf(before));
    expect(out.document.versions).toBe(before.versions);
    const reread = decodeLilaArchive(encodeLila(out.document, preserved)).document;
    expect(processById(reread, out.process).model).toEqual(process.model);
  });

  it('keeps the BPMN ids, and takes the version name alone when the process had none', async () => {
    const out = await recover(RELEASED, { as: 'process' });
    const process = processById(out.document, out.process);
    expect([process.slug, process.name, process.model.id]).toEqual(['check-in-1-0', 'Check-in (1.0)', 'Process_CheckIn']);
    expect(process.scenarioRevisions).toEqual({ [AS_IS]: 1, [TO_BE]: 1 });
    expect(processById(out.document, CHECK_IN).model).toBe(checkIn!.model);
    const blank = await recover(RELEASED, { as: 'process' }, patch(HOTEL, RELEASED, { processName: '  ' }));
    expect(processById(blank.document, blank.process).name).toBe('1.0');
    // A second one, and a folder that holds files nobody loaded, take other slugs.
    const again = await recover(RELEASED, { as: 'process' }, out.document);
    expect(processById(again.document, again.process).slug).toBe('check-in-1-0-2');
    const kept = { ...HOTEL, problems: [{ file: 'processes/check-in-1-0/x.scenario.json', message: 'x' }] };
    const beside = await recover(RELEASED, { as: 'process' }, kept);
    expect(processById(beside.document, beside.process).slug).toBe('check-in-1-0-2');
  });

  it('changes no map', async () => {
    const node = (id: string, fields: Record<string, unknown>) => ({ id: `node-${id}`, x: 0, y: 0, width: 180, height: 72, ...fields });
    const parsed = readMap('map-aaaaaaaaaaaa', JSON.stringify({
      formatVersion: 1, id: 'map-aaaaaaaaaaaa', name: 'M', revision: 1, links: [],
      nodes: [
        node('000000000001', { kind: 'group', name: 'G' }),
        node('000000000002', { kind: 'process', target: { process: 'process-h9n1ghtaud1t' } }),
        node('000000000003', { kind: 'process', target: { process: CHECK_IN } }),
        node('000000000004', { kind: 'object', target: { type: 'system', object: PROPERTY_SYSTEM } }),
        node('000000000005', { kind: 'label', name: 'L' }),
      ],
    })) as { map: MapDocument };
    const document = { ...HOTEL, maps: frozenDeep([parsed.map]) };
    const bytes = unzipSync(encodeLila(document, preserved))['maps/map-aaaaaaaaaaaa.json'];
    for (const [id, options] of [[GONE, { as: 'process' }], [RELEASED, DISCARD], [RELEASED, { as: 'process' }]] as const) {
      const out = await recover(id, options, document);
      expect(out.document.maps).toBe(document.maps);
      expect(unzipSync(encodeLila(out.document, preserved))['maps/map-aaaaaaaaaaaa.json']).toEqual(bytes);
    }
  });

  it('recovers versions and scenarios called like members of every object (#762)', async () => {
    const document = withOddVersion(HOTEL, hotel);
    for (const as of ['draft', 'process'] as const) {
      const source: ReadVersionFile = async () => null;
      const out = await recover(ODD, { as, discardDraft: true }, document, source);
      const process = processById(out.document, out.process);
      expect(Object.keys(process.scenarios)).toEqual(['__proto__.scenario.json', 'constructor.scenario.json']);
      expect(Object.keys(process.scenarioRevisions)).toEqual(Object.keys(process.scenarios));
      expect(Object.getPrototypeOf(process.scenarios)).toBe(Object.prototype);
    }
  });
});

describe('deleteProcessVersions', () => {
  it('takes out every version of the process, released ones included', async () => {
    const made = await createVersion(HOTEL, read, CHECK_IN, NEW);
    const out = deleteProcessVersions(frozenDeep(structuredClone(made.document)), CHECK_IN);
    expect(out.deleted).toEqual([ARCHIVED, RELEASED, made.id].sort());
    expect(out.document.versions!.map((v) => v.id)).toEqual([GONE, BILLING_2026]);
    expect(out.document).not.toHaveProperty('versionContents');
    expect(deleteProcessVersions(HOTEL, CHECK_IN).deleted).toEqual(['constructor', 'version-4k9w2m7q1z8c']);
  });

  it('returns the same document for a process without versions', () => {
    for (const process of ['process-none00000000', '__proto__', 'constructor']) {
      const out = deleteProcessVersions(HOTEL, process);
      expect(out.document).toBe(HOTEL);
      expect(out.deleted).toEqual([]);
    }
  });

  it('keeps a card that could not be read, with its files', async () => {
    const broken = decodeLilaArchive(await versionsHotelLila({ [cardEntry(ARCHIVED)]: '{' }));
    const out = deleteProcessVersions(broken.document, CHECK_IN);
    expect(out.deleted).toEqual([RELEASED]);
    const entries = Object.keys(unzipSync(encodeLila(out.document, broken.preserved)));
    expect(entries.filter((name) => name.startsWith('records/process-version/constructor'))).toHaveLength(3);
    expect(entries.filter((name) => name.includes(RELEASED))).toEqual([]);
  });
});

it('replaceWith, removeReferences and adopting an id leave every version byte for byte (§ 3.4)', async () => {
  const receptionist = 'role-h5rc9p4t1n6s';
  const other = HOTEL.catalog!.find((o) => o.type === 'role' && o.id !== receptionist)!.id;
  const made = await withDraftSaved();
  const unresolved = { ...made, catalog: made.catalog!.filter((o) => o.id !== receptionist) };
  const changed = [
    await deleteCatalogObject(made, { id: receptionist, replaceWith: other }),
    await deleteCatalogObject(made, { id: receptionist, removeReferences: true }),
    await adoptReference(unresolved, { type: 'role', ref: receptionist }),
  ];
  const before = unzipSync(encodeLila(made, preserved));
  for (const { document } of changed) {
    expect(document.versions).toBe(made.versions);
    expect(document.versionContents).toBe(made.versionContents);
    const after = unzipSync(encodeLila(document, preserved));
    for (const name of Object.keys(before).filter((n) => n.startsWith('records/'))) expect(after[name], name).toEqual(before[name]);
  }
});
