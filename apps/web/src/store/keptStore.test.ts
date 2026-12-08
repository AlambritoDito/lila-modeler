/**
 * #818: the contract of the browser's byte store (RM-04 § 5.3) on `MemoryKeptStore`, which keeps
 * the same keys and values as the IndexedDB store. The IndexedDB implementation itself is checked
 * in a real browser (no `fake-indexeddb`: RM-04 § 20).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { LilaPreserved } from '@lila-modeler/engine/project';
import { byteOrder, createKeptStore, MemoryKeptStore, projectHash } from './keptStore';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const PRESERVED: LilaPreserved = {
  entries: { 'notes.md': bytes('kept note'), 'maps/m.json': bytes('{}') },
  objects: { 'catalog/role/role-7k2m9q4x1pzd.json': bytes('{ "type":"role" }\n') },
  slugs: ['front-desk', 'billing'],
  models: { 'front-desk': 'Process_FrontDesk', billing: 'Process_Billing' },
};

describe('MemoryKeptStore (#818)', () => {
  it('hashes the project id with sha256, as kept.v1 does', async () => {
    expect(await projectHash('qa-project')).toBe(sha('qa-project'));
  });

  it('keys are [sha256 of id, entry | object | meta, name] and the values carry bytes and size', async () => {
    const store = new MemoryKeptStore();
    expect(await store.save('qa-project', PRESERVED)).toBe('stored');
    const h = sha('qa-project');
    expect(store.keys().map((k) => [...k]).sort()).toEqual([
      [h, 'entry', 'maps/m.json'],
      [h, 'entry', 'notes.md'],
      [h, 'meta', ''],
      [h, 'object', 'catalog/role/role-7k2m9q4x1pzd.json'],
    ]);
    const nota = store.records.get(JSON.stringify([h, 'entry', 'notes.md']))![1] as { bytes: Blob; size: number };
    expect(nota.size).toBe(9);
    expect(nota.bytes).toBeInstanceOf(Blob);
    expect(store.records.get(JSON.stringify([h, 'meta', '']))![1]).toEqual({ slugs: PRESERVED.slugs, models: PRESERVED.models });
  });

  it('load gives back the whole LilaPreserved; nothing stored is null', async () => {
    const store = new MemoryKeptStore();
    await store.save('qa-project', PRESERVED);
    expect(await store.load('qa-project')).toEqual(PRESERVED);
    expect(await store.load('other')).toBeNull();
    const sinModelos = { entries: {}, objects: { 'catalog/role/role-7k2m9q4x1pzd.json': bytes('{}') }, slugs: [] };
    await store.save('v1', sinModelos);
    expect(await store.load('v1')).toEqual(sinModelos);
  });

  it('save makes the store hold that project alone; clear deletes everything', async () => {
    const store = new MemoryKeptStore();
    await store.save('a', PRESERVED);
    await store.save('b', PRESERVED);
    expect(await store.load('a')).toBeNull();
    await store.save('b', { entries: { 'notes.md': bytes('new') }, objects: {}, slugs: [] });
    expect(Object.keys((await store.load('b'))!.entries)).toEqual(['notes.md']);
    await store.clear();
    expect(store.keys()).toEqual([]);
  });

  it('kept.v1 names sort by their UTF-8 bytes', () => {
    expect(['😀.txt', 'ｆ.txt', 'B', 'a'].sort(byteOrder)).toEqual(['B', 'a', 'ｆ.txt', '😀.txt']);
    expect(['😀.txt', 'ｆ.txt'].sort()).toEqual(['😀.txt', 'ｆ.txt']);
  });

  it('a record whose size does not match its bytes is unreadable: null', async () => {
    const store = new MemoryKeptStore();
    await store.save('qa-project', PRESERVED);
    const clave = JSON.stringify([sha('qa-project'), 'entry', 'notes.md']);
    const [key] = store.records.get(clave)!;
    store.records.set(clave, [key, { bytes: new Blob([bytes('kept') as BlobPart]), size: 9 }]);
    expect(await store.load('qa-project')).toBeNull();
  });

  it('ids (#762): a project `constructor` with entries `__proto__` and `maps/constructor.json` round-trips', async () => {
    const entries = Object.fromEntries([['__proto__', bytes('proto')], ['maps/constructor.json', bytes('{}')]]) as Record<string, Uint8Array>;
    const raros: LilaPreserved = { entries, objects: {}, slugs: ['constructor'], models: Object.fromEntries([['__proto__', 'P']]) as Record<string, string> };
    const store = new MemoryKeptStore();
    await store.save('toString', PRESERVED);
    await store.save('constructor', raros);
    const leido = (await store.load('constructor'))!;
    expect(Object.hasOwn(leido.entries, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(leido.entries)).toBe(Object.prototype);
    expect(new TextDecoder().decode(leido.entries['__proto__'])).toBe('proto');
    expect(Object.keys(leido.entries).sort()).toEqual(['__proto__', 'maps/constructor.json']);
    expect(Object.hasOwn(leido.models!, '__proto__')).toBe(true);
    expect(await store.load('toString')).toBeNull();
  });

  it('an unavailable store refuses nothing: save fails, load is null', async () => {
    const store = new MemoryKeptStore(false);
    expect(await store.save('qa-project', PRESERVED)).toBe('failed');
    expect(await store.load('qa-project')).toBeNull();
    await expect(store.clear()).resolves.toBeUndefined();
  });

  it('createKeptStore without indexedDB (jsdom, a blocked browser) is not available', () => {
    expect(createKeptStore().available).toBe(false);
  });
});
