/**
 * Commits whatever the user is still typing before the app reads the model: a label in bpmn-js's
 * direct editing (QA S1 of #507) and a form field that writes on blur, such as an extended
 * attribute's number or date (#509, second QA pass of #513). Saving, exporting, Run and the close
 * guard call it first, so a value on screen is never missing from what they write.
 *
 * Only a text field is blurred: selects and checkboxes already write on change, and moving the
 * focus off a button would only disturb keyboard users. `flushSync` lets React re-render with the
 * new model revision before the caller goes on, so a save compares against the token that
 * includes that value.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

interface EdicionDirecta { isActive?(): boolean; complete?(): void }

export function confirmarEdicionEnCurso(directEditing?: EdicionDirecta): void {
  const activo = typeof document === 'undefined' ? null : document.activeElement;
  const campo = activo instanceof HTMLInputElement || activo instanceof HTMLTextAreaElement ? activo : null;
  const editando = directEditing?.isActive?.() === true;
  // Nothing to commit, no `flushSync`: Run can also start from an effect, where it may not flush.
  if (!editando && campo === null && formularios.size === 0) return;
  flushSync(() => {
    if (editando) directEditing?.complete?.();
    campo?.blur();
    for (const enviar of [...formularios.values()]) enviar();
  });
}

/** #970: how to commit each form with typed text that writes with a button, not on blur. */
const formularios = new Map<object, () => void>();

/**
 * Fields holding a valid value not yet in the model. While there is one the project counts as
 * unsaved (`App.tsx`), so the close guard asks and its save commits it through the helper above.
 */
const pendientes = new Set<object>();
const oyentes = new Set<() => void>();

export function marcarBorrador(campo: object, pendiente: boolean): void {
  if (pendiente === pendientes.has(campo)) return;
  if (pendiente) pendientes.add(campo);
  else pendientes.delete(campo);
  for (const oyente of oyentes) oyente();
}

export const hayBorradorPendiente = (): boolean => pendientes.size > 0;

/** #1164: the drafts of a map (a name on its canvas, a field of its panel), which drawing that map again would drop. */
const deMapa = new Set<object>();
export function marcarBorradorDeMapa(campo: object, pendiente: boolean): void {
  if (pendiente) deMapa.add(campo);
  else deMapa.delete(campo);
  marcarBorrador(campo, pendiente);
}
export const hayBorradorDeMapa = (): boolean => deMapa.size > 0;

export function useBorradorPendiente(): boolean {
  return useSyncExternalStore((oyente) => {
    oyentes.add(oyente);
    return () => oyentes.delete(oyente);
  }, hayBorradorPendiente);
}

/** Whether a form still holds typed text: after `confirmarEdicionEnCurso`, what it could not write. */
export const hayFormularioPendiente = (): boolean => formularios.size > 0;

/**
 * #970: a form of several fields with a button of its own. While `pendiente` it counts as unsaved,
 * and saving or exporting calls `enviar`: what cannot be written stays in the form, which says why.
 */
export function useFormularioPendiente(pendiente: boolean, enviar: () => void): void {
  const campo = useRef({}).current;
  const ultimo = useRef(enviar);
  ultimo.current = enviar;
  useEffect(() => {
    if (pendiente) formularios.set(campo, () => ultimo.current());
    else formularios.delete(campo);
    marcarBorrador(campo, pendiente);
  }, [campo, pendiente]);
  useEffect(() => () => { formularios.delete(campo); marcarBorrador(campo, false); }, [campo]);
}

/**
 * #1043: what holds a save: an edit that only its author can commit (a table cell). Each one says so
 * itself and answers `true`, and the caller saves nothing. Before saying so it calls `despejar`, which
 * takes away the caller's own question (a modal in front of the edit).
 */
type Retencion = (despejar: () => void) => boolean;
const retenciones = new Set<Retencion>();

export function retenerGuardado(retiene: Retencion): () => void {
  retenciones.add(retiene);
  return () => { retenciones.delete(retiene); };
}

export const guardadoRetenido = (despejar: () => void = () => {}): boolean => [...retenciones].some((retiene) => retiene(despejar));

/* #1043: line breaks. A text field gives back '\n' only, so CRLF is put back on write. */
export const conSaltos = (texto: string): boolean => /[\r\n]/.test(texto);
/** A value mixing CRLF, LF or a lone CR cannot be rebuilt from a text field: it is not edited. */
export const saltosMezclados = (texto: string): boolean => texto.includes('\r') && /\r(?!\n)|(?<!\r)\n/.test(texto);
export const aLf = (texto: string): string => texto.replaceAll('\r\n', '\n');
/** `texto`, typed over `antes`, with the line breaks `antes` had. */
export const comoAntes = (texto: string, antes: string): string =>
  (antes.includes('\r\n') ? aLf(texto).replaceAll('\n', '\r\n') : texto);
