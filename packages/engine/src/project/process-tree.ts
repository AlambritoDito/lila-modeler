/**
 * The process tree of a repository (#732, ROADMAP S6): derived from the call activities of its
 * processes, never stored. Every call resolves to a process or is listed as unresolved, and a cycle
 * is shown broken. A pattern over the XML and not a parse, as `processIds`, so it stays synchronous.
 */
import { processesOf, processIds } from './repository.js';
import type { ProjectDocument } from './types.js';

// ponytail: hard budgets, so a repository whose calls fan out (a diamond chain doubles per level, n
// processes calling each other give n! chains) costs bounded time and memory. Ceiling: a tree of
// more than MAX_TREE_NODES nodes is cut and flagged `truncated`, and a process keeps its
// MAX_PATHS shortest paths. Upgrade path: lazy expansion in the view (expand a node on demand from
// `calls`) and paths computed for the one process on screen.
const MAX_TREE_NODES = 10_000;
const MAX_PATHS = 100;

/** A call activity as written: its BPMN id, its name when it has one, its `calledElement` (trimmed; `''` when absent). */
export interface CallActivity {
  readonly element: string;
  readonly name?: string;
  readonly calledElement: string;
}

/** A call activity with the slug of the process it resolves to; no `target` when it resolves to nothing. */
export interface ProcessCall extends CallActivity {
  readonly target?: string;
  /**
   * More than one process could be the target: several other processes declare the BPMN process id,
   * or another one declares the id of a self-call. `target` is the one the app's double-click picks.
   */
  readonly ambiguous?: true;
}

export interface ProcessTreeNode {
  readonly slug: string;
  /** The call activities of the parent that call this process, in document order; empty on a root. */
  readonly elements: readonly string[];
  /** The process is already on the path from the root: a leaf, not expanded. */
  readonly cycle?: true;
  /** The node budget of the tree was spent: the process calls others that are not shown here. */
  readonly truncated?: true;
  readonly children: readonly ProcessTreeNode[];
}

export interface ProcessUsedIn {
  /** The call activities that call the process, in project order then document order (a self-call included). */
  readonly callers: readonly { readonly slug: string; readonly element: string }[];
  /** The cycle-free chains of slugs from a root down to the process, shortest first; 100 at most. */
  readonly paths: readonly (readonly string[])[];
  /** Paths were cut at the process or above it: `paths` may not be all of them. */
  readonly truncated?: true;
}

export interface UnresolvedCall extends CallActivity {
  /** Slug of the process that holds the call activity. */
  readonly process: string;
  /** `empty`: no `calledElement`. `missing`: no process of the repository declares it. */
  readonly reason: 'empty' | 'missing';
}

export interface ProcessTree {
  readonly roots: readonly ProcessTreeNode[];
  /** Some node of `roots` is `truncated`: the tree holds 10 000 nodes at most. */
  readonly truncated?: true;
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
export function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, quoted] of tag.matchAll(/\s([\w.:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
    if (!attributes.has(name!)) attributes.set(name!, unescapeXml(quoted!.slice(1, -1)));
  }
  return attributes;
}

/** `xml` without its comments and CDATA sections. */
export function markupOf(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
}

/**
 * The id of the process `parseBpmn` reads as the model's (its `ir.id`) when no scenario targets
 * another one: the first executable process with flow elements, or the first with flow elements, or
 * the first. A pattern over the XML, so "flow elements" is the tags a process can hold as such.
 */
export function mainProcessId(xml: string): string | undefined {
  const processes = [...markupOf(xml).matchAll(/<(?:[\w.-]+:)?process(?![\w.:-])(?:[^>"']|"[^"]*"|'[^']*')*>/g)].map((match, i, all) => {
    const attributes = attributesOf(match[0]);
    const body = match.input.slice(match.index + match[0].length, all[i + 1]?.index);
    return {
      id: attributes.get('id'),
      executable: attributes.get('isExecutable') === 'true',
      nonEmpty: !match[0].endsWith('/>') && /<(?:[\w.-]+:)?(?:\w*[tT]ask|\w*[eE]vent|\w*[gG]ateway|\w*[sS]ubProcess|transaction|callActivity|sequenceFlow|dataObject|dataObjectReference|dataStoreReference)[\s/>]/.test(body),
    };
  });
  return (processes.find((p) => p.executable && p.nonEmpty) ?? processes.find((p) => p.nonEmpty) ?? processes[0])?.id;
}

/**
 * The call activities of `xml`, in document order. A pattern over the XML, as `processIds`, with
 * comments and CDATA left out and quoted values read whole. Shared with `deleteLilaProcess` (#634).
 */
export function callActivitiesOf(xml: string): CallActivity[] {
  return [...markupOf(xml).matchAll(/<(?:[\w.-]+:)?callActivity\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)].map(([tag]) => {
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
  const processes = processesOf(document).map((p) => {
    const main = mainProcessId(p.model.xml);
    // What the app holds for the process on its canvas: the manifest's id and the parsed one.
    return { slug: p.slug, ids: processIds(p.model.xml), own: main === undefined ? [p.model.id] : [p.model.id, main], xml: p.model.xml };
  });
  const slugs = processes.map((p) => p.slug);
  const calls: Record<string, ProcessCall[]> = Object.fromEntries(slugs.map((slug) => [slug, []]));
  const usedIn: Record<string, { callers: { slug: string; element: string }[]; paths: string[][]; truncated?: true }> = Object.fromEntries(
    slugs.map((slug) => [slug, { callers: [], paths: [] }]),
  );
  const unresolved: UnresolvedCall[] = [];
  // Child slugs by parent and parent slugs by child, in order of first appearance.
  const down = new Map<string, string[]>(slugs.map((slug) => [slug, []]));
  const up = new Map<string, string[]>(slugs.map((slug) => [slug, []]));

  for (const process of processes) {
    for (const call of callActivitiesOf(process.xml)) {
      // The app's double-click (#461): the `calledElement` or its local part (`tns:Process_B`) names
      // the process itself (a self-call) or else a process id another process declares, the first in
      // project order. An id only a secondary process of the caller's own model declares is missing.
      const local = call.calledElement.slice(call.calledElement.lastIndexOf(':') + 1);
      const names = (ids: readonly string[]): boolean => ids.includes(call.calledElement) || ids.includes(local);
      const self = call.calledElement !== '' && names(process.own);
      const others = call.calledElement === '' ? [] : processes.filter((p) => p !== process && names(p.ids));
      const target = (self ? process : others[0])?.slug;
      if (target === undefined) {
        calls[process.slug]!.push(call);
        unresolved.push({ process: process.slug, ...call, reason: call.calledElement === '' ? 'empty' : 'missing' });
        continue;
      }
      calls[process.slug]!.push({ ...call, target, ...(others.length + (self ? 1 : 0) > 1 ? { ambiguous: true as const } : {}) });
      usedIn[target]!.callers.push({ slug: process.slug, element: call.element });
      if (!down.get(process.slug)!.includes(target)) down.get(process.slug)!.push(target);
      if (!up.get(target)!.includes(process.slug)) up.get(target)!.push(process.slug);
    }
  }

  // The tree under `slug`, expanded depth-first with a stack of its own (a chain of calls can be
  // thousands deep). `nodes` counts the tree so far, children counted when their parent is expanded.
  let nodes = 0;
  let truncated = false;
  type Draft = { slug: string; elements: readonly string[]; cycle?: true; truncated?: true; children: Draft[] };
  const treeOf = (slug: string): ProcessTreeNode => {
    const root: Draft = { slug, elements: [], children: [] };
    nodes += 1;
    const pending: { node: Draft; path: readonly string[] }[] = [{ node: root, path: [slug] }];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { node, path } = next;
      const below = down.get(node.slug)!;
      if (below.length > 0 && nodes + below.length > MAX_TREE_NODES) {
        node.truncated = truncated = true;
        continue;
      }
      nodes += below.length;
      for (const child of below) {
        const elements = calls[node.slug]!.filter((c) => c.target === child).map((c) => c.element);
        node.children.push(path.includes(child) ? { slug: child, elements, cycle: true, children: [] } : { slug: child, elements, children: [] });
      }
      // Pushed last to first, so the first child is expanded first and gets the budget first.
      for (const child of [...node.children].reverse()) if (child.cycle !== true) pending.push({ node: child, path: [...path, child.slug] });
    }
    return root;
  };

  // A root is a process whose every caller is also below it: one nobody else calls or, for a group
  // of processes that only call each other, the first of the group in project order.
  const roots: ProcessTreeNode[] = [];
  const placed = new Set<string>();
  for (const slug of slugs) {
    if (placed.has(slug)) continue;
    const below = reach(slug, down);
    if (![...reach(slug, up)].every((caller) => caller === slug || below.has(caller))) continue;
    roots.push(treeOf(slug));
    placed.add(slug);
    for (const reached of below) placed.add(reached);
  }

  // Paths, breadth-first from the roots so they come out shortest first. A path that reaches a
  // process which already has MAX_PATHS is dropped with everything it would lead to, which bounds
  // the work; that process and the ones below it are then flagged as holding a partial list.
  const cut = new Set<string>();
  const queue: string[][] = roots.map((root) => [root.slug]);
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i]!;
    for (const child of down.get(path[path.length - 1]!)!) {
      if (path.includes(child)) continue;
      if (usedIn[child]!.paths.length >= MAX_PATHS) cut.add(child);
      else {
        const next = [...path, child];
        usedIn[child]!.paths.push(next);
        queue.push(next);
      }
    }
  }
  // A root has no path, whatever sits above it in its own cycle.
  const top = new Set(roots.map((root) => root.slug));
  for (const slug of cut) for (const partial of [slug, ...reach(slug, down)]) if (!top.has(partial)) usedIn[partial]!.truncated = true;

  return { roots, ...(truncated ? { truncated: true as const } : {}), calls, usedIn, unresolved };
}
