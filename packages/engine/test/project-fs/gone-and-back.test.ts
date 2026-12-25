/**
 * #1301: a file that another program moves away and puts back, with its old time and size, while the
 * project is read in between, is that program's: noticed, and never removed by a save.
 */
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isOwnSnapshot, readProjectFolder, readQuietly, rememberState, writeProjectFolder } from '../../src/project-fs/index.js';
import { HOTEL_MAP, HOTEL_MAP_ENTRY } from '../project/fixtures/maps-hotel.js';
import { measuredHotel, TIME_ENTRY } from '../project/fixtures/measurements-hotel.js';
import { QUALITY_FILES } from '../project/fixtures/quality-hotel.js';
import { RELEASED, versionsHotelLila } from '../project/fixtures/versions-hotel.js';

const RECORD = 'records/quality-finding/constructor.json';
const ROLE = 'catalog/role/role-h5rc9p4t1n6s.json';

let dir: string;
let folder: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'lila-gone-')));
  folder = join(dir, 'project');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function write(files: Record<string, string | Uint8Array>): Promise<void> {
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), bytes);
  }
}
const at = (name: string): string => join(folder, ...name.split('/'));
/** As a trash and its restore: the same file, with its time and size. */
async function away(name: string): Promise<() => Promise<void>> {
  await rename(at(name), join(dir, 'trash'));
  return () => rename(join(dir, 'trash'), at(name));
}
const hotel = async (): Promise<void> => {
  await write(unzipSync(await measuredHotel()));
  await write({ ...QUALITY_FILES, [HOTEL_MAP_ENTRY]: HOTEL_MAP });
};

describe('a file that goes away and comes back as it was (#1301)', () => {
  it.each([
    ['a quality record', RECORD, RECORD],
    ['a record folder', 'records/quality-finding', RECORD],
    ['records/', 'records', RECORD],
    ['a catalog object', ROLE, ROLE],
    ['a map', HOTEL_MAP_ENTRY, HOTEL_MAP_ENTRY],
    ['a measurement file', TIME_ENTRY, TIME_ENTRY],
  ])('%s, read while gone: noticed, and a save leaves it', async (_what, moved, file) => {
    await hotel();
    await readProjectFolder(folder);
    const bytes = await readFile(at(file));
    const back = await away(moved);
    const { document } = await readProjectFolder(folder);
    await back();
    expect(await isOwnSnapshot(at(file))).toBe(false);
    await writeProjectFolder(folder, document);
    expect(await readFile(at(file))).toEqual(bytes);
  });

  it.each([
    ['a version card', `records/process-version/${RELEASED}.json`],
    ['a scenario of a process', 'processes/check-in/to-be.scenario.json'],
  ])('%s, read while gone: noticed, and a save leaves it', async (_what, file) => {
    await write(unzipSync(await versionsHotelLila()));
    await readProjectFolder(folder);
    const bytes = await readFile(at(file));
    const back = await away(file);
    const { document } = await readProjectFolder(folder);
    await back();
    expect(await isOwnSnapshot(at(file))).toBe(false);
    await writeProjectFolder(folder, document);
    expect(await readFile(at(file))).toEqual(bytes);
  });

  it.each([
    ['a listing', async () => { await readQuietly(() => readProjectFolder(folder)); }],
    ['a read that is taken back', async () => { const undo = rememberState(folder); await readProjectFolder(folder); undo(); }],
    ['no read at all', async () => {}],
  ])('after %s the document held still knows it: a save refuses while it is changed, and it is own when back', async (_what, read) => {
    await hotel();
    const { document } = await readProjectFolder(folder);
    const bytes = await readFile(at(RECORD));
    const back = await away(RECORD);
    await read();
    await back();
    expect(await isOwnSnapshot(at(RECORD))).toBe(true);
    await writeProjectFolder(folder, document);
    expect(await readFile(at(RECORD))).toEqual(bytes);
  });

  it('one the save itself removed, written again by an undo, is Lila\'s own', async () => {
    await hotel();
    const { document } = await readProjectFolder(folder);
    const without = { ...document, qualityRecords: document.qualityRecords!.filter((r) => r.id !== 'constructor') };
    const kept = { ...without, qualityRecords: without.qualityRecords.map(({ ...r }) => r) };
    await writeProjectFolder(folder, kept);
    await writeProjectFolder(folder, document);
    expect(await isOwnSnapshot(at(RECORD))).toBe(true);
    expect(await readFile(at(RECORD), 'utf8')).toContain('"id": "constructor"');
  });
});
