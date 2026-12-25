// @vitest-environment jsdom
/**
 * #734: the lane → role block of a lane's Documentation tab (`LaneRole.tsx`): the picker and its
 * pre-selection, the announcement before anything is written, the status line after, and the
 * command as one canvas undo step. Over real bpmn-moddle and a real diagram-js `CommandStack` with
 * bpmn-js's `UpdateModdlePropertiesHandler`, as `PropertiesPanel.catalogo.test.tsx` does; the
 * diagram is the «Housekeeping» fixture (`carrilRol.fixture.ts`).
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import UpdateModdlePropertiesHandler from 'bpmn-js/lib/features/modeling/cmd/UpdateModdlePropertiesHandler';
import CommandStack from 'diagram-js/lib/command/CommandStack';
import EventBus from 'diagram-js/lib/core/EventBus';
import type { CatalogObject } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { LilaCarrilRol } from './carrilRol';
import { AUDITOR, HOUSEKEEPER, HOUSEKEEPING_CATALOG, HOUSEKEEPING_XML, RECEPTIONIST, SHIFT_SUPERVISOR } from './carrilRol.fixture';
import { setLocale } from './i18n';
import { LaneRole, rolDelCarril } from './LaneRole';
import type { ElementoLienzo, ElementoModdle } from './PropertiesPanel';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every element with an id: processes, flow elements, pools, lanes at any depth. */
function* recorrer(el: ModdleElement): Generator<ModdleElement> {
  if (typeof el.id === 'string') yield el;
  const hijos = [el.rootElements, el.flowElements, el.participants, el.laneSets, el.lanes, el.childLaneSet === undefined ? [] : [el.childLaneSet]];
  for (const lista of hijos) for (const hijo of (lista ?? []) as ModdleElement[]) yield* recorrer(hijo);
}

async function banco() {
  const moddle = BpmnModdle({ lila });
  const { rootElement: definitions } = await moddle.fromXML(HOUSEKEEPING_XML);
  const commandStack = new CommandStack(new EventBus(), { get: () => undefined } as never);
  commandStack.register('element.updateModdleProperties', new UpdateModdlePropertiesHandler({ filter: () => [] } as never));
  const figuras = new Map<string, ElementoLienzo>();
  for (const el of recorrer(definitions)) figuras.set(el.id as string, { id: el.id as string, type: el.$type as string, businessObject: el as unknown as ElementoModdle });
  const modeling = {
    updateProperties: () => { throw new Error('only lila: children are written'); },
    updateModdleProperties: (element: ElementoLienzo, moddleElement: ElementoModdle, properties: Record<string, unknown>) => {
      commandStack.execute('element.updateModdleProperties', { element, moddleElement, properties });
    },
  };
  const bpmnFactory = { create: (tipo: string, atributos?: Record<string, unknown>) => moddle.create(tipo, atributos) as ElementoModdle };
  const servicio = new LilaCarrilRol(commandStack as never, modeling, bpmnFactory, { get: (id) => figuras.get(id) });
  return {
    figura: (id: string) => figuras.get(id)!,
    servicio,
    commandStack,
    exportar: async () => (await moddle.toXML(definitions)).xml,
    raci: (id: string) => (figuras.get(id)!.businessObject.extensionElements?.values ?? []).map((v) => [v.type, v.roleRef]),
  };
}

const catalogoDe = (objetos: readonly CatalogObject[]): CatalogoPanel => ({
  objetos,
  conCatalogo: true,
  crear: () => Promise.reject(new Error('no create expected')),
  adoptar: () => Promise.reject(new Error('no adopt expected')),
});

let raiz: Root;
let contenedor: HTMLElement;
beforeEach(() => {
  setLocale('en');
  contenedor = document.createElement('div');
  document.body.append(contenedor);
  raiz = createRoot(contenedor);
});
afterEach(() => {
  act(() => { raiz.unmount(); });
  contenedor.remove();
  setLocale('auto');
});

type Banco = Awaited<ReturnType<typeof banco>>;
function pintar(b: Banco, carril: string, objetos: readonly CatalogObject[] = HOUSEKEEPING_CATALOG): void {
  act(() => { raiz.render(<LaneRole key={carril} carril={b.figura(carril)} catalogo={catalogoDe(objetos)} carrilRol={b.servicio} />); });
}
const campo = (): HTMLInputElement => contenedor.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const boton = (): HTMLButtonElement => [...contenedor.querySelectorAll('button')].find((x) => x.textContent === T.carrilRol.boton)!;
const estado = (): string => contenedor.querySelector('[role="status"]')!.textContent ?? '';
const omitidas = (): string[] => [...contenedor.querySelectorAll('li')].map((li) => li.textContent ?? '');
function elegir(texto: string): void {
  const input = campo();
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
}

describe('LaneRole (#734)', () => {
  it('a held Enter chooses nothing in the catalog picker (#1304)', async () => {
    pintar(await banco(), 'Lane_Housekeeping');
    const input = campo();
    act(() => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'housek');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })); });
    expect([campo().value, boton().disabled]).toEqual(['housek', true]);
  });

  it('starts empty on «Housekeeping», announces after the pick, writes only on the button, and undoes in one step', async () => {
    const b = await banco();
    const antes = await b.exportar();
    pintar(b, 'Lane_Housekeeping');
    expect(contenedor.querySelector('section')!.getAttribute('aria-label')).toBe(T.carrilRol.titulo);
    expect(campo().getAttribute('aria-label')).toBe(T.carrilRol.campo);
    expect(campo().value).toBe('');
    expect(contenedor.textContent).toContain(T.carrilRol.elegir);
    expect(boton().disabled).toBe(true);
    expect(estado()).toBe('');

    // Keyboard only: type, Enter.
    elegir('housek');
    expect(campo().value).toBe('Housekeeper');
    expect(contenedor.textContent).toContain(T.carrilRol.anuncio(3, 'Housekeeper'));
    expect(contenedor.textContent).toContain('3 activities');
    expect(omitidas()).toEqual([T.carrilRol.omitida('Inspect the room', 'Shift supervisor')]);
    expect(await b.exportar()).toBe(antes);
    expect(b.commandStack.canUndo()).toBe(false);

    expect(boton().disabled).toBe(false);
    act(() => { boton().click(); });
    expect(estado()).toBe(T.carrilRol.resultado(3, 1));
    expect(b.raci('Task_Strip')).toEqual([['R', HOUSEKEEPER]]);
    expect(b.raci('Task_Clean')).toEqual([['A', AUDITOR], ['R', HOUSEKEEPER]]);
    expect(b.raci('Task_Restock')).toEqual([['R', HOUSEKEEPER]]);
    expect(b.raci('Task_Inspect')).toEqual([['R', SHIFT_SUPERVISOR]]);
    expect(contenedor.textContent).toContain(T.carrilRol.anuncio(0, 'Housekeeper'));
    const despues = await b.exportar();
    expect(despues.split(`<lila:responsibility type="R" roleRef="${HOUSEKEEPER}" />`)).toHaveLength(4);

    // One canvas undo removes the three; one redo brings them back.
    act(() => { b.commandStack.undo(); });
    expect(await b.exportar()).toBe(antes);
    expect(b.commandStack.canUndo()).toBe(false);
    act(() => { b.commandStack.redo(); });
    expect(await b.exportar()).toBe(despues);

    // A second press assigns nothing, and says so.
    act(() => { boton().click(); });
    expect(estado()).toBe(T.carrilRol.resultado(0, 4));
    expect(await b.exportar()).toBe(despues);
  });

  it('pre-selects «Receptionist» on the lane of that name and writes nothing', async () => {
    const b = await banco();
    const antes = await b.exportar();
    pintar(b, 'Lane_Receptionist');
    expect(campo().value).toBe('Receptionist');
    expect(contenedor.textContent).toContain(T.carrilRol.anuncio(1, 'Receptionist'));
    expect(await b.exportar()).toBe(antes);
    expect(b.commandStack.canUndo()).toBe(false);
    expect(b.raci('Task_Keys')).toEqual([]);
  });

  it('pre-selection ignores accents and case, and needs exactly one role of that name', () => {
    const rol = (id: string, name: string): CatalogObject => ({ type: 'role', id, name, revision: 1 });
    expect(rolDelCarril([rol('role-a', 'Recepción')], 'RECEPCION ')).toBe('role-a');
    expect(rolDelCarril([rol('role-a', 'Recepción'), rol('role-b', 'recepcion')], 'Recepción')).toBe('');
    expect(rolDelCarril([{ type: 'unit', id: 'unit-a', name: 'Recepción', revision: 1 }], 'Recepción')).toBe('');
    expect(rolDelCarril([rol('role-a', 'Recepción')], undefined)).toBe('');
    expect(rolDelCarril([rol('role-a', 'Recepción')], 'Front')).toBe('');
    expect(rolDelCarril(HOUSEKEEPING_CATALOG, 'Receptionist')).toBe(RECEPTIONIST);
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    const b = await banco();
    pintar(b, 'Lane_Housekeeping');
    elegir('Housekeeper');
    expect(contenedor.textContent).toContain(ES.carrilRol.titulo);
    expect(contenedor.textContent).toContain(ES.carrilRol.anuncio(3, 'Housekeeper'));
    act(() => { [...contenedor.querySelectorAll('button')].find((x) => x.textContent === ES.carrilRol.boton)!.click(); });
    expect(estado()).toBe(ES.carrilRol.resultado(3, 1));
  });
});
