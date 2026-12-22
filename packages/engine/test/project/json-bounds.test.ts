import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';
import { asVersion3, decodeLila, decodeLilaArchive, encodeLila, JSON_DEPTH, JSON_SMALL, JSON_VALUES, localizedReason } from '../../src/project/index.js';
import { parseProjectJson } from '../../src/project/json-bounds.js';
import { readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';

const example = unzipSync(readFileSync(new URL('../../../../examples/pedido.lila', import.meta.url)));
const pad = ' '.repeat(JSON_SMALL);
const deep = `${'['.repeat(JSON_DEPTH + 1)}${']'.repeat(JSON_DEPTH + 1)}${pad}`;
const wide = `[${'{},'.repeat(JSON_VALUES / 2)}{}]`;

describe('parseProjectJson', () => {
  test('refuses a long text over a bound, before parsing it', () => {
    expect(() => parseProjectJson(deep)).toThrow(`nested more than ${JSON_DEPTH} levels`);
    expect(() => parseProjectJson(wide)).toThrow(`more than ${JSON_VALUES} values`);
    // Never closed: `JSON.parse` would not get to complain.
    expect(() => parseProjectJson('['.repeat(JSON_SMALL + 1))).toThrow('nested');
  });

  test('does not count what a string holds, escaped quotes and backslashes included', () => {
    const text = JSON.stringify({ a: `\\"${'[{,'.repeat(JSON_SMALL)}\\`, b: 'x\\' });
    expect(parseProjectJson(text)).toEqual(JSON.parse(text));
    expect(() => parseProjectJson(`{"a":"${'['.repeat(JSON_SMALL)}`)).toThrow(SyntaxError);
  });

  test('a short text and ordinary broken JSON are as with JSON.parse', () => {
    const short = `${'['.repeat(5_000)}${']'.repeat(5_000)}`;
    expect(() => parseProjectJson(short)).not.toThrow();
    for (const text of ['{"a":', `{"a":1,}${pad}`]) {
      let expected = '';
      try {
        JSON.parse(text);
      } catch (error) {
        expected = (error as Error).message;
      }
      expect(() => parseProjectJson(text)).toThrow(expected);
    }
  });

  test('the reason in Spanish', () => {
    let reason = '';
    try {
      parseProjectJson(deep);
    } catch (error) {
      reason = (error as Error).message;
    }
    expect(localizedReason(`${reason} Not loaded; kept as is.`, 'es')).toBe(
      `el JSON está anidado a más de ${JSON_DEPTH} niveles, más de lo que necesita un archivo de proyecto; no se analizó. No se cargó; se conserva tal cual.`,
    );
    expect(localizedReason(reason, 'en')).toBe(reason);
    expect(localizedReason('other', 'es')).toBe('other');
  });
});

describe('a project that holds such a file (#1080)', () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
  const folderOf = async (entries: Record<string, Uint8Array>): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-bounds-'));
    dirs.push(dir);
    for (const [name, bytes] of Object.entries(entries)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
    return dir;
  };
  const files = ['catalog/document/x.json', 'x.scenario.json', 'runs/x.result.json', 'records/kpi-observation/x.json'];
  const entries = { ...example, ...Object.fromEntries(files.map((name) => [name, strToU8(deep)])) };

  test('.lila: each is left out, explained without its content and kept byte for byte', () => {
    const { document, preserved } = decodeLilaArchive(zipSync(entries));
    expect(document.problems?.map((p) => p.file).sort()).toEqual([...files].sort());
    for (const problem of document.problems ?? []) expect(problem.message).not.toContain('[');
    const saved = unzipSync(encodeLila(document, preserved));
    // An unreadable scenario or run moves with its process when the project becomes a repository (#725).
    for (const name of files) {
      const kept = Object.entries(saved).find(([written]) => written.endsWith(name))?.[1];
      expect([name, kept && strFromU8(kept) === deep]).toEqual([name, true]);
    }
  });

  test('folder: the same', async () => {
    const dir = await folderOf(entries);
    const { document, problems } = await readProjectFolder(dir);
    expect(problems.map((p) => p.file).sort()).toEqual([...files].sort());
    await writeProjectFolder(dir, document);
    for (const name of files) expect((await readFile(join(dir, name), 'utf8')) === deep).toBe(true);
  });

  test.each([1, 3])('a version %i manifest is refused with its code', async (version) => {
    const document = decodeLila(zipSync(example));
    const made = version === 1 ? example : unzipSync(encodeLila(asVersion3(document)));
    const manifest = strFromU8(made['lila-project.json']!).replace('{', `{"x":${deep},`);
    const broken = { ...made, 'lila-project.json': strToU8(manifest) };
    expect(() => decodeLila(zipSync(broken))).toThrow(expect.objectContaining({ code: 'LILA-MANIFEST' }));
    const dir = await folderOf(broken);
    await expect(readProjectFolder(dir)).rejects.toMatchObject({ code: 'E-MANIFEST' });
  });
});
