// @vitest-environment jsdom
/**
 * The process tree (#735): `ProcessTree` over the synthetic Hotel repository
 * (`RaciView.fixture.ts`, `docs/EXAMPLES_POLICY.md`). What the dialog shows is checked against the
 * engine's `processTree` computed here on its own. The shell's side (File menu, ⌘K, the live
 * canvas, the switch of process) is `App.tsx`'s `cambiarProceso`/`irAUso`, shared with the RACI view.
 */
import { processesOf, processTree, withProcesses, type MapUse, type ProcessDocument, type ProcessTreeNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { ProcessTree } from './ProcessTree';
import { hotelWithMapsDocument } from './maps.fixture';
import { MODELOS_ILEGIBLES } from './modelosIlegibles.fixture';
import { hotelRepository } from './RaciView.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A = T.arbolProcesos;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

interface Montado {
  abrir: ReturnType<typeof vi.fn<(slug: string) => void>>;
  ir: ReturnType<typeof vi.fn<(destino: { slug: string; element: string }) => void>>;
  cerrado: ReturnType<typeof vi.fn<() => void>>;
  mapa: ReturnType<typeof vi.fn<(uso: MapUse) => void>>;
}

/** Mounts the dialog over `documento` with `enLienzo` on the canvas, and waits for the tree. */
async function montar(documento: ProjectDocument, enLienzo = 'check-in', antes?: HTMLElement): Promise<Montado> {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  antes?.focus();
  const raiz = createRoot(contenedor);
  const abrir = vi.fn<(slug: string) => void>();
  const ir = vi.fn<(destino: { slug: string; element: string }) => void>();
  const cerrado = vi.fn<() => void>();
  const mapa = vi.fn<(uso: MapUse) => void>();
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <ProcessTree leer={async () => ({ documento, enLienzo })} onAbrir={abrir} onIr={ir} onMapa={mapa} onCerrar={() => { cerrado(); setAbierto(false); }} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await vi.waitFor(() => { expect(document.querySelector('[role="tree"]')).not.toBeNull(); });
  return { abrir, ir, cerrado, mapa };
}

const dialogo = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog.arbol-procesos');

/** A tree item as the dialog draws it: name, marks, the call activities that reach it, children. */
interface Dibujado { nombre: string; marcas: string[]; llamadas: string[]; hijos: Dibujado[] }
function leerNodo(li: Element): Dibujado {
  const fila = li.querySelector(':scope > .arbol-fila')!;
  return {
    nombre: fila.querySelector('.arbol-nombre')!.textContent!,
    marcas: [...fila.querySelectorAll('.ciclo')].map((m) => m.textContent!),
    llamadas: [...fila.querySelectorAll('.arbol-llamadas button')].map((b) => b.textContent!),
    hijos: [...li.querySelectorAll(':scope > ul[role="group"] > [role="treeitem"]')].map(leerNodo),
  };
}
const dibujado = (): Dibujado[] => [...document.querySelectorAll('[role="tree"] > [role="treeitem"]')].map(leerNodo);

/** What the dialog must draw for `documento`, from the engine's `processTree` alone. */
function esperado(documento: ProjectDocument): Dibujado[] {
  const arbol = processTree(documento);
  const nombres = new Map(processesOf(documento).map((p) => [p.slug, p.name]));
  const nodo = (n: ProcessTreeNode, padre?: string): Dibujado => ({
    nombre: nombres.get(n.slug)!,
    marcas: [...(n.cycle ? [A.ciclo] : []), ...(n.truncated ? [A.cortado] : [])],
    llamadas: padre === undefined ? [] : n.elements.map((e) => arbol.calls[padre]!.find((c) => c.element === e)!.name ?? e),
    hijos: n.children.map((h) => nodo(h, n.slug)),
  });
  return arbol.roots.map((r) => nodo(r));
}

const nodos = (nombre: string): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((li) => li.querySelector(':scope > .arbol-fila .arbol-nombre')!.textContent === nombre);
async function elegir(nombre: string): Promise<void> {
  await act(async () => { nodos(nombre)[0]!.focus(); });
}
const rutas = (): string[] => [...document.querySelectorAll('.arbol-rutas li')].map((li) => li.textContent!);
const detalle = (): string => document.querySelector('.arbol-detalle')!.textContent!;

/** The Hotel with `cambiar` applied to the process `slug`'s XML. */
function conXml(doc: ProjectDocument, slug: string, cambiar: (xml: string) => string): ProjectDocument {
  return withProcesses(doc, processesOf(doc).map((p): ProcessDocument => (p.slug === slug ? { ...p, model: { ...p.model, xml: cambiar(p.model.xml) } } : p)));
}

describe('process tree (#735)', () => {
  it('the Hotel: the view equals `processTree` of the document', async () => {
    const doc = hotelRepository();
    await montar(doc);
    expect(dibujado()).toEqual(esperado(doc));
    expect(dibujado()).toEqual([
      { nombre: 'Check-in', marcas: [], llamadas: [], hijos: [
        { nombre: 'Billing', marcas: [], llamadas: ['Bill the stay'], hijos: [{ nombre: 'Archive', marcas: [], llamadas: ['Archive papers'], hijos: [] }] },
      ] },
      { nombre: 'Check-out', marcas: [], llamadas: [], hijos: [
        { nombre: 'Billing', marcas: [], llamadas: ['Bill the stay'], hijos: [{ nombre: 'Archive', marcas: [], llamadas: ['Archive papers'], hijos: [] }] },
      ] },
    ]);
    // Levels and the canvas process.
    expect(nodos('Archive').map((li) => li.getAttribute('aria-level'))).toEqual(['3', '3']);
    expect([...document.querySelectorAll('[aria-current="true"]')].map((li) => li.getAttribute('data-slug'))).toEqual(['check-in']);
    expect(document.activeElement).toBe(nodos('Check-in')[0]);
  });

  it('«Used in»: Billing, Archive and a root', async () => {
    await montar(hotelRepository());
    await elegir('Billing');
    expect(rutas()).toEqual(['Check-in › Billing', 'Check-out › Billing']);
    expect(nodos('Billing').every((li) => li.getAttribute('aria-selected') === 'true')).toBe(true);
    await elegir('Archive');
    expect(rutas()).toEqual(['Check-in › Billing › Archive', 'Check-out › Billing › Archive']);
    expect([...document.querySelectorAll('.arbol-rutas li')].map((li) => li.querySelectorAll('button').length)).toEqual([3, 3]);
    await elegir('Check-in');
    expect(rutas()).toEqual([]);
    expect(detalle()).toContain(A.sinLlamadas);
  });

  it('a breadcrumb segment opens its process, after closing', async () => {
    const m = await montar(hotelRepository());
    await elegir('Archive');
    const segmento = [...document.querySelectorAll<HTMLButtonElement>('.arbol-rutas li')[1]!.querySelectorAll('button')].find((b) => b.textContent === 'Check-out')!;
    await act(async () => { segmento.click(); });
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(m.abrir).toHaveBeenCalledWith('check-out');
    expect(dialogo()).toBeNull();
  });

  it('unresolved calls: Notify partner of Check-out, and it navigates to the call activity', async () => {
    const m = await montar(hotelRepository());
    const filas = [...document.querySelectorAll('.arbol-sin-resolver li')];
    expect(filas.map((li) => li.textContent)).toEqual([`Check-out › Notify partner${A.noExiste('Process_Missing')}`]);
    await act(async () => { filas[0]!.querySelector('button')!.click(); });
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(m.ir).toHaveBeenCalledWith({ slug: 'check-out', element: 'Call_Partner' });
    expect(m.abrir).not.toHaveBeenCalled();
  });

  it('an empty calledElement is listed as such', async () => {
    await montar(conXml(hotelRepository(), 'billing', (xml) => xml.replace('calledElement="Process_Archive"', '')));
    expect([...document.querySelectorAll('.arbol-sin-resolver li')].map((li) => li.textContent)).toEqual([
      `Billing › Archive papers${A.sinDestino}`,
      `Check-out › Notify partner${A.noExiste('Process_Missing')}`,
    ]);
  });

  it('Enter, double-click or «Open» on a node opens its process', async () => {
    const m = await montar(hotelRepository());
    await act(async () => { nodos('Archive')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(m.abrir).toHaveBeenCalledWith('archive');
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(dialogo()).toBeNull();

    const m2 = await montar(hotelRepository());
    await act(async () => { nodos('Billing')[1]!.querySelector('.arbol-nombre')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(m2.abrir).toHaveBeenCalledWith('billing');
    expect(m2.abrir).toHaveBeenCalledOnce();

    const m3 = await montar(hotelRepository());
    await elegir('Check-out');
    const abrir = [...document.querySelectorAll<HTMLButtonElement>('.arbol-detalle button')].find((b) => b.textContent === A.abrirProceso)!;
    await act(async () => { abrir.click(); });
    expect(m3.abrir).toHaveBeenCalledWith('check-out');
  });

  it('a call activity under a node opens the calling process with it selected', async () => {
    const m = await montar(hotelRepository());
    // Check-in → Billing: its `Bill the stay` is Check-in's.
    const billing = nodos('Billing')[0]!;
    const boton = billing.querySelector<HTMLButtonElement>(':scope > .arbol-fila .arbol-llamadas button')!;
    expect(boton.textContent).toBe('Bill the stay');
    await act(async () => { boton.click(); });
    expect(m.ir).toHaveBeenCalledWith({ slug: 'check-in', element: 'Call_Bill' });
    expect(m.abrir).not.toHaveBeenCalled();
    expect(m.cerrado).toHaveBeenCalledOnce();
  });

  it('Escape closes and the focus goes back', async () => {
    const boton = document.createElement('button');
    document.body.append(boton);
    const m = await montar(hotelRepository(), 'check-in', boton);
    await act(async () => { dialogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(boton);
  });

  it('a cycle (Archive calls Check-in) is shown broken and does not hang', async () => {
    const doc = conXml(hotelRepository(), 'archive', (xml) =>
      xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" name="Start over" calledElement="Process_CheckIn" /></bpmn:process>'));
    await montar(doc, 'archive');
    expect(dibujado()).toEqual(esperado(doc));
    // Check-in is called from below it now, so Check-out is the one root (`processTree`'s rule):
    // Check-out → Billing → Archive → Check-in, and Billing below that is the cycle leaf.
    expect(dibujado()).toEqual([
      { nombre: 'Check-out', marcas: [], llamadas: [], hijos: [
        { nombre: 'Billing', marcas: [], llamadas: ['Bill the stay'], hijos: [
          { nombre: 'Archive', marcas: [], llamadas: ['Archive papers'], hijos: [
            { nombre: 'Check-in', marcas: [], llamadas: ['Start over'], hijos: [
              { nombre: 'Billing', marcas: [A.ciclo], llamadas: ['Bill the stay'], hijos: [] },
            ] },
          ] },
        ] },
      ] },
    ]);
    const hoja = nodos('Billing')[1]!;
    expect(hoja.getAttribute('aria-expanded')).toBeNull();
    expect(hoja.getAttribute('aria-describedby')).not.toBeNull();
  });

  it('a one-process project: one node and no Unresolved section', async () => {
    const solo = withProcesses(hotelRepository(), [processesOf(hotelRepository()).find((p) => p.slug === 'archive')!]);
    await montar(solo, 'archive');
    expect(dibujado()).toEqual([{ nombre: 'Archive', marcas: [], llamadas: [], hijos: [] }]);
    expect(document.querySelector('.arbol-sin-resolver')).toBeNull();
    expect(document.body.textContent).not.toContain(A.sinResolver);
  });

  it('names with markup and a `constructor` slug render as text', async () => {
    const doc = withProcesses(hotelRepository(), processesOf(hotelRepository()).map((p) => (p.slug === 'billing' ? { ...p, slug: 'constructor', name: 'Bill <b>&amp; "x"' } : p)));
    await montar(doc);
    expect(nodos('Bill <b>&amp; "x"')).toHaveLength(2);
    expect(document.querySelector('[role="tree"] b')).toBeNull();
    await elegir('Archive');
    expect(rutas()).toEqual(['Check-in › Bill <b>&amp; "x" › Archive', 'Check-out › Bill <b>&amp; "x" › Archive']);
  });

  it('in Spanish', async () => {
    setLocale('es');
    await montar(hotelRepository());
    expect(dialogo()!.querySelector('h2')!.textContent).toBe(ES.arbolProcesos.titulo);
    expect(document.body.textContent).toContain(ES.arbolProcesos.sinResolver);
    expect(document.body.textContent).toContain(ES.arbolProcesos.sinLlamadas);
  });

  it('a tree past the engine caps says so: the tree and the «used in» paths are cut', async () => {
    // A root calling 101 processes that each call the same 100: 1 + 101 + 101 × 100 nodes, over
    // the 10 000 cap; each of the 100 has 101 paths, over the cap of 100.
    const xml = (id: string, llama: readonly string[]): string =>
      `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D_${id}" targetNamespace="urn:t"><bpmn:process id="${id}">${
        llama.map((destino, i) => `<bpmn:callActivity id="C_${i}" calledElement="${destino}" />`).join('')}</bpmn:process></bpmn:definitions>`;
    const proceso = (id: string, llama: readonly string[]): ProcessDocument =>
      ({ slug: id.toLowerCase(), name: id, model: { id, name: 'model.bpmn', xml: xml(id, llama), revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] });
    const bs = Array.from({ length: 100 }, (_, i) => `B${i}`);
    const as = Array.from({ length: 101 }, (_, i) => `A${i}`);
    const doc = withProcesses(hotelRepository(), [proceso('Root', as), ...as.map((a) => proceso(a, bs)), ...bs.map((b) => proceso(b, []))]);
    const arbol = processTree(doc);
    expect(arbol.truncated).toBe(true);
    expect(arbol.usedIn['b0']!.truncated).toBe(true);

    await montar(doc, 'root');
    expect(dialogo()!.textContent).toContain(A.arbolTruncado);
    expect([...document.querySelectorAll('.ciclo')].some((m) => m.textContent === A.cortado)).toBe(true);
    await elegir('B0');
    expect(detalle()).toContain(A.rutasTruncadas);
    expect(rutas()).toHaveLength(100);
  }, 60_000);
});

describe('«On maps» under «Used in» (#796, RM-02 § 6)', () => {
  const enMapas = (): string[] => [...document.querySelectorAll('.arbol-en-mapas li')].map((li) => li.textContent!);

  it('Billing: the callers as before and, separately, the map nodes in mapIndex order; one opens that map at the node', async () => {
    const m = await montar(hotelWithMapsDocument());
    await elegir('Billing');
    expect(rutas()).toEqual(['Check-in › Billing', 'Check-out › Billing']);
    expect(enMapas()).toEqual(['Back office › Billing', 'Hotel › Billing']);
    expect(detalle()).toContain(A.enMapas);
    await elegir('Check-in');
    expect(enMapas()).toEqual(['Hotel › Check-in']);
    await elegir('Billing');
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.arbol-en-mapas button')].find((b) => b.textContent === 'Hotel › Billing')!.click());
    expect(m.cerrado).toHaveBeenCalledTimes(1);
    expect(m.mapa).toHaveBeenCalledWith({ map: 'map-h0t3lm4pr00t', node: 'node-b1ll1ng00001' });
    expect(dialogo()).toBeNull();
  });

  it('a process on no map (Housekeeping, added with «+»): «Not on any map»; a repository without maps has no such list', async () => {
    const doc = hotelWithMapsDocument();
    const billing = processesOf(doc).find((p) => p.slug === 'billing')!;
    await montar(withProcesses(doc, [...processesOf(doc), { ...billing, id: 'process-h0usek33p1ng', slug: 'housekeeping', name: 'Housekeeping' }]));
    await elegir('Housekeeping');
    expect(enMapas()).toEqual([]);
    expect(detalle()).toContain(A.enNingunMapa);
    for (const d of desmontar.splice(0)) d();
    await montar(hotelRepository());
    await elegir('Billing');
    expect(detalle()).not.toContain(A.enMapas);
  });
});

describe('processes that cannot be read (#1050)', () => {
  /** A model that still declares its id, and that the reader refuses. */
  const tareaRota = (xml: string): string => xml.replace(/(<(?:bpmn:)?process\b[^>]*>)/, '$1<bpmn:task id="1-x" />');
  const rotos = (doc: ProjectDocument, ...slugs: string[]): ProjectDocument => slugs.reduce((d, slug) => conXml(d, slug, () => '<nope {'), doc);
  const motivos = (): string[] => [...document.querySelectorAll('.arbol-ilegible')].map((m) => m.textContent!);
  const aviso = (): string => dialogo()!.querySelector('p[role="status"]')!.textContent!;
  /** The models are parsed after the tree is up. */
  const leidos = (): Promise<void> => act(async () => { await new Promise((listo) => { setTimeout(listo, 300); }); });

  it('the tree names Billing as unreadable, with words only, and says so for a call to it; also with the process id `constructor`', async () => {
    const doc = hotelRepository();
    const conId = withProcesses(doc, processesOf(doc).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, id: 'constructor' } } : p)));
    const llama = conXml(conId, 'check-in', (xml) => xml.replace(/calledElement="[^"]*"/, 'calledElement="constructor"'));
    await montar(rotos(llama, 'billing'));
    await leidos();
    expect(motivos()).toEqual([A.ilegible(T.catalogo.xmlRoto)]);
    expect(nodos('Billing')[0]!.textContent).toContain('Lila cannot read or rewrite it: its BPMN is not valid XML');
    expect(aviso()).toBe(A.ilegibles(1));
    expect(document.querySelector('.arbol-sin-resolver')!.textContent).toContain(A.llamadaIlegible('Billing', T.catalogo.xmlRoto));
    expect(dialogo()!.textContent).not.toContain('{');
    await act(async () => { setLocale('es'); });
    expect(aviso()).toBe(ES.arbolProcesos.ilegibles(1));
  });

  it.each(MODELOS_ILEGIBLES)('%s: a reason in words, in EN and ES', async (_nombre, romper, razon) => {
    await montar(conXml(hotelRepository(), 'archive', romper));
    await leidos();
    expect(new Set(motivos())).toEqual(new Set([A.ilegible(T.catalogo[razon])]));
    await act(async () => { setLocale('es'); });
    // Read when the tree opened: the sentence changes with the language, the reason on the next opening.
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
    await montar(conXml(hotelRepository(), 'archive', romper));
    await leidos();
    expect(new Set(motivos())).toEqual(new Set([ES.arbolProcesos.ilegible(ES.catalogo[razon])]));
  });

  it('a model that declares another id is not the one a call to its held id means', async () => {
    const doc = hotelRepository();
    const caduco = withProcesses(doc, processesOf(doc).map((p) => (p.slug === 'billing'
      ? { ...p, model: { ...p.model, id: 'Process_Gone', xml: tareaRota(p.model.xml) } } : p)));
    await montar(conXml(caduco, 'check-in', (xml) => xml.replace(/calledElement="[^"]*"/, 'calledElement="Process_Gone"')));
    await leidos();
    expect(motivos()).toHaveLength(1);
    expect(document.querySelector('.arbol-sin-resolver')!.textContent).toContain(A.noExiste('Process_Gone'));
  });

  it('every process unreadable: each is listed with why', async () => {
    const doc = hotelRepository();
    const slugs = processesOf(doc).map((p) => p.slug);
    await montar(rotos(doc, ...slugs));
    await leidos();
    expect(motivos()).toHaveLength(slugs.length);
    expect(dibujado().map((n) => n.nombre)).toEqual(processesOf(doc).map((p) => p.name));
    expect(aviso()).toBe(A.ilegibles(slugs.length));
  });

  it('a repository that reads whole says nothing', async () => {
    await montar(hotelRepository());
    await leidos();
    expect(motivos()).toEqual([]);
    expect(aviso()).toBe('');
  });
});
