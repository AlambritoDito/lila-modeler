// @vitest-environment jsdom
/**
 * «Called process» of a call activity (#735): `PanelPropiedades` over real bpmn-moddle and a real
 * diagram-js `CommandStack` with bpmn-js's `UpdateModdlePropertiesHandler`, so ⌘Z/⌘⇧Z on the
 * field are the canvas's own. The processes it offers are `procesosLlamables` over the synthetic
 * Hotel (`RaciView.fixture.ts`), and what it writes is read back with the engine's `processTree`.
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import UpdateModdlePropertiesHandler from 'bpmn-js/lib/features/modeling/cmd/UpdateModdlePropertiesHandler';
import CommandStack from 'diagram-js/lib/command/CommandStack';
import EventBus from 'diagram-js/lib/core/EventBus';
import Selection from 'diagram-js/lib/features/selection/Selection';
import { processesOf, processTree, withProcesses, type ProcessDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { setLocale } from './i18n';
import type { Modelador, Servicios } from './Modeler.js';
import { PanelPropiedades, procesosLlamables, type ElementoLienzo, type ElementoModdle, type Escritor, type ProcesoLlamable } from './PropertiesPanel.js';
import { hotelRepository } from './RaciView.fixture';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = T.propiedades;
const HOTEL = processesOf(hotelRepository());
const proceso = (slug: string): ProcessDocument => HOTEL.find((p) => p.slug === slug)!;

function* recorrer(el: ModdleElement): Generator<ModdleElement> {
  if (typeof el.id === 'string') yield el;
  for (const hijo of [...(el.rootElements ?? []), ...(el.flowElements ?? [])] as ModdleElement[]) yield* recorrer(hijo);
}

interface Banco {
  modelador: Modelador;
  clic(id: string): void;
  commandStack: CommandStack;
  exportar(): Promise<string>;
}

async function banco(xml: string): Promise<Banco> {
  const moddle = BpmnModdle({ lila });
  const { rootElement: definitions } = await moddle.fromXML(xml);
  const eventBus = new EventBus();
  const raizModdle = (definitions.rootElements ?? []).find((el) => el.$type === 'bpmn:Process')!;
  const raiz = { id: raizModdle.id as string, type: raizModdle.$type as string, businessObject: raizModdle as unknown as ElementoModdle };
  const selection = new Selection(eventBus, { getRootElement: () => raiz, findRoot: () => raiz } as never);
  const commandStack = new CommandStack(eventBus, { get: () => undefined } as never);
  commandStack.register('element.updateModdleProperties', new UpdateModdlePropertiesHandler({ filter: () => [] } as never));
  const figuras = new Map<string, ElementoLienzo>();
  for (const el of recorrer(definitions)) figuras.set(el.id as string, { id: el.id as string, type: el.$type as string, businessObject: el as unknown as ElementoModdle });
  const escritor: Escritor = {
    modeling: {
      updateProperties: () => { throw new Error('the field writes through updateModdleProperties'); },
      updateModdleProperties: (element, moddleElement, properties) => {
        commandStack.execute('element.updateModdleProperties', { element, moddleElement, properties });
      },
    },
    bpmnFactory: { create: (tipo, atributos) => moddle.create(tipo, atributos) as ElementoModdle },
  };
  const elementRegistry: Servicios['elementRegistry'] = { filter: (prueba) => [...figuras.values()].map((f) => ({ type: f.type, parent: {} })).filter(prueba) };
  const modelador = {
    exportar: async () => (await moddle.toXML(definitions, { format: true })).xml,
    servicios: { ...escritor, selection, rootElement: () => raiz, elementRegistry },
    suscribir: (eventos: string[], escuchar: () => void) => {
      eventBus.on(eventos, escuchar);
      return () => { eventBus.off(eventos, escuchar); };
    },
  } as unknown as Modelador;
  return {
    modelador,
    commandStack,
    clic: (id) => { act(() => { selection.select([figuras.get(id)!] as never); }); },
    exportar: modelador.exportar,
  };
}

const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

function montar(modelador: Modelador, llamables: readonly ProcesoLlamable[] | undefined): HTMLElement {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  act(() => { raiz.render(<PanelPropiedades modelador={modelador} pestana="propiedades" llamables={llamables} />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}

const campo = (raiz: HTMLElement, etiqueta: string = P.procesoLlamado): HTMLSelectElement | null => raiz.querySelector(`select[aria-label="${etiqueta}"]`);
const mostrado = (select: HTMLSelectElement): string => select.selectedOptions[0]!.textContent!;
function elegir(select: HTMLSelectElement, texto: string): void {
  const opcion = [...select.options].find((o) => o.textContent === texto)!;
  act(() => {
    select.value = opcion.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const calledElement = (xml: string, id: string): string | null =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector(`[id="${id}"]`)!.getAttribute('calledElement');

/** The Hotel with `slug`'s model replaced by `xml`, as a save would write it. */
const conModelo = (slug: string, xml: string) =>
  withProcesses(hotelRepository(), HOTEL.map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml } } : p)));

describe('«Called process» of a call activity (#735)', () => {
  it('offers the other processes, each with the BPMN process id a call names it by', () => {
    expect(procesosLlamables(HOTEL, 2)).toEqual([
      { slug: 'check-in', name: 'Check-in', ids: ['Process_CheckIn'], processId: 'Process_CheckIn' },
      { slug: 'billing', name: 'Billing', ids: ['Process_Billing'], processId: 'Process_Billing' },
      { slug: 'archive', name: 'Archive', ids: ['Process_Archive'], processId: 'Process_Archive' },
    ]);
    // One process: no field.
    expect(procesosLlamables([proceso('archive')], 0)).toBeUndefined();
    expect(procesosLlamables([], 0)).toBeUndefined();
  });

  it('a process another one also declares cannot be told apart: offered, not choosable', () => {
    // Archive's model declares Billing's id too (a second pool): neither can be named.
    const archive = proceso('archive');
    const doble = { ...archive, model: { ...archive.model, xml: archive.model.xml.replace('</bpmn:definitions>', '<bpmn:process id="Process_Billing" /></bpmn:definitions>') } };
    const lista = HOTEL.map((p) => (p.slug === 'archive' ? doble : p));
    const ofrecidos = procesosLlamables(lista, 2)!;
    expect(ofrecidos.find((p) => p.slug === 'billing')!.processId).toBeUndefined();
    // Archive declares two ids: its `model.id` is the one a call writes, and Billing's is shared.
    expect(ofrecidos.find((p) => p.slug === 'archive')!.processId).toBe('Process_Archive');
  });

  it('Check-out: Bill the stay shows Billing; a task has no field', async () => {
    const b = await banco(proceso('check-out').model.xml);
    const raiz = montar(b.modelador, procesosLlamables(HOTEL, 2));
    b.clic('Call_Bill');
    expect(mostrado(campo(raiz)!)).toBe('Billing');
    expect([...campo(raiz)!.options].map((o) => o.textContent)).toEqual([P.procesoLlamadoNinguno, 'Check-in', 'Billing', 'Archive']);
    expect(campo(raiz)!.getAttribute('aria-invalid')).toBe('false');
    b.clic('Task_Close');
    expect(campo(raiz)).toBeNull();
  });

  it('Notify partner: unresolved, kept; Archive writes its process id, one ⌘Z restores it, redo again', async () => {
    const b = await banco(proceso('check-out').model.xml);
    const raiz = montar(b.modelador, procesosLlamables(HOTEL, 2));
    b.clic('Call_Partner');
    const select = campo(raiz)!;
    expect(mostrado(select)).toBe('Process_Missing');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(raiz.textContent).toContain(P.procesoLlamadoSinResolver);
    // Nothing is written by showing it.
    expect(calledElement(await b.exportar(), 'Call_Partner')).toBe('Process_Missing');

    elegir(select, 'Archive');
    const xml = await b.exportar();
    expect(calledElement(xml, 'Call_Partner')).toBe('Process_Archive');
    expect(mostrado(campo(raiz)!)).toBe('Archive');
    expect(raiz.textContent).not.toContain(P.procesoLlamadoSinResolver);
    // The engine (and so #461's double-click, which follows the same rule) resolves it to Archive.
    const arbol = processTree(conModelo('check-out', xml));
    expect(arbol.calls['check-out']!.find((c) => c.element === 'Call_Partner')!.target).toBe('archive');
    expect(arbol.unresolved).toEqual([]);

    act(() => { b.commandStack.undo(); });
    expect(calledElement(await b.exportar(), 'Call_Partner')).toBe('Process_Missing');
    expect(mostrado(campo(raiz)!)).toBe('Process_Missing');
    expect(b.commandStack.canUndo()).toBe(false);
    act(() => { b.commandStack.redo(); });
    expect(calledElement(await b.exportar(), 'Call_Partner')).toBe('Process_Archive');
  });

  it('«None» removes the calledElement', async () => {
    const b = await banco(proceso('check-out').model.xml);
    const raiz = montar(b.modelador, procesosLlamables(HOTEL, 2));
    b.clic('Call_Bill');
    elegir(campo(raiz)!, P.procesoLlamadoNinguno);
    expect(calledElement(await b.exportar(), 'Call_Bill')).toBeNull();
    expect(mostrado(campo(raiz)!)).toBe(P.procesoLlamadoNinguno);
  });

  it('a new call activity of Archive pointed at Check-in makes a cycle the tree shows broken', async () => {
    const xml = proceso('archive').model.xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" name="Start over" /></bpmn:process>');
    const b = await banco(xml);
    const raiz = montar(b.modelador, procesosLlamables(HOTEL, 3));
    b.clic('Call_Back');
    expect(mostrado(campo(raiz)!)).toBe(P.procesoLlamadoNinguno);
    expect([...campo(raiz)!.options].map((o) => o.textContent)).toEqual([P.procesoLlamadoNinguno, 'Check-in', 'Billing', 'Check-out']);
    elegir(campo(raiz)!, 'Check-in');
    const exportado = await b.exportar();
    expect(calledElement(exportado, 'Call_Back')).toBe('Process_CheckIn');
    const arbol = processTree(conModelo('archive', exportado));
    expect(JSON.stringify(arbol.roots)).toContain('"cycle":true');
  });

  it('hidden without the list (a loose diagram, a one-process project)', async () => {
    const b = await banco(proceso('check-out').model.xml);
    const raiz = montar(b.modelador, undefined);
    b.clic('Call_Bill');
    expect(raiz.querySelector('.campos')).not.toBeNull();
    expect(campo(raiz)).toBeNull();
  });

  it('in Spanish', async () => {
    setLocale('es');
    const b = await banco(proceso('check-out').model.xml);
    const raiz = montar(b.modelador, procesosLlamables(HOTEL, 2));
    b.clic('Call_Partner');
    expect(campo(raiz, ES.propiedades.procesoLlamado)).not.toBeNull();
    expect(raiz.textContent).toContain(ES.propiedades.procesoLlamadoSinResolver);
  });
});
