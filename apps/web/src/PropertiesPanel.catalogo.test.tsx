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
  formatVersionOf,
  updateCatalogObject,
  type CatalogObject,
  type CatalogOperationResult,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { confirmUpgrade } from './catalogUpgrade';
import { LilaCarrilRol } from './carrilRol';
import { AUDITOR as AUDITOR_ID, HOUSEKEEPING_CATALOG, HOUSEKEEPING_XML } from './carrilRol.fixture';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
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
  const moddle = BpmnModdle({ lila });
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
