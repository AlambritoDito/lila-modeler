// @vitest-environment jsdom
/**
 * #734: lane → role. Which activities of a lane get the role and which are skipped, nested lanes,
 * what is not a lane member, and the command as one undo step — on a real headless bpmn-js
 * `Modeler`, as `carriles.test.ts` does (jsdom has no SVG geometry: the few calls diagram-js makes
 * while drawing are stubbed with plain numbers). Also the «Housekeeping» fixture the local app
 * check opens (`carrilRol.fixture.ts`).
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { decodeLila, encodeLila, lintCatalog, type ProjectDocument } from '@lila-modeler/engine/project';
import { parseScenario, validateScenario } from '@lila-modeler/engine/schema';
import { beforeAll, describe, expect, it } from 'vitest';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { moduloCarrilRol, planCarrilRol, type LilaCarrilRol } from './carrilRol';
import { AUDITOR, HOUSEKEEPER, HOUSEKEEPING_SCENARIO, HOUSEKEEPING_XML, housekeepingLila, housekeepingProject, RECEPTIONIST, SHIFT_SUPERVISOR } from './carrilRol.fixture';
import type { ElementoLienzo } from './PropertiesPanel';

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
});

async function montar(xml: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, moddleExtensions: { lila }, additionalModules: [moduloCarrilRol] });
  const { warnings } = await modeler.importXML(xml);
  expect(warnings).toEqual([]);
  const registry = modeler.get<{ get(id: string): ElementoLienzo }>('elementRegistry');
  const commandStack = modeler.get<{ undo(): void; redo(): void; canUndo(): boolean }>('commandStack');
  return {
    el: (id: string) => registry.get(id),
    servicio: modeler.get<LilaCarrilRol>('lilaCarrilRol'),
    commandStack,
    xml: async () => (await modeler.saveXML({ format: false })).xml!,
    /** `[type, roleRef]` of each responsibility of `id`, in file order. */
    raci: (id: string) => (registry.get(id).businessObject.extensionElements?.values ?? [])
      .filter((v) => v.$type === 'lila:Responsibility').map((v) => [v.type, v.roleRef]),
  };
}

const ids = (lista: readonly { id?: string }[]): (string | undefined)[] => lista.map((a) => a.id);
const entradasR = (xml: string, rol: string): number => xml.split(`<lila:responsibility type="R" roleRef="${rol}" />`).length - 1;

describe('lane → role (#734)', () => {
  it('plans the Housekeeping lane: three to assign, «Inspect the room» skipped with its role', async () => {
    const m = await montar(HOUSEKEEPING_XML);
    const plan = planCarrilRol(m.el('Lane_Housekeeping').businessObject);
    // Events are not activities: the start event of the lane is left out.
    expect(ids(plan.asignar)).toEqual(['Task_Strip', 'Task_Clean', 'Task_Restock']);
    expect(plan.omitidas.map(({ actividad, roles }) => [actividad.id, roles])).toEqual([['Task_Inspect', [SHIFT_SUPERVISOR]]]);
  });

  it('appends one R per activity as one undo step; A/C/I stay; undo and redo are exact', async () => {
    const m = await montar(HOUSEKEEPING_XML);
    const antes = await m.xml();

    expect(m.servicio.asignar(m.el('Lane_Housekeeping'), HOUSEKEEPER)).toEqual({ asignadas: 3, omitidas: 1 });
    expect(m.raci('Task_Strip')).toEqual([['R', HOUSEKEEPER]]);
    expect(m.raci('Task_Clean')).toEqual([['A', AUDITOR], ['R', HOUSEKEEPER]]);
    expect(m.raci('Task_Restock')).toEqual([['R', HOUSEKEEPER]]);
    expect(m.raci('Task_Inspect')).toEqual([['R', SHIFT_SUPERVISOR]]);
    // The other lane is not touched.
    expect(m.raci('Task_Keys')).toEqual([]);
    const despues = await m.xml();
    expect(entradasR(despues, HOUSEKEEPER)).toBe(3);

    // One ⌘Z removes the three; one ⌘⇧Z puts them back.
    m.commandStack.undo();
    expect(await m.xml()).toBe(antes);
    // Nothing was on the stack before: one undo emptied it.
    expect(m.commandStack.canUndo()).toBe(false);
    m.commandStack.redo();
    expect(await m.xml()).toBe(despues);
  });

  it('assigns nothing the second time, and adds no undo step', async () => {
    const m = await montar(HOUSEKEEPING_XML);
    m.servicio.asignar(m.el('Lane_Housekeeping'), HOUSEKEEPER);
    const despues = await m.xml();
    expect(m.servicio.asignar(m.el('Lane_Housekeeping'), HOUSEKEEPER)).toEqual({ asignadas: 0, omitidas: 4 });
    expect(await m.xml()).toBe(despues);
    m.commandStack.undo();
    expect(entradasR(await m.xml(), HOUSEKEEPER)).toBe(0);
    expect(m.commandStack.canUndo()).toBe(false);
  });

  it('skips an activity whose R is the same role', async () => {
    const m = await montar(HOUSEKEEPING_XML);
    m.servicio.asignar(m.el('Lane_Receptionist'), RECEPTIONIST);
    const plan = planCarrilRol(m.el('Lane_Receptionist').businessObject);
    expect(plan.asignar).toEqual([]);
    expect(plan.omitidas.map(({ actividad, roles }) => [actividad.id, roles])).toEqual([['Task_Keys', [RECEPTIONIST]]]);
  });

  it('the lint no longer lists the three tasks, and the scenario is the same', async () => {
    const m = await montar(HOUSEKEEPING_XML);
    const doc = housekeepingProject();
    const sinResponsable = async (d: ProjectDocument) =>
      (await lintCatalog(d)).flatMap((w) => (w.code === 'W-ACTIVIDAD-SIN-RESPONSABLE' && 'element' in w ? [w.element] : []));
    expect(await sinResponsable(doc)).toEqual(['Task_Strip', 'Task_Clean', 'Task_Restock', 'Task_Keys']);

    m.servicio.asignar(m.el('Lane_Housekeeping'), HOUSEKEEPER);
    const guardado: ProjectDocument = { ...doc, model: { ...doc.model, xml: await m.xml(), revision: 2 } };
    expect(await sinResponsable(guardado)).toEqual(['Task_Keys']);
    // The command only writes BPMN: the scenario that is saved is the one that was opened.
    expect(JSON.stringify(decodeLila(encodeLila(guardado)).scenarios)).toBe(JSON.stringify(decodeLila(encodeLila(doc)).scenarios));
  });

  it('counts nested lanes, reads membership from flowNodeRef only, and leaves a sub-process\'s content alone', async () => {
    // `Task_Drawn` is drawn in the second lane's band but listed by the first; `Task_Inner` lives
    // inside the expanded sub-process, which the nested lane lists.
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="urn:t">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" processRef="P" /></bpmn:collaboration>
  <bpmn:process id="P">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="L1" name="Ops">
        <bpmn:flowNodeRef>Task_Drawn</bpmn:flowNodeRef><bpmn:flowNodeRef>G</bpmn:flowNodeRef>
        <bpmn:childLaneSet id="CLS">
          <bpmn:lane id="L1a" name="A"><bpmn:flowNodeRef>Sub</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_User</bpmn:flowNodeRef></bpmn:lane>
          <bpmn:lane id="L1b" name="B"><bpmn:flowNodeRef>Call</bpmn:flowNodeRef></bpmn:lane>
        </bpmn:childLaneSet>
      </bpmn:lane>
      <bpmn:lane id="L2" name="Other"><bpmn:flowNodeRef>Task_Other</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:userTask id="Task_User" />
    <bpmn:subProcess id="Sub"><bpmn:task id="Task_Inner" /></bpmn:subProcess>
    <bpmn:callActivity id="Call" />
    <bpmn:exclusiveGateway id="G" />
    <bpmn:task id="Task_Drawn" />
    <bpmn:task id="Task_Other" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="DI"><bpmndi:BPMNPlane id="PL" bpmnElement="C">
    <bpmndi:BPMNShape id="Pool_di" bpmnElement="Pool" isHorizontal="true"><dc:Bounds x="100" y="100" width="900" height="500" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="L1_di" bpmnElement="L1" isHorizontal="true"><dc:Bounds x="130" y="100" width="870" height="300" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="L1a_di" bpmnElement="L1a" isHorizontal="true"><dc:Bounds x="160" y="100" width="840" height="150" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="L1b_di" bpmnElement="L1b" isHorizontal="true"><dc:Bounds x="160" y="250" width="840" height="150" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="L2_di" bpmnElement="L2" isHorizontal="true"><dc:Bounds x="130" y="400" width="870" height="200" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Task_User_di" bpmnElement="Task_User"><dc:Bounds x="200" y="130" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Sub_di" bpmnElement="Sub" isExpanded="true"><dc:Bounds x="340" y="110" width="250" height="130" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Task_Inner_di" bpmnElement="Task_Inner"><dc:Bounds x="400" y="140" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Call_di" bpmnElement="Call"><dc:Bounds x="200" y="280" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="G_di" bpmnElement="G" isMarkerVisible="true"><dc:Bounds x="350" y="295" width="50" height="50" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Task_Drawn_di" bpmnElement="Task_Drawn"><dc:Bounds x="500" y="460" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Task_Other_di" bpmnElement="Task_Other"><dc:Bounds x="700" y="460" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
    const m = await montar(xml);
    // The process's order; the gateway is no activity; `Task_Inner` is the sub-process's.
    expect(ids(planCarrilRol(m.el('L1').businessObject).asignar)).toEqual(['Task_User', 'Sub', 'Call', 'Task_Drawn']);
    expect(ids(planCarrilRol(m.el('L1a').businessObject).asignar)).toEqual(['Task_User', 'Sub']);
    expect(ids(planCarrilRol(m.el('L2').businessObject).asignar)).toEqual(['Task_Other']);

    expect(m.servicio.asignar(m.el('L1'), HOUSEKEEPER)).toEqual({ asignadas: 4, omitidas: 0 });
    expect(m.raci('Task_Inner')).toEqual([]);
    expect(m.raci('Task_Other')).toEqual([]);
    expect(m.raci('Sub')).toEqual([['R', HOUSEKEEPER]]);
    m.commandStack.undo();
    for (const id of ['Task_User', 'Sub', 'Call', 'Task_Drawn']) expect(m.raci(id)).toEqual([]);
  });
});

describe('the Housekeeping fixture', () => {
  it('opens as a version 3 .lila whose scenario is valid for its model', async () => {
    const doc = decodeLila(housekeepingLila());
    expect(doc.formatVersion).toBe(3);
    expect(doc.catalog?.map((o) => o.name).sort()).toEqual(['Auditor', 'Housekeeper', 'Receptionist', 'Shift supervisor']);
    expect(doc.scenarios).toEqual({ 'base.scenario.json': HOUSEKEEPING_SCENARIO });
    const parsed = parseScenario(HOUSEKEEPING_SCENARIO);
    expect(parsed.error?.issues ?? []).toEqual([]);
    const { ir } = await parseBpmn(HOUSEKEEPING_XML);
    expect(validateScenario(parsed.data!, ir).filter((p) => p.severity === 'error')).toEqual([]);
  });
});
