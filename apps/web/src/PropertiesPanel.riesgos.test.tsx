// @vitest-environment jsdom
/**
 * Risks and controls in the properties panel (#798, RM-03 § 5.2): picked from the catalog on an
 * element and on the process, never on a pool. `PanelPropiedades` over the Risk Hotel's check-in,
 * real bpmn-moddle and a real diagram-js `CommandStack` with bpmn-js's handler and `lote.ts`.
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import UpdateModdlePropertiesHandler from 'bpmn-js/lib/features/modeling/cmd/UpdateModdlePropertiesHandler';
import CommandStack from 'diagram-js/lib/command/CommandStack';
import EventBus from 'diagram-js/lib/core/EventBus';
import Selection from 'diagram-js/lib/features/selection/Selection';
import {
  adoptReference, createCatalogObject, formatVersionOf, processesOf,
  type CatalogObject, type CatalogOperationResult, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { setLocale } from './i18n';
import { LilaLote } from './lote';
import type { Modelador } from './Modeler.js';
import { PanelPropiedades, type ElementoLienzo, type ElementoModdle, type Escritor } from './PropertiesPanel.js';
import { LEGACY_RISK, OVERBOOKING, riskHotelRepository, TOKENISATION } from './RiskHotel.fixture';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let repositorio: ProjectDocument;
let checkIn: string;
beforeAll(async () => {
  repositorio = await riskHotelRepository();
  checkIn = processesOf(repositorio).find((p) => p.slug === 'check-in')!.model.xml;
});

/** Check-in as a collaboration of one pool, `participante` its extension elements. */
const conPool = (participante = ''): string => checkIn.replace(
  /<(bpmn:)?process /,
  (abre, prefijo: string = '') => `<${prefijo}collaboration id="Collab"><${prefijo}participant id="Participant_1" processRef="Process_CheckIn">${participante}</${prefijo}participant></${prefijo}collaboration>${abre}`,
);
const enElPool = `<bpmn:extensionElements><lila:riskRef ref="${OVERBOOKING}" /><lila:riskRef ref="risk-gone" /></bpmn:extensionElements>`;

function* recorrer(el: ModdleElement): Generator<ModdleElement> {
  if (typeof el.id === 'string') yield el;
  for (const lista of [el.rootElements, el.flowElements, el.participants]) for (const hijo of (lista ?? []) as ModdleElement[]) yield* recorrer(hijo);
}

async function banco(xml: string) {
  const moddle = BpmnModdle({ lila });
  const { rootElement: definitions } = await moddle.fromXML(xml);
  const eventBus = new EventBus();
  const figuras = new Map<string, ElementoLienzo>();
  for (const el of recorrer(definitions)) figuras.set(el.id as string, { id: el.id as string, type: el.$type as string, businessObject: el as unknown as ElementoModdle });
  const figura = (id: string): ElementoLienzo => figuras.get(id)!;
  const raiz = figuras.get('Collab') ?? figura('Process_CheckIn');
  const selection = new Selection(eventBus, { getRootElement: () => raiz, findRoot: () => raiz } as never);
  const commandStack = new CommandStack(eventBus, { get: () => undefined } as never);
  commandStack.register('element.updateModdleProperties', new UpdateModdlePropertiesHandler({ filter: () => [] } as never));
  const lote = new LilaLote(commandStack as never);
  const escritor: Escritor = {
    modeling: {
      updateProperties: () => { throw new Error('references are lila: children'); },
      updateModdleProperties: (element, moddleElement, properties) => {
        commandStack.execute('element.updateModdleProperties', { element, moddleElement, properties });
      },
    },
    bpmnFactory: { create: (tipo, atributos) => moddle.create(tipo, atributos) as ElementoModdle },
    lote: lote.ejecutar,
  };
  const modelador = {
    servicios: { ...escritor, selection, rootElement: () => raiz, elementRegistry: { filter: () => [] } },
    suscribir: (eventos: string[], escuchar: () => void) => {
      eventBus.on(eventos, escuchar);
      return () => { eventBus.off(eventos, escuchar); };
    },
  } as unknown as Modelador;
  return {
    modelador,
    commandStack,
    clic: (id: string) => { act(() => { selection.select([figura(id)] as never); }); },
    deshacer: () => { act(() => { commandStack.undo(); }); },
    /** The `lila:riskRef`/`controlRef` values of `id` in the exported XML. */
    exportar: async (): Promise<string> => (await moddle.toXML(definitions)).xml,
    refs: async (id: string, tipo: 'riskRef' | 'controlRef'): Promise<string[]> => {
      const exportado = (await moddle.toXML(definitions)).xml;
      const { elementsById } = await BpmnModdle({ lila }).fromXML(exportado) as unknown as { elementsById: Record<string, ElementoModdle> };
      const tipoModdle = tipo === 'riskRef' ? 'lila:RiskRef' : 'lila:ControlRef';
      return (elementsById[id]!.extensionElements?.values ?? []).filter((v) => v.$type === tipoModdle).map((v) => v.ref!);
    },
  };
}

const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); });

function montar(modelador: Modelador, inicial: ProjectDocument = repositorio) {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  let objetos: readonly CatalogObject[] = [];
  function Arnes(): React.JSX.Element {
    const [doc, setDoc] = useState(inicial);
    objetos = doc.catalog ?? [];
    async function cambiar(operar: (d: ProjectDocument) => CatalogOperationResult | Promise<CatalogOperationResult>): Promise<CatalogObject> {
      const resultado = await operar(doc);
      setDoc(resultado.document);
      return resultado.object;
    }
    const catalogo: CatalogoPanel = {
      objetos,
      conCatalogo: formatVersionOf(doc) === 3,
      crear: (tipo, nombre) => cambiar((d) => createCatalogObject(d, { type: tipo, name: nombre })),
      adoptar: (tipo, id) => cambiar((d) => adoptReference(d, { type: tipo, ref: id })),
    };
    return <PanelPropiedades modelador={modelador} pestana="documentacion" catalogo={catalogo} />;
  }
  act(() => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return { contenedor, objetos: () => objetos };
}

const campo = (raiz: HTMLElement, etiqueta: string): HTMLInputElement | null => raiz.querySelector(`input[aria-label="${etiqueta}"]`);
const boton = (raiz: HTMLElement, etiqueta: string): HTMLButtonElement => raiz.querySelector(`button[aria-label="${etiqueta}"]`)!;
const titulos = (raiz: HTMLElement): string[] => [...raiz.querySelectorAll('h3')].map((h) => h.textContent ?? '');
function teclear(input: HTMLInputElement, texto: string): void {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function enter(input: HTMLInputElement): Promise<void> {
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
}
/** «+ Add» on the list `etiqueta`, then the new row's field. */
function nuevaFila(raiz: HTMLElement, etiqueta: string): HTMLInputElement {
  act(() => { boton(raiz, T.propiedades.anadirA(etiqueta)).click(); });
  const todos = raiz.querySelectorAll<HTMLInputElement>(`input[aria-label^="${etiqueta} "]`);
  return todos[todos.length - 1]!;
}
const { referenciaN, riesgosDelProceso, controlesDelProceso } = T.propiedades;

describe('risks and controls of an element (#798)', () => {
  it('are picked by name; a new one is written by its id and ⌘Z takes it away', async () => {
    const b = await banco(checkIn);
    const { contenedor } = montar(b.modelador);
    b.clic('Task_Verify');
    expect(campo(contenedor, referenciaN('Risks', 1))!.value).toBe('Overbooking');
    expect(campo(contenedor, referenciaN('Controls', 1))!.value).toBe('Deposit check at booking');
    expect(campo(contenedor, referenciaN('Risks', 1))!.getAttribute('role')).toBe('combobox');

    const nuevo = nuevaFila(contenedor, 'Risks');
    teclear(nuevo, 'card');
    await enter(nuevo);
    expect(await b.refs('Task_Verify', 'riskRef')).toEqual([OVERBOOKING, 'risk-h1c4rdfr4ud0']);
    b.deshacer();
    expect(await b.refs('Task_Verify', 'riskRef')).toEqual([OVERBOOKING, '']);
  });

  it('«Create» makes a risk with that name and writes its id', async () => {
    const b = await banco(checkIn);
    const { contenedor, objetos } = montar(b.modelador);
    b.clic('Task_Verify');
    const nuevo = nuevaFila(contenedor, 'Risks');
    teclear(nuevo, 'Wrong room');
    await enter(nuevo);
    const creado = objetos().find((o) => o.name === 'Wrong room')!;
    expect(creado.type).toBe('risk');
    expect(await b.refs('Task_Verify', 'riskRef')).toEqual([OVERBOOKING, creado.id]);
  });

  it('keeps an unknown id marked, offers to adopt it, and the focus goes to its field', async () => {
    const b = await banco(checkIn.replace(OVERBOOKING, LEGACY_RISK));
    const { contenedor, objetos } = montar(b.modelador);
    b.clic('Task_Verify');
    const riesgo = campo(contenedor, referenciaN('Risks', 1))!;
    expect(riesgo.value).toBe(T.catalogo.noEnCatalogo(LEGACY_RISK));
    const adoptar = boton(contenedor, T.catalogo.adoptarDe(referenciaN('Risks', 1), LEGACY_RISK));
    await act(async () => { adoptar.focus(); adoptar.click(); });
    expect(objetos().find((o) => o.id === LEGACY_RISK)?.type).toBe('risk');
    expect(document.activeElement).toBe(campo(contenedor, referenciaN('Risks', 1)));
  });

  it('removing a row leaves the focus on «Add»', async () => {
    const b = await banco(checkIn);
    const { contenedor } = montar(b.modelador);
    b.clic('Task_Verify');
    act(() => { const x = boton(contenedor, T.propiedades.quitarDeN('Risks', 1)); x.focus(); x.click(); });
    expect(document.activeElement).toBe(boton(contenedor, T.propiedades.anadirA('Risks')));
  });

  it('stay typed ids, with no marks, in a project without a catalog', async () => {
    const b = await banco(checkIn);
    const { contenedor } = montar(b.modelador, { ...repositorio, formatVersion: undefined, catalog: undefined } as unknown as ProjectDocument);
    b.clic('Task_Verify');
    const riesgo = campo(contenedor, referenciaN('Risks', 1))!;
    expect(riesgo.getAttribute('role')).toBeNull();
    expect(riesgo.value).toBe(OVERBOOKING);
  });
});

describe('risks and controls of a process (#798)', () => {
  it('with nothing selected, the lists are the process\'s own', async () => {
    const b = await banco(checkIn);
    const { contenedor } = montar(b.modelador);
    expect(titulos(contenedor)).toEqual(expect.arrayContaining([riesgosDelProceso, controlesDelProceso]));
    expect(campo(contenedor, referenciaN(controlesDelProceso, 1))!.value).toBe('Daily booking reconciliation');
    const nuevo = nuevaFila(contenedor, controlesDelProceso);
    teclear(nuevo, 'Card tok');
    await enter(nuevo);
    expect(await b.refs('Process_CheckIn', 'controlRef')).toEqual(['control-h0d41lyr3c0n', TOKENISATION]);
  });

  it('a selected pool reads and writes its process, not the participant', async () => {
    const b = await banco(conPool());
    const { contenedor } = montar(b.modelador);
    b.clic('Participant_1');
    expect(campo(contenedor, referenciaN(controlesDelProceso, 1))!.value).toBe('Daily booking reconciliation');
    expect(titulos(contenedor)).not.toContain('Risks');
    const nuevo = nuevaFila(contenedor, riesgosDelProceso);
    teclear(nuevo, 'Overbooking');
    await enter(nuevo);
    expect(await b.refs('Process_CheckIn', 'riskRef')).toEqual([OVERBOOKING]);
    expect(await b.refs('Participant_1', 'riskRef')).toEqual([]);
  });

  it('what the pool holds is read-only, and one command moves it to the process', async () => {
    const b = await banco(conPool(enElPool));
    const { contenedor } = montar(b.modelador);
    b.clic('Participant_1');
    expect(contenedor.textContent).toContain(T.propiedades.enElPool);
    const primero = campo(contenedor, T.propiedades.referenciaEnPool('Risks', 1))!;
    expect(primero.readOnly).toBe(true);
    expect(primero.value).toBe('Overbooking');
    expect(campo(contenedor, T.propiedades.referenciaEnPool('Risks', 2))!.value).toBe(T.catalogo.noEnCatalogo('risk-gone'));

    act(() => { const mover = boton(contenedor, T.propiedades.moverAlProcesoDe('Risks')); mover.focus(); mover.click(); });
    expect(await b.refs('Participant_1', 'riskRef')).toEqual([]);
    expect(await b.refs('Process_CheckIn', 'riskRef')).toEqual([OVERBOOKING, 'risk-gone']);
    // The participant keeps no empty `extensionElements`.
    expect(await b.exportar()).toMatch(/<bpmn:participant id="Participant_1" processRef="Process_CheckIn" ?\/>/);
    expect(contenedor.textContent).not.toContain(T.propiedades.enElPool);
    expect(document.activeElement).toBe(boton(contenedor, T.propiedades.anadirA(riesgosDelProceso)));

    b.deshacer();
    expect(await b.refs('Participant_1', 'riskRef')).toEqual([OVERBOOKING, 'risk-gone']);
    expect(await b.refs('Process_CheckIn', 'riskRef')).toEqual([]);
    expect(b.commandStack.canUndo()).toBe(false);
  });

  it('reads in Spanish', async () => {
    setLocale('es');
    const b = await banco(conPool(enElPool));
    const { contenedor } = montar(b.modelador);
    b.clic('Participant_1');
    expect(titulos(contenedor)).toEqual(expect.arrayContaining([ES.propiedades.riesgosDelProceso, ES.propiedades.controlesDelProceso]));
    expect(contenedor.textContent).toContain(ES.propiedades.enElPool);
    expect(boton(contenedor, ES.propiedades.moverAlProcesoDe('Riesgos')).textContent).toBe(ES.propiedades.moverAlProceso);
  });
});
