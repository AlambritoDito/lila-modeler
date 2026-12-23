/**
 * Operations on the maps of a repository (RM-02 § 7.2–7.4, § 12): create, update and delete a map,
 * and detach the nodes that target a process. Pure, like `catalog-ops.ts`: each takes a document
 * and returns a new one, never mutating its input. A map an operation changes is a NEW object at
 * `revision + 1`; every other map is the same object it was, so the writers keep its bytes.
 *
 * Uses come from `mapIndex` (#776). Refusals are `MapError`s with a stable `LILA-…` code; the disk
 * half maps the in-use ones to public codes (`MAP_CODES`, `project-fs/lilaFile.ts`).
 */
import { MapError } from './map-error.js';
import { mapOf } from './map-geometry.js';
import { mapIndex, type MapUse } from './map-index.js';
import {
  isFaultyMapItem,
  isMapDocument,
  MAP_COORDINATE,
  MAP_FILE_BYTES,
  MAP_LINKS,
  MAP_NODES,
  newMapId,
  serializeMap,
  withMaps,
  withOneKind,
  type MapDocument,
  type MapNode,
} from './maps.js';
import { MAP_KINDS } from './map-registry.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { upgradesToVersion3 } from './upgrade.js';

/** What a map operation returns, as `CatalogOperationResult` does (RM-02 § 12). */
export interface MapOperationResult {
  /** The document after the operation; the input itself when nothing changed. */
  readonly document: ProjectDocument;
  readonly change: {
    /** `true` when the operation takes a version 1 or 2 document to version 3. */
    readonly wouldUpgrade: boolean;
  };
}

/** `createMap` and `updateMap`: the map as it is in the result. */
export interface MapWriteResult extends MapOperationResult {
  readonly map: MapDocument;
}

/** `deleteMap` and `detachProcess`: the nodes that became placeholders, as `<map id>/<node id>`. */
export interface MapDetachResult extends MapOperationResult {
  readonly detached: readonly string[];
}

const useKey = (use: MapUse): string => `${use.map}/${use.node}`;

/**
 * Why `map` cannot be written (RM-02 § 2.1: an operation never produces a map beyond the bounds),
 * or `null`. The one place an operation checks a map before writing it.
 */
export function mapWriteProblem(map: MapDocument): string | null {
  if (map.nodes.length > MAP_NODES) return `more than ${MAP_NODES} nodes.`;
  if (map.links.length > MAP_LINKS) return `more than ${MAP_LINKS} links.`;
  if (!isMapDocument(map)) return `a field is invalid, or a coordinate or size is outside the limits (${MAP_COORDINATE}).`;
  // The size is what the writer would emit: once `serializeMap` falls back to the compact form for
  // a large map and throws past the bound (#775's fix), this check follows it unchanged.
  let text: string;
  try {
    text = serializeMap(map);
  } catch {
    return `larger than ${MAP_FILE_BYTES} bytes once written.`;
  }
  if (new TextEncoder().encode(text).length > MAP_FILE_BYTES) return `larger than ${MAP_FILE_BYTES} bytes once written.`;
  return null;
}

function checked(map: MapDocument): MapDocument {
  const problem = mapWriteProblem(map);
  if (problem !== null) throw new MapError('LILA-MAP-INVALID', `Map "${map.id}" cannot be written: ${problem}`, { map: map.id });
  return map;
}

function result(before: ProjectDocument, after: ProjectDocument): MapOperationResult {
  return { document: after, change: { wouldUpgrade: upgradesToVersion3(before, after) } };
}

/** The ids a new map may not take: the loaded maps and the excluded ones (`maps/<id>.json` in `problems`). */
function takenMapIds(document: ProjectDocument): Set<string> {
  const taken = new Set((document.maps ?? []).map((m) => m.id));
  for (const { file } of document.problems ?? []) {
    const match = /^maps\/([^/]*)\.json$/.exec(file);
    if (match !== null) taken.add(match[1]!);
  }
  return taken;
}

/**
 * Creates an empty map, `revision` 1, with a new `map-…` id; a version 1 or 2 document becomes version 3.
 * `kind` is a token of `MAP_KINDS` (`LILA-MAP-INVALID` otherwise); without it, a process map.
 */
export function createMap(document: ProjectDocument, request: { readonly name: string; readonly description?: string | undefined; readonly kind?: string | undefined }): MapWriteResult {
  const taken = takenMapIds(document);
  let id = newMapId();
  while (taken.has(id)) id = newMapId();
  const name = typeof request.name === 'string' ? request.name.trim() : '';
  if (request.kind !== undefined && !Object.hasOwn(MAP_KINDS, request.kind)) {
    throw new MapError('LILA-MAP-INVALID', `Map "${id}" cannot be written: its kind is not one of ${Object.keys(MAP_KINDS).join(', ')}.`, { map: id });
  }
  const map = checked({
    formatVersion: 1,
    id,
    name,
    ...(request.description !== undefined ? { description: request.description } : {}),
    ...(request.kind !== undefined ? { kind: request.kind } : {}),
    revision: 1,
    nodes: [],
    links: [],
  });
  const after = withMaps(document, [...(document.maps ?? []), map]);
  return { ...result(document, after), map };
}

/**
 * Replaces the stored map `map.id` with `map` at the stored `revision + 1`. `baseRevision` must be
 * the revision the caller read (`LILA-REVISION` otherwise). Passing the stored object itself changes
 * nothing. Refused (`LILA-NO-MAP`) for an id that is not a loaded map, an excluded one included, and
 * (`LILA-MAP-INVALID`) for a map beyond RM-02 § 2.1. A `kind` set on `map` is its only one; `undefined`,
 * a process map (`withMapKind`).
 */
export function updateMap(document: ProjectDocument, map: MapDocument, baseRevision: number): MapWriteResult {
  const stored = mapOf(document, map.id);
  if (stored.revision !== baseRevision) {
    throw new MapError('LILA-REVISION', `Map "${stored.id}" is at revision ${stored.revision}, not ${baseRevision}: it changed since it was read.`, {
      map: stored.id,
      expected: baseRevision,
      actual: stored.revision,
    });
  }
  if (map === stored) return { ...result(document, document), map: stored };
  const next = checked({ ...withOneKind(map), revision: stored.revision + 1 });
  const after = withMaps(document, (document.maps ?? []).map((m) => (m === stored ? next : m)));
  return { ...result(document, after), map: next };
}

/** `node` without its `target`, named `name` when it has no name of its own (RM-02 § 7.3). */
function placeholder(node: MapNode, name: string | undefined): MapNode {
  const { target: _target, ...rest } = node;
  const named = rest.name !== undefined && rest.name.trim() !== '';
  return named || name === undefined ? rest : { ...rest, name };
}

/**
 * `maps` with the nodes of `uses` rewritten by `edit`, each touched map at `revision + 1` and
 * checked; the others the same objects. Linear in the uses plus the touched maps.
 */
function editIn(maps: readonly MapDocument[], uses: readonly MapUse[], edit: (node: MapNode) => MapNode): MapDocument[] {
  const byMap = new Map<string, Set<string>>();
  for (const use of uses) {
    const ids = byMap.get(use.map);
    if (ids === undefined) byMap.set(use.map, new Set([use.node]));
    else ids.add(use.node);
  }
  return maps.map((map) => {
    const ids = byMap.get(map.id);
    if (ids === undefined) return map;
    // The node a use names is the drawn one: the first item of that id that is not faulty (`mapGeometry`).
    const seen = new Set<string>();
    const nodes = map.nodes.map((item) => {
      if (isFaultyMapItem(item) || seen.has(item.id)) return item;
      seen.add(item.id);
      return ids.has(item.id) ? edit(item) : item;
    });
    return checked({ ...map, revision: map.revision + 1, nodes });
  });
}

/** `maps` with the nodes of `uses` turned into placeholders named `name`. */
function detachIn(maps: readonly MapDocument[], uses: readonly MapUse[], name: string | undefined): MapDocument[] {
  return editIn(maps, uses, (node) => placeholder(node, name));
}

/**
 * The maps after the object `name` shown by the nodes of `uses` is deleted (RM-07 § 10.3): with `to`
 * they show that id instead, a `name` of their own kept; with `null` they become placeholders named
 * `name`, as `detachProcess` leaves them. Each touched map goes one revision up, once; one that
 * would pass a bound throws `LILA-MAP-INVALID`. @internal
 */
export function rewriteObjectNodes(maps: readonly MapDocument[], uses: readonly MapUse[], to: string | null, name: string): MapDocument[] {
  if (to === null) return detachIn(maps, uses, name);
  // A use of the object index is a node whose target is `{ type, object }`.
  return editIn(maps, uses, (node) => ({ ...node, target: { ...(node.target as { type: string; object: string }), object: to } }));
}

/**
 * Deletes the map `id` (RM-02 § 7.4). Refused with `LILA-MAP-IN-USE` and its uses while nodes of
 * other maps target it (a node of the map itself does not keep it in use), unless
 * `removeReferences`: then those nodes become placeholders, each keeping its name or taking the
 * map's, in the same result. Never deletes a process.
 */
export function deleteMap(document: ProjectDocument, id: string, options: { readonly removeReferences?: boolean | undefined } = {}): MapDetachResult {
  const map = mapOf(document, id);
  const uses = (mapIndex(document).maps.get(map.id) ?? []).filter((use) => use.map !== map.id);
  const detached = uses.map(useKey);
  if (uses.length > 0 && options.removeReferences !== true) {
    throw new MapError('LILA-MAP-IN-USE', `Map "${map.id}" is the target of ${uses.length} node(s) of other maps: ${detached.join(', ')}.`, {
      map: map.id,
      uses: detached,
    });
  }
  const rest = detachIn((document.maps ?? []).filter((m) => m !== map), uses, map.name);
  const after = withMaps(document, rest);
  return { ...result(document, after), detached };
}

/** The nodes that target the process `processId`: what `detachProcess` would detach. */
export function processMapUses(document: ProjectDocument, processId: string): readonly MapUse[] {
  const index = mapIndex(document);
  // A target of an id no process has is unresolved; it is still that id's use.
  return [...(index.processes.get(processId) ?? []), ...index.unresolved.filter((u) => 'process' in u && u.process === processId)];
}

/** `MapUse`s as `<map id>/<node id>`, as `detached` lists them. */
export const mapUseKeys = (uses: readonly MapUse[]): string[] => uses.map(useKey);

/**
 * Turns every node that targets the process `processId` into a placeholder (RM-02 § 7.3): its
 * `target` removed, its place, size and colour kept, and the process's name as its `name` when it
 * had none (no name when no process has that id). Each touched map goes to `revision + 1`; with no
 * such node the document comes back as it was. Maps the build excluded are not seen.
 */
export function detachProcess(document: ProjectDocument, processId: string): MapDetachResult {
  const uses = processMapUses(document, processId);
  if (uses.length === 0) return { ...result(document, document), detached: [] };
  const name = processesOf(document).find((p) => p.id === processId)?.name;
  const after = withMaps(document, detachIn(document.maps ?? [], uses, name));
  return { ...result(document, after), detached: uses.map(useKey) };
}
