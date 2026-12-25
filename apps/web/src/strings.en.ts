/**
 * Base catalog of the web app's UI texts (LILA-066, made the base language in LILA-210).
 *
 * Everything a person reads in the app — button and field labels, `title`/`aria-label`/
 * `placeholder`, error and warning messages, and the texts painted over the canvas — comes from
 * here. `strings.test.ts` is the acceptance test: it re-reads the `.tsx`/`.ts` files of
 * `apps/web/src` with the TypeScript parser and fails if a UI literal shows up outside the
 * catalogs.
 *
 * This file is the **base language**: it defines the shape (`Strings`, in `strings.types.ts`) and
 * every translation — today `strings.es.ts` — is annotated with that type, so `tsc` refuses a
 * translation that forgets a key or invents one. Adding a text is: write it here, then translate
 * it there.
 *
 * Four decisions that explain the shape of the object:
 *
 * 1. **A plain object, no i18n framework.** `S.escenario.guardar` is a named constant that
 *    typechecks, not a dotted string key looked up at runtime; `i18n.ts` is 60 lines of store and
 *    `useStrings()` hands the right catalog to the component.
 * 2. **Texts with parameters are functions**, not templates with placeholders:
 *    `S.resultados.corridas(n)` typechecks, and plural or gender is decided here — per language —
 *    and not in the view.
 * 3. **Grouped by view or module**, named after the file that uses it. No generic keys (`text1`):
 *    the name says where the text is read.
 * 4. **Keys stay in Spanish** (`app.guardar`, `escenario.seccionCorrida`). They are identifiers,
 *    not text: renaming ~380 of them would touch every component for no reader's benefit.
 *
 * What is **not** here, on purpose:
 *
 * - Engine messages (`packages/engine`): catalog § 17 of `docs/SEMANTICS.md` rules, and the web
 *   shows them exactly as they arrive so the same error does not get two spellings. Since #280
 *   the engine is *asked* for them in the active locale (`{ locale }` on `validate`,
 *   `validateScenario`, `parseScenario`, `simulate`, `compare`), so «as they arrive» and «in the
 *   user's language» are the same thing — but they are still not written here.
 * - The Bizagi result column names (`Id`, `Name`, `Type`, `From`, `To`, `Metric`): they live in
 *   `S.resultados.columnas` so they are read from here, but `docs/BIZAGI_PARITY.md` (rule 4 of
 *   `BACKLOG.md`) rules their value and they are **identical in every language**.
 * - The scenario JSON Schema keys (`run`, `calendars`, `capacity`, …): they are the name of the
 *   field in the file, not a label; `docs/SCENARIO_FORMAT.md` is their spelling.
 */

import { versionesEn } from './versiones/textos.en';
import { calidadEn } from './calidad/textos.en';

/** Weekdays of the calendar format, in canonical order (`CalendarEditor.DIAS`). */
const DIAS_SEMANA = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export const startupEn = { loading: 'Opening your workspace…', error: 'Lila Modeler could not finish starting. Please reload to try again.', reload: 'Reload' };

export const en = {
  startup: startupEn,
  /* ------------------------------------------------------------------ *
   * App shell (`App.tsx`)
   * ------------------------------------------------------------------ */
  app: {
    /** Product name in the top-bar lockup (`.identidad`, design 2d); hidden in Electron, where
     * the OS title bar already carries it. */
    marca: 'Lila Modeler',
    /** Label of each mode of the top bar; the id comes from `ids.ts` (`MODO_IDS`). */
    modos: {
      modelar: 'Model',
      simular: 'Simulate',
      resultados: 'Results',
    },
    /** Label of each tab of the right panel; the id comes from `ids.ts` (`PESTANA_IDS`). */
    pestanas: {
      propiedades: 'Properties',
      documentacion: 'Documentation',
      simulacion: 'Simulation',
    },

    /** Visible name of each built-in theme (`src/theme/themes/*.json`). */
    temas: { 'lila-light': 'Lila Light', 'lila-dark': 'Lila Dark', 'eva-01': 'Eva-01', papel: 'Paper', tieso: 'Tieso', akira: 'Akira', montana: 'Montana' },
    /** Visible name of each density; the id (`ids.ts`) is what goes to `localStorage`. */
    densidades: { compacta: 'Compact', normal: 'Normal', comoda: 'Comfortable' },
    /** The name as the status bar reads it («Comfortable density»). */
    densidadNombre: (id: string): string =>
      ({ compacta: 'Compact', normal: 'Normal', comoda: 'Comfortable' })[id] ?? id,

    /** Default name of a new project and of the one the app ships with. */
    proyectoNuevo: 'My project',
    proyectoDemo: 'Sample order',

    /** Top bar: project identity and save state. */
    sinGuardar: 'Unsaved',
    guardado: 'Saved',

    /** Browser «File» menu (in Electron it is the native menu). */
    menuArchivo: 'File',
    nuevo: 'New',
    abrir: 'Open',
    guardar: 'Save',
    guardarComo: 'Save as',
    /** A `.bpmn`/`.xml` from another tool (#591), opened as the current diagram. */
    importarBpmn: 'Import BPMN…',
    exportarBpmn: 'Export .bpmn',
    /** Diagram export (#451): downloads on the web; PDF is the browser's print dialog. */
    exportarSvg: 'Export diagram as SVG',
    exportarPng: 'Export diagram as PNG',
    /** Process document (#454): Word or a single HTML page, like Bizagi's «Publish to Word». */
    exportarDocx: 'Export process document (Word)',
    exportarHtml: 'Export process document (HTML)',
    imprimirPdf: 'Print / Save as PDF…',
    tituloNuevo: 'New project',
    tituloAbrir: 'Open project',
    tituloGuardar: 'Save project',
    tituloGuardarComo: 'Save as',

    /**
     * Desktop «File» menu (#411): same `<details className="menu-archivo">` as the browser, but
     * these entries mirror the native menu bar word for word (`apps/desktop/src/strings/en.ts`),
     * because the owner reads both and they must agree. The native menu (and its accelerators)
     * stays; this is only about the owner finding the same actions inside the window too.
     */
    menuEscritorio: {
      nuevoProyecto: 'New project',
      abrirProyecto: 'Open project…',
      abrirProyectoArchivo: 'Open project file (.lila)…',
      importarBpmn: 'Import BPMN…',
      abrirReciente: 'Open recent',
      // QA of #432 (N1): word for word with the native menu's own empty state
      // (`apps/desktop/src/strings/en.ts`'s `menu.ninguno`), not a longer paraphrase.
      ninguno: 'None',
      guardarProyecto: 'Save project',
      guardarComo: 'Save as…',
      guardarComoCarpeta: 'Save as folder…',
      exportarSvg: 'Export diagram as SVG…',
      exportarPng: 'Export diagram as PNG…',
      exportarPdf: 'Export diagram as PDF…',
      exportarDocx: 'Export process document (Word)…',
      exportarHtml: 'Export process document (HTML)…',
      imprimir: 'Print…',
    },

    /** The bar's search button: it opens the command palette (#410). */
    buscar: 'Search activity',
    buscarPista: 'Search activity…',

    deshacer: 'Undo',
    rehacer: 'Redo',
    ajustes: 'Settings',
    cancelar: 'Cancel',

    /** Primary action and its progress. */
    ejecutar: 'Run simulation',
    preparando: 'Preparing…',
    replicacion: (actual: number, total: number): string => `Replication ${actual} of ${total}`,
    porCiento: (n: number): string => `${n} %`,

    /** Detachable scenario window (design 2c): toggle in the top bar and the docked panel's stand-in. */
    escenarioAcoplado: 'Scenario docked ↗',
    escenarioDesacoplado: 'In its own window',
    acoplar: 'Dock',
    enVentanaAparte: 'Scenario in its own window ↗',
    mostrarVentana: 'Show',
    ventanaBloqueada: 'The browser blocked the scenario window. Allow pop-ups for this site to detach it.',
    acercaBloqueada: 'The About window was blocked; allow pop-ups for this site.',
    tituloVentanaEscenario: (nombre: string): string => `Scenario ${nombre} — Lila Modeler`,
    /** Detachable Results window (#395): same toggle and stand-in as the scenario's. */
    resultadosAcoplados: 'Results docked ↗',
    resultadosDesacoplados: 'Results in their own window',
    resultadosEnVentana: 'Results in another window ↗',
    resultadosBloqueada: 'The browser blocked the Results window. Allow pop-ups for this site to detach it.',
    tituloVentanaResultados: 'Results — Lila Modeler',

    /** Canvas zoom controls. */
    acercar: 'Zoom in',
    alejar: 'Zoom out',
    ajustarPantalla: 'Fit to screen',

    /** Unsaved changes dialog. */
    reemplazoTitulo: 'Unsaved changes',
    reemplazoTexto: (proyecto: string): string =>
      `Save the changes to ${proyecto} before continuing, or discard them.`,
    guardarYContinuar: 'Save and continue',
    descartar: 'Discard',

    /** Loss dialog when exporting or saving (LILA-192). */
    perdidaVerbo: { exportar: 'Export', guardar: 'Save' },
    perdidaTitulo: (n: number): string =>
      `${n} ${
        n === 1
          ? 'reference the original file already had broken will be lost'
          : 'references the original file already had broken will be lost'
      }`,
    perdidaTexto: (guardando: boolean): string =>
      `The editor can only write back what it could read, so the ${
        guardando ? 'saved' : 'downloaded'
      } .bpmn will not carry them:`,
    perdidaConfirmar: (verbo: string): string => `${verbo} anyway`,

    /** Settings dialog. The endonym of each language is the same in every catalog. */
    idioma: 'Language',
    idiomaAuto: 'System default',
    idiomas: { en: 'English', es: 'Español' },
    apariencia: 'Appearance',
    tema: 'Theme',
    densidad: 'Density',
    cerrar: 'Close',
    /** Settings → About Lila Modeler (LILA-381): closes Settings and opens the About dialog. */
    acercaDe: 'About Lila Modeler',
    /** Settings header, File menu, ⌘K and desktop Help (#651): GitHub's bug form, prefilled. */
    reportarProblema: 'Report a problem…',

    /** Validation chips over the canvas and counters of the status bar. */
    irAlPrimerProblema: 'Go to the first element with problems',
    /** #722: a validation-list entry that goes to its element. */
    irAlProblema: 'Go to the element in the diagram',
    errores: (n: number): string => `${n} ${n === 1 ? 'error' : 'errors'}`,
    avisos: (n: number): string => `${n} ${n === 1 ? 'warning' : 'warnings'}`,

    /** Results mode and Compare mode with nothing to show yet. */
    sinResultados: 'Simulate the current revision to see results.',
    sinCorridaActual: 'There is no current run for the selected scenario.',
    corridaResumen: (
      escenario: string,
      modelRevision: number,
      scenarioRevision: number,
      semilla: string,
      moneda: string,
    ): string =>
      `${escenario} · revision ${modelRevision}/${scenarioRevision} · seed ${semilla} · ${moneda}`,

    /** «Simulation» tab of the right panel. */
    escenario: 'Scenario',
    errorSimular: (mensaje: string): string => `Could not simulate: ${mensaje}`,
    /** Name of the main bottleneck: the id is added only when it adds something (#226). */
    nombreDeCuello: (nombre: string, id: string): string => `${nombre} (${id})`,

    /** Diagram tabs, bottom left. */
    cerrarDiagrama: 'Close diagram',
    cerrarArchivo: (archivo: string): string => `Close ${archivo}`,
    /** Divider between the canvas and the right panel (design 2a). */
    redimensionarPanel: 'Resize the right panel',
    /** Divider between the left column and the canvas (#406). */
    redimensionarIzquierda: 'Resize the left column',
    /**
     * Panel visibility toggles, top bar right (#412): the region names label the buttons and the
     * items of the «View» menu that replaces them in narrow windows; the titles carry the key.
     */
    vista: 'View',
    /** Group of align and distribute buttons on the canvas, in Model (#453). */
    alinear: 'Align and distribute',
    regiones: {
      izquierda: 'Left column',
      derecha: 'Right panel',
      diagramas: 'Diagram tabs',
      estado: 'Status bar',
      dock: 'Results table',
    },
    tituloRegiones: {
      izquierda: 'Show or hide the left column',
      derecha: 'Show or hide the right panel',
      diagramas: 'Show or hide the diagram tabs',
      estado: 'Show or hide the status bar',
      dock: 'Show or hide the results table',
    },
    /** The status bar toggle while an error keeps the bar on screen (#412). */
    tituloEstadoForzado: 'Show or hide the status bar — it stays while it shows an error',

    /** Status bar. */
    semilla: (valor: string): string => `Seed ${valor}`,
    /** Unknown seed: the scenario does not resolve or does not declare one. */
    sinValor: '—',
    densidadEstado: (nombre: string): string => `${nombre} density`,
    zoom: (porCiento: number): string => `Zoom ${porCiento} % · fit`,
    cambioExterno: 'The file changed outside Lila',
    recargarCambioExterno: 'Reload',
    mantenerMios: 'Keep mine',
    /** #1045: a delete dialog whose target changed, or went, behind it. */
    confirmarCambio: 'The project changed while this was open. This is what will be deleted or changed now: check it and confirm again.',
    confirmarPerdido: (nombre: string): string => `«${nombre}» is no longer in the project. Nothing was changed.`,
    datosDelPoolPerdidos: 'Deleting the only pool removed the data of its process (name, documentation, references). Undo brings it back.',
    cerrarAvisoPool: 'Close',
    diagramaSuelto: 'Loose diagram: scenarios and runs are not saved until «Save as»',
    perdidaAlExportar: (n: number, lista: string): string =>
      `${n} ${n === 1 ? 'element or reference' : 'elements or references'} will be lost on export: ${lista}`,
    avisosAlImportar: (n: number): string =>
      `${n} ${
        n === 1 ? 'warning' : 'warnings'
      } on import; review the diagnosis before simulating or exporting`,
    errorAbrirDiagrama: (mensaje: string): string => `Could not open the diagram: ${mensaje}`,
    errorTema: (mensaje: string): string => `Could not load the theme: ${mensaje}`,

    /** I/O errors of the shell. */
    errorTemaHttp: (estado: number): string => `the server answered ${estado}`,
    errorModeladorNoListo: 'The modeler is not ready yet.',
    errorModeloCambio: 'The model changed while saving. Save the current revision again.',
    exportacionOcupada: 'Another export, save or process switch is still running. Export again when it finishes.',
    formularioSinGuardar: 'Saved without what is still typed in the open form, which could not be recorded: it says why. Record it or cancel it there.',
    guardadoOcupado: 'An export, save or process switch is still running. Save again when it finishes.',
    errorProyectoCambio:
      'The project changed while the file was opening. Your changes are kept; open it again.',
    errorRecienteAusente: 'That project is no longer in its folder; it was removed from recents.',
    versionesProyectoCambio: 'The project changed meanwhile. Nothing was changed; try again.',
    versionesEnSuelto: 'A loose diagram has no versions. Save it as a project first.',
    errorAbrirOcupado: (archivo: string): string =>
      `"${archivo}" was not opened: another operation is in progress. Open it again when it finishes.`,
    /** The autosave copy offered at launch could not be read (#459); it is deleted. */
    errorCopiaRecuperacion: (mensaje: string): string =>
      `The recovery copy of the last session could not be opened and was discarded: ${mensaje}`,
    errorEscenarioDesconocido: (ruta: string): string => `unknown scenario: ${ruta}`,
    problemaDeArchivo: (archivo: string, mensaje: string): string => `${archivo}: ${mensaje}`,
    avisoCodificacion: (archivo: string, tipo: 'assumed' | 'mismatch' | 'replaced', leido: string, declarado = 'UTF-8'): string =>
      tipo === 'assumed' ? `${archivo} is not UTF-8 and declares no encoding; it was read as ${leido}. Check the accented names.`
      : tipo === 'mismatch' ? `${archivo} declares the encoding ${declarado}, which does not match its bytes; it was read as ${leido}. Check the accented names.`
      : `${archivo} has bytes that are not valid ${leido}; they were replaced by U+FFFD. Check the names.`,
    /**
     * #92 (owner decision 4 of #127): a `.lila` opened in the browser kept entries beside its
     * document: attached files (#940), and what this version does not interpret. Saving to a file writes them back; the `localStorage` recovery copy cannot.
     */
    avisoEntradasSinRecuperacion: (archivos: string): string =>
      `This browser\u2019s automatic recovery will not include these files: ${archivos}. They are kept when you save to a file.`,
    /** #948: files a save could not write, and files it holds with other bytes. `archivos`: `"name" ("document", …)`, quoted. */
    adjuntosNoIncluidos: (archivos: string): string =>
      `Saved without these attached files, which could not be found: ${archivos}. Attach them again, or remove the attachments.`,
    adjuntosDanados: (archivos: string): string =>
      `These attached files are damaged in the saved project: ${archivos}. Attach the right files again.`,
    /**
     * #819: after a reload, the kept entries of the project (#818) did not all come back; Save asks
     * before writing a file without them. `lista`: up to ten names, then `faltantesMas`.
     */
    faltantesTitulo: 'This copy will be missing files',
    faltantesTexto: (lista: string): string =>
      `The project was reloaded and the files it kept beside its document could not be restored: ${lista}. The file you save now will not include them. To keep them, cancel and open the original .lila again.`,
    faltantesMas: (n: number): string => `and ${n} more`,
    /** The catalog objects whose bytes did not come back: an unchanged one is rewritten canonically. */
    faltantesObjetos: (n: number): string => n === 1
      ? '1 catalog object may be saved in standard formatting instead of the formatting it had in the file.'
      : `${n} catalog objects may be saved in standard formatting instead of the formatting they had in the file.`,
    faltantesConfirmar: 'Save without them',
  },

  /* ------------------------------------------------------------------ *
   * Desktop welcome (`Bienvenida.tsx`, artboard 08)
   * ------------------------------------------------------------------ */
  bienvenida: {
    titulo: 'Welcome',
    nombre: 'Lila Modeler',
    subtitulo: (version: string): string => `v${version} · open source · BPMN 2.0`,
    empezar: 'Get started',
    abrirLila: 'Open project (.lila)…',
    abrirLilaPista: 'a project file with its scenarios and saved runs',
    abrirCarpeta: 'Open project folder',
    abrirCarpetaPista: 'a folder with model.bpmn',
    nuevo: 'New process',
    nuevoPista: 'creates an empty .bpmn',
    // #458: one row per public example (`docs/EXAMPLES_POLICY.md`), keyed by `Ejemplo['id']`
    // (`ejemplos.ts`) so `strings.test.ts` (LILA-210) catches a catalog and a gallery that drift.
    ejemplosTitulo: 'Examples',
    ejemplos: {
      pedido: { titulo: 'Restaurant order', pista: 'Counter service with AS-IS / TO-BE scenarios' },
      // QA of #505, N5/M1: name these as reconstructions, matching `examples/bizagi-levels/
      // README.md`, but in one short line — a longer one forced `.bienvenida-izq` to its
      // `white-space: nowrap` min-content width and crushed the right column (QA must-fix M1).
      'bizagi-level-1': { titulo: 'Bizagi level 1', pista: "Reconstruction of Bizagi's tutorial: routes only" },
      'bizagi-level-2': { titulo: 'Bizagi level 2', pista: "Reconstruction of Bizagi's tutorial: adds processing times" },
      'bizagi-level-3': { titulo: 'Bizagi level 3', pista: "Reconstruction of Bizagi's tutorial: adds three nurses" },
      'bizagi-level-4': { titulo: 'Bizagi level 4', pista: "Reconstruction of Bizagi's tutorial: adds shifts" },
      'mm1-rho08': { titulo: 'M/M/1 queue (ρ=0.8)', pista: 'Single-server queue validated against Erlang C' },
      mm3: { titulo: 'M/M/3 queue (ρ=0.8)', pista: 'Three-server queue validated against Erlang C' },
    },
    documentacion: 'Documentation',
    repositorio: 'Repository',
    recientes: 'Recent',
    sinRecientes: 'No recent projects yet. Open one or start from one of the examples.',
    novedades: (version: string): string => `What's new in ${version}`,
    notasVersion: 'Release notes',
    tema: (tema: string, densidad: string): string => `${tema} theme · ${densidad}`,
    cambiarApariencia: 'change in Settings → Appearance',
  },

  /* ------------------------------------------------------------------ *
   * Settings → Appearance (`settings/Apariencia.tsx`, LILA-114)
   * ------------------------------------------------------------------ */
  apariencia: {
    nombre: 'Theme name',
    /** A built-in theme is not edited: the first edit lands on this copy. */
    copia: (nombre: string): string => `${nombre} (copy)`,
    duplicar: 'Duplicate',
    restablecer: 'Reset',
    exportar: 'Export',
    importar: 'Import',
    eliminar: 'Delete',
    integrado: 'Built-in',
    delUsuario: 'Mine',
    /** The tag of each theme card (#441), singular where `integrado`/`delUsuario` name a group. */
    tarjetaIntegrado: 'Built-in',
    tarjetaDelUsuario: 'Mine',
    muestraTexto: 'Text on surface',
    muestraSecundario: 'Secondary text',
    muestraBoton: 'Accent',
    /** Following the system's light/dark scheme (#472). */
    seguirSistema: 'Follow the system theme',
    seguirSistemaAyuda: 'Switches between the light and dark theme below when your system changes mode.',
    temaClaro: 'Light theme',
    temaOscuro: 'Dark theme',
    /** One-time prompt the first time the theme switches on its own (#472). */
    avisoTitulo: 'Theme changed',
    avisoTexto: (tema: string, oscuro: boolean): string =>
      `The theme changed to ${tema} because your system switched to ${oscuro ? 'dark' : 'light'} mode. Keep it automatic?`,
    mantener: 'Keep',
    apagar: 'Turn off',

    /**
     * Label of each group of the editor, by token prefix. They are the same groups
     * `theme/tokens.ts` lists the 40 tokens with; the order comes from that list, not from this
     * object.
     */
    grupos: {
      bg: 'Base',
      border: 'Base',
      shadow: 'Base',
      fg: 'Text',
      accent: 'Accents',
      status: 'States',
      canvas: 'Canvas and diagram',
      diagram: 'Canvas and diagram',
      sim: 'Simulation',
      risk: 'Risk bands',
      font: 'Typography',
      density: 'Typography',
    } as Record<string, string>,
    color: (token: string): string => `Color of ${token}`,
    hex: (token: string): string => `Hex of ${token}`,
    tamanoBase: 'Base size (px)',
    /**
     * Families the app ships with (`#238`), plus «System» so it depends on none. `valor` is the
     * token value verbatim: a list of CSS families with its fallback.
     * ponytail: there is no font editor nor loading of system families; ceiling: if needed, a
     * `<datalist>` with `queryLocalFonts()` where the browser allows it.
     */
    fuentes: [
      { nombre: 'Archivo', valor: 'Archivo, Inter, system-ui, sans-serif' },
      { nombre: 'JetBrains Mono', valor: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" },
      { nombre: 'System', valor: 'system-ui, sans-serif' },
    ],

    /** Errors of importing someone else's JSON; they are read inside the dialog, nothing applied. */
    errorImportar: (mensaje: string): string => `The theme was not imported. ${mensaje}`,
    errorJson: 'The file is not valid JSON.',
    errorForma: 'The file is not a Lila Modeler theme: expected { "name": …, "tokens": { … } }.',
    errorNombre: 'The theme has no name ("name").',
    errorToken: (token: string): string => `The token "${token}" does not exist in Lila Modeler.`,
    errorValor: (token: string): string => `The token "${token}" has no text value.`,
    errorHex: (token: string, valor: string): string =>
      `The token "${token}" is a color and "${valor}" is not a hex (#rgb, #rrggbb or #rrggbbaa).`,
    errorDensidad: (valor: string): string =>
      `The density "${valor}" does not exist: use compacta, normal or comoda.`,
  },

  /* ------------------------------------------------------------------ *
   * Settings dialog shell (`settings/Ajustes.tsx`, artboard 09, #407)
   * ------------------------------------------------------------------ */
  ajustes: {
    /** Nav tab labels, left column (`role="tablist"`). */
    secciones: {
      general: 'General',
      apariencia: 'Appearance',
      atajos: 'Shortcuts',
    },
    /** Column headers of the Shortcuts table. */
    accion: 'Action',
    tecla: 'Key',
    /** General → «Advanced» switch (#447) and the text beside it. */
    avanzado: 'Advanced',
    avanzadoAyuda: 'Show BPMN element ids next to names',
  },

  /* ------------------------------------------------------------------ *
   * Shape palette (`Paleta.tsx`)
   * ------------------------------------------------------------------ */
  paleta: {
    filtrar: 'Filter shapes',
    modoCompacto: 'Compact mode',
    entrarCompacto: 'Compact mode (icons only)',
    salirCompacto: 'Leave compact mode',
    arrastrar: 'drag',
    piePrefijo: 'Drag to the canvas or press ',
    pieTecla: 'Enter',
    pieSufijo: ' to insert',
    sinCoincidencias: (filtro: string): string => `No shape matches «${filtro}».`,
    /** Title of a boundary event or a lane while nothing fitting is selected (#456). */
    requiereActividad: (figura: string): string => `${figura}: select a task or a sub-process to attach it to`,
    requiereContenedor: (figura: string): string => `${figura}: add a pool first`,
    /** Title of the pool inside a collapsed sub-process (#721): a sub-process holds no pools. */
    poolSoloEnPrincipal: (figura: string): string => `${figura}: pools belong to the main diagram, not inside a sub-process`,
    /** The lane tool waiting for a click on a pool (#580); Escape cancels. */
    eligePool: 'Click the pool or lane to add the lane to. Esc cancels.',
    /** The ⌘K command palette (`PaletaComandos.tsx`, #410); its actions reuse the bar's labels. */
    comandos: {
      titulo: 'Command palette',
      pista: 'Search elements, scenarios, modes and actions',
      sinResultados: (consulta: string): string => `Nothing matches «${consulta}».`,
      grupos: { elementos: 'Elements', escenarios: 'Scenarios', modos: 'Modes', acciones: 'Actions', objetos: 'Catalog' },
    },
    grupos: {
      eventosInicio: 'Start events',
      eventosIntermedios: 'Intermediate events',
      eventosFin: 'End events',
      eventosBorde: 'Boundary events',
      actividades: 'Activities',
      compuertas: 'Gateways',
      datos: 'Data',
      artefactos: 'Artifacts',
      poolsYCarriles: 'Pools and lanes',
    },
    figuras: {
      inicio: 'Start',
      inicioMensaje: 'Message start',
      inicioTemporizador: 'Timer start',
      inicioSenal: 'Signal start',
      inicioCondicional: 'Conditional start',
      intermedio: 'Intermediate',
      capturaMensaje: 'Message catch',
      capturaTemporizador: 'Timer catch',
      capturaSenal: 'Signal catch',
      capturaEnlace: 'Link catch',
      capturaCondicional: 'Conditional catch',
      lanzamientoMensaje: 'Message throw',
      lanzamientoSenal: 'Signal throw',
      lanzamientoEnlace: 'Link throw',
      lanzamientoEscalado: 'Escalation throw',
      fin: 'End',
      finMensaje: 'Message end',
      finTerminar: 'Terminate end',
      finError: 'Error end',
      finSenal: 'Signal end',
      bordeMensaje: 'Message boundary',
      bordeTemporizador: 'Timer boundary',
      bordeError: 'Error boundary',
      bordeSenal: 'Signal boundary',
      tarea: 'Task',
      tareaUsuario: 'User task',
      tareaServicio: 'Service task',
      tareaManual: 'Manual task',
      tareaScript: 'Script task',
      tareaEnvio: 'Send task',
      tareaRecepcion: 'Receive task',
      tareaReglaNegocio: 'Business rule task',
      subproceso: 'Sub-process',
      subprocesoPlegado: 'Collapsed sub-process',
      subprocesoEvento: 'Event sub-process',
      transaccion: 'Transaction',
      actividadLlamada: 'Call activity',
      exclusiva: 'Exclusive',
      paralela: 'Parallel',
      inclusiva: 'Inclusive',
      basadaEnEventos: 'Event-based',
      objetoDeDatos: 'Data object',
      almacenDeDatos: 'Data store',
      anotacion: 'Annotation',
      grupo: 'Group',
      pool: 'Pool',
      carril: 'Lane',
    },
  },

  /* ------------------------------------------------------------------ *
   * bpmn-js's own texts (`bpmnTranslate.ts`, #456): context pad, replace menu, popup search.
   * The keys are bpmn-js's English templates, verbatim, so this base catalog is the identity; a
   * `{name}` placeholder is filled by bpmn-js. A template missing here is shown as bpmn-js wrote it.
   * ------------------------------------------------------------------ */
  bpmnJs: {
    // Context pad (ContextPadProvider)
    'Delete': 'Delete',
    'Add lane above': 'Add lane above',
    'Divide into two lanes': 'Divide into two lanes',
    'Divide into three lanes': 'Divide into three lanes',
    'Add lane below': 'Add lane below',
    'Append task': 'Append task',
    'Append end event': 'Append end event',
    'Append gateway': 'Append gateway',
    'Append intermediate/boundary event': 'Append intermediate/boundary event',
    'Append receive task': 'Append receive task',
    'Append message intermediate catch event': 'Append message intermediate catch event',
    'Append timer intermediate catch event': 'Append timer intermediate catch event',
    'Append conditional intermediate catch event': 'Append conditional intermediate catch event',
    'Append signal intermediate catch event': 'Append signal intermediate catch event',
    'Append compensation activity': 'Append compensation activity',
    'Change element': 'Change element',
    'Add text annotation': 'Add text annotation',
    'Connect to other element': 'Connect to other element',
    'Connect using association': 'Connect using association',
    'Connect using data input association': 'Connect using data input association',
    'Align elements': 'Align elements',
    'Align elements left': 'Align elements left',
    'Align elements center': 'Align elements center',
    'Align elements right': 'Align elements right',
    'Align elements top': 'Align elements top',
    'Align elements middle': 'Align elements middle',
    'Align elements bottom': 'Align elements bottom',
    'Distribute elements horizontally': 'Distribute elements horizontally',
    'Distribute elements vertically': 'Distribute elements vertically',
    'Open {element}': 'Open {element}',
    'Search in diagram': 'Search in diagram',
    'flow elements must be children of pools/participants': 'flow elements must be children of pools/participants',
    'Data object must be placed within a pool/participant.': 'Data object must be placed within a pool/participant.',
    // bpmn-js palette (hidden by the app, translated for completeness)
    'Activate hand tool': 'Activate hand tool',
    'Activate lasso tool': 'Activate lasso tool',
    'Activate create/remove space tool': 'Activate create/remove space tool',
    'Activate global connect tool': 'Activate global connect tool',
    'Create start event': 'Create start event',
    'Create intermediate/boundary event': 'Create intermediate/boundary event',
    'Create end event': 'Create end event',
    'Create gateway': 'Create gateway',
    'Create task': 'Create task',
    'Create data object reference': 'Create data object reference',
    'Create data store reference': 'Create data store reference',
    'Create expanded sub-process': 'Create expanded sub-process',
    'Create pool/participant': 'Create pool/participant',
    'Create group': 'Create group',
    // Replace menu: activities (PopupEntries, ReplaceOptions)
    'Task': 'Task',
    'User task': 'User task',
    'Service task': 'Service task',
    'Send task': 'Send task',
    'Receive task': 'Receive task',
    'Manual task': 'Manual task',
    'Business rule task': 'Business rule task',
    'Script task': 'Script task',
    'Call activity': 'Call activity',
    'Transaction': 'Transaction',
    'Event sub-process': 'Event sub-process',
    'Sub-process': 'Sub-process',
    'Sub-process (collapsed)': 'Sub-process (collapsed)',
    'Sub-process (expanded)': 'Sub-process (expanded)',
    'Ad-hoc sub-process': 'Ad-hoc sub-process',
    'Ad-hoc sub-process (collapsed)': 'Ad-hoc sub-process (collapsed)',
    'Ad-hoc sub-process (expanded)': 'Ad-hoc sub-process (expanded)',
    // Replace menu: gateways, data, pools and flows
    'Exclusive gateway': 'Exclusive gateway',
    'Parallel gateway': 'Parallel gateway',
    'Inclusive gateway': 'Inclusive gateway',
    'Complex gateway': 'Complex gateway',
    'Event-based gateway': 'Event-based gateway',
    'Event based instantiating Gateway': 'Event based instantiating Gateway',
    'Parallel Event based instantiating Gateway': 'Parallel Event based instantiating Gateway',
    'Data store reference': 'Data store reference',
    'Data object reference': 'Data object reference',
    'Expanded pool/participant': 'Expanded pool/participant',
    'Empty pool/participant': 'Empty pool/participant',
    'Empty pool/participant (removes content)': 'Empty pool/participant (removes content)',
    'Sequence flow': 'Sequence flow',
    'Default flow': 'Default flow',
    'Conditional flow': 'Conditional flow',
    // Replace menu: events
    'Start event': 'Start event',
    'Intermediate throw event': 'Intermediate throw event',
    'Boundary event': 'Boundary event',
    'End event': 'End event',
    'Message start event': 'Message start event',
    'Timer start event': 'Timer start event',
    'Conditional start event': 'Conditional start event',
    'Signal start event': 'Signal start event',
    'Error start event': 'Error start event',
    'Escalation start event': 'Escalation start event',
    'Compensation start event': 'Compensation start event',
    'Message start event (non-interrupting)': 'Message start event (non-interrupting)',
    'Timer start event (non-interrupting)': 'Timer start event (non-interrupting)',
    'Conditional start event (non-interrupting)': 'Conditional start event (non-interrupting)',
    'Signal start event (non-interrupting)': 'Signal start event (non-interrupting)',
    'Escalation start event (non-interrupting)': 'Escalation start event (non-interrupting)',
    'Message intermediate catch event': 'Message intermediate catch event',
    'Message intermediate throw event': 'Message intermediate throw event',
    'Timer intermediate catch event': 'Timer intermediate catch event',
    'Escalation intermediate throw event': 'Escalation intermediate throw event',
    'Conditional intermediate catch event': 'Conditional intermediate catch event',
    'Link intermediate catch event': 'Link intermediate catch event',
    'Link intermediate throw event': 'Link intermediate throw event',
    'Compensation intermediate throw event': 'Compensation intermediate throw event',
    'Signal intermediate catch event': 'Signal intermediate catch event',
    'Signal intermediate throw event': 'Signal intermediate throw event',
    'Message boundary event': 'Message boundary event',
    'Timer boundary event': 'Timer boundary event',
    'Escalation boundary event': 'Escalation boundary event',
    'Conditional boundary event': 'Conditional boundary event',
    'Error boundary event': 'Error boundary event',
    'Cancel boundary event': 'Cancel boundary event',
    'Signal boundary event': 'Signal boundary event',
    'Compensation boundary event': 'Compensation boundary event',
    'Message boundary event (non-interrupting)': 'Message boundary event (non-interrupting)',
    'Timer boundary event (non-interrupting)': 'Timer boundary event (non-interrupting)',
    'Escalation boundary event (non-interrupting)': 'Escalation boundary event (non-interrupting)',
    'Conditional boundary event (non-interrupting)': 'Conditional boundary event (non-interrupting)',
    'Signal boundary event (non-interrupting)': 'Signal boundary event (non-interrupting)',
    'Message end event': 'Message end event',
    'Escalation end event': 'Escalation end event',
    'Error end event': 'Error end event',
    'Cancel end event': 'Cancel end event',
    'Compensation end event': 'Compensation end event',
    'Signal end event': 'Signal end event',
    'Terminate end event': 'Terminate end event',
    // Replace menu: markers (ReplaceMenuProvider)
    'Parallel multi-instance': 'Parallel multi-instance',
    'Sequential multi-instance': 'Sequential multi-instance',
    'Loop': 'Loop',
    'Collection': 'Collection',
    'Participant multiplicity': 'Participant multiplicity',
    'Toggle non-interrupting': 'Toggle non-interrupting',
  },

  /* ------------------------------------------------------------------ *
   * Properties and documentation panel (`PropertiesPanel.tsx`)
   * ------------------------------------------------------------------ */
  propiedades: {
    /* #396: «Quick view · simulation» under the selected element's header. */
    vistaRapida: 'Quick view · simulation',
    vistaTiempo: 'Time',
    vistaRecurso: 'Resource',
    vistaEsperaP95: 'Resource wait p95',
    vistaEsperaMedia: 'Resource wait (mean)',
    vistaSinCorrida: 'no run',
    editarEnTiempos: 'Edit in Times',
    editarEnRecursos: 'Edit in Resources',

    sinSeleccion: 'Select an element of the canvas to see its properties.',
    variosSeleccionados: (n: number): string =>
      `${n} elements selected. Colour applies to all of them; ` +
      'select a single one to edit its other properties.',

    /* Right-panel header with nothing selected (design "Turno 2", block 2d). */
    nadaSeleccionado: 'Nothing selected',
    pistaSeleccion: 'Pick a shape to edit it, or start with the process.',
    proceso: 'Process',
    elementos: 'Elements',
    // «Pools / lanes» (QA of round 1 of #392): a sample with pools but no internal lanes used to
    // read «Lanes 0» with two pools plainly on screen; this row counts both (see `PanelVacio`).
    carriles: 'Pools / lanes',
    avisos: 'Warnings',
    atajos: 'Shortcuts',
    renombrar: 'Rename',

    textoAnotacion: 'Annotation text',
    nombre: 'Name',
    sinNombre: 'No name',
    tipoSinNombre: 'This type has no name',
    nombreProceso: 'Process name',
    /** #735: the process a call activity calls; hidden in a loose diagram or a one-process project. */
    procesoLlamado: 'Called process',
    procesoLlamadoNinguno: 'None',
    procesoLlamadoSinResolver: 'Not another process of this project: kept until changed.',
    tipo: 'Type',
    id: 'Id',
    copiar: 'Copy',
    copiado: 'Copied',
    /** Activity width (#563): the Properties field and why a value is refused. */
    ancho: 'Width',
    anchoProblemas: {
      vacio: 'Enter a width.',
      numero: 'The width must be a number, for example 120.',
      minimo: (minimo: number): string => `The width must be at least ${minimo}.`,
      maximo: (maximo: number): string => `The width must be at most ${maximo}.`,
    },
    /** Colours per element (#452): the panel row, the context pad entry and the eight colours. */
    color: 'Color',
    cambiarColor: 'Change color',
    colores: {
      ninguno: 'None',
      azul: 'Blue',
      verde: 'Green',
      amarillo: 'Yellow',
      naranja: 'Orange',
      rojo: 'Red',
      morado: 'Purple',
      turquesa: 'Teal',
      gris: 'Gray',
    },

    descripcion: 'Description',
    descripcionProceso: 'Process description',
    descripcionPista: 'What this element is for',
    versionProceso: 'Process version',
    versionPista: '1.0.0',

    responsabilidades: 'Responsibilities',
    anadirResponsabilidad: '+ Add responsibility',
    quitarResponsabilidad: 'Remove responsibility',
    quitarResponsabilidadN: (i: number): string => `Remove responsibility ${i}`,
    tipoResponsabilidad: (i: number): string => `Responsibility type ${i}`,
    rol: (i: number): string => `Role ${i}`,
    rolPista: 'role id',
    sinTipo: 'No type',
    noEsRaci: (tipo: string): string => `${tipo} · not RACI`,
    /** RACI types of `lila:responsibility` (`docs/BPMN_EXTENSION.md` § 2). */
    raci: [
      ['R', 'R · Responsible'],
      ['A', 'A · Accountable'],
      ['C', 'C · Consulted'],
      ['I', 'I · Informed'],
    ],

    anadir: '+ Add',
    anadirA: (etiqueta: string): string => `Add to ${etiqueta}`,
    referenciaN: (etiqueta: string, i: number): string => `${etiqueta} ${i}`,
    quitarDe: (etiqueta: string): string => `Remove from ${etiqueta.toLowerCase()}`,
    quitarDeN: (etiqueta: string, i: number): string => `Remove from ${etiqueta.toLowerCase()} ${i}`,
    /** Symbol of the remove button; not a text that gets translated. */
    cruz: '×',

    riesgosDelProceso: 'Risks of the process',
    controlesDelProceso: 'Controls of the process',
    kpisDelProceso: 'KPIs of the process',
    enElPool: 'On the pool, not on its process',
    enPoolSinProceso: 'On the pool, which has no process',
    referenciaEnPool: (etiqueta: string, i: number): string => `${etiqueta} on the pool ${i}`,
    moverAlProceso: 'Move to the process',
    moverAlProcesoDe: (etiqueta: string): string => `Move to the process (${etiqueta})`,
    /** The loose `lila:*Ref`s: moddle type, group label and help text of the field. */
    referencias: [
      ['lila:SystemRef', 'Systems', 'system id'],
      ['lila:DocumentRef', 'Documents', 'document id'],
      ['lila:RiskRef', 'Risks', 'risk id'],
      ['lila:ControlRef', 'Controls', 'control id'],
      ['lila:KpiRef', 'KPIs', 'indicator id'],
      ['lila:Input', 'Inputs', 'input id'],
      ['lila:Output', 'Outputs', 'output id'],
    ],

    /** Readable name of the BPMN `$type`; what is not here comes out without the `bpmn:` prefix. */
    tipos: {
      'bpmn:Task': 'Task',
      'bpmn:UserTask': 'User task',
      'bpmn:ManualTask': 'Manual task',
      'bpmn:ServiceTask': 'Service task',
      'bpmn:ScriptTask': 'Script task',
      'bpmn:SendTask': 'Send task',
      'bpmn:ReceiveTask': 'Receive task',
      'bpmn:BusinessRuleTask': 'Business rule task',
      'bpmn:CallActivity': 'Call activity',
      'bpmn:SubProcess': 'Sub-process',
      'bpmn:StartEvent': 'Start event',
      'bpmn:EndEvent': 'End event',
      'bpmn:IntermediateCatchEvent': 'Intermediate catch event',
      'bpmn:IntermediateThrowEvent': 'Intermediate throw event',
      'bpmn:BoundaryEvent': 'Boundary event',
      'bpmn:ExclusiveGateway': 'Exclusive gateway (XOR)',
      'bpmn:ParallelGateway': 'Parallel gateway (AND)',
      'bpmn:InclusiveGateway': 'Inclusive gateway (OR)',
      'bpmn:EventBasedGateway': 'Event-based gateway',
      'bpmn:ComplexGateway': 'Complex gateway',
      'bpmn:SequenceFlow': 'Sequence flow',
      'bpmn:MessageFlow': 'Message flow',
      'bpmn:Association': 'Association',
      'bpmn:DataObjectReference': 'Data object',
      'bpmn:DataStoreReference': 'Data store',
      'bpmn:TextAnnotation': 'Text annotation',
      'bpmn:Group': 'Group',
      'bpmn:Participant': 'Pool',
      'bpmn:Lane': 'Lane',
      'bpmn:Process': 'Process',
      'bpmn:Collaboration': 'Collaboration',
    } as Record<string, string>,
  },

  /* ------------------------------------------------------------------ *
   * Scenario rail of Simulate (`RailEscenarios.tsx`, design 2a)
   * ------------------------------------------------------------------ */
  rail: {
    /** The BASE badge of «Scenario ▾» and of the panel header. */
    base: 'BASE',
  },

  /* ------------------------------------------------------------------ *
   * Scenario panel (`ScenarioPanel.tsx`)
   * ------------------------------------------------------------------ */
  escenario: {
    guardar: 'Save',
    duplicar: 'Duplicate',
    /** Footer of the detached window, next to Duplicate and Save. */
    pieVentana: 'changes show on the canvas instantly',
    /** Header: errors and warnings of the scenario being edited. */
    conteo: (errores: number, avisos: number): string =>
      `${errores} ${errores === 1 ? 'error' : 'errors'} · ${avisos} ${
        avisos === 1 ? 'warning' : 'warnings'
      }`,
    titulo: (nombre: string): string => `Scenario ${nombre}`,
    /** Mono line under the header: the file and its `extends` parent, «—» for a base scenario. */
    archivoHereda: (archivo: string, padre: string | null): string =>
      `${archivo} · inherits from ${padre ?? '—'}`,

    /**
     * #333/#396, Lote M — the six steps of the Simulate panel, named after what each one edits (the
     * design's labels). `docs/COMING-FROM-BIZAGI.md` maps them to Bizagi's four levels.
     */
    pasos: 'Steps',
    paso: {
      arrivals: 'Arrivals',
      times: 'Times',
      routes: 'Routes',
      resources: 'Resources',
      calendars: 'Calendars',
      run: 'Run',
    } as Record<string, string>,
    pasoAyuda: {
      arrivals: 'How cases come in: how often each start event fires and how many cases it creates.',
      times: 'How long each activity takes, and what it costs each time it runs.',
      routes: 'Which share of the cases follows each path out of a gateway.',
      resources:
        'Who does the work: pools, how many units, when each pool works (its calendar and capacity per shift), and which task takes which pool.',
      calendars: 'When the work is possible: calendars and holidays, and which element follows which calendar.',
      run: 'How long the simulation runs, from when, and how many replications.',
    } as Record<string, string>,
    /** Lote M: the «! n» of a step, read out with the step's name. */
    pasoProblemas: (n: number): string => `${n} ${n === 1 ? 'problem' : 'problems'}`,
    /** Lote M: a task the scenario gives no `processingTime` (the engine would run it in zero time). */
    sinDuracion: (tarea: string): string => `${tarea}: no duration, so it would take no time.`,

    /** Element lists of the steps: what is already parameterised and what is still missing. */
    listaTiempos: 'Times by element',
    listaRecursos: 'Resources by element',
    listaLlegadas: 'Arrivals by start event',
    /** ADR-033 § 5 (#703): the error boundary events under the Routes overview. */
    listaErrores: 'Error boundary events',
    /** An error boundary without `errorProbability` never fires (`W-ERROR-SIN-PROBABILIDAD`). */
    sinProbabilidadError: 'No probability: it never fires',
    /** «25 % · on Ship»: an error boundary's row, with the activity it is attached to. */
    errorEn: (valor: string, actividad: string): string => `${valor} · on ${actividad}`,
    /** «every 5 min · 100 cases»: the arrival line of one start event in the Arrivals list. */
    resumenLlegada: (cada: string, casos: number | null): string =>
      casos === null ? cada : `${cada} · ${casos} ${casos === 1 ? 'case' : 'cases'}`,
    /** #396: Calendars no longer repeats the pools; this says where a pool's calendar went. */
    irARecursos: 'Go to Resources',
    /** #430: entries for ids the diagram no longer has (a configured shape was deleted). */
    huerfanas: 'Entries for elements that are no longer in the diagram',
    quitarHuerfanas: 'Remove orphan entries',
    sinResumen: '—',
    resumenAsignacion: (pool: string, cantidad: number): string => `${pool} ×${cantidad}`,

    seccionCorrida: 'Run',
    seccionCalendarios: 'Calendars',
    seccionRecursos: 'Resources',
    seccionElemento: 'Selected element',
    seccionValidacion: (errores: number): string =>
      `Validation (${errores} ${errores === 1 ? 'error' : 'errors'})`,

    /** Selected element: the id rules, the BPMN name goes beside it as context. */
    nombreEntreParentesis: (nombre: string): string => ` (${nombre})`,

    /** Form generated from the JSON Schema. */
    sinDefinir: '(not set)',
    quitar: 'Remove',
    quitarHeredado: 'Remove inherited',
    restaurarHeredado: 'Restore inherited',
    quitarClave: (clave: string): string => `remove ${clave}`,
    quitarElemento: 'remove',
    quitarItem: (etiqueta: string, i: number): string => `remove ${etiqueta} ${i}`,
    anadir: 'Add',
    anadirEtiqueta: (etiqueta: string): string => `Add ${etiqueta}`,
    claveNueva: 'new key',
    /** #579: the create control, on top of Calendars and Resources. */
    nuevoCalendario: 'New calendar',
    ejemploCalendario: 'night-shift',
    crearCalendario: '+ Blank',
    nuevoRecurso: 'New resource',
    ejemploRecurso: 'analyst',
    crearRecurso: '+ Create resource',
    claveRepetida: (clave: string): string => `${clave} already exists; edit it below or use another id.`,
    itemNumerado: (etiqueta: string, i: number): string => `${etiqueta} ${i}`,
    eliminadoNull: 'deleted (null)',
    /** Label for `EstadoReservado`'s `'propio'`/`'heredado'`: never the internal state id (#477). */
    estadoPropio: 'own',
    estadoHeredado: 'inherited',
    estadoReservado: (etiquetaEstado: string, valor: string): string => `${etiquetaEstado}: ${valor}`,
    /** Label of a variant with neither discriminator nor known type. */
    opcionN: (i: number): string => `option ${i}`,
    /** JSON types of the schema, in English, for the variant selector. */
    tiposJson: {
      string: 'text',
      number: 'number',
      integer: 'integer',
      boolean: 'yes/no',
      object: 'object',
      array: 'list',
    } as Record<string, string>,

    /**
     * JSON Schema field names the panel labels by hand (`docs/SCENARIO_FORMAT.md`): they are the
     * spelling of the file, not a translatable label. They are read from here so the acceptance
     * test does not need a separate allow list.
     */
    claves: { capacity: 'capacity', calendar: 'calendar', intervals: 'intervals' },

    /**
     * #332 — the label of each scenario field, so the form reads like a form and not like the
     * file. The key is the spelling of `docs/SCENARIO_FORMAT.md`; a key that is not here falls
     * back to itself, which is what keeps a field added to the schema tomorrow from disappearing.
     */
    campos: {
      // run (§ 2.2)
      start: 'Start',
      duration: 'Duration',
      warmup: 'Warm-up',
      replications: 'Replications',
      seed: 'Seed',
      baseTimeUnit: 'Time unit',
      currency: 'Currency',
      serviceLevel: 'Service level',
      // calendars (§ 2.3)
      intervals: 'Intervals',
      days: 'Days',
      from: 'From',
      to: 'To',
      monthDays: 'Days of the month',
      monthWeekdays: 'Weekdays of the month',
      dates: 'Yearly dates',
      nth: 'Week of the month',
      day: 'Weekday',
      // resources (§ 2.4)
      name: 'Name',
      type: 'Type',
      capacity: 'Capacity',
      costPerHour: 'Cost per hour',
      // elements (§ 2.5)
      processingTime: 'Processing time',
      resources: 'Resources',
      selection: 'Resource selection',
      fixedCost: 'Fixed cost',
      interTriggerTimer: 'Time between arrivals',
      triggerCount: 'Max arrivals',
      calendar: 'Calendar',
      probability: 'Probability',
      ref: 'Pool',
      quantity: 'Quantity',
      // distribution parameters (§ 3)
      value: 'Value',
      min: 'Minimum',
      mode: 'Mode',
      max: 'Maximum',
      mean: 'Mean',
      sd: 'Standard deviation',
      shape: 'Shape',
      scale: 'Scale',
      k: 'Phases (k)',
      alpha: 'Alpha',
      beta: 'Beta',
      n: 'Trials (n)',
      p: 'Success probability (p)',
      points: 'Points',
      // ADR-028: conditions on a flow leaving a diverging XOR
      flowTaken: 'Flow already taken',
      // ADR-033: the loop and multi-instance markers of a task, and the error boundary event
      loop: 'Loop',
      count: 'Iterations',
      instances: 'Instances',
      errorProbability: 'Error probability',
      // reserved (§ 4)
      priority: 'Priority',
      preempt: 'Preemption',
      batch: 'Batch',
      conditions: 'Conditions',
      holidays: 'Holidays',
      timezone: 'Timezone',
    } as Record<string, string>,

    /** Short help under a field. Only where the file's unit or default is not obvious. */
    ayudas: {
      start: 'Zero instant of the virtual clock; its offset is the timezone calendars are read in.',
      duration: 'How long the simulated clock runs.',
      warmup: 'Cases started before this are excluded from the statistics.',
      serviceLevel: 'Target cycle time; reporting only, it does not change the simulation.',
      baseTimeUnit: 'Presentation only: times are always stored in seconds.',
      replications: 'Independent runs; 30 is the usual recommendation.',
      processingTime: 'Duration of the work.',
      interTriggerTimer: 'Time between arrivals at this start event.',
      triggerCount: 'Maximum number of cases this start event generates.',
      probability: 'Between 0 and 1. Without it the gateway splits evenly.',
      conditions: 'Only on a flow leaving a diverging exclusive gateway: the probability to use when the case already took the flow named here. The first match wins; with none, the plain probability applies.',
      flowTaken: 'Id of a sequence flow of the diagram, upstream of this gateway.',
      'conditions.probability': 'Between 0 and 1. The weight this flow takes when the condition matches; it replaces the plain probability, it does not add to it.',
      fixedCost: 'Cost per token completed at this element.',
      costPerHour: 'Cost per busy hour, not per available hour.',
      capacity: 'Units of the pool available at the same time.',
      quantity: 'Units of the pool this task takes.',
      selection: 'and: waits for every pool. or: takes whichever is free first.',
      calendar: 'Without a calendar the element is available 24×7.',
      loop: 'How many times the task runs each time a case reaches it. Without it, it runs once.',
      instances: 'How many instances run each time a case reaches the task, rounded to a whole number. Without it, the diagram\u2019s loopCardinality, or one.',
      'loop.count': 'A whole number, 1 or more. Declare count or probability, not both.',
      'loop.probability': 'Between 0 and 1, checked after each iteration. Declare count or probability, not both.',
      errorProbability: 'Between 0 and 1: the share of the completions of the activity it is attached to that leave through this event. The error events of one activity add up to 1 at most; without it, it never fires.',
    } as Record<string, string>,

    /** ADR-033 § 3 (#703): the loop of a task with a loop marker (`CampoBucle.tsx`). */
    bucle: {
      porConteo: 'A fixed number of times',
      porProbabilidad: 'Again with a probability',
      conteo: 'Iterations',
      probabilidad: 'Probability of another iteration',
      ayudaConteo: 'A whole number, 1 or more: the task runs that many times, or up to the diagram\u2019s loopMaximum if that is lower.',
      ayudaProbabilidad: 'Between 0 and 1, checked after each iteration: 0.5 runs the task twice on average. 1 needs a loopMaximum in the diagram.',
      tope: (n: number): string => `The diagram caps the loop at ${n} ${n === 1 ? 'iteration' : 'iterations'} (loopMaximum).`,
    },

    /** The 13 distributions of BPSim plus the constant and the empirical one (§ 3). */
    distribuciones: {
      constant: 'Constant',
      uniform: 'Uniform',
      triangular: 'Triangular',
      exponential: 'Exponential',
      normal: 'Normal',
      truncatedNormal: 'Truncated normal',
      lognormal: 'Lognormal',
      gamma: 'Gamma',
      erlang: 'Erlang',
      weibull: 'Weibull',
      beta: 'Beta',
      poisson: 'Poisson',
      binomial: 'Binomial',
      user: 'Empirical (points)',
    } as Record<string, string>,

    /** Unit the times of the panel are typed in, shown beside every duration. */
    unidades: { s: 'sec', min: 'min', h: 'h', day: 'days' } as Record<string, string>,

    /** `run.start` (R8): a date and time plus the UTC offset, instead of a hand-written ISO. */
    fechaHora: 'Date and time',
    desfase: 'UTC offset',

    /** Routes step (#332, Lote M C4): a gateway without exits. */
    compuertaSinSalientes: 'This gateway has no outgoing flows.',

    /** Advanced view: the raw delta of the file being edited (§ 6), for when the form is not enough. */
    seccionJson: 'Advanced: scenario JSON',
    aplicarJson: 'Apply',
    jsonInvalido: (mensaje: string): string => `Not valid JSON: ${mensaje}`,
    jsonNoEsObjeto: 'The scenario has to be a JSON object.',

    /** #449: scenario parameters from Excel/CSV, reviewed before they are applied. */
    importar: 'Import Excel/CSV…',
    plantilla: 'Download template',
    importarAyuda: 'Download the template, fill it in Excel and import it back. Empty cells change nothing and nothing is applied until you confirm.',
    importarSinModelo: 'Open a diagram first: the rows are matched against its elements.',
    importarTitulo: (archivo: string): string => `Import from ${archivo}`,
    importarCambios: (n: number): string => (n === 1 ? '1 change to apply:' : `${n} changes to apply:`),
    importarSinCambios: 'Nothing to change: the file says what the scenario already has.',
    importarNuevo: 'new',
    importarNoEmparejadas: (n: number): string => `Rows not applied: they match nothing or are ambiguous (${n})`,
    importarErrores: (n: number): string => `Rows not applied: invalid values (${n})`,
    importarAvisos: (n: number): string => `Notes (${n})`,
    importarAplicar: 'Apply',
    importarCancelar: 'Cancel',
    importarAplicado: (n: number): string => (n === 1 ? 'Imported 1 change.' : `Imported ${n} changes.`),
    importarDeshacer: 'Undo import',
    importarIlegible: 'The file could not be read as a spreadsheet: pick an .xlsx workbook or a CSV file.',
    importarDemasiadoGrande: 'The workbook is too large to import (more than 50 MB of sheets once uncompressed).',
    importarFueraDeLimites: 'The workbook has cells beyond the last row or column Excel allows; it looks damaged.',
    importarLint: (n: number): string => `Errors the scenario would have after applying (${n}): fix the file and import it again`,
    importarDesde: (hoja: string, fila: number): string => `${hoja}, row ${fila}`,
    importarCaducado: 'The scenario changed after the file was read: import it again to apply it.',
    importarCaducadoDiagrama: 'The diagram changed after the file was read: import it again to apply it.',

    /** `resources[pool].capacity` (LILA-164): fixed or per shift. */
    capacidadFija: 'Fixed',
    capacidadPorTurno: 'Per shift',
    tramo: (i: number): string => `range ${i}`,
    quitarTramo: (i: number): string => `remove range ${i}`,
    anadirTramo: 'Add range',

    /** `calendars[key].intervals` (LILA-203): weekly grid or generic list. */
    editarComoLista: 'Edit as list',
    editarComoRejilla: 'Edit as grid',
    calendarioConMinutos: 'this calendar has minute slots, which the grid cannot show: use the ranges or the list',

    /** «Assign lane to pool» (LILA-334): a bulk edit of `elements[task].resources`. */
    carrilCarril: 'Lane',
    carrilPool: 'Resource',
    carrilAsignar: 'Assign lane → resource',
    carrilAyuda: (tareas: number): string =>
      `Every task of the lane (${tareas}) gets this resource; the lane itself is never stored.`,
    carrilYaAsignadas: (tareas: number): string =>
      `${tareas} ${tareas === 1 ? 'task already has' : 'tasks already have'} resources; assigning replaces them:`,
    carrilSobrescribir: 'Overwrite',
    carrilCancelar: 'Cancel',

    /** «Duplicate»: name and file of the copy (§ 6 of `docs/SCENARIO_FORMAT.md`). */
    sufijoCopia: ' (copy)',
    errorEscenarioDesconocido: (ruta: string): string => `unknown scenario: ${ruta}`,
  },

  /* ------------------------------------------------------------------ *
   * Weekly calendar editor (`CalendarEditor.tsx`)
   * ------------------------------------------------------------------ */
  calendario: {
    rejilla: 'Weekly schedule: days by hours',
    /** A grid cell's accessible name: the translated day (`diasLargos`) and the hour. */
    celda: (dia: string, hhmm: string): string => `${dia} ${hhmm}`,
    /** Range picker above the grid (#448). */
    nuevaFranja: 'New time range',
    presets: { laborables: 'Mon–Fri', todos: 'Every day', finDeSemana: 'Weekend' },
    dias: { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' },
    diasLargos: {
      MON: 'Monday',
      TUE: 'Tuesday',
      WED: 'Wednesday',
      THU: 'Thursday',
      FRI: 'Friday',
      SAT: 'Saturday',
      SUN: 'Sunday',
    } satisfies Record<(typeof DIAS_SEMANA)[number], string>,
    desde: 'From',
    hasta: 'To',
    formatoHora: 'HH:MM',
    anadir: 'Add range',
    lista: 'Current ranges',
    franja: (dias: string, from: string, to: string): string => `${dias} ${from}–${to}`,
    quitar: 'Remove',
    quitarFranja: (franja: string): string => `Remove ${franja}`,
    /** #82: how the new range repeats — weekly, monthly or yearly (R-CAL-12, R-CAL-13). */
    repeticion: 'Repeats',
    repeticiones: {
      semanal: 'Weekly',
      diaDelMes: 'Monthly, on a day',
      diaSemanaDelMes: 'Monthly, on a weekday',
      anual: 'Yearly, on a date',
    },
    diaDelMes: 'Day of the month',
    ultimoDia: 'Last day',
    semanaDelMes: 'Week of the month',
    ordinales: { '1': '1st', '2': '2nd', '3': '3rd', '4': '4th', '5': '5th', '-1': 'Last' } as Record<string, string>,
    diaSemana: 'Weekday',
    mes: 'Month',
    dia: 'Day',
    meses: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    /** The list row of a monthly or yearly range. */
    diaN: (n: number): string => `day ${n}`,
    /** `n` counted from the end of the month: 1 is the last, 2 the second to last… */
    desdeElFinal: (n: number, cosa: string): string =>
      n === 1 ? `last ${cosa}` : n === 2 ? `second-to-last ${cosa}` : n === 3 ? `third-to-last ${cosa}` : `${n}th-to-last ${cosa}`,
    diaCosa: 'day',
    cadaMesDias: (dias: string): string => `${dias} of each month`,
    cadaMesSemana: (quien: string): string => `${quien} of each month`,
    cadaAno: (fechas: string): string => `Every year on ${fechas}`,
    fecha: (dia: number, mes: string): string => `${mes} ${dia}`,
    /** #82: holidays, closed all day whatever the ranges say (R-CAL-14). */
    festivos: 'Holidays',
    nuevoFestivo: 'Holiday date',
    festivoCadaAno: 'Every year',
    anadirFestivo: 'Add holiday',
    listaFestivos: 'Current holidays',
    festivoAnual: (mmdd: string): string => `${mmdd} (every year)`,
    quitarFestivo: (festivo: string): string => `Remove ${festivo}`,
    ayudaFestivos: 'Closed all day, whatever the ranges above say.',
  },
  /** Lote M (C3): the calendar manager of the Calendars step (`GestorCalendarios.tsx`). */
  gcal: {
    vacioTitulo: 'No calendars yet',
    vacioTexto: 'Without a calendar, resources work 24 hours every day. Start from a template:',
    desdePlantilla: 'Or from a template',
    /** Template buttons; the same text is the new calendar's name. */
    plantillas: { laborable: 'Mon–Fri 9–18', continuo: '24/7', extendido: 'Mon–Sat 6–22' },
    /** Name of a blank calendar created without typing one. */
    nombreEnBlanco: 'calendar',
    enBlancoAviso: 'A blank calendar has no hours until you paint them in Week.',
    lista: 'Calendars of the scenario',
    horasSemana: (horas: string): string => `${horas} h/wk`,
    horasPorSemana: (horas: string): string => `${horas} h per week`,
    usadoPorN: (n: number): string => `Used by ${n}`,
    sinUso: 'Not used',
    conProblemas: 'Has problems',
    nombre: 'Calendar name',
    nombreRepetido: (nombre: string): string => `A calendar named «${nombre}» already exists`,
    nombreVacio: 'The name cannot be empty',
    eliminar: 'Delete calendar',
    eliminarBloqueado: 'It cannot be deleted while something uses it (see «Used by»).',
    pestanasRotulo: 'Calendar sections',
    pestanas: { semana: 'Week', festivos: 'Holidays', repeticiones: 'Repetitions', uso: 'Used by' },
    ayudaSemana: 'Drag to paint working hours; drag over a painted hour to clear it. Keyboard: arrows, Space, and Shift+arrow to paint.',
    sinHoras: 'This calendar has no hours: whoever uses it will never work.',
    copiarLunes: 'Copy Monday to Mon–Fri',
    vaciar: 'Clear',
    ayudaRepeticiones:
      'Hours added on dates that repeat: a day of the month (or the last one), the nth weekday of the month, or a date every year.',
    nadieLoUsa: 'Nothing uses this calendar yet.',
    tiposUso: { recurso: 'Resource', turno: 'Shift', tarea: 'Task', llegada: 'Arrivals', elemento: 'Element' },
    turnoCapacidad: (n: number): string => `${n} on the shift`,
    irA: (nombre: string): string => `Go to ${nombre} in Resources`,
    asignarA: 'Assign to a resource',
    nombreEnDerivado: (nombre: string, archivo: string): string => `${archivo} already has a calendar named «${nombre}»`,
    usadoEnDerivados: (archivos: string): string => `Also named in scenarios that extend this one: ${archivos}.`,
    ahoraUsa: (nombre: string, calendario: string): string => `${nombre} (now: ${calendario})`,
    asignar: 'Assign',
    asignado: (nombre: string): string => `Assigned to ${nombre}.`,
    sinRecursos: 'There are no resources yet: create them in Resources.',
    todosAsignados: 'Every resource already uses it or has per-shift capacity (those choose a calendar per shift, in Resources).',
  },

  /* ------------------------------------------------------------------ *
   * Lote M, C2: the Resources step, master-detail (`PasoRecursos.tsx`, `FichaRecurso.tsx`)
   * ------------------------------------------------------------------ */
  recursos: {
    rolDelCatalogo: (name: string) => `Catalog role: ${name}`,
    sinRol: 'No catalog role linked',
    abrirCatalogo: 'Open the catalog',
    nuevo: '+ New resource',
    /** Prefix of the key a new resource gets: `resource-1`, `resource-2`… */
    prefijoClave: 'resource',
    vacioTitulo: 'No resources yet',
    vacioTexto:
      'Without resources every task starts as soon as a case arrives and nobody ever waits. Create one per role or piece of equipment.',
    lista: 'Resources',
    colRecurso: 'Resource · calendar',
    colCapacidad: 'Cap.',
    colCosto: (moneda: string): string => `${moneda}/h`,
    capacidadFija: (n: string): string => `×${n}`,
    turnos: (n: number): string => (n === 1 ? '1 shift' : `${n} shifts`),
    siempre: '24/7',
    porTurnos: 'by shifts',
    conErrores: (n: number): string => (n === 1 ? '1 error' : `${n} errors`),
    volver: '← Resources',
    ficha: 'Resource',
    nombre: 'Name',
    ejemploNombre: 'e.g. Supervisor',
    /** Settings → «Advanced» (#447): the key the scenario file uses, renamed with its references. */
    clave: 'Id in the scenario',
    claveMotivo: {
      vacia: 'The id cannot be empty.',
      repetida: 'Another resource already has this id.',
      reservada: '“__proto__” is a reserved name. Use another one.',
      heredada: 'This resource comes from the parent scenario: its id is renamed there.',
      enDerivado: 'A scenario derived from this one already has a resource with this id.',
    } as Record<string, string>,
    apartados: 'Resource sections',
    apartado: { cap: 'Capacity', cost: 'Costs', uso: 'Calendar and use' },
    capacidad: 'Capacity',
    fija: 'Fixed',
    porTurno: 'By shifts',
    unidades: 'Units available',
    capacidadCero: 'Capacity 0: the tasks of this resource will never start.',
    restar: 'Remove one unit',
    sumar: 'Add one unit',
    turnoN: (i: number): string => `Shift ${i}`,
    turnoCalendario: 'Calendar',
    turnoCapacidad: 'Units',
    quitarTurno: (i: number): string => `Remove shift ${i}`,
    anadirTurno: '+ Shift',
    ayudaTurnos: 'Each shift is a calendar with its own number of units; its hours are edited in Calendars.',
    sinCalendarios: 'There are no calendars yet: create one in Calendars to work by shifts.',
    porHora: (moneda: string): string => `Per hour (${moneda})`,
    fijoPorUso: (moneda: string): string => `Fixed per use (${moneda})`,
    costoEjemplo: (importe: string, moneda: string): string =>
      `One use of one hour with one unit costs ${importe} ${moneda}.`,
    calendario: 'Calendar',
    calendarioSiempre: 'Always available (24/7)',
    calendarioPorTurnos: 'By shifts: each shift’s calendar says when it works.',
    horasSemana: (horas: string, resumen: string): string => (resumen === '' ? `${horas} h a week` : `${horas} h a week · ${resumen}`),
    sinCalendario: 'No calendar: works 24 hours a day.',
    tipo: 'Type',
    tipos: { role: 'Person or role', equipment: 'Equipment' } as Record<string, string>,
    tareas: 'Tasks it performs',
    ningunaTarea: 'None yet.',
    cantidad: (n: number): string => `×${n}`,
    eliminar: 'Delete resource',
    eliminarUsado: (tareas: number): string =>
      `${tareas} ${tareas === 1 ? 'task uses' : 'tasks use'} this resource: ${tareas === 1 ? 'it' : 'they'} will be left pointing at nothing.`,
    eliminarConfirmar: 'Delete anyway',
    eliminarCancelar: 'Cancel',
    eliminarBloqueado: (escenarios: string): string => `It cannot be deleted: the derived scenarios ${escenarios} use it.`,
    descartarTurnos: (n: number): string =>
      `Fixed keeps only shift 1; ${n === 1 ? 'the other shift is' : `the other ${n} shifts are`} discarded.`,
    descartarConfirmar: 'Switch to fixed',
    descartarCancelar: 'Cancel',
    carrilEntero: 'Assign a whole lane',
    carrilEnteroAyuda: 'Or click a lane’s name on the canvas.',
    carrilTitulo: (carril: string, tareas: number): string =>
      `Lane «${carril}» · ${tareas} ${tareas === 1 ? 'task' : 'tasks'}`,
    carrilTituloAyuda: 'Assign all its tasks to one resource.',
    carrilSinNombre: (n: number): string => `Unnamed lane ${n}`,
    recurso: 'Resource',
    asignar: 'Assign',
    cerrarCarril: 'Close',
    carrilHecho: (tareas: number, carril: string, recurso: string): string =>
      `${tareas} ${tareas === 1 ? 'task' : 'tasks'} of «${carril}» now ${tareas === 1 ? 'uses' : 'use'} «${recurso}».`,
  },

  /* ------------------------------------------------------------------ *
   * Results view (`ResultsView.tsx`)
   * ------------------------------------------------------------------ */
  resultados: {
    rol: (names: string) => `Role: ${names}`,
    /**
     * Column names fixed by Bizagi (`docs/BIZAGI_PARITY.md`, RESULTS_FORMAT § 10, rule 4 of
     * `BACKLOG.md`): read from here, but **not** translated — the CLI, the CSVs and this view
     * have to call the same column the same way in every language.
     */
    columnas: { id: 'Id', name: 'Name', type: 'Type', from: 'From', to: 'To', metric: 'Metric' },
    /** `columnLabel(...)` plus the scenario unit in parentheses. */
    columnaConUnidad: (etiqueta: string, unidad: string): string => `${etiqueta} (${unidad})`,

    /** Section labels; `CompareView` reuses them so it does not invent others. */
    secciones: {
      elements: 'Process elements',
      flows: 'Flows',
      process: 'Process',
      resources: 'Resources',
    },

    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
    cabecera: (
      escenario: string,
      semilla: number,
      replicaciones: number,
      unidad: string,
      moneda: string | undefined,
    ): string =>
      `Scenario ${escenario} · seed ${semilla} · replications ${replicaciones} · time unit ${unidad}${
        moneda === undefined ? '' : ` · currency ${moneda}`
      }`,

    /** Title of the per-outcome table (`process.byEndEvent`, #316). */
    desenlaces: 'Outcomes',

    cuellos: 'Bottlenecks',
    sinCuellos: 'No resource wait detected.',
    /** `espera` carries its unit, as in the tables (`3000.56 min`, `50.01 h (3000.56 min)`). */
    cuelloDetalle: (espera: string, utilizacion: string): string =>
      ` — total wait ${espera}, utilization ${utilizacion}%`,

    avisos: 'Warnings',

    /**
     * Footnote of the Process tab (#358). `process.costPerCase` is the mean cost of the cases
     * that **completed** (`docs/RESULTS_FORMAT.md` § 5), so it is not `Total cost / Instances
     * completed`: dividing one by the other gives a third, meaningless number.
     */
    notaCostoPorCaso:
      'Cost per case is the mean cost of the cases that completed, not Total cost divided by ' +
      'Instances completed: the cost of the cases still in flight is part of Total cost and not ' +
      'of this mean.',
    /**
     * Footnote of the Resources tab (#358): the two cost readings the workbook puts side by side
     * (§ 4 and § 12) answer different questions, and neither is an estimate of the other.
     */
    notaCostoRecursos:
      'Unit cost charges only the hours the pool was actually occupied. The Payroll cost of the ' +
      'exported workbook charges availability instead — capacity × cost per hour × the open ' +
      'hours of the run, busy or idle.',
    /**
     * Footnote under the warnings when a pool reported `W-RECURSO-SATURADO` (#357). Two things the
     * warning's own text cannot say: the criterion behind it (`docs/SEMANTICS.md` § 17 — neither
     * door decides alone), and that the number it shows is read off the log of the simulated
     * horizon, not the theoretical load `λ/(μ·c)` invites. It covers both variants of the warning,
     * the one that prints the ratio and the one that prints the utilization, so it never claims
     * the number beside it is a ratio.
     */
    notaSaturacion:
      'The warning fires when attributed demand divided by what the pool served reaches 1.1, or ' +
      'its utilization reaches 90 %, and in addition the queue grows or work is left pending: ' +
      'neither number decides alone. Attributed demand counts only the instances that waited ' +
      'while the pool was full, so the number the warning shows — that ratio, or the utilization ' +
      'when it fires through that door — is observed over the simulated horizon, not the load of ' +
      'all external demand.',
    /**
     * #356/#385: results stored before 1.0.0-beta.1 carry no `n` and were computed with the
     * previous definition of the cross-replication mean — replications without an observation
     * counted as zero (`docs/RESULTS_FORMAT.md` § 8). They are never recomputed, so the reader is
     * told once, next to the warnings, instead of silently reading a mean that means something
     * different from a run made after that version. `CompareView` reuses the same sentence.
     */
    notaReplicacionesLegado:
      'Calculated before 1.0.0-beta.1: replications without observations counted as zero in the ' +
      'means.',
    /**
     * Footnote under the warnings when the run reports `W-REPLICACIONES-SIN-OBSERVACIONES`
     * (#356), the same pattern as `notaSaturacion` above: the warning's own text names the subject
     * and the count, this note explains what it means for the numbers on screen.
     */
    notaReplicacionesSinObservaciones:
      'Some replications did not observe the subject named in the warning; its statistics use ' +
      'only the replications that did (see n in the results file).',
    /** #431: every arrival fell inside the warm-up (the web's notice, not an engine `W-*`). */
    todoEnCalentamiento:
      'Every arrival fell inside the warm-up, so nothing was measured: lengthen the run or shorten the warm-up.',
  },

  /* ------------------------------------------------------------------ *
   * Results table under the Results map (the Simulate dock before, #394; `DockSimular.tsx`)
   * ------------------------------------------------------------------ */
  dock: {
    /** Announced (role=status) when a run lands in Results. */
    corridaTerminada: (casos: string): string => `Run finished: ${casos} completed cases.`,
    vacio: 'Simulate the scenario to see its results by task and its run log here.',
    /** «Warnings» grouped by code: the disclosure with the other occurrences. */
    ocurrencias: (n: number): string => `${n} occurrences`,
    sinLog: 'This run has no event log in memory (it was reopened from a file): run it again to see it.',
    logTruncado: (n: number): string => `The log sample stopped at ${n} rows: later events are not in it.`,
    logMostrando: (mostradas: number, total: number): string => `Showing the first ${mostradas} of ${total} rows.`,
    log: {
      caso: 'Case',
      elemento: 'Element',
      recurso: 'Resource',
      habilitada: (unidad: string): string => `Enabled (${unidad})`,
      inicio: (unidad: string): string => `Started (${unidad})`,
      fin: (unidad: string): string => `Ended (${unidad})`,
      espera: (unidad: string): string => `Wait (${unidad})`,
      costo: 'Cost',
    },
    sinAvisos: 'No warnings for this run or this scenario.',
  },

  /* ------------------------------------------------------------------ *
   * Comparison view (`CompareView.tsx`, `compareWarnings.ts`)
   * ------------------------------------------------------------------ */
  comparar: {
    cabecera: (unidad: string): string => `Time unit ${unidad} (base scenario) · Utilization in %`,
    base: (nombre: string): string => `${nombre} (base)`,
    etiquetaBase: 'base',
    mostrarTodos: 'Show every KPI',
    avisos: 'Warnings',
    significancia: 'Significance',
    marcaSignificativa: 'Significant difference (disjoint CI95)',
    /** The asterisk of the mark; a symbol, not text. */
    asterisco: '*',
    sinSignificancia:
      'No confidence intervals in this comparison: at least 2 replications per run are needed, ' +
      'so no significance marker is shown below.',
    /**
     * #356/#385 QA on PR #385: the generic `sinSignificancia` above says "at least 2
     * replications are needed", which is false when the real reason is a legacy run (no `n`)
     * mixed with a new one (with `n`) — both can well have 30 replications each. `CompareView`
     * picks this text instead of `sinSignificancia` when `compareWarnings().mixedReplicationDefinitions`
     * is the actual reason `significanceAvailable` is `false`.
     */
    sinSignificanciaMixtas:
      'Significance is not shown: the compared runs use different replication statistics (one ' +
      'was calculated before 1.0.0-beta.1).',
    leyenda:
      ' significant difference (CI95 without overlap). Highlighted cells are the ones that ' +
      'changed against the base.',
    /** Column header: the name and, in parentheses, whatever metadata exists. */
    columnaConMeta: (nombre: string, etiquetas: readonly string[]): string =>
      etiquetas.length === 0 ? nombre : `${nombre} (${etiquetas.join(' · ')})`,
    metaSemilla: (semilla: number): string => `seed ${semilla}`,
    metaReplicas: (n: number): string => `${n} replications`,
    metaUnidad: (unidad: string): string => `unit ${unidad}`,
    /** Cell with no value in the base (same spelling as `lila compare`). */
    sinValor: '-',
    noComparable: 'not comparable',
    celdaConDelta: (valor: string, delta: string): string => `${valor} (${delta})`,
    /** Utilization: percentage, same as in the CLI. */
    porCiento: (valor: string): string => `${valor}%`,

    /* Warnings derived from the run metadata (`compareWarnings.ts`, OP-05). */
    sinMoneda: 'no currency',
    avisoMonedas: (monedas: readonly string[]): string =>
      `Costs in different currencies (${monedas.join(' vs ')}): they are not compared without conversion.`,
    avisoUnidades: (unidades: readonly string[]): string =>
      `Different time units between runs (${unidades.join(' vs ')}): each value is shown with ` +
      'the unit of its own run.',
    avisoSignificancia:
      'No confidence intervals: ≥ 2 replications are needed to talk about significance.',
    /**
     * #356/#385: a legacy run (stored before 1.0.0-beta.1, no `n`) compared against a new one
     * (with `n`) can mark a false "significant" difference — `compare()` subtracts the raw
     * numbers without knowing they come from two different definitions. Comparing two legacy
     * runs against each other is not this case (same definition on both sides).
     */
    avisoReplicacionesMixtas:
      'The compared runs use different replication statistics (one was calculated before ' +
      '1.0.0-beta.1); significance marks are not shown.',
    avisoSemillas: (semillas: readonly number[]): string =>
      `Different seeds between runs (${semillas.join(' vs ')}): the runs do not share the same ` +
      'random sequence.',
    avisoReplicas: (replicas: readonly number[]): string =>
      `Different number of replications between runs (${replicas.join(' vs ')}).`,
  },

  /* ------------------------------------------------------------------ *
   * Charts of Results and Compare (#460, `GraficasSvg.tsx`)
   * ------------------------------------------------------------------ */
  graficas: {
    /** The chart's `<desc>` and alt text: every value, since the table is the source. */
    valor: (etiqueta: string, texto: string): string => `${etiqueta}: ${texto}`,
    sinDatos: 'No data to chart.',
    utilizacion: 'Utilization by resource (%)',
    instancias: 'Instances started by task',
    percentiles: (unidad: string): string => `Cycle and wait time percentiles (${unidad})`,
    ciclo: 'Cycle time',
    espera: 'Wait time',
    sinCompletados: 'No case completed, so cycle and wait time have no value to chart.',
    histograma: (unidad: string): string => `Cycle time per case (${unidad})`,
    histogramaSub: (casos: number, replicas: number): string =>
      replicas > 1
        ? `${casos} completed cases of replication 1 of ${replicas}`
        : `${casos} completed cases`,
    histogramaSinLog: 'The cycle time histogram needs this run’s per-case times, which are kept in memory only: run the scenario again to see it.',
    sinVentana: 'Every arrival fell inside the warm-up, so nothing was measured to chart.',
    error: 'This chart could not be drawn. The table has the values.',
    histogramaSinCasos: 'No case of replication 1 completed: there is no cycle time to distribute.',
    clase: (desde: string, hasta: string): string => `${desde} to ${hasta}`,
    casos: (n: number): string => (n === 1 ? '1 case' : `${n} cases`),
    ejeCasos: 'Cases',
    verDatos: 'Histogram data',
    columnaClase: (unidad: string): string => `Cycle time (${unidad})`,
    columnaCasos: 'Cases',
    comparar: 'Charts',
    compararCiclo: (unidad: string): string => `Cycle time average by scenario (${unidad})`,
    compararCosto: 'Cost per case by scenario',
    compararUtilizacion: 'Utilization by resource and scenario (%)',
    compararCostoNoComparable: 'Cost per case is not charted: the scenarios use different currencies.',
    compararDemasiados: (n: number): string => `Only the first 8 of the ${n} visible scenarios are charted; the tables show them all.`,
  },

  /* ------------------------------------------------------------------ *
   * Canvas: bpmn-js, bottleneck overlay and validation markers
   * (`Modeler.tsx`, `BottleneckOverlay.ts`, `ValidationMarkers.ts`)
   * ------------------------------------------------------------------ */
  lienzo: {
    /**
     * Caption of the minimap header, painted by `app.css` as `content: attr(data-titulo)`: a
     * pseudo-element cannot read a catalog, so `Modeler.tsx` writes the text on the element and
     * the stylesheet only draws it (uppercased by `text-transform`).
     */
    minimapa: 'Minimap',
    plegarMinimapa: 'Collapse minimap',
    desplegarMinimapa: 'Expand minimap',
    errorSinBpmn: 'The modeler has no BPMN open yet.',
    errorIdsReservados: (ids: string) => `The diagram cannot show elements with these ids: ${ids}. Rename them in the tool that wrote the file, or with the CLI: lila process export-bpmn, edit the id, lila process import.`,
    noDibujados: (ids: string) => `Not drawn on the canvas, and saving may drop it: ${ids}`,
    /** Context pad entries of a lane (#580). */
    moverCarrilArriba: 'Move lane up',
    moverCarrilAbajo: 'Move lane down',

    /** Floating label of the bottleneck overlay (#226): short above, complete in the `title`. */
    cuelloEtiqueta: (espera: string, utilizacion: number): string => `${espera} · ${utilizacion}%`,
    /** `espera` carries its unit, as in the tables. */
    cuelloTitulo: (espera: string, utilizacion: string): string =>
      `mean wait ${espera} · utilization ${utilizacion}%`,
    /** Short unit for the label; the `title` uses the scenario code. */
    unidadesCortas: { day: 'd', h: 'h', min: 'min', s: 's' },

    /** Validation marker: the disc and its native tooltip. */
    marcadorSimbolo: '!',
    /** The two keys come from the shortcut map (`atajos.ts`), formatted for the platform. */
    marcadorAcciones: (renombrar: string, panel: string): string => `${renombrar} rename · ${panel} properties`,
    marcadorTitulo: (mensajes: readonly string[], acciones: string): string =>
      `${mensajes.join('\n')}\n${acciones}`,
  },

  /* ------------------------------------------------------------------ *
   * Lane controls (#596): the canvas «+» and ⠿ handle (`controlesCarriles.ts`) and the lane
   * list and lane size of the properties panel (`PropertiesPanel.tsx`)
   * ------------------------------------------------------------------ */
  carriles: {
    /** What a lane without a name is called everywhere it is listed; `n` is its position. */
    sinNombre: (n: number): string => `Unnamed lane ${n}`,
    anadirAqui: 'Add a lane here',
    anadirEn: (posicion: number, pool: string): string => `Add a lane at position ${posicion} of «${pool}»`,
    asaTitulo: 'Drag to reorder · Alt+↑/↓',
    asa: (carril: string): string => `Lane «${carril}». Drag it, or press Alt+↑/↓, to move it`,
    titulo: 'Lanes',
    pista: 'Alt+↑/↓ on the canvas',
    lista: (pool: string): string => `Lanes of «${pool}»`,
    nombreDe: (n: number): string => `Name of lane ${n}`,
    resumen: (elementos: number, medida: string, valor: number): string =>
      `${elementos} ${elementos === 1 ? 'element' : 'elements'} · ${medida.toLowerCase()} ${valor}`,
    /** ↑ and ↓ of a row; a vertical pool stacks its lanes left to right. */
    subir: (carril: string): string => `Move «${carril}» up`,
    bajar: (carril: string): string => `Move «${carril}» down`,
    aLaIzquierda: (carril: string): string => `Move «${carril}» left`,
    aLaDerecha: (carril: string): string => `Move «${carril}» right`,
    borrar: (carril: string): string => `Delete «${carril}»`,
    anadirAlFinal: '+ Add a lane at the end',
    ayuda: 'No need to select the pool first: the «+» on its edge adds a lane right there. Drag a selected lane\'s handles to resize it.',
    confirmarTitulo: 'Delete lane',
    confirmarTexto: (carril: string, elementos: number): string =>
      `«${carril}» holds ${elementos} ${elementos === 1 ? 'element' : 'elements'}. Deleting the lane keeps ${elementos === 1 ? 'it' : 'them'} in the pool, in the lane that takes its room.`,
    confirmarBorrar: 'Delete lane',
    /** The size of a selected lane across the pool: its height, or its width in a vertical pool. */
    alto: 'Height',
    ancho: 'Width',
    medidaProblemas: {
      vacio: 'Enter a size.',
      numero: 'The size must be a number, for example 120.',
      minimo: (minimo: number): string => `The size must be at least ${minimo}: anything smaller leaves an element outside the lane.`,
      /** The minimum of a lane whose elements would fit in less: bpmn-js's smallest lane. */
      minimoVacio: (minimo: number): string => `The size must be at least ${minimo}.`,
      maximo: (maximo: number): string => `The size must be at most ${maximo}.`,
    },
  },

  /* Lane → role (#734, `LaneRole.tsx`): a catalog role made Responsible for a lane's activities. */
  carrilRol: {
    titulo: "Assign a role to this lane's activities",
    campo: "Role for this lane's activities",
    elegir: 'Pick a role to see which activities will get it.',
    anuncio: (n: number, rol: string): string =>
      `${n} ${n === 1 ? 'activity' : 'activities'} will get «${rol}» as Responsible (R).`,
    omitidasTitulo: 'Already have a Responsible, left as they are:',
    omitida: (actividad: string, roles: string): string => `${actividad} — ${roles}`,
    sinRol: 'no role',
    boton: 'Make Responsible (R)',
    resultado: (asignadas: number, omitidas: number): string =>
      `${asignadas} assigned, ${omitidas} skipped (already had a Responsible).`,
  },

  /* ------------------------------------------------------------------ *
   * Routes step and the canvas percentage fields (Lote M, C4: `PasoRutas.tsx`,
   * `etiquetasPorcentaje.ts`, the gateway block of the properties panel)
   * ------------------------------------------------------------------ */
  rutas: {
    cajaTitulo: (flujo: string, destino: string): string => `${flujo} → ${destino}`,
    campoLienzo: (flujo: string, compuerta: string): string => `Percentage of flow «${flujo}» of «${compuerta}»`,
    porciento: (n: number): string => `${n} %`,
    resto: (n: number): string => `rest ${n} %`,
    listaTitulo: 'Gateways',
    listaVacia: 'This process has no gateway that splits cases between two or more exits. Add an exclusive or inclusive gateway in Model to give it percentages.',
    listaAyuda: 'Percentages are also edited on the canvas, on the label of each flow.',
    volver: '← Gateways',
    flujosSalientes: 'Outgoing flows',
    tipoXor: 'Exclusive: each case takes a single exit',
    tipoOr: 'Inclusive: each exit is taken on its own',
    barraAria: (reparto: string, suma: number): string => `Split: ${reparto}. Adds up to ${suma} %`,
    porcentajeDe: (flujo: string): string => `Percentage of «${flujo}»`,
    haciaDestino: (destino: string): string => `→ ${destino}`,
    porDefecto: 'Default flow: takes the rest',
    suma100: 'Adds up to 100 %',
    listo: 'Ready to simulate.',
    sumaMal: (suma: number, diferencia: number): string =>
      `Adds up to ${suma} %: ${diferencia > 0 ? `${diferencia} points missing` : `${-diferencia} points over`}`,
    sumaMalCuerpo: 'The simulation will scale the split to 100 % and warn about it.',
    sumaCero: 'Every exit is at 0 %: no case can leave this gateway.',
    arreglo: (flujo: string, porcentaje: number): string => `Set «${flujo}» to ${porcentaje} %`,
    repartirIgual: 'Split evenly',
    notaTeclas: '↑/↓ adds or takes 5 %. On an inclusive gateway each exit has its own probability and they do not need to add up to 100 %.',
    union: 'Join gateway: it merges paths and does not split cases. It takes no parameters.',
    sumaPildora: (suma: number): string => `${suma} %`,
    propiedadesTitulo: 'Route split',
    invalido: 'Write a number from 0 to 100.',
    editarReparto: 'Edit the route split',
  },

  /* ------------------------------------------------------------------ *
   * «Validate paths» mode (`TokenSim.tsx`, LILA-065 and LILA-205 / #264)
   * ------------------------------------------------------------------ */
  tokenSim: {
    aviso:
      'bpmn-js token animation: this is not discrete-event simulation; it does not use the ' +
      'scenario and it produces no results.',
    /**
     * `bpmn-js-token-simulation@0.40.0` writes its UI with literal strings in the HTML: it does
     * not go through bpmn-js's `translate` service, so translating it means substituting the
     * texts in the canvas DOM (`traducirSimulacion` in `TokenSim.tsx`). The module already writes
     * English, so in this catalog the map is **empty**: no entry matches, nothing is rewritten,
     * and the text the module wrote is the text that stays. The `MutationObserver` still runs —
     * it is what would translate a node the module adds later — it simply finds nothing to change.
     */
    traducciones: {} as Readonly<Record<string, string>>,
    /** `title="Set animation speed = Slow"`: the prefix is translated, the speed looked up above. */
    prefijoVelocidad: 'Set animation speed = ',
    velocidad: (nombre: string): string => `Animation speed: ${nombre}`,
    /** `title="Focus process instance <id>"`. */
    prefijoInstancia: 'Focus process instance ',
    instancia: (id: string): string => `Go to instance ${id}`,
  },

  /* ------------------------------------------------------------------ *
   * Project, stores and simulation gate
   * (`project.ts`, `store/*.ts`, `simulationGate.ts`, `simulationClient.ts`, `modelerXml.ts`)
   * ------------------------------------------------------------------ */
  proyecto: {
    /** Names of the diagram «New» creates (they are seen on the canvas). */
    procesoNuevo: 'My process',
    inicio: 'Start',
    actividad: 'Activity',
    fin: 'End',
    /** Names of the two default scenarios of a new project. */
    escenarioAsIs: 'AS-IS',
    escenarioToBe: 'TO-BE',

    errorDocumento: 'Invalid project document or unsupported version.',
    errorDiagnostico: 'Invalid project diagnosis.',
    errorCorrida: 'Invalid saved run.',
    errorEntradasCorrida: 'The inputs of the saved run are invalid.',

    /** The five failures of the `.lila` CONTAINER (ADR-027), as opposed to the document's. */
    errorZip: 'This file is not a readable .lila (it could not be decompressed).',
    errorArchivoDanado: 'This .lila file is damaged: its records do not match its content. It was not changed.',
    errorSumaArchivo: (entry: string) => `This .lila file is damaged: ${entry} does not match its checksum. It was not changed. Open a backup or a recovery copy, or ask for the file again. To rescue the other files: unzip a copy, remove from the folder that file and any other that unzip reports as damaged, and open the folder as a project in the desktop app (if it does not open, try each folder inside "processes").`,
    errorSinManifiesto: 'The file has no "lila-project.json": it is not a .lila project.',
    errorManifiesto: 'The file\u2019s "lila-project.json" is invalid or of an unsupported version.',
    errorSinModelo: 'The file has no "model.bpmn": it is not a .lila project.',
    errorEntrada: 'The .lila file holds an entry whose path is not valid inside a project.',
    /** RM-04 § 10.1 (#933): refused before unpacking it. The file is intact. */
    errorLimiteDescomprimido:
      'This .lila file says it would take 2 GiB or more once unpacked, more than Lila opens. It was not changed and it is not damaged: unzip it with any ZIP tool and open the folder as a project in the desktop app, which has no such limit.',
    /** RM-04 § 10.1 and § 9.1: an archive past the ZIP limits, and two names a folder would merge. */
    errorLimiteArchivo:
      'This project would be too large for a .lila file (2 GiB and 65,535 entries at most); nothing was written. Saving it as a folder has no such limit.',
    /** RM-02 § 2.1: a map whose file would pass 2 MiB even written compactly. */
    errorLimiteMapa: 'A map of this project would be larger than 2 MiB, the most a map file may hold; nothing was written. Remove nodes or text from the map, then save again.',
    errorNombreDuplicado:
      'The copy to a folder was not written: two entries would be the same file on many systems (they differ only in letter case or Unicode form). Rename or remove one of them in the source, then save again.',
  },

  /** The processes of a repository (ADR-029, #498): the canvas tabs and their dialogs. */
  procesos: {
    nuevo: 'New process',
    tituloNuevo: 'New process in this project',
    tituloRenombrar: 'Rename process',
    nombre: 'Process name',
    /** Suggested name of the process the «+» creates: «Process 2», «Process 3»… */
    nombrePorDefecto: (n: number): string => `Process ${n}`,
    crear: 'Create',
    renombrar: 'Rename',
    renombrarProceso: (nombre: string): string => `Rename process ${nombre}`,
    borrar: 'Delete',
    borrarProceso: (nombre: string): string => `Delete process ${nombre}`,
    tituloBorrar: 'Delete process',
    confirmarBorrar: (nombre: string): string =>
      `Delete «${nombre}» with its scenarios and runs? The other processes of the project stay.`,
    /** #793: after `confirmarBorrar` when maps show the process; the nodes follow as a list. */
    confirmarBorrarEnMapas: 'These map nodes show it. They stay on their maps as placeholders, with the name they show now, pointing to nothing:',
    /** #1045: the others went while a rename or delete dialog was open. */
    soloUno: 'The project now has only one process, which cannot be renamed or deleted here. Nothing was changed.',
    /** #803: after the map nodes when roles link a resource pool of the process. */
    confirmarBorrarEnRoles: (n: number, roles: string): string =>
      `${n === 1 ? '1 role loses its link' : `${n} roles lose their link`} to this process's resource pools: ${roles}`,
    /** #970: after the roles when the process has KPI measurements (RM-05 § 10.4). */
    confirmarBorrarMediciones: (n: number): string =>
      `${n === 1 ? '1 KPI measurement of this process is kept' : `${n} KPI measurements of this process are kept`}. To delete ${n === 1 ? 'it' : 'them'}, open the KPI from «KPIs» in the File menu.`,
    /** Breadcrumb back from a called process (#461). */
    volverA: (nombre: string): string => `Back to ${nombre}`,
    /** Double-click on a call activity whose `calledElement` is not a process here (#461). */
    llamadaSinResolver: (destino: string): string =>
      `The call activity calls «${destino}», which is not a process of this project.`,
    llamadaSinDestino: 'This call activity does not name the process it calls.',
    llamadaMismoProceso: 'This call activity calls the process it is in.',
  },

  almacen: {
    /** #939, RM-04 § 16: an exported attachment the system's downloaded-file mark could not be put on. */
    adjuntoSinMarca: 'The copy was saved, but it is not marked as downloaded: the system will not warn you when you open it.',
    /** #573: the file type in Chrome and Edge's Open and Save dialogs. */
    tipoLila: 'Lila Modeler project',
    /** #573: earlier saves of the web app, `.lila.json`, in the Open dialog. */
    tipoLilaJson: 'Lila Modeler project (JSON)',
    /** #573: the web app's Save found its `.lila` changed since this window read or wrote it. */
    errorCambioExternoWeb: (nombre: string): string =>
      `${nombre} changed outside this window since it was last read or saved here, so nothing was saved. ` +
      'Open it again to get the other version, or use Save As to keep yours in another file.',
    errorSinBridge: 'DesktopStore requires `window.lila`: is it being instantiated outside Electron?',
    errorProyectoDistinto:
      'E-PROYECTO-DISTINTO: the document to save is not the active project; use "Save as" ' +
      'to write it into a new folder.',
    /** «Save as» of a loose diagram over the folder that already is its project (LILA-208). */
    errorMismaCarpeta:
      'This folder already has its model.bpmn; to turn the loose diagram into a project pick another folder.',
    /** #539: re-reading the open project after an outside change failed; `codigo` is the disk's code. */
    errorRecarga: (ruta: string, codigo: string): string =>
      `${codigo}: ${ruta} changed outside Lila but could not be read back; what is on screen is unchanged.`,
    /** `E-ARCHIVO-OCUPADO` from the disk (#466): another program holds the `.lila`'s lock. */
    errorArchivoOcupado: (ruta: string): string =>
      `E-ARCHIVO-OCUPADO: another program is saving ${ruta} right now, so nothing was saved. ` +
      'Try again in a moment.',
    /** `E-SOLO-LECTURA` from the disk (#1042): the `.lila` has no write permission. */
    errorSoloLectura: (ruta: string): string =>
      `E-SOLO-LECTURA: ${ruta} is read-only, so nothing was saved. Make it writable, or use Save As to keep yours in another file.`,
    /** `E-ENLACE-ROTO` from the disk (#1042): the `.lila` is a link that leads to no file. */
    errorEnlaceRoto: (ruta: string): string =>
      `E-ENLACE-ROTO: ${ruta} is a link that leads to no file, so nothing was saved. Use Save As to keep yours in another file.`,
    /** `E-GUARDADO-CORTADO` from the disk (#1031): the save lost its lock halfway. */
    errorGuardadoCortado: (ruta: string): string =>
      `E-GUARDADO-CORTADO: another program took over ${ruta} while this save was paused, so it stopped halfway and some files may be new and some old. ` +
      'Each replaced file has its previous copy beside it (*.prev-*). Open it again and check, or use Save As to write yours whole elsewhere.',
    /** `E-CAMBIO-EXTERNO` from the disk (#539): `nombre` changed outside Lila since it was last read. */
    errorCambioExterno: (nombre: string): string =>
      `E-CAMBIO-EXTERNO: ${nombre} was added, changed or removed outside Lila since Lila last read or saved the project, so nothing was saved. ` +
      'Use Save As to keep yours in another file. If the other version is still there, open it again to get it.',
    /** `E-CARPETA-OCUPADA` from the disk (#517): `ruta` holds another project's files. */
    errorCarpetaOcupada: (ruta: string): string =>
      `E-CARPETA-OCUPADA: ${ruta} holds files of another project or process, and saving would ` +
      `overwrite them. Choose another destination or move ${ruta} out of the way.`,
  },

  simulacion: {
    cancelada: 'The simulation was cancelled.',
    errorEscenarioDesconocido: (ruta: string): string => `Unknown scenario: ${ruta}`,
    errorFaltaModelORun: 'Missing model or run in the resolved scenario.',
    errorModeloDistinto: (delEscenario: string, activo: string): string =>
      `The scenario points at ${delEscenario}, but the active model is ${activo}.`,
    errorExportacionBloqueada: (detalle: string): string =>
      `Export blocked by lost content:\n${detalle}`,
  },

  /* ------------------------------------------------------------------ *
   * Replay of the event log on the diagram (#331)
   * ------------------------------------------------------------------ */
  animacion: {
    titulo: 'Replay',
    /** Button of the results header that jumps into the replay mode. */
    reproducirDesdeResultados: 'Play',
    reproducir: 'Play',
    pausar: 'Pause',
    reiniciar: 'Reset',
    velocidad: 'Speed',
    /** Simulated seconds per second of real time; `instantanea` jumps straight to the end. */
    velocidades: {
      '1': '1x',
      '10': '10x',
      '60': '60x',
      '600': '600x',
      instantanea: 'Instant',
    },
    /** Counter painted over each element: enabled / completed, with the queue in brackets. */
    contador: (iniciados: number, completados: number, cola: number): string =>
      `${iniciados}/${completados}${cola > 0 ? ` (${cola})` : ''}`,
    contadorTitulo: (iniciados: number, completados: number, cola: number, activos: number): string =>
      `Started ${iniciados} · completed ${completados} · queued ${cola} · in progress ${activos}`,
    /** Simulated clock: the date of the scenario plus the elapsed time of the replication. */
    reloj: (fecha: string): string => `Simulated time ${fecha}`,
    /** Same clock when the scenario has no start date: only the elapsed time. */
    relojSinFecha: (dia: number, hora: string): string => `Day ${dia}, ${hora} into the run`,
    recursos: 'Pools',
    columnaRecurso: 'Pool',
    columnaOcupados: 'Busy',
    columnaCapacidad: 'Capacity',
    /** Which replication is on screen; totals of a multi-replication run are means, this is not. */
    replicacion: (total: number): string =>
      `Replication 1 of ${total}: the counters on the diagram are for this replication only.`,
    truncado: (filas: number): string =>
      `Only the first ${filas} log rows were kept, so the tail of the replication is missing from the replay.`,
    /** No run for the selected scenario, or a run whose log is no longer in memory. */
    sinCorrida: 'Run the simulation to animate the selected scenario.',
    sinLog: 'This run has no event log in memory (it came from a saved file): run the simulation again to animate it.',
    fin: 'End of the replication.',
    progreso: (porcentaje: number): string => `${porcentaje}% of the replication`,
  },

  /* ------------------------------------------------------------------ *
   * Lote M, C1: the guided Simulate panel — numbered steps, «▶ Simulate», the step banner,
   * the selection header and the canvas labels of the step (`etiquetasPaso.ts`).
   * ------------------------------------------------------------------ */
  pasosSim: {
    simular: 'Simulate',
    /** Badge of «▶ Simulate»: problems that hold the run back. */
    insignia: (n: number): string => `${n} ${n === 1 ? 'problem' : 'problems'} to fix`,
    noSePuede: (n: number): string =>
      `Cannot simulate: ${n} ${n === 1 ? 'problem' : 'problems'} to fix. Taking you to the first one.`,
    pasoDe: (n: number, total: number, escenario: string): string => `Step ${n} of ${total} · ${escenario}`,
    /** The question each step answers: its heading, and the tab's tooltip. */
    titulos: {
      arrivals: 'When cases come in',
      times: 'How long each task takes',
      routes: 'Which share follows each path',
      resources: 'Who does each task',
      calendars: 'When each resource works',
      run: 'Horizon and replications',
    } as Record<string, string>,
    tabTitulo: (titulo: string, tecla: string): string => `${titulo} (${tecla})`,
    sinProblemas: 'no problems',
    bannerUno: 'One problem in this step',
    bannerVarios: (n: number): string => `${n} problems in this step`,
    sinPaso: 'Problems outside the steps',
    ir: 'Go',
    /** Selection header: the element, its kind, and that only this step's fields are shown. */
    soloEstePaso: (tipo: string): string => `${tipo} · only this step`,
    verTodo: 'Show all',
    verTodoTitulo: 'Clear the selection (Esc)',
    nada: (tipo: string, paso: string): string => `${tipo} without parameters in ${paso}.`,
    consejos: {
      task: 'A task is set in Times, Resources and Calendars.',
      start: 'A start event is set in Arrivals.',
      gateway: 'Its percentages are edited in Routes.',
      flow: 'A flow is edited in Routes, from its gateway.',
      errorBoundary: 'An error boundary event is set in Routes: how often its activity ends in that error.',
      end: 'End events have no parameters: they only count the cases that finish.',
      otro: 'Nothing to set here.',
    } as Record<string, string>,
    irA: (paso: string): string => `Go to ${paso}`,
    anterior: (paso: string): string => `← ${paso}`,
    siguiente: (paso: string): string => `${paso} →`,
    /** Arrivals */
    inicioDe: (nombre: string): string => `Start event · ${nombre}`,
    patron: 'Arrival pattern',
    limites: 'Limits',
    tasaHora: (porHora: string): string => `≈ ${porHora} per hour · around the clock`,
    tasaSemana: (porHora: string, porSemana: string, calendario: string): string =>
      `≈ ${porHora} per hour · ≈ ${porSemana} per week within «${calendario}»`,
    tasaSinMedia: 'Enter a mean above 0 to see the arrival rate.',
    soloDentro: 'Only arrive within',
    siempre: 'Always (24/7)',
    limitesAyuda: 'Leave the maximum empty for cases to keep arriving for the whole horizon.',
    /** Times */
    duracionMedia: 'Mean duration',
    sinDuracion: 'No duration',
    faltaDuracion: 'Missing duration: without one this task takes no time.',
    /** Run */
    horizonte: 'Horizon',
    replicas: 'Replications',
    avanzado: 'Advanced',
    calentamientoAyuda: 'Cases of the warmup do not count, so the process is measured once it is running.',
    replicasAyuda: '30 replications are usually enough. With the same seed, the same scenario always gives the same result.',
    confianza: 'Results report a 95 % confidence interval.',
    /** Canvas labels under each element (`etiquetasPaso.ts`). */
    etiquetas: {
      sinDuracion: 'No duration',
      sinRecurso: 'No resource',
      siempre: '24 h',
      cada: (tiempo: string): string => `every ${tiempo}`,
    },
    entradas: (n: number): string => `Entries of this scenario (${n})`,
    masAcciones: 'More',
  },

  /* ------------------------------------------------------------------ *
   * Shortcut map (`atajos.ts`, #413): one label per entry id, and one title per group. The keys
   * themselves are not text: `etiqueta()` formats them per platform.
   * ------------------------------------------------------------------ */
  atajos: {
    grupos: {
      archivo: 'File',
      buscar: 'Search',
      modos: 'Modes',
      simulacion: 'Simulation',
      lienzo: 'Canvas',
      paneles: 'Panels',
    },
    nuevo: 'New project',
    abrir: 'Open project',
    guardar: 'Save project',
    guardarComo: 'Save as',
    imprimir: 'Print the diagram',
    ajustes: 'Settings',
    paleta: 'Command palette',
    'modo:modelar': 'Model',
    'modo:simular': 'Simulate',
    'modo:resultados': 'Results',
    ejecutar: 'Run simulation',
    cancelar: 'Cancel the run',
    'paso:arrivals': 'Step 1: Arrivals',
    'paso:times': 'Step 2: Times',
    'paso:routes': 'Step 3: Routes',
    'paso:resources': 'Step 4: Resources',
    'paso:calendars': 'Step 5: Calendars',
    'paso:run': 'Step 6: Run',
    reproducir: 'Play or pause the tokens (Results)',
    zoomMas: 'Zoom in',
    zoomMenos: 'Zoom out',
    ajustarVista: 'Fit the diagram',
    renombrar: 'Rename the selected element',
    deshacer: 'Undo',
    rehacer: 'Redo',
    borrar: 'Delete the selection',
    seleccionarTodo: 'Select all',
    copiar: 'Copy',
    pegar: 'Paste',
    lazo: 'Lasso tool',
    mano: 'Hand tool',
    conectar: 'Connect tool',
    editarEtiqueta: 'Edit the label',
    reemplazar: 'Replace the element',
    alinearIzquierda: 'Align left',
    alinearCentro: 'Align center',
    alinearDerecha: 'Align right',
    alinearArriba: 'Align top',
    alinearMedio: 'Align middle',
    alinearAbajo: 'Align bottom',
    distribuirHorizontal: 'Distribute horizontally',
    distribuirVertical: 'Distribute vertically',
    izquierda: 'Show or hide the left column',
    derecha: 'Show or hide the right panel',
    diagramas: 'Show or hide the diagram tabs',
    estado: 'Show or hide the status bar',
    irModos: 'Move the focus to the modes',
    irPanel: 'Move the focus to the right panel',
    dock: 'Show or hide the results table',
  },

  /* ------------------------------------------------------------------ *
   * Extended attributes (#509)
   * ------------------------------------------------------------------ */
  atributos: {
    titulo: 'Extended attributes',
    deProceso: 'Process attributes',
    definir: 'Define attributes…',
    ninguno: (tipo: string): string => `No attributes are defined for ${tipo} yet.`,
    categorias: {
      task: 'tasks',
      gateway: 'gateways',
      event: 'events',
      subProcess: 'sub-processes',
      lane: 'pools and lanes',
      process: 'the process',
    },
    tipos: { text: 'Text', number: 'Number', list: 'List', date: 'Date' },
    sinValor: '—',
    porDefecto: (valor: string): string => `Default: ${valor}`,
    noEsOpcion: (valor: string): string => `${valor} (not an option)`,
    problemas: {
      number: 'Not a number. Use digits, with a dot for decimals (for example 4.5).',
      date: 'Not a date. Use year-month-day (for example 2026-09-28).',
      option: 'Not one of the list\'s options.',
    },
    huerfano: (ref: string): string => `${ref} (no definition)`,
    quitarHuerfano: (ref: string): string => `Remove the value of ${ref}`,
    dialogo: 'Define extended attributes',
    paraTipo: 'Element type',
    nombre: (n: number): string => `Name ${n}`,
    tipo: (n: number): string => `Type ${n}`,
    opciones: (n: number): string => `Options ${n}`,
    valorPorDefecto: (n: number): string => `Default ${n}`,
    quitar: (n: number): string => `Remove attribute ${n}`,
    anadir: 'Add attribute',
    guardar: 'Save',
    cancelar: 'Cancel',
    volver: 'Back',
    aplicar: 'Apply',
    errores: {
      nombre: 'Every attribute needs a name.',
      repetido: (nombre: string): string => `Two attributes are called ${nombre}.`,
      opciones: (nombre: string): string => `The list ${nombre} needs at least one option.`,
      porDefecto: (nombre: string): string => `The default of ${nombre} does not fit its type.`,
    },
    /** #1045: the diagram changed, or went, behind the dialog. */
    cambioLista: 'The project changed while this was open. This is the list now, with your edits: check it and save again.',
    cerradoSolo: '«Define extended attributes» closed because the project changed behind it. Nothing was changed.',
    confirmarTitulo: 'Existing values',
    confirmarTexto: 'These changes touch attributes that elements already have values for. Choose what to do with them.',
    renombrado: (antes: string, ahora: string): string => `${antes} is renamed to ${ahora}.`,
    cambiaTipo: (antes: string, ahora: string): string => `Its type changes from ${antes} to ${ahora}.`,
    opcionesQuitadas: (opciones: string): string => `Options removed: ${opciones}.`,
    conValores: (n: number, invalidos: number): string =>
      `${n} ${n === 1 ? 'element has' : 'elements have'} a value` +
      (invalidos === 0 ? ', and every one still fits.' : `; ${invalidos} no longer ${invalidos === 1 ? 'fits' : 'fit'}.`),
    limpiar: (n: number): string => `Clear the ${n} ${n === 1 ? 'value that no longer fits' : 'values that no longer fit'}`,
    repetidas: (n: number): string =>
      `${n} repeated ${n === 1 ? 'definition is' : 'definitions are'} ignored (the same attribute twice, for example after pasting a pool). Saving the definitions keeps one of each.`,
    varios: (n: number): string => `This element has ${n} values for this attribute, so it is read-only here: an edit would replace them all.`,
    saltosMezclados: 'This value mixes line break styles, which a text field cannot keep, so it is read-only here.',
    sinReferencia: 'Attribute without a reference',
    atributoN: (n: number): string => `Attribute ${n}`,
    etiquetas: { nombre: 'Name', tipo: 'Type', opciones: 'Options, one per line', porDefecto: 'Default value' },
    conservar: 'Keep the values',
    borrado: (nombre: string, n: number): string =>
      `${nombre} is deleted together with its ${n} ${n === 1 ? 'value' : 'values'}.`,
  },

  /* ------------------------------------------------------------------ *
   * Development demo pages (`*-demo.tsx`, outside the bundle)
   * ------------------------------------------------------------------ */
  demos: {
    cargando: 'Loading examples/pedido…',
    tituloResultados: 'Lila Modeler · Results (LILA-062 demo)',
    tituloComparar: 'Lila Modeler · Compare (LILA-063 demo)',
  },
  /* ------------------------------------------------------------------ *
   * Lote M, workstream C5: results on the map, compare inside Results, the scenario dropdown that
   * replaced the rail, and the results table that replaced the dock.
   * ------------------------------------------------------------------ */
  c5: {
    escenario: {
      rotulo: 'Scenario',
      base: 'Base',
      titulo: 'Choose, duplicate, rename or save the scenario',
      lista: 'Scenarios of the process',
      simulado: 'Simulated',
      sinSimular: 'Not simulated',
      enVentana: 'In the detached window',
      hereda: (padre: string): string => `Extends ${padre}`,
      heredaDe: 'Extends',
      ninguno: 'Nothing (base scenario)',
      guardar: 'Save project',
      duplicar: 'Duplicate',
      duplicarTitulo: 'Duplicate the active scenario; the copy extends it and can be renamed right away',
      renombrar: 'Rename',
      nombre: 'Scenario name',
      nombreAyuda: 'Enter keeps the name, Esc leaves it as it was',
      problemas: 'Problems of the scenario',
    },
    resultados: {
      barra: 'Results toolbar',
      meta: (replicas: number, semilla: string, unidad: string): string => `${replicas} ${replicas === 1 ? 'replication' : 'replications'} · seed ${semilla} · unit ${unidad}`,
      capas: 'Layers on the map',
      mapaCalor: 'Heat map',
      tokens: 'Tokens',
      compararCon: 'Compare with…',
      compararTitulo: 'Compare this scenario with another one; a scenario without results is simulated when you pick it',
      seSimulara: 'Not simulated · simulated when picked',
      sinOtros: 'There is no other scenario: duplicate this one first.',
      vacioKicker: 'No results',
      vacioTitulo: (nombre: string): string => `You have not simulated «${nombre}» yet`,
      vacioTexto: 'Press Simulate: the diagram stays here and shows the waits, the bottlenecks and the cases moving over it.',
      simularAhora: 'Simulate now',
      corriendo: 'Simulating…',
      errorKicker: 'The simulation stopped',
      errorTitulo: (n: number): string => (n === 1 ? '1 problem to fix' : `${n} problems to fix`),
      irAlPrimero: 'Go to the first one',
      reintentar: 'Retry',
      resumen: 'Summary',
      kpis: {
        ciclo: 'Cycle time',
        espera: 'Wait per case',
        completados: 'Completed cases',
        costoCaso: 'Cost per case',
        utilMax: 'Max. utilization',
        enCurso: 'In progress at the end',
      },
      kpiTitulos: {
        ciclo: 'Mean time from arrival to end, over every replication',
        espera: 'Mean time a case spent waiting for resources',
        completados: 'Cases that reached an end event, mean over the replications',
        costoCaso: 'Total cost divided by completed cases',
        utilMax: 'Utilization of the busiest resource',
        enCurso: 'Cases still in the process when the run ended (in a queue or being worked on)',
      },
      ic95: (desde: string, hasta: string): string => `95 % confidence interval ${desde} – ${hasta}`,
      cuellos: 'Bottlenecks',
      cuellosNota: 'The engine’s ranking: total wait for resources, then utilization.',
      tarea: 'Selected task',
      sinSeleccion: 'Pick a task on the map or in the table to see its detail.',
      casos: 'Cases',
      proceso: 'Mean processing',
      espera: 'Mean wait',
      utilizacion: 'Utilization',
      consejoCuello: 'It is in the engine’s bottleneck ranking: more capacity for its resource, or less work routed to it, shortens the wait.',
      consejoSinEspera: 'It barely waits: its resource is not what holds the cases back.',
      enVentana: 'The results are in another window.',
    },
    tabla: {
      region: 'Results table',
      vistas: 'Results table views',
      titulo: 'Results by task',
      sub: (replicas: number): string => `mean of ${replicas} ${replicas === 1 ? 'replication' : 'replications'} · durations in hours (minutes)`,
      plegar: 'Collapse the results table',
      desplegar: 'Expand the results table',
      redimensionar: 'Resize the results table',
      pestanas: { tareas: 'Tasks', detalle: 'Full results', log: 'Run log', avisos: 'Warnings' },
      columnas: {
        tarea: 'Task',
        recurso: 'Resource',
        casos: 'Cases',
        proceso: 'Mean processing',
        espera: 'Mean wait',
        esperaP95: 'Wait p95',
        utilizacion: 'Utilization',
        costo: 'Total cost',
      },
      utilizacionTitulo: 'Utilization of the busiest resource the task uses',
      costoTitulo: 'The task’s fixed cost over the run; resource costs are in Full results → Resources',
      p95Titulo: '95th percentile of the resource wait, from the run log sample',
      total: 'Total',
      notaPercentiles: (filas: number): string => `Mean: every replication. p95: replication 1 of the event log sample (${filas} rows), cases started after the warm-up.`,
      muestraParcial: (filas: number): string => `The wait is the mean over every replication. There is no p95: the run’s log sample stopped at ${filas} rows and would only cover its first cases.`,
      notaSinLog: 'The wait is the mean over every replication. There is no p95: this run has no event log in memory (run it again to see it).',
      nadie: 'Nobody',
      notaCosto: 'Total cost per task is the task’s own fixed cost. What the resources cost is in Full results → Resources.',
      exportarCsv: 'CSV',
      exportarCsvTitulo: 'Download the elements table (elements.csv)',
      exportarXlsx: 'XLSX',
      exportarXlsxTitulo: 'Download the workbook with every table',
    },
    tiempo: {
      barra: 'Token replay',
      reproducir: 'Play the tokens (Space)',
      pausar: 'Pause the tokens (Space)',
      reiniciar: 'Back to the start',
      velocidad: 'Speed',
      posicion: 'Simulated time',
      leyenda: 'Tint: wait compared with the task’s own processing time',
      niveles: { low: 'little wait', mid: 'comparable', high: 'waits longer than it works' },
      truncadoCorto: (filas: number): string => `Partial replay: first ${filas} log rows`,
      ocupacion: (recurso: string, ocupados: number, capacidad: number): string => `${recurso} ${ocupados}/${capacidad}`,
    },
    mapa: {
      espera: (t: string): string => `Wait ${t}`,
      esperaTitulo: (t: string): string => `Mean resource wait ${t}`,
      cuello: 'BOTTLENECK',
    },
    comparar: {
      comparando: 'Comparing',
      intercambiar: 'Swap sides',
      elegir: 'Choose scenario',
      leyenda: 'green = better · red = worse · ▲▼ up or down',
      cerrar: 'Close comparison',
      referencia: 'Reference',
      mapaDe: (nombre: string): string => `Map of ${nombre}`,
      mapaSub: 'heat by wait',
      mapaDeltaSub: 'difference in wait per task',
      valorRef: (nombre: string, valor: string): string => `${nombre}: ${valor}`,
      mejora: 'better',
      empeora: 'worse',
      igual: 'no change',
      deltaTitulo: (t: string): string => `Mean wait ${t} against the reference`,
      simulandoKicker: 'Simulating',
      simulando: (nombre: string): string => `Simulating «${nombre}»…`,
      simulandoTexto: 'It had no results yet; it runs with its own seed and replications.',
      canceladaKicker: 'Cancelled',
      cancelada: (nombre: string): string => `The run of «${nombre}» was cancelled`,
      canceladaTexto: 'The comparison waits until you run it again.',
      errorKicker: 'Could not simulate',
      errorTitulo: (nombre: string): string => `«${nombre}» has problems`,
      corregir: 'Fix it in Simulate',
      elegirOtro: 'Choose another scenario',
      vacioKicker: 'Compare',
      vacioTitulo: 'You need a second scenario',
      vacioTexto: 'Duplicate this one, change what you want to try and compare both.',
      duplicarComo: (nombre: string): string => `Duplicate ${nombre}`,
      detalle: 'Comparison tables and charts',
      sinMapa: 'The maps could not be drawn here. The tables below have every number.',
    },
    validarRutas: 'Validate paths',
    validarRutasTitulo: 'Walk tokens through the routes (Model only; not the simulation)',
    problemasPendientes: (n: number): string => (n === 1 ? '1 problem holds the run back' : `${n} problems hold the run back`),
    compararConEscenario: (nombre: string): string => `Compare with ${nombre}`,
  },
  /** Lote M, C6: the Simulate sub-bar's steps and the Results summary's two extra figures. */
  c6: {
    pasosBarra: 'Simulation steps',
    throughput: 'Throughput',
    throughputValor: (porHora: string): string => `${porHora} / h`,
    throughputTitulo: 'Completed cases per simulated hour, mean over the replications',
    costoTotal: 'Total cost',
    costoTotalTitulo: 'What the whole run cost: resources and fixed costs of every case, finished or not',
    pasoLienzo: (n: number): string => `Step ${n}`,
    pistasLienzo: {
      arrivals: 'Pick the start event',
      times: 'Pick a task to give it a duration',
      routes: 'Edit the % on the flow labels',
      resources: 'Pick a task',
      calendars: 'Pick a task to see its schedule',
      run: 'The run settings apply to the whole scenario',
    },
  },
  /** Lote M, C7: final polish. */
  c7: {
    /** The Resources hint when the diagram has lanes (C2: a click on a lane's name assigns it). Never the pool. */
    pistaRecursosCarril: 'Pick a task or the name of a lane',
    /** A selected pool or lane without a name: what the Simulate panel shows instead of its raw id. */
    sinNombre: { 'bpmn:Participant': 'Unnamed pool', 'bpmn:Lane': 'Unnamed lane' },
    /** The end of the replay on the time bar: one word, with the whole sentence in its title. */
    finCorto: 'End',
  },
  /** #1099: Studio's empty frame, the screen when it fails and the notices of a start that fell back to Classic. */
  estudio: {
    titulo: 'Studio (preview)',
    volver: 'Go to the classic interface',
    fallo: 'Studio could not go on. Your work is still here',
    noArranco: 'Studio did not finish opening last time, so this is the classic interface.',
    noCargo: 'Studio could not be loaded, so this is the classic interface.',
    cerrar: 'Close',
  },
  /** #704: the band over the beta build on Pages (`AvisoBeta.tsx`). */
  canal: {
    betaTexto: 'Beta: what comes after version 1.0, starting with the organization repository, built from the latest code on main. Projects here are kept apart from the stable app.',
    irEstable: 'Open the stable app',
    cerrar: 'Close the beta notice',
  },
  /** #653: the read-only viewer for phones and tablets (`Visor.tsx`). */
  visor: {
    modo: 'Viewer mode',
    editor: 'Full editor',
    avisoTitulo: "You're viewing the mobile version",
    avisoTexto: 'It is limited: it only shows the processes. Use Lila Modeler from a computer for the full system.',
    avisoOk: 'Got it',
  },
  /** #93: the catalog pickers of the properties panel, the version 3 confirmation and «Undo last catalog change». */
  /** #1014 (RM-06 § 3): units outside the organization, and the roles of those units. */
  externas: {
    casilla: 'External: outside the organization',
    invalida: 'The value in the file is not true or false, so it counts as not marked. Tick the box to replace it; tick it and clear it to remove it.',
    unidad: 'External',
    unidadPor: (unidad: string): string => `External (from ${unidad})`,
    rolPor: (unidad: string): string => `External (from ${unidad})`,
  },
  /** #1013: the suppliers and customers of a process, in the properties panel (RM-06 § 2). */
  partes: {
    titulo: { suppliers: 'Suppliers', customers: 'Customers' },
    anadir: { suppliers: 'Add supplier', customers: 'Add customer' },
    quitar: { suppliers: (nombre: string, tipo: string): string => `Remove supplier ${nombre}${tipo === '' ? '' : ` (${tipo})`}`, customers: (nombre: string, tipo: string): string => `Remove customer ${nombre}${tipo === '' ? '' : ` (${tipo})`}` },
    pista: 'Add a role or a unit',
    noEnCatalogo: 'Not in catalog',
    yaEsta: (nombre: string): string => `«${nombre}» is already in the list`,
    tipoDesconocido: 'Its type is neither a role nor a unit',
    enElPool: 'Some are on the pool. The next change to this list moves them to its process.',
  },
  /** #1255: what an element uses and makes, in the properties panel (RM-08 § 5). */
  objetos: {
    titulo: { uses: 'Uses', makes: 'Makes' },
    anadir: { uses: 'Add what it uses', makes: 'Add what it makes' },
    quitar: { uses: (nombre: string, tipo: string): string => `Remove ${nombre}${tipo === '' ? '' : ` (${tipo})`} from Uses`, makes: (nombre: string, tipo: string): string => `Remove ${nombre}${tipo === '' ? '' : ` (${tipo})`} from Makes` },
    pista: 'Add a product or data entity',
    tipoDesconocido: (tipo: string): string => `Its type${tipo === '' ? '' : ` «${tipo}»`} is neither a product nor a data entity`,
  },

  catalogo: {
    /** What an empty picker field invites, by the catalog type it expects: short, it shares a row in a narrow panel. */
    pista: { role: 'Pick a role', unit: 'Pick a unit', system: 'Pick a system', document: 'Pick a document', position: 'Pick a position', person: 'Pick a person', control: 'Pick a control', risk: 'Pick a risk', 'risk-scale': 'Pick a scale', kpi: 'Pick a KPI', product: 'Pick a product', 'data-entity': 'Pick a data entity' },
    /** A value that matches no object of a version 3 repository (RM-01 § 3.4): kept and shown with its id. */
    noEnCatalogo: (id: string): string => `${id} — not in catalog`,
    /** The listbox of a picker, named after its field («Role 1»). */
    opciones: (campo: string): string => `${campo}: catalog`,
    sinResultados: 'No matches',
    crear: (nombre: string): string => `Create «${nombre}»`,
    /** #1013: a field of several types says which one it would create. */
    crearDe: (tipo: string, nombre: string): string => `Create ${tipo.toLowerCase()} «${nombre}»`,
    /** #1013: rows left out of a long list. */
    masFilas: (sobran: number): string => `${sobran.toLocaleString('en')} more: type to narrow the list`,
    adoptar: 'Adopt',
    /** #773: the 5 × 5 of RM-03 § 4.4, the levels of a new risk scale; afterwards they are data. */
    escalaPorDefecto: {
      likelihoodLevels: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
      impactLevels: ['Insignificant', 'Minor', 'Moderate', 'Major', 'Severe'],
      bands: [{ name: 'Low', from: 1 }, { name: 'Medium', from: 5 }, { name: 'High', from: 12 }, { name: 'Critical', from: 20 }],
    },
    adoptarDe: (campo: string, id: string): string => `Adopt ${id} into the catalog (${campo})`,
    noAdoptable: (id: string): string => `${id} cannot be adopted as this field's catalog id: pick or create an object instead`,
    /** #675: a value that cannot be an id is adopted from the catalog panel, which lists what it rewrites first. */
    adoptarRevisando: 'Adopt…',
    adoptarRevisandoDe: (campo: string, id: string): string => `Review and adopt ${id} into the catalog (${campo})`,
    noAdoptableReescribe: (id: string): string => `${id} cannot be a catalog id: adopting it creates an object with a generated id and rewrites the references that hold it`,
    mejoraTitulo: 'Upgrade this project for the catalog?',
    mejoraTexto: (version: string): string =>
      `Adding an object to the catalog saves this project as a version 3 repository. Lila versions earlier than ${version} cannot open it after that. You are asked only once for this project.`,
    mejoraConfirmar: 'Upgrade and continue',
    deshacer: 'Undo last catalog change',
    /** #742: the tooltip of «Catalog…», «RACI matrix…» and «Process tree…» on a loose diagram, which has no catalog. */
    necesitaProyecto: 'Needs a project: save this diagram as a project first.',
    error: (detalle: string): string => `The catalog was not changed: ${detalle}`,
    /** #675: the undo of a change that rewrote processes, one of them edited since and not on the canvas. */
    deshacerEditado: (procesos: string): string =>
      `${procesos} was edited after that catalog change. Open it and undo from there, so that edit is kept.`,
    /** RM-07 § 10.4: the undo of a change that rewrote maps, one of them edited since. */
    deshacerMapaEditado: (mapas: readonly string[]): string => (mapas.length === 1
      ? `The map ${mapas[0]!} was edited after that catalog change: undoing it would lose that edit.`
      : `The maps ${mapas.join(', ')} were edited after that catalog change: undoing it would lose those edits.`),
    /** #1050: a change refused by one process, and why its model cannot be read or written back. */
    procesoRechazado: (proceso: string, motivo: string): string => `${proceso} cannot be rewritten: ${motivo}`,
    xmlRoto: 'its BPMN is not valid XML',
    noEsBpmn: 'it is XML, but not a BPMN model',
    noSeLee: 'its BPMN has content that Lila does not understand',
    /** The catalog panel (#674): a dialog from the File menu and ⌘K. */
    panel: {
      abrir: 'Catalog…',
      /** RM-03 § 4.3 (#789 reuses it): the notice above the persons table and form. */
      datosPersonales: 'What you write about a person (name, description, attributes) travels with every copy of this file.',
      titulo: 'Catalog',
      cerrar: 'Close',
      buscar: 'Search the catalog',
      pistaBuscar: 'Search by name or id',
      objetos: 'Catalog objects',
      /** The heading of each group; a type this build does not know is listed under its token. */
      tipos: { role: 'Roles', unit: 'Units', system: 'Systems', document: 'Documents', position: 'Positions', person: 'Persons', control: 'Controls', 'risk-scale': 'Risk scales', risk: 'Risks', kpi: 'KPIs', product: 'Products', 'data-entity': 'Data entities' },
      tipo: { role: 'Role', unit: 'Unit', system: 'System', document: 'Document', position: 'Position', person: 'Person', control: 'Control', 'risk-scale': 'Risk scale', risk: 'Risk', kpi: 'KPI', product: 'Product', 'data-entity': 'Data entity' },
      vacio: 'None yet',
      sinResultados: 'Nothing in the catalog matches',
      /** The usage count of an object; `pendiente` until the index is built — never «0 uses» before. */
      usos: (n: number): string => (n === 1 ? '1 use' : `${n} uses`),
      /** #736: the direct role count of a unit in the units tree. */
      roles: (n: number): string => (n === 1 ? '1 role' : `${n} roles`),
      /** #736: the mark and note on the unit a `parentRef` cycle is shown broken at. */
      ciclo: 'cycle',
      cicloNota: (unidad: string, padre: string): string => `Parent cycle: ${unidad}’s parent, ${padre}, is under it. Shown here as a root; nothing was changed.`,
      pendiente: 'Counting uses…',
      noDisponible: 'Uses unavailable',
      noDisponibleTexto: 'A process could not be read, so the uses cannot be counted.',
      nuevo: 'New object',
      nuevoTipo: 'Type of the new object',
      nuevoNombre: 'Name of the new object',
      crear: 'Create',
      nombreRepetido: (tipo: string): string => `Another ${tipo} already has this name. Names may repeat; the id tells them apart.`,
      elige: 'Select an object to see its details and where it is used.',
      detalle: (nombre: string): string => `Details of ${nombre}`,
      nombre: 'Name',
      nombreVacio: 'A name cannot be empty: the previous one is kept.',
      /** #1044: a close held by a draft the editor would drop. */
      sinGuardar: (campos: string, nombre: string): string => `Your edit of ${campos} of ${nombre} is not saved. Close again to discard it.`,
      id: 'Id',
      tipoCampo: 'Type',
      descripcion: 'Description',
      sinFormulario: 'This version lists these objects here but has no form for them yet. Edit them in Tables.',
      soloLectura: (tipo: string): string => `This object is of a type (${tipo}) from a newer version of Lila. It is shown as it is and cannot be edited here.`,
      campos: { external: 'External', unitRef: 'Unit', parentRef: 'Parent unit', ownerRef: 'Owner (role)', url: 'URL', roleRefs: 'Roles performed', positionRefs: 'Positions held', dependsOnRefs: 'Depends on', head: 'Heads its unit', kind: 'Kind', method: 'Method', frequency: 'Frequency', key: 'Key control', evidenceRefs: 'Evidence', scaleRef: 'Scale', controlRefs: 'Controls', componentRefs: 'Components', dataFields: 'Data fields', relatesTo: 'Relations', unit: 'Unit', target: 'Target', tolerance: 'Tolerance', direction: 'Direction', source: 'Source', metric: 'Metric', scenario: 'Scenario' },
      /** #773: the fixed tokens of a control (RM-03 § 4.6), shown translated. */
      opciones: {
        kind: { preventive: 'Preventive', detective: 'Detective', corrective: 'Corrective' },
        method: { manual: 'Manual', 'semi-automated': 'Semi-automated', automated: 'Automated' },
        frequency: { continuous: 'Continuous', 'per-event': 'Per event', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly', 'ad-hoc': 'Ad hoc' },
        direction: { higher: 'Higher is better', lower: 'Lower is better', target: 'Closest to the target' },
        source: { manual: 'Manual', simulated: 'Simulated', observed: 'Observed' },
        metric: {
          'process.cycleTime.mean': 'Cycle time, mean', 'process.cycleTime.p50': 'Cycle time, median', 'process.cycleTime.p90': 'Cycle time, 90th percentile', 'process.cycleTime.p95': 'Cycle time, 95th percentile', 'process.cycleTime.max': 'Cycle time, maximum',
          'process.waitTime.mean': 'Waiting time, mean', 'process.waitTime.p50': 'Waiting time, median', 'process.waitTime.p90': 'Waiting time, 90th percentile', 'process.waitTime.p95': 'Waiting time, 95th percentile', 'process.waitTime.max': 'Waiting time, maximum',
          'process.completed': 'Cases completed', 'process.throughputPerHour': 'Cases per hour', 'process.costPerCase': 'Cost per case', 'process.totalCost': 'Total cost', 'process.withinServiceLevel': 'Cases within the service level',
          'element.completed': 'Element: times completed', 'element.processing.mean': 'Element: processing time, mean', 'element.processing.max': 'Element: processing time, maximum',
          'element.resourceWait.mean': 'Element: wait for resources, mean', 'element.resourceWait.max': 'Element: wait for resources, maximum',
          'element.offHoursWait.mean': 'Element: off-hours wait, mean', 'element.offHoursWait.max': 'Element: off-hours wait, maximum',
          'element.queueLength.mean': 'Element: queue length, mean', 'element.queueLength.max': 'Element: queue length, maximum', 'element.fixedCostTotal': 'Element: total fixed cost',
        },
      },
      /** #774: under the controls of a risk (RM-03 § 6.4). */
      controlesNota: 'Controls are links; they do not change the assessment.',
      /** #813: the assessment of a risk (RM-03 § 6). */
      evaluacion: {
        pares: { inherent: 'Inherent', residual: 'Residual' },
        ejes: { inherentLikelihood: 'Inherent likelihood', inherentImpact: 'Inherent impact', residualLikelihood: 'Residual likelihood', residualImpact: 'Residual impact' },
        parSinEvaluar: { inherent: 'Inherent not assessed', residual: 'Residual not assessed' },
        sinEvaluar: 'Not assessed',
        elegirEscala: 'Choose a scale',
        seCrea: '5 × 5 (created when you assess)',
        fuera: 'outside the scale',
        incompleta: 'incomplete',
        sinElegir: 'No scale chosen: these values are not placed.',
        sinUbicar: 'Not placed: its scale is not in the catalog.',
        sinRejilla: 'The levels of this scale cannot be read.',
        pendiente: 'Not saved yet: choose a level of the scale for both likelihood and impact, or «Not assessed».',
        /** Keyed by the other pair, the one that has to be completed. */
        juntos: { inherent: 'Not saved yet: it is saved with the inherent assessment; complete that one.', residual: 'Not saved yet: it is saved with the residual assessment; complete that one.' },
        fecha: 'Assessed on',
        sinFecha: 'Undated',
        /** #1044: under a date that stays in the field and is not in the file. */
        fechaRetenida: {
          entera: 'Not saved yet: press Enter in this field to save it, or to see what it needs first.',
          aMedias: 'Not saved yet: complete the date or clear it, then press Enter in this field.',
        },
        rechazo: {
          revision: (nombre: string): string => `${nombre} changed meanwhile: choose again.`,
          noExiste: 'This risk is no longer in the catalog.',
          fecha: 'The date was not saved: write a year of four digits.',
          reparar: 'The date was not saved: repair the assessment first (choose a scale if asked, then complete each pair or set it to «Not assessed»).',
        },
      },
      si: 'Yes',
      no: 'No',
      /** #773: the levels and bands of a risk scale (RM-03 § 4.4, § 6.2). */
      escala: {
        probabilidad: 'Likelihood levels',
        impacto: 'Impact levels',
        nivelProbabilidad: (n: number): string => `Likelihood level ${n}`,
        nivelImpacto: (n: number): string => `Impact level ${n}`,
        nivelVacio: 'A level needs a label: the previous one is kept.',
        nuevoProbabilidad: 'New likelihood level',
        nuevoImpacto: 'New impact level',
        anadirProbabilidad: 'Add likelihood level',
        anadirImpacto: 'Add impact level',
        quitarProbabilidad: (nombre: string): string => `Remove the last likelihood level («${nombre}»)`,
        quitarImpacto: (nombre: string): string => `Remove the last impact level («${nombre}»)`,
        limites: 'A scale has 2 to 10 levels on each side.',
        confirmarGrupo: 'Confirm removing a level',
        confirmar: (n: number): string =>
          `${n === 1 ? '1 risk uses' : `${n} risks use`} this scale. Stored numbers keep their meaning by position: nothing is renumbered.`,
        confirmarQuitar: 'Remove the level',
        enUso: 'The level was not removed: these risks hold a higher value on it.',
        riesgos: 'Risks that hold a higher value',
        bandas: 'Bands',
        sinBandas: 'No bands',
        bandaNombre: (n: number): string => `Band ${n} name`,
        bandaDesde: (n: number): string => `Band ${n} from score`,
        bandaVacia: 'A band needs a name: the previous one is kept.',
        desdeInvalido: 'Write a whole number of 1 or more: the previous one is kept.',
        bandaQuitar: (n: number): string => `Remove band ${n}`,
        bandaNuevaNombre: 'New band name',
        bandaNuevaDesde: 'New band from score',
        bandaAnadir: 'Add band',
        quitarBorraEvaluaciones: 'Removing the references also removes the assessment (scale, likelihood, impact and date) of the risks listed here.',
      },
      /** #781, #789: a position or a person loaded read-only for a field this build cannot read. */
      soloLecturaCampo: (tipo: string, id: string): string => `${tipo}/${id} has a field this build cannot read (see the project’s problems); it is read-only until the file is fixed.`,
      /** #789: the list pickers (`ListaCatalogo`). */
      listaAnadir: 'Add',
      listaAnadirA: (campo: string): string => `Add to ${campo}`,
      listaQuitar: (campo: string, n: number): string => `Remove ${campo} ${n}`,
      listaRepetido: 'listed twice',
      cicloComponente: (componente: string, producto: string): string => `${componente} is ${producto} or contains it: as its component it would close a loop of components.`,
      entidad: {
        campoNombre: (n: number | null): string => (n === null ? 'New data field name' : `Data field ${n} name`),
        campoDescripcion: (n: number | null): string => (n === null ? 'New data field description' : `Data field ${n} description`),
        campoSubir: (n: number): string => `Move data field ${n} up`,
        campoBajar: (n: number): string => `Move data field ${n} down`,
        campoQuitar: (n: number): string => `Remove data field ${n}`,
        relacionEntidad: (n: number | null): string => (n === null ? 'New relation entity' : `Relation ${n} entity`),
        relacionPalabras: (n: number | null): string => (n === null ? 'New relation words' : `Relation ${n} words`),
        relacionQuitar: (n: number): string => `Remove relation ${n}`,
        palabras: 'Words',
        descartada: (casilla: string, texto: string): string => `Not saved: “${texto}”, typed in ${casilla}. That entry changed or is gone; type it again.`,
        entrantes: 'Relations of other entities to this one',
        notaCampos: 'Data fields describe the data. This is not a place for real records.',
        nombreLargo: 'A name has at most 80 characters.',
        descripcionLarga: 'A description has at most 240 characters.',
        palabrasLargas: 'The words of a relation have at most 80 characters.',
        unaLinea: 'Write one line of text, without control characters.',
        entidadVacia: 'Pick an entity.',
        demasiadosCampos: 'An entity has at most 100 data fields.',
        demasiadasRelaciones: 'An entity has at most 100 relations.',
      },
      /** #789: who is behind a role (`roleHolders`): its positions, then their persons. */
      responsables: 'Held by',
      sinResponsables: 'No position performs this role',
      /** #792: the pool links of a role (RM-03 § 7). */
      pools: {
        titulo: 'Simulation resource pools',
        proceso: (n: number) => `Process of link ${n}`,
        pool: (n: number) => `Pool of link ${n}`,
        quitar: (n: number) => `Remove link ${n}`,
        anadir: 'Add link',
        elegirProceso: 'Choose a process',
        elegirPool: 'Choose a pool',
        capacidad: (n: number) => `capacity ${n}`,
        porTurnos: 'capacity by shifts',
        recurso: (capacity: string, cost: number) => `${capacity} · ${cost} per busy hour`,
        sinRecurso: 'no such resource',
        sinPool: (process: string, pool: string) => `no scenario of process ${process} has a resource "${pool}"; the link is kept as it is.`,
        sinProceso: (pool: string, process: string) => `the resource pool link "${pool}" names process ${process}, which is not in the repository; it is kept as it is.`,
        malformado: 'poolLinks is not a list of { "process", "pool" } pairs without repeats; it is kept as it is.',
        poolsIncompletos: 'The list of pools is incomplete: there are too many to show.',
        noEvaluado: 'Not evaluated: there are too many scenarios to list.',
        masEscenarios: (n: number) => `and ${n} more scenarios`,
        masVinculos: (n: number) => `${n} more links are kept and not shown.`,
        reemplazar: 'Replace',
      },
      urlInvalida: 'The URL must start with http:// or https://',
      abrirEnlace: 'Open link',
      atributos: 'Attributes',
      sinAtributos: 'No attributes',
      atributoNombre: (n: number): string => `Attribute ${n} name`,
      atributoValor: (n: number): string => `Attribute ${n} value`,
      atributoQuitar: (n: number): string => `Remove attribute ${n}`,
      atributoNuevoNombre: 'New attribute name',
      atributoNuevoValor: 'New attribute value',
      atributoAnadir: 'Add attribute',
      dondeSeUsa: 'Where used',
      sinUsos: 'No process or catalog object uses it',
      /** RM-03 § 5.2: the element of a use by the process itself. */
      elProceso: 'the process',
      /** One use in a process: the process, the BPMN element and how it refers to the object. */
      usoProceso: (proceso: string, elemento: string, relacion: string): string => `${proceso} · ${elemento} · ${relacion}`,
      usoObjeto: (objeto: string, campo: string): string => `${objeto} · ${campo}`,
      usoMapa: (mapa: string, nodo: string): string => `map ${mapa}/${nodo}`,
      irAUso: (texto: string): string => `Go to ${texto}`,
      relaciones: {
        'responsibility:R': 'Responsible (R)', 'responsibility:A': 'Accountable (A)', 'responsibility:C': 'Consulted (C)', 'responsibility:I': 'Informed (I)',
        systemRef: 'System', documentRef: 'Document', input: 'Input', output: 'Output', riskRef: 'Risk', controlRef: 'Control', kpiRef: 'KPI',
        'supplier:role': 'Supplier', 'supplier:unit': 'Supplier', 'customer:role': 'Customer', 'customer:unit': 'Customer',
        'uses:product': 'Uses', 'uses:data-entity': 'Uses', 'makes:product': 'Makes', 'makes:data-entity': 'Makes',
      },
      sinResolver: 'Unresolved references',
      sinResolverNinguna: 'None: every reference points at a catalog object.',
      sinResolverFila: (id: string, tipo: string, donde: string): string => `${id} (${tipo}) — ${donde}`,
      /** #675: safe delete. An object in use is refused with its uses and two ways out; there is no forced delete. */
      borrar: 'Delete',
      borrarDe: (nombre: string): string => `Delete ${nombre}`,
      enUsoGrupo: (nombre: string): string => `${nombre} is in use`,
      enUso: (nombre: string, n: number): string =>
        `${nombre} was not deleted: it is in use (${n === 1 ? '1 reference' : `${n} references`}). Replace it with another object, or remove its references.`,
      enUsoLista: 'References that keep it in use',
      reemplazarPor: 'Replace with',
      reemplazarYBorrar: 'Replace and delete',
      quitarYBorrar: 'Remove references and delete',
      /** #675: adopting an unresolved value, after listing the references it resolves. */
      adoptarFila: (id: string, tipo: string): string => `Adopt ${id} (${tipo})…`,
      adoptarTitulo: (id: string, tipo: string): string => `Adopt «${id}» into the catalog (${tipo})`,
      adoptarConserva: (id: string): string => `A new object is created with the id ${id}. The references below already hold that id: no process is rewritten.`,
      adoptarReescribe: (id: string): string =>
        `«${id}» cannot be a catalog id, so the new object gets a generated id and every reference below is rewritten to it, in every process.`,
      adoptarLugares: 'References it resolves',
      adoptarSinLugares: 'No reference holds this value any more.',
      adoptarConfirmar: 'Adopt',
    },
  },
  /** The RACI view (#94): a dialog from the File menu and ⌘K, tasks × roles per process and across processes. */
  raci: {
    abrir: 'RACI matrix…',
    titulo: 'RACI matrix',
    cerrar: 'Close',
    alcance: 'Scope',
    esteProceso: 'This process',
    todos: 'All processes',
    elemento: 'Element',
    carril: 'Lane',
    pendiente: 'Reading the processes…',
    vacio: 'No element in this scope has responsibilities.',
    ilegible: (proceso: string, motivo: string): string => `${proceso} could not be read: ${motivo}`,
    error: (detalle: string): string => `The RACI matrix could not be built: ${detalle}`,
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
    /** #736: the filter by unit, descendant units included; hidden without units. */
    unidad: 'Unit',
    todasUnidades: 'All units',
    /** #737: the role report on a role's column header, over every process, as Word or HTML. */
    informe: 'Report',
    informeDe: (rol: string): string => `Role report of ${rol}`,
    informeComo: (formato: string, rol: string): string => `${formato}: role report of ${rol}`,
    formatos: { docx: 'Word', html: 'HTML' },
  },
  /** #971: the import of KPI values from a sheet (RM-05 § 8.2). */
  importarKpi: {
    titulo: 'Import KPI values',
    archivo: 'Excel or CSV file',
    leyendo: 'Reading the file…',
    error: (detalle: string): string => `The file cannot be imported: ${detalle}`,
    cuentas: (nuevas: number, sustituidas: number, iguales: number, rechazadas: number): string =>
      `${nuevas} to add, ${sustituidas} to replace, ${iguales} unchanged, ${rechazadas} refused.`,
    reemplazar: 'Replace stored values that differ',
    existentes: (n: number): string =>
      `${n === 1 ? '1 row has' : `${n} rows have`} another value than the stored one. Tick «Replace stored values that differ» to write ${n === 1 ? 'it' : 'them'}.`,
    seDescartan: (n: number, ocultas: number): string =>
      (n === 1 ? '1 stored value will be discarded. It is listed below.'
        : `${n} stored values will be discarded. They are listed below${ocultas === 0 ? '.' : `; ${ocultas} of them are not shown yet, use «Show more».`}`),
    futuras: (n: number): string =>
      (n === 1 ? '1 value is dated after today. It will not be the last value until that day.' : `${n} values are dated after today. They will not be the last value until that day.`),
    futura: 'future date',
    columnasIgnoradas: 'Ignored columns',
    sinComprobar: (n: number): string =>
      (n === 1 ? '1 element is written without being checked against its diagram.' : `${n} elements are written without being checked against their diagrams.`),
    secciones: { sustituidas: 'Discarded values (old → new)', rechazadas: 'Refused rows', nuevas: 'New values' },
    fila: (fila: number): string => `Row ${fila}`,
    filaColumna: (fila: number, columna: string | null): string => (columna === null ? `Row ${fila}` : `Row ${fila}, column ${columna}`),
    guardado: 'Stored',
    enElArchivo: 'In the file',
    nada: {
      hoja: 'Nothing to write: the sheet cannot be read as it is.',
      rechazadas: 'Nothing to write: no row that would change something was accepted.',
      iguales: 'Nothing to write: the file says what is already stored.',
      sinFilas: 'Nothing to write: no row has a date and a value.',
    },
    cambiado: (antes: string, ahora: string, filas: string, mas: number): string =>
      `The project changed since this preview, so the file was planned again. Check it before you apply.${
        filas === '' ? '' : ` Rows that differ: ${filas}${mas === 0 ? '' : ` and ${mas} more`}.`} ${
        antes === ahora ? `The counts are the same: ${ahora}` : `Before: ${antes} Now: ${ahora}`}`,
    ocupado: 'Nothing was written: a file is being read or saved. Try again when it finishes.',
    hecho: (nuevas: number, sustituidas: number, deshacer: string): string =>
      (nuevas + sustituidas === 0 ? 'Nothing changed.' : `Imported: ${nuevas} added, ${sustituidas} replaced. «${deshacer}» takes it all back.`),
    seguir: 'Go on with the new plan',
    aplicar: 'Apply',
    cancelar: 'Cancel',
    cerrar: 'Close',
    /** Why a row is not written, by the engine's reason (RM-05 § 9.3). */
    motivos: {
      'no-kpi': 'The catalog has no KPI with this id.',
      'read-only': 'This version cannot read every field of this KPI.',
      unreadable: (archivo: string): string => `The measurement file ${archivo} cannot be read and is kept as it is. Repair or remove it first.`,
      simulated: 'This KPI is simulated: its value is read from a saved run.',
      noSheet: 'No sheet to read: name one «kpi-observation», or leave only one visible sheet.',
      missingColumn: (columna: string): string => `The sheet has no «${columna}» column. The first row holds the column names, separated by commas, semicolons or tabs.`,
      repeatedColumn: (columna: string): string => `The sheet has two «${columna}» columns.`,
      alike: 'Two stored elements are written the same way in a sheet, so which one this row means is not known.',
      sameAs: (fila: number): string => `This row and row ${fila} give one measurement two contents.`,
      invalid: (campo: string): string => (campo === '' ? 'The row is not valid.' : `The «${campo}» of this row is not valid.`),
      'cell-type': {
        formula: 'The cell holds a formula without a calculated result.',
        shown: 'The cell is shown as a percentage, a date or a time, so its stored number is not the one on screen.',
        number: 'The cell is not a number. Write decimals with a point: 4.6, not 4,6.',
        date: 'The cell is not a date. Write it as YYYY-MM-DD, or use a date cell.',
      },
      'no-source': 'Neither the row nor the KPI says whether the value is manual or observed.',
      'no-process': (id: string): string => `The process ${id} is not in the repository.`,
      'unit-mismatch': (de: string | null, ahora: string | null): string =>
        `The unit of the row, ${de === null ? 'none' : `«${de}»`}, is not the unit of the KPI, ${ahora === null ? 'none' : `«${ahora}»`}.`,
      exists: 'Another value is stored for this place and date.',
      'duplicate-row': (fila: number): string => `Row ${fila} has the same KPI, place and date; neither is written.`,
      'not-found': 'There is no such measurement.',
      limitKpi: (max: number): string => `A KPI holds at most ${max} values.`,
      limitRepository: (max: number): string => `A repository holds at most ${max} values.`,
    },
  },
  /** #968: the KPI board. */
  tableroKpi: {
    importar: 'Import values…',
    exportar: (formato: string, filtrado = false): string => `Export ${filtrado ? 'all values' : 'values'} (${formato})`,
    archivo: 'KPI values',
    errorExportar: (detalle: string): string => `The values were not exported: ${detalle}`,
    exportIncompleto: (n: number): string => (n === 1 ? 'The export is not complete: 1 cell lost text or its row was left out.' : `The export is not complete: ${n} cells lost text or their rows were left out.`),
    exportSinArchivo: (ids: string): string => `Not in the export, because their measurement files cannot be read: ${ids}.`,
    abrir: 'KPIs',
    titulo: 'KPIs',
    proceso: 'Process',
    todos: 'All processes',
    cerrar: 'Close',
    pendiente: 'Reading the KPIs…',
    error: (detalle: string): string => `The KPIs cannot be shown: ${detalle}`,
    vacio: 'The catalog has no KPIs yet.',
    vacioProceso: 'No KPI applies to this process.',
    procesoSinLeer: 'This process could not be read, so which KPIs apply to it is not known.',
    columnas: { kpi: 'KPI', lugar: 'Place', valor: 'Value', meta: 'Target', estado: 'Status', origen: 'Source', fecha: 'Date', responsable: 'Owner' },
    estado: { met: 'Met', near: 'Near', missed: 'Missed' },
    sinEstado: 'No status',
    sinValor: 'No value',
    antiguo: {
      age: (fecha: string): string => `old (${fecha})`,
      'model-changed': (): string => 'old: the model changed since the run',
      'scenario-changed': (): string => 'old: the scenario changed since the run',
    },
    cuentas: 'Count by status',
    antiguos: 'Old',
    completo: 'Whole indicator',
    completoEn: 'Whole indicator, shown for',
    procesoAusente: (id: string): string => `${id} (process not in the repository)`,
    elementoAusente: (lugar: string): string => `${lugar} (not in the diagram)`,
    irA: (lugar: string): string => `Open ${lugar}`,
    abrirKpi: (nombre: string): string => `Show the values of ${nombre}`,
    fuentes: { manual: 'Manual', observed: 'Observed', simulated: 'Simulated' },
    sinFecha: 'date not recorded',
    corridaSinLeer: 'A saved run of this process could not be read, so this may not be the newest.',
    /** RM-05 § 6.4, by the reason code of the engine. */
    motivos: {
      unreadable: 'The measurement file cannot be read',
      'no-measurement': 'No measurement',
      conflict: 'The last date holds values that differ',
      'no-metric': 'The KPI has no metric',
      'process-unreadable': 'No link was read, and a process could not be read',
      'not-linked': 'No process or element has this KPI',
      'wrong-level': 'The metric does not apply to where the KPI is linked',
      'no-scenario': 'The process has no such scenario',
      'scenario-not-chosen': 'The process has several scenarios and the KPI names none',
      'no-run': 'No saved run',
      'not-in-run': 'The run has no such figure for this element',
      'no-cost': 'The scenario of the run has no costs',
      'not-entered': 'The scenario lacks what the metric measures',
      'no-observation': 'No case observed it',
      'unit-mismatch': 'The unit does not fit the metric',
      'other-unit': 'The last value is in another unit',
      'no-target': 'The KPI has no target',
      'no-direction': 'The KPI has no direction',
      'no-tolerance': 'The KPI has no tolerance',
    },
    mas: (vistos: number, total: number): string => `Show more (${vistos} of ${total})`,
    ilegibles: (n: number, nombres: string): string => `${n === 1 ? '1 process' : `${n} processes`} could not be read: ${nombres}`,
    sinKpi: 'Measurements without a KPI',
    mediciones: (n: number): string => (n === 1 ? '1 measurement' : `${n} measurements`),
    borrar: 'Delete…',
    borrarDe: (id: string): string => `Delete the measurements of ${id}…`,
    confirmar: (n: number, id: string, deshacer: string): string =>
      `Delete ${n === 1 ? 'the 1 measurement' : `the ${n} measurements`} of ${id}? «${deshacer}» brings ${n === 1 ? 'it' : 'them'} back.`,
    borrarSi: 'Delete measurements',
    cambiado: 'The measurements changed. Check them and confirm again.',
    yaNoEsta: 'Nothing was deleted: the project changed and there are no such measurements without a KPI any more.',
    avisos: (n: number): string => `Warnings (${n})`,
  },
  /** One KPI (#969): a series, its last value, its line and its values. */
  detalleKpi: {
    abrir: 'Values and history…',
    enCatalogo: 'Open in the catalog',
    serie: 'Series',
    ultimo: 'Last value',
    linea: 'Line',
    tituloLinea: (kpi: string, serie: string): string => `${kpi}, ${serie}: values over time`,
    descripcion: (n: number, desde: string, ultimo: string, fecha: string, meta: string | null): string =>
      `${n === 1 ? `1 value, of ${fecha}` : `${n} values, from ${desde} to ${fecha}`}. Last value on the line: ${ultimo}, ${fecha}. ${meta === null ? 'No target.' : `Target: ${meta}.`}`,
    meta: (meta: string): string => `Target ${meta}`,
    sinPuntos: 'There is no value to draw.',
    simuladoSinLinea: 'A simulated value has no history and no line.',
    fueraConflictos: (n: number): string => (n === 1 ? '1 date whose values differ is not on the line.' : `${n} dates whose values differ are not on the line.`),
    fueraUnidad: (n: number): string => (n === 1 ? '1 value in another unit is not on the line.' : `${n} values in another unit are not on the line.`),
    fueraFuturos: (n: number): string => (n === 1 ? '1 value dated in the future is not on the line.' : `${n} values dated in the future are not on the line.`),
    anteriores: (n: number): string => (n === 1 ? '1 older value is not on the line.' : `${n} older values are not on the line.`),
    valores: 'Values, newest first',
    pasados: 'Past values',
    sinMediciones: 'This series has no measurements.',
    columnas: { fecha: 'Date', valor: 'Value', fuente: 'Source', origen: 'Origin', notas: 'Notes' },
    marcas: { pasado: 'Past value: the KPI is simulated now', conflicto: 'Conflict: the values of this date differ', otraUnidad: 'In another unit', futuro: 'Future date' },
    copias: 'Values live in this file: two copies edited apart are not brought together on their own.',
    yaNoEsta: 'This KPI is not in the catalog any more.',
    otroProyecto: 'Another project was opened. Close this window.',
    sinResolver: 'Not found: this place is not in the diagram or the repository.',
  },
  /** The risk register (#782): a dialog from the File menu and ⌘K, all risks or those of the process on the canvas. */
  registroRiesgos: {
    abrir: 'Risk register…',
    titulo: 'Risk register',
    archivo: 'Risk register',
    cerrar: 'Close',
    alcance: 'Scope',
    todos: 'All risks',
    esteProceso: 'This process',
    pendiente: 'Reading the processes…',
    vacio: 'No risks in this project',
    vacioProceso: 'No risk or control in this process',
    riesgo: 'Risk',
    riesgos: 'Risks',
    responsable: 'Owner',
    controles: 'Controls',
    inherente: 'Inherent',
    residual: 'Residual',
    evaluado: 'Assessed',
    usadoEn: 'Used in',
    elemento: 'Element',
    elProceso: 'The process',
    usoProceso: (proceso: string): string => `${proceso} — the process`,
    sinUso: 'Not used in any process',
    sinEvaluar: 'Not assessed',
    incompleta: 'Incomplete',
    fueraDeEscala: 'Outside the scale',
    sinEscala: 'No scale chosen',
    sinNiveles: 'Scale without levels',
    escalaAusente: 'Scale not in catalog',
    sinFecha: 'Undated',
    abrirRiesgo: (riesgo: string): string => `Open ${riesgo} in the catalog`,
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    masUsos: (vistos: number, total: number): string => `Show more uses (${vistos} of ${total} shown)`,
    mas: (vistas: number, total: number): string => `Show more (${vistas} of ${total} rows shown)`,
    ilegible: (proceso: string, motivo: string): string => `${proceso} could not be read, so its uses are not listed: ${motivo}`,
    error: (detalle: string): string => `The risk register could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The risk register could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
    sinDibujo: (elemento: string): string => `${elemento} is not drawn in this diagram, so it cannot be selected.`,
    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
  },
  /** #1015: the SIPOC view of a process. */
  sipoc: {
    abrir: 'SIPOC…',
    titulo: 'SIPOC',
    pendiente: 'Reading the process…',
    columnas: { suppliers: 'Suppliers', inputs: 'Inputs', tasks: 'Process', outputs: 'Outputs', customers: 'Customers' },
    vacias: { suppliers: 'No suppliers', inputs: 'No inputs', tasks: 'No tasks', outputs: 'No outputs', customers: 'No customers' },
    sinRelacion: 'Each column is its own list: entries of different columns are not matched to each other.',
    sinCatalogo: 'This project has no catalog, so ids were not looked up.',
    sinProcesos: 'This file holds no process.',
    tipoAjeno: (tipo: string): string => (tipo === '' ? 'no type: neither a role nor a unit' : `type ${tipo}: neither a role nor a unit`),
    tipoDesconocido: (tipo: string): string => (tipo === '' ? 'no type' : `unknown type ${tipo}`),
    dentroDe: (subproceso: string): string => `Inside ${subproceso}`,
    nombradoPor: (nombre: string): string => `Where ${nombre} is named`,
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    abrirSipoc: (proceso: string): string => `Open the SIPOC of ${proceso}`,
    alPanel: 'Open the process panel',
    alPanelDe: (proceso: string): string => `Open the process panel of ${proceso}`,
    objetosDeDatos: (n: number): string => `Data objects and data stores drawn and not listed: ${n}.`,
    fuera: (n: number): string => `References outside any process, not listed: ${n}.`,
    exportarCsv: 'Export CSV',
    csvOmite: (omitido: string): string => `Exported. The CSV leaves out: ${omitido}.`,
    csvFuera: (n: number): string => `references outside any process: ${n}`,
    csvDatos: (datos: string): string => `data objects and data stores not listed: ${datos}`,
    ilegible: (motivo: string): string => `This process could not be read, so there is no table: ${motivo}`,
    error: (detalle: string): string => `The SIPOC could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The SIPOC could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
  },
  impacto: {
    abrir: 'Impact',
    titulo: 'Impact',
    tituloDe: (nombre: string): string => `Impact of ${nombre}`,
    vista: 'View',
    lista: 'List',
    arbol: 'Tree',
    pendiente: 'Computing the impact…',
    sinPersonas: 'Persons are never part of this report, on screen or in its files.',
    parcial: (n: number): string => `${n === 1 ? '1 process' : `${n} processes`} could not be read, so this report is partial.`,
    sinResolver: (n: number): string => (n === 1 ? '1 call resolves to no process: a caller may be missing.' : `${n} calls resolve to no process: callers may be missing.`),
    ambiguas: (n: number): string => `Calls hidden by a shared BPMN id: ${n}. They could also call the subject or a listed process.`,
    nada: (n: number): string => `Nothing found in ${n === 1 ? '1 process' : `${n} processes`}.`,
    grupos: { objects: 'Objects', elements: 'Elements', processes: 'Processes', maps: 'Maps' },
    elementosNota: 'Tasks, other elements and whole processes.',
    direct: 'Direct',
    indirect: 'Indirect',
    pasos: (n: number): string => `${n} steps away`,
    por: (nombre: string, como: string): string => `through ${nombre}, ${como}`,
    como: {
      unitRef: 'its unit', parentRef: 'its parent unit', ownerRef: 'its owner', roleRefs: 'a role it performs', dependsOnRefs: 'a system it depends on', componentRefs: 'one of its components', relatesTo: 'an entity it relates to', evidenceRefs: 'its evidence', controlRefs: 'one of its controls', scaleRef: 'its scale', 'responsibility:R': 'as responsible (R)', 'responsibility:A': 'as accountable (A)', 'responsibility:C': 'as consulted (C)', 'responsibility:I': 'as informed (I)', systemRef: 'as system', documentRef: 'as document', input: 'as input', output: 'as output', riskRef: 'as risk', controlRef: 'as control', kpiRef: 'as KPI', 'supplier:role': 'as supplier', 'supplier:unit': 'as supplier', 'customer:role': 'as customer', 'customer:unit': 'as customer', 'uses:product': 'used there', 'uses:data-entity': 'used there', 'makes:product': 'made there', 'makes:data-entity': 'made there',
    },
    comoOtra: (relacion: string): string => `as ${relacion}`,
    porElProceso: 'through the process itself',
    porElementos: (primero: string, resto: number): string => (resto === 0 ? `through its element ${primero}` : `through its elements: ${primero} and ${resto} more`),
    llama: (destino: string, desde: string): string => `calls ${destino} from ${desde}`,
    llamaDesde: (desde: string): string => `calls from ${desde}`,
    ambigua: 'ambiguous call',
    muestraProceso: (nombre: string): string => `shows the process ${nombre}`,
    muestra: (nombre: string): string => `shows ${nombre}`,
    yMas: (n: number): string => `and ${n} more`,
    masVias: (n: number): string => (n === 1 ? 'and 1 more way' : `and ${n} more ways`),
    mapa: 'Map node',
    ciclos: 'Cycles',
    cicloLlamada: (desde: string, elemento: string, hacia: string): string => `${desde} calls ${hacia} (${elemento})`,
    cicloObjeto: {
      unit: (desde: string, hacia: string): string => `${desde} is under ${hacia}`,
      system: (desde: string, hacia: string): string => `${desde} depends on ${hacia}`,
      product: (desde: string, hacia: string): string => `${desde} contains ${hacia}`,
    },
    cortado: (nombre: string): string => `cycle, cut here: goes back to ${nombre}`,
    cortadoMismo: 'cycle, cut here: back to itself',
    cortadoCon: (otro: string): string => `cycle, cut here: part of a cycle with ${otro}`,
    filasDelArbol: (desde: number, hasta: number, total: number): string => `Rows ${desde}–${hasta} of ${total}`,
    anteriores: 'Previous rows',
    siguientes: 'Next rows',
    abrirFichaProceso: (nombre: string): string => `Open the card of the process ${nombre}`,
    alMapa: (nombre: string): string => `Open the map at ${nombre}`,
    error: (detalle: string): string => `The impact report could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The impact report could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
  },
  /** The process card (#928): a read view of one process, from the File menu and ⌘K. */
  fichaProceso: {
    abrir: 'Process card…',
    titulo: 'Process card',
    archivo: 'Process card',
    cerrar: 'Close',
    proceso: 'Process',
    exportarXlsx: 'Export XLSX',
    pendiente: 'Reading the process…',
    secciones: {
      kpis: 'KPIs',
      roles: 'Roles',
      systems: 'Systems',
      documents: 'Documents',
      inputs: 'Inputs',
      outputs: 'Outputs',
      risks: 'Risks',
      controls: 'Controls',
      calls: 'Calls',
      calledBy: 'Called by',
    },
    ninguno: 'None',
    noEnCatalogo: 'not in catalog',
    sinProceso: 'no such process',
    ultimaCorrida: 'Last run',
    simulado: 'Simulated',
    sinSimular: 'Not simulated',
    escenario: 'Scenario',
    fechaDesconocida: 'date unknown',
    replicaciones: 'Replications',
    cifras: {
      started: 'Cases started',
      completed: 'Cases completed',
      inFlight: 'Cases in flight',
      cycleMean: 'Cycle time mean',
      cycleP50: 'Cycle time p50',
      cycleP90: 'Cycle time p90',
      waitMean: 'Wait time mean',
      throughput: 'Throughput (per hour)',
      costPerCase: 'Cost per case',
      totalCost: 'Total cost',
    },
    modeloCambio: 'The model has changed since this run',
    escenarioCambio: 'The scenario has changed since this run',
    detenida: 'This run was stopped before it finished',
    abrirObjeto: (nombre: string): string => `Open ${nombre} in the catalog`,
    abrirProceso: (nombre: string): string => `Open the process ${nombre}`,
    abrirEscenario: (nombre: string): string => `Open the scenario ${nombre}`,
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    mas: (vistas: number, total: number): string => `Show more (${vistas} of ${total} rows shown)`,
    ilegible: (motivo: string): string => `This process could not be read, so its lists are not shown: ${motivo}`,
    error: (detalle: string): string => `The process card could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The process card could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
  },
  /** The repository summary (#930): what is missing, by kind. */
  resumenRepositorio: {
    abrir: 'Repository summary',
    titulo: 'Repository summary',
    archivo: 'Repository summary',
    pendiente: 'Reading the repository…',
    total: (conHuecos: number, sinRevisar: number, total: number): string => `${conHuecos} of ${total} checks found gaps${sinRevisar > 0 ? ` · ${sinRevisar} not checked` : ''}`,
    parcial: 'Partial: not every process could be read',
    sinRevisar: { 'no-catalog': 'Not checked: no catalog', 'unreadable-process': 'Not checked: a process could not be read' },
    ilegibles: (n: number): string => `${n === 1 ? '1 process' : `${n} processes`} could not be read, so some checks are partial or not made:`,
    abrirProceso: (nombre: string): string => `Open the card of the process ${nombre}`,
    abrirNodo: (nodo: string, mapa: string): string => `Open the map ${mapa} at ${nodo}`,
    enMapas: (n: number): string => (n === 1 ? 'On 1 map' : `On ${n} maps`),
    falta: (tipo: string, id: string): string => `${tipo} not found: ${id}`,
    proceso: 'Process',
    mapa: 'Map',
    sinLlamado: 'no process chosen',
    enlace: { malformed: 'the link cannot be read', process: 'its process is not there', pool: 'no scenario has the pool' },
    evaluacion: (inherente: string, residual: string): string => `Inherent: ${inherente} · Residual: ${residual}`,
    secciones: {
      activitiesWithoutResponsible: {
        titulo: 'Activities without a responsible',
        hacer: 'Give each one an R in the RACI of the element.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'activity' : 'activities'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No activities to check' : `No gaps in ${m} ${m === 1 ? 'activity' : 'activities'}`),
      },
      unresolvedReferences: {
        titulo: 'References to missing objects',
        hacer: 'Add the missing object to the catalog, or point the reference at an existing one.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'reference' : 'references'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No references to check' : `No gaps in ${m} ${m === 1 ? 'reference' : 'references'}`),
      },
      unresolvedCalls: {
        titulo: 'Calls to missing processes',
        hacer: 'Choose the called process in the properties of the element.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'call' : 'calls'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No calls to check' : `No gaps in ${m} ${m === 1 ? 'call' : 'calls'}`),
      },
      unresolvedPoolLinks: {
        titulo: 'Broken resource pool links',
        hacer: 'Fix the link in the details of the role, in the catalog.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'pool link' : 'pool links'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No pool links to check' : `No gaps in ${m} ${m === 1 ? 'pool link' : 'pool links'}`),
      },
      unresolvedMapTargets: {
        titulo: 'Map nodes that point nowhere',
        hacer: 'Point the node at an existing process or map.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'map link' : 'map links'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No map links to check' : `No gaps in ${m} ${m === 1 ? 'map link' : 'map links'}`),
      },
      unusedObjects: {
        titulo: 'Unused objects',
        hacer: 'Roles, units, systems, documents, risks, controls, products and data entities that nothing uses: use them, or delete them in the catalog.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'object' : 'objects'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No objects to check' : `No gaps in ${m} ${m === 1 ? 'object' : 'objects'}`),
      },
      risksWithoutControl: {
        titulo: 'Risks without a control',
        hacer: 'Link a control to each risk.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'risk' : 'risks'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No risks to check' : `No gaps in ${m} ${m === 1 ? 'risk' : 'risks'}`),
      },
      elementsWithUncontrolledRisk: {
        titulo: 'Elements with an uncontrolled risk',
        hacer: 'Add a control to the element, or to its risk.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'element with a risk' : 'elements with a risk'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No elements with a risk' : `No gaps in ${m} ${m === 1 ? 'element with a risk' : 'elements with a risk'}`),
      },
      risksWithoutAssessment: {
        titulo: 'Risks without an assessment',
        hacer: 'Give each risk its inherent likelihood and impact.',
        huecos: (n: number, m: number): string => `${n} of ${m} ${m === 1 ? 'risk' : 'risks'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No risks to check' : `No gaps in ${m} ${m === 1 ? 'risk' : 'risks'}`),
      },
    },
    error: (detalle: string): string => `The repository summary could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The repository summary could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
  },
  /** The object card (#929): a read view of one catalog object. */
  fichaObjeto: {
    abrir: 'Open card',
    comando: (nombre: string): string => `Object card: ${nombre}`,
    titulo: 'Object card',
    archivo: 'Object card',
    volver: 'Back',
    editar: 'Edit in catalog',
    incluirPersonas: 'Include names of persons',
    pendiente: 'Reading the repository…',
    sinDescripcion: 'No description',
    secciones: {
      references: 'References',
      assessment: 'Assessment',
      holders: 'Holders',
      poolLinks: 'Resource pools',
      processUses: 'Used in processes',
      objectUses: 'Used by other objects',
      mapUses: 'On maps',
      unreadable: 'May be used there',
    },
    grupo: (nombre: string): string => `Group: ${nombre}`,
    sinUso: 'This object is not used.',
    sinUsoLegible: 'No use found in the processes that could be read.',
    noLegible: 'process could not be read',
    sinResolver: 'not found',
    ubicado: 'Placed',
    estado: 'State',
    probabilidad: 'Likelihood',
    impacto: 'Impact',
    puntaje: 'Score',
    abrirFicha: (nombre: string): string => `Open the card of ${nombre}`,
    noEsta: 'This object is no longer in the catalog.',
    error: (detalle: string): string => `The object card could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The object card could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
  },
  /** The risk heatmap (#785): a dialog from the File menu and ⌘K, one scale, inherent or residual. */
  mapaRiesgos: {
    abrir: 'Risk heatmap…',
    titulo: 'Risk heatmap',
    archivo: 'Risk heatmap',
    cerrar: 'Close',
    escala: 'Scale',
    base: 'Basis',
    opciones: { inherent: 'Inherent', residual: 'Residual' },
    bases: { inherent: 'inherent', residual: 'residual' },
    leyenda: (escala: string, base: string): string => `${escala} — ${base}`,
    esquina: 'Likelihood \\ Impact',
    sinEscalas: 'No risk scale yet. Create one in the catalog.',
    abrirCatalogo: 'Open catalog',
    sinRejilla: (escala: string): string => `${escala} has no levels, so there is no grid to show.`,
    sinEvaluar: (n: number): string => `Not assessed (${n})`,
    noColocables: (n: number): string => `Not placeable (${n})`,
    escalaAusente: (n: number): string => `Scale not in catalog (${n})`,
    fueraDeEscala: 'outside the scale',
    incompleta: (base: string): string => `${base} incomplete`,
    sinEscala: 'with no scale chosen',
    sinNiveles: 'on a scale without levels',
    abrirRiesgo: (riesgo: string): string => `Open ${riesgo} in the catalog`,
    mas: (vistos: number, total: number): string => `Show more (${vistos} of ${total} risks shown)`,
    errorExportar: (detalle: string): string => `The risk heatmap could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
  },
  /** The risk–control matrix and the coverage lists (#787). A listed control says nothing about whether it works (RM-03 § 6.4). */
  matrizRiesgos: {
    abrir: 'Risk–control matrix…',
    titulo: 'Risk–control matrix',
    archivo: 'Risk–control matrix',
    cerrar: 'Close',
    pestanaMatriz: 'Matrix',
    pestanaCobertura: 'Coverage',
    nota: 'A control listed here is meant for the risk; it says nothing about whether it works.',
    pendiente: 'Reading the processes…',
    vacio: 'No risks or controls in this project',
    ninguno: 'None',
    riesgo: 'Risk',
    riesgos: 'Risks',
    controles: 'Controls',
    fueraDelCatalogo: 'Controls not in catalog',
    aborda: 'addresses',
    nRiesgos: (n: number): string => `${n} ${n === 1 ? 'risk' : 'risks'}`,
    nControles: (n: number): string => `${n} ${n === 1 ? 'control' : 'controls'}`,
    rangoRiesgos: (desde: number, hasta: number, total: number): string => `Risks ${desde}–${hasta} of ${total}`,
    rangoControles: (desde: number, hasta: number, total: number): string => `Controls ${desde}–${hasta} of ${total}`,
    riesgosAntes: 'Previous risks',
    riesgosDespues: 'Next risks',
    controlesAntes: 'Previous controls',
    controlesDespues: 'Next controls',
    demasiada: (riesgos: number, controles: number): string => `The matrix is not drawn: ${riesgos} risks by ${controles} controls is too large. The coverage lists are complete.`,
    sinControles: (n: number): string => `Risks without controls (${n})`,
    sinRiesgos: (n: number): string => `Controls without risks (${n})`,
    sinControl: (n: number): string => `Risks with no control on the same element (${n})`,
    sinControlAlMenos: (n: number): string => `Risks with no control on the same element (at least ${n}, incomplete)`,
    elProceso: 'the process',
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    abrirRiesgo: (riesgo: string): string => `Open ${riesgo} in the catalog`,
    abrirControl: (control: string): string => `Open ${control} in the catalog`,
    mas: (vistas: number, total: number): string => `Show more (${vistas} of ${total} shown)`,
    ilegible: (proceso: string, motivo: string): string => `${proceso} could not be read, so this list is not complete: ${motivo}`,
    error: (detalle: string): string => `The risk–control matrix could not be built: ${detalle}`,
    errorExportar: (detalle: string): string => `The risk–control matrix could not be exported: ${detalle}`,
    incompleto: (celdas: number): string => `Exported, but ${celdas} cell(s) could not be written whole.`,
    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
  },
  /** The process tree (#735): a dialog from the File menu and ⌘K, derived from the call activities. */
  arbolProcesos: {
    abrir: 'Process tree…',
    titulo: 'Process tree',
    cerrar: 'Close',
    pendiente: 'Reading the processes…',
    error: (detalle: string): string => `The process tree could not be built: ${detalle}`,
    ciclo: 'cycle',
    cicloNota: 'Already above in this branch: not expanded.',
    llamadoDesde: 'Called by',
    irA: (elemento: string, proceso: string): string => `Go to ${elemento} in ${proceso}`,
    abrirProceso: 'Open',
    usadoEn: 'Used in',
    sinLlamadas: 'Not called by any process',
    soloEnCiclo: 'Called only by processes below it, in a cycle.',
    sinResolver: 'Unresolved calls',
    sinDestino: 'no called process',
    noExiste: (destino: string): string => `«${destino}» is not a process of this project`,
    arbolTruncado: 'The tree is too large to show whole: the branches marked «cut» call processes that are not shown.',
    cortado: 'cut',
    rutasTruncadas: 'Only the shortest paths are shown: there are more.',
    /** #796: under «Used in», the map nodes that show the process (RM-02 § 6: a separate list). */
    enMapas: 'On maps',
    enNingunMapa: 'Not on any map',
    /** #1050: a process whose model cannot be read is listed with why. */
    ilegible: (motivo: string): string => `Lila cannot read or rewrite it: ${motivo}`,
    llamadaIlegible: (proceso: string, motivo: string): string => `Lila cannot read or rewrite ${proceso}: ${motivo}`,
    ilegibles: (n: number): string => `Lila cannot read or rewrite ${n === 1 ? '1 process' : `${n} processes`}; why is said on each.`,
  },
  /** The organization chart (#790): a dialog from the File menu and ⌘K, derived from the catalog. */
  organigrama: {
    abrir: 'Organization chart…',
    titulo: 'Organization chart',
    cerrar: 'Close',
    jefe: 'Head',
    desempena: (roles: string): string => `Performs: ${roles}`,
    reportaA: (puestos: string): string => `Reports to: ${puestos}`,
    yOtros: (n: number): string => `and ${n} more`,
    puestosSinUnidad: 'Positions without a unit',
    personasSinPuesto: 'Persons without a position',
    sinPuestos: 'No positions yet: add them in the catalog.',
    vacio: 'Nothing to show yet.',
  },
  /** #807: the tables as keyboard grids: why a cell cannot be edited, and what the live region says. */
  tabla: {
    identidad: 'Identity: never edited',
    mostradoDe: (campo: string): string => `Shown from ${campo}`,
    adjuntoEnPanel: 'Set in the catalog panel',
    atributosEnPanel: 'Edited in the catalog panel',
    delDiagrama: 'Shown from the diagram',
    abrirParaEditar: (proceso: string): string => `Open ${proceso} to edit it`,
    noAplica: 'Does not apply to this row',
    guardado: (columna: string, fila: string): string => `Saved: ${columna} of ${fila}`,
    /** The editor's accessible name. */
    editor: (columna: string, fila: string): string => `${columna} of ${fila}`,
    /** QA of #807: typed text the table could not keep (its row is gone, or another tab was opened). */
    descartada: (columna: string, fila: string): string => `Not saved: your edit of ${columna} of ${fila} was discarded.`,
    /** QA of #869: the dialog does not close over an open edit with typed text. */
    pendiente: (columna: string, fila: string): string => `Your edit of ${columna} of ${fila} is not saved: press Enter to save it or Esc to discard it first.`,
    /** #809: the picker of a reference cell. */
    ninguno: 'None',
    masOpciones: (n: number): string => `${n} more: type to narrow the list`,
    /** #809: ⌘Z in a catalog tab is «Undo last catalog change». */
    deshecho: 'Catalog change undone.',
    noDeshecho: 'The catalog change was not undone.',
    nadaQueDeshacer: 'There is no catalog change to undo.',
    sinRehacer: 'Catalog changes cannot be redone.',
    /** #810: the Elements tab writes the canvas process; ⌘Z / ⇧⌘Z there are the diagram's. */
    enPropiedades: 'Picked in Properties',
    /** #881: the cells of the catalog tabs that are set in the panel's forms. */
    evaluacionEnFormulario: 'Assessed in the risk form of the catalog panel',
    escalaEnFormulario: 'Edited in the risk scale form of the catalog panel',
    poolsEnFormulario: 'Edited in the role form of the catalog panel',
    banda: (nombre: string, desde: number): string => `${nombre} from ${desde}`,
    enColumnasAtributo: 'Edited in the attribute columns',
    idsSinCatalogo: 'No catalog: type the ids in the id column',
    /** #812: the extended attribute columns (#509). `categorias` names an element type inside a sentence. */
    noAplicaA: (categoria: string): string => `Does not apply to ${categoria}`,
    categorias: { task: 'task', gateway: 'gateway', event: 'event', subProcess: 'sub-process', lane: 'pool or lane', process: 'process' },
    tipoDesconocido: (tipo: string): string => `Unknown attribute type ${tipo}`,
    porDefecto: 'default',
    elegirFecha: (columna: string): string => `Pick a date for ${columna}`,
    pistaFecha: 'YYYY-MM-DD',
    elegidos: (lista: string): string => `Picked: ${lista}`,
    deshechoLienzo: 'Diagram change undone.',
    rehechoLienzo: 'Diagram change redone.',
    nadaQueDeshacerLienzo: 'There is nothing to undo on the diagram.',
    nadaQueRehacerLienzo: 'There is nothing to redo on the diagram.',
    /** #809: why a catalog cell was not written, per refusal reason (RM-03 § 10). `tipos` names a type inside a sentence. */
    tipos: { role: 'role', unit: 'unit', system: 'system', document: 'document', position: 'position', person: 'person', 'risk-scale': 'risk scale', risk: 'risk', control: 'control', kpi: 'KPI', product: 'product', 'data-entity': 'data entity' } as Record<string, string>,
    motivo: {
      revision: (nombre: string, esperada: number, actual: number): string =>
        `${nombre} changed since you started editing (revision ${esperada} → ${actual}). Your text is kept: Enter applies it to the current version, Esc discards it.`,
      noEsId: (tipo: string, columna: string): string => `Not an id: pick the ${tipo} by name in the ${columna} column.`,
      sinReferencia: (tipo: string, id: string): string => `No ${tipo} has the id ${id}.`,
      cicloComponentes: 'A component of this product is the product itself or contains it: it would close a loop of components.',
      dependeDeSi: (sistema: string): string => `${sistema} cannot depend on itself.`,
      ciclo: (unidad: string, padre: string): string => `${padre} is ${unidad} or under it: as its parent it would close a cycle.`,
      sinOpcion: (texto: string): string => `Nothing matches «${texto}»: pick an option from the list.`,
      noExiste: 'This object is no longer in the catalog.',
      noAplicado: 'The catalog changed meanwhile: nothing was written. Enter tries again.',
      otro: (detalle: string): string => `Not saved: ${detalle}`,
      /** #810: the Elements tab. */
      sinReferenciaOtroTipo: (tipo: string, id: string, otro: string): string => `No ${tipo} has the id ${id}: it is a ${otro}'s.`,
      repetida: (tipo: string, id: string): string => `Repeated ${tipo}: ${id} is listed twice.`,
      listaInvalida: 'Not a list of ids: separate them with «;», or write a JSON array of ids.',
      relacionRepetida: 'The same relation is there twice: the same entity with the same words.',
      control: (codigo: string): string => `The text has a character a BPMN file cannot hold (${codigo}): remove it.`,
      sinElemento: 'This element is no longer on the diagram: nothing was written.',
      otraLectura: 'The project was read again after this row was: nothing was written.',
      noEsBooleano: 'Write TRUE or FALSE, or leave it empty.',
      noEsOpcion: (valores: string): string => `Write one of: ${valores}.`,
      /** #812: a JSON array of several values pasted or filled into an attribute cell. */
      variosValores: 'Several values: an attribute cell takes one. Nothing was written.',
    },
    /** #811: bulk changes (paste, fill down, clear, one text into every selected cell): all of it or nothing. */
    lote: {
      titulo: 'Refused cells',
      cerrar: 'Dismiss the list',
      rechazadas: (n: number): string => `${n === 1 ? '1 cell' : `${n} cells`} could not take ${n === 1 ? 'its' : 'their'} value: nothing was written.`,
      rechazo: (fila: string, columna: string, motivo: string): string => `${fila} · ${columna}: ${motivo}`,
      soloLectura: 'This cell is read-only.',
      noCabe: (alto: number, ancho: number, filas: number, columnas: number): string =>
        `Nothing was pasted: the clipboard holds ${alto} × ${ancho} cells (rows × columns), and from this cell there is room for ${filas} × ${columnas}.`,
      vacio: 'Nothing to paste: the clipboard holds no text.',
      ocupado: 'Wait: the last change is still being written.',
      guardadas: (n: number): string => `Saved: ${n === 1 ? '1 cell' : `${n} cells`}.`,
      companeras: (n: number): string => `${n === 1 ? '1 name cell was' : `${n} name cells were`} ignored: paste ids into the id column.`,
      intactas: (n: number): string => (n === 1 ? '1 read-only cell was left as it is.' : `${n} read-only cells were left as they are.`),
      /** A pasted catalog cell with a control character (catalog cells are JSON text, not BPMN). */
      controlCatalogo: (codigo: string): string => `The text has a control character (${codigo}): remove it.`,
      /** A held id with spaces around it, copied by fill down or ⌘Enter: written it would be trimmed, so it is refused. */
      espacios: (id: string): string => `The id ${JSON.stringify(id)} has spaces around it: it can only stay on the row that holds it.`,
      verLista: 'Not saved: see the refused cells under the table.',
      unaLinea: 'Not pasted: this cell takes one line. Press Esc, then paste on the cell to fill several cells.',
      noAplicado: 'Nothing was written: the change was declined, or the catalog changed meanwhile.',
    },
  },
  /** The tables view (#824): the catalog as one table per type and the elements of the processes, read-only. */
  tablas: {
    abrir: 'Tables…',
    titulo: 'Tables',
    cerrar: 'Close',
    elementos: 'Elements',
    pendiente: 'Reading the processes…',
    error: (detalle: string): string => `The tables could not be built: ${detalle}`,
    vacio: 'None yet.',
    sinCatalogo: 'This project has no catalog: it is a version 1 or 2 project.',
    sinElementos: 'No element in this scope.',
    sinCoincidencias: 'No row matches the filter.',
    filtrar: 'Filter the table',
    pistaFiltrar: 'Filter',
    columnas: 'Columns',
    columnasVisibles: 'Visible columns',
    filas: (n: number, total: number): string => (n === total ? (n === 1 ? '1 row' : `${n} rows`) : `${n} of ${total} rows`),
    exportarCsv: 'Export CSV',
    exportarXlsx: 'Export XLSX',
    /** The export's report: what it could not carry. `celda` names one cell, by the row's id and the column. */
    celda: (fila: string, columna: string): string => `${fila} (${columna})`,
    /** A row of the element table in a report: its process, then the element. */
    filaElemento: (proceso: string, elemento: string): string => `${proceso} › ${elemento}`,
    /** After the first entries of a long report. */
    yMas: (n: number): string => `and ${n} more`,
    informePerdidas: (n: number, ejemplos: string): string =>
      `${n === 1 ? '1 cell lost' : `${n} cells lost`} characters a spreadsheet cannot hold: ${ejemplos}.`,
    informeLargas: (n: number, ejemplos: string): string =>
      `${n === 1 ? '1 cell is' : `${n} cells are`} over 32,767 characters: ${n === 1 ? 'its row was' : 'their rows were'} left out: ${ejemplos}.`,
    /** #881 (RM-03 § 4.3): after an export of persons. */
    exportadoConPersonas: (aviso: string): string => `Persons exported. ${aviso}`,
    /** #825: the catalog import from Excel/CSV, a dialog over the tables view. */
    importar: 'Import Excel/CSV…',
    importacion: {
      titulo: 'Import Excel/CSV',
      archivo: 'Spreadsheet file (.xlsx or .csv)',
      tipoCsv: 'Type of the objects in the CSV',
      leyendo: 'Reading the file…',
      error: (detalle: string): string => `The file could not be imported: ${detalle}`,
      crearConIds: 'Create objects with the ids in the file',
      /** The counts of a plan; only those that are not zero, joined. */
      cuentas: (actualizar: number, crear: number, igual: number, rechazadas: number): string =>
        [
          actualizar > 0 ? `${actualizar} to update` : '',
          crear > 0 ? `${crear} to create` : '',
          igual > 0 ? `${igual} unchanged` : '',
          rechazadas > 0 ? `${rechazadas} not imported` : '',
        ].filter((p) => p !== '').join(', '),
      sinCambios: (cuentas: string): string => `Nothing to change${cuentas === '' ? '' : ` (${cuentas})`}.`,
      nadaQueAplicar: (cuentas: string): string => `Nothing will be applied (${cuentas}): every row with a change was refused. Fix the file and import it again.`,
      parcial: 'Apply applies only the rows to create or update; the rows not imported change nothing.',
      aplicar: 'Apply',
      nadaQueCambiar: 'Nothing to change',
      cancelar: 'Cancel',
      cerrar: 'Close',
      filas: 'Rows of the file',
      columnas: { donde: 'Row', accion: 'Action', objeto: 'Object', detalle: 'Change or reason' },
      acciones: { create: 'Create', update: 'Update', refused: 'Not imported' },
      donde: (hoja: string, fila: number): string => `${hoja}, row ${fila}`,
      rechazada: (hoja: string, fila: number, columna: string | null, texto: string): string =>
        `Sheet ${hoja}, row ${fila}${columna === null ? '' : `, column ${columna}`}: ${texto}`,
      hojasIgnoradas: (hojas: string): string => `Sheets not read: ${hojas}.`,
      columnasIgnoradas: (columnas: string): string => `Columns ignored: ${columnas}.`,
      /** #1050: rows without id that would create objects whose name one of the repository already has. */
      repetidos: (n: number, nombres: string): string =>
        `${n === 1 ? '1 row without an id creates an object with a name that already exists' : `${n} rows without an id create objects with names that already exist`}: ${nombres}. Apply adds ${n === 1 ? 'a second one' : 'them again'}; to update the existing ${n === 1 ? 'one' : 'ones'}, fill in the id column.`,
      companeras: (celdas: string): string => `Changes to the name columns are ignored; edit the id column instead: ${celdas}.`,
      adjuntos: (celdas: string): string => `Changes to the attachment columns are ignored: an import never changes an attachment: ${celdas}.`,
      sinColumnaId: (hojas: readonly string[]): string =>
        `${hojas.length === 1 ? 'The sheet' : 'The sheets'} ${hojas.map((h) => `"${h}"`).join(', ')} ${hojas.length === 1 ? 'has' : 'have'} no "id" column, so ${hojas.length === 1 ? 'its' : 'their'} rows cannot be matched to the catalog. Turn on Settings → Advanced, export the table again (the id columns are then included) and import that file.`,
      caducado: 'The catalog changed after the file was read: import it again to apply it.',
      resumen: (actualizados: number, creados: number, noImportadas: number): string => {
        const objetos = actualizados > 0 && creados > 0 ? `${actualizados} ${actualizados === 1 ? 'object' : 'objects'} updated, ${creados} created`
          : actualizados > 0 ? `${actualizados} ${actualizados === 1 ? 'object' : 'objects'} updated`
            : `${creados} ${creados === 1 ? 'object' : 'objects'} created`;
        return noImportadas === 0 ? `${objetos}.` : `${objetos}; ${noImportadas} ${noImportadas === 1 ? 'row' : 'rows'} not imported.`;
      },
      /** The reasons of #822, worded; where the engine's detail (English) is the only one that says why, it follows. */
      motivos: {
        celda: (detalle: string): string => `This cell cannot be read as a value of its column: ${detalle}`,
        idDesconocido: (id: string): string => `No object has the id "${id}". To create it with that id, tick "Create objects with the ids in the file".`,
        idNoCreable: (id: string, detalle: string): string => `No object has the id "${id}", and it cannot be created with it: ${detalle}`,
        sinReferencia: (campo: string, valor: string): string => `${campo} "${valor}" is not an object of the right type in the catalog, nor one this import creates.`,
        invalido: (detalle: string): string => `This row was not imported: ${detalle}`,
        soloLectura: 'This object is of a type from a newer version of Lila: it cannot be changed here.',
        sinProceso: (ids: string): string => `A resource pool link names a process this repository does not have: ${ids}.`,
        revision: (exportada: string, actual: string): string =>
          `This row was exported at revision ${exportada}, but the object is now at revision ${actual}: export again and redo the change.`,
        cicloComponentes: 'A component of this product is the product itself or contains it: it would close a loop of components.',
        cicloPadre: (unidad: string): string => `The new parent unit, ${unidad}, is this unit or one under it: it would close a cycle of units.`,
      },
    },
    /** The headers of the engine's column keys (RM-03 § 10, #821); a key not named here reads as itself. */
    encabezados: {
      id: 'Id', name: 'Name', description: 'Description', revision: 'Revision', attributes: 'Attributes',
      unitRef: 'Unit (id)', 'unitRef.name': 'Unit', parentRef: 'Parent unit (id)', 'parentRef.name': 'Parent unit', external: 'External',
      ownerRef: 'Owner (id)', 'ownerRef.name': 'Owner', url: 'URL', dependsOnRefs: 'Depends on (ids)', 'dependsOnRefs.name': 'Depends on', 'attachment.name': 'Attachment', 'attachment.size': 'Attachment size (bytes)',
      process: 'Process', type: 'Type', lane: 'Lane', subprocess: 'Sub-process', documentation: 'Documentation',
      R: 'Responsible (id)', 'R.name': 'Responsible (R)', A: 'Accountable (id)', 'A.name': 'Accountable (A)',
      C: 'Consulted (id)', 'C.name': 'Consulted (C)', I: 'Informed (id)', 'I.name': 'Informed (I)',
      systemRef: 'Systems (id)', 'systemRef.name': 'Systems', documentRef: 'Documents (id)', 'documentRef.name': 'Documents',
      riskRef: 'Risks (id)', 'riskRef.name': 'Risks', controlRef: 'Controls (id)', 'controlRef.name': 'Controls',
      kpiRef: 'KPIs (id)', 'kpiRef.name': 'KPIs', input: 'Inputs (id)', 'input.name': 'Inputs', output: 'Outputs (id)', 'output.name': 'Outputs',
      uses: 'Uses (id)', 'uses.name': 'Uses', makes: 'Makes (id)', 'makes.name': 'Makes',
      calls: 'Calls', next: 'Next',
      roleRefs: 'Roles performed (id)', 'roleRefs.name': 'Roles performed', head: 'Heads its unit', positionRefs: 'Positions held (id)', 'positionRefs.name': 'Positions held',
      poolLinks: 'Resource pools', likelihoodLevels: 'Likelihood levels', impactLevels: 'Impact levels', bands: 'Bands',
      controlRefs: 'Controls (id)', 'controlRefs.name': 'Controls', scaleRef: 'Scale (id)', 'scaleRef.name': 'Scale',
      inherentLikelihood: 'Inherent likelihood', inherentImpact: 'Inherent impact', residualLikelihood: 'Residual likelihood', residualImpact: 'Residual impact',
      assessedOn: 'Assessed on', kind: 'Kind', method: 'Method', frequency: 'Frequency', key: 'Key control', evidenceRefs: 'Evidence (id)', 'evidenceRefs.name': 'Evidence', componentRefs: 'Components (id)', 'componentRefs.name': 'Components', dataFields: 'Data fields', relatesTo: 'Relations', 'relatesTo.name': 'Related entities',
      unit: 'Unit', target: 'Target', tolerance: 'Tolerance', direction: 'Direction', source: 'Source', metric: 'Metric', scenario: 'Scenario',
    },
  },
  /** #970: entering, correcting, deleting and relabelling the values of a KPI (RM-05 § 4). */
  valoresKpi: {
    titulo: 'Record, delete and relabel values',
    agregar: 'Add a value…',
    nuevo: 'New value',
    corregir: 'Correct a value',
    acciones: 'Actions',
    corregirFila: 'Correct…',
    corregirDe: (valor: string): string => `Correct the value of ${valor}…`,
    eliminarFila: 'Delete…',
    eliminarDe: (valor: string): string => `Delete the value of ${valor}…`,
    fecha: 'Date',
    valor: 'Value',
    lugar: 'Place',
    otroLugar: 'Another process or element…',
    proceso: 'Process',
    elemento: 'Element',
    procesoCompleto: 'The whole process',
    elegir: 'Choose…',
    sinElementos: 'The diagram of this process cannot be read, so its elements are not listed.',
    fuente: 'Source',
    fuentes: { manual: 'Manual: assessed by a person', observed: 'Observed: measured in operation' },
    origen: 'Origin (optional)',
    origenNota: 'Where the number comes from: a report, a system, a survey. It travels with every copy of the file, so it is not the place for a person’s name.',
    futura: 'This date is after today. It will not be the last value, nor on the line, until that day.',
    guardado: (n: number): string => (n === 1 ? 'Stored now, replaced when you save' : `Stored now for this date: ${n} values that differ, all replaced when you save`),
    /** #970: the value corrected was in another unit than the KPI's. */
    cambiaUnidad: (de: string | null, a: string | null): string =>
      `This value is stored ${de === null ? 'without a unit' : `in «${de}»`}. Saving the correction also ${a === null ? 'removes its unit' : `changes its unit to «${a}»`}; the number is not converted.`,
    registrar: 'Record',
    guardar: 'Save the correction',
    fechaInvalida: 'Not recorded: write a full date that exists.',
    valorInvalido: 'Not recorded: write a number, with a point for decimals.',
    lugarSinElegir: 'Not recorded: choose the process it measures.',
    origenLargo: (n: number): string => `Not recorded: the origin has ${n} characters and holds at most 200.`,
    reemplazar: (fecha: string, n: number): string =>
      (n === 1 ? `There is already another value for ${fecha}. Replace it?` : `There are already ${n} other values for ${fecha}. Replace them all with one?`),
    yaNoEsta: 'The value you were correcting is not stored any more. Record this one as new?',
    seDescarta: 'Discarded',
    queda: 'Stays',
    reemplazarSi: 'Replace',
    conservar: 'Do not replace',
    cambiado: 'What is stored changed. Check it and confirm again.',
    registrado: (fecha: string, valor: string): string => `Recorded: ${valor}, ${fecha}.`,
    sinCambio: 'That value was already recorded. Nothing changed.',
    ocupado: 'Nothing was written: a file is being read or saved. Try again when it finishes.',
    sinRegistrar: 'What you typed is not recorded. Record it, or do the same again to discard it.',
    sinRegistrarCerrar: 'What you typed is not recorded. Record it, or close again to discard it.',
    eliminarTodos: (n: number): string => `Delete every value of the KPI (${n})…`,
    confirmarEliminar: (n: number, fecha: string, lugar: string): string =>
      (n === 1 ? `Delete the value of ${fecha}? ${lugar}.` : `Delete the ${n} values of ${fecha}? ${lugar}.`),
    confirmarTodos: (n: number): string => (n === 1 ? 'Delete the only value of this KPI?' : `Delete the ${n} values of this KPI, those of every series?`),
    eliminarSi: (n: number): string => (n === 1 ? 'Delete the value' : `Delete ${n} values`),
    eliminados: (n: number, deshacer: string): string => `${n === 1 ? '1 value deleted' : `${n} values deleted`}. «${deshacer}» brings ${n === 1 ? 'it' : 'them'} back.`,
    nadaCambio: 'Nothing was changed: those values are not there any more.',
    reetiquetar: (n: number, de: string | null, a: string | null): string =>
      `${n === 1 ? '1 value' : `${n} values`} ${de === null ? 'without a unit' : `in «${de}»`}: ${a === null ? 'remove the unit' : `change the unit to «${a}»`}…`,
    confirmarReetiquetar: (n: number, de: string | null, a: string | null): string =>
      `${a === null ? 'Remove the unit' : 'Change the text of the unit'} ${de === null ? '(none)' : `«${de}»`}${a === null ? '' : ` to «${a}»`} in ${n === 1 ? '1 value' : `${n} values`}? The numbers are not converted: they stay as they are.`,
    reetiquetarSi: 'Change the unit only',
    reetiquetados: (n: number, deshacer: string): string => `Unit changed in ${n === 1 ? '1 value' : `${n} values`}; no number changed. «${deshacer}» puts the old unit back.`,
    /** Why no value is recorded, by the engine's reason. */
    rechazo: {
      /** By what was being done; `any`: before trying. */
      inicio: { add: 'Not recorded', correct: 'Not corrected', delete: 'Nothing was deleted', relabel: 'No unit was changed', any: 'No value can be recorded' },
      motivo: {
        'no-kpi': 'this KPI is not in the catalog any more.',
        'read-only': 'this version cannot read every field of this KPI.',
        simulated: 'this KPI is simulated, and its value is read from a saved run.',
        'no-source': 'choose whether the value is manual or observed.',
        unreadable: (archivo: string): string => `the measurement file ${archivo} cannot be read and is kept as it is. Repair or remove it first.`,
        invalid: (accion: string): string => (accion === 'relabel' ? 'the unit is not valid.' : accion === 'delete' ? 'the date or the place is not valid.' : 'the value is not valid.'),
        'no-process': (id: string, accion: string): string =>
          `the process ${id} is not in the repository any more${accion === 'correct' ? ', and neither is the value you were correcting. To keep the number, cancel and add it in another place.' : '. Choose another place.'}`,
        'unit-mismatch': (de: string | null, ahora: string | null, accion: string): string =>
          `the unit of the KPI changed from ${de === null ? 'none' : `«${de}»`} to ${ahora === null ? 'none' : `«${ahora}»`} while you were typing. Check the number and ${accion === 'correct' ? 'save the correction' : 'record it'} again.`,
        limitKpi: (max: number): string => `a KPI holds at most ${max} values.`,
        limitRepository: (max: number): string => `a repository holds at most ${max} values.`,
      },
    },
  },
  /** #967: the KPI form of the catalog panel, its delete and the import notice. */
  kpi: {
    otraUnidad: (n: number, unidad: string | null): string =>
      `${n === 1 ? '1 measurement is' : `${n} measurements are`} in another unit and ${n === 1 ? 'is' : 'are'} not converted. Target and tolerance are now read ${unidad === null ? 'without a unit' : `in «${unidad}»`}.`,
    seBorranConElla: (n: number): string =>
      `${n === 1 ? 'Its 1 measurement is' : `Its ${n} measurements are`} deleted with it: measurements are never moved to another KPI.`,
    confirmarBorrado: (nombre: string, n: number): string =>
      `${nombre} has ${n === 1 ? '1 measurement' : `${n} measurements`}, deleted with it. «Undo last catalog change» brings both back.`,
    borrarConMediciones: 'Delete with its measurements',
    ilegible: (nombre: string, archivo: string): string =>
      `${nombre} was not deleted: its measurement file, ${archivo}, cannot be read. Repair or remove the file first.`,
    /** #1191: the file was repaired after the project was read. */
    sinCargar: (nombre: string, archivo: string): string =>
      `${nombre} was not deleted: its measurement file, ${archivo}, was repaired, but its measurements are not loaded here. Open the project again to load them.`,
    sinMediciones: 'The measurements of these KPIs are not included: they are moved with the measurement sheet.',
    /** A field that was not written: why, by its column key. */
    invalido: {
      unit: 'Not saved: a unit is at most 32 characters.',
      target: 'Not saved: write a number, with a point for decimals.',
      tolerance: 'Not saved: write a number of 0 or more, with a point for decimals.',
      scenario: 'Not saved: a scenario is a file name ending in .scenario.json, without "/".',
    },
  },
  /** The textual view (#826): a process read as text, element by element, read-only. */
  texto: {
    abrir: 'Read as text…',
    titulo: 'Read as text',
    cerrar: 'Close',
    pendiente: 'Reading the process…',
    error: (detalle: string): string => `The process could not be read: ${detalle}`,
    vacio: 'This process has no element to read.',
    detalles: 'Show details',
    volver: (proceso: string): string => `Back to ${proceso}`,
    irA: (elemento: string): string => `Show ${elemento} on the canvas`,
    raci: { R: 'Responsible', A: 'Accountable', C: 'Consulted', I: 'Informed' },
    enSubproceso: (subproceso: string): string => `in ${subproceso}`,
    adjuntoA: (elemento: string): string => `attached to ${elemento}`,
    llama: 'Calls',
    llamadaSinDestino: 'No process of this repository is the one this call names.',
    sinDestino: '(none)',
    siguiente: 'Next',
    porDefecto: '(default)',
    sinBloque: 'This element has no block in the textual view.',
  },
  /** #1258: the panel of a product or data entity box, and the lists a box's panel shows (RM-07 § 4.4). */
  panelObjeto: {
    cambiaCatalogo: 'An edit here changes the catalog. «Undo last catalog change» undoes it.',
    leyendo: 'Reading the processes…',
    procesos: 'Processes',
    relacionados: 'Related objects',
    abrir: (nombre: string): string => `Open ${nombre}`,
    ponerEnMapa: 'Put on the map',
    ponerEnMapaDe: (nombre: string): string => `Put on the map: ${nombre}`,
    enElMapa: 'On the map',
    estaEnElMapa: (nombre: string): string => `On the map: ${nombre}`,
    mostradas: (n: number, total: number): string => `${n} of ${total} shown`,
    mas: (n: number): string => `Show ${n} more`,
  },
  /** The maps of a repository on the canvas (#791, RM-02), read-only for now. */
  mapas: {
    /** The menu button at the start of the process tabs, and the name of its list. */
    boton: 'Maps',
    /** File menu (both bars): opens the same list. */
    abrirMenu: 'Open map…',
    /** #796: the first root map (RM-02 § 1.1): top of the Maps list, the File menu and ⌘K. */
    abrirElMapa: 'Open the map',
    vacio: 'No maps in this repository',
    /** The tab of the map on the canvas. */
    pestana: (nombre: string): string => `Map: ${nombre}`,
    /** One ⌘K command per map. */
    abrir: (nombre: string): string => `Open map: ${nombre}`,
    /** The accessible name of the drawing. */
    dibujo: (nombre: string): string => `Map ${nombre}, read-only`,
    error: (detalle: string): string => `The map could not be drawn: ${detalle}`,
    /** A BPMN-only command (the native menu, a key) while a map is on the canvas. */
    noDisponible: 'Not available for a map. Open a process tab to use it.',
    /** #1046: the detached scenario window while a map is on the canvas. */
    sinSimular: 'A map is shown. Open a process tab to simulate.',
    /** #793: the last entry of the Maps list, and its name dialog. */
    nuevo: 'New map…',
    tituloNuevo: 'New map',
    nombre: 'Map name',
    /** #1165: the kind of a map (RM-07 § 2); the other names come from the engine's registry. */
    tipo: 'Kind',
    tipoProcesos: 'Process map',
    crear: 'Create',
    /** #793: the ✎ and ✕ of the map tab, and their dialogs. */
    tituloRenombrar: 'Rename map',
    renombrar: 'Rename',
    renombrarMapa: (nombre: string): string => `Rename map ${nombre}`,
    tituloBorrar: 'Delete map',
    borrar: 'Delete',
    borrarMapa: (nombre: string): string => `Delete map ${nombre}`,
    confirmarBorrar: (nombre: string): string => `Delete the map «${nombre}»? The processes it shows stay.`,
    /** After `confirmarBorrar` when other maps point to it; the nodes follow as a list. */
    confirmarBorrarUsos: 'These nodes of other maps point to it. They stay as placeholders, with the name they show now, pointing to nothing:',
    /** A create, rename or delete the engine refused (`MapError`). */
    errorCambio: (detalle: string): string => `The map was not changed: ${detalle}`,
    /** The one-time version 3 question (RM-02 § 1.2) when the first map is created; buttons as the catalog's. */
    mejoraTitulo: 'Upgrade this project for maps?',
    mejoraTexto: (version: string): string =>
      `Adding a map saves this project as a version 3 repository. Lila versions earlier than ${version} cannot open it after that. You are asked only once for this project.`,
    /** #808: the accessible name of the map canvas, which can be edited. */
    lienzo: (nombre: string): string => `Map ${nombre}`,
    /** #808: the palette rail and the context pad of the map canvas. */
    modelado: {
      grupo: 'Group',
      proceso: 'Process box',
      /** A box that stands for a catalog object (RM-07 § 3); it titles the panel. */
      objeto: 'Object box',
      etiqueta: 'Label',
      enlace: 'Link',
      enlazar: 'Link to another box',
      borrar: 'Delete',
      alFrente: 'Bring to front',
      alFondo: 'Send to back',
    },
    /** #795: the map node panel in the right panel while a map is on the canvas. */
    panel: {
      /** The panel's accessible name. */
      region: 'Map properties',
      /** Nothing selected: the map's own fields and its problems. */
      tituloMapa: 'Map',
      nombreMapa: 'Map name',
      descripcion: 'Description',
      problemas: 'Problems in this map',
      sinProblemas: 'No problems in this map.',
      /** A problem's button: selects its node or link on the canvas. */
      seleccionar: 'Select',
      seleccionarItem: (id: string): string => `Select ${id} on the map`,
      /** A problem whose item is not drawn: nothing to select. */
      noDibujado: 'Not drawn: nothing to select.',
      /** More than one item selected. */
      variosSeleccionados: (n: number): string => `${n} items selected. Select one box to edit it.`,
      /** A link selected: the panel edits boxes and labels only. */
      enlaceSeleccionado: 'A link is selected. The panel edits boxes and labels.',
      nombre: 'Name',
      /** A label's text is required (RM-02 § 2.2). */
      nombreObligatorio: 'A label needs text: the previous text was kept.',
      /** An empty map name is refused. */
      nombreMapaObligatorio: 'A map needs a name: the previous name was kept.',
      /** The target picker of a process box (RM-02 § 2.3). */
      abre: 'Opens',
      nada: 'Nothing (placeholder)',
      procesos: 'Processes',
      mapas: 'Maps',
      notaCiclo: 'Maps that lead back to this one are not listed: choosing one would close a cycle.',
      procesoAusente: (id: string): string => `Missing process ${id}`,
      mapaAusente: (id: string): string => `Missing map ${id}`,
      elegirOtro: 'Pick another',
      separar: 'Detach',
      /** #1165: what an object box stands for. */
      muestra: 'Shows',
      abrirObjeto: 'Open',
      elegir: 'Pick',
      objeto: 'Object shown',
      pistaObjeto: 'Search by name',
      objetoAusente: (tipo: string, id: string): string => `Missing ${tipo} ${id}`,
      color: 'Colour',
      colorDesconocido: (token: string): string => `Unknown colour ${token}`,
      categoria: 'Category',
      categorias: { ninguna: 'None', management: 'Management', core: 'Core', support: 'Support' },
      otraCategoria: (valor: string): string => `Other (${valor})`,
      /** The map would pass 2 MiB (RM-02 § 2.1): the change is refused. */
      noCabe: 'The map would be larger than 2 MiB: the change was not made.',
    },
    /** #1166: the picker of several objects of one type, and why it placed none. */
    varios: {
      titulo: (tipo: string): string => `Add to the map: ${tipo}`,
      buscar: 'Search by name',
      enElMapa: 'on the map',
      elegidos: (n: number, maximo: number): string => `${n} of ${maximo} chosen`,
      limite: (maximo: number): string => `No more than ${maximo} objects at once.`,
      sinSitio: (maximo: number, hay: number): string =>
        `A map holds at most ${maximo.toLocaleString('en')} nodes and this one has ${hay.toLocaleString('en')}: nothing was placed.`,
      fuera: 'There is no room left inside the map’s coordinates: nothing was placed.',
      anadir: 'Add to the map',
      noCreado: 'The object was not created.',
    },
    /** #796: a map box whose target resolves to nothing, activated: a notice, no navigation. */
    destinoAusente: {
      proceso: (id: string): string => `This box opens the process ${id}, which is not in this repository.`,
      mapa: (id: string): string => `This box opens the map ${id}, which is not in this repository.`,
      objeto: 'This box shows an object that is not in this repository.',
    },
    /** #796: the map as a list beside the canvas (RM-02 § 11). */
    relaciones: {
      titulo: 'Relations',
      mostrar: 'Show relations',
      leyendo: 'Reading the processes…',
      fallo: 'The processes could not be read, so no relations or numbers are shown.',
      noExportado: (motivo: string): string => `The map was not exported: ${motivo}`,
      proyectoCambiado: 'the project was closed or replaced while the processes were being read.',
    },
    indice: {
      titulo: 'Outline',
      categorias: { management: 'management', core: 'core', support: 'support' },
      marcador: 'placeholder',
      mapa: 'map',
      procesoAusente: (id: string): string => `missing process ${id}`,
      mapaAusente: (id: string): string => `missing map ${id}`,
      enlaces: 'Links',
    },
  },
  /** The screens of versions (#918): `versiones/textos.en.ts`. */
  versiones: versionesEn,
  /** The screens of quality records (#919): `calidad/textos.en.ts`. */
  calidad: calidadEn,
} as const;
