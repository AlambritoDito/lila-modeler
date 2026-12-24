// @vitest-environment jsdom
/**
 * #808: modelling on the map canvas, on a real diagram-js in jsdom — each acceptance criterion's
 * JSON (palette, links, delete, re-parent, resize, bend points, front/back, names in place, the
 * broken and ids variants), one ⌘Z per gesture, the agreement with `renderMapSvg` after every
 * gesture (RM-02 § 11), refusals that write nothing, and a property test: random gesture sequences
 * whose every state reads back with no problem and adds no lint warning (§ 8.2). The gestures go
 * through the same rules and `modeling` calls the diagram-js tools end in (`Create`, `Move`,
 * `Resize`, `BendpointMove`, `Connect`); dragging itself is the real-app check's.
 */
import { act, createRef, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import type Rules from 'diagram-js/lib/features/rules/Rules';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import {
  isFaultyMapItem, lintMaps, mapGeometry, readMap, renderMapSvg, serializeMap,
  type MapDocument, type MapLink, type MapNode, type MapWarning, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { hayBorradorDeMapa, hayBorradorPendiente } from '../edicionEnCurso';
import { setLocale } from '../i18n';
import { HOTEL_MAP, HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { CONSTRUCTOR_MAP } from '../../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import type { CatalogoPanel } from '../SelectorCatalogo';
import { createCanvasKeeper } from '../useLienzos';
import { MapCanvas, type MapCanvasHandle } from './MapCanvas';
import type { MapContextPad } from './MapContextPad';
import type { MapPalette } from './MapPalette';
import { destinoDeSoltar } from './MapRules';
import { nodoNuevo } from './MapPalette';

vi.mock('../moduloMinimapa', () => ({ moduloMinimapa: {} }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The SVG APIs jsdom lacks, as in `MapCanvas.test.tsx`.
beforeAll(() => {
  class Matriz {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    multiply(): Matriz { return this; }
    inverse(): Matriz { return this; }
    translate(): Matriz { return this; }
    scale(): Matriz { return this; }
    rotate(): Matriz { return this; }
  }
  class Transformacion { matrix = new Matriz(); setMatrix(m: Matriz): void { this.matrix = m; } setTranslate(): void {} setScale(): void {} setRotate(): void {} }
  const lista = () => {
    const items: Transformacion[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transformacion) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transformacion) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => items[0] ?? null,
      createSVGTransformFromMatrix: (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; },
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matriz;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', { configurable: true, get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: lista() }); } });
  proto['getBBox'] = function getBBox(this: Element) { return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 }; };
  proto['getComputedTextLength'] = function getComputedTextLength(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matriz();
  proto['createSVGMatrix'] = () => new Matriz();
  proto['createSVGTransform'] = () => new Transformacion();
  proto['createSVGTransformFromMatrix'] = (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; };
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
});

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root.unmount());
  container.remove();
  setLocale('en');
});

const BROKEN_ID = 'map-br0k3nr3fs01';
const mapaDe = (doc: ProjectDocument, id: string): MapDocument => doc.maps!.find((m) => m.id === id)!;
const sinFallos = (m: MapDocument): MapNode[] => m.nodes.filter((n): n is MapNode => !isFaultyMapItem(n));
const nodoDe = (m: MapDocument, id: string): MapNode => sinFallos(m).find((n) => n.id === id)!;
const ids = (m: MapDocument): (string | undefined)[] => m.nodes.map((n) => n.id);
const ID_NODO = /^node-[0-9a-z]{12}$/;
const ID_ENLACE = /^link-[0-9a-z]{12}$/;

type Elemento = { id: string; x: number; y: number; width: number; height: number; parent?: Elemento; waypoints?: { x: number; y: number }[]; nodo?: MapNode };

interface Montado {
  readonly handle: MapCanvasHandle;
  readonly cambios: MapDocument[];
  readonly registro: ElementRegistry;
  readonly pila: CommandStack;
  readonly reglas: Rules;
  readonly paleta: MapPalette;
  readonly menu: MapContextPad;
  readonly seleccion: Selection;
  readonly eventos: EventBus;
  readonly modeling: {
    createElements(elements: unknown[], position: { x: number; y: number }, target: unknown): unknown[];
    moveElements(shapes: unknown[], delta: { x: number; y: number }, target?: unknown, hints?: unknown): void;
    removeElements(elements: unknown[]): void;
    resizeShape(shape: unknown, bounds: { x: number; y: number; width: number; height: number }): void;
    connect(source: unknown, target: unknown): unknown;
    updateWaypoints(connection: unknown, waypoints: { x: number; y: number }[]): void;
  };
  readonly svg: SVGSVGElement;
  readonly el: (id: string) => Elemento;
  /** The map the canvas holds now: the last one handed up, or the one read. */
  readonly actual: () => MapDocument;
}

async function montar(doc: ProjectDocument, id: string, onActivar?: (nodo: MapNode) => void, catalogo?: CatalogoPanel): Promise<Montado> {
  const ref = createRef<MapCanvasHandle>();
  const cambios: MapDocument[] = [];
  const leido = mapaDe(doc, id);
  await act(async () => root.render(<MapCanvas ref={ref} documento={doc} mapa={leido} canvas="light" tema={1} onCambio={(m) => cambios.push(m)} onActivar={onActivar} catalogo={catalogo} />));
  const d = ref.current!.diagrama()!;
  const registro = d.get<ElementRegistry>('elementRegistry');
  return {
    handle: ref.current!, cambios, registro,
    pila: d.get<CommandStack>('commandStack'), reglas: d.get<Rules>('rules'), paleta: d.get<MapPalette>('mapPalette'),
    menu: d.get<MapContextPad>('mapContextPad'), seleccion: d.get<Selection>('selection'), eventos: d.get<EventBus>('eventBus'),
    modeling: d.get('modeling'),
    svg: container.querySelector<SVGSVGElement>('.djs-container svg')!,
    el: (i) => (registro.get(i.startsWith('link-') || i.startsWith('l:') ? (i.startsWith('l:') ? i : `l:${i}`) : `n:${i}`) as unknown as Elemento),
    actual: () => cambios.at(-1) ?? leido,
  };
}

const raiz = (m: Montado): Elemento => m.handle.diagrama()!.get<{ getRootElement(): Elemento }>('canvas').getRootElement();
const un = async (f: () => unknown): Promise<void> => { await act(async () => { f(); }); };

/** What `Create` ends in for a palette node released with the cursor at `cursor` over `hover`. */
async function soltarNodo(m: Montado, kind: 'group' | 'process', cursor: { x: number; y: number }, hover?: Elemento): Promise<boolean> {
  const figura = m.paleta.figura(kind);
  const destino = destinoDeSoltar((hover ?? raiz(m)) as never, cursor);
  if (m.reglas.allowed('shape.create', { shape: figura, target: destino, position: cursor }) === false) return false;
  await un(() => m.modeling.createElements([figura], cursor, destino));
  return true;
}

/** What `Move` ends in: a drop over `hover` (default: the group the first shape is in). */
async function soltar(m: Montado, idsDeNodos: string[], delta: { x: number; y: number }, hover?: Elemento, cursor = { x: Number.NaN, y: Number.NaN }): Promise<boolean> {
  const shapes = idsDeNodos.map((i) => m.el(i));
  const destino = destinoDeSoltar((hover ?? shapes[0]!.parent!) as never, cursor, new Set(shapes));
  if (m.reglas.allowed('elements.move', { shapes, delta, target: destino }) === false) return false;
  await un(() => m.modeling.moveElements(shapes, delta, destino, { primaryShape: shapes[0] }));
  return true;
}

/** What `Connect` ends in. */
async function enlazar(m: Montado, desde: string, hasta: string): Promise<boolean> {
  const [a, b] = [m.el(desde), m.el(hasta)];
  if (m.reglas.allowed('connection.create', { source: a, target: b }) === false) return false;
  await un(() => m.modeling.connect(a, b));
  return true;
}

/** The text box of the name editor, typed into and committed (Enter) or cancelled (Esc). */
async function escribir(texto: string, tecla: 'Enter' | 'Escape' = 'Enter'): Promise<void> {
  const caja = container.querySelector<HTMLElement>('.djs-direct-editing-content')!;
  expect(caja, 'the name editor is open').not.toBeNull();
  (caja as unknown as { innerText: string }).innerText = texto;
  await act(async () => { caja.dispatchEvent(new KeyboardEvent('keydown', { key: tecla, keyCode: tecla === 'Enter' ? 13 : 27, bubbles: true, cancelable: true })); });
}

const tecla = async (m: Montado, key: string, extra: KeyboardEventInit = {}): Promise<void> => {
  await act(async () => { m.svg.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })); });
};

const deshacer = async (m: Montado): Promise<void> => { await act(async () => m.handle.deshacer()); };
const rehacer = async (m: Montado): Promise<void> => { await act(async () => m.handle.rehacer()); };
const conMapa = (doc: ProjectDocument, mapa: MapDocument): ProjectDocument => ({ ...doc, maps: doc.maps!.map((x) => (x.id === mapa.id ? mapa : x)) });
const puntos = (m: Montado, linkId: string): string => m.el(linkId).waypoints!.map((p) => `${+p.x.toFixed(2)},${+p.y.toFixed(2)}`).join(' → ');

/** The canvas agrees with `renderMapSvg` of the map it handed up: every rectangle, the paint order, every link path. */
function concuerda(m: Montado, doc: ProjectDocument): void {
  const mapa = m.actual();
  const geometria = mapGeometry(mapa);
  const orden = [...container.querySelectorAll('.djs-shape[data-element-id]')].map((g) => g.getAttribute('data-element-id')!.slice(2));
  expect(orden).toEqual(geometria.paintOrder.map((n) => n.id));
  expect(orden).toEqual([...renderMapSvg(conMapa(doc, mapa), mapa.id).matchAll(/data-map-node="([^"]*)"/g)].map((x) => x[1]!));
  for (const nodo of geometria.paintOrder) {
    const f = m.el(nodo.id);
    expect([f.x, f.y, f.width, f.height], nodo.id).toEqual([nodo.x, nodo.y, nodo.width, nodo.height]);
  }
  // Links above every node, in array order.
  const capa = container.querySelector('.djs-element[data-element-id^="n:"], .djs-element[data-element-id^="l:"]')?.parentElement?.parentElement;
  const enlacesEnLaCapa = [...capa?.children ?? []].map((g) => g.firstElementChild?.getAttribute('data-element-id') ?? '').filter((i) => i.startsWith('l:'));
  const drawn = geometria.links.filter(({ path }) => !('notDrawn' in path && path.notDrawn === 'end'));
  // In the root layer every link comes after every node: links are painted above them all.
  const enCapa = [...capa?.children ?? []].map((g) => g.firstElementChild?.getAttribute('data-element-id') ?? '');
  const ultimoNodo = enCapa.map((i) => i.startsWith('n:')).lastIndexOf(true);
  const primerEnlace = enCapa.findIndex((i) => i.startsWith('l:'));
  if (primerEnlace !== -1) expect(primerEnlace).toBeGreaterThan(ultimoNodo);
  expect(enlacesEnLaCapa).toEqual(drawn.map(({ link }) => `l:${link.id}`));
  for (const { link, path } of geometria.links) {
    const gfx = container.querySelector(`[data-element-id="l:${link.id}"]`);
    if ('points' in path) {
      expect(m.el(link.id).waypoints!.map((p) => `${p.x},${p.y}`), link.id).toEqual(path.points.map((p) => `${p.x},${p.y}`));
      expect(gfx!.getAttribute('display')).toBe('inline');
    } else if (path.notDrawn === 'end') expect(gfx).toBeNull();
    else expect(gfx!.getAttribute('display')).toBe('none');
  }
}

describe('palette (#808)', () => {
  it('a group released with the cursor at (200, 680) lands at (40, 600), appended, bare; one ⌘Z', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    expect(await soltarNodo(m, 'group', { x: 200, y: 680 })).toBe(true);
    expect(m.cambios).toHaveLength(1);
    const nuevo = m.cambios[0]!.nodes.at(-1) as MapNode;
    expect(nuevo.id).toMatch(ID_NODO);
    expect(nuevo).toEqual({ id: nuevo.id, kind: 'group', x: 40, y: 600, width: 320, height: 160 });
    expect(m.cambios[0]!.nodes.slice(0, -1)).toEqual(leido.nodes);
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios[1]).toBe(leido);
    concuerda(m, doc);
    await rehacer(m);
    expect(m.cambios[2]!.nodes.at(-1)).toEqual(nuevo);
    concuerda(m, doc);
  });

  it('a process box dropped in Support takes it as parent: no target, no name', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    await soltarNodo(m, 'process', { x: 700, y: 480 }, m.el('node-supp0rt00001'));
    const nuevo = m.actual().nodes.at(-1) as MapNode;
    expect(nuevo).toEqual({ id: nuevo.id, kind: 'process', x: 620, y: 450, width: 160, height: 60, parent: 'node-supp0rt00001' });
    concuerda(m, doc);
  });

  it('a box dropped on Check-in goes into the group around it, never into Check-in', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    await soltarNodo(m, 'process', { x: 160, y: 270 }, m.el('node-ch3ck1n00001'));
    expect((m.actual().nodes.at(-1) as MapNode).parent).toBe('node-c0r3gr0up001');
    concuerda(m, doc);
  });

  it('a label: the drop opens the editor; "Note" + Enter creates it in one command; an empty commit creates nothing', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    const etiqueta = m.paleta.figura('label');
    // `Create`'s end: the palette's listener takes it and opens the editor instead.
    await un(() => m.eventos.fire('create.end', { x: 600, y: 650, context: { shape: etiqueta, target: raiz(m), canExecute: true } }));
    expect(m.cambios).toHaveLength(0);
    await escribir('Note');
    expect(m.cambios).toHaveLength(1);
    const nuevo = m.cambios[0]!.nodes.at(-1) as MapNode;
    expect(nuevo).toEqual({ id: nuevo.id, kind: 'label', name: 'Note', x: 520, y: 638, width: 160, height: 24 });
    expect(nuevo.id).toMatch(ID_NODO);
    concuerda(m, doc);
    await un(() => m.eventos.fire('create.end', { x: 600, y: 700, context: { shape: m.paleta.figura('label'), target: raiz(m), canExecute: true } }));
    await escribir('   ');
    await un(() => m.eventos.fire('create.end', { x: 600, y: 700, context: { shape: m.paleta.figura('label'), target: raiz(m), canExecute: true } }));
    await escribir('Draft', 'Escape');
    expect(m.cambios).toHaveLength(1);
    await deshacer(m);
    expect(m.cambios[1]).toBe(leido);
  });

  it('the palette is four buttons, named in the language of the UI; Enter on a node entry creates it in the view', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const botones = [...container.querySelectorAll<HTMLButtonElement>('.djs-palette button.entry')];
    expect(botones.map((b) => b.getAttribute('aria-label'))).toEqual(['Group', 'Process box', 'Label', 'Link']);
    expect(botones.map((b) => b.textContent)).toEqual(['Group', 'Process box', 'Label', 'Link']);
    // A keyboard press is a click without a pointer (`detail` 0).
    await act(async () => { botones[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    expect(m.cambios).toHaveLength(1);
    const nuevo = m.cambios[0]!.nodes.at(-1) as MapNode;
    expect([nuevo.kind, nuevo.width, nuevo.height]).toEqual(['process', 160, 60]);
    expect(m.seleccion.get()).toEqual([m.el(nuevo.id)]);
    await act(async () => { setLocale('es'); });
    expect([...container.querySelectorAll('.djs-palette button.entry')].map((b) => b.textContent)).toEqual(['Grupo', 'Caja de proceso', 'Etiqueta', 'Enlace']);
  });
});

describe('links (#808)', () => {
  it('Billing → Archive is appended; Check-in → the label, → itself and Support → Billing are refused, nothing written', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    expect(await enlazar(m, 'node-ch3ck1n00001', 'node-n0t3l4b3l001')).toBe(false);
    expect(await enlazar(m, 'node-ch3ck1n00001', 'node-ch3ck1n00001')).toBe(false);
    expect(await enlazar(m, 'node-supp0rt00001', 'node-b1ll1ng00001')).toBe(false);
    expect(await enlazar(m, 'node-b1ll1ng00001', 'node-supp0rt00001')).toBe(false);
    expect(m.reglas.allowed('connection.start', { source: m.el('node-n0t3l4b3l001') })).toBe(false);
    expect(m.cambios).toEqual([]);
    expect(m.pila.canUndo()).toBe(false);
    expect(await enlazar(m, 'node-b1ll1ng00001', 'node-arch1v300001')).toBe(true);
    const nuevo = m.actual().links.at(-1) as MapLink;
    expect(nuevo.id).toMatch(ID_ENLACE);
    expect(nuevo).toEqual({ id: nuevo.id, kind: 'flow', from: 'node-b1ll1ng00001', to: 'node-arch1v300001' });
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios[1]).toBe(mapaDe(doc, HOTEL_MAP_ID));
  });

  it('the link entry joins the two selected boxes, first to second', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    await un(() => m.seleccion.select([m.el('node-arch1v300001'), m.el('node-b1ll1ng00001')] as never));
    const boton = container.querySelector<HTMLButtonElement>('.djs-palette button.lila-mapa-enlace')!;
    await act(async () => { boton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    expect(m.actual().links.at(-1)).toMatchObject({ from: 'node-arch1v300001', to: 'node-b1ll1ng00001' });
  });
});

describe('delete (#808, RM-02 § 8.2)', () => {
  it('Check-in takes link-1n2out000001 with it; ⌘Z restores both in place', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.modeling.removeElements([m.el('node-ch3ck1n00001')]));
    expect(m.cambios).toHaveLength(1);
    expect(ids(m.cambios[0]!)).toEqual(ids(leido).filter((i) => i !== 'node-ch3ck1n00001'));
    expect(m.cambios[0]!.links).toEqual([]);
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios[1]).toBe(leido);
    concuerda(m, doc);
  });

  it('Support: its children become roots in place, the group goes; ⌘Z restores all; the key and the context pad do the same', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.modeling.removeElements([m.el('node-supp0rt00001')]));
    const despues = m.cambios[0]!;
    expect(ids(despues)).toEqual(ids(leido).filter((i) => i !== 'node-supp0rt00001'));
    for (const hijo of ['node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301']) {
      expect(nodoDe(despues, hijo).parent, hijo).toBeUndefined();
      expect(nodoDe(despues, hijo)).toEqual((({ parent: _p, ...resto }) => resto)(nodoDe(leido, hijo)));
    }
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios[1]).toBe(leido);
    concuerda(m, doc);
    // Delete key on the selection.
    await un(() => m.seleccion.select(m.el('node-supp0rt00001') as never));
    await tecla(m, 'Delete');
    expect(ids(m.cambios[2]!)).toEqual(ids(despues));
    await deshacer(m);
    // The context pad's delete.
    await un(() => m.seleccion.select(m.el('node-supp0rt00001') as never));
    const borrar = container.querySelector<HTMLButtonElement>('.djs-context-pad button.lila-mapa-borrar')!;
    expect(borrar.getAttribute('aria-label')).toBe('Delete');
    await act(async () => { borrar.click(); });
    expect(ids(m.cambios.at(-1)!)).toEqual(ids(despues));
  });

  it('broken variant: deleting A (on the A ↔ B cycle) frees Child and B; the faulty items stay in place', async () => {
    const doc = hotelWithMapsDocument('broken');
    const leido = mapaDe(doc, BROKEN_ID);
    const m = await montar(doc, BROKEN_ID);
    await un(() => m.modeling.removeElements([m.el('node-gr0upa000001')]));
    const despues = m.cambios[0]!;
    expect(nodoDe(despues, 'node-ch1ld0000001').parent).toBeUndefined();
    expect(nodoDe(despues, 'node-gr0upb000001').parent).toBeUndefined();
    expect(despues.nodes.at(-1)).toBe(leido.nodes.at(-1));
    expect(isFaultyMapItem(despues.nodes.at(-1)!)).toBe(true);
    expect(despues.links).toEqual(leido.links);
    expect(despues.links[0]).toBe(leido.links[0]);
    const antes = lintMaps(doc).filter((w) => w.map === BROKEN_ID).map((w) => `${w.code} ${w.node ?? w.link}`);
    const ahora = lintMaps(conMapa(doc, despues)).filter((w) => w.map === BROKEN_ID).map((w) => `${w.code} ${w.node ?? w.link}`);
    expect(ahora.every((w) => antes.includes(w)), ahora.join('\n')).toBe(true);
    expect(ahora.some((w) => w.startsWith('W-MAPA-PADRE'))).toBe(false);
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios[1]).toBe(leido);
  });
});

describe('nesting on drop (#808, RM-02 § 2.2)', () => {
  it('Check-out into Support keeps index 4; Plan the season onto empty canvas keeps index 1 and loses its parent', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    expect(await soltar(m, ['node-ch3ck0ut0001'], { x: 0, y: 180 }, m.el('node-supp0rt00001'))).toBe(true);
    expect(m.cambios).toHaveLength(1);
    expect(ids(m.actual())).toEqual(ids(leido));
    expect(nodoDe(m.actual(), 'node-ch3ck0ut0001')).toMatchObject({ parent: 'node-supp0rt00001', y: 420 });
    expect(m.el('node-ch3ck0ut0001').parent).toBe(m.el('node-supp0rt00001'));
    concuerda(m, doc);
    expect(await soltar(m, ['node-pl4nn1ng0001'], { x: 600, y: 520 }, raiz(m), { x: 760, y: 620 })).toBe(true);
    expect(ids(m.actual())[1]).toBe('node-pl4nn1ng0001');
    expect(nodoDe(m.actual(), 'node-pl4nn1ng0001').parent).toBeUndefined();
    concuerda(m, doc);
    await deshacer(m);
    await deshacer(m);
    expect(m.cambios.at(-1)).toBe(leido);
    concuerda(m, doc);
  });

  it('over a link, the group under the point is the target; a group never goes into a group inside it', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    await soltar(m, ['node-pl4nn1ng0001'], { x: 200, y: 220 }, m.el('link-1n2out000001'), { x: 280, y: 320 });
    expect(nodoDe(m.actual(), 'node-pl4nn1ng0001').parent).toBe('node-c0r3gr0up001');
    const n = m.cambios.length;
    expect(await soltar(m, ['node-c0r3gr0up001'], { x: 10, y: 10 }, m.el('node-ch3ck1n00001'))).toBe(false);
    expect(m.cambios).toHaveLength(n);
    concuerda(m, doc);
  });
});

describe('resize (#808)', () => {
  it('Check-in to width 200: the link is drawn 280,270 → 320,270', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.modeling.resizeShape(m.el('node-ch3ck1n00001'), { x: 80, y: 240, width: 200, height: 60 }));
    expect(nodoDe(m.actual(), 'node-ch3ck1n00001').width).toBe(200);
    expect(serializeMap(m.actual())).toContain('"width": 200');
    expect(puntos(m, 'link-1n2out000001')).toBe('280,270 → 320,270');
    concuerda(m, doc);
  });

  it('Guest stay shrunk from its right edge stops at 440 (Check-out inside); past 1,000,000 is refused', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    const grupo = m.el('node-c0r3gr0up001');
    // What a drag of the east handle fires (`Resize.js`).
    const contexto: Record<string, unknown> = { shape: grupo, direction: 'e' };
    await un(() => { m.eventos.fire('resize.start', { context: contexto }); m.eventos.fire('resize.move', { context: contexto, dx: -700, dy: 0 }); m.eventos.fire('resize.end', { context: contexto }); });
    expect(nodoDe(m.actual(), 'node-c0r3gr0up001').width).toBe(440);
    concuerda(m, doc);
    const n = m.cambios.length;
    const otro: Record<string, unknown> = { shape: m.el('node-ch3ck1n00001'), direction: 'e' };
    await un(() => { m.eventos.fire('resize.start', { context: otro }); m.eventos.fire('resize.move', { context: otro, dx: 1_000_000, dy: 0 }); m.eventos.fire('resize.end', { context: otro }); });
    expect(m.reglas.allowed('shape.resize', { shape: m.el('node-ch3ck1n00001'), newBounds: { x: 80, y: 240, width: 1_000_001, height: 60 } })).toBe(false);
    expect(m.cambios).toHaveLength(n);
    // Never below diagram-js's 10 × 10 (so never below 1, § 2.2).
    const etiqueta: Record<string, unknown> = { shape: m.el('node-n0t3l4b3l001'), direction: 'se' };
    await un(() => { m.eventos.fire('resize.start', { context: etiqueta }); m.eventos.fire('resize.move', { context: etiqueta, dx: -500, dy: -500 }); m.eventos.fire('resize.end', { context: etiqueta }); });
    expect(nodoDe(m.actual(), 'node-n0t3l4b3l001')).toMatchObject({ width: 10, height: 10 });
  });
});

describe('bend points (#808, RM-02 § 2.4)', () => {
  it('add at (280, 230), move to (280.6, 230.4), remove — each one command, drawn as renderMapSvg draws it', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    const enlace = m.el('link-1n2out000001');
    const [s, e] = [enlace.waypoints![0]!, enlace.waypoints!.at(-1)!];
    await un(() => m.modeling.updateWaypoints(enlace, [s, { x: 280, y: 230 }, e]));
    expect((m.actual().links[0] as MapLink).waypoints).toEqual([{ x: 280, y: 230 }]);
    expect(serializeMap(m.actual())).toContain('"waypoints": [\n        {\n          "x": 280,\n          "y": 230\n        }\n      ]');
    expect(puntos(m, 'link-1n2out000001')).toBe('240,243.33 → 280,230 → 320,243.33');
    concuerda(m, doc);
    const w = enlace.waypoints!;
    await un(() => m.modeling.updateWaypoints(enlace, [w[0]!, { x: 280.6, y: 230.4 }, w[2]!]));
    expect((m.actual().links[0] as MapLink).waypoints).toEqual([{ x: 281, y: 230 }]);
    concuerda(m, doc);
    const v = enlace.waypoints!;
    await un(() => m.modeling.updateWaypoints(enlace, [v[0]!, v[2]!]));
    expect(Object.hasOwn(m.actual().links[0]!, 'waypoints')).toBe(false);
    expect(serializeMap({ ...m.actual(), revision: 1 })).toBe(HOTEL_MAP);
    concuerda(m, doc);
    await deshacer(m);
    await deshacer(m);
    await deshacer(m);
    expect(m.cambios.at(-1)).toBe(leido);
  });

  it('a bend point past ±1,000,000 is refused', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const enlace = m.el('link-1n2out000001');
    await un(() => m.modeling.updateWaypoints(enlace, [enlace.waypoints![0]!, { x: 280, y: 1_000_001 }, enlace.waypoints![1]!]));
    expect(m.cambios).toEqual([]);
  });
});

describe('front and back among siblings (#808, RM-02 § 2.2)', () => {
  it('Check-in to the front goes right after Check-out; Check-out to the back right before Check-in; Guest stay keeps its index; z-order as renderMapSvg', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.seleccion.select(m.el('node-ch3ck1n00001') as never));
    const frente = container.querySelector<HTMLButtonElement>('.djs-context-pad button.lila-mapa-al-frente')!;
    expect(frente.getAttribute('aria-label')).toBe('Bring to front');
    await act(async () => { frente.click(); });
    expect(ids(m.actual()).slice(2, 5)).toEqual(['node-c0r3gr0up001', 'node-ch3ck0ut0001', 'node-ch3ck1n00001']);
    concuerda(m, doc);
    // Already at the front: nothing.
    await un(() => m.menu.ordenar('node-ch3ck1n00001', 'frente'));
    expect(m.cambios).toHaveLength(1);
    await deshacer(m);
    expect(m.cambios.at(-1)).toBe(leido);
    concuerda(m, doc);
    // From the read map: Check-out to the back.
    await un(() => m.menu.ordenar('node-ch3ck0ut0001', 'fondo'));
    expect(ids(m.actual()).slice(2, 5)).toEqual(['node-c0r3gr0up001', 'node-ch3ck0ut0001', 'node-ch3ck1n00001']);
    expect(ids(m.actual()).filter((i) => !i!.startsWith('node-ch3ck'))).toEqual(ids(leido).filter((i) => !i!.startsWith('node-ch3ck')));
    concuerda(m, doc);
    await deshacer(m);
    expect(m.cambios.at(-1)).toBe(leido);
    concuerda(m, doc);
  });

  it('the context pad: link, delete, front, back on a box; no link on a label; delete only on a link', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const entradas = async (id: string): Promise<string[]> => {
      await un(() => m.seleccion.select(m.el(id) as never));
      return [...container.querySelectorAll('.djs-context-pad.open button.entry')].map((b) => b.getAttribute('aria-label')!);
    };
    expect(await entradas('node-ch3ck1n00001')).toEqual(['Link to another box', 'Delete', 'Bring to front', 'Send to back']);
    expect(await entradas('node-n0t3l4b3l001')).toEqual(['Delete', 'Bring to front', 'Send to back']);
    expect(await entradas('link-1n2out000001')).toEqual(['Delete']);
  });
});

describe('names in place (#808, RM-02 § 2.2)', () => {
  it('a name counts as pending only while it holds a change to write (#1046)', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    /** Types `texto` over the name of `id`, without committing it. */
    const teclear = async (id: string, texto: string): Promise<void> => {
      await un(() => m.seleccion.select(m.el(id) as never));
      await act(async () => m.handle.renombrar());
      expect(hayBorradorPendiente(), 'opened, not changed').toBe(false);
      await reescribir(texto);
    };
    const reescribir = async (texto: string): Promise<void> => {
      const caja = container.querySelector<HTMLElement>('.djs-direct-editing-content')!;
      (caja as unknown as { innerText: string }).innerText = texto;
      await act(async () => { caja.dispatchEvent(new InputEvent('input', { bubbles: true })); });
    };
    await teclear('node-pl4nn1ng0001', 'Plan the season TYPED');
    expect(hayBorradorPendiente()).toBe(true);
    expect(hayBorradorDeMapa(), 'an undo must not draw the map over it (#1164)').toBe(true);
    await reescribir('Plan the season');
    expect(hayBorradorPendiente(), 'typed back').toBe(false);
    await escribir('Other', 'Escape');
    expect(hayBorradorPendiente()).toBe(false);
    expect(m.cambios).toHaveLength(0);

    await teclear('node-pl4nn1ng0001', 'Plan the season TYPED');
    await escribir('Plan the season TYPED');
    expect(hayBorradorPendiente()).toBe(false);
    expect(nodoDe(m.actual(), 'node-pl4nn1ng0001').name).toBe('Plan the season TYPED');

    // An emptied label is not written, so there is nothing pending.
    await teclear('node-n0t3l4b3l001', '');
    expect(hayBorradorPendiente()).toBe(false);
    await reescribir('Season 2027');
    expect(hayBorradorPendiente()).toBe(true);
    // The canvas gone with the name open leaves no mark behind.
    await act(async () => root.render(null));
    expect(hayBorradorPendiente()).toBe(false);
  });

  it('Enter on the label → "Season 2027"; Esc keeps the old text; F2 on Check-in → "Arrivals", target kept', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.seleccion.select(m.el('node-n0t3l4b3l001') as never));
    await tecla(m, 'Enter');
    await escribir('Season 2027');
    expect(nodoDe(m.actual(), 'node-n0t3l4b3l001').name).toBe('Season 2027');
    expect(serializeMap(m.actual())).toContain('"name": "Season 2027"');
    concuerda(m, doc);
    await tecla(m, 'Enter');
    await escribir('Other', 'Escape');
    // Committed empty, a label keeps its text.
    await tecla(m, 'Enter');
    await escribir('');
    expect(m.cambios).toHaveLength(1);
    await un(() => m.seleccion.select(m.el('node-ch3ck1n00001') as never));
    // Enter on a node with a target is #796's (opening it): nothing yet.
    await tecla(m, 'Enter');
    expect(container.querySelector('.djs-direct-editing-parent')?.getAttribute('style') ?? 'display: none').toContain('display: none');
    await tecla(m, 'F2');
    // It starts from the target's name, which is not stored unless changed.
    expect((container.querySelector('.djs-direct-editing-content') as unknown as { innerText: string }).innerText).toBe('Check-in');
    await escribir('Arrivals');
    expect(nodoDe(m.actual(), 'node-ch3ck1n00001')).toEqual({ ...nodoDe(leido, 'node-ch3ck1n00001'), name: 'Arrivals' });
    concuerda(m, doc);
    // Committed empty, a process loses its own name and shows its target's again.
    await act(async () => m.handle.renombrar());
    await escribir('');
    expect(nodoDe(m.actual(), 'node-ch3ck1n00001')).toEqual(nodoDe(leido, 'node-ch3ck1n00001'));
    await deshacer(m);
    await deshacer(m);
    await deshacer(m);
    expect(m.cambios.at(-1)).toBe(leido);
  });

  it('a double-click edits a group; the target name is never copied in when left unchanged', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    await un(() => m.eventos.fire('element.dblclick', { element: m.el('node-c0r3gr0up001') }));
    await escribir('Stay');
    expect(nodoDe(m.actual(), 'node-c0r3gr0up001').name).toBe('Stay');
    await un(() => m.seleccion.select(m.el('node-ch3ck0ut0001') as never));
    await tecla(m, 'F2');
    await escribir('Check-out');
    expect(m.cambios).toHaveLength(1);
  });
});

/** The undo stack's position (`CommandStack._stackIdx`). */
const posicion = (pila: CommandStack): number => (pila as unknown as { _stackIdx: number })._stackIdx;

/** Uncaught errors and `console.error` calls from now on (the array fills as they come). */
function vigilarErrores(): string[] {
  const errores: string[] = [];
  window.addEventListener('error', (e) => { errores.push(String(e.error ?? e.message)); });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errores.push(args.map(String).join(' ')); });
  return errores;
}

const LIMITE = 2 * 1024 * 1024;
const LIMITE_ID = 'map-l1m1t0000001';
/** A map whose file is exactly 2 MiB written compactly: a group with two linked boxes and an unknown field padding it. */
function documentoAlLimite(libres = 0): ProjectDocument {
  const base = {
    formatVersion: 1, id: LIMITE_ID, name: 'Limit', revision: 1,
    nodes: [
      { id: 'node-gr0up0000001', kind: 'group', x: 0, y: 0, width: 600, height: 300 },
      { id: 'node-n1ne00000001', kind: 'process', name: 'Nine', parent: 'node-gr0up0000001', x: 40, y: 40, width: 160, height: 60 },
      { id: 'node-t3n000000001', kind: 'process', name: 'Ten', parent: 'node-gr0up0000001', x: 400, y: 40, width: 160, height: 60 },
    ],
    links: [{ id: 'link-n1n3t3n00001', kind: 'flow', from: 'node-n1ne00000001', to: 'node-t3n000000001' }],
  };
  let relleno = LIMITE - 600;
  let texto = '';
  for (;;) {
    texto = JSON.stringify({ ...base, pad: 'x'.repeat(relleno) });
    if (texto.length === LIMITE - libres) break;
    relleno += LIMITE - libres - texto.length;
  }
  const leido = readMap(LIMITE_ID, texto);
  if (!('map' in leido)) throw new Error(leido.problem);
  return { ...hotelWithMapsDocument(), maps: [leido.map] };
}

describe('focus after palette and context pad actions (#808 QA)', () => {
  const svgActivo = (m: Montado): boolean => document.activeElement === m.svg;
  const tick = (): Promise<void> => act(async () => { await Promise.resolve(); });
  const enFoco = async (key: string, extra: KeyboardEventInit = {}): Promise<void> => {
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })); });
  };
  const cmdZ = { ctrlKey: true, metaKey: true };

  it('a keyboard create from the palette leaves the focus on the canvas: Delete removes the new box, ⌘Z brings it back', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const boton = container.querySelector<HTMLButtonElement>('.djs-palette button.lila-mapa-process')!;
    boton.focus();
    await act(async () => { boton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    await tick();
    expect(svgActivo(m)).toBe(true);
    const n = (m.actual().nodes.length);
    await enFoco('Delete');
    expect(m.actual().nodes.length).toBe(n - 1);
    await enFoco('z', cmdZ);
    expect(m.actual().nodes.length).toBe(n);
  });

  it('a palette drag gives the canvas the focus; ⌘Z undoes the drop', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const boton = container.querySelector<HTMLButtonElement>('.djs-palette button.lila-mapa-group')!;
    boton.focus();
    await act(async () => { boton.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true })); });
    await tick();
    expect(svgActivo(m)).toBe(true);
    await un(() => m.handle.diagrama()!.get<{ cancel(): void }>('dragging').cancel());
    await soltarNodo(m, 'group', { x: 200, y: 680 });
    expect(m.cambios).toHaveLength(1);
    await enFoco('z', cmdZ);
    expect(m.pila.canUndo()).toBe(false);
  });

  it('after the context pad ▲ and Delete the canvas has the focus and ⌘Z undoes each', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    for (const clase of ['lila-mapa-al-frente', 'lila-mapa-borrar']) {
      await un(() => m.seleccion.select(m.el('node-ch3ck1n00001') as never));
      const boton = container.querySelector<HTMLButtonElement>(`.djs-context-pad button.${clase}`)!;
      boton.focus();
      await act(async () => { boton.click(); });
      await tick();
      expect(svgActivo(m), clase).toBe(true);
      expect(m.pila.canUndo(), clase).toBe(true);
      await enFoco('z', cmdZ);
      expect(m.pila.canUndo(), clase).toBe(false);
    }
  });

  it('a label from the palette keeps the focus in its name editor', async () => {
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const boton = container.querySelector<HTMLButtonElement>('.djs-palette button.lila-mapa-label')!;
    await act(async () => { boton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    await tick();
    // jsdom cannot focus a contenteditable; what matters is that the canvas did not take it from the editor.
    expect(m.handle.diagrama()!.get<{ isActive(): boolean }>('directEditing').isActive()).toBe(true);
    expect(svgActivo(m)).toBe(false);
  });
});

describe('at the 2 MiB limit (#808 QA, RM-02 § 2.1)', () => {
  it('the fixture is exactly 2 MiB and one more digit does not fit', () => {
    const mapa = documentoAlLimite().maps![0]!;
    expect(new TextEncoder().encode(serializeMap(mapa)).length).toBe(LIMITE);
    expect(() => serializeMap({ ...mapa, nodes: mapa.nodes.map((n, i) => (i === 1 ? { ...(n as MapNode), width: 1160 } : n)) })).toThrow(/LILA-MAP-LIMIT|2097152/);
  });

  it('create (drag and keyboard, box and label), link, resize, move and bend are refused before they run: nothing written, nothing on the stack, no error', async () => {
    const errores = vigilarErrores();
    const doc = documentoAlLimite();
    const m = await montar(doc, LIMITE_ID);
    const dragging = m.handle.diagrama()!.get<{ setOptions(o: object): void; hover(e: object): void; move(e: object): void; end(): void; cancel(): void }>('dragging');
    const create = m.handle.diagrama()!.get<{ start(e: object, shape: unknown): void }>('create');
    const evento = (x: number, y: number) => ({ x, y, clientX: x, clientY: y, button: 0, type: 'mousemove', preventDefault() {}, stopPropagation() {} });
    dragging.setOptions({ manual: true });
    for (const kind of ['process', 'group', 'label'] as const) {
      await un(() => {
        create.start(evento(900, 600), m.paleta.figura(kind));
        dragging.hover({ element: raiz(m), gfx: m.svg });
        dragging.move(evento(900, 600));
        dragging.move(evento(910, 610));
        dragging.end();
      });
      expect(container.querySelector('.djs-direct-editing-content'), kind).toBeNull();
      expect(m.reglas.allowed('shape.create', { shape: m.paleta.figura(kind), target: raiz(m), position: { x: 900, y: 600 } }), kind).toBe(false);
      await act(async () => { container.querySelector<HTMLButtonElement>(`.djs-palette button.lila-mapa-${kind}`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    }
    expect(await enlazar(m, 'node-t3n000000001', 'node-n1ne00000001')).toBe(false);
    const contexto: Record<string, unknown> = { shape: m.el('node-n1ne00000001'), direction: 'e' };
    await un(() => { m.eventos.fire('resize.start', { context: contexto }); m.eventos.fire('resize.move', { context: contexto, dx: 1000, dy: 0 }); m.eventos.fire('resize.end', { context: contexto }); });
    await un(() => m.modeling.resizeShape(m.el('node-n1ne00000001'), { x: 40, y: 40, width: 1160, height: 60 }));
    await soltar(m, ['node-n1ne00000001'], { x: 1000, y: 0 });
    const enlace = m.el('link-n1n3t3n00001');
    await un(() => m.modeling.updateWaypoints(enlace, [enlace.waypoints![0]!, { x: 300, y: 200 }, enlace.waypoints!.at(-1)!]));
    expect(m.cambios).toEqual([]);
    expect(m.pila.canUndo()).toBe(false);
    expect(errores).toEqual([]);
    // What keeps the same length still fits: a move by +10 (40 → 50).
    expect(await soltar(m, ['node-n1ne00000001'], { x: 10, y: 0 })).toBe(true);
    expect(nodoDe(m.actual(), 'node-n1ne00000001').x).toBe(50);
    expect(new TextEncoder().encode(serializeMap(m.actual())).length).toBe(LIMITE);
  });

  it('a new label whose typed name would not fit is not created; a short one is (QA round 2)', async () => {
    const errores = vigilarErrores();
    const m = await montar(documentoAlLimite(200), LIMITE_ID);
    await un(() => m.eventos.fire('create.end', { x: 900, y: 600, context: { shape: m.paleta.figura('label'), target: raiz(m), canExecute: true } }));
    await escribir('x'.repeat(400));
    expect(m.cambios).toEqual([]);
    expect(m.pila.canUndo()).toBe(false);
    // Inside the group the node also carries `parent`: a name that fits on the root does not fit there.
    const antes = m.cambios.length;
    await un(() => m.eventos.fire('create.end', { x: 300, y: 200, context: { shape: m.paleta.figura('label'), target: m.el('node-gr0up0000001'), canExecute: true } }));
    await escribir('x'.repeat(95));
    expect(m.cambios.length).toBe(antes);
    await un(() => m.eventos.fire('create.end', { x: 900, y: 600, context: { shape: m.paleta.figura('label'), target: raiz(m), canExecute: true } }));
    await escribir('Note');
    expect((m.cambios.at(-1)!.nodes.at(-1) as MapNode).name).toBe('Note');
    expect(new TextEncoder().encode(serializeMap(m.actual())).length).toBeLessThanOrEqual(LIMITE);
    expect(errores).toEqual([]);
  });
});

describe('bend points never leave the link undrawn (#808 QA, RM-02 § 8.2)', () => {
  it('a bend on Check-out\'s centre is refused; a bend where it already is writes nothing', async () => {
    const doc = hotelWithMapsDocument();
    const m = await montar(doc, HOTEL_MAP_ID);
    const enlace = m.el('link-1n2out000001');
    const [s, e] = [enlace.waypoints![0]!, enlace.waypoints!.at(-1)!];
    await un(() => m.modeling.updateWaypoints(enlace, [s, { x: 400.4, y: 269.8 }, e]));
    expect(m.cambios).toEqual([]);
    expect(m.pila.canUndo()).toBe(false);
    await un(() => m.modeling.updateWaypoints(enlace, [s, e]));
    expect(m.pila.canUndo()).toBe(false);
    await un(() => m.modeling.updateWaypoints(enlace, [s, { x: 280, y: 230 }, e]));
    expect(m.cambios).toHaveLength(1);
    const w = enlace.waypoints!;
    await un(() => m.modeling.updateWaypoints(enlace, [w[0]!, { x: 280.2, y: 229.6 }, w[2]!]));
    expect(m.cambios).toHaveLength(1);
    concuerda(m, doc);
  });

  it('the palette Link tool raises no error', async () => {
    const errores = vigilarErrores();
    const m = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    const boton = container.querySelector<HTMLButtonElement>('.djs-palette button.lila-mapa-enlace')!;
    await act(async () => { boton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
    await un(() => m.handle.diagrama()!.get<{ cancel(): void }>('dragging').cancel());
    expect(errores).toEqual([]);
  });
});

describe('activation of a targeted process box (#796, RM-02 § 5)', () => {
  const editando = (): boolean => !(container.querySelector('.djs-direct-editing-parent')?.getAttribute('style') ?? 'display: none').includes('display: none');

  it('double-click or Enter on a targeted box activates it; F2 still edits its name; other nodes keep editing in place', async () => {
    const doc = hotelWithMapsDocument();
    const activados: string[] = [];
    const m = await montar(doc, HOTEL_MAP_ID, (nodo) => activados.push(nodo.id));
    await un(() => m.eventos.fire('element.dblclick', { element: m.el('node-b4ck0ff1c301') }));
    expect(activados).toEqual(['node-b4ck0ff1c301']);
    expect(editando()).toBe(false);
    await un(() => m.seleccion.select(m.el('node-ch3ck1n00001') as never));
    await tecla(m, 'Enter');
    expect(activados).toEqual(['node-b4ck0ff1c301', 'node-ch3ck1n00001']);
    expect(editando()).toBe(false);
    await tecla(m, 'F2');
    expect(editando()).toBe(true);
    // While a name is edited, nothing activates.
    await un(() => m.eventos.fire('element.dblclick', { element: m.el('node-ch3ck1n00001') }));
    expect(activados).toHaveLength(2);
    await escribir('', 'Escape');
    // The placeholder, a group and the label: no activation; the double-click edits their text.
    for (const id of ['node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-n0t3l4b3l001']) {
      await un(() => m.eventos.fire('element.dblclick', { element: m.el(id) }));
      expect(editando()).toBe(true);
      await escribir('', 'Escape');
    }
    expect(activados).toHaveLength(2);
    expect(m.cambios).toHaveLength(0);
  });

  it('an unresolved target is still handed up (the shell says what is missing); nothing is written', async () => {
    const doc = hotelWithMapsDocument('broken');
    const activados: MapNode[] = [];
    const m = await montar(doc, 'map-br0k3nr3fs01', (nodo) => activados.push(nodo));
    await un(() => m.eventos.fire('element.dblclick', { element: m.el('node-m1ss1ngm4p01') }));
    expect(activados.map((n) => n.kind === 'process' ? n.target : undefined)).toEqual([{ map: 'map-n3w3rf0rm4t1' }]);
    expect(m.cambios).toHaveLength(0);
  });
});

describe('the shell\'s request after the load (#796, QA of #857)', () => {
  it('under StrictMode (two mounts) the node is selected and the canvas focused; a new request applies again', async () => {
    const doc = hotelWithMapsDocument();
    const ref = createRef<MapCanvasHandle>();
    const seleccion: (readonly string[])[] = [];
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const dibujar = (pedido: { nodo?: string; enfocar?: boolean }): React.JSX.Element => (
      <StrictMode>
        <MapCanvas ref={ref} documento={doc} mapa={leido} canvas="light" tema={1} onCambio={() => {}} onSeleccion={(ids) => seleccion.push(ids)} pedido={pedido} />
      </StrictMode>
    );
    await act(async () => root.render(dibujar({ nodo: 'node-b1ll1ng00001', enfocar: true })));
    const d = ref.current!.diagrama()!;
    expect(d.get<Selection>('selection').get().map((el) => (el as { id: string }).id)).toEqual(['n:node-b1ll1ng00001']);
    expect(seleccion.at(-1)).toEqual(['node-b1ll1ng00001']);
    expect(container.querySelector('.djs-container')!.contains(document.activeElement)).toBe(true);
    await act(async () => root.render(dibujar({ nodo: 'node-ch3ck0ut0001' })));
    expect(ref.current!.diagrama()!.get<Selection>('selection').get().map((el) => (el as { id: string }).id)).toEqual(['n:node-ch3ck0ut0001']);
  });
});

describe('ids variant (#762)', () => {
  it('a node created in map `constructor` is appended after `constructor`; "__proto__" and "10" still follow links', async () => {
    const doc = hotelWithMapsDocument('ids');
    const m = await montar(doc, 'constructor');
    await soltarNodo(m, 'process', { x: 400, y: 300 });
    const texto = serializeMap({ ...m.actual(), revision: 2 });
    expect(ids(m.actual())[0]).toBe('constructor');
    expect(ids(m.actual())[1]).toMatch(ID_NODO);
    expect(texto).toMatch(/"links": \[\],\n {2}"__proto__": \{\n {4}"polluted": true\n {2}\},\n {2}"10": "ten"\n\}\n$/);
    expect(texto.slice(0, texto.indexOf('"nodes"'))).toBe(CONSTRUCTOR_MAP.slice(0, CONSTRUCTOR_MAP.indexOf('"nodes"')).replace('"revision": 1', '"revision": 2'));
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Property test: random gesture sequences, every state valid.

/** A small deterministic PRNG (mulberry32). */
function azar(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A warning's identity: the code and the item (a geometric W-MAPA-ENLACE is a display state, § 8.2). */
const clave = (w: MapWarning): string => `${w.code} ${w.node ?? ''} ${w.link ?? ''} ${w.parent ?? ''}`;

describe('random gesture sequences (#808): every state reads back clean and adds no lint warning', () => {
  it('300 sequences of 10 gestures over Hotel, Broken references, Constructor and a map at the 2 MiB limit', async () => {
    const r = azar(808);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const fuentes: [ProjectDocument, string][] = [
      [hotelWithMapsDocument(), HOTEL_MAP_ID], [hotelWithMapsDocument('broken'), BROKEN_ID], [hotelWithMapsDocument('ids'), 'constructor'],
      [documentoAlLimite(), LIMITE_ID],
    ];
    const errores = vigilarErrores();
    let m: Montado | undefined;
    const efectivos = new Map<string, number>();
    for (let secuencia = 0; secuencia < 300; secuencia++) {
      const [doc, id] = fuentes[secuencia % fuentes.length]!;
      // A fresh read of the same map (new arrays: `MapCanvas` reloads it with a new history).
      const original = mapaDe(doc, id);
      const leido = { ...original, nodes: [...original.nodes], links: [...original.links] };
      if (m === undefined) m = await montar(conMapa(doc, leido), id);
      else await act(async () => root.render(<MapCanvas ref={{ current: null }} documento={doc} mapa={leido} canvas="light" tema={1} onCambio={(x) => m!.cambios.push(x)} />));
      const mm = m;
      mm.cambios.push(leido);
      const handle = mm.pila;
      const antes = new Set(lintMaps(conMapa(doc, leido)).filter((w) => w.map === id).map(clave));
      let previas = antes;
      const figuras = (): Elemento[] => (mm.registro.getAll() as unknown as Elemento[]).filter((e) => e.nodo !== undefined);
      const conexiones = (): Elemento[] => (mm.registro.getAll() as unknown as Elemento[]).filter((e) => e.waypoints !== undefined);
      const punto = (): { x: number; y: number } => ({ x: Math.round(r() * 900) - 50, y: Math.round(r() * 700) - 50 });
      const grupoOraiz = (): Elemento => { const gs = figuras().filter((f) => f.nodo!.kind === 'group'); return gs.length > 0 && r() < 0.6 ? pick(gs) : raiz(mm); };
      for (let paso = 0; paso < 10; paso++) {
        const gesto = pick(['crear', 'crear', 'mover', 'anidar', 'redimensionar', 'enlazar', 'enlazar', 'codo', 'borrar', 'frente', 'nombre', 'deshacer', 'deshacer', 'rehacer']);
        const fs = figuras();
        const cs = conexiones();
        const n0 = mm.cambios.length;
        const i0 = posicion(handle);
        if (gesto === 'crear') await soltarNodo(mm, pick(['group', 'process'] as const), punto(), r() < 0.5 && fs.length > 0 ? pick(fs) : undefined);
        else if (gesto === 'mover' && fs.length > 0) await soltar(mm, [idNodo(pick(fs))], { x: Math.round(r() * 200) - 100, y: Math.round(r() * 200) - 100 });
        else if (gesto === 'anidar' && fs.length > 0) { const f = pick(fs); const c = punto(); await soltar(mm, [idNodo(f)], { x: c.x - f.x, y: c.y - f.y }, grupoOraiz(), c); }
        else if (gesto === 'redimensionar' && fs.length > 0) {
          const f = pick(fs);
          const caja = { x: f.x + Math.round(r() * 40) - 20, y: f.y + Math.round(r() * 40) - 20, width: Math.max(1, f.width + Math.round(r() * 120) - 60), height: Math.max(1, f.height + Math.round(r() * 80) - 40) };
          if (mm.reglas.allowed('shape.resize', { shape: f, newBounds: caja }) !== false) await un(() => mm.modeling.resizeShape(f, caja));
        } else if (gesto === 'enlazar' && fs.length > 1) await enlazar(mm, idNodo(pick(fs)), idNodo(pick(fs)));
        else if (gesto === 'codo' && cs.length > 0) {
          const c = pick(cs);
          const w = c.waypoints!;
          const nuevos = r() < 0.3 && w.length > 2 ? [w[0]!, w.at(-1)!] : [w[0]!, ...w.slice(1, -1), punto(), w.at(-1)!];
          await un(() => mm.modeling.updateWaypoints(c, nuevos));
        } else if (gesto === 'borrar' && fs.length + cs.length > 0) await un(() => mm.modeling.removeElements([pick([...fs, ...cs])]));
        else if (gesto === 'frente' && fs.length > 0) await un(() => mm.menu.ordenar(idNodo(pick(fs)), r() < 0.5 ? 'frente' : 'fondo'));
        else if (gesto === 'nombre' && fs.length > 0) {
          await un(() => mm.seleccion.select(pick(fs) as never));
          await act(async () => mm.handle.renombrar());
          await escribir(pick(['', 'Renamed', 'Línea\nsegunda', '  ']));
        } else if (gesto === 'deshacer' && handle.canUndo()) await un(() => handle.undo());
        else if (gesto === 'rehacer' && handle.canRedo()) await un(() => handle.redo());

        if (mm.cambios.length > n0) efectivos.set(gesto, (efectivos.get(gesto) ?? 0) + 1);
        // No uncaught error; the stack moves exactly when the map changes (no empty command).
        expect(errores.splice(0), `${secuencia}/${paso} ${gesto}`).toEqual([]);
        expect(posicion(handle) !== i0, `${secuencia}/${paso} ${gesto}: stack moved without a change, or a change off the stack`).toBe(mm.cambios.length > n0);
        const mapa = mm.actual();
        const leidoDeNuevo = readMap(mapa.id, serializeMap(mapa));
        expect('map' in leidoDeNuevo, `${secuencia}/${paso} ${gesto}: ${'problem' in leidoDeNuevo ? leidoDeNuevo.problem : ''}`).toBe(true);
        const geometria = mapGeometry(mapa);
        const ahora = lintMaps(conMapa(doc, mapa)).filter((w) => w.map === id);
        const nuevos = ahora.filter((w) => !antes.has(clave(w)))
          // A link left with nothing to draw by a move is a display state (§ 8.2), never an end gone.
          .filter((w) => !(w.code === 'W-MAPA-ENLACE' && geometria.links.some(({ link, path }) => link.id === w.link && 'notDrawn' in path && path.notDrawn !== 'end')));
        expect(nuevos.map(clave), `${secuencia}/${paso} ${gesto}`).toEqual([]);
        // A gesture on a link never leaves it undrawn (§ 8.2).
        if (gesto === 'codo') expect(ahora.map(clave).filter((w) => !previas.has(w)), `${secuencia}/${paso} codo`).toEqual([]);
        previas = new Set(ahora.map(clave));
        concuerda(mm, doc);
      }
    }
    // Every gesture changed the map many times (not only refusals).
    expect([...efectivos.keys()].sort()).toEqual(['anidar', 'borrar', 'codo', 'crear', 'deshacer', 'enlazar', 'frente', 'mover', 'nombre', 'redimensionar', 'rehacer']);
    for (const [gesto, veces] of efectivos) expect(veces, gesto).toBeGreaterThan(20);
  }, 240_000);
});

function idNodo(f: Elemento): string { return f.id.slice(2); }

describe('a 500-node map (#808)', () => {
  it('create, nest, resize, link, bend, front, rename and delete each stay well under a second', async () => {
    const nodes: MapNode[] = [{ id: 'node-gr0up0000001', kind: 'group', x: -20, y: -20, width: 5100, height: 2100 }];
    for (let i = 0; i < 499; i++) {
      nodes.push({ id: `node-n${String(i).padStart(11, '0')}`, kind: 'process', name: `P ${i}`, x: (i % 25) * 200, y: Math.floor(i / 25) * 100, width: 160, height: 60, parent: 'node-gr0up0000001' });
    }
    const links: MapLink[] = nodes.slice(2).map((n, i) => ({ id: `link-l${String(i).padStart(11, '0')}`, kind: 'flow', from: nodes[i + 1]!.id, to: n.id }));
    const mapa: MapDocument = { formatVersion: 1, id: 'map-qu1n13nt0s01', name: 'Large', revision: 1, nodes, links };
    const doc = { ...hotelWithMapsDocument(), maps: [mapa] };
    const m = await montar(doc, mapa.id);
    const medir = async (f: () => Promise<unknown>): Promise<number> => { const t = performance.now(); await f(); return performance.now() - t; };
    const tiempos = [
      await medir(() => soltarNodo(m, 'process', { x: 5300, y: 300 })),
      await medir(() => soltar(m, [nodes[250]!.id], { x: 5200, y: 0 }, raiz(m), { x: 5300, y: 1030 })),
      await medir(() => un(() => m.modeling.resizeShape(m.el(nodes[100]!.id), { x: (99 % 25) * 200, y: 300, width: 180, height: 60 }))),
      await medir(() => enlazar(m, nodes[1]!.id, nodes[499]!.id)),
      await medir(async () => { const c = m.el(links[10]!.id); await un(() => m.modeling.updateWaypoints(c, [c.waypoints![0]!, { x: 3000, y: 3000 }, c.waypoints!.at(-1)!])); }),
      await medir(() => un(() => m.menu.ordenar(nodes[3]!.id, 'frente'))),
      await medir(async () => { await un(() => m.seleccion.select(m.el(nodes[7]!.id) as never)); await act(async () => m.handle.renombrar()); await escribir('Seven'); }),
      await medir(() => un(() => m.modeling.removeElements([m.el('node-gr0up0000001')]))),
      await medir(() => un(() => m.pila.undo())),
    ];
    expect(m.cambios).toHaveLength(9);
    // jsdom is far slower than the page; the bound catches a blow-up.
    for (const t of tiempos) expect(t).toBeLessThan(1_000);
  }, 60_000);
});

describe('object nodes (RM-07 §§ 3, 4.2; #1154)', () => {
  it('are drawn, never an end of a link, and unchanged when a process box moves', async () => {
    const doc = mapKindsHotel();
    const m = await montar(doc, APPLICATIONS_MAP_ID);
    concuerda(m, doc);
    expect(await enlazar(m, 'node-ch3ck1n00001', 'node-pay000000001')).toBe(false);
    expect(await enlazar(m, 'node-pay000000001', 'node-ch3ck1n00001')).toBe(false);
    expect(m.reglas.allowed('connection.start', { source: m.el('node-pay000000001') })).toBe(false);
    expect(Object.keys(m.menu.getContextPadEntries(m.el('node-pay000000001')))).toEqual(['mapa-borrar', 'mapa-al-frente', 'mapa-al-fondo']);
    expect(m.cambios).toEqual([]);
    expect(await soltar(m, ['node-ch3ck1n00001'], { x: 0, y: 20 })).toBe(true);
    const leido = mapaDe(doc, APPLICATIONS_MAP_ID);
    expect(m.actual().nodes.map((n, i) => n === leido.nodes[i])).toEqual([true, false, true, true, true]);
    expect(m.actual().kind).toBe('applications');
  });

  it('a new one is 180 × 72', () => {
    expect(nodoNuevo('object')).toMatchObject({ kind: 'object', width: 180, height: 72 });
  });
});

describe('object boxes are modelled as process boxes, without links (#1165)', () => {
  const PAY = 'node-pay000000001';
  const abrir = async (onObjeto?: (destino: unknown) => void): Promise<Montado> => {
    const doc = mapKindsHotel();
    if (onObjeto === undefined) return montar(doc, APPLICATIONS_MAP_ID);
    const ref = createRef<MapCanvasHandle>();
    await act(async () => root.render(<MapCanvas ref={ref} documento={doc} mapa={mapaDe(doc, APPLICATIONS_MAP_ID)} canvas="light" tema={1} onCambio={() => {}} onObjeto={onObjeto} />));
    const d = ref.current!.diagrama()!;
    const registro = d.get<ElementRegistry>('elementRegistry');
    return { handle: ref.current!, seleccion: d.get<Selection>('selection'), eventos: d.get<EventBus>('eventBus'), svg: container.querySelector<SVGSVGElement>('.djs-container svg')!, el: (i: string) => registro.get(`n:${i}`) as unknown as Elemento } as Montado;
  };

  it('the link tool starts on none and reaches none', async () => {
    const m = await abrir();
    expect(m.reglas.allowed('connection.start', { source: m.el(PAY) })).toBe(false);
    expect(await enlazar(m, 'node-ch3ck1n00001', PAY)).toBe(false);
    expect(await enlazar(m, PAY, 'node-ch3ck1n00001')).toBe(false);
    expect(Object.keys(m.menu.getContextPadEntries(m.el(PAY)))).not.toContain('mapa-enlazar');
  });

  it('resize, delete and undo, as a process box', async () => {
    const m = await abrir();
    await un(() => m.modeling.resizeShape(m.el(PAY), { x: 560, y: 44, width: 200, height: 80 }));
    expect(nodoDe(m.actual(), PAY)).toMatchObject({ width: 200, height: 80 });
    await un(() => m.modeling.removeElements([m.el(PAY)]));
    expect(ids(m.actual())).not.toContain(PAY);
    await deshacer(m);
    expect(ids(m.actual())).toContain(PAY);
  });

  it('F2, Enter and double-click on a box whose object is unknown or a person open an empty name: never its id (§ 19)', async () => {
    for (const target of [{ type: 'person', object: 'person-ana' }, { type: 'ship', object: 'ship-1' }, { type: 'system', object: 'system-gone' }]) {
      const base = mapKindsHotel();
      const caja = { id: 'constructor', kind: 'object', x: 0, y: 300, width: 180, height: 72, target } as const;
      const doc = { ...base, maps: base.maps!.map((mapa) => (mapa.id === APPLICATIONS_MAP_ID ? { ...mapa, nodes: [...mapa.nodes, caja] } : mapa)) };
      const m = await montar(doc, APPLICATIONS_MAP_ID);
      await un(() => m.seleccion.select(m.el('constructor')));
      const abrirCon = [() => tecla(m, 'F2'), () => tecla(m, 'Enter'), () => un(() => m.eventos.fire('element.dblclick', { element: m.el('constructor') }))];
      for (const abre of abrirCon) {
        await abre();
        const editor = container.querySelector<HTMLElement>('.djs-direct-editing-content')!;
        expect(editor.innerText ?? editor.textContent, target.type).toBe('');
        await escribir('', 'Escape');
      }
      expect(m.cambios).toEqual([]);
      await act(async () => root.unmount());
      root = createRoot(container);
    }
  });

  it('Enter and double-click hand up the target; F2 renames; without the handler they edit the name', async () => {
    const abiertos: unknown[] = [];
    const m = await abrir((d) => abiertos.push(d));
    await un(() => m.seleccion.select(m.el(PAY)));
    await tecla(m, 'Enter');
    await un(() => m.eventos.fire('element.dblclick', { element: m.el(PAY) }));
    expect(abiertos).toEqual([{ type: 'system', object: PAYMENT_GATEWAY }, { type: 'system', object: PAYMENT_GATEWAY }]);
    expect(container.querySelector('.djs-direct-editing-content')).toBeNull();
    await tecla(m, 'F2');
    expect((container.querySelector('.djs-direct-editing-content') as HTMLElement).innerText).toBe('Payment gateway');
    await act(async () => root.unmount());
    root = createRoot(container);
    const sin = await abrir();
    await un(() => sin.seleccion.select(sin.el(PAY)));
    await tecla(sin, 'Enter');
    await escribir('Till');
    expect(nodoDe(sin.actual(), PAY)).toMatchObject({ name: 'Till', target: { object: PAYMENT_GATEWAY } });
  });
});

describe('the object tools and their placement (#1166)', () => {
  const catalogoDe = (doc: ProjectDocument): CatalogoPanel => ({ objetos: doc.catalog ?? [], conCatalogo: true, crear: async () => null, adoptar: async () => null });
  const herramientas = (): string[] => [...container.querySelectorAll('.djs-palette [class*="lila-mapa-objeto-"]')].map((b) => b.textContent!);
  const conClase = (doc: ProjectDocument, kind: string | undefined): MapDocument => {
    const { kind: _clase, ...mapa } = mapaDe(doc, APPLICATIONS_MAP_ID);
    return kind === undefined ? mapa as MapDocument : { ...mapa, kind } as MapDocument;
  };
  const abrir = (doc = mapKindsHotel()) => montar(doc, APPLICATIONS_MAP_ID, undefined, catalogoDe(doc));
  const nuevas = (m: Montado, antes: number): MapNode[] => sinFallos(m.actual()).slice(antes);
  const pisa = (a: MapNode, b: MapNode): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  const colocar = async (m: Montado, type: string, lista: readonly string[]): Promise<string | null> => {
    let dicho: string | null = null;
    await un(() => { dicho = m.paleta.colocar(type, lista); });
    return dicho;
  };

  it('has one tool per type of the kind, follows a change of kind, and none without a kind or a catalog', async () => {
    const doc = mapKindsHotel();
    const catalogo = catalogoDe(doc);
    for (const [kind, esperadas] of [['applications', ['System']], ['documents', ['Document']], ['products', ['Product']], ['data', ['Data entity']], [undefined, []], ['constructor', []], ['applications', ['System']]] as const) {
      await act(async () => root.render(<MapCanvas documento={doc} mapa={conClase(doc, kind)} canvas="light" tema={1} onCambio={() => {}} catalogo={catalogo} />));
      expect(herramientas(), String(kind)).toEqual(esperadas);
    }
    await act(async () => root.render(<MapCanvas documento={doc} mapa={conClase(doc, 'applications')} canvas="light" tema={1} onCambio={() => {}} />));
    expect(herramientas()).toEqual([]);
  });

  it('keeps the wheel over the rail from the canvas, so that a short rail scrolls (200 % zoom)', async () => {
    await abrir();
    const llega = vi.fn();
    container.querySelector('.lienzo-mapa')!.addEventListener('wheel', llega);
    container.querySelector('.lila-mapa-objeto-system')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }));
    expect(llega).not.toHaveBeenCalled();
  });

  it('a document map offers the Document tool, and its picker marks the object on the map', async () => {
    const doc = mapKindsHotel();
    await montar(doc, DOCUMENTS_MAP_ID, undefined, catalogoDe(doc));
    expect(herramientas()).toEqual(['Document']);
    await act(async () => container.querySelector<HTMLButtonElement>('.lila-mapa-objeto-document')!.click());
    expect([...container.querySelectorAll('.selector-varios [role="option"]')].map((o) => o.textContent)).toEqual(['Registration card · on the map']);
    await act(async () => container.querySelector('.selector-varios input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(container.querySelector('.selector-varios')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('.lila-mapa-objeto-document'));
  });

  it('the tools of a canvas that was set aside and comes back open the picker on screen (#1098)', async () => {
    const doc = mapKindsHotel();
    const keeper = createCanvasKeeper();
    const lienzo = <MapCanvas keeper={keeper} documento={doc} mapa={mapaDe(doc, APPLICATIONS_MAP_ID)} canvas="light" tema={1} onCambio={() => {}} catalogo={catalogoDe(doc)} />;
    keeper.showing(APPLICATIONS_MAP_ID);
    await act(async () => root.render(lienzo));
    await act(async () => root.render(null));
    await act(async () => root.render(lienzo));
    await act(async () => container.querySelector<HTMLButtonElement>('.lila-mapa-objeto-system')!.click());
    expect(container.querySelector('.selector-varios')).not.toBeNull();
    keeper.close();
  });

  it('keeps the focus when the second click of a double click on «Add» lands behind the dialog', async () => {
    await abrir();
    await act(async () => container.querySelector<HTMLButtonElement>('.lila-mapa-objeto-system')!.click());
    await act(async () => container.querySelector<HTMLLIElement>('.selector-varios [role="option"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('.selector-varios .primario')!.click());
    expect(container.querySelector('.selector-varios')).toBeNull();
    const detras = document.createElement('button');
    const pulsado = vi.fn();
    detras.addEventListener('click', pulsado);
    container.append(detras);
    const abajo = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 });
    detras.dispatchEvent(abajo);
    detras.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    expect([abajo.defaultPrevented, pulsado.mock.calls.length]).toEqual([true, 0]);
    detras.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(pulsado).toHaveBeenCalledOnce();
    detras.remove();
  });

  it('places both systems as 180 × 72 boxes that cover nothing, in one command', async () => {
    const m = await abrir();
    const antes = sinFallos(m.actual());
    expect(await colocar(m, 'system', [PAYMENT_GATEWAY, PROPERTY_SYSTEM])).toBeNull();
    const puestas = nuevas(m, antes.length);
    expect(puestas.map((n) => [n.kind, n.width, n.height, n.target, n.parent])).toEqual([PAYMENT_GATEWAY, PROPERTY_SYSTEM].map((object) => ['object', 180, 72, { type: 'system', object }, undefined]));
    for (const a of puestas) for (const b of [...antes, ...puestas]) if (a !== b) expect(pisa(a, b), `${a.id} over ${b.id}`).toBe(false);
    expect(m.seleccion.get()).toHaveLength(2);
    concuerda(m, mapKindsHotel());
    const con = serializeMap(m.actual());
    await deshacer(m);
    expect(sinFallos(m.actual())).toHaveLength(antes.length);
    expect(m.pila.canUndo()).toBe(false);
    await rehacer(m);
    expect(serializeMap(m.actual())).toBe(con);
  });

  it('a second grid goes below the first, never on it', async () => {
    const m = await abrir();
    await colocar(m, 'system', [PAYMENT_GATEWAY, PROPERTY_SYSTEM]);
    await colocar(m, 'system', [PAYMENT_GATEWAY, PROPERTY_SYSTEM]);
    const todas = sinFallos(m.actual()).filter((n) => n.kind === 'object');
    for (const a of todas) for (const b of todas) if (a !== b) expect(pisa(a, b)).toBe(false);
  });

  it('places 200 objects in one command, `constructor` among them', async () => {
    const m = await abrir();
    const antes = sinFallos(m.actual()).length;
    const lista = ['constructor', ...Array.from({ length: 199 }, (_, i) => `document-${String(i).padStart(12, '0')}`)];
    expect(await colocar(m, 'document', lista)).toBeNull();
    expect(nuevas(m, antes).map((n) => (n.target as { object: string }).object)).toEqual(lista);
    await deshacer(m);
    expect(sinFallos(m.actual())).toHaveLength(antes);
    expect(m.pila.canUndo()).toBe(false);
  });

  it('over 2,000 nodes places nothing and says why', async () => {
    const doc = mapKindsHotel();
    const base = mapaDe(doc, APPLICATIONS_MAP_ID);
    const lleno = { ...base, nodes: [...base.nodes, ...Array.from({ length: 1999 - base.nodes.length }, (_, i) => ({ ...nodoNuevo('process'), x: i * 200, y: 2000 }))] };
    const m = await montar(conMapa(doc, lleno), APPLICATIONS_MAP_ID, undefined, catalogoDe(doc));
    expect(await colocar(m, 'system', [PAYMENT_GATEWAY, PROPERTY_SYSTEM])).toBe('A map holds at most 2,000 nodes and this one has 1,999: nothing was placed.');
    expect(m.cambios).toEqual([]);
    expect(m.pila.canUndo()).toBe(false);
    expect(await colocar(m, 'system', [PAYMENT_GATEWAY])).toBeNull();
  });

  /** A map with `cajas` for nodes, and the view looking at `vista` (jsdom lays nothing out). */
  const enElBorde = async (cajas: MapNode[], vista: { x: number; y: number }): Promise<Montado> => {
    const doc = mapKindsHotel();
    const mapa = { ...mapaDe(doc, APPLICATIONS_MAP_ID), nodes: cajas };
    const m = await montar(conMapa(doc, mapa), APPLICATIONS_MAP_ID, undefined, catalogoDe(doc));
    const lienzo = m.handle.diagrama()!.get<{ viewbox(caja?: object): object }>('canvas');
    const real = lienzo.viewbox.bind(lienzo);
    vi.spyOn(lienzo, 'viewbox').mockImplementation((caja?: object) => (caja === undefined
      ? { x: vista.x, y: vista.y, width: 800, height: 600, scale: 1, outer: { width: 0, height: 0 } } : real(caja)));
    return m;
  };
  const caja = (x: number, y: number, lado?: number): MapNode => ({ ...nodoNuevo(lado === undefined ? 'process' : 'group'), x, y, ...(lado === undefined ? {} : { width: lado, height: lado }) });
  const L = 1_000_000;

  it.each([
    ['right', L - 200, 0], ['left', -L, 0], ['bottom', 0, L - 100], ['top', 0, -L], ['bottom right', L - 200, L - 200],
  ])('keeps every box within the coordinates at the %s edge, and the map reads back', async (_borde, x, y) => {
    for (const vista of [{ x: x - 20, y: y - 20 }, { x: 3 * L, y: -3 * L }]) {
      const m = await enElBorde([caja(x, y)], vista);
      expect(await colocar(m, 'system', Array.from({ length: 9 }, () => PAYMENT_GATEWAY))).toBeNull();
      const leido = readMap(APPLICATIONS_MAP_ID, serializeMap(m.actual()));
      expect(leido).toHaveProperty('map');
      const todas = sinFallos(m.actual());
      expect(todas).toHaveLength(10);
      for (const a of todas) {
        expect(Math.max(Math.abs(a.x), Math.abs(a.y))).toBeLessThanOrEqual(L);
        for (const b of todas) if (a !== b) expect(pisa(a, b)).toBe(false);
        // Near the content, wherever the view was.
        expect(Math.max(Math.abs(a.x - x), Math.abs(a.y - y))).toBeLessThan(2000);
      }
      await act(async () => root.unmount());
      vi.restoreAllMocks();
      root = createRoot(container);
    }
  });

  it('says there is no room, and places nothing, when the boxes cover the whole plane', async () => {
    const m = await enElBorde([caja(-L, -L, L), caja(0, -L, L), caja(-L, 0, L), caja(0, 0, L)], { x: 0, y: 0 });
    expect(await colocar(m, 'system', [PAYMENT_GATEWAY])).toBe('There is no room left inside the map’s coordinates: nothing was placed.');
    expect(m.cambios).toEqual([]);
  });
});

describe('Put on the map (#1168)', () => {
  const pisa = (a: MapNode, b: MapNode): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

  it('adds a box for a process or an object as one command, over no other box, and keeps the selection', async () => {
    const m = await montar(mapKindsHotel(), APPLICATIONS_MAP_ID);
    await un(() => m.seleccion.select(m.el('node-pms000000001') as never));
    const antes = sinFallos(m.actual());
    for (const [destino, forma] of [[{ process: 'process-h1chk1n0a2b3' }, ['process', 160, 60]], [{ type: 'system', object: PAYMENT_GATEWAY }, ['object', 180, 72]]] as const) {
      let dicho: string | null = 'x';
      await un(() => { dicho = m.handle.ponerEnMapa(destino); });
      expect(dicho).toBeNull();
      const puesta = sinFallos(m.actual()).at(-1)!;
      expect([puesta.kind, puesta.width, puesta.height, puesta.target]).toEqual([...forma, destino]);
      for (const otra of antes) expect(pisa(puesta, otra), otra.id).toBe(false);
      expect((m.seleccion.get() as { id: string }[]).map((e) => e.id)).toEqual(['n:node-pms000000001']);
      await deshacer(m);
      expect(sinFallos(m.actual())).toHaveLength(antes.length);
      expect(m.pila.canUndo()).toBe(false);
    }
  });

  it('over 2,000 nodes places nothing and says why', async () => {
    const doc = mapKindsHotel();
    const base = mapaDe(doc, APPLICATIONS_MAP_ID);
    const lleno = { ...base, nodes: [...base.nodes, ...Array.from({ length: 2000 - base.nodes.length }, (_, i) => ({ ...nodoNuevo('process'), x: i * 200, y: 2000 }))] };
    const m = await montar(conMapa(doc, lleno), APPLICATIONS_MAP_ID);
    let dicho: string | null = null;
    await un(() => { dicho = m.handle.ponerEnMapa({ process: 'process-h1chk1n0a2b3' }); });
    expect(dicho).toBe('A map holds at most 2,000 nodes and this one has 2,000: nothing was placed.');
    expect(m.cambios).toEqual([]);
  });
});
