/**
 * #1295: the numbers of a delete (RM-10 § 5.3) — `qualityUses` and `unreadableRecords` — in
 * `qualityUses`, in the delete of a catalog object, a process and a version, and in the CLI, on
 * `quality-hotel.ts` over `versions-hotel.ts`. No clock: no number depends on the day. Needs `dist/`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { main } from '../../src/cli.js';
import { isQualityEntry, qualityUses } from '../../src/project/index.js';
import { RECONCILIATION } from './fixtures/risk-hotel.js';
import { SHIFT_SUPERVISOR } from './fixtures/hotel.js';
import { AUDIT_DONE, CHECK_IN, FINDING, PHOTO, qualityHotel, SAVED_VERSION } from './fixtures/quality-hotel.js';
import { versionsQualityLila } from './fixtures/quality-versions.js';

describe('qualityUses', () => {
  const uses = (deleted: Parameters<typeof qualityUses>[1], document = qualityHotel()): number => qualityUses(document, deleted).qualityUses;
  const cards = [{ id: SAVED_VERSION, process: CHECK_IN }] as never;

  it('counts each record once, by what it names', () => {
    const document = { ...qualityHotel(), versions: cards };
    expect(uses({ object: { type: 'control', id: RECONCILIATION } }, document)).toBe(2);
    expect(uses({ object: { type: 'role', id: SHIFT_SUPERVISOR } }, document)).toBe(4);
    expect(uses({ object: { type: 'document', id: PHOTO } }, document)).toBe(1);
    expect(uses({ process: CHECK_IN }, document)).toBe(1);
    expect(uses({ versions: [SAVED_VERSION] }, document)).toBe(2);
    expect(uses({ process: CHECK_IN, versions: [SAVED_VERSION] }, document)).toBe(3);
    expect(uses({}, document)).toBe(0);
  });

  it('leaves out what resolved to nothing before the delete', () => {
    // No card of the version, or a card of another process: the entry names nothing.
    expect(uses({ versions: [SAVED_VERSION] })).toBe(0);
    expect(uses({ versions: [SAVED_VERSION] }, { ...qualityHotel(), versions: [{ id: SAVED_VERSION, process: 'process-other' }] as never })).toBe(0);
    // An id of another type: `ownerRef` takes a role, `evidenceRefs` documents, `about` a risk or a control.
    expect(uses({ object: { type: 'system', id: SHIFT_SUPERVISOR } })).toBe(0);
    expect(uses({ object: { type: 'system', id: PHOTO } })).toBe(0);
    const record = { formatVersion: 1, type: 'quality-audit', id: AUDIT_DONE, name: 'A', state: 'planned', about: [{ object: { type: 'role', id: SHIFT_SUPERVISOR } }] } as const;
    expect(uses({ object: { type: 'role', id: SHIFT_SUPERVISOR } }, { ...qualityHotel(), qualityRecords: [record] })).toBe(0);
    expect(uses({ object: { type: 'control', id: RECONCILIATION } }, { ...qualityHotel(), qualityRecords: [record] })).toBe(0);
  });

  it('counts the record files that are excluded, not the switch', () => {
    const problems = [{ file: 'records/quality-action/bad.json', message: '' }, { file: 'records/quality.json', message: '' }];
    expect(qualityUses({ problems }, {})).toEqual({ qualityUses: 0, unreadableRecords: 1 });
  });
});

const scratch = mkdtempSync(join(tmpdir(), 'lila-quality-deletes-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

async function fixture(extra: Record<string, string> = {}, records?: []): Promise<string> {
  const file = join(scratch, `hotel-${count++}.lila`);
  // Billing is called by no one once the call activities are cut, so both processes can be deleted.
  const entries = unzipSync(await versionsQualityLila(extra, records));
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith('processes/') && name.endsWith('.bpmn')) {
      entries[name] = strToU8(new TextDecoder().decode(bytes).replace(/ calledElement="[^"]*"/g, ''));
    }
  }
  writeFileSync(file, zipSync(entries));
  return file;
}

async function lila(...argv: string[]): Promise<string> {
  const out: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  try {
    expect(await main(argv), out.join('\n')).toBe(0);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return out.join('\n');
}

const recordFiles = (file: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(unzipSync(new Uint8Array(readFileSync(file))))
      .filter(([name]) => isQualityEntry(name))
      .map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')]),
  );

/** `[what, arguments after the file, qualityUses]`; `null` for no member. */
const DELETES: readonly (readonly [string, (file: string) => string[], number | null])[] = [
  ['the control', (file) => ['catalog', 'delete', file, RECONCILIATION, '--remove-references'], 2],
  ['the role', (file) => ['catalog', 'delete', file, SHIFT_SUPERVISOR, '--remove-references'], 4],
  ['the photo', (file) => ['catalog', 'delete', file, PHOTO, '--drop-evidence'], 1],
  ['an object no record names', (file) => ['catalog', 'delete', file, 'system-h0pms00000a1', '--remove-references'], null],
  ['the process', (file) => ['process', 'delete', file, 'check-in'], 1],
  ['the process and its versions', (file) => ['process', 'delete', file, 'check-in', '--delete-versions'], 3],
  ['the version', (file) => ['process', 'version', 'delete', file, SAVED_VERSION], 2],
];

/** A released version is not deleted: archive it first. */
async function ready(argv: (file: string) => string[], extra: Record<string, string> = {}, records?: []): Promise<string> {
  const file = await fixture(extra, records);
  if (argv(file)[1] === 'version') await lila('process', 'version', 'set', file, SAVED_VERSION, '--state', 'archived');
  return file;
}

describe('the answer of a delete', () => {
  it.each(DELETES)('%s: the numbers, on a dry run too, and no record changes', async (_what, argv, uses) => {
    for (const broken of [false, true]) {
      const file = await ready(argv, broken ? { 'records/quality-action/bad.json': '{' } : {});
      const numbers = { ...(uses === null ? {} : { qualityUses: uses }), ...(broken ? { unreadableRecords: 1 } : {}) };
      const bytes = readFileSync(file);
      const records = recordFiles(file);
      const of = (answer: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(answer).filter(([name]) => name === 'qualityUses' || name === 'unreadableRecords'));
      expect(of(JSON.parse(await lila(...argv(file), '--dry-run', '--json')))).toEqual(numbers);
      expect(readFileSync(file).equals(bytes)).toBe(true);
      const dry = await lila(...argv(file), '--dry-run');
      expect(of(JSON.parse(await lila(...argv(file), '--json')))).toEqual(numbers);
      expect(recordFiles(file)).toEqual(records);
      expect(dry.includes('quality record')).toBe(uses !== null || broken);
      // No name or id of a record.
      for (const id of [AUDIT_DONE, FINDING, 'quality-action', 'Front desk']) expect(dry).not.toContain(id);
    }
  }, 60_000);

  it('says nothing without records', async () => {
    for (const [, argv] of DELETES) {
      const file = await ready(argv, {}, []);
      const said = `${await lila(...argv(file), '--dry-run')}${await lila(...argv(file), '--dry-run', '--json')}`;
      expect(said).not.toMatch(/qualityUses|unreadableRecords|quality record/);
    }
  }, 60_000);

  it('is a line per number, in the language of the call, with the switch off too', async () => {
    const file = await fixture({ 'records/quality.json': '{"formatVersion":1,"enabled":false}', 'records/quality-action/bad.json': '{' });
    const one = ['catalog', 'delete', file, PHOTO, '--drop-evidence', '--dry-run'];
    const two = ['process', 'delete', file, 'check-in', '--delete-versions', '--dry-run'];
    expect(await lila(...one)).toContain('Named by 1 quality record.\n1 file of quality records could not be read and may name it.');
    expect(await lila(...two)).toContain('  Named by 3 quality records.\n  1 file of quality records could not be read and may name it.');
    expect(await lila(...one, '--lang', 'es')).toContain('Lo nombra 1 registro de calidad.\n1 archivo de registros de calidad no se pudo leer y podría nombrarlo.');
    expect(await lila(...two, '--lang', 'es')).toContain('Lo nombran 3 registros de calidad.');
  });
});
