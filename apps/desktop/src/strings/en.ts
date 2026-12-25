/**
 * Base catalog of the desktop shell's texts (LILA-213): the native menu that `menu.ts` builds and
 * the close dialogs that `main.ts` shows. Everything a person reads that is written by the main
 * process — and nothing else — comes from here.
 *
 * Three boundaries that explain how short this file is:
 *
 * 1. **The renderer has its own catalog.** Every text inside the window comes from
 *    `apps/web/src/strings.en.ts`; this one only covers what lives outside it. The two follow the
 *    same convention — base language `as const`, translation annotated with `Strings` — but they
 *    are separate files because `apps/desktop` cannot import `apps/web` sources (see `types.ts`).
 * 2. **On macOS, Electron's role menus are not here.** `appMenu`, `editMenu` and `windowMenu`
 *    are localised by the OS from its own language, so translating them there would only make them
 *    disagree with the rest of the menu bar. Outside macOS nothing localises them — Electron hands
 *    out its English defaults («Edit», «Window», «Exit», #566) — so `menu.ts` labels those items
 *    from the `menu` group below.
 * 3. **The `E-*` messages are not here either.** `projectIO.ts` and the IPC guards in `main.ts`
 *    throw codes that the renderer maps to text; they are a contract between processes, not a
 *    label, and they stay as they are.
 *
 * Keys stay in Spanish, like the web catalog's: they are identifiers, not text anybody reads.
 */
export const en = {
  /** Native menu (`menu.ts`). On macOS the role submenus are the OS's and use none of these. */
  menu: {
    preferencias: 'Preferences…',
    /** Every product this owner ships has an About dialog (LILA-381). On macOS it replaces the
     * app menu's `{ role: 'about' }`; on Windows/Linux it sits at the end of File, before Quit. */
    acercaDe: 'About Lila Modeler',
    /** The «Open Recent» submenu when there is no recent project yet; shown disabled. */
    ninguno: 'None',
    archivo: 'File',
    nuevoProyecto: 'New project',
    abrirProyecto: 'Open project…',
    /** Second opener for the `.lila` container: the only one Windows and Linux can use (ADR-027). */
    abrirProyectoArchivo: 'Open project file (.lila)…',
    /** A `.bpmn`/`.xml` from another tool (#591): opens as a diagram, not as a project. */
    importarBpmn: 'Import BPMN…',
    abrirReciente: 'Open recent',
    guardarProyecto: 'Save project',
    guardarComo: 'Save as…',
    /** «Save as» writes a `.lila` (ADR-027); the folder (ADR-018) stays one entry away. */
    guardarComoCarpeta: 'Save as folder…',
    /** The repository's catalog entries (#742): same texts as the web catalog's. */
    catalogo: 'Catalog…',
    raci: 'RACI matrix…',
    registroRiesgos: 'Risk register…',
    mapaRiesgos: 'Risk heatmap…',
    matrizRiesgos: 'Risk–control matrix…',
    registrosCalidad: 'Quality records…',
    kpis: 'KPIs',
    tablas: 'Tables…',
    texto: 'Read as text…',
    arbolProcesos: 'Process tree…',
    organigrama: 'Organization chart…',
    fichaProceso: 'Process card…',
    versiones: 'Versions…',
    compararVersiones: 'Compare with a version…',
    sipoc: 'SIPOC…',
    resumenRepositorio: 'Repository summary',
    deshacerCatalogo: 'Undo last catalog change',
    /** #797: shows the repository's first map (RM-02 § 1.1); same text as the web catalog's. */
    abrirElMapa: 'Open the map',
    mapas: 'Open map…',
    /** The tooltip of those entries on a loose diagram, which has no catalog. */
    necesitaProyecto: 'Needs a project: save this diagram as a project first.',
    /** Diagram export (#451): the image of the canvas, not the project. Print is ⌘P. */
    exportarSvg: 'Export diagram as SVG…',
    exportarPng: 'Export diagram as PNG…',
    exportarPdf: 'Export diagram as PDF…',
    exportarDocx: 'Export process document (Word)…',
    exportarHtml: 'Export process document (HTML)…',
    imprimir: 'Print…',
    /** The View and Simulation menus (#413): same texts as `S.atajos` in the web catalog. */
    vista: 'View',
    paleta: 'Command palette',
    modoModelar: 'Model',
    modoSimular: 'Simulate',
    modoResultados: 'Results',
    simulacion: 'Simulation',
    ejecutar: 'Run simulation',
    /** The Help menu: on macOS it also carries the system's menu search (⇧⌘/). */
    ayuda: 'Help',
    documentacion: 'Documentation',
    reportarProblema: 'Report a problem…',
    /**
     * Windows and Linux only (#566): the items macOS builds from a role and localises itself, and
     * that Electron would otherwise label in English there. Same words as Electron's, sentence case.
     */
    editar: 'Edit',
    deshacer: 'Undo',
    rehacer: 'Redo',
    cortar: 'Cut',
    copiar: 'Copy',
    pegar: 'Paste',
    eliminar: 'Delete',
    seleccionarTodo: 'Select all',
    ventana: 'Window',
    minimizar: 'Minimize',
    cerrarVentana: 'Close',
    pantallaCompleta: 'Toggle full screen',
    herramientasDesarrollo: 'Toggle developer tools',
    salir: 'Exit',
  },
  /** The names of the file-type filters in the native Open and Save dialogs (`main.ts`, #566). */
  dialogos: {
    proyectoLila: 'Lila Modeler project',
    diagramaBpmn: 'BPMN diagram',
    /** The export save dialog (`exportacion.ts`, #564): its title and one filter per file type. */
    exportar: 'Export',
    tipoSvg: 'SVG image',
    tipoPng: 'PNG image',
    tipoPdf: 'PDF document',
    tipoDocx: 'Word document',
    tipoHtml: 'Web page',
    tipoXlsx: 'Excel workbook',
    tipoCsv: 'CSV file',
    tipoJson: 'JSON file',
    adjuntar: 'Attach a file',
    adjuntables: 'Files that can be attached',
    guardarCopia: 'Save a copy',
    archivoAdjunto: 'Attached file',
  },
  /** `lila:stageAttachment` (#938): why a file was not attached. */
  adjunto: {
    demasiadoGrande: (bytes: number) => `The file is too large (at most ${bytes} bytes).`,
    tipoNoPermitido: 'Files with this extension cannot be attached.',
    sinExtension: 'The file name has no extension.',
    vacio: 'The file is empty.',
    nombre: 'The file name is too long or holds characters it cannot have.',
    ilegible: 'The file could not be read.',
    noPreparado: 'The file could not be copied; nothing was attached.',
    /** `lila:writeProject` (#948): a staged file that is gone. Both arguments come quoted. */
    perdido: (nombre: string, documentos: string) =>
      `The attached file ${nombre} can no longer be read (used by: ${documentos}). Nothing was saved. Attach the file again, or remove the attachment, and then save.`,
    noConservado:
      'The attached files this save removes could not be copied first, and without that copy the removal could not be undone. Nothing was saved. Check that the disk is not full and that Lila Modeler may write to its own data folder, then save again.',
    yMas: (n: number) => `and ${n} more`,
    /** Open, export and read (#939). No path in any of them. */
    falta: 'The attached file is not included in this project, or it cannot be read.',
    distinto: 'The attached file is damaged: it is not the one the document describes.',
    noAbrible: 'Files with this extension are not opened from here.',
    noMarcado: 'The file could not be marked as downloaded, so it was not opened. Use "Save a copy" instead.',
    destino: 'The copy was not written: the chosen place is the open project, or is not a file. Choose another one.',
    noAbierto: (detalle: string) => `The system could not open the file: ${detalle}`,
    noEscrito: (codigo: string) => `The copy of the file could not be written (${codigo}).`,
  },
  /** #1099: the Help entry there while Studio is the stored interface. Its own group: `menu` is pinned to the letter. */
  estudio: {
    abrirClasica: 'Open in the classic interface',
  },
  /** Close-with-unsaved-changes dialogs (`closeGuard.ts`, shown by `main.ts`). */
  cierre: {
    /** Buttons, in the order `closeDialogOptions` lays them out: `defaultId` 0, `cancelId` 2. */
    guardar: 'Save',
    descartar: 'Discard',
    cancelar: 'Cancel',
    mensaje: 'There are unsaved changes.',
    detalle: 'Do you want to save the changes before closing?',
    /** Second dialog: the save the user asked for did not go through, so the window stays open. */
    parcialMensaje: 'The diagram was saved.',
    parcialDetalle: 'Scenarios and simulation runs are still unsaved. Use “Save as…” to save the complete project. The window will stay open.',
    errorMensaje: 'Could not save.',
    errorDetalle: 'Closing was cancelled so no changes are lost. Try saving manually again.',
  },
  /** Update notice on launch (`updateCheck.ts`, #487). Buttons: `defaultId` 0, `cancelId` 1. */
  actualizacion: {
    descargar: 'Download',
    despues: 'Later',
    mensaje: (version: string) => `Lila Modeler ${version} is available.`,
    detalle: (actual: string) => `You have version ${actual}. “Download” opens the release page in your browser.`,
  },
  /** Launch offer of the autosave copy (`recovery.ts`, #459). Buttons: `defaultId` 0, `cancelId` 1. */
  recuperacion: {
    restaurar: 'Restore',
    descartar: 'Discard',
    mensaje: 'Lila Modeler did not close properly.',
    detalle: (cuando: string) => `There are unsaved changes from ${cuando}. Restore them? The restored project is not saved until you choose where with “Save as…”.`,
  },
  /** #1271: a copy that Restore could not open: why, and where it is now. */
  copiaGuardada: {
    masNueva: (version: number) =>
      `The recovery copy of the last session declares format version ${version}, which this version of Lila Modeler cannot read (a newer one may have written it).`,
    danada: 'The recovery copy of the last session could not be read; it may be damaged.',
    noAbierta: 'The recovery copy of the last session could not be opened.',
    sinConfirmar: 'Lila Modeler cannot tell whether the recovery copy of the last session was opened.',
    enEspera: 'The recovery copy of the last session is still being opened, and there are new changes on screen to autosave.',
    sinLeer: 'The recovery copy of the last session could not be read from disk (permissions or a disk error).',
    guardada: (ruta: string) => `It was not deleted. It is kept here:\n${ruta}`,
    yaNoEsta: (ruta: string) => `It is no longer where it was:\n${ruta}`,
    enSuSitio: (ruta: string) =>
      `It was not changed. It stays here and will be offered again the next time you open Lila Modeler:\n${ruta}\n\nAutosave is off until then, so save your work yourself.`,
  },
  /** #817: a restored copy whose source (`recovery-source.json`, RM-04 § 11) is gone or is now another project. */
  recuperacionOrigen: {
    perdido: (ruta: string) =>
      `The restored work came from ${ruta}, which is no longer there or is now another project. The restored copy holds the document only: files the original kept beside it (attachments, maps, entries this version does not read) are not included.`,
    /** #948: attached files that neither the source nor the staging folder has. */
    sinAdjuntos: (nombres: string) =>
      `These attached files are not included: ${nombres}. The documents still name them: attach the files again, or remove the attachments.`,
  },
  /** #951: an archive entry that does not match its CRC-32 (`E-ARCHIVO-DANADO`). */
  archivoDanado: (entrada: string) =>
    `The .lila file is damaged: ${entrada} does not match its checksum. Nothing was changed. Open a backup or a recovery copy, or ask for the file again. To rescue the other files: unzip a copy, remove from the folder that file and any other that unzip reports as damaged, and open the folder as a project (if it does not open, try each folder inside "processes").`,
  /** #977: a write to a folder on Windows refused for its names; `list` is quoted names. */
  nombresWindows: (list: string, more: number) =>
    `Nothing was written. Windows cannot use these names in a folder: ${list}${more > 0 ? ` and ${more} more` : ''} (reserved names such as CON or NUL, a final dot or space, or < > : " | ? *). Rename them, or save the project as a .lila file, which keeps them.`,
  noEsArchivo: (file: string) => `${file} is not a regular file (it is a folder, a device, a pipe or a socket), so it was not opened.`,
  /** #1172: the folder was moved or deleted while it was being saved; `wrote`: files had been replaced. */
  carpetaDesaparecida: (folder: string, wrote: boolean) =>
    `The folder was moved or deleted while it was being saved, so the save did not finish: ${folder}. ${wrote ? 'If it is elsewhere now, it may hold both new and old files.' : 'Nothing was saved.'} Use Save as to keep your work.`,
  /** #1056: a save refused because of the version of the `.lila` it would replace. */
  archivoMasNuevo: (archivo: string, version: number) =>
    `Nothing was written: "${archivo}" declares format version ${version}, which this version of Lila Modeler cannot read (a newer one may have written it). Save under another name.`,
  /** #1191: a save refused over a measurement file (`UnreadableMeasurementsError`). */
  medicionesIlegibles: (archivo: string, contenedor: string) =>
    `Nothing was saved: the measurement file ${archivo} in ${contenedor} cannot be read, and saving would lose what is in it or your measurements of that KPI. Repair or remove that file, then use Save As.`,
  /** #1191: asked before a copy that would leave behind measurements the project on screen does not have. */
  medicionesSinCargar: {
    mensaje: 'The copy will not have the latest measurements',
    detalle: (archivos: string, contenedor: string) =>
      `Repaired or changed in ${contenedor} after Lila read it: ${archivos}.\n\nThe copy gets only the measurements you have on screen, and ${contenedor} keeps its own. To get those, open that project again: changes you have not saved are lost.`,
    guardar: 'Save without them',
    cancelado: (archivos: string, contenedor: string) =>
      `Nothing was saved: the project on screen does not have the measurements that ${contenedor} has now in ${archivos}. Open that project again to get them, or use Save As to save without them.`,
  },
  /** #817: a copy refused because of the folder the project was opened from (`keptEntries.ts`, `CopySourceError`). */
  copiaOrigen: {
    noCopiable: (entrada: string, origen: string) =>
      `The copy was not saved: "${entrada}" in ${origen} could not be read, or its name cannot be copied (see the problems shown when the project was opened). Nothing was written. Fix or rename it there, then save again.`,
    cambiado: (entrada: string, origen: string) =>
      `The copy was not saved: "${entrada}" changed or disappeared in ${origen}, where the project was opened from, while it was being copied. Nothing was written. Check that folder, then save again.`,
    symlink: (entrada: string, origen: string) =>
      `The copy was not saved: "${entrada}" in ${origen} is a symbolic link or goes through one, and Lila does not follow links. Nothing was written. Put the file itself there, then save again.`,
  },
} as const;
