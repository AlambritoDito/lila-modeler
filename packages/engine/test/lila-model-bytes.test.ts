/**
 * #1147: a `.lila` made by hand whose model is not UTF-8. Every `lila` command that opens it warns,
 * an unchanged model is written back with the bytes it had, and a command that would edit it refuses.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { unzipSync, zipSync } from 'fflate';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { main } from '../src/cli.js';
import { openLilaProcess, writeLilaProject } from '../src/project-fs/input.js';
import { decodeLilaArchive, encodeLila, readLilaPreserved } from '../src/project/lila.js';
import { processesOf, withProcesses } from '../src/project/repository.js';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const dir = mkdtempSync(join(tmpdir(), 'lila-1147-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const entries = unzipSync(new Uint8Array(readFileSync(EXAMPLE)));
const model = new TextDecoder().decode(entries['model.bpmn']).replace(/(<bpmn:startEvent [^>]*name=")/, '$1Café ');
/** One byte per character, as Windows-1252 has them. */
const cp1252 = Uint8Array.from(Buffer.from(model, 'latin1'));
const archive = (bytes: Uint8Array): Uint8Array => zipSync({ ...entries, 'model.bpmn': bytes });
/** The bytes of every `model.bpmn` of the archive, by entry name. */
const models = (lila: Uint8Array): Record<string, string> =>
  Object.fromEntries(Object.entries(unzipSync(lila)).filter(([n]) => n.endsWith('model.bpmn')).map(([n, b]) => [n, Buffer.from(b).toString('latin1')]));
const original = Buffer.from(cp1252).toString('latin1');

describe('encodeLila keeps the bytes of an unchanged model that is not UTF-8', () => {
  const read = (bytes: Uint8Array) => decodeLilaArchive(archive(bytes));
  const rewrite = (lila: Uint8Array): Uint8Array => {
    const { document, preserved } = decodeLilaArchive(lila);
    return encodeLila(document, preserved);
  };

  it.each([
    ['Windows-1252', cp1252],
    ['with a byte-order mark', Uint8Array.from([0xef, 0xbb, 0xbf, ...cp1252])],
    ['UTF-16', new Uint8Array(Buffer.from(`\uFEFF${model}`, 'utf16le'))],
  ])('%s, from the decoder and from the writer’s own reading', (_, bytes) => {
    const { document, preserved } = read(bytes);
    for (const kept of [preserved, readLilaPreserved(archive(bytes)).preserved]) {
      expect(models(encodeLila(document, kept))['model.bpmn']).toBe(Buffer.from(bytes).toString('latin1'));
    }
  });

  it('writes the text of a model that was edited, and without `preserved`', () => {
    const { document, preserved } = read(cp1252);
    const edited = { ...document, model: { ...document.model, xml: document.model.xml.replace('Pack order', 'Box it') } };
    expect(models(encodeLila(edited, preserved))['model.bpmn']).toContain('Box it');
    expect(models(encodeLila(document))['model.bpmn']).not.toBe(original);
  });

  it('two processes whose bytes read as the same text keep their own, through unfolding and folding', () => {
    const other = cp1252.map((b) => (b === 0xe9 ? 0xe8 : b));
    const { document, preserved } = read(cp1252);
    const second = read(other);
    expect(second.document.model.xml).toBe(document.model.xml);
    const process = (slug: string, p = document) => ({
      slug, name: slug, model: { ...p.model, id: `m_${slug}` }, scenarios: p.scenarios, runs: p.runs, scenarioRevisions: p.scenarioRevisions,
    });
    // Unfolding: the process at the root is the first one.
    const two = withProcesses(document, [process('a'), process('b')]);
    const unfolded = encodeLila(two, preserved);
    expect(models(unfolded)['processes/a/model.bpmn']).toBe(original);
    // Only the first one was at the root: a second one with the same text is written from it.
    expect(models(unfolded)['processes/b/model.bpmn']).not.toBe(original);
    const hand = zipSync({ ...unzipSync(unfolded), 'processes/b/model.bpmn': other });
    expect(models(rewrite(hand))).toEqual(models(hand));
    // Folding back to one process: the one that stays keeps its bytes.
    const read2 = decodeLilaArchive(hand);
    const survivor = processesOf(read2.document)[1]!;
    const folded = withProcesses(read2.document, [{ ...survivor, name: read2.document.name }], { repository: true });
    expect(models(encodeLila(folded, read2.preserved))['model.bpmn']).toBe(Buffer.from(other).toString('latin1'));
    // One with a name of its own stays in its folder (#1175).
    const named = withProcesses(read2.document, [survivor]);
    expect(models(encodeLila(named, read2.preserved))['processes/b/model.bpmn']).toBe(Buffer.from(other).toString('latin1'));
  });

  it('valid UTF-8, a U+FFFD of its own included, is written from the text', () => {
    const { document, preserved } = read(new TextEncoder().encode(model.replace('Café', 'Caf\uFFFD')));
    expect(document.problems).toBeUndefined();
    expect(preserved.objects).toEqual({});
  });
});

describe('lila commands', () => {
  let out: string[];
  let err: string[];
  let file: string;
  beforeAll(() => {
    file = join(dir, 'hand.lila');
    writeFileSync(join(dir, 'ops.json'), JSON.stringify([{ op: 'rename', id: 'Task_Empacar', name: 'Box it' }]));
  });
  beforeEach(() => {
    writeFileSync(file, archive(cp1252));
    out = [];
    err = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => (out.push(String(chunk)), true));
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void err.push(args.join(' ')));
  });
  afterEach(() => vi.restoreAllMocks());
  const warnings = (): number => err.join('\n').split('not valid UTF-8').length - 1;
  const at = (name: string): string => join(dir, name);

  it.each([
    ['validate', '@'],
    ['run', '@', 'as-is', '--replications', '1', '--save'],
    ['compare', '@', 'as-is', 'to-be-3-cajeros', '--replications', '1'],
    ['export', 'diagram', '@'],
    ['export', 'doc', '@', '--out', 'doc.html'],
    ['export', 'manual', '@', '--out', 'manual.html'],
    ['process', 'show', '-p', '@'],
    ['process', 'elements', '@'],
    ['process', 'raci', '@'],
    ['process', 'export-bpmn', '-p', '@'],
    ['process', 'attribute', 'list', '@'],
    ['scenario', 'show', '@', 'as-is'],
    ['scenario', 'rename', '@', 'as-is', '--name', 'now'],
    ['project', 'show', '@'],
    ['catalog', 'create', '@', '--type', 'role', '--name', 'Cook'],
    ['catalog', 'list', '@'],
    ['risk', 'matrix', '@'],
    ['insights', 'summary', '@'],
    // Reads the project twice, for the book and for the JSON.
    ['insights', 'summary', '@', '--xlsx', 'summary.xlsx', '--json', '--force'],
    ['kpi', 'status', '@'],
  ])('%s %s %s warns once and keeps the model’s bytes', async (...argv) => {
    const args = argv.map((a, i) => (a === '@' ? file : argv[i - 1] === '--out' || argv[i - 1] === '--xlsx' ? at(`${argv[1]}-${a}`) : a));
    expect(await main(args), err.join('\n')).toBe(0);
    expect(warnings()).toBe(1);
    expect(out.join('\n')).not.toContain('not valid UTF-8');
    expect(Object.values(models(readFileSync(file)))).toEqual([original]);
  }, 60_000);

  it.each(['folder', 'lila-project.json', 'model.bpmn'])('export diagram of a project folder (%s) warns once', async (given) => {
    const folder = at('project');
    for (const [name, bytes] of Object.entries(unzipSync(archive(cp1252)))) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), bytes);
    }
    expect(await main(['export', 'diagram', given === 'folder' ? folder : join(folder, given)]), err.join('\n')).toBe(0);
    expect(err.filter((line) => line.includes('UTF-8')), err.join('\n')).toHaveLength(1);
  });

  // #1443: with one of these a version 1 project is read as version 3, and its files stay at the root.
  it.each(['maps/notes.txt', `attachments/${'a'.repeat(64)}.txt`, 'records/other.json'])('a version 1 project that holds %s warns about its model and scenario', async (extra) => {
    const scenario = Uint8Array.from(Buffer.from(new TextDecoder().decode(entries['as-is.scenario.json']).replace('"name": "', '"name": "Café '), 'latin1'));
    const files = { ...entries, 'model.bpmn': cp1252, 'as-is.scenario.json': scenario, [extra]: new TextEncoder().encode('{}') };
    writeFileSync(file, zipSync(files));
    expect(await main(['validate', file]), err.join('\n')).toBe(0);
    expect(err.filter((line) => line.includes('not valid UTF-8'))).toEqual([expect.stringContaining(`"${file}"`), expect.stringContaining(`${file}/as-is.scenario.json"`)]);
    const folder = at(`folder-${extra.split('/')[0]}`);
    for (const [name, bytes] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), bytes);
    }
    err = [];
    expect(await main(['export', 'diagram', folder]), err.join('\n')).toBe(0);
    expect(warnings()).toBe(2);
  });

  it('export results and an overlay of a stored run warn too', async () => {
    expect(await main(['run', file, 'as-is', '--replications', '1', '--save'])).toBe(0);
    for (const argv of [['results', file, '--out', at('r.xlsx')], ['diagram', file, '--overlay', 'heatmap']]) {
      err = [];
      expect(await main(['export', ...argv, '--force']), err.join('\n')).toBe(0);
      expect(warnings()).toBe(1);
    }
  }, 60_000);

  it.each([
    ['process', 'edit', '-p', '@', '--ops', 'ops'],
    ['process', 'annotate', '@', 'Task_Empacar', '--documentation', 'x'],
  ])('%s %s refuses to edit the model and writes nothing', async (...argv) => {
    const before = readFileSync(file);
    expect(await main(argv.map((a) => (a === '@' ? file : a === 'ops' ? at('ops.json') : a)))).toBe(1);
    expect(err.join('\n')).toContain('nothing was written');
    expect(readFileSync(file).equals(before)).toBe(true);
    err = [];
    expect(await main(['--lang', 'es', ...argv.map((a) => (a === '@' ? file : a === 'ops' ? at('ops.json') : a))])).toBe(1);
    expect(err.join('\n')).toContain('no se escribió nada');
  });

  it('a model imported again from a converted file is accepted, one with U+FFFD is not', async () => {
    const bad = at('bad.bpmn');
    writeFileSync(bad, decodeLilaArchive(archive(cp1252)).document.model.xml.replace('Pack order', 'Box it'));
    expect(await main(['process', 'import', '-p', file, '--bpmn', bad, '--replace'])).toBe(1);
    expect(models(readFileSync(file))['model.bpmn']).toBe(original);
    writeFileSync(at('good.bpmn'), model);
    expect(await main(['process', 'import', '-p', file, '--bpmn', at('good.bpmn'), '--replace']), err.join('\n')).toBe(0);
    expect(Buffer.from(unzipSync(readFileSync(file))['model.bpmn']!).toString()).toContain('Café');
  }, 30_000);

  it('the only process is still checked when its slug follows a new project name', async () => {
    const input = await openLilaProcess(file);
    const next = { ...input.document, name: 'Renamed', model: { ...input.document.model, xml: input.document.model.xml.replace('Pack order', 'Box it') } };
    await expect(writeLilaProject(input, next)).rejects.toMatchObject({ code: 'E-MODELO-NO-UTF8' });
  });

  /** A repository of two processes, `a` and `b`, neither model UTF-8. */
  const twoDamaged = (): void => {
    const { document, preserved } = decodeLilaArchive(archive(cp1252));
    const [first] = processesOf(document);
    const two = withProcesses(document, ['a', 'b'].map((slug) => ({ ...first!, slug, name: slug, model: { ...first!.model, id: `m_${slug}` } })));
    const bytes = encodeLila(two, preserved);
    writeFileSync(file, zipSync({ ...unzipSync(bytes), 'processes/b/model.bpmn': cp1252 }));
  };

  it.each([
    ['catalog', 'list', '@'],
    ['export', 'manual', '@', '--out', 'two.html'],
    ['export', 'risk-report', '@', '--out', 'risk.html'],
    ['insights', 'summary', '@'],
    ['insights', 'process', '@', '--process', 'a'],
  ])('%s %s warns once about each damaged model, in the language of --locale', async (...argv) => {
    twoDamaged();
    if (argv[1] === 'risk-report') expect(await main(['catalog', 'create', file, '--type', 'role', '--name', 'Cook'])).toBe(0);
    err = [];
    const args = argv.map((a, i) => (a === '@' ? file : argv[i - 1] === '--out' ? at(a) : a));
    expect(await main([...args, '--locale', 'es']), err.join('\n')).toBe(0);
    const said = err.join('\n');
    for (const slug of ['a', 'b']) expect(said.split(`processes/${slug}/model.bpmn`).length - 1, said).toBe(1);
    expect(said.split('no son UTF-8 válido').length - 1, said).toBe(2);
    expect(said).not.toContain('not UTF-8');
  }, 30_000);

  it('a plain UTF-8 project says nothing', async () => {
    expect(await main(['process', 'show', '-p', EXAMPLE])).toBe(0);
    expect(warnings()).toBe(0);
  });
});
