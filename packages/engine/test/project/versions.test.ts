/**
 * The cards of saved versions (#1222, RM-09 §§ 2.1, 2.2, 2.4, 2.5) in memory and in the `.lila`. The
 * folder half: `project-fs/versions.test.ts`; the MCP tools: `packages/mcp/test/versions-round-trip.test.ts`.
 */
import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  decodeLilaArchive, encodeLila, formatVersionOf, isVersionCard, newVersionId, processesOf, readProjectDocument, versionCardText,
  withProcesses, withAttachments, withoutSavedVersionContents, isExpired, readVersion, versionFileReader, versionsOf, versionWarnings, type ProjectDocument, type VersionCard,
} from '../../src/project/index.js';
import { attachmentsHotelEntries } from './fixtures/attachments-hotel.js';
import { ARCHIVED, BILLING_2026, contentOf, filesWithout, ODD, ODD_FILES, withOddVersion, cardEntry, frozenEntry, GONE, IDS, overBoundsCards, RELEASED, versionsHotel, versionsHotelLila, type VersionsHotel } from './fixtures/versions-hotel.js';

const hotel: VersionsHotel = await versionsHotel();
const archive = await versionsHotelLila();

const open = (bytes: Uint8Array) => decodeLilaArchive(bytes);
const bytesOf = (archive: Uint8Array, name: string): Uint8Array => unzipSync(archive)[name]!;
const textOf = (archive: Uint8Array, name: string): string => strFromU8(bytesOf(archive, name));
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const cardOf = (document: ProjectDocument, id: string): VersionCard => document.versions!.find((v) => v.id === id)!;
const changed = (document: ProjectDocument, id: string, fields: Record<string, unknown>): ProjectDocument =>
  ({ ...document, versions: document.versions!.map((v) => (v.id === id ? { ...v, ...fields } : v)) });
const released = (): Record<string, unknown> => JSON.parse(hotel.files[cardEntry(RELEASED)]!) as Record<string, unknown>;
const frozen = (): string[] => Object.keys(hotel.files).filter((name) => !IDS.some((id) => name === cardEntry(id)));
/** Every entry of `a` but `except` is in `b` with the same bytes, and no other. */
function expectSameEntries(a: Uint8Array, b: Uint8Array, except: readonly string[] = []): void {
  const [left, right] = [unzipSync(a), unzipSync(b)];
  expect(Object.keys(right)).toEqual(Object.keys(left));
  for (const name of Object.keys(left)) if (!except.includes(name)) expect(sha(right[name]!), name).toBe(sha(left[name]!));
}

it('the fixture has the frozen files of the issue and cards in canonical form', () => {
  const figures = frozen().map((name) => [name.slice('records/process-version/'.length), strToU8(hotel.files[name]!).length, sha(strToU8(hotel.files[name]!)).slice(0, 8)]);
  expect(figures).toEqual([
    [`${ARCHIVED}/model.bpmn`, 4313, 'b5b63feb'],
    [`${ARCHIVED}/as-is.scenario.json`, 1377, '85d99788'],
    [`${RELEASED}/model.bpmn`, 4261, '8c9b8ee8'],
    [`${RELEASED}/as-is.scenario.json`, 1377, '85d99788'],
    [`${RELEASED}/to-be.scenario.json`, 200, 'eee6fc9c'],
    [`${GONE}/model.bpmn`, 1295, 'c561ffa6'],
    [`${BILLING_2026}/model.bpmn`, 1291, 'aff8a300'],
  ]);
  for (const card of hotel.cards) expect(versionCardText(card)).toBe(hotel.files[cardEntry(card.id)]);
});

describe('the cards are part of the document (§ 2.5)', () => {
  it('loads the four cards by id and keeps the seven frozen files beside the document', () => {
    const { document, preserved } = open(archive);
    expect(document.versions!.map((v) => v.id)).toEqual(IDS);
    expect(document.versions).toEqual([...hotel.cards].sort((a, b) => (a.id < b.id ? -1 : 1)));
    expect(document.problems).toBeUndefined();
    expect(Object.keys(preserved.entries).sort()).toEqual(frozen().sort());
    expect(formatVersionOf(document)).toBe(3);
  });

  it('writes the archive it would write with the eleven files as kept entries', () => {
    const { document, preserved } = open(archive);
    const { versions: _versions, ...without } = document;
    const cards = Object.fromEntries(IDS.map((id) => [cardEntry(id), bytesOf(archive, cardEntry(id))]));
    // As the base reads it: a card it never loaded is no card it can take for deleted.
    const objects = Object.fromEntries(Object.entries(preserved.objects).filter(([name]) => !Object.hasOwn(cards, name)));
    const kept = encodeLila(without, { ...preserved, objects, entries: { ...preserved.entries, ...cards } });
    expect(sha(encodeLila(document, preserved))).toBe(sha(kept));
  });

  it('keeps the bytes of a card formatted by hand until it changes, then writes it in canonical form', () => {
    const card = released();
    const files = (card['files'] as Record<string, unknown>[]).map((file, at) => (at === 0 ? { checked: true, ...file, 1: 'one' } : file));
    // Another key order, one line, unknown fields a newer build could write.
    const hand = `{"x": 1, "constructor": "c", "__proto__": {"a": [1]}, "7": null, ${JSON.stringify({ ...card, files }).slice(1)}`;
    const source = withCard(hand);
    const { document, preserved } = open(source);
    expect(document.problems).toBeUndefined();
    expect(textOf(encodeLila(document, preserved), cardEntry(RELEASED))).toBe(hand);
    // The browser's mirror and the desktop IPC copy the document.
    for (const copy of [structuredClone(document), JSON.parse(JSON.stringify(document)) as ProjectDocument]) {
      expect(textOf(encodeLila(copy, preserved), cardEntry(RELEASED))).toBe(hand);
    }

    const written = textOf(encodeLila(changed(document, RELEASED, { name: '1.0 final' }), preserved), cardEntry(RELEASED));
    expect(written.startsWith('{\n  "formatVersion": 1,\n  "type": "process-version",\n')).toBe(true);
    expect(written).toContain('  "name": "1.0 final",\n');
    expect(written.endsWith('\n  ],\n  "7": null,\n  "x": 1,\n  "constructor": "c",\n  "__proto__": {\n    "a": [\n      1\n    ]\n  }\n}\n')).toBe(true);
    expect(written).toMatch(/"sha256": "[0-9a-f]{64}",\n {6}"1": "one",\n {6}"checked": true\n {4}\}/);
  });

  it('writes a changed card and leaves every other entry as it was', () => {
    const { document, preserved } = open(archive);
    const next = encodeLila(changed(document, RELEASED, { name: 'Version one' }), preserved);
    expectSameEntries(encodeLila(document, preserved), next, [cardEntry(RELEASED)]);
    expect(textOf(next, cardEntry(RELEASED))).toBe(hotel.files[cardEntry(RELEASED)]!.replace('"name": "1.0"', '"name": "Version one"'));
  });

  it('writes a name trimmed', () => {
    const { document, preserved } = open(archive);
    const next = open(encodeLila(changed(document, RELEASED, { name: '  2.0 ' }), preserved));
    expect(cardOf(next.document, RELEASED).name).toBe('2.0');
  });

  it('a card nested very deep opens and is saved unchanged', () => {
    const deep = `${'['.repeat(50_000)}${']'.repeat(50_000)}`;
    const source = withCard(`{"deep":${deep},${JSON.stringify(released()).slice(1)}`);
    const { document, preserved } = open(source);
    expect(textOf(encodeLila(document, preserved), cardEntry(RELEASED))).toContain(deep);
  });

  it('reads and writes the version called constructor like any other', () => {
    const { document, preserved } = open(archive);
    expect(cardOf(document, ARCHIVED).name).toBe('Before the audit');
    const next = open(encodeLila(changed(document, ARCHIVED, { note: 'Kept.' }), preserved));
    expect(cardOf(next.document, ARCHIVED)).toEqual({ ...cardOf(document, ARCHIVED), note: 'Kept.' });
  });

  it('version 1 and version 2 archives with the files added by hand are written as version 3', () => {
    const base = hotel.document;
    const [first, second] = processesOf(base);
    const { formatVersion: _v, catalog: _c, processes: _p, process: _q, ...one } = base;
    const two = withProcesses(one, [{ ...first!, id: undefined }, { ...second!, id: undefined }] as never);
    for (const [version, plain] of [[1, one], [2, two]] as const) {
      const source = encodeLila(plain as ProjectDocument);
      expect((JSON.parse(textOf(source, 'lila-project.json')) as { version: number }).version).toBe(version);
      const entries = unzipSync(source);
      for (const [name, text] of Object.entries(hotel.files)) entries[name] = strToU8(text);
      const { document, preserved } = open(zip(entries));
      expect(document.versions).toHaveLength(4);
      expect(document.formatVersion).toBe(3);
      const next = encodeLila(document, preserved);
      expect((JSON.parse(textOf(next, 'lila-project.json')) as { version: number }).version).toBe(3);
      for (const [name, text] of Object.entries(hotel.files)) expect(textOf(next, name), name).toBe(text);
    }
  });

  it('a repository left with one process and one version is written as version 3', () => {
    const { document, preserved } = open(archive);
    const one = withProcesses({ ...document, versions: [cardOf(document, RELEASED)] }, [processesOf(document)[0]!]);
    const next = encodeLila(one, preserved);
    expect((JSON.parse(textOf(next, 'lila-project.json')) as { version: number }).version).toBe(3);
    expect(open(next).document.versions!.map((v) => v.id)).toEqual([RELEASED]);
    const { formatVersion: _v, catalog: _c, ...bare } = one;
    expect(formatVersionOf(bare as ProjectDocument)).toBe(3);
  });
});

/** The fixture with `content` as the card of the released version. */
function withCard(content: string | Uint8Array, entry = cardEntry(RELEASED)): Uint8Array<ArrayBuffer> {
  const entries = unzipSync(archive);
  entries[entry] = typeof content === 'string' ? strToU8(content) : content;
  return zip(entries);
}
function zip(entries: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
  return zipSync(entries) as Uint8Array<ArrayBuffer>;
}

const NOT_LOADED = ' Not loaded; kept as is.';
const BAD_NAME = 'the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).';
const invalid = (field: string): string => `"${field}" is not valid.`;
const file = (name: string, more: Record<string, unknown> = {}) => ({ name, size: 1, sha256: 'a'.repeat(64), ...more });
const MODEL = file('model.bpmn');

describe('a card with anything invalid is excluded, explained and kept (§ 2.4)', () => {
  const faults: readonly (readonly [string, Record<string, unknown>, string])[] = [
    ['another formatVersion', { formatVersion: 2 }, '"formatVersion" 2 is not understood by this version.'],
    ['formatVersion as text', { formatVersion: '1' }, '"formatVersion" "1" is not understood by this version.'],
    ['no formatVersion', { formatVersion: undefined }, invalid('formatVersion')],
    ['another type', { type: 'map' }, invalid('type')],
    ['the id of another file', { id: 'constructor' }, invalid('id')],
    ['a process that is no id', { process: 'Check in' }, invalid('process')],
    ['processName that is no text', { processName: null }, invalid('processName')],
    ['name of 121 code points', { name: '😀'.repeat(121) }, invalid('name')],
    ['name of spaces', { name: '   ' }, invalid('name')],
    ['name with a tab', { name: 'a\tb' }, invalid('name')],
    ['name ending in a line break', { name: '1.0\n' }, invalid('name')],
    ['createdAt without a time', { createdAt: '2026-12-02' }, invalid('createdAt')],
    ['createdAt with an offset', { createdAt: '2026-12-02T09:30:00+01:00' }, invalid('createdAt')],
    ['createdAt on 30 February', { createdAt: '2026-02-30T09:30:00Z' }, invalid('createdAt')],
    ['createdAt at hour 24', { createdAt: '2026-12-02T24:00:00Z' }, invalid('createdAt')],
    ['a state a newer build adds', { state: 'retired' }, invalid('state')],
    ['releasedOn that is no date', { releasedOn: '4 December' }, invalid('releasedOn')],
    ['validUntil 2026-02-30', { validUntil: '2026-02-30' }, invalid('validUntil')],
    ['validUntil null', { validUntil: null }, invalid('validUntil')],
    ['note of 2,001 code points', { note: 'x'.repeat(2001) }, invalid('note')],
    ['files that is no list', { files: {} }, invalid('files')],
    ['no files', { files: [] }, invalid('files')],
    ['no model.bpmn', { files: [file('as-is.scenario.json')] }, invalid('files')],
    ['model.bpmn second', { files: [file('as-is.scenario.json'), MODEL] }, invalid('files')],
    ['model.bpmn twice', { files: [MODEL, MODEL] }, invalid('files')],
    ['Base and base', { files: [MODEL, file('Base.scenario.json'), file('base.scenario.json')] }, invalid('files')],
    ['scenarios out of order', { files: [MODEL, file('b.scenario.json'), file('a.scenario.json')] }, invalid('files')],
    ['a path above the folder', { files: [MODEL, file('../x.scenario.json')] }, invalid('files')],
    ['a folder in a name', { files: [MODEL, file('a/x.scenario.json')] }, invalid('files')],
    ['a backslash', { files: [MODEL, file('a\\x.scenario.json')] }, invalid('files')],
    ['a drive letter', { files: [MODEL, file('c:x.scenario.json')] }, invalid('files')],
    ['another kind of file', { files: [MODEL, file('notes.txt')] }, invalid('files')],
    ['a scenario without a name', { files: [MODEL, file('.scenario.json')] }, invalid('files')],
    ['a negative size', { files: [file('model.bpmn', { size: -1 })] }, invalid('files')],
    ['a size that is no integer', { files: [file('model.bpmn', { size: 1.5 })] }, invalid('files')],
    ['a digest in capitals', { files: [file('model.bpmn', { sha256: 'A'.repeat(64) })] }, invalid('files')],
    ['an entry that is no object', { files: ['model.bpmn'] }, invalid('files')],
    ['two faults, the first of the table', { note: 7, processName: 7 }, invalid('processName')],
    ['another formatVersion and a fault', { formatVersion: 3, type: 'x' }, '"formatVersion" 3 is not understood by this version.'],
  ];
  const card = (fields: Record<string, unknown>): string => JSON.stringify({ ...released(), ...fields });
  const rows: readonly (readonly [string, string, string | Uint8Array, string | null])[] = [
    ['not JSON', cardEntry(RELEASED), '{not json', null],
    ['git conflict marks', cardEntry(RELEASED), '<<<<<<< HEAD\n{}\n', null],
    ['not UTF-8', cardEntry(RELEASED), Uint8Array.of(0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d), null],
    ['not an object', cardEntry(RELEASED), '[]', 'the content is not a JSON object.'],
    ['a name with a capital', 'records/process-version/Version-1.json', card({ id: 'Version-1' }), BAD_NAME],
    ['the name __proto__', 'records/process-version/__proto__.json', card({ id: '__proto__' }), BAD_NAME],
    ['no name', 'records/process-version/.json', card({}), BAD_NAME],
    ['a bad name and another formatVersion', 'records/process-version/A.json', card({ formatVersion: 2 }), BAD_NAME],
    ...faults.map(([what, fields, text]) => [what, cardEntry(RELEASED), card(fields), text] as const),
    // Not parsed at all (#1080): without the bounds, a small archive costs gigabytes.
    ...overBoundsCards(hotel).map(([what, content, reason]) => [what, cardEntry(RELEASED), content, reason] as const),
  ];

  it.each(rows)('%s', (_what, entry, content, detail) => {
    const source = withCard(content, entry);
    const { document, preserved } = open(source);
    expect(document.problems).toHaveLength(1);
    expect(document.problems![0]!.file).toBe(entry);
    if (detail === null) expect(document.problems![0]!.message.endsWith(NOT_LOADED)).toBe(true);
    else expect(document.problems![0]!.message).toBe(`${detail}${NOT_LOADED}`);
    expect(document.versions!.map((v) => v.id)).toEqual(entry === cardEntry(RELEASED) ? IDS.filter((id) => id !== RELEASED) : IDS);
    expect(sha(bytesOf(encodeLila(document, preserved), entry))).toBe(sha(bytesOf(source, entry)));
  });

  it('accepts what is at the limits: 120 and 2,000 code points, an empty processName, dates the state does not print', () => {
    const fields = { name: `  ${'😀'.repeat(120)}  `, note: '😀'.repeat(2000), processName: '', state: 'draft', createdAt: '2026-12-02T09:30:00Z' };
    const { document } = open(withCard(card(fields)));
    expect(document.problems).toBeUndefined();
    expect(cardOf(document, RELEASED)).toMatchObject(fields);
  });

  it('frozen files without a card file give one line per folder', () => {
    const entries = unzipSync(archive);
    delete entries[cardEntry(GONE)];
    entries['records/process-version/__proto__/model.bpmn'] = strToU8('<a/>');
    entries['records/process-version/__proto__/deeper/x'] = strToU8('x');
    // A file beside the cards is nobody's folder.
    entries['records/process-version/notes.txt'] = strToU8('x');
    const source = zip(entries);
    const { document, preserved } = open(source);
    expect(document.problems).toEqual([
      { file: 'records/process-version/__proto__/', message: 'no version file __proto__.json; its files are kept as they are.' },
      { file: `records/process-version/${GONE}/`, message: `no version file ${GONE}.json; its files are kept as they are.` },
    ]);
    const next = encodeLila(document, preserved);
    for (const name of [frozenEntry(GONE, 'model.bpmn'), 'records/process-version/__proto__/deeper/x', 'records/process-version/notes.txt']) {
      expect(textOf(next, name), name).toBe(textOf(source, name));
    }
  });
});

describe('a writer never writes what § 2.4 would exclude', () => {
  it('refuses a card that is not one, or two of one id', () => {
    const { document, preserved } = open(archive);
    expect(() => encodeLila(changed(document, RELEASED, { name: ' ' }), preserved)).toThrow('not a Lila project document');
    const twice = { ...document, versions: [...document.versions!, cardOf(document, RELEASED)] };
    expect(() => readProjectDocument(twice)).toThrow('not a Lila project document');
    expect(() => readProjectDocument({ ...document, versions: {} })).toThrow('not a Lila project document');
    expect(isVersionCard(cardOf(document, ARCHIVED))).toBe(true);
    expect(isVersionCard({})).toBe(false);
  });

  it('never writes over a card file that was excluded', () => {
    const { document, preserved } = open(withCard('{broken'));
    const card = hotel.cards.find((c) => c.id === RELEASED)!;
    expect(() => encodeLila({ ...document, versions: [...document.versions!, card] }, preserved)).toThrow(
      `the version file ${cardEntry(RELEASED)} could not be read; fix it by hand first. Nothing was written.`,
    );
  });
});

it('a new id has the grammar of an object id and is not taken', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 100; i++) ids.add(newVersionId(ids));
  expect(ids.size).toBe(100);
  for (const id of ids) expect(id).toMatch(/^version-[0-9a-z]{12}$/);
});

describe('the frozen files (#1223, §§ 2.5, 3.3)', () => {
  const entriesOf = (bytes: Uint8Array): Record<string, string> =>
    Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, content]) => [name, strFromU8(content)]));
  const records = (bytes: Uint8Array): Record<string, string> =>
    Object.fromEntries(Object.entries(entriesOf(bytes)).filter(([name]) => name.startsWith('records/')));
  const without = (document: ProjectDocument, id: string): ProjectDocument => ({ ...document, versions: document.versions!.filter((v) => v.id !== id) });

  it('writes versionContents as the files the card names, and the same bytes once they are dropped', async () => {
    const lacking = await versionsHotelLila(Object.fromEntries(Object.entries(hotel.files).filter(([n]) => n.includes(RELEASED)).map(([n]) => [n, null])));
    const { preserved } = open(lacking);
    const { document } = open(archive);
    const pending = { ...document, versionContents: { [RELEASED]: contentOf(hotel, RELEASED) } };
    const first = encodeLila(pending, preserved);
    expect(records(first)).toEqual(hotel.files);
    const read = open(first);
    expect(read.document.versionContents).toBeUndefined();
    const after = withoutSavedVersionContents(pending, pending);
    expect(after).not.toHaveProperty('versionContents');
    expectSameEntries(first, encodeLila(after, read.preserved));
    // Kept in the document over the files that were written: the same again, never refused.
    expectSameEntries(first, encodeLila(pending, read.preserved));
  });

  it('keeps the contents of a version created while the save was running', () => {
    const { document } = open(archive);
    const saved = { ...document, versionContents: { [RELEASED]: contentOf(hotel, RELEASED) } };
    const now = { ...saved, versionContents: { ...saved.versionContents, [ARCHIVED]: contentOf(hotel, ARCHIVED) } };
    expect(withoutSavedVersionContents(now, saved).versionContents).toEqual({ [ARCHIVED]: contentOf(hotel, ARCHIVED) });
  });

  it('a deleted version leaves with its card and its files and nothing else', async () => {
    const notes = frozenEntry(ARCHIVED, 'notes.txt');
    const { document, preserved } = open(await versionsHotelLila({ [notes]: 'mine' }));
    const before = encodeLila(document, preserved);
    const after = encodeLila(without(document, ARCHIVED), preserved);
    expect(records(after)).toEqual({ ...filesWithout(hotel, ARCHIVED), [notes]: 'mine' });
    expect(Object.keys(entriesOf(after)).sort()).toEqual(
      Object.keys(entriesOf(before)).filter((n) => n !== cardEntry(ARCHIVED) && (n === notes || !n.startsWith(frozenEntry(ARCHIVED, '')))).sort(),
    );
  });

  it('a version whose card is excluded keeps its files when another one of its process is deleted', async () => {
    const { document, preserved } = open(await versionsHotelLila({ [cardEntry(ARCHIVED)]: '{broken' }));
    const out = records(encodeLila(without(document, RELEASED), preserved));
    expect(out).toEqual({ ...filesWithout(hotel, RELEASED), [cardEntry(ARCHIVED)]: '{broken' });
  });

  it('writes, reads and deletes the scenarios constructor and __proto__ like any other (#762)', () => {
    const { document, preserved } = open(archive);
    const bytes = encodeLila(withOddVersion(document, hotel), preserved);
    for (const [name, text] of Object.entries(ODD_FILES)) expect(textOf(bytes, name), name).toBe(text);
    const read = open(bytes);
    expect(read.document.versions!.map((v) => v.id)).toContain(ODD);
    expect(records(encodeLila(without(read.document, ODD), read.preserved))).toEqual(hotel.files);
  });

  it.each<[string, unknown]>([
    ['not an object', []],
    ['a version without a card', { 'version-000000000000': { model: 'x', scenarios: {} } }],
    ['a name the card does not have', { [ARCHIVED]: { model: 'x', scenarios: { 'other.scenario.json': '{}' } } }],
    ['a path', { [ARCHIVED]: { model: 'x', scenarios: { '../../model.bpmn': 'x' } } }],
    ['the model as a scenario', { [ARCHIVED]: { model: 'x', scenarios: { 'model.bpmn': 'x' } } }],
    ['no text', { [ARCHIVED]: { model: 1, scenarios: {} } }],
    ['__proto__', JSON.parse('{ "__proto__": { "model": "x", "scenarios": {} } }')],
  ])('refuses versionContents that is %s', (_what, versionContents) => {
    const { document } = open(archive);
    expect(() => encodeLila({ ...document, versionContents } as ProjectDocument)).toThrow('not a Lila project document');
  });

  it('leaves the attached files and the other kept entries as they are', async () => {
    const attached = attachmentsHotelEntries();
    const extra = Object.fromEntries(Object.entries(attached).filter(([n]) => n.startsWith('attachments/') && !n.endsWith('.DS_Store')));
    const { document, preserved } = open(await versionsHotelLila(extra));
    const added = encodeLila(withOddVersion(document, hotel), withAttachments(document, preserved, {}));
    const read = open(added);
    const deleted = encodeLila(without(read.document, ODD), read.preserved);
    for (const bytes of [added, deleted]) {
      for (const [name, content] of Object.entries(extra)) expect(sha(bytesOf(bytes, name)), name).toBe(sha(content));
    }
  });
});

describe('the content of a version (#1224, §§ 2.3, 2.4, 4.3)', () => {
  const M1 = hotel.files[frozenEntry(RELEASED, 'model.bpmn')]!;
  const files = ['model.bpmn', 'as-is.scenario.json', 'to-be.scenario.json'];
  const readWith = async (extra: Record<string, string | null> = {}, id = RELEASED) => {
    const { document, preserved } = open(await versionsHotelLila(extra));
    return readVersion(document, versionFileReader(preserved), id);
  };
  const entry = (name: string): string => frozenEntry(RELEASED, name);
  const oneByte = M1.replace('Verify booking', 'Verify bookinG');

  it('is ok, with the texts, also with CR LF line ends', async () => {
    const read = await readWith();
    expect(read).toMatchObject({ integrity: 'ok', files: files.map((name) => ({ name, integrity: 'ok' })) });
    expect(read.content!.model).toBe(M1);
    expect(Object.keys(read.content!.scenarios)).toEqual(files.slice(1));
    const crlf = Object.fromEntries(files.map((name) => [entry(name), hotel.files[entry(name)]!.replaceAll('\n', '\r\n')]));
    expect((await readWith(crlf)).integrity).toBe('ok');
  });

  it('is changed or missing by file; a file the card does not name changes nothing', async () => {
    const one = await readWith({ [entry('model.bpmn')]: oneByte, [entry('notes.txt')]: 'x' });
    expect(one.integrity).toBe('changed');
    expect(one.files.map((f) => f.integrity)).toEqual(['changed', 'ok', 'ok']);
    expect(one.content!.model).toBe(oneByte);
    const gone = await readWith({ [entry('to-be.scenario.json')]: null });
    expect(gone).toMatchObject({ integrity: 'missing', files: [{ integrity: 'ok' }, { integrity: 'ok' }, { integrity: 'missing' }] });
    expect(gone).not.toHaveProperty('content');
    expect((await readWith({ [entry('to-be.scenario.json')]: null, [entry('model.bpmn')]: oneByte })).integrity).toBe('missing');
  });

  it('counts what versionContents still holds, scenarios called __proto__ and constructor included', async () => {
    const { document } = open(archive);
    const read = await readVersion(withOddVersion(document, hotel), async () => null, ODD);
    expect(read.integrity).toBe('ok');
    expect(Object.keys(read.content!.scenarios).sort()).toEqual(['__proto__.scenario.json', 'constructor.scenario.json']);
  });

  it('refuses an id with no card, and one whose card was excluded', async () => {
    await expect(readWith({}, 'version-none')).rejects.toMatchObject({ code: 'LILA-VERSION', reason: 'no-version', message: 'E-VERSION: there is no version version-none.' });
    const broken = readWith({ [cardEntry(RELEASED)]: '{' });
    await expect(broken).rejects.toMatchObject({ reason: 'unreadable-card', params: [cardEntry(RELEASED)] });
  });

  it('lists the versions of a process, newest first and then the larger id', () => {
    const { document } = open(archive);
    expect(versionsOf(document, 'process-h1chk1n0a2b3').map((v) => v.name)).toEqual(['1.0', 'Before the audit']);
    const same = changed(document, ARCHIVED, { createdAt: cardOf(document, RELEASED).createdAt });
    expect(versionsOf(same, 'process-h1chk1n0a2b3').map((v) => v.id)).toEqual([RELEASED, ARCHIVED]);
    expect(versionsOf(document)).toHaveLength(4);
  });

  it('is expired the day after validUntil, only when released', () => {
    const { document } = open(archive);
    const billing = cardOf(document, BILLING_2026);
    expect(isExpired(billing, '2026-12-31')).toBe(false);
    expect(isExpired(billing, '2027-01-01')).toBe(true);
    for (const id of [ARCHIVED, GONE]) expect(isExpired({ ...cardOf(document, id), validUntil: '2000-01-01' }, '2999-01-01')).toBe(false);
  });

  it('warns per damaged file and per process with two released versions, in that order', async () => {
    const { document, preserved } = open(await versionsHotelLila({ [entry('model.bpmn')]: oneByte, [entry('to-be.scenario.json')]: null }));
    const gone = changed(changed(document, ARCHIVED, { state: 'released' }), GONE, { state: 'released' });
    const two = { ...gone, versions: [...gone.versions!, { ...cardOf(gone, GONE), id: 'version-zzz' }] };
    const warnings = await versionWarnings(two, versionFileReader(preserved));
    const card = cardEntry(RELEASED);
    expect(warnings.map((w) => w.message)).toEqual([
      `${card}: model.bpmn changed after the version was created.`,
      `${card}: to-be.scenario.json is missing; the version cannot be opened.`,
      `${cardEntry('version-zzz')}: model.bpmn is missing; the version cannot be opened.`,
      `2 versions of Check-in are released: constructor, ${RELEASED}. None counts as the released one until the others are archived.`,
      `2 versions of Night audit are released: ${GONE}, version-zzz. None counts as the released one until the others are archived.`,
    ]);
    expect(Object.keys(warnings[0]!)).toEqual(['code', 'file', 'version', 'message']);
    expect(Object.keys(warnings[3]!)).toEqual(['code', 'process', 'versions', 'message']);
    const blank = changed(changed(two, GONE, { processName: ' ' }), 'version-zzz', { processName: ' ' });
    expect((await versionWarnings(blank, versionFileReader(preserved))).at(-1)!.message).toContain('versions of process-h9n1ghtaud1t are released');
  });
});
