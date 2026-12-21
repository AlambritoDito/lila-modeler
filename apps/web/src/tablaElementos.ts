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
import { parseIdListCell, withRaciLetter, type ElementEdit, type RefKind, type Responsibility } from '@lila-modeler/engine/bpmn';
import { expectedTypeOf, referenceProblem, type CatalogObject } from '@lila-modeler/engine/project';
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
  | { readonly campo: 'ref'; readonly tipo: Referencia; readonly nombres: boolean };

/** The written column `key` is, or `null` for one the table does not write. */
export function celdaElemento(key: string): CeldaElemento | null {
  if (key === 'name' || key === 'documentation') return { campo: key };
  const nombres = key.endsWith('.name');
  const base = nombres ? key.slice(0, -'.name'.length) : key;
  if ((LETRAS as readonly string[]).includes(base)) return { campo: 'raci', letra: base as Letra, nombres };
  if ((REFERENCIAS_EDITABLES as readonly string[]).includes(base)) return { campo: 'ref', tipo: base as Referencia, nombres };
  return null;
}

/** The catalog type a list cell's ids must name (RM-03 § 8.2). */
export function tipoEsperado(celda: CeldaElemento): string {
  return celda.campo === 'raci' ? expectedTypeOf('responsibility') : celda.campo === 'ref' ? expectedTypeOf(celda.tipo) : '';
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
}

export function leerElemento(elemento: ElementoLienzo): EstadoElemento {
  const refs = new Map<RefKind, string[]>();
  for (const kind of REFERENCIAS_EDITABLES) refs.set(kind, leerExtensiones(elemento, tipoModdle(kind)).map((r) => r.ref ?? ''));
  return {
    name: elemento.businessObject.name ?? '',
    documentation: leerDocumentacion(elemento),
    responsibilities: leerExtensiones(elemento, RESPONSABILIDAD).map((r) => ({ type: r.type ?? '', roleRef: r.roleRef ?? '' })),
    refs,
  };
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
  | { readonly motivo: 'sin-referencia'; readonly id: string; readonly tipo: string; readonly encontrado?: string };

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
}
