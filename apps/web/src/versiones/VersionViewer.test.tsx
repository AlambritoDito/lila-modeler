// @vitest-environment jsdom
/** #1236: a saved version opened read-only, over the versions Hotel of the engine (#1222), drawn by the real bpmn-js viewer. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { processesOf, withProcesses, type ProjectDocument, type ReadVersionFile, type VersionCard } from '@lila-modeler/engine/project';
import { setLocale } from '../i18n';
import { es } from '../strings.es';
import { memoryHost, type MemoryHost } from './fixture';
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import Canvas from 'diagram-js/lib/core/Canvas';
import { VersionCanvas, type CanvasReady } from './VersionCanvas';
import { VersionViewer, VersionWindow, type VersionExport, type VersionViewerProps } from './VersionViewer';

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<VersionsHotel> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
interface VersionsHotel {
  readonly document: ProjectDocument;
  readonly cards: readonly VersionCard[];
  readonly files: Readonly<Record<string, string>>;
}
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';
const BILLING_2026 = 'version-9p3x5t1r7b2d';
const PROPERTY_SYSTEM = 'system-h0pms00000a1';
const frozenEntry = (id: string, name: string): string => `records/process-version/${id}/${name}`;

vi.mock('../exportarDiagrama', async (original) => ({
  ...(await original<typeof import('../exportarDiagrama')>()),
  // jsdom rasterises nothing.
  aPng: vi.fn(async () => new Blob([new Uint8Array([137, 80, 78, 71])])),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What bpmn-js asks of SVG and jsdom lacks, as in `Modeler.abrir.test.tsx`.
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

let hotel: VersionsHotel;
beforeAll(async () => { hotel = await (await load!()).versionsHotel(); });

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); setLocale('en'); });

const project = (): ProjectDocument => ({ ...hotel.document, versions: hotel.cards });
const reader = (changes: Readonly<Record<string, string | null>> = {}): ReadVersionFile => async (version, name) => {
  const entry = frozenEntry(version, name);
  const text = Object.hasOwn(changes, entry) ? changes[entry] : hotel.files[entry];
  return text === null || text === undefined ? null : new TextEncoder().encode(text);
};
const host = (options: { read?: ReadVersionFile; document?: ProjectDocument; showIds?: boolean } = {}): MemoryHost =>
  memoryHost(options.document ?? project(), options.read ?? reader(), { onCanvas: processesOf(hotel.document)[0]!.slug, showIds: options.showIds ?? false });

/** Waits for `check`, letting React draw what came in between. */
const until = (check: () => void): Promise<void> => vi.waitFor(async () => {
  await act(async () => new Promise<void>((r) => { setTimeout(r, 0); }));
  check();
}, { timeout: 4000 });

const view = (): HTMLElement => container.querySelector<HTMLElement>('.versiones-visor')!;
const button = (label: string): HTMLButtonElement => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
const shapes = (): string[] => [...view().querySelectorAll('.djs-element')].map((e) => e.getAttribute('data-element-id')!);
const drawnText = (): string => view().querySelector('.versiones-lienzo-caja .viewport')!.textContent!;
const notices = (): string[] => [...view().querySelectorAll('.versiones-visor-avisos li')].map((li) => li.textContent!);
const ready = (): Promise<void> => until((() => {
  expect(button(view().querySelector('[aria-disabled]')!.textContent!).getAttribute('aria-disabled')).toBe('false');
  expect(view().querySelector('.versiones-visor-propiedades option:nth-child(2)')).not.toBeNull();
}));

async function open(h: MemoryHost, version = RELEASED, props: Partial<VersionViewerProps> = {}) {
  const onExport = vi.fn<(file: VersionExport) => Promise<void> | void>();
  const draw = (): Promise<void> => act(async () => root.render(<VersionViewer host={h} version={version} onExport={onExport} {...props} />));
  await draw();
  await until((() => expect(view().textContent).not.toContain('Reading the version')));
  return { onExport, draw };
}

async function choose(id: string): Promise<void> {
  const select = view().querySelector('select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, id);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const facts = (): Record<string, string> => Object.fromEntries([...view().querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')!.textContent!, d.querySelector('dd')!.textContent!]));

describe('the frozen diagram', () => {
  it('draws the version, not the draft, and leaves the project alone', async () => {
    const h = host();
    const before = h.document;
    await open(h);
    await ready();
    expect(drawnText()).toContain('Bill the stay');
    expect(drawnText()).not.toContain('Hand over the key');
    expect(view().querySelector('.bjs-powered-by')).not.toBeNull();
    await choose('Task_Verify');
    expect([h.changes, h.document === before]).toEqual([0, true]);
  });

  it('edits nothing: no palette or pads, and keys, double click and a dropped file change nothing', async () => {
    const h = host();
    await open(h);
    await ready();
    const all = shapes();
    await choose('Task_Verify');
    const svg = view().querySelector('svg[tabindex]')!;
    for (const key of ['Delete', 'Backspace', 'v', 'z', 'e']) svg.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
    view().querySelector('[data-element-id="Task_Verify"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const outside = vi.fn();
    window.addEventListener('drop', outside);
    const drop = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { files: [] } });
    svg.dispatchEvent(drop);
    window.removeEventListener('drop', outside);
    expect([drop.defaultPrevented, outside.mock.calls.length]).toEqual([true, 0]);
    expect(document.querySelector('.djs-palette, .djs-context-pad, .djs-resizer, .djs-direct-editing-parent')).toBeNull();
    expect(shapes()).toEqual(all);
    expect(h.changes).toBe(0);
  });

  it('says why a model cannot be drawn instead of showing a blank canvas, and still exports its BPMN', async () => {
    const { onExport } = await open(host({ read: reader({ [frozenEntry(RELEASED, 'model.bpmn')]: '<nothing' }) }));
    await until((() => expect(view().querySelector('[role="alert"]')?.textContent).toContain('This diagram cannot be drawn.')));
    expect(button('Export diagram (SVG)').getAttribute('aria-disabled')).toBe('true');
    await act(async () => button('Export BPMN').click());
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('draws again with the theme, keeping the selection and the focus', async () => {
    const h = host();
    let theme = 'lila-light';
    Object.defineProperty(h, 'theme', { get: () => theme });
    const { draw } = await open(h);
    await ready();
    await choose('Task_Verify');
    view().querySelector<SVGElement>('svg[tabindex]')!.focus();
    const old = view().querySelector('.djs-container');
    theme = 'akira';
    await draw();
    await ready();
    await until((() => expect(view().querySelector('.djs-element.selected')?.getAttribute('data-element-id')).toBe('Task_Verify')));
    expect(view().querySelectorAll('.djs-container')).toHaveLength(1);
    expect(view().querySelector('.djs-container')).not.toBe(old);
    expect(view().querySelector('select')!.value).toBe('Task_Verify');
    expect(view().querySelector('.djs-container')!.contains(document.activeElement)).toBe(true);
  });

  it('leaves no viewer behind', async () => {
    for (let i = 0; i < 10; i += 1) {
      await open(host());
      await ready();
      expect(document.querySelectorAll('.djs-container')).toHaveLength(1);
      act(() => root.unmount());
      expect(document.querySelectorAll('.djs-container')).toHaveLength(0);
      root = createRoot(container);
    }
  });
});

describe('header and notices', () => {
  it('shows the name, the state, the dates and the engine\'s texts', async () => {
    await open(host());
    expect(view().querySelector('h3')!.textContent).toBe('1.0');
    expect(view().querySelector('.versiones-visor-estado')!.textContent).toBe('Released');
    expect(notices()).toEqual(expect.arrayContaining([
      'Released on 2026-12-04.', 'Valid until 2027-12-31.', "The names of roles, systems and documents are today's.",
      'The state is a label that anyone with this file can change. It does not prove an approval.',
    ]));
  });

  it('says that a version expired, not by colour alone', async () => {
    await open(host(), BILLING_2026);
    expect(notices()).toContain('Expired: it was valid until 2026-12-31.');
    expect(view().querySelector('.vencida')!.textContent).toBe('! Expired');
  });

  it('opens a changed version with its notice', async () => {
    const model = frozenEntry(RELEASED, 'model.bpmn');
    await open(host({ read: reader({ [model]: hotel.files[model]!.replace('Greet guest', 'Greet Guest') }) }));
    await ready();
    expect(notices()).toContain('The content changed after the version was created.');
    expect(drawnText()).toContain('Greet Guest');
  });

  it('with the model gone shows only that, with nothing to export', async () => {
    await open(host({ read: reader({ [frozenEntry(RELEASED, 'model.bpmn')]: null }) }));
    expect([...view().querySelectorAll('[role="alert"]')].map((p) => p.textContent)).toEqual(['The content of this version is not in this copy.']);
    expect(view().querySelector('button, .versiones-lienzo, .versiones-visor-avisos')).toBeNull();
    expect(view().querySelector('h3')!.textContent).toBe('1.0');
  });

  it('says that there is no such version', async () => {
    await open(host(), 'version-000000000000');
    expect(view().querySelector('[role="alert"]')!.textContent).toBe('there is no version version-000000000000.');
  });
});

describe('what a version resolves', () => {
  it('names the roles of today, and the process of today that a call names', async () => {
    const h = host();
    const { draw } = await open(h);
    await ready();
    await choose('Task_Verify');
    expect(facts()['Responsible (R)']).toBe('Receptionist');
    const all = processesOf(h.document);
    h.document = {
      ...withProcesses(h.document, all.map((p) => (p.name === 'Billing' ? { ...p, name: 'Invoicing' } : p)), { repository: true }),
      catalog: h.document.catalog!.map((o) => (o.name === 'Receptionist' ? { ...o, name: 'Front desk' } : o)),
    };
    await draw();
    await until((() => expect(facts()['Responsible (R)']).toBe('Front desk')));
    await choose('Call_Bill');
    expect(facts()['Called process']).toBe('Invoicing');
  });

  it.each([false, true])('shows a deleted system as unresolved, with its id only under Advanced (%s)', async (showIds) => {
    const document = { ...project(), catalog: project().catalog!.filter((o) => o.id !== PROPERTY_SYSTEM) };
    await open(host({ document, showIds }), ARCHIVED);
    await ready();
    await choose('Task_Verify');
    expect(facts()['System']).toBe(showIds ? `Unresolved${PROPERTY_SYSTEM}` : 'Unresolved');
    expect(view().textContent!.includes('Task_Verify')).toBe(showIds);
    expect(view().textContent!.includes(PROPERTY_SYSTEM)).toBe(showIds);
  });

  it('lists its scenarios, what each extends, and one that is not JSON', async () => {
    const rows = (): string[] => [...view().querySelectorAll('.versiones-visor-escenarios li')].map((li) => li.textContent!);
    await open(host());
    expect(rows()).toEqual(['AS-IS', 'TO-BEExtends AS-IS']);
    act(() => root.unmount());
    root = createRoot(container);
    await open(host({ read: reader({ [frozenEntry(RELEASED, 'as-is.scenario.json')]: '{ broken' }) }));
    expect(rows()[0]).toBe('as-isCould not be read.');
    expect(rows()).toHaveLength(2);
  });
});

describe('exports', () => {
  it('gives the BPMN byte for byte and the SVG with the shapes of the version', async () => {
    const h = host();
    const { onExport } = await open(h);
    await ready();
    await act(async () => button('Export BPMN').click());
    await act(async () => button('Export diagram (SVG)').click());
    await until((() => expect(onExport).toHaveBeenCalledTimes(2)));
    const [bpmn, svg] = onExport.mock.calls.map(([file]) => file);
    expect([bpmn!.name, bpmn!.type]).toEqual(['Check-in 1.0', 'bpmn']);
    expect(new TextDecoder().decode(bpmn!.data as Uint8Array)).toBe(hotel.files[frozenEntry(RELEASED, 'model.bpmn')]);
    expect(svg!.data as string).toContain('data-element-id="Call_Bill"');
    expect(svg!.data as string).not.toContain('Task_Key');
    expect(h.changes).toBe(0);
  });

  it('gives the document in Word and HTML', async () => {
    const { onExport } = await open(host());
    await ready();
    for (const label of ['Export document (HTML)', 'Export document (Word)']) {
      await act(async () => button(label).click());
      await until((() => expect(button(label).getAttribute('aria-disabled')).toBe('false')));
    }
    const [html, docx] = onExport.mock.calls.map(([file]) => file);
    expect(html!.data as string).toContain('Saved version &quot;1.0&quot;.');
    expect((docx!.data as Uint8Array).subarray(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });

  it('exports once while it is at it, says why saving failed and drops what comes after closing', async () => {
    const { onExport } = await open(host());
    await ready();
    onExport.mockRejectedValueOnce(new Error('The disk is full.'));
    await act(async () => { button('Export BPMN').click(); button('Export BPMN').click(); });
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(view().querySelector('[role="alert"]')!.textContent).toBe('It could not be exported. The disk is full.');
    await act(async () => { button('Export BPMN').click(); root.unmount(); });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(onExport).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });
});

/** A collapsed sub-process without a name, with one task inside. */
const shape = (id: string, x: number, more = ''): string =>
  `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"${more}><dc:Bounds x="${x}" y="100" width="100" height="80"/></bpmndi:BPMNShape>`;
const WITH_SUB = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D">
<bpmn:process id="Proc"><bpmn:task id="Outer" name="Outer"/><bpmn:subProcess id="Sub_raw"><bpmn:task id="Inner" name="Inner"/></bpmn:subProcess></bpmn:process>
<bpmndi:BPMNDiagram id="d1"><bpmndi:BPMNPlane id="p1" bpmnElement="Proc">${shape('Outer', 100)}${shape('Sub_raw', 300, ' isExpanded="false"')}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
<bpmndi:BPMNDiagram id="d2"><bpmndi:BPMNPlane id="p2" bpmnElement="Sub_raw">${shape('Inner', 700)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;

describe('inside a sub-process', () => {
  const sub = (): MemoryHost => host({ read: reader({ [frozenEntry(RELEASED, 'model.bpmn')]: WITH_SUB }) });
  const up = (): HTMLButtonElement | undefined => button('Leave sub-process');
  const svg = (): SVGElement => view().querySelector<SVGElement>('svg[tabindex]')!;
  const drill = (): HTMLButtonElement => view().querySelector<HTMLButtonElement>('.bjs-drilldown')!;
  const selected = (): string | null | undefined => view().querySelector('.djs-element.selected')?.getAttribute('data-element-id');

  it('goes in and out with buttons that keep the focus on the diagram and write no id', async () => {
    await open(sub());
    await ready();
    expect(up()).toBeUndefined();
    expect([drill().title, drill().getAttribute('aria-label')]).toEqual(['Open sub-process', 'Open sub-process']);
    drill().focus();
    await act(async () => drill().click());
    expect(up()).toBeDefined();
    expect(document.activeElement).toBe(svg());
    up()!.focus();
    await act(async () => up()!.click());
    expect(up()).toBeUndefined();
    expect(document.activeElement).toBe(svg());
  });

  it('goes up level by level, each one whole the first time, also from a transaction chosen in the list', async () => {
    const nested = WITH_SUB
      .replace('<bpmn:task id="Inner" name="Inner"/>', '<bpmn:transaction id="Pay" name="Payment"><bpmn:task id="Deep" name="Deep"/></bpmn:transaction>')
      .replace(shape('Inner', 700), shape('Pay', 700, ' isExpanded="false"'))
      .replace('</bpmn:definitions>', `<bpmndi:BPMNDiagram id="d3"><bpmndi:BPMNPlane id="p3" bpmnElement="Pay">${shape('Deep', 900)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`);
    await open(host({ read: reader({ [frozenEntry(RELEASED, 'model.bpmn')]: nested }) }));
    await ready();
    const fit = vi.spyOn(Canvas.prototype, 'zoom');
    const fits = (): number => fit.mock.calls.filter(([to]) => to === 'fit-viewport').length;
    await choose('Deep');
    expect(fits()).toBe(1);
    await act(async () => button('Leave Payment').click());
    expect(fits()).toBe(2);
    await act(async () => up()!.click());
    expect(up()).toBeUndefined();
    // Seen before: as it was left.
    expect(fits()).toBe(2);
    fit.mockRestore();
  });

  it('stays inside, with the selection, when the theme draws it again', async () => {
    const h = sub();
    let theme = 'lila-light';
    Object.defineProperty(h, 'theme', { get: () => theme });
    const { draw } = await open(h);
    await ready();
    await choose('Inner');
    const old = view().querySelector('.djs-container');
    theme = 'akira';
    await draw();
    await until(() => expect(view().querySelector('.djs-container')).not.toBe(old));
    await ready();
    await until(() => expect(selected()).toBe('Inner'));
    expect(up()).toBeDefined();
    expect(view().querySelector('select')!.value).toBe('Inner');
  });

  it.each(['it works', 'the drawing fails'])('exports the whole diagram and stays where it was (%s)', async (how) => {
    const { onExport } = await open(sub());
    await ready();
    await choose('Inner');
    if (how !== 'it works') vi.spyOn(NavigatedViewer.prototype, 'saveSVG').mockImplementationOnce(() => { throw new Error('no drawing'); });
    await act(async () => button('Export diagram (SVG)').click());
    await until(() => expect(button('Export diagram (SVG)').getAttribute('aria-disabled')).toBe('false'));
    if (how === 'it works') {
      const data = onExport.mock.calls[0]![0].data as string;
      expect(data).toContain('data-element-id="Outer"');
      expect(data).not.toContain('data-element-id="Inner"');
    } else expect(view().textContent).toContain('no drawing');
    expect(up()).toBeDefined();
    expect(selected()).toBe('Inner');
    expect(view().querySelector('select')!.value).toBe('Inner');
    expect(facts()['Type']).toBe('Task');
  });
});

it('the canvas has its parent drop a viewer before destroying it', async () => {
  const seen: string[] = [];
  const onReady = (made: CanvasReady | null): (() => void) => {
    seen.push('ready');
    const box = (made!.viewer.get('canvas') as { getContainer: () => HTMLElement }).getContainer();
    return () => seen.push(box.isConnected ? 'released, still there' : 'released too late');
  };
  const draw = (theme: string): Promise<void> => act(async () => root.render(<VersionCanvas xml={WITH_SUB} theme={theme} label="Diagram" onReady={onReady} />));
  await draw('lila-light');
  await until(() => expect(seen).toEqual(['ready']));
  await draw('akira');
  await until(() => expect(seen).toEqual(['ready', 'released, still there', 'ready']));
});

it('gives the BPMN as it is held, with its byte order mark and CR LF', async () => {
  const model = frozenEntry(RELEASED, 'model.bpmn');
  const held = `\uFEFF${hotel.files[model]!.replaceAll('\n', '\r\n')}`;
  const { onExport } = await open(host({ read: reader({ [model]: held }) }));
  await ready();
  await act(async () => button('Export BPMN').click());
  await until(() => expect(onExport).toHaveBeenCalledTimes(1));
  expect([...(onExport.mock.calls[0]![0].data as Uint8Array)]).toEqual([...new TextEncoder().encode(held)]);
});

it('opens in a window that Escape closes, going back to the row, in Spanish too', async () => {
  setLocale('es');
  const row = document.createElement('button');
  document.body.prepend(row);
  row.focus();
  const onClose = vi.fn();
  await act(async () => root.render(<VersionWindow host={host()} version={RELEASED} onExport={() => {}} onClose={onClose} />));
  expect(document.activeElement?.textContent).toBe(es.versiones.visor.title);
  await until((() => expect(container.textContent).not.toContain(es.versiones.visor.reading)));
  expect(container.textContent).toContain('Liberada el 2026-12-04.');
  await act(async () => { container.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(row);
});

describe('recovering (#1237)', () => {
  it('offers Recover only with its callback, and gives it the id', async () => {
    await open(host(), ARCHIVED);
    expect(button('Recover')).toBeUndefined();
    const onRecover = vi.fn();
    await open(host(), ARCHIVED, { onRecover });
    await act(async () => { button('Recover').click(); });
    expect(onRecover).toHaveBeenCalledWith(ARCHIVED);
  });
});
