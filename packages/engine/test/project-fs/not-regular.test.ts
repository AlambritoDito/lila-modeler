/** #1504: only a regular file is read; anything else is refused or reported, never opened. */
import { execFileSync, spawn } from 'node:child_process';
import { constants, openSync, closeSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processesOf, withProcesses } from '../../src/project/index.js';
import {
  keptFromFolder,
  NotRegularFileError,
  preservedFromFolder,
  readLilaFile,
  readProjectFolder,
  withLilaLock,
  writeLilaFile,
  writeProjectFolder,
} from '../../src/project-fs/index.js';

const BIN = fileURLToPath(new URL('../../bin/lila.js', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../../../../examples/pedido', import.meta.url));
const PEDIDO = `${EXAMPLE}.lila`;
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
  // `/dev/null`: a reader that opens it ends at once. `/dev/zero`, which never ends, only in a child.
  'link to a device': async (path) => symlink('/dev/null', path),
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

  /** Where the reader lists files by kind: a pipe or a socket there is said, like a file it cannot read. */
  const LISTED = PATHS.filter((file) => file !== MODEL && file !== 'lila-project.json');

  describe.each(['fifo', 'socket'])('a %s passed over', (kind) => {
    it.each(LISTED)('at %s is a problem of the project, and no save or copy touches it', { timeout: 4_000 }, async (file) => {
      const path = await put(file, kind);
      const before = await shape(path);
      const read = await readProjectFolder(dir);
      const said = read.problems.filter((problem) => problem.file === file && problem.message.startsWith('E-NO-REGULAR: '));
      expect(said.map((problem) => problem.message)).toEqual([expect.stringContaining(`"${path}" ${PIPE}`)]);
      await writeProjectFolder(dir, read.document);
      expect(await shape(path)).toBe(before);
      const copy = await mkdtemp(join(tmpdir(), 'lila-nr-copy-'));
      try {
        await writeProjectFolder(copy, read.document, { saveAs: true, kept: keptFromFolder(dir, read.kept) });
        await expect(lstat(join(copy, file))).rejects.toThrow('ENOENT');
        const preserved = await preservedFromFolder(dir, read.kept, read.document);
        await writeLilaFile(join(copy, 'copy.lila'), read.document, { saveAs: true, preserved });
      } finally {
        await rm(copy, { recursive: true, force: true });
      }
      expect(await shape(path)).toBe(before);
    });
  });

  it('a folder in the place of those files adds no problem', { timeout: 4_000 }, async () => {
    for (const file of LISTED) await put(file, 'directory');
    const { problems } = await readProjectFolder(dir);
    expect(problems.filter((problem) => problem.message.includes('E-NO-REGULAR'))).toEqual([]);
  });

  it('a save that turns a version 1 folder into a repository leaves a pipe scenario where it is', { timeout: 4_000 }, async () => {
    await rm(join(dir, 'processes'), { recursive: true });
    await rm(join(dir, 'lila-project.json'));
    await cp(join(EXAMPLE, 'model.bpmn'), join(dir, 'model.bpmn'));
    await writeFile(join(dir, 'lila-project.json'), JSON.stringify({ version: 1, id: 'p1', name: 'p', model: { id: 'P', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} }));
    const path = await put('pipe.scenario.json', 'fifo');
    const before = await shape(path);
    const { document, problems } = await readProjectFolder(dir);
    expect(problems.map((problem) => problem.file)).toEqual(['pipe.scenario.json']);
    const first = processesOf(document)[0]!;
    const second = { ...first, slug: 'second', name: 'Second', model: { ...first.model, id: 'Q' }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    await writeProjectFolder(dir, withProcesses(document, [first, second], { repository: true }));
    expect(await shape(path)).toBe(before);
  });

  it.each(['link to a fifo', 'link to a device'])('a manifest that is a %s is said as what it is', { timeout: 4_000 }, async (kind) => {
    const path = await put('lila-project.json', kind);
    const error = await readProjectFolder(dir).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotRegularFileError);
    expect((error as Error).message).toContain(path);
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
    await symlink('/dev/null', join(dir, 'null.lila'));
    await expect(readLilaFile(join(dir, 'null.lila'))).rejects.toThrow(PIPE);
  });

  it('refuses a lock that is not a file, and leaves it there', { timeout: 4_000 }, async () => {
    const path = await put('p.lila.lock', 'fifo');
    await expect(withLilaLock(join(dir, 'p.lila'), async () => {})).rejects.toThrow('p.lila.lock');
    expect((await lstat(path)).isFIFO()).toBe(true);
  });

  it('does not read a `.lila` that links to a device without end', SLOW, async () => {
    await symlink('/dev/zero', join(dir, 'zero.lila'));
    const { code, out } = await lila('validate', join(dir, 'zero.lila'));
    expect(code).toBe(1);
    expect(out).toContain(PIPE);
  });

  // In a child, as every synchronous read here: one that waits for a pipe would stall this worker.
  it('reads no pipe that a scenario names and the user did not', SLOW, async () => {
    mkfifo(join(dir, 'base.json'));
    await writeFile(join(dir, 'child.json'), '{"version":1,"extends":"base.json"}');
    const en = await lila('run', join(dir, MODEL), join(dir, 'child.json'));
    expect(en.code).toBe(1);
    expect(en.out).toContain(`"${join(dir, 'base.json')}" ${PIPE}`);
    const es = await lila('run', join(dir, MODEL), join(dir, 'child.json'), '--lang', 'es');
    expect(es.out).toContain('no es un archivo normal');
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

  // Every way `lila` takes a path the user types. Sheets of a catalog or of measurements and
  // `catalog attach --file` take regular files only, and a `.lila` or a folder is never a pipe.
  it('still reads the pipes the user names, however the argument holds them', { timeout: 60_000 }, async () => {
    let next = 0;
    /** A fresh pipe that gives `content` to whoever reads it, once. */
    const piped = async (content: string | Buffer, extension = 'json'): Promise<string> => {
      const source = join(dir, `source-${next}`);
      const pipe = join(dir, `pipe-${next++}.${extension}`);
      await writeFile(source, content);
      mkfifo(pipe);
      spawn('sh', ['-c', 'cat "$0" > "$1"', source, pipe], { timeout: 20_000 });
      return pipe;
    };
    const model = join(dir, MODEL);
    const bpmn = await readFile(model, 'utf8');
    const example = JSON.parse(await readFile(join(EXAMPLE, 'as-is.scenario.json'), 'utf8')) as object;
    const scenario = JSON.stringify({ ...example, model });
    /** A pipe with the model, and `count` pipes with a scenario of it. */
    const pair = async (count: number): Promise<string[]> => {
      const piece = await piped(bpmn, 'bpmn');
      const scenarios: string[] = [];
      for (let i = 0; i < count; i++) scenarios.push(await piped(JSON.stringify({ ...example, model: piece })));
      return [piece, ...scenarios];
    };
    const own = JSON.stringify({ ...example, model: 'model.bpmn' });
    const archive = join(dir, 'p.lila');
    await cp(PEDIDO, archive);
    const one = ['--replications', '1'];
    const ran = async (...args: string[]): Promise<void> => {
      const { code, out } = await lila(...args);
      expect(out).not.toContain(PIPE);
      expect([args, code, code === 0 ? '' : out]).toEqual([args, 0, '']);
    };
    await ran('validate', await piped(bpmn, 'bpmn'));
    await ran('run', ...(await pair(1)), ...one);
    await ran('compare', ...(await pair(2)), ...one);
    await ran('export', 'diagram', await piped(bpmn, 'bpmn'), '--out', join(dir, 'd.svg'));
    await ran('process', 'create', '--outline', await piped(await readFile(join(EXAMPLE, '../outline', 'credit-application.json'), 'utf8')), '-p', join(dir, 'n.lila'));
    await ran('process', 'edit', '-p', archive, `--ops=${await piped('[{"op":"rename","id":"Process_Restaurante","name":"R"}]')}`, '--dry-run');
    await ran('process', 'import', '-p', archive, '--bpmn', await piped(bpmn, 'bpmn'), '--replace', '--dry-run');
    await ran('process', 'import', '-p', archive, `--bpmn=${await piped(bpmn, 'bpmn')}`, '--replace', '--dry-run');
    await ran('project', 'create', join(dir, 'a.lila'), '--name', 'n', '--bpmn', await piped(bpmn, 'bpmn'), '--scenario', `as-is=${await piped(own)}`, '--scenario', `b=${await piped(own)}`);
    await ran('project', 'create', join(dir, 'b.lila'), '--name', 'n', `--bpmn=${await piped(bpmn, 'bpmn')}`, `--scenario=as-is=${await piped(own)}`);
    await ran('scenario', 'patch', archive, 'as-is', '--patch', await piped('[{"op":"replace","path":"/name","value":"N"}]'), '--dry-run');
    await ran('scenario', 'import', archive, 'as-is', await piped('section,id,key,value,unit\nrun,,replications,2,\n', 'csv'), '--dry-run');
    // A scenario the user typed may name a stream of the process.
    await writeFile(join(dir, 'stdin.json'), JSON.stringify({ version: 1, extends: '/dev/stdin' }));
    await writeFile(join(dir, 'fed.json'), scenario);
    const fed = spawn('sh', ['-c', 'cat "$0" | "$1" "$2" run "$3" "$4" --replications 1', join(dir, 'fed.json'), process.execPath, BIN, model, join(dir, 'stdin.json')], { timeout: 20_000 });
    fed.stdout.resume();
    expect(await new Promise((resolve) => fed.on('close', resolve))).toBe(0);
  });
});
