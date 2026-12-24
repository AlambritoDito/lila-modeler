/**
 * #1099: the empty frame of Studio, the second interface. It is its own download (`App` imports it
 * when the stored preference asks for it), and for now it holds only its name and the way back.
 */
import { useEffect, useRef } from 'react';
import { useStrings } from '../i18n';
import type { Densidad } from '../ids';
import { finishStartup } from '../startup';
import './base.css';

export function ShellStudio({ listo, densidad, onClasica }: {
  /** The theme is applied: the frame can be shown. */
  readonly listo: boolean;
  readonly densidad: Densidad;
  readonly onClasica: () => void;
}): React.JSX.Element {
  const S = useStrings();
  const volver = useRef<HTMLButtonElement>(null);
  // It has no canvas, so the start screen is not going to leave by itself; until it does, nothing can be focused.
  useEffect(() => {
    if (!listo) return;
    finishStartup();
    volver.current?.focus();
  }, [listo]);
  return (
    <main className="studio" data-densidad={densidad} style={{ minHeight: '100vh' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', padding: 'var(--space-3) var(--space-4)', borderBottom: '1px solid var(--border)' }}>
        <h1>{S.estudio.titulo}</h1>
        <button ref={volver} type="button" className="btn" onClick={onClasica}>{S.estudio.volver}</button>
      </header>
    </main>
  );
}
