/**
 * #1436: with `es`, the reason of every file a reader did not load is in Spanish. The reasons come
 * from the readers themselves, one file of each kind per case.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, zipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';

import { exportReport } from '../src/project-fs/exports.js';
import { attachmentProblem } from '../src/project/attachments.js';
import { catalogFieldProblems, type CatalogObject } from '../src/project/catalog.js';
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

const scratch = mkdtempSync(join(tmpdir(), 'lila-reasons-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the reasons of the files that were not loaded', () => {
  const bytes = archive(Object.fromEntries(CASES.map(([file, content]) => [file, content])));
  const problems = decodeLila(bytes).problems!;

  test.each(CASES)('%s', (file, _content, spanish) => {
    const found = problems.filter((problem) => problem.file === file || `${problem.file}model.bpmn` === file);
    expect(found.map((problem) => localizedReason(problem.message, 'es'))).toEqual([spanish]);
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

  test('every rule of a type field has its Spanish', () => {
    const bad = (type: string, fields: Record<string, unknown>) => catalogFieldProblems({ type, id: 'a', name: 'A', revision: 1, ...fields } as unknown as CatalogObject);
    const reasons = [
      ...bad('position', { unitRef: 1, roleRefs: 1, head: 1 }),
      ...bad('risk-scale', { likelihoodLevels: 1, impactLevels: 1, bands: 1 }),
      ...bad('risk', { ownerRef: 1, controlRefs: 1, inherentImpact: 0, assessedOn: 1 }),
      ...bad('control', { kind: 1, key: 1 }),
      ...bad('kpi', { unit: 1, target: 'a', tolerance: -1, direction: 1, scenario: 1 }),
      ...bad('data-entity', { dataFields: 1, relatesTo: 1 }),
    ];
    expect(reasons.length).toBeGreaterThanOrEqual(19);
    for (const reason of reasons) {
      expect(localizedReason(`${reason} Loaded read-only; kept as is.`, 'es')).toMatch(/^"[A-Za-z]+" debe .* Se cargó como solo lectura; se conserva tal cual\.$/);
    }
  });

  test('the reasons that come from the rest of the reader', () => {
    const attachment = { file: `attachments/${sha}.pdf`, name: 'a.pdf', mediaType: 'application/pdf', size: 1, sha256: sha };
    for (const value of [1, {}, { ...attachment, name: 1 }, { ...attachment, size: 0 }, { ...attachment, sha256: 'x' }, { ...attachment, file: 'x' }]) {
      const why = attachmentProblem(value)!;
      const es = localizedReason(`"attachment" is not valid: ${why} The document is loaded without a usable attachment; the field is kept as is.`, 'es');
      expect(es).toMatch(/^"attachment" no es válido: /);
      expect(es).not.toContain(why);
    }
    for (const reason of [
      'a stored run keeps inputs that no longer describe a runnable scenario. Not loaded; kept as is.',
      'holds 1 bytes, not the 2 that document a declares; kept as is, not opened.',
      'is not UTF-8, as a .lila requires; unreadable characters were replaced. Check names before saving.',
      'only one of the two headers of this entry marks its name as UTF-8, so the name may be wrong; read as the directory of the archive says.',
      'does not match its checksum: the attachment is damaged; kept as is.',
      'does not match its checksum: the file is damaged; not loaded, kept as is.',
      '"limits" is not an object; the default limits apply.',
      '"limits.attachmentBytes" must be a positive integer no larger than 4294967295; the default applies.',
      'the id "a" is also used by catalog/role/a.json; references resolve by the type they expect.',
    ]) {
      const es = localizedReason(reason, 'es');
      expect(es, reason).not.toBe(reason);
      expect(es, reason).not.toMatch(/\b(the|is|not|kept)\b/);
      expect(localizedReason(reason, 'en')).toBe(reason);
    }
  });

  test("a parser's message stays, and only what follows it is in Spanish", () => {
    expect(localizedReason('Unexpected token } in JSON at position 1. Not loaded; kept as is.', 'es')).toBe(
      `Unexpected token } in JSON at position 1.${KEPT}`,
    );
  });
});
