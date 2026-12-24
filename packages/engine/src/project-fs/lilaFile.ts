/**
 * Reading and writing a `.lila` project file (ADR-027): the same ADR-018 project, zipped into one
 * file instead of spread over a folder. The format itself lives in `@lila-modeler/engine/project` — this
 * module is only the disk half, kept apart from `projectIO.ts` so that the folder reader stays
 * the pure `node:fs` module its header promises.
 *
 * Same rule as `projectIO.ts` about who validates what: in the desktop, `main.ts` has already
 * checked that `file` is an authorized path before getting here. Nothing in this module decides
 * whether a path may be touched. Moved from `apps/desktop/src/` with `projectIO.ts` (#466).
 */
import { lstat, open, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { errorCode, withLilaLock, type LockHeld } from './lock.js';
import { readFile } from './read-file.js';
import {
  ARCHIVE_BYTES,
  attachmentIndex,
  AttachmentError,
  catalogTextOf,
  decodeLilaArchive,
  encodeLila,
  isAttachmentEntry,
  isQualityEntry,
  isLitter,
  folderNameKey,
  formatVersionOf,
  isUtf8,
  keepUnseenRecords,
  readRepositoryManifest,
  lilaRecordPaths,
  ProjectFormatError,
  pruneAttachments,
  readLilaPreserved,
  referredEntries,
  settleAttachments,
  survivorOf,
  sha256Hex,
  unsupportedLilaVersion,
  processesOf,
  VERSIONS_DIR,
  withProcesses,
  withAttachments,
} from '../project/index.js';
import { agentToolMessages } from '../messages/agent-tools.js';
import type { AttachmentIndex, CatalogErrorCode, DecodedLila, LilaPreserved, MapErrorCode, ProcessDocument, ProcessManifest, ProjectDocument, ProjectErrorCode, ProjectProblem, UnloadedCatalogFile } from '../project/index.js';
import {
  assertNotAnotherProject,
  assertPathsUnchanged,
  excludedMeasurements,
  refusedQuality,
  excludedVersion,
  ProjectIOError,
  forgetSnapshots,
  isQuiet,
  matchesName,
  MANIFEST_FILE,
  MODEL_FILE,
  ownsFile,
  ownsScenario,
  PROCESSES_DIR,
  RUN_SUFFIX,
  RUNS_DIR,
  SCENARIO_SUFFIX,
  type FolderKept,
  readChecked,
  rememberLilaCards,
  rememberSnapshot,
  seenLilaCards,
  stagedFor,
  unreadableAttachment,
  writeReport,
  type Measured,
  type WriteProjectOptions,
  type WriteReport,
} from './projectIO.js';
import type { Locale } from '../messages/index.js';
import { fileKeys, knownAt, matchProcesses, noteProcesses, type Known } from './unseen.js';
import { isSymlink } from './paths.js';
import { decodeBpmnBytes } from '../bpmn/decode.js';
import { parseProjectJson } from '../project/json-bounds.js';
import { noteDamagedCarried } from './damaged-carried.js';

/** A scenario or a run of one process, as its folder names it. */
const LAYOUT = /^(?:[^/]+\.scenario|runs\/[^/]+\.result)\.json$/;

/**
 * Traduce un error de formato del motor al `ProjectIOError` que el puente ya sabe reportar. El
 * mapa es explícito a propósito (hallazgo 6 del QA a #323): el vocabulario `E-…` del puente es
 * público y no puede derivarse por cirugía de texto sobre un enum interno del motor —así, añadir
 * un `LILA-…` allí rompe el typecheck aquí en vez de estrenar un código `E-…` sin que nadie lo
 * decida. El mensaje también es propio: todos los demás `ProjectIOError` del escritorio están en
 * español (`projectIO.ts`), y el del motor está en inglés por ser la capa sin idioma.
 */
const CODES: Record<ProjectErrorCode, { readonly code: string; readonly message: string }> = {
  'LILA-DOCUMENT': {
    code: 'E-DOCUMENTO',
    message: 'El documento de proyecto es inválido o de una versión no soportada.',
  },
  'LILA-PROBLEMS': { code: 'E-DIAGNOSTICO', message: 'El diagnóstico del proyecto es inválido.' },
  'LILA-RUN': { code: 'E-CORRIDA', message: 'Hay una corrida guardada inválida.' },
  'LILA-RUN-INPUTS': { code: 'E-ENTRADAS-CORRIDA', message: 'Las entradas de una corrida guardada son inválidas.' },
  'LILA-ENTRY-PATH': {
    code: 'E-ENTRY-PATH',
    message: 'El archivo .lila tiene una entrada con una ruta que no es válida dentro de un proyecto.',
  },
  'LILA-ZIP': { code: 'E-ZIP', message: 'El archivo no es un .lila legible (no se pudo descomprimir).' },
  'LILA-ARCHIVE-DAMAGED': {
    code: 'E-ARCHIVO-DANADO',
    message: 'El archivo .lila está dañado: sus índices no coinciden con su contenido. No se modificó.',
  },
  'LILA-NO-MANIFEST': {
    code: 'E-NO-MANIFEST',
    message: 'Al archivo le falta "lila-project.json": no es un proyecto .lila.',
  },
  'LILA-MANIFEST': {
    code: 'E-MANIFEST',
    message: 'El "lila-project.json" del archivo es inválido o de una versión no soportada.',
  },
  'LILA-NO-MODEL': { code: 'E-NO-MODEL', message: 'Al archivo le falta "model.bpmn": no es un proyecto .lila.' },
  'LILA-ARCHIVE-LIMIT': {
    code: 'E-LIMITE-ARCHIVO',
    message:
      'Este proyecto sería demasiado grande para un archivo .lila (2 GiB y 65 535 entradas como máximo); no se escribió nada. Guardarlo como carpeta no tiene ese límite.',
  },
  'LILA-MAP-LIMIT': {
    code: 'E-MAPA-LIMITE',
    message: 'Un mapa del proyecto pasaría de 2 MiB, lo máximo que admite un archivo de mapa; no se escribió nada.',
  },
  'LILA-NAME-CLASH': {
    code: 'E-NOMBRE-DUPLICADO',
    message:
      'La copia a la carpeta no se escribió: dos entradas serían el mismo archivo en muchos sistemas (solo difieren en mayúsculas o en la forma Unicode). Cambia el nombre de una o quítala en el origen y vuelve a guardar.',
  },
};

/**
 * The public code of a refused catalog operation (#672, ADR-032), explicit for the same reason as
 * `CODES`: `null` means the refusal has no `E-…` code of its own (an unknown object id, a bad
 * argument) and is reported as a plain message.
 */
export const CATALOG_CODES: Readonly<Record<CatalogErrorCode, string | null>> = {
  'LILA-OBJECT-IN-USE': 'E-OBJETO-EN-USO',
  'LILA-REVISION': 'E-REVISION',
  'LILA-NO-OBJECT': null,
  'LILA-CATALOG': null,
};

/** The public code of a refused map operation (RM-02 § 7.3, § 7.4), explicit like `CATALOG_CODES`. */
export const MAP_CODES: Readonly<Record<MapErrorCode, string | null>> = {
  'LILA-PROCESS-IN-USE': 'E-PROCESO-EN-USO',
  'LILA-MAP-IN-USE': 'E-MAPA-EN-USO',
  'LILA-REVISION': 'E-REVISION',
  'LILA-NO-MAP': null,
  'LILA-MAP-INVALID': null,
};

/**
 * The bytes of the `.lila` at `file`. A file of `ARCHIVE_BYTES` or more is refused from its size
 * with `E-LIMITE-ARCHIVO` (RM-04 § 10.1), never with Node's raw `ERR_FS_FILE_TOO_LARGE`; any other
 * failure (`ENOENT` included) is thrown as it is. Every Node reader of an archive goes through it.
 */
export async function readLilaBytes(file: string): Promise<Uint8Array> {
  const tooLarge = (): ProjectIOError =>
    new ProjectIOError('E-LIMITE-ARCHIVO', `El archivo .lila pesa 2 GiB o más: esta versión no puede leerlo. ${basename(file)}`);
  if ((await stat(file)).size >= ARCHIVE_BYTES) throw tooLarge();
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    // It grew past the limit between the `stat` and the read.
    if (errorCode(error) === 'ERR_FS_FILE_TOO_LARGE') throw tooLarge();
    throw error;
  }
}

/**
 * A `ProjectFormatError` as the `ProjectIOError` of `CODES`, and an `AttachmentError` (`LILA-ATTACHMENT`)
 * as `E-ADJUNTO`, with it as `cause`; anything else is thrown as it is.
 */
export function asProjectIOError(error: unknown): never {
  if (error instanceof AttachmentError) {
    const { reason, name, documents } = error.problem;
    const message =
      reason === 'unreadable' && documents !== undefined
        ? `No se pudo leer el archivo adjunto ${JSON.stringify(name ?? '')} (lo usa: ${documents.join(', ')}); no se escribió nada. Vuelve a adjuntarlo o quita el adjunto.`
        : `Operación con un archivo adjunto rechazada: ${error.message}`;
    throw Object.assign(new ProjectIOError('E-ADJUNTO', message), { cause: error });
  }
  if (error instanceof ProjectFormatError) {
    const { code, message } = CODES[error.code];
    if (error.damagedEntry !== undefined) {
      throw new ProjectIOError(
        code,
        `El archivo .lila está dañado: la entrada ${JSON.stringify(error.damagedEntry)} no coincide con su suma de verificación (CRC-32). No se modificó. Abre una copia de seguridad o de recuperación, o pide el archivo de nuevo. Para rescatar lo demás: descomprime una copia, quita de la carpeta ese archivo y cualquier otro que unzip marque como dañado, y abre la carpeta como proyecto (si no se abre, prueba cada carpeta dentro de "processes").`,
        error.damagedEntry,
      );
    }
    if (error.code === 'LILA-MANIFEST' && error.reason === 'too-large') throw new ProjectIOError('E-MANIFEST-LIMITE', agentToolMessages('es').manifestNotWritable());
    if (error.reason === 'inflated') {
      // On read: nothing was going to be written, so not the text of a save (RM-04 § 10.1).
      throw new ProjectIOError(
        code,
        'El archivo .lila dice que descomprimido ocuparía 2 GiB o más: esta versión no puede abrirlo. No se modificó. Se puede descomprimir con cualquier herramienta ZIP y abrir la carpeta como proyecto, que no tiene ese límite.',
      );
    }
    if (error.file !== undefined && isQualityEntry(error.file)) {
      throw new ProjectIOError(code, refusedQuality(error.file, error.reason === 'too-large' ? 'too-large' : 'unreadable'));
    }
    if (error.file !== undefined) throw new ProjectIOError(code, (error.file.startsWith(`${VERSIONS_DIR}/`) ? excludedVersion : excludedMeasurements)(error.file));
    // An entry-path refusal names the entry and the reason (#725), a name clash the two names
    // (RM-04 § 9.1): the fixed text alone would not.
    const named = error.code === 'LILA-ENTRY-PATH' || error.code === 'LILA-NAME-CLASH' || error.code === 'LILA-MAP-LIMIT';
    throw new ProjectIOError(code, named ? `${message} ${error.message}` : message);
  }
  throw error;
}

/**
 * Reads `file` as a `.lila`. Returns the same triple as `readProjectFolder` so both openers can
 * feed the identical IPC reply: `problems` carries the scenarios and runs the archive lost, and
 * `loose` is always `false` — a `.lila` is a project by construction, never a stray diagram.
 * `preserved` is what the archive kept beside the document (`decodeLilaArchive`), for a later
 * «Save as» to pass to `writeLilaFile` (#690).
 */
export async function readLilaFile(
  file: string,
): Promise<{ document: ProjectDocument; problems: readonly ProjectProblem[]; loose: boolean; preserved: LilaPreserved }> {
  let bytes: Uint8Array;
  try {
    bytes = await readLilaBytes(file);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') {
      throw new ProjectIOError('E-SIN-MODELO', `No existe el archivo de proyecto: ${file}`);
    }
    throw error;
  }
  let decoded: DecodedLila;
  try {
    decoded = decodeLilaArchive(bytes);
  } catch (error) {
    asProjectIOError(error);
  }
  const { document, preserved } = decoded;
  // El `.lila` acaba de verse tal y como está en disco: ese es el punto de partida de
  // `E-CAMBIO-EXTERNO` para el próximo guardado (mismo mapa que la carpeta, ver `projectIO.ts`).
  await rememberSnapshot(file);
  // A link's target too (#1042): a save through either name sees what changed since this read.
  const target = await linkTarget(file);
  if (target !== file) await rememberSnapshot(target);
  for (const name of [file, target]) {
    rememberLilaCards(name, lilaRecordPaths(document));
    if (!isQuiet()) noteProcesses(name, document, true);
  }
  return { document, problems: document.problems ?? [], loose: false, preserved };
}

/**
 * `E-MANIFEST`: the `.lila` that a write would replace declares a format version this build cannot
 * read, so a newer Lila Modeler may have written it. Nothing was written (#1056). Its own class so
 * that each front end can say it in its language.
 */
export class NewerLilaError extends ProjectIOError {
  constructor(
    /** The base name of the `.lila` left as it was. */
    readonly file: string,
    /** The format version its manifest declares. */
    readonly version: number,
  ) {
    super(
      'E-MANIFEST',
      `No se escribió nada: "${file}" declara la versión de formato ${version}, que esta versión de Lila Modeler no entiende (puede ser de una más nueva). Elige otro nombre.`,
    );
    this.name = 'NewerLilaError';
  }
}

/**
 * The project that is ALREADY in `file`, from its `bytes`: its `id` and the entries it keeps beside
 * the document (`LilaPreserved`, RM-01 § 1.4, #725). The document itself is not built
 * (`readLilaPreserved`). An archive this build cannot interpret — not a ZIP, a bad manifest — is
 * thrown with its `ProjectIOError` code (RM-04 § 10.1): what `writeLilaFile` does with it depends on
 * whether the save is in place.
 */
function existingProject(bytes: Uint8Array): ReturnType<typeof readLilaPreserved> {
  try {
    return readLilaPreserved(bytes);
  } catch (error) {
    asProjectIOError(error);
  }
}

/**
 * Writes `document` over `file`, holding `${file}.lock` (`withLilaLock`), with the same guarantee `commitWithRollback` gives the folder
 * writer: a temporary file next to the destination and a `rename` on top of it, so a crash or a
 * full disk leaves the previous project intact instead of a truncated archive. A single file
 * needs no rollback bookkeeping — `rename` within a directory is atomic, and the whole project is
 * that one entry.
 *
 * `options` are the SAME as the folder writer's and mean the same thing (hallazgo 3 del QA a
 * #323): `saveAs` runs the "destination already holds another project" guard (`E-CARPETA-OCUPADA`)
 * and, unless `overwrite`, the file is refused if it changed on disk since this process last read
 * or wrote it (`E-CAMBIO-EXTERNO`). `modelFile`/`diagramOnly` have no meaning in a container that
 * is the whole project or nothing, and are ignored.
 *
 * A symbolic link is followed (#1042): the temporary file, the lock and the `rename` are those of the
 * file it points to, so the link stays one and both names share a lock. A link that leads to no file
 * is refused (`E-ENLACE-ROTO`), and so is a file with no write permission (`E-SOLO-LECTURA`, the
 * read-only attribute on Windows), whatever `overwrite` says.
 */
/** `writeLilaFile`'s options: the folder writer's, plus a check that runs while the lock is held. */
export interface WriteLilaOptions extends WriteProjectOptions {
  /**
   * Runs inside the lock, before anything is written; throwing aborts the write. This is where a
   * caller compares the disk with what it read (`writeLilaProject`), so that no other writer can
   * slip in between that comparison and the `rename`.
   */
  readonly beforeWrite?: (() => Promise<void>) | undefined;
  /**
   * The entries to write back beside the document (RM-01 § 1.4, #725). Left out, they are the ones
   * of the archive `file` holds now, read inside the lock, when it holds the same project, `saveAs`
   * or not (RM-04 § 9.1: a write over the same project's archive is in place) — so every CLI, MCP
   * and desktop write carries the entries this build could not read through, byte for byte,
   * without knowing about them. `null` writes none.
   */
  readonly preserved?: LilaPreserved | null | undefined;
  /**
   * #1392: `document` was read from `file` as it is now (`beforeWrite` holds it to that), so
   * everything the file has and the document does not is a deletion.
   */
  readonly asRead?: boolean | undefined;
  /** The language of the call, for what it says of the damaged entries it carried (#1367). */
  readonly locale?: Locale | undefined;
}

export { withLilaLock };

export async function writeLilaFile(
  file: string,
  document: ProjectDocument,
  options: WriteLilaOptions = {},
): Promise<WriteReport> {
  const target = await linkTarget(file);
  return withLilaLock(target, (held) => writeLilaFileLocked(file, target, document, options, held));
}

/** The file a write to `file` replaces: `file` itself, or what the symbolic link there leads to. */
async function linkTarget(file: string): Promise<string> {
  const info = await lstat(file).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  });
  if (info?.isSymbolicLink() !== true) return file;
  try {
    return await realpath(file);
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(errorCode(error) as string)) throw error;
    throw new ProjectIOError('E-ENLACE-ROTO', `El enlace no lleva a ningún archivo; no se guardó nada: ${basename(file)}.`);
  }
}

/** Refuses a `target` nobody may write: the `rename` would replace it with a writable file. */
export async function assertWritable(target: string): Promise<void> {
  // The mode bits, not `access`: root may write a 0444 file, and it is read-only all the same.
  const info = await stat(target).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  });
  if (info?.isFile() === true && (info.mode & 0o222) === 0) {
    throw new ProjectIOError('E-SOLO-LECTURA', `El archivo es de solo lectura; no se guardó nada: ${basename(target)}.`);
  }
}

/** The kept `catalog/**\/*.json` of an archive, as `attachmentIndex` and `settleAttachments` take them (§ 4.3). */
function unloadedCatalogOf({ entries }: LilaPreserved, damaged: readonly string[]): UnloadedCatalogFile[] {
  const untrusted = new Set(damaged);
  return Object.keys(entries)
    .filter((name) => name.startsWith('catalog/') && name.toLowerCase().endsWith('.json'))
    .map((name) => ({ file: name, text: untrusted.has(name) ? null : catalogTextOf(entries[name]!) }));
}

/** `attachmentIndex` of a decoded archive: the sizes and unloaded catalog files of what it keeps. */
export function attachmentIndexOf(document: ProjectDocument, preserved: LilaPreserved): AttachmentIndex {
  const { entries } = preserved;
  const listed = Object.keys(entries).map((file) => ({ file, size: entries[file]!.length }));
  return attachmentIndex(document, listed, unloadedCatalogOf(preserved, []));
}

/** What `writeLilaFile` with `options` would report, writing nothing: a dry run. */
export async function planLilaWrite(file: string, document: ProjectDocument, options: WriteLilaOptions): Promise<WriteReport> {
  const target = await linkTarget(file);
  const there = existingProject(await readLilaBytes(target));
  if (options.preserved !== undefined || there.id !== document.id) return (await settleArchive(document, options, there.preserved, there)).report;
  const kept = keepUnseen(target === file ? [file] : [file, target], document, options, there);
  return (await settleArchive(kept.document, options, kept.preserved, there)).report;
}

/**
 * What a save in place adds to `document` and to the kept entries of the file `there`, so that what
 * another program added stays (#1338, #1392): records, scenarios, runs and whole processes this
 * process never held. `E-CARPETA-OCUPADA` when one of them sits where the document writes something
 * else. `written`: the document as this process now holds it.
 */
function keepUnseen(
  names: readonly string[],
  document: ProjectDocument,
  options: WriteLilaOptions,
  there: ReturnType<typeof readLilaPreserved>,
  /** For a source folder, which keeps what this process knows elsewhere (`carryFromFolder`). */
  seen: { readonly records: Iterable<string>; readonly known: Known | null } = {
    records: names.flatMap((name) => [...seenLilaCards(name)]),
    known: knownAt(names),
  },
  /**
   * For a copy (#1393): a process that cannot be kept beside one of the document's is not refused but
   * left out, and its slug is added here.
   */
  leftOut?: Set<string>,
): { document: ProjectDocument; written: ProjectDocument; preserved: LilaPreserved } {
  // Read from the disk now, it may hold records of another program: those stay (#1338, RM-09 § 3.3).
  const seenRecords = [...lilaRecordPaths(document), ...seen.records];
  const preserved = keepUnseenRecords(there.preserved, new Set(seenRecords));
  const unchanged = { document, written: document, preserved };
  const known = seen.known;
  // «Save as» onto a file never seen here is a new destination, as before.
  if (options.asRead === true || (options.saveAs === true && known === null)) return unchanged;
  const { files, manifest, processes: disk } = there;
  const { own, pairs, foreign } = matchProcesses(document, disk, known);
  const informed = known?.informed === true;
  const clash = (name: string): never => {
    throw new ProjectIOError(
      'E-CARPETA-OCUPADA',
      `"${name}" lo añadió otro programa donde este proyecto escribe otra cosa; no se guardó nada. Guarda en otro destino («Guardar como»).`,
    );
  };
  const entries = Object.create(null) as Record<string, Uint8Array>;
  const objects = Object.create(null) as Record<string, Uint8Array>;
  const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  /** The scenarios and runs of one process on disk (`prefix`) that the document's `mine` does not have. */
  // Each scenario and run on disk, by the folder of its process. Unreadable ones are kept entries already.
  const layout = new Map<string, { name: string; rest: string; run: string | undefined }[]>();
  for (const name of Object.keys(files)) {
    const found = /^(processes\/[^/]+\/)?((?:[^/]+\.scenario|runs\/([^/]+)\.result)\.json)$/.exec(name);
    if (found === null || Object.hasOwn(preserved.entries, name)) continue;
    const [, prefix = '', rest, run] = found as unknown as [string, string | undefined, string, string | undefined];
    const list = layout.get(prefix) ?? [];
    if (list.length === 0) layout.set(prefix, list);
    list.push({ name, rest, run });
  }
  /** Returns the revision the disk manifest gives each scenario it keeps: without it, their runs change state. */
  const keepFiles = (
    prefix: string,
    slug: string | undefined,
    mine: Pick<ProcessDocument, 'slug' | 'scenarios' | 'runs'>,
    revisions: Readonly<Record<string, number>> = {},
  ): Record<string, number> => {
    const carried: Record<string, number> = {};
    const runs = new Set(mine.runs.map((r) => r.id));
    for (const { name, rest, run } of layout.get(prefix) ?? []) {
      // A scenario or run of a name the document writes is the same one: the document wins, as for a record (#1391).
      if (run === undefined ? Object.hasOwn(mine.scenarios, rest) : runs.has(run)) continue;
      // Also under the slug on disk: the document may spell it otherwise.
      const keys = fileKeys(run === undefined ? rest : `runs/${run}`, slug, mine.slug, prefix.split('/')[1]);
      if (keys.some((key) => known?.held.has(key) === true)) continue;
      entries[name] = files[name]!;
      if (Object.hasOwn(revisions, rest)) carried[rest] = revisions[rest]!;
    }
    return carried;
  };
  const list = [...own];
  const revise = (mine: ProcessDocument, carried: Record<string, number>): void => {
    if (Object.keys(carried).length === 0) return;
    list[own.indexOf(mine)] = { ...mine, scenarioRevisions: { ...mine.scenarioRevisions, ...carried } };
  };
  if (disk.length === 0) {
    // One process on disk: the document's one, or the first of them when the models agree.
    const root = manifest['model'] as { id?: unknown } | undefined;
    const revisions = manifest['scenarioRevisions'] as Record<string, number> | undefined;
    if (own.length === 1 || own[0]!.model.id === root?.id) revise(own[0]!, keepFiles('', '', own[0]!, revisions));
  }
  for (const { disk: m, mine, unseen } of pairs) {
    const prefix = `processes/${m.slug}/`;
    const model = files[`${prefix}model.bpmn`];
    if (informed && unseen && model !== undefined && (m.name !== mine.name || textOf(model) !== mine.model.xml)) {
      if (leftOut === undefined) clash(`processes/${m.slug}`);
      leftOut!.add(m.slug);
      continue;
    }
    // What was known at the root is the process's of the same model, wherever another program moved it.
    const root = m === disk[0] || known?.held.has(`r:${m.model.id}`) === true;
    revise(mine, keepFiles(prefix, root ? '' : undefined, mine, m.scenarioRevisions));
  }
  const added: ProcessDocument[] = [];
  for (const m of foreign) {
    const prefix = `processes/${m.slug}/`;
    const model = files[`${prefix}model.bpmn`];
    if (model === undefined) continue; // a process this build cannot read stays as before
    if (own.some((p) => p.slug === m.slug)) {
      if (leftOut !== undefined) leftOut.add(m.slug);
      else if (informed) clash(`processes/${m.slug}`);
      continue;
    }
    objects[`${prefix}model.bpmn`] = model; // written back with its own bytes
    const xml = isUtf8(model) ? textOf(model) : decodeBpmnBytes(model).xml; // a folder's may be Windows-1252
    added.push({ ...m, model: { ...m.model, xml }, scenarios: {}, runs: [] });
    keepFiles(prefix, undefined, { slug: m.slug, scenarios: {}, runs: [] });
  }
  const withOwn = withProcesses(document, list, { repository: true });
  const next = {
    ...preserved,
    entries: Object.assign(Object.create(null), preserved.entries, entries) as Record<string, Uint8Array>,
    objects: Object.assign(Object.create(null), preserved.objects, objects) as Record<string, Uint8Array>,
  };
  if (added.length === 0) {
    // A version 1 document keeps its shape; only its slug says where unseen files of a repository go.
    const flat = document.process === undefined && document.processes === undefined;
    const kept = !flat || pairs.length > 0 ? withOwn : { ...document, scenarioRevisions: list[0]!.scenarioRevisions };
    return { document: Object.keys(entries).length > 0 ? kept : document, written: document, preserved: next };
  }
  let merged = withProcesses(document, [...list, ...added], { repository: true });
  if (manifest['version'] === 3) {
    const limits = merged.limits ?? (manifest['limits'] as ProjectDocument['limits']);
    merged = { ...merged, formatVersion: 3, catalog: merged.catalog ?? [], ...(limits === undefined ? {} : { limits }) };
  }
  return { document: merged, written: withOwn, preserved: next };
}

/**
 * #1393: whether the file `name` the source holds beyond what was read can go in a copy of `document`:
 * not one of a name the copy already writes (`taken`, a record of the document, or one added before it),
 * however it is cased, nor one of a process that is not in the copy.
 */
function addable(document: ProjectDocument, taken: readonly string[], leftOut: ReadonlySet<string>): (name: string) => boolean {
  const keys = new Set([...lilaRecordPaths(document), ...taken].map(folderNameKey));
  const slugs = new Set(processesOf(document).map((p) => p.slug));
  return (name) => {
    const slug = name.startsWith(`${PROCESSES_DIR}/`) ? name.split('/')[1]! : undefined;
    const key = folderNameKey(name);
    if (keys.has(key) || (slug !== undefined && (!slugs.has(slug) || leftOut.has(slug)))) return false;
    keys.add(key);
    return true;
  };
}

/**
 * #1393: whether the source held a process under `slug` when this session read it: one it listed
 * (`listed`), or the only one of a project of one process, which is the document's first.
 */
function wasRead(slug: string, document: ProjectDocument, listed: readonly string[]): boolean {
  return listed.length === 0 ? processesOf(document)[0]!.slug === slug : listed.includes(slug);
}

/**
 * #1393: `disk` with the document's ids. A project without process ids gets new ones from each program
 * that reads it, so another program's save gives a process this session read an id of its own. One the
 * document no longer has under that slug, deleted or renamed here, gets the id it was read with: `models`,
 * the model id of each slug the session read.
 */
function withOwnIds(
  disk: readonly ProcessManifest[],
  document: ProjectDocument,
  known: Known | null,
  models: Readonly<Record<string, string>> = {},
): readonly ProcessManifest[] {
  const ids = new Set(disk.map((m) => m.id));
  const mine = processesOf(document);
  return disk.map((m) => {
    const at = mine.find((p) => p.slug === m.slug);
    const read = Object.hasOwn(models, m.slug) ? models[m.slug] : undefined;
    const id = at === undefined ? (read === m.model.id ? known?.held.get(`s:${m.slug}`) : undefined) : at.model.id === m.model.id ? at.id : undefined;
    return !id || ids.has(id) || known?.held.has(`p:${id}`) !== true ? m : { ...m, id };
  });
}

/**
 * #1393: what a copy of `document` takes from the `.lila` `file` it was read from: `preserved`, what was
 * last read there, as it is, and beside it what a save in place over the file as it is now would keep, so
 * that another program's records, processes, scenarios and runs go along. `held`: the part of `document`
 * this process holds (`WriteProjectOptions.held`). Throws when the file does not read.
 */
export async function carryFromLila(
  file: string,
  document: ProjectDocument,
  preserved: LilaPreserved,
): Promise<{ document: ProjectDocument; held: ProjectDocument; preserved: LilaPreserved }> {
  const target = await linkTarget(file);
  const there = readLilaPreserved(await readLilaBytes(target));
  if (there.id !== document.id) return { document, held: document, preserved };
  const leftOut = new Set<string>();
  const names = target === file ? [file] : [file, target];
  const source = { ...there, processes: withOwnIds(there.processes, document, knownAt(names), preserved.models) };
  const kept = keepUnseen(names, document, {}, source, undefined, leftOut);
  // What was read and what the file holds now may be laid out differently, one process against a
  // repository: both are brought to the layout of the copy, as the writer does with one of them (#725).
  const repository = formatVersionOf(kept.document) !== 1;
  const wasOne = preserved.slugs.length === 0;
  const first = processesOf(kept.document)[0]!.slug;
  const survivor = repository || !wasOne ? undefined : survivorOf(kept.document, kept.preserved);
  const place = (from: Readonly<Record<string, Uint8Array>>, listed: readonly string[]): (readonly [string, Uint8Array])[] =>
    Object.entries(from).map(([name, bytes]) => {
      const own = (rest: string): boolean => rest === MODEL_FILE || LAYOUT.test(rest);
      if (repository && listed.length === 0 && own(name)) return [`${PROCESSES_DIR}/${first}/${name}`, bytes];
      const folder = `${PROCESSES_DIR}/${survivor}/`;
      if (survivor !== undefined && name.startsWith(folder) && own(name.slice(folder.length))) return [name.slice(folder.length), bytes];
      return [name, bytes];
    });
  const read = place(preserved.entries, preserved.slugs);
  // A file the other program moved or renamed is carried once, where it was read.
  const lost = Object.entries(preserved.entries).filter(([name]) => !Object.hasOwn(there.files, name));
  const moved = (name: string, bytes: Uint8Array): boolean =>
    lost.some(([old, was]) => folderNameKey(basename(old)) === folderNameKey(basename(name)) && Buffer.compare(was, bytes) === 0);
  const can = addable(kept.document, read.map(([name]) => name), leftOut);
  const added = place(kept.preserved.entries, there.preserved.slugs).filter(([name, bytes]) => can(name) && !moved(name, bytes));
  return {
    document: kept.document,
    held: kept.written,
    preserved: {
      entries: Object.assign(Object.create(null), Object.fromEntries([...added, ...read])) as Record<string, Uint8Array>,
      // The bytes this session read stay the original ones of what the document still says (RM-04 § 9.1).
      objects: Object.assign(
        Object.create(null),
        kept.preserved.objects,
        Object.fromEntries(place(preserved.objects, preserved.slugs)),
      ) as Record<string, Uint8Array>,
      slugs: wasOne && !repository ? [] : [...new Set([...preserved.slugs, ...(wasOne ? [first] : []), ...kept.preserved.slugs])],
      models: { ...kept.preserved.models, ...preserved.models },
    },
  };
}

/**
 * `carryFromLila` for the folder `dir` read as `kept` (`readProjectFolder`, now): what a save in place
 * would leave on disk that `document` does not hold becomes a kept entry of the copy. The folders of
 * processes the manifest no longer lists (`<slug>-old`, a deleted process) are not looked into.
 * `read`: the processes it listed when this session read or wrote it (none for a project of one).
 */
export async function carryFromFolder(
  dir: string,
  document: ProjectDocument,
  kept: FolderKept,
  read: Pick<FolderKept, 'slugs' | 'models'> = kept,
): Promise<{ document: ProjectDocument; held: ProjectDocument; kept: FolderKept }> {
  // Only a regular file is ever opened: a FIFO would wait for a writer.
  const regular = (path: string): Promise<boolean> => lstat(path).then((info) => info.isFile(), () => false);
  const bytesOf = async (path: string): Promise<Buffer | undefined> => ((await regular(path)) ? readFile(path).catch(() => undefined) : undefined);
  const jsonOf = async (path: string): Promise<Record<string, unknown>> => {
    try {
      const value: unknown = parseProjectJson((await bytesOf(path))!.toString('utf8').replace(/^\uFEFF/, ''));
      return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    } catch {
      return {}; // missing, unreadable or not JSON: it says nothing
    }
  };
  const manifest = await jsonOf(join(dir, MANIFEST_FILE));
  if (manifest['id'] !== undefined && manifest['id'] !== document.id) return { document, held: document, kept };
  let disk: readonly ProcessManifest[] = [];
  try {
    if (manifest['version'] === 2 || manifest['version'] === 3) disk = readRepositoryManifest(manifest);
  } catch {
    // No list of processes that reads: the records below are still another program's.
  }
  // An old listing of one process (the folder could not be listed now): the writer moves its files.
  if (kept.slugs.length === 0 && disk.length > 0) return { document, held: document, kept };
  const files: Record<string, Uint8Array> = Object.create(null);
  const known = knownAt([dir]);
  const held = new Map(known?.held);
  const runsHeld = new Set(processesOf(document).flatMap((p) => p.runs.map((run) => run.id)));
  // `lstat` of what is not there, or under what is not a folder, is no link.
  const linked = (segments: readonly string[]): Promise<boolean> => (segments.length === 0 ? Promise.resolve(false) : isSymlink(join(dir, ...segments)).catch(() => false));
  /** The regular files of `dir/…segments`; none of a linked folder or of one that cannot be listed. */
  const list = async (...segments: string[]): Promise<string[]> => {
    // No trailing separator: `lstat` would follow the link.
    if (await linked(segments)) return [];
    const found = await readdir(join(dir, ...segments), { withFileTypes: true }).catch(() => []);
    return found.filter((entry) => entry.isFile() && !isLitter(entry.name)).map((entry) => entry.name);
  };
  for (const m of disk.length === 0 ? [undefined] : disk) {
    const folder = m === undefined ? [] : [PROCESSES_DIR, m.slug];
    const prefix = folder.map((segment) => `${segment}/`).join('');
    if (await linked(folder)) continue;
    // Another program may have moved what the session knew at the root to the process of the same model.
    const root = m !== undefined && (known?.held.has(`r:${m.model.id}`) === true || wasRead(m.slug, document, read.slugs));
    for (const name of await list(...folder)) {
      // One whose model cannot be read is left out, with its files.
      const model = name === MODEL_FILE && m !== undefined ? await bytesOf(join(dir, prefix, name)) : undefined;
      if (model !== undefined) files[`${prefix}${name}`] = model;
      if (!name.endsWith(SCENARIO_SUFFIX)) continue;
      files[`${prefix}${name}`] = new Uint8Array(); // only its name is needed: the copy reads the file
      if (ownsScenario(join(dir, prefix, name)) || (root && ownsScenario(join(dir, name)))) held.set(`${m?.slug ?? ''}/${name}`, '');
    }
    for (const name of await list(...folder, RUNS_DIR)) {
      if (!name.endsWith(RUN_SUFFIX)) continue;
      // A run the document holds may be in a file that is not named after it.
      if (!runsHeld.has(name.slice(0, -RUN_SUFFIX.length))) {
        const id = (await jsonOf(join(dir, prefix, RUNS_DIR, name)))['id'];
        if (typeof id === 'string' && runsHeld.has(id)) continue;
      }
      files[`${prefix}${RUNS_DIR}/${name}`] = new Uint8Array();
    }
  }
  const placeholders = Object.assign(Object.create(null), Object.fromEntries(kept.entries.map((e) => [e.file, new Uint8Array()]))) as Record<string, Uint8Array>;
  const leftOut = new Set<string>();
  const out = keepUnseen(
    [dir],
    document,
    {},
    {
      id: document.id,
      files,
      manifest,
      processes: withOwnIds(disk, document, known, read.models),
      damaged: [],
      preserved: { entries: placeholders, objects: Object.fromEntries(kept.objects), slugs: kept.slugs, models: kept.models },
    },
    {
      records: [...kept.objects.keys()].filter((name) => ownsFile(dir, name)),
      known: { held, informed: known?.informed === true },
    },
    leftOut,
  );
  // Nothing of a process that is left out goes along, unless the session read one there: what of it
  // this build cannot read goes with the document's, as in any copy.
  const entries = kept.entries.filter(({ file }) => {
    const slug = [...leftOut].find((one) => file.startsWith(`${PROCESSES_DIR}/${one}/`));
    return slug === undefined || wasRead(slug, document, read.slugs);
  });
  const can = addable(out.document, entries.map((entry) => entry.file), leftOut);
  const added = await Promise.all(
    Object.keys(out.preserved.entries)
      .filter((name) => !Object.hasOwn(placeholders, name) && can(name))
      .map(async (file) => ({ file, size: await stat(join(dir, file)).then((info) => info.size, () => 0) })),
  );
  return {
    document: out.document,
    held: out.written,
    kept: {
      ...kept,
      entries: [...entries, ...added],
      objects: new Map(Object.entries(out.preserved.objects)),
      // `kept` may be an older listing, when the folder could not be read just now.
      slugs: [...new Set([...kept.slugs, ...disk.map((m) => m.slug)])],
    },
  };
}

/**
 * The attachments of a save (RM-04 § 4.3, § 9.1, § 14.2): `preserved` with the staged entries put
 * in and, in place, the removals taken out, and the report. `there` is what `file` already holds of
 * this project; the save is in place when its entries are the ones being written back.
 */
async function settleArchive(
  document: ProjectDocument,
  options: WriteLilaOptions,
  preserved: LilaPreserved | null,
  there: ReturnType<typeof readLilaPreserved> | null,
): Promise<{ preserved: LilaPreserved | null; report: WriteReport }> {
  const inPlace = options.preserved === undefined && there !== null;
  const measured = new Map<string, Measured>();
  const measure = async (bytes: Uint8Array): Promise<Measured> => ({ sha256: await sha256Hex(bytes), size: bytes.length });
  const of = (held: LilaPreserved | null | undefined, name: string): Uint8Array | undefined =>
    held != null && Object.hasOwn(held.entries, name) ? held.entries[name] : undefined;

  const put = new Map<string, Uint8Array>();
  for (const name of stagedFor(document, options.staged)) {
    const carried = of(preserved, name);
    const found = carried === undefined ? null : await measure(carried);
    if (found !== null && matchesName(name, found)) {
      measured.set(name, found); // right already: the staged one is not even read
      continue;
    }
    const source = options.staged!.get(name)!;
    const staged = source instanceof Uint8Array ? source : await readChecked(source).catch(() => null);
    const next = staged === null ? null : await measure(staged);
    const old = inPlace ? undefined : of(there?.preserved, name);
    const kept = old === undefined ? null : await measure(old);
    // The staged bytes if they match, else a right entry the destination has, else what is carried
    // as found, else the staged bytes as found.
    if (next !== null && matchesName(name, next)) {
      put.set(name, staged!);
      measured.set(name, next);
    } else if (kept !== null && matchesName(name, kept)) {
      put.set(name, old!);
      measured.set(name, kept);
    } else if (next === null) {
      throw unreadableAttachment(document, name);
    } else if (found !== null) {
      measured.set(name, found);
    } else {
      put.set(name, staged!);
      measured.set(name, next);
    }
  }

  let remove: readonly string[] = [];
  const baseline = options.baseline ?? null;
  if (inPlace && preserved !== null && (baseline !== null || options.prune === true)) {
    const { entries } = preserved;
    const listed = Object.keys(entries).map((name) => ({ file: name, size: entries[name]!.length }));
    const decide = (unloaded: readonly UnloadedCatalogFile[]): string[] => [
      ...new Set([
        ...(baseline === null ? [] : settleAttachments(baseline, document, listed, unloaded).remove),
        ...(options.prune === true ? pruneAttachments(document, listed, unloaded).remove : []),
      ]),
    ];
    // The kept catalog files are read only when something may be removed.
    if (decide([]).length > 0) {
      remove = decide(unloadedCatalogOf(preserved, there.damaged));
    }
  }

  const next =
    put.size === 0 && remove.length === 0
      ? preserved
      : withAttachments(document, preserved ?? { entries: {}, objects: {}, slugs: [] }, { staged: put, remove });
  const names = next === null ? [] : Object.keys(next.entries).filter(isAttachmentEntry);
  if (!inPlace) {
    // A copy hash-verifies what a document refers to (§ 9.1): a mismatch is copied as found.
    const referred = referredEntries(document.catalog ?? []);
    for (const name of names) if (!measured.has(name) && referred(name)) measured.set(name, await measure(next!.entries[name]!));
  }
  const has = new Set(next === null ? [] : Object.keys(next.entries));
  return { preserved: next, report: writeReport(document, inPlace ? put.keys() : names, remove, (entry) => has.has(entry), measured) };
}

/** `writeLilaFile` with the lock already held. */
async function writeLilaFileLocked(file: string, target: string, document: ProjectDocument, options: WriteLilaOptions, held: LockHeld): Promise<WriteReport> {
  await options.beforeWrite?.();
  await assertWritable(target);
  // Both names of a linked file keep one history, so a change is seen whichever one is used.
  const names = target === file ? [file] : [file, target];
  // What is there now; `null` when there is no file or it cannot be read, with `failure` saying why.
  let failure: unknown = null;
  const current = await readLilaBytes(target).catch((error: unknown) => {
    if (errorCode(error) !== 'ENOENT') failure = error;
    return null;
  });
  // Before anything else, and whatever the options: a newer version's file is never replaced (#1056).
  const newer = current === null ? null : unsupportedLilaVersion(current);
  if (newer !== null) throw new NewerLilaError(basename(file), newer);
  let existing: ReturnType<typeof existingProject> | null = null;
  if (options.saveAs === true || options.preserved === undefined) {
    try {
      if (failure !== null) throw failure;
      existing = current === null ? null : existingProject(current);
    } catch (error) {
      // In place, an archive that cannot be read is refused, never written over (RM-04 § 10.1). A
      // «Save as» destination that cannot be read is not this project's archive: it is replaced.
      if (options.saveAs !== true) throw error;
    }
  }
  if (options.saveAs === true) {
    assertNotAnotherProject(existing?.id ?? null, document.id, 'El archivo');
  }
  await assertPathsUnchanged(names, options.overwrite === true);
  // Over the same project's archive the save is in place, `saveAs` or not (RM-04 § 9.1): its kept
  // entries are written back. Any other destination is a new copy and starts without them.
  let preserved = options.preserved !== undefined ? options.preserved : existing?.id === document.id ? existing.preserved : null;
  let encoded = document;
  let written = document;
  if (options.preserved === undefined && preserved !== null) {
    try {
      ({ document: encoded, written, preserved } = keepUnseen(names, document, options, existing!));
    } catch (error) {
      asProjectIOError(error);
    }
  }
  let bytes: Uint8Array;
  let report: WriteReport;
  try {
    const there = existing?.id === document.id ? existing : null;
    const settled = await settleArchive(document, options, preserved, there);
    // #1367: a damaged entry is carried when its bytes are written as found, not replaced or removed.
    const damaged = new Set(there?.damaged);
    const carried: string[] = [];
    bytes = encodeLila(encoded, settled.preserved, (name, source) => {
      if (damaged.has(source) && settled.preserved!.entries[source] === there!.preserved.entries[source]) carried.push(name);
    });
    report = carried.length === 0 ? settled.report : { ...settled.report, damagedCarried: carried.sort() };
  } catch (error) {
    asProjectIOError(error);
  }
  const tmp = `${target}.tmp-${crypto.randomUUID()}`;
  const busy = (): ProjectIOError =>
    new ProjectIOError('E-ARCHIVO-OCUPADO', `Otro programa está guardando este archivo; no se guardó nada: ${basename(file)}.`);
  try {
    await writeFile(tmp, bytes);
    // Suspended for longer than the lock lasts: another writer may have saved meanwhile (#1031).
    if (!(await held())) throw busy();
    await rename(tmp, target).catch(async (error: unknown) => {
      // The writer that took the lock over removed the temporary (#1340); a folder that is gone did not.
      const taken = errorCode(error) === 'ENOENT' || !(await held());
      throw taken && (await stat(dirname(target)).catch(() => null)) !== null ? busy() : error;
    });
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
  for (const name of names) {
    await rememberSnapshot(name);
    rememberLilaCards(name, lilaRecordPaths(document));
    noteProcesses(name, options.held ?? written, true);
  }
  if (!(await held())) forgetSnapshots(names);
  noteDamagedCarried(report.damagedCarried ?? [], options.locale);
  return report;
}
