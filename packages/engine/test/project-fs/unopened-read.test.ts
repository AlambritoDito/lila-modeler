/** #1398: a refused read, and `rememberState`, leave what this process knows of a project as it was. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeLila } from '../../src/project/index.js';
import {
  adoptDiskState,
  diskState,
  isOwnSnapshot,
  readLilaFile,
  readProjectFolder,
  readQuietly,
  rememberState,
} from '../../src/project-fs/index.js';

/** Holds a listing of a `catalog` folder until the test lets it fail. */
const gate = vi.hoisted(() => ({ fail: undefined as undefined | Promise<void>, reached: () => {}, pass: 0 }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    readdir: (async (path: string, options: never) => {
      if (gate.fail !== undefined && path.endsWith('catalog') && gate.pass-- <= 0) {
        const { fail } = gate;
        gate.fail = undefined;
        gate.reached();
        await fail;
        throw Object.assign(new Error('refused'), { code: 'EIO' });
      }
      return fs.readdir(path, options);
    }) as typeof fs.readdir,
  };
});

const XML = '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>';
const MANIFEST = JSON.stringify({ version: 1, id: 'p1', name: 'p', model: { id: 'P', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} });
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lila-remember-'));
  await writeFile(join(dir, 'model.bpmn'), XML);
  await writeFile(join(dir, 'lila-project.json'), MANIFEST);
  await writeFile(join(dir, 'a.scenario.json'), '{"version":1,"name":"A"}');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const change = (): Promise<void> => writeFile(join(dir, 'model.bpmn'), `${XML}\n<!-- theirs -->`);

describe('rememberState (#1398)', () => {
  it('puts back exactly what was known, under `root` only, a trailing separator or not', async () => {
    const role = join(dir, 'catalog', 'role', 'role-1pzd7k2m9q4x.json');
    await mkdir(join(dir, 'catalog', 'role'), { recursive: true });
    await writeFile(role, '{"type":"role","id":"role-1pzd7k2m9q4x","name":"Mine","revision":1}');
    await readProjectFolder(dir);
    const other = await mkdtemp(join(tmpdir(), 'lila-remember-other-'));
    try {
      await writeFile(join(other, 'model.bpmn'), XML);
      const before = diskState(dir);
      const restore = rememberState(`${dir}/`);
      await change();
      // What the next read gives up: a scenario that is gone, an object that is broken.
      await rm(join(dir, 'a.scenario.json'));
      await writeFile(role, '{');
      await writeFile(join(dir, 'catalog', 'role', 'role-7k2m9q4x1pzd.json'), '{"type":"role","id":"role-7k2m9q4x1pzd","name":"R","revision":1}');
      await readProjectFolder(dir);
      await readProjectFolder(other);
      expect(diskState(dir)).not.toEqual(before);
      restore();
      expect(diskState(dir)).toEqual(before);
      expect(await isOwnSnapshot(join(other, 'model.bpmn'))).toBe(true);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it.each([
    ['the root of the file system', (): string => parse(dir).root],
    ['a root that ends in a separator', (): string => dir + sep],
  ])('covers everything under %s', async (_what, rootOf) => {
    const restore = rememberState(dir);
    await readProjectFolder(dir);
    const known = diskState(rootOf()).map(([name]) => join(rootOf(), name));
    expect(known).toContain(join(dir, 'model.bpmn'));
    restore();
    expect(diskState(dir)).toEqual([]);

    const nothing = rememberState(rootOf());
    await readProjectFolder(dir);
    nothing();
    expect(diskState(dir)).toEqual([]);

    await readProjectFolder(dir);
    adoptDiskState(rootOf(), []);
    // The files; the other rows belong to the exact root a project was read at.
    expect(diskState(dir).filter(([name]) => !name.startsWith('\0'))).toEqual([]);
  });

  it('puts back the records of a `.lila` that came from another session', async () => {
    const file = join(dir, 'p.lila');
    await writeFile(file, encodeLila((await readProjectFolder(dir)).document));
    adoptDiskState(file, [['\0catalog/role/role-7k2m9q4x1pzd.json', 0, 0, false]]);
    const before = diskState(file);
    const restore = rememberState(file);
    await readLilaFile(file);
    restore();
    expect(diskState(file)).toEqual(before);
  });

  it('in doubt, a file first recorded since then is kept as changed; one known before is as it was', async () => {
    await writeFile(join(dir, 'b.scenario.json'), '{"version":1,"name":"B"}');
    await readProjectFolder(dir, 'model.bpmn');
    const before = diskState(dir);
    const restore = rememberState(dir);
    await writeFile(join(dir, 'c.scenario.json'), '{"version":1,"name":"C"}');
    await readProjectFolder(dir);
    restore(true);
    expect(diskState(dir).filter(([name]) => name !== 'c.scenario.json')).toEqual(before);
    expect(diskState(dir).find(([name]) => name === 'c.scenario.json')).toEqual(['c.scenario.json', -1, -1, false]);
  });
});

describe('a refused folder read (#1398)', () => {
  /** `pass`: the listings of `catalog` let through: a read records what the folder holds first (#1401). */
  const refused = (pass = 1): { fail: () => void; reached: Promise<void> } => {
    let fail = (): void => {};
    gate.pass = pass;
    gate.fail = new Promise<void>((resolve) => (fail = resolve));
    const reached = new Promise<void>((resolve) => (gate.reached = resolve));
    return { fail, reached };
  };

  it('leaves what was known before it', async () => {
    await readProjectFolder(dir);
    const before = diskState(dir);
    await change();
    const { fail } = refused();
    fail();
    await expect(readProjectFolder(dir)).rejects.toThrow('refused');
    expect(diskState(dir)).toEqual(before);
  });

  it('does not take back another read that succeeded while it ran', async () => {
    await readProjectFolder(dir);
    const { fail, reached } = refused();
    const failing = expect(readProjectFolder(dir)).rejects.toThrow('refused');
    await reached;
    await change();
    await readProjectFolder(dir);
    const after = diskState(dir);
    fail();
    await failing;
    expect(diskState(dir)).toEqual(after);
  });

  it('is not refused over the record of what the folder holds (#1401)', async () => {
    const { fail } = refused(0);
    fail();
    await expect(readProjectFolder(dir)).resolves.toMatchObject({ problems: [] });
  });

  it('stays quiet when the read only lists', async () => {
    await readProjectFolder(dir);
    const before = diskState(dir);
    const { fail, reached } = refused(0); // A quiet read records nothing.
    const failing = expect(readQuietly(() => readProjectFolder(dir))).rejects.toThrow('refused');
    await reached;
    // A loose diagram of the folder: recorded, but not a new state of the project.
    await writeFile(join(dir, 'ventas.bpmn'), XML);
    await readProjectFolder(dir, 'ventas.bpmn');
    const after = diskState(dir);
    fail();
    await failing;
    expect(after).not.toEqual(before);
    expect(diskState(dir)).toEqual(after);
  });
});
