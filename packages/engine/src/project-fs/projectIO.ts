/**
 * Lectura/escritura de la carpeta de proyecto (OP-08, ADR-018). Puro: solo `node:fs/promises` y
 * `node:path` (más `crypto`/`process`, globales de Node — sin `import`), para poder probarlo con
 * `mkdtemp` y carpetas reales sin levantar Electron.
 *
 * Moved from `apps/desktop/src/` into the engine (`@lila-modeler/engine/project-fs`, #466) so the
 * CLI, the MCP server and the desktop share one disk implementation. Nothing here decides whether a
 * path may be touched: in the desktop, `main.ts` validates `dir` against the authorized folder and
 * the scenario/run names against `resolveWithin` (see `bridge.ts`) before calling; the CLI and MCP
 * act on the paths their user passed, like every other file they read or write.
 *
 * Disposición de carpeta (decisión del coordinador, no se reabre):
 * - `model.bpmn`: el XML tal cual.
 * - `<nombre>.scenario.json`: el `ScenarioDocument` crudo, uno por escenario, `extends` literal
 *   (nunca se resuelve ni se reescribe aquí — se pasa a través sin tocarlo).
 * - `lila-project.json`: `{ version: 1, id, name, model: { id, name, revision }, scenarioRevisions }`.
 * - `runs/<runId>.result.json`: el `StoredRun` completo.
 *
 * Repositorio (ADR-029, #498): con más de un proceso, `lila-project.json` pasa a `version: 2` con
 * la lista de procesos y cada proceso guarda exactamente la disposición de arriba (sin manifiesto
 * propio) en `processes/<slug>/`. Con un solo proceso se sigue escribiendo la versión 1 tal cual.
 *
 * Version 3 (RM-01 § 1, ADR-032, #671) is the version 2 layout plus a process id per process in the
 * manifest and one file per catalog object, `catalog/<type>/<id>.json`. It is written when the
 * document is version 3 (`formatVersionOf`); a version 1 folder moves to `processes/<slug>/` in the
 * same all-or-nothing commit as version 2. Files of the folder outside the layout are never read,
 * rewritten or deleted (RM-01 § 1.4).
 *
 * Maps (RM-02) are `maps/<id>.json`, one level deep, read and written like catalog objects: a valid
 * one is loaded and its bytes travel in `FolderKept.objects`; an excluded one is explained and
 * stays a kept entry, untouched. KPI measurements (RM-05) and the quality records with their switch
 * (RM-10) are read and written the same way, under `records/`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { createWriteStream, type BigIntStats, type Dirent, lstatSync } from 'node:fs';
import { access, constants, copyFile, link, lstat, mkdir, open, rmdir, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import type { FileHandle } from 'node:fs/promises';
import { errorCode, LOCK_STALE_MS, withLilaLock, type LockHeld } from './lock.js';
import {
  ARCHIVE_BYTES,
  ARCHIVE_ENTRIES,
  asideNames,
  asVersion3,
  AttachmentError,
  attachmentIndex,
  attachmentOf,
  catalogObjectPath,
  catalogFieldProblems,
  catalogObjectProblem,
  catalogObjectText,
  catalogTextOf,
  checkLimits,
  compareCatalogObjects,
  compareMeasurementFiles,
  compareVersionCards,
  folderEntryPath,
  folderNameClash,
  folderNameKey,
  formatVersionOf,
  isAttachmentEntry,
  isCatalogType,
  isLitter,
  isMapDocument,
  isMeasurementFile,
  isQualityEntry,
  measurementFileBytes,
  measurementPath,
  MEASUREMENTS_DIR,
  newProcessId,
  placeKeptEntries,
  processesOf,
  processSlug,
  ProjectFormatError,
  compareQualityRecords,
  qualityFileBytes,
  qualityFiles,
  QUALITY_DIRS,
  QUALITY_FILE_BYTES,
  QUALITY_FILE_TOO_LARGE,
  QUALITY_SETTINGS_FILE,
  pruneAttachments,
  readCatalogObject,
  mapFileBytes,
  readMapBytes,
  readMeasurementBytes,
  readQualityFile,
  readVersionCardBytes,
  readRepositoryManifest,
  referredEntries,
  repeatedCatalogIds,
  repositoryManifestOf,
  sameCatalogObject,
  sameCatalogObjectBytes,
  isUtf8,
  manifestValue,
  scenarioOriginal,
  scenarioSource,
  sameMapBytes,
  sameMeasurementBytes,
  refusedQualityFile,
  settleAttachments,
  sameVersionCardBytes,
  isVersionCard,
  versionCardBytes,
  versionCardPaths,
  versionPath,
  VERSIONS_DIR,
  deletedVersionFiles,
  isVersionCardPath,
  keepUnseenVersions,
  versionContentFiles,
  survivorOf,
  version3ManifestOf,
  withProcesses,
} from '../project/index.js';
import type { CatalogObject, UnloadedCatalogFile, LilaPreserved, MapDocument, MeasurementFile, ProcessDocument, ProcessManifest, VersionCard } from '../project/index.js';
import type { ProjectDocument, ProjectProblem, ScenarioDocument, StoredRun } from '../project/index.js';
import { assertNotSkipped, assertSafeEntryName, composeEntry, excludedMeasurementEntry, excludedVersionEntry, manifestText, MAX_SEGMENT_BYTES, readableEntry, SEGMENT_BYTES, TEMP_SUFFIX_BYTES } from '../project/lila.js';
import type { QualityRecord, QualitySettings, QualityWriteRefusal } from '../project/index.js';
import { orphanVersionFolders, VersionError, type ReadVersionFile } from '../project/versions.js';
import type { Locale } from '../messages/types.js';
import { agentToolMessages } from '../messages/agent-tools.js';
import { decodeBpmnBytes, type DecodedBpmn } from '../bpmn/decode.js';
import { JSON_DEPTH, JsonBoundsError, localizedReason, parseProjectEntry, parseProjectJson, tooDeepScenario } from '../project/json-bounds.js';
import { isLilaPath, isMiscasedModelFile, isSymlink } from './paths.js';
import { readFile, textOf } from './read-file.js';
import { adoptProcessRows, known, knownAt, matchProcesses, noteProcesses, processRows, type Matched } from './unseen.js';

const MODEL_FILE = 'model.bpmn';
const MANIFEST_FILE = 'lila-project.json';
const RUNS_DIR = 'runs';
const PROCESSES_DIR = 'processes';
const SCENARIO_SUFFIX = '.scenario.json';
const RUN_SUFFIX = '.result.json';
const CATALOG_DIR = 'catalog';
const MAPS_DIR = 'maps';
/** Top-level folders RM-01 § 1.1 reserves for later phases: never read or written, but version 3 only. */
const RESERVED_DIRS = ['analysis', 'attachments', 'dashboards', 'maps', 'records'];
const JSON_SUFFIX = '.json';
/** Dejado en la carpeta del proyecto solo cuando el rollback de un guardado fallido también falla
 *  a mitad de camino (`E-RECUPERACION-PENDIENTE`, ver `commitWithRollback`) — lista los `.prev-*`
 *  que quedaron pendientes de restaurar a mano. En el resto de casos (éxito, o fallo con rollback
 *  completo) este archivo ni se toca ni se crea. */
const RECOVERY_FILE = 'lila-recovery.json';

/** Error con código estable para que la UI/tests distingan el motivo sin parsear el mensaje. */
export class ProjectIOError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    /** The archive entry whose content does not match its CRC-32 (`E-ARCHIVO-DANADO`, #951). */
    public readonly damagedEntry?: string,
  ) {
    super(message);
    this.name = 'ProjectIOError';
  }
}

/**
 * `E-DESTINO-INVALIDO`: the folder of a save was moved or deleted while it ran (#1172). Its own
 * class so that each front end can say it in its language.
 */
export class FolderGoneError extends ProjectIOError {
  constructor(
    readonly folder: string,
    /** Whether the save had already replaced files: a moved folder then holds new and old ones. */
    readonly wrote: boolean,
  ) {
    super(
      'E-DESTINO-INVALIDO',
      `La carpeta del proyecto se movió o se borró mientras se guardaba y el guardado no terminó: ${folder}. ` +
        (wrote ? 'Si está en otro sitio, puede tener archivos nuevos y anteriores.' : 'No se guardó nada.'),
    );
    this.name = 'FolderGoneError';
  }
}

/**
 * `E-DOCUMENTO`: the document has measurements for a KPI whose file could not be read, which a save
 * never writes over (RM-05 § 9.1). Its own class so that each front end can say it in its language (#1191).
 */
export class ExcludedMeasurementsError extends ProjectIOError {
  constructor(
    code: string,
    /** The entry: `records/kpi-observation/<KPI id>.json`. */
    readonly entry: string,
  ) {
    super(code, excludedMeasurements(entry));
    this.name = 'ExcludedMeasurementsError';
  }
}

/**
 * The takeover of a stale `.lila` lock could not look for, or remove, what an interrupted save left
 * (#1340), so nothing was written. Its own class so that each front end can say it in its language.
 */
export class LeftoverError extends ProjectIOError {
  constructor(
    /** The folder that cannot be listed, or the temporary file that cannot be removed. */
    readonly path: string,
    readonly kind: 'folder' | 'file',
    /** The system's error code. */
    readonly reason: string,
  ) {
    super(
      'E-DESTINO-INVALIDO',
      'No se guardó nada: un guardado anterior se interrumpió y ' +
        (kind === 'folder'
          ? `no se puede listar la carpeta ${path} (${reason}) para buscar sus restos. Date permiso de lectura en ella, o guarda en otra, `
          : `no se puede borrar el temporal que dejó: ${path} (${reason}). Cierra el programa que lo tenga abierto o bórralo a mano `) +
        'y vuelve a intentarlo pasados 10 segundos.',
    );
    this.name = 'LeftoverError';
  }
}

/**
 * `E-NO-REGULAR` (#1504): something that is not a regular file is where a file is read; it was not
 * opened. Its own class so that each front end can say it in its language.
 */
export class NotRegularFileError extends ProjectIOError {
  constructor(readonly path: string) {
    super('E-NO-REGULAR', `"${path}" is not a regular file (a folder, a device, a pipe or a socket), so it was not opened.`);
    this.name = 'NotRegularFileError';
  }
}

interface Manifest {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly model: { readonly id: string; readonly name: string; readonly revision: number };
  readonly scenarioRevisions: Readonly<Record<string, number>>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `ENOENT` de Node trae siempre este `code`; el resto de errores de fs se re-lanzan tal cual. */
function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/** `true` si `error` es el `ENOTDIR` de tratar un archivo como si fuese una carpeta. */
function isNotDirectory(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOTDIR';
}

// -- Detección de cambios externos (OP-14, incremento 2) ----------------------------------------
// `lastSeen` recuerda, por ruta absoluta, el `{mtimeMs, size}` de la última vez que ESTE proceso
// leyó o escribió con éxito `model.bpmn`, `lila-project.json` o un `*.scenario.json` — así
// `writeProjectFolder` puede distinguir "nadie más tocó esto desde que lo vimos" de "alguien más
// lo modificó en disco mientras tanto" antes de sobrescribirlo sin avisar. Deliberadamente no
// cubre `runs/*.result.json` (ya tienen su propia guardia, `E-RUN-DUPLICADO`, con otra semántica:
// comparar contenido, no momento de modificación) ni sobrevive a un reinicio del proceso (reabrir
// el proyecto vía `readProjectFolder` vuelve a poblar el snapshot, que es exactamente "ya lo vi").
interface FileSnapshot {
  readonly mtimeMs: number;
  readonly size: number;
}

const lastSeen = new Map<string, FileSnapshot>();

/**
 * The catalog object, map and record files (absolute paths) this process last read or
 * wrote as such (#671, RM-02 § 2.5): the only ones a save may remove when what they hold
 * leaves the document. A broken file, or one someone else added, is never in it, so a save never
 * deletes it.
 */
const catalogObjectFiles = new Set<string>();

/**
 * The scenario files a save in place may delete (#1359), with what each held when it became one. A
 * later read does not say that the document being saved holds what it saw (it may never have been
 * activated), so only the first read of a folder and this process's writes add here.
 */
const ownedScenarios = new Map<string, FileSnapshot>();

/**
 * #1401: the files of a folder as last read, written or found already right here, which is what tells
 * one that another program added or changed since (`assertCopyKnows`). The folder itself is a key too
 * once all of it is accounted for: after a read of the project, or a write that replaced it whole.
 */
const seenFiles = new Map<string, FileSnapshot>();

/** The project and scenario folders already read or written by this process (resolved paths). */
const knownFolders = new Set<string>();

/** Owned, and not read since as something else. */
function ownsScenario(path: string): boolean {
  const owned = ownedScenarios.get(path);
  return owned !== undefined && sameSnapshot(owned, lastSeen.get(path) ?? null);
}

function ownScenario(path: string): void {
  const seen = lastSeen.get(path);
  if (seen !== undefined) ownedScenarios.set(path, seen);
}

/** The owned scenario files directly in `folder`. */
function ownedIn(folder: string): string[] {
  const parent = dirname(join(folder, MODEL_FILE));
  return [...ownedScenarios.keys()].filter((path) => dirname(path) === parent);
}

/**
 * After a successful read of `root`, which loaded the scenarios `loaded` (file names by folder).
 * A read owns what it saw only when neither `root` nor the folder was known; any read gives up what
 * it did not load.
 */
function noteScenarioRead(root: string, loaded: ReadonlyMap<string, readonly string[]>): void {
  if (quiet.getStore() === true) return;
  const rootKnown = knownFolders.has(resolve(root));
  for (const [folder, names] of loaded) {
    const paths = new Set(names.map((name) => join(folder, name)));
    for (const path of ownedIn(folder)) if (!paths.has(path)) ownedScenarios.delete(path);
    if (!rootKnown && !knownFolders.has(resolve(folder))) for (const path of paths) ownScenario(path);
  }
  for (const folder of [root, ...loaded.keys()]) knownFolders.add(resolve(folder));
}

/**
 * The records (entry names, `lilaRecordPaths`) this process last read or wrote in each `.lila`, by
 * path: the only ones whose absence from a document is a deletion, and the only version cards whose
 * frozen files a save in place may leave out (RM-09 § 3.3). A folder has them in `catalogObjectFiles`.
 */
const lilaRecords = new Map<string, ReadonlySet<string>>();

/** Whether the reader is only listing (`readQuietly`): nothing is recorded. */
export function isQuiet(): boolean {
  return quiet.getStore() === true;
}

export function rememberLilaCards(file: string, records: ReadonlySet<string>): void {
  if (quiet.getStore() === true) return;
  lilaRecords.set(file, new Set(records));
}

export function seenLilaCards(file: string): ReadonlySet<string> {
  return lilaRecords.get(file) ?? new Set();
}

/**
 * Set while a folder is only listed (`listKeptEntries`): the reader then records nothing, neither
 * snapshots nor `catalogObjectFiles`, so a listing never hides an external change from the next
 * save (`E-CAMBIO-EXTERNO`).
 */
const quiet = new AsyncLocalStorage<true>();

/** `catalogObjectFiles` as the reader updates it, unless the folder is only being listed. */
function noteCatalogObjectFile(path: string, isObject: boolean): void {
  if (quiet.getStore() === true) return;
  if (isObject) catalogObjectFiles.add(path);
  else catalogObjectFiles.delete(path);
}

async function currentSnapshot(path: string): Promise<FileSnapshot | null> {
  try {
    const info = await stat(path);
    return { mtimeMs: info.mtimeMs, size: info.size };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

function sameSnapshot(a: FileSnapshot | null, b: FileSnapshot | null): boolean {
  if (a === null || b === null) return a === b;
  return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

/**
 * Registra el snapshot actual de `path` tras una lectura/escritura con éxito. Exportada para que
 * `lilaFile.ts` alimente el MISMO mapa desde el lado del `.lila` (ADR-027): el contenedor es otro,
 * pero "cambió en disco desde que lo vimos" tiene que significar exactamente lo mismo en los dos.
 */
export async function rememberSnapshot(path: string): Promise<void> {
  if (quiet.getStore() === true) return;
  const snap = await currentSnapshot(path);
  if (snap === null) lastSeen.delete(path);
  else lastSeen.set(path, snap);
}

/**
 * After a write that lost its lock while it recorded `paths` (#1031): what was recorded may be
 * another writer's file, never read here. Recorded as something no file matches, so the next save
 * says that it changed (`E-CAMBIO-EXTERNO`) instead of writing over it.
 */
export function forgetSnapshots(paths: Iterable<string>): void {
  for (const path of paths) lastSeen.set(path, { mtimeMs: -1, size: -1 });
}

/**
 * `true` when `path` on disk is exactly what this process last read or wrote (#539): the desktop
 * watcher uses it to tell Lila's own saves from an agent's. A file this process never saw and that
 * does not exist counts as own (an atomic write's temporary file that is already gone); one that
 * exists but was never seen does not (a new file someone else wrote). Read-only: it never updates
 * the snapshot, so a later save still meets `E-CAMBIO-EXTERNO`.
 */
export async function isOwnSnapshot(path: string): Promise<boolean> {
  return sameSnapshot(await currentSnapshot(path), lastSeen.get(path) ?? null);
}

/** `read` without recording anything: no snapshot, no ownership of object files. For a read that only lists. */
export function readQuietly<T>(read: () => Promise<T>): Promise<T> {
  return quiet.run(true, read);
}

/**
 * What this process knows about one file under a project: `[path relative to it, mtimeMs, size, owned
 * object file]`. A record of a `.lila` is a row `[NUL + entry name, 0, 0, false]`.
 */
export type DiskState = readonly (readonly [string, number, number, boolean])[];

// The root of a drive (`/`, `D:\\`) already ends in the separator.
const under = (root: string, path: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/** The snapshots and object ownership of the project at `root` (a folder or a `.lila`), for a recovery copy (#1002). */
export function diskState(root: string): DiskState {
  const files = [...lastSeen]
    .filter(([path]) => under(root, path))
    .map(([path, { mtimeMs, size }]) => [relative(root, path), mtimeMs, size, catalogObjectFiles.has(path) || ownsScenario(path)] as const);
  const kept = [...seenFiles]
    .filter(([path]) => under(root, path) && !lastSeen.has(path))
    .map(([path, { mtimeMs, size }]) => [`\0#${relative(root, path)}`, mtimeMs, size, false] as const);
  return [...files, ...[...seenLilaCards(root)].map((entry) => [`\0${entry}`, 0, 0, false] as const), ...processRows(root), ...kept];
}

/**
 * Replaces what this process knows about `root` with `state`, after a `readQuietly` of it (#1002): a
 * file added since `state` was taken is never one a save removes, and a file changed or removed
 * since is `E-CAMBIO-EXTERNO`, as if the session that took it had never ended.
 */
export function adoptDiskState(root: string, state: DiskState): void {
  for (const path of lastSeen.keys()) if (under(root, path)) lastSeen.delete(path);
  for (const path of catalogObjectFiles) if (under(root, path)) catalogObjectFiles.delete(path);
  for (const path of ownedScenarios.keys()) if (under(root, path)) ownedScenarios.delete(path);
  for (const path of seenFiles.keys()) if (under(root, path)) seenFiles.delete(path);
  knownFolders.add(resolve(root));
  adoptProcessRows(root, state);
  const records: string[] = [];
  for (const [name, mtimeMs, size, owned] of state) {
    if (name.startsWith('\0@')) continue;
    if (name.startsWith('\0#')) {
      seenFiles.set(join(root, name.slice(2)), { mtimeMs, size });
      continue;
    }
    if (name.startsWith('\0')) {
      // A version card is adopted only by the caller, which checks the recovery copy (RM-09 § 2.5).
      if (!isVersionCardPath(name.slice(1))) records.push(name.slice(1));
      continue;
    }
    const path = join(root, name);
    lastSeen.set(path, { mtimeMs, size });
    knownFolders.add(resolve(dirname(path)));
    if (owned && path.endsWith(SCENARIO_SUFFIX)) ownScenario(path);
    else if (owned) catalogObjectFiles.add(path);
  }
  lilaRecords.set(root, new Set(records));
}

/**
 * What this process knows at or under `root`; the returned function puts exactly that back, for a read
 * that never became the open project (#1398). With `doubt`, a file first recorded since then is not
 * forgotten but recorded as changed (`forgetSnapshots`), so that a save over it asks.
 */
export function rememberState(root: string): (doubt?: boolean) => void {
  const at = resolve(root);
  const inside = (path: string): boolean => under(at, resolve(path));
  const maps = [lastSeen, seenFiles, ownedScenarios, lilaRecords, known] as Map<string, unknown>[];
  const sets = [catalogObjectFiles, knownFolders];
  const entries = maps.map((map) => [...map].filter(([path]) => inside(path)));
  const members = sets.map((set) => [...set].filter(inside));
  return (doubt = false) => {
    const recorded = doubt ? [...lastSeen.keys()].filter(inside) : [];
    maps.forEach((map, i) => {
      for (const path of map.keys()) if (inside(path)) map.delete(path);
      for (const [path, value] of entries[i]!) map.set(path, value);
    });
    sets.forEach((set, i) => {
      for (const path of set) if (inside(path)) set.delete(path);
      for (const path of members[i]!) set.add(path);
    });
    forgetSnapshots(recorded.filter((path) => !lastSeen.has(path)));
  };
}

/**
 * Manifiesto por defecto cuando `lila-project.json` falta o no se pudo interpretar. The project
 * takes the folder's name, but the model is the folder's `model.bpmn`, which is what every
 * scenario's `model` points at (#556): naming it after the folder made Run refuse the folder's own
 * scenarios ("the scenario points at model.bpmn, but the active model is pedido").
 */
function defaultManifest(dir: string): Manifest {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: basename(dir),
    model: { id: crypto.randomUUID(), name: MODEL_FILE, revision: 0 },
    scenarioRevisions: {},
  };
}

async function readManifest(dir: string, problems: ProjectProblem[], read: Map<string, Uint8Array>): Promise<Manifest> {
  const target = join(dir, MANIFEST_FILE);
  // `lstat` antes de leer (OP-14, revisión de A, issue #71: "lectura de model.bpmn (y
  // manifiesto) sigue symlinks"): un `lila-project.json` que sea enlace hacia fuera de la carpeta
  // autorizada devolvería el contenido ajeno como si fuera el manifiesto propio. Mismo criterio
  // que un manifiesto roto/ilegible: no aborta la lectura del proyecto — se anota en `problems` y
  // se reconstruye como si faltara, en vez de seguir el enlace.
  if (await isSymlink(target)) {
    problems.push({
      file: MANIFEST_FILE,
      message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).',
    });
    return defaultManifest(dir);
  }
  let raw: string;
  let bytes: Buffer;
  try {
    bytes = await readFile(target);
    raw = textOf(bytes);
    await rememberSnapshot(target);
  } catch (error) {
    if (isNotFound(error)) return defaultManifest(dir);
    throw error;
  }
  try {
    const parsed = parseProjectJson(raw);
    if (!isPlainObject(parsed)) {
      throw new Error('el JSON raíz no es un objeto.');
    }
    const { id, name, model, scenarioRevisions } = parsed;
    if (typeof id !== 'string' || typeof name !== 'string') {
      throw new Error('"id"/"name" deben ser texto.');
    }
    if (!isPlainObject(model)) {
      throw new Error('"model" no es un objeto.');
    }
    if (typeof model.id !== 'string' || typeof model.name !== 'string' || typeof model.revision !== 'number') {
      throw new Error('"model.id"/"model.name"/"model.revision" tienen forma inválida.');
    }
    read.set(MANIFEST_FILE, bytes);
    return {
      version: 1,
      id,
      name,
      model: { id: model.id, name: model.name, revision: model.revision },
      scenarioRevisions: isPlainObject(scenarioRevisions)
        ? (scenarioRevisions as Record<string, number>)
        : {},
    };
  } catch (error) {
    // `lila-project.json` roto no descarta el proyecto (mismo espíritu que los escenarios): se
    // reconstruye como si faltara y se dice por qué en `problems`, en vez de tirar el intento de
    // abrir por un manifiesto corrupto que los escenarios y el modelo no necesitan para nada.
    problems.push({ file: MANIFEST_FILE, message: (error as Error).message });
    return defaultManifest(dir);
  }
}

async function readScenarios(
  dir: string,
  problems: ProjectProblem[],
  read: Map<string, Uint8Array>,
): Promise<Record<string, ScenarioDocument>> {
  let entries: string[];
  try {
    // `entry.isFile()`/`isSymbolicLink()` vienen de `d_type` (sin stat adicional) y son
    // mutuamente excluyentes: un symlink NO cuenta como `isFile()`, así que sin incluir también
    // `isSymbolicLink()` aquí, un `*.scenario.json` que sea enlace desaparecería en silencio en
    // vez de quedar excluido con su motivo en `problems` (OP-14, revisión de A: "sigue symlinks
    // fuera de la carpeta autorizada", issue #71).
    entries = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => !entry.isDirectory() && entry.name.endsWith(SCENARIO_SUFFIX))
      .map((entry) => entry.name);
  } catch (error) {
    if (isNotFound(error)) return {};
    throw error;
  }

  const scenarios: Record<string, ScenarioDocument> = {};
  for (const name of entries) {
    const filePath = join(dir, name);
    try {
      if (await isSymlink(filePath)) {
        throw new Error('es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).');
      }
      const bytes = await readFile(filePath);
      await rememberSnapshot(filePath);
      const parsed = parseProjectEntry(textOf(bytes));
      if (!isPlainObject(parsed)) {
        throw new Error('el contenido no es un objeto JSON.');
      }
      scenarios[name] = parsed;
      read.set(name, bytes);
    } catch (error) {
      problems.push({ file: name, message: problemText(error) });
    }
  }
  return scenarios;
}

async function readRuns(dir: string, problems: ProjectProblem[], read: Map<string, Uint8Array>): Promise<StoredRun[]> {
  const runsDir = join(dir, RUNS_DIR);

  // `runs` en sí como symlink hacia fuera: `readdir(runsDir)` seguiría el enlace y listaría el
  // contenido de una carpeta ajena sin que ningún archivo individual "parezca" un enlace (OP-14,
  // revisión de A, issue #71). Se excluye entera, igual que un `*.scenario.json` roto: no se
  // aborta la lectura del proyecto por esto.
  if (await isSymlink(runsDir)) {
    problems.push({
      file: RUNS_DIR,
      message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).',
    });
    return [];
  }

  let entries: string[];
  try {
    entries = (await readdir(runsDir, { withFileTypes: true }))
      .filter((entry) => !entry.isDirectory() && entry.name.endsWith(RUN_SUFFIX))
      .map((entry) => entry.name);
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }

  const runs: StoredRun[] = [];
  for (const name of entries) {
    const file = `${RUNS_DIR}/${name}`;
    try {
      if (await isSymlink(join(runsDir, name))) {
        throw new Error('es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).');
      }
      const bytes = await readFile(join(runsDir, name));
      const parsed = parseProjectEntry(textOf(bytes));
      if (
        !isPlainObject(parsed) ||
        typeof parsed.id !== 'string' ||
        typeof parsed.scenarioName !== 'string' ||
        !isPlainObject(parsed.inputs)
      ) {
        throw new Error('el contenido no tiene forma de StoredRun (id/scenarioName/inputs).');
      }
      runs.push(parsed as unknown as StoredRun);
      read.set(file, bytes);
    } catch (error) {
      problems.push({ file, message: problemText(error) });
    }
  }
  return runs;
}

/**
 * `Model.bpmn`/`MODEL.BPMN` DENTRO de una carpeta que ya es un proyecto Lila: se rechaza
 * (LILA-206 P3, acotado en LILA-208). `readProjectFolder`/`writeProjectFolder` comparan el nombre
 * con `model.bpmn` usando `===`, así que ahí `Model.bpmn` cuenta como «otro diagrama» y se guarda
 * en modo `diagramOnly`; en macOS y Windows es EL MISMO archivo, así que se sobrescribiría el
 * `model.bpmn` del proyecto dejando el manifiesto con la revisión vieja y sin escribir escenarios
 * ni corridas, en silencio. Normalizar a `model.bpmn` no vale: en Linux son dos archivos distintos
 * y se pisaría el modelo del proyecto con otro diagrama. Sin manifiesto al lado no hay proyecto que
 * romper —un `Model.bpmn` en `~/Descargas` es un diagrama suelto legítimo— y se abre y se guarda
 * como cualquier otro `.bpmn` (LILA-208, hallazgo 3 del QA de #268).
 */
async function assertNotMiscasedInProject(dir: string, modelFile: string): Promise<void> {
  if (!isMiscasedModelFile(modelFile)) return;
  if (!(await pathExists(join(dir, MANIFEST_FILE)))) return;
  throw new ProjectIOError(
    'E-ARGUMENTO',
    `"${modelFile}" solo se diferencia de "model.bpmn" en las mayúsculas; renómbralo antes de abrirlo (en macOS y Windows serían el mismo archivo y se guardaría a medias).`,
  );
}

/** What a problem line says of `error`, with its code when the file was not opened (#1504). */
const problemText = (error: unknown): string =>
  error instanceof NotRegularFileError ? `${error.code}: ${error.message}` : (error as Error).message;

/** A pipe, a socket or a device: not a file, a folder or a link. */
const isSpecial = (entry: Pick<Dirent, 'isFile' | 'isDirectory' | 'isSymbolicLink'>): boolean =>
  !entry.isFile() && !entry.isDirectory() && !entry.isSymbolicLink();

/** #1504: the problem line of a special file where a file of `dir` would be read; it is not opened. */
const specialFile = (dir: string, file: string): ProjectProblem => ({
  file,
  message: `${problemText(new NotRegularFileError(join(dir, ...file.split('/'))))} Not loaded; kept as is.`,
});

/** #1070: the model of a folder reads as the one of a `.lila`, which is read without the mark. */
const withoutMark = (xml: string): string => xml.replace(/^\uFEFF/, '');

/**
 * #1361, #1421: says so about each file of `read` that is not UTF-8, under `prefix`, and keeps its bytes
 * for a copy. A model is noted where it is decoded.
 */
function noteEncodings(prefix: string, read: ReadonlyMap<string, Uint8Array>, problems: ProjectProblem[], objects?: Map<string, Uint8Array>): void {
  for (const [name, bytes] of read) {
    if (isUtf8(bytes)) continue;
    objects?.set(`${prefix}${name}`, bytes);
    problems.push(...encodingProblems(`${prefix}${name}`, { xml: '', encoding: { kind: 'replaced', readAs: 'UTF-8' } }));
  }
}

/** #1421: the bytes of a model that was read with a warning and is not UTF-8, for a save or a copy of it. */
const unreadableModel = (bytes: Uint8Array, { encoding }: DecodedBpmn): boolean => encoding !== undefined && !isUtf8(bytes);

/** #726: a `model.bpmn` or loose diagram that was not plain UTF-8 is read, and says how. */
function encodingProblems(file: string, { encoding }: DecodedBpmn): ProjectProblem[] {
  if (encoding === undefined) return [];
  const message = `not UTF-8 as expected; read as ${encoding.readAs}. Check accented names before saving.`;
  return [{ file, message, encoding }];
}

/**
 * The repository the folder `dir` is a saved version of (RM-09 § 2.3), when it is one: its path, as
 * given or where it leads, ends in `records/process-version/<id>` and `lila-project.json` is three
 * levels above. Nothing is read through a link: the manifest is only looked for.
 */
async function frozenRepository(dir: string): Promise<string | undefined> {
  const given = resolve(dir);
  for (const path of [given, await realpath(given).catch(() => given)]) {
    if (basename(dirname(path)) !== 'process-version' || basename(dirname(dirname(path))) !== 'records') continue;
    const repository = dirname(dirname(dirname(path)));
    if (await pathExists(join(repository, MANIFEST_FILE))) return repository;
  }
  return undefined;
}

/** `VersionError` `frozen`, in `locale`, when the folder `dir` belongs to a saved version. */
export async function assertNotFrozen(dir: string, locale: Locale = 'en'): Promise<void> {
  const repository = await frozenRepository(dir);
  if (repository === undefined) return;
  const error = new VersionError('frozen', repository);
  error.message = error.textIn(locale);
  throw error;
}

/** `true` when the reader of a project folder cannot read `file`, a scenario on disk (#1441), in any letter case. */
export async function isUnreadableScenario(file: string): Promise<boolean> {
  const problems: ProjectProblem[] = [];
  await readQuietly(() => readScenarios(dirname(file), problems, new Map()));
  return problems.some((p) => folderNameKey(p.file) === folderNameKey(basename(file)));
}

/** `assertNotFrozen` for the folder or the `model.bpmn` (in any case: the same file on many disks) about to be opened or saved. */
async function assertModelNotFrozen(dir: string, modelFile: string): Promise<void> {
  const file = join(dir, modelFile);
  if (folderNameKey(basename(file)) === MODEL_FILE) await assertNotFrozen(dirname(file));
}

/**
 * Lee una carpeta de proyecto. Tolerante: un `*.scenario.json` o `runs/*.result.json` roto, o un
 * `lila-project.json` roto/ausente/symlink, no aborta la lectura — se excluye y queda en
 * `problems` (`lila-project.json` ausente es el único caso silencioso: es el estado normal de
 * "carpeta recién elegida con un `model.bpmn` puesto a mano", así que no genera problema, solo
 * reconstrucción). `model.bpmn` es la excepción: ausente (`E-SIN-MODELO`) o symlink (`E-SYMLINK`)
 * son fatales — sin él, o sin confiar en su origen, no hay nada que abrir en el modelador.
 *
 * `modelFile` (LILA-072) es el `.bpmn` a leer como modelo cuando NO es el `model.bpmn` del
 * proyecto: doble clic en `ventas.bpmn`, o en un `.bpmn` suelto en una carpeta que no es un
 * proyecto Lila. Se abre igual —el manifiesto ausente ya se reconstruye por defecto y los
 * escenarios/corridas salen vacíos— y `model.name` pasa a ser ESE nombre en vez del del
 * manifiesto: es el archivo que el usuario pulsó y el que la UI debe mostrar. `main.ts` valida que
 * sea un nombre plano dentro de `dir` antes de llegar aquí.
 *
 * What it returns is one save, never the files of two (#1031): a save that is running is waited for,
 * and the folder is read again when a save ran while it was being read. Every save of a project
 * replaces its manifest under the lock, so the lock and the manifest tell. The wait lasts at most
 * until a crash's lock counts as old; past it, `problems` says that somebody was still saving.
 *
 * A read that is refused leaves what this process knows of the folder as it was (#1398).
 */
export async function readProjectFolder(dir: string, modelFile: string = MODEL_FILE): Promise<ProjectFolderRead> {
  const restore = isQuiet() ? undefined : rememberState(dir);
  const before = known.get(resolve(dir));
  return readOneSave(dir, modelFile).catch((error: unknown) => {
    // Not after another read or a write of `dir` succeeded meanwhile: what it recorded stays.
    if (known.get(resolve(dir)) === before) restore?.();
    throw error;
  });
}

async function readOneSave(dir: string, modelFile: string): Promise<ProjectFolderRead> {
  await assertModelNotFrozen(dir, modelFile);
  /** The scenarios of the reading that is returned; a rejected one owns nothing (#1359). */
  let loaded = new Map<string, readonly string[]>();
  /** What the folder held before the reading that is returned: a file added during it is not recorded. */
  let present: (readonly [string, FileSnapshot])[] = [];
  const done = (value: ProjectFolderRead): ProjectFolderRead => {
    if (!isQuiet() && !value.loose) {
      noteProcesses(dir, value.document, false, true);
      for (const [path, snapshot] of present) seenFiles.set(path, snapshot);
      seenFiles.set(resolve(dir), WHOLE);
    }
    noteScenarioRead(dir, loaded);
    return value;
  };
  if (modelFile !== MODEL_FILE) return done(await readFolderOnce(dir, modelFile, loaded)); // one `.bpmn`, replaced whole
  // A process folder of a repository is written under the repository's lock and manifest (#1172).
  const roots = basename(dirname(dir)) === PROCESSES_DIR ? [dir, dirname(dirname(dir))] : [dir];
  const saving = async (): Promise<boolean> => (await Promise.all(roots.map(beingSaved))).includes(true);
  const manifest = async (): Promise<string> => {
    const seen = roots.map(async (root) => {
      const info = await lstat(join(root, MANIFEST_FILE), { bigint: true }).catch(() => null);
      return info === null ? '' : `${info.ino} ${info.size} ${info.mtimeNs} ${info.ctimeNs}`;
    });
    return (await Promise.all(seen)).join('|');
  };
  const deadline = Date.now() + LOCK_STALE_MS + 1_000;
  for (;;) {
    while ((await saving()) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    const before = await manifest();
    loaded = new Map();
    if (!isQuiet()) present = await snapshotsOf(dir);
    const read = await readFolderOnce(dir, modelFile, loaded).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    // Of the loose ones, only a repository's process has copies to report: those of the repository.
    let left: string[] = [];
    if ('value' in read) {
      if (!read.value.loose) left = await prevCopies(dir);
      else if (await isRepositoryProcessFolder(dir)) left = await prevCopies(roots[1]!);
    }
    // The lock first: a save that ends between the two looks has replaced the manifest by the second.
    const whole = !(await saving()) && (await manifest()) === before;
    if (!whole && Date.now() < deadline) continue;
    if ('error' in read) throw read.error;
    if (whole && left.length === 0) return done(read.value);
    return done({ ...read.value, problems: [...read.value.problems, whole ? cutSave(left) : STILL_SAVING] });
  }
}

/** One reading of the folder, whatever else is happening to it (`readProjectFolder`). */
async function readFolderOnce(dir: string, modelFile: string, loaded: Map<string, readonly string[]>): Promise<ProjectFolderRead> {
  await assertNotMiscasedInProject(dir, modelFile);
  if (modelFile === MODEL_FILE) {
    const repository = await readRepositoryManifestOf(dir);
    if (repository !== null) return readRepositoryFolder(dir, repository, loaded);
  }
  const modelPath = join(dir, modelFile);
  // `lstat` antes de leer (OP-14, revisión de A, issue #71: "lectura de model.bpmn sigue
  // symlinks"): a diferencia de un `*.scenario.json` (que se puede excluir y seguir abriendo el
  // resto del proyecto), `model.bpmn` es el único archivo sin el que no hay nada que modelar —
  // igual que "ausente" (`E-SIN-MODELO`), un enlace hacia fuera de la carpeta autorizada es fatal
  // (`E-SYMLINK`), no un `problems` silencioso: leerlo devolvería contenido ajeno como si fuera el
  // modelo del proyecto.
  if (await isSymlink(modelPath)) {
    throw new ProjectIOError(
      'E-SYMLINK',
      `"${modelFile}" es un symlink; no se lee para no seguirlo fuera de la carpeta autorizada.`,
    );
  }
  let decoded: DecodedBpmn;
  let modelBytes: Buffer;
  try {
    modelBytes = await readFile(modelPath);
    decoded = decodeBpmnBytes(modelBytes);
    await rememberSnapshot(modelPath);
  } catch (error) {
    if (isNotFound(error)) {
      throw new ProjectIOError('E-SIN-MODELO', `Falta "${modelFile}" en la carpeta del proyecto: ${dir}`);
    }
    throw error;
  }

  const xml = withoutMark(decoded.xml);
  const problems: ProjectProblem[] = encodingProblems(modelFile, decoded);
  /** The bytes each loaded text file was read from, by its name (`noteEncodings`). */
  const texts = new Map<string, Uint8Array>();
  const manifest = await readManifest(dir, problems, texts);
  // Kept apart first, then added in the same order: the files of these problems are the scenarios
  // and runs that could not be read, kept entries of the folder (RM-04 § 9.1).
  const unread: ProjectProblem[] = [];
  const scenarios = await readScenarios(dir, unread, texts);
  loaded.set(dir, Object.keys(scenarios));
  // The folder's runs were taken on its `model.bpmn`: another `.bpmn` opened next to it has none of
  // its own (#613). With them, a run of `model.bpmn` at the same revision counted as the current
  // run of `ventas.bpmn`, and «Save As» copied it into the new project.
  const runs = modelFile === MODEL_FILE ? await readRuns(dir, unread, texts) : [];
  problems.push(...unread);

  // «Diagrama suelto» (LILA-072, hallazgo 7 del QA; corregido en LILA-206, P1 del QA): CUALQUIER
  // `.bpmn` abierto que no sea el `model.bpmn` de la carpeta — el doble clic en `~/Descargas`, y
  // también el doble clic en `ventas.bpmn` DENTRO de un proyecto Lila. En los dos casos guardar
  // escribe solo ese archivo (`diagramOnly`), así que la condición tiene que ser exactamente la
  // misma que decide `diagramOnly` en `writeProjectFolder`: si aquí se exigía además que la carpeta
  // no tuviera manifiesto, `ventas.bpmn` dentro de un proyecto llegaba a la UI con `loose: false`,
  // que no pintaba el aviso «Diagrama suelto…», daba el documento por «Guardado» y dejaba cerrar la
  // ventana con los escenarios y las corridas editados sin escribir. Lo decide la LECTURA (con qué
  // archivo se abrió) y lo obedece `writeProjectFolder`.
  // The `model.bpmn` of a process INSIDE a repository (`processes/<slug>/`, opened straight from
  // Finder) is not a project of its own: it opens loose, so a save writes only that `.bpmn` and not
  // a nested `lila-project.json` (QA of #511, nit 5).
  const loose = modelFile !== MODEL_FILE || (await isRepositoryProcessFolder(dir));
  // A catalog in a version 1 folder (added by hand or by another tool) is read whatever the manifest
  // says, and makes the document version 3 (RM-01 § 1.3): its next save writes it as one.
  const catalog = loose ? null : await readCatalog(dir, problems);
  const maps = loose ? null : await readMaps(dir, problems, catalog!.bytes);
  const measurements = loose ? null : await readMeasurements(dir, problems, catalog!.bytes);
  const quality = loose ? null : await readQuality(dir, problems, catalog!.bytes);
  const versions = loose ? null : await readVersions(dir, problems, catalog!.bytes);
  for (const [name, raw] of catalog?.bytes ?? []) texts.set(name, raw);
  noteEncodings('', texts, problems, catalog?.bytes);
  if (unreadableModel(modelBytes, decoded)) catalog?.bytes.set(modelFile, modelBytes);

  const read: ProjectDocument = {
    version: 1,
    // Un diagrama suelto NO es el proyecto de la carpeta, aunque comparta carpeta con él
    // (LILA-208, hallazgo 1 del QA de #268): con `manifest.id` aquí, un «Guardar como» sobre esa
    // MISMA carpeta pasaba por `assertFolderNotOccupied` («manifiesto del mismo documentId es
    // válido») y pisaba `model.bpmn` y el manifiesto con el diagrama suelto. Con identidad propia
    // cae en el `E-CARPETA-OCUPADA` de siempre, y «Guardar como» a otra carpeta sigue igual (en
    // `~/Descargas` el manifiesto ya venía reconstruido, con un id inventado en cada lectura).
    id: loose ? crypto.randomUUID() : manifest.id,
    name: manifest.name,
    // El nombre del manifiesto solo vale para el `model.bpmn` del proyecto; si se pidió otro
    // `.bpmn`, el nombre honesto es el del archivo abierto (LILA-072).
    model: {
      id: manifest.model.id,
      name: modelFile === MODEL_FILE ? manifest.model.name : modelFile,
      xml,
      revision: manifest.model.revision,
    },
    scenarios,
    scenarioRevisions: manifest.scenarioRevisions,
    runs,
  };
  const document = catalog?.found === true ? asVersion3({ ...read, catalog: catalog.objects, ...maps, ...measurements, ...versions!.read, ...quality }) : read;
  // A loose diagram is saved alone (`diagramOnly`): it has no kept entries.
  const kept =
    catalog === null
      ? { entries: [], uncarried: [], objects: new Map<string, Uint8Array>(), slugs: [], models: {} }
      : await keptOf(dir, problems, [...unread.map((p) => p.file), ...catalog.excluded], [], {}, catalog.bytes);
  if (versions !== null) checkVersionFolders(kept, versions.files, problems);
  await checkAttachments(dir, document, kept, problems);
  return { document: withExcludedCards(document, problems), problems, loose, kept };
}

/**
 * A file a folder keeps without loading it (RM-04 § 9.1, § 14): its name relative to the folder,
 * `/`-separated, and its size in bytes. Session 13 names it `AttachmentEntry`.
 */
export interface KeptEntry {
  readonly file: string;
  readonly size: number;
}

/**
 * What a folder holds besides its document (RM-04 § 14): the shape of `LilaPreserved`, with the
 * kept entries listed instead of read (`listKeptEntries`; a copy reads them when it needs them,
 * `keptFromFolder`, `preservedFromFolder`), `objects` the exact bytes each loaded catalog object was
 * read from, and `slugs`/`models` what the manifest listed (none for a version 1 folder).
 */
export interface FolderKept {
  readonly entries: readonly KeptEntry[];
  /**
   * What is under the layout but no copy can carry, each reported in `problems` on open: a folder that
   * could not be listed, a file name holding `\\`. A copy refuses while there is one, rather than leave
   * it behind (`keptFromFolder`, `preservedFromFolder`); a save in place leaves it alone. A file that
   * cannot be read is not checked here (it would triple the cost of the listing): a copy refuses it
   * when it reaches it (`E-CAMBIO-EXTERNO`).
   */
  readonly uncarried: readonly string[];
  readonly objects: ReadonlyMap<string, Uint8Array>;
  readonly slugs: readonly string[];
  readonly models: Readonly<Record<string, string>>;
}

/** What `readProjectFolder` returns. */
export interface ProjectFolderRead {
  readonly document: ProjectDocument;
  readonly problems: readonly ProjectProblem[];
  readonly loose: boolean;
  /** Holds bytes: it stays in the process that read the folder (see `ProjectFolderReply`). */
  readonly kept: FolderKept;
}

/**
 * The part of `readProjectFolder`'s result that may cross the desktop IPC (`lila:readProject`):
 * never `kept`, which holds the bytes of every catalog object (RM-01 § 9.3). The main process keeps
 * it and strips it from the reply (#817).
 */
export type ProjectFolderReply = Omit<ProjectFolderRead, 'kept'>;

const SYMLINK_EXCLUDED = 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).';

/** Folder byte order of RM-04 § 2.7: names compared as UTF-8 bytes. */
function byBytes(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The kept entries of `dir` (RM-04 § 9.1): `unread`, the layout files the reader excluded (broken
 * catalog objects, scenarios and runs it could not read), when they are regular files;
 * `processes/<slug>/process.json` of each listed slug; and every regular file under the reserved
 * directories. Never litter, never a file outside the layout, never one the reader loaded (a map is in
 * `objects`). A symlink
 * under a reserved directory, or a `process.json` that is one, is excluded and reported in
 * `problems`, never followed. Sorted by name, byte order.
 */
async function keptOf(
  dir: string,
  problems: ProjectProblem[],
  unread: readonly string[],
  slugs: readonly string[],
  models: Readonly<Record<string, string>>,
  objects: ReadonlyMap<string, Uint8Array>,
): Promise<FolderKept> {
  const entries: KeptEntry[] = [];
  const uncarried: string[] = [];
  // The attachments as listed are what this process last saw of them (#948): the watcher then tells an
  // entry changed or removed outside. A save in place never refuses over one.
  const attachments = join(dir, 'attachments');
  if (!isQuiet()) for (const path of lastSeen.keys()) if (dirname(path) === attachments) lastSeen.delete(path);
  /** Something under the layout that could not be read: reported, and a copy refuses (`keptFromFolder`). */
  const unreadable = (file: string, error: unknown): void => {
    problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
    uncarried.push(file);
  };
  const add = async (file: string): Promise<void> => {
    if (isLitter(file)) return;
    let info;
    try {
      info = await lstat(join(dir, ...file.split('/')));
    } catch (error) {
      if (!isNotFound(error) && !isNotDirectory(error)) unreadable(file, error);
      return;
    }
    if (info.isSymbolicLink()) problems.push({ file, message: SYMLINK_EXCLUDED });
    else if (isSpecial(info)) problems.push(specialFile(dir, file));
    else if (!info.isFile() || objects.has(file)) return;
    else if (file.includes('\\')) {
      // Legal in a macOS or Linux file name, never in an entry name (RM-01 § 1.4): no copy can carry it.
      problems.push({ file, message: 'A copy cannot carry this file: its name holds "\\". Kept as is; rename it to save a copy.' });
      uncarried.push(file);
    } else {
      entries.push({ file, size: info.size });
      if (isAttachmentEntry(file) && !isQuiet()) lastSeen.set(join(dir, ...file.split('/')), { mtimeMs: info.mtimeMs, size: info.size });
    }
  };
  for (const file of new Set(unread)) {
    // A scenario or run that is a symlink is already reported by its reader.
    if (await isRegularFile(join(dir, ...file.split('/'))).catch(() => true)) await add(file);
  }
  for (const slug of slugs) await add(`${PROCESSES_DIR}/${slug}/process.json`);
  const tree = async (rel: string): Promise<void> => {
    let list: Dirent[];
    try {
      list = await listDir(join(dir, ...rel.split('/')));
    } catch (error) {
      unreadable(rel, error);
      return;
    }
    for (const entry of list) {
      const file = `${rel}/${entry.name}`;
      if (isLitter(file)) continue;
      if (entry.isSymbolicLink()) problems.push({ file, message: SYMLINK_EXCLUDED });
      else if (entry.isDirectory()) await tree(file);
      else if (entry.isFile()) await add(file);
      else problems.push(specialFile(dir, file));
    }
  };
  for (const reserved of RESERVED_DIRS) {
    if (await isSymlink(join(dir, reserved))) problems.push({ file: reserved, message: SYMLINK_EXCLUDED });
    else await tree(reserved);
  }
  entries.sort((a, b) => byBytes(a.file, b.file));
  return { entries, uncarried: uncarried.sort(byBytes), objects, slugs: [...slugs], models };
}

/**
 * Reports what is wrong with the attachments (RM-04 § 2.6, V1, V3, V5, V6), last among `problems`, as
 * the archive reader does: from the names and sizes of the listing, without reading an entry. The
 * catalog files that were not loaded are read only when an entry looks unreferenced: they may name it.
 */
async function checkAttachments(dir: string, document: ProjectDocument, kept: FolderKept, problems: ProjectProblem[]): Promise<void> {
  let index = attachmentIndex(document, kept.entries);
  if (index.unreferenced.length > 0) index = attachmentIndex(document, kept.entries, await unloadedCatalog(dir, kept.objects));
  for (const problem of index.problems) problems.push(problem);
}

/**
 * Every regular `catalog/**\/*.json` of `dir` that is not in `loaded`, as text (RM-04 § 4.3): at any
 * depth and under any folder name, unlike `readCatalog`. A symlink is never followed. One that
 * cannot be read is left out: its reader already reported it.
 */
async function unloadedCatalog(dir: string, loaded: ReadonlyMap<string, Uint8Array>): Promise<UnloadedCatalogFile[]> {
  const files: UnloadedCatalogFile[] = [];
  const folders = (await isSymlink(join(dir, CATALOG_DIR))) ? [] : [CATALOG_DIR];
  for (let rel = folders.pop(); rel !== undefined; rel = folders.pop()) {
    for (const entry of await listDir(join(dir, ...rel.split('/'))).catch(() => [])) {
      const file = `${rel}/${entry.name}`;
      if (entry.isDirectory()) folders.push(file);
      else if (entry.isFile() && file.endsWith(JSON_SUFFIX) && !loaded.has(file) && !isLitter(file)) {
        const text = await readFile(join(dir, ...file.split('/')), 'utf8').catch(() => null);
        if (text !== null) files.push({ file, text });
      }
    }
  }
  return files;
}

/**
 * The catalog objects of the folder (RM-01 § 2.4): `catalog/<type>/<id>.json`, one level deep, with
 * `<type>` a type token. A file that is not an object (not JSON, a field missing, `type`/`id` that
 * disagree with its path) or a symlink is excluded and explained in `problems`, and stays on disk
 * untouched like every file the writer does not own. `found` is `true` when the folder holds
 * something only version 3 holds (RM-01 § 1.3): an object file, broken or not, or a non-empty folder
 * of a name reserved for later phases (`maps/`, `analysis/`, `dashboards/`, `records/`,
 * `attachments/`). `processes/<slug>/process.json` is checked by the repository reader.
 */
async function readCatalog(
  dir: string,
  problems: ProjectProblem[],
): Promise<{ objects: CatalogObject[]; found: boolean; excluded: string[]; bytes: Map<string, Uint8Array> }> {
  const catalogDir = join(dir, CATALOG_DIR);
  const excluded: string[] = [];
  const bytes = new Map<string, Uint8Array>();
  if (await isSymlink(catalogDir)) {
    problems.push({ file: CATALOG_DIR, message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).' });
    return { objects: [], found: false, excluded, bytes };
  }
  const objects: CatalogObject[] = [];
  let found = false;
  for (const type of await listDir(catalogDir)) {
    if (!isCatalogType(type.name) || !(type.isDirectory() || type.isSymbolicLink())) continue;
    const typeDir = join(catalogDir, type.name);
    if (type.isSymbolicLink()) {
      problems.push({ file: `${CATALOG_DIR}/${type.name}`, message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).' });
      continue;
    }
    const files = (await listDir(typeDir))
      .filter((entry) => !entry.isDirectory() && entry.name.endsWith(JSON_SUFFIX))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of files) {
      const { name } = entry;
      const file = `${CATALOG_DIR}/${type.name}/${name}`;
      // Said and passed over: it makes no version 3 project of a folder, as before.
      if (isSpecial(entry)) {
        problems.push(specialFile(dir, file));
        continue;
      }
      found = true;
      const path = join(typeDir, name);
      if (await isSymlink(path)) {
        problems.push({ file, message: 'es un symlink; se excluye por seguridad (no se sigue fuera de la carpeta autorizada).' });
        continue;
      }
      // The bytes, kept as read: a copy writes an unchanged object with them (RM-04 § 9.1).
      let raw: Buffer;
      try {
        raw = await readFile(path);
      } catch (error) {
        // Unreadable (permissions): excluded like a broken object, without stopping the opening.
        noteCatalogObjectFile(path, false);
        problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
        excluded.push(file);
        continue;
      }
      await rememberSnapshot(path);
      const read = readCatalogObject(type.name, name.slice(0, -JSON_SUFFIX.length), textOf(raw));
      if ('object' in read) {
        const [field] = catalogFieldProblems(read.object);
        if (field !== undefined) problems.push({ file, message: `${field} Loaded read-only; kept as is.` });
        objects.push(read.object);
        bytes.set(file, asBytes(raw));
        noteCatalogObjectFile(path, true);
      } else {
        noteCatalogObjectFile(path, false);
        problems.push({ file, message: `${read.problem} Not loaded; kept as is.` });
        excluded.push(file);
      }
    }
  }
  objects.sort(compareCatalogObjects);
  problems.push(...repeatedCatalogIds(objects));
  for (const reserved of RESERVED_DIRS) {
    if (found) break;
    const path = join(dir, reserved);
    if (!(await isSymlink(path)) && (await listDir(path)).length > 0) found = true;
  }
  return { objects, found, excluded, bytes };
}

/**
 * The maps of the folder (RM-02 § 1.1): `maps/<name>.json`, one level deep. A valid one is returned
 * sorted by id, and its bytes go into `bytes` under its entry name (as a catalog object's, so a copy
 * writes it unchanged); one that is not a map is explained in `problems` with the text of RM-02
 * § 8.1 and stays on disk untouched, a kept entry (`keptOf`). A symlink, here or as `maps/` itself,
 * is not read: `keptOf` reports it.
 */
async function readMaps(dir: string, problems: ProjectProblem[], bytes: Map<string, Uint8Array>): Promise<{ maps?: MapDocument[] }> {
  const mapsDir = join(dir, MAPS_DIR);
  if (await isSymlink(mapsDir)) return {};
  const maps: MapDocument[] = [];
  const files = (await listDir(mapsDir)).filter((entry) => entry.isFile() && entry.name.endsWith(JSON_SUFFIX)).map((entry) => entry.name).sort();
  for (const name of files) {
    const file = `${MAPS_DIR}/${name}`;
    if (isLitter(file)) continue;
    const path = join(mapsDir, name);
    let raw: Buffer;
    try {
      raw = await readFile(path);
    } catch (error) {
      // Unreadable (permissions): excluded like a broken map, without stopping the opening.
      noteCatalogObjectFile(path, false);
      if (!isNotFound(error)) problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
      continue;
    }
    await rememberSnapshot(path);
    const held = asBytes(raw);
    const read = readMapBytes(name.slice(0, -JSON_SUFFIX.length), held);
    if ('map' in read) {
      maps.push(read.map);
      bytes.set(file, held);
      noteCatalogObjectFile(path, true);
    } else {
      noteCatalogObjectFile(path, false);
      problems.push({ file, message: read.problem });
    }
  }
  return maps.length > 0 ? { maps: maps.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) } : {};
}

/**
 * The KPI measurement files of the folder (RM-05 § 2.1): `records/kpi-observation/<name>.json`, one
 * level deep, read as `readMaps` reads the maps. One that cannot be loaded whole is explained in
 * `problems` (§ 9.1) and stays on disk untouched, a kept entry (`keptOf`, which also reports a
 * symlink, here or as one of the two folders).
 */
async function readMeasurements(dir: string, problems: ProjectProblem[], bytes: Map<string, Uint8Array>): Promise<{ measurements?: MeasurementFile[] }> {
  const folder = join(dir, ...MEASUREMENTS_DIR.split('/'));
  if ((await isSymlink(dirname(folder))) || (await isSymlink(folder))) return {};
  const measurements: MeasurementFile[] = [];
  const names = (await listDir(folder)).filter((entry) => entry.isFile() && entry.name.endsWith(JSON_SUFFIX)).map((entry) => entry.name).sort();
  for (const name of names) {
    const file = `${MEASUREMENTS_DIR}/${name}`;
    if (isLitter(file)) continue;
    const path = join(folder, name);
    let raw: Buffer;
    try {
      raw = await readFile(path);
    } catch (error) {
      // Unreadable (permissions): excluded like a broken file, without stopping the opening.
      noteCatalogObjectFile(path, false);
      if (!isNotFound(error)) problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
      continue;
    }
    await rememberSnapshot(path);
    const held = asBytes(raw);
    const read = readMeasurementBytes(name.slice(0, -JSON_SUFFIX.length), held);
    noteCatalogObjectFile(path, 'file' in read);
    if ('file' in read) {
      measurements.push(read.file);
      bytes.set(file, held);
    } else problems.push({ file, message: read.problem });
  }
  return measurements.length > 0 ? { measurements: measurements.sort(compareMeasurementFiles) } : {};
}

/**
 * The files of the quality records in the folder (RM-10 § 2.1), sorted: the switch and every
 * `<name>.json` directly in one of the three folders. By the exact names, so `records/Quality-Audit/` is
 * not one of them where the file system ignores letter case. Never through a symlink nor out of a
 * folder that cannot be listed: `keptOf` reports both.
 */
async function qualityEntries(dir: string): Promise<string[]> {
  const records = join(dir, dirname(QUALITY_SETTINGS_FILE));
  if (await isSymlink(records)) return [];
  const top = await listDir(records).catch(() => []);
  const found = top.some((entry) => entry.isFile() && entry.name === basename(QUALITY_SETTINGS_FILE)) ? [QUALITY_SETTINGS_FILE] : [];
  for (const folder of QUALITY_DIRS.values()) {
    if (!top.some((entry) => entry.isDirectory() && entry.name === basename(folder))) continue;
    for (const entry of await listDir(join(dir, ...folder.split('/'))).catch(() => [])) {
      const file = `${folder}/${entry.name}`;
      if (entry.isFile() && isQualityEntry(file) && !isLitter(file)) found.push(file);
    }
  }
  return found.sort();
}

/**
 * The quality records of the folder and their switch (RM-10 §§ 2.4, 3.1), read as `readMeasurements`
 * reads the measurement files: one that cannot be loaded whole is explained in `problems` and stays on
 * disk untouched, a kept entry. One that is too large is not even read.
 */
async function readQuality(
  dir: string,
  problems: ProjectProblem[],
  bytes: Map<string, Uint8Array>,
): Promise<{ quality?: QualitySettings; qualityRecords?: QualityRecord[] }> {
  const out: { quality?: QualitySettings; qualityRecords?: QualityRecord[] } = {};
  const records: QualityRecord[] = [];
  for (const file of await qualityEntries(dir)) {
    const path = join(dir, ...file.split('/'));
    let held: Uint8Array | null;
    try {
      held = (await stat(path)).size > QUALITY_FILE_BYTES ? null : asBytes(await readFile(path));
    } catch (error) {
      // Unreadable (permissions): excluded like a broken file, without stopping the opening.
      noteCatalogObjectFile(path, false);
      if (!isNotFound(error)) problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
      continue;
    }
    await rememberSnapshot(path);
    const read = held === null ? { problem: QUALITY_FILE_TOO_LARGE } : readQualityFile(file, held);
    noteCatalogObjectFile(path, !('problem' in read));
    if ('problem' in read) {
      problems.push({ file, message: read.problem });
      continue;
    }
    if ('settings' in read) out.quality = read.settings;
    else records.push(read.record);
    bytes.set(file, held!);
  }
  if (records.length > 0) out.qualityRecords = records.sort(compareQualityRecords);
  return out;
}

/**
 * The version cards of the folder (RM-09 § 2.4): `records/process-version/<name>.json`, one level
 * deep, read as the measurement files are. The frozen files are not read: they are kept entries.
 * `files` names every card file there, loaded or not.
 */
async function readVersions(
  dir: string,
  problems: ProjectProblem[],
  bytes: Map<string, Uint8Array>,
): Promise<{ read: { versions?: VersionCard[] }; files: ReadonlySet<string> }> {
  const folder = join(dir, ...VERSIONS_DIR.split('/'));
  const files = new Set<string>();
  if ((await isSymlink(dirname(folder))) || (await isSymlink(folder))) return { read: {}, files };
  const versions: VersionCard[] = [];
  const names = (await listDir(folder))
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(JSON_SUFFIX))
    .map((entry) => entry.name)
    .sort();
  // A card file that is gone is no longer this session's: one that comes back was added by somebody
  // else, and its files stay (RM-09 § 3.3).
  if (quiet.getStore() !== true) {
    const listed = new Set(names);
    for (const path of catalogObjectFiles) if (dirname(path) === folder && !listed.has(basename(path))) catalogObjectFiles.delete(path);
  }
  for (const name of names) {
    const file = `${VERSIONS_DIR}/${name}`;
    if (isLitter(file)) continue;
    files.add(file);
    const path = join(folder, name);
    if (await isSymlink(path)) continue; // `keptOf` reports it.
    let raw: Buffer;
    try {
      raw = await readFile(path);
    } catch (error) {
      noteCatalogObjectFile(path, false);
      if (!isNotFound(error)) problems.push({ file, message: `${(error as Error).message} Not loaded; kept as is.` });
      continue;
    }
    await rememberSnapshot(path);
    const held = asBytes(raw);
    const read = readVersionCardBytes(name.slice(0, -JSON_SUFFIX.length), held);
    noteCatalogObjectFile(path, 'card' in read);
    if ('card' in read) {
      versions.push(read.card);
      bytes.set(file, held);
    } else problems.push({ file, message: read.problem });
  }
  return { read: versions.length > 0 ? { versions: versions.sort(compareVersionCards) } : {}, files };
}

/**
 * `document` with the problems of the version cards it could not load, as the one of an archive has
 * them: by those `readVersion` answers `unreadable-card` rather than `no-version` (RM-09 § 2.4).
 */
function withExcludedCards(document: ProjectDocument, problems: readonly ProjectProblem[]): ProjectDocument {
  const cards = problems.filter((problem) => isVersionCardPath(problem.file));
  return cards.length === 0 ? document : { ...document, problems: cards };
}

/** Reports each folder of frozen files whose card file does not exist (RM-09 § 2.4). */
function checkVersionFolders(kept: FolderKept, cardFiles: ReadonlySet<string>, problems: ProjectProblem[]): void {
  const names = kept.entries.map((entry) => entry.file);
  for (const problem of orphanVersionFolders(names, (id) => cardFiles.has(versionPath(id)))) problems.push(problem);
}

/** The entries of `path`, or none when it does not exist or is not a folder. */
async function listDir(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error) || isNotDirectory(error)) return [];
    throw error;
  }
}

/**
 * El manifiesto de `dir` si es un repositorio (`version: 2`, ADR-029, or `version: 3`, RM-01 § 1),
 * `null` si no lo es (versión 1, sin versión, ausente, ilegible o symlink: todo eso lo sigue
 * tratando la lectura de la versión 1, con sus `problems` de siempre). Una versión posterior a la 3
 * se rechaza (`E-MANIFEST`) en vez de leerse como si fuera la 1: es lo que exige
 * `docs/PROJECT_FORMAT.md` § Versioning.
 */
async function readRepositoryManifestOf(dir: string): Promise<Record<string, unknown> | null> {
  const target = join(dir, MANIFEST_FILE);
  if (await isSymlink(target)) {
    // Not followed, but a link to a pipe or a device is said as what it is (#1504).
    await assertNotSpecialTarget(target);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = parseProjectJson(await readFile(target, 'utf8'));
  } catch (error) {
    // Not rebuilt like a broken one: a save would write over what it holds (#1080).
    if (error instanceof JsonBoundsError) throw new ProjectIOError('E-MANIFEST', `"${MANIFEST_FILE}": ${localizedReason(error.message, 'es')}`);
    // Nor is one that was not opened: a repository would read as a folder without its model (#1504).
    if (error instanceof NotRegularFileError) throw error;
    return null;
  }
  if (!isPlainObject(parsed) || typeof parsed.version !== 'number' || parsed.version === 1) return null;
  if (parsed.version !== 2 && parsed.version !== 3) {
    throw new ProjectIOError(
      'E-MANIFEST',
      `"${MANIFEST_FILE}" declara la versión ${parsed.version}; esta versión de Lila Modeler entiende la 1, la 2 y la 3.`,
    );
  }
  return parsed;
}

/**
 * The folder names under `processes/` of `dir`, listed or not (QA of #511): a new process must not
 * take one of them, since a deleted process's folder stays and its files would be read into it.
 */
export async function occupiedSlugs(dir: string): Promise<string[]> {
  try {
    return (await readdir(join(dir, PROCESSES_DIR), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (isNotFound(error) || isNotDirectory(error)) return [];
    throw error;
  }
}

/** A copy a commit keeps beside the file it replaces, removed when the commit ends (`randomSuffix`). */
const PREV_COPY = /\.prev-\d+-[0-9a-f-]{36}$/;

/** The `.prev-*` copies in the folders a commit writes to, relative to `dir`. */
async function prevCopies(dir: string): Promise<string[]> {
  const folders = ['', RUNS_DIR];
  for (const parent of [PROCESSES_DIR, CATALOG_DIR]) {
    for (const entry of await listDir(join(dir, parent)).catch(() => [])) if (entry.isDirectory()) folders.push(`${parent}/${entry.name}`);
  }
  const found: string[] = [];
  const list = async (folder: string, deep: boolean): Promise<void> => {
    // A folder that cannot be read has its own report, or none: never a reason not to open.
    for (const entry of await listDir(join(dir, folder)).catch(() => [])) {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isFile() && PREV_COPY.test(entry.name)) found.push(path);
      else if (deep && entry.isDirectory()) await list(path, true);
    }
  };
  for (const folder of folders) await list(folder, false);
  for (const folder of RESERVED_DIRS) await list(folder, true);
  return found.sort();
}

/** How often a reader looks whether a save has ended. */
const LOCK_POLL_MS = 50;

/** Whether somebody holds the lock of the folder; one that counts as a crash's does not. */
async function beingSaved(dir: string): Promise<boolean> {
  const lock = await stat(join(dir, `${MANIFEST_FILE}.lock`)).catch(() => null);
  return lock !== null && Date.now() - lock.mtimeMs <= LOCK_STALE_MS;
}

/**
 * The problem of a save that was cut short (a crash, or a lock lost halfway, #1031): the commit
 * removes its `.prev-*` copies only when every file is in place, so `left`, still there with nobody
 * saving, means that the files may be from before it and from after.
 */
function cutSave(left: readonly string[]): ProjectProblem {
  const shown = left.slice(0, 5).join(', ');
  return {
    file: MANIFEST_FILE,
    message:
      `a save of this project was cut short, so some files may be from before it and some from after. ` +
      `The previous ones are still beside them: ${shown}${left.length > 5 ? ` and ${left.length - 5} more` : ''}. ` +
      'Compare them with the current files, keep what you need, then delete these copies.',
  };
}

const STILL_SAVING: ProjectProblem = {
  file: MANIFEST_FILE,
  message:
    'another program was still saving this project when it was opened, so some files may be from before that save and some from after. ' +
    'Open it again when that save has ended.',
};

/** `true` si `dir` es `processes/<slug>/` de un repositorio que lista ese slug. */
async function isRepositoryProcessFolder(dir: string): Promise<boolean> {
  if (basename(dirname(dir)) !== PROCESSES_DIR) return false;
  try {
    const parsed = await readRepositoryManifestOf(dirname(dirname(dir)));
    return parsed !== null && readRepositoryManifest(parsed).some((m) => m.slug === basename(dir));
  } catch {
    return false;
  }
}

/** `E-SYMLINK` si `path` es un enlace: una carpeta del repositorio no se sigue fuera de la autorizada. */
async function assertNotSymlink(path: string): Promise<void> {
  if (await isSymlink(path)) throw symlinkRefused(path);
}

function symlinkRefused(path: string): ProjectIOError {
  return new ProjectIOError('E-SYMLINK', `"${path}" es un symlink; no se sigue para no salir de la carpeta autorizada.`);
}

/** `assertNotSymlink`, for the checks a commit repeats at every step (`assertNoLinks`); what is at `path`. */
function lstatNoLink(path: string): BigIntStats | undefined {
  let info;
  try {
    info = lstatSync(path, { bigint: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  if (info?.isSymbolicLink()) throw symlinkRefused(path);
  return info;
}

/**
 * Lee un repositorio (ADR-029): cada proceso del manifiesto desde `processes/<slug>/`, con la misma
 * tolerancia que la versión 1 — `model.bpmn` ausente o symlink es fatal; un escenario o una corrida
 * rotos se excluyen y quedan en `problems` con su ruta completa. Lo que haya en la carpeta fuera de
 * los procesos listados se deja en paz, como cualquier otro archivo ajeno de una carpeta.
 * Version 3 (RM-01 § 1) adds the process ids, `limits` and the catalog (`readCatalog`); a catalog in
 * a version 2 folder makes the document version 3, as in the archive.
 */
async function readRepositoryFolder(
  dir: string,
  parsed: Record<string, unknown>,
  loaded: Map<string, readonly string[]>,
): Promise<ProjectFolderRead> {
  let manifests: ProcessManifest[];
  try {
    manifests = readRepositoryManifest(parsed);
  } catch (error) {
    if (error instanceof ProjectFormatError) {
      throw new ProjectIOError('E-MANIFEST', `"${MANIFEST_FILE}" no describe un repositorio de Lila: ${error.message}`);
    }
    throw error;
  }
  await rememberSnapshot(join(dir, MANIFEST_FILE));
  const manifestBytes = await readFile(join(dir, MANIFEST_FILE));
  /** The scenarios and runs that are not UTF-8, by name. */
  const texts = new Map<string, Uint8Array>();
  /** The models that are not UTF-8: their problems are added as they are decoded. */
  const unreadableModels = new Map<string, Uint8Array>();
  const processesDir = join(dir, PROCESSES_DIR);
  await assertNotSymlink(processesDir);
  const problems: ProjectProblem[] = [];
  const unread: string[] = [];
  const processes: ProcessDocument[] = [];
  for (const manifest of manifests) {
    const prefix = `${PROCESSES_DIR}/${manifest.slug}/`;
    const processDir = join(processesDir, manifest.slug);
    await assertNotSymlink(processDir);
    const modelPath = join(processDir, MODEL_FILE);
    await assertNotSymlink(modelPath);
    let decoded: DecodedBpmn;
    try {
      const bytes = await readFile(modelPath);
      decoded = decodeBpmnBytes(bytes);
      if (unreadableModel(bytes, decoded)) unreadableModels.set(`${prefix}${MODEL_FILE}`, bytes);
      await rememberSnapshot(modelPath);
    } catch (error) {
      if (isNotFound(error) || isNotDirectory(error)) {
        throw new ProjectIOError('E-SIN-MODELO', `Falta "${prefix}${MODEL_FILE}" en el repositorio: ${dir}`);
      }
      throw error;
    }
    const xml = withoutMark(decoded.xml);
    problems.push(...encodingProblems(`${prefix}${MODEL_FILE}`, decoded));
    const own: ProjectProblem[] = [];
    const ownBytes = new Map<string, Uint8Array>();
    const scenarios = await readScenarios(processDir, own, ownBytes);
    loaded.set(processDir, Object.keys(scenarios));
    const runs = await readRuns(processDir, own, ownBytes);
    noteEncodings(prefix, ownBytes, problems, texts);
    problems.push(...own.map((p) => ({ file: `${prefix}${p.file}`, message: p.message })));
    unread.push(...own.map((p) => `${prefix}${p.file}`));
    processes.push({
      ...(manifest.id !== undefined ? { id: manifest.id } : {}),
      slug: manifest.slug,
      name: manifest.name,
      model: { ...manifest.model, xml },
      scenarios,
      scenarioRevisions: manifest.scenarioRevisions,
      runs,
    });
  }
  const version3 = parsed.version === 3;
  if (version3 && parsed.limits !== undefined) checkLimits(parsed.limits, problems);
  const catalog = await readCatalog(dir, problems);
  const maps = await readMaps(dir, problems, catalog.bytes);
  const measurements = await readMeasurements(dir, problems, catalog.bytes);
  const quality = await readQuality(dir, problems, catalog.bytes);
  const versions = await readVersions(dir, problems, catalog.bytes);
  noteEncodings('', new Map([[MANIFEST_FILE, manifestBytes], ...catalog.bytes]), problems, catalog.bytes);
  for (const [name, raw] of [...texts, ...unreadableModels]) catalog.bytes.set(name, raw);
  for (const manifest of manifests) {
    if (await pathExists(join(processesDir, manifest.slug, 'process.json'))) catalog.found = true;
  }
  const first = processes[0]!;
  const base: ProjectDocument = {
    version: 1,
    id: parsed.id as string,
    name: parsed.name as string,
    model: first.model,
    scenarios: first.scenarios,
    scenarioRevisions: first.scenarioRevisions,
    runs: first.runs,
    ...(version3 ? { formatVersion: 3 as const, catalog: catalog.objects, ...maps, ...measurements, ...versions.read, ...quality } : {}),
    ...(version3 && parsed.limits !== undefined ? { limits: parsed.limits } : {}),
  };
  const read = withProcesses(base, processes, { repository: true });
  const document = !version3 && catalog.found ? asVersion3({ ...read, catalog: catalog.objects, ...maps, ...measurements, ...versions.read, ...quality }) : read;
  const slugs = manifests.map((m) => m.slug);
  const models = Object.fromEntries(manifests.map((m) => [m.slug, m.model.id]));
  const kept = await keptOf(dir, problems, [...unread, ...catalog.excluded], slugs, models, catalog.bytes);
  checkVersionFolders(kept, versions.files, problems);
  await checkAttachments(dir, document, kept, problems);
  return { document: withExcludedCards(document, problems), problems, loose: false, kept };
}

/**
 * `true` si `dir` tiene un `model.bpmn` legible como archivo, o es un repositorio (ADR-029, sin
 * `model.bpmn` en la raíz) — o sea, si reabrir esa carpeta como
 * proyecto (recientes, menú Archivo) va a funcionar. `main.ts` lo usa para no anotar en recientes
 * la carpeta de un `.bpmn` suelto, que prometería un proyecto que no existe (hallazgo 9 del QA).
 */
export async function hasProjectModel(dir: string): Promise<boolean> {
  if (await isRepositoryProcessFolder(dir)) return false;
  try {
    if ((await stat(join(dir, MODEL_FILE))).isFile()) return true;
  } catch (error) {
    // `ENOTDIR` además de `ENOENT` (hallazgo 2 del segundo QA a #323): si `dir` es un ARCHIVO
    // —un `.lila`, o cualquier ruta que el usuario haya elegido—, `stat` de algo "dentro" de él
    // no falla con "no existe" sino con "no es una carpeta". Las dos respuestas significan lo
    // mismo aquí: ahí no hay un `model.bpmn` que reabrir. Sin esto, el error se propagaba crudo
    // hasta el renderer DESPUÉS de una escritura correcta.
    if (!isNotFound(error) && !isNotDirectory(error)) throw error;
  }
  // Un repositorio (ADR-029) no tiene `model.bpmn` en la raíz: sus modelos están en `processes/`.
  try {
    return (await readRepositoryManifestOf(dir)) !== null;
  } catch {
    return false;
  }
}

/** `NotRegularFileError` when `path`, or what it links to, is there and is not a regular file. */
export async function assertNotSpecialTarget(path: string): Promise<void> {
  const info = await stat(path).catch(() => null);
  if (info !== null && !info.isFile()) throw new NotRegularFileError(path);
}

/** `true` si `path` es un archivo regular (no un symlink, no una carpeta). */
async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if (isNotFound(error) || isNotDirectory(error)) return false;
    throw error;
  }
}

/**
 * `true` si anotar `p` en recientes promete un proyecto reabrible. Un `.lila` lo es por
 * construcción (ADR-027: es el proyecto entero en un archivo, no puede existir sin su
 * `model.bpmn` dentro); cualquier otra ruta lo es solo si es una carpeta con `model.bpmn`.
 */
export async function isRecordableProject(p: string): Promise<boolean> {
  return isLilaPath(p) ? true : hasProjectModel(p);
}

interface PendingWrite {
  readonly dest: string;
  /**
   * `null` retira `dest` en vez de escribirlo (#498): al pasar de la versión 1 al repositorio, los
   * archivos del primer proceso se MUEVEN de la raíz a `processes/<slug>/`. Va por el mismo commit
   * con rollback que las escrituras, así que un fallo a mitad de camino los devuelve a su sitio.
   */
  content: string | Uint8Array | null | { readonly copyFrom: CheckedEntry };
  /** Hashes the content as it is written; with `mustMatch`, other bytes than those refuse the write. */
  readonly measure?: { readonly seen: (found: Measured) => void; readonly mustMatch?: string | undefined };
  /** What a `copyFrom` that cannot be read throws: a staged file is not the source of a copy. */
  readonly unreadable?: () => Error;
  /** A removal that is decided inside the commit, when its turn comes: `true` leaves `dest`. */
  readonly stays?: () => Promise<boolean>;
}

/**
 * Phase 1 of a commit: the content of `write` into the temporary file `tmp`. A kept entry of a folder
 * or a staged file is streamed from the very file that was checked (`openChecked`), never held in
 * memory whole, so a folder → folder copy has no size limit (RM-04 § 2.5) and never takes bytes from
 * outside the project. A failed read of it is `E-CAMBIO-EXTERNO`, or `write.unreadable`.
 */
async function writeTemp(tmp: string, write: PendingWrite): Promise<void> {
  const { content, measure } = write;
  if (content === null) return;
  const hash = measure === undefined ? null : createHash('sha256');
  let size = 0;
  const take = (chunk: Uint8Array): void => {
    hash?.update(chunk);
    size += chunk.length;
  };
  if (!(typeof content === 'object' && 'copyFrom' in content)) {
    if (measure === undefined) {
      await writeFile(tmp, content, 'utf8');
      return;
    }
    take(content as Uint8Array);
    await writeFile(tmp, content, { flag: 'wx' });
  } else {
    const entry = content.copyFrom;
    const { handle, info } = await openChecked(entry).catch((error: unknown) => {
      throw write.unreadable?.() ?? error;
    });
    try {
      // A small entry in one read (cheaper for thousands of them); a large one streamed. Either way the
      // temporary file is kept only if the source did not change while it was read.
      if (info.size <= STREAM_FROM) {
        const bytes = await readOpened(entry, handle, info.size);
        await assertUnchangedSinceOpen(entry, handle, info, bytes.length);
        take(bytes);
        await writeFile(tmp, bytes, { flag: 'wx' });
      } else {
        const out = createWriteStream(tmp, { flags: 'wx' });
        await pipeline(
          handle.createReadStream({ autoClose: false }),
          async function* (chunks: AsyncIterable<Buffer>) {
            for await (const chunk of chunks) {
              take(chunk);
              yield chunk;
            }
          },
          out,
        );
        await assertUnchangedSinceOpen(entry, handle, info, out.bytesWritten);
      }
    } catch (error) {
      if ((error as { syscall?: unknown }).syscall === 'read') throw write.unreadable?.() ?? changedInSource(entry.name);
      throw error;
    } finally {
      await handle.close();
    }
  }
  if (hash === null) return;
  const found = { sha256: hash.digest('hex'), size };
  // Chosen to replace an entry because it matched its name, and changed since: nothing is replaced.
  if (measure!.mustMatch !== undefined && found.sha256 !== measure!.mustMatch) throw write.unreadable!();
  measure!.seen(found);
}

/**
 * Phase 1 for every write of a commit: the temporary files, in the order of `writes`. If one fails,
 * those made are removed and nothing has been renamed.
 */
async function writeTemps(dir: string, writes: readonly PendingWrite[], fsImpl: WriteProjectFsImpl, held: LockHeld | undefined): Promise<string[]> {
  await fsImpl.preflighted?.();
  await dropLeftoverTemps(dir, writes, held);
  const asked: Phase = new Map();
  const tmpPaths: string[] = [];
  try {
    for (const write of writes) {
      // A removal has no temporary; the gap keeps `writes` and `tmpPaths` aligned.
      if (write.content === null) {
        tmpPaths.push('');
        continue;
      }
      assertNoLinks(dir, write.dest, asked);
      const tmp = `${write.dest}.tmp-${randomSuffix()}`;
      tmpPaths.push(tmp); // before writing: a temporary file left half-written is removed too
      await writeTemp(tmp, write);
    }
  } catch (error) {
    await dropFiles(dir, tmpPaths);
    throw error;
  }
  return tmpPaths;
}

/** Kept entries larger than this are streamed into a copy rather than read in one go. */
const STREAM_FROM = 8n * 1024n * 1024n;

/**
 * Creates `folders` (parents first) and returns the ones that did not exist, for `removeFolders`.
 * When one cannot be created, those already created are removed.
 */
async function makeFolders(dir: string, folders: Iterable<string>): Promise<string[]> {
  const created: string[] = [];
  const asked: Phase = new Map();
  // Each level is asked for once: a tree of deep folders would otherwise take time in its square.
  const made = new Set<string>();
  try {
    for (const folder of [...folders].sort((a, b) => a.length - b.length)) {
      // One level at a time from `dir`, never `dir` itself: a project folder moved or deleted while
      // it is saved does not come back empty at its old path (#1172).
      const missing: string[] = [];
      for (let path = folder; !made.has(path) && relative(dir, path) !== ''; path = dirname(path)) missing.push(path);
      for (const path of missing.reverse()) {
        assertNoLinks(dir, path, asked);
        await mkdir(path).then(
          () => created.push(path),
          (error: unknown) => {
            if ((error as { code?: unknown }).code !== 'EEXIST') throw error;
          },
        );
        made.add(path);
      }
    }
  } catch (error) {
    await removeFolders(dir, created);
    throw error;
  }
  return created;
}

/** `true` when there is nothing at `dir` any more. */
export async function isGone(dir: string): Promise<boolean> {
  return stat(dir).then(() => false, isNotFound);
}

/** After a refused write: removes the folders it created, deepest first, when they are still empty. */
async function removeFolders(dir: string, created: readonly string[]): Promise<void> {
  const asked: Phase = new Map();
  for (const folder of [...created].reverse()) {
    // Never through a link: an empty folder of the same name behind it is not this save's.
    try {
      assertNoLinks(dir, folder, asked);
      await rmdir(folder);
    } catch {
      // left where it is
    }
  }
}

/**
 * How many names below the project are asked every time: enough for the writer's own layout, but for
 * the last name under `processes/<slug>/runs/` and `records/process-version/<id>/`, asked as `path`.
 */
const ASKED_ALWAYS = 3;

/**
 * The deeper folders one phase of a save found on a way without links, with their identity then
 * (`dev:ino`). Only `assertNoLinks` writes it, and only once it has refused nothing.
 */
type Phase = Map<string, string>;

/**
 * Refuses (`E-SYMLINK`) a symlink on the way from the project folder `dir` to `path`, or `path`
 * being one: asked again before each operation. `dir` and its parents are not asked, a project
 * reached through a link is legitimate. The first `ASKED_ALWAYS` folders, the parent of `path` and
 * `path` are asked every time. The folders between are asked from the parent up, as far as the first
 * one that is still the folder `asked` holds: a link put above it since would show another. All of
 * them at every call would cost a name thousands of folders deep its depth each time.
 *
 * What is seen before a link is reached may be behind it, so it is remembered only when the whole
 * way is good: the rollback and the clean-ups go on after a refusal. Another identity refuses
 * nothing by itself: some file systems answer 0, or a new one at each call.
 * Synchronous: nothing else of this process runs between the answers.
 */
function assertNoLinks(dir: string, path: string, asked: Phase): void {
  const names = relative(dir, path).split(sep);
  let top = dir;
  for (const name of names.slice(0, -1).slice(0, ASKED_ALWAYS)) lstatNoLink((top = join(top, name)));
  const seen: [string, string][] = [];
  for (let folder = dirname(path), depth = names.length - 1; depth > ASKED_ALWAYS; folder = dirname(folder), depth--) {
    const info = lstatNoLink(folder);
    const now = `${info?.dev}:${info?.ino}`;
    const known = asked.get(folder);
    if (known === now) break;
    if (known !== undefined) asked.clear(); // something was swapped: every folder above is asked again
    seen.push([folder, now]);
  }
  lstatNoLink(path);
  for (const [folder, now] of seen) asked.set(folder, now);
}

/**
 * Removes the temporaries or previous copies `paths` (`''` is none), leaving any behind a symlink.
 * Four at a time, as Node does them anyway: each is asked about right before it goes, not all of
 * them before the first.
 */
async function dropFiles(dir: string, paths: readonly string[]): Promise<void> {
  const asked: Phase = new Map();
  const rest = paths.values();
  const drop = async (): Promise<void> => {
    for (const path of rest) {
      if (path === '') continue;
      try {
        assertNoLinks(dir, path, asked);
        await unlink(path);
      } catch {
        // left where it is
      }
    }
  };
  await Promise.all([drop(), drop(), drop(), drop()]);
}

function randomSuffix(): string {
  return `${process.pid}-${crypto.randomUUID()}`;
}

export interface WriteProjectOptions {
  /**
   * `true` cuando esta escritura es un "Guardar como" hacia una carpeta recién elegida (no la
   * activa hasta ahora): dispara la comprobación de "carpeta ocupada" (ver `assertFolderNotOccupied`).
   * Un guardado normal a la carpeta ya activa no la necesita (y no debe bloquear el caso legítimo
   * de "abrí una carpeta con un `model.bpmn` puesto a mano y ahora guardo ahí").
   */
  readonly saveAs?: boolean;
  /**
   * `true` para saltar la detección de cambios externos (OP-14, incremento 2): ver
   * `assertNoExternalChanges`.
   */
  readonly overwrite?: boolean;
  /**
   * `.bpmn` donde va el XML del modelo (LILA-072, hallazgo 7 del QA). Por defecto `model.bpmn`;
   * un proyecto abierto por otro `.bpmn` de la misma carpeta (doble clic en `ventas.bpmn`) guarda
   * en ESE archivo, no en el `model.bpmn` de al lado, que se quedaría con el diagrama equivocado.
   * `main.ts` valida que sea un nombre plano `.bpmn` dentro de `dir` antes de llegar aquí.
   * Un `modelFile` distinto de `model.bpmn` implica `diagramOnly` (LILA-206): el manifiesto
   * describe solo el `model.bpmn`, así que no se reescribe por guardar otro diagrama al lado.
   */
  readonly modelFile?: string;
  /**
   * `true` cuando lo abierto es un diagrama suelto (`readProjectFolder(...).loose`): un `.bpmn`
   * distinto del `model.bpmn` de su carpeta, sea esa carpeta un proyecto Lila o no. Entonces se
   * escribe SOLO ese `.bpmn` — ni manifiesto, ni escenarios, ni corridas: un guardado normal no
   * puede sembrar `~/Descargas` con cuatro archivos que el usuario no pidió, ni pisar el manifiesto
   * del proyecto de al lado. «Guardar como» crea el proyecto completo en la carpeta que el usuario
   * elija (ahí `saveAs: true` y sin `diagramOnly`).
   */
  readonly diagramOnly?: boolean;
  /**
   * The kept entries of the source a copy carries (RM-04 § 9.1, § 14): every one is written as a
   * file, placed as `placeKeptEntries` places it in an archive, and every catalog object that was not
   * changed is written with the bytes it was read from (`objects`). A write that passes `kept` is a
   * copy: before anything touches the disk it refuses names that would collide in a folder
   * (`LILA-NAME-CLASH`), and the files the writer owns that the copy does not write are removed from
   * a destination that holds a project (it is replaced whole); foreign files stay.
   * `keptFromPreserved` builds it from an archive's `preserved`. A save in place passes none.
   */
  readonly kept?: KeptEntries;
  /**
   * Attachment entries added in the session, or removed by one of its saves (RM-04 § 14.2): entry name
   * of § 2.2 → its bytes, or a checked file to stream them from. One is written only if `document`
   * refers to it and what the save keeps or carries does not have it, or has it with bytes that do not
   * match its name while these do.
   */
  readonly staged?: ReadonlyMap<string, Uint8Array | CheckedEntry>;
  /**
   * The document as last read from, or written to, this destination (§ 4.3): a save in place removes
   * the entries it referred to and nothing refers to now. Without it, nothing is removed. A copy
   * ignores it.
   */
  readonly baseline?: ProjectDocument | null;
  /** § 4.3, the explicit clean-up: a save in place also removes the entries nothing refers to. */
  readonly prune?: boolean;
  /**
   * Runs in a save in place that may remove attachment entries, holding the lock and before anything
   * is written, with each of them as the destination has it now: a caller that owes an undo copies
   * them (§ 5.2). A folder may still keep some (§ 4.3, condition 3). Throwing refuses the save.
   */
  readonly beforeRemove?: (entries: ReadonlyMap<string, Uint8Array | CheckedEntry>) => Promise<void>;
}

/** What a save did with the attachments (RM-04 § 14.2): entry names, each list sorted. */
export interface WriteReport {
  /** In place, what this save added or replaced; in a copy, every entry of § 2.2 it wrote. */
  readonly attachmentsWritten: readonly string[];
  /** Removed by § 4.3; always empty in a copy. */
  readonly attachmentsRemoved: readonly string[];
  /** Named by a valid field and not in the result. */
  readonly attachmentsNotIncluded: readonly string[];
  /** Hashed or measured by this save and not what a field says (V3, V4). Written or kept as found. */
  readonly attachmentsDamaged: readonly string[];
  /**
   * #1367: entries of a `.lila` that do not match their CRC-32 and that this write kept as found,
   * under a valid one: nothing reports them after it. By their name in the file written; only when
   * there are any.
   */
  readonly damagedCarried?: readonly string[];
}

/** The hash and length of bytes a save read or wrote. */
export interface Measured {
  readonly sha256: string;
  readonly size: number;
}

/** Whether `found` are the bytes `entry` is named after. */
export const matchesName = (entry: string, found: Measured): boolean => entry.startsWith(`attachments/${found.sha256}`);

/** The `WriteReport` of a save of `document` whose result holds the entries `has` says. */
export function writeReport(
  document: ProjectDocument,
  written: Iterable<string>,
  removed: Iterable<string>,
  has: (entry: string) => boolean,
  measured: ReadonlyMap<string, Measured>,
): WriteReport {
  const notIncluded = new Set<string>();
  const damaged = new Set<string>();
  for (const [entry, found] of measured) if (!matchesName(entry, found)) damaged.add(entry);
  for (const object of document.catalog ?? []) {
    const ref = attachmentOf(object);
    if (ref === null) continue;
    if (!has(ref.file)) notIncluded.add(ref.file);
    else if ((measured.get(ref.file)?.size ?? ref.size) !== ref.size) damaged.add(ref.file);
  }
  return {
    attachmentsWritten: [...written].sort(),
    attachmentsRemoved: [...removed].sort(),
    attachmentsNotIncluded: [...notIncluded].sort(),
    attachmentsDamaged: [...damaged].sort(),
  };
}

const NO_REPORT: WriteReport = { attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: [], attachmentsDamaged: [] };

/** A staged file a save needs and cannot read (`LILA-ATTACHMENT`, `unreadable`), said by what uses it. */
export function unreadableAttachment(document: ProjectDocument, entry: string): AttachmentError {
  const users = (document.catalog ?? []).filter((object) => referredEntries([object])(entry));
  const name = users.map((object) => attachmentOf(object)?.name).find((found) => found !== undefined);
  return new AttachmentError({
    reason: 'unreadable',
    entry,
    ...(name === undefined ? {} : { name }),
    documents: users.map((object) => `${object.type}/${object.id}`),
  });
}

/** The names of `staged` a save of `document` considers: entries of § 2.2 that it refers to. */
export function stagedFor(document: ProjectDocument, staged: ReadonlyMap<string, unknown> | undefined): string[] {
  if (staged === undefined || staged.size === 0) return [];
  const referred = referredEntries(document.catalog ?? []);
  return [...staged.keys()].filter((name) => isAttachmentEntry(name) && referred(name)).sort();
}

/** The hash of the checked file `entry`, streamed, or `null` when it cannot be read. */
async function measureChecked(entry: CheckedEntry): Promise<Measured | null> {
  try {
    const { handle } = await openChecked(entry);
    try {
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
        hash.update(chunk);
        size += chunk.length;
      }
      return { sha256: hash.digest('hex'), size };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

const measureBytes = (bytes: Uint8Array): Measured => ({ sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length });

/** The hash of a staged source, or `null` when its file cannot be read. */
const measureStaged = (source: Uint8Array | CheckedEntry): Promise<Measured | null> =>
  source instanceof Uint8Array ? Promise.resolve(measureBytes(source)) : measureChecked(source);

/** Whether a staged source can be opened, without reading it. */
async function isReadable(source: Uint8Array | CheckedEntry): Promise<boolean> {
  if (source instanceof Uint8Array) return true;
  return openChecked(source).then(
    ({ handle }) => handle.close().then(() => true),
    () => false,
  );
}

/** The hash of the regular file at `path` of a destination, or `null` when there is none. */
async function measureDestination(name: string, path: string): Promise<Measured | null> {
  let info;
  try {
    info = await lstat(path, { bigint: true });
  } catch (error) {
    if (isNotFound(error) || isNotDirectory(error)) return null;
    throw error;
  }
  if (!info.isFile()) return null;
  const found = await measureChecked({ name, path, dev: info.dev, ino: info.ino });
  if (found === null) throw new ProjectIOError('E-CAMBIO-EXTERNO', `"${name}" no se pudo leer en el destino; no se escribió nada.`);
  return found;
}

/** The write of the staged `source` over or into `name` under `dir`. */
function stagedWrite(
  dir: string,
  document: ProjectDocument,
  name: string,
  source: Uint8Array | CheckedEntry,
  measured: Map<string, Measured>,
  mustMatch?: string,
): PendingWrite {
  return {
    dest: join(dir, ...name.split('/')),
    content: source instanceof Uint8Array ? source : { copyFrom: source },
    measure: { seen: (found) => measured.set(name, found), mustMatch },
    unreadable: () => unreadableAttachment(document, name),
  };
}

/**
 * What a copy carries besides the document (RM-04 § 14, `WriteProjectOptions.kept`, without the
 * `baseline` of session 13). `slugs` and `models` are what the source's manifest listed, as in
 * `LilaPreserved`: `placeKeptEntries` needs them to move an entry with its process.
 */
export interface KeptEntries {
  readonly names: readonly string[];
  /** The bytes of kept entry `name`, or `null` when the source no longer has it. */
  readonly source: (name: string) => Promise<Uint8Array | null>;
  /**
   * Kept entry `name` of a source folder as checked (`CheckedEntry`), or `null` when the source no
   * longer has it. When given, the writer streams the file it checked into the copy instead of
   * reading `source` whole, so an entry of any size is carried (`keptFromFolder`).
   */
  readonly copyFrom?: (name: string) => Promise<CheckedEntry | null>;
  /** As `LilaPreserved.objects`: entry name → the bytes a loaded catalog object was read from. */
  readonly objects: ReadonlyMap<string, Uint8Array>;
  readonly slugs: readonly string[];
  readonly models?: Readonly<Record<string, string>>;
  /**
   * The cards of `objects` this session never read or wrote (RM-09 § 3.3): the copy carries each one
   * the document does not hold, with its files, instead of taking it for a deleted one.
   */
  readonly unseen?: ReadonlySet<string>;
}

/** The kept entries of an archive (`readLilaFile`'s `preserved`), bytes in memory. */
export function keptFromPreserved(preserved: LilaPreserved): KeptEntries {
  assertNotSkipped(preserved);
  const { entries } = preserved;
  return {
    names: Object.keys(entries),
    source: async (name) => (Object.hasOwn(entries, name) ? (entries[name] as Uint8Array) : null),
    objects: new Map(Object.entries(preserved.objects)),
    slugs: preserved.slugs,
    ...(preserved.models === undefined ? {} : { models: preserved.models }),
  };
}

/**
 * A kept entry of a source folder as `checkKeptEntry` found it: a regular file reached without
 * crossing a symlink, and its identity then. The bytes a copy takes are those of this very file
 * (`openChecked`), never of whatever the path names later.
 */
export interface CheckedEntry {
  readonly name: string;
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

/**
 * The kept entries of the folder `dir` (RM-04 § 9.1, § 14): the files under the layout the reader
 * did not load, sorted by name. A listing only: it records nothing (no snapshot, so it never hides
 * an external change from the next save); a caller that already read the folder uses `kept.entries`.
 */
export async function listKeptEntries(dir: string): Promise<KeptEntry[]> {
  return readQuietly(async () => [...(await readProjectFolder(dir)).kept.entries]);
}

/** `true` when this process read or wrote entry `name` of the folder `dir` as a card, object or map. */
function ownsFile(dir: string, name: string): boolean {
  return catalogObjectFiles.has(join(dir, ...name.split('/')));
}

/** A plain `Uint8Array` view of `buffer`, as an archive's bytes are, without copying. */
function asBytes(buffer: Buffer): Uint8Array {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/** `true` when `name` follows the rules of an archive entry name, with no NUL and no empty or `.` segment. */
function isKeptName(name: string): boolean {
  try {
    assertSafeEntryName(name);
  } catch {
    return false;
  }
  return !name.includes('\0') && !name.split('/').some((segment) => segment === '' || segment === '.');
}

/**
 * Kept entry `name` of `dir`, checked: `E-ARGUMENTO` for a name outside the grammar, `E-SYMLINK`
 * when the file or a folder on its way is a symlink (never followed), `null` when there is no
 * regular file there any more.
 */
export async function checkKeptEntry(dir: string, name: string): Promise<CheckedEntry | null> {
  if (!isKeptName(name)) throw new ProjectIOError('E-ARGUMENTO', `"${name}" no es el nombre de una entrada conservada de la carpeta.`);
  let path = dir;
  let info;
  for (const segment of name.split('/')) {
    path = join(path, segment);
    try {
      info = await lstat(path, { bigint: true });
    } catch (error) {
      if (isNotFound(error) || isNotDirectory(error)) return null;
      throw error;
    }
    if (info.isSymbolicLink()) {
      throw new ProjectIOError('E-SYMLINK', `"${name}" es o atraviesa un symlink; no se sigue para no salir de la carpeta autorizada.`);
    }
  }
  return info !== undefined && info.isFile() ? { name, path, dev: info.dev, ino: info.ino } : null;
}

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
/** A FIFO put where a file was checked would otherwise block the open until somebody writes to it. */
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;

/** `E-CAMBIO-EXTERNO` for kept entry `name`, which changed in the source after it was checked. */
function changedInSource(name: string): ProjectIOError {
  return new ProjectIOError('E-CAMBIO-EXTERNO', `"${name}" cambió en el origen de la copia mientras se copiaba; no se escribió nada.`);
}

/**
 * The checked file `entry`, opened: without following a final symlink (`E-SYMLINK`), and refused
 * (`E-CAMBIO-EXTERNO`) unless it is the very file the check saw (same device and inode), so a folder
 * on the way swapped for a symlink cannot bring bytes from outside the project either. Gone or
 * unreadable since the check is `E-CAMBIO-EXTERNO` too.
 */
export async function openChecked(entry: CheckedEntry): Promise<{ handle: FileHandle; info: BigIntStats }> {
  let handle: FileHandle;
  try {
    handle = await open(entry.path, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'ELOOP') {
      throw new ProjectIOError('E-SYMLINK', `"${entry.name}" es un symlink; no se sigue para no salir de la carpeta autorizada.`);
    }
    // A file that cannot be read is found here, when a copy reaches it, not on opening the folder
    // (checking every kept entry for that on opening would triple the cost of the listing).
    if (code === 'EACCES' || code === 'EPERM') {
      throw new ProjectIOError('E-CAMBIO-EXTERNO', `"${entry.name}" no se pudo leer en el origen de la copia (${String(code)}); no se escribió nada.`);
    }
    throw changedInSource(entry.name);
  }
  const info = await handle.stat({ bigint: true }).catch(() => null);
  if (info === null || !info.isFile() || info.dev !== entry.dev || info.ino !== entry.ino) {
    await handle.close();
    throw changedInSource(entry.name);
  }
  return { handle, info };
}

/**
 * The bytes of the open file `handle`, opened at `size` bytes: read into a buffer one byte larger,
 * so a file that grew shows as more bytes than `size` (`assertUnchangedSinceOpen` refuses it).
 * Without `FileHandle.readFile`, which would `fstat` once more. A failed read is `E-CAMBIO-EXTERNO`.
 */
async function readOpened(entry: CheckedEntry, handle: FileHandle, size: bigint): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(Number(size) + 1);
  let taken = 0;
  try {
    for (;;) {
      // One read is capped: Node aborts the process on a length past the 32-bit signed range.
      const { bytesRead } = await handle.read(buffer, taken, Math.min(buffer.length - taken, 2 ** 30), taken);
      taken += bytesRead;
      if (bytesRead === 0 || taken === buffer.length) break;
    }
  } catch {
    throw changedInSource(entry.name);
  }
  return buffer.subarray(0, taken);
}

/**
 * `E-CAMBIO-EXTERNO` unless the open file `handle` is still as it was opened (`info`) once its bytes
 * were taken: the same size, modification and change times (nanoseconds), and `taken` bytes, all
 * of them. A file truncated, grown or rewritten in place during the copy is never written torn.
 */
async function assertUnchangedSinceOpen(entry: CheckedEntry, handle: FileHandle, info: BigIntStats, taken: number): Promise<void> {
  const now = await handle.stat({ bigint: true }).catch(() => null);
  const same = now !== null && now.size === info.size && now.mtimeNs === info.mtimeNs && now.ctimeNs === info.ctimeNs;
  if (!same || BigInt(taken) !== info.size) throw changedInSource(entry.name);
}

/** The bytes of the checked file `entry` (`openChecked`); a failed read is `E-CAMBIO-EXTERNO`. */
export async function readChecked(entry: CheckedEntry): Promise<Uint8Array> {
  const { handle, info } = await openChecked(entry);
  try {
    const bytes = await readOpened(entry, handle, info.size);
    await assertUnchangedSinceOpen(entry, handle, info, bytes.length);
    return asBytes(bytes);
  } finally {
    await handle.close();
  }
}

/**
 * `ReadVersionFile` over the kept entries of the folder `dir` read as `kept`. A link, at the end or
 * on the way, was never kept and one put there since is not followed: the file is not there.
 */
export function folderVersionReader(dir: string, kept: Pick<FolderKept, 'entries'>): ReadVersionFile {
  const listed = new Set(kept.entries.map((entry) => entry.file));
  return async (version, name) => {
    const file = `${VERSIONS_DIR}/${version}/${name}`;
    if (!listed.has(file)) return null;
    try {
      const entry = await checkKeptEntry(dir, file);
      return entry === null ? null : await readChecked(entry);
    } catch (error) {
      if (error instanceof ProjectIOError && error.code === 'E-SYMLINK') return null;
      throw error;
    }
  };
}

/**
 * The bytes of kept entry `name` of the folder `dir` (RM-04 § 14), only for a name the folder lists
 * as kept (`listKeptEntries`; `E-ARGUMENTO` otherwise). A symlink, at the end or on the way, is
 * `E-SYMLINK`; a file that is not there any more is `E-SIN-MODELO`, with its name.
 */
export async function readKeptEntry(dir: string, name: string): Promise<Uint8Array> {
  const notKept = (): ProjectIOError => new ProjectIOError('E-ARGUMENTO', `"${name}" no es el nombre de una entrada conservada de la carpeta.`);
  if (!isKeptName(name)) throw notKept();
  const listed = (await listKeptEntries(dir)).some((entry) => entry.file === name);
  const entry = await checkKeptEntry(dir, name);
  if (entry === null) throw new ProjectIOError('E-SIN-MODELO', `Falta "${name}" en la carpeta del proyecto: ${dir}`);
  if (!listed) throw notKept();
  return readChecked(entry);
}

/**
 * `LILA-ENTRY-PATH` when the folder read as `kept` holds something no copy can carry (an unreadable
 * folder or file, a name with `\`, reported on open): the copy is refused rather than leave it out.
 */
function assertCarriable(kept: FolderKept, to: string): void {
  const first = kept.uncarried[0];
  if (first === undefined) return;
  throw new ProjectFormatError(
    'LILA-ENTRY-PATH',
    `the copy to ${to} was not written: "${first}" could not be read or its name cannot be copied (see the problems shown on opening), and the copy would leave it out. Fix or rename it in the source, then save again.`,
  );
}

/**
 * What a folder → folder copy carries (`WriteProjectOptions.kept`) from the folder `dir` read as
 * `kept` (`readProjectFolder`): every kept entry is checked (`checkKeptEntry`) and the file checked
 * is streamed into the copy, so an entry of any size is carried (RM-04 § 2.5: the folder form has no
 * limit); unchanged catalog objects keep the bytes they were read from. Refuses at once
 * (`LILA-ENTRY-PATH`) when the folder holds something no copy can carry (`FolderKept.uncarried`).
 */
export function keptFromFolder(dir: string, kept: FolderKept): KeptEntries {
  assertCarriable(kept, 'a folder');
  return {
    names: kept.entries.map((entry) => entry.file),
    source: async (name) => {
      const entry = await checkKeptEntry(dir, name);
      return entry === null ? null : readChecked(entry);
    },
    copyFrom: (name) => checkKeptEntry(dir, name),
    objects: kept.objects,
    slugs: kept.slugs,
    models: kept.models,
    unseen: new Set([...kept.objects.keys()].filter((name) => isVersionCardPath(name) && !ownsFile(dir, name))),
  };
}

/**
 * What a folder → `.lila` copy carries (`writeLilaFile(…, { saveAs: true, preserved })`) from the
 * folder `dir` read as `kept`, for `document`. Refuses (`LILA-ENTRY-PATH`) when the folder holds
 * something no copy can carry (`FolderKept.uncarried`). Before reading any byte it refuses with
 * `E-LIMITE-ARCHIVO` where the listed sizes alone already decide (RM-04 § 10.1): one entry of
 * `ARCHIVE_BYTES` or more (named), the entries under `attachments/` — the only ones the archive
 * stores uncompressed — reaching `ARCHIVE_BYTES` together, or the document's entries and the kept
 * ones reaching `ARCHIVE_ENTRIES`. Otherwise it reads every kept entry as checked (a change since
 * is `E-CAMBIO-EXTERNO`, a symlink `E-SYMLINK`), and `encodeLila`'s exact check decides on the
 * archive as it would be written.
 */
export async function preservedFromFolder(dir: string, kept: FolderKept, document: ProjectDocument): Promise<LilaPreserved> {
  assertCarriable(kept, 'a .lila');
  const tooLarge = (why: string): ProjectIOError =>
    new ProjectIOError(
      'E-LIMITE-ARCHIVO',
      // The text `asProjectIOError` gives `LILA-ARCHIVE-LIMIT`, then what decided it.
      `Este proyecto sería demasiado grande para un archivo .lila (2 GiB y 65 535 entradas como máximo); no se escribió nada. Guardarlo como carpeta no tiene ese límite. ${why}.`,
    );
  const huge = kept.entries.find((entry) => entry.size >= ARCHIVE_BYTES);
  if (huge !== undefined) throw tooLarge(`"${huge.file}" pesa ${huge.size} bytes`);
  const stored = kept.entries.filter((entry) => entry.file.startsWith('attachments/')).reduce((sum, entry) => sum + entry.size, 0);
  if (stored >= ARCHIVE_BYTES) throw tooLarge(`Los archivos de attachments/ suman ${stored} bytes`);
  const count = new Set([...documentNames(document, kept.objects), ...kept.entries.map((entry) => entry.file)]).size;
  if (count >= ARCHIVE_ENTRIES) throw tooLarge(`Tendría ${count} entradas`);
  // Without a prototype: an entry may be called `__proto__` or `constructor` (#762).
  const entries = Object.create(null) as Record<string, Uint8Array>;
  for (const { file } of kept.entries) {
    const entry = await checkKeptEntry(dir, file);
    if (entry === null) throw new ProjectIOError('E-CAMBIO-EXTERNO', `"${file}" ya no está en el origen de la copia; no se escribió nada.`);
    entries[file] = await readChecked(entry);
  }
  const objects = Object.create(null) as Record<string, Uint8Array>;
  for (const [name, bytes] of kept.objects) objects[name] = bytes;
  const preserved = { entries, objects, slugs: kept.slugs, ...(kept.slugs.length > 0 ? { models: kept.models } : {}) };
  const seen = versionCardPaths(document);
  for (const name of kept.objects.keys()) if (ownsFile(dir, name)) seen.add(name);
  return keepUnseenVersions(preserved, seen);
}

export { MAX_SEGMENT_BYTES, TEMP_SUFFIX_BYTES };

/** Why no folder can hold `name` (RM-04 § 9.1, "Names a folder cannot hold"), or `null` when it can. */
function unholdable(name: string): string | null {
  if (name.includes('\0')) return 'holds a NUL character (U+0000)';
  const segments = folderEntryPath(name).split('/');
  if (segments.some((segment) => Buffer.byteLength(segment) > SEGMENT_BYTES)) return `has a part longer than ${SEGMENT_BYTES} bytes`;
  if (Buffer.byteLength(segments.at(-1)!) > MAX_SEGMENT_BYTES) return `has a file name longer than ${MAX_SEGMENT_BYTES} bytes`;
  return null;
}

/** Characters Windows does not allow in a name; `\` is refused by the entry-name rules already. */
const WINDOWS_CHARACTERS = /[\u0000-\u001f<>:"|?*]/;
/** A Windows device name, also with an extension, and with spaces before it. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(\.|$)/i;

/**
 * For `platform` `win32`, the paths inside `name` (up to and including each segment) that Windows
 * cannot hold (#977, RM-04 § 9.1): a device name, a final dot or space, or a character it does not
 * allow. None on any other platform.
 */
export function windowsUnholdable(name: string, platform: NodeJS.Platform): string[] {
  if (platform !== 'win32') return [];
  const segments = folderEntryPath(name).split('/');
  return segments.flatMap((segment, i) =>
    WINDOWS_CHARACTERS.test(segment) || /[. ]$/.test(segment) || WINDOWS_DEVICE.test(segment) ? [segments.slice(0, i + 1).join('/')] : [],
  );
}

/** How many names the refusal lists. */
const WINDOWS_LISTED = 10;

/** `LILA-ENTRY-PATH` for names Windows cannot hold: `listed` are the first of them, `more` the rest. */
export class WindowsNamesError extends ProjectFormatError {
  readonly listed: string;
  readonly more: number;

  constructor(names: readonly string[]) {
    const listed = names.slice(0, WINDOWS_LISTED).map((name) => JSON.stringify(name)).join(', ');
    const more = Math.max(0, names.length - WINDOWS_LISTED);
    super(
      'LILA-ENTRY-PATH',
      `nothing was written to the folder: Windows cannot hold these names: ${listed}${more > 0 ? ` and ${more} more` : ''} ` +
        '(a reserved device name such as CON or NUL, a final dot or space, or one of < > : " | ? * or a control character). ' +
        'Rename them, or save the project as a .lila file, which keeps them.',
    );
    this.listed = listed;
    this.more = more;
  }
}

/**
 * `WindowsNamesError` when a write into `dir` on Windows would create a name it cannot hold. A name
 * the folder already lists is held, so a save over an existing project does not start to fail.
 */
async function assertWindowsHolds(dir: string, names: readonly string[], platform: NodeJS.Platform): Promise<void> {
  const refused: string[] = [];
  for (const name of names) {
    for (const path of windowsUnholdable(name, platform)) {
      // Listed, never looked up by name: on Windows a lookup of `NUL` may answer for the device.
      const entries = await readdir(join(dir, dirname(path))).catch(() => []);
      if (entries.some((entry) => entry.toUpperCase() === basename(path).toUpperCase())) continue;
      refused.push(name);
      break;
    }
  }
  if (refused.length > 0) throw new WindowsNamesError(refused);
}

/**
 * A failed copy into `dir`: the system's `ENAMETOOLONG` as `LILA-ENTRY-PATH` (RM-04 § 9.1), naming
 * the path inside `dir` when the system gives it; anything else as it is. How long a path may be
 * depends on the destination, so only the system can tell.
 */
function asPathTooLong(dir: string, error: unknown): unknown {
  const { code, path } = (error ?? {}) as { code?: unknown; path?: unknown };
  if (code !== 'ENAMETOOLONG') return error;
  const inside = typeof path === 'string' ? relative(dir, path).replace(/\.(tmp|prev)-\d+-[0-9a-f-]{36}$/, '') : '';
  const named = inside === '' || inside.startsWith('..') ? 'a path' : `the path ${JSON.stringify(inside.split(sep).join('/'))}`;
  return new ProjectFormatError(
    'LILA-ENTRY-PATH',
    `the copy to a folder was not written: ${named} is too long for the destination. Choose a folder with a shorter path, or a shorter name, then save again.`,
  );
}

/** What a copy writes besides the document, worked out before the disk is touched. */
interface CopyPlan {
  /** Every name the copy writes, document files and kept entries, relative, in canonical order. */
  readonly names: readonly string[];
  /** The kept entries, as writes. */
  readonly writes: readonly PendingWrite[];
  /**
   * The folders the kept entries need, from the shallowest. Asked for only after `copyRemovals` has
   * looked up every name on disk, so one too long for the destination is refused before (#1079).
   */
  readonly folders: () => readonly string[];
  readonly objects: ReadonlyMap<string, Uint8Array>;
  /** What the save reports about its attachments, once committed. */
  readonly report: () => WriteReport;
}

/**
 * The plan of a copy of `document` with `kept` into `dir` (RM-04 § 9.1): the names the document
 * writes in canonical order (RM-04 § 2.7, as `encodeLila` lists them), the kept entries placed by
 * `placeKeptEntries` (`LILA-ENTRY-PATH` as in an archive), the refusal of names no folder can hold
 * (`LILA-ENTRY-PATH`, `unholdable`) or that collide in one (`LILA-NAME-CLASH`), and the bytes of every kept entry, read from the source: one the
 * source no longer has refuses the copy. Nothing is written.
 */
async function planCopy(dir: string, document: ProjectDocument, kept: KeptEntries, staged: WriteProjectOptions['staged']): Promise<CopyPlan> {
  const version = formatVersionOf(document);
  const excluded = excludedMeasurementEntry(document, (name) => kept.names.includes(name));
  if (excluded !== undefined) throw new ExcludedMeasurementsError('E-DOCUMENTO', excluded);
  const keptNames = new Set(kept.names);
  const refused = refusedQualityFile(document, (entry) => keptNames.has(entry), (entry) => kept.objects.get(entry));
  if (refused !== null) throw new ProjectIOError('E-DOCUMENTO', refusedQuality(refused.entry, refused.why));
  const card = excludedVersionEntry(document, (name) => kept.names.includes(name));
  if (card !== undefined) throw new ProjectIOError('E-DOCUMENTO', excludedVersion(card));
  const names = documentNames(document, kept.objects);
  const slugs = version === 1 ? [] : processesOf(document).map((p) => p.slug);
  const written = new Set(names);
  // A deleted version is not carried (RM-09 § 3.3); a card never seen is, and so are its files.
  const contents = versionContentFiles(document)!;
  const held = versionCardPaths(document);
  const deleted = deletedVersionFiles(document, [...kept.objects].filter(([name]) => !kept.unseen?.has(name)));
  const carried = [...kept.names, ...[...(kept.unseen ?? [])].filter((name) => !held.has(name))].filter(
    (name) => !deleted.has(name) && !contents.has(name),
  );
  const placed = placeKeptEntries(carried, kept, { version, slugs, survivor: survivorOf(document, kept) }, written);
  names.push(...placed.map(([target]) => target));
  const added = stagedFor(document, staged);
  const listed = new Set(names);
  names.push(...added.filter((name) => !listed.has(name)));
  const nowhere = placed.find(([target]) => folderEntryPath(target) === '');
  if (nowhere !== undefined) {
    throw new ProjectFormatError('LILA-ENTRY-PATH', `the copy to a folder was not written: the entry ${JSON.stringify(nowhere[1])} names no file in a folder.`);
  }
  for (const name of names) {
    const why = unholdable(name);
    if (why === null) continue;
    throw new ProjectFormatError(
      'LILA-ENTRY-PATH',
      `the copy to a folder was not written: the entry ${JSON.stringify(name)} ${why}, so no folder can hold it. Rename or remove it in the source, then save again.`,
    );
  }
  const clash = folderNameClash(names);
  if (clash !== null) {
    throw new ProjectFormatError(
      'LILA-NAME-CLASH',
      `the copy to a folder was not written: "${clash[0]}" and "${clash[1]}" would be the same file on many systems (they differ only in letter case or Unicode form). Rename or remove one of them in the source, then save again.`,
    );
  }
  // Attachment entries go first (§ 14.2, "Commit order"): a crash leaves at most unreferenced ones.
  const attachments: PendingWrite[] = [];
  const others: PendingWrite[] = [];
  const paths: { readonly path: string; readonly dest: string }[] = [];
  const referred = referredEntries(document.catalog ?? []);
  const measured = new Map<string, Measured>();
  const wrote: string[] = [];
  const stayed: string[] = [];
  const considered = new Set(added);
  const contentOf = async (source: string): Promise<PendingWrite['content']> => {
    if (kept.copyFrom === undefined) return kept.source(source);
    const from = await kept.copyFrom(source);
    return from === null ? null : { copyFrom: from };
  };
  const carriedFrom = new Map<string, string>();
  for (const [target, source] of placed) {
    if (considered.has(target)) {
      carriedFrom.set(target, source);
      continue;
    }
    const content = await contentOf(source);
    if (content === null) {
      throw new ProjectIOError('E-CAMBIO-EXTERNO', `"${source}" ya no está en el origen de la copia; no se escribió nada.`);
    }
    // Written where the folder path lands (`maps//x.json` at `maps/x.json`); the clash check above
    // compared those paths.
    const entry = folderEntryPath(target);
    const dest = join(dir, ...entry.split('/'));
    paths.push({ path: entry, dest });
    const write: PendingWrite = { dest, content };
    if (!entry.startsWith('attachments/')) {
      others.push(write);
      continue;
    }
    if (!isAttachmentEntry(entry)) {
      attachments.push(write);
      continue;
    }
    wrote.push(entry);
    // Hash-verified on the way (§ 9.1): a mismatch is copied as found and reported.
    const seen = (found: Measured): void => void measured.set(entry, found);
    attachments.push({ ...write, ...(referred(entry) ? { measure: { seen } } : {}) });
  }
  // The staged ones: what the copy carries if it matches its name, else the staged bytes if they do,
  // else a right file the destination already has, else what is carried as found, else the staged
  // bytes as found.
  for (const name of added) {
    const source = staged!.get(name)!;
    const from = carriedFrom.get(name);
    const content = from === undefined ? null : await contentOf(from);
    const dest = join(dir, ...name.split('/'));
    paths.push({ path: name, dest });
    const carry = (): void => {
      wrote.push(name);
      const seen = (found: Measured): void => void measured.set(name, found);
      attachments.push({ dest, content, measure: { seen } });
    };
    const stage = (mustMatch?: string): void => {
      wrote.push(name);
      attachments.push(stagedWrite(dir, document, name, source, measured, mustMatch));
    };
    if (content !== null) {
      const found = typeof content === 'object' && 'copyFrom' in content ? await measureChecked(content.copyFrom) : measureBytes(content as Uint8Array);
      if (found !== null && matchesName(name, found)) {
        carry();
        continue;
      }
    }
    const there = await measureDestination(name, dest);
    if (content === null && there === null) {
      if (!(await isReadable(source))) throw unreadableAttachment(document, name);
      stage();
      continue;
    }
    const found = await measureStaged(source);
    if (found !== null && matchesName(name, found)) stage(found.sha256);
    else if (there !== null && matchesName(name, there)) {
      stayed.push(name);
      measured.set(name, there);
    } else if (found === null) throw unreadableAttachment(document, name);
    else if (content !== null) carry();
    else stage();
  }
  const report = (): WriteReport => {
    const has = new Set([...wrote, ...stayed]);
    return writeReport(document, wrote, [], (entry) => has.has(entry), measured);
  };
  return {
    names,
    writes: [...attachments, ...others],
    folders: () => foldersOf(paths),
    objects: kept.objects,
    report,
  };
}

/** What a save in place does with the attachment entries. */
interface AttachmentPlan {
  /** Staged entries the folder already holds right: not written. */
  readonly right: readonly string[];
  /** New and replaced entries: before every other write. */
  readonly writes: readonly PendingWrite[];
  /** The entries § 4.3 may remove: after every other write, each decided again inside the commit. */
  readonly removals: readonly PendingWrite[];
  /** The files written and removed, once committed: this process's own changes, for the snapshots. */
  readonly changed: () => string[];
  readonly report: () => WriteReport;
}

/**
 * Every `catalog/**\/*.json` of `dir`, loaded or not, as it is now (§ 4.3, condition 3). Whatever
 * cannot be vouched for has no text, so that nothing is removed: a symlink, a folder or file that
 * cannot be read, something that is not a regular file.
 */
async function freshCatalog(dir: string): Promise<UnloadedCatalogFile[]> {
  let top;
  try {
    top = await lstat(join(dir, CATALOG_DIR));
  } catch (error) {
    return isNotFound(error) ? [] : [{ file: CATALOG_DIR, text: null }];
  }
  if (!top.isDirectory()) return [{ file: CATALOG_DIR, text: null }];
  const files: UnloadedCatalogFile[] = [];
  const folders: string[] = [CATALOG_DIR];
  for (let rel = folders.pop(); rel !== undefined; rel = folders.pop()) {
    let list: Dirent[];
    try {
      const path = join(dir, ...rel.split('/'));
      list = await readdir(path, { withFileTypes: true });
      // A folder swapped for a link since it was seen would list what is behind the link.
      if (!(await lstat(path)).isDirectory()) throw new Error();
    } catch {
      files.push({ file: rel, text: null });
      continue;
    }
    for (const entry of list) {
      const file = `${rel}/${entry.name}`;
      if (entry.isDirectory()) folders.push(file);
      else if (entry.isSymbolicLink()) files.push({ file, text: null });
      else if (file.toLowerCase().endsWith(JSON_SUFFIX)) {
        // Not followed if a link took its place since the listing: that is doubt, like any link.
        const flag = constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK;
        const text = entry.isFile()
          ? await open(join(dir, ...file.split('/')), flag).then((h) => h.readFile().then(catalogTextOf).finally(() => h.close())).catch(() => null)
          : null;
        files.push({ file, text });
      }
    }
  }
  return files;
}

/**
 * The plan of a save in place for the attachments (RM-04 § 4.3, § 14.2). `attachments/` is listed
 * once, by name; only the entries of `staged` are read, and `catalog/` only when something may be
 * removed, inside the commit.
 */
async function planAttachments(dir: string, document: ProjectDocument, options: WriteProjectOptions): Promise<AttachmentPlan> {
  const { staged, prune = false } = options;
  const baseline = options.baseline ?? null;
  const added = stagedFor(document, staged);
  const removing = baseline !== null || prune;
  const referring = (document.catalog ?? []).some((object) => attachmentOf(object) !== null);
  const writes: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  const measured = new Map<string, Measured>();
  const written: string[] = [];
  const removed: string[] = [];
  const right: string[] = [];
  const files = new Set<string>();
  const links = new Set<string>();
  const folder = join(dir, 'attachments');
  const linked = await isSymlink(folder);
  const refuseLink = (name: string): ProjectIOError =>
    new ProjectIOError('E-SYMLINK', `"${name}" es un symlink; no se escribe ni se borra a través de él.`);
  if (!linked && (added.length > 0 || referring || removing)) {
    try {
      for (const entry of await listDir(folder)) {
        const name = `attachments/${entry.name}`;
        if (entry.isFile()) files.add(name);
        else if (entry.isSymbolicLink()) links.add(name);
      }
    } catch (error) {
      if (added.length > 0 || removing) throw error; // otherwise only the report needs it
    }
  }

  for (const name of added) {
    if (linked) throw refuseLink('attachments');
    if (links.has(name)) throw refuseLink(name);
    const source = staged!.get(name)!;
    const there = await measureDestination(name, join(dir, ...name.split('/')));
    let mustMatch: string | undefined;
    if (there === null) {
      if (!(await isReadable(source))) throw unreadableAttachment(document, name);
    } else {
      // Right already: the staged file is not even read.
      if (matchesName(name, there)) {
        measured.set(name, there);
        right.push(name);
        continue;
      }
      // Not listed under this name: another spelling on a case-insensitive disk, somebody else's file.
      if (!files.has(name)) {
        throw new ProjectFormatError(
          'LILA-NAME-CLASH',
          `the save was not written: "${name}" and a file of "attachments/" that differs only in letter case would be the same file. Rename or remove it, then save again.`,
        );
      }
      const found = await measureStaged(source);
      if (found === null) throw unreadableAttachment(document, name);
      if (!matchesName(name, found)) {
        measured.set(name, there); // damaged either way: what is there stays
        continue;
      }
      mustMatch = found.sha256;
    }
    writes.push(stagedWrite(dir, document, name, source, measured, mustMatch));
    written.push(name);
  }

  if (removing) {
    const listed = [...files, ...links].map((file) => ({ file, size: 0 }));
    const decide = (unloaded: readonly UnloadedCatalogFile[]): ReadonlySet<string> =>
      new Set([
        ...(baseline === null ? [] : settleAttachments(baseline, document, listed, unloaded).remove),
        ...(prune ? pruneAttachments(document, listed, unloaded).remove : []),
      ]);
    if (linked) {
      // What is behind the link is not listed: refused when the save could have something to remove there.
      const before = (baseline?.catalog ?? []).flatMap((object) => attachmentOf(object) ?? []).map(({ file }) => ({ file, size: 0 }));
      if (prune || settleAttachments(baseline, document, before, []).remove.length > 0) throw refuseLink('attachments');
    }
    let fresh: Promise<ReadonlySet<string>> | undefined;
    const may = decide([]);
    for (const name of may) {
      if (links.has(name)) throw refuseLink(name);
      removals.push({
        dest: join(dir, ...name.split('/')),
        content: null,
        // Condition 3: `catalog/` as it is once every other write of this commit is in place.
        stays: async () => {
          if (!(await (fresh ??= freshCatalog(dir).then(decide))).has(name)) return true;
          removed.push(name);
          return false;
        },
      });
    }
    if (options.beforeRemove !== undefined && removals.length > 0) {
      const leaving = new Map<string, CheckedEntry>();
      for (const name of may) {
        const entry = await checkKeptEntry(dir, name);
        if (entry !== null) leaving.set(name, entry);
      }
      await options.beforeRemove(leaving);
    }
  }
  const report = (): WriteReport => {
    const gone = new Set(removed);
    const has = new Set([...files, ...written, ...measured.keys()]);
    return writeReport(document, written, removed, (entry) => has.has(entry) && !gone.has(entry), measured);
  };
  const changed = (): string[] => [...written, ...removed].map((name) => join(dir, ...name.split('/')));
  return { writes, removals, right, changed, report };
}

/** A folder and, by name, those inside it. */
type FolderTree = Map<string, FolderTree>;

/**
 * The folders of each `dest` below the copy's, `path` being the part inside it: once each, from the
 * shallowest. Each is a slice of its `dest`, not a path built from its segments (#1079).
 */
function foldersOf(paths: readonly { readonly path: string; readonly dest: string }[]): string[] {
  const root: FolderTree = new Map();
  const folders: string[] = [];
  for (const { path, dest } of paths) {
    let node = root;
    let end = dest.length - path.length;
    for (const segment of path.split('/').slice(0, -1)) {
      end += segment.length;
      let next = node.get(segment);
      if (next === undefined) {
        node.set(segment, (next = new Map()));
        folders.push(dest.slice(0, end));
      }
      node = next;
      end += 1; // the separator
    }
  }
  return folders.sort((a, b) => a.length - b.length);
}

/**
 * The names `document` writes itself, in canonical order (RM-04 § 2.7, as `encodeLila` lists them).
 * `originals` are the bytes its files were read from: they decide whether an empty measurement file
 * is written (`measurementFileBytes`).
 */
function documentNames(document: ProjectDocument, originals: ReadonlyMap<string, Uint8Array>): string[] {
  const version = formatVersionOf(document);
  const names: string[] = [MANIFEST_FILE];
  const layout = (prefix: string, process: Pick<ProcessDocument, 'scenarios' | 'runs'>): void => {
    names.push(`${prefix}${MODEL_FILE}`);
    for (const name of Object.keys(process.scenarios).sort()) names.push(`${prefix}${name}`);
    const runs = process.runs.map((run) => `${prefix}${RUNS_DIR}/${run.id}${RUN_SUFFIX}`);
    names.push(...runs.sort());
  };
  if (version === 1) layout('', document);
  else for (const process of processesOf(document)) layout(`${PROCESSES_DIR}/${process.slug}/`, process);
  if (version === 3) {
    for (const object of [...(document.catalog ?? [])].sort(compareCatalogObjects)) names.push(catalogObjectPath(object));
    for (const map of document.maps ?? []) names.push(`${MAPS_DIR}/${map.id}${JSON_SUFFIX}`);
    for (const file of [...(document.measurements ?? [])].sort(compareMeasurementFiles)) {
      const name = measurementPath(file.id);
      if (file.measurements.length > 0 || measurementFileBytes(file, originals.get(name)) !== null) names.push(name);
    }
    names.push(...qualityFiles(document).map(([entry]) => entry).sort());
    for (const card of [...(document.versions ?? [])].sort(compareVersionCards)) names.push(versionPath(card.id));
    names.push(...(versionContentFiles(document)?.keys() ?? []));
  }
  return names;
}

/**
 * The files of `dir` the writer owns (RM-04 § 9.1), relative: the process files at the root and
 * under every `processes/<folder>/` (model, scenarios, runs, `process.json`), every
 * `catalog/<type>/<file>.json`, and every file under the reserved directories. Regular files only,
 * never through a symlink, never litter. Anything else is a foreign file.
 */
async function ownedFiles(dir: string): Promise<string[]> {
  const owned: string[] = [];
  const files = async (rel: string, keep: (name: string) => boolean): Promise<void> => {
    const path = join(dir, ...rel.split('/').filter(Boolean));
    if (rel !== '' && (await isSymlink(path))) return;
    for (const entry of await listDir(path)) {
      if (entry.isFile() && keep(entry.name)) owned.push(`${rel}${entry.name}`);
    }
  };
  const processFiles = async (prefix: string, extra: (name: string) => boolean): Promise<void> => {
    await files(prefix, (name) => name === MODEL_FILE || isScenarioFileName(name) || extra(name));
    await files(`${prefix}${RUNS_DIR}/`, (name) => name.endsWith(RUN_SUFFIX) && name.length > RUN_SUFFIX.length);
  };
  await processFiles('', () => false);
  if (!(await isSymlink(join(dir, PROCESSES_DIR)))) {
    for (const folder of await listDir(join(dir, PROCESSES_DIR))) {
      if (folder.isDirectory()) await processFiles(`${PROCESSES_DIR}/${folder.name}/`, (name) => name === 'process.json');
    }
  }
  if (!(await isSymlink(join(dir, CATALOG_DIR)))) {
    for (const type of await listDir(join(dir, CATALOG_DIR))) {
      if (type.isDirectory()) await files(`${CATALOG_DIR}/${type.name}/`, (name) => name.endsWith(JSON_SUFFIX));
    }
  }
  const tree = async (rel: string): Promise<void> => {
    const path = join(dir, ...rel.split('/').filter(Boolean));
    if (await isSymlink(path)) return;
    for (const entry of await listDir(path)) {
      if (entry.isFile()) owned.push(`${rel}${entry.name}`);
      else if (entry.isDirectory()) await tree(`${rel}${entry.name}/`);
    }
  };
  for (const reserved of RESERVED_DIRS) await tree(`${reserved}/`);
  return owned.filter((name) => !isLitter(name));
}

function isScenarioFileName(name: string): boolean {
  return name.endsWith(SCENARIO_SUFFIX) && name.length > SCENARIO_SUFFIX.length;
}

/** What `seenFiles` holds for a folder that is accounted for whole. */
const WHOLE: FileSnapshot = { mtimeMs: 0, size: 0 };

/** The `ownedFiles` of `dir` with what each holds now; none when a folder of it cannot be listed. */
async function snapshotsOf(dir: string): Promise<(readonly [string, FileSnapshot])[]> {
  const found: (readonly [string, FileSnapshot])[] = [];
  for (const name of await ownedFiles(dir).catch(() => [])) {
    const path = join(dir, ...name.split('/'));
    const snapshot = await currentSnapshot(path);
    if (snapshot !== null) found.push([path, snapshot]);
  }
  return found;
}

/**
 * #1401: in a folder this process has accounted for whole, a copy removes, or writes over, only files
 * it has seen there as they are now. Another program's (added or changed since) is `E-CAMBIO-EXTERNO`,
 * unless the copy writes what it already holds. `replaced`: the copy's writes and removals.
 */
async function assertCopyKnows(dir: string, replaced: readonly PendingWrite[], overwrite: boolean): Promise<void> {
  if (overwrite || !seenFiles.has(resolve(dir))) return;
  const owned = new Set((await ownedFiles(dir)).map((name) => join(dir, ...name.split('/'))));
  const changed: string[] = [];
  for (const { dest, content } of replaced) {
    if (!owned.has(dest)) continue;
    const current = await currentSnapshot(dest);
    if ([lastSeen.get(dest), seenFiles.get(dest)].some((seen) => seen !== undefined && sameSnapshot(current, seen))) continue;
    if (content !== null && (await holds(dest, content))) continue;
    changed.push(basename(dest));
  }
  refuseChanged(changed);
}

/** Whether `dest` holds `content` already. */
async function holds(dest: string, content: NonNullable<PendingWrite['content']>): Promise<boolean> {
  const bytes = typeof content === 'object' && 'copyFrom' in content ? await readChecked(content.copyFrom) : content;
  return (await readFile(dest)).equals(typeof bytes === 'string' ? Buffer.from(bytes) : bytes);
}

/**
 * #1562: whether the folder `dir` holds a project: a `model.bpmn`, or a manifest with an id. Only then
 * is a file with a name of the layout one of a project, which a save may move or remove; in any other
 * folder it is another program's, and it stays.
 */
async function holdsProject(dir: string): Promise<boolean> {
  if (await isRegularFile(join(dir, MODEL_FILE))) return true;
  try {
    const parsed = parseProjectJson(await readFile(join(dir, MANIFEST_FILE), 'utf8'));
    return isPlainObject(parsed) && typeof parsed.id === 'string';
  } catch {
    return false; // no manifest that reads
  }
}

/**
 * A copy replaces a destination that holds a project (`holdsProject`, `occupied`) whole (RM-04
 * § 9.1): a removal for every file the writer owns (`ownedFiles`) that the copy does not write. Never decided by the name alone: a file that is the
 * same file on disk (device and inode) as one the copy writes is kept, so a case-insensitive file
 * system that stores two names as one file never loses what the copy just wrote. Foreign files are
 * never listed. `late` are the process files (at the root and under `processes/`): they go after
 * the manifest, so a crash before it leaves the old manifest with every file it names.
 */
async function copyRemovals(
  dir: string,
  plan: CopyPlan,
  already: readonly PendingWrite[],
  occupied: boolean,
): Promise<{ readonly early: PendingWrite[]; readonly late: PendingWrite[] }> {
  const identity = async (path: string): Promise<string | null> => {
    try {
      const info = await lstat(path);
      return `${info.dev}:${info.ino}`;
    } catch (error) {
      if (isNotFound(error) || isNotDirectory(error)) return null;
      throw error;
    }
  };
  const paths = new Set(plan.names.map(folderEntryPath));
  const written = new Set<string>();
  for (const name of paths) {
    const id = await identity(join(dir, ...name.split('/')));
    if (id !== null) written.add(id);
  }
  // After looking up every name, which refuses one too long for the destination (#1079).
  if (!occupied) return { early: [], late: [] };
  const removed = new Set(already.map(({ dest }) => dest));
  const early: PendingWrite[] = [];
  const late: PendingWrite[] = [];
  for (const name of await ownedFiles(dir)) {
    const dest = join(dir, ...name.split('/'));
    if (paths.has(name) || removed.has(dest)) continue;
    const id = await identity(dest);
    if (id === null || written.has(id)) continue;
    const processFile = !name.includes('/') || name.startsWith(`${RUNS_DIR}/`) || name.startsWith(`${PROCESSES_DIR}/`);
    (processFile ? late : early).push({ dest, content: null });
  }
  return { early, late };
}

/**
 * The scenario files of `folder` that leave with a save of a process holding `scenarios` (#1359).
 * `gone` is every owned one that `scenarios` does not have; none of them is owned after the save.
 * `removals` are those the save deletes: none unless `inPlaceOfTheSame`, and only a file not read
 * since as something else, that the folder still lists as a regular file under that exact name, and
 * that is not the same file on disk as one of `scenarios` (a name that differs in letter case only,
 * where the disk takes both for one). Without any owned, the disk is not looked at.
 * `from` is where the files were owned, when another program has moved them to `folder` since (#1506).
 */
async function scenarioRemovals(
  folder: string,
  scenarios: Readonly<Record<string, unknown>>,
  inPlaceOfTheSame: () => Promise<boolean> | boolean,
  from = folder,
): Promise<{ readonly gone: readonly string[]; readonly removals: PendingWrite[] }> {
  const gone = ownedIn(from).filter((path) => !Object.hasOwn(scenarios, basename(path)));
  if (gone.length === 0 || !(await inPlaceOfTheSame())) return { gone, removals: [] };
  const listed = new Set((await listDir(folder)).filter((entry) => entry.isFile()).map((entry) => join(folder, entry.name)));
  const identity = (path: string): Promise<string | null> =>
    lstat(path, { bigint: true }).then((info) => `${info.dev}:${info.ino}`, () => null);
  const written = new Set(await Promise.all(Object.keys(scenarios).map((name) => identity(join(folder, name)))));
  const removals: PendingWrite[] = [];
  for (const path of gone) {
    const dest = join(folder, basename(path));
    if (ownsScenario(path) && listed.has(dest) && !written.has(await identity(dest))) removals.push({ dest, content: null });
  }
  return { gone, removals };
}

/**
 * Whether the diagram at the root of the folder `dir` is that of the model `id`, as far as its
 * manifest says: the root scenarios of another process are not this one's to remove.
 */
async function isRootProcess(dir: string, id: string): Promise<boolean> {
  try {
    const parsed = parseProjectJson(await readFile(join(dir, MANIFEST_FILE), 'utf8'));
    const model = isPlainObject(parsed) ? parsed.model : undefined;
    return !isPlainObject(model) || model.id === id;
  } catch {
    return true; // no manifest, or one that does not read: the folder has one diagram
  }
}

interface Retired {
  readonly writes: readonly PendingWrite[];
  readonly removals: readonly PendingWrite[];
  readonly folders: readonly string[];
}
const NOTHING_RETIRED: Retired = { writes: [], removals: [], folders: [] };

/**
 * #1399: what a save in place retires from the root of the version 1 folder `dir` of the project `id`
 * when its manifest names a model that none of `processes`, the ones saved, has: the scenarios and runs
 * this session knew there (`ownsScenario`, `knownAt`) that none of them holds. `writes` keeps their
 * bytes in a free `processes/<slug>-old/`. A link, a file that does not read and a name too long for
 * the writer stay. `slugs`: the folders this save writes.
 */
async function replacedRoot(
  dir: string,
  id: string,
  processes: readonly Pick<ProcessDocument, 'model' | 'scenarios' | 'runs'>[],
  slugs: readonly string[] = [],
): Promise<Retired> {
  let manifest: unknown;
  try {
    manifest = parseProjectJson(await readFile(join(dir, MANIFEST_FILE), 'utf8'));
  } catch {
    return NOTHING_RETIRED;
  }
  if (!isPlainObject(manifest) || manifest.id !== id || typeof manifest.name !== 'string') return NOTHING_RETIRED;
  const root = isPlainObject(manifest.model) ? manifest.model.id : undefined;
  if (typeof root !== 'string' || processes.some((p) => p.model.id === root)) return NOTHING_RETIRED;

  const held = new Set(
    processes.flatMap((p) => [...Object.keys(p.scenarios), ...p.runs.map((run) => `${RUNS_DIR}/${run.id}${RUN_SUFFIX}`)]).map(folderNameKey),
  );
  const known = [
    ...ownedIn(dir).filter(ownsScenario).map((path) => basename(path)),
    // The keys of a version 1 project: `/runs/<id>`.
    ...[...(knownAt([dir])?.held.keys() ?? [])].filter((key) => key.startsWith(`/${RUNS_DIR}/`)).map((key) => `${key.slice(1)}${RUN_SUFFIX}`),
  ];
  const files = async (rel: string): Promise<string[]> =>
    (await listDir(join(dir, rel))).filter((entry) => entry.isFile()).map((entry) => (rel === '' ? entry.name : `${rel}/${entry.name}`));
  const listed = new Set([...(await files('')), ...((await isSymlink(join(dir, RUNS_DIR))) ? [] : await files(RUNS_DIR))]);

  const moved: { name: string; content: Buffer }[] = [];
  for (const name of known) {
    if (held.has(folderNameKey(name)) || !listed.has(name) || Buffer.byteLength(basename(name)) > MAX_SEGMENT_BYTES) continue;
    try {
      const content = await readFile(join(dir, name));
      const parsed = parseProjectJson(textOf(content));
      // A run is read by the id it holds: changed to another, it is not the one known.
      if (isPlainObject(parsed) && (!name.startsWith(`${RUNS_DIR}/`) || name === `${RUNS_DIR}/${String(parsed.id)}${RUN_SUFFIX}`)) moved.push({ name, content });
    } catch {
      // it does not read: it stays
    }
  }
  if (moved.length === 0) return NOTHING_RETIRED;

  // Never the slug of the project's name, which the app gives the next process it adds.
  const processesDir = join(dir, PROCESSES_DIR);
  const taken = [...(await listDir(processesDir)).map((entry) => folderNameKey(entry.name)), ...slugs];
  const to = join(processesDir, processSlug(`${processSlug(manifest.name).slice(0, 44)} old`, taken));
  return {
    writes: moved.map(({ name, content }) => ({ dest: join(to, name), content })),
    removals: moved.map(({ name }) => ({ dest: join(dir, name), content: null })),
    folders: [processesDir, to, ...(moved.some(({ name }) => name.startsWith(`${RUNS_DIR}/`)) ? [join(to, RUNS_DIR)] : [])],
  };
}

/**
 * Guardia de "Guardar como" (OP-14, revisión de A: "openProject no debe permitir guardar el
 * proyecto anterior en la carpeta nueva", issues #74/#70). Antes de escribir en una carpeta recién
 * elegida (no la que ya se venía usando), rechaza si esa carpeta ya contiene otro proyecto:
 * `lila-project.json` con un `id` distinto, o un `model.bpmn` o carpetas en `processes/` sin
 * manifiesto (contenido ajeno sin forma de saber si es "el mismo proyecto"). Una carpeta vacía, o con el manifiesto del mismo
 * `documentId`, es válida. Un manifiesto ilegible se trata como ausente (mismo criterio que
 * `readManifest`): no bloquea una carpeta que en realidad podría ser propia por un JSON roto.
 */
async function assertFolderNotOccupied(dir: string, documentId: string): Promise<void> {
  let manifestId: string | null = null;
  try {
    const raw = await readFile(join(dir, MANIFEST_FILE), 'utf8');
    const parsed = parseProjectJson(raw);
    if (isPlainObject(parsed) && typeof parsed.id === 'string') manifestId = parsed.id;
  } catch (error) {
    // Another project's, for all that can be told: never written over (#1080).
    if (error instanceof JsonBoundsError) {
      throw new ProjectIOError('E-CARPETA-OCUPADA', `La carpeta ya contiene "${MANIFEST_FILE}": ${localizedReason(error.message, 'es')}`);
    }
    if (!isNotFound(error)) {
      // Manifiesto ilegible (no JSON, permisos, etc.): no se puede determinar el dueño: se sigue
      // como si no existiera en vez de bloquear con un falso positivo.
    }
  }
  if (manifestId !== null) {
    assertNotAnotherProject(manifestId, documentId, 'La carpeta');
    return;
  }
  // No manifest, but process folders of a repository (#517, item 1): the manifest may have been
  // lost or never copied, and a same-named `processes/<slug>/model.bpmn` or scenario would be
  // overwritten without a word. Only folders with Lila content count (QA of #531): an empty one,
  // one with only `.DS_Store`, or the empty folders a failed «Save as» leaves behind do not.
  const slugs: string[] = [];
  for (const slug of await occupiedSlugs(dir)) {
    if ((await foreignFiles(join(dir, PROCESSES_DIR, slug), { runs: [] })).length > 0) slugs.push(slug);
  }
  if (slugs.length > 0) {
    throw new ProjectIOError(
      'E-CARPETA-OCUPADA',
      `La carpeta ya contiene "${PROCESSES_DIR}/" con procesos de otro proyecto (${slugs.join(', ')}) sin manifiesto; "Guardar como" no puede escribir ahí.`,
    );
  }
  try {
    await stat(join(dir, MODEL_FILE));
  } catch (error) {
    if (isNotFound(error)) return; // sin manifiesto, modelo ni procesos: carpeta vacía, válida.
    throw error;
  }
  throw new ProjectIOError(
    'E-CARPETA-OCUPADA',
    `La carpeta ya contiene "${MODEL_FILE}" de otro proyecto sin manifiesto; "Guardar como" no puede escribir ahí.`,
  );
}

/**
 * Mitad reusable de la guardia de "Guardar como": rechaza (`E-CARPETA-OCUPADA`) si el destino ya
 * declara pertenecer a OTRO proyecto. `existingId` es el `id` que el destino trae en su manifiesto,
 * o `null` si no hay manifiesto legible (entonces no bloquea: no hay forma de saber de quién es).
 * `destino` es el sujeto de la frase — «La carpeta» o «El archivo» —, que es lo único que cambia
 * entre la carpeta (ADR-018) y el `.lila` (ADR-027).
 */
export function assertNotAnotherProject(existingId: string | null, documentId: string, destino: string): void {
  if (existingId === null || existingId === documentId) return;
  throw new ProjectIOError(
    'E-CARPETA-OCUPADA',
    `${destino} ya contiene el proyecto "${existingId}"; "Guardar como" no puede escribir ahí el proyecto "${documentId}".`,
  );
}

/** `true` si `target` existe (como lo que sea — archivo, carpeta, symlink); `false` si no. */
async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

/**
 * Rechaza (`E-SYMLINK`) si `runsDir` ya existe como symlink, o (`E-DESTINO-INVALIDO`) si existe
 * pero no es una carpeta — en ambos casos sin seguir el enlace ni tocar lo que apunte fuera de la
 * carpeta autorizada. Ausente es válido: `writeProjectFolder` la crea con `mkdir(…, {recursive})`.
 */
async function assertRunsDirUsable(runsDir: string): Promise<void> {
  if (await isSymlink(runsDir)) {
    throw new ProjectIOError(
      'E-SYMLINK',
      `"${runsDir}" es un symlink; no se escribe para no seguirlo fuera de la carpeta autorizada.`,
    );
  }
  let info;
  try {
    info = await stat(runsDir);
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  if (!info.isDirectory()) {
    throw new ProjectIOError(
      'E-DESTINO-INVALIDO',
      `"${runsDir}" existe y no es una carpeta; no se pueden guardar corridas ahí.`,
    );
  }
}

/**
 * Preflight de un destino de escritura (OP-08, revisión de A: reproducción del P0 — un
 * `*.scenario.json` que en disco resulta ser un directorio hacía fallar el `rename` a mitad de un
 * `Promise.all`, con `model.bpmn` ya cambiado). Se llama para TODOS los destinos antes de escribir
 * un solo byte (ni siquiera los `.tmp-*`): rechaza (`E-SYMLINK`) si `dest` ya es un symlink;
 * (`E-DESTINO-INVALIDO`) si existe pero no es un archivo regular (p. ej. un directorio), o si su
 * carpeta padre no existe o no admite escritura — salvo que el padre sea `runsDir` y aún no exista
 * (`writeProjectFolder` la crea sola). Ausente y con padre válido: destino aceptado.
 */
async function assertValidDestination(dest: string, runsDir: string | ReadonlySet<string>): Promise<void> {
  const parent = dirname(dest);
  // Un repositorio (#498) crea además `processes/<slug>/` y su `runs/`: cualquiera de esas carpetas
  // ausentes vale igual que `runsDir` ausente.
  const creables = typeof runsDir === 'string' ? new Set([runsDir]) : runsDir;
  const parentEsRunsDirAusente = creables.has(parent) && !(await pathExists(parent));
  if (!parentEsRunsDirAusente) {
    try {
      await access(parent, constants.W_OK);
    } catch {
      throw new ProjectIOError(
        'E-DESTINO-INVALIDO',
        `La carpeta de "${dest}" no existe o no admite escritura.`,
      );
    }
  }

  if (await isSymlink(dest)) {
    throw new ProjectIOError(
      'E-SYMLINK',
      `"${dest}" es un symlink; no se escribe para no seguirlo fuera de la carpeta autorizada.`,
    );
  }
  let info;
  try {
    info = await stat(dest);
  } catch (error) {
    if (isNotFound(error)) return; // no existe: destino válido para crear.
    throw error;
  }
  if (!info.isFile()) {
    throw new ProjectIOError(
      'E-DESTINO-INVALIDO',
      `"${dest}" existe y no es un archivo regular (por ejemplo, un directorio); no se puede guardar ahí.`,
    );
  }
}

/**
 * Rechaza (`E-CAMBIO-EXTERNO`) si algún archivo de `trackedWrites` cambió en disco desde el último
 * snapshot que este proceso registró de él (`lastSeen`, poblado por `readProjectFolder`/una
 * escritura anterior). Sin snapshot conocido para un archivo (nunca se leyó ni se escribió en este
 * proceso) no hay base para decir que "cambió" — se deja pasar aquí; un archivo que apareció dentro
 * de una carpeta ya leída lo rechaza `assertNothingAppeared` (#1028).
 * `options.overwrite === true` salta la comprobación entera (el llamador ya decidió sobrescribir).
 */
async function assertNoExternalChanges(
  trackedWrites: readonly PendingWrite[],
  overwrite: boolean,
  unread: readonly PendingWrite[] = [],
): Promise<void> {
  await assertPathsUnchanged(trackedWrites.map(({ dest }) => dest), overwrite, unread.map(({ dest }) => dest));
}

/**
 * El mismo criterio sobre una lista de rutas sueltas, para que `lilaFile.ts` lo aplique a su único
 * archivo (ADR-027) sin duplicar ni el mapa de snapshots ni el mensaje.
 */
export async function assertPathsUnchanged(paths: readonly string[], overwrite: boolean, unread: readonly string[] = []): Promise<void> {
  if (overwrite) return;
  const changed = unread.map((path) => basename(path));
  for (const dest of paths) {
    const known = lastSeen.get(dest) ?? null;
    if (known === null) continue;
    const current = await currentSnapshot(dest);
    if (!sameSnapshot(current, known)) changed.push(basename(dest));
  }
  refuseChanged(changed);
}

function refuseChanged(changed: readonly string[]): void {
  if (changed.length > 0) {
    throw new ProjectIOError(
      'E-CAMBIO-EXTERNO',
      `Cambiaron en disco desde la última lectura/escritura, sin guardar: ${changed.join(', ')}.`,
    );
  }
}

/**
 * Whether `dest` is an unchanged file this process knows under a name the disk treats as the same
 * one (letter case, `ß`/`SS`, Unicode form): the same inode, whatever the two names look like.
 */
async function isKnownUnderAnotherName(dest: string): Promise<boolean> {
  const { ino, dev } = await stat(dest);
  for (const [path, known] of lastSeen) {
    if (dirname(path) !== dirname(dest)) continue;
    const other = await stat(path).catch(() => null);
    if (other?.ino === ino && other.dev === dev) return sameSnapshot(await currentSnapshot(dest), known);
  }
  return false;
}

/**
 * #1028: in a folder this process has read or written (it knows its manifest, or the `model.bpmn` of
 * a folder that has none), a file it never saw
 * that holds something else than what would be written appeared since, and is not written over. A
 * folder it does not know (first save, «Save As») is not checked.
 */
async function assertNothingAppeared(dir: string, writes: readonly PendingWrite[], overwrite: boolean): Promise<void> {
  if (overwrite || !(lastSeen.has(join(dir, MANIFEST_FILE)) || lastSeen.has(join(dir, MODEL_FILE)))) return;
  const appeared: string[] = [];
  for (const { dest, content } of writes) {
    // A kept entry to be copied is not a file the writer composes.
    if (content === null || (typeof content !== 'string' && 'copyFrom' in content)) continue;
    if (lastSeen.has(dest) || !(await isRegularFile(dest))) continue;
    const same = await readFile(dest).then((current) => current.equals(typeof content === 'string' ? Buffer.from(content) : content), () => false);
    if (!same && !(await isKnownUnderAnotherName(dest))) appeared.push(basename(dest));
  }
  refuseChanged(appeared);
}

/**
 * Seam de prueba (OP-08, revisión de A: P0 de guardado no transaccional, issue #71): permite a los
 * tests reemplazar `rename` para inyectar un fallo a mitad de la fase de commit sin depender de
 * permisos del sistema de archivos, que varían por plataforma/usuario (root los ignora). Sin este
 * parámetro, `writeProjectFolder` usa el `rename` real de `node:fs/promises`; no es una API para
 * producción.
 */
export interface WriteProjectFsImpl {
  readonly rename?: (oldPath: string, newPath: string) => Promise<void>;
  /** The hard link a commit keeps the previous file with; one that throws stands for a disk without them. */
  readonly link?: (existingPath: string, newPath: string) => Promise<void>;
  /** Runs once every destination has passed the preflight, before anything is written. */
  readonly preflighted?: () => Promise<void>;
  /** The platform whose names the folder has to hold (#977); `process.platform` without it. */
  readonly platform?: NodeJS.Platform;
}

/** Estado de un destino durante la fase de commit — lo que hace falta para deshacerlo si algo después falla. */
interface CommitStep {
  readonly dest: string;
  /**
   * The old file is moved aside (a removal, or a write under another spelling of its name), not
   * copied: a write copies it, so `dest` never goes missing.
   */
  readonly moved: boolean;
  /** Ruta `.prev-*` a la que se movió el contenido anterior de `dest`, o `null` si `dest` no existía. */
  readonly prevPath: string | null;
  /** `true` una vez `rename(dest, prevPath)` completó con éxito (solo relevante si `prevPath` no es `null`). */
  movedToPrev: boolean;
  /** `true` una vez `rename(tmp, dest)` completó con éxito: el contenido nuevo ya está en `dest`. */
  tmpMoved: boolean;
}

/**
 * Removes the temporaries another writer left for the destinations of `writes`. Only the holder of
 * the folder's lock makes them, so while the caller holds it (`held`) they belong to a writer that
 * crashed or was suspended past its lock: without its temporary, a suspended writer that wakes up
 * between its lock check and its rename fails instead of writing over the newer file.
 */
async function dropLeftoverTemps(dir: string, writes: readonly PendingWrite[], held: LockHeld | undefined): Promise<void> {
  if (held === undefined || !(await held())) return;
  const folders = new Map<string, Set<string>>();
  for (const { dest } of writes) {
    let names = folders.get(dirname(dest));
    if (names === undefined) folders.set(dirname(dest), (names = new Set()));
    names.add(basename(dest));
  }
  // One pass over each folder: thousands of writes into one must not list it thousands of times over.
  for (const [folder, names] of folders) {
    for (const { name } of await listDir(folder)) {
      // Only this writer's own names (`randomSuffix`): another program's temporary is left alone.
      const at = name.lastIndexOf('.tmp-');
      if (at >= 0 && names.has(name.slice(0, at)) && /^\d+-[0-9a-f-]{36}$/.test(name.slice(at + 5))) await dropFiles(dir, [join(folder, name)]);
    }
  }
}

/** `prev` holds what `dest` holds, and `dest` stays: a hard link, or a copy where the disk has none. */
async function keepCopy(dest: string, prev: string, doLink: NonNullable<WriteProjectFsImpl['link']>, check: () => void): Promise<void> {
  try {
    await doLink(dest, prev);
  } catch {
    check();
    try {
      await copyFile(dest, prev);
    } catch (error) {
      await unlink(prev).catch(() => {}); // half a copy would pass for the previous file
      throw error;
    }
  }
}

/** Deshace un único `CommitStep` en el estado en el que haya quedado. `true` si el deshacer funcionó. */
async function undoCommitStep(
  dir: string,
  step: CommitStep,
  doRename: NonNullable<WriteProjectFsImpl['rename']>,
  asked: Phase,
): Promise<boolean> {
  // A folder on the way became a symlink: nothing is touched through it. A file that was new takes
  // nothing of the previous project with it.
  if (step.tmpMoved || step.movedToPrev) {
    try {
      assertNoLinks(dir, step.dest, asked);
    } catch {
      return step.prevPath === null;
    }
  }
  try {
    if (step.tmpMoved && step.prevPath === null) {
      await unlink(step.dest); // it did not exist before
    } else if (step.movedToPrev && (step.tmpMoved || step.moved)) {
      await doRename(step.prevPath!, step.dest); // restaura el contenido anterior.
    } else if (step.movedToPrev) {
      await unlink(step.prevPath!); // only the copy was made: `dest` still holds the old content
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Deshace todos los `steps` ya intentados, en orden inverso (LIFO: el último destino tocado se
 * deshace primero). Devuelve las rutas `.prev-*` (o, a falta de una, el propio destino) que
 * quedaron sin poder restaurar — vacío si el rollback fue completo.
 */
async function rollbackCommit(
  dir: string,
  steps: readonly CommitStep[],
  doRename: NonNullable<WriteProjectFsImpl['rename']>,
  assertHeld: () => Promise<void>,
): Promise<readonly string[]> {
  const pending: string[] = [];
  const asked: Phase = new Map();
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!;
    await assertHeld(); // lost while undoing: what is there now may be another writer's (#1031)
    const ok = await undoCommitStep(dir, step, doRename, asked);
    if (!ok) pending.push(step.prevPath ?? step.dest);
  }
  return pending;
}

/**
 * Escribe `lila-recovery.json` con los `.prev-*` que un rollback fallido dejó pendientes de restaurar a mano.
 * Returns the name written, or `undefined` if none could be. `wx` creates a new file or fails, so nothing
 * already there is replaced and no symlink is followed (#1404): the list goes under another name instead.
 */
async function writeRecoveryFile(dir: string, pending: readonly string[]): Promise<string | undefined> {
  const payload = `${JSON.stringify({ version: 1, createdAt: new Date().toISOString(), pending }, null, 2)}\n`;
  for (const name of [RECOVERY_FILE, `lila-recovery-${randomSuffix()}.json`]) {
    let file: FileHandle;
    try {
      file = await open(join(dir, name), 'wx');
    } catch (error) {
      if (errorCode(error) === 'EEXIST') continue;
      return undefined; // no file of ours to remove: the name may be another's (`EMFILE` comes before `EEXIST`)
    }
    try {
      await file.writeFile(payload, 'utf8').finally(() => file.close());
      return name;
    } catch {
      await unlink(join(dir, name)).catch(() => {}); // cut short by a full disk: half a list misleads
      return undefined;
    }
  }
  return undefined;
}

/**
 * Fase de commit (OP-08, revisión de A: P0 de guardado no transaccional). A diferencia de la
 * versión anterior (todos los `rename` en un `Promise.all`, donde un fallo a mitad de camino podía
 * dejar, p. ej., `model.bpmn` ya cambiado mientras un escenario fallaba), esto renombra
 * secuencialmente y lleva un journal en memoria (`steps`): por archivo, primero aparta el destino
 * existente (si lo había) a `<destino>.prev-<token>`, luego mueve el temporal al destino (desde
 * #1031 lo copia en vez de apartarlo, salvo en una retirada: `dest` nunca falta). Si
 * cualquier paso falla, deshace TODO lo ya hecho en orden inverso (`rollbackCommit`) y rechaza con
 * el error original. Si el propio rollback no logra restaurar algún `.prev-*`, en vez de perderlo
 * en silencio se escribe `lila-recovery.json` y se rechaza con `E-RECUPERACION-PENDIENTE`. Al
 * terminar con éxito, borra los `.prev-*` (ya no hacen falta).
 *
 * `held` (#1031) is asked before every step and at the end. A writer that lost the folder's lock
 * stops there, removes its own temporaries and rolls nothing back: `E-ARCHIVO-OCUPADO` if it had
 * replaced nothing yet, `E-GUARDADO-CORTADO` otherwise, with its `.prev-*` copies left in place.
 */
async function commitWithRollback(
  dir: string,
  writes: readonly PendingWrite[],
  tmpPaths: readonly string[],
  fsImpl: WriteProjectFsImpl,
  held: LockHeld | undefined,
): Promise<void> {
  const doRename = fsImpl.rename ?? rename;
  const steps: CommitStep[] = [];
  /** The names each folder listed when its first file was replaced. */
  const listed = new Map<string, Set<string>>();
  const asked: Phase = new Map();
  const lost = new Error('lock lost');
  const assertHeld = async (): Promise<void> => {
    if (held !== undefined && !(await held())) throw lost;
  };

  try {
    for (let i = 0; i < writes.length; i++) {
      const { stays } = writes[i]!;
      if (stays !== undefined && (await stays())) continue;
      await assertHeld();
      const dest = writes[i]!.dest;
      const tmp = tmpPaths[i]!;
      const removal = writes[i]!.content === null;
      // A removal behind a swapped folder would find no file and pass for done.
      if (removal) assertNoLinks(dir, dest, asked);
      const existedBefore = await pathExists(dest);
      const prevPath = existedBefore ? `${dest}.prev-${randomSuffix()}` : null;
      // A name the disk takes for an existing file's but spells otherwise (case, `ß`/`SS`): renaming
      // over it would keep the old spelling, so that one file is moved aside first, as a removal is.
      let moved = removal;
      if (prevPath !== null && !removal) {
        const folder = dirname(dest);
        let names = listed.get(folder);
        if (names === undefined) listed.set(folder, (names = new Set(await readdir(folder))));
        moved = !names.has(basename(dest));
      }
      const step: CommitStep = { dest, moved, prevPath, movedToPrev: false, tmpMoved: false };
      steps.push(step); // ya en el journal ANTES de intentar nada: si algo de abajo lanza, el rollback lo ve.

      if (prevPath !== null) {
        // The instant between this check and the rename stays open: Node has no `renameat` to close it.
        assertNoLinks(dir, dest, asked);
        await (moved ? doRename(dest, prevPath) : keepCopy(dest, prevPath, fsImpl.link ?? link, () => assertNoLinks(dir, dest, asked)));
        step.movedToPrev = true;
      }
      // Retirada (#498): apartarlo a `.prev-*` ya es quitarlo, y el éxito borra el `.prev-*`.
      if (removal) continue;
      assertNoLinks(dir, dest, asked); // the same window as above
      await doRename(tmp, dest);
      step.tmpMoved = true;
    }
    // Lost during the last step: another writer may have written in between.
    await assertHeld();
  } catch (error) {
    // A temporary removed by the writer that took the lock over fails the rename: the same case.
    const cutShort = async (): Promise<never> => {
      await dropFiles(dir, tmpPaths);
      // No rollback: putting old contents back could undo what the other writer saved. The `.prev-*`
      // copies stay, and the next open reports them (`cutSave`).
      if (steps.some((step) => step.tmpMoved || (step.moved && step.movedToPrev))) {
        throw new ProjectIOError(
          'E-GUARDADO-CORTADO',
          'Otro programa tomó el bloqueo mientras este guardado estaba detenido y se cortó a la mitad: puede haber ' +
            'archivos nuevos y anteriores. Cada archivo reemplazado tiene al lado su copia anterior (*.prev-*).',
        );
      }
      await dropFiles(dir, steps.filter((step) => step.movedToPrev).map((step) => step.prevPath!));
      throw new ProjectIOError('E-ARCHIVO-OCUPADO', 'Otro programa está guardando este proyecto; no se guardó nada.');
    };
    if (error === lost || (held !== undefined && !(await held()))) return await cutShort();
    let pending: readonly string[];
    try {
      pending = await rollbackCommit(dir, steps, doRename, assertHeld);
    } catch {
      return await cutShort(); // only `assertHeld` throws there
    }
    // Limpia cualquier `.tmp-*` que no llegó a moverse (los ya movidos ya no existen en su ruta
    // temporal: `unlink` sobre ellos es un ENOENT silencioso).
    await dropFiles(dir, tmpPaths);
    if (pending.length > 0) {
      const listFile = await writeRecoveryFile(dir, pending);
      throw new ProjectIOError(
        'E-RECUPERACION-PENDIENTE',
        `El guardado falló y el deshacer no pudo restaurar por completo: ${pending.join(', ')}. ` +
          `${listFile === undefined ? '' : `Revisa "${listFile}" en la carpeta del proyecto. `}Causa original: ${
            error instanceof Error ? error.message : String(error)
          }`,
      );
    }
    throw error;
  }

  // Éxito: los `.prev-*` ya no hacen falta.
  await dropFiles(dir, steps.filter((step) => step.movedToPrev).map((step) => step.prevPath!));
}

/**
 * Escribe el documento completo — o solo el `.bpmn`, si `options.diagramOnly` o si
 * `options.modelFile` no es `model.bpmn` (ver `WriteProjectOptions` y LILA-206); el XML va a
 * `options.modelFile` (por defecto `model.bpmn`). Antes de
 * tocar el disco: (a) si `options.saveAs`, verifica que la
 * carpeta no esté ocupada por otro proyecto (`assertFolderNotOccupied`); (b) salvo
 * `options.overwrite`, rechaza si el modelo/manifiesto/algún escenario cambió en disco desde la
 * última lectura o escritura de este proceso (`assertNoExternalChanges`, `E-CAMBIO-EXTERNO`); (c)
 * resuelve todas las corridas — una que ya existe con **otro** contenido es `E-RUN-DUPLICADO` y
 * aborta sin escribir nada (ni el modelo, ni los escenarios, ni el manifiesto) — "no reemplazar
 * archivos válidos parcialmente" del contrato; una corrida con el mismo valor JSON es no-op; (d)
 * preflight de TODOS los destinos (`assertValidDestination`/`assertRunsDirUsable`): symlink
 * (`E-SYMLINK`), directorio u otro no-archivo, o carpeta padre inexistente/sin permiso de escritura
 * (`E-DESTINO-INVALIDO`) — nada de esto toca el disco (OP-08, revisión de A, issue #71: reproducción
 * del P0 con un destino de escenario que resultaba ser un directorio). Solo tras pasar todo eso se
 * escribe: primero los temporales (fase 1), luego el commit con rollback (`commitWithRollback`,
 * fase 2) que dejaría los destinos anteriores intactos si cualquier `rename` de la fase 2 falla.
 */
export async function writeProjectFolder(
  dir: string,
  document: ProjectDocument,
  options: WriteProjectOptions = {},
  fsImpl: WriteProjectFsImpl = {},
): Promise<WriteReport> {
  await assertModelNotFrozen(dir, options.modelFile ?? MODEL_FILE);
  // #1031: every writer of a project folder holds `lila-project.json.lock`, whether or not the folder
  // has a manifest yet, from its checks to the end of its commit. A process folder of a repository
  // locks the repository. A folder that is missing or cannot be written takes no lock: the writer
  // refuses it in its own words.
  const root = (await isRepositoryProcessFolder(dir)) ? dirname(dirname(dir)) : dir;
  const lockable =
    (await stat(root).then((info) => info.isDirectory(), () => false)) && (await access(root, constants.W_OK).then(() => true, () => false));
  const write = (held?: LockHeld): Promise<WriteReport> => writeFolder(dir, document, options, fsImpl, held);
  const existed = !(await isGone(dir));
  try {
    return await (lockable ? withLilaLock(join(root, MANIFEST_FILE), write) : write());
  } catch (error) {
    // #1172: moved or deleted at any moment of the save, whatever that made fail (a missing temporary
    // file, a lock that went with the folder). Only the commit, `E-GUARDADO-CORTADO`, had written.
    if (existed && (await isGone(dir))) {
      throw new FolderGoneError(dir, (error as { code?: unknown }).code === 'E-GUARDADO-CORTADO');
    }
    // Only a copy: a save in place keeps the system's error.
    throw options.kept === undefined ? error : asPathTooLong(dir, error);
  }
}

/** A refusal of what a writer composed (#1440), as a folder save says it; anything else as it is. */
function inFolderWords(error: unknown): unknown {
  if (!(error instanceof ProjectFormatError) || error.reason !== 'unreadable') return error;
  return new ProjectIOError('E-DOCUMENTO', localizedReason(error.message, 'es'));
}

/** The name a folder save gives `dest` in a refusal: its path in the project. */
const entryName = (dir: string, dest: string): string => relative(dir, dest).split(sep).join('/');

/** The text of the scenario or run file `dest`. */
function entryJson(dir: string, dest: string, value: unknown): string {
  try {
    return composeEntry(entryName(dir, dest), value, () => `${JSON.stringify(value, null, 2)}\n`);
  } catch (error) {
    throw inFolderWords(error);
  }
}

/**
 * The content of the file `dest` of a catalog object, measurement file or version card as the next
 * open reads it (`readableEntry`); `original`, the bytes it was read from, needs no look.
 */
function composed<T extends string | Uint8Array | null>(dir: string, dest: string, value: unknown, make: () => T, original?: Uint8Array): T {
  const name = entryName(dir, dest);
  try {
    const made = composeEntry(name, value, make);
    return made === null || made === original ? made : (readableEntry(name, made) as T);
  } catch (error) {
    throw inFolderWords(error);
  }
}

/**
 * Gives each composed scenario and run of `writes` the text the next open reads (`readableEntry`),
 * refusing before anything is written one that none would do for. After `keepReadBytes` and
 * `keepMarked`: one that keeps the bytes it was read from is not composed.
 */
function makeReadable(dir: string, writes: readonly PendingWrite[]): void {
  for (const write of writes) {
    const { dest, content } = write;
    if (typeof content !== 'string' || !(dest.endsWith(SCENARIO_SUFFIX) || dest.endsWith(RUN_SUFFIX))) continue;
    try {
      write.content = readableEntry(entryName(dir, dest), content);
    } catch (error) {
      throw inFolderWords(error);
    }
  }
}

async function writeFolder(
  dir: string,
  document: ProjectDocument,
  options: WriteProjectOptions,
  fsImpl: WriteProjectFsImpl,
  held: LockHeld | undefined,
): Promise<WriteReport> {
  const modelFile = options.modelFile ?? MODEL_FILE;
  if (versionContentFiles(document) === null) {
    throw new ProjectIOError('E-DOCUMENTO', '"versionContents" tiene algo que no son los archivos de una versión del proyecto. No se escribió nada.');
  }
  const deep = options.diagramOnly === true || modelFile !== MODEL_FILE ? undefined : tooDeepScenario(processesOf(document));
  if (deep !== undefined) throw new ProjectIOError('E-DOCUMENTO', agentToolMessages('es').jsonTooDeepToWrite(deep, JSON_DEPTH));
  // A copy (RM-04 § 9.1): placed, checked for clashing names and read before the disk is touched.
  const copy = options.kept === undefined ? null : await planCopy(dir, document, options.kept, options.staged);
  // Before anything is written, on a copy and on a save in place (a new process or scenario). The
  // platform is asked first: elsewhere this save does not even list the names.
  const platform = fsImpl.platform ?? process.platform;
  if (platform === 'win32') {
    const alone = options.diagramOnly === true || modelFile !== MODEL_FILE;
    await assertWindowsHolds(dir, copy?.names ?? (alone ? [modelFile] : documentNames(document, new Map())), platform);
  }
  await assertNotMiscasedInProject(dir, modelFile);
  const found = copy === null && options.diagramOnly !== true && modelFile === MODEL_FILE ? await unseenInFolder(dir, document, options) : null;
  // A repository (version 2) or a version 3 document, even with one process (RM-01 § 1.3). Also a
  // version 1 document whose folder another program gave a process (#1392). Not a loose diagram whose
  // only process was named: a `.bpmn` alone has no place for the name (#1175).
  const version = formatVersionOf(document);
  const loose = (options.diagramOnly === true || modelFile !== MODEL_FILE) && version === 2 && (document.processes?.length ?? 0) === 0;
  if ((version !== 1 && !loose) || found?.added !== undefined) {
    const placed = found?.added === undefined ? document : withProcesses(document, found.own, { repository: true });
    return writeRepositoryFolder(dir, placed, options, fsImpl, copy, held, found);
  }
  if (options.saveAs === true) {
    // «Guardar como» crea un proyecto COMPLETO en la carpeta elegida, y un proyecto solo se reabre
    // por su `model.bpmn` + manifiesto. Con otro `modelFile` el `diagramOnly` implícito de abajo
    // dejaría ahí un único `.bpmn` suelto, sin manifiesto ni `model.bpmn`: una carpeta que ya no se
    // puede abrir como proyecto (LILA-206, P2 del QA). La UI no lo manda hoy
    // (`DesktopStore.saveProject` no reenvía `modelFile` hacia un destino nuevo); esto lo fija en la
    // capa de contrato en vez de dejarlo a que el llamador se acuerde.
    if (modelFile !== MODEL_FILE) {
      throw new ProjectIOError(
        'E-DESTINO-INVALIDO',
        `"Guardar como" escribe el modelo en "${MODEL_FILE}"; no puede crear el proyecto en "${modelFile}".`,
      );
    }
    // La otra mitad del mismo contrato (QA ronda 2 de LILA-206): con `diagramOnly` explícito, un
    // «Guardar como» dejaría en la carpeta elegida SOLO el `model.bpmn` — sin manifiesto, sin
    // escenarios y sin `runs/` —, y el usuario perdería en silencio, en la acción que sirve
    // justamente para colocar el diagrama suelto, todo lo que no es el XML. La UI tampoco lo manda
    // (`DesktopStore.saveProject` no reenvía `diagramOnly` hacia un destino nuevo).
    if (options.diagramOnly === true) {
      throw new ProjectIOError(
        'E-DESTINO-INVALIDO',
        '"Guardar como" crea el proyecto completo; no puede escribir solo el diagrama en la carpeta elegida.',
      );
    }
    await assertFolderNotOccupied(dir, document.id);
  }
  // ponytail: el manifiesto describe UN solo diagrama, el `model.bpmn` de la carpeta (LILA-206,
  // #266). Así que guardar otro `.bpmn` de la misma carpeta —doble clic en `ventas.bpmn` dentro de
  // un proyecto Lila— escribe SOLO ese archivo: reescribir el manifiesto dejaba
  // `manifest.model.name = "ventas.bpmn"` y la revisión avanzada sobre un `model.bpmn` que nadie
  // tocó, y al reabrir la UI enseñaba «ventas.bpmn» encima del contenido de `model.bpmn`. El techo
  // es ese: un diagrama por manifiesto. Listar varios diagramas (y sus revisiones) es otro ticket.
  // Defensivo en la capa de disco a propósito: el llamador (`main.ts` → `writeProject`) manda
  // `diagramOnly` según el `loose` de la lectura, que aquí es `false` (la carpeta SÍ es proyecto).
  const diagramOnly = options.diagramOnly === true || modelFile !== MODEL_FILE;
  if (!diagramOnly) await assertKnownManifestVersion(dir);
  const runsDir = join(dir, RUNS_DIR);
  const runWrites: PendingWrite[] = [];

  if (!diagramOnly && document.runs.length > 0) {
    // La carpeta `runs` en sí como symlink hacia fuera, o algo que no sea una carpeta: `readFile`/
    // `mkdir` de abajo la seguirían o fallarían de forma confusa.
    await assertRunsDirUsable(runsDir);
  }

  for (const run of diagramOnly ? [] : document.runs) {
    const dest = join(runsDir, `${run.id}${RUN_SUFFIX}`);
    await assertValidDestination(dest, runsDir);
    const content = entryJson(dir, dest, run);
    let existing: string | null = null;
    try {
      existing = await readFile(dest, 'utf8');
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    if (existing === null) {
      runWrites.push({ dest, content });
    } else if (existing !== content && !saysTheSame(existing, content)) {
      throw new ProjectIOError(
        'E-RUN-DUPLICADO',
        `La corrida "${run.id}" ya existe en "${dest}" con contenido distinto; no se sobrescribe.`,
      );
    }
    // `existing === content` (or a file that says the same): no-op, ni siquiera se reprograma la escritura.
  }

  const manifest: Manifest = {
    version: 1,
    id: document.id,
    name: document.name,
    model: { id: document.model.id, name: document.model.name, revision: document.model.revision },
    scenarioRevisions: document.scenarioRevisions,
  };

  const manifestWrite: PendingWrite = { dest: join(dir, MANIFEST_FILE), content: manifestText(manifest, 'es') };
  const trackedWrites: PendingWrite[] = [
    { dest: join(dir, modelFile), content: document.model.xml },
    ...(diagramOnly
      ? []
      : [
          manifestWrite,
          ...Object.entries(document.scenarios).map(([name, scenario]) => ({
            dest: join(dir, name),
            content: entryJson(dir, join(dir, name), scenario),
          })),
        ]),
  ];
  const occupied = await holdsProject(dir);
  const { early, late } = copy === null ? { early: [], late: [] } : await copyRemovals(dir, copy, [], occupied);
  const removals = [...early, ...late];
  // #1359. «Save as» and «New» delete no scenario; a loose diagram writes none.
  const dropped = diagramOnly
    ? { gone: [], removals: [] }
    : await scenarioRemovals(dir, document.scenarios, async () => options.saveAs !== true && (await isRootProcess(dir, document.model.id)));
  // #1399. A copy replaces the folder whole, and «Save as» moves nothing.
  const left = copy !== null || diagramOnly || options.saveAs === true ? NOTHING_RETIRED : await replacedRoot(dir, document.id, [document]);
  const retired = [...dropped.removals, ...left.removals];
  if (copy === null && !diagramOnly) {
    const revisions = await withKeptRevisions(dir, await rootRevisionsOf(dir, document.id), document, retired);
    manifestWrite.content = manifestText({ ...manifest, scenarioRevisions: revisions }, 'es');
  }
  await assertNoExternalChanges([...trackedWrites, ...removals, ...retired], options.overwrite === true);
  if (copy !== null) await assertCopyKnows(dir, [...copy.writes, ...removals], options.overwrite === true);
  await keepReadBytes(dir, [...trackedWrites, ...runWrites], document, options.kept, diagramOnly ? modelFile : undefined);
  await keepMarked(trackedWrites);
  makeReadable(dir, [...trackedWrites, ...runWrites]);
  // #1441. A copy places what the source could not read itself (`placeKeptEntries`), and replaces a
  // project whole; elsewhere it keeps what it finds too (#1562).
  const aside = (copy === null || !occupied) && !diagramOnly ? (await keptAside(dir, dir, [...(copy?.writes ?? []), ...trackedWrites], false)).writes : [];
  await assertNothingAppeared(dir, trackedWrites, options.overwrite === true);
  found?.refuse();

  // A loose diagram is saved alone: it has no attachments.
  const attachments = copy === null && !diagramOnly ? await planAttachments(dir, document, options) : null;
  // A copy (RM-04 § 14, "Folder commit order"): the kept entries first, then the process files, then
  // the removals that replace the destination whole, then the manifest, then the process files the
  // copy does not have (so a crash before the manifest leaves the old one with every file it names).
  const writes: PendingWrite[] =
    copy === null
      ? [...(attachments?.writes ?? []), ...aside, ...left.writes, ...trackedWrites, ...runWrites, ...retired, ...(attachments?.removals ?? [])]
      : [...aside, ...copy.writes, ...trackedWrites.filter((w) => w !== manifestWrite), ...runWrites, ...early, manifestWrite, ...late];
  const folders = [...(copy?.folders() ?? []), ...left.folders, ...((attachments?.writes.length ?? 0) > 0 ? [join(dir, 'attachments')] : [])];
  const creatable = new Set([runsDir, ...folders]);
  for (const folder of folders) await assertDirUsable(folder);

  // Preflight final: vuelve a validar TODOS los destinos (modelo, manifiesto, escenarios y
  // corridas incluidos) justo antes de tocar disco, para que ningún camino nuevo que se añada aquí
  // pueda olvidarse de la comprobación. Nada se ha escrito todavía en este punto.
  for (const { dest, content } of writes) {
    if (content !== null) await assertValidDestination(dest, creatable);
  }

  // A refused write removes the folders it created (still empty), so a copy leaves nothing behind.
  const created = await makeFolders(dir, [...(runWrites.length > 0 ? [runsDir] : []), ...folders]);
  try {
    // Fase 1: todos los temporales. Si alguno falla, se borran los ya creados y no se renombra
    // nada — los destinos anteriores (si existían) quedan exactamente como estaban.
    const tmpPaths = await writeTemps(dir, writes, fsImpl, held);

    // Fase 2: commit secuencial con rollback (ver `commitWithRollback`) — ya no es un `Promise.all`
    // de renames independientes: un fallo a mitad de camino deshace lo ya hecho en vez de dejar el
    // guardado a medias.
    await commitWithRollback(dir, writes, tmpPaths, fsImpl, held);
  } catch (error) {
    await removeFolders(dir, created);
    throw error;
  }

  // Snapshot posterior a la escritura: para el próximo `writeProjectFolder` de este proceso, "lo
  // que acabamos de escribir" ya cuenta como "lo último que vimos" (solo para los archivos
  // rastreados; ver `assertNoExternalChanges`).
  // What the save wrote, and what it left because the folder already held it (a run, an attachment).
  const holding = diagramOnly ? [] : documentNames(document, new Map());
  const written = [...(copy?.writes ?? []), ...aside, ...trackedWrites, ...removals, ...retired].map(({ dest }) => dest);
  await rememberWritten([...written, ...(attachments?.changed() ?? [])], held, pathsOf(dir, writes, holding));
  // «Save as» and a copy replace the folder: nothing in it is unaccounted for.
  if (!diagramOnly && (options.saveAs === true || copy !== null)) seenFiles.set(resolve(dir), WHOLE);
  if (!diagramOnly) {
    noteScenarioFiles(dir, document.scenarios, dropped.gone);
    noteProcesses(dir, document, false);
  }
  return copy?.report() ?? attachments?.report() ?? NO_REPORT;
}

/** What a save in place found in the folder that another program added (#1392). */
interface UnseenInFolder {
  /** The processes of the document, with the slug and id the disk has them under. */
  readonly own: Matched['own'];
  /** Another program's processes, which the manifest goes on listing; absent when there are none. */
  readonly added?: { readonly processes: Matched['foreign']; readonly version3: boolean; readonly limits: ProjectDocument['limits'] } | undefined;
  /** `E-CARPETA-OCUPADA` when another program's process sits where the document writes another. */
  readonly refuse: () => void;
}

/**
 * The processes of the manifest on disk against those of `document`, and whether a process this
 * session never saw is where the document writes a different one. `null` when the
 * folder is not this project's, or is the new destination of a «Save as».
 */
async function unseenInFolder(dir: string, document: ProjectDocument, options: WriteProjectOptions): Promise<UnseenInFolder | null> {
  const known = knownAt([dir]);
  if (options.saveAs === true && known === null) return null;
  let manifest: Record<string, unknown>;
  let disk: ProcessManifest[];
  try {
    const target = join(dir, MANIFEST_FILE);
    if (await isSymlink(target)) return null;
    const parsed = parseProjectJson(await readFile(target, 'utf8'));
    // A version 1 folder lists no processes; another project's folder is not this save's to merge.
    if (!isPlainObject(parsed) || parsed.id !== document.id || (parsed.version !== 2 && parsed.version !== 3)) return null;
    manifest = parsed;
    disk = readRepositoryManifest(parsed);
  } catch {
    return null; // no manifest that reads: nothing tells of another program's
  }
  const { own, pairs, foreign } = matchProcesses(document, disk, known);
  const informed = known?.informed === true;
  let clash: string | undefined;
  const added: ProcessManifest[] = [];
  for (const m of foreign) {
    const model = join(dir, PROCESSES_DIR, m.slug, MODEL_FILE);
    // One this build cannot read stays as before.
    if ((await isSymlink(dirname(model))) || !(await isRegularFile(model))) continue;
    if (own.some((p) => p.slug === m.slug)) clash ??= informed ? `${PROCESSES_DIR}/${m.slug}` : undefined;
    else added.push(m);
  }
  if (informed) {
    for (const { disk: m, mine, unseen } of pairs) {
      if (!unseen) continue;
      const xml = await readFile(join(dir, PROCESSES_DIR, m.slug, MODEL_FILE)).then((b) => withoutMark(decodeBpmnBytes(b).xml), () => null);
      if (xml !== null && (m.name !== mine.name || xml !== mine.model.xml)) clash ??= `${PROCESSES_DIR}/${m.slug}`;
    }
  }
  return {
    own,
    ...(added.length === 0 ? {} : { added: { processes: added, version3: manifest.version === 3, limits: manifest.limits as ProjectDocument['limits'] } }),
    refuse: () => {
      if (clash === undefined) return;
      throw new ProjectIOError(
        'E-CARPETA-OCUPADA',
        `"${clash}" lo añadió otro programa donde este proyecto escribe otra cosa; no se guardó nada. Guarda en otro destino («Guardar como»).`,
      );
    },
  };
}

/**
 * Whether the run file read as `existing` already holds the JSON value of `content`, however it is
 * formatted or encoded (a mark, CRLF, bytes that are not UTF-8). A save leaves such a file as it is:
 * it is never refused over it, nor are its bytes replaced (#1421).
 */
function saysTheSame(existing: string, content: string): boolean {
  try {
    return isDeepStrictEqual(parseProjectJson(withoutMark(existing)), JSON.parse(content));
  } catch {
    return false; // not JSON, or over a bound: another content
  }
}

/**
 * The bytes of `dest` when they start with a byte order mark and hold what `content` would write (the
 * same text, or the same JSON value however it is formatted), else `null`. A save writes those back,
 * so an untouched file keeps its mark and its bytes (#1070).
 */
async function markedOriginal(dest: string, content: string): Promise<Buffer | null> {
  try {
    if (!(await isRegularFile(dest))) return null;
    const bytes = await readFile(dest);
    if (bytes[0] !== 0xef || bytes[1] !== 0xbb || bytes[2] !== 0xbf) return null;
    // Fatal: a file that is not UTF-8 is written again, as before.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text === content || isDeepStrictEqual(parseProjectJson(text), JSON.parse(content)) ? bytes : null;
  } catch {
    return null; // unreadable, or not JSON: the write goes on as it would
  }
}

/**
 * Gives each composed write of `writes` the bytes of a marked file that already says it
 * (`markedOriginal`). After `assertNoExternalChanges`: a file replaced from outside is not parsed.
 */
async function keepMarked(writes: readonly PendingWrite[]): Promise<void> {
  for (const write of writes) {
    if (typeof write.content === 'string') write.content = (await markedOriginal(write.dest, write.content)) ?? write.content;
  }
}

/**
 * #1361, #1421: gives each write of `writes` (manifest, model, scenario or run) the bytes of the file it
 * was read from, when those are not UTF-8 and still say it (`scenarioOriginal`): the file of the same
 * process (`scenarioSource`), in the folder as its manifest lists it now or, for a copy, in the source
 * (`kept`). `loose` is the one `.bpmn` of a save that writes only that file.
 */
async function keepReadBytes(dir: string, writes: readonly PendingWrite[], document: ProjectDocument, kept: KeptEntries | undefined, loose?: string): Promise<void> {
  const onDisk = async (): Promise<Pick<KeptEntries, 'slugs' | 'models'>> => {
    try {
      const manifests = readRepositoryManifest((await readRepositoryManifestOf(dir)) ?? {});
      return { slugs: manifests.map((m) => m.slug), models: Object.fromEntries(manifests.map((m) => [m.slug, m.model.id])) };
    } catch {
      return { slugs: [] }; // version 1, or no manifest that reads
    }
  };
  const from = kept ?? (await onDisk());
  const to = { first: processesOf(document)[0]!.slug, survivor: survivorOf(document, from) };
  for (const write of writes) {
    if (typeof write.content !== 'string') continue;
    const parts = relative(dir, write.dest).split(sep);
    const slug = parts[0] === PROCESSES_DIR ? parts[1]! : null;
    const name = parts.slice(slug === null ? 0 : 2).join('/');
    const model = name === MODEL_FILE || name === loose;
    if (!model && name !== MANIFEST_FILE && !name.endsWith(SCENARIO_SUFFIX) && !name.endsWith(RUN_SUFFIX)) continue;
    const source = name === MANIFEST_FILE || loose !== undefined ? '' : scenarioSource(slug, from, to);
    if (source === undefined) continue;
    const path = join(dir, source, name);
    const bytes = kept !== undefined ? kept.objects.get(`${source}${name}`) : (await isRegularFile(path)) ? await readFile(path).catch(() => null) : null;
    if (bytes === undefined || bytes === null || isUtf8(bytes)) continue;
    if (model) {
      // Read as a folder's model is, or as a `.lila`'s (a copy from one): the same text, the same model.
      const read = decodeBpmnBytes(bytes);
      if (read.encoding !== undefined && (withoutMark(read.xml) === write.content || textOf(bytes) === write.content)) write.content = bytes;
    } else {
      write.content = scenarioOriginal(bytes, JSON.parse(write.content), name === MANIFEST_FILE ? manifestValue : undefined) ?? write.content;
    }
  }
}

/** The revisions of the version 1 manifest of `dir`, when it is that of the project `id`. */
async function rootRevisionsOf(dir: string, id: string): Promise<Readonly<Record<string, number>>> {
  try {
    const target = join(dir, MANIFEST_FILE);
    if (await isSymlink(target)) return {};
    const parsed = parseProjectJson(await readFile(target, 'utf8'));
    if (!isPlainObject(parsed) || parsed.id !== id || !isPlainObject(parsed.scenarioRevisions)) return {};
    return parsed.scenarioRevisions as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * #1392: the revisions of `mine`, plus the one `disk` gives each scenario that stays in `folder`
 * although `mine` does not have it. Without it, its runs change state.
 */
async function withKeptRevisions(
  folder: string,
  disk: Readonly<Record<string, number>>,
  mine: Pick<ProjectDocument, 'scenarios' | 'scenarioRevisions'>,
  removals: readonly PendingWrite[],
): Promise<Readonly<Record<string, number>>> {
  const names = Object.keys(disk).filter((name) => name.endsWith(SCENARIO_SUFFIX) && !Object.hasOwn(mine.scenarios, name));
  if (names.length === 0) return mine.scenarioRevisions;
  const revisions = { ...mine.scenarioRevisions };
  const removed = new Set(removals.map(({ dest }) => dest));
  for (const name of names) {
    const path = join(folder, name);
    if (!removed.has(path) && (await isRegularFile(path))) revisions[name] = disk[name]!;
  }
  return revisions;
}

/** After a commit and its snapshots: this process owns `scenarios` in `folder`, and no longer `gone`. */
function noteScenarioFiles(folder: string, scenarios: Readonly<Record<string, unknown>>, gone: readonly string[]): void {
  for (const path of gone) ownedScenarios.delete(path);
  for (const name of Object.keys(scenarios)) ownScenario(join(folder, name));
  knownFolders.add(resolve(folder));
}

/** The files of `dir` a commit leaves as the document has them: `writes`, and the names in `holding`. */
function pathsOf(dir: string, writes: readonly PendingWrite[], holding: readonly string[]): string[] {
  const written = writes.filter(({ content }) => content !== null).map(({ dest }) => dest);
  return [...new Set([...written, ...holding.map((name) => join(dir, ...folderEntryPath(name).split('/')))])];
}

/**
 * Records what a commit wrote, still under its lock; if the lock was lost meanwhile, `forgetSnapshots`.
 * `leaves` are recorded in `seenFiles` the same way (#1401).
 */
async function rememberWritten(paths: readonly string[], held: LockHeld | undefined, leaves: readonly string[]): Promise<void> {
  for (const path of paths) await rememberSnapshot(path);
  for (const path of leaves) {
    const snapshot = await currentSnapshot(path);
    if (snapshot !== null) seenFiles.set(path, snapshot);
  }
  if (held !== undefined && !(await held())) {
    forgetSnapshots(paths);
    for (const path of leaves) seenFiles.set(path, { mtimeMs: -1, size: -1 });
  }
}

/**
 * `E-MANIFEST` when the folder's manifest declares a version this build does not read (above 3, RM-01
 * § 1.4; or not 1, 2 or 3 at all), the same refusal as the reader's: a newer build's repository is
 * not overwritten with an older layout. Checked before anything is written. A missing or unreadable
 * manifest, or one without a numeric `version`, passes: the other guards deal with those.
 */
async function assertKnownManifestVersion(dir: string): Promise<void> {
  const target = join(dir, MANIFEST_FILE);
  if (await isSymlink(target)) return;
  let parsed: unknown;
  try {
    parsed = parseProjectJson(await readFile(target, 'utf8'));
  } catch {
    return;
  }
  if (isPlainObject(parsed) && typeof parsed.version === 'number' && ![1, 2, 3].includes(parsed.version)) {
    throw new ProjectIOError(
      'E-MANIFEST',
      `"${MANIFEST_FILE}" declara la versión ${parsed.version}; esta versión de Lila Modeler entiende la 1, la 2 y la 3 y no la sobrescribe.`,
    );
  }
}

/**
 * `E-SYMLINK` si `path` es un enlace y `E-DESTINO-INVALIDO` si existe y no es una carpeta: las
 * carpetas que el repositorio crea (`processes/`, `processes/<slug>/`, su `runs/`), con el mismo
 * criterio que `assertRunsDirUsable`.
 */
async function assertDirUsable(path: string): Promise<void> {
  await assertNotSymlink(path);
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  if (!info.isDirectory()) {
    throw new ProjectIOError('E-DESTINO-INVALIDO', `"${path}" existe y no es una carpeta; no se puede guardar el repositorio ahí.`);
  }
}

/**
 * Escribe un repositorio (ADR-029, #498): el manifiesto `version: 2` y, por proceso, su modelo, sus
 * escenarios y sus corridas en `processes/<slug>/`, con las mismas guardias que la versión 1
 * (`E-CARPETA-OCUPADA` en «Guardar como», `E-CAMBIO-EXTERNO`, `E-RUN-DUPLICADO`, symlinks y
 * destinos inválidos) y el mismo commit con rollback. Si la carpeta todavía era un proyecto versión
 * 1, los archivos del primer proceso se retiran de la raíz en el mismo commit: se MUEVEN, y así una
 * versión anterior de la app no abre ese `model.bpmn` viejo ni reescribe el manifiesto encima del
 * repositorio. Un repositorio se guarda entero: ni `modelFile` ni `diagramOnly` tienen sentido aquí.
 *
 * A version 3 document (RM-01 § 1, § 7) also writes the process ids in the manifest and its catalog
 * objects, `catalog/<type>/<id>.json`: an object whose file already holds it (however formatted) is
 * not written again, and the file of an object removed from the document is removed — only if this
 * process read it as an object, so a file someone else just added is never deleted. Broken object
 * files and every other file of the folder are left alone. Order: process files and objects, then
 * the manifest, then the removals.
 */
async function writeRepositoryFolder(
  dir: string,
  document: ProjectDocument,
  options: WriteProjectOptions,
  fsImpl: WriteProjectFsImpl,
  copy: CopyPlan | null,
  held: LockHeld | undefined,
  unseen: UnseenInFolder | null,
): Promise<WriteReport> {
  if ((options.modelFile ?? MODEL_FILE) !== MODEL_FILE || options.diagramOnly === true) {
    throw new ProjectIOError(
      'E-DESTINO-INVALIDO',
      'Un proyecto con varios procesos se guarda entero; no puede escribirse solo un diagrama.',
    );
  }
  if (options.saveAs === true) await assertFolderNotOccupied(dir, document.id);
  await assertKnownManifestVersion(dir);

  const version3 = formatVersionOf(document) === 3;
  const processesDir = join(dir, PROCESSES_DIR);
  // A version 3 process without an id gets a fresh one on every save, as in `encodeLila`; callers
  // keep ids stable by giving them to the document first (`asVersion3`, which the app does).
  // #1392: another program's processes stay listed, as they are; their files are not touched.
  const added = unseen?.added;
  const manifest3 = version3 || (added !== undefined && added.version3);
  const processes = processesOf(document).map((p) => (manifest3 && p.id === undefined ? { ...p, id: newProcessId() } : p));
  const listed: readonly ProcessDocument[] = [
    ...processes,
    ...(added?.processes ?? []).map((m) => ({ ...m, ...(manifest3 && m.id === undefined ? { id: newProcessId() } : {}), model: { ...m.model, xml: '' }, scenarios: {}, runs: [] })),
  ];
  const written3 = added === undefined ? document : { ...document, limits: document.limits ?? added.limits };
  const creatable = new Set<string>([processesDir]);
  // #1441: the bytes of what cannot be read and this save writes over, or the upgrade would leave at
  // the root, where no later open looks. A copy places them itself (`placeKeptEntries`).
  const aside: PendingWrite[] = [];
  await assertDirUsable(processesDir);
  // The slugs the folder already lists. A process whose slug is not among them is NEW for this
  // save, and its folder must not already hold another process's scenarios or runs (QA of #511).
  const enDisco = await readRepositoryManifestOf(dir).catch(() => null);
  let listados = new Set<string>();
  /** The model id of each listed process. */
  let modelos = new Map<string, string>();
  let revisiones = new Map<string, Readonly<Record<string, number>>>();
  try {
    if (enDisco !== null) {
      const manifests = readRepositoryManifest(enDisco);
      listados = new Set(manifests.map((m) => m.slug));
      modelos = new Map(manifests.map((m) => [m.slug, m.model.id]));
      revisiones = new Map(manifests.map((m) => [m.slug, m.scenarioRevisions]));
    }
  } catch {
    // A manifest that does not read: no slug on disk counts as listed.
  }
  const trackedWrites: PendingWrite[] = [];
  const runWrites: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  for (const process of processes) {
    const processDir = join(processesDir, process.slug);
    await assertDirUsable(processDir);
    creatable.add(processDir);
    const own = trackedWrites.length;
    trackedWrites.push({ dest: join(processDir, MODEL_FILE), content: process.model.xml });
    for (const [name, scenario] of Object.entries(process.scenarios)) {
      const dest = join(processDir, name);
      trackedWrites.push({ dest, content: entryJson(dir, dest, scenario) });
    }
    const runsDir = join(processDir, RUNS_DIR);
    if (process.runs.length > 0) {
      await assertDirUsable(runsDir);
      creatable.add(runsDir);
    }
    for (const run of process.runs) {
      const dest = join(runsDir, `${run.id}${RUN_SUFFIX}`);
      await assertValidDestination(dest, creatable);
      const content = entryJson(dir, dest, run);
      let existing: string | null = null;
      try {
        existing = await readFile(dest, 'utf8');
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      if (existing === null) runWrites.push({ dest, content });
      else if (existing !== content && !saysTheSame(existing, content)) {
        throw new ProjectIOError(
          'E-RUN-DUPLICADO',
          `La corrida "${run.id}" ya existe en "${dest}" con contenido distinto; no se sobrescribe.`,
        );
      }
    }
    // Only this process's writes: all of them, for each process, would be quadratic.
    if (copy === null) for (const write of (await keptAside(processDir, processDir, trackedWrites.slice(own), false)).writes) aside.push(write);
  }
  // Versión 1 → repositorio: los archivos del primer proceso salen de la raíz (ver arriba). Solo si
  // la carpeta no era ya un repositorio, y solo los que son de ese proceso.
  const occupied = await holdsProject(dir);
  const fromRoot = enDisco === null && occupied; // #1562
  if (fromRoot) {
    const first = processes[0]!;
    const candidates = [
      join(dir, MODEL_FILE),
      ...Object.keys(first.scenarios).map((name) => join(dir, name)),
      ...first.runs.map((run) => join(dir, RUNS_DIR, `${run.id}${RUN_SUFFIX}`)),
    ];
    for (const path of candidates) {
      if (await isRegularFile(path)) removals.push({ dest: path, content: null });
    }
  }

  // #1359: the scenarios a process no longer has; on the version 1 → repository move, also those at
  // the root. Retired with the other removals, after the manifest.
  const dropped: string[] = [];
  const scan = [
    ...processes.map((p) => ({
      folder: join(processesDir, p.slug),
      scenarios: p.scenarios,
      same: () => modelos.get(p.slug) === p.model.id,
    })),
    ...(enDisco === null
      ? [{ folder: dir, scenarios: processes[0]!.scenarios, same: () => isRootProcess(dir, processes[0]!.model.id) }]
      : []),
  ];
  for (const { folder, scenarios, same } of scan) {
    // «Save as» and «New» delete no scenario.
    const found = await scenarioRemovals(folder, scenarios, async () => options.saveAs !== true && (await same()));
    dropped.push(...found.gone);
    for (const removal of found.removals) removals.push(removal);
  }
  // #1506: another program made the repository since this session knew the folder as version 1 (`r:`,
  // which a later read or write replaces). What was read at the root and deleted here is now in the
  // folder of that model's process.
  const rootHeld = enDisco === null || copy !== null || options.saveAs === true ? undefined : knownAt([dir])?.held;
  const wasRoot = processes.find((p) => rootHeld?.has(`r:${p.model.id}`));
  const relocated: PendingWrite[] = [];
  if (wasRoot !== undefined) {
    const found = await scenarioRemovals(join(processesDir, wasRoot.slug), wasRoot.scenarios, () => modelos.get(wasRoot.slug) === wasRoot.model.id, dir);
    dropped.push(...found.gone);
    const already = new Set(removals.map(({ dest }) => dest));
    for (const removal of found.removals) if (!already.has(removal.dest)) relocated.push(removal);
    for (const removal of relocated) removals.push(removal);
  }

  // #1399: what the root holds of a process that is none of these goes to a folder of its own.
  const left = copy !== null || options.saveAs === true ? NOTHING_RETIRED : await replacedRoot(dir, document.id, processes, processes.map((p) => p.slug));
  for (const folder of left.folders) creatable.add(folder);
  for (const write of left.writes) aside.push(write);
  for (const removal of left.removals) removals.push(removal);

  // #1392: the scenarios a folder keeps keep their revision.
  const revised: ProcessDocument[] = [];
  for (const p of listed) {
    const disk = copy === null ? revisiones.get(p.slug) : undefined;
    const scenarioRevisions = disk === undefined ? p.scenarioRevisions : await withKeptRevisions(join(processesDir, p.slug), disk, p, removals);
    revised.push({ ...p, scenarioRevisions });
  }
  const manifestWrite: PendingWrite = {
    dest: join(dir, MANIFEST_FILE),
    content: manifestText(manifest3 ? version3ManifestOf(written3 as ProjectDocument, revised) : repositoryManifestOf(withProcesses(document, revised, { repository: true })), 'es'),
  };

  // Only a folder that holds a version 1 project: «Save as» also takes one with files of another program.
  if (copy === null && enDisco === null && (await isRegularFile(join(dir, MODEL_FILE)))) {
    const to = join(processesDir, processes[0]!.slug);
    const left = await keptAside(dir, to, [...trackedWrites, ...runWrites], true);
    for (const write of left.writes) {
      aside.push(write);
      if (dirname(write.dest) !== to) creatable.add(dirname(write.dest));
    }
    const retired = new Set(removals.map(({ dest }) => dest));
    for (const removal of left.removals) if (!retired.has(removal.dest)) removals.push(removal);
  }

  const objects = version3
    ? await catalogChanges(dir, document.catalog ?? [], creatable, copy?.objects)
    : { writes: [], removals: [], kept: new Set<string>(), unreadable: undefined };
  const maps = version3 ? await mapChanges(dir, document.maps ?? [], creatable, copy?.objects) : { writes: [], removals: [], kept: new Set<string>(), unreadable: undefined };
  const measurements = version3
    ? await measurementChanges(dir, document.measurements ?? [], creatable, options.overwrite === true, copy?.objects)
    : { writes: [], removals: [], kept: new Set<string>() };
  const quality = version3
    ? await qualityChanges(dir, document, creatable, options.overwrite === true, copy?.objects)
    : { writes: [], removals: [], kept: new Set<string>() };
  const versions = version3
    ? await versionChanges(dir, document, creatable, options.overwrite === true, copy?.objects)
    : { writes: [], removals: [], kept: new Set<string>() };
  // Maps are written and removed with the catalog objects (RM-02 § 2.5 "Folder"), and so are the measurement files,
  // the version cards and the quality records with their switch.
  const catalog = {
    writes: [...objects.writes, ...maps.writes, ...measurements.writes, ...versions.writes, ...quality.writes],
    removals: [...objects.removals, ...maps.removals, ...measurements.removals, ...versions.removals, ...quality.removals],
    kept: new Set([...objects.kept, ...maps.kept, ...measurements.kept, ...versions.kept, ...quality.kept]),
  };
  const { early, late } = copy === null ? { early: [], late: [] } : await copyRemovals(dir, copy, [...removals, ...catalog.removals], occupied);
  const replaced = [...early, ...late];
  for (const folder of copy?.folders() ?? []) {
    await assertDirUsable(folder);
    creatable.add(folder);
  }

  await assertNoExternalChanges(
    [...trackedWrites, ...catalog.writes, manifestWrite, ...removals, ...catalog.removals, ...replaced],
    options.overwrite === true,
    // #1506: this session never read them where they are now: the refusal names them.
    relocated,
  );
  if (copy !== null) await assertCopyKnows(dir, [...copy.writes, ...replaced], options.overwrite === true);
  // A new process that landed on the folder of a process deleted earlier (the writer never deletes
  // folders) would inherit its scenarios and runs on the next read, and one that landed on a folder
  // created after the project was opened (#517, item 2: the app's `occupiedSlugs` is a snapshot
  // taken on open) would overwrite its model. The app avoids the slugs it knows of (`processSlug`);
  // this is the disk layer's own refusal, listed right before writing, and it deletes nothing. It
  // runs after `assertNoExternalChanges` (#517): a manifest edited by hand that drops an open
  // process makes that process look new here, and what to report is the change on disk
  // (`E-CAMBIO-EXTERNO`), not its own folder.
  const ours = [...trackedWrites, ...aside, ...(copy?.writes ?? [])];
  for (const process of processes) {
    if (listados.has(process.slug)) continue;
    const ajenos = await foreignFiles(join(processesDir, process.slug), process, ours);
    if (ajenos.length > 0) {
      throw new ProjectIOError(
        'E-CARPETA-OCUPADA',
        `"${PROCESSES_DIR}/${process.slug}/" ya tiene archivos de otro proceso (${ajenos.join(', ')}); el proceso nuevo necesita otra carpeta.`,
      );
    }
  }
  // The version 1 → repository move also removes the root scenarios: one that appeared at the root
  // holds something else than what moves to the process folder (#1028).
  const moved = (fromRoot ? Object.entries(processes[0]!.scenarios) : []).map(
    ([name, scenario]): PendingWrite => ({ dest: join(dir, name), content: `${JSON.stringify(scenario, null, 2)}\n` }),
  );
  await keepReadBytes(dir, [manifestWrite, ...trackedWrites, ...moved, ...runWrites], document, options.kept);
  await keepMarked([manifestWrite, ...trackedWrites, ...moved]);
  makeReadable(dir, [...trackedWrites, ...moved, ...runWrites]);
  await assertNothingAppeared(dir, [...trackedWrites, ...catalog.writes, ...moved], options.overwrite === true);
  unseen?.refuse();
  // #1441, after those two: a file that appeared or changed is said to have changed.
  const excluded = objects.unreadable ?? maps.unreadable;
  if (excluded !== undefined) throw new ProjectIOError('E-DOCUMENTO', excludedFile(excluded));
  // The manifest goes after every process file and before the retirements (QA of #511, nit 4): a
  // crash half-way through the first version 2 save leaves the version 1 manifest pointing at the
  // root files, still there, instead of a version 2 one pointing at folders not written yet.
  // Version 3 (RM-01 § 7): the objects go with the process files, before the manifest; the objects
  // removed go last, with the retirements.
  // A copy (RM-04 § 14, "Folder commit order"): the kept entries first; the files the copy does not
  // write are removed (the destination is replaced whole), the catalog and reserved ones before the
  // manifest, the process files after it, with the retirements.
  const attachments = copy === null ? await planAttachments(dir, document, options) : null;
  if ((attachments?.writes.length ?? 0) > 0) {
    await assertDirUsable(join(dir, 'attachments'));
    creatable.add(join(dir, 'attachments'));
  }
  const writes: PendingWrite[] = [
    ...(copy?.writes ?? []),
    ...(attachments?.writes ?? []),
    ...aside,
    ...trackedWrites,
    ...runWrites,
    ...catalog.writes,
    ...early,
    manifestWrite,
    ...late,
    ...removals,
    ...catalog.removals,
    ...(attachments?.removals ?? []),
  ];
  for (const { dest, content } of writes) {
    if (content !== null) await assertValidDestination(dest, creatable);
  }
  const created = await makeFolders(dir, creatable);
  try {
    const tmpPaths = await writeTemps(dir, writes, fsImpl, held);
    await commitWithRollback(dir, writes, tmpPaths, fsImpl, held);
  } catch (error) {
    await removeFolders(dir, created);
    throw error;
  }
  // The object files now hold exactly the document's objects, written or kept: those are the ones a
  // later save may remove, and an external change to them is `E-CAMBIO-EXTERNO`.
  for (const path of catalog.kept) catalogObjectFiles.add(path);
  const written = [...(copy?.writes ?? []), ...aside, ...trackedWrites, ...catalog.writes, manifestWrite, ...removals, ...catalog.removals, ...replaced];
  const holding = [...documentNames(written3 as ProjectDocument, copy?.objects ?? new Map()), ...(copy?.names ?? []), ...(attachments?.right ?? [])];
  await rememberWritten([...written.map(({ dest }) => dest), ...catalog.kept, ...(attachments?.changed() ?? [])], held, pathsOf(dir, writes, holding));
  if (options.saveAs === true || copy !== null) seenFiles.set(resolve(dir), WHOLE);
  for (const { dest } of [...catalog.removals, ...replaced]) catalogObjectFiles.delete(dest);
  for (const p of processes) noteScenarioFiles(join(processesDir, p.slug), p.scenarios, []);
  noteScenarioFiles(dir, {}, dropped);
  // What was written, without another program's: those stay unseen (#1392).
  noteProcesses(dir, document, false);
  return copy?.report() ?? attachments?.report() ?? NO_REPORT;
}

/**
 * What saving `objects` changes under `catalog/` (RM-01 § 2, § 5.3): a write for each object whose
 * file does not already hold it, and a removal for each object file this process read or wrote as
 * an object (`catalogObjectFiles`) whose object is no longer in the document; `kept` is the files of
 * the document's objects. Adds the folders it needs to `creatable`.
 * `E-DOCUMENTO` for an object that is not one, or the same type and id twice.
 */
async function catalogChanges(
  dir: string,
  objects: readonly CatalogObject[],
  creatable: Set<string>,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[]; kept: ReadonlySet<string>; unreadable?: string | undefined }> {
  const catalogDir = join(dir, CATALOG_DIR);
  const writes: PendingWrite[] = [];
  const kept = new Set<string>();
  let unreadable: string | undefined;
  for (const object of objects) {
    const problem = catalogObjectProblem(object);
    if (problem !== null) throw new ProjectIOError('E-DOCUMENTO', `${catalogObjectPath(object)}: ${problem}`);
    const dest = join(dir, catalogObjectPath(object));
    if (kept.has(dest)) throw new ProjectIOError('E-DOCUMENTO', `${catalogObjectPath(object)} está dos veces en el catálogo.`);
    kept.add(dest);
    await assertDirUsable(catalogDir);
    creatable.add(catalogDir);
    const typeDir = join(catalogDir, object.type);
    await assertDirUsable(typeDir);
    creatable.add(typeDir);
    // A copy writes an unchanged object with the bytes it was read from (RM-04 § 9.1).
    const read = originals?.get(catalogObjectPath(object));
    const original = read !== undefined && sameCatalogObjectBytes(read, object) ? read : undefined;
    // Not opened when it is not a regular file: the preflight refuses that destination.
    if (await isRegularFile(dest)) {
      const current = await readFile(dest);
      if (original !== undefined ? current.equals(original) : sameCatalogObject(textOf(current), object)) continue;
      // #1441: an adopted object with the id of a file that does not read.
      if (originals === undefined && !catalogObjectFiles.has(dest) && !('object' in readCatalogObject(object.type, object.id, textOf(current)))) {
        unreadable ??= catalogObjectPath(object);
      }
    }
    writes.push({
      dest,
      content: original ?? composed(dir, dest, object, () => catalogObjectText(object)),
    });
  }
  const removals: PendingWrite[] = [];
  if (await isSymlink(catalogDir)) return { writes, removals, kept, unreadable };
  for (const type of await listDir(catalogDir)) {
    if (!isCatalogType(type.name) || !type.isDirectory()) continue;
    const typeDir = join(catalogDir, type.name);
    for (const entry of await listDir(typeDir)) {
      if (!entry.isFile() || !entry.name.endsWith(JSON_SUFFIX)) continue;
      const path = join(typeDir, entry.name);
      // Only a file this process read or wrote as an object; if it changed since, whatever it holds
      // now, `assertNoExternalChanges` refuses the save instead of deleting someone else's work.
      if (!kept.has(path) && catalogObjectFiles.has(path)) removals.push({ dest: path, content: null });
    }
  }
  return { writes, removals, kept, unreadable };
}

/**
 * What saving `maps` changes under `maps/` (RM-02 § 2.5): a write for each map whose file does not
 * already hold it (however formatted), with the bytes it was read from when a copy carries them and
 * it is unchanged, and a removal for each map file this process read or wrote as a map whose map is
 * no longer in the document. Every other file under `maps/` is left alone. `E-DOCUMENTO` for a map
 * that is not one, or the same id twice.
 */
async function mapChanges(
  dir: string,
  maps: readonly MapDocument[],
  creatable: Set<string>,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[]; kept: ReadonlySet<string>; unreadable?: string | undefined }> {
  const mapsDir = join(dir, MAPS_DIR);
  const writes: PendingWrite[] = [];
  const kept = new Set<string>();
  let unreadable: string | undefined;
  for (const map of maps) {
    const entry = `${MAPS_DIR}/${(map as { id?: unknown }).id}${JSON_SUFFIX}`;
    if (!isMapDocument(map)) throw new ProjectIOError('E-DOCUMENTO', `${entry}: not a valid map (RM-02 § 2).`);
    const dest = join(dir, entry);
    if (kept.has(dest)) throw new ProjectIOError('E-DOCUMENTO', `${entry} is twice in the maps.`);
    kept.add(dest);
    await assertDirUsable(mapsDir);
    creatable.add(mapsDir);
    // A file that already holds the map, however formatted, is left alone.
    if (await isRegularFile(dest)) {
      const current = asBytes(await readFile(dest));
      if (sameMapBytes(current, map)) continue;
      if (originals === undefined && !catalogObjectFiles.has(dest) && !('map' in readMapBytes(map.id, current))) {
        unreadable ??= entry;
      }
    }
    try {
      // The bytes it was read from when they hold it, else canonical.
      writes.push({ dest, content: mapFileBytes(map, originals?.get(entry)) });
    } catch (error) {
      // Too large even compact (RM-02 § 2.1): refused before anything is written.
      if ((error as { code?: unknown }).code === 'LILA-MAP-LIMIT') throw new ProjectIOError('E-MAPA-LIMITE', (error as Error).message);
      throw error;
    }
  }
  const removals: PendingWrite[] = [];
  if (await isSymlink(mapsDir)) return { writes, removals, kept, unreadable };
  for (const entry of await listDir(mapsDir)) {
    if (!entry.isFile() || !entry.name.endsWith(JSON_SUFFIX)) continue;
    const path = join(mapsDir, entry.name);
    if (!kept.has(path) && catalogObjectFiles.has(path)) removals.push({ dest: path, content: null });
  }
  return { writes, removals, kept, unreadable };
}

/**
 * What saving `files` changes under `records/kpi-observation/` (RM-05 § 2): a write for each file
 * whose disk copy does not already hold it, and a removal for each one this process read or wrote as
 * a measurement file that the document no longer has, or has without measurements. Every other file
 * is left alone.
 *
 * In place (no `originals`), a file on disk that this process did not load as one is never written
 * over: `E-DOCUMENTO` when it cannot be read as the measurements of that KPI, `overwrite` or not
 * (§ 9.1: somebody has to fix it), and `E-CAMBIO-EXTERNO` when it can, for it appeared since the
 * project was read. A copy replaces its destination whole (RM-04 § 9.1); its source is checked by
 * `planCopy`.
 */
async function measurementChanges(
  dir: string,
  files: readonly MeasurementFile[],
  creatable: Set<string>,
  overwrite: boolean,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[]; kept: ReadonlySet<string> }> {
  const folder = join(dir, ...MEASUREMENTS_DIR.split('/'));
  const writes: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  const kept = new Set<string>();
  const seen = new Set<string>();
  if (files.length > 0) for (const path of [dirname(folder), folder]) await assertDirUsable(path);
  else if ((await isSymlink(dirname(folder))) || (await isSymlink(folder))) return { writes, removals, kept };
  const names = (await listDir(folder)).filter((entry) => entry.isFile() && entry.name.endsWith(JSON_SUFFIX)).map((entry) => entry.name);
  for (const file of files) {
    const entry = measurementPath(String((file as { id?: unknown }).id));
    if (!isMeasurementFile(file)) throw new ProjectIOError('E-DOCUMENTO', `${entry}: not a valid measurement file (RM-05 § 2).`);
    if (seen.has(entry)) throw new ProjectIOError('E-DOCUMENTO', `${entry} is twice in the measurements.`);
    seen.add(entry);
    const dest = join(folder, basename(entry));
    // Not opened when it is not a regular file: the preflight refuses that destination.
    const exists = await isRegularFile(dest);
    if (exists && originals === undefined) {
      // `names` tells apart a file whose name only differs in letter case, which a reader excludes.
      const current = names.includes(basename(dest)) ? await readFile(dest).then(asBytes, () => null) : null;
      if (current !== null && sameMeasurementBytes(current, file)) {
        kept.add(dest);
        continue;
      }
      if (!catalogObjectFiles.has(dest)) {
        if (current === null || !('file' in readMeasurementBytes(file.id, current))) {
          throw new ExcludedMeasurementsError('E-DOCUMENTO', entry);
        }
        if (!overwrite) {
          throw new ProjectIOError('E-CAMBIO-EXTERNO', `Cambiaron en disco desde la última lectura/escritura, sin guardar: ${basename(dest)}.`);
        }
      }
    }
    const content = composed(dir, dest, file, () => measurementFileBytes(file, originals?.get(entry)), originals?.get(entry));
    if (content !== null) {
      kept.add(dest);
      for (const path of [dirname(folder), folder]) creatable.add(path);
      writes.push({ dest, content });
    } else if (exists) removals.push({ dest, content: null });
  }
  for (const name of names) {
    const path = join(folder, name);
    if (!seen.has(`${MEASUREMENTS_DIR}/${name}`) && catalogObjectFiles.has(path)) removals.push({ dest: path, content: null });
  }
  return { writes, removals, kept };
}

/**
 * What saving the quality records of `document` and their switch changes under `records/` (RM-10
 * § 2.2): as `measurementChanges` does, with one record per file. Only a file this process read or wrote
 * as one of them is removed; everything else under `records/` is left alone.
 */
async function qualityChanges(
  dir: string,
  document: ProjectDocument,
  creatable: Set<string>,
  overwrite: boolean,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[]; kept: ReadonlySet<string> }> {
  const writes: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  const kept = new Set<string>();
  const files = qualityFiles(document);
  const pathOf = (entry: string): string => join(dir, ...entry.split('/'));
  const onDisk = new Set(await qualityEntries(dir));
  // What each file holds: the source's bytes in a copy, the ones on disk in place.
  const held = new Map<string, Uint8Array>(originals);
  if (originals === undefined) {
    for (const [entry] of files) {
      const current = onDisk.has(entry) ? await readFile(pathOf(entry)).then(asBytes, () => null) : null;
      if (current !== null) held.set(entry, current);
    }
  }
  const refused = refusedQualityFile(document, () => false, (entry) => held.get(entry));
  if (refused !== null) throw new ProjectIOError('E-DOCUMENTO', refusedQuality(refused.entry, refused.why));
  const folders = new Set(files.flatMap(([entry]) => [dirname(dirname(pathOf(entry))), dirname(pathOf(entry))]).filter((path) => path !== dir));
  for (const path of [...folders].sort()) {
    await assertDirUsable(path);
    creatable.add(path);
    if (originals !== undefined || dirname(path) === dir || !(await pathExists(path))) continue;
    // Where the file system ignores letter case, `records/Quality-Audit/` answers here: no reader looks in it.
    const beside = await listDir(dirname(path)).catch(() => []);
    if (beside.length > 0 && !beside.some((entry) => entry.name === basename(path))) {
      throw new ProjectIOError('E-DESTINO-INVALIDO', `"${path}" existe con otras mayúsculas y minúsculas; cambia su nombre antes de guardar registros de calidad.`);
    }
  }
  for (const [entry, value] of files) {
    const dest = pathOf(entry);
    kept.add(dest);
    const content = qualityFileBytes(entry, value, held.get(entry));
    // Not opened when it is not a regular file: the preflight refuses that destination.
    if (originals === undefined && (await isRegularFile(dest))) {
      // None for a file whose name only differs in letter case, which a reader excludes.
      const current = held.get(entry);
      if (current !== undefined && Buffer.from(current).equals(content)) continue;
      if (!catalogObjectFiles.has(dest)) {
        if (current === undefined || 'problem' in readQualityFile(entry, current)) throw new ProjectIOError('E-DOCUMENTO', refusedQuality(entry, 'unreadable'));
        if (!overwrite) {
          throw new ProjectIOError('E-CAMBIO-EXTERNO', `Cambiaron en disco desde la última lectura/escritura, sin guardar: ${basename(dest)}.`);
        }
      }
    }
    writes.push({ dest, content });
  }
  for (const entry of onDisk) {
    const path = pathOf(entry);
    if (!kept.has(path) && catalogObjectFiles.has(path)) removals.push({ dest: path, content: null });
  }
  return { writes, removals, kept };
}

/**
 * What saving the versions of `document` changes under `records/process-version/` (RM-09 §§ 2.2, 3.3):
 * the cards as `measurementChanges` does, with one card per file, and in their folders only the files
 * of `versionContents` not on disk yet (a different one there is refused by `assertNothingAppeared`).
 * Only a card this process read or wrote is removed, its frozen files before it: a crash in between
 * leaves a version that can still be deleted. A copy removes nothing here (`copyRemovals`).
 */
async function versionChanges(
  dir: string,
  document: ProjectDocument,
  creatable: Set<string>,
  overwrite: boolean,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[]; kept: ReadonlySet<string> }> {
  const folder = join(dir, ...VERSIONS_DIR.split('/'));
  const writes: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  const kept = new Set<string>();
  const seen = new Set<string>();
  const cards = document.versions ?? [];
  if (cards.length > 0) for (const path of [dirname(folder), folder]) await assertDirUsable(path);
  else if ((await isSymlink(dirname(folder))) || (await isSymlink(folder))) return { writes, removals, kept };
  const names = (await listDir(folder)).filter((entry) => entry.isFile() && entry.name.endsWith(JSON_SUFFIX)).map((entry) => entry.name);
  for (const card of cards) {
    const entry = versionPath(String((card as { id?: unknown }).id));
    if (!isVersionCard(card)) throw new ProjectIOError('E-DOCUMENTO', `${entry}: not a valid version card (RM-09 § 2.2).`);
    if (seen.has(entry)) throw new ProjectIOError('E-DOCUMENTO', `${entry} is twice in the versions.`);
    seen.add(entry);
    const dest = join(folder, basename(entry));
    if (originals === undefined && (await isRegularFile(dest))) {
      // `names` tells apart a file whose name only differs in letter case, which a reader excludes.
      const current = names.includes(basename(dest)) ? await readFile(dest).then(asBytes, () => null) : null;
      if (current !== null && sameVersionCardBytes(current, card)) {
        kept.add(dest);
        continue;
      }
      if (!catalogObjectFiles.has(dest)) {
        if (current === null || !('card' in readVersionCardBytes(card.id, current))) {
          throw new ProjectIOError('E-DOCUMENTO', excludedVersion(entry));
        }
        if (!overwrite) {
          throw new ProjectIOError('E-CAMBIO-EXTERNO', `Cambiaron en disco desde la última lectura/escritura, sin guardar: ${basename(dest)}.`);
        }
      }
    }
    kept.add(dest);
    for (const path of [dirname(folder), folder]) creatable.add(path);
    writes.push({ dest, content: composed(dir, dest, card, () => versionCardBytes(card, originals?.get(entry)), originals?.get(entry)) });
  }
  const frozen: PendingWrite[] = [];
  for (const [entry, text] of versionContentFiles(document)!) {
    const dest = join(dir, ...entry.split('/'));
    await assertDirUsable(dirname(dest));
    if ((await isRegularFile(dest)) && (await readFile(dest)).equals(Buffer.from(text))) continue;
    for (const path of [dirname(folder), folder, dirname(dest)]) creatable.add(path);
    frozen.push({ dest, content: text });
  }
  if (originals === undefined) {
    for (const name of names) {
      const path = join(folder, name);
      if (seen.has(`${VERSIONS_DIR}/${name}`) || !catalogObjectFiles.has(path)) continue;
      // One by one: a card may name more files than a call takes arguments.
      for (const removal of await frozenRemovals(folder, name.slice(0, -JSON_SUFFIX.length), path)) removals.push(removal);
      removals.push({ dest: path, content: null });
    }
  }
  // The files before the cards that name them.
  return { writes: [...frozen, ...writes], removals, kept };
}

/**
 * The removals of the frozen files of version `id`, whose card file `card` leaves: the regular files
 * of its folder that the card names, spelled exactly so. None through a symlink, and none when the
 * card does not read: a doubt keeps the file.
 */
async function frozenRemovals(folder: string, id: string, card: string): Promise<PendingWrite[]> {
  const bytes = await readFile(card).then(asBytes, () => null);
  const read = bytes === null ? null : readVersionCardBytes(id, bytes);
  if (read === null || !('card' in read)) return [];
  if (!(await listDir(folder)).some((entry) => entry.name === id && entry.isDirectory())) return [];
  const present = new Set((await listDir(join(folder, id))).filter((entry) => entry.isFile()).map((entry) => entry.name));
  return read.card.files.filter(({ name }) => present.has(name)).map(({ name }) => ({ dest: join(folder, id, name), content: null }));
}

/** The text of `E-DOCUMENTO` for a file of the quality records no save writes (RM-10 § 2.4). */
export function refusedQuality(entry: string, why: QualityWriteRefusal): string {
  const texts: Readonly<Record<QualityWriteRefusal, string>> = {
    invalid: `${entry} no es válido como registro de calidad, o está dos veces en el documento.`,
    unreadable: `${entry} no se pudo leer; corrígelo antes a mano.`,
    'too-large': `${entry} pasaría de 1 MiB, lo máximo que admite un registro de calidad.`,
  };
  return `${texts[why]} No se escribió nada.`;
}

/** The text of `E-DOCUMENTO` for a card that would replace the excluded file `entry` (RM-09 § 2.4). */
export function excludedVersion(entry: string): string {
  return `El archivo de versión "${entry}" no se pudo leer; corrígelo antes a mano. No se escribió nada.`;
}

/** The text of `E-DOCUMENTO` for a catalog object or a map that would replace the excluded file `entry` (#1441). */
function excludedFile(entry: string): string {
  return `"${entry}" no se pudo leer y se conserva tal cual, así que no se puede escribir encima. No se escribió nada: corrige o quita ese archivo a mano y vuelve a guardar.`;
}

/** The text of `E-DOCUMENTO` for measurements that would replace the excluded file `entry` (RM-05 § 9.1). */
function excludedMeasurements(entry: string): string {
  return `"${entry}" no se pudo leer y se conserva tal cual, así que las mediciones de ese KPI no se pueden escribir encima. No se escribió nada: corrige o quita ese archivo a mano y vuelve a guardar.`;
}

/**
 * What `processDir` — the folder of a process this project does not list yet — already holds and
 * saving `process` there would overwrite or inherit: its `model.bpmn`, every `*.scenario.json`
 * (same-named or not: none of them was written for this process) and the `runs/*.result.json`
 * that `process` does not hold (a run with its id is compared by its value, `E-RUN-DUPLICADO`).
 * A file that already holds exactly what `writes` would put there is none of those: nothing is lost
 * by writing it, and it is what a save cut short leaves behind (#1172), text or bytes (#1441).
 */
async function foreignFiles(processDir: string, process: Pick<ProcessDocument, 'runs'>, writes: readonly PendingWrite[] = []): Promise<string[]> {
  const stale: string[] = [];
  if (await pathExists(join(processDir, MODEL_FILE))) stale.push(MODEL_FILE);
  const listar = async (folder: string, suffix: string): Promise<string[]> => {
    try {
      return (await readdir(folder, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
        .map((entry) => entry.name);
    } catch (error) {
      if (isNotFound(error) || isNotDirectory(error)) return [];
      throw error;
    }
  };
  stale.push(...(await listar(processDir, SCENARIO_SUFFIX)));
  const runIds = new Set(process.runs.map((run) => `${run.id}${RUN_SUFFIX}`));
  const runsDir = join(processDir, RUNS_DIR);
  if (!(await isSymlink(runsDir))) {
    for (const name of await listar(runsDir, RUN_SUFFIX)) {
      if (!runIds.has(name)) stale.push(`${RUNS_DIR}/${name}`);
    }
  }
  const ours = new Map(writes.map(({ dest, content }) => [dest, content]));
  const foreign: string[] = [];
  for (const name of stale) {
    const content = ours.get(join(processDir, name));
    const same =
      content !== undefined &&
      content !== null &&
      (await isRegularFile(join(processDir, name))) &&
      (await readFile(join(processDir, name)).then(
        async (current) => current.equals(typeof content === 'object' && 'copyFrom' in content ? await readChecked(content.copyFrom) : Buffer.from(content)),
        () => false,
      ));
    if (!same) foreign.push(name);
  }
  return foreign;
}

/**
 * #1441: what keeps the bytes of every scenario of `from` (and run, with `leaving`) that the reader
 * cannot read, for whatever reason it has, and that a save would lose. In place: those one of
 * `writes` would write over, under an `asideNames` name beside them. `leaving` (`from` is the root of
 * a version 1 folder that becomes a repository, `to` its first process): all of them, moved to `to`,
 * where the next open reports them, under their own name when `writes` and the disk leave it free; a
 * link among them refuses the save. A name that already holds the same bytes is taken again, so a save
 * cut short can be tried again. The writes go before the save's own, so the bytes are never nowhere.
 */
async function keptAside(
  from: string,
  to: string,
  writes: readonly PendingWrite[],
  leaving: boolean,
): Promise<{ writes: PendingWrite[]; removals: PendingWrite[] }> {
  // In place, nothing to read where each scenario to write is not there, or still the file this process
  // loaded or wrote: reading them all again would be felt in a large repository.
  const known = async ({ dest }: PendingWrite): Promise<boolean> => {
    if (!dest.endsWith(SCENARIO_SUFFIX)) return true;
    const now = await currentSnapshot(dest);
    return now === null || (ownedScenarios.has(dest) && sameSnapshot(ownedScenarios.get(dest)!, now));
  };
  if (!leaving && (await Promise.all(writes.map(known))).every(Boolean)) return { writes: [], removals: [] };
  const problems: ProjectProblem[] = [];
  await readQuietly(async () => {
    await readScenarios(from, problems, new Map());
    if (leaving) await readRuns(from, problems, new Map());
  });
  // What the save writes itself, and the names chosen here: apart, or a kept copy would be copied again.
  const over = new Map(writes.map(({ dest }) => [folderNameKey(relative(to, dest).split(sep).join('/')), dest]));
  const chosen = new Map<string, Buffer>();
  const listed = new Map<string, Map<string, Dirent[]>>(); // each folder once, by `folderNameKey`
  const identity = (path: string): Promise<string> => lstat(path, { bigint: true }).then((info) => `${info.dev}:${info.ino}`, () => '');
  const aside: PendingWrite[] = [];
  const removals: PendingWrite[] = [];
  // Those that keep their own name first, so that one moved aside takes none of theirs.
  const rank = (file: string): number => Number(over.has(folderNameKey(file)));
  for (const file of problems.map((p) => p.file).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))) {
    const source = join(from, file);
    if (leaving && (await isSymlink(source))) {
      // Moving a link changes where a relative one points; left behind, no open would report it.
      throw new ProjectIOError('E-SYMLINK', `"${file}" es un symlink; al pasar a varios procesos dejaría de informarse. No se escribió nada: quítalo o reemplázalo por el archivo y vuelve a guardar.`);
    }
    if (!(await isRegularFile(source).catch(() => false))) continue;
    const written = over.get(folderNameKey(file));
    if (!leaving && (written === undefined || (await identity(written)) !== (await identity(source)))) continue;
    const bytes = await readFile(source).catch(() => {
      throw new ProjectIOError('E-DOCUMENTO', excludedFile(file));
    });
    const names = asideNames(file);
    for (let name = leaving ? file : names.next().value; ; name = names.next().value) {
      const key = folderNameKey(name);
      if (over.has(key)) continue;
      const held = chosen.get(key);
      if (held?.equals(bytes) === true) break;
      if (held !== undefined) continue;
      const dest = join(to, ...name.split('/'));
      let entries = listed.get(dirname(dest));
      if (entries === undefined) {
        listed.set(dirname(dest), (entries = new Map()));
        for (const entry of await listDir(dirname(dest))) {
          const same = entries.get(folderNameKey(entry.name));
          if (same === undefined) entries.set(folderNameKey(entry.name), [entry]);
          else same.push(entry);
        }
      }
      const there = entries.get(folderNameKey(basename(dest))) ?? [];
      if (there.length > 0 && !(there.every((entry) => entry.name === basename(dest) && entry.isFile()) && bytes.equals(await readFile(dest)))) continue;
      chosen.set(key, bytes);
      aside.push({ dest, content: bytes });
      break;
    }
    if (leaving) removals.push({ dest: source, content: null });
  }
  return { writes: aside, removals };
}

/**
 * Replaces a few files of an existing project folder (#997), checked as `writeProjectFolder` checks
 * its own and committed the same way (`commitWithRollback`): every destination, refused when one
 * changed on disk since this process last read it (`E-CAMBIO-EXTERNO`), temporaries first, no file
 * ever absent. Nothing else of the folder is touched. The caller holds the folder's lock (`held`)
 * and reads each file (`rememberSnapshot`) before building `writes`.
 */
export async function commitProjectFiles(
  dir: string,
  writes: readonly { readonly dest: string; readonly content: string }[],
  fsImpl: WriteProjectFsImpl = {},
  held?: LockHeld,
): Promise<void> {
  await assertWindowsHolds(dir, writes.map(({ dest }) => relative(dir, dest).split(sep).join('/')), fsImpl.platform ?? process.platform);
  for (const { dest } of writes) await assertValidDestination(dest, new Set<string>());
  await assertNoExternalChanges(writes, false);
  await dropLeftoverTemps(dir, writes, held);
  const asked: Phase = new Map();
  const tmpPaths: string[] = [];
  try {
    for (const { dest, content } of writes) {
      assertNoLinks(dir, dest, asked);
      const tmp = `${dest}.tmp-${randomSuffix()}`;
      tmpPaths.push(tmp);
      await writeTemp(tmp, { dest, content });
    }
  } catch (error) {
    await dropFiles(dir, tmpPaths);
    throw error;
  }
  // Not recorded as seen: whoever holds the whole document in this process has not read this change,
  // so its next save is refused instead of undoing it.
  await commitWithRollback(dir, writes, tmpPaths, fsImpl, held);
}
