/**
 * Costura entre la SPA y su modalidad de ejecución (LILA-058, ADR-023). El shell —`main.tsx`,
 * y los paneles que lleguen después— habla siempre contra esta interfaz, nunca contra
 * `window.lila`, `fetch` o `<input type=file>` directamente: así el mismo `apps/web` corre en
 * el navegador, en Electron y contra un servidor sin que la UI sepa cuál de los tres es.
 *
 * Implementaciones:
 * - `BrowserStore` (este ticket): demo online sin persistencia — abre y descarga archivos.
 * - `DesktopStore` (LILA-071): Electron, sobre `window.lila.{openFile,saveFile,readProject}`.
 * - `RemoteStore` (LILA-086): servidor self-hosted (`packages/server`, M6), sobre su REST.
 *
 * Tipos: `xml` es el `.bpmn` tal cual lo produce `Modelador.exportar()` (ver `Modeler.tsx`);
 * `scenario` es el `Scenario` de `@lila-modeler/engine/schema` — el formato v1 de
 * `docs/SCENARIO_FORMAT.md`, sin resolver `extends`; `result` es el `RunResult` de
 * `docs/RESULTS_FORMAT.md`. Ningún método aquí es especulativo: son exactamente los seis que
 * pide el ticket, ni uno más.
 */
import type { ImportedBpmn, Recent, SaveOutcome } from '../../../desktop/src/bridge.js';
import type { RunResult } from '@lila-modeler/engine';
import type { Scenario } from '@lila-modeler/engine/schema';
import type { AttachmentEntry, AttachmentRef, ProjectDocument, LilaPreserved } from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';

/** Lo mínimo para listar un proceso sin cargar su XML. */
export interface ProcessSummary {
  readonly id: string;
  readonly name: string;
}

/** Un proceso ya cargado: su XML y el nombre con el que se muestra en la UI. */
export interface ProcessData {
  readonly xml: string;
  readonly name: string;
}

export interface ProjectStore {
  /** Procesos disponibles en esta modalidad (en `BrowserStore`, los de esta sesión). */
  listProcesses(): Promise<readonly ProcessSummary[]>;
  /**
   * Carga el proceso `id`. En `BrowserStore`, si no está en memoria abre un selector de
   * archivo. `null` es «se cerró el diálogo sin elegir nada»: no es un error y no se le
   * enseña a nadie. `DesktopStore` (LILA-071) devuelve `null` en el mismo caso, al cancelarse
   * `dialog.showOpenDialog`; que un proceso pedido por id no exista sí es una excepción.
   */
  getProcess(id: string): Promise<ProcessData | null>;
  /** Guarda `xml` como el proceso `id`. En `BrowserStore`, descarga el archivo. */
  putProcess(id: string, xml: string): Promise<void>;
  /** Nombres de los escenarios guardados para `processId`. */
  listScenarios(processId: string): Promise<readonly string[]>;
  /** Guarda un escenario con nombre `name` para `processId`. */
  putScenario(processId: string, name: string, scenario: Scenario): Promise<void>;
  /** Guarda el resultado de correr `scenarioName` sobre `processId`. */
  putRun(processId: string, scenarioName: string, result: RunResult): Promise<void>;
}

/**
 * The project document contract now lives in `@lila-modeler/engine/project` (ADR-027): `apps/desktop`
 * kept a hand-maintained copy of these same four shapes and the `.lila` container needs them
 * too, so the definition moved to the one package both already depend on. Re-exported here
 * because this module is what the SPA imports — the rest of the app did not have to change.
 */
export type { ProjectDocument, ProjectProblem, ScenarioDocument, StoredRun } from '@lila-modeler/engine/project';

/** Snapshot coherente; null es cancelación, error rechaza la promesa. */
export interface ProjectSessionStore extends ProjectStore {
  createProject(document: ProjectDocument): Promise<ProjectDocument | null>;
  /**
   * `options.fileOnly` pide explícitamente el contenedor `.lila` (ADR-027) en vez de una carpeta
   * de proyecto. Solo lo usa `DesktopStore`, donde son dos diálogos nativos distintos fuera de
   * macOS; `BrowserStore` ya abre las dos cosas con el mismo `<input type=file>` y lo ignora.
   */
  openProject(options?: { readonly fileOnly?: boolean }): Promise<ProjectDocument | null>;
  /**
   * `options.asFolder` pide que el destino nuevo sea una CARPETA de proyecto (ADR-018) en vez de
   * un `.lila` (ADR-027), que es lo que «Guardar como» elige por defecto. Como `fileOnly`, solo lo
   * usa `DesktopStore` —son dos diálogos nativos distintos— y `BrowserStore` lo ignora, porque en
   * el navegador guardar es siempre descargar un `.lila`.
   *
   * `options.onReport` (RM-04 § 14.2; #948): called once after a save that wrote, before the promise
   * resolves, with what it did with the attachments. Never on a cancel or a refusal.
   */
  saveProject(
    document: ProjectDocument,
    options?: { saveAs?: boolean; asFolder?: boolean; onReport?: (report: WriteReport) => void },
  ): Promise<ProjectDocument | null>;
  /** Browser-only: last explicitly saved project, restored on startup without a file picker. */
  restoreSession?(): ProjectDocument | null;
  setDirty?(dirty: boolean): void;
  onSaveRequested?(save: () => Promise<SaveOutcome>): () => void;
  /**
   * Reabre un proyecto reciente sin diálogo; `null` si ya no existe. Solo `DesktopStore`.
   * `file` es el `.bpmn` a abrir como modelo cuando no es el `model.bpmn` del proyecto (LILA-072).
   */
  openRecent?(dir: string, file?: string): Promise<ProjectDocument | null>;
  /** Recientes de la bienvenida (`Bienvenida.tsx`), los mismos del menú nativo. Solo `DesktopStore`. */
  listRecents?(): Promise<readonly Recent[]>;
  /**
   * Olvida la carpeta/documento activos sin tocar disco (#458, QA de #505, hallazgo S2c). Se
   * llama antes de activar un proyecto sin ruta (un ejemplo de la galería): sin esto, `DesktopStore`
   * seguía comparando el siguiente guardado contra el documento anterior y `E-PROYECTO-DISTINTO`
   * saltaba aunque el usuario nunca hubiera tocado ese proyecto viejo. `BrowserStore` (#573) also
   * forgets the `.lila` its Save writes back to.
   */
  forget?(): void;
  /**
   * #539: `cb` runs when the open project changed on disk and Lila did not write it (an agent
   * through the CLI or MCP). Only for the project this store has open now. Only `DesktopStore`.
   */
  onExternalChange?(cb: () => void): () => void;
  /** #539: reads the open project again from disk, through the same door as Open. Only `DesktopStore`. */
  reload?(): Promise<ProjectDocument | null>;
  /**
   * Process slugs already taken on disk by the active project FOLDER (#498, QA of #511): a deleted
   * process's `processes/<slug>/` stays, so a new process must pick another slug or it would read
   * the old one's scenarios and runs. Only `DesktopStore`; a `.lila` is rewritten whole.
   */
  occupiedSlugs?(): readonly string[];
  /**
   * File → Import BPMN… (#591): asks for a `.bpmn`/`.xml` from another tool. The web reads it with
   * a file input; the desktop's native dialog may instead hand back a `.bpmn` to open where it is
   * (`{ dir, file }`, the double-click's loose diagram). `null` is a cancel.
   */
  importBpmn?(): Promise<ImportedBpmn | null>;
  /** The project just read did not open: back to the previous one (QA of #593). */
  undoOpen?(): void;
  /**
   * #572: opens a file the installed PWA was launched with (`window.launchQueue`, the manifest's
   * `file_handlers`), through the same door as Open. Only `BrowserStore`.
   */
  openHandle?(handle: FileSystemFileHandle): Promise<ProjectDocument | null>;
  /**
   * #819: what of project `id`'s kept entries a reload could not bring back (#818); nothing missing
   * is `{ entries: [], objects: 0 }`. Only `BrowserStore`: Save asks before writing without them.
   */
  missingKeptEntries?(id: string): Promise<{ readonly entries: readonly string[]; readonly objects: number }>;
  /**
   * #1309: what a save of `document` would keep beside it, for a copy of it: the files attached since
   * the last save included. Writes and changes nothing. Only `BrowserStore`.
   */
  keptForCopy?(document: ProjectDocument): Promise<LilaPreserved | null>;
  /** #819: the user chose to save `id` without them. Only `BrowserStore`. */
  acceptMissingKeptEntries?(id: string): void;
  /**
   * After a save (RM-04 § 6.4, #940): the warning that a reload will not bring back what the file
   * keeps beside the document, once the browser's copy of it failed; `null` otherwise, and when it was
   * already given for those entries. Only `BrowserStore`.
   */
  recoveryNotice?(id: string): Promise<string | null>;
  /**
   * #1233 (RM-09 § 2.5): the bytes of the frozen file `name` of the saved version `version` of
   * project `id`, or `null` when this store does not have it. A version not saved yet has its
   * texts in the document (`versionContents`), not here. `DesktopStore` asks the main process.
   */
  readVersionFile?(id: string, version: string, name: string): Promise<Uint8Array | null>;

  /**
   * #1191: the measurement file of `kpi` where `project` is stored, as it is now: a KPI whose file
   * cannot be read is not deleted. `null` when that cannot be known. Only `DesktopStore`.
   */
  measurementFile?(project: string, kpi: string): Promise<'absent' | 'readable' | 'unreadable' | null>;

  // Attachments (RM-04 § 5, § 14; #938). All optional: a store has only what it can really do.
  // `DesktopStore` has them all (#939). `BrowserStore` has all but `open` (#940): there, opening a file
  // is downloading it, `export` (§ 16), always `marked`: the browser marks what it downloads.
  /**
   * Asks for a file, with the system's dialog or the page's file input (call it from the user's
   * click), and stages it for the document `id` of the repository `project`. Resolves to the
   * `attachment` field to set, or `null` if cancelled; a refusal rejects with an `AttachmentError`.
   */
  stage?(project: string, id: string): Promise<AttachmentRef | null>;
  /**
   * The entries under `attachments/` of the open container as last read or saved, names and sizes; not the
   * staged ones, which are those `stage` answered with. In the browser, after a reload they are there
   * once `missingKeptEntries` resolved.
   */
  presentEntries?(): readonly AttachmentEntry[];
  /** A recovery copy is on screen: the entries its source and the staging folder hold (#948). Only `DesktopStore`. */
  restored?(attachments: readonly AttachmentEntry[]): void;
  /**
   * Hands the file of the document `id` to the operating system (§ 6.3). `project`, here and below:
   * the repository on screen, as for `stage`. A refusal of the three rejects with an
   * `AttachmentError`; any other failure, with the text to show.
   */
  open?(id: string, sha256: string, project: string): Promise<void>;
  /** Saves a copy of it where the user says; `null` if cancelled. `marked`: as downloaded (§ 16). */
  export?(id: string, sha256: string, project: string): Promise<{ readonly marked: boolean } | null>;
  /** The verified bytes of a raster image, for its preview. */
  read?(id: string, sha256: string, project: string): Promise<Uint8Array>;
}
