/**
 * #1436: with `es`, the reason of every file a reader did not load is in Spanish. The reasons come
 * from the readers themselves, so that one that is added or reworded without its Spanish shows here.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, zipSync } from 'fflate';
import { afterAll, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { exportReport } from '../src/project-fs/exports.js';
import { readProjectFolder, writeProjectFolder } from '../src/project-fs/index.js';
import { catalogFieldProblems, CATALOG_TYPES, TYPE_FIELDS, type CatalogObject } from '../src/project/catalog.js';
import { decodeLila, localizedReason } from '../src/project/index.js';

const json = (value: unknown): Uint8Array => strToU8(JSON.stringify(value));
const sha = 'a'.repeat(64);
const object = (type: string, id: string, fields: Record<string, unknown> = {}) => json({ type, id, name: 'N', revision: 1, ...fields });
const record = (fields: Record<string, unknown>) => json({ formatVersion: 1, ...fields });
const map = (fields: Record<string, unknown>) => record({ id: 'm', name: 'M', revision: 1, nodes: [], links: [], ...fields });
const KEPT = ' No se cargó; se conserva tal cual.';

/** Entry name, content and the Spanish of its reason. */
const CASES: readonly (readonly [string, Uint8Array, string])[] = [
  ['catalog/role/a.json', json([]), `el contenido no es un objeto JSON.${KEPT}`],
  ['catalog/role/b.json', json({ type: 'A' }), `"type" debe ser un nombre de tipo (a-z, 0-9, -).${KEPT}`],
  ['catalog/role/c.json', json({ type: 'role' }), `"id" debe cumplir ^[a-z0-9][a-z0-9-]{0,63}$.${KEPT}`],
  ['catalog/role/d.json', object('role', 'x'), `"type" e "id" deben coincidir con la ruta de la entrada (catalog/role/d.json).${KEPT}`],
  ['catalog/role/e.json', object('role', 'e', { name: ' ' }), `"name" debe ser un texto no vacío.${KEPT}`],
  ['catalog/role/f.json', object('role', 'f', { description: 1 }), `"description" debe ser un texto.${KEPT}`],
  ['catalog/role/g.json', object('role', 'g', { revision: 0 }), `"revision" debe ser un entero de al menos 1.${KEPT}`],
  ['catalog/role/h.json', object('role', 'h', { attributes: 1 }), `"attributes" debe ser una lista de pares { "name", "value" } de texto.${KEPT}`],
  ['catalog/role/i.json', object('role', 'i', { unitRef: 1 }), `"unitRef" debe ser un texto: el id de un objeto.${KEPT}`],
  ['catalog/document/j.json', object('document', 'j', { url: 'x' }), `"url" debe ser una URL http o https.${KEPT}`],
  ['catalog/role/K.json', object('role', 'k'), `el nombre del archivo no es un id de objeto (^[a-z0-9][a-z0-9-]{0,63}$).${KEPT}`],
  ['maps/A.json', map({}), `el nombre del archivo no es un id de mapa (a-z, 0-9, -).${KEPT}`],
  ['maps/a.json', strToU8(' '.repeat(2 * 1024 * 1024 + 1)), `ocupa más de 2097152 bytes.${KEPT}`],
  ['maps/b.json', strToU8('{'), `el contenido no es un objeto JSON.${KEPT}`],
  ['maps/c.json', map({ formatVersion: 0 }), `"formatVersion" debe ser un entero positivo.${KEPT}`],
  ['maps/d.json', map({ formatVersion: 2 }), `versión 2 del formato de mapa; esta versión entiende la 1.${KEPT}`],
  ['maps/e.json', map({ id: 'E' }), `"id" debe cumplir ^[a-z0-9][a-z0-9-]{0,63}$.${KEPT}`],
  ['maps/f.json', map({ name: '' }), `"name" debe ser un texto no vacío.${KEPT}`],
  ['maps/g.json', map({ description: 1 }), `"description" debe ser un texto.${KEPT}`],
  ['maps/h.json', map({ revision: 0 }), `"revision" debe ser un entero positivo.${KEPT}`],
  ['maps/i.json', map({ nodes: 1 }), `"nodes" debe ser una lista.${KEPT}`],
  ['maps/j.json', map({ links: 1 }), `"links" debe ser una lista.${KEPT}`],
  ['maps/k.json', map({ nodes: Array(5001).fill(0) }), `más de 2000 nodos.${KEPT}`],
  ['maps/l.json', map({ links: Array(5001).fill(0) }), `más de 4000 enlaces.${KEPT}`],
  ['maps/m.json', map({ nodes: [{ x: 1e12, y: 0 }] }), `una coordenada o un tamaño está fuera de los límites (1000000).${KEPT}`],
  ['maps/n.json', map({}), `"id" debe ser igual al nombre del archivo.${KEPT}`],
  ['records/kpi-observation/a.json', json(1), `el contenido no es un objeto JSON.${KEPT}`],
  ['records/kpi-observation/A.json', json({}), `el nombre del archivo no es un id de objeto (^[a-z0-9][a-z0-9-]{0,63}$).${KEPT}`],
  ['records/kpi-observation/b.json', json({}), `"formatVersion" no es válido.${KEPT}`],
  ['records/kpi-observation/c.json', record({ formatVersion: 2 }), `esta versión no entiende "formatVersion" 2.${KEPT}`],
  ['records/kpi-observation/d.json', record({ type: 'kpi-observation', id: 'd', measurements: [{}] }), `measurements[0]: "date" no es válido.${KEPT}`],
  ['records/kpi-observation/e.json', new Uint8Array([0xff]), `el archivo no es UTF-8 válido.${KEPT}`],
  ['records/quality-audit/a.json', json([]), `el contenido no es un objeto JSON.${KEPT}`],
  ['records/quality-audit/b.json', strToU8(' '.repeat(1024 * 1024 + 1)), `el archivo ocupa más de 1 MiB.${KEPT}`],
  ['records/quality-audit/c.json', strToU8(`{"a":${'['.repeat(70)}${']'.repeat(70)}}`), `el contenido está anidado a más de 64 niveles.${KEPT}`],
  ['records/quality-audit/d.json', record({ formatVersion: 3 }), `esta versión no entiende "formatVersion" 3.${KEPT}`],
  ['records/quality-audit/e.json', record({ type: 'quality-audit', id: 'x' }), `"id" no es válido.${KEPT}`],
  ['records/quality.json', record({}), `"enabled" no es válido.${KEPT}`],
  ['records/process-version/a.json', json(1), `el contenido no es un objeto JSON.${KEPT}`],
  ['records/process-version/b.json', record({ id: 'x' }), `"type" no es válido.${KEPT}`],
  ['a.scenario.json', json(1), `el contenido no es un objeto JSON.${KEPT}`],
  ['b.scenario.json', strToU8(`${'['.repeat(101)}${']'.repeat(101)}${' '.repeat(1_000_000)}`),
    `el JSON está anidado a más de 100 niveles, más de lo que necesita un archivo de proyecto; no se analizó.${KEPT}`],
  ['runs/a.result.json', json({}), `una corrida guardada no tiene la forma esperada (id/scenarioName/inputs/result).${KEPT}`],
  ['records/process-version/lost/model.bpmn', strToU8('x'), 'no hay un archivo de versión lost.json; sus archivos se conservan tal cual.'],
  [`attachments/${sha}.pdf`, strToU8('x'), 'ningún documento usa este adjunto; se conserva tal cual.'],
  ['attachments/x.pdf', strToU8('x'), 'no es una entrada de adjunto (attachments/<sha256>[.<ext>]); se conserva tal cual.'],
  ['notes.md', strToU8('x'), 'esta versión no lo entiende; se conserva tal cual.'],
  ['folder/', strToU8('x'), 'es un nombre de carpeta con 1 bytes; se ignora y no se escribe.'],
];

const manifest = json({ version: 1, id: 'p', name: 'P', model: { id: 'm', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} });
const model = strToU8('<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><bpmn:process id="p"/></bpmn:definitions>');
const archive = (entries: Record<string, Uint8Array>): Uint8Array => zipSync({ 'lila-project.json': manifest, 'model.bpmn': model, ...entries });

/** Words no Spanish reason has, out of the names, paths and values it quotes. */
const ENGLISH = /\b(the|is|are|not|must|be|file|folder|kept|and|of|it|this|with|was|have|has|by|than)\b/;

/** The reason in Spanish, which has to differ from the stored one and keep none of its words. */
function spanish(reason: string): string {
  const es = localizedReason(reason, 'es');
  expect(es, reason).not.toBe(reason);
  expect(es.replace(/"[^"]*"|\S*[/.]\S*[a-z0-9>\]]/g, ''), reason).not.toMatch(ENGLISH);
  expect(localizedReason(reason, 'en')).toBe(reason);
  return es;
}

const reasonsOf = (bytes: Uint8Array): string[] => (decodeLila(bytes).problems ?? []).map((p) => p.message);

/** `bytes` with one byte changed: the first of `find`, at `offset`. */
function patched(bytes: Uint8Array, find: string, offset: number, change: (byte: number) => number): Uint8Array {
  const out = Uint8Array.from(bytes);
  const at = Buffer.from(out).indexOf(find, 0, 'latin1') + offset;
  expect(at).toBeGreaterThanOrEqual(offset);
  out[at] = change(out[at]!);
  return out;
}

/** Stored, not deflated, so that a byte of the content can be found and changed. */
const stored = (entries: Record<string, Uint8Array>): Uint8Array => zipSync({ 'lila-project.json': manifest, 'model.bpmn': model, ...entries }, { level: 0 });

const latin1 = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'latin1'));

const scratch = mkdtempSync(join(tmpdir(), 'lila-reasons-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the reasons of the files that were not loaded', () => {
  const bytes = archive(Object.fromEntries(CASES.map(([file, content]) => [file, content])));
  const problems = decodeLila(bytes).problems!;

  test.each(CASES)('%s', (file, _content, expected) => {
    const found = problems.filter((problem) => problem.file === file || `${problem.file}model.bpmn` === file);
    expect(found.map((problem) => localizedReason(problem.message, 'es'))).toEqual([expected]);
  });

  test('the manual names them in Spanish, and in English as they are stored', async () => {
    const file = join(scratch, 'p.lila');
    writeFileSync(file, bytes);
    const stored = problems.map((problem) => `${problem.file}: ${problem.message}`);
    for (const format of ['html', 'docx'] as const) {
      const en = await exportReport({ file, kind: 'manual', format });
      expect(en.notes.slice(0, stored.length)).toEqual(stored);
      const es = await exportReport({ file, kind: 'manual', format, locale: 'es' });
      expect(es.notes.slice(0, stored.length)).toEqual(problems.map((p) => `${p.file}: ${localizedReason(p.message, 'es')}`));
    }
  });

  test('every type field of every type, when it is broken, has its Spanish', () => {
    const reasons = CATALOG_TYPES.flatMap((type) => {
      const broken = Object.fromEntries(TYPE_FIELDS[type].map((field) => [field, [null]]));
      return catalogFieldProblems({ type, id: 'a', name: 'A', revision: 1, ...broken } as unknown as CatalogObject);
    });
    expect(reasons.length).toBeGreaterThanOrEqual(30);
    for (const reason of reasons) spanish(`${reason} Loaded read-only; kept as is.`);
  });

  test('no open parts that would take the square of a long reason', () => {
    const long = `the id "${'" is also used by catalog/'.repeat(40_000)}`;
    const start = performance.now();
    expect(localizedReason(long, 'es')).toBe(long);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  test("a parser's message stays, and only what follows it is in Spanish", () => {
    expect(localizedReason('Unexpected token } in JSON at position 1. Not loaded; kept as is.', 'es')).toBe(
      `Unexpected token } in JSON at position 1.${KEPT}`,
    );
  });
});

describe('the reasons a small archive does not give by itself, from the reader', () => {
  const attachment = { file: `attachments/${sha}.pdf`, name: 'a.pdf', mediaType: 'application/pdf', size: 1, sha256: sha };
  const document = (value: unknown) => archive({ 'catalog/document/a.json': object('document', 'a', { attachment: value }) });
  const repository = (limits: unknown) =>
    zipSync({
      'lila-project.json': json({ version: 3, id: 'p', name: 'P', limits, processes: [{ id: 'q', slug: 'q', name: 'Q', model: { id: 'm', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }] }),
      'processes/q/model.bpmn': model,
    });

  test.each<[string, () => Uint8Array, number]>([
    ['an attachment that is not an object', () => document(1), 1],
    ['an attachment without a member', () => document({}), 1],
    ['an attachment member that is not text', () => document({ ...attachment, name: 1 }), 1],
    ['an attachment of no size', () => document({ ...attachment, size: 0 }), 1],
    ['an attachment with no hash', () => document({ ...attachment, sha256: 'x' }), 1],
    ['an attachment under another name', () => document({ ...attachment, file: 'x' }), 1],
    ['an attachment of another size', () => archive({ 'catalog/document/a.json': object('document', 'a', { attachment }), [attachment.file]: strToU8('xx') }), 1],
    ['one id in two types', () => archive({ 'catalog/role/a.json': object('role', 'a'), 'catalog/system/a.json': object('system', 'a') }), 1],
    ['limits that are not an object', () => repository(1), 1],
    ['limits that are not numbers', () => repository({ attachmentBytes: -1, repositoryBytes: 'x' }), 2],
    ['a model that is not UTF-8', () => zipSync({ 'lila-project.json': manifest, 'model.bpmn': latin1('<!--é-->') }), 1],
    ['a scenario that is not UTF-8', () => archive({ 'a.scenario.json': latin1('{"name":"é"}') }), 1],
    ['a damaged attachment', () => patched(stored({ [attachment.file]: strToU8('damaged-here') }), 'damaged-here', 0, () => 0x44), 2],
    ['a damaged file', () => patched(stored({ 'catalog/role/a.json': strToU8('["damaged-here"]') }), 'damaged-here', 0, () => 0x44), 2],
    ['a name marked as UTF-8 in one header only', () => archive({ 'é.md': strToU8('x') }), 1],
  ])('%s', (name, bytes, count) => {
    let built = bytes();
    // Bit 11 of the flags, "the name is UTF-8", off in the local header only.
    if (name.startsWith('a name marked')) {
      const local = Buffer.from(built).indexOf(Buffer.from('é.md', 'utf8')) - 30;
      built = Uint8Array.from(built);
      expect(built[local + 7]! & 0x08).toBe(0x08);
      built[local + 7] = built[local + 7]! & ~0x08;
    }
    const reasons = reasonsOf(built);
    expect(reasons.length).toBeGreaterThanOrEqual(count);
    for (const reason of reasons) spanish(reason);
  });

  test('a stored run whose inputs no longer describe a scenario', async () => {
    const file = join(scratch, 'run.lila');
    copyFileSync(new URL('../../../examples/pedido.lila', import.meta.url), file);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await main(['run', file, 'as-is', '--replications', '1', '--save'])).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
    const run = decodeLila(readFileSync(file)).runs[0]!;
    const [reason] = reasonsOf(archive({ 'runs/a.result.json': json({ ...run, inputs: { ...run.inputs, scenario: {} } }) }));
    expect(reason).toContain('runnable');
    spanish(reason!);
  });

  test('a project folder: a copy it cannot carry, a model that is not UTF-8, a save cut short and one still going', async () => {
    const folder = join(scratch, 'folder');
    mkdirSync(folder);
    await writeProjectFolder(folder, decodeLila(archive({})));
    const reasons = async (): Promise<string[]> => {
      const read = await readProjectFolder(folder);
      return [...read.problems, ...(read.document.problems ?? [])].map((p) => p.message);
    };
    const expectOne = async (part: string): Promise<void> => {
      const found = (await reasons()).find((reason) => reason.includes(part));
      expect(found, part).toBeDefined();
      spanish(found!);
    };
    mkdirSync(join(folder, 'attachments'), { recursive: true });
    // A legal file name everywhere but on Windows.
    if (process.platform !== 'win32') {
      writeFileSync(join(folder, 'attachments', 'a\\b.pdf'), 'x');
      await expectOne('A copy cannot carry');
    }
    writeFileSync(join(folder, 'model.bpmn'), latin1('<?xml version="1.0" encoding="UTF-8"?><!--é-->'));
    await expectOne('UTF-8');
    for (let n = 0; n < 7; n++) writeFileSync(join(folder, `n${n}.scenario.json.prev-1-${'0'.repeat(36)}`), '{}');
    await expectOne('cut short');
    const lock = join(folder, 'lila-project.json.lock');
    writeFileSync(lock, 'x');
    utimesSync(lock, new Date(2100, 0), new Date(2100, 0));
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 20_000));
    try {
      await expectOne('still saving');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
