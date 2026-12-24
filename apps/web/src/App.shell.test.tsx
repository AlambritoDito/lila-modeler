// @vitest-environment jsdom
/**
 * #1098: the canvas a shell sets aside. Another component takes the shell's place and gives it back
 * (the dev server's `lila:dev-shell`), over a real bpmn-js and a real diagram-js: the project, the
 * unsaved mark, the selection, the zoom and ⌘Z back to the first change survive, on the diagram and
 * on a map half edited, and there is never a second canvas. Then what may happen to the project while
 * no shell is drawn, and the keeper's edges on `Lienzo` alone.
 */
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { App } from './App';
import { Lienzo } from './Modeler';
import { hotelWithMapsDocument } from './maps.fixture';
import type { ProjectDocument, ProjectSessionStore } from './store/ProjectStore';
import { en as T } from './strings.en';
import { createCanvasKeeper, mapKey, PROCESS_KEY, type CanvasKeeper } from './useLienzos';

vi.mock('./moduloMinimapa', () => ({ moduloMinimapa: {} }));
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));

/** Every map diagram made, in order. */
const mapas = vi.hoisted(() => [] as { get(s: string): any }[]); // eslint-disable-line @typescript-eslint/no-explicit-any
vi.mock('diagram-js', async (real) => {
  const Real = (await real<{ default: { new (o: unknown): never; call(yo: unknown, o: unknown): void; prototype: object } }>()).default;
  function Diagram(this: unknown, opciones: unknown): unknown {
    if (new.target === undefined) return Real.call(this, opciones); // bpmn-js, which extends it.
    const d = new Real(opciones);
    mapas.push(d);
    return d;
  }
  Diagram.prototype = Real.prototype;
  return { default: Diagram };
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
/** Every modeler made (bpmn-js attaches each as it is made), and every one destroyed. */
let puestos: Set<BpmnModeler>;
let destruidos: Set<unknown>;
const vivos = (): number => [...puestos].filter((m) => !destruidos.has(m)).length;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  mapas.length = 0;
  puestos = new Set();
  destruidos = new Set();
  const { attachTo, destroy } = BpmnModeler.prototype;
  vi.spyOn(BpmnModeler.prototype, 'attachTo').mockImplementation(function (this: BpmnModeler, ...args) { puestos.add(this); return attachTo.apply(this, args); });
  vi.spyOn(BpmnModeler.prototype, 'destroy').mockImplementation(function (this: BpmnModeler) { destruidos.add(this); destroy.apply(this); });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const shell = async (cual: 'empty' | 'classic'): Promise<void> => {
  await act(async () => { window.dispatchEvent(new CustomEvent('lila:dev-shell', { detail: cual })); });
  await act(async () => {});
};
const click = async (boton: Element | null | undefined): Promise<void> => {
  expect(boton).toBeTruthy();
  await act(async () => { (boton as HTMLElement).click(); });
  await act(async () => {});
};
const porTexto = (selector: string, texto: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === texto);

function proyecto(): ProjectDocument {
  const doc = hotelWithMapsDocument();
  return { ...doc, model: { ...doc.model, xml: XML }, processes: doc.processes!.map((p) => ({ ...p, model: { ...p.model, xml: XML } })) };
}

it('an empty component in place of the shell and back keeps project, unsaved mark, diagram and half-edited map', async () => {
  const session = { openProject: vi.fn().mockResolvedValue(proyecto()), createProject: vi.fn(), saveProject: vi.fn(), setDirty: vi.fn(), putProcess: vi.fn() } as unknown as ProjectSessionStore;
  await act(async () => root.render(<App store={session} />));
  await enEspera(() => expect(puestos.size).toBe(1));
  await click(porTexto('button', T.app.abrir));
  await enEspera(() => expect(container.querySelector('[data-element-id="T1"]')).not.toBeNull());
  // The one on the canvas: the last made, the one the project was opened in.
  const modeler = [...puestos].at(-1);
  const hechosAntes = puestos.size;
  expect(vivos()).toBe(1);
  const de = <T,>(servicio: string): T => modeler!.get(servicio) as T;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const tarea = () => de<any>('elementRegistry').get('T1');
  await act(async () => { de<any>('modeling').updateProperties(tarea(), { name: 'Uno' }); });
  await act(async () => { de<any>('modeling').updateProperties(tarea(), { name: 'Dos' }); });
  await act(async () => { de<any>('selection').select(tarea()); de<any>('canvas').zoom(1.7); de<any>('canvas').scroll({ dx: 33, dy: 21 }); });
  const vista = () => { const v = de<any>('canvas').viewbox(); return [v.scale, v.x, v.y]; };
  const antes = vista();
  expect(antes[0]).toBeCloseTo(1.7);
  expect(session.setDirty).toHaveBeenLastCalledWith(true);
  /** The project's name and the unsaved mark, as the bar writes them. */
  const rotulo = 'HotelCheck-in · Unsaved';
  expect(container.querySelector('header')!.textContent).toContain(rotulo);

  await shell('empty');
  expect(container.querySelector('.bjs-container')).toBeNull();
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(0);
  expect(vivos()).toBe(1);
  await shell('classic');

  expect(puestos.size).toBe(hechosAntes);
  expect(vivos()).toBe(1);
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(1);
  expect(container.querySelector('.lienzo .bjs-container')).not.toBeNull();
  expect(container.querySelector('header')!.textContent).toContain(rotulo);
  expect(session.setDirty).toHaveBeenLastCalledWith(true);
  expect(de<any>('selection').get()).toEqual([tarea()]);
  expect(vista()).toEqual(antes);
  const deshacer = () => container.querySelector(`button[aria-label="${T.app.deshacer}"]`);
  await click(deshacer());
  expect(tarea().businessObject.name).toBe('Uno');
  await click(deshacer());
  expect(tarea().businessObject.name).toBe('Review');

  // The map, half edited.
  await click(porTexto('.diagramas button', T.mapas.boton));
  await click(porTexto('.diagramas [role="menuitem"]', 'Hotel'));
  await enEspera(() => expect(mapas.length).toBeGreaterThan(0));
  const d = mapas.at(-1)!;
  const nodo = () => d.get('elementRegistry').get('n:node-ch3ck1n00001');
  const x0 = nodo().x;
  await act(async () => { d.get('modeling').moveShape(nodo(), { x: 40, y: 0 }); });
  await act(async () => { d.get('modeling').moveShape(nodo(), { x: 40, y: 0 }); });
  await act(async () => { d.get('selection').select(nodo()); d.get('canvas').zoom(1.4); });
  const vistaMapa = () => { const v = d.get('canvas').viewbox(); return [v.scale, v.x, v.y]; };
  const antesMapa = vistaMapa();
  const hechos = mapas.length;

  await shell('empty');
  expect(document.querySelectorAll('.djs-container')).toHaveLength(0);
  await shell('classic');

  expect(mapas).toHaveLength(hechos);
  expect(document.querySelectorAll('.lienzo-mapa .djs-container')).toHaveLength(1);
  expect(vivos()).toBe(1);
  expect(d.get('selection').get()).toEqual([nodo()]);
  expect(vistaMapa()).toEqual(antesMapa);
  expect(nodo().x).toBe(x0 + 80);
  await click(deshacer());
  await click(deshacer());
  expect(nodo().x).toBe(x0);
  expect(d.get('commandStack').canUndo()).toBe(false);

  // Any other unmount destroys as before: back on the diagram, the map canvas is gone.
  await click(porTexto('.diagramas button', 'Check-in'));
  expect(document.querySelectorAll('.lienzo-mapa')).toHaveLength(0);
  await click(porTexto('.diagramas button', T.mapas.boton));
  await click(porTexto('.diagramas [role="menuitem"]', 'Hotel'));
  await enEspera(() => expect(mapas.length).toBe(hechos + 1));
  expect(vivos()).toBe(1);
  /* eslint-enable @typescript-eslint/no-explicit-any */
}, 60_000);

it('a process behind a map is moved without a resize, and is destroyed once', async () => {
  await conHotel();
  const modeler = [...puestos].at(-1)!;
  await click(porTexto('.diagramas button', T.mapas.boton));
  await click(porTexto('.diagramas [role="menuitem"]', 'Hotel'));
  await enEspera(() => expect(mapas.length).toBeGreaterThan(0));
  // jsdom has no layout: what a map hides (`display: none`) has no size.
  for (const lado of ['clientWidth', 'clientHeight']) {
    vi.spyOn(HTMLElement.prototype, lado as 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.closest('.con-mapa > :not(.mapa, .mapa-indice)') === null ? 800 : 0;
    });
  }
  const resized = vi.fn();
  modeler.get<{ on(e: string, f: () => void): void }>('eventBus').on('canvas.resized', resized);

  await shell('empty');
  await shell('classic');

  expect(container.querySelector('.con-mapa .lienzo .bjs-container')).not.toBeNull();
  expect(resized).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  expect(vi.mocked(BpmnModeler.prototype.destroy).mock.contexts.filter((m) => m === modeler)).toHaveLength(1);
}, 60_000);

// ---------- what happens to the project while no shell is drawn ----------

/** Another project: no maps, one process, its only task `T9`. */
function otro(): ProjectDocument {
  const { maps: _mapas, processes: _procesos, ...doc } = proyecto();
  return { ...doc, id: 'otro', name: 'Otro', model: { ...doc.model, xml: XML.replaceAll('T1', 'T9') } };
}

/** The app on the desktop bridge's doors (a path from outside, a change on disk, the close guard), with the hotel open. */
async function conHotel() {
  const puente = { abrirRuta: (_r: { dir: string }) => {}, fuera: () => {}, guardar: async (): Promise<unknown> => undefined };
  const session = {
    openProject: vi.fn(), createProject: vi.fn(), saveProject: vi.fn(async (d: ProjectDocument) => d), setDirty: vi.fn(), putProcess: vi.fn(),
    openRecent: vi.fn(async (dir: string) => (dir === '/hotel' ? proyecto() : otro())), reload: vi.fn(), missingKeptEntries: vi.fn(),
    onExternalChange: (cb: () => void) => { puente.fuera = cb; return () => {}; },
    onSaveRequested: (cb: () => Promise<unknown>) => { puente.guardar = cb; return () => {}; },
  };
  vi.stubGlobal('lila', {
    pendingOpenPath: async () => null, onOpenPath: (cb: (r: { dir: string }) => void) => { puente.abrirRuta = cb; return () => {}; },
    onMenu: () => () => {}, readSettings: async () => ({}), writeSettings: async () => {},
  });
  await act(async () => root.render(<App store={session as unknown as ProjectSessionStore} />));
  await enEspera(() => expect(puestos.size).toBe(1));
  await abrir('/hotel');
  await enEspera(() => expect(container.querySelector('[data-element-id="T1"]')).not.toBeNull());
  async function abrir(dir: string): Promise<void> { await act(async () => puente.abrirRuta({ dir })); await act(async () => {}); }
  const modeler = (): any => [...puestos].filter((m) => !destruidos.has(m)).at(-1); // eslint-disable-line @typescript-eslint/no-explicit-any
  const editar = async (): Promise<void> => {
    await act(async () => { modeler().get('modeling').updateProperties(modeler().get('elementRegistry').get('T1'), { name: 'Uno' }); });
    await enEspera(() => expect(session.setDirty).toHaveBeenLastCalledWith(true));
  };
  const enElMapa = async () => {
    await click(porTexto('.diagramas button', T.mapas.boton));
    await click(porTexto('.diagramas [role="menuitem"]', 'Hotel'));
    await enEspera(() => expect(mapas.length).toBeGreaterThan(0));
    const d = mapas.at(-1)! as unknown as { destroy(): void };
    return vi.spyOn(d, 'destroy');
  };
  return { puente, session, abrir, editar, enElMapa };
}

/** One modeler alive and on screen, and it draws the other project. */
async function soloElOtro(): Promise<void> {
  await enEspera(() => expect(container.querySelector('[data-element-id="T9"]')).not.toBeNull());
  expect(document.querySelector('[data-element-id="T1"]')).toBeNull();
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(1);
  expect(vivos()).toBe(1);
  expect(document.querySelectorAll('.lienzo-mapa')).toHaveLength(0);
  expect(container.querySelector('header')!.textContent).toContain('Otro');
}

it('the project changes while the shell is aside: nothing of the old one is left, its map canvas included', async () => {
  const app = await conHotel();
  const destruido = await app.enElMapa();
  await shell('empty');
  expect(destruido).not.toHaveBeenCalled();
  await app.abrir('/otro');
  await enEspera(() => expect(destruido).toHaveBeenCalledTimes(1));
  await shell('classic');
  await soloElOtro();
}, 60_000);

it('a map deleted while it is set aside is destroyed there, and the process comes back', async () => {
  const app = await conHotel();
  const destruido = await app.enElMapa();
  await shell('empty');
  const { maps: _mapas, ...sinMapas } = proyecto();
  app.session.reload.mockResolvedValue(sinMapas);
  await act(async () => app.puente.fuera());
  await enEspera(() => expect(destruido).toHaveBeenCalledTimes(1));
  await shell('classic');
  await enEspera(() => expect(container.querySelector('[data-element-id="T1"]')).not.toBeNull());
  expect(document.querySelectorAll('.lienzo-mapa')).toHaveLength(0);
  expect(document.querySelectorAll('.djs-container')).toHaveLength(1);
  expect(vivos()).toBe(1);
}, 60_000);

it.each(['before', 'after'])('an import in flight during the switch, the shell back %s it lands, leaves one modeler', async (cuando) => {
  const app = await conHotel();
  let soltar = (): void => {};
  const puerta = new Promise<void>((r) => { soltar = r; });
  const { importXML } = BpmnModeler.prototype;
  const espia = vi.spyOn(BpmnModeler.prototype, 'importXML').mockImplementation(async function (this: BpmnModeler, xml: string) {
    await puerta;
    return importXML.call(this, xml);
  });
  await app.abrir('/otro');
  await enEspera(() => expect(espia).toHaveBeenCalled());
  await shell('empty');
  if (cuando === 'before') await shell('classic');
  await act(async () => soltar());
  if (cuando === 'after') {
    await enEspera(() => expect(app.session.setDirty).toHaveBeenLastCalledWith(false));
    await shell('classic');
  }
  await soloElOtro();
}, 60_000);

const dialogo = (clase: string) => container.querySelector<HTMLDialogElement>(`dialog.${clase}`);

it.each(['while', 'before'])('a question asked %s the shell is aside is on screen when it comes back', async (cuando) => {
  const app = await conHotel();
  await app.editar();
  if (cuando === 'before') { await app.abrir('/otro'); expect(dialogo('confirmar-reemplazo')!.open).toBe(true); }
  await shell('empty');
  if (cuando === 'while') await app.abrir('/otro');
  await shell('classic');
  expect(dialogo('confirmar-reemplazo')!.open).toBe(true);
  await click(porTexto('dialog.confirmar-reemplazo button', T.app.descartar));
  await soloElOtro();
}, 60_000);

it('the close guard asking while no shell is drawn gets its answer once it is back', async () => {
  const app = await conHotel();
  await app.editar();
  app.session.missingKeptEntries.mockResolvedValue({ entries: ['notas.txt'], objects: 0 });
  await shell('empty');
  const respuesta = vi.fn();
  await act(async () => { void app.puente.guardar().then(respuesta); });
  await enEspera(() => expect(app.session.missingKeptEntries).toHaveBeenCalled());
  await shell('classic');
  expect(dialogo('confirmar-faltantes')!.open).toBe(true);
  expect(document.activeElement?.textContent).toBe(T.app.cancelar);
  expect(respuesta).not.toHaveBeenCalled();
  await click(porTexto('dialog.confirmar-faltantes button', T.app.cancelar));
  await enEspera(() => expect(respuesta).toHaveBeenCalledWith('cancelled'));
  expect(app.session.saveProject).not.toHaveBeenCalled();
}, 60_000);

function lienzo(keeper: CanvasKeeper, xml: string, espias: { listo: () => void; estado: (e: { error: string | null }) => void }): React.JSX.Element {
  return <Lienzo keeper={keeper} xmlInicial={xml} onListo={espias.listo} onEstado={espias.estado} onSeleccion={ignorar} />;
}
const ignorar = (): void => {};
const espias = () => ({ listo: vi.fn(), estado: vi.fn() });
const enEspera = async (f: () => void): Promise<void> => { await vi.waitFor(async () => { await act(async () => {}); f(); }, { timeout: 30_000 }); };

it('under StrictMode there is one modeler, and it is destroyed with its owner', async () => {
  const keeper = createCanvasKeeper();
  const e = espias();
  await act(async () => root.render(<StrictMode>{lienzo(keeper, XML, e)}</StrictMode>));
  await enEspera(() => expect(e.listo).toHaveBeenCalled());
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(1);
  expect(e.listo).toHaveBeenCalledTimes(1);
  expect(vivos()).toBe(1);
  keeper.close();
  await act(async () => root.render(null));
  expect(vivos()).toBe(0);
}, 60_000);

it('an import in flight when the shell goes lands in the canvas that comes back', async () => {
  const keeper = createCanvasKeeper();
  const e = espias();
  await act(async () => root.render(lienzo(keeper, XML, e)));
  await act(async () => root.render(null));
  await act(async () => root.render(lienzo(keeper, XML, e)));
  await enEspera(() => expect(e.listo).toHaveBeenCalledTimes(1));
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(1);
  expect(puestos.size).toBe(1);
}, 60_000);

it('an import that ends while set aside is kept, and closing the keeper destroys it', async () => {
  const keeper = createCanvasKeeper();
  const e = espias();
  await act(async () => root.render(lienzo(keeper, XML, e)));
  await act(async () => root.render(null));
  await enEspera(() => expect(e.listo).toHaveBeenCalledTimes(1));
  expect(document.querySelectorAll('.bjs-container')).toHaveLength(0);
  expect(vivos()).toBe(1);
  keeper.close();
  expect(vivos()).toBe(0);
}, 60_000);

it('a failed import set aside and back leaves no modeler and no second attempt', async () => {
  const keeper = createCanvasKeeper();
  const e = espias();
  await act(async () => root.render(lienzo(keeper, '<no', e)));
  await enEspera(() => expect(e.estado).toHaveBeenCalled());
  await act(async () => root.render(null));
  await act(async () => root.render(lienzo(keeper, '<no', e)));
  expect(e.listo).not.toHaveBeenCalled();
  expect(puestos.size).toBe(1); // the one of the failed attempt, never attached to the page
  expect(document.body.querySelectorAll('.bjs-container')).toHaveLength(0);
}, 60_000);

it('the keeper keeps the process canvas and the map shown, and destroys any other map', () => {
  const keeper = createCanvasKeeper();
  const canvas = () => ({ destroy: vi.fn() });
  const [proceso, a, b] = [canvas(), canvas(), canvas()];
  keeper.showing('a');
  keeper.hold(PROCESS_KEY, proceso);
  keeper.hold(mapKey('a'), a);
  keeper.letGo(PROCESS_KEY, proceso);
  keeper.letGo(mapKey('a'), a);
  expect([proceso.destroy, a.destroy].map((d) => d.mock.calls.length)).toEqual([0, 0]);
  // The project closed, or another map, while set aside.
  keeper.showing('b');
  keeper.prune();
  expect(a.destroy).toHaveBeenCalledTimes(1);
  expect(keeper.find(mapKey('a'))).toBeUndefined();
  // Another map on screen: the one that unmounts is not the one shown.
  keeper.showing(undefined);
  keeper.hold(mapKey('b'), b);
  keeper.letGo(mapKey('b'), b);
  expect(b.destroy).toHaveBeenCalledTimes(1);
  keeper.close();
  expect(proceso.destroy).toHaveBeenCalledTimes(1);
});
