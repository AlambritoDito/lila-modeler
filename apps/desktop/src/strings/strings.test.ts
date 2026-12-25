import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { desktopStrings } from './index.js';
import { en } from './en.js';
import { es } from './es.js';

/**
 * Key-parity guard of the desktop catalogs (LILA-213), the same one the web app runs over its own
 * (`apps/web/src/strings.test.ts`), in miniature.
 *
 * `tsc` already refuses a translation that forgets a key or invents one — `es.ts` is annotated
 * with `Strings`, which is derived from `en.ts`. Walking both objects at runtime is what catches
 * what the type cannot see: an entry whose keys are free by construction, and a function whose
 * arity drifted because the translation dropped a parameter it did not need.
 */
function describir(valor: unknown, camino: string, salida: Map<string, string>): Map<string, string> {
  if (typeof valor === 'function') {
    // The parameters are part of the contract: a text with two arguments takes two in every
    // language, and a translation that ignores one still has to accept it.
    salida.set(camino, `function/${(valor as (...args: unknown[]) => unknown).length}`);
  } else if (Array.isArray(valor)) {
    salida.set(camino, `list/${valor.length}`);
    valor.forEach((item, i) => describir(item, `${camino}[${i}]`, salida));
  } else if (valor !== null && typeof valor === 'object') {
    salida.set(camino, 'object');
    for (const [clave, dentro] of Object.entries(valor)) {
      describir(dentro, camino === '' ? clave : `${camino}.${clave}`, salida);
    }
  } else {
    salida.set(camino, typeof valor);
  }
  return salida;
}

describe('LILA-213 · the two desktop catalogs are the same catalog in two languages', () => {
  it('every key exists in both, with the same kind of value and the same arity', () => {
    const base = describir(en, '', new Map());
    const traduccion = describir(es, '', new Map());
    // Two directions, and each failure names the paths: the ones the translation is missing, and
    // the ones it invented or gave a different kind of value.
    expect([...traduccion.keys()].filter((k) => !base.has(k))).toEqual([]);
    expect([...base.keys()].filter((k) => !traduccion.has(k))).toEqual([]);
    expect(
      [...base].filter(([k, v]) => traduccion.get(k) !== v).map(([k, v]) => `${k}: ${v} ≠ ${traduccion.get(k)}`),
    ).toEqual([]);
  });

  it('no entry is left empty, nor untranslated by copy-paste', () => {
    const vacias = [
      ...Object.entries(en.menu),
      ...Object.entries(en.cierre),
      ...Object.entries(en.dialogos),
      ...Object.entries(es.menu),
      ...Object.entries(es.cierre),
      ...Object.entries(es.dialogos),
    ].filter(([, texto]) => texto.trim() === '');
    expect(vacias).toEqual([]);
    // The desktop catalog is small enough that no entry happens to be the same word in both
    // languages, so a text that is identical in the two is a copy-paste and this catches it.
    const iguales = [
      // «KPIs» (#968) and «SIPOC» (#1015) are the same words in Spanish.
      ...Object.entries(en.menu).filter(([k, v]) => k !== 'kpis' && k !== 'sipoc' && es.menu[k as keyof typeof en.menu] === v),
      ...Object.entries(en.cierre).filter(([k, v]) => es.cierre[k as keyof typeof en.cierre] === v),
      ...Object.entries(en.dialogos).filter(([k, v]) => es.dialogos[k as keyof typeof en.dialogos] === v),
    ];
    expect(iguales).toEqual([]);
  });

  it('desktopStrings hands out the catalog of the locale it is asked for', () => {
    expect(desktopStrings('en')).toBe(en);
    expect(desktopStrings('es')).toBe(es);
    expect(desktopStrings('en').menu.archivo).toBe('File');
    expect(desktopStrings('es').menu.archivo).toBe('Archivo');
  });

  it('the Spanish texts are the ones the app has always shipped, to the letter', () => {
    // The acceptance criterion of LILA-213: a Spanish user must not notice this ticket happened.
    expect(es.menu).toEqual({
      preferencias: 'Preferencias…',
      // LILA-381: el «Acerca de» es nuevo, así que tampoco existía antes de este ticket.
      acercaDe: 'Acerca de Lila Modeler',
      ninguno: 'Ninguno',
      archivo: 'Archivo',
      nuevoProyecto: 'Nuevo proyecto',
      abrirProyecto: 'Abrir proyecto…',
      // LILA-317: el `.lila` es nuevo, así que este texto no existía antes de ADR-027 — el
      // criterio «los textos españoles son los de siempre» cubre los que ya se enviaban.
      abrirProyectoArchivo: 'Abrir archivo de proyecto (.lila)…',
      // #591: new as well.
      importarBpmn: 'Importar BPMN…',
      abrirReciente: 'Abrir reciente',
      guardarProyecto: 'Guardar proyecto',
      guardarComo: 'Guardar como…',
      // LILA-317: tampoco existía antes — «Guardar como…» pasó a crear un `.lila` y la carpeta
      // necesitaba su propia entrada.
      guardarComoCarpeta: 'Guardar como carpeta…',
      // #742: the catalog entries are new.
      catalogo: 'Catálogo…',
      raci: 'Matriz RACI…',
      // #824: the tables view is new.
      tablas: 'Tablas…',
      // #826: the textual view is new.
      texto: 'Leer como texto…',
      arbolProcesos: 'Árbol de procesos…',
      // #994: the views the native menu lacked.
      organigrama: 'Organigrama…',
      fichaProceso: 'Ficha del proceso…',
      versiones: 'Versiones…',
      compararVersiones: 'Comparar con una versión…',
      sipoc: 'SIPOC…',
      resumenRepositorio: 'Resumen del repositorio',
      mapas: 'Abrir mapa…',
      // #782: the risk register is new.
      registroRiesgos: 'Registro de riesgos…',
      // #785: new.
      mapaRiesgos: 'Mapa de calor de riesgos…',
      // #787: the risk–control matrix is new.
      matrizRiesgos: 'Matriz riesgo–control…',
      registrosCalidad: 'Registros de calidad…',
      kpis: 'KPIs',
      deshacerCatalogo: 'Deshacer el último cambio del catálogo',
      // #797: new.
      abrirElMapa: 'Abrir el mapa',
      necesitaProyecto: 'Requiere un proyecto: guarda primero este diagrama como proyecto.',
      // #451: the diagram export entries are new too.
      exportarSvg: 'Exportar diagrama como SVG…',
      exportarPng: 'Exportar diagrama como PNG…',
      exportarPdf: 'Exportar diagrama como PDF…',
      exportarDocx: 'Exportar documento del proceso (Word)…',
      exportarHtml: 'Exportar documento del proceso (HTML)…',
      imprimir: 'Imprimir…',
      // #413: the View and Simulation menus are new, the app's own instead of Electron's role.
      vista: 'Vista',
      paleta: 'Paleta de comandos',
      modoModelar: 'Modelar',
      modoSimular: 'Simular',
      modoResultados: 'Resultados',
      simulacion: 'Simulación',
      ejecutar: 'Ejecutar la simulación',
      // The Help menu is new.
      ayuda: 'Ayuda',
      documentacion: 'Documentación',
      reportarProblema: 'Informar de un problema…',
      // #566: the role items Electron labelled in English outside macOS, new as labels.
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
    });
    expect(es.cierre).toEqual({
      guardar: 'Guardar',
      descartar: 'Descartar',
      cancelar: 'Cancelar',
      mensaje: 'Hay cambios sin guardar.',
      detalle: '¿Quieres guardar los cambios antes de cerrar?',
      parcialMensaje: 'El diagrama se guardó.',
      parcialDetalle: 'Los escenarios y las corridas siguen sin guardarse. Usa «Guardar como…» para guardar el proyecto completo. La ventana permanecerá abierta.',
      errorMensaje: 'No se pudo guardar.',
      errorDetalle: 'El cierre se canceló para no perder cambios. Vuelve a intentar guardar manualmente.',
    });
  });
});

describe('#817 · the restore says when the source of the copy is gone', () => {
  it('names the path in both languages', () => {
    expect(es.recuperacionOrigen.perdido('/x/src.lila')).toBe(
      'El trabajo recuperado venía de /x/src.lila, que ya no está o ahora es otro proyecto. La copia recuperada solo tiene el documento: los archivos que el original guardaba al lado (adjuntos, mapas, entradas que esta versión no lee) no se incluyen.',
    );
    expect(en.recuperacionOrigen.perdido('/x/src.lila')).toBe(
      'The restored work came from /x/src.lila, which is no longer there or is now another project. The restored copy holds the document only: files the original kept beside it (attachments, maps, entries this version does not read) are not included.',
    );
  });
});

describe('#817 · a copy refused by its source folder says why in the app language', () => {
  it('a symlink in the source names the entry and the folder', () => {
    expect(en.copiaOrigen.symlink('maps/m.json', '/x/fsrc')).toBe(
      'The copy was not saved: "maps/m.json" in /x/fsrc is a symbolic link or goes through one, and Lila does not follow links. Nothing was written. Put the file itself there, then save again.',
    );
    expect(es.copiaOrigen.symlink('maps/m.json', '/x/fsrc')).toBe(
      'La copia no se guardó: "maps/m.json", en /x/fsrc, es un enlace simbólico o pasa por uno, y Lila no sigue enlaces. No se escribió nada. Pon allí el archivo mismo y vuelve a guardar.',
    );
  });
});

describe('#566 · the native dialogs name their file types in the app language', () => {
  // `main.ts` cannot be imported without Electron, so its source is read: Open and Save as named
  // the `.lila` filter in English in both languages («Lila project (*.lila)»).
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');

  it('no filter name in main.ts is a literal, and the project filters come from `dialogos`', () => {
    const nombres = [...main.matchAll(/filters:\s*\[\{\s*name:\s*([^,]+),/g)].map((m) => m[1]!.trim());
    expect(nombres.length).toBeGreaterThanOrEqual(3);
    expect(nombres.filter((n) => /^['"`]/.test(n))).toEqual([]);
    expect(nombres.filter((n) => n === 'strings().dialogos.proyectoLila')).toHaveLength(2);
    expect(nombres).toContain('strings().dialogos.diagramaBpmn');
  });
});

it('#951 · a damaged archive says how to rescue the other files, in both languages', () => {
  expect(en.archivoDanado('"notes.md"')).toMatch(/"notes\.md".*unzip a copy.*"processes"/);
  expect(es.archivoDanado('"notes.md"')).toMatch(/"notes\.md".*descomprime una copia.*"processes"/);
});
