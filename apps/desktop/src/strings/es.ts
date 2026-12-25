/**
 * Spanish translation of the desktop shell's base catalog (`en.ts`, LILA-213).
 *
 * This file does not decide which texts exist: `en.ts` fixes that, and the `Strings` type
 * (`types.ts`) forces this translation to have exactly its keys, with the same shape. Forgetting
 * a key, inventing one or changing its kind does not compile; `strings.test.ts` checks the same
 * thing at runtime, walking both objects.
 *
 * The texts below are the ones the app has shipped since OP-02/OP-14, unchanged to the letter:
 * a Spanish user sees exactly the same menu and the same dialogs as before this ticket.
 */
import type { Strings } from './types.js';

export const es: Strings = {
  menu: {
    preferencias: 'Preferencias…',
    acercaDe: 'Acerca de Lila Modeler',
    ninguno: 'Ninguno',
    archivo: 'Archivo',
    nuevoProyecto: 'Nuevo proyecto',
    abrirProyecto: 'Abrir proyecto…',
    abrirProyectoArchivo: 'Abrir archivo de proyecto (.lila)…',
    importarBpmn: 'Importar BPMN…',
    abrirReciente: 'Abrir reciente',
    guardarProyecto: 'Guardar proyecto',
    guardarComo: 'Guardar como…',
    guardarComoCarpeta: 'Guardar como carpeta…',
    catalogo: 'Catálogo…',
    registroRiesgos: 'Registro de riesgos…',
    mapaRiesgos: 'Mapa de calor de riesgos…',
    matrizRiesgos: 'Matriz riesgo–control…',
    registrosCalidad: 'Registros de calidad…',
    kpis: 'KPIs',
    raci: 'Matriz RACI…',
    tablas: 'Tablas…',
    texto: 'Leer como texto…',
    arbolProcesos: 'Árbol de procesos…',
    organigrama: 'Organigrama…',
    fichaProceso: 'Ficha del proceso…',
    versiones: 'Versiones…',
    compararVersiones: 'Comparar con una versión…',
    sipoc: 'SIPOC…',
    resumenRepositorio: 'Resumen del repositorio',
    deshacerCatalogo: 'Deshacer el último cambio del catálogo',
    abrirElMapa: 'Abrir el mapa',
    mapas: 'Abrir mapa…',
    necesitaProyecto: 'Requiere un proyecto: guarda primero este diagrama como proyecto.',
    exportarSvg: 'Exportar diagrama como SVG…',
    exportarPng: 'Exportar diagrama como PNG…',
    exportarPdf: 'Exportar diagrama como PDF…',
    exportarDocx: 'Exportar documento del proceso (Word)…',
    exportarHtml: 'Exportar documento del proceso (HTML)…',
    imprimir: 'Imprimir…',
    vista: 'Vista',
    paleta: 'Paleta de comandos',
    modoModelar: 'Modelar',
    modoSimular: 'Simular',
    modoResultados: 'Resultados',
    simulacion: 'Simulación',
    ejecutar: 'Ejecutar la simulación',
    ayuda: 'Ayuda',
    documentacion: 'Documentación',
    reportarProblema: 'Informar de un problema…',
    editar: 'Edición',
    deshacer: 'Deshacer',
    rehacer: 'Rehacer',
    cortar: 'Cortar',
    copiar: 'Copiar',
    pegar: 'Pegar',
    eliminar: 'Eliminar',
    seleccionarTodo: 'Seleccionar todo',
    ventana: 'Ventana',
    minimizar: 'Minimizar',
    cerrarVentana: 'Cerrar',
    pantallaCompleta: 'Pantalla completa',
    herramientasDesarrollo: 'Herramientas de desarrollo',
    salir: 'Salir',
  },
  dialogos: {
    proyectoLila: 'Proyecto de Lila Modeler',
    diagramaBpmn: 'Diagrama BPMN',
    exportar: 'Exportar',
    tipoSvg: 'Imagen SVG',
    tipoPng: 'Imagen PNG',
    tipoPdf: 'Documento PDF',
    tipoDocx: 'Documento de Word',
    tipoHtml: 'Página web',
    tipoXlsx: 'Libro de Excel',
    tipoCsv: 'Archivo CSV',
    tipoJson: 'Archivo JSON',
    adjuntar: 'Adjuntar un archivo',
    adjuntables: 'Archivos que se pueden adjuntar',
    guardarCopia: 'Guardar una copia',
    archivoAdjunto: 'Archivo adjunto',
  },
  adjunto: {
    demasiadoGrande: (bytes: number) => `El archivo es demasiado grande (como máximo ${bytes} bytes).`,
    tipoNoPermitido: 'No se pueden adjuntar archivos con esta extensión.',
    sinExtension: 'El nombre del archivo no tiene extensión.',
    vacio: 'El archivo está vacío.',
    nombre: 'El nombre del archivo es demasiado largo o tiene caracteres que no puede llevar.',
    ilegible: 'No se pudo leer el archivo.',
    noPreparado: 'No se pudo copiar el archivo; no se adjuntó nada.',
    perdido: (nombre: string, documentos: string) =>
      `El archivo adjunto ${nombre} ya no se puede leer (lo usan: ${documentos}). No se guardó nada. Vuelve a adjuntar el archivo, o quita el adjunto, y después guarda.`,
    noConservado:
      'Los archivos adjuntos que este guardado quita no se pudieron copiar antes, y sin esa copia no se podría deshacer. No se guardó nada. Revisa que el disco no esté lleno y que Lila Modeler pueda escribir en su propia carpeta de datos, y guarda otra vez.',
    yMas: (n: number) => `y ${n} más`,
    falta: 'El archivo adjunto no está incluido en este proyecto, o no se puede leer.',
    distinto: 'El archivo adjunto está dañado: no es el que describe el documento.',
    noAbrible: 'Los archivos con esta extensión no se abren desde aquí.',
    noMarcado: 'El archivo no se pudo marcar como descargado, así que no se abrió. Usa «Guardar una copia».',
    destino: 'No se escribió la copia: el lugar elegido es el proyecto abierto, o no es un archivo. Elige otro.',
    noAbierto: (detalle: string) => `El sistema no pudo abrir el archivo: ${detalle}`,
    noEscrito: (codigo: string) => `No se pudo escribir la copia del archivo (${codigo}).`,
  },
  estudio: {
    abrirClasica: 'Abrir en la interfaz clásica',
  },
  cierre: {
    guardar: 'Guardar',
    descartar: 'Descartar',
    cancelar: 'Cancelar',
    mensaje: 'Hay cambios sin guardar.',
    detalle: '¿Quieres guardar los cambios antes de cerrar?',
    parcialMensaje: 'El diagrama se guardó.',
    parcialDetalle: 'Los escenarios y las corridas siguen sin guardarse. Usa «Guardar como…» para guardar el proyecto completo. La ventana permanecerá abierta.',
    errorMensaje: 'No se pudo guardar.',
    errorDetalle: 'El cierre se canceló para no perder cambios. Vuelve a intentar guardar manualmente.',
  },
  actualizacion: {
    descargar: 'Descargar',
    despues: 'Más tarde',
    mensaje: (version) => `Lila Modeler ${version} está disponible.`,
    detalle: (actual) => `Tienes la versión ${actual}. «Descargar» abre la página del release en tu navegador.`,
  },
  recuperacion: {
    restaurar: 'Restaurar',
    descartar: 'Descartar',
    mensaje: 'Lila Modeler no se cerró correctamente.',
    detalle: (cuando) => `Hay cambios sin guardar del ${cuando}. ¿Quieres restaurarlos? El proyecto restaurado no se guarda hasta que elijas dónde con «Guardar como…».`,
  },
  copiaGuardada: {
    masNueva: (version) =>
      `La copia de recuperación de la última sesión declara la versión de formato ${version}, que esta versión de Lila Modeler no puede leer (puede ser de una más nueva).`,
    danada: 'No se pudo leer la copia de recuperación de la última sesión; puede estar dañada.',
    noAbierta: 'No se pudo abrir la copia de recuperación de la última sesión.',
    sinConfirmar: 'Lila Modeler no puede saber si se abrió la copia de recuperación de la última sesión.',
    enEspera: 'La copia de recuperación de la última sesión todavía se está abriendo, y en pantalla hay cambios nuevos que autoguardar.',
    sinLeer: 'No se pudo leer del disco la copia de recuperación de la última sesión (permisos o un error de disco).',
    guardada: (ruta) => `No se borró. Está guardada aquí:\n${ruta}`,
    yaNoEsta: (ruta) => `Ya no está donde estaba:\n${ruta}`,
    enSuSitio: (ruta) =>
      `No se modificó. Sigue aquí y se te ofrecerá de nuevo la próxima vez que abras Lila Modeler:\n${ruta}\n\nHasta entonces el autoguardado queda desactivado: guarda tu trabajo tú mismo.`,
  },
  recuperacionOrigen: {
    perdido: (ruta) =>
      `El trabajo recuperado venía de ${ruta}, que ya no está o ahora es otro proyecto. La copia recuperada solo tiene el documento: los archivos que el original guardaba al lado (adjuntos, mapas, entradas que esta versión no lee) no se incluyen.`,
    sinAdjuntos: (nombres) =>
      `Estos archivos adjuntos no se incluyen: ${nombres}. Los documentos los siguen nombrando: vuelve a adjuntar los archivos, o quita los adjuntos.`,
  },
  /** #951: an archive entry that does not match its CRC-32 (`E-ARCHIVO-DANADO`). */
  archivoDanado: (entrada: string) =>
    `El archivo .lila está dañado: ${entrada} no coincide con su suma de verificación. No se modificó. Abre una copia de seguridad o de recuperación, o pide el archivo de nuevo. Para rescatar lo demás: descomprime una copia, quita de la carpeta ese archivo y cualquier otro que unzip marque como dañado, y abre la carpeta como proyecto (si no se abre, prueba cada carpeta dentro de "processes").`,
  /** #977: a write to a folder on Windows refused for its names; `list` is quoted names. */
  nombresWindows: (list: string, more: number) =>
    `No se escribió nada. Windows no puede usar estos nombres en una carpeta: ${list}${more > 0 ? ` y ${more} más` : ''} (nombres reservados como CON o NUL, un punto o espacio final, o < > : " | ? *). Cámbialos, o guarda el proyecto como archivo .lila, que los conserva.`,
  noEsArchivo: (file: string) => `${file} no es un archivo normal (es una carpeta, un dispositivo, una tubería o un socket), así que no se abrió.`,
  carpetaDesaparecida: (folder: string, wrote: boolean) =>
    `La carpeta se movió o se borró mientras se guardaba, así que el guardado no terminó: ${folder}. ${wrote ? 'Si está ahora en otro sitio, puede tener archivos nuevos y anteriores.' : 'No se guardó nada.'} Usa «Guardar como» para conservar tu trabajo.`,
  archivoMasNuevo: (archivo: string, version: number) =>
    `No se escribió nada: "${archivo}" declara la versión de formato ${version}, que esta versión de Lila Modeler no entiende (puede ser de una más nueva). Guárdalo con otro nombre.`,
  medicionesIlegibles: (archivo, contenedor) =>
    `No se guardó nada: el archivo de mediciones ${archivo}, en ${contenedor}, no se puede leer, y al guardar se perdería lo que contiene o tus mediciones de ese KPI. Repara o quita ese archivo y luego usa «Guardar como».`,
  medicionesSinCargar: {
    mensaje: 'La copia no tendrá las últimas mediciones',
    detalle: (archivos, contenedor) =>
      `Se reparó o cambió en ${contenedor} después de que Lila lo leyó: ${archivos}.\n\nLa copia solo recibe las mediciones que tienes en pantalla, y ${contenedor} conserva las suyas. Para traerlas, vuelve a abrir ese proyecto: se pierden los cambios que no hayas guardado.`,
    guardar: 'Guardar sin ellas',
    cancelado: (archivos, contenedor) =>
      `No se guardó nada: el proyecto en pantalla no tiene las mediciones que ${contenedor} tiene ahora en ${archivos}. Vuelve a abrir ese proyecto para traerlas, o usa «Guardar como» para guardar sin ellas.`,
  },
  copiaOrigen: {
    noCopiable: (entrada, origen) =>
      `La copia no se guardó: "${entrada}", en ${origen}, no se pudo leer o su nombre no se puede copiar (mira los problemas que se mostraron al abrir el proyecto). No se escribió nada. Corrígelo o cámbiale el nombre allí y vuelve a guardar.`,
    cambiado: (entrada, origen) =>
      `La copia no se guardó: "${entrada}" cambió o desapareció en ${origen}, de donde se abrió el proyecto, mientras se copiaba. No se escribió nada. Revisa esa carpeta y vuelve a guardar.`,
    symlink: (entrada, origen) =>
      `La copia no se guardó: "${entrada}", en ${origen}, es un enlace simbólico o pasa por uno, y Lila no sigue enlaces. No se escribió nada. Pon allí el archivo mismo y vuelve a guardar.`,
  },
};
