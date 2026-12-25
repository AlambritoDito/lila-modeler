/**
 * Proceso main de OP-02, endurecido en OP-14 (revisión de A sobre OP-02: issues #74/#70/#71).
 * Decisiones ya tomadas (ver ticket y checkpoint):
 *
 * - Producción sirve la SPA compilada por un protocolo propio (`lila://`), no `file://`: así
 *   `fetch('/eva-01.json')`, `/assets/*`, las fuentes bpmn y el Worker módulo funcionan con
 *   rutas absolutas sin tocar `apps/web/vite.config.ts`.
 * - En dev, si `LILA_DEV_URL` está definida, la ventana carga esa URL (el dev server de Vite);
 *   si no, carga el protocolo — así este proceso nunca depende de que Vite esté corriendo.
 * - Ventana endurecida: `contextIsolation`, `sandbox`, sin `nodeIntegration`, sin `remote`;
 *   `window.open` se bloquea siempre, los enlaces http(s) se abren con `shell.openExternal`,
 *   `will-navigate` bloquea cualquier destino que no sea la propia app, y las respuestas HTML del
 *   protocolo `lila://` llevan una `Content-Security-Policy` (ver `CSP`, abajo).
 * - El puente `window.lila` vive en `preload.ts`/`bridge.ts`; aquí solo se validan argumentos, se
 *   autorizan carpetas elegidas por diálogo antes de tocar el disco, y cada `ipcMain.handle`/`.on`
 *   verifica que el mensaje venga del frame principal de la propia app (`isTrustedSender`,
 *   `ipcGuards.ts`) — un frame anidado o una URL de navegación ajena no puede invocar el puente.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, screen, shell } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, WebFrameMain } from 'electron';
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SaveOutcome, Ajustes, ImportedBpmn, LilaBridge, MenuState, OpenPathRequest, Recent } from './bridge.js';
import { createStaging, handleStage, listNames, saveRefusal } from './attachments.js';
import { createAttachmentFiles, createOpenedFolders, downloadMark } from './attachmentFiles.js';
import { closeDialogOptions, decideClose, readSaveOutcome, saveOutcomeDialogOptions, type CloseChoice } from './closeGuard.js';
import { requireAuthorizedPath } from './authorizedPaths.js';
import { e2eOverrides, type E2EOverrides } from './e2e.js';
import { filtroExportacion, MAX_EXPORTACION, requireExportacion } from './exportacion.js';
import { isTrustedSender, permiteVentanaHija } from './ipcGuards.js';
import {
  CopySourceError,
  copySourceMessage,
  diskErrorMessage,
  excludedMeasurements,
  measurementFileState,
  UnreadableMeasurementsError,
  MissedMeasurementsError,
  projectHash,
  forgetProject,
  readAndOpen,
  readVersionFiles,
  undoLastRead,
  restoreSource,
  writeProjectKeeping,
  type SaveReply,
  type SourceRegistry,
} from './keptEntries.js';
import { resolveDesktopLocale, type DesktopLocale } from './locale.js';
import { menuTemplate, teclaDeVentanaHija } from './menu.js';
import { parseMenuState } from './menuState.js';
import { findBpmnArg, isBpmnPath, isLilaPath, openPathRequest, openError, withLilaExtension } from './openPath.js';
import {
  asProjectIOError,
  WindowsNamesError,
  diskState,
  isOwnSnapshot,
  isRecordableProject,
  occupiedSlugs,
  NotRegularFileError,
  ProjectIOError,
  type WriteProjectOptions,
} from '@lila-modeler/engine/project-fs';
import { decodeBpmnBytes } from '@lila-modeler/engine/bpmn';
import type { ProjectDocument } from './projectTypes.js';
import { watchProject, type ProjectWatcher } from './projectWatcher.js';
import { ATTACHMENT_TYPES, isProcessSlug, processesOf, readLilaPreserved, type AttachmentRef } from '@lila-modeler/engine/project';
import { isFlatName, mimeFor, PathEscapeError, resolveWithin } from './safePaths.js';
import { desktopStrings, type Strings } from './strings/index.js';
import { pickUpdate, RELEASES_URL, updateDialogOptions } from './updateCheck.js';
import {
  clearRecoveryFile,
  keepRecoveryFile,
  missingAttachments,
  readRecoveryFile,
  readRecoverySource,
  recoveryChoice,
  recoveryDialogOptions,
  recoveryProjects,
  unreadableCopy,
  writeRecoveryCopy,
  type RecoverySource,
} from './recovery.js';
import {
  addRecent,
  createSessionStateWriter,
  fitsAnyDisplay,
  parseAjustes,
  readSessionState,
  removeRecent,
  withAjustes,
  withWindowBounds,
  type SessionState,
  type WindowBounds,
} from './sessionState.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lila',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

/** Raíz de la SPA compilada: `apps/desktop/dist/web` (ver `scripts/copy-web.mjs`). */
const webRoot = path.join(app.getAppPath(), 'dist', 'web');

/** Carpetas que el usuario autorizó explícitamente vía `chooseFolder` (diálogo nativo). */
const authorizedFolders = new Set<string>();

/**
 * The container each open project was last read from or written to, with what it keeps beside its
 * document (#690, #817, `keptEntries.ts`): a write anywhere else is a copy that carries it.
 */
const sources: SourceRegistry = new Map();

/**
 * The source of the project just restored from `recovery.lila` (#817, RM-04 § 11), held once: the
 * next save dialog of its kind (`chooseSaveFile` for a `.lila`, `chooseFolder` for a folder) starts
 * there. Any other open or save clears it.
 */
let restoredSource: { readonly path: string; readonly container: 'lila' | 'folder' } | null = null;

/** The `defaultPath` of the dialog of `container`, consuming the restored source if it is one. */
function takeRestoredSource(container: 'lila' | 'folder'): string | undefined {
  if (restoredSource?.container !== container) return undefined;
  const { path: source } = restoredSource;
  restoredSource = null;
  return source;
}

/**
 * Política de seguridad de contenido para las respuestas del protocolo `lila://` (issue #71,
 * punto 3 del ticket: "lo más estricta que el smoke permita"). Sin CDN ni red externa: el bundle
 * de producción es autocontenido (Vite empaqueta fuentes/CSS/JS), así que todo cabe en `'self'`.
 * `worker-src` incluye `blob:` porque algunos motores de Worker de módulos lo usan internamente
 * incluso para un script `'self'` (documentado, no verificado necesario tras el smoke — se deja
 * por si acaso, cuesta cero con `default-src 'self'` ya cerrado). Ninguna directiva tuvo que
 * relajarse tras correr el smoke (`LILA_SMOKE=1`): la lista de abajo es la final.
 */
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; worker-src 'self' blob:; connect-src 'self'";

// -- Seam de pruebas E2E por variables de entorno (OP-14, issue #74) ----------------------------
// SOLO PARA PRUEBAS, no es una API pública: F no puede accionar diálogos nativos (selector de
// carpeta, Guardar/Descartar/Cancelar del cierre) desde una sesión automatizada. Leído de
// `process.env` UNA ÚNICA VEZ aquí, al cargar el módulo — nunca se vuelve a consultar
// `process.env` más abajo, así ninguna de las tres variables puede cambiar el comportamiento a
// mitad de una ejecución ya en marcha. Sin ninguna de las tres, `e2e` es `{}` y el comportamiento
// es idéntico al que había antes de este seam (ver `e2e.ts` para el detalle de cada variable).
const e2e: E2EOverrides = e2eOverrides(process.env);

/** Añade una línea JSON a `LILA_E2E_LOG` (si está definida); no-op en cualquier otro caso. */
async function e2eLog(event: string, data: object = {}): Promise<void> {
  if (e2e.logPath === undefined) return;
  const line = `${JSON.stringify({ ts: new Date().toISOString(), event, ...data })}\n`;
  await appendFile(e2e.logPath, line, 'utf8').catch(() => {});
}

/**
 * Valida `dir` contra `authorizedFolders` (que guarda siempre `realpath`, ver `chooseFolder`/
 * `acceptOpenPath`/`chooseSaveFile`) y, además, vuelve a resolver su identidad en este momento:
 * si difiere de sí misma, la ruta cambió de identidad (p. ej. la reemplazó un symlink) entre la
 * autorización y este uso — TOCTOU que `resolveWithin` por sí solo no cubre (issue #71). Un
 * `.lila` recién elegido en «Guardar como…» todavía no existe: su identidad es la de su carpeta
 * contenedora más el nombre (ver `authorizedPaths.ts`).
 */
async function requireAuthorizedDir(dir: unknown): Promise<string> {
  return requireAuthorizedPath(authorizedFolders, dir);
}

/**
 * Valida que `name` sea un nombre de archivo plano (`isFlatName`: sin `/`, sin `\`, ni `.`/`..`
 * exactos) terminado en `suffix`, y que además resuelva dentro de `dir` (defensa en profundidad
 * además de la forma: un nombre sin barras ya no puede escaparse, pero `resolveWithin` es la misma
 * comprobación que usa el resto del puente y cuesta cero repetirla aquí).
 */
function requireFlatName(dir: string, name: unknown, suffix: string, label: string): string {
  if (typeof name !== 'string' || !isFlatName(name) || !name.endsWith(suffix)) {
    throw new Error(
      `E-ARGUMENTO: "${label}" debe ser un nombre de archivo plano terminado en "${suffix}" (recibido: ${JSON.stringify(name)}).`,
    );
  }
  try {
    resolveWithin(dir, name);
  } catch (error) {
    if (error instanceof PathEscapeError) {
      throw new Error(`E-RUTA-FUERA: "${label}" resuelve fuera de la carpeta autorizada.`);
    }
    throw error;
  }
  return name;
}

/**
 * Nombre de `.bpmn` opcional del puente (LILA-072): el `file` de `lila:openRecent` (el archivo que
 * el usuario pulsó) y el `options.modelFile` de `lila:writeProject` (aquel en el que hay que
 * guardar). `undefined` (o `null`) es "el `model.bpmn` de siempre".
 */
function requireBpmnName(dir: string, value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !isBpmnPath(value)) {
    throw new Error(
      `E-ARGUMENTO: "file" debe ser un nombre de archivo .bpmn (recibido: ${JSON.stringify(value)}).`,
    );
  }
  // `Model.bpmn` con otras mayúsculas se rechaza en `projectIO` (lectura y escritura), y SOLO si
  // la carpeta ya es un proyecto Lila: ahí es donde se sabe si hay un `model.bpmn` que pisar
  // (LILA-208, hallazgo 3 del QA). Un `Model.bpmn` suelto en `~/Descargas` es legítimo y se abre.
  // El sufijo ya está comprobado arriba, e insensible a mayúsculas (`Ventas.BPMN` es válido);
  // aquí solo interesan las comprobaciones de nombre plano y `resolveWithin`.
  return requireFlatName(dir, value, '', 'file');
}

/**
 * Comprobación de forma mínima de `ProjectDocument` recibido por IPC: exactamente los campos
 * que `projectIO.writeProjectFolder` necesita para no reventar de forma confusa, sin validar el
 * contenido de cada escenario/corrida (eso es del motor o de A, no de este puente).
 */
function requireProjectDocument(value: unknown): ProjectDocument {
  if (typeof value !== 'object' || value === null) {
    throw new Error('E-ARGUMENTO: "document" debe ser un objeto.');
  }
  const doc = value as Record<string, unknown>;
  if (doc.version !== 1) throw new Error('E-ARGUMENTO: "document.version" debe ser 1.');
  if (typeof doc.id !== 'string' || typeof doc.name !== 'string') {
    throw new Error('E-ARGUMENTO: "document.id"/"document.name" deben ser texto.');
  }
  if (typeof doc.model !== 'object' || doc.model === null) {
    throw new Error('E-ARGUMENTO: "document.model" debe ser un objeto.');
  }
  const model = doc.model as Record<string, unknown>;
  if (
    typeof model.id !== 'string' ||
    typeof model.name !== 'string' ||
    typeof model.xml !== 'string' ||
    typeof model.revision !== 'number'
  ) {
    throw new Error('E-ARGUMENTO: "document.model" tiene forma inválida.');
  }
  if (typeof doc.scenarios !== 'object' || doc.scenarios === null || Array.isArray(doc.scenarios)) {
    throw new Error('E-ARGUMENTO: "document.scenarios" debe ser un objeto.');
  }
  if (
    typeof doc.scenarioRevisions !== 'object' ||
    doc.scenarioRevisions === null ||
    Array.isArray(doc.scenarioRevisions)
  ) {
    throw new Error('E-ARGUMENTO: "document.scenarioRevisions" debe ser un objeto.');
  }
  if (!Array.isArray(doc.runs)) {
    throw new Error('E-ARGUMENTO: "document.runs" debe ser un array.');
  }
  for (const run of doc.runs) {
    if (typeof run !== 'object' || run === null) {
      throw new Error('E-ARGUMENTO: cada elemento de "document.runs" debe ser un objeto.');
    }
    const r = run as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.scenarioName !== 'string') {
      throw new Error('E-ARGUMENTO: "document.runs[].id"/"scenarioName" deben ser texto.');
    }
  }
  return doc as unknown as ProjectDocument;
}

/**
 * Valida los nombres de archivo que `document` va a producir antes de tocar el disco: los de cada
 * proceso de un repositorio (#498) también, y sus slugs, que serán carpetas de `processes/`.
 */
function requireSafeFileNames(dir: string, document: ProjectDocument): void {
  if (document.processes !== undefined && (!Array.isArray(document.processes) || !document.processes.every(isPlainRecord))) {
    throw new Error('E-ARGUMENTO: "document.processes" debe ser un array de objetos.');
  }
  const slugs = new Set<string>();
  for (const process of document.processes === undefined || document.processes.length === 0 ? [document] : processesOf(document)) {
    if ('slug' in process) {
      if (!isProcessSlug(process.slug) || slugs.has(process.slug)) {
        throw new Error(`E-ARGUMENTO: slug de proceso inválido o repetido: ${JSON.stringify(process.slug)}.`);
      }
      slugs.add(process.slug);
    }
    if (
      !isPlainRecord(process.model) ||
      typeof process.model.xml !== 'string' ||
      typeof process.model.id !== 'string' ||
      typeof process.model.name !== 'string' ||
      typeof process.model.revision !== 'number' ||
      ('slug' in process && typeof process.name !== 'string') ||
      !isPlainRecord(process.scenarioRevisions) ||
      !isPlainRecord(process.scenarios) ||
      !Array.isArray(process.runs) ||
      !process.runs.every((run) => isPlainRecord(run) && typeof run.id === 'string')
    ) {
      throw new Error('E-ARGUMENTO: cada proceso necesita "model.xml" (texto), "scenarios" (objeto) y "runs" (array).');
    }
    for (const name of Object.keys(process.scenarios)) {
      requireFlatName(dir, name, '.scenario.json', `document.scenarios["${name}"]`);
    }
    for (const run of process.runs) {
      requireFlatName(dir, `${run.id}.result.json`, '.result.json', `document.runs[].id (${run.id})`);
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{}` si `value` es `undefined`; valida forma mínima en cualquier otro caso. */
function requireWriteOptions(dir: string, value: unknown): WriteProjectOptions {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null) {
    throw new Error('E-ARGUMENTO: "options" debe ser un objeto.');
  }
  const opts = value as Record<string, unknown>;
  if (opts.saveAs !== undefined && typeof opts.saveAs !== 'boolean') {
    throw new Error('E-ARGUMENTO: "options.saveAs" debe ser booleano.');
  }
  if (opts.overwrite !== undefined && typeof opts.overwrite !== 'boolean') {
    throw new Error('E-ARGUMENTO: "options.overwrite" debe ser booleano.');
  }
  if (opts.diagramOnly !== undefined && typeof opts.diagramOnly !== 'boolean') {
    throw new Error('E-ARGUMENTO: "options.diagramOnly" debe ser booleano.');
  }
  if (opts.prune !== undefined && typeof opts.prune !== 'boolean') {
    throw new Error('E-ARGUMENTO: "options.prune" debe ser booleano.');
  }
  // Mismo filtro que el `file` de `openRecent`: nombre plano `.bpmn` dentro de la carpeta
  // autorizada (LILA-072). El renderer manda aquí el archivo con el que se abrió el proyecto.
  const modelFile = requireBpmnName(dir, opts.modelFile);
  // `exactOptionalPropertyTypes`: no asignar `undefined` explícito a una propiedad opcional,
  // solo omitirla.
  const result: WriteProjectOptions = {};
  if (typeof opts.saveAs === 'boolean') (result as { saveAs?: boolean }).saveAs = opts.saveAs;
  if (typeof opts.overwrite === 'boolean') (result as { overwrite?: boolean }).overwrite = opts.overwrite;
  if (typeof opts.diagramOnly === 'boolean') (result as { diagramOnly?: boolean }).diagramOnly = opts.diagramOnly;
  if (typeof opts.prune === 'boolean') (result as { prune?: boolean }).prune = opts.prune;
  if (modelFile !== undefined) (result as { modelFile?: string }).modelFile = modelFile;
  return result;
}

/**
 * Prints a paper SVG (`apps/web/src/exportarDiagrama.ts`) to a one-page A4 PDF, in the diagram's
 * orientation, from a hidden window with JavaScript off and a CSP that loads nothing. The page is
 * written to a temporary file rather than a `data:` URL, which Chromium caps at 2 MB. Same layout
 * as the web's `hojaImpresion` (this package cannot import it).
 */
async function pdfDeSvg(svg: string): Promise<Buffer> {
  const ancho = Number(/\swidth="([\d.]+)"/.exec(svg)?.[1] ?? 1);
  const alto = Number(/\sheight="([\d.]+)"/.exec(svg)?.[1] ?? 1);
  const html = '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">'
    + '<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}svg{display:block;width:100%;height:100%}</style>'
    + `</head><body>${svg}</body></html>`;
  const dir = await mkdtemp(path.join(app.getPath('temp'), 'lila-pdf-'));
  const hoja = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  // JavaScript is off, but a `<meta http-equiv="refresh">` in the SVG still navigates (QA of #467,
  // S1): the sheet goes nowhere and opens nothing, like the main window. Not unit-tested: this
  // file cannot be imported without Electron; the QA reproduced it in Electron dev.
  hoja.webContents.on('will-navigate', (e) => e.preventDefault());
  hoja.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    const archivo = path.join(dir, 'hoja.html');
    await writeFile(archivo, html);
    await hoja.loadFile(archivo);
    return await hoja.webContents.printToPDF({ landscape: ancho > alto, pageSize: 'A4', printBackground: true });
  } finally {
    hoja.destroy();
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * `true` si `frame` es el frame principal de `win` (no un `<iframe>` anidado) y su URL es de
 * confianza (`isTrustedSender`, `ipcGuards.ts`). La SPA no usa iframes, así que en la práctica
 * esto solo rechaza un frame `null`/destruido o, en teoría, contenido inyectado en un sub-frame.
 */
function isMainFrameOf(win: BrowserWindow, frame: WebFrameMain | null): boolean {
  if (frame === null) return false;
  if (frame !== win.webContents.mainFrame) return false;
  return isTrustedSender(frame.url, process.env.LILA_DEV_URL);
}

/**
 * Envuelve `ipcMain.handle` para rechazar (`E-ORIGEN`) cualquier mensaje cuyo `event.senderFrame`
 * no sea el frame principal de `win` con una URL de confianza (OP-14, issue #71). Todos los
 * canales de este puente pasan por aquí — ninguno se registra con `ipcMain.handle` directamente.
 */
function guardedHandle(
  win: BrowserWindow,
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isMainFrameOf(win, event.senderFrame)) {
      throw new Error('E-ORIGEN: mensaje IPC de un origen no confiable.');
    }
    return handler(event, ...args);
  });
}

/** Igual que `guardedHandle`, para canales `ipcMain.on` (sin respuesta) como `lila:setDirty`. */
function guardedOn(
  win: BrowserWindow,
  channel: string,
  handler: (event: IpcMainEvent, ...args: unknown[]) => void,
): void {
  ipcMain.on(channel, (event, ...args: unknown[]) => {
    if (!isMainFrameOf(win, event.senderFrame)) return; // sin respuesta que dar: se ignora.
    handler(event, ...args);
  });
}

// -- Estado de sesión: ventana + recientes (OP-14, incremento 2) -------------------------------
// Un único objeto en memoria, releído al arrancar y reescrito (entero, atómico) cada vez que
// cambia algo — la app es de una sola ventana/proceso, así que no hace falta más que eso.
let sessionState: SessionState = { version: 1, window: null, recents: [], ajustes: {} };

/**
 * The language of the menu and the close dialogs (LILA-213). It is derived from the preference
 * the web app persists (`ajustes.idioma`: `'auto' | 'en' | 'es'`) and, when that says `'auto'`,
 * from `app.getLocale()`. It starts as the base language and is resolved for real in
 * `app.whenReady()`, once `estado.json` has been read; `lila:writeSettings` re-resolves it and
 * rebuilds the menu when the user changes the setting.
 */
let desktopLocale: DesktopLocale = 'en';

/** The active catalog. Call it where the text is built, never at module load. */
function strings(): Strings {
  return desktopStrings(desktopLocale);
}

/** A disk refusal as the renderer gets it, said as `diskErrorMessage` says it. */
function ioError(error: ProjectIOError): Error {
  return new Error(`${error.code}: ${diskErrorMessage(strings(), error)}`);
}

/** Re-resolves `desktopLocale` from the persisted preference and the system language. */
function resolveLocaleFromSettings(): DesktopLocale {
  return resolveDesktopLocale(sessionState.ajustes.idioma, app.getLocale());
}
const sessionStatePath = path.join(app.getPath('userData'), 'estado.json');

// -- Autosave copy (#459, `recovery.ts`) --------------------------------------------------------
const recoveryPath = path.join(app.getPath('userData'), 'recovery.lila');
/**
 * The copy the previous session left behind, read at launch. While it is not `null` the file is
 * the user's and nothing touches it: the renderer's first `setDirty(false)` and any autosave
 * arrive before the user has answered the offer (`lila:takeRecovery`). `restoring` (#1271): the
 * answer was Restore and the source of the copy is being read, which can take long; an autosave of
 * what is on screen moves the copy aside then, so that neither is lost.
 */
let recoveryAtLaunch: { readonly bytes: Uint8Array; readonly savedAt: Date; restoring?: boolean } | null = null;
/** The offer made to the page on screen, `null` until it asks: a page opened again gets its own. */
let recoveryOffered: object | null = null;
/** #1271: the copy on disk could not be read or moved aside: this session neither writes over it nor deletes it. */
let recoveryHeld = false;
/**
 * #1271: what Restore handed over, until something settles whether it opened: the hash of its
 * project, and whether the renderer has reported a dirty document since (a restored copy opens
 * unsaved). `edited`: the document on screen was unsaved already, so a copy that opens may bring no
 * report, and none proves nothing. `moved`: the copy was moved aside before it was handed over, so
 * what is in its place now is of this session. `warning`: what the restored project lacks, not said yet.
 */
let recoveryRestored: { readonly project: string; readonly edited: boolean; readonly moved: boolean; opened: boolean; warning: string } | null = null;
/** The last message of `tellRecovery`, until it is closed. */
let recoveryTold: Promise<unknown> = Promise.resolve();
let recoveryQueue: Promise<void> = Promise.resolve();
/** 256 MB: far above any real project, low enough that a bad renderer cannot fill the disk. */
const MAX_RECOVERY = 256 * 1024 * 1024;

/** Serialises the disk work on the copy, so a write in flight cannot resurrect a copy just deleted. */
function queueRecovery(task: () => Promise<void>): Promise<void> {
  recoveryQueue = recoveryQueue.then(task).catch(() => {}); // Autosave never interrupts the user.
  return recoveryQueue;
}

/** Deletes the copy: the document is clean (saved, or its changes discarded). */
function clearRecovery(): Promise<void> {
  // #1271: clean after Restore with no report that the copy opened: it is not deleted.
  if (recoveryRestored?.opened === false && !recoveryRestored.moved) return keepRestored(recoveryRestored);
  recoveryRestored = null;
  return recoveryAtLaunch === null && !recoveryHeld ? queueRecovery(() => clearRecoveryFile(recoveryPath)) : recoveryQueue;
}

/** Why a copy was not opened, or not yet (`enEspera`), for the message. A number is the format version it declares. */
type Unopened = number | 'damaged' | 'noAbierta' | 'sinConfirmar' | 'enEspera' | 'sinLeer';

/** Says why the copy was not opened and where it is now: `kept`, still in its place (`null`), or gone. */
function tellRecovery(why: Unopened, kept: string | null | undefined): void {
  void e2eLog('recoveryKept', { why, kept });
  if (e2e.recovery !== undefined || mainWindow === null) return;
  const S = strings().copiaGuardada;
  const message = typeof why === 'number' ? S.masNueva(why) : why === 'damaged' ? S.danada : S[why];
  const detail = kept === undefined ? S.yaNoEsta(recoveryPath) : kept === null ? S.enSuSitio(recoveryPath) : S.guardada(kept);
  recoveryTold = dialog.showMessageBox(mainWindow, { type: 'warning', message, detail });
}

/** Something showed that the restored copy is on screen: what it lacks is said, once. */
function restoredOpened(): void {
  if (recoveryRestored === null) return;
  recoveryRestored.opened = true;
  const { warning } = recoveryRestored;
  recoveryRestored.warning = '';
  if (warning !== '' && mainWindow !== null) void dialog.showMessageBox(mainWindow, { type: 'warning', message: warning });
}

/** Moves the copy aside instead of deleting it (#1271). Held until it is moved: nothing else touches it. */
function keepRecovery(why: Unopened): Promise<void> {
  recoveryRestored = null;
  recoveryHeld = true;
  return queueRecovery(async () => {
    // `undefined`: the copy is not there any more, so there is nothing to keep or hold.
    const kept = await keepRecoveryFile(recoveryPath)
      .catch((error: unknown) => ((error as { code?: unknown }).code === 'ENOENT' ? undefined : null));
    recoveryHeld = kept === null;
    tellRecovery(why, kept);
  });
}

/** Keeps the copy handed over by Restore; «could not be opened» only when that is certain. */
function keepRestored({ edited }: { readonly edited: boolean }): Promise<void> {
  return keepRecovery(edited ? 'sinConfirmar' : 'noAbierta');
}

/** Reads the copy left on disk, to offer it. One that cannot be read now (permissions, disk) stays. */
async function loadRecovery(): Promise<void> {
  const read = await readRecoveryFile(recoveryPath).catch(() => undefined);
  // Together, after the read: a Restore of the page being left may have ended during it.
  recoveryOffered = null;
  recoveryRestored = null;
  recoveryHeld = read === undefined;
  recoveryAtLaunch = read ?? null;
}

/** Attachments added and not saved yet (#938, `attachments.ts`). */
const stagingRoot = path.join(app.getPath('userData'), 'attachments');
const staging = createStaging(stagingRoot, {
  protectedProject: () => recoveryProjects(recoveryPath),
});

/** What Restore answers for the copy `bytes`, which decodes, and the message about what it lacks. */
async function restoredCopy(bytes: Uint8Array, record: RecoverySource | null) {
  // #817, RM-04 § 11: the restored project finds its source again, or says it cannot.
  const found = await restoreSource(sources, bytes, record);
  if (found.kind === 'registered') {
    authorizedFolders.add(found.path);
    restoredSource = { path: found.path, container: found.container };
  }
  // #948: the attached files that are neither in the source nor staged are named.
  const attachments = found.kind === 'registered' ? [...found.attachments] : [];
  if (record !== null) {
    const held = new Set(attachments.map(({ file }) => file));
    for (const entry of await staging.present(record.project)) if (!held.has(entry.file)) attachments.push(entry);
  }
  const missing = missingAttachments(bytes, attachments);
  const S = strings().recuperacionOrigen;
  const message = [
    ...(found.kind === 'gone' ? [S.perdido(found.path)] : []),
    ...(missing.length > 0 ? [S.sinAdjuntos(listNames(missing, strings()))] : []),
  ].join('\n\n');
  await e2eLog('recoverySource', { ...found, ...(message === '' ? {} : { message }) });
  const project = projectHash(readLilaPreserved(bytes).id);
  const measurements = found.kind === 'registered' ? found.measurements : undefined;
  const versions = found.kind === 'registered' ? found.versions : undefined;
  const problems = found.kind === 'registered' ? found.problems : [];
  return { project, message, reply: { bytes, problems, attachments, ...(versions === undefined ? {} : { versions }), ...(measurements === undefined ? {} : { measurements }) } };
}

/** The temporary copies of the attachments that were opened (#939, `attachmentFiles.ts`). */
const openedFolders = createOpenedFolders(path.join(app.getPath('userData'), 'opened-attachments.txt'), app.getPath('temp'));
/** Aborts the opens and exports in progress at quit (#939); set once the channels are there. */
let stopAttachments = async (): Promise<void> => {};

const sessionWriter = createSessionStateWriter(sessionStatePath);
/** Set once the queued session-state writes have drained at quit (#565, see `will-quit` below). */
let sessionFlushed = false;

async function persistSessionState(): Promise<void> {
  await sessionWriter.write(sessionState);
}

/** Añade/mueve `dir` al frente de recientes y persiste — llamar tras abrir/crear/guardar con éxito. */
async function recordRecent(dir: string, name: string): Promise<void> {
  sessionState = addRecent(sessionState, { dir, name, openedAt: new Date().toISOString() });
  await persistSessionState();
  refreshMenu();
}

/**
 * `recordRecent` solo si `dir` es reabrible como proyecto (hallazgos 6 y 9 del QA; `.lila` lo es
 * siempre, ver `isRecordableProject`):
 * recientes guarda CARPETAS y el menú Archivo las reabre por su `model.bpmn`, así que anotar la
 * carpeta de un `.bpmn` suelto prometería un proyecto que no existe (`E-SIN-MODELO` al reabrir).
 * Un proyecto Lila de verdad abierto por su `ventas.bpmn` SÍ entra: su `model.bpmn` sigue ahí y
 * reabrirlo funciona. Comparar el nombre del archivo pedido contra `model.bpmn` no servía: era
 * sensible a mayúsculas y dejaba fuera ese caso legítimo.
 */
async function recordRecentIfProject(dir: string, name: string): Promise<void> {
  if (await isRecordableProject(dir)) await recordRecent(dir, name);
}

/** #742: the renderer's last `setMenuState`; off until it reports one. */
let menuState: MenuState = { catalog: false, loose: false, undoCatalog: false, map: false, maps: false };

/** Help › Documentation: the same page the welcome screen links to. */
const DOCS_URL = 'https://github.com/AlambritoDito/lila-modeler#readme';

/**
 * Menú nativo (plantilla en `menu.ts`): Preferencias… (`CmdOrCtrl+,`), Archivo con Abrir reciente
 * y los aceleradores de guardar/abrir/nuevo. Cada ítem manda su acción al renderer por
 * `lila:menu`; el shell la despacha. Se reconstruye entero cada vez que cambian los recientes y,
 * desde LILA-213, cada vez que cambia el idioma: la barra de menú vive en este proceso, así que
 * no se repinta con el renderer.
 */
function refreshMenu(): void {
  const win = mainWindow;
  const template = menuTemplate(
    sessionState.recents,
    process.platform,
    (action) => {
      if (win === null) return;
      // The palette (#410) lives in the main window: an accelerator pressed in the detached
      // scenario window would open it behind that window (seams QA of #439).
      if (typeof action === 'object' && 'atajo' in action && action.atajo === 'paleta') win.focus();
      win.webContents.send('lila:menu', action);
    },
    strings(),
    {
      dev: !app.isPackaged,
      abrirDocs: () => void shell.openExternal(DOCS_URL),
      estado: menuState,
      ...(sessionState.ajustes.interfaz === 'estudio' && win !== null ? { abrirClasica: () => void openInClassic(win) } : {}),
    },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// -- Back to the classic interface without Studio's help (#1099) ---------------------------------
/** The launch argument, and what a second launch with it does to a window that hangs. */
const CLASSIC_ARG = '--interfaz=clasica';
/** How long the window has to answer before it counts as hung. */
const ANSWER_TIMEOUT_MS = 5_000;
let goingClassic = false;

/** Stores Classic as the interface and drops the start mark. */
async function storeClassic(): Promise<void> {
  sessionState = withAjustes(sessionState, { interfaz: 'clasica', estudioArrancando: false });
  await persistSessionState().catch(() => {});
}

/** `false` if the page does not run one trivial line in time: a loop, or a dead renderer. */
function windowAnswers(win: BrowserWindow): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ANSWER_TIMEOUT_MS);
    void win.webContents.executeJavaScript('0').then(() => true, () => false).then((answered) => {
      clearTimeout(timer);
      resolve(answered);
    });
  });
}

/**
 * Opens the window again with `clasica` stored: through the question of closing when it answers, and
 * with the recovery copy offered when it does not. Nothing unsaved goes without being asked: a hung
 * window with no copy to offer gets the close question too, where «Save» cannot succeed. «Cancel»
 * stores nothing.
 */
async function openInClassic(win: BrowserWindow): Promise<void> {
  if (goingClassic) return;
  goingClassic = true;
  try {
    const answers = await windowAnswers(win);
    if (!answers) await recoveryQueue; // A copy still being written.
    // One not restored yet, or held, does not hold the changes on screen.
    const hasCopy = !answers && recoveryAtLaunch === null && !recoveryHeld && (await readRecoveryFile(recoveryPath).catch(() => null)) !== null;
    if (dirty && !hasCopy && !(await confirmClose(win))) return;
    // Only now: after «Cancel» Studio is still the stored interface, with the Help entry and the
    // argument still there should it hang later.
    await storeClassic();
    refreshMenu();
    if (!answers) {
      // A reload asked before the process is gone is lost. Not forever: one already gone says nothing.
      const gone = new Promise<void>((resolve) => {
        win.webContents.once('render-process-gone', () => resolve());
        setTimeout(resolve, ANSWER_TIMEOUT_MS);
      });
      win.webContents.forcefullyCrashRenderer();
      await gone;
    }
    // A copy still on disk has not reached a saved document: the window hung, or it took the copy and
    // has no canvas to restore it on. The new page is offered it as at a launch; otherwise its first
    // clean document would delete it. Read after the question, whose «Discard» deletes it.
    await recoveryQueue;
    await loadRecovery();
    if (win.isDestroyed()) return;
    dirty = false;
    unwatchProject(win);
    win.webContents.reload();
  } finally {
    goingClassic = false;
  }
}

/** Tamaño usado cuando no hay bounds recordados, o los recordados ya no caben en ninguna pantalla. */
const DEFAULT_WINDOW_SIZE = { width: 1280, height: 800 };

let boundsSaveTimer: ReturnType<typeof setTimeout> | null = null;

async function saveBounds(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  const { x, y, width, height } = win.getBounds();
  sessionState = withWindowBounds(sessionState, { x, y, width, height });
  await persistSessionState();
}

/** Debounce simple: varios `move`/`resize` seguidos solo escriben disco una vez, 400 ms después del último. */
function scheduleSaveBounds(win: BrowserWindow): void {
  if (boundsSaveTimer !== null) clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => void saveBounds(win).catch(() => {}), 400);
}

// -- Reload when the open project changes on disk (#539, `projectWatcher.ts`) -----------------
/** One watcher per window, on the project that window last opened or saved. */
const projectWatchers = new Map<BrowserWindow, ProjectWatcher>();
/**
 * The project write in progress, if any. The own-write check waits for it: a save that is still
 * renaming has not recorded its snapshot yet, and must not look like somebody else's change.
 */
let projectWrite: Promise<unknown> = Promise.resolve();

/**
 * Points `win`'s watcher at `target` (a `.lila`, a loose `.bpmn` or a project folder, `realpath`),
 * replacing the one on the previous project. `reportAs` is the path the renderer knows the project by, sent back with
 * `lila:reload` so it can ignore news about a project it has since left.
 */
function watchOpenProject(win: BrowserWindow, target: string, reportAs: string = target): void {
  if (projectWatchers.get(win)?.target === target) return;
  projectWatchers.get(win)?.close();
  projectWatchers.set(win, watchProject({
    target,
    singleFile: isLilaPath(target) || isBpmnPath(target),
    isOwn: async (file) => {
      await projectWrite;
      return isOwnSnapshot(file);
    },
    onChange: () => {
      if (win.isDestroyed()) return;
      void e2eLog('externalChange', { dir: reportAs });
      win.webContents.send('lila:reload', reportAs);
    },
  }));
}

function unwatchProject(win: BrowserWindow): void {
  projectWatchers.get(win)?.close();
  projectWatchers.delete(win);
}

function registerIpcHandlers(win: BrowserWindow): void {
  win.on('closed', () => unwatchProject(win));
  guardedHandle(win, 'lila:chooseFolder', async (_event, soloArchivoArg: unknown): Promise<string | null> => {
    // `true` cuando el renderer pide explícitamente un `.lila` (menú «Abrir proyecto .lila…»).
    const soloArchivo = soloArchivoArg === true;
    // #817: the first «Save as folder» of a project restored from a folder starts at that folder.
    const defaultPath = takeRestoredSource('folder');
    if (e2e.folder !== undefined) {
      // Seam E2E (`LILA_E2E_FOLDER`, ver `e2e.ts`): sin diálogo nativo.
      if (e2e.folder === null) {
        await e2eLog('chooseFolder', { result: null, defaultPath: defaultPath ?? null });
        return null;
      }
      await mkdir(e2e.folder, { recursive: true });
      const dir = await realpath(e2e.folder);
      authorizedFolders.add(dir);
      await e2eLog('chooseFolder', { result: dir, defaultPath: defaultPath ?? null });
      return dir;
    }

    // Un proyecto puede ser una CARPETA (ADR-018) o un `.lila`, que es esa misma carpeta zipeada
    // (ADR-027), así que el diálogo tiene que ofrecer las dos cosas. macOS es el único sistema
    // cuyo diálogo nativo permite de verdad elegir archivo O carpeta en el mismo panel; en
    // Windows y Linux, Electron ignora `openFile` cuando también se pide `openDirectory` y solo
    // deja elegir carpetas. Por eso el menú Archivo lleva además «Abrir proyecto .lila…»
    // (`menu.ts`, acción `abrirArchivo`), que abre este mismo diálogo SIN `openDirectory`: es la
    // única forma de abrir un `.lila` fuera de macOS, y en macOS tampoco estorba.
    const result = await dialog.showOpenDialog(win, {
      properties: soloArchivo
        ? ['openFile']
        : process.platform === 'darwin'
          ? ['openFile', 'openDirectory', 'createDirectory']
          : ['openDirectory', 'createDirectory'],
      filters: [{ name: strings().dialogos.proyectoLila, extensions: ['lila'] }],
      ...(defaultPath === undefined ? {} : { defaultPath }),
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    // `realpath`, no la ruta cruda del diálogo: la carpeta autorizada queda anclada a su
    // identidad real desde el principio (issue #71, "la carpeta autorizada se guarda como
    // fs.realpath"), y `requireAuthorizedDir` puede volver a comprobarla más tarde sin ambigüedad.
    const dir = await realpath(result.filePaths[0]!);
    authorizedFolders.add(dir);
    return dir;
  });

  /**
   * «Guardar como» hacia un `.lila` NUEVO (ADR-027, hallazgo 4 del QA a #323). `chooseFolder` solo
   * abre `showOpenDialog`, que en el mejor de los casos (macOS) deja elegir un `.lila` que YA
   * existe: no había forma de crear uno. Lo que se autoriza es el `realpath` de la carpeta
   * contenedora —el archivo todavía no existe, así que no tiene `realpath` propio— más el archivo
   * dentro de ella, que es lo que `requireAuthorizedDir` va a recibir después en
   * `readProject`/`writeProject`, igual que hace `acceptOpenPath` con un `.lila` abierto por doble
   * clic.
   */
  guardedHandle(win, 'lila:chooseSaveFile', async (_event, defaultPathArg: unknown): Promise<string | null> => {
    // #817: the first save of a project restored from a `.lila` starts at that file, not at the
    // name the renderer suggests.
    const defaultPath =
      takeRestoredSource('lila') ?? (typeof defaultPathArg === 'string' && defaultPathArg.length > 0 ? defaultPathArg : undefined);
    let chosen: string;
    if (e2e.saveFile !== undefined) {
      // Seam E2E (`LILA_E2E_SAVE_FILE`, ver `e2e.ts`): sin diálogo nativo.
      if (e2e.saveFile === null) {
        await e2eLog('chooseSaveFile', { result: null, defaultPath: defaultPath ?? null });
        return null;
      }
      await mkdir(path.dirname(e2e.saveFile), { recursive: true });
      chosen = e2e.saveFile;
    } else {
      const result = await dialog.showSaveDialog(win, {
        filters: [{ name: strings().dialogos.proyectoLila, extensions: ['lila'] }],
        ...(defaultPath === undefined ? {} : { defaultPath }),
      });
      if (result.canceled || result.filePath === undefined || result.filePath.length === 0) return null;
      chosen = result.filePath;
    }
    const file = withLilaExtension(chosen);
    const dir = await realpath(path.dirname(file));
    const real = path.join(dir, path.basename(file));
    authorizedFolders.add(real);
    await e2eLog('chooseSaveFile', { result: real, defaultPath: defaultPath ?? null });
    return real;
  });

  /**
   * File → Import BPMN… (#591). A `.bpmn` takes the double-click's door (`acceptOpenPath`): its
   * folder is authorized and the renderer opens it as a loose diagram, so ⌘S writes back to it. A
   * `.xml` (Signavio, Camunda…) cannot: the project IO only accepts `.bpmn` names
   * (`requireBpmnName`), so its text goes to the renderer, which opens it as an unsaved project.
   */
  guardedHandle(win, 'lila:importBpmn', async (): Promise<ImportedBpmn | null> => {
    let chosen: string;
    if (e2e.importFile !== undefined) {
      // E2E seam (`LILA_E2E_IMPORT`, see `e2e.ts`): no native dialog.
      if (e2e.importFile === null) {
        await e2eLog('importBpmn', { result: null });
        return null;
      }
      chosen = e2e.importFile;
    } else {
      const result = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name: strings().dialogos.diagramaBpmn, extensions: ['bpmn', 'xml'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      chosen = result.filePaths[0]!;
    }
    await e2eLog('importBpmn', { result: chosen });
    // Same cap as an export (QA of #593): a diagram of any real size is far below it, and the
    // whole `.xml` would otherwise be read and sent over IPC.
    const info = await stat(chosen);
    if (!info.isFile()) throw ioError(new NotRegularFileError(chosen));
    if (info.size > MAX_EXPORTACION) {
      throw new Error(`E-ARGUMENTO: "${path.basename(chosen)}" pasa de ${String(MAX_EXPORTACION / 1024 / 1024)} MB.`);
    }
    if (!isBpmnPath(chosen)) return { ...decodeBpmnBytes(await readFile(chosen)), name: path.basename(chosen) };
    const dir = await realpath(path.dirname(chosen));
    authorizedFolders.add(dir);
    return { dir, file: path.basename(chosen) };
  });

  guardedHandle(win, 'lila:readProject', async (_event, dirArg: unknown) => {
    const dir = await requireAuthorizedDir(dirArg);
    restoredSource = null;
    try {
      // Un `.lila` es un proyecto entero en un archivo (ADR-027): mismo documento, misma respuesta
      // IPC, otro contenedor. Lo decide la extensión de la ruta ya autorizada, no un argumento
      // nuevo del puente — el renderer guarda esa ruta y la devuelve tal cual al guardar. What the
      // container keeps stays here, in `sources` (#817): never in the reply.
      return await readAndOpen(sources, dir, undefined, async ({ document, problems, loose, attachments }) => {
        staging.containerRead(dir, document);
        await recordRecent(dir, document.name);
        const occupied = isLilaPath(dir) ? {} : { occupiedSlugs: await occupiedSlugs(dir) };
        watchOpenProject(win, dir);
        return { ...document, problems, loose, attachments, ...occupied };
      });
    } catch (error) {
      if (error instanceof ProjectIOError) throw ioError(error);
      throw openError(error, desktopLocale);
    }
  });

  // #1234: the frozen files stay here; one version at a time crosses, by id and never by path.
  guardedHandle(win, 'lila:readVersion', async (_event, project: unknown, version: unknown) => {
    try {
      return await readVersionFiles(sources, project, version);
    } catch (error) {
      if (error instanceof ProjectIOError) throw ioError(error);
      throw error;
    }
  });

  guardedHandle(
    win,
    'lila:writeProject',
    async (_event, dirArg: unknown, documentArg: unknown, optionsArg: unknown): Promise<SaveReply> => {
      const dir = await requireAuthorizedDir(dirArg);
      const document = requireProjectDocument(documentArg);
      const options = requireWriteOptions(dir, optionsArg);
      requireSafeFileNames(dir, document);
      restoredSource = null;
      // #1271: a save of the restored project shows it opened, also when the document was unsaved
      // already (edited while Restore was reading its source) and `setDirty(true)` never came again.
      if (recoveryRestored !== null && projectHash(document.id) === recoveryRestored.project) {
        restoredOpened();
        recoveryRestored = null;
      }
      try {
        // Mismas `options` que el escritor de carpeta: un `.lila` se guarda con las mismas
        // guardias (`E-CARPETA-OCUPADA`, `E-CAMBIO-EXTERNO`), no con menos (ADR-027). In place or
        // a copy is decided by the project's registered source, not by `saveAs` (#817).
        const write = writeProjectKeeping(sources, dir, document, options, staging).catch(async (error: unknown) => {
          // #1191: said before the save. Asked again only by a new save, if more changed meanwhile.
          if (!(error instanceof MissedMeasurementsError)) throw error;
          const S = strings();
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning',
            buttons: [S.medicionesSinCargar.guardar, S.cierre.cancelar],
            defaultId: 1,
            cancelId: 1,
            message: S.medicionesSinCargar.mensaje,
            detail: S.medicionesSinCargar.detalle(listNames(error.entries, S), error.container),
          });
          await e2eLog('missedMeasurements', { entries: error.entries, response });
          if (response !== 0) throw error;
          return writeProjectKeeping(sources, dir, document, { ...options, withoutMeasurements: error.entries }, staging);
        });
        projectWrite = write.catch(() => {});
        const reply = await write;
        // A loose diagram's save writes no manifest: the limits of `dir` stay as they were.
        if (options.diagramOnly !== true) staging.containerRead(dir, document);
        // A normal save is of the repository on screen: the staging folders of the others go (#938).
        // Not one to a new destination: `createProject` writes its repository before it is drawn.
        if (options.saveAs !== true) void staging.onScreen(document.id);
        // «Save as» moves the project: the watcher follows it. A loose diagram's save writes only
        // its `.bpmn`, and only that file is watched (not the folder it happens to be in).
        watchOpenProject(win, options.diagramOnly === true && options.modelFile !== undefined
          ? path.join(dir, options.modelFile)
          : dir);
        // Solo se anota lo que se puede reabrir desde recientes; guardar un diagrama suelto no
        // convierte `~/Descargas` en un proyecto (ver `recordRecentIfProject`).
        await recordRecentIfProject(dir, document.name);
        await e2eLog('writeProject', { dir, ok: true, ...reply });
        return reply;
      } catch (raw) {
        // The folder writer refuses a name clash or a limit with the engine's `ProjectFormatError`:
        // it reaches the renderer with its `E-…` code, like every other refusal (#817).
        let error = raw;
        if (raw instanceof WindowsNamesError) {
          // #977: said in the app's language, with the names and the way out.
          await e2eLog('writeProject', { dir, ok: false, code: 'E-ENTRY-PATH' });
          throw new Error(`E-ENTRY-PATH: ${strings().nombresWindows(raw.listed, raw.more)}`);
        }
        try {
          asProjectIOError(raw);
        } catch (mapped) {
          error = mapped;
        }
        const refusal = saveRefusal(error, document, strings());
        if (refusal !== null) {
          // #948: a staged attachment that is gone, or a removed one that could not be kept.
          await e2eLog('writeProject', { dir, ok: false, code: 'E-ADJUNTO', message: refusal.message });
          throw refusal;
        }
        if (error instanceof CopySourceError) {
          // #817: the source folder of a copy refused it; said in the app's language.
          await e2eLog('writeProject', { dir, ok: false, code: error.code, entry: error.entry });
          throw new Error(`${error.code}: ${copySourceMessage(strings(), error)}`);
        }
        if (error instanceof UnreadableMeasurementsError) {
          // #1191: the renderer shows the text after the code as it is.
          await e2eLog('writeProject', { dir, ok: false, code: 'E-DOCUMENTO', entry: error.entry });
          throw new Error(`E-DOCUMENTO (measurements): ${strings().medicionesIlegibles(error.entry, error.container)}`);
        }
        if (error instanceof MissedMeasurementsError) {
          await e2eLog('writeProject', { dir, ok: false, code: 'E-DOCUMENTO', entries: error.entries });
          throw new Error(`E-DOCUMENTO (measurements): ${strings().medicionesSinCargar.cancelado(listNames(error.entries, strings()), error.container)}`);
        }
        if (error instanceof ProjectIOError) {
          await e2eLog('writeProject', { dir, ok: false, code: error.code });
          throw ioError(error);
        }
        await e2eLog('writeProject', { dir, ok: false, code: null });
        throw error;
      }
    },
  );

  // #1191: by the ids of the project and the KPI, never by path.
  guardedHandle(win, 'lila:measurementFile', (_event, project: unknown, kpi: unknown) => measurementFileState(sources, project, kpi));

  // #938: the dialog, the checks and the copy happen here; the reply holds metadata only.
  guardedHandle(win, 'lila:stageAttachment', async (_event, value: unknown): Promise<AttachmentRef | null> => {
    const ref = await handleStage(value, {
      staging,
      authorize: requireAuthorizedDir,
      strings,
      choose: async () => {
        // E2E seam (`LILA_E2E_ATTACH_FILE`, see `e2e.ts`): no native dialog.
        if (e2e.attachFile !== undefined) return e2e.attachFile;
        const D = strings().dialogos;
        const result = await dialog.showOpenDialog(win, {
          title: D.adjuntar,
          properties: ['openFile'],
          filters: [{ name: D.adjuntables, extensions: [...ATTACHMENT_TYPES.keys()] }],
        });
        return result.canceled ? null : result.filePaths[0] ?? null;
      },
    }).catch(async (error: unknown) => {
      await e2eLog('stageAttachment', { error: (error as Error).message });
      throw error;
    });
    await e2eLog('stageAttachment', { result: ref });
    return ref;
  });

  // #939: the renderer names a document and a hash; the entry, its name and every path are found here.
  const attachmentFiles = createAttachmentFiles({
    sources,
    staging,
    stagingRoot,
    authorize: requireAuthorizedDir,
    opened: openedFolders,
    openPath: async (file) => {
      await e2eLog('openAttachment', { path: file });
      // E2E seam (`LILA_E2E_OPEN_ATTACHMENT`, see `e2e.ts`): nothing is opened.
      return e2e.openAttachment === 'log' ? '' : shell.openPath(file);
    },
    late: (problem) => {
      console.error(`[lila] openAttachment: ${problem}`);
      void e2eLog('openAttachment', { late: problem });
    },
    choose: async (name) => {
      await e2eLog('exportAttachment', { proposed: name });
      if (e2e.exportFile !== undefined) return e2e.exportFile; // E2E seam, as `lila:exportar`.
      const D = strings().dialogos;
      const extension = path.extname(name).slice(1);
      const result = await dialog.showSaveDialog(win, {
        title: D.guardarCopia,
        defaultPath: name,
        ...(extension === '' ? {} : { filters: [{ name: D.archivoAdjunto, extensions: [extension] }] }),
      });
      return result.canceled || result.filePath === '' ? null : result.filePath;
    },
    mark: e2e.mark === 'fail' ? async () => { throw new Error('LILA_E2E_MARK'); } : downloadMark(process.platform),
    strings,
  });
  stopAttachments = attachmentFiles.stop;
  const refused = (event: string) => async (error: unknown): Promise<never> => {
    await e2eLog(event, { error: (error as Error).message });
    throw error;
  };
  guardedHandle(win, 'lila:openAttachment', (_event, value: unknown): Promise<void> =>
    attachmentFiles.open(value).catch(refused('openAttachment')));
  guardedHandle(win, 'lila:exportAttachment', async (_event, value: unknown) => {
    const result = await attachmentFiles.export(value).catch(refused('exportAttachment'));
    await e2eLog('exportAttachment', { result });
    return result;
  });
  guardedHandle(win, 'lila:readAttachment', (_event, value: unknown): Promise<Uint8Array> =>
    attachmentFiles.read(value).catch(refused('readAttachment')));

  // A project with no file behind it (a gallery example) replaces the one being watched (#539).
  // Also sent when an Open did not open and there was no project before: that read is taken back too
  // (#1398), but what it saw first is left in doubt, since an example sends the same after opening.
  guardedOn(win, 'lila:forgetProject', () => {
    forgetProject(sources);
    unwatchProject(win);
  });
  // What `openRecent` just read did not open (QA of #593): back to the project still on screen.
  guardedOn(win, 'lila:watchProject', (_event, dirArg: unknown, fileArg: unknown) => {
    undoLastRead(sources); // #1398: before anything async, so that the next save finds it done.
    void (async () => {
      const real = await requireAuthorizedDir(dirArg);
      const file = isLilaPath(real) ? undefined : requireBpmnName(real, fileArg);
      watchOpenProject(win, file === undefined ? real : path.join(real, file), dirArg as string);
    })().catch(() => {});
  });

  guardedOn(win, 'lila:setDirty', (_event, value: unknown) => {
    if (typeof value === 'boolean') setDirty(value);
  });

  // #742: the catalog entries of the native menu follow their in-window twins.
  // #797: and know when a map is shown; `parseMenuState` refuses anything but its five booleans.
  guardedOn(win, 'lila:setMenuState', (_event, value: unknown) => {
    const estado = parseMenuState(value);
    if (estado === null || (Object.keys(estado) as (keyof MenuState)[]).every((k) => estado[k] === menuState[k])) return;
    menuState = estado;
    refreshMenu();
  });

  guardedHandle(win, 'lila:listRecents', async (): Promise<readonly Recent[]> => sessionState.recents);

  // Apariencia (LILA-113): el renderer lee al arrancar y escribe cada vez que el usuario cambia
  // tema o densidad. `parseAjustes` descarta lo que no sea texto en una clave conocida, así que
  // por aquí no entra nada raro en `estado.json` aunque el renderer se equivoque.
  guardedHandle(win, 'lila:readSettings', async (): Promise<Ajustes> => sessionState.ajustes);

  guardedHandle(win, 'lila:writeSettings', async (_event, value: unknown): Promise<void> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('E-ARGUMENTO: "ajustes" debe ser un objeto.');
    }
    const interfaz = sessionState.ajustes.interfaz;
    sessionState = withAjustes(sessionState, parseAjustes(value));
    // Language (LILA-213): the native menu is painted by THIS process, so it does not repaint on
    // its own when the renderer changes language. If the preference just saved resolves to a
    // language other than the one on screen, the whole menu is rebuilt with the new catalog.
    const siguiente = resolveLocaleFromSettings();
    // #1099: the Help entry comes and goes with the stored interface.
    if (siguiente !== desktopLocale || sessionState.ajustes.interfaz !== interfaz) {
      desktopLocale = siguiente;
      refreshMenu();
    }
    await persistSessionState();
  });

  // Every export (#451, #454, #564): the renderer builds the bytes, main owns the save dialog, the
  // PDF and the write. Written here and not through Chromium's download manager, the file carries
  // no Internet zone mark on Windows and the dialog has the app's title, not a `blob:` URL.
  guardedHandle(win, 'lila:exportar', async (_event, value: unknown): Promise<string | null> => {
    const { nombre, tipo, datos } = requireExportacion(value);
    let destino: string;
    if (e2e.exportFile !== undefined) {
      // E2E seam (`LILA_E2E_EXPORT_FILE`, see `e2e.ts`): no native dialog.
      if (e2e.exportFile === null) {
        await e2eLog('exportar', { tipo, result: null });
        return null;
      }
      await mkdir(path.dirname(e2e.exportFile), { recursive: true });
      destino = e2e.exportFile;
    } else {
      const D = strings().dialogos;
      const result = await dialog.showSaveDialog(win, {
        title: D.exportar,
        defaultPath: `${nombre}.${tipo}`,
        filters: [filtroExportacion(tipo, D)],
      });
      if (result.canceled || result.filePath === undefined || result.filePath.length === 0) return null;
      destino = result.filePath;
    }
    await writeFile(destino, tipo === 'pdf' ? await pdfDeSvg(datos) : datos);
    await e2eLog('exportar', { tipo, result: destino });
    return destino;
  });

  guardedHandle(win, 'lila:writeRecovery', async (_event, bytes: unknown): Promise<void> => {
    if (!(bytes instanceof Uint8Array) || bytes.length > MAX_RECOVERY) {
      throw new Error('E-ARGUMENTO: "bytes" debe ser un Uint8Array de hasta 256 MB.');
    }
    // A timer that fired just before a save, or a write before the launch offer is answered,
    // would bring back a copy nobody wants.
    if (!dirty) return;
    if (recoveryAtLaunch !== null) {
      if (recoveryAtLaunch.restoring !== true) return;
      recoveryAtLaunch = null; // Held while it is moved.
      await keepRecovery('enEspera');
    }
    // #817, RM-04 § 11: beside the copy, where its project came from. The id is the copy's own.
    let record: RecoverySource | null = null;
    try {
      const { id } = readLilaPreserved(bytes);
      const from = sources.get(id);
      const unreadable = from === undefined ? [] : excludedMeasurements(from);
      record = {
        version: 1,
        project: projectHash(id),
        source: from?.path ?? null,
        ...(from === undefined ? {} : { files: diskState(from.path) }),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      };
    } catch {
      // Not a readable `.lila`: the copy is written as before, with no record.
    }
    // #1271: the first copy after Restore is of another project, so the restored one is not on
    // screen (the canvas refused it, say): that one is moved aside, not written over.
    if (recoveryRestored !== null) {
      if (record?.project === recoveryRestored.project) {
        restoredOpened();
        recoveryRestored = null;
      } else if (!recoveryRestored.moved) await keepRestored(recoveryRestored);
    }
    if (recoveryHeld) return;
    await queueRecovery(() => writeRecoveryCopy(recoveryPath, bytes, record));
  });

  guardedHandle(win, 'lila:takeRecovery', async (): ReturnType<NonNullable<LilaBridge['takeRecovery']>> => {
    if (recoveryOffered !== null) return null;
    if (recoveryAtLaunch === null) {
      if (recoveryHeld) {
        recoveryOffered = {};
        tellRecovery('sinLeer', null);
      }
      return null;
    }
    const offered = recoveryAtLaunch;
    recoveryOffered = offered;
    const cuando = offered.savedAt.toLocaleString(desktopLocale, { dateStyle: 'medium', timeStyle: 'short' });
    // E2E seam (`LILA_E2E_RECOVERY`, see `e2e.ts`): no native dialog.
    const choice = e2e.recovery
      ?? recoveryChoice((await dialog.showMessageBox(win, recoveryDialogOptions(strings(), cuando))).response);
    await e2eLog('recovery', { choice });
    // #1271: `recoveryAtLaunch` stays set, and the copy in its place, until it is known what becomes
    // of it, or an autosave needs the place.
    const unreadable = choice === 'restore' ? unreadableCopy(offered.bytes) : null;
    let restored: Awaited<ReturnType<typeof restoredCopy>> | null = null;
    if (choice === 'restore' && unreadable === null) {
      const record = await readRecoverySource(recoveryPath); // Before the copy can be moved with it.
      offered.restoring = true;
      restored = await restoredCopy(offered.bytes, record).catch(() => null);
    }
    // The window closed meanwhile, or was opened again (`openInClassic`) and offers the copy anew.
    if (recoveryOffered !== offered || win.isDestroyed()) return null;
    const moved = recoveryAtLaunch === null;
    recoveryAtLaunch = null;
    if (restored !== null) {
      // On «Restore» the copy stays on disk until the restored project is saved or discarded.
      // What it lacks is said once it shows it opened.
      recoveryRestored = { project: restored.project, edited: dirty, moved, opened: false, warning: e2e.recovery === undefined ? restored.message : '' };
      return restored.reply;
    }
    if (choice === 'discard') await clearRecovery();
    else if (!moved) await keepRecovery(unreadable ?? 'noAbierta');
    return null;
  });

  guardedHandle(win, 'lila:openRecent', async (_event, dirArg: unknown, fileArg: unknown) => {
    if (typeof dirArg !== 'string' || dirArg.length === 0) {
      throw new Error('E-ARGUMENTO: "dir" debe ser una ruta de texto no vacía.');
    }
    // A diferencia de `readProject`, `dir` viene de `recents` (persistido entre arranques), no de
    // `authorizedFolders` (en memoria, vacío al arrancar) — por eso se re-autoriza aquí en vez de
    // pasar por `requireAuthorizedDir`. Si ya no existe, se quita de recientes y se informa `null`
    // (no es un error: la carpeta pudo borrarse o moverse fuera de la app).
    let real: string;
    try {
      real = await realpath(dirArg);
    } catch {
      sessionState = removeRecent(sessionState, dirArg);
      await persistSessionState();
      refreshMenu();
      return null;
    }
    authorizedFolders.add(real);
    restoredSource = null;
    if (isLilaPath(real)) {
      // El `file` del puente nombra el `.bpmn` a abrir dentro de una CARPETA; un `.lila` no tiene
      // carpeta que recorrer, así que se ignora (`acceptOpenPath` manda el propio nombre del
      // archivo, que no es un `.bpmn` y `requireBpmnName` rechazaría).
      try {
        return await readAndOpen(sources, real, undefined, async ({ document, problems, loose, attachments }) => {
          staging.containerRead(real, document);
          await recordRecent(real, document.name);
          watchOpenProject(win, real, dirArg);
          return { ...document, problems, loose, attachments };
        });
      } catch (error) {
        if (error instanceof ProjectIOError) throw ioError(error);
        throw error;
      }
    }
    const file = requireBpmnName(real, fileArg);
    try {
      return await readAndOpen(sources, real, file, async ({ document, problems, loose, attachments }) => {
        staging.containerRead(real, document);
        await recordRecentIfProject(real, document.name);
        const occupied = await occupiedSlugs(real);
        // A loose `.bpmn` is watched alone: its folder may be `~/Downloads` (LILA-072).
        watchOpenProject(win, loose && file !== undefined ? path.join(real, file) : real, dirArg);
        return { ...document, problems, loose, attachments, occupiedSlugs: occupied };
      });
    } catch (error) {
      if (error instanceof ProjectIOError) throw ioError(error);
      throw openError(error, desktopLocale);
    }
  });

  guardedHandle(win, 'lila:pendingOpenPath', async (): Promise<OpenPathRequest | null> => {
    // Existing handshake: App subscribes before requesting pending paths. The HTML load
    // event is not readiness: the editor now loads dynamically behind the startup screen.
    windowLoaded = true;
    const result = pendingOpen;
    pendingOpen = null; // se consume una vez.
    return result;
  });
}

function registerLilaProtocol(): void {
  protocol.handle('lila', async (request) => {
    let pathname: string;
    try {
      pathname = new URL(request.url).pathname;
    } catch {
      return new Response('No encontrado', { status: 404 });
    }
    if (pathname === '' || pathname === '/') pathname = '/index.html';
    const rel = pathname.replace(/^\/+/, '');

    let filePath: string;
    try {
      filePath = resolveWithin(webRoot, rel);
    } catch (error) {
      if (error instanceof PathEscapeError) return new Response('No encontrado', { status: 404 });
      throw error;
    }

    try {
      const data = await readFile(filePath);
      return new Response(new Uint8Array(data), {
        headers: { 'Content-Type': mimeFor(filePath), 'Content-Security-Policy': CSP },
      });
    } catch {
      return new Response('No encontrado', { status: 404 });
    }
  });
}

// -- Apertura de .bpmn: arranque frío y segunda apertura (OP-14, incremento 2, aceptación de
// OP-12 "arranque frío y segunda apertura") -----------------------------------------------------
/** La ventana principal, para reenviar `lila:open-path` cuando ya está lista; `null` antes de crearla. */
let mainWindow: BrowserWindow | null = null;
/** Ruta `.bpmn` capturada antes de que la ventana pudiera recibirla; `pendingOpenPath()` la consume una vez. */
let pendingOpen: OpenPathRequest | null = null;
/**
 * True only after the renderer requests pending paths, having subscribed to open-path.
 * Neither window creation nor HTML load proves the dynamically loaded editor is ready.
 * Paths received during the startup screen remain pending until that existing handshake.
 */
let windowLoaded = false;

/**
 * Acepta `filePath` como ".bpmn a abrir" si termina en `.bpmn` y existe: autoriza su carpeta
 * contenedora (`realpath`, igual que `chooseFolder`) y, si la ventana ya tiene su página cargada,
 * se lo envía de inmediato (`lila:open-path`); si no, lo deja en `pendingOpen` para que el
 * renderer lo pida con `pendingOpenPath()` al montar. Una ruta que no exista o no sea `.bpmn` se
 * ignora en silencio (no es un error del usuario: puede ser cualquier argumento de línea de
 * comandos que no nos interesa).
 */
async function acceptOpenPath(filePath: string): Promise<void> {
  if (!isBpmnPath(filePath) && !isLilaPath(filePath)) return;
  try {
    await stat(filePath);
  } catch {
    return;
  }
  // Un `.lila` ES el proyecto: lo que se autoriza y se manda al renderer es el archivo, no su
  // carpeta (que puede ser `~/Descargas` entera). Un `.bpmn` sigue autorizando su carpeta, que es
  // donde viven el manifiesto, los escenarios y las corridas.
  const dir = isLilaPath(filePath) ? await realpath(filePath) : await realpath(path.dirname(filePath));
  // `openPathRequest` (issue #378) decide si `file` viaja: solo para un `.bpmn` suelto, nunca
  // para un `.lila` (ver su JSDoc en `openPath.ts` y el de `OpenPathRequest` en `bridge.ts`); y
  // rechaza (lanza `E-ARGUMENTO`) un symlink `algo.lila` que resuelve a una carpeta o a un archivo
  // que no es `.lila` de verdad. Ese rechazo pasa ANTES de `authorizedFolders.add`: una ruta que no
  // es lo que dice ser no autoriza nada, igual que el `.bpmn`/`.lila` inexistente de arriba.
  let request: OpenPathRequest;
  try {
    request = openPathRequest(filePath, dir);
  } catch {
    return;
  }
  authorizedFolders.add(dir);
  if (process.env.LILA_DEBUG === '1') {
    console.log(`[lila] ruta .bpmn aceptada: ${JSON.stringify(request)}`);
  }
  await e2eLog('openPath', request);
  if (windowLoaded && mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('lila:open-path', request);
  } else {
    pendingOpen = request;
  }
}

// `open-file` (macOS) puede llegar antes de `app.whenReady()` (doble clic en un `.bpmn` con la app
// cerrada) — hay que registrar el listener ya, a nivel de módulo, no dentro de `whenReady().then`.
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  void acceptOpenPath(filePath);
});

// Segunda apertura con la app ya corriendo (Windows/Linux: doble clic en un `.bpmn` lanza una
// segunda instancia; también cubre "abrir con..." en macOS tras el primer lanzamiento). Sin el
// lock, cada doble clic abriría una ventana nueva en vez de reusar la existente.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const bpmnArg = findBpmnArg(argv, 1); // `argv` de `second-instance` no incluye el propio ejecutable... salvo que sí (varía por SO); 1 cubre el caso común sin falsos negativos graves si no hay match.
    if (bpmnArg !== null) void acceptOpenPath(bpmnArg);
    // #1099: the way out of a window that hangs, without its menu.
    if (argv.includes(CLASSIC_ARG) && sessionState.ajustes.interfaz === 'estudio' && mainWindow !== null) void openInClassic(mainWindow);
    if (mainWindow !== null) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// -- Cierre con cambios sin guardar (OP-14, issue #74) -----------------------------------------
// `dirty` es el único estado de sesión que main necesita para decidir si intercepta el cierre;
// el resto (guardar de verdad) vive en el renderer, vía el callback que registra
// `onSaveRequested`/`lila:close-requested`.
let dirty = false;
/** `true` tras decidir que la app debe cerrar de verdad: evita volver a interceptar el segundo intento. */
let allowQuit = false;

function setDirty(value: boolean): void {
  dirty = value;
  if (value) restoredOpened();
  if (value) return;
  // #1271: this may be the window refusing a copy that was moved aside, with an error. The autosave
  // in its place is of other work, still on screen, so it stays until the next save or autosave.
  if (recoveryRestored?.moved === true && !recoveryRestored.opened) recoveryRestored = null;
  else void clearRecovery();
}

/** Cuánto se espera la respuesta del renderer a `lila:close-requested` antes de dar por fallido el guardado. */
const CLOSE_SAVE_TIMEOUT_MS = 30_000;

/**
 * Pide al renderer que guarde (`lila:close-requested`) y espera su respuesta
 * (`lila:close-response`, `{ saved: SaveOutcome }`) hasta `CLOSE_SAVE_TIMEOUT_MS`. Sin respuesta a
 * tiempo se trata como fallo (`saved: "failed"`), igual que pide el ticket.
 */
function requestRendererSave(win: BrowserWindow): Promise<SaveOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (saved: SaveOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipcMain.removeListener('lila:close-response', onResponse);
      resolve(saved);
    };
    const onResponse = (event: IpcMainEvent, payload: unknown): void => {
      if (!isMainFrameOf(win, event.senderFrame)) return;
      const saved = readSaveOutcome(payload);
      finish(saved);
    };
    const timer = setTimeout(() => finish('failed'), CLOSE_SAVE_TIMEOUT_MS);
    ipcMain.on('lila:close-response', onResponse);
    win.webContents.send('lila:close-requested');
  });
}

/**
 * Diálogo nativo Guardar/Descartar/Cancelar y, según la elección, pide guardar al renderer.
 * Devuelve `true` si la ventana debe cerrar (`decideClose`, `closeGuard.ts`).
 */
async function confirmClose(win: BrowserWindow): Promise<boolean> {
  let choice: CloseChoice;
  if (e2e.close !== undefined) {
    // Seam E2E (`LILA_E2E_CLOSE`, ver `e2e.ts`): sin diálogo nativo.
    choice = e2e.close;
  } else {
    const result = await dialog.showMessageBox(win, closeDialogOptions(strings()));
    choice = result.response === 0 ? 'save' : result.response === 1 ? 'discard' : 'cancel';
  }

  let saved: SaveOutcome | null = null;
  if (choice === 'save') {
    saved = await requestRendererSave(win);
  }

  const decision = decideClose(true, choice, saved);
  await e2eLog('closeRequested', { choice, saved, decision });
  if (decision === 'close') {
    dirty = false;
    await clearRecovery();
    await recoveryTold; // Where a copy was kept is read before the window goes.
    return true;
  }
  const notice = saved === null ? null : saveOutcomeDialogOptions(saved, strings());
  if (notice !== null && e2e.close === undefined) {
    await dialog.showMessageBox(win, notice);
  }
  return false;
}

function attachCloseGuard(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (!dirty) return; // sin cambios: cierra normalmente.
    event.preventDefault();
    void confirmClose(win).then((shouldClose) => {
      if (shouldClose) win.close(); // `dirty` ya es `false`: esta vez pasa de largo.
    });
  });

  // Cmd+Q / "Salir" en macOS: `before-quit` se dispara antes de cerrar cualquier ventana, así que
  // sin este handler el diálogo de `win.on('close')` de arriba nunca llegaría a mostrarse.
  app.on('before-quit', (event) => {
    if (allowQuit || !dirty) return;
    event.preventDefault();
    void confirmClose(win).then((shouldClose) => {
      if (shouldClose) {
        allowQuit = true;
        app.quit();
      }
    });
  });
}

/**
 * Window background before anything paints (#421): Lila Dark or Lila Light by
 * `nativeTheme.shouldUseDarkColors`, instead of the fixed Eva-01 grey it always was — so there is
 * no dark→light flash on a light system. Same hex values as `startup.css` (`theme/themes/
 * lila-{dark,light}.json` → `bg.base`), which is the screen showing while this sits behind it.
 * ponytail: reads the SYSTEM scheme, not the theme the user SAVED in Settings — if they saved a
 * dark theme on a light system (or vice versa), this window still flashes from the OS scheme to
 * theirs; ceiling: read `Ajustes.tema` from `estado.json` (`sessionState.ts`) before creating the
 * window, which this file does not do today for any appearance setting.
 */
function fondoVentana(): string {
  return nativeTheme.shouldUseDarkColors ? '#1C0F2E' : '#FAF8EE';
}

function createWindow(show: boolean, bounds: WindowBounds | null): BrowserWindow {
  const icon = path.join(app.getAppPath(), 'resources', 'icons', 'icon.png');
  const win = new BrowserWindow({
    ...(bounds ?? DEFAULT_WINDOW_SIZE),
    show,
    backgroundColor: fondoVentana(),
    icon,
    webPreferences: {
      // `.cjs`: un preload sandboxeado no admite ESM (ni con `.mjs` — el `import` revienta con
      // "Cannot use import statement outside a module", verificado en el smoke de este
      // ticket); `preload.cts` (ver `src/preload.cts`, NodeNext) compila a CommonJS de verdad.
      preload: path.join(app.getAppPath(), 'dist', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  // Bloquea `window.open`/enlaces `target=_blank`; los http(s) se abren en el navegador del
  // sistema en vez de crear una `BrowserWindow` sin las mismas protecciones. The exceptions are
  // the detached scenario and Results windows (design 2c, #395): each an empty `about:blank` of the
  // app's own origin that the renderer fills with a React portal, so it needs no preload and gets
  // none. Size and position come from the features string of `window.open`. The About window
  // (#408) takes the same path but is a fixed card: its size is pinned here and it cannot be
  // resized, minimised or maximised.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (permiteVentanaHija(url, frameName)) {
      const acerca = frameName === 'lila-acerca';
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          useContentSize: true,
          minWidth: 420,
          minHeight: 360,
          backgroundColor: fondoVentana(),
          autoHideMenuBar: true,
          icon,
          // Pinned (QA of #391): Electron merges the renderer's features string under these, so
          // anything left unset — `alwaysOnTop`, `closable=no`, `opacity`… — would be the
          // renderer's to choose. Only position and size come from the features string.
          alwaysOnTop: false,
          closable: true,
          movable: true,
          ...(acerca ? { width: 440, height: 600 } : {}),
          resizable: !acerca,
          minimizable: !acerca,
          maximizable: !acerca,
          focusable: true,
          frame: true,
          transparent: false,
          opacity: 1,
          skipTaskbar: false,
          fullscreen: false,
          fullscreenable: false,
          kiosk: false,
          show: true,
          modal: false,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        },
      };
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  // The child opens nothing and navigates nowhere; a saved position on a monitor that is gone is
  // recentred, like the main window's. It closes with the main window so `window-all-closed` quits.
  const hijas = new Set<BrowserWindow>();
  win.webContents.on('did-create-window', (hija) => {
    hija.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    hija.webContents.on('will-navigate', (event) => event.preventDefault());
    hija.webContents.on('before-input-event', (event, input) => {
      const tecla = teclaDeVentanaHija(input, process.platform);
      if (tecla === null) return;
      event.preventDefault();
      if (tecla === 'cerrar') hija.close();
      else app.quit(); // Goes through `before-quit`, so unsaved changes still ask first.
    });
    if (!fitsAnyDisplay(hija.getBounds(), screen.getAllDisplays().map((d) => d.bounds))) hija.center();
    hijas.add(hija);
    hija.on('closed', () => hijas.delete(hija));
  });

  // Cualquier navegación (barra de direcciones no existe, pero sí `<a href>`/redirects/JS) que no
  // sea la propia app o el dev server declarado se bloquea (OP-14, issue #71, punto 3). Los
  // enlaces http(s) legítimos ya se abren fuera vía `setWindowOpenHandler`; esto cierra el resto.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedSender(url, process.env.LILA_DEV_URL)) event.preventDefault();
  });

  // Guardar bounds al mover/redimensionar (debounce simple) y al cerrar (sin debounce: puede ser
  // lo último que se ejecute antes de que el proceso termine). The close write is queued
  // synchronously here and `will-quit` waits for it to land (#565).
  win.on('move', () => scheduleSaveBounds(win));
  win.on('resize', () => scheduleSaveBounds(win));
  win.on('close', () => {
    if (boundsSaveTimer !== null) clearTimeout(boundsSaveTimer);
    void saveBounds(win).catch(() => {}); // Losing the bounds is acceptable; crashing on quit is not.
  });
  // Reload starts a new renderer subscription lifecycle; only pendingOpenPath marks ready.
  win.webContents.on('did-start-loading', () => {
    if (mainWindow === win) windowLoaded = false;
  });
  win.on('closed', () => {
    for (const hija of hijas) if (!hija.isDestroyed()) hija.close();
    if (mainWindow === win) {
      mainWindow = null;
      windowLoaded = false;
    }
  });

  return win;
}

interface SmokeChecks {
  lienzo: boolean;
  tema: boolean;
  fuente: boolean;
  puente: boolean;
  branding: boolean;
  inicioListo: boolean;
}

async function runSmoke(win: BrowserWindow, loadPromise: Promise<void>): Promise<void> {
  const consoleErrors: string[] = [];
  let loadFailure: { errorCode: number; errorDescription: string } | null = null;

  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') consoleErrors.push(event.message);
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    loadFailure = { errorCode, errorDescription };
  });

  try {
    await loadPromise;
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: String(error) }));
    app.exit(1);
    return;
  }

  // bpmn-js monta el lienzo después de resolver el tema por fetch; hasta 3 s de margen.
  await new Promise((resolve) => setTimeout(resolve, 3000));

  const checks = (await win.webContents.executeJavaScript(`(() => ({
    lienzo: !!document.querySelector('.djs-container'),
    tema: document.documentElement.style.getPropertyValue('--bg-base') !== '',
    fuente: document.fonts.check('12px bpmn'),
    puente: typeof window.lila === 'object' && window.lila !== null && window.lila.platform === 'desktop',
    branding: !!document.querySelector('.identidad img.logo')?.naturalWidth,
    inicioListo: !document.getElementById('startup') && !document.getElementById('root')?.inert,
  }))()`)) as SmokeChecks;

  const smokeDir = process.env.LILA_SMOKE_DIR ?? path.join(app.getPath('temp'), 'lila-smoke');
  await mkdir(smokeDir, { recursive: true });
  const image = await win.webContents.capturePage();
  await writeFile(path.join(smokeDir, 'captura.png'), image.toPNG());

  const ok =
    checks.lienzo &&
    checks.tema &&
    checks.fuente &&
    checks.puente &&
    checks.branding &&
    checks.inicioListo &&
    consoleErrors.length === 0 &&
    loadFailure === null;

  console.log(JSON.stringify({ ...checks, consoleErrors, loadFailure, ok }));
  app.exit(ok ? 0 : 1);
}

/**
 * Update notice (#487): asks GitHub once per launch and, if a newer release is out, offers to open
 * its page. Silent on any failure — offline, rate-limited or a malformed reply is not the user's
 * problem. Only the packaged app runs it; smoke, E2E and `npm run dev` never touch the network.
 */
async function checkForUpdate(win: BrowserWindow): Promise<void> {
  try {
    const res = await fetch(RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return;
    const release = pickUpdate(await res.json(), app.getVersion());
    if (release === null) return;
    const { response } = await dialog.showMessageBox(win, updateDialogOptions(strings(), release, app.getVersion()));
    if (response === 0) await shell.openExternal(release.url);
  } catch {
    // Sin red o respuesta rara: no hay aviso.
  }
}

app.whenReady().then(async () => {
  registerLilaProtocol();

  sessionState = await readSessionState(sessionStatePath);
  await loadRecovery();
  // #938: nothing staged outlives its session, but for what the recovery copy needs. Not from a
  // second instance, which is quitting and shares the folder with the running one.
  if (gotSingleInstanceLock) await Promise.all([staging.sweep(), openedFolders.clean()]);
  // The shell's language (LILA-213), before the menu is built: the persisted preference wins and,
  // when it says `auto` (or there is none), the system language decides. `app.getLocale()` can
  // only be read with the app ready, which is exactly where we are.
  desktopLocale = resolveLocaleFromSettings();
  // #1099: stored before the window exists, so the renderer only ever reads `clasica`.
  if (gotSingleInstanceLock && process.argv.includes(CLASSIC_ARG) && sessionState.ajustes.interfaz === 'estudio') await storeClassic();
  // Restaurar bounds guardados solo si caben en alguna pantalla conectada ahora mismo — un
  // portátil que se desconectó de un monitor externo, por ejemplo, no debe abrir la ventana fuera
  // de la pantalla visible.
  const savedBounds = sessionState.window;
  const bounds =
    savedBounds !== null && fitsAnyDisplay(savedBounds, screen.getAllDisplays().map((d) => d.bounds))
      ? savedBounds
      : null;

  const isSmoke = process.env.LILA_SMOKE === '1';
  const win = createWindow(!isSmoke, bounds);
  mainWindow = win;
  registerIpcHandlers(win);
  refreshMenu();
  if (!isSmoke) attachCloseGuard(win);

  // `.bpmn` como argumento de línea de comandos (Windows/Linux): sin empaquetar, `argv[0]` es el
  // binario de Electron y `argv[1]` la carpeta de la app (`electron apps/desktop [...]`);
  // empaquetada, `argv[0]` ya es el ejecutable de Lila Modeler.
  const bpmnArg = findBpmnArg(process.argv, app.isPackaged ? 1 : 2);
  if (bpmnArg !== null) await acceptOpenPath(bpmnArg);

  const devUrl = process.env.LILA_DEV_URL;
  const loadPromise = devUrl ? win.loadURL(devUrl) : win.loadURL('lila://app/index.html');

  if (isSmoke) {
    await runSmoke(win, loadPromise);
    return;
  }

  await loadPromise;
  if (app.isPackaged && process.env.LILA_E2E_LOG === undefined) void checkForUpdate(win);
});

// Esta beta tiene una sola ventana de proyecto (la del escenario desacoplado se cierra con ella):
// cerrar termina la sesión también en macOS.
// Las guardias de dirty ya se resolvieron antes de window-all-closed; al volver a
// abrir desde Finder se crea una sesión nueva con sus handlers IPC propios.
app.on('window-all-closed', () => {
  app.quit();
});

// The last session-state write (the window bounds at `close`) is still in flight when the app
// quits; without waiting for it, the process dies between creating `estado.json.tmp-*` and
// renaming it, leaving an empty temporary behind and the old bounds in place (#565).
app.on('will-quit', (event) => {
  if (sessionFlushed) return;
  event.preventDefault();
  // Bounded: a write that never settles (a stalled network profile) must not keep a windowless
  // process alive; whatever temporary it leaves is swept at the next launch.
  const limit = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  // The recovery queue first: the copy that protects a staging folder may be about to be deleted.
  // Here and not before: until every window is closed, the user can still cancel the quit.
  const staged = gotSingleInstanceLock
    ? Promise.all([recoveryQueue.then(() => staging.sweep()), stopAttachments().then(() => openedFolders.close())])
    : undefined;
  void Promise.race([Promise.all([sessionWriter.idle(), staged]), limit]).then(() => {
    sessionFlushed = true;
    app.quit();
  });
});
