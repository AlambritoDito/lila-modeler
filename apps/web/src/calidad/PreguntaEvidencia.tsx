/**
 * The confirmation of RM-10 § 5.3 before an operation loses evidence: the refusal of the engine, as a
 * question. Whoever removes or replaces a file (#941), or deletes a document, shows it when the
 * operation is refused with `is-evidence` (`evidenceRefusal`), and runs it again with `dropEvidence`
 * only from `onConfirm`.
 */
import { agentToolMessages } from '@lila-modeler/engine/messages';
import { CatalogError, evidenceText, type CatalogProblem } from '@lila-modeler/engine/project';
import { useEffect, useRef } from 'react';
import { useLocale, useStrings } from '../i18n';
import './calidad.css';

export type EvidenceRefusal = Extract<CatalogProblem, { reason: 'is-evidence' }>;

/** The refusal an operation failed with, or `null` when it failed for something else. */
export const evidenceRefusal = (error: unknown): EvidenceRefusal | null =>
  error instanceof CatalogError && error.problem.reason === 'is-evidence' ? error.problem : null;

export function PreguntaEvidencia({ problem, onConfirm, onCancel, busy }: {
  readonly problem: EvidenceRefusal;
  readonly onConfirm: () => void;
  /** Nothing is changed. */
  readonly onCancel: () => void;
  readonly busy?: boolean | undefined;
}): React.JSX.Element {
  const E = useStrings().calidad.evidencias;
  const locale = useLocale();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  // The last sentence tells a command line what to pass; here the button below is that.
  const text = evidenceText(problem, locale).replace(` ${agentToolMessages(locale).evidenceConfirm()}`, '');
  return (
    <div className="calidad-confirmar calidad-pregunta-evidencia" role="alertdialog" aria-label={E.pregunta} aria-describedby="calidad-pregunta-evidencia"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <p id="calidad-pregunta-evidencia">{text}</p>
      <button type="button" className="boton" disabled={busy} onClick={onConfirm}>{E.seguir}</button>
      <button type="button" className="boton" ref={cancel} onClick={onCancel}>{E.conservar}</button>
    </div>
  );
}
