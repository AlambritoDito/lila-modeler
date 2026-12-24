/**
 * Tests de `projectIO.ts` con carpetas temporales reales (`mkdtemp`) — sin Electron, tal como
 * permite que sea puro. Una de las carpetas lleva espacios y tilde a propósito (OP-08, "rutas con
 * espacios/tildes" del ticket).
 */
import { appendFile, chmod, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import {
  hasProjectModel,
  isRecordableProject,
  keptFromFolder,
  keptFromPreserved,
  listKeptEntries,
  preservedFromFolder,
  ProjectIOError,
  readKeptEntry,
  readLilaFile,
  readProjectFolder,
  writeLilaFile,
  writeProjectFolder,
  type FolderKept,
  type WriteProjectFsImpl,
} from '../../src/project-fs/index.js';
import { catalogObjectText, encodeLila, processesOf, ProjectFormatError, serializeMap, updateCatalogObject, withMaps, withProcesses } from '../../src/project/index.js';
import type { ProjectDocument, StoredRun } from '../../src/project/index.js';
import { hotelLila } from '../project/fixtures/catalog-hotel.js';
import { hotelRepository } from '../project/fixtures/hotel.js';
import { KEPT, keptSixEntries } from '../project/fixtures/kept-six.js';
import { BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, HOTEL_MAP, HOTEL_MAP_ENTRY, hotelWithMaps } from '../project/fixtures/maps-hotel.js';

// The #816 tests watch which files are read whole, and swap a file right before it is opened; both
// still do their work.
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readFile: vi.fn(fs.readFile), open: vi.fn(fs.open) };
});

/** Ejecuta `fn`, espera que rechace, y devuelve el error capturado (o falla la prueba si no rechaza). */
async function captureError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('se esperaba que la promesa rechazara.');
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-projectIO-Prueba canción-'));
});

afterEach(async () => {
  // La carpeta de permisos-insuficientes queda en 0o500; hay que devolverle escritura antes de
  // poder borrarla, o `rm` falla con el mismo EACCES que estamos probando.
  await chmod(dir, 0o700).catch(() => {});
  await rm(dir, { recursive: true, force: true });
});

const XML_MINIMO = '<?xml version="1.0"?><definitions xmlns="http://example.org"/>';

function documentoBase(overrides: Partial<ProjectDocument> = {}): ProjectDocument {
  return {
    version: 1,
    id: 'proyecto-1',
    name: 'Pedido',
    model: { id: 'Process_1', name: 'Pedido', xml: XML_MINIMO, revision: 3 },
    scenarios: {
      'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn', run: { start: '2026-01-01T00:00:00-06:00' } },
    },
    scenarioRevisions: { 'as-is.scenario.json': 1 },
    runs: [],
    ...overrides,
  };
}


/** `maps/m.json` of the fixtures holds `{}`, which is not a map (#775): it is explained and kept. */
const NOT_A_MAP = { file: 'maps/m.json', message: '"formatVersion" must be a positive integer. Not loaded; kept as is.' };
/** The `WriteReport` of a save that had nothing to say about attachments. */
const NO_ATTACHMENTS = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [], attachmentsDamaged: [] };

describe('readProjectFolder / writeProjectFolder — ida y vuelta', () => {
  it('escribe y relee un documento completo, incluida una corrida', async () => {
    const run: StoredRun = {
      id: 'run-1',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: { total: 42 } },
      inputs: { modelRevision: 3, scenarioRevision: 1, xml: XML_MINIMO, scenario: { version: 1 } },
    };
    const doc = documentoBase({ runs: [run] });

    await writeProjectFolder(dir, doc);
    const { document, problems } = await readProjectFolder(dir);

    expect(problems).toEqual([]);
    expect(document.id).toBe('proyecto-1');
    expect(document.name).toBe('Pedido');
    expect(document.model).toEqual({ id: 'Process_1', name: 'Pedido', xml: XML_MINIMO, revision: 3 });
    expect(document.scenarios).toEqual(doc.scenarios);
    expect(document.scenarioRevisions).toEqual(doc.scenarioRevisions);
    expect(document.runs).toEqual([run]);
  });

  it('conserva "extends" literal, sin resolverlo ni reescribirlo', async () => {
    const doc = documentoBase({
      scenarios: {
        'as-is.scenario.json': { version: 1, name: 'AS-IS' },
        'to-be.scenario.json': { version: 1, name: 'TO-BE', extends: 'as-is.scenario.json', resources: { cajero: { capacity: 3 } } },
      },
    });

    await writeProjectFolder(dir, doc);
    const { document } = await readProjectFolder(dir);

    expect(document.scenarios['to-be.scenario.json']).toEqual(doc.scenarios['to-be.scenario.json']);
    expect((document.scenarios['to-be.scenario.json'] as { extends: string }).extends).toBe('as-is.scenario.json');
  });

  it('funciona en una ruta con espacios y tilde', async () => {
    expect(dir).toContain('canción');
    const doc = documentoBase();
    await writeProjectFolder(dir, doc);
    const { document } = await readProjectFolder(dir);
    expect(document.name).toBe('Pedido');
  });
});

describe('readProjectFolder — tolerancia', () => {
  it('falta model.bpmn: E-SIN-MODELO', async () => {
    const error = await captureError(() => readProjectFolder(dir));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-SIN-MODELO');
  });

  it('a folder without lila-project.json is named after the folder, but its model is model.bpmn (#556)', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'as-is.scenario.json'), JSON.stringify({ version: 1, name: 'AS-IS', model: 'model.bpmn' }), 'utf8');

    const { document, loose } = await readProjectFolder(dir);

    expect(loose).toBe(false);
    expect(document.name).toBe(dir.split('/').at(-1));
    // What the scenario's `model` names, so Run does not refuse the folder's own scenarios.
    expect(document.model.name).toBe('model.bpmn');
    expect(document.scenarios['as-is.scenario.json']?.['model']).toBe(document.model.name);

    // Saving writes that name into the manifest, so reopening keeps it.
    await writeProjectFolder(dir, document);
    expect((await readProjectFolder(dir)).document.model.name).toBe('model.bpmn');
  });

  it('a broken lila-project.json is rebuilt with model.bpmn as the model too (#556)', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'lila-project.json'), '{ roto', 'utf8');

    const { document, problems } = await readProjectFolder(dir);

    expect(problems.map((p) => p.file)).toEqual(['lila-project.json']);
    expect(document.model.name).toBe('model.bpmn');
  });

  it('un .bpmn con otro nombre se abre ESE, no el model.bpmn de al lado (LILA-072)', async () => {
    const otro = '<?xml version="1.0"?><definitions xmlns="http://example.org" id="Ventas"/>';
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'ventas.bpmn'), otro, 'utf8');

    const { document } = await readProjectFolder(dir, 'ventas.bpmn');

    expect(document.model.xml).toBe(otro);
    // El nombre visible es el archivo pulsado, no el del manifiesto reconstruido.
    expect(document.model.name).toBe('ventas.bpmn');
  });

  it('un .bpmn suelto (carpeta que no es proyecto Lila) abre sin escenarios y sin error (LILA-072)', async () => {
    await writeFile(join(dir, 'ventas.bpmn'), XML_MINIMO, 'utf8');

    const { document, problems } = await readProjectFolder(dir, 'ventas.bpmn');

    expect(problems).toEqual([]);
    expect(document.scenarios).toEqual({});
    expect(document.runs).toEqual([]);
    expect(document.model.name).toBe('ventas.bpmn');
    expect(document.model.xml).toBe(XML_MINIMO);
  });

  it('ventas.bpmn dentro de un proyecto abre sin las corridas del proyecto, que son de model.bpmn (#613)', async () => {
    const run: StoredRun = {
      id: 'run-1',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: { total: 42 } },
      // Same revisions as the manifest: `isCurrentRun` would take it as current for ventas.bpmn.
      inputs: { modelRevision: 3, scenarioRevision: 1, xml: XML_MINIMO, scenario: { version: 1 } },
    };
    await writeProjectFolder(dir, documentoBase({ runs: [run] }));
    await writeFile(join(dir, 'ventas.bpmn'), XML_MINIMO, 'utf8');

    const suelto = await readProjectFolder(dir, 'ventas.bpmn');
    expect(suelto.loose).toBe(true);
    expect(suelto.document.runs).toEqual([]);
    // Its scenarios still come along (they may name it, a CLI-style folder), and model.bpmn keeps its runs.
    expect(Object.keys(suelto.document.scenarios)).toEqual(['as-is.scenario.json']);
    expect((await readProjectFolder(dir)).document.runs.map((r) => r.id)).toEqual(['run-1']);
  });

  it('el .bpmn pedido no existe: E-SIN-MODELO nombra ESE archivo', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const error = await captureError(() => readProjectFolder(dir, 'ventas.bpmn'));
    expect((error as ProjectIOError).code).toBe('E-SIN-MODELO');
    expect((error as ProjectIOError).message).toContain('"ventas.bpmn"');
  });

  it('falta lila-project.json: se reconstruye con id nuevo y revisiones 0', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');

    const { document, problems } = await readProjectFolder(dir);

    expect(problems).toEqual([]);
    expect(document.id).toEqual(expect.any(String));
    expect(document.id.length).toBeGreaterThan(0);
    expect(document.model.revision).toBe(0);
    expect(document.scenarioRevisions).toEqual({});
    expect(document.model.xml).toBe(XML_MINIMO);
  });

  it('un *.scenario.json con JSON roto se excluye y queda en problems, sin descartar el proyecto', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'as-is.scenario.json'), '{ "version": 1,', 'utf8');
    await writeFile(join(dir, 'ok.scenario.json'), JSON.stringify({ version: 1 }), 'utf8');

    const { document, problems } = await readProjectFolder(dir);

    expect(document.scenarios).toEqual({ 'ok.scenario.json': { version: 1 } });
    expect(problems).toEqual([{ file: 'as-is.scenario.json', message: expect.any(String) }]);
  });

  it('un *.scenario.json que no es un objeto (array) también se excluye y queda en problems', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'raro.scenario.json'), '[1, 2, 3]', 'utf8');

    const { document, problems } = await readProjectFolder(dir);

    expect(document.scenarios).toEqual({});
    expect(problems).toEqual([{ file: 'raro.scenario.json', message: expect.any(String) }]);
  });

  it('lila-project.json roto se reconstruye y queda anotado en problems', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(join(dir, 'lila-project.json'), 'esto no es json', 'utf8');

    const { document, problems } = await readProjectFolder(dir);

    expect(document.model.revision).toBe(0);
    expect(problems).toEqual([{ file: 'lila-project.json', message: expect.any(String) }]);
  });
});

describe('writeProjectFolder — corridas duplicadas', () => {
  it('misma corrida con el mismo contenido: no-op, no lanza', async () => {
    const run: StoredRun = {
      id: 'run-1',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: { total: 1 } },
      inputs: { modelRevision: 1, scenarioRevision: 1, xml: XML_MINIMO, scenario: {} },
    };
    const doc = documentoBase({ runs: [run] });
    await writeProjectFolder(dir, doc);
    await expect(writeProjectFolder(dir, doc)).resolves.toEqual(NO_ATTACHMENTS);
  });

  it('misma corrida con otro contenido: E-RUN-DUPLICADO, no se sobrescribe', async () => {
    const run: StoredRun = {
      id: 'run-1',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: { total: 1 } },
      inputs: { modelRevision: 1, scenarioRevision: 1, xml: XML_MINIMO, scenario: {} },
    };
    const doc = documentoBase({ runs: [run] });
    await writeProjectFolder(dir, doc);

    const runDistinto: StoredRun = { ...run, result: { kpis: { total: 999 } } };
    const error = await captureError(() => writeProjectFolder(dir, documentoBase({ runs: [runDistinto] })));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-RUN-DUPLICADO');

    const enDisco = JSON.parse(await readFile(join(dir, 'runs', 'run-1.result.json'), 'utf8')) as StoredRun;
    expect(enDisco.result).toEqual({ kpis: { total: 1 } });
  });
});

describe('writeProjectFolder — fallo de escritura', () => {
  it('carpeta sin permiso de escritura: el archivo previo sigue intacto y no queda .tmp-*', async () => {
    if (process.getuid?.() === 0) return; // root ignora los bits de permiso; nada que probar.

    const doc = documentoBase();
    await writeProjectFolder(dir, doc);
    const previo = await readFile(join(dir, 'model.bpmn'), 'utf8');

    await chmod(dir, 0o500);
    const docNuevo = documentoBase({ model: { ...doc.model, xml: '<cambiado/>' } });
    await expect(writeProjectFolder(dir, docNuevo)).rejects.toThrow();
    await chmod(dir, 0o700);

    const actual = await readFile(join(dir, 'model.bpmn'), 'utf8');
    expect(actual).toBe(previo);

    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
  });
});

describe('symlinks — lectura', () => {
  let fuera: string;

  beforeEach(async () => {
    fuera = await mkdtemp(join(tmpdir(), 'lila-projectIO-fuera-'));
  });

  afterEach(async () => {
    await rm(fuera, { recursive: true, force: true });
  });

  it('un *.scenario.json que es symlink a un archivo externo se excluye y queda en problems', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const secreto = join(fuera, 'secreto.scenario.json');
    await writeFile(secreto, JSON.stringify({ version: 1, robado: true }), 'utf8');
    await symlink(secreto, join(dir, 'enlazado.scenario.json'));

    const { document, problems } = await readProjectFolder(dir);

    expect(document.scenarios).toEqual({});
    expect(problems).toEqual([
      { file: 'enlazado.scenario.json', message: expect.stringContaining('symlink') },
    ]);
  });

  it('la carpeta runs como symlink a fuera se excluye entera y queda en problems', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const runsFuera = join(fuera, 'runs-externas');
    await mkdir(runsFuera, { recursive: true });
    await writeFile(
      join(runsFuera, 'ajeno.result.json'),
      JSON.stringify({ id: 'ajeno', scenarioName: 'x', inputs: {} }),
      'utf8',
    );
    await symlink(runsFuera, join(dir, 'runs'));

    const { document, problems } = await readProjectFolder(dir);

    expect(document.runs).toEqual([]);
    expect(problems).toEqual([{ file: 'runs', message: expect.stringContaining('symlink') }]);
  });

  it('model.bpmn symlink a un archivo externo: E-SYMLINK, no se lee el contenido ajeno (OP-14, issue #71)', async () => {
    const secreto = join(fuera, 'secreto.bpmn');
    await writeFile(secreto, '<?xml version="1.0"?><robado/>', 'utf8');
    await symlink(secreto, join(dir, 'model.bpmn'));

    const error = await captureError(() => readProjectFolder(dir));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-SYMLINK');
  });

  it('lila-project.json symlink a un archivo externo: se excluye, queda en problems, y el manifiesto se reconstruye (OP-14, issue #71)', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const ajeno = join(fuera, 'ajeno-project.json');
    await writeFile(
      ajeno,
      JSON.stringify({ version: 1, id: 'robado', name: 'Robado', model: { id: 'x', name: 'x', revision: 99 } }),
      'utf8',
    );
    await symlink(ajeno, join(dir, 'lila-project.json'));

    const { document, problems } = await readProjectFolder(dir);

    expect(problems).toEqual([{ file: 'lila-project.json', message: expect.stringContaining('symlink') }]);
    // Reconstruido como si faltara: no hereda el `id`/`name`/revisión del archivo ajeno enlazado.
    expect(document.id).not.toBe('robado');
    expect(document.model.revision).toBe(0);
  });
});

describe('symlinks — escritura', () => {
  let fuera: string;

  beforeEach(async () => {
    fuera = await mkdtemp(join(tmpdir(), 'lila-projectIO-fuera-'));
  });

  afterEach(async () => {
    await rm(fuera, { recursive: true, force: true });
  });

  it('un *.scenario.json que es symlink a un archivo externo: escritura rechazada, destino externo intacto', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const externo = join(fuera, 'ajeno.json');
    await writeFile(externo, 'contenido original', 'utf8');
    await symlink(externo, join(dir, 'as-is.scenario.json'));

    const doc = documentoBase();
    const error = await captureError(() => writeProjectFolder(dir, doc));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-SYMLINK');

    expect(await readFile(externo, 'utf8')).toBe('contenido original');
    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
  });

  it('la carpeta runs como symlink a fuera: escritura rechazada, nada se toca', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const runsFuera = join(fuera, 'runs-externas');
    await mkdir(runsFuera, { recursive: true });
    await symlink(runsFuera, join(dir, 'runs'));

    const run: StoredRun = {
      id: 'run-1',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: { total: 1 } },
      inputs: { modelRevision: 1, scenarioRevision: 1, xml: XML_MINIMO, scenario: {} },
    };
    const doc = documentoBase({ runs: [run] });
    const error = await captureError(() => writeProjectFolder(dir, doc));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-SYMLINK');

    expect(await readdir(runsFuera)).toEqual([]);
  });
});

describe('writeProjectFolder — "Guardar como" en carpeta ocupada (E-CARPETA-OCUPADA)', () => {
  it('rechaza si la carpeta ya tiene lila-project.json de otro id', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await writeFile(
      join(dir, 'lila-project.json'),
      JSON.stringify({ version: 1, id: 'otro-proyecto', name: 'Ajeno', model: { id: 'm', name: 'm', revision: 0 }, scenarioRevisions: {} }),
      'utf8',
    );

    const doc = documentoBase({ id: 'proyecto-1' });
    const error = await captureError(() => writeProjectFolder(dir, doc, { saveAs: true }));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-CARPETA-OCUPADA');
  });

  it('rechaza si hay un model.bpmn ajeno sin manifiesto', async () => {
    await writeFile(join(dir, 'model.bpmn'), '<otro-xml/>', 'utf8');

    const doc = documentoBase();
    const error = await captureError(() => writeProjectFolder(dir, doc, { saveAs: true }));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-CARPETA-OCUPADA');
  });

  it('acepta una carpeta vacía con saveAs', async () => {
    const doc = documentoBase();
    await expect(writeProjectFolder(dir, doc, { saveAs: true })).resolves.toEqual(NO_ATTACHMENTS);
  });

  it('acepta una carpeta con el manifiesto del mismo proyecto con saveAs', async () => {
    const doc = documentoBase({ id: 'proyecto-1' });
    await writeProjectFolder(dir, doc);
    await expect(writeProjectFolder(dir, doc, { saveAs: true })).resolves.toEqual(NO_ATTACHMENTS);
  });

  it('sin saveAs, no bloquea guardar sobre una carpeta abierta con un model.bpmn puesto a mano', async () => {
    // Caso legítimo: abrir una carpeta con solo `model.bpmn` (sin manifiesto) y guardar ahí
    // normalmente no debe tratarse como "ocupada" — solo "Guardar como" hace esa comprobación.
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const doc = documentoBase();
    await expect(writeProjectFolder(dir, doc)).resolves.toEqual(NO_ATTACHMENTS);
  });
});

describe('writeProjectFolder — cambios externos (E-CAMBIO-EXTERNO)', () => {
  it('un escenario modificado en disco desde la última lectura: rechaza sin escribir nada, el archivo externo queda intacto', async () => {
    const doc = documentoBase();
    await writeProjectFolder(dir, doc); // primera escritura: registra el snapshot de cada archivo.

    // Alguien más (otro proceso, otra sesión) edita el escenario directamente en disco.
    const editadoExternamente = JSON.stringify({ version: 1, name: 'EDITADO EXTERNAMENTE, más largo que el original' });
    await writeFile(join(dir, 'as-is.scenario.json'), editadoExternamente, 'utf8');

    const docNuevo = documentoBase({ name: 'Pedido v2' });
    const error = await captureError(() => writeProjectFolder(dir, docNuevo));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    expect((error as ProjectIOError).message).toContain('as-is.scenario.json');

    // Nada se tocó: ni el escenario editado externamente, ni el modelo (que sí iba a cambiar).
    expect(await readFile(join(dir, 'as-is.scenario.json'), 'utf8')).toBe(editadoExternamente);
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(XML_MINIMO);
    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
  });

  it('con overwrite:true, escribe encima del cambio externo', async () => {
    const doc = documentoBase();
    await writeProjectFolder(dir, doc);
    await writeFile(join(dir, 'as-is.scenario.json'), JSON.stringify({ version: 1, name: 'EDITADO EXTERNAMENTE' }), 'utf8');

    const docNuevo = documentoBase({ name: 'Pedido v2' });
    await expect(writeProjectFolder(dir, docNuevo, { overwrite: true })).resolves.toEqual(NO_ATTACHMENTS);

    const { document } = await readProjectFolder(dir);
    expect(document.name).toBe('Pedido v2');
    expect(document.scenarios).toEqual(doc.scenarios);
  });

  it('readProjectFolder también registra snapshot: escribir después sin cambios externos funciona', async () => {
    const doc = documentoBase();
    await writeProjectFolder(dir, doc);
    await readProjectFolder(dir); // p.ej. reabrir el proyecto más tarde.
    await expect(writeProjectFolder(dir, documentoBase({ name: 'Pedido v2' }))).resolves.toEqual(NO_ATTACHMENTS);
  });

  it('sin snapshot previo (nunca leído ni escrito en este proceso), no bloquea: no hay base para decir "cambió"', async () => {
    // Caso legítimo (igual que el test de "carpeta ocupada" de arriba): un model.bpmn puesto a
    // mano, nunca visto por este proceso, no debe tratarse como "cambio externo" — no hay un
    // snapshot anterior con el que compararlo.
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    await expect(writeProjectFolder(dir, documentoBase())).resolves.toEqual(NO_ATTACHMENTS);
  });
});

describe('writeProjectFolder — transaccional (OP-08, revisión de A, issue #71)', () => {
  it('reproducción exacta de A: destino de escenario que es un directorio → E-DESTINO-INVALIDO, model.bpmn intacto, sin residuos', async () => {
    // Reproducción de A (43a29cf, worktree `/tmp/lila-atomic-review-uRTH8j`): con los `rename` en
    // un `Promise.all`, un destino `bad.scenario.json` que resulta ser un directorio fallaba con
    // EISDIR después de que `model.bpmn` YA hubiera cambiado. El preflight de abajo debe rechazar
    // ANTES de escribir un solo byte.
    const doc = documentoBase();
    await writeProjectFolder(dir, doc); // MODELO_ANTERIOR en disco.
    const modeloAnterior = await readFile(join(dir, 'model.bpmn'), 'utf8');

    await mkdir(join(dir, 'bad.scenario.json')); // el destino ya existe, pero como carpeta.

    const docNuevo = documentoBase({
      model: { ...doc.model, xml: '<MODELO_NUEVO/>' },
      scenarios: { ...doc.scenarios, 'bad.scenario.json': { version: 1, name: 'BAD' } },
      scenarioRevisions: { ...doc.scenarioRevisions, 'bad.scenario.json': 1 },
    });

    const error = await captureError(() => writeProjectFolder(dir, docNuevo));
    expect(error).toBeInstanceOf(ProjectIOError);
    expect((error as ProjectIOError).code).toBe('E-DESTINO-INVALIDO');

    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(modeloAnterior);
    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
    expect(entradas.some((nombre) => nombre.includes('.prev-'))).toBe(false);
    expect(entradas.some((nombre) => nombre === 'lila-recovery.json')).toBe(false);
  });

  it('fallo inyectado a mitad de los renames (vía fsImpl): todos los archivos previos quedan restaurados', async () => {
    const doc = documentoBase();
    await writeProjectFolder(dir, doc); // primera escritura real: model.bpmn, manifiesto y escenario en disco.

    const modeloPrevio = await readFile(join(dir, 'model.bpmn'), 'utf8');
    const manifiestoPrevio = await readFile(join(dir, 'lila-project.json'), 'utf8');
    const escenarioPrevio = await readFile(join(dir, 'as-is.scenario.json'), 'utf8');

    const destinoManifiesto = join(dir, 'lila-project.json');
    // El orden de `trackedWrites` es [modelo, manifiesto, ...escenarios]: el modelo ya se habrá
    // commiteado por completo cuando el manifiesto falle, así que esto SÍ ejercita "un archivo
    // previo ya confirmado, deshacerlo cuando uno posterior falla a mitad de la transacción".
    const fsImpl: WriteProjectFsImpl = {
      rename: async (oldPath, newPath) => {
        if (newPath === destinoManifiesto && oldPath.includes('.tmp-')) {
          throw new Error('fallo inyectado a mitad de los renames (prueba)');
        }
        await rename(oldPath, newPath);
      },
    };

    const docNuevo = documentoBase({
      model: { ...doc.model, xml: '<cambiado/>' },
      name: 'Pedido v2',
    });

    const error = await captureError(() => writeProjectFolder(dir, docNuevo, {}, fsImpl));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('fallo inyectado a mitad de los renames (prueba)');

    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(modeloPrevio);
    expect(await readFile(join(dir, 'lila-project.json'), 'utf8')).toBe(manifiestoPrevio);
    expect(await readFile(join(dir, 'as-is.scenario.json'), 'utf8')).toBe(escenarioPrevio);

    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
    expect(entradas.some((nombre) => nombre.includes('.prev-'))).toBe(false);
    expect(entradas.some((nombre) => nombre === 'lila-recovery.json')).toBe(false);
  });

  it('éxito: sin residuos .tmp-*/.prev-* al terminar', async () => {
    const doc = documentoBase();
    await writeProjectFolder(dir, doc);
    await writeProjectFolder(dir, documentoBase({ name: 'Pedido v2' }));

    const entradas = await readdir(dir);
    expect(entradas.some((nombre) => nombre.includes('.tmp-'))).toBe(false);
    expect(entradas.some((nombre) => nombre.includes('.prev-'))).toBe(false);
    expect(entradas.some((nombre) => nombre === 'lila-recovery.json')).toBe(false);

    const { document } = await readProjectFolder(dir);
    expect(document.name).toBe('Pedido v2');
  });
});

describe('writeProjectFolder — el .bpmn abierto es el que se guarda (LILA-072, hallazgo 7 del QA)', () => {
  const XML_VENTAS = '<?xml version="1.0"?><definitions xmlns="http://example.org" id="Ventas"/>';

  it('(a) proyecto Lila abierto por ventas.bpmn: guarda EN ventas.bpmn y deja model.bpmn intacto', async () => {
    await writeProjectFolder(dir, documentoBase()); // proyecto de verdad: manifiesto + model.bpmn.
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');

    // `loose` = «lo abierto no es el `model.bpmn` de la carpeta», haya manifiesto o no (LILA-206,
    // P1 del QA): antes esto era `false` aquí y la UI no sabía que iba a guardar en modo
    // `diagramOnly`.
    const { document, loose } = await readProjectFolder(dir, 'ventas.bpmn');
    expect(loose).toBe(true);

    const editado = `${XML_VENTAS}<!-- editado -->`;
    await writeProjectFolder(
      dir,
      { ...document, model: { ...document.model, xml: editado } },
      { modelFile: 'ventas.bpmn' },
    );

    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(editado);
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(XML_MINIMO);
    // El manifiesto describe solo `model.bpmn` (LILA-206): guardar `ventas.bpmn` no lo reescribe.
    expect(await readFile(join(dir, 'lila-project.json'), 'utf8')).not.toContain('"ventas.bpmn"');
    expect(await readFile(join(dir, 'as-is.scenario.json'), 'utf8')).toContain('AS-IS');
  });

  it('(a bis) guardar ventas.bpmn deja el manifiesto y model.bpmn byte a byte iguales (LILA-206)', async () => {
    // Proyecto de verdad: manifiesto + model.bpmn + escenario. El manifiesto nombra `model.bpmn`,
    // que es lo que la UI enseña al reabrir la carpeta desde recientes.
    const base = documentoBase({ model: { id: 'Process_1', name: 'model.bpmn', xml: XML_MINIMO, revision: 3 } });
    await writeProjectFolder(dir, base);
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const manifiestoAntes = await readFile(join(dir, 'lila-project.json'));
    const modeloAntes = await readFile(join(dir, 'model.bpmn'));
    const escenarioAntes = await readFile(join(dir, 'as-is.scenario.json'));

    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    expect(document.model.name).toBe('ventas.bpmn'); // así llega el documento desde la UI.

    const editado = `${XML_VENTAS}<!-- editado -->`;
    await writeProjectFolder(
      dir,
      { ...document, model: { ...document.model, xml: editado, revision: document.model.revision + 1 } },
      { modelFile: 'ventas.bpmn' },
    );

    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(editado);
    expect((await readFile(join(dir, 'lila-project.json'))).equals(manifiestoAntes)).toBe(true);
    expect((await readFile(join(dir, 'model.bpmn'))).equals(modeloAntes)).toBe(true);
    expect((await readFile(join(dir, 'as-is.scenario.json'))).equals(escenarioAntes)).toBe(true);

    // Reabrir la carpeta como proyecto sigue enseñando `model.bpmn` y su revisión de siempre, no
    // «ventas.bpmn» encima del contenido de `model.bpmn` (hallazgo de la ronda 3 del QA de #256).
    const reabierto = await readProjectFolder(dir);
    expect(reabierto.document.model.name).toBe('model.bpmn');
    expect(reabierto.document.model.revision).toBe(base.model.revision);
    expect(reabierto.document.model.xml).toBe(XML_MINIMO);
  });

  it('el guardado normal sigue viendo E-CAMBIO-EXTERNO sobre lila-project.json (LILA-206)', async () => {
    await writeProjectFolder(dir, documentoBase());
    await readProjectFolder(dir);
    await writeFile(join(dir, 'lila-project.json'), '{"version":1,"tocado":"por otro"}\n', 'utf8');

    const error = await captureError(() => writeProjectFolder(dir, documentoBase({ name: 'Pedido v2' })));
    expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    expect((error as ProjectIOError).message).toContain('lila-project.json');
  });

  it('ventas.bpmn cambiado en disco desde que se abrió: E-CAMBIO-EXTERNO, sin escribir nada', async () => {
    await writeProjectFolder(dir, documentoBase());
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');

    const externo = `${XML_VENTAS}<!-- otro proceso, y más largo -->`;
    await writeFile(join(dir, 'ventas.bpmn'), externo, 'utf8');

    const error = await captureError(() =>
      writeProjectFolder(dir, { ...document, model: { ...document.model, xml: 'otra cosa' } }, { modelFile: 'ventas.bpmn' }),
    );
    expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    expect((error as ProjectIOError).message).toContain('ventas.bpmn');
    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(externo);
  });

  it('(b) diagrama suelto: un guardado normal escribe SOLO ese .bpmn', async () => {
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document, loose } = await readProjectFolder(dir, 'ventas.bpmn');
    expect(loose).toBe(true);

    const run: StoredRun = {
      id: 'run-suelto',
      scenarioName: 'as-is.scenario.json',
      result: { kpis: {} },
      inputs: { modelRevision: 0, scenarioRevision: 0, xml: XML_VENTAS, scenario: { version: 1 } },
    };
    const editado = `${XML_VENTAS}<!-- editado -->`;
    await writeProjectFolder(
      dir,
      { ...document, model: { ...document.model, xml: editado }, scenarios: documentoBase().scenarios, runs: [run] },
      { modelFile: 'ventas.bpmn', diagramOnly: true },
    );

    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(editado);
    // Ni manifiesto, ni `model.bpmn`, ni escenarios, ni `runs/`: la carpeta del usuario no se
    // convierte en un proyecto por pulsar ⌘S sobre un `.bpmn` que estaba ahí suelto.
    expect(await readdir(dir)).toEqual(['ventas.bpmn']);
  });

  it('(P1) ventas.bpmn DENTRO de un proyecto Lila es diagrama suelto; model.bpmn no (LILA-206)', async () => {
    // Regresión del P1 del QA: con `loose: false` la UI no manda `diagramOnly`, no pinta el pie
    // «Diagrama suelto…» y da por «Guardado» un documento cuyos escenarios y corridas no se
    // escribieron. El manifiesto presente NO cambia la respuesta.
    await writeProjectFolder(dir, documentoBase());
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');

    expect((await readProjectFolder(dir, 'ventas.bpmn')).loose).toBe(true);
    expect((await readProjectFolder(dir)).loose).toBe(false);
    expect((await readProjectFolder(dir, 'model.bpmn')).loose).toBe(false);
  });

  it('(P2) «Guardar como» con un modelFile que no es model.bpmn: E-DESTINO-INVALIDO y carpeta intacta (LILA-206)', async () => {
    // Dejaría una carpeta con un solo `.bpmn`, sin manifiesto ni `model.bpmn`: imposible de reabrir
    // como proyecto. La UI no lo manda hoy, pero `projectIO` es la capa de contrato.
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    const destino = await mkdtemp(join(tmpdir(), 'lila-projectIO-destino-'));
    try {
      const error = await captureError(() =>
        writeProjectFolder(destino, document, { saveAs: true, modelFile: 'ventas.bpmn' }),
      );
      expect((error as ProjectIOError).code).toBe('E-DESTINO-INVALIDO');
      expect(await readdir(destino)).toEqual([]);
    } finally {
      await rm(destino, { recursive: true, force: true });
    }
  });

  it('(P2 bis) «Guardar como» con diagramOnly: E-DESTINO-INVALIDO y carpeta intacta (QA ronda 2, LILA-206)', async () => {
    // La otra mitad del contrato de «Guardar como»: sin este guardia el destino se quedaba con un
    // `model.bpmn` a secas —sin manifiesto, sin escenarios, sin `runs/`—, o sea el usuario perdía
    // en silencio todo lo que no es el XML en la acción que sirve para colocar el diagrama suelto.
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    const destino = await mkdtemp(join(tmpdir(), 'lila-projectIO-destino-'));
    try {
      const error = await captureError(() =>
        writeProjectFolder(destino, { ...document, scenarios: documentoBase().scenarios }, { saveAs: true, diagramOnly: true }),
      );
      expect((error as ProjectIOError).code).toBe('E-DESTINO-INVALIDO');
      expect(await readdir(destino)).toEqual([]);
    } finally {
      await rm(destino, { recursive: true, force: true });
    }
  });

  it('un model.bpmn puesto a mano (carpeta sin manifiesto) NO es un diagrama suelto', async () => {
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    const { loose } = await readProjectFolder(dir);
    expect(loose).toBe(false);
  });

  it('cambio externo en el model.bpmn que nadie abrió: no bloquea guardar en ventas.bpmn (QA ronda 3)', async () => {
    await writeProjectFolder(dir, documentoBase());
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    const ajeno = `${XML_MINIMO}<!-- otro proceso tocó model.bpmn, que nadie abrió -->`;
    await writeFile(join(dir, 'model.bpmn'), ajeno, 'utf8');

    // El snapshot de `E-CAMBIO-EXTERNO` es el del archivo que se escribe; `model.bpmn` ni se
    // rastrea ni se toca en este guardado.
    await writeProjectFolder(dir, document, { modelFile: 'ventas.bpmn' });
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(ajeno);
  });

  it('«Guardar como» de un suelto a otra carpeta: el XML va a model.bpmn y el original no se toca (QA ronda 3)', async () => {
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    const destino = await mkdtemp(join(tmpdir(), 'lila-projectIO-destino-'));
    try {
      const editado = `${XML_VENTAS}<!-- editado -->`;
      // «Guardar como» no reenvía ni `modelFile` ni `diagramOnly` (ver `DesktopStore.saveProject`).
      await writeProjectFolder(destino, { ...document, model: { ...document.model, xml: editado }, scenarios: documentoBase().scenarios }, { saveAs: true });
      expect(await readFile(join(destino, 'model.bpmn'), 'utf8')).toBe(editado);
      expect((await readdir(destino)).sort()).toEqual(['as-is.scenario.json', 'lila-project.json', 'model.bpmn']);
      expect((await readProjectFolder(destino)).loose).toBe(false);
      expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(XML_VENTAS);
    } finally {
      await rm(destino, { recursive: true, force: true });
    }
  });

  it('«Guardar como» sobre la MISMA carpeta del suelto: crea el proyecto al lado, sin E-CARPETA-OCUPADA (QA ronda 3)', async () => {
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const { document } = await readProjectFolder(dir, 'ventas.bpmn');
    const editado = `${XML_VENTAS}<!-- editado -->`;
    await writeProjectFolder(dir, { ...document, model: { ...document.model, xml: editado }, scenarios: documentoBase().scenarios }, { saveAs: true });
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(editado);
    // El `.bpmn` suelto de partida se queda como estaba: «Guardar como» no lo migra ni lo borra.
    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(XML_VENTAS);
  });

  it('(LILA-208) «Guardar como» del suelto sobre la carpeta del PROYECTO: E-CARPETA-OCUPADA, nada se toca', async () => {
    await writeProjectFolder(dir, documentoBase());
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    const modeloAntes = await readFile(join(dir, 'model.bpmn'), 'utf8');
    const manifiestoAntes = await readFile(join(dir, 'lila-project.json'), 'utf8');
    const { document, loose } = await readProjectFolder(dir, 'ventas.bpmn');
    expect(loose).toBe(true);
    // El suelto no es el proyecto de la carpeta: id propio, no el del manifiesto.
    expect(document.id).not.toBe(documentoBase().id);

    const error = await captureError(() =>
      writeProjectFolder(dir, { ...document, model: { ...document.model, xml: `${XML_VENTAS}<!-- editado -->` } }, { saveAs: true }),
    );
    expect((error as ProjectIOError).code).toBe('E-CARPETA-OCUPADA');
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(modeloAntes);
    expect(await readFile(join(dir, 'lila-project.json'), 'utf8')).toBe(manifiestoAntes);
    expect(await readFile(join(dir, 'ventas.bpmn'), 'utf8')).toBe(XML_VENTAS);
  });

  it('(LILA-208) Model.bpmn SIN manifiesto al lado: se abre como suelto y guarda solo ese archivo', async () => {
    await writeFile(join(dir, 'Model.bpmn'), XML_VENTAS, 'utf8');
    const { document, loose } = await readProjectFolder(dir, 'Model.bpmn');
    expect(loose).toBe(true);
    const editado = `${XML_VENTAS}<!-- editado -->`;
    await writeProjectFolder(
      dir,
      { ...document, model: { ...document.model, xml: editado }, scenarios: documentoBase().scenarios },
      { modelFile: 'Model.bpmn', diagramOnly: true },
    );
    expect(await readdir(dir)).toEqual(['Model.bpmn']);
    expect(await readFile(join(dir, 'Model.bpmn'), 'utf8')).toBe(editado);
  });

  it('(LILA-208) Model.bpmn DENTRO de un proyecto: E-ARGUMENTO en lectura y en escritura, carpeta intacta', async () => {
    // Sin crear `Model.bpmn`: en macOS/Windows SERÍA `model.bpmn` (de eso va la guardia), así que
    // el test se queda en el nombre pedido, que es lo único que se compara entre plataformas.
    await writeProjectFolder(dir, documentoBase());
    const antes = await readdir(dir);

    const alLeer = await captureError(() => readProjectFolder(dir, 'Model.bpmn'));
    expect((alLeer as ProjectIOError).code).toBe('E-ARGUMENTO');
    expect((alLeer as ProjectIOError).message).toContain('solo se diferencia de "model.bpmn" en las mayúsculas');

    const alEscribir = await captureError(() =>
      writeProjectFolder(dir, documentoBase(), { modelFile: 'Model.bpmn', diagramOnly: true }),
    );
    expect((alEscribir as ProjectIOError).code).toBe('E-ARGUMENTO');
    expect((await readdir(dir)).sort()).toEqual(antes.sort());
    expect(await readFile(join(dir, 'model.bpmn'), 'utf8')).toBe(XML_MINIMO);
  });

  it('hasProjectModel: true solo si hay un model.bpmn que reabrir (hallazgo 9 del QA)', async () => {
    await writeFile(join(dir, 'ventas.bpmn'), XML_VENTAS, 'utf8');
    expect(await hasProjectModel(dir)).toBe(false);
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    expect(await hasProjectModel(dir)).toBe(true);
  });

  // Anotación en recientes después de guardar (hallazgo 2 del segundo QA a #323): `main.ts` llama
  // a esto con la MISMA ruta que acaba de escribir, que puede ser un archivo `.lila`.
  it('hasProjectModel: false, sin lanzar ENOTDIR, si la ruta es un archivo', async () => {
    const archivo = join(dir, 'proyecto.lila');
    await writeFile(archivo, 'PK\u0003\u0004', 'utf8');
    expect(await hasProjectModel(archivo)).toBe(false);
    expect(await hasProjectModel(join(dir, 'no-existe.lila'))).toBe(false);
  });

  it('isRecordableProject: un .lila es proyecto por construcción; una carpeta solo con su model.bpmn', async () => {
    const archivo = join(dir, 'proyecto.lila');
    await writeFile(archivo, 'PK\u0003\u0004', 'utf8');
    expect(await isRecordableProject(archivo)).toBe(true);
    expect(await isRecordableProject(join(dir, 'MAYUSCULAS.LILA'))).toBe(true);
    expect(await isRecordableProject(dir)).toBe(false);
    await writeFile(join(dir, 'model.bpmn'), XML_MINIMO, 'utf8');
    expect(await isRecordableProject(dir)).toBe(true);
  });
});

describe('writeProjectFolder — a copy carries the kept entries (#815, RM-04 § 9.1)', () => {
  const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const HAND = strToU8('{"type":"role","id":"role-7k2m9q4x1pzd","name":"Reception","revision":1}\n');
  const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
  const CLASH = (first: string, second: string): string =>
    `the copy to a folder was not written: "${first}" and "${second}" would be the same file on many systems (they differ only in letter case or Unicode form). Rename or remove one of them in the source, then save again.`;

  /** Every file under `root`, relative, sorted. */
  async function tree(root: string, prefix = ''): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      if (entry.isDirectory()) out.push(...(await tree(root, `${prefix}${entry.name}/`)));
      else out.push(`${prefix}${entry.name}`);
    }
    return out.sort();
  }

  /** The `.lila` of `entries` on disk, read back as the desktop reads it. */
  async function archive(entries: Record<string, Uint8Array>): Promise<Awaited<ReturnType<typeof readLilaFile>>> {
    const file = join(dir, 'src.lila');
    await writeFile(file, zipSync({ ...entries }));
    return readLilaFile(file);
  }

  /** The six-entry archive of #814 with `extra` entries (bytes) added. */
  function six(extra: Record<string, Uint8Array> = {}): Record<string, Uint8Array> {
    return Object.assign(keptSixEntries(), extra);
  }

  async function copy(to: string, read: Awaited<ReturnType<typeof readLilaFile>>, document = read.document, fsImpl: WriteProjectFsImpl = {}): Promise<void> {
    await writeProjectFolder(to, document, { saveAs: true, kept: keptFromPreserved(read.preserved) }, fsImpl);
  }

  it('D1a: a .lila copied to an empty folder holds its six files, the kept ones byte for byte', async () => {
    const entries = six();
    const read = await archive(entries);
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    expect(await tree(to)).toEqual(Object.keys(entries).sort());
    for (const name of KEPT) expect(sha(await readFile(join(to, name)))).toBe(sha(entries[name]!));
    const back = await readProjectFolder(to);
    expect(back.problems).toEqual([NOT_A_MAP]);
    expect(read.document.problems).toEqual([NOT_A_MAP, { file: 'notes.md', message: 'not understood by this version; kept as is.' }]);
    expect({ ...back.document, problems: [] }).toEqual({ ...read.document, problems: [] });
  });

  it('an unchanged object keeps its bytes; one changed in the session is written canonically', async () => {
    const read = await archive(six({ [ROLE]: HAND }));
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    expect(Buffer.from(await readFile(join(to, ROLE))).equals(Buffer.from(HAND))).toBe(true);

    const renamed = updateCatalogObject(read.document, { id: 'role-7k2m9q4x1pzd', name: 'Front desk', baseRevision: 1 });
    const to2 = join(dir, 'copy2');
    await mkdir(to2);
    await copy(to2, read, renamed.document);
    expect(await readFile(join(to2, ROLE), 'utf8')).toBe(catalogObjectText(renamed.object));
    expect(renamed.object.revision).toBe(2);
  });

  it('refuses names that differ only in letter case, in canonical order, before touching the disk', async () => {
    const read = await archive(six({ 'maps/map-a.json': strToU8('{"lower":1}\n'), 'maps/Map-A.json': strToU8('{"upper":1}\n') }));
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => copy(to, read));
    expect(error).toBeInstanceOf(ProjectFormatError);
    expect((error as ProjectFormatError).code).toBe('LILA-NAME-CLASH');
    expect((error as Error).message).toBe(CLASH('maps/Map-A.json', 'maps/map-a.json'));
    expect(await readdir(to)).toEqual([]);
  });

  it('refuses names that differ only in Unicode form', async () => {
    const composed = 'maps/café.json';
    const decomposed = 'maps/café.json';
    const read = await archive(six({ [composed]: strToU8('1'), [decomposed]: strToU8('2') }));
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => copy(to, read));
    expect((error as ProjectFormatError).code).toBe('LILA-NAME-CLASH');
    // Byte order puts the composed form (0xC3) after the decomposed one (0x65).
    expect((error as Error).message).toBe(CLASH(decomposed, composed));
    expect(await readdir(to)).toEqual([]);
  });

  it('refuses a kept entry that collides with a document file, the manifest named first', async () => {
    const read = await archive(six({ 'Lila-Project.json': strToU8('{}') }));
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => copy(to, read));
    expect((error as Error).message).toBe(CLASH('lila-project.json', 'Lila-Project.json'));
    expect(await readdir(to)).toEqual([]);
  });

  it('replaces a folder of the same project whole: layout files it does not write go, foreign files stay', async () => {
    const entries = six();
    const read = await archive(entries);
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    const foreign = { 'README.md': 'readme', 'processes/front-desk/notes.txt': 'mine' };
    for (const [name, text] of Object.entries(foreign)) await writeFile(join(to, name), text);
    await mkdir(join(to, 'catalog/role'), { recursive: true });
    await writeFile(join(to, 'maps/old.json'), '{}');
    await writeFile(join(to, 'catalog/role/role-0ld0000000x1.json'), '{"type":"role","id":"role-0ld0000000x1","name":"Old","revision":1}\n');

    // Added since this process wrote the folder: not removed without having been read (#1401).
    await expect(copy(to, read)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await readProjectFolder(to);
    await copy(to, read);
    expect(await tree(to)).toEqual([...Object.keys(entries), ...Object.keys(foreign)].sort());
    for (const [name, text] of Object.entries(foreign)) expect(await readFile(join(to, name), 'utf8')).toBe(text);
    const back = await readProjectFolder(to);
    expect({ ...back.document, problems: [] }).toEqual({ ...read.document, problems: [] });
  });

  it('rollback after the removals restores the removed files', async () => {
    const read = await archive(six());
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    await mkdir(join(to, 'catalog/role'), { recursive: true });
    await writeFile(join(to, 'maps/old.json'), 'old map');
    await writeFile(join(to, 'catalog/role/role-0ld0000000x1.json'), 'old role');
    await readProjectFolder(to); // seen, so that the copy may remove them (#1401)
    const manifest = join(to, 'lila-project.json');
    const fsImpl: WriteProjectFsImpl = {
      rename: async (from, target) => {
        if (target === manifest && from.includes('.tmp-')) throw new Error('injected failure on the manifest');
        await rename(from, target);
      },
    };
    const error = await captureError(() => copy(to, read, read.document, fsImpl));
    expect((error as Error).message).toBe('injected failure on the manifest');
    expect(await readFile(join(to, 'maps/old.json'), 'utf8')).toBe('old map');
    expect(await readFile(join(to, 'catalog/role/role-0ld0000000x1.json'), 'utf8')).toBe('old role');
    expect((await tree(to)).some((name) => name.includes('.prev-') || name.includes('.tmp-'))).toBe(false);
  });

  it('rollback after the kept entries were written leaves the destination as it was', async () => {
    const read = await archive(six());
    const to = join(dir, 'copy');
    await mkdir(to);
    const model = join(to, 'processes/front-desk/model.bpmn');
    const fsImpl: WriteProjectFsImpl = {
      rename: async (from, target) => {
        if (target === model) throw new Error('injected failure on the model');
        await rename(from, target);
      },
    };
    const error = await captureError(() => copy(to, read, read.document, fsImpl));
    expect((error as Error).message).toBe('injected failure on the model');
    // Only the empty folders the copy created are left: no file, no `.tmp-*`, no `.prev-*`.
    expect(await tree(to)).toEqual([]);
  });

  it('version fold: an unreadable scenario of a version 1 archive moves with its process when it becomes a repository', async () => {
    const broken = strToU8('{ not json');
    const read = await archive({ ...unzipSync(hotelLila(1)), 'broken.scenario.json': broken });
    const [first] = processesOf(read.document);
    const second = { ...first!, slug: 'check-out', name: 'Check-out', model: { ...first!.model, id: 'Process_CheckOut' } };
    const repository = withProcesses(read.document, [first!, second], { repository: true });
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read, repository);
    expect(Buffer.from(await readFile(join(to, 'processes/check-in/broken.scenario.json'))).equals(Buffer.from(broken))).toBe(true);
    expect(await tree(to)).not.toContain('broken.scenario.json');
  });

  it('a process deleted in the session that holds an unreadable run refuses the copy, nothing written', async () => {
    const read = await archive({ ...unzipSync(hotelLila(2)), 'processes/check-out/runs/bad.result.json': strToU8('{') });
    const kept = processesOf(read.document).filter((p) => p.slug !== 'check-out');
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => copy(to, read, withProcesses(read.document, kept, { repository: true })));
    expect((error as ProjectFormatError).code).toBe('LILA-ENTRY-PATH');
    expect((error as Error).message).toContain('the process "check-out" is no longer in the project');
    expect(await readdir(to)).toEqual([]);
  });

  it('ids that are Object.prototype names (#762) are written with their bytes', async () => {
    const constructorObject = strToU8('{"type":"system","id":"constructor","name":"Ctor",  "revision":1}\n');
    const extra = {
      'maps/constructor.json': strToU8('ctor map'),
      'maps/__proto__.json': strToU8('proto map'),
      constructor: strToU8('root ctor'),
      'catalog/system/constructor.json': constructorObject,
    };
    const read = await archive(six(extra));
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    for (const [name, bytes] of Object.entries(extra)) expect(Buffer.from(await readFile(join(to, name))).equals(Buffer.from(bytes))).toBe(true);
  });

  it('the copied folder reports nothing for attachments/ and notes.md, and explains maps/m.json (#775)', async () => {
    const read = await archive(six());
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    expect((await readProjectFolder(to)).problems).toEqual([NOT_A_MAP]);
  });

  it('a source that no longer has a kept entry refuses the copy, nothing written', async () => {
    const read = await archive(six());
    const kept = { ...keptFromPreserved(read.preserved), source: async () => null };
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => writeProjectFolder(to, read.document, { saveAs: true, kept }));
    expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    expect(await readdir(to)).toEqual([]);
  });

  it('refuses names a case-insensitive volume folds together beyond lower case (ß/ss, ſ/s, ς/σ, ﬁ/fi)', async () => {
    for (const [a, b] of [['maps/Stra\u00dfe.json', 'maps/Strasse.json'], ['maps/\u017fun.json', 'maps/sun.json'], ['maps/\u03c3\u03bf\u03c2.json', 'maps/\u03c3\u03bf\u03c3.json'], ['maps/\ufb01le.json', 'maps/file.json']] as const) {
      const read = await archive(six({ [a]: strToU8('1'), [b]: strToU8('2') }));
      const to = join(dir, `copy-${b.slice(5, 8)}`);
      await mkdir(to);
      const error = await captureError(() => copy(to, read));
      expect((error as ProjectFormatError).code).toBe('LILA-NAME-CLASH');
      expect((error as Error).message).toBe(CLASH(...([a, b].sort() as [string, string])));
      expect(await readdir(to)).toEqual([]);
    }
  });

  it('never removes the file it just wrote: a stale name the volume may store as the same file', async () => {
    // Correct on both kinds of volume: on a case-insensitive one the stale name IS the written file
    // (same inode, kept and overwritten); on a case-sensitive one it is another file, removed.
    for (const [stale, written] of [['maps/Strasse.json', 'maps/Stra\u00dfe.json'], ['maps/M.json', 'maps/m.json']] as const) {
      const read = await archive(six({ [written]: strToU8('{"new":true}') }));
      const to = join(dir, `copy-${stale.slice(5, 6)}`);
      await mkdir(to);
      await copy(to, read);
      await rm(join(to, written));
      await writeFile(join(to, stale), '{"stale":true}');
      await readProjectFolder(to); // seen, so that the copy may remove it (#1401)
      await copy(to, read);
      expect(await readFile(join(to, written), 'utf8')).toBe('{"new":true}');
      expect((await readdir(join(to, 'maps'))).map((n) => n.normalize('NFC')).sort()).toEqual([written.slice(5).normalize('NFC'), 'm.json'].filter((n, i, all) => all.indexOf(n) === i).sort());
    }
  });

  it('refuses a file and a folder of the same name, before creating anything', async () => {
    for (const [a, b] of [['maps/a', 'maps/A/b.json'], ['zz', 'zz/b.json'], ['zz', 'ZZ/b.json']] as const) {
      const read = await archive(six({ [a]: strToU8('file'), [b]: strToU8('in a folder') }));
      const to = join(dir, `copy-${b.length}-${b.charCodeAt(0)}`);
      await mkdir(to);
      const error = await captureError(() => copy(to, read));
      expect((error as ProjectFormatError).code).toBe('LILA-NAME-CLASH');
      expect((error as Error).message).toBe(CLASH(...([a, b].sort() as [string, string])));
      expect(await readdir(to)).toEqual([]);
    }
  });

  it('compares the paths the folder writer builds: empty and "." segments collapse', async () => {
    const pairs = [
      ['maps//x.json', 'maps/x.json'],
      ['maps/./q.json', 'maps/q.json'],
      ['./notes.md', 'notes.md'],
    ] as const;
    for (const [a, b] of pairs) {
      const read = await archive(six({ [a]: strToU8('odd'), [b]: strToU8('plain') }));
      const to = join(dir, `copy-${a.length}-${b.length}`);
      await mkdir(to);
      const error = await captureError(() => copy(to, read));
      expect((error as Error).message).toBe(CLASH(...([a, b].sort() as [string, string])));
      expect(await readdir(to)).toEqual([]);
    }
    for (const [odd, written] of [['./lila-project.json', 'lila-project.json'], ['processes/front-desk//model.bpmn', 'processes/front-desk/model.bpmn']] as const) {
      const read = await archive(six({ [odd]: strToU8('odd') }));
      const to = join(dir, `copy-doc-${odd.length}`);
      await mkdir(to);
      expect((await captureError(() => copy(to, read)) as Error).message).toBe(CLASH(written, odd));
      expect(await readdir(to)).toEqual([]);
    }
    const read = await archive(six({ 'maps//solo.json': strToU8('solo bytes') }));
    const to = join(dir, 'copy-solo');
    await mkdir(to);
    await copy(to, read);
    expect(await readFile(join(to, 'maps/solo.json'), 'utf8')).toBe('solo bytes');
  });

  it('removes the process files the copy does not have after the new manifest', async () => {
    const read = await archive(six());
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    await mkdir(join(to, 'processes/billing'), { recursive: true });
    await writeFile(join(to, 'processes/billing/model.bpmn'), '<old/>');
    await writeFile(join(to, 'maps/old.json'), '{}');
    await readProjectFolder(to); // seen, so that the copy may remove them (#1401)
    const order: string[] = [];
    const fsImpl: WriteProjectFsImpl = {
      rename: async (from, target) => {
        if (from.includes('.tmp-') && target === join(to, 'lila-project.json')) order.push('manifest');
        if (from === join(to, 'processes/billing/model.bpmn')) order.push('billing model removed');
        if (from === join(to, 'maps/old.json')) order.push('old map removed');
        await rename(from, target);
      },
    };
    await copy(to, read, read.document, fsImpl);
    expect(order).toEqual(['old map removed', 'manifest', 'billing model removed']);
    expect(await tree(to)).not.toContain('processes/billing/model.bpmn');
  });

  it('a version 1 document copies its kept entries too, and in place nothing changes', async () => {
    const read = await archive({ ...unzipSync(hotelLila(1)), 'notes.md': strToU8('note'), 'broken.scenario.json': strToU8('{') });
    const to = join(dir, 'copy');
    await mkdir(to);
    await copy(to, read);
    expect(await tree(to)).toEqual(['as-is.scenario.json', 'broken.scenario.json', 'lila-project.json', 'model.bpmn', 'notes.md']);
    await writeFile(join(to, 'runs.txt'), 'foreign');
    await writeProjectFolder(to, read.document, {});
    expect(await readFile(join(to, 'notes.md'), 'utf8')).toBe('note');
  });
});

describe("a folder's kept entries (#816, RM-04 § 9.1, § 14)", () => {
  const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const BPMN =
    '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test"><bpmn:process id="Process_FrontDesk" isExecutable="false"><bpmn:startEvent id="S"/></bpmn:process></bpmn:definitions>';
  const PDF = strToU8('%PDF-1.4 qa synthetic\n');
  const ATT = `attachments/${sha(PDF)}.pdf`;
  const HAND = strToU8('{"type":"role","id":"role-7k2m9q4x1pzd","name":"Reception","revision":1}\n');
  const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
const SYMLINK = 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).';
  const GIB2 = 2_147_483_648;
  const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
  const manifest = {
    version: 3,
    id: 'qa-project',
    name: 'Hotel',
    processes: [{ id: 'process-4k9w2m7q1z8c', slug: 'front-desk', name: 'Front desk', model: { id: 'Process_FrontDesk', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }],
  };
  const documentObject = {
    type: 'document',
    id: 'document-x9d2k7m4q1wa',
    name: 'Check-in form',
    revision: 1,
    attachment: { file: ATT, name: 'Check-in form.pdf', mediaType: 'application/pdf', size: PDF.length, sha256: sha(PDF) },
  };

  /** The source folder of `d12.mjs` (#769), with `extra` files. */
  function d12(extra: Record<string, Uint8Array> = {}): Record<string, Uint8Array> {
    return {
      'lila-project.json': json(manifest),
      'processes/front-desk/model.bpmn': strToU8(BPMN),
      'catalog/document/document-x9d2k7m4q1wa.json': json(documentObject),
      [ATT]: PDF,
      'notes.md': strToU8('kept note'),
      'maps/m.json': strToU8('{}'),
      ...extra,
    };
  }

  async function put(root: string, files: Record<string, Uint8Array>): Promise<string> {
    for (const [name, bytes] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), bytes);
    }
    return root;
  }

  /** A sparse file of `size` bytes: nothing is written but its length. */
  async function sparse(path: string, size: number): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, 'w');
    await handle.truncate(size);
    await handle.close();
  }

  /** Every file under `root`, relative, sorted, with its sha256. */
  async function hashes(root: string, prefix = ''): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      if (entry.isDirectory()) Object.assign(out, await hashes(root, `${prefix}${entry.name}/`));
      else out[`${prefix}${entry.name}`] = sha(await readFile(join(root, prefix, entry.name)));
    }
    return out;
  }

  async function toFolder(src: string, name = 'copy'): Promise<string> {
    const { document, kept } = await readProjectFolder(src);
    const to = join(dir, name);
    await mkdir(to);
    await writeProjectFolder(to, document, { saveAs: true, kept: keptFromFolder(src, kept) });
    return to;
  }

  async function toLila(src: string, name = 'copy.lila'): Promise<Record<string, Uint8Array>> {
    const { document, kept } = await readProjectFolder(src);
    const out = join(dir, name);
    await writeLilaFile(out, document, { saveAs: true, preserved: await preservedFromFolder(src, kept, document) });
    return unzipSync(new Uint8Array(await readFile(out)));
  }

  it('lists the files under the layout the reader did not load, by name; notes.md is not one', async () => {
    const src = await put(join(dir, 'src'), d12());
    expect(await listKeptEntries(src)).toEqual([
      { file: ATT, size: 22 },
      { file: 'maps/m.json', size: 2 },
    ]);
    expect((await readProjectFolder(src)).kept.objects.get('catalog/document/document-x9d2k7m4q1wa.json')).toEqual(json(documentObject));
  });

  it('D1b: folder → folder carries the kept entries, leaves notes.md behind, and does not touch the source', async () => {
    const src = await put(join(dir, 'src'), d12());
    const before = await hashes(src);
    const to = await toFolder(src);
    const after = await hashes(to);
    expect(after[ATT]).toBe(before[ATT]);
    expect(after['maps/m.json']).toBe(before['maps/m.json']);
    expect(Object.keys(after)).not.toContain('notes.md');
    expect(await hashes(src)).toEqual(before);
  });

  it('the hand-formatted object keeps its bytes in both copies; renamed in the session it is canonical', async () => {
    const src = await put(join(dir, 'src'), d12({ [ROLE]: HAND }));
    expect(Buffer.from(await readFile(join(await toFolder(src), ROLE))).equals(Buffer.from(HAND))).toBe(true);
    expect(Buffer.from((await toLila(src))[ROLE]!).equals(Buffer.from(HAND))).toBe(true);

    const { document, kept } = await readProjectFolder(src);
    const renamed = updateCatalogObject(document, { id: 'role-7k2m9q4x1pzd', name: 'Front desk', baseRevision: 1 });
    const to = join(dir, 'renamed');
    await mkdir(to);
    await writeProjectFolder(to, renamed.document, { saveAs: true, kept: keptFromFolder(src, kept) });
    expect(await readFile(join(to, ROLE), 'utf8')).toBe(catalogObjectText(renamed.object));
  });

  it('keeps process.json, a broken object, an unreadable scenario and analysis/ files, in both copies', async () => {
    const extra = {
      'processes/front-desk/process.json': strToU8('{"x":1}'),
      'catalog/role/role-h0br0k3n0000.json': strToU8('{"type":"role","id":"role-h0br0k3n0000","name":"Broken","revision":1,"unitRef":5}\n'),
      'processes/front-desk/broken.scenario.json': strToU8('{not json'),
      'analysis/a/b.txt': strToU8('analysis'),
    };
    const src = await put(join(dir, 'src'), d12(extra));
    const read = await readProjectFolder(src);
    expect(read.kept.entries.map((e) => e.file)).toEqual(['analysis/a/b.txt', ATT, 'catalog/role/role-h0br0k3n0000.json', 'maps/m.json', 'processes/front-desk/broken.scenario.json', 'processes/front-desk/process.json']);
    expect(read.problems.map((p) => p.file)).toEqual(['processes/front-desk/broken.scenario.json', 'catalog/role/role-h0br0k3n0000.json', 'maps/m.json']);
    expect(read.problems[1]!.message).toBe('"unitRef" must be text: the id of an object. Not loaded; kept as is.');
    const folder = await toFolder(src);
    const archive = await toLila(src);
    for (const [name, bytes] of Object.entries(extra)) {
      expect(Buffer.from(await readFile(join(folder, name))).equals(Buffer.from(bytes))).toBe(true);
      expect(Buffer.from(archive[name]!).equals(Buffer.from(bytes))).toBe(true);
    }
  });

  it('litter and foreign files are never kept, never copied, never reported', async () => {
    const extra = {
      'maps/.DS_Store': strToU8('x'),
      [`${ATT}.tmp-1`]: strToU8('x'),
      'attachments/x.pdf.tmp-1': strToU8('x'),
      '__MACOSX/maps/m.json': strToU8('x'),
      'README.md': strToU8('x'),
      '.git/HEAD': strToU8('ref: refs/heads/main\n'),
    };
    const src = await put(join(dir, 'src'), d12(extra));
    const read = await readProjectFolder(src);
    expect(read.kept.entries.map((e) => e.file)).toEqual([ATT, 'maps/m.json']);
    expect(read.problems).toEqual([NOT_A_MAP]);
    const folder = Object.keys(await hashes(await toFolder(src)));
    const archive = Object.keys(await toLila(src));
    for (const name of Object.keys(extra)) {
      expect(folder).not.toContain(name);
      expect(archive).not.toContain(name);
    }
  });

  it('a symlink under maps/ is excluded, reported, not followed and not copied', async () => {
    const outside = join(dir, 'outside.json');
    await writeFile(outside, 'secret');
    const src = await put(join(dir, 'src'), d12());
    await symlink(outside, join(src, 'maps/link.json'));
    const read = await readProjectFolder(src);
    expect(read.kept.entries.map((e) => e.file)).toEqual([ATT, 'maps/m.json']);
    expect(read.problems).toEqual([NOT_A_MAP, { file: 'maps/link.json', message: SYMLINK }]);
    expect(Object.keys(await hashes(await toFolder(src)))).not.toContain('maps/link.json');
    expect(Object.keys(await toLila(src))).not.toContain('maps/link.json');
    expect(((await captureError(() => readKeptEntry(src, 'maps/link.json'))) as ProjectIOError).code).toBe('E-SYMLINK');
  });

  it('readKeptEntry: the bytes of a listed entry; a bad name, a symlinked folder or a vanished file are refused', async () => {
    const src = await put(join(dir, 'src'), d12());
    expect(Buffer.from(await readKeptEntry(src, ATT)).equals(Buffer.from(PDF))).toBe(true);
    const notKept = ['../outside.json', '/etc/passwd', 'maps\\m.json', 'C:/x', 'maps//m.json', 'maps/./m.json', '', 'maps/m\0.json'];
    // Regular files of the folder that are not kept entries: the manifest, a model, a loaded object.
    notKept.push('lila-project.json', 'processes/front-desk/model.bpmn', 'catalog/document/document-x9d2k7m4q1wa.json');
    for (const name of notKept) {
      expect(((await captureError(() => readKeptEntry(src, name))) as ProjectIOError).code).toBe('E-ARGUMENTO');
    }
    await mkdir(join(dir, 'elsewhere'));
    await writeFile(join(dir, 'elsewhere/x.json'), 'secret');
    await symlink(join(dir, 'elsewhere'), join(src, 'maps/sub'));
    expect(((await captureError(() => readKeptEntry(src, 'maps/sub/x.json'))) as ProjectIOError).code).toBe('E-SYMLINK');
    const gone = (await captureError(() => readKeptEntry(src, 'maps/gone.json'))) as ProjectIOError;
    expect(gone.code).toBe('E-SIN-MODELO');
    expect(gone.message).toContain('"maps/gone.json"');
  });

  it('a folder → folder copy refuses names that collide in a folder (case-sensitive volume only)', async () => {
    const src = await put(join(dir, 'src'), d12({ 'maps/map-a.json': strToU8('{"lower":1}\n') }));
    await writeFile(join(src, 'maps/Map-A.json'), '{"upper":1}\n');
    // On a case-insensitive volume both names are one file, and there is nothing to refuse.
    if ((await readdir(join(src, 'maps'))).length < 3) return;
    const { document, kept } = await readProjectFolder(src);
    const to = join(dir, 'copy');
    await mkdir(to);
    const error = await captureError(() => writeProjectFolder(to, document, { saveAs: true, kept: keptFromFolder(src, kept) }));
    expect((error as ProjectFormatError).code).toBe('LILA-NAME-CLASH');
    expect((error as Error).message).toContain('"maps/Map-A.json" and "maps/map-a.json"');
    expect(await readdir(to)).toEqual([]);
  });

  it('ids that are Object.prototype names (#762) survive both copies byte for byte', async () => {
    const extra = {
      'maps/constructor.json': strToU8('ctor map'),
      'maps/__proto__.json': strToU8('proto map'),
      'catalog/system/constructor.json': strToU8('{"type":"system","id":"constructor","name":"Ctor",  "revision":1}\n'),
    };
    const src = await put(join(dir, 'src'), d12(extra));
    expect((await readProjectFolder(src)).document.catalog?.map((o) => o.id)).toContain('constructor');
    const folder = await toFolder(src);
    const archive = await toLila(src);
    for (const [name, bytes] of Object.entries(extra)) {
      expect(Buffer.from(await readFile(join(folder, name))).equals(Buffer.from(bytes))).toBe(true);
      expect(Buffer.from(archive[name]!).equals(Buffer.from(bytes))).toBe(true);
    }
  });

  describe('sizes', () => {
    const readOf = (path: string): number => vi.mocked(readFile).mock.calls.filter(([file]) => file === path).length;

    async function refusedEarly(src: string, kept?: FolderKept): Promise<ProjectIOError> {
      const read = await readProjectFolder(src);
      vi.mocked(readFile).mockClear();
      const error = (await captureError(() => preservedFromFolder(src, kept ?? read.kept, read.document))) as ProjectIOError;
      expect(error).toBeInstanceOf(ProjectIOError);
      expect(error.code).toBe('E-LIMITE-ARCHIVO');
      expect(vi.mocked(readFile)).not.toHaveBeenCalled();
      return error;
    }

    it('folder → .lila: attachments of 2 GiB or more are refused from their listed sizes, nothing read', async () => {
      const src = await put(join(dir, 'src'), d12());
      await sparse(join(src, 'attachments/big.pdf'), GIB2);
      await refusedEarly(src);
      expect(await stat(join(dir, 'copy.lila')).catch(() => null)).toBeNull();
    });

    it('folder → .lila: two attachments that reach 2 GiB together are refused the same way', async () => {
      const src = await put(join(dir, 'src'), d12());
      await sparse(join(src, 'attachments/a.pdf'), GIB2 / 2);
      await sparse(join(src, 'attachments/b.pdf'), GIB2 / 2);
      expect((await refusedEarly(src)).message).toContain(`suman ${GIB2 + PDF.length} bytes`);
    });

    it('folder → .lila: a single entry of 2 GiB anywhere is refused early, named', async () => {
      const src = await put(join(dir, 'src'), d12());
      await sparse(join(src, 'maps/huge.json'), GIB2);
      expect((await refusedEarly(src)).message).toContain('"maps/huge.json"');
    });

    it('folder → .lila: 65,535 entries in all are refused by count, nothing read', async () => {
      const src = await put(join(dir, 'src'), d12());
      const { kept, document } = await readProjectFolder(src);
      // The document writes three entries (manifest, model, one object); the rest are listed, one byte each.
      const entries = Array.from({ length: 65_535 - 3 }, (_, i) => ({ file: `maps/m${String(i).padStart(5, '0')}.json`, size: 1 }));
      expect(document.catalog).toHaveLength(1);
      const error = await refusedEarly(src, { ...kept, entries });
      expect(error.message).toContain('65535 entradas');
      // One fewer is not refused early (and then the files are read: these are not there).
      const fewer = (await captureError(() => preservedFromFolder(src, { ...kept, entries: entries.slice(1) }, document))) as ProjectIOError;
      expect(fewer.code).toBe('E-CAMBIO-EXTERNO');
    });

    it('folder → .lila: a 64 MB compressible maps/big.json is not refused early; the archive is written', async () => {
      const src = await put(join(dir, 'src'), d12());
      const big = Buffer.alloc(67_108_864, 0x20);
      big[0] = 0x7b; // {
      big[big.length - 1] = 0x7d; // }
      await writeFile(join(src, 'maps/big.json'), big);
      const archive = await toLila(src);
      expect(archive['maps/big.json']!.length).toBe(67_108_864);
      expect((await stat(join(dir, 'copy.lila'))).size).toBeLessThan(1_000_000);
    }, 60_000);

    it('folder → folder has no size limit: a big entry is streamed into the copy, never read whole', async () => {
      const size = 67_108_864;
      const src = await put(join(dir, 'src'), d12());
      const big = join(src, 'attachments/big.pdf');
      await sparse(big, size);
      vi.mocked(readFile).mockClear();
      const to = await toFolder(src);
      expect((await stat(join(to, 'attachments/big.pdf'))).size).toBe(size);
      expect(readOf(big)).toBe(0);
    }, 60_000);
  });
  describe('round 2: what is copied is what was checked, and what cannot be carried refuses', () => {
    const OUTSIDE = strToU8('SECRET-OUTSIDE');
    const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

    async function outside(): Promise<string> {
      await mkdir(join(dir, 'outside'), { recursive: true });
      await writeFile(join(dir, 'outside/m.json'), OUTSIDE);
      return join(dir, 'outside');
    }

    /** Copies `src` to a new folder, running `swap` right after `maps/m.json` was checked. */
    async function copyWithSwap(src: string, swap: () => Promise<void>): Promise<{ error: unknown; to: string }> {
      const { document, kept } = await readProjectFolder(src);
      const adapter = keptFromFolder(src, kept);
      const copyFrom = async (name: string) => {
        const checked = await adapter.copyFrom!(name);
        if (name === 'maps/m.json') await swap();
        return checked;
      };
      const to = join(dir, 'copy');
      await mkdir(to);
      const error = await captureError(() => writeProjectFolder(to, document, { saveAs: true, kept: { ...adapter, copyFrom } }));
      return { error, to };
    }

    it('a kept entry swapped for a symlink after the check refuses the copy; no outside byte lands in it', async () => {
      const src = await put(join(dir, 'src'), d12({ 'records/z.txt': strToU8('zed') }));
      const out = await outside();
      const { error, to } = await copyWithSwap(src, async () => {
        await rm(join(src, 'maps/m.json'));
        await symlink(join(out, 'm.json'), join(src, 'maps/m.json'));
      });
      expect((error as ProjectIOError).code).toBe('E-SYMLINK');
      expect(await readdir(to)).toEqual([]);
    });

    it('a folder on the way swapped for a symlink after the check refuses the copy (E-CAMBIO-EXTERNO)', async () => {
      const src = await put(join(dir, 'src'), d12({ 'records/z.txt': strToU8('zed') }));
      const out = await outside();
      const { error, to } = await copyWithSwap(src, async () => {
        await rm(join(src, 'maps'), { recursive: true });
        await symlink(out, join(src, 'maps'));
      });
      expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
      expect(await readdir(to)).toEqual([]);
    });

    it('folder → .lila: an entry swapped right before it is opened is refused, nothing read from outside', async () => {
      const src = await put(join(dir, 'src'), d12());
      const out = await outside();
      const { document, kept } = await readProjectFolder(src);
      const real = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).open;
      const victim = join(src, 'maps/m.json');
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        if (path === victim) {
          vi.mocked(open).mockImplementation(real);
          await rm(join(src, 'maps'), { recursive: true });
          await symlink(out, join(src, 'maps'));
        }
        return real(path, ...rest);
      });
      try {
        const error = await captureError(() => preservedFromFolder(src, kept, document));
        expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
      } finally {
        vi.mocked(open).mockImplementation(real);
      }
    });

    it.skipIf(asRoot)('an unreadable folder under maps/ opens, is reported, and a copy refuses; in place is unaffected', async () => {
      const src = await put(join(dir, 'src'), d12({ 'attachments/locked/a.pdf': strToU8('A') }));
      await chmod(join(src, 'attachments/locked'), 0o000);
      try {
        const read = await readProjectFolder(src);
        expect(read.problems).toEqual([NOT_A_MAP, { file: 'attachments/locked', message: expect.stringMatching(/^EACCES: .* Not loaded; kept as is\.$/) }]);
        expect(read.kept.uncarried).toEqual(['attachments/locked']);
        const refusal = (await captureError(async () => keptFromFolder(src, read.kept))) as ProjectFormatError;
        expect(refusal.code).toBe('LILA-ENTRY-PATH');
        expect(refusal.message).toMatch(/^the copy to a folder was not written: "attachments\/locked" could not be read/);
        expect(((await captureError(() => preservedFromFolder(src, read.kept, read.document))) as ProjectFormatError).code).toBe('LILA-ENTRY-PATH');
        await writeProjectFolder(src, read.document, {});
      } finally {
        await chmod(join(src, 'attachments/locked'), 0o755);
      }
      expect(await readFile(join(src, 'attachments/locked/a.pdf'), 'utf8')).toBe('A');
    });

    it('an entry gone after the check is E-CAMBIO-EXTERNO in both directions, and no empty folder is left', async () => {
      const src = await put(join(dir, 'src'), d12({ 'records/deep/z.txt': strToU8('zed') }));
      // Gone between its check (planning) and its copy (phase 1, after the folders were made).
      const { error, to } = await copyWithSwap(src, async () => rm(join(src, 'maps/m.json')));
      expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
      expect((error as Error).message).toContain('"maps/m.json"');
      expect(await readdir(to)).toEqual([]);

      await writeFile(join(src, 'maps/m.json'), '{}');
      const read = await readProjectFolder(src);
      await rm(join(src, 'records/deep/z.txt'));
      expect(((await captureError(() => preservedFromFolder(src, read.kept, read.document))) as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    });

    it('listKeptEntries does not refresh the change detection: a save in place after an external edit still refuses', async () => {
      const src = await put(join(dir, 'src'), d12());
      const { document } = await readProjectFolder(src);
      await writeFile(join(src, 'processes/front-desk/model.bpmn'), `${BPMN}<!-- edited elsewhere -->`);
      await listKeptEntries(src);
      expect(((await captureError(() => writeProjectFolder(src, document, {}))) as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
    });

    describe('round 3: an entry that changes while it is read is refused, never written torn', () => {
      /** Runs `change` once, right before the first read of `victim` (through the mocked `open`). */
      async function changeOnFirstRead<T>(victim: string, change: () => Promise<void>, work: () => Promise<T>): Promise<T> {
        const real = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).open;
        vi.mocked(open).mockImplementation(async (path, ...rest) => {
          const handle = await real(path, ...rest);
          if (path === victim) {
            const read = handle.read.bind(handle) as (...args: unknown[]) => Promise<unknown>;
            let done = false;
            (handle as unknown as { read: unknown }).read = async (...args: unknown[]) => {
              if (!done) {
                done = true;
                await change();
              }
              return read(...args);
            };
          }
          return handle;
        });
        try {
          return await work();
        } finally {
          vi.mocked(open).mockImplementation(real);
        }
      }

      async function copyChanging(src: string, victim: string, change: () => Promise<void>): Promise<{ error: unknown; to: string }> {
        const { document, kept } = await readProjectFolder(src);
        const to = join(dir, 'copy');
        await mkdir(to);
        const error = await changeOnFirstRead(victim, change, () =>
          captureError(() => writeProjectFolder(to, document, { saveAs: true, kept: keptFromFolder(src, kept) })),
        );
        return { error, to };
      }

      it('folder → folder, read in one go: rewritten in place with the same length → E-CAMBIO-EXTERNO, nothing written', async () => {
        const src = await put(join(dir, 'src'), d12({ 'maps/m.json': strToU8('{"a":1}') }));
        const victim = join(src, 'maps/m.json');
        const { error, to } = await copyChanging(src, victim, () => writeFile(victim, '{"b":2}'));
        expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
        expect((error as Error).message).toContain('"maps/m.json"');
        expect(await readdir(to)).toEqual([]);
      });

      it('folder → folder, streamed (over 8 MiB): grown while it is streamed → E-CAMBIO-EXTERNO, no temporary file left', async () => {
        const src = await put(join(dir, 'src'), d12());
        const victim = join(src, 'attachments/big.pdf');
        await writeFile(victim, Buffer.alloc(9 * 1024 * 1024, 0x61));
        const { error, to } = await copyChanging(src, victim, () => appendFile(victim, 'more'));
        expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
        expect(await readdir(to)).toEqual([]);
      });

      it('folder → .lila: truncated while it is read → E-CAMBIO-EXTERNO', async () => {
        const src = await put(join(dir, 'src'), d12({ 'maps/m.json': strToU8('{"a":1}') }));
        const victim = join(src, 'maps/m.json');
        const { document, kept } = await readProjectFolder(src);
        const error = await changeOnFirstRead(victim, () => writeFile(victim, '{'), () => captureError(() => preservedFromFolder(src, kept, document)));
        expect((error as ProjectIOError).code).toBe('E-CAMBIO-EXTERNO');
      });

      it.skipIf(asRoot)('a kept file that cannot be read refuses the copy when it is reached, saying so', async () => {
        const src = await put(join(dir, 'src'), d12());
        const read = await readProjectFolder(src);
        await chmod(join(src, 'maps/m.json'), 0o000);
        try {
          const to = join(dir, 'copy');
          await mkdir(to);
          const error = (await captureError(() => writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromFolder(src, read.kept) }))) as ProjectIOError;
          expect(error.code).toBe('E-CAMBIO-EXTERNO');
          expect(error.message).toMatch(/^"maps\/m\.json" no se pudo leer en el origen de la copia/);
          expect(await readdir(to)).toEqual([]);
          const lila = (await captureError(() => preservedFromFolder(src, read.kept, read.document))) as ProjectIOError;
          expect(lila.message).toMatch(/no se pudo leer/);
        } finally {
          await chmod(join(src, 'maps/m.json'), 0o644);
        }
      });
    });

    it('a file name with a backslash is reported on open, and a copy refuses in plain English', async () => {
      const src = await put(join(dir, 'src'), d12());
      await writeFile(join(src, 'maps', 'a\\b.json'), '{}');
      const read = await readProjectFolder(src);
      expect(read.problems).toEqual([
        { file: 'maps/a\\b.json', message: 'the file name is not a map id (a-z, 0-9, -). Not loaded; kept as is.' },
        NOT_A_MAP,
        { file: 'maps/a\\b.json', message: 'A copy cannot carry this file: its name holds "\\". Kept as is; rename it to save a copy.' },
      ]);
      expect(read.kept.entries.map((e) => e.file)).toEqual([ATT, 'maps/m.json']);
      const refusal = (await captureError(async () => keptFromFolder(src, read.kept))) as Error;
      expect(refusal.message).toMatch(/^the copy to a folder was not written: "maps\/a\\b\.json"/);
      expect(refusal.message).not.toContain('.lila archive');
    });
  });
});

describe('maps/ in a folder (RM-02 §§ 2.5, 4; #775)', () => {
  const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
  /** `archive` unzipped into a new folder under `dir`. */
  async function unzipTo(archive: Uint8Array, extra: Record<string, string> = {}): Promise<string> {
    const root = join(dir, 'repo');
    const files = { ...unzipSync(archive), ...Object.fromEntries(Object.entries(extra).map(([n, t]) => [n, strToU8(t)])) };
    for (const [name, bytes] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), bytes);
    }
    return root;
  }
  const bytesOf = async (root: string, name: string): Promise<string> => sha(new Uint8Array(await readFile(join(root, name))));

  it('the base fixture: two maps, no problems; a save in place keeps every map byte for byte, twice', async () => {
    const root = await unzipTo(hotelWithMaps());
    const read = await readProjectFolder(root);
    expect(read.problems).toEqual([]);
    expect(read.document.maps?.map((m) => m.id)).toEqual(['map-b4ck0ff1c3x9', 'map-h0t3lm4pr00t']);
    expect(read.kept.entries).toEqual([]);
    for (let i = 0; i < 2; i++) {
      await writeProjectFolder(root, (await readProjectFolder(root)).document);
      expect(await bytesOf(root, BACK_OFFICE_MAP_ENTRY)).toBe(sha(BACK_OFFICE_MAP));
      expect(await bytesOf(root, HOTEL_MAP_ENTRY)).toBe(sha(HOTEL_MAP));
    }
  });

  it('an edited map is written canonically; the untouched hand-formatted one keeps its bytes', async () => {
    const root = await unzipTo(hotelWithMaps());
    const { document } = await readProjectFolder(root);
    const hotel = document.maps!.find((m) => m.id === 'map-h0t3lm4pr00t')!;
    const renamed = { ...hotel, name: 'Hotel 2' };
    await writeProjectFolder(root, withMaps(document, [document.maps![0]!, renamed]));
    expect(await readFile(join(root, HOTEL_MAP_ENTRY), 'utf8')).toBe(serializeMap(renamed));
    expect(await bytesOf(root, BACK_OFFICE_MAP_ENTRY)).toBe(sha(BACK_OFFICE_MAP));
  });

  it('excluded maps and other files under maps/ are kept, explained or silent, and never touched', async () => {
    const root = await unzipTo(hotelWithMaps('broken'), { 'maps/notes.txt': 'notes', 'maps/sub/x.json': '{}' });
    const outside = join(dir, 'outside.json');
    await writeFile(outside, HOTEL_MAP);
    await symlink(outside, join(root, 'maps/link.json'));
    const read = await readProjectFolder(root);
    expect(read.problems).toEqual([
      { file: 'maps/map-n3w3rf0rm4t1.json', message: 'map format version 2; this version understands 1. Not loaded; kept as is.' },
      { file: 'maps/link.json', message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).' },
    ]);
    expect(read.document.maps?.map((m) => m.id)).toEqual(['map-b4ck0ff1c3x9', 'map-br0k3nr3fs01', 'map-h0t3lm4pr00t']);
    expect(read.kept.entries.map((e) => e.file)).toEqual(['maps/map-n3w3rf0rm4t1.json', 'maps/notes.txt', 'maps/sub/x.json']);
    const before = { newer: await bytesOf(root, 'maps/map-n3w3rf0rm4t1.json'), broken: await bytesOf(root, 'maps/map-br0k3nr3fs01.json') };
    await writeProjectFolder(root, read.document);
    expect(await bytesOf(root, 'maps/map-n3w3rf0rm4t1.json')).toBe(before.newer);
    expect(await bytesOf(root, 'maps/map-br0k3nr3fs01.json')).toBe(before.broken);
    expect(await readFile(join(root, 'maps/notes.txt'), 'utf8')).toBe('notes');
    expect(await readFile(outside, 'utf8')).toBe(HOTEL_MAP);
    expect((await stat(join(root, 'maps/link.json'))).isFile()).toBe(true);
  });

  it('deleting a map in the document and saving removes only its own file', async () => {
    const root = await unzipTo(hotelWithMaps('broken'), { 'maps/notes.txt': 'notes' });
    const { document } = await readProjectFolder(root);
    await writeProjectFolder(root, withMaps(document, document.maps!.filter((m) => m.id !== 'map-br0k3nr3fs01')));
    expect((await readdir(join(root, 'maps'))).sort()).toEqual(['map-b4ck0ff1c3x9.json', 'map-h0t3lm4pr00t.json', 'map-n3w3rf0rm4t1.json', 'notes.txt']);
    expect(await bytesOf(root, BACK_OFFICE_MAP_ENTRY)).toBe(sha(BACK_OFFICE_MAP));
  });

  it('a map too large even compact is refused before anything is written (RM-02 § 2.1)', async () => {
    const root = await unzipTo(hotelWithMaps());
    const { document } = await readProjectFolder(root);
    const hotel = document.maps!.find((m) => m.id === 'map-h0t3lm4pr00t')!;
    const before = await bytesOf(root, 'lila-project.json');
    const renamed = { ...document.maps!.find((m) => m.id === 'map-b4ck0ff1c3x9')!, name: 'Renamed' };
    const error = (await captureError(() => writeProjectFolder(root, withMaps(document, [renamed, { ...hotel, description: 'd'.repeat(2_097_152) }])))) as ProjectIOError;
    expect(error.code).toBe('E-MAPA-LIMITE');
    expect(error.message).toMatch(/^maps\/map-h0t3lm4pr00t\.json would be larger than 2097152 bytes/);
    expect(await bytesOf(root, HOTEL_MAP_ENTRY)).toBe(sha(HOTEL_MAP));
    expect(await bytesOf(root, BACK_OFFICE_MAP_ENTRY)).toBe(sha(BACK_OFFICE_MAP));
    expect(await bytesOf(root, 'lila-project.json')).toBe(before);
  });

  it('a version 3 repository without maps gains no maps/ folder', async () => {
    const root = await unzipTo(encodeLila(hotelRepository()));
    expect((await readProjectFolder(root)).document.formatVersion).toBe(3);
    await writeProjectFolder(root, (await readProjectFolder(root)).document);
    expect((await readdir(root)).includes('maps')).toBe(false);
  });
});
