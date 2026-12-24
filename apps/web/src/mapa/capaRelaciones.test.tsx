// @vitest-environment jsdom
/**
 * #1167: the layer of relations on the map canvas (RM-07 § 4.2): the engine's lines, never
 * connections of the canvas, following the boxes through moves, drags, resizes and undo.
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import { mapRelations, renderMapSvg, usageIndex, withMaps, type MapDocument, type MapRelations, type ProjectDocument } from '@lila-modeler/engine/project';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { setLocale } from '../i18n';
import { en as T } from '../strings.en';
import { createCanvasKeeper } from '../useLienzos';
import { MapCanvas, type MapCanvasHandle } from './MapCanvas';
import type { RelacionesDelMapa } from './useIndiceDeUsos';

// diagram-js-minimap's CommonJS build does not load under vitest; the minimap is checked in the real app.
vi.mock('../moduloMinimapa', () => ({ moduloMinimapa: {} }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The SVG APIs jsdom lacks, as `MapCanvas.test.tsx` stubs them.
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
  Object.defineProperty(proto, 'transform', {
    configurable: true,
    get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: lista() }); },
  });
  proto['getBBox'] = function getBBox(this: Element) {
    return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 };
  };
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
  await act(async () => root.unmount());
  container.remove();
  setLocale('en');
});

/** The Applications map with a flow link, so the layer has something to stay under. */
function hotel(renombrar: (id: string) => string = (id) => id): ProjectDocument {
  const doc = mapKindsHotel();
  const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  const nodes = mapa.nodes.map((n) => ('faulty' in n ? n : { ...n, id: renombrar(n.id), ...(n.parent === undefined ? {} : { parent: renombrar(n.parent) }) }));
  const links = [{ id: 'link-f10w00000001', kind: 'flow' as const, from: renombrar('node-ch3ck1n00001'), to: renombrar('node-fr0nt0ff1c31') }];
  return withMaps(doc, [{ ...mapa, nodes, links }]);
}

async function relaciones(doc: ProjectDocument): Promise<MapRelations> {
  return mapRelations(doc, APPLICATIONS_MAP_ID, await usageIndex(doc));
}
const listas = (r: MapRelations): RelacionesDelMapa => ({ estado: 'listas', relaciones: r, ilegibles: r.partial ? ['Billing'] : [] });

async function montar(doc: ProjectDocument, dadas: RelacionesDelMapa | undefined) {
  const ref = createRef<MapCanvasHandle>();
  const cambios: MapDocument[] = [];
  const mapa = doc.maps![0]!;
  const pintar = (r: RelacionesDelMapa | undefined): Promise<void> => act(async () => root.render(
    <MapCanvas ref={ref} documento={doc} mapa={mapa} canvas="light" tema={1} relaciones={r} onCambio={(m) => cambios.push(m)} />));
  await pintar(dadas);
  const d = ref.current!.diagrama()!;
  const registro = d.get<ElementRegistry>('elementRegistry');
  const mover = async (id: string, dx: number, dy: number): Promise<void> => {
    const figura = registro.get(`n:${id}`)!;
    await act(async () => d.get<{ moveElements(s: unknown[], delta: object, t?: unknown, h?: unknown): void }>('modeling')
      .moveElements([figura], { x: dx, y: dy }, figura.parent ?? undefined, { primaryShape: figura }));
  };
  return { ref, d, registro, mover, pintar, cambios, pila: d.get<CommandStack>('commandStack'), eventos: d.get<EventBus>('eventBus') };
}

/** Each line as drawn: row, ends and polyline; hidden ones left out. */
const lineasDe = (raiz: ParentNode, selector: string): string[] => [...raiz.querySelectorAll(selector)]
  .filter((g) => g.getAttribute('display') !== 'none')
  .map((g) => `${g.getAttribute('data-map-relation')} ${g.getAttribute('data-from')} ${g.getAttribute('data-to')} ${g.querySelector('polyline')!.getAttribute('points')} ${g.querySelector('polyline')!.getAttribute('stroke-dasharray')}`);
const lineas = (): string[] => lineasDe(container, '.lila-relaciones [data-map-relation]');
const textos = (): string => [...container.querySelectorAll('.djs-shape .djs-visual')].map((g) => g.textContent).join('|');

describe('the relations on the canvas', () => {
  it('are the lines of the exported SVG, above the nodes and below the links, and never connections', async () => {
    const doc = hotel();
    const r = await relaciones(doc);
    const m = await montar(doc, listas(r));
    const svg = new DOMParser().parseFromString(renderMapSvg(doc, APPLICATIONS_MAP_ID, { relations: r }), 'image/svg+xml');
    expect(lineas()).toHaveLength(2);
    expect(lineas()).toEqual(lineasDe(svg, '[data-map-relation]'));
    const capa = container.querySelector('.lila-relaciones')!;
    expect(capa.getAttribute('pointer-events')).toBe('none');
    expect(capa.nextElementSibling!.querySelector('.djs-connection')).not.toBeNull();
    expect(capa.previousElementSibling!.querySelector('.djs-shape')).not.toBeNull();
    // Only the flow link is a connection, and only it is written.
    expect(m.registro.filter((el) => 'waypoints' in el)).toHaveLength(1);
    await m.mover('node-pms000000001', 0, 200);
    expect(m.cambios.at(-1)!.links.map((l) => (l as { id: string }).id)).toEqual(['link-f10w00000001']);
    expect(capa.isConnected && capa.nextElementSibling!.querySelector('.djs-connection') !== null).toBe(true);
  });

  it('follow a move, its undo and a resize', async () => {
    const doc = hotel();
    const m = await montar(doc, listas(await relaciones(doc)));
    const antes = lineas();
    await m.mover('node-pay000000001', 0, 300);
    const movidas = lineas();
    expect(movidas[0]).not.toBe(antes[0]);
    expect(movidas[1]).toBe(antes[1]);
    await act(async () => m.pila.undo());
    expect(lineas()).toEqual(antes);
    await act(async () => m.d.get<{ resizeShape(s: unknown, b: object): void }>('modeling')
      .resizeShape(m.registro.get('n:node-pay000000001'), { x: 560, y: 44, width: 180, height: 200 }));
    expect(lineas()[0]).not.toBe(antes[0]);
  });

  it('follow the drag preview, and come back when it is dropped or cancelled', async () => {
    const doc = hotel();
    const m = await montar(doc, listas(await relaciones(doc)));
    const antes = lineas();
    const figura = m.registro.get('n:node-pay000000001')!;
    // A real drag of diagram-js, driven by hand.
    const dragging = m.d.get<{ setOptions(o: object): void; move(e: object): void; hover(e: object): void; end(): void; cancel(): void }>('dragging');
    dragging.setOptions({ manual: true });
    const evento = (x: number, y: number) => ({ x, y, clientX: x, clientY: y, button: 0, type: 'mousemove', target: container, preventDefault() {}, stopPropagation() {} });
    await act(async () => {
      m.d.get<{ start(e: object, s: unknown): void }>('move').start(evento(600, 80), figura);
      dragging.move(evento(600, 90));
      dragging.hover({ element: figura.parent, gfx: container.querySelector('.djs-container svg')! });
      dragging.move(evento(600, 380));
    });
    expect(container.querySelectorAll('.lila-relaciones-movidas [data-map-relation]')).toHaveLength(1);
    expect(lineas()).toHaveLength(2);
    expect(lineas()).toContain(antes[1]);
    expect(lineas()).not.toContain(antes[0]);
    await act(async () => { dragging.cancel(); });
    expect(lineas()).toEqual(antes);
    await act(async () => { m.eventos.fire('resize.move', { context: { shape: figura, direction: 's' }, dx: 0, dy: 300 }); });
    expect(lineas()).not.toContain(antes[0]);
    await act(async () => { m.eventos.fire('resize.cleanup', { context: { shape: figura } }); });
    expect(lineas()).toEqual(antes);
  });

  it('no line and no number while the processes are read; then both, and the switch hides the lines only', async () => {
    const doc = hotel();
    const m = await montar(doc, { estado: 'leyendo' });
    expect(lineas()).toEqual([]);
    expect(textos()).not.toContain('Used by');
    expect(container.querySelector('.mapa-avisos')!.textContent).toBe(T.mapas.relaciones.leyendo);
    await m.pintar(listas(await relaciones(doc)));
    expect(lineas()).toHaveLength(2);
    expect(textos()).toContain('Used by 1 process');
    const casilla = container.querySelector<HTMLInputElement>('.mapa-relaciones input')!;
    await act(async () => casilla.click());
    expect(container.querySelector('.lila-relaciones')).toBeNull();
    expect(textos()).toContain('Used by 1 process');
    await act(async () => casilla.click());
    expect(lineas()).toHaveLength(2);
    expect(m.cambios).toEqual([]);
  });

  it('a canvas set aside comes back with its lines, which follow the boxes, and its switch (#1098)', async () => {
    const doc = hotel();
    const r = listas(await relaciones(doc));
    const keeper = createCanvasKeeper();
    const ref = createRef<MapCanvasHandle>();
    const lienzo = <MapCanvas ref={ref} keeper={keeper} documento={doc} mapa={doc.maps![0]!} canvas="light" tema={1} relaciones={r} onCambio={() => {}} />;
    const volver = async (): Promise<void> => { await act(async () => root.render(null)); await act(async () => root.render(lienzo)); };
    keeper.showing(APPLICATIONS_MAP_ID);
    await act(async () => root.render(lienzo));
    const antes = lineas();
    await volver();
    expect(lineas()).toEqual(antes);
    const d = ref.current!.diagrama()!;
    const caja = d.get<ElementRegistry>('elementRegistry').get('n:node-pay000000001')!;
    await act(async () => d.get<{ moveElements(s: unknown[], delta: object, t?: unknown, h?: unknown): void }>('modeling')
      .moveElements([caja], { x: 0, y: 300 }, caja.parent ?? undefined, { primaryShape: caja }));
    expect(lineas()[0]).not.toBe(antes[0]);
    const interruptor = (): HTMLInputElement => [...container.querySelectorAll('label')].find((l) => l.textContent!.includes(T.mapas.relaciones.mostrar))!.querySelector('input')!;
    await act(async () => interruptor().click());
    await volver();
    expect([interruptor().checked, lineas().length]).toEqual([false, 0]);
    keeper.close();
  });

  it('a minimum says at least, and changed relations redraw the numbers without marking the map', async () => {
    const doc = hotel();
    const r = await relaciones(doc);
    const m = await montar(doc, listas(r));
    await m.pintar(listas({ ...r, partial: true, relations: r.relations.slice(1) }));
    expect(textos()).toContain('Used by at least 1 process');
    expect(lineas()).toHaveLength(1);
    expect(m.cambios).toEqual([]);
  });

  it('node ids that are object members (#762) draw and move like any other', async () => {
    const doc = hotel((id) => ({ 'node-pms000000001': 'constructor', 'node-pay000000001': '__proto__' })[id] ?? id);
    const m = await montar(doc, listas(await relaciones(doc)));
    expect(lineas()).toHaveLength(2);
    const antes = lineas();
    await m.mover('__proto__', 0, 300);
    expect(lineas()[0]).not.toBe(antes[0]);
  });

  it('keep their number through a detach and its undo, another object and back, and a delete undone', async () => {
    const doc = hotel();
    const m = await montar(doc, listas(await relaciones(doc)));
    const caja = (): string => container.querySelector('[data-element-id="n:node-pms000000001"] .djs-visual')!.textContent!;
    const figura = () => m.registro.get('n:node-pms000000001') as unknown as { nodo: Record<string, unknown> };
    const redibujar = async (): Promise<void> => { await act(async () => { m.eventos.fire('elements.changed', { elements: [figura()] }); }); };
    expect(caja()).toContain('Used by 1 process');
    // What a detach and an undo of it do to the box: drawn without target, then with it again, while
    // the relations of the detached state no longer name its object.
    const entero = figura().nodo;
    const r = await relaciones(doc);
    for (const otro of [{ ...entero, target: undefined }, { ...entero, target: { type: 'system', object: PAYMENT_GATEWAY } }]) {
      figura().nodo = otro;
      await redibujar();
      await m.pintar(listas({ ...r, processes: new Map([...r.processes].filter(([k]) => !k.includes(PROPERTY_SYSTEM))) }));
      figura().nodo = entero;
      await redibujar();
      await m.pintar(listas(r));
      expect(caja()).toContain('Used by 1 process');
    }
    await act(async () => m.d.get<{ removeElements(e: unknown[]): void }>('modeling').removeElements([figura()]));
    await act(async () => m.pila.undo());
    expect(caja()).toContain('Used by 1 process');
  });

  it('are hidden while the view moves and shown when it stops; one notice is announced', async () => {
    const doc = hotel();
    const m = await montar(doc, listas({ ...(await relaciones(doc)), notListed: 3 }));
    const capa = container.querySelector('.lila-relaciones')!;
    vi.useFakeTimers();
    try {
      m.eventos.fire('canvas.viewbox.changing', {});
      expect(capa.getAttribute('display')).toBe('none');
      vi.advanceTimersByTime(150);
      m.eventos.fire('canvas.viewbox.changing', {});
      vi.advanceTimersByTime(150);
      expect(capa.getAttribute('display')).toBe('none');
      vi.advanceTimersByTime(100);
      expect(capa.getAttribute('display')).toBeNull();
    } finally { vi.useRealTimers(); }
    expect(container.querySelectorAll('[role="status"].mapa-avisos')).toHaveLength(1);
  });

  it('without the relations the canvas is as before: no switch, no layer', async () => {
    await montar(hotel(), undefined);
    expect(container.querySelector('.mapa-relaciones, .lila-relaciones')).toBeNull();
  });
});
