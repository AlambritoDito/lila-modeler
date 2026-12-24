/** #1504: only a regular file is read; anything else is refused or reported, never opened. */
import { execFileSync, spawn } from 'node:child_process';
import { constants, openSync, closeSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadResolvedScenario, readJsonFile } from '../../src/cli-shared.js';
import { NotRegularFileError, readLilaFile, readProjectFolder, withLilaLock, writeProjectFolder } from '../../src/project-fs/index.js';

const BIN = fileURLToPath(new URL('../../bin/lila.js', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../../../../examples/pedido', import.meta.url));
const SLOW = { timeout: 20_000 };
const PIPE = 'is not a regular file';

const MODEL = 'processes/a/model.bpmn';
const ROLE = 'catalog/role/role-1pzd7k2m9q4x.json';
/** Every kind of file a folder holds, each at a name its reader looks for. */
const PATHS = [
  'lila-project.json',
  MODEL,
  'processes/a/as-is.scenario.json',
  'processes/a/runs/r1.result.json',
  'processes/a/process.json',
  ROLE,
  'maps/m.json',
  'records/kpi-observation/kpi-1pzd7k2m9q4x.json',
  'records/quality.json',
  'records/quality-audit/audit-1pzd7k2m9q4x.json',
  'records/process-version/v1.json',
  'attachments/x.bin',
];

let dir: string;
let sockets: Server[] = [];
let pipes: string[] = [];
let template: string;

const mkfifo = (path: string): void => {
  execFileSync('mkfifo', [path]);
  pipes.push(path);
};

const KINDS: Readonly<Record<string, (path: string) => Promise<void>>> = {
  fifo: async (path) => mkfifo(path),
  socket: async (path) => {
    // Bound at a short name (a socket path has a low limit), then moved into place.
    const short = join(dir, `s${sockets.length}`);
    const server = createServer();
    sockets.push(server);
    await new Promise<void>((resolve) => server.listen(short, resolve));
    await rename(short, path);
  },
  directory: async (path) => void (await mkdir(path)),
  'link to a fifo': async (path) => {
    mkfifo(join(dir, 'target-fifo'));
    await symlink(join(dir, 'target-fifo'), path);
  },
  'link to a folder': async (path) => symlink(dir, path),
  'link to a device': async (path) => symlink('/dev/zero', path),
};

beforeAll(async () => {
  template = await mkdtemp(join(tmpdir(), 'lila-nrt-'));
  const manifest = {
    version: 3,
    id: 'p1',
    name: 'p',
    processes: [{ id: 'proc-a', slug: 'a', name: 'A', model: { id: 'P', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }],
  };
  await mkdir(join(template, 'processes/a'), { recursive: true });
  await writeFile(join(template, 'lila-project.json'), JSON.stringify(manifest));
  await cp(join(EXAMPLE, 'model.bpmn'), join(template, MODEL));
  await cp(join(EXAMPLE, 'as-is.scenario.json'), join(template, 'processes/a/as-is.scenario.json'));
});
afterAll(async () => {
  await rm(template, { recursive: true, force: true });
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-nr-'));
  await cp(template, dir, { recursive: true });
});
afterEach(async () => {
  // A reader that opened a pipe after all is let go, so that the worker can end.
  for (const path of pipes) {
    try {
      closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK));
    } catch {
      // nobody waits on it
    }
  }
  pipes = [];
  for (const server of sockets) server.close();
  sockets = [];
  await rm(dir, { recursive: true, force: true });
});

async function put(file: string, kind: string): Promise<string> {
  const path = join(dir, file);
  await mkdir(dirname(path), { recursive: true });
  await rm(path, { recursive: true, force: true });
  await KINDS[kind]!(path);
  return path;
}

const shape = async (path: string): Promise<string> => {
  const info = await lstat(path);
  return `${info.ino} ${info.mode}`;
};

/** `lila` as built, killed after `timeout`: a command that waits for a pipe fails, the suite goes on. */
function lila(...args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { timeout: 8_000, killSignal: 'SIGKILL' });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => resolve({ code, out }));
  });
}

describe.skipIf(process.platform === 'win32')('only a regular file is read (#1504)', () => {
  describe.each(Object.keys(KINDS))('a %s', (kind) => {
    it.each(PATHS)('at %s: the folder reads or is refused, and a save leaves it there', { timeout: 4_000 }, async (file) => {
      const clean = await readProjectFolder(dir);
      const path = await put(file, kind);
      const before = await shape(path);
      const read = await readProjectFolder(dir).catch((error: Error) => error);
      // The manifest and a model are what there is nothing to open without.
      if (file === 'lila-project.json') {
        // A link is not followed (the folder then reads as one without a manifest); the rest is named.
        if (!kind.startsWith('link')) expect(read).toBeInstanceOf(NotRegularFileError);
      } else if (file === MODEL) {
        if (read instanceof Error) expect(read.message).toContain('model.bpmn');
      } else expect(read).not.toBeInstanceOf(Error);
      const document = read instanceof Error ? clean.document : read.document;
      await writeProjectFolder(dir, document, { overwrite: true }).then(
        () => undefined,
        // Without a manifest the refusal is that of what the folder holds.
        (error: Error) => expect(error.message).toContain(file === 'lila-project.json' ? '' : file.split('/').pop()),
      );
      expect(await shape(path)).toBe(before);
    });
  });

  it('names the whole path of a model or a manifest that is a pipe', { timeout: 4_000 }, async () => {
    for (const file of [MODEL, 'lila-project.json']) {
      await rm(dir, { recursive: true, force: true });
      await cp(template, dir, { recursive: true });
      const path = await put(file, 'fifo');
      const error = await readProjectFolder(dir).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotRegularFileError);
      expect((error as Error).message).toContain(path);
    }
  });

  it('refuses a version 1 model.bpmn, and a .lila that is a pipe or a link to a device', { timeout: 4_000 }, async () => {
    mkfifo(join(dir, 'model.bpmn'));
    await rm(join(dir, 'lila-project.json'));
    await expect(readProjectFolder(dir)).rejects.toThrow(PIPE);
    mkfifo(join(dir, 'pipe.lila'));
    await expect(readLilaFile(join(dir, 'pipe.lila'))).rejects.toThrow(PIPE);
    await symlink('/dev/zero', join(dir, 'zero.lila'));
    await expect(readLilaFile(join(dir, 'zero.lila'))).rejects.toThrow(PIPE);
  });

  it('refuses a lock that is not a file, and leaves it there', { timeout: 4_000 }, async () => {
    const path = await put('p.lila.lock', 'fifo');
    await expect(withLilaLock(join(dir, 'p.lila'), async () => {})).rejects.toThrow('p.lila.lock');
    expect((await lstat(path)).isFIFO()).toBe(true);
  });

  it('reads no pipe that a scenario names unless the user named it', { timeout: 4_000 }, async () => {
    mkfifo(join(dir, 'base.json'));
    await writeFile(join(dir, 'child.json'), '{"version":1,"extends":"base.json"}');
    expect(() => loadResolvedScenario(join(dir, 'child.json'))).toThrow(PIPE);
    expect(() => readJsonFile(join(dir, 'base.json'), 'es')).toThrow('no es un archivo normal');
  });

  it('`lila` names the file, in English and Spanish, and «save a copy» does not hang', SLOW, async () => {
    const path = await put(MODEL, 'fifo');
    const en = await lila('export', 'diagram', dir, '--out', join(dir, 'out.svg'));
    expect(en.code).toBe(1);
    expect(en.out).toContain(`"${path}" ${PIPE}`);
    const es = await lila('export', 'diagram', dir, '--out', join(dir, 'out.svg'), '--lang', 'es');
    expect(es.out).toContain(`"${path}" no es un archivo normal`);
    mkfifo(join(dir, 'pipe.lila'));
    const archive = await lila('validate', join(dir, 'pipe.lila'), '--lang', 'es');
    expect(archive.code).toBe(1);
    expect(archive.out).toContain('no es un archivo normal');
  });

  it('still reads the pipes the user names', SLOW, async () => {
    const feed = (from: string, name: string): string => {
      const pipe = join(dir, name);
      mkfifo(pipe);
      spawn('sh', ['-c', 'cat "$0" > "$1"', from, pipe], { timeout: 8_000 });
      return pipe;
    };
    const model = join(dir, MODEL);
    const validated = await lila('validate', feed(model, 'piped.bpmn'));
    expect(validated.out).toBe((await lila('validate', model)).out);
    expect(validated.code).toBe(0);
    const scenario = JSON.parse(await readFile(join(EXAMPLE, 'as-is.scenario.json'), 'utf8')) as Record<string, unknown>;
    await writeFile(join(dir, 'piped-source.json'), JSON.stringify({ ...scenario, model }));
    const run = await lila('run', model, feed(join(dir, 'piped-source.json'), 'piped.json'), '--replications', '1');
    expect(run.out).not.toContain(PIPE);
    expect(run.code).toBe(0);
  });
});
