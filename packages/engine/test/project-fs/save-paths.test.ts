/**
 * The engine's save paths of RM-04 § 9.1 on one fixture (#816, #769): the four copies — `.lila` →
 * `.lila`, `.lila` → folder, folder → folder, folder → `.lila` — and the two saves in place. Each
 * row checks the kept entries byte for byte (a folder's foreign `notes.md` is left behind by a copy,
 * as the contract says), the bytes of a hand-formatted unchanged object, and `problems` on reopening.
 * #1222 adds a version card formatted by hand and a frozen file of it.
 * #775 adds maps: the two Hotel maps (one hand-formatted) keep their bytes on every row,
 * and #1154 the application map of RM-07 § 8. #1291 adds a hand-formatted quality record, the switch,
 * and one that cannot be read.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import {
  keptFromFolder,
  keptFromPreserved,
  preservedFromFolder,
  readLilaFile,
  readProjectFolder,
  writeLilaFile,
  writeProjectFolder,
} from '../../src/project-fs/index.js';
import type { ProjectDocument, ProjectProblem } from '../../src/project/index.js';
import { APPLICATIONS_MAP, APPLICATIONS_MAP_ID } from '../project/fixtures/map-kinds-hotel.js';
import { BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, HOTEL_MAP, HOTEL_MAP_ENTRY } from '../project/fixtures/maps-hotel.js';
import { AUDIT_DONE, entryOf, QUALITY_RECORDS, SWITCH_ENTRY } from '../project/fixtures/quality-hotel.js';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const PDF = strToU8('%PDF-1.4 qa synthetic\n');
const ATT = `attachments/${sha(PDF)}.pdf`;
const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
const HAND = strToU8('{"type":"role","id":"role-7k2m9q4x1pzd","name":"Reception","revision":1}\n');
const BROKEN = 'processes/front-desk/broken.scenario.json';
const BPMN =
  '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test"><bpmn:process id="Process_FrontDesk" isExecutable="false"><bpmn:startEvent id="S"/></bpmn:process></bpmn:definitions>';
const MANIFEST = {
  version: 3,
  id: 'qa-project',
  name: 'Hotel',
  processes: [{ id: 'process-4k9w2m7q1z8c', slug: 'front-desk', name: 'Front desk', model: { id: 'Process_FrontDesk', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }],
};
const APPLICATIONS_MAP_ENTRY = `maps/${APPLICATIONS_MAP_ID}.json`;
const RECORD_ENTRY = entryOf('quality-audit', AUDIT_DONE);
const BROKEN_RECORD = 'records/quality-finding/bad.json';
const CARD = 'records/process-version/constructor.json';
const FROZEN = 'records/process-version/constructor/model.bpmn';
/** The source of `d12.mjs` (#769) plus a hand-formatted object and an unreadable scenario. */
const FILES: Record<string, Uint8Array> = {
  'lila-project.json': strToU8(`${JSON.stringify(MANIFEST, null, 2)}\n`),
  'processes/front-desk/model.bpmn': strToU8(BPMN),
  [ROLE]: HAND,
  [ATT]: PDF,
  'notes.md': strToU8('kept note'),
  'maps/m.json': strToU8('{}'),
  [BROKEN]: strToU8('{not json'),
  [HOTEL_MAP_ENTRY]: strToU8(HOTEL_MAP),
  [BACK_OFFICE_MAP_ENTRY]: strToU8(BACK_OFFICE_MAP),
  [APPLICATIONS_MAP_ENTRY]: strToU8(APPLICATIONS_MAP),
  [RECORD_ENTRY]: strToU8(JSON.stringify(QUALITY_RECORDS.find((record) => record.id === AUDIT_DONE))),
  [SWITCH_ENTRY]: strToU8('{"enabled":true,"formatVersion":1}'),
  [BROKEN_RECORD]: strToU8('{'),
  [CARD]: strToU8(
    `{"id":"constructor","type":"process-version","formatVersion":1,"process":"process-4k9w2m7q1z8c","processName":"Front desk","name":"1.0","createdAt":"2026-12-02T09:30:00.000Z","state":"draft","files":[{"name":"model.bpmn","size":${strToU8(BPMN).length},"sha256":"${sha(strToU8(BPMN))}"}]}\n`,
  ),
  [FROZEN]: strToU8(BPMN),
};
/** The maps (RM-02): loaded, and written back with the bytes they were read from. */
const MAPS = [HOTEL_MAP_ENTRY, BACK_OFFICE_MAP_ENTRY, APPLICATIONS_MAP_ENTRY];
/** The kept entries of both containers; `notes.md` is one only in an archive. */
const KEPT = [ATT, 'maps/m.json', BROKEN, BROKEN_RECORD, FROZEN];

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-save-paths-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function folderFiles(root: string, prefix = ''): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(out, await folderFiles(root, `${prefix}${entry.name}/`));
    else out[`${prefix}${entry.name}`] = new Uint8Array(await readFile(join(root, prefix, entry.name)));
  }
  return out;
}

type Container = 'lila' | 'folder';

/** The fixture as a `.lila` or a folder. */
async function source(kind: Container): Promise<string> {
  if (kind === 'lila') {
    const file = join(dir, 'src.lila');
    await writeFile(file, zipSync({ ...FILES }));
    return file;
  }
  const root = join(dir, 'src');
  for (const [name, bytes] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), bytes);
  }
  return root;
}

async function open(kind: Container, path: string): Promise<{ document: ProjectDocument; problems: readonly ProjectProblem[]; files: Record<string, Uint8Array> }> {
  if (kind === 'lila') {
    const read = await readLilaFile(path);
    return { document: read.document, problems: read.problems, files: unzipSync(new Uint8Array(await readFile(path))) };
  }
  const read = await readProjectFolder(path);
  return { document: read.document, problems: read.problems, files: await folderFiles(path) };
}

/** Writes the source `from` (of kind `kind`) to `to` (of kind `into`) as the engine's callers do. */
async function save(kind: Container, from: string, into: Container, to: string): Promise<void> {
  if (kind === 'lila') {
    const read = await readLilaFile(from);
    if (into === 'lila') await writeLilaFile(to, read.document, to === from ? {} : { saveAs: true, preserved: read.preserved });
    else {
      await mkdir(to);
      await writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromPreserved(read.preserved) });
    }
    return;
  }
  const read = await readProjectFolder(from);
  if (into === 'lila') await writeLilaFile(to, read.document, { saveAs: true, preserved: await preservedFromFolder(from, read.kept, read.document) });
  else if (to === from) await writeProjectFolder(to, read.document, {});
  else {
    await mkdir(to);
    await writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromFolder(from, read.kept) });
  }
}

const ROWS: { readonly path: string; readonly from: Container; readonly into: Container; readonly inPlace: boolean }[] = [
  { path: '.lila → .lila (Save As, preserved)', from: 'lila', into: 'lila', inPlace: false },
  { path: '.lila → folder', from: 'lila', into: 'folder', inPlace: false },
  { path: 'folder → folder', from: 'folder', into: 'folder', inPlace: false },
  { path: 'folder → .lila', from: 'folder', into: 'lila', inPlace: false },
  { path: '.lila in place', from: 'lila', into: 'lila', inPlace: true },
  { path: 'folder in place', from: 'folder', into: 'folder', inPlace: true },
];

describe('every kept entry survives every engine save path (RM-04 § 9.1, #816)', () => {
  it.each(ROWS)('$path', async ({ from, into, inPlace }) => {
    const src = await source(from);
    const to = inPlace ? src : join(dir, into === 'lila' ? 'copy.lila' : 'copy');
    await save(from, src, into, to);
    const out = await open(into, to);

    for (const name of KEPT) expect(sha(out.files[name] ?? new Uint8Array()), name).toBe(sha(FILES[name]!));
    // In an archive notes.md is a kept entry and travels; in a folder it is a foreign file, left where it is.
    const notesTravel = from === 'lila' || inPlace;
    expect(Object.hasOwn(out.files, 'notes.md')).toBe(notesTravel);
    if (from === 'folder') expect(sha((await folderFiles(src))['notes.md']!)).toBe(sha(FILES['notes.md']!));
    expect(Buffer.from(out.files[ROLE]!).equals(Buffer.from(HAND))).toBe(true);
    for (const name of [...MAPS, CARD]) expect(sha(out.files[name] ?? new Uint8Array()), name).toBe(sha(FILES[name]!));
    expect(out.document.versions?.map((v) => v.id)).toEqual(['constructor']);
    expect(out.document.maps?.map((m) => m.id)).toEqual([APPLICATIONS_MAP_ID, 'map-b4ck0ff1c3x9', 'map-h0t3lm4pr00t']);
    for (const name of [RECORD_ENTRY, SWITCH_ENTRY]) expect(sha(out.files[name] ?? new Uint8Array()), name).toBe(sha(FILES[name]!));
    expect(out.document.quality?.enabled).toBe(true);
    expect(out.document.qualityRecords?.map((record) => record.id)).toEqual([AUDIT_DONE]);
    const problems = out.problems.map((p) => p.file).sort();
    // `maps/m.json` holds no map (#775): explained on every open, and kept like the other entries.
    // No document names the attachment: reported too (RM-04 § 2.6, V5).
    expect(problems).toEqual(into === 'lila' && notesTravel ? [ATT, 'maps/m.json', 'notes.md', BROKEN, BROKEN_RECORD].sort() : [ATT, 'maps/m.json', BROKEN, BROKEN_RECORD].sort());
  });
});
