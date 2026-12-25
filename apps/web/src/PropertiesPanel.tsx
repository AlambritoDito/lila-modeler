/**
 * Panel de propiedades propio (LILA-060). Dos pestañas del panel derecho:
 *
 * - **Propiedades**: nombre (editable), tipo e id (solo lectura).
 * - **Documentación**: `bpmn:documentation` y los elementos `lila:` de `docs/BPMN_EXTENSION.md`
 *   (`responsibility` con su RACI, y `systemRef`, `documentRef`, `riskRef`, `controlRef`,
 *   `kpiRef`, `input` y `output`, todos multivalor).
 *
 * No hay diálogos: se edita en vivo y cada cambio pasa por `modeling`, así que el `commandStack`
 * de bpmn-js lo apila y Cmd+Z lo deshace.
 *
 * Aquí no se toca XML. `packages/engine/src/bpmn/annotate.ts` escribe lo mismo sobre el XML como
 * cadena (para la CLI); este panel escribe sobre el moddle vivo que bpmn-js tiene en memoria, y
 * el XML sale luego de `saveXML`. Las reglas son las mismas: los `extensionElements` ajenos
 * (`bizagi:`, `bpsim:`, …) se conservan intactos y solo se tocan los `lila:`.
 *
 * Las funciones que escriben en el moddle están fuera del componente y no dependen de React ni
 * de bpmn-js: por eso `propiedades.test.ts` puede ejercitarlas con bpmn-moddle a secas.
 *
 * Los literales van escritos donde se usan: `strings.es.ts` es LILA-066.
 */
import { documentationHolder, trimSpace } from '@lila-modeler/engine/bpmn';
import { processesOf, processIds, type ProcessDocument } from '@lila-modeler/engine/project';
import { isExpanded } from 'bpmn-js/lib/util/DiUtil';
import { useEffect, useReducer, useRef, useState, Fragment } from 'react';
import { ANCHO_MAXIMO, ANCHO_MINIMO, conAncho, problemaDeMedida } from './ancho';
import { carrilesDe, eje, elementosDe, nombreCarril, tamanoMinimo, TAMANO_MAXIMO, TAMANO_MINIMO, vertical, type Forma } from './carriles';
import type { Elemento, Modelador, Servicios } from './Modeler';
import { atajoPorId, etiqueta, MAC } from './atajos';
import { QualitySection, type QualityCards } from './calidad/QualitySection';
import { AtributosDelElemento } from './AtributosExtendidos';
import { COLORES, colorComun, pintable, type ColorId, type ElementoColoreable } from './colores';
import { iconoDeTipo } from './Paleta';
import { corridaSinLeer, KpiDato, serieDeLectura, useLecturasKpi, type FuenteKpi } from './KpiList';
import { LaneRole } from './LaneRole';
import { MakesUses, OBJECT_ELEMENT, objectPlace, SIN_OBJETOS, type ObjectList } from './MakesUses';
import { PARTY_LISTS, ProcessParties, type PartyEntry, type PartyList } from './ProcessParties';
import { pickerKindOf, resolveReference } from './catalogPicker';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';
import { strings, useStrings } from './i18n';
import type { PestanaId } from './ids';
import type { Strings } from './strings.types';
import type { VistaRapidaDatos } from './vistaRapida';

/* ------------------------------------------------------------------ *
 * Modelo: lo mínimo de bpmn-js que hace falta para leer y escribir.
 * ------------------------------------------------------------------ */

/** Un elemento del moddle (el `businessObject` de una figura, o un hijo suyo). */
export interface ElementoModdle {
  $type: string;
  $parent?: unknown;
  $descriptor?: { propertiesByName?: Record<string, unknown> };
  id?: string;
  name?: string;
  text?: string;
  /** `lila:responsibility`. */
  type?: string;
  /** `lila:responsibility`. */
  roleRef?: string;
  /** `lila:systemRef` y compañía. */
  ref?: string;
  /** `lila:versionTag`. */
  value?: string;
  /** Proceso ejecutado por un `bpmn:Participant`. */
  processRef?: ElementoModdle;
  /** The process a `bpmn:CallActivity` calls (#735). */
  calledElement?: string;
  documentation?: ElementoModdle[];
  extensionElements?: ElementoModdle;
  values?: ElementoModdle[];
  /** De un evento intermedio de captura o de límite: qué lo dispara (temporizador, mensaje…),
   * para elegir su icono (`CabeceraElemento`, QA de la ronda 1 de #392). */
  eventDefinitions?: ElementoModdle[];
}

/** Una figura o conexión del lienzo. */
export interface ElementoLienzo {
  id: string;
  type: string;
  businessObject: ElementoModdle;
  /**
   * Presente cuando este elemento es la etiqueta flotante de otra figura o conexión: bpmn-js le
   * da `type: 'label'` y un id con sufijo `_label` (`BpmnImporter.addLabel`), y aquí apunta a la
   * figura de verdad. La cabecera del panel sin selección lo resuelve para no enseñar «label» ni
   * el id de la etiqueta (QA de la ronda 1 de #392).
   */
  labelTarget?: ElementoLienzo;
}

/**
 * Los dos servicios de bpmn-js que se usan para escribir, en su forma mínima. El tipo es
 * estructural a propósito: el test los sustituye por bpmn-moddle, que hace lo mismo sin el
 * `commandStack` ni el repintado.
 */
export interface Escritor {
  modeling: {
    updateProperties(elemento: ElementoLienzo, propiedades: Record<string, unknown>): void;
    updateModdleProperties(
      elemento: ElementoLienzo,
      moddle: ElementoModdle,
      propiedades: Record<string, unknown>,
    ): void;
  };
  bpmnFactory: {
    create(tipo: string, atributos?: Record<string, unknown>): ElementoModdle;
  };
  /** Several `modeling` calls as one undoable command (`lote.ts`, #509); absent in bare benches. */
  lote?: ((hacer: () => void) => void) | undefined;
}

/* ------------------------------------------------------------------ *
 * Escritura sobre el moddle. Sin React, sin bpmn-js.
 * ------------------------------------------------------------------ */

/**
 * Devuelve el `bpmn:extensionElements` del elemento, creándolo si no lo tenía. Nunca sustituye
 * uno existente: lo que ya hubiera dentro (incluidas las extensiones ajenas) se queda.
 */
function normalizarReferencias(atributos: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(atributos).map(([nombre, valor]) => [
      nombre,
      (nombre === 'ref' || nombre === 'roleRef') && typeof valor === 'string'
        ? valor.trim()
        : valor,
    ]),
  );
}

/** Los hijos de `extensionElements` de ese tipo, en el orden del archivo. */
export function leerExtensiones(elemento: ElementoLienzo, tipo: string): ElementoModdle[] {
  const valores = elemento.businessObject.extensionElements?.values ?? [];
  return valores.filter((v) => v.$type === tipo);
}

/** Añade un `lila:*` al final de `extensionElements`. */
export function anadirExtension(
  escritor: Escritor,
  elemento: ElementoLienzo,
  tipo: string,
  atributos: Record<string, unknown>,
): ElementoModdle {
  const bo = elemento.businessObject;
  const hijo = escritor.bpmnFactory.create(tipo, normalizarReferencias(atributos));
  const existente = bo.extensionElements;
  if (existente === undefined) {
    // Crear contenedor e hijo antes del único comando evita que un undo deje un
    // `extensionElements` vacío al deshacer la primera extensión.
    const nuevo = escritor.bpmnFactory.create('bpmn:ExtensionElements', { values: [hijo] });
    nuevo.$parent = bo;
    hijo.$parent = nuevo;
    escritor.modeling.updateModdleProperties(elemento, bo, { extensionElements: nuevo });
    return hijo;
  }

  const ext = existente;
  hijo.$parent = ext;
  escritor.modeling.updateModdleProperties(elemento, ext, {
    values: [...(ext.values ?? []), hijo],
  });
  return hijo;
}

/**
 * #810: replaces every `lila:*` of `tipo` with one child per entry of `lista`, where the first of
 * them stood (at the end when there was none). Foreign extensions and the other kinds stay where
 * they are. One `modeling` call; nothing at all when there is nothing of `tipo` and `lista` is empty.
 */
export function reemplazarExtensiones(
  escritor: Escritor,
  elemento: ElementoLienzo,
  tipo: string,
  lista: readonly Record<string, unknown>[],
): void {
  const bo = elemento.businessObject;
  const ext = bo.extensionElements;
  const valores = ext?.values ?? [];
  if (lista.length === 0 && !valores.some((v) => v.$type === tipo)) return;
  const hijos = lista.map((atributos) => escritor.bpmnFactory.create(tipo, normalizarReferencias(atributos)));
  if (ext === undefined) {
    // As `anadirExtension`: container and children made before the one command.
    const nuevo = escritor.bpmnFactory.create('bpmn:ExtensionElements', { values: hijos });
    nuevo.$parent = bo;
    for (const hijo of hijos) hijo.$parent = nuevo;
    escritor.modeling.updateModdleProperties(elemento, bo, { extensionElements: nuevo });
    return;
  }
  for (const hijo of hijos) hijo.$parent = ext;
  const nuevos: ElementoModdle[] = [];
  let puestos = false;
  for (const v of valores) {
    if (v.$type !== tipo) nuevos.push(v);
    else if (!puestos) {
      puestos = true;
      nuevos.push(...hijos);
    }
  }
  if (!puestos) nuevos.push(...hijos);
  escritor.modeling.updateModdleProperties(elemento, ext, { values: nuevos });
}

/** Quita un `lila:*`. El resto de `extensionElements` no se toca. */
export function quitarExtension(
  escritor: Escritor,
  elemento: ElementoLienzo,
  hijo: ElementoModdle,
): void {
  const ext = elemento.businessObject.extensionElements;
  if (ext === undefined) return;
  escritor.modeling.updateModdleProperties(elemento, ext, {
    values: (ext.values ?? []).filter((v) => v !== hijo),
  });
}

/* ------------------------------------------------------------------ *
 * Suppliers and customers (#1013, RM-06 § 2).
 * ------------------------------------------------------------------ */

const PARTY_ELEMENT: Readonly<Record<PartyList, string>> = { suppliers: 'lilasipoc:Supplier', customers: 'lilasipoc:Customer' };

/** The participants of the diagram that show `proceso`, in the order of the file. */
function poolsDe(proceso: ElementoLienzo): ElementoLienzo[] {
  const definiciones = proceso.businessObject.$parent as { rootElements?: { $type: string; participants?: ElementoModdle[] }[] } | undefined;
  return (definiciones?.rootElements ?? [])
    .flatMap((raiz) => raiz.participants ?? [])
    .filter((pool) => pool.processRef === proceso.businessObject)
    .map((pool) => ({ id: pool.id ?? '', type: pool.$type, businessObject: pool }));
}

/**
 * A list of the parties of a process, as the engine's `processParties` reads it: its own entries and
 * then those of its pools, the first of each `type` and `ref`, without those that have no `ref`.
 */
function partesDe(titulares: readonly ElementoLienzo[], lista: PartyList): Map<string, { entrada: PartyEntry; hijo: ElementoModdle }> {
  const partes = new Map<string, { entrada: PartyEntry; hijo: ElementoModdle }>();
  for (const hijo of titulares.flatMap((titular) => leerExtensiones(titular, PARTY_ELEMENT[lista]))) {
    const entrada = { type: hijo.type ?? '', ref: trimSpace(hijo.ref ?? '') };
    const clave = JSON.stringify([entrada.type, entrada.ref]);
    if (entrada.ref.trim() !== '' && !partes.has(clave)) partes.set(clave, { entrada, hijo });
  }
  return partes;
}

/** Sets the values of the `extensionElements` of `titular`; a container left empty goes. */
function ponerValores(escritor: Escritor, titular: ElementoLienzo, valores: ElementoModdle[]): void {
  const bo = titular.businessObject;
  const ext = bo.extensionElements;
  if (valores.length === 0) {
    if (ext !== undefined) escritor.modeling.updateModdleProperties(titular, bo, { extensionElements: undefined });
    return;
  }
  if (ext === undefined) {
    const nuevo = escritor.bpmnFactory.create('bpmn:ExtensionElements', { values: valores });
    nuevo.$parent = bo;
    for (const hijo of valores) hijo.$parent = nuevo;
    escritor.modeling.updateModdleProperties(titular, bo, { extensionElements: nuevo });
    return;
  }
  for (const hijo of valores) hijo.$parent = ext;
  escritor.modeling.updateModdleProperties(titular, ext, { values: valores });
}

/** A copy of `hijo` for another parent: as written, with the prefixes its attributes need there. */
function copiaDeParte(escritor: Escritor, lista: PartyList, hijo: ElementoModdle): ElementoModdle {
  const copia = escritor.bpmnFactory.create(PARTY_ELEMENT[lista], {
    ...(hijo.type === undefined ? {} : { type: hijo.type }),
    ref: hijo.ref,
  });
  const atributos = (hijo as { $attrs?: Record<string, unknown> }).$attrs ?? {};
  const destino = (copia as { $attrs?: Record<string, unknown> }).$attrs ?? {};
  Object.assign(destino, atributos);
  for (const nombre of Object.keys(atributos)) {
    if (!nombre.includes(':') || nombre.startsWith('xmlns:')) continue;
    const declaracion = `xmlns:${nombre.slice(0, nombre.indexOf(':'))}`;
    for (let en = hijo as { $attrs?: Record<string, unknown>; $parent?: unknown } | undefined; en !== undefined; en = en.$parent as typeof en) {
      const uri = en.$attrs?.[declaracion];
      if (uri === undefined) continue;
      // The root's declarations hold anywhere; one made nearer goes with the element.
      if (en.$parent !== undefined) destino[declaracion] = uri;
      break;
    }
  }
  return copia;
}

/**
 * Writes `siguiente` as the list `lista` of `proceso` (RM-06 § 2.4), as `annotateElement` does: an
 * entry that was there goes as found, each `type` and `ref` once, and the pools of the process keep
 * none of that list. The other extension elements stay as they are and the list stays where it was.
 * One undo step.
 */
export function escribirPartes(escritor: Escritor, proceso: ElementoLienzo, lista: PartyList, siguiente: readonly PartyEntry[]): void {
  const tipo = PARTY_ELEMENT[lista];
  const pools = poolsDe(proceso);
  const habia = partesDe([proceso, ...pools], lista);
  const antes = proceso.businessObject.extensionElements?.values ?? [];
  const nuevos = new Map<string, ElementoModdle>();
  for (const { type, ref } of siguiente) {
    const clave = JSON.stringify([type, ref]);
    const hijo = habia.get(clave)?.hijo;
    if (!nuevos.has(clave)) {
      nuevos.set(clave, hijo === undefined ? escritor.bpmnFactory.create(tipo, { type, ref })
        : antes.includes(hijo) ? hijo : copiaDeParte(escritor, lista, hijo));
    }
  }
  const otros = antes.filter((v) => v.$type !== tipo);
  const primero = antes.findIndex((v) => v.$type === tipo);
  const en = primero < 0 ? otros.length : primero;
  const hacer = (): void => {
    ponerValores(escritor, proceso, [...otros.slice(0, en), ...nuevos.values(), ...otros.slice(en)]);
    for (const pool of pools) {
      if (leerExtensiones(pool, tipo).length === 0) continue;
      ponerValores(escritor, pool, (pool.businessObject.extensionElements?.values ?? []).filter((v) => v.$type !== tipo));
    }
  };
  if (escritor.lote === undefined) hacer();
  else escritor.lote(hacer);
}

/** The two lists of `proceso`, over what the canvas holds. */
function PartesDelProceso({ proceso, escritor, refrescar, catalogo }: {
  proceso: ElementoLienzo;
  escritor: Escritor;
  refrescar: () => void;
  catalogo?: CatalogoPanel | undefined;
}): React.JSX.Element {
  const pools = poolsDe(proceso);
  const leer = (lista: PartyList): PartyEntry[] => [...partesDe([proceso, ...pools], lista).values()].map((parte) => parte.entrada);
  return (
    <ProcessParties
      entries={{ suppliers: leer('suppliers'), customers: leer('customers') }}
      onPool={PARTY_LISTS.filter((lista) => partesDe(pools, lista).size > 0)}
      catalog={catalogo}
      onChange={(lista, siguiente) => {
        escribirPartes(escritor, proceso, lista, siguiente);
        refrescar();
      }}
    />
  );
}

/** The `lilaobjects:` elements of one list of `titular`, by `type` and `ref`, without those that have no `ref` (#1255). */
function objetosDe(titular: ElementoLienzo, lista: ObjectList): Map<string, { entrada: PartyEntry; hijo: ElementoModdle }> {
  const objetos = new Map<string, { entrada: PartyEntry; hijo: ElementoModdle }>();
  for (const hijo of leerExtensiones(titular, OBJECT_ELEMENT[lista])) {
    const entrada = { type: hijo.type ?? '', ref: trimSpace(hijo.ref ?? '') };
    const clave = JSON.stringify([entrada.type, entrada.ref]);
    if (entrada.ref !== '' && !objetos.has(clave)) objetos.set(clave, { entrada, hijo });
  }
  return objetos;
}

/**
 * Writes `siguiente` as the list `lista` of `titular` alone (RM-08 § 5.3), as `annotateElement` does:
 * an entry that was there goes as found, each `type` and `ref` once, where the engine puts the list.
 */
export function escribirObjetos(escritor: Escritor, titular: ElementoLienzo, lista: ObjectList, siguiente: readonly PartyEntry[]): void {
  const tipo = OBJECT_ELEMENT[lista];
  const habia = objetosDe(titular, lista);
  const nuevos = new Map<string, ElementoModdle>();
  for (const { type, ref } of siguiente) {
    const clave = JSON.stringify([type, ref]);
    nuevos.set(clave, habia.get(clave)?.hijo ?? escritor.bpmnFactory.create(tipo, { type, ref }));
  }
  const otros = (titular.businessObject.extensionElements?.values ?? []).filter((v) => v.$type !== tipo);
  const en = objectPlace(otros, lista);
  ponerValores(escritor, titular, [...otros.slice(0, en), ...nuevos.values(), ...otros.slice(en)]);
}

/**
 * What a selected element uses and makes (#1255). They are written where its inputs and outputs are:
 * on the element, a pool included; a process that has pools is written on the first, as the engine
 * reads it (`poolOfProcess`). What the process of a pool holds counts for it too, so it is shown:
 * it is never moved, and removing a row takes it from whoever has it. One undo step.
 */
function ObjetosDelElemento({ elemento, escritor, refrescar, catalogo }: {
  elemento: ElementoLienzo;
  escritor: Escritor;
  refrescar: () => void;
  catalogo: CatalogoPanel;
}): React.JSX.Element {
  const proceso = procesoRelacionado(elemento);
  const titular = (elemento.businessObject.$type === 'bpmn:Process' ? poolsDe(elemento)[0] : undefined) ?? elemento;
  const titulares = proceso === undefined || proceso === titular ? [titular] : [proceso, titular];
  const leer = (lista: ObjectList): PartyEntry[] =>
    [...new Map(titulares.flatMap((t) => [...objetosDe(t, lista)])).values()].map((objeto) => objeto.entrada);
  return (
    <MakesUses
      entries={{ uses: leer('uses'), makes: leer('makes') }}
      catalog={catalogo}
      onChange={(lista, siguiente) => {
        const clave = ({ type, ref }: PartyEntry): string => JSON.stringify([type, ref]);
        const quedan = new Set(siguiente.map(clave));
        const habia = new Set(leer(lista).map(clave));
        const nuevas = siguiente.filter((entrada) => !habia.has(clave(entrada)));
        const hacer = (): void => {
          for (const quien of titulares) {
            const suyas = [...objetosDe(quien, lista).values()].map((objeto) => objeto.entrada);
            const resto = suyas.filter((entrada) => quedan.has(clave(entrada)));
            const mas = quien === titular ? nuevas : [];
            if (resto.length < suyas.length || mas.length > 0) escribirObjetos(escritor, quien, lista, [...resto, ...mas]);
          }
        };
        if (escritor.lote === undefined) hacer();
        else escritor.lote(hacer);
        refrescar();
      }}
    />
  );
}

/** Cambia atributos de un `lila:*` que ya está puesto. */
export function editarExtension(
  escritor: Escritor,
  elemento: ElementoLienzo,
  hijo: ElementoModdle,
  atributos: Record<string, unknown>,
): void {
  escritor.modeling.updateModdleProperties(
    elemento,
    hijo,
    normalizarReferencias(atributos),
  );
}

/**
 * BPMN admite varios `bpmn:documentation` por elemento; se leen todos, en orden, igual que hace
 * `readAnnotations` del motor.
 */
export function leerDocumentacion(elemento: ElementoLienzo): string {
  return (elemento.businessObject.documentation ?? [])
    .map((doc) => doc.text ?? '')
    .filter((t) => t !== '')
    .join('\n');
}

/**
 * Escribe la documentación como un solo hijo. Si ya había exactamente uno se reescribe su texto
 * en vez de añadir otro —eso es lo que garantiza que no se dupliquen—; si había varios, se
 * colapsan en uno, que es lo mismo que hace `annotateElement`. La cadena vacía la borra.
 */
export function escribirDocumentacion(
  escritor: Escritor,
  elemento: ElementoLienzo,
  texto: string,
): void {
  const bo = elemento.businessObject;
  const previas = bo.documentation ?? [];
  const [primera] = previas;

  if (texto === '') {
    escritor.modeling.updateProperties(elemento, { documentation: [] });
    return;
  }
  if (previas.length === 1 && primera !== undefined) {
    escritor.modeling.updateModdleProperties(elemento, primera, { text: texto });
    return;
  }
  const doc = escritor.bpmnFactory.create('bpmn:Documentation', { text: texto });
  doc.$parent = bo;
  escritor.modeling.updateProperties(elemento, { documentation: [doc] });
}

/** Cambia el `name`, que es una propiedad BPMN normal y no una extensión. */
export function escribirNombre(
  escritor: Escritor,
  elemento: ElementoLienzo,
  nombre: string,
): void {
  escritor.modeling.updateProperties(elemento, { name: nombre });
}

/** `bpmn:TextAnnotation` usa `text`, no la propiedad `name` de los flow nodes. */
export function escribirTextoAnotacion(
  escritor: Escritor,
  elemento: ElementoLienzo,
  texto: string,
): void {
  escritor.modeling.updateProperties(elemento, { text: texto });
}

/** Proceso seleccionado directamente o asociado al pool seleccionado. */
export function procesoRelacionado(elemento: ElementoLienzo): ElementoLienzo | undefined {
  if (elemento.businessObject.$type === 'bpmn:Process') return elemento;
  const processRef = elemento.businessObject.processRef;
  // The same rule as the engine's `annotateLilaElement` (`documentationHolder`, #559): a pool with
  // a process documents it there; anything else has no related process.
  const titular = documentationHolder({
    id: elemento.id,
    type: elemento.businessObject.$type,
    processRef: processRef?.id,
  });
  if (processRef === undefined || titular === elemento.id) return undefined;
  return { id: titular, type: processRef.$type, businessObject: processRef };
}

export function leerVersionTag(elemento: ElementoLienzo): string {
  return leerExtensiones(elemento, 'lila:VersionTag')[0]?.value ?? '';
}

export function escribirVersionTag(
  escritor: Escritor,
  proceso: ElementoLienzo,
  value: string,
): void {
  const [existente] = leerExtensiones(proceso, 'lila:VersionTag');
  const limpio = value.trim();
  if (limpio === '') {
    if (existente !== undefined) quitarExtension(escritor, proceso, existente);
    return;
  }
  if (existente === undefined) {
    anadirExtension(escritor, proceso, 'lila:VersionTag', { value: limpio });
  } else {
    editarExtension(escritor, proceso, existente, { value: limpio });
  }
}

/* ------------------------------------------------------------------ *
 * Etiquetas.
 * ------------------------------------------------------------------ */

/** Tipos RACI de `lila:responsibility` (`docs/BPMN_EXTENSION.md` § 2), en el idioma activo. */
export const raci = (): Strings['propiedades']['raci'] => strings().propiedades.raci;

/**
 * Los `lila:*Ref` que son una referencia suelta al catálogo, con su etiqueta y el texto de
 * ayuda del campo. With a catalog (`Props.catalogo`), the ones of a known catalog type get the
 * picker (#93, `SelectorCatalogo`); every field without a catalog keeps the typed id, and so do
 * risks, controls and KPIs until the project has one.
 */
export const referencias = (): Strings['propiedades']['referencias'] => strings().propiedades.referencias;

/** Nombre legible del `$type` en el idioma activo; si no está en la tabla, el tipo sin el prefijo. */
export function nombreDeTipo(tipo: string): string {
  return strings().propiedades.tipos[tipo] ?? tipo.replace(/^bpmn:/, '');
}

/* ------------------------------------------------------------------ *
 * Componente.
 * ------------------------------------------------------------------ */

interface Props {
  /** `null` mientras el lienzo no ha terminado de montarse. */
  modelador: Modelador | null;
  pestana: Exclude<PestanaId, 'simulacion'>;
  /**
   * Avisos de ahora mismo, para la sección «Proceso» de la cabecera sin selección (diseño 2d).
   * Es `validacion.avisos` de `App.tsx`: este panel no tiene otra vía para llegar a ese número
   * —no conoce el escenario activo ni el lint—, así que se lo pasan de fuera.
   */
  avisos?: number;
  /**
   * Ajuste «Avanzado» (#447/#471): con él apagado la cabecera enseña solo el tipo legible y la
   * fila Id se oculta —coherente con el resto del panel de escenario, ⌘K y la línea de cuello—;
   * con él encendido, como siempre (`tipo · id` + fila Id visible y copiable).
   */
  avanzado?: boolean;
  /**
   * #396: the «Quick view · simulation» block. `datos` is computed by the shell from the active
   * scenario and its last run (`vistaRapida.ts`) for the canvas id of the selected element, and
   * answers `null` for anything the simulation does not time — then the block is not drawn.
   * `onEditar` switches to Simulate on that step. Without it, no block at all.
   */
  simulacion?: {
    datos: (id: string) => VistaRapidaDatos | null;
    onEditar: (paso: 'times' | 'resources' | 'routes') => void;
  };
  /**
   * #93: the project's catalog. With it, roles, systems and documents are picked from the catalog
   * (`SelectorCatalogo`); without it (a loose diagram, bare benches) they are typed ids, as before.
   */
  catalogo?: CatalogoPanel | undefined;
  /**
   * #735: the processes a call activity can call, the canvas one left out; without it (a loose
   * diagram, a one-process project) the «Called process» field is hidden.
   */
  llamables?: readonly ProcesoLlamable[] | undefined;
  /** #972: the KPIs of the canvas process; without it a picked KPI says nothing of its value. */
  kpis?: FuenteKpi | undefined;
  /**
   * #1307: the quality records of the selected element, under the Documentation tab. `proceso` is the
   * slug of the canvas process. Without it there is no section.
   */
  quality?: (QualityCards & { readonly proceso: string }) | undefined;
  /** #1235: the released version of the process expired; said in the header of the process. */
  vencida?: string | null | undefined;
}

/** #735: another process of the project, as the «Called process» field offers it. */
export interface ProcesoLlamable {
  readonly slug: string;
  readonly name: string;
  /** The BPMN process ids its model declares: a `calledElement` naming one resolves to it. */
  readonly ids: readonly string[];
  /** The id a call writes (as `set-called-process`, #664); `undefined` when it cannot be told apart. */
  readonly processId: string | undefined;
}

/**
 * #735: the processes a call activity of `procesos[activo]` can call, each with the BPMN process id
 * a call names it by, as `set-called-process` (#664) picks it — its `model.id` when its model
 * declares it, else its only id — and none when another process declares that id too (the call
 * could not tell them apart). `undefined` for a project of fewer than two processes.
 */
export function procesosLlamables(procesos: readonly ProcessDocument[], activo: number): ProcesoLlamable[] | undefined {
  if (procesos.length < 2) return undefined;
  const declarados = procesos.map((p) => processIds(p.model.xml));
  return procesos.flatMap((p, i) => {
    if (i === activo) return [];
    const ids = declarados[i]!;
    const id = ids.includes(p.model.id) ? p.model.id : ids.length === 1 ? ids[0] : undefined;
    const compartido = id !== undefined && declarados.some((otros, j) => j !== i && otros.includes(id));
    return [{ slug: p.slug, name: p.name, ids, processId: compartido ? undefined : id }];
  });
}

export function PanelPropiedades({ modelador, pestana, avisos = 0, avanzado = false, simulacion, catalogo, llamables, kpis, vencida, quality }: Props): React.JSX.Element {
  const S = useStrings();
  const [seleccion, setSeleccion] = useState<ElementoLienzo[]>([]);
  // El moddle no es estado de React: se lee en cada render. Este contador es lo que fuerza a
  // releerlo cuando algo cambia, venga del panel o del lienzo.
  const [, refrescar] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (modelador === null) return;
    const leerSeleccion = (): void => {
      const elegidos = modelador.servicios.selection.get() as ElementoLienzo[];
      const raiz = modelador.servicios.rootElement?.() as ElementoLienzo | undefined;
      setSeleccion(
        elegidos.length === 0 && raiz?.businessObject.$type === 'bpmn:Process'
          ? [raiz]
          : elegidos,
      );
    };

    // Al montar puede haber ya algo seleccionado: `selection.changed` solo avisa de los cambios.
    leerSeleccion();
    const desuscribir = [
      modelador.suscribir(['selection.changed'], leerSeleccion),
      // Deshacer, edición directa en el lienzo o un import nuevo cambian el moddle por fuera
      // del panel; sin esto los campos seguirían enseñando lo anterior.
      modelador.suscribir(['element.changed', 'elements.changed', 'import.done'], refrescar),
    ];
    return () => {
      for (const off of desuscribir) off();
    };
  }, [modelador]);

  const elemento = seleccion.length === 1 ? seleccion[0] : undefined;
  const conKpis = catalogo?.conCatalogo === true && catalogo.objetos.some((o) => o.type === 'kpi');
  const lecturas = useLecturasKpi(kpis, conKpis && pestana === 'documentacion' && elemento !== undefined);

  // Sin lienzo, o varios elementos a la vez: el mensaje suelto de siempre. Lo de varios sigue
  // sin acción propia (LILA-060); la cabecera rica de abajo es solo para «nada» o «uno».
  if (modelador === null) return <p className="vacio">{S.propiedades.sinSeleccion}</p>;
  if (seleccion.length > 1) {
    // Colour is the one action that works on several at once (#452): one command, one ⌘Z.
    const pintar = modelador.servicios.colores?.pintar;
    return (
      <>
        <p className="vacio">{S.propiedades.variosSeleccionados(seleccion.length)}</p>
        {pintar !== undefined && (
          <div className="campos">
            <Colores elementos={seleccion} pintar={pintar} refrescar={refrescar} />
          </div>
        )}
      </>
    );
  }

  if (elemento === undefined) {
    return <PanelVacio registro={modelador.servicios.elementRegistry} avisos={avisos} vencida={vencida} />;
  }

  // The element records name: a floating label stands for what it labels; the process itself has its card.
  const nombrado = elemento.type === 'label' && elemento.labelTarget !== undefined ? elemento.labelTarget : elemento;

  return (
    <>
      <CabeceraElemento elemento={elemento} avanzado={avanzado} simulacion={simulacion} vencida={vencida} />
      {pestana === 'propiedades' ? (
        <Propiedades elemento={elemento} escritor={modelador.servicios} refrescar={refrescar} avanzado={avanzado} pintar={modelador.servicios.colores?.pintar} ancho={modelador.servicios.ancho} carriles={modelador.servicios.carriles} raiz={modelador.servicios.rootElement?.() as ElementoLienzo | undefined} llamables={llamables} />
      ) : (
        <Documentacion elemento={elemento} escritor={modelador.servicios} refrescar={refrescar} catalogo={catalogo} carrilRol={modelador.servicios.carrilRol} kpis={kpis === undefined ? undefined : { ...lecturas, onAbrir: kpis.onAbrir }} />
      )}
      {quality !== undefined && pestana === 'documentacion' && nombrado.businessObject.$type !== 'bpmn:Process' && (
        <QualitySection {...quality} className="calidad-en-panel" subject={{ process: quality.proceso, element: nombrado.id }} />
      )}
    </>
  );
}

/**
 * Cabecera sin selección (diseño «Turno 2», bloque 2d): un resumen del proceso —tamaño y
 * avisos— y los atajos que ya funcionan en la app. Solo entra por aquí cuando la raíz visible
 * no es un `bpmn:Process` (si lo es, `leerSeleccion` de arriba la elige sola): en un diagrama
 * con pools es donde de verdad se puede tener el lienzo abierto sin nada elegido.
 *
 * La vista rápida de simulación (#396) va en la cabecera **con** un elemento elegido
 * (`VistaRapida`), que es donde el diseño la pone: sin selección no hay actividad de la que hablar.
 */
function PanelVacio({ registro, avisos, vencida }: { registro: Servicios['elementRegistry']; avisos: number; vencida?: string | null | undefined }): React.JSX.Element {
  const S = useStrings();
  // Una figura, no una conexión: `Paleta.tsx` distingue una conexión por que no tiene caja
  // —sin `width`/`height`—, pero bpmn-js sí le pone un `width`/`height` de fábrica a una
  // conexión (los de su caja envolvente), así que ese par por sí solo contaba de más (QA de la
  // ronda 2 de #392: 29 en vez de 14). `waypoints` es lo que de verdad solo tiene una conexión
  // (`bpmn:SequenceFlow`, `bpmn:MessageFlow`, las asociaciones). Sin la raíz (no tiene padre), sin
  // las etiquetas externas y sin pools/carriles, que llevan su propia fila (QA de la ronda 1:
  // «Elements» solo cuenta lo que de verdad se ve como un nodo del proceso).
  const esFigura = (el: Elemento): boolean =>
    el.parent != null && el.labelTarget == null && el.waypoints == null
    && el.width !== undefined && el.height !== undefined;
  const elementos = registro.filter(
    (el) => esFigura(el) && el.type !== 'bpmn:Lane' && el.type !== 'bpmn:Participant',
  ).length;
  const carriles = registro.filter((el) => el.type === 'bpmn:Lane');
  // Un pool sin carriles propios sigue siendo una fila de esta cuenta —es donde vive el proceso
  // cuando no está subdividido—; uno que sí los tiene ya está representado por ellos, para no
  // contarlo dos veces. El padre de un carril, en diagram-js, es el pool que lo dibuja.
  const poolsConCarriles = new Set(carriles.map((el) => el.parent));
  const poolsSinCarriles = registro.filter((el) => el.type === 'bpmn:Participant' && !poolsConCarriles.has(el));
  const poolsYCarriles = carriles.length + poolsSinCarriles.length;
  return (
    <div className="propiedades-vacio">
      <p className="propiedades-vacio-titulo">{S.propiedades.nadaSeleccionado}</p>
      <p className="propiedades-vacio-pista">{S.propiedades.pistaSeleccion}</p>
      <section className="propiedades-seccion">
        <h3>{S.propiedades.proceso}</h3>
        {vencida != null && <p className="propiedades-vencida">{vencida}</p>}
        <FilaResumen etiqueta={S.propiedades.elementos} valor={elementos} />
        <FilaResumen etiqueta={S.propiedades.carriles} valor={poolsYCarriles} />
        <FilaResumen etiqueta={S.propiedades.avisos} valor={avisos} />
      </section>
      <section className="propiedades-seccion">
        <h3>{S.propiedades.atajos}</h3>
        {/* Two entries of the one shortcut map (#413); the full list lives in Settings and in
            docs/SHORTCUTS.md. `ValidationMarkers.ts` shows the same pair on the canvas. */}
        <FilaResumen etiqueta={S.propiedades.renombrar} valor={<kbd>{etiqueta(atajoPorId('renombrar'), MAC)}</kbd>} />
        <FilaResumen etiqueta={S.app.pestanas.propiedades} valor={<kbd>{etiqueta(atajoPorId('irPanel'), MAC)}</kbd>} />
      </section>
    </div>
  );
}

/** Una fila «etiqueta a la izquierda, valor mono a la derecha» de la cabecera sin selección. */
function FilaResumen({ etiqueta, valor }: { etiqueta: string; valor: React.ReactNode }): React.JSX.Element {
  return (
    <div className="propiedades-fila">
      <span>{etiqueta}</span>
      <output className="mono">{valor}</output>
    </div>
  );
}

/**
 * Cabecera con un elemento elegido (diseño 2d): su icono de la paleta, el nombre (o el tipo
 * legible si no tiene) y la línea técnica `$type · id`. `Propiedades`/`Documentacion` no cambian:
 * esto solo se pinta encima de las dos.
 *
 * Con «Avanzado» apagado (#471, must-fix del QA de #480) la línea técnica enseña el tipo
 * **legible** (`nombreDeTipo`, sin `mono`: eso es para ids y números, no para prosa) en vez del
 * `$type` crudo (`bpmn:Task`) —sigue siendo lo único que le dice el tipo a quien no conoce el
 * `$type`— y se omite del todo si coincide con el nombre ya enseñado arriba (un elemento sin
 * nombre repetiría «Sequence flow / Sequence flow»). El id sigue visible (y copiable, no
 * editable) en la fila «Id» de `Propiedades` cuando el ajuste está encendido, coherente con #447.
 */
function CabeceraElemento({ elemento, avanzado, simulacion, vencida }: {
  elemento: ElementoLienzo;
  avanzado: boolean;
  simulacion?: Props['simulacion'];
  vencida?: string | null | undefined;
}): React.JSX.Element {
  // Un clic en la etiqueta flotante selecciona la etiqueta, no la figura: sin esto el encabezado
  // enseñaría el `type` genérico `'label'` y el id con el sufijo `_label` en vez de los de verdad.
  const real = elemento.type === 'label' && elemento.labelTarget !== undefined ? elemento.labelTarget : elemento;
  // Solo hace falta para el evento intermedio de captura y el de límite (`iconoDeTipo`); el
  // resto de tipos lo ignora.
  const eventDefinitionType = real.businessObject.eventDefinitions?.[0]?.$type;
  const icono = iconoDeTipo(real.type, eventDefinitionType);
  const nombre = real.businessObject.name?.trim() || nombreDeTipo(real.type);
  const tipoLegible = nombreDeTipo(real.type);
  const lineaTecnica = avanzado ? `${real.type} · ${real.id}` : tipoLegible;
  const datos = simulacion?.datos(real.id) ?? null;
  return (
    <>
      <div className="propiedades-cabecera">
        {icono !== undefined && <span className={`bpmn-icon-${icono}`} aria-hidden="true" />}
        <div>
          <div className="propiedades-cabecera-nombre">{nombre}</div>
          {(avanzado || lineaTecnica !== nombre) && (
            <div className={avanzado ? 'propiedades-cabecera-tipo mono' : 'propiedades-cabecera-tipo'}>
              {lineaTecnica}
            </div>
          )}
          {real.type === 'bpmn:Process' && vencida != null && <p className="propiedades-vencida">{vencida}</p>}
        </div>
      </div>
      {datos !== null && simulacion !== undefined && <VistaRapida datos={datos} onEditar={simulacion.onEditar} />}
    </>
  );
}

/**
 * #396: «Quick view · simulation» (design 2d) — what the active scenario says about this activity
 * and how long it waited in the last run, read-only, with a way into the step that edits it.
 */
function VistaRapida({ datos, onEditar }: {
  datos: VistaRapidaDatos;
  onEditar: (paso: 'times' | 'resources' | 'routes') => void;
}): React.JSX.Element {
  const S = useStrings();
  const P = S.propiedades;
  if (datos.rutas !== undefined) {
    const R = S.rutas;
    return (
      <section className="propiedades-seccion vista-rapida" aria-label={R.propiedadesTitulo}>
        <h3>{R.propiedadesTitulo}</h3>
        <p className={datos.rutas.cuadra ? 'vista-rapida-rutas' : 'vista-rapida-rutas error'}>{datos.rutas.resumen}</p>
        <div className="vista-rapida-enlaces">
          <button type="button" className="enlace" onClick={() => { onEditar('routes'); }}>{R.editarReparto}</button>
        </div>
      </section>
    );
  }
  return (
    <section className="propiedades-seccion vista-rapida" aria-label={P.vistaRapida}>
      <h3>{P.vistaRapida}</h3>
      <FilaResumen etiqueta={P.vistaTiempo} valor={datos.tiempo} />
      {datos.recurso !== null && <FilaResumen etiqueta={P.vistaRecurso} valor={datos.recurso} />}
      <FilaResumen
        etiqueta={datos.espera === null || datos.espera.p95 ? P.vistaEsperaP95 : P.vistaEsperaMedia}
        valor={datos.espera === null ? P.vistaSinCorrida : datos.espera.texto}
      />
      <div className="vista-rapida-enlaces">
        <button type="button" className="enlace" onClick={() => { onEditar('times'); }}>{P.editarEnTiempos}</button>
        {datos.recurso !== null && (
          <button type="button" className="enlace" onClick={() => { onEditar('resources'); }}>{P.editarEnRecursos}</button>
        )}
      </div>
    </section>
  );
}

interface PropsPestana {
  elemento: ElementoLienzo;
  escritor: Escritor;
  refrescar: () => void;
}

function Propiedades({
  elemento,
  escritor,
  refrescar,
  avanzado = false,
  pintar,
  ancho,
  carriles,
  raiz,
  llamables,
}: PropsPestana & {
  avanzado?: boolean;
  pintar?: ((elementos: ElementoColoreable[], color: ColorId | null) => void) | undefined;
  ancho?: Servicios['ancho'];
  /** Lane operations (#596): the lane list of a pool or lane, and a lane's size. */
  carriles?: Servicios['carriles'];
  /** The canvas root, where the extended attribute definitions are found (#509). */
  raiz?: ElementoLienzo | undefined;
  llamables?: readonly ProcesoLlamable[] | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const [copiado, setCopiado] = useState(false);
  const bo = elemento.businessObject;
  // `bpmn:association` y algún artefacto más no tienen atributo `name`: escribírselo produciría
  // un XML que no valida contra el esquema BPMN.
  const admiteNombre = bo.$descriptor?.propertiesByName?.name !== undefined;
  const esAnotacion = bo.$type === 'bpmn:TextAnnotation';
  const proceso = procesoRelacionado(elemento);
  // A floating label's own `type`/`id` are the diagram's `_label` shape, not the labelled
  // element's — same resolution as `CabeceraElemento` (#485).
  const real = elemento.type === 'label' && elemento.labelTarget !== undefined ? elemento.labelTarget : elemento;

  return (
    <div className="campos">
      {esAnotacion ? (
        <label className="campo">
          <span>{S.propiedades.textoAnotacion}</span>
          <textarea
            aria-label={S.propiedades.textoAnotacion}
            rows={4}
            value={bo.text ?? ''}
            onChange={(e) => {
              escribirTextoAnotacion(escritor, elemento, e.target.value);
              refrescar();
            }}
          />
        </label>
      ) : (
        <label className="campo">
          <span>{S.propiedades.nombre}</span>
          <input
            type="text"
            value={bo.name ?? ''}
            disabled={!admiteNombre}
            placeholder={admiteNombre ? S.propiedades.sinNombre : S.propiedades.tipoSinNombre}
            onChange={(e) => {
              // ponytail: una entrada del `commandStack` por pulsación, así que Cmd+Z deshace
              // letra a letra. Es lo que hace el panel de bpmn-js. Agrupar las pulsaciones
              // seguidas en un solo comando es un ticket propio si llega a molestar.
              escribirNombre(escritor, elemento, e.target.value);
              refrescar();
            }}
          />
        </label>
      )}

      {proceso !== undefined && proceso !== elemento && (
        <label className="campo">
          <span>{S.propiedades.nombreProceso}</span>
          <input
            type="text"
            aria-label={S.propiedades.nombreProceso}
            value={proceso.businessObject.name ?? ''}
            onChange={(e) => {
              escribirNombre(escritor, proceso, e.target.value);
              refrescar();
            }}
          />
        </label>
      )}

      <div className="campo">
        <span>{S.propiedades.tipo}</span>
        <output>{nombreDeTipo(real.type)}</output>
      </div>

      {llamables !== undefined && real.type === 'bpmn:CallActivity' && <CampoLlamada elemento={real} escritor={escritor} procesos={llamables} refrescar={refrescar} />}

      {avanzado && (
        <div className="campo">
          <span>{S.propiedades.id}</span>
          <div className="fila">
            <output className="mono">{real.id}</output>
            <button
              type="button"
              className="boton"
              onClick={() => {
                // Sin contexto seguro (la demo servida por http desde otra máquina) el navegador
                // no expone `navigator.clipboard`, y con el permiso denegado `writeText` rechaza:
                // ni una cosa ni la otra pueden tumbar el panel. El id se queda a la vista y se
                // copia a mano, que es lo que se puede hacer ahí.
                const portapapeles = navigator.clipboard as Clipboard | undefined;
                void portapapeles
                  ?.writeText(real.id)
                  .then(() => {
                    setCopiado(true);
                    setTimeout(() => {
                      setCopiado(false);
                    }, 1200);
                  })
                  .catch(() => undefined);
              }}
            >
              {copiado ? S.propiedades.copiado : S.propiedades.copiar}
            </button>
          </div>
        </div>
      )}

      {ancho !== undefined && conAncho(real) && <CampoAncho key={real.id} forma={real as ElementoLienzo & Caja} ancho={ancho} refrescar={refrescar} />}

      {carriles !== undefined && esCarrilConTamano(real) && <CampoTamanoCarril key={real.id} carril={real as unknown as Forma} carriles={carriles} refrescar={refrescar} />}

      {carriles !== undefined && <ListaCarriles elemento={real} carriles={carriles} escritor={escritor} refrescar={refrescar} />}

      {pintar !== undefined && <Colores elementos={[elemento]} pintar={pintar} refrescar={refrescar} />}

      {raiz !== undefined && <AtributosDelElemento elemento={real} raiz={raiz} escritor={escritor} refrescar={refrescar} />}
    </div>
  );
}

interface Caja { x: number; y: number; width: number; height: number }

/**
 * #735: «Called process» of a call activity. Picking a process writes the BPMN process id a call
 * names it by (`ProcesoLlamable.processId`) into `calledElement`, one canvas command; «None»
 * removes it. A `calledElement` that names no other process (#461's rule: the id or its local
 * part) is shown as its text, marked, and stays until another choice is made.
 */
function CampoLlamada({ elemento, escritor, procesos, refrescar }: {
  elemento: ElementoLienzo;
  escritor: Escritor;
  procesos: readonly ProcesoLlamable[];
  refrescar: () => void;
}): React.JSX.Element {
  const S = useStrings();
  const actual = elemento.businessObject.calledElement?.trim() ?? '';
  const local = actual.slice(actual.lastIndexOf(':') + 1);
  const indice = actual === '' ? -1 : procesos.findIndex((p) => p.ids.includes(actual) || p.ids.includes(local));
  const sinResolver = actual !== '' && indice < 0;
  const idAviso = `llamada-${elemento.id}-aviso`;
  return (
    <label className="campo">
      <span>{S.propiedades.procesoLlamado}</span>
      <select
        aria-label={S.propiedades.procesoLlamado}
        aria-invalid={sinResolver}
        {...(sinResolver ? { 'aria-describedby': idAviso } : {})}
        value={actual === '' ? '' : sinResolver ? '-' : String(indice)}
        onChange={(e) => {
          const elegido = e.target.value === '' ? undefined : procesos[Number(e.target.value)]?.processId;
          if (e.target.value !== '' && elegido === undefined) return;
          escritor.modeling.updateModdleProperties(elemento, elemento.businessObject, { calledElement: elegido });
          refrescar();
        }}
      >
        <option value="">{S.propiedades.procesoLlamadoNinguno}</option>
        {sinResolver && <option value="-" disabled>{actual}</option>}
        {procesos.map((p, i) => <option key={p.slug} value={String(i)} disabled={p.processId === undefined}>{p.name}</option>)}
      </select>
      {sinResolver && <small id={idAviso} className="error">{S.propiedades.procesoLlamadoSinResolver}</small>}
    </label>
  );
}

/**
 * A size in diagram units: the width of a task or call activity (#563), the height of a lane
 * (#596). It keeps a draft and writes it on blur or Enter, and only if it fits; an invalid draft
 * stays on screen with the reason and the diagram keeps its size. Escape, undo or a drag on the
 * canvas drop it.
 */
function CampoMedida({ id, etiqueta, valor, minimo, maximo, mensajes, aplicar, className }: {
  id: string;
  etiqueta: string;
  valor: number;
  minimo: number;
  maximo: number;
  mensajes: { vacio: string; numero: string; minimo: (n: number) => string; maximo: (n: number) => string };
  aplicar: (valor: number) => void;
  className?: string;
}): React.JSX.Element {
  const guardado = String(valor);
  const [borrador, setBorrador] = useState<string | null>(null);
  useEffect(() => setBorrador(null), [guardado]);
  const mostrado = borrador ?? guardado;
  const problema = problemaDeMedida(mostrado, minimo, maximo);
  const idError = `${id}-error`;
  const confirmar = (): void => {
    if (borrador === null || problemaDeMedida(borrador, minimo, maximo) !== null) return;
    setBorrador(null);
    if (Number(borrador) === valor) return;
    aplicar(Number(borrador));
  };
  return (
    <label className={className === undefined ? 'campo' : `campo ${className}`}>
      <span>{etiqueta}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={etiqueta}
        aria-invalid={problema !== null}
        {...(problema === null ? {} : { 'aria-describedby': idError })}
        value={mostrado}
        onChange={(e) => setBorrador(e.target.value)}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmar();
          if (e.key === 'Escape') setBorrador(null);
        }}
      />
      {problema !== null && (
        <small id={idError} className="error" role="alert">
          {problema === 'minimo' ? mensajes.minimo(minimo) : problema === 'maximo' ? mensajes.maximo(maximo) : mensajes[problema]}
        </small>
      )}
    </label>
  );
}

/** The width of a task or call activity (#563), in diagram units. */
function CampoAncho({ forma, ancho, refrescar }: {
  forma: ElementoLienzo & Caja;
  ancho: NonNullable<Servicios['ancho']>;
  refrescar: () => void;
}): React.JSX.Element {
  const S = useStrings();
  return (
    <CampoMedida
      id={`ancho-${forma.id}`}
      etiqueta={S.propiedades.ancho}
      valor={forma.width}
      minimo={ANCHO_MINIMO}
      maximo={ANCHO_MAXIMO}
      mensajes={S.propiedades.anchoProblemas}
      aplicar={(valor) => {
        ancho.fijar(forma, valor);
        refrescar();
      }}
    />
  );
}

/* ------------------------------------------------------------------ *
 * Lanes (#596): the size of a selected lane, and the lane list of a pool.
 * ------------------------------------------------------------------ */

/**
 * The lanes whose size the field sets: lanes of a horizontal pool without nested lanes. bpmn-js
 * moves only the lanes, not their elements, when a vertical lane changes width without
 * compensating its neighbour, so those keep the canvas handles only.
 */
const esCarrilConTamano = (el: ElementoLienzo): boolean => {
  const forma = el as unknown as Forma;
  return forma.type === 'bpmn:Lane' && !vertical(forma) && carrilesDe(forma).length === 0;
};

function CampoTamanoCarril({ carril, carriles, refrescar }: {
  carril: Forma;
  carriles: NonNullable<Servicios['carriles']>;
  refrescar: () => void;
}): React.JSX.Element {
  const S = useStrings();
  const minimo = tamanoMinimo(carril);
  // Above bpmn-js's own minimum the limit comes from the lane's elements, and the message says so.
  const P = S.carriles.medidaProblemas;
  const mensajes = minimo > TAMANO_MINIMO ? P : { ...P, minimo: P.minimoVacio };
  return (
    <CampoMedida
      id={`alto-${carril.id}`}
      className="carriles-modelar"
      etiqueta={S.carriles.alto}
      valor={carril.height}
      minimo={minimo}
      maximo={TAMANO_MAXIMO}
      mensajes={mensajes}
      aplicar={(valor) => {
        carriles.fijarTamano(carril, valor);
        refrescar();
      }}
    />
  );
}

/**
 * The lanes of a selected pool, or of the selected lane's pool (or parent lane), in drawing order
 * (design 07): each with its number, its name — edited in place —, how many elements it holds and
 * its size, and ↑ ↓ ✕. ✕ asks first when the lane holds elements; deleting follows bpmn-js (the
 * neighbours take its room and its elements stay in the pool). «+ Add a lane at the end» closes
 * the list. Every operation is one undo step. `app.css` hides the section outside Model.
 */
function ListaCarriles({ elemento, carriles, escritor, refrescar }: {
  elemento: ElementoLienzo;
  carriles: NonNullable<Servicios['carriles']>;
  escritor: Escritor;
  refrescar: () => void;
}): React.JSX.Element | null {
  const S = useStrings();
  const C = S.carriles;
  const forma = elemento as unknown as Forma;
  const contenedor = forma.type === 'bpmn:Lane' ? forma.parent : forma.type === 'bpmn:Participant' && isExpanded(forma as never) ? forma : undefined;
  const [borrando, setBorrando] = useState<Forma | null>(null);
  /** `${lane id}:${what}` to focus after the next render: a moved row is a new DOM position. */
  const [enfocar, setEnfocar] = useState<string | null>(null);
  const seccion = useRef<HTMLElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelarBorrado = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const d = dialogo.current;
    if (borrando === null || d === null || d.open) return;
    d.showModal();
    // The safe choice first: Enter right after the dialog opens must not delete the lane.
    cancelarBorrado.current?.focus();
  }, [borrando]);
  useEffect(() => {
    if (enfocar === null) return;
    setEnfocar(null);
    const [id, que] = enfocar.split(':') as [string, string];
    const botones = [...(seccion.current?.querySelectorAll<HTMLElement>('[data-carril]') ?? [])];
    const de = (accion: string): HTMLElement | undefined =>
      botones.find((b) => b.dataset['carril'] === id && b.dataset['accion'] === accion && !(b as HTMLButtonElement).disabled);
    // At the edge the arrow just pressed is disabled: the other one, then the name, keep the place.
    (de(que) ?? de(que === 'arriba' ? 'abajo' : 'arriba') ?? de('nombre') ?? seccion.current?.querySelector<HTMLElement>('.anadir'))?.focus();
  }, [enfocar]);
  if (contenedor === undefined) return null;

  const lista = carrilesDe(contenedor);
  const { tam } = lista[0] === undefined ? { tam: 'height' as const } : eje(lista[0]);
  const v = vertical(contenedor);
  const nombreContenedor = contenedor.type === 'bpmn:Lane'
    ? nombreCarril(contenedor)
    : String(contenedor.businessObject.get?.('name') ?? '').trim() || nombreDeTipo('bpmn:Participant');
  const cerrar = (): void => {
    dialogo.current?.close();
    setBorrando(null);
  };
  const borrar = (carril: Forma): void => {
    carriles.quitar(carril);
    setEnfocar('-:anadir');
    refrescar();
  };

  return (
    <section ref={seccion} className="grupo lista-carriles carriles-modelar" aria-label={C.lista(nombreContenedor)}>
      <div className="lista-carriles-cabecera">
        <h3>{C.titulo}</h3>
        <small>{C.pista}</small>
      </div>
      <ol>
        {lista.map((carril, i) => {
          const nombre = nombreCarril(carril);
          const actual = carril === forma;
          const mover = (direccion: 'arriba' | 'abajo'): void => {
            carriles.mover(carril, direccion);
            setEnfocar(`${carril.id}:${direccion}`);
            refrescar();
          };
          return (
            <li key={carril.id} className={actual ? 'actual' : undefined} aria-current={actual ? 'true' : undefined}>
              <span className="mono lista-carriles-num" aria-hidden="true">{i + 1}</span>
              <div className="lista-carriles-datos">
                <input
                  type="text"
                  aria-label={C.nombreDe(i + 1)}
                  placeholder={C.sinNombre(i + 1)}
                  value={String(carril.businessObject.get?.('name') ?? '')}
                  data-carril={carril.id}
                  data-accion="nombre"
                  onChange={(e) => {
                    escribirNombre(escritor, carril as unknown as ElementoLienzo, e.target.value);
                    refrescar();
                  }}
                />
                <small>{C.resumen(elementosDe(carril), v ? C.ancho : C.alto, Math.round(carril[tam]))}</small>
              </div>
              <button type="button" className="quitar" data-carril={carril.id} data-accion="arriba" disabled={i === 0}
                aria-label={v ? C.aLaIzquierda(nombre) : C.subir(nombre)} title={v ? C.aLaIzquierda(nombre) : C.subir(nombre)}
                onClick={() => mover('arriba')}>{v ? '←' : '↑'}</button>
              <button type="button" className="quitar" data-carril={carril.id} data-accion="abajo" disabled={i === lista.length - 1}
                aria-label={v ? C.aLaDerecha(nombre) : C.bajar(nombre)} title={v ? C.aLaDerecha(nombre) : C.bajar(nombre)}
                onClick={() => mover('abajo')}>{v ? '→' : '↓'}</button>
              <button type="button" className="quitar" data-carril={carril.id} data-accion="borrar"
                aria-label={C.borrar(nombre)} title={C.borrar(nombre)}
                onClick={() => {
                  if (elementosDe(carril) > 0) setBorrando(carril);
                  else borrar(carril);
                }}>{S.propiedades.cruz}</button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="anadir"
        onClick={() => {
          const nuevo = carriles.insertar(contenedor, lista.length);
          setEnfocar(`${nuevo.id}:nombre`);
          refrescar();
        }}
      >
        {C.anadirAlFinal}
      </button>
      <small className="lista-carriles-ayuda">{C.ayuda}</small>

      {borrando !== null && (
        <dialog ref={dialogo} className="confirmar-reemplazo" aria-labelledby="carril-borrar-titulo" onCancel={(e) => { e.preventDefault(); cerrar(); }}>
          <form method="dialog" onSubmit={(e) => {
            e.preventDefault();
            const carril = borrando;
            cerrar();
            borrar(carril);
          }}>
            <h2 id="carril-borrar-titulo">{C.confirmarTitulo}</h2>
            <p>{C.confirmarTexto(nombreCarril(borrando), elementosDe(borrando))}</p>
            <div className="acciones">
              <button type="submit" className="boton primario">{C.confirmarBorrar}</button>
              <button ref={cancelarBorrado} type="button" className="boton" onClick={cerrar}>{S.app.cancelar}</button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}

/**
 * «None» plus the eight colours of `colores.ts` (#452), for one element or several. Shapes and
 * connections only: a process (its DI is the plane) has nothing to paint. A label paints the
 * element it belongs to.
 */
function Colores({ elementos, pintar, refrescar }: {
  elementos: ElementoLienzo[];
  pintar: (elementos: ElementoColoreable[], color: ColorId | null) => void;
  refrescar: () => void;
}): React.JSX.Element | null {
  const S = useStrings();
  const reales = [...new Set(elementos.map((el) =>
    (el.type === 'label' && el.labelTarget !== undefined ? el.labelTarget : el) as ElementoColoreable))].filter(pintable);
  if (reales.length === 0) return null;
  const actual = colorComun(reales);
  return (
    <div className="campo">
      <span>{S.propiedades.color}</span>
      <div className="colores" role="group" aria-label={S.propiedades.color}>
        {[{ id: null, fill: undefined, stroke: undefined }, ...COLORES].map((c) => (
          <button
            key={c.id ?? 'ninguno'}
            type="button"
            className={c.id === null ? 'color-muestra color-ninguno' : 'color-muestra'}
            aria-label={S.propiedades.colores[c.id ?? 'ninguno']}
            title={S.propiedades.colores[c.id ?? 'ninguno']}
            aria-pressed={actual === c.id}
            // Diagram colours, fixed hex that persist in the XML (`colores.ts`), not theme tokens.
            style={c.fill === undefined ? undefined : { background: c.fill, borderColor: c.stroke }}
            onClick={() => {
              pintar(reales, c.id);
              refrescar();
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** #972: the readings of the canvas process and the way to a KPI's detail. */
type KpisDelPanel = ReturnType<typeof useLecturasKpi> & Pick<FuenteKpi, 'onAbrir'>;

function Documentacion({ elemento, escritor, refrescar, catalogo, carrilRol, kpis }: PropsPestana & { catalogo?: CatalogoPanel | undefined; carrilRol?: Servicios['carrilRol']; kpis?: KpisDelPanel | undefined }): React.JSX.Element {
  const S = useStrings();
  const proceso = procesoRelacionado(elemento);
  const documentado = proceso ?? elemento;
  const responsabilidades = leerExtensiones(elemento, 'lila:Responsibility');

  return (
    <div className="campos">
      <label className="campo">
        <span>{proceso === undefined ? S.propiedades.descripcion : S.propiedades.descripcionProceso}</span>
        <textarea
          rows={5}
          value={leerDocumentacion(documentado)}
          placeholder={S.propiedades.descripcionPista}
          onChange={(e) => {
            escribirDocumentacion(escritor, documentado, e.target.value);
            refrescar();
          }}
        />
      </label>

      {proceso !== undefined && (
        <label className="campo">
          <span>{S.propiedades.versionProceso}</span>
          <input
            type="text"
            aria-label={S.propiedades.versionProceso}
            value={leerVersionTag(proceso)}
            placeholder={S.propiedades.versionPista}
            onChange={(e) => {
              escribirVersionTag(escritor, proceso, e.target.value);
              refrescar();
            }}
          />
        </label>
      )}

      <section className="grupo">
        <h3>{S.propiedades.responsabilidades}</h3>
        {responsabilidades.map((responsabilidad, i) => {
          // `type` es cadena libre en el esquema y no se valida al importar
          // (`docs/BPMN_EXTENSION.md` § 2): un archivo ajeno puede traer una responsabilidad sin
          // `type` o con uno que no es RACI. Enseñarla como «R» sería mentir sobre lo que dice el
          // archivo —y el XML seguiría diciendo otra cosa—, así que el valor real se añade como
          // opción propia, deshabilitada para que solo se pueda salir de ahí hacia un RACI.
          const tipo = responsabilidad.type ?? '';
          const esRaci = raci().some(([valor]) => valor === tipo);

          // El moddle no da una clave estable y el orden de la lista sí lo es: el índice vale.
          return (
            <div className="fila" key={i}>
              <select
                aria-label={S.propiedades.tipoResponsabilidad(i + 1)}
                value={tipo}
                onChange={(e) => {
                  editarExtension(escritor, elemento, responsabilidad, { type: e.target.value });
                  refrescar();
                }}
              >
                {!esRaci && (
                  <option value={tipo} disabled>
                    {tipo === '' ? S.propiedades.sinTipo : S.propiedades.noEsRaci(tipo)}
                  </option>
                )}
                {raci().map(([valor, etiqueta]) => (
                  <option key={valor} value={valor}>
                    {etiqueta}
                  </option>
                ))}
              </select>
              {catalogo !== undefined ? (
                <SelectorCatalogo
                  // What is being typed belongs to this element: another selection starts afresh.
                  key={elemento.id}
                  campo={S.propiedades.rol(i + 1)}
                  tipo="role"
                  valor={responsabilidad.roleRef}
                  catalogo={catalogo}
                  onElegir={(id) => {
                    editarExtension(escritor, elemento, responsabilidad, { roleRef: id });
                    refrescar();
                  }}
                />
              ) : (
                <input
                  type="text"
                  aria-label={S.propiedades.rol(i + 1)}
                  placeholder={S.propiedades.rolPista}
                  value={responsabilidad.roleRef ?? ''}
                  onChange={(e) => {
                    editarExtension(escritor, elemento, responsabilidad, { roleRef: e.target.value });
                    refrescar();
                  }}
                />
              )}
              <button
                type="button"
                className="quitar"
                title={S.propiedades.quitarResponsabilidad}
                aria-label={S.propiedades.quitarResponsabilidadN(i + 1)}
                onClick={() => {
                  quitarExtension(escritor, elemento, responsabilidad);
                  refrescar();
                }}
              >
                {S.propiedades.cruz}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="anadir"
          onClick={() => {
            anadirExtension(escritor, elemento, 'lila:Responsibility', { type: 'R', roleRef: '' });
            refrescar();
          }}
        >
          {S.propiedades.anadirResponsabilidad}
        </button>
      </section>

      {/* #734: a lane of a project (a loose diagram has no catalog) makes a role Responsible for its activities. */}
      {elemento.type === 'bpmn:Lane' && catalogo !== undefined && carrilRol !== undefined && (
        <LaneRole key={elemento.id} carril={elemento} catalogo={catalogo} carrilRol={carrilRol} />
      )}

      {referencias().map(([tipo, etiqueta, ayuda]) => {
        const comunes = { tipo, escritor, refrescar, catalogo, kpis: tipo === 'lila:KpiRef' ? kpis : undefined };
        if (!DEL_PROCESO.has(tipo)) return <ListaDeReferencias key={tipo} {...comunes} ayuda={ayuda} etiqueta={etiqueta} elemento={elemento} />;
        // RM-03 § 5.2: the risks, controls and KPIs of a pool are its process's, never the participant's.
        const enPool = elemento.businessObject.$type === 'bpmn:Participant';
        const destino = enPool ? proceso : elemento;
        const delProceso = tipo === 'lila:RiskRef' ? S.propiedades.riesgosDelProceso : tipo === 'lila:ControlRef' ? S.propiedades.controlesDelProceso : S.propiedades.kpisDelProceso;
        return (
          <Fragment key={tipo}>
            {destino !== undefined && <ListaDeReferencias key={destino.id} {...comunes} ayuda={ayuda} etiqueta={proceso === undefined ? etiqueta : delProceso} elemento={destino} />}
            {enPool && <EnElPool key={`pool:${elemento.id}`} {...comunes} etiqueta={etiqueta} pool={elemento} proceso={proceso} />}
          </Fragment>
        );
      })}

      {/* #1255: beside inputs and outputs; not in a loose diagram, not on data objects and stores. */}
      {catalogo !== undefined && !SIN_OBJETOS.has(elemento.businessObject.$type) && (
        <ObjetosDelElemento key={`objetos:${elemento.id}`} elemento={elemento} escritor={escritor} refrescar={refrescar} catalogo={catalogo} />
      )}

      {/* #1013: nothing selected (the process) or a pool with a process. */}
      {proceso !== undefined && <PartesDelProceso key={proceso.id} proceso={proceso} escritor={escritor} refrescar={refrescar} catalogo={catalogo} />}
    </div>
  );
}

/** The references a whole process holds (RM-03 § 5.2), typed until the project has a catalog. */
const DEL_PROCESO: ReadonlySet<string> = new Set(['lila:RiskRef', 'lila:ControlRef', 'lila:KpiRef']);

/**
 * The `lila:riskRef`/`controlRef`/`kpiRef` a participant holds (an older build, or by hand): read-only, with
 * one command that moves them to the pool's process. A pool without a process can only drop them.
 */
function EnElPool({ tipo, etiqueta, pool, proceso, escritor, refrescar, catalogo }: {
  tipo: string;
  etiqueta: string;
  pool: ElementoLienzo;
  proceso: ElementoLienzo | undefined;
  escritor: Escritor;
  refrescar: () => void;
  catalogo?: CatalogoPanel | undefined;
}): React.JSX.Element | null {
  const S = useStrings();
  const enPool = leerExtensiones(pool, tipo);
  if (enPool.length === 0) return null;
  const clase = pickerKindOf(tipo)!;
  const nombre = (id: string): string => {
    if (catalogo?.conCatalogo !== true) return id;
    const r = resolveReference(catalogo.objetos, clase, id);
    return r.state === 'object' ? r.label : r.state === 'unresolved' ? S.catalogo.noEnCatalogo(r.id) : id;
  };
  /** The button is about to go: the focus moves to the list it was about, or the first field. */
  const enfocar = (boton: HTMLElement): void => {
    const campos = boton.closest('.campos');
    (campos?.querySelector<HTMLElement>(`[data-anadir="${tipo}"]`) ?? campos?.querySelector('textarea'))?.focus();
  };
  const mover = (destino: ElementoLienzo): void => {
    const ya = new Set(leerExtensiones(destino, tipo).map((r) => r.ref));
    const hacer = (): void => {
      for (const referencia of enPool) {
        // The id exactly as it is held, resolved or not; an empty row and a repeated one add nothing.
        if ((referencia.ref ?? '') === '' || ya.has(referencia.ref)) continue;
        ya.add(referencia.ref);
        const hijo = anadirExtension(escritor, destino, tipo, {});
        hijo.ref = referencia.ref!;
        Object.assign((hijo as { $attrs?: object }).$attrs ?? {}, (referencia as { $attrs?: object }).$attrs);
      }
      reemplazarExtensiones(escritor, pool, tipo, []);
      // Nothing left on the participant: no empty container stays behind.
      if (pool.businessObject.extensionElements?.values?.length === 0) escritor.modeling.updateModdleProperties(pool, pool.businessObject, { extensionElements: undefined });
    };
    if (escritor.lote === undefined) hacer();
    else escritor.lote(hacer);
    refrescar();
  };

  return (
    <section className="grupo">
      <h3>{etiqueta}</h3>
      <p className="nota-pool">{proceso === undefined ? S.propiedades.enPoolSinProceso : S.propiedades.enElPool}</p>
      {enPool.map((referencia, i) => (
        <div className="fila" key={i}>
          <input type="text" readOnly aria-label={S.propiedades.referenciaEnPool(etiqueta, i + 1)} value={nombre(referencia.ref ?? '')} />
          {proceso === undefined && (
            <button
              type="button"
              className="quitar"
              title={S.propiedades.quitarDe(etiqueta)}
              aria-label={S.propiedades.quitarDeN(etiqueta, i + 1)}
              onClick={(e) => {
                enfocar(e.currentTarget);
                quitarExtension(escritor, pool, referencia);
                refrescar();
              }}
            >
              {S.propiedades.cruz}
            </button>
          )}
        </div>
      ))}
      {proceso !== undefined && (
        <button
          type="button"
          className="anadir"
          aria-label={S.propiedades.moverAlProcesoDe(etiqueta)}
          onClick={(e) => {
            enfocar(e.currentTarget);
            mover(proceso);
          }}
        >
          {S.propiedades.moverAlProceso}
        </button>
      )}
    </section>
  );
}

function ListaDeReferencias({
  tipo,
  etiqueta,
  ayuda,
  elemento,
  escritor,
  refrescar,
  catalogo,
  kpis,
}: PropsPestana & { tipo: string; etiqueta: string; ayuda: string; catalogo?: CatalogoPanel | undefined; kpis?: KpisDelPanel | undefined }): React.JSX.Element {
  const S = useStrings();
  const referencias = leerExtensiones(elemento, tipo);
  const anadir = useRef<HTMLButtonElement>(null);
  const riesgo = DEL_PROCESO.has(tipo);
  // Risks, controls and KPIs stay typed ids until the project has a catalog (version 3).
  const tipoCatalogo = catalogo === undefined || (riesgo && !catalogo.conCatalogo) ? null : pickerKindOf(tipo);

  return (
    <section className="grupo">
      <h3>{etiqueta}</h3>
      {referencias.map((referencia, i) => (
        <Fragment key={i}>
        <div className="fila">
          {catalogo !== undefined && tipoCatalogo !== null ? (
            <SelectorCatalogo
              key={elemento.id}
              campo={S.propiedades.referenciaN(etiqueta, i + 1)}
              tipo={tipoCatalogo}
              valor={referencia.ref}
              catalogo={catalogo}
              // A risk, control or KPI already on this element is not offered twice.
              {...(riesgo && { ocultos: new Set(referencias.filter((r) => r !== referencia).map((r) => r.ref ?? '')) })}
              onElegir={(id) => {
                editarExtension(escritor, elemento, referencia, { ref: id });
                refrescar();
              }}
            />
          ) : (
            <input
              type="text"
              aria-label={S.propiedades.referenciaN(etiqueta, i + 1)}
              placeholder={ayuda}
              value={referencia.ref ?? ''}
              onChange={(e) => {
                editarExtension(escritor, elemento, referencia, { ref: e.target.value });
                refrescar();
              }}
            />
          )}
          <button
            type="button"
            className="quitar"
            title={S.propiedades.quitarDe(etiqueta)}
            aria-label={S.propiedades.quitarDeN(etiqueta, i + 1)}
            onClick={() => {
              anadir.current?.focus();
              quitarExtension(escritor, elemento, referencia);
              refrescar();
            }}
          >
            {S.propiedades.cruz}
          </button>
        </div>
        {kpis !== undefined && <KpiDeFila kpis={kpis} id={referencia.ref ?? ''} elemento={elemento} catalogo={catalogo} />}
        </Fragment>
      ))}
      <button
        ref={anadir}
        data-anadir={tipo}
        type="button"
        className="anadir"
        aria-label={S.propiedades.anadirA(etiqueta)}
        onClick={() => {
          anadirExtension(escritor, elemento, tipo, { ref: '' });
          refrescar();
        }}
      >
        {S.propiedades.anadir}
      </button>
    </section>
  );
}

/** #972: beside a picked KPI, what it is worth here (RM-05 § 4.5) and the way to its detail. */
function KpiDeFila({ kpis, id, elemento, catalogo }: {
  kpis: KpisDelPanel; id: string; elemento: ElementoLienzo; catalogo?: CatalogoPanel | undefined;
}): React.JSX.Element | null {
  const S = useStrings();
  const K = S.tableroKpi;
  // By the list, not by key: an id is the user's text.
  const kpi = catalogo?.objetos.find((o) => o.type === 'kpi' && o.id === id);
  if (kpi === undefined) return null;
  const { lecturas, error } = kpis;
  const lugar = elemento.businessObject.$type === 'bpmn:Process' ? undefined : (elemento.businessObject as { id?: string }).id;
  const lectura = lecturas?.readings.find((r) => r.kpi === id && r.at?.element === lugar);
  return (
    <div className="kpi-de-fila">
      {lectura === undefined
        // Not read yet: the line keeps its place so the panel does not jump.
        ? <p className="kpi-nota">{error !== null ? K.error(error) : lecturas?.ilegible === true ? K.procesoSinLeer : K.pendiente}</p>
        : <KpiDato lectura={lectura} sinLeer={kpi['source'] === 'simulated' && corridaSinLeer(lecturas!.documento, processesOf(lecturas!.documento)[0]!.slug)} />}
      <button type="button" className="enlace" aria-label={`${S.detalleKpi.abrir} ${kpi.name}`} onClick={() => {
        // Without a reading there is no series to name: the detail opens on the first.
        kpis.onAbrir(id, lectura === undefined ? null : serieDeLectura(lecturas!.documento, lecturas!.today, lectura, kpi));
      }}>{S.detalleKpi.abrir}</button>
    </div>
  );
}
