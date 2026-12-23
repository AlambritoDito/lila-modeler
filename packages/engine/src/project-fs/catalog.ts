/**
 * The catalog tools over a `.lila` (#672): list, read, create, update, delete and adopt catalog
 * objects, and "where used". Thin layers over the pure operations of
 * `@lila-modeler/engine/project` (`catalog-ops.ts`, `usage.ts`): open the file, run the
 * operation on the document, and write the result with `writeLilaProject` (atomic, under the
 * cross-process lock, refused when the file changed since it was read). A dry run, or an operation
 * that changes nothing, writes nothing. The MCP server (`list_catalog`, `get_catalog_object`,
 * `create_catalog_object`, `update_catalog_object`, `delete_catalog_object`, `find_usages`,
 * `adopt_reference`) calls these.
 *
 * Folder projects are not served here: they need the folder adapter of version 3 (#671).
 */
import { AnnotationContentLossError, describeContentLoss, PrefixInUseError } from '../bpmn/index.js';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import {
  adoptReference,
  assessRisk,
  AttachmentError,
  type AttachmentState,
  DEFAULT_SCALE_LABELS,
  type AssessRiskRequest,
  CATALOG_TYPES,
  isKnownCatalogType,
  CatalogError,
  MapError,
  mapIndex,
  type MapUse,
  catalogKey,
  createCatalogObject,
  deleteCatalogObject,
  evidenceText,
  getCatalogObject,
  listCatalog,
  updateCatalogObject,
  usageIndex,
  type CatalogChange,
  type CatalogFields,
  type CatalogObject,
  type CatalogOperationResult,
  type CatalogUse,
  type ProjectDocument,
  type UnresolvedReference,
  type UsageIndex,
} from '../project/index.js';
import type { LilaPreserved } from '../project/index.js';
import { catalogFieldsOfType } from './catalog-fields.js';
import { hasVersions, versionUses, type VersionUses } from '../project/version-uses.js';
import type { ReadVersionFile } from '../project/versions.js';
import { openLilaProject, writeLilaProject } from './input.js';
import { deleteQualityNumbers, type DeleteQualityNumbers } from './quality.js';
import { attachmentIndexOf, CATALOG_CODES, planLilaWrite } from './lilaFile.js';
import type { WriteReport } from './projectIO.js';

/** The `.lila` a catalog tool works on. */
export interface LilaCatalogTarget {
  readonly file: string;
  readonly locale?: Locale | undefined;
}

/** At most 20 uses in a message, then how many more. */
function useList(uses: readonly (CatalogUse | MapUse)[], locale: Locale): string {
  const T = agentToolMessages(locale);
  const text = uses.map((use) =>
    'object' in use ? T.catalogUseInObject(use.object, use.field) : 'map' in use ? T.catalogUseInMap(use.map, use.node) : T.catalogUseInProcess(use.slug, use.element, use.relation),
  );
  return text.length > 20 ? `${text.slice(0, 20).join('; ')} (+${text.length - 20})` : text.join('; ');
}

/**
 * A `CatalogError` in the caller's language. `E-OBJETO-EN-USO` and `E-REVISION` (ADR-032) lead the
 * message and are its `code`, as `E-CAMBIO-EXTERNO` is for `writeLilaProject`; the other refusals
 * are plain messages. bpmn-moddle's content loss is worded as `annotate_element` words it.
 */
export function localized(error: unknown, file: string, locale: Locale): unknown {
  const T = agentToolMessages(locale);
  if (error instanceof AnnotationContentLossError) return new Error(T.contentLoss(describeContentLoss(error.issues, messages(locale).cli)));
  if (error instanceof PrefixInUseError) return new PrefixInUseError(error.use, locale);
  // A delete whose placeholders would take a map past its bounds (RM-07 § 10.3).
  if (error instanceof MapError && error.code === 'LILA-MAP-INVALID') {
    return new MapError(error.code, T.catalogRewrittenMapTooLarge(error.details.map!), error.details);
  }
  if (error instanceof AttachmentError) {
    const { reason, limit } = error.problem;
    const code = 'E-ADJUNTO';
    return Object.assign(new Error(`${code}: ${T.attachmentRefused(reason, limit)}`), { code });
  }
  if (!(error instanceof CatalogError)) return error;
  const p = error.problem;
  let message: string;
  switch (p.reason) {
    case 'no-object':
      message = T.catalogNoObject(p.id, p.type ?? null, file);
      break;
    case 'ambiguous-id':
      message = T.catalogAmbiguousId(p.id, p.types.join(', '));
      break;
    case 'revision':
      message = T.catalogRevision(p.id, p.expected, p.actual);
      break;
    case 'in-use':
      message = T.catalogInUse(`${p.type}/${p.id}`, p.uses.length, useList(p.uses, locale));
      break;
    case 'unknown-type':
      message = T.catalogUnknownType(p.type, CATALOG_TYPES.join(', '));
      break;
    case 'read-only':
      message = isKnownCatalogType(p.type) ? T.catalogReadOnlyField(`${p.type}/${p.id}`) : T.catalogReadOnly(`${p.type}/${p.id}`);
      break;
    case 'unknown-field':
      message = p.field === 'attachment' ? T.catalogAttachmentField() : T.catalogUnknownField(p.type, p.field, catalogFieldsOfType(p.type) ?? T.none());
      break;
    case 'invalid':
      message = T.catalogInvalid(p.detail);
      break;
    case 'replace-and-remove':
      message = T.catalogReplaceAndRemove();
      break;
    case 'replace-self':
      message = T.catalogReplaceSelf(p.id);
      break;
    case 'self-reference':
      message = T.catalogSelfDependency(`system/${p.id}`);
      break;
    case 'replace-type':
      message = T.catalogReplaceType(`${p.type}/${p.id}`, p.replaceWith, p.replaceType);
      break;
    case 'already-resolved':
      message = T.catalogAlreadyResolved(`${p.type}/${p.id}`);
      break;
    case 'empty-ref':
      message = T.catalogEmptyRef();
      break;
    case 'parent-cycle':
      message = T.catalogParentCycle(`unit/${p.id}`, `unit/${p.parentRef}`);
      break;
    case 'component-cycle':
      message = T.catalogComponentCycle(`product/${p.component}`, `product/${p.id}`);
      break;
    case 'no-reference':
      // The risk type fields, `componentRefs` and `relatesTo` also say what the id is instead (#772); the older fields keep their words.
      message = T.catalogNoReference(p.field, p.id, p.type, ['controlRefs', 'evidenceRefs', 'componentRefs', 'relatesTo'].includes(p.field) ? p.found : undefined);
      break;
    case 'duplicate-reference':
      message = T.catalogDuplicateReference(p.field, p.id);
      break;
    case 'scale-in-use':
      message = T.catalogScaleInUse(`risk-scale/${p.id}`, p.risks.join(', '));
      break;
    case 'scale-range':
      message = T.catalogScaleRange(p.field, p.level, `risk-scale/${p.id}`, p.levels);
      break;
    case 'replace-scale':
      message = T.catalogReplaceScale(`risk-scale/${p.id}`, `risk-scale/${p.replaceWith}`);
      break;
    case 'has-measurements':
      message = T.catalogHasMeasurements(`kpi/${p.id}`, p.count);
      break;
    case 'is-evidence':
      message = evidenceText(p, locale);
      break;
    case 'unreadable':
      message = T.catalogUnreadableMeasurements(`kpi/${p.id}`, p.file);
      break;
  }
  const code = CATALOG_CODES[error.code];
  return code === null ? new Error(message) : Object.assign(new Error(`${code}: ${message}`), { code });
}

export async function guarded<T>(file: string, locale: Locale, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw localized(error, file, locale);
  }
}

/* ------------------------------------------------------------------ *
 * Reading: list_catalog, get_catalog_object, find_usages
 * ------------------------------------------------------------------ */

export interface LilaCatalogList {
  readonly file: string;
  readonly formatVersion: 1 | 2 | 3;
  readonly objects: readonly CatalogObject[];
}

/** The catalog of `file` in catalog order (by type, then id); only `type`'s objects when given. */
export async function lilaCatalogList(target: LilaCatalogTarget & { readonly type?: string | undefined }): Promise<LilaCatalogList> {
  const project = await openLilaProject(target.file, { locale: target.locale });
  return { file: project.file, formatVersion: project.formatVersion, objects: listCatalog(project.document, { type: target.type }) };
}

/** One object of `file`'s catalog, by id (and type, when several types share the id). */
export async function lilaCatalogObject(
  target: LilaCatalogTarget & { readonly id: string; readonly type?: string | undefined },
): Promise<{ readonly file: string; readonly object: CatalogObject; readonly attachmentState?: AttachmentState }> {
  const locale = target.locale ?? 'en';
  const project = await openLilaProject(target.file, { locale });
  return guarded(project.file, locale, async () => {
    const object = getCatalogObject(project.document, target);
    // Only a document with the field has a state (RM-04 § 2.6, V7).
    const state =
      object.type === 'document' && object['attachment'] !== undefined
        ? attachmentIndexOf({ ...project.document, catalog: [object] }, project.preserved).documents.get(object.id)?.state
        : undefined;
    return { file: project.file, object, ...(state === undefined ? {} : { attachmentState: state }) };
  });
}

/**
 * `JSON.stringify` overflows on a value some thousand levels deep, which a file may hold (#1416).
 * Only once it has: the fields nested past `WRITABLE_DEPTH`, far below that, are the ones to blame.
 * Measured, not tried: indented text grows with the square of the depth.
 */
const WRITABLE_DEPTH = 1000;

/** `true` when `value` holds more than `WRITABLE_DEPTH` arrays or objects inside one another. */
function nestedTooDeep(value: unknown): boolean {
  const left: [unknown, number][] = [[value, 1]];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const [item, depth] = next;
    if (typeof item !== 'object' || item === null) continue;
    if (depth > WRITABLE_DEPTH) return true;
    for (const child of Object.values(item)) left.push([child, depth + 1]);
  }
  return false;
}

/** What names `object` as one that cannot be written, `null` when none of its fields is too deep. */
function tooDeepMessage(object: CatalogObject, locale: Locale): string | null {
  const fields = Object.entries(object).flatMap(([field, value]) => (nestedTooDeep(value) ? [`"${field}"`] : []));
  return fields.length === 0 ? null : agentToolMessages(locale).catalogTooDeep(`${object.type}/${object.id}`, fields.join(', '));
}

/**
 * The text of `list_catalog` and `catalog list --json`: the list as JSON. An object with a value that
 * cannot be written is left out and named in `leftOut`, a key present only then.
 */
export function lilaCatalogListJson(list: LilaCatalogList, locale: Locale = 'en'): string {
  try {
    return JSON.stringify(list, null, 2);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const objects: CatalogObject[] = [];
    const leftOut: { type: string; id: string; message: string }[] = [];
    for (const object of list.objects) {
      const message = tooDeepMessage(object, locale);
      if (message === null) objects.push(object);
      else leftOut.push({ type: object.type, id: object.id, message });
    }
    if (leftOut.length === 0) throw error;
    return JSON.stringify({ ...list, objects, leftOut }, null, 2);
  }
}

/** The text of `get_catalog_object` and `catalog show --json`; an object that cannot be written is refused by name. */
export function lilaCatalogObjectJson(read: Awaited<ReturnType<typeof lilaCatalogObject>>, locale: Locale = 'en'): string {
  try {
    return JSON.stringify(read, null, 2);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const message = tooDeepMessage(read.object, locale);
    throw message === null ? error : new Error(message, { cause: error });
  }
}

/** The uses of one id: the object's when it is in the catalog, else the unresolved references to it. */
export interface LilaObjectUsages {
  readonly file: string;
  readonly type?: string;
  readonly id: string;
  /** `false`: no object of the catalog has this id (and type); `uses` are unresolved references to it. */
  readonly resolved: boolean;
  readonly uses: readonly CatalogUse[];
  /** The map nodes that show the object, or with `resolved: false` the broken ones naming the id (RM-07 § 14); only when there are any. */
  readonly mapUses?: readonly MapUse[];
  /** With `versions`, when the project has a version: the uses in saved versions, apart (RM-09 § 3.4). */
  readonly versions?: VersionUses;
}

/** The whole usage index of a `.lila`, plus the map nodes that show each object, by `<type>/<id>`, when any does. */
export type LilaUsageIndex = UsageIndex & { readonly file: string; readonly mapUses?: Readonly<Record<string, readonly MapUse[]>> };

/**
 * "Where used" (RM-01 § 4) over `file`. Without `id`: the whole usage index. With `id`: the uses
 * of that object, or, when no object has that id, every unresolved reference to it — what an agent
 * checks before `adopt_reference`. Map nodes that show an object are apart, in `mapUses` (RM-07 § 10.1).
 */
export async function lilaUsages(
  target: LilaCatalogTarget & { readonly id?: string | undefined; readonly type?: string | undefined; readonly versions?: boolean | undefined },
): Promise<LilaUsageIndex | LilaObjectUsages> {
  const locale = target.locale ?? 'en';
  // Versions are asked about one object: the index covers the working drafts (RM-09 § 3.4).
  if (target.versions === true && target.id === undefined) throw new Error(agentToolMessages(locale).catalogVersionsNeedId());
  const project = await openLilaProject(target.file, { locale });
  return guarded(project.file, locale, async () => {
    const index = await usageIndex(project.document);
    const maps = mapIndex(project.document);
    if (target.id === undefined) {
      const shown = (project.document.catalog ?? []).flatMap((object): [string, readonly MapUse[]][] => {
        const nodes = maps.objects.get(catalogKey(object));
        return nodes === undefined ? [] : [[catalogKey(object), nodes]];
      });
      return { file: project.file, ...index, ...(shown.length > 0 ? { mapUses: Object.fromEntries(shown) } : {}) };
    }
    const { id, type } = target;
    const inVersions = async (of: string | undefined): Promise<{ versions?: VersionUses }> =>
      target.versions === true && hasVersions(project.document)
        ? { versions: await versionUses(project.document, project.processes[0]!.readVersionFile, { type: of, id }) }
        : {};
    const objects = (project.document.catalog ?? []).filter((o) => o.id === id && (type === undefined || o.type === type));
    if (objects.length > 0) {
      const object = getCatalogObject(project.document, { id, type });
      const shown = maps.objects.get(catalogKey(object));
      return { file: project.file, type: object.type, id, resolved: true, uses: index.uses[catalogKey(object)] ?? [], ...(shown === undefined ? {} : { mapUses: shown }), ...(await inVersions(object.type)) };
    }
    const uses = index.unresolved
      .filter((u) => u.id === id && (type === undefined || u.type === type))
      .map(({ type: _type, id: _id, ...use }: UnresolvedReference): CatalogUse => use);
    const broken = maps.unresolved.flatMap((u) => ('object' in u && u.object.id === id && (type === undefined || u.object.type === type) ? [{ map: u.map, node: u.node }] : []));
    return { file: project.file, ...(type === undefined ? {} : { type }), id, resolved: false, uses, ...(broken.length > 0 ? { mapUses: broken } : {}), ...(await inVersions(type)) };
  });
}

/* ------------------------------------------------------------------ *
 * Writing: create, update, delete, adopt
 * ------------------------------------------------------------------ */

export interface LilaCatalogWrite extends CatalogChange {
  readonly file: string;
  readonly dryRun: boolean;
  /** `false`: the operation left everything as it was (an update to the same values). */
  readonly changed: boolean;
  /** `true` when the `.lila` was saved. */
  readonly written: boolean;
  readonly object: CatalogObject;
  /** With `wouldUpgrade`: that older builds cannot open the upgraded file. */
  readonly note?: string;
  /** With `deleteMeasurements`: how many measurements go (or would) with the KPI. */
  readonly deletedMeasurements?: number;
  /** `attach` and `detach`, and a delete of a document with a file: the entries the save adds or replaces. */
  readonly attachmentsWritten?: readonly string[];
  /** Those it removes (RM-04 § 4.3). */
  readonly attachmentsRemoved?: readonly string[];
  /** A delete, when the project has a version: how many versions use the object (RM-09 § 11). */
  readonly versionUses?: number;
  /** The versions that could not be read, which are not in `versionUses`; only when there are some. */
  readonly unreadableVersions?: readonly string[];
  /** A delete: how many quality records name the object (RM-10 § 5.3); absent when none. */
  readonly qualityUses?: number;
  /** A delete: the record files that could not be read, which are not in `qualityUses`; absent when none. */
  readonly unreadableRecords?: number;
}

/**
 * Runs `operation` on the document of `target.file` and writes the result unless `dryRun`, with the
 * attachment entries it put in `staged`. The save is in place: the entries of the documents as they
 * were read that nothing refers to any more go (RM-04 § 4.3). `report` says which, on a dry run too.
 * @internal shared with `attachments.ts`.
 */
export async function writeOperation(
  target: LilaCatalogTarget & { readonly dryRun?: boolean | undefined },
  operation: (document: ProjectDocument, preserved: LilaPreserved, read: ReadVersionFile) => Promise<CatalogOperationResult>,
  staged: ReadonlyMap<string, Uint8Array> = new Map(),
): Promise<{ write: LilaCatalogWrite; report: WriteReport }> {
  const locale = target.locale ?? 'en';
  const project = await openLilaProject(target.file, { locale });
  const result = await guarded(project.file, locale, () => operation(project.document, project.preserved, project.processes[0]!.readVersionFile));
  const dryRun = target.dryRun === true;
  const written = result.changed && !dryRun;
  const attachments = { staged, baseline: project.document };
  let report: WriteReport = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [], attachmentsDamaged: [] };
  // `processes[0]` carries the file and the snapshot taken when it was read: the write is refused
  // if the file changed since (`E-CAMBIO-EXTERNO`).
  if (written) await writeLilaProject(project.processes[0]!, result.document, locale, { ...attachments, onReport: (done) => (report = done) });
  else if (result.changed && (staged.size > 0 || project.document.catalog?.some((o) => o['attachment'] !== undefined))) {
    report = await planLilaWrite(project.file, result.document, attachments);
  }
  return {
    write: {
      file: project.file,
      dryRun,
      changed: result.changed,
      written,
      object: result.object,
      ...result.change,
      ...(result.change.wouldUpgrade ? { note: agentToolMessages(locale).catalogUpgradeNote() } : {}),
    },
    report,
  };
}

/** `create_catalog_object`: a new object of `type` with a generated id (RM-01 § 2.3). */
export async function createLilaCatalogObject(
  request: LilaCatalogTarget & CatalogFields & { readonly type: string; readonly dryRun?: boolean | undefined },
): Promise<LilaCatalogWrite> {
  const { file: _file, locale: _locale, dryRun: _dryRun, ...fields } = request;
  return (await writeOperation(request, async (document) => createCatalogObject(document, fields))).write;
}

/** `update_catalog_object`: rename or change fields; `baseRevision` is the revision read (RM-01 § 5.4). */
export async function updateLilaCatalogObject(
  request: LilaCatalogTarget &
    CatalogFields & { readonly id: string; readonly type?: string | undefined; readonly baseRevision: number; readonly dryRun?: boolean | undefined },
): Promise<LilaCatalogWrite> {
  const { file: _file, locale: _locale, dryRun: _dryRun, ...fields } = request;
  return (await writeOperation(request, async (document) => updateCatalogObject(document, fields))).write;
}

/**
 * `assess_risk` (RM-03 § 6.2): sets or clears the assessment of a risk through `assessRisk`; a
 * default scale it creates is labelled in `locale`. `type` only disambiguates an id: nothing but
 * `risk` can be assessed.
 */
export async function assessLilaRisk(
  request: LilaCatalogTarget &
    Omit<AssessRiskRequest, 'defaultScaleLabels'> & { readonly type?: string | undefined; readonly dryRun?: boolean | undefined },
): Promise<LilaCatalogWrite> {
  const { file: _file, locale, dryRun: _dryRun, type, ...assessment } = request;
  const { write } = await writeOperation(request, async (document) => {
    const T = agentToolMessages(locale ?? 'en');
    if (type !== undefined && type !== 'risk') throw new Error(T.catalogAssessOnlyRisk(type));
    try {
      return assessRisk(document, { ...assessment, defaultScaleLabels: DEFAULT_SCALE_LABELS[locale ?? 'en'] });
    } catch (error) {
      // A scale that is in no file is the default one of this very write: its id names nothing.
      const p = error instanceof CatalogError ? error.problem : undefined;
      if (p?.reason !== 'scale-range' || document.catalog?.some((o) => o.id === p.id)) throw error;
      throw new Error(T.catalogDefaultScaleRange(p.field, p.level, p.levels));
    }
  });
  return write;
}

/** `delete_catalog_object`: refused while in use unless `replaceWith` or `removeReferences` (RM-01 § 3.4). */
export async function deleteLilaCatalogObject(
  request: LilaCatalogTarget & {
    readonly id: string;
    readonly type?: string | undefined;
    readonly baseRevision?: number | undefined;
    readonly replaceWith?: string | undefined;
    readonly removeReferences?: boolean | undefined;
    /** A `kpi` with measurements: delete them with it (RM-05 § 10.4). */
    readonly deleteMeasurements?: boolean | undefined;
    /** A `document` that is evidence of a quality record: delete it anyway (RM-10 § 5.3). */
    readonly dropEvidence?: boolean | undefined;
    readonly dryRun?: boolean | undefined;
    /** Told, when maps are rewritten, how many nodes of each; the answer only lists the maps. */
    readonly onMapNodes?: ((nodes: ReadonlyMap<string, number>) => void) | undefined;
  },
): Promise<LilaCatalogWrite> {
  const { file: _file, locale: _locale, dryRun: _dryRun, onMapNodes, ...options } = request;
  let measured = 0;
  let versions: VersionUses | undefined;
  let quality: DeleteQualityNumbers = {};
  const { write, report } = await writeOperation(request, async (document, _preserved, read) => {
    const done = await deleteCatalogObject(document, options);
    // Asked before the write, of the document as it is. A use there never refuses the delete.
    if (hasVersions(document)) versions = await versionUses(document, read, { type: done.object.type, id: done.object.id });
    quality = deleteQualityNumbers(document, { object: { type: done.object.type, id: done.object.id } });
    if (done.mapNodes !== undefined) onMapNodes?.(done.mapNodes);
    if (options.deleteMeasurements === true && done.object.type === 'kpi') {
      measured = document.measurements?.find((f) => f.id === done.object.id)?.measurements.length ?? 0;
    }
    return done;
  });
  return {
    ...write,
    ...(measured === 0 ? {} : { deletedMeasurements: measured }),
    ...(versions === undefined ? {} : { versionUses: new Set(versions.uses.map((use) => use.version)).size }),
    ...(versions === undefined || versions.unreadable.length === 0 ? {} : { unreadableVersions: versions.unreadable }),
    ...quality,
    ...(write.object.type === 'document' && write.object['attachment'] !== undefined ? { attachmentsRemoved: report.attachmentsRemoved } : {}),
  };
}

/** `adopt_reference`: a hand-typed reference becomes an object (RM-01 § 2.3). */
export async function adoptLilaReference(
  request: LilaCatalogTarget & { readonly type: string; readonly ref: string; readonly name?: string | undefined; readonly dryRun?: boolean | undefined },
): Promise<LilaCatalogWrite> {
  const { file: _file, locale: _locale, dryRun: _dryRun, ...options } = request;
  return (await writeOperation(request, (document) => adoptReference(document, options))).write;
}
