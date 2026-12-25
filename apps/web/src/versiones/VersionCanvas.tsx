/**
 * A read-only bpmn-js canvas for a frozen diagram: pan, zoom and selection, no editing. #1236 opens a
 * version in it; #1240 draws its marks on two of them, on the viewer that `onReady` hands over.
 */
import { useEffect, useId, useRef, useState } from 'react';
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import { idSafe, LILA_MODDLE } from '@lila-modeler/engine/bpmn';
import { useStrings } from '../i18n';
import { colores } from '../MapasComparados';
import { prepararImportacionTransaccional } from '../modelerXml';
import './versiones.css';

export interface CanvasReady {
  readonly viewer: NavigatedViewer;
  /** By the id on the canvas, the id written in the file, for those that had to be renamed to be drawn. */
  readonly originalIds: ReadonlyMap<string, string>;
  /** The root of the whole diagram; the canvas may be inside a sub-process of it. */
  readonly top: ReturnType<Canvas['getRootElement']>;
}

export interface VersionCanvasProps {
  readonly xml: string;
  /** Diagrams with the same `keep` are drawn where the last one was left: level, position and zoom. Without it, only the same `xml`. */
  readonly keep?: string | undefined;
  /** Changes with the theme: the diagram is drawn again with its colours, where it was. */
  readonly theme: string;
  /** What a screen reader calls the diagram. */
  readonly label: string;
  /** The viewer once drawn, or `null` when it could not be. What it returns is called before that viewer is destroyed: drop it there. */
  readonly onReady?: ((ready: CanvasReady | null) => void | (() => void)) | undefined;
}

/** An element of the diagram as the sub-process navigation needs it. */
interface Plane { readonly id: string; readonly businessObject?: { readonly id: string; readonly name?: string } }

export function VersionCanvas({ xml, keep, theme, label, onReady }: VersionCanvasProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.canvas;
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<NavigatedViewer | null>(null);
  /** What to put back after drawing the same diagram again. */
  const kept = useRef<{ of: string; root: string; viewbox: { x: number; y: number; width: number; height: number }; focus: boolean } | null>(null);
  /** The sub-process on screen; `null` on the whole diagram. */
  const [inside, setInside] = useState<{ readonly name: string } | null>(null);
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
    let release: void | (() => void);
    let resize: ResizeObserver | null = null;
    setFailure(null);
    setInside(null);
    const fail = (e: unknown): void => {
      if (!alive) return;
      setFailure({ drawn: false, detail: e instanceof Error ? e.message : String(e) });
      release = ready.current?.(null);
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
      const before = kept.current?.of === (keep ?? xml) ? kept.current : null;
      const top = canvas.getRootElement();
      // The name of a sub-process, never its id.
      const nameOf = (e: Plane | undefined): string => e?.businessObject?.name?.trim() || T.subprocess;
      // bpmn-js shows the corner of a level seen for the first time, which may hold nothing: whole, whatever brought it here.
      const seen = new Set([top.id]);
      candidato.on('root.set', ({ element }: { element: Plane }) => {
        setInside(element.id === top.id ? null : { name: nameOf(element) });
        if (seen.has(element.id)) return;
        seen.add(element.id);
        fit();
      });
      // bpmn-js names these buttons by id when there is no name, and only in English.
      const registry = candidato.get<ElementRegistry>('elementRegistry');
      for (const overlay of container.querySelectorAll<HTMLElement>('[data-container-id]')) {
        const button = overlay.querySelector('.bjs-drilldown');
        const title = T.open(nameOf(registry.get(overlay.dataset['containerId']!) as unknown as Plane | undefined));
        button?.setAttribute('title', title);
        button?.setAttribute('aria-label', title);
      }
      // The whole diagram first, so that going up from a sub-process drawn again finds it in view.
      fit();
      const root = before === null ? undefined : canvas.getRootElements().find((r) => r.id === before.root);
      if (before !== null && root !== undefined) {
        canvas.setRootElement(root);
        canvas.viewbox(before.viewbox);
      }
      const svg = container.querySelector<SVGElement>('svg[tabindex]');
      svg?.setAttribute('aria-describedby', hint);
      svg?.setAttribute('aria-label', label);
      if (before?.focus === true) svg?.focus();
      if (typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => canvas.resized());
        resize.observe(container);
      }
      if (perdidas.length > 0) setFailure({ drawn: true, detail: perdidas.join(' ') });
      release = ready.current?.({ viewer: candidato, originalIds, top });
    }).catch(fail);
    return () => {
      alive = false;
      resize?.disconnect();
      if (drawn) {
        const canvas = made!.get<Canvas>('canvas');
        const { x, y, width, height } = canvas.viewbox();
        kept.current = { of: keep ?? xml, root: canvas.getRootElement().id, viewbox: { x, y, width, height }, focus: container.contains(document.activeElement) };
      }
      release?.();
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
  // `'auto'` centres it; diagram-js accepts it, its typings only list a point.
  const fit = (): void => {
    const c = canvas();
    if (c === undefined) return;
    c.zoom('fit-viewport', 'auto' as unknown as { x: number; y: number });
    // A margin, so that what stands out of an element at the edge is whole.
    const { x, y, width, height } = c.viewbox();
    if (width > 0 && height > 0) c.viewbox({ x: x - width * 0.03, y: y - height * 0.03, width: width * 1.06, height: height * 1.06 });
  };
  /** The button pressed goes away with its level: the diagram takes the focus. */
  const focusDiagram = (): void => box.current?.querySelector<SVGElement>('svg[tabindex]')?.focus();
  const up = (): void => {
    const c = canvas()!;
    const shape = viewer.current!.get<ElementRegistry>('elementRegistry').get((c.getRootElement() as unknown as Plane).businessObject!.id)!;
    c.setRootElement(c.findRoot(shape)!);
    focusDiagram();
  };

  return (
    <div className="versiones-lienzo">
      <div className="versiones-lienzo-botones">
        <button type="button" className="boton" onClick={() => zoom(1.25)}>{T.zoomIn}</button>
        <button type="button" className="boton" onClick={() => zoom(0.8)}>{T.zoomOut}</button>
        <button type="button" className="boton" onClick={fit}>{T.fit}</button>
        {inside !== null && <button type="button" className="boton" onClick={up}>{T.up(inside.name)}</button>}
      </div>
      <div
        ref={box} className="versiones-lienzo-caja" role="group" aria-label={label}
        onClick={(e) => { if ((e.target as Element).closest('.bjs-drilldown') !== null) focusDiagram(); }}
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
