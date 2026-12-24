/**
 * #1338: the records another program added to a project are kept by a save that overwrites it, in a
 * `.lila` as in a folder. A record is deleted only when this session read or wrote it.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectDocument } from '../../src/project/index.js';
import { adoptDiskState, diskState, readLilaFile, readProjectFolder, readQuietly, rememberLilaCards, seenLilaCards, writeLilaFile, writeProjectFolder } from '../../src/project-fs/index.js';
import { HOTEL_MAP, HOTEL_MAP_ENTRY, HOTEL_MAP_ID } from '../project/fixtures/maps-hotel.js';
import { measuredHotel, TIME, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { AUDIT_PLANNED, entryOf, fileText, QUALITY_RECORDS, SWITCH_ENTRY, SWITCH_ON } from '../project/fixtures/quality-hotel.js';
import { CHECK_IN_TIME } from '../project/fixtures/kpi-hotel.js';

interface Kind {
  readonly what: string;
  /** The record the project starts with. */
  readonly entry: string;
  readonly text: string;
  /** The one another program adds. */
  readonly added: string;
  readonly addedText: string;
  /** `text` with something else in it. */
  readonly retag: (text: string, tag: string) => string;
  readonly edit: (document: ProjectDocument, tag: string) => ProjectDocument;
  readonly remove: (document: ProjectDocument) => ProjectDocument;
}

const role = (id: string, name: string): string => fileText({ type: 'role', id, name, revision: 1 });
const audit = QUALITY_RECORDS.find((r) => r.id === AUDIT_PLANNED)!;
const MINE = 'role-mine00000001';

const KINDS: readonly Kind[] = [
  {
    what: 'a catalog object',
    entry: `catalog/role/${MINE}.json`, text: role(MINE, 'mine'),
    added: 'catalog/role/role-added0000001.json', addedText: role('role-added0000001', 'added'),
    retag: (text, tag) => text.replace('"mine"', `"${tag}"`),
    edit: (d, tag) => ({ ...d, catalog: d.catalog!.map((o) => (o.id === MINE ? { ...o, name: tag } : o)) }),
    remove: (d) => ({ ...d, catalog: d.catalog!.filter((o) => o.id !== MINE) }),
  },
  {
    what: 'a map',
    entry: HOTEL_MAP_ENTRY, text: HOTEL_MAP,
    added: 'maps/map-added0000001.json', addedText: HOTEL_MAP.replace(HOTEL_MAP_ID, 'map-added0000001'),
    retag: (text, tag) => text.replace('"Hotel"', `"${tag}"`),
    edit: (d, tag) => ({ ...d, maps: d.maps!.map((m) => (m.id === HOTEL_MAP_ID ? { ...m, name: tag } : m)) }),
    remove: (d) => ({ ...d, maps: d.maps!.filter((m) => m.id !== HOTEL_MAP_ID) }),
  },
  {
    what: 'a measurement file',
    entry: TIME_ENTRY, text: TIME,
    added: 'records/kpi-observation/kpi-added0000001.json', addedText: TIME.replace(CHECK_IN_TIME, 'kpi-added0000001'),
    retag: (text, tag) => text.replace('Front desk log', tag),
    edit: (d, tag) => ({ ...d, measurements: d.measurements!.map((f) => (f.id === CHECK_IN_TIME
      ? { ...f, measurements: f.measurements.map((m, i) => (i === 0 ? { ...m, origin: tag } : m)) } : f)) }),
    remove: (d) => ({ ...d, measurements: d.measurements!.filter((f) => f.id !== CHECK_IN_TIME) }),
  },
  {
    what: 'a quality record',
    entry: entryOf(audit.type, audit.id), text: fileText(audit),
    added: entryOf(audit.type, 'quality-audit-added0000001'), addedText: fileText({ ...audit, id: 'quality-audit-added0000001' }),
    retag: (text, tag) => text.replace(audit.name, tag),
    edit: (d, tag) => ({ ...d, qualityRecords: d.qualityRecords!.map((r) => (r.id === audit.id ? { ...r, name: tag } : r)) }),
    remove: (d) => ({ ...d, qualityRecords: d.qualityRecords!.filter((r) => r.id !== audit.id) }),
  },
];

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-records-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Entries = Record<string, Uint8Array>;
const base = async (): Promise<Entries> => ({
  ...unzipSync(await measuredHotel()),
  ...Object.fromEntries(KINDS.map((k) => [k.entry, strToU8(k.text)])),
});

/** A project on disk, and what another program and this session do to it. */
interface Container {
  readonly path: string;
  read(): Promise<ProjectDocument>;
  save(document: ProjectDocument, overwrite: boolean): Promise<unknown>;
  /** Another program writes these files. */
  put(files: Readonly<Record<string, string>>): Promise<void>;
  text(entry: string): Promise<string | undefined>;
}

async function lila(entries?: Entries, path = join(dir, 'hotel.lila')): Promise<Container> {
  await writeFile(path, zipSync(entries ?? (await base())));
  const unzipped = async (): Promise<Entries> => unzipSync(new Uint8Array(await readFile(path)));
  return {
    path,
    read: async () => (await readLilaFile(path)).document,
    save: (document, overwrite) => writeLilaFile(path, document, { overwrite }),
    put: async (files) => {
      await writeFile(path, zipSync({ ...(await unzipped()), ...Object.fromEntries(Object.entries(files).map(([n, t]) => [n, strToU8(t)])) }));
    },
    text: async (entry) => {
      const found = (await unzipped())[entry];
      return found === undefined ? undefined : strFromU8(found);
    },
  };
}

async function folder(): Promise<Container> {
  const path = join(dir, 'hotel');
  const put = async (files: Readonly<Record<string, string | Uint8Array>>): Promise<void> => {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(path, name)), { recursive: true });
      await writeFile(join(path, name), content);
    }
  };
  await put(await base());
  return {
    path,
    read: async () => (await readProjectFolder(path)).document,
    save: (document, overwrite) => writeProjectFolder(path, document, { overwrite }),
    put,
    text: (entry) => readFile(join(path, entry), 'utf8').catch(() => undefined),
  };
}

describe.each([['.lila', lila], ['folder', folder]] as const)('%s', (kind, make) => {
  describe.each(KINDS)('$what', (k) => {
    const external = { [k.added]: k.addedText };

    it('one another program added stays when the save overwrites, and at the next save', async () => {
      const project = await make();
      const document = await project.read();
      await project.put(external);
      const renamed = { ...document, name: 'Renamed here' };
      if (kind === '.lila') {
        // A folder refuses only when a file it writes or removes changed; a `.lila` is one file.
        const before = await readFile(project.path);
        await expect(project.save(renamed, false)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
        expect(await readFile(project.path)).toEqual(before);
      }
      await project.save(renamed, true);
      expect(await project.text(k.added)).toBe(k.addedText);
      expect(await project.text(k.entry)).toBe(k.text);
      await project.save({ ...renamed, name: 'Again' }, false);
      expect(await project.text(k.added)).toBe(k.addedText);
    });

    it('one this session deleted goes, changed by another program or not', async () => {
      for (const changed of [false, true]) {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir);
        const project = await make();
        const document = await project.read();
        await project.put({ ...external, ...(changed ? { [k.entry]: k.retag(k.text, 'theirs, longer') } : {}) });
        await project.save(k.remove(document), true);
        expect(await project.text(k.entry)).toBeUndefined();
        expect(await project.text(k.added)).toBe(k.addedText);
      }
    });

    it('one both changed is written as the document has it', async () => {
      const project = await make();
      const document = await project.read();
      await project.put({ ...external, [k.entry]: k.retag(k.text, 'theirs, longer') });
      await project.save(k.edit(document, 'ours'), true);
      expect(await project.text(k.entry)).toContain('ours');
      expect(await project.text(k.entry)).not.toContain('theirs');
      expect(await project.text(k.added)).toBe(k.addedText);
    });

    it('one added again after this session deleted it stays', async () => {
      const project = await make();
      const document = await project.read();
      const removed = k.remove(document);
      await project.save(removed, false);
      await project.put({ [k.entry]: k.text });
      await project.save({ ...removed, name: 'Again' }, true);
      expect(await project.text(k.entry)).toBe(k.text);
    });
  });

  it('the quality switch another program added stays', async () => {
    const project = await make();
    const document = await project.read();
    await project.put({ [SWITCH_ENTRY]: fileText(SWITCH_ON) });
    await project.save({ ...document, name: 'Renamed here' }, true);
    expect(await project.text(SWITCH_ENTRY)).toBe(fileText(SWITCH_ON));
  });
});

it('keeps them through a symbolic link, each in the archive once', async () => {
  const project = await lila();
  const link = join(dir, 'link.lila');
  await symlink(project.path, link);
  const { document } = await readLilaFile(link);
  const external = Object.fromEntries(KINDS.map((k) => [k.added, k.addedText]));
  await project.put(external);
  await writeLilaFile(link, document, { overwrite: true });
  const bytes = await readFile(project.path);
  for (const k of KINDS) {
    expect(await project.text(k.added)).toBe(k.addedText);
    // The name appears in a local header and in the central directory.
    expect(bytes.toString('latin1').split(k.added).length - 1).toBe(2);
  }
});

it('keeps the attachment that only the added object names', async () => {
  const data = strToU8('a form');
  const file = `attachments/${createHash('sha256').update(data).digest('hex')}.txt`;
  const object = (id: string): string => fileText({ type: 'document', id, name: id, revision: 1, attachment: { file } });
  const project = await lila({ ...(await base()), [file]: data, 'catalog/document/document-mine.json': strToU8(object('document-mine')) });
  const document = await project.read();
  await project.put({ 'catalog/document/document-added.json': object('document-added') });
  await writeLilaFile(project.path, { ...document, catalog: document.catalog!.filter((o) => o.id !== 'document-mine') }, { overwrite: true, baseline: document });
  expect(await project.text('catalog/document/document-mine.json')).toBeUndefined();
  expect(await project.text(file)).toBe('a form');
});

it('after a restore, what the crashed session deleted goes and what it never saw stays (#1002)', async () => {
  const project = await lila();
  const document = await project.read();
  const state = diskState(project.path);
  const external = Object.fromEntries(KINDS.map((k) => [k.added, k.addedText]));
  await project.put(external);
  // A new process, as the desktop's restore does it: read quietly, then adopt what was recorded.
  adoptDiskState(project.path, []);
  await readQuietly(() => readLilaFile(project.path));
  adoptDiskState(project.path, state);
  const restored = KINDS.reduce((d, k) => k.remove(d), document);
  rememberLilaCards(project.path, new Set(seenLilaCards(project.path)));
  await writeLilaFile(project.path, restored, { overwrite: true });
  for (const k of KINDS) {
    expect(await project.text(k.entry)).toBeUndefined();
    expect(await project.text(k.added)).toBe(k.addedText);
  }
});

// What each guard of the session's record holds (QA of #1391).
describe('what a session has seen of a .lila', () => {
  const k = KINDS[0]!;
  const external = { [k.added]: k.addedText };

  it('counts what was read by the target when the save goes through the link', async () => {
    const project = await lila();
    const link = join(dir, 'link.lila');
    await symlink(project.path, link);
    const document = await project.read();
    await writeLilaFile(link, k.remove(document), { overwrite: true });
    expect(await project.text(k.entry)).toBeUndefined();
  });

  it('counts what was read through the link when the save goes to the target', async () => {
    const project = await lila();
    const link = join(dir, 'link.lila');
    await symlink(project.path, link);
    const { document } = await readLilaFile(link);
    await writeLilaFile(project.path, k.remove(document), { overwrite: true });
    expect(await project.text(k.entry)).toBeUndefined();
  });

  it('counts what was adopted when the source could not be read at the restore', async () => {
    const project = await lila();
    const document = await project.read();
    const state = diskState(project.path);
    adoptDiskState(project.path, state);
    await writeLilaFile(project.path, k.remove(document), { overwrite: true });
    expect(await project.text(k.entry)).toBeUndefined();
  });

  it('is replaced by what is adopted', async () => {
    const project = await lila();
    const document = await project.read();
    const state = diskState(project.path);
    await project.put(external);
    await project.read();
    adoptDiskState(project.path, state);
    await writeLilaFile(project.path, document, { overwrite: true });
    expect(await project.text(k.added)).toBe(k.addedText);
  });

  it('does not grow with a quiet read', async () => {
    const project = await lila();
    const document = await project.read();
    await project.put(external);
    await readQuietly(() => readLilaFile(project.path));
    await writeLilaFile(project.path, document, { overwrite: true });
    expect(await project.text(k.added)).toBe(k.addedText);
  });

  it('forgets what was adopted once the file is read or written', async () => {
    const project = await lila();
    const document = await project.read();
    adoptDiskState(project.path, diskState(project.path));
    const removed = k.remove(document);
    await project.save(removed, true);
    await project.save(removed, false);
    await project.put({ [k.entry]: k.text });
    await project.save(removed, true);
    expect(await project.text(k.entry)).toBe(k.text);
  });
});
