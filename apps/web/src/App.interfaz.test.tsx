// @vitest-environment jsdom
/**
 * #1099: which shell `App` draws. The start with `estudio` stored, the ways back to Classic, the
 * error boundary, the start mark and a question asked while Studio is up, over a real bpmn-js for
 * what must survive the trip.
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { App } from './App';
import { hotelWithMapsDocument } from './maps.fixture';
import type { ProjectDocument, ProjectSessionStore } from './store/ProjectStore';
import { en as T } from './strings.en';

vi.mock('./moduloMinimapa', () => ({ moduloMinimapa: {} }));
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));

/** Studio's frame, which a test can make fail: at once (`falla`) or later (`romper`). */
const estudio = vi.hoisted(() => ({ falla: false, dibujos: 0, romper: (): void => {} }));
vi.mock('./studio/ShellStudio', async (real) => {
  const { ShellStudio } = await real<typeof import('./studio/ShellStudio')>();
  return {
    ShellStudio: (props: Parameters<typeof ShellStudio>[0]) => {
      const [rota, setRota] = useState(false);
      estudio.romper = () => setRota(true);
      estudio.dibujos += 1;
      if (estudio.falla || rota) throw new Error('forced');
      return <ShellStudio {...props} />;
    },
  };
});

/** Two tasks, no external labels (jsdom's text metrics never finish laying one out). */
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D" targetNamespace="http://example.com">
  <bpmn:process id="P" isExecutable="false"><bpmn:task id="T1" name="Review" /><bpmn:task id="T2" name="Send" /></bpmn:process>
  <bpmndi:BPMNDiagram id="DI"><bpmndi:BPMNPlane id="PL" bpmnElement="P">
    <bpmndi:BPMNShape id="T1_di" bpmnElement="T1"><dc:Bounds x="280" y="120" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="T2_di" bpmnElement="T2"><dc:Bounds x="480" y="120" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
vi.mock('../../../examples/pedido/model.bpmn?raw', () => ({
  default: '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" id="D0" targetNamespace="http://example.com"><bpmn:process id="P0" /><bpmndi:BPMNDiagram id="DI0"><bpmndi:BPMNPlane id="PL0" bpmnElement="P0" /></bpmndi:BPMNDiagram></bpmn:definitions>',
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The SVG APIs jsdom lacks, with matrices that multiply, so that a zoom reads back. */
beforeAll(() => {
  class Matriz {
    constructor(public a = 1, public b = 0, public c = 0, public d = 1, public e = 0, public f = 0) {}
    multiply(m: Matriz): Matriz {
      return new Matriz(this.a * m.a + this.c * m.b, this.b * m.a + this.d * m.b, this.a * m.c + this.c * m.d, this.b * m.c + this.d * m.d,
        this.a * m.e + this.c * m.f + this.e, this.b * m.e + this.d * m.f + this.f);
    }
    inverse(): Matriz {
      const det = this.a * this.d - this.b * this.c;
      return new Matriz(this.d / det, -this.b / det, -this.c / det, this.a / det, (this.c * this.f - this.d * this.e) / det, (this.b * this.e - this.a * this.f) / det);
    }
    translate(x: number, y: number): Matriz { return this.multiply(new Matriz(1, 0, 0, 1, x, y)); }
    scale(s: number): Matriz { return this.multiply(new Matriz(s, 0, 0, s, 0, 0)); }
    rotate(): Matriz { return this; }
  }
  class Transformacion {
    matrix = new Matriz();
    setMatrix(m: Matriz): void { this.matrix = m; }
    setTranslate(x: number, y: number): void { this.matrix = new Matriz(1, 0, 0, 1, x, y); }
    setScale(x: number, y: number): void { this.matrix = new Matriz(x, 0, 0, y); }
    setRotate(): void {}
  }
  // diagram-js writes the viewport as a `transform` attribute and reads it back as a matrix.
  const lista = (nodo: Element) => {
    const items: Transformacion[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transformacion) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transformacion) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => {
        const escrito = /^matrix\((.*)\)$/.exec(nodo.getAttribute('transform') ?? '')?.[1]?.split(',').map(Number);
        if (escrito !== undefined) return { matrix: new Matriz(...escrito) };
        return items.length === 0 ? null : { matrix: items.reduce((m, t) => m.multiply(t.matrix), new Matriz()) };
      },
      createSVGTransformFromMatrix: (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; },
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matriz;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', { configurable: true, get(this: Element & { __t?: unknown }) { return (this.__t ??= { baseVal: lista(this) }); } });
  proto['getBBox'] = function getBBox(this: Element) { return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 }; };
  proto['getComputedTextLength'] = function getComputedTextLength(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matriz();
  proto['getCTM'] = function getCTM(this: { transform: { baseVal: { consolidate(): { matrix: Matriz } | null } } }) { return this.transform.baseVal.consolidate()?.matrix ?? new Matriz(); };
  proto['createSVGMatrix'] = () => new Matriz();
  proto['createSVGPoint'] = () => ({ x: 0, y: 0, matrixTransform(m: Matriz) { return { x: m.a * this.x + m.c * this.y + m.e, y: m.b * this.x + m.d * this.y + m.f }; } });
  proto['createSVGTransform'] = () => new Transformacion();
  proto['createSVGTransformFromMatrix'] = (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; };
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
  // A canvas with a size, so that it fits, zooms and scrolls.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

let root: Root;
let container: HTMLDivElement;
let modelers: Set<BpmnModeler>;
const marca = (): string | null => localStorage.getItem('lila.estudioArrancando');
const interfaz = (): string | null => localStorage.getItem('lila.interfaz');

beforeEach(() => {
  localStorage.clear();
  estudio.falla = false;
  estudio.dibujos = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container, { onCaughtError: () => {} });
  modelers = new Set();
  const { attachTo } = BpmnModeler.prototype;
  vi.spyOn(BpmnModeler.prototype, 'attachTo').mockImplementation(function (this: BpmnModeler, ...args) { modelers.add(this); return attachTo.apply(this, args); });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const enEspera = async (f: () => void): Promise<void> => { await vi.waitFor(async () => { await act(async () => {}); f(); }, { timeout: 30_000 }); };
const click = async (boton: Element | null | undefined): Promise<void> => {
  expect(boton).toBeTruthy();
  await act(async () => { (boton as HTMLElement).click(); });
  await act(async () => {});
};
const porTexto = (selector: string, texto: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === texto);
const volver = (): HTMLButtonElement | undefined => porTexto('button', T.estudio.volver);
const marco = (): Element | null => container.querySelector('main.studio');
const clasica = (): Element | null => container.querySelector('header .identidad');
const aEstudio = async (): Promise<void> => {
  await act(async () => { window.dispatchEvent(new CustomEvent('lila:dev-shell', { detail: 'studio' })); });
  await enEspera(() => expect(container.querySelector('[data-shell="cargando"]')).toBeNull());
};

function proyecto(): ProjectDocument {
  const doc = hotelWithMapsDocument();
  return { ...doc, model: { ...doc.model, xml: XML }, processes: doc.processes!.map((p) => ({ ...p, model: { ...p.model, xml: XML } })) };
}
const sesion = () => ({
  openProject: vi.fn().mockResolvedValue(proyecto()), createProject: vi.fn(), saveProject: vi.fn(), setDirty: vi.fn(), putProcess: vi.fn(),
});
const montar = async (session = sesion()) => {
  await act(async () => root.render(<App store={session as unknown as ProjectSessionStore} />));
  return session;
};

it.each([[null], ['clasica'], ['x'], ['7']])('with %j stored it is Classic, Studio is never drawn and nothing about it is written', async (valor) => {
  if (valor !== null) localStorage.setItem('lila.interfaz', valor);
  const escrito = vi.spyOn(Storage.prototype, 'setItem');
  await montar();
  await enEspera(() => expect(modelers.size).toBe(1));
  expect(clasica()).not.toBeNull();
  expect(estudio.dibujos).toBe(0);
  expect(escrito.mock.calls.filter(([k]) => /interfaz|estudio|espacio/i.test(k))).toEqual([]);
});

it('with `estudio` stored it draws the frame with the focus on its way back, takes the mark off and goes back to Classic', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  const escrito = vi.spyOn(Storage.prototype, 'setItem');
  await montar();
  await enEspera(() => expect(marco()).not.toBeNull());
  expect(escrito).toHaveBeenCalledWith('lila.estudioArrancando', '1');
  expect(clasica()).toBeNull();
  expect(modelers.size).toBe(0);
  await enEspera(() => expect(marca()).toBeNull());
  expect(interfaz()).toBe('estudio');
  await enEspera(() => expect(document.activeElement).toBe(volver()));
  await click(volver());
  expect(interfaz()).toBe('clasica');
  expect(clasica()).not.toBeNull();
  await enEspera(() => expect(modelers.size).toBe(1));
  await enEspera(() => expect(document.activeElement).not.toBe(document.body));
});

const cuadros = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 100)); }); };

it('with the theme late, the mark stays until Studio can be seen', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  let llegar = (): void => {};
  const tema = new Promise<void>((r) => { llegar = r; });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => { await tema; return { ok: true, json: async () => ({ name: 'test', tokens: {} }) }; }));
  await montar();
  await enEspera(() => expect(marco()).not.toBeNull());
  await cuadros();
  expect(marca()).toBe('1');
  await act(async () => llegar());
  await enEspera(() => expect(marca()).toBeNull());
});

it('back from a start in Studio with the welcome screen up, the focus is on it and not on the canvas behind', async () => {
  // Only the desktop has a welcome screen.
  window.lila = {
    readSettings: async () => ({ interfaz: 'estudio' }), writeSettings: async () => {},
    onOpenPath: () => () => {}, pendingOpenPath: async () => null, onMenu: () => () => {},
  } as unknown as NonNullable<Window['lila']>;
  try {
    await montar();
    await enEspera(() => expect(marco()).not.toBeNull());
    await click(volver());
    await enEspera(() => expect(modelers.size).toBe(1));
    await enEspera(() => expect(container.querySelector('.bienvenida button')).not.toBeNull());
    await enEspera(() => expect(document.activeElement).toBe(container.querySelector('.bienvenida button')));
  } finally {
    delete window.lila;
  }
});

it('`?interfaz=clasica` opens Classic with `estudio` stored, and it stays', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  window.history.replaceState(null, '', '/?editor&interfaz=clasica');
  await montar();
  await enEspera(() => expect(interfaz()).toBe('clasica'));
  expect(clasica()).not.toBeNull();
  expect(estudio.dibujos).toBe(0);
  expect(container.textContent).not.toContain(T.estudio.noArranco);
});

it('a mark left by the last start opens Classic, stores it and says so', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  localStorage.setItem('lila.estudioArrancando', '1');
  await montar();
  await enEspera(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe(T.estudio.noArranco));
  expect(estudio.dibujos).toBe(0);
  expect(interfaz()).toBe('clasica');
  expect(marca()).toBeNull();
  await click(porTexto('button', T.estudio.cerrar));
  expect(container.textContent).not.toContain(T.estudio.noArranco);
  expect(clasica()).not.toBeNull();
});

it('an error at the start shows the boundary with the mark still on; its button stores Classic', async () => {
  localStorage.setItem('lila.interfaz', 'estudio');
  estudio.falla = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await montar();
  await enEspera(() => expect(container.querySelector('h1')?.textContent).toBe(T.estudio.fallo));
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  expect(marca()).toBe('1');
  expect(document.activeElement).toBe(volver());
  await click(volver());
  expect(interfaz()).toBe('clasica');
  expect(marca()).toBeNull();
  expect(clasica()).not.toBeNull();
});

it('an error later keeps project, unsaved mark and ⌘Z, on the same modeler', async () => {
  const session = await montar();
  await enEspera(() => expect(modelers.size).toBe(1));
  await click(porTexto('button', T.app.abrir));
  await enEspera(() => expect(container.querySelector('[data-element-id="T1"]')).not.toBeNull());
  const modeler = [...modelers].at(-1)!;
  const hechos = modelers.size;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const de = (servicio: string): any => modeler.get(servicio);
  const tarea = () => de('elementRegistry').get('T1');
  await act(async () => { de('modeling').updateProperties(tarea(), { name: 'Uno' }); });
  await enEspera(() => expect(session.setDirty).toHaveBeenLastCalledWith(true));

  vi.spyOn(console, 'error').mockImplementation(() => {});
  await aEstudio();
  expect(marco()).not.toBeNull();
  await act(async () => estudio.romper());
  expect(container.querySelector('h1')?.textContent).toBe(T.estudio.fallo);
  await click(volver());

  expect(interfaz()).toBe('clasica');
  expect(modelers.size).toBe(hechos);
  expect(container.querySelector('header')!.textContent).toContain('HotelCheck-in · Unsaved');
  await click(container.querySelector(`button[aria-label="${T.app.deshacer}"]`));
  expect(tarea().businessObject.name).toBe('Review');
  /* eslint-enable @typescript-eslint/no-explicit-any */
}, 60_000);

it.each([['ShellStudio', false], ['the boundary', true]])('a question asked while %s is up brings Classic, and the preference stays', async (_donde, rota) => {
  const puente = { guardar: async (): Promise<unknown> => undefined };
  const session = {
    ...sesion(), missingKeptEntries: vi.fn(), onSaveRequested: (cb: () => Promise<unknown>) => { puente.guardar = cb; return () => {}; },
  };
  await montar(session);
  await enEspera(() => expect(modelers.size).toBe(1));
  await click(porTexto('button', T.app.abrir));
  await enEspera(() => expect(container.querySelector('[data-element-id="T1"]')).not.toBeNull());
  session.missingKeptEntries.mockResolvedValue({ entries: ['notes.txt'], objects: 0 });
  localStorage.setItem('lila.interfaz', 'estudio');
  await aEstudio();
  if (rota) { vi.spyOn(console, 'error').mockImplementation(() => {}); await act(async () => estudio.romper()); }
  const respuesta = vi.fn();
  await act(async () => { void puente.guardar().then(respuesta); });
  await enEspera(() => expect(container.querySelector<HTMLDialogElement>('dialog.confirmar-faltantes')?.open).toBe(true));
  expect(document.activeElement?.textContent).toBe(T.app.cancelar);
  expect(interfaz()).toBe('estudio');
  await click(porTexto('dialog.confirmar-faltantes button', T.app.cancelar));
  await enEspera(() => expect(respuesta).toHaveBeenCalledWith('cancelled'));
  expect(clasica()).not.toBeNull();
}, 60_000);
