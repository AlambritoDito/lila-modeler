/**
 * The modal window a screen of versions opens in, in Classic. The views do not know it: Studio mounts
 * them in a tab. Escape and the button close it, and the focus goes back to where it was.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useStrings } from '../i18n';
import { devolverFoco, useAnfitrion } from '../ProcessCard';
import './versiones.css';

export interface VentanaProps {
  readonly title: string;
  readonly size?: 'estrecha' | 'ancha' | undefined;
  /** `false` while closing would lose something: Escape and the button then do nothing but call it. */
  readonly canClose?: (() => boolean) | undefined;
  /** Escape, before it closes: `true` when something inside took it. */
  readonly onEscape?: (() => boolean) | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function Ventana({ title, size, canClose, onEscape, onClose, children }: VentanaProps): React.JSX.Element {
  const S = useStrings();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Read on the first render, before `showModal` moves the focus.
  const before = useRef(document.activeElement as HTMLElement | null);
  const restore = useAnfitrion();
  const id = useId();
  const closed = useRef(false);

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal();
    // A view that focuses something of its own has done it by now.
    if (dialog.current?.contains(document.activeElement) !== true || document.activeElement === dialog.current) heading.current?.focus();
  }, []);

  const close = (): void => {
    if (closed.current || canClose?.() === false) return;
    closed.current = true;
    dialog.current?.close();
    restore();
    devolverFoco(before.current);
    onClose();
  };

  return (
    <dialog
      ref={dialog} className={`versiones-ventana ${size ?? ''}`} aria-labelledby={id}
      // In React the events of a dialog inside bubble up to here.
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); if (onEscape?.() !== true) close(); } }}
      // A second Escape in a row closes it whatever `cancel` said. Another window on top closes it too, and shows it again.
      onClose={(e) => { if (e.target === e.currentTarget && !closed.current && document.querySelector('dialog[open]') === null) e.currentTarget.showModal(); }}
    >
      <header>
        <h2 id={id} ref={heading} tabIndex={-1}>{title}</h2>
        <button type="button" className="boton" onClick={close}>{S.versiones.ventana.cerrar}</button>
      </header>
      <div className="versiones-cuerpo">{children}</div>
    </dialog>
  );
}
