/**
 * The quality records and their switch in the document (#1291, `docs/QUALITY_RECORDS.md` §§ 2, 3.1): the
 * file rules, the canonical text and the archive. The folder, the save paths and the outputs that do
 * not change: `project-fs/quality.test.ts`; the MCP tools: `packages/mcp/test/quality-round-trip.test.ts`.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  formatVersionOf,
  isQualityEntry,
  isQualityRecord,
  isQualitySettings,
  newQualityId,
  processesOf,
  qualityEnabled,
  qualityFileText,
  qualityRecordEntry,
  qualityRecordPath,
  readProjectDocument,
  withProcesses,
  withQualityRecords,
  type LilaPreserved,
  type ProjectDocument,
  type QualityRecord,
} from '../../src/project/index.js';
import { hotelPoolsRepository } from './fixtures/hotel-pools.js';
import {
  ACTION_VERIFIED,
  AUDIT_DONE,
  CHECK_IN,
  entryOf,
  EXCLUDED_QUALITY,
  fileText,
  FINDING,
  hotelArchive,
  nested,
  QUALITY_FILES,
  QUALITY_RECORDS,
  qualityHotel,
  SWITCH_ENTRY,
  withField,
} from './fixtures/quality-hotel.js';

const AUDIT = QUALITY_RECORDS.find((r) => r.id === AUDIT_DONE)!;
const FOUND = QUALITY_RECORDS.find((r) => r.id === FINDING)!;
const ACTION = QUALITY_RECORDS.find((r) => r.id === ACTION_VERIFIED)!;
const AUDIT_ENTRY = entryOf(AUDIT.type, AUDIT.id);

const textsOf = (archive: Uint8Array): Record<string, string> =>
  Object.fromEntries(Object.entries(unzipSync(archive)).filter(([name]) => name.startsWith('records/')).map(([name, bytes]) => [name, strFromU8(bytes)]));
/** `document` with the record of the same type and id as `record` replaced by it. */
const put = (document: ProjectDocument, record: QualityRecord): ProjectDocument =>
  withQualityRecords(document, [...(document.qualityRecords ?? []).filter((r) => qualityRecordPath(r) !== qualityRecordPath(record)), record]);
/** What a save writes for a new record with these fields. */
const written = (record: unknown): string => textsOf(encodeLila(put(qualityHotel(), record as QualityRecord)))[qualityRecordPath(record as QualityRecord)]!;
/** The text of an archive's `entry` after `change`, with the bytes it was read from at hand. */
function saved(content: string, change: (document: ProjectDocument) => ProjectDocument = (d) => d): string {
  const { document, preserved } = decodeLilaArchive(hotelArchive({ [AUDIT_ENTRY]: content }));
  return textsOf(encodeLila(change(document), preserved))[AUDIT_ENTRY]!;
}

describe('the archive', () => {
  it('loads the fixture whole, says nothing, and writes the same eight entries', () => {
    for (const archive of [hotelArchive(QUALITY_FILES), encodeLila(qualityHotel())]) {
      const { document, preserved } = decodeLilaArchive(archive);
      expect(document.qualityRecords).toEqual(QUALITY_RECORDS);
      expect(document.quality).toEqual({ formatVersion: 1, enabled: true });
      expect(document.problems).toBeUndefined();
      expect(Object.keys(preserved.entries).filter(isQualityEntry)).toEqual([]);
      const once = encodeLila(document, preserved);
      expect(textsOf(once)).toEqual(QUALITY_FILES);
      expect(encodeLila(decodeLila(once))).toEqual(once);
      // Without the bytes they were read from, the canonical text is the same.
      expect(textsOf(encodeLila(document))).toEqual(QUALITY_FILES);
    }
  });

  it('gives the bytes of § 2.3 and the sizes of the issue', () => {
    expect(Object.values(QUALITY_FILES).map((text) => strToU8(text).length)).toEqual([365, 374, 388, 277, 344, 408, 784, 44]);
  });

  it.each(EXCLUDED_QUALITY)('%s: explained, not loaded, kept byte for byte', (_what, entry, content, detail) => {
    const bytes = typeof content === 'string' ? strToU8(content) : content;
    const { document, preserved } = decodeLilaArchive(hotelArchive({ [entry]: content }));
    expect(document.qualityRecords).toBeUndefined();
    expect(document.problems).toHaveLength(1);
    const { file, message } = document.problems![0]!;
    expect(file).toBe(entry);
    if (detail === null) expect(message).toMatch(/.+ Not loaded; kept as is\.$/);
    else expect(message).toBe(`${detail} Not loaded; kept as is.`);
    expect(Buffer.from(preserved.entries[entry]!).equals(Buffer.from(bytes))).toBe(true);
    expect(Buffer.from(unzipSync(encodeLila(document, preserved))[entry]!).equals(Buffer.from(bytes))).toBe(true);
  });

  it('a file of exactly 1 MiB loads', () => {
    const text = JSON.stringify(AUDIT);
    const content = `${text}${' '.repeat(1_048_576 - text.length)}`;
    expect(decodeLila(hotelArchive({ [AUDIT_ENTRY]: content })).qualityRecords).toEqual([AUDIT]);
    expect(saved(content)).toBe(content);
  });

  it('an unknown field that holds 63 lists loads, and is kept', () => {
    const content = withField(AUDIT, nested(63));
    expect(decodeLila(hotelArchive({ [AUDIT_ENTRY]: content })).problems).toBeUndefined();
    expect(saved(content)).toBe(content);
    expect(JSON.parse(saved(content, (d) => put(d, { ...d.qualityRecords![0]!, state: 'cancelled' })))).toMatchObject({ later: JSON.parse(nested(63)) as unknown });
  });

  it('limits are counted in code points, and a repeat counts once', () => {
    const targets = Array.from({ length: 50 }, (_, i) => ({ process: CHECK_IN, element: `Task_${i}` }));
    const evidenceRefs = Array.from({ length: 50 }, (_, i) => `document-${i}`);
    for (const change of [
      { name: '𝒳'.repeat(200) },
      { description: '𝒳'.repeat(4000) },
      { description: 'a\tb\r\nc\u2028d' },
      { about: [{ process: CHECK_IN, element: '𝒳'.repeat(200) }] },
      { about: [...targets, targets[0]] },
      { evidenceRefs: [...evidenceRefs, 'document-0'] },
    ]) expect(decodeLila(hotelArchive({ [AUDIT_ENTRY]: fileText({ ...AUDIT, ...change }) })).problems).toBeUndefined();
  });

  it('what is wrong only against something else loads without a line', () => {
    const files = {
      [entryOf('quality-audit', 'a')]: fileText({ formatVersion: 1, type: 'quality-audit', id: 'a', name: 'A', state: 'done', about: [{ process: 'gone', version: 'gone' }, { object: { type: 'role', id: 'gone' } }] }),
      [entryOf('quality-action', 'a')]: fileText({ ...ACTION, id: 'a', state: 'open', findingRefs: ['gone'], ownerRef: 'gone' }),
      [entryOf('quality-finding', 'a')]: fileText({ ...FOUND, id: 'a', closedOn: '2020-01-01' }),
    };
    const { document, preserved } = decodeLilaArchive(hotelArchive(files));
    // One id in three types is three records.
    expect(document.qualityRecords!.map((r) => `${r.type}/${r.id}`)).toEqual(['quality-action/a', 'quality-audit/a', 'quality-finding/a']);
    expect(document.problems).toBeUndefined();
    expect(textsOf(encodeLila(document, preserved))).toEqual(files);
  });

  it('a field its type does not have is an unknown field: loaded and kept', () => {
    const odd = { ...ACTION, closedOn: 'never', cause: 4, auditRef: null };
    const { document, preserved } = decodeLilaArchive(hotelArchive({ [qualityRecordPath(ACTION)]: fileText(odd) }));
    expect(document.problems).toBeUndefined();
    expect(document.qualityRecords).toEqual([odd]);
    const next = textsOf(encodeLila(put(document, { ...document.qualityRecords![0]!, name: 'Other' }), preserved))[qualityRecordPath(ACTION)]!;
    expect(next).toBe(fileText({ ...ACTION, name: 'Other', closedOn: 'never', cause: 4, auditRef: null }));
    // `kind` too, on an audit.
    expect(decodeLila(hotelArchive({ [AUDIT_ENTRY]: fileText({ ...AUDIT, kind: 'corrective' }) })).qualityRecords).toHaveLength(1);
  });

  it('other names under records/ stay kept entries, byte for byte and without a line', () => {
    const others = {
      'records/quality-audit/notes.txt': 'n',
      'records/quality-audit/old/x.json': '{',
      'records/Quality-Audit/x.json': fileText(AUDIT),
      'records/Quality.json': '{"formatVersion":1,"enabled":true}',
      'records/quality-review/x.json': '{',
    };
    const { document, preserved } = decodeLilaArchive(hotelArchive(others));
    expect(document).not.toHaveProperty('qualityRecords');
    expect(document).not.toHaveProperty('quality');
    expect(document.problems).toBeUndefined();
    expect(textsOf(encodeLila(document, preserved))).toEqual(others);
  });
});

describe('the switch', () => {
  const open = (content: string) => decodeLilaArchive(hotelArchive({ [SWITCH_ENTRY]: content }));

  it('is on only when the file is loaded and says true', () => {
    expect(qualityEnabled(decodeLila(hotelArchive({})))).toBe(false);
    expect(qualityEnabled(open('{"enabled": true, "formatVersion": 1}').document)).toBe(true);
    const off = open('{"formatVersion": 1, "enabled": false}').document;
    expect([qualityEnabled(off), off.quality, off.problems]).toEqual([false, { formatVersion: 1, enabled: false }, undefined]);
  });

  it.each([
    ['{"formatVersion":1,"enabled":"yes"}', '"enabled" is not valid.'],
    ['{"formatVersion":1}', '"enabled" is not valid.'],
    ['{"enabled":true}', '"formatVersion" is not valid.'],
    ['{"formatVersion":2,"enabled":true}', '"formatVersion" 2 is not understood by this version.'],
    ['true', 'the content is not a JSON object.'],
    [`{"formatVersion":1,"enabled":true,"x":${nested(64)}}`, 'the content is nested more than 64 levels deep.'],
    [`{"formatVersion":1,"enabled":true}${' '.repeat(1_048_576)}`, 'the file is larger than 1 MiB.'],
  ])('%#: excluded, off and kept', (content, detail) => {
    const { document, preserved } = open(content);
    expect(document.quality).toBeUndefined();
    expect(qualityEnabled(document)).toBe(false);
    expect(document.problems).toEqual([{ file: SWITCH_ENTRY, message: `${detail} Not loaded; kept as is.` }]);
    expect(textsOf(encodeLila(document, preserved))).toEqual({ [SWITCH_ENTRY]: content });
    expect(() => encodeLila({ ...document, quality: { formatVersion: 1, enabled: true } }, preserved)).toThrow(expect.objectContaining({ code: 'LILA-DOCUMENT', file: SWITCH_ENTRY }));
  });

  it('keeps its bytes and its unknown fields, one called type included', () => {
    const hand = '{"type":"quality-audit","enabled":true,"formatVersion":1}';
    const { document, preserved } = open(hand);
    expect(textsOf(encodeLila(document, preserved))).toEqual({ [SWITCH_ENTRY]: hand });
    const off = encodeLila({ ...document, quality: { ...document.quality!, enabled: false } }, preserved);
    expect(textsOf(off)).toEqual({ [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false, type: 'quality-audit' }) });
  });
});

describe('what a save writes', () => {
  /** By hand: another order, other spaces, unknown fields, some with names a built object would move or lose. */
  const HAND =
    '{"1":"one", "state":"done","__proto__":{"b":1}, "doneOn":"2026-11-24","id":"quality-audit-4k9w2m7q1z8c",\n' +
    ' "about":[{"note":"x","2":[],"version":"version-4k9w2m7q1z8c","process":"process-h1chk1n0a2b3"},{"object":{"was":"r","id":"constructor","type":"risk"}}],\n' +
    ' "type":"quality-audit","name":" Front desk ","formatVersion":1.0}';

  it('an unchanged record keeps the bytes it was read with, through JSON and structuredClone', () => {
    expect(saved(HAND)).toBe(HAND);
    expect(saved(HAND, (d) => JSON.parse(JSON.stringify(d)) as ProjectDocument)).toBe(HAND);
    expect(saved(HAND, (d) => structuredClone(d))).toBe(HAND);
    const marked = Uint8Array.of(0xef, 0xbb, 0xbf, ...strToU8(HAND));
    const { document, preserved } = decodeLilaArchive(hotelArchive({ [AUDIT_ENTRY]: marked }));
    expect(unzipSync(encodeLila(document, preserved))[AUDIT_ENTRY]).toEqual(marked);
  });

  it('a changed one is canonical: the known fields in order, the unknown ones after them, inside about too', () => {
    const next = saved(HAND, (d) => put(d, { ...d.qualityRecords![0]!, dueOn: '2026-11-20' }));
    expect(next).toBe(`{
  "formatVersion": 1,
  "type": "quality-audit",
  "id": "quality-audit-4k9w2m7q1z8c",
  "name": "Front desk",
  "state": "done",
  "about": [
    {
      "process": "process-h1chk1n0a2b3",
      "version": "version-4k9w2m7q1z8c",
      "2": [],
      "note": "x"
    },
    {
      "object": {
        "type": "risk",
        "id": "constructor",
        "was": "r"
      }
    }
  ],
  "dueOn": "2026-11-20",
  "doneOn": "2026-11-24",
  "1": "one",
  "__proto__": {
    "b": 1
  }
}
`);
    // Read back and changed again, nothing else moves.
    expect(saved(next, (d) => put(d, { ...d.qualityRecords![0]!, dueOn: '2026-11-21' }))).toBe(next.replace('2026-11-20', '2026-11-21'));
  });

  it('a change that only tidies is a change', () => {
    expect(saved(HAND, (d) => put(d, { ...d.qualityRecords![0]!, name: 'Front desk' }))).toContain('  "name": "Front desk",\n');
  });

  it('trims the name, writes LF, drops blank texts and empty lists', () => {
    expect(written({ ...FOUND, name: '  Late\u00a0', description: 'a\r\nb\rc\n', cause: ' \r\n\t', about: [], evidenceRefs: [] })).toBe(
      fileText({ ...FOUND, name: 'Late', description: 'a\nb\nc\n', cause: undefined, about: undefined, evidenceRefs: undefined }),
    );
    expect(written({ ...ACTION, findingRefs: [] })).toBe(fileText({ ...ACTION, findingRefs: undefined }));
  });

  it('writes a repeat once, unless it has unknown members', () => {
    const task = { process: CHECK_IN, element: 'Task_Verify' };
    const control = { object: { type: 'control', id: 'x' } };
    const about = [task, { ...task, note: 'kept' }, { process: CHECK_IN }, { ...task }, control, { object: { ...control.object, was: 1 } }, control, { process: CHECK_IN, version: 'v' }];
    const { dueOn, doneOn, about: _about, ownerRef, ...head } = AUDIT;
    expect(written({ ...AUDIT, about, evidenceRefs: ['b', 'a', 'b'] })).toBe(
      fileText({ ...head, about: [about[0], about[1], about[2], about[4], about[5], about[7]], ownerRef, evidenceRefs: ['b', 'a'], dueOn, doneOn }),
    );
    expect(JSON.parse(written({ ...ACTION, findingRefs: [FINDING, FINDING] }))).toMatchObject({ findingRefs: [FINDING] });
  });

  it('a record taken out is gone, one added is written, and nothing else changes', () => {
    const others = { ...QUALITY_FILES, 'records/quality-audit/notes.txt': 'n', 'records/Quality-Audit/x.json': '{}', 'records/kpi-observation/Bad.json': '{' };
    const archive = hotelArchive(others);
    const { document, preserved } = decodeLilaArchive(archive);
    const added = { ...AUDIT, id: 'new', about: undefined };
    const { [AUDIT_ENTRY]: _gone, ...rest } = others as Record<string, string>;
    const next = encodeLila(withQualityRecords(document, [...document.qualityRecords!.filter((r) => r.id !== AUDIT_DONE), added]), preserved);
    expect(textsOf(next)).toEqual({ ...rest, [entryOf('quality-audit', 'new')]: fileText(added) });
    const before = unzipSync(encodeLila(document, preserved));
    const after = unzipSync(next);
    for (const name of Object.keys(before).filter((n) => !n.startsWith('records/'))) expect(after[name], name).toEqual(before[name]);
    // All of them, and the switch.
    const { quality: _off, ...bare } = withQualityRecords(document, []);
    expect(Object.keys(textsOf(encodeLila(bare, preserved))).filter(isQualityEntry)).toEqual([]);
  });

  it('puts them among the kept entries, by name', () => {
    const { document, preserved } = decodeLilaArchive(hotelArchive({ ...QUALITY_FILES, 'records/a.txt': 'a', 'records/quality-b/x': 'b' }));
    const names = Object.keys(unzipSync(encodeLila(document, preserved)));
    const tail = names.slice(names.findIndex((name) => name.startsWith('records/')));
    expect(tail).toEqual([...tail].sort());
    expect(tail).toHaveLength(10);
  });
});

describe('what no save writes', () => {
  const refusal = (document: ProjectDocument, preserved: LilaPreserved | null = null): unknown => {
    try {
      encodeLila(document, preserved);
    } catch (error) {
      return error;
    }
    return null;
  };

  it('a record over an excluded file, named', () => {
    const { document, preserved } = decodeLilaArchive(hotelArchive({ [AUDIT_ENTRY]: '{not json' }));
    expect(refusal(put(document, AUDIT), preserved)).toMatchObject({ code: 'LILA-DOCUMENT', file: AUDIT_ENTRY, message: expect.stringContaining(AUDIT_ENTRY) as string });
    // Another one is written beside it.
    expect(textsOf(encodeLila(put(document, FOUND), preserved))).toEqual({ [AUDIT_ENTRY]: '{not json', [qualityRecordPath(FOUND)]: fileText(FOUND) });
  });

  it('a record a reader would exclude', () => {
    const deep = JSON.parse(withField(AUDIT, nested(64))) as QualityRecord;
    const cyclic: Record<string, unknown> = { ...AUDIT };
    cyclic.self = cyclic;
    for (const bad of [{ ...AUDIT, name: ' ' }, { ...AUDIT, id: '../x' }, { ...AUDIT, type: 'constructor' }, { ...AUDIT, dueOn: null }, deep, cyclic, null]) {
      expect(isQualityRecord(bad)).toBe(false);
      expect(refusal({ ...qualityHotel(), qualityRecords: [bad as QualityRecord] })).toMatchObject({ code: 'LILA-DOCUMENT' });
    }
    expect(refusal({ ...qualityHotel(), qualityRecords: [AUDIT, AUDIT] })).toMatchObject({ code: 'LILA-DOCUMENT' });
    expect(isQualitySettings({ formatVersion: 1, enabled: 1 })).toBe(false);
    expect(refusal({ ...qualityHotel(), quality: { formatVersion: 1 } as never })).toMatchObject({ code: 'LILA-DOCUMENT' });
  });

  it('a file of more than 1 MiB, but the one it was read from stays', () => {
    // Fits as somebody wrote it, and would not with the canonical indentation.
    const content = withField(AUDIT, `[${'1,'.repeat(400_000)}1]`);
    expect(content.length).toBeLessThan(1_048_576);
    expect(saved(content)).toBe(content);
    const { document, preserved } = decodeLilaArchive(hotelArchive({ [AUDIT_ENTRY]: content }));
    expect(refusal(put(document, { ...document.qualityRecords![0]!, state: 'planned' }), preserved)).toMatchObject({ code: 'LILA-DOCUMENT', file: AUDIT_ENTRY, reason: 'too-large' });
  });
});

describe('the document', () => {
  const V1: ProjectDocument = { version: 1, id: 'p', name: 'P', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  const V2 = withProcesses(V1, [...processesOf(V1), { ...processesOf(V1)[0]!, slug: 'other', name: 'Other' }]);
  const versionOf = (archive: Uint8Array): unknown => (JSON.parse(strFromU8(unzipSync(archive)['lila-project.json']!)) as { version: number }).version;

  it('is version 3 with a record or the switch', () => {
    expect(formatVersionOf(V1)).toBe(1);
    expect(formatVersionOf({ ...V1, qualityRecords: [] })).toBe(1);
    expect(formatVersionOf({ ...V1, qualityRecords: [AUDIT] })).toBe(3);
    expect(formatVersionOf({ ...V1, quality: { formatVersion: 1, enabled: false } })).toBe(3);
    expect(withQualityRecords(V1, [FOUND, AUDIT])).toMatchObject({ formatVersion: 3, qualityRecords: [AUDIT, FOUND] });
    expect(withQualityRecords({ ...V1, qualityRecords: [] }, [])).toEqual(V1);
  });

  it.each([['1', V1, 1], ['2', V2, 2]] as const)('files added by hand to a version %s archive open, and it is written as version 3', (_v, plain, version) => {
    const entries = unzipSync(encodeLila(plain));
    expect(versionOf(zipSync(entries))).toBe(version);
    for (const [name, text] of Object.entries(QUALITY_FILES)) entries[name] = strToU8(text);
    const { document, preserved } = decodeLilaArchive(zipSync(entries));
    expect(document).toMatchObject({ formatVersion: 3, quality: { enabled: true }, qualityRecords: QUALITY_RECORDS });
    const next = encodeLila(document, preserved);
    expect(versionOf(next)).toBe(3);
    expect(textsOf(next)).toEqual(QUALITY_FILES);
  });

  it('one process and one record stay version 3', () => {
    const hotel = qualityHotel();
    const { catalog: _catalog, quality: _quality, ...rest } = withProcesses(hotel, processesOf(hotel).slice(0, 1));
    const next = encodeLila({ ...rest, qualityRecords: [AUDIT] });
    expect(versionOf(next)).toBe(3);
    expect(decodeLila(next).qualityRecords).toEqual([AUDIT]);
  });

  it('is checked when it is read as a document', () => {
    expect(readProjectDocument(qualityHotel()).qualityRecords).toHaveLength(7);
    for (const bad of [{ qualityRecords: {} }, { qualityRecords: [{ ...AUDIT, state: 'x' }] }, { qualityRecords: [AUDIT, { ...AUDIT }] }, { quality: null }, { quality: { formatVersion: 2, enabled: true } }]) {
      expect(() => readProjectDocument({ ...hotelPoolsRepository(), ...bad })).toThrow(expect.objectContaining({ code: 'LILA-DOCUMENT' }));
    }
  });

  it('entries, paths and ids', () => {
    expect(qualityRecordEntry('records/quality-action/__proto__.json')).toEqual({ type: 'quality-action', name: '__proto__' });
    for (const other of [SWITCH_ENTRY, 'records/quality-audit/a/b.json', 'records/Quality-Audit/a.json', 'records/quality-audit/a.JSON', 'x/records/quality-audit/a.json']) expect(qualityRecordEntry(other)).toBeNull();
    expect(newQualityId('quality-finding')).toMatch(/^quality-finding-[0-9a-z]{12}$/);
    expect(qualityFileText(AUDIT_ENTRY, AUDIT)).toBe(QUALITY_FILES[AUDIT_ENTRY]);
  });
});
