/**
 * Which documents are evidence of the quality records, and which of them nothing else uses (#1299,
 * RM-10 § 8.2, § 12): what a copy without records asks before it may leave a document out. Leaving out
 * one that something uses is the failure to avoid, so "unused" is only said when everything that
 * could use a document was read. Not in `quality.ts`, which `lila.ts` imports.
 */
import { readCatalogReferences } from '../bpmn/annotate.js';
import { filesOnlyOf, isLitter } from './attachments.js';
import { folderNameKey, type LilaPreserved } from './lila.js';
import { serializeMap, type MapDocument } from './maps.js';
import { excludedRecordFiles } from './quality.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { decodedCharacterReferences } from './version-uses.js';
import { readVersion, versionFileReader, type ReadVersionFile } from './versions.js';

export interface Evidence {
  /** Ids of the evidence documents that no process, catalog object, map or version names, sorted. */
  readonly only: string[];
  /** The other evidence documents, sorted by id: something uses it, or something could not be read. */
  readonly kept: { readonly id: string; readonly reason: 'used' | 'unknown' }[];
  /** The record files that could not be read, so their evidence is in neither list. */
  readonly unreadable: string[];
}

/** Where a document may be used from, besides the listed processes. */
const USERS = ['catalog', 'maps', 'records/process-version'];

/**
 * `true` when something that may use a document is there and was not loaded: a file that `problems`
 * names, or one `kept` holds with content, in the places of catalog objects, maps and versions, or in
 * a process folder the project does not list. Nothing searches such a file for an id.
 */
function hasUnreadUser(document: ProjectDocument, kept: Readonly<Record<string, Uint8Array>>): boolean {
  const loaded = new Set([
    ...(document.catalog ?? []).map((object) => `catalog/${object.type}/${object.id}.json`),
    ...(document.maps ?? []).map((map) => `maps/${map.id}.json`),
    ...(document.versions ?? []).flatMap((card) => [
      `records/process-version/${card.id}.json`,
      ...card.files.map((file) => `records/process-version/${card.id}/${file.name}`),
    ]),
  ]);
  const folders = processesOf(document).map((process) => `processes/${process.slug}/`);
  const unread = [
    ...(document.problems ?? []).flatMap(({ file }) => file ?? []),
    // What an operating system or a writer leaves behind is no file of the project.
    ...Object.keys(kept).filter((name) => kept[name]!.length > 0 && !isLitter(name) && !/(^|\/)\._[^/]*$/.test(name)),
  ];
  return unread.some((name) => {
    if (loaded.has(name)) return false;
    const key = folderNameKey(name);
    if (key.startsWith('processes/')) return !folders.some((folder) => name.startsWith(folder));
    return key === 'records' || USERS.some((dir) => key === dir || key.startsWith(`${dir}/`));
  });
}

/** Every text in the JSON value `value`, the names of its members included. */
function textsOf(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') into.add(value);
  if (typeof value !== 'object' || value === null) return;
  for (const [name, member] of Object.entries(value)) {
    if (!Array.isArray(value)) into.add(name);
    textsOf(member, into);
  }
}

/**
 * Every text a map holds but the ids of the map, its nodes and its links: a box that shows a document
 * names it, and so may a faulty item or a member of a newer build.
 */
function mapTexts(map: MapDocument, into: Set<string>): void {
  const { id: _id, nodes, links, ...fields } = JSON.parse(serializeMap(map)) as Record<string, unknown>;
  textsOf(fields, into);
  for (const item of [...(nodes as unknown[]), ...(links as unknown[])]) {
    if (typeof item !== 'object' || item === null) textsOf(item, into);
    else {
      const { id: _own, ...rest } = item as Record<string, unknown>;
      textsOf(rest, into);
    }
  }
}

/**
 * The documents the loaded records of `document` name in `evidenceRefs`. A catalog object, a map or a
 * version card uses one when any of its texts or member names is the id; a process or a frozen model
 * when the id is anywhere in its text. `kept` are the entries the archive holds besides the document
 * (`LilaPreserved.entries`).
 */
export async function evidenceOf(
  document: ProjectDocument,
  read: ReadVersionFile,
  kept: Readonly<Record<string, Uint8Array>>,
): Promise<Evidence> {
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
  const others = new Set<string>();
  for (const object of catalog) {
    const { id, type: _type, ...fields } = object;
    const texts = new Set<string>();
    textsOf(fields, texts);
    // What a document says of itself is no use of it.
    if (object.type === 'document') texts.delete(id);
    for (const text of texts) others.add(text);
  }
  for (const card of document.versions ?? []) textsOf(card, others);
  let unknown = hasUnreadUser(document, kept);
  for (const map of document.maps ?? []) {
    try {
      mapTexts(map, others);
    } catch {
      unknown = true;
    }
  }
  for (const id of ids) if (others.has(id)) used.add(id);

  /** Reads a model, which must be readable whatever it names, and marks the documents it names. */
  const search = async (xml: string): Promise<void> => {
    for (const reference of await readCatalogReferences(xml)) used.add(reference.ref);
    const text = decodedCharacterReferences(xml);
    for (const id of ids) if (!used.has(id) && text.includes(id)) used.add(id);
  };
  try {
    for (const process of processesOf(document)) await search(process.model.xml);
    // Every version, one with its right digest included: it may have been frozen unreadable.
    for (const card of document.versions ?? []) {
      const { content } = await readVersion(document, read, card.id);
      if (content === undefined) unknown = true;
      else await search(content.model);
    }
  } catch {
    unknown = true;
  }

  if (unknown) return { only: [], kept: ids.map((id) => ({ id, reason: 'unknown' as const })), unreadable };
  return {
    only: ids.filter((id) => !used.has(id)),
    kept: ids.filter((id) => used.has(id)).map((id) => ({ id, reason: 'used' as const })),
    unreadable,
  };
}

/**
 * What a copy without records does besides leaving the records out (§ 8.2), of a decoded archive:
 * the evidence, the document of the copy, how many documents `withoutEvidence` leaves out of it, and
 * the entries `copyLilaEntries` is to leave out for them.
 */
export async function recordsCopyPlan(
  document: ProjectDocument,
  preserved: LilaPreserved,
  withoutEvidence: boolean,
): Promise<{ readonly evidence: Evidence; readonly leftOut: number; readonly document: ProjectDocument; readonly without: readonly string[] }> {
  const evidence = await evidenceOf(document, versionFileReader(preserved), preserved.entries);
  const out = new Set(withoutEvidence ? evidence.only : []);
  if (out.size === 0) return { evidence, leftOut: 0, document, without: [] };
  const copied = { ...document, catalog: document.catalog!.filter((o) => o.type !== 'document' || !out.has(o.id)) };
  const without = [...Array.from(out, (id) => `catalog/document/${id}.json`), ...filesOnlyOf(document, copied, preserved)];
  return { evidence, leftOut: out.size, document: copied, without };
}
