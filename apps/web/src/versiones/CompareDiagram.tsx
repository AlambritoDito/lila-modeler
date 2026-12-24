/**
 * One side of a comparison at a time, with its marks (RM-09, `docs/VERSIONS.md` §§ 6.1, 6.7; #1240).
 * The list is complete without it: this only follows what the list and the engine say.
 */
import { processesOf, readVersion, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import type { CompareShown } from './CompareVersions';
import { reason } from './comun';
import { centre, drawnElements, paintMarks, sidesShowing, SIGNS, type CompareSide, type Drawn, type Mark, type Painting } from './marcasDeVersion';
import { VersionCanvas, type CanvasReady } from './VersionCanvas';
import './versiones.css';

export interface CompareDiagramProps extends CompareShown {
  readonly read: ReadVersionFile;
  readonly theme: string;
}

const SIDES = ['before', 'after'] as const;

interface Texts {
  readonly document: ProjectDocument;
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  readonly error?: unknown;
}

/** The viewer of one drawing. `dead` once it is about to be destroyed. */
interface Shown extends CanvasReady {
  readonly side: CompareSide;
  readonly elements: ReadonlyMap<string, Drawn>;
  dead: boolean;
}

export function CompareDiagram({ comparison, names, document: project, choice, select, read, theme }: CompareDiagramProps): React.JSX.Element | null {
  const S = useStrings();
  const T = S.versiones.diagram;
  const C = S.versiones.compare;
  const locale = useLocale();
  // § 6.1: a side that cannot be read has no diagram, and the other one no marks.
  const unreadable = 'unreadable' in comparison ? comparison.unreadable.map((u) => u.side) : [];
  const readable = SIDES.filter((side) => !unreadable.includes(side));
  const [wanted, setSide] = useState<CompareSide>('after');
  const side = readable.includes(wanted) ? wanted : readable[0];
  const [visual, setVisual] = useState(false);
  const [texts, setTexts] = useState<Texts | null>(null);
  const [drawn, setDrawn] = useState<Shown | null>(null);
  const [painted, setPainted] = useState<{ readonly of: Shown; readonly painting: Painting } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** The item whose mark had the focus when the marks were taken away: it gets it back. */
  const refocus = useRef<string | null>(null);
  const latest = useRef({ read, select });
  latest.current = { read, select };

  useEffect(() => {
    let live = true;
    const text = async (which: CompareSide): Promise<string | undefined> => {
      if (!readable.includes(which)) return undefined;
      const of = comparison[which];
      if ('draft' in of) return processesOf(project).find((p) => p.id === comparison.process)?.model.xml;
      return (await readVersion(project, latest.current.read, of.version)).content?.model;
    };
    void Promise.all([text('before'), text('after')]).then(
      ([before, after]) => { if (live) setTexts({ document: project, before, after }); },
      (error: unknown) => { if (live) setTexts({ document: project, error }); },
    );
    return () => { live = false; };
  }, [comparison, project]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = 'items' in comparison ? comparison.items : undefined;
  /** The diagram on screen is the one that was compared. */
  const current = texts?.document === project;

  const marks = useMemo((): Mark[] => {
    if (drawn === null || items === undefined || names === undefined) return [];
    return items
      .filter((item) => (visual || item.change !== 'visual') && sidesShowing(item, names).includes(drawn.side))
      .map((item) => ({ id: item.id, change: item.change, label: `${C.changes[item.change]}: ${texto(item.name ?? item.id)}` }));
  }, [drawn, items, names, visual, C]);

  const diagram = (): SVGElement | null | undefined => box.current?.querySelector<SVGElement>('svg[tabindex]');
  const keepFocus = (): boolean => {
    const at = globalThis.document.activeElement as HTMLElement | null;
    const item = box.current?.contains(at) === true ? at!.dataset['item'] : undefined;
    if (item !== undefined) refocus.current = item;
    return item !== undefined;
  };

  useEffect(() => {
    if (drawn === null || drawn.dead || !current) return;
    const painting: Painting = paintMarks(drawn.viewer, drawn.elements, marks, (id) => latest.current.select(id), () => {
      const item = refocus.current;
      refocus.current = null;
      // Only if the focus is still where it was left.
      const at = globalThis.document.activeElement;
      if (item !== null && (at === globalThis.document.body || at === diagram())) painting.badges.get(item)?.focus({ preventScroll: true });
      setPainted({ of: drawn, painting });
    });
    return () => {
      setPainted(null);
      if (drawn.dead) { painting.cancel(); return; }
      // To the diagram first: a focus that falls to the page is taken elsewhere.
      if (keepFocus()) diagram()?.focus({ preventScroll: true });
      painting.remove();
    };
  }, [drawn, marks, current]);

  /** The sides the chosen item can be shown on. */
  const item = choice == null ? undefined : items?.find((i) => i.id === choice.id);
  const showing = item === undefined || names === undefined ? [] : sidesShowing(item, names);

  // A new choice changes the side when the one shown cannot show it.
  useEffect(() => {
    if (showing.length > 0 && (side === undefined || !showing.includes(side))) setSide(showing[0]!);
  }, [choice]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (drawn === null || drawn.dead || painted?.of !== drawn) return;
    const element = choice != null && showing.includes(drawn.side) ? drawn.elements.get(choice.id) : undefined;
    const selection = drawn.viewer.get<Selection>('selection');
    const canvas = drawn.viewer.get<Canvas>('canvas');
    const badge = choice == null ? undefined : painted.painting.badges.get(choice.id);
    if (element === undefined) selection.select(null);
    else {
      const of = element as unknown as Parameters<Selection['select']>[0] & Parameters<Canvas['findRoot']>[0];
      // The first time only: a diagram drawn again stays where the person left it.
      const first = choice!.placed !== true;
      if (first) {
        choice!.placed = true;
        const root = canvas.findRoot(of);
        if (root !== undefined && root !== canvas.getRootElement()) canvas.setRootElement(root);
      }
      if (canvas.findRoot(of) === canvas.getRootElement()) selection.select(of);
      // A mark that was chosen is already in sight.
      if (first && choice!.from === 'list') centre(drawn.viewer, element);
      if (first && choice!.go === true) (badge ?? diagram())?.focus();
    }

    // One badge of the level on screen is in the tab order, and the arrows go to the others.
    const onLevel = (): HTMLButtonElement[] => [...painted.painting.badges].flatMap(([id, button]) => {
      const marked = drawn.elements.get(id) as unknown as Parameters<Canvas['findRoot']>[0];
      return canvas.findRoot(marked) === canvas.getRootElement() ? [button] : [];
    });
    const tab = (): void => {
      const level = onLevel();
      const entry = badge !== undefined && level.includes(badge) ? badge : level[0];
      for (const button of painted.painting.badges.values()) button.tabIndex = button === entry ? 0 : -1;
    };
    tab();
    drawn.viewer.on('root.set', tab);
    const keys = (event: KeyboardEvent): void => {
      const from = (event.target as Element).closest<HTMLButtonElement>('.versiones-marca');
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (from === null || step === 0) return;
      // The canvas would pan with them.
      event.preventDefault();
      event.stopPropagation();
      const level = onLevel();
      const next = level[(level.indexOf(from) + step + level.length) % level.length];
      if (next === undefined) return;
      from.tabIndex = -1;
      next.tabIndex = 0;
      next.focus({ preventScroll: true });
      const marked = drawn.elements.get(next.dataset['item']!);
      if (marked !== undefined) centre(drawn.viewer, marked);
    };
    const node = box.current!;
    node.addEventListener('keydown', keys);
    return () => {
      node.removeEventListener('keydown', keys);
      if (!drawn.dead) drawn.viewer.off('root.set', tab);
    };
  }, [drawn, painted, choice]); // eslint-disable-line react-hooks/exhaustive-deps

  if (side === undefined) return null;
  const sideName = (which: CompareSide): string => {
    const of = comparison[which];
    return `${which === 'before' ? C.before : C.after} (${'draft' in of ? C.draft : texto(of.name)})`;
  };
  const xml = texts?.[side];
  const onReady = (ready: CanvasReady | null): (() => void) | undefined => {
    if (ready === null) return undefined;
    const made: Shown = { ...ready, side, elements: drawnElements(ready.viewer, ready.originalIds), dead: false };
    setDrawn(made);
    return () => {
      keepFocus();
      made.dead = true;
      setDrawn((held) => (held === made ? null : held));
    };
  };

  return (
    <div className="versiones-diagrama" ref={box}>
      <div className="versiones-diagrama-controles">
        <div role="group" aria-label={T.side} className="versiones-diagrama-lados">
          {SIDES.map((which) => (
            <button
              key={which} type="button" className="boton" aria-pressed={side === which}
              disabled={!readable.includes(which)} onClick={() => setSide(which)}
            >
              {which === 'before' ? C.before : C.after}
            </button>
          ))}
        </div>
        {items !== undefined && (
          <label><input type="checkbox" checked={visual} onChange={(e) => setVisual(e.target.checked)} /> {T.visual}</label>
        )}
      </div>
      {items !== undefined && (
        <p className="versiones-diagrama-leyenda">
          {(['added', 'removed', 'changed', 'visual'] as const).filter((change) => visual || change !== 'visual').map((change) => (
            <span key={change}><span className={`versiones-marca ${change}`} aria-hidden="true">{SIGNS[change]}</span> {C.changes[change]}</span>
          ))}
        </p>
      )}
      {texts?.error !== undefined && <p className="versiones-fallo" role="alert">{reason(texts.error, locale)}</p>}
      {xml !== undefined && <VersionCanvas xml={xml} theme={theme} label={T.of(sideName(side))} onReady={onReady} />}
    </div>
  );
}
