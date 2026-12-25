/**
 * «Undo last catalog change» (#93, owner decision 3 of 2026-10-16; RM-01 § 3.4): one level, by
 * snapshot, separate from the canvas undo.
 *
 * The catalog operations (#672) are pure and return a new document, so the document before a change
 * is its snapshot. The entry keeps it with the change summary; undoing puts back the catalog, the
 * processes and the maps (RM-07 § 10.4) that change rewrote, and nothing else. The version 3 upgrade is never undone
 * (`withCatalog` keeps a version 3 document at version 3, RM-01 § 1.3). After an undo there is
 * nothing to undo until the next catalog change. Memory only: closing or opening a project drops it.
 *
 * Create and adopt (#93) rewrite no process; rename (#674) registers here too. A delete with
 * *replace with* or *remove references* and an adopt that rewrites (#675) change several processes:
 * the snapshot holds them all, and undoing restores each one. The one on the canvas is put back in
 * place; one that is not, and was edited since, makes the caller refuse the undo (`editedSince`)
 * rather than lose that edit to the snapshot.
 *
 * A change of quality records (#1300, RM-10 § 4.4) is not undone by snapshot: its entry holds each
 * record it touched, and the switch when it did, and undoing puts back those alone. Records written
 * after it, the catalog and the processes stay.
 */
import type { ReferenceChanges, RewrittenProcess } from './catalogDelete';
import { hayBorradorDeMapa } from './edicionEnCurso';
import { processesOf, QUALITY_SETTINGS_FILE, serializeMap, withCatalog, type CatalogObject, withMaps, withMeasurements, withProcesses, withQualityRecords, type CatalogBatchResult, type CatalogChange, type CatalogOperationResult, type MapDocument, type ProcessDocument, type ProjectDocument, type QualityRecord, type QualitySettings } from '@lila-modeler/engine/project';

/** The one change that can be undone: the document before it and what it changed. */
export interface CatalogUndoEntry {
  readonly before: ProjectDocument;
  readonly change: CatalogChange;
  /**
   * #675: by slug, each process the change rewrote (`catalogDelete.rewrittenProcesses`): the
   * references its elements had before, and the revision the change left its model at.
   * - The process on the canvas when the change is undone is put back with `revert`, in place,
   *   instead of being loaded again from `before` — that would empty its ⌘Z history and drop what
   *   was drawn since.
   * - A process that is not on the canvas goes back to its BPMN of `before`; `revision` tells
   *   whether it was edited since (`editedSince`), when that would drop the edit.
   */
  readonly rewritten?: ReadonlyMap<string, { readonly revert: ReferenceChanges; readonly revision: number }>;
  /** RM-07 § 10.4: by id, each map the change rewrote, as it left it: what tells whether it was edited since. */
  readonly maps?: ReadonlyMap<string, MapDocument>;
  /** #970: the KPIs whose measurement files the change wrote; undoing puts back those files and no other. */
  readonly measured?: readonly string[];
  /** #1300: the records and the switch the change touched; an entry that has it undoes nothing else. */
  readonly quality?: QualityChange;
}

interface Touched<T> {
  /** Before the change and as the change left it; `undefined`: not there. */
  readonly was: T | undefined;
  readonly left: T | undefined;
}

export interface QualityChange {
  /** By `<type>/<id>`. */
  readonly records: ReadonlyMap<string, Touched<QualityRecord>>;
  readonly settings?: Touched<QualitySettings>;
  /** #1306: the catalog objects the change created, the documents of the files added as evidence. */
  readonly created?: readonly CatalogObject[];
}

const recordsByKey = (doc: ProjectDocument): Map<string, QualityRecord> => new Map((doc.qualityRecords ?? []).map((r) => [`${r.type}/${r.id}`, r]));

/**
 * The entry for a change of quality records or their switch from `before` to `after` (create,
 * update, delete with `removeReferences`, the switch), or `null` when it touched neither. The engine
 * keeps the object of a record it does not write, so an object that differs was touched.
 */
export function qualityUndo(before: ProjectDocument, after: ProjectDocument): CatalogUndoEntry | null {
  const was = recordsByKey(before);
  const left = recordsByKey(after);
  const records = new Map<string, Touched<QualityRecord>>();
  for (const key of new Set([...was.keys(), ...left.keys()])) {
    if (was.get(key) !== left.get(key)) records.set(key, { was: was.get(key), left: left.get(key) });
  }
  const settings = before.quality === after.quality ? undefined : { was: before.quality, left: after.quality };
  if (records.size === 0 && settings === undefined) return null;
  const had = new Set((before.catalog ?? []).map((object) => object.id));
  const created = (after.catalog ?? []).filter((object) => !had.has(object.id));
  return { before, change: { created: [], updated: [], deleted: [], processes: [], wouldUpgrade: false }, quality: { records, ...(settings !== undefined ? { settings } : {}), ...(created.length > 0 ? { created } : {}) } };
}

/**
 * The records `entry` touched that were written again after it, by name, and the file of the switch
 * if it was: undoing would drop that edit, so the caller refuses and names them.
 */
export function qualityEditedSince(current: ProjectDocument, entry: CatalogUndoEntry): string[] {
  if (entry.quality === undefined) return [];
  const now = recordsByKey(current);
  const edited = [...entry.quality.records].flatMap(([key, { was, left }]) => (now.get(key) === left ? [] : [(now.get(key) ?? left ?? was)!.name]));
  const objects = new Map((current.catalog ?? []).map((object) => [object.id, object]));
  for (const object of entry.quality.created ?? []) {
    const held = objects.get(object.id);
    // By content: a save may give the object back as another one with the same fields.
    if (held !== undefined && JSON.stringify(held) !== JSON.stringify(object)) edited.push(held.name);
  }
  const { settings } = entry.quality;
  return settings !== undefined && current.quality !== settings.left ? [...edited, QUALITY_SETTINGS_FILE] : edited;
}

/** `current` with what `change` touched as it was; a version 3 upgrade that came with it stays. */
function undoQualityChange(current: ProjectDocument, change: QualityChange): ProjectDocument {
  const records = recordsByKey(current);
  for (const [key, { was }] of change.records) {
    if (was === undefined) records.delete(key);
    else records.set(key, was);
  }
  let restored = change.records.size === 0 ? current : withQualityRecords(current, [...records.values()]);
  if (change.created !== undefined) {
    // The documents nobody asked for leave with the records that named them; the bytes stay in the session (RM-04 § 4.3).
    const ids = new Set(change.created.map((object) => object.id));
    restored = withCatalog(restored, (restored.catalog ?? []).filter((object) => !ids.has(object.id)));
  }
  if (change.settings === undefined) return restored;
  const { quality: _quality, ...rest } = restored;
  return change.settings.was === undefined ? rest : { ...rest, quality: change.settings.was };
}

/** #970: the entry of a write of measurements (#971: of several KPIs), which touches neither the catalog nor a process. */
export function measurementUndo(before: ProjectDocument, ...kpis: string[]): CatalogUndoEntry {
  return { before, change: { created: [], updated: [], deleted: [], processes: [], wouldUpgrade: false }, measured: kpis };
}

/**
 * The entry for the change from `before` to `result`, or `null` when nothing changed (nothing to
 * undo). #825: a catalog import's batch (`applyCatalogBatch`) is one entry, whatever its rows.
 */
export function recordCatalogChange(
  before: ProjectDocument,
  result: Pick<CatalogOperationResult, 'changed' | 'change' | 'document'> | Pick<CatalogBatchResult, 'applied' | 'change' | 'document'>,
  rewritten: readonly Pick<RewrittenProcess, 'slug' | 'revert' | 'after'>[] = [],
): CatalogUndoEntry | null {
  if (!('changed' in result ? result.changed : result.applied > 0)) return null;
  const ids = new Set(result.change.maps);
  const maps = new Map((result.document.maps ?? []).filter((m) => ids.has(m.id)).map((m) => [m.id, m]));
  return {
    before,
    change: result.change,
    ...(maps.size === 0 ? {} : { maps }),
    ...(rewritten.length === 0 ? {} : { rewritten: new Map(rewritten.map((r) => [r.slug, { revert: r.revert, revision: r.after.model.revision }])) }),
  };
}

/**
 * The entry after a change from `before` to `result`: its own, or `previous` when it changed nothing
 * (#809): a write that changes nothing — a rename to the same name with outer spaces, a table cell
 * committed as it was — keeps the change that can be undone instead of erasing it.
 */
export function nextCatalogUndo(
  previous: CatalogUndoEntry | null,
  before: ProjectDocument,
  result: Parameters<typeof recordCatalogChange>[1],
  rewritten: Parameters<typeof recordCatalogChange>[2] = [],
): CatalogUndoEntry | null {
  return recordCatalogChange(before, result, rewritten) ?? previous;
}

/**
 * The processes of `current` that `entry` rewrote and that were edited after it (their model is
 * not at the revision the change left it at), `canvas` aside: undoing by snapshot would put back
 * their BPMN of before the change and drop that edit. The caller refuses the undo and names them;
 * with one of them on the canvas the undo is done in place there and nothing is lost.
 */
export function editedSince(current: ProjectDocument, entry: CatalogUndoEntry, canvas?: string): ProcessDocument[] {
  return processesOf(current).filter((p) => {
    const left = entry.rewritten?.get(p.slug);
    return left !== undefined && p.slug !== canvas && p.model.revision !== left.revision;
  });
}

/** The last refusal of an undo, as it was shown: the undo that works later takes that message back, and no other. */
let refusal: string | null = null;
export const undoRefusal = (text: string): string => (refusal = text);
export const withoutUndoRefusal = (shown: string | null): string | null => (shown === refusal ? null : shown);

/**
 * The maps of `current` that `entry` rewrote and that were edited after it: the caller refuses the
 * undo and names them. A map is compared by what it says, its revision aside: an edit on the canvas
 * keeps the revision until a save.
 */
export function editedMapsSince(current: Pick<ProjectDocument, 'maps'>, entry: CatalogUndoEntry): MapDocument[] {
  return (current.maps ?? []).filter((map) => {
    const left = entry.maps?.get(map.id);
    return left !== undefined && left !== map && serializeMap({ ...map, revision: left.revision }) !== serializeMap(left);
  });
}

/**
 * The maps `entry` rewrote back as they were, one revision up. One edited since is left as it is, so
 * that no caller can overwrite the edit, and one deleted since stays deleted. While something is being
 * typed on a map no map is put back: drawing it again would drop the text, and the caller that commits
 * it first has nothing pending here.
 */
function restoreMaps(current: ProjectDocument, entry: CatalogUndoEntry): ProjectDocument {
  if (entry.maps === undefined || hayBorradorDeMapa()) return current;
  const edited = new Set(editedMapsSince(current, entry).map((m) => m.id));
  const previous = new Map((entry.before.maps ?? []).map((m) => [m.id, m]));
  return withMaps(current, (current.maps ?? []).map((map) => {
    const was = entry.maps!.has(map.id) && !edited.has(map.id) ? previous.get(map.id) : undefined;
    return was === undefined ? map : { ...was, revision: map.revision + 1 };
  }));
}

/**
 * `current` with the catalog of `entry.before`, and the BPMN of each process the change rewrote (by
 * slug) as it was before, its revision one up as any other model change (its runs become stale).
 * The measurements of a KPI the change deleted or wrote (`measured`) come back, and only those (RM-05
 * § 10.4): what was written to another KPI since stays. Everything else of `current` — scenarios, other processes —
 * stays. A version 3 document stays
 * version 3. #1300: an entry of quality records puts back those alone, and nothing at all when one of
 * them was edited since (`qualityEditedSince`).
 */
export function undoCatalogChange(current: ProjectDocument, entry: CatalogUndoEntry): ProjectDocument {
  if (entry.quality !== undefined) return qualityEditedSince(current, entry).length > 0 ? current : undoQualityChange(current, entry.quality);
  const touched = new Set(entry.change.processes.map((p) => p.slug));
  let document = current;
  if (touched.size > 0) {
    const previous = new Map(processesOf(entry.before).map((p) => [p.slug, p.model.xml]));
    const processes = processesOf(current).map((p) => {
      const xml = touched.has(p.slug) ? previous.get(p.slug) : undefined;
      return xml === undefined || xml === p.model.xml ? p : { ...p, model: { ...p.model, xml, revision: p.model.revision + 1 } };
    });
    document = withProcesses(current, processes, { repository: current.process !== undefined });
  }
  const restored = withCatalog(restoreMaps(document, entry), entry.before.catalog ?? []);
  if (entry.measured !== undefined) {
    const written = new Set(entry.measured);
    const kept = (restored.measurements ?? []).filter((file) => !written.has(file.id));
    return withMeasurements(restored, [...kept, ...(entry.before.measurements ?? []).filter((file) => written.has(file.id))]);
  }
  const held = new Set((restored.measurements ?? []).map((file) => file.id));
  const lost = (entry.before.measurements ?? []).filter((file) => entry.change.deleted.includes(`kpi/${file.id}`) && !held.has(file.id));
  return lost.length === 0 ? restored : withMeasurements(restored, [...(restored.measurements ?? []), ...lost]);
}

/**
 * #1233: `entrada` after the models of the processes in `slugs` were replaced (a recovered version):
 * an entry that had rewritten one of them is dropped, so it never brings back the replaced draft.
 */
export function sinProcesosReemplazados(entrada: CatalogUndoEntry | null, slugs: ReadonlySet<string>): CatalogUndoEntry | null {
  return entrada?.change.processes.some((p) => slugs.has(p.slug)) ? null : entrada;
}
