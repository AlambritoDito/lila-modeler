import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, stat, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { strToU8, unzipSync, zipSync } from 'fflate';

import { ARCHIVE_BYTES, decodeLila, decodeLilaArchive, encodeLila, ProjectFormatError, withCatalog } from '../../src/project/index.js';
import type { ProjectDocument } from '../../src/project/index.js';
import {
  createLilaProject,
  isLilaPath,
  isOwnSnapshot,
  openLilaProcess,
  preservedFromFolder,
  ProjectIOError,
  readLilaFile,
  readProjectFolder,
  writeLilaFile,
  writeLilaScenario,
  writeProjectFolder,
} from '../../src/project-fs/index.js';
import { asProjectIOError } from '../../src/project-fs/lilaFile.js';
import { KEPT, keptSix } from '../project/fixtures/kept-six.js';
import { BROKEN, v3Entries, v3Fixture } from '../project/fixtures/lila-v3.js';

/**
 * Carpetas reales con `mkdtemp`, igual que `projectIO.test.ts`: lo que se comprueba aquí es el
 * lado de disco del `.lila` (ADR-027) —el temporal + `rename` y la traducción de errores de
 * formato a `ProjectIOError`—, no el formato en sí, que tiene sus propias pruebas en el motor.
 */
const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';

function documento(overrides: Partial<ProjectDocument> = {}): ProjectDocument {
  return {
    version: 1,
    id: 'p1',
    name: 'pedido',
    model: { id: 'Process_1', name: 'model.bpmn', xml: XML, revision: 3 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS' } },
    scenarioRevisions: { 'as-is.scenario.json': 2 },
    runs: [],
    ...overrides,
  };
}

async function carpeta(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'lila-file-'));
}

describe('isLilaPath', () => {
  it('acepta la extensión sin importar las mayúsculas y rechaza el resto', () => {
    expect(isLilaPath('/x/pedido.lila')).toBe(true);
    expect(isLilaPath('/x/PEDIDO.LILA')).toBe(true);
    expect(isLilaPath('/x/model.bpmn')).toBe(false);
    expect(isLilaPath('/x/pedido.lila.json')).toBe(false);
  });
});

describe('writeLilaFile / readLilaFile', () => {
  it('escribe y vuelve a leer el proyecto entero', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    await writeLilaFile(file, documento());

    const { document, problems, loose } = await readLilaFile(file);
    expect(document).toEqual(documento());
    expect(problems).toEqual([]);
    // Un `.lila` es un proyecto por construcción: nunca un diagrama suelto.
    expect(loose).toBe(false);
  });

  it('no deja temporales detrás', async () => {
    const dir = await carpeta();
    await writeLilaFile(join(dir, 'pedido.lila'), documento());
    expect(await readdir(dir)).toEqual(['pedido.lila']);
  });

  it('sobrescribe sin dejar el archivo anterior a medias', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    await writeLilaFile(file, documento());
    await writeLilaFile(file, documento({ name: 'pedido v2', model: { id: 'Process_1', name: 'model.bpmn', xml: XML, revision: 4 } }));

    const { document } = await readLilaFile(file);
    expect(document.name).toBe('pedido v2');
    expect(document.model.revision).toBe(4);
  });

  it('un archivo que no es un zip falla como error de proyecto, con código y mensaje en español', async () => {
    const file = join(await carpeta(), 'roto.lila');
    await writeFile(file, 'esto no es un zip', 'utf8');

    await expect(readLilaFile(file)).rejects.toThrow(ProjectIOError);
    // El código viene de un mapa explícito, no de recortarle el prefijo al del motor (hallazgo 6
    // del QA a #323), y el mensaje es propio: el del motor está en inglés.
    await expect(readLilaFile(file)).rejects.toMatchObject({
      code: 'E-ZIP',
      message: 'El archivo no es un .lila legible (no se pudo descomprimir).',
    });
  });

  it('un documento inválido al escribir también sale traducido', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    const roto = { ...documento(), runs: [{ id: 'r1' }] } as unknown as ProjectDocument;
    await expect(writeLilaFile(file, roto)).rejects.toMatchObject({ code: 'E-CORRIDA' });
  });

  it('un archivo que no existe se distingue de uno ilegible', async () => {
    const file = join(await carpeta(), 'ausente.lila');
    await expect(readLilaFile(file)).rejects.toMatchObject({ code: 'E-SIN-MODELO' });
  });

  it('un zip sin manifiesto no se abre como proyecto', async () => {
    const file = join(await carpeta(), 'ajeno.lila');
    const bytes = encodeLila(documento());
    // Se reusa un `.lila` válido y se le quita el manifiesto por el camino más corto: escribir el
    // zip de otro contenido cualquiera bastaría, pero así el resto de la estructura sigue siendo
    // la real y lo único distinto es lo que la prueba dice.
    const { unzipSync, zipSync } = await import('fflate');
    const entries = unzipSync(bytes);
    delete entries['lila-project.json'];
    await writeFile(file, zipSync(entries));

    await expect(readLilaFile(file)).rejects.toMatchObject({ code: 'E-NO-MANIFEST' });
  });

  it('el archivo escrito es un zip de verdad (empieza por PK)', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    await writeLilaFile(file, documento());
    expect((await readFile(file)).subarray(0, 2).toString('latin1')).toBe('PK');
  });
});

/**
 * Las mismas guardias que `writeProjectFolder` aplica a la carpeta (hallazgo 3 del QA a #323):
 * el contenedor cambia, el contrato del puente no. Se prueban con archivos reales porque lo que
 * distingue "lo tocó otro" de "lo escribí yo" es el `stat` del archivo, no un mock.
 */
describe('writeLilaFile: guardias de "Guardar como" y de cambio externo', () => {
  it('«Guardar como» sobre el .lila de OTRO proyecto se rechaza con E-CARPETA-OCUPADA', async () => {
    const file = join(await carpeta(), 'ajeno.lila');
    await writeLilaFile(file, documento({ id: 'otro-proyecto' }));

    await expect(writeLilaFile(file, documento({ id: 'p1' }), { saveAs: true })).rejects.toMatchObject({
      code: 'E-CARPETA-OCUPADA',
    });
    // Y no lo tocó: el archivo sigue siendo el del otro proyecto.
    expect((await readLilaFile(file)).document.id).toBe('otro-proyecto');
  });

  it('«Guardar como» sobre el .lila del MISMO proyecto, o sobre un archivo que no existe, pasa', async () => {
    const dir = await carpeta();
    const nuevo = join(dir, 'nuevo.lila');
    await writeLilaFile(nuevo, documento(), { saveAs: true });
    expect((await readLilaFile(nuevo)).document.id).toBe('p1');

    await writeLilaFile(nuevo, documento({ name: 'pedido v2' }), { saveAs: true });
    expect((await readLilaFile(nuevo)).document.name).toBe('pedido v2');
  });

  it('un cambio externo desde la última lectura se rechaza, y con overwrite se acepta', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    await writeLilaFile(file, documento());
    await readLilaFile(file);

    // Otro proceso reescribe el archivo: distinto tamaño y distinta mtime. Un `.lila` legible: sobre
    // uno ilegible, un guardado en el sitio se rechaza aunque lleve `overwrite` (RM-04 § 10.1, #814).
    await writeFile(file, encodeLila(documento({ name: 'tocado por fuera' })));
    await utimes(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));

    await expect(writeLilaFile(file, documento({ name: 'pedido v2' }))).rejects.toMatchObject({
      code: 'E-CAMBIO-EXTERNO',
    });
    await writeLilaFile(file, documento({ name: 'pedido v2' }), { overwrite: true });
    expect((await readLilaFile(file)).document.name).toBe('pedido v2');
  });

  it('guardados propios consecutivos no disparan nada', async () => {
    const file = join(await carpeta(), 'pedido.lila');
    await writeLilaFile(file, documento());
    await writeLilaFile(file, documento({ name: 'v2' }));
    await writeLilaFile(file, documento({ name: 'v3' }));
    expect((await readLilaFile(file)).document.name).toBe('v3');
  });
});

describe('isOwnSnapshot (#539)', () => {
  it('tells this process\'s own write from a later one by someone else, without updating the snapshot', async () => {
    const dir = await carpeta();
    const file = join(dir, 'pedido.lila');
    expect(await isOwnSnapshot(file)).toBe(true); // Never seen and absent: nothing to report.
    await writeLilaFile(file, documento());
    expect(await isOwnSnapshot(file)).toBe(true);
    await writeFile(file, encodeLila(documento({ name: 'de un agente' })));
    await utimes(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    expect(await isOwnSnapshot(file)).toBe(false);
    expect(await isOwnSnapshot(file)).toBe(false); // Still foreign: asking does not remember it.
    await expect(writeLilaFile(file, documento())).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await readLilaFile(file);
    expect(await isOwnSnapshot(file)).toBe(true);
  });

  it('a file this process never saw that exists is not its own', async () => {
    const file = join(await carpeta(), 'nuevo.lila');
    await writeFile(file, encodeLila(documento()));
    expect(await isOwnSnapshot(file)).toBe(false);
  });
});

describe('version 3 and the entries kept beside the document (#92, RM-01 § 1.4, § 8)', () => {
  /** Every entry of `bytes`, as text, minus the ones named. */
  function untouched(bytes: Uint8Array, except: (name: string) => boolean): Record<string, string> {
    return Object.fromEntries(
      Object.entries(unzipSync(bytes))
        .filter(([name]) => !except(name))
        .map(([name, data]) => [name, Buffer.from(data).toString('base64')]),
    );
  }

  it('a save carries the entries of the archive it overwrites, byte for byte', async () => {
    const file = join(await carpeta(), 'hotel.lila');
    const fixture = v3Fixture({ notes: true });
    await writeFile(file, fixture);
    const { document } = await readLilaFile(file);
    // The document alone does not hold them; `writeLilaFile` takes them from the file, in the lock.
    await writeLilaFile(file, document);
    expect(Buffer.from(await readFile(file)).equals(Buffer.from(fixture))).toBe(true);
  });

  it('an agent write (a scenario) keeps the catalog, the broken object, maps/ and notes.md untouched', async () => {
    const file = join(await carpeta(), 'hotel.lila');
    const fixture = v3Fixture({ notes: true });
    await writeFile(file, fixture);
    const input = await openLilaProcess(file, { process: 'billing' });
    await writeLilaScenario(input, 'to-be', { version: 1, name: 'TO-BE', extends: 'as-is.scenario.json' });
    const after = new Uint8Array(await readFile(file));
    const touched = (name: string): boolean => name === 'lila-project.json' || name.startsWith('processes/billing/');
    expect(untouched(after, touched)).toEqual(untouched(fixture, touched));
    expect(Object.keys(unzipSync(after))).toEqual(
      expect.arrayContaining([`catalog/role/${BROKEN}.json`, 'maps/x.json', 'notes.md', 'processes/billing/to-be.scenario.json']),
    );
    const manifest = JSON.parse(Buffer.from(unzipSync(after)['lila-project.json']!).toString('utf8')) as { version: number };
    expect(manifest.version).toBe(3);
    expect(v3Entries({ notes: true }).length + 1).toBe(Object.keys(unzipSync(after)).length);
  });

  it('a «Save as» over the same project\'s archive is in place: it keeps that archive\'s entries (RM-04 § 9.1, #814)', async () => {
    const file = join(await carpeta(), 'hotel.lila');
    await writeFile(file, v3Fixture({ notes: true }));
    const { document } = await readLilaFile(file);
    await writeLilaFile(file, document, { saveAs: true, overwrite: true });
    const names = Object.keys(unzipSync(new Uint8Array(await readFile(file))));
    expect(names).toContain('notes.md');
    expect(names).toContain('catalog/role/role-7k2m9q4x1pzd.json');
  });

  it('a file of another project lends nothing; `preserved: null` writes none', async () => {
    const file = join(await carpeta(), 'hotel.lila');
    await writeFile(file, v3Fixture({ notes: true }));
    const other = withCatalog(documento(), [{ type: 'role', id: 'rol-1', name: 'Cashier', revision: 1 }]);
    await writeLilaFile(file, other, { overwrite: true });
    expect(Object.keys(unzipSync(new Uint8Array(await readFile(file))))).not.toContain('notes.md');
    await writeFile(file, v3Fixture({ notes: true }));
    const { document } = await readLilaFile(file);
    await writeLilaFile(file, document, { overwrite: true, preserved: null });
    expect(Object.keys(unzipSync(new Uint8Array(await readFile(file))))).not.toContain('notes.md');
  });

  it('a version 3 project is written to a folder as version 3 (#671; the folder adapter is tested in projectIO.v3.test.ts)', async () => {
    const dir = await carpeta();
    const v3 = decodeLila(v3Fixture());
    await writeProjectFolder(dir, v3);
    expect((await readdir(dir)).sort()).toEqual(['catalog', 'lila-project.json', 'processes']);
    expect(JSON.parse(await readFile(join(dir, 'lila-project.json'), 'utf8')).version).toBe(3);
  });
});

/**
 * #814 (RM-04 § 9.1, § 10.1; #769 §§ 2–3), with the reviewer's six-entry archive: a save over the
 * same project's archive keeps its entries whatever `saveAs` says, an archive past the limits is
 * neither written nor read, and a save in place over an archive that cannot be read is refused.
 */
describe('kept entries over the same archive, and the archive limits (#814)', () => {
  const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const entriesOf = async (file: string): Promise<Record<string, Uint8Array>> => unzipSync(new Uint8Array(await readFile(file)));
  const keptHashes = (entries: Record<string, Uint8Array>, names: readonly string[] = KEPT): Record<string, string | null> =>
    Object.fromEntries(names.map((name) => [name, Object.hasOwn(entries, name) ? sha(entries[name]!) : null]));
  const source = (): Record<string, Uint8Array> => unzipSync(keptSix());

  async function six(name = 'a.lila', bytes: Uint8Array = keptSix()): Promise<string> {
    const file = join(await carpeta(), name);
    await writeFile(file, bytes);
    return file;
  }

  /** A document no read of this process has seen: what a restored `recovery.lila` holds (#769 § 2). */
  const restored = (): ProjectDocument => decodeLila(encodeLila(decodeLila(keptSix())));

  it('D2: readLilaFile, then a «Save as» over the same file keeps all six entries, the kept ones byte for byte', async () => {
    const file = await six();
    const { document } = await readLilaFile(file);
    await writeLilaFile(file, document, { saveAs: true });
    const after = await entriesOf(file);
    expect(Object.keys(after).sort()).toEqual(Object.keys(source()).sort());
    expect(keptHashes(after)).toEqual(keptHashes(source()));
  });

  it('d2restart: a document this process never read the file for keeps them, with and without overwrite', async () => {
    for (const options of [{ saveAs: true }, { saveAs: true, overwrite: true }]) {
      const file = await six();
      await writeLilaFile(file, restored(), options);
      const after = await entriesOf(file);
      expect(Object.keys(after), JSON.stringify(options)).toHaveLength(6);
      expect(keptHashes(after)).toEqual(keptHashes(source()));
    }
  });

  it('control: another project\'s archive is still refused on «Save as»; `preserved: null` still drops them', async () => {
    const other = await six('b.lila', encodeLila(documento()));
    await expect(writeLilaFile(other, restored(), { saveAs: true })).rejects.toMatchObject({ code: 'E-CARPETA-OCUPADA' });
    const file = await six();
    await writeLilaFile(file, restored(), { saveAs: true, overwrite: true, preserved: null });
    expect(keptHashes(await entriesOf(file))).toEqual({ [KEPT[0]]: null, 'notes.md': null, 'maps/m.json': null });
  });

  it('ids (#762): kept entries named constructor, maps/constructor.json and maps/__proto__.json survive the D2 path', async () => {
    const names = ['constructor', 'maps/constructor.json', 'maps/__proto__.json'];
    const bytes = keptSix({ extra: { constructor: 'c', 'maps/constructor.json': '{"a":1}', 'maps/__proto__.json': '{"b":2}' } });
    const file = await six('ids.lila', bytes);
    const { document } = await readLilaFile(file);
    await writeLilaFile(file, document, { saveAs: true });
    const before = unzipSync(bytes);
    const after = await entriesOf(file);
    expect(keptHashes(after, [...KEPT, ...names])).toEqual(keptHashes(before, [...KEPT, ...names]));
    expect(Object.values(keptHashes(after, names)).every((hash) => hash !== null)).toBe(true);
  });

  it('a refused encode leaves the destination untouched and no temporary file; the error is E-LIMITE-ARCHIVO', async () => {
    const file = await six();
    const { document, preserved } = await readLilaFile(file);
    const before = { sha: sha(new Uint8Array(await readFile(file))), mtime: (await stat(file)).mtimeMs };
    // A stored entry that declares its length without holding it: the limit is checked before any byte is copied.
    const huge = { length: ARCHIVE_BYTES } as Uint8Array;
    const tooLarge = { ...preserved, entries: { ...preserved.entries, 'attachments/huge.pdf': huge } };
    await expect(writeLilaFile(file, document, { preserved: tooLarge })).rejects.toMatchObject({ code: 'E-LIMITE-ARCHIVO' });
    expect(sha(new Uint8Array(await readFile(file)))).toBe(before.sha);
    expect((await stat(file)).mtimeMs).toBe(before.mtime);
    expect((await readdir(join(file, '..'))).filter((name) => name.includes('.tmp-'))).toEqual([]);
  });

  it('read limit: a sparse file of 2 GiB is refused from its size; one byte less reaches the ZIP reader', async () => {
    const file = await six('sparse.lila', new Uint8Array());
    await truncate(file, ARCHIVE_BYTES);
    await expect(readLilaFile(file)).rejects.toMatchObject({ code: 'E-LIMITE-ARCHIVO' });
    await truncate(file, ARCHIVE_BYTES - 1);
    await expect(readLilaFile(file)).rejects.toMatchObject({ code: 'E-ZIP' });
  }, 60_000);

  it('a save in place over an archive that cannot be read is refused and leaves it as it was', async () => {
    const original = keptSix();
    const cases = [
      { name: 'sparse.lila', bytes: new Uint8Array(), size: ARCHIVE_BYTES, code: 'E-LIMITE-ARCHIVO' },
      { name: 'garbage.lila', bytes: strToU8('not a zip at all'), size: 16, code: 'E-ZIP' },
      { name: 'truncated.lila', bytes: original.subarray(0, original.length - 30), size: original.length - 30, code: 'E-ZIP' },
    ];
    for (const { name, bytes, size, code } of cases) {
      const file = await six(name, bytes);
      if (name === 'sparse.lila') await truncate(file, ARCHIVE_BYTES);
      for (const options of [{}, { overwrite: true }]) {
        await expect(writeLilaFile(file, restored(), options), `${name} ${JSON.stringify(options)}`).rejects.toMatchObject({ code });
        expect((await stat(file)).size).toBe(size);
      }
    }
  });

  it('a «Save as» onto a destination that cannot be read replaces it', async () => {
    const file = await six('g.lila', strToU8('not a zip at all'));
    const document = restored();
    await writeLilaFile(file, document, { saveAs: true, overwrite: true });
    expect(decodeLila(new Uint8Array(await readFile(file)))).toEqual(decodeLila(encodeLila(document)));
  });

  it('a missing destination is still "no project there": the first save writes it', async () => {
    const file = join(await carpeta(), 'new.lila');
    await writeLilaFile(file, documento());
    expect((await readLilaFile(file)).document.name).toBe('pedido');
  });

  it('desktop wording: the two new codes are E-LIMITE-ARCHIVO and E-NOMBRE-DUPLICADO, in Spanish', () => {
    const asIO = (code: 'LILA-ARCHIVE-LIMIT' | 'LILA-NAME-CLASH'): ProjectIOError => {
      try {
        asProjectIOError(new ProjectFormatError(code, 'english'));
      } catch (error) {
        return error as ProjectIOError;
      }
      throw new Error('not thrown');
    };
    expect(asIO('LILA-ARCHIVE-LIMIT')).toMatchObject({
      code: 'E-LIMITE-ARCHIVO',
      message: expect.stringMatching(/^Este proyecto sería demasiado grande para un archivo \.lila \(2 GiB y 65 535 entradas como máximo\); no se escribió nada\. Guardarlo como carpeta no tiene ese límite\.$/),
    });
    expect(asIO('LILA-NAME-CLASH')).toMatchObject({ code: 'E-NOMBRE-DUPLICADO', message: expect.stringMatching(/^La copia a la carpeta no se escribió/) });
  });

  it('a name clash keeps the engine text, which names the two entries (#815)', () => {
    const text = 'the copy to a folder was not written: "maps/Map-A.json" and "maps/map-a.json" would be the same file';
    expect(() => asProjectIOError(new ProjectFormatError('LILA-NAME-CLASH', text))).toThrow(
      expect.objectContaining({ code: 'E-NOMBRE-DUPLICADO', message: expect.stringMatching(new RegExp(`\\. ${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)) }),
    );
    expect(() => asProjectIOError(new ProjectFormatError('LILA-ARCHIVE-LIMIT', 'english'))).toThrow(expect.objectContaining({ message: expect.not.stringContaining('english') }));
  });

  it('decodes what the six-entry fixture holds (sanity)', () => {
    expect(Object.keys(decodeLilaArchive(keptSix()).preserved.entries).sort()).toEqual([...KEPT].sort());
  });
});

describe('folder → .lila (#816, RM-04 § 9.1)', () => {
  it('carries the kept entries of the folder, the attachment stored, and leaves notes.md behind', async () => {
    const dir = await carpeta();
    const pdf = strToU8('%PDF-1.4 qa synthetic\n');
    const att = `attachments/${createHash('sha256').update(pdf).digest('hex')}.pdf`;
    const files: Record<string, Uint8Array> = {
      'lila-project.json': strToU8(`${JSON.stringify({ version: 3, id: 'qa-project', name: 'Hotel', processes: [{ id: 'process-4k9w2m7q1z8c', slug: 'front-desk', name: 'Front desk', model: { id: 'Process_1', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }] }, null, 2)}\n`),
      'processes/front-desk/model.bpmn': strToU8(XML),
      [att]: pdf,
      'maps/m.json': strToU8('{}'),
      'notes.md': strToU8('kept note'),
    };
    const src = join(dir, 'src');
    for (const [name, bytes] of Object.entries(files)) {
      await mkdir(join(src, name, '..'), { recursive: true });
      await writeFile(join(src, name), bytes);
    }
    const { document, kept } = await readProjectFolder(src);
    const out = join(dir, 'copy.lila');
    await writeLilaFile(out, document, { saveAs: true, preserved: await preservedFromFolder(src, kept, document) });
    const bytes = new Uint8Array(await readFile(out));
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual([att, 'lila-project.json', 'maps/m.json', 'processes/front-desk/model.bpmn']);
    expect(Buffer.from(entries[att]!).equals(Buffer.from(pdf))).toBe(true);
    expect(Buffer.from(entries['maps/m.json']!).equals(Buffer.from('{}'))).toBe(true);
    // The attachment's local header: compression method 0 (stored), as `encodeLila` stores attachments.
    const at = Buffer.from(bytes).indexOf(Buffer.from(att)) - 30;
    expect(new DataView(bytes.buffer).getUint32(at, true)).toBe(0x04034b50);
    expect(new DataView(bytes.buffer).getUint16(at + 8, true)).toBe(0);
  });
});

describe('a .lila of a version this build cannot read is never replaced (#1056)', () => {
  const manifest = (version: unknown): Uint8Array =>
    strToU8(JSON.stringify({ version, id: 'p1', name: 'pedido', model: { id: 'Process_1', name: 'model.bpmn', revision: 1 } }));
  /** Stored, so a byte of an entry can be changed in place. */
  const zip = (entries: Record<string, Uint8Array>): Uint8Array => zipSync(entries, { level: 0 });
  const newer = (version: unknown = 4, extra: Record<string, Uint8Array> = {}): Uint8Array =>
    zip({ 'lila-project.json': manifest(version), 'model.bpmn': strToU8(XML), ...extra });
  /** `bytes` with the first `from` in it turned into `to`, of the same length. */
  const patch = (bytes: Uint8Array, from: string, to: string): Uint8Array => {
    const out = Buffer.from(bytes);
    out.write(to, out.indexOf(from));
    return new Uint8Array(out);
  };
  /** `bytes` with the compression method of the central record of `notes.txt` set to 93. */
  const otherMethod = (bytes: Uint8Array): Uint8Array => {
    const out = Buffer.from(bytes);
    out.writeUInt16LE(93, out.lastIndexOf('notes.txt') - 46 + 10);
    return new Uint8Array(out);
  };
  const notes = { 'notes.txt': strToU8('keep me') };

  /** `bytes` with every `from` turned into `to`: the only way to two entries of the same name. */
  const patchAll = (bytes: Uint8Array, from: string, to: string): Uint8Array =>
    new Uint8Array(Buffer.from(Buffer.from(bytes).toString('latin1').replaceAll(from, to), 'latin1'));

  const newerArchives: readonly (readonly [string, Uint8Array])[] = [
    ['version 4', newer()],
    ['version 0', newer(0)],
    ['version 2.5', newer(2.5)],
    ['the manifest after another entry', zip({ 'model.bpmn': strToU8(XML), 'lila-project.json': manifest(4) })],
    [
      'a second manifest after one this build reads',
      patchAll(zip({ 'lila-project.json': manifest(1), 'lila-project.jsoN': manifest(4) }), '.jsoN', '.json'),
    ],
    [
      'a large manifest that compresses about a thousand times',
      zipSync({ 'lila-project.json': strToU8(`{"version":4${' '.repeat(8_000_000)}}`) }, { level: 9 }),
    ],
    ['no model.bpmn', zip({ 'lila-project.json': manifest(4) })],
    ['an entry path this build refuses', newer(4, { '../out': strToU8('x') })],
    ['another entry with a wrong CRC-32', patch(newer(4, notes), 'keep me', 'KEEP me')],
    ['a compression method this build does not know', otherMethod(newer(4, notes))],
    ['another name in a local header', patch(newer(4, notes), 'notes.txt', 'NOTES.txt')],
  ];
  const writes = [
    ['Save As', { saveAs: true }],
    ['Save As, overwrite', { saveAs: true, overwrite: true }],
    ['a save in place', {}],
    ['a write that keeps nothing', { overwrite: true, preserved: null }],
  ] as const;

  it.each(newerArchives)('%s: every write is refused and the file is left as it was', async (_name, bytes) => {
    const dir = await carpeta();
    const file = join(dir, 'newer.lila');
    await writeFile(file, bytes);
    for (const [, options] of writes) {
      for (const id of ['p1', 'other']) {
        await expect(writeLilaFile(file, documento({ id }), options)).rejects.toMatchObject({ code: 'E-MANIFEST', file: 'newer.lila' });
      }
    }
    expect(new Uint8Array(await readFile(file))).toEqual(bytes);
    expect(await readdir(dir)).toEqual(['newer.lila']);
  });

  const unreadable: readonly (readonly [string, Uint8Array])[] = [
    ['not a ZIP', strToU8('not a zip')],
    ['empty', new Uint8Array()],
    ['truncated', newer().slice(0, -30)],
    ['a manifest that does not match its CRC-32', patch(newer(), '"version":4', '"version":5')],
    ['a manifest that is not JSON', zip({ 'lila-project.json': strToU8('{'), 'model.bpmn': strToU8(XML) })],
    ['a version that is not a number', newer('4')],
    [
      'a manifest over the JSON bounds (#1080), which is not parsed',
      zipSync({ 'lila-project.json': strToU8(`{"version":4,"x":[${'1,'.repeat(2_100_000)}1]}`) }),
    ],
  ];
  it.each(unreadable)('%s: «Save as» replaces it, as before', async (_name, bytes) => {
    const file = join(await carpeta(), 'old.lila');
    await writeFile(file, bytes);
    await writeLilaFile(file, documento(), { saveAs: true });
    expect((await readLilaFile(file)).document.id).toBe('p1');
  });

  it('create_project with overwrite says it in the caller\'s language and writes nothing', async () => {
    const file = join(await carpeta(), 'newer.lila');
    const bytes = newer(); // built once: a ZIP carries the time it was made (#1375)
    await writeFile(file, bytes);
    const request = {
      path: file,
      name: 'P',
      bpmn: await readFile(new URL('../../../../examples/pedido/model.bpmn', import.meta.url), 'utf8'),
      overwrite: true,
    };
    await expect(createLilaProject(request)).rejects.toThrow(/^E-MANIFEST: nothing was written: .*newer\.lila declares format version 4.*Choose another name/);
    await expect(createLilaProject({ ...request, locale: 'es' })).rejects.toThrow(/^E-MANIFEST: no se escribió nada: .*declara la versión de formato 4.*Elige otro nombre/);
    expect(new Uint8Array(await readFile(file))).toEqual(bytes);
  });
});
