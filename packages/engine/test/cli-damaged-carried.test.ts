/**
 * #1367: a write that keeps an entry that does not match its CRC-32 stores it under a valid one, so
 * nothing reports it afterwards: that write names it. Through `main()` on files on disk.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { readZip } from '../src/project/zip.js';
import { ATTACHMENT, damagedHotel, MAP } from './project/fixtures/damaged-hotel.js';

let scratch: string;
let file: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-damaged-'));
  file = at('hotel.lila');
  writeFileSync(file, damagedHotel());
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

async function lila(...argv: string[]): Promise<{ out: string; err: string }> {
  stdout.length = 0;
  stderr.length = 0;
  const code = await main(argv);
  expect(code, stderr.join('\n')).toBe(0);
  return { out: stdout.join('\n'), err: stderr.join('\n') };
}

const kept = (path: string): Buffer[] => {
  const entries = readZip(new Uint8Array(readFileSync(path)), (name) => expect.fail(`${name} has a wrong CRC-32`));
  return [MAP, ATTACHMENT].map((name) => Buffer.from(entries[name]!));
};
const damagedBytes = (): Buffer[] => {
  const entries = readZip(new Uint8Array(damagedHotel()), () => {});
  return [MAP, ATTACHMENT].map((name) => Buffer.from(entries[name]!));
};

const EN = `the write kept damaged entries as found: ${ATTACHMENT}, ${MAP}. They now have a valid checksum, so opening the project will not report them again`;
const ES = `la escritura conservó entradas dañadas tal como estaban: ${ATTACHMENT}, ${MAP}. Ahora tienen una suma de verificación válida`;
const said = (text: string): number => text.split(/kept damaged entries|conservó entradas dañadas/).length - 1;

/** A project with a scenario to run, with the same two damaged entries. */
const pedido = (): Uint8Array =>
  damagedHotel({ base: unzipSync(new Uint8Array(readFileSync(new URL('../../../examples/pedido.lila', import.meta.url)))) });

describe('a write says which damaged entries it carried (#1367)', () => {
  test('project copy names them once, keeps their bytes, and a copy of the copy has nothing to say', async () => {
    const first = await lila('project', 'copy', file, '--out', at('copy.lila'));
    expect(first.err).toContain(EN);
    expect(said(first.err + first.out)).toBe(1);
    expect(kept(at('copy.lila'))).toEqual(damagedBytes());
    const second = await lila('project', 'copy', at('copy.lila'), '--out', at('again.lila'));
    expect(said(second.err + second.out)).toBe(0);
  });

  test('a command that edits says it once, and the next write has nothing to say', async () => {
    const first = await lila('catalog', 'create', file, '--type', 'role', '--name', 'Auditor');
    expect(first.err).toContain(EN);
    expect(said(first.err + first.out)).toBe(1);
    expect(kept(file)).toEqual(damagedBytes());
    const second = await lila('catalog', 'create', file, '--type', 'role', '--name', 'Porter');
    expect(said(second.err + second.out)).toBe(0);
  });

  test('run --save says it too', async () => {
    writeFileSync(file, pedido());
    const first = await lila('run', file, 'as-is', '--seed', '1', '--replications', '1', '--save');
    expect(first.err).toContain(EN);
    expect(said(first.err + first.out)).toBe(1);
    expect(kept(file)).toEqual(damagedBytes());
    expect(said((await lila('run', file, 'as-is', '--seed', '2', '--replications', '1', '--save')).err)).toBe(0);
  });

  test('--json carries the names, and the sentence follows the language of the command', async () => {
    const { out, err } = await lila('project', 'copy', file, '--out', at('copy.lila'), '--json');
    expect((JSON.parse(out) as { damagedCarried: string[] }).damagedCarried).toEqual([ATTACHMENT, MAP]);
    expect(said(err)).toBe(1);
    const written = await lila('catalog', 'create', file, '--type', 'role', '--name', 'Auditor', '--json', '--locale', 'es');
    expect((JSON.parse(written.out) as { damagedCarried: string[] }).damagedCarried).toEqual([ATTACHMENT, MAP]);
    expect(written.err).toContain(ES);
    const after = await lila('catalog', 'create', file, '--type', 'role', '--name', 'Porter', '--json', '--lang', 'es');
    expect(after.out).not.toContain('damagedCarried');
    expect(after.err).toBe('');
  });

  test('a dry run and a read say nothing of it', async () => {
    for (const argv of [['catalog', 'create', file, '--type', 'role', '--name', 'Auditor', '--dry-run', '--json'], ['catalog', 'list', file, '--json']]) {
      const { out, err } = await lila(...argv);
      expect(out).not.toContain('damagedCarried');
      expect(said(err)).toBe(0);
    }
  });

  test('an entry the write leaves out is not named', async () => {
    const { out, err } = await lila('project', 'copy', file, '--out', at('bare.lila'), '--without-attachments', '--json');
    expect((JSON.parse(out) as { damagedCarried: string[] }).damagedCarried).toEqual([MAP]);
    expect(err).not.toContain(ATTACHMENT);
    const pruned = await lila('catalog', 'attachments', file, '--prune', '--json');
    expect((JSON.parse(pruned.out) as { damagedCarried: string[] }).damagedCarried).toEqual([MAP]);
  });

  test('the sentence lists twenty names and counts the rest; --json lists them all', async () => {
    const entries = unzipSync(damagedHotel({ damaged: false }));
    for (let i = 10; i < 40; i++) entries[`maps/more-${i}.json`] = strToU8('half a map');
    const bytes = Buffer.from(zipSync(entries, { level: 0 }));
    for (let at = bytes.indexOf('half a map'); at !== -1; at = bytes.indexOf('half a map', at + 1)) bytes[at]! ^= 1;
    writeFileSync(file, bytes);
    const { out, err } = await lila('project', 'copy', file, '--out', at('copy.lila'), '--json');
    expect((JSON.parse(out) as { damagedCarried: string[] }).damagedCarried).toHaveLength(30);
    expect(err).toContain('maps/more-29.json, and 10 more. ');
    expect(err).not.toContain('maps/more-30.json');
  });

  test('an archive without damage prints what it did', async () => {
    writeFileSync(file, damagedHotel({ damaged: false }));
    const { out, err } = await lila('project', 'copy', file, '--out', at('copy.lila'), '--json');
    expect(Object.keys(JSON.parse(out) as object)).toEqual(['file', 'attachmentsNotIncluded', 'attachmentsDamaged']);
    expect(said(err)).toBe(0);
  });
});
