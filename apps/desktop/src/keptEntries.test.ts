/**
 * Tests of `keptEntries.ts` with real files (`mkdtemp`), without Electron: the path the desktop's
 * `lila:readProject`, `lila:openRecent`, `lila:writeProject` and `lila:takeRecovery` handlers take
 * (#690, #817). Calling the engine writers directly would not show what the desktop passes them.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chmodSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeLila, encodeLila, processesOf, readLilaPreserved, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { adoptDiskState, diskState, FolderGoneError, readLilaFile, writeProjectFolder, type NewerLilaError } from '@lila-modeler/engine/project-fs';
import { HOTEL_MAP, HOTEL_MAP_ENTRY, HOTEL_MAP_ID } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { ARCHIVED, cardEntry, contentOf, filesWithout, frozenEntry, RELEASED, versionsHotel, versionsHotelLila } from '../../../packages/engine/test/project/fixtures/versions-hotel.js';
import { hotelWith, measuredHotel, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { qualityHotel, QUALITY_FILES } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { attachmentsHotelEntries, ENTRY, sha256 as shaOf } from '../../../packages/engine/test/project/fixtures/attachments-hotel.js';
import { createStaging, NotKeptError, readStagingIndex, saveRefusal, type Staging } from './attachments.js';
import {
  diskErrorMessage,
  excludedMeasurements,
  measurementFileState,
  UnreadableMeasurementsError,
  MissedMeasurementsError,
  CopySourceError,
  copySourceMessage,
  forgetProject,
  projectHash,
  readProjectKeeping,
  readVersionFiles,
  undoLastRead,
  restoreSource,
  writeProjectKeeping,
  type SourceRegistry,
} from './keptEntries.js';
import { clearRecoveryFile, missingAttachments, readRecoveryFile, readRecoverySource, writeRecoveryCopy } from './recovery.js';
import { desktopStrings } from './strings/index.js';

/** When false, the disk has no hard links (exFAT, some network disks). */
const disk = vi.hoisted(() => ({ links: true }));
/** Folders that cannot be listed, as with mode `-wx` (which root ignores). */
const unlistable = vi.hoisted(() => new Set<string>());
/** Paths `lstat` is not permitted on, as macOS and Windows may answer (`EPERM`). */
const unpermitted = vi.hoisted(() => new Set<string>());
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const link: typeof fs.link = async (from, to) => {
    if (!disk.links) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    await fs.link(from, to);
  };
  const readdir = (async (path: string, options: never) => {
    if (unlistable.has(path)) throw Object.assign(new Error(`EACCES: ${path}`), { code: 'EACCES', syscall: 'scandir', path });
    return fs.readdir(path, options);
  }) as typeof fs.readdir;
  const lstat = (async (path: string, options: never) => {
    if (unpermitted.has(path)) throw Object.assign(new Error(`EPERM: ${path}`), { code: 'EPERM', syscall: 'lstat', path });
    return fs.lstat(path, options);
  }) as typeof fs.lstat;
  return { ...fs, link, readdir, lstat };
});

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';

/** The entries a desktop save must carry through untouched: unknown entries and an unreadable scenario (#725). */
const KEPT: Record<string, string> = {
  'notes.md': '# Notes\n\nKept by every save.\n',
  // Not `maps/`: a name RM-01 § 1.1 reserves makes the archive version 3, which moves the process into a folder.
  'drafts/x.json': '{\n  "nodes": []\n}\n',
  'base.scenario.json': '{ "version": 1, ',
};

function documento(): ProjectDocument {
  return {
    version: 1,
    id: 'p1',
    name: 'pedido',
    model: { id: 'Process_1', name: 'model.bpmn', xml: XML, revision: 1 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', extends: 'base.scenario.json' } },
    scenarioRevisions: {},
    runs: [],
  };
}

/** A `.lila` of `documento()` plus `extra` entries, as another build or a person left it. */
function archive(extra: Record<string, string>): Uint8Array {
  const entries = Object.fromEntries(Object.entries(extra).map(([name, text]) => [name, new TextEncoder().encode(text)]));
  return encodeLila(documento(), { entries, objects: {}, slugs: [] });
}

/** The entries `file` keeps beside its document, as text. */
async function keptIn(file: string): Promise<Record<string, string>> {
  const { entries } = readLilaPreserved(new Uint8Array(await readFile(file))).preserved;
  return Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, Buffer.from(data).toString('utf8')]));
}

// -- The six-entry fixture of #814 (`d12.mjs` of the issue evidence) --------------------------------

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test">
  <bpmn:process id="Process_FrontDesk" isExecutable="false"><bpmn:startEvent id="S"/><bpmn:task id="T"/><bpmn:endEvent id="E"/>
  <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="T"/><bpmn:sequenceFlow id="f2" sourceRef="T" targetRef="E"/></bpmn:process>
</bpmn:definitions>`;
const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
const PDF = strToU8('%PDF-1.4 qa synthetic\n');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const ATT = `attachments/${sha256(PDF)}.pdf`;
const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
/** Hand-formatted: a copy that rewrote it canonically would change these bytes. */
const HAND_ROLE = strToU8('{"type":"role","id":"role-7k2m9q4x1pzd","name":"Reception","revision":1}\n');

function manifest(id: string): Uint8Array {
  return json({
    version: 3,
    id,
    name: 'Hotel',
    processes: [{ id: 'process-4k9w2m7q1z8c', slug: 'front-desk', name: 'Front desk', model: { id: 'Process_FrontDesk', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }],
  });
}

function sixEntries(id = 'qa-project'): Record<string, Uint8Array> {
  return {
    'lila-project.json': manifest(id),
    'processes/front-desk/model.bpmn': strToU8(BPMN),
    'catalog/document/document-x9d2k7m4q1wa.json': json({
      type: 'document',
      id: 'document-x9d2k7m4q1wa',
      name: 'Check-in form',
      revision: 1,
      attachment: { file: ATT, name: 'Check-in form.pdf', mediaType: 'application/pdf', size: PDF.length, sha256: sha256(PDF) },
    }),
    [ATT]: PDF,
    'notes.md': strToU8('kept note'),
    'maps/m.json': strToU8('{}'),
  };
}

/** The kept entries of the fixture: what a copy must carry. */
const SIX_KEPT = [ATT, 'maps/m.json', 'notes.md'];

async function writeFolder(dir: string, files: Record<string, Uint8Array>): Promise<void> {
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), bytes);
  }
}

/** Every file under `dir`, by `/`-separated name, with the sha256 of its bytes. */
async function folderHashes(dir: string, prefix = ''): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(out, await folderHashes(join(dir, entry.name), `${prefix}${entry.name}/`));
    else out[`${prefix}${entry.name}`] = sha256(new Uint8Array(await readFile(join(dir, entry.name))));
  }
  return out;
}

async function archiveHashes(file: string): Promise<Record<string, string>> {
  const entries = unzipSync(new Uint8Array(await readFile(file)));
  return Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, sha256(bytes)]));
}

const pick = (hashes: Record<string, string>, names: readonly string[]): Record<string, string | undefined> =>
  Object.fromEntries(names.map((name) => [name, Object.hasOwn(hashes, name) ? hashes[name] : undefined]));

const FIXTURE_HASHES = Object.fromEntries(Object.entries(sixEntries()).map(([name, bytes]) => [name, sha256(bytes)]));

let dir: string;
let sources: SourceRegistry;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-kept-')));
  sources = new Map();
});

afterEach(async () => {
  unlistable.clear();
  unpermitted.clear();
  await rm(dir, { recursive: true, force: true });
});

describe('«Save as» of a .lila on the desktop (#690)', () => {
  it('the new file holds the unknown entries and the unreadable scenario, byte for byte', async () => {
    const source = join(dir, 'pedido.lila');
    await writeFile(source, archive(KEPT));
    const { document } = await readProjectKeeping(sources, source);
    const copy = join(dir, 'copia.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    expect(await keptIn(copy)).toEqual(KEPT);
  });

  it('a second «Save as» from the copy still carries them', async () => {
    const source = join(dir, 'pedido.lila');
    await writeFile(source, archive(KEPT));
    const { document } = await readProjectKeeping(sources, source);
    await writeProjectKeeping(sources, join(dir, 'a.lila'), document, { saveAs: true });
    await writeProjectKeeping(sources, join(dir, 'b.lila'), document, { saveAs: true });
    expect(await keptIn(join(dir, 'b.lila'))).toEqual(KEPT);
  });

  it('a normal save keeps working as before: the file keeps its entries', async () => {
    const source = join(dir, 'pedido.lila');
    const before = archive(KEPT);
    await writeFile(source, before);
    const { document } = await readProjectKeeping(sources, source);
    await writeProjectKeeping(sources, source, document, {});
    expect(Buffer.from(await readFile(source)).equals(Buffer.from(before))).toBe(true);
  });

  it('over an existing .lila it takes the source\'s entries, not the ones of the file it replaces', async () => {
    const source = join(dir, 'pedido.lila');
    await writeFile(source, archive(KEPT));
    const target = join(dir, 'viejo.lila');
    await writeFile(target, archive({ 'old.md': 'from the replaced file\n' }));
    const { document } = await readProjectKeeping(sources, source);
    await writeProjectKeeping(sources, target, document, { saveAs: true, overwrite: true });
    expect(await keptIn(target)).toEqual(KEPT);
  });

  it('a .lila of a newer format version is not replaced, and is not taken as the source (#1056)', async () => {
    const target = join(dir, 'nuevo.lila');
    const before = zipSync({ 'lila-project.json': strToU8('{"version":4}') });
    await writeFile(target, before);
    await expect(writeProjectKeeping(sources, target, documento(), { saveAs: true, overwrite: true })).rejects.toMatchObject({
      code: 'E-MANIFEST',
      file: 'nuevo.lila',
      version: 4,
    });
    expect(new Uint8Array(await readFile(target))).toEqual(before);
    expect(sources.size).toBe(0);
    const error = await writeProjectKeeping(sources, target, documento(), { saveAs: true }).catch((e: unknown) => e as NewerLilaError);
    for (const locale of ['en', 'es'] as const) {
      const strings = desktopStrings(locale);
      expect(diskErrorMessage(strings, error as NewerLilaError)).toBe(strings.archivoMasNuevo('nuevo.lila', 4));
    }
    expect(diskErrorMessage(desktopStrings('en'), error as NewerLilaError)).toContain('Save under another name');
  });

  it('a folder moved during the save is said in the app language, with what happened to the files', async () => {
    const target = join(dir, 'proyecto');
    await mkdir(target);
    await writeProjectFolder(target, documento());
    const moved = async (): Promise<never> => {
      await rename(target, `${target}-movida`);
      throw new Error('moved');
    };
    const error = await writeProjectFolder(target, documento(), {}, { rename: moved }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'E-DESTINO-INVALIDO', folder: target, wrote: false });
    for (const [locale, said] of [['en', 'Nothing was saved.'], ['es', 'No se guardó nada.']] as const) {
      const text = diskErrorMessage(desktopStrings(locale), error as FolderGoneError);
      expect(text).toBe(desktopStrings(locale).carpetaDesaparecida(target, false));
      expect(text).toContain(said);
    }
    expect(diskErrorMessage(desktopStrings('en'), new FolderGoneError(target, true))).toContain('both new and old');
  });

  it('a project that was never read from a .lila is saved as before, with nothing kept', async () => {
    const copy = join(dir, 'nuevo.lila');
    await writeProjectKeeping(sources, copy, documento(), { saveAs: true });
    expect(await keptIn(copy)).toEqual({});
    expect(sources.get('p1')).toMatchObject({ kind: 'lila', path: copy });
  });
});

describe('every copy direction carries the kept entries (#817, RM-04 § 9.1)', () => {
  let src: string;
  let fsrc: string;

  beforeEach(async () => {
    src = join(dir, 'src.lila');
    await writeFile(src, zipSync(sixEntries()));
    fsrc = join(dir, 'fsrc');
    await writeFolder(fsrc, sixEntries());
  });

  it('.lila → folder: the three kept entries, with the archive\'s sha256; the folder is the source now', async () => {
    const { document } = await readProjectKeeping(sources, src);
    const out = join(dir, 'out');
    await mkdir(out);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    expect(pick(await folderHashes(out), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
    expect(sources.get('qa-project')).toMatchObject({ kind: 'folder', path: out });
  });

  it('folder → .lila: the attachment and the map; notes.md is a foreign file and stays in the folder', async () => {
    const { document } = await readProjectKeeping(sources, fsrc);
    const out = join(dir, 'out.lila');
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    const hashes = await archiveHashes(out);
    expect(pick(hashes, [ATT, 'maps/m.json'])).toEqual(pick(FIXTURE_HASHES, [ATT, 'maps/m.json']));
    expect(Object.hasOwn(hashes, 'notes.md')).toBe(false);
    expect(sources.get('qa-project')).toMatchObject({ kind: 'lila', path: out });
  });

  it('folder → folder: the same two entries, notes.md left behind, the source folder unchanged', async () => {
    const before = await folderHashes(fsrc);
    const { document } = await readProjectKeeping(sources, fsrc);
    const out = join(dir, 'out');
    await mkdir(out);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    const hashes = await folderHashes(out);
    expect(pick(hashes, [ATT, 'maps/m.json'])).toEqual(pick(FIXTURE_HASHES, [ATT, 'maps/m.json']));
    expect(Object.hasOwn(hashes, 'notes.md')).toBe(false);
    expect(await folderHashes(fsrc)).toEqual(before);
  });

  it('folder → folder lists the source again at write time: an entry added since the read is carried', async () => {
    const { document } = await readProjectKeeping(sources, fsrc);
    await writeFile(join(fsrc, 'maps', 'late.json'), '{"late":true}');
    const out = join(dir, 'out');
    await mkdir(out);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    expect(await readFile(join(out, 'maps', 'late.json'), 'utf8')).toBe('{"late":true}');
  });

  it('.lila → .lila: a hand-formatted catalog object keeps its original bytes', async () => {
    const hand = join(dir, 'hand.lila');
    await writeFile(hand, zipSync({ 'lila-project.json': manifest('qa-project'), 'processes/front-desk/model.bpmn': strToU8(BPMN), [ROLE]: HAND_ROLE }));
    const { document } = await readProjectKeeping(sources, hand);
    const out = join(dir, 'copy.lila');
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    expect(Buffer.from(unzipSync(new Uint8Array(await readFile(out)))[ROLE]!).equals(Buffer.from(HAND_ROLE))).toBe(true);
  });

  it('in place after a copy: a normal save to the folder carries nothing and leaves the kept files alone', async () => {
    const { document } = await readProjectKeeping(sources, src);
    const out = join(dir, 'out');
    await mkdir(out);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    const before = await folderHashes(out);
    const inodes = await Promise.all(SIX_KEPT.map(async (name) => (await stat(join(out, name))).ino));
    await writeProjectKeeping(sources, out, document, {});
    expect(await folderHashes(out)).toEqual(before);
    // A copy writes every kept entry through a temporary file and a rename: a new inode.
    expect(await Promise.all(SIX_KEPT.map(async (name) => (await stat(join(out, name))).ino))).toEqual(inodes);
  });

  it('restart: with a fresh registry, a «Save as» of src.lila over itself keeps all six entries', async () => {
    const { document } = await readProjectKeeping(sources, src);
    await writeProjectKeeping(sources, src, document, { saveAs: true });
    expect(pick(await archiveHashes(src), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
    expect(Object.keys(await archiveHashes(src)).sort()).toEqual(Object.keys(FIXTURE_HASHES).sort());
  });

  it('the reply of a folder read has no `kept` and holds no bytes', async () => {
    const reply = await readProjectKeeping(sources, fsrc);
    expect(Object.keys(reply).sort()).toEqual(['attachments', 'document', 'loose', 'problems']);
    const bytesIn = (value: unknown): boolean =>
      value instanceof Uint8Array || (typeof value === 'object' && value !== null && Object.values(value).some(bytesIn));
    expect(bytesIn(reply)).toBe(false);
    expect(sources.get('qa-project')).toMatchObject({ kind: 'folder', path: fsrc });
  });
});

describe('a repository goes back to one process whose scenario is not UTF-8 (#1361)', () => {
  const NAME = 'as-is.scenario.json';
  const scenario = (e: number): Uint8Array => Uint8Array.from(Buffer.from('{"version":1,"name":"Caf\u00e9"}', 'latin1'), (b) => (b === 0xe9 ? e : b));
  /** `modelIds`: the BPMN process id of each, which two processes may share. */
  const repository = (modelIds: readonly [string, string]): Record<string, Uint8Array> => ({
    'lila-project.json': json({
      version: 2, id: 'p2', name: 'Hotel',
      processes: ['a', 'b'].map((slug, i) => ({ slug, name: slug, model: { id: modelIds[i], name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} })),
    }),
    ...Object.fromEntries(['a', 'b'].map((slug) => [`processes/${slug}/model.bpmn`, strToU8(BPMN)])),
    [`processes/a/${NAME}`]: scenario(0xe8),
    [`processes/b/${NAME}`]: scenario(0xe9),
  });

  it.each([
    ['folder', ['m_a', 'm_b'], false],
    ['.lila', ['m_a', 'm_b'], false],
    ['folder', ['m', 'm'], true], // as `App.tsx` sends it
    ['.lila', ['m', 'm'], true],
  ] as const)('%s, model ids %j, slug sent %s: in place, saved again, and as a copy', async (container, ids, told) => {
    const path = join(dir, container === 'folder' ? 'hotel' : 'hotel.lila');
    if (container === 'folder') await writeFolder(path, repository(ids));
    else await writeFile(path, zipSync(repository(ids)));
    const { document, problems } = await readProjectKeeping(sources, path);
    expect(problems).toHaveLength(2);
    // What the app sends once `a` is deleted (`snapshotConRevision`) and `b` is named as the project: version 1, the process at the top.
    const { process: _process, processes, ...rest } = document;
    const { slug, name: _name, ...left } = processes![0]!;
    const sent: ProjectDocument = { ...rest, ...left, ...(told ? { process: { slug, name: document.name } } : {}) };
    const read = async (at: string): Promise<Uint8Array | undefined> => (at.endsWith('.lila') ? unzipSync(new Uint8Array(await readFile(at)))[NAME] : new Uint8Array(await readFile(join(at, NAME))));
    for (let save = 0; save < 2; save++) {
      await writeProjectKeeping(sources, path, sent, {});
      expect(await read(path)).toEqual(scenario(0xe9));
    }
    for (const copy of ['copy.lila', 'copy']) {
      if (copy === 'copy') await mkdir(join(dir, copy));
      await writeProjectKeeping(sources, join(dir, copy), sent, { saveAs: true });
      expect(await read(join(dir, copy))).toEqual(scenario(0xe9));
    }
  });
});

describe('a copy the source folder refuses (#816 round 2, #817)', () => {
  const ODD = 'maps/a\\b.json'; // A name with `\`: a folder holds it, no copy can carry it.
  let fsrc: string;
  /** An earlier save of the same project, in each kind of destination. */
  let oldFolder: string;
  let oldLila: string;

  beforeEach(async () => {
    fsrc = join(dir, 'fsrc');
    await writeFolder(fsrc, sixEntries());
    oldFolder = join(dir, 'old');
    await writeFolder(oldFolder, { ...sixEntries(), 'maps/old.json': strToU8('{"old":true}') });
    oldLila = join(dir, 'old.lila');
    await writeFile(oldLila, zipSync({ ...sixEntries(), 'maps/old.json': strToU8('{"old":true}') }));
  });

  async function refusal(write: Promise<void>): Promise<CopySourceError> {
    const error: unknown = await write.then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(CopySourceError);
    return error as CopySourceError;
  }

  it('an entry no copy can carry: both directions refused with E-ENTRY-PATH, named in EN and ES, destinations untouched', async () => {
    await writeFile(join(fsrc, ODD), '{}');
    const { document, problems } = await readProjectKeeping(sources, fsrc);
    expect(problems.map((p) => p.file)).toContain(ODD);
    const folderBefore = await folderHashes(oldFolder);
    const lilaBefore = await readFile(oldLila);

    const toFolder = await refusal(writeProjectKeeping(sources, oldFolder, document, { saveAs: true, overwrite: true }));
    const toLila = await refusal(writeProjectKeeping(sources, oldLila, document, { saveAs: true, overwrite: true }));
    for (const error of [toFolder, toLila]) {
      expect({ reason: error.reason, code: error.code, entry: error.entry, source: error.source }).toEqual({ reason: 'uncarried', code: 'E-ENTRY-PATH', entry: ODD, source: fsrc });
      expect(copySourceMessage(desktopStrings('en'), error)).toBe(
        `The copy was not saved: "${ODD}" in ${fsrc} could not be read, or its name cannot be copied. Nothing was written. Fix or rename it there, then save again.`,
      );
      expect(copySourceMessage(desktopStrings('es'), error)).toBe(
        `La copia no se guardó: "${ODD}", en ${fsrc}, no se pudo leer o su nombre no se puede copiar. No se escribió nada. Corrígelo o cámbiale el nombre allí y vuelve a guardar.`,
      );
    }
    expect(await folderHashes(oldFolder)).toEqual(folderBefore);
    expect(Buffer.from(await readFile(oldLila)).equals(lilaBefore)).toBe(true);
    // Refused copies leave the source registered: a save in place still works and keeps the file.
    expect(sources.get('qa-project')).toMatchObject({ kind: 'folder', path: fsrc });
    await writeProjectKeeping(sources, fsrc, document, {});
    expect(await readFile(join(fsrc, ODD), 'utf8')).toBe('{}');
  });

  it('a source that changed since it was listed: E-CAMBIO-ORIGEN naming the entry and the source, destinations untouched', async () => {
    const { document } = await readProjectKeeping(sources, fsrc);
    // The folder can no longer be read (broken manifest), so the listing from the open is used;
    // one of its entries is gone.
    await writeFile(join(fsrc, 'lila-project.json'), '{');
    await rm(join(fsrc, 'maps', 'm.json'));
    const folderBefore = await folderHashes(oldFolder);
    const lilaBefore = await readFile(oldLila);
    const fresh = join(dir, 'fresh');
    await mkdir(fresh);

    for (const target of [oldFolder, oldLila, fresh, join(dir, 'fresh.lila')]) {
      const error = await refusal(writeProjectKeeping(sources, target, document, { saveAs: true, overwrite: true }));
      expect({ reason: error.reason, code: error.code, entry: error.entry }).toEqual({ reason: 'changed', code: 'E-CAMBIO-ORIGEN', entry: 'maps/m.json' });
      expect(copySourceMessage(desktopStrings('en'), error)).toBe(
        `The copy was not saved: "maps/m.json" changed or disappeared in ${fsrc}, where the project was opened from, while it was being copied. Nothing was written. Check that folder, then save again.`,
      );
      expect(copySourceMessage(desktopStrings('es'), error)).toBe(
        `La copia no se guardó: "maps/m.json" cambió o desapareció en ${fsrc}, de donde se abrió el proyecto, mientras se copiaba. No se escribió nada. Revisa esa carpeta y vuelve a guardar.`,
      );
    }
    expect(await folderHashes(oldFolder)).toEqual(folderBefore);
    expect(Buffer.from(await readFile(oldLila)).equals(lilaBefore)).toBe(true);
    expect(await readdir(fresh)).toEqual([]);
    expect(await readdir(dir)).not.toContain('fresh.lila');
  });

  it('a refusal about the destination is not taken for the source\'s', async () => {
    const { document } = await readProjectKeeping(sources, fsrc);
    const other = join(dir, 'other.lila');
    await writeFile(other, zipSync(sixEntries('other-project')));
    await expect(writeProjectKeeping(sources, other, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
  });
});

describe('a restored recovery copy finds its source again (#817, RM-04 § 11)', () => {
  let src: string;
  let recovery: string;

  beforeEach(async () => {
    src = join(dir, 'src.lila');
    await writeFile(src, zipSync(sixEntries()));
    recovery = join(dir, 'userData', 'recovery.lila');
  });

  /**
   * The previous session: the project read from `source`, then its document-only copy written as
   * `lila:writeRecovery` writes it. Returns the copy's bytes, as `lila:takeRecovery` hands them over.
   */
  async function crashAfterEditing(source: string): Promise<Uint8Array> {
    const before: SourceRegistry = new Map();
    const { document } = await readProjectKeeping(before, source);
    const bytes = encodeLila(document);
    const { id } = readLilaPreserved(bytes);
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(id), source: before.get(id)?.path ?? null });
    return (await readRecoveryFile(recovery))!.bytes;
  }

  /** What the renderer saves after «Restore»: the document of the copy. */
  async function restoredDocument(): Promise<ProjectDocument> {
    return (await readLilaFile(recovery)).document;
  }

  it('the record names the source, by the sha256 of the project id', async () => {
    await crashAfterEditing(src);
    expect(JSON.parse(await readFile(join(dir, 'userData', 'recovery-source.json'), 'utf8'))).toEqual({
      version: 1,
      project: createHash('sha256').update('qa-project').digest('hex'),
      source: src,
    });
  });

  it('same path: restore with a fresh registry, «Save as» to src.lila → all six entries kept', async () => {
    const bytes = await crashAfterEditing(src);
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: src, container: 'lila', problems: [], attachments: [{ file: ATT, size: PDF.length }] });
    await writeProjectKeeping(sources, src, await restoredDocument(), { saveAs: true });
    const hashes = await archiveHashes(src);
    expect(Object.keys(hashes).sort()).toEqual(Object.keys(FIXTURE_HASHES).sort());
    expect(pick(hashes, SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
  });

  it('elsewhere: «Save as» to copy.lila and to an empty folder carry the source\'s kept entries', async () => {
    const bytes = await crashAfterEditing(src);
    await restoreSource(sources, bytes, await readRecoverySource(recovery));
    const document = await restoredDocument();
    await writeProjectKeeping(sources, join(dir, 'copy.lila'), document, { saveAs: true });
    expect(pick(await archiveHashes(join(dir, 'copy.lila')), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));

    const again: SourceRegistry = new Map();
    await restoreSource(again, bytes, await readRecoverySource(recovery));
    const out = join(dir, 'out');
    await mkdir(out);
    await writeProjectKeeping(again, out, document, { saveAs: true });
    expect(pick(await folderHashes(out), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
  });

  it('a folder source: restore, save to the same folder removes nothing; «Save as» x.lila carries the attachment and the map', async () => {
    const fsrc = join(dir, 'fsrc');
    await writeFolder(fsrc, sixEntries());
    const bytes = await crashAfterEditing(fsrc);
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: fsrc, container: 'folder', problems: [], attachments: [{ file: ATT, size: PDF.length }] });
    const document = await restoredDocument();
    const before = Object.keys(await folderHashes(fsrc)).sort();
    await writeProjectKeeping(sources, fsrc, document, { saveAs: true });
    expect(Object.keys(await folderHashes(fsrc)).sort()).toEqual(before);
    await writeProjectKeeping(sources, join(dir, 'x.lila'), document, { saveAs: true });
    expect(pick(await archiveHashes(join(dir, 'x.lila')), [ATT, 'maps/m.json'])).toEqual(pick(FIXTURE_HASHES, [ATT, 'maps/m.json']));
  });

  it('source gone: the restore says so with the exact texts, and «Save as» writes the document alone', async () => {
    const bytes = await crashAfterEditing(src);
    await rename(src, join(dir, 'moved.lila'));
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    expect(found).toEqual({ kind: 'gone', path: src });
    expect(sources.size).toBe(0);
    expect(desktopStrings('en').recuperacionOrigen.perdido(src)).toBe(
      `The restored work came from ${src}, which is no longer there or is now another project. The restored copy holds the document only: files the original kept beside it (attachments, maps, entries this version does not read) are not included.`,
    );
    expect(desktopStrings('es').recuperacionOrigen.perdido(src)).toBe(
      `El trabajo recuperado venía de ${src}, que ya no está o ahora es otro proyecto. La copia recuperada solo tiene el documento: los archivos que el original guardaba al lado (adjuntos, mapas, entradas que esta versión no lee) no se incluyen.`,
    );
    const document = await restoredDocument();
    await writeProjectKeeping(sources, join(dir, 'anywhere.lila'), document, { saveAs: true });
    expect(pick(await archiveHashes(join(dir, 'anywhere.lila')), SIX_KEPT)).toEqual({ [ATT]: undefined, 'maps/m.json': undefined, 'notes.md': undefined });
  });

  it('source is another project: the same message; its file is written only if picked, and then refused', async () => {
    const bytes = await crashAfterEditing(src);
    await writeFile(src, zipSync(sixEntries('other-project')));
    const before = await readFile(src);
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'gone', path: src });
    const document = await restoredDocument();
    await writeProjectKeeping(sources, join(dir, 'elsewhere.lila'), document, { saveAs: true });
    await expect(writeProjectKeeping(new Map(), src, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
    expect(Buffer.from(await readFile(src)).equals(before)).toBe(true);
  });

  it('a never-saved repository records `source: null`, and its restore registers nothing', async () => {
    const bytes = encodeLila(documento());
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash('p1'), source: null });
    expect(await readRecoverySource(recovery)).toEqual({ version: 1, project: projectHash('p1'), source: null });
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'none' });
    expect(sources.size).toBe(0);
  });

  it('a copy written by an older build (no recovery-source.json) restores as before', async () => {
    const bytes = await crashAfterEditing(src);
    await rm(join(dir, 'userData', 'recovery-source.json'));
    expect(await readRecoverySource(recovery)).toBeNull();
    expect(await restoreSource(sources, bytes, null)).toEqual({ kind: 'none' });
    expect(sources.size).toBe(0);
  });

  it('a record of another project\'s copy does not describe this one', async () => {
    const bytes = await crashAfterEditing(src);
    expect(await restoreSource(sources, bytes, { project: projectHash('other-project'), source: src })).toEqual({ kind: 'none' });
  });

  it('the restore reports the source’s unreadable measurement files, and no other (#967)', async () => {
    const file = 'records/kpi-observation/kpi-a.json';
    await writeFile(src, zipSync({ ...sixEntries(), [file]: strToU8('{') }));
    const bytes = await crashAfterEditing(src);
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    expect(found.kind === 'registered' && found.problems.map((p) => p.file)).toEqual([file]);
  });

  it('the restore reports the source’s unreadable quality record files: they may name a document (#1294)', async () => {
    const file = 'records/quality-action/bad.json';
    await writeFile(src, zipSync({ ...sixEntries(), [file]: strToU8('{') }));
    const bytes = await crashAfterEditing(src);
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    expect(found.kind === 'registered' && found.problems.map((p) => p.file)).toEqual([file]);
  });

  it('the restore reports `records` itself when it cannot be read as a folder of records (#1294)', async () => {
    await writeFile(src, zipSync({ ...sixEntries(), records: strToU8('x') }));
    const bytes = await crashAfterEditing(src);
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    expect(found.kind === 'registered' && found.problems.map((p) => p.file)).toEqual(['records']);
  });

  it('a project id `constructor` (#762) hashes like any other and restores', async () => {
    const odd = join(dir, 'odd.lila');
    await writeFile(odd, zipSync(sixEntries('constructor')));
    const bytes = await crashAfterEditing(odd);
    const record = await readRecoverySource(recovery);
    expect(record?.project).toBe(createHash('sha256').update('constructor').digest('hex'));
    expect(await restoreSource(sources, bytes, record)).toEqual({ kind: 'registered', path: odd, container: 'lila', problems: [], attachments: [{ file: ATT, size: PDF.length }] });
    expect(sources.get('constructor')).toMatchObject({ kind: 'lila', path: odd });
  });

  it('clearing the copy removes its record too', async () => {
    await crashAfterEditing(src);
    await clearRecoveryFile(recovery);
    expect(await readdir(join(dir, 'userData'))).toEqual([]);
  });
});

describe('KPI measurement files (#959, RM-05 § 2) and quality records (#1291)', () => {
  /** Loaded, hand-formatted, excluded and foreign. */
  const RECORDS = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{', 'records/review/r.json': '{}', ...QUALITY_FILES };
  const HASHES = Object.fromEntries(Object.entries(RECORDS).map(([name, text]) => [name, sha256(strToU8(text))]));
  const recordsOf = async (path: string): Promise<Record<string, string>> =>
    Object.fromEntries(Object.entries(path.endsWith('.lila') ? await archiveHashes(path) : await folderHashes(path)).filter(([name]) => name.startsWith('records/')));
  async function sourceAt(kind: string): Promise<string> {
    const bytes = await hotelWith(RECORDS);
    const path = join(dir, kind);
    if (kind.endsWith('.lila')) await writeFile(path, bytes);
    else await writeFolder(path, unzipSync(bytes));
    return path;
  }
  /** What the renderer sends back: the document through the IPC's structured clone, with a rename. */
  const overIpc = (document: ProjectDocument): ProjectDocument => ({ ...structuredClone(document), name: 'Renamed' });

  it.each([['src.lila', 'copy.lila'], ['src.lila', 'copy'], ['src', 'copy'], ['src', 'copy.lila']])('%s → %s, then a save in place: every file under records/ byte for byte', async (from, to) => {
    const src = await sourceAt(from);
    const { document } = await readProjectKeeping(sources, src);
    expect(document.measurements).toHaveLength(2);
    const out = join(dir, to);
    if (!to.endsWith('.lila')) await mkdir(out);
    await writeProjectKeeping(sources, out, overIpc(document), { saveAs: true });
    expect(await recordsOf(out)).toEqual(HASHES);
    await writeProjectKeeping(sources, out, { ...overIpc(document), name: 'Again' }, {});
    expect(await recordsOf(out)).toEqual(HASHES);
    expect(await recordsOf(src)).toEqual(HASHES);
  });

  it.each(['src.lila', 'src'])('a restored recovery copy of %s saves in place and to a copy with the same bytes', async (from) => {
    const src = await sourceAt(from);
    const { document } = await readProjectKeeping(sources, src);
    const recovery = join(dir, 'recuperacion.lila');
    const bytes = encodeLila(overIpc(document));
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(document.id), source: src });
    sources = new Map();
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toMatchObject({ kind: 'registered' });
    const restored = (await readLilaFile(recovery)).document;
    expect(restored.measurements!.map((f) => [f.id, f.measurements.length])).toEqual(document.measurements!.map((f) => [f.id, f.measurements.length]));
    await writeProjectKeeping(sources, src, restored, { saveAs: true });
    expect(await recordsOf(src)).toEqual(HASHES);
    await writeProjectKeeping(sources, join(dir, 'copy.lila'), restored, { saveAs: true });
    expect(await recordsOf(join(dir, 'copy.lila'))).toEqual(HASHES);
  });
});

describe('a restored recovery copy and the files added after the crash (#1002)', () => {
  const ADDED_ROLE = 'catalog/role/role-added0outside.json';
  const ADDED_MAP = 'maps/map-added0outside.json';
  /** Every kind of file a project holds, added from outside: none is in the recovery copy. */
  const added = async (): Promise<Record<string, Uint8Array>> => ({
    [SATISFACTION_ENTRY]: strToU8(SATISFACTION),
    [ADDED_ROLE]: json({ type: 'role', id: 'role-added0outside', name: 'Night porter', revision: 1 }),
    [ADDED_MAP]: strToU8(HOTEL_MAP.replaceAll(HOTEL_MAP_ID, 'map-added0outside')),
    'processes/check-in/added.scenario.json': json({ version: 1, name: 'Added' }),
    'processes/check-in/runs/added.result.json': strToU8('{}\n'),
  });
  let folder: string;
  let lila: string;
  let recovery: string;

  beforeEach(async () => {
    const bytes = await hotelWith({ [TIME_ENTRY]: TIME, [HOTEL_MAP_ENTRY]: HOTEL_MAP });
    lila = join(dir, 'hotel.lila');
    await writeFile(lila, bytes);
    folder = join(dir, 'hotel');
    await writeFolder(folder, unzipSync(bytes));
    recovery = join(dir, 'userData', 'recovery.lila');
  });

  /** Open `source`, edit, autosave, crash: what `lila:writeRecovery` leaves. */
  async function crash(source: string, edit: (document: ProjectDocument) => ProjectDocument = (d) => d): Promise<void> {
    const before: SourceRegistry = new Map();
    const document = edit((await readProjectKeeping(before, source)).document);
    const id = document.id;
    await writeRecoveryCopy(recovery, encodeLila(document), { version: 1, project: projectHash(id), source, files: diskState(source) });
  }

  /** «Restore» on the next launch; returns what the first save writes. */
  async function restore(): Promise<ProjectDocument> {
    const bytes = (await readRecoveryFile(recovery))!.bytes;
    expect((await restoreSource(sources, bytes, await readRecoverySource(recovery))).kind).toBe('registered');
    return (await readLilaFile(recovery)).document;
  }

  const firstObject = 'role';
  const without = (document: ProjectDocument): ProjectDocument => {
    const gone = document.catalog!.find((object) => object.type === firstObject)!;
    return { ...document, catalog: document.catalog!.filter((object) => object !== gone), maps: [], measurements: [] };
  };

  it('a folder keeps every added file, byte for byte, on the first save and on the next', async () => {
    await crash(folder);
    const extra = await added();
    await writeFolder(folder, extra);
    const document = await restore();
    const expected = Object.fromEntries(Object.entries(extra).map(([name, bytes]) => [name, sha256(bytes)]));
    for (const options of [{ saveAs: true }, {}]) {
      await writeProjectKeeping(sources, folder, document, options);
      expect(pick(await folderHashes(folder), Object.keys(extra))).toEqual(expected);
    }
  });

  it('a second save keeps a file added to an open folder, no crash needed', async () => {
    const { document } = await readProjectKeeping(sources, folder);
    await writeFolder(folder, await added());
    await writeProjectKeeping(sources, folder, document, {});
    await writeProjectKeeping(sources, folder, document, {});
    expect(Object.keys(await folderHashes(folder))).toEqual(expect.arrayContaining(Object.keys(await added())));
  });

  it('what the person deleted before the crash is still deleted', async () => {
    const before = Object.keys(await folderHashes(folder));
    await crash(folder, without);
    await writeFolder(folder, await added());
    await writeProjectKeeping(sources, folder, await restore(), { saveAs: true });
    const after = Object.keys(await folderHashes(folder));
    const gone = before.filter((name) => !after.includes(name));
    expect(gone.map((name) => name.split('/')[0]).sort()).toEqual(['catalog', 'maps', 'records']);
    expect(after).toEqual(expect.arrayContaining(Object.keys(await added())));
  });

  // #1400: the first save after the restore ends what the crashed session knew of them.
  it.each([
    ['folder', 'there'],
    ['folder', 'away'],
    ['lila', 'there'],
    ['lila', 'away'],
  ] as const)('what was deleted before the crash and another program adds again later is kept (%s, %s at the restore)', async (kind, where) => {
    const source = kind === 'folder' ? folder : lila;
    const list = async (): Promise<Record<string, string>> => (kind === 'folder' ? folderHashes(folder) : archiveHashes(lila));
    const before = await list();
    const bytes = kind === 'folder' ? {} : unzipSync(await readFile(lila));
    if (kind === 'folder') for (const name of Object.keys(before)) bytes[name] = await readFile(join(folder, name));
    await crash(source, without);
    if (where === 'away') {
      await rename(source, `${source}.away`);
      adoptDiskState(source, []); // the next launch knows nothing of it
      expect((await restoreSource(sources, (await readRecoveryFile(recovery))!.bytes, await readRecoverySource(recovery))).kind).toBe('gone');
      await rename(`${source}.away`, source);
    } else await restore();
    const document = (await readLilaFile(recovery)).document;
    await writeProjectKeeping(sources, source, document, { saveAs: true });
    const saved = await list();
    const gone = Object.keys(before).filter((name) => !(name in saved));
    expect(gone.map((name) => name.split('/')[0]).sort()).toEqual(['catalog', 'maps', 'records']);
    const again = Object.fromEntries(gone.map((name) => [name, bytes[name]!]));
    if (kind === 'folder') await writeFolder(folder, again);
    else await writeFile(lila, zipSync({ ...unzipSync(await readFile(lila)), ...again }));
    for (const options of [{ overwrite: true }, {}]) {
      await writeProjectKeeping(sources, source, document, options);
      expect(pick(await list(), gone)).toEqual(pick(before, gone));
    }
  });

  it.each([
    ['a changed measurement file', TIME_ENTRY, async (path: string) => writeFile(path, TIME.replace('5.2', '5.25'))],
    ['a removed map', HOTEL_MAP_ENTRY, async (path: string) => rm(path)],
    // A process added from outside is a changed manifest: the notice names it, nothing is written.
    ['a process added to the manifest', 'lila-project.json', async (path: string) => {
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      manifest.processes.push({ ...manifest.processes[0], id: 'process-added0outside', slug: 'added' });
      await writeFile(path, JSON.stringify(manifest));
      const model = await readFile(join(dirname(path), 'processes', manifest.processes[0].slug, 'model.bpmn'));
      await writeFolder(dirname(path), { 'processes/added/model.bpmn': model });
    }],
  ])('%s after the crash is an external change', async (_name, entry, change) => {
    await crash(folder);
    await change(join(folder, entry));
    const document = await restore();
    const hashes = await folderHashes(folder);
    await expect(writeProjectKeeping(sources, folder, document, { saveAs: true })).rejects.toMatchObject({
      code: 'E-CAMBIO-EXTERNO',
      message: expect.stringContaining(entry.split('/').at(-1)!),
    });
    expect(await folderHashes(folder)).toEqual(hashes);
  });

  it('a .lila changed after the crash is not written; unchanged, it is saved as without a crash', async () => {
    await crash(lila);
    const changed = await hotelWith({ [TIME_ENTRY]: TIME, [HOTEL_MAP_ENTRY]: HOTEL_MAP, ...(await added()) });
    const original = await readFile(lila);
    await writeFile(lila, changed);
    const document = await restore();
    await expect(writeProjectKeeping(sources, lila, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(sha256(await readFile(lila))).toBe(sha256(changed));

    await writeFile(lila, original);
    await crash(lila);
    const again = await restore();
    await writeProjectKeeping(sources, lila, again, { saveAs: true });
    const restored = await archiveHashes(lila);
    await writeFile(lila, original);
    const plain: SourceRegistry = new Map();
    await writeProjectKeeping(plain, lila, (await readProjectKeeping(plain, lila)).document, {});
    expect(restored).toEqual(await archiveHashes(lila));
  });

  it('a folder without outside changes is saved as without a crash', async () => {
    const copy = join(dir, 'plain');
    await writeFolder(copy, unzipSync(await readFile(lila)));
    await crash(folder);
    await writeProjectKeeping(sources, folder, await restore(), { saveAs: true });
    const plain: SourceRegistry = new Map();
    await writeProjectKeeping(plain, copy, (await readProjectKeeping(plain, copy)).document, {});
    expect(await folderHashes(folder)).toEqual(await folderHashes(copy));
  });

  it('a file renamed outside to another letter case is not removed', async () => {
    await crash(folder, without);
    const renamed = join(folder, 'records', 'kpi-observation', basename(TIME_ENTRY).toUpperCase().replace('.JSON', '.json'));
    await rename(join(folder, TIME_ENTRY), renamed);
    await writeProjectKeeping(sources, folder, await restore(), { saveAs: true });
    expect(await readFile(renamed, 'utf8')).toBe(TIME);
  });

  it('a record without the file list (an older build) removes nothing', async () => {
    await crash(folder, without);
    const record = (await readRecoverySource(recovery))!;
    await writeRecoveryCopy(recovery, (await readRecoveryFile(recovery))!.bytes, { version: 1, project: record.project, source: folder });
    const before = Object.keys(await folderHashes(folder));
    await writeProjectKeeping(sources, folder, await restore(), { saveAs: true });
    expect(Object.keys(await folderHashes(folder))).toEqual(expect.arrayContaining(before));
  });
  const NIGHT = 'processes/check-in/night.scenario.json';
  const withNight = (document: ProjectDocument): ProjectDocument => ({
    ...document,
    scenarios: { ...document.scenarios, 'night.scenario.json': { version: 1, name: 'Night' } },
  });

  it.each([
    // What appears is a readable file of its kind: one that is not is never written over (#1441).
    ['a new scenario', NIGHT, withNight, '{"outside":true}\n'],
    ['a new catalog object', ADDED_ROLE, (d: ProjectDocument) => ({ ...d, catalog: [...d.catalog!, { type: 'role' as const, id: 'role-added0outside', name: 'Mine', revision: 1 }] }), '{"type":"role","id":"role-added0outside","name":"Theirs","revision":1}\n'],
    ['a new map', ADDED_MAP, (d: ProjectDocument) => ({ ...d, maps: [...d.maps!, JSON.parse(HOTEL_MAP.replaceAll(HOTEL_MAP_ID, 'map-added0outside'))] }), HOTEL_MAP.replaceAll(HOTEL_MAP_ID, 'map-added0outside').replace(/"name": ?"/, '$&Theirs ')],
  ])('%s does not overwrite a file of that name created outside (#1028)', async (_name, entry, edit, outside) => {
    const document = edit((await readProjectKeeping(sources, folder)).document);
    await writeFolder(folder, { [entry]: strToU8(outside) });
    const hashes = await folderHashes(folder);
    await expect(writeProjectKeeping(sources, folder, document, {})).rejects.toMatchObject({
      code: 'E-CAMBIO-EXTERNO',
      message: expect.stringContaining(entry.split('/').at(-1)!),
    });
    expect(await folderHashes(folder)).toEqual(hashes);
    await writeProjectKeeping(sources, folder, document, { overwrite: true });
    expect((await folderHashes(folder))[entry]).not.toBe(hashes[entry]);
  });

  it('a file that appeared with the content to be written does not refuse the save, nor does a case-only rename', async () => {
    const document = withNight((await readProjectKeeping(sources, folder)).document);
    await writeFolder(folder, { [NIGHT]: strToU8(`${JSON.stringify({ version: 1, name: 'Night' }, null, 2)}\n`) });
    await writeProjectKeeping(sources, folder, document, {});
    const renamed = withNight(document);
    const scenarios = renamed.scenarios as Record<string, unknown>;
    scenarios['Night.scenario.json'] = { version: 1, name: 'Night again' };
    delete scenarios['night.scenario.json'];
    // On a case-sensitive file system this is just a new file.
    await writeProjectKeeping(sources, folder, renamed, {});
  });

  it('a version 1 folder: a new scenario does not overwrite one created outside (#1028)', async () => {
    const one = join(dir, 'one');
    await mkdir(one);
    const first: ProjectDocument = { id: 'p1', name: 'One', model: { id: 'm', name: 'model.bpmn', revision: 1, xml: '<definitions/>' }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    await writeProjectKeeping(sources, one, first, {});
    const { document } = await readProjectKeeping(sources, one);
    await writeFolder(one, { 'night.scenario.json': strToU8('{"outside":true}\n') });
    const hashes = await folderHashes(one);
    const edited = { ...document, scenarios: { 'night.scenario.json': { version: 1, name: 'Night' } } };
    await expect(writeProjectKeeping(sources, one, edited, {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await folderHashes(one)).toEqual(hashes);
  });

  it('after a restore whose source could not be read, a save does not overwrite what changed (#1028)', async () => {
    await crash(folder, withNight);
    const model = join(folder, 'processes', 'check-in', 'model.bpmn');
    await rm(model);
    await writeFolder(folder, { [NIGHT]: strToU8('{"outside":true}\n') });
    adoptDiskState(folder, []); // the next launch knows nothing of the folder
    const bytes = (await readRecoveryFile(recovery))!.bytes;
    expect((await restoreSource(sources, bytes, await readRecoverySource(recovery))).kind).toBe('gone');
    const hashes = await folderHashes(folder);
    const document = (await readLilaFile(recovery)).document;
    await expect(writeProjectKeeping(sources, folder, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await folderHashes(folder)).toEqual(hashes);
  });
  it('a folder with only model.bpmn: a new scenario does not overwrite one created outside (#1028)', async () => {
    const bare = join(dir, 'bare');
    await mkdir(bare);
    await writeFile(join(bare, 'model.bpmn'), '<definitions/>');
    const { document } = await readProjectKeeping(sources, bare);
    await writeFolder(bare, { 'night.scenario.json': strToU8('{"outside":true}\n') });
    const hashes = await folderHashes(bare);
    const edited = { ...document, scenarios: { 'night.scenario.json': { version: 1, name: 'Night' } } };
    await expect(writeProjectKeeping(sources, bare, edited, {})).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await folderHashes(bare)).toEqual(hashes);
  });

  it.each([
    ['straße', 'STRASSE'],
    ['caf\u0065\u0301', 'caf\u00e9'],
  ])('renaming the scenario %s to %s is not taken for a file created outside', async (from, to) => {
    const document = (await readProjectKeeping(sources, folder)).document;
    const named = (name: string): ProjectDocument => ({ ...document, scenarios: { [`${name}.scenario.json`]: { version: 1, name } } });
    await writeProjectKeeping(sources, folder, named(from), {});
    await writeProjectKeeping(sources, folder, named(to), {});
  });

  it('restored while the source could not be reached, a save does not overwrite what changed (#1028)', async () => {
    await crash(folder);
    const away = join(dir, 'away');
    await rename(folder, away);
    adoptDiskState(folder, []); // the next launch knows nothing of the folder
    const bytes = (await readRecoveryFile(recovery))!.bytes;
    expect((await restoreSource(sources, bytes, await readRecoverySource(recovery))).kind).toBe('gone');
    await rename(away, folder);
    await writeFile(join(folder, 'processes', 'check-in', 'model.bpmn'), '<definitions/>');
    const hashes = await folderHashes(folder);
    const document = (await readLilaFile(recovery)).document;
    await expect(writeProjectKeeping(sources, folder, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await folderHashes(folder)).toEqual(hashes);
  });
});

describe('the frozen files of saved versions (#1223, RM-09 §§ 2.5, 3.3)', () => {
  const lacking = (hotel: Awaited<ReturnType<typeof versionsHotel>>, id: string): Promise<Uint8Array<ArrayBuffer>> =>
    versionsHotelLila(Object.fromEntries(Object.keys(hotel.files).filter((n) => n === cardEntry(id) || n.startsWith(frozenEntry(id, ''))).map((n) => [n, null])));
  async function put(path: string, kind: string, bytes: Uint8Array): Promise<void> {
    if (kind === '.lila') await writeFile(path, bytes);
    else await writeFolder(path, unzipSync(bytes));
  }
  async function records(path: string, kind: string): Promise<Record<string, string>> {
    const entries =
      kind === '.lila'
        ? Object.entries(unzipSync(new Uint8Array(await readFile(path))))
        : await Promise.all(Object.keys(await folderHashes(path)).map(async (n) => [n, new Uint8Array(await readFile(join(path, n)))] as const));
    return Object.fromEntries(entries.filter(([n]) => n.startsWith('records/')).map(([n, b]) => [n, Buffer.from(b).toString('utf8')]));
  }
  const without = (document: ProjectDocument, id: string): ProjectDocument => ({ ...document, versions: document.versions!.filter((v) => v.id !== id) });

  it.each(['.lila', 'folder'])('%s: a version another program added stays through a save in place with overwrite, and through copies', async (kind) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, await lacking(hotel, ARCHIVED));
    const { document } = await readProjectKeeping(sources, src);
    if (kind === '.lila') await writeFile(src, await versionsHotelLila());
    else for (const [name, text] of Object.entries(hotel.files)) if (name.includes(ARCHIVED)) await writeFolder(src, { [name]: strToU8(text) });
    await writeProjectKeeping(sources, src, document, { saveAs: false, overwrite: true });
    expect(await records(src, kind)).toEqual(hotel.files);
    for (const [copy, to] of [['.lila', join(dir, 'copy.lila')], ['folder', join(dir, 'copy')]] as const) {
      if (copy === 'folder') await mkdir(to);
      await writeProjectKeeping(sources, to, document, { saveAs: true });
      expect(await records(to, copy), copy).toEqual(hotel.files);
    }
  });

  it.each(['.lila', 'folder'])('%s: a new version is written, and a deleted one leaves with its files', async (kind) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, await lacking(hotel, RELEASED));
    const { document } = await readProjectKeeping(sources, src);
    const card = hotel.cards.find((c) => c.id === RELEASED)!;
    const created = { ...document, versions: [...document.versions!, card], versionContents: { [RELEASED]: contentOf(hotel, RELEASED) } };
    await writeProjectKeeping(sources, src, created, {});
    expect(await records(src, kind)).toEqual(hotel.files);
    await writeProjectKeeping(sources, src, without(document, ARCHIVED), {});
    expect(await records(src, kind)).toEqual(Object.fromEntries(Object.entries(filesWithout(hotel, ARCHIVED)).filter(([n]) => !n.includes(RELEASED))));
  });

  it.each(['.lila', 'folder'])('%s: after «Restore» a card the copy lacks stays, and one deleted then leaves', async (kind) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, await versionsHotelLila());
    const before: SourceRegistry = new Map();
    const read = await readProjectKeeping(before, src);
    // Deleted, not saved, and the session ends.
    const bytes = encodeLila(without(read.document, ARCHIVED));
    const recovery = join(dir, 'userData', 'recovery.lila');
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(read.document.id), source: src, files: diskState(src) });
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    // The window gets the card back from the source (#1234), beside what the copy holds.
    const back = found.kind === 'registered' ? found.versions! : [];
    expect(back.map((card) => card.id)).toEqual([ARCHIVED]);
    const copy = (await readLilaFile(recovery)).document;
    const document = { ...copy, versions: [...copy.versions!, ...back] };
    await writeProjectKeeping(sources, src, document, {});
    expect(await records(src, kind)).toEqual(hotel.files);
    await writeProjectKeeping(sources, src, without(document, ARCHIVED), {});
    expect(await records(src, kind)).toEqual(filesWithout(hotel, ARCHIVED));
  });

  it.each([['.lila', true], ['folder', true], ['folder', false]] as const)('%s: a card «Restore» brought back can be deleted before the first save (in the crashed session: %s) (#1234)', async (kind, seen) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, seen ? await versionsHotelLila() : await lacking(hotel, ARCHIVED));
    const before: SourceRegistry = new Map();
    const read = await readProjectKeeping(before, src);
    const bytes = encodeLila(without(read.document, ARCHIVED));
    const recovery = join(dir, 'userData', 'recovery.lila');
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(read.document.id), source: src, files: diskState(src) });
    // Another program adds it after the crash.
    if (!seen) for (const [name, text] of Object.entries(hotel.files)) if (name.includes(ARCHIVED)) await writeFolder(src, { [name]: strToU8(text) });
    await restoreSource(sources, bytes, await readRecoverySource(recovery));
    await writeProjectKeeping(sources, src, (await readLilaFile(recovery)).document, {});
    expect(await records(src, kind)).toEqual(filesWithout(hotel, ARCHIVED));
  });

  const texts = async (project: string, id: unknown): Promise<Record<string, string> | null> => {
    const files = await readVersionFiles(sources, project, id);
    return files === null ? null : Object.fromEntries(files.map(([name, bytes]) => [name, Buffer.from(bytes).toString('utf8')]));
  };

  it.each(['.lila', 'folder'])('%s: one version of the open project is read by id, only the files its card names (#1234)', async (kind) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, await versionsHotelLila({ [frozenEntry(RELEASED, 'notes.md')]: 'not of the version', [cardEntry('broken')]: '{' }));
    const { document } = await readProjectKeeping(sources, src);
    const frozen = (id: string): Record<string, string> =>
      Object.fromEntries(hotel.cards.find((card) => card.id === id)!.files.map(({ name }) => [name, hotel.files[frozenEntry(id, name)]!]));
    expect(await texts(document.id, RELEASED)).toEqual(frozen(RELEASED));
    expect(await texts(document.id, ARCHIVED)).toEqual(frozen(ARCHIVED));
    for (const id of ['../x', `../process-version/${RELEASED}`, 'broken', 'toString', 'version-000000000000', 7]) {
      expect(await readVersionFiles(sources, document.id, id), String(id)).toBeNull();
    }
    expect(await readVersionFiles(sources, 'another-project', RELEASED)).toBeNull();

    // Another project is opened: the first one is no longer answered, nor after «no project».
    const other = join(dir, 'other.lila');
    await writeFile(other, archive({}));
    await readProjectKeeping(sources, other);
    expect(await readVersionFiles(sources, document.id, RELEASED)).toBeNull();
    expect(await readVersionFiles(sources, 'p1', RELEASED)).toBeNull();
    // ... unless that Open is taken back.
    undoLastRead(sources);
    expect(await texts(document.id, RELEASED)).toEqual(frozen(RELEASED));
    forgetProject(sources);
    expect(await readVersionFiles(sources, document.id, RELEASED)).toBeNull();
  });

  it('a folder: a link in the place of a frozen file is not followed, and a missing one is left out (#1234)', async () => {
    const hotel = await versionsHotel();
    const src = join(dir, 'hotel');
    await put(src, 'folder', await versionsHotelLila());
    const { document } = await readProjectKeeping(sources, src);
    await writeFile(join(dir, 'outside'), 'secret');
    await rm(join(src, frozenEntry(RELEASED, 'model.bpmn')));
    await symlink(join(dir, 'outside'), join(src, frozenEntry(RELEASED, 'model.bpmn')));
    await rm(join(src, frozenEntry(RELEASED, 'as-is.scenario.json')));
    expect(await texts(document.id, RELEASED)).toEqual({ 'to-be.scenario.json': hotel.files[frozenEntry(RELEASED, 'to-be.scenario.json')] });
  });

  it.each(['.lila', 'folder'])('%s: «Restore» tells a card of the source that cannot be read, and answers its saved versions (#1234)', async (kind) => {
    const hotel = await versionsHotel();
    const src = join(dir, kind === '.lila' ? 'hotel.lila' : 'hotel');
    await put(src, kind, await versionsHotelLila({ [cardEntry('broken')]: '{' }));
    const before: SourceRegistry = new Map();
    const read = await readProjectKeeping(before, src);
    const bytes = encodeLila(read.document);
    const recovery = join(dir, 'userData', 'recovery.lila');
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(read.document.id), source: src, files: diskState(src) });
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    expect(found).toMatchObject({ kind: 'registered', problems: [{ file: cardEntry('broken') }] });
    expect(found).not.toHaveProperty('versions');
    expect(Object.keys((await texts(read.document.id, RELEASED))!)).toHaveLength(hotel.cards.find((c) => c.id === RELEASED)!.files.length);
  });
});

// #1421: a stored run that already says what a save would write is left as it is, so no save is refused.
describe('a stored run formatted by another tool', () => {
  const TIMES = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
  const PROCESS = { started: 1, completed: 1, inFlight: 0, cycleTime: TIMES, waitTime: TIMES, throughputPerHour: 1, costPerCase: 0, totalCost: 0 };
  const RUN = {
    id: 'r1',
    scenarioName: 'as-is',
    inputs: { modelRevision: 0, scenarioRevision: 0, xml: '', scenario: JSON.parse(readFileSync(new URL('../../../examples/pedido/as-is.scenario.json', import.meta.url), 'utf8')) as object },
    result: { elements: {}, flows: {}, resources: {}, process: PROCESS, bottlenecks: [], warnings: [] },
    note: 'Café',
  };
  const entry = 'runs/r1.result.json';
  const layouts: Record<string, (text: string) => string> = {
    CRLF: (text) => text.replace(/\n/g, '\r\n'),
    compact: (text) => JSON.stringify(JSON.parse(text)),
    'no final newline': (text) => text.trimEnd(),
  };
  const CASES = Object.keys(layouts).flatMap((layout) => (['latin1', 'utf8'] as const).flatMap((encoding) => ['.lila', 'folder'].map((from) => ({ layout, encoding, from }))));

  /** A project of one process with that run, at `dir/source` as a `.lila` or a folder. */
  async function source(layout: string, encoding: 'latin1' | 'utf8', from: string): Promise<{ path: string; bytes: Buffer }> {
    const entries = unzipSync(encodeLila({ ...documento(), scenarios: {}, runs: [RUN] as never }));
    const bytes = Buffer.from(layouts[layout]!(Buffer.from(entries[entry]!).toString('utf8')), encoding);
    entries[entry] = bytes;
    const path = join(dir, from === '.lila' ? 'source.lila' : 'source');
    if (from === '.lila') await writeFile(path, zipSync(entries));
    else {
      for (const [name, data] of Object.entries(entries)) {
        await mkdir(dirname(join(path, name)), { recursive: true });
        await writeFile(join(path, name), data);
      }
    }
    return { path, bytes };
  }

  it.each(CASES)('$layout, $encoding, from a $from: «Save as» to a folder, two saves, reopened, a second process', async ({ layout, encoding, from }) => {
    const { path, bytes } = await source(layout, encoding, from);
    const copy = join(dir, 'copy');
    await mkdir(copy);
    let { document } = await readProjectKeeping(sources, path);
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    const left = await readFile(join(copy, entry));
    // A copy writes a UTF-8 run as Lila does; one that is not UTF-8 takes its bytes with it.
    if (encoding === 'latin1') expect(left.equals(bytes)).toBe(true);
    for (const name of ['one', 'two']) await writeProjectKeeping(sources, copy, { ...document, name }, {});
    ({ document } = await readProjectKeeping(sources, copy));
    for (const name of ['three', 'four']) await writeProjectKeeping(sources, copy, { ...document, name }, {});
    expect(await readFile(join(copy, entry))).toEqual(left);
    const first = processesOf(document)[0]!;
    const two = withProcesses(document, ['a', 'b'].map((slug) => ({ ...first, slug, name: slug, model: { ...first.model, id: `m_${slug}` }, runs: slug === 'a' ? first.runs : [] })));
    for (let i = 0; i < 2; i++) await writeProjectKeeping(sources, copy, two, {});
    ({ document } = await readProjectKeeping(sources, copy));
    await writeProjectKeeping(sources, copy, document, {});
    expect(processesOf((await readProjectKeeping(sources, copy)).document)[0]!.runs).toEqual(first.runs);
  });

  it('a file with other bytes that reads the same is left as it is', async () => {
    const { path } = await source('compact', 'latin1', 'folder');
    const { document } = await readProjectKeeping(sources, path);
    const twin = Buffer.from((await readFile(join(path, entry))).map((byte) => (byte === 0xe9 ? 0xe8 : byte)));
    await writeFile(join(path, entry), twin);
    for (let i = 0; i < 2; i++) await writeProjectKeeping(sources, path, document, {});
    expect((await readFile(join(path, entry))).equals(twin)).toBe(true);
  });

  it.each(['latin1', 'utf8'] as const)('%s: saved in place twice; a run that says something else is still refused', async (encoding) => {
    const { path, bytes } = await source('CRLF', encoding, 'folder');
    const { document } = await readProjectKeeping(sources, path);
    for (let i = 0; i < 2; i++) await writeProjectKeeping(sources, path, document, {});
    expect((await readFile(join(path, entry))).equals(bytes)).toBe(true);
    const other = { ...document, runs: [{ ...document.runs[0]!, note: 'Other' }] };
    await expect(writeProjectKeeping(sources, path, other, {})).rejects.toMatchObject({ code: 'E-RUN-DUPLICADO' });
    expect((await readFile(join(path, entry))).equals(bytes)).toBe(true);
  });
});

/** The document `id` with its `attachment` field set, or removed for `undefined`, as `replaceFile`/`detachFile` leave it. */
function withAttachment(document: ProjectDocument, id: string, attachment: unknown): ProjectDocument {
  const catalog = document.catalog!.map((object) => {
    if (object.id !== id) return object;
    const { attachment: _gone, ...rest } = object;
    return (attachment === undefined ? rest : { ...rest, attachment }) as typeof object;
  });
  return { ...document, catalog };
}

describe.each(['.lila', 'folder'] as const)('the attachments of a save, %s (#948, RM-04 § 4.3, § 5.2)', (form) => {
  // A document whose id is a name of `Object.prototype` (#762), in every case below.
  const ID = 'constructor';
  const NEW = strToU8('%PDF-1.4 attached now\n');
  const FILE = `attachments/${sha256(NEW)}.pdf`;
  /** `document-txt` of the fixture alone refers to it: never staged by this session. */
  const OLD = ENTRY.txt;
  let root: string;
  let staging: Staging;
  let at: string;
  let other: string;
  let document: ProjectDocument;

  const fresh = () => createStaging(root, { protectedProject: async () => null });
  const stagedFolder = () => join(root, projectHash(document.id));
  async function put(path: string, entries: Record<string, Uint8Array>): Promise<void> {
    await rm(path, { recursive: true, force: true });
    if (path.endsWith('.lila')) await writeFile(path, zipSync(entries));
    else await writeFolder(path, entries);
  }
  async function entriesAt(path: string): Promise<Record<string, Uint8Array>> {
    if (path.endsWith('.lila')) return unzipSync(new Uint8Array(await readFile(path)));
    const files = (await readdir(path, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    return Object.fromEntries(await Promise.all(files.map(async (file) => {
      const full = join(file.parentPath, file.name);
      return [full.slice(path.length + 1), new Uint8Array(await readFile(full))] as const;
    })));
  }
  const shaAt = async (path: string, name: string): Promise<string | null> => {
    const bytes = (await entriesAt(path))[name];
    return bytes === undefined ? null : sha256(bytes);
  };
  const allAt = async (path: string) => Object.fromEntries(Object.entries(await entriesAt(path)).map(([name, bytes]) => [name, sha256(bytes)]));
  const save = (to = at, options: object = {}, by: Staging = staging) => writeProjectKeeping(sources, to, document, to === at ? options : { saveAs: true, ...options }, by);
  async function attach(id = ID): Promise<void> {
    const source = join(dir, 'new.pdf');
    await writeFile(source, NEW);
    document = withAttachment(document, id, await staging.stage({ project: document.id, dir: at, id, source }));
  }

  beforeEach(async () => {
    root = join(dir, 'userData', 'attachments');
    staging = fresh();
    const [lila, folder] = [join(dir, 'at.lila'), join(dir, 'at')];
    [at, other] = form === '.lila' ? [lila, folder] : [folder, lila];
    await put(at, attachmentsHotelEntries());
    // «Save as» to a folder: the dialog made it.
    if (form === '.lila') await mkdir(other);
    ({ document } = await readProjectKeeping(sources, at));
  });

  it('writes a staged attachment in place and in a Save As of either form, and reports it', async () => {
    await attach();
    const report = await save();
    expect(report.attachmentsWritten).toEqual([FILE]);
    expect(report.attachments).toContainEqual({ file: FILE, size: NEW.length });
    expect(await shaAt(at, FILE)).toBe(sha256(NEW));
    // Written from the staging folder too when the source does not hold it yet.
    await put(at, attachmentsHotelEntries());
    ({ document } = await readProjectKeeping(sources, at));
    await attach();
    for (const to of [other, join(dir, `copy${form === '.lila' ? '.lila' : ''}`)]) {
      if (form === 'folder' && to !== other) await mkdir(to);
      sources.clear();
      await readProjectKeeping(sources, at);
      expect((await save(to)).attachmentsWritten, to).toContain(FILE);
      expect(await shaAt(to, FILE)).toBe(sha256(NEW));
      expect(await shaAt(to, OLD)).toBe(sha256((await entriesAt(at))[OLD]!));
    }
  });

  it.each([['attached in this session', true], ['that came with the repository', false]])(
    'an attachment %s, removed by a save, comes back with an undo, in place and in the other form', async (_name, now) => {
      if (now) {
        await attach();
        await save();
      }
      const [id, file] = now ? [ID, FILE] : ['document-txt', OLD];
      const [before, hash] = [document, await shaAt(at, file)];
      document = withAttachment(document, id, undefined);
      expect((await save()).attachmentsRemoved).toContain(file);
      expect(await shaAt(at, file)).toBeNull();
      expect([...(await readStagingIndex(stagedFolder())).values()]).toContainEqual(expect.objectContaining({ id, file }));
      const removed = document;
      document = before;
      expect((await save()).attachmentsWritten).toEqual([file]);
      expect(await shaAt(at, file)).toBe(hash);
      document = removed;
      await save();
      expect(await shaAt(at, file)).toBeNull();
      await save(other);
      document = before;
      await save(other, { saveAs: false });
      expect(await shaAt(other, file)).toBe(hash);
    });

  it('replaces a damaged entry when the right file is attached again, also after its removal', async () => {
    await attach();
    await save();
    const damaged = NEW.slice();
    damaged[9]! ^= 1;
    const again = async () => {
      await put(at, { ...(await entriesAt(at)), [FILE]: damaged });
      sources.clear();
      ({ document } = await readProjectKeeping(sources, at));
      // A new session: nothing staged.
      await rm(root, { recursive: true, force: true });
    };
    await again();
    await attach();
    expect((await save()).attachmentsWritten).toEqual([FILE]);
    expect(await shaAt(at, FILE)).toBe(sha256(NEW));
    await again();
    document = withAttachment(document, ID, undefined);
    await save();
    expect(await shaAt(at, FILE)).toBeNull();
    await attach();
    expect((await save()).attachmentsWritten).toEqual([FILE]);
    expect(await shaAt(at, FILE)).toBe(sha256(NEW));
  });

  it('a staged file that is gone refuses the save by its names, changing nothing, until attached again or removed', async () => {
    await attach();
    const [before, baseline] = [await allAt(at), sources.get(document.id)];
    const index = await readFile(join(stagedFolder(), 'index.json'), 'utf8');
    await rm(join(stagedFolder(), FILE));
    const error = await save().catch((e: unknown) => e);
    const refusal = saveRefusal(error, document, desktopStrings('en'))!;
    expect(refusal.message).toMatch(/^E-ADJUNTO \(unreadable\): The attached file "new\.pdf" .*"constructor"/);
    expect(saveRefusal(error, document, desktopStrings('es'))!.message).toContain('"new.pdf"');
    expect(await allAt(at)).toEqual(before);
    expect(sources.get(document.id)).toBe(baseline);
    expect(await readFile(join(stagedFolder(), 'index.json'), 'utf8')).toBe(index);
    const refused = document;
    // Removed from every document that uses it, the save goes on.
    document = withAttachment(document, ID, undefined);
    expect((await save()).attachmentsWritten).toEqual([]);
    document = refused;
    await expect(save()).rejects.toThrow();
    await attach();
    await save();
    expect(await shaAt(at, FILE)).toBe(sha256(NEW));
  });

  it('keeps the right bytes, not an earlier damaged copy of them', async () => {
    const [good, right] = [document, (await entriesAt(at))[OLD]!];
    const damaged = right.slice();
    damaged[0]! ^= 1;
    await put(at, { ...(await entriesAt(at)), [OLD]: damaged });
    ({ document } = await readProjectKeeping(sources, at));
    const referring = document;
    document = withAttachment(document, 'document-txt', undefined);
    await save();
    expect(await shaAt(join(stagedFolder()), OLD)).toBe(sha256(damaged));
    // The document and the right file come back from outside, and are opened in another session.
    document = good;
    sources.clear();
    await put(at, attachmentsHotelEntries());
    ({ document } = await readProjectKeeping(sources, at));
    expect(await shaAt(at, OLD)).toBe(sha256(right));
    document = withAttachment(document, 'document-txt', undefined);
    await save();
    expect(await shaAt(at, OLD)).toBeNull();
    document = referring;
    await save();
    expect(await shaAt(at, OLD)).toBe(sha256(right));
  });

  it('a right staged copy is not replaced by a damaged entry that a save removes', async () => {
    await attach();
    await save();
    const container = await entriesAt(at);
    await put(at, { ...container, [FILE]: strToU8('damaged') });
    await readProjectKeeping(sources, at);
    const withFile = document;
    document = withAttachment(document, ID, undefined);
    await save();
    expect(await shaAt(at, FILE)).toBeNull();
    expect(await shaAt(stagedFolder(), FILE)).toBe(sha256(NEW));
    document = withFile;
    await save();
    expect(await shaAt(at, FILE)).toBe(sha256(NEW));
  });

  it('a save that fails after copying what it removes leaves the staged copies and records of before', async () => {
    await attach();
    await save();
    // The same content under the name another document gave it: its own record stays as it is.
    document = withAttachment(document, ID, { ...(document.catalog!.find(({ id }) => id === ID)!['attachment'] as object), name: 'renamed.pdf' });
    await save();
    await staging.stage({ project: document.id, dir: at, id: 'document-svg', source: join(dir, 'new.pdf') });
    // A staged copy with other bytes: the entry's take its place, and it does not go with the undo.
    await writeFile(join(stagedFolder(), ENTRY.png), 'other bytes');
    const [folder, container] = [await allAt(stagedFolder()), await allAt(at)];
    const failing: Staging = {
      ...staging,
      saving: (project, task) => staging.saving(project, (session) => task({
        ...session,
        keep: async (...args) => {
          await session.keep(...args);
          expect([...(await readStagingIndex(stagedFolder())).values()]).toContainEqual({ id: ID, sha256: sha256(NEW), file: FILE, name: 'new.pdf' });
          expect(await shaAt(stagedFolder(), OLD)).not.toBeNull();
          throw new Error('cut');
        },
      })),
    };
    for (const id of [ID, 'document-txt', 'document-png']) document = withAttachment(document, id, undefined);
    await expect(save(at, {}, failing)).rejects.toThrow('cut');
    expect(await allAt(stagedFolder())).toEqual({ ...folder, [ENTRY.png]: container[ENTRY.png] });
    expect(await allAt(at)).toEqual(container);
  });

  it('a read that was not shown never decides a removal; what a save wrote since does', async () => {
    // Another program: a new document with its file, and one more reference to a file already there.
    const container = await entriesAt(at);
    const theirs = strToU8('%PDF-1.4 theirs\n');
    const file = `attachments/${sha256(theirs)}.pdf`;
    const object = (id: string, attachment: object) => json({ type: 'document', id, name: id, revision: 1, attachment });
    const txt = document.catalog!.find(({ id }) => id === 'document-txt')!['attachment'] as object;
    await put(at, {
      ...container, [file]: theirs,
      'catalog/document/colleague.json': object('colleague', { file, name: 'theirs.pdf', mediaType: 'application/pdf', size: theirs.length, sha256: sha256(theirs) }),
      'catalog/document/second.json': object('second', txt),
    });
    const onScreen = document;
    const read = (await readProjectKeeping(sources, at)).document;
    document = withAttachment(withAttachment(onScreen, 'document-txt', undefined), 'document-png', undefined);
    expect((await save()).attachmentsRemoved).toEqual([ENTRY.png]);
    expect(await shaAt(at, file)).toBe(sha256(theirs));
    expect(await shaAt(at, OLD)).not.toBeNull();
    // Shown and saved: from here on it is this session's to remove.
    document = read;
    await save();
    document = withAttachment(read, 'colleague', undefined);
    expect((await save()).attachmentsRemoved).toEqual([file]);
  });

  it('the whole staging folder deleted by hand refuses the save, index and all', async () => {
    await attach();
    for (const gone of [stagedFolder(), root]) {
      await rm(gone, { recursive: true, force: true });
      const error = await save().catch((e: unknown) => e);
      expect(saveRefusal(error, document, desktopStrings('en'))?.message, gone).toContain('"new.pdf"');
      expect(await shaAt(at, FILE)).toBeNull();
    }
    await attach();
    expect((await save()).attachmentsWritten).toEqual([FILE]);
  });

  it('a folder in place of a staged entry or of the index gives way', async () => {
    for (const name of [OLD, 'index.json']) await mkdir(join(stagedFolder(), name, 'x'), { recursive: true });
    const before = document;
    document = withAttachment(document, 'document-txt', undefined);
    await save();
    expect(await shaAt(at, OLD)).toBeNull();
    document = before;
    expect((await save()).attachmentsWritten).toEqual([OLD]);
    await rm(join(stagedFolder(), 'index.json'));
    for (const name of [FILE, 'index.json']) await mkdir(join(stagedFolder(), name, 'x'), { recursive: true });
    await attach();
    expect((await save()).attachmentsWritten).toEqual([FILE]);
  });

  it('on a disk without hard links, what a save removes is copied, and comes back', async () => {
    const before = document;
    document = withAttachment(document, 'document-txt', undefined);
    disk.links = false;
    try { await save(); } finally { disk.links = true; }
    expect(await shaAt(at, OLD)).toBeNull();
    document = before;
    expect((await save()).attachmentsWritten).toEqual([OLD]);
    expect(await shaAt(at, OLD)).toBe(OLD.slice(12, 76));
  });

  it('an entry nothing refers to, pruned after an undo, comes back with the redo', async () => {
    const source = join(dir, 'orphan.pdf');
    await writeFile(source, 'orphan');
    const undone = document;
    const redone = withAttachment(document, ID, await staging.stage({ project: document.id, dir: at, id: ID, source }));
    document = undone;
    expect((await save(at, { prune: true })).attachmentsRemoved).toContain(ENTRY.orphan);
    expect(await shaAt(at, ENTRY.orphan)).toBeNull();
    document = redone;
    await save();
    expect(await shaAt(at, ENTRY.orphan)).toBe(sha256(strToU8('orphan')));
  });

  it('without a staging folder to keep it in, a removal is refused and nothing changes', async () => {
    const [before, baseline] = [await allAt(at), sources.get(document.id)];
    await writeFile(join(dir, 'userData'), 'a file where the folder goes');
    document = withAttachment(document, 'document-txt', undefined);
    const error = await save().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotKeptError);
    expect(saveRefusal(error, document, desktopStrings('en'))!.message).toMatch(/^E-ADJUNTO \(\w+\): .*Nothing was saved/);
    expect(await allAt(at)).toEqual(before);
    expect(sources.get(document.id)).toBe(baseline);
    await rm(join(dir, 'userData'));
    await save();
    expect(await shaAt(at, OLD)).toBeNull();
  });

  it('copies before the container loses the entry, and takes the copy back only while the container still has it', async () => {
    const baseline = sources.get(document.id);
    const before = await allAt(at);
    let lose = false;
    const failing: Staging = {
      ...staging,
      saving: (project, task) => staging.saving(project, (session) => task({
        ...session,
        keep: async (...args) => {
          await session.keep(...args);
          expect(await allAt(at)).toMatchObject(before);
          expect((await allAt(stagedFolder()))[OLD]).toBe(before[OLD]);
          expect((await readStagingIndex(stagedFolder())).size).toBeGreaterThan(0);
          // What a commit cut half-way leaves: the entry already gone.
          if (lose) await rm(form === '.lila' ? at : join(at, OLD));
          throw new Error('cut');
        },
      })),
    };
    document = withAttachment(document, 'document-txt', undefined);
    await expect(save(at, {}, failing)).rejects.toThrow('cut');
    expect(await allAt(at)).toEqual(before);
    expect(Object.keys(await allAt(stagedFolder()))).toEqual([]);
    expect(sources.get(document.id)).toBe(baseline);
    lose = true;
    await expect(save(at, {}, failing)).rejects.toThrow('cut');
    expect((await allAt(stagedFolder()))[OLD]).toBe(before[OLD]);
  });

  it('two saves at once, and a stage meanwhile, each find the state the one before left', async () => {
    await attach();
    const withNew = document;
    const without = withAttachment(document, ID, undefined);
    const source = join(dir, 'late.pdf');
    await writeFile(source, 'late');
    await Promise.all([
      writeProjectKeeping(sources, at, withNew, {}, staging),
      staging.stage({ project: document.id, dir: at, id: 'document-png', source }),
      writeProjectKeeping(sources, at, without, {}, staging),
    ]);
    expect(await shaAt(at, FILE)).toBeNull();
    expect([...(await readStagingIndex(stagedFolder())).values()].map(({ id }) => id).sort()).toEqual([ID, 'document-png']);
    expect(await shaAt(stagedFolder(), FILE)).toBe(sha256(NEW));
  });

  it('does not follow a link in the staging folder', async () => {
    await attach();
    const secret = join(dir, 'secret.pdf');
    await writeFile(secret, NEW);
    await rm(join(stagedFolder(), FILE));
    await symlink(secret, join(stagedFolder(), FILE));
    await expect(save()).rejects.toThrow();
    expect(await shaAt(at, FILE)).toBeNull();
  });

  it('without attachments, writes byte for byte what it wrote without a staging folder', async () => {
    const files = Object.fromEntries(Object.entries(attachmentsHotelEntries()).filter(([name]) => !name.startsWith('attachments/')));
    for (const id of ['document-txt', 'document-short']) delete files[`catalog/document/${id}.json`];
    files['catalog/document/constructor.json'] = json({ type: 'document', id: 'constructor', name: 'Plain', revision: 1 });
    for (const name of Object.keys(files)) if (name.startsWith('catalog/document/') && name !== 'catalog/document/constructor.json') delete files[name];
    const results = [];
    for (const by of [undefined, staging]) {
      await put(at, files);
      sources.clear();
      const opened = (await readProjectKeeping(sources, at)).document;
      await writeProjectKeeping(sources, at, { ...opened, name: 'Renamed' }, {}, by);
      results.push(form === '.lila' ? sha256(new Uint8Array(await readFile(at))) : await allAt(at));
    }
    expect(results[1]).toEqual(results[0]);
    expect(await readdir(root).catch(() => [])).toEqual([]);
  });

  it('a restored copy writes back both its attachments, the one of its source and the staged one', async () => {
    const recovery = join(dir, 'userData', 'recovery.lila');
    await attach();
    await writeRecoveryCopy(recovery, encodeLila(document), { version: 1, project: projectHash(document.id), source: at });
    const { bytes } = (await readRecoveryFile(recovery))!;
    const container = await entriesAt(at);
    for (const to of [at, other]) {
      await put(at, container);
      const again: SourceRegistry = new Map();
      const found = await restoreSource(again, bytes, await readRecoverySource(recovery));
      const held = [...(found.kind === 'registered' ? found.attachments : []), ...(await fresh().present(projectHash(document.id)))];
      expect(missingAttachments(bytes, held)).toEqual(['x.pdf']);
      const report = await writeProjectKeeping(again, to, document, { saveAs: true }, fresh());
      expect(report.attachmentsWritten, to).toContain(FILE);
      expect(await shaAt(to, FILE)).toBe(sha256(NEW));
      expect(await shaAt(to, OLD)).toBe(sha256(container[OLD]!));
    }
    // The source is gone: only the staged one is written, and what is missing is named.
    await rm(at, { recursive: true });
    const elsewhere = join(dir, `elsewhere${form}`);
    if (form === 'folder') await mkdir(elsewhere);
    const again: SourceRegistry = new Map();
    expect(await restoreSource(again, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'gone', path: at });
    const missing = missingAttachments(bytes, await fresh().present(projectHash(document.id)));
    expect(missing).toContain('quiet-hours.txt');
    expect(missing).not.toContain('new.pdf');
    await writeProjectKeeping(again, elsewhere, document, { saveAs: true }, fresh());
    expect(await shaAt(elsewhere, FILE)).toBe(sha256(NEW));
  });

  it('a restored copy that had removed an attachment removes it by the document of its source', async () => {
    const recovery = join(dir, 'userData', 'recovery.lila');
    document = withAttachment(document, 'document-txt', undefined);
    await writeRecoveryCopy(recovery, encodeLila(document), { version: 1, project: projectHash(document.id), source: at });
    sources.clear();
    await restoreSource(sources, (await readRecoveryFile(recovery))!.bytes, await readRecoverySource(recovery));
    expect((await save(at, { saveAs: true })).attachmentsRemoved).toEqual([OLD]);
    expect(await shaAt(stagedFolder(), OLD)).toBe(shaOf(attachmentsHotelEntries()[OLD]!));
  });
});

describe('«Save as» from a folder with a folder that can no longer be listed (#1505)', () => {
  const RUN = { id: 'r1', scenarioName: 'AS-IS', inputs: {}, result: {} };
  const PROCESS = 'processes/front-desk';
  /** A version 1 project with one run, or the repository of `sixEntries` with what else it needs. */
  async function source(version: 1 | 3): Promise<string> {
    const from = join(dir, 'source');
    await writeFolder(
      from,
      version === 1
        ? {
            'lila-project.json': json({ version: 1, id: 'v1', name: 'One', model: { id: 'Process_FrontDesk', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }),
            'model.bpmn': strToU8(BPMN),
            'runs/r1.result.json': json(RUN),
          }
        : { ...sixEntries(), [`${PROCESS}/runs/r1.result.json`]: json(RUN) },
    );
    return from;
  }

  it.each([
    [1, 'runs'],
    [1, ''],
    [3, `${PROCESS}/runs`],
    [3, PROCESS],
    [3, 'catalog/role'],
    [3, 'maps'],
    [3, 'records/process-version'],
    [3, 'attachments'],
  ] as const)('version %i, "%s", only listing fails: refused to a folder and to a .lila, naming it, nothing written', async (version, folder) => {
    const from = await source(version);
    await mkdir(join(from, folder), { recursive: true });
    const { document } = await readProjectKeeping(sources, from);
    await mkdir(join(dir, 'copy'));
    const before = await folderHashes(dir);
    unlistable.add(join(from, folder));
    for (const to of [join(dir, 'copy'), join(dir, 'copy.lila')]) {
      const error: unknown = await writeProjectKeeping(sources, to, document, { saveAs: true }).then(() => 'written', (e: unknown) => e);
      expect(error).toBeInstanceOf(CopySourceError);
      expect(error).toMatchObject({ reason: 'uncarried', entry: folder || 'source', source: from });
    }
    unlistable.clear();
    expect(await folderHashes(dir)).toEqual(before);
    expect(await readdir(join(dir, 'copy'))).toEqual([]);
    // Once it can be listed again, the copy is written.
    await writeProjectKeeping(sources, join(dir, 'copy'), document, { saveAs: true });
  });

  it('runs/ replaced by a file is refused the same way; moved away, the copy holds the runs', async () => {
    const from = await source(1);
    const { document } = await readProjectKeeping(sources, from);
    await rename(join(from, 'runs'), join(dir, 'aside'));
    await writeFile(join(from, 'runs'), 'not a folder');
    await mkdir(join(dir, 'copy'));
    await expect(writeProjectKeeping(sources, join(dir, 'copy'), document, { saveAs: true })).rejects.toMatchObject({ entry: 'runs' });
    await rm(join(from, 'runs'));
    await writeProjectKeeping(sources, join(dir, 'copy'), document, { saveAs: true });
    expect(Object.keys(await folderHashes(join(dir, 'copy')))).toContain('runs/r1.result.json');
  });

  it('only lstat of a process model is not permitted (EPERM): refused naming the process folder', async () => {
    const from = await source(3);
    const { document } = await readProjectKeeping(sources, from);
    unpermitted.add(join(from, PROCESS, 'model.bpmn'));
    await expect(writeProjectKeeping(sources, join(dir, 'copy.lila'), document, { saveAs: true })).rejects.toMatchObject({ entry: PROCESS });
  });

  it('processes/ replaced by a file is no refused permission: the document is still saved elsewhere', async () => {
    const from = await source(3);
    const { document } = await readProjectKeeping(sources, from);
    await rm(join(from, 'processes'), { recursive: true });
    await writeFile(join(from, 'processes'), 'not a folder');
    await mkdir(join(dir, 'copy'));
    await writeProjectKeeping(sources, join(dir, 'copy'), document, { saveAs: true });
    expect(Object.keys(await folderHashes(join(dir, 'copy')))).toContain(`${PROCESS}/model.bpmn`);
  });

  /** Whether a mode takes access away: not from root, and not on Windows. */
  const chmodWorks = ((): boolean => {
    const probe = mkdtempSync(join(tmpdir(), 'lila-mode-'));
    chmodSync(probe, 0);
    try {
      readdirSync(probe);
      return false;
    } catch {
      return true;
    } finally {
      chmodSync(probe, 0o700);
      rmdirSync(probe);
    }
  })();

  /** «Save as» of `source(version)`, opened and then given mode 000 at `name`, to a folder and to a .lila. */
  async function saveWithNoAccess(version: 1 | 3, name: string): Promise<unknown[]> {
    const from = await source(version);
    const runs = join(from, version === 1 ? '' : PROCESS, 'runs');
    // A .lila checks a run's result, which the one of `source` does not have.
    await rm(runs, { recursive: true });
    await mkdir(runs);
    const { document } = await readProjectKeeping(sources, from);
    const mode = (await stat(join(from, name))).mode;
    await mkdir(join(dir, 'copy'));
    await chmod(join(from, name), 0);
    const outcomes: unknown[] = [];
    try {
      for (const to of ['copy', 'copy.lila']) {
        // Each destination from the source as opened, not from the copy before it.
        outcomes.push(await writeProjectKeeping(new Map(sources), join(dir, to), document, { saveAs: true }).then(() => 'written', (e: unknown) => e));
      }
    } finally {
      await chmod(join(from, name), mode);
    }
    return outcomes;
  }

  it.skipIf(!chmodWorks).each([
    ['processes', 'processes'],
    [PROCESS, PROCESS],
    [`${PROCESS}/model.bpmn`, `${PROCESS}/model.bpmn`],
    [`${PROCESS}/runs`, `${PROCESS}/runs`],
    ['records', 'records'],
  ])('mode 000 on "%s": refused naming "%s", nothing written', async (name, entry) => {
    await mkdir(join(await source(3), 'records', 'process-version'), { recursive: true });
    for (const error of await saveWithNoAccess(3, name)) expect(error).toMatchObject({ reason: 'uncarried', entry });
    expect(await readdir(join(dir, 'copy'))).toEqual([]);
    await expect(stat(join(dir, 'copy.lila'))).rejects.toThrow();
  });

  it.skipIf(!chmodWorks).each([
    [1, ''],
    [1, 'model.bpmn'],
    [3, 'lila-project.json'],
  ] as const)('version %i, mode 000 on the root or a file of it ("%s"): the document is still saved elsewhere', async (version, name) => {
    expect(await saveWithNoAccess(version, name)).toEqual(['written', 'written']);
  });
});

describe('a loose diagram and an outside change (#948)', () => {
  it('a loose diagram has no baseline, and its save no attachments', async () => {
    const staging = createStaging(join(dir, 'staging'), { protectedProject: async () => null });
    await writeFile(join(dir, 'a.bpmn'), XML);
    const read = await readProjectKeeping(sources, dir, 'a.bpmn');
    expect(read.loose).toBe(true);
    const report = await writeProjectKeeping(sources, dir, read.document, { diagramOnly: true, modelFile: 'a.bpmn' }, staging);
    expect(report).not.toHaveProperty('attachments');
    expect(sources.size).toBe(0);
  });

  it('an entry a catalog file written outside refers to is not removed from a folder', async () => {
    const staging = createStaging(join(dir, 'staging'), { protectedProject: async () => null });
    const at = join(dir, 'at');
    await writeFolder(at, attachmentsHotelEntries());
    const { document } = await readProjectKeeping(sources, at);
    const pulled = JSON.parse(Buffer.from(attachmentsHotelEntries()['catalog/document/document-txt.json']!).toString('utf8')) as object;
    await writeFile(join(at, 'catalog/document/pulled.json'), json({ ...pulled, id: 'pulled' }));
    const report = await writeProjectKeeping(sources, at, withAttachment(document, 'document-txt', undefined), {}, staging);
    expect(report.attachmentsRemoved).toEqual([]);
    expect(sha256(new Uint8Array(await readFile(join(at, ENTRY.txt))))).toBe(shaOf(attachmentsHotelEntries()[ENTRY.txt]!));
  });
});

describe.each(['.lila', 'folder'] as const)('quality records through «Restore», %s (#1301)', (form) => {
  let src: string;
  let recovery: string;
  const files = async (): Promise<Record<string, string>> => {
    const entries =
      form === '.lila'
        ? Object.entries(unzipSync(new Uint8Array(await readFile(src))))
        : await Promise.all(Object.keys(await folderHashes(src)).map(async (n) => [n, new Uint8Array(await readFile(join(src, n)))] as const));
    return Object.fromEntries(entries.filter(([n]) => n.startsWith('records/quality') || n.startsWith('records/kpi')).map(([n, b]) => [n, Buffer.from(b).toString('utf8')]));
  };
  const BROKEN = 'records/quality-finding/broken.json';
  beforeEach(async () => {
    src = join(dir, form === '.lila' ? 'quality.lila' : 'quality');
    recovery = join(dir, 'userData', 'recovery.lila');
    const hotel = decodeLila(await measuredHotel());
    const quality = qualityHotel();
    const document: ProjectDocument = { ...hotel, quality: quality.quality!, qualityRecords: quality.qualityRecords! };
    if (form === 'folder') await mkdir(src);
    await writeProjectKeeping(new Map(), src, document, { saveAs: true });
    if (form === '.lila') await writeFile(src, zipSync({ ...unzipSync(new Uint8Array(await readFile(src))), [BROKEN]: strToU8('not json') }));
    else await writeFolder(src, { [BROKEN]: strToU8('not json') });
  });

  /** The session reads `src`, writes a recovery copy of `change(document)` and ends; then «Restore». */
  async function crash(change: (document: ProjectDocument) => ProjectDocument, older = false): Promise<{ restored: ProjectDocument; found: Awaited<ReturnType<typeof restoreSource>> }> {
    const before: SourceRegistry = new Map();
    const { document } = await readProjectKeeping(before, src);
    const bytes = encodeLila(change(document));
    // A build that did not know the records listed none of their files as its own.
    const state = diskState(src).filter(([name]) => !older || !/records.(quality|kpi)/.test(name));
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(document.id), source: src, files: state });
    adoptDiskState(src, []);
    const found = await restoreSource(sources, bytes, await readRecoverySource(recovery));
    return { restored: (await readLilaFile(recovery)).document, found };
  }

  it('a new, a changed and a deleted record are saved, every other file byte for byte', async () => {
    const before = await files();
    let added = '';
    let changed = '';
    let deleted = '';
    const { restored, found } = await crash((document) => {
      const [first, second, ...rest] = document.qualityRecords!;
      added = `records/quality-finding/added.json`;
      changed = `records/${first!.type}/${first!.id}.json`;
      deleted = `records/${second!.type}/${second!.id}.json`;
      const finding = document.qualityRecords!.find((r) => r.type === 'quality-finding')!;
      return { ...document, qualityRecords: [{ ...first!, name: 'Renamed' }, ...rest, { ...finding, id: 'added', name: 'New' }] };
    });
    expect(found.kind === 'registered' ? found.problems.map((p) => p.file) : []).toEqual([BROKEN]);
    await writeProjectKeeping(sources, src, restored, {});
    const after = await files();
    expect(Object.keys(after).sort()).toEqual([...Object.keys(before).filter((n) => n !== deleted), added].sort());
    expect(after[added]).toContain('"name": "New"');
    expect(after[changed]).toContain('"name": "Renamed"');
    for (const name of Object.keys(before)) if (name !== deleted && name !== changed) expect(after[name], name).toBe(before[name]);
  });

  it('a copy of a build that did not hold records removes none of them, nor the measurements', async () => {
    const before = await files();
    const { restored } = await crash(({ quality: _quality, qualityRecords: _records, measurements: _values, ...document }) => document as ProjectDocument, true);
    await writeProjectKeeping(sources, src, restored, {});
    expect(await files()).toEqual(before);
    await writeProjectKeeping(sources, src, restored, {});
    expect(await files()).toEqual(before);
  });
});

describe('a measurement file that changed between the crash and the restore (#1191)', () => {
  const KPI = TIME_ENTRY.split('/').at(-1)!.replace('.json', '');
  const BAD = '{ not json';
  let recovery: string;
  beforeEach(() => {
    recovery = join(dir, 'userData', 'recovery.lila');
  });

  async function sourceAt(kind: string, time: string): Promise<string> {
    const bytes = await hotelWith({ [TIME_ENTRY]: time });
    const path = join(dir, kind);
    if (kind.endsWith('.lila')) await writeFile(path, bytes);
    else await writeFolder(path, unzipSync(bytes));
    return path;
  }
  /** Writes (`null`: removes) the measurement file from outside. */
  async function setTime(path: string, text: string | null): Promise<void> {
    if (!path.endsWith('.lila')) return text === null ? rm(join(path, TIME_ENTRY)) : writeFile(join(path, TIME_ENTRY), text);
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    if (text === null) delete entries[TIME_ENTRY];
    else entries[TIME_ENTRY] = strToU8(text);
    await writeFile(path, zipSync(entries));
  }
  const timeIn = async (path: string): Promise<string | undefined> =>
    path.endsWith('.lila')
      ? Buffer.from(unzipSync(new Uint8Array(await readFile(path)))[TIME_ENTRY] ?? []).toString() || undefined
      : await readFile(join(path, TIME_ENTRY), 'utf8').catch(() => undefined);
  /** Open, edit and crash, as `lila:writeRecovery` leaves it. */
  async function crash(source: string): Promise<void> {
    const before: SourceRegistry = new Map();
    const { document } = await readProjectKeeping(before, source);
    const unreadable = excludedMeasurements(before.get(document.id)!);
    await writeRecoveryCopy(recovery, encodeLila({ ...document, name: 'Edited' }), { version: 1, project: projectHash(document.id), source, files: diskState(source), unreadable });
  }
  /** A destination; a folder is there already, as the dialog leaves it. */
  async function outAt(to: string): Promise<string> {
    if (!to.endsWith('.lila')) await mkdir(join(dir, to), { recursive: true });
    return join(dir, to);
  }
  /** «Restore»: the document on screen, with what main hands over. */
  async function restore(): Promise<ProjectDocument> {
    const found = await restoreSource(sources, (await readRecoveryFile(recovery))!.bytes, await readRecoverySource(recovery));
    if (found.kind !== 'registered') throw new Error(found.kind);
    const { document } = await readLilaFile(recovery);
    return found.measurements === undefined ? document : { ...document, measurements: [...(document.measurements ?? []), ...found.measurements] };
  }
  const ALL = [['src', 'copy'], ['src', 'copy.lila'], ['src.lila', 'copy'], ['src.lila', 'copy.lila']] as const;

  it.each([...ALL, ['src', 'src'], ['src.lila', 'src.lila']] as const)('broken meanwhile: the save %s → %s is refused naming the file and its project; repaired or removed, it goes', async (from, to) => {
    const source = await sourceAt(from, TIME);
    await crash(source);
    await setTime(source, BAD);
    const document = await restore();
    const out = await outAt(to);
    const refused = await writeProjectKeeping(sources, out, document, { saveAs: true }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(UnreadableMeasurementsError);
    expect(refused).toMatchObject({ entry: TIME_ENTRY, container: source });
    if (from === to) {
      expect(await timeIn(source)).toBe(BAD);
      // Repaired, it is still a file that changed outside.
      await setTime(source, TIME.replace('5.2', '55.25'));
      await expect(writeProjectKeeping(sources, out, document, { saveAs: true })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
      return;
    }
    expect(await (to.endsWith('.lila') ? readdir(dir) : readdir(out))).not.toContain(to.endsWith('.lila') ? to : 'lila-project.json');
    await setTime(source, to === 'copy' ? null : TIME);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    expect(JSON.parse((await timeIn(out))!)).toEqual(JSON.parse(TIME));
  });

  it('the refusal is said in both languages', () => {
    for (const locale of ['en', 'es'] as const) {
      const text = desktopStrings(locale).medicionesIlegibles(TIME_ENTRY, '/work/hotel');
      expect(text).toContain(TIME_ENTRY);
      expect(text).toContain('/work/hotel');
    }
    expect(desktopStrings('es').medicionesIlegibles('a', 'b')).toMatch(/^No se guardó nada/);
  });

  it.each(ALL)('repaired meanwhile: «Save as» %s → %s holds the measurements, and the source is untouched', async (from, to) => {
    const source = await sourceAt(from, BAD);
    await crash(source);
    await setTime(source, TIME);
    const document = await restore();
    expect(document.measurements!.map(({ id }) => id)).toEqual([KPI]);
    const out = await outAt(to);
    await writeProjectKeeping(sources, out, document, { saveAs: true });
    expect(await timeIn(out)).toBe(TIME);
    await writeProjectKeeping(sources, out, { ...document, name: 'Again' }, {});
    expect(await timeIn(out)).toBe(TIME);
    expect(await timeIn(source)).toBe(TIME);
  });

  it('repaired meanwhile, in place in a folder: an edit is saved, and a change after the restore is not written over', async () => {
    const source = await sourceAt('src', BAD);
    await crash(source);
    await setTime(source, TIME);
    const document = await restore();
    const edited = { ...document, measurements: document.measurements!.map((file) => ({ ...file, measurements: file.measurements.slice(0, 1) })) };
    await setTime(source, newer);
    await expect(writeProjectKeeping(sources, source, edited, { saveAs: true })).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    expect(await timeIn(source)).toBe(newer);

    sources = new Map();
    const again = await restore();
    const less = { ...again, measurements: again.measurements!.map((file) => ({ ...file, measurements: file.measurements.slice(0, 1) })) };
    await writeProjectKeeping(sources, source, less, { saveAs: true });
    expect(JSON.parse((await timeIn(source))!).measurements).toHaveLength(1);
  });

  /** Writes a copy; the entries it asks about first, or `null` when it is written without a question. */
  async function askedBy(out: string, document: ProjectDocument): Promise<readonly string[] | null> {
    try {
      await writeProjectKeeping(sources, out, document, { saveAs: true });
      return null;
    } catch (error) {
      if (!(error instanceof MissedMeasurementsError)) throw error;
      return error.entries;
    }
  }
  const newer = TIME.replace('5.2', '55.25');

  it.each(ALL)('repaired after the restore, %s → %s: asked first and nothing written; agreed, the copy goes without and later ones need no question', async (from, to) => {
    const source = await sourceAt(from, BAD);
    await crash(source);
    const document = await restore();
    expect(document.measurements).toBeUndefined();
    await setTime(source, TIME);
    const out = await outAt(to);
    expect(await askedBy(out, document)).toEqual([TIME_ENTRY]);
    expect(await (to.endsWith('.lila') ? readdir(dir) : readdir(out))).not.toContain(to.endsWith('.lila') ? to : 'lila-project.json');
    await writeProjectKeeping(sources, out, document, { saveAs: true, withoutMeasurements: [TIME_ENTRY] });
    expect(await timeIn(out)).toBeUndefined();
    expect(await askedBy(join(dir, 'second.lila'), document)).toBeNull();
    expect(await timeIn(source)).toBe(TIME);
  });

  it('repaired after the restore and saved in place: a copy made later still asks', async () => {
    const source = await sourceAt('src', TIME);
    await readProjectKeeping(sources, source);
    await setTime(source, BAD);
    const { document } = await readProjectKeeping(sources, source);
    await setTime(source, TIME);
    await writeProjectKeeping(sources, source, { ...document, name: 'Edited' }, { overwrite: true });
    expect(await timeIn(source)).toBe(TIME);
    for (const to of ['n.lila', 'n2.lila']) expect(await askedBy(join(dir, to), document)).toEqual([TIME_ENTRY]);
  });

  it.each(['src', 'src.lila'])('damaged at the restore and repaired with other values (%s): asked, for the copy gets the older ones; with the same, not', async (from) => {
    const source = await sourceAt(from, TIME);
    await crash(source);
    await setTime(source, BAD);
    const document = await restore();
    await setTime(source, newer);
    expect(await askedBy(join(dir, 'n.lila'), document)).toEqual([TIME_ENTRY]);
    await setTime(source, TIME);
    expect(await askedBy(join(dir, 'n.lila'), document)).toBeNull();
    expect(await timeIn(join(dir, 'n.lila'))).toBe(TIME);
  });

  const without = (document: ProjectDocument): ProjectDocument => {
    const { measurements: _none, ...rest } = document;
    return { ...rest, catalog: document.catalog!.filter(({ id }) => id !== KPI) };
  };

  it.each(ALL)('the KPI deleted here once its file was repaired, %s → %s: no copy has the file, nor asks; undone, they all have it', async (from, to) => {
    const source = await sourceAt(from, TIME);
    await crash(source);
    await setTime(source, BAD);
    const document = await restore();
    await setTime(source, TIME);
    const out = await outAt(to);
    expect(await askedBy(out, without(document))).toBeNull();
    expect(await timeIn(out)).toBeUndefined();
    expect(await askedBy(join(dir, 'second.lila'), without(document))).toBeNull();
    expect(await timeIn(join(dir, 'second.lila'))).toBeUndefined();
    for (const name of ['third.lila', 'fourth.lila']) {
      expect(await askedBy(join(dir, name), document)).toBeNull();
      expect(await timeIn(join(dir, name))).toBe(TIME);
    }
  });

  it.each(['src', 'src.lila'])('damaged at open, removed, the KPI deleted, the file put back (%s): no copy has it; with the delete undone, asked', async (from) => {
    const source = await sourceAt(from, BAD);
    const { document } = await readProjectKeeping(sources, source);
    await setTime(source, TIME);
    expect(await askedBy(join(dir, 'a.lila'), document)).toEqual([TIME_ENTRY]);
    expect(await askedBy(join(dir, 'a.lila'), without(document))).toBeNull();
    expect(await timeIn(join(dir, 'a.lila'))).toBeUndefined();
  });

  it('values edited or taken out here are not asked about: the source is as it was read', async () => {
    const source = await sourceAt('src', TIME);
    const { document } = await readProjectKeeping(sources, source);
    expect(await askedBy(join(dir, 'a.lila'), { ...document, measurements: [] })).toBeNull();
    expect(await timeIn(join(dir, 'a.lila'))).toBeUndefined();
  });

  it('a second crash, of a copy that holds the measurements of a damaged file: repaired, they are not there twice', async () => {
    const source = await sourceAt('src', TIME);
    await crash(source);
    await setTime(source, BAD);
    const document = await restore();
    const unreadable = excludedMeasurements(sources.get(document.id)!);
    expect(unreadable).toEqual([TIME_ENTRY]);
    await writeRecoveryCopy(recovery, encodeLila(document), { version: 1, project: projectHash(document.id), source, files: diskState(source), unreadable });
    await setTime(source, TIME);
    sources = new Map();
    expect((await restore()).measurements!.map(({ id }) => id)).toEqual([KPI]);
  });

  it.each(['src', 'src.lila'])('another project in the place of the source (%s): the state of the file is not known', async (kind) => {
    const source = await sourceAt(kind, TIME);
    const { document } = await readProjectKeeping(sources, source);
    const other = (text: string): string => JSON.stringify({ ...JSON.parse(text), id: 'another' });
    if (kind === 'src') await writeFile(join(source, 'lila-project.json'), other(await readFile(join(source, 'lila-project.json'), 'utf8')));
    else {
      const entries = unzipSync(new Uint8Array(await readFile(source)));
      await writeFile(source, zipSync({ ...entries, 'lila-project.json': strToU8(other(new TextDecoder().decode(entries['lila-project.json']))) }));
    }
    expect(await measurementFileState(sources, document.id, KPI)).toBeNull();
  });

  it('a file added after the crash is not taken for a repaired one, and one still broken is not loaded', async () => {
    const source = await sourceAt('src', BAD);
    await crash(source);
    await writeFile(join(source, SATISFACTION_ENTRY), SATISFACTION);
    expect((await restore()).measurements).toBeUndefined();
  });

  it.each(['src', 'src.lila'])('the state of the file is read from %s each time it is asked', async (kind) => {
    const source = await sourceAt(kind, TIME);
    const { document } = await readProjectKeeping(sources, source);
    const state = (): ReturnType<typeof measurementFileState> => measurementFileState(sources, document.id, KPI);
    expect(await state()).toBe('readable');
    await setTime(source, BAD);
    expect(await state()).toBe('unreadable');
    await setTime(source, null);
    expect(await state()).toBe('absent');
    expect(await measurementFileState(sources, document.id, 'constructor')).toBe('absent');
    expect(await measurementFileState(sources, 'another', KPI)).toBeNull();
    expect(await measurementFileState(sources, document.id, '../../x')).toBeNull();
    await rm(source, { recursive: true });
    expect(await state()).toBeNull();
  });

  it('a folder of measurements that is a link is not followed: the file is unreadable', async () => {
    const source = await sourceAt('src', TIME);
    const { document } = await readProjectKeeping(sources, source);
    const at = dirname(join(source, TIME_ENTRY));
    await rename(at, join(dir, 'moved'));
    await symlink(join(dir, 'moved'), at, 'dir');
    expect(await measurementFileState(sources, document.id, KPI)).toBe('unreadable');
  });
});
