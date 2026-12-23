/**
 * A writer of a `.lila` suspended between its last look at the lock and its `rename` (#1340): the
 * writer that takes its stale lock over removes its temporary, so it fails instead of replacing the
 * newer save. In-process with a wrapped `node:fs/promises`, and with real stopped processes.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messages } from '../../src/messages/index.js';
import type { ProjectDocument } from '../../src/project/index.js';
import { readLilaFile, writeLilaFile } from '../../src/project-fs/index.js';

type Hook = (path: string) => Promise<void>;
const none: Hook = async () => {};
let beforeRename: Hook = none;
let afterList: Hook = none;
let beforeUnlink: Hook = none;
let afterUnlink: Hook = none;
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const list = fs.readdir as (...args: unknown[]) => Promise<unknown>;
  return {
    ...fs,
    rename: async (from: string, to: string) => {
      await beforeRename(String(from));
      return fs.rename(from, to);
    },
    readdir: async (...args: unknown[]) => {
      const found = await list(...args);
      await afterList(String(args[0]));
      return found;
    },
    unlink: async (path: string) => {
      await beforeUnlink(String(path));
      await fs.unlink(path);
      await afterUnlink(String(path));
    },
  };
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-1340-'));
});
afterEach(async () => {
  beforeRename = afterList = beforeUnlink = afterUnlink = none;
  await rm(dir, { recursive: true, force: true });
});

const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const doc = (name: string): ProjectDocument => ({
  version: 1,
  id: 'p',
  name,
  model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 1 },
  scenarios: {},
  scenarioRevisions: {},
  runs: [],
});
const save = (file: string, name: string): Promise<unknown> => writeLilaFile(file, doc(name), { overwrite: true });
const nameIn = async (file: string): Promise<string> => (await readLilaFile(file)).document.name;
/** What the holder of the lock of `file` looks like once it has been suspended for too long. */
const age = (file: string): Promise<void> => utimes(`${file}.lock`, new Date(0), new Date(0));
/** A crash's leftover lock. */
const staleLock = async (file: string): Promise<void> => {
  await writeFile(`${file}.lock`, 'gone');
  await age(file);
};

/** Saves `A` over `file`, stopped right before its `rename` while `meanwhile` runs. */
async function suspended(file: string, meanwhile: () => Promise<void>): Promise<unknown> {
  beforeRename = async () => {
    beforeRename = none;
    await age(file);
    await meanwhile();
  };
  return save(file, 'A').then(
    () => 'saved',
    (error: unknown) => (error as { code?: unknown }).code,
  );
}

describe('a suspended writer of a .lila (#1340)', () => {
  it.each(['a.lila', 'a [1]*?(x).lila'])('does not replace a newer save of %s, and leaves nothing behind', async (name) => {
    const file = join(dir, name);
    await save(file, 'first');
    expect(await suspended(file, async () => void (await save(file, 'B')))).toBe('E-ARCHIVO-OCUPADO');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(dir)).toEqual([name]);
  });

  it('does not replace the file another writer created, when there was none', async () => {
    const file = join(dir, 'a.lila');
    expect(await suspended(file, async () => void (await save(file, 'B')))).toBe('E-ARCHIVO-OCUPADO');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(dir)).toEqual(['a.lila']);
  });

  it.skipIf(process.platform === 'win32')('is stopped through a symbolic link: the temporary is beside the real file', async () => {
    await mkdir(join(dir, 'real'));
    const file = join(dir, 'real', 'a.lila');
    await save(file, 'first');
    const link = join(dir, 'link.lila');
    await symlink(file, link);
    expect(await suspended(file, async () => void (await save(link, 'B')))).toBe('E-ARCHIVO-OCUPADO');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(join(dir, 'real'))).toEqual(['a.lila']);
  });

  it('keeps its hands off the new holder', async () => {
    const file = join(dir, 'a.lila');
    await save(file, 'first');
    const theirs = `${file}.tmp-${UUID}`;
    const result = await suspended(file, async () => {
      await save(file, 'B');
      // Another writer holds the lock and has its temporary when A wakes up.
      await writeFile(`${file}.lock`, 'new holder');
      await writeFile(theirs, 'theirs');
    });
    expect(result).toBe('E-ARCHIVO-OCUPADO');
    expect(await readFile(`${file}.lock`, 'utf8')).toBe('new holder');
    expect(await readFile(theirs, 'utf8')).toBe('theirs');
    expect(await nameIn(file)).toBe('B');
  });
});

describe('taking over a stale lock of a .lila (#1340)', () => {
  it('removes the temporaries of that file and nothing that only looks like one', async () => {
    const file = join(dir, 'a?.lila');
    const kept = [
      `ab.lila.tmp-${UUID}`, // what the name would match as a glob
      `a?.lila2.tmp-${UUID}`,
      `xa?.lila.tmp-${UUID}`,
      `a?.tmp-${UUID}`,
      `a?.lila.tmp-${UUID}.lila`,
      'a?.lila.tmp-2026-12',
      'a?.lila.tmp-1-0',
      `a?.lila.prev-${UUID}`,
    ];
    for (const name of kept) await writeFile(join(dir, name), name);
    const folder = `a?.lila.tmp-${UUID.replace('0', '1')}`;
    await mkdir(join(dir, folder));
    const linked = `a?.lila.tmp-${UUID.replace('0', '2')}`;
    if (process.platform !== 'win32') await symlink(join(dir, kept[0]!), join(dir, linked));
    await writeFile(`${file}.tmp-${UUID}`, 'left by a crash');
    await staleLock(file);
    await save(file, 'B');
    const left = ['a?.lila', folder, ...kept, ...(process.platform === 'win32' ? [] : [linked])];
    expect((await readdir(dir)).sort()).toEqual(left.sort());
    for (const name of kept) expect(await readFile(join(dir, name), 'utf8')).toBe(name);
  });

  it('lists the folder only then: an ordinary save never does', async () => {
    const file = join(dir, 'a.lila');
    let lists = 0;
    afterList = async () => void lists++;
    await save(file, 'first');
    await save(file, 'second');
    expect(lists).toBe(0);
    await staleLock(file);
    await save(file, 'third');
    expect(lists).toBe(1);
  });

  it('has removed them before another writer can take the lock', async () => {
    const file = join(dir, 'a.lila');
    await save(file, 'first');
    await writeFile(`${file}.tmp-${UUID}`, 'left');
    await staleLock(file);
    let atUnlock: string[] = [];
    afterUnlink = async (path) => {
      if (path !== `${file}.lock`) return;
      afterUnlink = none;
      atUnlock = await readdir(dir);
      await save(file, 'C'); // gets in between: a fresh lock, no takeover of its own
    };
    await save(file, 'B');
    expect(atUnlock.filter((name) => name.includes('.tmp-'))).toEqual([]);
    expect(await nameIn(file)).toBe('B');
  });

  it('takes the lock from its old holder before it looks for temporaries', async () => {
    const file = join(dir, 'a.lila');
    await staleLock(file);
    let token = '';
    afterList = async () => void (token = await readFile(`${file}.lock`, 'utf8'));
    await save(file, 'B');
    expect(token).not.toBe('');
    expect(token).not.toBe('gone');
  });

  it('removes nothing once somebody else has the lock', async () => {
    const file = join(dir, 'a.lila');
    await writeFile(`${file}.tmp-${UUID}`, 'maybe theirs by now');
    await staleLock(file);
    afterList = async () => {
      afterList = none;
      await writeFile(`${file}.lock`, 'somebody else');
    };
    await expect(save(file, 'B')).rejects.toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
    expect((await readdir(dir)).sort()).toEqual(['a.lila.lock', `a.lila.tmp-${UUID}`]);
    expect(await readFile(`${file}.lock`, 'utf8')).toBe('somebody else');
  });

  it('refuses when a temporary cannot be removed, and the next writer tries again', async () => {
    const file = join(dir, 'a.lila');
    await save(file, 'first');
    const result = await suspended(file, async () => {
      beforeUnlink = async (path) => {
        if (path.includes('.tmp-')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      };
      await expect(save(file, 'B')).rejects.toMatchObject({ code: 'EPERM' });
      beforeUnlink = none;
      expect(await nameIn(file)).toBe('first');
      // The lock stays, so it goes stale again and is taken over like any other.
      await age(file);
      await save(file, 'C');
    });
    expect(result).toBe('E-ARCHIVO-OCUPADO');
    expect(await nameIn(file)).toBe('C');
    expect(await readdir(dir)).toEqual(['a.lila']);
  });
});

/** Saves in a process of its own, built engine. With `stop`, it stops itself at the named call. */
const WRITER = `
import fs from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const [dist, how, file, source, stop] = process.argv.slice(2);
if (stop) {
  const on = stop.endsWith('Sync') ? fs : promises;
  const real = on[stop];
  on[stop] = (from, to) => {
    if (String(from).includes('.tmp-')) {
      fs.writeSync(1, 'STOPPED\\n');
      process.kill(process.pid, 'SIGSTOP');
    }
    return real(from, to);
  };
  syncBuiltinESMExports();
}
const engine = await import(dist);
const document = ${JSON.stringify(doc('A'))};
try {
  if (how === 'copy') await engine.copyLilaProject({ file: source, out: file, overwrite: stop !== 'linkSync' });
  else await engine.writeLilaFile(file, document, { overwrite: true });
  console.log('SAVED');
} catch (error) {
  console.log('REFUSED ' + error.message);
}
`;

describe.skipIf(process.platform === 'win32')('a stopped process (#1340)', () => {
  const dist = pathToFileURL(join(import.meta.dirname, '../../dist/project-fs/index.js')).href;

  it.each([
    ['a save', 'save', 'rename', true],
    ['a copy over a file', 'copy', 'renameSync', true],
    ['a copy to a new file', 'copy', 'linkSync', false],
    ['a copy that has no temporary yet', 'copy', 'openSync', true],
  ])('%s resumes after a newer save and does not replace it', async (_name, how, stop, existing) => {
    const script = join(dir, 'writer.mjs');
    await writeFile(script, WRITER);
    const out = join(dir, 'out');
    await mkdir(out);
    const file = join(out, 'a.lila');
    const source = join(dir, 'source.lila');
    await save(source, 'source');
    if (existing) await save(file, 'first');
    const writer = spawn(process.execPath, [script, dist, how, file, source, stop]);
    let said = '';
    writer.stdout.on('data', (chunk) => (said += String(chunk)));
    writer.stderr.on('data', (chunk) => (said += String(chunk)));
    const closed = once(writer, 'close');
    try {
      while (!said.includes('STOPPED')) {
        await Promise.race([once(writer.stdout, 'data'), closed]);
        if (writer.exitCode !== null) throw new Error(said);
      }
      await age(file);
      await save(file, 'B');
      writer.kill('SIGCONT');
      await closed;
    } finally {
      writer.kill('SIGKILL');
    }
    // Told as a busy file, never as a raw `ENOENT`.
    expect(said).toContain(how === 'copy' ? messages('en').cli.lilaBusy(file) : 'no se guardó nada');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(out)).toEqual(['a.lila']);
  }, 30_000);
});
