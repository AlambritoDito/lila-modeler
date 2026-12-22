import { describe, expect, it, vi } from 'vitest';
import type { Address, Selection } from '../contracts';
import { hashOf, HOME } from './address';
import { createDocs, historyKey, type DocsWindow } from './docs';
import { fake } from './fake.fixture';
import { KEY, load, STATE_LIMIT, type KeyValue } from './stored';
import { shown } from './tabs';
import { noticeText, textos } from './textos';

const slugs = ['a', 'b', 'c', 'd', 'e'];
const diagram = (process: string): Address => ({ doc: 'process', process, facet: 'diagram' });
const step = (process: string, id: string): Selection => {
  const ref = { kind: 'element' as const, process, id };
  return { primary: ref, items: [ref] };
};

function memory(): KeyValue & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => { values.set(k, v); } };
}

/** A browser history of one page: `popstate` comes at once. */
function browser(hash = '') {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let at = 0;
  const listeners = new Set<() => void>();
  const pop = (): void => { for (const l of [...listeners]) l(); };
  const go = (by: number): void => {
    if (entries[at + by] === undefined) return;
    at += by;
    pop();
  };
  const win: DocsWindow = {
    history: {
      get state() { return structuredClone(entries[at]!.state); },
      pushState(state, _, url) { entries.splice(++at, Infinity, { state: structuredClone(state), hash: String(url) }); },
      replaceState(state, _, url) { entries[at] = { state: structuredClone(state), hash: String(url) }; },
      back: () => go(-1),
      forward: () => go(1),
      go: (by = 0) => go(by),
    },
    location: { get hash() { return entries[at]!.hash; } },
    sessionStorage: memory(),
    addEventListener: (_, l) => { listeners.add(l); },
    removeEventListener: (_, l) => { listeners.delete(l); },
  };
  /** The person types an address. */
  const type = (typed: string): void => {
    if (typed !== entries[at]!.hash) entries.splice(++at, Infinity, { state: null, hash: typed });
    else entries[at] = { state: null, hash: typed };
    pop();
  };
  return { win, type, entries, at: () => at };
}

function setup(hash = '', project = fake(slugs), storage = memory()) {
  const b = browser(hash);
  const docs = createDocs({ project, win: b.win, storage });
  const now = (): string => hashOf(shown(docs.get().tabs)!, docs.get().selection);
  return { ...b, docs, storage, project, now };
}

describe('documents, Back and Forward (#1103)', () => {
  it('opens five, goes back four and forward two; a damaged address says so and changes nothing', () => {
    const { docs, now, type, win } = setup();
    for (const s of slugs) docs.open(diagram(s));
    for (let n = 0; n < 4; n++) docs.back();
    expect(now()).toBe('#/process/a');
    docs.forward();
    docs.forward();
    expect(now()).toBe('#/process/c');
    type('#/process/%E0%A4%A');
    expect(now()).toBe('#/process/c');
    expect(win.location.hash).toBe('#/process/c');
    expect(docs.get().notice).toEqual({ why: 'unknown' });
    expect(noticeText(docs.get().notice!, textos.es)).toBe('En esta dirección no hay nada');
    docs.back();
    expect(now()).toBe('#/process/b');
    expect(docs.get().notice).toBeNull();
  });

  it('Back returns the selection and the state of the document it left', () => {
    const { docs, now, win } = setup();
    docs.open(diagram('a'));
    docs.select(step('a', 'Task_Pay'));
    docs.setViewState(diagram('a'), { zoom: 2 });
    // A jump: the selection goes with the place gone to.
    docs.open(diagram('b'), { selection: step('b', 'Task_Ship') });
    expect(win.location.hash).toBe('#/process/b?sel=Task_Ship');
    docs.back();
    expect(now()).toBe('#/process/a?sel=Task_Pay');
    expect(docs.get().selection).toEqual(step('a', 'Task_Pay'));
    expect(docs.viewState(diagram('a'))).toEqual({ zoom: 2 });
    docs.forward();
    expect(docs.get().selection).toEqual(step('b', 'Task_Ship'));
  });

  it('a change of facet or selection is not another place', () => {
    const { docs, entries } = setup();
    docs.open(diagram('a'));
    docs.select(step('a', 'x'));
    docs.open({ doc: 'process', process: 'a', facet: 'card' });
    expect(entries).toHaveLength(2);
  });

  it('keeps fifty visits', () => {
    const { docs, at } = setup();
    for (let n = 0; n < 80; n++) docs.open(diagram(slugs[n % 2]!));
    let steps = 0;
    while (docs.get().canBack) { docs.back(); steps++; }
    expect(steps).toBe(49);
    docs.back();
    expect(at()).toBe(31);
    while (docs.get().canForward) docs.forward();
    expect(at()).toBe(80);
  });

  it('on the first place Back does nothing', () => {
    const { docs, win } = setup();
    const back = vi.spyOn(win.history, 'back');
    docs.back();
    const key = { key: 'ArrowLeft', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn() };
    expect(historyKey(key, docs, false)).toBe(true);
    expect(key.preventDefault).toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(historyKey(key, docs, true)).toBe(false);
    expect(historyKey({ ...key, key: '[', altKey: false, metaKey: true }, docs, true)).toBe(true);
    expect(historyKey({ ...key, ctrlKey: true }, docs, false)).toBe(false);
  });

  it('undoing the creation of an open process closes its tab and says why', () => {
    const { docs, now } = setup('', fake(['a']));
    docs.setProject(fake(['a', 'b']));
    docs.open(diagram('b'));
    docs.setProject(fake(['a']));
    expect(docs.get().tabs.halves[0].tabs).toEqual([HOME]);
    expect(noticeText(docs.get().notice!, textos.en)).toBe('B is no longer in this project');
    expect(now()).toBe('#/');
  });

  it('Back passes over what is gone', () => {
    const { docs, now } = setup();
    for (const s of ['a', 'b', 'c']) docs.open(diagram(s));
    docs.setProject(fake(['a', 'c']));
    docs.back();
    expect(now()).toBe('#/process/a');
    expect(docs.get().notice).toEqual({ why: 'gone', name: 'b' });
    docs.forward();
    expect(now()).toBe('#/process/c');
  });

  it('no press of Back is wasted where a tab that left replaced its entry', () => {
    const { docs, now } = setup();
    docs.open(diagram('a'));
    docs.open(diagram('b'));
    docs.open(diagram('c'), { beside: true });
    docs.focus(0);
    docs.focus(1);
    docs.setProject(fake(['a', 'b']));
    docs.back();
    expect(now()).toBe('#/process/a');
  });

  it('opens the address of the page, or says why not', () => {
    expect(setup('#/process/b?sel=Task_Pay').now()).toBe('#/process/b?sel=Task_Pay');
    const gone = setup('#/process/constructor');
    expect(gone.now()).toBe('#/');
    expect(gone.docs.get().notice).toEqual({ why: 'gone', name: 'constructor' });
    expect(setup('#/planet/x').docs.get().notice).toEqual({ why: 'unknown' });
    const { docs, type, now } = setup();
    type('#/role/constructor');
    expect(now()).toBe('#/role/constructor');
    docs.back();
    expect(now()).toBe('#/');
    type('#/process/constructor');
    expect(docs.get().notice).toEqual({ why: 'gone', name: 'constructor' });
    expect(now()).toBe('#/');
  });

  it('goes on after a reload in the middle', () => {
    const first = setup();
    for (const s of ['a', 'b', 'c']) first.docs.open(diagram(s));
    first.docs.back();
    first.docs.dispose();
    const docs = createDocs({ project: first.project, win: first.win, storage: first.storage });
    expect(shown(docs.get().tabs)).toEqual(diagram('b'));
    expect([docs.get().canBack, docs.get().canForward]).toEqual([true, true]);
    docs.forward();
    expect(shown(docs.get().tabs)).toEqual(diagram('c'));
  });

  it('remembers per project what is open, the state of its views and the selection', () => {
    const { docs, storage } = setup();
    docs.open(diagram('a'));
    docs.open(diagram('b'), { beside: true, selection: step('b', '__proto__') });
    docs.setViewState(diagram('b'), { scroll: 1 });
    const again = createDocs({ project: fake(slugs), win: browser().win, storage });
    expect(again.get().tabs).toEqual(docs.get().tabs);
    expect(again.get().selection).toEqual(step('b', '__proto__'));
    expect(again.viewState(diagram('b'))).toEqual({ scroll: 1 });
    again.setProject(fake(slugs, '__proto__'));
    expect(again.get().tabs.halves[0].tabs).toEqual([HOME]);
    again.setProject(fake(slugs));
    expect(again.get().tabs).toEqual(docs.get().tabs);
  });

  it('keeps 4 KB of state per view at most', () => {
    const { docs } = setup();
    docs.setViewState(HOME, 'x'.repeat(STATE_LIMIT - 2));
    expect(docs.viewState(HOME)).toHaveLength(STATE_LIMIT - 2);
    docs.setViewState(HOME, 'ñ'.repeat(STATE_LIMIT / 2));
    expect(docs.viewState(HOME)).toBeNull();
    const cycle: unknown[] = [];
    cycle.push(cycle);
    expect(() => docs.setViewState(HOME, cycle)).not.toThrow();
  });

  it('reads any stored value without an error', () => {
    const tabs = (value: string) => load({ getItem: () => value, setItem: () => {} }, 'fake').tabs;
    const project = (p: object) => JSON.stringify({ v: 1, projects: [{ id: 'fake', ...p }] });
    for (const value of ['', 'x', 'null', '[]', '"s"', '{}', '{"v":2,"projects":[]}', '{"v":1,"projects":{}}',
      '{"v":1,"projects":[null]}', project({ halves: 'x', views: [null, [1], ['k', '{']], selection: {} }),
      project({ halves: [{ tabs: [null, 7, '#/planet/x'], current: 'constructor' }], active: 9 })]) {
      expect(tabs(value).halves[0].tabs, value).toEqual([HOME]);
    }
    // A diagram in both halves is not read back so.
    const twice = tabs(project({ halves: [{ tabs: ['#/process/a', '#/'], current: 1 }, { tabs: ['#/process/a', '#/view/raci'], current: 1 }], active: 1 }));
    expect(twice.halves.map((h) => h.tabs.map((t) => hashOf(t)))).toEqual([['#/process/a', '#/'], ['#/view/raci']]);
    expect(twice.active).toBe(1);
    expect(shown(twice, 0)).toEqual(HOME);
    const blocked: KeyValue = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    const docs = createDocs({ project: fake(slugs), win: browser().win, storage: blocked });
    expect(() => docs.open(diagram('a'))).not.toThrow();
    expect(KEY).toBe('lila.espacio.docs');
  });
});
