/**
 * The `.lila` project container (ADR-027): the ADR-018 project FOLDER, zipped, with the same
 * layout and the same file names. `zip -r project.lila project-folder/*` produces a valid `.lila`
 * and `unzip` turns one back into a folder the desktop app already knows how to open — that
 * equivalence is the whole point of the format, so nothing here may invent a name the folder
 * reader does not use.
 *
 *   lila-project.json          manifest; `engine` is the only field the folder does not have
 *   model.bpmn                 the BPMN XML as-is
 *   <name>.scenario.json       the raw ScenarioDocument, one per scenario, `extends` untouched
 *   runs/<id>.result.json      the full StoredRun
 *
 * Anything else in the archive (`notes.md`, a newer build's `maps/`), and a scenario or run that
 * could not be read, is KEPT, byte for byte, and written back by the next save (RM-01 § 1.4,
 * § 2.4, ADR-032, #725) — but beside the document, never inside it: `decodeLilaArchive` returns
 * those entries as `LilaPreserved`, and `encodeLila` takes them back. `ProjectDocument` travels
 * through `structuredClone` over IPC and through `JSON.stringify` into the browser's `localStorage`
 * mirror, and neither carries a `Uint8Array` honestly. Each kept entry is reported in `problems`
 * ("… kept as is"), except the reserved names of RM-01 § 1.1 and catalog files of unknown types,
 * which are expected; operating-system litter (`__MACOSX/`, `.DS_Store`, `Thumbs.db`) and the writers' own
 * leftovers (`*.tmp-*`, `*.prev-*`, `*.lock`) are dropped without a word. See
 * `docs/PROJECT_FORMAT.md`.
 *
 * Output is deterministic — fixed mtime, canonical entry order — so two saves of the same
 * document are byte-identical and a round-trip test can compare archives, not just documents.
 *
 * Version 2 (ADR-029, #498) is the repository: the same manifest file with `"version": 2` and a
 * `processes` list, and each process's version 1 layout (model, scenarios, runs — no manifest of
 * its own) under `processes/<slug>/`. It is written ONLY when the document has more than one
 * process, or one with a name of its own (#1175): any other project keeps producing the version 1
 * archive, byte for byte, so the builds that only read version 1 go on opening it.
 *
 * Every `.lila` a released version wrote keeps opening (`docs/PROJECT_FORMAT.md`, «Compatibility»).
 * The one shape the reader repairs is the legacy loose-diagram project (#699, `projectModelOf`).
 *
 * Version 3 (RM-01 § 1, ADR-032) is the version 2 layout plus one file per catalog object,
 * `catalog/<type>/<id>.json`, and a process id per process in the manifest. It is written when the
 * document needs it (`formatVersionOf`) and, once read or written, it stays.
 *
 * Maps (RM-02) are `maps/<id>.json`, one level deep: a valid one is loaded into `maps` and the bytes
 * it was read from travel in `LilaPreserved.objects`, as a catalog object's do, so an unchanged map
 * is written back with them; an excluded one is explained in `problems` and kept as an entry.
 *
 * KPI measurements (RM-05) are `records/kpi-observation/<KPI id>.json`, read and written the same way
 * into `measurements`. The cards of the saved versions (RM-09) are `records/process-version/<id>.json`,
 * read and written the same way into `versions`; their frozen files, `records/process-version/<id>/`,
 * stay kept entries, written from `versionContents` while the version is new and left out once its card
 * is deleted. Every other name under `records/` stays reserved.
 *
 * The quality records (RM-10), `records/quality-<audit|finding|action>/<id>.json`, and their switch,
 * `records/quality.json`, are read and written the same way into `qualityRecords` and `quality`.
 */
import { deflateSync, strFromU8, strToU8 } from 'fflate';
import { version as engineVersion } from '../version.js';
import { assertNotSkipped, attachmentIndex, isAttachmentEntry, isLimit, isLitter, MAX_LIMIT, type AttachmentEntry, type UnloadedCatalogFile } from './attachments.js';
import {
  canonicalCatalogObject,
  catalogObjectPath,
  compareCatalogObjects,
  isCatalogId,
  isCatalogType,
  newProcessId,
  catalogFieldProblems, readCatalogObject,
  repeatedCatalogIds,
  sameCatalogObject,
  type CatalogObject,
} from './catalog.js';
import { ProjectFormatError, isPlainObject, isRevision, readProjectDocument, runProblem } from './document.js';
import { agentToolMessages } from '../messages/agent-tools.js';
import type { Locale } from '../messages/types.js';
import { isDeeper, JSON_DEPTH, JsonBoundsError, overBounds, parseProjectEntry, parseProjectJson, roomToRead, tooDeepScenario } from './json-bounds.js';
import { compareMaps, mapFileBytes, readMapBytes, type MapDocument } from './maps.js';
import { compareMeasurementFiles, measurementFileBytes, measurementPath, readMeasurementBytes, type MeasurementFile } from './measurements.js';
import {
  compareQualityRecords,
  isQualityEntry,
  qualityFileBytes,
  qualityFiles,
  readQualityFile,
  refusedQualityFile,
  type QualityRecord,
  type QualitySettings,
  type QualityWriteRefusal,
  QUALITY_DIRS,
  QUALITY_SETTINGS_FILE,
} from './quality.js';
import { isProcessSlug, processesOf, withProcesses } from './repository.js';
import type { ProcessDocument, ProjectDocument, ProjectProblem, ScenarioDocument, StoredRun } from './types.js';
import { asVersion3, formatVersionOf } from './upgrade.js';
import {
  compareVersionCards,
  deletedVersionFiles,
  isVersionCardPath,
  orphanVersionFolders,
  readVersionCardBytes,
  versionCardBytes,
  versionCardPaths,
  versionContentFiles,
  sameValue,
  versionPath,
  type VersionCard,
} from './versions.js';
import { crc32 } from './crc32.js';
import { ARCHIVE_BYTES, readZip, readZipEntry } from './zip.js';

export { ARCHIVE_BYTES };

const MANIFEST_FILE = 'lila-project.json';
const PROCESSES_DIR = 'processes';
const MODEL_FILE = 'model.bpmn';
const RUNS_DIR = 'runs';
const SCENARIO_SUFFIX = '.scenario.json';
const RUN_SUFFIX = '.result.json';

/**
 * Fixed timestamp for every entry, so two saves of one document are byte-identical. Built from
 * LOCAL components on purpose: the ZIP date field stores local wall-clock fields with no zone, so
 * `new Date(1980, 0, 2, 12)` writes the same bytes everywhere, while a UTC instant would land on
 * 1979-12-31 west of Greenwich — outside the 1980-2099 the format can represent at all. Midday
 * keeps a spring-forward midnight from moving the date.
 */
const FIXED_MTIME = new Date(1980, 0, 2, 12, 0, 0, 0);

/** What `lila-project.json` holds. Same as the folder's, plus the optional `engine` stamp. */
interface Manifest {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly model: { readonly id: string; readonly name: string; readonly revision: number };
  readonly scenarioRevisions: Readonly<Record<string, number>>;
  /** Engine version that wrote the runs in this archive. Informational; readers ignore it. */
  readonly engine?: string;
}

/**
 * One entry of a version 2 or 3 manifest's `processes`: the version 1 manifest minus the project.
 * `id` is the process id, in a version 3 manifest only (RM-01 § 1.2).
 */
export interface ProcessManifest {
  readonly id?: string;
  readonly slug: string;
  readonly name: string;
  readonly model: { readonly id: string; readonly name: string; readonly revision: number };
  readonly scenarioRevisions: Readonly<Record<string, number>>;
}

/**
 * What `lila-project.json` holds in a repository (ADR-029). Exported, with `repositoryManifestOf`
 * and `readRepositoryManifest`, so the desktop folder writes and reads the same manifest the
 * archive does — it just leaves `engine` out, like its version 1 manifest.
 */
export interface RepositoryManifest {
  readonly version: 2;
  readonly id: string;
  readonly name: string;
  readonly processes: readonly ProcessManifest[];
  readonly engine?: string;
}

/**
 * A ZIP entry name is attacker-controlled: `../../.ssh/authorized_keys` and `/etc/passwd` are
 * both legal strings in the archive. The project layout only ever needs flat names plus a single
 * `runs/` level, so anything with a traversal segment, a root, a drive letter or a backslash is
 * refused outright — a zip that carries one is not a project that lost a file, it is a zip built
 * to escape, and opening the rest of it anyway would be doing half of what it asked for.
 */
export function assertSafeEntryName(name: string): void {
  const bad =
    name.length === 0 ||
    name.startsWith('/') ||
    name.includes('\\') ||
    /^[a-zA-Z]:/.test(name) ||
    name.split('/').some((segment) => segment === '..');
  if (bad) {
    throw new ProjectFormatError('LILA-ENTRY-PATH', `unsafe entry name in the .lila archive: ${JSON.stringify(name)}`);
  }
}

/**
 * The bytes a `.lila` held that are not part of the document (RM-01 § 1.4, § 5.3), kept beside it
 * so the next `encodeLila` writes them back. Never put inside `ProjectDocument`: it would have to
 * cross IPC and the browser's `localStorage`, which cannot carry bytes.
 */
export interface LilaPreserved {
  /**
   * Entries kept as read and written back unchanged, by entry name: entries this build does not
   * understand, broken catalog objects, the reserved names of RM-01 § 1.1, and scenarios and runs
   * that could not be read (#725).
   */
  readonly entries: Readonly<Record<string, Uint8Array>>;
  /**
   * The bytes each catalog object, each map (`maps/<id>.json`, RM-02 § 2.5), each measurement file
   * (RM-05 § 2.4), each version card (RM-09 § 2.2), each quality record and their switch (RM-10 § 2.2),
   * and the manifest, each model (#1147), scenario (#1361) and run (#1421) that is not UTF-8 was read
   * from, by entry name: an unchanged one is written back with them.
   */
  readonly objects: Readonly<Record<string, Uint8Array>>;
  /**
   * The slugs the manifest listed when the entries were read. A kept entry under
   * `processes/<slug>/` of a listed slug that is no longer a process left with that process.
   */
  readonly slugs: readonly string[];
  /**
   * The model id of each process the manifest listed, by slug (version 2 only): how a save that
   * folds the repository back to one process tells which process stayed when the document no
   * longer names its slug (#725).
   */
  readonly models?: Readonly<Record<string, string>>;
  /**
   * Only after `decodeLilaArchive(…, { attachments: 'skip' })` (RM-04 § 5.1): the attachment entries
   * that were not read, by name, with the size the directory declares. Such a result is never written.
   */
  readonly skipped?: readonly AttachmentEntry[];
}

export { assertNotSkipped };

/** The entries of the records `document` holds: catalog objects, maps, measurements, quality and version cards. */
export function lilaRecordPaths(document: ProjectDocument): Set<string> {
  return new Set([
    ...(document.catalog ?? []).map(catalogObjectPath),
    ...(document.maps ?? []).map(({ id }) => mapPath(id)),
    ...(document.measurements ?? []).map(({ id }) => measurementPath(id)),
    ...qualityFiles(document).map(([entry]) => entry),
    ...versionCardPaths(document),
  ]);
}

/**
 * `preserved` with each loaded record whose entry name is not in `seen` moved from `objects` to
 * `entries`: a record this session never read or wrote (another program's) is written back and never
 * taken for a deleted one, as a folder keeps its file (#1338). The bytes of the manifest, a model, a
 * scenario or a run are no record.
 */
export function keepUnseenRecords(
  preserved: LilaPreserved,
  seen: ReadonlySet<string>,
  isRecord: (name: string) => boolean = (name) =>
    name !== MANIFEST_FILE && !name.endsWith(MODEL_FILE) && !name.endsWith(SCENARIO_SUFFIX) && !name.endsWith(RUN_SUFFIX),
): LilaPreserved {
  const unseen = Object.keys(preserved.objects).filter((name) => isRecord(name) && !seen.has(name));
  if (unseen.length === 0) return preserved;
  // Without a prototype, as the decoder's: a kept entry may be called `__proto__`.
  const entries = Object.assign(Object.create(null), preserved.entries) as Record<string, Uint8Array>;
  const objects = Object.assign(Object.create(null), preserved.objects) as Record<string, Uint8Array>;
  for (const name of unseen) {
    entries[name] = objects[name]!;
    delete objects[name];
  }
  return { ...preserved, entries, objects };
}

/** `keepUnseenRecords` for the version cards alone: another program's keeps its files (RM-09 § 3.3). */
export function keepUnseenVersions(preserved: LilaPreserved, seen: ReadonlySet<string>): LilaPreserved {
  return keepUnseenRecords(preserved, seen, isVersionCardPath);
}

/** Top-level folders RM-01 § 1.1 reserves for later phases (and `attachments/`, not read in A1): kept silently. */
const RESERVED_DIRS = ['analysis/', 'attachments/', 'dashboards/', 'maps/', 'records/'];

/** `catalog/<type>/<file>.json`, one level deep (RM-01 § 2.4). */
const CATALOG_ENTRY = /^catalog\/([^/]+)\/([^/]+)\.json$/;

/** `maps/<file>.json`, one level deep (RM-02 § 1.1). */
const MAP_ENTRY = /^maps\/([^/]*)\.json$/;

/** `records/kpi-observation/<file>.json`, one level deep (RM-05 § 2.1). */
const MEASUREMENT_ENTRY = /^records\/kpi-observation\/([^/]*)\.json$/;

/** `records/process-version/<file>.json`, one level deep (RM-09 § 2.4): a version card. */
const VERSION_ENTRY = /^records\/process-version\/([^/]*)\.json$/;

/** The entry of map `id`. */
function mapPath(id: string): string {
  return `maps/${id}.json`;
}

/** What the readers of every version collect besides the processes. */
interface Extras {
  readonly problems: ProjectProblem[];
  readonly catalog: CatalogObject[];
  readonly maps: MapDocument[];
  readonly measurements: MeasurementFile[];
  readonly versions: VersionCard[];
  readonly entries: Record<string, Uint8Array>;
  readonly objects: Record<string, Uint8Array>;
  /** Slugs listed by the manifest (none in version 1): their `process.json` is a reserved name. */
  readonly slugs: readonly string[];
  /** Model id of each listed process, by slug (versions 2 and 3 only). */
  readonly models?: Readonly<Record<string, string>>;
  readonly qualityRecords: QualityRecord[];
  /** The switch of the quality records, when it was loaded. */
  quality?: QualitySettings;
  /** `true` once something only version 3 holds was found (RM-01 § 1.3): a catalog object or a reserved name. */
  version3: boolean;
  /** The entries the decoder tried to read and could not: excluded from the document, kept as is. */
  readonly excluded: Set<string>;
  /** The attachment entries the decoder was asked not to read (`LilaPreserved.skipped`). */
  readonly skipped?: readonly AttachmentEntry[] | undefined;
}

function newExtras(manifests: readonly ProcessManifest[] = []): Extras {
  // Without a prototype: an entry may be called `__proto__` or `constructor`, and is kept like any other.
  const extras: Extras = {
    problems: [],
    catalog: [],
    maps: [],
    measurements: [],
    versions: [],
    entries: Object.create(null) as Record<string, Uint8Array>,
    objects: Object.create(null) as Record<string, Uint8Array>,
    slugs: manifests.map((m) => m.slug),
    qualityRecords: [],
    version3: false,
    excluded: new Set<string>(),
  };
  if (manifests.length === 0) return extras;
  return { ...extras, models: Object.fromEntries(manifests.map((m) => [m.slug, m.model.id])) };
}

/**
 * An entry that is not part of a process: a catalog object, a reserved name, litter, or an entry
 * this build does not understand (RM-01 § 1.4, § 2.4). Everything but litter is kept.
 */
function readOtherEntry(name: string, raw: Uint8Array, extras: Extras): void {
  if (isLitter(name)) return;
  const object = CATALOG_ENTRY.exec(name);
  if (object !== null && isCatalogType(object[1])) {
    extras.version3 = true;
    const [, type, id] = object as unknown as [string, string, string];
    const read = readCatalogObject(type, id, textOf(name, raw));
    if ('object' in read) {
      extras.catalog.push(read.object);
      extras.objects[name] = raw;
      noteEncoding(name, raw, extras);
      const [field] = catalogFieldProblems(read.object);
      if (field !== undefined) extras.problems.push({ file: name, message: `${field} Loaded read-only; kept as is.` });
    } else {
      // Excluded and explained, never dropped: other objects may point at it (RM-01 § 2.4).
      extras.problems.push({ file: name, message: `${read.problem} Not loaded; kept as is.` });
      extras.entries[name] = raw;
      extras.excluded.add(name);
    }
    return;
  }
  const map = MAP_ENTRY.exec(name);
  if (map !== null) {
    extras.version3 = true;
    const read = readMapBytes(map[1] as string, raw);
    if ('map' in read) {
      extras.maps.push(read.map);
      extras.objects[name] = raw;
      noteEncoding(name, raw, extras);
    } else {
      // Excluded and explained (RM-02 § 8.1), and kept byte for byte.
      extras.problems.push({ file: name, message: read.problem });
      extras.entries[name] = raw;
      extras.excluded.add(name);
    }
    return;
  }
  const kpi = MEASUREMENT_ENTRY.exec(name);
  if (kpi !== null) {
    extras.version3 = true;
    const read = readMeasurementBytes(kpi[1] as string, raw);
    if ('file' in read) {
      extras.measurements.push(read.file);
      extras.objects[name] = raw;
    } else {
      // Excluded whole and explained (RM-05 § 9.1), and kept byte for byte.
      extras.problems.push({ file: name, message: read.problem });
      extras.entries[name] = raw;
      extras.excluded.add(name);
    }
    return;
  }
  if (isQualityEntry(name)) {
    extras.version3 = true;
    const read = readQualityFile(name, raw);
    if ('problem' in read) {
      // Excluded and explained (RM-10 § 2.4), and kept byte for byte.
      extras.problems.push({ file: name, message: read.problem });
      extras.entries[name] = raw;
      extras.excluded.add(name);
      return;
    }
    if ('settings' in read) extras.quality = read.settings;
    else extras.qualityRecords.push(read.record);
    extras.objects[name] = raw;
    return;
  }
  const version = VERSION_ENTRY.exec(name);
  if (version !== null) {
    extras.version3 = true;
    const read = readVersionCardBytes(version[1] as string, raw);
    if ('card' in read) {
      extras.versions.push(read.card);
      extras.objects[name] = raw;
    } else {
      // Excluded and explained (RM-09 § 2.4), and kept byte for byte.
      extras.problems.push({ file: name, message: read.problem });
      extras.entries[name] = raw;
      extras.excluded.add(name);
    }
    return;
  }
  const reserved =
    RESERVED_DIRS.some((dir) => name.startsWith(dir)) ||
    extras.slugs.some((slug) => name === `${PROCESSES_DIR}/${slug}/process.json`);
  if (reserved) {
    extras.version3 = true;
    extras.entries[name] = raw;
    return;
  }
  extras.entries[name] = raw;
  extras.problems.push({ file: name, message: 'not understood by this version; kept as is.' });
}

/** The text of entry `name`, which has to be read whole. */
function textOf(name: string, raw: Uint8Array): string {
  try {
    return strFromU8(raw);
  } catch {
    // Longer than a string can be (512 MiB in Node), the only way decoding fails (#933).
    throw new ProjectFormatError('LILA-DOCUMENT', `${JSON.stringify(name)} holds ${raw.length} bytes of text, more than this version can read. Nothing was changed.`);
  }
}

/** Reports a folder record that holds bytes (RM-04 § 10.1); `zip -r` writes empty ones. */
function checkFolderRecord(name: string, raw: Uint8Array, problems: ProjectProblem[]): void {
  if (raw.length > 0 && !isLitter(name)) problems.push({ file: name, message: `is a folder name that holds ${raw.length} bytes; ignored and not written.` });
}

/** A scenario entry's content, or an error saying why it cannot be one. A draft only has to be a JSON object. */
function readScenarioEntry(raw: Uint8Array): ScenarioDocument {
  const parsed = parseProjectEntry(strFromU8(raw));
  if (!isPlainObject(parsed)) throw new Error('the content is not a JSON object.');
  return parsed;
}

/** A run entry's content, or an error saying why it cannot be one. */
function readRunEntry(raw: Uint8Array): StoredRun {
  const parsed = parseProjectEntry(strFromU8(raw));
  const problem = runProblem(parsed);
  if (problem !== null) throw problem;
  return parsed as unknown as StoredRun;
}

/**
 * A scenario or run of the layout that could not be read (#725): excluded from the document and
 * explained, as before, and also kept byte for byte, so a save never deletes what a person may
 * still fix by hand — nor leaves the scenarios that extend it dangling.
 */
function keepUnreadable(name: string, raw: Uint8Array, error: unknown, extras: Extras): void {
  extras.entries[name] = raw;
  extras.excluded.add(name);
  const why = (error as Error).message;
  extras.problems.push({ file: name, message: `${why}${why.endsWith('.') ? '' : '.'} Not loaded; kept as is.` });
}

export function isUtf8(raw: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * #726, #1361, #1421: a `.lila` is UTF-8; a text file that is not is read as before, with a problem
 * saying so, and its bytes are kept: its text does not give them back (#1147).
 */
function noteEncoding(file: string, raw: Uint8Array, { problems, objects }: Extras): void {
  if (isUtf8(raw)) return;
  objects[file] = raw;
  const message = 'is not UTF-8, as a .lila requires; unreadable characters were replaced. Check names before saving.';
  problems.push({ file, message, encoding: { kind: 'replaced', readAs: 'UTF-8' } });
}

function modelText(file: string, raw: Uint8Array, extras: Extras): string {
  noteEncoding(file, raw, extras);
  return textOf(file, raw);
}

/**
 * #1361, #1421: `raw`, what the JSON file of a scenario, a run or the manifest held, when it is not
 * UTF-8 and `value` still says what it says (`sameValue` of `read` of each): the bytes to write back.
 * The caller passes the file that value was read from (`scenarioSource`), never another that reads the
 * same: decoding is lossy, equal values are not equal bytes.
 */
export function scenarioOriginal(
  raw: Uint8Array | null | undefined,
  value: unknown,
  read: (parsed: Record<string, unknown>) => unknown = (parsed) => parsed,
): Uint8Array | undefined {
  if (raw === null || raw === undefined || isUtf8(raw)) return undefined;
  try {
    return sameValue(read(readScenarioEntry(raw)), read(value as Record<string, unknown>)) ? raw : undefined;
  } catch {
    return undefined; // a file of a folder that is not what it was by now
  }
}

/** What a manifest says of its project, whatever its formatting: `engine` and unknown fields do not count. */
export function manifestValue(manifest: Record<string, unknown>): unknown {
  const { version, id, name, model, scenarioRevisions, limits, processes } = manifest;
  if (Array.isArray(processes)) return { version, id, name, processes: readRepositoryManifest(manifest), limits };
  const { id: modelId, name: modelName, revision } = model as Record<string, unknown>;
  return { id, name, model: { id: modelId, name: modelName, revision }, scenarioRevisions: scenarioRevisions ?? {} };
}

/** The manifest a `.lila` of `document` holds, without the `engine` stamp. */
export function writtenManifest(document: ProjectDocument): Record<string, unknown> {
  const version = formatVersionOf(document);
  if (version === 2) return { ...repositoryManifestOf(document) };
  if (version === 3) return version3ManifestOf(document, processesOf(document));
  const { engine: _engine, ...manifest } = manifestOf(document);
  return manifest;
}

/**
 * #1361: the folder (`''` or `processes/<slug>/`) that process `slug` (`null` for the one of a version 1
 * project) had in the project `from` was read from, or `undefined` when it was not there. A slug is
 * the identity of a process and never changes, so only the layout moves it: the process of a version 1
 * project becomes the `first` of a repository, and the `survivor` of a repository goes to the root.
 */
export function scenarioSource(
  slug: string | null,
  from: Pick<LilaPreserved, 'slugs'>,
  to: { readonly first: string | undefined; readonly survivor: string | undefined },
): string | undefined {
  if (from.slugs.length === 0) return slug === null || slug === to.first ? '' : undefined;
  const was = slug ?? to.survivor;
  return was !== undefined && from.slugs.includes(was) ? `${PROCESSES_DIR}/${was}/` : undefined;
}

function preservedOf(extras: Extras): LilaPreserved {
  return { entries: extras.entries, objects: extras.objects, slugs: extras.slugs, ...(extras.models === undefined ? {} : { models: extras.models }), ...(extras.skipped === undefined ? {} : { skipped: extras.skipped }) };
}

/** Every kept `catalog/**\/*.json`, as text (RM-04 § 4.3), one at a time: a loaded one is in `objects`. */
function* unloadedCatalog(entries: Extras['entries']): Generator<UnloadedCatalogFile> {
  for (const file of Object.keys(entries)) {
    if (!file.startsWith('catalog/') || !file.endsWith('.json')) continue;
    let text: string | null = null;
    try {
      text = strFromU8(entries[file]!);
    } catch {
      // Longer than a string can be: it opens as before, and no removal is decided past it.
    }
    yield { file, text };
  }
}

/** Reports what is wrong with the attachments (RM-04 § 2.6, V1, V3, V5, V6), last among the problems. */
function checkAttachments(extras: Extras, catalog: readonly CatalogObject[]): void {
  const read = Object.keys(extras.entries).map((file) => ({ file, size: extras.entries[file]!.length }));
  const { problems } = attachmentIndex({ catalog }, [...read, ...(extras.skipped ?? [])], unloadedCatalog(extras.entries));
  for (const problem of problems) extras.problems.push(problem);
}

/**
 * The catalog as read, in catalog order, with an id found under two types reported (RM-01 § 2.3):
 * both objects are loaded, and each typed reference resolves against the type it expects.
 */
function finishCatalog(extras: Extras): CatalogObject[] {
  const catalog = [...extras.catalog].sort(compareCatalogObjects);
  extras.problems.push(...repeatedCatalogIds(catalog));
  return catalog;
}

/** The maps as read, sorted by id; with none, nothing to add to the document. */
function mapsOf(extras: Extras): { maps?: MapDocument[] } {
  return extras.maps.length > 0 ? { maps: [...extras.maps].sort(compareMaps) } : {};
}

/** The measurement files as read, sorted by KPI id; with none, nothing to add to the document. */
function measurementsOf(extras: Extras): { measurements?: MeasurementFile[] } {
  return extras.measurements.length > 0 ? { measurements: [...extras.measurements].sort(compareMeasurementFiles) } : {};
}

/** The quality records as read, sorted by type and then id, and their switch; with none, nothing to add to the document. */
function qualityOf(extras: Extras): { quality?: QualitySettings; qualityRecords?: QualityRecord[] } {
  return {
    ...(extras.quality === undefined ? {} : { quality: extras.quality }),
    ...(extras.qualityRecords.length > 0 ? { qualityRecords: [...extras.qualityRecords].sort(compareQualityRecords) } : {}),
  };
}

/** What the archive writer says of each refusal of a file of the quality records. */
const QUALITY_REFUSALS: Readonly<Record<QualityWriteRefusal, string>> = {
  invalid: 'is not valid, or is twice in the document',
  unreadable: 'could not be read; fix it by hand first',
  'too-large': 'would be larger than 1 MiB',
};

/** The version cards as read, sorted by id; with none, nothing to add to the document. */
function versionsOf(extras: Extras): { versions?: VersionCard[] } {
  return extras.versions.length > 0 ? { versions: [...extras.versions].sort(compareVersionCards) } : {};
}

/** Reports each folder of frozen files whose card is not in the archive (RM-09 § 2.4). */
function checkVersionFolders(extras: Extras): void {
  const cards = new Set(extras.versions.map((card) => card.id));
  const hasCard = (id: string): boolean => cards.has(id) || Object.hasOwn(extras.entries, versionPath(id));
  for (const problem of orphanVersionFolders(Object.keys(extras.entries), hasCard)) extras.problems.push(problem);
}

/**
 * The first kept entry (`isKept`) that is the card of a version of `document`: one that was excluded,
 * which is never written over (RM-09 § 2.4). Both writers refuse naming it.
 */
export function excludedVersionEntry(document: ProjectDocument, isKept: (name: string) => boolean): string | undefined {
  return (document.versions ?? []).map(({ id }) => versionPath(id)).find(isKept);
}

/**
 * The first kept entry (`isKept`) `document` has measurements for: a file that was excluded because
 * it could not be read, which a list never replaces (RM-05 § 9.1: somebody has to fix it by hand).
 * Both writers ask before writing anything, and refuse naming it.
 */
export function excludedMeasurementEntry(document: ProjectDocument, isKept: (name: string) => boolean): string | undefined {
  return (document.measurements ?? []).map(({ id }) => measurementPath(id)).find(isKept);
}

/** `true` for a flat `<name>.scenario.json` at the root of the archive. */
function isScenarioEntry(name: string): boolean {
  return !name.includes('/') && name.endsWith(SCENARIO_SUFFIX) && name.length > SCENARIO_SUFFIX.length;
}

/** `true` for a `runs/<id>.result.json` one level deep. */
function isRunEntry(name: string): boolean {
  if (!name.startsWith(`${RUNS_DIR}/`) || !name.endsWith(RUN_SUFFIX)) return false;
  const rest = name.slice(RUNS_DIR.length + 1);
  return !rest.includes('/') && rest.length > RUN_SUFFIX.length;
}

/** The version 2 manifest of `document`, without the `engine` stamp. */
export function repositoryManifestOf(document: ProjectDocument): RepositoryManifest {
  return {
    version: 2,
    id: document.id,
    name: document.name,
    processes: processesOf(document).map((p) => ({
      slug: p.slug,
      name: p.name,
      model: { id: p.model.id, name: p.model.name, revision: p.model.revision },
      scenarioRevisions: p.scenarioRevisions,
    })),
  };
}

function manifestOf(document: ProjectDocument): Manifest {
  return {
    version: 1,
    id: document.id,
    name: document.name,
    model: { id: document.model.id, name: document.model.name, revision: document.model.revision },
    scenarioRevisions: document.scenarioRevisions,
    engine: engineVersion,
  };
}

/**
 * The version 3 manifest of `document` (RM-01 § 1.2), without the `engine` stamp; every process of
 * `processes` must already have its id. Exported so the folder writes the manifest the archive does.
 */
export function version3ManifestOf(document: ProjectDocument, processes: readonly ProcessDocument[]): Record<string, unknown> {
  return {
    version: 3,
    id: document.id,
    name: document.name,
    processes: processes.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      model: { id: p.model.id, name: p.model.name, revision: p.model.revision },
      scenarioRevisions: p.scenarioRevisions,
    })),
    ...(document.limits !== undefined ? { limits: document.limits } : {}),
  };
}

function json(value: unknown): Uint8Array {
  return strToU8(`${JSON.stringify(value, null, 2)}\n`);
}

function unreadableOnceWritten(name: string, over: 'depth' | 'values'): ProjectFormatError {
  const T = agentToolMessages('en');
  const message = over === 'depth' ? T.jsonTooDeepToWrite(name, JSON_DEPTH) : T.jsonTooManyValuesToWrite(name);
  return new ProjectFormatError('LILA-DOCUMENT', message, name, undefined, 'unreadable');
}

/** `make()`, the composing of entry `name` from `value`. A value too deep to be composed at all is refused as any deep one. */
export function composeEntry<T>(name: string, value: unknown, make: () => T): T {
  try {
    return make();
  } catch (error) {
    if (error instanceof RangeError && isDeeper(value)) throw unreadableOnceWritten(name, 'depth');
    throw error;
  }
}

/**
 * `made`, what a writer composed for the scenario, run, catalog object, measurement file or version
 * card `name`, as the next open reads it (#1440): with spaces at its end where its values need a
 * longer text, and refused where no space would do. Not for bytes read from a file: those were read.
 * Both writers ask before anything is written.
 */
export function readableEntry<T extends string | Uint8Array>(name: string, made: T): T {
  const room = roomToRead(made);
  if (typeof room !== 'number') throw unreadableOnceWritten(name, room);
  if (room === 0) return made;
  if (typeof made === 'string') return (made + ' '.repeat(room)) as T;
  const padded = new Uint8Array(made.length + room).fill(32);
  padded.set(made);
  return padded as T;
}

/** The bytes of a scenario or run that is composed anew. */
function newEntry(name: string, value: unknown): Uint8Array {
  return strToU8(readableEntry(name, composeEntry(name, value, () => `${JSON.stringify(value, null, 2)}\n`)));
}

/**
 * What every writer puts in `lila-project.json`: indented, or compact where the next open would refuse
 * that, so that members written back as found do not make the manifest grow past its bounds (#1414).
 * Refused, before anything is written, when the compact text would be refused too.
 */
export function manifestText(manifest: unknown, locale: Locale = 'en'): string {
  try {
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    if (!overBounds(text)) return text;
    const compact = `${JSON.stringify(manifest)}\n`;
    if (!overBounds(compact)) return compact;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // nested past what `JSON.stringify` takes
  }
  throw new ProjectFormatError('LILA-MANIFEST', agentToolMessages(locale).manifestNotWritable(), undefined, undefined, 'too-large');
}

/** The entries of an archive to be written; `put` refuses the names no reader would take back. */
function archiveFiles() {
  // Without a prototype: a kept entry may be called `__proto__`.
  const files = Object.create(null) as Record<string, [Uint8Array, { mtime: Date; level: 0 | 6 }]>;
  // The readers see a name decoded from UTF-8, which drops a leading U+FEFF and turns a lone surrogate
  // into U+FFFD: what they refuse of that name, a repeated one included, is never written (#933).
  const readAs = new Map<string, string>();
  const put = (name: string, bytes: Uint8Array, level: 0 | 6 = 6): void => {
    assertSafeEntryName(name);
    const read = strFromU8(strToU8(name));
    assertSafeEntryName(read);
    const other = readAs.get(read);
    if (other !== undefined && other !== name) {
      const [a, b] = [other, name].map((n) => JSON.stringify(n).replaceAll('\ufeff', '\\ufeff')); // invisible as it is
      throw new ProjectFormatError('LILA-ENTRY-PATH', `the entries ${a} and ${b} would have the same name in the archive; rename one of them. Nothing was written.`);
    }
    readAs.set(read, name);
    // Attachments are stored, not compressed (RM-01 § 1.5): they usually are already.
    files[name] = [bytes, { mtime: FIXED_MTIME, level: name.startsWith('attachments/') ? 0 : level }];
  };
  return { files, put };
}

/** A name under `attachments/`, also spelled `./attachments/x`, `attachments//x` or `attachments/.`; not a file `attachments`. */
const UNDER_ATTACHMENTS = /^(?:\.?\/)*attachments\//;

/**
 * The `.lila` `bytes`, which the caller has decoded, written again for a copy (RM-04 § 9.1): every
 * entry with its content untouched, in its order, so no file is re-serialized. Litter and folder
 * records stay behind, as in every write. `withoutAttachments` also leaves out all of
 * `attachments/` (§ 9.3). `withoutRecords` leaves out the quality records and their switch (RM-10
 * § 8.2), and counts them in `recordsLeftOut`. `without` names further entries to leave out, in any
 * spelling a folder takes for theirs. `entries`: what the copy holds.
 */
export function copyLilaEntries(
  bytes: Uint8Array,
  options: {
    readonly withoutAttachments?: boolean | undefined;
    readonly withoutRecords?: boolean | undefined;
    readonly without?: Iterable<string> | undefined;
  } = {},
): {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly entries: Readonly<Record<string, Uint8Array>>;
  readonly recordsLeftOut: number;
  /** The copied entries that do not match their CRC-32; the copy gives them a valid one (#1367). */
  readonly damaged: readonly string[];
} {
  const flagged: string[] = [];
  const source = unzip(bytes, flagged);
  const { files, put } = archiveFiles();
  const entries = Object.create(null) as Record<string, Uint8Array>;
  const without = new Set(Array.from(options.without ?? [], folderNameKey));
  let recordsLeftOut = 0;
  for (const name of Object.keys(source)) {
    // By the name the copy will be read by.
    const read = strFromU8(strToU8(name));
    if (isLitter(read) || read.endsWith('/') || (options.withoutAttachments === true && UNDER_ATTACHMENTS.test(read))) continue;
    if (options.withoutRecords === true && isUnderQuality(read)) {
      recordsLeftOut++;
      continue;
    }
    if (without.size > 0 && without.has(folderNameKey(read))) continue;
    put(name, source[name]!);
    entries[name] = source[name]!;
  }
  return { bytes: zipWithinLimits(files), entries, recordsLeftOut, damaged: flagged.filter((name) => Object.hasOwn(entries, name)).sort() };
}

/** The switch and the three folders of the quality records, as `folderNameKey` compares names. */
const QUALITY_PLACES = [QUALITY_SETTINGS_FILE, ...QUALITY_DIRS.values()].map(folderNameKey);

/** `true` for an entry that a folder would store as the switch, or as or under a folder of records. */
function isUnderQuality(name: string): boolean {
  const key = folderNameKey(name);
  return QUALITY_PLACES.some((place) => key === place || key.startsWith(`${place}/`));
}

/**
 * The canonical entry order: manifest, model, scenarios sorted by name, runs sorted by id; in a
 * version 3 archive the catalog objects next, by type and then id (RM-01 § 1.5); and last the
 * entries `preserved` keeps, attachments first and then the rest, each sorted by name. It is what
 * makes two encodings of the same document byte-identical, and it is the order `lilaEntryNames`
 * reports.
 *
 * `preserved` is what `decodeLilaArchive` returned for the archive this document came from (or
 * `null`): its entries are written back as `placeKeptEntries` places them, never dropped, and an unchanged
 * catalog object is written with the bytes it was read from. A version 3 document whose processes
 * lack an id gets fresh ones here; call `asVersion3` first to keep them stable across saves.
 */
export function encodeLila(
  document: ProjectDocument,
  preserved: LilaPreserved | null = null,
  /** Told of each kept entry written: its name in the archive and in `preserved.entries`. */
  onKept?: (name: string, source: string) => void,
): Uint8Array<ArrayBuffer> {
  assertNotSkipped(preserved);
  const valid = readProjectDocument(document);
  const deep = tooDeepScenario(processesOf(valid));
  if (deep !== undefined) throw unreadableOnceWritten(deep, 'depth');
  const { files, put } = archiveFiles();
  let slugs: string[] = [];
  /** One process's version 1 layout under `prefix` (`''` for a version 1 archive). */
  const putProcess = (prefix: string, process: Pick<ProcessDocument, 'model' | 'scenarios' | 'runs'>, movedFrom?: string): void => {
    const slug = prefix === '' ? null : prefix.slice(PROCESSES_DIR.length + 1, -1);
    const source = preserved === null ? undefined : scenarioSource(slug, preserved, { first: slugs[0], survivor: survivorOf(valid, preserved) });
    // #1147: a model that was not UTF-8 and whose text is unchanged keeps its bytes.
    const original = [`${prefix}${MODEL_FILE}`, movedFrom]
      .map((name) => (name === undefined ? undefined : preserved?.objects[name]))
      .find((bytes) => bytes !== undefined && strFromU8(bytes) === process.model.xml);
    put(`${prefix}${MODEL_FILE}`, original ?? strToU8(process.model.xml));
    for (const name of Object.keys(process.scenarios).sort()) {
      if (!isScenarioEntry(name)) {
        throw new ProjectFormatError(
          'LILA-ENTRY-PATH',
          `scenario names must be a flat "<name>${SCENARIO_SUFFIX}"; got ${JSON.stringify(name)}.`,
        );
      }
      // #1361: a scenario that was not UTF-8 and that still says the same keeps its bytes.
      const own = source === undefined ? undefined : scenarioOriginal(preserved?.objects[`${source}${name}`], process.scenarios[name]);
      put(`${prefix}${name}`, own ?? newEntry(`${prefix}${name}`, process.scenarios[name]));
    }
    for (const run of [...process.runs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const name = `${RUNS_DIR}/${run.id}${RUN_SUFFIX}`;
      if (!isRunEntry(name)) {
        throw new ProjectFormatError('LILA-ENTRY-PATH', `run ids must be flat names; got ${JSON.stringify(run.id)}.`);
      }
      // #1421: a run that was not UTF-8 and that still says the same keeps its bytes.
      const own = source === undefined ? undefined : scenarioOriginal(preserved?.objects[`${source}${name}`], run);
      put(`${prefix}${name}`, own ?? newEntry(`${prefix}${name}`, run));
    }
  };

  /** Where the first process of a version 1 archive was, once it moves to `processes/<slug>/`. */
  const unfolded = (i: number): string | undefined => (i === 0 && preserved?.slugs.length === 0 ? MODEL_FILE : undefined);
  /** #1421: a manifest that was not UTF-8 and that still says the same keeps its bytes. */
  const putManifest = (manifest: object): void =>
    put(MANIFEST_FILE, scenarioOriginal(preserved?.objects[MANIFEST_FILE], manifest, manifestValue) ?? strToU8(manifestText(manifest)));
  const version = formatVersionOf(valid);
  if (version === 1) {
    putManifest(manifestOf(valid));
    // Folded back from a repository (#725), its process was under `processes/<slug>/`.
    const survivor = preserved === null || preserved.slugs.length === 0 ? undefined : survivorOf(valid, preserved);
    putProcess('', valid, survivor === undefined ? undefined : `${PROCESSES_DIR}/${survivor}/${MODEL_FILE}`);
  } else if (version === 2) {
    putManifest({ ...repositoryManifestOf(valid), engine: engineVersion });
    slugs = processesOf(valid).map((p) => p.slug);
    for (const [i, process] of processesOf(valid).entries()) putProcess(`${PROCESSES_DIR}/${process.slug}/`, process, unfolded(i));
  } else {
    const processes = processesOf(valid).map((p) => (p.id !== undefined ? p : { ...p, id: newProcessId() }));
    slugs = processes.map((p) => p.slug);
    putManifest({ ...version3ManifestOf(valid, processes), engine: engineVersion });
    for (const [i, process] of processes.entries()) putProcess(`${PROCESSES_DIR}/${process.slug}/`, process, unfolded(i));
    for (const object of [...(valid.catalog ?? [])].sort(compareCatalogObjects)) {
      const path = catalogObjectPath(object);
      const bytes = composeEntry(path, object, () => json(canonicalCatalogObject(object)));
      put(path, sameObject(preserved?.objects[path], bytes) ?? readableEntry(path, bytes));
    }
  }

  // Maps go with the kept entries, sorted by name with them (RM-02 § 2.5 "Archive order"): an
  // untouched archive that holds maps is the same bytes as when they were kept entries.
  const own = new Map<string, Uint8Array>();
  for (const map of valid.maps ?? []) {
    const path = mapPath(map.id);
    own.set(path, mapFileBytes(map, preserved?.objects[path]));
  }
  // Measurement files too (RM-05 § 2.4).
  for (const file of valid.measurements ?? []) {
    const path = measurementPath(file.id);
    const original = preserved?.objects[path];
    const bytes = composeEntry(path, file, () => measurementFileBytes(file, original));
    if (bytes !== null) own.set(path, bytes === original ? bytes : readableEntry(path, bytes));
  }
  // And the quality records with their switch (RM-10 § 2.2).
  const refused = refusedQualityFile(valid, (entry) => preserved !== null && Object.hasOwn(preserved.entries, entry), (entry) => preserved?.objects[entry]);
  if (refused !== null) {
    const { entry, why } = refused;
    throw new ProjectFormatError('LILA-DOCUMENT', `${entry} ${QUALITY_REFUSALS[why]}. Nothing was written.`, entry, undefined, why === 'too-large' ? why : undefined);
  }
  for (const [path, value] of qualityFiles(valid)) own.set(path, qualityFileBytes(path, value, preserved?.objects[path]));
  // And the version cards (RM-09 § 2.2).
  for (const card of valid.versions ?? []) {
    const path = versionPath(card.id);
    const original = preserved?.objects[path];
    const bytes = composeEntry(path, card, () => versionCardBytes(card, original));
    own.set(path, bytes === original ? bytes : readableEntry(path, bytes));
  }
  // And the frozen files not saved yet (§ 2.5), which `readProjectDocument` checked.
  const contents = versionContentFiles(valid)!;
  for (const [path, text] of contents) own.set(path, strToU8(text));
  const tail: [string, Uint8Array][] = [...own];
  if (preserved !== null) {
    const excluded = excludedMeasurementEntry(valid, (name) => Object.hasOwn(preserved.entries, name));
    if (excluded !== undefined) {
      throw new ProjectFormatError(
        'LILA-DOCUMENT',
        `"${excluded}" could not be read and is kept as is, so the measurements of that KPI cannot be written over it. Fix or remove that file by hand first.`,
        excluded,
      );
    }
    const card = excludedVersionEntry(valid, (name) => Object.hasOwn(preserved.entries, name));
    if (card !== undefined) {
      throw new ProjectFormatError('LILA-DOCUMENT', `the version file ${card} could not be read; fix it by hand first. Nothing was written.`, card);
    }
    const written = new Set([...Object.keys(files), ...own.keys()]);
    // Not the files of a deleted version (§ 3.3), nor those the document writes itself.
    const deleted = deletedVersionFiles(valid, Object.entries(preserved.objects));
    const names = Object.keys(preserved.entries).filter((name) => !deleted.has(name) && !contents.has(name));
    const placed = placeKeptEntries(names, preserved, { version, slugs, survivor: survivorOf(valid, preserved) }, written);
    for (const [name, source] of placed) {
      tail.push([name, preserved.entries[source] as Uint8Array]);
      onKept?.(name, source);
    }
  }
  for (const [name, bytes] of tail.sort(([a], [b]) => keptOrder(a, b))) {
    put(name, bytes);
  }
  return zipWithinLimits(files);
}

/**
 * An archive must hold fewer entries than this, the manifest included (RM-04 § 10.1): the ZIP entry
 * count is 16 bits and fflate's `zipSync` writes no ZIP64, so past it the count wraps.
 */
export const ARCHIVE_ENTRIES = 65_535;

/**
 * The byte length of the archive `zipSync` writes for `entries`, each `size` being the length of its
 * data as stored or compressed (RM-04 § 10.1): per entry a 30-byte local header, the name and the
 * data, and a 46-byte central directory record with the name again; then the 22-byte end record.
 * fflate's `zipSync` writes no extra fields, comments or data descriptors.
 */
export function archiveSize(entries: readonly { readonly name: string; readonly size: number }[]): number {
  let total = 22;
  for (const { name, size } of entries) total += 76 + 2 * strToU8(name).length + size;
  return total;
}

/** The data of an entry as the archive holds it: stored at level 0, deflated otherwise. */
export function packedEntry(raw: Uint8Array, level: 0 | 6): Uint8Array {
  return level === 0 ? raw : deflateSync(raw, { level });
}

/**
 * `zipSync(files)`, byte for byte, refusing with `LILA-ARCHIVE-LIMIT` an archive at or past the
 * limits of RM-04 § 10.1 before the output is allocated. `zipSync` compresses each entry inside
 * itself, so its output could only be measured once assembled; here each entry is compressed once
 * with the same `deflateSync` call `zipSync` makes, measured (`archiveSize`), and only then laid out
 * exactly as fflate 0.8's `zipSync` lays it out: entries in key order, version 20, the UTF-8 flag
 * when a name is not ASCII, the fixed DOS time, no extra field, no comment, no data descriptor.
 */
function zipWithinLimits(files: Record<string, [Uint8Array, { mtime: Date; level: 0 | 6 }]>): Uint8Array<ArrayBuffer> {
  const names = Object.keys(files);
  if (names.length >= ARCHIVE_ENTRIES) {
    throw new ProjectFormatError(
      'LILA-ARCHIVE-LIMIT',
      `the archive would hold ${names.length} entries; a .lila must hold fewer than ${ARCHIVE_ENTRIES}. Nothing was written.`,
    );
  }
  // What every reader refuses (`checkRecords`) is never written: before compressing, by the sizes of
  // the entries, and after, because what does not compress takes a few bytes more compressed.
  const checkUnpacked = (total: number): void => {
    if (total < ARCHIVE_BYTES) return;
    throw new ProjectFormatError(
      'LILA-ARCHIVE-LIMIT',
      `the entries of the archive add up to ${total} bytes; those of a .lila must add up to fewer than ${ARCHIVE_BYTES}. Nothing was written.`,
    );
  };
  checkUnpacked(names.reduce((sum, name) => sum + files[name]![0].length, 0));
  const entries = names.map((name) => {
    const [raw, { level }] = files[name]!;
    const encodedName = strToU8(name);
    if (encodedName.length > 0xffff) {
      throw new ProjectFormatError('LILA-ENTRY-PATH', `entry name longer than 65,535 bytes: ${JSON.stringify(name.slice(0, 80))}…`);
    }
    const data = packedEntry(raw, level);
    return { name, encodedName, raw, level, data, size: data.length };
  });
  checkUnpacked(entries.reduce((sum, { raw, size }) => sum + Math.max(raw.length, size), 0));
  const total = archiveSize(entries);
  if (total >= ARCHIVE_BYTES) {
    throw new ProjectFormatError(
      'LILA-ARCHIVE-LIMIT',
      `the archive would be ${total} bytes; a .lila must be smaller than ${ARCHIVE_BYTES} bytes. Nothing was written.`,
    );
  }
  const t = FIXED_MTIME;
  const dosTime =
    ((t.getFullYear() - 1980) << 25) | ((t.getMonth() + 1) << 21) | (t.getDate() << 16) | (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  /** The fields a local header and a central record share, from "version needed" to "extra length". */
  const common = (at: number, entry: (typeof entries)[number], crc: number): void => {
    view.setUint16(at, 20, true);
    view.setUint16(at + 2, entry.encodedName.length !== entry.name.length ? 0x0800 : 0, true);
    view.setUint16(at + 4, entry.level === 0 ? 0 : 8, true);
    view.setUint32(at + 6, dosTime >>> 0, true);
    view.setUint32(at + 10, crc, true);
    view.setUint32(at + 14, entry.data.length, true);
    view.setUint32(at + 18, entry.raw.length, true);
    view.setUint16(at + 22, entry.encodedName.length, true);
  };
  const offsets: number[] = [];
  const crcs: number[] = [];
  let at = 0;
  for (const entry of entries) {
    const crc = crc32(entry.raw);
    offsets.push(at);
    crcs.push(crc);
    view.setUint32(at, 0x04034b50, true);
    common(at + 4, entry, crc);
    out.set(entry.encodedName, at + 30);
    out.set(entry.data, at + 30 + entry.encodedName.length);
    at += 30 + entry.encodedName.length + entry.data.length;
  }
  const directory = at;
  entries.forEach((entry, i) => {
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, 20, true); // version made by: 2.0, MS-DOS
    common(at + 6, entry, crcs[i]!);
    view.setUint32(at + 42, offsets[i]!, true); // comment, disk, attributes: zero
    out.set(entry.encodedName, at + 46);
    at += 46 + entry.encodedName.length;
  });
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, at - directory, true);
  view.setUint32(at + 16, directory, true);
  return out;
}

/** The process folder and the layout name of `name` (`processes/<slug>/<rest>`, `<slug>` in `slugs`), when `<rest>` is a scenario or run. */
function processEntry(name: string, slugs: readonly string[]): { readonly slug: string; readonly rest: string } | null {
  const slug = slugs.find((s) => name.startsWith(`${PROCESSES_DIR}/${s}/`));
  if (slug === undefined) return null;
  const rest = name.slice(PROCESSES_DIR.length + slug.length + 2);
  return isScenarioEntry(rest) || isRunEntry(rest) ? { slug, rest } : null;
}

/**
 * The slug, in `preserved`, of the one process a version 1 `document` holds: the slug it still
 * names (`document.process`, as a one-process repository is read), else the only listed process
 * whose model has the same id. `undefined` when neither tells.
 */
export function survivorOf(document: ProjectDocument, preserved: Pick<LilaPreserved, 'models'>): string | undefined {
  if (document.process !== undefined) return document.process.slug;
  const same = Object.entries(preserved.models ?? {}).filter(([, id]) => id === document.model.id);
  return same.length === 1 ? same[0]![0] : undefined;
}

/**
 * Where each kept entry goes, as `[target, source]` name pairs in canonical order (attachments
 * first, then by name): in the archive `encodeLila` writes and in the folder `writeProjectFolder`
 * copies to (RM-04 § 9.1), so both containers place, move and refuse identically. `names` are the
 * kept entry names as read, `from` what the source's manifest listed (`LilaPreserved`), `to` the
 * layout being written and `written` whether the document writes a name itself. Nothing is dropped:
 *
 * - An unreadable scenario or run belongs to its process and moves with it when the layout folds or
 *   unfolds (#725): from the root of a version 1 archive to `processes/<slug>/` of the first process
 *   when the project becomes a repository, and from `processes/<survivor>/` to the root when a
 *   repository goes back to one process (`survivor`, `survivorOf`; when it cannot be told, nothing
 *   moves). One whose process was deleted is refused, never dropped (see below).
 * - Any other entry stays where it is, and one the document now writes itself (a scenario fixed
 *   since) gives way to it.
 *
 * Refused, with the entry named, instead of losing or misreading anything: an unreadable entry of a
 * deleted process, a moved entry that would land on one the project writes or keeps, and an orphaned scenario, run or model under a folder
 * that is a process again, which would be read back as that process's own.
 */
export function placeKeptEntries(
  names: readonly string[],
  from: Pick<LilaPreserved, 'slugs' | 'models'>,
  to: { readonly version: 1 | 2 | 3; readonly slugs: readonly string[]; readonly survivor: string | undefined },
  writtenNames: ReadonlySet<string>,
): [string, string][] {
  const written = (name: string): boolean => writtenNames.has(name);
  const taken = new Set([...writtenNames].map(folderNameKey));
  /** #1441: scenarios and runs that could not be read and whose name the document writes itself. */
  const aside: [string, string][] = [];
  const { version, slugs, survivor } = to;
  const fromRepository = from.slugs.length > 0;
  const placed = new Map<string, string>();
  for (const name of names) {
    let target = name;
    let owned = false;
    if (!fromRepository && (isScenarioEntry(name) || isRunEntry(name))) {
      // The version 1 process is the first one of the document.
      if (version !== 1) target = `${PROCESSES_DIR}/${slugs[0]}/${name}`;
      owned = true;
    } else if (fromRepository) {
      const entry = processEntry(name, from.slugs);
      if (entry !== null && version !== 1 && slugs.includes(entry.slug)) owned = true;
      if (entry !== null && version === 1 && entry.slug === survivor) {
        target = entry.rest;
        owned = true;
      }
      // Its process was deleted: a slug never changes, so it is gone, not renamed. Refused rather
      // than dropped, or left behind where a later process could take its folder.
      const deleted = version !== 1 ? entry !== null && !slugs.includes(entry.slug) : entry !== null && survivor !== undefined && entry.slug !== survivor;
      if (deleted && entry !== null) {
        throw new ProjectFormatError(
          'LILA-ENTRY-PATH',
          `the process "${entry.slug}" is no longer in the project, but it holds ${JSON.stringify(name)}, kept as is because it could not be read; deleting the process would lose it. Fix or remove that entry by hand first.`,
        );
      }
    }
    // `owned` is a scenario or a run of a process: here, one that could not be read. The saved one
    // takes the name (also in another letter case) and these bytes go under a free one below.
    if (owned && taken.has(folderNameKey(target))) {
      aside.push([target, name]);
      continue;
    }
    const moved = target !== name;
    const other = placed.get(target);
    if ((moved && written(target)) || other !== undefined) {
      throw new ProjectFormatError(
        'LILA-ENTRY-PATH',
        `the entry ${JSON.stringify(moved ? name : other)}, kept as is because it could not be read, moves with its process to ${JSON.stringify(target)}, which the project already holds; fix or remove one of them by hand.`,
      );
    }
    if (!owned) {
      // Not this process's own: in a version 2 archive, one under a listed process's folder that
      // looks like the layout would be read back as that process's model, scenario or run.
      const slash = target.startsWith(`${PROCESSES_DIR}/`) ? target.indexOf('/', PROCESSES_DIR.length + 1) : -1;
      const folder = slash > 0 ? target.slice(PROCESSES_DIR.length + 1, slash) : '';
      const rest = target.slice(slash + 1);
      const layout = rest === MODEL_FILE || isScenarioEntry(rest) || isRunEntry(rest);
      if ((version !== 1 && slugs.includes(folder) && layout) || written(target)) {
        throw new ProjectFormatError(
          'LILA-ENTRY-PATH',
          `${JSON.stringify(target)} is kept as is from a process that is no longer listed, and the project now writes a process there that would read it as its own. Choose another slug, or remove the entry by hand.`,
        );
      }
    }
    // Another kept entry that the document writes itself.
    if (written(target)) continue;
    placed.set(target, name);
  }
  for (const target of placed.keys()) taken.add(folderNameKey(target));
  const candidates = new Map<string, Generator<string, never>>();
  for (const [target, name] of aside) {
    const key = folderNameKey(target);
    let free = candidates.get(key);
    if (free === undefined) candidates.set(key, (free = asideNames(target)));
    let next = free.next().value;
    while (taken.has(folderNameKey(next))) next = free.next().value;
    taken.add(folderNameKey(next));
    placed.set(next, name);
  }
  return [...placed].sort(([a], [b]) => keptOrder(a, b));
}

/**
 * The names (#1441) that keep the bytes of the scenario or run file `name`, which could not be read,
 * once a save needs `name`: `as-is.unreadable.scenario.json`, `as-is.unreadable-2.scenario.json`…
 * The stem is cut so that a long one still fits in a folder. Endless: take the first one free.
 */
export function* asideNames(name: string): Generator<string, never> {
  const suffix = name.endsWith(SCENARIO_SUFFIX) ? SCENARIO_SUFFIX : RUN_SUFFIX;
  const folder = name.slice(0, name.lastIndexOf('/') + 1);
  const base = name.slice(folder.length, -suffix.length).replace(/(\.unreadable(-\d+)?)+$/, ''); // a kept one is not marked twice
  for (let n = 1; ; n++) {
    const tail = `.unreadable${n > 1 ? `-${n}` : ''}${suffix}`;
    let stem = '';
    let room = MAX_SEGMENT_BYTES - tail.length;
    for (const char of base) {
      room -= strToU8(char).length;
      if (room < 0) break;
      stem += char;
    }
    yield `${folder}${stem}${tail}`;
  }
}

/** The order of the entries after the document's own (RM-01 § 1.5): attachments first, then by name. */
function keptOrder(a: string, b: string): number {
  const aa = a.startsWith('attachments/') ? 0 : 1;
  const bb = b.startsWith('attachments/') ? 0 : 1;
  return aa !== bb ? aa - bb : a < b ? -1 : a > b ? 1 : 0;
}

/**
 * `original` when it is the same object as `canonical` (the canonical bytes of the object now),
 * however it was formatted: an object nobody changed keeps the bytes it was read with.
 */
function sameObject(original: Uint8Array | undefined, canonical: Uint8Array): Uint8Array | undefined {
  if (original === undefined) return undefined;
  return sameCatalogObject(strFromU8(original), JSON.parse(strFromU8(canonical)) as CatalogObject) ? original : undefined;
}

/**
 * `true` when `original`, the bytes a catalog object was read from, holds the same object as
 * `object`, however it was formatted: an object nobody changed is written with those bytes
 * (RM-04 § 9.1, "Original bytes travel with a copy"). The predicate `encodeLila` uses.
 */
export function sameCatalogObjectBytes(original: Uint8Array, object: CatalogObject): boolean {
  return sameObject(original, json(canonicalCatalogObject(object))) !== undefined;
}

/**
 * The path a folder writer builds for entry `name`: its empty and `.` segments collapsed, as
 * `path.join` collapses them (`maps//x.json` and `./maps/x.json` are both `maps/x.json`).
 */
export function folderEntryPath(name: string): string {
  return name
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/');
}

/**
 * The key under which a case-insensitive file system may store `name` (RM-04 § 9.1): its folder
 * path (`folderEntryPath`) after `normalize('NFC')`, then lower, upper and lower case, then
 * `normalize('NFC')` again. The round trip through upper case folds what macOS APFS folds and plain
 * lower case does not (`ß`/`ss`, `ſ`/`s`, `ς`/`σ`, `ﬁ`/`fi`); it also folds dotless `ı` into `i`,
 * which APFS keeps apart: a harmless refusal of a pair that would have fitted.
 */
export function folderNameKey(name: string): string {
  return folderEntryPath(name).normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
}

/** Bytes of the longest suffix the folder writer adds to a file while it commits: `.prev-<pid of up to 7 digits>-<uuid>`. */
export const TEMP_SUFFIX_BYTES = 50;
/** Longest segment of a path, in UTF-8 bytes; the same on every platform (RM-04 § 9.1). */
export const SEGMENT_BYTES = 255;
/** Longest last segment of a name a copy into a folder writes: it must also fit with the writer's suffix. */
export const MAX_SEGMENT_BYTES = SEGMENT_BYTES - TEMP_SUFFIX_BYTES;

/**
 * The first pair of names that would be the same file, or a file and a folder, on a
 * case-insensitive or normalisation-insensitive file system (RM-04 § 9.1, "Names that collide in a
 * folder"): whole paths compared by `folderNameKey`, and every folder of a path against the other
 * names (`maps/a` and `maps/A/b.json`). `names` come in the canonical order of RM-04 § 2.7
 * (manifest, processes, catalog objects, attachments, the other kept entries), as a writer lists
 * them; the pair is `[earlier, later]` in that order, as found. `null` when no two names collide.
 */
export function folderNameClash(names: Iterable<string>): readonly [string, string] | null {
  const list = [...names];
  // Each key ends in `/`, so whatever a path holds, or is, starts with its key; sorted, those follow
  // it in one run. No folder of a path is ever built: the cost stays that of the names (#1079).
  const keys = list.map((name) => `${folderNameKey(name)}/`);
  const order = keys.map((_, i) => i).sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));
  /** The keys the current one starts with, each with the earliest name of it and of those before. */
  const above: { readonly key: string; readonly first: number }[] = [];
  /** The first name that clashes with an earlier one. */
  let later = Infinity;
  for (const i of order) {
    const key = keys[i]!;
    while (above.length > 0 && !key.startsWith(above.at(-1)!.key)) above.pop();
    const top = above.at(-1);
    if (top !== undefined) later = Math.min(later, Math.max(top.first, i));
    above.push({ key, first: Math.min(i, top?.first ?? i) });
  }
  if (later === Infinity) return null;
  // The names before it do not clash, so those it clashes with are one file of its own path, the
  // names inside it, or one file on its way, never two kinds: the earliest is the one to name.
  const key = keys[later]!;
  const earlier = keys.findIndex((other) => other.startsWith(key) || key.startsWith(other));
  return [list[earlier]!, list[later]!];
}

/** Entry names of a `.lila`, in the order the archive stores them. */
export function lilaEntryNames(bytes: Uint8Array): readonly string[] {
  return Object.keys(unzip(bytes));
}

/**
 * `damaged` collects the entries that do not match their CRC-32; the caller decides what that means.
 * With `skipped`, the attachment entries are listed there by name and size instead of read. `unclear`
 * collects the entries whose two headers disagree on how their name is encoded.
 */
function unzip(bytes: Uint8Array, damaged: string[] = [], skipped?: Map<string, number>, unclear: string[] = []): Record<string, Uint8Array> {
  try {
    return readZip(
      bytes,
      (name) => {
        // Litter and folder records are never read into the project, damaged or not.
        if (!isLitter(name) && !name.endsWith('/')) damaged.push(name);
      },
      (name, size) => {
        if (skipped === undefined || !isAttachmentEntry(name)) return false;
        skipped.set(name, size);
        return true;
      },
      (name) => {
        if (!isLitter(name) && !name.endsWith('/')) unclear.push(name);
      },
    );
  } catch (error) {
    if (error instanceof ProjectFormatError) throw error;
    throw new ProjectFormatError('LILA-ZIP', `the file is not a readable .lila archive: ${(error as Error).message}`);
  }
}

function readManifest(raw: Uint8Array, problems: ProjectProblem[]): Manifest | null {
  let parsed: unknown;
  try {
    parsed = parseProjectJson(strFromU8(raw));
  } catch (error) {
    problems.push({ file: MANIFEST_FILE, message: (error as Error).message });
    return null;
  }
  if (
    !isPlainObject(parsed) ||
    typeof parsed.id !== 'string' ||
    typeof parsed.name !== 'string' ||
    !isPlainObject(parsed.model) ||
    typeof parsed.model.id !== 'string' ||
    typeof parsed.model.name !== 'string' ||
    !isRevision(parsed.model.revision)
  ) {
    throw new ProjectFormatError('LILA-MANIFEST', `"${MANIFEST_FILE}" does not describe a Lila project.`);
  }
  if (parsed.version !== 1) {
    throw new ProjectFormatError(
      'LILA-MANIFEST',
      `"${MANIFEST_FILE}" declares version ${JSON.stringify(parsed.version)}; this reader understands versions 1, 2 and 3.`,
    );
  }
  const revisions = isPlainObject(parsed.scenarioRevisions) ? parsed.scenarioRevisions : {};
  return {
    version: 1,
    id: parsed.id,
    name: parsed.name,
    model: { id: parsed.model.id, name: parsed.model.name, revision: parsed.model.revision },
    scenarioRevisions: Object.fromEntries(Object.entries(revisions).filter(([, v]) => isRevision(v))) as Record<string, number>,
  };
}

/**
 * A process as the project's `model.bpmn` (#699). Up to 1.0.0-beta.23, «Save As» of a loose
 * diagram wrote the diagram as `model.bpmn` but kept the loose file's name in the manifest
 * (`"model": {"name": "ventas.bpmn"}`) and in the scenarios' `model`, so once reopened every run
 * stopped with «the scenario points at ventas.bpmn, but the active model is model.bpmn» (#613
 * fixed new saves). An archive's model is always its `model.bpmn` (that is the XML read), so the
 * process is named `model.bpmn` whatever the manifest says. When the manifest names a file the
 * archive does not hold, that name can only mean the `model.bpmn` beside it, so the scenarios whose
 * `model` is exactly that name are retargeted too, as `procesoDelProyecto` does on «Save As» in the
 * web app. A scenario naming anything else, or naming an entry the archive does hold (which is
 * outside the layout, and kept as is), is left alone, so a genuinely different model is still refused
 * when it runs, on this open and every later one. Revisions are not bumped: the scenarios describe
 * the same model as before.
 */
function projectModelOf<T extends { readonly model: { readonly name: string }; readonly scenarios: Readonly<Record<string, ScenarioDocument>> }>(
  process: T,
  isEntry: (name: string) => boolean,
): T {
  const named = process.model.name;
  if (named === MODEL_FILE) return process;
  const scenarios = isEntry(named)
    ? process.scenarios
    : Object.fromEntries(
        Object.entries(process.scenarios).map(([name, scenario]) => [name, scenario.model === named ? { ...scenario, model: MODEL_FILE } : scenario]),
      );
  return { ...process, model: { ...process.model, name: MODEL_FILE }, scenarios };
}

/** What `decodeLilaArchive` returns: the document, and the entries kept beside it. */
export interface DecodedLila {
  readonly document: ProjectDocument;
  readonly preserved: LilaPreserved;
}

/**
 * Reads a `.lila`. Tolerant in exactly the same places as the folder reader: a broken scenario or
 * run is excluded and explained in `problems`, while a missing manifest or a missing `model.bpmn`
 * is fatal — without them there is no project and nothing to model. The document only: use
 * `decodeLilaArchive` to keep the entries it could not use.
 */
export function decodeLila(bytes: Uint8Array): ProjectDocument {
  return decodeLilaArchive(bytes).document;
}

/**
 * `decodeLila`, plus what the archive held besides the document (`LilaPreserved`): the entries
 * outside the layout and the scenarios and runs that could not be read, for the next `encodeLila`
 * to write back (#725). Versions 1, 2 and 3; anything above is refused with `LILA-MANIFEST`.
 *
 * `attachments: 'skip'` is for a reader that never writes (RM-04 § 5.1): the attachment entries are
 * neither copied nor inflated but listed in `preserved.skipped`, after the same refusals of the
 * directory as a full read. What needs their content (inflated size, CRC-32) is not checked.
 */
export function decodeLilaArchive(bytes: Uint8Array, options: { readonly attachments?: 'read' | 'skip' } = {}): DecodedLila {
  const damaged: string[] = [];
  const listed = options.attachments === 'skip' ? new Map<string, number>() : undefined;
  const unclear: string[] = [];
  const entries = unzip(bytes, damaged, listed, unclear);
  const skipped = listed && [...listed].map(([file, size]) => ({ file, size })).sort((a, b) => (a.file < b.file ? -1 : 1));
  const excluded = new Set<string>();
  const nameProblems = unclear.sort().map((file) => ({
    file,
    message: 'only one of the two headers of this entry marks its name as UTF-8, so the name may be wrong; read as the directory of the archive says.',
  }));
  if (damaged.length === 0) return withProblemsFirst(nameProblems, decodeEntries(entries, excluded, skipped));
  // A damaged entry is never read as good (#951). An attachment is kept and reported (RM-04 § 10.1,
  // V4); any other one is accepted only if the decoder excluded it anyway, so the rest of the
  // project opens. Otherwise the archive is refused by the name of that entry.
  const [first] = damaged.filter((name) => !isAttachmentEntry(name)).sort();
  let read: DecodedLila;
  try {
    read = decodeEntries(entries, excluded, skipped);
  } catch (error) {
    throw first === undefined ? error : checksumRefusal(first);
  }
  const taken = damaged.filter((name) => !isAttachmentEntry(name) && !excluded.has(name)).sort();
  if (taken[0] !== undefined) throw checksumRefusal(taken[0]);
  const problems = damaged.sort().map((file) => ({
    file,
    message: isAttachmentEntry(file)
      ? 'does not match its checksum: the attachment is damaged; kept as is.'
      : 'does not match its checksum: the file is damaged; not loaded, kept as is.',
  }));
  return withProblemsFirst([...problems, ...nameProblems], read);
}

function withProblemsFirst(problems: readonly ProjectProblem[], read: DecodedLila): DecodedLila {
  if (problems.length === 0) return read;
  return { ...read, document: { ...read.document, problems: [...problems, ...(read.document.problems ?? [])] } };
}

function checksumRefusal(entry: string): ProjectFormatError {
  return new ProjectFormatError(
    'LILA-ARCHIVE-DAMAGED',
    `the .lila archive is damaged: ${JSON.stringify(entry)} does not match its checksum. Nothing was changed. Open a backup or a recovery copy, or ask for the file again. To rescue the other files: unzip a copy, remove from the folder that file and any other that unzip reports as damaged, and open the folder as a project (if it does not open, try each folder inside "processes").`,
    undefined,
    entry,
  );
}

function decodeEntries(entries: Record<string, Uint8Array>, excluded: Set<string>, skipped?: readonly AttachmentEntry[]): DecodedLila {
  for (const name of Object.keys(entries)) assertSafeEntryName(name);

  const manifestRaw = entries[MANIFEST_FILE];
  if (manifestRaw === undefined) {
    throw new ProjectFormatError('LILA-NO-MANIFEST', `the archive has no "${MANIFEST_FILE}": it is not a .lila project.`);
  }
  // A repository has no `model.bpmn` at the root, so the version has to be known before the
  // version 1 checks below run. Anything that is not a version 2 or 3 manifest takes the version
  // 1 path untouched, errors included.
  const peeked = peekManifest(manifestRaw);
  if (isPlainObject(peeked) && (peeked.version === 2 || peeked.version === 3)) return decodeRepository(peeked, entries, excluded, skipped);
  // A newer version says so, instead of being blamed for a missing root `model.bpmn` its layout
  // never promised.
  if (isPlainObject(peeked) && typeof peeked.version === 'number' && peeked.version > 3) {
    throw new ProjectFormatError(
      'LILA-MANIFEST',
      `"${MANIFEST_FILE}" declares version ${peeked.version}; this reader understands versions 1, 2 and 3.`,
    );
  }
  const modelRaw = entries[MODEL_FILE];
  if (modelRaw === undefined) {
    throw new ProjectFormatError('LILA-NO-MODEL', `the archive has no "${MODEL_FILE}".`);
  }

  const extras = { ...newExtras(), excluded, skipped, version3: skipped !== undefined && skipped.length > 0 };
  const problems = extras.problems;
  const manifest = readManifest(manifestRaw, problems);
  if (manifest === null) {
    throw new ProjectFormatError('LILA-MANIFEST', `"${MANIFEST_FILE}" could not be parsed.`);
  }

  const scenarios: Record<string, ScenarioDocument> = {};
  const runs: StoredRun[] = [];
  for (const name of Object.keys(entries).sort()) {
    if (name === MANIFEST_FILE || name === MODEL_FILE) continue;
    const raw = entries[name] as Uint8Array;
    if (name.endsWith('/')) {
      checkFolderRecord(name, raw, problems);
      continue;
    }
    if (isScenarioEntry(name)) {
      try {
        scenarios[name] = readScenarioEntry(raw);
        noteEncoding(name, raw, extras);
      } catch (error) {
        keepUnreadable(name, raw, error, extras);
      }
      continue;
    }
    if (isRunEntry(name)) {
      try {
        runs.push(readRunEntry(raw));
        noteEncoding(name, raw, extras);
      } catch (error) {
        keepUnreadable(name, raw, error, extras);
      }
      continue;
    }
    readOtherEntry(name, raw, extras);
  }
  noteEncoding(MANIFEST_FILE, manifestRaw, extras);
  const catalog = finishCatalog(extras);
  checkVersionFolders(extras);
  checkAttachments(extras, catalog);

  const process = projectModelOf(
    { model: { id: manifest.model.id, name: manifest.model.name, xml: modelText(MODEL_FILE, modelRaw, extras), revision: manifest.model.revision }, scenarios },
    (name) => Object.hasOwn(entries, name),
  );
  const document: ProjectDocument = {
    version: 1,
    id: manifest.id,
    name: manifest.name,
    model: process.model,
    scenarios: process.scenarios,
    scenarioRevisions: manifest.scenarioRevisions,
    runs,
    // Only when there is something to say: an empty `problems` would make an untouched
    // encode/decode round-trip stop being an identity.
    ...(problems.length > 0 ? { problems } : {}),
  };
  // A catalog object or a reserved name in a version 1 archive (added by hand or by another tool)
  // is loaded, and makes the document version 3 (RM-01 § 1.3): its next save writes it as one.
  const read = extras.version3 ? asVersion3({ ...document, catalog, ...mapsOf(extras), ...measurementsOf(extras), ...versionsOf(extras), ...qualityOf(extras) }) : document;
  return { document: readProjectDocument(read), preserved: preservedOf(extras) };
}

/**
 * The project id of a `.lila` and the entries it keeps beside its document (`LilaPreserved`), without
 * decoding the document: every entry is inflated, to refuse a damaged archive as
 * `decodeLilaArchive` does (#845), and the scenarios and runs are read only to tell the unreadable
 * ones (#725), so a writer can carry them through (`writeLilaFile`) without building the document again. Throws a
 * `ProjectFormatError` where `decodeLilaArchive` would on the container and the manifest.
 */
export function readLilaPreserved(bytes: Uint8Array): {
  readonly id: string;
  readonly preserved: LilaPreserved;
  /** The entries that do not match their CRC-32: what they say is not to be trusted. */
  readonly damaged: readonly string[];
  /** Every entry as read, and the processes the manifest lists (none in version 1), with its `limits` (#1392). */
  readonly files: Readonly<Record<string, Uint8Array>>;
  readonly manifest: Record<string, unknown>;
  readonly processes: readonly ProcessManifest[];
} {
  const damaged: string[] = [];
  const entries = unzip(bytes, damaged);
  // Only then is the document built: to refuse exactly what `decodeLilaArchive` refuses (#951).
  if (damaged.some((name) => !isAttachmentEntry(name))) decodeLilaArchive(bytes);
  for (const name of Object.keys(entries)) assertSafeEntryName(name);
  const manifestRaw = entries[MANIFEST_FILE];
  if (manifestRaw === undefined) {
    throw new ProjectFormatError('LILA-NO-MANIFEST', `the archive has no "${MANIFEST_FILE}": it is not a .lila project.`);
  }
  const parsed = peekManifest(manifestRaw);
  if (!isPlainObject(parsed) || typeof parsed.id !== 'string') {
    throw new ProjectFormatError('LILA-MANIFEST', `"${MANIFEST_FILE}" does not describe a Lila project.`);
  }
  if (typeof parsed.version === 'number' && parsed.version > 3) {
    throw new ProjectFormatError(
      'LILA-MANIFEST',
      `"${MANIFEST_FILE}" declares version ${parsed.version}; this reader understands versions 1, 2 and 3.`,
    );
  }
  const repository = parsed.version === 2 || parsed.version === 3;
  const manifests = repository ? readRepositoryManifest(parsed) : [];
  const slugs = manifests.map((m) => m.slug);
  /** What `name` is in the layout: the part after its process folder, or `null` outside the layout. */
  const inLayout = (name: string): string | null => {
    if (!repository) return name;
    const slug = slugs.find((s) => name.startsWith(`${PROCESSES_DIR}/${s}/`));
    return slug === undefined ? null : name.slice(PROCESSES_DIR.length + slug.length + 2);
  };
  const skipped = (name: string): boolean => name === MANIFEST_FILE || name.endsWith('/') || inLayout(name) === MODEL_FILE;
  const extras = newExtras(manifests);
  if (!isUtf8(manifestRaw)) extras.objects[MANIFEST_FILE] = manifestRaw;
  for (const name of Object.keys(entries)) {
    // #1147: the writer keeps the bytes of an unchanged model that is not UTF-8.
    if (inLayout(name) === MODEL_FILE && !isUtf8(entries[name]!)) extras.objects[name] = entries[name]!;
  }
  for (const name of Object.keys(entries).filter((n) => !skipped(n)).sort()) {
    const raw = entries[name] as Uint8Array;
    const rest = inLayout(name);
    if (rest !== null && (isScenarioEntry(rest) || isRunEntry(rest))) {
      try {
        if (isScenarioEntry(rest)) {
          readScenarioEntry(raw);
          if (!isUtf8(raw)) extras.objects[name] = raw; // #1361, as a model's
        } else {
          readRunEntry(raw);
          if (!isUtf8(raw)) extras.objects[name] = raw; // #1421
        }
      } catch (error) {
        keepUnreadable(name, raw, error, extras);
      }
      continue;
    }
    readOtherEntry(name, raw, extras);
  }
  return { id: parsed.id, preserved: preservedOf(extras), damaged, files: entries, manifest: parsed, processes: manifests };
}

/**
 * The format version the manifest of `bytes` declares when this build cannot read it — a number
 * other than 1, 2 and 3, as the folder writer judges it — or `null`. Read from the manifest alone,
 * whatever else is wrong with the archive: a newer format may lay the rest out in ways this reader
 * refuses first (#1056). `null` too when the manifest itself cannot be read.
 */
export function unsupportedLilaVersion(bytes: Uint8Array): number | null {
  for (const raw of readZipEntry(bytes, MANIFEST_FILE)) {
    let parsed: unknown;
    try {
      parsed = peekManifest(raw);
    } catch {
      continue; // over the JSON bounds (#1080): no version is read from it, as from no other reader
    }
    if (isPlainObject(parsed) && typeof parsed.version === 'number' && ![1, 2, 3].includes(parsed.version)) return parsed.version;
  }
  return null;
}

function peekManifest(raw: Uint8Array): unknown {
  try {
    return parseProjectJson(strFromU8(raw));
  } catch (error) {
    // Refused here, or a repository would be blamed for a missing root `model.bpmn` (#1080).
    if (error instanceof JsonBoundsError) throw new ProjectFormatError('LILA-MANIFEST', `"${MANIFEST_FILE}": ${error.message}`);
    return undefined;
  }
}

/**
 * The `processes` of a parsed version 2 or 3 manifest, or a `LILA-MANIFEST` saying why not: at
 * least one, each with a valid slug (`isProcessSlug`), a name and a model, and no slug twice. In a
 * version 3 manifest (`parsed.version === 3`) each also needs its process id, unique (RM-01 § 1.2).
 */
export function readRepositoryManifest(parsed: Record<string, unknown>): ProcessManifest[] {
  const bad = (why: string): never => {
    throw new ProjectFormatError('LILA-MANIFEST', `"${MANIFEST_FILE}" does not describe a Lila repository: ${why}`);
  };
  const version3 = parsed.version === 3;
  if (typeof parsed.id !== 'string' || typeof parsed.name !== 'string') bad('"id" and "name" must be text.');
  if (!Array.isArray(parsed.processes) || parsed.processes.length === 0) bad('"processes" must list at least one process.');
  const seen = new Set<string>();
  const ids = new Set<string>();
  return (parsed.processes as unknown[]).map((entry) => {
    if (
      !isPlainObject(entry) ||
      !isProcessSlug(entry.slug) ||
      typeof entry.name !== 'string' ||
      !isPlainObject(entry.model) ||
      typeof entry.model.id !== 'string' ||
      typeof entry.model.name !== 'string' ||
      !isRevision(entry.model.revision)
    ) {
      return bad('a process needs a slug (a-z, 0-9, -), a name and a model.');
    }
    if (seen.has(entry.slug)) bad(`the slug ${JSON.stringify(entry.slug)} is repeated.`);
    seen.add(entry.slug);
    if (version3) {
      if (!isCatalogId(entry.id)) bad(`the process ${JSON.stringify(entry.slug)} needs an "id" (a-z, 0-9, -).`);
      if (ids.has(entry.id as string)) bad(`the process id ${JSON.stringify(entry.id)} is repeated.`);
      ids.add(entry.id as string);
    }
    const revisions = isPlainObject(entry.scenarioRevisions) ? entry.scenarioRevisions : {};
    return {
      ...(version3 ? { id: entry.id as string } : {}),
      slug: entry.slug,
      name: entry.name,
      model: { id: entry.model.id, name: entry.model.name, revision: entry.model.revision },
      scenarioRevisions: Object.fromEntries(Object.entries(revisions).filter(([, v]) => isRevision(v))) as Record<string, number>,
    };
  });
}

/**
 * Reports what is wrong with a version 3 manifest's `limits` (RM-01 § 1.2). Nothing is refused or
 * fixed: the defaults apply where a value is invalid, and the value is written back as found.
 * Exported for the folder reader (`projectIO.ts`).
 */
export function checkLimits(limits: unknown, problems: ProjectProblem[]): void {
  if (!isPlainObject(limits)) {
    problems.push({ file: MANIFEST_FILE, message: '"limits" is not an object; the default limits apply.' });
    return;
  }
  for (const member of ['attachmentBytes', 'repositoryBytes']) {
    const value = limits[member];
    if (value === undefined) continue;
    if (!isLimit(value)) {
      problems.push({
        file: MANIFEST_FILE,
        message: `"limits.${member}" must be a positive integer no larger than ${MAX_LIMIT}; the default applies.`,
      });
    }
  }
}

/**
 * Reads a version 2 or 3 archive (ADR-029, RM-01 § 1): each listed process from its
 * `processes/<slug>/` folder, with exactly the tolerance of the version 1 reader — a missing
 * `model.bpmn` is fatal, a broken scenario or run is excluded, explained and kept — plus the catalog
 * objects, and every other entry kept (`readOtherEntry`).
 */
function decodeRepository(
  parsed: Record<string, unknown>,
  entries: Record<string, Uint8Array>,
  excluded: Set<string>,
  skipped?: readonly AttachmentEntry[],
): DecodedLila {
  const manifests = readRepositoryManifest(parsed);
  const extras = { ...newExtras(manifests), excluded, skipped, version3: skipped !== undefined && skipped.length > 0 };
  const problems = extras.problems;
  const byPrefix = new Map(manifests.map((m) => [`${PROCESSES_DIR}/${m.slug}/`, {
    manifest: m,
    scenarios: {} as Record<string, ScenarioDocument>,
    runs: [] as StoredRun[],
  }]));
  for (const [prefix] of byPrefix) {
    if (entries[`${prefix}${MODEL_FILE}`] === undefined) {
      throw new ProjectFormatError('LILA-NO-MODEL', `the archive has no "${prefix}${MODEL_FILE}".`);
    }
  }
  const version3 = parsed.version === 3;
  if (version3 && parsed.limits !== undefined) checkLimits(parsed.limits, problems);

  for (const name of Object.keys(entries).sort()) {
    if (name === MANIFEST_FILE) continue;
    const raw = entries[name] as Uint8Array;
    if (name.endsWith('/')) {
      checkFolderRecord(name, raw, problems);
      continue;
    }
    const slash = name.indexOf('/', PROCESSES_DIR.length + 1);
    const target = name.startsWith(`${PROCESSES_DIR}/`) && slash > 0 ? byPrefix.get(name.slice(0, slash + 1)) : undefined;
    const rest = target === undefined ? '' : name.slice(slash + 1);
    if (target !== undefined && rest === MODEL_FILE) continue;
    if (target !== undefined && isScenarioEntry(rest)) {
      try {
        target.scenarios[rest] = readScenarioEntry(raw);
        noteEncoding(name, raw, extras);
      } catch (error) {
        keepUnreadable(name, raw, error, extras);
      }
      continue;
    }
    if (target !== undefined && isRunEntry(rest)) {
      try {
        target.runs.push(readRunEntry(raw));
        noteEncoding(name, raw, extras);
      } catch (error) {
        keepUnreadable(name, raw, error, extras);
      }
      continue;
    }
    readOtherEntry(name, raw, extras);
  }
  noteEncoding(MANIFEST_FILE, entries[MANIFEST_FILE] as Uint8Array, extras);
  const catalog = finishCatalog(extras);
  checkVersionFolders(extras);
  checkAttachments(extras, catalog);

  const processes: ProcessDocument[] = [...byPrefix].map(([prefix, { manifest, scenarios, runs }]) => projectModelOf({
    ...(manifest.id !== undefined ? { id: manifest.id } : {}),
    slug: manifest.slug,
    name: manifest.name,
    model: { ...manifest.model, xml: modelText(`${prefix}${MODEL_FILE}`, entries[`${prefix}${MODEL_FILE}`] as Uint8Array, extras) },
    scenarios,
    scenarioRevisions: manifest.scenarioRevisions,
    runs,
  }, (name) => Object.hasOwn(entries, `${prefix}${name}`)));
  const first = processes[0] as ProcessDocument;
  const base: ProjectDocument = {
    version: 1,
    id: parsed.id as string,
    name: parsed.name as string,
    model: first.model,
    scenarios: first.scenarios,
    scenarioRevisions: first.scenarioRevisions,
    runs: first.runs,
    ...(version3 ? { formatVersion: 3 as const, catalog, ...mapsOf(extras), ...measurementsOf(extras), ...versionsOf(extras), ...qualityOf(extras) } : {}),
    ...(version3 && parsed.limits !== undefined ? { limits: parsed.limits } : {}),
    ...(problems.length > 0 ? { problems } : {}),
  };
  const read = withProcesses(base, processes, { repository: true });
  // A version 2 archive with a catalog object or a reserved name becomes version 3 (RM-01 § 1.3).
  const document = !version3 && extras.version3 ? asVersion3({ ...read, catalog, ...mapsOf(extras), ...measurementsOf(extras), ...versionsOf(extras), ...qualityOf(extras) }) : read;
  return { document: readProjectDocument(document), preserved: preservedOf(extras) };
}
