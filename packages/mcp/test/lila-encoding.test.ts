/**
 * #726: a `.lila` made by hand whose `model.bpmn` is not UTF-8 is read with replacement characters,
 * and every tool that reads a process from it says so; one that is UTF-8 says nothing.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { MAX_ANSWER_BYTES } from '../src/answer-size.js';
import { createServer } from '../src/server.js';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../../../examples/pedido.lila');
const dir = mkdtempSync(join(tmpdir(), 'lila-726-'));
const plain = join(dir, 'plain.lila');
const hand = join(dir, 'hand.lila');
let client: Client;

beforeAll(async () => {
  const entries = unzipSync(new Uint8Array(readFileSync(EXAMPLE)));
  const model = new TextDecoder().decode(entries['model.bpmn']).replace(/(<bpmn:startEvent [^>]*name=")/, '$1Café ');
  expect(model).toContain('Café');
  writeFileSync(plain, zipSync({ ...entries, 'model.bpmn': new TextEncoder().encode(model) }));
  // One byte per character, as Windows-1252 has them.
  writeFileSync(hand, zipSync({ ...entries, 'model.bpmn': Uint8Array.from(Buffer.from(model, 'latin1')) }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1' });
  await createServer().connect(b);
  await client.connect(a);
});
afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe.each([
  ['validate_bpmn', (path: string) => ({ path })],
  ['describe_process', (path: string) => ({ path })],
  ['get_process_bpmn', (project: string) => ({ project })],
  ['run_simulation', (model: string) => ({ model, scenario: 'as-is', replications: 1 })],
  ['compare_scenarios', (model: string) => ({ model, scenarios: ['as-is', 'to-be-3-cajeros'], replications: 1 })],
  ['export_diagram', (path: string) => ({ path })],
  ['export_document', (project: string) => ({ project, format: 'html', saveTo: join(dir, 'doc.html') })],
] as const)('%s', (name, args) => {
  const call = async (file: string, locale: string): Promise<{ isError: boolean; text: string }> => {
    const result = (await client.callTool({ name, arguments: { ...args(file), locale, ...(name === 'export_document' ? { overwrite: true } : {}) } })) as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError === true, text: result.content.map((c) => c.text).join('\n') };
  };
  test('warns in both languages, and only then', async () => {
    const [en, es, none] = [await call(hand, 'en'), await call(hand, 'es'), await call(plain, 'en')];
    expect([en.isError, es.isError, none.isError], en.text.slice(0, 300)).toEqual([false, false, false]);
    expect(en.text).toContain('not valid UTF-8');
    expect(es.text).toContain('no son UTF-8 válido');
    expect(none.text).not.toContain('not valid UTF-8');
  }, 30_000);
});

// #1147: the tools that write keep the bytes of a model they do not edit, and refuse to edit it.
test('run_simulation with saveRun keeps the model’s bytes; edit_process writes nothing', async () => {
  const file = join(dir, 'write.lila');
  writeFileSync(file, readFileSync(hand));
  const bytes = () => Buffer.from(unzipSync(new Uint8Array(readFileSync(file)))['model.bpmn']!);
  const original = bytes();
  const saved = (await client.callTool({ name: 'run_simulation', arguments: { model: file, scenario: 'as-is', replications: 1, saveRun: true } })) as { isError?: boolean };
  expect(saved.isError).not.toBe(true);
  expect(bytes().equals(original)).toBe(true);
  const before = readFileSync(file);
  const edited = (await client.callTool({ name: 'edit_process', arguments: { project: file, operations: [{ op: 'rename', id: 'Task_Empacar', name: 'Box it' }] } })) as { isError?: boolean; content: { text: string }[] };
  expect(edited.isError).toBe(true);
  expect(edited.content[0]!.text).toContain('nothing was written');
  expect(readFileSync(file).equals(before)).toBe(true);
}, 30_000);

// #1311: every tool passes through one place, which names what it opened.
describe('a model and a scenario that are not UTF-8', () => {
  const both = join(dir, 'both.lila');
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError === true, texts: result.content.map((c) => c.text) };
  };
  const MODEL = 'has bytes that are not valid UTF-8';
  const count = (texts: string[], part: string): number => texts.join('\n').split(part).length - 1;
  beforeAll(() => {
    const entries = unzipSync(new Uint8Array(readFileSync(hand)));
    const scenario = new TextDecoder().decode(entries['as-is.scenario.json']).replace(/"description": *"/, '"description": "Café ');
    writeFileSync(both, zipSync({ ...entries, 'as-is.scenario.json': Uint8Array.from(Buffer.from(scenario, 'latin1')) }));
  });

  test.each([
    ['get_process_outline', {}],
    ['get_scenario', { scenario: 'to-be-3-cajeros' }],
    ['get_project', {}],
    ['list_catalog', {}],
    ['get_raci_matrix', {}],
    ['find_usages', { id: 'role-x' }],
    ['rename_scenario', { scenario: 'to-be-3-cajeros', name: 'Later', dryRun: true }],
  ])('%s names both once, in the call’s language, every time', async (name, args) => {
    for (const locale of ['en', 'en', 'es']) {
      const { texts } = await call(name, { project: both, locale, ...args });
      expect(count(texts, locale === 'en' ? MODEL : 'no son UTF-8 válido'), texts.join('\n').slice(0, 500)).toBe(2);
    }
    expect(count((await call(name, { project: plain, ...args })).texts, MODEL)).toBe(0);
  });

  const sheet = () => ({ format: 'html', saveTo: join(dir, 'report.html'), overwrite: true });

  test.each([
    ['export_manual', sheet],
    ['export_risk_report', sheet],
    ['get_process_card', () => ({})],
    ['get_object_card', () => ({ id: 'r' })],
    ['get_repository_summary', () => ({})],
    ['get_process_sipoc', () => ({})],
    ['get_impact_report', () => ({ id: 'r', type: 'role' })],
  ])('%s says each file once, in the call’s language, without the reader’s line beside it', async (name, args) => {
    const withRole = join(dir, 'role.lila');
    const role = new TextEncoder().encode(JSON.stringify({ type: 'role', id: 'r', name: 'Role', revision: 1 }));
    writeFileSync(withRole, zipSync({ ...unzipSync(new Uint8Array(readFileSync(both))), 'catalog/role/r.json': role }));
    for (const locale of ['en', 'es']) {
      const { isError, texts } = await call(name, { project: withRole, locale, ...args() });
      expect(isError, texts.join('\n')).toBe(false);
      expect(texts.join('\n')).not.toContain(locale === 'en' ? 'is not UTF-8, as a .lila requires' : 'no está en UTF-8, como exige un .lila');
      expect(count(texts, locale === 'en' ? MODEL : 'no son UTF-8 válido')).toBe(2);
    }
  });

  test('list_process_versions gives the reason of a card that was not loaded in the call’s language', async () => {
    const broken = join(dir, 'card.lila');
    writeFileSync(broken, zipSync({ ...unzipSync(new Uint8Array(readFileSync(plain))), 'records/process-version/x.json': new TextEncoder().encode('[]') }));
    for (const [locale, reason] of [['en', 'the content is not a JSON object. Not loaded; kept as is.'], ['es', 'el contenido no es un objeto JSON. No se cargó; se conserva tal cual.']] as const) {
      const { texts } = await call('list_process_versions', { project: broken, locale });
      expect((JSON.parse(texts[0]!) as { problems: unknown }).problems).toEqual([{ file: 'records/process-version/x.json', message: reason }]);
    }
  });

  test('the JSON answer still parses, with the warnings in `encodingWarning`', async () => {
    const { texts } = await call('get_process_bpmn', { project: both });
    expect(texts).toHaveLength(1);
    expect((JSON.parse(texts[0]!) as { encodingWarning: string }).encodingWarning.split('\n')).toHaveLength(2);
  });

  test('structured content is left as it was: the warnings go in text blocks', async () => {
    const result = (await client.callTool({ name: 'run_simulation', arguments: { model: both, scenario: 'to-be-3-cajeros', replications: 1 } })) as {
      structuredContent: object;
      content: { text: string }[];
    };
    expect(result.structuredContent).not.toHaveProperty('encodingWarning');
    expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
    expect(count(result.content.map((c) => c.text), MODEL)).toBe(2);
  });

  test('calls that run at the same time keep their own warnings and language', async () => {
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, i) => call('get_process_outline', { project: i % 3 === 2 ? plain : both, locale: i % 2 === 0 ? 'en' : 'es' })),
    );
    answers.forEach(({ texts }, i) => {
      expect([count(texts, MODEL), count(texts, 'no son UTF-8 válido')]).toEqual(i % 3 === 2 ? [0, 0] : i % 2 === 0 ? [2, 0] : [0, 2]);
    });
  });

  // Each writing tool whose `dryRun` can meet the refusal, on a repository with the catalog, the
  // sheet and the version it needs: the model and the `as-is` scenario are damaged afterwards.
  describe('dryRun refuses what the real call refuses', () => {
    const repository = join(dir, 'repository.lila');
    const work = join(dir, 'work.lila');
    const sheet = join(dir, 'sheet.xlsx');
    const bpmn = join(dir, 'put.bpmn');
    let role = '';
    let version = '';

    beforeAll(async () => {
      const latin1 = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));
      const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
      const json = async (name: string, args: Record<string, unknown>) => {
        const { isError, texts } = await call(name, args);
        expect(isError, texts.join('\n')).toBe(false);
        return JSON.parse(texts[0]!) as { id?: string; object?: { id: string } };
      };
      const source = unzipSync(new Uint8Array(readFileSync(plain)));
      const scenario = text(source['as-is.scenario.json']!).replace(/"description": *"/, '"description": "Café ');
      writeFileSync(repository, zipSync({ ...source, 'as-is.scenario.json': new TextEncoder().encode(scenario) }));
      writeFileSync(work, readFileSync(repository));
      await json('patch_scenario', { project: work, scenario: 'as-is', patch: [{ op: 'replace', path: '/run/seed', value: 4321 }] });
      await json('export_scenario_template', { project: work, scenario: 'as-is', saveTo: sheet });
      role = (await json('create_catalog_object', { project: repository, type: 'role', name: 'Cashier' })).object!.id;
      await json('annotate_element', { project: repository, elementId: 'Task_Empacar', responsibilities: [{ type: 'R', roleRef: role }] });
      // Damages the two files of `file`; the model keeps what was written in it.
      const damage = (file: string, edit: (model: string) => string = (model) => model) => {
        const entries = unzipSync(new Uint8Array(readFileSync(file)));
        const name = (end: string) => Object.keys(entries).find((entry) => entry.endsWith(end) && !entry.startsWith('records/'))!;
        for (const [entry, change] of [[name('model.bpmn'), edit], [name('as-is.scenario.json'), (t: string) => t]] as const) {
          // Already damaged bytes are left as they are.
          if (!text(entries[entry]!).includes('\uFFFD')) entries[entry] = latin1(change(text(entries[entry]!)));
        }
        writeFileSync(file, zipSync(entries));
        return text(entries[name('model.bpmn')]!);
      };
      const built = unzipSync(new Uint8Array(readFileSync(repository)));
      const current = built[Object.keys(built).find((entry) => entry.endsWith('model.bpmn') && !entry.startsWith('records/'))!]!;
      writeFileSync(bpmn, text(current).replace('Café', 'Caf\uFFFD'));
      // A version frozen from the damaged model, which then changes: recovering it would write U+FFFD.
      damage(repository);
      version = (await json('create_process_version', { project: repository, name: '1' })).id!;
      const entries = unzipSync(new Uint8Array(readFileSync(repository)));
      const model = Object.keys(entries).find((entry) => entry.endsWith('model.bpmn') && !entry.startsWith('records/'))!;
      const at = Buffer.from(entries[model]!).indexOf('Caf');
      entries[model] = Buffer.concat([entries[model]!.slice(0, at), Buffer.from('Un '), entries[model]!.slice(at)]);
      writeFileSync(repository, zipSync(entries));
    }, 60_000);

    test.each([
      ['edit_process', () => ({ operations: [{ op: 'rename', id: 'Task_Empacar', name: 'Box it' }] })],
      ['annotate_element', () => ({ elementId: 'Task_Empacar', documentation: 'x' })],
      ['define_attribute', () => ({ name: 'SLA', type: 'text', appliesTo: 'task' })],
      ['put_process_bpmn', () => ({ bpmn, mode: 'replace' })],
      ['patch_scenario', () => ({ scenario: 'as-is', patch: [{ op: 'replace', path: '/run/seed', value: 99 }] })],
      ['import_scenario_sheet', () => ({ scenario: 'as-is', sheet })],
      ['rename_scenario', () => ({ scenario: 'as-is', name: 'Now' })],
      ['delete_catalog_object', () => ({ id: role, baseRevision: 1, removeReferences: true })],
      ['recover_process_version', () => ({ id: version, as: 'draft', discardDraft: true })],
    ] as const)('%s', async (name, args) => {
      const run = async (dryRun: boolean) => {
        writeFileSync(work, readFileSync(repository));
        const answer = await call(name, { project: work, ...args(), dryRun });
        return { ...answer, kept: readFileSync(work).equals(readFileSync(repository)) };
      };
      const [dry, real] = [await run(true), await run(false)];
      expect(real.isError, real.texts.join('\n')).toBe(true);
      expect(real.texts[0]).toContain('is not UTF-8');
      expect(dry).toEqual(real);
      expect(dry.kept).toBe(true);
    });
  });

  test('patch_scenario on a .json that is not UTF-8: dryRun refuses what the real call refuses', async () => {
    const entries = unzipSync(new Uint8Array(readFileSync(both)));
    const file = join(dir, 'loose.json');
    writeFileSync(join(dir, 'model.bpmn'), entries['model.bpmn']!);
    writeFileSync(file, entries['as-is.scenario.json']!);
    const args = { scenario: file, patch: [{ op: 'replace', path: '/run/seed', value: 99 }] };
    const [dry, real] = [await call('patch_scenario', { ...args, dryRun: true }), await call('patch_scenario', args)];
    expect(dry.isError, dry.texts.join('\n')).toBe(true);
    expect(dry).toEqual(real);
    expect(readFileSync(file).equals(entries['as-is.scenario.json']!)).toBe(true);
  });

  test('a warning does not push an answer over the size limit', async () => {
    const big = join(dir, 'big.lila');
    const entries = unzipSync(new Uint8Array(readFileSync(both)));
    const padded = (length: number) =>
      writeFileSync(big, zipSync({ ...entries, 'model.bpmn': Buffer.concat([entries['model.bpmn']!, Buffer.from(`<!--${'a'.repeat(length)}-->`)]) }));
    const ask = async () => (await client.callTool({ name: 'get_process_bpmn', arguments: { project: big } })) as { isError?: boolean; content: { text: string }[] };
    padded(0);
    const small = Buffer.byteLength(JSON.stringify(await ask()));
    // With the model's warning alone it would fit; the scenario's does not.
    padded(MAX_ANSWER_BYTES - small + 50);
    const answer = await ask();
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(MAX_ANSWER_BYTES);
    expect(answer.isError).toBe(true);
    expect(count(answer.content.map((c) => c.text), MODEL)).toBe(2);
  }, 30_000);
});

// #1445: an answer lists the first warnings and says how many more, whatever the archive holds.
describe('an archive with many files that are not UTF-8', () => {
  const file = join(dir, 'many.lila');
  /** pedido with `names.length` scenarios that are not UTF-8 (and, from `hand`, its model), and `more` entries. */
  const make = (names: string[], more: Record<string, Uint8Array> = {}, from = hand): void => {
    const entries = unzipSync(new Uint8Array(readFileSync(from)));
    const scenario = new TextDecoder().decode(entries['as-is.scenario.json']).replace(/"description": *"/, '"description": "Café ');
    const bytes = Uint8Array.from(Buffer.from(scenario, 'latin1'));
    writeFileSync(file, zipSync({ ...entries, ...Object.fromEntries(names.map((name) => [`${name}.scenario.json`, bytes])), ...more }));
  };
  const numbered = (n: number, tail = ''): string[] => Array.from({ length: n }, (_, i) => `s${String(i).padStart(5, '0')}${tail}`);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError === true, texts: result.content.map((c) => c.text), bytes: Buffer.byteLength(JSON.stringify(result)) };
  };
  const listed = (texts: string[], locale = 'en'): number => texts.join('\n').split(locale === 'en' ? 'not valid UTF-8' : 'no son UTF-8 válido').length - 1;
  const report = () => ({ project: file, format: 'html', saveTo: join(dir, 'many.html'), overwrite: true });

  test('20 are all listed; more are counted, and the reader’s lines for them stay out', async () => {
    // The model counts: 19 scenarios make 20.
    make(numbered(19));
    const all = await call('get_process_bpmn', { project: file });
    expect(listed(all.texts)).toBe(20);
    expect(all.texts.join('\n')).not.toContain('not listed');
    make(numbered(20));
    for (const [locale, rest] of [['en', 'and 1 more file that is not UTF-8'], ['es', 'y 1 archivo más que no es UTF-8']] as const) {
      const { texts } = await call('get_process_bpmn', { project: file, locale });
      expect(listed(texts, locale)).toBe(20);
      expect((JSON.parse(texts[0]!) as { encodingWarning: string }).encodingWarning).toContain(rest);
    }
    make(numbered(500));
    for (const [name, args] of [['export_manual', report()], ['get_process_card', { project: file }], ['export_document', report()]] as const) {
      for (const [locale, rest, line] of [['en', 'and 481 more files', 'is not UTF-8, as a .lila'], ['es', 'y 481 archivos más', 'no está en UTF-8, como exige']] as const) {
        const { isError, texts } = await call(name, { ...args, locale });
        expect(isError, texts.join('\n').slice(0, 300)).toBe(false);
        expect(listed(texts, locale)).toBe(20);
        expect(texts.join('\n')).toContain(rest);
        expect(texts.join('\n')).not.toContain(line);
      }
    }
  }, 30_000);

  test('long names are cut, never inside a pair, and a write that was done is answered', async () => {
    // Characters of two units, at odd and even places, and the ones JSON escapes.
    make(numbered(200).map((name, i) => `${name}${'x'.repeat(i % 2)}${'😀'.repeat(6000)}${'\u0001"'.repeat(9000)}${'😀'.repeat(200)}${'y'.repeat(i % 2)}`), {}, plain);
    const answer = await call('define_attribute', { project: file, name: 'SLA', type: 'number', appliesTo: 'task' });
    expect(answer.isError, answer.texts.join('\n').slice(0, 300)).toBe(false);
    expect(answer.bytes).toBeLessThan(1_000_000);
    const warning = (JSON.parse(answer.texts[0]!) as { encodingWarning: string }).encodingWarning;
    expect(listed([warning])).toBe(20);
    expect(warning).toContain('and 180 more files');
    expect(warning).toContain('…');
    expect(warning).not.toMatch(/[\uD800-\uDFFF]/u);
  }, 30_000);

  test('an answer is not refused for the rows and lines the warnings replace', async () => {
    // 12 MB of names, twice: in the reader's `problems` and in what the warnings would be.
    make(numbered(200, 'x'.repeat(60_000)));
    const answer = await call('get_process_card', { project: file });
    expect(answer.isError, answer.texts.join('\n').slice(0, 300)).toBe(false);
    // One block: the reader's `problems` are all said by the warnings.
    expect(answer.texts).toHaveLength(1);
    expect(listed(answer.texts)).toBe(20);
  }, 30_000);

  test('a refusal of a write that was done says so, with the warnings bounded', async () => {
    // Maps that do not read: their lines are in the report's notes, which are over the limit.
    const maps = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`maps/${i}${'x'.repeat(60_000)}.json`, new TextEncoder().encode('[]')]));
    make(numbered(100), maps);
    const answer = await call('export_manual', report());
    expect(answer.isError).toBe(true);
    expect(answer.texts[0]).toContain('The write HAPPENED');
    expect(listed(answer.texts)).toBe(20);
    expect(answer.texts[1]).toContain('and 81 more files');
    expect(answer.bytes).toBeLessThan(100_000);
  }, 30_000);
});
