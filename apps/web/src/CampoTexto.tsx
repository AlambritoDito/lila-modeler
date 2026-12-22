/** The catalog panel's text field (#674), split out of `CatalogPanel.tsx` for the scale editor (#773). */
import { useId, useState } from 'react';

interface PropsCampo {
  etiqueta: string;
  valor: string;
  multilinea?: boolean;
  /**
   * Why the text may not be written, or `null`. Such a text is never written: while it is in the
   * field the field is `aria-invalid`, and leaving it puts back the value it had, with the reason.
   */
  invalido?: (texto: string) => string | null;
  /** A note under the field for the text it holds, or `null`: a warning, the text is still written. */
  aviso?: (texto: string) => string | null;
  /** `true` once the panel is closing: what was typed and not confirmed is then discarded, not written. */
  descartar: { readonly current: boolean };
  onConfirmar: (texto: string) => void;
}

/** A text field that writes when it is left or on Enter (a single line), not while typing. */
export function CampoTexto({ etiqueta, valor, multilinea = false, invalido, aviso, descartar, onConfirmar }: PropsCampo): React.JSX.Element {
  const [borrador, setBorrador] = useState<string | null>(null);
  /** Why the last text was not written; shown until the field is typed in again. */
  const [rechazo, setRechazo] = useState<string | null>(null);
  const avisoId = useId();
  const texto = borrador ?? valor;
  const error = borrador !== null ? invalido?.(borrador) ?? null : null;
  const nota = error ?? rechazo ?? aviso?.(texto) ?? null;
  const confirmar = (): void => {
    // Esc and «Close» take the focus away too (the dialog closes): that is not a confirmation.
    if (borrador === null || descartar.current) return;
    if (error !== null) setRechazo(error);
    else if (borrador !== valor) onConfirmar(borrador);
    setBorrador(null);
  };
  const escribir = (valorNuevo: string): void => { setBorrador(valorNuevo); setRechazo(null); };
  const comunes = {
    'aria-label': etiqueta,
    'aria-describedby': nota !== null ? avisoId : undefined,
    'aria-invalid': error !== null ? true : undefined,
    value: texto,
    onBlur: confirmar,
  };
  return (
    <>
      {multilinea
        ? <textarea {...comunes} rows={3} onChange={(e) => escribir(e.target.value)} />
        : <input {...comunes} type="text" onChange={(e) => escribir(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmar(); } }} />}
      {nota !== null && <small className="catalogo-aviso" id={avisoId} role="status">{nota}</small>}
    </>
  );
}
