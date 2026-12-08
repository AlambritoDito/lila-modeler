/**
 * The browser's byte store for what a `.lila` keeps beside its document (RM-04 § 5.3, #818): the
 * whole `LilaPreserved` of the open project — kept entries, the bytes of its catalog objects, its
 * slugs and models — mirrored in IndexedDB so a reload does not lose them. `localStorage` holds the
 * document (`lila.project.v1`); bytes cannot go there.
 *
 * Behind an interface so the tests run on `MemoryKeptStore` in jsdom with no new dependency; the
 * IndexedDB implementation is checked in a real browser (RM-04 § 20).
 */
import type { LilaPreserved } from '@lila-modeler/engine/project';
import { databaseName } from '../channel';

export interface KeptStore {
  /** `false`: no `indexedDB` or no `crypto.subtle`, storage blocked, or the database did not open. */
  readonly available: boolean;
  /** Opens the database (creating it, writing no record): `false` when it cannot be opened. */
  ready(): Promise<boolean>;
  /**
   * Makes the store hold `preserved` for `projectId` and nothing of any other project, in one
   * transaction: another tab sees the old contents or the new ones, never a mix (#818, QA M2).
   * `token` goes into the `meta` record of that same transaction.
   */
  save(projectId: string, preserved: LilaPreserved, token: string): Promise<'stored' | 'failed'>;
  /**
   * What `save` stored for `projectId` with `token`; `null` when nothing is stored, it cannot be
   * read, or it was stored by another write (another token: QA M3).
   */
  load(projectId: string, token: string): Promise<LilaPreserved | null>;
  /** Deletes every record. */
  clear(): Promise<void>;
}

/** `[<sha256 of project id>, 'entry' | 'object' | 'meta', <entry name, '' for meta>]`. */
export type KeptKey = readonly [string, 'entry' | 'object' | 'meta', string];
interface BytesValue { readonly bytes: Blob; readonly size: number }
interface MetaValue { readonly token: string; readonly slugs: readonly string[]; readonly models?: Readonly<Record<string, string>> }
type KeptRecord = readonly [KeptKey, BytesValue | MetaValue];

/** Lowercase hex sha256 of `text` (UTF-8): the project part of every key, and of `kept.v1`. */
export async function projectHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares two names by their UTF-8 bytes (`kept.v1`'s order, QA N5), not by UTF-16 code units. */
export function byteOrder(a: string, b: string): number {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/** The records of one project. */
function recordsOf(hash: string, preserved: LilaPreserved, token: string): KeptRecord[] {
  const bytes = (kind: 'entry' | 'object', all: Readonly<Record<string, Uint8Array>>): KeptRecord[] =>
    Object.entries(all).map(([name, data]) => [[hash, kind, name], { bytes: new Blob([data as Uint8Array<ArrayBuffer>]), size: data.byteLength }]);
  const meta: MetaValue = preserved.models === undefined ? { token, slugs: preserved.slugs } : { token, slugs: preserved.slugs, models: preserved.models };
  return [...bytes('entry', preserved.entries), ...bytes('object', preserved.objects), [[hash, 'meta', ''], meta]];
}

/**
 * `LilaPreserved` from one project's records; `null` without its `meta`, with another write's
 * `token`, or with a size that does not match.
 */
async function preservedOf(records: readonly KeptRecord[], token: string): Promise<LilaPreserved | null> {
  const entries: [string, Uint8Array][] = [];
  const objects: [string, Uint8Array][] = [];
  let meta: MetaValue | null = null;
  for (const [[, kind, name], value] of records) {
    if (kind === 'meta') { meta = value as MetaValue; continue; }
    const { bytes, size } = value as BytesValue;
    const data = new Uint8Array(await bytes.arrayBuffer());
    if (data.byteLength !== size) return null;
    (kind === 'entry' ? entries : objects).push([name, data]);
  }
  if (meta === null || meta.token !== token) return null;
  // `Object.fromEntries` defines own properties, so an entry named `__proto__` stays an entry.
  return { entries: Object.fromEntries(entries), objects: Object.fromEntries(objects), slugs: [...meta.slugs], ...(meta.models === undefined ? {} : { models: meta.models }) };
}

/** For jsdom tests: the same records and keys, in a `Map` keyed by the JSON of the key. */
export class MemoryKeptStore implements KeptStore {
  readonly records = new Map<string, KeptRecord>();
  constructor(readonly available = true) {}

  /** Every key held. */
  keys(): KeptKey[] {
    return [...this.records.values()].map(([key]) => key);
  }

  async ready(): Promise<boolean> {
    return this.available;
  }

  async save(projectId: string, preserved: LilaPreserved, token: string): Promise<'stored' | 'failed'> {
    if (!this.available) return 'failed';
    const hash = await projectHash(projectId);
    this.records.clear();
    for (const record of recordsOf(hash, preserved, token)) this.records.set(JSON.stringify(record[0]), record);
    return 'stored';
  }

  async load(projectId: string, token: string): Promise<LilaPreserved | null> {
    if (!this.available) return null;
    const hash = await projectHash(projectId);
    return preservedOf([...this.records.values()].filter(([key]) => key[0] === hash), token);
  }

  async clear(): Promise<void> {
    if (this.available) this.records.clear();
  }
}

/** The transaction's outcome as a promise: resolves on `complete`, rejects on `error` or `abort`. */
function terminada(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

const STORE = 'entries';

/**
 * RM-04 § 5.3: database `lila-kept-entries` (another name on the beta channel, `databaseName`),
 * version 1, one object store `entries` with out-of-line array keys. Every failure — no database,
 * a quota, a blocked profile — is `'failed'`, `null` or nothing: the caller refuses nothing.
 */
export class IndexedDbKeptStore implements KeptStore {
  available = true;
  private abierta: Promise<IDBDatabase | null> | null = null;

  /** Opened on first use, not on page load: a session with nothing kept never creates the database (QA N1). */
  private get db(): Promise<IDBDatabase | null> {
    this.abierta ??= new Promise<IDBDatabase | null>((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(databaseName('kept-entries'), 1);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    }).then((db) => {
      if (db === null) this.available = false;
      return db;
    });
    return this.abierta;
  }

  /** Every key of project `hash`: arrays compare element by element, and an array sorts after any string. */
  private static range(hash: string): IDBKeyRange {
    return IDBKeyRange.bound([hash], [hash, []]);
  }

  async ready(): Promise<boolean> {
    return await this.db !== null;
  }

  async save(projectId: string, preserved: LilaPreserved, token: string): Promise<'stored' | 'failed'> {
    const db = await this.db;
    if (db === null) return 'failed';
    let tx: IDBTransaction | null = null;
    try {
      const hash = await projectHash(projectId);
      tx = db.transaction(STORE, 'readwrite');
      const fin = terminada(tx);
      // Rejections of `fin` after a synchronous throw below are handled by the abort.
      fin.catch(() => undefined);
      const store = tx.objectStore(STORE);
      store.clear();
      for (const [key, value] of recordsOf(hash, preserved, token)) store.put(value, [...key]);
      await fin;
      return 'stored';
    } catch (error) {
      // A `put` that throws (not one that fails later) would otherwise let the `clear` commit.
      try { tx?.abort(); } catch { /* already finished */ }
      console.warn('[lila] the kept entries could not be stored in IndexedDB', error);
      return 'failed';
    }
  }

  async load(projectId: string, token: string): Promise<LilaPreserved | null> {
    const db = await this.db;
    if (db === null) return null;
    try {
      const hash = await projectHash(projectId);
      const tx = db.transaction(STORE, 'readonly');
      const fin = terminada(tx);
      const store = tx.objectStore(STORE);
      const keys = store.getAllKeys(IndexedDbKeptStore.range(hash));
      const values = store.getAll(IndexedDbKeptStore.range(hash));
      await fin;
      const records = (keys.result as unknown as KeptKey[]).map((key, i): KeptRecord => [key, values.result[i] as BytesValue | MetaValue]);
      return await preservedOf(records, token);
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    const db = await this.db;
    if (db === null) return;
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const fin = terminada(tx);
      tx.objectStore(STORE).clear();
      await fin;
    } catch (error) {
      console.warn('[lila] the kept entries could not be deleted from IndexedDB', error);
    }
  }
}

/**
 * IndexedDB when the browser has it and can hash (`crypto.subtle` needs a secure context);
 * otherwise a store that is not available, so the open shows today's warning (QA N3).
 */
export function createKeptStore(): KeptStore {
  let idb: IDBFactory | undefined;
  try {
    idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  } catch {
    // Some browsers throw on the property itself when site data is blocked.
  }
  return idb === undefined || globalThis.crypto?.subtle === undefined ? new MemoryKeptStore(false) : new IndexedDbKeptStore();
}
