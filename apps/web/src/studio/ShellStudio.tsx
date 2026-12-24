/**
 * #1099: the empty frame of Studio, the second interface. It is its own download (`App` imports it
 * when the stored preference asks for it), and for now it holds only its name and the way back.
 *
 * It imports nothing that Classic's first load also holds (its texts come as a prop, and the start
 * screen and the focus are `App`'s to handle): a shared module becomes a download of its own there.
 */
import type { Densidad } from '../ids';
import type { Strings } from '../strings.types';
import './base.css';

export function ShellStudio({ S, densidad, onClasica }: {
  readonly S: Strings['estudio'];
  readonly densidad: Densidad;
  readonly onClasica: () => void;
}): React.JSX.Element {
  return (
    <main className="studio" data-densidad={densidad} style={{ minHeight: '100vh' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', padding: 'var(--space-3) var(--space-4)', borderBottom: '1px solid var(--border)' }}>
        <h1>{S.titulo}</h1>
        <button type="button" className="btn" onClick={onClasica}>{S.volver}</button>
      </header>
    </main>
  );
}
