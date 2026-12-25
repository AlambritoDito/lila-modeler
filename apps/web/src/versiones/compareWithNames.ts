/**
 * `compareVersions` with what the screen calls the things its answer names by id (#1239): a lookup
 * per side, apart from the differences, which are the engine's alone. It runs where the comparison
 * does, in `compare.worker.ts`, as does `resultsOfSides`, what the Results part asks for (#1241).
 */
import type { ProcessIR } from '@lila-modeler/engine';
import { LILA_MODDLE, parseBpmn, readAnnotations, readElementLabels, type ElementLabel } from '@lila-modeler/engine/bpmn';
import {
  compareVersions, processesOf, readVersion, sha256Hex,
  type ProjectDocument, type ReadVersionFile, type ScenarioResults, type VersionComparison,
} from '@lila-modeler/engine/project';

export interface SideNames {
  /** Every element of the diagram by id, lanes included; `name` is `''` without one. */
  readonly elements: ReadonlyMap<string, ElementLabel>;
  /** Extended attribute definitions, by id. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Resource pools the scenarios name, by `"<entry> <id>"` and, the first of them, by `"<id>"`. */
  readonly resources: ReadonlyMap<string, string>;
  /** The ids the viewer draws a shape or an edge for. */
  readonly drawn: ReadonlySet<string>;
}

export interface Comparison {
  readonly comparison: VersionComparison;
  /** Absent when a side is unreadable. */
  readonly names?: { readonly before: SideNames; readonly after: SideNames };
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/**
 * The extended attribute definitions of a diagram, by id. `readAnnotations` refuses a whole file it
 * could not write back (a reserved id is enough), so it is given the definition tags alone.
 */
async function attributeNames(model: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const prefix = new RegExp(`xmlns:([\\w.-]+)\\s*=\\s*["']${LILA_MODDLE.lila.uri}["']`).exec(model)?.[1];
  if (prefix === undefined) return names;
  const tags = model.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`<${prefix}:attributeDefinition\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'g'));
  if (tags === null) return names;
  const alone = `<d:definitions xmlns:d="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:${prefix}="${LILA_MODDLE.lila.uri}"><d:process id="p"><d:extensionElements>${
    tags.map((tag) => tag.replace(/\/?>$/, '/>')).join('')
  }</d:extensionElements></d:process></d:definitions>`;
  const read = await readAnnotations(alone).catch(() => null);
  for (const definition of read?.['p']?.attributeDefinitions ?? []) names.set(definition.id, definition.name);
  return names;
}

/**
 * The ids with a shape or an edge on a diagram the viewer draws: the first one, and the planes of the
 * sub-processes drawn in it. The other side is not on screen to be asked.
 */
function drawnIds(model: string): Set<string> {
  const referred = (tag: string): string | undefined => /\sbpmnElement\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag)?.slice(1).find((v) => v !== undefined);
  const diagrams = model.replace(/<!--[\s\S]*?-->/g, '').split(/<(?:[\w.-]+:)?BPMNDiagram\b/).slice(1).map((text) => ({
    plane: referred(/<(?:[\w.-]+:)?BPMNPlane\b[^>]*>/.exec(text)?.[0] ?? ''),
    shapes: (text.match(/<(?:[\w.-]+:)?BPMN(?:Shape|Edge)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/g) ?? []).flatMap((tag) => referred(tag) ?? []),
  }));
  const drawn = new Set<string>(diagrams[0]?.shapes);
  const left = new Map(diagrams.slice(1).map((d) => [d.plane, d.shapes]));
  // A set grows while it is walked: a plane inside a plane is reached too.
  for (const id of drawn) for (const inner of left.get(id) ?? []) drawn.add(inner);
  return dropped(model, drawn);
}

/** Takes off `drawn` what bpmn-js leaves out in spite of its DI: a data object, and what hangs from an end it did not draw. */
function dropped(model: string, drawn: Set<string>): Set<string> {
  const ends: [id: string, refs: string[]][] = [];
  for (const [tag, type] of model.matchAll(/<(?:[\w.-]+:)?(dataObject|sequenceFlow|messageFlow|association|boundaryEvent)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/g)) {
    const values = (name: string): string[] => [...tag.matchAll(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'g'))].map((m) => (m[1] ?? m[2])!.trim());
    const id = values('id')[0];
    if (id === undefined) continue;
    if (type === 'dataObject') drawn.delete(id);
    else ends.push([id, [...values('sourceRef'), ...values('targetRef'), ...values('attachedToRef')]]);
  }
  // An association may end on a flow that was itself left out.
  for (let again = true; again;) {
    again = false;
    for (const [id, refs] of ends) if (refs.some((ref) => !drawn.has(ref)) && drawn.delete(id)) again = true;
  }
  return drawn;
}

/** A name that cannot be read is one the screen does without: the comparison has already been made. */
async function namesOf(model: string, scenarios: readonly (readonly [string, unknown])[]): Promise<SideNames> {
  const elements = await readElementLabels(model).catch(() => new Map<string, ElementLabel>());
  const attributes = await attributeNames(model);
  const resources = new Map<string, string>();
  for (const [entry, scenario] of scenarios) {
    for (const [id, resource] of Object.entries(record(record(scenario)['resources']))) {
      const name = record(resource)['name'];
      if (typeof name !== 'string' || name === '') continue;
      resources.set(`${entry} ${id}`, name);
      if (!resources.has(id)) resources.set(id, name);
    }
  }
  return { elements, attributes, resources, drawn: drawnIds(model) };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Each file is asked of the page once. */
function readingOnce(read: ReadVersionFile): ReadVersionFile {
  const files = new Map<string, ReturnType<ReadVersionFile>>();
  return (version, name) => {
    const key = `${version} ${name}`;
    let file = files.get(key);
    if (file === undefined) files.set(key, (file = read(version, name)));
    return file;
  };
}

export async function compareWithNames(
  document: ProjectDocument,
  read: ReadVersionFile,
  before: string | null,
  after: string | null,
): Promise<Comparison> {
  const once = readingOnce(read);
  const comparison = await compareVersions(document, once, before, after);
  if ('unreadable' in comparison) return { comparison };
  const side = async (version: string | null): Promise<SideNames> => {
    if (version === null) {
      const process = processesOf(document).find((p) => p.id === comparison.process)!;
      return namesOf(process.model.xml, Object.entries(process.scenarios));
    }
    const { content } = await readVersion(document, once, version);
    return namesOf(content!.model, Object.entries(content!.scenarios).map(([name, text]) => [name, parsed(text)] as const));
  };
  return { comparison, names: { before: await side(before), after: await side(after) } };
}

/** The files a side would be simulated from, as they are; a scenario that is not JSON is left out. */
export interface SideFiles {
  readonly model: string;
  readonly scenarios: Readonly<Record<string, Record<string, unknown>>>;
  /**
   * Of all of the above, which is all a simulation of this side is given: the process it simulates
   * depends on every scenario, not only on the one that runs.
   */
  readonly digest: string;
}

async function filesOf(model: string, scenarios: SideFiles['scenarios']): Promise<SideFiles> {
  const all = Object.keys(scenarios).sort().map((name) => [name, scenarios[name]]);
  return { model, scenarios, digest: await sha256Hex(new TextEncoder().encode(JSON.stringify([model, all]))) };
}

export interface SideResults {
  /** The engine's (§ 7): which saved run counts for each side. */
  readonly results: readonly ScenarioResults[];
  /** Absent with an unreadable side. */
  readonly files?: readonly [before: SideFiles, after: SideFiles];
  /** Names the rows of the comparison view: the elements and flows of both diagrams. */
  readonly ir?: ProcessIR;
}

export async function resultsOfSides(
  document: ProjectDocument,
  read: ReadVersionFile,
  before: string | null,
  after: string | null,
): Promise<SideResults> {
  const once = readingOnce(read);
  const comparison = await compareVersions(document, once, before, after, { results: true });
  if (!('results' in comparison) || comparison.results === undefined) return { results: [] };
  const side = async (version: string | null): Promise<SideFiles> => {
    if (version === null) {
      const process = processesOf(document).find((p) => p.id === comparison.process)!;
      return filesOf(process.model.xml, process.scenarios);
    }
    const { content } = await readVersion(document, once, version);
    const scenarios = Object.entries(content!.scenarios).flatMap(([name, text]) => {
      const scenario = parsed(text);
      return typeof scenario === 'object' && scenario !== null ? [[name, scenario as Record<string, unknown>] as const] : [];
    });
    return filesOf(content!.model, Object.fromEntries(scenarios));
  };
  const files = [await side(before), await side(after)] as const;
  const [was, is] = await Promise.all(files.map(({ model, scenarios }) =>
    parseBpmn(model, { scenarios: Object.values(scenarios) }).then(({ ir }) => ir, () => undefined)));
  const last = is ?? was;
  return {
    results: comparison.results,
    files,
    ...(last === undefined ? {} : { ir: { ...last, nodes: { ...was?.nodes, ...last.nodes }, flows: { ...was?.flows, ...last.flows } } }),
  };
}
