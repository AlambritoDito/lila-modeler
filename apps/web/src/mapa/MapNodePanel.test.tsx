// @vitest-environment jsdom
/**
 * #795: the map node panel beside a real diagram-js map canvas in jsdom, wired as `App.tsx` wires
 * them (the canvas hands each command's map up, the document is rebuilt with it, the panel reads it
 * back) — each acceptance criterion's JSON, one ⌘Z per panel change, values already set and typing
 * put back that write nothing, the problem list and its selection, the unknown colour and category
 * kept, and the ids variant. The real-app check (CDP) is the QA agent's.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createRef, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import {
  withMapKind,
  isFaultyMapItem, mapRelations, usageIndex, lintMaps, MAP_PALETTE, mapIndex, newProcessId, processesOf, withMaps, withProcesses,
  type MapDocument, type MapLink, type MapNode, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { COLORES } from '../colores';
import { confirmarEdicionEnCurso, hayBorradorDeMapa, hayBorradorPendiente } from '../edicionEnCurso';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { BACK_OFFICE_MAP_ID, CHECK_IN, HOTEL_MAP_ID, hotelWithMapsDocument, type HotelMapsVariant } from '../maps.fixture';
import { APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { MapCanvas, type MapCanvasHandle } from './MapCanvas';
import { MapNodePanel, TOKENS } from './MapNodePanel';

vi.mock('../moduloMinimapa', () => ({ moduloMinimapa: {} }));
// Counted, to check the panel derives the index and the lint once per document, not per selection.
vi.mock('@lila-modeler/engine/project', async (original) => {
  const m = await original<typeof import('@lila-modeler/engine/project')>();
  return { ...m, lintMaps: vi.fn(m.lintMaps), mapIndex: vi.fn(m.mapIndex) };
});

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
  await act(async () => root.unmount());
  container.remove();
});

const P = en.mapas.panel;
const BILLING = 'process-h2b1ll1ng4c5';
const ARCHIVE = 'process-h4arch1v8f9g';
const BROKEN_ID = 'map-br0k3nr3fs01';

interface Banco { documento: ProjectDocument; lienzo: MapCanvasHandle | null; escritos: number }

/** The canvas and the panel as `App.tsx` wires them: each command's map goes into the document. */
function Banco({ inicial, mapaId, ref, onObjeto }: { inicial: ProjectDocument; mapaId: string; ref: Ref<Banco>; onObjeto?: ((destino: unknown) => void) | undefined }): React.JSX.Element {
  const [documento, setDocumento] = useState(inicial);
  const [seleccion, setSeleccion] = useState<readonly string[]>([]);
  const lienzo = useRef<MapCanvasHandle>(null);
  const escritos = useRef(0);
  const mapa = documento.maps!.find((m) => m.id === mapaId)!;
  const escribir = (m: MapDocument): void => { escritos.current++; setDocumento((d) => withMaps(d, d.maps!.map((x) => (x.id === m.id ? m : x)))); };
  useImperativeHandle(ref, () => ({ documento, lienzo: lienzo.current, escritos: escritos.current }));
  return (
    <>
      <MapCanvas ref={lienzo} documento={documento} mapa={mapa} canvas="light" tema={1} onCambio={escribir} onSeleccion={setSeleccion} />
      <MapNodePanel documento={documento} mapa={mapa} seleccion={seleccion}
        onNodo={(id, c) => lienzo.current?.cambiarNodo(id, c) ?? false} onSeleccionar={(id) => lienzo.current?.seleccionar(id) ?? false} onMapa={escribir}
        onTipo={onObjeto === undefined ? undefined : escribir} onObjeto={onObjeto} />
    </>
  );
}

interface Montado {
  readonly banco: () => Banco;
  readonly mapa: () => MapDocument;
  readonly nodo: (id: string) => MapNode;
  readonly seleccionar: (id: string | null) => Promise<void>;
  readonly deshacer: () => Promise<void>;
}

async function montar(variante: HotelMapsVariant | undefined, mapaId: string, documento?: ProjectDocument, onObjeto?: (destino: unknown) => void): Promise<Montado> {
  const ref = createRef<Banco>();
  await act(async () => root.render(<Banco ref={ref} inicial={documento ?? hotelWithMapsDocument(variante)} mapaId={mapaId} onObjeto={onObjeto} />));
  const mapa = () => ref.current!.documento.maps!.find((m) => m.id === mapaId)!;
  return {
    banco: () => ref.current!,
    mapa,
    nodo: (id) => mapa().nodes.find((n): n is MapNode => !isFaultyMapItem(n) && n.id === id)!,
    seleccionar: async (id) => {
      await act(async () => {
        if (id === null) ref.current!.lienzo!.diagrama()!.get<Selection>('selection').select(null);
        else expect(ref.current!.lienzo!.seleccionar(id)).toBe(true);
      });
    },
    deshacer: async () => { await act(async () => ref.current!.lienzo!.deshacer()); },
  };
}

const panel = (): HTMLElement => container.querySelector<HTMLElement>('.panel-mapa')!;
const abre = (): HTMLSelectElement => [...panel().querySelectorAll<HTMLLabelElement>('label.campo')].find((l) => l.querySelector('span')?.textContent === P.abre)!.querySelector('select')!;
const categoria = (): HTMLSelectElement => [...panel().querySelectorAll<HTMLLabelElement>('label.campo')].find((l) => l.querySelector('span')?.textContent === P.categoria)!.querySelector('select')!;
const nombre = (): HTMLTextAreaElement => [...panel().querySelectorAll<HTMLLabelElement>('label.campo')].find((l) => l.querySelector('span')?.textContent === P.nombre)!.querySelector('textarea')!;
const grupo = (s: HTMLSelectElement, etiqueta: string): string[] => [...s.querySelectorAll<HTMLOptionElement>(`optgroup[label="${etiqueta}"] option`)].map((o) => o.textContent!);
const opcion = (s: HTMLSelectElement, texto: string): HTMLOptionElement => [...s.options].find((o) => o.textContent === texto)!;
const boton = (texto: string): HTMLButtonElement => [...panel().querySelectorAll('button')].find((b) => b.textContent === texto || b.getAttribute('aria-label') === texto)!;

async function elegir(s: HTMLSelectElement, valor: string): Promise<void> {
  await act(async () => {
    s.value = valor;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function escribirYSalir(el: HTMLInputElement | HTMLTextAreaElement, texto: string, salida: 'blur' | 'Enter' | 'Escape' | 'nada' = 'blur'): Promise<void> {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, texto);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    if (salida === 'blur') el.blur();
    else if (salida !== 'nada') el.dispatchEvent(new KeyboardEvent('keydown', { key: salida, bubbles: true }));
  });
}
const textoDe = (id: string): string => container.querySelector(`[data-element-id="n:${id}"] .djs-visual text`)!.textContent!.replace(/\s+/g, ' ').trim();

describe('the palette (#795, RM-02 § 2.6)', () => {
  it('the eight tokens are MAP_PALETTE in order, and the same colours in the same order as COLORES', () => {
    expect(TOKENS).toEqual(['blue', 'green', 'yellow', 'orange', 'red', 'purple', 'teal', 'grey']);
    expect(TOKENS.map((t) => [MAP_PALETTE[t].fill, MAP_PALETTE[t].stroke, MAP_PALETTE[t].strokeDark])).toEqual(COLORES.map((c) => [c.fill, c.stroke, c.strokeOscuro]));
  });
});

describe('the target picker (#795, RM-02 § 2.3)', () => {
  it('a placeholder: Nothing, the processes in project order, the other maps; Billing keeps its own name; ⌘Z restores it', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    const leido = m.mapa();
    await m.seleccionar('node-pl4nn1ng0001');
    expect(abre().value).toBe('');
    expect(abre().selectedOptions[0]!.textContent).toBe(P.nada);
    expect(grupo(abre(), P.procesos)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive']);
    expect(grupo(abre(), P.mapas)).toEqual(['Back office']);
    expect(panel().textContent).not.toContain(P.notaCiclo);
    await elegir(abre(), opcion(abre(), 'Billing').value);
    expect(m.nodo('node-pl4nn1ng0001')).toMatchObject({ name: 'Plan the season', target: { process: BILLING } });
    expect(textoDe('node-pl4nn1ng0001')).toBe('Plan the season');
    expect(abre().selectedOptions[0]!.textContent).toBe('Billing');
    await m.deshacer();
    // Back at the map as read: that very object, so the document is clean again.
    expect(m.mapa()).toBe(leido);
    expect(m.nodo('node-pl4nn1ng0001').target).toBeUndefined();
    expect(abre().value).toBe('');
  });

  it('a targeted box: Opens shows its target, the name field is empty with the target as placeholder; Nothing keeps the name it showed', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-ch3ck1n00001');
    expect(abre().selectedOptions[0]!.textContent).toBe('Check-in');
    expect([nombre().value, nombre().placeholder]).toEqual(['', 'Check-in']);
    await elegir(abre(), '');
    const nodo = m.nodo('node-ch3ck1n00001');
    expect(nodo.name).toBe('Check-in');
    expect(Object.hasOwn(nodo, 'target')).toBe(false);
    await m.deshacer();
    expect(m.nodo('node-ch3ck1n00001')).toMatchObject({ target: { process: CHECK_IN } });
    expect(Object.hasOwn(m.nodo('node-ch3ck1n00001'), 'name')).toBe(false);
  });

  it('choosing the target already set, or typing a name and putting it back, writes nothing', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-ch3ck1n00001');
    const antes = m.mapa();
    await elegir(abre(), abre().value);
    await escribirYSalir(nombre(), 'Arrivals', 'Escape');
    expect(nombre().value).toBe('');
    await escribirYSalir(nombre(), '');
    expect(m.mapa()).toBe(antes);
    expect(m.banco().escritos).toBe(0);
  });

  it('a typed name is one command and one ⌘Z: on a targeted box its own name, the target kept; emptied, the target shows again', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-ch3ck1n00001');
    await escribirYSalir(nombre(), 'Arrivals', 'Enter');
    expect(m.nodo('node-ch3ck1n00001')).toMatchObject({ name: 'Arrivals', target: { process: CHECK_IN } });
    expect(m.banco().escritos).toBe(1);
    await act(async () => nombre().blur());
    expect(m.banco().escritos).toBe(1);
    await escribirYSalir(nombre(), '');
    expect(Object.hasOwn(m.nodo('node-ch3ck1n00001'), 'name')).toBe(false);
    expect(textoDe('node-ch3ck1n00001')).toBe('Check-in');
    await m.deshacer();
    expect(m.nodo('node-ch3ck1n00001').name).toBe('Arrivals');
    await m.deshacer();
    expect(Object.hasOwn(m.nodo('node-ch3ck1n00001'), 'name')).toBe(false);
  });

  it('a name with line breaks is shown and kept as stored; Shift+Enter adds one, Enter commits; Enter alone writes nothing (RM-02 § 2.2)', async () => {
    const base = hotelWithMapsDocument();
    const hotel = base.maps!.find((x) => x.id === HOTEL_MAP_ID)!;
    const dos = { ...hotel, nodes: hotel.nodes.map((n) => (!isFaultyMapItem(n) && n.id === 'node-pl4nn1ng0001' ? { ...n, name: 'Plan\nthe season' } : n)) };
    const m = await montar(undefined, HOTEL_MAP_ID, withMaps(base, base.maps!.map((x) => (x.id === HOTEL_MAP_ID ? dos : x))));
    await m.seleccionar('node-pl4nn1ng0001');
    expect(nombre().value).toBe('Plan\nthe season');
    // Focus and Enter without typing: nothing written.
    await act(async () => { nombre().focus(); nombre().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(m.banco().escritos).toBe(0);
    await escribirYSalir(nombre(), 'Plan\nthe season!', 'Enter');
    expect(m.nodo('node-pl4nn1ng0001').name).toBe('Plan\nthe season!');
    expect(nombre().value).toBe('Plan\nthe season!');
    // Shift+Enter is not a commit: the line break stays in the draft until Enter.
    const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { nombre().dispatchEvent(shift); });
    expect(shift.defaultPrevented).toBe(false);
    expect(m.banco().escritos).toBe(1);
    await escribirYSalir(nombre(), 'Plan\nthe\nseason!', 'Enter');
    expect(m.nodo('node-pl4nn1ng0001').name).toBe('Plan\nthe\nseason!');
    expect(m.banco().escritos).toBe(2);
  });

  it('Detach keeps the focus on Opens', async () => {
    const m = await montar('broken', BROKEN_ID);
    await m.seleccionar('node-m1ss1ngm4p01');
    await act(async () => boton(P.separar).click());
    expect(document.activeElement).toBe(abre());
  });

  it('a label needs text: emptied, it keeps its text and says why', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-n0t3l4b3l001');
    expect(container.querySelector('.panel-mapa select')).toBeNull();
    expect(container.querySelector('.panel-mapa .colores')).toBeNull();
    await escribirYSalir(nombre(), '   ');
    expect(nombre().value).toBe('Draft for the 2027 season');
    expect(panel().querySelector('[role="status"]')!.textContent).toBe(P.nombreObligatorio);
    expect(m.banco().escritos).toBe(0);
  });

  it('a process created this session is offered, and choosing it writes its id', async () => {
    const base = hotelWithMapsDocument();
    const id = newProcessId();
    const conNuevo = withProcesses(base, [...processesOf(base), { ...processesOf(base)[0]!, id, slug: 'housekeeping', name: 'Housekeeping' }]);
    const m = await montar(undefined, HOTEL_MAP_ID, conNuevo);
    await m.seleccionar('node-pl4nn1ng0001');
    expect(grupo(abre(), P.procesos)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive', 'Housekeeping']);
    await elegir(abre(), opcion(abre(), 'Housekeeping').value);
    expect(m.nodo('node-pl4nn1ng0001').target).toEqual({ process: id });
  });

  it('a map that would close a cycle is not offered, with a note; from Hotel, Back office is', async () => {
    const m = await montar(undefined, BACK_OFFICE_MAP_ID);
    await m.seleccionar('node-b1ll1ng00002');
    expect(grupo(abre(), P.mapas)).toEqual([]);
    expect(panel().textContent).toContain(P.notaCiclo);
    await act(async () => root.render(<></>));
    const h = await montar(undefined, HOTEL_MAP_ID);
    await h.seleccionar('node-pl4nn1ng0001');
    expect(grupo(abre(), P.mapas)).toEqual(['Back office']);
    expect(panel().textContent).not.toContain(P.notaCiclo);
  });

  it('a target already closing a cycle (variant cycle) is shown as it is, not offered again', async () => {
    const m = await montar('cycle', BACK_OFFICE_MAP_ID);
    await m.seleccionar('node-b4ckh0m30001');
    expect(abre().selectedOptions[0]!.textContent).toBe('Hotel');
    expect(abre().selectedOptions[0]!.disabled).toBe(true);
    expect(grupo(abre(), P.mapas)).toEqual([]);
  });
});

describe('unresolved targets and the problem list (#795, RM-02 § 8.2)', () => {
  it('broken variant: seven problems in lint order; the first selects its node; Pick another → Archive; Detach invents no name; not drawn selects nothing', async () => {
    const m = await montar('broken', BROKEN_ID);
    const lineas = (): HTMLLIElement[] => [...panel().querySelectorAll<HTMLLIElement>('.panel-mapa-problemas li')];
    expect(lineas().map((li) => li.querySelector('.mono')!.textContent)).toEqual([
      'W-MAPA-PROCESO-AUSENTE', 'W-MAPA-SUBMAPA-AUSENTE', 'W-MAPA-PADRE', 'W-MAPA-PADRE', 'W-MAPA-CICLO', 'W-MAPA-ELEMENTO', 'W-MAPA-ENLACE',
    ]);
    expect(lineas()[0]!.textContent).toContain('node-m1ss1ngpr0c1');
    expect(lineas()[1]!.textContent).toContain('node-m1ss1ngm4p01');
    expect(lineas()[4]!.textContent).toContain('node-s3lfc1rcl001');
    for (const li of lineas().slice(5)) {
      expect(li.querySelector('button')).toBeNull();
      expect(li.textContent).toContain(P.noDibujado);
    }
    await act(async () => lineas()[0]!.querySelector('button')!.click());
    expect(panel().textContent).toContain(P.procesoAusente('process-zz9m1ss1ng00'));
    expect(abre().getAttribute('aria-invalid')).toBe('true');
    expect(abre().selectedOptions[0]!.textContent).toBe(P.procesoAusente('process-zz9m1ss1ng00'));
    await act(async () => boton(P.elegirOtro).click());
    expect(document.activeElement).toBe(abre());
    await elegir(abre(), opcion(abre(), 'Archive').value);
    expect(m.nodo('node-m1ss1ngpr0c1').target).toEqual({ process: ARCHIVE });
    await m.seleccionar(null);
    expect(lineas().map((li) => li.querySelector('.mono')!.textContent)[0]).toBe('W-MAPA-SUBMAPA-AUSENTE');
    expect(lineas()).toHaveLength(6);

    await m.seleccionar('node-m1ss1ngm4p01');
    expect(panel().textContent).toContain(P.mapaAusente('map-n3w3rf0rm4t1'));
    await act(async () => boton(P.separar).click());
    const suelto = m.nodo('node-m1ss1ngm4p01');
    expect(Object.hasOwn(suelto, 'target')).toBe(false);
    expect(Object.hasOwn(suelto, 'name')).toBe(false);
    await m.deshacer();
    expect(m.nodo('node-m1ss1ngm4p01').target).toEqual({ map: 'map-n3w3rf0rm4t1' });
  });

  it('ids variant: node `constructor` misses process `constructor`; Pick another → Check-in writes its id; no process is named like a prototype member', async () => {
    const m = await montar('ids', 'constructor');
    await m.seleccionar('constructor');
    expect(panel().textContent).toContain(P.procesoAusente('constructor'));
    for (const n of ['constructor', 'toString', '__proto__']) expect(grupo(abre(), P.procesos)).not.toContain(n);
    await elegir(abre(), opcion(abre(), 'Check-in').value);
    expect(m.nodo('constructor').target).toEqual({ process: CHECK_IN });
  });

  it('nothing selected: the map name and description, and no problems for a clean map', async () => {
    await montar(undefined, HOTEL_MAP_ID);
    expect(panel().textContent).toContain(P.sinProblemas);
    const campos = [...panel().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].map((c) => c.value);
    expect(campos).toEqual(['Hotel', 'Macroprocesses of the hotel.']);
  });

  it('several selected: the count and no fields; a link: a line', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await act(async () => {
      const d = m.banco().lienzo!.diagrama()!;
      const registro = d.get<{ get(id: string): unknown }>('elementRegistry');
      d.get<Selection>('selection').select([registro.get('n:node-pl4nn1ng0001'), registro.get('n:node-ch3ck1n00001')] as never);
    });
    expect(panel().textContent).toBe(P.variosSeleccionados(2));
    await m.seleccionar('link-1n2out000001');
    expect(panel().textContent).toBe(P.enlaceSeleccionado);
  });
});

describe('colour and category (#795, RM-02 § 2.2, § 2.6)', () => {
  it('Check-out red: the palette fill on the canvas, "color": "red"; None removes it; each one ⌘Z', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-ch3ck0ut0001');
    const rojo = boton(en.propiedades.colores.rojo);
    expect(rojo.getAttribute('aria-pressed')).toBe('false');
    await act(async () => rojo.click());
    expect(m.nodo('node-ch3ck0ut0001').color).toBe('red');
    expect(container.querySelector('[data-element-id="n:node-ch3ck0ut0001"] .djs-visual rect')!.getAttribute('fill')).toBe('#FFCDD2');
    expect(boton(en.propiedades.colores.rojo).getAttribute('aria-pressed')).toBe('true');
    expect(panel().querySelector('output')!.textContent).toBe(en.propiedades.colores.rojo);
    await act(async () => boton(en.propiedades.colores.rojo).click());
    expect(m.banco().escritos).toBe(1);
    await act(async () => boton(en.propiedades.colores.ninguno).click());
    expect(Object.hasOwn(m.nodo('node-ch3ck0ut0001'), 'color')).toBe(false);
    await m.deshacer();
    expect(m.nodo('node-ch3ck0ut0001').color).toBe('red');
  });

  it('values variant: an unknown colour and an unknown category are shown and kept', async () => {
    const m = await montar('values', HOTEL_MAP_ID);
    const antes = m.mapa();
    await m.seleccionar('node-arch1v300001');
    expect(panel().querySelector('output')!.textContent).toBe(P.colorDesconocido('pink'));
    expect([...panel().querySelectorAll('.color-muestra[aria-pressed="true"]')]).toHaveLength(0);
    await m.seleccionar('node-supp0rt00001');
    expect(categoria().selectedOptions[0]!.textContent).toBe(P.otraCategoria('strategy'));
    expect(m.mapa()).toBe(antes);
    expect(m.nodo('node-arch1v300001').color).toBe('pink');
  });

  it('Guest stay Support: "category": "support"; None removes it', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    await m.seleccionar('node-c0r3gr0up001');
    expect(categoria().value).toBe('core');
    await elegir(categoria(), 'support');
    expect(m.nodo('node-c0r3gr0up001').category).toBe('support');
    await elegir(categoria(), '');
    expect(Object.hasOwn(m.nodo('node-c0r3gr0up001'), 'category')).toBe(false);
    await m.deshacer();
    await m.deshacer();
    expect(m.nodo('node-c0r3gr0up001').category).toBe('core');
  });
});

describe('the map\'s own fields (#795)', () => {
  it('name and description: committed once on blur, Esc drops the draft, an empty description removes the member', async () => {
    const m = await montar(undefined, HOTEL_MAP_ID);
    const [nombreMapa, descripcion] = [...panel().querySelectorAll<HTMLInputElement>('input, textarea')] as [HTMLInputElement, HTMLTextAreaElement];
    await escribirYSalir(nombreMapa, 'Grand hotel', 'Escape');
    expect(nombreMapa.value).toBe('Hotel');
    await escribirYSalir(nombreMapa, '  Grand hotel ');
    expect([m.mapa().name, m.mapa().revision, m.banco().escritos]).toEqual(['Grand hotel', 1, 1]);
    expect(nombreMapa.value).toBe('Grand hotel');
    await escribirYSalir(nombreMapa, 'Grand hotel  ');
    expect([nombreMapa.value, m.banco().escritos]).toEqual(['Grand hotel', 1]);
    await escribirYSalir(descripcion, '');
    expect(Object.hasOwn(m.mapa(), 'description')).toBe(false);
  });
});

describe('a 500-node map (#795)', () => {
  it('selection changes neither re-index nor re-lint the document, and each stays well under a second', async () => {
    const nodes: MapNode[] = [{ id: 'node-gr0up0000001', kind: 'group', x: -20, y: -20, width: 5100, height: 2100 }];
    for (let i = 0; i < 499; i++) {
      nodes.push({ id: `node-n${String(i).padStart(11, '0')}`, kind: 'process', x: (i % 25) * 200, y: Math.floor(i / 25) * 100, width: 160, height: 60,
        parent: 'node-gr0up0000001', target: { process: i % 2 === 0 ? CHECK_IN : `process-m1ss${String(i).padStart(8, '0')}` } });
    }
    const links: MapLink[] = nodes.slice(2).map((n, i) => ({ id: `link-l${String(i).padStart(11, '0')}`, kind: 'flow', from: nodes[i + 1]!.id, to: n.id }));
    const mapa: MapDocument = { formatVersion: 1, id: 'map-qu1n13nt0s01', name: 'Large', revision: 1, nodes, links };
    const m = await montar(undefined, mapa.id, { ...hotelWithMapsDocument(), maps: [mapa] });
    vi.mocked(mapIndex).mockClear();
    vi.mocked(lintMaps).mockClear();
    let peor = 0;
    for (let i = 1; i <= 40; i++) {
      const t = performance.now();
      await m.seleccionar(i % 4 === 0 ? null : nodes[i * 10]!.id);
      peor = Math.max(peor, performance.now() - t);
    }
    expect(panel().querySelectorAll('.panel-mapa-problemas li').length).toBeGreaterThan(200);
    expect(vi.mocked(mapIndex).mock.calls.length).toBeLessThanOrEqual(1);
    expect(vi.mocked(lintMaps).mock.calls.length).toBeLessThanOrEqual(1);
    // jsdom is far slower than the page; the bound catches a blow-up.
    expect(peor).toBeLessThan(1_000);
  }, 60_000);
});

it('a text typed in a field and not written yet counts as pending; Esc and leaving the field clear it (#1046)', async () => {
  const m = await montar(undefined, HOTEL_MAP_ID);
  const nombreDelMapa = panel().querySelector<HTMLInputElement>('input[type="text"]')!;
  await escribirYSalir(nombreDelMapa, 'Hotel TYPED', 'nada');
  expect(hayBorradorPendiente()).toBe(true);
  expect(hayBorradorDeMapa(), 'an undo must not draw the map over it (#1164)').toBe(true);
  await escribirYSalir(nombreDelMapa, 'Hotel TYPED', 'Escape');
  expect(hayBorradorPendiente()).toBe(false);
  await escribirYSalir(nombreDelMapa, 'Hotel TYPED', 'nada');
  await act(async () => confirmarEdicionEnCurso());
  expect(hayBorradorPendiente()).toBe(false);
  expect(m.mapa().name).toBe('Hotel TYPED');
});

it('an object box is not titled as a label: its own title, the name of its object as placeholder, the colour, no «Opens» (#1154)', async () => {
  const m = await montar(undefined, APPLICATIONS_MAP_ID, mapKindsHotel());
  await m.seleccionar('node-pms000000001');
  expect(panel().querySelector('h2')!.textContent).toBe('Object box');
  expect(es.mapas.modelado.objeto).toBe('Caja de objeto');
  expect([nombre().value, nombre().placeholder]).toEqual(['', 'Property system']);
  expect(abre).toThrow();
  const { target } = m.nodo('node-pms000000001');
  await act(async () => boton(en.propiedades.colores.rojo).click());
  expect(m.nodo('node-pms000000001')).toMatchObject({ color: 'red', target });
});

describe('kinds and object boxes (#1165)', () => {
  const PAY = 'node-pay000000001';
  const clase = (): HTMLSelectElement | undefined => [...panel().querySelectorAll<HTMLLabelElement>('label.campo')].find((l) => l.querySelector('span')?.textContent === en.mapas.tipo)?.querySelector('select') ?? undefined;
  const combo = (): HTMLInputElement | null => panel().querySelector<HTMLInputElement>('input[role="combobox"]');
  const filas = (): string[] => [...panel().querySelectorAll('[role="option"]')].map((o) => o.textContent!);
  const grupos = (): string[] => [...panel().querySelectorAll('.selector-catalogo-grupo')].map((o) => o.textContent!);
  const elegirFila = async (texto: string): Promise<void> => {
    await act(async () => { [...panel().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === texto)!.click(); });
  };
  const conNodos = (nodos: MapNode[], kind?: string): ProjectDocument => {
    const doc = mapKindsHotel();
    return { ...doc, maps: doc.maps!.map((m) => (m.id !== APPLICATIONS_MAP_ID ? m : withMapKind({ ...m, nodes: [...m.nodes, ...nodos] }, kind))) };
  };
  const caja = (id: string, target?: { type: string; object: string }): MapNode => ({ id, kind: 'object', x: 0, y: 900, width: 180, height: 72, ...(target ? { target } : {}) });

  it('the kind changes from the map panel and back, the nodes untouched; an unknown one shows in quotes; none without onTipo', async () => {
    await montar(undefined, APPLICATIONS_MAP_ID, conNodos([], 'applications'));
    expect(clase()).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(container);
    const m = await montar(undefined, APPLICATIONS_MAP_ID, conNodos([], 'applications'), () => {});
    const nodos = m.mapa().nodes;
    expect(clase()!.value).toBe('applications');
    await elegir(clase()!, '');
    expect(Object.hasOwn(m.mapa(), 'kind')).toBe(false);
    await elegir(clase()!, 'applications');
    expect(m.mapa().kind).toBe('applications');
    expect(m.mapa().nodes).toBe(nodos);
    await act(async () => root.unmount());
    root = createRoot(container);
    await montar(undefined, APPLICATIONS_MAP_ID, conNodos([], 'constructor'), () => {});
    expect(clase()!.selectedOptions[0]!.textContent).toBe('«constructor»');
  });

  it('a resolved box: what it shows, Open, Pick another of its type only, and Detach that takes the name', async () => {
    const abiertos: unknown[] = [];
    const m = await montar(undefined, APPLICATIONS_MAP_ID, mapKindsHotel(), (d) => abiertos.push(d));
    await m.seleccionar(PAY);
    expect(panel().textContent).toContain('System: Payment gateway');
    await act(async () => boton(P.abrirObjeto).click());
    expect(abiertos).toEqual([{ type: 'system', object: PAYMENT_GATEWAY }]);
    await act(async () => boton(P.elegirOtro).click());
    expect(document.activeElement).toBe(combo());
    expect(filas()).toEqual(['Payment gateway · System', 'Property system · System']);
    await elegirFila('Property system · System');
    expect(m.nodo(PAY).target).toEqual({ type: 'system', object: PROPERTY_SYSTEM });
    expect(combo()).toBeNull();
    expect(document.activeElement).toBe(boton(P.elegirOtro));
    await act(async () => boton(P.separar).click());
    expect(m.nodo(PAY)).not.toHaveProperty('target');
    expect(m.nodo(PAY).name).toBe('Property system');
    expect(document.activeElement).toBe(boton(P.elegir));
  });

  it('a placeholder offers the types of the map kind, and every registered type on a process map; no Create, no persons', async () => {
    const m = await montar(undefined, APPLICATIONS_MAP_ID, conNodos([caja('hueco')], 'documents'));
    await m.seleccionar('hueco');
    await act(async () => boton(P.elegir).click());
    expect(filas()).toEqual(['Registration card · Document']);
    await act(async () => root.unmount());
    root = createRoot(container);
    const p = await montar(undefined, APPLICATIONS_MAP_ID, conNodos([caja('hueco')]));
    await p.seleccionar('hueco');
    await act(async () => boton(P.elegir).click());
    expect(grupos()).toEqual(['Documents', 'Systems']);
    await escribirYSalir(combo()!, 'Booking portal', 'nada');
    expect(filas()).toEqual([]);
  });

  it('a broken box and a person target: the panel shows the id, Detach invents no name; the canvas does not say it', async () => {
    const m = await montar(undefined, APPLICATIONS_MAP_ID, conNodos([caja('roto', { type: 'system', object: 'person-ana' }), caja('plano', { type: 'person', object: 'person-ana' })]));
    const dibujado = (id: string): string => container.querySelector(`[data-element-id="n:${id}"] .djs-visual`)!.textContent!;
    for (const id of ['roto', 'plano']) {
      expect(dibujado(id).replace(/\s/g, ''), id).toContain('aperson(nameleftout)');
      expect(dibujado(id), id).not.toContain('person-ana');
    }
    await m.seleccionar('roto');
    expect(panel().textContent).toContain('Missing system person-ana');
    await act(async () => boton(P.separar).click());
    expect(m.nodo('roto')).not.toHaveProperty('target');
    expect(m.nodo('roto')).not.toHaveProperty('name');
    await m.seleccionar('plano');
    expect(panel().textContent).toContain('person person-ana');
    expect(boton(P.elegirOtro)).toBeUndefined();
  });
});

describe('the numbers of an object box (#1167)', () => {
  const doc = mapKindsHotel();
  const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  const pintar = (seleccion: string[], relaciones: Parameters<typeof MapNodePanel>[0]['relaciones']): Promise<void> => act(async () => root.render(
    <MapNodePanel documento={doc} mapa={mapa} seleccion={seleccion} relaciones={relaciones} onNodo={() => false} onSeleccionar={() => false} onMapa={() => {}} />));

  it('are said in the panel; while reading, it says so; with unread processes, at least and how many', async () => {
    const r = mapRelations(doc, mapa.id, await usageIndex(doc));
    const numeros = (): string | undefined => container.querySelector('.panel-mapa-numeros')?.textContent ?? undefined;
    await pintar(['node-pms000000001'], { estado: 'leyendo' });
    expect(numeros()).toBeUndefined();
    expect(container.textContent).toContain(en.mapas.relaciones.leyendo);
    await pintar(['node-pms000000001'], { estado: 'listas', relaciones: r, ilegibles: [] });
    expect(numeros()).toBe('Used by 1 process');
    await pintar(['node-pay000000001'], { estado: 'listas', relaciones: { ...r, partial: true }, ilegibles: ['Billing'] });
    expect(numeros()).toBe('Used by at least 0 processes');
    expect(container.textContent).toContain('1 process cannot be read');
    // A placeholder says no number.
    await pintar(['node-l0yalty00001'], { estado: 'listas', relaciones: r, ilegibles: [] });
    expect(numeros()).toBeUndefined();
  });
});

it('the notices of the panel are inset as the rest of it, and not announced (#1167)', async () => {
  const doc = mapKindsHotel();
  const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  await act(async () => root.render(<MapNodePanel documento={doc} mapa={mapa} seleccion={[]} relaciones={{ estado: 'leyendo' }} onNodo={() => false} onSeleccionar={() => false} onMapa={() => {}} />));
  const aviso = container.querySelector('.panel-mapa > .mapa-avisos')!;
  expect(aviso.getAttribute('role')).toBeNull();
  expect(readFileSync(resolve(import.meta.dirname, '../app.css'), 'utf8')).toContain('.panel-mapa > .mapa-avisos { margin: 0 12px 12px; }');
});
