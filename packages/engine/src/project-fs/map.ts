/**
 * What the map commands and tools answer (RM-07 § 14, `docs/MAP_KINDS.md`): `lila map list|show`,
 * `lila export map` and `list_maps`, `get_map`, `export_map`. A `.lila` or a project folder is read
 * once and nothing is ever written; the files a caller asks for are written by `writeExportFile`.
 *
 * A person's id written where a process, a map or an object is expected, and resolving to nothing,
 * is never printed: not in the name of the box, its target or a warning (§ 19).
 */
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { mapTargetIdPrinter, scrubbedMessages } from '../project/insights-persons.js';
import { byNameThenId } from '../project/map-index.js';
import {
  lintMaps,
  MapError,
  mapGeometry,
  mapMadeBy,
  mapOf,
  mapRelations,
  mapUsedBy,
  processesOf,
  renderMapSvg,
  shownName,
  usageOfReadable,
  type MapDocument,
  type MapRelation,
  type MapWarning,
  type MapWarningCode,
  type ProjectDocument,
} from '../project/index.js';
import type { UnreadableProcess } from '../element-table.js';
import { openReadableProject } from './input.js';

export interface LilaMapRequest {
  /** A `.lila`, a project folder or its `lila-project.json`. */
  readonly file: string;
  readonly locale?: Locale | undefined;
}

export interface LilaMapHeader {
  readonly id: string;
  readonly name: string;
  readonly kind?: string;
  readonly description?: string;
  readonly revision: number;
}

export interface LilaMapList {
  readonly file: string;
  /** By name, then id; `nodes` and `links` count the ones `lila map show` lists. */
  readonly maps: readonly (LilaMapHeader & { readonly nodes: number; readonly links: number; readonly warnings: number })[];
  /** The map files that were not loaded. */
  readonly problems: readonly { readonly file: string; readonly message: string }[];
}

export interface LilaMapNode {
  readonly id: string;
  readonly kind: 'group' | 'process' | 'object' | 'label';
  /** What the box shows. */
  readonly name: string;
  /** The group it is drawn in. */
  readonly parent?: string;
  readonly target?: { readonly type: string; readonly id: string; readonly slug?: string; readonly resolved: boolean };
  /** The processes that make a product or a data entity (RM-08 § 8); a minimum as `usedBy`. */
  readonly madeBy?: number;
  /** The processes that use the object (§ 4.4); a minimum when some process cannot be read. */
  readonly usedBy?: number;
}

export interface LilaMapShow {
  readonly file: string;
  readonly map: LilaMapHeader;
  readonly unreadable: readonly UnreadableProcess[];
  /** The relations over the limit of § 4.5. */
  readonly notListed: number;
  readonly nodes: readonly LilaMapNode[];
  readonly links: readonly { readonly id: string; readonly from: string; readonly to: string; readonly name?: string }[];
  readonly relations: readonly MapRelation[];
  readonly warnings: readonly { readonly code: MapWarningCode; readonly node?: string; readonly link?: string; readonly message: string }[];
}

const header = ({ id, name, kind, description, revision }: MapDocument): LilaMapHeader => ({
  id,
  name,
  ...(kind !== undefined ? { kind } : {}),
  ...(description !== undefined ? { description } : {}),
  revision,
});

/** The nodes and links that are drawn: a link with an end it may not join is not listed, as in `mapOutline`. */
function drawn(map: MapDocument) {
  const { nodes, parents, links } = mapGeometry(map);
  return { nodes, parents, links: links.filter(({ path }) => !('notDrawn' in path && path.notDrawn === 'end')).map(({ link }) => link) };
}

export async function lilaMapList(request: LilaMapRequest): Promise<LilaMapList> {
  const locale = request.locale ?? 'en';
  const { file, document, problems } = await openReadableProject(request.file, { locale });
  const warnings = new Map<string, number>();
  for (const { map } of lintMaps(document, { locale })) warnings.set(map, (warnings.get(map) ?? 0) + 1);
  const maps = [...(document.maps ?? [])].sort(byNameThenId).map((map) => {
    const { nodes, links } = drawn(map);
    return { ...header(map), nodes: nodes.size, links: links.length, warnings: warnings.get(map.id) ?? 0 };
  });
  const excluded = problems.filter((p) => p.file === 'maps' || p.file.startsWith('maps/')).map(({ file, message }) => ({ file, message }));
  return { file, maps, problems: scrubbedMessages(excluded, document, false, locale) };
}

/** The project, the map with that id (never found by name) and its relations, from one usage index. */
async function openMap(request: LilaMapRequest & { readonly map: string }) {
  const locale = request.locale ?? 'en';
  const { file, document } = await openReadableProject(request.file, { locale });
  let map: MapDocument;
  try {
    map = mapOf(document, request.map);
  } catch (error) {
    if (!(error instanceof MapError)) throw error;
    throw new Error(`${error.code}: ${agentToolMessages(locale).mapUnknown(request.map)}`);
  }
  const { index, unreadable } = await usageOfReadable(document, { locale });
  return { file, document, map, locale, unreadable, relations: mapRelations(document, map.id, index) };
}

/** The message of a warning, again, when the id it quotes is one that is not printed. */
function warningText(warning: MapWarning, print: ReturnType<typeof mapTargetIdPrinter>, locale: Locale): string {
  const { code, map, node, target, type, message } = warning;
  if (target === undefined) return message;
  // A cycle is between maps that exist.
  const shown = print({ ...(type === undefined ? {} : { type }), id: target, resolved: code === 'W-MAPA-CICLO' });
  if (shown === target) return message;
  const M = messages(locale).codes;
  if (code === 'W-MAPA-OBJETO-AUSENTE') return M[code](map, node!, type!, shown);
  return M[code as 'W-MAPA-PROCESO-AUSENTE' | 'W-MAPA-SUBMAPA-AUSENTE'](map, node!, shown);
}

function nodesOf(document: ProjectDocument, map: MapDocument, relations: ReturnType<typeof mapRelations>, locale: Locale): LilaMapNode[] {
  const { nodes, parents } = drawn(map);
  const print = mapTargetIdPrinter(document, locale);
  const slugs = new Map<string, string>();
  for (const { id, slug } of processesOf(document)) if (id !== undefined && !slugs.has(id)) slugs.set(id, slug);
  return [...nodes.values()].map((node) => {
    const shown = shownName(document, node);
    const { target } = shown;
    const parent = parents.get(node.id);
    const base = { id: node.id, kind: node.kind, name: shown.name, ...(parent !== undefined ? { parent } : {}) };
    if (target === undefined) return base;
    const id = print(target);
    const type = target.kind === 'object' ? target.type : target.kind;
    const slug = target.kind === 'process' && target.resolved ? slugs.get(target.id) : undefined;
    const known = target.kind === 'object' && target.resolved ? target : undefined;
    const madeBy = known && mapMadeBy(relations, known.type, known.id);
    const usedBy = known && mapUsedBy(relations, known.type, known.id);
    return {
      ...base,
      // Without a name of its own the box shows the id of the target.
      name: id !== target.id && (node.name ?? '').trim() === '' ? id : shown.name,
      target: { type, id, ...(slug !== undefined ? { slug } : {}), resolved: target.resolved },
      ...(madeBy !== undefined ? { madeBy } : {}),
      ...(usedBy !== undefined ? { usedBy } : {}),
    };
  });
}

export async function lilaMapShow(request: LilaMapRequest & { readonly map: string }): Promise<LilaMapShow> {
  const { file, document, map, locale, unreadable, relations } = await openMap(request);
  const print = mapTargetIdPrinter(document, locale);
  return {
    file,
    map: header(map),
    unreadable: scrubbedMessages(unreadable, document, false, locale),
    notListed: relations.notListed,
    nodes: nodesOf(document, map, relations, locale),
    links: drawn(map).links.map(({ id, from, to, name }) => ({ id, from, to, ...(name !== undefined ? { name } : {}) })),
    relations: relations.relations,
    warnings: lintMaps(document, { locale })
      .filter((warning) => warning.map === map.id)
      .map((warning) => ({
        code: warning.code,
        ...(warning.node !== undefined ? { node: warning.node } : {}),
        ...(warning.link !== undefined ? { link: warning.link } : {}),
        message: warningText(warning, print, locale),
      })),
  };
}

/** The picture of a map as every export draws it: paper look, with its relations and uses (§ 13). */
export async function lilaMapSvg(request: LilaMapRequest & { readonly map: string }): Promise<{ readonly file: string; readonly map: string; readonly svg: string }> {
  const { file, document, map, locale, relations } = await openMap(request);
  return { file, map: map.id, svg: renderMapSvg(document, map.id, { relations, locale }) };
}
