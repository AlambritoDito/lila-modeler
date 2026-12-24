/**
 * Tests of `keptEntries.ts` with real files (`mkdtemp`), without Electron: the path the desktop's
 * `lila:readProject`, `lila:openRecent`, `lila:writeProject` and `lila:takeRecovery` handlers take
 * (#690, #817). Calling the engine writers directly would not show what the desktop passes them.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeLila, processesOf, readLilaPreserved, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { adoptDiskState, diskState, FolderGoneError, keptFromFolder, keptFromPreserved, preservedFromFolder, readLilaFile, readProjectFolder, readQuietly, writeLilaFile, writeProjectFolder, type NewerLilaError } from '@lila-modeler/engine/project-fs';
import { HOTEL_MAP, HOTEL_MAP_ENTRY, HOTEL_MAP_ID } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { ARCHIVED, cardEntry, contentOf, filesWithout, frozenEntry, RELEASED, versionsHotel, versionsHotelLila } from '../../../packages/engine/test/project/fixtures/versions-hotel.js';
import { hotelWith, SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY } from '../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { QUALITY_FILES } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import {
  diskErrorMessage,
  CopySourceError,
  copySourceMessage,
  projectHash,
  readProjectKeeping,
  restoreSource,
  writeProjectKeeping,
  type SourceRegistry,
} from './keptEntries.js';
import { clearRecoveryFile, readRecoveryFile, readRecoverySource, writeRecoveryCopy } from './recovery.js';
import { desktopStrings } from './strings/index.js';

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
    // What the app sends once `a` is deleted (`snapshotConRevision`): version 1, the process at the top.
    const { process: _process, processes, ...rest } = document;
    const { slug, name, ...left } = processes![0]!;
    const sent: ProjectDocument = { ...rest, ...left, ...(told ? { process: { slug, name } } : {}) };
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
        `The copy was not saved: "${ODD}" in ${fsrc} could not be read, or its name cannot be copied (see the problems shown when the project was opened). Nothing was written. Fix or rename it there, then save again.`,
      );
      expect(copySourceMessage(desktopStrings('es'), error)).toBe(
        `La copia no se guardó: "${ODD}", en ${fsrc}, no se pudo leer o su nombre no se puede copiar (mira los problemas que se mostraron al abrir el proyecto). No se escribió nada. Corrígelo o cámbiale el nombre allí y vuelve a guardar.`,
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
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: src, container: 'lila', problems: [] });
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
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: fsrc, container: 'folder', problems: [] });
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
    expect(await restoreSource(sources, bytes, record)).toEqual({ kind: 'registered', path: odd, container: 'lila', problems: [] });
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
    const first: ProjectDocument = { version: 1, id: 'p1', name: 'One', model: { id: 'm', name: 'model.bpmn', revision: 1, xml: '<definitions/>' }, scenarios: {}, scenarioRevisions: {}, runs: [] };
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
    await restoreSource(sources, bytes, await readRecoverySource(recovery));
    const document = (await readLilaFile(recovery)).document;
    await writeProjectKeeping(sources, src, document, {});
    expect(await records(src, kind)).toEqual(hotel.files);
    await writeProjectKeeping(sources, src, without(document, RELEASED), {});
    expect(await records(src, kind)).toEqual(filesWithout(hotel, RELEASED));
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

// #1393: «Save as» carries what another program added to the source and the open document does not know.
describe('«Save as» after another program added to the source (#1393)', () => {
  const DIRECTIONS = [['.lila', '.lila'], ['.lila', 'folder'], ['folder', '.lila'], ['folder', 'folder']] as const;
  const CASES = DIRECTIONS.flatMap(([from, to]) => [false, true].map((overwrite) => ({ from, to, overwrite })));
  const TIMES = { min: 0, max: 0, mean: 0, sd: 0, p50: 0, p90: 0, p95: 0 };
  const ROLE_ADDED = 'catalog/role/role-added0outside.json';
  const NIGHT_MODEL = 'processes/night/model.bpmn';
  const NIGHT_PROCESS = { id: 'process-n1ght0000001', slug: 'night', name: 'Night', model: { id: 'Process_Night', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} };
  const RUN_ENTRY = 'processes/check-in/runs/r9.result.json';
  const SCENARIO_ENTRY = 'processes/check-in/night.scenario.json';

  const text = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const read = (entries: Record<string, Uint8Array>, name: string): string => Buffer.from(entries[name]!).toString('utf8');

  /** The project as the session reads it, and as another program leaves it: one more of every kind. */
  async function fixture(): Promise<{ before: Record<string, Uint8Array>; after: Record<string, Uint8Array>; added: string[] }> {
    const hotel = await versionsHotel();
    const later = Object.keys(hotel.files).filter((n) => n === cardEntry(RELEASED) || n.startsWith(frozenEntry(RELEASED, '')));
    const before = unzipSync(await versionsHotelLila(Object.fromEntries(later.map((n) => [n, null]))));
    const run = {
      id: 'r9',
      scenarioName: 'as-is.scenario.json',
      inputs: { modelRevision: 1, scenarioRevision: 1, xml: read(before, 'processes/check-in/model.bpmn'), scenario: JSON.parse(read(before, 'processes/check-in/as-is.scenario.json')) as object },
      result: { elements: {}, flows: {}, resources: {}, process: { started: 1, completed: 1, inFlight: 0, cycleTime: TIMES, waitTime: TIMES, throughputPerHour: 1, costPerCase: 0, totalCost: 0 }, bottlenecks: [], warnings: [] },
    };
    const added: Record<string, string> = {
      [ROLE_ADDED]: text({ type: 'role', id: 'role-added0outside', name: 'Added', revision: 1 }),
      [HOTEL_MAP_ENTRY]: HOTEL_MAP,
      [TIME_ENTRY]: TIME,
      ...Object.fromEntries(Object.entries(QUALITY_FILES).filter(([n]) => n.includes('quality-audit-4k9'))),
      ...Object.fromEntries(later.map((n) => [n, hotel.files[n]!])),
      [NIGHT_MODEL]: read(before, 'processes/billing/model.bpmn').replace(/process id="[^"]*"/, 'process id="Process_Night"'),
      'processes/night/n.scenario.json': text({ version: 1, name: 'N' }),
      [SCENARIO_ENTRY]: text({ version: 1, name: 'Night' }),
      [RUN_ENTRY]: text(run),
      [`attachments/${sha256(PDF)}.pdf`]: Buffer.from(PDF).toString('utf8'),
      'analysis/notes.md': 'added\n',
    };
    const manifestNow = JSON.parse(read(before, 'lila-project.json')) as { processes: object[] };
    manifestNow.processes.push(NIGHT_PROCESS);
    const after = { ...before, 'lila-project.json': strToU8(text(manifestNow)) };
    for (const [name, content] of Object.entries(added)) after[name] = strToU8(content);
    return { before, after, added: Object.keys(added) };
  }

  const isLila = (path: string): boolean => path.endsWith('.lila');
  async function put(path: string, entries: Record<string, Uint8Array>): Promise<void> {
    if (isLila(path)) await writeFile(path, zipSync(entries));
    else await writeFolder(path, entries);
  }
  const hashes = (path: string): Promise<Record<string, string>> => (isLila(path) ? archiveHashes(path) : folderHashes(path));
  const sources_ = (from: string): string => join(dir, from === '.lila' ? 'src.lila' : 'src');
  const copies = (to: string, name = 'copy'): string => join(dir, to === '.lila' ? `${name}.lila` : name);
  async function saveAs(to: string, document: ProjectDocument): Promise<void> {
    if (!isLila(to)) await mkdir(to);
    await writeProjectKeeping(sources, to, document, { saveAs: true });
  }
  const listed = async (path: string): Promise<string[]> => {
    const bytes = isLila(path) ? unzipSync(new Uint8Array(await readFile(path)))['lila-project.json']! : await readFile(join(path, 'lila-project.json'));
    return (JSON.parse(Buffer.from(bytes).toString('utf8')) as { processes: { slug: string }[] }).processes.map((p) => p.slug);
  };

  /** A source read by the session, then added to by another program. */
  async function opened(from: string, overwrite: boolean): Promise<{ src: string; document: ProjectDocument; added: string[] }> {
    const { before, after, added } = await fixture();
    const src = sources_(from);
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    await put(src, after);
    if (overwrite) await writeProjectKeeping(sources, src, document, { overwrite: true });
    return { src, document, added };
  }

  it.each(CASES)('$from → $to, overwritten before: $overwrite: every file added is in the copy, and stays on the next saves', async ({ from, to, overwrite }) => {
    const { src, document, added } = await opened(from, overwrite);
    const original = await hashes(src);
    const copy = copies(to);
    await saveAs(copy, document);
    expect(pick(await hashes(copy), added)).toEqual(pick(original, added));
    expect(await listed(copy)).toContain('night');
    expect(await hashes(src)).toEqual(original);

    await writeProjectKeeping(sources, copy, document, {});
    expect(pick(await hashes(copy), added)).toEqual(pick(original, added));
    expect(await listed(copy)).toContain('night');

    const second = copies(to, 'second');
    await saveAs(second, document);
    expect(pick(await hashes(second), added)).toEqual(pick(original, added));

    const reopened = await readProjectKeeping(new Map(), copy);
    expect(reopened.document.catalog!.map((o) => o.id)).toContain('role-added0outside');
    expect(reopened.document.maps!.map((m) => m.id)).toEqual([HOTEL_MAP_ID]);
    expect(processesOf(reopened.document).map((p) => p.slug)).toContain('night');
  });

  it.each(CASES)('$from → $to, overwritten before: $overwrite: what this session deleted does not come back, and what it changed wins', async ({ from, to, overwrite }) => {
    const { before } = await fixture();
    const src = sources_(from);
    const note = 'records/process-version/constructor.json';
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    const [checkIn, billing, ...others] = processesOf(document);
    const gone = document.catalog!.find((o) => o.type === 'system')!;
    const changed = document.catalog!.find((o) => o.type === 'role')!;
    const { 'to-be.scenario.json': _toBe, ...scenarios } = checkIn!.scenarios;
    const edited: ProjectDocument = {
      ...withProcesses(document, [{ ...checkIn!, scenarios }, ...others]),
      catalog: document.catalog!.filter((o) => o !== gone).map((o) => (o === changed ? { ...o, name: 'Renamed here' } : o)),
      versions: document.versions!.filter((v) => v.id !== ARCHIVED),
    };
    if (overwrite) await writeProjectKeeping(sources, src, edited, { overwrite: true });
    const copy = copies(to);
    await saveAs(copy, edited);
    const check = async (): Promise<void> => {
      const names = Object.keys(await hashes(copy));
      expect(names).not.toContain(`catalog/system/${gone.id}.json`);
      expect(names.filter((n) => n.startsWith(`processes/${billing!.slug}/`))).toEqual([]);
      expect(names).not.toContain('processes/check-in/to-be.scenario.json');
      expect(names).not.toContain(note);
      expect(await listed(copy)).not.toContain(billing!.slug);
      const { document: saved } = await readProjectKeeping(new Map(), copy);
      expect(saved.catalog!.find((o) => o.id === changed.id)!.name).toBe('Renamed here');
    };
    await check();
    await writeProjectKeeping(sources, copy, edited, {});
    await check();
  });

  it.each(DIRECTIONS)('%s → %s: a deletion made after the copy still works, and the added files stay', async (from, to) => {
    const { src, document, added } = await opened(from, false);
    const copy = copies(to);
    await saveAs(copy, document);
    const system = document.catalog!.find((o) => o.type === 'system')!;
    const later = { ...document, catalog: document.catalog!.filter((o) => o !== system), versions: document.versions!.filter((v) => v.id !== ARCHIVED) };
    await writeProjectKeeping(sources, copy, later, {});
    const names = Object.keys(await hashes(copy));
    expect(names).not.toContain(`catalog/system/${system.id}.json`);
    expect(names).not.toContain(cardEntry(ARCHIVED));
    expect(pick(await hashes(copy), added)).toEqual(pick(await hashes(src), added));
    expect(await listed(copy)).toContain('night');
  });

  it.each(DIRECTIONS)('%s → %s: a recovery copy of the session on the copy keeps the added files', async (from, to) => {
    const { src, document, added } = await opened(from, false);
    const copy = copies(to);
    await saveAs(copy, document);
    const bytes = encodeLila(document);
    const recovery = join(dir, 'userData', 'recovery.lila');
    await writeRecoveryCopy(recovery, bytes, { version: 1, project: projectHash(document.id), source: copy, files: diskState(copy) });
    adoptDiskState(copy, []); // the next launch knows nothing of it
    sources = new Map();
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toMatchObject({ kind: 'registered' });
    await writeProjectKeeping(sources, copy, (await readLilaFile(recovery)).document, {});
    expect(pick(await hashes(copy), added)).toEqual(pick(await hashes(src), added));
    expect(await listed(copy)).toContain('night');
  });

  it.each(DIRECTIONS)('%s → %s: another program\'s process of a slug the document has is left out, whole; the rest is carried', async (from, to) => {
    const { before, after, added } = await fixture();
    const src = sources_(from);
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    await put(src, {
      ...after,
      'processes/night/broken.scenario.json': strToU8('{'),
      'processes/night/process.json': strToU8('{}'),
      'processes/night/runs/x.result.json': strToU8('{'),
    });
    const night = { ...processesOf(document)[0]!, id: 'process-m1ne00000001', slug: 'night', name: 'Mine', scenarios: {}, scenarioRevisions: {}, runs: [] };
    const mine = withProcesses(document, [...processesOf(document), night]);
    const original = await hashes(src);
    const copy = copies(to);
    await saveAs(copy, mine);
    const theirs = added.filter((n) => !n.startsWith('processes/night/'));
    const got = await hashes(copy);
    expect(pick(got, theirs)).toEqual(pick(original, theirs));
    expect(Object.keys(got).filter((n) => n.startsWith('processes/night/'))).toEqual([NIGHT_MODEL]);
    expect(got[NIGHT_MODEL]).not.toBe(original[NIGHT_MODEL]);
    expect(await hashes(src)).toEqual(original);
    await writeProjectKeeping(sources, copy, mine, {});
  });

  it.each(DIRECTIONS)('%s → %s: a new process with the name of a carried one: the save in place is refused, «Save as» works', async (from, to) => {
    const { document } = await opened(from, false);
    const copy = copies(to);
    await saveAs(copy, document);
    const night = { ...processesOf(document)[0]!, id: 'process-m1ne00000001', slug: 'night', name: 'Mine', scenarios: {}, scenarioRevisions: {}, runs: [] };
    const mine = withProcesses(document, [...processesOf(document), night]);
    await expect(writeProjectKeeping(sources, copy, mine, {})).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
    const third = copies(to, 'third');
    await saveAs(third, mine);
    expect((await listed(third)).filter((slug) => slug === 'night')).toHaveLength(1);
    expect(Object.keys(await hashes(third))).toContain(ROLE_ADDED);
    expect(Object.keys(await hashes(third))).not.toContain('processes/night/n.scenario.json');
    await writeProjectKeeping(sources, third, mine, {});
  });

  it.each(['gone', 'not a .lila', 'another project'])('a .lila source %s: the copy is written from what was last read', async (what) => {
    const src = join(dir, 'src.lila');
    await writeFile(src, zipSync(sixEntries()));
    const { document } = await readProjectKeeping(sources, src);
    if (what === 'gone') await rm(src);
    else await writeFile(src, what === 'not a .lila' ? strToU8('x') : zipSync({ ...sixEntries('other'), 'analysis/theirs.md': strToU8('theirs') }));
    const copy = join(dir, 'copy.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    expect(pick(await archiveHashes(copy), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
    expect(Object.keys(await archiveHashes(copy))).not.toContain('analysis/theirs.md');
  });

  it('a .lila source that lost a kept entry since it was read: the copy still has it', async () => {
    const src = join(dir, 'src.lila');
    await writeFile(src, zipSync(sixEntries()));
    const { document } = await readProjectKeeping(sources, src);
    const { 'notes.md': _notes, ...less } = sixEntries();
    await writeFile(src, zipSync(less));
    const copy = join(dir, 'copy.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    expect(pick(await archiveHashes(copy), SIX_KEPT)).toEqual(pick(FIXTURE_HASHES, SIX_KEPT));
  });

  it('a .lila source whose object was reformatted outside: the copy keeps the bytes this session read', async () => {
    const src = join(dir, 'src.lila');
    await writeFile(src, zipSync({ ...sixEntries(), [ROLE]: HAND_ROLE }));
    const { document } = await readProjectKeeping(sources, src);
    await writeFile(src, zipSync({ ...sixEntries(), [ROLE]: json(JSON.parse(Buffer.from(HAND_ROLE).toString('utf8'))) }));
    const copy = join(dir, 'copy.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    expect((await archiveHashes(copy))[ROLE]).toBe(sha256(HAND_ROLE));
  });

  it.each(['.lila', 'folder'])('folder → %s: a run in a file not named after its id is not written twice', async (to) => {
    const { before, after } = await fixture();
    const src = sources_('folder');
    const other = 'processes/check-in/runs/other-name.result.json';
    await put(src, { ...before, [other]: after[RUN_ENTRY]! });
    const { document } = await readProjectKeeping(sources, src);
    const copy = copies(to);
    await saveAs(copy, document);
    expect(Object.keys(await hashes(copy)).filter((n) => n.includes('/runs/'))).toEqual([RUN_ENTRY]);
  });

  it('a folder keeps the folder of a process that is no longer listed out of the copy', async () => {
    const { src, document } = await opened('folder', false);
    await writeFolder(src, { 'processes/check-in-old/as-is.scenario.json': strToU8('{}\n') });
    const copy = join(dir, 'copy');
    await saveAs(copy, document);
    expect(Object.keys(await folderHashes(copy)).filter((n) => n.startsWith('processes/check-in-old/'))).toEqual([]);
  });

  it.each(DIRECTIONS)('%s → %s: a project of one process takes a process another program added, and the open document stays savable', async (from, to) => {
    const first: ProjectDocument = { version: 1, id: 'p1', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    const src = sources_(from);
    if (!isLila(src)) await mkdir(src);
    await writeProjectKeeping(sources, src, first, {});
    const { document } = await readProjectKeeping(sources, src);
    const mine = processesOf(document)[0]!;
    const theirs = { ...mine, slug: 'night', name: 'Night', model: { ...mine.model, id: 'Process_Night' } };
    const grown = unzipSync(encodeLila(withProcesses(document, [mine, theirs], { repository: true })));
    await rm(src, { recursive: true });
    await put(src, grown);
    const copy = copies(to);
    await saveAs(copy, document);
    await writeProjectKeeping(sources, copy, document, {});
    expect(await listed(copy)).toEqual([mine.slug, 'night']);
    expect((await hashes(copy))[NIGHT_MODEL]).toBe((await hashes(src))[NIGHT_MODEL]);
  });

  it('a .lila source with a damaged attachment now: the copy has the bytes that were read', async () => {
    const src = join(dir, 'src.lila');
    const good = zipSync(sixEntries(), { level: 0 });
    await writeFile(src, good);
    const { document } = await readProjectKeeping(sources, src);
    const damaged = Buffer.from(good);
    damaged[damaged.indexOf(Buffer.from(PDF))] = 0x21;
    await writeFile(src, damaged);
    const copy = join(dir, 'copy.lila');
    await writeProjectKeeping(sources, copy, document, { saveAs: true });
    expect((await archiveHashes(copy))[ATT]).toBe(sha256(PDF));
  });

  it.each(['.lila', 'folder'])('folder → %s: another program\'s process with a Windows-1252 model, litter and a linked process folder', async (to) => {
    const { before, after } = await fixture();
    const src = sources_('folder');
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    const named = read(after, NIGHT_MODEL).replace(/^<\?xml[^>]*>\s*/, '').replace('name="Billing"', 'name="Noche \u00e9"');
    const model = Buffer.from(`<?xml version="1.0" encoding="windows-1252"?>\n${named}`, 'latin1');
    const manifestNow = JSON.parse(read(after, 'lila-project.json')) as { processes: object[] };
    manifestNow.processes.push({ ...NIGHT_PROCESS, id: 'process-l1nk00000001', slug: 'linked', model: { ...NIGHT_PROCESS.model, id: 'Process_Linked' } });
    await put(src, { ...after, 'lila-project.json': strToU8(text(manifestNow)), [NIGHT_MODEL]: model, 'processes/check-in/x.tmp-1.scenario.json': strToU8('litter') });
    await mkdir(join(dir, 'elsewhere'));
    await writeFile(join(dir, 'elsewhere', 'model.bpmn'), XML);
    await writeFolder(join(dir, 'elsewhere'), { 'runs/out.result.json': strToU8('{}') });
    await symlink(join(dir, 'elsewhere'), join(src, 'processes', 'linked'));
    const copy = copies(to);
    await saveAs(copy, document);
    expect(Object.keys(await hashes(copy)).filter((n) => n.includes('.tmp-') || n.startsWith('processes/linked/'))).toEqual([]);
    const got = isLila(copy) ? Buffer.from(unzipSync(new Uint8Array(await readFile(copy)))[NIGHT_MODEL]!) : await readFile(join(copy, NIGHT_MODEL));
    // Written as UTF-8 with the same characters, as a copy writes the project's own models.
    expect(got.toString('utf8')).toContain('name="Noche \u00e9"');
  });

  it.each(['.lila', 'folder'])('a one-process folder: a run the session read is not taken for another program\'s, to %s', async (to) => {
    const src = sources_('folder');
    const run = { id: 'r1', scenarioName: 'as-is', inputs: {}, result: {} };
    await writeFolder(src, {
      'lila-project.json': strToU8(text({ version: 1, id: 'p1', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} })),
      'model.bpmn': strToU8(XML),
      'runs/r1.result.json': strToU8(text(run)),
    });
    const { document } = await readProjectKeeping(sources, src);
    const copy = copies(to);
    // The app deletes no run; a document without it is all a deletion would be.
    await saveAs(copy, { ...document, runs: [] });
    expect(Object.keys(await hashes(copy)).filter((n) => n.startsWith('runs/'))).toEqual([]);
  });

  it('a process folder that is a link now: nothing is read through it', async () => {
    const { before, after } = await fixture();
    const src = sources_('folder');
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    const moved = join(dir, 'moved');
    await rename(join(src, 'processes', 'check-in'), moved);
    await writeFolder(moved, { 'runs/r9.result.json': after[RUN_ENTRY]! });
    await symlink(moved, join(src, 'processes', 'check-in'));
    const copy = join(dir, 'copy');
    await saveAs(copy, document);
    expect(Object.keys(await folderHashes(copy))).not.toContain(RUN_ENTRY);
  });

  it.each(['gone', 'a file now'])('a folder source %s, with nothing kept beside the document: the copy is written from what was read', async (what) => {
    const src = sources_('folder');
    await mkdir(src);
    await writeProjectKeeping(sources, src, { version: 1, id: 'p1', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML }, scenarios: {}, scenarioRevisions: {}, runs: [] }, {});
    const { document } = await readProjectKeeping(sources, src);
    await rm(src, { recursive: true });
    if (what === 'a file now') await writeFile(src, 'x');
    const copy = copies('.lila');
    await saveAs(copy, document);
    expect(Object.keys(await hashes(copy))).toEqual(['lila-project.json', 'model.bpmn']);
  });

  it('a folder source that now holds another project: nothing of it is added to the copy', async () => {
    const { src, document } = await opened('folder', false);
    const manifestNow = JSON.parse(await readFile(join(src, 'lila-project.json'), 'utf8')) as object;
    await writeFolder(src, { 'lila-project.json': strToU8(text({ ...manifestNow, id: 'another' })) });
    const copy = join(dir, 'copy');
    await saveAs(copy, document);
    expect(Object.keys(await folderHashes(copy))).not.toContain(ROLE_ADDED);
    expect(await listed(copy)).not.toContain('night');
  });

  // -- A «Save as» the base wrote is never refused: what cannot be carried is left out --------------

  /** «Save as» as it was before anything was carried (#1393): what was read, and nothing else. */
  async function asBefore(document: ProjectDocument, to: string): Promise<void> {
    const source = sources.get(document.id)!;
    let preserved = source.kind === 'lila' ? source.preserved : undefined;
    let kept = source.kind === 'folder' ? source.kept : undefined;
    if (source.kind === 'folder') kept = await readQuietly(() => readProjectFolder(source.path)).then((r) => r.kept, () => source.kept);
    if (isLila(to)) {
      preserved ??= await preservedFromFolder(source.path, kept!, document);
      await writeLilaFile(to, document, { saveAs: true, preserved });
    } else {
      await mkdir(to);
      await writeProjectFolder(to, document, { saveAs: true, kept: preserved === undefined ? keptFromFolder(source.path, kept!) : keptFromPreserved(preserved) });
    }
  }

  const opens = (path: string): Promise<boolean> => readQuietly(() => readProjectKeeping(new Map(), path)).then(() => true, () => false);

  /**
   * «Save as» of `document` against `asBefore`: written whenever that one is, with every file it holds,
   * byte for byte (but the manifest, which may list more), and readable if that one is. `null` when both
   * refuse, else the copy.
   */
  async function atLeastAsBefore(to: string, document: ProjectDocument, what: string, except = /^lila-project\.json$/): Promise<string | null> {
    const base = copies(to, 'base');
    const copy = copies(to);
    const before = await asBefore(document, base).then(() => true, () => false);
    if (!isLila(copy)) await mkdir(copy);
    const error = await writeProjectKeeping(sources, copy, document, { saveAs: true }).then(() => undefined, (e: Error) => e);
    if (!before) return error === undefined ? copy : null;
    expect(error, what).toBeUndefined();
    const [had, has] = [await hashes(base), await hashes(copy)];
    const names = Object.keys(had).filter((n) => !except.test(n));
    expect(pick(has, names), what).toEqual(pick(had, names));
    if (await opens(base)) expect(await opens(copy), what).toBe(true);
    return copy;
  }

  type Entries = Record<string, Uint8Array>;
  const without = (entries: Entries, pattern: RegExp): Entries => Object.fromEntries(Object.entries(entries).filter(([name]) => !pattern.test(name)));
  const relisted = (entries: Entries, change: (m: { processes: { slug: string }[] }) => void): Entries => {
    const m = JSON.parse(read(entries, 'lila-project.json')) as { processes: { slug: string }[] };
    change(m);
    return { ...entries, 'lila-project.json': strToU8(text(m)) };
  };
  const unlisted = (entries: Entries, slug: string): Entries =>
    relisted(without(entries, new RegExp(`^processes/${slug}/`)), (m) => { m.processes = m.processes.filter((p) => p.slug !== slug); });
  const BROKEN = strToU8('{');

  /** `[what, what the project holds when read, what another program makes of it]`. */
  const CHANGED: readonly (readonly [string, Entries, (entries: Entries) => Entries])[] = [
    ...['{', '', 'null', '['.repeat(100_000)].map((bytes, i) => [`a run that does not read (${i})`, { 'processes/check-in/runs/x.result.json': strToU8(bytes) }, (e: Entries) => e] as const),
    ['a manifest holding null', {}, (e) => ({ ...e, 'lila-project.json': strToU8('null') })],
    ['a note renamed by letter case', { 'analysis/Notes.md': strToU8('n') }, (e) => ({ ...without(e, /Notes/), 'analysis/notes.md': strToU8('n') })],
    ['a note renamed by Unicode form', { 'analysis/caf\u00e9.md': strToU8('n') }, (e) => ({ ...without(e, /^analysis/), 'analysis/cafe\u0301.md': strToU8('n') })],
    ['a process with an unreadable scenario deleted', { 'processes/billing/broken.scenario.json': BROKEN }, (e) => unlisted(e, 'billing')],
    ['every other process deleted, the project back to one', { 'processes/check-in/broken.scenario.json': BROKEN }, (e) => {
      const m = JSON.parse(read(e, 'lila-project.json')) as { id: string; name: string; processes: { model: object }[] };
      return {
        ...without(e, /^(processes|catalog|records|maps)\//),
        'model.bpmn': e['processes/check-in/model.bpmn']!,
        'as-is.scenario.json': e['processes/check-in/as-is.scenario.json']!,
        'broken.scenario.json': BROKEN,
        'lila-project.json': strToU8(text({ version: 1, id: m.id, name: m.name, model: m.processes[0]!.model, scenarioRevisions: {} })),
      };
    }],
    ['a process folder moved to another slug, with a scenario added', {}, (e) => {
      const moved = Object.fromEntries(Object.entries(e).map(([n, b]) => [n.replace(/^processes\/billing\//, 'processes/invoices/'), b]));
      moved['processes/invoices/n.scenario.json'] = strToU8(text({ version: 1, name: 'N' }));
      return relisted(moved, (m) => { m.processes.find((p) => p.slug === 'billing')!.slug = 'invoices'; });
    }],
    ['a catalog object damaged', {}, (e) => ({ ...e, [Object.keys(e).find((n) => n.startsWith('catalog/role/'))!]: BROKEN })],
    ['a catalog object whose id differs only in letter case', {}, (e) => ({ ...e, 'catalog/role/role-ADDED0outside.json': strToU8(text({ type: 'role', id: 'role-ADDED0outside', name: 'n', revision: 1 })), [ROLE_ADDED]: strToU8(text({ type: 'role', id: 'role-added0outside', name: 'n', revision: 1 })) })],
  ];

  it.each(DIRECTIONS.flatMap(([from, to]) => CHANGED.map(([what, had, change]) => ({ from, to, what, had, change }))))(
    '$from → $to, $what: written as before, and what can be carried with it',
    async ({ from, to, what, had, change }) => {
      const { before } = await fixture();
      const src = sources_(from);
      const start = { ...before, ...had };
      await put(src, start);
      const { document } = await readProjectKeeping(sources, src);
      const added = { [SCENARIO_ENTRY]: strToU8(text({ version: 1, name: 'Night' })), 'analysis/added.md': strToU8('a') };
      if (!isLila(src)) await rm(src, { recursive: true });
      await put(src, { ...change(start), ...added });
      const copy = await atLeastAsBefore(to, document, what);
      // With a manifest that does not read, nothing says what the source holds.
      const carried = what === 'a manifest holding null' ? [] : what.endsWith('back to one') ? ['analysis/added.md'] : Object.keys(added);
      if (copy !== null) expect(Object.keys(await hashes(copy)), what).toEqual(expect.arrayContaining(carried));
      // A file the other program moved is in the copy once.
      if (copy !== null && what.endsWith('back to one')) expect(Object.keys(await hashes(copy)).filter((n) => n.includes('broken'))).toEqual(['processes/check-in/broken.scenario.json']);
    },
  );

  it.each(DIRECTIONS)('%s → %s: a project of one version 1 process made a repository by another program: what was deleted stays deleted', async (from, to) => {
    const scenario = (name: string): object => ({ version: 1, name });
    const first: ProjectDocument = {
      version: 1, id: 'p1', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML },
      scenarios: { 'as-is.scenario.json': scenario('AS-IS'), 'to-be.scenario.json': scenario('TO-BE') }, scenarioRevisions: {}, runs: [],
    };
    const src = sources_(from);
    await put(src, unzipSync(encodeLila(first)));
    const { document } = await readProjectKeeping(sources, src);
    const mine = processesOf(document)[0]!;
    const theirs = { ...mine, slug: 'night', name: 'Night', model: { ...mine.model, id: 'Process_Night' }, scenarios: {} };
    if (!isLila(src)) await rm(src, { recursive: true });
    // Theirs first: the session's process is not the first the manifest lists.
    await put(src, unzipSync(encodeLila(withProcesses(document, [theirs, mine], { repository: true }))));
    const copy = copies(to);
    await saveAs(copy, { ...document, scenarios: { 'as-is.scenario.json': scenario('AS-IS') } });
    const names = Object.keys(await hashes(copy));
    expect(names.filter((n) => n.includes('to-be'))).toEqual([]);
    expect(names).toContain(NIGHT_MODEL);
  });

  it.each(['.lila', 'folder'])('folder → %s: a run behind a linked runs/ is not read', async (to) => {
    const { before, after } = await fixture();
    const src = sources_('folder');
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    await writeFolder(join(dir, 'elsewhere'), { 'r9.result.json': after[RUN_ENTRY]! });
    await symlink(join(dir, 'elsewhere'), join(src, 'processes', 'check-in', 'runs'));
    await writeFile(join(src, ...SCENARIO_ENTRY.split('/')), after[SCENARIO_ENTRY]!);
    const copy = copies(to);
    await saveAs(copy, document);
    expect(Object.keys(await hashes(copy))).not.toContain(RUN_ENTRY);
    expect(Object.keys(await hashes(copy))).toContain(SCENARIO_ENTRY);
  });

  it('a .lila that became a link after it was read: what this session deleted stays deleted', async () => {
    const { src, document } = await opened('.lila', false);
    const reread = (await readProjectKeeping(sources, src)).document;
    const real = join(dir, 'real.lila');
    await rename(src, real);
    await symlink(real, src);
    const gone = reread.catalog!.find((o) => o.type === 'system')!;
    const copy = copies('.lila');
    await saveAs(copy, { ...document, ...reread, catalog: reread.catalog!.filter((o) => o !== gone) });
    expect(Object.keys(await hashes(copy))).not.toContain(`catalog/system/${gone.id}.json`);
  });

  it('a linked .lila keeps one history under both names, as a save in place does', async () => {
    const real = join(dir, 'real.lila');
    const src = sources_('.lila');
    const { before } = await fixture();
    await put(real, { ...before, [ROLE_ADDED]: strToU8(text({ type: 'role', id: 'role-added0outside', name: 'Added', revision: 1 })) });
    const added = await readFile(real);
    await put(real, before);
    await symlink(real, src);
    const { document } = await readProjectKeeping(sources, src);
    await writeFile(real, added);
    await readLilaFile(real); // this session saw the role under the file's own name
    const copy = copies('.lila');
    await saveAs(copy, document);
    expect(Object.keys(await hashes(copy))).not.toContain(ROLE_ADDED);
  });

  it.skipIf(process.platform === 'win32')('a FIFO where a file of the source was added is never opened, and the copy is written', async () => {
    const { before } = await fixture();
    const src = sources_('folder');
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    await mkdir(join(src, 'processes', 'check-in', 'runs'));
    execFileSync('mkfifo', [join(src, 'processes', 'check-in', 'runs', 'f.result.json'), join(src, 'processes', 'check-in', 'f.scenario.json')]);
    await writeFile(join(src, 'processes', 'check-in', 'n.scenario.json'), text({ version: 1, name: 'N' }));
    const copy = (await atLeastAsBefore('.lila', document, 'FIFO'))!;
    expect(Object.keys(await hashes(copy))).toContain('processes/check-in/n.scenario.json');
  });

  it.each(DIRECTIONS)('%s → %s: a process added by both under one slug, in a repository without ids, is the document\'s', async (from, to) => {
    const process = (slug: string, name: string): ReturnType<typeof processesOf>[number] => ({
      slug, name, model: { id: `Process_${slug}`, name: 'model.bpmn', revision: 1, xml: XML }, scenarios: {}, scenarioRevisions: {}, runs: [],
    });
    const base: ProjectDocument = {
      version: 1, id: 'p2', name: 'Two', model: process('a', 'A').model,
      scenarios: {}, scenarioRevisions: {}, runs: [],
    };
    const repository = withProcesses(base, [process('a', 'A'), process('b', 'B')], { repository: true });
    const src = sources_(from);
    await put(src, unzipSync(encodeLila(repository)));
    const { document } = await readProjectKeeping(sources, src);
    const theirs = withProcesses(document, [...processesOf(document), process('night', 'Theirs')]);
    if (!isLila(src)) await rm(src, { recursive: true });
    await put(src, { ...unzipSync(encodeLila(theirs)), 'processes/night/broken.scenario.json': strToU8('{'), 'analysis/added.md': strToU8('a') });
    const copy = copies(to);
    await saveAs(copy, withProcesses(document, [...processesOf(document), process('night', 'Mine')]));
    const names = Object.keys(await hashes(copy));
    expect(names.filter((n) => n.startsWith('processes/night/'))).toEqual([NIGHT_MODEL]);
    expect(names).toContain('analysis/added.md');
  });

  it.each(['.lila', 'folder'])('.lila → %s: a project of one process with an unreadable scenario, made a repository: the file goes with its process, once', async (to) => {
    const one: ProjectDocument = {
      version: 1, id: 'p3', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML },
      scenarios: {}, scenarioRevisions: {}, runs: [],
    };
    const src = sources_('.lila');
    await put(src, { ...unzipSync(encodeLila(one)), 'broken.scenario.json': strToU8('{') });
    const { document } = await readProjectKeeping(sources, src);
    const mine = processesOf(document)[0]!;
    const night = { ...mine, slug: 'night', name: 'Night', model: { ...mine.model, id: 'Process_Night' }, scenarios: {} };
    const repository = withProcesses(document, [mine, night], { repository: true });
    const slug = mine.slug || 'one';
    await put(src, { ...unzipSync(encodeLila(repository)), [`processes/${slug}/broken.scenario.json`]: strToU8('{') });
    const copy = copies(to);
    await saveAs(copy, document);
    const names = Object.keys(await hashes(copy));
    expect(names.filter((n) => n.includes('broken'))).toEqual([expect.stringMatching(/^processes\/.+\/broken\.scenario\.json$/)]);
    expect(names).toContain(NIGHT_MODEL);
  });

  // -- The damaged files of a process the session read, and another program's save -----------------

  const DAMAGED = { 'peak.scenario.json': strToU8('{"a":1,}'), 'runs/r9.result.json': strToU8('{"id"') };
  const ONE: ProjectDocument = {
    version: 1, id: 'p4', name: 'One', model: { id: 'Process_1', name: 'model.bpmn', revision: 1, xml: XML },
    scenarios: {}, scenarioRevisions: {}, runs: [],
  };
  const under = (slug: string, files: Record<string, Uint8Array>): Record<string, Uint8Array> =>
    Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`processes/${slug}/${name}`, bytes]));
  /** `ONE` as a repository of a single process: an older manifest may list just one, no writer makes it now. */
  function repositoryOfOne(): Record<string, Uint8Array> {
    const one = { ...processesOf(ONE)[0]!, slug: 'one' };
    const spare = { ...one, slug: 'spare', model: { ...one.model, id: 'Process_Spare' } };
    const { 'processes/spare/model.bpmn': _spare, ...files } = unzipSync(encodeLila(withProcesses(ONE, [one, spare])));
    const manifest = JSON.parse(read(files, 'lila-project.json')) as { processes: { slug: string }[] };
    return { ...files, 'lila-project.json': strToU8(text({ ...manifest, processes: manifest.processes.filter((p) => p.slug === 'one') })) };
  }
  const roleOf = (id: string): NonNullable<ProjectDocument['catalog']>[number] => ({ type: 'role', id, name: id, revision: 1 }) as never;
  const damagedIn = (names: Record<string, string>): string[] => Object.keys(names).filter((name) => /peak|r9/.test(name)).sort();

  it.each(
    DIRECTIONS.flatMap(([from, to]) =>
      ['nothing', 'a role', 'a process'].flatMap((mine) => ['one process', 'a repository', 'another slug', 'still one process', 'not touched'].map((how) => ({ from, to, mine, how }))),
    ),
  )('$from → $to, this session added $mine, the source as $how: its damaged files go with their process, once', async ({ from, to, mine, how }) => {
    // A model that is not UTF-8 in a .lila keeps its bytes (#1147); the other program writes it as UTF-8.
    const model = isLila(from) ? new Uint8Array(Buffer.from(`${XML}<!-- caf\u00e9 -->`, 'latin1')) : strToU8(XML);
    const reencoded = strToU8(new TextDecoder().decode(model));
    // Neither has an id for the process: each program that reads it gives it its own.
    const before = {
      ...(how === 'a repository' ? repositoryOfOne() : unzipSync(encodeLila(ONE))),
      ...(how === 'a repository' ? under('one', { ...DAMAGED, 'model.bpmn': model }) : { ...DAMAGED, 'model.bpmn': model }),
      'attachments/contract.pdf': PDF,
    };
    const healthy = strToU8(text({ version: 1, name: 'Healthy' }));
    before[how === 'a repository' ? 'processes/one/gone.scenario.json' : 'gone.scenario.json'] = healthy;
    const src = sources_(from);
    await put(src, before);
    const read = (await readProjectKeeping(sources, src)).document;
    const { 'gone.scenario.json': _gone, ...rest } = processesOf(read)[0]!.scenarios;
    const document = withProcesses(read, [{ ...processesOf(read)[0]!, scenarios: rest }], { repository: read.process !== undefined }); // deleted here
    const own = processesOf(document)[0]!;
    const slug = own.slug || 'one';
    const night = { ...own, id: 'process-n1ght0000001', slug: 'night', name: 'Night', model: { ...own.model, id: 'Process_Night' } };
    const edited =
      mine === 'nothing'
        ? document
        : mine === 'a role'
          ? { ...withProcesses(document, [{ ...own, slug, id: own.id ?? 'process-m1ne00000001' }], { repository: true }), formatVersion: 3 as const, catalog: [roleOf('role-m1ne00000001')] }
          : withProcesses(document, [{ ...own, slug }, night], { repository: true });
    const their = how === 'another slug' ? 'theirs' : slug;
    const theirs = {
      ...withProcesses(ONE, [{ ...processesOf(ONE)[0]!, slug: their, id: 'process-0ther0000001' }], { repository: true }),
      formatVersion: 3 as const,
      catalog: [roleOf('role-0ther0000001')],
    };
    // Another program added one scenario, and one more that does not parse; the deleted one is still there.
    const outside = { 'n.scenario.json': healthy, 'late.scenario.json': strToU8('{'), 'gone.scenario.json': healthy };
    if (how === 'still one process') await put(src, { ...before, ...outside, 'analysis/n.md': strToU8('n') });
    else if (how !== 'not touched') {
      if (!isLila(src)) await rm(src, { recursive: true });
      await put(src, { ...unzipSync(encodeLila(theirs)), ...under(their, { ...DAMAGED, ...outside, 'model.bpmn': reencoded }), 'attachments/contract.pdf': PDF });
    }
    const copy = copies(to);
    await saveAs(copy, edited);
    const got = await hashes(copy);
    if (how === 'still one process') expect(got).toHaveProperty(['analysis/n.md']);
    else if (how !== 'not touched') expect(got).toHaveProperty(['catalog/role/role-0ther0000001.json']);
    // A folder is copied as it is now: what moved to a process of another slug is that one's.
    const home = how === 'another slug' && !isLila(from) ? their : slug;
    for (const [name, bytes] of Object.entries(DAMAGED)) expect(got[`processes/${home}/${name}`]).toBe(sha256(bytes));
    expect(damagedIn(got)).toHaveLength(2);
    if (how === 'not touched') expect(Object.keys(got).filter((name) => /gone|late|\/n\./.test(name))).toEqual([]);
    else if (how !== 'another slug') {
      const more = Object.keys(got).filter((name) => /gone|late|(^|\/)n\./.test(name) && !name.startsWith('analysis/'));
      expect(more.sort()).toEqual([`processes/${slug}/late.scenario.json`, `processes/${slug}/n.scenario.json`]);
    }
    expect(got[`processes/${home}/model.bpmn`]).toBe(sha256(model));
  });

  it.each(
    DIRECTIONS.flatMap(([from, to]) => ['deleted', 'renamed', 'deleted, and replaced outside'].map((how) => ({ from, to, how }))),
  )('$from → $to: a process of a repository without ids, $how, and another program\'s save: only what is not this session\'s comes along', async ({ from, to, how }) => {
    const [orders] = processesOf(ONE);
    const billing = { ...orders!, slug: 'billing', name: 'Billing', model: { ...orders!.model, id: 'Process_Billing' } };
    const src = sources_(from);
    const more = { 'attachments/contract.pdf': PDF }; // with it, each reading gives the processes new ids
    await put(src, { ...unzipSync(encodeLila(withProcesses(ONE, [{ ...orders!, slug: 'orders' }, billing], { repository: true }))), ...more });
    const { document } = await readProjectKeeping(sources, src);
    const [first, second] = processesOf(document);
    expect(second!.id).toBeDefined();
    const night = { ...first!, id: 'process-n1ght0000001', slug: 'night', name: 'Night', model: { ...first!.model, id: 'Process_Night' } };
    const other = how === 'deleted, and replaced outside' ? { ...second!, model: { ...second!.model, id: 'Process_Other' } } : second!;
    const theirs = withProcesses(document, [
      { ...first!, id: 'process-0ther0000001' },
      { ...other, id: 'process-0ther0000002', scenarios: { 'theirs.scenario.json': { version: 1, name: 'Theirs' } as never } },
      night,
    ]);
    if (!isLila(src)) await rm(src, { recursive: true });
    await put(src, { ...unzipSync(encodeLila(theirs)), ...more });
    const copy = copies(to);
    await saveAs(copy, withProcesses(document, how === 'renamed' ? [first!, { ...second!, slug: 'invoices' }] : [first!], { repository: true }));
    const models = Object.keys(await hashes(copy)).filter((name) => name.endsWith('/model.bpmn')).map((name) => name.split('/')[1]);
    const expected = { deleted: [], renamed: ['invoices'], 'deleted, and replaced outside': ['billing'] }[how]!;
    expect(models.sort()).toEqual([...expected, 'night', 'orders']);
  });

  it.each(['.lila', 'folder'])('.lila → %s: a document still of one process keeps its damaged files at the root', async (to) => {
    const src = sources_('.lila');
    await put(src, { ...unzipSync(encodeLila(ONE)), ...DAMAGED });
    const { document } = await readProjectKeeping(sources, src);
    await put(src, { ...repositoryOfOne(), ...under('one', DAMAGED), 'analysis/added.md': strToU8('a') });
    const copy = copies(to);
    await saveAs(copy, document);
    const got = await hashes(copy);
    expect(damagedIn(got)).toEqual(Object.keys(DAMAGED));
    expect(got).toHaveProperty(['analysis/added.md']);
  });

  it.each(['.lila', 'folder'])('.lila → %s: a scenario that is not UTF-8 keeps its bytes in a copy of one process, whatever the source holds now', async (to) => {
    const cafe = new Uint8Array(Buffer.from(text({ version: 1, name: 'Caf\u00e9' }), 'latin1'));
    const src = sources_('.lila');
    await put(src, { ...unzipSync(encodeLila(ONE)), 'cafe.scenario.json': cafe });
    const { document } = await readProjectKeeping(sources, src);
    await put(src, { ...repositoryOfOne(), 'processes/one/n.scenario.json': strToU8('{"version":1,"name":"N"}'), 'processes/one/notes.md': strToU8('n') });
    const copy = copies(to);
    await saveAs(copy, document);
    const got = await hashes(copy);
    expect(got['cafe.scenario.json']).toBe(sha256(cafe));
    expect(got).toHaveProperty(['n.scenario.json']);
    expect(got).toHaveProperty(['processes/one/notes.md']); // not one of the process's: it stays where it is
  });

  // `check-in` with another id, and one scenario more, as another program may leave it.
  const renumbered = (entries: Record<string, Uint8Array>, model = 'Process_CheckIn_Other', slug = 'check-in'): Record<string, Uint8Array> => {
    const manifest = JSON.parse(read(entries, 'lila-project.json')) as { processes: { id: string; slug: string; model: { id: string } }[] };
    const old = manifest.processes.find((p) => p.slug === 'check-in')!;
    const next = { ...old, id: 'process-0ther0000001', model: { ...old.model, id: model || old.model.id } };
    const processes = manifest.processes.flatMap((p) => (p !== old ? [p] : slug === 'check-in' ? [next] : [{ ...old, slug }, next]));
    const moved = slug === 'check-in' ? {} : { [`processes/${slug}/model.bpmn`]: entries['processes/check-in/model.bpmn']! };
    return { ...entries, ...moved, 'lila-project.json': strToU8(text({ ...manifest, processes })), [SCENARIO_ENTRY]: strToU8(text({ version: 1, name: 'Theirs' })) };
  };
  const PEAK = 'processes/check-in/peak.scenario.json';

  it.each(DIRECTIONS)('%s → %s: a process replaced outside by one of another model is left out, and the damaged file read before is not', async (from, to) => {
    const { before } = await fixture();
    const src = sources_(from);
    await put(src, { ...before, [PEAK]: strToU8('{') });
    const { document } = await readProjectKeeping(sources, src);
    await put(src, renumbered({ ...before, [PEAK]: strToU8('{') }));
    const copy = copies(to);
    await saveAs(copy, document);
    const got = await hashes(copy);
    expect(got[PEAK]).toBe(sha256(strToU8('{')));
    expect(got).not.toHaveProperty([SCENARIO_ENTRY]);
  });

  it.each(DIRECTIONS)('%s → %s: a process moved outside to another slug keeps its id; the new one in its place is not taken for it', async (from, to) => {
    const { before } = await fixture();
    const src = sources_(from);
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    await put(src, renumbered(before, '', 'arrivals'));
    const copy = copies(to);
    await saveAs(copy, document);
    expect(await hashes(copy)).not.toHaveProperty([SCENARIO_ENTRY]);
  });

  it.each(DIRECTIONS)('%s → %s: a process this session replaced by another of its slug and model takes nothing of the old one', async (from, to) => {
    const { before } = await fixture();
    const src = sources_(from);
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    const mine = processesOf(document).map((p) => (p.slug === 'check-in' ? { ...p, id: 'process-m1ne00000001', scenarios: {}, scenarioRevisions: {}, runs: [] } : p));
    await put(src, { ...before, [SCENARIO_ENTRY]: strToU8(text({ version: 1, name: 'Theirs' })) });
    const copy = copies(to);
    await saveAs(copy, withProcesses(document, mine));
    expect(await hashes(copy)).not.toHaveProperty([SCENARIO_ENTRY]);
  });

  it.each(['.lila', 'folder'])('.lila → %s: a repository this session took back to one process: a damaged file whose name is written again is kept aside', async (to) => {
    const one = { ...processesOf(ONE)[0]!, slug: 'one' };
    const two = { ...one, slug: 'two', model: { ...one.model, id: 'Process_Two' } };
    const before = { ...unzipSync(encodeLila(withProcesses(ONE, [one, two]))), ...under('one', DAMAGED) };
    const src = sources_('.lila');
    await put(src, before);
    const { document } = await readProjectKeeping(sources, src);
    const [first] = processesOf(document);
    await put(src, { ...before, 'analysis/added.md': strToU8('a') });
    const copy = copies(to);
    await saveAs(copy, withProcesses(document, [{ ...first!, scenarios: { 'peak.scenario.json': { version: 1, name: 'Peak' } as never } }]));
    const got = await hashes(copy);
    expect(damagedIn(got)).toEqual(['peak.scenario.json', 'peak.unreadable.scenario.json', 'runs/r9.result.json']);
    expect(got).toHaveProperty(['analysis/added.md']);
  });

  it.each(['.lila', 'folder'])('.lila → %s: a file at the root of a repository stays there, and one of the same name elsewhere is carried', async (to) => {
    const { before, after } = await fixture();
    const src = sources_('.lila');
    await put(src, { ...before, ...DAMAGED });
    const { document } = await readProjectKeeping(sources, src);
    const { [ROLE_ADDED]: role } = after;
    await put(src, { ...after, ...under('night', { 'peak.scenario.json': strToU8('{"b":2,}') }) });
    const copy = copies(to);
    await saveAs(copy, document);
    const got = await hashes(copy);
    expect(damagedIn(got)).toEqual(expect.arrayContaining([...Object.keys(DAMAGED), 'processes/night/peak.scenario.json']));
    expect(got[ROLE_ADDED]).toBe(sha256(role!));
  });

  it.each(['.lila', 'folder'])('folder → %s: a folder that cannot be listed any more, now a repository: what was read goes with its process', async (to) => {
    const src = sources_('folder');
    await put(src, { ...unzipSync(encodeLila(ONE)), ...DAMAGED });
    const { document } = await readProjectKeeping(sources, src);
    const own = { ...processesOf(document)[0]!, slug: 'one' };
    const other = { ...own, slug: 'other', model: { ...own.model, id: 'Process_Other' } };
    await put(src, unzipSync(encodeLila(withProcesses(ONE, [own, other], { repository: true }))));
    await rename(join(src, 'processes/other'), join(dir, 'away'));
    await symlink(join(dir, 'away'), join(src, 'processes/other'));
    const copy = copies(to);
    await saveAs(copy, withProcesses(document, [own, { ...other, slug: 'mine' }]));
    expect(damagedIn(await hashes(copy))).toEqual(Object.keys(under('one', DAMAGED)));
  });

  // -- Any one file of the source damaged ----------------------------------------------------------

  const DAMAGE = ['truncated', 'empty', 'null', 'unreadable', 'renamed', 'deleted', 'another kind'] as const;
  /** `name` of the source `src` (`''`: a `.lila` itself) damaged; `entries`: what it holds. */
  async function damage(src: string, entries: Entries, name: string, how: (typeof DAMAGE)[number]): Promise<void> {
    const inside = isLila(src) && name !== '';
    const path = name === '' ? src : join(src, name);
    const renamed = name.replace(/[^/]+$/, (base) => base.toUpperCase());
    const bytes = inside ? entries[name]! : how === 'truncated' ? new Uint8Array(await readFile(path)) : new Uint8Array();
    const next = how === 'truncated' ? bytes.slice(0, bytes.length >> 1) : strToU8(how === 'null' ? 'null' : '');
    if (inside) {
      const { [name]: was, ...rest } = entries;
      await put(src, how === 'deleted' ? rest : how === 'renamed' ? { ...rest, [renamed]: was! } : { ...rest, [name]: next });
    } else if (how === 'unreadable') await chmod(path, 0);
    else if (how === 'renamed') await rename(path, name === '' ? `${path}.away` : join(src, renamed));
    else if (how === 'deleted') await rm(path);
    else if (how === 'another kind') {
      await rm(path);
      await mkdir(path);
    } else await writeFile(path, next);
  }

  // `LILA_FUZZ=<cases per direction> npx vitest run …` for more; the seed is fixed, so a failure repeats.
  const CASES_PER_DIRECTION = Number(process.env['LILA_FUZZ'] ?? 40);
  it.each(DIRECTIONS)('%s → %s: any one file of the source damaged, the copy is written whenever it was before, with at least the same', { timeout: 600_000 }, async (from, to) => {
    let seed = 1393;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const { before, after } = await fixture();
    const top = dir;
    for (let i = 0; i < CASES_PER_DIRECTION; i++) {
      dir = join(top, String(i));
      await mkdir(dir);
      sources = new Map();
      const src = sources_(from);
      const had = { ...before, 'processes/billing/broken.scenario.json': BROKEN, 'analysis/Kept.md': strToU8('k') };
      const has = { ...after, 'processes/billing/broken.scenario.json': BROKEN, 'analysis/Kept.md': strToU8('k') };
      await put(src, had);
      const { document } = await readProjectKeeping(sources, src);
      await put(src, has);
      const names = Object.keys(has).sort();
      // One `.lila` in eight is damaged as a file; `another kind` and `unreadable` are only for files on disk.
      const name = isLila(src) && random(8) === 0 ? '' : names[random(names.length)]!;
      const ways = isLila(src) && name !== '' ? DAMAGE.filter((d) => d !== 'unreadable' && d !== 'another kind') : DAMAGE;
      const how = ways[random(ways.length)]!;
      await damage(src, has, name, how);
      await atLeastAsBefore(to, document, `case ${i}: ${name || 'the file'} ${how}`);
      await rm(dir, { recursive: true, force: true });
    }
    dir = top;
  });
});
