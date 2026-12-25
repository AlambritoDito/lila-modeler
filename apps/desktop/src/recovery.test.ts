import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clearRecoveryFile,
  readRecoveryFile,
  readRecoverySource,
  recoveryChoice,
  recoveryDialogOptions,
  writeRecoveryCopy,
  writeRecoveryFile,
} from './recovery.js';
import { desktopStrings } from './strings/index.js';

/** The disk half of the autosave copy (#459), on real temporary folders like `lilaFile.test.ts`. */
describe('recovery copy on disk', () => {
  it('writes, reads back, replaces and clears the copy, leaving no temporary file behind', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    // `userData` may not exist yet on a first launch: the writer creates it.
    const file = join(dir, 'userData', 'recovery.lila');
    expect(await readRecoveryFile(file)).toBeNull();

    await writeRecoveryFile(file, new Uint8Array([1, 2, 3]));
    await writeRecoveryFile(file, new Uint8Array([4, 5]));
    const leida = await readRecoveryFile(file);
    expect([...leida!.bytes]).toEqual([4, 5]);
    expect(leida!.savedAt).toBeInstanceOf(Date);
    expect(await readdir(join(dir, 'userData'))).toEqual(['recovery.lila']);

    await clearRecoveryFile(file);
    expect(await readRecoveryFile(file)).toBeNull();
    await clearRecoveryFile(file); // Clearing twice is fine: the document was clean already.
  });

  it('reading at launch removes the temporary files a crash left behind, and nothing else', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    const file = join(dir, 'recovery.lila');
    await writeFile(join(dir, 'recovery.lila.tmp-1234'), 'half');
    await writeFile(join(dir, 'estado.json'), '{}');
    expect(await readRecoveryFile(file)).toBeNull();
    expect(await readdir(dir)).toEqual(['estado.json']);
  });

  it('a failed write keeps the previous copy and removes its temporary file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    const file = join(dir, 'recovery.lila');
    await writeRecoveryFile(file, new Uint8Array([7]));
    // A folder where the copy should go makes the final `rename` fail.
    const bloqueado = join(dir, 'bloqueado.lila');
    await mkdir(join(bloqueado, 'dentro'), { recursive: true });
    await expect(writeRecoveryFile(bloqueado, new Uint8Array([8]))).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(['bloqueado.lila', 'recovery.lila']);
    expect([...(await readRecoveryFile(file))!.bytes]).toEqual([7]);
  });
});

describe('recovery-source.json beside the copy (#817, RM-04 § 11)', () => {
  const project = 'a'.repeat(64);

  it('is written in the same step as the copy, read back, and removed with it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    const file = join(dir, 'userData', 'recovery.lila');
    await writeRecoveryCopy(file, new Uint8Array([1]), { version: 1, project, source: '/work/src.lila' });
    expect((await readdir(join(dir, 'userData'))).sort()).toEqual(['recovery-source.json', 'recovery.lila']);
    expect(JSON.parse(await readFile(join(dir, 'userData', 'recovery-source.json'), 'utf8'))).toEqual({ version: 1, project, source: '/work/src.lila' });
    expect(await readRecoverySource(file)).toEqual({ version: 1, project, source: '/work/src.lila' });
    await clearRecoveryFile(file);
    expect(await readdir(join(dir, 'userData'))).toEqual([]);
    expect(await readRecoverySource(file)).toBeNull();
  });

  it('a copy whose project could not be read leaves no record of an earlier one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    const file = join(dir, 'recovery.lila');
    await writeRecoveryCopy(file, new Uint8Array([1]), { version: 1, project, source: null });
    await writeRecoveryCopy(file, new Uint8Array([2]), null);
    expect(await readdir(dir)).toEqual(['recovery.lila']);
  });

  it.each([
    ['not JSON', '{'],
    ['another version', JSON.stringify({ version: 2, project, source: null })],
    ['the id instead of its hash', JSON.stringify({ version: 1, project: 'qa-project', source: null })],
    ['a relative source', JSON.stringify({ version: 1, project, source: 'src.lila' })],
  ])('a record that is %s is ignored: the copy restores as an older build\'s', async (_why, text) => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    await writeFile(join(dir, 'recovery-source.json'), text);
    expect(await readRecoverySource(join(dir, 'recovery.lila'))).toBeNull();
  });

  it('the unreadable measurement files are read back; a list that is not of names is left out (#1191)', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'lila-recovery-')), 'recovery.lila');
    const record = { version: 1, project, source: '/work/src.lila', unreadable: ['records/kpi-observation/a.json'] } as const;
    await writeRecoveryCopy(file, new Uint8Array([1]), record);
    expect(await readRecoverySource(file)).toEqual(record);
    await writeRecoveryCopy(file, new Uint8Array([1]), { ...record, unreadable: [1] as never });
    expect(await readRecoverySource(file)).toEqual({ version: 1, project, source: '/work/src.lila' });
  });

  it('reading at launch also removes the temporary files of a record', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lila-recovery-'));
    await writeFile(join(dir, 'recovery-source.json.tmp-1234'), '{');
    expect(await readRecoveryFile(join(dir, 'recovery.lila'))).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('recovery offer', () => {
  it.each([
    ['en', ['Restore', 'Discard']],
    ['es', ['Restaurar', 'Descartar']],
  ] as const)('%s: Restore is button 0, the default and what Esc answers; Discard takes a click', (locale, buttons) => {
    const opciones = recoveryDialogOptions(desktopStrings(locale), '26 Sep 2026, 10:00');
    expect(opciones).toMatchObject({ type: 'question', buttons, defaultId: 0, cancelId: 0 });
    expect(opciones.detail).toContain('26 Sep 2026, 10:00');
    expect(recoveryChoice(0)).toBe('restore');
    expect(recoveryChoice(1)).toBe('discard');
  });
});
