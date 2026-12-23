/**
 * #1231: the six version operations over a `.lila` (`project-fs/versions.ts`) and
 * `lila process version …`, on the fixture `versions-hotel.ts`. The processes are real ones (needs `dist/`).
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';

import { messages } from '../../src/messages/index.js';
import { versionCardText, type VersionCard } from '../../src/project/versions.js';
import { onLilaProcessOpened } from '../../src/project-fs/input.js';
import { lilaVersionCreate, lilaVersionRecover } from '../../src/project-fs/index.js';
import { ARCHIVED, BILLING_2026, cardEntry, frozenEntry, GONE, RELEASED, versionsHotel, versionsHotelLila } from '../project/fixtures/versions-hotel.js';

const bin = fileURLToPath(new URL('../../bin/lila.js', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'lila-version-commands-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const hotel = await versionsHotel();
let count = 0;
async function fixture(extra: Parameters<typeof versionsHotelLila>[0] = {}): Promise<string> {
  const file = join(scratch, `hotel-${count++}.lila`);
  writeFileSync(file, await versionsHotelLila(extra));
  return file;
}
function lila(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    execFile(process.execPath, [bin, 'process', 'version', ...argv], { maxBuffer: 1 << 26 }, (error, out, err) =>
      done({ code: error === null ? 0 : Number(error.code), out, err }),
    );
  });
}
async function json(...argv: string[]): Promise<Record<string, any>> {
  const ran = await lila(...argv, '--json');
  expect(ran.code, ran.err).toBe(0);
  return JSON.parse(ran.out) as Record<string, any>;
}

describe('lila process version', () => {
  it.each(['en', 'es'] as const)('has each of its usage lines once in %s', (locale) => {
    const lines = messages(locale).cli.usage().split('\n').filter((line) => line.includes('lila process version '));
    expect(lines.map((line) => line.trim().split(' ')[3])).toEqual(['list', 'show', 'create', 'set', 'delete', 'recover']);
  });

  it('says what a dry run would save, what `--as process` does not use, and what `--as` accepts', async () => {
    const file = await fixture();
    const dry = (await lila('recover', file, RELEASED, '--as', 'draft', '--save-draft-as', 'x', '--dry-run')).out;
    expect(dry).toContain('would be saved as the version "x"');
    expect(dry).not.toContain('draft saved');
    for (const option of [['--discard-draft'], ['--save-draft-as', 'x']]) {
      expect((await json('recover', file, GONE, '--as', 'process', ...option, '--dry-run'))['warnings']).toEqual([expect.stringContaining('was not used')]);
    }
    expect(await lila('recover', file, GONE, '--as', 'x')).toMatchObject({ code: 1, err: expect.stringContaining('E-VERSION: "as" is not valid.') });
  }, 60_000);

  it('lists the fixture newest first, and shows one card', async () => {
    const file = await fixture();
    const list = await json('list', file, '--today', '2027-01-01');
    expect(list['today']).toBe('2027-01-01');
    expect(list['versions'].map((v: any) => [v.name, v.expired, v.integrity])).toEqual([
      ['1.0', false, 'unchecked'],
      ['Billing 2026', true, 'unchecked'],
      ['Before the audit', false, 'unchecked'],
      ['2025', false, 'unchecked'],
    ]);
    expect(list['versions'][3]).toMatchObject({ processName: 'Night audit', processDeleted: true });
    expect((await json('list', file, '--check')).versions.map((v: any) => v.integrity)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect((await json('list', file, '--process', 'check-in')).versions.map((v: any) => v.id)).toEqual([RELEASED, ARCHIVED]);
    expect((await lila('list', file, '--process', 'nope')).err).toContain('has no process "nope"; its processes are: check-in');
    const text = (await lila('list', file, '--today', '2027-01-01')).out;
    expect(text).toContain('Night audit (deleted process)');
    expect(text).toContain('Expired: it was valid until 2026-12-31.');
    expect(text).toContain('Two copies edited apart');
    const shown = await json('show', file, ARCHIVED);
    expect(shown['version']).toMatchObject({ id: ARCHIVED, integrity: 'ok', files: [{ name: 'model.bpmn', integrity: 'ok' }, { name: 'as-is.scenario.json' }] });
    expect(await lila('show', file, 'x', '--lang', 'es')).toMatchObject({ code: 1, err: expect.stringContaining('E-VERSION: no hay ninguna versión x.') });
  }, 60_000);

  it('creates with the size of a dry run, and refuses a second time', async () => {
    const file = await fixture();
    const before = readFileSync(file);
    const dry = await json('create', file, '--name', '1.1', '--process', 'check-in', '--dry-run');
    expect(dry).toMatchObject({ written: false, bytes: 6498, leftOut: [] });
    expect(Math.abs(dry['packed'] - 2634)).toBeLessThanOrEqual(16);
    expect(dry).not.toHaveProperty('id');
    expect(readFileSync(file).equals(before)).toBe(true);
    const made = await json('create', file, '--name', '1.1', '--process', 'check-in');
    expect(readFileSync(file).length - before.length).toBe(made['packed']);
    for (const extra of [[], ['--dry-run']]) {
      const again = await lila('create', file, '--name=-=x', '--process', 'check-in', ...extra);
      expect(again).toMatchObject({ code: 1, err: expect.stringContaining('nothing changed since the version "1.1"') });
    }
  }, 60_000);

  it('gives states and dates, and refuses the invalid ones with nothing written', async () => {
    const file = await fixture();
    expect((await json('set', file, BILLING_2026, '--state', 'archived'))['notice']).toContain('does not prove an approval');
    await json('set', file, ARCHIVED, '--state', 'draft');
    const before = readFileSync(file);
    for (const [args, text] of [
      [[RELEASED, '--state', 'draft'], 'a version cannot go from Released to Draft.'],
      [[ARCHIVED, '--state', 'released'], `"1.0" (${RELEASED}) is released`],
      [[RELEASED, '--valid-until', '2026-02-30'], 'E-VERSION: "validUntil" is not valid.'],
      [[RELEASED, '--valid-until', '2030-01-01', '--clear-valid-until'], 'not both'],
    ] as const) {
      for (const extra of [[], ['--dry-run']]) {
        expect(await lila('set', file, ...args, ...extra)).toMatchObject({ code: 1, err: expect.stringContaining(text) });
      }
    }
    expect(readFileSync(file).equals(before)).toBe(true);
    expect((await json('set', file, ARCHIVED, '--state', 'released', '--archive-previous'))['archived']).toEqual([RELEASED]);
  }, 90_000);

  it('deletes and recovers, with the ids `constructor` and `draft`', async () => {
    const file = await fixture();
    expect(await lila('delete', file, RELEASED)).toMatchObject({ code: 1, err: expect.stringContaining('archive it first') });
    expect((await lila('delete', file, ARCHIVED)).out).toContain('This cannot be undone.');
    expect(Object.keys(unzipSync(readFileSync(file))).filter((name) => name.includes(ARCHIVED))).toEqual([]);
    expect((await lila('show', file, 'draft')).err).toContain('there is no version draft.');
    expect(await lila('recover', file, RELEASED, '--as', 'draft')).toMatchObject({ code: 1, err: expect.stringContaining('the current draft is not saved') });
    expect((await lila('recover', file, RELEASED, '--as', 'draft', '--discard-draft', '--save-draft-as', 'x')).code).toBe(1);
    const recovered = await json('recover', file, RELEASED, '--as', 'draft', '--save-draft-as', '1.1');
    expect(recovered).toMatchObject({ process: 'check-in', draftLeftOut: [], leftOut: [] });
    expect((await json('list', file))['total']).toBe(4);
    expect(Buffer.from(unzipSync(readFileSync(file))['processes/check-in/model.bpmn']!).toString()).toBe(hotel.files[frozenEntry(RELEASED, 'model.bpmn')]);
    expect((await json('recover', file, GONE, '--as', 'process'))['process']).toBe('night-audit-2025');

    // A card whose id is `draft`.
    const card = hotel.cards.find((c) => c.id === ARCHIVED)!;
    const odd = await fixture({
      [cardEntry('draft')]: versionCardText({ ...card, id: 'draft' }),
      ...Object.fromEntries(card.files.map((f) => [frozenEntry('draft', f.name), hotel.files[frozenEntry(ARCHIVED, f.name)]!])),
    });
    expect((await json('show', odd, 'draft'))['version']).toMatchObject({ integrity: 'ok' });
    await json('set', odd, 'draft', '--note', 'n');
    await json('recover', odd, 'draft', '--as', 'process');
    await json('delete', odd, 'draft');
  }, 90_000);

  it('says what a version or a saved draft leaves out, and will not overwrite an unreadable scenario', async () => {
    const file = await fixture({ 'processes/check-in/to-be.scenario.json': 'not json' });
    expect((await json('create', file, '--name', 'partial', '--process', 'check-in', '--dry-run'))['leftOut']).toEqual(['to-be.scenario.json']);
    const saved = await json('recover', file, ARCHIVED, '--as', 'process', '--dry-run');
    expect(saved['leftOut']).toEqual([]);
    for (const extra of [[], ['--dry-run']]) {
      const refused = await lila('recover', file, RELEASED, '--as', 'draft', '--discard-draft', ...extra);
      expect(refused.err).toContain('processes/check-in/to-be.scenario.json could not be read and would be overwritten');
    }
    expect((await json('recover', file, ARCHIVED, '--as', 'draft', '--save-draft-as', 'partial'))['draftLeftOut']).toEqual(['to-be.scenario.json']);
    const changed = await fixture({ [frozenEntry(RELEASED, 'to-be.scenario.json')]: '[' });
    expect((await lila('recover', changed, RELEASED, '--as', 'process')).out).toContain('Left out, because they could not be read: to-be.scenario.json.');
  }, 90_000);

  it('warns that a model that was not UTF-8 is frozen with replacement characters', async () => {
    const model = Buffer.from(unzipSync(await versionsHotelLila())['processes/check-in/model.bpmn']!).toString().replace('Verify booking', 'Verify caf\u00e9');
    const file = await fixture({ 'processes/check-in/model.bpmn': Buffer.from(model, 'latin1') });
    const made = await json('create', file, '--name', 'x', '--process', 'check-in', '--lang', 'es');
    expect(made['warnings']).toEqual([expect.stringContaining('U+FFFD')]);
    // Over that file, `x` already holds the text: saving it again is `no-changes` (§ 5 step 2).
    const again = await fixture({ 'processes/check-in/model.bpmn': Buffer.from(model, 'latin1') });
    const recovered = await json('recover', again, RELEASED, '--as', 'draft', '--save-draft-as', 'y', '--dry-run');
    expect(recovered['warnings']).toEqual([expect.stringContaining('U+FFFD')]);
  }, 60_000);

  it('upgrades a version 1 project, and prints no control character of a crafted card', async () => {
    const v1 = join(scratch, 'v1.lila');
    writeFileSync(v1, readFileSync(new URL('../../../../examples/pedido.lila', import.meta.url)));
    const made = await json('create', v1, '--name', '=1');
    expect(made).toMatchObject({ wouldUpgrade: true, note: expect.stringContaining('version 3') });
    expect((await json('list', v1))['total']).toBe(1);
    const card = hotel.cards.find((c) => c.id === ARCHIVED)!;
    const crafted = await fixture({ [cardEntry(ARCHIVED)]: versionCardText({ ...card, note: 'a\u001b[2Jb\u0007' }) });
    for (const args of [['list', crafted], ['show', crafted, ARCHIVED], ['delete', crafted, ARCHIVED, '--dry-run']]) {
      const { out } = await lila(...args);
      // `delete` prints the name only, not the note.
      if (args[0] !== 'delete') expect(out).toContain('a\\u{1b}[2Jb');
      // eslint-disable-next-line no-control-regex
      expect(out).not.toMatch(/[\u001b\u0007]/);
    }
  }, 60_000);

  it('two processes that create at once lose no version', async () => {
    const file = await fixture();
    const ran = await Promise.all(['a', 'b'].map((name) => lila('create', file, '--name', name, '--process', 'check-in')));
    const written = ran.filter((r) => r.code === 0).length;
    expect(written).toBeGreaterThanOrEqual(1);
    for (const refused of ran.filter((r) => r.code !== 0)) expect(refused.err).toMatch(/changed on disk|nothing changed|being saved/);
    expect((await json('list', file))['total']).toBe(4 + written);
  }, 60_000);

  it('refuses a write over a file another program changed after it was read', async () => {
    for (const work of [
      (file: string) => lilaVersionCreate({ file, name: 'a', process: 'check-in' }),
      (file: string) => lilaVersionRecover({ file, id: GONE, as: 'process' }),
    ]) {
      const file = await fixture();
      const other = await versionsHotelLila({ 'kept/other.txt': 'other' });
      const stop = onLilaProcessOpened(() => writeFileSync(file, other));
      await expect(work(file)).rejects.toMatchObject({ code: 'E-CAMBIO-EXTERNO' });
      stop();
      expect(readFileSync(file).equals(Buffer.from(other))).toBe(true);
    }
  }, 60_000);

  it('lists and checks 1,000 versions well under 5 s', async () => {
    const entries = unzipSync(await versionsHotelLila());
    const card = hotel.cards.find((c) => c.id === RELEASED)!;
    const texts = card.files.map((f) => [f.name, hotel.files[frozenEntry(RELEASED, f.name)]!] as const);
    for (let i = 0; i < 996; i++) {
      const id = `version-many${String(i).padStart(8, '0')}`;
      entries[cardEntry(id)] = strToU8(versionCardText({ ...card, id, state: 'draft' } as VersionCard));
      for (const [name, text] of texts) entries[frozenEntry(id, name)] = strToU8(text);
    }
    const file = join(scratch, 'thousand.lila');
    writeFileSync(file, zipSync(entries));
    for (const extra of [[], ['--check']]) {
      const start = Date.now();
      expect((await json('list', file, ...extra))['total']).toBe(1000);
      const ms = Date.now() - start;
      console.log(`list ${extra.join('')}: ${ms} ms`);
      expect(ms).toBeLessThan(5000);
    }
  }, 60_000);
});
