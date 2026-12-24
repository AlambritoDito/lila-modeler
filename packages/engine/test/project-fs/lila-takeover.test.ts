/**
 * A writer of a `.lila` suspended between its last look at the lock and its `rename` (#1340): the
 * writer that takes its stale lock over removes its temporary, so it fails instead of replacing the
 * newer save. In-process with a wrapped `node:fs/promises`, and with real stopped processes.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messages } from '../../src/messages/index.js';
import type { ProjectDocument } from '../../src/project/index.js';
import { lilaWriteError } from '../../src/project-fs/input.js';
import { copyLilaProject, readLilaFile, withLilaLock, writeLilaFile, type ProjectIOError } from '../../src/project-fs/index.js';

type Hook = (path: string) => Promise<void>;
const none: Hook = async () => {};
let beforeRename: Hook = none;
let afterList: Hook = none;
let beforeUnlink: Hook = none;
let afterUnlink: Hook = none;
let beforeRead: Hook = none;
/** Before a lock is written over, by its path (`writeFile`) or through a handle (`open` `r+`). */
let beforeLockWrite: Hook = none;
let onOpen: (path: string, flags: unknown) => Promise<void> = none;
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const list = fs.readdir as (...args: unknown[]) => Promise<unknown>;
  const read = fs.readFile as (...args: unknown[]) => Promise<unknown>;
  const write = fs.writeFile as (...args: unknown[]) => Promise<void>;
  return {
    ...fs,
    readFile: async (...args: unknown[]) => {
      await beforeRead(String(args[0]));
      return read(...args);
    },
    writeFile: async (...args: unknown[]) => {
      if (String(args[0]).endsWith('.lock')) await beforeLockWrite(String(args[0]));
      return write(...args);
    },
    open: async (path: string, flags?: string) => {
      await onOpen(String(path), flags);
      const handle = await fs.open(path, flags);
      if (flags === 'r+') {
        const through = handle.writeFile.bind(handle);
        handle.writeFile = async (data) => {
          await beforeLockWrite(String(path));
          await through(data);
        };
      }
      return handle;
    },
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
  beforeRename = afterList = beforeUnlink = afterUnlink = beforeRead = beforeLockWrite = onOpen = none;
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
      `a?.lila.tmp-old${UUID}`,
      `a?.lila.lock.stale-note`,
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
      const temporary = (await readdir(dir)).find((entry) => entry.includes('.tmp-'))!;
      await expect(save(file, 'B')).rejects.toMatchObject({ code: 'E-DESTINO-INVALIDO', path: join(dir, temporary), reason: 'EPERM' });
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

/** Another writer takes the stale lock over, as it does: the old file removed and its own made. */
const takeOver = async (file: string): Promise<void> => {
  await rm(`${file}.lock`);
  await writeFile(`${file}.lock`, 'live holder');
  await writeFile(`${file}.tmp-${UUID}`, 'theirs');
};
/** `takeOver` ran and the writer that lost the lock touched nothing of it. */
async function expectUntouched(file: string, result: Promise<unknown>): Promise<void> {
  await expect(result).rejects.toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
  expect(await readFile(`${file}.lock`, 'utf8')).toBe('live holder');
  expect(await readFile(`${file}.tmp-${UUID}`, 'utf8')).toBe('theirs');
}

describe('a writer suspended while it takes a lock over (#1340)', () => {
  const OLD = UUID.replace('0', '9');

  it('at the removal of a temporary: the newer holder keeps its lock and temporary', async () => {
    const file = join(dir, 'a.lila');
    await writeFile(`${file}.tmp-${OLD}`, 'left by a crash');
    await staleLock(file);
    beforeUnlink = async (path) => {
      if (path !== `${file}.tmp-${OLD}`) return;
      beforeUnlink = none;
      await takeOver(file);
    };
    await expectUntouched(file, save(file, 'A'));
  }, 10_000);

  it('right after it wrote its token: it does not take the newer one for its own', async () => {
    const file = join(dir, 'a.lila');
    await staleLock(file);
    beforeRead = async (path) => {
      if (path !== `${file}.lock` || readFileSync(path, 'utf8') === 'gone') return;
      beforeRead = none;
      await takeOver(file);
    };
    await expectUntouched(file, save(file, 'A'));
  }, 10_000);

  it('right before it writes its token: the write does not reach the newer lock', async () => {
    const file = join(dir, 'a.lila');
    await staleLock(file);
    beforeLockWrite = async () => {
      beforeLockWrite = none;
      await takeOver(file);
    };
    await expectUntouched(file, save(file, 'A'));
  }, 10_000);

  it('right before it opens the lock: the newer one is not written over', async () => {
    const file = join(dir, 'a.lila');
    await staleLock(file);
    onOpen = async (_path, flags) => {
      if (flags !== 'r+') return;
      onOpen = none;
      await takeOver(file);
    };
    await expectUntouched(file, save(file, 'A'));
  }, 10_000);

  it('still takes over a lock it may not write, as another user\'s', async () => {
    const file = join(dir, 'a.lila');
    await writeFile(`${file}.tmp-${OLD}`, 'left by a crash');
    await staleLock(file);
    onOpen = async (_path, flags) => {
      if (flags === 'r+') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    };
    // Its own claim is kept until the old lock is gone.
    let claims: string[] | undefined;
    beforeUnlink = async (path) => {
      if (path === `${file}.lock`) claims ??= (await readdir(dir)).filter((name) => name.includes('.stale-'));
    };
    await save(file, 'B');
    expect(claims).toHaveLength(1);
    expect(await readdir(dir)).toEqual(['a.lila']);
  });

  it('goes on when a temporary is gone by the time it removes it', async () => {
    const file = join(dir, 'a.lila');
    await writeFile(`${file}.tmp-${OLD}`, 'left by a crash');
    await staleLock(file);
    beforeUnlink = async (path) => {
      if (!path.includes('.tmp-')) return;
      beforeUnlink = none;
      await rm(path);
    };
    await save(file, 'B');
    expect(await readdir(dir)).toEqual(['a.lila']);
  });

  it('removes the claim files a crashed takeover left, of this file only', async () => {
    const file = join(dir, 'a.lila');
    const dead = `a.lila.lock.stale-${'0'.repeat(16)}`;
    for (const name of [`${dead}-0`, `${dead}-1`, `b.lila.lock.stale-${'0'.repeat(16)}-0`]) await writeFile(join(dir, name), '');
    await staleLock(file);
    await save(file, 'B');
    expect((await readdir(dir)).sort()).toEqual(['a.lila', `b.lila.lock.stale-${'0'.repeat(16)}-0`]);
  });
});

describe('what is said (#1340)', () => {
  const fail = (code: string) => async (): Promise<never> => {
    throw Object.assign(new Error(code), { code });
  };

  it.each(['ENOSPC', 'EACCES'])('keeps the %s of a rename: not every failure is a busy file', async (code) => {
    const file = join(dir, 'a.lila');
    beforeRename = fail(code);
    await expect(save(file, 'A')).rejects.toMatchObject({ code });
    expect(await readdir(dir)).toEqual([]);
  });

  it('is busy when the rename of a lost lock fails in another way, as on Windows', async () => {
    const file = join(dir, 'a.lila');
    beforeRename = async () => {
      await writeFile(`${file}.lock`, 'somebody else');
      await fail('EPERM')();
    };
    await expect(save(file, 'A')).rejects.toMatchObject({ code: 'E-ARCHIVO-OCUPADO' });
  });

  it('keeps the ENOENT of a folder that is gone', async () => {
    const file = join(dir, 'sub', 'a.lila');
    await mkdir(join(dir, 'sub'));
    beforeRename = async () => rm(join(dir, 'sub'), { recursive: true });
    await expect(save(file, 'A')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['en', 'es'] as const)('names what is in the way of a takeover, in %s', async (locale) => {
    const file = join(dir, 'a.lila');
    const temporary = `${file}.tmp-${UUID}`;
    await writeFile(temporary, 'left');
    await staleLock(file);
    beforeUnlink = async (path) => {
      if (path === temporary) await fail('EBUSY')();
    };
    const error = await save(file, 'B').then(
      () => null,
      (thrown: unknown) => thrown as ProjectIOError,
    );
    expect(lilaWriteError(error!, file, locale).message).toBe(messages(locale).cli.lilaLeftover(file, temporary, 'file', 'EBUSY'));
    expect(error!.message).toContain(temporary);
  });

  it('names the folder that cannot be listed', async () => {
    const file = join(dir, 'a.lila');
    await staleLock(file);
    afterList = fail('EACCES');
    await expect(save(file, 'B')).rejects.toMatchObject({ code: 'E-DESTINO-INVALIDO', kind: 'folder', path: dir });
    afterList = none;
    expect((await readdir(dir)).filter((name) => name.endsWith('.lila'))).toEqual([]);
  });

  it('keeps the ENOENT of a folder deleted during a takeover', async () => {
    const file = join(dir, 'sub', 'a.lila');
    await mkdir(join(dir, 'sub'));
    await staleLock(file);
    onOpen = async (_path, flags) => {
      if (flags === 'r+') await rm(join(dir, 'sub'), { recursive: true });
    };
    await expect(save(file, 'B')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('leaves the takeover of a folder lock as it was: nothing listed', async () => {
    const manifest = join(dir, 'lila-project.json');
    await staleLock(manifest);
    afterList = fail('EACCES');
    await withLilaLock(manifest, async () => {});
  });

  it('says it for a copy too', async () => {
    const source = join(dir, 'source.lila');
    await save(source, 'source');
    const file = join(dir, 'a.lila');
    await staleLock(file);
    afterList = fail('EACCES');
    await expect(copyLilaProject({ file: source, out: file })).rejects.toThrow(messages('en').cli.lilaLeftover(file, dir, 'folder', 'EACCES'));
  });
});

/** Saves in a process of its own, built engine. With `stop`, it stops itself once at that call. */
const WRITER = `
import fs from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const [dist, how, file, source, stop] = process.argv.slice(2);
if (stop) {
  const call = stop === 'readback' ? 'readFile' : stop;
  const on = call.endsWith('Sync') ? fs : promises;
  const real = on[call];
  let stopped = false;
  on[call] = (from, ...rest) => {
    const here = stop === 'readback'
      ? String(from).endsWith('.lock') && fs.readFileSync(from, 'utf8') !== 'gone'
      : String(from).includes('.tmp-');
    if (here && !stopped) {
      stopped = true;
      fs.writeSync(1, 'STOPPED\\n');
      process.kill(process.pid, 'SIGSTOP');
    }
    return real(from, ...rest);
  };
  syncBuiltinESMExports();
}
const engine = await import(dist);
const document = ${JSON.stringify(doc('A'))};
document.name = how === 'copy' ? 'A' : how;
try {
  if (how === 'copy') await engine.copyLilaProject({ file: source, out: file, overwrite: stop !== 'linkSync' });
  else await engine.writeLilaFile(file, document, { overwrite: true });
  console.log('SAVED');
} catch (error) {
  console.log('REFUSED ' + (error.code ?? '') + ' ' + error.message);
}
`;

describe.skipIf(process.platform === 'win32')('a stopped process (#1340)', () => {
  const dist = pathToFileURL(join(import.meta.dirname, '../../dist/project-fs/index.js')).href;
  const running: ChildProcess[] = [];
  afterEach(() => {
    for (const child of running.splice(0)) child.kill('SIGKILL');
  });

  /** A writer of its own, already stopped at `stop`; `resume` returns everything it said. */
  async function stoppedAt(how: string, file: string, source: string, stop: string): Promise<{ resume: () => Promise<string> }> {
    const script = join(dir, 'writer.mjs');
    await writeFile(script, WRITER);
    const child = spawn(process.execPath, [script, dist, how, file, source, stop]);
    running.push(child);
    let said = '';
    child.stdout.on('data', (chunk) => (said += String(chunk)));
    child.stderr.on('data', (chunk) => (said += String(chunk)));
    const closed = once(child, 'close');
    while (!said.includes('STOPPED')) {
      await Promise.race([once(child.stdout, 'data'), closed]);
      if (child.exitCode !== null) throw new Error(said);
    }
    return {
      resume: async () => {
        // Repeated: the child says STOPPED before it stops, and a SIGCONT that arrives first is lost.
        const wake = setInterval(() => child.kill('SIGCONT'), 50);
        await closed.finally(() => clearInterval(wake));
        return said;
      },
    };
  }

  /** A source to copy from and an empty folder for the file written. */
  async function places(): Promise<{ source: string; out: string; file: string }> {
    const source = join(dir, 'source.lila');
    await save(source, 'source');
    const out = join(dir, 'out');
    await mkdir(out);
    return { source, out, file: join(out, 'a.lila') };
  }

  it.each([
    ['a save', 'save', 'rename', true],
    ['a copy over a file', 'copy', 'renameSync', true],
    ['a copy to a new file', 'copy', 'linkSync', false],
    ['a copy that has no temporary yet', 'copy', 'openSync', true],
  ])('%s resumes after a newer save and does not replace it', async (_name, how, stop, existing) => {
    const { source, out, file } = await places();
    if (existing) await save(file, 'first');
    const writer = await stoppedAt(how, file, source, stop);
    await age(file);
    await save(file, 'B');
    const said = await writer.resume();
    // Told as a busy file, never as a raw `ENOENT`.
    expect(said).toContain(how === 'copy' ? messages('en').cli.lilaBusy(file) : 'no se guardó nada');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(out)).toEqual(['a.lila']);
  }, 30_000);

  it.each(['unlink', 'readback'])('a takeover stopped at %s resumes while a newer one saves: one of them saves', async (stop) => {
    const { source, out, file } = await places();
    await save(file, 'first');
    await writeFile(`${file}.tmp-${UUID}`, 'left by a crash');
    await staleLock(file);
    const first = await stoppedAt('A', file, source, stop);
    await age(file);
    const second = await stoppedAt('B', file, source, 'rename');
    expect(await first.resume()).toContain('REFUSED E-ARCHIVO-OCUPADO');
    expect(await second.resume()).toContain('SAVED');
    expect(await nameIn(file)).toBe('B');
    expect(await readdir(out)).toEqual(['a.lila']);
  }, 30_000);

  it('a copy whose folder is deleted while it is stopped does not call it busy', async () => {
    const { source, out, file } = await places();
    const writer = await stoppedAt('copy', file, source, 'renameSync');
    await rm(out, { recursive: true });
    expect(await writer.resume()).toContain('ENOENT');
  }, 30_000);

  it('a copy that finds its destination taken at the last moment leaves no temporary', async () => {
    const { source, out, file } = await places();
    const writer = await stoppedAt('copy', file, source, 'linkSync');
    await writeFile(file, 'made by another program');
    expect(await writer.resume()).toContain('already exists');
    expect(await readdir(out)).toEqual(['a.lila']);
  }, 30_000);
});
