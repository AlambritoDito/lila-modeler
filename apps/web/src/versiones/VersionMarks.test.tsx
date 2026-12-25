// @vitest-environment jsdom
/** #1240: the marks of § 6.7 on the diagram of a comparison, drawn by the real bpmn-js viewer. */
import { createVersion, decodeLilaArchive, processesOf, versionFileReader, withProcesses, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import Canvas from 'diagram-js/lib/core/Canvas';
import Overlays from 'diagram-js/lib/features/overlays/Overlays';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import { CompareVersions, type CompareVersionsProps } from './CompareVersions';
import type { Compare } from './compareClient';
import { compareWithNames } from './compareWithNames';
import { memoryHost, type MemoryHost } from './fixture';
import type { VersionsHost } from './host';

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{ versionsHotelLila: (extra?: Readonly<Record<string, string | null>>) => Promise<Uint8Array> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
const RELEASED = 'version-4k9w2m7q1z8c';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What bpmn-js asks of SVG and jsdom lacks, as in `VersionViewer.test.tsx`.
beforeAll(() => {
  class Matrix {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    multiply(): Matrix { return this; }
    inverse(): Matrix { return this; }
    translate(): Matrix { return this; }
    scale(): Matrix { return this; }
    rotate(): Matrix { return this; }
  }
  class Transform { matrix = new Matrix(); setMatrix(m: Matrix): void { this.matrix = m; } setTranslate(): void {} setScale(): void {} setRotate(): void {} }
  const list = () => {
    const items: Transform[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transform) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transform) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => items[0] ?? null,
      createSVGTransformFromMatrix: () => new Transform(),
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matrix;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', { configurable: true, get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: list() }); } });
  proto['getBBox'] = function getBBox(this: Element) { return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 }; };
  proto['getComputedTextLength'] = function length(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matrix();
  proto['getCTM'] = () => new Matrix();
  proto['createSVGMatrix'] = () => new Matrix();
  proto['createSVGTransform'] = () => new Transform();
  proto['createSVGTransformFromMatrix'] = () => new Transform();
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
});

type Project = { document: ProjectDocument; read: ReadVersionFile };
async function opened(extra: Readonly<Record<string, string | null>> = {}): Promise<Project> {
  const { document, preserved } = decodeLilaArchive(await (await load!()).versionsHotelLila(extra));
  return { document, read: versionFileReader(preserved) };
}
let lila: Project;
beforeAll(async () => { lila = await opened(); });

/** The engine on this thread. */
const real: Compare = (document, read, before, after) => compareWithNames(document, read, before, after);

let root: Root;
let shown: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  document.body.innerHTML = '<div id="root"></div>';
  shown = document.querySelector('#root')!;
  root = createRoot(shown);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

const host = (from: Project = lila): MemoryHost => memoryHost(from.document, from.read, { onCanvas: processesOf(from.document)[0]!.slug });

/** Lets the comparison, the drawing and the painting in, until `done`. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    await act(() => new Promise((next) => setTimeout(next, 5)));
    if (done()) {
      await act(() => new Promise((next) => setTimeout(next, 20)));
      return;
    }
  }
  throw new Error(`never: ${String(done)}\n${shown.textContent}`);
}

const badges = (): HTMLButtonElement[] => [...shown.querySelectorAll<HTMLButtonElement>('button.versiones-marca')];
const marks = (): string[] => badges().map((b) => `${b.textContent} ${b.getAttribute('aria-label')}`).sort();
const badge = (id: string): HTMLButtonElement => shown.querySelector<HTMLButtonElement>(`button.versiones-marca[data-item="${id}"]`)!;
const selected = (): (string | null)[] => [...shown.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id'));
const button = (text: string | RegExp, within: ParentNode = shown): HTMLButtonElement => {
  const found = [...within.querySelectorAll('button')].find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent!)));
  if (found === undefined) throw new Error(`no button ${String(text)}`);
  return found;
};
const row = (name: string): HTMLButtonElement => {
  const found = [...shown.querySelectorAll<HTMLButtonElement>('.versiones-fila')].find((b) => b.querySelector('strong')!.textContent === name);
  if (found === undefined) throw new Error(`no row ${name}`);
  return found;
};
const press = async (element: Element): Promise<void> => { await act(async () => (element as HTMLElement).click()); await until(() => true); };
const side = (): string => shown.querySelector('[aria-pressed="true"]')!.textContent!;
const visual = (): HTMLInputElement => shown.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

const element = (props: Partial<CompareVersionsProps> & { host: VersionsHost }): React.JSX.Element =>
  <CompareVersions before={RELEASED} after={null} compare={real} {...props} />;
async function mount(props: Partial<CompareVersionsProps> = {}, ready = (): boolean => badges().length > 0): Promise<VersionsHost> {
  const made = props.host ?? host();
  await act(async () => root.render(element({ ...props, host: made })));
  await until(ready);
  return made;
}

const AFTER = ['+ Added: Hand over the key', '~ Changed: Flow_4', '~ Changed: Flow_5', '~ Changed: Take payment', '~ Changed: Verify booking'];
const BEFORE = ['~ Changed: Flow_4', '~ Changed: Flow_5', '~ Changed: Take payment', '~ Changed: Verify booking', '− Removed: Bill the stay'];
const MOVED = '↔ Moved or redrawn: End_1';

it('marks After and Before as the comparison lists them, and the visual changes only when asked', async () => {
  await mount();
  expect(side()).toBe('After');
  expect(visual().checked).toBe(false);
  expect(marks()).toEqual(AFTER);
  // A badge and an outline each.
  expect(shown.querySelectorAll('.versiones-contorno')).toHaveLength(AFTER.length);
  expect(shown.querySelector('[data-element-id="Task_Key"] > .versiones-contorno.added rect')).not.toBeNull();

  await press(button('Before'));
  await until(() => marks().includes(BEFORE[4]!));
  expect(marks()).toEqual(BEFORE);

  await press(visual());
  await until(() => marks().length === 6);
  expect(marks()).toEqual([...BEFORE.slice(0, 4), MOVED, BEFORE[4]]);
  await press(button('After'));
  await until(() => marks().includes(AFTER[0]!));
  expect(marks()).toEqual([...AFTER, MOVED]);
});

it('names the marks in Spanish', async () => {
  setLocale('es');
  await mount();
  expect(marks()).toContain('+ Agregado: Hand over the key');
  expect(marks()).toContain('~ Cambiado: Verify booking');
  await press(visual());
  await until(() => marks().length === 6);
  expect(marks()).toContain('↔ Movido o redibujado: End_1');
  await press(button('Antes'));
  await until(() => marks().some((m) => m.startsWith('−')));
  expect(marks()).toContain('− Eliminado: Bill the stay');
});

it('goes to the side of a removed element chosen in the list, and selects it', async () => {
  await mount();
  await press(row('Bill the stay'));
  await until(() => selected().includes('Call_Bill'));
  expect(side()).toBe('Before');
  // The person can still look at the other side, and choosing the row again comes back.
  await press(button('After'));
  await until(() => badge('Task_Key') !== null);
  expect(selected()).toEqual([]);
  await press(row('Bill the stay'));
  await until(() => selected().includes('Call_Bill'));
  expect(side()).toBe('Before');
});

it('opens and scrolls to the row of a mark, in a closed group too', async () => {
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent!); };
  await mount();
  await press(badge('Task_Verify'));
  expect(row('Verify booking').getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(row('Verify booking'));
  expect(scrolled).toEqual([row('Verify booking').textContent]);
  expect(selected()).toEqual(['Task_Verify']);

  await press(visual());
  await until(() => badge('End_1') !== null);
  expect(button(/^Moved/).getAttribute('aria-expanded')).toBe('false');
  await press(badge('End_1'));
  await until(() => document.activeElement === row('End_1'));
  expect(button(/^Moved/).getAttribute('aria-expanded')).toBe('true');
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

it('goes from a row to its mark and back by keyboard, with one mark in the tab order', async () => {
  await mount();
  expect(badges().filter((b) => b.tabIndex === 0)).toHaveLength(1);
  await press(row('Take payment'));
  await press(button('Go to it on the diagram'));
  await until(() => document.activeElement === badge('Task_Payment'));
  expect(badges().filter((b) => b.tabIndex === 0)).toEqual([badge('Task_Payment')]);
  act(() => { badge('Task_Payment').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  const next = document.activeElement as HTMLButtonElement;
  expect(badges()).toContain(next);
  expect(next).not.toBe(badge('Task_Payment'));
  expect(badges().filter((b) => b.tabIndex === 0)).toEqual([next]);
  await press(next);
  expect(document.activeElement!.classList).toContain('versiones-fila');
});

it('takes the marks of the other order after Swap', async () => {
  await mount();
  await press(button('Swap'));
  await until(() => badge('Call_Bill') !== null);
  // The released version is now After: what was removed reads as added.
  expect(marks()).toContain('+ Added: Bill the stay');
  expect(marks()).not.toContain(AFTER[0]);
});

it('draws the version whose id is constructor', async () => {
  await mount({ before: 'constructor' });
  await press(button('Before'));
  await until(() => shown.querySelector('[data-element-id="Call_Bill"]') !== null && badge('Call_Bill') !== null);
  expect(marks()).toContain('− Removed: Bill the stay');
});

it('draws only the side that can be read, without marks', async () => {
  const missing = await opened({ [`records/process-version/${RELEASED}/model.bpmn`]: null });
  await mount({ host: host(missing) }, () => shown.querySelector('.djs-container [data-element-id]') !== null);
  expect(badges()).toEqual([]);
  expect(shown.querySelector('.versiones-contorno')).toBeNull();
  expect(button('Before').disabled).toBe(true);
  expect(side()).toBe('After');
  expect(visual()).toBeNull();
  expect([...shown.querySelectorAll('[role="alert"]')].map((e) => e.textContent)).toEqual(['Before (1.0): the content of this version is not in this copy.']);
});

/**
 * Two sides of a diagram with a pool, a lane, ids that are not XML names, a collapsed sub-process, an
 * element drawn only *after*, a data object and, *after*, a message: the last two have no shape.
 */
function made(after: boolean): string {
  const shape = (id: string, x: number, more = ''): string =>
    `<bpmndi:BPMNShape id="S_${x}_${id.length}" bpmnElement="${id}" ${more}><dc:Bounds x="${x}" y="100" width="100" height="80"/></bpmndi:BPMNShape>`;
  const s = after ? ' x' : '';
  return `<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="d" targetNamespace="x">
  ${after ? '<bpmn:message id="Msg" name="A new message"/>' : ''}
  <bpmn:collaboration id="C"><bpmn:participant id="Hotel" name="Hotel${s}" processRef="P"/></bpmn:collaboration>
  <bpmn:process id="P"><bpmn:laneSet id="LS"><bpmn:lane id="Desk" name="Desk${s}"><bpmn:flowNodeRef>1 S</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
    <bpmn:task id="1 S" name="Arrive${s}"/>
    <bpmn:subProcess id="Sub" name="Inside"><bpmn:task id="Deep" name="Deep${s}"/></bpmn:subProcess>
    <bpmn:task id="Late" name="Late${s}"/><bpmn:dataObject id="Data" name="Data${s}"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="D1"><bpmndi:BPMNPlane id="Pl" bpmnElement="C">${shape('Hotel', 0, 'isHorizontal="true"')}${shape('Desk', 30, 'isHorizontal="true"')}${shape('1 S', 100)}${shape('Sub', 300)}${after ? shape('Late', 500) : ''}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="D2"><bpmndi:BPMNPlane id="Pl2" bpmnElement="Sub">${shape('Deep', 200)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;
}
/** A version of the diagram `before`, and the draft with `after`. */
async function twoSides(before: string, after: string): Promise<{ from: Project; version: string }> {
  const [first, ...rest] = processesOf(lila.document);
  const side = (xml: string): ProjectDocument => withProcesses(lila.document, [
    { ...first!, model: { ...first!.model, xml }, scenarios: {}, scenarioRevisions: {}, runs: [] }, ...rest,
  ]);
  const version = await createVersion({ ...side(before), versions: [], versionContents: {} }, lila.read, first!.id!, { name: 'Base', createdAt: '2026-01-01T00:00:00.000Z' });
  return { from: { read: lila.read, document: { ...side(after), versions: version.document.versions!, versionContents: version.document.versionContents! } }, version: version.id };
}
const hard = (): Promise<{ from: Project; version: string }> => twoSides(made(false), made(true));
const offDiagram = (): string[] => [...shown.querySelectorAll('.versiones-fuera')].map((p) => p.parentElement!.querySelector('strong')!.textContent!);

it('says what is not on the diagram, and only for what has no shape', async () => {
  const { from, version } = await hard();
  await mount({ host: host(from), before: version });
  expect(offDiagram()).toEqual(['A new message', 'Data x']);
  expect(row('A new message').getAttribute('aria-describedby')).toBe(row('A new message').parentElement!.querySelector('.versiones-fuera')!.id);
  act(() => setLocale('es'));
  await act(async () => root.render(element({ host: host(from), before: version })));
  await until(() => shown.textContent!.includes('no está en el diagrama'));
});

it('marks a pool, a lane and a renamed id, goes into a sub-process, and to the side that draws an element', async () => {
  const { from, version } = await hard();
  await mount({ host: host(from), before: version });
  // Nothing on the collapsed sub-process: the change is of what is inside.
  expect(badges().map((b) => b.dataset['item']).sort()).toEqual(['1 S', 'Deep', 'Desk', 'Hotel', 'Late']);
  await press(row('Arrive x'));
  await until(() => selected().length === 1);
  await press(row('Deep x'));
  await until(() => selected().includes('Deep'));
  expect(button('Leave Inside')).toBeDefined();
  expect(badges().filter((b) => b.tabIndex === 0)).toEqual([badge('Deep')]);

  await press(button('Before'));
  await until(() => badge('Late') === null && badges().length > 0);
  await press(row('Late x'));
  await until(() => selected().includes('Late'));
  expect(side()).toBe('After');
});

it('draws the marks again with the theme and repaints them when the project changes, the focus kept', async () => {
  const made = host();
  let theme = 'lila-light';
  const with_ = (): VersionsHost => ({ current: made.current, read: made.read, change: made.change, today: made.today, showIds: false, theme, revision: made.revision });
  await mount({ host: with_() });
  act(() => badge('Task_Key').focus());
  theme = 'lila-dark';
  const old = badge('Task_Key');
  await act(async () => root.render(element({ host: with_() })));
  await until(() => badge('Task_Key') !== null && badge('Task_Key') !== old && document.activeElement === badge('Task_Key'));
  expect(marks()).toEqual(AFTER);

  await made.change(async (project) => {
    const [first, ...rest] = processesOf(project);
    const xml = first!.model.xml.replace('name="Greet guest"', 'name="Greet"');
    return { document: withProcesses(project, [{ ...first!, model: { ...first!.model, xml } }, ...rest]) };
  });
  await act(async () => root.render(element({ host: with_() })));
  await until(() => marks().includes('~ Changed: Greet') && document.activeElement === badge('Task_Key'));
  expect(shown.querySelectorAll('.djs-container')).toHaveLength(1);
});

it('edits nothing and leaves no viewer behind, ten times over', async () => {
  const made = host();
  const before = made.document;
  for (let i = 0; i < 10; i++) {
    await mount({ host: made });
    expect(document.querySelectorAll('.djs-container')).toHaveLength(1);
    act(() => root.unmount());
    expect(document.querySelectorAll('.djs-container')).toHaveLength(0);
    root = createRoot(shown);
  }
  expect(made.changes).toBe(0);
  expect(made.document).toBe(before);
});

it('can have its diagram replaced', async () => {
  await mount({ diagram: ({ selected: id }) => <p id="other">{id ?? 'none'}</p> }, () => shown.querySelector('#other') !== null);
  expect(shown.querySelector('.djs-container')).toBeNull();
});

it('outlines in a colour with 3:1 against the canvas and the shapes in every theme, each change with its own dashes', () => {
  const css = readFileSync(`${import.meta.dirname}/versiones.css`, 'utf8');
  const themes = Object.values(import.meta.glob<{ tokens: Record<string, string> }>('../theme/themes/*.json', { eager: true, import: 'default' }));
  expect(themes.length).toBeGreaterThanOrEqual(7);
  const luminance = (hex: string): number => [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const contrast = (a: string, b: string): number => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light! + 0.05) / (dark! + 0.05);
  };
  for (const { tokens } of themes) {
    for (const under of ['canvas.bg', 'diagram.fill']) expect(contrast(tokens['diagram.stroke']!, tokens[under]!)).toBeGreaterThanOrEqual(3);
  }
  expect(css).toContain('.versiones-contorno rect { fill: none; stroke: var(--diagram-stroke);');
  const dashes = ['removed', 'changed', 'visual'].map((change) => new RegExp(`\\.versiones-contorno\\.${change} rect[^}]*stroke-dasharray: ([^;]+);`).exec(css)?.[1]);
  expect(new Set(dashes).size).toBe(3);
  expect(dashes).not.toContain(undefined);
});

/** A click as diagram-js hears it, on the drawing of the element itself. */
async function click(id: string): Promise<void> {
  const hit = shown.querySelector(`.djs-element[data-element-id="${id}"] .djs-hit`)!;
  await act(async () => { hit.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await until(() => true);
}
const current = (): (string | undefined)[] => [...shown.querySelectorAll('.versiones-fila[aria-current="true"] strong')].map((e) => e.textContent!);

it('makes the row of a marked shape or connection the current one on a click, the focus left alone', async () => {
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent!); };
  await mount();
  const before = document.activeElement;
  await click('Task_Verify');
  expect(current()).toEqual(['Verify booking']);
  expect(row('Verify booking').getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(before);
  await click('Flow_4');
  expect(current()).toEqual(['Flow_4']);
  expect(scrolled).toEqual([row('Verify booking').textContent, row('Flow_4').textContent]);
  // What is not marked leaves the list as it is.
  await click('Task_Greet');
  expect(current()).toEqual(['Flow_4']);
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

/** A canvas that takes space, which jsdom gives none; the boxes it is then asked to show. */
function boxes(): { x: number; y: number; width: number; height: number }[] {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const asked: { x: number; y: number; width: number; height: number }[] = [];
  const original = Canvas.prototype.viewbox;
  vi.spyOn(Canvas.prototype, 'viewbox').mockImplementation(function (this: Canvas, box?: Parameters<Canvas['viewbox']>[0]) {
    if (box !== undefined) asked.push(box);
    return original.call(this, box as never);
  });
  return asked;
}

it('centres the element of a chosen row', async () => {
  // Before the canvas reads its size, which it keeps.
  const asked = boxes();
  await mount();
  asked.length = 0;
  await press(row('Take payment'));
  await until(() => asked.length > 0);
  const transform = shown.querySelector('[data-element-id="Task_Payment"]')!;
  const registry = vi.mocked(Canvas.prototype.viewbox).mock.contexts.at(-1) as unknown as { _elementRegistry: { get: (id: string) => { x: number; y: number; width: number; height: number } } };
  const shape = registry._elementRegistry.get(transform.getAttribute('data-element-id')!);
  const box = asked.at(-1)!;
  expect(box.x + box.width / 2).toBeCloseTo(shape.x + shape.width / 2);
  expect(box.y + box.height / 2).toBeCloseTo(shape.y + shape.height / 2);
});

it('leaves a margin when it fits', async () => {
  const asked = boxes();
  await mount();
  const zoom = vi.spyOn(Canvas.prototype, 'zoom');
  asked.length = 0;
  await press(button('Fit'));
  expect(zoom).toHaveBeenCalledWith('fit-viewport', 'auto');
  // 3% more on each side than the box that was fitted, read just before.
  const { calls, results } = vi.mocked(Canvas.prototype.viewbox).mock;
  const widened = calls.map((call) => call[0]).lastIndexOf(asked.at(-1) as never);
  expect(asked.at(-1)!.width).toBeCloseTo((results[widened - 1]!.value as { width: number }).width * 1.06);
});

it('keeps each badge 24 pixels at least at any zoom', async () => {
  const add = vi.spyOn(Overlays.prototype, 'add');
  await mount();
  const ours = add.mock.calls.filter((call) => (call[1] as unknown) === 'lila-version');
  expect(ours).toHaveLength(AFTER.length);
  for (const call of ours) expect((call[2] as { scale: { min: number } }).scale.min).toBe(1);
  const css = readFileSync(`${import.meta.dirname}/versiones.css`, 'utf8');
  expect(/\.versiones-marca \{[^}]*height: 24px;[^}]*width: 24px;/.test(css)).toBe(true);
});

it('reaches the line of a selected connection with the outline of the selection', () => {
  const css = readFileSync(`${import.meta.dirname}/versiones.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = /(?:^|\})\s*([^{}]*\.djs-element\.selected[^{}]*)\{[^}]*stroke-dasharray/.exec(css)![1]!;
  document.body.innerHTML = '<div class="versiones-lienzo-caja"><svg><g class="djs-element djs-connection selected"><g class="djs-visual"><defs></defs><path></path></g></g></svg></div>';
  expect(document.querySelector('path')!.matches(rule.trim())).toBe(true);
});

it('opens the group and the rows as far as a mark past the first hundred', async () => {
  const xml = (suffix: string): string => {
    const all = [...Array(150).keys()];
    return `<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="d" targetNamespace="x"><bpmn:process id="P">${
      all.map((i) => `<bpmn:task id="T${i}" name="Task ${i}${suffix}"/>`).join('')
    }</bpmn:process><bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Pl" bpmnElement="P">${
      all.map((i) => `<bpmndi:BPMNShape id="S${i}" bpmnElement="T${i}"><dc:Bounds x="${i * 120}" y="0" width="100" height="80"/></bpmndi:BPMNShape>`).join('')
    }</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;
  };
  const { from, version } = await twoSides(xml(''), xml(' x'));
  await mount({ host: host(from), before: version });
  await until(() => badges().length === 150);
  expect(shown.querySelectorAll('.versiones-fila')).toHaveLength(100);
  await press(badge('T140'));
  await until(() => document.activeElement === row('Task 140 x'));
});

it('says not on the diagram of what bpmn-js leaves out in spite of its DI', async () => {
  const xml = (suffix: string): string => made(true)
    .replace('<bpmn:dataObject id="Data" name="Data x"/>', `<bpmn:dataObject id="Data" name="Data${suffix}"/><bpmn:sequenceFlow id="Half" name="Half${suffix}" sourceRef="Late" targetRef="Nowhere"/><bpmn:task id="Nowhere"/>`)
    .replace('</bpmndi:BPMNPlane>', '<bpmndi:BPMNShape id="Sd" bpmnElement="Data"><dc:Bounds x="700" y="100" width="36" height="50"/></bpmndi:BPMNShape><bpmndi:BPMNEdge id="Eh" bpmnElement="Half"/></bpmndi:BPMNPlane>');
  const { from, version } = await twoSides(xml(' a'), xml(' b'));
  await mount({ host: host(from), before: version }, () => offDiagram().length > 0 && shown.querySelector('.djs-container [data-element-id]') !== null);
  expect(offDiagram()).toEqual(['Data b', 'Half b']);
});

it('takes the word of the viewer for a side it has drawn', async () => {
  const { from, version } = await hard();
  const claims: Compare = async (...asked) => {
    const answer = await real(...asked);
    const all = new Set([...answer.names!.after.drawn, 'Data']);
    return { ...answer, names: { before: { ...answer.names!.before, drawn: all }, after: { ...answer.names!.after, drawn: all } } };
  };
  await mount({ host: host(from), before: version, compare: claims });
  // Not drawn *after*, and *before* has not been asked yet.
  expect(offDiagram()).toEqual(['A new message']);
  await press(button('Before'));
  await until(() => offDiagram().includes('Data x'));
});

it('keeps the level, the selection and the focus inside a sub-process when the project changes', async () => {
  const { from, version } = await hard();
  const made_ = host(from);
  const with_ = (): VersionsHost => ({ ...made_, revision: made_.document });
  await mount({ host: with_(), before: version });
  await press(row('Deep x'));
  await until(() => selected().includes('Deep'));
  act(() => badge('Deep').focus());
  await made_.change(async (project) => {
    const [first, ...rest] = processesOf(project);
    const xml = first!.model.xml.replace('name="Arrive x"', 'name="Arrive y"');
    return { document: withProcesses(project, [{ ...first!, model: { ...first!.model, xml } }, ...rest]) };
  });
  const old = badge('Deep');
  await act(async () => root.render(element({ host: with_(), before: version })));
  await until(() => badge('Deep') !== null && badge('Deep') !== old && selected().length > 0 && document.activeElement === badge('Deep'));
  expect(button('Leave Inside')).toBeDefined();
  expect(selected()).toEqual(['Deep']);

  // And with the switch: the same level.
  await press(button('Before'));
  await until(() => badge('Deep') !== null && badge('Late') === null);
  expect(button('Leave Inside')).toBeDefined();
});

it('shows only what can work on a side that cannot be drawn, and why', async () => {
  // An id bpmn-js cannot draw, only *after*.
  const { from, version } = await twoSides(made(false), made(true).replace('<bpmn:dataObject ', '<bpmn:task id="constructor" name="Odd"/><bpmn:dataObject '));
  await mount({ host: host(from), before: version }, () => shown.querySelector('.versiones-fallo') !== null);
  expect(shown.querySelector('.versiones-fallo')!.textContent).toContain('constructor');
  expect(shown.querySelector('.versiones-diagrama-leyenda')).toBeNull();
  expect(visual()).toBeNull();
  expect(shown.querySelector('.versiones-diagrama')!.classList).toContain('sin-dibujo');
  // Nor after a change of the project that leaves the diagram as it was.
  const renamed = { ...from, document: { ...from.document } };
  await act(async () => root.render(element({ host: host(renamed), before: version })));
  await until(() => shown.querySelector('.versiones-diagrama.sin-dibujo') !== null && shown.querySelector('[aria-busy="true"]') === null);
  await act(() => new Promise<void>((done) => { setTimeout(done, 200); }));
  expect(shown.querySelector('.versiones-diagrama')!.classList).toContain('sin-dibujo');
  expect(shown.querySelector('.versiones-diagrama-leyenda')).toBeNull();
  // Only *after* has it: nothing to go to.
  await press(row('A new message'));
  await press(row('Late x'));
  expect(shown.querySelector('.versiones-ir')).toBeNull();
  // The other side shows this one: the choice goes there.
  await press(row('Deep x'));
  await until(() => badge('Deep') !== null);
  expect(side()).toBe('Before');
  expect(shown.querySelector('.versiones-diagrama-leyenda')).not.toBeNull();
  expect(shown.querySelector('.versiones-ir')).not.toBeNull();
});

it('keeps what was selected by hand when the diagram is drawn again', async () => {
  const made_ = host();
  const themed = (theme: string): VersionsHost => ({ ...made_, theme, revision: made_.revision });
  await mount({ host: themed('lila-light') });
  await click('Task_Greet');
  expect(selected()).toEqual(['Task_Greet']);
  const old = badge('Task_Key');
  await act(async () => root.render(element({ host: themed('lila-dark') })));
  await until(() => badge('Task_Key') !== null && badge('Task_Key') !== old && selected().length > 0);
  expect(selected()).toEqual(['Task_Greet']);
});
