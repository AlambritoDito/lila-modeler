/**
 * #1099: what stands between Studio and Classic when Studio fails. It is part of Classic's download
 * and uses nothing of Studio: the error boundary around it, the mark that says it got drawn, and the
 * notice of a start that fell back.
 */
import { Component, useEffect } from 'react';
import { useStrings } from './i18n';
import { finishStartup } from './startup';

interface Props {
  /** The theme is applied: the screen can be shown. */
  readonly listo: boolean;
  readonly onClasica: () => void;
  readonly children: React.ReactNode;
}

function Fallo({ listo, onClasica }: Omit<Props, 'children'>): React.JSX.Element {
  const S = useStrings();
  return (
    <main style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, minHeight: '100vh', padding: 16, textAlign: 'center', background: 'var(--bg-base)', color: 'var(--fg-primary)' }}>
      <h1 role="alert" style={{ fontSize: 18, margin: 0, maxWidth: '32em' }}>{S.estudio.fallo}</h1>
      <button type="button" className="boton primario" onClick={onClasica}>{S.estudio.volver}</button>
      <AlAparecer listo={listo} />
    </main>
  );
}

export class LimiteEstudio extends Component<Props, { fallo: boolean }> {
  override state = { fallo: false };
  static getDerivedStateFromError(): { fallo: boolean } { return { fallo: true }; }
  override render(): React.ReactNode {
    return this.state.fallo ? <Fallo listo={this.props.listo} onClasica={this.props.onClasica} /> : this.props.children;
  }
}

/**
 * For the frame and the boundary's screen, once the theme is applied: takes the start screen away
 * (there is no canvas here that would) and puts the focus on the way back. With `luego`, calls it two
 * drawn frames after that. A sibling of Studio inside the boundary: an error in Studio takes it away,
 * and a loop never lets the frames come.
 */
export function AlAparecer({ listo, luego }: { readonly listo: boolean; readonly luego?: () => void }): null {
  useEffect(() => {
    if (!listo) return undefined;
    finishStartup();
    document.querySelector<HTMLElement>('main button')?.focus();
    let cuadro = requestAnimationFrame(() => { cuadro = requestAnimationFrame(() => luego?.()); });
    return () => cancelAnimationFrame(cuadro);
    // Once, when it can be seen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo]);
  return null;
}

/** Why this is Classic when Studio was asked for. Over everything, the welcome screen included. */
export function AvisoEstudio({ texto, onCerrar }: { readonly texto: string; readonly onCerrar: () => void }): React.JSX.Element {
  const S = useStrings();
  return (
    <div style={{ position: 'fixed', zIndex: 3000, bottom: 40, left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '8px 12px', background: 'var(--bg-surface)', color: 'var(--fg-primary)', border: '1px solid var(--status-warning)', boxShadow: '0 8px 24px var(--shadow)' }}>
      <span role="alert">{texto}</span>
      <button type="button" className="boton" onClick={onCerrar}>{S.estudio.cerrar}</button>
    </div>
  );
}
