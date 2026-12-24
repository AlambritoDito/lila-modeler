// @vitest-environment jsdom
/**
 * The catalog pickers of the properties panel (#93): `PanelPropiedades` mounted with a catalog,
 * over real bpmn-moddle and a real diagram-js `CommandStack` with bpmn-js's
 * `UpdateModdlePropertiesHandler`, so ⌘Z/⌘⇧Z on the reference are the canvas's own. The catalog
 * side is a small harness that does what `App.tsx` does with the pure units: the #672 operations,
 * the version 3 confirmation (`catalogUpgrade.ts`) and the one-level undo (`catalogUndo.ts`).
 *
 * The fixture is synthetic (`docs/EXAMPLES_POLICY.md`): a front desk with two tasks.
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import UpdateModdlePropertiesHandler from 'bpmn-js/lib/features/modeling/cmd/UpdateModdlePropertiesHandler';
import CommandStack from 'diagram-js/lib/command/CommandStack';
import EventBus from 'diagram-js/lib/core/EventBus';
import Selection from 'diagram-js/lib/features/selection/Selection';
import {
  adoptReference,
  createCatalogObject,
  decodeLila,
  encodeLila,
  deleteCatalogObject,
  processesOf,
  relationOf,
  formatVersionOf,
  updateCatalogObject,
  withProcesses,
  type CatalogObject,
  type CatalogOperationResult,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { annotateElement, LILA_MODDLE, readAnnotations, readCatalogReferences } from '@lila-modeler/engine/bpmn';
import { BOOKING_DESK, GUEST, PERSON_SUPPLIER, SIPOC_PARTIES, sipocHotelRepository, UNIT_MISSING } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { annotateLilaElement } from '@lila-modeler/engine/project-fs';
import { BOOKING, BREAKFAST, OBJECTS_NS, productsHotel, productsHotelLila, ROOM_NIGHT, HOTEL_STAY, withMakesAndUses } from '../../../packages/engine/test/project/fixtures/products-hotel.js';
import { applyReferenceChanges, type ModdleNode } from './catalogLive';
import { LilaLote } from './lote';
import { confirmUpgrade } from './catalogUpgrade';
import { LilaCarrilRol } from './carrilRol';
import { AUDITOR as AUDITOR_ID, HOUSEKEEPING_CATALOG, HOUSEKEEPING_XML } from './carrilRol.fixture';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { CHECK_IN, qualityHotel, SAVED_VERSION } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { memoryQualityHost, withVersion } from './calidad/fixture';
import { setLocale } from './i18n';
import type { Modelador, Servicios } from './Modeler.js';
import { leerExtensiones, PanelPropiedades, type ElementoLienzo, type ElementoModdle, type Escritor } from './PropertiesPanel.js';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="urn:test">
  <bpmn:process id="Process_Front">
    <bpmn:task id="Task_Receive" name="Receive guest">
      <bpmn:extensionElements><lila:responsibility type="R" /></bpmn:extensionElements>
    </bpmn:task>
    <bpmn:task id="Task_Charge" name="Charge">
      <bpmn:extensionElements>
        <lila:responsibility type="R" roleRef="cajero" />
        <lila:responsibility type="A" roleRef="Head Cashier" />
        <lila:systemRef ref="sys-pms" />
        <lila:riskRef ref="risk-x" />
      </bpmn:extensionElements>
    </bpmn:task>
  </bpmn:process>
</bpmn:definitions>`;

const RECEPCIONISTA: CatalogObject = { type: 'role', id: 'role-rec', name: 'Receptionist', revision: 1 };

function* recorrer(el: ModdleElement): Generator<ModdleElement> {
  if (typeof el.id === 'string') yield el;
  // #734: pools and lanes too, at any depth.
  const hijos = [el.rootElements, el.flowElements, el.participants, el.laneSets, el.lanes, el.childLaneSet === undefined ? [] : [el.childLaneSet]];
  for (const lista of hijos) for (const hijo of (lista ?? []) as ModdleElement[]) yield* recorrer(hijo);
}

interface Banco {
  modelador: Modelador;
  clic(id: string): void;
  /** #734: several elements selected at once. */
  clicVarios(ids: string[]): void;
  figura(id: string): ElementoLienzo;
  commandStack: CommandStack;
  exportar(): Promise<string>;
}

async function banco(xml = XML): Promise<Banco> {
  const moddle = BpmnModdle(LILA_MODDLE);
  const { rootElement: definitions } = await moddle.fromXML(xml);
  const eventBus = new EventBus();
  const proceso = (definitions.rootElements ?? []).find((el) => el.$type === 'bpmn:Process')!;
  const raiz = { id: proceso.id as string, type: proceso.$type as string, businessObject: proceso as unknown as ElementoModdle };
  const selection = new Selection(eventBus, { getRootElement: () => raiz, findRoot: () => raiz } as never);
  const commandStack = new CommandStack(eventBus, { get: () => undefined } as never);
  commandStack.register('element.updateModdleProperties', new UpdateModdlePropertiesHandler({ filter: () => [] } as never));
  const figuras = new Map<string, ElementoLienzo>();
  for (const el of recorrer(definitions)) figuras.set(el.id as string, { id: el.id as string, type: el.$type as string, businessObject: el as unknown as ElementoModdle });
  const figura = (id: string): ElementoLienzo => figuras.get(id)!;
  const escritor: Escritor = {
    modeling: {
      updateProperties: () => { throw new Error('the pickers only write lila: children'); },
      updateModdleProperties: (element, moddleElement, properties) => {
        commandStack.execute('element.updateModdleProperties', { element, moddleElement, properties });
      },
    },
    bpmnFactory: { create: (tipo, atributos) => moddle.create(tipo, atributos) as ElementoModdle },
    lote: new LilaLote(commandStack as never).ejecutar,
  };
  const elementRegistry: Servicios['elementRegistry'] = { filter: (prueba) => [...figuras.values()].map((f) => ({ type: f.type, parent: {} })).filter(prueba) };
  const modelador = {
    abrir: () => Promise.resolve(true),
    exportar: async () => (await moddle.toXML(definitions, { format: true })).xml,
    ajustar: () => undefined,
    servicios: { ...escritor, selection, rootElement: () => raiz, elementRegistry, carrilRol: new LilaCarrilRol(commandStack as never, escritor.modeling, escritor.bpmnFactory, { get: figura }) },
    suscribir: (eventos: string[], escuchar: () => void) => {
      eventBus.on(eventos, escuchar);
      return () => { eventBus.off(eventos, escuchar); };
    },
  } as unknown as Modelador;
  return {
    modelador,
    figura,
    commandStack,
    clic: (id) => { act(() => { selection.select([figura(id)] as never); }); },
    clicVarios: (ids) => { act(() => { selection.select(ids.map(figura) as never); }); },
    exportar: modelador.exportar,
  };
}

/** What the harness exposes to the test: the document, and the undo command. */
interface Estado {
  doc: ProjectDocument;
  deshacer: () => void;
  puedeDeshacer: boolean;
  fijar: (doc: ProjectDocument) => void;
}

/**
 * Mounts the panel's documentation tab with a catalog kept the way `App.tsx` keeps it: each
 * operation asks `preguntar` when it upgrades the document, and registers its undo snapshot.
 */
function montar(modelador: Modelador, inicial: ProjectDocument, preguntar: (q: { appVersion: string }) => Promise<boolean>, revisarAdopcion?: CatalogoPanel['revisarAdopcion']): { contenedor: HTMLElement; estado: () => Estado } {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raizReact = createRoot(contenedor);
  let ultimo!: Estado;
  function Arnes(): React.JSX.Element {
    const [doc, setDoc] = useState(inicial);
    const [entrada, setEntrada] = useState<CatalogUndoEntry | null>(null);
    async function cambiar(operar: (d: ProjectDocument) => CatalogOperationResult | Promise<CatalogOperationResult>): Promise<CatalogObject | null> {
      const resultado = await confirmUpgrade(await operar(doc), '1.0.0-beta.30', preguntar);
      if (resultado === null) return null;
      setDoc(resultado.document);
      setEntrada(recordCatalogChange(doc, resultado));
      return resultado.object;
    }
    const catalogo: CatalogoPanel = {
      objetos: doc.catalog ?? [],
      conCatalogo: formatVersionOf(doc) === 3,
      crear: (tipo, nombre) => cambiar((d) => createCatalogObject(d, { type: tipo, name: nombre })),
      adoptar: (tipo, id) => cambiar((d) => adoptReference(d, { type: tipo, ref: id })),
      ...(revisarAdopcion !== undefined ? { revisarAdopcion } : {}),
    };
    ultimo = {
      doc,
      puedeDeshacer: entrada !== null,
      deshacer: () => { if (entrada !== null) { setDoc(undoCatalogChange(doc, entrada)); setEntrada(null); } },
      fijar: setDoc,
    };
    return <PanelPropiedades modelador={modelador} pestana="documentacion" catalogo={catalogo} />;
  }
  act(() => { raizReact.render(<Arnes />); });
  desmontar.push(() => { act(() => { raizReact.unmount(); }); contenedor.remove(); });
  return { contenedor, estado: () => ultimo };
}

const desmontar: Array<() => void> = [];
beforeEach(() => { setLocale('en'); });
afterEach(() => { for (const d of desmontar.splice(0)) d(); });

const V1: ProjectDocument = { version: 1, id: 'p', name: 'Front office', model: { id: 'Process_Front', name: 'model.bpmn', xml: '', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
const V3: ProjectDocument = { ...V1, formatVersion: 3, catalog: [RECEPCIONISTA] };

const campo = (raiz: HTMLElement, etiqueta: string): HTMLInputElement => {
  const encontrado = raiz.querySelector(`input[aria-label="${etiqueta}"]`);
  if (!(encontrado instanceof HTMLInputElement)) throw new Error(`no field «${etiqueta}»`);
  return encontrado;
};
function teclear(input: HTMLInputElement, texto: string): void {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function tecla(input: HTMLInputElement, key: string): void {
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}
const filas = (raiz: HTMLElement): string[] => [...raiz.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
async function elegirFila(raiz: HTMLElement, texto: string): Promise<void> {
  const fila = [...raiz.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === texto);
  expect(fila, texto).toBeDefined();
  await act(async () => { fila!.click(); });
}
const roles = (b: Banco, id: string): Array<string | undefined> => leerExtensiones(b.figura(id), 'lila:Responsibility').map((r) => r.roleRef);
const nunca = vi.fn().mockRejectedValue(new Error('no question expected'));

describe('catalog pickers in the properties panel (#93)', () => {
  it('choosing «Receptionist» writes its id; the field shows the name', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Receive');
    const rol = campo(contenedor, T.propiedades.rol(1));
    expect(rol.getAttribute('role')).toBe('combobox');
    expect(rol.value).toBe('');
    expect(rol.placeholder).toBe(T.catalogo.pista.role);

    teclear(rol, 'rece');
    // «rece» is no object's name, so creating it is offered after the matches.
    expect(filas(contenedor)).toEqual(['Receptionist', T.catalogo.crear('rece')]);
    // Typing filters, it does not write.
    expect(roles(b, 'Task_Receive')).toEqual([undefined]);
    await elegirFila(contenedor, 'Receptionist');
    expect(roles(b, 'Task_Receive')).toEqual(['role-rec']);
    expect(campo(contenedor, T.propiedades.rol(1)).value).toBe('Receptionist');
    expect(await b.exportar()).toContain('roleRef="role-rec"');
  });

  it('after a rename the field shows the new name; the BPMN is not touched', async () => {
    const b = await banco();
    const { contenedor, estado } = montar(b.modelador, V3, nunca);
    b.clic('Task_Receive');
    teclear(campo(contenedor, T.propiedades.rol(1)), 'Receptionist');
    tecla(campo(contenedor, T.propiedades.rol(1)), 'Enter');
    const antes = await b.exportar();

    const renombrado = updateCatalogObject(estado().doc, { id: 'role-rec', baseRevision: 1, name: 'Front desk agent' }).document;
    act(() => { estado().fijar(renombrado); });
    expect(campo(contenedor, T.propiedades.rol(1)).value).toBe('Front desk agent');
    expect(await b.exportar()).toBe(antes);
  });

  it('a value not in the catalog is kept and shown with its id; Adopt creates the role and the XML is unchanged', async () => {
    const b = await banco();
    const { contenedor, estado } = montar(b.modelador, V3, nunca);
    b.clic('Task_Charge');
    const rol = campo(contenedor, T.propiedades.rol(1));
    expect(rol.value).toBe('cajero — not in catalog');
    expect(rol.classList.contains('no-resuelto')).toBe(true);
    const antes = await b.exportar();

    const adoptar = contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.catalogo.adoptarDe(T.propiedades.rol(1), 'cajero')}"]`);
    expect(adoptar?.textContent).toBe(T.catalogo.adoptar);
    await act(async () => { adoptar!.click(); });
    expect(estado().doc.catalog).toContainEqual({ type: 'role', id: 'cajero', name: 'cajero', revision: 1 });
    expect(campo(contenedor, T.propiedades.rol(1)).value).toBe('cajero');
    expect(campo(contenedor, T.propiedades.rol(1)).classList.contains('no-resuelto')).toBe(false);
    expect(await b.exportar()).toBe(antes);
  });

  it('a value that is not an adoptable id gets no Adopt, only a note, and stays as it is', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Charge');
    expect(campo(contenedor, T.propiedades.rol(2)).value).toBe('Head Cashier — not in catalog');
    expect(contenedor.querySelector(`button[aria-label="${T.catalogo.adoptarDe(T.propiedades.rol(2), 'Head Cashier')}"]`)).toBeNull();
    expect(contenedor.textContent).toContain(T.catalogo.noAdoptable('Head Cashier'));
    const nota = contenedor.querySelector('.selector-catalogo-nota')!;
    expect(campo(contenedor, T.propiedades.rol(2)).getAttribute('aria-describedby')).toBe(nota.id);
    expect(roles(b, 'Task_Charge')).toEqual(['cajero', 'Head Cashier']);
  });

  it('with a catalog panel to review it in, a value that is not an id gets «Adopt…», which hands it over and changes nothing itself (#675)', async () => {
    const b = await banco();
    const revisar = vi.fn();
    const { contenedor, estado } = montar(b.modelador, V3, nunca, revisar);
    b.clic('Task_Charge');
    const antes = await b.exportar();
    const boton = contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.catalogo.adoptarRevisandoDe(T.propiedades.rol(2), 'Head Cashier')}"]`)!;
    expect(boton.textContent).toBe(T.catalogo.adoptarRevisando);
    expect(contenedor.textContent).toContain(T.catalogo.noAdoptableReescribe('Head Cashier'));
    expect(contenedor.textContent).not.toContain(T.catalogo.noAdoptable('Head Cashier'));
    await act(async () => { boton.click(); });
    expect(revisar).toHaveBeenCalledExactlyOnceWith('role', 'Head Cashier');
    expect(estado().doc).toBe(V3);
    expect(await b.exportar()).toBe(antes);
    // An adoptable id keeps its direct «Adopt»: it rewrites nothing, so there is nothing to review.
    expect(contenedor.querySelector(`button[aria-label="${T.catalogo.adoptarDe(T.propiedades.rol(1), 'cajero')}"]`)).not.toBeNull();
  });

  it('a version 1 or 2 project shows its typed ids without warnings (RM-01 § 3.4), and still offers Adopt', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V1, nunca);
    b.clic('Task_Charge');
    expect(campo(contenedor, T.propiedades.rol(1)).value).toBe('cajero');
    expect(campo(contenedor, T.propiedades.rol(1)).classList.contains('no-resuelto')).toBe(false);
    expect(campo(contenedor, T.propiedades.rol(2)).value).toBe('Head Cashier');
    expect(contenedor.textContent).not.toContain(T.catalogo.noAdoptable('Head Cashier'));
    expect(contenedor.textContent).not.toContain('not in catalog');
    expect(contenedor.querySelector(`button[aria-label="${T.catalogo.adoptarDe(T.propiedades.rol(1), 'cajero')}"]`)).not.toBeNull();
  });

  it('on a version 1 or 2 project the first «Create» asks; Cancel changes nothing; Confirm creates and selects; the second does not ask', async () => {
    const b = await banco();
    const preguntar = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const { contenedor, estado } = montar(b.modelador, V1, preguntar);
    b.clic('Task_Receive');
    const antes = await b.exportar();

    teclear(campo(contenedor, T.propiedades.rol(1)), 'Receptionist');
    expect(filas(contenedor)).toEqual([T.catalogo.crear('Receptionist')]);
    await elegirFila(contenedor, T.catalogo.crear('Receptionist'));
    expect(preguntar).toHaveBeenCalledTimes(1);
    expect(estado().doc).toBe(V1);
    expect(await b.exportar()).toBe(antes);
    expect(b.commandStack.canUndo()).toBe(false);

    teclear(campo(contenedor, T.propiedades.rol(1)), 'Receptionist');
    await elegirFila(contenedor, T.catalogo.crear('Receptionist'));
    expect(preguntar).toHaveBeenCalledTimes(2);
    expect(estado().doc.formatVersion).toBe(3);
    const creado = estado().doc.catalog!.find((o) => o.name === 'Receptionist')!;
    expect(creado.id).toMatch(/^role-[0-9a-z]{12}$/);
    expect(roles(b, 'Task_Receive')).toEqual([creado.id]);

    b.clic('Task_Charge');
    teclear(campo(contenedor, T.propiedades.rol(1)), 'Temp');
    await elegirFila(contenedor, T.catalogo.crear('Temp'));
    expect(preguntar).toHaveBeenCalledTimes(2);
    expect(estado().doc.catalog!.map((o) => o.name).sort()).toEqual(['Receptionist', 'Temp']);
  });

  it('«Undo last catalog change» after a create removes the object, keeps version 3 and the reference, and leaves the canvas undo alone', async () => {
    const b = await banco();
    const { contenedor, estado } = montar(b.modelador, { ...V1, formatVersion: 3, catalog: [] }, nunca);
    b.clic('Task_Receive');
    teclear(campo(contenedor, T.propiedades.rol(1)), 'Temp');
    await elegirFila(contenedor, T.catalogo.crear('Temp'));
    const temp = estado().doc.catalog![0]!;
    expect(roles(b, 'Task_Receive')).toEqual([temp.id]);
    expect(estado().puedeDeshacer).toBe(true);

    act(() => { estado().deshacer(); });
    expect(estado().doc.catalog).toEqual([]);
    expect(estado().doc.formatVersion).toBe(3);
    expect(estado().puedeDeshacer).toBe(false);
    // The reference stays, now unresolved; the canvas history still holds exactly the pick.
    expect(roles(b, 'Task_Receive')).toEqual([temp.id]);
    expect(campo(contenedor, T.propiedades.rol(1)).value).toBe(T.catalogo.noEnCatalogo(temp.id));
    act(() => { b.commandStack.undo(); });
    expect(roles(b, 'Task_Receive')).toEqual([undefined]);
    expect(b.commandStack.canUndo()).toBe(false);
  });

  it('⌘Z and ⌘⇧Z undo and redo a pick as one canvas command; clearing the field clears the reference', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Charge');
    const rol = (): HTMLInputElement => campo(contenedor, T.propiedades.rol(1));
    teclear(rol(), 'recep');
    tecla(rol(), 'Enter');
    expect(roles(b, 'Task_Charge')).toEqual(['role-rec', 'Head Cashier']);
    act(() => { b.commandStack.undo(); });
    expect(roles(b, 'Task_Charge')).toEqual(['cajero', 'Head Cashier']);
    expect(rol().value).toBe('cajero — not in catalog');
    act(() => { b.commandStack.redo(); });
    expect(rol().value).toBe('Receptionist');

    // Emptied and left: cleared, as the text field did, in one more command.
    teclear(rol(), '');
    act(() => { rol().blur(); });
    expect(roles(b, 'Task_Charge')).toEqual(['', 'Head Cashier']);
    expect(rol().value).toBe('');
    act(() => { b.commandStack.undo(); });
    expect(roles(b, 'Task_Charge')).toEqual(['role-rec', 'Head Cashier']);

    // Emptied and Enter: cleared too, although the open list shows every role under it.
    teclear(rol(), '  ');
    expect(filas(contenedor)).toEqual(['Receptionist']);
    tecla(rol(), 'Enter');
    expect(roles(b, 'Task_Charge')).toEqual(['', 'Head Cashier']);
  });

  it('a press on the list does not take the focus from the field', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Receive');
    teclear(campo(contenedor, T.propiedades.rol(1)), 'r');
    const lista = contenedor.querySelector('[role="listbox"]')!;
    const presion = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { lista.dispatchEvent(presion); });
    expect(presion.defaultPrevented).toBe(true);
  });

  it('keyboard: ↓ opens and moves, Enter chooses, Esc closes without writing; the combobox is wired for screen readers', async () => {
    const b = await banco();
    const conDos: ProjectDocument = { ...V3, catalog: [RECEPCIONISTA, { type: 'role', id: 'role-con', name: 'Concierge', revision: 1 }] };
    const { contenedor } = montar(b.modelador, conDos, nunca);
    b.clic('Task_Receive');
    const rol = campo(contenedor, T.propiedades.rol(1));
    act(() => { rol.focus(); });
    tecla(rol, 'ArrowDown');
    expect(rol.getAttribute('aria-expanded')).toBe('true');
    const lista = contenedor.querySelector('[role="listbox"]')!;
    expect(rol.getAttribute('aria-controls')).toBe(lista.id);
    expect(lista.getAttribute('aria-label')).toBe(T.catalogo.opciones(T.propiedades.rol(1)));
    expect(filas(contenedor)).toEqual(['Concierge', 'Receptionist']);
    expect(rol.getAttribute('aria-activedescendant')).toBe(contenedor.querySelectorAll('[role="option"]')[0]!.id);
    tecla(rol, 'ArrowDown');
    expect(contenedor.querySelectorAll('[role="option"]')[1]!.getAttribute('aria-selected')).toBe('true');

    // Esc: closed, nothing written.
    tecla(rol, 'Escape');
    expect(rol.getAttribute('aria-expanded')).toBe('false');
    expect(roles(b, 'Task_Receive')).toEqual([undefined]);

    teclear(rol, 'o');
    expect(filas(contenedor)).toEqual(['Concierge', 'Receptionist', T.catalogo.crear('o')]);
    tecla(rol, 'ArrowUp');
    expect(contenedor.querySelectorAll('[role="option"]')[2]!.getAttribute('aria-selected')).toBe('true');
    tecla(rol, 'ArrowUp');
    tecla(rol, 'Enter');
    expect(roles(b, 'Task_Receive')).toEqual(['role-rec']);
    expect(rol.value).toBe('Receptionist');
    // A typed text that was never chosen goes back on Esc.
    teclear(rol, 'xyz');
    expect(filas(contenedor)).toEqual([T.catalogo.crear('xyz')]);
    tecla(rol, 'Escape');
    expect(rol.value).toBe('Receptionist');
    expect(roles(b, 'Task_Receive')).toEqual(['role-rec']);
  });

  it('systems, documents and risks and KPIs get pickers of their type', async () => {
    const b = await banco();
    const conSistema: ProjectDocument = { ...V3, catalog: [RECEPCIONISTA, { type: 'system', id: 'sys-pms', name: 'Property system', revision: 1 }] };
    const { contenedor } = montar(b.modelador, conSistema, nunca);
    b.clic('Task_Charge');
    const sistemas = T.propiedades.referencias.find(([t]) => t === 'lila:SystemRef')![1];
    const riesgos = T.propiedades.referencias.find(([t]) => t === 'lila:RiskRef')![1];
    const sistema = campo(contenedor, T.propiedades.referenciaN(sistemas, 1));
    expect(sistema.getAttribute('role')).toBe('combobox');
    expect(sistema.value).toBe('Property system');
    const riesgo = campo(contenedor, T.propiedades.referenciaN(riesgos, 1));
    expect(riesgo.getAttribute('role')).toBe('combobox');
    expect(riesgo.value).toBe(T.catalogo.noEnCatalogo('risk-x'));
    const indicadores = T.propiedades.referencias.find(([t]) => t === 'lila:KpiRef')![1];
    await act(async () => { contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.propiedades.anadirA(indicadores)}"]`)!.click(); });
    expect(campo(contenedor, T.propiedades.referenciaN(indicadores, 1)).getAttribute('role')).toBe('combobox');

    // A role is not offered in the systems field.
    teclear(sistema, 'rec');
    expect(filas(contenedor)).toEqual([T.catalogo.crear('rec')]);
    tecla(sistema, 'Escape');

    // «+ Add» on Inputs gives a document picker.
    const entradas = T.propiedades.referencias.find(([t]) => t === 'lila:Input')![1];
    await act(async () => { contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.propiedades.anadirA(entradas)}"]`)!.click(); });
    const entrada = campo(contenedor, T.propiedades.referenciaN(entradas, 1));
    expect(entrada.placeholder).toBe(T.catalogo.pista.document);
  });

  it('every control keeps a unique accessible name, the pickers included', async () => {
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Charge');
    const nombres = [...contenedor.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
    expect(new Set(nombres).size).toBe(nombres.length);
    const sinNombre = [...contenedor.querySelectorAll('input, button, select')].filter((c) => c.getAttribute('aria-label') === null && c.closest('label') === null && (c.textContent ?? '') === '');
    expect(sinNombre).toEqual([]);
  });

  it('reads in Spanish with the UI in Spanish', async () => {
    setLocale('es');
    const b = await banco();
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Task_Charge');
    expect(campo(contenedor, ES.propiedades.rol(1)).value).toBe('cajero — no está en el catálogo');
    expect(contenedor.textContent).toContain(ES.catalogo.adoptar);
    teclear(campo(contenedor, ES.propiedades.rol(1)), 'Nuevo');
    expect(filas(contenedor)).toEqual(['Crear «Nuevo»']);
  });
});

describe('the lane → role block (#734)', () => {
  const HOUSEKEEPING: ProjectDocument = { ...V1, model: { ...V1.model, id: 'Process_Housekeeping' }, formatVersion: 3, catalog: HOUSEKEEPING_CATALOG };
  const bloque = (raiz: HTMLElement): Element | null => raiz.querySelector(`section[aria-label="${T.carrilRol.titulo}"]`);

  it('shows for one lane, not for a task, a pool or two lanes', async () => {
    const b = await banco(HOUSEKEEPING_XML);
    const { contenedor } = montar(b.modelador, HOUSEKEEPING, nunca);
    b.clic('Lane_Housekeeping');
    expect(bloque(contenedor)).not.toBeNull();
    b.clic('Task_Strip');
    expect(bloque(contenedor)).toBeNull();
    b.clic('Pool_Hotel');
    expect(bloque(contenedor)).toBeNull();
    b.clicVarios(['Lane_Housekeeping', 'Lane_Receptionist']);
    expect(bloque(contenedor)).toBeNull();
    // Another lane starts afresh: its own pre-selection.
    b.clic('Lane_Receptionist');
    expect(campo(contenedor, T.carrilRol.campo).value).toBe('Receptionist');
  });

  it('a loose diagram (no catalog) does not offer it', async () => {
    const b = await banco(HOUSEKEEPING_XML);
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raizReact = createRoot(contenedor);
    act(() => { raizReact.render(<PanelPropiedades modelador={b.modelador} pestana="documentacion" />); });
    desmontar.push(() => { act(() => { raizReact.unmount(); }); contenedor.remove(); });
    b.clic('Lane_Housekeeping');
    expect(contenedor.querySelector('.campos')).not.toBeNull();
    expect(bloque(contenedor)).toBeNull();
  });

  it('in a version 2 project, creating the role asks once; declining leaves the document and the model untouched', async () => {
    const b = await banco(HOUSEKEEPING_XML);
    const preguntar = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const v2: ProjectDocument = { ...V1, model: { ...V1.model, id: 'Process_Housekeeping' } };
    const { contenedor, estado } = montar(b.modelador, v2, preguntar);
    b.clic('Lane_Housekeeping');
    const antes = await b.exportar();
    const rol = (): HTMLInputElement => campo(contenedor, T.carrilRol.campo);

    teclear(rol(), 'Housekeeper');
    await elegirFila(contenedor, T.catalogo.crear('Housekeeper'));
    expect(preguntar).toHaveBeenCalledTimes(1);
    expect(estado().doc).toBe(v2);
    expect(rol().value).toBe('');
    expect(await b.exportar()).toBe(antes);
    expect(b.commandStack.canUndo()).toBe(false);

    teclear(rol(), 'Housekeeper');
    await elegirFila(contenedor, T.catalogo.crear('Housekeeper'));
    expect(preguntar).toHaveBeenCalledTimes(2);
    const creado = estado().doc.catalog!.find((o) => o.name === 'Housekeeper')!;
    expect(rol().value).toBe('Housekeeper');
    expect(contenedor.textContent).toContain(T.carrilRol.anuncio(3, 'Housekeeper'));
    // Picked, not written: only the button writes.
    expect(await b.exportar()).toBe(antes);
    const boton = [...contenedor.querySelectorAll('button')].find((x) => x.textContent === T.carrilRol.boton)!;
    act(() => { boton.click(); });
    expect(roles(b, 'Task_Clean')).toEqual([AUDITOR_ID, creado.id]);
  });
});

describe('KPIs of an element and of the process (#967)', () => {
  const KPI: CatalogObject = { type: 'kpi', id: 'kpi-time', name: 'Check-in time', revision: 1 };
  const OTRO: CatalogObject = { type: 'kpi', id: 'constructor', name: 'Guest satisfaction', revision: 1 };
  const RIESGO: CatalogObject = { type: 'risk', id: 'constructor', name: 'Lost archive', revision: 1 };
  const CON_KPI: ProjectDocument = { ...V1, formatVersion: 3, catalog: [KPI, OTRO, RIESGO] };
  const refs = (...ids: string[]): string => `<bpmn:extensionElements>${ids.map((id) => `<lila:kpiRef ref="${id}" />`).join('')}</bpmn:extensionElements>`;
  const xml = (proceso: string, tarea: string, pool?: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="urn:test">
  ${pool === undefined ? '' : `<bpmn:collaboration id="C"><bpmn:participant id="Participant_1" processRef="Process_Front">${pool}</bpmn:participant></bpmn:collaboration>`}
  <bpmn:process id="Process_Front">${proceso}<bpmn:task id="Task_Verify">${tarea}</bpmn:task></bpmn:process>
</bpmn:definitions>`;
  const nombre = T.propiedades.referencias.find(([t]) => t === 'lila:KpiRef')![1];
  const fila = (n: number): string => T.propiedades.referenciaN(nombre, n);
  const ids = (b: Banco, id: string): Array<string | undefined> => leerExtensiones(b.figura(id), 'lila:KpiRef').map((r) => r.ref);
  const anadir = async (contenedor: HTMLElement, etiqueta: string): Promise<void> => {
    await act(async () => { contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.propiedades.anadirA(etiqueta)}"]`)!.click(); });
  };

  it('the process (nothing selected) and a task show them by name; a pick is undone with one ⌘Z; an unknown id is marked', async () => {
    const b = await banco(xml(refs(KPI.id), refs(KPI.id, 'kpi-gone')));
    const { contenedor } = montar(b.modelador, CON_KPI, nunca);
    b.clic('Task_Verify');
    b.clicVarios([]); // nothing selected: the process
    expect(campo(contenedor, T.propiedades.referenciaN(T.propiedades.kpisDelProceso, 1)).value).toBe('Check-in time');
    b.clic('Task_Verify');
    expect(campo(contenedor, fila(1)).value).toBe('Check-in time');
    expect(campo(contenedor, fila(2)).value).toBe(T.catalogo.noEnCatalogo('kpi-gone'));
    await anadir(contenedor, nombre);
    teclear(campo(contenedor, fila(3)), 'guest');
    // The risk with the same id is not offered.
    expect(filas(contenedor)).toEqual(['Guest satisfaction', T.catalogo.crear('guest')]);
    await elegirFila(contenedor, 'Guest satisfaction');
    expect(ids(b, 'Task_Verify')).toEqual([KPI.id, 'kpi-gone', 'constructor']);
    act(() => { b.commandStack.undo(); });
    expect(ids(b, 'Task_Verify')).toEqual([KPI.id, 'kpi-gone', '']);
  });

  it('a project without a catalog keeps the typed id', async () => {
    const b = await banco(xml('', refs('my-kpi')));
    const { contenedor } = montar(b.modelador, V1, nunca);
    b.clic('Task_Verify');
    expect(campo(contenedor, fila(1)).getAttribute('role')).toBeNull();
    expect(campo(contenedor, fila(1)).value).toBe('my-kpi');
  });

  it('on a pool the KPI is written on the process; one already on the participant moves there', async () => {
    const b = await banco(xml('', '', refs(KPI.id)));
    const { contenedor } = montar(b.modelador, CON_KPI, nunca);
    b.clic('Participant_1');
    expect(campo(contenedor, T.propiedades.referenciaEnPool(nombre, 1)).value).toBe('Check-in time');
    await anadir(contenedor, T.propiedades.kpisDelProceso);
    const nuevo = campo(contenedor, T.propiedades.referenciaN(T.propiedades.kpisDelProceso, 1));
    teclear(nuevo, 'guest');
    await elegirFila(contenedor, 'Guest satisfaction');
    expect(ids(b, 'Process_Front')).toEqual(['constructor']);
    expect(ids(b, 'Participant_1')).toEqual([KPI.id]);
    await act(async () => { contenedor.querySelector<HTMLButtonElement>(`button[aria-label="${T.propiedades.moverAlProcesoDe(nombre)}"]`)!.click(); });
    expect(ids(b, 'Participant_1')).toEqual([]);
    expect(ids(b, 'Process_Front')).toEqual(['constructor', KPI.id]);
  });
});

/**
 * #1013: the suppliers and customers of a process (RM-06 § 2) over the «SIPOC Hotel»
 * (`sipoc-hotel.ts`), with the engine's own write (`annotateElement`) as the measure.
 */
describe('suppliers and customers in the properties panel (#1013)', () => {
  const P = T.partes;
  const hotel = async (): Promise<ProjectDocument> => sipocHotelRepository();
  const xmlOf = (doc: ProjectDocument, slug: string): string => processesOf(doc).find((p) => p.slug === slug)!.model.xml;
  const section = (root: HTMLElement, title: string): HTMLElement | null => root.querySelector(`section[aria-label="${title}"]`);
  const names = (root: HTMLElement, title: string): string[] => [...section(root, title)!.querySelectorAll('.partes-nombre')].map((n) => n.textContent ?? '');
  const press = async (root: HTMLElement, label: string): Promise<void> => {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button, label).not.toBeNull();
    await act(async () => { button!.click(); });
  };
  /** «+ Add» of a list, and the field it puts up. */
  const openAdd = async (root: HTMLElement, list: 'suppliers' | 'customers'): Promise<HTMLInputElement> => {
    await press(root, T.propiedades.anadirA(P.titulo[list]));
    return campo(root, P.anadir[list]);
  };
  const addButton = (root: HTMLElement, list: 'suppliers' | 'customers'): Element | null =>
    root.querySelector(`button[aria-label="${T.propiedades.anadirA(P.titulo[list])}"]`);
  const parties = async (b: Banco, id: string): Promise<{ suppliers?: unknown; customers?: unknown }> => (await readAnnotations((await b.exportar())!))[id]!;

  it('Check-in shows 4 suppliers and 2 customers; Finance is added as the engine writes it; ⌘Z and ⌘⇧Z', async () => {
    const doc = await hotel();
    const xml = xmlOf(doc, 'check-in');
    const b = await banco(xml);
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Process_CheckIn');
    expect(names(contenedor, 'Suppliers')).toEqual(['Booking desk', 'Guest', UNIT_MISSING, PERSON_SUPPLIER]);
    expect(names(contenedor, 'Customers')).toEqual(['Guest', 'Reception desk']);
    const rows = [...section(contenedor, 'Suppliers')!.querySelectorAll('li')];
    expect(rows.map((r) => r.querySelector('.partes-tipo')?.textContent)).toEqual(['Unit', 'Role', 'Unit', undefined]);
    expect(rows.map((r) => r.querySelector('.adoptar') !== null)).toEqual([false, false, true, false]);
    expect(rows[3]!.textContent).toContain(P.tipoDesconocido);
    expect(rows[2]!.querySelector('.partes-nombre.no-resuelto')).not.toBeNull();

    const before = await b.exportar();
    teclear(await openAdd(contenedor, 'suppliers'), 'finance');
    await elegirFila(contenedor, 'Finance · Unit');
    const after = await b.exportar();
    const finance = doc.catalog!.find((o) => o.name === 'Finance')!.id;
    const byEngine = await annotateElement(xml, 'Process_CheckIn', { suppliers: [...SIPOC_PARTIES['check-in'].suppliers, { type: 'unit', ref: finance }] });
    expect((await parties(b, 'Process_CheckIn')).suppliers).toEqual((await readAnnotations(byEngine))['Process_CheckIn']!.suppliers);
    expect(after).toContain(`<lilasipoc:supplier type="person" ref="${PERSON_SUPPLIER}" />`);
    expect(after!.replace(new RegExp(`\\n\\s*<lilasipoc:supplier type="unit" ref="${finance}" />`), '')).toBe(before);
    expect(names(contenedor, 'Suppliers').at(-1)).toBe('Finance');

    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);
    expect(b.commandStack.canUndo()).toBe(false);
    act(() => { b.commandStack.redo(); });
    expect(await b.exportar()).toBe(after);
  });

  it('Billing shows its repeated customer once, and removing it removes both and nothing else', async () => {
    const doc = await hotel();
    const b = await banco(xmlOf(doc, 'billing'));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Process_Billing');
    expect(names(contenedor, 'Customers')).toEqual(['Finance', 'Guest']);
    const before = (await b.exportar())!;
    expect(before.match(new RegExp(`ref="${GUEST}"`, 'g'))!.length).toBeGreaterThanOrEqual(2);
    await press(contenedor, P.quitar.customers('Guest', 'Role'));
    const guest = new RegExp(`\\n\\s*<lilasipoc:customer type="role" ref="${GUEST}" />`, 'g');
    expect(before.match(guest)).toHaveLength(2);
    expect(await b.exportar()).toBe(before.replace(guest, ''));
    // The focus stays in the list.
    expect(document.activeElement).toBe(addButton(contenedor, 'customers'));
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);
  });

  const TWO_POOLS = XML
    .replace(' id="D"', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" id="D"')
    .replace('<bpmn:process id="Process_Front">', `<bpmn:collaboration id="C">
    <bpmn:participant id="Pool_Front" processRef="Process_Front"><bpmn:extensionElements><lilasipoc:supplier type="guild" ref="guild-1" /></bpmn:extensionElements></bpmn:participant>
    <bpmn:participant id="Pool_Back" processRef="Process_Back" />
    <bpmn:participant id="Pool_Black" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Back"><bpmn:extensionElements><lilasipoc:customer type="role" ref="role-rec" /></bpmn:extensionElements></bpmn:process>
  <bpmn:process id="Process_Front"><bpmn:extensionElements><lilasipoc:supplier type="role" ref="role-rec" /><lilasipoc:supplier type="role" ref="" /><lilasipoc:supplier type="unit" ref="  " /></bpmn:extensionElements>`);

  it('a pool edits its own process, a black box shows neither list, and the pool\'s entries move on the next change', async () => {
    const b = await banco(TWO_POOLS);
    const { contenedor } = montar(b.modelador, V3, nunca);
    b.clic('Pool_Black');
    expect(section(contenedor, 'Suppliers')).toBeNull();
    expect(section(contenedor, 'Customers')).toBeNull();
    b.clic('Task_Receive');
    expect(section(contenedor, 'Suppliers')).toBeNull();

    b.clic('Pool_Back');
    expect(names(contenedor, 'Suppliers') ).toEqual([]);
    expect(names(contenedor, 'Customers')).toEqual(['Receptionist']);
    expect(contenedor.textContent).not.toContain(P.enElPool);

    b.clic('Pool_Front');
    // After those of the process, without the rows that have no id.
    expect(names(contenedor, 'Suppliers')).toEqual(['Receptionist', 'guild-1']);
    expect(section(contenedor, 'Suppliers')!.textContent).toContain(P.enElPool);
    expect(section(contenedor, 'Customers')!.textContent).not.toContain(P.enElPool);
    const before = (await b.exportar())!;
    await press(contenedor, P.quitar.suppliers('Receptionist', 'Role'));
    expect((await parties(b, 'Process_Front')).suppliers).toEqual([{ type: 'guild', ref: 'guild-1' }]);
    expect((await parties(b, 'Pool_Front'))?.suppliers).toBeUndefined();
    expect(contenedor.textContent).not.toContain(P.enElPool);
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);
    expect(b.commandStack.canUndo()).toBe(false);
  });

  it('without a catalog, and on a loose diagram, the entries are read-only ids', async () => {
    const xml = xmlOf(await hotel(), 'check-in');
    for (const catalog of ['none', 'loose'] as const) {
      const b = await banco(xml);
      let contenedor: HTMLElement;
      if (catalog === 'none') contenedor = montar(b.modelador, V1, nunca).contenedor;
      else {
        contenedor = document.createElement('div');
        document.body.append(contenedor);
        const root = createRoot(contenedor);
        act(() => { root.render(<PanelPropiedades modelador={b.modelador} pestana="documentacion" />); });
        desmontar.push(() => { act(() => { root.unmount(); }); contenedor.remove(); });
      }
      b.clic('Process_CheckIn');
      expect(names(contenedor, 'Suppliers')).toEqual([BOOKING_DESK, GUEST, UNIT_MISSING, PERSON_SUPPLIER]);
      const lists = [section(contenedor, 'Suppliers')!, section(contenedor, 'Customers')!];
      expect(lists.flatMap((l) => [...l.querySelectorAll('input, button')])).toEqual([]);
    }
    // Nothing to show and nothing to add: no lists.
    const b = await banco();
    const { contenedor } = montar(b.modelador, V1, nunca);
    b.clic('Process_Front');
    expect(section(contenedor, 'Suppliers')).toBeNull();
  });

  it('a catalog delete on the canvas updates the list, and its undo restores it', async () => {
    const doc = await hotel();
    const xml = xmlOf(doc, 'check-in');
    const b = await banco(xml);
    const { contenedor, estado } = montar(b.modelador, doc, nunca);
    b.clic('Process_CheckIn');
    const deleted = await deleteCatalogObject(estado().doc, { id: BOOKING_DESK, removeReferences: true });
    const referencesOf = async (of: string): Promise<{ relation: string; id: string }[]> =>
      (await readCatalogReferences(of)).filter((r) => r.elementId === 'Process_CheckIn').map((r) => ({ relation: relationOf(r), id: r.ref }));
    const [from, to] = [await referencesOf(xml), await referencesOf(xmlOf(deleted.document, 'check-in'))];
    const definitions = b.figura('Process_CheckIn').businessObject.$parent as ModdleNode;
    const create = (type: string, attributes: Record<string, unknown>): ModdleNode =>
      b.modelador.servicios.bpmnFactory.create(type, attributes) as unknown as ModdleNode;
    const apply = (target: typeof from, catalog: ProjectDocument): void => {
      applyReferenceChanges(definitions, new Map([['Process_CheckIn', target]]), create);
      act(() => { estado().fijar(catalog); });
    };
    apply(to, deleted.document);
    expect(names(contenedor, 'Suppliers')).toEqual(['Guest', UNIT_MISSING, PERSON_SUPPLIER]);
    apply(from, doc);
    expect(names(contenedor, 'Suppliers')).toEqual(['Booking desk', 'Guest', UNIT_MISSING, PERSON_SUPPLIER]);
    expect(await b.exportar()).toContain(`<lilasipoc:supplier type="unit" ref="${BOOKING_DESK}" />`);
  });

  it('padded ids (#1426) resolve, are not offered again and are written as the file has them', async () => {
    const b = await banco(XML
      .replace(' id="D"', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" id="D"')
      .replace('<bpmn:process id="Process_Front">', '<bpmn:process id="Process_Front"><bpmn:extensionElements><lilasipoc:supplier type="role" ref=" role-rec " /><lilasipoc:supplier type="role" ref="role-rec" /></bpmn:extensionElements>'));
    const { contenedor } = montar(b.modelador, { ...V3, catalog: [RECEPCIONISTA, { type: 'role', id: 'constructor', name: 'Porter', revision: 1 }] }, nunca);
    b.clic('Process_Front');
    expect(names(contenedor, 'Suppliers')).toEqual(['Receptionist']);
    const add = await openAdd(contenedor, 'suppliers');
    expect(filas(contenedor)).toEqual(['Porter · Role']);
    tecla(add, 'Enter');
    expect(await b.exportar()).toContain('ref=" role-rec "');
    expect((await parties(b, 'Process_Front')).suppliers).toEqual([{ type: 'role', ref: 'role-rec' }, { type: 'role', ref: 'constructor' }]);
    await press(contenedor, P.quitar.suppliers('Porter', 'Role'));
    await press(contenedor, P.quitar.suppliers('Receptionist', 'Role'));
    expect((await parties(b, 'Process_Front'))?.suppliers).toBeUndefined();
    expect(await b.exportar()).not.toContain('lilasipoc:supplier');
  });

  it('Adopt makes the unit of an unresolved supplier; Create makes a role and adds it; the XML of the others stays', async () => {
    const doc = await hotel();
    const b = await banco(xmlOf(doc, 'check-in'));
    const { contenedor, estado } = montar(b.modelador, doc, nunca);
    b.clic('Process_CheckIn');
    const before = (await b.exportar())!;
    await press(contenedor, T.catalogo.adoptarDe(`${P.titulo.suppliers}, Unit`, UNIT_MISSING));
    expect(estado().doc.catalog!.find((o) => o.id === UNIT_MISSING)).toMatchObject({ type: 'unit' });
    expect(await b.exportar()).toBe(before);
    expect(document.activeElement).toBe(addButton(contenedor, 'suppliers'));

    const field = await openAdd(contenedor, 'customers');
    teclear(field, 'Valet');
    expect(filas(contenedor)).toEqual([T.catalogo.crearDe('Role', 'Valet'), T.catalogo.crearDe('Unit', 'Valet')]);
    tecla(field, 'Enter');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const valet = estado().doc.catalog!.find((o) => o.name === 'Valet')!;
    expect(valet.type).toBe('role');
    expect((await parties(b, 'Process_CheckIn')).customers).toContainEqual({ type: 'role', ref: valet.id });
    expect(names(contenedor, 'Customers').at(-1)).toBe('Valet');
  });

  it('5,000 objects: no person or position is offered, 200 rows at once, and units that are each other\'s parent do not matter', async () => {
    const catalog: CatalogObject[] = [
      { type: 'unit', id: 'unit-a', name: 'Alpha', revision: 1, parentRef: 'unit-b' },
      { type: 'unit', id: 'unit-b', name: 'Beta', revision: 1, parentRef: 'unit-a' },
      ...Array.from({ length: 4998 }, (_, i): CatalogObject => ({ type: (['role', 'unit', 'person', 'position'] as const)[i % 4]!, id: `o-${i}`, name: `Object ${String(i).padStart(4, '0')}`, revision: 1 })),
    ];
    const b = await banco();
    const { contenedor } = montar(b.modelador, { ...V3, catalog }, nunca);
    b.clic('Process_Front');
    const add = await openAdd(contenedor, 'suppliers');
    expect(filas(contenedor)).toHaveLength(200);
    expect(filas(contenedor).slice(0, 3)).toEqual(['Alpha · Unit', 'Beta · Unit', 'Object 0000 · Role']);
    expect(filas(contenedor).every((f) => f.endsWith('· Role') || f.endsWith('· Unit'))).toBe(true);
    expect(contenedor.querySelector('[role="listbox"]')!.textContent).toContain(T.catalogo.masFilas(2502 - 200));
    // Typing reaches any of the rest.
    teclear(add, 'Object 4997');
    expect(filas(contenedor)).toEqual(['Object 4997 · Unit', T.catalogo.crearDe('Role', 'Object 4997')]);
    teclear(add, 'alpha');
    await elegirFila(contenedor, 'Alpha · Unit');
    expect(names(contenedor, 'Suppliers')).toEqual(['Alpha']);
  });
});

/**
 * #1255: what an element uses and makes (RM-08 § 5) over the Hotel repository with products
 * (`products-hotel.ts`). The writes on the real editor are in `makesUsesLienzo.test.ts`.
 */
describe('makes and uses in the properties panel (#1255)', () => {
  const O = T.objetos;
  const xmlOf = (doc: ProjectDocument): string => processesOf(doc).find((p) => p.slug === 'check-in')!.model.xml;
  const hotel = (task?: string): ProjectDocument => withMakesAndUses(productsHotel(), task);
  const section = (root: HTMLElement, title: string): HTMLElement | null => root.querySelector(`section[aria-label="${title}"]`);
  const names = (root: HTMLElement, title: string): string[] => [...section(root, title)!.querySelectorAll('.partes-nombre')].map((n) => n.textContent ?? '');
  const press = async (root: HTMLElement, label: string): Promise<void> => {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button, label).not.toBeNull();
    await act(async () => { button!.click(); });
  };
  const openAdd = async (root: HTMLElement, list: 'uses' | 'makes'): Promise<HTMLInputElement> => {
    await press(root, T.propiedades.anadirA(O.titulo[list]));
    return campo(root, O.anadir[list]);
  };
  const read = async (b: Banco, id: string): Promise<{ uses?: unknown; makes?: unknown }> => (await readAnnotations(await b.exportar()))[id] ?? {};

  it('Task_Verify shows Booking in both; the process shows Hotel stay in Makes', async () => {
    const doc = hotel();
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Task_Verify');
    expect([names(contenedor, 'Uses'), names(contenedor, 'Makes')]).toEqual([['Booking'], ['Booking']]);
    expect(section(contenedor, 'Uses')!.querySelector('.partes-tipo')!.textContent).toBe('Data entity');
    b.clicVarios([]); // nothing selected: the process
    expect(names(contenedor, 'Makes')).toEqual(['Hotel stay']);
    expect(section(contenedor, 'Uses')!.querySelector('li')).toBeNull();
    // Beside inputs and outputs, and before the suppliers and customers.
    expect([...contenedor.querySelectorAll('h3')].map((h) => h.textContent).slice(-5)).toEqual(['Outputs', 'Uses', 'Makes', 'Suppliers', 'Customers']);
  });

  it('picking Room night writes what `annotate_element` writes, by keyboard, and one ⌘Z removes it', async () => {
    const doc = productsHotel();
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Task_Greet');
    const before = await b.exportar();
    const add = await openAdd(contenedor, 'uses');
    expect(add.placeholder).toBe(O.pista);
    // Grouped: a heading per type, products first.
    expect([...contenedor.querySelectorAll('[role="listbox"] li')].map((li) => li.textContent)).toEqual([
      'Products', 'Breakfast · Product', 'Hotel stay · Product', 'Room night · Product',
      'Data entities', 'Booking · Data entity', 'Guest · Data entity',
    ]);
    teclear(add, 'room');
    tecla(add, 'Enter');
    const after = await b.exportar();
    expect(after).toContain(`<lilaobjects:uses type="product" ref="${ROOM_NIGHT}" />`);

    const dir = mkdtempSync(join(tmpdir(), 'lila-1255-'));
    try {
      const file = join(dir, 'hotel.lila');
      writeFileSync(file, productsHotelLila());
      await annotateLilaElement({ file, process: 'check-in', elementId: 'Task_Greet', uses: [{ type: 'product', ref: ROOM_NIGHT }] });
      const byAgent = decodeLila(new Uint8Array(readFileSync(file)));
      expect((await read(b, 'Task_Greet')).uses).toEqual((await readAnnotations(xmlOf(byAgent)))['Task_Greet']!.uses);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // Not offered twice, and nothing else moved.
    await openAdd(contenedor, 'uses');
    expect(filas(contenedor)).not.toContain('Room night · Product');
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);
    expect(b.commandStack.canUndo()).toBe(false);
  });

  it('create a data entity, then «Undo last catalog change»: the reference stays, not in the catalog, with Adopt', async () => {
    const doc = productsHotel();
    const b = await banco(xmlOf(doc));
    const { contenedor, estado } = montar(b.modelador, doc, nunca);
    b.clic('Task_Greet');
    teclear(await openAdd(contenedor, 'makes'), 'Key card');
    expect(filas(contenedor)).toEqual([T.catalogo.crearDe('Product', 'Key card'), T.catalogo.crearDe('Data entity', 'Key card')]);
    await elegirFila(contenedor, T.catalogo.crearDe('Data entity', 'Key card'));
    const card = estado().doc.catalog!.find((o) => o.name === 'Key card')!;
    expect(card.type).toBe('data-entity');
    expect((await read(b, 'Task_Greet')).makes).toEqual([{ type: 'data-entity', ref: card.id }]);
    expect(names(contenedor, 'Makes')).toEqual(['Key card']);

    act(() => { estado().deshacer(); });
    expect(estado().doc.catalog!.some((o) => o.id === card.id)).toBe(false);
    expect(names(contenedor, 'Makes')).toEqual([card.id]);
    expect(section(contenedor, 'Makes')!.textContent).toContain(T.partes.noEnCatalogo);
    expect(section(contenedor, 'Makes')!.querySelector('.adoptar')).not.toBeNull();
  });

  it('a hand-written entry of another type shows its text, stays through other changes, and can be removed', async () => {
    const doc = hotel('<lilaobjects:uses type="__proto__" ref="constructor" />');
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Task_Verify');
    expect(names(contenedor, 'Uses')).toEqual(['Booking', 'constructor']);
    expect(section(contenedor, 'Uses')!.textContent).toContain(O.tipoDesconocido('__proto__'));
    await press(contenedor, O.quitar.uses('Booking', 'Data entity'));
    expect((await read(b, 'Task_Verify')).uses).toEqual([{ type: '__proto__', ref: 'constructor' }]);
    await press(contenedor, O.quitar.uses('constructor', '__proto__'));
    expect((await read(b, 'Task_Verify')).uses).toBeUndefined();
    expect((await read(b, 'Task_Verify')).makes).toEqual([{ type: 'data-entity', ref: BOOKING }]);
    // Removing keeps the keyboard in the list.
    expect(document.activeElement?.getAttribute('aria-label')).toBe(T.propiedades.anadirA('Uses'));
  });

  it('a product and a data entity with the id `constructor` are picked and told apart', async () => {
    const doc = productsHotel(
      { type: 'product', id: 'constructor', name: 'Parking', revision: 1 },
      { type: 'data-entity', id: 'constructor', name: 'Plate', revision: 1 },
    );
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Task_Greet');
    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Parking · Product');
    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Plate · Data entity');
    expect((await read(b, 'Task_Greet')).uses).toEqual([{ type: 'product', ref: 'constructor' }, { type: 'data-entity', ref: 'constructor' }]);
    expect(names(contenedor, 'Uses')).toEqual(['Parking', 'Plate']);
  });

  it('a data object and a data store offer neither list, even with one written by hand', async () => {
    const written = `<bpmn:extensionElements><lilaobjects:uses type="product" ref="${HOTEL_STAY}" /></bpmn:extensionElements>`;
    const doc = hotel();
    const b = await banco(xmlOf(doc).replace('<bpmn:task id="Task_Greet"', `<bpmn:dataObjectReference id="Data_Form" dataObjectRef="Data">${written}</bpmn:dataObjectReference><bpmn:dataStoreReference id="Store_Pms" /><bpmn:dataObject id="Data" /><bpmn:task id="Task_Greet"`));
    const { contenedor } = montar(b.modelador, doc, nunca);
    for (const id of ['Data_Form', 'Store_Pms']) {
      b.clic(id);
      expect(contenedor.querySelector('.campos')).not.toBeNull();
      expect([section(contenedor, 'Uses'), section(contenedor, 'Makes')]).toEqual([null, null]);
    }
  });

  it('a loose diagram offers nothing; a version 2 project only shows what there is', async () => {
    const b = await banco(xmlOf(hotel()));
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const root = createRoot(contenedor);
    act(() => { root.render(<PanelPropiedades modelador={b.modelador} pestana="documentacion" />); });
    desmontar.push(() => { act(() => { root.unmount(); }); contenedor.remove(); });
    b.clic('Task_Verify');
    expect(section(contenedor, 'Uses')).toBeNull();

    const v2 = montar(b.modelador, V1, nunca).contenedor;
    b.clic('Task_Verify');
    expect(names(v2, 'Uses')).toEqual([BOOKING]);
    expect(section(v2, 'Uses')!.querySelector('button')).toBeNull();
    b.clic('Task_Greet');
    expect(section(v2, 'Uses')).toBeNull();
  });

  it('reads in Spanish with the UI in Spanish', async () => {
    setLocale('es');
    const doc = hotel();
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Task_Verify');
    expect([names(contenedor, 'Usa'), names(contenedor, 'Produce')]).toEqual([['Booking'], ['Booking']]);
    await press(contenedor, ES.propiedades.anadirA('Produce'));
    expect(campo(contenedor, ES.objetos.anadir.makes).placeholder).toBe(ES.objetos.pista);
    expect(filas(contenedor)[0]).toBe('Breakfast · Producto');
  });

  /** Check-in inside one or more pools; `onPool` and `onProcess` are what each holds, as XML. */
  const pooled = (onProcess = '', onPool = '', pools: readonly string[] = ['Pool_Desk']): string => {
    const holds = (xml: string): string => (xml === '' ? '' : `<bpmn:extensionElements>${xml}</bpmn:extensionElements>`);
    const participants = pools.map((id, i) => `<bpmn:participant id="${id}" processRef="Process_CheckIn">${holds(i === 0 ? onPool : '')}</bpmn:participant>`).join('');
    return xmlOf(productsHotel())
      .replace(' xmlns:lila=', ` xmlns:lilaobjects="${OBJECTS_NS}" xmlns:lila=`)
      .replace(/<bpmn:process [^>]*>/, `<bpmn:collaboration id="C">${participants}</bpmn:collaboration>$&${holds(onProcess)}`);
  };
  const object = (list: 'uses' | 'makes', ref: string): string => `<lilaobjects:${list} type="product" ref="${ref}" />`;
  const refs = async (b: Banco, id: string, list: 'uses' | 'makes' = 'uses'): Promise<string[] | undefined> =>
    ((await read(b, id))[list] as { ref: string }[] | undefined)?.map((entry) => entry.ref);
  /** `annotate_element` on the saved diagram: the XML it leaves. */
  const byAgent = async (xml: string, elementId: string, uses: { type: string; ref: string }[]): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'lila-1255-'));
    try {
      const file = join(dir, 'hotel.lila');
      const doc = productsHotel();
      writeFileSync(file, encodeLila(withProcesses(doc, processesOf(doc).map((p) => (p.slug === 'check-in' ? { ...p, model: { ...p.model, xml } } : p)), { repository: true })));
      await annotateLilaElement({ file, process: 'check-in', elementId, uses });
      return xmlOf(decodeLila(new Uint8Array(readFileSync(file))));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('on a pool it writes on the pool, and `annotate_element` reads and changes it; and back', async () => {
    const doc = productsHotel();
    const b = await banco(pooled());
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Pool_Desk');
    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Breakfast · Product');
    expect(await refs(b, 'Pool_Desk')).toEqual([BREAKFAST]);
    expect((await read(b, 'Process_CheckIn')).uses).toBeUndefined();

    const changed = await byAgent(await b.exportar(), 'Pool_Desk', [{ type: 'product', ref: ROOM_NIGHT }]);
    const again = await banco(changed);
    const panel = montar(again.modelador, doc, nunca).contenedor;
    again.clic('Pool_Desk');
    expect(names(panel, 'Uses')).toEqual(['Room night']);
    await press(panel, O.quitar.uses('Room night', 'Product'));
    expect((await read(again, 'Pool_Desk')).uses).toBeUndefined();
    // And what the panel then leaves, the agent writes over.
    const last = await byAgent(await again.exportar(), 'Pool_Desk', [{ type: 'product', ref: HOTEL_STAY }]);
    expect((await readAnnotations(last))['Pool_Desk']!.uses).toEqual([{ type: 'product', ref: HOTEL_STAY }]);
    expect((await readAnnotations(last))['Process_CheckIn']).toBeUndefined();
  });

  it('an entry on the process of a pool is shown, never moved, and removed from the process in one step', async () => {
    const doc = productsHotel();
    const b = await banco(pooled(object('uses', HOTEL_STAY) + object('uses', ROOM_NIGHT), object('uses', ROOM_NIGHT)));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Pool_Desk');
    // The same `type` and `ref` on both: one row.
    expect(names(contenedor, 'Uses')).toEqual(['Hotel stay', 'Room night']);
    expect(section(contenedor, 'Uses')!.querySelector('.nota-pool')).toBeNull();
    const before = await b.exportar();

    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Breakfast · Product');
    expect(await refs(b, 'Process_CheckIn')).toEqual([HOTEL_STAY, ROOM_NIGHT]);
    expect(await refs(b, 'Pool_Desk')).toEqual([ROOM_NIGHT, BREAKFAST]);
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);

    await press(contenedor, O.quitar.uses('Hotel stay', 'Product'));
    expect(await refs(b, 'Process_CheckIn')).toEqual([ROOM_NIGHT]);
    expect(await refs(b, 'Pool_Desk')).toEqual([ROOM_NIGHT]);
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);

    await press(contenedor, O.quitar.uses('Room night', 'Product'));
    expect(await refs(b, 'Process_CheckIn')).toEqual([HOTEL_STAY]);
    expect(await refs(b, 'Pool_Desk')).toBeUndefined();
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(before);
    expect(b.commandStack.canUndo()).toBe(false);
  });

  it('several pools of one process: each writes on itself; the process stands on the first', async () => {
    const doc = productsHotel();
    const b = await banco(pooled(object('makes', HOTEL_STAY), object('uses', ROOM_NIGHT), ['Pool_Desk', 'Pool_Back']));
    const { contenedor } = montar(b.modelador, doc, nunca);
    b.clic('Pool_Back');
    expect(names(contenedor, 'Makes')).toEqual(['Hotel stay']);
    expect(section(contenedor, 'Uses')!.querySelector('li')).toBeNull();
    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Breakfast · Product');
    expect(await refs(b, 'Pool_Back')).toEqual([BREAKFAST]);
    expect(await refs(b, 'Pool_Desk')).toEqual([ROOM_NIGHT]);

    // The engine refuses these lists on a process that has a pool: the panel does not write them there.
    b.clicVarios([]);
    expect(names(contenedor, 'Uses')).toEqual(['Room night']);
    await openAdd(contenedor, 'uses');
    await elegirFila(contenedor, 'Hotel stay · Product');
    expect(await refs(b, 'Pool_Desk')).toEqual([ROOM_NIGHT, HOTEL_STAY]);
    expect((await read(b, 'Process_CheckIn')).uses).toBeUndefined();
  });

  it('Advanced changes nothing', async () => {
    const doc = hotel();
    const b = await banco(xmlOf(doc));
    const { contenedor } = montar(b.modelador, doc, nunca);
    const advanced = document.createElement('div');
    document.body.append(advanced);
    const root = createRoot(advanced);
    const catalogo: CatalogoPanel = { objetos: doc.catalog!, conCatalogo: true, crear: () => Promise.resolve(null), adoptar: () => Promise.resolve(null) };
    act(() => { root.render(<PanelPropiedades modelador={b.modelador} pestana="documentacion" catalogo={catalogo} avanzado />); });
    desmontar.push(() => { act(() => { root.unmount(); }); advanced.remove(); });
    b.clic('Task_Verify');
    for (const title of ['Uses', 'Makes']) expect(section(advanced, title)!.innerHTML.replace(/_r_\w+_/g, '')).toBe(section(contenedor, title)!.innerHTML.replace(/_r_\w+_/g, ''));
  });
});

describe('quality records of an element (#1307)', () => {
  const nada = (): void => {};
  async function panel(documento: ProjectDocument, pestana: 'propiedades' | 'documentacion' = 'documentacion') {
    const b = await banco(XML.replaceAll('Task_Receive', 'Task_Verify'));
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const host = memoryQualityHost(documento, async () => null);
    act(() => { raiz.render(<PanelPropiedades modelador={b.modelador} pestana={pestana} quality={{ on: true, host, proceso: 'check-in', onShowAll: nada, onGoTo: nada }} />); });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    b.clic('Task_Verify');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    return { b, contenedor, seccion: () => contenedor.querySelector('[data-seccion="quality"]') };
  }

  it('under Documentation, the finding and its two actions under the name of version 1.0; nothing for the process or the other tab', async () => {
    const versiones = withVersion(qualityHotel(), SAVED_VERSION, CHECK_IN);
    const { b, contenedor, seccion } = await panel(versiones);
    expect(seccion()!.querySelector('h4')!.textContent).toBe('Version 1.0');
    expect(seccion()!.querySelectorAll('li')).toHaveLength(3);
    b.clicVarios(['Task_Verify', 'Task_Charge']);
    expect(seccion()).toBeNull();
    act(() => { b.modelador.servicios.selection.select([] as never); });
    expect(contenedor.querySelector('[data-seccion="quality"]')).toBeNull();
    expect((await panel(versiones, 'propiedades')).seccion()).toBeNull();
  });

  it('a selected label stands for the element it labels', async () => {
    const { b, seccion } = await panel(withVersion(qualityHotel(), SAVED_VERSION, CHECK_IN));
    const element = (b.modelador.servicios.selection as unknown as { get(): { businessObject: object }[] }).get()[0]!;
    act(() => { b.modelador.servicios.selection.select({ id: 'Task_Verify_label', type: 'label', labelTarget: element, businessObject: element.businessObject } as never); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(seccion()!.querySelectorAll('li')).toHaveLength(3);
  });

  it('with the switch off there is nothing', async () => {
    const { contenedor } = await panel({ ...qualityHotel(), quality: { formatVersion: 1, enabled: false } });
    expect(contenedor.querySelector('[data-seccion="quality"]')).toBeNull();
    expect(contenedor.querySelector('[class*="calidad"]')).toBeNull();
  });
});
