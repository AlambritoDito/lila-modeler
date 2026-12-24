/**
 * Lógica compartida entre `cli.ts` (`lila run`/`lila compare`) y `@lila-modeler/mcp`
 * (`run_simulation`/`compare_scenarios`, LILA-054): cargar y validar un modelo, resolver un
 * escenario con `extends`, aplicar overrides de `--seed`/`--replications`, fusionar avisos de
 * frontera (`resultWithBoundaryWarnings`), los avisos de `lila compare` que no caben en
 * `CompareResult` (`compareWarnings`) y publicar un JSON determinista de forma atómica
 * (`writeJsonAtomic`).
 *
 * Vive fuera de `core/`: usa `node:fs`/`node:path` y depende de `bpmn/` y `scenario.ts`, fuera
 * del núcleo puro. Extraído tal cual de `cli.ts` (LILA-054), sin cambiar su comportamiento: la
 * CLI ahora importa de aquí en vez de definirlo localmente.
 *
 * LILA-211 (parte 2): todo texto sale del catálogo (`messages(locale).cli`) y cada entrada acepta
 * un `locale` opcional que por defecto es inglés, el idioma base del proyecto. La CLI le pasa el
 * que resolvió de `--lang`/`LILA_LANG`/`LANG`; las tools MCP, el suyo.
 */
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { lilaEncodingWarning, lilaEncodingWarnings, notUtf8Warning, readBpmnFile } from './project-fs/bpmn-file.js';
import { damagedCarried } from './project-fs/damaged-carried.js';
import { onLilaProcessOpened } from './project-fs/input.js';
import { isUtf8 } from './project/lila.js';
import { parseBpmn, type TargetingScenario } from './bpmn/parse.js';
import { validateBpmnModel, type ValidatedBpmnModel } from './bpmn/validate-report.js';
import type { ValidationResult } from './bpmn/validate.js';
import type { EventLogRow, RunResult } from './core/result.js';
import { eventLogCsvWriter } from './csv.js';
import type { BaseTimeUnit } from './format.js';
import { messages, type Locale } from './messages/index.js';
import { lintCatalog, measurementWarnings, poolLinkWarnings, qualityWarnings, versionWarnings, type CatalogWarning } from './project/catalog-lint.js';
import { poolLinkUses } from './project/pool-links.js';
import { recordModels, versionModelReader } from './project/quality-list.js';
import { withProcesses } from './project/repository.js';
import { formatVersionOf } from './project/upgrade.js';
import { isLilaPath } from './project-fs/paths.js';
import { readFileSync, saidIn, textOf } from './project-fs/read-file.js';
import {
  findLilaScenario,
  lilaScenarioPath,
  lilaScenarioReader,
  openLilaProcess,
  type LilaProcess,
} from './project-fs/input.js';
import {
  resolveExtends,
  parseScenario,
  schemaIssueLines,
  type ResolvedScenario,
  type ScenarioProblem,
  type ScenarioReader,
} from './scenario.js';

/** Ruta absoluta relativa al cwd del proceso; `/` también en Windows (igual en toda la CLI/MCP). */
export function absolutePath(file: string): string {
  return resolve(file).replaceAll('\\', '/');
}

/**
 * Dos rutas distintas pueden nombrar el mismo archivo mediante un symlink. El contrato compara
 * el modelo real, no la ortografía usada para llegar a él.
 */
export function comparablePath(file: string): string {
  const normalized = realpathOfNearest(resolve(file));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * A file that does not exist yet (a `logTo` or `saveTo` target) is resolved through its nearest
 * existing directory, so a symlinked parent (`/tmp` → `/private/tmp` on macOS) still compares equal.
 */
function realpathOfNearest(absolute: string): string {
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  if (parent === absolute) return absolute;
  return join(realpathOfNearest(parent), basename(absolute));
}

export function readJsonFile(file: string, locale: Locale = 'en'): unknown {
  try {
    const bytes = readFileSync(file);
    if (unreadableRead !== undefined && !isUtf8(bytes)) unreadableRead.listener(notUtf8Warning(file, unreadableRead.locale() ?? locale));
    return JSON.parse(textOf(bytes)) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(messages(locale).cli.invalidJson(file, error.message));
    }
    throw saidIn(error, locale);
  }
}

/**
 * `read` es `readJsonFile` por defecto (la ruta es un archivo real, como en la CLI). `@lila-modeler/mcp`
 * pasa un lector propio para aceptar un escenario ya en memoria (`run_simulation`/
 * `compare_scenarios` con `scenario` inline): `file` es entonces una ruta virtual anclada al cwd
 * del proceso, y su `extends` (si lo tiene) sigue resolviéndose contra archivos reales.
 */
export function loadResolvedScenario(
  file: string,
  read?: ScenarioReader,
  locale: Locale = 'en',
): ResolvedScenario {
  const C = messages(locale).cli;
  const raw = resolveExtends(file, read ?? ((path) => readJsonFile(path, locale)), locale);
  const parsed = parseScenario(raw, { locale });
  if (!parsed.success) {
    const lines = schemaIssueLines(parsed.error.issues, { locale }).join('\n');
    throw new Error(`${file}: ${C.invalidScenarioLabel()}\n${lines}`);
  }
  if (parsed.data.model === undefined) throw new Error(C.missingModel(file));
  if (parsed.data.run === undefined) throw new Error(C.missingRun(file));
  return parsed.data as ResolvedScenario;
}

/** Overrides comunes de `--seed`/`--replications`; `run` y `compare` los aplican igual. */
export function withRunOverrides(
  scenario: ResolvedScenario,
  options: { seed?: number | undefined; replications?: number | undefined },
): ResolvedScenario {
  return {
    ...scenario,
    run: {
      ...scenario.run,
      ...(options.seed === undefined ? {} : { seed: options.seed }),
      ...(options.replications === undefined ? {} : { replications: options.replications }),
    },
  };
}

export type ParsedIr = Awaited<ReturnType<typeof parseBpmn>>['ir'];

// #1311: the MCP server warns through the same hook as `warnOnUnreadableModels`.
export { lilaEncodingWarnings, onLilaProcessOpened, readBpmnFile };

type UnreadableRead = (warning: string) => void;

let unreadableRead: { readonly listener: UnreadableRead; readonly locale: () => Locale | undefined } | undefined;

/**
 * #1421: calls `listener` with the warning of every JSON file read by `readJsonFile` from now on that is
 * not UTF-8, in `locale()` or else in the reader's language. Returns the function that stops it.
 */
export function onUnreadableJsonRead(listener: UnreadableRead, locale: () => Locale | undefined = () => undefined): () => void {
  unreadableRead = { listener, locale };
  return () => {
    unreadableRead = undefined;
  };
}

/** #1147: the files `lila` has warned about in this command: entry name or path → the warning printed. */
const warnedModels = new Map<string, string>();

/**
 * Warns on stderr about each model or scenario (#1361) that is not UTF-8 as its process is opened, once, in the language
 * of the call. Returns the function that stops it.
 */
export function warnOnUnreadableModels(fallback: Locale): () => void {
  warnedModels.clear();
  const say = (entry: string, warning: string): void => {
    if (warnedModels.has(entry)) return;
    warnedModels.set(entry, warning);
    console.error(warning);
  };
  const stopFiles = onUnreadableJsonRead((warning) => say(warning, warning), () => fallback);
  const stopProcesses = onLilaProcessOpened((lila, locale) => {
    for (const { entry, warning } of lilaEncodingWarnings(lila, locale ?? fallback)) say(entry, warning);
  });
  return () => {
    stopFiles();
    stopProcesses();
  };
}

/** A `--json` answer; after a write that carried damaged entries (#1367), it names them. */
export function printJson(answer: unknown): void {
  const carried = damagedCarried();
  console.log(JSON.stringify(carried === undefined ? answer : { ...(answer as object), damagedCarried: carried.entries }, null, 2));
}

/** `true` for a note that says again what `warnOnUnreadableModels` printed (`<entry>: …`, or the warning). */
export function alreadyWarned(note: string): boolean {
  return [...warnedModels].some(([entry, warning]) => note === warning || note.startsWith(`${entry}: `));
}

/**
 * The model a command or tool was given (#466): a `.bpmn` on disk, or one process of a `.lila`.
 * `path` is what scenarios are compared against and what messages cite: the file itself for a
 * `.bpmn`, the virtual `…/model.bpmn` of the process for a `.lila` (`project-fs/input.ts`).
 */
export interface ModelSource {
  readonly path: string;
  readonly xml: string;
  /** Present when the model came from a `.lila`. */
  readonly lila?: LilaProcess | undefined;
  /** #726: the localized warning of a `.bpmn` that was not plain UTF-8; the caller shows it. */
  readonly encodingWarning?: string | undefined;
}


/**
 * Reads the model `file`: a `.bpmn` as it always was, or a `.lila` (selecting `process`, implicit
 * when the project has one). A `process` for a `.bpmn` is an error rather than silently ignored.
 */
export async function loadModelSource(
  file: string,
  options: { process?: string | undefined; locale?: Locale | undefined } = {},
): Promise<ModelSource> {
  const locale = options.locale ?? 'en';
  if (isLilaPath(file)) {
    const lila = await openLilaProcess(file, { process: options.process, locale });
    return { path: lila.modelPath, xml: lila.process.model.xml, lila, ...lilaEncodingWarning(lila, locale) };
  }
  if (options.process !== undefined) throw new Error(messages(locale).cli.processOnlyForLila());
  const path = absolutePath(file);
  return { path, ...readBpmnFile(path, locale) };
}

/** A parsed and validated model; `elsewhere` goes to `validateScenario` (#546). */
export interface ValidatedModel {
  path: string;
  ir: ParsedIr;
  validation: ValidationResult;
  elsewhere: ValidatedBpmnModel['elsewhere'];
  /** #726: see `ModelSource`. */
  encodingWarning?: string | undefined;
}

/**
 * #546: the scenarios that choose the simulated process (`ParseBpmnOptions.scenarios`): those of
 * the `.lila` process, as the app counts them, plus the ones about to run. A `.bpmn` has no
 * document scenarios, so its explicit scenarios decide alone.
 */
export function targetScenarios(
  lila: LilaProcess | undefined,
  given: readonly TargetingScenario[] = [],
): TargetingScenario[] {
  return [...given, ...Object.values(lila?.process.scenarios ?? {})];
}

/**
 * #95: the catalog warnings of the process of a `.lila` (`lintCatalog`), for `lila validate` and
 * `validate_bpmn`. Only that process is read: its references resolve against the catalog alone, so
 * the other processes' models cannot change the answer, and a broken one cannot break it.
 * The pool links of roles, the KPI measurements, the versions and the quality records are the exception
 * (RM-03 § 8.2, RM-05 § 9.2, RM-09 § 2.4, RM-10 § 9.1): they may name any process, so they are linted
 * against the whole repository, where a broken model says nothing about its elements.
 * `undefined`, so the report keeps its shape byte for byte, for a `.bpmn` or inline XML, a version
 * 1 or 2 project (RM-01 § 3.4), and a model the lint cannot read (content bpmn-moddle would lose,
 * `AnnotationContentLossError`, or XML it cannot parse): a warning never makes validation fail.
 */
export async function lilaCatalogWarnings(
  lila: LilaProcess | undefined,
  locale: Locale = 'en',
): Promise<CatalogWarning[] | undefined> {
  if (lila === undefined || formatVersionOf(lila.document) !== 3) return undefined;
  // Outside the `try`: a model the lint cannot read says nothing about the files of the versions.
  const versions = await versionWarnings(lila.document, lila.readVersionFile, { locale });
  try {
    const { measurements: _measurements, qualityRecords: _records, ...document } = lila.document;
    const warnings = await lintCatalog(withProcesses(document, [lila.process]), undefined, { locale });
    const models = await recordModels(lila.document, versionModelReader(lila.document, lila.readVersionFile));
    return [
      ...warnings.filter((w) => w.code !== 'W-ENLACE-POOL'),
      ...poolLinkWarnings(lila.document, poolLinkUses(lila.document), locale),
      ...(await measurementWarnings(lila.document, { locale })),
      ...versions,
      ...(await qualityWarnings(lila.document, { locale, models })),
    ];
  } catch {
    return versions.length > 0 ? versions : undefined;
  }
}

/**
 * Parses and validates an already loaded model; `run`, `compare` and the MCP tools start here.
 * `scenarios` are the ones about to run; with the process's own (`targetScenarios`) they choose
 * the process simulated (#546).
 */
export async function validatedModelOf(
  source: Pick<ModelSource, 'path' | 'xml' | 'lila'>,
  locale: Locale = 'en',
  scenarios: readonly TargetingScenario[] = [],
): Promise<ValidatedModel> {
  const model = await validateBpmnModel(source.xml, { locale, scenarios: targetScenarios(source.lila, scenarios) });
  return {
    path: source.path,
    ir: model.ir,
    validation: { errors: model.errors, warnings: model.warnings },
    elsewhere: model.elsewhere,
    ...(source.lila === undefined ? {} : lilaEncodingWarning(source.lila, locale)),
  };
}

/** Lee y valida el modelo posicional; `run` y `compare` arrancan exactamente igual. */
export async function loadValidatedModel(
  modelFile: string,
  locale: Locale = 'en',
  options: {
    process?: string | undefined;
    scenarios?: readonly TargetingScenario[] | undefined;
  } = {},
): Promise<ValidatedModel & { lila?: LilaProcess | undefined }> {
  const source = await loadModelSource(modelFile, { process: options.process, locale });
  return {
    ...(await validatedModelOf(source, locale, options.scenarios)),
    lila: source.lila,
    encodingWarning: source.encodingWarning,
  };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * A scenario argument of `run`/`compare` and of the MCP tools, resolved (`extends` included).
 *
 * Without a `.lila` it is a `.json` path, as always. With a `.lila` model (#466), the precedence is:
 * 1. an existing file at `argument` is that file (relative to the cwd). Its `model` field is not
 *    compared with the archive: the model simulated is the process of the `.lila`, and
 *    `validateScenario` still rejects an element id that process does not have;
 * 2. otherwise, `argument` names a scenario of the process (`findLilaScenario`: the entry name,
 *    the entry name without `.scenario.json`, or the scenario's `"name"`), whose `model` and
 *    `extends` resolve inside the archive.
 * `label` is what messages should cite: the argument for a file, the entry name for the archive.
 */
export function resolveScenarioArgument(
  argument: string,
  lila: LilaProcess | undefined,
  locale: Locale = 'en',
): { label: string; path: string; scenario: ResolvedScenario } {
  const source = scenarioSource(argument, lila, locale);
  const scenario = loadResolvedScenario(source.path, source.read, locale);
  return {
    label: source.label,
    path: source.path,
    scenario: lila !== undefined && !source.inArchive ? { ...scenario, model: lila.modelPath } : scenario,
  };
}

/**
 * Where a scenario argument is read from, without resolving it: the rule of
 * `resolveScenarioArgument`, for callers that need the raw chain (`describe_process` reads a
 * scenario that may still lack `model` or `run`). `read` serves the archive's scenarios from
 * memory and everything else from disk.
 */
export function scenarioSource(
  argument: string,
  lila: LilaProcess | undefined,
  locale: Locale = 'en',
): { label: string; path: string; read: ScenarioReader; inArchive: boolean } {
  const disk: ScenarioReader = (file) => readJsonFile(file, locale);
  if (lila === undefined || isFile(argument)) {
    return { label: argument, path: absolutePath(argument), read: disk, inArchive: false };
  }
  const entry = findLilaScenario(lila, argument, locale, { fileTried: true });
  return { label: entry, path: lilaScenarioPath(lila, entry), read: lilaScenarioReader(lila, disk, locale), inArchive: true };
}

/** Avisos de modelo + escenario + motor, deduplicados; `--json` y las tools MCP los llevan igual. */
export function resultWithBoundaryWarnings(
  result: RunResult,
  modelValidation: ValidationResult,
  scenarioProblems: readonly ScenarioProblem[],
): RunResult {
  const warnings = new Set<string>();
  for (const warning of modelValidation.warnings) warnings.add(`${warning.code}: ${warning.message}`);
  for (const warning of scenarioProblems) {
    if (warning.severity === 'warning') warnings.add(`${warning.code}: ${warning.message}`);
  }
  for (const warning of result.warnings) warnings.add(warning);
  return { ...result, warnings: [...warnings] };
}

export interface LoadedScenarioResult {
  /** Ruta o etiqueta del escenario, solo para mensajes de error; `compareWarnings` no la usa. */
  file: string;
  scenario: ResolvedScenario;
  result: RunResult;
}

/**
 * Avisos de la corrida completa de `compare`, en un solo bloque.
 *
 * Incluye los avisos de modelo y escenario que `lila run` ya imprime (`resultWithBoundaryWarnings`)
 * y dos que solo tienen sentido comparando: unidad de tiempo distinta entre escenarios —la tabla
 * usa siempre la del base— y semillas distintas —se pierden los números aleatorios comunes de
 * R-DET-3, sobre los que descansa la lectura limpia de los deltas (RESULTS_FORMAT.md § 11)—.
 */
export function compareWarnings(
  loaded: readonly LoadedScenarioResult[],
  unit: BaseTimeUnit,
  locale: Locale = 'en',
): string[] {
  const C = messages(locale).cli;
  const lines: string[] = [];
  const label = (entry: LoadedScenarioResult): string => `"${entry.scenario.name}"`;

  const otherUnits = loaded.filter((entry) => entry.scenario.run.baseTimeUnit !== unit);
  if (otherUnits.length > 0) {
    lines.push(
      C.mixedTimeUnit(
        unit,
        otherUnits
          .map((entry) => `${label(entry)} (${entry.scenario.run.baseTimeUnit})`)
          .join(', '),
      ),
    );
  }

  const seeds = new Set(loaded.map((entry) => entry.scenario.run.seed ?? 1));
  if (seeds.size > 1) lines.push(C.differentSeeds([...seeds].join(', ')));

  for (const entry of loaded.filter((entry) => entry.result.replications === undefined)) {
    lines.push(C.fewReplications(label(entry)));
  }

  // Los avisos del motor llegan uno por replicación (W-JOIN-BLOQUEADO cita un conteo distinto en
  // cada una): 30 réplicas × N escenarios enterrarían la tabla. `compare` es una vista de resumen,
  // así que se queda con el primero de cada código y dice cuántos más hubo; el detalle completo
  // está en `lila run` y en su `--json`.
  for (const entry of loaded) {
    const byCode = new Map<string, { first: string; count: number }>();
    for (const warning of entry.result.warnings) {
      const code = warning.split(':')[0] ?? warning;
      const group = byCode.get(code);
      if (group === undefined) byCode.set(code, { first: warning, count: 1 });
      else group.count++;
    }
    for (const { first, count } of byCode.values()) {
      const more = count > 1 ? ` ${C.moreWarnings(count - 1)}` : '';
      lines.push(`${label(entry)} ${first}${more}`);
    }
  }
  return lines;
}

/* ------------------------------------------------------------------ *
 * Publicación atómica de JSON (LILA-046): `rename` publica cada archivo de una vez.
 * ------------------------------------------------------------------ */

export interface StagedFile {
  readonly target: string;
  /**
   * The open descriptor of the temporary file, `undefined` once closed. The MCP `logTo` (#665)
   * hands it to the simulation worker, which shares the process's descriptors and streams the log
   * into it, while the server keeps the file to commit or abort.
   */
  readonly descriptor: number | undefined;
  /** Texto (CSV, JSON) o bytes crudos: `lila run --xlsx` publica un zip por esta misma vía. */
  write(contents: string | Uint8Array): void;
  close(): void;
  commit(): void;
  abort(): void;
}

let temporarySequence = 0;

/**
 * Crea un temporal exclusivo en el mismo directorio: `rename` publica cada archivo atómicamente.
 * Exportado además de `writeJsonAtomic`: `lila run --csv` publica varios archivos (`elements.csv`,
 * `log.csv`, ...) con la misma técnica, uno por uno, no como un único JSON.
 */
export function stageFile(target: string, locale: Locale = 'en'): StagedFile {
  let temporary = '';
  let descriptor: number | undefined;
  for (;;) {
    temporary = `${target}.tmp-${process.pid}-${temporarySequence++}`;
    try {
      descriptor = openSync(temporary, 'wx');
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }

  const close = (): void => {
    if (descriptor === undefined) return;
    const openDescriptor = descriptor;
    descriptor = undefined;
    closeSync(openDescriptor);
  };

  return {
    target,
    get descriptor() {
      return descriptor;
    },
    write(contents) {
      if (descriptor === undefined) {
        throw new Error(messages(locale).cli.temporaryFileClosed(temporary));
      }
      // `writeFileSync(fd, ...)` completa todo el buffer; un único `writeSync` puede ser parcial.
      // La codificación solo aplica al texto; con un `Uint8Array` Node la ignora y escribe crudo.
      if (typeof contents === 'string') writeFileSync(descriptor, contents, 'utf8');
      else writeFileSync(descriptor, contents);
    },
    close,
    commit() {
      close();
      renameSync(temporary, target);
    },
    abort() {
      try {
        close();
      } catch {
        // El error original de escritura/publicación es el que debe llegar al usuario.
      }
      try {
        unlinkSync(temporary);
      } catch {
        // Si ya se publicó o nunca llegó a crearse, no queda temporal que limpiar.
      }
    },
  };
}

/** Refuses to write into `folder` when it, or the nearest of its parents that is there, is not a folder (#1362). */
export function assertFolder(folder: string, locale: Locale = 'en'): void {
  let path = folder;
  // `lstat`, so that a symlink to nothing is found too; it throws below a file.
  while (dirname(path) !== path) {
    try {
      lstatSync(path);
      break;
    } catch {
      path = dirname(path);
    }
  }
  try {
    if (statSync(path).isDirectory()) return;
  } catch (error) {
    // A symlink that leads nowhere, below a file or in a circle is no folder; anything else is the write's to report.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ELOOP') return;
  }
  throw new Error(messages(locale).cli.exportNotDirectory(path));
}

/**
 * Refuses `target` as a destination, without opening it: a parent that is not a folder, or
 * something there that a `rename` must not replace (a folder, a device, a pipe, a socket, or a
 * symlink that leads to one of the last three). Any other symlink passes, as the `rename` replaces
 * the link and never writes through it; not one directly in `/dev`, such as `/dev/stdout`
 * redirected to a file, which is the system's.
 */
export function assertReplaceableFile(target: string, locale: Locale = 'en'): void {
  assertFolder(dirname(target), locale);
  let there;
  try {
    there = lstatSync(target);
  } catch {
    // Nothing there, or a path the system will not take: the write says so, as it did before.
    return;
  }
  if (there.isFile()) return;
  if (there.isSymbolicLink()) {
    // Followed with `stat`, never opened; `undefined` when the link leads nowhere.
    const end = existsSync(target) ? statSync(target) : undefined;
    if ((end === undefined || end.isFile() || end.isDirectory()) && dirname(target) !== '/dev') return;
  }
  const C = messages(locale).cli;
  throw new Error(there.isDirectory() ? C.cannotWrite(target) : C.exportNotRegular(target));
}

/**
 * Publica cualquier valor serializable como JSON determinista y devuelve la ruta absoluta escrita.
 * Usado por `lila run --json`/`lila compare --json` y por `saveTo` de las tools MCP: mismos bytes,
 * misma publicación atómica.
 */
export function writeJsonAtomic(file: string, data: unknown, locale: Locale = 'en'): string {
  const target = absolutePath(file);
  assertReplaceableFile(target, locale);
  mkdirSync(dirname(target), { recursive: true });
  const staged = stageFile(target, locale);
  try {
    staged.write(`${JSON.stringify(data, null, 2)}\n`);
    staged.commit();
  } catch (error) {
    staged.abort();
    throw error;
  }
  return target;
}

/**
 * Publishes raw bytes (an `.xlsx`) with the same atomic technique as the CSV and the JSON: a
 * temporary file and a `rename`, and nothing replaces an existing path without
 * `assertReplaceableFile`. Returns the absolute path written. Used by `lila run|compare --xlsx` and
 * by `compare_scenarios` with `format: "xlsx"` (#665): the same bytes, published the same way.
 */
export function writeBytesAtomic(file: string, bytes: Uint8Array, locale: Locale = 'en'): string {
  const target = absolutePath(file);
  assertReplaceableFile(target, locale);
  mkdirSync(dirname(target), { recursive: true });
  const staged = stageFile(target, locale);
  try {
    staged.write(bytes);
    staged.commit();
  } catch (error) {
    staged.abort();
    throw error;
  }
  return target;
}

export interface EventLogSink {
  onEvent(row: EventLogRow): void;
  close(): void;
  commit(): void;
  abort(): void;
}

/**
 * Writes the event log to `file` in blocks while `simulate` runs, without holding every
 * replication. The temporary file is published only after a complete run (`commit`). Moved from
 * `cli.ts` (#665); `lila run --csv` opens it on `<dir>/log.csv`.
 *
 * ponytail: buffer de 1 MiB + `writeFileSync(fd, ...)` en vez de un `WriteStream`. `simulate` es
 * síncrona y no admite pausa, así que un stream asíncrono no podría aplicar backpressure: se
 * limitaría a acumular en memoria justo lo que este ticket quiere evitar. La escritura bloqueante
 * sí acota el pico al tamaño del buffer, y el `rename` del temporal conserva la publicación
 * atómica de LILA-046. Si algún día `simulate` se vuelve reanudable, aquí entra `once(s,'drain')`.
 */
export function openEventLogSink(file: string, startMs: number, locale: Locale = 'en'): EventLogSink {
  const staged = stageTarget(file, locale);
  const writer = eventLogCsvWriter((chunk) => staged.write(chunk), startMs);
  let closed = false;

  const close = (): void => {
    if (closed) return;
    writer.flush();
    staged.close();
    closed = true;
  };

  return {
    onEvent: (row) => writer.onEvent(row),
    close,
    commit() {
      close();
      staged.commit();
    },
    abort() {
      staged.abort();
    },
  };
}

/**
 * Stages `file` for a write that is committed later: its directory is created, an existing
 * directory at `file` is refused, and nothing is published until `commit`. The MCP `logTo` (#665)
 * stages the log this way before the run, so a failed or cancelled call can always `abort` it.
 */
export function stageTarget(file: string, locale: Locale = 'en'): StagedFile {
  const target = absolutePath(file);
  assertReplaceableFile(target, locale);
  mkdirSync(dirname(target), { recursive: true });
  return stageFile(target, locale);
}
