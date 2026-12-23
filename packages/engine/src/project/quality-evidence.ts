/**
 * Which documents are evidence of the quality records, and which of them nothing else uses (#1299,
 * RM-10 § 8.2, § 12): what a copy without records asks before it may leave a document out. Leaving out
 * one that something uses is the failure to avoid, so "unused" is only said when everything that
 * could use a document was read. Not in `quality.ts`, which `lila.ts` imports.
 */
import { readCatalogReferences } from '../bpmn/annotate.js';
import { folderNameKey } from './lila.js';
import { serializeMap, type MapDocument } from './maps.js';
import { excludedRecordFiles } from './quality.js';
import type { ProjectDocument } from './types.js';
import { usageOfReadable } from './usage.js';
import { mayName, unreadCards } from './version-uses.js';
import { readVersion, type ReadVersionFile } from './versions.js';

export interface Evidence {
  /** Ids of the evidence documents that no process, catalog object, map or version names, sorted. */
  readonly only: string[];
  /** The other evidence documents, sorted by id: something uses it, or something could not be read. */
  readonly kept: { readonly id: string; readonly reason: 'used' | 'unknown' }[];
  /** The record files that could not be read, so their evidence is in neither list. */
  readonly unreadable: string[];
}

/** Where a document may be used from. A file there that was not loaded leaves every document in doubt. */
const USERS = ['catalog', 'maps', 'records/process-version'];

/** `true` when `document.problems` names a catalog object, map, version or folder of them that was not loaded. */
function hasUnreadUser(document: ProjectDocument): boolean {
  const loaded = new Set([
    ...(document.catalog ?? []).map((object) => `catalog/${object.type}/${object.id}.json`),
    ...(document.maps ?? []).map((map) => `maps/${map.id}.json`),
  ]);
  const cards = new Set((document.versions ?? []).map((card) => card.id));
  return (document.problems ?? []).some(({ file }) => {
    if (file === undefined || loaded.has(file)) return false;
    // What is said of a loaded version's card or frozen files: `readVersion` judges those.
    const version = /^records\/process-version\/([^/]+?)(\.json$|\/)/.exec(file);
    if (version !== null && cards.has(version[1]!)) return false;
    const key = folderNameKey(file);
    return key === 'records' || USERS.some((dir) => key === dir || key.startsWith(`${dir}/`));
  });
}

/** Every text in the JSON value `value`, but those of the members `skipped`. */
function textsOf(value: unknown, skipped: readonly string[], into: Set<string>): void {
  if (typeof value === 'string') into.add(value);
  if (typeof value !== 'object' || value === null) return;
  for (const [name, member] of Object.entries(value)) if (!skipped.includes(name)) textsOf(member, skipped, into);
}

/**
 * Every text a map holds but the ids of the map and of its items: a box that shows a document names
 * it, and so may a faulty item or a member of a newer build.
 */
function mapTexts(map: MapDocument, into: Set<string>): void {
  textsOf(JSON.parse(serializeMap(map)), ['id', 'from', 'to'], into);
}

/**
 * The documents the loaded records of `document` name in `evidenceRefs`. A catalog object or a map
 * uses one when any of its texts is the id, whatever the member is called; a process or a version by a
 * reference of its model.
 */
export async function evidenceOf(document: ProjectDocument, read: ReadVersionFile): Promise<Evidence> {
  const unreadable = excludedRecordFiles(document);
  const catalog = document.catalog ?? [];
  const problems = new Set((document.problems ?? []).map(({ file }) => file));
  const documents = new Set(catalog.filter((object) => object.type === 'document').map((object) => object.id));
  // One whose file is there and was not loaded is a document too.
  const ids = [...new Set((document.qualityRecords ?? []).flatMap((record) => record.evidenceRefs ?? []))]
    .filter((id) => documents.has(id) || problems.has(`catalog/document/${id}.json`))
    .sort();
  if (ids.length === 0) return { only: [], kept: [], unreadable };

  const used = new Set<string>();
  const { index, unreadable: processes } = await usageOfReadable(document);
  for (const id of ids) if ((index.uses[`document/${id}`]?.length ?? 0) > 0) used.add(id);
  for (const { id } of index.unresolved) used.add(id);

  const others = new Set<string>();
  for (const object of catalog) {
    const { id, type: _type, ...fields } = object;
    const texts = new Set<string>();
    textsOf(fields, [], texts);
    // What a document says of itself is no use of it.
    if (object.type === 'document') texts.delete(id);
    for (const text of texts) others.add(text);
  }
  let unknown = processes.length > 0 || hasUnreadUser(document) || unreadCards(document).length > 0;
  for (const map of document.maps ?? []) {
    try {
      mapTexts(map, others);
    } catch {
      unknown = true;
    }
  }
  for (const id of ids) if (others.has(id)) used.add(id);

  // Each version once, whatever the number of documents.
  for (const card of document.versions ?? []) {
    if (unknown) break;
    try {
      const { integrity, content } = await readVersion(document, read, card.id);
      if (content === undefined) {
        unknown = true;
        continue;
      }
      // As `versionUses`: a changed model is parsed whatever it holds.
      if (integrity === 'ok' && !ids.some((id) => !used.has(id) && mayName(content.model, id))) continue;
      for (const reference of await readCatalogReferences(content.model)) used.add(reference.ref);
    } catch {
      unknown = true;
    }
  }

  if (unknown) return { only: [], kept: ids.map((id) => ({ id, reason: 'unknown' as const })), unreadable };
  return {
    only: ids.filter((id) => !used.has(id)),
    kept: ids.filter((id) => used.has(id)).map((id) => ({ id, reason: 'used' as const })),
    unreadable,
  };
}
