/**
 * A read-only bpmn-js canvas for a frozen diagram: pan, zoom and selection, no editing. #1236 opens a
 * version in it; #1240 draws its marks on two of them, on the viewer that `onReady` hands over.
 */
import { useEffect, useId, useRef, useState } from 'react';
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import type Canvas from 'diagram-js/lib/core/Canvas';
import { idSafe, LILA_MODDLE } from '@lila-modeler/engine/bpmn';
import { useStrings } from '../i18n';
import { colores } from '../MapasComparados';
import { prepararImportacionTransaccional } from '../modelerXml';
import './versiones.css';

export interface CanvasReady {
  readonly viewer: NavigatedViewer;
  /** By the id on the canvas, the id written in the file, for those that had to be renamed to be drawn. */
  readonly originalIds: ReadonlyMap<string, string>;
}

export interface VersionCanvasProps {
  readonly xml: string;
  /** Changes with the theme: the diagram is drawn again with its colours, where it was. */
  readonly theme: string;
  /** What a screen reader calls the diagram. */
  readonly label: string;
  /** The viewer once the diagram is drawn; `null` when it could not be. Not called after the canvas is gone. */
  readonly onReady?: ((ready: CanvasReady | null) => void) | undefined;
}

export function VersionCanvas({ xml, theme, label, onReady }: VersionCanvasProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.canvas;
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<NavigatedViewer | null>(null);
  /** What to put back after drawing the same diagram again. */
  const kept = useRef<{ xml: string; viewbox?: { x: number; y: number; width: number; height: number }; focus: boolean } | null>(null);
  const finger = useRef<{ id: number; x: number; y: number } | null>(null);
  const [failure, setFailure] = useState<{ drawn: boolean; detail: string } | null>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const hint = useId();

  useEffect(() => {
    const container = box.current!;
    let alive = true;
    let made: NavigatedViewer | null = null;
    let drawn = false;
    let resize: ResizeObserver | null = null;
    setFailure(null);
    const fail = (e: unknown): void => {
      if (!alive) return;
      setFailure({ drawn: false, detail: e instanceof Error ? e.message : String(e) });
      ready.current?.(null);
    };
    void prepararImportacionTransaccional(xml, () => {
      made = new NavigatedViewer({ container, bpmnRenderer: colores(), moddleExtensions: LILA_MODDLE });
      idSafe(made.get<object>('moddle'));
      return made;
    }).then(({ candidato, originalIds, perdidas }) => {
      if (!alive) return;
      viewer.current = candidato;
      drawn = true;
      const canvas = candidato.get<Canvas>('canvas');
      const before = kept.current?.xml === xml ? kept.current : null;
      // `'auto'` centres it; diagram-js accepts it, its typings only list a point.
      if (before?.viewbox === undefined) canvas.zoom('fit-viewport', 'auto' as unknown as { x: number; y: number });
      else canvas.viewbox(before.viewbox);
      const svg = container.querySelector<SVGElement>('svg[tabindex]');
      svg?.setAttribute('aria-describedby', hint);
      svg?.setAttribute('aria-label', label);
      if (before?.focus === true) svg?.focus();
      if (typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => canvas.resized());
        resize.observe(container);
      }
      if (perdidas.length > 0) setFailure({ drawn: true, detail: perdidas.join(' ') });
      ready.current?.({ viewer: candidato, originalIds });
    }).catch(fail);
    return () => {
      alive = false;
      resize?.disconnect();
      if (drawn) {
        const { x, y, width, height } = made!.get<Canvas>('canvas').viewbox();
        kept.current = { xml, viewbox: { x, y, width, height }, focus: container.contains(document.activeElement) };
      }
      viewer.current = null;
      made?.destroy();
    };
  }, [xml, theme, hint, label]);

  const canvas = (): Canvas | undefined => viewer.current?.get<Canvas>('canvas');
  const zoom = (factor: number): void => {
    const c = canvas();
    // ZoomScroll's own limits.
    c?.zoom(Math.min(4, Math.max(0.2, c.zoom() * factor)));
  };
  const fit = (): void => { canvas()?.zoom('fit-viewport', 'auto' as unknown as { x: number; y: number }); };

  return (
    <div className="versiones-lienzo">
      <div className="versiones-lienzo-botones">
        <button type="button" className="boton" onClick={() => zoom(1.25)}>{T.zoomIn}</button>
        <button type="button" className="boton" onClick={() => zoom(0.8)}>{T.zoomOut}</button>
        <button type="button" className="boton" onClick={fit}>{T.fit}</button>
      </div>
      <div
        ref={box} className="versiones-lienzo-caja" role="group" aria-label={label}
        // diagram-js moves with the arrows only with Ctrl or ⌘ held.
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          const step: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
          if (Object.hasOwn(step, e.key)) canvas()?.scroll({ dx: step[e.key]![0], dy: step[e.key]![1] });
          else if (e.key === '+' || e.key === '=') zoom(1.25);
          else if (e.key === '-') zoom(0.8);
          else if (e.key === '0') fit();
          else return;
          e.preventDefault();
        }}
        // A finger pans; diagram-js only follows the mouse.
        onPointerDown={(e) => { if (e.pointerType === 'touch') finger.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
        onPointerMove={(e) => {
          const last = finger.current;
          if (last === null || last.id !== e.pointerId) return;
          canvas()?.scroll({ dx: e.clientX - last.x, dy: e.clientY - last.y });
          finger.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => { finger.current = null; }}
        onPointerCancel={() => { finger.current = null; }}
      />
      <p id={hint} className="versiones-lienzo-ayuda">{T.keys}</p>
      {failure !== null && <p className="versiones-fallo" role="alert">{failure.drawn ? T.partly : T.cannotDraw} {failure.detail}</p>}
    </div>
  );
}
