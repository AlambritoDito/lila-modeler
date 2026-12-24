import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { beforeAll, describe, expect, test } from 'vitest';

import { parseBpmn } from '../../src/bpmn/index.js';
import { simulate } from '../../src/index.js';
import { ScenarioSchema } from '../../src/scenario.js';
import {
  ARCHIVE_BYTES,
  ARCHIVE_ENTRIES,
  archiveSize,
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  folderNameClash,
  folderNameKey,
  lilaEntryNames,
  placeKeptEntries,
  ProjectFormatError,
} from '../../src/project/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { ATTACHMENT, keptSix } from './fixtures/kept-six.js';
import type { ProjectDocument, StoredRun } from '../../src/project/index.js';

/**
 * Acceptance of the `.lila` container (#317, ADR-027) against the real example. `examples/pedido`
 * is a project FOLDER without a `lila-project.json` — the manifest is reconstructed here exactly
 * as the desktop opener reconstructs it for a folder someone assembled by hand, which is also the
 * shape `zip -r pedido.lila pedido/*` would produce.
 */
const EXAMPLE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../examples/pedido');
const AS_IS = 'as-is.scenario.json';
const TO_BE = 'to-be-3-cajeros.scenario.json';

let document: ProjectDocument;
let run: StoredRun;

beforeAll(async () => {
  const xml = readFileSync(resolve(EXAMPLE_DIR, 'model.bpmn'), 'utf8');
  const asIs = JSON.parse(readFileSync(resolve(EXAMPLE_DIR, AS_IS), 'utf8')) as Record<string, unknown>;
  const toBe = JSON.parse(readFileSync(resolve(EXAMPLE_DIR, TO_BE), 'utf8')) as Record<string, unknown>;

  // One replication: what is under test is the container, and 30 would only multiply the clock.
  const scenario = ScenarioSchema.parse({ ...asIs, run: { ...(asIs.run as object), replications: 1 } });
  const { ir } = await parseBpmn(xml);
  const result = simulate(ir, { ...scenario, model: scenario.model as string, run: scenario.run! }, { log: false });

  run = {
    id: 'run-as-is-1',
    scenarioName: AS_IS,
    result,
    inputs: {
      modelRevision: 0,
      scenarioRevision: 0,
      xml,
      scenario: JSON.parse(JSON.stringify(scenario)) as Record<string, unknown>,
    },
  };
  document = {
    version: 1,
    id: 'pedido',
    name: 'pedido',
    model: { id: ir.id, name: 'model.bpmn', xml, revision: 0 },
    scenarios: { [AS_IS]: asIs, [TO_BE]: toBe },
    scenarioRevisions: { [AS_IS]: 0, [TO_BE]: 0 },
    runs: [run],
  };
}, 120_000);

describe('the .lila container', () => {
  test('a round-trip is the identity on the document', () => {
    expect(decodeLila(encodeLila(document))).toEqual(document);
  });

  test('the archive holds exactly the ADR-018 folder, with the same names', () => {
    expect([...lilaEntryNames(encodeLila(document))]).toEqual([
      'lila-project.json',
      'model.bpmn',
      AS_IS,
      TO_BE,
      `runs/${run.id}.result.json`,
    ]);
  });

  test('encoding is deterministic, so two saves of one document are the same bytes', () => {
    expect(encodeLila(document)).toEqual(encodeLila(document));
  });

  test('the manifest stamps the engine that wrote the runs, and reading ignores it', () => {
    const manifest = JSON.parse(
      new TextDecoder().decode(unzipSync(encodeLila(document))['lila-project.json']),
    ) as Record<string, unknown>;
    expect(manifest).toMatchObject({ version: 1, id: 'pedido', name: 'pedido', engine: expect.any(String) });
  });

  /** Rebuilds an archive with `mutate` applied to its entries; the shortcut every case below uses. */
  function rebuilt(mutate: (entries: Record<string, Uint8Array>) => void): Uint8Array {
    const entries = unzipSync(encodeLila(document));
    mutate(entries);
    return zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, v])));
  }

  test('a malformed run does not abort the opening: it lands in `problems`', () => {
    const bytes = rebuilt((entries) => {
      entries[`runs/${run.id}.result.json`] = strToU8('{"id":"run-as-is-1","scenarioName":"as-is.scenario.json"}');
    });
    const opened = decodeLila(bytes);
    expect(opened.runs).toEqual([]);
    expect(opened.problems).toEqual([
      { file: `runs/${run.id}.result.json`, message: expect.stringContaining('invalid shape') },
    ]);
    // The rest of the project is still there: that is the point of not aborting.
    expect(Object.keys(opened.scenarios)).toEqual([AS_IS, TO_BE]);
  });

  test('a file that is not part of the layout is reported and kept; OS litter is dropped silently (RM-01 § 1.4)', () => {
    const { document: opened, preserved } = decodeLilaArchive(rebuilt((entries) => {
      entries['notes.md'] = strToU8('# notes');
      entries['__MACOSX/._model.bpmn'] = strToU8('litter');
      entries['.DS_Store'] = strToU8('litter');
      entries['runs/.DS_Store'] = strToU8('litter');
    }));
    expect(opened.problems).toEqual([{ file: 'notes.md', message: 'not understood by this version; kept as is.' }]);
    expect(opened.formatVersion).toBeUndefined();
    // Beside the document, never inside it: the document is what crosses IPC and `localStorage`.
    expect(JSON.stringify(opened)).not.toContain('# notes');
    expect(Object.keys(preserved.entries)).toEqual(['notes.md']);
    const saved = encodeLila(opened, preserved);
    expect([...lilaEntryNames(saved)]).toContain('notes.md');
    expect([...lilaEntryNames(saved)].filter((n) => n.includes('DS_Store') || n.startsWith('__MACOSX'))).toEqual([]);
    expect(strFromU8(unzipSync(saved)['notes.md']!)).toBe('# notes');
    // Still version 1: an unknown entry does not need version 3.
    expect(JSON.parse(strFromU8(unzipSync(saved)['lila-project.json']!)).version).toBe(1);
    // Without the preserved entries (`decodeLila` alone) there is nothing to write back.
    expect([...lilaEntryNames(encodeLila(opened))]).not.toContain('notes.md');
  });

  test('a file that is not part of the layout is reported and kept beside the document (#725)', () => {
    const bytes = rebuilt((entries) => { entries['notes.md'] = strToU8('# notes'); });
    const opened = decodeLila(bytes);
    expect(opened.problems).toEqual([
      { file: 'notes.md', message: 'not understood by this version; kept as is.' },
    ]);
    // Not inside the document: encoding the document alone writes the layout and nothing else…
    expect([...lilaEntryNames(encodeLila(opened))]).not.toContain('notes.md');
    // …and with what the archive kept beside it, the note goes back, byte for byte.
    const { document, preserved } = decodeLilaArchive(bytes);
    expect(strFromU8(unzipSync(encodeLila(document, preserved))['notes.md']!)).toBe('# notes');
  });

  test('an archive without a manifest is not a project', () => {
    expect(() => decodeLila(rebuilt((entries) => { delete entries['lila-project.json']; })))
      .toThrow(/lila-project\.json/);
  });

  test('a manifest of a newer version is refused instead of being read as version 1', () => {
    const newer = (): Uint8Array => rebuilt((entries) => {
      const manifest = JSON.parse(strFromU8(entries['lila-project.json']!));
      entries['lila-project.json'] = strToU8(JSON.stringify({ ...manifest, version: 4 }));
    });
    expect(() => decodeLila(newer())).toThrow(/version 4; this reader understands versions 1, 2 and 3/);
    expect(() => decodeLila(newer())).toThrow(expect.objectContaining({ code: 'LILA-MANIFEST' }));
  });

  test('an archive without model.bpmn is not a project', () => {
    expect(() => decodeLila(rebuilt((entries) => { delete entries['model.bpmn']; })))
      .toThrow(/model\.bpmn/);
  });

  test('a traversal entry is refused instead of being opened around', () => {
    const bytes = rebuilt((entries) => { entries['../x'] = strToU8('escape'); });
    expect(() => decodeLila(bytes)).toThrow(/unsafe entry name/);
  });

  test('an absolute entry is refused too', () => {
    const bytes = rebuilt((entries) => { entries['/etc/passwd'] = strToU8('escape'); });
    expect(() => decodeLila(bytes)).toThrow(/unsafe entry name/);
  });

  test('bytes that are not a zip fail as a format error, not a crash', () => {
    expect(() => decodeLila(strToU8('not a zip'))).toThrow(/readable \.lila archive/);
  });
});

// #517, item 5: an archive whose version 2 manifest lists a single process is not read as version 1.
test('a version 2 .lila that lists a single process keeps its slug and name (#517)', () => {
  const xml = '<?xml version="1.0"?><definitions xmlns="http://example.org"><process id="Process_F"/></definitions>';
  const manifest = {
    version: 2,
    id: 'repo',
    name: 'Organización',
    processes: [{ slug: 'facturacion', name: 'Facturación', model: { id: 'Process_F', name: 'model.bpmn', revision: 4 }, scenarioRevisions: {} }],
  };
  const bytes = zipSync({
    'lila-project.json': strToU8(JSON.stringify(manifest)),
    'processes/facturacion/model.bpmn': strToU8(xml),
    'processes/facturacion/as-is.scenario.json': strToU8(JSON.stringify({ version: 1, name: 'AS-IS', model: 'model.bpmn' })),
  });
  const document = decodeLila(bytes);
  expect(document.process).toEqual({ slug: 'facturacion', name: 'Facturación' });
  expect(document.processes).toBeUndefined();
  expect(document.name).toBe('Organización');
  expect(document.model).toEqual({ id: 'Process_F', name: 'model.bpmn', xml, revision: 4 });
  expect(Object.keys(document.scenarios)).toEqual(['as-is.scenario.json']);
});

/**
 * The archive limits of RM-04 § 10.1 (#814): fewer than 65,535 entries and fewer than 2 GiB, checked
 * after the entries are compressed and before the archive is laid out. No test allocates gigabytes:
 * the byte rule is `archiveSize` over declared sizes, and a stored entry that declares its length
 * without holding it reaches the check before any byte is read.
 */
describe('archive limits (#814)', () => {
  const v1: ProjectDocument = {
    version: 1,
    id: 'qa-project',
    name: 'Hotel',
    model: { id: 'Process_FrontDesk', name: 'model.bpmn', xml: '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test"><bpmn:process id="Process_FrontDesk" isExecutable="false"><bpmn:startEvent id="S"/></bpmn:process></bpmn:definitions>', revision: 1 },
    scenarios: {},
    scenarioRevisions: {},
    runs: [],
  };
  const p0 = decodeLilaArchive(encodeLila(v1)).preserved;
  const oneByteEntries = (count: number): Record<string, Uint8Array> => {
    const one = new Uint8Array([1]);
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < count; i++) entries[`attachments/${i.toString(16).padStart(64, '0')}.pdf`] = one;
    return entries;
  };
  const refusal = (run: () => unknown): ProjectFormatError => {
    try {
      run();
    } catch (error) {
      return error as ProjectFormatError;
    }
    throw new Error('not refused');
  };

  test('65,534 entries in all are written and read back; 65,535 and 70,000 are refused with LILA-ARCHIVE-LIMIT', () => {
    expect(Object.keys(unzipSync(encodeLila(v1)))).toHaveLength(2);
    const written = encodeLila(v1, { ...p0, entries: oneByteEntries(65_532) });
    expect(Object.keys(decodeLilaArchive(written).preserved.entries)).toHaveLength(65_532);
    for (const count of [65_533, 70_000]) {
      const error = refusal(() => encodeLila(v1, { ...p0, entries: oneByteEntries(count) }));
      expect(error).toBeInstanceOf(ProjectFormatError);
      expect(error.code).toBe('LILA-ARCHIVE-LIMIT');
      expect(error.message).toContain(`${count + 2} entries`);
    }
    expect(ARCHIVE_ENTRIES).toBe(65_535);
  }, 120_000);

  test('archiveSize: 2,147,483,647 bytes is under the limit, 2,147,483,648 is not', () => {
    // One entry named `a`: 30 + 1 + size in the local part, 46 + 1 in the directory, 22 for the end.
    expect(archiveSize([{ name: 'a', size: 2_147_483_547 }])).toBe(2_147_483_647);
    expect(archiveSize([{ name: 'a', size: 2_147_483_548 }])).toBe(2_147_483_648);
    expect(2_147_483_647 < ARCHIVE_BYTES && 2_147_483_648 >= ARCHIVE_BYTES).toBe(true);
    // Names count in UTF-8 bytes, twice.
    expect(archiveSize([{ name: 'ñ', size: 0 }])).toBe(22 + 76 + 4);
    // It is the length of an archive as written.
    const real = encodeLila(hotelRepository());
    expect(real.length).toBe(archiveSize(Object.keys(unzipSync(real)).map((name) => ({ name, size: storedSize(real, name) }))));
  });

  test('encodeLila refuses an archive of 2 GiB before reading its entries', () => {
    const declared = (length: number): Uint8Array => ({ length }) as Uint8Array;
    const base = archiveSize(Object.keys(unzipSync(encodeLila(v1))).map((name) => ({ name, size: storedSize(encodeLila(v1), name) })));
    const name = 'attachments/huge.pdf';
    const exact = ARCHIVE_BYTES - base - (76 + 2 * name.length);
    const error = refusal(() => encodeLila(v1, { ...p0, entries: { [name]: declared(exact) } }));
    expect(error.code).toBe('LILA-ARCHIVE-LIMIT');
    expect(error.message).toContain(`would be ${ARCHIVE_BYTES} bytes`);
  });

  test('the archive is laid out exactly as fflate\'s zipSync lays out the same entries', () => {
    for (const bytes of [encodeLila(hotelRepository()), encodeLila(decodeLila(keptSix()), decodeLilaArchive(keptSix()).preserved), encodeLila(v1, { ...p0, entries: { 'maps/ñandú.json': strToU8('{}'), 'attachments/x.pdf': new Uint8Array(70_000).fill(7), constructor: strToU8('c') } })]) {
      const files = Object.fromEntries(
        Object.entries(unzipSync(bytes)).map(([name, data]) => [name, [data, { mtime: new Date(1980, 0, 2, 12), level: name.startsWith('attachments/') ? 0 : 6 }]]),
      ) as Parameters<typeof zipSync>[0];
      expect(Buffer.from(zipSync(files)).equals(Buffer.from(bytes))).toBe(true);
    }
  });
});

/** The length of `name`'s data as stored or compressed in `archive`, read from its central directory record. */
function storedSize(archive: Uint8Array, name: string): number {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let at = view.getUint32(archive.length - 6, true);
  const wanted = strToU8(name);
  for (;;) {
    const nameLength = view.getUint16(at + 28, true);
    const found = archive.subarray(at + 46, at + 46 + nameLength);
    if (found.length === wanted.length && found.every((b, i) => b === wanted[i])) return view.getUint32(at + 20, true);
    at += 46 + nameLength;
  }
}

describe('placeKeptEntries and folderNameClash (#815)', () => {
  test('placeKeptEntries gives the kept entries encodeLila writes, in its order', () => {
    const { document, preserved } = decodeLilaArchive(keptSix());
    const placed = placeKeptEntries(Object.keys(preserved.entries), preserved, { version: 3, slugs: ['front-desk'], survivor: undefined }, new Set<string>());
    const order = [ATTACHMENT, 'maps/m.json', 'notes.md'];
    expect(placed).toEqual(order.map((name) => [name, name]));
    expect(lilaEntryNames(encodeLila(document, preserved)).slice(-order.length)).toEqual(order);
  });

  test('placeKeptEntries moves an unreadable scenario with its process on a fold, and gives way to a written name', () => {
    const from = { slugs: [] };
    expect(placeKeptEntries(['broken.scenario.json'], from, { version: 3, slugs: ['check-in', 'check-out'], survivor: undefined }, new Set<string>())).toEqual([
      ['processes/check-in/broken.scenario.json', 'broken.scenario.json'],
    ]);
    expect(placeKeptEntries(['broken.scenario.json'], from, { version: 1, slugs: [], survivor: undefined }, new Set(['broken.scenario.json']))).toEqual([['broken.unreadable.scenario.json', 'broken.scenario.json']]);
    expect(() =>
      placeKeptEntries(['processes/gone/runs/r.result.json'], { slugs: ['gone', 'kept'] }, { version: 3, slugs: ['kept'], survivor: undefined }, new Set<string>()),
    ).toThrow(/the process "gone" is no longer in the project/);
  });

  test('folderNameClash: none for no name or one name; the first pair, as found, among three', () => {
    expect(folderNameClash([])).toBeNull();
    expect(folderNameClash(['maps/a.json'])).toBeNull();
    expect(folderNameClash(['maps/a.json', 'maps/b.json'])).toBeNull();
    expect(folderNameClash(['lila-project.json', 'maps/b.json', 'Lila-Project.json'])).toEqual(['lila-project.json', 'Lila-Project.json']);
    expect(folderNameClash(['maps/Map-A.json', 'maps/map-a.json', 'x'])).toEqual(['maps/Map-A.json', 'maps/map-a.json']);
    expect(folderNameClash(['maps/café.json', 'maps/café.json'])).toEqual(['maps/café.json', 'maps/café.json']);
    // Whole paths: the same file name in two folders is no clash.
    expect(folderNameClash(['a/x.json', 'b/x.json'])).toBeNull();
    expect(folderNameClash(['maps/Stra\u00dfe.json', 'maps/STRASSE.json'])).toEqual(['maps/Stra\u00dfe.json', 'maps/STRASSE.json']);
    expect(folderNameClash(['zz', 'ZZ/b.json'])).toEqual(['zz', 'ZZ/b.json']);
    expect(folderNameClash(['maps/A/b.json', 'maps/a'])).toEqual(['maps/A/b.json', 'maps/a']);
    expect(folderNameClash(['maps/./q.json', 'maps//q.json'])).toEqual(['maps/./q.json', 'maps//q.json']);
    expect(folderNameClash(['maps/a.json', 'maps/a.json.bak', 'maps/ab/c'])).toBeNull();
  });
});

describe('folderNameClash, made linear, finds the same pair as before (#1079)', () => {
  /** `folderNameClash` as it was, building every folder of every name: the reference. */
  function byPrefixes(names: readonly string[]): readonly [string, string] | null {
    const files = new Map<string, string>();
    const folders = new Map<string, string>();
    for (const name of names) {
      const key = folderNameKey(name);
      const clash = files.get(key) ?? folders.get(key);
      if (clash !== undefined) return [clash, name];
      const segments = key.split('/');
      for (let i = 1; i < segments.length; i++) {
        const folder = segments.slice(0, i).join('/');
        const file = files.get(folder);
        if (file !== undefined) return [file, name];
        if (!folders.has(folder)) folders.set(folder, name);
      }
      files.set(key, name);
    }
    return null;
  }

  test('on random lists: case, Unicode forms, dots and spaces, files against folders, shared prefixes', () => {
    // A fixed linear congruential generator: the same lists on every run.
    let seed = 1079;
    const below = (n: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const few = ['a', 'A', 'b', '/', '/', '.', ' ', '\u00e9', 'e\u0301', '\u00df', 'SS'];
    const all = [...few, '..', './', '//', '\u017f', '\u03c2', '\u03a3', '\ufb01', 'fi', '\u0131', '\u0130', 'i', '\u212a', 'k', '\0', '\u0001', '-', 'constructor', '__proto__', 'toString'];
    let found = 0;
    for (let i = 0; i < 5_000; i++) {
      const atoms = i % 2 === 0 ? few : all;
      const prefix = i % 4 === 0 ? 'p/'.repeat(below(50)) : '';
      const names = Array.from({ length: below(i % 10 === 0 ? 60 : 8) }, () => prefix + Array.from({ length: below(10) }, () => atoms[below(atoms.length)]).join(''));
      const expected = byPrefixes(names);
      if (expected !== null) found++;
      expect(folderNameClash(names), JSON.stringify(names)).toEqual(expected);
    }
    expect(found).toBeGreaterThan(1_000);
  });

  test('on 60,000 short names, with and without a clash', () => {
    const names = Array.from({ length: 60_000 }, (_, i) => `maps/${i}.json`);
    expect(folderNameClash(names)).toBeNull();
    for (const extra of ['maps/5.JSON', 'maps/5.json/x', 'MAPS']) {
      const list = [...names.slice(0, 30_000), extra, ...names.slice(30_000)];
      expect(folderNameClash(list)).toEqual(byPrefixes(list));
    }
  });

  test('twice the folders costs about twice', () => {
    // Building every folder of these names takes gigabytes and fails; the slack only absorbs a busy machine.
    const time = (folders: number): number => {
      const names = [`${'a/'.repeat(folders)}x`, `${'a/'.repeat(folders)}y`];
      const runs = Array.from({ length: 3 }, () => {
        const start = performance.now();
        expect(folderNameClash(names)).toBeNull();
        return performance.now() - start;
      });
      return Math.min(...runs);
    };
    const half = time(16_000);
    expect(time(32_000)).toBeLessThan(3 * half + 250);
  });
});
