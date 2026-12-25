/**
 * Contrato del puente `window.lila` (OP-02, reescrito en OP-08 al alcance de operaciones de
 * proyecto — contrato §Puente B). Puro tipo — sin Electron, sin `ipcRenderer` — para que
 * `apps/web` (vía `DesktopStore`, LILA-071) y `preload.cts` compartan la misma forma sin que el
 * renderer importe nada de `electron`. `platform: 'desktop'` es lo que `ProjectStore` (LILA-058)
 * usa para detectar esta modalidad con `typeof window.lila !== 'undefined'`.
 *
 * `listFiles`/`readFile`/`writeFile` (OP-02, genéricos) se retiraron: el puente ya no expone E/S
 * de archivos sueltos, solo operaciones de proyecto completo (`chooseFolder`/`chooseSaveFile`/
 * `readProject`/`writeProject`), como fija el contrato.
 *
 * **Vocabulario de errores.** Un fallo de proyecto llega al renderer como `Error` con el mensaje
 * `"<código>: <texto>"` (lo compone `main.ts`). Los códigos son estables:
 *
 * - Carpeta y `.lila` por igual: `E-CARPETA-OCUPADA` («Guardar como» sobre un destino que ya tiene
 *   otro proyecto), `E-CAMBIO-EXTERNO` (algo cambió en disco desde la última lectura/escritura y
 *   no se pidió `overwrite`), `E-SIN-MODELO` (no hay proyecto que leer).
 * - Both, on writing: `E-ARCHIVO-OCUPADO` (another program holds `<file>.lila.lock`, or the folder's
 *   `lila-project.json.lock` (#1031), and did not release it in 3 s; nothing was written, #466).
 * - `.lila`, on writing (#1042): `E-SOLO-LECTURA` (the file has no write permission) and
 *   `E-ENLACE-ROTO` (a symbolic link that leads to no file). Nothing was written.
 * - Folder only: `E-GUARDADO-CORTADO` (this save lost its lock halfway: some files may be new and some
 *   old, with the previous ones beside them, #1031).
 * - Solo carpeta: `E-RUN-DUPLICADO`, `E-SYMLINK`, `E-DESTINO-INVALIDO`, `E-RECUPERACION-PENDIENTE`.
 * - Solo `.lila` (ADR-027, contenido del archivo): `E-ZIP` (no se pudo descomprimir),
 *   `E-NO-MANIFEST` (sin `lila-project.json`), `E-MANIFEST` (manifiesto inválido o de otra
 *   versión), `E-NO-MODEL` (sin `model.bpmn`), `E-ENTRY-PATH` (entrada con ruta insegura),
 *   `E-ARCHIVO-DANADO` (sus índices no coinciden con su contenido, #845),
 *   `E-DOCUMENTO`, `E-DIAGNOSTICO`, `E-CORRIDA`, `E-ENTRADAS-CORRIDA` (el documento a escribir no
 *   valida). El mapa `LILA-…` del motor → `E-…` de aquí es explícito en `lilaFile.ts`.
 * - Del propio puente (validación de argumentos IPC): `E-ARGUMENTO`, `E-NO-AUTORIZADO`,
 *   `E-RUTA-FUERA`.
 * - `lila:stageAttachment` (#938): `E-ADJUNTO (<reason>[ <limit>]): <text>`, the reasons of RM-04
 *   § 2.6; a system failure while copying keeps its own code (`ENOSPC`…) and names no path.
 * - `lila:openAttachment`, `lila:exportAttachment`, `lila:readAttachment` (#939): the same reasons;
 *   `E-DESTINO-INVALIDO` (an export onto the open repository, or onto what is not a file),
 *   `E-APERTURA` (the system did not open the file; its answer is in the text) and `E-ADJUNTO` alone
 *   (the copy could not be written; the system's code is in the text). None names a path.
 */
import type { EncodingNote } from '@lila-modeler/engine/bpmn';
import type { AttachmentEntry, AttachmentRef, MeasurementFile, VersionCard } from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import type { ProjectDocument, ProjectProblem } from './projectTypes.js';

/** Valor fijo de `LilaBridge.platform`: distingue esta modalidad de `BrowserStore`/`RemoteStore`. */
export const LILA_PLATFORM = 'desktop';

/**
 * Lo que devuelve `readProject`: un `ProjectDocument` de verdad (todos sus campos), más
 * `problems`, que el contrato de A no declara porque `ProjectDocument` no lo tiene. Es la
 * extensión mínima para que `DesktopStore.lastProblems` (OP-08, decisión 3) pueda mostrar qué
 * `*.scenario.json`/`runs/*.result.json` se excluyeron por JSON roto sin inventar un canal IPC
 * aparte. Petición a A (ver `estado/OP-08-claude.md`): declarar `problems?` opcional en
 * `ProjectDocument` para no depender de esta extensión del lado B.
 */
export interface LilaProjectDocument extends ProjectDocument {
  readonly problems: readonly ProjectProblem[];
  /**
   * `true` si lo abierto es un diagrama suelto (LILA-072): CUALQUIER `.bpmn` que no sea el
   * `model.bpmn` de su carpeta, sea esa carpeta un proyecto Lila o no (LILA-206). El renderer lo
   * dice en el pie y lo devuelve como `options.diagramOnly` al guardar, para que un ⌘S no siembre
   * la carpeta del usuario con un proyecto entero.
   */
  readonly loose?: boolean;
  /**
   * Folders under `processes/` of a project FOLDER (#498, QA of #511): the slugs a new process
   * must not take, because a deleted process's folder stays on disk. Absent for a `.lila`, which
   * is rewritten whole. Never part of the saved document.
   */
  readonly occupiedSlugs?: readonly string[];
  /**
   * The entries under `attachments/` that the container holds, names and sizes (RM-04 § 5.2). No
   * bytes, and never part of the saved document. Optional: test doubles of the bridge are partial.
   */
  readonly attachments?: readonly AttachmentEntry[];
}

/** Result of a close-time save. Only `saved` permits closing the window. */
export type SaveOutcome = 'saved' | 'diagram-only' | 'cancelled' | 'failed';

/**
 * The attached file a channel is asked for (RM-04 § 14): never a name or a path of it. `dir` is the
 * open container, already authorized, or `null` for a repository never saved, or restored and not saved since.
 */
export interface AttachmentTarget {
  readonly project: string;
  readonly dir: string | null;
  readonly id: string;
  readonly sha256: string;
}

export interface LilaBridge {
  readonly platform: typeof LILA_PLATFORM;
  readonly version: string;
  /**
   * The machine the app runs on, for «Report a problem…» (#651): `process.platform`,
   * `process.arch` and `process.getSystemVersion()` (e.g. `darwin`, `arm64`, `15.1.0`). `version`
   * above is Electron's, not the OS's.
   */
  readonly system: { readonly platform: string; readonly arch: string; readonly version: string };

  /**
   * Abre el selector nativo. Por defecto elige una CARPETA de proyecto (ADR-018); en macOS el
   * mismo panel deja elegir también un `.lila` (ADR-027), que Windows y Linux no permiten mezclar
   * — de ahí `fileOnly`, que pide un diálogo de solo archivos (menú «Abrir proyecto .lila…»).
   * `null` es "se cerró sin elegir nada": no es un error. Lo elegido queda autorizado en main
   * para `readProject`/`writeProject`, sea carpeta o archivo.
   */
  chooseFolder(fileOnly?: boolean): Promise<string | null>;
  /**
   * Abre el diálogo nativo de guardar para crear un `.lila` NUEVO (ADR-027): es la contraparte de
   * `chooseFolder`, que solo sabe elegir algo que ya existe. `defaultPath` es el nombre propuesto.
   * Devuelve la ruta del archivo (con `.lila` puesto si el usuario no lo escribió), ya autorizada
   * para `writeProject`, o `null` si se cerró sin elegir nada.
   */
  chooseSaveFile(defaultPath?: string): Promise<string | null>;
  /**
   * Lee el proyecto completo de `dir` (ya autorizada por `chooseFolder`): modelo, escenarios
   * crudos (con `problems` para los que no se pudieron interpretar) y corridas guardadas.
   */
  readProject(dir: string): Promise<LilaProjectDocument>;
  /**
   * Escribe el proyecto completo en `dir` (ya autorizada). Rechaza sin tocar disco si alguna
   * corrida ya existe con otro contenido (`E-RUN-DUPLICADO`), si algún destino es un symlink
   * (`E-SYMLINK`), si `options.saveAs` y la carpeta ya tiene otro proyecto (`E-CARPETA-OCUPADA`,
   * OP-14), o si algún archivo cambió en disco desde la última lectura/escritura y no se pidió
   * `options.overwrite` (`E-CAMBIO-EXTERNO`, OP-14 incremento 2).
   *
   * #948 (RM-04 § 5.2): also writes the attachments staged for the project and removes those it no
   * longer refers to, and resolves to the engine's report, with the entries under `attachments/` as
   * they are after the save (absent when they could not be listed). A staged file the save needs and
   * that is gone refuses it: `E-ADJUNTO (unreadable): <text for the user>`.
   */
  writeProject(dir: string, document: ProjectDocument, options?: WriteProjectOptions): Promise<WriteReport & { readonly attachments?: readonly AttachmentEntry[] }>;

  /**
   * #938 (RM-04 § 14): main shows the native open dialog, checks the file and copies it into the
   * staging folder of `project` for the document `id`. `dir` is the open container, `null` for a
   * repository never saved. Resolves to the `attachment` metadata, never a path or the bytes;
   * `null` if the dialog was cancelled.
   */
  stageAttachment?(request: { readonly project: string; readonly dir: string | null; readonly id: string }): Promise<AttachmentRef | null>;

  /**
   * #939 (RM-04 § 5.2, § 16): main finds the file of the document, checks its bytes and hands a
   * read-only temporary copy to the operating system. Resolves once it was handed over.
   */
  openAttachment?(target: AttachmentTarget): Promise<void>;
  /**
   * #939: the same file, to where the native save dialog says; `null` if it was cancelled. `marked`:
   * the copy is marked as downloaded, or the system has no such mark; `false` is to be told to the user.
   */
  exportAttachment?(target: AttachmentTarget): Promise<{ readonly path: string; readonly marked: boolean } | null>;
  /** #939: the checked bytes of a raster image, for its preview. */
  readAttachment?(target: AttachmentTarget): Promise<Uint8Array>;

  /**
   * Informa a main si el documento activo tiene cambios sin guardar (OP-14, issue #74): decide si
   * `win.on('close')`/`before-quit` deben interceptar el cierre para ofrecer guardar/descartar.
   */
  setDirty(dirty: boolean): void;
  /**
   * Registra `cb` para cuando main pide guardar antes de cerrar (el usuario eligió "Guardar" en el
   * diálogo nativo de cierre). `cb` reports a SaveOutcome; main closes only on `saved` and distinguishes
   * cancellation, a partial diagram save and a real failure. Devuelve una función para
   * cancelar la suscripción. El preload solo reenvía el evento IPC — no hay lógica aquí más que la
   * de mensajería (ver `preload.cts`).
   */
  onCloseRequested(cb: () => Promise<SaveOutcome>): () => void;

  /** Hasta 10 proyectos abiertos/guardados recientemente en esta máquina, más nuevo primero (OP-14). */
  listRecents(): Promise<readonly Recent[]>;
  /**
   * Reabre un proyecto de `listRecents()` sin volver a mostrar el selector nativo de carpetas.
   * `null` si `dir` ya no existe (y se quita de recientes): no es un error, es "ya no disponible".
   * `file` (LILA-072) es el `.bpmn` a abrir como modelo cuando no es el `model.bpmn` del proyecto
   * —doble clic en un `.bpmn` cualquiera, incluso uno suelto en una carpeta que no es un proyecto
   * Lila—; esa apertura no entra en recientes, que guarda carpetas y reabriría el `model.bpmn`.
   */
  openRecent(dir: string, file?: string): Promise<LilaProjectDocument | null>;

  /**
   * Ruta `.bpmn` pendiente de abrir: doble clic en el explorador de archivos, `open-file` de
   * macOS, o argumento de línea de comandos, capturados antes de que la ventana estuviera lista.
   * Se consume una vez — la segunda llamada devuelve `null` aunque la primera haya devuelto algo.
   */
  pendingOpenPath(): Promise<OpenPathRequest | null>;
  /**
   * File → Import BPMN… (#591): the native open dialog filtered to `.bpmn` and `.xml`. A `.bpmn`
   * comes back like a double-click (`dir` authorized, `file` its name: a loose diagram, LILA-072);
   * a `.xml` comes back as its text, because the project IO only knows `.bpmn` names
   * (`requireBpmnName`) and saving would have nowhere to write it. `null` is a cancel.
   */
  importBpmn?(): Promise<ImportedBpmn | null>;
  /**
   * Se dispara cuando llega una nueva ruta `.bpmn` a abrir con la ventana ya lista (segunda
   * instancia, o `open-file` con la app ya corriendo). Devuelve una función para cancelar la
   * suscripción.
   */
  onOpenPath(cb: (path: OpenPathRequest) => void): () => void;
  /**
   * The open project changed on disk and Lila did not write it (#539): an agent rewrote the
   * `.lila` or the folder through the CLI or MCP. `dir` is the path the project was opened or saved
   * by, so a renderer that has since moved on can ignore it. Main only reports the change; the
   * renderer decides between reloading and asking (unsaved changes). Returns the unsubscriber.
   */
  onExternalChange?(cb: (dir: string) => void): () => void;
  /** The renderer left the project on disk for one with no file (a gallery example): main stops watching it. */
  forgetProject?(): void;
  /**
   * A read that did not open on the canvas (QA of #593): main watches `dir` again (and, for a
   * loose diagram, its `file`), the project still on screen, instead of what `openRecent` just read.
   */
  watchProject?(dir: string, file?: string): void;

  /**
   * Acciones del menú nativo (Archivo, Preferencias…): main las manda por `lila:menu` y el shell
   * las despacha a las mismas funciones que los botones de la barra. Los aceleradores viven en el
   * menú (`menu.ts`), no en el renderer: así el atajo no se dispara dos veces en Windows/Linux.
   */
  onMenu(cb: (action: MenuAction) => void): () => void;
  /**
   * #742: what the renderer knows and the native menu needs to enable its catalog entries like
   * their in-window twins. Main keeps the last one and rebuilds the menu when it changes.
   */
  setMenuState?(state: MenuState): void;

  /**
   * Preferencias de apariencia (LILA-113). Viven en `<userData>/estado.json`, junto a la ventana
   * y los recientes, y no en el `localStorage` del renderer: la configuración de una app de
   * escritorio se espera en la carpeta de usuario —copiable entre máquinas y borrable sin abrir
   * la app—, no dentro del perfil de Chromium.
   */
  readSettings(): Promise<Ajustes>;
  /** FUSIONA con lo guardado: mandar solo `{ tema }` no borra la densidad. */
  writeSettings(ajustes: Ajustes): Promise<void>;

  /**
   * Saves an export through the app's own native save dialog, proposing `<nombre>.<tipo>`: the
   * diagram as an image (#451), the process document (#454), and the results' XLSX/CSV and a
   * theme's JSON (#564), which used to go through Chromium's download manager. `datos` is the SVG
   * text for `svg` and `pdf` (main prints the PDF from it in a hidden window). Main writes the
   * file itself, so it carries no download mark. Resolves to the path written, or `null` if the
   * dialog was cancelled. `nombre` is a plain file name without its extension (`requireExportacion`
   * in `exportacion.ts` refuses anything else).
   */
  exportar(exportacion: Exportacion): Promise<string | null>;

  /**
   * Autosave (#459): replaces the recovery copy in `userData/recovery.lila` with `bytes` (an
   * encoded `.lila`). Main ignores it while the document is clean or while the launch offer is
   * still unanswered, and deletes the copy on its own when the document stops being dirty.
   * Optional, like `takeRecovery`: test doubles of this bridge are partial.
   */
  writeRecovery?(bytes: Uint8Array): Promise<void>;
  /**
   * Asks once per launch, with a native dialog, whether to restore the copy the previous session
   * left behind. Resolves to its bytes on «Restore», and to `null` when there was no copy or the
   * user discarded it (which deletes it). A copy that cannot be read also resolves to `null`: main
   * moves it aside and says where (#1271). `attachments` (#948): the entries its source and the
   * staging folder hold, for `presentEntries`. `measurements` (#1191): the measurement files the crashed
   * session could not read and can be read now, which the copy lacks.
   */
  takeRecovery?(): Promise<{
    readonly bytes: Uint8Array;
    readonly problems?: readonly { readonly file: string; readonly message: string }[];
    /** #1234: version cards of the source that the copy lacks, loaded again (RM-09 § 2.5). */
    readonly versions?: readonly VersionCard[];
    readonly attachments?: readonly AttachmentEntry[];
    readonly measurements?: readonly MeasurementFile[];
  } | null>;
  /**
   * #1234: the frozen files of version `version` of the open project `project`, as `[name, bytes]`;
   * only the names its card lists, a missing one left out. `null` when there is no such version.
   */
  readVersion?(project: string, version: string): Promise<readonly (readonly [string, Uint8Array])[] | null>;
  /** #1191: the measurement file of `kpi` where the project `project` is stored, as it is now; `null` when that cannot be known. */
  measurementFile?(project: string, kpi: string): Promise<'absent' | 'readable' | 'unreadable' | null>;
}

/**
 * What `exportar` saves: the diagram (#451), the process document (#454), and the results'
 * workbook and CSV and a theme (#564), and the BPMN of a saved version as its bytes (#1236).
 */
export type Exportacion =
  | { readonly nombre: string; readonly tipo: 'svg' | 'pdf' | 'html' | 'csv' | 'json'; readonly datos: string }
  | { readonly nombre: string; readonly tipo: 'png' | 'docx' | 'xlsx' | 'bpmn'; readonly datos: Uint8Array };

/**
 * Preferencias de apariencia persistidas (LILA-113). Las dos son opcionales: un `estado.json`
 * escrito por una versión anterior no las trae, y el renderer manda una sola cuando cambia una
 * sola. Son texto libre a propósito —este contrato no conoce la lista de temas ni de densidades—:
 * quien las lee (`App.tsx`) descarta el valor que ya no exista y sigue con el de fábrica.
 */
export interface Ajustes {
  /** #1099: which interface starts. Any other value is Classic. */
  readonly interfaz?: 'clasica' | 'estudio';
  /** #1099: set while Studio is being drawn at a start; still set at the next one means it did not finish. */
  readonly estudioArrancando?: boolean;
  /** #1099: Studio's layouts (design 4.2): a plain object of at most 64 KB of JSON, sanitised by its reader. */
  readonly espacio?: { readonly [clave: string]: unknown };
  readonly tema?: string;
  readonly densidad?: string;
  /**
   * Language preference (LILA-210): `auto` (follow the system), `en` or `es`. It is the
   * PREFERENCE and not the resolved language, so a machine that changes its system language keeps
   * following it. Typed as `string` for the same reason as `tema` and `densidad`: main does not
   * know the list of valid values, the renderer does and falls back to `auto` for anything else.
   */
  readonly idioma?: string;
  /** Temas creados por el usuario en Ajustes → Apariencia (LILA-114). */
  readonly temas?: readonly TemaGuardado[];
  /**
   * Follow the system's light/dark scheme (#472); missing means on. While on, the applied theme is
   * `temaClaro` or `temaOscuro` and `tema` is only the last one picked by hand.
   */
  readonly seguirSistema?: boolean;
  /** Theme id used while the system is light (#472); missing means Lila Light. */
  readonly temaClaro?: string;
  /** Theme id used while the system is dark (#472); missing means Lila Dark. */
  readonly temaOscuro?: string;
  /** The one-time «theme changed with the system» prompt was already shown (#472). */
  readonly avisoSeguirSistema?: boolean;
  /** Width of the right panel in px (design 2a); the renderer clamps it to 300–520. */
  readonly panelAncho?: number;
  /** Width of the shape palette in Model, in px (#406); the renderer clamps it to 180–360. */
  readonly paletaAncho?: number;
  /** Width of the scenario rail in Simulate, in px (#406); the renderer clamps it to 160–320. */
  readonly railAncho?: number;
  /** Height of the Simulate dock in px (#394); the renderer clamps it to 120–640. */
  readonly dockAlto?: number;
  /** Settings → General → «Advanced» (#447): BPMN ids shown next to names. Absent means off. */
  readonly avanzado?: boolean;
  /**
   * Which regions are shown, per mode (#412). Always written whole: `withAjustes` merges shallowly,
   * so a partial map would forget the other modes. A missing field means visible.
   */
  readonly paneles?: { readonly [modo: string]: VisibilidadPaneles };
  /**
   * Last position and size of the detached scenario window (design 2c). Written out instead of
   * importing `WindowBounds`: this file is also type-checked by the web app, which must not pull
   * `sessionState.ts` and its `node:` imports in.
   */
  readonly ventanaEscenario?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Same, for the detached Results window (#395). */
  readonly ventanaResultados?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

/** Visibility of the hideable regions of one mode (#412, the dock since #394). */
export interface VisibilidadPaneles {
  readonly izquierda?: boolean;
  readonly derecha?: boolean;
  readonly diagramas?: boolean;
  readonly estado?: boolean;
  /** The Simulate dock under the canvas (#394); only Simulate draws it. */
  readonly dock?: boolean;
}

/**
 * Un tema del usuario tal y como se guarda (LILA-114). `tema` es exactamente lo que se exporta e
 * importa (`{ name, tokens }`, `docs/THEMES.md`); `origen` son los tokens con los que nació —la
 * copia del integrado que se duplicó, o el JSON importado— y es lo único que necesita
 * «Restablecer»: guardarlos cuesta unos cientos de bytes por tema y ahorra volver a pedir el
 * integrado por `fetch` y depender de que su JSON no haya cambiado desde entonces.
 *
 * Este contrato no conoce la lista de tokens válidos, igual que no conoce la de temas: los valores
 * son texto y quien los lee (`theme/temas.ts`) descarta el tema que ya no valide.
 */
export interface TemaGuardado {
  readonly id: string;
  readonly tema: { readonly name: string; readonly tokens: { readonly [token: string]: string } };
  readonly origen: { readonly [token: string]: string };
}

/**
 * What the native menu can ask of the shell. `openRecent` carries the folder from `listRecents()`;
 * `atajo` is an id of the shortcut map (`apps/web/src/atajos.ts`, #413), dispatched by the same
 * handler as the keyboard — unknown ids are ignored.
 */
export type MenuAction =
  | 'ajustes'
  | 'acerca'
  // Help → Report a problem… (#651): the renderer builds the prefilled GitHub form and `window.open`s it.
  | 'reportarProblema'
  | 'nuevo'
  | 'abrir'
  | 'abrirArchivo'
  | 'importarBpmn'
  | 'guardar'
  | 'guardarComo'
  | 'guardarComoCarpeta'
  | 'exportarSvg'
  | 'exportarPng'
  | 'exportarPdf'
  | 'exportarDocx'
  | 'exportarHtml'
  // #742: the catalog entries of the in-window File menu (#674, #93, #94, #735, #824).
  | 'catalogo'
  | 'deshacerCatalogo'
  | 'raci'
  // #782: the risk register, enabled as «RACI matrix…».
  | 'registroRiesgos'
  // #785: the risk heatmap, enabled as «RACI matrix…».
  | 'mapaRiesgos'
  // #787: the risk–control matrix, enabled as «RACI matrix…».
  | 'matrizRiesgosControles'
  // #1302: the quality records view (RM-10), not offered for a loose diagram.
  | 'registrosCalidad'
  // #968: the KPI board, enabled as «RACI matrix…».
  | 'kpis'
  // #824: the tables view, enabled as «RACI matrix…».
  | 'tablas'
  // #826: the textual view, enabled as «Tables…».
  | 'texto'
  | 'arbolProcesos'
  // #994: the organization chart, the process card and the repository summary, enabled as «RACI matrix…».
  | 'organigrama'
  | 'fichaProceso'
  // #1235: the versions of a process.
  | 'versiones'
  // #1239: a version of the process against its working draft, or two versions.
  | 'compararVersiones'
  // #1015: the SIPOC view, enabled as «RACI matrix…».
  | 'sipoc'
  | 'resumenRepositorio'
  // #994: the Maps list, enabled as «RACI matrix…».
  | 'mapas'
  // #797: File → Open the map (RM-02 § 1.1), the in-window entry of #796.
  | 'abrirMapa'
  | { readonly openRecent: string }
  | { readonly atajo: string };

/**
 * #742: the state behind the native menu's catalog entries. `catalog` enables «Catalog…», «RACI
 * matrix…», «Tables…» (#824) and «Process tree…»; `loose` says they are off because a loose diagram has no catalog;
 * `undoCatalog` enables «Undo last catalog change». #797 (RM-02 § 15.2 item 12): `map` says a map
 * is on the canvas (the process document, «Read as text…», Simulate, Results and Run are off; the
 * diagram exports and Print act on the map); `maps` says the repository has maps («Open the map»).
 * One boolean per member: `parseMenuState` (`menuState.ts`) accepts exactly these, no more, no less.
 */
export interface MenuState {
  readonly catalog: boolean;
  readonly loose: boolean;
  readonly undoCatalog: boolean;
  readonly map: boolean;
  readonly maps: boolean;
}

export interface WriteProjectOptions {
  readonly saveAs?: boolean;
  readonly overwrite?: boolean;
  /** `.bpmn` donde va el XML; por defecto `model.bpmn` (LILA-072, ver `projectIO.ts`). */
  readonly modelFile?: string;
  /** `true` para escribir SOLO ese `.bpmn` (diagrama suelto): sin manifiesto, escenarios ni corridas. */
  readonly diagramOnly?: boolean;
  /** #948, RM-04 § 4.3: in place, also remove the attachments nothing refers to. */
  readonly prune?: boolean;
}

/** Entrada de `listRecents()`: carpeta autorizable de nuevo sin diálogo, y cuándo se abrió. */
export interface Recent {
  readonly dir: string;
  readonly name: string;
  readonly openedAt: string;
}

/**
 * `dir` (ya autorizada) y, para un `.bpmn` suelto, el nombre de archivo a abrir dentro de esa
 * carpeta (`pendingOpenPath`/`onOpenPath`, issue #378). `file` nombra SOLO un `.bpmn` suelto
 * dentro de `dir` — nunca un `.lila`: un `.lila` es el proyecto entero y `dir` ya es su propia
 * ruta (ver `acceptOpenPath` en `main.ts`), así que ahí `file` se omite. Reenviarlo de todos
 * modos activaría `modelFile` en un guardado posterior (`DesktopStore.saveProject`) y
 * `lila:writeProject` lo rechazaría con `E-ARGUMENTO` porque no es un nombre `.bpmn`.
 */
export interface OpenPathRequest {
  readonly dir: string;
  readonly file?: string;
}

/** What `importBpmn` brings back: a `.bpmn` to open where it is, or the text of a `.xml`. */
export type ImportedBpmn =
  | { readonly dir: string; readonly file: string }
  | { readonly xml: string; readonly name: string; readonly encoding?: EncodingNote };

declare global {
  interface Window {
    lila?: LilaBridge;
  }
}
