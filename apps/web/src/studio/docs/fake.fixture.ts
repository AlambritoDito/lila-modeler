import type { ProjectDocument } from '@lila-modeler/engine/project';
import type { DocsWindow } from './docs';
import type { KeyValue } from './stored';

const process = { model: { id: 'm', name: 'model.bpmn', xml: '', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
const name = (slug: string): string => slug.charAt(0).toUpperCase() + slug.slice(1);

/** A project with these processes (at least one), a map `hotel` and a role `constructor`. */
export function fake(slugs: readonly string[], id = 'fake'): ProjectDocument {
  return {
    version: 1, id, name: 'Fake', ...process,
    process: { slug: slugs[0]!, name: name(slugs[0]!) },
    processes: slugs.slice(1).map((slug) => ({ slug, name: name(slug), ...process })),
    catalog: [{ type: 'role', id: 'constructor', name: 'Receptionist', revision: 1 }],
    maps: [{ id: 'hotel', name: 'Hotel' }] as unknown as NonNullable<ProjectDocument['maps']>,
  };
}

export function memory(): KeyValue & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => { values.set(k, v); } };
}

/** A browser history of one page: `popstate` comes at once. */
export function browser(hash = '') {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let at = 0;
  const listeners = new Set<() => void>();
  const pop = (): void => { for (const l of [...listeners]) l(); };
  const go = (by: number): void => {
    if (entries[at + by] === undefined) return;
    at += by;
    pop();
  };
  const win: DocsWindow = {
    history: {
      get state() { return structuredClone(entries[at]!.state); },
      pushState(state, _, url) { entries.splice(++at, Infinity, { state: structuredClone(state), hash: String(url) }); },
      replaceState(state, _, url) { entries[at] = { state: structuredClone(state), hash: String(url) }; },
      back: () => go(-1),
      forward: () => go(1),
      go: (by = 0) => go(by),
    },
    location: { get hash() { return entries[at]!.hash; } },
    sessionStorage: memory(),
    addEventListener: (_, l) => { listeners.add(l); },
    removeEventListener: (_, l) => { listeners.delete(l); },
  };
  /** The person types an address. */
  const type = (typed: string): void => {
    if (typed !== entries[at]!.hash) entries.splice(++at, Infinity, { state: null, hash: typed });
    else entries[at] = { state: null, hash: typed };
    pop();
  };
  return { win, type, entries, at: () => at };
}
