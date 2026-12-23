// @vitest-environment jsdom
// The dock of Studio (#1102): keyboard and focus, and that the menu offers what the drag does.
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../i18n';
import type { PanelId, StoredLayouts } from '../contracts';
import { Docks } from './Docks';
import { arrange, currentLayout, defaults, placeOf, reduce, room, type Action } from './modelo';
import { dropAt, movesOf, type Box, type GroupBox } from './moves';
import { textos } from './textos';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let state: StoredLayouts;
const mounts: PanelId[] = [];

function Body({ id, broken }: { id: PanelId; broken?: PanelId | undefined }): ReactNode {
  useState(() => mounts.push(id));
  if (id === broken) throw new Error('broken');
  return <input aria-label={id} />;
}

function Host({ first, broken }: { first: StoredLayouts; broken?: PanelId | undefined }): ReactNode {
  const [now, set] = useState(first);
  state = now;
  return (
    <div className="studio">
      <Docks state={now} onChange={set} keep={['elements']} panel={(id) => <Body id={id} broken={broken} />} />
    </div>
  );
}

const size = (width: number, height: number): void => {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  window.dispatchEvent(new Event('resize'));
};
const mount = async (first: StoredLayouts = defaults(), broken?: PanelId): Promise<void> => {
  await act(async () => root.render(<Host first={first} broken={broken} />));
};
const after = (actions: Action[]): StoredLayouts => actions.reduce(reduce, defaults());
const el = (f: string): HTMLElement => {
  const found = container.querySelector<HTMLElement>(`[data-f="${f}"]`);
  if (!found) throw new Error(`no ${f}`);
  return found;
};
const focused = (): string => (document.activeElement as HTMLElement).dataset.f ?? document.activeElement!.tagName;
const key = async (k: string, init: KeyboardEventInit = {}): Promise<void> => {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })); });
};
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.focus(); target.click(); }); };
const said = (): string => container.querySelector('[role=status]')!.textContent!;
const items = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[role=menuitem]')];
const item = (text: string): HTMLElement => items().find((i) => i.textContent === text)!;
const tabs = (side: string): string[] => [...container.querySelectorAll(`[data-side=${side}] [role=tab]`)].map((t) => t.textContent!);

beforeEach(() => {
  setLocale('en');
  size(1440, 900);
  mounts.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('tabs', () => {
  it('a strip is one Tab stop; arrows, Home and End move inside and bring the panel to the front', async () => {
    await mount(after([{ type: 'fold', side: 'bottom', open: true }]));
    const strip = [...container.querySelectorAll<HTMLElement>('[data-side=bottom] [role=tab]')];
    expect(strip.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    await act(async () => el('tab-elements').focus());
    await key('ArrowRight');
    expect(focused()).toBe('tab-uses');
    expect(el('tab-uses').getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[data-side=bottom] [role=tabpanel] input')!.getAttribute('aria-label')).toBe('uses');
    await key('End');
    expect(focused()).toBe('tab-problems');
    await key('Home');
    await key('ArrowLeft');
    expect(focused()).toBe('tab-problems');
    expect([...container.querySelectorAll<HTMLElement>('[data-side=bottom] [role=tab]')].map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('a double click on a tab that was behind shows it and leaves the dock open; each split strip has its own name', async () => {
    await mount(after([{ type: 'fold', side: 'bottom', open: true }]));
    for (const detail of [1, 2]) {
      await act(async () => { el('tab-uses').dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
    }
    expect(currentLayout(state).docks.bottom).toMatchObject({ open: true, groups: [{ active: 1 }] });
    expect([...container.querySelectorAll('[data-side=left] [role=tablist]')].map((l) => l.getAttribute('aria-label')))
      .toEqual(['Left dock, top group', 'Left dock, bottom group']);
  });

  it('closing gives the focus to the neighbour, and the last of a dock to its rail, never to the body', async () => {
    await mount(after([{ type: 'fold', side: 'bottom', open: true }]));
    await act(async () => el('tab-elements').focus());
    await key('Delete');
    expect(focused()).toBe('tab-uses');
    await key('Delete');
    expect(focused()).toBe('tab-problems');
    await key('Delete');
    // The last one stays in the strip of its closed dock.
    expect(focused()).toBe('tab-problems');
    expect(currentLayout(state).docks.bottom.open).toBe(false);
    expect(said()).toBe('Problems closed.');
    // A group of one, with another group in the dock: to that group.
    await act(async () => el('tab-navigator').focus());
    await key('Delete');
    expect(focused()).toBe('tab-shapes');
    await key('Delete');
    expect(focused()).toBe('rail-shapes');
  });
});

describe('the menu', () => {
  it('offers every move the drag does', () => {
    const groups: GroupBox[] = [
      { side: 'left', group: 0, box: { left: 0, top: 0, width: 200, height: 400 } },
      { side: 'left', group: 1, box: { left: 0, top: 400, width: 200, height: 400 } },
      { side: 'right', group: 0, box: { left: 800, top: 0, width: 200, height: 800 } },
    ];
    const frame: Box = { left: 0, top: 0, width: 1000, height: 800 };
    const centre: Box = { left: 200, top: 0, width: 600, height: 800 };
    const start = defaults();
    for (const panel of ['navigator', 'shapes', 'inspector', 'elements'] as const) {
      const menu = new Set(movesOf(start, panel).map((m) => JSON.stringify(m.action)));
      for (let x = 5; x < 1000; x += 20) {
        for (let y = 5; y < 800; y += 10) {
          const drop = dropAt(x, y, start, panel, groups, frame, centre, ['bottom']);
          if (drop) expect(menu, `${panel} at ${x},${y}`).toContain(JSON.stringify(drop.action));
        }
      }
    }
  });

  it('draws nothing where the reducer would change nothing', () => {
    const box = { left: 800, top: 0, width: 200, height: 800 };
    // The inspector is alone in its group: neither stacking it there nor splitting it moves it.
    for (const y of [10, 400, 790]) {
      expect(dropAt(900, y, defaults(), 'inspector', [{ side: 'right', group: 0, box }], box, box, [])).toBeNull();
    }
  });

  it('makes each move by keyboard, keeps the focus on the panel and says where it went', async () => {
    const start = defaults();
    for (const [i, move] of movesOf(start, 'shapes').entries()) {
      await act(async () => root.render(<Host key={i} first={start} />));
      await click(el('menu-left-1'));
      expect(document.activeElement).toBe(items()[0]);
      for (let n = 0; n < i; n++) await key('ArrowDown');
      await click(document.activeElement as HTMLElement);
      expect(state, JSON.stringify(move.action)).toEqual(reduce(start, move.action));
      expect(focused()).toBe('tab-shapes');
      expect(said()).toContain(`Shapes moved to the ${textos.en.docks[placeOf(currentLayout(state), 'shapes')!.side].toLowerCase()}`);
    }
  });

  it('closes with Esc and returns the focus to its button; sizes and folds without a drag', async () => {
    await mount();
    await click(el('menu-right-0'));
    await key('Escape');
    expect(focused()).toBe('menu-right-0');
    expect(container.querySelector('[role=menu]')).toBeNull();
    await click(el('menu-right-0'));
    await click(item('Make wider'));
    expect(currentLayout(state).docks.right.size).toBe(348);
    expect(focused()).toBe('menu-right-0');
    expect(said()).toBe('Right dock: 348 pixels.');
    await click(el('menu-right-0'));
    await click(item('Fold this dock'));
    expect(focused()).toBe('rail-inspector');
    expect(said()).toBe('Right dock folded.');
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await mount();
    await click(el('menu-left-1'));
    await click(item('Mover a la derecha'));
    expect(said()).toBe('Figuras se movió a la zona derecha.');
  });
});

describe('separators', () => {
  it('has its values, moves 12 px and 48 with Shift, and Enter closes', async () => {
    await mount();
    const separator = el('separator-left');
    expect(separator.getAttribute('role')).toBe('separator');
    expect([separator.getAttribute('aria-valuenow'), separator.getAttribute('aria-valuemin'), separator.getAttribute('aria-valuemax')])
      .toEqual(['236', '200', '420']);
    await act(async () => separator.focus());
    await key('ArrowRight');
    expect(currentLayout(state).docks.left.size).toBe(248);
    await key('ArrowLeft', { shiftKey: true });
    expect(currentLayout(state).docks.left.size).toBe(200);
    await key('Enter');
    expect(currentLayout(state).docks.left.open).toBe(false);
    expect(focused()).toBe('rail-navigator');
  });

  it('steps from the size that is drawn, not from a stored one the window cut', async () => {
    size(1000, 900);
    await mount(after([{ type: 'resize', side: 'right', size: 480 }]));
    await act(async () => el('separator-right').focus());
    expect(el('separator-right').getAttribute('aria-valuenow')).toBe('400');
    await key('ArrowLeft');
    expect(currentLayout(state).docks.right.size).toBe(480);
    await key('ArrowRight');
    expect(currentLayout(state).docks.right.size).toBe(388);
  });
});

describe('resizing never makes a dock give way', () => {
  it('the most a separator takes leaves every dock where it was, in any window', () => {
    for (let width = 500; width <= 2000; width += 7) {
      for (const [left, right] of [[200, 260], [236, 300], [420, 480]] as const) {
        const l = currentLayout(after([{ type: 'resize', side: 'left', size: left }, { type: 'resize', side: 'right', size: right }]));
        const window = { width, height: 700 };
        const before = arrange(l, window);
        for (const side of ['left', 'right'] as const) {
          if (before[side].state !== 'docked') continue;
          const { max } = room(l, side, window);
          expect(max, `${side} at ${width}`).toBeGreaterThanOrEqual(before[side].size);
          const grown = arrange({ ...l, docks: { ...l.docks, [side]: { ...l.docks[side], size: max } } }, window);
          expect([grown.left.state, grown.right.state]).toEqual([before.left.state, before.right.state]);
        }
      }
    }
  });

  it('by End, the arrows, the menu and the pointer', async () => {
    size(1000, 700);
    const widest = 1000 - 300 - 400;
    for (const how of ['End', 'arrows', 'menu', 'pointer']) {
      await act(async () => root.render(<Host key={how} first={defaults()} />));
      expect(el('separator-left').getAttribute('aria-valuemax')).toBe(String(widest));
      await act(async () => el('separator-left').focus());
      if (how === 'End') await key('End');
      if (how === 'arrows') for (let i = 0; i < 3; i++) await key('ArrowRight', { shiftKey: true });
      if (how === 'menu') {
        await click(el('menu-left-0'));
        await click(item('Make wider'));
        await click(el('menu-left-0'));
        await click(item('Make wider'));
        await click(el('menu-left-0'));
        expect(item('Make wider')).toBeUndefined();
        await key('Escape');
      }
      if (how === 'pointer') {
        await act(async () => { el('separator-left').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: 236 })); });
        await act(async () => { window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 436 })); });
      }
      expect(currentLayout(state).docks.left, how).toMatchObject({ size: widest, open: true });
      expect(container.querySelector('[data-side=left] .dk-rail')).toBeNull();
    }
  });
});

describe('the focus is never left on the body', () => {
  const one = (): StoredLayouts => after([
    { type: 'close', panel: 'shapes' }, { type: 'close', panel: 'uses' }, { type: 'close', panel: 'problems' },
  ]);
  const states: Record<string, { first: () => StoredLayouts; window?: [number, number]; drawer?: string; broken?: PanelId }> = {
    docked: { first: () => after([{ type: 'fold', side: 'bottom', open: true }]) },
    'left drawer': { first: defaults, window: [640, 360], drawer: 'rail-navigator' },
    'right drawer': { first: defaults, window: [640, 360], drawer: 'rail-inspector' },
    'bottom drawer': { first: defaults, window: [640, 360], drawer: 'tab-uses' },
    rail: { first: () => after([{ type: 'fold', side: 'left', open: false }, { type: 'fold', side: 'right', open: false }]) },
    'last panel': { first: one },
    'last panel in a drawer': { first: one, window: [640, 360], drawer: 'rail-navigator' },
    'broken panel': { first: defaults, broken: 'inspector' },
    'broken panel in a drawer': { first: defaults, window: [640, 360], drawer: 'rail-inspector', broken: 'inspector' },
  };
  const controls = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('button, [role=separator]')];
  const lost = (): boolean => document.activeElement === document.body || !document.activeElement!.isConnected;

  it.each(Object.entries(states))('after any action, and Esc after it: %s', async (_, s) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    size(...(s.window ?? [1440, 900]));
    let n = 0;
    const start = async (): Promise<void> => {
      await act(async () => root.render(<Host key={n++} first={s.first()} broken={s.broken} />));
      if (s.drawer) await click(el(s.drawer));
    };
    const escape = async (): Promise<void> => { await key('Escape'); await key('Escape'); };
    const check = async (what: string): Promise<void> => {
      expect(lost(), what).toBe(false);
      await escape();
      expect(lost(), `${what}, then Esc`).toBe(false);
    };
    await start();
    const count = controls().length;
    let ran = 0;
    for (let i = 0; i < count; i++) {
      await start();
      const control = controls()[i]!;
      const what = control.dataset.f ?? control.textContent!;
      if (control.getAttribute('role') === 'separator') {
        for (const k of ['ArrowLeft', 'ArrowUp', 'Home', 'End', 'Enter']) {
          await start();
          await act(async () => controls()[i]!.focus());
          await key(k);
          await check(`${what} ${k}`);
          ran++;
        }
        continue;
      }
      await click(control);
      const entries = items().length;
      if (!entries) await check(what);
      // Every entry of every menu.
      for (let j = 0; j < entries; j++) {
        await start();
        await click(controls()[i]!);
        const entry = items()[j]!;
        const label = `${what}: ${entry.textContent}`;
        await click(entry);
        await check(label);
        ran++;
      }
      if (control.getAttribute('role') === 'tab') {
        await start();
        await act(async () => controls()[i]!.focus());
        await key('Delete');
        await check(`${what} Delete`);
      }
      ran++;
    }
    expect(ran).toBeGreaterThan(10);
    quiet.mockRestore();
  }, 60_000);
});

describe('what floats', () => {
  it.each([[1000, 700], [640, 360], [1440, 800]])('the menu closes when the window becomes %i × %i, and keeps the focus', async (width, height) => {
    await mount();
    await click(el('menu-left-0'));
    await act(async () => size(width, height));
    expect(container.querySelector('[role=menu]')).toBeNull();
    expect(focused()).toMatch(/^(menu-left-0|tab-navigator|rail-navigator)$/);
  });

  it('the menu closes when the layout changes under it', async () => {
    let change!: (s: StoredLayouts) => void;
    function Outer(): ReactNode {
      const [now, set] = useState(defaults());
      change = set;
      return <div className="studio"><Docks state={now} onChange={set} panel={(id) => <p>{id}</p>} /></div>;
    }
    await act(async () => root.render(<Outer />));
    await click(el('menu-right-0'));
    await act(async () => change(after([{ type: 'fold', side: 'right', open: false }])));
    expect(container.querySelector('[role=menu]')).toBeNull();
    expect(focused()).toBe('rail-inspector');
  });
});

describe('a small window', () => {
  it('a panel of a rail is a drawer; Esc closes it and returns the focus', async () => {
    size(640, 360);
    await mount();
    expect(container.querySelector('.dk-drawer')).toBeNull();
    await click(el('rail-inspector'));
    expect(container.querySelector('[data-side=right] .dk-drawer input')).not.toBeNull();
    expect(focused()).toBe('tab-inspector');
    await key('Escape');
    expect(container.querySelector('.dk-drawer')).toBeNull();
    expect(focused()).toBe('rail-inspector');
    // The bottom dock is a drawer too under 480 px of height.
    await click(el('tab-problems'));
    expect(container.querySelector('[data-side=bottom] .dk-drawer')).not.toBeNull();
    await key('Escape');
    expect(container.querySelector('.dk-drawer')).toBeNull();
    expect(focused()).toBe('tab-problems');
  });

  it('keeps the focus when the window narrows under it', async () => {
    await mount();
    await act(async () => el('tab-navigator').focus());
    await act(async () => size(640, 360));
    expect(focused()).toBe('rail-navigator');
  });
});

describe('panels', () => {
  it('one that asks to be kept stays mounted when its dock folds; the others do not', async () => {
    await mount(after([{ type: 'fold', side: 'bottom', open: true }]));
    await click(el('tab-uses'));
    await click(el('tab-elements'));
    expect(currentLayout(state).docks.bottom.open).toBe(true);
    await click(el('tab-elements')); // the front tab of the bottom dock folds it
    expect(currentLayout(state).docks.bottom.open).toBe(false);
    await click(el('tab-elements'));
    expect(mounts.filter((p) => p === 'elements')).toHaveLength(1);
    await click(el('tab-uses'));
    expect(mounts.filter((p) => p === 'uses')).toHaveLength(2);
  });

  it('moving a panel, or another one, mounts nothing again', async () => {
    await mount();
    await click(el('menu-left-0'));
    await click(item('Move to the right'));
    await click(el('menu-left-0'));
    await click(item('Move to the right'));
    expect(tabs('right')).toEqual(['Inspector', 'Repository', 'Shapes']);
    expect(mounts.filter((p) => p === 'shapes')).toHaveLength(1);
  });

  it('one that throws does not take the dock down', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await mount(defaults(), 'inspector');
    expect(container.querySelector('[data-side=right] [role=alert]')!.textContent).toContain('Inspector stopped working.');
    expect(container.querySelector('input[aria-label=navigator]')).not.toBeNull();
    quiet.mockRestore();
  });
});

describe('a drag', () => {
  const pointer = async (target: EventTarget, type: string, x: number, y: number): Promise<void> => {
    await act(async () => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, isPrimary: true }));
    });
  };
  it('of a separator shows the size, closes under 60 % and leaves all as it was on Esc', async () => {
    await mount();
    await act(async () => el('tab-inspector').focus());
    const now = (): string | null => el('separator-left').getAttribute('aria-valuenow');
    await pointer(el('separator-left'), 'pointerdown', 236, 300);
    await pointer(window, 'pointermove', 300, 300);
    expect(now()).toBe('300');
    await pointer(window, 'pointermove', 100, 300);
    expect(container.querySelector('[data-side=left] .dk-rail')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });
    expect([now(), focused(), state]).toEqual(['236', 'tab-inspector', defaults()]);
    // Released under 60 % of the minimum: the dock closes and keeps its size.
    await pointer(el('separator-left'), 'pointerdown', 236, 300);
    await pointer(window, 'pointerup', 100, 300);
    expect(currentLayout(state).docks.left).toMatchObject({ open: false, size: 236 });
    expect(focused()).toBe('rail-navigator');
  });

  it('over a drawer drops into the drawer, not into the dock it covers', async () => {
    size(800, 900);
    await mount(after([{ type: 'fold', side: 'bottom', open: true }]));
    await click(el('rail-navigator'));
    // jsdom has no layout: the drawer (260 wide) lies over the left part of the bottom dock.
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, width, height] = this.matches('[data-group^=left]') ? [31, this.matches('[data-group$="1"]') ? 500 : 44, 260, 400]
        : this.matches('[data-group^=bottom]') ? [31, 670, 449, 230] : [0, 0, 800, 900];
      return { left, top, width, height } as DOMRect;
    });
    await pointer(el('tab-inspector'), 'pointerdown', 700, 60);
    await pointer(window, 'pointermove', 100, 720);
    const drop = container.querySelector<HTMLElement>('.dk-drop')!;
    expect([drop.textContent, drop.style.width]).toEqual(['Stack here', '260px']);
    rects.mockRestore();
  });

  it('ends when the left button lets go while another is held', async () => {
    await mount();
    await pointer(el('tab-shapes'), 'pointerdown', 10, 10);
    await pointer(window, 'pointermove', 40, 40);
    await act(async () => { window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 0, buttons: 2, clientX: 40, clientY: 40 })); });
    expect(container.querySelector('.dk-ghost')).toBeNull();
  });

  it('draws no panel again while it moves', async () => {
    await mount();
    const draw = vi.fn((id: PanelId) => <p>{id}</p>);
    await act(async () => root.render(<Docks state={defaults()} onChange={() => {}} panel={draw} />));
    const drawn = draw.mock.calls.length;
    await pointer(el('tab-shapes'), 'pointerdown', 10, 10);
    for (const x of [40, 80, 120]) await pointer(window, 'pointermove', x, 40);
    expect(draw.mock.calls.length).toBe(drawn);
    await pointer(window, 'pointerup', 40, 40);
  });

  it.each(['Escape', 'lostpointercapture', 'resize'])('is cancelled by %s, and the focus goes back', async (how) => {
    await mount();
    await act(async () => el('tab-inspector').focus());
    await pointer(el('tab-shapes'), 'pointerdown', 10, 10);
    await pointer(window, 'pointermove', 40, 40);
    expect(container.querySelector('.dk-ghost')!.textContent).toBe('Shapes');
    await act(async () => {
      if (how === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: how, cancelable: true }));
      else if (how === 'resize') window.dispatchEvent(new Event('resize'));
      else window.dispatchEvent(new PointerEvent(how, { pointerId: 1 }));
    });
    expect(container.querySelector('.dk-ghost')).toBeNull();
    expect(focused()).toBe('tab-inspector');
    expect(said()).toBe('Cancelled.');
    await pointer(window, 'pointerup', 40, 40);
    expect(state).toEqual(defaults());
  });
});
