// @vitest-environment jsdom
/**
 * #794: the map canvas on a real diagram-js in jsdom — the agreement with `renderMapSvg` (RM-02
 * § 11: every rectangle, every link path, the paint order), moves written back to the JSON, undo
 * back to the very map that was read, the bounds of § 2.1, the keyboard and the theme repaint. The
 * SVG APIs jsdom lacks are stubbed as in the BPMN tests (`Modeler.abrir.test.tsx`).
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type CommandStack from 'diagram-js/lib/command/CommandStack';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import { mapGeometry, renderMapSvg, serializeMap, type MapDocument, type MapNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { BACK_OFFICE_MAP_ID, HOTEL_MAP, HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { BACK_OFFICE_CANONICAL } from '../../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { setLocale } from '../i18n';
import { exportMap } from './exportMap';
import { geometriaDelLienzo, MapCanvas, type MapCanvasHandle } from './MapCanvas';

// diagram-js-minimap's CommonJS build does not load under vitest; the minimap is checked in the real app.
vi.mock('../moduloMinimapa', () => ({ moduloMinimapa: {} }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  for (const v of ['--diagram-fill', '--diagram-stroke', '--diagram-label']) document.documentElement.style.removeProperty(v);
});

const BROKEN_ID = 'map-br0k3nr3fs01';
const mapaDe = (doc: ProjectDocument, id: string): MapDocument => doc.maps!.find((m) => m.id === id)!;
const nodoDe = (m: MapDocument, id: string): MapNode => m.nodes.find((n) => 'id' in n && n.id === id && !('faulty' in n)) as MapNode;

interface Montado {
  readonly handle: MapCanvasHandle;
  readonly cambios: MapDocument[];
  readonly registro: ElementRegistry;
  readonly pila: CommandStack;
  readonly mover: (ids: readonly string[], dx: number, dy: number) => Promise<void>;
  readonly svg: SVGSVGElement;
}

async function montar(doc: ProjectDocument, id: string, canvas: 'light' | 'dark' = 'light', tema: unknown = 1): Promise<Montado> {
  const ref = createRef<MapCanvasHandle>();
  const cambios: MapDocument[] = [];
  await act(async () => root.render(<MapCanvas ref={ref} documento={doc} mapa={mapaDe(doc, id)} canvas={canvas} tema={tema} onCambio={(m) => cambios.push(m)} />));
  const d = ref.current!.diagrama()!;
  const registro = d.get<ElementRegistry>('elementRegistry');
  const modeling = d.get<{ moveElements(shapes: unknown[], delta: { x: number; y: number }, target?: unknown, hints?: unknown): void }>('modeling');
  return {
    handle: ref.current!, cambios, registro, pila: d.get<CommandStack>('commandStack'),
    svg: container.querySelector<SVGSVGElement>('.djs-container svg')!,
    // What a drag ends in (`Move.js`): one `moveElements` with the drop target, here the group the
    // first node is in (or the root): a drag inside its own group (#808 re-parents on another).
    mover: async (ids, dx, dy) => {
      const primero = registro.get(`n:${ids[0]}`)!;
      await act(async () => modeling.moveElements(ids.map((i) => registro.get(`n:${i}`)), { x: dx, y: dy }, primero.parent ?? undefined, { primaryShape: primero }));
    },
  };
}

const ordenDelLienzo = (): string[] => [...container.querySelectorAll('.djs-shape[data-element-id]')].map((g) => g.getAttribute('data-element-id')!.slice(2));
const ordenDelSvg = (doc: ProjectDocument, id: string): string[] => [...renderMapSvg(doc, id).matchAll(/data-map-node="([^"]*)"/g)].map((m) => m[1]!);
const puntos = (registro: ElementRegistry, linkId: string): string =>
  (registro.get(`l:${linkId}`) as unknown as { waypoints: { x: number; y: number }[] }).waypoints.map((p) => `${p.x},${p.y}`).join(' → ');

describe('agreement with renderMapSvg (RM-02 § 11)', () => {
  for (const [variante, id] of [[undefined, HOTEL_MAP_ID], [undefined, BACK_OFFICE_MAP_ID], ['broken', BROKEN_ID], ['ids', 'constructor']] as const) {
    it(`${id}: every rectangle, the paint order and every drawn link path`, async () => {
      const doc = hotelWithMapsDocument(variante);
      const { registro } = await montar(doc, id);
      const geometria = mapGeometry(mapaDe(doc, id));
      for (const nodo of geometria.paintOrder) {
        const figura = registro.get(`n:${nodo.id}`) as unknown as MapNode;
        expect([figura.x, figura.y, figura.width, figura.height], nodo.id).toEqual([nodo.x, nodo.y, nodo.width, nodo.height]);
      }
      expect(ordenDelLienzo()).toEqual(ordenDelSvg(doc, id));
      expect(ordenDelLienzo()).toEqual(geometria.paintOrder.map((n) => n.id));
      for (const { link, path } of geometria.links) {
        const gfx = container.querySelector(`[data-element-id="l:${link.id}"]`);
        if ('points' in path) {
          expect(puntos(registro, link.id)).toBe(path.points.map((p) => `${p.x},${p.y}`).join(' → '));
          expect(gfx!.getAttribute('display')).toBe('inline');
        } else if (path.notDrawn === 'end') expect(gfx).toBeNull();
        else expect(gfx!.getAttribute('display')).toBe('none');
      }
      expect(container.querySelector('.djs-visual rect[rx]')).toBeNull();
    });
  }

  it('Hotel: the paint order of #783 and the link drawn 240,270 → 320,270', async () => {
    const { registro } = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    expect(ordenDelLienzo()).toEqual(['node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001']);
    expect(puntos(registro, 'link-1n2out000001')).toBe('240,270 → 320,270');
  });
});

describe('moves written back to the JSON', () => {
  it('moving Check-in by +40 moves the link; ⌘Z hands back the very map that was read', async () => {
    const doc = hotelWithMapsDocument();
    const leido = mapaDe(doc, HOTEL_MAP_ID);
    const { registro, cambios, mover, handle } = await montar(doc, HOTEL_MAP_ID);
    await mover(['node-ch3ck1n00001'], 40, 0);
    expect(puntos(registro, 'link-1n2out000001')).toBe('280,270 → 320,270');
    expect(cambios).toHaveLength(1);
    const movido = cambios[0]!;
    expect(movido.revision).toBe(1);
    const esperado = JSON.parse(HOTEL_MAP) as { revision: number; nodes: { id: string; x: number }[] };
    esperado.revision = 2;
    esperado.nodes.find((n) => n.id === 'node-ch3ck1n00001')!.x = 120;
    expect(serializeMap({ ...movido, revision: 2 })).toBe(`${JSON.stringify(esperado, null, 2)}\n`);
    // The paint order did not change with the move.
    expect(ordenDelLienzo()).toEqual(ordenDelSvg({ ...doc, maps: [movido] }, HOTEL_MAP_ID));
    await act(async () => handle.deshacer());
    expect(cambios[1]).toBe(leido);
    expect(puntos(registro, 'link-1n2out000001')).toBe('240,270 → 320,270');
    await act(async () => handle.rehacer());
    expect(nodoDe(cambios[2]!, 'node-ch3ck1n00001').x).toBe(120);
  });

  it('moving Guest stay moves Check-in and Check-out in the same command; one undo restores the three', async () => {
    const { cambios, mover, handle } = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    await mover(['node-c0r3gr0up001'], 0, 20);
    expect(cambios).toHaveLength(1);
    expect(['node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001'].map((i) => nodoDe(cambios[0]!, i).y)).toEqual([220, 260, 260]);
    await act(async () => handle.deshacer());
    expect(['node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001'].map((i) => nodoDe(cambios[1]!, i).y)).toEqual([200, 240, 240]);
  });

  it('Back office: moving the label rounds the whole map in the same command; unknown members kept in order', async () => {
    const doc = hotelWithMapsDocument();
    const { cambios, mover, registro, handle } = await montar(doc, BACK_OFFICE_MAP_ID);
    await mover(['node-n0t3b4ck0001'], 0, 1);
    expect(serializeMap({ ...cambios[0]!, revision: 3 })).toBe(BACK_OFFICE_CANONICAL.replace('"y": 120', '"y": 121').replace('"revision": 2', '"revision": 3'));
    // The canvas agrees with the rounded JSON.
    expect((registro.get('n:node-b1ll1ng00002') as unknown as MapNode).x).toBe(81);
    await act(async () => handle.deshacer());
    expect(cambios[1]).toBe(mapaDe(doc, BACK_OFFICE_MAP_ID));
    expect((registro.get('n:node-b1ll1ng00002') as unknown as MapNode).x).toBe(80.5);
  });

  it('Broken references: broken markers, targets as written, faulty items in place, a parent cycle', async () => {
    const doc = hotelWithMapsDocument('broken');
    const leido = mapaDe(doc, BROKEN_ID);
    const { cambios, mover } = await montar(doc, BROKEN_ID);
    for (const [nodo, texto] of [['node-m1ss1ngpr0c1', '! process-zz9m1ss1ng00'], ['node-m1ss1ngm4p01', '! map-n3w3rf0rm4t1']]) {
      const g = container.querySelector(`[data-element-id="n:${nodo}"] .djs-visual`)!;
      expect(g.querySelector('rect')!.getAttribute('stroke-dasharray')).toBe('6 4');
      expect(g.querySelector('text')!.textContent!.replace(/\s+/g, ' ')).toContain(texto);
    }
    await mover(['node-m1ss1ngpr0c1'], 10, 0);
    await mover(['node-gr0upa000001'], 0, 30);
    const final = cambios.at(-1)!;
    expect(nodoDe(final, 'node-m1ss1ngpr0c1')).toEqual({ ...nodoDe(leido, 'node-m1ss1ngpr0c1'), x: 10 });
    expect(final.nodes[7]).toBe(leido.nodes[7]);
    expect(final.links[0]).toBe(leido.links[0]);
    expect([nodoDe(final, 'node-gr0upa000001').parent, nodoDe(final, 'node-gr0upb000001').parent]).toEqual(['node-gr0upb000001', 'node-gr0upa000001']);
    expect([nodoDe(final, 'node-gr0upa000001').y, nodoDe(final, 'node-ch1ld0000001').y, nodoDe(final, 'node-gr0upb000001').y]).toEqual([130, 170, 100]);
  });

  it('Constructor: moving the node `constructor` keeps the unknown members and pollutes no prototype', async () => {
    const doc = hotelWithMapsDocument('ids');
    const { cambios, mover } = await montar(doc, 'constructor');
    await mover(['constructor'], 5, 0);
    const texto = serializeMap({ ...cambios[0]!, revision: 2 });
    expect(texto).toMatch(/"links": \[\],\n {2}"__proto__": \{\n {4}"polluted": true\n {2}\},\n {2}"10": "ten"\n\}\n$/);
    expect(texto).toContain('"x": 5');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('a move past ±1,000,000 is refused: nothing moves and nothing is written', async () => {
    const { cambios, mover, registro, pila } = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    await mover(['node-n0t3l4b3l001'], 1_000_000, 0);
    await mover(['node-c0r3gr0up001'], 0, -1_000_300);
    expect(cambios).toEqual([]);
    expect(pila.canUndo()).toBe(false);
    expect((registro.get('n:node-n0t3l4b3l001') as unknown as MapNode).x).toBe(40);
  });

  it('the map coming back from the shell under other map fields keeps the history; other nodes start a new one', async () => {
    const doc = hotelWithMapsDocument();
    const { cambios, mover, pila, registro } = await montar(doc, HOTEL_MAP_ID);
    await mover(['node-ch3ck1n00001'], 40, 0);
    const guardado = { ...cambios[0]!, revision: 2 };
    await act(async () => root.render(<MapCanvas documento={doc} mapa={guardado} canvas="light" tema={1} onCambio={(m) => cambios.push(m)} />));
    expect(pila.canUndo()).toBe(true);
    await act(async () => pila.undo());
    expect(cambios[1]!.revision).toBe(2);
    expect(nodoDe(cambios[1]!, 'node-ch3ck1n00001').x).toBe(80);
    await act(async () => pila.redo());
    expect(cambios[2]).toBe(guardado);
    const otro = mapaDe(doc, HOTEL_MAP_ID);
    await act(async () => root.render(<MapCanvas documento={doc} mapa={otro} canvas="light" tema={1} onCambio={(m) => cambios.push(m)} />));
    expect(pila.canUndo()).toBe(false);
    expect((registro.get('n:node-ch3ck1n00001') as unknown as MapNode).x).toBe(80);
  });
});

describe('keyboard and theme', () => {
  const tecla = async (svg: SVGSVGElement, key: string, extra: KeyboardEventInit = {}): Promise<void> => {
    await act(async () => { svg.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })); });
  };

  it('⌘A selects every node, arrows move it by the diagram-js step, ⌘Z / ⇧⌘Z undo and redo; Delete deletes the selection (#808)', async () => {
    const { cambios, svg, registro } = await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    expect(svg.getAttribute('tabindex')).toBe('0');
    await tecla(svg, 'a', { ctrlKey: true, metaKey: true });
    await tecla(svg, 'ArrowRight');
    expect(nodoDe(cambios[0]!, 'node-ch3ck1n00001').x).toBe(81);
    expect(nodoDe(cambios[0]!, 'node-m4n4g3m3nt01').x).toBe(41);
    await tecla(svg, 'ArrowDown', { shiftKey: true });
    expect(nodoDe(cambios[1]!, 'node-ch3ck1n00001').y).toBe(250);
    await tecla(svg, 'z', { ctrlKey: true, metaKey: true });
    expect(nodoDe(cambios[2]!, 'node-ch3ck1n00001').y).toBe(240);
    await tecla(svg, 'z', { ctrlKey: true, metaKey: true, shiftKey: true });
    expect(nodoDe(cambios[3]!, 'node-ch3ck1n00001').y).toBe(250);
    await tecla(svg, 'Delete');
    expect(cambios).toHaveLength(5);
    expect(cambios[4]!.nodes).toEqual([]);
    expect(cambios[4]!.links).toEqual([]);
    expect(registro.get('n:node-ch3ck1n00001')).toBeUndefined();
    // Nothing is selected any more: Backspace deletes nothing.
    await tecla(svg, 'Backspace');
    expect(cambios).toHaveLength(5);
  });

  it('a theme switch repaints the canvas: Guest stay #0D4372 on a light canvas, #64B5F6 on a dark one', async () => {
    const doc = hotelWithMapsDocument();
    await montar(doc, HOTEL_MAP_ID, 'light', 1);
    const trazo = () => container.querySelector('[data-element-id="n:node-c0r3gr0up001"] .djs-visual rect')!.getAttribute('stroke');
    expect(trazo()).toBe('#0D4372');
    document.documentElement.style.setProperty('--diagram-stroke', '#ABCDEF');
    await act(async () => root.render(<MapCanvas documento={doc} mapa={mapaDe(doc, HOTEL_MAP_ID)} canvas="dark" tema={2} onCambio={() => {}} />));
    expect(trazo()).toBe('#64B5F6');
    // A node without colour takes the theme's stroke.
    expect(container.querySelector('[data-element-id="n:node-m4n4g3m3nt01"] .djs-visual rect')!.getAttribute('stroke')).toBe('#ABCDEF');
  });
});

describe('a 500-node map', () => {
  it('opens and moves a node without walking more than the map', async () => {
    const nodes = Array.from({ length: 500 }, (_, i) => ({ id: `node-n${String(i).padStart(11, '0')}`, kind: 'process' as const, name: `P ${i}`,
      x: (i % 25) * 200, y: Math.floor(i / 25) * 100, width: 160, height: 60 }));
    const links = nodes.slice(1).map((n, i) => ({ id: `link-l${String(i).padStart(11, '0')}`, kind: 'flow' as const, from: nodes[i]!.id, to: n.id }));
    const mapa: MapDocument = { formatVersion: 1, id: 'map-qu1n13nt0s01', name: 'Large', revision: 1, nodes, links };
    const doc = { ...hotelWithMapsDocument(), maps: [mapa] };
    const inicio = performance.now();
    const { cambios, mover } = await montar(doc, mapa.id);
    const abierto = performance.now();
    await mover([nodes[250]!.id], 40, 0);
    const movido = performance.now();
    expect(nodoDe(cambios[0]!, nodes[250]!.id).x).toBe(nodes[250]!.x + 40);
    // jsdom is far slower than the page; the bound only catches a blow-up.
    expect(abierto - inicio).toBeLessThan(10_000);
    expect(movido - abierto).toBeLessThan(2_000);
  });
});

describe('the clean point after an undo past a save or a rename (QA of #854)', () => {
  /** The shell as far as the canvas sees it: the map in memory is the last one handed up, or the one a save or rename put there. */
  async function sesion(id = HOTEL_MAP_ID) {
    const doc = hotelWithMapsDocument();
    const ref = createRef<MapCanvasHandle>();
    let memoria = mapaDe(doc, id);
    let guardado = memoria;
    const pintar = async (): Promise<void> => {
      await act(async () => root.render(<MapCanvas ref={ref} documento={doc} mapa={memoria} canvas="light" tema={1} onCambio={(m) => { memoria = m; }} />));
    };
    await pintar();
    const d = ref.current!.diagrama()!;
    const registro = d.get<ElementRegistry>('elementRegistry');
    const pila = d.get<CommandStack>('commandStack');
    const modeling = d.get<{ moveElements(shapes: unknown[], delta: { x: number; y: number }): void }>('modeling');
    return {
      registro, pila,
      memoria: () => memoria,
      guardado: () => guardado,
      limpio: () => memoria === guardado,
      mover: async (nodo: string, dx: number, dy: number) => { await act(async () => modeling.moveElements([registro.get(`n:${nodo}`)], { x: dx, y: dy })); },
      deshacer: async () => { await act(async () => pila.undo()); },
      rehacer: async () => { await act(async () => pila.redo()); },
      // As `App.tsx` after a save: the written map, same nodes and links at revision + 1, is the one in memory.
      guardar: async () => { if (memoria !== guardado) { memoria = { ...memoria, revision: memoria.revision + 1 }; guardado = memoria; await pintar(); } },
      // As `renombrarMapa` (`updateMap`): another name at revision + 1; the save point does not move.
      renombrar: async (nombre: string) => { memoria = { ...memoria, name: nombre, revision: memoria.revision + 1 }; await pintar(); },
      /** The map in memory describes what the canvas shows. */
      coincide: () => serializeMap(exportMap(memoria, geometriaDelLienzo(registro))) === serializeMap(memoria),
    };
  }
  const x = (m: MapDocument, nodo: string): [number, number] => [nodoDe(m, nodo).x, nodoDe(m, nodo).y];

  it('save, undo past it, a new command: memory follows the canvas and reads changed; the save writes what is shown', async () => {
    const s = await sesion();
    await s.mover('node-ch3ck1n00001', 40, 0);
    await s.guardar();
    expect(s.limpio()).toBe(true);
    await s.deshacer();
    expect([s.limpio(), x(s.memoria(), 'node-ch3ck1n00001')]).toEqual([false, [80, 240]]);
    await s.mover('node-ch3ck0ut0001', 0, 40);
    expect(s.limpio()).toBe(false);
    expect([x(s.memoria(), 'node-ch3ck1n00001'), x(s.memoria(), 'node-ch3ck0ut0001')]).toEqual([[80, 240], [320, 280]]);
    expect(s.coincide()).toBe(true);
    await s.guardar();
    expect(serializeMap(s.guardado())).toContain('"revision": 3');
    expect([x(s.guardado(), 'node-ch3ck1n00001'), x(s.guardado(), 'node-ch3ck0ut0001')]).toEqual([[80, 240], [320, 280]]);
  });

  it('the same with a rename instead of the save', async () => {
    const s = await sesion();
    await s.mover('node-ch3ck1n00001', 40, 0);
    await s.renombrar('Hotel 2');
    await s.deshacer();
    await s.mover('node-ch3ck0ut0001', 0, 40);
    expect(s.memoria().name).toBe('Hotel 2');
    expect([x(s.memoria(), 'node-ch3ck1n00001'), x(s.memoria(), 'node-ch3ck0ut0001')]).toEqual([[80, 240], [320, 280]]);
    expect(s.coincide()).toBe(true);
    expect(s.limpio()).toBe(false);
  });

  it('undo past the save then redo back to it: clean again, the saved object', async () => {
    const s = await sesion();
    await s.mover('node-ch3ck1n00001', 40, 0);
    await s.guardar();
    const guardado = s.guardado();
    await s.deshacer();
    expect(s.limpio()).toBe(false);
    await s.rehacer();
    expect(s.memoria()).toBe(guardado);
    expect(s.coincide()).toBe(true);
  });

  it('undo past the save, a new command, then undo it: still changed, and memory is what the canvas shows', async () => {
    const s = await sesion();
    await s.mover('node-ch3ck1n00001', 40, 0);
    await s.guardar();
    await s.deshacer();
    await s.mover('node-ch3ck0ut0001', 0, 40);
    await s.deshacer();
    expect(s.limpio()).toBe(false);
    expect([x(s.memoria(), 'node-ch3ck1n00001'), x(s.memoria(), 'node-ch3ck0ut0001')]).toEqual([[80, 240], [320, 240]]);
    expect(s.coincide()).toBe(true);
    await s.rehacer();
    expect(s.limpio()).toBe(false);
    expect(s.coincide()).toBe(true);
  });

  it('300 seeded sequences of move / undo / redo / save / rename: memory always describes the canvas, clean only at the saved map', async () => {
    let semilla = 794;
    const azar = (n: number): number => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla % n; };
    const nodos = ['node-ch3ck1n00001', 'node-ch3ck0ut0001', 'node-c0r3gr0up001', 'node-n0t3l4b3l001', 'node-b1ll1ng00001'];
    for (let secuencia = 0; secuencia < 300; secuencia++) {
      const s = await sesion(secuencia % 2 === 0 ? HOTEL_MAP_ID : BACK_OFFICE_MAP_ID);
      const propios = secuencia % 2 === 0 ? nodos : ['node-b1ll1ng00002', 'node-n0t3b4ck0001'];
      for (let paso = 0; paso < 12; paso++) {
        const op = azar(5);
        if (op === 0 || op === 1) await s.mover(propios[azar(propios.length)]!, azar(3) * 10 - 10, azar(3) * 10 - 10);
        else if (op === 2) { if (s.pila.canUndo()) await s.deshacer(); }
        else if (op === 3) { if (azar(2) === 0) { if (s.pila.canRedo()) await s.rehacer(); } else await s.guardar(); }
        else await s.renombrar(`R${paso}`);
        expect(s.coincide(), `sequence ${secuencia}, step ${paso}`).toBe(true);
        if (s.limpio()) expect(serializeMap(s.memoria())).toBe(serializeMap(s.guardado()));
      }
      await act(async () => root.render(<></>));
    }
  }, 60_000);
});

it('#1164: an object renamed while its map is on the canvas is drawn with the new name', async () => {
  const doc = mapKindsHotel();
  await montar(doc, APPLICATIONS_MAP_ID);
  const texto = (): string => container.querySelector('[data-element-id="n:node-pay000000001"] .djs-visual')!.textContent!.replaceAll(/\s/g, '');
  expect(texto()).toContain('Paymentgateway');
  const renombrado = { ...doc, catalog: doc.catalog!.map((o) => (o.id === PAYMENT_GATEWAY ? { ...o, name: 'Payments' } : o)) };
  await act(async () => root.render(<MapCanvas documento={renombrado} mapa={mapaDe(renombrado, APPLICATIONS_MAP_ID)} canvas="light" tema={1} onCambio={() => {}} />));
  expect(texto()).toContain('Payments');
});

describe('object boxes (#1165)', () => {
  const caja = (container_: HTMLElement, id: string): Element => container_.querySelector(`[data-element-id="n:${id}"] .djs-visual [data-map-node]`)!;
  /** The words of a box and the dashes of its rectangle, as drawn. */
  const dibujo = (g: Element): unknown => [g.querySelector('rect')!.getAttribute('stroke-dasharray'), [...g.querySelectorAll('tspan')].map((t) => t.textContent)];

  it('each box has the type line, names and dashes of renderMapSvg, on every kind and for every registry type', async () => {
    const base = mapKindsHotel();
    const catalogo = [...base.catalog!, { type: 'product', id: 'constructor', name: 'Stay', revision: 1 }, { type: 'data-entity', id: 'data-entity-000000000001', name: 'Guest record', revision: 1 }];
    const extra: MapNode[] = [
      { id: 'constructor', kind: 'object', x: 0, y: 300, width: 180, height: 72, target: { type: 'product', object: 'constructor' } },
      { id: 'dato', kind: 'object', x: 200, y: 300, width: 180, height: 72, target: { type: 'data-entity', object: 'data-entity-000000000001' } },
      { id: 'roto', kind: 'object', x: 400, y: 300, width: 180, height: 72, target: { type: 'system', object: 'system-gone' } },
      { id: 'bajo', kind: 'object', x: 600, y: 300, width: 180, height: 40, target: { type: 'system', object: PAYMENT_GATEWAY } },
    ];
    const doc = { ...base, catalog: catalogo, maps: base.maps!.map((m) => (m.id === APPLICATIONS_MAP_ID ? { ...m, nodes: [...m.nodes, ...extra] } : m)) };
    for (const id of [APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID]) {
      await montar(doc, id);
      const hoja = new DOMParser().parseFromString(renderMapSvg(doc, id), 'image/svg+xml');
      const objetos = (mapaDe(doc, id).nodes as MapNode[]).filter((n) => n.kind === 'object');
      for (const n of objetos) expect(dibujo(caja(container, n.id)), n.id).toEqual(dibujo(hoja.querySelector(`[data-map-node="${n.id}"]`)!));
      await act(async () => root.unmount());
      root = createRoot(container);
    }
  });

  it('a link to an object box in a file is not drawn and is handed back; moving a process box leaves the object nodes as they were', async () => {
    const base = mapKindsHotel();
    const enlace = { id: 'link-000000000001', kind: 'flow', from: 'node-ch3ck1n00001', to: 'node-pay000000001' };
    const doc = { ...base, maps: base.maps!.map((m) => (m.id === APPLICATIONS_MAP_ID ? { ...m, links: [enlace as never] } : m)) };
    const antes = mapaDe(doc, APPLICATIONS_MAP_ID);
    const { registro, cambios, mover } = await montar(doc, APPLICATIONS_MAP_ID);
    expect(registro.get(`l:${enlace.id}`)).toBeUndefined();
    await mover(['node-ch3ck1n00001'], 10, 0);
    expect(cambios[0]!.links).toEqual([enlace]);
    for (const id of ['node-pms000000001', 'node-pay000000001', 'node-l0yalty00001']) expect(nodoDe(cambios[0]!, id), id).toBe(nodoDe(antes, id));
    expect(cambios[0]!.kind).toBe('applications');
  });

  it('a rename in the catalog and another language are drawn', async () => {
    const doc = mapKindsHotel();
    const ref = createRef<MapCanvasHandle>();
    const pintar = async (d: ProjectDocument): Promise<void> => act(async () => root.render(<MapCanvas ref={ref} documento={d} mapa={mapaDe(d, APPLICATIONS_MAP_ID)} canvas="light" tema={1} onCambio={() => {}} />));
    await pintar(doc);
    const lineas = (): (string | null)[] => [...caja(container, 'node-pay000000001').querySelectorAll('tspan')].map((t) => t.textContent);
    expect(lineas()).toEqual(['System', 'Payment gateway']);
    await act(async () => setLocale('es'));
    expect(lineas()).toEqual(['Sistema', 'Payment gateway']);
    await act(async () => setLocale('en'));
  });
});
