/**
 * The process tree of a repository (#732, ROADMAP S6): derived from the call activities of its
 * processes, never stored. Every call resolves to a process or is listed as unresolved, and a cycle
 * is shown broken. A pattern over the XML and not a parse, as `processIds`, so it stays synchronous.
 */
import { processesOf, processIds } from './repository.js';
import type { ProjectDocument } from './types.js';

/** A call activity as written: its BPMN id, its name when it has one, its `calledElement` (trimmed; `''` when absent). */
export interface CallActivity {
  readonly element: string;
  readonly name?: string;
  readonly calledElement: string;
}

/** A call activity with the slug of the process it resolves to; no `target` when it resolves to nothing. */
export interface ProcessCall extends CallActivity {
  readonly target?: string;
  /** Several processes declare the BPMN process id; `target` is the one the app's double-click opens. */
  readonly ambiguous?: true;
}

export interface ProcessTreeNode {
  readonly slug: string;
  /** The call activities of the parent that call this process, in document order; empty on a root. */
  readonly elements: readonly string[];
  /** The process is already on the path from the root: a leaf, not expanded. */
  readonly cycle?: true;
  readonly children: readonly ProcessTreeNode[];
}

export interface ProcessUsedIn {
  /** The call activities that call the process, in project order then document order (a self-call included). */
  readonly callers: readonly { readonly slug: string; readonly element: string }[];
  /** Every cycle-free chain of slugs from a root down to the process, shortest first. */
  readonly paths: readonly (readonly string[])[];
}

export interface UnresolvedCall extends CallActivity {
  /** Slug of the process that holds the call activity. */
  readonly process: string;
  /** `empty`: no `calledElement`. `missing`: no process of the repository declares it. */
  readonly reason: 'empty' | 'missing';
}

export interface ProcessTree {
  readonly roots: readonly ProcessTreeNode[];
  /** By slug, for every process: its call activities in document order. */
  readonly calls: Readonly<Record<string, readonly ProcessCall[]>>;
  /** By slug, for every process. */
  readonly usedIn: Readonly<Record<string, ProcessUsedIn>>;
  readonly unresolved: readonly UnresolvedCall[];
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** An attribute value with its entity and character references decoded (`&amp;`, `&#38;`, `&#x26;`). */
function unescapeXml(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|quot|apos|amp));/g, (whole, dec?: string, hex?: string, named?: string) => {
    if (named !== undefined) return NAMED_ENTITIES[named]!;
    const code = dec !== undefined ? Number(dec) : Number.parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** The attributes of a start tag, by qualified name; a quoted value may hold `>` or another `name="…"`. */
function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, quoted] of tag.matchAll(/\s([\w.:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
    if (!attributes.has(name!)) attributes.set(name!, unescapeXml(quoted!.slice(1, -1)));
  }
  return attributes;
}

/**
 * The call activities of `xml`, in document order. A pattern over the XML, as `processIds`, with
 * comments and CDATA left out and quoted values read whole. Shared with `deleteLilaProcess` (#634).
 */
export function callActivitiesOf(xml: string): CallActivity[] {
  const markup = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  return [...markup.matchAll(/<(?:[\w.-]+:)?callActivity\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)].map(([tag]) => {
    const attributes = attributesOf(tag);
    const name = attributes.get('name')?.trim() ?? '';
    return {
      element: attributes.get('id') ?? '',
      ...(name === '' ? {} : { name }),
      calledElement: attributes.get('calledElement')?.trim() ?? '',
    };
  });
}

/** Everything reachable from `start` over `edges`, `start` itself only when a cycle leads back to it. */
function reach(start: string, edges: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set<string>();
  const pending = [...(edges.get(start) ?? [])];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    pending.push(...(edges.get(next) ?? []));
  }
  return seen;
}

/** The process tree of `document`, with the "used in" of every process and the calls that resolve to nothing. */
export function processTree(document: ProjectDocument): ProcessTree {
  const processes = processesOf(document).map((p) => ({ slug: p.slug, ids: processIds(p.model.xml), xml: p.model.xml }));
  const slugs = processes.map((p) => p.slug);
  const calls: Record<string, ProcessCall[]> = Object.fromEntries(slugs.map((slug) => [slug, []]));
  const usedIn: Record<string, { callers: { slug: string; element: string }[]; paths: string[][] }> = Object.fromEntries(
    slugs.map((slug) => [slug, { callers: [], paths: [] }]),
  );
  const unresolved: UnresolvedCall[] = [];
  // Child slugs by parent and parent slugs by child, in order of first appearance.
  const down = new Map<string, string[]>(slugs.map((slug) => [slug, []]));
  const up = new Map<string, string[]>(slugs.map((slug) => [slug, []]));

  for (const process of processes) {
    for (const call of callActivitiesOf(process.xml)) {
      // The app's double-click (#461): the `calledElement` or its local part (`tns:Process_B`) is a
      // declared process id; its own process first (a self-call), then the first in project order.
      const local = call.calledElement.slice(call.calledElement.lastIndexOf(':') + 1);
      const names = (p: { ids: readonly string[] }): boolean => p.ids.includes(call.calledElement) || p.ids.includes(local);
      const declaring = call.calledElement === '' ? [] : processes.filter(names);
      const target = (names(process) && call.calledElement !== '' ? process : declaring[0])?.slug;
      if (target === undefined) {
        calls[process.slug]!.push(call);
        unresolved.push({ process: process.slug, ...call, reason: call.calledElement === '' ? 'empty' : 'missing' });
        continue;
      }
      calls[process.slug]!.push({ ...call, target, ...(declaring.length > 1 ? { ambiguous: true as const } : {}) });
      usedIn[target]!.callers.push({ slug: process.slug, element: call.element });
      if (!down.get(process.slug)!.includes(target)) down.get(process.slug)!.push(target);
      if (!up.get(target)!.includes(process.slug)) up.get(target)!.push(process.slug);
    }
  }

  const node = (slug: string, elements: readonly string[], path: readonly string[]): ProcessTreeNode => {
    if (path.includes(slug)) return { slug, elements, cycle: true, children: [] };
    const here = [...path, slug];
    if (path.length > 0) usedIn[slug]!.paths.push(here);
    const children = down.get(slug)!.map((child) =>
      node(child, calls[slug]!.filter((c) => c.target === child).map((c) => c.element), here),
    );
    return { slug, elements, children };
  };

  // A root is a process whose every caller is also below it: one nobody else calls or, for a group
  // of processes that only call each other, the first of the group in project order.
  const roots: ProcessTreeNode[] = [];
  const placed = new Set<string>();
  for (const slug of slugs) {
    if (placed.has(slug)) continue;
    const below = reach(slug, down);
    if (![...reach(slug, up)].every((caller) => caller === slug || below.has(caller))) continue;
    roots.push(node(slug, [], []));
    placed.add(slug);
    for (const reached of below) placed.add(reached);
  }
  for (const used of Object.values(usedIn)) used.paths.sort((a, b) => a.length - b.length);

  return { roots, calls, usedIn, unresolved };
}
