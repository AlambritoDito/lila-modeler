/**
 * #1392: what this process knows of the processes, scenarios and runs of each project it read or
 * wrote, so that a save in place tells what another program added from what was deleted here. The
 * rule of #1359: deleted only what the first read found or a write wrote; a later read only takes
 * out; a doubt keeps. `lilaFile.ts` and `projectIO.ts` share it.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { processesOf, processSlug, type ProcessDocument, type ProcessManifest, type ProjectDocument } from '../project/index.js';

/**
 * Keys: `s:<slug>` (a process, with its id as value), `p:<id>`, `r:<model id>` (the one process of a
 * version 1 project), `<slug>/<file>` (a scenario, with its digest) and `<slug>/runs/<id>`; the slug
 * is empty in a version 1 project.
 */
export interface Known {
  /** What may be taken for deleted. */
  held: Map<string, string>;
  /** Everything read or written: what is not here is another program's. */
  seen: Set<string>;
  /** `false` after a recovery record that says nothing of this. */
  readonly informed: boolean;
}

const known = new Map<string, Known>();

/** `files`: the scenarios and runs too, which only a `.lila` needs (a folder keeps theirs itself). */
function keysOf(document: ProjectDocument, files: boolean): Map<string, string> {
  const keys = new Map<string, string>();
  const repository = document.process !== undefined || (document.processes?.length ?? 0) > 0;
  for (const p of processesOf(document)) {
    const at = repository ? p.slug : '';
    keys.set(repository ? `s:${p.slug}` : `r:${p.model.id}`, repository ? (p.id ?? '') : '');
    if (p.id !== undefined) keys.set(`p:${p.id}`, '');
    if (!files) continue;
    for (const [name, scenario] of Object.entries(p.scenarios)) {
      keys.set(`${at}/${name}`, createHash('sha1').update(JSON.stringify(scenario)).digest('base64url').slice(0, 12));
    }
    for (const run of p.runs) keys.set(`${at}/runs/${run.id}`, '');
  }
  return keys;
}

/** After a read of `path` that succeeded. */
export function noteProcessesRead(path: string, document: ProjectDocument, files: boolean): void {
  const keys = keysOf(document, files);
  const there = known.get(resolve(path));
  if (there === undefined) {
    known.set(resolve(path), { held: keys, seen: new Set(keys.keys()), informed: true });
    return;
  }
  for (const [key, value] of there.held) if (keys.get(key) !== value) there.held.delete(key);
  for (const key of keys.keys()) there.seen.add(key);
}

/** After a write of `document` to `path`. */
export function noteProcessesWritten(path: string, document: ProjectDocument, files: boolean): void {
  const keys = keysOf(document, files);
  known.set(resolve(path), { held: keys, seen: new Set(keys.keys()), informed: true });
}

/** What is known of the file or folder that `paths` name (a link and its target), or `null`. */
export function knownAt(paths: readonly string[]): Known | null {
  const found = paths.flatMap((path) => known.get(resolve(path)) ?? []);
  if (found.length === 0) return null;
  return {
    held: new Map(found.flatMap((k) => [...k.held])),
    seen: new Set(found.flatMap((k) => [...k.seen])),
    informed: found.some((k) => k.informed),
  };
}

/** The rows of a `DiskState` for `path`: `[NUL @ key NUL value, 0, 0, held]`, after a first bare `NUL @`. */
export function processRows(path: string): (readonly [string, number, number, boolean])[] {
  const there = known.get(resolve(path));
  if (there === undefined || !there.informed) return [];
  const rows = [...there.seen].map((key) => [`\0@${key}\0${there.held.get(key) ?? ''}`, 0, 0, there.held.has(key)] as const);
  return [['\0@', 0, 0, false], ...rows];
}

/** Replaces what is known of `path` with the `processRows` among `state`. */
export function adoptProcessRows(path: string, state: readonly (readonly [string, number, number, boolean])[]): void {
  const held = new Map<string, string>();
  const seen = new Set<string>();
  let informed = false;
  for (const [name, , , owned] of state) {
    if (!name.startsWith('\0@')) continue;
    informed = true;
    const [key, value = ''] = name.slice(2).split('\0') as [string, string?];
    if (key === '') continue;
    seen.add(key);
    if (owned) held.set(key, value);
  }
  known.set(resolve(path), { held, seen, informed });
}

export interface Matched {
  /** The processes of the document, with the slug and id the disk has them under. */
  readonly own: readonly ProcessDocument[];
  /** Each process on disk that is one of `own`. */
  readonly pairs: readonly { readonly disk: ProcessManifest; readonly mine: ProcessDocument; readonly unseen: boolean }[];
  /** The processes on disk the document does not have and this process never held. */
  readonly foreign: readonly ProcessManifest[];
}

/** The processes of `document` against those the manifest on disk lists. */
export function matchProcesses(document: ProjectDocument, disk: readonly ProcessManifest[], k: Known | null): Matched {
  const holds = (m: ProcessManifest, i: number): boolean => {
    if (k === null) return false;
    if (m.id !== undefined && k.held.has(`p:${m.id}`)) return true;
    const id = k.held.get(`s:${m.slug}`);
    if (id !== undefined && (id === '' || m.id === undefined || id === m.id)) return true;
    return i === 0 && k.held.has(`r:${m.model.id}`);
  };
  const saw = (m: ProcessManifest, i: number): boolean =>
    k !== null && (k.seen.has(`s:${m.slug}`) || (m.id !== undefined && k.seen.has(`p:${m.id}`)) || (i === 0 && k.seen.has(`r:${m.model.id}`)));
  let own = processesOf(document);
  const found = new Map<ProcessManifest, number>();
  if (document.process === undefined && (document.processes?.length ?? 0) === 0) {
    // A version 1 document names no slug: the model tells, then the name, then what it held.
    const only = own[0]!;
    const sameModel = disk.filter((m) => m.model.id === only.model.id);
    const match = (sameModel.length === 1 ? sameModel[0] : undefined) ?? disk.find((m) => m.slug === only.slug) ?? (disk.length > 0 && holds(disk[0]!, 0) ? disk[0] : undefined);
    if (match !== undefined) found.set(match, 0);
    own = [{ ...only, slug: match?.slug ?? processSlug(only.name, disk.map((m) => m.slug)) }];
  } else {
    for (const m of disk) {
      const i = own.findIndex((p) => (p.id !== undefined && m.id !== undefined ? p.id === m.id : p.slug === m.slug));
      if (i >= 0) found.set(m, i);
    }
  }
  const ids = new Map([...found].map(([m, i]) => [i, m.id]));
  own = own.map((p, i) => {
    const id = p.id ?? ids.get(i);
    return id === undefined ? p : { ...p, id };
  });
  const pairs = [...found].map(([m, i]) => ({ disk: m, mine: own[i]!, unseen: !saw(m, disk.indexOf(m)) }));
  const foreign = disk.filter((m, i) => !found.has(m) && !holds(m, i));
  return { own, pairs, foreign };
}

/** The keys under which the scenario or run `rest` of the disk process `slug` may be known. */
export function fileKeys(rest: string, ...slugs: readonly (string | undefined)[]): string[] {
  return slugs.flatMap((slug) => (slug === undefined ? [] : [`${slug}/${rest}`]));
}
