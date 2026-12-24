/**
 * What a path the person names may not be (#1362): a destination that is there and is not a regular
 * file is never replaced, and a parent that is not a folder is refused in Lila's words. Through
 * `main()`, on FIFOs and sockets made in a temporary folder.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { assertReplaceableFile } from '../src/cli-shared.js';
import { attachmentsHotel } from './project/fixtures/attachments-hotel.js';

const example = (name: string): string => fileURLToPath(new URL(`../../../examples/${name}`, import.meta.url));

let scratch: string;
let server: Server | undefined;
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-out-'));
  writeFileSync(at('hotel.lila'), attachmentsHotel());
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  server?.close();
  server = undefined;
  rmSync(scratch, { recursive: true, force: true });
});

const at = (name: string): string => join(scratch, name);

async function lila(...argv: string[]): Promise<{ code: number; err: string }> {
  stderr.length = 0;
  const code = await main(argv);
  return { code, err: stderr.join('\n') };
}

/** Every command that writes the file the person names. */
const WRITERS: readonly (readonly [string, (out: string, force: boolean) => string[]])[] = [
  ['export diagram', (out, force) => ['export', 'diagram', example('pedido.lila'), '--out', out, ...(force ? ['--force'] : [])]],
  ['export doc', (out, force) => ['export', 'doc', example('pedido.lila'), '--format', 'html', '--out', out, ...(force ? ['--force'] : [])]],
  ['catalog export', (out, force) => ['catalog', 'export', example('pedido.lila'), '--out', out, ...(force ? ['--force'] : [])]],
  ['catalog extract', (out, force) => ['catalog', 'extract', at('hotel.lila'), 'document-x9d2k7m4q1wa', '--out', out, ...(force ? ['--force'] : [])]],
  ['project copy', (out, force) => ['project', 'copy', at('hotel.lila'), '--out', out, ...(force ? ['--force'] : [])]],
  ['project create', (out, force) => ['project', 'create', out, '--name', 'Orders', '--bpmn', example('pedido/model.bpmn'), ...(force ? ['--force'] : [])]],
  ['run --json', (out) => ['run', example('pedido.lila'), 'as-is', '--replications', '1', '--json', out]],
  ['run --xlsx', (out) => ['run', example('pedido.lila'), 'as-is', '--replications', '1', '--xlsx', out]],
];

/** A name each writer takes: the extension decides the format, or is required. */
const nameFor = (writer: string): string =>
  writer.startsWith('project') ? 'node.lila' : writer === 'catalog export' ? 'node.xlsx' : 'node.out';

describe.skipIf(process.platform === 'win32')('a destination that is not a regular file', () => {
  test.each(WRITERS)('%s refuses a FIFO, with and without --force', async (writer, argv) => {
    const out = at(nameFor(writer));
    execFileSync('mkfifo', [out]);
    const before = readdirSync(scratch);
    for (const force of [false, true]) {
      const { code, err } = await lila(...argv(out, force));
      expect({ code, err }).toEqual({ code: 1, err: expect.stringContaining(`cannot write ${out}: it is not a regular file`) });
      expect(lstatSync(out).isFIFO()).toBe(true);
    }
    expect(readdirSync(scratch)).toEqual(before);
  });

  test('a socket is refused, in Spanish too', async () => {
    const out = at('socket.svg');
    server = createServer();
    await new Promise<void>((done) => server!.listen(out, done));
    const { code, err } = await lila('export', 'diagram', example('pedido.lila'), '--out', out, '--force', '--lang', 'es');
    expect(code).toBe(1);
    expect(err).toContain(`no se puede escribir ${out}: no es un archivo normal`);
    expect(lstatSync(out).isSocket()).toBe(true);
  });

  test('a folder is refused with and without --force', async () => {
    const out = at('folder.svg');
    mkdirSync(out);
    for (const force of [[], ['--force']]) {
      const { code, err } = await lila('export', 'diagram', example('pedido.lila'), '--out', out, ...force);
      expect(code).toBe(1);
      expect(err).toContain(`cannot write ${out}: a directory with that name exists.`);
    }
    expect(readdirSync(out)).toEqual([]);
  });

  test('run --csv refuses a FIFO among its files and publishes no CSV', async () => {
    const out = at('results');
    mkdirSync(out);
    execFileSync('mkfifo', [join(out, 'elements.csv')]);
    const { code, err } = await lila('run', example('pedido.lila'), 'as-is', '--replications', '1', '--csv', out);
    expect(code).toBe(1);
    expect(err).toContain('it is not a regular file');
    expect(readdirSync(out)).toEqual(['elements.csv']);
    expect(lstatSync(join(out, 'elements.csv')).isFIFO()).toBe(true);
  });

  test('a symlink is replaced by --force, never written through', async () => {
    writeFileSync(at('kept.txt'), 'kept');
    mkdirSync(at('dir'));
    for (const target of ['kept.txt', 'dir', 'nowhere']) {
      const link = at(`to-${target}.svg`);
      symlinkSync(at(target), link);
      expect((await lila('export', 'diagram', example('pedido.lila'), '--out', link)).err).toContain('already exists');
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect((await lila('export', 'diagram', example('pedido.lila'), '--out', link, '--force')).code).toBe(0);
      expect(lstatSync(link).isFile()).toBe(true);
    }
    expect(readFileSync(at('kept.txt'), 'utf8')).toBe('kept');
    expect(readdirSync(at('dir'))).toEqual([]);
  });

  test.each(WRITERS)('%s refuses a symlink that leads to a FIFO or a socket', async (writer, argv) => {
    execFileSync('mkfifo', [at('pipe')]);
    server = createServer();
    await new Promise<void>((done) => server!.listen(at('sock'), done));
    for (const target of ['pipe', 'sock']) {
      const link = at(`${target}-${nameFor(writer)}`);
      symlinkSync(at(target), link);
      for (const force of [false, true]) {
        const { code, err } = await lila(...argv(link, force));
        expect(code).toBe(1);
        // `project create` without --force says that the path is taken, as for any symlink.
        expect(err).toContain(writer === 'project create' && !force ? 'already exists' : 'it is not a regular file');
        expect(readlinkSync(link)).toBe(at(target));
      }
    }
    expect(lstatSync(at('pipe')).isFIFO()).toBe(true);
    expect(lstatSync(at('sock')).isSocket()).toBe(true);
  });

  // The check alone, which writes nothing: an export is never run on a path of the system.
  test('a symlink directly in /dev is refused whatever it leads to', () => {
    expect(() => assertReplaceableFile('/dev/stderr')).toThrow('it is not a regular file');
  });

  test('project create, which follows a symlink, refuses one that leads to a FIFO', async () => {
    execFileSync('mkfifo', [at('pipe.lila')]);
    symlinkSync(at('pipe.lila'), at('link.lila'));
    const { code, err } = await lila('project', 'create', at('link.lila'), '--name', 'Orders', '--bpmn', example('pedido/model.bpmn'), '--force');
    expect(code).toBe(1);
    expect(err).toContain('it is not a regular file');
    expect(lstatSync(at('pipe.lila')).isFIFO()).toBe(true);
  });
});

describe('a parent that is not a folder', () => {
  test.each(WRITERS)('%s says so at any depth, with no errno', async (writer, argv) => {
    writeFileSync(at('report.txt'), 'kept');
    const before = readdirSync(scratch);
    for (const below of [[], ['a', 'b']]) {
      const { code, err } = await lila(...argv(join(at('report.txt'), ...below, nameFor(writer)), true));
      expect(code).toBe(1);
      expect(err).toContain(`cannot write into ${at('report.txt')}: it is a file, not a directory.`);
      // Without the paths: the name of the temporary folder is random.
      expect(err.replaceAll(scratch, '')).not.toMatch(/\b(EACCES|EEXIST|EISDIR|ELOOP|ENAMETOOLONG|ENOENT|ENOTDIR)\b|mkdir/);
    }
    expect(readdirSync(scratch)).toEqual(before);
    expect(readFileSync(at('report.txt'), 'utf8')).toBe('kept');
  });

  test('in Spanish, and for the folder of the CSV files', async () => {
    writeFileSync(at('report.txt'), 'kept');
    const said = `no se puede escribir dentro de ${at('report.txt')}: es un archivo, no un directorio.`;
    const svg = await lila('export', 'diagram', example('pedido.lila'), '--out', join(at('report.txt'), 'x.svg'), '--lang', 'es');
    expect(svg.err).toContain(said);
    for (const out of [at('report.txt'), join(at('report.txt'), 'csv')]) {
      const run = await lila('run', example('pedido.lila'), 'as-is', '--replications', '1', '--csv', out, '--lang', 'es');
      expect(run.code).toBe(1);
      expect(run.err).toContain(said);
    }
  });

  test.skipIf(process.platform === 'win32')('a symlink to nothing is not a folder either', async () => {
    symlinkSync(at('nowhere'), at('gone'));
    const { code, err } = await lila('export', 'diagram', example('pedido.lila'), '--out', join(at('gone'), 'x.svg'));
    expect(code).toBe(1);
    expect(err).toContain(`cannot write into ${at('gone')}`);
    expect(readdirSync(scratch).sort()).toEqual(['gone', 'hotel.lila']);
  });
});
