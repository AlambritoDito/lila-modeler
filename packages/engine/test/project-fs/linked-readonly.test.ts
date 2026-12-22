/**
 * #1042: a save keeps a `.lila` that is a link or read-only, `process delete` names a folder, and a
 * list written as an XML attribute is refused instead of crashing.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { annotatableElements, annotateElement, readAnnotations, readCatalogReferences, rewriteCatalogReferences } from '../../src/bpmn/index.js';
import { drawMissingDiagram } from '../../src/bpmn/edit.js';
import { main } from '../../src/cli.js';
import { decodeLila, encodeLila, processesOf, withProcesses, type ProjectDocument } from '../../src/project/index.js';
import { createLilaProject, deleteLilaProcess, putLilaProcessBpmn, readLilaFile, writeLilaFile } from '../../src/project-fs/index.js';
import { sipocHotelRepository } from '../project/fixtures/sipoc-hotel.js';

const model = (extensions = ''): string =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="x">\n' +
  '  <bpmn:process id="P">\n' +
  `    <bpmn:extensionElements>${extensions}</bpmn:extensionElements>\n` +
  '    <bpmn:startEvent id="S"/>\n    <bpmn:endEvent id="E"/>\n    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="E"/>\n' +
  '  </bpmn:process>\n</bpmn:definitions>\n';

const document = (name: string): ProjectDocument => ({
  version: 1,
  id: 'p1',
  name,
  model: { id: 'P', name: 'model.bpmn', xml: model(), revision: 1 },
  scenarios: {},
  scenarioRevisions: {},
  runs: [],
});

let dir: string;
let errors: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lila-1042-'));
  errors = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const lila = async (...argv: string[]): Promise<{ code: number; err: string }> => {
  errors = [];
  const code = await main(argv);
  return { code, err: errors.join('\n') };
};

const define = (file: string, locale = 'en') =>
  lila('process', 'attribute', 'define', file, '--name', 'Cost', '--type', 'text', '--applies-to', 'task', '--lang', locale);

const at = (...parts: string[]): string => join(dir, ...parts);
const isLink = (file: string): boolean => lstatSync(file).isSymbolicLink();
/** Every entry under `dir`, to see that no temporary file or lock is left anywhere. */
const listing = (): string[] => readdirSync(dir, { recursive: true }).map(String).sort();

test('a regular file holds the same bytes as before', async () => {
  await writeLilaFile(at('a.lila'), document('one'));
  expect(new Uint8Array(readFileSync(at('a.lila')))).toEqual(encodeLila(document('one')));
});

describe.skipIf(process.platform === 'win32')('through a symbolic link', () => {
  beforeEach(async () => {
    mkdirSync(at('real'));
    mkdirSync(at('links'));
    await writeLilaFile(at('real', 'a.lila'), document('one'));
    symlinkSync('../real/a.lila', at('links', 'first.lila'));
    symlinkSync('first.lila', at('links', 'a.lila'));
  });

  test('a catalog write reaches the target of a chain of relative links, and both stay links', async () => {
    expect((await define(at('links', 'a.lila'))).code).toBe(0);
    expect(isLink(at('links', 'a.lila'))).toBe(true);
    expect(isLink(at('links', 'first.lila'))).toBe(true);
    expect(readFileSync(at('real', 'a.lila')).length).toBeGreaterThan(0);
    expect(decodeLila(new Uint8Array(readFileSync(at('real', 'a.lila')))).model.xml).toContain('name="Cost"');
    expect(listing()).toEqual(['links', 'links/a.lila', 'links/first.lila', 'real', 'real/a.lila']);
  });

  test('the lock and the temporary file are those of the target, whichever name is used', async () => {
    const seen: boolean[] = [];
    for (const name of [at('links', 'a.lila'), at('real', 'a.lila')]) {
      await writeLilaFile(name, document('two'), {
        overwrite: true,
        beforeWrite: async () => void seen.push(existsSync(at('real', 'a.lila.lock')) && !existsSync(at('links', 'a.lila.lock'))),
      });
    }
    expect(seen).toEqual([true, true]);
  });

  test.each([
    ['links', 'real'],
    ['real', 'links'],
  ])('a file read from %s and changed outside is not written over from %s', async (from, to) => {
    await readLilaFile(at(from, 'a.lila'));
    await readLilaFile(at(to, 'a.lila'));
    writeFileSync(at('real', 'a.lila'), encodeLila(document('changed outside')));
    await expect(writeLilaFile(at(to, 'a.lila'), document('mine'))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
    await expect(writeLilaFile(at(from, 'a.lila'), document('mine'))).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
  });

  test('a file read through one name is saved through the other', async () => {
    await readLilaFile(at('links', 'a.lila'));
    await writeLilaFile(at('real', 'a.lila'), document('two'));
    expect((await readLilaFile(at('links', 'a.lila'))).document.name).toBe('two');
  });

  test.each([
    ['nowhere.lila', 'en', 'leads to no file'],
    ['loop.lila', 'es', 'no lleva a ningún archivo'],
  ])('a link that leads to no file (%s) is refused and nothing is created', async (target, locale, text) => {
    symlinkSync(target, at('links', 'b.lila'));
    symlinkSync('b.lila', at('links', 'loop.lila'));
    const before = listing();
    await expect(createLilaProject({ path: at('links', 'b.lila'), name: 'n', bpmn: model(), locale: locale as 'en' | 'es' })).rejects.toThrow(text);
    await expect(writeLilaFile(at('links', 'b.lila'), document('x'))).rejects.toMatchObject({ code: 'E-ENLACE-ROTO' });
    expect(listing()).toEqual(before);
    expect(isLink(at('links', 'b.lila'))).toBe(true);
  });

  test('project create refuses the link without overwrite, and writes its target with it', async () => {
    const request = { path: at('links', 'a.lila'), name: 'new', bpmn: model() };
    await expect(createLilaProject(request)).rejects.toThrow('already exists');
    await createLilaProject({ ...request, overwrite: true });
    expect(isLink(at('links', 'a.lila'))).toBe(true);
    expect((await readLilaFile(at('real', 'a.lila'))).document.name).toBe('new');
  });

  test('a link to a folder is a folder to project create', async () => {
    symlinkSync('../real', at('links', 'folder.lila'));
    await expect(createLilaProject({ path: at('links', 'folder.lila'), name: 'n', bpmn: model(), overwrite: true })).rejects.toThrow('folder');
    expect(isLink(at('links', 'folder.lila'))).toBe(true);
  });

  test.skipIf(process.getuid?.() === 0)('a target in a folder that cannot be written is left as it was', async () => {
    const before = readFileSync(at('real', 'a.lila'));
    chmodSync(at('real'), 0o555);
    try {
      await expect(writeLilaFile(at('links', 'a.lila'), document('two'))).rejects.toMatchObject({ code: 'EACCES' });
      expect(readFileSync(at('real', 'a.lila'))).toEqual(before);
      expect(isLink(at('links', 'a.lila'))).toBe(true);
    } finally {
      chmodSync(at('real'), 0o755);
    }
  });
});

describe('a read-only .lila', () => {
  const file = (): string => at('ro.lila');
  beforeEach(async () => {
    await writeLilaFile(file(), document('one'));
    chmodSync(file(), 0o444);
  });

  test.each([
    ['en', 'is read-only; nothing was written'],
    ['es', 'es de solo lectura; no se escribió nada'],
  ])('is refused (%s) with its bytes and mode untouched', async (locale, text) => {
    const before = readFileSync(file());
    const mode = statSync(file()).mode;
    const result = await define(file(), locale);
    expect(result.code).toBe(1);
    expect(result.err).toContain(text);
    await expect(createLilaProject({ path: file(), name: 'n', bpmn: model(), overwrite: true, locale: locale as 'en' | 'es' })).rejects.toThrow(text);
    await expect(writeLilaFile(file(), document('two'), { overwrite: true })).rejects.toMatchObject({ code: 'E-SOLO-LECTURA' });
    expect(readFileSync(file())).toEqual(before);
    expect(statSync(file()).mode).toBe(mode);
    expect(listing()).toEqual(['ro.lila']);
  });

  test.skipIf(process.platform === 'win32')('is refused through a link too', async () => {
    symlinkSync('ro.lila', at('link.lila'));
    await expect(writeLilaFile(at('link.lila'), document('two'))).rejects.toMatchObject({ code: 'E-SOLO-LECTURA' });
    expect(listing()).toEqual(['link.lila', 'ro.lila']);
  });
});

test.each([
  ['en', 'is not a .lila file'],
  ['es', 'no es un archivo .lila'],
])('process delete names a folder (%s)', async (locale, text) => {
  for (const folder of [at('d.lila'), at('plain')]) {
    mkdirSync(folder);
    const result = await lila('process', 'delete', folder, 'p', '--lang', locale);
    expect(result.code).toBe(1);
    expect(result.err).toContain(text);
    expect(result.err).not.toContain('EISDIR');
    await expect(deleteLilaProcess({ file: folder, process: 'p', locale: locale as 'en' | 'es' })).rejects.toThrow(text);
    expect(readdirSync(folder)).toEqual([]);
  }
});

describe('options of an attribute definition written as an XML attribute', () => {
  const bad = model('<lila:attributeDefinition id="Attr_a" name="A" type="list" appliesTo="task" options="a,b"/>');
  const named = 'line 4: <lila:attributeDefinition> "Attr_a" writes its list "options" as an XML attribute';
  const nombrado = 'línea 4: <lila:attributeDefinition> "Attr_a" escribe su lista "options"';
  /** The same model with a drawing: nothing would be laid out, so only the check refuses it. */
  const drawn = bad.replace(
    '</bpmn:definitions>',
    '<bpmndi:BPMNDiagram xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Di"><bpmndi:BPMNPlane id="Pl" bpmnElement="P">' +
      ['S', 'E'].map((id) => `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="0" y="0" width="36" height="36"/></bpmndi:BPMNShape>`).join('') +
      '</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>',
  );

  test.each([
    ['without a diagram', bad],
    ['with a diagram', drawn],
  ])('project create, process add and replace refuse it %s and write nothing', async (_name, xml) => {
    await expect(createLilaProject({ path: at('n.lila'), name: 'n', bpmn: xml })).rejects.toThrow(named);
    await expect(createLilaProject({ path: at('n.lila'), name: 'n', bpmn: xml, locale: 'es' })).rejects.toThrow(nombrado);
    expect(listing()).toEqual([]);
    await createLilaProject({ path: at('a.lila'), name: 'n', bpmn: model() });
    const before = readFileSync(at('a.lila'));
    for (const mode of ['add', 'replace'] as const) {
      await expect(putLilaProcessBpmn({ file: at('a.lila'), mode, bpmn: xml, layout: false, ...(mode === 'add' ? { process: 'other' } : {}) })).rejects.toThrow(named);
    }
    expect(readFileSync(at('a.lila'))).toEqual(before);
  });

  test('a stored model is named where it would be written, or where reading it used to crash', async () => {
    await expect(readAnnotations(bad)).rejects.toThrow(named);
    await expect(annotateElement(bad, 'S', { documentation: 'x' })).rejects.toThrow(named);
    await expect(annotatableElements(bad)).resolves.toHaveProperty('S');
    await expect(readCatalogReferences(bad)).resolves.toEqual([]);
    await expect(rewriteCatalogReferences(bad, () => undefined)).resolves.toEqual({ xml: bad, changed: 0 });
    expect((await drawMissingDiagram(bad)).gap).toMatchObject({ kind: 'unreadable', detail: expect.stringContaining(named) as string });
    // A project folder holding the model, read by a command that writes nothing into it.
    mkdirSync(at('folder'));
    writeFileSync(at('folder', 'model.bpmn'), bad);
    writeFileSync(at('a.lila'), encodeLila({ ...document('n'), model: { id: 'P', name: 'model.bpmn', xml: bad, revision: 1 } }));
    const before = readFileSync(at('a.lila'));
    for (const lang of ['en', 'es']) {
      const result = await define(at('a.lila'), lang);
      expect(result.code).toBe(1);
      expect(result.err).toContain(lang === 'en' ? named : nombrado);
    }
    expect(readFileSync(at('a.lila'))).toEqual(before);
  });

  test.each([
    'x:options="a,b" xmlns:x="urn:other"',
    'name="options="',
  ])('%s is not such a list', async (attributes) => {
    const xml = model(`<lila:attributeDefinition id="Attr_a" type="text" appliesTo="task" ${attributes}/>`);
    await expect(readAnnotations(xml)).resolves.toBeDefined();
  });

  test.each(['lila:options="a,b"', 'options=""'])('%s is', async (attribute) => {
    await expect(readAnnotations(model(`<lila:attributeDefinition id="Attr_a" ${attribute}/>`))).rejects.toThrow('writes its list');
  });
});

describe('a project that already stores the list as an XML attribute reads as without it', () => {
  const stored = async (definition: string): Promise<ProjectDocument> => {
    const hotel = await sipocHotelRepository();
    const [first, ...rest] = processesOf(hotel);
    const xml = first!.model.xml.replace(/(<bpmn:process\b[^>]*[^/]>)/, `$1<bpmn:extensionElements>${definition}</bpmn:extensionElements>`);
    expect(xml).toContain(definition);
    return withProcesses(hotel, [{ ...first!, model: { ...first!.model, xml } }, ...rest]);
  };
  const attribute = '<lila:attributeDefinition id="Attr_a" name="A" type="list" appliesTo="task" options="a,b"/>';

  /** Exit code and everything printed by each read, over the project with `definition` in its first process. */
  const reads = async (folder: string, definition: string): Promise<string[]> => {
    mkdirSync(at(folder));
    const file = at(folder, 'p.lila');
    writeFileSync(file, encodeLila(await stored(definition)));
    const out: string[] = [];
    const print = (...args: unknown[]) => void out.push(args.join(' '));
    vi.mocked(console.log).mockImplementation(print);
    const results: string[] = [];
    const run = async (...argv: string[]): Promise<string> => {
      out.length = 0;
      errors = [];
      const code = await main(argv);
      const result = `${argv.slice(0, 2).join(' ')} ${code}\n${[...out, ...errors].join('\n')}`.replaceAll(at(folder), '');
      results.push(result);
      return result;
    };
    await run('catalog', 'usages', file);
    await run('risk', 'register', file);
    await run('risk', 'matrix', file);
    await run('insights', 'sipoc', file, '--process', 'check-in');
    await run('insights', 'summary', file);
    await run('export', 'manual', file, '--out', at(folder, 'manual.html'), '--format', 'html');
    await run('export', 'risk-report', file, '--out', at(folder, 'risk.html'), '--format', 'html');
    const created = await run('catalog', 'create', file, '--type', 'role', '--name', 'Unused', '--json');
    const id = /"id": "(role-[a-z0-9]+)"/.exec(created)![1]!;
    await run('catalog', 'delete', file, id);
    // The new role's id is random: not part of what is compared.
    results.splice(-2, 2, ...results.slice(-2).map((result) => result.replaceAll(id, 'ID')));
    for (const name of ['manual.html', 'risk.html']) results.push(readFileSync(at(folder, name), 'utf8'));
    return results;
  };

  test('usages, risk, insights, documents and an unrelated delete', async () => {
    const without = await reads('without', '');
    expect(without.slice(0, 9).map((result) => result.split('\n')[0])).toEqual(without.slice(0, 9).map((result) => expect.stringMatching(/ 0$/) as string));
    expect(await reads('with', attribute)).toEqual(without);
  });
});
