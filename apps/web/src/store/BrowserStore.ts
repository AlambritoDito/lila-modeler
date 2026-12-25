/**
 * `ProjectStore` de la demo online (LILA-058, ADR-023, ADR-018): abrir es un selector de
 * archivo nativo y guardar es una descarga. In Chrome and Edge (ADR-031) the File System Access
 * API upgrades both: Open keeps the file's handle and Save writes back to it (#573), and the
 * installed PWA opens a double-clicked `.lila` through `openHandle` (#572). Es la modalidad que arranca `main.tsx`;
 * `DesktopStore` (LILA-071) y `RemoteStore` (LILA-086) sustituyen esto sin que el resto de la
 * SPA lo note.
 *
 * Since LILA-067 the session also survives a reload: the processes, scenarios and runs this
 * store holds are mirrored into `localStorage` under `lila.project.v1`. That is what turns the
 * public GitHub Pages demo from a scratchpad that forgets everything on F5 into something you
 * can leave open in a tab. It is a mirror, not a database: the file dialog and the downloads
 * are still how work enters and leaves the browser, and the mirror is best effort — if storage
 * is unavailable, corrupt or full, the store keeps working in memory and only warns on the
 * console.
 */
import type { ImportedBpmn } from '../../../desktop/src/bridge.js';
import type { RunResult } from '@lila-modeler/engine';
import { decodeBpmnBytes, type DecodedBpmn } from '@lila-modeler/engine/bpmn';
import type { Scenario } from '@lila-modeler/engine/schema';
import { strings } from '../i18n';
import type { Faltantes } from '../project';
import { aceptarFaltantes, assertReadableSize, avisoRecuperacion, cargarConservadas, conservadasDe, conservadasListas, conservarEscrito, danadasDe, encodeProject, fijarConservadas, fotoConservadas, olvidarConservadas, readLila, readProject, sinAvisoRecuperacion } from '../project';
import type { ProcessData, ProcessSummary, ProjectSessionStore, ProjectDocument } from './ProjectStore';
import { storageKey } from '../channel';
import { byteOrder, createKeptStore, projectHash } from './keptStore';
import type { KeptStore } from './keptStore';
import {
  AttachmentError, ATTACHMENT_TYPES, attachmentExtension, attachmentName, attachmentOf, attachmentPath, checkNewAttachment, isAttachmentEntry,
  PREVIEW_BYTES, PREVIEWABLE, referredEntries, safeExportName, sha256Hex, verifyAttachment, versionFileReader,
  type AttachmentEntry, type AttachmentRef, type LilaPreserved,
} from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import { attachmentNames } from '../avisoAdjuntos';
import { keptBytes, settleSave } from './attachments';

/**
 * The version lives in the key, not inside the value: a future format change picks a new key
 * (`lila.project.v2`) and the old one is left alone. Same `lila.` prefix as the settings
 * (`lila.tema`, `lila.densidad`, `lila.temas`, `lila.idioma`). The beta build on Pages keeps its
 * own copy under its base path (`channel.ts`, #704), so it never overwrites or recovers the
 * stable app's session.
 */
const CLAVE = storageKey('project.v1');

/**
 * #818: the names of what the project in the mirror (`project.v1`) kept, written with the mirror
 * whether or not IndexedDB took the bytes — `{ project: <sha256 of id>, entries: [names], objects:
 * <count>, token }`, no bytes — so after a reload the app can tell what the byte store is missing
 * (#819). `token` is new on every write and goes into the store's `meta` record in the same
 * transaction as the bytes: a store whose token differs holds another write's bytes (QA M3).
 */
const REGISTRO = storageKey('kept.v1');

/** What `kept.v1` holds. */
interface Registro { readonly project: string; readonly entries: readonly string[]; readonly objects: number; readonly token: string }

/** `kept.v1`, or `null` when there is none or it is not one. */
function leerRegistro(): Registro | null {
  try {
    const crudo = almacen()?.getItem(REGISTRO);
    if (crudo === null || crudo === undefined) return null;
    const valor: unknown = JSON.parse(crudo);
    if (esObjeto(valor) && typeof valor.project === 'string' && Array.isArray(valor.entries) && valor.entries.every((n) => typeof n === 'string') && typeof valor.objects === 'number') {
      // Without a token, no store contents can match it: everything it names counts as missing.
      return { project: valor.project, entries: valor.entries as string[], objects: valor.objects, token: typeof valor.token === 'string' ? valor.token : '' };
    }
  } catch {
    // Unreadable: as if there were none.
  }
  return null;
}

/** How long a save after a reload waits for IndexedDB before it goes on without the kept entries. */
const ESPERA_CARGA_MS = 2000;

/** The project container written by «Save project» (ADR-027, `docs/PROJECT_FORMAT.md`). */
const LILA_EXT = '.lila';
const LILA_MIME = 'application/vnd.lila-modeler+zip';

/** What is mirrored: the three collections this store owns, as plain JSON. */
interface SesionGuardada {
  readonly project?: ProjectDocument;
  readonly processes: Record<string, ProcessData>;
  readonly scenarios: Record<string, Record<string, Scenario>>;
  readonly runs: Record<string, Record<string, RunResult>>;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/** An object whose every value is itself an object: the shape of the nested maps. */
function deObjetos(valor: unknown): valor is Record<string, Record<string, unknown>> {
  return esObjeto(valor) && Object.values(valor).every(esObjeto);
}

/**
 * Structural check only, and deliberately shallow: a `Scenario` may be a draft that does not
 * validate yet (the same rule `readProject` follows for the scenarios of a project) and a
 * `RunResult` is too big to re-validate on every boot. Anything that is not "an object of
 * objects" counts as corrupt and sends the store back to the seed.
 */
function esSesion(valor: unknown): valor is SesionGuardada {
  return esObjeto(valor)
    && esObjeto(valor.processes)
    && Object.values(valor.processes).every((p) => esObjeto(p) && typeof p.xml === 'string' && typeof p.name === 'string')
    && deObjetos(valor.scenarios) && Object.values(valor.scenarios).every(deObjetos)
    && deObjetos(valor.runs) && Object.values(valor.runs).every(deObjetos);
}

/**
 * `localStorage` is not always reachable: it does not exist outside a DOM environment and it
 * *throws* on access when the browser is set to block site data, so even reading the property
 * needs the guard.
 */
function almacen(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The mirrored session, or `null` if there is none, it cannot be read, or it is corrupt. */
function leerSesion(): SesionGuardada | null {
  const storage = almacen();
  if (storage === null) return null;
  let crudo: string | null;
  try {
    crudo = storage.getItem(CLAVE);
  } catch {
    return null;
  }
  if (crudo === null) return null;
  try {
    const valor: unknown = JSON.parse(crudo);
    if (!esSesion(valor)) throw new Error('forma inesperada');
    if (valor.project !== undefined) readProject(valor.project);
    return valor;
  } catch (error) {
    // Corrupt content is not something to show anyone: the demo starts from the seed as if this
    // were a first visit. The key is dropped so the next write starts clean — otherwise the same
    // warning comes back on every reload until something manages to overwrite the bad value.
    console.warn(`[lila] ${CLAVE} ignorado (contenido no válido); se arranca con la semilla`, error);
    try {
      storage.removeItem(CLAVE);
    } catch {
      // Nothing left to try: the session just stays in memory.
    }
    return null;
  }
}

/**
 * Crea, dispara y limpia un `<input type=file>` invisible; resuelve con el archivo elegido, o
 * con `null` si el diálogo se cerró sin elegir nada.
 *
 * Cerrar el diálogo nativo **no** dispara `change`: dispara `cancel`. Sin escucharlo, la
 * promesa no se resolvía nunca y el `<input>` se quedaba en el `<body>` para siempre — un
 * huérfano por cada vez que alguien pulsa «Importar BPMN…» y se arrepiente.
 */
function elegirArchivo(accept = '.bpmn,.xml'): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    const terminar = (file: File | null): void => {
      input.remove();
      resolve(file);
    };
    // `change` sin archivo no lo produce ningún navegador actual, pero cuesta cero cubrirlo.
    input.addEventListener('change', () => terminar(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => terminar(null), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * The File System Access API (#573, ADR-031), only in Chromium: Chrome and Edge, and the PWA
 * installed from them. Declared here because TypeScript's DOM lib has the handle but not the
 * pickers. Everything is optional — the API is looked up on every call, never assumed — so Safari,
 * Firefox and an older Chromium keep the `<input type=file>` and the download.
 */
interface EscrituraArchivo {
  write(datos: BlobPart): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}
/** What the store needs from a `FileSystemFileHandle`. */
export interface ManejadorArchivo {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable?(): Promise<EscrituraArchivo>;
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
}
interface TipoSelector { description: string; accept: Record<string, string[]> }
interface ConSelectores {
  showOpenFilePicker?(options: { types: TipoSelector[]; multiple?: boolean }): Promise<ManejadorArchivo[]>;
  showSaveFilePicker?(options: { suggestedName: string; types: TipoSelector[] }): Promise<ManejadorArchivo>;
}
const selectores = (): ConSelectores => globalThis as ConSelectores;
/** In the UI language at the moment the dialog opens. */
const tipoLila = (): TipoSelector => ({ description: strings().almacen.tipoLila, accept: { [LILA_MIME]: [LILA_EXT] } });
/** Earlier saves from the demo are `.lila.json` (see `openProject`). */
const tipoLilaJson = (): TipoSelector => ({ description: strings().almacen.tipoLilaJson, accept: { 'application/json': ['.json'] } });

/** The user closed the picker: a cancel, not an error. */
const esCancelacion = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';
/**
 * The picker exists but refuses to open here — no user activation left (`SecurityError`), a
 * cross-origin frame or a policy (`NotAllowedError`).
 */
const esRechazo = (error: unknown): boolean => error instanceof DOMException && (error.name === 'SecurityError' || error.name === 'NotAllowedError');
/** No user activation left: no picker and no `<input type=file>` will open until the next click. */
const sinActivacion = (error: unknown): boolean => error instanceof DOMException && error.name === 'SecurityError';
/** The remembered file is gone (moved, deleted) or no longer writable: ask where instead. */
const archivoPerdido = (error: unknown): boolean => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'NotAllowedError');

/** The file's modification time, or `null` when it cannot be read (gone, no permission). */
async function modificado(handle: ManejadorArchivo): Promise<number | null> {
  try { return (await handle.getFile()).lastModified; } catch { return null; }
}

/** Write access to `handle`, asking for it if needed (a launched file starts read-only). */
async function puedeEscribir(handle: ManejadorArchivo): Promise<boolean> {
  if (handle.createWritable === undefined) return false;
  try {
    if (handle.queryPermission === undefined) return true;
    if (await handle.queryPermission({ mode: 'readwrite' }) === 'granted') return true;
    return await handle.requestPermission?.({ mode: 'readwrite' }) === 'granted';
  } catch {
    return false;
  }
}

/** A chosen `.bpmn` as text (#726), without the byte-order mark, as `file.text()` gave it. */
async function leerBpmn(file: File): Promise<DecodedBpmn> {
  const { xml, encoding } = decodeBpmnBytes(new Uint8Array(await file.arrayBuffer()));
  return { xml: xml.replace(/^\uFEFF/, ''), ...(encoding === undefined ? {} : { encoding }) };
}

/** Reads a chosen `.lila` (ZIP) or `.lila.json`; the name decides which (see `openProject`). */
async function leerProyecto(file: File): Promise<ProjectDocument> {
  if (file.name.toLowerCase().endsWith(LILA_EXT)) {
    assertReadableSize(file);
    return readLila(new Uint8Array(await file.arrayBuffer()));
  }
  return readProject(JSON.parse(await file.text()) as unknown);
}

/** Descarga `datos` como `nombre`: el mismo Blob + `<a download>` que ya usaba `main.tsx`. */
function descargar(datos: BlobPart, nombre: string, tipo: string): void {
  const url = URL.createObjectURL(new Blob([datos], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Where Save writes back (#573). `modificado` is the file's `lastModified` when this window last
 * read or wrote it (`null`: unknown, not checked): if it changed since — another window of the
 * app, or another program, saved it — Save refuses instead of overwriting that work.
 */
interface Destino {
  readonly handle: ManejadorArchivo;
  readonly projectId: string;
  readonly modificado: number | null;
  /** The entries a document of that file refers to: what a save in place may remove (RM-04 § 4.3). */
  readonly base: (entry: string) => boolean;
}

/** What `escribir` did: `rechazado` is a picker the browser refused (no user activation, policy). */
type Escritura = 'escrito' | 'cancelado' | 'sin-api' | 'rechazado';

/** Whether a document of `doc` refers to an entry; it keeps the names it needs, nothing of `doc`. */
const lineaBase = (doc: ProjectDocument): Destino['base'] => referredEntries((doc.catalog ?? []).filter((o) => o.type === 'document'));

/** The attachments of `doc`, by `clave`. */
const adjuntosDe = (doc: ProjectDocument): Map<string, AttachmentRef> =>
  new Map((doc.catalog ?? []).flatMap((object) => {
    const ref = attachmentOf(object);
    return ref === null ? [] : [[clave(object.id, ref.sha256), ref]];
  }));
const clave = (id: string, sha256: string): string => `${sha256} ${id}`;

/**
 * The session byte store of the open project (RM-04 § 5, #940), in memory only: a reload loses what
 * was never saved. With `conservadas` (`project.ts`), which holds what its file keeps, it has every
 * entry read or staged until another project is open. By entry name or by hash in a `Map`: a
 * document may be called `constructor`.
 */
interface Sesion {
  readonly id: string;
  /** The bytes staged here, and those a save took out of the file: undoing the removal needs them (§ 4.3). */
  readonly bytes: Map<string, Uint8Array>;
  /** The attachments of the document as last read or saved, and those only this session knew (§ 5.2's order). */
  guardados: ReadonlyMap<string, AttachmentRef>;
  readonly otros: Map<string, AttachmentRef>;
  /** The `limits` of the document as last read or saved. */
  limites: ProjectDocument['limits'];
  /** The kept entries the user was already told a reload will not bring back. */
  readonly avisadas: Set<string>;
}
const sesionNueva = (id: string, doc?: ProjectDocument): Sesion =>
  ({ id, bytes: new Map(), guardados: doc === undefined ? new Map() : adjuntosDe(doc), otros: new Map(), limites: doc?.limits, avisadas: new Set() });

/** The restored project and the `kept.v1` that names what it kept. */
interface Restaurado { readonly id: string; readonly registro: Registro }

/** The project left by the last open, until the next one is really in use: `undoOpen` goes back to it. */
interface Previa {
  readonly sesion: Sesion | null;
  readonly destino: Destino | null;
  readonly restaurado: Restaurado | null;
  readonly reponer: () => void;
}

export class BrowserStore implements ProjectSessionStore {
  private project: ProjectDocument | undefined;
  private readonly procesos: Map<string, ProcessData>;
  private readonly escenarios = new Map<string, Map<string, Scenario>>();
  /** Results of `putRun`, by process and scenario; part of the mirrored session. */
  private readonly corridas = new Map<string, Map<string, RunResult>>();
  /** One warning per store when writing fails: enough to debug, not enough to flood. */
  private avisoEscritura = false;
  /**
   * #573: the `.lila` Save writes back to, and the project it holds. Only with the File System
   * Access API; kept in memory only, so after a reload the first Save asks where again. A Save of
   * a different project (New, a gallery example, an import) never reuses it.
   */
  private destino: Destino | null = null;
  private sesion: Sesion | null = null;
  private previa: Previa | null = null;
  /** Whether the byte store took what the last save gave it (`recoveryNotice`). */
  private espejo: Promise<boolean> = Promise.resolve(true);
  /** #818: writes to the byte store run one after another in `cola`, in the background. */
  private cola: Promise<void> = Promise.resolve();
  /**
   * #818: the restored project and the `kept.v1` that names it, until its kept entries are read
   * back — on its first Save or when #819 asks (`missingKeptEntries`), never in the constructor,
   * so the phone viewer, which builds this store too, never opens the database.
   */
  private restaurado: Restaurado | null = null;
  /** This tab wrote the byte store: a later project with nothing kept clears it. */
  private escrito = false;

  /**
   * `semilla`: procesos ya cargados al arrancar (en `main.tsx`, `examples/pedido`).
   *
   * The seed is laid down first and what was mirrored in `localStorage` is written on top, so a
   * stored session wins for the ids it covers while the seed still answers for the ones it does
   * not. Booting the other way round — replacing the seed with the stored value — would leave a
   * visitor whose first action was saving a scenario with no example process to open.
   */
  constructor(semilla: ReadonlyMap<string, ProcessData> = new Map(), private readonly kept: KeptStore = createKeptStore()) {
    this.procesos = new Map(semilla);
    const sesion = leerSesion();
    this.project = sesion?.project;
    if (sesion === null) return;
    // #818: the kept entries of the restored project come back from IndexedDB before its first
    // save, and only when `kept.v1` says it kept something: otherwise the database is not even
    // opened (QA N1).
    if (this.project !== undefined) {
      this.sesion = sesionNueva(this.project.id, this.project);
      const registro = leerRegistro();
      if (registro !== null) this.restaurado = { id: this.project.id, registro };
    }
    for (const [id, datos] of Object.entries(sesion.processes)) this.procesos.set(id, datos);
    for (const [proceso, escenarios] of Object.entries(sesion.scenarios)) {
      this.escenarios.set(proceso, new Map(Object.entries(escenarios)));
    }
    for (const [proceso, corridas] of Object.entries(sesion.runs)) {
      this.corridas.set(proceso, new Map(Object.entries(corridas)));
    }
  }

  /**
   * Mirrors the whole session after every change. Writing it whole instead of by key keeps the
   * stored value consistent with memory at all times, and it is cheap next to the simulation
   * that produced the change.
   *
   * A failed write is never an error the user has to deal with: the usual cause is
   * `QuotaExceededError` — a handful of replications of a real model is megabytes of
   * `RunResult` and the quota is around five — and losing the mirror only costs the reload,
   * not the work in the tab.
   */
  private guardar(): boolean {
    const storage = almacen();
    if (storage === null) return false;
    const sesion: SesionGuardada = {
      ...(this.project ? { project: this.project } : {}),
      processes: Object.fromEntries(this.procesos),
      scenarios: Object.fromEntries([...this.escenarios].map(([id, s]) => [id, Object.fromEntries(s)])),
      runs: Object.fromEntries([...this.corridas].map(([id, r]) => [id, Object.fromEntries(r)])),
    };
    try {
      storage.setItem(CLAVE, JSON.stringify(sesion));
      return true;
    } catch (error) {
      if (!this.avisoEscritura) {
        this.avisoEscritura = true;
        console.warn(`[lila] no se pudo guardar ${CLAVE}; la sesión sigue solo en memoria`, error);
      }
      return false;
    }
  }

  /** Restore the last explicitly saved project, including scenarios, revisions and runs. */
  restoreSession(): ProjectDocument | null {
    return this.project ? structuredClone(this.project) : null;
  }

  /** #591: the file's text and name; nothing is kept or downloaded until the user saves. */
  async importBpmn(): Promise<ImportedBpmn | null> {
    const archivo = await elegirArchivo();
    return archivo === null ? null : { ...(await leerBpmn(archivo)), name: archivo.name };
  }

  /**
   * New: with the File System Access API it asks where to save the new project. When the browser
   * refuses the dialog (no user activation left, e.g. after «Save and continue» used it) the
   * project opens unsaved instead of downloading a blank file; its first Save asks where.
   */
  async createProject(document: ProjectDocument): Promise<ProjectDocument | null> {
    return this.guardarProyecto(document, false, true);
  }

  /**
   * `.lila` (ADR-027) is what this store writes now; `.lila.json` is still accepted because it is
   * what every project saved from the public demo before this change looks like, and the demo has
   * no migration step to run — the file is on the visitor's disk, not in a database. Which reader
   * to use is decided by the name, not by sniffing the bytes: a `.lila` is a ZIP and a `.lila.json`
   * is JSON, and a file whose extension lies about that is a file worth refusing.
   */
  async openProject(): Promise<ProjectDocument | null> {
    const { showOpenFilePicker } = selectores();
    if (showOpenFilePicker !== undefined) {
      let elegidos: ManejadorArchivo[] | null = null;
      try {
        elegidos = await showOpenFilePicker.call(globalThis, { types: [tipoLila(), tipoLilaJson()] });
      } catch (error) {
        if (esCancelacion(error)) return null;
        // No user activation left (the save dialog of «Save and continue» just used it): the
        // file input needs one too and would never answer, holding the I/O lock for good. The
        // user clicks Open again.
        if (sinActivacion(error)) return null;
        if (!esRechazo(error)) throw error;
      }
      if (elegidos !== null) return elegidos[0] === undefined ? null : this.openHandle(elegidos[0]);
    }
    const file = await elegirArchivo('.lila,.lila.json,.json');
    return file === null ? null : this.abrir(file, null);
  }

  /**
   * #572: a file handed over by the installed PWA's `launchQueue` (a `.lila` double-clicked in the
   * system), or the one `showOpenFilePicker` returned. A `.lila` is remembered so Save rewrites it
   * (#573); a `.lila.json` is not — Save turns it into a `.lila`, which is a new file.
   */
  async openHandle(handle: ManejadorArchivo): Promise<ProjectDocument> {
    return this.abrir(await handle.getFile(), handle.name.toLowerCase().endsWith(LILA_EXT) && handle.createWritable !== undefined ? handle : null);
  }

  /** Reads `file`; until it is read, and if it cannot be, everything stays with the project on screen. */
  private async abrir(file: File, handle: ManejadorArchivo | null): Promise<ProjectDocument> {
    // The same project may be read over the one on screen: what is being read back for it goes first.
    if (this.sesion !== null) await conservadasListas(this.sesion.id);
    const previa = this.dejar();
    const doc = await leerProyecto(file);
    this.entrar(sesionNueva(doc.id, doc), previa);
    this.destino = handle === null ? null : { handle, projectId: doc.id, modificado: file.lastModified, base: lineaBase(doc) };
    return this.abierto(doc);
  }

  /** The project on screen, as `undoOpen` needs it. */
  private dejar(): Previa {
    return { sesion: this.sesion, destino: this.destino, restaurado: this.restaurado, reponer: this.sesion === null ? () => undefined : fotoConservadas(this.sesion.id) };
  }

  /** `sesion` is the open project now; the one before `previa` can no longer come back. */
  private entrar(sesion: Sesion | null, previa: Previa | null): void {
    const ids = [this.sesion?.id, this.previa?.sesion?.id];
    this.sesion = sesion;
    this.previa = previa;
    for (const id of ids) if (id !== undefined && id !== sesion?.id && id !== previa?.sesion?.id) olvidarConservadas(id);
  }

  /**
   * The session of `project`, which is being staged into or saved: it is the one on screen, so the
   * project left by the last open is let go. If it is that one, the open did not take: back to it.
   */
  private sesionDe(project: string): Sesion {
    if (this.sesion?.id !== project) this.entrar(this.previa?.sesion?.id === project ? this.previa.sesion : sesionNueva(project), null);
    else if (this.previa !== null) this.entrar(this.sesion, null);
    return this.sesion!;
  }

  /**
   * #818: after a project was read nothing is stored. Its kept entries reach IndexedDB when a
   * save puts it in the mirror (`espejado`): a project opened and never saved is not what a reload
   * restores. When it kept something, the database is opened (no record written): if it opens,
   * the recovery warning is not true; if it fails or does not answer in time, it stays (QA M4).
   */
  private async abierto(doc: ProjectDocument): Promise<ProjectDocument> {
    // The file just read is what memory holds now, not what the store kept of an older copy.
    if (this.restaurado?.id === doc.id) this.restaurado = null;
    if (conservadasDe(doc.id) !== undefined && this.kept.available
      && await Promise.race([this.kept.ready(), new Promise<false>((resolve) => { setTimeout(resolve, ESPERA_CARGA_MS, false); })])) {
      sinAvisoRecuperacion(doc.id);
    } else {
      // The app shows today's warning when it draws the project: a save does not repeat it.
      for (const nombre of Object.keys(conservadasDe(doc.id)?.entries ?? {})) this.sesion?.avisadas.add(nombre);
    }
    return doc;
  }

  /**
   * #819: what of the kept entries of project `id` a reload could not bring back, once the store
   * answered (`{ entries: [], objects: 0 }`: nothing missing, or nothing to bring back). While
   * something is missing, a Save writes neither the byte store nor `kept.v1`.
   */
  missingKeptEntries(id: string): Promise<Faltantes> {
    if (this.restaurado?.id === id) {
      cargarConservadas(id, this.recuperar(id, this.restaurado.registro));
      this.restaurado = null;
    }
    return conservadasListas(id);
  }

  /**
   * #1233: a frozen file from what memory keeps of project `id`, read back from the byte store
   * first after a reload. `null` when it is not there.
   */
  async readVersionFile(id: string, version: string, name: string): Promise<Uint8Array | null> {
    await this.missingKeptEntries(id);
    const preserved = conservadasDe(id);
    return preserved === undefined ? null : versionFileReader(preserved)(version, name);
  }

  /**
   * #819: the user chose to save `id` without what `missingKeptEntries` listed. The next Save
   * makes the byte store and `kept.v1` follow what memory holds again.
   */
  acceptMissingKeptEntries(id: string): void {
    // Before the reload's read has run nothing is known to be missing: accepting then would skip
    // the read and save without entries the store still holds. The next Save reads them.
    if (this.restaurado?.id === id) return;
    aceptarFaltantes(id);
  }

  /**
   * What the byte store gives back for the restored project `id`, and what of what `registro`
   * lists it lacks; a store that does not answer in `ESPERA_CARGA_MS` gives nothing back.
   */
  private async recuperar(id: string, registro: Registro): Promise<{ preserved: LilaPreserved | null; faltan: Faltantes }> {
    if (registro.project !== await projectHash(id)) return { preserved: null, faltan: { entries: [], objects: 0 } };
    const preserved = !this.kept.available ? null
      : await Promise.race([this.kept.load(id, registro.token), new Promise<null>((resolve) => { setTimeout(resolve, ESPERA_CARGA_MS, null); })]);
    const entries = registro.entries.filter((nombre) => preserved === null || !Object.hasOwn(preserved.entries, nombre));
    const objects = Math.max(0, registro.objects - (preserved === null ? 0 : Object.keys(preserved.objects).length));
    return { preserved, faltan: { entries, objects } };
  }

  /**
   * The mirror now holds project `id` (RM-04 § 5.3, «it follows the mirror»): `kept.v1` names what
   * memory kept for it, written before the save returns and whatever IndexedDB does, and the byte
   * store is replaced, in the background and in one transaction, by those bytes alone.
   */
  private async espejado(id: string): Promise<void> {
    const preserved = conservadasDe(id);
    this.espejo = Promise.resolve(preserved === undefined);
    // Nothing kept and no record: nothing can be in the store, so no database is created to clear it.
    const habia = leerRegistro() !== null;
    let token: string | null = null;
    try {
      if (preserved === undefined) almacen()?.removeItem(REGISTRO);
      else {
        // `getRandomValues`, not `randomUUID`: a page that is not a secure context has only the former.
        token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
        const registro: Registro = { project: await projectHash(id), entries: Object.keys(preserved.entries).sort(byteOrder), objects: Object.keys(preserved.objects).length, token };
        almacen()?.setItem(REGISTRO, JSON.stringify(registro));
      }
    } catch (error) {
      // No storage, a full quota or no `crypto.subtle` (not a secure context): the save stands.
      console.warn(`[lila] could not write ${REGISTRO}`, error);
    }
    if (!this.kept.available || (preserved === undefined && !habia && !this.escrito)) return;
    // No token (no `crypto` at all): `kept.v1` could not name this write, so a reload would take nothing from it.
    if (preserved !== undefined && token === null) return;
    if (preserved !== undefined) this.escrito = true;
    // `kept.v1` is written first: a store left behind by a write that never committed holds an
    // older token, and a reload then takes nothing from it.
    this.espejo = this.cola.then(async () => {
      if (preserved === undefined) await this.kept.clear();
      else if (await this.kept.save(id, preserved, token!) === 'failed') {
        console.warn('[lila] the kept entries are only in memory: a reload will not bring them back');
        return false;
      }
      return true;
    }).catch(() => false);
    this.cola = this.espejo.then(() => undefined);
  }

  /** RM-04 § 6.4: said once for each entry, however many saves fail to store it. */
  async recoveryNotice(id: string): Promise<string | null> {
    if (await this.espejo || this.sesion?.id !== id) return null;
    const { avisadas } = this.sesion;
    const nombreDe = attachmentNames(this.project ?? {});
    // An attachment no document names is not said, so an undo that names it again is news.
    const nombres = Object.keys(conservadasDe(id)?.entries ?? {}).filter((nombre) => !avisadas.has(nombre) && (!isAttachmentEntry(nombre) || nombreDe(nombre) !== null));
    for (const nombre of nombres) avisadas.add(nombre);
    return avisoRecuperacion(nombres, this.project);
  }

  /** The project just read did not open (it does not parse): back to the one before it, its bytes and its file. */
  undoOpen(): void {
    const { previa } = this;
    if (previa === null) return;
    const mismo = this.sesion?.id === previa.sesion?.id;
    this.previa = null;
    this.entrar(previa.sesion, null);
    this.destino = previa.destino;
    this.restaurado = previa.restaurado;
    // The same project read again took the place of what this one kept.
    if (mismo) previa.reponer();
  }

  /**
   * A project with no file behind it (a gallery example, an import) is shown. Nothing of the one
   * before it stays: an example has a fixed id, and opened again it is a new project.
   */
  forget(): void {
    this.entrar(null, null);
    this.destino = null;
    this.restaurado = null;
  }

  /** #1309: as `preparar`, over the remembered file if there is one, with nothing written and no state changed. */
  async keptForCopy(document: ProjectDocument): Promise<LilaPreserved | null> {
    await this.missingKeptEntries(document.id);
    const sesion = [this.sesion, this.previa?.sesion].find((s) => s?.id === document.id);
    const { preserved } = await settleSave(document, adjuntosDe(document).values(), conservadasDe(document.id), {
      held: sesion?.bytes ?? new Map(),
      baseline: this.destino?.projectId === document.id ? this.destino.base : null,
      damaged: danadasDe(document.id),
    });
    return preserved ?? null;
  }

  /** What `conservadas` holds under `attachments/`: read, or saved since. */
  presentEntries(): readonly AttachmentEntry[] {
    const entries = (this.sesion === null ? undefined : conservadasDe(this.sesion.id))?.entries ?? {};
    return Object.keys(entries).filter((file) => file.startsWith('attachments/')).map((file) => ({ file, size: entries[file]!.length }));
  }

  /**
   * RM-04 § 6.1. The page's file input, so the form calls it as it calls the desktop's: the file never
   * leaves this store. The repository's total is checked by `attachFile`, as on the desktop.
   */
  async stage(project: string, id: string): Promise<AttachmentRef | null> {
    const sesion = this.sesionDe(project);
    const file = await elegirArchivo([...ATTACHMENT_TYPES.keys()].map((extension) => `.${extension}`).join(','));
    if (file === null) return null;
    let bytes: Uint8Array;
    let sha256: string;
    let name: string;
    try {
      checkNewAttachment({ limits: sesion.limites }, [], file);
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
        sha256 = await sha256Hex(bytes);
      } catch {
        throw new AttachmentError({ reason: 'unreadable' });
      }
      name = attachmentName(file.name);
      checkNewAttachment({ limits: sesion.limites }, [], { name, size: bytes.length });
    } catch (error) {
      // The refusal says which file it is about.
      throw error instanceof AttachmentError ? new AttachmentError({ ...error.problem, name: file.name }) : error;
    }
    const ref: AttachmentRef = { file: attachmentPath(sha256, name), name, mediaType: ATTACHMENT_TYPES.get(attachmentExtension(name)!)!, size: bytes.length, sha256 };
    // Over what was held under that name: these bytes are right.
    sesion.bytes.set(ref.file, bytes);
    sesion.otros.set(clave(id, sha256), ref);
    return ref;
  }

  /** The bytes of the file of the document `id` and what it is, verified (§ 6.3, § 8). Over `limite` of its extension they are not hashed. */
  private async verificado(id: string, sha256: string, project: string, limite: (extension: string) => number = () => Infinity): Promise<{ ref: AttachmentRef; bytes: Uint8Array }> {
    // Until an open is known to have taken, the project before it may be the one on screen.
    const sesion = [this.sesion, this.previa?.sesion].find((s) => s?.id === project);
    if (sesion == null) throw new AttachmentError({ reason: 'missing' });
    // After a reload, what the file kept is still in IndexedDB.
    await this.missingKeptEntries(sesion.id);
    const ref = sesion.guardados.get(clave(id, sha256)) ?? sesion.otros.get(clave(id, sha256));
    if (ref === undefined) throw new AttachmentError({ reason: 'missing' });
    const limit = limite(attachmentExtension(ref.file) ?? '');
    let falla = new AttachmentError({ reason: 'missing' });
    for (const bytes of [sesion.bytes.get(ref.file), keptBytes(conservadasDe(sesion.id), ref.file)]) {
      if (bytes === undefined) continue;
      try {
        if (bytes.length > limit) throw new AttachmentError({ reason: 'too-large', limit });
        await verifyAttachment(ref, bytes);
        return { ref, bytes };
      } catch (error) {
        if (!(error instanceof AttachmentError)) throw error;
        falla = error;
      }
    }
    throw falla;
  }

  /**
   * § 16: a download, never a navigation. As plain bytes, whatever the file says it is: nothing the
   * browser could draw with this page's origin. `marked`: browsers mark what they download.
   */
  async export(id: string, sha256: string, project: string): Promise<{ readonly marked: boolean }> {
    const { ref, bytes } = await this.verificado(id, sha256, project);
    descargar(bytes as Uint8Array<ArrayBuffer>, safeExportName(ref.name, ref.file), 'application/octet-stream');
    return { marked: true };
  }

  /** A copy, of a raster image up to `PREVIEW_BYTES` only: the extension of the entry decides. */
  async read(id: string, sha256: string, project: string): Promise<Uint8Array> {
    const { ref, bytes } = await this.verificado(id, sha256, project, (extension) => (PREVIEWABLE.has(extension) ? PREVIEW_BYTES : Infinity));
    if (!PREVIEWABLE.has(attachmentExtension(ref.file) ?? '')) throw new AttachmentError({ reason: 'not-openable' });
    return bytes.slice();
  }

  /**
   * With the File System Access API (#573) Save writes the `.lila` it opened or last saved, and
   * the first Save of a project — or «Save as» — asks where with the system's save dialog; closing
   * it is a cancel (`null`). Without the API, or when the browser refuses the picker, it downloads
   * a new copy, as it always has: what the user asked to save is never left unsaved.
   */
  async saveProject(document: ProjectDocument, options?: { saveAs?: boolean; onReport?: (report: WriteReport) => void }): Promise<ProjectDocument | null> {
    return this.guardarProyecto(document, options?.saveAs === true, false, options?.onReport);
  }

  private async guardarProyecto(document: ProjectDocument, saveAs: boolean, nuevo: boolean, onReport?: (report: WriteReport) => void): Promise<ProjectDocument | null> {
    const snapshot = structuredClone(readProject(document));
    // New asks where before the project on screen is left: nothing of it is touched until it is written.
    const sesion = nuevo ? sesionNueva(snapshot.id) : this.sesionDe(snapshot.id);
    const previa = this.dejar();
    // With what the `.lila` it came from kept beside it (#725): entries this version could not use
    // go back into the file, though never into the `localStorage` mirror. After a reload they are
    // read back from IndexedDB first (#818).
    const faltan = await this.missingKeptEntries(snapshot.id);
    const adjuntos = adjuntosDe(snapshot);
    // In place, on the file this project was last read from or written to (RM-04 § 9.1); if that
    // cannot be, a copy, prepared again: a copy removes nothing.
    const base = saveAs ? null : await this.enSitio(snapshot.id);
    let guardado = base === null ? null : await this.preparar(snapshot, adjuntos, sesion, base.base);
    let escrito: Escritura | null = guardado === null ? null : await this.reescribir(snapshot, guardado.datos);
    if (guardado === null || escrito === null) {
      guardado = null; // One encoded archive in memory, not two.
      guardado = await this.preparar(snapshot, adjuntos, sesion, null);
      escrito = await this.escribir(snapshot, guardado.datos);
    }
    if (escrito === 'cancelado') return null;
    if (escrito === 'sin-api' || (escrito === 'rechazado' && !nuevo)) descargar(guardado.datos, `${snapshot.name}${LILA_EXT}`, LILA_MIME);
    // #1233: with the frozen files of a new version. Their texts are bytes, not part of the mirror.
    const { versionContents: _textos, ...sinTextos } = snapshot;
    // Commit only after the download was initiated successfully. Keep the returned document
    // separate so callers cannot mutate the last explicit save through a shared reference.
    if (nuevo) this.entrar(sesion, previa);
    this.asentar(snapshot, adjuntos, sesion, guardado);
    conservarEscrito(snapshot, guardado.datos);
    this.project = structuredClone(sinTextos);
    // Saving also flushes the mirror. Normally it is already up to date — every mutation writes
    // it — but if an earlier write hit the quota and the tab has since freed room, an explicit
    // save is the moment to try again.
    // The mirror now holds this project: `kept.v1` and the byte store follow it (#818). Unless a
    // reload could not bring all of its kept entries back: then both stay as they are, so #819
    // can still tell what is missing and a later reload can still read them (QA N2).
    const completas = faltan.entries.length === 0 && faltan.objects === 0;
    if (this.guardar() && completas) await this.espejado(snapshot.id);
    onReport?.(guardado.report);
    return sinTextos;
  }

  /** The archive a save writes, with its attachments settled (§ 4.3): `base` for a save in place, `null` for a copy. */
  private async preparar(snapshot: ProjectDocument, adjuntos: Sesion['guardados'], sesion: Sesion, base: Destino['base'] | null) {
    const danadas = danadasDe(snapshot.id);
    const { preserved, removed, report } = await settleSave(snapshot, adjuntos.values(), conservadasDe(snapshot.id), { held: sesion.bytes, baseline: base, damaged: danadas });
    // #1367: a damaged entry written as found gets a right CRC-32, so nothing reports it after this.
    const llevadas: string[] = [];
    const datos = encodeProject(snapshot, preserved ?? null, danadas.size === 0 ? undefined : (nombre, origen) => {
      if (danadas.has(origen) && danadas.get(origen) === preserved!.entries[origen]) llevadas.push(nombre);
    });
    return { datos, preserved, removed, report: llevadas.length === 0 ? report : { ...report, damagedCarried: llevadas.sort() } };
  }

  /** `snapshot` is written: memory follows it. The bytes that left the file stay for an undo. */
  private asentar(snapshot: ProjectDocument, guardados: Sesion['guardados'], sesion: Sesion, { preserved, removed }: Pick<Awaited<ReturnType<BrowserStore['preparar']>>, 'preserved' | 'removed'>): void {
    if (preserved !== undefined) fijarConservadas(snapshot.id, preserved);
    for (const [entrada, bytes] of removed) if (!sesion.bytes.has(entrada)) sesion.bytes.set(entrada, bytes);
    for (const [nombre, ref] of sesion.guardados) if (!guardados.has(nombre) && !sesion.otros.has(nombre)) sesion.otros.set(nombre, ref);
    sesion.guardados = guardados;
    sesion.limites = snapshot.limits;
  }

  /**
   * The remembered file of project `id` if it can be written now; `null` when there is none, it is
   * gone (moved, deleted) or not writable any more: ask where, as on a first save.
   */
  private async enSitio(id: string): Promise<Destino | null> {
    const { destino } = this;
    if (selectores().showSaveFilePicker === undefined || destino?.projectId !== id) return null;
    const ahora = await modificado(destino.handle);
    // Saved elsewhere since this window read it: refuse rather than overwrite that work.
    if (ahora !== null && destino.modificado !== null && ahora !== destino.modificado) {
      throw new Error(strings().almacen.errorCambioExternoWeb(destino.handle.name));
    }
    return ahora !== null && await puedeEscribir(destino.handle) ? destino : null;
  }

  /** Writes `datos` over the remembered `.lila` (#573); `null` when it can no longer be written. */
  private async reescribir(snapshot: ProjectDocument, datos: Uint8Array<ArrayBuffer>): Promise<Escritura | null> {
    // Again: preparing a large archive takes a while, and it may have changed meanwhile.
    const destino = await this.enSitio(snapshot.id);
    if (destino === null) return null;
    let escritura: EscrituraArchivo;
    try {
      escritura = await destino.handle.createWritable!();
    } catch (error) {
      if (archivoPerdido(error)) return null;
      throw error;
    }
    return this.volcar(snapshot, datos, destino.handle, escritura);
  }

  /** Writes `datos` to a new `.lila` the user picks (#573): the picker empties an existing one, so nothing can be refused after it. */
  private async escribir(snapshot: ProjectDocument, datos: Uint8Array<ArrayBuffer>): Promise<Escritura> {
    const { showSaveFilePicker } = selectores();
    if (showSaveFilePicker === undefined) return 'sin-api';
    let elegido: ManejadorArchivo;
    try {
      elegido = await showSaveFilePicker.call(globalThis, { suggestedName: `${snapshot.name}${LILA_EXT}`, types: [tipoLila()] });
    } catch (error) {
      if (esCancelacion(error)) return 'cancelado';
      if (esRechazo(error)) return 'rechazado';
      throw error;
    }
    if (elegido.createWritable === undefined) return 'sin-api';
    return this.volcar(snapshot, datos, elegido, await elegido.createWritable());
  }

  private async volcar(snapshot: ProjectDocument, datos: Uint8Array<ArrayBuffer>, handle: ManejadorArchivo, escritura: EscrituraArchivo): Promise<Escritura> {
    try {
      await escritura.write(datos);
      await escritura.close();
    } catch (error) {
      // The original file is untouched until `close()` commits the swap file: drop it.
      await escritura.abort?.().catch(() => undefined);
      throw error;
    }
    this.destino = { handle, projectId: snapshot.id, modificado: await modificado(handle), base: lineaBase(snapshot) };
    return 'escrito';
  }

  async listProcesses(): Promise<readonly ProcessSummary[]> {
    return [...this.procesos].map(([id, { name }]) => ({ id, name }));
  }

  async getProcess(id: string): Promise<ProcessData | null> {
    const cargado = this.procesos.get(id);
    if (cargado !== undefined) return cargado;
    const archivo = await elegirArchivo();
    if (archivo === null) return null;
    const datos: ProcessData = { xml: (await leerBpmn(archivo)).xml, name: archivo.name };
    this.procesos.set(id, datos);
    this.guardar();
    return datos;
  }

  async putProcess(id: string, xml: string): Promise<void> {
    const nombre = this.procesos.get(id)?.name ?? id;
    this.procesos.set(id, { xml, name: nombre });
    this.guardar();
    descargar(xml, nombre, 'application/xml');
  }

  async listScenarios(processId: string): Promise<readonly string[]> {
    return [...(this.escenarios.get(processId)?.keys() ?? [])];
  }

  async putScenario(processId: string, name: string, scenario: Scenario): Promise<void> {
    const deProceso = this.escenarios.get(processId) ?? new Map<string, Scenario>();
    deProceso.set(name, scenario);
    this.escenarios.set(processId, deProceso);
    this.guardar();
    descargar(JSON.stringify(scenario, null, 2), `${name}.scenario.json`, 'application/json');
  }

  async putRun(processId: string, scenarioName: string, result: RunResult): Promise<void> {
    const deProceso = this.corridas.get(processId) ?? new Map<string, RunResult>();
    deProceso.set(scenarioName, result);
    this.corridas.set(processId, deProceso);
    this.guardar();
    descargar(
      JSON.stringify(result, null, 2),
      `${processId}-${scenarioName}.result.json`,
      'application/json',
    );
  }
}
