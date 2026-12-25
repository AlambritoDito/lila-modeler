/**
 * Traducción al español del catálogo base (`strings.en.ts`, LILA-210).
 *
 * Aquí no se decide qué textos hay: eso lo fija `strings.en.ts`, que es la lengua base, y el tipo
 * `Strings` (`strings.types.ts`) obliga a que esta traducción tenga **exactamente** sus claves,
 * con la misma forma —lo que allí es una función con dos parámetros, aquí también—. Olvidar una
 * clave, inventarse otra o cambiar una función por un texto no compila; `strings.test.ts` lo
 * vuelve a comprobar en tiempo de ejecución, clave por clave, para los mapas que `tsc` no puede
 * comparar (`Record<string, string>`).
 *
 * Las claves siguen en español (`app.guardar`, `escenario.seccionCorrida`): son identificadores,
 * no texto que nadie lea, y renombrar ~380 de ellas tocaría todos los componentes sin que nadie
 * lo notara en pantalla.
 *
 * Lo que decide **este** archivo y no el base: el plural, el género y la morfología del español
 * (`errores(n)`, `densidadNombre('comoda') === 'cómoda'`), y `tokenSim.traducciones`, que es el
 * inventario de cadenas que `bpmn-js-token-simulation` escribe en inglés dentro del lienzo y que
 * en la lengua base está vacío por serlo ya.
 *
 * Lo que **no** está aquí, a propósito (igual que en el base): los mensajes del motor
 * (`packages/engine`, § 17 de `docs/SEMANTICS.md`), los nombres de columna que fija Bizagi
 * (`S.resultados.columnas`, `docs/BIZAGI_PARITY.md`) y las claves del JSON Schema del escenario
 * (`docs/SCENARIO_FORMAT.md`): esos tres no se traducen.
 */

import { versionesEs } from './versiones/textos.es';
import { calidadEs } from './calidad/textos.es';
import type { Strings } from './strings.types';

/** Días de la semana del formato de calendarios, en el orden canónico (`CalendarEditor.DIAS`). */
const DIAS_SEMANA = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export const startupEs: Strings['startup'] = { loading: 'Preparando tu espacio de trabajo…', error: 'Lila Modeler no pudo terminar de iniciar. Recarga para intentarlo de nuevo.', reload: 'Recargar' };

export const es: Strings = {
  startup: startupEs,
  /* ------------------------------------------------------------------ *
   * Shell de la app (`App.tsx`)
   * ------------------------------------------------------------------ */
  app: {
    /** Nombre del producto en la marca de la barra superior (`.identidad`, diseño 2d); no se
     * pinta en Electron, donde ya lo lleva la barra de título del sistema. */
    marca: 'Lila Modeler',
    /** Rótulo de cada modo de la barra superior; el id lo fija `ids.ts` (`MODO_IDS`). */
    modos: {
      modelar: 'Modelar',
      simular: 'Simular',
      resultados: 'Resultados',
    },
    /** Rótulo de cada pestaña del panel derecho; el id lo fija `ids.ts` (`PESTANA_IDS`). */
    pestanas: {
      propiedades: 'Propiedades',
      documentacion: 'Documentación',
      simulacion: 'Simulación',
    },

    /** Nombre visible de cada tema integrado (`src/theme/themes/*.json`). */
    temas: { 'lila-light': 'Lila claro', 'lila-dark': 'Lila oscuro', 'eva-01': 'Eva-01', papel: 'Papel', tieso: 'Tieso', akira: 'Akira', montana: 'Montana' },
    /** Nombre visible de cada densidad; el id (`ids.ts`) es lo que se guarda en `localStorage`. */
    densidades: { compacta: 'Compacta', normal: 'Normal', comoda: 'Cómoda' },
    /** El mismo nombre en minúscula, para la barra de estado («Densidad cómoda»). */
    densidadNombre: (id: string): string => (id === 'comoda' ? 'cómoda' : id),

    /** Nombre por defecto de un proyecto nuevo y del que la app trae de serie. */
    proyectoNuevo: 'Mi proyecto',
    proyectoDemo: 'Pedido de ejemplo',

    /** Barra superior: identidad del proyecto y estado de guardado. */
    sinGuardar: 'Sin guardar',
    guardado: 'Guardado',

    /** Menú «Archivo» del navegador (en Electron es el menú nativo). */
    menuArchivo: 'Archivo',
    nuevo: 'Nuevo',
    abrir: 'Abrir',
    guardar: 'Guardar',
    guardarComo: 'Guardar como',
    importarBpmn: 'Importar BPMN…',
    exportarBpmn: 'Exportar .bpmn',
    exportarSvg: 'Exportar diagrama como SVG',
    exportarPng: 'Exportar diagrama como PNG',
    exportarDocx: 'Exportar documento del proceso (Word)',
    exportarHtml: 'Exportar documento del proceso (HTML)',
    imprimirPdf: 'Imprimir / Guardar como PDF…',
    tituloNuevo: 'Nuevo proyecto',
    tituloAbrir: 'Abrir proyecto',
    tituloGuardar: 'Guardar proyecto',
    tituloGuardarComo: 'Guardar como',

    /** Menú «Archivo» de escritorio (#411): mismas palabras que el menú nativo
     * (`apps/desktop/src/strings/es.ts`), letra por letra. */
    menuEscritorio: {
      nuevoProyecto: 'Nuevo proyecto',
      abrirProyecto: 'Abrir proyecto…',
      abrirProyectoArchivo: 'Abrir archivo de proyecto (.lila)…',
      importarBpmn: 'Importar BPMN…',
      abrirReciente: 'Abrir reciente',
      // QA de #432 (N1): igual, letra por letra, al vacío del menú nativo
      // (`menu.ninguno` en `apps/desktop/src/strings/es.ts`), no una paráfrasis más larga.
      ninguno: 'Ninguno',
      guardarProyecto: 'Guardar proyecto',
      guardarComo: 'Guardar como…',
      guardarComoCarpeta: 'Guardar como carpeta…',
      exportarSvg: 'Exportar diagrama como SVG…',
      exportarPng: 'Exportar diagrama como PNG…',
      exportarPdf: 'Exportar diagrama como PDF…',
      exportarDocx: 'Exportar documento del proceso (Word)…',
      exportarHtml: 'Exportar documento del proceso (HTML)…',
      imprimir: 'Imprimir…',
    },

    /** Botón buscador de la barra: abre la paleta de comandos (#410). El texto de dentro
     * (`buscarPista`) es más corto que el rótulo accesible: a 1400 px con la barra en español el
     * campo apenas tiene sitio, y «Buscar actividad…» se recortaba a mitad de palabra, «Busı»
     * (QA de la ronda 2 de #392). */
    buscar: 'Buscar actividad',
    buscarPista: 'Buscar…',

    deshacer: 'Deshacer',
    rehacer: 'Rehacer',
    ajustes: 'Ajustes',
    cancelar: 'Cancelar',

    /** Acción primaria y su progreso. */
    ejecutar: 'Ejecutar simulación',
    preparando: 'Preparando…',
    replicacion: (actual: number, total: number): string => `Replicación ${actual} de ${total}`,
    porCiento: (n: number): string => `${n} %`,

    /** Ventana desacoplable del escenario (diseño 2c): el interruptor de la barra y lo que queda en el panel. */
    escenarioAcoplado: 'Escenario acoplado ↗',
    escenarioDesacoplado: 'En ventana aparte',
    acoplar: 'Acoplar',
    enVentanaAparte: 'Escenario en ventana aparte ↗',
    mostrarVentana: 'Mostrar',
    ventanaBloqueada: 'El navegador bloqueó la ventana del escenario. Permite ventanas emergentes para este sitio para desacoplarlo.',
    acercaBloqueada: 'Se bloqueó la ventana Acerca de; permite ventanas emergentes para este sitio.',
    tituloVentanaEscenario: (nombre: string): string => `Escenario ${nombre} — Lila Modeler`,
    /** Ventana de Resultados desacoplable (#395): mismo interruptor y sustituto que el escenario. */
    resultadosAcoplados: 'Resultados acoplados ↗',
    resultadosDesacoplados: 'Resultados en ventana aparte',
    resultadosEnVentana: 'Resultados en otra ventana ↗',
    resultadosBloqueada: 'El navegador bloqueó la ventana de Resultados. Permite ventanas emergentes para este sitio para desacoplarla.',
    tituloVentanaResultados: 'Resultados — Lila Modeler',

    /** Controles de zoom del lienzo. */
    acercar: 'Acercar',
    alejar: 'Alejar',
    ajustarPantalla: 'Ajustar a pantalla',

    /** Diálogo de cambios sin guardar. */
    reemplazoTitulo: 'Cambios sin guardar',
    reemplazoTexto: (proyecto: string): string =>
      `Guarda los cambios de ${proyecto} antes de continuar, o descártalos.`,
    guardarYContinuar: 'Guardar y continuar',
    descartar: 'Descartar',

    /** Diálogo de pérdida al exportar o guardar (LILA-192). */
    perdidaVerbo: { exportar: 'Exportar', guardar: 'Guardar' },
    perdidaTitulo: (n: number): string =>
      `${n === 1 ? 'Se perderá' : 'Se perderán'} ${n} ${
        n === 1
          ? 'referencia que el archivo original ya tenía rota'
          : 'referencias que el archivo original ya tenía rotas'
      }`,
    perdidaTexto: (guardando: boolean): string =>
      `El editor solo puede escribir lo que pudo leer, así que el .bpmn ${
        guardando ? 'guardado' : 'descargado'
      } no las llevará:`,
    perdidaConfirmar: (verbo: string): string => `${verbo} igualmente`,

    /** Diálogo de ajustes. El endónimo de cada idioma es el mismo en todos los catálogos. */
    idioma: 'Idioma',
    idiomaAuto: 'Predeterminado del sistema',
    idiomas: { en: 'English', es: 'Español' },
    apariencia: 'Apariencia',
    tema: 'Tema',
    densidad: 'Densidad',
    cerrar: 'Cerrar',
    /** Ajustes → Acerca de Lila Modeler (LILA-381): cierra Ajustes y abre el diálogo Acerca de. */
    acercaDe: 'Acerca de Lila Modeler',
    /** Cabecera de Ajustes, menú Archivo, ⌘K y Ayuda de escritorio (#651): el formulario de GitHub, rellenado. */
    reportarProblema: 'Informar de un problema…',

    /** Chips de validación sobre el lienzo y contadores de la barra de estado. */
    irAlPrimerProblema: 'Ir al primer elemento con problemas',
    /** #722: una entrada de la lista de validación que lleva a su elemento. */
    irAlProblema: 'Ir al elemento en el diagrama',
    errores: (n: number): string => `${n} ${n === 1 ? 'error' : 'errores'}`,
    avisos: (n: number): string => `${n} ${n === 1 ? 'aviso' : 'avisos'}`,

    /** Modo Resultados y modo Comparar sin nada que enseñar todavía. */
    sinResultados: 'Simula la revisión actual para ver resultados.',
    sinCorridaActual: 'No hay corrida actual para el escenario seleccionado.',
    corridaResumen: (
      escenario: string,
      modelRevision: number,
      scenarioRevision: number,
      semilla: string,
      moneda: string,
    ): string =>
      `${escenario} · revisión ${modelRevision}/${scenarioRevision} · semilla ${semilla} · ${moneda}`,

    /** Pestaña «Simulación» del panel derecho. */
    escenario: 'Escenario',
    errorSimular: (mensaje: string): string => `No se pudo simular: ${mensaje}`,
    /** Nombre del cuello principal: el id solo se añade cuando aporta algo (#226). */
    nombreDeCuello: (nombre: string, id: string): string => `${nombre} (${id})`,

    /** Pestañas de diagrama, abajo a la izquierda. */
    cerrarDiagrama: 'Cerrar diagrama',
    cerrarArchivo: (archivo: string): string => `Cerrar ${archivo}`,
    /** Divisor entre el lienzo y el panel derecho (diseño 2a). */
    redimensionarPanel: 'Redimensionar el panel derecho',
    /** Divisor entre la columna izquierda y el lienzo (#406). */
    redimensionarIzquierda: 'Redimensionar la columna izquierda',
    /** Botones para mostrar u ocultar paneles, a la derecha de la barra (#412). */
    vista: 'Vista',
    /** Grupo de botones de alinear y distribuir sobre el lienzo, en Modelar (#453). */
    alinear: 'Alinear y distribuir',
    regiones: {
      izquierda: 'Columna izquierda',
      derecha: 'Panel derecho',
      diagramas: 'Pestañas de diagramas',
      estado: 'Barra de estado',
      dock: 'Tabla de resultados',
    },
    tituloRegiones: {
      izquierda: 'Mostrar u ocultar la columna izquierda',
      derecha: 'Mostrar u ocultar el panel derecho',
      diagramas: 'Mostrar u ocultar las pestañas de diagramas',
      estado: 'Mostrar u ocultar la barra de estado',
      dock: 'Mostrar u ocultar la tabla de resultados',
    },
    /** El botón de la barra de estado mientras un error la mantiene en pantalla (#412). */
    tituloEstadoForzado: 'Mostrar u ocultar la barra de estado — sigue mientras muestre un error',

    /** Barra de estado. */
    semilla: (valor: string): string => `Semilla ${valor}`,
    /** Semilla desconocida: el escenario no resuelve o no la declara. */
    sinValor: '—',
    densidadEstado: (nombre: string): string => `Densidad ${nombre}`,
    zoom: (porCiento: number): string => `Zoom ${porCiento} % · ajustar`,
    cambioExterno: 'El archivo cambió fuera de Lila',
    recargarCambioExterno: 'Recargar',
    mantenerMios: 'Conservar los míos',
    confirmarCambio: 'El proyecto cambió mientras esto estaba abierto. Esto es lo que se borrará o cambiará ahora: revísalo y confirma otra vez.',
    confirmarPerdido: (nombre: string): string => `«${nombre}» ya no está en el proyecto. No se cambió nada.`,
    datosDelPoolPerdidos: 'Al eliminar el único pool, su proceso perdió sus datos (nombre, documentación, referencias). Si deshaces, los recuperas.',
    cerrarAvisoPool: 'Cerrar',
    diagramaSuelto: 'Diagrama suelto: los escenarios y las corridas no se guardan hasta «Guardar como»',
    perdidaAlExportar: (n: number, lista: string): string =>
      `${n} ${n === 1 ? 'elemento o referencia' : 'elementos o referencias'} ${
        n === 1 ? 'se perderá' : 'se perderán'
      } al exportar: ${lista}`,
    avisosAlImportar: (n: number): string =>
      `${n} ${
        n === 1 ? 'aviso' : 'avisos'
      } al importar; revisa el diagnóstico antes de simular o exportar`,
    errorAbrirDiagrama: (mensaje: string): string => `No se pudo abrir el diagrama: ${mensaje}`,
    errorTema: (mensaje: string): string => `No se pudo cargar el tema: ${mensaje}`,

    /** Errores de E/S del shell. */
    errorTemaHttp: (estado: number): string => `el servidor respondió ${estado}`,
    errorModeladorNoListo: 'El modelador todavía no está listo.',
    errorModeloCambio:
      'El modelo cambió durante el guardado. Vuelve a guardar la revisión actual.',
    exportacionOcupada:
      'Todavía hay una exportación, un guardado o un cambio de proceso en curso. Vuelve a exportar cuando termine.',
    formularioSinGuardar: 'Se guardó sin lo que sigue escrito en el formulario abierto, que no se pudo registrar: ahí dice por qué. Regístralo o cancélalo ahí.',
    guardadoOcupado:
      'Todavía hay una exportación, un guardado o un cambio de proceso en curso. Vuelve a guardar cuando termine.',
    errorProyectoCambio:
      'El proyecto cambió mientras se abría el archivo. Conservamos tus cambios; vuelve a abrirlo.',
    errorRecienteAusente: 'Ese proyecto ya no está en su carpeta; se quitó de recientes.',
    versionesProyectoCambio: 'El proyecto cambió mientras tanto. No se cambió nada; inténtalo otra vez.',
    versionesEnSuelto: 'Un diagrama suelto no tiene versiones. Guárdalo primero como proyecto.',
    errorAbrirOcupado: (archivo: string): string =>
      `No se abrió "${archivo}": hay otra operación en curso. Vuelve a abrirlo cuando termine.`,
    errorCopiaRecuperacion: (mensaje: string): string =>
      `No se pudo abrir la copia de recuperación de la última sesión y se descartó: ${mensaje}`,
    errorEscenarioDesconocido: (ruta: string): string => `escenario desconocido: ${ruta}`,
    problemaDeArchivo: (archivo: string, mensaje: string): string => `${archivo}: ${mensaje}`,
    avisoCodificacion: (archivo: string, tipo: 'assumed' | 'mismatch' | 'replaced', leido: string, declarado = 'UTF-8'): string =>
      tipo === 'assumed' ? `${archivo} no es UTF-8 y no declara codificación; se leyó como ${leido}. Revisa los nombres con acentos.`
      : tipo === 'mismatch' ? `${archivo} declara la codificación ${declarado}, que no coincide con sus bytes; se leyó como ${leido}. Revisa los nombres con acentos.`
      : `${archivo} tiene bytes que no son ${leido} válido; se sustituyeron por U+FFFD. Revisa los nombres.`,
    avisoEntradasSinRecuperacion: (archivos: string): string =>
      `La recuperación automática de este navegador no incluirá estos archivos: ${archivos}. Se conservan al guardar en un archivo.`,
    adjuntosNoIncluidos: (archivos: string): string =>
      `Se guardó sin estos archivos adjuntos, que no se encontraron: ${archivos}. Vuelve a adjuntarlos, o quita los adjuntos.`,
    adjuntosDanados: (archivos: string): string =>
      `Estos archivos adjuntos están dañados en el proyecto guardado: ${archivos}. Vuelve a adjuntar los archivos correctos.`,
    faltantesTitulo: 'A esta copia le faltarán archivos',
    faltantesTexto: (lista: string): string =>
      `El proyecto se recargó y no se pudieron recuperar los archivos que guardaba junto al documento: ${lista}. El archivo que guardes ahora no los incluirá. Para conservarlos, cancela y vuelve a abrir el .lila original.`,
    faltantesMas: (n: number): string => `y ${n} más`,
    faltantesObjetos: (n: number): string => n === 1
      ? '1 objeto del catálogo puede guardarse con el formato estándar en lugar del que tenía en el archivo.'
      : `${n} objetos del catálogo pueden guardarse con el formato estándar en lugar del que tenían en el archivo.`,
    faltantesConfirmar: 'Guardar sin ellos',
  },

  /* ------------------------------------------------------------------ *
   * Bienvenida de escritorio (`Bienvenida.tsx`, artboard 08)
   * ------------------------------------------------------------------ */
  bienvenida: {
    titulo: 'Bienvenida',
    nombre: 'Lila Modeler',
    subtitulo: (version: string): string => `v${version} · código abierto · BPMN 2.0`,
    empezar: 'Empezar',
    abrirLila: 'Abrir proyecto (.lila)…',
    abrirLilaPista: 'un archivo de proyecto con sus escenarios y corridas guardadas',
    abrirCarpeta: 'Abrir carpeta de proyecto',
    abrirCarpetaPista: 'una carpeta con model.bpmn',
    nuevo: 'Nuevo proceso',
    nuevoPista: 'crea un .bpmn vacío',
    ejemplosTitulo: 'Ejemplos',
    ejemplos: {
      pedido: { titulo: 'Pedido de restaurante', pista: 'Atención en mostrador con escenarios AS-IS / TO-BE' },
      // QA of #505, N5/M1: one short line each — a longer one forced `.bienvenida-izq` to its
      // min-content width through `white-space: nowrap` and crushed the right column.
      'bizagi-level-1': { titulo: 'Bizagi nivel 1', pista: 'Reconstrucción del tutorial de Bizagi: solo rutas' },
      'bizagi-level-2': { titulo: 'Bizagi nivel 2', pista: 'Reconstrucción del tutorial de Bizagi: añade tiempos de proceso' },
      'bizagi-level-3': { titulo: 'Bizagi nivel 3', pista: 'Reconstrucción del tutorial de Bizagi: añade tres enfermeras' },
      'bizagi-level-4': { titulo: 'Bizagi nivel 4', pista: 'Reconstrucción del tutorial de Bizagi: añade turnos' },
      'mm1-rho08': { titulo: 'Cola M/M/1 (ρ=0,8)', pista: 'Cola de un servidor validada contra Erlang C' },
      mm3: { titulo: 'Cola M/M/3 (ρ=0,8)', pista: 'Cola de tres servidores validada contra Erlang C' },
    },
    documentacion: 'Documentación',
    repositorio: 'Repositorio',
    recientes: 'Recientes',
    sinRecientes: 'Todavía no hay proyectos recientes. Abre uno o empieza por alguno de los ejemplos.',
    novedades: (version: string): string => `Novedades de ${version}`,
    notasVersion: 'Notas de la versión',
    tema: (tema: string, densidad: string): string => `Tema ${tema} · ${densidad}`,
    cambiarApariencia: 'cambiar en Ajustes → Apariencia',
  },

  /* ------------------------------------------------------------------ *
   * Ajustes → Apariencia (`settings/Apariencia.tsx`, LILA-114)
   * ------------------------------------------------------------------ */
  apariencia: {
    nombre: 'Nombre del tema',
    /** Un tema integrado no se edita: la primera edición cae sobre esta copia. */
    copia: (nombre: string): string => `${nombre} (copia)`,
    duplicar: 'Duplicar',
    restablecer: 'Restablecer',
    exportar: 'Exportar',
    importar: 'Importar',
    eliminar: 'Eliminar',
    integrado: 'Integrados',
    delUsuario: 'Míos',
    /** La etiqueta de cada tarjeta de tema (#441), en singular: `integrado`/`delUsuario` nombran un grupo. */
    tarjetaIntegrado: 'Integrado',
    tarjetaDelUsuario: 'Mío',
    muestraTexto: 'Texto sobre superficie',
    muestraSecundario: 'Texto secundario',
    muestraBoton: 'Acento',
    /** Seguir el esquema claro/oscuro del sistema (#472). */
    seguirSistema: 'Seguir el tema del sistema',
    seguirSistemaAyuda: 'Cambia entre el tema claro y el oscuro de abajo cuando tu sistema cambia de modo.',
    temaClaro: 'Tema claro',
    temaOscuro: 'Tema oscuro',
    /** Aviso único la primera vez que el tema cambia solo (#472). */
    avisoTitulo: 'El tema cambió',
    avisoTexto: (tema: string, oscuro: boolean): string =>
      `El tema cambió a ${tema} porque tu sistema pasó a modo ${oscuro ? 'oscuro' : 'claro'}. ¿Mantener el cambio automático?`,
    mantener: 'Mantener',
    apagar: 'Apagar',

    /**
     * Rótulo de cada grupo del editor, por prefijo del token. Son los mismos grupos con los que
     * `theme/tokens.ts` lista los 40 tokens; el orden lo manda esa lista, no este objeto.
     */
    grupos: {
      bg: 'Base',
      border: 'Base',
      shadow: 'Base',
      fg: 'Texto',
      accent: 'Acentos',
      status: 'Estados',
      canvas: 'Lienzo y diagrama',
      diagram: 'Lienzo y diagrama',
      sim: 'Simulación',
      risk: 'Bandas de riesgo',
      font: 'Tipografía',
      density: 'Tipografía',
    } as Record<string, string>,
    color: (token: string): string => `Color de ${token}`,
    hex: (token: string): string => `Hex de ${token}`,
    tamanoBase: 'Tamaño base (px)',
    /**
     * Familias que la app trae empaquetadas (`#238`), más «Sistema» para no depender de ninguna.
     * `valor` es el valor del token tal cual: una lista de familias CSS con su respaldo.
     * ponytail: no hay editor de fuentes ni carga de familias del sistema; techo: si hace falta,
     * un `<datalist>` con `queryLocalFonts()` donde el navegador lo permita.
     */
    fuentes: [
      { nombre: 'Archivo', valor: 'Archivo, Inter, system-ui, sans-serif' },
      { nombre: 'JetBrains Mono', valor: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" },
      { nombre: 'Sistema', valor: 'system-ui, sans-serif' },
    ],

    /** Errores de importar un JSON ajeno; se leen dentro del diálogo, sin aplicar nada. */
    errorImportar: (mensaje: string): string => `No se importó el tema. ${mensaje}`,
    errorJson: 'El archivo no es JSON válido.',
    errorForma: 'El archivo no es un tema de Lila Modeler: se esperaba { "name": …, "tokens": { … } }.',
    errorNombre: 'El tema no tiene nombre ("name").',
    errorToken: (token: string): string => `El token "${token}" no existe en Lila Modeler.`,
    errorValor: (token: string): string => `El token "${token}" no tiene un valor de texto.`,
    errorHex: (token: string, valor: string): string =>
      `El token "${token}" es un color y "${valor}" no es un hex (#rgb, #rrggbb o #rrggbbaa).`,
    errorDensidad: (valor: string): string =>
      `La densidad "${valor}" no existe: usa compacta, normal o comoda.`,
  },

  /* ------------------------------------------------------------------ *
   * Cascarón del diálogo de Ajustes (`settings/Ajustes.tsx`, artboard 09, #407)
   * ------------------------------------------------------------------ */
  ajustes: {
    /** Rótulos de la navegación, columna izquierda (`role="tablist"`). */
    secciones: {
      general: 'General',
      apariencia: 'Apariencia',
      atajos: 'Atajos',
    },
    /** Cabeceras de columna de la tabla de Atajos. */
    accion: 'Acción',
    tecla: 'Tecla',
    /** General → «Advanced» switch (#447) and the text beside it. */
    avanzado: 'Avanzado',
    avanzadoAyuda: 'Mostrar los ids BPMN de los elementos junto a sus nombres',
  },

  /* ------------------------------------------------------------------ *
   * Paleta de figuras (`Paleta.tsx`)
   * ------------------------------------------------------------------ */
  paleta: {
    filtrar: 'Filtrar figuras',
    modoCompacto: 'Modo compacto',
    entrarCompacto: 'Modo compacto (solo iconos)',
    salirCompacto: 'Salir del modo compacto',
    arrastrar: 'arrastrar',
    piePrefijo: 'Arrastra al lienzo o pulsa ',
    pieTecla: 'Enter',
    pieSufijo: ' para insertar',
    sinCoincidencias: (filtro: string): string => `Ninguna figura coincide con «${filtro}».`,
    requiereActividad: (figura: string): string => `${figura}: selecciona una tarea o un subproceso para adjuntarlo`,
    requiereContenedor: (figura: string): string => `${figura}: añade antes un pool`,
    poolSoloEnPrincipal: (figura: string): string => `${figura}: los pools van en el diagrama principal, no dentro de un subproceso`,
    eligePool: 'Haz clic en el pool o carril donde añadir el carril. Esc cancela.',
    comandos: {
      titulo: 'Paleta de comandos',
      pista: 'Busca elementos, escenarios, modos y acciones',
      sinResultados: (consulta: string): string => `Nada coincide con «${consulta}».`,
      grupos: { elementos: 'Elementos', escenarios: 'Escenarios', modos: 'Modos', acciones: 'Acciones', objetos: 'Catálogo' },
    },
    grupos: {
      eventosInicio: 'Eventos de inicio',
      eventosIntermedios: 'Eventos intermedios',
      eventosFin: 'Eventos de fin',
      eventosBorde: 'Eventos de borde',
      actividades: 'Actividades',
      compuertas: 'Compuertas',
      datos: 'Datos',
      artefactos: 'Artefactos',
      poolsYCarriles: 'Pools y carriles',
    },
    figuras: {
      inicio: 'Inicio',
      inicioMensaje: 'Inicio de mensaje',
      inicioTemporizador: 'Inicio de temporizador',
      inicioSenal: 'Inicio de señal',
      inicioCondicional: 'Inicio condicional',
      intermedio: 'Intermedio',
      capturaMensaje: 'Captura de mensaje',
      capturaTemporizador: 'Captura de temporizador',
      capturaSenal: 'Captura de señal',
      capturaEnlace: 'Captura de enlace',
      capturaCondicional: 'Captura condicional',
      lanzamientoMensaje: 'Lanzamiento de mensaje',
      lanzamientoSenal: 'Lanzamiento de señal',
      lanzamientoEnlace: 'Lanzamiento de enlace',
      lanzamientoEscalado: 'Lanzamiento de escalado',
      fin: 'Fin',
      finMensaje: 'Fin de mensaje',
      finTerminar: 'Fin terminal',
      finError: 'Fin de error',
      finSenal: 'Fin de señal',
      bordeMensaje: 'Borde de mensaje',
      bordeTemporizador: 'Borde de temporizador',
      bordeError: 'Borde de error',
      bordeSenal: 'Borde de señal',
      tarea: 'Tarea',
      tareaUsuario: 'Tarea de usuario',
      tareaServicio: 'Tarea de servicio',
      tareaManual: 'Tarea manual',
      tareaScript: 'Tarea de script',
      tareaEnvio: 'Tarea de envío',
      tareaRecepcion: 'Tarea de recepción',
      tareaReglaNegocio: 'Tarea de regla de negocio',
      subproceso: 'Subproceso',
      subprocesoPlegado: 'Subproceso plegado',
      subprocesoEvento: 'Subproceso de evento',
      transaccion: 'Transacción',
      actividadLlamada: 'Actividad de llamada',
      exclusiva: 'Exclusiva',
      paralela: 'Paralela',
      inclusiva: 'Inclusiva',
      basadaEnEventos: 'Basada en eventos',
      objetoDeDatos: 'Objeto de datos',
      almacenDeDatos: 'Almacén de datos',
      anotacion: 'Anotación',
      grupo: 'Grupo',
      pool: 'Pool',
      carril: 'Carril',
    },
  },

  /* ------------------------------------------------------------------ *
   * Textos propios de bpmn-js (`bpmnTranslate.ts`, #456): la clave es la plantilla inglesa de
   * bpmn-js tal cual; `{element}` lo rellena bpmn-js.
   * ------------------------------------------------------------------ */
  bpmnJs: {
    // Context pad (ContextPadProvider)
    'Delete': 'Eliminar',
    'Add lane above': 'Añadir carril arriba',
    'Divide into two lanes': 'Dividir en dos carriles',
    'Divide into three lanes': 'Dividir en tres carriles',
    'Add lane below': 'Añadir carril abajo',
    'Append task': 'Añadir tarea',
    'Append end event': 'Añadir evento de fin',
    'Append gateway': 'Añadir compuerta',
    'Append intermediate/boundary event': 'Añadir evento intermedio o de borde',
    'Append receive task': 'Añadir tarea de recepción',
    'Append message intermediate catch event': 'Añadir evento intermedio de captura de mensaje',
    'Append timer intermediate catch event': 'Añadir evento intermedio de captura de temporizador',
    'Append conditional intermediate catch event': 'Añadir evento intermedio de captura condicional',
    'Append signal intermediate catch event': 'Añadir evento intermedio de captura de señal',
    'Append compensation activity': 'Añadir actividad de compensación',
    'Change element': 'Cambiar elemento',
    'Add text annotation': 'Añadir anotación de texto',
    'Connect to other element': 'Conectar con otro elemento',
    'Connect using association': 'Conectar con una asociación',
    'Connect using data input association': 'Conectar con una asociación de entrada de datos',
    'Align elements': 'Alinear elementos',
    'Align elements left': 'Alinear a la izquierda',
    'Align elements center': 'Centrar en horizontal',
    'Align elements right': 'Alinear a la derecha',
    'Align elements top': 'Alinear arriba',
    'Align elements middle': 'Centrar en vertical',
    'Align elements bottom': 'Alinear abajo',
    'Distribute elements horizontally': 'Distribuir en horizontal',
    'Distribute elements vertically': 'Distribuir en vertical',
    'Open {element}': 'Abrir {element}',
    'Search in diagram': 'Buscar en el diagrama',
    'flow elements must be children of pools/participants': 'los elementos de flujo tienen que ir dentro de un pool',
    'Data object must be placed within a pool/participant.': 'El objeto de datos tiene que ir dentro de un pool.',
    // bpmn-js palette (hidden by the app, translated for completeness)
    'Activate hand tool': 'Activar la herramienta mano',
    'Activate lasso tool': 'Activar la herramienta lazo',
    'Activate create/remove space tool': 'Activar la herramienta de crear o quitar espacio',
    'Activate global connect tool': 'Activar la herramienta de conexión',
    'Create start event': 'Crear evento de inicio',
    'Create intermediate/boundary event': 'Crear evento intermedio o de borde',
    'Create end event': 'Crear evento de fin',
    'Create gateway': 'Crear compuerta',
    'Create task': 'Crear tarea',
    'Create data object reference': 'Crear objeto de datos',
    'Create data store reference': 'Crear almacén de datos',
    'Create expanded sub-process': 'Crear subproceso expandido',
    'Create pool/participant': 'Crear pool',
    'Create group': 'Crear grupo',
    // Replace menu: activities (PopupEntries, ReplaceOptions)
    'Task': 'Tarea',
    'User task': 'Tarea de usuario',
    'Service task': 'Tarea de servicio',
    'Send task': 'Tarea de envío',
    'Receive task': 'Tarea de recepción',
    'Manual task': 'Tarea manual',
    'Business rule task': 'Tarea de regla de negocio',
    'Script task': 'Tarea de script',
    'Call activity': 'Actividad de llamada',
    'Transaction': 'Transacción',
    'Event sub-process': 'Subproceso de evento',
    'Sub-process': 'Subproceso',
    'Sub-process (collapsed)': 'Subproceso (plegado)',
    'Sub-process (expanded)': 'Subproceso (expandido)',
    'Ad-hoc sub-process': 'Subproceso ad hoc',
    'Ad-hoc sub-process (collapsed)': 'Subproceso ad hoc (plegado)',
    'Ad-hoc sub-process (expanded)': 'Subproceso ad hoc (expandido)',
    // Replace menu: gateways, data, pools and flows
    'Exclusive gateway': 'Compuerta exclusiva',
    'Parallel gateway': 'Compuerta paralela',
    'Inclusive gateway': 'Compuerta inclusiva',
    'Complex gateway': 'Compuerta compleja',
    'Event-based gateway': 'Compuerta basada en eventos',
    'Event based instantiating Gateway': 'Compuerta basada en eventos que instancia',
    'Parallel Event based instantiating Gateway': 'Compuerta paralela basada en eventos que instancia',
    'Data store reference': 'Almacén de datos',
    'Data object reference': 'Objeto de datos',
    'Expanded pool/participant': 'Pool expandido',
    'Empty pool/participant': 'Pool vacío',
    'Empty pool/participant (removes content)': 'Pool vacío (elimina el contenido)',
    'Sequence flow': 'Flujo de secuencia',
    'Default flow': 'Flujo por defecto',
    'Conditional flow': 'Flujo condicional',
    // Replace menu: events
    'Start event': 'Evento de inicio',
    'Intermediate throw event': 'Evento intermedio de lanzamiento',
    'Boundary event': 'Evento de borde',
    'End event': 'Evento de fin',
    'Message start event': 'Evento de inicio de mensaje',
    'Timer start event': 'Evento de inicio de temporizador',
    'Conditional start event': 'Evento de inicio condicional',
    'Signal start event': 'Evento de inicio de señal',
    'Error start event': 'Evento de inicio de error',
    'Escalation start event': 'Evento de inicio de escalado',
    'Compensation start event': 'Evento de inicio de compensación',
    'Message start event (non-interrupting)': 'Evento de inicio de mensaje (sin interrupción)',
    'Timer start event (non-interrupting)': 'Evento de inicio de temporizador (sin interrupción)',
    'Conditional start event (non-interrupting)': 'Evento de inicio condicional (sin interrupción)',
    'Signal start event (non-interrupting)': 'Evento de inicio de señal (sin interrupción)',
    'Escalation start event (non-interrupting)': 'Evento de inicio de escalado (sin interrupción)',
    'Message intermediate catch event': 'Evento intermedio de captura de mensaje',
    'Message intermediate throw event': 'Evento intermedio de lanzamiento de mensaje',
    'Timer intermediate catch event': 'Evento intermedio de captura de temporizador',
    'Escalation intermediate throw event': 'Evento intermedio de lanzamiento de escalado',
    'Conditional intermediate catch event': 'Evento intermedio de captura condicional',
    'Link intermediate catch event': 'Evento intermedio de captura de enlace',
    'Link intermediate throw event': 'Evento intermedio de lanzamiento de enlace',
    'Compensation intermediate throw event': 'Evento intermedio de lanzamiento de compensación',
    'Signal intermediate catch event': 'Evento intermedio de captura de señal',
    'Signal intermediate throw event': 'Evento intermedio de lanzamiento de señal',
    'Message boundary event': 'Evento de borde de mensaje',
    'Timer boundary event': 'Evento de borde de temporizador',
    'Escalation boundary event': 'Evento de borde de escalado',
    'Conditional boundary event': 'Evento de borde condicional',
    'Error boundary event': 'Evento de borde de error',
    'Cancel boundary event': 'Evento de borde de cancelación',
    'Signal boundary event': 'Evento de borde de señal',
    'Compensation boundary event': 'Evento de borde de compensación',
    'Message boundary event (non-interrupting)': 'Evento de borde de mensaje (sin interrupción)',
    'Timer boundary event (non-interrupting)': 'Evento de borde de temporizador (sin interrupción)',
    'Escalation boundary event (non-interrupting)': 'Evento de borde de escalado (sin interrupción)',
    'Conditional boundary event (non-interrupting)': 'Evento de borde condicional (sin interrupción)',
    'Signal boundary event (non-interrupting)': 'Evento de borde de señal (sin interrupción)',
    'Message end event': 'Evento de fin de mensaje',
    'Escalation end event': 'Evento de fin de escalado',
    'Error end event': 'Evento de fin de error',
    'Cancel end event': 'Evento de fin de cancelación',
    'Compensation end event': 'Evento de fin de compensación',
    'Signal end event': 'Evento de fin de señal',
    'Terminate end event': 'Evento de fin terminal',
    // Replace menu: markers (ReplaceMenuProvider)
    'Parallel multi-instance': 'Multiinstancia paralela',
    'Sequential multi-instance': 'Multiinstancia secuencial',
    'Loop': 'Bucle',
    'Collection': 'Colección',
    'Participant multiplicity': 'Multiplicidad del participante',
    'Toggle non-interrupting': 'Alternar sin interrupción',
  },

  /* ------------------------------------------------------------------ *
   * Panel de propiedades y documentación (`PropertiesPanel.tsx`)
   * ------------------------------------------------------------------ */
  propiedades: {
    /* #396: «Vista rápida · simulación» bajo la cabecera del elemento elegido. */
    vistaRapida: 'Vista rápida · simulación',
    vistaTiempo: 'Tiempo',
    vistaRecurso: 'Recurso',
    vistaEsperaP95: 'Espera por recurso p95',
    vistaEsperaMedia: 'Espera por recurso (media)',
    vistaSinCorrida: 'sin corrida',
    editarEnTiempos: 'Editar en Tiempos',
    editarEnRecursos: 'Editar en Recursos',

    sinSeleccion: 'Selecciona un elemento del lienzo para ver sus propiedades.',
    variosSeleccionados: (n: number): string =>
      `${n} elementos seleccionados. El color se aplica a todos; ` +
      'selecciona uno solo para editar lo demás.',

    /* Cabecera del panel derecho sin nada seleccionado (diseño "Turno 2", bloque 2d). */
    nadaSeleccionado: 'Nada seleccionado',
    pistaSeleccion: 'Elige una figura para editarla, o empieza por el proceso.',
    proceso: 'Proceso',
    elementos: 'Elementos',
    // «Pools / carriles» (QA de la ronda 1 de #392): un ejemplo con pools pero sin carriles
    // internos leía «Carriles 0» con dos pools a la vista; esta fila cuenta los dos (ver `PanelVacio`).
    carriles: 'Pools / carriles',
    avisos: 'Avisos',
    atajos: 'Atajos',
    renombrar: 'Renombrar',

    textoAnotacion: 'Texto de la anotación',
    nombre: 'Nombre',
    sinNombre: 'Sin nombre',
    tipoSinNombre: 'Este tipo no tiene nombre',
    nombreProceso: 'Nombre del proceso',
    procesoLlamado: 'Proceso llamado',
    procesoLlamadoNinguno: 'Ninguno',
    procesoLlamadoSinResolver: 'No es otro proceso de este proyecto: se conserva hasta que lo cambies.',
    tipo: 'Tipo',
    id: 'Id',
    copiar: 'Copiar',
    copiado: 'Copiado',
    /** Ancho de la actividad (#563): el campo de Propiedades y por qué se rechaza un valor. */
    ancho: 'Ancho',
    anchoProblemas: {
      vacio: 'Escribe un ancho.',
      numero: 'El ancho debe ser un número, por ejemplo 120.',
      minimo: (minimo: number): string => `El ancho debe ser al menos ${minimo}.`,
      maximo: (maximo: number): string => `El ancho debe ser como mucho ${maximo}.`,
    },
    /** Colores por elemento (#452): la fila del panel, la entrada del context pad y los ocho colores. */
    color: 'Color',
    cambiarColor: 'Cambiar color',
    colores: {
      ninguno: 'Ninguno',
      azul: 'Azul',
      verde: 'Verde',
      amarillo: 'Amarillo',
      naranja: 'Naranja',
      rojo: 'Rojo',
      morado: 'Morado',
      turquesa: 'Turquesa',
      gris: 'Gris',
    },

    descripcion: 'Descripción',
    descripcionProceso: 'Descripción del proceso',
    descripcionPista: 'Para qué sirve este elemento',
    versionProceso: 'Versión del proceso',
    versionPista: '1.0.0',

    responsabilidades: 'Responsabilidades',
    anadirResponsabilidad: '+ Añadir responsabilidad',
    quitarResponsabilidad: 'Quitar responsabilidad',
    quitarResponsabilidadN: (i: number): string => `Quitar responsabilidad ${i}`,
    tipoResponsabilidad: (i: number): string => `Tipo de responsabilidad ${i}`,
    rol: (i: number): string => `Rol ${i}`,
    rolPista: 'id del rol',
    sinTipo: 'Sin tipo',
    noEsRaci: (tipo: string): string => `${tipo} · no es RACI`,
    /** Tipos RACI de `lila:responsibility` (`docs/BPMN_EXTENSION.md` § 2). */
    raci: [
      ['R', 'R · Responsable'],
      ['A', 'A · Aprueba'],
      ['C', 'C · Consultado'],
      ['I', 'I · Informado'],
    ],

    anadir: '+ Añadir',
    anadirA: (etiqueta: string): string => `Añadir a ${etiqueta}`,
    referenciaN: (etiqueta: string, i: number): string => `${etiqueta} ${i}`,
    quitarDe: (etiqueta: string): string => `Quitar de ${etiqueta.toLowerCase()}`,
    quitarDeN: (etiqueta: string, i: number): string => `Quitar de ${etiqueta.toLowerCase()} ${i}`,
    /** Símbolo del botón de quitar; no es texto que se traduzca. */
    cruz: '×',

    riesgosDelProceso: 'Riesgos del proceso',
    controlesDelProceso: 'Controles del proceso',
    kpisDelProceso: 'KPI del proceso',
    enElPool: 'En el pool, no en su proceso',
    enPoolSinProceso: 'En el pool, que no tiene proceso',
    referenciaEnPool: (etiqueta: string, i: number): string => `${etiqueta} en el pool ${i}`,
    moverAlProceso: 'Mover al proceso',
    moverAlProcesoDe: (etiqueta: string): string => `Mover al proceso (${etiqueta})`,
    /** Los `lila:*Ref` sueltos: tipo moddle, rótulo del grupo y texto de ayuda del campo. */
    referencias: [
      ['lila:SystemRef', 'Sistemas', 'id del sistema'],
      ['lila:DocumentRef', 'Documentos', 'id del documento'],
      ['lila:RiskRef', 'Riesgos', 'id del riesgo'],
      ['lila:ControlRef', 'Controles', 'id del control'],
      ['lila:KpiRef', 'KPIs', 'id del indicador'],
      ['lila:Input', 'Entradas', 'id de la entrada'],
      ['lila:Output', 'Salidas', 'id de la salida'],
    ],

    /** Nombre legible del `$type` BPMN; lo que no está aquí sale sin el prefijo `bpmn:`. */
    tipos: {
      'bpmn:Task': 'Tarea',
      'bpmn:UserTask': 'Tarea de usuario',
      'bpmn:ManualTask': 'Tarea manual',
      'bpmn:ServiceTask': 'Tarea de servicio',
      'bpmn:ScriptTask': 'Tarea de script',
      'bpmn:SendTask': 'Tarea de envío',
      'bpmn:ReceiveTask': 'Tarea de recepción',
      'bpmn:BusinessRuleTask': 'Tarea de regla de negocio',
      'bpmn:CallActivity': 'Actividad de llamada',
      'bpmn:SubProcess': 'Subproceso',
      'bpmn:StartEvent': 'Evento de inicio',
      'bpmn:EndEvent': 'Evento de fin',
      'bpmn:IntermediateCatchEvent': 'Evento intermedio de captura',
      'bpmn:IntermediateThrowEvent': 'Evento intermedio de lanzamiento',
      'bpmn:BoundaryEvent': 'Evento de borde',
      'bpmn:ExclusiveGateway': 'Compuerta exclusiva (XOR)',
      'bpmn:ParallelGateway': 'Compuerta paralela (AND)',
      'bpmn:InclusiveGateway': 'Compuerta inclusiva (OR)',
      'bpmn:EventBasedGateway': 'Compuerta basada en eventos',
      'bpmn:ComplexGateway': 'Compuerta compleja',
      'bpmn:SequenceFlow': 'Flujo de secuencia',
      'bpmn:MessageFlow': 'Flujo de mensaje',
      'bpmn:Association': 'Asociación',
      'bpmn:DataObjectReference': 'Objeto de datos',
      'bpmn:DataStoreReference': 'Almacén de datos',
      'bpmn:TextAnnotation': 'Anotación de texto',
      'bpmn:Group': 'Grupo',
      'bpmn:Participant': 'Pool',
      'bpmn:Lane': 'Carril',
      'bpmn:Process': 'Proceso',
      'bpmn:Collaboration': 'Colaboración',
    } as Record<string, string>,
  },

  /* ------------------------------------------------------------------ *
   * Raíl de escenarios de Simular (`RailEscenarios.tsx`, diseño 2a)
   * ------------------------------------------------------------------ */
  rail: {
    /** La insignia BASE de «Escenario ▾» y de la cabecera del panel. */
    base: 'BASE',
  },

  /* ------------------------------------------------------------------ *
   * Panel de escenario (`ScenarioPanel.tsx`)
   * ------------------------------------------------------------------ */
  escenario: {
    guardar: 'Guardar',
    duplicar: 'Duplicar',
    /** Pie de la ventana desacoplada, junto a Duplicar y Guardar. */
    pieVentana: 'los cambios se ven en el lienzo al instante',
    /** Cabecera: errores y avisos del escenario en edición. */
    conteo: (errores: number, avisos: number): string =>
      `${errores} ${errores === 1 ? 'error' : 'errores'} · ${avisos} ${
        avisos === 1 ? 'aviso' : 'avisos'
      }`,
    titulo: (nombre: string): string => `Escenario ${nombre}`,
    /** Línea mono bajo la cabecera: el archivo y su padre `extends`, «—» si es base. */
    archivoHereda: (archivo: string, padre: string | null): string =>
      `${archivo} · hereda de ${padre ?? '—'}`,

    /**
     * #333/#396, Lote M — los seis pasos del panel de simulación, nombrados por lo que edita cada uno
     * (los rótulos del diseño). `docs/es/COMING-FROM-BIZAGI.md` los relaciona con los cuatro
     * niveles de Bizagi.
     */
    pasos: 'Pasos',
    paso: {
      arrivals: 'Llegadas',
      times: 'Tiempos',
      routes: 'Rutas',
      resources: 'Recursos',
      calendars: 'Calendarios',
      run: 'Ejecución',
    } as Record<string, string>,
    pasoAyuda: {
      arrivals: 'Cómo entran los casos: cada cuánto dispara cada evento de inicio y cuántos casos crea.',
      times: 'Cuánto tarda cada actividad y cuánto cuesta cada vez que se hace.',
      routes: 'Qué parte de los casos sigue cada camino al salir de una compuerta.',
      resources:
        'Quién hace el trabajo: pools, cuántas unidades, cuándo trabaja cada pool (su calendario y su capacidad por turno) y qué tarea toma cuál.',
      calendars: 'Cuándo se puede trabajar: calendarios y festivos, y qué calendario sigue cada elemento.',
      run: 'Cuánto dura la simulación, desde cuándo y cuántas réplicas.',
    } as Record<string, string>,
    /** Lote M: el «! n» de un paso, leído junto al nombre del paso. */
    pasoProblemas: (n: number): string => `${n} ${n === 1 ? 'problema' : 'problemas'}`,
    /** Lote M: una tarea sin `processingTime` en el escenario (el motor la correría en tiempo cero). */
    sinDuracion: (tarea: string): string => `${tarea}: sin duración, así que no tardaría nada.`,

    /** Listas de elementos de los pasos: qué está parametrizado y qué falta. */
    listaTiempos: 'Tiempos por elemento',
    listaRecursos: 'Recursos por elemento',
    listaLlegadas: 'Llegadas por evento de inicio',
    /** ADR-033 § 5 (#703): los eventos de error adjuntos, bajo la vista general de Rutas. */
    listaErrores: 'Eventos de error adjuntos',
    /** Un evento de error sin `errorProbability` nunca dispara (`W-ERROR-SIN-PROBABILIDAD`). */
    sinProbabilidadError: 'Sin probabilidad: nunca dispara',
    /** «25 % · en Enviar»: la fila de un evento de error, con la actividad a la que está adjunto. */
    errorEn: (valor: string, actividad: string): string => `${valor} · en ${actividad}`,
    resumenLlegada: (cada: string, casos: number | null): string =>
      casos === null ? cada : `${cada} · ${casos} ${casos === 1 ? 'caso' : 'casos'}`,
    irARecursos: 'Ir a Recursos',
    /** #430: entradas de ids que el diagrama ya no tiene (se borró una forma configurada). */
    huerfanas: 'Entradas de elementos que ya no están en el diagrama',
    quitarHuerfanas: 'Quitar entradas huérfanas',
    sinResumen: '—',
    resumenAsignacion: (pool: string, cantidad: number): string => `${pool} ×${cantidad}`,

    seccionCorrida: 'Corrida',
    seccionCalendarios: 'Calendarios',
    seccionRecursos: 'Recursos',
    seccionElemento: 'Elemento seleccionado',
    seccionValidacion: (errores: number): string =>
      `Validación (${errores} ${errores === 1 ? 'error' : 'errores'})`,

    /** Elemento seleccionado: el id manda, el nombre BPMN va al lado como contexto. */
    nombreEntreParentesis: (nombre: string): string => ` (${nombre})`,

    /** Formulario generado desde el JSON Schema. */
    sinDefinir: '(sin definir)',
    quitar: 'Quitar',
    quitarHeredado: 'Quitar heredado',
    restaurarHeredado: 'Restaurar heredado',
    quitarClave: (clave: string): string => `quitar ${clave}`,
    quitarElemento: 'quitar',
    quitarItem: (etiqueta: string, i: number): string => `quitar ${etiqueta} ${i}`,
    anadir: 'Añadir',
    anadirEtiqueta: (etiqueta: string): string => `Añadir ${etiqueta}`,
    claveNueva: 'clave nueva',
    /** #579: el control para crear, arriba de Calendarios y de Recursos. */
    nuevoCalendario: 'Nuevo calendario',
    ejemploCalendario: 'turno-noche',
    crearCalendario: '+ En blanco',
    nuevoRecurso: 'Nuevo recurso',
    ejemploRecurso: 'analista',
    crearRecurso: '+ Crear recurso',
    claveRepetida: (clave: string): string => `${clave} ya existe; edítalo abajo o usa otro id.`,
    itemNumerado: (etiqueta: string, i: number): string => `${etiqueta} ${i}`,
    eliminadoNull: 'eliminado (null)',
    /** Etiqueta de `EstadoReservado` `'propio'`/`'heredado'`: nunca el id interno (#477). */
    estadoPropio: 'propio',
    estadoHeredado: 'heredado',
    estadoReservado: (etiquetaEstado: string, valor: string): string => `${etiquetaEstado}: ${valor}`,
    /** Etiqueta de una variante sin discriminador ni tipo conocido. */
    opcionN: (i: number): string => `opción ${i}`,
    /** Tipos JSON del esquema, en español, para el selector de variante. */
    tiposJson: {
      string: 'texto',
      number: 'número',
      integer: 'número entero',
      boolean: 'sí/no',
      object: 'objeto',
      array: 'lista',
    } as Record<string, string>,

    /**
     * Nombres de campo del JSON Schema que el panel rotula a mano (`docs/SCENARIO_FORMAT.md`):
     * son la ortografía del archivo, no una etiqueta traducible. Se leen desde aquí para que la
     * prueba de aceptación no tenga que llevar una lista blanca aparte.
     */
    claves: { capacity: 'capacity', calendar: 'calendar', intervals: 'intervals' },

    /**
     * #332 — el rótulo de cada campo del escenario. La clave es la ortografía de
     * `docs/SCENARIO_FORMAT.md`; una clave que no esté aquí se rotula con su propio nombre.
     */
    campos: {
      // run (§ 2.2)
      start: 'Inicio',
      duration: 'Duración',
      warmup: 'Calentamiento',
      replications: 'Réplicas',
      seed: 'Semilla',
      baseTimeUnit: 'Unidad de tiempo',
      currency: 'Moneda',
      serviceLevel: 'Nivel de servicio',
      // calendars (§ 2.3)
      intervals: 'Franjas',
      days: 'Días',
      from: 'Desde',
      to: 'Hasta',
      monthDays: 'Días del mes',
      monthWeekdays: 'Días de la semana del mes',
      dates: 'Fechas anuales',
      nth: 'Semana del mes',
      day: 'Día de la semana',
      // resources (§ 2.4)
      name: 'Nombre',
      type: 'Tipo',
      capacity: 'Capacidad',
      costPerHour: 'Coste por hora',
      // elements (§ 2.5)
      processingTime: 'Tiempo de proceso',
      resources: 'Recursos',
      selection: 'Selección de recursos',
      fixedCost: 'Coste fijo',
      interTriggerTimer: 'Tiempo entre llegadas',
      triggerCount: 'Llegadas máximas',
      calendar: 'Calendario',
      probability: 'Probabilidad',
      ref: 'Grupo',
      quantity: 'Cantidad',
      // parámetros de las distribuciones (§ 3)
      value: 'Valor',
      min: 'Mínimo',
      mode: 'Moda',
      max: 'Máximo',
      mean: 'Media',
      sd: 'Desviación típica',
      shape: 'Forma',
      scale: 'Escala',
      k: 'Fases (k)',
      alpha: 'Alfa',
      beta: 'Beta',
      n: 'Intentos (n)',
      p: 'Probabilidad de éxito (p)',
      points: 'Puntos',
      // ADR-028: conditions en un flujo que sale de un XOR divergente
      flowTaken: 'Flujo ya recorrido',
      // ADR-033: los marcadores de bucle y multi-instancia de una tarea, y el evento de error adjunto
      loop: 'Bucle',
      count: 'Iteraciones',
      instances: 'Instancias',
      errorProbability: 'Probabilidad de error',
      // reservados (§ 4)
      priority: 'Prioridad',
      preempt: 'Expulsión',
      batch: 'Lote',
      conditions: 'Condiciones',
      holidays: 'Festivos',
      timezone: 'Zona horaria',
    } as Record<string, string>,

    /** Ayuda breve bajo un campo, solo donde la unidad o el valor por defecto no se ven. */
    ayudas: {
      start: 'Instante cero del reloj virtual; su desfase es la zona en que se leen los calendarios.',
      duration: 'Cuánto corre el reloj simulado.',
      warmup: 'Los casos empezados antes de esto no cuentan en las estadísticas.',
      serviceLevel: 'Tiempo de ciclo objetivo; solo para el informe, no cambia la simulación.',
      baseTimeUnit: 'Solo presentación: los tiempos se guardan siempre en segundos.',
      replications: 'Corridas independientes; lo habitual es recomendar 30.',
      processingTime: 'Duración del trabajo.',
      interTriggerTimer: 'Tiempo entre llegadas en este evento de inicio.',
      triggerCount: 'Número máximo de casos que genera este inicio.',
      probability: 'Entre 0 y 1. Sin ella la compuerta reparte por igual.',
      conditions: 'Solo en un flujo que sale de una compuerta exclusiva divergente: la probabilidad que se usa si el caso ya recorrió el flujo indicado. Gana la primera que coincide; sin ninguna, aplica la probability a secas.',
      flowTaken: 'Id de un sequence flow del diagrama, aguas arriba de esta compuerta.',
      'conditions.probability': 'Entre 0 y 1. El peso que toma este flujo cuando la condición encaja; sustituye a la probability suelta, no se suma a ella.',
      fixedCost: 'Coste por token completado en este elemento.',
      costPerHour: 'Coste por hora ocupada, no por hora disponible.',
      capacity: 'Unidades del grupo disponibles a la vez.',
      quantity: 'Unidades del grupo que toma esta tarea.',
      selection: 'and: espera a todos los grupos. or: toma el primero que quede libre.',
      calendar: 'Sin calendario el elemento está disponible 24×7.',
      loop: 'Cuántas veces se ejecuta la tarea cada vez que llega un caso. Sin él, se ejecuta una vez.',
      instances: 'Cuántas instancias se ejecutan cada vez que llega un caso, redondeado a un número entero. Sin él, el loopCardinality del diagrama, o una.',
      'loop.count': 'Un número entero, 1 o más. Declara count o probability, no los dos.',
      'loop.probability': 'Entre 0 y 1, tras cada iteración. Declara count o probability, no los dos.',
      errorProbability: 'Entre 0 y 1: la parte de las finalizaciones de la actividad a la que está adjunto que salen por este evento. Los eventos de error de una actividad suman 1 como mucho; sin ella, nunca dispara.',
    } as Record<string, string>,

    /** ADR-033 § 3 (#703): el bucle de una tarea con marcador de bucle (`CampoBucle.tsx`). */
    bucle: {
      porConteo: 'Un número fijo de veces',
      porProbabilidad: 'Otra vez con una probabilidad',
      conteo: 'Iteraciones',
      probabilidad: 'Probabilidad de otra iteración',
      ayudaConteo: 'Un número entero, 1 o más: la tarea se ejecuta esas veces, o hasta el loopMaximum del diagrama si es menor.',
      ayudaProbabilidad: 'Entre 0 y 1, tras cada iteración: 0,5 ejecuta la tarea dos veces de media. 1 necesita un loopMaximum en el diagrama.',
      tope: (n: number): string => `El diagrama limita el bucle a ${n} ${n === 1 ? 'iteración' : 'iteraciones'} (loopMaximum).`,
    },

    /** Las 13 distribuciones de BPSim más la constante y la empírica (§ 3). */
    distribuciones: {
      constant: 'Constante',
      uniform: 'Uniforme',
      triangular: 'Triangular',
      exponential: 'Exponencial',
      normal: 'Normal',
      truncatedNormal: 'Normal truncada',
      lognormal: 'Lognormal',
      gamma: 'Gamma',
      erlang: 'Erlang',
      weibull: 'Weibull',
      beta: 'Beta',
      poisson: 'Poisson',
      binomial: 'Binomial',
      user: 'Empírica (puntos)',
    } as Record<string, string>,

    /** Unidad en que se teclean los tiempos del panel; se enseña junto a cada duración. */
    unidades: { s: 'seg', min: 'min', h: 'h', day: 'días' } as Record<string, string>,

    /** `run.start` (R8): fecha y hora más el desfase UTC, en vez de un ISO escrito a mano. */
    fechaHora: 'Fecha y hora',
    desfase: 'Desfase UTC',

    /** Paso Rutas (#332, Lote M C4): una compuerta sin salidas. */
    compuertaSinSalientes: 'Esta compuerta no tiene flujos salientes.',

    /** Vista avanzada: el delta crudo del archivo en edición (§ 6), para lo que el formulario no da. */
    seccionJson: 'Avanzado: JSON del escenario',
    aplicarJson: 'Aplicar',
    jsonInvalido: (mensaje: string): string => `No es JSON válido: ${mensaje}`,
    jsonNoEsObjeto: 'El escenario tiene que ser un objeto JSON.',

    /** #449: parámetros del escenario desde Excel/CSV, revisados antes de aplicarse. */
    importar: 'Importar Excel/CSV…',
    plantilla: 'Descargar plantilla',
    importarAyuda: 'Descarga la plantilla, rellénala en Excel e impórtala. Las celdas vacías no cambian nada y no se aplica nada hasta que confirmes.',
    importarSinModelo: 'Abre primero un diagrama: las filas se emparejan con sus elementos.',
    importarTitulo: (archivo: string): string => `Importar desde ${archivo}`,
    importarCambios: (n: number): string => (n === 1 ? '1 cambio por aplicar:' : `${n} cambios por aplicar:`),
    importarSinCambios: 'Nada que cambiar: el archivo dice lo que el escenario ya tiene.',
    importarNuevo: 'nuevo',
    importarNoEmparejadas: (n: number): string => `Filas sin aplicar: no coinciden con nada o son ambiguas (${n})`,
    importarErrores: (n: number): string => `Filas sin aplicar: valores inválidos (${n})`,
    importarAvisos: (n: number): string => `Notas (${n})`,
    importarAplicar: 'Aplicar',
    importarCancelar: 'Cancelar',
    importarAplicado: (n: number): string => (n === 1 ? 'Se importó 1 cambio.' : `Se importaron ${n} cambios.`),
    importarDeshacer: 'Deshacer importación',
    importarIlegible: 'El archivo no se pudo leer como hoja de cálculo: elige un libro .xlsx o un archivo CSV.',
    importarDemasiadoGrande: 'El libro es demasiado grande para importarlo (más de 50 MB de hojas descomprimidas).',
    importarFueraDeLimites: 'El libro tiene celdas más allá de la última fila o columna que admite Excel; parece dañado.',
    importarLint: (n: number): string => `Errores que tendría el escenario al aplicar (${n}): corrige el archivo e impórtalo de nuevo`,
    importarDesde: (hoja: string, fila: number): string => `${hoja}, fila ${fila}`,
    importarCaducado: 'El escenario cambió después de leer el archivo: impórtalo de nuevo para aplicarlo.',
    importarCaducadoDiagrama: 'El diagrama cambió después de leer el archivo: impórtalo de nuevo para aplicarlo.',

    /** `resources[pool].capacity` (LILA-164): fija o por turnos. */
    capacidadFija: 'Fija',
    capacidadPorTurno: 'Por turno',
    tramo: (i: number): string => `tramo ${i}`,
    quitarTramo: (i: number): string => `quitar tramo ${i}`,
    anadirTramo: 'Añadir tramo',

    /** `calendars[clave].intervals` (LILA-203): rejilla semanal o lista genérica. */
    editarComoLista: 'Editar como lista',
    editarComoRejilla: 'Editar como rejilla',
    calendarioConMinutos:
      'este calendario tiene franjas de minutos, que la rejilla no puede mostrar: usa las franjas o la lista',

    /** «Asignar carril a pool» (LILA-334): una edición en bloque de `elements[task].resources`. */
    carrilCarril: 'Carril',
    carrilPool: 'Recurso',
    carrilAsignar: 'Asignar carril → recurso',
    carrilAyuda: (tareas: number): string =>
      `Cada tarea del carril (${tareas}) pasa a usar este recurso; el carril no se guarda en ninguna parte.`,
    carrilYaAsignadas: (tareas: number): string =>
      `${tareas} ${tareas === 1 ? 'tarea ya tiene' : 'tareas ya tienen'} recursos; asignar los reemplaza:`,
    carrilSobrescribir: 'Sobrescribir',
    carrilCancelar: 'Cancelar',

    /** «Duplicar»: nombre y archivo de la copia (§ 6 de `docs/SCENARIO_FORMAT.md`). */
    sufijoCopia: ' (copia)',
    errorEscenarioDesconocido: (ruta: string): string => `escenario desconocido: ${ruta}`,
  },

  /* ------------------------------------------------------------------ *
   * Editor semanal de calendarios (`CalendarEditor.tsx`)
   * ------------------------------------------------------------------ */
  calendario: {
    rejilla: 'Horario semanal: días por horas',
    /** Nombre accesible de una celda: el día traducido (`diasLargos`) y la hora. */
    celda: (dia: string, hhmm: string): string => `${dia} ${hhmm}`,
    /** Selector de franjas encima de la rejilla (#448). */
    nuevaFranja: 'Nueva franja horaria',
    presets: { laborables: 'Lun–Vie', todos: 'Todos', finDeSemana: 'Fin de semana' },
    dias: { MON: 'Lun', TUE: 'Mar', WED: 'Mié', THU: 'Jue', FRI: 'Vie', SAT: 'Sáb', SUN: 'Dom' },
    diasLargos: {
      MON: 'lunes',
      TUE: 'martes',
      WED: 'miércoles',
      THU: 'jueves',
      FRI: 'viernes',
      SAT: 'sábado',
      SUN: 'domingo',
    } satisfies Record<(typeof DIAS_SEMANA)[number], string>,
    desde: 'Desde',
    hasta: 'Hasta',
    formatoHora: 'HH:MM',
    anadir: 'Añadir franja',
    lista: 'Franjas actuales',
    franja: (dias: string, from: string, to: string): string => `${dias} ${from}–${to}`,
    quitar: 'Quitar',
    quitarFranja: (franja: string): string => `Quitar ${franja}`,
    /** #82: cómo se repite la franja nueva: cada semana, cada mes o cada año (R-CAL-12, R-CAL-13). */
    repeticion: 'Se repite',
    repeticiones: {
      semanal: 'Cada semana',
      diaDelMes: 'Cada mes, un día',
      diaSemanaDelMes: 'Cada mes, un día de la semana',
      anual: 'Cada año, una fecha',
    },
    diaDelMes: 'Día del mes',
    ultimoDia: 'Último día',
    semanaDelMes: 'Semana del mes',
    ordinales: { '1': '1.º', '2': '2.º', '3': '3.º', '4': '4.º', '5': '5.º', '-1': 'Último' } as Record<string, string>,
    diaSemana: 'Día de la semana',
    mes: 'Mes',
    dia: 'Día',
    meses: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
    /** Fila de la lista de una franja mensual o anual. */
    diaN: (n: number): string => `día ${n}`,
    /** `n` contando desde el final del mes: 1 es el último, 2 el penúltimo… */
    desdeElFinal: (n: number, cosa: string): string =>
      n === 1 ? `último ${cosa}` : n === 2 ? `penúltimo ${cosa}` : n === 3 ? `antepenúltimo ${cosa}` : `${n}.º ${cosa} desde el final`,
    diaCosa: 'día',
    cadaMesDias: (dias: string): string => `${dias} de cada mes`,
    cadaMesSemana: (quien: string): string => `${quien} de cada mes`,
    cadaAno: (fechas: string): string => `Cada año el ${fechas}`,
    fecha: (dia: number, mes: string): string => `${dia} ${mes}`,
    /** #82: festivos, cerrado todo el día digan lo que digan las franjas (R-CAL-14). */
    festivos: 'Festivos',
    nuevoFestivo: 'Fecha del festivo',
    festivoCadaAno: 'Cada año',
    anadirFestivo: 'Añadir festivo',
    listaFestivos: 'Festivos actuales',
    festivoAnual: (mmdd: string): string => `${mmdd} (cada año)`,
    quitarFestivo: (festivo: string): string => `Quitar ${festivo}`,
    ayudaFestivos: 'Cerrado todo el día, digan lo que digan las franjas de arriba.',
  },
  /** Lote M (C3): el gestor de calendarios del paso Calendarios (`GestorCalendarios.tsx`). */
  gcal: {
    vacioTitulo: 'Aún no hay calendarios',
    vacioTexto: 'Sin calendario, los recursos trabajan las 24 h todos los días. Empieza con una plantilla:',
    desdePlantilla: 'O desde plantilla',
    plantillas: { laborable: 'L–V 9–18', continuo: '24/7', extendido: 'L–S 6–22' },
    nombreEnBlanco: 'calendario',
    enBlancoAviso: 'Un calendario en blanco no tiene horas hasta que las pintes en Semana.',
    lista: 'Calendarios del escenario',
    horasSemana: (horas: string): string => `${horas} h/sem`,
    horasPorSemana: (horas: string): string => `${horas} h por semana`,
    usadoPorN: (n: number): string => `Usado por ${n}`,
    sinUso: 'Sin uso',
    conProblemas: 'Tiene problemas',
    nombre: 'Nombre del calendario',
    nombreRepetido: (nombre: string): string => `Ya existe un calendario «${nombre}»`,
    nombreVacio: 'El nombre no puede quedar vacío',
    eliminar: 'Eliminar calendario',
    eliminarBloqueado: 'No se puede eliminar mientras alguien lo use (mira «Usado por»).',
    pestanasRotulo: 'Apartados del calendario',
    pestanas: { semana: 'Semana', festivos: 'Festivos', repeticiones: 'Repeticiones', uso: 'Usado por' },
    ayudaSemana: 'Arrastra para pintar las horas de trabajo; arrastra sobre una hora pintada para borrarla. Con teclado: flechas, Espacio y Mayús+flecha para pintar.',
    sinHoras: 'Este calendario no tiene horas: quien lo use nunca trabajará.',
    copiarLunes: 'Copiar lunes a L–V',
    vaciar: 'Vaciar',
    ayudaRepeticiones:
      'Horas que se añaden en fechas que se repiten: un día del mes (o el último), el n-ésimo día de la semana del mes o una fecha cada año.',
    nadieLoUsa: 'Nadie usa este calendario todavía.',
    tiposUso: { recurso: 'Recurso', turno: 'Turno', tarea: 'Tarea', llegada: 'Llegadas', elemento: 'Elemento' },
    turnoCapacidad: (n: number): string => `${n} en el turno`,
    irA: (nombre: string): string => `Ir a ${nombre} en Recursos`,
    asignarA: 'Asignar a un recurso',
    nombreEnDerivado: (nombre: string, archivo: string): string => `${archivo} ya tiene un calendario «${nombre}»`,
    usadoEnDerivados: (archivos: string): string => `También lo nombran escenarios que heredan de este: ${archivos}.`,
    ahoraUsa: (nombre: string, calendario: string): string => `${nombre} (ahora: ${calendario})`,
    asignar: 'Asignar',
    asignado: (nombre: string): string => `Asignado a ${nombre}.`,
    sinRecursos: 'Aún no hay recursos: créalos en Recursos.',
    todosAsignados: 'Todos los recursos ya lo usan o tienen capacidad por turnos (esos eligen calendario en cada turno, en Recursos).',
  },

  /* ------------------------------------------------------------------ *
   * Lote M, C2: el paso Recursos, maestro-detalle (`PasoRecursos.tsx`, `FichaRecurso.tsx`)
   * ------------------------------------------------------------------ */
  recursos: {
    rolDelCatalogo: (name: string) => `Rol del catálogo: ${name}`,
    sinRol: 'Ningún rol del catálogo vinculado',
    abrirCatalogo: 'Abrir el catálogo',
    nuevo: '+ Nuevo recurso',
    /** Prefijo de la clave de un recurso nuevo: `recurso-1`, `recurso-2`… */
    prefijoClave: 'recurso',
    vacioTitulo: 'Aún no hay recursos',
    vacioTexto:
      'Sin recursos, cada tarea empieza en cuanto llega un caso y nunca hay espera. Crea uno por cada rol o equipo.',
    lista: 'Recursos',
    colRecurso: 'Recurso · calendario',
    colCapacidad: 'Cap.',
    colCosto: (moneda: string): string => `${moneda}/h`,
    capacidadFija: (n: string): string => `×${n}`,
    turnos: (n: number): string => (n === 1 ? '1 turno' : `${n} turnos`),
    siempre: '24/7',
    porTurnos: 'por turnos',
    conErrores: (n: number): string => (n === 1 ? '1 error' : `${n} errores`),
    volver: '← Recursos',
    ficha: 'Recurso',
    nombre: 'Nombre',
    ejemploNombre: 'p. ej. Supervisor',
    /** Ajustes → «Avanzado» (#447): la clave del archivo de escenario, renombrada con sus referencias. */
    clave: 'Id en el escenario',
    claveMotivo: {
      vacia: 'El id no puede quedar vacío.',
      repetida: 'Otro recurso ya tiene este id.',
      reservada: '«__proto__» es un nombre reservado. Usa otro.',
      heredada: 'Este recurso viene del escenario padre: su id se cambia allí.',
      enDerivado: 'Un escenario derivado de este ya tiene un recurso con este id.',
    } as Record<string, string>,
    apartados: 'Apartados del recurso',
    apartado: { cap: 'Capacidad', cost: 'Costos', uso: 'Calendario y uso' },
    capacidad: 'Capacidad',
    fija: 'Fija',
    porTurno: 'Por turnos',
    unidades: 'Unidades disponibles',
    capacidadCero: 'Capacidad 0: las tareas de este recurso nunca empezarán.',
    restar: 'Restar una unidad',
    sumar: 'Sumar una unidad',
    turnoN: (i: number): string => `Turno ${i}`,
    turnoCalendario: 'Calendario',
    turnoCapacidad: 'Unidades',
    quitarTurno: (i: number): string => `Quitar turno ${i}`,
    anadirTurno: '+ Turno',
    ayudaTurnos: 'Cada turno es un calendario con su propio número de unidades; sus horas se editan en Calendarios.',
    sinCalendarios: 'Aún no hay calendarios: crea uno en Calendarios para trabajar por turnos.',
    porHora: (moneda: string): string => `Por hora (${moneda})`,
    fijoPorUso: (moneda: string): string => `Fijo por uso (${moneda})`,
    costoEjemplo: (importe: string, moneda: string): string =>
      `Un uso de una hora con una unidad cuesta ${importe} ${moneda}.`,
    calendario: 'Calendario',
    calendarioSiempre: 'Siempre disponible (24/7)',
    calendarioPorTurnos: 'Por turnos: el calendario de cada turno dice cuándo trabaja.',
    horasSemana: (horas: string, resumen: string): string => (resumen === '' ? `${horas} h por semana` : `${horas} h por semana · ${resumen}`),
    sinCalendario: 'Sin calendario: trabaja las 24 h.',
    tipo: 'Tipo',
    tipos: { role: 'Persona o rol', equipment: 'Equipo' } as Record<string, string>,
    tareas: 'Tareas que realiza',
    ningunaTarea: 'Ninguna todavía.',
    cantidad: (n: number): string => `×${n}`,
    eliminar: 'Eliminar recurso',
    eliminarUsado: (tareas: number): string =>
      `${tareas} ${tareas === 1 ? 'tarea usa' : 'tareas usan'} este recurso: ${tareas === 1 ? 'quedará' : 'quedarán'} apuntando a nada.`,
    eliminarConfirmar: 'Eliminar igualmente',
    eliminarCancelar: 'Cancelar',
    eliminarBloqueado: (escenarios: string): string => `No se puede eliminar: lo usan los escenarios derivados ${escenarios}.`,
    descartarTurnos: (n: number): string =>
      `Fija conserva solo el turno 1; ${n === 1 ? 'se descarta el otro turno' : `se descartan los otros ${n} turnos`}.`,
    descartarConfirmar: 'Pasar a fija',
    descartarCancelar: 'Cancelar',
    carrilEntero: 'Asignar un carril entero',
    carrilEnteroAyuda: 'O haz clic en el nombre de un carril en el lienzo.',
    carrilTitulo: (carril: string, tareas: number): string =>
      `Carril «${carril}» · ${tareas} ${tareas === 1 ? 'tarea' : 'tareas'}`,
    carrilTituloAyuda: 'Asigna todas sus tareas a un mismo recurso.',
    carrilSinNombre: (n: number): string => `Carril sin nombre ${n}`,
    recurso: 'Recurso',
    asignar: 'Asignar',
    cerrarCarril: 'Cerrar',
    carrilHecho: (tareas: number, carril: string, recurso: string): string =>
      `${tareas} ${tareas === 1 ? 'tarea' : 'tareas'} de «${carril}» ${tareas === 1 ? 'usa' : 'usan'} ahora «${recurso}».`,
  },

  /* ------------------------------------------------------------------ *
   * Vista de resultados (`ResultsView.tsx`)
   * ------------------------------------------------------------------ */
  resultados: {
    rol: (names: string) => `Rol: ${names}`,
    /**
     * Nombres de columna que fija Bizagi (`docs/BIZAGI_PARITY.md`, RESULTS_FORMAT § 10, regla 4
     * de `BACKLOG.md`): se leen desde aquí, pero **no** se traducen — la CLI, los CSV y esta
     * vista tienen que llamar igual a la misma columna.
     */
    columnas: { id: 'Id', name: 'Name', type: 'Type', from: 'From', to: 'To', metric: 'Metric' },
    /** `columnLabel(...)` más la unidad del escenario entre paréntesis. */
    columnaConUnidad: (etiqueta: string, unidad: string): string => `${etiqueta} (${unidad})`,

    /** Rótulos de sección; `CompareView` los reutiliza para no inventar otros. */
    secciones: {
      elements: 'Elementos del proceso',
      flows: 'Flujos',
      process: 'Proceso',
      resources: 'Recursos',
    },

    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
    cabecera: (
      escenario: string,
      semilla: number,
      replicaciones: number,
      unidad: string,
      moneda: string | undefined,
    ): string =>
      `Escenario ${escenario} · semilla ${semilla} · replicaciones ${replicaciones} · unidad de tiempo ${unidad}${
        moneda === undefined ? '' : ` · moneda ${moneda}`
      }`,

    /** Title of the per-outcome table (`process.byEndEvent`, #316). */
    desenlaces: 'Desenlaces',

    cuellos: 'Cuellos de botella',
    sinCuellos: 'Sin espera por recurso detectada.',
    /** `espera` lleva su unidad, como en las tablas (`3000.56 min`, `50.01 h (3000.56 min)`). */
    cuelloDetalle: (espera: string, utilizacion: string): string =>
      ` — espera total ${espera}, utilización ${utilizacion}%`,

    avisos: 'Avisos',

    /** Nota al pie de la pestaña Proceso (#358). */
    notaCostoPorCaso:
      'El costo por caso es el costo medio de los casos que terminaron, no el costo total ' +
      'dividido entre las instancias completadas: el costo de los casos en curso forma parte ' +
      'del costo total y no de esta media.',
    /** Nota al pie de la pestaña Recursos (#358). */
    notaCostoRecursos:
      'El costo unitario cobra solo las horas en que el pool estuvo realmente ocupado. El costo ' +
      'de nómina del libro exportado cobra en cambio la disponibilidad: capacidad × costo por ' +
      'hora × las horas abiertas de la corrida, ocupada u ociosa.',
    /** Nota bajo los avisos cuando algún pool reportó `W-RECURSO-SATURADO` (#357). */
    notaSaturacion:
      'El aviso salta cuando la demanda atribuida dividida entre lo que atendió el pool llega a ' +
      '1,1, o su ocupación llega al 90 %, y además la cola crece o queda trabajo pendiente: ' +
      'ningún número decide solo. La demanda atribuida cuenta solo las instancias que esperaron ' +
      'con el pool lleno, así que el número que muestra el aviso —esa razón, o la ocupación ' +
      'cuando salta por esa puerta— es observado sobre el horizonte simulado, no la carga de ' +
      'toda la demanda externa.',
    /**
     * #356/#385: los resultados guardados antes de 1.0.0-beta.1 no traen `n` y se calcularon con
     * la definición anterior de la media entre replicaciones — las replicaciones sin observación
     * contaban como cero (docs/RESULTS_FORMAT.md § 8). Nunca se recalculan, así que se avisa una
     * vez, junto a los avisos, en vez de dejar leer en silencio una media que significa algo
     * distinto de una corrida hecha después de esa versión. `CompareView` reutiliza la misma frase.
     */
    notaReplicacionesLegado:
      'Calculado antes de 1.0.0-beta.1: las replicaciones sin observaciones contaban como cero ' +
      'en las medias.',
    /** Nota bajo los avisos cuando la corrida reporta `W-REPLICACIONES-SIN-OBSERVACIONES` (#356). */
    notaReplicacionesSinObservaciones:
      'Algunas replicaciones no observaron el sujeto que nombra el aviso; sus estadísticas usan ' +
      'solo las replicaciones que sí lo hicieron (ver n en el archivo de resultados).',
    /** #431: every arrival fell inside the warm-up (the web's notice, not an engine `W-*`). */
    todoEnCalentamiento:
      'Todas las llegadas cayeron en el calentamiento, así que no se midió nada: alarga la duración o acorta el calentamiento.',
  },

  /* ------------------------------------------------------------------ *
   * Tabla de resultados bajo el mapa de Resultados (antes el dock de Simular, #394; `DockSimular.tsx`)
   * ------------------------------------------------------------------ */
  dock: {
    corridaTerminada: (casos: string): string => `Corrida terminada: ${casos} casos completados.`,
    vacio: 'Simula el escenario para ver aquí sus resultados por tarea y su registro.',
    ocurrencias: (n: number): string => `${n} ocurrencias`,
    sinLog: 'Esta corrida no tiene log en memoria (se reabrió de un archivo): córrela otra vez para verlo.',
    logTruncado: (n: number): string => `La muestra del log se detuvo en ${n} filas: los eventos posteriores no están.`,
    logMostrando: (mostradas: number, total: number): string => `Se muestran las primeras ${mostradas} de ${total} filas.`,
    log: {
      caso: 'Caso',
      elemento: 'Elemento',
      recurso: 'Recurso',
      habilitada: (unidad: string): string => `Habilitada (${unidad})`,
      inicio: (unidad: string): string => `Inicio (${unidad})`,
      fin: (unidad: string): string => `Fin (${unidad})`,
      espera: (unidad: string): string => `Espera (${unidad})`,
      costo: 'Costo',
    },
    sinAvisos: 'No hay avisos de esta corrida ni de este escenario.',
  },

  /* ------------------------------------------------------------------ *
   * Vista de comparación (`CompareView.tsx`, `compareWarnings.ts`)
   * ------------------------------------------------------------------ */
  comparar: {
    cabecera: (unidad: string): string => `Unidad de tiempo ${unidad} (escenario base) · Utilización en %`,
    base: (nombre: string): string => `${nombre} (base)`,
    etiquetaBase: 'base',
    mostrarTodos: 'Mostrar todos los KPI',
    avisos: 'Avisos',
    significancia: 'Significancia',
    marcaSignificativa: 'Diferencia significativa (IC95 disjuntos)',
    /** El asterisco de la marca; símbolo, no texto. */
    asterisco: '*',
    sinSignificancia:
      'Sin intervalos de confianza en esta comparación: hacen falta al menos 2 réplicas en cada ' +
      'corrida, así que ningún marcador de significancia se muestra abajo.',
    /** #356/#385: razón real cuando `mixedReplicationDefinitions` y no la falta de réplicas. */
    sinSignificanciaMixtas:
      'No se muestra la significancia: las corridas comparadas usan estadísticas de replicación ' +
      'distintas (una se calculó antes de 1.0.0-beta.1).',
    leyenda:
      ' diferencia significativa (IC95 sin solapamiento). Las celdas resaltadas son las que ' +
      'cambiaron contra la base.',
    /** Cabecera de columna: el nombre y, entre paréntesis, los metadatos que existan. */
    columnaConMeta: (nombre: string, etiquetas: readonly string[]): string =>
      etiquetas.length === 0 ? nombre : `${nombre} (${etiquetas.join(' · ')})`,
    metaSemilla: (semilla: number): string => `semilla ${semilla}`,
    metaReplicas: (n: number): string => `${n} réplicas`,
    metaUnidad: (unidad: string): string => `unidad ${unidad}`,
    /** Celda sin valor en la base (misma ortografía que `lila compare`). */
    sinValor: '-',
    noComparable: 'no comparable',
    celdaConDelta: (valor: string, delta: string): string => `${valor} (${delta})`,
    /** Utilización: porcentaje, igual que en la CLI. */
    porCiento: (valor: string): string => `${valor}%`,

    /* Avisos derivados de los metadatos de las corridas (`compareWarnings.ts`, OP-05). */
    sinMoneda: 'sin moneda',
    avisoMonedas: (monedas: readonly string[]): string =>
      `Costos en monedas distintas (${monedas.join(' vs ')}): no se comparan sin conversión.`,
    avisoUnidades: (unidades: readonly string[]): string =>
      `Unidades de tiempo distintas entre corridas (${unidades.join(' vs ')}): cada valor se ` +
      'muestra con la unidad de su propia corrida.',
    avisoSignificancia:
      'Sin intervalos de confianza: hacen falta ≥ 2 réplicas para hablar de significancia.',
    /** #356/#385: una corrida de antes de 1.0.0-beta.1 (sin `n`) frente a una nueva (con `n`). */
    avisoReplicacionesMixtas:
      'Las corridas comparadas usan estadísticas de replicación distintas (una se calculó antes ' +
      'de 1.0.0-beta.1); no se muestran las marcas de significancia.',
    avisoSemillas: (semillas: readonly number[]): string =>
      `Semillas distintas entre corridas (${semillas.join(' vs ')}): las corridas no comparten ` +
      'la misma secuencia aleatoria.',
    avisoReplicas: (replicas: readonly number[]): string =>
      `Número de réplicas distinto entre corridas (${replicas.join(' vs ')}).`,
  },

  /* ------------------------------------------------------------------ *
   * Gráficas de Resultados y Comparar (#460, `GraficasSvg.tsx`)
   * ------------------------------------------------------------------ */
  graficas: {
    valor: (etiqueta: string, texto: string): string => `${etiqueta}: ${texto}`,
    sinDatos: 'No hay datos que graficar.',
    utilizacion: 'Utilización por recurso (%)',
    instancias: 'Instancias iniciadas por tarea',
    percentiles: (unidad: string): string => `Percentiles de tiempo de ciclo y de espera (${unidad})`,
    ciclo: 'Tiempo de ciclo',
    espera: 'Tiempo de espera',
    sinCompletados: 'Ningún caso terminó, así que el tiempo de ciclo y el de espera no tienen valor que graficar.',
    histograma: (unidad: string): string => `Tiempo de ciclo por caso (${unidad})`,
    histogramaSub: (casos: number, replicas: number): string =>
      replicas > 1
        ? `${casos} casos terminados de la réplica 1 de ${replicas}`
        : `${casos} casos terminados`,
    histogramaSinLog: 'El histograma del tiempo de ciclo necesita los tiempos por caso de esta corrida, que solo viven en memoria: vuelve a correr el escenario para verlos.',
    sinVentana: 'Todas las llegadas cayeron dentro del calentamiento, así que no se midió nada que graficar.',
    error: 'Esta gráfica no se pudo dibujar. La tabla tiene los valores.',
    histogramaSinCasos: 'Ningún caso de la réplica 1 terminó: no hay tiempo de ciclo que repartir.',
    clase: (desde: string, hasta: string): string => `${desde} a ${hasta}`,
    casos: (n: number): string => (n === 1 ? '1 caso' : `${n} casos`),
    ejeCasos: 'Casos',
    verDatos: 'Datos del histograma',
    columnaClase: (unidad: string): string => `Tiempo de ciclo (${unidad})`,
    columnaCasos: 'Casos',
    comparar: 'Gráficas',
    compararCiclo: (unidad: string): string => `Tiempo de ciclo promedio por escenario (${unidad})`,
    compararCosto: 'Costo por caso por escenario',
    compararUtilizacion: 'Utilización por recurso y escenario (%)',
    compararCostoNoComparable: 'El costo por caso no se grafica: los escenarios usan monedas distintas.',
    compararDemasiados: (n: number): string => `Solo se grafican los primeros 8 de los ${n} escenarios visibles; las tablas los muestran todos.`,
  },

  /* ------------------------------------------------------------------ *
   * Lienzo: bpmn-js, overlay de cuellos y marcadores de validación
   * (`Modeler.tsx`, `BottleneckOverlay.ts`, `ValidationMarkers.ts`)
   * ------------------------------------------------------------------ */
  lienzo: {
    minimapa: 'Minimapa',
    plegarMinimapa: 'Plegar minimapa',
    desplegarMinimapa: 'Desplegar minimapa',
    errorSinBpmn: 'El modelador todavía no tiene un BPMN abierto.',
    errorIdsReservados: (ids: string) => `El diagrama no puede mostrar elementos con estos ids: ${ids}. Cámbialos en la herramienta que escribió el archivo, o con la CLI: lila process export-bpmn, cambia el id, lila process import.`,
    noDibujados: (ids: string) => `No se dibuja en el lienzo, y guardar puede quitarlo: ${ids}`,
    moverCarrilArriba: 'Mover carril arriba',
    moverCarrilAbajo: 'Mover carril abajo',

    /** Etiqueta flotante del overlay de cuellos (#226): corta arriba, completa en el `title`. */
    cuelloEtiqueta: (espera: string, utilizacion: number): string => `${espera} · ${utilizacion}%`,
    /** `espera` lleva su unidad, como en las tablas. */
    cuelloTitulo: (espera: string, utilizacion: string): string =>
      `espera media ${espera} · utilización ${utilizacion}%`,
    /** Abreviatura de la unidad en la etiqueta; el `title` usa el código del escenario. */
    unidadesCortas: { day: 'd', h: 'h', min: 'min', s: 's' },

    /** Marcador de validación: el disco y su tooltip nativo. */
    marcadorSimbolo: '!',
    marcadorAcciones: (renombrar: string, panel: string): string => `${renombrar} renombrar · ${panel} propiedades`,
    marcadorTitulo: (mensajes: readonly string[], acciones: string): string =>
      `${mensajes.join('\n')}\n${acciones}`,
  },

  /* ------------------------------------------------------------------ *
   * Controles de carriles (#596): el «+» y el asa ⠿ del lienzo (`controlesCarriles.ts`) y la
   * lista de carriles y el tamaño de un carril en el panel de propiedades (`PropertiesPanel.tsx`)
   * ------------------------------------------------------------------ */
  carriles: {
    sinNombre: (n: number): string => `Carril sin nombre ${n}`,
    anadirAqui: 'Añadir un carril aquí',
    anadirEn: (posicion: number, pool: string): string => `Añadir un carril en la posición ${posicion} de «${pool}»`,
    asaTitulo: 'Arrastra para reordenar · Alt+↑/↓',
    asa: (carril: string): string => `Carril «${carril}». Arrástralo, o pulsa Alt+↑/↓, para moverlo`,
    titulo: 'Carriles',
    pista: 'Alt+↑/↓ en el lienzo',
    lista: (pool: string): string => `Carriles de «${pool}»`,
    nombreDe: (n: number): string => `Nombre del carril ${n}`,
    resumen: (elementos: number, medida: string, valor: number): string =>
      `${elementos} ${elementos === 1 ? 'elemento' : 'elementos'} · ${medida.toLowerCase()} ${valor}`,
    subir: (carril: string): string => `Subir «${carril}»`,
    bajar: (carril: string): string => `Bajar «${carril}»`,
    aLaIzquierda: (carril: string): string => `Mover «${carril}» a la izquierda`,
    aLaDerecha: (carril: string): string => `Mover «${carril}» a la derecha`,
    borrar: (carril: string): string => `Eliminar «${carril}»`,
    anadirAlFinal: '+ Añadir carril al final',
    ayuda: 'No hace falta seleccionar el pool: el «+» de su borde añade un carril justo ahí. Arrastra las asas de un carril seleccionado para cambiar su tamaño.',
    confirmarTitulo: 'Eliminar carril',
    confirmarTexto: (carril: string, elementos: number): string =>
      `«${carril}» tiene ${elementos} ${elementos === 1 ? 'elemento' : 'elementos'}. Al eliminar el carril ${elementos === 1 ? 'se queda' : 'se quedan'} en el pool, en el carril que ocupe su sitio.`,
    confirmarBorrar: 'Eliminar carril',
    alto: 'Alto',
    ancho: 'Ancho',
    medidaProblemas: {
      vacio: 'Escribe un tamaño.',
      numero: 'El tamaño tiene que ser un número, por ejemplo 120.',
      minimo: (minimo: number): string => `El tamaño tiene que ser al menos ${minimo}: con menos, algún elemento queda fuera del carril.`,
      minimoVacio: (minimo: number): string => `El tamaño tiene que ser al menos ${minimo}.`,
      maximo: (maximo: number): string => `El tamaño tiene que ser como mucho ${maximo}.`,
    },
  },

  /* Carril → rol (#734, `LaneRole.tsx`): un rol del catálogo, Responsable de las actividades de un carril. */
  carrilRol: {
    titulo: 'Asignar un rol a las actividades de este carril',
    campo: 'Rol para las actividades de este carril',
    elegir: 'Elige un rol para ver qué actividades lo recibirán.',
    anuncio: (n: number, rol: string): string =>
      `${n} ${n === 1 ? 'actividad tendrá' : 'actividades tendrán'} a «${rol}» como Responsable (R).`,
    omitidasTitulo: 'Ya tienen Responsable y se quedan como están:',
    omitida: (actividad: string, roles: string): string => `${actividad} — ${roles}`,
    sinRol: 'sin rol',
    boton: 'Hacer Responsable (R)',
    resultado: (asignadas: number, omitidas: number): string =>
      `${asignadas} ${asignadas === 1 ? 'asignada' : 'asignadas'}, ${omitidas} ${omitidas === 1 ? 'omitida' : 'omitidas'} (ya tenían Responsable).`,
  },

  /* ------------------------------------------------------------------ *
   * Paso Rutas y campos de porcentaje del lienzo (Lote M, C4: `PasoRutas.tsx`,
   * `etiquetasPorcentaje.ts`, el bloque de compuerta del panel de propiedades)
   * ------------------------------------------------------------------ */
  rutas: {
    cajaTitulo: (flujo: string, destino: string): string => `${flujo} → ${destino}`,
    campoLienzo: (flujo: string, compuerta: string): string => `Porcentaje del flujo «${flujo}» de «${compuerta}»`,
    porciento: (n: number): string => `${n} %`,
    resto: (n: number): string => `resto ${n} %`,
    listaTitulo: 'Compuertas',
    listaVacia: 'Este proceso no tiene ninguna compuerta que reparta casos entre dos o más salidas. Añade una compuerta exclusiva o inclusiva en Modelar para darle porcentajes.',
    listaAyuda: 'Los porcentajes también se editan sobre el lienzo, en la etiqueta de cada flujo.',
    volver: '← Compuertas',
    flujosSalientes: 'Flujos salientes',
    tipoXor: 'Exclusiva: cada caso toma una sola salida',
    tipoOr: 'Inclusiva: cada salida se toma por su cuenta',
    barraAria: (reparto: string, suma: number): string => `Reparto: ${reparto}. Suma ${suma} %`,
    porcentajeDe: (flujo: string): string => `Porcentaje de «${flujo}»`,
    haciaDestino: (destino: string): string => `→ ${destino}`,
    porDefecto: 'Flujo por defecto: se lleva el resto',
    suma100: 'Suma 100 %',
    listo: 'Listo para simular.',
    sumaMal: (suma: number, diferencia: number): string =>
      `Suma ${suma} %: ${diferencia > 0 ? `faltan ${diferencia} puntos` : `sobran ${-diferencia} puntos`}`,
    sumaMalCuerpo: 'La simulación ajustará el reparto a 100 % y lo avisará.',
    sumaCero: 'Todas las salidas están en 0 %: ningún caso puede salir de esta compuerta.',
    arreglo: (flujo: string, porcentaje: number): string => `Poner «${flujo}» en ${porcentaje} %`,
    repartirIgual: 'Repartir a partes iguales',
    notaTeclas: '↑/↓ suma o resta 5 %. En una compuerta inclusiva cada salida tiene su propia probabilidad y no hace falta que sumen 100 %.',
    union: 'Compuerta de unión: junta caminos y no reparte casos. No necesita parámetros.',
    sumaPildora: (suma: number): string => `${suma} %`,
    propiedadesTitulo: 'Reparto de rutas',
    invalido: 'Escribe un número de 0 a 100.',
    editarReparto: 'Editar el reparto de rutas',
  },

  /* ------------------------------------------------------------------ *
   * Modo «Validar rutas» (`TokenSim.tsx`, LILA-065 y LILA-205 / #264)
   * ------------------------------------------------------------------ */
  tokenSim: {
    aviso:
      'Animación de tokens de bpmn-js: no es simulación de eventos discretos; no usa el ' +
      'escenario ni produce resultados.',
    /**
     * `bpmn-js-token-simulation@0.40.0` escribe su UI con cadenas literales en el HTML: no pasa
     * por el servicio `translate` de bpmn-js, así que traducirla es sustituir los textos en el
     * DOM del lienzo (`traducirSimulacion` en `TokenSim.tsx`). Este mapa es el inventario
     * completo de lo que el módulo llega a enseñar: rótulos, `title` de la paleta y del context
     * pad, y los avisos. Clave = cadena exacta del módulo, valor = su español.
     */
    traducciones: {
      'Token Simulation': 'Simulación de tokens',
      'Toggle Simulation Log': 'Registro de la simulación',
      'Simulation Log': 'Registro de la simulación',
      'No Entries': 'Sin entradas',
      'Play Simulation': 'Reproducir simulación',
      'Pause Simulation': 'Pausar simulación',
      'Play/Pause Simulation': 'Reproducir o pausar la simulación',
      'Reset Simulation': 'Reiniciar simulación',
      'Trigger Event': 'Disparar evento',
      'Set Sequence Flow': 'Elegir el flujo de salida',
      'Add pause point': 'Añadir punto de pausa',
      'Remove pause point': 'Quitar punto de pausa',
      'Found unsupported elements': 'Hay elementos que la animación no admite',
      'Not supported': 'No admitido',
      Finished: 'Terminada',
      Close: 'Cerrar',
      // Entradas que `Log.js` compone al vuelo: son la primera y la última de cada corrida, y
      // sin ellas el registro abre en inglés (QA de #271). Un subproceso **con nombre** compone
      // `<nombre> finished`, y ese se queda como está: la clave sería el nombre del modelo.
      'Process started': 'Proceso iniciado',
      'Process finished': 'Proceso terminado',
      'Process canceled': 'Proceso cancelado',
      'SubProcess started': 'Subproceso iniciado',
      'SubProcess finished': 'Subproceso terminado',
      'SubProcess canceled': 'Subproceso cancelado',
      Slow: 'Lenta',
      Normal: 'Normal',
      Fast: 'Rápida',
      'Start Event': 'Evento de inicio',
      'Intermediate Event': 'Evento intermedio',
      'Boundary Event': 'Evento de borde',
      'End Event': 'Evento de fin',
      'Exclusive Gateway': 'Compuerta exclusiva',
      'Parallel Gateway': 'Compuerta paralela',
      'Inclusive Gateway': 'Compuerta inclusiva',
      'User Task': 'Tarea de usuario',
      'Manual Task': 'Tarea manual',
      'Service Task': 'Tarea de servicio',
      'Script Task': 'Tarea de script',
      'Send Task': 'Tarea de envío',
      'Receive Task': 'Tarea de recepción',
      'Business Rule Task': 'Tarea de regla de negocio',
      'Call Activity': 'Actividad de llamada',
      Task: 'Tarea',
    } as Record<string, string>,
    /** `title="Set animation speed = Slow"`: el prefijo se traduce y la velocidad se busca arriba. */
    prefijoVelocidad: 'Set animation speed = ',
    velocidad: (nombre: string): string => `Velocidad de la animación: ${nombre}`,
    /** `title="Focus process instance <id>"`. */
    prefijoInstancia: 'Focus process instance ',
    instancia: (id: string): string => `Ir a la instancia ${id}`,
  },

  /* ------------------------------------------------------------------ *
   * Proyecto, almacenes y frontera de simulación
   * (`project.ts`, `store/*.ts`, `simulationGate.ts`, `simulationClient.ts`, `modelerXml.ts`)
   * ------------------------------------------------------------------ */
  proyecto: {
    /** Nombres del diagrama que crea «Nuevo» (se ven en el lienzo). */
    procesoNuevo: 'Mi proceso',
    inicio: 'Inicio',
    actividad: 'Actividad',
    fin: 'Fin',
    /** Nombres de los dos escenarios por defecto de un proyecto nuevo. */
    escenarioAsIs: 'AS-IS',
    escenarioToBe: 'TO-BE',

    errorDocumento: 'Documento de proyecto inválido o versión no soportada.',
    errorDiagnostico: 'Diagnóstico de proyecto inválido.',
    errorCorrida: 'Corrida guardada inválida.',
    errorEntradasCorrida: 'Las entradas de la corrida guardada son inválidas.',

    errorZip: 'Este archivo no es un .lila legible (no se pudo descomprimir).',
    errorArchivoDanado: 'El archivo .lila está dañado: sus índices no coinciden con su contenido. No se modificó.',
    errorSumaArchivo: (entry: string) => `El archivo .lila está dañado: ${entry} no coincide con su suma de verificación. No se modificó. Abre una copia de seguridad o de recuperación, o pide el archivo de nuevo. Para rescatar lo demás: descomprime una copia, quita de la carpeta ese archivo y cualquier otro que unzip marque como dañado, y abre la carpeta como proyecto en la app de escritorio (si no se abre, prueba cada carpeta dentro de "processes").`,
    errorSinManifiesto: 'Al archivo le falta "lila-project.json": no es un proyecto .lila.',
    errorManifiesto: 'El "lila-project.json" del archivo es inválido o de una versión no soportada.',
    errorSinModelo: 'Al archivo le falta "model.bpmn": no es un proyecto .lila.',
    errorEntrada: 'El archivo .lila tiene una entrada con una ruta que no es válida dentro de un proyecto.',
    /** RM-04 § 10.1 (#933): se rechaza antes de descomprimirlo. El archivo está intacto. */
    errorLimiteDescomprimido:
      'Este archivo .lila dice que descomprimido ocuparía 2 GiB o más, más de lo que Lila abre. No se modificó y no está dañado: descomprímelo con cualquier herramienta ZIP y abre la carpeta como proyecto en la app de escritorio, que no tiene ese límite.',
    /** RM-04 § 10.1 y § 9.1: un archivo más allá de los límites del ZIP, y dos nombres que una carpeta fundiría. */
    errorLimiteArchivo:
      'Este proyecto sería demasiado grande para un archivo .lila (2 GiB y 65 535 entradas como máximo); no se escribió nada. Guardarlo como carpeta no tiene ese límite.',
    errorLimiteMapa: 'Un mapa de este proyecto pasaría de 2 MiB, lo máximo que admite un archivo de mapa; no se escribió nada. Quita nodos o texto del mapa y vuelve a guardar.',
    errorNombreDuplicado:
      'La copia a la carpeta no se escribió: dos entradas serían el mismo archivo en muchos sistemas (solo difieren en mayúsculas o en la forma Unicode). Cambia el nombre de una o quítala en el origen y vuelve a guardar.',
  },

  /** Los procesos de un repositorio (ADR-029, #498): las pestañas del lienzo y sus diálogos. */
  procesos: {
    nuevo: 'Nuevo proceso',
    tituloNuevo: 'Nuevo proceso en este proyecto',
    tituloRenombrar: 'Renombrar proceso',
    nombre: 'Nombre del proceso',
    /** Nombre propuesto para el proceso que crea el «+»: «Proceso 2», «Proceso 3»… */
    nombrePorDefecto: (n: number): string => `Proceso ${n}`,
    crear: 'Crear',
    renombrar: 'Renombrar',
    renombrarProceso: (nombre: string): string => `Renombrar el proceso ${nombre}`,
    borrar: 'Borrar',
    borrarProceso: (nombre: string): string => `Borrar el proceso ${nombre}`,
    tituloBorrar: 'Borrar proceso',
    confirmarBorrar: (nombre: string): string =>
      `¿Borrar «${nombre}» con sus escenarios y corridas? Los demás procesos del proyecto se quedan.`,
    confirmarBorrarEnMapas: 'Estos nodos de mapa lo muestran. Se quedan en sus mapas como marcadores, con el nombre que muestran ahora, sin apuntar a nada:',
    soloUno: 'El proyecto ahora tiene un solo proceso, que aquí no se puede renombrar ni borrar. No se cambió nada.',
    confirmarBorrarEnRoles: (n: number, roles: string): string =>
      `${n === 1 ? '1 rol pierde su vínculo' : `${n} roles pierden su vínculo`} con los pools de recursos de este proceso: ${roles}`,
    /** #970: after the roles when the process has KPI measurements (RM-05 § 10.4). */
    confirmarBorrarMediciones: (n: number): string =>
      `${n === 1 ? 'Se conserva 1 medición de KPI de este proceso' : `Se conservan ${n} mediciones de KPI de este proceso`}. Para eliminar${n === 1 ? 'la' : 'las'}, abre el KPI desde «KPIs» en el menú Archivo.`,
    /** Miga de pan de vuelta desde un proceso llamado (#461). */
    volverA: (nombre: string): string => `Volver a ${nombre}`,
    /** Doble clic en una actividad de llamada cuyo `calledElement` no es un proceso de aquí (#461). */
    llamadaSinResolver: (destino: string): string =>
      `La actividad de llamada llama a «${destino}», que no es un proceso de este proyecto.`,
    llamadaSinDestino: 'Esta actividad de llamada no indica a qué proceso llama.',
    llamadaMismoProceso: 'Esta actividad de llamada llama al mismo proceso en el que está.',
  },

  almacen: {
    adjuntoSinMarca: 'La copia se guardó, pero no está marcada como descargada: el sistema no te avisará al abrirla.',
    tipoLila: 'Proyecto de Lila Modeler',
    tipoLilaJson: 'Proyecto de Lila Modeler (JSON)',
    errorCambioExternoWeb: (nombre: string): string =>
      `${nombre} cambió fuera de esta ventana desde que se leyó o guardó aquí por última vez, así que no se guardó nada. ` +
      'Ábrelo de nuevo para tener la otra versión, o usa Guardar como para conservar la tuya en otro archivo.',
    errorSinBridge: 'DesktopStore requiere `window.lila`: ¿se está instanciando fuera de Electron?',
    errorProyectoDistinto:
      'E-PROYECTO-DISTINTO: el documento a guardar no es el proyecto activo; usa "Guardar como" ' +
      'para escribirlo en una carpeta nueva.',
    /** «Guardar como» de un diagrama suelto sobre la carpeta que ya es su proyecto (LILA-208). */
    errorMismaCarpeta:
      'Esta carpeta ya tiene su model.bpmn; para convertir el diagrama suelto en proyecto elige otra carpeta.',
    /** #539: falló releer el proyecto abierto tras un cambio externo; `codigo` es el código del disco. */
    errorRecarga: (ruta: string, codigo: string): string =>
      `${codigo}: ${ruta} cambió fuera de Lila pero no se pudo volver a leer; lo que hay en pantalla no cambió.`,
    /** `E-ARCHIVO-OCUPADO` del disco (#466): otro programa tiene el bloqueo del `.lila`. */
    errorArchivoOcupado: (ruta: string): string =>
      `E-ARCHIVO-OCUPADO: otro programa está guardando ${ruta} ahora mismo, así que no se guardó nada. ` +
      'Vuelve a intentarlo en un momento.',
    /** `E-SOLO-LECTURA` del disco (#1042): el `.lila` no tiene permiso de escritura. */
    errorSoloLectura: (ruta: string): string =>
      `E-SOLO-LECTURA: ${ruta} es de solo lectura, así que no se guardó nada. Permite escribir en él, o usa «Guardar como» para dejar lo tuyo en otro archivo.`,
    /** `E-ENLACE-ROTO` del disco (#1042): el `.lila` es un enlace que no lleva a ningún archivo. */
    errorEnlaceRoto: (ruta: string): string =>
      `E-ENLACE-ROTO: ${ruta} es un enlace que no lleva a ningún archivo, así que no se guardó nada. Usa «Guardar como» para dejar lo tuyo en otro archivo.`,
    /** `E-GUARDADO-CORTADO` del disco (#1031): el guardado perdió su bloqueo a la mitad. */
    errorGuardadoCortado: (ruta: string): string =>
      `E-GUARDADO-CORTADO: otro programa tomó el relevo en ${ruta} mientras este guardado estaba detenido, así que se cortó a la mitad y puede haber archivos nuevos y anteriores. ` +
      'Cada archivo reemplazado tiene al lado su copia anterior (*.prev-*). Vuelve a abrirlo y revisa, o usa «Guardar como» para escribir la tuya entera en otro sitio.',
    /** `E-CAMBIO-EXTERNO` del disco (#539): `nombre` cambió fuera de Lila desde la última lectura. */
    errorCambioExterno: (nombre: string): string =>
      `E-CAMBIO-EXTERNO: ${nombre} se añadió, cambió o quitó fuera de Lila desde que Lila leyó o guardó el proyecto por última vez, así que no se guardó nada. ` +
      'Usa «Guardar como» para conservar la tuya en otro archivo. Si la otra versión sigue ahí, vuelve a abrirlo para traerla.',
    /** `E-CARPETA-OCUPADA` del disco (#517): `ruta` tiene archivos de otro proyecto. */
    errorCarpetaOcupada: (ruta: string): string =>
      `E-CARPETA-OCUPADA: ${ruta} tiene archivos de otro proyecto o proceso, y guardar los ` +
      `sobrescribiría. Elige otro destino o mueve ${ruta} a otro sitio.`,
  },

  simulacion: {
    cancelada: 'La simulación se canceló.',
    errorEscenarioDesconocido: (ruta: string): string => `Escenario desconocido: ${ruta}`,
    errorFaltaModelORun: 'Falta model o run en el escenario resuelto.',
    errorModeloDistinto: (delEscenario: string, activo: string): string =>
      `El escenario apunta a ${delEscenario}, pero el modelo activo es ${activo}.`,
    errorExportacionBloqueada: (detalle: string): string =>
      `Exportación bloqueada por contenido perdido:\n${detalle}`,
  },

  /* ------------------------------------------------------------------ *
   * Animación del event log sobre el diagrama (#331)
   * ------------------------------------------------------------------ */
  animacion: {
    titulo: 'Animación',
    reproducirDesdeResultados: 'Reproducir',
    reproducir: 'Reproducir',
    pausar: 'Pausar',
    reiniciar: 'Reiniciar',
    velocidad: 'Velocidad',
    velocidades: {
      '1': '1x',
      '10': '10x',
      '60': '60x',
      '600': '600x',
      instantanea: 'Instantánea',
    },
    contador: (iniciados: number, completados: number, cola: number): string =>
      `${iniciados}/${completados}${cola > 0 ? ` (${cola})` : ''}`,
    contadorTitulo: (iniciados: number, completados: number, cola: number, activos: number): string =>
      `Iniciados ${iniciados} · completados ${completados} · en cola ${cola} · en curso ${activos}`,
    reloj: (fecha: string): string => `Tiempo simulado ${fecha}`,
    relojSinFecha: (dia: number, hora: string): string => `Día ${dia}, ${hora} de corrida`,
    recursos: 'Pools',
    columnaRecurso: 'Pool',
    columnaOcupados: 'Ocupados',
    columnaCapacidad: 'Capacidad',
    replicacion: (total: number): string =>
      `Replicación 1 de ${total}: los conteos del diagrama son solo de esta replicación.`,
    truncado: (filas: number): string =>
      `Solo se guardaron las primeras ${filas} filas del log, así que a la animación le falta el final de la replicación.`,
    sinCorrida: 'Simula el escenario elegido para poder animarlo.',
    sinLog: 'Esta corrida no tiene event log en memoria (viene de un archivo guardado): vuelve a simular para animarla.',
    fin: 'Fin de la replicación.',
    progreso: (porcentaje: number): string => `${porcentaje}% de la replicación`,
  },

  /* ------------------------------------------------------------------ *
   * Lote M, C1: el panel guiado de Simular — pasos numerados, «▶ Simular», el aviso del paso,
   * la cabecera de la selección y las etiquetas del paso en el lienzo (`etiquetasPaso.ts`).
   * ------------------------------------------------------------------ */
  pasosSim: {
    simular: 'Simular',
    insignia: (n: number): string => `${n} ${n === 1 ? 'problema' : 'problemas'} por resolver`,
    noSePuede: (n: number): string =>
      `No se puede simular: ${n} ${n === 1 ? 'problema' : 'problemas'} por resolver. Te llevo al primero.`,
    pasoDe: (n: number, total: number, escenario: string): string => `Paso ${n} de ${total} · ${escenario}`,
    titulos: {
      arrivals: 'Cuándo entran los casos',
      times: 'Cuánto dura cada tarea',
      routes: 'Qué parte sigue cada camino',
      resources: 'Quién hace cada tarea',
      calendars: 'Cuándo trabaja cada recurso',
      run: 'Horizonte y réplicas',
    } as Record<string, string>,
    tabTitulo: (titulo: string, tecla: string): string => `${titulo} (${tecla})`,
    sinProblemas: 'sin problemas',
    bannerUno: 'Un problema en este paso',
    bannerVarios: (n: number): string => `${n} problemas en este paso`,
    sinPaso: 'Problemas fuera de los pasos',
    ir: 'Ir',
    soloEstePaso: (tipo: string): string => `${tipo} · solo lo de este paso`,
    verTodo: 'Ver todo',
    verTodoTitulo: 'Quitar la selección (Esc)',
    nada: (tipo: string, paso: string): string => `${tipo} sin parámetros en ${paso}.`,
    consejos: {
      task: 'Una tarea se configura en Tiempos, Recursos y Calendarios.',
      start: 'El evento de inicio se configura en Llegadas.',
      gateway: 'Sus porcentajes se editan en Rutas.',
      flow: 'Un flujo se edita en Rutas, desde su compuerta.',
      errorBoundary: 'Un evento de error adjunto se configura en Rutas: cuántas veces su actividad termina en ese error.',
      end: 'Los eventos de fin no tienen parámetros: solo cuentan los casos que terminan.',
      otro: 'Aquí no hay nada que configurar.',
    } as Record<string, string>,
    irA: (paso: string): string => `Ir a ${paso}`,
    anterior: (paso: string): string => `← ${paso}`,
    siguiente: (paso: string): string => `${paso} →`,
    inicioDe: (nombre: string): string => `Evento de inicio · ${nombre}`,
    patron: 'Patrón de llegada',
    limites: 'Límites',
    tasaHora: (porHora: string): string => `≈ ${porHora} por hora · las 24 h`,
    tasaSemana: (porHora: string, porSemana: string, calendario: string): string =>
      `≈ ${porHora} por hora · ≈ ${porSemana} por semana dentro de «${calendario}»`,
    tasaSinMedia: 'Indica una media mayor que 0 para ver la tasa de llegada.',
    soloDentro: 'Solo llegan dentro de',
    siempre: 'Siempre (24/7)',
    limitesAyuda: 'Deja el máximo vacío para que lleguen casos durante todo el horizonte.',
    duracionMedia: 'Duración media',
    sinDuracion: 'Sin duración',
    faltaDuracion: 'Falta la duración: sin ella esta tarea no tarda nada.',
    horizonte: 'Horizonte',
    replicas: 'Réplicas',
    avanzado: 'Avanzado',
    calentamientoAyuda: 'Los casos del calentamiento no cuentan: así el proceso se mide ya en marcha.',
    replicasAyuda: '30 réplicas suelen bastar. Con la misma semilla, el mismo escenario da siempre el mismo resultado.',
    confianza: 'Los resultados dan un intervalo de confianza del 95 %.',
    etiquetas: {
      sinDuracion: 'Sin duración',
      sinRecurso: 'Sin recurso',
      siempre: '24 h',
      cada: (tiempo: string): string => `cada ${tiempo}`,
    },
    entradas: (n: number): string => `Entradas de este escenario (${n})`,
    masAcciones: 'Más',
  },

  /* ------------------------------------------------------------------ *
   * Mapa de atajos (`atajos.ts`, #413): un rótulo por id de entrada y un título por grupo.
   * ------------------------------------------------------------------ */
  atajos: {
    grupos: {
      archivo: 'Archivo',
      buscar: 'Buscar',
      modos: 'Modos',
      simulacion: 'Simulación',
      lienzo: 'Lienzo',
      paneles: 'Paneles',
    },
    nuevo: 'Nuevo proyecto',
    abrir: 'Abrir proyecto',
    guardar: 'Guardar proyecto',
    guardarComo: 'Guardar como',
    imprimir: 'Imprimir el diagrama',
    ajustes: 'Ajustes',
    paleta: 'Paleta de comandos',
    'modo:modelar': 'Modelar',
    'modo:simular': 'Simular',
    'modo:resultados': 'Resultados',
    ejecutar: 'Ejecutar la simulación',
    cancelar: 'Cancelar la corrida',
    'paso:arrivals': 'Paso 1: Llegadas',
    'paso:times': 'Paso 2: Tiempos',
    'paso:routes': 'Paso 3: Rutas',
    'paso:resources': 'Paso 4: Recursos',
    'paso:calendars': 'Paso 5: Calendarios',
    'paso:run': 'Paso 6: Ejecución',
    reproducir: 'Reproducir o pausar los tokens (Resultados)',
    zoomMas: 'Acercar',
    zoomMenos: 'Alejar',
    ajustarVista: 'Ajustar el diagrama',
    renombrar: 'Renombrar el elemento seleccionado',
    deshacer: 'Deshacer',
    rehacer: 'Rehacer',
    borrar: 'Borrar la selección',
    seleccionarTodo: 'Seleccionar todo',
    copiar: 'Copiar',
    pegar: 'Pegar',
    lazo: 'Herramienta lazo',
    mano: 'Herramienta mano',
    conectar: 'Herramienta conectar',
    editarEtiqueta: 'Editar la etiqueta',
    reemplazar: 'Reemplazar el elemento',
    alinearIzquierda: 'Alinear a la izquierda',
    alinearCentro: 'Centrar en horizontal',
    alinearDerecha: 'Alinear a la derecha',
    alinearArriba: 'Alinear arriba',
    alinearMedio: 'Centrar en vertical',
    alinearAbajo: 'Alinear abajo',
    distribuirHorizontal: 'Distribuir en horizontal',
    distribuirVertical: 'Distribuir en vertical',
    izquierda: 'Mostrar u ocultar la columna izquierda',
    derecha: 'Mostrar u ocultar el panel derecho',
    diagramas: 'Mostrar u ocultar las pestañas de diagramas',
    estado: 'Mostrar u ocultar la barra de estado',
    irModos: 'Llevar el foco a los modos',
    irPanel: 'Llevar el foco al panel derecho',
    dock: 'Mostrar u ocultar la tabla de resultados',
  },

  /* ------------------------------------------------------------------ *
   * Atributos extendidos (#509)
   * ------------------------------------------------------------------ */
  atributos: {
    titulo: 'Atributos extendidos',
    deProceso: 'Atributos del proceso',
    definir: 'Definir atributos…',
    ninguno: (tipo: string): string => `Todavía no hay atributos definidos para ${tipo}.`,
    categorias: {
      task: 'tareas',
      gateway: 'compuertas',
      event: 'eventos',
      subProcess: 'subprocesos',
      lane: 'pools y carriles',
      process: 'el proceso',
    },
    tipos: { text: 'Texto', number: 'Número', list: 'Lista', date: 'Fecha' },
    sinValor: '—',
    porDefecto: (valor: string): string => `Por defecto: ${valor}`,
    noEsOpcion: (valor: string): string => `${valor} (no es una opción)`,
    problemas: {
      number: 'No es un número. Usa cifras, con punto para los decimales (por ejemplo 4.5).',
      date: 'No es una fecha. Usa año-mes-día (por ejemplo 2026-09-28).',
      option: 'No es una de las opciones de la lista.',
    },
    huerfano: (ref: string): string => `${ref} (sin definición)`,
    quitarHuerfano: (ref: string): string => `Quitar el valor de ${ref}`,
    dialogo: 'Definir atributos extendidos',
    paraTipo: 'Tipo de elemento',
    nombre: (n: number): string => `Nombre ${n}`,
    tipo: (n: number): string => `Tipo ${n}`,
    opciones: (n: number): string => `Opciones ${n}`,
    valorPorDefecto: (n: number): string => `Por defecto ${n}`,
    quitar: (n: number): string => `Quitar el atributo ${n}`,
    anadir: 'Añadir atributo',
    guardar: 'Guardar',
    cancelar: 'Cancelar',
    volver: 'Volver',
    aplicar: 'Aplicar',
    errores: {
      nombre: 'Cada atributo necesita un nombre.',
      repetido: (nombre: string): string => `Hay dos atributos que se llaman ${nombre}.`,
      opciones: (nombre: string): string => `La lista ${nombre} necesita al menos una opción.`,
      porDefecto: (nombre: string): string => `El valor por defecto de ${nombre} no encaja con su tipo.`,
    },
    /** #1045: the diagram changed, or went, behind the dialog. */
    cambioLista: 'El proyecto cambió mientras esto estaba abierto. Esta es la lista de ahora, con tus cambios: revísala y guarda otra vez.',
    cerradoSolo: '«Definir atributos extendidos» se cerró porque el proyecto cambió por detrás. No se cambió nada.',
    confirmarTitulo: 'Valores existentes',
    confirmarTexto: 'Estos cambios afectan a atributos que ya tienen valores en algunos elementos. Elige qué hacer con ellos.',
    renombrado: (antes: string, ahora: string): string => `${antes} pasa a llamarse ${ahora}.`,
    cambiaTipo: (antes: string, ahora: string): string => `Su tipo cambia de ${antes} a ${ahora}.`,
    opcionesQuitadas: (opciones: string): string => `Opciones quitadas: ${opciones}.`,
    conValores: (n: number, invalidos: number): string =>
      `${n} ${n === 1 ? 'elemento tiene' : 'elementos tienen'} valor` +
      (invalidos === 0 ? ', y todos siguen encajando.' : `; ${invalidos} ya no ${invalidos === 1 ? 'encaja' : 'encajan'}.`),
    limpiar: (n: number): string => `Vaciar ${n === 1 ? 'el valor que ya no encaja' : `los ${n} valores que ya no encajan`}`,
    repetidas: (n: number): string =>
      `Se ignora${n === 1 ? ' 1 definición repetida' : `n ${n} definiciones repetidas`} (el mismo atributo dos veces, por ejemplo tras pegar un pool). Guardar las definiciones deja una de cada.`,
    varios: (n: number): string => `Este elemento tiene ${n} valores para este atributo, así que aquí es de solo lectura: una edición los reemplazaría todos.`,
    saltosMezclados: 'Este valor mezcla estilos de salto de línea que un campo de texto no puede conservar, así que aquí es de solo lectura.',
    sinReferencia: 'Atributo sin referencia',
    atributoN: (n: number): string => `Atributo ${n}`,
    etiquetas: { nombre: 'Nombre', tipo: 'Tipo', opciones: 'Opciones, una por línea', porDefecto: 'Valor por defecto' },
    conservar: 'Conservar los valores',
    borrado: (nombre: string, n: number): string =>
      `${nombre} se borra junto con ${n === 1 ? 'su valor' : `sus ${n} valores`}.`,
  },

  /* ------------------------------------------------------------------ *
   * Páginas de demostración de desarrollo (`*-demo.tsx`, fuera del bundle)
   * ------------------------------------------------------------------ */
  demos: {
    cargando: 'Cargando examples/pedido…',
    tituloResultados: 'Lila Modeler · Resultados (demo LILA-062)',
    tituloComparar: 'Lila Modeler · Comparar (demo LILA-063)',
  },
  /* ------------------------------------------------------------------ *
   * Lote M, workstream C5: resultados sobre el mapa, comparar dentro de Resultados, el desplegable
   * de escenario que sustituye al raíl y la tabla de resultados que sustituye al dock.
   * ------------------------------------------------------------------ */
  c5: {
    escenario: {
      rotulo: 'Escenario',
      base: 'Base',
      titulo: 'Elegir, duplicar, renombrar o guardar el escenario',
      lista: 'Escenarios del proceso',
      simulado: 'Simulado',
      sinSimular: 'Sin simular',
      enVentana: 'En la ventana aparte',
      hereda: (padre: string): string => `Hereda de ${padre}`,
      heredaDe: 'Hereda de',
      ninguno: 'Nada (escenario base)',
      guardar: 'Guardar proyecto',
      duplicar: 'Duplicar',
      duplicarTitulo: 'Duplicar el escenario activo; la copia hereda de él y se puede renombrar al momento',
      renombrar: 'Renombrar',
      nombre: 'Nombre del escenario',
      nombreAyuda: 'Enter conserva el nombre, Esc lo deja como estaba',
      problemas: 'Problemas del escenario',
    },
    resultados: {
      barra: 'Barra de resultados',
      meta: (replicas: number, semilla: string, unidad: string): string => `${replicas} ${replicas === 1 ? 'réplica' : 'réplicas'} · semilla ${semilla} · unidad ${unidad}`,
      capas: 'Capas sobre el mapa',
      mapaCalor: 'Mapa de calor',
      tokens: 'Tokens',
      compararCon: 'Comparar con…',
      compararTitulo: 'Comparar este escenario con otro; uno sin resultados se simula al elegirlo',
      seSimulara: 'Sin simular · se simulará al elegirlo',
      sinOtros: 'No hay otro escenario: duplica este primero.',
      vacioKicker: 'Sin resultados',
      vacioTitulo: (nombre: string): string => `Aún no has simulado «${nombre}»`,
      vacioTexto: 'Pulsa Simular: el diagrama seguirá aquí y verás sobre él las esperas, los cuellos de botella y los casos moviéndose.',
      simularAhora: 'Simular ahora',
      corriendo: 'Simulando…',
      errorKicker: 'La simulación se detuvo',
      errorTitulo: (n: number): string => (n === 1 ? '1 problema por resolver' : `${n} problemas por resolver`),
      irAlPrimero: 'Ir al primero',
      reintentar: 'Reintentar',
      resumen: 'Resumen',
      kpis: {
        ciclo: 'Tiempo de ciclo',
        espera: 'Espera por caso',
        completados: 'Casos completados',
        costoCaso: 'Costo por caso',
        utilMax: 'Utilización máx.',
        enCurso: 'En curso al cierre',
      },
      kpiTitulos: {
        ciclo: 'Tiempo medio desde la llegada hasta el fin, sobre todas las réplicas',
        espera: 'Tiempo medio que un caso pasó esperando recursos',
        completados: 'Casos que llegaron a un evento de fin, media de las réplicas',
        costoCaso: 'Costo total dividido entre los casos completados',
        utilMax: 'Utilización del recurso más ocupado',
        enCurso: 'Casos que seguían en el proceso al terminar la corrida (en cola o en trabajo)',
      },
      ic95: (desde: string, hasta: string): string => `Intervalo de confianza del 95 % ${desde} – ${hasta}`,
      cuellos: 'Cuellos de botella',
      cuellosNota: 'El ranking del motor: espera total por recursos y, a igualdad, utilización.',
      tarea: 'Tarea seleccionada',
      sinSeleccion: 'Elige una tarea en el mapa o en la tabla para ver su detalle.',
      casos: 'Casos',
      proceso: 'Proceso medio',
      espera: 'Espera media',
      utilizacion: 'Utilización',
      consejoCuello: 'Está en el ranking de cuellos del motor: más capacidad para su recurso, o menos trabajo dirigido a él, acorta la espera.',
      consejoSinEspera: 'Apenas espera: su recurso no es lo que frena los casos.',
      enVentana: 'Los resultados están en otra ventana.',
    },
    tabla: {
      region: 'Tabla de resultados',
      vistas: 'Vistas de la tabla de resultados',
      titulo: 'Resultados por tarea',
      sub: (replicas: number): string => `media de ${replicas} ${replicas === 1 ? 'réplica' : 'réplicas'} · duraciones en horas (minutos)`,
      plegar: 'Plegar la tabla de resultados',
      desplegar: 'Desplegar la tabla de resultados',
      redimensionar: 'Cambiar el alto de la tabla de resultados',
      pestanas: { tareas: 'Tareas', detalle: 'Resultados completos', log: 'Registro de la corrida', avisos: 'Avisos' },
      columnas: {
        tarea: 'Tarea',
        recurso: 'Recurso',
        casos: 'Casos',
        proceso: 'Proceso medio',
        espera: 'Espera media',
        esperaP95: 'Espera p95',
        utilizacion: 'Utilización',
        costo: 'Costo total',
      },
      utilizacionTitulo: 'Utilización del recurso más ocupado que usa la tarea',
      costoTitulo: 'El costo fijo de la tarea en la corrida; el de los recursos está en Resultados completos → Recursos',
      p95Titulo: 'Percentil 95 de la espera por recurso, de la muestra del log de la corrida',
      total: 'Total',
      notaPercentiles: (filas: number): string => `Media: todas las réplicas. p95: réplica 1 de la muestra del log (${filas} filas), casos iniciados tras el calentamiento.`,
      muestraParcial: (filas: number): string => `La espera es la media de todas las réplicas. No hay p95: la muestra del log se detuvo en ${filas} filas y solo cubriría los primeros casos.`,
      notaSinLog: 'La espera es la media de todas las réplicas. No hay p95: esta corrida no tiene log en memoria (córrela otra vez para verlo).',
      nadie: 'Nadie',
      notaCosto: 'El costo total por tarea es el costo fijo de la propia tarea. Lo que cuestan los recursos está en Resultados completos → Recursos.',
      exportarCsv: 'CSV',
      exportarCsvTitulo: 'Descargar la tabla de elementos (elements.csv)',
      exportarXlsx: 'XLSX',
      exportarXlsxTitulo: 'Descargar el libro con todas las tablas',
    },
    tiempo: {
      barra: 'Reproducción de tokens',
      reproducir: 'Reproducir los tokens (Espacio)',
      pausar: 'Pausar los tokens (Espacio)',
      reiniciar: 'Volver al inicio',
      velocidad: 'Velocidad',
      posicion: 'Tiempo simulado',
      leyenda: 'Color: la espera frente al tiempo de proceso de la propia tarea',
      niveles: { low: 'poca espera', mid: 'comparable', high: 'espera más de lo que trabaja' },
      truncadoCorto: (filas: number): string => `Reproducción parcial: primeras ${filas} filas del log`,
      ocupacion: (recurso: string, ocupados: number, capacidad: number): string => `${recurso} ${ocupados}/${capacidad}`,
    },
    mapa: {
      espera: (t: string): string => `Espera ${t}`,
      esperaTitulo: (t: string): string => `Espera media por recurso ${t}`,
      cuello: 'CUELLO',
    },
    comparar: {
      comparando: 'Comparando',
      intercambiar: 'Intercambiar lados',
      elegir: 'Elegir escenario',
      leyenda: 'verde = mejora · rojo = empeora · ▲▼ sube o baja',
      cerrar: 'Cerrar comparación',
      referencia: 'Referencia',
      mapaDe: (nombre: string): string => `Mapa de ${nombre}`,
      mapaSub: 'calor por espera',
      mapaDeltaSub: 'diferencia de espera por tarea',
      valorRef: (nombre: string, valor: string): string => `${nombre}: ${valor}`,
      mejora: 'mejora',
      empeora: 'empeora',
      igual: 'sin cambio',
      deltaTitulo: (t: string): string => `Espera media ${t} frente a la referencia`,
      simulandoKicker: 'Simulando',
      simulando: (nombre: string): string => `Simulando «${nombre}»…`,
      simulandoTexto: 'Aún no tenía resultados; corre con su propia semilla y sus réplicas.',
      canceladaKicker: 'Cancelada',
      cancelada: (nombre: string): string => `Se canceló la corrida de «${nombre}»`,
      canceladaTexto: 'La comparación espera a que la vuelvas a correr.',
      errorKicker: 'No se pudo simular',
      errorTitulo: (nombre: string): string => `«${nombre}» tiene problemas`,
      corregir: 'Corregir en Simular',
      elegirOtro: 'Elegir otro escenario',
      vacioKicker: 'Comparar',
      vacioTitulo: 'Necesitas un segundo escenario',
      vacioTexto: 'Duplica este, cambia lo que quieras probar y compara los dos.',
      duplicarComo: (nombre: string): string => `Duplicar ${nombre}`,
      detalle: 'Tablas y gráficas de la comparación',
      sinMapa: 'Los mapas no se pudieron dibujar aquí. Las tablas de abajo tienen todas las cifras.',
    },
    validarRutas: 'Validar rutas',
    validarRutasTitulo: 'Recorrer las rutas con tokens (solo en Modelar; no es la simulación)',
    problemasPendientes: (n: number): string => (n === 1 ? '1 problema impide simular' : `${n} problemas impiden simular`),
    compararConEscenario: (nombre: string): string => `Comparar con ${nombre}`,
  },
  /** Lote M, C6: the Simulate sub-bar's steps and the Results summary's two extra figures. */
  c6: {
    pasosBarra: 'Pasos de la simulación',
    throughput: 'Throughput',
    throughputValor: (porHora: string): string => `${porHora} / h`,
    throughputTitulo: 'Casos completados por hora simulada, media de las réplicas',
    costoTotal: 'Costo total',
    costoTotalTitulo: 'Lo que costó toda la corrida: recursos y costos fijos de cada caso, terminado o no',
    pasoLienzo: (n: number): string => `Paso ${n}`,
    pistasLienzo: {
      arrivals: 'Elige el evento de inicio',
      times: 'Elige una tarea para darle duración',
      routes: 'Edita los % en las etiquetas de los flujos',
      resources: 'Elige una tarea',
      calendars: 'Elige una tarea para ver su horario',
      run: 'Los parámetros de ejecución afectan a todo el escenario',
    },
  },
  c7: {
    pistaRecursosCarril: 'Elige una tarea o el nombre de un carril',
    sinNombre: { 'bpmn:Participant': 'Pool sin nombre', 'bpmn:Lane': 'Carril sin nombre' },
    finCorto: 'Fin',
  },
  estudio: {
    titulo: 'Studio (vista previa)',
    volver: 'Ir a la interfaz clásica',
    fallo: 'Studio no pudo continuar. Tu trabajo sigue aquí',
    noArranco: 'Studio no terminó de abrirse la última vez, así que esta es la interfaz clásica.',
    noCargo: 'No se pudo cargar Studio, así que esta es la interfaz clásica.',
    cerrar: 'Cerrar',
  },
  canal: {
    betaTexto: 'Beta: lo que viene después de la versión 1.0, empezando por el repositorio de la organización, construido con lo último de main. Los proyectos de aquí se guardan aparte de la app estable.',
    irEstable: 'Abrir la app estable',
    cerrar: 'Cerrar el aviso de beta',
  },
  visor: {
    modo: 'Modo visor',
    editor: 'Editor completo',
    avisoTitulo: 'Estás viendo la versión móvil',
    avisoTexto: 'Está limitada: solo muestra los procesos. Usa Lila Modeler desde una computadora para el sistema completo.',
    avisoOk: 'Entendido',
  },
  /** #1014 (RM-06 § 3): unidades fuera de la organización, y los roles de esas unidades. */
  externas: {
    casilla: 'Externa: fuera de la organización',
    invalida: 'El valor del archivo no es true ni false, así que cuenta como no marcada. Marca la casilla para sustituirlo; márcala y desmárcala para quitarlo.',
    unidad: 'Externa',
    unidadPor: (unidad: string): string => `Externa (por ${unidad})`,
    rolPor: (unidad: string): string => `Externo (por ${unidad})`,
  },
  partes: {
    titulo: { suppliers: 'Proveedores', customers: 'Clientes' },
    anadir: { suppliers: 'Añadir proveedor', customers: 'Añadir cliente' },
    quitar: { suppliers: (nombre: string, tipo: string): string => `Quitar el proveedor ${nombre}${tipo === '' ? '' : ` (${tipo})`}`, customers: (nombre: string, tipo: string): string => `Quitar el cliente ${nombre}${tipo === '' ? '' : ` (${tipo})`}` },
    pista: 'Añade un rol o una unidad',
    noEnCatalogo: 'No está en el catálogo',
    yaEsta: (nombre: string): string => `«${nombre}» ya está en la lista`,
    tipoDesconocido: 'Su tipo no es ni un rol ni una unidad',
    enElPool: 'Algunos están en el pool. El siguiente cambio de esta lista los mueve a su proceso.',
  },
  /** #1255: lo que un elemento usa y produce, en el panel de propiedades (RM-08 § 5). */
  objetos: {
    titulo: { uses: 'Usa', makes: 'Produce' },
    anadir: { uses: 'Añadir lo que usa', makes: 'Añadir lo que produce' },
    quitar: { uses: (nombre: string, tipo: string): string => `Quitar ${nombre}${tipo === '' ? '' : ` (${tipo})`} de Usa`, makes: (nombre: string, tipo: string): string => `Quitar ${nombre}${tipo === '' ? '' : ` (${tipo})`} de Produce` },
    pista: 'Añade un producto o entidad de datos',
    tipoDesconocido: (tipo: string): string => `Su tipo${tipo === '' ? '' : ` «${tipo}»`} no es ni un producto ni una entidad de datos`,
  },

  catalogo: {
    pista: { role: 'Elige un rol', unit: 'Elige una unidad', system: 'Elige un sistema', document: 'Elige un documento', position: 'Elige un puesto', person: 'Elige una persona', control: 'Elige un control', risk: 'Elige un riesgo', 'risk-scale': 'Elige una escala', kpi: 'Elige un KPI', product: 'Elige un producto', 'data-entity': 'Elige una entidad de datos' },
    noEnCatalogo: (id: string): string => `${id} — no está en el catálogo`,
    opciones: (campo: string): string => `${campo}: catálogo`,
    sinResultados: 'Sin coincidencias',
    crear: (nombre: string): string => `Crear «${nombre}»`,
    crearDe: (tipo: string, nombre: string): string => `Crear ${tipo.toLowerCase()} «${nombre}»`,
    masFilas: (sobran: number): string => `${sobran.toLocaleString('es')} más: escribe para acotar la lista`,
    adoptar: 'Adoptar',
    escalaPorDefecto: {
      likelihoodLevels: ['Rara', 'Improbable', 'Posible', 'Probable', 'Casi segura'],
      impactLevels: ['Insignificante', 'Menor', 'Moderado', 'Mayor', 'Grave'],
      bands: [{ name: 'Bajo', from: 1 }, { name: 'Medio', from: 5 }, { name: 'Alto', from: 12 }, { name: 'Crítico', from: 20 }],
    },
    adoptarDe: (campo: string, id: string): string => `Adoptar ${id} en el catálogo (${campo})`,
    noAdoptable: (id: string): string => `${id} no se puede adoptar como id del catálogo para este campo: elige o crea un objeto`,
    adoptarRevisando: 'Adoptar…',
    adoptarRevisandoDe: (campo: string, id: string): string => `Revisar y adoptar ${id} en el catálogo (${campo})`,
    noAdoptableReescribe: (id: string): string => `${id} no puede ser un id del catálogo: al adoptarlo se crea un objeto con un id generado y se reescriben las referencias que lo contienen`,
    mejoraTitulo: '¿Actualizar este proyecto para el catálogo?',
    mejoraTexto: (version: string): string =>
      `Añadir un objeto al catálogo guarda este proyecto como repositorio de versión 3. Las versiones de Lila anteriores a ${version} ya no podrán abrirlo. Solo se pregunta una vez por proyecto.`,
    mejoraConfirmar: 'Actualizar y continuar',
    deshacer: 'Deshacer el último cambio del catálogo',
    necesitaProyecto: 'Requiere un proyecto: guarda primero este diagrama como proyecto.',
    error: (detalle: string): string => `El catálogo no cambió: ${detalle}`,
    deshacerEditado: (procesos: string): string =>
      `${procesos} se editó después de ese cambio del catálogo. Ábrelo y deshaz desde ahí, para conservar esa edición.`,
    /** RM-07 § 10.4: deshacer un cambio que reescribió mapas, con uno editado después. */
    deshacerMapaEditado: (mapas: readonly string[]): string => (mapas.length === 1
      ? `El mapa ${mapas[0]!} se editó después de ese cambio del catálogo: deshacerlo perdería esa edición.`
      : `Los mapas ${mapas.join(', ')} se editaron después de ese cambio del catálogo: deshacerlo perdería esas ediciones.`),
    /** #1050: a change refused by one process, and why its model cannot be read or written back. */
    procesoRechazado: (proceso: string, motivo: string): string => `No se puede reescribir ${proceso}: ${motivo}`,
    xmlRoto: 'su BPMN no es XML válido',
    noEsBpmn: 'es XML, pero no es un modelo BPMN',
    noSeLee: 'su BPMN tiene contenido que Lila no entiende',
    panel: {
      abrir: 'Catálogo…',
      datosPersonales: 'Lo que escribas sobre una persona (nombre, descripción, atributos) viaja con cada copia de este archivo.',
      titulo: 'Catálogo',
      cerrar: 'Cerrar',
      buscar: 'Buscar en el catálogo',
      pistaBuscar: 'Busca por nombre o id',
      objetos: 'Objetos del catálogo',
      tipos: { role: 'Roles', unit: 'Unidades', system: 'Sistemas', document: 'Documentos', position: 'Puestos', person: 'Personas', control: 'Controles', 'risk-scale': 'Escalas de riesgo', risk: 'Riesgos', kpi: 'KPI', product: 'Productos', 'data-entity': 'Entidades de datos' },
      tipo: { role: 'Rol', unit: 'Unidad', system: 'Sistema', document: 'Documento', position: 'Puesto', person: 'Persona', control: 'Control', 'risk-scale': 'Escala de riesgo', risk: 'Riesgo', kpi: 'KPI', product: 'Producto', 'data-entity': 'Entidad de datos' },
      vacio: 'Ninguno todavía',
      sinResultados: 'Nada del catálogo coincide',
      usos: (n: number): string => (n === 1 ? '1 uso' : `${n} usos`),
      roles: (n: number): string => (n === 1 ? '1 rol' : `${n} roles`),
      ciclo: 'ciclo',
      cicloNota: (unidad: string, padre: string): string => `Ciclo de padres: la unidad padre de ${unidad}, ${padre}, está debajo de ella. Se muestra aquí como raíz; no se cambió nada.`,
      pendiente: 'Contando usos…',
      noDisponible: 'Usos no disponibles',
      noDisponibleTexto: 'No se pudo leer un proceso, así que los usos no se pueden contar.',
      nuevo: 'Objeto nuevo',
      nuevoTipo: 'Tipo del objeto nuevo',
      nuevoNombre: 'Nombre del objeto nuevo',
      crear: 'Crear',
      nombreRepetido: (tipo: string): string => `Ya hay otro objeto de tipo ${tipo} con este nombre. Los nombres pueden repetirse; el id los distingue.`,
      elige: 'Elige un objeto para ver su detalle y dónde se usa.',
      detalle: (nombre: string): string => `Detalle de ${nombre}`,
      nombre: 'Nombre',
      nombreVacio: 'El nombre no puede quedar vacío: se conserva el anterior.',
      sinGuardar: (campos: string, nombre: string): string => `Tu edición de ${campos} de ${nombre} no está guardada. Cierra otra vez para descartarla.`,
      id: 'Id',
      tipoCampo: 'Tipo',
      descripcion: 'Descripción',
      sinFormulario: 'Esta versión lista estos objetos aquí, pero aún no tiene un formulario para ellos. Edítalos en Tablas.',
      soloLectura: (tipo: string): string => `Este objeto es de un tipo (${tipo}) de una versión más nueva de Lila. Se muestra tal cual y aquí no se puede editar.`,
      campos: { external: 'Externa', unitRef: 'Unidad', parentRef: 'Unidad superior', ownerRef: 'Responsable (rol)', url: 'URL', roleRefs: 'Roles que desempeña', positionRefs: 'Puestos que ocupa', dependsOnRefs: 'Depende de', head: 'Dirige su unidad', kind: 'Clase', method: 'Método', frequency: 'Frecuencia', key: 'Control clave', evidenceRefs: 'Evidencia', scaleRef: 'Escala', controlRefs: 'Controles', componentRefs: 'Componentes', dataFields: 'Campos de datos', relatesTo: 'Relaciones', unit: 'Unidad', target: 'Meta', tolerance: 'Tolerancia', direction: 'Sentido', source: 'Fuente', metric: 'Métrica', scenario: 'Escenario' },
      opciones: {
        kind: { preventive: 'Preventivo', detective: 'Detectivo', corrective: 'Correctivo' },
        method: { manual: 'Manual', 'semi-automated': 'Semiautomático', automated: 'Automático' },
        frequency: { continuous: 'Continua', 'per-event': 'Por evento', daily: 'Diaria', weekly: 'Semanal', monthly: 'Mensual', quarterly: 'Trimestral', yearly: 'Anual', 'ad-hoc': 'Ocasional' },
        direction: { higher: 'Más alto es mejor', lower: 'Más bajo es mejor', target: 'Lo más cerca de la meta' },
        source: { manual: 'Manual', simulated: 'Simulado', observed: 'Observado' },
        metric: {
          'process.cycleTime.mean': 'Tiempo de ciclo, media', 'process.cycleTime.p50': 'Tiempo de ciclo, mediana', 'process.cycleTime.p90': 'Tiempo de ciclo, percentil 90', 'process.cycleTime.p95': 'Tiempo de ciclo, percentil 95', 'process.cycleTime.max': 'Tiempo de ciclo, máximo',
          'process.waitTime.mean': 'Tiempo de espera, media', 'process.waitTime.p50': 'Tiempo de espera, mediana', 'process.waitTime.p90': 'Tiempo de espera, percentil 90', 'process.waitTime.p95': 'Tiempo de espera, percentil 95', 'process.waitTime.max': 'Tiempo de espera, máximo',
          'process.completed': 'Casos completados', 'process.throughputPerHour': 'Casos por hora', 'process.costPerCase': 'Costo por caso', 'process.totalCost': 'Costo total', 'process.withinServiceLevel': 'Casos dentro del nivel de servicio',
          'element.completed': 'Elemento: veces completado', 'element.processing.mean': 'Elemento: tiempo de proceso, media', 'element.processing.max': 'Elemento: tiempo de proceso, máximo',
          'element.resourceWait.mean': 'Elemento: espera de recursos, media', 'element.resourceWait.max': 'Elemento: espera de recursos, máximo',
          'element.offHoursWait.mean': 'Elemento: espera fuera de horario, media', 'element.offHoursWait.max': 'Elemento: espera fuera de horario, máximo',
          'element.queueLength.mean': 'Elemento: largo de la cola, media', 'element.queueLength.max': 'Elemento: largo de la cola, máximo', 'element.fixedCostTotal': 'Elemento: costo fijo total',
        },
      },
      /** #774: under the controls of a risk (RM-03 § 6.4). */
      controlesNota: 'Los controles son vínculos; no cambian la evaluación.',
      /** #813: the assessment of a risk (RM-03 § 6). */
      evaluacion: {
        pares: { inherent: 'Inherente', residual: 'Residual' },
        ejes: { inherentLikelihood: 'Probabilidad inherente', inherentImpact: 'Impacto inherente', residualLikelihood: 'Probabilidad residual', residualImpact: 'Impacto residual' },
        parSinEvaluar: { inherent: 'Inherente sin evaluar', residual: 'Residual sin evaluar' },
        sinEvaluar: 'Sin evaluar',
        elegirEscala: 'Elige una escala',
        seCrea: '5 × 5 (se crea al evaluar)',
        fuera: 'fuera de la escala',
        incompleta: 'incompleta',
        sinElegir: 'Sin escala elegida: estos valores no se ubican.',
        sinUbicar: 'Sin ubicar: su escala no está en el catálogo.',
        sinRejilla: 'Los niveles de esta escala no se pueden leer.',
        pendiente: 'Aún sin guardar: elige un nivel de la escala para probabilidad e impacto, o «Sin evaluar».',
        /** Keyed by the other pair, the one that has to be completed. */
        juntos: { inherent: 'Aún sin guardar: se guarda con la evaluación inherente; complétala.', residual: 'Aún sin guardar: se guarda con la evaluación residual; complétala.' },
        fecha: 'Evaluado el',
        sinFecha: 'Sin fecha',
        fechaRetenida: {
          entera: 'Aún sin guardar: pulsa Enter en este campo para guardarla o para ver qué necesita antes.',
          aMedias: 'Aún sin guardar: completa la fecha o bórrala y pulsa Enter en este campo.',
        },
        rechazo: {
          revision: (nombre: string): string => `${nombre} cambió mientras tanto: elige de nuevo.`,
          noExiste: 'Este riesgo ya no está en el catálogo.',
          fecha: 'No se guardó la fecha: escribe un año de cuatro cifras.',
          reparar: 'No se guardó la fecha: corrige primero la evaluación (elige una escala si se pide y completa cada par o ponlo en «Sin evaluar»).',
        },
      },
      si: 'Sí',
      no: 'No',
      escala: {
        probabilidad: 'Niveles de probabilidad',
        impacto: 'Niveles de impacto',
        nivelProbabilidad: (n: number): string => `Nivel de probabilidad ${n}`,
        nivelImpacto: (n: number): string => `Nivel de impacto ${n}`,
        nivelVacio: 'Un nivel necesita nombre: se conserva el anterior.',
        nuevoProbabilidad: 'Nuevo nivel de probabilidad',
        nuevoImpacto: 'Nuevo nivel de impacto',
        anadirProbabilidad: 'Añadir nivel de probabilidad',
        anadirImpacto: 'Añadir nivel de impacto',
        quitarProbabilidad: (nombre: string): string => `Quitar el último nivel de probabilidad («${nombre}»)`,
        quitarImpacto: (nombre: string): string => `Quitar el último nivel de impacto («${nombre}»)`,
        limites: 'Una escala tiene de 2 a 10 niveles en cada lado.',
        confirmarGrupo: 'Confirmar que se quita un nivel',
        confirmar: (n: number): string =>
          `${n === 1 ? '1 riesgo usa' : `${n} riesgos usan`} esta escala. Los números guardados conservan su significado por posición: no se renumera nada.`,
        confirmarQuitar: 'Quitar el nivel',
        enUso: 'No se quitó el nivel: estos riesgos tienen un valor más alto.',
        riesgos: 'Riesgos con un valor más alto',
        bandas: 'Bandas',
        sinBandas: 'Sin bandas',
        bandaNombre: (n: number): string => `Nombre de la banda ${n}`,
        bandaDesde: (n: number): string => `Puntuación inicial de la banda ${n}`,
        bandaVacia: 'Una banda necesita nombre: se conserva el anterior.',
        desdeInvalido: 'Escribe un número entero de 1 o más: se conserva el anterior.',
        bandaQuitar: (n: number): string => `Quitar la banda ${n}`,
        bandaNuevaNombre: 'Nombre de la banda nueva',
        bandaNuevaDesde: 'Puntuación inicial de la banda nueva',
        bandaAnadir: 'Añadir banda',
        quitarBorraEvaluaciones: 'Quitar las referencias borra también la evaluación (escala, probabilidad, impacto y fecha) de los riesgos de esta lista.',
      },
      soloLecturaCampo: (tipo: string, id: string): string => `${tipo}/${id} tiene un campo que esta versión no puede leer (mira los problemas del proyecto); es de solo lectura hasta que se arregle el archivo.`,
      listaAnadir: 'Añadir',
      listaAnadirA: (campo: string): string => `Añadir a ${campo}`,
      listaQuitar: (campo: string, n: number): string => `Quitar ${campo} ${n}`,
      listaRepetido: 'aparece dos veces',
      cicloComponente: (componente: string, producto: string): string => `${componente} es ${producto} o lo contiene: como componente suyo cerraría un ciclo de componentes.`,
      entidad: {
        campoNombre: (n: number | null): string => (n === null ? 'Nombre del campo de datos nuevo' : `Nombre del campo de datos ${n}`),
        campoDescripcion: (n: number | null): string => (n === null ? 'Descripción del campo de datos nuevo' : `Descripción del campo de datos ${n}`),
        campoSubir: (n: number): string => `Subir el campo de datos ${n}`,
        campoBajar: (n: number): string => `Bajar el campo de datos ${n}`,
        campoQuitar: (n: number): string => `Quitar el campo de datos ${n}`,
        relacionEntidad: (n: number | null): string => (n === null ? 'Entidad de la relación nueva' : `Entidad de la relación ${n}`),
        relacionPalabras: (n: number | null): string => (n === null ? 'Palabras de la relación nueva' : `Palabras de la relación ${n}`),
        relacionQuitar: (n: number): string => `Quitar la relación ${n}`,
        palabras: 'Palabras',
        descartada: (casilla: string, texto: string): string => `Sin guardar: «${texto}», escrito en ${casilla}. Esa entrada cambió o ya no está; vuelve a escribirlo.`,
        entrantes: 'Relaciones de otras entidades con esta',
        notaCampos: 'Los campos de datos describen el dato. Este no es lugar para registros reales.',
        nombreLargo: 'Un nombre tiene como máximo 80 caracteres.',
        descripcionLarga: 'Una descripción tiene como máximo 240 caracteres.',
        palabrasLargas: 'Las palabras de una relación tienen como máximo 80 caracteres.',
        unaLinea: 'Escribe una línea de texto, sin caracteres de control.',
        entidadVacia: 'Elige una entidad.',
        demasiadosCampos: 'Una entidad tiene como máximo 100 campos de datos.',
        demasiadasRelaciones: 'Una entidad tiene como máximo 100 relaciones.',
      },
      responsables: 'Lo desempeñan',
      sinResponsables: 'Ningún puesto desempeña este rol',
      /** #792: the pool links of a role (RM-03 § 7). */
      pools: {
        titulo: 'Pools de recursos de simulación',
        proceso: (n: number) => `Proceso del vínculo ${n}`,
        pool: (n: number) => `Pool del vínculo ${n}`,
        quitar: (n: number) => `Quitar el vínculo ${n}`,
        anadir: 'Añadir vínculo',
        elegirProceso: 'Elige un proceso',
        elegirPool: 'Elige un pool',
        capacidad: (n: number) => `capacidad ${n}`,
        porTurnos: 'capacidad por turnos',
        recurso: (capacity: string, cost: number) => `${capacity} · ${cost} por hora ocupada`,
        sinRecurso: 'no existe ese recurso',
        sinPool: (process: string, pool: string) => `ningún escenario del proceso ${process} tiene un recurso "${pool}"; el vínculo se conserva tal cual.`,
        sinProceso: (pool: string, process: string) => `el vínculo con el pool de recursos "${pool}" nombra el proceso ${process}, que no está en el repositorio; se conserva tal cual.`,
        malformado: 'poolLinks no es una lista de pares { "process", "pool" } sin repetidos; se conserva tal cual.',
        poolsIncompletos: 'La lista de pools está incompleta: son demasiados para mostrarlos.',
        noEvaluado: 'No evaluado: hay demasiados escenarios para listarlos.',
        masEscenarios: (n: number) => `y ${n} escenarios más`,
        masVinculos: (n: number) => `${n} vínculos más se conservan y no se muestran.`,
        reemplazar: 'Reemplazar',
      },
      urlInvalida: 'La URL debe empezar con http:// o https://',
      abrirEnlace: 'Abrir enlace',
      atributos: 'Atributos',
      sinAtributos: 'Sin atributos',
      atributoNombre: (n: number): string => `Nombre del atributo ${n}`,
      atributoValor: (n: number): string => `Valor del atributo ${n}`,
      atributoQuitar: (n: number): string => `Quitar el atributo ${n}`,
      atributoNuevoNombre: 'Nombre del atributo nuevo',
      atributoNuevoValor: 'Valor del atributo nuevo',
      atributoAnadir: 'Añadir atributo',
      dondeSeUsa: 'Dónde se usa',
      sinUsos: 'Ningún proceso ni objeto del catálogo lo usa',
      /** RM-03 § 5.2: the element of a use by the process itself. */
      elProceso: 'el proceso',
      usoProceso: (proceso: string, elemento: string, relacion: string): string => `${proceso} · ${elemento} · ${relacion}`,
      usoObjeto: (objeto: string, campo: string): string => `${objeto} · ${campo}`,
      usoMapa: (mapa: string, nodo: string): string => `mapa ${mapa}/${nodo}`,
      irAUso: (texto: string): string => `Ir a ${texto}`,
      relaciones: {
        'responsibility:R': 'Responsable (R)', 'responsibility:A': 'Aprobador (A)', 'responsibility:C': 'Consultado (C)', 'responsibility:I': 'Informado (I)',
        systemRef: 'Sistema', documentRef: 'Documento', input: 'Entrada', output: 'Salida', riskRef: 'Riesgo', controlRef: 'Control', kpiRef: 'KPI',
        'supplier:role': 'Proveedor', 'supplier:unit': 'Proveedor', 'customer:role': 'Cliente', 'customer:unit': 'Cliente',
        'uses:product': 'Usa', 'uses:data-entity': 'Usa', 'makes:product': 'Produce', 'makes:data-entity': 'Produce',
      },
      sinResolver: 'Referencias sin resolver',
      sinResolverNinguna: 'Ninguna: todas las referencias apuntan a un objeto del catálogo.',
      sinResolverFila: (id: string, tipo: string, donde: string): string => `${id} (${tipo}) — ${donde}`,
      borrar: 'Eliminar',
      borrarDe: (nombre: string): string => `Eliminar ${nombre}`,
      enUsoGrupo: (nombre: string): string => `${nombre} está en uso`,
      enUso: (nombre: string, n: number): string =>
        `${nombre} no se eliminó: está en uso (${n === 1 ? '1 referencia' : `${n} referencias`}). Reemplázalo por otro objeto o quita sus referencias.`,
      enUsoLista: 'Referencias que lo mantienen en uso',
      reemplazarPor: 'Reemplazar por',
      reemplazarYBorrar: 'Reemplazar y eliminar',
      quitarYBorrar: 'Quitar referencias y eliminar',
      adoptarFila: (id: string, tipo: string): string => `Adoptar ${id} (${tipo})…`,
      adoptarTitulo: (id: string, tipo: string): string => `Adoptar «${id}» en el catálogo (${tipo})`,
      adoptarConserva: (id: string): string => `Se crea un objeto nuevo con el id ${id}. Las referencias de abajo ya tienen ese id: no se reescribe ningún proceso.`,
      adoptarReescribe: (id: string): string =>
        `«${id}» no puede ser un id del catálogo, así que el objeto nuevo recibe un id generado y cada referencia de abajo se reescribe con él, en todos los procesos.`,
      adoptarLugares: 'Referencias que resuelve',
      adoptarSinLugares: 'Ya ninguna referencia tiene este valor.',
      adoptarConfirmar: 'Adoptar',
    },
  },
  raci: {
    abrir: 'Matriz RACI…',
    titulo: 'Matriz RACI',
    cerrar: 'Cerrar',
    alcance: 'Alcance',
    esteProceso: 'Este proceso',
    todos: 'Todos los procesos',
    elemento: 'Elemento',
    carril: 'Carril',
    pendiente: 'Leyendo los procesos…',
    vacio: 'Ningún elemento de este alcance tiene responsabilidades.',
    ilegible: (proceso: string, motivo: string): string => `No se pudo leer ${proceso}: ${motivo}`,
    error: (detalle: string): string => `No se pudo construir la matriz RACI: ${detalle}`,
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
    unidad: 'Unidad',
    todasUnidades: 'Todas las unidades',
    informe: 'Informe',
    informeDe: (rol: string): string => `Informe del rol ${rol}`,
    informeComo: (formato: string, rol: string): string => `${formato}: informe del rol ${rol}`,
    formatos: { docx: 'Word', html: 'HTML' },
  },
  /** #971: la importación de valores de KPI desde una hoja (RM-05 § 8.2). */
  importarKpi: {
    titulo: 'Importar valores de KPI',
    archivo: 'Archivo de Excel o CSV',
    leyendo: 'Leyendo el archivo…',
    error: (detalle: string): string => `No se puede importar el archivo: ${detalle}`,
    cuentas: (nuevas: number, sustituidas: number, iguales: number, rechazadas: number): string =>
      `${nuevas} por agregar, ${sustituidas} por reemplazar, ${iguales} sin cambios, ${rechazadas} ${rechazadas === 1 ? 'rechazada' : 'rechazadas'}.`,
    reemplazar: 'Reemplazar los valores guardados que difieran',
    existentes: (n: number): string =>
      `${n === 1 ? '1 fila trae' : `${n} filas traen`} un valor distinto del guardado. Marca «Reemplazar los valores guardados que difieran» para escribirlo${n === 1 ? '' : 's'}.`,
    seDescartan: (n: number, ocultas: number): string =>
      (n === 1 ? 'Se descartará 1 valor guardado. Está en la lista.'
        : `Se descartarán ${n} valores guardados. Están en la lista${ocultas === 0 ? '.' : `; ${ocultas === 1 ? '1 aún no se muestra' : `${ocultas} aún no se muestran`}, usa «Mostrar más».`}`),
    futuras: (n: number): string =>
      (n === 1 ? '1 valor tiene fecha posterior a hoy. No será el último valor hasta ese día.' : `${n} valores tienen fecha posterior a hoy. No serán el último valor hasta ese día.`),
    futura: 'fecha futura',
    columnasIgnoradas: 'Columnas ignoradas',
    sinComprobar: (n: number): string =>
      (n === 1 ? '1 elemento se escribe sin comprobarlo en su diagrama.' : `${n} elementos se escriben sin comprobarlos en sus diagramas.`),
    secciones: { sustituidas: 'Valores que se descartan (anterior → nuevo)', rechazadas: 'Filas rechazadas', nuevas: 'Valores nuevos' },
    fila: (fila: number): string => `Fila ${fila}`,
    filaColumna: (fila: number, columna: string | null): string => (columna === null ? `Fila ${fila}` : `Fila ${fila}, columna ${columna}`),
    guardado: 'Guardado',
    enElArchivo: 'En el archivo',
    nada: {
      hoja: 'No hay nada que escribir: la hoja no se puede leer así.',
      rechazadas: 'No hay nada que escribir: no se aceptó ninguna fila que cambie algo.',
      iguales: 'No hay nada que escribir: el archivo dice lo que ya está guardado.',
      sinFilas: 'No hay nada que escribir: ninguna fila tiene fecha y valor.',
    },
    cambiado: (antes: string, ahora: string, filas: string, mas: number): string =>
      `El proyecto cambió desde esta vista previa y el archivo se volvió a planear. Revísalo antes de aplicar.${
        filas === '' ? '' : ` Filas que difieren: ${filas}${mas === 0 ? '' : ` y ${mas} más`}.`} ${
        antes === ahora ? `Los totales son los mismos: ${ahora}` : `Antes: ${antes} Ahora: ${ahora}`}`,
    ocupado: 'No se escribió nada: se está leyendo o guardando un archivo. Vuelve a intentarlo cuando termine.',
    hecho: (nuevas: number, sustituidas: number, deshacer: string): string =>
      (nuevas + sustituidas === 0 ? 'No cambió nada.' : `Importado: ${nuevas} ${nuevas === 1 ? 'agregado' : 'agregados'}, ${sustituidas} ${sustituidas === 1 ? 'reemplazado' : 'reemplazados'}. «${deshacer}» lo revierte todo.`),
    seguir: 'Seguir con el plan nuevo',
    aplicar: 'Aplicar',
    cancelar: 'Cancelar',
    cerrar: 'Cerrar',
    /** Por qué no se escribe una fila, según la razón del motor (RM-05 § 9.3). */
    motivos: {
      'no-kpi': 'El catálogo no tiene ningún KPI con este id.',
      'read-only': 'Esta versión no puede leer todos los campos de este KPI.',
      unreadable: (archivo: string): string => `El archivo de mediciones ${archivo} no se puede leer y se conserva tal cual. Primero repáralo o quítalo.`,
      simulated: 'Este KPI es simulado: su valor se lee de una corrida guardada.',
      noSheet: 'No hay hoja que leer: llama a una «kpi-observation» o deja solo una hoja visible.',
      missingColumn: (columna: string): string => `La hoja no tiene la columna «${columna}». La primera fila lleva los nombres de columna, separados por comas, punto y coma o tabuladores.`,
      repeatedColumn: (columna: string): string => `La hoja tiene dos columnas «${columna}».`,
      alike: 'Dos elementos guardados se escriben igual en una hoja, así que no se sabe cuál indica esta fila.',
      sameAs: (fila: number): string => `Esta fila y la fila ${fila} dan dos contenidos a una misma medición.`,
      invalid: (campo: string): string => (campo === '' ? 'La fila no es válida.' : `El campo «${campo}» de esta fila no es válido.`),
      'cell-type': {
        formula: 'La celda tiene una fórmula sin resultado calculado.',
        shown: 'La celda se muestra como porcentaje, fecha u hora, así que su número guardado no es el que se ve.',
        number: 'La celda no es un número. Escribe los decimales con punto: 4.6, no 4,6.',
        date: 'La celda no es una fecha. Escríbela como AAAA-MM-DD o usa una celda de fecha.',
      },
      'no-source': 'Ni la fila ni el KPI dicen si el valor es manual u observado.',
      'no-process': (id: string): string => `El proceso ${id} no está en el repositorio.`,
      'unit-mismatch': (de: string | null, ahora: string | null): string =>
        `La unidad de la fila, ${de === null ? 'ninguna' : `«${de}»`}, no es la unidad del KPI, ${ahora === null ? 'ninguna' : `«${ahora}»`}.`,
      exists: 'Hay otro valor guardado para este lugar y fecha.',
      'duplicate-row': (fila: number): string => `La fila ${fila} tiene el mismo KPI, lugar y fecha; no se escribe ninguna.`,
      'not-found': 'No existe esa medición.',
      limitKpi: (max: number): string => `Un KPI admite como máximo ${max} valores.`,
      limitRepository: (max: number): string => `Un repositorio admite como máximo ${max} valores.`,
    },
  },
  /** #968: el tablero de KPI. */
  tableroKpi: {
    importar: 'Importar valores…',
    exportar: (formato: string, filtrado = false): string => `Exportar ${filtrado ? 'todos los valores' : 'valores'} (${formato})`,
    archivo: 'Valores de KPI',
    errorExportar: (detalle: string): string => `No se exportaron los valores: ${detalle}`,
    exportIncompleto: (n: number): string => (n === 1 ? 'La exportación no está completa: 1 celda perdió texto o su fila quedó fuera.' : `La exportación no está completa: ${n} celdas perdieron texto o sus filas quedaron fuera.`),
    exportSinArchivo: (ids: string): string => `No están en la exportación porque sus archivos de mediciones no se pueden leer: ${ids}.`,
    abrir: 'KPIs',
    titulo: 'KPIs',
    proceso: 'Proceso',
    todos: 'Todos los procesos',
    cerrar: 'Cerrar',
    pendiente: 'Leyendo los KPI…',
    error: (detalle: string): string => `No se pueden mostrar los KPI: ${detalle}`,
    vacio: 'El catálogo todavía no tiene KPI.',
    vacioProceso: 'Ningún KPI aplica a este proceso.',
    procesoSinLeer: 'Este proceso no se pudo leer, así que no se sabe qué KPI le aplican.',
    columnas: { kpi: 'KPI', lugar: 'Lugar', valor: 'Valor', meta: 'Meta', estado: 'Estado', origen: 'Origen', fecha: 'Fecha', responsable: 'Responsable' },
    estado: { met: 'Cumple', near: 'Cerca', missed: 'No cumple' },
    sinEstado: 'Sin estado',
    sinValor: 'Sin valor',
    antiguo: {
      age: (fecha: string): string => `antiguo (${fecha})`,
      'model-changed': (): string => 'antiguo: el modelo cambió desde la ejecución',
      'scenario-changed': (): string => 'antiguo: el escenario cambió desde la ejecución',
    },
    cuentas: 'Cuenta por estado',
    antiguos: 'Antiguos',
    completo: 'Indicador completo',
    completoEn: 'Indicador completo, mostrado para',
    procesoAusente: (id: string): string => `${id} (el proceso no está en el repositorio)`,
    elementoAusente: (lugar: string): string => `${lugar} (no está en el diagrama)`,
    irA: (lugar: string): string => `Abrir ${lugar}`,
    abrirKpi: (nombre: string): string => `Ver los valores de ${nombre}`,
    fuentes: { manual: 'Manual', observed: 'Observado', simulated: 'Simulado' },
    sinFecha: 'fecha no registrada',
    corridaSinLeer: 'Una ejecución guardada de este proceso no se pudo leer, así que esta puede no ser la más reciente.',
    motivos: {
      unreadable: 'No se puede leer el archivo de mediciones',
      'no-measurement': 'Sin mediciones',
      conflict: 'La última fecha tiene valores distintos',
      'no-metric': 'El KPI no tiene métrica',
      'process-unreadable': 'No se leyó ningún vínculo y un proceso no se pudo leer',
      'not-linked': 'Ningún proceso ni elemento tiene este KPI',
      'wrong-level': 'La métrica no aplica a donde está vinculado el KPI',
      'no-scenario': 'El proceso no tiene ese escenario',
      'scenario-not-chosen': 'El proceso tiene varios escenarios y el KPI no nombra ninguno',
      'no-run': 'Sin ejecuciones guardadas',
      'not-in-run': 'La ejecución no tiene esa cifra para este elemento',
      'no-cost': 'El escenario de la ejecución no tiene costos',
      'not-entered': 'Al escenario le falta lo que mide la métrica',
      'no-observation': 'Ningún caso la observó',
      'unit-mismatch': 'La unidad no corresponde a la métrica',
      'other-unit': 'El último valor está en otra unidad',
      'no-target': 'El KPI no tiene meta',
      'no-direction': 'El KPI no tiene dirección',
      'no-tolerance': 'El KPI no tiene tolerancia',
    },
    mas: (vistos: number, total: number): string => `Mostrar más (${vistos} de ${total})`,
    ilegibles: (n: number, nombres: string): string => `${n === 1 ? '1 proceso no se pudo leer' : `${n} procesos no se pudieron leer`}: ${nombres}`,
    sinKpi: 'Mediciones sin KPI',
    mediciones: (n: number): string => (n === 1 ? '1 medición' : `${n} mediciones`),
    borrar: 'Eliminar…',
    borrarDe: (id: string): string => `Eliminar las mediciones de ${id}…`,
    confirmar: (n: number, id: string, deshacer: string): string =>
      `¿Eliminar ${n === 1 ? 'la medición' : `las ${n} mediciones`} de ${id}? Puedes recuperar${n === 1 ? 'la' : 'las'} con «${deshacer}».`,
    borrarSi: 'Eliminar mediciones',
    cambiado: 'Las mediciones cambiaron. Revísalas y confirma de nuevo.',
    yaNoEsta: 'No se eliminó nada: el proyecto cambió y ya no existen esas mediciones sin KPI.',
    avisos: (n: number): string => `Avisos (${n})`,
  },
  /** One KPI (#969): a series, its last value, its line and its values. */
  detalleKpi: {
    abrir: 'Valores e historial…',
    enCatalogo: 'Abrir en el catálogo',
    serie: 'Serie',
    ultimo: 'Último valor',
    linea: 'Línea',
    tituloLinea: (kpi: string, serie: string): string => `${kpi}, ${serie}: valores en el tiempo`,
    descripcion: (n: number, desde: string, ultimo: string, fecha: string, meta: string | null): string =>
      `${n === 1 ? `1 valor, del ${fecha}` : `${n} valores, del ${desde} al ${fecha}`}. Último valor de la línea: ${ultimo}, ${fecha}. ${meta === null ? 'Sin meta.' : `Meta: ${meta}.`}`,
    meta: (meta: string): string => `Meta ${meta}`,
    sinPuntos: 'No hay ningún valor que dibujar.',
    simuladoSinLinea: 'Un valor simulado no tiene historial ni línea.',
    fueraConflictos: (n: number): string => (n === 1 ? '1 fecha con valores distintos no está en la línea.' : `${n} fechas con valores distintos no están en la línea.`),
    fueraUnidad: (n: number): string => (n === 1 ? '1 valor en otra unidad no está en la línea.' : `${n} valores en otra unidad no están en la línea.`),
    fueraFuturos: (n: number): string => (n === 1 ? '1 valor con fecha futura no está en la línea.' : `${n} valores con fecha futura no están en la línea.`),
    anteriores: (n: number): string => (n === 1 ? '1 valor anterior no está en la línea.' : `${n} valores anteriores no están en la línea.`),
    valores: 'Valores, del más reciente al más antiguo',
    pasados: 'Valores pasados',
    sinMediciones: 'Esta serie no tiene mediciones.',
    columnas: { fecha: 'Fecha', valor: 'Valor', fuente: 'Origen', origen: 'Procedencia', notas: 'Notas' },
    marcas: { pasado: 'Valor pasado: ahora el KPI es simulado', conflicto: 'Conflicto: los valores de esta fecha son distintos', otraUnidad: 'En otra unidad', futuro: 'Fecha futura' },
    copias: 'Los valores viven en este archivo: dos copias editadas por separado no se juntan solas.',
    yaNoEsta: 'Este KPI ya no está en el catálogo.',
    otroProyecto: 'Se abrió otro proyecto. Cierra esta ventana.',
    sinResolver: 'No encontrado: este lugar no está en el diagrama o en el repositorio.',
  },
  /** The risk register (#782): a dialog from the File menu and ⌘K, all risks or those of the process on the canvas. */
  registroRiesgos: {
    abrir: 'Registro de riesgos…',
    titulo: 'Registro de riesgos',
    archivo: 'Registro de riesgos',
    cerrar: 'Cerrar',
    alcance: 'Alcance',
    todos: 'Todos los riesgos',
    esteProceso: 'Este proceso',
    pendiente: 'Leyendo los procesos…',
    vacio: 'No hay riesgos en este proyecto',
    vacioProceso: 'No hay riesgos ni controles en este proceso',
    riesgo: 'Riesgo',
    riesgos: 'Riesgos',
    responsable: 'Responsable',
    controles: 'Controles',
    inherente: 'Inherente',
    residual: 'Residual',
    evaluado: 'Evaluado',
    usadoEn: 'Usado en',
    elemento: 'Elemento',
    elProceso: 'El proceso',
    usoProceso: (proceso: string): string => `${proceso} — el proceso`,
    sinUso: 'Ningún proceso lo usa',
    sinEvaluar: 'Sin evaluar',
    incompleta: 'Incompleta',
    fueraDeEscala: 'Fuera de la escala',
    sinEscala: 'Sin escala elegida',
    sinNiveles: 'Escala sin niveles',
    escalaAusente: 'La escala no está en el catálogo',
    sinFecha: 'Sin fecha',
    abrirRiesgo: (riesgo: string): string => `Abrir ${riesgo} en el catálogo`,
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    masUsos: (vistos: number, total: number): string => `Mostrar más usos (${vistos} de ${total} a la vista)`,
    mas: (vistas: number, total: number): string => `Mostrar más (${vistas} de ${total} filas a la vista)`,
    ilegible: (proceso: string, motivo: string): string => `No se pudo leer ${proceso}, así que sus usos no aparecen: ${motivo}`,
    error: (detalle: string): string => `No se pudo construir el registro de riesgos: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar el registro de riesgos: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir enteras.`,
    sinDibujo: (elemento: string): string => `${elemento} no está dibujado en este diagrama, así que no se puede seleccionar.`,
    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
  },
  /** #1015: la vista SIPOC de un proceso. */
  sipoc: {
    abrir: 'SIPOC…',
    titulo: 'SIPOC',
    pendiente: 'Leyendo el proceso…',
    columnas: { suppliers: 'Proveedores', inputs: 'Entradas', tasks: 'Proceso', outputs: 'Salidas', customers: 'Clientes' },
    vacias: { suppliers: 'Sin proveedores', inputs: 'Sin entradas', tasks: 'Sin tareas', outputs: 'Sin salidas', customers: 'Sin clientes' },
    sinRelacion: 'Cada columna es una lista aparte: las entradas de columnas distintas no se corresponden entre sí.',
    sinCatalogo: 'Este proyecto no tiene catálogo, así que los id no se buscaron.',
    sinProcesos: 'Este archivo no contiene ningún proceso.',
    tipoAjeno: (tipo: string): string => (tipo === '' ? 'sin tipo: ni rol ni unidad' : `tipo ${tipo}: ni rol ni unidad`),
    tipoDesconocido: (tipo: string): string => (tipo === '' ? 'sin tipo' : `tipo desconocido ${tipo}`),
    dentroDe: (subproceso: string): string => `Dentro de ${subproceso}`,
    nombradoPor: (nombre: string): string => `Dónde se nombra ${nombre}`,
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    abrirSipoc: (proceso: string): string => `Abrir el SIPOC de ${proceso}`,
    alPanel: 'Abrir el panel del proceso',
    alPanelDe: (proceso: string): string => `Abrir el panel del proceso ${proceso}`,
    objetosDeDatos: (n: number): string => `Objetos y almacenes de datos dibujados que no se listan: ${n}.`,
    fuera: (n: number): string => `Referencias fuera de todo proceso, sin listar: ${n}.`,
    exportarCsv: 'Exportar CSV',
    csvOmite: (omitido: string): string => `Exportado. El CSV omite: ${omitido}.`,
    csvFuera: (n: number): string => `referencias fuera de todo proceso: ${n}`,
    csvDatos: (datos: string): string => `objetos y almacenes de datos sin listar: ${datos}`,
    ilegible: (motivo: string): string => `No se pudo leer este proceso, así que no hay tabla: ${motivo}`,
    error: (detalle: string): string => `No se pudo generar el SIPOC: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar el SIPOC: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir completas.`,
  },
  impacto: {
    abrir: 'Impacto',
    titulo: 'Impacto',
    tituloDe: (nombre: string): string => `Impacto de ${nombre}`,
    vista: 'Vista',
    lista: 'Lista',
    arbol: 'Árbol',
    pendiente: 'Calculando el impacto…',
    sinPersonas: 'Este informe nunca incluye personas, ni en pantalla ni en sus archivos.',
    parcial: (n: number): string => `${n === 1 ? 'No se pudo leer 1 proceso' : `No se pudieron leer ${n} procesos`}, así que este informe es parcial.`,
    sinResolver: (n: number): string => (n === 1 ? '1 llamada no resuelve a ningún proceso: puede faltar un proceso que llama.' : `${n} llamadas no resuelven a ningún proceso: pueden faltar procesos que llaman.`),
    ambiguas: (n: number): string => `Llamadas ocultas por un id BPMN compartido: ${n}. También podrían llamar al sujeto o a un proceso de la lista.`,
    nada: (n: number): string => `No se encontró nada en ${n === 1 ? '1 proceso' : `${n} procesos`}.`,
    grupos: { objects: 'Objetos', elements: 'Elementos', processes: 'Procesos', maps: 'Mapas' },
    elementosNota: 'Tareas, otros elementos y procesos completos.',
    direct: 'Directo',
    indirect: 'Indirecto',
    pasos: (n: number): string => `a ${n} pasos`,
    por: (nombre: string, como: string): string => `por ${nombre}, ${como}`,
    como: {
      unitRef: 'su unidad', parentRef: 'su unidad superior', ownerRef: 'su responsable', roleRefs: 'un rol que desempeña', dependsOnRefs: 'un sistema del que depende', componentRefs: 'uno de sus componentes', relatesTo: 'una entidad con la que se relaciona', evidenceRefs: 'su evidencia', controlRefs: 'uno de sus controles', scaleRef: 'su escala', 'responsibility:R': 'como responsable (R)', 'responsibility:A': 'como aprobador (A)', 'responsibility:C': 'como consultado (C)', 'responsibility:I': 'como informado (I)', systemRef: 'como sistema', documentRef: 'como documento', input: 'como entrada', output: 'como salida', riskRef: 'como riesgo', controlRef: 'como control', kpiRef: 'como KPI', 'supplier:role': 'como proveedor', 'supplier:unit': 'como proveedor', 'customer:role': 'como cliente', 'customer:unit': 'como cliente', 'uses:product': 'que ahí se usa', 'uses:data-entity': 'que ahí se usa', 'makes:product': 'que ahí se produce', 'makes:data-entity': 'que ahí se produce',
    },
    comoOtra: (relacion: string): string => `como ${relacion}`,
    porElProceso: 'por el proceso mismo',
    porElementos: (primero: string, resto: number): string => (resto === 0 ? `por su elemento ${primero}` : `por sus elementos: ${primero} y ${resto} más`),
    llama: (destino: string, desde: string): string => `llama a ${destino} desde ${desde}`,
    llamaDesde: (desde: string): string => `llama desde ${desde}`,
    ambigua: 'llamada ambigua',
    muestraProceso: (nombre: string): string => `muestra el proceso ${nombre}`,
    muestra: (nombre: string): string => `muestra ${nombre}`,
    yMas: (n: number): string => `y ${n} más`,
    masVias: (n: number): string => (n === 1 ? 'y 1 vía más' : `y ${n} vías más`),
    mapa: 'Nodo de mapa',
    ciclos: 'Ciclos',
    cicloLlamada: (desde: string, elemento: string, hacia: string): string => `${desde} llama a ${hacia} (${elemento})`,
    cicloObjeto: {
      unit: (desde: string, hacia: string): string => `${desde} está bajo ${hacia}`,
      system: (desde: string, hacia: string): string => `${desde} depende de ${hacia}`,
      product: (desde: string, hacia: string): string => `${desde} contiene ${hacia}`,
    },
    cortado: (nombre: string): string => `ciclo, cortado aquí: vuelve a ${nombre}`,
    cortadoMismo: 'ciclo, cortado aquí: vuelve a sí mismo',
    cortadoCon: (otro: string): string => `ciclo, cortado aquí: forma un ciclo con ${otro}`,
    filasDelArbol: (desde: number, hasta: number, total: number): string => `Filas ${desde}–${hasta} de ${total}`,
    anteriores: 'Filas anteriores',
    siguientes: 'Filas siguientes',
    abrirFichaProceso: (nombre: string): string => `Abrir la ficha del proceso ${nombre}`,
    alMapa: (nombre: string): string => `Abrir el mapa en ${nombre}`,
    error: (detalle: string): string => `No se pudo calcular el informe de impacto: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar el informe de impacto: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir completas.`,
  },
  fichaProceso: {
    abrir: 'Ficha del proceso…',
    titulo: 'Ficha del proceso',
    archivo: 'Ficha del proceso',
    cerrar: 'Cerrar',
    proceso: 'Proceso',
    exportarXlsx: 'Exportar XLSX',
    pendiente: 'Leyendo el proceso…',
    secciones: {
      kpis: 'KPI',
      roles: 'Roles',
      systems: 'Sistemas',
      documents: 'Documentos',
      inputs: 'Entradas',
      outputs: 'Salidas',
      risks: 'Riesgos',
      controls: 'Controles',
      calls: 'Llama a',
      calledBy: 'Llamado por',
    },
    ninguno: 'Ninguno',
    noEnCatalogo: 'no está en el catálogo',
    sinProceso: 'no existe ese proceso',
    ultimaCorrida: 'Última corrida',
    simulado: 'Simulado',
    sinSimular: 'Sin simular',
    escenario: 'Escenario',
    fechaDesconocida: 'fecha desconocida',
    replicaciones: 'Réplicas',
    cifras: {
      started: 'Casos iniciados',
      completed: 'Casos completados',
      inFlight: 'Casos en curso',
      cycleMean: 'Tiempo de ciclo medio',
      cycleP50: 'Tiempo de ciclo p50',
      cycleP90: 'Tiempo de ciclo p90',
      waitMean: 'Tiempo de espera medio',
      throughput: 'Rendimiento (por hora)',
      costPerCase: 'Costo por caso',
      totalCost: 'Costo total',
    },
    modeloCambio: 'El modelo cambió desde esta corrida',
    escenarioCambio: 'El escenario cambió desde esta corrida',
    detenida: 'Esta corrida se detuvo antes de terminar',
    abrirObjeto: (nombre: string): string => `Abrir ${nombre} en el catálogo`,
    abrirProceso: (nombre: string): string => `Abrir el proceso ${nombre}`,
    abrirEscenario: (nombre: string): string => `Abrir el escenario ${nombre}`,
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    mas: (vistas: number, total: number): string => `Mostrar más (${vistas} de ${total} filas visibles)`,
    ilegible: (motivo: string): string => `No se pudo leer este proceso, así que sus listas no se muestran: ${motivo}`,
    error: (detalle: string): string => `No se pudo armar la ficha del proceso: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar la ficha del proceso: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir completas.`,
  },
  /** The repository summary (#930): what is missing, by kind. */
  resumenRepositorio: {
    abrir: 'Resumen del repositorio',
    titulo: 'Resumen del repositorio',
    archivo: 'Resumen del repositorio',
    pendiente: 'Leyendo el repositorio…',
    total: (conHuecos: number, sinRevisar: number, total: number): string => `${conHuecos} de ${total} revisiones encontraron huecos${sinRevisar > 0 ? ` · ${sinRevisar} sin revisar` : ''}`,
    parcial: 'Parcial: no se pudieron leer todos los procesos',
    sinRevisar: { 'no-catalog': 'Sin revisar: no hay catálogo', 'unreadable-process': 'Sin revisar: un proceso no se pudo leer' },
    ilegibles: (n: number): string => `${n === 1 ? 'No se pudo leer 1 proceso' : `No se pudieron leer ${n} procesos`}, así que algunas revisiones son parciales o no se hicieron:`,
    abrirProceso: (nombre: string): string => `Abrir la ficha del proceso ${nombre}`,
    abrirNodo: (nodo: string, mapa: string): string => `Abrir el mapa ${mapa} en ${nodo}`,
    enMapas: (n: number): string => (n === 1 ? 'En 1 mapa' : `En ${n} mapas`),
    falta: (tipo: string, id: string): string => `Falta ${tipo === 'KPI' ? tipo : tipo.toLowerCase()}: ${id}`,
    proceso: 'Proceso',
    mapa: 'Mapa',
    sinLlamado: 'sin proceso elegido',
    enlace: { malformed: 'el enlace no se puede leer', process: 'su proceso no está', pool: 'ningún escenario tiene el pool' },
    evaluacion: (inherente: string, residual: string): string => `Inherente: ${inherente} · Residual: ${residual}`,
    secciones: {
      activitiesWithoutResponsible: {
        titulo: 'Actividades sin responsable',
        hacer: 'Dale a cada una una R en el RACI del elemento.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'actividad' : 'actividades'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay actividades que revisar' : `Sin huecos en ${m} ${m === 1 ? 'actividad' : 'actividades'}`),
      },
      unresolvedReferences: {
        titulo: 'Referencias a objetos que faltan',
        hacer: 'Añade al catálogo el objeto que falta, o apunta la referencia a uno que exista.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'referencia' : 'referencias'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay referencias que revisar' : `Sin huecos en ${m} ${m === 1 ? 'referencia' : 'referencias'}`),
      },
      unresolvedCalls: {
        titulo: 'Llamadas a procesos que faltan',
        hacer: 'Elige el proceso llamado en las propiedades del elemento.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'llamada' : 'llamadas'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay llamadas que revisar' : `Sin huecos en ${m} ${m === 1 ? 'llamada' : 'llamadas'}`),
      },
      unresolvedPoolLinks: {
        titulo: 'Enlaces de pool rotos',
        hacer: 'Corrige el enlace en el detalle del rol, en el catálogo.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'enlace de pool' : 'enlaces de pool'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay enlaces de pool que revisar' : `Sin huecos en ${m} ${m === 1 ? 'enlace de pool' : 'enlaces de pool'}`),
      },
      unresolvedMapTargets: {
        titulo: 'Nodos de mapa que no llevan a nada',
        hacer: 'Apunta el nodo a un proceso o mapa que exista.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'enlace de mapa' : 'enlaces de mapa'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay enlaces de mapa que revisar' : `Sin huecos en ${m} ${m === 1 ? 'enlace de mapa' : 'enlaces de mapa'}`),
      },
      unusedObjects: {
        titulo: 'Objetos sin uso',
        hacer: 'Roles, unidades, sistemas, documentos, riesgos, controles, productos y entidades de datos que nada usa: úsalos, o elimínalos en el catálogo.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'objeto' : 'objetos'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay objetos que revisar' : `Sin huecos en ${m} ${m === 1 ? 'objeto' : 'objetos'}`),
      },
      risksWithoutControl: {
        titulo: 'Riesgos sin control',
        hacer: 'Enlaza un control a cada riesgo.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'riesgo' : 'riesgos'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay riesgos que revisar' : `Sin huecos en ${m} ${m === 1 ? 'riesgo' : 'riesgos'}`),
      },
      elementsWithUncontrolledRisk: {
        titulo: 'Elementos con un riesgo sin control',
        hacer: 'Añade un control al elemento, o a su riesgo.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'elemento con riesgo' : 'elementos con riesgo'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay elementos con riesgo' : `Sin huecos en ${m} ${m === 1 ? 'elemento con riesgo' : 'elementos con riesgo'}`),
      },
      risksWithoutAssessment: {
        titulo: 'Riesgos sin evaluar',
        hacer: 'Dale a cada riesgo su probabilidad e impacto inherentes.',
        huecos: (n: number, m: number): string => `${n} de ${m} ${m === 1 ? 'riesgo' : 'riesgos'}`,
        sinHuecos: (m: number): string => (m === 0 ? 'No hay riesgos que revisar' : `Sin huecos en ${m} ${m === 1 ? 'riesgo' : 'riesgos'}`),
      },
    },
    error: (detalle: string): string => `No se pudo construir el resumen del repositorio: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar el resumen del repositorio: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir completas.`,
  },
  /** The object card (#929): a read view of one catalog object. */
  fichaObjeto: {
    abrir: 'Abrir ficha',
    comando: (nombre: string): string => `Ficha del objeto: ${nombre}`,
    titulo: 'Ficha del objeto',
    archivo: 'Ficha del objeto',
    volver: 'Atrás',
    editar: 'Editar en el catálogo',
    incluirPersonas: 'Incluir nombres de personas',
    pendiente: 'Leyendo el repositorio…',
    sinDescripcion: 'Sin descripción',
    secciones: {
      references: 'Referencias',
      assessment: 'Evaluación',
      holders: 'Quién lo desempeña',
      poolLinks: 'Pools de recursos',
      processUses: 'Usado en procesos',
      objectUses: 'Usado por otros objetos',
      mapUses: 'En mapas',
      unreadable: 'Puede usarse allí',
    },
    grupo: (nombre: string): string => `Grupo: ${nombre}`,
    sinUso: 'Este objeto no se usa.',
    sinUsoLegible: 'No se encontraron usos en los procesos que se pudieron leer.',
    noLegible: 'no se pudo leer el proceso',
    sinResolver: 'no encontrado',
    ubicado: 'Ubicado',
    estado: 'Estado',
    probabilidad: 'Probabilidad',
    impacto: 'Impacto',
    puntaje: 'Puntaje',
    abrirFicha: (nombre: string): string => `Abrir la ficha de ${nombre}`,
    noEsta: 'Este objeto ya no está en el catálogo.',
    error: (detalle: string): string => `No se pudo construir la ficha del objeto: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar la ficha del objeto: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir completas.`,
  },
  /** El mapa de calor de riesgos (#785): un diálogo del menú Archivo y ⌘K. */
  mapaRiesgos: {
    abrir: 'Mapa de calor de riesgos…',
    titulo: 'Mapa de calor de riesgos',
    archivo: 'Mapa de calor de riesgos',
    cerrar: 'Cerrar',
    escala: 'Escala',
    base: 'Evaluación',
    opciones: { inherent: 'Inherente', residual: 'Residual' },
    bases: { inherent: 'inherente', residual: 'residual' },
    leyenda: (escala: string, base: string): string => `${escala} — ${base}`,
    esquina: 'Probabilidad \\ Impacto',
    sinEscalas: 'Aún no hay ninguna escala de riesgo. Cree una en el catálogo.',
    abrirCatalogo: 'Abrir el catálogo',
    sinRejilla: (escala: string): string => `${escala} no tiene niveles, así que no hay rejilla que mostrar.`,
    sinEvaluar: (n: number): string => `Sin evaluar (${n})`,
    noColocables: (n: number): string => `No se pueden colocar (${n})`,
    escalaAusente: (n: number): string => `La escala no está en el catálogo (${n})`,
    fueraDeEscala: 'fuera de la escala',
    incompleta: (base: string): string => `${base} incompleta`,
    sinEscala: 'sin escala elegida',
    sinNiveles: 'en una escala sin niveles',
    abrirRiesgo: (riesgo: string): string => `Abrir ${riesgo} en el catálogo`,
    mas: (vistos: number, total: number): string => `Mostrar más (${vistos} de ${total} riesgos a la vista)`,
    errorExportar: (detalle: string): string => `No se pudo exportar el mapa de calor: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir enteras.`,
    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
  },
  matrizRiesgos: {
    abrir: 'Matriz riesgo–control…',
    titulo: 'Matriz riesgo–control',
    archivo: 'Matriz riesgo–control',
    cerrar: 'Cerrar',
    pestanaMatriz: 'Matriz',
    pestanaCobertura: 'Cobertura',
    nota: 'Un control que aparece aquí está previsto para el riesgo; eso no dice nada sobre si funciona.',
    pendiente: 'Leyendo los procesos…',
    vacio: 'No hay riesgos ni controles en este proyecto',
    ninguno: 'Ninguno',
    riesgo: 'Riesgo',
    riesgos: 'Riesgos',
    controles: 'Controles',
    fueraDelCatalogo: 'Controles que no están en el catálogo',
    aborda: 'aborda',
    nRiesgos: (n: number): string => `${n} ${n === 1 ? 'riesgo' : 'riesgos'}`,
    nControles: (n: number): string => `${n} ${n === 1 ? 'control' : 'controles'}`,
    rangoRiesgos: (desde: number, hasta: number, total: number): string => `Riesgos ${desde}–${hasta} de ${total}`,
    rangoControles: (desde: number, hasta: number, total: number): string => `Controles ${desde}–${hasta} de ${total}`,
    riesgosAntes: 'Riesgos anteriores',
    riesgosDespues: 'Riesgos siguientes',
    controlesAntes: 'Controles anteriores',
    controlesDespues: 'Controles siguientes',
    demasiada: (riesgos: number, controles: number): string => `La matriz no se dibuja: ${riesgos} riesgos por ${controles} controles es demasiado grande. Las listas de cobertura están completas.`,
    sinControles: (n: number): string => `Riesgos sin controles (${n})`,
    sinRiesgos: (n: number): string => `Controles sin riesgos (${n})`,
    sinControl: (n: number): string => `Riesgos sin control en el mismo elemento (${n})`,
    sinControlAlMenos: (n: number): string => `Riesgos sin control en el mismo elemento (al menos ${n}, incompleta)`,
    elProceso: 'el proceso',
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    abrirRiesgo: (riesgo: string): string => `Abrir ${riesgo} en el catálogo`,
    abrirControl: (control: string): string => `Abrir ${control} en el catálogo`,
    mas: (vistas: number, total: number): string => `Mostrar más (${vistas} de ${total} a la vista)`,
    ilegible: (proceso: string, motivo: string): string => `No se pudo leer ${proceso}, así que esta lista no está completa: ${motivo}`,
    error: (detalle: string): string => `No se pudo construir la matriz riesgo–control: ${detalle}`,
    errorExportar: (detalle: string): string => `No se pudo exportar la matriz riesgo–control: ${detalle}`,
    incompleto: (celdas: number): string => `Exportado, pero ${celdas} celda(s) no se pudieron escribir enteras.`,
    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
  },
  arbolProcesos: {
    abrir: 'Árbol de procesos…',
    titulo: 'Árbol de procesos',
    cerrar: 'Cerrar',
    pendiente: 'Leyendo los procesos…',
    error: (detalle: string): string => `No se pudo construir el árbol de procesos: ${detalle}`,
    ciclo: 'ciclo',
    cicloNota: 'Ya está más arriba en esta rama: no se despliega.',
    llamadoDesde: 'Llamado desde',
    irA: (elemento: string, proceso: string): string => `Ir a ${elemento} en ${proceso}`,
    abrirProceso: 'Abrir',
    usadoEn: 'Se usa en',
    sinLlamadas: 'Ningún proceso lo llama',
    soloEnCiclo: 'Solo lo llaman procesos que están debajo de él, en un ciclo.',
    sinResolver: 'Llamadas sin resolver',
    sinDestino: 'sin proceso llamado',
    noExiste: (destino: string): string => `«${destino}» no es un proceso de este proyecto`,
    arbolTruncado: 'El árbol es demasiado grande para mostrarlo entero: las ramas marcadas «cortada» llaman a procesos que no se muestran.',
    cortado: 'cortada',
    rutasTruncadas: 'Solo se muestran las rutas más cortas: hay más.',
    enMapas: 'En mapas',
    enNingunMapa: 'No está en ningún mapa',
    ilegible: (motivo: string): string => `Lila no puede leerlo o reescribirlo: ${motivo}`,
    llamadaIlegible: (proceso: string, motivo: string): string => `Lila no puede leer o reescribir ${proceso}: ${motivo}`,
    ilegibles: (n: number): string => `Lila no puede leer o reescribir ${n === 1 ? '1 proceso' : `${n} procesos`}; en cada uno se dice por qué.`,
  },
  organigrama: {
    abrir: 'Organigrama…',
    titulo: 'Organigrama',
    cerrar: 'Cerrar',
    jefe: 'Jefatura',
    desempena: (roles: string): string => `Desempeña: ${roles}`,
    reportaA: (puestos: string): string => `Reporta a: ${puestos}`,
    yOtros: (n: number): string => `y ${n} más`,
    puestosSinUnidad: 'Puestos sin unidad',
    personasSinPuesto: 'Personas sin puesto',
    sinPuestos: 'Todavía no hay puestos: añádelos en el catálogo.',
    vacio: 'Todavía no hay nada que mostrar.',
  },
  /** #807: the tables as keyboard grids: why a cell cannot be edited, and what the live region says. */
  tabla: {
    identidad: 'Identidad: nunca se edita',
    mostradoDe: (campo: string): string => `Se muestra desde ${campo}`,
    adjuntoEnPanel: 'Se fija en el panel del catálogo',
    atributosEnPanel: 'Se edita en el panel del catálogo',
    delDiagrama: 'Se muestra desde el diagrama',
    abrirParaEditar: (proceso: string): string => `Abre ${proceso} para editarlo`,
    noAplica: 'No aplica a esta fila',
    guardado: (columna: string, fila: string): string => `Guardado: ${columna} de ${fila}`,
    editor: (columna: string, fila: string): string => `${columna} de ${fila}`,
    descartada: (columna: string, fila: string): string => `Sin guardar: se descartó tu edición de ${columna} de ${fila}.`,
    pendiente: (columna: string, fila: string): string => `Tu edición de ${columna} de ${fila} no está guardada: pulsa Enter para guardarla o Esc para descartarla primero.`,
    ninguno: 'Ninguno',
    masOpciones: (n: number): string => `${n} más: escribe para acotar la lista`,
    deshecho: 'Cambio del catálogo deshecho.',
    noDeshecho: 'No se deshizo el cambio del catálogo.',
    nadaQueDeshacer: 'No hay ningún cambio del catálogo que deshacer.',
    sinRehacer: 'Los cambios del catálogo no se pueden rehacer.',
    enPropiedades: 'Se elige en Propiedades',
    evaluacionEnFormulario: 'Se evalúa en el formulario del riesgo, en el panel del catálogo',
    escalaEnFormulario: 'Se edita en el formulario de la escala de riesgo, en el panel del catálogo',
    poolsEnFormulario: 'Se edita en el formulario del rol, en el panel del catálogo',
    banda: (nombre: string, desde: number): string => `${nombre} desde ${desde}`,
    enColumnasAtributo: 'Se edita en las columnas de atributos',
    idsSinCatalogo: 'Sin catálogo: escribe los ids en la columna de id',
    noAplicaA: (categoria: string): string => `No aplica a ${categoria}`,
    categorias: { task: 'tareas', gateway: 'compuertas', event: 'eventos', subProcess: 'subprocesos', lane: 'pools y carriles', process: 'procesos' },
    tipoDesconocido: (tipo: string): string => `Tipo de atributo desconocido: ${tipo}`,
    porDefecto: 'por defecto',
    elegirFecha: (columna: string): string => `Elegir una fecha para ${columna}`,
    pistaFecha: 'AAAA-MM-DD',
    elegidos: (lista: string): string => `Elegidos: ${lista}`,
    deshechoLienzo: 'Cambio del diagrama deshecho.',
    rehechoLienzo: 'Cambio del diagrama rehecho.',
    nadaQueDeshacerLienzo: 'No hay nada que deshacer en el diagrama.',
    nadaQueRehacerLienzo: 'No hay nada que rehacer en el diagrama.',
    tipos: { role: 'rol', unit: 'unidad', system: 'sistema', document: 'documento', position: 'puesto', person: 'persona', 'risk-scale': 'escala de riesgo', risk: 'riesgo', control: 'control', kpi: 'KPI', product: 'producto', 'data-entity': 'entidad de datos' } as Record<string, string>,
    motivo: {
      revision: (nombre: string, esperada: number, actual: number): string =>
        `${nombre} cambió desde que empezaste a editar (revisión ${esperada} → ${actual}). Tu texto se conserva: Enter lo aplica a la versión actual, Esc lo descarta.`,
      noEsId: (tipo: string, columna: string): string => `No es un id: elige el objeto de tipo ${tipo} por su nombre en la columna ${columna}.`,
      sinReferencia: (tipo: string, id: string): string => `Ningún objeto de tipo ${tipo} tiene el id ${id}.`,
      cicloComponentes: 'Un componente de este producto es el propio producto o lo contiene: cerraría un ciclo de componentes.',
      dependeDeSi: (sistema: string): string => `${sistema} no puede depender de sí mismo.`,
      ciclo: (unidad: string, padre: string): string => `${padre} es ${unidad} o está debajo de ella: como su padre cerraría un ciclo.`,
      sinOpcion: (texto: string): string => `Nada coincide con «${texto}»: elige una opción de la lista.`,
      noExiste: 'Este objeto ya no está en el catálogo.',
      noAplicado: 'El catálogo cambió mientras tanto: no se escribió nada. Enter lo intenta de nuevo.',
      otro: (detalle: string): string => `Sin guardar: ${detalle}`,
      sinReferenciaOtroTipo: (tipo: string, id: string, otro: string): string => `Ningún objeto de tipo ${tipo} tiene el id ${id}: es de un objeto de tipo ${otro}.`,
      repetida: (tipo: string, id: string): string => `${id} aparece dos veces: cada ${tipo} va una sola vez.`,
      listaInvalida: 'No es una lista de ids: sepáralos con «;» o escribe un arreglo JSON de ids.',
      relacionRepetida: 'La misma relación aparece dos veces: la misma entidad con las mismas palabras.',
      control: (codigo: string): string => `El texto tiene un carácter que un archivo BPMN no admite (${codigo}): quítalo.`,
      sinElemento: 'Este elemento ya no está en el diagrama: no se escribió nada.',
      otraLectura: 'El proyecto se volvió a leer después de esta fila: no se escribió nada.',
      noEsBooleano: 'Escribe TRUE o FALSE, o déjala vacía.',
      noEsOpcion: (valores: string): string => `Escribe uno de estos: ${valores}.`,
      variosValores: 'Varios valores: una celda de atributo admite uno. No se escribió nada.',
    },
    /** #811: cambios en bloque (pegar, rellenar hacia abajo, vaciar, un texto en todas las celdas elegidas): todo o nada. */
    lote: {
      titulo: 'Celdas rechazadas',
      cerrar: 'Cerrar la lista',
      rechazadas: (n: number): string => `${n === 1 ? '1 celda no pudo' : `${n} celdas no pudieron`} tomar su valor: no se escribió nada.`,
      rechazo: (fila: string, columna: string, motivo: string): string => `${fila} · ${columna}: ${motivo}`,
      soloLectura: 'Esta celda es de solo lectura.',
      noCabe: (alto: number, ancho: number, filas: number, columnas: number): string =>
        `No se pegó nada: el portapapeles tiene ${alto} × ${ancho} celdas (filas × columnas) y desde esta celda caben ${filas} × ${columnas}.`,
      vacio: 'Nada que pegar: el portapapeles no tiene texto.',
      ocupado: 'Espera: el último cambio aún se está escribiendo.',
      guardadas: (n: number): string => `Guardado: ${n === 1 ? '1 celda' : `${n} celdas`}.`,
      companeras: (n: number): string => `${n === 1 ? 'Se ignoró 1 celda de nombre' : `Se ignoraron ${n} celdas de nombre`}: pega los ids en la columna de id.`,
      intactas: (n: number): string => `${n === 1 ? '1 celda de solo lectura quedó' : `${n} celdas de solo lectura quedaron`} como estaba${n === 1 ? '' : 'n'}.`,
      /** Una celda de catálogo pegada con un carácter de control (las celdas del catálogo son texto JSON, no BPMN). */
      controlCatalogo: (codigo: string): string => `El texto tiene un carácter de control (${codigo}): quítalo.`,
      /** Un id guardado con espacios alrededor, copiado al rellenar o con ⌘Enter: al escribirlo se recortaría, así que se rechaza. */
      espacios: (id: string): string => `El id ${JSON.stringify(id)} tiene espacios alrededor: solo puede quedarse en la fila que lo tiene.`,
      verLista: 'No se guardó: mira las celdas rechazadas bajo la tabla.',
      unaLinea: 'No se pegó: esta celda admite una sola línea. Pulsa Esc y pega sobre la celda para llenar varias.',
      noAplicado: 'No se escribió nada: el cambio se rechazó o el catálogo cambió mientras tanto.',
    },
  },
  tablas: {
    abrir: 'Tablas…',
    titulo: 'Tablas',
    cerrar: 'Cerrar',
    elementos: 'Elementos',
    pendiente: 'Leyendo los procesos…',
    error: (detalle: string): string => `No se pudieron construir las tablas: ${detalle}`,
    vacio: 'Aún no hay ninguno.',
    sinCatalogo: 'Este proyecto no tiene catálogo: es un proyecto de versión 1 o 2.',
    sinElementos: 'No hay elementos en este alcance.',
    sinCoincidencias: 'Ninguna fila coincide con el filtro.',
    filtrar: 'Filtrar la tabla',
    pistaFiltrar: 'Filtrar',
    columnas: 'Columnas',
    columnasVisibles: 'Columnas visibles',
    filas: (n: number, total: number): string => (n === total ? (n === 1 ? '1 fila' : `${n} filas`) : `${n} de ${total} filas`),
    exportarCsv: 'Exportar CSV',
    exportarXlsx: 'Exportar XLSX',
    celda: (fila: string, columna: string): string => `${fila} (${columna})`,
    filaElemento: (proceso: string, elemento: string): string => `${proceso} › ${elemento}`,
    yMas: (n: number): string => `y ${n} más`,
    informePerdidas: (n: number, ejemplos: string): string =>
      `${n === 1 ? '1 celda perdió' : `${n} celdas perdieron`} caracteres que una hoja de cálculo no admite: ${ejemplos}.`,
    informeLargas: (n: number, ejemplos: string): string =>
      `${n === 1 ? '1 celda pasa' : `${n} celdas pasan`} de 32.767 caracteres: ${n === 1 ? 'su fila quedó' : 'sus filas quedaron'} fuera: ${ejemplos}.`,
    exportadoConPersonas: (aviso: string): string => `Se exportaron personas. ${aviso}`,
    importar: 'Importar Excel/CSV…',
    importacion: {
      titulo: 'Importar Excel/CSV',
      archivo: 'Archivo de hoja de cálculo (.xlsx o .csv)',
      tipoCsv: 'Tipo de los objetos del CSV',
      leyendo: 'Leyendo el archivo…',
      error: (detalle: string): string => `No se pudo importar el archivo: ${detalle}`,
      crearConIds: 'Crear los objetos con los ids del archivo',
      cuentas: (actualizar: number, crear: number, igual: number, rechazadas: number): string =>
        [
          actualizar > 0 ? `${actualizar} por actualizar` : '',
          crear > 0 ? `${crear} por crear` : '',
          igual > 0 ? `${igual} sin cambios` : '',
          rechazadas > 0 ? `${rechazadas} sin importar` : '',
        ].filter((p) => p !== '').join(', '),
      sinCambios: (cuentas: string): string => `Nada que cambiar${cuentas === '' ? '' : ` (${cuentas})`}.`,
      nadaQueAplicar: (cuentas: string): string => `No se aplicará nada (${cuentas}): se rechazaron todas las filas con cambios. Corrige el archivo e impórtalo de nuevo.`,
      parcial: 'Aplicar solo aplica las filas por crear o actualizar; las filas sin importar no cambian nada.',
      aplicar: 'Aplicar',
      nadaQueCambiar: 'Nada que cambiar',
      cancelar: 'Cancelar',
      cerrar: 'Cerrar',
      filas: 'Filas del archivo',
      columnas: { donde: 'Fila', accion: 'Acción', objeto: 'Objeto', detalle: 'Cambio o motivo' },
      acciones: { create: 'Crear', update: 'Actualizar', refused: 'Sin importar' },
      donde: (hoja: string, fila: number): string => `${hoja}, fila ${fila}`,
      rechazada: (hoja: string, fila: number, columna: string | null, texto: string): string =>
        `Hoja ${hoja}, fila ${fila}${columna === null ? '' : `, columna ${columna}`}: ${texto}`,
      hojasIgnoradas: (hojas: string): string => `Hojas que no se leen: ${hojas}.`,
      columnasIgnoradas: (columnas: string): string => `Columnas ignoradas: ${columnas}.`,
      repetidos: (n: number, nombres: string): string =>
        `${n === 1 ? '1 fila sin id crea un objeto con un nombre que ya existe' : `${n} filas sin id crean objetos con nombres que ya existen`}: ${nombres}. Aplicar ${n === 1 ? 'agrega un segundo' : 'los agrega otra vez'}; para actualizar ${n === 1 ? 'el que ya tienes' : 'los que ya tienes'}, llena la columna del id.`,
      companeras: (celdas: string): string => `Los cambios en las columnas de nombre se ignoran; edita la columna del id: ${celdas}.`,
      adjuntos: (celdas: string): string => `Los cambios en las columnas del adjunto se ignoran: una importación nunca cambia un adjunto: ${celdas}.`,
      sinColumnaId: (hojas: readonly string[]): string =>
        `${hojas.length === 1 ? 'La hoja' : 'Las hojas'} ${hojas.map((h) => `«${h}»`).join(', ')} no ${hojas.length === 1 ? 'tiene' : 'tienen'} columna «id», así que sus filas no se pueden emparejar con el catálogo. Activa Ajustes → Avanzado, vuelve a exportar la tabla (así incluye las columnas de id) e importa ese archivo.`,
      caducado: 'El catálogo cambió después de leer el archivo: impórtalo de nuevo para aplicarlo.',
      resumen: (actualizados: number, creados: number, noImportadas: number): string => {
        const objetos = actualizados > 0 && creados > 0 ? `${actualizados} ${actualizados === 1 ? 'objeto actualizado' : 'objetos actualizados'}, ${creados} ${creados === 1 ? 'creado' : 'creados'}`
          : actualizados > 0 ? `${actualizados} ${actualizados === 1 ? 'objeto actualizado' : 'objetos actualizados'}`
            : `${creados} ${creados === 1 ? 'objeto creado' : 'objetos creados'}`;
        return noImportadas === 0 ? `${objetos}.` : `${objetos}; ${noImportadas} ${noImportadas === 1 ? 'fila sin importar' : 'filas sin importar'}.`;
      },
      motivos: {
        celda: (detalle: string): string => `Esta celda no se puede leer como valor de su columna: ${detalle}`,
        idDesconocido: (id: string): string => `Ningún objeto tiene el id «${id}». Para crearlo con ese id, marca «Crear los objetos con los ids del archivo».`,
        idNoCreable: (id: string, detalle: string): string => `Ningún objeto tiene el id «${id}», y no se puede crear con él: ${detalle}`,
        sinReferencia: (campo: string, valor: string): string => `${campo} «${valor}» no es un objeto del tipo correcto en el catálogo, ni uno que cree esta importación.`,
        invalido: (detalle: string): string => `Esta fila no se importó: ${detalle}`,
        soloLectura: 'Este objeto es de un tipo de una versión más nueva de Lila: no se puede cambiar aquí.',
        sinProceso: (ids: string): string => `Un enlace a grupo de recursos nombra un proceso que este repositorio no tiene: ${ids}.`,
        revision: (exportada: string, actual: string): string =>
          `Esta fila se exportó en la revisión ${exportada}, pero el objeto ya está en la revisión ${actual}: vuelve a exportar y repite el cambio.`,
        cicloComponentes: 'Un componente de este producto es el propio producto o lo contiene: cerraría un ciclo de componentes.',
        cicloPadre: (unidad: string): string => `La nueva unidad superior, ${unidad}, es esta unidad o una que está debajo de ella: cerraría un ciclo de unidades.`,
      },
    },
    encabezados: {
      id: 'Id', name: 'Nombre', description: 'Descripción', revision: 'Revisión', attributes: 'Atributos',
      unitRef: 'Unidad (id)', 'unitRef.name': 'Unidad', parentRef: 'Unidad superior (id)', 'parentRef.name': 'Unidad superior', external: 'Externa',
      ownerRef: 'Propietario (id)', 'ownerRef.name': 'Propietario', url: 'URL', dependsOnRefs: 'Depende de (ids)', 'dependsOnRefs.name': 'Depende de', 'attachment.name': 'Adjunto', 'attachment.size': 'Tamaño del adjunto (bytes)',
      process: 'Proceso', type: 'Tipo', lane: 'Carril', subprocess: 'Subproceso', documentation: 'Documentación',
      R: 'Responsable (id)', 'R.name': 'Responsable (R)', A: 'Aprobador (id)', 'A.name': 'Aprobador (A)',
      C: 'Consultado (id)', 'C.name': 'Consultado (C)', I: 'Informado (id)', 'I.name': 'Informado (I)',
      systemRef: 'Sistemas (id)', 'systemRef.name': 'Sistemas', documentRef: 'Documentos (id)', 'documentRef.name': 'Documentos',
      riskRef: 'Riesgos (id)', 'riskRef.name': 'Riesgos', controlRef: 'Controles (id)', 'controlRef.name': 'Controles',
      kpiRef: 'KPI (id)', 'kpiRef.name': 'KPI', input: 'Entradas (id)', 'input.name': 'Entradas', output: 'Salidas (id)', 'output.name': 'Salidas',
      uses: 'Usa (id)', 'uses.name': 'Usa', makes: 'Produce (id)', 'makes.name': 'Produce',
      calls: 'Llama a', next: 'Siguiente',
      roleRefs: 'Roles que ejerce (id)', 'roleRefs.name': 'Roles que ejerce', head: 'Encabeza su unidad', positionRefs: 'Puestos que ocupa (id)', 'positionRefs.name': 'Puestos que ocupa',
      poolLinks: 'Grupos de recursos', likelihoodLevels: 'Niveles de probabilidad', impactLevels: 'Niveles de impacto', bands: 'Bandas',
      controlRefs: 'Controles (id)', 'controlRefs.name': 'Controles', scaleRef: 'Escala (id)', 'scaleRef.name': 'Escala',
      inherentLikelihood: 'Probabilidad inherente', inherentImpact: 'Impacto inherente', residualLikelihood: 'Probabilidad residual', residualImpact: 'Impacto residual',
      assessedOn: 'Evaluado el', kind: 'Tipo de control', method: 'Método', frequency: 'Frecuencia', key: 'Control clave', evidenceRefs: 'Evidencia (id)', 'evidenceRefs.name': 'Evidencia', componentRefs: 'Componentes (id)', 'componentRefs.name': 'Componentes', dataFields: 'Campos de datos', relatesTo: 'Relaciones', 'relatesTo.name': 'Entidades relacionadas',
      unit: 'Unidad', target: 'Meta', tolerance: 'Tolerancia', direction: 'Sentido', source: 'Fuente', metric: 'Métrica', scenario: 'Escenario',
    },
  },
  /** #970: entering, correcting, deleting and relabelling the values of a KPI (RM-05 § 4). */
  valoresKpi: {
    titulo: 'Registrar, eliminar y reetiquetar valores',
    agregar: 'Agregar un valor…',
    nuevo: 'Valor nuevo',
    corregir: 'Corregir un valor',
    acciones: 'Acciones',
    corregirFila: 'Corregir…',
    corregirDe: (valor: string): string => `Corregir el valor de ${valor}…`,
    eliminarFila: 'Eliminar…',
    eliminarDe: (valor: string): string => `Eliminar el valor de ${valor}…`,
    fecha: 'Fecha',
    valor: 'Valor',
    lugar: 'Lugar',
    otroLugar: 'Otro proceso o elemento…',
    proceso: 'Proceso',
    elemento: 'Elemento',
    procesoCompleto: 'El proceso completo',
    elegir: 'Elige…',
    sinElementos: 'El diagrama de este proceso no se puede leer, así que sus elementos no aparecen.',
    fuente: 'Origen',
    fuentes: { manual: 'Manual: lo valoró una persona', observed: 'Observado: se midió en la operación' },
    origen: 'Procedencia (opcional)',
    origenNota: 'De dónde sale el número: un informe, un sistema, una encuesta. Viaja con cada copia del archivo, así que no es el lugar para el nombre de una persona.',
    futura: 'Esta fecha es posterior a hoy. No será el último valor ni estará en la línea hasta ese día.',
    guardado: (n: number): string => (n === 1 ? 'Guardado ahora; se reemplaza cuando guardes' : `Guardado ahora para esta fecha: ${n} valores distintos; se reemplazan todos cuando guardes`),
    /** #970: the value corrected was in another unit than the KPI's. */
    cambiaUnidad: (de: string | null, a: string | null): string =>
      `Este valor está guardado ${de === null ? 'sin unidad' : `en «${de}»`}. Al guardar la corrección también ${a === null ? 'se quita su unidad' : `cambia su unidad a «${a}»`}; el número no se convierte.`,
    registrar: 'Registrar',
    guardar: 'Guardar la corrección',
    fechaInvalida: 'No se registró: escribe una fecha completa que exista.',
    valorInvalido: 'No se registró: escribe un número, con punto para los decimales.',
    lugarSinElegir: 'No se registró: elige el proceso que mide.',
    origenLargo: (n: number): string => `No se registró: la procedencia tiene ${n} caracteres y admite como máximo 200.`,
    reemplazar: (fecha: string, n: number): string =>
      (n === 1 ? `Ya hay otro valor para ${fecha}. ¿Reemplazarlo?` : `Ya hay otros ${n} valores para ${fecha}. ¿Reemplazarlos todos por uno?`),
    yaNoEsta: 'El valor que corregías ya no está guardado. ¿Registrar este como nuevo?',
    seDescarta: 'Se descarta',
    queda: 'Queda',
    reemplazarSi: 'Reemplazar',
    conservar: 'No reemplazar',
    cambiado: 'Lo guardado cambió. Revísalo y confirma de nuevo.',
    registrado: (fecha: string, valor: string): string => `Registrado: ${valor}, ${fecha}.`,
    sinCambio: 'Ese valor ya estaba registrado. No cambió nada.',
    ocupado: 'No se escribió nada: se está leyendo o guardando un archivo. Inténtalo de nuevo cuando termine.',
    sinRegistrar: 'Lo que escribiste no está registrado. Regístralo, o repite la acción para descartarlo.',
    sinRegistrarCerrar: 'Lo que escribiste no está registrado. Regístralo, o cierra de nuevo para descartarlo.',
    eliminarTodos: (n: number): string => `Eliminar todos los valores del KPI (${n})…`,
    confirmarEliminar: (n: number, fecha: string, lugar: string): string =>
      (n === 1 ? `¿Eliminar el valor de ${fecha}? ${lugar}.` : `¿Eliminar los ${n} valores de ${fecha}? ${lugar}.`),
    confirmarTodos: (n: number): string => (n === 1 ? '¿Eliminar el único valor de este KPI?' : `¿Eliminar los ${n} valores de este KPI, los de todas las series?`),
    eliminarSi: (n: number): string => (n === 1 ? 'Eliminar el valor' : `Eliminar ${n} valores`),
    eliminados: (n: number, deshacer: string): string => `${n === 1 ? '1 valor eliminado' : `${n} valores eliminados`}. Puedes recuperar${n === 1 ? 'lo' : 'los'} con «${deshacer}».`,
    nadaCambio: 'No se cambió nada: esos valores ya no están.',
    reetiquetar: (n: number, de: string | null, a: string | null): string =>
      `${n === 1 ? '1 valor' : `${n} valores`} ${de === null ? 'sin unidad' : `en «${de}»`}: ${a === null ? 'quitar la unidad' : `cambiar la unidad a «${a}»`}…`,
    confirmarReetiquetar: (n: number, de: string | null, a: string | null): string =>
      `¿${a === null ? 'Quitar la unidad' : 'Cambiar el texto de la unidad'} ${de === null ? '(ninguna)' : `«${de}»`}${a === null ? '' : ` a «${a}»`} en ${n === 1 ? '1 valor' : `${n} valores`}? Los números no se convierten: se quedan como están.`,
    reetiquetarSi: 'Cambiar solo la unidad',
    reetiquetados: (n: number, deshacer: string): string => `Se cambió la unidad en ${n === 1 ? '1 valor' : `${n} valores`}; no cambió ningún número. «${deshacer}» recupera la unidad anterior.`,
    /** Why no value is recorded, by the engine's reason. */
    rechazo: {
      /** By what was being done; `any`: before trying. */
      inicio: { add: 'No se registró', correct: 'No se corrigió', delete: 'No se eliminó nada', relabel: 'No se cambió ninguna unidad', any: 'No se pueden registrar valores' },
      motivo: {
        'no-kpi': 'este KPI ya no está en el catálogo.',
        'read-only': 'esta versión no puede leer todos los campos de este KPI.',
        simulated: 'este KPI es simulado y su valor se lee de una ejecución guardada.',
        'no-source': 'elige si el valor es manual u observado.',
        unreadable: (archivo: string): string => `el archivo de mediciones ${archivo} no se puede leer y se conserva tal cual. Primero repáralo o quítalo.`,
        invalid: (accion: string): string => (accion === 'relabel' ? 'la unidad no es válida.' : accion === 'delete' ? 'la fecha o el lugar no son válidos.' : 'el valor no es válido.'),
        'no-process': (id: string, accion: string): string =>
          `el proceso ${id} ya no está en el repositorio${accion === 'correct' ? ', ni tampoco el valor que corregías. Para conservar el número, cancela y agrégalo en otro lugar.' : '. Elige otro lugar.'}`,
        'unit-mismatch': (de: string | null, ahora: string | null, accion: string): string =>
          `la unidad del KPI pasó de ${de === null ? 'ninguna' : `«${de}»`} a ${ahora === null ? 'ninguna' : `«${ahora}»`} mientras escribías. Revisa el número y ${accion === 'correct' ? 'guarda la corrección' : 'regístralo'} de nuevo.`,
        limitKpi: (max: number): string => `un KPI admite como máximo ${max} valores.`,
        limitRepository: (max: number): string => `un repositorio admite como máximo ${max} valores.`,
      },
    },
  },
  /** #967: the KPI form of the catalog panel, its delete and the import notice. */
  kpi: {
    otraUnidad: (n: number, unidad: string | null): string =>
      `${n === 1 ? '1 medición está' : `${n} mediciones están`} en otra unidad y no se ${n === 1 ? 'convierte' : 'convierten'}. La meta y la tolerancia se leen ahora ${unidad === null ? 'sin unidad' : `en «${unidad}»`}.`,
    seBorranConElla: (n: number): string =>
      `${n === 1 ? 'Su medición se borra' : `Sus ${n} mediciones se borran`} con él: las mediciones nunca pasan a otro KPI.`,
    confirmarBorrado: (nombre: string, n: number): string =>
      `${nombre} tiene ${n === 1 ? '1 medición, que se borra' : `${n} mediciones, que se borran`} con él. «Deshacer el último cambio del catálogo» recupera ambos.`,
    borrarConMediciones: 'Borrar con sus mediciones',
    ilegible: (nombre: string, archivo: string): string =>
      `${nombre} no se borró: su archivo de mediciones, ${archivo}, no se puede leer. Primero repáralo o quítalo.`,
    sinCargar: (nombre: string, archivo: string): string =>
      `${nombre} no se borró: su archivo de mediciones, ${archivo}, se reparó, pero sus mediciones no están cargadas aquí. Vuelve a abrir el proyecto para cargarlas.`,
    sinMediciones: 'Las mediciones de estos KPI no están incluidas: se trasladan con la hoja de mediciones.',
    /** A field that was not written: why, by its column key. */
    invalido: {
      unit: 'No se guardó: una unidad tiene como máximo 32 caracteres.',
      target: 'No se guardó: escribe un número, con punto para los decimales.',
      tolerance: 'No se guardó: escribe un número de 0 o más, con punto para los decimales.',
      scenario: 'No se guardó: un escenario es un nombre de archivo que termina en .scenario.json, sin "/".',
    },
  },
  texto: {
    abrir: 'Leer como texto…',
    titulo: 'Leer como texto',
    cerrar: 'Cerrar',
    pendiente: 'Leyendo el proceso…',
    error: (detalle: string): string => `No se pudo leer el proceso: ${detalle}`,
    vacio: 'Este proceso no tiene elementos que leer.',
    detalles: 'Mostrar detalles',
    volver: (proceso: string): string => `Volver a ${proceso}`,
    irA: (elemento: string): string => `Mostrar ${elemento} en el lienzo`,
    raci: { R: 'Responsable', A: 'Aprobador', C: 'Consultado', I: 'Informado' },
    enSubproceso: (subproceso: string): string => `en ${subproceso}`,
    adjuntoA: (elemento: string): string => `adjunto a ${elemento}`,
    llama: 'Llama a',
    llamadaSinDestino: 'Ningún proceso de este repositorio es el que nombra esta llamada.',
    sinDestino: '(ninguno)',
    siguiente: 'Siguiente',
    porDefecto: '(por defecto)',
    sinBloque: 'Este elemento no tiene bloque en la vista de texto.',
  },
  panelObjeto: {
    cambiaCatalogo: 'Editar aquí cambia el catálogo. «Deshacer el último cambio del catálogo» lo deshace.',
    leyendo: 'Leyendo los procesos…',
    procesos: 'Procesos',
    relacionados: 'Objetos relacionados',
    abrir: (nombre: string): string => `Abrir ${nombre}`,
    ponerEnMapa: 'Poner en el mapa',
    ponerEnMapaDe: (nombre: string): string => `Poner en el mapa: ${nombre}`,
    enElMapa: 'En el mapa',
    estaEnElMapa: (nombre: string): string => `En el mapa: ${nombre}`,
    mostradas: (n: number, total: number): string => `${n} de ${total} a la vista`,
    mas: (n: number): string => `Mostrar ${n} más`,
  },
  mapas: {
    boton: 'Mapas',
    abrirMenu: 'Abrir mapa…',
    abrirElMapa: 'Abrir el mapa',
    vacio: 'No hay mapas en este repositorio',
    pestana: (nombre: string): string => `Mapa: ${nombre}`,
    abrir: (nombre: string): string => `Abrir mapa: ${nombre}`,
    dibujo: (nombre: string): string => `Mapa ${nombre}, solo lectura`,
    error: (detalle: string): string => `No se pudo dibujar el mapa: ${detalle}`,
    noDisponible: 'No disponible para un mapa. Abre la pestaña de un proceso para usarlo.',
    sinSimular: 'Hay un mapa en pantalla. Abre la pestaña de un proceso para simular.',
    nuevo: 'Nuevo mapa…',
    tituloNuevo: 'Nuevo mapa',
    nombre: 'Nombre del mapa',
    /** #1165: the kind of a map (RM-07 § 2); the other names come from the engine's registry. */
    tipo: 'Tipo',
    tipoProcesos: 'Mapa de procesos',
    crear: 'Crear',
    tituloRenombrar: 'Renombrar mapa',
    renombrar: 'Renombrar',
    renombrarMapa: (nombre: string): string => `Renombrar el mapa ${nombre}`,
    tituloBorrar: 'Borrar mapa',
    borrar: 'Borrar',
    borrarMapa: (nombre: string): string => `Borrar el mapa ${nombre}`,
    confirmarBorrar: (nombre: string): string => `¿Borrar el mapa «${nombre}»? Los procesos que muestra se quedan.`,
    confirmarBorrarUsos: 'Estos nodos de otros mapas apuntan a él. Se quedan como marcadores, con el nombre que muestran ahora, sin apuntar a nada:',
    errorCambio: (detalle: string): string => `No se cambió el mapa: ${detalle}`,
    mejoraTitulo: '¿Actualizar este proyecto para los mapas?',
    mejoraTexto: (version: string): string =>
      `Añadir un mapa guarda este proyecto como repositorio de versión 3. Las versiones de Lila anteriores a ${version} ya no podrán abrirlo. Solo se pregunta una vez por proyecto.`,
    lienzo: (nombre: string): string => `Mapa ${nombre}`,
    modelado: {
      grupo: 'Grupo',
      proceso: 'Caja de proceso',
      objeto: 'Caja de objeto',
      etiqueta: 'Etiqueta',
      enlace: 'Enlace',
      enlazar: 'Enlazar con otra caja',
      borrar: 'Borrar',
      alFrente: 'Traer al frente',
      alFondo: 'Enviar al fondo',
    },
    /** #795: the map node panel in the right panel while a map is on the canvas. */
    panel: {
      region: 'Propiedades del mapa',
      tituloMapa: 'Mapa',
      nombreMapa: 'Nombre del mapa',
      descripcion: 'Descripción',
      problemas: 'Problemas de este mapa',
      sinProblemas: 'Este mapa no tiene problemas.',
      seleccionar: 'Seleccionar',
      seleccionarItem: (id: string): string => `Seleccionar ${id} en el mapa`,
      noDibujado: 'No se dibuja: no hay nada que seleccionar.',
      variosSeleccionados: (n: number): string => `${n} elementos seleccionados. Selecciona una sola caja para editarla.`,
      enlaceSeleccionado: 'Hay un enlace seleccionado. El panel edita cajas y etiquetas.',
      nombre: 'Nombre',
      nombreObligatorio: 'Una etiqueta necesita texto: se conservó el anterior.',
      nombreMapaObligatorio: 'Un mapa necesita nombre: se conservó el anterior.',
      abre: 'Abre',
      nada: 'Nada (marcador)',
      procesos: 'Procesos',
      mapas: 'Mapas',
      notaCiclo: 'No aparecen los mapas que llevan de vuelta a este: elegir uno cerraría un ciclo.',
      procesoAusente: (id: string): string => `Falta el proceso ${id}`,
      mapaAusente: (id: string): string => `Falta el mapa ${id}`,
      elegirOtro: 'Elegir otro',
      separar: 'Desvincular',
      /** #1165: what an object box stands for. */
      muestra: 'Muestra',
      abrirObjeto: 'Abrir',
      elegir: 'Elegir',
      objeto: 'Objeto mostrado',
      pistaObjeto: 'Busca por nombre',
      objetoAusente: (tipo: string, id: string): string => `Falta: ${tipo} ${id}`,
      color: 'Color',
      colorDesconocido: (token: string): string => `Color desconocido ${token}`,
      categoria: 'Categoría',
      categorias: { ninguna: 'Ninguna', management: 'Estratégico', core: 'Clave', support: 'Apoyo' },
      otraCategoria: (valor: string): string => `Otra (${valor})`,
      noCabe: 'El mapa pasaría de 2 MiB: no se hizo el cambio.',
    },
    varios: {
      titulo: (tipo: string): string => `Añadir al mapa: ${tipo}`,
      buscar: 'Busca por nombre',
      enElMapa: 'en el mapa',
      elegidos: (n: number, maximo: number): string => `${n} de ${maximo} elegidos`,
      limite: (maximo: number): string => `No puedes añadir más de ${maximo} objetos a la vez.`,
      sinSitio: (maximo: number, hay: number): string =>
        `Un mapa admite como máximo ${maximo.toLocaleString('es')} nodos y este tiene ${hay.toLocaleString('es')}: no se ha colocado nada.`,
      fuera: 'No queda sitio dentro de las coordenadas del mapa: no se ha colocado nada.',
      anadir: 'Añadir al mapa',
      noCreado: 'No se ha creado el objeto.',
    },
    destinoAusente: {
      proceso: (id: string): string => `Esta caja abre el proceso ${id}, que no está en este repositorio.`,
      mapa: (id: string): string => `Esta caja abre el mapa ${id}, que no está en este repositorio.`,
      objeto: 'Esta caja muestra un objeto que no está en este repositorio.',
    },
    relaciones: {
      titulo: 'Relaciones',
      mostrar: 'Mostrar las relaciones',
      leyendo: 'Leyendo los procesos…',
      fallo: 'No se pudieron leer los procesos, así que no se muestran relaciones ni números.',
      noExportado: (motivo: string): string => `No se exportó el mapa: ${motivo}`,
      proyectoCambiado: 'el proyecto se cerró o se reemplazó mientras se leían los procesos.',
    },
    indice: {
      titulo: 'Esquema',
      categorias: { management: 'estratégico', core: 'clave', support: 'apoyo' },
      marcador: 'sin destino',
      mapa: 'mapa',
      procesoAusente: (id: string): string => `falta el proceso ${id}`,
      mapaAusente: (id: string): string => `falta el mapa ${id}`,
      enlaces: 'Enlaces',
    },
  },
  /** The screens of versions (#918): `versiones/textos.es.ts`. */
  versiones: versionesEs,
  /** The screens of quality records (#919): `calidad/textos.es.ts`. */
  calidad: calidadEs,
};
