/** #1404: the list a failed rollback leaves is a new file: it follows no symlink and replaces nothing. */
import { mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { ProjectDocument } from '../../src/project/index.js';
import { readProjectFolder, writeProjectFolder } from '../../src/project-fs/index.js';

/** How the list's own file fails: when it is opened, or once half of it is written. */
const disk = vi.hoisted(() => ({ fails: undefined as 'EMFILE' | 'ENOSPC' | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (path: string, flags: string) => {
      if (disk.fails === undefined || !path.includes('lila-recovery')) return fs.open(path, flags);
      const failure = Object.assign(new Error('refused'), { code: disk.fails });
      if (disk.fails === 'EMFILE') throw failure;
      const file = await fs.open(path, flags);
      const write = file.writeFile.bind(file);
      file.writeFile = async (data) => {
        await write(String(data).slice(0, 5));
        throw failure;
      };
      return file;
    },
  };
});

const NAME = 'lila-recovery.json';
let root: string;
let dir: string;
let outside: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'lila-undo-'));
  dir = join(root, 'project');
  outside = join(root, 'outside.json');
  await mkdir(dir);
  await writeProjectFolder(dir, project('<before/>'));
});
afterEach(async () => {
  disk.fails = undefined;
  await rm(root, { recursive: true, force: true });
});

function project(xml: string): ProjectDocument {
  return { version: 1, id: 'p', name: 'P', model: { id: 'P1', name: 'P', xml, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
}

/** A save whose manifest cannot be renamed, nor `model.bpmn` put back: `E-RECUPERACION-PENDIENTE`. */
async function failedSave(): Promise<string> {
  const error = await writeProjectFolder(dir, project('<after/>'), {}, {
    rename: async (from, to) => {
      if (from.includes('.prev-') || to.endsWith('lila-project.json')) throw new Error('refused');
      await rename(from, to);
    },
  }).then(() => undefined, (e: Error & { code?: string }) => e);
  expect(error?.code).toBe('E-RECUPERACION-PENDIENTE');
  return error!.message;
}

/** The list the message names holds the copy of the previous model; returns its name. */
async function listed(message: string): Promise<string> {
  const name = /Revisa "([^"]+)"/.exec(message)?.[1] ?? '';
  const { version, pending } = JSON.parse(await readFile(join(dir, name), 'utf8')) as { version: number; pending: string[] };
  expect(version).toBe(1);
  expect(pending).toHaveLength(1);
  expect(message).toContain(pending[0]);
  expect(await readFile(pending[0]!, 'utf8')).toBe('<before/>');
  return name;
}

describe('the list of a rollback that failed (#1404)', () => {
  test('goes to lila-recovery.json', async () => {
    expect(await listed(await failedSave())).toBe(NAME);
  });

  test.each([
    ['a symlink to a file', async () => {
      await writeFile(outside, 'mine');
      await symlink(outside, join(dir, NAME));
    }],
    ['a symlink to nothing', () => symlink(outside, join(dir, NAME))],
    ['a folder', () => mkdir(join(dir, NAME))],
    ['the list of an earlier save', () => writeFile(join(dir, NAME), 'earlier')],
  ])('takes another name when that one is %s, which stays as it was', async (_what, place) => {
    await place();
    const state = async () => [
      await readFile(outside, 'utf8').catch(() => 'none'),
      await readlink(join(dir, NAME)).catch(() => 'no link'),
      await readFile(join(dir, NAME), 'utf8').catch(() => 'unreadable'),
    ];
    const before = await state();
    expect(await listed(await failedSave())).toMatch(/^lila-recovery-.+\.json$/);
    expect(await state()).toEqual(before);
    expect((await readProjectFolder(dir)).document.model.xml).toBe('<after/>');
  });

  test('is not left half written nor named when the disk is full; the message still says what is pending', async () => {
    disk.fails = 'ENOSPC';
    const message = await failedSave();
    expect(message).toContain('.prev-');
    expect(message).not.toMatch(/lila-recovery|Revisa/);
    expect((await readdir(dir)).filter((name) => name.startsWith('lila-recovery'))).toEqual([]);
  });

  test('leaves the list of an earlier save alone when no file can be opened', async () => {
    await writeFile(join(dir, NAME), 'earlier');
    disk.fails = 'EMFILE';
    expect(await failedSave()).not.toContain('Revisa');
    expect(await readFile(join(dir, NAME), 'utf8')).toBe('earlier');
  });
});
