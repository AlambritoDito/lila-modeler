/**
 * #1392: what this process knows of the processes, scenarios and runs of each project it read or
 * wrote, so that a save in place tells what another program added from what was deleted here. As for
 * the records of #1391, the last successful read or write replaces what is known; a rejected read
 * changes nothing. A read that does not become the open project is taken back with `rememberState`
 * (#1398); the desktop does it for an Open, not yet for a reload (#1471). `lilaFile.ts` and
 * `projectIO.ts` share it.
 */
import { resolve } from 'node:path';
import { processesOf, processSlug, type ProcessDocument, type ProcessManifest, type ProjectDocument } from '../project/index.js';

/**
 * Keys: `s:<slug>` (a process, with its id as value), `p:<id>`, `r:<model id>` (the one process of a
 * version 1 project), `<slug>/<file>` (a scenario) and `<slug>/runs/<id>`; the slug is empty in a
 * version 1 project, whose folder notes its runs too (#1399).
 */
export interface Known {
  /** What was read or written: what may be taken for deleted. */
  held: Map<string, string>;
  /** `false` after a recovery record that says nothing of this. */
  readonly informed: boolean;
}

/** Exported for `rememberState`. */
export const known = new Map<string, Known>();

/** `files`: the scenarios and runs too, which only a `.lila` needs (a folder keeps theirs itself, but see #1399). */
function keysOf(document: ProjectDocument, files: boolean): Map<string, string> {
  const keys = new Map<string, string>();
  const repository = document.process !== undefined || (document.processes?.length ?? 0) > 0;
  for (const p of processesOf(document)) {
    const at = repository ? p.slug : '';
    keys.set(repository ? `s:${p.slug}` : `r:${p.model.id}`, repository ? (p.id ?? '') : '');
    if (p.id !== undefined) keys.set(`p:${p.id}`, '');
    if (files) for (const name of Object.keys(p.scenarios)) keys.set(`${at}/${name}`, '');
    if (files || !repository) for (const run of p.runs) keys.set(`${at}/runs/${run.id}`, '');
  }
  return keys;
}

/**
 * After a read of `path` that succeeded, or a write of `document` to it. `folderRead`: a read of a
 * folder, which may take away what is known of its runs but, once something is known of the folder,
 * never add to it: the document saved later may not be the one it found, as for scenarios (#1395).
 */
export function noteProcesses(path: string, document: ProjectDocument, files: boolean, folderRead = false): void {
  const at = resolve(path);
  const held = keysOf(document, files);
  const before = known.get(at);
  if (folderRead && before !== undefined) for (const key of held.keys()) if (key.startsWith('/runs/') && !before.held.has(key)) held.delete(key);
  known.set(at, { held, informed: true });
}

/** What is known of the file or folder that `paths` name (a link and its target), or `null`. */
export function knownAt(paths: readonly string[]): Known | null {
  const found = paths.flatMap((path) => known.get(resolve(path)) ?? []);
  if (found.length === 0) return null;
  return {
    held: new Map(found.flatMap((k) => [...k.held])),
    informed: found.some((k) => k.informed),
  };
}

/** The rows of a `DiskState` for `path`: `[NUL @ key NUL value, 0, 0, true]`, after a first bare `NUL @`. */
export function processRows(path: string): (readonly [string, number, number, boolean])[] {
  const there = known.get(resolve(path));
  if (there === undefined || !there.informed) return [];
  const rows = [...there.held].map(([key, value]) => [`\0@${key}\0${value}`, 0, 0, true] as const);
  return [['\0@', 0, 0, false], ...rows];
}

/** Replaces what is known of `path` with the `processRows` among `state`. */
export function adoptProcessRows(path: string, state: readonly (readonly [string, number, number, boolean])[]): void {
  const held = new Map<string, string>();
  let informed = false;
  for (const [name] of state) {
    if (!name.startsWith('\0@')) continue;
    informed = true;
    const [key, value = ''] = name.slice(2).split('\0') as [string, string?];
    if (key !== '') held.set(key, value);
  }
  known.set(resolve(path), { held, informed });
}

export interface Matched {
  /** The processes of the document, with the slug and id the disk has them under. */
  readonly own: readonly ProcessDocument[];
  /** Each process on disk that is one of `own`. */
  readonly pairs: readonly { readonly disk: ProcessManifest; readonly mine: ProcessDocument; readonly unseen: boolean }[];
  /** The processes on disk the document does not have and this process does not hold. */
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
    k !== null && (k.held.has(`s:${m.slug}`) || (m.id !== undefined && k.held.has(`p:${m.id}`)) || (i === 0 && k.held.has(`r:${m.model.id}`)));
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
