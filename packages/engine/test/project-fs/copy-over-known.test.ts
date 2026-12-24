/**
 * #1401: a copy replaces a folder whole, but in a folder this process has read or written it neither
 * removes nor writes over what another program added or changed there since. Real files.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectDocument } from '../../src/project/index.js';
import {
  adoptDiskState,
  diskState,
  keptFromFolder,
  keptFromPreserved,
  readLilaFile,
  readProjectFolder,
  readQuietly,
  rememberState,
  writeProjectFolder,
} from '../../src/project-fs/index.js';

const xml = (id: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test">
  <bpmn:process id="${id}" isExecutable="false"><bpmn:startEvent id="S"/></bpmn:process>
</bpmn:definitions>`;
const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);
const MODEL = { id: 'P', name: 'model.bpmn', revision: 1 };

/** The same project in its two folder layouts: one process at the root, or a repository. */
const LAYOUTS = [
  {
    layout: 'version 1',
    at: '',
    files: (): Record<string, Uint8Array> => ({
      'lila-project.json': json({ version: 1, id: 'p', name: 'P', model: MODEL, scenarioRevisions: {} }),
      'model.bpmn': strToU8(xml('P')),
    }),
  },
  {
    layout: 'repository',
    at: 'processes/front/',
    files: (): Record<string, Uint8Array> => ({
      'lila-project.json': json({ version: 3, id: 'p', name: 'P', processes: [{ id: 'process-4k9w2m7q1z8c', slug: 'front', name: 'front', model: MODEL, scenarioRevisions: {} }] }),
      'processes/front/model.bpmn': strToU8(xml('P')),
    }),
  },
] as const;
const ATTACHMENT = 'attachments/note.txt';
const THEIRS = 'attachments/theirs.txt';

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'lila-copy-known-')));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Writes by hand, as another program would. */
async function put(name: string, entries: Record<string, Uint8Array | string>): Promise<string> {
  const dir = join(tmp, name);
  for (const [file, content] of Object.entries(entries)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), content);
  }
  return dir;
}
const text = (dir: string, file: string): Promise<string | null> => readFile(join(dir, file), 'utf8').catch(() => null);
const refused = { code: 'E-CAMBIO-EXTERNO' };

describe.each(LAYOUTS)('a copy over a folder this process knows, $layout (#1401)', ({ layout, at, files }) => {
  const withAttachment = (content = 'ours'): Record<string, Uint8Array | string> => ({ ...files(), [ATTACHMENT]: content });
  /** The source of the copies: a clone with no attachments, so that a copy removes the destination's. */
  let document: ProjectDocument;
  let from: { kept: ReturnType<typeof keptFromFolder> };
  beforeEach(async () => {
    const source = await put('source', files());
    const read = await readProjectFolder(source);
    document = read.document;
    from = { kept: keptFromFolder(source, read.kept) };
  });
  const copy = (to: string, options: Parameters<typeof writeProjectFolder>[2] = from): Promise<unknown> => writeProjectFolder(to, document, options);

  it('removes what it read there', async () => {
    const to = await put('to', withAttachment());
    await readProjectFolder(to);
    await copy(to);
    expect(await text(to, ATTACHMENT)).toBeNull();
  });

  it.each([THEIRS, `${at}theirs.scenario.json`, `${at}runs/theirs.result.json`, 'processes/back/model.bpmn'])(
    'does not remove %s, added since',
    async (name) => {
      const to = await put('to', withAttachment());
      await readProjectFolder(to);
      await put('to', { [name]: '{}' });
      await expect(copy(to)).rejects.toMatchObject(refused);
      expect(await text(to, name)).toBe('{}');
      expect(await text(to, ATTACHMENT)).toBe('ours');
    },
  );

  it('does not remove what changed since; asked to overwrite, it does', async () => {
    const to = await put('to', withAttachment());
    await readProjectFolder(to);
    await put('to', { [ATTACHMENT]: 'changed outside' });
    await expect(copy(to)).rejects.toMatchObject(refused);
    expect(await text(to, ATTACHMENT)).toBe('changed outside');
    await copy(to, { ...from, overwrite: true });
    expect(await text(to, ATTACHMENT)).toBeNull();
  });

  it('a folder it never read or wrote is replaced as before', async () => {
    const to = await put('to', withAttachment());
    await copy(to);
    expect(await text(to, ATTACHMENT)).toBeNull();
  });

  it('a folder known by its model alone is checked too', async () => {
    const to = await put('to', { [`model.bpmn`]: xml('P') });
    await readProjectFolder(to);
    await put('to', { [THEIRS]: 'theirs' });
    await expect(copy(to)).rejects.toMatchObject(refused);
  });

  it('a read that is taken back, or that only lists, does not vouch for what it found', async () => {
    const to = await put('to', files());
    await readProjectFolder(to);
    await put('to', { [THEIRS]: 'theirs' });
    const restore = rememberState(to);
    await readProjectFolder(to);
    restore();
    await readQuietly(() => readProjectFolder(to));
    await expect(copy(to)).rejects.toMatchObject(refused);
  });

  it('knows what it wrote there itself, a run too', async () => {
    const source = await put('with-run', { ...files(), [`${at}runs/r1.result.json`]: json({ id: 'r1', scenarioName: 'A', inputs: {} }) });
    const read = await readProjectFolder(source);
    const to = join(tmp, 'to');
    await mkdir(to);
    await writeProjectFolder(to, read.document, { saveAs: true, kept: keptFromFolder(source, read.kept) });
    expect(await text(to, `${at}runs/r1.result.json`)).not.toBeNull();
    await copy(to);
    expect(await text(to, `${at}runs/r1.result.json`)).toBeNull();
  });

  it('a save in place does not take what another program added for its own', async () => {
    const to = await put('to', files());
    const read = await readProjectFolder(to);
    await put('to', { [THEIRS]: 'theirs' });
    await writeProjectFolder(to, read.document, {});
    await expect(copy(to)).rejects.toMatchObject(refused);
  });

  it.each(['a folder', 'a .lila'])('from %s, writes over what was added only when it already holds the same', async (kind) => {
    const entries = { ...files(), [ATTACHMENT]: strToU8('ours') };
    let kept: ReturnType<typeof keptFromFolder>;
    if (kind === 'a folder') {
      const source = await put('full', entries);
      const read = await readProjectFolder(source);
      kept = keptFromFolder(source, read.kept);
    } else {
      await writeFile(join(tmp, 'full.lila'), zipSync(entries));
      kept = keptFromPreserved((await readLilaFile(join(tmp, 'full.lila'))).preserved);
    }
    const to = await put('to', files());
    await readProjectFolder(to);
    await put('to', { [ATTACHMENT]: 'theirs' });
    await expect(copy(to, { kept })).rejects.toMatchObject(refused);
    expect(await text(to, ATTACHMENT)).toBe('theirs');
    await put('to', { [ATTACHMENT]: 'ours' });
    await copy(to, { kept });
    expect(await text(to, ATTACHMENT)).toBe('ours');
  });

  it('a file outside the layout is written over as before', async () => {
    await writeFile(join(tmp, 'full.lila'), zipSync({ ...files(), 'notes.md': strToU8('carried') }));
    const { preserved } = await readLilaFile(join(tmp, 'full.lila'));
    const to = await put('to', files());
    await readProjectFolder(to);
    await put('to', { 'notes.md': 'theirs' });
    await copy(to, { kept: keptFromPreserved(preserved) });
    expect(await text(to, 'notes.md')).toBe('carried');
  });

  it('a recovery record keeps what was read; adopting one forgets what was read after it', async () => {
    const to = await put('to', { ...withAttachment(), [`${at}a.scenario.json`]: json({ version: 1, name: 'A' }) });
    await readProjectFolder(to);
    await readProjectFolder(await put('elsewhere', withAttachment())); // no part of the record of `to`
    const state = diskState(to);
    // One row for each file: the kept entry, which only the listing knows, in its own form.
    const rows = state.map(([name]) => name).filter((name) => !name.startsWith('\0@'));
    expect(rows.sort()).toEqual([`\0#${join(ATTACHMENT)}`, join('lila-project.json'), join(`${at}a.scenario.json`), join(`${at}model.bpmn`)].sort());
    adoptDiskState(to, []);
    adoptDiskState(to, state);
    expect([...diskState(to)].sort()).toEqual([...state].sort());
    await copy(to); // removes the scenario and the attachment, both as the record has them
    expect(await text(to, ATTACHMENT)).toBeNull();
    expect(await text(to, `${at}a.scenario.json`)).toBeNull();

    await put('to', { [THEIRS]: 'theirs' });
    const after = diskState(to);
    await readProjectFolder(to);
    adoptDiskState(to, after);
    await expect(copy(to)).rejects.toMatchObject(refused);
    expect(await text(to, THEIRS), layout).toBe('theirs');
  });
});
