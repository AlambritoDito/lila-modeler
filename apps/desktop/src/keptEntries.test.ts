/**
 * Tests of `keptEntries.ts` with real files (`mkdtemp`), without Electron: the path the desktop's
 * `lila:readProject`, `lila:openRecent`, `lila:writeProject` and `lila:takeRecovery` handlers take
 * (#690, #817). Calling the engine writers directly would not show what the desktop passes them.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeLila, readLilaPreserved, type ProjectDocument } from '@lila-modeler/engine/project';
import { readLilaFile } from '@lila-modeler/engine/project-fs';
import {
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
    expect(Object.keys(reply).sort()).toEqual(['document', 'loose', 'problems']);
    const bytesIn = (value: unknown): boolean =>
      value instanceof Uint8Array || (typeof value === 'object' && value !== null && Object.values(value).some(bytesIn));
    expect(bytesIn(reply)).toBe(false);
    expect(sources.get('qa-project')).toMatchObject({ kind: 'folder', path: fsrc });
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
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: src, container: 'lila' });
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
    expect(await restoreSource(sources, bytes, await readRecoverySource(recovery))).toEqual({ kind: 'registered', path: fsrc, container: 'folder' });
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

  it('a project id `constructor` (#762) hashes like any other and restores', async () => {
    const odd = join(dir, 'odd.lila');
    await writeFile(odd, zipSync(sixEntries('constructor')));
    const bytes = await crashAfterEditing(odd);
    const record = await readRecoverySource(recovery);
    expect(record?.project).toBe(createHash('sha256').update('constructor').digest('hex'));
    expect(await restoreSource(sources, bytes, record)).toEqual({ kind: 'registered', path: odd, container: 'lila' });
    expect(sources.get('constructor')).toMatchObject({ kind: 'lila', path: odd });
  });

  it('clearing the copy removes its record too', async () => {
    await crashAfterEditing(src);
    await clearRecoveryFile(recovery);
    expect(await readdir(join(dir, 'userData'))).toEqual([]);
  });
});
