/**
 * #1161: `lila map list|show` and `lila export map` through `main()`, on the Hotel with map kinds
 * written to disk as a `.lila` and as a project folder (RM-07 § 14).
 */
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  decodeLila,
  encodeLila,
  mapRelations,
  processesOf,
  readMap,
  renderMapSvg,
  usageOfReadable,
  withMaps,
  withProcesses,
  type MapDocument,
  type ProjectDocument,
} from '../src/project/index.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from './project/fixtures/map-kinds-hotel.js';
import { DATA_MAP_ID, productMapsHotel } from './project/fixtures/product-maps-hotel.js';

let scratch: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-map-'));
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(`${args.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(`${args.join(' ')}\n`));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (stdout.push(String(text)), true));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout = [];
  stderr = [];
  const code = await main(argv);
  return { code, out: stdout.join(''), err: stderr.join('') };
}

function lila(name: string, document: ProjectDocument, extra: Record<string, string> = {}): string {
  const file = join(scratch, name);
  const entries = unzipSync(encodeLila(document));
  for (const [entry, text] of Object.entries(extra)) entries[entry] = strToU8(text);
  writeFileSync(file, Object.keys(extra).length === 0 ? encodeLila(document) : zipSync(entries));
  return file;
}

/** The archive unpacked: a version 3 project folder. */
function folder(name: string, file: string): string {
  const root = join(scratch, name);
  for (const [entry, bytes] of Object.entries(unzipSync(readFileSync(file)))) {
    if (entry.endsWith('/')) continue;
    mkdirSync(dirname(join(root, entry)), { recursive: true });
    writeFileSync(join(root, entry), bytes);
  }
  return root;
}

function mapOf(id: string, map: Record<string, unknown>): MapDocument {
  const read = readMap(id, JSON.stringify({ formatVersion: 1, id, name: 'M', revision: 1, nodes: [], links: [], ...map }));
  if (!('map' in read)) throw new Error(read.problem);
  return read.map;
}

const box = (id: string, target: object, at = 0): object => ({ id, kind: 'process' in target || 'map' in target ? 'process' : 'object', x: 200 * (at % 40), y: 100 * Math.floor(at / 40), width: 160, height: 72, target });

const json = async (...argv: string[]): Promise<Record<string, any>> => {
  const done = await run(...argv, '--json');
  expect(done.err).toBe('');
  expect(done.code).toBe(0);
  return JSON.parse(done.out) as Record<string, any>;
};

test('list and show, of a .lila and of its folder, which keep their bytes', async () => {
  const file = lila('hotel.lila', mapKindsHotel(), { 'maps/map-br0ken000001.json': '{' });
  const before = readFileSync(file);
  const root = folder('hotel', file);

  for (const source of [file, root, join(root, 'lila-project.json')]) {
    const list = await json('map', 'list', source);
    expect(list['maps']).toEqual([
      { id: APPLICATIONS_MAP_ID, name: 'Applications', kind: 'applications', revision: 1, nodes: 5, links: 0, warnings: 0 },
      { id: DOCUMENTS_MAP_ID, name: 'Documents', kind: 'documents', revision: 1, nodes: 1, links: 0, warnings: 0 },
    ]);
    expect(list['problems'].map((p: { file: string }) => p.file)).toEqual(['maps/map-br0ken000001.json']);

    const show = await json('map', 'show', source, APPLICATIONS_MAP_ID);
    expect(show).toMatchObject({ map: { id: APPLICATIONS_MAP_ID, name: 'Applications', kind: 'applications', revision: 1 }, unreadable: [], notListed: 0, links: [], warnings: [] });
    expect(show['nodes'].map((n: { id: string }) => n.id)).toEqual(['node-fr0nt0ff1c31', 'node-ch3ck1n00001', 'node-pms000000001', 'node-pay000000001', 'node-l0yalty00001']);
    expect(show['nodes'][1]).toEqual({
      id: 'node-ch3ck1n00001', kind: 'process', name: 'Check-in', parent: 'node-fr0nt0ff1c31',
      target: { type: 'process', id: 'process-h1chk1n0a2b3', slug: 'check-in', resolved: true },
    });
    expect(show['nodes'][2]).toMatchObject({ target: { type: 'system', id: PROPERTY_SYSTEM, resolved: true }, usedBy: 1 });
    expect(show['nodes'][3]).toMatchObject({ target: { type: 'system', id: PAYMENT_GATEWAY, resolved: true }, usedBy: 0 });
    expect(show['nodes'][4]).toEqual({ id: 'node-l0yalty00001', kind: 'object', name: 'Loyalty app (not chosen yet)' });
    expect(show['relations']).toEqual([
      { relation: 'depends-on', from: 'node-pms000000001', to: 'node-pay000000001', drawn: true },
      { relation: 'uses', from: 'node-ch3ck1n00001', to: 'node-pms000000001', drawn: true },
    ]);
  }

  const text = await run('map', 'show', file, APPLICATIONS_MAP_ID);
  expect(text.out).toContain('Property system depends on Payment gateway');
  expect(text.out).toContain('Used by 1 process');
  const spanish = await run('map', 'show', file, APPLICATIONS_MAP_ID, '--locale', 'es');
  expect(spanish.out).toContain('Property system depende de Payment gateway');
  expect(spanish.out).toContain('Lo usa 1 proceso');
  expect((await run('map', 'list', file)).err).toContain('maps/map-br0ken000001.json');
  expect(readFileSync(file).equals(before)).toBe(true);
  const after = folder('again', file);
  for (const entry of Object.keys(unzipSync(before)).filter((e) => !e.endsWith('/'))) {
    expect(readFileSync(join(root, entry)).equals(readFileSync(join(after, entry))), entry).toBe(true);
  }
});

test('a product and a data entity have `madeBy` before `usedBy`, in the JSON and in both texts (#1251)', async () => {
  const file = lila('products.lila', productMapsHotel());
  const show = await json('map', 'show', file, DATA_MAP_ID);
  expect(show['nodes'][1]).toMatchObject({ madeBy: 1, usedBy: 1 });
  expect(Object.keys(show['nodes'][1]).slice(-2)).toEqual(['madeBy', 'usedBy']);
  expect(show['relations'].map((r: { relation: string }) => r.relation)).toEqual(['uses', 'makes', 'relates-to']);
  const text = (await run('map', 'show', file, DATA_MAP_ID)).out;
  expect(text).toContain('[Data entity] Booking');
  expect(text).toContain('Made by 1 process · Used by 1 process');
  expect(text).toContain('Made by no process · Used by no process');
  expect(text).toContain('Booking relates to Guest (made by)');
  const spanish = (await run('map', 'show', file, DATA_MAP_ID, '--locale', 'es')).out;
  expect(spanish).toContain('Lo produce 1 proceso · Lo usa 1 proceso');
  expect(spanish).toContain('No lo produce ningún proceso · No lo usa ningún proceso');
  expect(spanish).toContain('Check-in produce Booking');
});

test('a project without maps lists none; a map is never found by name', async () => {
  const none = lila('none.lila', withMaps(mapKindsHotel(), []));
  expect(await json('map', 'list', none)).toMatchObject({ maps: [], problems: [] });
  expect((await run('map', 'list', none, '--locale', 'es')).out).toBe('No hay mapas.\n');
  const file = lila('hotel.lila', mapKindsHotel());
  for (const argv of [['map', 'show', file, 'Applications'], ['export', 'map', file, 'Applications'], ['map', 'show', file, 'constructor']]) {
    const refused = await run(...argv);
    expect(refused).toMatchObject({ code: 1, out: '' });
    expect(refused.err).toContain('LILA-NO-MAP');
  }
});

test('a person id in a target that resolves to nothing is never printed', async () => {
  const base = mapKindsHotel([mapOf('map-pers0ns00001', {
    nodes: [
      box('node-a', { type: 'person', object: 'ana-ruiz' }),
      box('node-b', { type: 'system', object: 'person-ana' }, 1),
      box('node-c', { process: 'person-ana' }, 2),
      box('node-d', { map: 'ana-ruiz' }, 3),
    ],
  })]);
  const document: ProjectDocument = { ...base, catalog: [...base.catalog!, { type: 'person', id: 'ana-ruiz', name: 'Ana Ruiz', revision: 1 }] };
  const file = lila('persons.lila', document);
  const show = await json('map', 'show', file, 'map-pers0ns00001');
  for (const node of show['nodes']) {
    expect(node.name).toBe('a person (name left out)');
    expect(node.target.id).toBe('a person (name left out)');
  }
  expect(show['warnings']).toHaveLength(4);
  const text = await run('map', 'show', file, 'map-pers0ns00001');
  const spanish = await run('map', 'show', file, 'map-pers0ns00001', '--locale', 'es');
  for (const out of [JSON.stringify(show), text.out, spanish.out]) expect(out).not.toMatch(/ana-ruiz|person-ana|Ana Ruiz/);
  expect(spanish.out).toContain('una persona (nombre omitido)');
});

test('1,000 × 1,000 relations are counted, not produced', async () => {
  const nodes = Array.from({ length: 2000 }, (_, i) =>
    box(`node-${i}`, i < 1000 ? { process: 'process-h1chk1n0a2b3' } : { type: 'system', object: PROPERTY_SYSTEM }, i));
  const file = lila('many.lila', mapKindsHotel([mapOf('map-many00000001', { nodes })]));
  const show = await json('map', 'show', file, 'map-many00000001');
  expect(show['relations']).toHaveLength(4000);
  expect(show['notListed']).toBe(996000);
  expect((await run('map', 'show', file, 'map-many00000001')).out).toContain('996000 relations are left out (limit 4,000).');
});

test('a process that cannot be read is named, and the uses are a minimum', async () => {
  const hotel = mapKindsHotel();
  const broken = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, xml: '<bpmn' } } : p)));
  const file = lila('broken.lila', broken);
  const show = await json('map', 'show', file, APPLICATIONS_MAP_ID);
  expect(show['unreadable'].map((p: { slug: string }) => p.slug)).toEqual(['check-in']);
  expect(show['nodes'][2].usedBy).toBe(0);
  const text = (await run('map', 'show', file, APPLICATIONS_MAP_ID)).out;
  expect(text).toContain('Used by at least 0 processes');
  expect(text).toContain('1 process cannot be read, so uses and relations are a minimum: Check-in (check-in).');
});

test('export map writes the picture of renderMapSvg, and never over the project', async () => {
  const file = lila('hotel.lila', mapKindsHotel());
  const before = readFileSync(file);
  const document = decodeLila(before);
  const relations = mapRelations(document, APPLICATIONS_MAP_ID, (await usageOfReadable(document)).index);
  const expected = renderMapSvg(document, APPLICATIONS_MAP_ID, { relations });

  const root = folder('hotel', file);
  for (const source of [file, root]) expect((await run('export', 'map', source, APPLICATIONS_MAP_ID)).out).toBe(expected);
  expect((await run('export', 'map', file, APPLICATIONS_MAP_ID, '--locale', 'es')).out).toContain('Lo usa 1 proceso');

  const out = join(scratch, 'map.svg');
  expect((await run('export', 'map', file, APPLICATIONS_MAP_ID, '--out', out)).code).toBe(0);
  expect(readFileSync(out, 'utf8')).toBe(expected);
  writeFileSync(out, 'mine');
  expect((await run('export', 'map', file, APPLICATIONS_MAP_ID, '--out', out)).code).toBe(1);
  expect(readFileSync(out, 'utf8')).toBe('mine');
  expect((await run('export', 'map', file, APPLICATIONS_MAP_ID, '--out', out, '--force')).code).toBe(0);
  expect(readFileSync(out, 'utf8')).toBe(expected);

  const link = join(scratch, 'link.svg');
  symlinkSync(file, link);
  const hard = join(scratch, 'hard.svg');
  linkSync(join(root, 'maps', `${APPLICATIONS_MAP_ID}.json`), hard);
  for (const [source, target] of [[file, file], [file, link], [root, join(root, 'maps', `${APPLICATIONS_MAP_ID}.json`)], [root, join(root, 'model.bpmn')]] as const) {
    if (!existsSync(target)) continue;
    const was = readFileSync(target);
    expect((await run('export', 'map', source, APPLICATIONS_MAP_ID, '--out', target, '--force')).code, target).toBe(1);
    expect(readFileSync(target).equals(was)).toBe(true);
  }
  expect(readFileSync(file).equals(before)).toBe(true);
});
