/**
 * `lila project copy` and `lila project limits` (#937, RM-04 § 2.5, § 9.1, § 9.3, § 15), through
 * `main()` on the fixtures of #932 and #1222 written to disk.
 */
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { decodeLila } from '../src/project/index.js';
import { readZip } from '../src/project/zip.js';
import { attachmentsHotel, attachmentsHotelEntries, ENTRY, FOREIGN } from './project/fixtures/attachments-hotel.js';
import { versionsHotelLila } from './project/fixtures/versions-hotel.js';

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

let scratch: string;
let file: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-copy-'));
  file = at('hotel.lila');
  writeFileSync(file, attachmentsHotel());
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const at = (name: string): string => join(scratch, name);
const hashOf = (path: string): string => sha(readFileSync(path));
/** Entry name → sha256, as a `Map`: an entry may be called `__proto__`. */
const hashes = (path: string): Map<string, string> => {
  const found = new Map<string, string>();
  for (const [name, bytes] of Object.entries(readZip(new Uint8Array(readFileSync(path))))) found.set(name, sha(bytes));
  return found;
};

async function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(argv);
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}

async function json(...argv: string[]): Promise<Record<string, unknown>> {
  const { code, out, err } = await lila(...argv, '--json');
  expect(code, err).toBe(0);
  return JSON.parse(out) as Record<string, unknown>;
}

const copy = (out: string, ...argv: string[]) => json('project', 'copy', file, '--out', out, ...argv);

/** The fixture plus what a re-encode would change: hand formatting, foreign bytes, a Latin-1 model. */
function awkward(): Uint8Array {
  const entries = attachmentsHotelEntries();
  const object = 'catalog/document/document-txt.json';
  entries[object] = strToU8(JSON.stringify(JSON.parse(strFromU8(entries[object]!))));
  entries['lila-project.json'] = strToU8(`${strFromU8(entries['lila-project.json']!)}\n\n`);
  const model = 'processes/front-desk/model.bpmn';
  entries[model] = Buffer.from(strFromU8(entries[model]!).replace('</', '<!-- caf\u00e9 --></'), 'latin1');
  entries['processes/front-desk/draft.scenario.json'] = strToU8('{ "name":"Draft" }');
  entries['maps/broken.json'] = strToU8('not json');
  entries['records/process-version/constructor/frozen.txt'] = strToU8('frozen');
  entries['./attachments/dotted.txt'] = strToU8('dotted');
  entries['attachments/.'] = strToU8('dot');
  entries['./attachments/./.'] = strToU8('dots');
  entries['attachments'] = strToU8('a file, not the folder');
  // fflate cannot be handed the name `__proto__`: a twin of the same length is renamed in the bytes.
  entries['__prota__'] = strToU8('proto');
  const bytes = Buffer.from(zipSync(entries));
  for (let i = bytes.indexOf('__prota__'); i !== -1; i = bytes.indexOf('__prota__', i)) bytes.write('__proto__', i);
  return bytes;
}

describe('project copy', () => {
  test('every entry but litter keeps its bytes, and the input is untouched', async () => {
    writeFileSync(file, awkward());
    const before = hashOf(file);
    const result = await copy(at('copy.lila'));
    const expected = hashes(file);
    expected.delete('attachments/.DS_Store');
    expect(hashes(at('copy.lila'))).toEqual(expected);
    expect(hashOf(file)).toBe(before);
    expect(result).toEqual({
      file: at('copy.lila').replaceAll('\\', '/'),
      attachmentsNotIncluded: [`attachments/${'0'.repeat(64)}.pdf`],
      attachmentsDamaged: [ENTRY.short],
    });
  });

  test('saved versions travel with their files', async () => {
    writeFileSync(file, await versionsHotelLila());
    await copy(at('copy.lila'), '--without-attachments');
    expect(hashes(at('copy.lila'))).toEqual(hashes(file));
  });

  test('an entry that is not what its name says is copied as found and reported', async () => {
    const txt = attachmentsHotelEntries()[ENTRY.txt]!;
    const broken = Uint8Array.from(txt, (byte, i) => (i === 0 ? byte ^ 1 : byte));
    writeFileSync(file, attachmentsHotel({ [ENTRY.txt]: broken }));
    const result = await copy(at('copy.lila'));
    expect(result['attachmentsDamaged']).toEqual([ENTRY.txt, ENTRY.short].sort());
    expect(hashes(at('copy.lila')).get(ENTRY.txt)).toBe(sha(broken));
    expect((await lila('project', 'copy', file, '--out', at('again.lila'))).out).toContain(`damaged, copied as found: ${ENTRY.txt}`);
  });

  test('--without-attachments leaves out attachments/ only, and attaching again restores the entry', async () => {
    writeFileSync(file, awkward());
    const out = at('bare.lila');
    const result = await copy(out, '--without-attachments');
    expect(result['attachmentsDamaged']).toEqual([]);
    expect(result['attachmentsNotIncluded']).toContain(ENTRY.pdf);
    const expected = hashes(file);
    for (const name of [...expected.keys()]) if (/^(\.\/)?attachments\//.test(name)) expected.delete(name);
    expect(expected.has(FOREIGN)).toBe(false);
    expect(hashes(out)).toEqual(expected);

    const opened = decodeLila(new Uint8Array(readFileSync(out)));
    expect(opened.catalog).toEqual(decodeLila(new Uint8Array(readFileSync(file))).catalog);
    expect((opened.problems ?? []).filter((p) => p.file.startsWith('attachments/'))).toEqual([]);
    expect(await json('catalog', 'show', out, 'document-txt')).toMatchObject({ attachmentState: 'missing' });
    writeFileSync(at('quiet-hours.txt'), attachmentsHotelEntries()[ENTRY.txt]!);
    expect(await json('catalog', 'attach', out, 'document-txt', '--file', at('quiet-hours.txt'), '--base-revision', '1')).toMatchObject({
      attachmentsWritten: [ENTRY.txt],
    });
  });

  test('an existing destination needs --force, and the newer and the read-only are never replaced', async () => {
    for (const name of ['report.lila', 'report.docx']) {
      writeFileSync(at(name), 'mine');
      const refused = await lila('project', 'copy', file, '--out', at(name));
      expect(refused.code).toBe(1);
      expect(readFileSync(at(name), 'utf8')).toBe('mine');
    }
    mkdirSync(at('folder.lila'));
    expect((await lila('project', 'copy', file, '--out', at('folder.lila'), '--force')).err).toContain('directory');
    writeFileSync(at('newer.lila'), zipSync({ 'lila-project.json': strToU8('{"version":4}') }));
    writeFileSync(at('locked.lila'), 'mine');
    chmodSync(at('locked.lila'), 0o444);
    for (const [name, text] of [['newer.lila', 'format version 4'], ['locked.lila', 'read-only']] as const) {
      const before = hashOf(at(name));
      const refused = await lila('project', 'copy', file, '--out', at(name), '--force');
      expect(refused.err).toContain(text);
      expect(refused.code).toBe(1);
      expect(hashOf(at(name))).toBe(before);
    }
    await copy(at('report.lila'), '--force');
    expect(hashes(at('report.lila')).size).toBeGreaterThan(10);
    expect(readdirSync(scratch).sort()).toEqual(['folder.lila', 'hotel.lila', 'locked.lila', 'newer.lila', 'report.docx', 'report.lila']);
  });

  test('the input is never the destination, whatever it is called, with --force or not', async () => {
    mkdirSync(at('sub'));
    linkSync(file, at('hard.lila'));
    symlinkSync(file, at('soft.lila'));
    const before = hashOf(file);
    for (const out of [file, `${scratch}/sub/../hotel.lila`, at('hard.lila'), at('soft.lila')]) {
      for (const force of [[], ['--force']]) {
        expect((await lila('project', 'copy', file, '--out', out, ...force)).code, out).toBe(1);
        expect(hashOf(file)).toBe(before);
      }
    }
    expect(readdirSync(scratch).sort()).toEqual(['hard.lila', 'hotel.lila', 'soft.lila', 'sub']);
  });

  test('a symlink at --out is never written through', async () => {
    writeFileSync(at('other.lila'), 'mine');
    symlinkSync(at('other.lila'), at('link.lila'));
    symlinkSync(at('nowhere'), at('dangling.lila'));
    for (const out of ['link.lila', 'dangling.lila']) expect((await lila('project', 'copy', file, '--out', at(out))).code).toBe(1);
    await copy(at('link.lila'), '--force');
    await copy(at('dangling.lila'), '--force');
    expect(lstatSync(at('link.lila')).isSymbolicLink()).toBe(false);
    expect(readFileSync(at('other.lila'), 'utf8')).toBe('mine');
    expect(readdirSync(scratch)).not.toContain('nowhere');
  });

  test('a damaged input is refused and nothing is created', async () => {
    writeFileSync(file, 'not a zip');
    expect((await lila('project', 'copy', file, '--out', at('copy.lila'))).err).toContain('LILA-ZIP');
    expect(readdirSync(scratch)).toEqual(['hotel.lila']);
  });
});

describe('project limits', () => {
  const limits = (...argv: string[]) => json('project', 'limits', file, ...argv);

  test('printing writes nothing', async () => {
    const before = hashOf(file);
    expect(await limits()).toMatchObject({ limits: { attachmentBytes: 20_971_520, repositoryBytes: 209_715_200 }, changed: false, written: false });
    expect(hashOf(file)).toBe(before);
  });

  test('a lower limit refuses the next attach and removes nothing', async () => {
    const attachments = () => [...hashes(file)].filter(([name]) => name.startsWith('attachments/') && !name.endsWith('.DS_Store')).sort();
    const before = attachments();
    expect(await limits('--attachment-bytes', '10', '--repository-bytes', '1073741824')).toMatchObject({ written: true, wouldUpgrade: false });
    writeFileSync(at('new.txt'), 'x'.repeat(22));
    const refused = await lila('catalog', 'attach', file, 'document-txt', '--file', at('new.txt'), '--base-revision', '1');
    expect(refused.err).toContain('E-ADJUNTO: too-large');
    expect(attachments()).toEqual(before);
    expect((await lila('catalog', 'update', file, 'document-txt', '--base-revision', '1', '--name', 'Renamed')).code).toBe(0);
    expect(attachments()).toEqual(before);
  });

  test('unknown members are kept, and --dry-run writes nothing', async () => {
    const entries = attachmentsHotelEntries();
    const manifest = JSON.parse(strFromU8(entries['lila-project.json']!)) as Record<string, unknown>;
    writeFileSync(file, attachmentsHotel({ 'lila-project.json': strToU8(JSON.stringify({ ...manifest, limits: { future: 'x', attachmentBytes: 5 } })) }));
    const before = hashOf(file);
    expect(await limits('--repository-bytes', '7', '--dry-run')).toMatchObject({ changed: true, written: false });
    expect(hashOf(file)).toBe(before);
    await limits('--repository-bytes', '7');
    expect(JSON.parse(strFromU8(unzipSync(new Uint8Array(readFileSync(file)))['lila-project.json']!))).toMatchObject({
      limits: { future: 'x', attachmentBytes: 5, repositoryBytes: 7 },
    });
    expect(await limits('--repository-bytes', '7')).toMatchObject({ changed: false, written: false });
    expect((await lila('project', 'limits', file, '--repository-bytes', '7')).out).toContain('already has these limits');
  });

  test.each(['0', '1073741825', 'abc', '1e3', ' 5', '', '1.5', '05', '0x10'])('%j is refused and nothing is written', async (value) => {
    const before = hashOf(file);
    for (const option of ['--attachment-bytes', '--repository-bytes']) {
      const refused = await lila('project', 'limits', file, `${option}=${value}`);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain(option);
    }
    expect((await lila('project', 'limits', file, '--attachment-bytes', '-1')).code).toBe(1);
    expect(hashOf(file)).toBe(before);
  });

  test('a version 1 file becomes version 3 only when a limit is set, and the output says so', async () => {
    const model = attachmentsHotelEntries()['processes/front-desk/model.bpmn']!;
    const manifest = { version: 1, id: 'p', name: 'P', model: { id: 'm', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} };
    writeFileSync(file, zipSync({ 'lila-project.json': strToU8(JSON.stringify(manifest)), 'model.bpmn': model }));
    const before = hashOf(file);
    expect((await lila('project', 'limits', file)).out).not.toContain('version 3');
    expect(hashOf(file)).toBe(before);
    expect((await lila('project', 'limits', file, '--attachment-bytes', '10')).out).toContain('repository version 3');
    expect(await json('project', 'show', file)).toMatchObject({ formatVersion: 3 });
    expect(await limits()).toMatchObject({ limits: { attachmentBytes: 10 } });
  });
});
