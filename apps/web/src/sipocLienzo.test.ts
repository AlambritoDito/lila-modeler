// @vitest-environment jsdom
/**
 * #1003: a file with suppliers and customers through the real editor: `importXML`, a task renamed
 * with the modeling command, `saveXML`. jsdom has no SVG geometry, so the few calls diagram-js makes
 * while drawing are stubbed with plain numbers, as in `carrilRol.test.ts`.
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { LILA_MODDLE, readAnnotations } from '@lila-modeler/engine/bpmn';
import { processesOf } from '@lila-modeler/engine/project';
import { beforeAll, expect, it } from 'vitest';
import { SIPOC_PARTIES, sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';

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

it('renaming a task on the canvas keeps the six elements of Check-in', async () => {
  const source = processesOf(await sipocHotelRepository()).find((p) => p.slug === 'check-in')!.model.xml;
  // The fixture has no diagram: one shape is what the canvas needs to rename its task.
  const drawn = source
    .replace(' id="Defs_', ' xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Defs_')
    .replace('</bpmn:definitions>', '<bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Plane" bpmnElement="Process_CheckIn"><bpmndi:BPMNShape id="Task_Greet_di" bpmnElement="Task_Greet"><dc:Bounds x="0" y="0" width="100" height="80" /></bpmndi:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, moddleExtensions: LILA_MODDLE });
  const { warnings } = await modeler.importXML(drawn);
  expect(warnings).toEqual([]);
  const save = async (): Promise<string> => (await modeler.saveXML({ format: true })).xml!;

  const task = modeler.get<{ get(id: string): unknown }>('elementRegistry').get('Task_Greet');
  modeler.get<{ updateLabel(element: unknown, label: string): void }>('modeling').updateLabel(task, 'Welcome guest');
  const after = await save();
  expect(after).toContain('name="Welcome guest"');
  expect((await readAnnotations(after))['Process_CheckIn']).toMatchObject(SIPOC_PARTIES['check-in']);

  modeler.get<{ undo(): void }>('commandStack').undo();
  expect((await readAnnotations(await save()))['Process_CheckIn']).toMatchObject(SIPOC_PARTIES['check-in']);
});
