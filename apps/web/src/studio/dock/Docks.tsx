// The frame of Studio (#1102, design 4.2): three docks around a centre, their tabs, separators,
// drag, menu, rails and drawers. It draws the layout and knows nothing of what a panel holds: the
// reducer and `arrange` (./modelo) decide.
import {
  Component, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent as ReactKey, type PointerEvent as ReactPointer, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '../../i18n';
import type { PanelId, Side, StoredLayouts } from '../contracts';
import { gesture } from './gesture';
import { arrange, currentLayout, PANELS, placeOf, reduce, room, SIDES, type Action, type WindowSize } from './modelo';
import { dropAt, movesOf, type Box, type Drop, type GroupBox, type Move } from './moves';
import { textos, type Textos } from './textos';
import './dock.css';

export interface DocksProps {
  readonly state: StoredLayouts;
  readonly onChange: (next: StoredLayouts) => void;
  /** The content of a panel. */
  readonly panel: (id: PanelId) => ReactNode;
  /** Panels that stay mounted while their dock is folded or another tab is in front. */
  readonly keep?: readonly PanelId[];
  /** A name that says more than the panel's own ("Problems 8"). */
  readonly title?: (id: PanelId) => string | undefined;
  /** The centre. */
  readonly children?: ReactNode;
}

const STEP = 12;
const BIG_STEP = 48;

const onResize = (listener: () => void): (() => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};
const windowSize = (): string => `${window.innerWidth}x${window.innerHeight}`;
function useWindowSize(): WindowSize {
  const [width, height] = useSyncExternalStore(onResize, windowSize).split('x').map(Number);
  return { width: width!, height: height! };
}

/** A plain box: the properties of a DOMRect are not its own, so it cannot be spread. */
const boxOf = (el: Element): Box => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
};

class Boundary extends Component<{ name: string; t: Textos; children: ReactNode; onRetry: () => void }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError(): { broke: boolean } { return { broke: true }; }
  override render(): ReactNode {
    const { name, t, children } = this.props;
    if (!this.state.broke) return children;
    return (
      <div className="dk-broke" role="alert">
        <p>{t.broke(name)}</p>
        <button type="button" className="btn" onClick={() => this.setState({ broke: false }, this.props.onRetry)}>{t.retry}</button>
      </div>
    );
  }
}

/** Arrows, Home and End among `selector` of `container`: the one that takes the focus, or null. */
function rove(e: ReactKey<HTMLElement>, selector: string, prev: string, next: string): HTMLElement | null {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return null;
  const to = e.key === prev ? at - 1 : e.key === next ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : null;
  if (to === null) return null;
  e.preventDefault();
  const el = all[(to + all.length) % all.length]!;
  el.focus();
  return el;
}

interface Entry { readonly label: string; readonly run: () => void }

/** The "…" menu, fixed to the window so that no dock cuts it. */
function Menu({ id, panel, anchor, label, entries, onClose }: {
  id: string; panel: PanelId; anchor: () => HTMLElement | null; label: string; entries: Entry[][];
  onClose: (refocus: boolean) => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const now = useRef({ anchor, onClose });
  now.current = { anchor, onClose };
  useLayoutEffect(() => {
    const menu = ref.current!;
    const button = anchor()!.getBoundingClientRect();
    const { innerWidth, innerHeight } = window;
    const { offsetWidth: w, offsetHeight: h } = menu;
    const top = button.bottom + h <= innerHeight - 4 ? button.bottom : Math.max(4, Math.min(button.top - h, innerHeight - h - 4));
    menu.style.left = `${Math.max(4, Math.min(button.right - w, innerWidth - w - 4))}px`;
    menu.style.top = `${top}px`;
    menu.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    // Placed once, where it opens: whatever would move the button closes the menu (`Docks`).
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const outside = (e: Event): void => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !now.current.anchor()?.contains(target)) now.current.onClose(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, []);
  return (
    <div
      ref={ref} id={id} className="menu dk-menu" role="menu" aria-label={label} data-panel={panel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); }
        // Tab leaves from the button, so the order of the page goes on from there.
        else if (e.key === 'Tab') onClose(true);
        else rove(e, '[role=menuitem]', 'ArrowUp', 'ArrowDown');
      }}
    >
      {entries.filter((section) => section.length).map((section, i) => (
        <div role="group" key={i}>
          {section.map((entry) => (
            <button type="button" role="menuitem" tabIndex={-1} className="row" key={entry.label} onClick={entry.run}>
              {entry.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

interface Dragging { readonly panel: PanelId; readonly x: number; readonly y: number; readonly drop: Drop | null }

export function Docks({ state, onChange, panel: content, keep = [], title, children }: DocksProps): ReactNode {
  const t = textos[useLocale()];
  const win = useWindowSize();
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const mid = useRef<HTMLDivElement>(null);

  const [live, setLive] = useState<{ side: Side; size: number } | null>(null);
  const [drawer, setDrawer] = useState<{ side: Side; panel: PanelId; layout: string } | null>(null);
  const [menu, setMenu] = useState<{ side: Side; group: number; frame: string } | null>(null);
  const [drag, setDrag] = useState<Dragging | null>(null);
  const [said, setSaid] = useState({ text: '', n: 0 });
  const [railAt, setRailAt] = useState<Partial<Record<Side, PanelId>>>({});

  const stored = currentLayout(state);
  const layout = live ? currentLayout(reduce(state, { type: 'resize', ...live })) : stored;
  const arr = arrange(layout, win);
  // A drawer lasts while its dock has no room of its own in this layout.
  const open = drawer && drawer.layout === layout.id && arr[drawer.side].state === 'rail' ? drawer.side : null;
  if (drawer && !open) setDrawer(null);
  // What is drawn where: what floats over it (the menu, a gesture) does not outlive a change of this.
  const shape = `${stored.id} ${JSON.stringify(stored.docks)}`;
  const frame = `${win.width}x${win.height} ${shape}`;

  const name = (p: PanelId): string => title?.(p) ?? t.panels[p];
  const say = (text: string): void => setSaid((s) => ({ text, n: s.n + 1 }));
  const now = useRef({ state, win });
  now.current = { state, win };

  // ------------------------------------------------------------ focus

  /** The panel whose tab, or rail button, takes the focus after the next commit; or a `data-f`. */
  const wanted = useRef<string | null>(null);
  const focusPanel = (p: PanelId): void => { wanted.current = p; };
  const last = useRef<{ el: HTMLElement; panel: string | undefined } | null>(null);
  const find = (f: string): HTMLElement | null => root.current?.querySelector<HTMLElement>(`[data-f="${f}"]`) ?? null;
  const findPanel = (p: string): HTMLElement | null => find(`tab-${p}`) ?? find(`rail-${p}`);

  /**
   * The one place that says where the focus goes, after every change: to what an action asked for;
   * and, if that or whatever had it is gone, to its panel, to any tab or rail, to the centre. Never
   * to the body.
   */
  const settle = (): void => {
    const asked = wanted.current;
    wanted.current = null;
    let target = asked === null ? null : findPanel(asked) ?? find(asked);
    if (!target) {
      const was = last.current;
      if (document.activeElement && document.activeElement !== document.body) return;
      // On the body with nothing of ours gone: the user clicked there.
      if (asked === null && (!was || was.el.isConnected)) return;
      target = (was?.panel ? findPanel(was.panel) : null)
        ?? root.current?.querySelector<HTMLElement>('[data-f^="tab-"], [data-f^="rail-"]') ?? find('centre');
    }
    target?.focus();
  };
  useLayoutEffect(settle);
  const settled = useRef(settle);
  settled.current = settle;

  // ------------------------------------------------------------ actions

  /** Null when the action changes nothing. */
  const apply = (action: Action): StoredLayouts | null => {
    const next = reduce(now.current.state, action);
    if (next === now.current.state) return null;
    onChange(next);
    return next;
  };

  /** A drawer when the dock of the panel has no room in the layout that follows. */
  const reveal = (next: StoredLayouts, p: PanelId): void => {
    const after = currentLayout(next);
    const side = placeOf(after, p)?.side;
    setDrawer(side && arrange(after, now.current.win)[side].state === 'rail' ? { side, panel: p, layout: after.id } : null);
  };

  const show = (p: PanelId): void => reveal(apply({ type: 'show', panel: p }) ?? now.current.state, p);

  const move = (p: PanelId, action: Action): void => {
    const next = apply(action);
    if (!next) return;
    const after = currentLayout(next);
    const at = placeOf(after, p)!;
    const two = after.docks[at.side].groups.length === 2;
    reveal(next, p);
    focusPanel(p);
    say(t.moved(name(p), t.docks[at.side], two ? t.groups[at.side][at.group]! : null));
  };

  const close = (p: PanelId): void => {
    const from = placeOf(currentLayout(now.current.state), p);
    const next = apply({ type: 'close', panel: p });
    if (!next || !from) return;
    const after = currentLayout(next);
    const still = placeOf(after, p);
    if (still) {
      // The last panel of its dock: it stays in the rail.
      setDrawer(null);
      focusPanel(p);
    } else {
      // The neighbour: the tab that came to the front of its group, or of the other group.
      const groups = after.docks[from.side].groups;
      const before = currentLayout(now.current.state).docks[from.side].groups[from.group]!;
      const g = groups.find((x) => x.panels.some((q) => before.panels.includes(q))) ?? groups[0];
      if (g) focusPanel(g.panels[g.active]!);
      else wanted.current = 'centre';
    }
    say(t.closed(name(p)));
  };

  const fold = (side: Side): void => {
    const next = apply({ type: 'fold', side, open: false });
    if (!next) return;
    const [first] = currentLayout(next).docks[side].groups;
    if (first) focusPanel(first.panels[first.active]!);
    say(t.folded(t.docks[side]));
  };

  const sizeBy = (side: Side, delta: number): void => {
    const drawn = arrange(currentLayout(now.current.state), now.current.win)[side].size;
    const { min, max } = room(currentLayout(now.current.state), side, now.current.win);
    const size = Math.min(max, Math.max(min, drawn + delta));
    if (size !== drawn) apply({ type: 'resize', side, size });
  };

  // ------------------------------------------------------------ drawer

  useEffect(() => {
    if (!open || menu) return;
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setDrawer(null);
      focusPanel(drawer!.panel);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  });

  // ------------------------------------------------------------ gestures

  const cancelGesture = useRef<(() => void) | null>(null);
  // The window cancels a gesture by itself; a layout changed under it, or unmounting, from here.
  useEffect(() => () => cancelGesture.current?.(), [shape]);
  const dragged = useRef(false);

  const startTab = (e: ReactPointer<HTMLElement>, p: PanelId): void => {
    dragged.current = false;
    if (e.button !== 0 || !e.isPrimary) return;
    const tab = e.currentTarget;
    const before = document.activeElement as HTMLElement | null;
    const [x0, y0] = [e.clientX, e.clientY];
    const at = (x: number, y: number): Drop | null => {
      const el = root.current!;
      // A drawer lies over the docks, so its groups go last: the last box under the pointer wins.
      const drawn = [...el.querySelectorAll<HTMLElement>('[data-group]')]
        .sort((a, b) => Number(!!a.closest('.dk-drawer')) - Number(!!b.closest('.dk-drawer')));
      const groups: GroupBox[] = drawn.map((g) => {
        const [side, group] = g.dataset.group!.split('/');
        return { side: side as Side, group: Number(group), box: boxOf(g) };
      });
      const { state: s, win: w } = now.current;
      const l = currentLayout(s);
      const a = arrange(l, w);
      const frame = boxOf(el);
      const centre = boxOf(mid.current!);
      const drop = dropAt(x, y, s, p, groups, frame, centre, SIDES.filter((side) => a[side].state !== 'docked'));
      if (drop?.kind !== 'dock') return drop;
      // Drawn as big as the panel will be seen: the dock, or its drawer where the window has no room.
      const region = arrange(currentLayout(reduce(s, drop.action)), w)[drop.side];
      const size = region.state === 'rail' ? region.drawer : region.size;
      const box = drop.side === 'bottom' ? { ...centre, top: centre.top + centre.height - size, height: size }
        : { top: frame.top, height: frame.height, width: size, left: drop.side === 'left' ? frame.left : frame.left + frame.width - size };
      return { ...drop, box };
    };
    const stop = (): void => {
      cancelGesture.current = null;
      setDrag(null);
    };
    cancelGesture.current = gesture(tab, e.pointerId, {
      move: (x, y) => {
        if (!dragged.current && Math.hypot(x - x0, y - y0) < 6) return;
        dragged.current = true;
        setMenu(null);
        setDrag({ panel: p, x, y, drop: at(x, y) });
      },
      up: (x, y) => {
        const drop = dragged.current ? at(x, y) : null;
        stop();
        if (drop) move(p, drop.action);
      },
      cancel: () => {
        const was = dragged.current;
        stop();
        if (!was) return;
        (before?.isConnected && before !== document.body ? before : tab).focus();
        say(t.cancelled);
      },
    });
  };

  const startResize = (e: ReactPointer<HTMLElement>, side: Side): void => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const before = document.activeElement as HTMLElement | null;
    handle.focus();
    const from = arrange(currentLayout(now.current.state), now.current.win)[side].size;
    const sign = side === 'left' ? 1 : -1;
    const along = (x: number, y: number): number => side === 'bottom' ? y : x;
    const origin = along(e.clientX, e.clientY);
    const { max } = room(currentLayout(now.current.state), side, now.current.win);
    const sizeAt = (x: number, y: number): number => Math.min(max, from + sign * (along(x, y) - origin));
    const stop = (): void => {
      cancelGesture.current = null;
      setLive(null);
    };
    cancelGesture.current = gesture(handle, e.pointerId, {
      move: (x, y) => setLive({ side, size: sizeAt(x, y) }),
      up: (x, y) => {
        const size = sizeAt(x, y);
        stop();
        if (size === from) return;
        const next = apply({ type: 'resize', side, size });
        const d = next && currentLayout(next).docks[side];
        if (d && !d.open) {
          const g = d.groups[0]!;
          focusPanel(g.panels[g.active]!);
          say(t.folded(t.docks[side]));
        }
      },
      cancel: () => {
        stop();
        (before?.isConnected && before !== document.body ? before : handle).focus();
      },
    });
  };

  // ------------------------------------------------------------ panels

  // One element per panel holds its content wherever it is drawn: moving a panel, or another one,
  // never mounts it again, and what was scrolled is put back.
  const hosts = useRef(new Map<PanelId, { el: HTMLDivElement; scrolled: Map<Element, [number, number]> }>());
  const hostOf = (p: PanelId): { el: HTMLDivElement; scrolled: Map<Element, [number, number]> } => {
    let host = hosts.current.get(p);
    if (!host) {
      const el = document.createElement('div');
      const scrolled = new Map<Element, [number, number]>();
      el.className = 'dk-host';
      el.dataset.panel = p;
      el.addEventListener('scroll', (e) => {
        const target = e.target as Element;
        scrolled.set(target, [target.scrollTop, target.scrollLeft]);
      }, true);
      hosts.current.set(p, host = { el, scrolled });
    }
    return host;
  };
  const attach = (slot: HTMLElement | null, p: PanelId): void => {
    if (!slot) return;
    const { el, scrolled } = hostOf(p);
    if (el.parentNode === slot) return;
    slot.replaceChildren(el);
    // Focus that was inside comes along: moving the element took it away.
    const was = last.current?.el;
    if (was && el.contains(was) && document.activeElement === document.body) was.focus();
    for (const [node, [top, left]] of scrolled) {
      if (!node.isConnected) continue;
      node.scrollTop = top;
      node.scrollLeft = left;
    }
  };

  const shown = new Set<PanelId>();
  for (const side of SIDES) {
    if (arr[side].state !== 'docked' && open !== side) continue;
    for (const g of layout.docks[side].groups) shown.add(g.panels[g.active]!);
  }
  const seen = useRef(new Set<PanelId>());
  for (const p of shown) seen.current.add(p);
  const mounted = PANELS.filter((p) => shown.has(p) || (keep.includes(p) && seen.current.has(p) && placeOf(layout, p)));

  // Kept while only the frame changes (a drag, a menu), so that no panel draws again for it.
  const inFront = mounted.join();
  const portals = useMemo(
    () => mounted.map((p) => createPortal(
      <Boundary name={name(p)} t={t} onRetry={() => settled.current()}>{content(p)}</Boundary>, hostOf(p).el, p,
    )),
    [content, title, t, inFront], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // ------------------------------------------------------------ drawing

  const menuKey = (side: Side, group: number): string => `menu-${side}-${group}`;

  const entries = (side: Side, p: PanelId): Entry[][] => {
    const done = (run: () => void) => (): void => { setMenu(null); run(); };
    const back = `menu-${side}-${menu!.group}`;
    const from = placeOf(stored, p)!;
    const label = (m: Move): string => {
      if (m.kind === 'split') return m.side === from.side ? t.splitOwn[m.at]! : t.splitInto(t.docks[m.side], m.at as 0 | 1, m.side);
      const two = stored.docks[m.side].groups.length === 2;
      return two ? t.moveToGroup(t.moveTo[m.side], t.groups[m.side][m.at]!) : t.moveTo[m.side];
    };
    const moves = movesOf(state, p);
    const places = SIDES.map((s) => moves.filter((m) => m.side === s)
      .map((m) => ({ label: label(m), run: done(() => move(p, m.action)) })));
    const sizes: Entry[] = [];
    if (arr[side].state === 'docked') {
      const { min, max } = room(stored, side, win);
      const { size } = arr[side];
      for (const [text, delta, can] of [[t.bigger(side), BIG_STEP, size < max], [t.smaller(side), -BIG_STEP, size > min]] as const) {
        if (!can) continue;
        sizes.push({ label: text, run: done(() => {
          sizeBy(side, delta);
          wanted.current = back;
          say(t.sized(t.docks[side], Math.min(max, Math.max(min, size + delta))));
        }) });
      }
      sizes.push({ label: t.fold, run: done(() => fold(side)) });
    }
    const shut = reduce(state, { type: 'close', panel: p }) === state ? [] : [{ label: t.close, run: done(() => close(p)) }];
    return [...places, sizes, shut];
  };

  const groupOf = (side: Side, index: number, body: boolean): ReactNode => {
    const g = layout.docks[side].groups[index]!;
    const front = g.panels[g.active]!;
    const key = menuKey(side, index);
    const expanded = menu?.side === side && menu.group === index;
    return (
      <div
        key={index} className="dk-group" role="group" aria-label={name(front)}
        data-group={body ? `${side}/${index}` : undefined} style={body ? { flexGrow: g.flex } : undefined}
      >
        <div className="dk-strip">
          <div
            className="tabs" role="tablist"
            aria-label={layout.docks[side].groups.length === 2 ? `${t.docks[side]}, ${t.groups[side][index]!}` : t.docks[side]}
            onKeyDown={(e) => {
              const el = rove(e, '[role=tab]', 'ArrowLeft', 'ArrowRight');
              if (el && body) show(el.dataset.tab as PanelId);
              if (e.key === 'Delete' && !drag) { e.preventDefault(); close((e.target as HTMLElement).dataset.tab as PanelId); }
            }}
          >
            {g.panels.map((p) => (
              <button
                type="button" role="tab" className="tab" key={p} id={`${ids}tab-${p}`} data-tab={p} data-f={`tab-${p}`}
                aria-selected={body && p === front} aria-controls={body && p === front ? `${ids}body-${p}` : undefined}
                tabIndex={p === front ? 0 : -1} title={name(p)}
                onPointerDown={(e) => startTab(e, p)}
                onClick={(e) => {
                  if (dragged.current && e.detail > 0) return;
                  // The second click of a double click would undo what the first did.
                  if (side === 'bottom' && e.detail > 1) return;
                  if (side !== 'bottom' || p !== front || !body) show(p);
                  else if (open === 'bottom') setDrawer(null);
                  else fold('bottom');
                }}
              >
                <span className="ellipsis">{name(p)}</span>
              </button>
            ))}
          </div>
          <button
            type="button" className="btn icon quiet dk-more" data-f={key} aria-label={t.options(name(front))}
            title={t.options(name(front))} aria-haspopup="menu" aria-expanded={expanded}
            aria-controls={expanded ? `${ids}menu` : undefined}
            onClick={() => setMenu(expanded ? null : { side, group: index, frame })}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>
          </button>
        </div>
        {body && (
          <div
            className="dk-body" role="tabpanel" id={`${ids}body-${front}`} aria-labelledby={`${ids}tab-${front}`}
            ref={(slot) => attach(slot, front)}
          />
        )}
      </div>
    );
  };

  const groupsOf = (side: Side, body: boolean): ReactNode => layout.docks[side].groups.map((_, i) => groupOf(side, i, body));

  const rail = (side: Side): ReactNode => {
    const { groups } = layout.docks[side];
    const panels = groups.flatMap((g) => g.panels);
    const stop = panels.includes(railAt[side]!) ? railAt[side] : panels[0];
    return (
      <div
        key="rail" className="dk-rail" role="toolbar" aria-orientation="vertical" aria-label={t.docks[side]}
        onKeyDown={(e) => rove(e, 'button', 'ArrowUp', 'ArrowDown')}
      >
        {panels.map((p) => {
          const front = groups.some((g) => g.panels[g.active] === p);
          const expanded = open === side && front;
          return (
            <button
              type="button" key={p} data-f={`rail-${p}`} aria-expanded={expanded} tabIndex={p === stop ? 0 : -1}
              onFocus={() => setRailAt((r) => ({ ...r, [side]: p }))}
              onClick={() => { if (expanded) setDrawer(null); else { show(p); focusPanel(p); } }}
            >
              {name(p)}
            </button>
          );
        })}
      </div>
    );
  };

  const separator = (side: Side): ReactNode => {
    // It stays while it is dragged, also past the point where the dock closes.
    if (arr[side].state !== 'docked' && live?.side !== side) return null;
    const { min, max } = room(stored, side, win);
    const [less, more] = side === 'bottom' ? ['ArrowDown', 'ArrowUp'] : side === 'left' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
    return (
      <div
        key="separator" className="dk-separator" role="separator" tabIndex={0} data-f={`separator-${side}`}
        aria-label={t.resize(t.docks[side])} aria-orientation={side === 'bottom' ? 'horizontal' : 'vertical'}
        aria-valuenow={arr[side].size} aria-valuemin={min} aria-valuemax={max}
        data-active={live?.side === side || undefined}
        onPointerDown={(e) => startResize(e, side)}
        onDoubleClick={() => fold(side)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? BIG_STEP : STEP;
          if (e.key === 'Enter') fold(side);
          else if (e.key === less) sizeBy(side, -step);
          else if (e.key === more) sizeBy(side, step);
          else if (e.key === 'Home') sizeBy(side, -max);
          else if (e.key === 'End') sizeBy(side, max);
          else return;
          e.preventDefault();
        }}
      />
    );
  };

  const dockOf = (side: Side): ReactNode => {
    const region = arr[side];
    const drawn = open === side;
    return (
      <section
        key={side} className="dk-dock" data-side={side} data-state={region.state} aria-label={t.docks[side]}
        hidden={region.state === 'none'}
      >
        {/* In the Tab order it stands where its line is: after the left dock, before the other two. */}
        {side !== 'left' && separator(side)}
        {region.state === 'docked' && groupsOf(side, true)}
        {region.state === 'rail' && side !== 'bottom' && rail(side)}
        {region.state === 'rail' && side === 'bottom' && !drawn && groupsOf(side, false)}
        {drawn && (
          <div key="drawer" className="dk-drawer" style={side === 'bottom' ? { height: region.drawer } : { width: region.drawer }}>
            {groupsOf(side, true)}
          </div>
        )}
        {side === 'left' && separator(side)}
      </section>
    );
  };

  // Its button is there as long as its group and the frame it opened in.
  const menuGroup = menu && menu.frame === frame && (arr[menu.side].state === 'docked' || open === menu.side || menu.side === 'bottom')
    ? layout.docks[menu.side].groups[menu.group] : undefined;
  if (menu && !menuGroup) {
    if (root.current?.querySelector('.dk-menu')?.contains(document.activeElement)) wanted.current = menuKey(menu.side, menu.group);
    setMenu(null);
  }
  const menuPanel = menuGroup?.panels[menuGroup.active];

  const columns = {
    '--dk-left': `${arr.left.size}px`,
    '--dk-right': `${arr.right.size}px`,
    '--dk-bottom': `${arr.bottom.size}px`,
  } as CSSProperties;
  // What a drawer covers at the bottom right of the centre, where the bpmn.io mark has to stay free.
  const covered = {
    '--dk-cover-right': `${open === 'right' ? arr.right.drawer : 0}px`,
    '--dk-cover-bottom': `${open === 'bottom' ? Math.max(0, arr.bottom.drawer - arr.bottom.size) : 0}px`,
  } as CSSProperties;

  return (
    <div
      ref={root} className="dk" style={columns} data-dragging={drag || live ? '' : undefined}
      onFocus={(e) => {
        const el = e.target as HTMLElement;
        // Which panel to go to should this element disappear: its own, or the one in front of its dock.
        const side = /^(?:separator|menu)-(left|right|bottom)/.exec(el.dataset.f ?? '')?.[1] as Side | undefined;
        const front = side && layout.docks[side].groups[0];
        const panel = front ? front.panels[front.active]
          : el.dataset.tab ?? el.closest<HTMLElement>('[data-panel]')?.dataset.panel ?? el.dataset.f?.replace(/^rail-/, '');
        last.current = { el, panel };
      }}
    >
      {dockOf('left')}
      <div ref={mid} className="dk-mid" style={covered}>
        <div className="dk-centre" data-f="centre" tabIndex={-1}>{children}</div>
        {dockOf('bottom')}
      </div>
      {dockOf('right')}
      {/* After the docks, so that a panel mounts with its element already in the page. */}
      {portals}
      {menu && menuPanel && (
        <Menu
          key={`${menu.side}/${menu.group}`} id={`${ids}menu`} panel={menuPanel} label={t.options(name(menuPanel))}
          anchor={() => find(menuKey(menu.side, menu.group))} entries={entries(menu.side, menuPanel)}
          onClose={(refocus) => {
            if (refocus) find(menuKey(menu.side, menu.group))?.focus();
            setMenu(null);
          }}
        />
      )}
      {drag?.drop && (
        <div className="dk-drop" data-kind={drag.drop.kind} style={{ ...drag.drop.box }}>
          <span>{t.drop[drag.drop.kind]}</span>
        </div>
      )}
      {drag && (
        <div className="dk-ghost" style={{ left: Math.min(drag.x + 12, win.width - 160), top: Math.min(drag.y + 10, win.height - 32) }}>
          {name(drag.panel)}
        </div>
      )}
      <div className="sr" role="status" aria-live="polite">
        <span key={said.n}>{said.text}</span>
      </div>
    </div>
  );
}
