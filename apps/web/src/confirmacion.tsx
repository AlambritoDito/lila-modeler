/**
 * #1045: the rule of every dialog that deletes: it does what it showed, or asks again. The project
 * can change behind an open dialog (a reload, the native menu), so on confirm the dialog finds its
 * target again by identity and reads again what it listed: the same, it goes on; different, it shows
 * the new list and waits for another confirm; gone, it says so and does nothing.
 */
import { createContext, useEffect, useRef } from 'react';

/** What a dialog has to say instead of going on. `fin`: its target is gone, only closing is left. */
export interface Aviso { readonly texto: string; readonly fin: boolean }

/** Where a dialog says that it closed on its own: what it was open on is no longer on the canvas. */
export const DialogoPerdido = createContext<(texto: string) => void>(() => undefined);

/** Whether two lists say the same, in any order: the reload of a file with the same content is no change. */
export function mismoContenido(a: readonly unknown[], b: readonly unknown[]): boolean {
  const plano = (lista: readonly unknown[]): string => JSON.stringify(lista.map((x) => JSON.stringify(x)).sort());
  return plano(a) === plano(b);
}

/**
 * The notice at the top of the dialog. It takes the focus each time, off the button just pressed: it
 * is read out, and a held Enter does not confirm what nobody has read. `detalle` is what it introduces.
 */
export function AvisoConfirmacion({ aviso, detalle }: { aviso: Aviso; detalle: string }): React.JSX.Element {
  const parrafo = useRef<HTMLParagraphElement>(null);
  useEffect(() => { parrafo.current?.focus(); }, [aviso]);
  return <p ref={parrafo} role="alert" tabIndex={-1} aria-describedby={aviso.fin ? undefined : detalle}><strong>{aviso.texto}</strong></p>;
}

/** The second click of a double click was meant for what the dialog showed before the notice. */
export function sinDobleClic(e: React.MouseEvent): void {
  if (e.detail > 1) { e.preventDefault(); e.stopPropagation(); }
}

/** Closes the dialog. The browser gives the focus back to what opened it; gone with its target, it goes to `relevo`. */
export function cerrarDialogo(dialogo: HTMLDialogElement | null, relevo: HTMLElement | null): void {
  dialogo?.close();
  const foco = document.activeElement;
  if (foco === null || foco === document.body || dialogo?.contains(foco) === true) relevo?.focus();
}
