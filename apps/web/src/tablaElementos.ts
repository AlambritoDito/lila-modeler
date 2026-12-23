/**
 * The cells of the `Elements` tab of the tables view that write the canvas process (#810, RM-03
 * § 10): which columns are written, the element's new value built with #804's helpers
 * (`withRaciLetter`, `parseIdListCell`), the checks before writing, and the write itself through the
 * Properties panel's writers — so that the result equals `annotateElements` on the same XML, and
 * bpmn-js's command stack records it (the caller wraps it in one `escritor.lote`).
 *
 * The value builder is pure; `leerElemento` and `escribirEdicion` only touch the moddle element
 * through the panel's functions (`PropertiesPanel.tsx`), so they run on bpmn-moddle in tests.
 */
import {
  parseIdListCell, validateAttributeValue, withRaciLetter, ATTRIBUTE_TYPES,
  type AttributeDefinition, type AttributeValue, type AttributeValueProblem, type ElementEdit, type RefKind, type Responsibility,
} from '@lila-modeler/engine/bpmn';
import { expectedTypeOf, referenceProblem, type CatalogObject } from '@lila-modeler/engine/project';
import { escribirValor } from './atributos';
import {
  escribirDocumentacion, escribirNombre, leerDocumentacion, leerExtensiones, reemplazarExtensiones,
  type ElementoLienzo, type Escritor,
} from './PropertiesPanel';

const LETRAS = ['R', 'A', 'C', 'I'] as const;
type Letra = (typeof LETRAS)[number];
/** The reference kinds the table writes; risk, control and KPI are picked in Properties (#798). */
export const REFERENCIAS_EDITABLES = ['systemRef', 'documentRef', 'input', 'output'] as const;
type Referencia = (typeof REFERENCIAS_EDITABLES)[number];

/** What a written column holds: `nombres` is the companion `<key>.name` (a picker), else the typed id cell. */
export type CeldaElemento =
  | { readonly campo: 'name' }
  | { readonly campo: 'documentation' }
  | { readonly campo: 'raci'; readonly letra: Letra; readonly nombres: boolean }
  | { readonly campo: 'ref'; readonly tipo: Referencia; readonly nombres: boolean }
  /** #812: one extended attribute (#509) of the canvas process, its column `attribute:<definition id>`. */
  | { readonly campo: 'atributo'; readonly definicion: AttributeDefinition };

/** #812: the key of the column of the attribute definition `id`. */
export const PREFIJO_ATRIBUTO = 'attribute:';
/** #812: whether the table can write a definition's values: a type this build knows. */
export const tipoConocido = (definicion: AttributeDefinition): boolean => (ATTRIBUTE_TYPES as readonly string[]).includes(definicion.type);

/**
 * The written column `key` is, or `null` for one the table does not write. #812: an attribute
 * column is written when `definiciones` (by id) has its definition and knows its type.
 */
export function celdaElemento(key: string, definiciones?: ReadonlyMap<string, AttributeDefinition>): CeldaElemento | null {
  if (key.startsWith(PREFIJO_ATRIBUTO)) {
    const definicion = definiciones?.get(key.slice(PREFIJO_ATRIBUTO.length));
    return definicion === undefined || !tipoConocido(definicion) ? null : { campo: 'atributo', definicion };
  }
  if (key === 'name' || key === 'documentation') return { campo: key };
  const nombres = key.endsWith('.name');
  const base = nombres ? key.slice(0, -'.name'.length) : key;
  if ((LETRAS as readonly string[]).includes(base)) return { campo: 'raci', letra: base as Letra, nombres };
  if ((REFERENCIAS_EDITABLES as readonly string[]).includes(base)) return { campo: 'ref', tipo: base as Referencia, nombres };
  return null;
}

/** The catalog type a list cell's ids must name (RM-03 § 8.2). */
export function tipoEsperado(celda: CeldaElemento): string {
  return celda.campo === 'raci' ? expectedTypeOf({ kind: 'responsibility' })! : celda.campo === 'ref' ? expectedTypeOf({ kind: celda.tipo })! : '';
}

/** `lila:systemRef` → `lila:SystemRef`, as the engine names the moddle types. */
const tipoModdle = (kind: string): string => `lila:${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
const RESPONSABILIDAD = 'lila:Responsibility';

/** What the element holds now, read from the live moddle as the Properties panel reads it. */
export interface EstadoElemento {
  readonly name: string;
  readonly documentation: string;
  readonly responsibilities: readonly Responsibility[];
  readonly refs: ReadonlyMap<RefKind, readonly string[]>;
  /** #812: every `lila:attributeValue` of the element, in file order. */
  readonly attributes: readonly AttributeValue[];
}

export function leerElemento(elemento: ElementoLienzo): EstadoElemento {
  const refs = new Map<RefKind, string[]>();
  for (const kind of REFERENCIAS_EDITABLES) refs.set(kind, leerExtensiones(elemento, tipoModdle(kind)).map((r) => r.ref ?? ''));
  return {
    name: elemento.businessObject.name ?? '',
    documentation: leerDocumentacion(elemento),
    responsibilities: leerExtensiones(elemento, RESPONSABILIDAD).map((r) => ({ type: r.type ?? '', roleRef: r.roleRef ?? '' })),
    refs,
    attributes: leerExtensiones(elemento, 'lila:AttributeValue').map((v) => ({ ref: v.ref ?? '', value: v.value ?? '' })),
  };
}

/** #812: the element's own values of attribute `ref`, in file order, the empty ones left out (as `effectiveAttributes`). */
export function valoresAtributo(valores: readonly AttributeValue[], ref: string): string[] {
  return valores.filter((v) => v.ref === ref && v.value !== '').map((v) => v.value);
}

/** A JSON array of strings, or `null`: how an attribute cell holds several values. */
function arregloDeTextos(texto: string): string[] | null {
  if (!texto.startsWith('[')) return null;
  try {
    const a: unknown = JSON.parse(texto);
    return Array.isArray(a) && a.every((x) => typeof x === 'string') ? a as string[] : null;
  } catch {
    return null;
  }
}

/**
 * #812: an attribute cell's text, which reads back (`leerTextoAtributo`) to exactly the same values,
 * whatever they hold (`, `, `;`, tabs, quotes): no value → `''`; one → the value itself; several, or
 * one that itself reads as a JSON array of strings → a JSON array. F2, a copy and a fill start from it.
 * On screen several values are joined by `, ` (`valoresAtributo`).
 */
export function textoAtributo(valores: readonly AttributeValue[], ref: string): string {
  const propios = valoresAtributo(valores, ref);
  if (propios.length === 0) return '';
  return propios.length === 1 && arregloDeTextos(propios[0]!) === null ? propios[0]! : JSON.stringify(propios);
}

/** #812: the values an attribute cell's text means: `''` none, a JSON array of strings its items, any other text one value. */
export function leerTextoAtributo(texto: string): string[] {
  if (texto === '') return [];
  return (arregloDeTextos(texto) ?? [texto]).filter((v) => v !== '');
}

/**
 * #812: the values after setting `ref` to `valor`, as `annotateElements` merges `attributes`: the
 * first value of `ref` replaced in place (`''` drops it), its other values dropped, a new one last.
 */
export function conValor(valores: readonly AttributeValue[], ref: string, valor: string): AttributeValue[] {
  let puesto = false;
  const out: AttributeValue[] = [];
  for (const v of valores) {
    if (v.ref !== ref) out.push(v);
    else if (!puesto) { puesto = true; if (valor !== '') out.push({ ref, value: valor }); }
  }
  if (!puesto && valor !== '') out.push({ ref, value: valor });
  return out;
}

/** The ids a list cell holds now. */
export function idsActuales(estado: EstadoElemento, celda: CeldaElemento): readonly string[] {
  if (celda.campo === 'raci') return estado.responsibilities.filter((r) => r.type === celda.letra).map((r) => r.roleRef);
  if (celda.campo === 'ref') return estado.refs.get(celda.tipo) ?? [];
  return [];
}

/** Why a cell was not written; the table words it. */
export type RechazoElemento =
  /** A character XML 1.0 cannot hold (U+0001…U+001F but tab and line breaks, U+FFFE/FFFF, a lone surrogate): written raw it makes the file unreadable. */
  | { readonly motivo: 'control'; readonly codigo: string }
  /** The id-list cell is not one (a `[` that is not a JSON array of non-empty strings). */
  | { readonly motivo: 'invalida' }
  | { readonly motivo: 'repetida'; readonly id: string; readonly tipo: string }
  /** An added id names no object of `tipo` (#822's `no-reference`); `encontrado` the type of the object that has it. */
  | { readonly motivo: 'sin-referencia'; readonly id: string; readonly tipo: string; readonly encontrado?: string }
  /** #812: the text does not fit the attribute's type (`validateAttributeValue`): never coerced. */
  | { readonly motivo: 'atributo'; readonly problema: AttributeValueProblem; readonly definicion: AttributeDefinition }
  /** #812: several values for one attribute: the table writes one (as `annotateElements`), never their text joined into one. */
  | { readonly motivo: 'varios' }
  /** #1043: the element holds `n` values of the attribute now, whatever the row shows: writing one would drop the others. */
  | { readonly motivo: 'tiene-varios'; readonly n: number };

/** The engine's `DROPPED` (`element-table.ts`): what XML 1.0 cannot carry. */
const NO_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|\p{Cs}/u;
const codigo = (c: string): string => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
/** The first character of `texto` XML 1.0 cannot hold, as `U+XXXX`, or `null`. #811: pasted catalog cells are held to it too. */
export function caracterNoXml(texto: string): string | null {
  const malo = NO_XML.exec(texto);
  return malo === null ? null : codigo(malo[0]);
}

export type EdicionElemento =
  | { readonly edit: Omit<ElementEdit, 'elementId'>; readonly cambia: boolean }
  | { readonly rechazo: RechazoElemento };

/**
 * The edit of one cell: what `annotateElements` would be given for it, and whether it changes what
 * the element holds. `texto` is the cell's text (a list cell's ids in the id-list cell format, as
 * the picker writes them too). Added ids are checked against `catalogo` when the project has one
 * (RM-03 § 8.2); an id the cell already holds is never re-checked, and without a catalog none is.
 */
export function edicionDeCelda(
  estado: EstadoElemento,
  celda: CeldaElemento,
  texto: string,
  catalogo: readonly CatalogObject[] | undefined,
): EdicionElemento {
  const malo = caracterNoXml(texto);
  if (malo !== null) return { rechazo: { motivo: 'control', codigo: malo } };
  if (celda.campo === 'name') return { edit: { name: texto }, cambia: texto !== estado.name };
  if (celda.campo === 'documentation') return { edit: { documentation: texto }, cambia: texto !== estado.documentation };
  if (celda.campo === 'atributo') {
    const { definicion } = celda;
    const nuevos = leerTextoAtributo(texto);
    const antes = valoresAtributo(estado.attributes, definicion.id);
    // The values the element holds again (its own cell copied, pasted or filled back, F2 + Enter): nothing to write.
    if (nuevos.length === antes.length && nuevos.every((v, i) => v === antes[i])) return { edit: { attributes: Object.fromEntries([[definicion.id, nuevos[0] ?? '']]) }, cambia: false };
    const n = estado.attributes.filter((v) => v.ref === definicion.id).length;
    if (n > 1) return { rechazo: { motivo: 'tiene-varios', n } };
    if (nuevos.length > 1) return { rechazo: { motivo: 'varios' } };
    const valor = nuevos[0] ?? '';
    // A JSON escape (`\u0001`) can hide a character XML cannot hold.
    const oculto = caracterNoXml(valor);
    if (oculto !== null) return { rechazo: { motivo: 'control', codigo: oculto } };
    const problema = validateAttributeValue(definicion, valor);
    if (problema !== null) return { rechazo: { motivo: 'atributo', problema, definicion } };
    return { edit: { attributes: Object.fromEntries([[definicion.id, valor]]) }, cambia: true };
  }

  const tipo = tipoEsperado(celda);
  const leida = parseIdListCell(texto);
  if ('refusal' in leida) {
    return { rechazo: leida.refusal === 'duplicate-reference' ? { motivo: 'repetida', id: leida.detail, tipo } : { motivo: 'invalida' } };
  }
  const ids = leida.ids.map((id) => id.trim());
  const repetida = ids.find((id, i) => ids.indexOf(id) !== i);
  if (repetida !== undefined) return { rechazo: { motivo: 'repetida', id: repetida, tipo } };
  const antes = idsActuales(estado, celda);
  if (catalogo !== undefined) {
    for (const id of ids) {
      if (antes.includes(id)) continue;
      const problema = referenceProblem(catalogo, tipo, celda.campo === 'raci' ? 'roleRef' : celda.tipo, id);
      if (problema === null) continue;
      const encontrado = problema.reason === 'no-reference' ? problema.found : undefined;
      return { rechazo: { motivo: 'sin-referencia', id, tipo, ...(encontrado === undefined ? {} : { encontrado }) } };
    }
  }
  const cambia = ids.length !== antes.length || ids.some((id, i) => id !== antes[i]);
  return celda.campo === 'raci'
    ? { edit: { responsibilities: withRaciLetter(estado.responsibilities, celda.letra, ids) }, cambia }
    : { edit: { refs: { [celda.tipo]: ids } }, cambia };
}

/**
 * Writes `edit` on the canvas element with the Properties panel's writers: name, documentation, and
 * the `lila:` entries of each kind given replaced in place. Run it inside one `escritor.lote`.
 */
export function escribirEdicion(escritor: Escritor, elemento: ElementoLienzo, edit: Omit<ElementEdit, 'elementId'>): void {
  // #811: an empty name removes the attribute, as `annotateElements` does (`name: ''`).
  if (edit.name === '') escritor.modeling.updateProperties(elemento, { name: undefined });
  else if (edit.name !== undefined) escribirNombre(escritor, elemento, edit.name);
  if (edit.documentation !== undefined) escribirDocumentacion(escritor, elemento, edit.documentation);
  if (edit.responsibilities !== undefined) {
    reemplazarExtensiones(escritor, elemento, RESPONSABILIDAD, edit.responsibilities.map(({ type, roleRef }) => ({ type, roleRef })));
  }
  for (const [kind, ids] of Object.entries(edit.refs ?? {})) {
    reemplazarExtensiones(escritor, elemento, tipoModdle(kind), ids.map((ref) => ({ ref })));
  }
  // #812: each attribute given replaces all the element's values of its definition (`escribirValor`).
  for (const [ref, valor] of Object.entries(edit.attributes ?? {})) escribirValor(escritor, elemento, ref, valor);
}
